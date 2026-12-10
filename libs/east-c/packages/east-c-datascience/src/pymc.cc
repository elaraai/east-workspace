/*
 * The PyMC Bayesian inference family (9 functions):
 *   - Training (C++17 Multinomial NUTS with dual-averaging step-size +
 *     windowed Welford diagonal mass-matrix adaptation + LBFGSpp MAP warm
 *     start, exact analytical gradients, and MultiTaskLasso L1 fallback):
 *     pymc_train_regression, pymc_train_hierarchical, pymc_train_multi_layer
 *   - Inference & diagnostics on the portable E3PMC001 posterior blob shared
 *     with east-py-datascience: pymc_predict, pymc_predict_distribution,
 *     pymc_posterior_summary, pymc_posterior_samples, pymc_diagnostics,
 *     pymc_posterior_predictive_check
 */
#include "blob_codec.h"
#include "value_util.h"

#include <Eigen/Dense>
#include <LBFGS.h>
#include <boost/math/special_functions/digamma.hpp>
#include <boost/math/special_functions/erf.hpp>
#include <boost/math/special_functions/gamma.hpp>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <functional>
#include <limits>
#include <map>
#include <numeric>
#include <random>
#include <set>
#include <string>
#include <vector>

namespace
{

using namespace east_ds;

constexpr char PYMC_MAGIC[8] = {'E', '3', 'P', 'M', 'C', '0', '0', '1'};
constexpr uint8_t MT_REGRESSION = 0;
constexpr uint8_t MT_HIERARCHICAL = 1;
constexpr uint8_t MT_MULTI_LAYER = 2;

constexpr uint8_t METH_MCMC = 0;
constexpr uint8_t METH_L1 = 1;

constexpr uint8_t POOL_NONE = 0;
constexpr uint8_t POOL_PARTIAL = 1;
constexpr uint8_t POOL_FULL = 2;

using RowMatrix = Eigen::Matrix<double, Eigen::Dynamic, Eigen::Dynamic, Eigen::RowMajor>;

/* ---- Prior & Likelihood Specs ----------------------------------------- */

enum class PriorKind { Normal, HalfNormal, LogNormal, HalfCauchy, Exponential, Uniform, Horseshoe };
enum class LikKind { Normal, StudentT, Poisson };

struct PriorSpec {
    PriorKind kind = PriorKind::Normal;
    double mu = 0.0;
    double sigma = 10.0;
    double tau = 1.0;
    double lower = -10.0;
    double upper = 10.0;
};

PriorSpec parse_prior(EastValue *prior_opt, const char *fn)
{
    PriorSpec ps;
    EastValue *pv = some_value(prior_opt, fn);
    if (!pv) return ps; // default Normal(0, 10)

    std::string tag = case_of(field(pv, "distribution", fn), fn);
    EastValue *params = field(pv, "params", fn);
    ps.mu = 0.0;
    ps.sigma = 1.0;
    if (EastValue *m = some_value(field(params, "mu", fn), fn)) {
        Matrix mm = matrix_floats(m, fn);
        if (!mm.data.empty()) ps.mu = mm.data[0];
    }
    if (EastValue *s = some_value(field(params, "sigma", fn), fn)) {
        Matrix sm = matrix_floats(s, fn);
        if (!sm.data.empty()) ps.sigma = sm.data[0];
    }
    if (EastValue *t = some_value(field(params, "tau", fn), fn)) ps.tau = as_float(t, fn);
    if (EastValue *lo = some_value(field(params, "lower", fn), fn)) ps.lower = as_float(lo, fn);
    if (EastValue *hi = some_value(field(params, "upper", fn), fn)) ps.upper = as_float(hi, fn);

    if (tag == "halfnormal")
        ps.kind = PriorKind::HalfNormal;
    else if (tag == "lognormal")
        ps.kind = PriorKind::LogNormal;
    else if (tag == "halfcauchy")
        ps.kind = PriorKind::HalfCauchy;
    else if (tag == "exponential")
        ps.kind = PriorKind::Exponential;
    else if (tag == "uniform")
        ps.kind = PriorKind::Uniform;
    else if (tag == "horseshoe")
        ps.kind = PriorKind::Horseshoe;
    else
        ps.kind = PriorKind::Normal;
    return ps;
}

LikKind parse_likelihood(EastValue *lik_opt, const char *fn)
{
    EastValue *lv = some_value(lik_opt, fn);
    if (!lv) return LikKind::Normal;
    std::string tag = case_of(lv, fn);
    if (tag == "studentt") return LikKind::StudentT;
    if (tag == "poisson") return LikKind::Poisson;
    return LikKind::Normal;
}

struct McmcConfig {
    int64_t samples = 1000;
    int64_t tune = 1000;
    int64_t chains = 2;
    double target_accept = 0.8;
};

McmcConfig parse_mcmc_config(EastValue *cfg, const char *fn)
{
    McmcConfig mc;
    if (EastValue *v = some_value(field(cfg, "samples", fn), fn)) mc.samples = as_integer(v, fn);
    if (EastValue *v = some_value(field(cfg, "tune", fn), fn)) mc.tune = as_integer(v, fn);
    if (EastValue *v = some_value(field(cfg, "chains", fn), fn)) mc.chains = as_integer(v, fn);
    if (EastValue *v = some_value(field(cfg, "target_accept", fn), fn))
        mc.target_accept = as_float(v, fn);
    mc.samples = std::max<int64_t>(1, mc.samples);
    mc.tune = std::max<int64_t>(1, mc.tune);
    mc.chains = std::max<int64_t>(1, mc.chains);
    mc.target_accept = std::clamp(mc.target_accept, 0.5, 0.99);
    return mc;
}

/* ---- Parameter block transform & prior density/gradient --------------- */

double safe_exp(double q)
{
    return std::exp(std::clamp(q, -30.0, 30.0));
}

double sigmoid(double q)
{
    if (q >= 0.0) {
        double e = std::exp(-q);
        return 1.0 / (1.0 + e);
    }
    double e = std::exp(q);
    return e / (1.0 + e);
}

/* Evaluates constrained parameter vector x (size K) from unconstrained slice
 * q[offset .. offset+u_dim), accumulates prior log-density + Jacobian, and
 * converts upstream dlogp/dx into dlogp/dq. */
struct ParamBlock {
    std::string name;
    std::vector<int64_t> shape;
    PriorSpec prior;
    size_t elem_count = 0; // product(shape)
    size_t q_offset = 0;   // start in unconstrained q
    size_t q_size = 0;     // elem_count (or 1 + 2*elem_count for horseshoe)
    // Optional boolean mask (multi-layer)
    bool has_mask = false;
    std::vector<double> mask;

    void init_size()
    {
        elem_count = 1;
        for (int64_t d : shape)
            elem_count *= static_cast<size_t>(d);
        q_size = (prior.kind == PriorKind::Horseshoe) ? (1 + 2 * elem_count) : elem_count;
    }

    void forward(const Eigen::VectorXd &q, Eigen::VectorXd &x_out, double &logp) const
    {
        x_out.resize(static_cast<Eigen::Index>(elem_count));
        if (prior.kind == PriorKind::Horseshoe) {
            double qt = q[static_cast<Eigen::Index>(q_offset)];
            double tau = safe_exp(qt);
            logp += -std::log1p(tau * tau) + qt;
            const size_t lam_off = q_offset + 1;
            const size_t z_off = q_offset + 1 + elem_count;
            for (size_t i = 0; i < elem_count; i++) {
                double ql = q[static_cast<Eigen::Index>(lam_off + i)];
                double lam = safe_exp(ql);
                double z = q[static_cast<Eigen::Index>(z_off + i)];
                logp += -std::log1p(lam * lam) + ql - 0.5 * z * z;
                x_out[static_cast<Eigen::Index>(i)] = tau * lam * z;
            }
            return;
        }
        for (size_t i = 0; i < elem_count; i++) {
            double qi = q[static_cast<Eigen::Index>(q_offset + i)];
            switch (prior.kind) {
            case PriorKind::Normal: {
                double z = (qi - prior.mu) / prior.sigma;
                x_out[static_cast<Eigen::Index>(i)] = qi;
                logp += -0.5 * z * z;
                break;
            }
            case PriorKind::HalfNormal: {
                double x = safe_exp(qi);
                double z = x / prior.sigma;
                x_out[static_cast<Eigen::Index>(i)] = x;
                logp += -0.5 * z * z + qi;
                break;
            }
            case PriorKind::LogNormal: {
                double x = safe_exp(qi);
                double z = (qi - prior.mu) / prior.sigma;
                x_out[static_cast<Eigen::Index>(i)] = x;
                logp += -0.5 * z * z;
                break;
            }
            case PriorKind::HalfCauchy: {
                double x = safe_exp(qi);
                double r = x / prior.sigma;
                x_out[static_cast<Eigen::Index>(i)] = x;
                logp += -std::log1p(r * r) + qi;
                break;
            }
            case PriorKind::Exponential: {
                double x = safe_exp(qi);
                x_out[static_cast<Eigen::Index>(i)] = x;
                logp += -prior.tau * x + qi;
                break;
            }
            case PriorKind::Uniform: {
                double s = sigmoid(qi);
                x_out[static_cast<Eigen::Index>(i)] = prior.lower + (prior.upper - prior.lower) * s;
                logp += std::log(std::max(1e-300, s)) + std::log(std::max(1e-300, 1.0 - s));
                break;
            }
            case PriorKind::Horseshoe:
                break;
            }
        }
    }

