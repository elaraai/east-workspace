#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Persistent incremental lexicographic LP/MIP solvers on OR-Tools MathOpt.

Provides basis-warm-started multi-pass lexicographic solving with lazy-constraint
separation (including contiguous island midpoint selection), independent
multi-group objective locks, and a 4-stage numerical recovery ladder across
GLOP, HiGHS, and GSCIP:

- :func:`linear_solve_columns_lexicographic` (``google_or_linear_solve_columns_lexicographic``):
  columnar CSR static + lazy model and sparse per-pass objectives/locks.
- :func:`linear_solve_lexicographic` (``google_or_linear_solve_lexicographic``):
  named-variable counterpart sharing the same MathOpt ``IncrementalSolver`` engine.
"""

from __future__ import annotations

import datetime as dt
import importlib
import math
import time
from typing import Any

import numpy as np
from east import none, some, variant
from east.runtime.platform import platform_function, platform_functions
from east.types.types import (
    ArrayType,
    BooleanType,
    DictType,
    FloatType,
    IntegerType,
    NullType,
    OptionType,
    StringType,
    StructType,
    VariantType,
    VectorType,
)
from east.types.values import EastArray, EastDict, EastStruct, EastVariant, EastVector

from east_py_datascience.google_or.types import (
    GoogleOrStatusType,
    LinearConstraintDefType,
    LinearObjectiveType,
    LinearSolverType,
    LinearTermType,
    LinearVarType,
    _check_google_or_columns_support,
    _check_google_or_support,
)

_COEFF_EPS = 1e-12
_GLOP_TIGHT_TOL = 1e-9

# ============================================================================
# Type Definitions
# ============================================================================

LinearAlgorithmType = VariantType(
    [
        ("auto", NullType),
        ("barrier", NullType),
        ("dual_simplex", NullType),
        ("first_order", NullType),
        ("primal_simplex", NullType),
    ]
)
"""LP algorithm selection for MathOpt linear solvers."""

LinearLexConfigType = StructType(
    [
        ("solver", OptionType(LinearSolverType)),
        ("fallback_solver", OptionType(LinearSolverType)),
        ("max_time_seconds", OptionType(FloatType)),
        ("relative_gap_limit", OptionType(FloatType)),
        ("lp_algorithm", OptionType(LinearAlgorithmType)),
        ("presolve_first_pass", OptionType(BooleanType)),
        ("threads", OptionType(IntegerType)),
        ("log_passes", OptionType(BooleanType)),
    ]
)
"""Solver configuration for incremental lexicographic LP/MIP solving."""

LinearLexPassResultType = StructType(
    [
        ("name", StringType),
        ("status", GoogleOrStatusType),
        ("objective_value", OptionType(FloatType)),
        ("wall_time", FloatType),
        ("iterations", IntegerType),
        ("cut_rounds", IntegerType),
        ("cuts_added", IntegerType),
        ("warm_started", BooleanType),
        ("used_fallback", BooleanType),
        ("solver_detail", StringType),
    ]
)
"""Per-pass solve telemetry for a lexicographic LP/MIP run."""

LinearLexLazyGroupRangeType = StructType(
    [
        ("start", IntegerType),
        ("end", IntegerType),
        ("island_midpoint", BooleanType),
    ]
)
"""Contiguous row range ``[start, end)`` in a columnar lazy CSR matrix."""

LinearLexColumnsLockGroupType = StructType(
    [
        ("col_ix", VectorType(IntegerType)),
        ("coeff", VectorType(FloatType)),
        ("maximize", BooleanType),
        ("rel_tolerance", FloatType),
        ("abs_tolerance", FloatType),
        ("use_objective_value", BooleanType),
    ]
)
"""Independent objective-floor/ceiling lock group for a columnar lexicographic pass."""

LinearLexColumnsPassType = StructType(
    [
        ("name", StringType),
        ("obj_col_ix", VectorType(IntegerType)),
        ("obj_coeff", VectorType(FloatType)),
        ("maximize", BooleanType),
        ("lock", BooleanType),
        ("lock_groups", OptionType(ArrayType(LinearLexColumnsLockGroupType))),
        ("rel_tolerance", FloatType),
        ("abs_tolerance", FloatType),
        ("max_time_seconds", OptionType(FloatType)),
        ("halt_on_failure", BooleanType),
    ]
)
"""One prioritized pass over a shared columnar lexicographic model."""

LinearLexColumnsModelType = StructType(
    [
        ("var_lower", VectorType(FloatType)),
        ("var_upper", VectorType(FloatType)),
        ("var_integer", VectorType(BooleanType)),
        ("row_lower", VectorType(FloatType)),
        ("row_upper", VectorType(FloatType)),
        ("row_ptr", VectorType(IntegerType)),
        ("col_ix", VectorType(IntegerType)),
        ("coeff", VectorType(FloatType)),
        ("lazy_row_lower", VectorType(FloatType)),
        ("lazy_row_upper", VectorType(FloatType)),
        ("lazy_row_ptr", VectorType(IntegerType)),
        ("lazy_col_ix", VectorType(IntegerType)),
        ("lazy_coeff", VectorType(FloatType)),
        ("lazy_groups", ArrayType(LinearLexLazyGroupRangeType)),
        ("lazy_tolerance", FloatType),
    ]
)
"""Shared columnar base model (static CSR + lazy CSR) for lexicographic solving."""

LinearLexColumnsResultType = StructType(
    [
        ("status", GoogleOrStatusType),
        ("pass_results", ArrayType(LinearLexPassResultType)),
        ("values", VectorType(FloatType)),
        ("build_time", FloatType),
        ("solve_time", FloatType),
        ("wall_time", FloatType),
    ]
)
"""Complete output of :func:`linear_solve_columns_lexicographic`."""

LinearLexLockGroupType = StructType(
    [
        ("terms", ArrayType(LinearTermType)),
        ("maximize", BooleanType),
        ("rel_tolerance", FloatType),
        ("abs_tolerance", FloatType),
        ("use_objective_value", BooleanType),
    ]
)
"""Independent objective-floor/ceiling lock group for a named lexicographic pass."""

LinearLexPassType = StructType(
    [
        ("name", StringType),
        ("objective", LinearObjectiveType),
        ("lock", BooleanType),
        ("lock_groups", OptionType(ArrayType(LinearLexLockGroupType))),
        ("rel_tolerance", FloatType),
        ("abs_tolerance", FloatType),
        ("max_time_seconds", OptionType(FloatType)),
        ("halt_on_failure", BooleanType),
    ]
)
"""One prioritized pass over a shared named-variable lexicographic model."""

LinearLazyGroupType = StructType(
    [
        ("constraints", ArrayType(LinearConstraintDefType)),
        ("island_midpoint", BooleanType),
    ]
)
"""Named lazy-constraint group sharing a separation mode."""

LinearLexModelType = StructType(
    [
        ("variables", ArrayType(LinearVarType)),
        ("constraints", ArrayType(LinearConstraintDefType)),
        ("lazy_groups", ArrayType(LinearLazyGroupType)),
        ("lazy_tolerance", FloatType),
    ]
)
"""Shared named-variable base model for :func:`linear_solve_lexicographic`."""

LinearLexResultType = StructType(
    [
        ("status", GoogleOrStatusType),
        ("pass_results", ArrayType(LinearLexPassResultType)),
        ("assignments", DictType(StringType, FloatType)),
        ("wall_time", FloatType),
    ]
)
"""Complete output of :func:`linear_solve_lexicographic`."""


# ============================================================================
# Shared Helpers & Validation
# ============================================================================


def _lex_error(fn: str, message: str) -> RuntimeError:
    return RuntimeError(f"{fn}: {message}")


def _clamp_bound(val: float) -> float:
    if math.isinf(val):
        return -math.inf if val < 0 else math.inf
    return val


def _check_lex_rows(
    fn: str,
    label: str,
    n_vars: int,
    row_ptr: np.ndarray,
    col_ix: np.ndarray,
    n_coeff: int,
    n_rows: int,
) -> None:
    """Validate CSR structure, accepting both ``[0]`` and ``[]`` when ``n_rows == 0``."""
    if len(col_ix) != n_coeff:
        raise _lex_error(
            fn, f"{label} col_ix has {len(col_ix)} entries but coeff has {n_coeff}: one coefficient per term"
        )
    if n_rows == 0 and len(row_ptr) == 0:
        if len(col_ix) != 0:
            raise _lex_error(fn, f"{label} has 0 rows and empty row_ptr but {len(col_ix)} terms")
        return
    if len(row_ptr) != n_rows + 1:
        raise _lex_error(
            fn, f"{label} row_ptr has {len(row_ptr)} entries but there are {n_rows} rows: it needs {n_rows + 1}"
        )
    if len(row_ptr) > 0 and (int(row_ptr[0]) != 0 or int(row_ptr[-1]) != len(col_ix)):
        raise _lex_error(
            fn,
            f"{label} row_ptr must start at 0 and end at the term count {len(col_ix)}, "
            f"got {int(row_ptr[0])} and {int(row_ptr[-1])}",
        )
    if len(row_ptr) > 1 and bool((np.diff(row_ptr) < 0).any()):
        raise _lex_error(fn, f"{label} row_ptr must not decrease")
    if len(col_ix) > 0 and (bool((col_ix < 0).any()) or bool((col_ix >= n_vars).any())):
        upper = n_vars - 1 if n_vars > 0 else 0
        raise _lex_error(fn, f"{label} col_ix names a variable outside 0 .. {upper}")


def _sum_sparse_vectors(
    fn: str,
    label: str,
    n_vars: int,
    col_ix: np.ndarray,
    coeff: np.ndarray,
) -> dict[int, float]:
    if len(col_ix) != len(coeff):
        raise _lex_error(
            fn, f"{label} col_ix has {len(col_ix)} entries but coeff has {len(coeff)}"
        )
    if len(col_ix) > 0 and (bool((col_ix < 0).any()) or bool((col_ix >= n_vars).any())):
        upper = n_vars - 1 if n_vars > 0 else 0
        raise _lex_error(fn, f"{label} col_ix names a variable outside 0 .. {upper}")
    acc: dict[int, float] = {}
    for ci, cf in zip(col_ix.tolist(), coeff.tolist(), strict=True):
        val = float(cf)
        if abs(val) <= _COEFF_EPS:
            continue
        idx = int(ci)
        acc[idx] = acc.get(idx, 0.0) + val
    return {idx: cf for idx, cf in acc.items() if abs(cf) > _COEFF_EPS}


def _sum_named_terms(terms: Any, vidx: dict[str, int]) -> dict[int, float]:
    """Sum duplicate variable entries within a linear expression and drop exact zeros."""
    acc: dict[int, float] = {}
    for tm in terms:
        cf = float(tm["coeff"])
        if abs(cf) <= _COEFF_EPS:
            continue
        idx = vidx.get(str(tm["var"]))
        if idx is None:
            continue
        acc[idx] = acc.get(idx, 0.0) + cf
    return {idx: cf for idx, cf in acc.items() if abs(cf) > _COEFF_EPS}


def _mathopt_solver(solver_opt: EastVariant | None, has_integers: bool, mathopt: Any) -> Any:
    if solver_opt is not None:
        tag = solver_opt.type
        if tag == "glop":
            return mathopt.SolverType.GSCIP if has_integers else mathopt.SolverType.GLOP
        if tag == "highs":
            return mathopt.SolverType.HIGHS
        if tag == "scip":
            return mathopt.SolverType.GSCIP
    return mathopt.SolverType.GSCIP if has_integers else mathopt.SolverType.GLOP


def _mathopt_algorithm(algo_opt: EastVariant | None, mathopt: Any) -> Any:
    if algo_opt is None or algo_opt.type == "auto":
        return None
    mapping = {
        "primal_simplex": mathopt.LPAlgorithm.PRIMAL_SIMPLEX,
        "dual_simplex": mathopt.LPAlgorithm.DUAL_SIMPLEX,
        "barrier": mathopt.LPAlgorithm.BARRIER,
        "first_order": mathopt.LPAlgorithm.FIRST_ORDER,
    }
    return mapping.get(algo_opt.type)


def _lp_algo_supported(solver_type: Any, lp_algo: Any, mathopt: Any) -> bool:
    if lp_algo is None:
        return False
    if solver_type == mathopt.SolverType.GLOP:
        return lp_algo in (mathopt.LPAlgorithm.PRIMAL_SIMPLEX, mathopt.LPAlgorithm.DUAL_SIMPLEX)
    if solver_type == mathopt.SolverType.HIGHS:
        return lp_algo in (
            mathopt.LPAlgorithm.PRIMAL_SIMPLEX,
            mathopt.LPAlgorithm.DUAL_SIMPLEX,
            mathopt.LPAlgorithm.BARRIER,
        )
    return False


def _make_solve_params(
    mathopt: Any,
    solver_type: Any,
    time_limit_s: float | None,
    rel_gap: float | None,
    presolve: Any,
    lp_algo: Any,
    threads: int | None,
    scaling: Any = None,
    glop_params: Any = None,
) -> Any:
    kw: dict[str, Any] = {"presolve": presolve}
    if time_limit_s is not None and time_limit_s > 0.0:
        kw["time_limit"] = dt.timedelta(seconds=float(time_limit_s))
    if rel_gap is not None:
        kw["relative_gap_tolerance"] = float(rel_gap)
    if _lp_algo_supported(solver_type, lp_algo, mathopt):
        kw["lp_algorithm"] = lp_algo
    if threads is not None and threads > 0 and solver_type != mathopt.SolverType.HIGHS:
        kw["threads"] = int(threads)
    if scaling is not None and solver_type != mathopt.SolverType.HIGHS:
        kw["scaling"] = scaling
    if glop_params is not None and solver_type == mathopt.SolverType.GLOP:
        kw["glop"] = glop_params
    return mathopt.SolveParameters(**kw)


def _map_termination(reason: Any, mathopt: Any) -> tuple[str, str]:
    tr = mathopt.TerminationReason
    if reason == tr.OPTIMAL:
        return "optimal", "optimal"
    if reason == tr.FEASIBLE:
        return "feasible", "feasible"
    if reason == tr.INFEASIBLE:
        return "infeasible", "infeasible"
    if reason in (tr.UNBOUNDED, tr.INFEASIBLE_OR_UNBOUNDED):
        return "not_solved", "unbounded"
    if reason == tr.IMPRECISE:
        return "not_solved", "imprecise"
    if reason == tr.NO_SOLUTION_FOUND:
        return "not_solved", "time_limit"
    return "not_solved", str(reason).lower()


def _has_primal_solution(res: Any) -> bool:
    if res is None:
        return False
    fn = getattr(res, "has_primal_feasible_solution", None)
    if callable(fn):
        return bool(fn())
    return bool(getattr(res, "solutions", None))


def _separate_lazy_groups(
    lhs: np.ndarray,
    lazy_lb: np.ndarray,
    lazy_ub: np.ndarray,
    active_lazy: np.ndarray,
    group_ranges: list[tuple[int, int, bool]],
    lazy_tol: float,
) -> list[int]:
    """Identify violated inactive lazy rows, selecting midpoint-of-argmax-ties per contiguous island
    when ``island_midpoint=True``."""
    viol = np.maximum(0.0, np.maximum(lhs - lazy_ub, lazy_lb - lhs))
    viol[active_lazy] = 0.0
    out: list[int] = []
    for g_start, g_end, island_mid in group_ranges:
        gv = viol[g_start:g_end]
        if not np.any(gv > lazy_tol):
            continue
        if not island_mid:
            out.extend(int(g_start + k) for k in np.flatnonzero(gv > lazy_tol))
            continue
        ga = active_lazy[g_start:g_end]
        best_v = 0.0
        ties: list[int] = []
        for k in range(g_end - g_start):
            v = float(gv[k])
            if v <= lazy_tol or bool(ga[k]):
                if ties:
                    out.append(g_start + ties[len(ties) // 2])
                    best_v = 0.0
                    ties = []
            elif not ties or v > best_v + lazy_tol:
                best_v = v
                ties = [k]
            elif v >= best_v - lazy_tol:
                ties.append(k)
        if ties:
            out.append(g_start + ties[len(ties) // 2])
    return out


# Normalized pass representation shared by columnar & named frontends:
# (name, obj_acc, maximize, lock, lock_groups, rel_tol, abs_tol, max_time_s, halt_on_fail)
# Each lock group is (acc, maximize, rel_tol, abs_tol, use_objective_value)
_LockGroupSpec = tuple[dict[int, float], bool, float, float, bool]
_PassSpec = tuple[str, dict[int, float], bool, bool, list[_LockGroupSpec], float, float, float | None, bool]


def _run_mathopt_lexicographic(
    *,
    t_all: float,
    mathopt: Any,
    model: Any,
    vlist: list[Any],
    has_integers: bool,
    lazy_rows: list[tuple[dict[int, float], float, float]],
    lazy_csr: Any,
    lazy_lb: np.ndarray,
    lazy_ub: np.ndarray,
    group_ranges: list[tuple[int, int, bool]],
    lazy_tol: float,
    passes: list[_PassSpec],
    config: EastStruct,
) -> tuple[str, list[EastStruct], np.ndarray | None, float, float]:
    """Core persistent ``IncrementalSolver`` loop shared by both lexicographic APIs."""
    n_vars = len(vlist)
    n_lazy = len(lazy_rows)
    active_lazy = np.zeros(n_lazy, dtype=bool) if n_lazy > 0 else np.empty(0, dtype=bool)

    primary_solver = _mathopt_solver(config["solver"].unwrap_or(None), has_integers, mathopt)
    fb_opt = config["fallback_solver"].unwrap_or(None)
    fallback_solver = _mathopt_solver(fb_opt, has_integers, mathopt) if fb_opt is not None else None
    total_time_limit = config["max_time_seconds"].unwrap_or(None)
    rel_gap = config["relative_gap_limit"].unwrap_or(None)
    lp_algo = _mathopt_algorithm(config["lp_algorithm"].unwrap_or(None), mathopt)
    presolve_first = bool(config["presolve_first_pass"].unwrap_or(True))
    threads = config["threads"].unwrap_or(None)
    log_passes = bool(config["log_passes"].unwrap_or(False))

    # Lexicographic passes never consume duals or reduced costs; filtering them out
    # avoids constructing large per-round Python/protobuf dicts in MathOpt.
    no_duals = mathopt.LinearConstraintFilter(filtered_items=())
    no_rc = mathopt.VariableFilter(filtered_items=())
    mp_slim = mathopt.ModelSolveParameters(
        dual_values_filter=no_duals,
        reduced_costs_filter=no_rc,
    )

    solver = mathopt.IncrementalSolver(model, primary_solver)
    build_time = time.perf_counter() - t_all
    solve_time = 0.0

    basis: Any = None
    # True whenever `solver` does not yet hold the latest unpresolved full-model basis
    # (after a presolved solve or recreating `solver`). Once an unpresolved incremental
    # solve succeeds, C++ retains the basis in-place so subsequent rounds skip
    # re-serializing `initial_basis` through Python/protobuf.
    solver_needs_basis = True
    last_x: np.ndarray | None = None
    pass_results: list[EastStruct] = []
    overall_status = "optimal"

    for (
        p_name,
        obj_acc,
        obj_max,
        p_lock,
        p_lock_groups,
        p_rel_tol,
        p_abs_tol,
        p_time_lim,
        halt_on_fail,
    ) in passes:
        p_t0 = time.perf_counter()
        obj_scale = max((abs(cf) for cf in obj_acc.values()), default=1.0)
        if obj_scale <= _COEFF_EPS:
            obj_scale = 1.0

        model.objective.clear()
        if obj_max:
            model.maximize(0.0)
        else:
            model.minimize(0.0)
        for col_i, cf in obj_acc.items():
            model.objective.set_linear_coefficient(vlist[col_i], cf / obj_scale)

        p_iters = 0
        p_rounds = 0
        p_cuts = 0
        p_warm = False
        p_fb = False
        p_status = "not_solved"
        p_detail = "unknown"
        p_obj_val: float | None = None
        cur_x: np.ndarray | None = None

        while True:
            rem_time: float | None = float(p_time_lim) if p_time_lim is not None else None
            if total_time_limit is not None:
                budget = float(total_time_limit)
                raw_rem = budget - (time.perf_counter() - t_all)
                if raw_rem <= 0.0:
                    p_status, p_detail = "not_solved", "time_limit"
                    break
                rem_total = max(min(1.0, budget), raw_rem)
                rem_time = rem_total if rem_time is None else min(rem_time, rem_total)

            tried_warm = False
            res: Any = None
            p_rounds += 1
            if (
                basis is not None
                and not has_integers
                and primary_solver in (mathopt.SolverType.GLOP, mathopt.SolverType.HIGHS)
            ):
                tried_warm = True
                p_warm = True
                sp = _make_solve_params(
                    mathopt, primary_solver, rem_time, rel_gap,
                    mathopt.Emphasis.OFF, lp_algo, threads,
                )
                s_t0 = time.perf_counter()
                try:
                    mp_warm = (
                        mathopt.ModelSolveParameters(
                            dual_values_filter=no_duals,
                            reduced_costs_filter=no_rc,
                            initial_basis=basis,
                        )
                        if solver_needs_basis
                        else mp_slim
                    )
                    res = solver.solve(params=sp, model_params=mp_warm)
                    solve_time += time.perf_counter() - s_t0
                    p_iters += int(res.solve_stats.simplex_iterations)
                    p_status, p_detail = _map_termination(res.termination.reason, mathopt)
                    if p_status in ("optimal", "feasible"):
                        solver_needs_basis = False
                except Exception:
                    solve_time += time.perf_counter() - s_t0
                    basis = None
                    solver_needs_basis = True
                    p_status, p_detail = "not_solved", "basis_error"
                    solver = mathopt.IncrementalSolver(model, primary_solver)
            else:
                pre_mode = mathopt.Emphasis.MEDIUM if presolve_first else mathopt.Emphasis.OFF
                sp = _make_solve_params(
                    mathopt, primary_solver, rem_time, rel_gap, pre_mode, lp_algo, threads,
                )
                s_t0 = time.perf_counter()
                try:
                    res = solver.solve(params=sp, model_params=mp_slim)
                    solve_time += time.perf_counter() - s_t0
                    p_iters += int(res.solve_stats.simplex_iterations)
                    p_status, p_detail = _map_termination(res.termination.reason, mathopt)
                    solver_needs_basis = pre_mode != mathopt.Emphasis.OFF
                except Exception:
                    solve_time += time.perf_counter() - s_t0
                    solver_needs_basis = True
                    p_status, p_detail = "not_solved", "solver_error"
                    solver = mathopt.IncrementalSolver(model, primary_solver)

            # Stage 1a: warm GLOP imprecise recovery (unscaled, then tighter internal tolerances)
            if (
                p_status not in ("optimal", "feasible")
                and tried_warm
                and basis is not None
                and primary_solver == mathopt.SolverType.GLOP
                and p_detail == "imprecise"
            ):
                parameters_pb2 = importlib.import_module("ortools.glop.parameters_pb2")
                imprecise_retries = [
                    (
                        "warm_unscaled",
                        _make_solve_params(
                            mathopt, primary_solver, rem_time, rel_gap,
                            mathopt.Emphasis.OFF, lp_algo, threads, scaling=mathopt.Emphasis.OFF,
                        ),
                    ),
                    (
                        "warm_tight_tol",
                        _make_solve_params(
                            mathopt, primary_solver, rem_time, rel_gap,
                            mathopt.Emphasis.OFF, lp_algo, threads,
                            glop_params=parameters_pb2.GlopParameters(
                                primal_feasibility_tolerance=_GLOP_TIGHT_TOL,
                                dual_feasibility_tolerance=_GLOP_TIGHT_TOL,
                            ),
                        ),
                    ),
                ]
                for r_lbl, sp_imp in imprecise_retries:
                    s_t0 = time.perf_counter()
                    try:
                        res_imp = mathopt.solve(
                            model, primary_solver, params=sp_imp,
                            model_params=mathopt.ModelSolveParameters(
                                dual_values_filter=no_duals,
                                reduced_costs_filter=no_rc,
                                initial_basis=basis,
                            ),
                        )
                        solve_time += time.perf_counter() - s_t0
                        p_iters += int(res_imp.solve_stats.simplex_iterations)
                        imp_st, imp_det = _map_termination(res_imp.termination.reason, mathopt)
                        if imp_st in ("optimal", "feasible") and _has_primal_solution(res_imp):
                            res = res_imp
                            p_status, p_detail = imp_st, f"{r_lbl}:{imp_det}"
                            solver = mathopt.IncrementalSolver(model, primary_solver)
                            solver_needs_basis = True
                            break
                    except Exception:
                        solve_time += time.perf_counter() - s_t0
                        break

            # Stage 1b: warm primal-simplex retry on GLOP
            if (
                p_status not in ("optimal", "feasible")
                and tried_warm
                and basis is not None
                and primary_solver == mathopt.SolverType.GLOP
                and lp_algo != mathopt.LPAlgorithm.PRIMAL_SIMPLEX
            ):
                sp_primal = _make_solve_params(
                    mathopt, primary_solver, rem_time, rel_gap,
                    mathopt.Emphasis.OFF, mathopt.LPAlgorithm.PRIMAL_SIMPLEX, threads,
                )
                s_t0 = time.perf_counter()
                try:
                    res_pr = mathopt.solve(
                        model, primary_solver, params=sp_primal,
                        model_params=mathopt.ModelSolveParameters(
                            dual_values_filter=no_duals,
                            reduced_costs_filter=no_rc,
                            initial_basis=basis,
                        ),
                    )
                    solve_time += time.perf_counter() - s_t0
                    p_iters += int(res_pr.solve_stats.simplex_iterations)
                    pr_st, pr_det = _map_termination(res_pr.termination.reason, mathopt)
                    if pr_st in ("optimal", "feasible") and _has_primal_solution(res_pr):
                        res = res_pr
                        p_status, p_detail = pr_st, f"warm_primal:{pr_det}"
                        solver = mathopt.IncrementalSolver(model, primary_solver)
                        solver_needs_basis = True
                except Exception:
                    solve_time += time.perf_counter() - s_t0
                    basis = None
                    solver_needs_basis = True

            # Stage 2: direction-aware warm HiGHS simplex using portable MathOpt basis
            round_fb = False
            if (
                p_status not in ("optimal", "feasible")
                and fallback_solver == mathopt.SolverType.HIGHS
                and not has_integers
                and basis is not None
            ):
                round_fb = True
                p_fb = True
                alg_order = (
                    [
                        ("highs_warm_primal", mathopt.LPAlgorithm.PRIMAL_SIMPLEX),
                        ("highs_warm_dual", mathopt.LPAlgorithm.DUAL_SIMPLEX),
                    ]
                    if p_rounds == 1
                    else [
                        ("highs_warm_dual", mathopt.LPAlgorithm.DUAL_SIMPLEX),
                        ("highs_warm_primal", mathopt.LPAlgorithm.PRIMAL_SIMPLEX),
                    ]
                )
                for fb_lbl, fb_alg in alg_order:
                    sp_hw = _make_solve_params(
                        mathopt, fallback_solver, rem_time, rel_gap,
                        mathopt.Emphasis.OFF, fb_alg, threads,
                    )
                    s_t0 = time.perf_counter()
                    try:
                        res_hw = mathopt.solve(
                            model, fallback_solver, params=sp_hw,
                            model_params=mathopt.ModelSolveParameters(
                                dual_values_filter=no_duals,
                                reduced_costs_filter=no_rc,
                                initial_basis=basis,
                            ),
                        )
                        solve_time += time.perf_counter() - s_t0
                    except Exception:
                        solve_time += time.perf_counter() - s_t0
                        continue
                    p_iters += int(res_hw.solve_stats.simplex_iterations)
                    hw_st, hw_det = _map_termination(res_hw.termination.reason, mathopt)
                    if hw_st in ("optimal", "feasible") and _has_primal_solution(res_hw):
                        res = res_hw
                        p_status, p_detail = hw_st, f"{fb_lbl}:{hw_det}"
                        solver = mathopt.IncrementalSolver(model, primary_solver)
                        solver_needs_basis = True
                        break

            # Stage 3: cold presolved primary solve (plus unscaled retry if GLOP hits `imprecise`)
            if p_status not in ("optimal", "feasible") and (
                tried_warm or (primary_solver == mathopt.SolverType.GLOP and p_detail == "imprecise")
            ):
                cold_attempts: list[tuple[str, Any]] = []
                if tried_warm:
                    cold_attempts.append(
                        (
                            "cold_retry",
                            _make_solve_params(
                                mathopt, primary_solver, rem_time, rel_gap,
                                mathopt.Emphasis.MEDIUM, lp_algo, threads,
                            ),
                        )
                    )
                if primary_solver == mathopt.SolverType.GLOP:
                    cold_attempts.append(
                        (
                            "cold_unscaled",
                            _make_solve_params(
                                mathopt, primary_solver, rem_time, rel_gap,
                                mathopt.Emphasis.MEDIUM, lp_algo, threads, scaling=mathopt.Emphasis.OFF,
                            ),
                        )
                    )
                for c_lbl, sp_cold in cold_attempts:
                    s_t0 = time.perf_counter()
                    try:
                        res_cold = mathopt.solve(
                            model, primary_solver, params=sp_cold, model_params=mp_slim,
                        )
                        solve_time += time.perf_counter() - s_t0
                    except Exception:
                        solve_time += time.perf_counter() - s_t0
                        continue
                    p_iters += int(res_cold.solve_stats.simplex_iterations)
                    c_st, c_det = _map_termination(res_cold.termination.reason, mathopt)
                    if c_st in ("optimal", "feasible") and _has_primal_solution(res_cold):
                        res = res_cold
                        round_fb = False
                        p_status, p_detail = c_st, f"{c_lbl}:{c_det}"
                        solver = mathopt.IncrementalSolver(model, primary_solver)
                        solver_needs_basis = True
                        break
                    if c_det != "imprecise":
                        break

            # Stage 4: cold fallback solver (for HiGHS LP: barrier -> default auto)
            if p_status not in ("optimal", "feasible") and fallback_solver is not None:
                round_fb = True
                p_fb = True
                fb_attempts: list[tuple[str, Any]] = (
                    [
                        (
                            "highs_barrier",
                            _make_solve_params(
                                mathopt, fallback_solver, rem_time, rel_gap,
                                mathopt.Emphasis.MEDIUM, mathopt.LPAlgorithm.BARRIER, threads,
                            ),
                        ),
                        (
                            "highs_auto",
                            _make_solve_params(
                                mathopt, fallback_solver, rem_time, rel_gap,
                                mathopt.Emphasis.MEDIUM, None, threads,
                            ),
                        ),
                    ]
                    if fallback_solver == mathopt.SolverType.HIGHS and not has_integers
                    else [
                        (
                            "fallback",
                            _make_solve_params(
                                mathopt, fallback_solver, rem_time, rel_gap,
                                mathopt.Emphasis.MEDIUM, None, threads,
                            ),
                        )
                    ]
                )
                fb_dets: list[str] = []
                for fb_lbl, sp_fb in fb_attempts:
                    s_t0 = time.perf_counter()
                    try:
                        res_fb = mathopt.solve(
                            model, fallback_solver, params=sp_fb, model_params=mp_slim,
                        )
                        solve_time += time.perf_counter() - s_t0
                    except Exception:
                        solve_time += time.perf_counter() - s_t0
                        fb_dets.append(f"{fb_lbl}:error")
                        continue
                    p_iters += int(res_fb.solve_stats.simplex_iterations)
                    f_st, f_det = _map_termination(res_fb.termination.reason, mathopt)
                    if f_st in ("optimal", "feasible") and _has_primal_solution(res_fb):
                        res = res_fb
                        p_status, p_detail = f_st, f"{fb_lbl}:{f_det}"
                        solver = mathopt.IncrementalSolver(model, primary_solver)
                        solver_needs_basis = True
                        break
                    fb_dets.append(f"{fb_lbl}:{f_det}")
                else:
                    p_detail = f"{p_detail}|{'|'.join(fb_dets)}"

            if p_status not in ("optimal", "feasible") or not _has_primal_solution(res):
                if p_status in ("optimal", "feasible"):
                    p_status, p_detail = "not_solved", "no_primal_solution"
                break

            pv = res.variable_values()
            cur_x = np.fromiter((float(pv[v]) for v in vlist), dtype=np.float64, count=n_vars)
            p_obj_val = float(res.objective_value()) * obj_scale
            if res.solutions and res.solutions[0].basis is not None:
                basis = res.solutions[0].basis
            elif round_fb:
                basis = None

            if lazy_csr is None or not group_ranges:
                break

            lhs = np.asarray(lazy_csr.dot(cur_x), dtype=np.float64)
            new_cuts = _separate_lazy_groups(lhs, lazy_lb, lazy_ub, active_lazy, group_ranges, lazy_tol)
            if not new_cuts:
                break

            for r_idx in new_cuts:
                active_lazy[r_idx] = True
                acc_r, lb_r, ub_r = lazy_rows[r_idx]
                ct = model.add_linear_constraint(lb=lb_r, ub=ub_r)
                for col_i, cf in acc_r.items():
                    ct.set_coefficient(vlist[col_i], cf)
                if basis is not None:
                    basis.constraint_status[ct] = mathopt.BasisStatus.BASIC
                p_cuts += 1

        p_wall = time.perf_counter() - p_t0
        pass_results.append(
            EastStruct(
                {
                    "name": p_name,
                    "status": variant(p_status, None, GoogleOrStatusType),
                    "objective_value": some(p_obj_val) if p_obj_val is not None else none,
                    "wall_time": p_wall,
                    "iterations": p_iters,
                    "cut_rounds": p_rounds,
                    "cuts_added": p_cuts,
                    "warm_started": p_warm,
                    "used_fallback": p_fb,
                    "solver_detail": p_detail,
                }
            )
        )

        if log_passes:
            obj_str = f"{p_obj_val:.1f}" if p_obj_val is not None else "nan"
            print(
                f"  [lex {len(pass_results)} {p_name}] obj={obj_str} "
                f"({p_wall:.1f}s, it={p_iters}, r={p_rounds}, +cuts={p_cuts}, "
                f"{'warm' if p_warm else 'cold'}, {p_detail})",
                flush=True,
            )

        if p_status not in ("optimal", "feasible") or cur_x is None or p_obj_val is None:
            if halt_on_fail and last_x is not None:
                overall_status = "feasible"
                break
            overall_status = p_status
            break

        last_x = cur_x

        if p_lock:
            groups = (
                p_lock_groups
                if p_lock_groups
                else [(obj_acc, obj_max, p_rel_tol, p_abs_tol, True)]
            )
            for lg_acc, lg_max, lg_rel, lg_abs, lg_use_obj in groups:
                if not lg_acc:
                    continue
                if lg_use_obj:
                    ref_val = p_obj_val
                else:
                    ref_val = sum(cf * float(cur_x[col_i]) for col_i, cf in lg_acc.items())
                tol = max(lg_abs, lg_rel * max(1.0, abs(ref_val)))
                if lg_max:
                    ct = model.add_linear_constraint(lb=ref_val - tol, ub=math.inf)
                else:
                    ct = model.add_linear_constraint(lb=-math.inf, ub=ref_val + tol)
                for col_i, cf in lg_acc.items():
                    ct.set_coefficient(vlist[col_i], cf)
                if basis is not None:
                    basis.constraint_status[ct] = mathopt.BasisStatus.BASIC

    return overall_status, pass_results, last_x, build_time, solve_time


# ============================================================================
# Platform Functions
# ============================================================================


@platform_function(
    name="google_or_linear_solve_columns_lexicographic",
    inputs=[LinearLexColumnsModelType, ArrayType(LinearLexColumnsPassType), LinearLexConfigType],
    output=LinearLexColumnsResultType,
)
def linear_solve_columns_lexicographic(
    model_data: EastStruct,
    passes_data: EastArray,
    config: EastStruct,
) -> EastStruct:
    """Solve an ordered sequence of lexicographic LP/MIP passes over a shared columnar CSR model
    (with optional lazy CSR groups and multi-group objective locks) inside one persistent OR-Tools
    MathOpt ``IncrementalSolver`` session, warm-starting simplex bases across passes and cuts."""
    _check_google_or_support()
    _check_google_or_columns_support()
    mathopt = importlib.import_module("ortools.math_opt.python.mathopt")
    sparse = importlib.import_module("scipy.sparse")

    fn = "google_or_linear_solve_columns_lexicographic"
    t0 = time.perf_counter()

    var_lower = np.asarray(model_data["var_lower"].to_numpy(dtype=np.float64), dtype=np.float64)
    var_upper = np.asarray(model_data["var_upper"].to_numpy(dtype=np.float64), dtype=np.float64)
    var_integer = np.asarray(model_data["var_integer"].to_numpy(dtype=np.bool_), dtype=np.bool_)
    row_lower = np.asarray(model_data["row_lower"].to_numpy(dtype=np.float64), dtype=np.float64)
    row_upper = np.asarray(model_data["row_upper"].to_numpy(dtype=np.float64), dtype=np.float64)
    row_ptr = np.asarray(model_data["row_ptr"].to_numpy(dtype=np.int64), dtype=np.int64)
    col_ix = np.asarray(model_data["col_ix"].to_numpy(dtype=np.int64), dtype=np.int64)
    coeff = np.asarray(model_data["coeff"].to_numpy(dtype=np.float64), dtype=np.float64)

    lazy_row_lower = np.asarray(model_data["lazy_row_lower"].to_numpy(dtype=np.float64), dtype=np.float64)
    lazy_row_upper = np.asarray(model_data["lazy_row_upper"].to_numpy(dtype=np.float64), dtype=np.float64)
    lazy_row_ptr = np.asarray(model_data["lazy_row_ptr"].to_numpy(dtype=np.int64), dtype=np.int64)
    lazy_col_ix = np.asarray(model_data["lazy_col_ix"].to_numpy(dtype=np.int64), dtype=np.int64)
    lazy_coeff = np.asarray(model_data["lazy_coeff"].to_numpy(dtype=np.float64), dtype=np.float64)
    lazy_groups_data = model_data["lazy_groups"]
    lazy_tol = max(_COEFF_EPS, float(model_data["lazy_tolerance"]))

    n_vars = len(var_lower)
    if not (len(var_upper) == len(var_integer) == n_vars):
        raise _lex_error(
            fn,
            f"var_lower, var_upper and var_integer must have one entry per variable; "
            f"got {n_vars}, {len(var_upper)} and {len(var_integer)}",
        )
    n_rows = len(row_lower)
    if len(row_upper) != n_rows:
        raise _lex_error(fn, f"row_lower has {n_rows} entries but row_upper has {len(row_upper)}")
    _check_lex_rows(fn, "static", n_vars, row_ptr, col_ix, len(coeff), n_rows)

    n_lazy = len(lazy_row_lower)
    if len(lazy_row_upper) != n_lazy:
        raise _lex_error(fn, f"lazy_row_lower has {n_lazy} entries but lazy_row_upper has {len(lazy_row_upper)}")
    _check_lex_rows(fn, "lazy", n_vars, lazy_row_ptr, lazy_col_ix, len(lazy_coeff), n_lazy)

    group_ranges: list[tuple[int, int, bool]] = []
    for grp in lazy_groups_data:
        g_start = int(grp["start"])
        g_end = int(grp["end"])
        if g_start < 0 or g_end < g_start or g_end > n_lazy:
            raise _lex_error(
                fn, f"lazy_groups range [{g_start}, {g_end}) is out of bounds for {n_lazy} lazy rows"
            )
        if g_end > g_start:
            group_ranges.append((g_start, g_end, bool(grp["island_midpoint"])))

    if n_vars == 0 or len(passes_data) == 0:
        build_time = time.perf_counter() - t0
        return EastStruct(
            {
                "status": variant("optimal", None, GoogleOrStatusType),
                "pass_results": EastArray(LinearLexPassResultType),
                "values": EastVector(FloatType, np.zeros(0, dtype=np.float64)),
                "build_time": build_time,
                "solve_time": 0.0,
                "wall_time": time.perf_counter() - t0,
            }
        )

    has_integers = bool(var_integer.any())
    model = mathopt.Model(name="east_lex_columns_lp")
    vlist: list[Any] = [
        model.add_variable(
            lb=_clamp_bound(float(lb)),
            ub=_clamp_bound(float(ub)),
            is_integer=bool(is_int),
        )
        for lb, ub, is_int in zip(var_lower.tolist(), var_upper.tolist(), var_integer.tolist(), strict=True)
    ]

    row_ptr_list = row_ptr.tolist()
    col_ix_list = col_ix.tolist()
    coeff_list = coeff.tolist()
    for r, (lb, ub) in enumerate(zip(row_lower.tolist(), row_upper.tolist(), strict=True)):
        ct = model.add_linear_constraint(lb=_clamp_bound(float(lb)), ub=_clamp_bound(float(ub)))
        row_acc: dict[int, float] = {}
        for k in range(row_ptr_list[r], row_ptr_list[r + 1]):
            cf = float(coeff_list[k])
            if abs(cf) <= _COEFF_EPS:
                continue
            ci = int(col_ix_list[k])
            row_acc[ci] = row_acc.get(ci, 0.0) + cf
        for ci, cf in row_acc.items():
            if abs(cf) > _COEFF_EPS:
                ct.set_coefficient(vlist[ci], cf)

    lazy_rows: list[tuple[dict[int, float], float, float]] = []
    if n_lazy > 0:
        l_ptr_list = lazy_row_ptr.tolist()
        l_col_list = lazy_col_ix.tolist()
        l_cf_list = lazy_coeff.tolist()
        csr_r: list[int] = []
        csr_c: list[int] = []
        csr_v: list[float] = []
        l_lb_arr = np.empty(n_lazy, dtype=np.float64)
        l_ub_arr = np.empty(n_lazy, dtype=np.float64)
        for r, (lb, ub) in enumerate(zip(lazy_row_lower.tolist(), lazy_row_upper.tolist(), strict=True)):
            lb_c = _clamp_bound(float(lb))
            ub_c = _clamp_bound(float(ub))
            l_lb_arr[r] = lb_c
            l_ub_arr[r] = ub_c
            acc: dict[int, float] = {}
            for k in range(l_ptr_list[r], l_ptr_list[r + 1]):
                cf = float(l_cf_list[k])
                if abs(cf) <= _COEFF_EPS:
                    continue
                ci = int(l_col_list[k])
                acc[ci] = acc.get(ci, 0.0) + cf
            dedup = {ci: cf for ci, cf in acc.items() if abs(cf) > _COEFF_EPS}
            lazy_rows.append((dedup, lb_c, ub_c))
            for ci, cf in dedup.items():
                csr_r.append(r)
                csr_c.append(ci)
                csr_v.append(cf)
        lazy_csr = sparse.csr_matrix(
            (
                np.asarray(csr_v, dtype=np.float64),
                (np.asarray(csr_r, dtype=np.int32), np.asarray(csr_c, dtype=np.int32)),
            ),
            shape=(n_lazy, n_vars),
            dtype=np.float64,
        )
    else:
        lazy_csr = None
        l_lb_arr = np.empty(0, dtype=np.float64)
        l_ub_arr = np.empty(0, dtype=np.float64)

    passes: list[_PassSpec] = []
    for p in passes_data:
        p_name = str(p["name"])
        obj_acc = _sum_sparse_vectors(
            fn,
            f"pass '{p_name}' objective",
            n_vars,
            np.asarray(p["obj_col_ix"].to_numpy(dtype=np.int64), dtype=np.int64),
            np.asarray(p["obj_coeff"].to_numpy(dtype=np.float64), dtype=np.float64),
        )
        lg_specs: list[_LockGroupSpec] = []
        lg_opt = p["lock_groups"].unwrap_or(None)
        if lg_opt is not None:
            for lg in lg_opt:
                lg_acc = _sum_sparse_vectors(
                    fn,
                    f"pass '{p_name}' lock_group",
                    n_vars,
                    np.asarray(lg["col_ix"].to_numpy(dtype=np.int64), dtype=np.int64),
                    np.asarray(lg["coeff"].to_numpy(dtype=np.float64), dtype=np.float64),
                )
                lg_specs.append(
                    (
                        lg_acc,
                        bool(lg["maximize"]),
                        float(lg["rel_tolerance"]),
                        float(lg["abs_tolerance"]),
                        bool(lg["use_objective_value"]),
                    )
                )
        passes.append(
            (
                p_name,
                obj_acc,
                bool(p["maximize"]),
                bool(p["lock"]),
                lg_specs,
                float(p["rel_tolerance"]),
                float(p["abs_tolerance"]),
                p["max_time_seconds"].unwrap_or(None),
                bool(p["halt_on_failure"]),
            )
        )

    overall_status, pass_results, last_x, build_time, solve_time = _run_mathopt_lexicographic(
        t_all=t0,
        mathopt=mathopt,
        model=model,
        vlist=vlist,
        has_integers=has_integers,
        lazy_rows=lazy_rows,
        lazy_csr=lazy_csr,
        lazy_lb=l_lb_arr,
        lazy_ub=l_ub_arr,
        group_ranges=group_ranges,
        lazy_tol=lazy_tol,
        passes=passes,
        config=config,
    )

    values = last_x if last_x is not None else np.zeros(0, dtype=np.float64)
    return EastStruct(
        {
            "status": variant(overall_status, None, GoogleOrStatusType),
            "pass_results": EastArray(LinearLexPassResultType, pass_results),
            "values": EastVector(FloatType, values),
            "build_time": build_time,
            "solve_time": solve_time,
            "wall_time": time.perf_counter() - t0,
        }
    )


@platform_function(
    name="google_or_linear_solve_lexicographic",
    inputs=[LinearLexModelType, ArrayType(LinearLexPassType), LinearLexConfigType],
    output=LinearLexResultType,
)
def linear_solve_lexicographic(
    model_data: EastStruct,
    passes_data: EastArray,
    config: EastStruct,
) -> EastStruct:
    """Solve an ordered sequence of lexicographic LP/MIP passes (with optional lazy-constraint groups
    and multi-group objective locks) inside a single persistent OR-Tools MathOpt ``IncrementalSolver``
    session, warm-starting simplex bases across passes and lazy cuts."""
    _check_google_or_support()
    _check_google_or_columns_support()
    mathopt = importlib.import_module("ortools.math_opt.python.mathopt")
    sparse = importlib.import_module("scipy.sparse")

    t0 = time.perf_counter()
    variables_data = model_data["variables"]
    constraints_data = model_data["constraints"]
    lazy_groups_data = model_data["lazy_groups"]
    lazy_tol = max(_COEFF_EPS, float(model_data["lazy_tolerance"]))

    n_vars = len(variables_data)
    if n_vars == 0 or len(passes_data) == 0:
        return EastStruct(
            {
                "status": variant("optimal", None, GoogleOrStatusType),
                "pass_results": EastArray(LinearLexPassResultType),
                "assignments": EastDict(StringType, FloatType),
                "wall_time": time.perf_counter() - t0,
            }
        )

    vcols = variables_data.to_columns()
    v_names: list[str] = [str(n) for n in vcols["name"]]
    v_lbs = np.asarray(vcols["lower_bound"], dtype=np.float64)
    v_ubs = np.asarray(vcols["upper_bound"], dtype=np.float64)
    v_ints = np.asarray(vcols["is_integer"], dtype=bool)
    has_integers = bool(np.any(v_ints))

    model = mathopt.Model(name="east_lex_lp")
    vlist: list[Any] = []
    vidx: dict[str, int] = {}
    for i in range(n_vars):
        name = v_names[i]
        v = model.add_variable(
            lb=_clamp_bound(float(v_lbs[i])),
            ub=_clamp_bound(float(v_ubs[i])),
            is_integer=bool(v_ints[i]),
            name=name,
        )
        vlist.append(v)
        vidx[name] = i

    for c in constraints_data:
        ct = model.add_linear_constraint(
            lb=_clamp_bound(float(c["lower_bound"])),
            ub=_clamp_bound(float(c["upper_bound"])),
        )
        for col_i, cf in _sum_named_terms(c["terms"], vidx).items():
            ct.set_coefficient(vlist[col_i], cf)

    lazy_rows: list[tuple[dict[int, float], float, float]] = []
    group_ranges: list[tuple[int, int, bool]] = []
    csr_r: list[int] = []
    csr_c: list[int] = []
    csr_v: list[float] = []
    for grp in lazy_groups_data:
        g_start = len(lazy_rows)
        for c in grp["constraints"]:
            acc = _sum_named_terms(c["terms"], vidx)
            if not acc:
                continue
            r_idx = len(lazy_rows)
            lazy_rows.append(
                (
                    acc,
                    _clamp_bound(float(c["lower_bound"])),
                    _clamp_bound(float(c["upper_bound"])),
                )
            )
            for col_i, cf in acc.items():
                csr_r.append(r_idx)
                csr_c.append(col_i)
                csr_v.append(cf)
        g_end = len(lazy_rows)
        if g_end > g_start:
            group_ranges.append((g_start, g_end, bool(grp["island_midpoint"])))

    n_lazy = len(lazy_rows)
    if n_lazy > 0:
        lazy_csr = sparse.csr_matrix(
            (
                np.asarray(csr_v, dtype=np.float64),
                (np.asarray(csr_r, dtype=np.int32), np.asarray(csr_c, dtype=np.int32)),
            ),
            shape=(n_lazy, n_vars),
            dtype=np.float64,
        )
        lazy_lb = np.asarray([row[1] for row in lazy_rows], dtype=np.float64)
        lazy_ub = np.asarray([row[2] for row in lazy_rows], dtype=np.float64)
    else:
        lazy_csr = None
        lazy_lb = np.empty(0, dtype=np.float64)
        lazy_ub = np.empty(0, dtype=np.float64)

    passes: list[_PassSpec] = []
    for p in passes_data:
        obj_def = p["objective"]
        obj_acc = _sum_named_terms(obj_def["terms"], vidx)
        lg_specs: list[_LockGroupSpec] = []
        lg_opt = p["lock_groups"].unwrap_or(None)
        if lg_opt is not None:
            for lg in lg_opt:
                lg_specs.append(
                    (
                        _sum_named_terms(lg["terms"], vidx),
                        bool(lg["maximize"]),
                        float(lg["rel_tolerance"]),
                        float(lg["abs_tolerance"]),
                        bool(lg["use_objective_value"]),
                    )
                )
        passes.append(
            (
                str(p["name"]),
                obj_acc,
                bool(obj_def["maximize"]),
                bool(p["lock"]),
                lg_specs,
                float(p["rel_tolerance"]),
                float(p["abs_tolerance"]),
                p["max_time_seconds"].unwrap_or(None),
                bool(p["halt_on_failure"]),
            )
        )

    overall_status, pass_results, last_x, _build_time, _solve_time = _run_mathopt_lexicographic(
        t_all=t0,
        mathopt=mathopt,
        model=model,
        vlist=vlist,
        has_integers=has_integers,
        lazy_rows=lazy_rows,
        lazy_csr=lazy_csr,
        lazy_lb=lazy_lb,
        lazy_ub=lazy_ub,
        group_ranges=group_ranges,
        lazy_tol=lazy_tol,
        passes=passes,
        config=config,
    )

    assignments: Any = EastDict(StringType, FloatType)
    if last_x is not None:
        for i in range(n_vars):
            val = float(last_x[i])
            if abs(val) > _COEFF_EPS:
                assignments[v_names[i]] = val

    return EastStruct(
        {
            "status": variant(overall_status, None, GoogleOrStatusType),
            "pass_results": EastArray(LinearLexPassResultType, pass_results),
            "assignments": assignments,
            "wall_time": time.perf_counter() - t0,
        }
    )


# ============================================================================
# Platform Function Registration
# ============================================================================

linear_lex_impl = platform_functions(__name__)

__all__ = [
    "linear_lex_impl",
    "linear_solve_columns_lexicographic",
    "linear_solve_lexicographic",
    "LinearAlgorithmType",
    "LinearLexConfigType",
    "LinearLexPassResultType",
    "LinearLexLazyGroupRangeType",
    "LinearLexColumnsLockGroupType",
    "LinearLexColumnsPassType",
    "LinearLexColumnsModelType",
    "LinearLexColumnsResultType",
    "LinearLexLockGroupType",
    "LinearLexPassType",
    "LinearLazyGroupType",
    "LinearLexModelType",
    "LinearLexResultType",
]
