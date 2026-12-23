#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Shared type definitions for Google OR-Tools platform functions.

Types used across multiple OR-Tools solvers (CP-SAT, routing, linear, graph).
"""


from east.types.types import (
    ArrayType,
    BooleanType,
    FloatType,
    NullType,
    StringType,
    StructType,
    VariantType,
)

from east_py_datascience._common import extra_guard

# One guard for the whole google_or package: every solver module imports it.
_check_google_or_support = extra_guard("ortools", "google-or", "Google OR-Tools")
# The columnar linear model fills OR-Tools' model builder from a scipy CSR
# matrix: the extra installs scipy beside ortools, and this guard says so when
# ortools is present from elsewhere and scipy is not.
_check_google_or_columns_support = extra_guard(
    "scipy", "google-or", "Google OR-Tools' columnar linear model"
)

# ============================================================================
# Shared Types
# ============================================================================

# Solver status — shared across all OR-Tools solvers
GoogleOrStatusType = VariantType(
    [
        ("optimal", NullType),
        ("feasible", NullType),
        ("infeasible", NullType),
        ("not_solved", NullType),
        ("model_invalid", NullType),
    ]
)
"""Solver outcome status shared across all OR-Tools platform functions.

Cases: ``optimal`` (proven optimal solution found), ``feasible`` (valid but
not proven optimal), ``infeasible`` (no feasible solution exists),
``not_solved`` (timed out or aborted without a solution), ``model_invalid``
(the model description is malformed or the requested backend is unavailable).
"""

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


__all__ = [
    "GoogleOrStatusType",
    "LinearVarType",
    "LinearTermType",
    "LinearConstraintDefType",
    "LinearObjectiveType",
    "LinearSolverType",
    "_check_google_or_support",
    "_check_google_or_columns_support",
]
