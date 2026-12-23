/*
 * google_or_linear_solve_columns_lexicographic &
 * google_or_linear_solve_lexicographic: persistent, basis-warm-started
 * incremental lexicographic LP/MIP solvers on OR-Tools MathOpt
 * (IncrementalSolver with GLOP, HiGHS, and GSCIP), lazy-constraint separation
 * with CSC sparse matrix-vector multiply and island-midpoint selection,
 * multi-group objective locks, and a 4-stage numerical recovery ladder.
 */
#include "google_or.h"

#include "ortools/math_opt/cpp/math_opt.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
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
namespace math_opt = operations_research::math_opt;

constexpr double COEFF_EPS = 1e-12;
constexpr double GLOP_TIGHT_TOL = 1e-9;

double clamp_bound(double val)
{
    if (std::isinf(val))
        return val < 0.0 ? -std::numeric_limits<double>::infinity()
                         : std::numeric_limits<double>::infinity();
    return val;
}

void check_lex_rows(const char *fn, const char *label, size_t n_vars,
                    const std::vector<int64_t> &row_ptr, const std::vector<int64_t> &col_ix,
                    size_t n_coeff, size_t n_rows)
{
    if (col_ix.size() != n_coeff)
        throw Error(msg(fn, std::string(label) + " col_ix has " + std::to_string(col_ix.size()) +
                                " entries but coeff has " + std::to_string(n_coeff) +
                                ": one coefficient per term"));
    if (n_rows == 0 && row_ptr.empty()) {
        if (!col_ix.empty())
            throw Error(msg(fn, std::string(label) + " has 0 rows and empty row_ptr but " +
                                    std::to_string(col_ix.size()) + " terms"));
        return;
    }
    if (row_ptr.size() != n_rows + 1)
        throw Error(msg(fn, std::string(label) + " row_ptr has " + std::to_string(row_ptr.size()) +
                                " entries but there are " + std::to_string(n_rows) +
                                " rows: it needs " + std::to_string(n_rows + 1)));
    if (!row_ptr.empty() &&
        (row_ptr.front() != 0 || row_ptr.back() != static_cast<int64_t>(col_ix.size())))
        throw Error(
            msg(fn, std::string(label) + " row_ptr must start at 0 and end at the term count " +
                        std::to_string(col_ix.size()) + ", got " + std::to_string(row_ptr.front()) +
                        " and " + std::to_string(row_ptr.back())));
    for (size_t r = 1; r < row_ptr.size(); r++)
        if (row_ptr[r] < row_ptr[r - 1])
            throw Error(msg(fn, std::string(label) + " row_ptr must not decrease"));
    for (int64_t c : col_ix)
        if (c < 0 || c >= static_cast<int64_t>(n_vars))
            throw Error(msg(fn, std::string(label) + " col_ix names a variable outside 0 .. " +
                                    std::to_string(n_vars == 0 ? 0 : n_vars - 1)));
}

/* Zero-allocation-per-row sparse deduplicator for duplicate column indices. */
struct SparseAccumulator {
    std::vector<double> val;
    std::vector<int> mark;
    std::vector<size_t> cols;
    int gen = 0;

    explicit SparseAccumulator(size_t n_vars) : val(n_vars, 0.0), mark(n_vars, 0) {}

    void reset()
    {
        gen++;
        if (gen == std::numeric_limits<int>::max()) {
            std::fill(mark.begin(), mark.end(), 0);
            gen = 1;
        }
        cols.clear();
    }

    void add(size_t col, double cf)
    {
        if (std::abs(cf) <= COEFF_EPS) return;
        if (mark[col] != gen) {
            mark[col] = gen;
            val[col] = cf;
            cols.push_back(col);
        } else {
            val[col] += cf;
        }
    }

    std::vector<std::pair<size_t, double> > finish() const
    {
        std::vector<std::pair<size_t, double> > out;
        out.reserve(cols.size());
        for (size_t c : cols) {
            double v = val[c];
            if (std::abs(v) > COEFF_EPS) out.emplace_back(c, v);
        }
        return out;
    }
};

std::vector<std::pair<size_t, double> > sum_sparse_vectors(const char *fn, const std::string &label,
                                                           size_t n_vars,
                                                           const std::vector<int64_t> &col_ix,
                                                           const std::vector<double> &coeff,
                                                           SparseAccumulator &acc)
{
    if (col_ix.size() != coeff.size())
        throw Error(msg(fn, label + " col_ix has " + std::to_string(col_ix.size()) +
                                " entries but coeff has " + std::to_string(coeff.size())));
    acc.reset();
    for (size_t k = 0; k < col_ix.size(); k++) {
        int64_t c = col_ix[k];
        if (c < 0 || c >= static_cast<int64_t>(n_vars))
            throw Error(msg(fn, label + " col_ix names a variable outside 0 .. " +
                                    std::to_string(n_vars == 0 ? 0 : n_vars - 1)));
        acc.add(static_cast<size_t>(c), coeff[k]);
    }
    return acc.finish();
}

std::vector<std::pair<size_t, double> >
sum_named_terms(EastValue *terms, const std::unordered_map<std::string, size_t> &vidx,
                SparseAccumulator &acc, const char *fn)
{
    acc.reset();
    for (size_t j = 0, m = length(terms, fn); j < m; j++) {
        EastValue *tm = at(terms, j);
        double cf = as_float(field(tm, "coeff", fn), fn);
        if (std::abs(cf) <= COEFF_EPS) continue;
        std::string name(as_string(field(tm, "var", fn), fn));
        auto it = vidx.find(name);
        if (it == vidx.end()) continue;
        acc.add(it->second, cf);
    }
    return acc.finish();
}

math_opt::SolverType select_lex_solver(EastValue *solver_opt, bool has_integers, const char *fn)
{
    if (solver_opt) {
        const char *tag = case_of(solver_opt, fn);
        if (std::strcmp(tag, "glop") == 0)
            return has_integers ? math_opt::SolverType::kGscip : math_opt::SolverType::kGlop;
        if (std::strcmp(tag, "highs") == 0) return math_opt::SolverType::kHighs;
        if (std::strcmp(tag, "scip") == 0) return math_opt::SolverType::kGscip;
    }
    return has_integers ? math_opt::SolverType::kGscip : math_opt::SolverType::kGlop;
}

std::optional<math_opt::LPAlgorithm> select_lp_algorithm(EastValue *algo_opt, const char *fn)
{
    if (!algo_opt) return std::nullopt;
    const char *tag = case_of(algo_opt, fn);
    if (std::strcmp(tag, "primal_simplex") == 0) return math_opt::LPAlgorithm::kPrimalSimplex;
    if (std::strcmp(tag, "dual_simplex") == 0) return math_opt::LPAlgorithm::kDualSimplex;
    if (std::strcmp(tag, "barrier") == 0) return math_opt::LPAlgorithm::kBarrier;
    if (std::strcmp(tag, "first_order") == 0) return math_opt::LPAlgorithm::kFirstOrder;
    return std::nullopt;
}

