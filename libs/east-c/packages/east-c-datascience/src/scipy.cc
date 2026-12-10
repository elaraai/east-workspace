/*
 * The SciPy family (18 functions):
 *   - Stats: scipy_stats_describe, scipy_stats_pearsonr, scipy_stats_spearmanr,
 *     scipy_stats_percentile, scipy_stats_percentileofscore, scipy_stats_iqr,
 *     scipy_stats_median, scipy_stats_mad, scipy_stats_robust (exact p-values
 *     via Boost.Math distributions)
 *   - Distribution & interpolation: scipy_histogram, scipy_kde_fit,
 *     scipy_kde_evaluate (E3KDE001), scipy_interpolate_1d_fit,
 *     scipy_interpolate_1d_predict (E3INT001)
 *   - Curve fitting & optimization: scipy_curve_fit (Eigen Levenberg-Marquardt
 *     + LBFGSpp), scipy_optimize_minimize, scipy_optimize_minimize_quadratic,
 *     scipy_optimize_dual_annealing (Tsallis generalized simulated annealing +
 *     LBFGSpp local search), invoking East function closures via east_call().
 */
#include "blob_codec.h"
#include "value_util.h"

#include <Eigen/Dense>
#include <LBFGS.h>
#include <LBFGSB.h>
#include <boost/math/distributions/beta.hpp>
#include <boost/math/distributions/students_t.hpp>
#include <boost/math/special_functions/gamma.hpp>
#include <boost/math/tools/minima.hpp>
#include <unsupported/Eigen/NonLinearOptimization>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <functional>
#include <limits>
#include <numeric>
#include <random>
#include <string>
#include <vector>

extern "C" {
EvalResult east_call(struct EastCompiledFn *fn, EastValue **args, size_t num_args);
}