    void backward(const Eigen::VectorXd &q, const Eigen::VectorXd &x, const Eigen::VectorXd &gx,
                  Eigen::VectorXd &gq) const
    {
        if (prior.kind == PriorKind::Horseshoe) {
            double qt = q[static_cast<Eigen::Index>(q_offset)];
            double tau = safe_exp(qt);
            double dqt = -2.0 * (tau * tau) / (1.0 + tau * tau) + 1.0;
            const size_t lam_off = q_offset + 1;
            const size_t z_off = q_offset + 1 + elem_count;
            for (size_t i = 0; i < elem_count; i++) {
                double ql = q[static_cast<Eigen::Index>(lam_off + i)];
                double lam = safe_exp(ql);
                double z = q[static_cast<Eigen::Index>(z_off + i)];
                double gxi = gx[static_cast<Eigen::Index>(i)];
                double xi = x[static_cast<Eigen::Index>(i)];
                dqt += gxi * xi;
                gq[static_cast<Eigen::Index>(lam_off + i)] +=
                    gxi * xi - 2.0 * (lam * lam) / (1.0 + lam * lam) + 1.0;
                gq[static_cast<Eigen::Index>(z_off + i)] += gxi * (tau * lam) - z;
            }
            gq[static_cast<Eigen::Index>(q_offset)] += dqt;
            return;
        }
        for (size_t i = 0; i < elem_count; i++) {
            Eigen::Index qi_idx = static_cast<Eigen::Index>(q_offset + i);
            double qi = q[qi_idx];
            double xi = x[static_cast<Eigen::Index>(i)];
            double gxi = gx[static_cast<Eigen::Index>(i)];
            switch (prior.kind) {
            case PriorKind::Normal:
                gq[qi_idx] += gxi - (qi - prior.mu) / (prior.sigma * prior.sigma);
                break;
            case PriorKind::HalfNormal: {
                double z = xi / prior.sigma;
                gq[qi_idx] += gxi * xi - z * z + 1.0;
                break;
            }
            case PriorKind::LogNormal:
                gq[qi_idx] += gxi * xi - (qi - prior.mu) / (prior.sigma * prior.sigma);
                break;
            case PriorKind::HalfCauchy: {
                double r2 = (xi / prior.sigma) * (xi / prior.sigma);
                gq[qi_idx] += gxi * xi - 2.0 * r2 / (1.0 + r2) + 1.0;
                break;
            }
            case PriorKind::Exponential:
                gq[qi_idx] += gxi * xi - prior.tau * xi + 1.0;
                break;
            case PriorKind::Uniform: {
                double s = sigmoid(qi);
                double dx = (prior.upper - prior.lower) * s * (1.0 - s);
                gq[qi_idx] += gxi * dx + (1.0 - 2.0 * s);
                break;
            }
            case PriorKind::Horseshoe:
                break;
            }
        }
    }
};

/* Likelihood contribution + gradient w.r.t. mu and likelihood nuisance params. */
void eval_likelihood(LikKind lik, const RowMatrix &Y, const RowMatrix &mu, const Eigen::VectorXd &q,
                     size_t sigma_idx, size_t nu_idx, double &logp, RowMatrix &g_mu,
                     Eigen::VectorXd &gq)
{
    g_mu.resize(Y.rows(), Y.cols());
    if (lik == LikKind::Normal) {
        double qs = q[static_cast<Eigen::Index>(sigma_idx)];
        double sigma = safe_exp(qs);
        double inv_s2 = 1.0 / (sigma * sigma);
        // HalfNormal(10) prior on sigma
        double zs = sigma / 10.0;
        logp += -0.5 * zs * zs + qs;
        double gqs = -zs * zs + 1.0;

        for (Eigen::Index r = 0; r < Y.rows(); r++) {
            for (Eigen::Index c = 0; c < Y.cols(); c++) {
                double diff = Y(r, c) - mu(r, c);
                double d2 = diff * diff * inv_s2;
                logp += -qs - 0.5 * d2;
                g_mu(r, c) = diff * inv_s2;
                gqs += -1.0 + d2;
            }
        }
        gq[static_cast<Eigen::Index>(sigma_idx)] += gqs;
    } else if (lik == LikKind::StudentT) {
        double qn = q[static_cast<Eigen::Index>(nu_idx)];
        double nu = safe_exp(qn);
        double qs = q[static_cast<Eigen::Index>(sigma_idx)];
        double sigma = safe_exp(qs);
        double inv_s2 = 1.0 / (sigma * sigma);
        // Priors: nu ~ Exp(1/29), sigma ~ HalfNormal(10)
        logp += -(nu / 29.0) + qn - 0.5 * (sigma / 10.0) * (sigma / 10.0) + qs;
        double gqn = -(nu / 29.0) + 1.0;
        double gqs = -(sigma / 10.0) * (sigma / 10.0) + 1.0;

        double lg_term = std::lgamma(0.5 * (nu + 1.0)) - std::lgamma(0.5 * nu) - 0.5 * std::log(nu);
        double dg_term = 0.5 * boost::math::digamma(0.5 * (nu + 1.0)) -
                         0.5 * boost::math::digamma(0.5 * nu) - 0.5 / nu;

        for (Eigen::Index r = 0; r < Y.rows(); r++) {
            for (Eigen::Index c = 0; c < Y.cols(); c++) {
                double diff = Y(r, c) - mu(r, c);
                double z2 = diff * diff * inv_s2;
                double term = 1.0 + z2 / nu;
                logp += lg_term - qs - 0.5 * (nu + 1.0) * std::log(term);
                g_mu(r, c) = ((nu + 1.0) * diff) / (nu * sigma * sigma * term);
                gqs += -1.0 + ((nu + 1.0) * z2) / (nu * term);
                double d_nu =
                    dg_term - 0.5 * std::log(term) + 0.5 * (nu + 1.0) * z2 / (nu * nu * term);
                gqn += d_nu * nu;
            }
        }
        gq[static_cast<Eigen::Index>(nu_idx)] += gqn;
        gq[static_cast<Eigen::Index>(sigma_idx)] += gqs;
    } else {
        // Poisson(|mu| + 1e-8)
        for (Eigen::Index r = 0; r < Y.rows(); r++) {
            for (Eigen::Index c = 0; c < Y.cols(); c++) {
                double m = mu(r, c);
                double mp = std::abs(m) + 1e-8;
                double y = Y(r, c);
                logp += y * std::log(mp) - mp;
                double sgn = m >= 0.0 ? 1.0 : -1.0;
                g_mu(r, c) = (y / mp - 1.0) * sgn;
            }
        }
    }
}

/* ---- Multinomial NUTS Sampler (Betancourt 2017 / Stan) ---------------- */

using LogpGradFn = std::function<double(const Eigen::VectorXd &, Eigen::VectorXd &)>;

struct NutsResult {
    std::vector<std::vector<Eigen::VectorXd> > chain_q; // [chains][draws]
    int64_t n_divergences = 0;
};

double hamiltonian(double logp, const Eigen::VectorXd &p, const Eigen::VectorXd &inv_mass)
{
    return -logp + 0.5 * (p.array().square() * inv_mass.array()).sum();
}

void leapfrog(const LogpGradFn &fn, const Eigen::VectorXd &q, const Eigen::VectorXd &g,
              const Eigen::VectorXd &p, const Eigen::VectorXd &inv_mass, double eps,
              Eigen::VectorXd &q_new, Eigen::VectorXd &g_new, Eigen::VectorXd &p_new,
              double &logp_new)
{
    p_new = p + 0.5 * eps * g;
    q_new = q + eps * (inv_mass.array() * p_new.array()).matrix();
    logp_new = fn(q_new, g_new);
    if (!std::isfinite(logp_new) || !g_new.allFinite()) {
        logp_new = -std::numeric_limits<double>::infinity();
        return;
    }
    p_new += 0.5 * eps * g_new;
}

double log_add_exp(double a, double b)
{
    if (!std::isfinite(a)) return b;
    if (!std::isfinite(b)) return a;
    double m = std::max(a, b);
    return m + std::log(std::exp(a - m) + std::exp(b - m));
}

struct TreeNode {
    Eigen::VectorXd q_minus, p_minus, g_minus;
    Eigen::VectorXd q_plus, p_plus, g_plus;
    Eigen::VectorXd q_prop, g_prop;
    double logp_prop = 0.0;
    double log_weight = -std::numeric_limits<double>::infinity();
    bool stop = false;
    bool divergent = false;
    double alpha_sum = 0.0;
    int n_alpha = 0;
};

bool check_uturn(const Eigen::VectorXd &q_minus, const Eigen::VectorXd &q_plus,
                 const Eigen::VectorXd &p_minus, const Eigen::VectorXd &p_plus,
                 const Eigen::VectorXd &inv_mass)
{
    Eigen::VectorXd dq = q_plus - q_minus;
    double d1 = dq.dot((inv_mass.array() * p_minus.array()).matrix());
    double d2 = dq.dot((inv_mass.array() * p_plus.array()).matrix());
    return (d1 < 0.0) || (d2 < 0.0);
}

TreeNode build_tree(const LogpGradFn &fn, const Eigen::VectorXd &q, const Eigen::VectorXd &g,
                    const Eigen::VectorXd &p, const Eigen::VectorXd &inv_mass, int dir, int depth,
                    double eps, double H0, std::mt19937_64 &rng)
{
    constexpr double kMaxDeltaH = 1000.0;
    std::uniform_real_distribution<double> uni(0.0, 1.0);

    if (depth == 0) {
        TreeNode t;
        Eigen::VectorXd q1, g1, p1;
        double lp1 = 0.0;
        leapfrog(fn, q, g, p, inv_mass, dir * eps, q1, g1, p1, lp1);
        double H1 = std::isfinite(lp1) ? hamiltonian(lp1, p1, inv_mass)
                                       : std::numeric_limits<double>::infinity();
        double delta = H1 - H0;
        t.divergent = !std::isfinite(delta) || (delta > kMaxDeltaH);
        t.stop = t.divergent;
        t.q_minus = t.q_plus = t.q_prop = q1;
        t.p_minus = t.p_plus = p1;
        t.g_minus = t.g_plus = t.g_prop = g1;
        t.logp_prop = lp1;
        t.log_weight = t.divergent ? -std::numeric_limits<double>::infinity() : (-delta);
        t.alpha_sum = t.divergent ? 0.0 : std::min(1.0, std::exp(-delta));
        t.n_alpha = 1;
        return t;
    }

    TreeNode t1 = build_tree(fn, q, g, p, inv_mass, dir, depth - 1, eps, H0, rng);
    if (t1.stop) return t1;

    TreeNode t2 = (dir < 0) ? build_tree(fn, t1.q_minus, t1.g_minus, t1.p_minus, inv_mass, dir,
                                         depth - 1, eps, H0, rng)
                            : build_tree(fn, t1.q_plus, t1.g_plus, t1.p_plus, inv_mass, dir,
                                         depth - 1, eps, H0, rng);

    TreeNode out;
    out.q_minus = (dir < 0) ? t2.q_minus : t1.q_minus;
    out.p_minus = (dir < 0) ? t2.p_minus : t1.p_minus;
    out.g_minus = (dir < 0) ? t2.g_minus : t1.g_minus;
    out.q_plus = (dir < 0) ? t1.q_plus : t2.q_plus;
    out.p_plus = (dir < 0) ? t1.p_plus : t2.p_plus;
    out.g_plus = (dir < 0) ? t1.g_plus : t2.g_plus;

    out.log_weight = log_add_exp(t1.log_weight, t2.log_weight);
    double p_choose_t2 = std::isfinite(out.log_weight) && std::isfinite(t2.log_weight)
                             ? std::exp(t2.log_weight - out.log_weight)
                             : 0.0;
    if (uni(rng) < p_choose_t2) {
        out.q_prop = t2.q_prop;
        out.g_prop = t2.g_prop;
        out.logp_prop = t2.logp_prop;
    } else {
        out.q_prop = t1.q_prop;
        out.g_prop = t1.g_prop;
        out.logp_prop = t1.logp_prop;
    }
    out.alpha_sum = t1.alpha_sum + t2.alpha_sum;
    out.n_alpha = t1.n_alpha + t2.n_alpha;
    out.divergent = t1.divergent || t2.divergent;
    out.stop = t2.stop || check_uturn(out.q_minus, out.q_plus, out.p_minus, out.p_plus, inv_mass);
    return out;
}

double find_reasonable_epsilon(const LogpGradFn &fn, const Eigen::VectorXd &q,
                               const Eigen::VectorXd &g, double logp,
                               const Eigen::VectorXd &inv_mass, std::mt19937_64 &rng)
{
    std::normal_distribution<double> norm(0.0, 1.0);
    Eigen::VectorXd p(q.size());
    for (Eigen::Index i = 0; i < q.size(); i++)
        p[i] = norm(rng) / std::sqrt(inv_mass[i]);

    double eps = 0.25;
    double H0 = hamiltonian(logp, p, inv_mass);
    Eigen::VectorXd q1, g1, p1;
    double lp1 = 0.0;
    leapfrog(fn, q, g, p, inv_mass, eps, q1, g1, p1, lp1);
    double H1 = std::isfinite(lp1) ? hamiltonian(lp1, p1, inv_mass)
                                   : std::numeric_limits<double>::infinity();
    double log_acc = -(H1 - H0);
    double a = (log_acc > std::log(0.5)) ? 1.0 : -1.0;

    for (int it = 0; it < 20; it++) {
        if (a * log_acc <= -a * std::log(2.0)) break;
        eps = (a > 0) ? (eps * 2.0) : (eps * 0.5);
        if (eps < 1e-7 || eps > 10.0) break;
        leapfrog(fn, q, g, p, inv_mass, eps, q1, g1, p1, lp1);
        H1 = std::isfinite(lp1) ? hamiltonian(lp1, p1, inv_mass)
                                : std::numeric_limits<double>::infinity();
        log_acc = -(H1 - H0);
    }
    return std::clamp(eps, 1e-6, 5.0);
}

Eigen::VectorXd map_warm_start(const LogpGradFn &fn, Eigen::Index dim, std::mt19937_64 &rng)
{
    std::normal_distribution<double> jitter(0.0, 0.05);
    Eigen::VectorXd q(dim);
    for (Eigen::Index i = 0; i < dim; i++)
        q[i] = jitter(rng);

    LBFGSpp::LBFGSParam<double> param;
    param.epsilon = 1e-4;
    param.max_iterations = 40;
    param.max_linesearch = 20;
    LBFGSpp::LBFGSSolver<double> solver(param);
    auto neg_fn = [&](const Eigen::VectorXd &v, Eigen::VectorXd &grad) -> double {
        double lp = fn(v, grad);
        if (!std::isfinite(lp) || !grad.allFinite()) {
            grad.setZero(dim);
            return 1e30;
        }
        grad = -grad;
        return -lp;
    };
    try {
        double fx = 0.0;
        solver.minimize(neg_fn, q, fx);
    } catch (...) {
        // Keep whatever q reached
    }
    if (!q.allFinite()) q.setZero(dim);
    for (Eigen::Index i = 0; i < dim; i++)
        q[i] = std::clamp(q[i] + jitter(rng), -15.0, 15.0);
    return q;
}

NutsResult run_nuts(const LogpGradFn &fn, Eigen::Index dim, const McmcConfig &cfg)
{
    constexpr int kMaxTreeDepth = 10;
    NutsResult result;
    result.chain_q.resize(static_cast<size_t>(cfg.chains));

    for (int64_t ch = 0; ch < cfg.chains; ch++) {
        std::mt19937_64 rng(20250101ULL + static_cast<uint64_t>(ch) * 1000003ULL);
        std::normal_distribution<double> norm(0.0, 1.0);
        std::uniform_real_distribution<double> uni(0.0, 1.0);

        Eigen::VectorXd q = map_warm_start(fn, dim, rng);
        Eigen::VectorXd g(dim);
        double logp = fn(q, g);
        if (!std::isfinite(logp)) {
            q.setZero(dim);
            logp = fn(q, g);
        }

        Eigen::VectorXd inv_mass = Eigen::VectorXd::Ones(dim);
        double eps = find_reasonable_epsilon(fn, q, g, logp, inv_mass, rng);

        // Dual averaging state
        double mu_da = std::log(10.0 * eps);
        double log_eps_bar = std::log(eps);
        double H_bar = 0.0;
        constexpr double gamma_da = 0.05;
        constexpr double t0_da = 10.0;
        constexpr double kappa_da = 0.75;
        int da_step = 0;

        // Stan / PyMC 3-phase expanding-window mass-matrix adaptation schedule:
        // Phase I (init_buf): fast step-size only
        // Phase II (slow windows): doubling Welford variance windows (25, 50, 100, ...)
        // Phase III (term_buf): fast step-size settling before sampling
        std::vector<int64_t> slow_window_ends;
        int64_t w_start = cfg.tune;
        if (cfg.tune >= 20) {
            int64_t init_buf = std::min<int64_t>(75, std::max<int64_t>(5, (cfg.tune * 15) / 100));
            int64_t term_buf = std::min<int64_t>(50, std::max<int64_t>(5, (cfg.tune * 10) / 100));
            if (init_buf + term_buf + 10 <= cfg.tune) {
                w_start = init_buf;
                int64_t slow_end = cfg.tune - term_buf;
                int64_t win_len =
                    std::min<int64_t>(25, std::max<int64_t>(10, (slow_end - w_start) / 3));
                int64_t cur = w_start;
                while (cur < slow_end) {
                    int64_t next = cur + win_len;
                    if (next + win_len * 2 > slow_end) next = slow_end;
                    slow_window_ends.push_back(next);
                    cur = next;
                    win_len *= 2;
                }
            }
        }
        size_t next_win_idx = 0;
        int64_t wf_n = 0;
        Eigen::VectorXd wf_mean = Eigen::VectorXd::Zero(dim);
        Eigen::VectorXd wf_m2 = Eigen::VectorXd::Zero(dim);

        result.chain_q[static_cast<size_t>(ch)].reserve(static_cast<size_t>(cfg.samples));
        const int64_t total_steps = cfg.tune + cfg.samples;

        for (int64_t step = 0; step < total_steps; step++) {
            Eigen::VectorXd p(dim);
            for (Eigen::Index i = 0; i < dim; i++)
                p[i] = norm(rng) / std::sqrt(inv_mass[i]);

            double H0 = hamiltonian(logp, p, inv_mass);
            Eigen::VectorXd q_minus = q, p_minus = p, g_minus = g;
            Eigen::VectorXd q_plus = q, p_plus = p, g_plus = g;
            Eigen::VectorXd q_next = q, g_next = g;
            double lp_next = logp;
            double log_w = 0.0;
            bool divergent = false;
            double alpha_sum = 0.0;
            int n_alpha = 0;

            for (int depth = 0; depth < kMaxTreeDepth; depth++) {
                int dir = (uni(rng) < 0.5) ? -1 : 1;
                TreeNode sub = (dir < 0) ? build_tree(fn, q_minus, g_minus, p_minus, inv_mass, dir,
                                                      depth, eps, H0, rng)
                                         : build_tree(fn, q_plus, g_plus, p_plus, inv_mass, dir,
                                                      depth, eps, H0, rng);
                if (dir < 0) {
                    q_minus = sub.q_minus;
                    p_minus = sub.p_minus;
                    g_minus = sub.g_minus;
                } else {
                    q_plus = sub.q_plus;
                    p_plus = sub.p_plus;
                    g_plus = sub.g_plus;
                }
                alpha_sum += sub.alpha_sum;
                n_alpha += sub.n_alpha;
                if (sub.divergent) divergent = true;

                if (!sub.stop && std::isfinite(sub.log_weight)) {
                    double acc_prob = std::min(1.0, std::exp(sub.log_weight - log_w));
                    if (uni(rng) < acc_prob) {
                        q_next = sub.q_prop;
                        g_next = sub.g_prop;
                        lp_next = sub.logp_prop;
                    }
                }
                log_w = log_add_exp(log_w, sub.log_weight);
                if (sub.stop || check_uturn(q_minus, q_plus, p_minus, p_plus, inv_mass)) break;
            }

            q = q_next;
            g = g_next;
            logp = lp_next;

            if (step < cfg.tune) {
                double accept_stat = n_alpha > 0 ? (alpha_sum / static_cast<double>(n_alpha)) : 0.0;
                da_step++;
                double m = static_cast<double>(da_step);
                H_bar = (1.0 - 1.0 / (m + t0_da)) * H_bar +
                        (1.0 / (m + t0_da)) * (cfg.target_accept - accept_stat);
                double log_eps = mu_da - (std::sqrt(m) / gamma_da) * H_bar;
                double mk = std::pow(m, -kappa_da);
                log_eps_bar = mk * log_eps + (1.0 - mk) * log_eps_bar;
                eps = std::clamp(std::exp(log_eps), 1e-6, 5.0);

                if (next_win_idx < slow_window_ends.size() && step >= w_start &&
                    step < slow_window_ends[next_win_idx]) {
                    wf_n++;
                    Eigen::VectorXd delta = q - wf_mean;
                    wf_mean += delta / static_cast<double>(wf_n);
                    Eigen::VectorXd delta2 = q - wf_mean;
                    wf_m2.array() += delta.array() * delta2.array();
                }
                if (next_win_idx < slow_window_ends.size() &&
                    step + 1 == slow_window_ends[next_win_idx]) {
                    if (wf_n >= 5) {
                        double n_d = static_cast<double>(wf_n);
                        Eigen::VectorXd var = wf_m2 / (n_d - 1.0);
                        // Stan shrinkage toward 1e-3
                        inv_mass = ((n_d / (n_d + 5.0)) * var.array() + (5.0 / (n_d + 5.0)) * 1e-3)
                                       .cwiseMax(1e-6)
                                       .cwiseMin(1e6);
                        eps = find_reasonable_epsilon(fn, q, g, logp, inv_mass, rng);
                        mu_da = std::log(10.0 * eps);
                        log_eps_bar = std::log(eps);
                        H_bar = 0.0;
                        da_step = 0;
                    }
                    wf_n = 0;
                    wf_mean.setZero(dim);
                    wf_m2.setZero(dim);
                    next_win_idx++;
                }
                if (step + 1 == cfg.tune) {
                    eps = std::clamp(std::exp(log_eps_bar), 1e-6, 5.0);
                }
            } else {
                if (divergent) result.n_divergences++;
                result.chain_q[static_cast<size_t>(ch)].push_back(q);
            }
        }
    }
    return result;
}

/* ---- Portable E3PMC001 model representation --------------------------- */

struct PosteriorVar {
    std::string name;
    std::vector<int64_t> shape; // parameter shape (excluding chains, draws)
    std::vector<double> draws;  // row-major (n_chains, n_draws, *shape)
};

struct LayerMeta {
    std::string name;
    std::string parameter;
};

struct PortablePyMC {
    uint8_t model_type = MT_REGRESSION;
    uint8_t method = METH_MCMC;
    bool include_intercept = false;
    uint8_t pooling = POOL_PARTIAL;
    uint64_t n_features = 0;
    uint64_t n_targets = 0;
    uint64_t n_groups = 0;
    uint64_t n_chains = 1;
    uint64_t n_draws = 1;
    uint64_t n_divergences = 0;
    std::vector<LayerMeta> layers;
    std::vector<PosteriorVar> vars;