bool lp_algo_supported(math_opt::SolverType solver_type,
                       std::optional<math_opt::LPAlgorithm> lp_algo)
{
    if (!lp_algo) return false;
    if (solver_type == math_opt::SolverType::kGlop) {
        return *lp_algo == math_opt::LPAlgorithm::kPrimalSimplex ||
               *lp_algo == math_opt::LPAlgorithm::kDualSimplex;
    }
    if (solver_type == math_opt::SolverType::kHighs) {
        return *lp_algo == math_opt::LPAlgorithm::kPrimalSimplex ||
               *lp_algo == math_opt::LPAlgorithm::kDualSimplex ||
               *lp_algo == math_opt::LPAlgorithm::kBarrier;
    }
    return false;
}

math_opt::SolveParameters
make_lex_solve_params(math_opt::SolverType solver_type, std::optional<double> time_limit_s,
                      std::optional<double> rel_gap, math_opt::Emphasis presolve,
                      std::optional<math_opt::LPAlgorithm> lp_algo, std::optional<int32_t> threads,
                      std::optional<math_opt::Emphasis> scaling = std::nullopt,
                      bool glop_tight_tol = false)
{
    math_opt::SolveParameters sp;
    sp.presolve = presolve;
    if (time_limit_s && *time_limit_s > 0.0) sp.time_limit = absl::Seconds(*time_limit_s);
    if (rel_gap) sp.relative_gap_tolerance = *rel_gap;
    if (lp_algo_supported(solver_type, lp_algo)) sp.lp_algorithm = *lp_algo;
    if (threads && *threads > 0 && solver_type != math_opt::SolverType::kHighs)
        sp.threads = *threads;
    if (scaling && solver_type != math_opt::SolverType::kHighs) sp.scaling = *scaling;
    if (glop_tight_tol && solver_type == math_opt::SolverType::kGlop) {
        sp.glop.set_primal_feasibility_tolerance(GLOP_TIGHT_TOL);
        sp.glop.set_dual_feasibility_tolerance(GLOP_TIGHT_TOL);
    }
    return sp;
}

std::pair<const char *, std::string> map_lex_termination(math_opt::TerminationReason reason)
{
    switch (reason) {
    case math_opt::TerminationReason::kOptimal:
        return {"optimal", "optimal"};
    case math_opt::TerminationReason::kFeasible:
        return {"feasible", "feasible"};
    case math_opt::TerminationReason::kInfeasible:
        return {"infeasible", "infeasible"};
    case math_opt::TerminationReason::kUnbounded:
    case math_opt::TerminationReason::kInfeasibleOrUnbounded:
        return {"not_solved", "unbounded"};
    case math_opt::TerminationReason::kImprecise:
        return {"not_solved", "imprecise"};
    case math_opt::TerminationReason::kNoSolutionFound:
        return {"not_solved", "time_limit"};
    default:
        return {"not_solved", "other"};
    }
}

bool is_solved_status(const char *st)
{
    return std::strcmp(st, "optimal") == 0 || std::strcmp(st, "feasible") == 0;
}

struct LazyGroupRange {
    size_t start = 0;
    size_t end = 0;
    bool island_midpoint = false;
};

struct LockGroupSpec {
    std::vector<std::pair<size_t, double> > terms;
    bool maximize = false;
    double rel_tolerance = 0.0;
    double abs_tolerance = 0.0;
    bool use_objective_value = false;
};

struct LexPassSpec {
    std::string name;
    std::vector<std::pair<size_t, double> > obj_terms;
    bool maximize = false;
    bool lock = false;
    std::vector<LockGroupSpec> lock_groups;
    double rel_tolerance = 0.0;
    double abs_tolerance = 0.0;
    std::optional<double> max_time_seconds;
    bool halt_on_failure = false;
};

struct LexPassOutcome {
    std::string name;
    const char *status = "not_solved";
    std::optional<double> objective_value;
    double wall_time = 0.0;
    int64_t iterations = 0;
    int64_t cut_rounds = 0;
    int64_t cuts_added = 0;
    bool warm_started = false;
    bool used_fallback = false;
    std::string solver_detail;
};

struct LazyMatrix {
    size_t n_rows = 0;
    size_t n_vars = 0;
    /* Deduped CSR for O(nnz(row)) cut insertion into MathOpt Model. */
    std::vector<size_t> csr_ptr;
    std::vector<size_t> csr_col;
    std::vector<double> csr_val;
    std::vector<double> lb;
    std::vector<double> ub;
    /* Precomputed CSC transpose for O(nnz(active cols)) sparse SpMV separation. */
    std::vector<size_t> csc_ptr;
    std::vector<size_t> csc_row;
    std::vector<double> csc_val;

    void build_csc()
    {
        csc_ptr.assign(n_vars + 1, 0);
        for (size_t col : csr_col)
            csc_ptr[col + 1]++;
        for (size_t j = 0; j < n_vars; j++)
            csc_ptr[j + 1] += csc_ptr[j];
        size_t nnz = csr_col.size();
        csc_row.resize(nnz);
        csc_val.resize(nnz);
        std::vector<size_t> pos = csc_ptr;
        for (size_t r = 0; r < n_rows; r++) {
            for (size_t k = csr_ptr[r]; k < csr_ptr[r + 1]; k++) {
                size_t col = csr_col[k];
                size_t dst = pos[col]++;
                csc_row[dst] = r;
                csc_val[dst] = csr_val[k];
            }
        }
    }

    void spmv(const std::vector<double> &x, std::vector<double> &lhs) const
    {
        std::fill(lhs.begin(), lhs.end(), 0.0);
        for (size_t j = 0; j < n_vars; j++) {
            double xj = x[j];
            if (std::abs(xj) <= COEFF_EPS) continue;
            for (size_t k = csc_ptr[j]; k < csc_ptr[j + 1]; k++)
                lhs[csc_row[k]] += csc_val[k] * xj;
        }
    }
};

