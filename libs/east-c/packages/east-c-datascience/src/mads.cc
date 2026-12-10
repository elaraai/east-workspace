/*
 * MADS derivative-free blackbox optimization (`mads_optimize`) on upstream
 * NOMAD 4 (dynamically linked `libnomad.so`, LGPL-3.0), mirroring
 * `east_py_datascience.mads.mads` and `PyNomad.optimize`.
 */
#include "value_util.h"

#include "Algos/EvcInterface.hpp"
#include "Algos/MainStep.hpp"
#include "Cache/CacheBase.hpp"
#include "Eval/Evaluator.hpp"
#include "Math/ArrayOfDouble.hpp"
#include "Math/Point.hpp"
#include "Math/RNG.hpp"
#include "Param/AllParameters.hpp"
#include "Type/ComputeType.hpp"
#include "Type/EvalType.hpp"

#include <cmath>
#include <cstdint>
#include <cstring>
#include <iomanip>
#include <limits>
#include <locale>
#include <memory>
#include <mutex>
#include <sstream>
#include <string>
#include <vector>

extern "C" {
EvalResult east_call(struct EastCompiledFn *fn, EastValue **args, size_t num_args);
}

namespace
{

using namespace east_ds;

struct EastCompiledFn *as_function(EastValue *v, const char *fn)
{
    if (!v || v->kind != EAST_VAL_FUNCTION || !v->data.function.compiled)
        throw Error(msg(fn, "expected a Function"));
    return v->data.function.compiled;
}

std::string direction_name(EastValue *dir_variant, const char *fn)
{
    const char *tag = case_of(dir_variant, fn);
    if (std::strcmp(tag, "ortho_2n") == 0) return "ORTHO 2N";
    if (std::strcmp(tag, "ortho_n_plus_1") == 0) return "ORTHO N+1 NEG";
    if (std::strcmp(tag, "lt_2n") == 0) return "QR 2N";
    if (std::strcmp(tag, "single") == 0) return "SINGLE";
    return "ORTHO 2N";
}

std::string format_double(double v)
{
    std::ostringstream oss;
    oss.imbue(std::locale::classic());
    oss << std::setprecision(17) << v;
    return oss.str();
}

/* Always reset NOMAD's process-global components between optimization runs,
 * including on exception exits. */
struct NomadResetGuard {
    ~NomadResetGuard()
    {
        NOMAD::MainStep::resetComponentsBetweenOptimization();
    }
};

struct FailureCapture {
    bool failed = false;
    std::string message;
};

/* NOMAD Evaluator bridging blackbox point evaluations to East closures. */
class EastMadsEvaluator final : public NOMAD::Evaluator
{
  public:
    EastMadsEvaluator(std::shared_ptr<NOMAD::EvalParameters> eval_params,
                      struct EastCompiledFn *objective,
                      const std::vector<struct EastCompiledFn *> &constraints,
                      FailureCapture *failure, const char *fn)
        : NOMAD::Evaluator(std::move(eval_params), NOMAD::EvalType::BB), objective_(objective),
          constraints_(constraints), failure_(failure), fn_(fn)
    {
    }

    std::vector<bool> eval_block(NOMAD::Block &block, const NOMAD::Double & /*hMax*/,
                                 std::vector<bool> &count_eval) const override
    {
        const size_t n_pts = block.size();
        std::vector<bool> eval_ok(n_pts, false);
        count_eval.assign(n_pts, false);

        for (size_t k = 0; k < n_pts; k++) {
            if (failure_->failed) {
                eval_ok[k] = false;
                count_eval[k] = false;
                continue;
            }
            NOMAD::EvalPointPtr x_ptr = block[k];
            const size_t dim = x_ptr->size();
            ValuePtr xv(east_vector_new_uninit(&east_float_type, dim));
            if (!xv) {
                failure_->failed = true;
                failure_->message = msg(fn_, "out of memory");
                NOMAD::Step::setUserTerminate();
                eval_ok[k] = false;
                count_eval[k] = true;
                continue;
            }
            double *buf = static_cast<double *>(xv.get()->data.vector.data);
            for (size_t i = 0; i < dim; i++) {
                buf[i] = (*x_ptr)[i].todouble();
            }

            std::ostringstream bbo;
            bbo.imbue(std::locale::classic());
            bbo << std::setprecision(17);
            bool ok = true;

            auto call_one = [&](struct EastCompiledFn *closure, bool prepend_space) {
                EastValue *argv[1] = {xv.get()};
                EvalResultGuard rg(east_call(closure, argv, 1));
                if (rg.res.status == EVAL_ERROR) {
                    failure_->failed = true;
                    failure_->message =
                        rg.res.error_message ? rg.res.error_message : "MADS callback failed";
                    NOMAD::Step::setUserTerminate();
                    ok = false;
                    return;
                }
                if (!rg.res.value || rg.res.value->kind != EAST_VAL_FLOAT) {
                    failure_->failed = true;
                    failure_->message = msg(fn_, "expected a Float from MADS callback");
                    NOMAD::Step::setUserTerminate();
                    ok = false;
                    return;
                }
                double val = rg.res.value->data.float64;
                if (prepend_space) bbo << ' ';
                if (std::isnan(val)) {
                    ok = false;
                    return;
                }
                bbo << val;
            };

            call_one(objective_, false);
            for (size_t c = 0; ok && c < constraints_.size(); c++) {
                call_one(constraints_[c], true);
            }

            if (ok) {
                x_ptr->setBBO(bbo.str());
                eval_ok[k] = true;
            } else {
                eval_ok[k] = false;
            }
            count_eval[k] = true;
        }
        return eval_ok;
    }