    const PosteriorVar *find_var(const std::string &name) const
    {
        for (const auto &v : vars)
            if (v.name == name) return &v;
        return nullptr;
    }
};

EastValue *encode_pymc(const PortablePyMC &m)
{
    BlobWriter w(PYMC_MAGIC);
    w.u8(m.model_type);
    w.u8(m.method);
    w.u8(m.include_intercept ? 1 : 0);
    w.u8(m.pooling);
    w.u64(m.n_features);
    w.u64(m.n_targets);
    w.u64(m.n_groups);
    w.u64(m.n_chains);
    w.u64(m.n_draws);
    w.u64(m.n_divergences);

    w.u64(static_cast<uint64_t>(m.layers.size()));
    for (const auto &l : m.layers) {
        w.bytes(l.name);
        w.bytes(l.parameter);
    }

    w.u64(static_cast<uint64_t>(m.vars.size()));
    for (const auto &v : m.vars) {
        w.bytes(v.name);
        w.i64_vec(v.shape);
        w.f64_vec(v.draws);
    }
    return w.to_blob();
}

PortablePyMC decode_pymc(std::string_view raw, const char *fn)
{
    BlobReader r(raw, PYMC_MAGIC, fn);
    PortablePyMC m;
    m.model_type = r.u8();
    m.method = r.u8();
    m.include_intercept = (r.u8() & 1) != 0;
    m.pooling = r.u8();
    if (m.model_type > MT_MULTI_LAYER || m.method > METH_L1 || m.pooling > POOL_FULL)
        throw Error(msg(fn, "corrupted PyMC model blob header"));
    m.n_features = r.u64();
    m.n_targets = r.u64();
    m.n_groups = r.u64();
    m.n_chains = r.u64();
    m.n_draws = r.u64();
    m.n_divergences = r.u64();
    if (m.n_chains == 0 || m.n_draws == 0)
        throw Error(msg(fn, "corrupted PyMC model blob: n_chains and n_draws must be positive"));
    const size_t chain_draws =
        checked_mul(static_cast<size_t>(m.n_chains), static_cast<size_t>(m.n_draws), fn);
    if (static_cast<uint64_t>(static_cast<size_t>(m.n_chains)) != m.n_chains ||
        static_cast<uint64_t>(static_cast<size_t>(m.n_draws)) != m.n_draws)
        throw Error(msg(fn, "corrupted PyMC model blob: chain/draw dimensions overflow"));

    const size_t n_layers = r.checked_count(r.u64(), 2 * sizeof(uint64_t));
    m.layers.resize(n_layers);
    for (size_t i = 0; i < n_layers; i++) {
        m.layers[i].name = r.string();
        m.layers[i].parameter = r.string();
    }

    const size_t n_vars = r.checked_count(r.u64(), 3 * sizeof(uint64_t));
    m.vars.resize(n_vars);
    for (size_t i = 0; i < n_vars; i++) {
        m.vars[i].name = r.string();
        m.vars[i].shape = r.i64_vec();
        m.vars[i].draws = r.f64_vec();
        size_t elem_count = 1;
        for (int64_t d : m.vars[i].shape) {
            if (d <= 0)
                throw Error(msg(fn, "corrupted PyMC model blob: non-positive parameter dimension"));
            elem_count = checked_mul(elem_count, static_cast<size_t>(d), fn);
        }
        const size_t expected = checked_mul(chain_draws, elem_count, fn);
        if (m.vars[i].draws.size() != expected) {
            throw Error(msg(fn, "corrupted PyMC model blob: variable '" + m.vars[i].name +
                                    "' draw count mismatch"));
        }
    }
    r.finish();
    return m;
}

std::vector<size_t> thin_indices(size_t total, size_t n)
{
    if (n >= total) {
        std::vector<size_t> out(total);
        std::iota(out.begin(), out.end(), 0);
        return out;
    }
    std::vector<size_t> out(n);
    if (n == 1) {
        out[0] = 0;
        return out;
    }
    for (size_t i = 0; i < n; i++) {
        double pos =
            static_cast<double>(i) * static_cast<double>(total - 1) / static_cast<double>(n - 1);
        out[i] = static_cast<size_t>(std::nearbyint(pos));
    }
    return out;
}

/* ---- Vehtari (2021) Split-Rank-Normalized R-hat & Bulk ESS ------------ */

double percentile_sorted(const std::vector<double> &s, double q)
{
    const size_t n = s.size();
    if (n == 0 || std::isnan(q)) return std::numeric_limits<double>::quiet_NaN();
    if (n == 1) return s[0];
    double pos = std::clamp(q, 0.0, 100.0) / 100.0 * static_cast<double>(n - 1);
    size_t lo = static_cast<size_t>(std::floor(pos));
    size_t hi = std::min(lo + 1, n - 1);
    double frac = pos - static_cast<double>(lo);
    return s[lo] + frac * (s[hi] - s[lo]);
}

std::vector<double> rank_normalize(const std::vector<double> &vals)
{
    const size_t S = vals.size();
    std::vector<size_t> ord(S);
    std::iota(ord.begin(), ord.end(), 0);
    std::sort(ord.begin(), ord.end(),
              [&](size_t a, size_t b) { return nan_safe_less(vals[a], vals[b]); });
    std::vector<double> z(S);
    const double sqrt2 = std::sqrt(2.0);
    size_t i = 0;
    while (i < S) {
        size_t j = i + 1;
        while (j < S && vals[ord[j]] == vals[ord[i]])
            j++;
        double avg_rank = 0.5 * static_cast<double>(i + 1 + j);
        double u = (avg_rank - 0.375) / (static_cast<double>(S) + 0.25);
        double zv = sqrt2 * boost::math::erf_inv(2.0 * u - 1.0);
        for (size_t k = i; k < j; k++)
            z[ord[k]] = zv;
        i = j;
    }
    return z;
}

double split_rhat_from_draws(const std::vector<double> &split_flat, size_t S_chains, size_t M)
{
    std::vector<double> z = rank_normalize(split_flat);
    std::vector<double> cmean(S_chains, 0.0), cvar(S_chains, 0.0);
    double gmean = 0.0;
    for (size_t s = 0; s < S_chains; s++) {
        double sm = 0.0;
        for (size_t t = 0; t < M; t++)
            sm += z[s * M + t];
        cmean[s] = sm / static_cast<double>(M);
        gmean += cmean[s];
    }
    gmean /= static_cast<double>(S_chains);
    double B = 0.0, W = 0.0;
    for (size_t s = 0; s < S_chains; s++) {
        double dm = cmean[s] - gmean;
        B += dm * dm;
        double v = 0.0;
        for (size_t t = 0; t < M; t++) {
            double dx = z[s * M + t] - cmean[s];
            v += dx * dx;
        }
        cvar[s] = v / static_cast<double>(M - 1);
        W += cvar[s];
    }
    B = B * static_cast<double>(M) / static_cast<double>(S_chains - 1);
    W /= static_cast<double>(S_chains);
    double var_hat = ((static_cast<double>(M - 1)) / static_cast<double>(M)) * W +
                     (1.0 / static_cast<double>(M)) * B;
    return W > 0.0 ? std::sqrt(var_hat / W) : 1.0;
}

std::pair<double, double> compute_rhat_ess(const std::vector<std::vector<double> > &chains)
{
    const size_t C = chains.size();
    const size_t D = C > 0 ? chains[0].size() : 0;
    const double nan = std::numeric_limits<double>::quiet_NaN();
    if (C == 0 || D < 4) return {nan, static_cast<double>(C * D)};

    // Split each chain into two halves of length M = D / 2
    const size_t M = D / 2;
    const size_t S_chains = 2 * C;
    std::vector<double> split_raw(S_chains * M);
    for (size_t c = 0; c < C; c++) {
        for (size_t d = 0; d < M; d++) {
            double v0 = chains[c][d];
            double v1 = chains[c][(D - M) + d];
            if (!std::isfinite(v0) || !std::isfinite(v1)) return {nan, nan};
            split_raw[(2 * c) * M + d] = v0;
            split_raw[(2 * c + 1) * M + d] = v1;
        }
    }

    auto [mn, mx] = std::minmax_element(split_raw.begin(), split_raw.end());
    if (*mn == *mx) return {C < 2 ? nan : 1.0, static_cast<double>(C * D)};

    // Bulk rank-normalized split chains
    std::vector<double> z_split = rank_normalize(split_raw);
    std::vector<double> cmean(S_chains, 0.0), cvar(S_chains, 0.0);
    double gmean = 0.0;
    for (size_t s = 0; s < S_chains; s++) {
        double sm = 0.0;
        for (size_t t = 0; t < M; t++)
            sm += z_split[s * M + t];
        cmean[s] = sm / static_cast<double>(M);
        gmean += cmean[s];
    }
    gmean /= static_cast<double>(S_chains);
    double B = 0.0, W = 0.0;
    for (size_t s = 0; s < S_chains; s++) {
        double dm = cmean[s] - gmean;
        B += dm * dm;
        double v = 0.0;
        for (size_t t = 0; t < M; t++) {
            double dx = z_split[s * M + t] - cmean[s];
            v += dx * dx;
        }
        cvar[s] = v / static_cast<double>(M - 1);
        W += cvar[s];
    }
    B = B * static_cast<double>(M) / static_cast<double>(S_chains - 1);
    W /= static_cast<double>(S_chains);
    double var_hat = ((static_cast<double>(M - 1)) / static_cast<double>(M)) * W +
                     (1.0 / static_cast<double>(M)) * B;

    double rhat = nan;
    if (C >= 2) {
        double bulk_rhat = W > 0.0 ? std::sqrt(var_hat / W) : 1.0;
        // Vehtari (2021) folded rank-normalized R-hat over |x - median(x)|
        std::vector<double> sorted_raw = split_raw;
        std::sort(sorted_raw.begin(), sorted_raw.end(), nan_safe_less);
        double med = percentile_sorted(sorted_raw, 50.0);
        std::vector<double> folded(split_raw.size());
        for (size_t i = 0; i < split_raw.size(); i++)
            folded[i] = std::abs(split_raw[i] - med);
        double folded_rhat = split_rhat_from_draws(folded, S_chains, M);
        rhat = std::max(bulk_rhat, folded_rhat);
    }

    // Bulk ESS via Geyer's initial monotone positive sequence on split chains.
    // Normalize per-chain autocovariance by (M - 1) so acov_mean(0) == W.
    double tau = -1.0;
    double prev_pair = std::numeric_limits<double>::infinity();
    const size_t max_lag = std::min<size_t>(M, 200);
    auto acov_mean = [&](size_t lag) {
        double acc = 0.0;
        for (size_t s = 0; s < S_chains; s++) {
            double ac = 0.0;
            for (size_t t = 0; t + lag < M; t++) {
                ac += (z_split[s * M + t] - cmean[s]) * (z_split[s * M + t + lag] - cmean[s]);
            }
            acc += ac / static_cast<double>(M - 1);
        }
        return acc / static_cast<double>(S_chains);
    };
    const double denom = std::max(1e-300, var_hat);
    for (size_t t = 0; t + 1 < max_lag; t += 2) {
        double r1 = 1.0 - (W - acov_mean(t)) / denom;
        double r2 = 1.0 - (W - acov_mean(t + 1)) / denom;
        double pair = r1 + r2;
        if (pair <= 0.0) break;
        if (pair > prev_pair) pair = prev_pair;
        prev_pair = pair;
        tau += 2.0 * pair;
    }
    tau = std::max(tau, 1.0 / static_cast<double>(S_chains * M));
    double ess =
        std::clamp(static_cast<double>(S_chains * M) / tau, 1.0, static_cast<double>(S_chains * M));
    return {rhat, ess};
}

/* ---- MultiTaskLasso L1 fallback (proximal gradient / FISTA) ----------- */

RowMatrix fit_multitask_lasso(const RowMatrix &X, const RowMatrix &Y, double alpha)
{
    const Eigen::Index N = X.rows();
    const Eigen::Index F = X.cols();
    const Eigen::Index T = Y.cols();
    RowMatrix B = RowMatrix::Zero(F, T);
    if (N == 0 || F == 0 || T == 0) return B;

    // Match sklearn MultiTaskLasso(fit_intercept=True): center X and Y by column means.
    RowMatrix Xc = X.rowwise() - X.colwise().mean();
    RowMatrix Yc = Y.rowwise() - Y.colwise().mean();

    // Step size L = spectral_norm(Xc)^2 / N via power iteration
    Eigen::VectorXd v = Eigen::VectorXd::Ones(F).normalized();
    double lip = 1.0;
    for (int it = 0; it < 20; it++) {
        Eigen::VectorXd w = Xc.transpose() * (Xc * v);
        double nrm = w.norm();
        if (nrm == 0.0) break;
        lip = nrm / static_cast<double>(N);
        v = w / nrm;
    }
    double step = 1.0 / std::max(lip, 1e-6);

    RowMatrix Z = B;
    double tk = 1.0;
    for (int it = 0; it < 300; it++) {
        RowMatrix grad = (Xc.transpose() * (Xc * Z - Yc)) / static_cast<double>(N);
        RowMatrix B_next = Z - step * grad;
        // Row-wise L2,1 group soft-thresholding
        double thresh = alpha * step;
        for (Eigen::Index f = 0; f < F; f++) {
            double rn = B_next.row(f).norm();
            if (rn <= thresh)
                B_next.row(f).setZero();
            else
                B_next.row(f) *= (1.0 - thresh / rn);
        }
        double diff = (B_next - B).norm();
        double tk_next = 0.5 * (1.0 + std::sqrt(1.0 + 4.0 * tk * tk));
        Z = B_next + ((tk - 1.0) / tk_next) * (B_next - B);
        B = B_next;
        tk = tk_next;
        if (diff < 1e-6) break;
    }
    return B;
}

/* ---- Training platform functions -------------------------------------- */

EvalResult train_regression(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "pymc_train_regression";
    (void)num_args;
    Matrix Xm = matrix_floats(args[0], fn);
    Matrix Ym = matrix_floats(args[1], fn);
    EastValue *cfg = args[2];
    if (Xm.rows != Ym.rows) {
        throw Error(msg(fn, "X and Y have different sample counts - X has " +
                                std::to_string(Xm.rows) + " samples, Y has " +
                                std::to_string(Ym.rows) + " samples"));
    }

    const size_t N = Xm.rows, F = Xm.cols, T = Ym.cols;
    if (N == 0 || F == 0 || T == 0) {
        throw Error(msg(fn, "X and Y must be non-empty"));
    }
    RowMatrix X = Eigen::Map<const RowMatrix>(Xm.data.data(), static_cast<Eigen::Index>(N),
                                              static_cast<Eigen::Index>(F));
    RowMatrix Y = Eigen::Map<const RowMatrix>(Ym.data.data(), static_cast<Eigen::Index>(N),
                                              static_cast<Eigen::Index>(T));

    bool include_intercept = true;
    if (EastValue *v = some_value(field(cfg, "include_intercept", fn), fn))
        include_intercept = as_boolean(v, fn);
    PriorSpec prior = parse_prior(field(cfg, "prior", fn), fn);
    LikKind lik = parse_likelihood(field(cfg, "likelihood", fn), fn);
    McmcConfig mc = parse_mcmc_config(cfg, fn);

    ParamBlock beta_blk;
    beta_blk.name = "beta";
    beta_blk.shape = {static_cast<int64_t>(F), static_cast<int64_t>(T)};
    beta_blk.prior = prior;
    beta_blk.q_offset = 0;
    beta_blk.init_size();

    size_t cur_off = beta_blk.q_size;
    ParamBlock int_blk;
    if (include_intercept) {
        int_blk.name = "intercept";
        int_blk.shape = {1, static_cast<int64_t>(T)};
        int_blk.prior = PriorSpec{PriorKind::Normal, 0.0, 10.0, 1.0, -10.0, 10.0};
        int_blk.q_offset = cur_off;
        int_blk.init_size();
        cur_off += int_blk.q_size;
    }

    size_t nu_idx = 0, sigma_idx = 0;
    if (lik == LikKind::StudentT) {
        nu_idx = cur_off++;
        sigma_idx = cur_off++;
    } else if (lik == LikKind::Normal) {
        sigma_idx = cur_off++;
    }
    const Eigen::Index dim = static_cast<Eigen::Index>(cur_off);

    LogpGradFn logp_grad = [&](const Eigen::VectorXd &q, Eigen::VectorXd &gq) -> double {
        double logp = 0.0;
        gq.setZero(dim);
        Eigen::VectorXd beta_vec, int_vec;
        beta_blk.forward(q, beta_vec, logp);
        Eigen::Map<const RowMatrix> B(beta_vec.data(), static_cast<Eigen::Index>(F),
                                      static_cast<Eigen::Index>(T));
        RowMatrix mu = X * B;
        if (include_intercept) {
            int_blk.forward(q, int_vec, logp);
            for (Eigen::Index t = 0; t < static_cast<Eigen::Index>(T); t++)
                mu.col(t).array() += int_vec[t];
        }
        RowMatrix g_mu;
        eval_likelihood(lik, Y, mu, q, sigma_idx, nu_idx, logp, g_mu, gq);
        RowMatrix gB = X.transpose() * g_mu;
        Eigen::Map<const Eigen::VectorXd> gB_vec(gB.data(), gB.size());
        beta_blk.backward(q, beta_vec, gB_vec, gq);
        if (include_intercept) {
            Eigen::VectorXd g_int = g_mu.colwise().sum().transpose();
            int_blk.backward(q, int_vec, g_int, gq);
        }
        return logp;
    };

    NutsResult nuts = run_nuts(logp_grad, dim, mc);

    PortablePyMC model;
    model.model_type = MT_REGRESSION;
    model.method = METH_MCMC;
    model.include_intercept = include_intercept;
    model.n_features = F;
    model.n_targets = T;
    model.n_chains = static_cast<uint64_t>(mc.chains);
    model.n_draws = static_cast<uint64_t>(mc.samples);
    model.n_divergences = static_cast<uint64_t>(nuts.n_divergences);

    auto collect_block = [&](const ParamBlock &blk) {
        PosteriorVar pv;
        pv.name = blk.name;
        pv.shape = blk.shape;
        pv.draws.reserve(static_cast<size_t>(mc.chains * mc.samples) * blk.elem_count);
        Eigen::VectorXd x_buf;
        double dummy = 0.0;
        for (int64_t c = 0; c < mc.chains; c++) {
            for (int64_t d = 0; d < mc.samples; d++) {
                blk.forward(nuts.chain_q[static_cast<size_t>(c)][static_cast<size_t>(d)], x_buf,
                            dummy);
                pv.draws.insert(pv.draws.end(), x_buf.data(), x_buf.data() + x_buf.size());
            }
        }
        model.vars.push_back(std::move(pv));
    };

    collect_block(beta_blk);
    if (include_intercept) collect_block(int_blk);
    if (lik == LikKind::StudentT) {
        PosteriorVar nv;
        nv.name = "obs_nu";
        nv.draws.reserve(static_cast<size_t>(mc.chains * mc.samples));
        for (int64_t c = 0; c < mc.chains; c++)
            for (int64_t d = 0; d < mc.samples; d++)
                nv.draws.push_back(safe_exp(nuts.chain_q[static_cast<size_t>(
                    c)][static_cast<size_t>(d)][static_cast<Eigen::Index>(nu_idx)]));
        model.vars.push_back(std::move(nv));
    }
    if (lik == LikKind::Normal || lik == LikKind::StudentT) {
        PosteriorVar sv;
        sv.name = "obs_sigma";
        sv.draws.reserve(static_cast<size_t>(mc.chains * mc.samples));
        for (int64_t c = 0; c < mc.chains; c++)
            for (int64_t d = 0; d < mc.samples; d++)
                sv.draws.push_back(safe_exp(nuts.chain_q[static_cast<size_t>(
                    c)][static_cast<size_t>(d)][static_cast<Eigen::Index>(sigma_idx)]));
        model.vars.push_back(std::move(sv));
    }

    EastType *pt = case_type(output_type, "pymc_regression", fn);
    StructBuilder sb(pt, fn);
    sb.set("data", encode_pymc(model));
    sb.set("n_features", east_integer(static_cast<int64_t>(F)));
    sb.set("n_targets", east_integer(static_cast<int64_t>(T)));
    sb.set("include_intercept", east_boolean(include_intercept));
    return eval_ok(variant(output_type, "pymc_regression", sb.build()));
}

EvalResult train_hierarchical(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "pymc_train_hierarchical";
    (void)num_args;
    Matrix Xm = matrix_floats(args[0], fn);
    Matrix Ym = matrix_floats(args[1], fn);
    std::vector<int64_t> groups = vector_integers(args[2], fn);
    EastValue *cfg = args[3];
    if (Xm.rows != Ym.rows) {
        throw Error(msg(fn, "X and Y have different sample counts - X has " +
                                std::to_string(Xm.rows) + " samples, Y has " +
                                std::to_string(Ym.rows) + " samples"));
    }
    if (Xm.rows != groups.size()) {
        throw Error(msg(fn, "X and groups have different sample counts - X has " +
                                std::to_string(Xm.rows) + " samples, groups has " +
                                std::to_string(groups.size()) + " samples"));
    }

    const size_t N = Xm.rows, F = Xm.cols, T = Ym.cols;
    if (N == 0 || F == 0 || T == 0) {
        throw Error(msg(fn, "X, Y, and groups must be non-empty"));
    }
    std::set<int64_t> uniq_g(groups.begin(), groups.end());
    std::vector<int64_t> g_list(uniq_g.begin(), uniq_g.end());
    std::map<int64_t, size_t> g_map;
    for (size_t i = 0; i < g_list.size(); i++)
        g_map[g_list[i]] = i;
    const size_t G = g_list.size();
    if (G == 0) throw Error(msg(fn, "groups must be non-empty"));
    std::vector<size_t> g_idx(N);
    for (size_t i = 0; i < N; i++)
        g_idx[i] = g_map[groups[i]];

    RowMatrix X = Eigen::Map<const RowMatrix>(Xm.data.data(), static_cast<Eigen::Index>(N),
                                              static_cast<Eigen::Index>(F));
    RowMatrix Y = Eigen::Map<const RowMatrix>(Ym.data.data(), static_cast<Eigen::Index>(N),
                                              static_cast<Eigen::Index>(T));

    PriorSpec prior = parse_prior(field(cfg, "prior", fn), fn);
    LikKind lik = parse_likelihood(field(cfg, "likelihood", fn), fn);
    std::string pool_str = "partial";
    if (EastValue *v = some_value(field(cfg, "pooling", fn), fn)) pool_str = case_of(v, fn);
    uint8_t pool_id =
        pool_str == "full" ? POOL_FULL : (pool_str == "none" ? POOL_NONE : POOL_PARTIAL);
    McmcConfig mc = parse_mcmc_config(cfg, fn);

    ParamBlock beta_blk, mu_blk, sig_blk;
    size_t cur_off = 0;
    size_t z_off = 0;
    if (pool_id == POOL_FULL) {
        beta_blk.name = "beta";
        beta_blk.shape = {static_cast<int64_t>(F), static_cast<int64_t>(T)};
        beta_blk.prior = prior;
        beta_blk.q_offset = 0;
        beta_blk.init_size();
        cur_off = beta_blk.q_size;
    } else if (pool_id == POOL_NONE) {
        beta_blk.name = "beta";
        beta_blk.shape = {static_cast<int64_t>(G), static_cast<int64_t>(F),
                          static_cast<int64_t>(T)};
        beta_blk.prior = prior;
        beta_blk.q_offset = 0;
        beta_blk.init_size();
        cur_off = beta_blk.q_size;
    } else {
        // Non-centered partial pooling: mu_beta ~ N(0,10), sigma_beta ~ HN(5), z ~ N(0,1)
        mu_blk.name = "mu_beta";
        mu_blk.shape = {static_cast<int64_t>(F), static_cast<int64_t>(T)};
        mu_blk.prior = PriorSpec{PriorKind::Normal, 0.0, 10.0, 1.0, -10.0, 10.0};
        mu_blk.q_offset = 0;
        mu_blk.init_size();
        cur_off += mu_blk.q_size;

        sig_blk.name = "sigma_beta";
        sig_blk.shape = {static_cast<int64_t>(F), static_cast<int64_t>(T)};
        sig_blk.prior = PriorSpec{PriorKind::HalfNormal, 0.0, 5.0, 1.0, 0.0, 10.0};
        sig_blk.q_offset = cur_off;
        sig_blk.init_size();
        cur_off += sig_blk.q_size;

        z_off = cur_off;
        cur_off += G * F * T;
    }

    size_t nu_idx = 0, sigma_idx = 0;
    if (lik == LikKind::StudentT) {
        nu_idx = cur_off++;
        sigma_idx = cur_off++;
    } else if (lik == LikKind::Normal) {
        sigma_idx = cur_off++;
    }
    const Eigen::Index dim = static_cast<Eigen::Index>(cur_off);

    LogpGradFn logp_grad = [&](const Eigen::VectorXd &q, Eigen::VectorXd &gq) -> double {
        double logp = 0.0;
        gq.setZero(dim);
        RowMatrix mu = RowMatrix::Zero(static_cast<Eigen::Index>(N), static_cast<Eigen::Index>(T));
        Eigen::VectorXd beta_vec, mu_vec, sig_vec;

        if (pool_id == POOL_FULL) {
            beta_blk.forward(q, beta_vec, logp);
            Eigen::Map<const RowMatrix> B(beta_vec.data(), static_cast<Eigen::Index>(F),
                                          static_cast<Eigen::Index>(T));
            mu = X * B;
        } else if (pool_id == POOL_NONE) {
            beta_blk.forward(q, beta_vec, logp);
            for (size_t i = 0; i < N; i++) {
                size_t g = g_idx[i];
                for (size_t f = 0; f < F; f++) {
                    double xif = X(static_cast<Eigen::Index>(i), static_cast<Eigen::Index>(f));
                    for (size_t t = 0; t < T; t++)
                        mu(static_cast<Eigen::Index>(i), static_cast<Eigen::Index>(t)) +=
                            xif * beta_vec[static_cast<Eigen::Index>((g * F + f) * T + t)];
                }
            }
        } else {
            mu_blk.forward(q, mu_vec, logp);
            sig_blk.forward(q, sig_vec, logp);
            beta_vec.resize(static_cast<Eigen::Index>(G * F * T));
            for (size_t g = 0; g < G; g++) {
                for (size_t ft = 0; ft < F * T; ft++) {
                    double z = q[static_cast<Eigen::Index>(z_off + g * F * T + ft)];
                    logp += -0.5 * z * z;
                    beta_vec[static_cast<Eigen::Index>(g * F * T + ft)] =
                        mu_vec[static_cast<Eigen::Index>(ft)] +
                        sig_vec[static_cast<Eigen::Index>(ft)] * z;
                }
            }
            for (size_t i = 0; i < N; i++) {
                size_t g = g_idx[i];
                for (size_t f = 0; f < F; f++) {
                    double xif = X(static_cast<Eigen::Index>(i), static_cast<Eigen::Index>(f));
                    for (size_t t = 0; t < T; t++)
                        mu(static_cast<Eigen::Index>(i), static_cast<Eigen::Index>(t)) +=
                            xif * beta_vec[static_cast<Eigen::Index>((g * F + f) * T + t)];
                }
            }
        }

        RowMatrix g_mu;
        eval_likelihood(lik, Y, mu, q, sigma_idx, nu_idx, logp, g_mu, gq);

        if (pool_id == POOL_FULL) {
            RowMatrix gB = X.transpose() * g_mu;
            Eigen::Map<const Eigen::VectorXd> gB_vec(gB.data(), gB.size());
            beta_blk.backward(q, beta_vec, gB_vec, gq);
        } else {
            Eigen::VectorXd gB = Eigen::VectorXd::Zero(static_cast<Eigen::Index>(G * F * T));
            for (size_t i = 0; i < N; i++) {
                size_t g = g_idx[i];
                for (size_t f = 0; f < F; f++) {
                    double xif = X(static_cast<Eigen::Index>(i), static_cast<Eigen::Index>(f));
                    for (size_t t = 0; t < T; t++)
                        gB[static_cast<Eigen::Index>((g * F + f) * T + t)] +=
                            xif * g_mu(static_cast<Eigen::Index>(i), static_cast<Eigen::Index>(t));
                }
            }
            if (pool_id == POOL_NONE) {
                beta_blk.backward(q, beta_vec, gB, gq);
            } else {
                Eigen::VectorXd g_mu_b = Eigen::VectorXd::Zero(static_cast<Eigen::Index>(F * T));
                Eigen::VectorXd g_sig_b = Eigen::VectorXd::Zero(static_cast<Eigen::Index>(F * T));
                for (size_t g = 0; g < G; g++) {
                    for (size_t ft = 0; ft < F * T; ft++) {
                        double gbi = gB[static_cast<Eigen::Index>(g * F * T + ft)];
                        double z = q[static_cast<Eigen::Index>(z_off + g * F * T + ft)];
                        g_mu_b[static_cast<Eigen::Index>(ft)] += gbi;
                        g_sig_b[static_cast<Eigen::Index>(ft)] += gbi * z;
                        gq[static_cast<Eigen::Index>(z_off + g * F * T + ft)] +=
                            gbi * sig_vec[static_cast<Eigen::Index>(ft)] - z;
                    }
                }
                mu_blk.backward(q, mu_vec, g_mu_b, gq);
                sig_blk.backward(q, sig_vec, g_sig_b, gq);
            }
        }
        return logp;
    };

    NutsResult nuts = run_nuts(logp_grad, dim, mc);

    PortablePyMC model;
    model.model_type = MT_HIERARCHICAL;
    model.method = METH_MCMC;
    model.pooling = pool_id;
    model.n_features = F;
    model.n_targets = T;
    model.n_groups = G;
    model.n_chains = static_cast<uint64_t>(mc.chains);
    model.n_draws = static_cast<uint64_t>(mc.samples);
    model.n_divergences = static_cast<uint64_t>(nuts.n_divergences);

    if (pool_id == POOL_FULL || pool_id == POOL_NONE) {
        PosteriorVar pv;
        pv.name = "beta";
        pv.shape = beta_blk.shape;
        pv.draws.reserve(static_cast<size_t>(mc.chains * mc.samples) * beta_blk.elem_count);
        Eigen::VectorXd x_buf;
        double dummy = 0.0;
        for (int64_t c = 0; c < mc.chains; c++) {
            for (int64_t d = 0; d < mc.samples; d++) {
                beta_blk.forward(nuts.chain_q[static_cast<size_t>(c)][static_cast<size_t>(d)],
                                 x_buf, dummy);
                pv.draws.insert(pv.draws.end(), x_buf.data(), x_buf.data() + x_buf.size());
            }
        }
        model.vars.push_back(std::move(pv));
    } else {
        PosteriorVar mv, sv, bv;
        mv.name = "mu_beta";
        mv.shape = {static_cast<int64_t>(F), static_cast<int64_t>(T)};
        sv.name = "sigma_beta";
        sv.shape = {static_cast<int64_t>(F), static_cast<int64_t>(T)};
        bv.name = "beta";
        bv.shape = {static_cast<int64_t>(G), static_cast<int64_t>(F), static_cast<int64_t>(T)};
        Eigen::VectorXd m_buf, s_buf;
        double dummy = 0.0;
        for (int64_t c = 0; c < mc.chains; c++) {
            for (int64_t d = 0; d < mc.samples; d++) {
                const auto &q = nuts.chain_q[static_cast<size_t>(c)][static_cast<size_t>(d)];
                mu_blk.forward(q, m_buf, dummy);
                sig_blk.forward(q, s_buf, dummy);
                mv.draws.insert(mv.draws.end(), m_buf.data(), m_buf.data() + m_buf.size());
                sv.draws.insert(sv.draws.end(), s_buf.data(), s_buf.data() + s_buf.size());
                for (size_t g = 0; g < G; g++) {
                    for (size_t ft = 0; ft < F * T; ft++) {
                        double z = q[static_cast<Eigen::Index>(z_off + g * F * T + ft)];
                        bv.draws.push_back(m_buf[static_cast<Eigen::Index>(ft)] +
                                           s_buf[static_cast<Eigen::Index>(ft)] * z);
                    }
                }
            }
        }
        model.vars.push_back(std::move(mv));
        model.vars.push_back(std::move(sv));
        model.vars.push_back(std::move(bv));
    }
    if (lik == LikKind::StudentT) {
        PosteriorVar nv;
        nv.name = "obs_nu";
        nv.draws.reserve(static_cast<size_t>(mc.chains * mc.samples));
        for (int64_t c = 0; c < mc.chains; c++)
            for (int64_t d = 0; d < mc.samples; d++)
                nv.draws.push_back(safe_exp(nuts.chain_q[static_cast<size_t>(
                    c)][static_cast<size_t>(d)][static_cast<Eigen::Index>(nu_idx)]));
        model.vars.push_back(std::move(nv));
    }
    if (lik == LikKind::Normal || lik == LikKind::StudentT) {
        PosteriorVar sv;
        sv.name = "obs_sigma";
        sv.draws.reserve(static_cast<size_t>(mc.chains * mc.samples));
        for (int64_t c = 0; c < mc.chains; c++)
            for (int64_t d = 0; d < mc.samples; d++)
                sv.draws.push_back(safe_exp(nuts.chain_q[static_cast<size_t>(
                    c)][static_cast<size_t>(d)][static_cast<Eigen::Index>(sigma_idx)]));
        model.vars.push_back(std::move(sv));
    }

    EastType *pt = case_type(output_type, "pymc_hierarchical", fn);
    StructBuilder sb(pt, fn);
    sb.set("data", encode_pymc(model));
    sb.set("n_features", east_integer(static_cast<int64_t>(F)));
    sb.set("n_targets", east_integer(static_cast<int64_t>(T)));
    sb.set("n_groups", east_integer(static_cast<int64_t>(G)));
    return eval_ok(variant(output_type, "pymc_hierarchical", sb.build()));
}

EvalResult train_multi_layer(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "pymc_train_multi_layer";
    (void)num_args;
    EastValue *data_arr = args[0];
    EastValue *cfg = args[1];

    std::map<std::string, RowMatrix> data_map;
    for (size_t i = 0; i < length(data_arr, fn); i++) {
        EastValue *item = at(data_arr, i);
        std::string name(as_string(field(item, "name", fn), fn));
        Matrix m = matrix_floats(field(item, "data", fn), fn);
        data_map[name] = Eigen::Map<const RowMatrix>(
            m.data.data(), static_cast<Eigen::Index>(m.rows), static_cast<Eigen::Index>(m.cols));
    }

    struct LayerDef {
        std::string name, input, output, parameter;
        LikKind lik = LikKind::Normal;
    };
    EastValue *layers_arr = field(cfg, "layers", fn);
    std::vector<LayerDef> layers;
    layers.reserve(length(layers_arr, fn));
    for (size_t i = 0; i < length(layers_arr, fn); i++) {
        EastValue *lv = at(layers_arr, i);
        LayerDef ld;
        ld.name = std::string(as_string(field(lv, "name", fn), fn));
        ld.input = std::string(as_string(field(lv, "input", fn), fn));
        ld.output = std::string(as_string(field(lv, "output", fn), fn));
        ld.parameter = std::string(as_string(field(lv, "parameter", fn), fn));
        ld.lik = parse_likelihood(field(lv, "likelihood", fn), fn);
        if (!data_map.count(ld.input) || !data_map.count(ld.output))
            throw Error(msg(fn, "layer '" + ld.name + "' references missing data key"));
        const RowMatrix &Xl = data_map[ld.input];
        const RowMatrix &Yl = data_map[ld.output];
        if (Xl.rows() != Yl.rows()) {
            throw Error(msg(fn, "layer '" + ld.name + "' input and output row counts differ (" +
                                    std::to_string(Xl.rows()) + " vs " + std::to_string(Yl.rows()) +
                                    ")"));
        }
        if (Xl.rows() <= 0 || Xl.cols() <= 0 || Yl.cols() <= 0) {
            throw Error(msg(fn, "layer '" + ld.name + "' matrices must be non-empty"));
        }
        layers.push_back(std::move(ld));
    }
    if (layers.empty()) throw Error(msg(fn, "layers must be non-empty"));

    std::map<std::string, PriorSpec> named_priors;
    if (EastValue *pv = some_value(field(cfg, "priors", fn), fn)) {
        for (size_t i = 0; i < length(pv, fn); i++) {
            EastValue *it = at(pv, i);
            std::string nm(as_string(field(it, "name", fn), fn));
            EastValue *ps_val = field(it, "prior", fn);
            // Wrap as fake Option<PriorSpec> via direct parse
            PriorSpec ps;
            std::string tag = case_of(field(ps_val, "distribution", fn), fn);
            EastValue *params = field(ps_val, "params", fn);
            ps.mu = 0.0;
            ps.sigma = 1.0;
            if (EastValue *m = some_value(field(params, "mu", fn), fn)) {
                Matrix mm = matrix_floats(m, fn);
                if (!mm.data.empty()) ps.mu = mm.data[0];
            }
            if (EastValue *s = some_value(field(params, "sigma", fn), fn)) {
                Matrix sm = matrix_floats(s, fn);
                if (!sm.data.empty()) ps.sigma = sm.data[0];
            }
            if (EastValue *t = some_value(field(params, "tau", fn), fn)) ps.tau = as_float(t, fn);
            if (EastValue *lo = some_value(field(params, "lower", fn), fn))
                ps.lower = as_float(lo, fn);
            if (EastValue *hi = some_value(field(params, "upper", fn), fn))
                ps.upper = as_float(hi, fn);
            if (tag == "halfnormal")
                ps.kind = PriorKind::HalfNormal;
            else if (tag == "lognormal")
                ps.kind = PriorKind::LogNormal;
            else if (tag == "halfcauchy")
                ps.kind = PriorKind::HalfCauchy;
            else if (tag == "exponential")
                ps.kind = PriorKind::Exponential;
            else if (tag == "uniform")
                ps.kind = PriorKind::Uniform;
            else if (tag == "horseshoe")
                ps.kind = PriorKind::Horseshoe;
            else
                ps.kind = PriorKind::Normal;
            named_priors[nm] = ps;
        }
    }

    struct MaskSpec {
        size_t rows = 0;
        size_t cols = 0;
        std::vector<double> data;
    };
    std::map<std::string, MaskSpec> named_masks;
    if (EastValue *mv = some_value(field(cfg, "masks", fn), fn)) {
        for (size_t i = 0; i < length(mv, fn); i++) {
            EastValue *it = at(mv, i);
            std::string nm(as_string(field(it, "name", fn), fn));
            EastValue *bm = field(it, "mask", fn);
            if (!bm || bm->kind != EAST_VAL_MATRIX || !bm->data.matrix.elem_type ||
                unwrap(bm->data.matrix.elem_type)->kind != EAST_TYPE_BOOLEAN)
                throw Error(msg(fn, "expected Matrix<Boolean> for mask"));
            size_t total = bm->data.matrix.rows * bm->data.matrix.cols;
            const bool *bd = static_cast<const bool *>(bm->data.matrix.data);
            MaskSpec ms;
            ms.rows = bm->data.matrix.rows;
            ms.cols = bm->data.matrix.cols;
            ms.data.resize(total);
            for (size_t k = 0; k < total; k++)
                ms.data[k] = bd[k] ? 1.0 : 0.0;
            named_masks[nm] = std::move(ms);
        }
    }

    McmcConfig mc = parse_mcmc_config(cfg, fn);
    bool force_full = false;
    if (EastValue *v = some_value(field(cfg, "force_full_mcmc", fn), fn))
        force_full = as_boolean(v, fn);
    double fallback_alpha = 0.01;
    if (EastValue *v = some_value(field(cfg, "fallback_l1_alpha", fn), fn))
        fallback_alpha = as_float(v, fn);
    if (!std::isfinite(fallback_alpha) || fallback_alpha < 0.0)
        throw Error(msg(fn, "fallback_l1_alpha must be finite and >= 0"));

    size_t total_params = 0;
    for (const auto &ld : layers)
        total_params += static_cast<size_t>(data_map[ld.input].cols() * data_map[ld.output].cols());

    PortablePyMC model;
    model.model_type = MT_MULTI_LAYER;
    for (const auto &ld : layers)
        model.layers.push_back({ld.name, ld.parameter});

    if (total_params > 10000 && !force_full) {
        model.method = METH_L1;
        model.n_chains = 1;
        model.n_draws = 1;
        for (const auto &ld : layers) {
            RowMatrix B =
                fit_multitask_lasso(data_map[ld.input], data_map[ld.output], fallback_alpha);
            PosteriorVar pv;
            pv.name = ld.parameter;
            pv.shape = {static_cast<int64_t>(B.rows()), static_cast<int64_t>(B.cols())};
            pv.draws.assign(B.data(), B.data() + B.size());
            model.vars.push_back(std::move(pv));
        }
    } else {
        model.method = METH_MCMC;
        model.n_chains = static_cast<uint64_t>(mc.chains);
        model.n_draws = static_cast<uint64_t>(mc.samples);

        std::vector<ParamBlock> blocks;
        std::vector<size_t> sig_idx(layers.size(), 0), nu_idx(layers.size(), 0);
        size_t cur_off = 0;
        for (size_t l = 0; l < layers.size(); l++) {
            const auto &ld = layers[l];
            ParamBlock blk;
            blk.name = ld.parameter;
            blk.shape = {static_cast<int64_t>(data_map[ld.input].cols()),
                         static_cast<int64_t>(data_map[ld.output].cols())};
            if (auto it = named_priors.find(ld.parameter); it != named_priors.end())
                blk.prior = it->second;
            blk.q_offset = cur_off;
            blk.init_size();
            if (auto it = named_masks.find(ld.parameter); it != named_masks.end()) {
                const size_t exp_r = static_cast<size_t>(data_map[ld.input].cols());
                const size_t exp_c = static_cast<size_t>(data_map[ld.output].cols());
                if (it->second.rows != exp_r || it->second.cols != exp_c) {
                    throw Error(msg(fn, "mask for '" + ld.parameter + "' has shape (" +
                                            std::to_string(it->second.rows) + ", " +
                                            std::to_string(it->second.cols) + "), expected (" +
                                            std::to_string(exp_r) + ", " + std::to_string(exp_c) +
                                            ")"));
                }
                blk.has_mask = true;
                blk.mask = it->second.data;
            }
            cur_off += blk.q_size;
            blocks.push_back(std::move(blk));
            if (ld.lik == LikKind::StudentT) {
                nu_idx[l] = cur_off++;
                sig_idx[l] = cur_off++;
            } else if (ld.lik == LikKind::Normal) {
                sig_idx[l] = cur_off++;
            }
        }
        const Eigen::Index dim = static_cast<Eigen::Index>(cur_off);

        LogpGradFn logp_grad = [&](const Eigen::VectorXd &q, Eigen::VectorXd &gq) -> double {
            double logp = 0.0;
            gq.setZero(dim);
            for (size_t l = 0; l < layers.size(); l++) {
                const auto &ld = layers[l];
                const auto &blk = blocks[l];
                const RowMatrix &Xl = data_map[ld.input];
                const RowMatrix &Yl = data_map[ld.output];
                Eigen::VectorXd bvec;
                blk.forward(q, bvec, logp);
                Eigen::VectorXd b_eff = bvec;
                if (blk.has_mask) {
                    for (size_t k = 0; k < blk.elem_count; k++)
                        b_eff[static_cast<Eigen::Index>(k)] *= blk.mask[k];
                }
                Eigen::Map<const RowMatrix> B(b_eff.data(), Xl.cols(), Yl.cols());
                RowMatrix mu = Xl * B;
                RowMatrix g_mu;
                eval_likelihood(ld.lik, Yl, mu, q, sig_idx[l], nu_idx[l], logp, g_mu, gq);
                RowMatrix gB = Xl.transpose() * g_mu;
                Eigen::VectorXd gB_vec = Eigen::Map<const Eigen::VectorXd>(gB.data(), gB.size());
                if (blk.has_mask) {
                    for (size_t k = 0; k < blk.elem_count; k++)
                        gB_vec[static_cast<Eigen::Index>(k)] *= blk.mask[k];
                }
                blk.backward(q, bvec, gB_vec, gq);
            }
            return logp;
        };

        NutsResult nuts = run_nuts(logp_grad, dim, mc);
        model.n_divergences = static_cast<uint64_t>(nuts.n_divergences);

        for (size_t l = 0; l < layers.size(); l++) {
            const auto &blk = blocks[l];
            PosteriorVar pv;
            pv.name = blk.name;
            pv.shape = blk.shape;
            pv.draws.reserve(static_cast<size_t>(mc.chains * mc.samples) * blk.elem_count);
            Eigen::VectorXd x_buf;
            double dummy = 0.0;
            for (int64_t c = 0; c < mc.chains; c++) {
                for (int64_t d = 0; d < mc.samples; d++) {
                    blk.forward(nuts.chain_q[static_cast<size_t>(c)][static_cast<size_t>(d)], x_buf,
                                dummy);
                    if (blk.has_mask) {
                        for (size_t k = 0; k < blk.elem_count; k++)
                            x_buf[static_cast<Eigen::Index>(k)] *= blk.mask[k];
                    }
                    pv.draws.insert(pv.draws.end(), x_buf.data(), x_buf.data() + x_buf.size());
                }
            }
            model.vars.push_back(std::move(pv));
            const auto &ld = layers[l];
            if (ld.lik == LikKind::StudentT) {
                PosteriorVar nv;
                nv.name = ld.name + "_obs_nu";
                nv.draws.reserve(static_cast<size_t>(mc.chains * mc.samples));
                for (int64_t c = 0; c < mc.chains; c++)
                    for (int64_t d = 0; d < mc.samples; d++)
                        nv.draws.push_back(safe_exp(nuts.chain_q[static_cast<size_t>(
                            c)][static_cast<size_t>(d)][static_cast<Eigen::Index>(nu_idx[l])]));
                model.vars.push_back(std::move(nv));
            }
            if (ld.lik == LikKind::Normal || ld.lik == LikKind::StudentT) {
                PosteriorVar sv;
                sv.name = ld.name + "_obs_sigma";
                sv.draws.reserve(static_cast<size_t>(mc.chains * mc.samples));
                for (int64_t c = 0; c < mc.chains; c++)
                    for (int64_t d = 0; d < mc.samples; d++)
                        sv.draws.push_back(safe_exp(nuts.chain_q[static_cast<size_t>(
                            c)][static_cast<size_t>(d)][static_cast<Eigen::Index>(sig_idx[l])]));
                model.vars.push_back(std::move(sv));
            }
        }
    }

    EastType *pt = case_type(output_type, "pymc_multi_layer", fn);
    EastType *ln_t = field_type(pt, "layer_names", fn);
    EastType *pn_t = field_type(pt, "parameter_names", fn);
    ValuePtr ln_arr(array(ln_t, fn, layers.size()));
    ValuePtr pn_arr(array(pn_t, fn, layers.size()));
    for (const auto &ld : layers) {
        push(ln_arr.get(), string(ld.name));
        push(pn_arr.get(), string(ld.parameter));
    }

    StructBuilder sb(pt, fn);
    sb.set("data", encode_pymc(model));
    sb.set("layer_names", ln_arr.release());
    sb.set("parameter_names", pn_arr.release());
    return eval_ok(variant(output_type, "pymc_multi_layer", sb.build()));
}

/* ---- Inference & Diagnostics platform functions ----------------------- */

/* Returns per-draw predictions: preds[draw] is (n_obs x n_targets) RowMatrix. */
std::vector<RowMatrix> posterior_predictions(const PortablePyMC &m, const Matrix &Xm,
                                             const std::string *layer_name, size_t n_samples,
                                             const char *fn)
{
    RowMatrix X = Eigen::Map<const RowMatrix>(Xm.data.data(), static_cast<Eigen::Index>(Xm.rows),
                                              static_cast<Eigen::Index>(Xm.cols));
    const size_t total_draws = static_cast<size_t>(m.n_chains * m.n_draws);

    if (m.model_type == MT_REGRESSION) {
        const PosteriorVar *bv = m.find_var("beta");
        if (!bv) throw Error(msg(fn, "posterior missing 'beta'"));
        if (bv->shape.size() != 2) throw Error(msg(fn, "corrupted 'beta' shape"));
        const PosteriorVar *iv = m.include_intercept ? m.find_var("intercept") : nullptr;
        size_t F = static_cast<size_t>(bv->shape[0]);
        size_t T = static_cast<size_t>(bv->shape[1]);
        if (Xm.cols != F) {
            throw Error(msg(fn, "X has " + std::to_string(Xm.cols) + " features, expected " +
                                    std::to_string(F)));
        }
        if (iv) {
            size_t iv_elems = 1;
            for (int64_t d : iv->shape)
                iv_elems = checked_mul(iv_elems, static_cast<size_t>(d), fn);
            if (iv_elems != T) throw Error(msg(fn, "corrupted 'intercept' shape"));
        }
        std::vector<size_t> keep = thin_indices(total_draws, n_samples);
        std::vector<RowMatrix> out;
        out.reserve(keep.size());
        for (size_t d : keep) {
            Eigen::Map<const RowMatrix> B(bv->draws.data() + d * F * T,
                                          static_cast<Eigen::Index>(F),
                                          static_cast<Eigen::Index>(T));
            RowMatrix pred = X * B;
            if (iv) {
                for (size_t t = 0; t < T; t++)
                    pred.col(static_cast<Eigen::Index>(t)).array() += iv->draws[d * T + t];
            }
            out.push_back(std::move(pred));
        }
        return out;
    }

    if (m.model_type == MT_HIERARCHICAL) {
        const PosteriorVar *bv = m.find_var("beta");
        if (!bv) throw Error(msg(fn, "posterior missing 'beta'"));
        std::vector<size_t> keep = thin_indices(total_draws, n_samples);
        std::vector<RowMatrix> out;
        out.reserve(keep.size());
        if (m.pooling == POOL_FULL) {
            if (bv->shape.size() != 2) throw Error(msg(fn, "corrupted 'beta' shape"));
            size_t F = static_cast<size_t>(bv->shape[0]);
            size_t T = static_cast<size_t>(bv->shape[1]);
            if (Xm.cols != F) {
                throw Error(msg(fn, "X has " + std::to_string(Xm.cols) + " features, expected " +
                                        std::to_string(F)));
            }
            for (size_t d : keep) {
                Eigen::Map<const RowMatrix> B(bv->draws.data() + d * F * T,
                                              static_cast<Eigen::Index>(F),
                                              static_cast<Eigen::Index>(T));
                out.push_back(X * B);
            }
        } else {
            if (bv->shape.size() != 3) throw Error(msg(fn, "corrupted hierarchical 'beta' shape"));
            size_t G = static_cast<size_t>(bv->shape[0]);
            size_t F = static_cast<size_t>(bv->shape[1]);
            size_t T = static_cast<size_t>(bv->shape[2]);
            if (Xm.cols != F) {
                throw Error(msg(fn, "X has " + std::to_string(Xm.cols) + " features, expected " +
                                        std::to_string(F)));
            }
            for (size_t d : keep) {
                RowMatrix B =
                    RowMatrix::Zero(static_cast<Eigen::Index>(F), static_cast<Eigen::Index>(T));
                for (size_t g = 0; g < G; g++) {
                    Eigen::Map<const RowMatrix> Bg(bv->draws.data() + (d * G + g) * F * T,
                                                   static_cast<Eigen::Index>(F),
                                                   static_cast<Eigen::Index>(T));
                    B += Bg;
                }
                B /= static_cast<double>(G);
                out.push_back(X * B);
            }
        }
        return out;
    }

    if (m.model_type == MT_MULTI_LAYER) {
        std::string param_name;
        if (!layer_name) {
            if (m.layers.empty()) throw Error(msg(fn, "multi-layer model has no layers"));
            param_name = m.layers[0].parameter;
        } else {
            bool found = false;
            for (const auto &l : m.layers) {
                if (l.name == *layer_name) {
                    param_name = l.parameter;
                    found = true;
                    break;
                }
            }
            if (!found) throw Error(msg(fn, "layer '" + *layer_name + "' not found"));
        }
        const PosteriorVar *bv = m.find_var(param_name);
        if (!bv) throw Error(msg(fn, "parameter '" + param_name + "' not found"));
        if (bv->shape.size() != 2) throw Error(msg(fn, "corrupted layer parameter shape"));
        size_t F = static_cast<size_t>(bv->shape[0]);
        size_t T = static_cast<size_t>(bv->shape[1]);
        if (Xm.cols != F) {
            throw Error(msg(fn, "X has " + std::to_string(Xm.cols) + " features, expected " +
                                    std::to_string(F)));
        }
        if (m.method == METH_L1) {
            Eigen::Map<const RowMatrix> B(bv->draws.data(), static_cast<Eigen::Index>(F),
                                          static_cast<Eigen::Index>(T));
            return {X * B};
        }
        std::vector<size_t> keep = thin_indices(total_draws, n_samples);
        std::vector<RowMatrix> out;
        out.reserve(keep.size());
        for (size_t d : keep) {
            Eigen::Map<const RowMatrix> B(bv->draws.data() + d * F * T,
                                          static_cast<Eigen::Index>(F),
                                          static_cast<Eigen::Index>(T));
            out.push_back(X * B);
        }
        return out;
    }
    throw Error(msg(fn, "unknown PyMC model type"));
}

PortablePyMC read_model_blob(EastValue *v, const char *fn)
{
    const char *tag = case_of(v, fn);
    if (std::strcmp(tag, "pymc_regression") != 0 && std::strcmp(tag, "pymc_hierarchical") != 0 &&
        std::strcmp(tag, "pymc_multi_layer") != 0) {
        throw Error(msg(fn, std::string("unexpected PyMC model blob case '") + tag + "'"));
    }
    EastValue *p = payload(v);
    return decode_pymc(blob_bytes(field(p, "data", fn), fn), fn);
}

EvalResult pymc_predict_fn(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "pymc_predict";
    (void)num_args;
    (void)output_type;
    PortablePyMC m = read_model_blob(args[0], fn);
    Matrix Xm = matrix_floats(args[1], fn);
    EastValue *cfg = args[2];
    size_t n_samples = 100;
    if (EastValue *v = some_value(field(cfg, "n_samples", fn), fn))
        n_samples = static_cast<size_t>(std::max<int64_t>(1, as_integer(v, fn)));
    std::string layer_str;
    const std::string *layer_ptr = nullptr;
    if (EastValue *v = some_value(field(cfg, "layer", fn), fn)) {
        layer_str = std::string(as_string(v, fn));
        layer_ptr = &layer_str;
    }

    auto preds = posterior_predictions(m, Xm, layer_ptr, n_samples, fn);
    if (preds.empty()) throw Error(msg(fn, "posterior contains no draws"));
    RowMatrix mean = RowMatrix::Zero(preds[0].rows(), preds[0].cols());
    for (const auto &p : preds)
        mean += p;
    mean /= static_cast<double>(preds.size());
    std::vector<double> out(mean.data(), mean.data() + mean.size());
    return eval_ok(
        float_matrix(static_cast<size_t>(mean.rows()), static_cast<size_t>(mean.cols()), out));
}

EvalResult pymc_predict_distribution_fn(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "pymc_predict_distribution";
    (void)num_args;
    (void)output_type;
    PortablePyMC m = read_model_blob(args[0], fn);
    Matrix Xm = matrix_floats(args[1], fn);
    EastValue *cfg = args[2];
    size_t n_samples = 100;
    if (EastValue *v = some_value(field(cfg, "n_samples", fn), fn))
        n_samples = static_cast<size_t>(std::max<int64_t>(1, as_integer(v, fn)));
    std::string layer_str;
    const std::string *layer_ptr = nullptr;
    if (EastValue *v = some_value(field(cfg, "layer", fn), fn)) {
        layer_str = std::string(as_string(v, fn));
        layer_ptr = &layer_str;
    }

    auto preds = posterior_predictions(m, Xm, layer_ptr, n_samples, fn);
    if (preds.empty()) throw Error(msg(fn, "posterior contains no draws"));
    size_t rows = preds.size();
    size_t cols = static_cast<size_t>(preds[0].size());
    std::vector<double> out(checked_mul(rows, cols, fn));
    for (size_t i = 0; i < rows; i++)
        std::memcpy(out.data() + i * cols, preds[i].data(), cols * sizeof(double));
    return eval_ok(float_matrix(rows, cols, out));
}

EvalResult pymc_posterior_summary_fn(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "pymc_posterior_summary";
    (void)num_args;
    PortablePyMC m = read_model_blob(args[0], fn);
    EastType *sum_t = element_type(output_type, fn);
    EastType *est_arr_t = field_type(sum_t, "estimates", fn);
    EastType *est_t = element_type(est_arr_t, fn);

    ValuePtr out(array(output_type, fn, m.vars.size()));

    for (const auto &v : m.vars) {
        size_t n_rows = 1, n_cols = 1;
        if (v.shape.size() == 1) {
            n_rows = static_cast<size_t>(v.shape[0]);
        } else if (v.shape.size() >= 2) {
            n_rows = static_cast<size_t>(v.shape[0]);
            n_cols = static_cast<size_t>(v.shape[1]);
        }
        size_t elem_total = 1;
        for (int64_t d : v.shape)
            elem_total = checked_mul(elem_total, static_cast<size_t>(d), fn);
        size_t rc_prod = checked_mul(n_rows, n_cols, fn);
        if (rc_prod == 0) throw Error(msg(fn, "corrupted parameter shape"));
        size_t trail = elem_total / rc_prod;

        ValuePtr ests(array(est_arr_t, fn, rc_prod));
        for (size_t r = 0; r < n_rows; r++) {
            for (size_t c = 0; c < n_cols; c++) {
                if (m.method == METH_L1) {
                    double val = v.draws[(r * n_cols + c) * trail];
                    StructBuilder esb(est_t, fn);
                    esb.set("index_row", east_integer(static_cast<int64_t>(r)));
                    esb.set("index_col", east_integer(static_cast<int64_t>(c)));
                    esb.set("mean", east_float(val));
                    esb.set("median", east_float(val));
                    esb.set("sd", east_float(0.0));
                    esb.set("ci_lower", east_float(val));
                    esb.set("ci_upper", east_float(val));
                    esb.set("rhat", east_float(1.0));
                    esb.set("ess", east_float(0.0));
                    push(ests.get(), esb.build());
                    continue;
                }

                std::vector<double> flat_rc;
                flat_rc.reserve(static_cast<size_t>(m.n_chains * m.n_draws) * trail);
                double worst_rhat = std::numeric_limits<double>::quiet_NaN();
                double min_ess = std::numeric_limits<double>::quiet_NaN();

                for (size_t tr = 0; tr < trail; tr++) {
                    size_t flat_idx = (r * n_cols + c) * trail + tr;
                    std::vector<std::vector<double> > ch(
                        static_cast<size_t>(m.n_chains),
                        std::vector<double>(static_cast<size_t>(m.n_draws)));
                    for (size_t ci = 0; ci < static_cast<size_t>(m.n_chains); ci++) {
                        for (size_t di = 0; di < static_cast<size_t>(m.n_draws); di++) {
                            double val =
                                v.draws[(ci * static_cast<size_t>(m.n_draws) + di) * elem_total +
                                        flat_idx];
                            ch[ci][di] = val;
                            flat_rc.push_back(val);
                        }
                    }
                    auto [rh, es] = compute_rhat_ess(ch);
                    if (!std::isnan(rh))
                        worst_rhat = std::isnan(worst_rhat) ? rh : std::max(worst_rhat, rh);
                    if (!std::isnan(es)) min_ess = std::isnan(min_ess) ? es : std::min(min_ess, es);
                }

                double mean = std::accumulate(flat_rc.begin(), flat_rc.end(), 0.0) /
                              static_cast<double>(flat_rc.size());
                double var = 0.0;
                for (double x : flat_rc)
                    var += (x - mean) * (x - mean);
                double sd = std::sqrt(var / static_cast<double>(flat_rc.size()));
                std::sort(flat_rc.begin(), flat_rc.end(), nan_safe_less);

                StructBuilder esb(est_t, fn);
                esb.set("index_row", east_integer(static_cast<int64_t>(r)));
                esb.set("index_col", east_integer(static_cast<int64_t>(c)));
                esb.set("mean", east_float(mean));
                esb.set("median", east_float(percentile_sorted(flat_rc, 50.0)));
                esb.set("sd", east_float(sd));
                esb.set("ci_lower", east_float(percentile_sorted(flat_rc, 2.5)));
                esb.set("ci_upper", east_float(percentile_sorted(flat_rc, 97.5)));
                esb.set("rhat", east_float(worst_rhat));
                esb.set("ess", east_float(min_ess));
                push(ests.get(), esb.build());
            }
        }
        StructBuilder ssb(sum_t, fn);
        ssb.set("parameter", string(v.name));
        ssb.set("shape_rows", east_integer(static_cast<int64_t>(n_rows)));
        ssb.set("shape_cols", east_integer(static_cast<int64_t>(n_cols)));
        ssb.set("estimates", ests.release());
        push(out.get(), ssb.build());
    }
    return eval_ok(out.release());
}

EvalResult pymc_posterior_samples_fn(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "pymc_posterior_samples";
    (void)num_args;
    (void)output_type;
    PortablePyMC m = read_model_blob(args[0], fn);
    std::string param_name(as_string(args[1], fn));
    size_t n_samples = static_cast<size_t>(std::max<int64_t>(1, as_integer(args[2], fn)));

    const PosteriorVar *v = m.find_var(param_name);
    if (!v) throw Error(msg(fn, "parameter '" + param_name + "' not found in posterior"));

    size_t elem_total = 1;
    for (int64_t d : v->shape)
        elem_total = checked_mul(elem_total, static_cast<size_t>(d), fn);

    if (m.method == METH_L1) {
        std::vector<double> out(checked_mul(n_samples, elem_total, fn));
        for (size_t r = 0; r < n_samples; r++)
            std::memcpy(out.data() + r * elem_total, v->draws.data(), elem_total * sizeof(double));
        return eval_ok(float_matrix(n_samples, elem_total, out));
    }

    size_t total_draws = static_cast<size_t>(m.n_chains * m.n_draws);
    std::vector<size_t> keep = thin_indices(total_draws, n_samples);
    std::vector<double> out(checked_mul(keep.size(), elem_total, fn));
    for (size_t i = 0; i < keep.size(); i++)
        std::memcpy(out.data() + i * elem_total, v->draws.data() + keep[i] * elem_total,
                    elem_total * sizeof(double));
    return eval_ok(float_matrix(keep.size(), elem_total, out));
}

EvalResult pymc_diagnostics_fn(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "pymc_diagnostics";
    (void)num_args;
    PortablePyMC m = read_model_blob(args[0], fn);
    EastType *params_arr_t = field_type(output_type, "parameters", fn);
    EastType *param_t = element_type(params_arr_t, fn);
    EastType *warn_t = field_type(output_type, "warnings", fn);

    if (m.method == METH_L1) {
        ValuePtr warns(array(warn_t, fn, 1));
        push(warns.get(), string("L1 fallback used - no MCMC diagnostics available"));
        StructBuilder sb(output_type, fn);
        sb.set("converged", east_boolean(true));
        sb.set("n_divergences", east_integer(0));
        sb.set("parameters", array(params_arr_t, fn, 0));
        sb.set("warnings", warns.release());
        return eval_ok(sb.build());
    }

    ValuePtr params_arr(array(params_arr_t, fn, m.vars.size()));
    ValuePtr warns(array(warn_t, fn, 4));
    bool all_converged = true;
    if (m.n_chains < 2)
        push(warns.get(),
             string("R-hat is undefined with a single chain; sample at least 2 chains"));

    for (const auto &v : m.vars) {
        size_t elem_total = 1;
        for (int64_t d : v.shape)
            elem_total = checked_mul(elem_total, static_cast<size_t>(d), fn);
        double rhat_max = std::numeric_limits<double>::quiet_NaN();
        double ess_min = std::numeric_limits<double>::quiet_NaN();
        for (size_t e = 0; e < elem_total; e++) {
            std::vector<std::vector<double> > ch(
                static_cast<size_t>(m.n_chains),
                std::vector<double>(static_cast<size_t>(m.n_draws)));
            for (size_t ci = 0; ci < static_cast<size_t>(m.n_chains); ci++)
                for (size_t di = 0; di < static_cast<size_t>(m.n_draws); di++)
                    ch[ci][di] =
                        v.draws[(ci * static_cast<size_t>(m.n_draws) + di) * elem_total + e];
            auto [rh, es] = compute_rhat_ess(ch);
            if (!std::isnan(rh)) rhat_max = std::isnan(rhat_max) ? rh : std::max(rhat_max, rh);
            if (!std::isnan(es)) ess_min = std::isnan(ess_min) ? es : std::min(ess_min, es);
        }
        if (!std::isnan(rhat_max) && rhat_max > 1.1) {
            all_converged = false;
            char buf[64];
            std::snprintf(buf, sizeof(buf), "%.3f", rhat_max);
            push(warns.get(), string("Parameter '" + v.name + "' has rhat=" + buf + " > 1.1"));
        }
        StructBuilder psb(param_t, fn);
        psb.set("parameter", string(v.name));
        psb.set("rhat_max", east_float(rhat_max));
        psb.set("ess_min", east_float(ess_min));
        psb.set("n_divergent", east_integer(static_cast<int64_t>(m.n_divergences)));
        push(params_arr.get(), psb.build());
    }

    if (m.n_divergences > 0)
        push(warns.get(),
             string(std::to_string(m.n_divergences) + " divergent transitions detected"));

    StructBuilder sb(output_type, fn);
    sb.set("converged", east_boolean(all_converged && m.n_divergences == 0));
    sb.set("n_divergences", east_integer(static_cast<int64_t>(m.n_divergences)));
    sb.set("parameters", params_arr.release());
    sb.set("warnings", warns.release());
    return eval_ok(sb.build());
}

EvalResult pymc_ppc_fn(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "pymc_posterior_predictive_check";
    (void)num_args;
    PortablePyMC m = read_model_blob(args[0], fn);
    Matrix Xm = matrix_floats(args[1], fn);
    Matrix Ym = matrix_floats(args[2], fn);
    if (Xm.rows != Ym.rows) {
        throw Error(msg(fn, "X and Y_observed have different sample counts (" +
                                std::to_string(Xm.rows) + " vs " + std::to_string(Ym.rows) + ")"));
    }

    auto preds = posterior_predictions(m, Xm, nullptr, 100, fn);
    if (preds.empty()) throw Error(msg(fn, "posterior contains no draws"));
    const size_t n_draws = preds.size();
    const size_t n_obs = Ym.rows;
    const size_t n_targets = Ym.cols;
    if (n_targets != static_cast<size_t>(preds[0].cols())) {
        throw Error(msg(fn, "Y_observed has " + std::to_string(n_targets) + " targets, expected " +
                                std::to_string(preds[0].cols())));
    }
    if (n_obs == 0) throw Error(msg(fn, "X and Y_observed must be non-empty"));

    EastType *elem_t = element_type(output_type, fn);
    ValuePtr out(array(output_type, fn, n_targets));

    for (size_t t = 0; t < n_targets; t++) {
        std::vector<double> yt(n_obs), yp_mean(n_obs, 0.0);
        for (size_t i = 0; i < n_obs; i++) {
            yt[i] = Ym.data[i * n_targets + t];
            double s = 0.0;
            for (size_t d = 0; d < n_draws; d++)
                s += preds[d](static_cast<Eigen::Index>(i), static_cast<Eigen::Index>(t));
            yp_mean[i] = s / static_cast<double>(n_draws);
        }

        double mae = 0.0;
        for (size_t i = 0; i < n_obs; i++)
            mae += std::abs(yt[i] - yp_mean[i]);
        mae /= static_cast<double>(std::max<size_t>(1, n_obs));

        // Correlation
        double mt = std::accumulate(yt.begin(), yt.end(), 0.0) / static_cast<double>(n_obs);
        double mp =
            std::accumulate(yp_mean.begin(), yp_mean.end(), 0.0) / static_cast<double>(n_obs);
        double num = 0.0, vt = 0.0, vp = 0.0;
        for (size_t i = 0; i < n_obs; i++) {
            double dt = yt[i] - mt, dp = yp_mean[i] - mp;
            num += dt * dp;
            vt += dt * dt;
            vp += dp * dp;
        }
        double corr = (std::sqrt(vt / static_cast<double>(n_obs)) > 1e-10 &&
                       std::sqrt(vp / static_cast<double>(n_obs)) > 1e-10)
                          ? (num / std::sqrt(vt * vp))
                          : 0.0;
        if (std::isnan(corr)) corr = 0.0;

        double coverage = 0.0;
        if (n_draws > 1 && n_obs > 0) {
            size_t covered = 0;
            std::vector<double> col(n_draws);
            for (size_t i = 0; i < n_obs; i++) {
                for (size_t d = 0; d < n_draws; d++)
                    col[d] = preds[d](static_cast<Eigen::Index>(i), static_cast<Eigen::Index>(t));
                std::sort(col.begin(), col.end(), nan_safe_less);
                double lo = percentile_sorted(col, 2.5);
                double hi = percentile_sorted(col, 97.5);
                if (yt[i] >= lo && yt[i] <= hi) covered++;
            }
            coverage = static_cast<double>(covered) / static_cast<double>(n_obs);
        }

        StructBuilder sb(elem_t, fn);
        sb.set("name", string("target_" + std::to_string(t)));
        sb.set("mae", east_float(mae));
        sb.set("correlation", east_float(corr));
        sb.set("coverage_95", east_float(coverage));
        push(out.get(), sb.build());
    }
    return eval_ok(out.release());
}

} // namespace

namespace east_ds
{

void register_pymc(PlatformRegistry *reg)
{
    platform_registry_add(reg, "pymc_train_regression", platform_call<train_regression>, false);
    platform_registry_add(reg, "pymc_train_hierarchical", platform_call<train_hierarchical>, false);
    platform_registry_add(reg, "pymc_train_multi_layer", platform_call<train_multi_layer>, false);
    platform_registry_add(reg, "pymc_predict", platform_call<pymc_predict_fn>, false);
    platform_registry_add(reg, "pymc_predict_distribution",
                          platform_call<pymc_predict_distribution_fn>, false);
    platform_registry_add(reg, "pymc_posterior_summary", platform_call<pymc_posterior_summary_fn>,
                          false);
    platform_registry_add(reg, "pymc_posterior_samples", platform_call<pymc_posterior_samples_fn>,
                          false);
    platform_registry_add(reg, "pymc_diagnostics", platform_call<pymc_diagnostics_fn>, false);
    platform_registry_add(reg, "pymc_posterior_predictive_check", platform_call<pymc_ppc_fn>,
                          false);
}

} // namespace east_ds