void separate_lazy_groups(const std::vector<double> &lhs, const LazyMatrix &lazy,
                          const std::vector<uint8_t> &active_lazy,
                          const std::vector<LazyGroupRange> &group_ranges, double lazy_tol,
                          std::vector<size_t> &out)
{
    out.clear();
    std::vector<size_t> ties;
    for (const auto &grp : group_ranges) {
        if (!grp.island_midpoint) {
            for (size_t r = grp.start; r < grp.end; r++) {
                if (active_lazy[r]) continue;
                double v = std::max(0.0, std::max(lhs[r] - lazy.ub[r], lazy.lb[r] - lhs[r]));
                if (v > lazy_tol) out.push_back(r);
            }
            continue;
        }
        double best_v = 0.0;
        ties.clear();
        for (size_t r = grp.start; r < grp.end; r++) {
            double v = active_lazy[r]
                           ? 0.0
                           : std::max(0.0, std::max(lhs[r] - lazy.ub[r], lazy.lb[r] - lhs[r]));
            if (v <= lazy_tol || active_lazy[r]) {
                if (!ties.empty()) {
                    out.push_back(ties[ties.size() / 2]);
                    best_v = 0.0;
                    ties.clear();
                }
            } else if (ties.empty() || v > best_v + lazy_tol) {
                best_v = v;
                ties.clear();
                ties.push_back(r);
            } else if (v >= best_v - lazy_tol) {
                ties.push_back(r);
            }
        }
        if (!ties.empty()) out.push_back(ties[ties.size() / 2]);
    }
}

struct LexRunOutcome {
    const char *overall_status = "optimal";
    std::vector<LexPassOutcome> pass_results;
    bool has_last_x = false;
    std::vector<double> last_x;
    double build_time = 0.0;
    double solve_time = 0.0;
};