  private:
    struct EastCompiledFn *objective_;
    const std::vector<struct EastCompiledFn *> &constraints_;
    FailureCapture *failure_;
    const char *fn_;
};

EvalResult mads_optimize(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "mads_optimize";
    (void)num_args;

    struct EastCompiledFn *objective = as_function(args[0], fn);
    std::vector<double> x0_vec = vector_floats(args[1], fn);
    EastValue *bounds = args[2];
    std::vector<double> lb_vec = vector_floats(field(bounds, "lower", fn), fn);
    std::vector<double> ub_vec = vector_floats(field(bounds, "upper", fn), fn);

    const size_t dim = x0_vec.size();
    if (dim == 0) throw Error(msg(fn, "x0 must be non-empty"));
    if (lb_vec.size() != dim || ub_vec.size() != dim)
        throw Error(msg(fn, "bounds lower and upper must match x0 length"));
    for (size_t i = 0; i < dim; i++) {
        if (!std::isfinite(x0_vec[i])) throw Error(msg(fn, "x0 values must be finite"));
        if (std::isnan(lb_vec[i]) || std::isnan(ub_vec[i]))
            throw Error(msg(fn, "bounds must not be NaN"));
        if (std::isinf(lb_vec[i]) && lb_vec[i] > 0)
            throw Error(msg(fn, "lower bound cannot be +inf"));
        if (std::isinf(ub_vec[i]) && ub_vec[i] < 0)
            throw Error(msg(fn, "upper bound cannot be -inf"));
        if (lb_vec[i] > ub_vec[i]) throw Error(msg(fn, "lower bound must not exceed upper bound"));
    }

    std::vector<struct EastCompiledFn *> constraint_fns;
    std::string bb_output_type = "OBJ";
    if (EastValue *c_arr = some_value(args[3], fn)) {
        const size_t nc = length(c_arr, fn);
        constraint_fns.reserve(nc);
        for (size_t i = 0; i < nc; i++) {
            EastValue *cv = at(c_arr, i);
            const char *kind = case_of(cv, fn);
            bb_output_type += (std::strcmp(kind, "eb") == 0) ? " EB" : " PB";
            constraint_fns.push_back(as_function(payload(cv), fn));
        }
    }

    EastValue *cfg = args[4];
    int64_t max_bb_eval = 100;
    if (EastValue *v = some_value(field(cfg, "max_bb_eval", fn), fn))
        max_bb_eval = as_integer(v, fn);
    int64_t display_degree = 0;
    if (EastValue *v = some_value(field(cfg, "display_degree", fn), fn))
        display_degree = as_integer(v, fn);

    std::vector<std::string> param_lines;
    param_lines.push_back("DIMENSION " + std::to_string(dim));
    param_lines.push_back("BB_OUTPUT_TYPE " + bb_output_type);
    param_lines.push_back("MAX_BB_EVAL " + std::to_string(max_bb_eval));
    param_lines.push_back("DISPLAY_DEGREE " + std::to_string(display_degree));
    param_lines.push_back("NB_THREADS_PARALLEL_EVAL 1");

    if (EastValue *v = some_value(field(cfg, "direction_type", fn), fn)) {
        param_lines.push_back("DIRECTION_TYPE " + direction_name(v, fn));
    }
    if (EastValue *v = some_value(field(cfg, "initial_mesh_size", fn), fn)) {
        param_lines.push_back("INITIAL_MESH_SIZE * " + format_double(as_float(v, fn)));
    }
    if (EastValue *v = some_value(field(cfg, "min_mesh_size", fn), fn)) {
        param_lines.push_back("MIN_MESH_SIZE * " + format_double(as_float(v, fn)));
    }
    if (EastValue *v = some_value(field(cfg, "seed", fn), fn)) {
        param_lines.push_back("SEED " + std::to_string(as_integer(v, fn)));
    }

    // NOMAD maintains process-global cache / evaluator / RNG singletons.
    static std::mutex nomad_mutex;
    std::lock_guard<std::mutex> lock(nomad_mutex);
    NomadResetGuard reset_guard;

    auto all_params = std::make_shared<NOMAD::AllParameters>();
    NOMAD::Point px0(dim);
    NOMAD::ArrayOfDouble plb(dim);
    NOMAD::ArrayOfDouble pub(dim);
    for (size_t i = 0; i < dim; i++) {
        px0[i] = x0_vec[i];
        if (std::isfinite(lb_vec[i])) plb[i] = lb_vec[i];
        if (std::isfinite(ub_vec[i])) pub[i] = ub_vec[i];
    }
    all_params->setAttributeValue("X0", px0);
    all_params->setAttributeValue("LOWER_BOUND", plb);
    all_params->setAttributeValue("UPPER_BOUND", pub);

    NOMAD::RNG::resetPrivateSeedToDefault();
    for (const std::string &line : param_lines) {
        all_params->readParamLine(line);
    }
    all_params->checkAndComply();

    FailureCapture failure;
    NOMAD::MainStep main_step;
    main_step.setAllParameters(all_params);
    auto evaluator = std::make_unique<EastMadsEvaluator>(all_params->getEvalParams(), objective,
                                                         constraint_fns, &failure, fn);
    main_step.addEvaluator(std::move(evaluator));

    main_step.start();
    main_step.run();
    main_step.end();

    if (failure.failed) {
        throw Error(failure.message);
    }

    const size_t nb_evals = NOMAD::EvcInterface::getEvaluatorControl()->getBbEval();
    const auto h_norm_type = all_params->getAttributeValue<NOMAD::HNormType>("H_NORM");
    const NOMAD::FHComputeType compute_type = {NOMAD::EvalType::BB,
                                               {NOMAD::ComputeType::STANDARD, h_norm_type}};

    std::vector<NOMAD::EvalPoint> feas_list;
    std::vector<NOMAD::EvalPoint> infeas_list;
    const size_t nb_feas =
        NOMAD::CacheBase::getInstance()->findBestFeas(feas_list, NOMAD::Point(), compute_type);
    const size_t nb_infeas = NOMAD::CacheBase::getInstance()->findBestInf(
        infeas_list, NOMAD::INF, NOMAD::Point(), compute_type);

    std::vector<double> x_best = x0_vec;
    double f_best = std::numeric_limits<double>::infinity();

    const NOMAD::EvalPoint *chosen = nullptr;
    if (nb_feas > 0) {
        chosen = &feas_list[0];
    } else if (nb_infeas > 0) {
        chosen = &infeas_list[0];
    }
    if (chosen != nullptr) {
        const NOMAD::Double f_val = chosen->getF(compute_type);
        if (f_val.isDefined()) f_best = f_val.todouble();
        x_best.resize(chosen->size());
        for (size_t i = 0; i < chosen->size(); i++) {
            x_best[i] = (*chosen)[i].todouble();
        }
    }

    const int run_flag = main_step.getRunFlag();
    const bool success = (nb_feas > 0) && (run_flag >= 0) && std::isfinite(f_best);

    StructBuilder sb(output_type, fn);
    sb.set("x_best", float_vector(x_best));
    sb.set("f_best", east_float(f_best));
    sb.set("bb_eval", east_integer(static_cast<int64_t>(nb_evals)));
    sb.set("success", east_boolean(success));
    return eval_ok(sb.build());
}

} // namespace

namespace east_ds
{

void register_mads(PlatformRegistry *reg)
{
    platform_registry_add(reg, "mads_optimize", platform_call<mads_optimize>, false);
}

} // namespace east_ds
