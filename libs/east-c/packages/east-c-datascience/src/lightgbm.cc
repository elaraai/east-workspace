/*
 * The LightGBM family: lightgbm_train_regressor, lightgbm_train_classifier,
 * lightgbm_predict, lightgbm_predict_class, lightgbm_predict_proba and
 * lightgbm_resave on LightGBM's C API, sharing the portable E3LGB001 model
 * blob with east-py-datascience.
 */
#include "blob_codec.h"
#include "internal_models.h"
#include "value_util.h"

#include <LightGBM/c_api.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <locale>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

namespace
{

using namespace east_ds;

constexpr char LGBM_MAGIC[8] = {'E', '3', 'L', 'G', 'B', '0', '0', '1'};
constexpr uint8_t KIND_REGRESSOR = 0;
constexpr uint8_t KIND_CLASSIFIER = 1;

constexpr const char *LEGACY_MESSAGE =
    "the model blob is from before the portable LightGBM form (a cloudpickle); "
    "re-save it once with lightgbm_resave on the python runner";

struct LgbmDataset {
    DatasetHandle h = nullptr;
    ~LgbmDataset()
    {
        if (h) LGBM_DatasetFree(h);
    }
};

struct LgbmBooster {
    BoosterHandle h = nullptr;
    ~LgbmBooster()
    {
        if (h) LGBM_BoosterFree(h);
    }
};

std::string lgbm_last_error()
{
    const char *e = LGBM_GetLastError();
    return e ? e : "unknown LightGBM error";
}

std::string shape_str(const Matrix &X)
{
    return "(" + std::to_string(X.rows) + ", " + std::to_string(X.cols) + ")";
}

struct LgbmParams {
    int n_estimators = 100;
    int max_depth = -1;
    double learning_rate = 0.1;
    int num_leaves = 31;
    int min_child_samples = 20;
    double subsample = 1.0;
    double colsample_bytree = 1.0;
    double reg_alpha = 0.0;
    double reg_lambda = 0.0;
    bool has_seed = false;
    int64_t seed = 0;
    int n_jobs = -1;
};

LgbmParams read_config(EastValue *config, const char *fn)
{
    LgbmParams p;
    if (EastValue *v = some_value(field(config, "n_estimators", fn), fn))
        p.n_estimators = static_cast<int>(as_integer(v, fn));
    if (EastValue *v = some_value(field(config, "max_depth", fn), fn))
        p.max_depth = static_cast<int>(as_integer(v, fn));
    if (EastValue *v = some_value(field(config, "learning_rate", fn), fn))
        p.learning_rate = as_float(v, fn);
    if (EastValue *v = some_value(field(config, "num_leaves", fn), fn))
        p.num_leaves = static_cast<int>(as_integer(v, fn));
    if (EastValue *v = some_value(field(config, "min_child_samples", fn), fn))
        p.min_child_samples = static_cast<int>(as_integer(v, fn));
    if (EastValue *v = some_value(field(config, "subsample", fn), fn))
        p.subsample = as_float(v, fn);
    if (EastValue *v = some_value(field(config, "colsample_bytree", fn), fn))
        p.colsample_bytree = as_float(v, fn);
    if (EastValue *v = some_value(field(config, "reg_alpha", fn), fn))
        p.reg_alpha = as_float(v, fn);
    if (EastValue *v = some_value(field(config, "reg_lambda", fn), fn))
        p.reg_lambda = as_float(v, fn);
    if (EastValue *v = some_value(field(config, "random_state", fn), fn)) {
        p.has_seed = true;
        p.seed = as_integer(v, fn);
    }
    if (EastValue *v = some_value(field(config, "n_jobs", fn), fn))
        p.n_jobs = static_cast<int>(as_integer(v, fn));
    return p;
}

std::string build_param_string(const LgbmParams &p, const std::string &objective, int num_class)
{
    std::ostringstream os;
    os.imbue(std::locale::classic());
    os << std::setprecision(17);
    os << "objective=" << objective << " verbose=-1"
       << " max_depth=" << p.max_depth << " learning_rate=" << p.learning_rate
       << " num_leaves=" << p.num_leaves << " min_data_in_leaf=" << p.min_child_samples
       << " bagging_fraction=" << p.subsample << " feature_fraction=" << p.colsample_bytree
       << " lambda_l1=" << p.reg_alpha << " lambda_l2=" << p.reg_lambda
       << " num_threads=" << (p.n_jobs <= 0 ? 0 : p.n_jobs);
    if (num_class > 2) os << " num_class=" << num_class;
    if (p.has_seed) {
        os << " seed=" << p.seed << " data_random_seed=" << p.seed
           << " feature_fraction_seed=" << p.seed << " bagging_seed=" << p.seed;
    }
    return os.str();
}

std::string save_model_string(BoosterHandle booster, const char *fn)
{
    int64_t out_len = 0;
    std::string buf(65536, '\0');
    if (LGBM_BoosterSaveModelToString(booster, 0, -1, C_API_FEATURE_IMPORTANCE_SPLIT,
                                      static_cast<int64_t>(buf.size()), &out_len, buf.data()) != 0)
        throw Error(msg(fn, "failed to save LightGBM model: " + lgbm_last_error()));
    if (out_len > static_cast<int64_t>(buf.size())) {
        buf.resize(static_cast<size_t>(out_len));
        if (LGBM_BoosterSaveModelToString(booster, 0, -1, C_API_FEATURE_IMPORTANCE_SPLIT, out_len,
                                          &out_len, buf.data()) != 0)
            throw Error(msg(fn, "failed to save LightGBM model: " + lgbm_last_error()));
    }
    if (out_len > 0 && static_cast<size_t>(out_len) <= buf.size()) {
        buf.resize(static_cast<size_t>(out_len));
    }
    while (!buf.empty() && buf.back() == '\0')
        buf.pop_back();
    return buf;
}

std::string train_booster_text(const Matrix &X, const std::vector<float> &labels,
                               const LgbmParams &p, const std::string &objective, int num_class,
                               const char *fn)
{
    std::string params = build_param_string(p, objective, num_class);
    LgbmDataset ds;
    if (LGBM_DatasetCreateFromMat(X.data.data(), C_API_DTYPE_FLOAT64, static_cast<int32_t>(X.rows),
                                  static_cast<int32_t>(X.cols), 1, params.c_str(), nullptr,
                                  &ds.h) != 0)
        throw Error(
            msg(fn, "Training failed with X shape " + shape_str(X) + " - " + lgbm_last_error()));

    if (LGBM_DatasetSetField(ds.h, "label", labels.data(), static_cast<int>(labels.size()),
                             C_API_DTYPE_FLOAT32) != 0)
        throw Error(
            msg(fn, "Training failed with X shape " + shape_str(X) + " - " + lgbm_last_error()));

    LgbmBooster booster;
    if (LGBM_BoosterCreate(ds.h, params.c_str(), &booster.h) != 0)
        throw Error(
            msg(fn, "Training failed with X shape " + shape_str(X) + " - " + lgbm_last_error()));

    for (int iter = 0; iter < p.n_estimators; iter++) {
        int is_finished = 0;
        if (LGBM_BoosterUpdateOneIter(booster.h, &is_finished) != 0)
            throw Error(msg(fn, "Training failed with X shape " + shape_str(X) + " - " +
                                    lgbm_last_error()));
        if (is_finished) break;
    }

    return save_model_string(booster.h, fn);
}

void decode_blob(std::string_view raw, uint8_t expected_kind, std::vector<int64_t> &classes_out,
                 std::string &model_text_out, const char *fn)
{
    if (!has_magic(raw, LGBM_MAGIC)) throw Error(msg(fn, LEGACY_MESSAGE));
    BlobReader r(raw, LGBM_MAGIC, fn);
    uint8_t kind = r.u8();
    classes_out = r.i64_vec();
    model_text_out = r.string();
    r.finish();
    if (kind != expected_kind) {
        throw Error(msg(fn, expected_kind == KIND_REGRESSOR
                                ? "expected a LightGBM regressor blob"
                                : "expected a LightGBM classifier blob"));
    }
}

/* A booster from its model text. The text is the blob's: LightGBM sizes a
 * prediction's rows by the classes the text states and writes as many values
 * a row as the trees an iteration it states, so a text whose two disagree is
 * refused before any prediction reads it. */
LgbmBooster load_booster(const std::string &model_text, const char *fn)
{
    LgbmBooster booster;
    int num_iter = 0;
    if (LGBM_BoosterLoadModelFromString(model_text.c_str(), &num_iter, &booster.h) != 0)
        throw Error(msg(fn, "failed to load LightGBM model: " + lgbm_last_error()));
    int num_class = 0;
    int per_iteration = 0;
    if (LGBM_BoosterGetNumClasses(booster.h, &num_class) != 0 ||
        LGBM_BoosterNumModelPerIteration(booster.h, &per_iteration) != 0)
        throw Error(msg(fn, "failed to load LightGBM model: " + lgbm_last_error()));
    if (per_iteration != num_class)
        throw Error(msg(fn, "corrupted model blob (a model of " + std::to_string(num_class) +
                                " classes that grows " + std::to_string(per_iteration) +
                                " trees an iteration)"));
    return booster;
}

std::vector<double> predict_mat(BoosterHandle booster, const Matrix &X, int &num_class_out,
                                const char *fn)
{
    int n_feat = 0;
    if (LGBM_BoosterGetNumFeature(booster, &n_feat) != 0)
        throw Error(
            msg(fn, "Prediction failed with X shape " + shape_str(X) + " - " + lgbm_last_error()));
    if (static_cast<size_t>(n_feat) != X.cols) {
        throw Error(msg(fn, "Prediction failed with X shape " + shape_str(X) + " - expected " +
                                std::to_string(n_feat) + " features"));
    }
    if (LGBM_BoosterGetNumClasses(booster, &num_class_out) != 0)
        throw Error(
            msg(fn, "Prediction failed with X shape " + shape_str(X) + " - " + lgbm_last_error()));
    if (X.rows == 0) return {};

    std::vector<double> out(X.rows * static_cast<size_t>(std::max(1, num_class_out)));
    int64_t out_len = 0;
    if (LGBM_BoosterPredictForMat(booster, X.data.data(), C_API_DTYPE_FLOAT64,
                                  static_cast<int32_t>(X.rows), static_cast<int32_t>(X.cols), 1,
                                  C_API_PREDICT_NORMAL, 0, -1, "verbose=-1", &out_len,
                                  out.data()) != 0)
        throw Error(
            msg(fn, "Prediction failed with X shape " + shape_str(X) + " - " + lgbm_last_error()));
    out.resize(static_cast<size_t>(out_len));
    return out;
}

EastValue *expect_lgbm_case(EastValue *v, const char *tag, const char *fn)
{
    const char *got = case_of(v, fn);
    if (std::strcmp(got, tag) != 0)
        throw Error(msg(fn, std::string("Expected ") + tag + ", got " + got));
    return payload(v);
}

/* ---- platform functions ----------------------------------------------- */

EvalResult train_regressor(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "lightgbm_train_regressor";
    (void)num_args;
    Matrix X = matrix_floats(args[0], fn);
    std::vector<double> y = vector_floats(args[1], fn);
    if (X.rows != y.size()) {
        throw Error(msg(fn, "X has " + std::to_string(X.rows) + " samples but y has " +
                                std::to_string(y.size()) + " samples"));
    }
    std::string raw = lgbm_train_regressor_bytes(X, y, args[2], fn);
    EastType *payload_t = case_type(output_type, "lightgbm_regressor", fn);
    StructBuilder sb(payload_t, fn);
    sb.set("data", blob(raw.data(), raw.size()));
    sb.set("n_features", east_integer(static_cast<int64_t>(X.cols)));
    return eval_ok(variant(output_type, "lightgbm_regressor", sb.build()));
}

EvalResult train_classifier(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "lightgbm_train_classifier";
    (void)num_args;
    Matrix X = matrix_floats(args[0], fn);
    std::vector<int64_t> y = vector_integers(args[1], fn);
    if (X.rows != y.size()) {
        throw Error(msg(fn, "X has " + std::to_string(X.rows) + " samples but y has " +
                                std::to_string(y.size()) + " samples"));
    }
    std::set<int64_t> uniq(y.begin(), y.end());
    std::vector<int64_t> classes(uniq.begin(), uniq.end());
    if (classes.size() < 2) {
        throw Error(msg(fn, "Training failed with X shape " + shape_str(X) +
                                " - classification requires at least 2 classes"));
    }
    std::map<int64_t, int> idx_of;
    for (size_t i = 0; i < classes.size(); i++)
        idx_of[classes[i]] = static_cast<int>(i);

    std::vector<float> labels(y.size());
    for (size_t i = 0; i < y.size(); i++)
        labels[i] = static_cast<float>(idx_of[y[i]]);

    LgbmParams p = read_config(args[2], fn);
    std::string objective = classes.size() == 2 ? "binary" : "multiclass";
    std::string model_text =
        train_booster_text(X, labels, p, objective, static_cast<int>(classes.size()), fn);

    BlobWriter w(LGBM_MAGIC);
    w.u8(KIND_CLASSIFIER);
    w.i64_vec(classes);
    w.bytes(model_text);

    EastType *payload_t = case_type(output_type, "lightgbm_classifier", fn);
    StructBuilder sb(payload_t, fn);
    sb.set("data", w.to_blob());
    sb.set("n_features", east_integer(static_cast<int64_t>(X.cols)));
    sb.set("n_classes", east_integer(static_cast<int64_t>(classes.size())));
    return eval_ok(variant(output_type, "lightgbm_classifier", sb.build()));
}

EvalResult predict_regressor(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "lightgbm_predict";
    (void)num_args;
    (void)output_type;
    EastValue *p = expect_lgbm_case(args[0], "lightgbm_regressor", fn);
    std::string_view raw = blob_bytes(field(p, "data", fn), fn);
    Matrix X = matrix_floats(args[1], fn);
    std::vector<double> preds = lgbm_predict_bytes(raw, X, fn);
    return eval_ok(float_vector(preds));
}

std::vector<double> predict_proba_impl(EastValue *model_blob, const Matrix &X,
                                       std::vector<int64_t> &classes_out, const char *fn)
{
    EastValue *p = expect_lgbm_case(model_blob, "lightgbm_classifier", fn);
    std::string_view raw = blob_bytes(field(p, "data", fn), fn);
    std::string model_text;
    decode_blob(raw, KIND_CLASSIFIER, classes_out, model_text, fn);
    LgbmBooster booster = load_booster(model_text, fn);

    int num_class = 0;
    std::vector<double> out = predict_mat(booster.h, X, num_class, fn);
    size_t C = classes_out.size();
    if (C < 2 ||
        !((C == 2 && num_class == 1) || (num_class > 0 && static_cast<size_t>(num_class) == C))) {
        throw Error(msg(fn, "corrupted LightGBM classifier blob: class count mismatch"));
    }
    if (X.rows == 0) return {};

    const size_t expected_out = checked_mul(X.rows, static_cast<size_t>(num_class), fn);
    if (out.size() != expected_out) {
        throw Error(msg(fn, "corrupted LightGBM classifier output size"));
    }
    if (C == 2 && num_class == 1) {
        std::vector<double> proba(checked_mul(X.rows, 2, fn));
        for (size_t i = 0; i < X.rows; i++) {
            double p1 = out[i];
            proba[i * 2] = 1.0 - p1;
            proba[i * 2 + 1] = p1;
        }
        return proba;
    }
    return out;
}

EvalResult predict_class(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "lightgbm_predict_class";
    (void)num_args;
    (void)output_type;
    Matrix X = matrix_floats(args[1], fn);
    std::vector<int64_t> classes;
    std::vector<double> proba = predict_proba_impl(args[0], X, classes, fn);
    size_t C = classes.size();
    std::vector<int64_t> preds(X.rows);
    for (size_t i = 0; i < X.rows; i++) {
        size_t best = 0;
        double best_p = proba[i * C];
        for (size_t c = 1; c < C; c++) {
            if (proba[i * C + c] > best_p) {
                best_p = proba[i * C + c];
                best = c;
            }
        }
        preds[i] = classes[best];
    }
    return eval_ok(integer_vector(preds));
}

EvalResult predict_proba(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "lightgbm_predict_proba";
    (void)num_args;
    (void)output_type;
    Matrix X = matrix_floats(args[1], fn);
    std::vector<int64_t> classes;
    std::vector<double> proba = predict_proba_impl(args[0], X, classes, fn);
    return eval_ok(float_matrix(X.rows, classes.size(), proba));
}

EvalResult resave(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "lightgbm_resave";
    (void)num_args;
    const char *tag = case_of(args[0], fn);
    EastValue *p = payload(args[0]);
    std::string_view raw = blob_bytes(field(p, "data", fn), fn);
    if (!has_magic(raw, LGBM_MAGIC)) throw Error(msg(fn, LEGACY_MESSAGE));

    std::vector<int64_t> classes;
    std::string model_text;
    if (std::strcmp(tag, "lightgbm_regressor") == 0) {
        decode_blob(raw, KIND_REGRESSOR, classes, model_text, fn);
        LgbmBooster b = load_booster(model_text, fn);
        std::string canonical = save_model_string(b.h, fn);
        BlobWriter w(LGBM_MAGIC);
        w.u8(KIND_REGRESSOR);
        w.i64_vec({});
        w.bytes(canonical);
        EastType *pt = case_type(output_type, "lightgbm_regressor", fn);
        StructBuilder sb(pt, fn);
        sb.set("data", w.to_blob());
        sb.set("n_features", east_integer(as_integer(field(p, "n_features", fn), fn)));
        return eval_ok(variant(output_type, "lightgbm_regressor", sb.build()));
    }
    if (std::strcmp(tag, "lightgbm_classifier") == 0) {
        decode_blob(raw, KIND_CLASSIFIER, classes, model_text, fn);
        LgbmBooster b = load_booster(model_text, fn);
        std::string canonical = save_model_string(b.h, fn);
        BlobWriter w(LGBM_MAGIC);
        w.u8(KIND_CLASSIFIER);
        w.i64_vec(classes);
        w.bytes(canonical);
        EastType *pt = case_type(output_type, "lightgbm_classifier", fn);
        StructBuilder sb(pt, fn);
        sb.set("data", w.to_blob());
        sb.set("n_features", east_integer(as_integer(field(p, "n_features", fn), fn)));
        sb.set("n_classes", east_integer(as_integer(field(p, "n_classes", fn), fn)));
        return eval_ok(variant(output_type, "lightgbm_classifier", sb.build()));
    }
    throw Error(msg(fn, std::string("unexpected model blob case '") + tag + "'"));
}

} // namespace