LexRunOutcome run_mathopt_lexicographic(Clock::time_point t_all, math_opt::Model &model,
                                        const std::vector<math_opt::Variable> &vlist,
                                        bool has_integers, const LazyMatrix &lazy,
                                        const std::vector<LazyGroupRange> &group_ranges,
                                        double lazy_tol, const std::vector<LexPassSpec> &passes,
                                        EastValue *config, const char *fn)
{
    LexRunOutcome out;
    size_t n_vars = vlist.size();
    math_opt::SolverType primary_solver =
        select_lex_solver(some_value(field(config, "solver", fn), fn), has_integers, fn);
    std::optional<math_opt::SolverType> fallback_solver;
    if (EastValue *fb_v = some_value(field(config, "fallback_solver", fn), fn))
        fallback_solver = select_lex_solver(fb_v, has_integers, fn);
    std::optional<double> total_time_limit;
    if (EastValue *tl = some_value(field(config, "max_time_seconds", fn), fn))
        total_time_limit = as_float(tl, fn);
    std::optional<double> rel_gap;
    if (EastValue *rg = some_value(field(config, "relative_gap_limit", fn), fn))
        rel_gap = as_float(rg, fn);
    std::optional<math_opt::LPAlgorithm> lp_algo =
        select_lp_algorithm(some_value(field(config, "lp_algorithm", fn), fn), fn);
    bool presolve_first = true;
    if (EastValue *pf = some_value(field(config, "presolve_first_pass", fn), fn))
        presolve_first = as_boolean(pf, fn);
    std::optional<int32_t> threads;
    if (EastValue *th = some_value(field(config, "threads", fn), fn))
        threads = static_cast<int32_t>(as_integer(th, fn));
    bool log_passes = false;
    if (EastValue *lp = some_value(field(config, "log_passes", fn), fn))
        log_passes = as_boolean(lp, fn);

    auto make_incremental = [&]() -> std::unique_ptr<math_opt::IncrementalSolver> {
        auto s_or = math_opt::NewIncrementalSolver(&model, primary_solver);
        if (!s_or.ok())
            throw Error(msg(fn, "failed to create MathOpt IncrementalSolver: " +
                                    std::string(s_or.status().message())));
        return std::move(*s_or);
    };

    std::unique_ptr<math_opt::IncrementalSolver> solver = make_incremental();
    out.build_time = seconds_since(t_all);

    std::vector<uint8_t> active_lazy(lazy.n_rows, 0);
    std::vector<double> lhs(lazy.n_rows, 0.0);
    std::vector<size_t> new_cuts;
    std::vector<double> cur_x(n_vars, 0.0);
    std::optional<math_opt::Basis> basis;
    out.pass_results.reserve(passes.size());

    for (const auto &p : passes) {
        Clock::time_point p_t0 = now();
        double obj_scale = 1.0;
        if (!p.obj_terms.empty()) {
            double max_c = 0.0;
            for (const auto &[ci, cf] : p.obj_terms)
                max_c = std::max(max_c, std::abs(cf));
            if (max_c > COEFF_EPS) obj_scale = max_c;
        }

        model.clear_objective();
        if (p.maximize)
            model.set_maximize();
        else
            model.set_minimize();
        for (const auto &[ci, cf] : p.obj_terms)
            model.set_objective_coefficient(vlist[ci], cf / obj_scale);

        LexPassOutcome po;
        po.name = p.name;
        po.status = "not_solved";
        po.solver_detail = "unknown";
        bool has_cur_x = false;

        while (true) {
            std::optional<double> rem_time = p.max_time_seconds;
            if (total_time_limit) {
                double budget = *total_time_limit;
                double raw_rem = budget - seconds_since(t_all);
                if (raw_rem <= 0.0) {
                    po.status = "not_solved";
                    po.solver_detail = "time_limit";
                    break;
                }
                double rem_total = std::max(std::min(1.0, budget), raw_rem);
                rem_time = rem_time ? std::min(*rem_time, rem_total) : rem_total;
            }

            bool tried_warm = false;
            std::optional<math_opt::SolveResult> res;
            po.cut_rounds++;

            if (basis.has_value() && !has_integers &&
                (primary_solver == math_opt::SolverType::kGlop ||
                 primary_solver == math_opt::SolverType::kHighs)) {
                tried_warm = true;
                po.warm_started = true;
                math_opt::SolveArguments sargs;
                sargs.parameters = make_lex_solve_params(
                    primary_solver, rem_time, rel_gap, math_opt::Emphasis::kOff, lp_algo, threads);
                sargs.model_parameters.initial_basis = basis;
                Clock::time_point s_t0 = now();
                absl::StatusOr<math_opt::SolveResult> r_or = solver->Solve(sargs);
                out.solve_time += seconds_since(s_t0);
                if (r_or.ok()) {
                    po.iterations += r_or->solve_stats.simplex_iterations;
                    std::tie(po.status, po.solver_detail) =
                        map_lex_termination(r_or->termination.reason);
                    res = std::move(*r_or);
                } else {
                    basis.reset();
                    po.status = "not_solved";
                    po.solver_detail = "basis_error";
                    solver = make_incremental();
                }
            } else {
                math_opt::Emphasis pre_mode =
                    presolve_first ? math_opt::Emphasis::kMedium : math_opt::Emphasis::kOff;
                math_opt::SolveArguments sargs;
                sargs.parameters = make_lex_solve_params(primary_solver, rem_time, rel_gap,
                                                         pre_mode, lp_algo, threads);
                Clock::time_point s_t0 = now();
                absl::StatusOr<math_opt::SolveResult> r_or = solver->Solve(sargs);
                out.solve_time += seconds_since(s_t0);
                if (r_or.ok()) {
                    po.iterations += r_or->solve_stats.simplex_iterations;
                    std::tie(po.status, po.solver_detail) =
                        map_lex_termination(r_or->termination.reason);
                    res = std::move(*r_or);
                } else {
                    po.status = "not_solved";
                    po.solver_detail = "solver_error";
                    solver = make_incremental();
                }
            }

            /* Stage 1a: warm GLOP imprecise recovery (unscaled, then tighter internal tol) */
            if (!is_solved_status(po.status) && tried_warm && basis.has_value() &&
                primary_solver == math_opt::SolverType::kGlop && po.solver_detail == "imprecise") {
                struct Retry {
                    const char *label;
                    math_opt::SolveParameters sp;
                };
                Retry retries[2] = {
                    {"warm_unscaled",
                     make_lex_solve_params(primary_solver, rem_time, rel_gap,
                                           math_opt::Emphasis::kOff, lp_algo, threads,
                                           math_opt::Emphasis::kOff, false)},
                    {"warm_tight_tol", make_lex_solve_params(primary_solver, rem_time, rel_gap,
                                                             math_opt::Emphasis::kOff, lp_algo,
                                                             threads, std::nullopt, true)},
                };
                for (const auto &rt : retries) {
                    math_opt::SolveArguments sargs;
                    sargs.parameters = rt.sp;
                    sargs.model_parameters.initial_basis = basis;
                    Clock::time_point s_t0 = now();
                    absl::StatusOr<math_opt::SolveResult> r_imp =
                        math_opt::Solve(model, primary_solver, sargs);
                    out.solve_time += seconds_since(s_t0);
                    if (!r_imp.ok()) break;
                    po.iterations += r_imp->solve_stats.simplex_iterations;
                    auto [st, det] = map_lex_termination(r_imp->termination.reason);
                    if (is_solved_status(st) && r_imp->has_primal_feasible_solution()) {
                        res = std::move(*r_imp);
                        po.status = st;
                        po.solver_detail = std::string(rt.label) + ":" + det;
                        solver = make_incremental();
                        break;
                    }
                }
            }

            /* Stage 1b: warm primal-simplex retry on GLOP */
            if (!is_solved_status(po.status) && tried_warm && basis.has_value() &&
                primary_solver == math_opt::SolverType::kGlop &&
                lp_algo != math_opt::LPAlgorithm::kPrimalSimplex) {
                math_opt::SolveArguments sargs;
                sargs.parameters = make_lex_solve_params(
                    primary_solver, rem_time, rel_gap, math_opt::Emphasis::kOff,
                    math_opt::LPAlgorithm::kPrimalSimplex, threads);
                sargs.model_parameters.initial_basis = basis;
                Clock::time_point s_t0 = now();
                absl::StatusOr<math_opt::SolveResult> r_pr =
                    math_opt::Solve(model, primary_solver, sargs);
                out.solve_time += seconds_since(s_t0);
                if (r_pr.ok()) {
                    po.iterations += r_pr->solve_stats.simplex_iterations;
                    auto [st, det] = map_lex_termination(r_pr->termination.reason);
                    if (is_solved_status(st) && r_pr->has_primal_feasible_solution()) {
                        res = std::move(*r_pr);
                        po.status = st;
                        po.solver_detail = "warm_primal:" + det;
                        solver = make_incremental();
                    }
                } else {
                    basis.reset();
                }
            }

            /* Stage 2: direction-aware warm HiGHS simplex using portable MathOpt basis */
            bool round_fb = false;
            if (!is_solved_status(po.status) && fallback_solver == math_opt::SolverType::kHighs &&
                !has_integers && basis.has_value()) {
                round_fb = true;
                po.used_fallback = true;
                std::pair<const char *, math_opt::LPAlgorithm> order[2] = {
                    po.cut_rounds == 1
                        ? std::make_pair("highs_warm_primal", math_opt::LPAlgorithm::kPrimalSimplex)
                        : std::make_pair("highs_warm_dual", math_opt::LPAlgorithm::kDualSimplex),
                    po.cut_rounds == 1
                        ? std::make_pair("highs_warm_dual", math_opt::LPAlgorithm::kDualSimplex)
                        : std::make_pair("highs_warm_primal",
                                         math_opt::LPAlgorithm::kPrimalSimplex),
                };
                for (const auto &[fb_lbl, fb_alg] : order) {
                    math_opt::SolveArguments sargs;
                    sargs.parameters =
                        make_lex_solve_params(*fallback_solver, rem_time, rel_gap,
                                              math_opt::Emphasis::kOff, fb_alg, threads);
                    sargs.model_parameters.initial_basis = basis;
                    Clock::time_point s_t0 = now();
                    absl::StatusOr<math_opt::SolveResult> r_hw =
                        math_opt::Solve(model, *fallback_solver, sargs);
                    out.solve_time += seconds_since(s_t0);
                    if (!r_hw.ok()) continue;
                    po.iterations += r_hw->solve_stats.simplex_iterations;
                    auto [st, det] = map_lex_termination(r_hw->termination.reason);
                    if (is_solved_status(st) && r_hw->has_primal_feasible_solution()) {
                        res = std::move(*r_hw);
                        po.status = st;
                        po.solver_detail = std::string(fb_lbl) + ":" + det;
                        solver = make_incremental();
                        break;
                    }
                }
            }

            /* Stage 3: cold presolved primary solve (plus unscaled retry for GLOP imprecise) */
            if (!is_solved_status(po.status) &&
                (tried_warm || (primary_solver == math_opt::SolverType::kGlop &&
                                po.solver_detail == "imprecise"))) {
                std::vector<std::pair<const char *, math_opt::SolveParameters> > cold_attempts;
                if (tried_warm) {
                    cold_attempts.emplace_back(
                        "cold_retry",
                        make_lex_solve_params(primary_solver, rem_time, rel_gap,
                                              math_opt::Emphasis::kMedium, lp_algo, threads));
                }
                if (primary_solver == math_opt::SolverType::kGlop) {
                    cold_attempts.emplace_back(
                        "cold_unscaled", make_lex_solve_params(primary_solver, rem_time, rel_gap,
                                                               math_opt::Emphasis::kMedium, lp_algo,
                                                               threads, math_opt::Emphasis::kOff));
                }
                for (const auto &[c_lbl, sp_cold] : cold_attempts) {
                    math_opt::SolveArguments sargs;
                    sargs.parameters = sp_cold;
                    Clock::time_point s_t0 = now();
                    absl::StatusOr<math_opt::SolveResult> r_cold =
                        math_opt::Solve(model, primary_solver, sargs);
                    out.solve_time += seconds_since(s_t0);
                    if (!r_cold.ok()) continue;
                    po.iterations += r_cold->solve_stats.simplex_iterations;
                    auto [st, det] = map_lex_termination(r_cold->termination.reason);
                    if (is_solved_status(st) && r_cold->has_primal_feasible_solution()) {
                        res = std::move(*r_cold);
                        round_fb = false;
                        po.status = st;
                        po.solver_detail = std::string(c_lbl) + ":" + det;
                        solver = make_incremental();
                        break;
                    }
                    if (det != "imprecise") break;
                }
            }

            /* Stage 4: cold fallback solver (for HiGHS LP: barrier -> default auto) */
            if (!is_solved_status(po.status) && fallback_solver.has_value()) {
                round_fb = true;
                po.used_fallback = true;
                std::vector<std::pair<const char *, math_opt::SolveParameters> > fb_attempts;
                if (*fallback_solver == math_opt::SolverType::kHighs && !has_integers) {
                    fb_attempts.emplace_back(
                        "highs_barrier",
                        make_lex_solve_params(*fallback_solver, rem_time, rel_gap,
                                              math_opt::Emphasis::kMedium,
                                              math_opt::LPAlgorithm::kBarrier, threads));
                    fb_attempts.emplace_back(
                        "highs_auto",
                        make_lex_solve_params(*fallback_solver, rem_time, rel_gap,
                                              math_opt::Emphasis::kMedium, std::nullopt, threads));
                } else {
                    fb_attempts.emplace_back(
                        "fallback",
                        make_lex_solve_params(*fallback_solver, rem_time, rel_gap,
                                              math_opt::Emphasis::kMedium, std::nullopt, threads));
                }
                std::string fb_dets;
                bool recovered = false;
                for (const auto &[fb_lbl, sp_fb] : fb_attempts) {
                    math_opt::SolveArguments sargs;
                    sargs.parameters = sp_fb;
                    Clock::time_point s_t0 = now();
                    absl::StatusOr<math_opt::SolveResult> r_fb =
                        math_opt::Solve(model, *fallback_solver, sargs);
                    out.solve_time += seconds_since(s_t0);
                    if (!r_fb.ok()) {
                        if (!fb_dets.empty()) fb_dets += "|";
                        fb_dets += std::string(fb_lbl) + ":error";
                        continue;
                    }
                    po.iterations += r_fb->solve_stats.simplex_iterations;
                    auto [st, det] = map_lex_termination(r_fb->termination.reason);
                    if (is_solved_status(st) && r_fb->has_primal_feasible_solution()) {
                        res = std::move(*r_fb);
                        po.status = st;
                        po.solver_detail = std::string(fb_lbl) + ":" + det;
                        solver = make_incremental();
                        recovered = true;
                        break;
                    }
                    if (!fb_dets.empty()) fb_dets += "|";
                    fb_dets += std::string(fb_lbl) + ":" + det;
                }
                if (!recovered && !fb_dets.empty()) po.solver_detail += "|" + fb_dets;
            }

            if (!is_solved_status(po.status) || !res || !res->has_primal_feasible_solution()) {
                if (is_solved_status(po.status)) {
                    po.status = "not_solved";
                    po.solver_detail = "no_primal_solution";
                }
                break;
            }

            const auto &pv = res->variable_values();
            for (size_t i = 0; i < n_vars; i++) {
                auto it = pv.find(vlist[i]);
                cur_x[i] = (it != pv.end()) ? it->second : 0.0;
            }
            has_cur_x = true;
            po.objective_value = res->objective_value() * obj_scale;
            if (!res->solutions.empty() && res->solutions[0].basis.has_value())
                basis = res->solutions[0].basis;
            else if (round_fb)
                basis.reset();

            if (lazy.n_rows == 0 || group_ranges.empty()) break;

            lazy.spmv(cur_x, lhs);
            separate_lazy_groups(lhs, lazy, active_lazy, group_ranges, lazy_tol, new_cuts);
            if (new_cuts.empty()) break;

            for (size_t r_idx : new_cuts) {
                active_lazy[r_idx] = 1;
                math_opt::LinearConstraint ct =
                    model.AddLinearConstraint(lazy.lb[r_idx], lazy.ub[r_idx]);
                for (size_t k = lazy.csr_ptr[r_idx]; k < lazy.csr_ptr[r_idx + 1]; k++)
                    model.set_coefficient(ct, vlist[lazy.csr_col[k]], lazy.csr_val[k]);
                if (basis.has_value()) basis->constraint_status[ct] = math_opt::BasisStatus::kBasic;
                po.cuts_added++;
            }
        }

        po.wall_time = seconds_since(p_t0);
        bool pass_ok = is_solved_status(po.status) && has_cur_x && po.objective_value.has_value();
        double pass_obj_val = po.objective_value.value_or(0.0);

        if (log_passes) {
            if (po.objective_value.has_value()) {
                std::printf(
                    "  [lex %zu %s] obj=%.1f (%.1fs, it=%lld, r=%lld, +cuts=%lld, %s, %s)\n",
                    out.pass_results.size() + 1, po.name.c_str(), *po.objective_value, po.wall_time,
                    static_cast<long long>(po.iterations), static_cast<long long>(po.cut_rounds),
                    static_cast<long long>(po.cuts_added), po.warm_started ? "warm" : "cold",
                    po.solver_detail.c_str());
            } else {
                std::printf("  [lex %zu %s] obj=nan (%.1fs, it=%lld, r=%lld, +cuts=%lld, %s, %s)\n",
                            out.pass_results.size() + 1, po.name.c_str(), po.wall_time,
                            static_cast<long long>(po.iterations),
                            static_cast<long long>(po.cut_rounds),
                            static_cast<long long>(po.cuts_added),
                            po.warm_started ? "warm" : "cold", po.solver_detail.c_str());
            }
            std::fflush(stdout);
        }

        const char *recorded_status = po.status;
        out.pass_results.push_back(std::move(po));

        if (!pass_ok) {
            if (p.halt_on_failure && out.has_last_x) {
                out.overall_status = "feasible";
                break;
            }
            out.overall_status = recorded_status;
            break;
        }

        out.has_last_x = true;
        out.last_x = cur_x;

        if (p.lock) {
            std::vector<LockGroupSpec> default_group;
            const std::vector<LockGroupSpec> *groups_ptr = &p.lock_groups;
            if (p.lock_groups.empty()) {
                LockGroupSpec g;
                g.terms = p.obj_terms;
                g.maximize = p.maximize;
                g.rel_tolerance = p.rel_tolerance;
                g.abs_tolerance = p.abs_tolerance;
                g.use_objective_value = true;
                default_group.push_back(std::move(g));
                groups_ptr = &default_group;
            }
            for (const auto &lg : *groups_ptr) {
                if (lg.terms.empty()) continue;
                double ref_val = 0.0;
                if (lg.use_objective_value) {
                    ref_val = pass_obj_val;
                } else {
                    for (const auto &[ci, cf] : lg.terms)
                        ref_val += cf * cur_x[ci];
                }
                double tol =
                    std::max(lg.abs_tolerance, lg.rel_tolerance * std::max(1.0, std::abs(ref_val)));
                double lb =
                    lg.maximize ? (ref_val - tol) : -std::numeric_limits<double>::infinity();
                double ub = lg.maximize ? std::numeric_limits<double>::infinity() : (ref_val + tol);
                math_opt::LinearConstraint ct = model.AddLinearConstraint(lb, ub);
                for (const auto &[ci, cf] : lg.terms)
                    model.set_coefficient(ct, vlist[ci], cf);
                if (basis.has_value()) basis->constraint_status[ct] = math_opt::BasisStatus::kBasic;
            }
        }
    }

    return out;
}

