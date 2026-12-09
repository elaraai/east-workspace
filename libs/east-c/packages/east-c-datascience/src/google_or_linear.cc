/*
 * google_or_linear_solve: linear and mixed-integer programs on OR-Tools'
 * MPSolver (Glop, SCIP, HiGHS), built straight from the East model — the
 * same backend ids as east-py-datascience's, so a model solves on the same
 * solver on either runner.
 */
#include "google_or.h"

#include "ortools/linear_solver/linear_solver.h"
#include "ortools/math_opt/cpp/math_opt.h"

#include <cmath>
#include <limits>
#include <memory>
#include <optional>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace
{

using namespace east_ds;
using operations_research::MPConstraint;
using operations_research::MPObjective;
using operations_research::MPSolver;
using operations_research::MPSolverParameters;
using operations_research::MPVariable;

const char *const FN = "google_or_linear_solve";

/* The backend: the config's choice, else SCIP for a model with an integer
 * variable and Glop for a pure LP (east-py-datascience's rule). */
std::string solver_id(EastValue *solver_opt, bool has_integers)
{
    if (solver_opt) {
        const char *tag = case_of(solver_opt, FN);
        if (std::strcmp(tag, "glop") == 0) return "GLOP_LINEAR_PROGRAMMING";
        if (std::strcmp(tag, "scip") == 0) return "SCIP_MIXED_INTEGER_PROGRAMMING";
        if (std::strcmp(tag, "highs") == 0) return "HIGHS_MIXED_INTEGER_PROGRAMMING";
    }
    return has_integers ? "SCIP_MIXED_INTEGER_PROGRAMMING" : "GLOP_LINEAR_PROGRAMMING";
}

const char *status_tag(MPSolver::ResultStatus st)
{
    switch (st) {
    case MPSolver::OPTIMAL:
        return "optimal";
    case MPSolver::FEASIBLE:
        return "feasible";
    case MPSolver::INFEASIBLE:
        return "infeasible";
    default:
        return "not_solved";
    }
}

EvalResult linear_solve(EastValue **args, size_t num_args, EastType *out)
{
    if (num_args != 2) throw Error(msg(FN, "takes a model and a config"));
    Clock::time_point t0 = now();
    EastValue *model = args[0];
    EastValue *config = args[1];
    EastType *status_t = field_type(out, "status", FN);
    EastType *objective_t = field_type(out, "objective_value", FN);
    EastType *assignments_t = field_type(out, "assignments", FN);

    EastValue *variables = field(model, "variables", FN);
    size_t num_vars = length(variables, FN);
    bool has_integers = false;
    for (size_t i = 0; i < num_vars; i++)
        if (as_boolean(field(at(variables, i), "is_integer", FN), FN)) has_integers = true;

    std::string id = solver_id(some_value(field(config, "solver", FN), FN), has_integers);
    std::unique_ptr<MPSolver> solver(MPSolver::CreateSolver(id));
    if (!solver) {
        StructBuilder r(out, FN);
        r.set("status", status(status_t, "model_invalid"));
        r.set("objective_value", none(objective_t));
        r.set("assignments", dict(assignments_t, FN));
        r.set("build_time", east_float(seconds_since(t0)));
        r.set("solve_time", east_float(0.0));
        r.set("wall_time", east_float(seconds_since(t0)));
        return eval_ok(r.build());
    }

    /* The variables, by name: a name declared twice is its last declaration. */
    std::unordered_map<std::string, MPVariable *> vars;
    vars.reserve(num_vars);
    for (size_t i = 0; i < num_vars; i++) {
        EastValue *v = at(variables, i);
        std::string name(as_string(field(v, "name", FN), FN));
        double lb = as_float(field(v, "lower_bound", FN), FN);
        double ub = as_float(field(v, "upper_bound", FN), FN);
        bool is_int = as_boolean(field(v, "is_integer", FN), FN);
        vars[name] = is_int ? solver->MakeIntVar(lb, ub, name) : solver->MakeNumVar(lb, ub, name);
    }
    auto lookup = [&](EastValue *name_value) -> MPVariable * {
        std::string name(as_string(name_value, FN));
        auto it = vars.find(name);
        if (it == vars.end()) throw Error(msg(FN, "unknown variable '" + name + "'"));
        return it->second;
    };

    EastValue *constraints = field(model, "constraints", FN);
    for (size_t i = 0, n = length(constraints, FN); i < n; i++) {
        EastValue *c = at(constraints, i);
        MPConstraint *ct = solver->MakeRowConstraint(as_float(field(c, "lower_bound", FN), FN),
                                                     as_float(field(c, "upper_bound", FN), FN));
        EastValue *terms = field(c, "terms", FN);
        for (size_t j = 0, m = length(terms, FN); j < m; j++) {
            EastValue *term = at(terms, j);
            ct->SetCoefficient(lookup(field(term, "var", FN)),
                               as_float(field(term, "coeff", FN), FN));
        }
    }

    EastValue *objective_data = field(model, "objective", FN);
    MPObjective *objective = solver->MutableObjective();
    EastValue *objective_terms = field(objective_data, "terms", FN);
    for (size_t j = 0, m = length(objective_terms, FN); j < m; j++) {
        EastValue *term = at(objective_terms, j);
        objective->SetCoefficient(lookup(field(term, "var", FN)),
                                  as_float(field(term, "coeff", FN), FN));
    }
    if (as_boolean(field(objective_data, "maximize", FN), FN))
        objective->SetMaximization();
    else
        objective->SetMinimization();

    if (EastValue *max_time = some_value(field(config, "max_time_seconds", FN), FN))
        solver->SetTimeLimit(
            absl::Milliseconds(static_cast<int64_t>(as_float(max_time, FN) * 1000.0)));

    /* The MIP gap is a solve parameter; a pure-LP backend ignores it. */
    MPSolverParameters params;
    if (EastValue *gap = some_value(field(config, "relative_gap_limit", FN), FN))
        params.SetDoubleParam(MPSolverParameters::RELATIVE_MIP_GAP, as_float(gap, FN));

    /* A partial hint: unknown names skipped, a name given twice collapsed to
     * its last value. Only SCIP takes one (OR-Tools 9.15's HiGHS interface
     * faults on a hint; Glop has no use for one). */
    if (EastValue *hints = some_value(field(config, "hints", FN), FN);
        hints && id.rfind("SCIP", 0) == 0) {
        std::vector<std::pair<std::string, double> > order;
        std::unordered_map<std::string, size_t> index;
        for (size_t i = 0, n = length(hints, FN); i < n; i++) {
            EastValue *h = at(hints, i);
            std::string name(as_string(field(h, "var", FN), FN));
            double value = as_float(field(h, "value", FN), FN);
            auto it = index.find(name);
            if (it == index.end()) {
                index[name] = order.size();
                order.emplace_back(name, value);
            } else {
                order[it->second].second = value;
            }
        }
        std::vector<std::pair<const MPVariable *, double> > hint;
        for (const auto &[name, value] : order) {
            auto it = vars.find(name);
            if (it != vars.end()) hint.emplace_back(it->second, value);
        }
        if (!hint.empty()) solver->SetHint(std::move(hint));
    }

    /* The build ends where the solver starts. */
    double build_time = seconds_since(t0);
    Clock::time_point t1 = now();
    MPSolver::ResultStatus result_status = solver->Solve(params);
    double solve_time = seconds_since(t1);

    EastValue *assignments = dict(assignments_t, FN);
    EastValue *objective_value = nullptr;
    if (result_status == MPSolver::OPTIMAL || result_status == MPSolver::FEASIBLE) {
        for (const auto &[name, var] : vars)
            dict_put(assignments, string(name), east_float(var->solution_value()));
        objective_value = some(objective_t, east_float(objective->Value()));
    } else {
        objective_value = none(objective_t);
    }

    StructBuilder r(out, FN);
    r.set("status", status(status_t, status_tag(result_status)));
    r.set("objective_value", objective_value);
    r.set("assignments", assignments);
    r.set("build_time", east_float(build_time));
    r.set("solve_time", east_float(solve_time));
    double wall_time = seconds_since(t0);
    r.set("wall_time", east_float(wall_time));
    note_bridge(FN, build_time, wall_time - build_time - solve_time);
    return eval_ok(r.build());
}

/* The columnar form: the same solve, the model built from the vectors. */
EvalResult linear_solve_columns(EastValue **args, size_t num_args, EastType *out)
{
    const char *fn = "google_or_linear_solve_columns";
    if (num_args != 2) throw Error(msg(fn, "takes a model and a config"));
    Clock::time_point t0 = now();
    EastValue *model = args[0];
    EastValue *config = args[1];
    EastType *status_t = field_type(out, "status", fn);
    EastType *objective_t = field_type(out, "objective_value", fn);

    std::vector<double> var_lower = vector_floats(field(model, "var_lower", fn), fn);
    std::vector<double> var_upper = vector_floats(field(model, "var_upper", fn), fn);
    std::vector<bool> var_integer = vector_booleans(field(model, "var_integer", fn), fn);
    std::vector<double> row_lower = vector_floats(field(model, "row_lower", fn), fn);
    std::vector<double> row_upper = vector_floats(field(model, "row_upper", fn), fn);
    std::vector<int64_t> row_ptr = vector_integers(field(model, "row_ptr", fn), fn);
    std::vector<int64_t> col_ix = vector_integers(field(model, "col_ix", fn), fn);
    std::vector<double> coeff = vector_floats(field(model, "coeff", fn), fn);
    std::vector<double> objective = vector_floats(field(model, "objective", fn), fn);
    bool maximize = as_boolean(field(model, "maximize", fn), fn);

    size_t n_vars = var_lower.size();
    if (var_upper.size() != n_vars || var_integer.size() != n_vars || objective.size() != n_vars)
        throw Error(msg(fn, "var_lower, var_upper, var_integer and objective must have one entry "
                            "per variable; got " +
                                std::to_string(n_vars) + ", " + std::to_string(var_upper.size()) +
                                ", " + std::to_string(var_integer.size()) + " and " +
                                std::to_string(objective.size())));
    size_t n_rows = row_lower.size();
    if (row_upper.size() != n_rows)
        throw Error(msg(fn, "row_lower has " + std::to_string(n_rows) +
                                " entries but row_upper has " + std::to_string(row_upper.size())));
    check_rows(fn, n_vars, row_ptr, col_ix, coeff.size(), n_rows);

    bool has_integers = false;
    for (bool b : var_integer)
        has_integers = has_integers || b;
    std::string id = solver_id(some_value(field(config, "solver", fn), fn), has_integers);
    std::unique_ptr<MPSolver> solver(MPSolver::CreateSolver(id));
    if (!solver) {
        StructBuilder r(out, fn);
        r.set("status", status(status_t, "model_invalid"));
        r.set("objective_value", none(objective_t));
        r.set("values", float_vector({}));
        r.set("build_time", east_float(seconds_since(t0)));
        r.set("solve_time", east_float(0.0));
        r.set("wall_time", east_float(seconds_since(t0)));
        return eval_ok(r.build());
    }

    std::vector<MPVariable *> vars(n_vars);
    for (size_t i = 0; i < n_vars; i++)
        vars[i] = var_integer[i] ? solver->MakeIntVar(var_lower[i], var_upper[i], "")
                                 : solver->MakeNumVar(var_lower[i], var_upper[i], "");
    for (size_t r = 0; r < n_rows; r++) {
        MPConstraint *ct = solver->MakeRowConstraint(row_lower[r], row_upper[r]);
        for (int64_t k = row_ptr[r]; k < row_ptr[r + 1]; k++)
            ct->SetCoefficient(vars[static_cast<size_t>(col_ix[static_cast<size_t>(k)])],
                               coeff[static_cast<size_t>(k)]);
    }
    MPObjective *obj = solver->MutableObjective();
    for (size_t i = 0; i < n_vars; i++)
        if (objective[i] != 0.0) obj->SetCoefficient(vars[i], objective[i]);
    if (maximize)
        obj->SetMaximization();
    else
        obj->SetMinimization();

    if (EastValue *max_time = some_value(field(config, "max_time_seconds", fn), fn))
        solver->SetTimeLimit(
            absl::Milliseconds(static_cast<int64_t>(as_float(max_time, fn) * 1000.0)));
    MPSolverParameters params;
    if (EastValue *gap = some_value(field(config, "relative_gap_limit", fn), fn))
        params.SetDoubleParam(MPSolverParameters::RELATIVE_MIP_GAP, as_float(gap, fn));

    /* A partial hint by index: an index outside the model dropped, one given
     * twice kept at its last value; SCIP alone takes one. */
    if (EastValue *hints = some_value(field(config, "hints", fn), fn);
        hints && id.rfind("SCIP", 0) == 0) {
        std::vector<int64_t> index = vector_integers(field(hints, "index", fn), fn);
        std::vector<double> value = vector_floats(field(hints, "value", fn), fn);
        std::vector<std::pair<const MPVariable *, double> > hint;
        std::unordered_map<int64_t, size_t> at;
        for (size_t k = 0; k < index.size() && k < value.size(); k++) {
            if (index[k] < 0 || index[k] >= static_cast<int64_t>(n_vars)) continue;
            auto it = at.find(index[k]);
            if (it == at.end()) {
                at[index[k]] = hint.size();
                hint.emplace_back(vars[static_cast<size_t>(index[k])], value[k]);
            } else {
                hint[it->second].second = value[k];
            }
        }
        if (!hint.empty()) solver->SetHint(std::move(hint));
    }

    double build_time = seconds_since(t0);
    Clock::time_point t1 = now();
    MPSolver::ResultStatus result_status = solver->Solve(params);
    double solve_time = seconds_since(t1);

    std::vector<double> values;
    EastValue *objective_value = nullptr;
    if (result_status == MPSolver::OPTIMAL || result_status == MPSolver::FEASIBLE) {
        values.resize(n_vars);
        for (size_t i = 0; i < n_vars; i++)
            values[i] = vars[i]->solution_value();
        objective_value = some(objective_t, east_float(obj->Value()));
    } else {
        objective_value = none(objective_t);
    }

    StructBuilder r(out, fn);
    r.set("status", status(status_t, status_tag(result_status)));
    r.set("objective_value", objective_value);
    r.set("values", float_vector(values));
    r.set("build_time", east_float(build_time));
    r.set("solve_time", east_float(solve_time));
    double wall_time = seconds_since(t0);
    r.set("wall_time", east_float(wall_time));
    note_bridge(fn, build_time, wall_time - build_time - solve_time);
    return eval_ok(r.build());
}

/* ── MathOpt dual-capable linear / MIP solvers ───────────────────────── */

namespace math_opt = operations_research::math_opt;

constexpr double COEFF_EPS = 1e-12;

double clamp_mathopt_bound(double val)
{
    if (std::isinf(val))
        return val < 0.0 ? -std::numeric_limits<double>::infinity()
                         : std::numeric_limits<double>::infinity();
    return val;
}

std::pair<math_opt::SolverType, math_opt::SolverType>
select_mathopt_solvers(EastValue *solver_opt, bool has_integers, const char *fn)
{
    math_opt::SolverType primary = math_opt::SolverType::kHighs;
    if (solver_opt) {
        const char *tag = case_of(solver_opt, fn);
        if (std::strcmp(tag, "highs") == 0)
            primary = math_opt::SolverType::kHighs;
        else if (std::strcmp(tag, "glop") == 0)
            primary = has_integers ? math_opt::SolverType::kGscip : math_opt::SolverType::kGlop;
        else if (std::strcmp(tag, "scip") == 0)
            primary = math_opt::SolverType::kGscip;
    }

    math_opt::SolverType fallback;
    if (has_integers) {
        fallback = (primary != math_opt::SolverType::kGscip) ? math_opt::SolverType::kGscip
                                                             : math_opt::SolverType::kHighs;
    } else {
        fallback = (primary != math_opt::SolverType::kGlop) ? math_opt::SolverType::kGlop
                                                            : math_opt::SolverType::kHighs;
    }
    return {primary, fallback};
}

const char *map_mathopt_termination(math_opt::TerminationReason reason)
{
    switch (reason) {
    case math_opt::TerminationReason::kOptimal:
        return "optimal";
    case math_opt::TerminationReason::kFeasible:
        return "feasible";
    case math_opt::TerminationReason::kInfeasible:
        return "infeasible";
    default:
        return "not_solved";
    }
}

bool is_solved_status(const char *st)
{
    return std::strcmp(st, "optimal") == 0 || std::strcmp(st, "feasible") == 0;
}

math_opt::SolveParameters build_mathopt_solve_params(std::optional<double> time_limit_s,
                                                     std::optional<double> rel_gap,
                                                     bool disable_presolve)
{
    math_opt::SolveParameters sp;
    if (disable_presolve) sp.presolve = math_opt::Emphasis::kOff;
    if (time_limit_s && *time_limit_s > 0.0) sp.time_limit = absl::Seconds(*time_limit_s);
    if (rel_gap) sp.relative_gap_tolerance = *rel_gap;
    return sp;
}

struct MathOptRunOutcome {
    std::optional<math_opt::SolveResult> result;
    const char *status = "not_solved";
    bool used_fallback = false;
    double solve_time = 0.0;
};

std::pair<std::optional<math_opt::SolveResult>, const char *>
mathopt_solve_once(const math_opt::Model &model, math_opt::SolverType solver_type,
                   const math_opt::SolveParameters &sp,
                   const math_opt::ModelSolveParameters &model_params, double &elapsed_out)
{
    Clock::time_point t0 = now();
    math_opt::SolveArguments args;
    args.parameters = sp;
    args.model_parameters = model_params;
    absl::StatusOr<math_opt::SolveResult> res = math_opt::Solve(model, solver_type, args);
    elapsed_out = seconds_since(t0);
    if (!res.ok()) return {std::nullopt, "not_solved"};
    const char *st = map_mathopt_termination(res->termination.reason);
    return {std::move(*res), st};
}

MathOptRunOutcome run_mathopt_with_duals(const math_opt::Model &model, bool has_integers,
                                         math_opt::SolverType primary_solver,
                                         math_opt::SolverType fallback_solver,
                                         std::optional<double> time_limit,
                                         std::optional<double> rel_gap,
                                         const math_opt::ModelSolveParameters &model_params)
{
    MathOptRunOutcome out;
    math_opt::SolveParameters sp_default = build_mathopt_solve_params(time_limit, rel_gap, false);
    double dt = 0.0;
    std::tie(out.result, out.status) =
        mathopt_solve_once(model, primary_solver, sp_default, model_params, dt);
    out.solve_time += dt;

    if (!is_solved_status(out.status)) {
        auto [res_fb, st_fb] =
            mathopt_solve_once(model, fallback_solver, sp_default, model_params, dt);
        out.solve_time += dt;
        if (is_solved_status(st_fb) || std::strcmp(out.status, "not_solved") == 0) {
            out.result = std::move(res_fb);
            out.status = st_fb;
            out.used_fallback = true;
        }
    }

    /* Ensure continuous LP solves carry duals (retry without presolve, then fallback). */
    if (!has_integers && is_solved_status(out.status) && out.result &&
        !out.result->has_dual_feasible_solution()) {
        math_opt::SolveParameters sp_nopre = build_mathopt_solve_params(time_limit, rel_gap, true);
        if (primary_solver == math_opt::SolverType::kHighs ||
            primary_solver == math_opt::SolverType::kGlop) {
            auto [res_np, st_np] =
                mathopt_solve_once(model, primary_solver, sp_nopre, model_params, dt);
            out.solve_time += dt;
            if (is_solved_status(st_np) && res_np && res_np->has_dual_feasible_solution()) {
                out.result = std::move(res_np);
                out.status = st_np;
            }
        }
        if (!out.result || !out.result->has_dual_feasible_solution()) {
            const math_opt::SolveParameters tries[2] = {sp_default, sp_nopre};
            for (const auto &sp_try : tries) {
                auto [res_fb, st_fb] =
                    mathopt_solve_once(model, fallback_solver, sp_try, model_params, dt);
                out.solve_time += dt;
                if (is_solved_status(st_fb) && res_fb && res_fb->has_dual_feasible_solution()) {
                    out.result = std::move(res_fb);
                    out.status = st_fb;
                    out.used_fallback = true;
                    break;
                }
            }
        }
    }
    return out;
}

std::unordered_map<size_t, double> sum_linear_terms(EastValue *terms,
                                                    const std::unordered_map<std::string, size_t> &vidx,
                                                    const char *fn)
{
    std::unordered_map<size_t, double> acc;
    for (size_t j = 0, m = length(terms, fn); j < m; j++) {
        EastValue *tm = at(terms, j);
        double cf = as_float(field(tm, "coeff", fn), fn);
        if (std::abs(cf) <= COEFF_EPS) continue;
        std::string name(as_string(field(tm, "var", fn), fn));
        auto it = vidx.find(name);
        if (it == vidx.end()) throw Error(msg(fn, "unknown variable '" + name + "'"));
        acc[it->second] += cf;
    }
    for (auto it = acc.begin(); it != acc.end();) {
        if (std::abs(it->second) <= COEFF_EPS)
            it = acc.erase(it);
        else
            ++it;
    }
    return acc;
}

EvalResult linear_solve_with_duals(EastValue **args, size_t num_args, EastType *out)
{
    const char *fn = "google_or_linear_solve_with_duals";
    if (num_args != 2) throw Error(msg(fn, "takes a model and a config"));
    Clock::time_point t0 = now();
    EastValue *model_data = args[0];
    EastValue *config = args[1];

    EastType *status_t = field_type(out, "status", fn);
    EastType *objective_t = field_type(out, "objective_value", fn);
    EastType *assignments_t = field_type(out, "assignments", fn);
    EastType *row_duals_t = field_type(out, "row_duals", fn);
    EastType *reduced_costs_t = field_type(out, "reduced_costs", fn);

    EastValue *variables_data = field(model_data, "variables", fn);
    EastValue *constraints_data = field(model_data, "constraints", fn);
    EastValue *objective_data = field(model_data, "objective", fn);
    size_t n_vars = length(variables_data, fn);
    size_t n_cons = length(constraints_data, fn);

    if (n_vars == 0) {
        bool feasible = true;
        for (size_t i = 0; i < n_cons; i++) {
            EastValue *c = at(constraints_data, i);
            if (as_float(field(c, "lower_bound", fn), fn) > COEFF_EPS ||
                as_float(field(c, "upper_bound", fn), fn) < -COEFF_EPS) {
                feasible = false;
                break;
            }
        }
        double build_time = seconds_since(t0);
        EastValue *duals_arr = array(row_duals_t, fn, n_cons);
        for (size_t i = 0; i < n_cons; i++)
            push(duals_arr, east_float(0.0));
        StructBuilder r(out, fn);
        r.set("status", status(status_t, feasible ? "optimal" : "infeasible"));
        r.set("objective_value", feasible ? some(objective_t, east_float(0.0)) : none(objective_t));
        r.set("assignments", dict(assignments_t, fn));
        r.set("row_duals", duals_arr);
        r.set("reduced_costs", dict(reduced_costs_t, fn));
        r.set("used_fallback", east_boolean(false));
        r.set("build_time", east_float(build_time));
        r.set("solve_time", east_float(0.0));
        double wall_time = seconds_since(t0);
        r.set("wall_time", east_float(wall_time));
        note_bridge(fn, build_time, wall_time - build_time);
        return eval_ok(r.build());
    }

    math_opt::Model model("east_linear_duals");
    std::vector<std::string> v_names;
    std::vector<math_opt::Variable> vlist;
    v_names.reserve(n_vars);
    vlist.reserve(n_vars);
    std::unordered_map<std::string, size_t> vidx;
    vidx.reserve(n_vars);
    bool has_integers = false;

    for (size_t i = 0; i < n_vars; i++) {
        EastValue *v = at(variables_data, i);
        std::string name(as_string(field(v, "name", fn), fn));
        double lb = clamp_mathopt_bound(as_float(field(v, "lower_bound", fn), fn));
        double ub = clamp_mathopt_bound(as_float(field(v, "upper_bound", fn), fn));
        bool is_int = as_boolean(field(v, "is_integer", fn), fn);
        has_integers = has_integers || is_int;
        vlist.push_back(model.AddVariable(lb, ub, is_int, name));
        vidx[name] = i;
        v_names.push_back(std::move(name));
    }

    auto [primary_solver, fallback_solver] =
        select_mathopt_solvers(some_value(field(config, "solver", fn), fn), has_integers, fn);
    std::optional<double> time_limit;
    if (EastValue *tl = some_value(field(config, "max_time_seconds", fn), fn))
        time_limit = as_float(tl, fn);
    std::optional<double> rel_gap;
    if (EastValue *rg = some_value(field(config, "relative_gap_limit", fn), fn))
        rel_gap = as_float(rg, fn);

    std::vector<math_opt::LinearConstraint> ct_list;
    ct_list.reserve(n_cons);
    for (size_t i = 0; i < n_cons; i++) {
        EastValue *c = at(constraints_data, i);
        double lb = clamp_mathopt_bound(as_float(field(c, "lower_bound", fn), fn));
        double ub = clamp_mathopt_bound(as_float(field(c, "upper_bound", fn), fn));
        math_opt::LinearConstraint ct = model.AddLinearConstraint(lb, ub);
        for (const auto &[col_i, cf] : sum_linear_terms(field(c, "terms", fn), vidx, fn))
            model.set_coefficient(ct, vlist[col_i], cf);
        ct_list.push_back(ct);
    }

    auto obj_acc = sum_linear_terms(field(objective_data, "terms", fn), vidx, fn);
    if (as_boolean(field(objective_data, "maximize", fn), fn))
        model.set_maximize();
    else
        model.set_minimize();
    for (const auto &[col_i, cf] : obj_acc)
        model.set_objective_coefficient(vlist[col_i], cf);

    math_opt::ModelSolveParameters model_params;
    if (EastValue *hints = some_value(field(config, "hints", fn), fn)) {
        math_opt::ModelSolveParameters::SolutionHint hint;
        for (size_t i = 0, n = length(hints, fn); i < n; i++) {
            EastValue *h = at(hints, i);
            std::string name(as_string(field(h, "var", fn), fn));
            double val = as_float(field(h, "value", fn), fn);
            auto it = vidx.find(name);
            if (it != vidx.end() && std::isfinite(val)) hint.variable_values[vlist[it->second]] = val;
        }
        if (!hint.variable_values.empty()) model_params.solution_hints.push_back(std::move(hint));
    }

    double build_time = seconds_since(t0);
    MathOptRunOutcome outcome = run_mathopt_with_duals(
        model, has_integers, primary_solver, fallback_solver, time_limit, rel_gap, model_params);

    EastValue *assignments = dict(assignments_t, fn);
    EastValue *reduced_costs = dict(reduced_costs_t, fn);
    std::vector<double> row_duals(n_cons, 0.0);
    EastValue *objective_value = none(objective_t);

    if (is_solved_status(outcome.status) && outcome.result) {
        east_value_release(objective_value);
        objective_value = some(objective_t, east_float(outcome.result->objective_value()));
        const auto &pv = outcome.result->variable_values();
        for (size_t i = 0; i < n_vars; i++) {
            auto it = pv.find(vlist[i]);
            dict_put(assignments, string(v_names[i]),
                     east_float(it != pv.end() ? it->second : 0.0));
        }
        if (!has_integers && outcome.result->has_dual_feasible_solution()) {
            const auto &dv = outcome.result->dual_values();
            for (size_t i = 0; i < n_cons; i++) {
                auto it = dv.find(ct_list[i]);
                row_duals[i] = (it != dv.end()) ? it->second : 0.0;
            }
            const auto &rc = outcome.result->reduced_costs();
            for (size_t i = 0; i < n_vars; i++) {
                auto it = rc.find(vlist[i]);
                dict_put(reduced_costs, string(v_names[i]),
                         east_float(it != rc.end() ? it->second : 0.0));
            }
        }
    }

    EastValue *duals_arr = array(row_duals_t, fn, n_cons);
    for (double d : row_duals)
        push(duals_arr, east_float(d));

    StructBuilder r(out, fn);
    r.set("status", status(status_t, outcome.status));
    r.set("objective_value", objective_value);
    r.set("assignments", assignments);
    r.set("row_duals", duals_arr);
    r.set("reduced_costs", reduced_costs);
    r.set("used_fallback", east_boolean(outcome.used_fallback));
    r.set("build_time", east_float(build_time));
    r.set("solve_time", east_float(outcome.solve_time));
    double wall_time = seconds_since(t0);
    r.set("wall_time", east_float(wall_time));
    note_bridge(fn, build_time, wall_time - build_time - outcome.solve_time);
    return eval_ok(r.build());
}

EvalResult linear_solve_columns_with_duals(EastValue **args, size_t num_args, EastType *out)
{
    const char *fn = "google_or_linear_solve_columns_with_duals";
    if (num_args != 2) throw Error(msg(fn, "takes a model and a config"));
    Clock::time_point t0 = now();
    EastValue *model_data = args[0];
    EastValue *config = args[1];

    EastType *status_t = field_type(out, "status", fn);
    EastType *objective_t = field_type(out, "objective_value", fn);

    std::vector<double> var_lower = vector_floats(field(model_data, "var_lower", fn), fn);
    std::vector<double> var_upper = vector_floats(field(model_data, "var_upper", fn), fn);
    std::vector<bool> var_integer = vector_booleans(field(model_data, "var_integer", fn), fn);
    std::vector<double> row_lower = vector_floats(field(model_data, "row_lower", fn), fn);
    std::vector<double> row_upper = vector_floats(field(model_data, "row_upper", fn), fn);
    std::vector<int64_t> row_ptr = vector_integers(field(model_data, "row_ptr", fn), fn);
    std::vector<int64_t> col_ix = vector_integers(field(model_data, "col_ix", fn), fn);
    std::vector<double> coeff = vector_floats(field(model_data, "coeff", fn), fn);
    std::vector<double> objective = vector_floats(field(model_data, "objective", fn), fn);
    bool maximize = as_boolean(field(model_data, "maximize", fn), fn);

    size_t n_vars = var_lower.size();
    if (var_upper.size() != n_vars || var_integer.size() != n_vars || objective.size() != n_vars)
        throw Error(msg(fn, "var_lower, var_upper, var_integer and objective must have one entry "
                            "per variable; got " +
                                std::to_string(n_vars) + ", " + std::to_string(var_upper.size()) +
                                ", " + std::to_string(var_integer.size()) + " and " +
                                std::to_string(objective.size())));
    size_t n_rows = row_lower.size();
    if (row_upper.size() != n_rows)
        throw Error(msg(fn, "row_lower has " + std::to_string(n_rows) +
                                " entries but row_upper has " + std::to_string(row_upper.size())));
    check_rows(fn, n_vars, row_ptr, col_ix, coeff.size(), n_rows);

    if (n_vars == 0) {
        bool feasible = true;
        for (size_t i = 0; i < n_rows; i++) {
            if (row_lower[i] > COEFF_EPS || row_upper[i] < -COEFF_EPS) {
                feasible = false;
                break;
            }
        }
        double build_time = seconds_since(t0);
        StructBuilder r(out, fn);
        r.set("status", status(status_t, feasible ? "optimal" : "infeasible"));
        r.set("objective_value", feasible ? some(objective_t, east_float(0.0)) : none(objective_t));
        r.set("values", float_vector({}));
        r.set("row_duals", float_vector(std::vector<double>(n_rows, 0.0)));
        r.set("reduced_costs", float_vector({}));
        r.set("used_fallback", east_boolean(false));
        r.set("build_time", east_float(build_time));
        r.set("solve_time", east_float(0.0));
        double wall_time = seconds_since(t0);
        r.set("wall_time", east_float(wall_time));
        note_bridge(fn, build_time, wall_time - build_time);
        return eval_ok(r.build());
    }

    bool has_integers = false;
    for (bool b : var_integer)
        has_integers = has_integers || b;

    auto [primary_solver, fallback_solver] =
        select_mathopt_solvers(some_value(field(config, "solver", fn), fn), has_integers, fn);
    std::optional<double> time_limit;
    if (EastValue *tl = some_value(field(config, "max_time_seconds", fn), fn))
        time_limit = as_float(tl, fn);
    std::optional<double> rel_gap;
    if (EastValue *rg = some_value(field(config, "relative_gap_limit", fn), fn))
        rel_gap = as_float(rg, fn);

    math_opt::Model model("east_linear_columns_duals");
    std::vector<math_opt::Variable> vlist;
    vlist.reserve(n_vars);
    for (size_t i = 0; i < n_vars; i++)
        vlist.push_back(model.AddVariable(clamp_mathopt_bound(var_lower[i]),
                                          clamp_mathopt_bound(var_upper[i]), var_integer[i]));

    std::vector<math_opt::LinearConstraint> ct_list;
    ct_list.reserve(n_rows);
    std::unordered_map<size_t, double> row_acc;
    for (size_t r = 0; r < n_rows; r++) {
        math_opt::LinearConstraint ct = model.AddLinearConstraint(
            clamp_mathopt_bound(row_lower[r]), clamp_mathopt_bound(row_upper[r]));
        row_acc.clear();
        for (int64_t k = row_ptr[r]; k < row_ptr[r + 1]; k++) {
            double cf = coeff[static_cast<size_t>(k)];
            if (std::abs(cf) <= COEFF_EPS) continue;
            row_acc[static_cast<size_t>(col_ix[static_cast<size_t>(k)])] += cf;
        }
        for (const auto &[ci, cf] : row_acc)
            if (std::abs(cf) > COEFF_EPS) model.set_coefficient(ct, vlist[ci], cf);
        ct_list.push_back(ct);
    }

    if (maximize)
        model.set_maximize();
    else
        model.set_minimize();
    for (size_t i = 0; i < n_vars; i++)
        if (std::abs(objective[i]) > COEFF_EPS)
            model.set_objective_coefficient(vlist[i], objective[i]);

    math_opt::ModelSolveParameters model_params;
    if (EastValue *hints = some_value(field(config, "hints", fn), fn)) {
        std::vector<int64_t> index = vector_integers(field(hints, "index", fn), fn);
        std::vector<double> value = vector_floats(field(hints, "value", fn), fn);
        math_opt::ModelSolveParameters::SolutionHint hint;
        for (size_t k = 0; k < index.size() && k < value.size(); k++) {
            if (index[k] >= 0 && index[k] < static_cast<int64_t>(n_vars) &&
                std::isfinite(value[k])) {
                hint.variable_values[vlist[static_cast<size_t>(index[k])]] = value[k];
            }
        }
        if (!hint.variable_values.empty()) model_params.solution_hints.push_back(std::move(hint));
    }

    double build_time = seconds_since(t0);
    MathOptRunOutcome outcome = run_mathopt_with_duals(
        model, has_integers, primary_solver, fallback_solver, time_limit, rel_gap, model_params);

    std::vector<double> values;
    std::vector<double> row_duals(n_rows, 0.0);
    std::vector<double> reduced_costs(n_vars, 0.0);
    EastValue *objective_value = none(objective_t);

    if (is_solved_status(outcome.status) && outcome.result) {
        east_value_release(objective_value);
        objective_value = some(objective_t, east_float(outcome.result->objective_value()));
        const auto &pv = outcome.result->variable_values();
        values.resize(n_vars);
        for (size_t i = 0; i < n_vars; i++) {
            auto it = pv.find(vlist[i]);
            values[i] = (it != pv.end()) ? it->second : 0.0;
        }
        if (!has_integers && outcome.result->has_dual_feasible_solution()) {
            const auto &dv = outcome.result->dual_values();
            for (size_t i = 0; i < n_rows; i++) {
                auto it = dv.find(ct_list[i]);
                row_duals[i] = (it != dv.end()) ? it->second : 0.0;
            }
            const auto &rc = outcome.result->reduced_costs();
            for (size_t i = 0; i < n_vars; i++) {
                auto it = rc.find(vlist[i]);
                reduced_costs[i] = (it != rc.end()) ? it->second : 0.0;
            }
        }
    }

    StructBuilder r(out, fn);
    r.set("status", status(status_t, outcome.status));
    r.set("objective_value", objective_value);
    r.set("values", float_vector(values));
    r.set("row_duals", float_vector(row_duals));
    r.set("reduced_costs", float_vector(reduced_costs));
    r.set("used_fallback", east_boolean(outcome.used_fallback));
    r.set("build_time", east_float(build_time));
    r.set("solve_time", east_float(outcome.solve_time));
    double wall_time = seconds_since(t0);
    r.set("wall_time", east_float(wall_time));
    note_bridge(fn, build_time, wall_time - build_time - outcome.solve_time);
    return eval_ok(r.build());
}

} // namespace

namespace east_ds
{

void register_google_or_linear(PlatformRegistry *reg)
{
    platform_registry_add(reg, "google_or_linear_solve", &platform_call<linear_solve>, false);
    platform_registry_add(reg, "google_or_linear_solve_columns",
                          &platform_call<linear_solve_columns>, false);
    platform_registry_add(reg, "google_or_linear_solve_with_duals",
                          &platform_call<linear_solve_with_duals>, false);
    platform_registry_add(reg, "google_or_linear_solve_columns_with_duals",
                          &platform_call<linear_solve_columns_with_duals>, false);
}

} // namespace east_ds
