/*
 * The Gaussian Process family: gp_train, gp_predict and gp_predict_std on
 * Eigen 3.4.0 + LBFGSpp (Rasmussen & Williams Algorithm 2.1, exact analytical
 * log-marginal-likelihood gradients, box-constrained L-BFGS-B optimization),
 * sharing the portable E3GPR001 model blob with east-py-datascience.
 */
#include "blob_codec.h"
#include "internal_models.h"
#include "value_util.h"

#include <Eigen/Cholesky>
#include <Eigen/Dense>
#include <LBFGSB.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>
#include <random>
#include <string>
#include <vector>

namespace
{

using namespace east_ds;

constexpr char GP_MAGIC[8] = {'E', '3', 'G', 'P', 'R', '0', '0', '1'};
constexpr double kLog2Pi = 1.83787706640934548356;

enum class KernelId : uint8_t {
    Rbf = 0,
    Matern12 = 1,
    Matern32 = 2,
    Matern52 = 3,
    RationalQuadratic = 4,
    DotProduct = 5,
};

KernelId kernel_from_name(const std::string &name)
{
    if (name == "rbf") return KernelId::Rbf;
    if (name == "matern_1_2") return KernelId::Matern12;
    if (name == "matern_3_2") return KernelId::Matern32;
    if (name == "matern_5_2") return KernelId::Matern52;
    if (name == "rational_quadratic") return KernelId::RationalQuadratic;
    if (name == "dot_product") return KernelId::DotProduct;
    return KernelId::Rbf;
}

const char *kernel_name(KernelId id)
{
    switch (id) {
    case KernelId::Rbf:
        return "rbf";
    case KernelId::Matern12:
        return "matern_1_2";
    case KernelId::Matern32:
        return "matern_3_2";
    case KernelId::Matern52:
        return "matern_5_2";
    case KernelId::RationalQuadratic:
        return "rational_quadratic";
    case KernelId::DotProduct:
        return "dot_product";
    }
    return "rbf";
}

int kernel_n_params(KernelId id)
{
    return id == KernelId::RationalQuadratic ? 3 : 2;
}

using RowMatrix = Eigen::Matrix<double, Eigen::Dynamic, Eigen::Dynamic, Eigen::RowMajor>;

Eigen::MatrixXd pairwise_sq_dist(const RowMatrix &A, const RowMatrix &B)
{
    if (A.rows() == 0 || B.rows() == 0) return Eigen::MatrixXd::Zero(A.rows(), B.rows());
    // Center both matrices by A's column mean to prevent catastrophic cancellation
    // in ||a||^2 + ||b||^2 - 2 a^T b when features carry a large common offset.
    Eigen::RowVectorXd mu = A.colwise().mean();
    RowMatrix Ac = A.rowwise() - mu;
    RowMatrix Bc = B.rowwise() - mu;
    Eigen::VectorXd a2 = Ac.rowwise().squaredNorm();
    Eigen::VectorXd b2 = Bc.rowwise().squaredNorm();
    Eigen::MatrixXd D = (a2.replicate(1, Bc.rows()) + b2.transpose().replicate(Ac.rows(), 1) -
                         2.0 * (Ac * Bc.transpose()))
                            .cwiseMax(0.0);
    return D;
}

/* Computes K(X, X) and optionally derivatives dK/d(log param_k) in dK. */
void eval_kernel_train(KernelId kid, const Eigen::MatrixXd &sq_dist, const Eigen::MatrixXd &dist,
                       const Eigen::MatrixXd &gram, const Eigen::VectorXd &log_params,
                       Eigen::MatrixXd &K, std::vector<Eigen::MatrixXd> *dK)
{
    const double c = std::exp(log_params[0]);
    const double p1 = std::exp(log_params[1]);
    const Eigen::Index n = sq_dist.rows();

    if (kid == KernelId::DotProduct) {
        const double s0_sq = p1 * p1;
        K = c * (gram.array() + s0_sq).matrix();
        if (dK) {
            dK->resize(2);
            (*dK)[0] = K;
            (*dK)[1] = Eigen::MatrixXd::Constant(n, n, 2.0 * c * s0_sq);
        }
        return;
    }

    if (kid == KernelId::Rbf) {
        const double inv_l2 = 1.0 / (p1 * p1);
        Eigen::ArrayXXd scaled = sq_dist.array() * inv_l2;
        Eigen::ArrayXXd base = (-0.5 * scaled).exp();
        K = (c * base).matrix();
        if (dK) {
            dK->resize(2);
            (*dK)[0] = K;
            (*dK)[1] = (K.array() * scaled).matrix();
        }
        return;
    }

    if (kid == KernelId::Matern12) {
        Eigen::ArrayXXd z = dist.array() / p1;
        Eigen::ArrayXXd e = (-z).exp();
        K = (c * e).matrix();
        if (dK) {
            dK->resize(2);
            (*dK)[0] = K;
            (*dK)[1] = (K.array() * z).matrix();
        }
        return;
    }

    if (kid == KernelId::Matern32) {
        const double s3 = std::sqrt(3.0);
        Eigen::ArrayXXd z = (s3 / p1) * dist.array();
        Eigen::ArrayXXd e = (-z).exp();
        K = (c * (1.0 + z) * e).matrix();
        if (dK) {
            dK->resize(2);
            (*dK)[0] = K;
            (*dK)[1] = (c * z * z * e).matrix();
        }
        return;
    }

    if (kid == KernelId::Matern52) {
        const double s5 = std::sqrt(5.0);
        Eigen::ArrayXXd z = (s5 / p1) * dist.array();
        Eigen::ArrayXXd e = (-z).exp();
        K = (c * (1.0 + z + (z * z) / 3.0) * e).matrix();
        if (dK) {
            dK->resize(2);
            (*dK)[0] = K;
            (*dK)[1] = (c * ((z * z) / 3.0) * (1.0 + z) * e).matrix();
        }
        return;
    }

    // RationalQuadratic: p1 = length_scale, p2 = alpha
    const double a = std::exp(log_params[2]);
    const double inv_l2 = 1.0 / (p1 * p1);
    Eigen::ArrayXXd scaled = sq_dist.array() * inv_l2;
    Eigen::ArrayXXd ratio = scaled / (2.0 * a);
    Eigen::ArrayXXd base = 1.0 + ratio;
    Eigen::ArrayXXd k0 = base.pow(-a);
    K = (c * k0).matrix();
    if (dK) {
        dK->resize(3);
        (*dK)[0] = K;
        (*dK)[1] = (K.array() * scaled / base).matrix();
        (*dK)[2] = (K.array() * a * (-base.log() + ratio / base)).matrix();
    }
}

Eigen::MatrixXd eval_kernel_cross(KernelId kid, const RowMatrix &X, const RowMatrix &X_train,
                                  double c, double p1, double p2)
{
    if (kid == KernelId::DotProduct) {
        return c * ((X * X_train.transpose()).array() + p1 * p1).matrix();
    }
    Eigen::MatrixXd sq = pairwise_sq_dist(X, X_train);
    if (kid == KernelId::Rbf) {
        return (c * (-0.5 * sq.array() / (p1 * p1)).exp()).matrix();
    }
    Eigen::ArrayXXd d = sq.array().sqrt();
    if (kid == KernelId::Matern12) {
        return (c * (-d / p1).exp()).matrix();
    }
    if (kid == KernelId::Matern32) {
        Eigen::ArrayXXd z = (std::sqrt(3.0) / p1) * d;
        return (c * (1.0 + z) * (-z).exp()).matrix();
    }
    if (kid == KernelId::Matern52) {
        Eigen::ArrayXXd z = (std::sqrt(5.0) / p1) * d;
        return (c * (1.0 + z + (z * z) / 3.0) * (-z).exp()).matrix();
    }
    Eigen::ArrayXXd base = 1.0 + sq.array() / (2.0 * p2 * p1 * p1);
    return (c * base.pow(-p2)).matrix();
}

Eigen::VectorXd eval_kernel_diag(KernelId kid, const RowMatrix &X, double c, double p1)
{
    if (kid == KernelId::DotProduct) {
        return c * (X.rowwise().squaredNorm().array() + p1 * p1).matrix();
    }
    return Eigen::VectorXd::Constant(X.rows(), c);
}

struct NegLmlObjective {
    KernelId kid;
    const Eigen::MatrixXd &sq_dist;
    const Eigen::MatrixXd &dist;
    const Eigen::MatrixXd &gram;
    const Eigen::VectorXd &y;
    double alpha_noise;

