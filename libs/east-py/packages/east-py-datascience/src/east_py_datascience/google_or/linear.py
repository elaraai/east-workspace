#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Linear programming / MIP solver platform functions for East.

Provides linear and mixed-integer programming using Google OR-Tools' linear
solver (wrapping Glop, SCIP, HiGHS) for East programs running in Python.

LP/MIP is designed for continuous and mixed optimization problems where:
- Variables are continuous (float) or integer
- Constraints are linear inequalities/equalities
- Objective is a linear function to minimize or maximize
- Problems include resource allocation, blending, transportation, planning
"""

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
    _check_google_or_columns_support,
    _check_google_or_support,
)

# ============================================================================
# Type Definitions
# ============================================================================

LinearVarType = StructType(
    [
        ("name", StringType),
        ("lower_bound", FloatType),
        ("upper_bound", FloatType),
        ("is_integer", BooleanType),
    ]
)
"""Declaration of a decision variable for an LP or MIP model.

Fields: ``name`` (``String`` unique identifier), ``lower_bound``
(``Float``), ``upper_bound`` (``Float``), ``is_integer`` (``Boolean`` —
true triggers MIP mode for the whole model).
"""

LinearTermType = StructType(
    [
        ("var", StringType),
        ("coeff", FloatType),
    ]
)
"""One term in a linear expression: ``coeff * var``.

Fields: ``var`` (``String`` variable name), ``coeff`` (``Float``
coefficient).
"""

LinearConstraintDefType = StructType(
    [
        ("terms", ArrayType(LinearTermType)),
        ("lower_bound", FloatType),
        ("upper_bound", FloatType),
    ]
)
"""A linear constraint expressed as a range: ``lower_bound <= expr <= upper_bound``.

Fields: ``terms`` (``Array<LinearTermType>``), ``lower_bound`` (``Float``),
``upper_bound`` (``Float`` — set equal to ``lower_bound`` for an equality
constraint).
"""

LinearObjectiveType = StructType(
    [
        ("terms", ArrayType(LinearTermType)),
        ("maximize", BooleanType),
    ]
)
"""Objective function for an LP or MIP model.

Fields: ``terms`` (``Array<LinearTermType>`` linear expression to optimize),
``maximize`` (``Boolean`` — true maximizes, false minimizes).
"""

LinearModelType = StructType(
    [
        ("variables", ArrayType(LinearVarType)),
        ("constraints", ArrayType(LinearConstraintDefType)),
        ("objective", LinearObjectiveType),
    ]
)
"""Complete declarative description of a linear or mixed-integer program.

Fields: ``variables`` (``Array<LinearVarType>`` decision variables),
``constraints`` (``Array<LinearConstraintDefType>``),
``objective`` (``LinearObjectiveType``). Any variable with ``is_integer =
true`` promotes the problem to MIP.
"""

LinearSolverType = VariantType(
    [
        ("glop", NullType),
        ("scip", NullType),
        ("highs", NullType),
    ]
)
"""Backend solver to use for the linear or MIP problem.

Cases: ``glop`` (Google Simplex LP — pure LP only), ``scip`` (SCIP
mixed-integer programming), ``highs`` (HiGHS LP/MIP). Defaults to ``glop``
for pure-LP models and ``scip`` for MIP models when omitted.
"""

LinearHintType = StructType(
    [
        ("var", StringType),
        ("value", FloatType),
    ]
)
"""One entry of a (partial) solution hint: a suggested value for one variable.

Fields: ``var`` (``String`` variable name), ``value`` (``Float`` suggested
solution value).
"""

LinearConfigType = StructType(
    [
        ("solver", OptionType(LinearSolverType)),
        ("max_time_seconds", OptionType(FloatType)),
        ("relative_gap_limit", OptionType(FloatType)),
        ("hints", OptionType(ArrayType(LinearHintType))),
    ]
)
"""Solver configuration for a linear solve call.

Fields: ``solver`` (backend override, auto-selected if omitted),
``max_time_seconds`` (time limit; converted to milliseconds internally),
``relative_gap_limit`` (stop with status OPTIMAL once the proven relative MIP
gap ``(best - bound) / |best|`` <= this, e.g. ``0.01`` for 1%). The gap limit
is MIP-only (OR-Tools ``RELATIVE_MIP_GAP``, honoured by SCIP/CBC); it is ignored
for a pure-LP (Glop) solve, which has no branch-and-bound gap.
``hints`` (``Option<Array<LinearHintType>>`` — a partial solution hint to
warm-start the search, e.g. the previous epoch's solution in a
receding-horizon loop). Hints are advisory only: an infeasible, partial, or
suboptimal hint never changes the returned optimum, only the path to it.
Entries naming unknown variables are ignored (variables may drop out between
re-solves). Honoured by backends with hint support (SCIP); hint-less
backends (Glop) ignore it.
"""

LinearResultType = StructType(
    [
        ("status", GoogleOrStatusType),
        ("objective_value", OptionType(FloatType)),
        ("assignments", DictType(StringType, FloatType)),
        ("build_time", FloatType),
        ("solve_time", FloatType),
        ("wall_time", FloatType),
    ]
)
"""Result returned by ``google_or_linear_solve``.

Fields: ``status`` (``GoogleOrStatusType``), ``objective_value``
(``Option<Float>`` — present when feasible or optimal), ``assignments``
(``Dict<String, Float>`` mapping variable names to solution values),
``build_time`` (``Float`` seconds from the call's entry to the solver's start), ``solve_time`` (``Float`` seconds inside the solver), ``wall_time`` (``Float`` seconds for the whole call, so what is left of it is the write-back).
"""

LinearModelColumnsType = StructType(
    [
        ("var_lower", VectorType(FloatType)),
        ("var_upper", VectorType(FloatType)),
        ("var_integer", VectorType(BooleanType)),
        ("row_lower", VectorType(FloatType)),
        ("row_upper", VectorType(FloatType)),
        ("row_ptr", VectorType(IntegerType)),
        ("col_ix", VectorType(IntegerType)),
        ("coeff", VectorType(FloatType)),
        ("objective", VectorType(FloatType)),
        ("maximize", BooleanType),
    ]
)
"""A linear program in columns, the form a solver takes in bulk.