EastValue *build_pass_results_array(EastType *arr_t, const std::vector<LexPassOutcome> &outcomes,
                                    const char *fn)
{
    EastType *elem_t = element_type(arr_t, fn);
    EastType *status_t = field_type(elem_t, "status", fn);
    EastType *obj_t = field_type(elem_t, "objective_value", fn);
    EastValue *arr = array(arr_t, fn, outcomes.size());
    for (const auto &po : outcomes) {
        StructBuilder sb(elem_t, fn);
        sb.set("name", string(po.name));
        sb.set("status", status(status_t, po.status));
        sb.set("objective_value", po.objective_value.has_value()
                                      ? some(obj_t, east_float(*po.objective_value))
                                      : none(obj_t));
        sb.set("wall_time", east_float(po.wall_time));
        sb.set("iterations", east_integer(po.iterations));
        sb.set("cut_rounds", east_integer(po.cut_rounds));
        sb.set("cuts_added", east_integer(po.cuts_added));
        sb.set("warm_started", east_boolean(po.warm_started));
        sb.set("used_fallback", east_boolean(po.used_fallback));
        sb.set("solver_detail", string(po.solver_detail));
        push(arr, sb.build());
    }
    return arr;
}

EvalResult linear_solve_columns_lexicographic(EastValue **args, size_t num_args, EastType *out)
{
    const char *fn = "google_or_linear_solve_columns_lexicographic";
    if (num_args != 3) throw Error(msg(fn, "takes a model, passes and a config"));
    Clock::time_point t0 = now();
    EastValue *model_data = args[0];
    EastValue *passes_data = args[1];
    EastValue *config = args[2];

    EastType *status_t = field_type(out, "status", fn);
    EastType *pass_results_t = field_type(out, "pass_results", fn);

    std::vector<double> var_lower = vector_floats(field(model_data, "var_lower", fn), fn);
    std::vector<double> var_upper = vector_floats(field(model_data, "var_upper", fn), fn);
    std::vector<bool> var_integer = vector_booleans(field(model_data, "var_integer", fn), fn);
    std::vector<double> row_lower = vector_floats(field(model_data, "row_lower", fn), fn);
    std::vector<double> row_upper = vector_floats(field(model_data, "row_upper", fn), fn);
    std::vector<int64_t> row_ptr = vector_integers(field(model_data, "row_ptr", fn), fn);
    std::vector<int64_t> col_ix = vector_integers(field(model_data, "col_ix", fn), fn);
    std::vector<double> coeff = vector_floats(field(model_data, "coeff", fn), fn);

    std::vector<double> lazy_row_lower = vector_floats(field(model_data, "lazy_row_lower", fn), fn);
    std::vector<double> lazy_row_upper = vector_floats(field(model_data, "lazy_row_upper", fn), fn);
    std::vector<int64_t> lazy_row_ptr = vector_integers(field(model_data, "lazy_row_ptr", fn), fn);
    std::vector<int64_t> lazy_col_ix = vector_integers(field(model_data, "lazy_col_ix", fn), fn);
    std::vector<double> lazy_coeff = vector_floats(field(model_data, "lazy_coeff", fn), fn);
    EastValue *lazy_groups_data = field(model_data, "lazy_groups", fn);
    double lazy_tol = std::max(COEFF_EPS, as_float(field(model_data, "lazy_tolerance", fn), fn));

    size_t n_vars = var_lower.size();
    if (var_upper.size() != n_vars || var_integer.size() != n_vars)
        throw Error(msg(fn, "var_lower, var_upper and var_integer must have one entry per "
                            "variable; got " +
                                std::to_string(n_vars) + ", " + std::to_string(var_upper.size()) +
                                " and " + std::to_string(var_integer.size())));
    size_t n_rows = row_lower.size();
    if (row_upper.size() != n_rows)
        throw Error(msg(fn, "row_lower has " + std::to_string(n_rows) +
                                " entries but row_upper has " + std::to_string(row_upper.size())));
    check_lex_rows(fn, "static", n_vars, row_ptr, col_ix, coeff.size(), n_rows);

    size_t n_lazy = lazy_row_lower.size();
    if (lazy_row_upper.size() != n_lazy)
        throw Error(msg(fn, "lazy_row_lower has " + std::to_string(n_lazy) +
                                " entries but lazy_row_upper has " +
                                std::to_string(lazy_row_upper.size())));
    check_lex_rows(fn, "lazy", n_vars, lazy_row_ptr, lazy_col_ix, lazy_coeff.size(), n_lazy);

    std::vector<LazyGroupRange> group_ranges;
    size_t n_groups = length(lazy_groups_data, fn);
    group_ranges.reserve(n_groups);
    for (size_t g = 0; g < n_groups; g++) {
        EastValue *grp = at(lazy_groups_data, g);
        int64_t gs = as_integer(field(grp, "start", fn), fn);
        int64_t ge = as_integer(field(grp, "end", fn), fn);
        if (gs < 0 || ge < gs || ge > static_cast<int64_t>(n_lazy))
            throw Error(msg(fn, "lazy_groups range [" + std::to_string(gs) + ", " +
                                    std::to_string(ge) + ") is out of bounds for " +
                                    std::to_string(n_lazy) + " lazy rows"));
        if (ge > gs) {
            group_ranges.push_back({static_cast<size_t>(gs), static_cast<size_t>(ge),
                                    as_boolean(field(grp, "island_midpoint", fn), fn)});
        }
    }

    size_t n_passes = length(passes_data, fn);
    if (n_vars == 0 || n_passes == 0) {
        double build_time = seconds_since(t0);
        StructBuilder r(out, fn);
        r.set("status", status(status_t, "optimal"));
        r.set("pass_results", array(pass_results_t, fn, 0));
        r.set("values", float_vector({}));
        r.set("build_time", east_float(build_time));
        r.set("solve_time", east_float(0.0));
        double wall_time = seconds_since(t0);
        r.set("wall_time", east_float(wall_time));
        note_bridge(fn, build_time, wall_time - build_time);
        return eval_ok(r.build());
    }

    bool has_integers = false;
    math_opt::Model model("east_lex_columns_lp");
    std::vector<math_opt::Variable> vlist;
    vlist.reserve(n_vars);
    for (size_t i = 0; i < n_vars; i++) {
        has_integers = has_integers || var_integer[i];
        vlist.push_back(model.AddVariable(clamp_bound(var_lower[i]), clamp_bound(var_upper[i]),
                                          var_integer[i]));
    }

    SparseAccumulator acc(n_vars);
    for (size_t r = 0; r < n_rows; r++) {
        math_opt::LinearConstraint ct =
            model.AddLinearConstraint(clamp_bound(row_lower[r]), clamp_bound(row_upper[r]));
        acc.reset();
        for (int64_t k = row_ptr[r]; k < row_ptr[r + 1]; k++)
            acc.add(static_cast<size_t>(col_ix[static_cast<size_t>(k)]),
                    coeff[static_cast<size_t>(k)]);
        for (size_t c : acc.cols) {
            double v = acc.val[c];
            if (std::abs(v) > COEFF_EPS) model.set_coefficient(ct, vlist[c], v);
        }
    }

    LazyMatrix lazy;
    lazy.n_rows = n_lazy;
    lazy.n_vars = n_vars;
    if (n_lazy > 0) {
        lazy.csr_ptr.reserve(n_lazy + 1);
        lazy.csr_col.reserve(lazy_col_ix.size());
        lazy.csr_val.reserve(lazy_coeff.size());
        lazy.lb.resize(n_lazy);
        lazy.ub.resize(n_lazy);
        lazy.csr_ptr.push_back(0);
        for (size_t r = 0; r < n_lazy; r++) {
            lazy.lb[r] = clamp_bound(lazy_row_lower[r]);
            lazy.ub[r] = clamp_bound(lazy_row_upper[r]);
            acc.reset();
            for (int64_t k = lazy_row_ptr[r]; k < lazy_row_ptr[r + 1]; k++)
                acc.add(static_cast<size_t>(lazy_col_ix[static_cast<size_t>(k)]),
                        lazy_coeff[static_cast<size_t>(k)]);
            for (size_t c : acc.cols) {
                double v = acc.val[c];
                if (std::abs(v) > COEFF_EPS) {
                    lazy.csr_col.push_back(c);
                    lazy.csr_val.push_back(v);
                }
            }
            lazy.csr_ptr.push_back(lazy.csr_col.size());
        }
        lazy.build_csc();
    }

    std::vector<LexPassSpec> passes;
    passes.reserve(n_passes);
    for (size_t i = 0; i < n_passes; i++) {
        EastValue *p = at(passes_data, i);
        LexPassSpec ps;
        ps.name = std::string(as_string(field(p, "name", fn), fn));
        ps.obj_terms = sum_sparse_vectors(fn, "pass '" + ps.name + "' objective", n_vars,
                                          vector_integers(field(p, "obj_col_ix", fn), fn),
                                          vector_floats(field(p, "obj_coeff", fn), fn), acc);
        ps.maximize = as_boolean(field(p, "maximize", fn), fn);
        ps.lock = as_boolean(field(p, "lock", fn), fn);
        ps.rel_tolerance = as_float(field(p, "rel_tolerance", fn), fn);
        ps.abs_tolerance = as_float(field(p, "abs_tolerance", fn), fn);
        if (EastValue *mt = some_value(field(p, "max_time_seconds", fn), fn))
            ps.max_time_seconds = as_float(mt, fn);
        ps.halt_on_failure = as_boolean(field(p, "halt_on_failure", fn), fn);
        if (EastValue *lgs = some_value(field(p, "lock_groups", fn), fn)) {
            size_t n_lg = length(lgs, fn);
            ps.lock_groups.reserve(n_lg);
            for (size_t j = 0; j < n_lg; j++) {
                EastValue *lg = at(lgs, j);
                LockGroupSpec lgspec;
                lgspec.terms = sum_sparse_vectors(fn, "pass '" + ps.name + "' lock_group", n_vars,
                                                  vector_integers(field(lg, "col_ix", fn), fn),
                                                  vector_floats(field(lg, "coeff", fn), fn), acc);
                lgspec.maximize = as_boolean(field(lg, "maximize", fn), fn);
                lgspec.rel_tolerance = as_float(field(lg, "rel_tolerance", fn), fn);
                lgspec.abs_tolerance = as_float(field(lg, "abs_tolerance", fn), fn);
                lgspec.use_objective_value = as_boolean(field(lg, "use_objective_value", fn), fn);
                ps.lock_groups.push_back(std::move(lgspec));
            }
        }
        passes.push_back(std::move(ps));
    }

    LexRunOutcome outcome = run_mathopt_lexicographic(t0, model, vlist, has_integers, lazy,
                                                      group_ranges, lazy_tol, passes, config, fn);

    StructBuilder r(out, fn);
    r.set("status", status(status_t, outcome.overall_status));
    r.set("pass_results", build_pass_results_array(pass_results_t, outcome.pass_results, fn));
    r.set("values", float_vector(outcome.has_last_x ? outcome.last_x : std::vector<double>{}));
    r.set("build_time", east_float(outcome.build_time));
    r.set("solve_time", east_float(outcome.solve_time));
    double wall_time = seconds_since(t0);
    r.set("wall_time", east_float(wall_time));
    note_bridge(fn, outcome.build_time, wall_time - outcome.build_time - outcome.solve_time);
    return eval_ok(r.build());
}