    double operator()(const Eigen::VectorXd &theta, Eigen::VectorXd &grad) const
    {
        Eigen::MatrixXd K;
        std::vector<Eigen::MatrixXd> dK;
        eval_kernel_train(kid, sq_dist, dist, gram, theta, K, &dK);
        const Eigen::Index n = K.rows();
        K.diagonal().array() += alpha_noise;

        Eigen::LLT<Eigen::MatrixXd> llt(K);
        if (llt.info() != Eigen::Success) {
            grad.setZero(theta.size());
            return 1e30;
        }
        Eigen::VectorXd alpha_vec = llt.solve(y);
        const Eigen::MatrixXd L = llt.matrixL();
        double log_det = 0.0;
        for (Eigen::Index i = 0; i < n; i++)
            log_det += std::log(L(i, i));

        double lml = -0.5 * y.dot(alpha_vec) - log_det - 0.5 * static_cast<double>(n) * kLog2Pi;

        Eigen::MatrixXd K_inv = llt.solve(Eigen::MatrixXd::Identity(n, n));
        Eigen::MatrixXd W = alpha_vec * alpha_vec.transpose() - K_inv;

        grad.resize(theta.size());
        for (Eigen::Index k = 0; k < theta.size(); k++) {
            double g = 0.5 * (W.array() * dK[static_cast<size_t>(k)].array()).sum();
            grad[k] = -g;
        }
        return -lml;
    }
};

struct DecodedGP {
    KernelId kid;
    size_t n_samples = 0;
    size_t n_features = 0;
    double c = 1.0;
    double p1 = 1.0;
    double p2 = 0.0;
    double alpha_noise = 1e-10;
    double y_mean = 0.0;
    double y_std = 1.0;
    RowMatrix X_train;
    RowMatrix L;
    Eigen::VectorXd alpha_vec;
};

DecodedGP decode_gp(std::string_view raw, const char *fn)
{
    BlobReader r(raw, GP_MAGIC, fn);
    uint8_t kid_raw = r.u8();
    if (kid_raw > static_cast<uint8_t>(KernelId::DotProduct))
        throw Error(msg(fn, "unknown GP kernel id " + std::to_string(kid_raw)));
    DecodedGP g;
    g.kid = static_cast<KernelId>(kid_raw);
    uint64_t n_samples_u64 = r.u64();
    uint64_t n_features_u64 = r.u64();
    constexpr uint64_t kMaxIdx = static_cast<uint64_t>(std::numeric_limits<Eigen::Index>::max());
    if (n_samples_u64 == 0 || n_features_u64 == 0 || n_samples_u64 > kMaxIdx ||
        n_features_u64 > kMaxIdx) {
        throw Error(msg(fn, "corrupted GP model blob dimensions"));
    }
    g.n_samples = static_cast<size_t>(n_samples_u64);
    g.n_features = static_cast<size_t>(n_features_u64);
    g.c = r.f64();
    g.p1 = r.f64();
    g.p2 = r.f64();
    g.alpha_noise = r.f64();
    g.y_mean = r.f64();
    g.y_std = r.f64();
    auto X_vec = r.f64_vec();
    auto L_vec = r.f64_vec();
    auto a_vec = r.f64_vec();
    r.finish();

    const size_t x_expected = checked_mul(g.n_samples, g.n_features, fn);
    const size_t l_expected = checked_mul(g.n_samples, g.n_samples, fn);
    if (X_vec.size() != x_expected || L_vec.size() != l_expected || a_vec.size() != g.n_samples) {
        throw Error(msg(fn, "corrupted GP model blob dimensions"));
    }
    g.X_train = Eigen::Map<const RowMatrix>(X_vec.data(), static_cast<Eigen::Index>(g.n_samples),
                                            static_cast<Eigen::Index>(g.n_features));
    g.L = Eigen::Map<const RowMatrix>(L_vec.data(), static_cast<Eigen::Index>(g.n_samples),
                                      static_cast<Eigen::Index>(g.n_samples));
    g.alpha_vec =
        Eigen::Map<const Eigen::VectorXd>(a_vec.data(), static_cast<Eigen::Index>(g.n_samples));
    return g;
}

EastValue *expect_gp_case(EastValue *v, const char *fn)
{
    const char *got = case_of(v, fn);
    if (std::strcmp(got, "gp_regressor") != 0)
        throw Error(msg(fn, std::string("Expected gp_regressor, got ") + got));
    return payload(v);
}

/* ---- platform functions ----------------------------------------------- */

EvalResult train(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "gp_train";
    (void)num_args;
    Matrix X = matrix_floats(args[0], fn);
    std::vector<double> y = vector_floats(args[1], fn);
    if (X.rows != y.size()) {
        throw Error(msg(fn, "X and y have different sample counts - X has " +
                                std::to_string(X.rows) + " samples, y has " +
                                std::to_string(y.size()) + " samples"));
    }
    std::string kname;
    std::string raw = gp_train_bytes(X, y, args[2], &kname, fn);

    EastType *pt = case_type(output_type, "gp_regressor", fn);
    StructBuilder sb(pt, fn);
    sb.set("data", blob(raw.data(), raw.size()));
    sb.set("n_features", east_integer(static_cast<int64_t>(X.cols)));
    sb.set("kernel_type", string(kname));
    return eval_ok(variant(output_type, "gp_regressor", sb.build()));
}

EvalResult predict(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "gp_predict";
    (void)num_args;
    (void)output_type;
    EastValue *p = expect_gp_case(args[0], fn);
    std::string_view raw = blob_bytes(field(p, "data", fn), fn);
    Matrix X = matrix_floats(args[1], fn);
    std::vector<double> mean = gp_predict_bytes(raw, X, nullptr, fn);
    return eval_ok(float_vector(mean));
}

EvalResult predict_std(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "gp_predict_std";
    (void)num_args;
    EastValue *p = expect_gp_case(args[0], fn);
    std::string_view raw = blob_bytes(field(p, "data", fn), fn);
    Matrix X = matrix_floats(args[1], fn);
    std::vector<double> std_vec;
    std::vector<double> mean = gp_predict_bytes(raw, X, &std_vec, fn);

    StructBuilder sb(output_type, fn);
    sb.set("mean", float_vector(mean));
    sb.set("std", float_vector(std_vec));
    return eval_ok(sb.build());
}

} // namespace

