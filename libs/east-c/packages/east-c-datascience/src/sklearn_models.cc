/*
 * The scikit-learn models family (part 2 — 9 functions):
 *   - Gaussian Mixture Model (E3GMM001, Eigen 3.4.0 k-means++ + EM for
 *     full/tied/diag/spherical covariances): sklearn_gmm_fit, sklearn_gmm_predict,
 *     sklearn_gmm_predict_proba, sklearn_gmm_score_samples, sklearn_gmm_sample,
 *     sklearn_gmm_bic, sklearn_gmm_aic
 *   - RegressorChain (E3CHN001, composing XGBoost / LightGBM / GP):
 *     sklearn_regressor_chain_train, sklearn_regressor_chain_predict
 */
#include "blob_codec.h"
#include "internal_models.h"
#include "value_util.h"

#include <Eigen/Cholesky>
#include <Eigen/Dense>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>
#include <numeric>
#include <random>
#include <string>
#include <vector>

namespace
{

using namespace east_ds;

constexpr char GMM_MAGIC[8] = {'E', '3', 'G', 'M', 'M', '0', '0', '1'};
constexpr char CHAIN_MAGIC[8] = {'E', '3', 'C', 'H', 'N', '0', '0', '1'};
constexpr double kLog2Pi = 1.83787706640934548356;

enum class CovType : uint8_t { Full = 0, Tied = 1, Diag = 2, Spherical = 3 };
enum class ChainBase : uint8_t { Xgboost = 0, Lightgbm = 1, Gp = 2 };

using RowMatrix = Eigen::Matrix<double, Eigen::Dynamic, Eigen::Dynamic, Eigen::RowMajor>;

CovType cov_from_name(const std::string &s)
{
    if (s == "tied") return CovType::Tied;
    if (s == "diag") return CovType::Diag;
    if (s == "spherical") return CovType::Spherical;
    return CovType::Full;
}

struct GmmModel {
    CovType cov_type = CovType::Full;
    size_t K = 1;
    size_t D = 1;
    bool converged = false;
    uint64_t n_iter = 0;
    double lower_bound = -std::numeric_limits<double>::infinity();
    Eigen::VectorXd weights; // (K)
    RowMatrix means;         // (K, D)
    // Flat storage matching sklearn shapes:
    //   full: K*D*D, tied: D*D, diag: K*D, spherical: K
    std::vector<double> covariances;
    std::vector<double> precisions_cholesky;
};

/* Computes upper-triangular U = L^{-T} where cov = L L^T (matching sklearn). */
bool compute_prec_chol_matrix(const Eigen::MatrixXd &cov, Eigen::MatrixXd &U_out)
{
    Eigen::LLT<Eigen::MatrixXd> llt(cov);
    if (llt.info() != Eigen::Success) return false;
    Eigen::MatrixXd L = llt.matrixL();
    Eigen::MatrixXd L_inv =
        L.triangularView<Eigen::Lower>().solve(Eigen::MatrixXd::Identity(cov.rows(), cov.cols()));
    U_out = L_inv.transpose();
    return true;
}

Eigen::MatrixXd gmm_weighted_log_prob(const GmmModel &g, const RowMatrix &X)
{
    const Eigen::Index N = X.rows();
    const Eigen::Index K = static_cast<Eigen::Index>(g.K);
    const Eigen::Index D = static_cast<Eigen::Index>(g.D);
    Eigen::MatrixXd wlp(N, K);

    if (g.cov_type == CovType::Full) {
        for (Eigen::Index k = 0; k < K; k++) {
            Eigen::Map<const RowMatrix> U(g.precisions_cholesky.data() + k * D * D, D, D);
            double log_det = 0.0;
            for (Eigen::Index d = 0; d < D; d++)
                log_det += std::log(std::max(1e-300, U(d, d)));
            Eigen::MatrixXd diff = X.rowwise() - g.means.row(k);
            Eigen::MatrixXd y = diff * U;
            wlp.col(k) =
                -0.5 * (static_cast<double>(D) * kLog2Pi + y.rowwise().squaredNorm().array()) +
                log_det + std::log(std::max(1e-300, g.weights[k]));
        }
    } else if (g.cov_type == CovType::Tied) {
        Eigen::Map<const RowMatrix> U(g.precisions_cholesky.data(), D, D);
        double log_det = 0.0;
        for (Eigen::Index d = 0; d < D; d++)
            log_det += std::log(std::max(1e-300, U(d, d)));
        for (Eigen::Index k = 0; k < K; k++) {
            Eigen::MatrixXd diff = X.rowwise() - g.means.row(k);
            Eigen::MatrixXd y = diff * U;
            wlp.col(k) =
                -0.5 * (static_cast<double>(D) * kLog2Pi + y.rowwise().squaredNorm().array()) +
                log_det + std::log(std::max(1e-300, g.weights[k]));
        }
    } else if (g.cov_type == CovType::Diag) {
        Eigen::Map<const RowMatrix> pc(g.precisions_cholesky.data(), K, D);
        for (Eigen::Index k = 0; k < K; k++) {
            double log_det = 0.0;
            for (Eigen::Index d = 0; d < D; d++)
                log_det += std::log(std::max(1e-300, pc(k, d)));
            Eigen::MatrixXd diff =
                (X.rowwise() - g.means.row(k)).array().rowwise() * pc.row(k).array();
            wlp.col(k) =
                -0.5 * (static_cast<double>(D) * kLog2Pi + diff.rowwise().squaredNorm().array()) +
                log_det + std::log(std::max(1e-300, g.weights[k]));
        }
    } else {
        for (Eigen::Index k = 0; k < K; k++) {
            double pc = g.precisions_cholesky[static_cast<size_t>(k)];
            double log_det = static_cast<double>(D) * std::log(std::max(1e-300, pc));
            Eigen::MatrixXd diff = X.rowwise() - g.means.row(k);
            wlp.col(k) = -0.5 * (static_cast<double>(D) * kLog2Pi +
                                 diff.rowwise().squaredNorm().array() * (pc * pc)) +
                         log_det + std::log(std::max(1e-300, g.weights[k]));
        }
    }
    return wlp;
}

Eigen::VectorXd logsumexp_rows(const Eigen::MatrixXd &M)
{
    Eigen::VectorXd mx = M.rowwise().maxCoeff();
    Eigen::VectorXd s = (M.colwise() - mx).array().exp().rowwise().sum();
    return mx.array() + s.array().log();
}

/* K-means++ initialization for GMM responsibilities. */
Eigen::MatrixXd init_responsibilities_kmeans(const RowMatrix &X, size_t K, std::mt19937_64 &rng)
{
    const Eigen::Index N = X.rows();
    const Eigen::Index D = X.cols();
    RowMatrix centers(static_cast<Eigen::Index>(K), D);

    std::uniform_int_distribution<Eigen::Index> uid(0, N - 1);
    centers.row(0) = X.row(uid(rng));

    Eigen::VectorXd min_d2 = (X.rowwise() - centers.row(0)).rowwise().squaredNorm();
    for (size_t k = 1; k < K; k++) {
        double total = min_d2.sum();
        Eigen::Index chosen = uid(rng);
        if (total > 0.0) {
            std::uniform_real_distribution<double> u(0.0, total);
            double r = u(rng);
            double acc = 0.0;
            for (Eigen::Index i = 0; i < N; i++) {
                acc += min_d2[i];
                if (acc >= r) {
                    chosen = i;
                    break;
                }
            }
        }
        centers.row(static_cast<Eigen::Index>(k)) = X.row(chosen);
        Eigen::VectorXd d2 =
            (X.rowwise() - centers.row(static_cast<Eigen::Index>(k))).rowwise().squaredNorm();
        min_d2 = min_d2.cwiseMin(d2);
    }

    // 10 Lloyd steps to settle centroids cleanly
    std::vector<Eigen::Index> assign(static_cast<size_t>(N), 0);
    for (int it = 0; it < 10; it++) {
        bool changed = false;
        for (Eigen::Index i = 0; i < N; i++) {
            Eigen::Index best_k = 0;
            double best_d = (X.row(i) - centers.row(0)).squaredNorm();
            for (Eigen::Index k = 1; k < static_cast<Eigen::Index>(K); k++) {
                double d = (X.row(i) - centers.row(k)).squaredNorm();
                if (d < best_d) {
                    best_d = d;
                    best_k = k;
                }
            }
            if (assign[static_cast<size_t>(i)] != best_k) {
                assign[static_cast<size_t>(i)] = best_k;
                changed = true;
            }
        }
        if (!changed) break;
        RowMatrix sum = RowMatrix::Zero(static_cast<Eigen::Index>(K), D);
        std::vector<size_t> cnt(K, 0);
        for (Eigen::Index i = 0; i < N; i++) {
            size_t k = static_cast<size_t>(assign[static_cast<size_t>(i)]);
            sum.row(static_cast<Eigen::Index>(k)) += X.row(i);
            cnt[k]++;
        }
        for (size_t k = 0; k < K; k++) {
            if (cnt[k] > 0)
                centers.row(static_cast<Eigen::Index>(k)) =
                    sum.row(static_cast<Eigen::Index>(k)) / static_cast<double>(cnt[k]);
        }
    }

    Eigen::MatrixXd resp = Eigen::MatrixXd::Zero(N, static_cast<Eigen::Index>(K));
    for (Eigen::Index i = 0; i < N; i++)
        resp(i, assign[static_cast<size_t>(i)]) = 1.0;
    return resp;
}

bool m_step(const RowMatrix &X, const Eigen::MatrixXd &resp, double reg_covar, GmmModel &g)
{
    const Eigen::Index D = X.cols();
    const Eigen::Index K = static_cast<Eigen::Index>(g.K);

    Eigen::VectorXd nk =
        resp.colwise().sum().transpose().array() + 10.0 * std::numeric_limits<double>::epsilon();
    g.weights = nk / nk.sum();
    g.means = (resp.transpose() * X).array().colwise() / nk.array();

    if (g.cov_type == CovType::Full) {
        g.covariances.resize(static_cast<size_t>(K * D * D));
        g.precisions_cholesky.resize(static_cast<size_t>(K * D * D));
        for (Eigen::Index k = 0; k < K; k++) {
            Eigen::MatrixXd diff = X.rowwise() - g.means.row(k);
            Eigen::MatrixXd wdiff = diff.array().colwise() * resp.col(k).array();
            Eigen::MatrixXd cov = (wdiff.transpose() * diff) / nk[k];
            cov.diagonal().array() += reg_covar;
            Eigen::MatrixXd U;
            if (!compute_prec_chol_matrix(cov, U)) return false;
            RowMatrix cov_r = cov;
            RowMatrix U_r = U;
            std::memcpy(g.covariances.data() + k * D * D, cov_r.data(),
                        static_cast<size_t>(D * D) * sizeof(double));
            std::memcpy(g.precisions_cholesky.data() + k * D * D, U_r.data(),
                        static_cast<size_t>(D * D) * sizeof(double));
        }
    } else if (g.cov_type == CovType::Tied) {
        Eigen::MatrixXd cov = Eigen::MatrixXd::Zero(D, D);
        for (Eigen::Index k = 0; k < K; k++) {
            Eigen::MatrixXd diff = X.rowwise() - g.means.row(k);
            Eigen::MatrixXd wdiff = diff.array().colwise() * resp.col(k).array();
            cov += wdiff.transpose() * diff;
        }
        cov /= nk.sum();
        cov.diagonal().array() += reg_covar;
        Eigen::MatrixXd U;
        if (!compute_prec_chol_matrix(cov, U)) return false;
        RowMatrix cov_r = cov;
        RowMatrix U_r = U;
        g.covariances.assign(cov_r.data(), cov_r.data() + D * D);
        g.precisions_cholesky.assign(U_r.data(), U_r.data() + D * D);
    } else if (g.cov_type == CovType::Diag) {
        g.covariances.resize(static_cast<size_t>(K * D));
        g.precisions_cholesky.resize(static_cast<size_t>(K * D));
        for (Eigen::Index k = 0; k < K; k++) {
            Eigen::MatrixXd diff = X.rowwise() - g.means.row(k);
            Eigen::VectorXd var =
                ((diff.array().square().colwise() * resp.col(k).array()).colwise().sum() / nk[k])
                    .transpose()
                    .array() +
                reg_covar;
            for (Eigen::Index d = 0; d < D; d++) {
                double v = std::max(reg_covar, var[d]);
                g.covariances[static_cast<size_t>(k * D + d)] = v;
                g.precisions_cholesky[static_cast<size_t>(k * D + d)] = 1.0 / std::sqrt(v);
            }
        }
    } else {
        g.covariances.resize(static_cast<size_t>(K));
        g.precisions_cholesky.resize(static_cast<size_t>(K));
        for (Eigen::Index k = 0; k < K; k++) {
            Eigen::MatrixXd diff = X.rowwise() - g.means.row(k);
            double var = (diff.rowwise().squaredNorm().array() * resp.col(k).array()).sum() /
                             (nk[k] * static_cast<double>(D)) +
                         reg_covar;
            var = std::max(reg_covar, var);
            g.covariances[static_cast<size_t>(k)] = var;
            g.precisions_cholesky[static_cast<size_t>(k)] = 1.0 / std::sqrt(var);
        }
    }
    return true;
}

GmmModel decode_gmm(std::string_view raw, const char *fn)
{
    BlobReader r(raw, GMM_MAGIC, fn);
    uint8_t cid = r.u8();
    if (cid > static_cast<uint8_t>(CovType::Spherical))
        throw Error(msg(fn, "unknown GMM covariance type id"));
    GmmModel g;
    g.cov_type = static_cast<CovType>(cid);
    uint64_t k_u64 = r.u64();
    uint64_t d_u64 = r.u64();
    constexpr uint64_t kMaxIdx = static_cast<uint64_t>(std::numeric_limits<Eigen::Index>::max());
    if (k_u64 == 0 || d_u64 == 0 || k_u64 > kMaxIdx || d_u64 > kMaxIdx)
        throw Error(msg(fn, "corrupted GMM model blob dimensions"));
    g.K = static_cast<size_t>(k_u64);
    g.D = static_cast<size_t>(d_u64);
    g.converged = r.u8() != 0;
    g.n_iter = r.u64();
    g.lower_bound = r.f64();
    auto w = r.f64_vec();
    auto m = r.f64_vec();
    g.covariances = r.f64_vec();
    g.precisions_cholesky = r.f64_vec();
    r.finish();

    const size_t kd = checked_mul(g.K, g.D, fn);
    size_t expected_cov = 0;
    if (g.cov_type == CovType::Full) {
        expected_cov = checked_mul(kd, g.D, fn);
    } else if (g.cov_type == CovType::Tied) {
        expected_cov = checked_mul(g.D, g.D, fn);
    } else if (g.cov_type == CovType::Diag) {
        expected_cov = kd;
    } else {
        expected_cov = g.K;
    }
    if (w.size() != g.K || m.size() != kd || g.covariances.size() != expected_cov ||
        g.precisions_cholesky.size() != expected_cov) {
        throw Error(msg(fn, "corrupted GMM model blob dimensions"));
    }

    g.weights = Eigen::Map<const Eigen::VectorXd>(w.data(), static_cast<Eigen::Index>(g.K));
    g.means = Eigen::Map<const RowMatrix>(m.data(), static_cast<Eigen::Index>(g.K),
                                          static_cast<Eigen::Index>(g.D));
    return g;
}

size_t gmm_n_parameters(const GmmModel &g)
{
    size_t cov_params = 0;
    if (g.cov_type == CovType::Full)
        cov_params = g.K * g.D * (g.D + 1) / 2;
    else if (g.cov_type == CovType::Tied)
        cov_params = g.D * (g.D + 1) / 2;
    else if (g.cov_type == CovType::Diag)
        cov_params = g.K * g.D;
    else
        cov_params = g.K;
    return cov_params + g.K * g.D + (g.K - 1);
}

EastValue *expect_case_local(EastValue *v, const char *tag, const char *fn)
{
    const char *got = case_of(v, fn);
    if (std::strcmp(got, tag) != 0)
        throw Error(msg(fn, std::string("Expected ") + tag + ", got " + got));
    return payload(v);
}

/* ---- GMM platform functions ------------------------------------------- */

EvalResult gmm_fit(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_gmm_fit";
    (void)num_args;
    Matrix Xm = matrix_floats(args[0], fn);
    EastValue *cfg = args[1];

    int64_t n_components = 1;
    if (EastValue *v = some_value(field(cfg, "n_components", fn), fn))
        n_components = as_integer(v, fn);
    std::string cov_str = "full";
    if (EastValue *v = some_value(field(cfg, "covariance_type", fn), fn)) cov_str = case_of(v, fn);
    int64_t max_iter = 100;
    if (EastValue *v = some_value(field(cfg, "max_iter", fn), fn)) max_iter = as_integer(v, fn);
    int64_t n_init = 1;
    if (EastValue *v = some_value(field(cfg, "n_init", fn), fn)) n_init = as_integer(v, fn);
    double tol = 1e-3;
    if (EastValue *v = some_value(field(cfg, "tol", fn), fn)) tol = as_float(v, fn);
    double reg_covar = 1e-6;
    if (EastValue *v = some_value(field(cfg, "reg_covar", fn), fn)) reg_covar = as_float(v, fn);
    bool has_seed = false;
    uint64_t seed = 0;
    if (EastValue *v = some_value(field(cfg, "random_state", fn), fn)) {
        has_seed = true;
        seed = static_cast<uint64_t>(as_integer(v, fn));
    }

    if (Xm.cols == 0) {
        throw Error(msg(fn, "Fitting failed - X must have at least 1 feature"));
    }
    if (!std::isfinite(reg_covar) || reg_covar < 0.0) {
        throw Error(msg(fn, "Fitting failed - reg_covar must be finite and non-negative"));
    }
    for (double v : Xm.data) {
        if (!std::isfinite(v))
            throw Error(msg(fn, "Fitting failed - X contains non-finite values"));
    }
    if (n_components < 1 || static_cast<size_t>(n_components) > Xm.rows) {
        throw Error(msg(fn, "Fitting failed - n_components must be in [1, n_samples]"));
    }

    RowMatrix X = Eigen::Map<const RowMatrix>(Xm.data.data(), static_cast<Eigen::Index>(Xm.rows),
                                              static_cast<Eigen::Index>(Xm.cols));
    std::mt19937_64 rng(has_seed ? seed : 42u);
    CovType ct = cov_from_name(cov_str);

    GmmModel best;
    best.lower_bound = -std::numeric_limits<double>::infinity();
    bool have_any = false;

    for (int64_t init = 0; init < std::max<int64_t>(1, n_init); init++) {
        GmmModel cur;
        cur.cov_type = ct;
        cur.K = static_cast<size_t>(n_components);
        cur.D = Xm.cols;
        Eigen::MatrixXd resp = init_responsibilities_kmeans(X, cur.K, rng);
        if (!m_step(X, resp, reg_covar, cur)) continue;

        double prev_lb = -std::numeric_limits<double>::infinity();
        bool conv = false;
        bool ok_init = true;
        uint64_t it = 0;
        for (; it < static_cast<uint64_t>(std::max<int64_t>(1, max_iter)); it++) {
            Eigen::MatrixXd wlp = gmm_weighted_log_prob(cur, X);
            Eigen::VectorXd log_norm = logsumexp_rows(wlp);
            double lb = log_norm.mean();
            resp = (wlp.colwise() - log_norm).array().exp();
            GmmModel next_cur = cur;
            if (!m_step(X, resp, reg_covar, next_cur)) {
                ok_init = (it > 0 && std::isfinite(prev_lb));
                break;
            }
            cur = std::move(next_cur);
            if (std::abs(lb - prev_lb) < tol) {
                conv = true;
                prev_lb = lb;
                it++;
                break;
            }
            prev_lb = lb;
        }
        if (!ok_init || !std::isfinite(prev_lb)) continue;
        cur.converged = conv;
        cur.n_iter = it;
        cur.lower_bound = prev_lb;
        if (!have_any || cur.lower_bound > best.lower_bound) {
            best = std::move(cur);
            have_any = true;
        }
    }

    if (!have_any) throw Error(msg(fn, "Fitting failed - degenerate covariance"));

    BlobWriter bw(GMM_MAGIC);
    bw.u8(static_cast<uint8_t>(best.cov_type));
    bw.u64(static_cast<uint64_t>(best.K));
    bw.u64(static_cast<uint64_t>(best.D));
    bw.u8(best.converged ? 1 : 0);
    bw.u64(best.n_iter);
    bw.f64(best.lower_bound);
    bw.f64_vec(best.weights.data(), static_cast<size_t>(best.weights.size()));
    bw.f64_vec(best.means.data(), static_cast<size_t>(best.means.size()));
    bw.f64_vec(best.covariances);
    bw.f64_vec(best.precisions_cholesky);

    EastType *pt = case_type(output_type, "gaussian_mixture", fn);
    StructBuilder sb(pt, fn);
    sb.set("data", bw.to_blob());
    sb.set("n_features", east_integer(static_cast<int64_t>(best.D)));
    sb.set("n_components", east_integer(static_cast<int64_t>(best.K)));
    return eval_ok(variant(output_type, "gaussian_mixture", sb.build()));
}

EvalResult gmm_predict(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_gmm_predict";
    (void)num_args;
    (void)output_type;
    EastValue *p = expect_case_local(args[0], "gaussian_mixture", fn);
    GmmModel g = decode_gmm(blob_bytes(field(p, "data", fn), fn), fn);
    Matrix Xm = matrix_floats(args[1], fn);
    if (Xm.cols != g.D) throw Error(msg(fn, "feature count mismatch"));
    RowMatrix X = Eigen::Map<const RowMatrix>(Xm.data.data(), static_cast<Eigen::Index>(Xm.rows),
                                              static_cast<Eigen::Index>(Xm.cols));
    Eigen::MatrixXd wlp = gmm_weighted_log_prob(g, X);
    std::vector<int64_t> labels(Xm.rows);
    for (Eigen::Index i = 0; i < X.rows(); i++) {
        Eigen::Index best_k = 0;
        wlp.row(i).maxCoeff(&best_k);
        labels[static_cast<size_t>(i)] = static_cast<int64_t>(best_k);
    }
    return eval_ok(integer_vector(labels));
}

EvalResult gmm_predict_proba(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_gmm_predict_proba";
    (void)num_args;
    (void)output_type;
    EastValue *p = expect_case_local(args[0], "gaussian_mixture", fn);
    GmmModel g = decode_gmm(blob_bytes(field(p, "data", fn), fn), fn);
    Matrix Xm = matrix_floats(args[1], fn);
    if (Xm.cols != g.D) throw Error(msg(fn, "feature count mismatch"));
    RowMatrix X = Eigen::Map<const RowMatrix>(Xm.data.data(), static_cast<Eigen::Index>(Xm.rows),
                                              static_cast<Eigen::Index>(Xm.cols));
    Eigen::MatrixXd wlp = gmm_weighted_log_prob(g, X);
    Eigen::VectorXd log_norm = logsumexp_rows(wlp);
    RowMatrix proba = (wlp.colwise() - log_norm).array().exp();
    std::vector<double> out(proba.data(), proba.data() + proba.size());
    return eval_ok(float_matrix(Xm.rows, g.K, out));
}

EvalResult gmm_score_samples(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_gmm_score_samples";
    (void)num_args;
    (void)output_type;
    EastValue *p = expect_case_local(args[0], "gaussian_mixture", fn);
    GmmModel g = decode_gmm(blob_bytes(field(p, "data", fn), fn), fn);
    Matrix Xm = matrix_floats(args[1], fn);
    if (Xm.cols != g.D) throw Error(msg(fn, "feature count mismatch"));
    RowMatrix X = Eigen::Map<const RowMatrix>(Xm.data.data(), static_cast<Eigen::Index>(Xm.rows),
                                              static_cast<Eigen::Index>(Xm.cols));
    Eigen::VectorXd ll = logsumexp_rows(gmm_weighted_log_prob(g, X));
    std::vector<double> out(ll.data(), ll.data() + ll.size());
    return eval_ok(float_vector(out));
}

EvalResult gmm_sample(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_gmm_sample";
    (void)num_args;
    (void)output_type;
    EastValue *p = expect_case_local(args[0], "gaussian_mixture", fn);
    GmmModel g = decode_gmm(blob_bytes(field(p, "data", fn), fn), fn);
    int64_t n_samples = as_integer(args[1], fn);
    if (n_samples < 1) throw Error(msg(fn, "n_samples must be >= 1"));

    std::mt19937_64 rng(std::random_device{}());
    std::vector<double> w(g.weights.data(), g.weights.data() + g.weights.size());
    std::discrete_distribution<size_t> comp_dist(w.begin(), w.end());
    std::normal_distribution<double> norm(0.0, 1.0);

    // Precompute Cholesky factors for full / tied
    std::vector<Eigen::MatrixXd> L_full;
    Eigen::MatrixXd L_tied;
    if (g.cov_type == CovType::Full) {
        L_full.resize(g.K);
        for (size_t k = 0; k < g.K; k++) {
            Eigen::Map<const RowMatrix> C(g.covariances.data() + k * g.D * g.D,
                                          static_cast<Eigen::Index>(g.D),
                                          static_cast<Eigen::Index>(g.D));
            Eigen::LLT<Eigen::MatrixXd> llt(C);
            if (llt.info() != Eigen::Success)
                throw Error(msg(fn, "corrupted GMM blob: non-positive-definite covariance"));
            L_full[k] = llt.matrixL();
        }
    } else if (g.cov_type == CovType::Tied) {
        Eigen::Map<const RowMatrix> C(g.covariances.data(), static_cast<Eigen::Index>(g.D),
                                      static_cast<Eigen::Index>(g.D));
        Eigen::LLT<Eigen::MatrixXd> llt(C);
        if (llt.info() != Eigen::Success)
            throw Error(msg(fn, "corrupted GMM blob: non-positive-definite covariance"));
        L_tied = llt.matrixL();
    } else {
        for (double v : g.covariances) {
            if (!std::isfinite(v) || v < 0.0)
                throw Error(msg(fn, "corrupted GMM blob: negative or non-finite variance"));
        }
    }

    std::vector<double> out(checked_mul(static_cast<size_t>(n_samples), g.D, fn));
    Eigen::VectorXd z(static_cast<Eigen::Index>(g.D));
    for (int64_t i = 0; i < n_samples; i++) {
        size_t k = comp_dist(rng);
        for (Eigen::Index d = 0; d < static_cast<Eigen::Index>(g.D); d++)
            z[d] = norm(rng);
        Eigen::VectorXd x = g.means.row(static_cast<Eigen::Index>(k)).transpose();
        if (g.cov_type == CovType::Full) {
            x += L_full[k] * z;
        } else if (g.cov_type == CovType::Tied) {
            x += L_tied * z;
        } else if (g.cov_type == CovType::Diag) {
            for (size_t d = 0; d < g.D; d++)
                x[static_cast<Eigen::Index>(d)] +=
                    std::sqrt(g.covariances[k * g.D + d]) * z[static_cast<Eigen::Index>(d)];
        } else {
            x += std::sqrt(g.covariances[k]) * z;
        }
        std::memcpy(out.data() + static_cast<size_t>(i) * g.D, x.data(), g.D * sizeof(double));
    }
    return eval_ok(float_matrix(static_cast<size_t>(n_samples), g.D, out));
}

EvalResult gmm_bic(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_gmm_bic";
    (void)num_args;
    (void)output_type;
    EastValue *p = expect_case_local(args[0], "gaussian_mixture", fn);
    GmmModel g = decode_gmm(blob_bytes(field(p, "data", fn), fn), fn);
    Matrix Xm = matrix_floats(args[1], fn);
    if (Xm.cols != g.D) throw Error(msg(fn, "feature count mismatch"));
    RowMatrix X = Eigen::Map<const RowMatrix>(Xm.data.data(), static_cast<Eigen::Index>(Xm.rows),
                                              static_cast<Eigen::Index>(Xm.cols));
    double ll = logsumexp_rows(gmm_weighted_log_prob(g, X)).sum();
    double bic = -2.0 * ll +
                 static_cast<double>(gmm_n_parameters(g)) * std::log(static_cast<double>(Xm.rows));
    return eval_ok(east_float(bic));
}

EvalResult gmm_aic(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_gmm_aic";
    (void)num_args;
    (void)output_type;
    EastValue *p = expect_case_local(args[0], "gaussian_mixture", fn);
    GmmModel g = decode_gmm(blob_bytes(field(p, "data", fn), fn), fn);
    Matrix Xm = matrix_floats(args[1], fn);
    if (Xm.cols != g.D) throw Error(msg(fn, "feature count mismatch"));
    RowMatrix X = Eigen::Map<const RowMatrix>(Xm.data.data(), static_cast<Eigen::Index>(Xm.rows),
                                              static_cast<Eigen::Index>(Xm.cols));
    double ll = logsumexp_rows(gmm_weighted_log_prob(g, X)).sum();
    double aic = -2.0 * ll + 2.0 * static_cast<double>(gmm_n_parameters(g));
    return eval_ok(east_float(aic));
}

/* ---- RegressorChain (E3CHN001) ---------------------------------------- */

void validate_chain_order(const std::vector<int64_t> &order, size_t n_targets, const char *fn)
{
    if (order.size() != n_targets)
        throw Error(msg(fn, "order length must equal number of targets"));
    std::vector<uint8_t> seen(n_targets, 0);
    for (int64_t idx : order) {
        if (idx < 0 || static_cast<size_t>(idx) >= n_targets)
            throw Error(msg(fn, "order index out of range [0, n_targets)"));
        if (seen[static_cast<size_t>(idx)])
            throw Error(msg(fn, "order contains duplicate target index"));
        seen[static_cast<size_t>(idx)] = 1;
    }
}

EvalResult regressor_chain_train(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_regressor_chain_train";
    (void)num_args;
    Matrix X = matrix_floats(args[0], fn);
    Matrix Y = matrix_floats(args[1], fn);
    EastValue *cfg = args[2];
    if (X.rows != Y.rows) {
        throw Error(msg(fn, "X has " + std::to_string(X.rows) + " samples but Y has " +
                                std::to_string(Y.rows) + " samples"));
    }

    EastValue *base_var = field(cfg, "base_estimator", fn);
    std::string base_name = case_of(base_var, fn);
    EastValue *base_cfg = payload(base_var);
    ChainBase base_id = ChainBase::Xgboost;
    if (base_name == "xgboost")
        base_id = ChainBase::Xgboost;
    else if (base_name == "lightgbm")
        base_id = ChainBase::Lightgbm;
    else if (base_name == "gp")
        base_id = ChainBase::Gp;
    else
        throw Error(msg(fn, "Unknown estimator type: " + base_name));

    std::vector<int64_t> order(Y.cols);
    if (EastValue *ov = some_value(field(cfg, "order", fn), fn)) {
        order = integers(ov, fn);
        validate_chain_order(order, Y.cols, fn);
    } else {
        std::iota(order.begin(), order.end(), 0);
    }

    BlobWriter bw(CHAIN_MAGIC);
    bw.u8(static_cast<uint8_t>(base_id));
    bw.u64(static_cast<uint64_t>(X.cols));
    bw.u64(static_cast<uint64_t>(Y.cols));
    bw.i64_vec(order);

    for (size_t step = 0; step < Y.cols; step++) {
        Matrix X_aug;
        X_aug.rows = X.rows;
        X_aug.cols = X.cols + step;
        X_aug.data.resize(X_aug.rows * X_aug.cols);
        for (size_t r = 0; r < X.rows; r++) {
            for (size_t j = 0; j < X.cols; j++)
                X_aug.data[r * X_aug.cols + j] = X.data[r * X.cols + j];
            for (size_t k = 0; k < step; k++)
                X_aug.data[r * X_aug.cols + X.cols + k] =
                    Y.data[r * Y.cols + static_cast<size_t>(order[k])];
        }
        std::vector<double> y_col(X.rows);
        size_t target_col = static_cast<size_t>(order[step]);
        for (size_t r = 0; r < X.rows; r++)
            y_col[r] = Y.data[r * Y.cols + target_col];

        std::string child;
        if (base_id == ChainBase::Xgboost) {
            child = xgboost_train_regressor_bytes(X_aug, y_col, base_cfg, fn);
        } else if (base_id == ChainBase::Lightgbm) {
            child = lgbm_train_regressor_bytes(X_aug, y_col, base_cfg, fn);
        } else {
            child = gp_train_bytes(X_aug, y_col, base_cfg, nullptr, fn);
        }
        bw.bytes(child);
    }

    EastType *pt = case_type(output_type, "regressor_chain", fn);
    StructBuilder sb(pt, fn);
    sb.set("data", bw.to_blob());
    sb.set("n_features", east_integer(static_cast<int64_t>(X.cols)));
    sb.set("n_targets", east_integer(static_cast<int64_t>(Y.cols)));
    sb.set("base_estimator_type", string(base_name));
    return eval_ok(variant(output_type, "regressor_chain", sb.build()));
}

EvalResult regressor_chain_predict(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_regressor_chain_predict";
    (void)num_args;
    (void)output_type;
    EastValue *p = expect_case_local(args[0], "regressor_chain", fn);
    BlobReader r(blob_bytes(field(p, "data", fn), fn), CHAIN_MAGIC, fn);
    uint8_t bid = r.u8();
    if (bid > static_cast<uint8_t>(ChainBase::Gp))
        throw Error(msg(fn, "unknown RegressorChain base estimator id"));
    ChainBase base_id = static_cast<ChainBase>(bid);
    size_t n_features = static_cast<size_t>(r.u64());
    uint64_t n_targets_u64 = r.u64();
    std::vector<int64_t> order = r.i64_vec();
    const size_t n_targets = r.checked_count(n_targets_u64, sizeof(uint64_t));
    validate_chain_order(order, n_targets, fn);
    std::vector<std::string> children;
    children.reserve(n_targets);
    for (size_t t = 0; t < n_targets; t++)
        children.push_back(r.string());
    r.finish();

    Matrix X = matrix_floats(args[1], fn);
    if (X.cols != n_features) throw Error(msg(fn, "Prediction failed - feature count mismatch"));

    std::vector<std::vector<double> > chain_preds(n_targets);
    for (size_t step = 0; step < n_targets; step++) {
        Matrix X_aug;
        X_aug.rows = X.rows;
        X_aug.cols = n_features + step;
        X_aug.data.resize(checked_mul(X_aug.rows, X_aug.cols, fn));
        for (size_t row = 0; row < X.rows; row++) {
            for (size_t j = 0; j < n_features; j++)
                X_aug.data[row * X_aug.cols + j] = X.data[row * n_features + j];
            for (size_t k = 0; k < step; k++)
                X_aug.data[row * X_aug.cols + n_features + k] = chain_preds[k][row];
        }
        if (base_id == ChainBase::Xgboost) {
            chain_preds[step] = xgboost_predict_bytes(children[step], X_aug, fn);
        } else if (base_id == ChainBase::Lightgbm) {
            chain_preds[step] = lgbm_predict_bytes(children[step], X_aug, fn);
        } else {
            chain_preds[step] = gp_predict_bytes(children[step], X_aug, nullptr, fn);
        }
    }

    std::vector<double> out(checked_mul(X.rows, n_targets, fn), 0.0);
    for (size_t step = 0; step < n_targets; step++) {
        size_t target_col = static_cast<size_t>(order[step]);
        for (size_t row = 0; row < X.rows; row++)
            out[row * n_targets + target_col] = chain_preds[step][row];
    }
    return eval_ok(float_matrix(X.rows, n_targets, out));
}

} // namespace

namespace east_ds
{

void register_sklearn_models(PlatformRegistry *reg)
{
    platform_registry_add(reg, "sklearn_gmm_fit", platform_call<gmm_fit>, false);
    platform_registry_add(reg, "sklearn_gmm_predict", platform_call<gmm_predict>, false);
    platform_registry_add(reg, "sklearn_gmm_predict_proba", platform_call<gmm_predict_proba>,
                          false);
    platform_registry_add(reg, "sklearn_gmm_score_samples", platform_call<gmm_score_samples>,
                          false);
    platform_registry_add(reg, "sklearn_gmm_sample", platform_call<gmm_sample>, false);
    platform_registry_add(reg, "sklearn_gmm_bic", platform_call<gmm_bic>, false);
    platform_registry_add(reg, "sklearn_gmm_aic", platform_call<gmm_aic>, false);
    platform_registry_add(reg, "sklearn_regressor_chain_train",
                          platform_call<regressor_chain_train>, false);
    platform_registry_add(reg, "sklearn_regressor_chain_predict",
                          platform_call<regressor_chain_predict>, false);
}

} // namespace east_ds