EvalResult linear_solve_lexicographic(EastValue **args, size_t num_args, EastType *out)
{
    const char *fn = "google_or_linear_solve_lexicographic";
    if (num_args != 3) throw Error(msg(fn, "takes a model, passes and a config"));
    Clock::time_point t0 = now();
    EastValue *model_data = args[0];
    EastValue *passes_data = args[1];
    EastValue *config = args[2];

    EastType *status_t = field_type(out, "status", fn);
    EastType *pass_results_t = field_type(out, "pass_results", fn);
    EastType *assignments_t = field_type(out, "assignments", fn);

    EastValue *variables_data = field(model_data, "variables", fn);
    EastValue *constraints_data = field(model_data, "constraints", fn);
    EastValue *lazy_groups_data = field(model_data, "lazy_groups", fn);
    double lazy_tol = std::max(COEFF_EPS, as_float(field(model_data, "lazy_tolerance", fn), fn));

    size_t n_vars = length(variables_data, fn);
    size_t n_passes = length(passes_data, fn);
    if (n_vars == 0 || n_passes == 0) {
        StructBuilder r(out, fn);
        r.set("status", status(status_t, "optimal"));
        r.set("pass_results", array(pass_results_t, fn, 0));
        r.set("assignments", dict(assignments_t, fn));
        r.set("wall_time", east_float(seconds_since(t0)));
        return eval_ok(r.build());
    }

    math_opt::Model model("east_lex_lp");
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
        double lb = clamp_bound(as_float(field(v, "lower_bound", fn), fn));
        double ub = clamp_bound(as_float(field(v, "upper_bound", fn), fn));
        bool is_int = as_boolean(field(v, "is_integer", fn), fn);
        has_integers = has_integers || is_int;
        vlist.push_back(model.AddVariable(lb, ub, is_int, name));
        vidx[name] = i;
        v_names.push_back(std::move(name));
    }

    SparseAccumulator acc(n_vars);
    for (size_t i = 0, n = length(constraints_data, fn); i < n; i++) {
        EastValue *c = at(constraints_data, i);
        math_opt::LinearConstraint ct =
            model.AddLinearConstraint(clamp_bound(as_float(field(c, "lower_bound", fn), fn)),
                                      clamp_bound(as_float(field(c, "upper_bound", fn), fn)));
        for (const auto &[ci, cf] : sum_named_terms(field(c, "terms", fn), vidx, acc, fn))
            model.set_coefficient(ct, vlist[ci], cf);
    }

    LazyMatrix lazy;
    lazy.n_vars = n_vars;
    lazy.csr_ptr.push_back(0);
    std::vector<LazyGroupRange> group_ranges;
    for (size_t g = 0, ng = length(lazy_groups_data, fn); g < ng; g++) {
        EastValue *grp = at(lazy_groups_data, g);
        EastValue *cons = field(grp, "constraints", fn);
        size_t g_start = lazy.n_rows;
        for (size_t j = 0, m = length(cons, fn); j < m; j++) {
            EastValue *c = at(cons, j);
            auto terms = sum_named_terms(field(c, "terms", fn), vidx, acc, fn);
            if (terms.empty()) continue;
            lazy.lb.push_back(clamp_bound(as_float(field(c, "lower_bound", fn), fn)));
            lazy.ub.push_back(clamp_bound(as_float(field(c, "upper_bound", fn), fn)));
            for (const auto &[ci, cf] : terms) {
                lazy.csr_col.push_back(ci);
                lazy.csr_val.push_back(cf);
            }
            lazy.csr_ptr.push_back(lazy.csr_col.size());
            lazy.n_rows++;
        }
        size_t g_end = lazy.n_rows;
        if (g_end > g_start) {
            group_ranges.push_back(
                {g_start, g_end, as_boolean(field(grp, "island_midpoint", fn), fn)});
        }
    }
    if (lazy.n_rows > 0) lazy.build_csc();

    std::vector<LexPassSpec> passes;
    passes.reserve(n_passes);
    for (size_t i = 0; i < n_passes; i++) {
        EastValue *p = at(passes_data, i);
        EastValue *obj_def = field(p, "objective", fn);
        LexPassSpec ps;
        ps.name = std::string(as_string(field(p, "name", fn), fn));
        ps.obj_terms = sum_named_terms(field(obj_def, "terms", fn), vidx, acc, fn);
        ps.maximize = as_boolean(field(obj_def, "maximize", fn), fn);
        ps.lock = as_boolean(field(p, "lock", fn), fn);
        ps.rel_tolerance = as_float(field(p, "rel_tolerance", fn), fn);
        ps.abs_tolerance = as_float(field(p, "abs_tolerance", fn), fn);
        if (EastValue *mt = some_value(field(p, "max_time_seconds", fn), fn))
            ps.max_time_seconds = as_float(mt, fn);
        ps.halt_on_failure = as_boolean(field(p, "halt_on_failure", fn), fn);
        if (EastValue *lgs = some_value(field(p, "lock_groups", fn), fn)) {
            size_t n_lg = length(lgs, fn);
            ps.lock_groups.reserve(n_lg);
            for (size_t j = 0; j < n_lg; j++) {
                EastValue *lg = at(lgs, j);
                LockGroupSpec lgspec;
                lgspec.terms = sum_named_terms(field(lg, "terms", fn), vidx, acc, fn);
                lgspec.maximize = as_boolean(field(lg, "maximize", fn), fn);
                lgspec.rel_tolerance = as_float(field(lg, "rel_tolerance", fn), fn);
                lgspec.abs_tolerance = as_float(field(lg, "abs_tolerance", fn), fn);
                lgspec.use_objective_value = as_boolean(field(lg, "use_objective_value", fn), fn);
                ps.lock_groups.push_back(std::move(lgspec));
            }
        }
        passes.push_back(std::move(ps));
    }

    LexRunOutcome outcome = run_mathopt_lexicographic(t0, model, vlist, has_integers, lazy,
                                                      group_ranges, lazy_tol, passes, config, fn);

    EastValue *assignments = dict(assignments_t, fn);
    if (outcome.has_last_x) {
        for (size_t i = 0; i < n_vars; i++) {
            double val = outcome.last_x[i];
            if (std::abs(val) > COEFF_EPS)
                dict_put(assignments, string(v_names[i]), east_float(val));
        }
    }

    StructBuilder r(out, fn);
    r.set("status", status(status_t, outcome.overall_status));
    r.set("pass_results", build_pass_results_array(pass_results_t, outcome.pass_results, fn));
    r.set("assignments", assignments);
    double wall_time = seconds_since(t0);
    r.set("wall_time", east_float(wall_time));
    note_bridge(fn, outcome.build_time, wall_time - outcome.build_time - outcome.solve_time);
    return eval_ok(r.build());
}

} // namespace

namespace east_ds
{

void register_google_or_linear_lex(PlatformRegistry *reg)
{
    platform_registry_add(reg, "google_or_linear_solve_columns_lexicographic",
                          &platform_call<linear_solve_columns_lexicographic>, false);
    platform_registry_add(reg, "google_or_linear_solve_lexicographic",
                          &platform_call<linear_solve_lexicographic>, false);
}

} // namespace east_ds
