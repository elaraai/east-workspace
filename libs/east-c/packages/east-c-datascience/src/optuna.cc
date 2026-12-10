/*
 * Optuna-compatible Bayesian hyperparameter optimization (`optuna_optimize`)
 * using a faithful Parzen-window Tree-structured Parzen Estimator (TPE)
 * mirroring `optuna.samplers.TPESampler` (Bergstra et al. 2011):
 *   - Enqueued warm-start trial (`initial_params`)
 *   - Uniform / log-uniform / categorical startup trials (`n_startup_trials = 10`)
 *   - Truncated Gaussian KDE (`l(x)` vs `g(x)`) with Optuna's `gamma(n) = min(ceil(0.1*n), 25)`
 *     split, recency weights (`default_weights`), broad prior (`prior_weight = 1.0`),
 *     neighbor-distance bandwidths with magic clip, and EI candidate maximization
 *     (`argmax log l(x) - log g(x)` over `n_ei_candidates = 24`)
 *   - Exact discrete bin-integrated truncated normal probabilities for integers and
 *     Dirichlet-smoothed categorical Parzen estimators for discrete choices.
 */
#include "value_util.h"

#include <boost/math/special_functions/erf.hpp>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <numeric>
#include <random>
#include <string>
#include <unordered_map>
#include <vector>

extern "C" {
EvalResult east_call(struct EastCompiledFn *fn, EastValue **args, size_t num_args);
}

namespace
{

using namespace east_ds;

constexpr double kInvSqrt2 = 0.70710678118654752440;
constexpr double kLogSqrt2Pi = 0.91893853320467274178;
constexpr size_t kStartupTrials = 10;
constexpr size_t kEiCandidates = 24;
constexpr double kPriorWeight = 1.0;

struct EastCompiledFn *as_function(EastValue *v, const char *fn)
{
    if (!v || v->kind != EAST_VAL_FUNCTION || !v->data.function.compiled)
        throw Error(msg(fn, "expected a Function"));
    return v->data.function.compiled;
}

double normal_cdf(double z)
{
    return 0.5 * std::erfc(-z * kInvSqrt2);
}

double normal_icdf(double p)
{
    double pc = std::clamp(p, 1e-15, 1.0 - 1e-15);
    return std::sqrt(2.0) * boost::math::erf_inv(2.0 * pc - 1.0);
}

double log_sum_exp(const std::vector<double> &xs)
{
    double m = -std::numeric_limits<double>::infinity();
    for (double v : xs)
        if (v > m) m = v;
    if (!std::isfinite(m)) return m;
    double s = 0.0;
    for (double v : xs)
        s += std::exp(v - m);
    return m + std::log(s);
}

enum class ParamKind { Int, Float, LogUniform, Categorical };

enum class ChoiceKind { Int, Float, String, Bool };

struct ChoiceVal {
    ChoiceKind kind = ChoiceKind::Int;
    int64_t i_val = 0;
    double f_val = 0.0;
    std::string s_val;
    bool b_val = false;