namespace
{

using namespace east_ds;

constexpr char INTERP_MAGIC[8] = {'E', '3', 'I', 'N', 'T', '0', '0', '1'};
constexpr char KDE_MAGIC[8] = {'E', '3', 'K', 'D', 'E', '0', '0', '1'};
constexpr double kPi = 3.14159265358979323846;
constexpr double kSqrtEps = 1.4901161193847656e-8;

/* Distinguishes errors raised inside an East callback closure from solver
 * convergence failures so scipy_curve_fit propagates closure errors. */
struct ClosureError : public Error {
    using Error::Error;
};

struct EastCompiledFn *as_function(EastValue *v, const char *fn)
{
    if (!v || v->kind != EAST_VAL_FUNCTION || !v->data.function.compiled)
        throw Error(msg(fn, "expected a Function"));
    return v->data.function.compiled;
}

double call_scalar_objective(struct EastCompiledFn *compiled, const Eigen::VectorXd &x,
                             const char *fn)
{
    ValuePtr xv(east_vector_new_uninit(&east_float_type, static_cast<size_t>(x.size())));
    if (!xv) throw Error(msg(fn, "out of memory"));
    if (x.size() > 0)
        std::memcpy(xv.get()->data.vector.data, x.data(),
                    static_cast<size_t>(x.size()) * sizeof(double));
    EastValue *argv[1] = {xv.get()};
    EvalResultGuard rg(east_call(compiled, argv, 1));
    if (rg.res.status == EVAL_ERROR) {
        std::string emsg =
            rg.res.error_message ? rg.res.error_message : "objective function failed";
        throw ClosureError(emsg);
    }
    return as_float(rg.res.value, fn);
}

double call_custom_curve(struct EastCompiledFn *compiled, double x_val,
                         const Eigen::VectorXd &params, EastValue *fixed_params, const char *fn)
{
    ValuePtr xv(east_float(x_val));
    ValuePtr pv(east_vector_new_uninit(&east_float_type, static_cast<size_t>(params.size())));
    if (!xv || !pv) throw Error(msg(fn, "out of memory"));
    if (params.size() > 0) {
        std::memcpy(pv.get()->data.vector.data, params.data(),
                    static_cast<size_t>(params.size()) * sizeof(double));
    }
    EastValue *argv[3] = {xv.get(), pv.get(), fixed_params};
    EvalResultGuard rg(east_call(compiled, argv, 3));
    if (rg.res.status == EVAL_ERROR) {
        std::string emsg =
            rg.res.error_message ? rg.res.error_message : "custom curve function failed";
        throw ClosureError(emsg);
    }
    return as_float(rg.res.value, fn);
}

/* ---- statistics helpers ----------------------------------------------- */

double percentile_sorted(const std::vector<double> &s, double q)
{
    const size_t n = s.size();
    if (n == 0 || std::isnan(q)) return std::numeric_limits<double>::quiet_NaN();
    if (n == 1) return s[0];
    double pos = (q / 100.0) * static_cast<double>(n - 1);
    if (pos <= 0.0) return s.front();
    if (pos >= static_cast<double>(n - 1)) return s.back();
    size_t lo = static_cast<size_t>(std::floor(pos));
    size_t hi = std::min(lo + 1, n - 1);
    double frac = pos - static_cast<double>(lo);
    return s[lo] + frac * (s[hi] - s[lo]);
}

double median_unsorted(std::vector<double> v)
{
    std::sort(v.begin(), v.end(), nan_safe_less);
    return percentile_sorted(v, 50.0);
}

std::vector<double> average_ranks(const std::vector<double> &a)
{
    const size_t n = a.size();
    std::vector<size_t> idx(n);
    std::iota(idx.begin(), idx.end(), 0);
    std::sort(idx.begin(), idx.end(),
              [&](size_t i, size_t j) { return nan_safe_less(a[i], a[j]); });
    std::vector<double> ranks(n);
    size_t i = 0;
    while (i < n) {
        size_t j = i + 1;
        while (j < n && a[idx[j]] == a[idx[i]])
            j++;
        double avg = 0.5 * static_cast<double>(i + 1 + j);
        for (size_t k = i; k < j; k++)
            ranks[idx[k]] = avg;
        i = j;
    }
    return ranks;
}

double pearson_r_raw(const std::vector<double> &x, const std::vector<double> &y)
{
    const size_t n = x.size();
    if (n < 2) return std::numeric_limits<double>::quiet_NaN();
    double mx = 0.0, my = 0.0;
    for (size_t i = 0; i < n; i++) {
        mx += x[i];
        my += y[i];
    }
    mx /= static_cast<double>(n);
    my /= static_cast<double>(n);
    double num = 0.0, dx2 = 0.0, dy2 = 0.0;
    for (size_t i = 0; i < n; i++) {
        double dx = x[i] - mx;
        double dy = y[i] - my;
        num += dx * dy;
        dx2 += dx * dx;
        dy2 += dy * dy;
    }
    if (dx2 == 0.0 || dy2 == 0.0) return std::numeric_limits<double>::quiet_NaN();
    return std::clamp(num / std::sqrt(dx2 * dy2), -1.0, 1.0);
}

/* ---- stats platform functions ----------------------------------------- */

EvalResult stats_describe(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_stats_describe";
    (void)num_args;
    std::vector<double> d = vector_floats(args[0], fn);
    const size_t n = d.size();
    if (n == 0) throw Error(msg(fn, "input must not be empty"));

    double mn = d[0], mx = d[0], sum = 0.0;
    for (double v : d) {
        if (v < mn) mn = v;
        if (v > mx) mx = v;
        sum += v;
    }
    double mean = sum / static_cast<double>(n);
    double m2 = 0.0, m3 = 0.0, m4 = 0.0;
    for (double v : d) {
        double diff = v - mean;
        double diff2 = diff * diff;
        m2 += diff2;
        m3 += diff2 * diff;
        m4 += diff2 * diff2;
    }
    double variance =
        n > 1 ? m2 / static_cast<double>(n - 1) : std::numeric_limits<double>::quiet_NaN();
    double m2_pop = m2 / static_cast<double>(n);
    double m3_pop = m3 / static_cast<double>(n);
    double m4_pop = m4 / static_cast<double>(n);
    double skewness =
        m2_pop > 0.0 ? m3_pop / std::pow(m2_pop, 1.5) : std::numeric_limits<double>::quiet_NaN();
    double kurtosis = m2_pop > 0.0 ? (m4_pop / (m2_pop * m2_pop)) - 3.0
                                   : std::numeric_limits<double>::quiet_NaN();

    StructBuilder sb(output_type, fn);
    sb.set("count", east_integer(static_cast<int64_t>(n)));
    sb.set("mean", east_float(mean));
    sb.set("variance", east_float(variance));
    sb.set("skewness", east_float(skewness));
    sb.set("kurtosis", east_float(kurtosis));
    sb.set("min", east_float(mn));
    sb.set("max", east_float(mx));
    return eval_ok(sb.build());
}

EvalResult stats_pearsonr(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_stats_pearsonr";
    (void)num_args;
    std::vector<double> x = vector_floats(args[0], fn);
    std::vector<double> y = vector_floats(args[1], fn);
    if (x.size() != y.size() || x.size() < 2)
        throw Error(msg(fn, "x and y must have the same length >= 2"));
    double r = pearson_r_raw(x, y);
    double p = std::numeric_limits<double>::quiet_NaN();
    if (!std::isnan(r)) {
        if (x.size() == 2) {
            p = 1.0;
        } else if (std::abs(r) >= 1.0) {
            p = 0.0;
        } else {
            double ab = 0.5 * static_cast<double>(x.size()) - 1.0;
            boost::math::beta_distribution<double> dist(ab, ab);
            p = 2.0 * boost::math::cdf(dist, 0.5 * (1.0 - std::abs(r)));
            p = std::clamp(p, 0.0, 1.0);
        }
    }
    StructBuilder sb(output_type, fn);
    sb.set("correlation", east_float(r));
    sb.set("pvalue", east_float(p));
    return eval_ok(sb.build());
}

EvalResult stats_spearmanr(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_stats_spearmanr";
    (void)num_args;
    std::vector<double> x = vector_floats(args[0], fn);
    std::vector<double> y = vector_floats(args[1], fn);
    if (x.size() != y.size() || x.size() < 2)
        throw Error(msg(fn, "x and y must have the same length >= 2"));
    std::vector<double> rx = average_ranks(x);
    std::vector<double> ry = average_ranks(y);
    double r = pearson_r_raw(rx, ry);
    double p = std::numeric_limits<double>::quiet_NaN();
    if (!std::isnan(r)) {
        const size_t n = x.size();
        if (n <= 2) {
            p = std::numeric_limits<double>::quiet_NaN();
        } else if (std::abs(r) >= 1.0) {
            p = 0.0;
        } else {
            double dof = static_cast<double>(n - 2);
            double t = r * std::sqrt(dof / std::max(1e-300, (1.0 - r) * (1.0 + r)));
            boost::math::students_t dist(dof);
            p = 2.0 * boost::math::cdf(boost::math::complement(dist, std::abs(t)));
            p = std::clamp(p, 0.0, 1.0);
        }
    }
    StructBuilder sb(output_type, fn);
    sb.set("correlation", east_float(r));
    sb.set("pvalue", east_float(p));
    return eval_ok(sb.build());
}

EvalResult stats_percentile(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_stats_percentile";
    (void)num_args;
    (void)output_type;
    std::vector<double> d = vector_floats(args[0], fn);
    std::vector<double> qs = vector_floats(args[1], fn);
    std::sort(d.begin(), d.end(), nan_safe_less);
    std::vector<double> out(qs.size());
    for (size_t i = 0; i < qs.size(); i++)
        out[i] = percentile_sorted(d, qs[i]);
    return eval_ok(float_vector(out));
}

EvalResult stats_percentileofscore(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_stats_percentileofscore";
    (void)num_args;
    (void)output_type;
    std::vector<double> d = vector_floats(args[0], fn);
    double score = as_float(args[1], fn);
    if (d.empty()) return eval_ok(east_float(std::numeric_limits<double>::quiet_NaN()));
    size_t left = 0, right = 0;
    for (double v : d) {
        if (v < score) left++;
        if (v <= score) right++;
    }
    double pct = (static_cast<double>(right + left + (right > left ? 1u : 0u)) * 50.0) /
                 static_cast<double>(d.size());
    return eval_ok(east_float(pct));
}

EvalResult stats_iqr(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_stats_iqr";
    (void)num_args;
    (void)output_type;
    std::vector<double> d = vector_floats(args[0], fn);
    std::sort(d.begin(), d.end(), nan_safe_less);
    return eval_ok(east_float(percentile_sorted(d, 75.0) - percentile_sorted(d, 25.0)));
}

EvalResult stats_median(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_stats_median";
    (void)num_args;
    (void)output_type;
    std::vector<double> d = vector_floats(args[0], fn);
    return eval_ok(east_float(median_unsorted(std::move(d))));
}

EvalResult stats_mad(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_stats_mad";
    (void)num_args;
    (void)output_type;
    std::vector<double> d = vector_floats(args[0], fn);
    double med = median_unsorted(d);
    for (double &v : d)
        v = std::abs(v - med);
    return eval_ok(east_float(median_unsorted(std::move(d))));
}

EvalResult stats_robust(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_stats_robust";
    (void)num_args;
    std::vector<double> d = vector_floats(args[0], fn);
    std::sort(d.begin(), d.end(), nan_safe_less);
    double med = percentile_sorted(d, 50.0);
    double q1 = percentile_sorted(d, 25.0);
    double q3 = percentile_sorted(d, 75.0);
    std::vector<double> dev(d.size());
    for (size_t i = 0; i < d.size(); i++)
        dev[i] = std::abs(d[i] - med);
    double mad = median_unsorted(std::move(dev));

    StructBuilder sb(output_type, fn);
    sb.set("median", east_float(med));
    sb.set("iqr", east_float(q3 - q1));
    sb.set("mad", east_float(mad));
    sb.set("q1", east_float(q1));
    sb.set("q3", east_float(q3));
    return eval_ok(sb.build());
}

/* ---- histogram -------------------------------------------------------- */

size_t auto_bin_count(const std::vector<double> &sorted, double lo, double hi,
                      const std::string &method)
{
    const size_t n = sorted.size();
    if (n == 0 || hi <= lo) return 1;
    double span = hi - lo;
    auto from_width = [&](double h) -> size_t {
        if (h <= 0.0 || !std::isfinite(h)) return 1;
        double est = std::ceil(span / h);
        if (!std::isfinite(est) || est <= 1.0) return 1;
        return static_cast<size_t>(std::min(est, 1e6));
    };
    auto sturges = [&]() -> size_t {
        return static_cast<size_t>(std::ceil(std::log2(static_cast<double>(n)) + 1.0));
    };
    auto fd = [&]() -> double {
        double iqr = percentile_sorted(sorted, 75.0) - percentile_sorted(sorted, 25.0);
        return 2.0 * iqr * std::pow(static_cast<double>(n), -1.0 / 3.0);
    };
    if (method == "sturges") return sturges();
    if (method == "sqrt") return static_cast<size_t>(std::ceil(std::sqrt(static_cast<double>(n))));
    if (method == "rice")
        return static_cast<size_t>(std::ceil(2.0 * std::pow(static_cast<double>(n), 1.0 / 3.0)));
    if (method == "fd") return from_width(fd());
    if (method == "scott") {
        double mean = std::accumulate(sorted.begin(), sorted.end(), 0.0) / static_cast<double>(n);
        double var = 0.0;
        for (double v : sorted)
            var += (v - mean) * (v - mean);
        double sd = std::sqrt(var / static_cast<double>(n));
        return from_width(sd * std::pow(24.0 * std::sqrt(kPi) / static_cast<double>(n), 1.0 / 3.0));
    }
    if (method == "doane") {
        if (n <= 2) return 1;
        double mean = std::accumulate(sorted.begin(), sorted.end(), 0.0) / static_cast<double>(n);
        double m2 = 0.0, m3 = 0.0;
        for (double v : sorted) {
            double df = v - mean;
            m2 += df * df;
            m3 += df * df * df;
        }
        m2 /= static_cast<double>(n);
        m3 /= static_cast<double>(n);
        double g1 = m2 > 0.0 ? m3 / std::pow(m2, 1.5) : 0.0;
        double nd = static_cast<double>(n);
        double sg1 = std::sqrt(6.0 * (nd - 2.0) / ((nd + 1.0) * (nd + 3.0)));
        return static_cast<size_t>(
            std::ceil(1.0 + std::log2(nd) + std::log2(1.0 + std::abs(g1) / sg1)));
    }
    // "auto": max of sturges and fd (matches numpy.histogram)
    double h_fd = fd();
    size_t n_st = sturges();
    if (h_fd <= 0.0) return n_st;
    return std::max(n_st, from_width(h_fd));
}

EvalResult histogram(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_histogram";
    (void)num_args;
    std::vector<double> data = vector_floats(args[0], fn);
    EastValue *cfg = args[1];

    int64_t bins_val = 10;
    if (EastValue *v = some_value(field(cfg, "bins", fn), fn)) bins_val = as_integer(v, fn);
    std::string bin_method;
    if (EastValue *v = some_value(field(cfg, "bin_method", fn), fn)) bin_method = case_of(v, fn);

    bool has_rmin = false, has_rmax = false;
    double rmin = 0.0, rmax = 0.0;
    if (EastValue *v = some_value(field(cfg, "range_min", fn), fn)) {
        has_rmin = true;
        rmin = as_float(v, fn);
    }
    if (EastValue *v = some_value(field(cfg, "range_max", fn), fn)) {
        has_rmax = true;
        rmax = as_float(v, fn);
    }
    bool density = false;
    if (EastValue *v = some_value(field(cfg, "density", fn), fn)) density = as_boolean(v, fn);
    bool has_weights = false;
    std::vector<double> weights;
    if (EastValue *v = some_value(field(cfg, "weights", fn), fn)) {
        has_weights = true;
        weights = vector_floats(v, fn);
        if (weights.size() != data.size())
            throw Error(msg(fn, "weights must have the same length as data"));
    }

    double lo = 0.0, hi = 1.0;
    if (has_rmin && has_rmax) {
        if (!std::isfinite(rmin) || !std::isfinite(rmax) || rmin > rmax)
            throw Error(
                msg(fn, "range_min and range_max must be finite with range_min <= range_max"));
        lo = rmin;
        hi = rmax;
    } else if (!data.empty()) {
        auto [mn, mx] = std::minmax_element(data.begin(), data.end(), nan_safe_less);
        lo = *mn;
        hi = *mx;
        if (!std::isfinite(lo) || !std::isfinite(hi))
            throw Error(msg(fn, "data contains non-finite values"));
    }
    if (lo == hi) {
        lo -= 0.5;
        hi += 0.5;
    }

    size_t n_bins = 1;
    if (!bin_method.empty()) {
        if (has_weights)
            throw Error(msg(fn, "Automated estimation of the number of bins is not supported for "
                                "weighted data"));
        std::vector<double> in_range;
        in_range.reserve(data.size());
        for (double v : data)
            if (v >= lo && v <= hi) in_range.push_back(v);
        std::sort(in_range.begin(), in_range.end(), nan_safe_less);
        n_bins = auto_bin_count(in_range, lo, hi, bin_method);
    } else {
        if (bins_val < 1) throw Error(msg(fn, "bins must be >= 1"));
        n_bins = static_cast<size_t>(bins_val);
    }

    std::vector<double> edges(n_bins + 1);
    double width = (hi - lo) / static_cast<double>(n_bins);
    for (size_t i = 0; i <= n_bins; i++)
        edges[i] = (i == n_bins) ? hi : (lo + static_cast<double>(i) * width);

    std::vector<double> counts(n_bins, 0.0);
    for (size_t i = 0; i < data.size(); i++) {
        double v = data[i];
        if (v < lo || v > hi) continue;
        double w = has_weights ? weights[i] : 1.0;
        size_t b = 0;
        if (v == hi) {
            b = n_bins - 1;
        } else {
            b = static_cast<size_t>(std::floor((v - lo) / width));
            if (b >= n_bins) b = n_bins - 1;
        }
        counts[b] += w;
    }

    if (density) {
        double total = std::accumulate(counts.begin(), counts.end(), 0.0);
        if (total > 0.0) {
            for (size_t b = 0; b < n_bins; b++) {
                double bw = edges[b + 1] - edges[b];
                counts[b] /= (total * bw);
            }
        }
    }

    StructBuilder sb(output_type, fn);
    sb.set("counts", float_vector(counts));
    sb.set("bin_edges", float_vector(edges));
    return eval_ok(sb.build());
}

/* ---- KDE (E3KDE001) --------------------------------------------------- */

EvalResult kde_fit(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_kde_fit";
    (void)num_args;
    std::vector<double> data = vector_floats(args[0], fn);
    const size_t n = data.size();
    if (n < 2) throw Error(msg(fn, "KDE requires at least 2 data points"));
    for (double v : data)
        if (!std::isfinite(v)) throw Error(msg(fn, "KDE data must be finite"));

    EastValue *cfg = args[1];
    std::vector<double> w(n, 1.0 / static_cast<double>(n));
    if (EastValue *wv = some_value(field(cfg, "weights", fn), fn)) {
        w = vector_floats(wv, fn);
        if (w.size() != n) throw Error(msg(fn, "weights must have the same length as data"));
        for (double wi : w)
            if (!std::isfinite(wi) || wi < 0.0)
                throw Error(msg(fn, "weights must be finite and non-negative"));
        double wsum = std::accumulate(w.begin(), w.end(), 0.0);
        if (!std::isfinite(wsum) || wsum <= 0.0)
            throw Error(msg(fn, "weights sum must be positive"));
        for (double &wi : w)
            wi /= wsum;
    }

    double sum_w2 = 0.0;
    double mean = 0.0;
    for (size_t i = 0; i < n; i++) {
        sum_w2 += w[i] * w[i];
        mean += w[i] * data[i];
    }
    double n_eff = 1.0 / sum_w2;
    double var_num = 0.0;
    for (size_t i = 0; i < n; i++) {
        double df = data[i] - mean;
        var_num += w[i] * df * df;
    }
    double data_cov = var_num / std::max(1e-300, 1.0 - sum_w2);

    double factor = std::pow(n_eff, -0.2); // scott default for d=1
    if (EastValue *bs = some_value(field(cfg, "bandwidth_scalar", fn), fn)) {
        factor = as_float(bs, fn);
        if (!std::isfinite(factor) || factor <= 0.0)
            throw Error(msg(fn, "bandwidth_scalar must be finite and positive"));
    } else if (EastValue *bm = some_value(field(cfg, "bandwidth", fn), fn)) {
        std::string tag = case_of(bm, fn);
        if (tag == "silverman") {
            factor = std::pow(n_eff * 3.0 / 4.0, -0.2);
        } else {
            factor = std::pow(n_eff, -0.2);
        }
    }

    double cov = data_cov * factor * factor;
    if (!std::isfinite(cov) || cov <= 0.0)
        throw Error(msg(fn, "data variance must be positive for KDE"));
    double inv_cov = 1.0 / cov;
    double norm_factor = std::sqrt(2.0 * kPi * cov);

    auto [mn, mx] = std::minmax_element(data.begin(), data.end());

    BlobWriter bw(KDE_MAGIC);
    bw.f64(factor);
    bw.f64(inv_cov);
    bw.f64(norm_factor);
    bw.f64_vec(data);
    bw.f64_vec(w);

    EastType *pt = case_type(output_type, "scipy_kde", fn);
    EastType *meta_t = field_type(pt, "metadata", fn);
    StructBuilder meta(meta_t, fn);
    meta.set("bandwidth", east_float(factor));
    meta.set("data_min", east_float(*mn));
    meta.set("data_max", east_float(*mx));

    StructBuilder sb(pt, fn);
    sb.set("data", bw.to_blob());
    sb.set("metadata", meta.build());
    return eval_ok(variant(output_type, "scipy_kde", sb.build()));
}

EvalResult kde_evaluate(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_kde_evaluate";
    (void)num_args;
    (void)output_type;
    const char *got = case_of(args[0], fn);
    if (std::strcmp(got, "scipy_kde") != 0)
        throw Error(msg(fn, std::string("Expected scipy_kde, got ") + got));
    EastValue *p = payload(args[0]);
    std::string_view raw = blob_bytes(field(p, "data", fn), fn);

    BlobReader r(raw, KDE_MAGIC, fn);
    (void)r.f64(); // bandwidth
    double inv_cov = r.f64();
    double norm_factor = r.f64();
    std::vector<double> dataset = r.f64_vec();
    std::vector<double> weights = r.f64_vec();
    r.finish();
    if (weights.size() != dataset.size() || !std::isfinite(norm_factor) || norm_factor <= 0.0)
        throw Error(msg(fn, "corrupted KDE model blob"));

    std::vector<double> pts = vector_floats(args[1], fn);
    std::vector<double> dens(pts.size(), 0.0);
    for (size_t i = 0; i < pts.size(); i++) {
        double acc = 0.0;
        for (size_t j = 0; j < dataset.size(); j++) {
            double df = pts[i] - dataset[j];
            acc += weights[j] * std::exp(-0.5 * df * df * inv_cov);
        }
        dens[i] = acc / norm_factor;
    }
    return eval_ok(float_vector(dens));
}

/* ---- 1-D interpolation (E3INT001) ------------------------------------- */

double bspline_basis(int i, int k, double x, const std::vector<double> &t, int n_ctrl)
{
    if (k == 0) {
        if (x < t[static_cast<size_t>(i)]) return 0.0;
        if (x < t[static_cast<size_t>(i + 1)]) return 1.0;
        if (i + 1 == n_ctrl && x == t[static_cast<size_t>(i + 1)]) return 1.0;
        return 0.0;
    }
    double denom1 = t[static_cast<size_t>(i + k)] - t[static_cast<size_t>(i)];
    double denom2 = t[static_cast<size_t>(i + k + 1)] - t[static_cast<size_t>(i + 1)];
    double v = 0.0;
    if (denom1 > 0.0)
        v += ((x - t[static_cast<size_t>(i)]) / denom1) * bspline_basis(i, k - 1, x, t, n_ctrl);
    if (denom2 > 0.0)
        v += ((t[static_cast<size_t>(i + k + 1)] - x) / denom2) *
             bspline_basis(i + 1, k - 1, x, t, n_ctrl);
    return v;
}

double de_boor_eval(double x, int k, const std::vector<double> &t, const std::vector<double> &c)
{
    const int n = static_cast<int>(c.size());
    // Find knot interval mu in [k, n-1] with t[mu] <= x < t[mu+1]; clamp at ends for extrapolation
    int mu = k;
    if (x <= t[static_cast<size_t>(k)]) {
        mu = k;
    } else if (x >= t[static_cast<size_t>(n)]) {
        mu = n - 1;
    } else {
        auto it = std::upper_bound(t.begin() + k, t.begin() + n, x);
        mu = static_cast<int>(it - t.begin()) - 1;
        mu = std::clamp(mu, k, n - 1);
    }
    double d[4];
    for (int j = 0; j <= k; j++)
        d[j] = c[static_cast<size_t>(mu - k + j)];
    for (int r = 1; r <= k; r++) {
        for (int j = k; j >= r; j--) {
            int idx = mu - k + j;
            double denom = t[static_cast<size_t>(idx + k + 1 - r)] - t[static_cast<size_t>(idx)];
            double alpha = denom != 0.0 ? (x - t[static_cast<size_t>(idx)]) / denom : 0.0;
            d[j] = (1.0 - alpha) * d[j - 1] + alpha * d[j];
        }
    }
    return d[k];
}

void fit_bspline(const std::vector<double> &x, const std::vector<double> &y, int k,
                 std::vector<double> &t_out, std::vector<double> &c_out, const char *fn)
{
    const int n = static_cast<int>(x.size());
    if (n <= k) throw Error(msg(fn, "need at least k+1 points for spline interpolation"));
    // Not-a-knot interior knots matching scipy.interpolate.make_interp_spline
    t_out.resize(static_cast<size_t>(n + k + 1));
    for (int i = 0; i <= k; i++)
        t_out[static_cast<size_t>(i)] = x.front();
    for (int i = n; i < n + k + 1; i++)
        t_out[static_cast<size_t>(i)] = x.back();
    if (k == 3) {
        // Interior knots are x[2], x[3], ..., x[n-3] (not-a-knot)
        for (int i = 2; i <= n - 3; i++)
            t_out[static_cast<size_t>(i + 2)] = x[static_cast<size_t>(i)];
    } else if (k == 2) {
        // Midpoints of interior intervals (matches scipy _not_a_knot for even k=2):
        // n - 3 interior knots at t[3 .. n-1] = 0.5 * (x[i] + x[i+1]) for i = 1 .. n-3.
        for (int i = 1; i <= n - 3; i++)
            t_out[static_cast<size_t>(i + 2)] =
                0.5 * (x[static_cast<size_t>(i)] + x[static_cast<size_t>(i + 1)]);
    }

    Eigen::MatrixXd B = Eigen::MatrixXd::Zero(n, n);
    for (int r = 0; r < n; r++) {
        for (int j = 0; j < n; j++)
            B(r, j) = bspline_basis(j, k, x[static_cast<size_t>(r)], t_out, n);
    }
    Eigen::VectorXd rhs = Eigen::Map<const Eigen::VectorXd>(y.data(), n);
    Eigen::VectorXd coeff = B.partialPivLu().solve(rhs);
    c_out.assign(coeff.data(), coeff.data() + coeff.size());
}

EvalResult interpolate_1d_fit(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_interpolate_1d_fit";
    (void)num_args;
    std::vector<double> x = vector_floats(args[0], fn);
    std::vector<double> y = vector_floats(args[1], fn);
    if (x.size() != y.size() || x.size() < 2)
        throw Error(msg(fn, "x and y must have the same length >= 2"));
    for (size_t i = 0; i < x.size(); i++)
        if (!std::isfinite(x[i]) || !std::isfinite(y[i]))
            throw Error(msg(fn, "x and y must contain only finite values"));

    std::string kind = "linear";
    if (EastValue *kv = some_value(field(args[2], "kind", fn), fn)) kind = case_of(kv, fn);

    std::vector<size_t> order(x.size());
    std::iota(order.begin(), order.end(), 0);
    std::stable_sort(order.begin(), order.end(),
                     [&](size_t a, size_t b) { return nan_safe_less(x[a], x[b]); });
    std::vector<double> xs(x.size()), ys(y.size());
    for (size_t i = 0; i < x.size(); i++) {
        xs[i] = x[order[i]];
        ys[i] = y[order[i]];
        if (i > 0 && xs[i] <= xs[i - 1])
            throw Error(msg(fn, "x values must be strictly distinct for interpolation"));
    }

    uint8_t kind_id = 0;
    std::vector<double> t_arr, c_arr;
    if (kind == "quadratic") {
        kind_id = 1;
        fit_bspline(xs, ys, 2, t_arr, c_arr, fn);
    } else if (kind == "cubic") {
        kind_id = 2;
        fit_bspline(xs, ys, 3, t_arr, c_arr, fn);
    } else if (kind == "linear") {
        kind_id = 0;
    } else {
        throw Error(msg(fn, "Unknown interpolation kind: " + kind));
    }

    BlobWriter bw(INTERP_MAGIC);
    bw.u8(kind_id);
    bw.f64_vec(xs);
    bw.f64_vec(ys);
    bw.f64_vec(t_arr);
    bw.f64_vec(c_arr);

    EastType *pt = case_type(output_type, "scipy_interp_1d", fn);
    EastType *kind_t = field_type(pt, "kind", fn);
    StructBuilder sb(pt, fn);
    sb.set("data", bw.to_blob());
    sb.set("kind", variant(kind_t, kind.c_str()));
    return eval_ok(variant(output_type, "scipy_interp_1d", sb.build()));
}

EvalResult interpolate_1d_predict(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_interpolate_1d_predict";
    (void)num_args;
    (void)output_type;
    const char *got = case_of(args[0], fn);
    if (std::strcmp(got, "scipy_interp_1d") != 0)
        throw Error(msg(fn, std::string("Expected scipy_interp_1d, got ") + got));
    EastValue *p = payload(args[0]);
    std::string_view raw = blob_bytes(field(p, "data", fn), fn);

    BlobReader r(raw, INTERP_MAGIC, fn);
    uint8_t kind_id = r.u8();
    std::vector<double> xs = r.f64_vec();
    std::vector<double> ys = r.f64_vec();
    std::vector<double> t_arr = r.f64_vec();
    std::vector<double> c_arr = r.f64_vec();
    r.finish();

    std::vector<double> xq = vector_floats(args[1], fn);
    std::vector<double> out(xq.size());
    const size_t n = xs.size();
    if (kind_id == 0) {
        if (n < 2 || ys.size() != n) throw Error(msg(fn, "corrupted linear interpolation blob"));
        for (size_t i = 0; i < xq.size(); i++) {
            double v = xq[i];
            auto it = std::upper_bound(xs.begin(), xs.end(), v);
            size_t idx = (it == xs.begin()) ? 0 : static_cast<size_t>(it - xs.begin() - 1);
            if (idx >= n - 1) idx = n - 2;
            out[i] = ys[idx] + (v - xs[idx]) * (ys[idx + 1] - ys[idx]) / (xs[idx + 1] - xs[idx]);
        }
    } else if (kind_id == 1 || kind_id == 2) {
        int k = kind_id == 1 ? 2 : 3;
        if (c_arr.size() <= static_cast<size_t>(k) ||
            t_arr.size() != c_arr.size() + static_cast<size_t>(k) + 1)
            throw Error(msg(fn, "corrupted spline interpolation blob"));
        for (size_t i = 0; i < xq.size(); i++)
            out[i] = de_boor_eval(xq[i], k, t_arr, c_arr);
    } else {
        throw Error(msg(fn, "unknown interpolation kind id"));
    }
    return eval_ok(float_vector(out));
}

/* ---- optimization helpers --------------------------------------------- */

struct OptOutcome {
    Eigen::VectorXd x;
    double fun = 0.0;
    bool success = false;
    int64_t nit = 0;
};

using ScalarFn = std::function<double(const Eigen::VectorXd &)>;
using GradFn = std::function<void(const Eigen::VectorXd &, Eigen::VectorXd &)>;

GradFn central_diff_grad(const ScalarFn &f)
{
    return [f](const Eigen::VectorXd &x, Eigen::VectorXd &g) {
        g.resize(x.size());
        Eigen::VectorXd xp = x;
        for (Eigen::Index i = 0; i < x.size(); i++) {
            double h = kSqrtEps * std::max(1.0, std::abs(x[i]));
            double xi = x[i];
            xp[i] = xi + h;
            double fp = f(xp);
            xp[i] = xi - h;
            double fm = f(xp);
            xp[i] = xi;
            g[i] = (fp - fm) / (2.0 * h);
        }
    };
}

OptOutcome run_lbfgs(const ScalarFn &f, const GradFn &grad_f, Eigen::VectorXd x, int max_iter,
                     double tol)
{
    OptOutcome res;
    res.x = x;
    res.fun = f(x);
    LBFGSpp::LBFGSParam<double> param;
    param.epsilon = std::max(tol, 1e-12);
    param.epsilon_rel = 0.0;
    param.max_iterations = std::max(1, max_iter);
    param.max_linesearch = 40;
    // Use More-Thuente line search (same cubic/secant line search used by SciPy L-BFGS-B)
    // so strictly convex quadratics converge cleanly near float64 machine precision.
    LBFGSpp::LBFGSSolver<double, LBFGSpp::LineSearchMoreThuente> solver(param);

    auto obj = [&](const Eigen::VectorXd &v, Eigen::VectorXd &g) -> double {
        double val = f(v);
        grad_f(v, g);
        return val;
    };
    try {
        double fx = res.fun;
        int niter = solver.minimize(obj, x, fx);
        Eigen::VectorXd g_end(x.size());
        grad_f(x, g_end);
        res.x = x;
        res.fun = fx;
        res.nit = niter;
        res.success =
            std::isfinite(fx) && (g_end.lpNorm<Eigen::Infinity>() <= std::max(tol, 1e-12) ||
                                  niter < param.max_iterations);
    } catch (const ClosureError &) {
        throw;
    } catch (...) {
        // Near float64 rounding floor of f(x), line search may terminate when |df| < eps*|f|
        // while ||g|| is O(sqrt(eps) * (1 + |f|)). Report success only when gradient is truly tiny.
        Eigen::VectorXd g(x.size());
        double fx = f(x);
        grad_f(x, g);
        res.x = x;
        res.fun = fx;
        const double g_floor = std::max(tol, 1e-7 * (1.0 + std::abs(fx)));
        res.success = std::isfinite(fx) && (g.lpNorm<Eigen::Infinity>() <= g_floor);
    }
    return res;
}

/* Strong Wolfe line search (Nocedal & Wright Algorithms 3.5 & 3.6), matching
 * scipy.optimize._linesearch.line_search_wolfe2. */
bool strong_wolfe_line_search(const ScalarFn &f, const GradFn &grad_f, const Eigen::VectorXd &x,
                              const Eigen::VectorXd &d, double f0, double g0, double c1, double c2,
                              double &alpha_out, double &f_out, Eigen::VectorXd &g_out)
{
    auto phi = [&](double a, Eigen::VectorXd &g_buf) -> double {
        Eigen::VectorXd xa = x + a * d;
        double val = f(xa);
        if (std::isfinite(val)) grad_f(xa, g_buf);
        return val;
    };

    auto zoom = [&](double a_lo, double f_lo, double d_lo, double a_hi, double f_hi) -> bool {
        Eigen::VectorXd g_j(x.size());
        for (int it = 0; it < 20; it++) {
            // Safeguarded quadratic/bisection trial step
            double a_j = 0.5 * (a_lo + a_hi);
            double denom = 2.0 * (f_hi - f_lo - d_lo * (a_hi - a_lo));
            if (std::isfinite(denom) && std::abs(denom) > 1e-15) {
                double q = a_lo - d_lo * (a_hi - a_lo) * (a_hi - a_lo) / denom;
                double lo = std::min(a_lo, a_hi);
                double hi = std::max(a_lo, a_hi);
                double margin = 0.1 * (hi - lo);
                if (std::isfinite(q) && q > lo + margin && q < hi - margin) a_j = q;
            }
            double f_j = phi(a_j, g_j);
            if (!std::isfinite(f_j) || f_j > f0 + c1 * a_j * g0 || f_j >= f_lo) {
                a_hi = a_j;
                f_hi = f_j;
            } else {
                double d_j = g_j.dot(d);
                if (std::abs(d_j) <= -c2 * g0) {
                    alpha_out = a_j;
                    f_out = f_j;
                    g_out = g_j;
                    return true;
                }
                if (d_j * (a_hi - a_lo) >= 0.0) {
                    a_hi = a_lo;
                    f_hi = f_lo;
                }
                a_lo = a_j;
                f_lo = f_j;
                d_lo = d_j;
            }
            if (std::abs(a_hi - a_lo) < 1e-14) break;
        }
        // Fallback to best armijo point if zoom exhausted
        if (a_lo > 0.0 && std::isfinite(f_lo) && f_lo <= f0 + c1 * a_lo * g0) {
            alpha_out = a_lo;
            f_out = phi(a_lo, g_out);
            return std::isfinite(f_out);
        }
        return false;
    };

    double a_prev = 0.0;
    double f_prev = f0;
    double d_prev = g0;
    double a_curr = 1.0;
    const double a_max = 1e6;
    Eigen::VectorXd g_curr(x.size());

    for (int i = 0; i < 20; i++) {
        double f_curr = phi(a_curr, g_curr);
        if (!std::isfinite(f_curr) || f_curr > f0 + c1 * a_curr * g0 || (i > 0 && f_curr >= f_prev))
            return zoom(a_prev, f_prev, d_prev, a_curr, f_curr);
        double d_curr = g_curr.dot(d);
        if (std::abs(d_curr) <= -c2 * g0) {
            alpha_out = a_curr;
            f_out = f_curr;
            g_out = g_curr;
            return true;
        }
        if (d_curr >= 0.0) return zoom(a_curr, f_curr, d_curr, a_prev, f_prev);
        a_prev = a_curr;
        f_prev = f_curr;
        d_prev = d_curr;
        a_curr = std::min(a_max, a_curr * 2.0);
        if (a_curr >= a_max) break;
    }

    // Armijo backtracking safety net
    double a = 1.0;
    for (int ls = 0; ls < 40; ls++) {
        double f_try = phi(a, g_curr);
        if (std::isfinite(f_try) && f_try <= f0 + c1 * a * g0) {
            alpha_out = a;
            f_out = f_try;
            g_out = g_curr;
            return true;
        }
        a *= 0.5;
    }
    return false;
}

/* Dense inverse-Hessian BFGS (Nocedal & Wright Algorithm 6.1), matching
 * scipy.optimize._minimize_bfgs with strong Wolfe line search (c1=1e-4, c2=0.9). */
OptOutcome run_bfgs(const ScalarFn &f, const GradFn &grad_f, Eigen::VectorXd x, int max_iter,
                    double tol)
{
    const Eigen::Index n = x.size();
    Eigen::MatrixXd H = Eigen::MatrixXd::Identity(n, n);
    Eigen::VectorXd g(n), g_new(n);
    double fx = f(x);
    grad_f(x, g);
    int iter = 0;
    bool converged = g.lpNorm<Eigen::Infinity>() <= tol;

    for (; iter < max_iter && !converged; iter++) {
        Eigen::VectorXd d = -H * g;
        double gtd = g.dot(d);
        if (gtd >= 0.0) {
            H.setIdentity(n, n);
            d = -g;
            gtd = g.dot(d);
        }
        double alpha = 1.0, f_new = fx;
        if (!strong_wolfe_line_search(f, grad_f, x, d, fx, gtd, 1e-4, 0.9, alpha, f_new, g_new))
            break;

        Eigen::VectorXd s = alpha * d;
        Eigen::VectorXd y = g_new - g;
        x += s;
        fx = f_new;
        g = g_new;
        if (g.lpNorm<Eigen::Infinity>() <= tol) {
            converged = true;
            iter++;
            break;
        }

        double ys = y.dot(s);
        if (ys > 1e-12 * y.norm() * s.norm()) {
            double rho = 1.0 / ys;
            if (iter == 0) {
                double yy = y.squaredNorm();
                if (yy > 0.0) H = (ys / yy) * Eigen::MatrixXd::Identity(n, n);
            }
            Eigen::MatrixXd I = Eigen::MatrixXd::Identity(n, n);
            Eigen::MatrixXd V = I - rho * (s * y.transpose());
            H = V * H * V.transpose() + rho * (s * s.transpose());
        }
    }
    return {x, fx, converged, iter};
}

/* Polak-Ribiere+ nonlinear conjugate gradient with strong Wolfe line search
 * (c1=1e-4, c2=0.4), matching scipy.optimize._minimize_cg. */
OptOutcome run_cg(const ScalarFn &f, const GradFn &grad_f, Eigen::VectorXd x, int max_iter,
                  double tol)
{
    OptOutcome res;
    Eigen::VectorXd g(x.size()), g_new(x.size());
    double fx = f(x);
    grad_f(x, g);
    Eigen::VectorXd d = -g;
    int iter = 0;
    bool converged = g.lpNorm<Eigen::Infinity>() <= tol;

    for (; iter < max_iter && !converged; iter++) {
        double gtd = g.dot(d);
        if (gtd >= 0.0) {
            d = -g;
            gtd = g.dot(d);
        }
        double alpha = 1.0, f_new = fx;
        if (!strong_wolfe_line_search(f, grad_f, x, d, fx, gtd, 1e-4, 0.4, alpha, f_new, g_new))
            break;
        x += alpha * d;
        fx = f_new;
        if (g_new.lpNorm<Eigen::Infinity>() <= tol) {
            g = g_new;
            converged = true;
            iter++;
            break;
        }
        double denom = g.squaredNorm();
        double beta = denom > 0.0 ? std::max(0.0, g_new.dot(g_new - g) / denom) : 0.0;
        d = -g_new + beta * d;
        g = g_new;
    }
    res.x = x;
    res.fun = fx;
    res.nit = iter;
    res.success = converged;
    return res;
}

OptOutcome run_nelder_mead(const ScalarFn &f, Eigen::VectorXd x0, int max_iter, double tol)
{
    const Eigen::Index n = x0.size();
    std::vector<Eigen::VectorXd> sim(static_cast<size_t>(n + 1), x0);
    std::vector<double> fval(static_cast<size_t>(n + 1));
    fval[0] = f(x0);
    for (Eigen::Index i = 0; i < n; i++) {
        double step = x0[i] != 0.0 ? 0.05 * x0[i] : 0.00025;
        sim[static_cast<size_t>(i + 1)][i] += step;
        fval[static_cast<size_t>(i + 1)] = f(sim[static_cast<size_t>(i + 1)]);
    }

    std::vector<size_t> ord(static_cast<size_t>(n + 1));
    int iter = 0;
    bool converged = false;
    for (; iter < max_iter; iter++) {
        std::iota(ord.begin(), ord.end(), 0);
        std::sort(ord.begin(), ord.end(),
                  [&](size_t a, size_t b) { return nan_safe_less(fval[a], fval[b]); });
        double f_span = std::abs(fval[ord.back()] - fval[ord.front()]);
        double x_span = 0.0;
        for (size_t k = 1; k < ord.size(); k++)
            x_span = std::max(x_span, (sim[ord[k]] - sim[ord[0]]).lpNorm<Eigen::Infinity>());
        if (f_span <= tol && x_span <= tol) {
            converged = true;
            break;
        }
        Eigen::VectorXd centroid = Eigen::VectorXd::Zero(n);
        for (size_t k = 0; k < static_cast<size_t>(n); k++)
            centroid += sim[ord[k]];
        centroid /= static_cast<double>(n);

        Eigen::VectorXd xr = centroid + (centroid - sim[ord.back()]);
        double fr = f(xr);
        if (fr < fval[ord[0]]) {
            Eigen::VectorXd xe = centroid + 2.0 * (xr - centroid);
            double fe = f(xe);
            if (fe < fr) {
                sim[ord.back()] = xe;
                fval[ord.back()] = fe;
            } else {
                sim[ord.back()] = xr;
                fval[ord.back()] = fr;
            }
        } else if (fr < fval[ord[static_cast<size_t>(n - 1)]]) {
            sim[ord.back()] = xr;
            fval[ord.back()] = fr;
        } else {
            Eigen::VectorXd xc = fr < fval[ord.back()]
                                     ? (centroid + 0.5 * (xr - centroid))
                                     : (centroid + 0.5 * (sim[ord.back()] - centroid));
            double fc = f(xc);
            if (fc < std::min(fr, fval[ord.back()])) {
                sim[ord.back()] = xc;
                fval[ord.back()] = fc;
            } else {
                for (size_t k = 1; k < ord.size(); k++) {
                    sim[ord[k]] = sim[ord[0]] + 0.5 * (sim[ord[k]] - sim[ord[0]]);
                    fval[ord[k]] = f(sim[ord[k]]);
                }
            }
        }
    }
    size_t best = static_cast<size_t>(std::min_element(fval.begin(), fval.end(), nan_safe_less) -
                                      fval.begin());
    return {sim[best], fval[best], converged && std::isfinite(fval[best]), iter};
}

OptOutcome run_powell(const ScalarFn &f, Eigen::VectorXd x, int max_iter, double tol)
{
    const Eigen::Index n = x.size();
    std::vector<Eigen::VectorXd> dirs(static_cast<size_t>(n), Eigen::VectorXd::Zero(n));
    for (Eigen::Index i = 0; i < n; i++)
        dirs[static_cast<size_t>(i)][i] = 1.0;

    double fx = f(x);
    int iter = 0;
    bool converged = false;
    for (; iter < max_iter; iter++) {
        Eigen::VectorXd x_start = x;
        double f_start = fx;
        double biggest_drop = 0.0;
        size_t biggest_idx = 0;

        for (size_t i = 0; i < dirs.size(); i++) {
            double f_prev = fx;
            const Eigen::VectorXd &dir = dirs[i];
            auto line = [&](double alpha) { return f(x + alpha * dir); };
            // Bracket around 0
            double step = 1.0;
            double lo = -step, hi = step;
            double flo = line(lo), fhi = line(hi);
            for (int b = 0; b < 12 && (flo < fx || fhi < fx); b++) {
                step *= 2.0;
                if (flo < fhi) {
                    lo -= step;
                    flo = line(lo);
                } else {
                    hi += step;
                    fhi = line(hi);
                }
            }
            std::uintmax_t iters = 60;
            auto [alpha, f_min] = boost::math::tools::brent_find_minima(line, lo, hi, 36, iters);
            if (f_min < fx) {
                x += alpha * dir;
                fx = f_min;
            }
            if (f_prev - fx > biggest_drop) {
                biggest_drop = f_prev - fx;
                biggest_idx = i;
            }
        }
        if (2.0 * (f_start - fx) <= tol * (std::abs(f_start) + std::abs(fx) + 1e-12)) {
            converged = true;
            iter++;
            break;
        }
        Eigen::VectorXd new_dir = x - x_start;
        if (new_dir.norm() > 1e-12) {
            double f_extrap = f(x + new_dir);
            if (f_extrap < f_start) {
                dirs[biggest_idx] = new_dir;
            }
        }
    }
    return {x, fx, converged, iter};
}

OptOutcome dispatch_minimize(const ScalarFn &f, const GradFn &grad_f, const Eigen::VectorXd &x0,
                             const std::string &method, int max_iter, double tol)
{
    if (method == "nelder_mead") return run_nelder_mead(f, x0, max_iter, tol);
    if (method == "powell") return run_powell(f, x0, max_iter, tol);
    if (method == "cg") return run_cg(f, grad_f, x0, max_iter, tol);
    if (method == "bfgs") return run_bfgs(f, grad_f, x0, max_iter, tol);
    return run_lbfgs(f, grad_f, x0, max_iter, tol);
}

EvalResult optimize_minimize(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_optimize_minimize";
    (void)num_args;
    struct EastCompiledFn *compiled = as_function(args[0], fn);
    std::vector<double> x0_v = vector_floats(args[1], fn);
    if (x0_v.empty()) throw Error(msg(fn, "x0 must not be empty"));
    EastValue *cfg = args[2];

    std::string method = "l_bfgs_b";
    if (EastValue *v = some_value(field(cfg, "method", fn), fn)) method = case_of(v, fn);
    int max_iter = 1000;
    if (EastValue *v = some_value(field(cfg, "max_iter", fn), fn))
        max_iter = static_cast<int>(as_integer(v, fn));
    double tol = 1e-6;
    if (EastValue *v = some_value(field(cfg, "tol", fn), fn)) tol = as_float(v, fn);

    Eigen::VectorXd x0 =
        Eigen::Map<const Eigen::VectorXd>(x0_v.data(), static_cast<Eigen::Index>(x0_v.size()));
    ScalarFn f = [&](const Eigen::VectorXd &v) { return call_scalar_objective(compiled, v, fn); };
    OptOutcome res = dispatch_minimize(f, central_diff_grad(f), x0, method, max_iter, tol);

    std::vector<double> x_out(res.x.data(), res.x.data() + res.x.size());
    StructBuilder sb(output_type, fn);
    sb.set("x", float_vector(x_out));
    sb.set("fun", east_float(res.fun));
    sb.set("success", east_boolean(res.success));
    sb.set("nit", east_integer(res.nit));
    return eval_ok(sb.build());
}

EvalResult optimize_minimize_quadratic(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_optimize_minimize_quadratic";
    (void)num_args;
    std::vector<double> x0_v = vector_floats(args[0], fn);
    if (x0_v.empty()) throw Error(msg(fn, "x0 must not be empty"));
    EastValue *quad = args[1];
    EastValue *cfg = args[2];

    Matrix A_m = matrix_floats(field(quad, "A", fn), fn);
    std::vector<double> b_v = vector_floats(field(quad, "b", fn), fn);
    double c = as_float(field(quad, "c", fn), fn);
    const Eigen::Index n = static_cast<Eigen::Index>(x0_v.size());
    if (A_m.rows != static_cast<size_t>(n) || A_m.cols != static_cast<size_t>(n) ||
        b_v.size() != static_cast<size_t>(n))
        throw Error(msg(fn, "quadratic A, b, and x0 dimensions must match"));

    using RowMat = Eigen::Matrix<double, Eigen::Dynamic, Eigen::Dynamic, Eigen::RowMajor>;
    Eigen::MatrixXd A = Eigen::Map<const RowMat>(A_m.data.data(), n, n);
    Eigen::MatrixXd A_sym = 0.5 * (A + A.transpose());
    Eigen::VectorXd b = Eigen::Map<const Eigen::VectorXd>(b_v.data(), n);
    Eigen::VectorXd x0 = Eigen::Map<const Eigen::VectorXd>(x0_v.data(), n);

    std::string method = "l_bfgs_b";
    if (EastValue *v = some_value(field(cfg, "method", fn), fn)) method = case_of(v, fn);
    int max_iter = 1000;
    if (EastValue *v = some_value(field(cfg, "max_iter", fn), fn))
        max_iter = static_cast<int>(as_integer(v, fn));
    double tol = 1e-6;
    if (EastValue *v = some_value(field(cfg, "tol", fn), fn)) tol = as_float(v, fn);

    ScalarFn f = [&](const Eigen::VectorXd &v) { return 0.5 * v.dot(A * v) + b.dot(v) + c; };
    GradFn g = [&](const Eigen::VectorXd &v, Eigen::VectorXd &grad) { grad = A_sym * v + b; };
    OptOutcome res = dispatch_minimize(f, g, x0, method, max_iter, tol);

    std::vector<double> x_out(res.x.data(), res.x.data() + res.x.size());
    StructBuilder sb(output_type, fn);
    sb.set("x", float_vector(x_out));
    sb.set("fun", east_float(res.fun));
    sb.set("success", east_boolean(res.success));
    sb.set("nit", east_integer(res.nit));
    return eval_ok(sb.build());
}

/* ---- curve_fit (Eigen Levenberg-Marquardt + LBFGSpp bounded) ---------- */

struct LmResidualFunctor {
    using Scalar = double;
    enum { InputsAtCompileTime = Eigen::Dynamic, ValuesAtCompileTime = Eigen::Dynamic };
    using InputType = Eigen::VectorXd;
    using ValueType = Eigen::VectorXd;
    using JacobianType = Eigen::MatrixXd;