Variable ``i`` has the bounds ``[var_lower[i], var_upper[i]]`` and is integer
when ``var_integer[i]``. Constraint ``r`` holds its sum in
``[row_lower[r], row_upper[r]]`` (an unbounded side is ``-1e20`` or ``1e20``)
and its terms are ``coeff[k] * variable(col_ix[k])`` for ``k`` in
``row_ptr[r] .. row_ptr[r + 1]``; so ``row_ptr`` has one more entry than there
are rows, starts at 0 and ends at the term count. The objective is
``objective[i] * variable(i)`` summed, maximized when ``maximize``. The vectors
cross between the East runtime and the solver whole — to numpy without a copy,
then into OR-Tools in bulk — where ``LinearModelType`` crosses an element at a
time.
"""

LinearColumnsHintType = StructType(
    [
        ("index", VectorType(IntegerType)),
        ("value", VectorType(FloatType)),
    ]
)
"""A partial solution hint by variable index: ``value[k]`` for variable ``index[k]``."""

LinearColumnsConfigType = StructType(
    [
        ("solver", OptionType(LinearSolverType)),
        ("max_time_seconds", OptionType(FloatType)),
        ("relative_gap_limit", OptionType(FloatType)),
        ("hints", OptionType(LinearColumnsHintType)),
    ]
)
"""Solver configuration for a columnar linear solve: ``LinearConfigType``'s
fields, with the hint by variable index. A hint reaches the backend that takes
one (SCIP); Glop and HiGHS ignore it."""

LinearColumnsResultType = StructType(
    [
        ("status", GoogleOrStatusType),
        ("objective_value", OptionType(FloatType)),
        ("values", VectorType(FloatType)),
        ("build_time", FloatType),
        ("solve_time", FloatType),
        ("wall_time", FloatType),
    ]
)
"""Result returned by ``google_or_linear_solve_columns``: the variables' values
by index (``Vector<Float>``, empty unless ``optimal`` or ``feasible``) beside
the ``status``, ``objective_value`` and the times of ``LinearResultType``.
"""

LinearDualResultType = StructType(
    [
        ("status", GoogleOrStatusType),
        ("objective_value", OptionType(FloatType)),
        ("assignments", DictType(StringType, FloatType)),
        ("row_duals", ArrayType(FloatType)),
        ("reduced_costs", DictType(StringType, FloatType)),
        ("used_fallback", BooleanType),
        ("build_time", FloatType),
        ("solve_time", FloatType),
        ("wall_time", FloatType),
    ]
)
"""Result returned by ``google_or_linear_solve_with_duals``.