namespace east_ds
{

std::string lgbm_train_regressor_bytes(const Matrix &X, const std::vector<double> &y,
                                       EastValue *config, const char *fn)
{
    std::vector<float> labels(y.size());
    for (size_t i = 0; i < y.size(); i++)
        labels[i] = static_cast<float>(y[i]);
    LgbmParams p = read_config(config, fn);
    std::string model_text = train_booster_text(X, labels, p, "regression", 1, fn);
    BlobWriter w(LGBM_MAGIC);
    w.u8(KIND_REGRESSOR);
    w.i64_vec({});
    w.bytes(model_text);
    return w.str();
}

std::vector<double> lgbm_predict_bytes(std::string_view raw, const Matrix &X, const char *fn)
{
    std::vector<int64_t> classes;
    std::string model_text;
    decode_blob(raw, KIND_REGRESSOR, classes, model_text, fn);
    LgbmBooster booster = load_booster(model_text, fn);
    int num_class = 0;
    return predict_mat(booster.h, X, num_class, fn);
}

void register_lightgbm(PlatformRegistry *reg)
{
    platform_registry_add(reg, "lightgbm_train_regressor", platform_call<train_regressor>, false);
    platform_registry_add(reg, "lightgbm_train_classifier", platform_call<train_classifier>, false);
    platform_registry_add(reg, "lightgbm_predict", platform_call<predict_regressor>, false);
    platform_registry_add(reg, "lightgbm_predict_class", platform_call<predict_class>, false);
    platform_registry_add(reg, "lightgbm_predict_proba", platform_call<predict_proba>, false);
    platform_registry_add(reg, "lightgbm_resave", platform_call<resave>, false);
}

} // namespace east_ds