    int m_inputs;
    int m_values;
    std::function<void(const Eigen::VectorXd &, Eigen::VectorXd &)> residual_fn;

    int inputs() const
    {
        return m_inputs;
    }
    int values() const
    {
        return m_values;
    }

    int operator()(const Eigen::VectorXd &p, Eigen::VectorXd &fvec) const
    {
        residual_fn(p, fvec);
        return 0;
    }

    int df(const Eigen::VectorXd &p, Eigen::MatrixXd &fjac) const
    {
        Eigen::VectorXd rp(m_values), rm(m_values);
        Eigen::VectorXd pp = p;
        for (int j = 0; j < m_inputs; j++) {
            double h = kSqrtEps * std::max(1.0, std::abs(p[j]));
            double pj = p[j];
            pp[j] = pj + h;
            residual_fn(pp, rp);
            pp[j] = pj - h;
            residual_fn(pp, rm);
            pp[j] = pj;
            fjac.col(j) = (rp - rm) / (2.0 * h);
        }
        return 0;
    }
};

EvalResult curve_fit(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_curve_fit";
    (void)num_args;
    EastValue *curve_type = args[0];
    std::vector<double> xv = vector_floats(args[1], fn);
    std::vector<double> yv = vector_floats(args[2], fn);
    EastValue *cfg = args[3];
    if (xv.size() != yv.size() || xv.empty())
        throw Error(msg(fn, "x and y must be non-empty and have the same length"));

    int max_iter = 5000;
    if (EastValue *v = some_value(field(cfg, "max_iter", fn), fn))
        max_iter = static_cast<int>(as_integer(v, fn));
    bool has_cfg_guess = false;
    std::vector<double> cfg_guess;
    if (EastValue *v = some_value(field(cfg, "initial_guess", fn), fn)) {
        has_cfg_guess = true;
        cfg_guess = vector_floats(v, fn);
    }

    const std::string tag = case_of(curve_type, fn);
    const size_t n = xv.size();
    const double inf = std::numeric_limits<double>::infinity();

    int n_params = 0;
    std::vector<double> p0, lb, ub;
    std::function<double(double, const Eigen::VectorXd &)> eval_one;
    EastValue *owned_empty_fixed = nullptr;
    struct EmptyGuard {
        EastValue **p;
        ~EmptyGuard()
        {
            if (*p) east_value_release(*p);
        }
    } empty_guard{&owned_empty_fixed};

    auto fail_result = [&]() {
        StructBuilder sb(output_type, fn);
        sb.set("params", float_vector({}));
        sb.set("success", east_boolean(false));
        sb.set("r_squared", east_float(0.0));
        return eval_ok(sb.build());
    };

    if (tag == "custom") {
        EastValue *cc = payload(curve_type);
        struct EastCompiledFn *compiled = as_function(field(cc, "fn", fn), fn);
        int64_t np_raw = as_integer(field(cc, "n_params", fn), fn);
        if (np_raw <= 0 || np_raw > static_cast<int64_t>(n)) return fail_result();
        n_params = static_cast<int>(np_raw);
        EastValue *fixed_v = some_value(field(cc, "fixed_params", fn), fn);
        if (!fixed_v) {
            owned_empty_fixed = float_vector({});
            fixed_v = owned_empty_fixed;
        }
        p0 = has_cfg_guess ? cfg_guess : std::vector<double>(static_cast<size_t>(n_params), 1.0);
        if (EastValue *bo = some_value(field(cc, "param_bounds", fn), fn)) {
            lb = vector_floats(field(bo, "lower", fn), fn);
            ub = vector_floats(field(bo, "upper", fn), fn);
        } else {
            lb.assign(static_cast<size_t>(n_params), -inf);
            ub.assign(static_cast<size_t>(n_params), inf);
        }
        eval_one = [=](double xi, const Eigen::VectorXd &p) {
            return call_custom_curve(compiled, xi, p, fixed_v, fn);
        };
    } else if (tag == "exponential_decay") {
        n_params = 2;
        p0 = {yv.front(), 0.1};
        lb = {0.0, 0.0};
        ub = {inf, inf};
        eval_one = [](double xi, const Eigen::VectorXd &p) { return p[0] * std::exp(-p[1] * xi); };
    } else if (tag == "exponential_with_offset") {
        n_params = 3;
        p0 = {yv.back(), yv.front() - yv.back(), 0.1};
        lb = {-inf, -inf, 0.0};
        ub = {inf, inf, inf};
        eval_one = [](double xi, const Eigen::VectorXd &p) {
            return p[0] + p[1] * std::exp(-p[2] * xi);
        };
    } else if (tag == "exponential_growth") {
        n_params = 2;
        p0 = {yv.front(), 0.1};
        lb = {0.0, 0.0};
        ub = {inf, inf};
        eval_one = [](double xi, const Eigen::VectorXd &p) { return p[0] * std::exp(p[1] * xi); };
    } else if (tag == "logistic") {
        n_params = 3;
        double ymax = *std::max_element(yv.begin(), yv.end());
        double xmean = std::accumulate(xv.begin(), xv.end(), 0.0) / static_cast<double>(n);
        p0 = {ymax, 1.0, xmean};
        lb = {0.0, 0.0, -inf};
        ub = {inf, inf, inf};
        eval_one = [](double xi, const Eigen::VectorXd &p) {
            return p[0] / (1.0 + std::exp(-p[1] * (xi - p[2])));
        };
    } else if (tag == "gompertz") {
        n_params = 3;
        double ymax = *std::max_element(yv.begin(), yv.end());
        p0 = {ymax, 1.0, 0.1};
        lb = {0.0, 0.0, 0.0};
        ub = {inf, inf, inf};
        eval_one = [](double xi, const Eigen::VectorXd &p) {
            return p[0] * std::exp(-p[1] * std::exp(-p[2] * xi));
        };
    } else if (tag == "power_law") {
        n_params = 2;
        p0 = {1.0, 1.0};
        lb = {-inf, -inf};
        ub = {inf, inf};
        eval_one = [](double xi, const Eigen::VectorXd &p) {
            return p[0] * std::pow(std::max(xi, 1e-10), p[1]);
        };
    } else if (tag == "linear") {
        n_params = 2;
        p0 = {yv.front(), (yv.back() - yv.front()) / (xv.back() - xv.front() + 1e-10)};
        lb = {-inf, -inf};
        ub = {inf, inf};
        eval_one = [](double xi, const Eigen::VectorXd &p) { return p[0] + p[1] * xi; };
    } else if (tag == "quadratic") {
        n_params = 3;
        p0 = {yv.front(), 0.0, 0.0};
        lb = {-inf, -inf, -inf};
        ub = {inf, inf, inf};
        eval_one = [](double xi, const Eigen::VectorXd &p) {
            return p[0] + p[1] * xi + p[2] * xi * xi;
        };
    } else if (tag == "cubic") {
        n_params = 4;
        p0 = {yv.front(), 0.0, 0.0, 0.0};
        lb = {-inf, -inf, -inf, -inf};
        ub = {inf, inf, inf, inf};
        eval_one = [](double xi, const Eigen::VectorXd &p) {
            return p[0] + p[1] * xi + p[2] * xi * xi + p[3] * xi * xi * xi;
        };
    } else {
        throw Error(msg(fn, "Unknown curve type: " + tag));
    }

    if (tag != "custom" && has_cfg_guess) p0 = cfg_guess;

    if (n_params <= 0 || static_cast<int>(p0.size()) != n_params ||
        static_cast<int>(lb.size()) != n_params || static_cast<int>(ub.size()) != n_params ||
        static_cast<int>(n) < n_params) {
        return fail_result();
    }

    bool bounded = false;
    Eigen::VectorXd p(n_params), lb_v(n_params), ub_v(n_params);
    for (int j = 0; j < n_params; j++) {
        lb_v[j] = lb[static_cast<size_t>(j)];
        ub_v[j] = ub[static_cast<size_t>(j)];
        if (std::isnan(lb_v[j]) || std::isnan(ub_v[j]) || lb_v[j] > ub_v[j] ||
            !std::isfinite(p0[static_cast<size_t>(j)])) {
            return fail_result();
        }
        if (std::isfinite(lb_v[j]) || std::isfinite(ub_v[j])) bounded = true;
        p[j] = std::clamp(p0[static_cast<size_t>(j)], lb_v[j], ub_v[j]);
    }

    auto residual_fn = [&](const Eigen::VectorXd &params, Eigen::VectorXd &r) {
        r.resize(static_cast<Eigen::Index>(n));
        for (size_t i = 0; i < n; i++)
            r[static_cast<Eigen::Index>(i)] = eval_one(xv[i], params) - yv[i];
    };

    bool ok = false;
    try {
        if (!bounded) {
            LmResidualFunctor func{n_params, static_cast<int>(n), residual_fn};
            Eigen::LevenbergMarquardt<LmResidualFunctor> lm(func);
            lm.parameters.maxfev = std::max(1, max_iter);
            lm.parameters.ftol = 1e-10;
            lm.parameters.xtol = 1e-10;
            auto status = lm.minimize(p);
            ok = (status >= Eigen::LevenbergMarquardtSpace::RelativeReductionTooSmall &&
                  status <= Eigen::LevenbergMarquardtSpace::CosinusTooSmall);
            // Verify finite solution
            for (int j = 0; j < n_params; j++)
                if (!std::isfinite(p[j])) ok = false;
        } else {
            // Box-constrained nonlinear least squares via LBFGSpp::LBFGSBSolver.
            Eigen::VectorXd r_buf(static_cast<Eigen::Index>(n));
            residual_fn(p, r_buf);
            const double init_ssq = r_buf.squaredNorm();
            auto ssq = [&](const Eigen::VectorXd &params, Eigen::VectorXd &grad) -> double {
                residual_fn(params, r_buf);
                double val = 0.5 * r_buf.squaredNorm();
                grad.resize(n_params);
                Eigen::VectorXd rp(static_cast<Eigen::Index>(n)), rm(static_cast<Eigen::Index>(n));
                Eigen::VectorXd pp = params;
                for (int j = 0; j < n_params; j++) {
                    double h = kSqrtEps * std::max(1.0, std::abs(params[j]));
                    double pj = params[j];
                    double p_hi = std::min(ub_v[j], pj + h);
                    double p_lo = std::max(lb_v[j], pj - h);
                    if (p_hi > p_lo) {
                        pp[j] = p_hi;
                        residual_fn(pp, rp);
                        pp[j] = p_lo;
                        residual_fn(pp, rm);
                        pp[j] = pj;
                        grad[j] = r_buf.dot((rp - rm) / (p_hi - p_lo));
                    } else {
                        grad[j] = 0.0;
                    }
                }
                return val;
            };
            LBFGSpp::LBFGSBParam<double> lbp;
            lbp.epsilon = 1e-9;
            lbp.max_iterations = std::min(1000, std::max(1, max_iter));
            lbp.max_linesearch = 40;
            LBFGSpp::LBFGSBSolver<double> solver(lbp);
            double fx = 0.0;
            try {
                int niter = solver.minimize(ssq, p, fx, lb_v, ub_v);
                Eigen::VectorXd g_end(n_params);
                ssq(p, g_end);
                double pgn = ((p - g_end).cwiseMax(lb_v).cwiseMin(ub_v) - p).cwiseAbs().maxCoeff();
                bool hit_cap = (niter >= lbp.max_iterations && pgn > lbp.epsilon);
                ok = std::isfinite(fx) && !hit_cap;
            } catch (const ClosureError &) {
                throw;
            } catch (...) {
                residual_fn(p, r_buf);
                double cur_ssq = r_buf.squaredNorm();
                Eigen::VectorXd g_end(n_params);
                ssq(p, g_end);
                double pgn = ((p - g_end).cwiseMax(lb_v).cwiseMin(ub_v) - p).cwiseAbs().maxCoeff();
                ok = std::isfinite(cur_ssq) && (pgn <= 1e-4 || cur_ssq <= 1e-10 * (init_ssq + 1.0));
            }
            for (int j = 0; j < n_params; j++)
                if (!std::isfinite(p[j]) || p[j] < lb_v[j] || p[j] > ub_v[j]) ok = false;

            // Polish built-in bounded curves with LM only when sufficient iteration budget remains
            // and the unconstrained step stays feasible; never invoke custom closures outside [lb,
            // ub].
            if (tag != "custom" && max_iter >= 10) {
                Eigen::VectorXd p_lm = p;
                residual_fn(p, r_buf);
                double best_ssq = r_buf.squaredNorm();
                LmResidualFunctor func{n_params, static_cast<int>(n), residual_fn};
                Eigen::LevenbergMarquardt<LmResidualFunctor> lm(func);
                lm.parameters.maxfev = std::max(1, max_iter / 2);
                auto lm_st = lm.minimize(p_lm);
                bool in_bounds = true;
                for (int j = 0; j < n_params; j++) {
                    if (!std::isfinite(p_lm[j]) || p_lm[j] < lb_v[j] || p_lm[j] > ub_v[j])
                        in_bounds = false;
                }
                if (in_bounds) {
                    residual_fn(p_lm, r_buf);
                    if (std::isfinite(r_buf.squaredNorm()) && r_buf.squaredNorm() < best_ssq) {
                        p = p_lm;
                        if (lm_st >= Eigen::LevenbergMarquardtSpace::RelativeReductionTooSmall &&
                            lm_st <= Eigen::LevenbergMarquardtSpace::CosinusTooSmall) {
                            ok = true;
                        }
                    }
                }
            }
        }
    } catch (const ClosureError &) {
        throw;
    } catch (...) {
        return fail_result();
    }

    if (!ok) return fail_result();

    double y_mean = std::accumulate(yv.begin(), yv.end(), 0.0) / static_cast<double>(n);
    double ss_res = 0.0, ss_tot = 0.0;
    for (size_t i = 0; i < n; i++) {
        double pred = eval_one(xv[i], p);
        double res = yv[i] - pred;
        ss_res += res * res;
        double dev = yv[i] - y_mean;
        ss_tot += dev * dev;
    }
    double r2 = ss_tot > 1e-10 ? (1.0 - ss_res / ss_tot) : 0.0;
    r2 = std::clamp(r2, -10.0, 1.0);

    std::vector<double> p_out(p.data(), p.data() + p.size());
    StructBuilder sb(output_type, fn);
    sb.set("params", float_vector(p_out));
    sb.set("success", east_boolean(true));
    sb.set("r_squared", east_float(r2));
    return eval_ok(sb.build());
}

/* ---- dual_annealing (Tsallis GSA + LBFGSpp local search) -------------- */

double tsallis_visit_step(double T, double qv, std::mt19937_64 &rng)
{
    std::normal_distribution<double> norm(0.0, 1.0);
    double factor1 = std::exp(std::log(T) / (qv - 1.0));
    double factor2 = std::exp((4.0 - qv) * std::log(qv - 1.0));
    double factor3 = std::exp((2.0 - qv) * std::log(2.0) / (qv - 1.0));
    double factor4p = std::sqrt(kPi) * factor1 * factor2 / (factor3 * (3.0 - qv));
    // By Euler's reflection formula, pi*(1-f5)/(sin(pi*(1-f5))*Gamma(2-f5)) == Gamma(f5) > 0
    // for all qv in (1, 3) (where f5 = 1/(qv-1) - 0.5 > 0), with no poles or sign drops.
    double factor5 = 1.0 / (qv - 1.0) - 0.5;
    double factor6 = std::exp(std::lgamma(factor5));
    double sigmax = std::exp(-(qv - 1.0) * std::log(factor6 / factor4p) / (3.0 - qv));
    double x = norm(rng) * sigmax;
    double y = norm(rng);
    double den = std::exp((qv - 1.0) * std::log(std::max(1e-300, std::abs(y))) / (3.0 - qv));
    double step = x / std::max(1e-300, den);
    constexpr double kTailLimit = 1e8;
    if (!std::isfinite(step)) return (step < 0.0) ? -kTailLimit : kTailLimit;
    return std::clamp(step, -kTailLimit, kTailLimit);
}

EvalResult optimize_dual_annealing(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "scipy_optimize_dual_annealing";
    (void)num_args;
    struct EastCompiledFn *compiled = as_function(args[0], fn);
    EastValue *x0_val = some_value(args[1], fn);
    EastValue *bounds = args[2];
    EastValue *cfg = args[3];

    std::vector<double> lo_v = vector_floats(field(bounds, "lower", fn), fn);
    std::vector<double> hi_v = vector_floats(field(bounds, "upper", fn), fn);
    if (lo_v.size() != hi_v.size() || lo_v.empty())
        throw Error(msg(fn, "bounds lower and upper must be non-empty and match in length"));
    for (size_t i = 0; i < lo_v.size(); i++) {
        if (!std::isfinite(lo_v[i]) || !std::isfinite(hi_v[i]) || lo_v[i] >= hi_v[i])
            throw Error(msg(fn, "bounds must be finite with lower < upper"));
    }

    const Eigen::Index dim = static_cast<Eigen::Index>(lo_v.size());
    Eigen::VectorXd lo = Eigen::Map<const Eigen::VectorXd>(lo_v.data(), dim);
    Eigen::VectorXd hi = Eigen::Map<const Eigen::VectorXd>(hi_v.data(), dim);
    Eigen::VectorXd span = hi - lo;

    int64_t maxfun = 10000000;
    if (EastValue *v = some_value(field(cfg, "maxfun", fn), fn)) maxfun = as_integer(v, fn);
    int64_t maxiter = 1000;
    if (EastValue *v = some_value(field(cfg, "maxiter", fn), fn)) maxiter = as_integer(v, fn);
    double t0 = 5230.0;
    if (EastValue *v = some_value(field(cfg, "initial_temp", fn), fn)) t0 = as_float(v, fn);
    double restart_ratio = 2e-5;
    if (EastValue *v = some_value(field(cfg, "restart_temp_ratio", fn), fn))
        restart_ratio = as_float(v, fn);
    double qv = 2.62;
    if (EastValue *v = some_value(field(cfg, "visit", fn), fn)) qv = as_float(v, fn);
    double qa = -5.0;
    if (EastValue *v = some_value(field(cfg, "accept", fn), fn)) qa = as_float(v, fn);
    uint64_t seed = 42;
    if (EastValue *v = some_value(field(cfg, "seed", fn), fn))
        seed = static_cast<uint64_t>(as_integer(v, fn));
    bool no_local_search = false;
    if (EastValue *v = some_value(field(cfg, "no_local_search", fn), fn))
        no_local_search = as_boolean(v, fn);

    if (maxfun <= 0 || maxiter <= 0) throw Error(msg(fn, "maxfun and maxiter must be positive"));
    if (!std::isfinite(t0) || t0 <= 0.0)
        throw Error(msg(fn, "initial_temp must be finite and positive"));
    if (!std::isfinite(restart_ratio) || restart_ratio <= 0.0 || restart_ratio >= 1.0)
        throw Error(msg(fn, "restart_temp_ratio must lie in (0, 1)"));
    if (!std::isfinite(qv) || qv <= 1.0 || qv >= 3.0)
        throw Error(msg(fn, "visit parameter must lie in (1, 3)"));
    if (!std::isfinite(qa) || qa >= 1.0)
        throw Error(msg(fn, "accept parameter must be finite and < 1"));

    std::mt19937_64 rng(seed);
    std::uniform_real_distribution<double> uni(0.0, 1.0);

    struct BudgetExhausted {
    };
    int64_t nfev = 0;
    auto eval = [&](const Eigen::VectorXd &v) -> double {
        nfev++;
        return call_scalar_objective(compiled, v, fn);
    };
    auto eval_budgeted = [&](const Eigen::VectorXd &v) -> double {
        if (nfev >= maxfun) throw BudgetExhausted{};
        return eval(v);
    };

    Eigen::VectorXd curr(dim);
    if (x0_val) {
        std::vector<double> x0_v = vector_floats(x0_val, fn);
        if (x0_v.size() != lo_v.size()) throw Error(msg(fn, "x0 length must match bounds length"));
        curr = Eigen::Map<const Eigen::VectorXd>(x0_v.data(), dim).cwiseMax(lo).cwiseMin(hi);
    } else {
        for (Eigen::Index i = 0; i < dim; i++)
            curr[i] = lo[i] + uni(rng) * span[i];
    }

    double f_curr = eval(curr);
    Eigen::VectorXd best = curr;
    double f_best = f_curr;

    double t_restart = t0 * restart_ratio;
    double t1 = std::exp((qv - 1.0) * std::log(2.0)) - 1.0;

    auto local_polish = [&](Eigen::VectorXd start) {
        if (no_local_search || nfev >= maxfun) return;
        LBFGSpp::LBFGSBParam<double> lbp;
        lbp.epsilon = 1e-6;
        lbp.max_iterations = 50;
        lbp.max_linesearch = 20;
        LBFGSpp::LBFGSBSolver<double> solver(lbp);
        auto obj = [&](const Eigen::VectorXd &v, Eigen::VectorXd &g) -> double {
            double fv = eval_budgeted(v);
            if (std::isfinite(fv) && fv < f_best) {
                f_best = fv;
                best = v;
            }
            g.resize(dim);
            Eigen::VectorXd vp = v;
            for (Eigen::Index i = 0; i < dim; i++) {
                double h = kSqrtEps * std::max(1.0, std::abs(v[i]));
                double vi = v[i];
                double hi_i = std::min(hi[i], vi + h);
                double lo_i = std::max(lo[i], vi - h);
                if (hi_i > lo_i) {
                    vp[i] = hi_i;
                    double fp = eval_budgeted(vp);
                    vp[i] = lo_i;
                    double fm = eval_budgeted(vp);
                    vp[i] = vi;
                    g[i] = (fp - fm) / (hi_i - lo_i);
                } else {
                    g[i] = 0.0;
                }
            }
            return fv;
        };
        try {
            double fx = 0.0;
            solver.minimize(obj, start, fx, lo, hi);
            if (std::isfinite(fx) && fx < f_best) {
                f_best = fx;
                best = start;
            }
        } catch (const ClosureError &) {
            throw;
        } catch (const BudgetExhausted &) {
            return;
        } catch (...) {
            if (nfev < maxfun) {
                double fx = eval(start);
                if (std::isfinite(fx) && fx < f_best) {
                    f_best = fx;
                    best = start;
                }
            }
        }
    };

    auto step_coord = [&](double cur_val, double l_val, double h_val, double s_val, double T) {
        if (s_val <= 0.0) return l_val;
        double dv = tsallis_visit_step(T, qv, rng);
        double c_i = cur_val + dv;
        if (c_i < l_val || c_i > h_val) {
            c_i = l_val + std::fmod(std::abs(c_i - l_val), s_val);
        }
        return std::clamp(c_i, l_val, h_val);
    };

    int64_t nit = 0;
    double s = 0.0;
    for (; nit < maxiter && nfev < maxfun; nit++) {
        s += 1.0;
        double T = t0 * t1 / (std::exp((qv - 1.0) * std::log(s + 1.0)) - 1.0);
        if (T < t_restart) {
            s = 1.0;
            T = t0;
            for (Eigen::Index i = 0; i < dim; i++)
                curr[i] = lo[i] + uni(rng) * span[i];
            f_curr = eval(curr);
            if (f_curr < f_best) {
                f_best = f_curr;
                best = curr;
            }
        }
        bool improved_this_iter = false;
        // Full-vector trial + coordinate trials (matching scipy StrategyChain)
        for (Eigen::Index step = 0; step <= dim && nfev < maxfun; step++) {
            Eigen::VectorXd cand = curr;
            if (step == 0) {
                for (Eigen::Index i = 0; i < dim; i++)
                    cand[i] = step_coord(curr[i], lo[i], hi[i], span[i], T);
            } else {
                Eigen::Index j = step - 1;
                cand[j] = step_coord(curr[j], lo[j], hi[j], span[j], T);
            }
            double f_cand = eval(cand);
            if (f_cand < f_curr) {
                curr = cand;
                f_curr = f_cand;
                if (f_cand < f_best) {
                    best = cand;
                    f_best = f_cand;
                    improved_this_iter = true;
                }
            } else {
                double pqv_temp = std::max(1e-12, T / s);
                double diff = f_cand - f_curr;
                double arg = 1.0 + (qa - 1.0) * diff / pqv_temp;
                if (arg > 0.0) {
                    double prob = std::exp(std::log(arg) / (1.0 - qa));
                    if (uni(rng) < prob) {
                        curr = cand;
                        f_curr = f_cand;
                    }
                }
            }
        }
        if (improved_this_iter && !no_local_search && (nit % 10 == 0 || nit + 1 == maxiter)) {
            local_polish(best);
        }
    }
    if (!no_local_search) local_polish(best);

    std::vector<double> x_out(best.data(), best.data() + best.size());
    StructBuilder sb(output_type, fn);
    sb.set("x", float_vector(x_out));
    sb.set("fun", east_float(f_best));
    sb.set("nfev", east_integer(nfev));
    sb.set("nit", east_integer(nit));
    sb.set("success", east_boolean(std::isfinite(f_best)));
    sb.set("message", string(nfev >= maxfun ? "Maximum number of function call reached"
                                            : "Maximum number of iteration reached"));
    return eval_ok(sb.build());
}

} // namespace