Fields: ``status`` (``GoogleOrStatusType``), ``objective_value``
(``Option<Float>``), ``assignments`` (``Dict<String, Float>``), ``row_duals``
(``Array<Float>`` — OR-Tools MathOpt dual ``y_i = ∂obj / ∂rhs_i`` per
constraint in model order on continuous LPs; zero-filled for MIPs or unsolved
models), ``reduced_costs`` (``Dict<String, Float>`` — variable reduced costs
on continuous LPs; empty for MIPs or unsolved models), ``used_fallback``
(``Boolean`` — true when the solver fell back from the primary backend to
recover feasibility or duals), ``build_time``, ``solve_time``, and
``wall_time`` (``Float`` seconds).
"""

LinearColumnsDualResultType = StructType(
    [
        ("status", GoogleOrStatusType),
        ("objective_value", OptionType(FloatType)),
        ("values", VectorType(FloatType)),
        ("row_duals", VectorType(FloatType)),
        ("reduced_costs", VectorType(FloatType)),
        ("used_fallback", BooleanType),
        ("build_time", FloatType),
        ("solve_time", FloatType),
        ("wall_time", FloatType),
    ]
)
"""Result returned by ``google_or_linear_solve_columns_with_duals``: variable
values (empty unless solved), per-row constraint duals, and per-variable
reduced costs (both zero-filled for MIPs or unsolved models) as dense
``Vector<Float>`` columns, beside ``status``, ``objective_value``,
``used_fallback``, and the three times of ``LinearResultType``.
"""


# ============================================================================
# Platform Function Implementations
# ============================================================================


def _detect_solver_id(
    solver_opt: EastVariant | None, has_integers: bool
) -> str:
    """Determine which solver backend to use."""
    if solver_opt is not None:
        solver_map = {
            "glop": "GLOP_LINEAR_PROGRAMMING",
            "scip": "SCIP_MIXED_INTEGER_PROGRAMMING",
            "highs": "HIGHS_MIXED_INTEGER_PROGRAMMING",
        }
        return solver_map.get(
            solver_opt.type,
            "SCIP_MIXED_INTEGER_PROGRAMMING"
            if has_integers
            else "GLOP_LINEAR_PROGRAMMING",
        )
    # Auto-detect: use MIP solver if any integer variables
    if has_integers:
        return "SCIP_MIXED_INTEGER_PROGRAMMING"
    return "GLOP_LINEAR_PROGRAMMING"


@platform_function(
    name="google_or_linear_solve",
    inputs=[LinearModelType, LinearConfigType],
    output=LinearResultType,
)
def linear_solve(
    model_data: EastStruct,
    config: EastStruct,
) -> EastStruct:
    """Solve a linear programming or mixed-integer programming problem.

    Automatically selects a solver backend (Glop for pure LP, SCIP for MIP)
    unless overridden in ``config``. Variables with ``is_integer = true``
    trigger MIP mode.

    Args:
        model_data: ``LinearModelType`` (``EastStruct``) with fields:

            - ``variables`` (``Array<LinearVarType>``): decision variables;
              each ``{name: String, lower_bound: Float, upper_bound: Float,
              is_integer: Boolean}``.
            - ``constraints`` (``Array<LinearConstraintDefType>``): linear
              constraints; each ``{terms: Array<{var: String, coeff: Float}>,
              lower_bound: Float, upper_bound: Float}`` (set ``lower_bound``
              and ``upper_bound`` equal for equality constraints).
            - ``objective`` (``LinearObjectiveType``): ``{terms:
              Array<{var: String, coeff: Float}>, maximize: Boolean}``.

        config: ``LinearConfigType`` (``EastStruct``) with fields:

            - ``solver`` (``Option<LinearSolverType>``): backend to use -
              ``glop`` (Simplex LP), ``scip`` (MIP via SCIP), or ``highs``
              (LP/MIP via HiGHS); defaults to ``glop`` for pure-LP models
              and ``scip`` for MIP models.
            - ``max_time_seconds`` (``Option<Float>``): time limit in seconds
              (converted to milliseconds for the OR-Tools solver).
            - ``relative_gap_limit`` (``Option<Float>``): stop with status
              OPTIMAL once the proven relative MIP gap
              ``(best - bound) / |best|`` is at or below this (e.g. ``0.01``
              for 1%). MIP only (OR-Tools ``RELATIVE_MIP_GAP``); ignored for a
              pure-LP (Glop) solve.
            - ``hints`` (``Option<Array<LinearHintType>>``): partial solution
              hint - ``{var: String, value: Float}`` entries suggesting a
              (near-feasible) start, e.g. the previous solve's solution.
              Advisory only: never changes the returned optimum, only the
              path to it. Entries naming unknown variables are ignored;
              backends without hint support (Glop) ignore the whole hint.

    Returns:
        ``LinearResultType`` (``EastStruct``): ``status``
        (``GoogleOrStatusType`` - ``optimal``, ``feasible``,
        ``infeasible``, or ``not_solved``), ``objective_value``
        (``Option<Float>`` - present when feasible or optimal),
        ``assignments`` (``Dict<String, Float>`` - variable name to solution
        value), ``build_time`` (``Float`` seconds from the call's entry to the solver's start), ``solve_time`` (``Float`` seconds inside the solver), ``wall_time`` (``Float`` seconds for the whole call, so what is left of it is the write-back).

    Raises:
        NotImplementedError: the ``google-or`` extra (ortools) is not installed.
        RuntimeError: the requested solver backend is unavailable in the
            installed OR-Tools build (returns ``model_invalid`` status instead
            of raising).
    """
    _check_google_or_support()
    from ortools.linear_solver import pywraplp

    start_time = time.perf_counter()

    # Detect if any integer variables
    variables_data = model_data.get("variables")
    has_integers = any(bool(v.get("is_integer")) for v in variables_data)

    # Select solver
    solver_opt = config["solver"].unwrap_or(None)
    solver_id = _detect_solver_id(solver_opt, has_integers)
    solver = pywraplp.Solver.CreateSolver(solver_id)

    if solver is None:
        build_time = time.perf_counter() - start_time
        return EastStruct(
            {
                "status": variant("model_invalid", None, GoogleOrStatusType),
                "objective_value": none,
                "assignments": EastDict(StringType, FloatType),
                "build_time": build_time,
                "solve_time": 0.0,
                "wall_time": time.perf_counter() - start_time,
            }
        )

    # Create variables
    vars_by_name: dict[str, Any] = {}
    for v in variables_data:
        name = v.get("name")
        lb = float(v.get("lower_bound"))
        ub = float(v.get("upper_bound"))
        is_int = bool(v.get("is_integer"))
        if is_int:
            vars_by_name[name] = solver.IntVar(lb, ub, name)
        else:
            vars_by_name[name] = solver.NumVar(lb, ub, name)

    # Add constraints
    for c in model_data.get("constraints"):
        terms = c.get("terms")
        lb = float(c.get("lower_bound"))
        ub = float(c.get("upper_bound"))
        ct = solver.Constraint(lb, ub)
        for term in terms:
            var_name = term.get("var")
            coeff = float(term.get("coeff"))
            ct.SetCoefficient(vars_by_name[var_name], coeff)

    # Set objective
    objective_data = model_data.get("objective")
    objective = solver.Objective()
    for term in objective_data.get("terms"):
        var_name = term.get("var")
        coeff = float(term.get("coeff"))
        objective.SetCoefficient(vars_by_name[var_name], coeff)

    if bool(objective_data.get("maximize")):
        objective.SetMaximization()
    else:
        objective.SetMinimization()

    # Time limit
    max_time = config["max_time_seconds"].unwrap_or(None)
    if max_time is not None:
        solver.SetTimeLimit(int(float(max_time) * 1000))

    # Relative MIP optimality-gap early stop. Passing default parameters is
    # equivalent to Solve() with none set; the pure-LP Glop backend ignores the
    # gap (no branch-and-bound), so this is a no-op for LP.
    params = pywraplp.MPSolverParameters()
    rel_gap = config["relative_gap_limit"].unwrap_or(None)
    if rel_gap is not None:
        params.SetDoubleParam(params.RELATIVE_MIP_GAP, float(rel_gap))

    # Partial solution hint (advisory: guides the search, never the optimum).
    # Unknown names are skipped - in a receding-horizon loop the previous
    # solution may name variables that dropped out of this epoch's model.
    # Duplicate names collapse to the last entry.
    hints = config["hints"].unwrap_or(None)
    if hints is not None and solver_id.startswith("SCIP"):
        hint_by_name: dict[str, float] = {}
        for h in hints:
            hint_by_name[h.get("var")] = float(h.get("value"))
        hint_vars = []
        hint_values = []
        for name, value in hint_by_name.items():
            var = vars_by_name.get(name)
            if var is None:
                continue
            hint_vars.append(var)
            hint_values.append(value)
        if hint_vars:
            solver.SetHint(hint_vars, hint_values)

    # Solve: the build ends where the solver starts
    build_time = time.perf_counter() - start_time
    solve_start = time.perf_counter()
    result_status = solver.Solve(params)
    solve_time = time.perf_counter() - solve_start

    # Map status
    status_map = {
        pywraplp.Solver.OPTIMAL: "optimal",
        pywraplp.Solver.FEASIBLE: "feasible",
        pywraplp.Solver.INFEASIBLE: "infeasible",
        pywraplp.Solver.UNBOUNDED: "not_solved",
        pywraplp.Solver.ABNORMAL: "not_solved",
        pywraplp.Solver.NOT_SOLVED: "not_solved",
    }
    status_tag = status_map.get(result_status, "not_solved")
    status = variant(status_tag, None, GoogleOrStatusType)

    assignments: EastDict = EastDict(StringType, FloatType)
    obj_value: EastVariant = none
    if result_status in (pywraplp.Solver.OPTIMAL, pywraplp.Solver.FEASIBLE):
        for name, var in vars_by_name.items():
            assignments[name] = float(var.solution_value())
        obj_value = some(float(objective.Value()))

    return EastStruct(
        {
            "status": status,
            "objective_value": obj_value,
            "assignments": assignments,
            "build_time": build_time,
            "solve_time": solve_time,
            "wall_time": time.perf_counter() - start_time,
        }
    )


def _columns_error(fn: str, what: str) -> RuntimeError:
    return RuntimeError(f"{fn}: {what}")


def _check_rows(fn: str, n_vars: int, row_ptr: np.ndarray, col_ix: np.ndarray,
                n_coeff: int, n_rows: int) -> None:
    """The row structure every columnar model must have, refused by name."""
    if len(row_ptr) != n_rows + 1:
        raise _columns_error(
            fn, f"row_ptr has {len(row_ptr)} entries but there are {n_rows} rows: it needs {n_rows + 1}"
        )
    if len(row_ptr) > 0 and (row_ptr[0] != 0 or int(row_ptr[-1]) != len(col_ix)):
        raise _columns_error(
            fn, f"row_ptr must start at 0 and end at the term count {len(col_ix)}, "
            f"got {int(row_ptr[0])} and {int(row_ptr[-1])}"
        )
    if len(row_ptr) > 1 and bool((np.diff(row_ptr) < 0).any()):
        raise _columns_error(fn, "row_ptr must not decrease")
    if len(col_ix) != n_coeff:
        raise _columns_error(
            fn, f"col_ix has {len(col_ix)} entries but coeff has {n_coeff}: one coefficient per term"
        )
    if len(col_ix) > 0 and (bool((col_ix < 0).any()) or bool((col_ix >= n_vars).any())):
        raise _columns_error(fn, f"col_ix names a variable outside 0 .. {n_vars - 1}")


@platform_function(
    name="google_or_linear_solve_columns",
    inputs=[LinearModelColumnsType, LinearColumnsConfigType],
    output=LinearColumnsResultType,
)
def linear_solve_columns(
    model_data: EastStruct,
    config: EastStruct,
) -> EastStruct:
    """Solve a linear or mixed-integer program given in columns.

    The same solve as :func:`linear_solve`, from the columnar form: the model's
    vectors cross to numpy without a copy and OR-Tools takes them in bulk (the
    model builder's sparse fill, then the linear solver loads the model whole),
    so nothing crosses the bridge an element at a time. The backend is chosen
    as :func:`linear_solve` chooses it.

    Args:
        model_data: ``LinearModelColumnsType`` (``EastStruct``) - the variables'
            bounds and integrality by index, the constraints by rows
            (``row_lower``, ``row_upper``, and the terms ``col_ix``/``coeff``
            cut by ``row_ptr``), the objective's coefficients by variable and
            ``maximize``.
        config: ``LinearColumnsConfigType`` (``EastStruct``) - ``solver``,
            ``max_time_seconds`` and ``relative_gap_limit`` as
            ``LinearConfigType`` has them, and ``hints`` (``Option<{index:
            Vector<Integer>, value: Vector<Float>}>``) by variable index -
            advisory, handed to SCIP only; an index outside the variables is
            ignored, an index given twice collapses to its last value.

    Returns:
        ``LinearColumnsResultType`` (``EastStruct``): ``status``,
        ``objective_value`` (``Option<Float>``), ``values`` (``Vector<Float>``
        - every variable's value by index when feasible or optimal, else
        empty), ``build_time`` (``Float`` seconds from the call's entry to the solver's start), ``solve_time`` (``Float`` seconds inside the solver), ``wall_time`` (``Float`` seconds for the whole call, so what is left of it is the write-back).

    Raises:
        NotImplementedError: the ``google-or`` extra (ortools, scipy) is not
            installed.
        RuntimeError: the vectors do not describe one model - a bounds vector
            of another length than the others, ``row_ptr`` not one longer than
            the rows, not starting at 0, not ending at the term count or
            decreasing, ``col_ix`` naming a variable outside the model.
    """
    _check_google_or_support()
    _check_google_or_columns_support()

    from ortools.linear_solver import linear_solver_pb2, pywraplp
    from scipy.sparse import csr_matrix

    # Loaded by name: a static import of this module makes mypy resolve the
    # ortools package, which does not declare its pywraplp submodule.
    model_builder = importlib.import_module("ortools.linear_solver.python.model_builder")

    fn = "google_or_linear_solve_columns"
    start_time = time.perf_counter()

    # The vectors cross to numpy as views; the model builder's bulk fill takes
    # writable buffers, so each is copied once, whole (a memcpy, not a crossing
    # per element).
    def column(name: str, dtype: type) -> np.ndarray:
        return np.array(model_data[name].to_numpy(dtype=dtype), dtype=dtype)

    var_lower = column("var_lower", np.float64)
    var_upper = column("var_upper", np.float64)
    var_integer = column("var_integer", np.bool_)
    row_lower = column("row_lower", np.float64)
    row_upper = column("row_upper", np.float64)
    row_ptr = column("row_ptr", np.int64)
    col_ix = column("col_ix", np.int64)
    coeff = column("coeff", np.float64)
    objective = column("objective", np.float64)
    maximize = bool(model_data["maximize"])

    n_vars = len(var_lower)
    if not len(var_upper) == len(var_integer) == len(objective) == n_vars:
        raise _columns_error(
            fn, f"var_lower, var_upper, var_integer and objective must have one entry per variable; "
            f"got {n_vars}, {len(var_upper)}, {len(var_integer)} and {len(objective)}"
        )
    n_rows = len(row_lower)
    if len(row_upper) != n_rows:
        raise _columns_error(
            fn, f"row_lower has {n_rows} entries but row_upper has {len(row_upper)}"
        )
    _check_rows(fn, n_vars, row_ptr, col_ix, len(coeff), n_rows)

    has_integers = bool(var_integer.any())
    solver_opt = config["solver"].unwrap_or(None)
    solver_id = _detect_solver_id(solver_opt, has_integers)
    solver = pywraplp.Solver.CreateSolver(solver_id)
    if solver is None:
        build_time = time.perf_counter() - start_time
        return EastStruct(
            {
                "status": variant("model_invalid", None, GoogleOrStatusType),
                "objective_value": none,
                "values": EastVector(FloatType, np.zeros(0, dtype=np.float64)),
                "build_time": build_time,
                "solve_time": 0.0,
                "wall_time": time.perf_counter() - start_time,
            }
        )

    # The model, filled in bulk from the vectors, then handed to the solver whole.
    # Sum any duplicate column indices within a row so the solver proto has unique var_index entries.
    A = csr_matrix((coeff, col_ix, row_ptr), shape=(n_rows, n_vars))
    A.sum_duplicates()
    builder = model_builder.Model()
    builder.helper.fill_model_from_sparse_data(
        var_lower, var_upper, objective, row_lower, row_upper, A,
    )
    for i in np.flatnonzero(var_integer):
        builder.helper.set_var_integrality(int(i), True)
    builder.helper.set_maximize(maximize)
    proto = builder.export_to_proto()

    # A partial hint, advisory: a variable given twice keeps its last value, an
    # index outside the model is dropped. Only SCIP takes one.
    hints = config["hints"].unwrap_or(None)
    if hints is not None and solver_id.startswith("SCIP"):
        index = hints["index"].to_numpy(dtype=np.int64)
        value = hints["value"].to_numpy(dtype=np.float64)
        kept: dict[int, float] = {}
        for i, v in zip(index.tolist(), value.tolist(), strict=False):
            if 0 <= i < n_vars:
                kept[i] = v
        if kept:
            proto.solution_hint.var_index.extend(kept.keys())
            proto.solution_hint.var_value.extend(kept.values())

    load_error = solver.LoadModelFromProto(proto)
    if load_error:
        raise _columns_error(fn, f"the solver refused the model - {load_error}")

    max_time = config["max_time_seconds"].unwrap_or(None)
    if max_time is not None:
        solver.SetTimeLimit(int(float(max_time) * 1000))
    params = pywraplp.MPSolverParameters()
    rel_gap = config["relative_gap_limit"].unwrap_or(None)
    if rel_gap is not None:
        params.SetDoubleParam(params.RELATIVE_MIP_GAP, float(rel_gap))

    build_time = time.perf_counter() - start_time
    solve_start = time.perf_counter()
    result_status = solver.Solve(params)
    solve_time = time.perf_counter() - solve_start

    status_map = {
        pywraplp.Solver.OPTIMAL: "optimal",
        pywraplp.Solver.FEASIBLE: "feasible",
        pywraplp.Solver.INFEASIBLE: "infeasible",
    }
    status_tag = status_map.get(result_status, "not_solved")

    values = np.zeros(0, dtype=np.float64)
    obj_value: EastVariant = none
    if result_status in (pywraplp.Solver.OPTIMAL, pywraplp.Solver.FEASIBLE):
        # The solution read back whole, through the response proto
        response = linear_solver_pb2.MPSolutionResponse()
        solver.FillSolutionResponseProto(response)
        values = np.fromiter(response.variable_value, dtype=np.float64, count=len(response.variable_value))
        obj_value = some(float(solver.Objective().Value()))

    return EastStruct(
        {
            "status": variant(status_tag, None, GoogleOrStatusType),
            "objective_value": obj_value,
            "values": EastVector(FloatType, values),
            "build_time": build_time,
            "solve_time": solve_time,
            "wall_time": time.perf_counter() - start_time,
        }
    )


# ============================================================================
# MathOpt Dual-Capable Linear / MIP Solvers
# ============================================================================

# Numerical stability epsilon for dropping exact-zero linear coefficients.
_COEFF_EPS = 1e-12


def _clamp_mathopt_bound(val: float) -> float:
    if math.isinf(val):
        return -math.inf if val < 0 else math.inf
    return val


def _select_mathopt_solvers(
    solver_opt: EastVariant | None,
    has_integers: bool,
    mathopt: Any,
) -> tuple[Any, Any]:
    """Select ``(primary_solver, fallback_solver)`` for MathOpt from config and integrality."""
    if solver_opt is None:
        primary = mathopt.SolverType.HIGHS
    else:
        tag = solver_opt.type
        if tag == "highs":
            primary = mathopt.SolverType.HIGHS
        elif tag == "glop":
            primary = mathopt.SolverType.GSCIP if has_integers else mathopt.SolverType.GLOP
        elif tag == "scip":
            primary = mathopt.SolverType.GSCIP
        else:
            primary = mathopt.SolverType.HIGHS

    if has_integers:
        fallback = (
            mathopt.SolverType.GSCIP
            if primary != mathopt.SolverType.GSCIP
            else mathopt.SolverType.HIGHS
        )
    else:
        fallback = (
            mathopt.SolverType.GLOP
            if primary != mathopt.SolverType.GLOP
            else mathopt.SolverType.HIGHS
        )
    return primary, fallback


def _sum_linear_terms(
    terms: Any,
    vidx: dict[str, int],
    fn: str,
) -> dict[int, float]:
    """Combine duplicate variable terms within a linear expression and drop exact zeros."""
    acc: dict[int, float] = {}
    for tm in terms:
        cf = float(tm["coeff"])
        if abs(cf) <= _COEFF_EPS:
            continue
        name = tm["var"]
        idx = vidx.get(name)
        if idx is None:
            raise RuntimeError(f"{fn}: unknown variable '{name}'")
        acc[idx] = acc.get(idx, 0.0) + cf
    return {idx: cf for idx, cf in acc.items() if abs(cf) > _COEFF_EPS}


def _map_mathopt_termination(reason: Any, mathopt: Any) -> str:
    tr = mathopt.TerminationReason
    if reason == tr.OPTIMAL:
        return "optimal"
    if reason == tr.FEASIBLE:
        return "feasible"
    if reason == tr.INFEASIBLE:
        return "infeasible"
    return "not_solved"


def _build_mathopt_solve_params(
    mathopt: Any,
    time_limit_s: float | None,
    rel_gap: float | None,
    presolve: Any = None,
) -> Any:
    kw: dict[str, Any] = {}
    if presolve is not None:
        kw["presolve"] = presolve
    if time_limit_s is not None and time_limit_s > 0.0:
        kw["time_limit"] = dt.timedelta(seconds=float(time_limit_s))
    if rel_gap is not None:
        kw["relative_gap_tolerance"] = float(rel_gap)
    return mathopt.SolveParameters(**kw)


def _mathopt_solve_once(
    mathopt: Any,
    model: Any,
    solver_type: Any,
    solve_params: Any,
    model_params: Any,
) -> tuple[Any | None, str, float]:
    t0 = time.perf_counter()
    try:
        res = mathopt.solve(model, solver_type, params=solve_params, model_params=model_params)
    except Exception:
        return None, "not_solved", time.perf_counter() - t0
    elapsed = time.perf_counter() - t0
    return res, _map_mathopt_termination(res.termination.reason, mathopt), elapsed


def _run_mathopt_with_duals(
    mathopt: Any,
    model: Any,
    has_integers: bool,
    primary_solver: Any,
    fallback_solver: Any,
    time_limit: float | None,
    rel_gap: float | None,
    model_params: Any,
) -> tuple[Any | None, str, bool, float]:
    """Run MathOpt solve with solver fallback and presolve-off dual recovery on continuous LPs."""
    sp_default = _build_mathopt_solve_params(mathopt, time_limit, rel_gap)
    res, status, solve_time = _mathopt_solve_once(
        mathopt, model, primary_solver, sp_default, model_params,
    )
    used_fallback = False

    if status not in ("optimal", "feasible"):
        res_fb, status_fb, dt_fb = _mathopt_solve_once(
            mathopt, model, fallback_solver, sp_default, model_params,
        )
        solve_time += dt_fb
        if status_fb in ("optimal", "feasible") or status == "not_solved":
            res, status = res_fb, status_fb
            used_fallback = True

    # Ensure continuous LP solves carry duals (retry without presolve, then fallback if omitted).
    if (
        not has_integers
        and status in ("optimal", "feasible")
        and res is not None
        and not res.has_dual_feasible_solution()
    ):
        sp_nopre = _build_mathopt_solve_params(
            mathopt, time_limit, rel_gap, presolve=mathopt.Emphasis.OFF,
        )
        if primary_solver in (mathopt.SolverType.HIGHS, mathopt.SolverType.GLOP):
            res_np, st_np, dt_np = _mathopt_solve_once(
                mathopt, model, primary_solver, sp_nopre, model_params,
            )
            solve_time += dt_np
            if st_np in ("optimal", "feasible") and res_np is not None and res_np.has_dual_feasible_solution():
                res, status = res_np, st_np
        if not res.has_dual_feasible_solution():
            for sp_try in (sp_default, sp_nopre):
                res_fb, st_fb, dt_fb = _mathopt_solve_once(
                    mathopt, model, fallback_solver, sp_try, model_params,
                )
                solve_time += dt_fb
                if st_fb in ("optimal", "feasible") and res_fb is not None and res_fb.has_dual_feasible_solution():
                    res, status = res_fb, st_fb
                    used_fallback = True
                    break

    return res, status, used_fallback, solve_time


@platform_function(
    name="google_or_linear_solve_with_duals",
    inputs=[LinearModelType, LinearConfigType],
    output=LinearDualResultType,
)
def linear_solve_with_duals(
    model_data: EastStruct,
    config: EastStruct,
) -> EastStruct:
    """Solve an LP or MIP via OR-Tools MathOpt, returning exact constraint duals on continuous LPs.

    Supports MIP warm-start hints via ``mathopt.SolutionHint``, sums duplicate
    variable terms within constraints and the objective, and automatically falls
    back across solvers (and disables presolve if needed) to recover feasibility
    or constraint duals.

    Sign convention (OR-Tools MathOpt, ``l_i <= a_i^T x <= u_i``):
    ``row_duals[i]`` holds ``y_i = ∂obj / ∂rhs_i`` for constraint ``i`` in model
    order. Under minimization (``maximize = false``), a binding upper-bound
    constraint ``a_i^T x <= C_i`` has ``y_i <= 0``, so its non-negative shadow
    price is ``max(0.0, -y_i)``. Under maximization (``maximize = true``), a
    binding upper bound has ``y_i >= 0``. For MIPs or unsolved models,
    ``row_duals`` is zero-filled to the constraint count.

    Args:
        model_data: ``LinearModelType`` (``EastStruct``) — variables,
            constraints, and objective.
        config: ``LinearConfigType`` (``EastStruct``) — solver backend
            (defaults to HiGHS), time limit, relative MIP gap limit, and
            optional variable hints.

    Returns:
        ``LinearDualResultType`` (``EastStruct``): ``status``,
        ``objective_value``, ``assignments``, ``row_duals``, ``used_fallback``,
        ``build_time``, ``solve_time``, and ``wall_time``.

    Raises:
        NotImplementedError: the ``google-or`` extra (ortools) is not installed.
        RuntimeError: a constraint or objective term names an unknown variable.
    """
    _check_google_or_support()
    mathopt = importlib.import_module("ortools.math_opt.python.mathopt")

    fn = "google_or_linear_solve_with_duals"
    t0 = time.perf_counter()
    variables_data = model_data["variables"]
    constraints_data = model_data["constraints"]
    objective_data = model_data["objective"]
    n_vars = len(variables_data)
    n_cons = len(constraints_data)

    if n_vars == 0:
        feasible = True
        for c in constraints_data:
            if float(c["lower_bound"]) > _COEFF_EPS or float(c["upper_bound"]) < -_COEFF_EPS:
                feasible = False
                break
        build_time = time.perf_counter() - t0
        return EastStruct(
            {
                "status": variant("optimal" if feasible else "infeasible", None, GoogleOrStatusType),
                "objective_value": some(0.0) if feasible else none,
                "assignments": EastDict(StringType, FloatType),
                "row_duals": EastArray(FloatType, [0.0] * n_cons),
                "reduced_costs": EastDict(StringType, FloatType),
                "used_fallback": False,
                "build_time": build_time,
                "solve_time": 0.0,
                "wall_time": time.perf_counter() - t0,
            }
        )

    vcols = variables_data.to_columns()
    v_names: list[str] = list(vcols["name"])
    v_lbs = np.asarray(vcols["lower_bound"], dtype=np.float64)
    v_ubs = np.asarray(vcols["upper_bound"], dtype=np.float64)
    v_ints = np.asarray(vcols["is_integer"], dtype=bool)
    has_integers = bool(np.any(v_ints))

    primary_solver, fallback_solver = _select_mathopt_solvers(
        config["solver"].unwrap_or(None), has_integers, mathopt,
    )
    time_limit = config["max_time_seconds"].unwrap_or(None)
    rel_gap = config["relative_gap_limit"].unwrap_or(None)
    hints_opt = config["hints"].unwrap_or(None)

    model = mathopt.Model(name="east_linear_duals")
    vlist: list[Any] = []
    vidx: dict[str, int] = {}
    for i in range(n_vars):
        name = v_names[i]
        v = model.add_variable(
            lb=_clamp_mathopt_bound(float(v_lbs[i])),
            ub=_clamp_mathopt_bound(float(v_ubs[i])),
            is_integer=bool(v_ints[i]),
            name=name,
        )
        vlist.append(v)
        vidx[name] = i

    ct_list: list[Any] = []
    for c in constraints_data:
        ct = model.add_linear_constraint(
            lb=_clamp_mathopt_bound(float(c["lower_bound"])),
            ub=_clamp_mathopt_bound(float(c["upper_bound"])),
        )
        for col_i, cf in _sum_linear_terms(c["terms"], vidx, fn).items():
            ct.set_coefficient(vlist[col_i], cf)
        ct_list.append(ct)

    obj_acc = _sum_linear_terms(objective_data["terms"], vidx, fn)
    if bool(objective_data["maximize"]):
        model.maximize(0.0)
    else:
        model.minimize(0.0)
    for col_i, cf in obj_acc.items():
        model.objective.set_linear_coefficient(vlist[col_i], cf)

    hint_values: dict[Any, float] = {}
    if hints_opt is not None:
        for h in hints_opt:
            idx = vidx.get(h["var"])
            if idx is not None:
                val = float(h["value"])
                if math.isfinite(val):
                    hint_values[vlist[idx]] = val
    model_params = (
        mathopt.ModelSolveParameters(solution_hints=[mathopt.SolutionHint(variable_values=hint_values)])
        if hint_values
        else mathopt.ModelSolveParameters()
    )

    build_time = time.perf_counter() - t0
    res, status, used_fallback, solve_time = _run_mathopt_with_duals(
        mathopt, model, has_integers, primary_solver, fallback_solver,
        time_limit, rel_gap, model_params,
    )

    assignments: EastDict = EastDict(StringType, FloatType)
    reduced_costs: EastDict = EastDict(StringType, FloatType)
    row_duals = [0.0] * n_cons
    obj_val: EastVariant = none

    if status in ("optimal", "feasible") and res is not None:
        obj_val = some(float(res.objective_value()))
        pv = res.variable_values()
        for i in range(n_vars):
            assignments[v_names[i]] = float(pv[vlist[i]])
        if not has_integers and res.has_dual_feasible_solution():
            dv = res.dual_values()
            row_duals = [float(dv.get(ct, 0.0)) for ct in ct_list]
            rc = res.reduced_costs()
            for i in range(n_vars):
                reduced_costs[v_names[i]] = float(rc.get(vlist[i], 0.0))

    return EastStruct(
        {
            "status": variant(status, None, GoogleOrStatusType),
            "objective_value": obj_val,
            "assignments": assignments,
            "row_duals": EastArray(FloatType, row_duals),
            "reduced_costs": reduced_costs,
            "used_fallback": used_fallback,
            "build_time": build_time,
            "solve_time": solve_time,
            "wall_time": time.perf_counter() - t0,
        }
    )


@platform_function(
    name="google_or_linear_solve_columns_with_duals",
    inputs=[LinearModelColumnsType, LinearColumnsConfigType],
    output=LinearColumnsDualResultType,
)
def linear_solve_columns_with_duals(
    model_data: EastStruct,
    config: EastStruct,
) -> EastStruct:
    """Solve a columnar LP or MIP via OR-Tools MathOpt, returning values and row duals as vectors.

    The columnar twin of :func:`linear_solve_with_duals`: the model crosses as
    dense vectors (CSR rows), repeated ``col_ix`` entries within a row are
    summed, and variable values and constraint duals return as ``Vector<Float>``.

    Args:
        model_data: ``LinearModelColumnsType`` (``EastStruct``) — variable
            bounds/integrality, CSR constraint rows, and objective vector.
        config: ``LinearColumnsConfigType`` (``EastStruct``) — solver backend
            (defaults to HiGHS), time limit, relative MIP gap limit, and
            optional variable-index hints.

    Returns:
        ``LinearColumnsDualResultType`` (``EastStruct``): ``status``,
        ``objective_value``, ``values``, ``row_duals``, ``used_fallback``,
        ``build_time``, ``solve_time``, and ``wall_time``.

    Raises:
        NotImplementedError: the ``google-or`` extra (ortools) is not installed.
        RuntimeError: the vectors do not describe a well-formed columnar model.
    """
    _check_google_or_support()
    mathopt = importlib.import_module("ortools.math_opt.python.mathopt")

    fn = "google_or_linear_solve_columns_with_duals"
    t0 = time.perf_counter()

    var_lower = np.asarray(model_data["var_lower"].to_numpy(dtype=np.float64), dtype=np.float64)
    var_upper = np.asarray(model_data["var_upper"].to_numpy(dtype=np.float64), dtype=np.float64)
    var_integer = np.asarray(model_data["var_integer"].to_numpy(dtype=np.bool_), dtype=np.bool_)
    row_lower = np.asarray(model_data["row_lower"].to_numpy(dtype=np.float64), dtype=np.float64)
    row_upper = np.asarray(model_data["row_upper"].to_numpy(dtype=np.float64), dtype=np.float64)
    row_ptr = np.asarray(model_data["row_ptr"].to_numpy(dtype=np.int64), dtype=np.int64)
    col_ix = np.asarray(model_data["col_ix"].to_numpy(dtype=np.int64), dtype=np.int64)
    coeff = np.asarray(model_data["coeff"].to_numpy(dtype=np.float64), dtype=np.float64)
    objective = np.asarray(model_data["objective"].to_numpy(dtype=np.float64), dtype=np.float64)
    maximize = bool(model_data["maximize"])

    n_vars = len(var_lower)
    if not len(var_upper) == len(var_integer) == len(objective) == n_vars:
        raise _columns_error(
            fn, f"var_lower, var_upper, var_integer and objective must have one entry per variable; "
            f"got {n_vars}, {len(var_upper)}, {len(var_integer)} and {len(objective)}"
        )
    n_rows = len(row_lower)
    if len(row_upper) != n_rows:
        raise _columns_error(
            fn, f"row_lower has {n_rows} entries but row_upper has {len(row_upper)}"
        )
    _check_rows(fn, n_vars, row_ptr, col_ix, len(coeff), n_rows)

    if n_vars == 0:
        feasible = bool(np.all(row_lower <= _COEFF_EPS) and np.all(row_upper >= -_COEFF_EPS))
        build_time = time.perf_counter() - t0
        return EastStruct(
            {
                "status": variant("optimal" if feasible else "infeasible", None, GoogleOrStatusType),
                "objective_value": some(0.0) if feasible else none,
                "values": EastVector(FloatType, np.zeros(0, dtype=np.float64)),
                "row_duals": EastVector(FloatType, np.zeros(n_rows, dtype=np.float64)),
                "reduced_costs": EastVector(FloatType, np.zeros(0, dtype=np.float64)),
                "used_fallback": False,
                "build_time": build_time,
                "solve_time": 0.0,
                "wall_time": time.perf_counter() - t0,
            }
        )

    has_integers = bool(var_integer.any())
    primary_solver, fallback_solver = _select_mathopt_solvers(
        config["solver"].unwrap_or(None), has_integers, mathopt,
    )
    time_limit = config["max_time_seconds"].unwrap_or(None)
    rel_gap = config["relative_gap_limit"].unwrap_or(None)
    hints_opt = config["hints"].unwrap_or(None)

    model = mathopt.Model(name="east_linear_columns_duals")
    vlist: list[Any] = [
        model.add_variable(
            lb=_clamp_mathopt_bound(float(lb)),
            ub=_clamp_mathopt_bound(float(ub)),
            is_integer=bool(is_int),
        )
        for lb, ub, is_int in zip(var_lower.tolist(), var_upper.tolist(), var_integer.tolist(), strict=True)
    ]

    row_ptr_list = row_ptr.tolist()
    col_ix_list = col_ix.tolist()
    coeff_list = coeff.tolist()
    ct_list: list[Any] = []
    for r, (lb, ub) in enumerate(zip(row_lower.tolist(), row_upper.tolist(), strict=True)):
        ct = model.add_linear_constraint(
            lb=_clamp_mathopt_bound(float(lb)),
            ub=_clamp_mathopt_bound(float(ub)),
        )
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
        ct_list.append(ct)

    if maximize:
        model.maximize(0.0)
    else:
        model.minimize(0.0)
    for i, cf in enumerate(objective.tolist()):
        if abs(cf) > _COEFF_EPS:
            model.objective.set_linear_coefficient(vlist[i], float(cf))

    hint_values: dict[Any, float] = {}
    if hints_opt is not None:
        h_index = hints_opt["index"].to_numpy(dtype=np.int64).tolist()
        h_value = hints_opt["value"].to_numpy(dtype=np.float64).tolist()
        for ci, val in zip(h_index, h_value, strict=False):
            if 0 <= ci < n_vars and math.isfinite(float(val)):
                hint_values[vlist[ci]] = float(val)
    model_params = (
        mathopt.ModelSolveParameters(solution_hints=[mathopt.SolutionHint(variable_values=hint_values)])
        if hint_values
        else mathopt.ModelSolveParameters()
    )

    build_time = time.perf_counter() - t0
    res, status, used_fallback, solve_time = _run_mathopt_with_duals(
        mathopt, model, has_integers, primary_solver, fallback_solver,
        time_limit, rel_gap, model_params,
    )

    values = np.zeros(0, dtype=np.float64)
    row_duals = np.zeros(n_rows, dtype=np.float64)
    reduced_costs = np.zeros(n_vars, dtype=np.float64)
    obj_val: EastVariant = none

    if status in ("optimal", "feasible") and res is not None:
        obj_val = some(float(res.objective_value()))
        pv = res.variable_values()
        values = np.fromiter((float(pv[v]) for v in vlist), dtype=np.float64, count=n_vars)
        if not has_integers and res.has_dual_feasible_solution():
            dv = res.dual_values()
            row_duals = np.fromiter((float(dv.get(ct, 0.0)) for ct in ct_list), dtype=np.float64, count=n_rows)
            rc = res.reduced_costs()
            reduced_costs = np.fromiter((float(rc.get(v, 0.0)) for v in vlist), dtype=np.float64, count=n_vars)

    return EastStruct(
        {
            "status": variant(status, None, GoogleOrStatusType),
            "objective_value": obj_val,
            "values": EastVector(FloatType, values),
            "row_duals": EastVector(FloatType, row_duals),
            "reduced_costs": EastVector(FloatType, reduced_costs),
            "used_fallback": used_fallback,
            "build_time": build_time,
            "solve_time": solve_time,
            "wall_time": time.perf_counter() - t0,
        }
    )


# ============================================================================
# Platform Function Registration
# ============================================================================

linear_impl = platform_functions(__name__)


__all__ = [
    # Platform implementation
    "linear_impl",
    # Directly-callable functions
    "linear_solve",
    "linear_solve_columns",
    "linear_solve_with_duals",
    "linear_solve_columns_with_duals",
    # Types
    "LinearVarType",
    "LinearTermType",
    "LinearConstraintDefType",
    "LinearObjectiveType",
    "LinearModelType",
    "LinearSolverType",
    "LinearHintType",
    "LinearConfigType",
    "LinearResultType",
    "LinearModelColumnsType",
    "LinearColumnsHintType",
    "LinearColumnsConfigType",
    "LinearColumnsResultType",
    "LinearDualResultType",
    "LinearColumnsDualResultType",
]