    bool equals(const ChoiceVal &o) const
    {
        if (kind != o.kind) return false;
        switch (kind) {
        case ChoiceKind::Int:
            return i_val == o.i_val;
        case ChoiceKind::Float:
            return f_val == o.f_val;
        case ChoiceKind::String:
            return s_val == o.s_val;
        case ChoiceKind::Bool:
            return b_val == o.b_val;
        }
        return false;
    }
};

ChoiceVal read_param_value(EastValue *v, const char *fn)
{
    const char *tag = case_of(v, fn);
    EastValue *p = payload(v);
    ChoiceVal c;
    if (std::strcmp(tag, "int") == 0) {
        c.kind = ChoiceKind::Int;
        c.i_val = as_integer(p, fn);
    } else if (std::strcmp(tag, "float") == 0) {
        c.kind = ChoiceKind::Float;
        c.f_val = as_float(p, fn);
    } else if (std::strcmp(tag, "string") == 0) {
        c.kind = ChoiceKind::String;
        c.s_val = std::string(as_string(p, fn));
    } else if (std::strcmp(tag, "bool") == 0) {
        c.kind = ChoiceKind::Bool;
        c.b_val = as_boolean(p, fn);
    } else {
        throw Error(msg(fn, std::string("unknown ParamValueType case '") + tag + "'"));
    }
    return c;
}

EastValue *build_param_value(EastType *pv_type, const ChoiceVal &c, const char *fn)
{
    switch (c.kind) {
    case ChoiceKind::Int:
        return variant(pv_type, "int", east_integer(c.i_val));
    case ChoiceKind::Float:
        return variant(pv_type, "float", east_float(c.f_val));
    case ChoiceKind::String:
        return variant(pv_type, "string", east_string_len(c.s_val.data(), c.s_val.size()));
    case ChoiceKind::Bool:
        return variant(pv_type, "bool", east_boolean(c.b_val));
    }
    throw Error(msg(fn, "invalid ChoiceKind"));
}

struct ParamSpec {
    std::string name;
    ParamKind kind = ParamKind::Float;
    double low = 0.0;
    double high = 1.0;
    int64_t int_low = 1;
    int64_t int_high = 100;
    std::vector<ChoiceVal> choices;
};

/* One trial's internal numerical representation (per parameter):
 *   - Float: raw value in [low, high]
 *   - LogUniform: log(value) in [log(low), log(high)]
 *   - Int: integer value stored as double in [int_low, int_high]
 *   - Categorical: choice index stored as double in [0, K-1] */
struct TrialRecord {
    int64_t id = 0;
    std::vector<double> internal_vals;
    std::vector<ChoiceVal> values;
    double score = 0.0;
};

/* Optuna's `default_weights`: constant 1.0 for <= 25 observations, linear ramp
 * for older observations beyond the 25 most recent. */
std::vector<double> default_weights(size_t n)
{
    std::vector<double> w(n, 1.0);
    if (n > 25) {
        const size_t ramp = n - 25;
        const double lo = 1.0 / static_cast<double>(n);
        for (size_t i = 0; i < ramp; i++) {
            double t = (ramp > 1) ? static_cast<double>(i) / static_cast<double>(ramp - 1) : 0.0;
            w[i] = lo + t * (1.0 - lo);
        }
    }
    return w;
}

/* Univariate truncated-Gaussian Parzen estimator on [low_ext, high_ext]. */
struct ContinuousParzen {
    double low_ext = 0.0;
    double high_ext = 1.0;
    bool discrete_int = false;
    std::vector<double> weights;
    std::vector<double> mus;
    std::vector<double> sigmas;
    std::vector<double> norm_consts; // Phi((high - mu)/sigma) - Phi((low - mu)/sigma)

    void fit(const std::vector<double> &obs, double lo, double hi, bool is_int)
    {
        discrete_int = is_int;
        low_ext = is_int ? (lo - 0.5) : lo;
        high_ext = is_int ? (hi + 0.5) : hi;
        const double span = high_ext - low_ext;
        const size_t n = obs.size();

        // Observations (in chronological order) + 1 broad prior component
        std::vector<double> raw_w = default_weights(n);
        std::vector<std::pair<double, double> > comps;
        comps.reserve(n + 1);
        for (size_t i = 0; i < n; i++) {
            comps.push_back({obs[i], raw_w[i]});
        }
        const double prior_mu = 0.5 * (low_ext + high_ext);
        comps.push_back({prior_mu, kPriorWeight});

        // Sort components by mean to compute Optuna neighbor-distance bandwidths
        std::vector<size_t> order(comps.size());
        std::iota(order.begin(), order.end(), 0);
        std::sort(order.begin(), order.end(), [&](size_t a, size_t b) {
            return nan_safe_less(comps[a].first, comps[b].first);
        });

        const size_t m = comps.size();
        mus.resize(m);
        weights.resize(m);
        sigmas.resize(m);
        norm_consts.resize(m);

        size_t prior_pos = m - 1;
        double w_sum = 0.0;
        for (size_t i = 0; i < m; i++) {
            mus[i] = comps[order[i]].first;
            weights[i] = comps[order[i]].second;
            w_sum += weights[i];
            if (order[i] == n) prior_pos = i;
        }
        for (double &w : weights)
            w /= w_sum;

        const double max_sigma = std::max(span, 1e-12);
        const double magic_min = max_sigma / std::min(100.0, 1.0 + static_cast<double>(m));
        const double min_sigma = is_int ? std::max(1.0, magic_min) : std::max(1e-12, magic_min);

        for (size_t i = 0; i < m; i++) {
            double s = max_sigma;
            if (m > 1) {
                if (i == 0) {
                    s = mus[1] - mus[0];
                } else if (i + 1 == m) {
                    s = mus[m - 1] - mus[m - 2];
                } else {
                    s = std::max(mus[i] - mus[i - 1], mus[i + 1] - mus[i]);
                }
            }
            if (i == prior_pos) {
                s = max_sigma;
            } else {
                s = std::clamp(s, min_sigma, max_sigma);
            }
            sigmas[i] = s;
            double z_hi = (high_ext - mus[i]) / s;
            double z_lo = (low_ext - mus[i]) / s;
            norm_consts[i] = std::max(1e-300, normal_cdf(z_hi) - normal_cdf(z_lo));
        }
    }