namespace east_ds
{

void register_scipy(PlatformRegistry *reg)
{
    platform_registry_add(reg, "scipy_curve_fit", platform_call<curve_fit>, false);
    platform_registry_add(reg, "scipy_stats_describe", platform_call<stats_describe>, false);
    platform_registry_add(reg, "scipy_stats_pearsonr", platform_call<stats_pearsonr>, false);
    platform_registry_add(reg, "scipy_stats_spearmanr", platform_call<stats_spearmanr>, false);
    platform_registry_add(reg, "scipy_stats_percentile", platform_call<stats_percentile>, false);
    platform_registry_add(reg, "scipy_stats_percentileofscore",
                          platform_call<stats_percentileofscore>, false);
    platform_registry_add(reg, "scipy_stats_iqr", platform_call<stats_iqr>, false);
    platform_registry_add(reg, "scipy_stats_median", platform_call<stats_median>, false);
    platform_registry_add(reg, "scipy_stats_mad", platform_call<stats_mad>, false);
    platform_registry_add(reg, "scipy_stats_robust", platform_call<stats_robust>, false);
    platform_registry_add(reg, "scipy_interpolate_1d_fit", platform_call<interpolate_1d_fit>,
                          false);
    platform_registry_add(reg, "scipy_interpolate_1d_predict",
                          platform_call<interpolate_1d_predict>, false);
    platform_registry_add(reg, "scipy_optimize_minimize", platform_call<optimize_minimize>, false);
    platform_registry_add(reg, "scipy_optimize_minimize_quadratic",
                          platform_call<optimize_minimize_quadratic>, false);
    platform_registry_add(reg, "scipy_optimize_dual_annealing",
                          platform_call<optimize_dual_annealing>, false);
    platform_registry_add(reg, "scipy_histogram", platform_call<histogram>, false);
    platform_registry_add(reg, "scipy_kde_fit", platform_call<kde_fit>, false);
    platform_registry_add(reg, "scipy_kde_evaluate", platform_call<kde_evaluate>, false);
}

} // namespace east_ds