namespace east_ds
{

std::string gp_train_bytes(const Matrix &X, const std::vector<double> &y, EastValue *config,
                           std::string *kernel_type_out, const char *fn)
{
    std::string kname = "rbf";
    if (EastValue *kv = some_value(field(config, "kernel", fn), fn)) {
        kname = case_of(kv, fn);
    }
    KernelId kid = kernel_from_name(kname);
    if (kernel_type_out) *kernel_type_out = kernel_name(kid);

    double alpha_noise = 1e-10;
    if (EastValue *v = some_value(field(config, "alpha", fn), fn)) alpha_noise = as_float(v, fn);
    int64_t n_restarts = 0;
    if (EastValue *v = some_value(field(config, "n_restarts_optimizer", fn), fn))
        n_restarts = std::max<int64_t>(0, as_integer(v, fn));
    bool normalize_y = false;
    if (EastValue *v = some_value(field(config, "normalize_y", fn), fn))
        normalize_y = as_boolean(v, fn);
    bool has_seed = false;
    uint64_t seed = 0;
    if (EastValue *v = some_value(field(config, "random_state", fn), fn)) {
        has_seed = true;
        seed = static_cast<uint64_t>(as_integer(v, fn));
    }

    const Eigen::Index n = static_cast<Eigen::Index>(X.rows);
    const Eigen::Index d = static_cast<Eigen::Index>(X.cols);
    if (n == 0 || d == 0) {
        throw Error(msg(fn, "Training failed - empty feature matrix"));
    }

    RowMatrix X_mat = Eigen::Map<const RowMatrix>(X.data.data(), n, d);
    Eigen::VectorXd y_vec = Eigen::Map<const Eigen::VectorXd>(y.data(), n);

    double y_mean = 0.0;
    double y_std = 1.0;
    Eigen::VectorXd y_norm = y_vec;
    if (normalize_y) {
        y_mean = y_vec.mean();
        y_norm = y_vec.array() - y_mean;
        double var = y_norm.squaredNorm() / static_cast<double>(n);
        double sd = std::sqrt(var);
        y_std = sd > 0.0 ? sd : 1.0;
        y_norm /= y_std;
    }

    Eigen::MatrixXd sq_dist;
    Eigen::MatrixXd dist;
    Eigen::MatrixXd gram;
    if (kid == KernelId::DotProduct) {
        gram = X_mat * X_mat.transpose();
        sq_dist = Eigen::MatrixXd::Zero(n, n);
        dist = sq_dist;
    } else {
        sq_dist = pairwise_sq_dist(X_mat, X_mat);
        dist = sq_dist.array().sqrt().matrix();
    }

    const int n_params = kernel_n_params(kid);
    const double log_lb = std::log(1e-5);
    const double log_ub = std::log(1e5);
    Eigen::VectorXd lb = Eigen::VectorXd::Constant(n_params, log_lb);
    Eigen::VectorXd ub = Eigen::VectorXd::Constant(n_params, log_ub);

    NegLmlObjective obj{kid, sq_dist, dist, gram, y_norm, alpha_noise};

    LBFGSpp::LBFGSBParam<double> lbfgs_param;
    lbfgs_param.epsilon = 1e-6;
    lbfgs_param.max_iterations = 200;
    lbfgs_param.max_linesearch = 40;
    LBFGSpp::LBFGSBSolver<double> solver(lbfgs_param);

    Eigen::VectorXd best_theta = Eigen::VectorXd::Zero(n_params);
    Eigen::VectorXd dummy_grad(n_params);
    double best_val = obj(best_theta, dummy_grad);

    auto try_start = [&](Eigen::VectorXd theta) {
        try {
            double fx = 0.0;
            solver.minimize(obj, theta, fx, lb, ub);
            if (std::isfinite(fx) && fx < best_val) {
                best_val = fx;
                best_theta = theta;
            }
        } catch (...) {
            // Line search or numerical failure on this start: keep best feasible.
            double fx = obj(theta, dummy_grad);
            if (std::isfinite(fx) && fx < best_val) {
                best_val = fx;
                best_theta = theta;
            }
        }
    };

    try_start(Eigen::VectorXd::Zero(n_params));
    std::mt19937_64 rng(has_seed ? seed : 42u);
    std::uniform_real_distribution<double> uni(log_lb, log_ub);
    for (int64_t r = 0; r < n_restarts; r++) {
        Eigen::VectorXd start(n_params);
        for (int k = 0; k < n_params; k++)
            start[k] = uni(rng);
        try_start(start);
    }

    Eigen::MatrixXd K;
    eval_kernel_train(kid, sq_dist, dist, gram, best_theta, K, nullptr);
    K.diagonal().array() += alpha_noise;
    Eigen::LLT<Eigen::MatrixXd> llt(K);
    if (llt.info() != Eigen::Success) {
        // Add tiny jitter if Cholesky failed at the optimum
        double jitter = std::max(alpha_noise, 1e-10);
        for (int attempt = 0; attempt < 6 && llt.info() != Eigen::Success; attempt++) {
            K.diagonal().array() += jitter;
            llt.compute(K);
            jitter *= 10.0;
        }
        if (llt.info() != Eigen::Success) {
            throw Error(msg(fn, "Training failed - kernel matrix is not positive definite"));
        }
    }

    RowMatrix L = llt.matrixL();
    Eigen::VectorXd alpha_vec = llt.solve(y_norm);

    const double c = std::exp(best_theta[0]);
    const double p1 = std::exp(best_theta[1]);
    const double p2 = n_params >= 3 ? std::exp(best_theta[2]) : 0.0;

    BlobWriter w(GP_MAGIC);
    w.u8(static_cast<uint8_t>(kid));
    w.u64(static_cast<uint64_t>(n));
    w.u64(static_cast<uint64_t>(d));
    w.f64(c);
    w.f64(p1);
    w.f64(p2);
    w.f64(alpha_noise);
    w.f64(y_mean);
    w.f64(y_std);
    w.f64_vec(X_mat.data(), static_cast<size_t>(X_mat.size()));
    w.f64_vec(L.data(), static_cast<size_t>(L.size()));
    w.f64_vec(alpha_vec.data(), static_cast<size_t>(alpha_vec.size()));
    return w.str();
}

std::vector<double> gp_predict_bytes(std::string_view raw, const Matrix &X,
                                     std::vector<double> *std_out, const char *fn)
{
    DecodedGP g = decode_gp(raw, fn);
    if (X.cols != g.n_features) {
        throw Error(msg(fn, "Prediction failed - X has " + std::to_string(X.cols) +
                                " features, expected " + std::to_string(g.n_features)));
    }
    if (X.rows == 0) {
        if (std_out) std_out->clear();
        return {};
    }

    RowMatrix X_test = Eigen::Map<const RowMatrix>(X.data.data(), static_cast<Eigen::Index>(X.rows),
                                                   static_cast<Eigen::Index>(X.cols));
    Eigen::MatrixXd K_trans = eval_kernel_cross(g.kid, X_test, g.X_train, g.c, g.p1, g.p2);
    Eigen::VectorXd mean = (K_trans * g.alpha_vec).array() * g.y_std + g.y_mean;

    std::vector<double> mean_vec(mean.data(), mean.data() + mean.size());
    if (std_out) {
        Eigen::MatrixXd V = g.L.triangularView<Eigen::Lower>().solve(K_trans.transpose());
        Eigen::VectorXd k_diag = eval_kernel_diag(g.kid, X_test, g.c, g.p1);
        Eigen::VectorXd var =
            (k_diag.array() - V.colwise().squaredNorm().transpose().array()).cwiseMax(0.0) *
            (g.y_std * g.y_std);
        Eigen::VectorXd sd = var.array().sqrt();
        std_out->assign(sd.data(), sd.data() + sd.size());
    }
    return mean_vec;
}

void register_gp(PlatformRegistry *reg)
{
    platform_registry_add(reg, "gp_train", platform_call<train>, false);
    platform_registry_add(reg, "gp_predict", platform_call<predict>, false);
    platform_registry_add(reg, "gp_predict_std", platform_call<predict_std>, false);
}

} // namespace east_ds