    double sample(std::mt19937_64 &rng, double orig_lo, double orig_hi) const
    {
        if (orig_hi <= orig_lo) return orig_lo;
        std::discrete_distribution<size_t> pick(weights.begin(), weights.end());
        size_t k = pick(rng);
        double mu = mus[k];
        double sig = sigmas[k];
        double a = normal_cdf((low_ext - mu) / sig);
        double b = normal_cdf((high_ext - mu) / sig);
        if (b - a < 1e-15) {
            double x = std::clamp(mu, low_ext, high_ext);
            return discrete_int ? std::clamp(std::round(x), orig_lo, orig_hi) : x;
        }
        std::uniform_real_distribution<double> udist(a, b);
        double u = udist(rng);
        double x = mu + sig * normal_icdf(u);
        if (discrete_int) {
            return std::clamp(std::round(x), orig_lo, orig_hi);
        }
        return std::clamp(x, orig_lo, orig_hi);
    }

    double log_pdf(double x) const
    {
        const size_t m = mus.size();
        std::vector<double> terms(m);
        if (discrete_int) {
            double xr = std::round(x);
            double bin_lo = xr - 0.5;
            double bin_hi = xr + 0.5;
            for (size_t i = 0; i < m; i++) {
                double p_bin = normal_cdf((bin_hi - mus[i]) / sigmas[i]) -
                               normal_cdf((bin_lo - mus[i]) / sigmas[i]);
                double p = std::max(1e-300, p_bin / norm_consts[i]);
                terms[i] = std::log(weights[i]) + std::log(p);
            }
        } else {
            for (size_t i = 0; i < m; i++) {
                double z = (x - mus[i]) / sigmas[i];
                terms[i] = std::log(weights[i]) - kLogSqrt2Pi - std::log(sigmas[i]) - 0.5 * z * z -
                           std::log(norm_consts[i]);
            }
        }
        return log_sum_exp(terms);
    }
};

/* Dirichlet-smoothed categorical Parzen estimator. */
struct CategoricalParzen {
    std::vector<double> probs;

    void fit(const std::vector<size_t> &obs, size_t n_choices)
    {
        probs.assign(n_choices, kPriorWeight / static_cast<double>(n_choices));
        std::vector<double> w = default_weights(obs.size());
        double denom = kPriorWeight;
        for (size_t i = 0; i < obs.size(); i++) {
            if (obs[i] < n_choices) {
                probs[obs[i]] += w[i];
                denom += w[i];
            }
        }
        for (double &p : probs)
            p = std::max(1e-300, p / denom);
    }

    size_t sample(std::mt19937_64 &rng) const
    {
        std::discrete_distribution<size_t> pick(probs.begin(), probs.end());
        return pick(rng);
    }

    double log_prob(size_t idx) const
    {
        return std::log(probs[idx]);
    }
};

EastValue *build_named_params_array(EastType *arr_type, const std::vector<ParamSpec> &space,
                                    const std::vector<ChoiceVal> &vals, const char *fn)
{
    EastType *named_t = element_type(arr_type, fn);
    EastType *pv_t = field_type(named_t, "value", fn);
    ValuePtr out(array(arr_type, fn, space.size()));
    for (size_t i = 0; i < space.size(); i++) {
        StructBuilder sb(named_t, fn);
        sb.set("name", string(space[i].name));
        sb.set("value", build_param_value(pv_t, vals[i], fn));
        push(out.get(), sb.build());
    }
    return out.release();
}

ChoiceVal internal_to_choice(const ParamSpec &spec, double internal_val)
{
    ChoiceVal c;
    switch (spec.kind) {
    case ParamKind::Int: {
        int64_t iv = std::clamp(static_cast<int64_t>(std::llround(internal_val)), spec.int_low,
                                spec.int_high);
        c.kind = ChoiceKind::Int;
        c.i_val = iv;
        return c;
    }
    case ParamKind::Float:
        c.kind = ChoiceKind::Float;
        c.f_val = std::clamp(internal_val, spec.low, spec.high);
        return c;
    case ParamKind::LogUniform:
        c.kind = ChoiceKind::Float;
        c.f_val = std::clamp(std::exp(internal_val), spec.low, spec.high);
        return c;
    case ParamKind::Categorical: {
        size_t idx = static_cast<size_t>(
            std::clamp<int64_t>(static_cast<int64_t>(std::llround(internal_val)), 0,
                                static_cast<int64_t>(spec.choices.size()) - 1));
        return spec.choices[idx];
    }
    }
    return c;
}

double sample_prior_internal(const ParamSpec &spec, std::mt19937_64 &rng)
{
    switch (spec.kind) {
    case ParamKind::Int: {
        std::uniform_int_distribution<int64_t> d(spec.int_low, spec.int_high);
        return static_cast<double>(d(rng));
    }
    case ParamKind::Float: {
        if (spec.high <= spec.low) return spec.low;
        std::uniform_real_distribution<double> d(spec.low, spec.high);
        return d(rng);
    }
    case ParamKind::LogUniform: {
        double llo = std::log(spec.low);
        double lhi = std::log(spec.high);
        if (lhi <= llo) return llo;
        std::uniform_real_distribution<double> d(llo, lhi);
        return d(rng);
    }
    case ParamKind::Categorical: {
        std::uniform_int_distribution<size_t> d(0, spec.choices.size() - 1);
        return static_cast<double>(d(rng));
    }
    }
    return 0.0;
}

EvalResult optuna_optimize(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "optuna_optimize";
    (void)num_args;

    EastValue *space_arr = args[0];
    struct EastCompiledFn *objective = as_function(args[1], fn);
    EastValue *cfg = args[2];

    const size_t n_params = length(space_arr, fn);
    std::vector<ParamSpec> space;
    space.reserve(n_params);
    for (size_t i = 0; i < n_params; i++) {
        EastValue *ps = at(space_arr, i);
        ParamSpec spec;
        spec.name = std::string(as_string(field(ps, "name", fn), fn));
        const char *ktag = case_of(field(ps, "kind", fn), fn);
        EastValue *lo_opt = some_value(field(ps, "low", fn), fn);
        EastValue *hi_opt = some_value(field(ps, "high", fn), fn);
        EastValue *ch_opt = some_value(field(ps, "choices", fn), fn);

        if (std::strcmp(ktag, "int") == 0) {
            spec.kind = ParamKind::Int;
            double lo_d = lo_opt ? as_float(lo_opt, fn) : 1.0;
            double hi_d = hi_opt ? as_float(hi_opt, fn) : 100.0;
            constexpr double kMaxSafeInt = 4.503599627370496e15; // 2^52
            if (!std::isfinite(lo_d) || !std::isfinite(hi_d) || std::abs(lo_d) > kMaxSafeInt ||
                std::abs(hi_d) > kMaxSafeInt)
                throw Error(
                    msg(fn, "int param '" + spec.name + "' requires finite integer bounds"));
            spec.int_low = static_cast<int64_t>(lo_d);
            spec.int_high = static_cast<int64_t>(hi_d);
            if (spec.int_low > spec.int_high)
                throw Error(msg(fn, "int param '" + spec.name + "' has low > high"));
            spec.low = static_cast<double>(spec.int_low);
            spec.high = static_cast<double>(spec.int_high);
        } else if (std::strcmp(ktag, "float") == 0) {
            spec.kind = ParamKind::Float;
            spec.low = lo_opt ? as_float(lo_opt, fn) : 0.0;
            spec.high = hi_opt ? as_float(hi_opt, fn) : 1.0;
            if (!std::isfinite(spec.low) || !std::isfinite(spec.high) || spec.low > spec.high)
                throw Error(msg(fn, "float param '" + spec.name + "' requires finite low <= high"));
        } else if (std::strcmp(ktag, "log_uniform") == 0) {
            spec.kind = ParamKind::LogUniform;
            spec.low = lo_opt ? as_float(lo_opt, fn) : 1e-6;
            spec.high = hi_opt ? as_float(hi_opt, fn) : 1.0;
            if (!std::isfinite(spec.low) || !std::isfinite(spec.high) || spec.low <= 0.0 ||
                spec.low > spec.high)
                throw Error(msg(fn, "log_uniform param '" + spec.name +
                                        "' requires finite 0 < low <= high"));
        } else if (std::strcmp(ktag, "categorical") == 0) {
            spec.kind = ParamKind::Categorical;
            if (!ch_opt || length(ch_opt, fn) == 0)
                throw Error(msg(fn, "categorical param " + spec.name + " requires choices"));
            const size_t nc = length(ch_opt, fn);
            spec.choices.reserve(nc);
            for (size_t j = 0; j < nc; j++) {
                spec.choices.push_back(read_param_value(at(ch_opt, j), fn));
            }
        } else {
            throw Error(msg(fn, std::string("unknown parameter kind '") + ktag + "'"));
        }
        space.push_back(std::move(spec));
    }

    bool maximize = false;
    if (EastValue *dir = some_value(field(cfg, "direction", fn), fn)) {
        const char *dtag = case_of(dir, fn);
        if (std::strcmp(dtag, "maximize") == 0) {
            maximize = true;
        } else if (std::strcmp(dtag, "minimize") != 0) {
            throw Error(msg(fn, std::string("unknown direction '") + dtag + "'"));
        }
    }
    if (EastValue *pr = some_value(field(cfg, "pruner", fn), fn)) {
        const char *ptag = case_of(pr, fn);
        if (std::strcmp(ptag, "none") != 0 && std::strcmp(ptag, "median") != 0 &&
            std::strcmp(ptag, "hyperband") != 0) {
            throw Error(msg(fn, std::string("unknown pruner '") + ptag + "'"));
        }
    }
    const int64_t n_trials = as_integer(field(cfg, "n_trials", fn), fn);
    if (n_trials <= 0) throw Error(msg(fn, "n_trials must be positive"));

    uint64_t seed = 0;
    if (EastValue *rs = some_value(field(cfg, "random_state", fn), fn)) {
        seed = static_cast<uint64_t>(as_integer(rs, fn));
    } else {
        std::random_device rd;
        seed = (static_cast<uint64_t>(rd()) << 32) ^ static_cast<uint64_t>(rd());
    }
    std::mt19937_64 rng(seed);

    // Optional warm-start trial enqueued as trial 0
    bool has_initial = false;
    std::unordered_map<std::string, ChoiceVal> initial_map;
    if (EastValue *init_arr = some_value(field(cfg, "initial_params", fn), fn)) {
        has_initial = true;
        const size_t ni = length(init_arr, fn);
        for (size_t i = 0; i < ni; i++) {
            EastValue *np = at(init_arr, i);
            std::string pname(as_string(field(np, "name", fn), fn));
            initial_map[pname] = read_param_value(field(np, "value", fn), fn);
        }
    }

    EastType *best_params_type = field_type(output_type, "best_params", fn);
    EastType *trials_type = field_type(output_type, "trials", fn);
    EastType *trial_elem_type = element_type(trials_type, fn);
    EastType *trial_params_type = field_type(trial_elem_type, "params", fn);

    std::vector<TrialRecord> completed;
    completed.reserve(static_cast<size_t>(n_trials));

    auto is_better = [&](double a, double b) -> bool {
        if (std::isnan(a)) return false;
        if (std::isnan(b)) return true;
        return maximize ? (a > b) : (a < b);
    };

    for (int64_t t = 0; t < n_trials; t++) {
        std::vector<double> internal_vals(n_params, 0.0);
        std::vector<ChoiceVal> trial_vals(n_params);

        // Compute good/bad split if past startup phase
        const bool use_tpe = (completed.size() >= kStartupTrials) && !(t == 0 && has_initial);
        std::vector<size_t> below_idx;
        std::vector<size_t> above_idx;
        if (use_tpe) {
            std::vector<size_t> valid_idx;
            valid_idx.reserve(completed.size());
            for (size_t k = 0; k < completed.size(); k++) {
                if (std::isfinite(completed[k].score)) valid_idx.push_back(k);
            }
            if (valid_idx.size() >= kStartupTrials) {
                std::stable_sort(valid_idx.begin(), valid_idx.end(), [&](size_t a, size_t b) {
                    return maximize ? (completed[a].score > completed[b].score)
                                    : (completed[a].score < completed[b].score);
                });
                size_t n_below = std::min<size_t>(
                    static_cast<size_t>(std::ceil(0.1 * static_cast<double>(valid_idx.size()))),
                    25);
                n_below = std::clamp<size_t>(n_below, 1, valid_idx.size() - 1);
                below_idx.assign(valid_idx.begin(),
                                 valid_idx.begin() + static_cast<ptrdiff_t>(n_below));
                above_idx.assign(valid_idx.begin() + static_cast<ptrdiff_t>(n_below),
                                 valid_idx.end());
                // Preserve chronological trial order inside each group for default_weights()
                std::sort(below_idx.begin(), below_idx.end());
                std::sort(above_idx.begin(), above_idx.end());
            }
        }

        for (size_t p = 0; p < n_params; p++) {
            const ParamSpec &spec = space[p];

            // Trial 0 warm-start override if named in initial_params
            if (t == 0 && has_initial) {
                auto it = initial_map.find(spec.name);
                if (it != initial_map.end()) {
                    const ChoiceVal &iv = it->second;
                    if (spec.kind == ParamKind::Int) {
                        int64_t v = 0;
                        if (iv.kind == ChoiceKind::Int) {
                            v = iv.i_val;
                        } else if (iv.kind == ChoiceKind::Float && std::isfinite(iv.f_val)) {
                            v = static_cast<int64_t>(std::llround(iv.f_val));
                        } else {
                            throw Error(msg(fn, "initial_params '" + spec.name +
                                                    "' must be an integer or finite float"));
                        }
                        if (v < spec.int_low || v > spec.int_high)
                            throw Error(msg(fn, "initial_params '" + spec.name + "' out of range"));
                        internal_vals[p] = static_cast<double>(v);
                        trial_vals[p] = internal_to_choice(spec, internal_vals[p]);
                        continue;
                    } else if (spec.kind == ParamKind::Float) {
                        double v = 0.0;
                        if (iv.kind == ChoiceKind::Float) {
                            v = iv.f_val;
                        } else if (iv.kind == ChoiceKind::Int) {
                            v = static_cast<double>(iv.i_val);
                        } else {
                            throw Error(msg(fn, "initial_params '" + spec.name +
                                                    "' must be a float or integer"));
                        }
                        if (!std::isfinite(v) || v < spec.low || v > spec.high)
                            throw Error(msg(fn, "initial_params '" + spec.name + "' out of range"));
                        internal_vals[p] = v;
                        trial_vals[p] = internal_to_choice(spec, internal_vals[p]);
                        continue;
                    } else if (spec.kind == ParamKind::LogUniform) {
                        double v = 0.0;
                        if (iv.kind == ChoiceKind::Float) {
                            v = iv.f_val;
                        } else if (iv.kind == ChoiceKind::Int) {
                            v = static_cast<double>(iv.i_val);
                        } else {
                            throw Error(msg(fn, "initial_params '" + spec.name +
                                                    "' must be a float or integer"));
                        }
                        if (!std::isfinite(v) || v < spec.low || v > spec.high)
                            throw Error(msg(fn, "initial_params '" + spec.name + "' out of range"));
                        internal_vals[p] = std::log(v);
                        trial_vals[p] = internal_to_choice(spec, internal_vals[p]);
                        continue;
                    } else if (spec.kind == ParamKind::Categorical) {
                        bool matched = false;
                        for (size_t ci = 0; ci < spec.choices.size(); ci++) {
                            if (spec.choices[ci].equals(iv)) {
                                internal_vals[p] = static_cast<double>(ci);
                                trial_vals[p] = spec.choices[ci];
                                matched = true;
                                break;
                            }
                        }
                        if (!matched) {
                            throw Error(msg(fn, "initial_params '" + spec.name +
                                                    "' is not in categorical choices"));
                        }
                        continue;
                    }
                }
            }

            if (below_idx.empty()) {
                internal_vals[p] = sample_prior_internal(spec, rng);
                trial_vals[p] = internal_to_choice(spec, internal_vals[p]);
                continue;
            }

            if (spec.kind == ParamKind::Categorical) {
                const size_t K = spec.choices.size();
                if (K <= 1) {
                    internal_vals[p] = 0.0;
                    trial_vals[p] = spec.choices[0];
                    continue;
                }
                std::vector<size_t> b_obs;
                std::vector<size_t> a_obs;
                b_obs.reserve(below_idx.size());
                a_obs.reserve(above_idx.size());
                for (size_t idx : below_idx)
                    b_obs.push_back(
                        static_cast<size_t>(std::llround(completed[idx].internal_vals[p])));
                for (size_t idx : above_idx)
                    a_obs.push_back(
                        static_cast<size_t>(std::llround(completed[idx].internal_vals[p])));
                CategoricalParzen l_est, g_est;
                l_est.fit(b_obs, K);
                g_est.fit(a_obs, K);
                size_t best_c = l_est.sample(rng);
                double best_ei = l_est.log_prob(best_c) - g_est.log_prob(best_c);
                for (size_t cand = 1; cand < kEiCandidates; cand++) {
                    size_t c = l_est.sample(rng);
                    double ei = l_est.log_prob(c) - g_est.log_prob(c);
                    if (ei > best_ei) {
                        best_ei = ei;
                        best_c = c;
                    }
                }
                internal_vals[p] = static_cast<double>(best_c);
                trial_vals[p] = spec.choices[best_c];
            } else {
                const bool is_int = (spec.kind == ParamKind::Int);
                const double dom_lo =
                    (spec.kind == ParamKind::LogUniform) ? std::log(spec.low) : spec.low;
                const double dom_hi =
                    (spec.kind == ParamKind::LogUniform) ? std::log(spec.high) : spec.high;
                if (dom_hi <= dom_lo) {
                    internal_vals[p] = dom_lo;
                    trial_vals[p] = internal_to_choice(spec, dom_lo);
                    continue;
                }
                std::vector<double> b_obs;
                std::vector<double> a_obs;
                b_obs.reserve(below_idx.size());
                a_obs.reserve(above_idx.size());
                for (size_t idx : below_idx)
                    b_obs.push_back(completed[idx].internal_vals[p]);
                for (size_t idx : above_idx)
                    a_obs.push_back(completed[idx].internal_vals[p]);

                ContinuousParzen l_est, g_est;
                l_est.fit(b_obs, dom_lo, dom_hi, is_int);
                g_est.fit(a_obs, dom_lo, dom_hi, is_int);

                double best_x = l_est.sample(rng, dom_lo, dom_hi);
                double best_ei = l_est.log_pdf(best_x) - g_est.log_pdf(best_x);
                for (size_t cand = 1; cand < kEiCandidates; cand++) {
                    double x = l_est.sample(rng, dom_lo, dom_hi);
                    double ei = l_est.log_pdf(x) - g_est.log_pdf(x);
                    if (ei > best_ei) {
                        best_ei = ei;
                        best_x = x;
                    }
                }
                internal_vals[p] = best_x;
                trial_vals[p] = internal_to_choice(spec, best_x);
            }
        }

        // Invoke East objective closure with Array<NamedParamType>
        ValuePtr params_val(build_named_params_array(best_params_type, space, trial_vals, fn));
        EastValue *argv[1] = {params_val.get()};
        EvalResultGuard rg(east_call(objective, argv, 1));
        if (rg.res.status == EVAL_ERROR) {
            std::string emsg =
                rg.res.error_message ? rg.res.error_message : "optuna objective failed";
            throw Error(emsg);
        }
        double score = as_float(rg.res.value, fn);

        if (std::isnan(score)) continue;
        TrialRecord rec;
        rec.id = t;
        rec.internal_vals = std::move(internal_vals);
        rec.values = std::move(trial_vals);
        rec.score = score;
        completed.push_back(std::move(rec));
    }

    if (completed.empty()) {
        throw Error(msg(fn, "No trials are completed yet"));
    }

    size_t best_idx = 0;
    for (size_t i = 1; i < completed.size(); i++) {
        if (is_better(completed[i].score, completed[best_idx].score)) {
            best_idx = i;
        }
    }

    ValuePtr trials_arr(array(trials_type, fn, completed.size()));
    for (const TrialRecord &rec : completed) {
        StructBuilder tb(trial_elem_type, fn);
        tb.set("trial_id", east_integer(rec.id));
        tb.set("params", build_named_params_array(trial_params_type, space, rec.values, fn));
        tb.set("score", east_float(rec.score));
        push(trials_arr.get(), tb.build());
    }

    StructBuilder sb(output_type, fn);
    sb.set("best_params",
           build_named_params_array(best_params_type, space, completed[best_idx].values, fn));
    sb.set("best_score", east_float(completed[best_idx].score));
    sb.set("trials", trials_arr.release());
    return eval_ok(sb.build());
}

} // namespace

namespace east_ds
{

void register_optuna(PlatformRegistry *reg)
{
    platform_registry_add(reg, "optuna_optimize", platform_call<optuna_optimize>, false);
}

} // namespace east_ds
