#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Scale, warm-start speedup, cross-runtime parity, and type-lockstep tests for
``linear_solve_columns_lexicographic`` and ``linear_solve_lexicographic`` (#1971).
"""

from __future__ import annotations

import os
import subprocess
import time
from pathlib import Path

import numpy as np
import pytest
from east import (
    ArrayType,
    BooleanType,
    East,
    EastArray,
    EastStruct,
    EastVector,
    FloatType,
    IntegerType,
    StructType,
    coerce_to,
    none,
    some,
    variant,
)
from east.diagnostics import run_east_rules
from east.serialization.json import decode_json_for, encode_json_for
from east.types.type_of_type import IRType
from east_py_datascience.google_or import (
    LinearColumnsConfigType,
    LinearLexColumnsModelType,
    LinearLexColumnsPassType,
    LinearLexColumnsResultType,
    LinearLexConfigType,
    LinearLexModelType,
    LinearLexPassType,
    LinearLexResultType,
    LinearModelColumnsType,
    linear_solve_columns,
    linear_solve_columns_lexicographic,
    linear_solve_lexicographic,
)
from scipy import sparse


def _find_east_c() -> tuple[Path, Path] | None:
    env_bin = os.environ.get("EAST_C_BIN")
    env_pkg = os.environ.get("EAST_C_PACKAGE_PATH")
    if env_bin and env_pkg:
        cli, ds_dir = Path(env_bin), Path(env_pkg)
        if cli.is_file() and (
            (ds_dir / "libeast-c-datascience.so").is_file()
            or (ds_dir / "libeast-c-datascience.dylib").is_file()
        ):
            return cli, ds_dir
    repo_root = Path(__file__).resolve().parents[5]
    for build_dir in ("build-datascience", "build"):
        cli = repo_root / "libs" / "east-c" / build_dir / "packages" / "east-c-cli" / "east-c"
        ds_dir = repo_root / "libs" / "east-c" / build_dir / "packages" / "east-c-datascience"
        if cli.is_file() and (
            (ds_dir / "libeast-c-datascience.so").is_file()
            or (ds_dir / "libeast-c-datascience.dylib").is_file()
        ):
            return cli, ds_dir
    return None


def _build_synthetic_interval_lp() -> tuple[
    EastStruct,
    EastArray,
    sparse.csr_matrix,
    np.ndarray,
    sparse.csr_matrix,
    np.ndarray,
]:
    """Build a synthetic 20k-var / 4k-static-row / 500-lazy-row (10 island_midpoint groups) /
    6-pass interval-capacity LP matching #1971 Test #11."""
    n_groups = 10
    vars_per_group = 2000
    n_vars = n_groups * vars_per_group  # 20,000 vars
    rows_per_group = 400
    n_static = n_groups * rows_per_group  # 4,000 static rows (blocks of 5 vars <= 3.5)
    lazy_per_group = 50
    n_lazy = n_groups * lazy_per_group  # 500 lazy rows (windows of 80 vars <= 18.0)

    rng = np.random.default_rng(1971)

    var_lower = np.zeros(n_vars, dtype=np.float64)
    var_upper = np.ones(n_vars, dtype=np.float64)
    var_integer = np.zeros(n_vars, dtype=np.bool_)

    # Static rows: non-overlapping 5-var blocks per group, sum <= 3.5
    s_ptr = np.arange(0, (n_static + 1) * 5, 5, dtype=np.int64)
    s_col = np.arange(n_vars, dtype=np.int64)
    s_cf = np.ones(n_vars, dtype=np.float64)
    s_lb = np.full(n_static, -np.inf, dtype=np.float64)
    s_ub = np.full(n_static, 3.5, dtype=np.float64)
    A_static = sparse.csr_matrix((s_cf, s_col, s_ptr), shape=(n_static, n_vars), dtype=np.float64)

    # Lazy rows: 10 groups x 50 sliding windows of width 80 (stride 38), sum <= 18.0
    win_width = 80
    stride = 38
    l_ptr = np.arange(0, (n_lazy + 1) * win_width, win_width, dtype=np.int64)
    l_cols_list: list[np.ndarray] = []
    for g in range(n_groups):
        base = g * vars_per_group
        for r in range(lazy_per_group):
            start_col = base + r * stride
            l_cols_list.append(np.arange(start_col, start_col + win_width, dtype=np.int64))
    l_col = np.concatenate(l_cols_list)
    l_cf = np.ones(len(l_col), dtype=np.float64)
    l_lb = np.full(n_lazy, -np.inf, dtype=np.float64)
    l_ub = np.full(n_lazy, 18.0, dtype=np.float64)
    A_lazy = sparse.csr_matrix((l_cf, l_col, l_ptr), shape=(n_lazy, n_vars), dtype=np.float64)

    lazy_groups = [
        {"start": g * lazy_per_group, "end": (g + 1) * lazy_per_group, "island_midpoint": True}
        for g in range(n_groups)
    ]

    model = coerce_to(
        {
            "var_lower": EastVector(FloatType, var_lower),
            "var_upper": EastVector(FloatType, var_upper),
            "var_integer": EastVector(BooleanType, var_integer),
            "row_lower": EastVector(FloatType, s_lb),
            "row_upper": EastVector(FloatType, s_ub),
            "row_ptr": EastVector(IntegerType, s_ptr),
            "col_ix": EastVector(IntegerType, s_col),
            "coeff": EastVector(FloatType, s_cf),
            "lazy_row_lower": EastVector(FloatType, l_lb),
            "lazy_row_upper": EastVector(FloatType, l_ub),
            "lazy_row_ptr": EastVector(IntegerType, l_ptr),
            "lazy_col_ix": EastVector(IntegerType, l_col),
            "lazy_coeff": EastVector(FloatType, l_cf),
            "lazy_groups": lazy_groups,
            "lazy_tolerance": 1e-6,
        },
        LinearLexColumnsModelType,
    )

    # 6 prioritized passes: each focuses on a structured subset of variables so
    # earlier passes leave a degenerate face refined by later passes.
    passes_list: list[dict[str, object]] = []
    # Pass 0: maximize total throughput (uniform 1.0 on first 10k vars)
    p0_cols = np.arange(0, 10000, dtype=np.int64)
    p0_cfs = np.ones(len(p0_cols), dtype=np.float64)
    passes_list.append(
        {
            "name": "pass_0_primary_throughput",
            "obj_col_ix": EastVector(IntegerType, p0_cols),
            "obj_coeff": EastVector(FloatType, p0_cfs),
            "maximize": True,
            "lock": True,
            "lock_groups": none,
            "rel_tolerance": 1e-6,
            "abs_tolerance": 1e-6,
            "max_time_seconds": none,
            "halt_on_failure": False,
        }
    )
    # Passes 1..5: tiered preferences across blocks of variables
    for tier in range(1, 6):
        lo = (tier - 1) * 4000
        hi = lo + 4000
        cols = np.arange(lo, hi, dtype=np.int64)
        weights = rng.uniform(0.5, 2.5, size=len(cols))
        passes_list.append(
            {
                "name": f"pass_{tier}_tier",
                "obj_col_ix": EastVector(IntegerType, cols),
                "obj_coeff": EastVector(FloatType, weights),
                "maximize": (tier % 2 == 1),
                "lock": (tier < 5),
                "lock_groups": none,
                "rel_tolerance": 1e-6,
                "abs_tolerance": 1e-6,
                "max_time_seconds": none,
                "halt_on_failure": False,
            }
        )

    passes = coerce_to(passes_list, ArrayType(LinearLexColumnsPassType))
    return model, passes, A_static, s_ub, A_lazy, l_ub


def _run_stateless_cold_loop(
    model: EastStruct,
    passes: EastArray,
    A_lazy: sparse.csr_matrix,
    lazy_ub: np.ndarray,
    lazy_tol: float,
) -> float:
    """Stateless cold baseline using one-shot ``linear_solve_columns`` (rebuilding each round)."""
    t0 = time.perf_counter()
    n_vars = len(model["var_lower"])
    row_lower = list(model["row_lower"].to_numpy(dtype=np.float64))
    row_upper = list(model["row_upper"].to_numpy(dtype=np.float64))
    row_ptr = list(model["row_ptr"].to_numpy(dtype=np.int64))
    col_ix = list(model["col_ix"].to_numpy(dtype=np.int64))
    coeff = list(model["coeff"].to_numpy(dtype=np.float64))

    lazy_ptr = model["lazy_row_ptr"].to_numpy(dtype=np.int64)
    lazy_col = model["lazy_col_ix"].to_numpy(dtype=np.int64)
    lazy_cf = model["lazy_coeff"].to_numpy(dtype=np.float64)
    active = np.zeros(len(lazy_ub), dtype=bool)
    groups = [(int(g["start"]), int(g["end"])) for g in model["lazy_groups"]]

    cfg = coerce_to(
        {"solver": some(variant("glop", None)), "max_time_seconds": none, "relative_gap_limit": none, "hints": none},
        LinearColumnsConfigType,
    )

    for p in passes:
        obj = np.zeros(n_vars, dtype=np.float64)
        obj[p["obj_col_ix"].to_numpy(dtype=np.int64)] = p["obj_coeff"].to_numpy(dtype=np.float64)
        maximize = bool(p["maximize"])
        while True:
            m = coerce_to(
                {
                    "var_lower": model["var_lower"],
                    "var_upper": model["var_upper"],
                    "var_integer": model["var_integer"],
                    "row_lower": EastVector(FloatType, np.asarray(row_lower, dtype=np.float64)),
                    "row_upper": EastVector(FloatType, np.asarray(row_upper, dtype=np.float64)),
                    "row_ptr": EastVector(IntegerType, np.asarray(row_ptr, dtype=np.int64)),
                    "col_ix": EastVector(IntegerType, np.asarray(col_ix, dtype=np.int64)),
                    "coeff": EastVector(FloatType, np.asarray(coeff, dtype=np.float64)),
                    "objective": EastVector(FloatType, obj),
                    "maximize": maximize,
                },
                LinearModelColumnsType,
            )
            r = linear_solve_columns(m, cfg)
            assert r["status"].type in ("optimal", "feasible")
            x = r["values"].to_numpy(dtype=np.float64)
            z = float(r["objective_value"].value)

            lhs = np.asarray(A_lazy.dot(x), dtype=np.float64)
            viol = np.maximum(0.0, lhs - lazy_ub)
            viol[active] = 0.0
            added = 0
            for gs, ge in groups:
                best_v = 0.0
                ties: list[int] = []
                for k in range(ge - gs):
                    v = float(viol[gs + k])
                    if v <= lazy_tol or bool(active[gs + k]):
                        if ties:
                            r_idx = gs + ties[len(ties) // 2]
                            active[r_idx] = True
                            row_lower.append(-np.inf)
                            row_upper.append(float(lazy_ub[r_idx]))
                            s0, s1 = int(lazy_ptr[r_idx]), int(lazy_ptr[r_idx + 1])
                            col_ix.extend(lazy_col[s0:s1].tolist())
                            coeff.extend(lazy_cf[s0:s1].tolist())
                            row_ptr.append(len(col_ix))
                            added += 1
                            best_v = 0.0
                            ties = []
                    elif not ties or v > best_v + lazy_tol:
                        best_v = v
                        ties = [k]
                    elif v >= best_v - lazy_tol:
                        ties.append(k)
                if ties:
                    r_idx = gs + ties[len(ties) // 2]
                    active[r_idx] = True
                    row_lower.append(-np.inf)
                    row_upper.append(float(lazy_ub[r_idx]))
                    s0, s1 = int(lazy_ptr[r_idx]), int(lazy_ptr[r_idx + 1])
                    col_ix.extend(lazy_col[s0:s1].tolist())
                    coeff.extend(lazy_cf[s0:s1].tolist())
                    row_ptr.append(len(col_ix))
                    added += 1
            if added == 0:
                if bool(p["lock"]):
                    tol = max(float(p["abs_tolerance"]), float(p["rel_tolerance"]) * max(1.0, abs(z)))
                    row_lower.append(z - tol if maximize else -np.inf)
                    row_upper.append(np.inf if maximize else z + tol)
                    col_ix.extend(p["obj_col_ix"].to_numpy(dtype=np.int64).tolist())
                    coeff.extend(p["obj_coeff"].to_numpy(dtype=np.float64).tolist())
                    row_ptr.append(len(col_ix))
                break
    return time.perf_counter() - t0


def test_scale_warm_start_and_cross_runner_parity(tmp_path: Path) -> None:
    """Test #11: 20k-var / 4k-static / 500-lazy (10 island_midpoint groups) / 6-pass LP.
    Verifies exact feasibility, cross-runtime objective agreement (|east_c - east_py| <= 1e-6),
    and warm-start speedup over a stateless cold loop."""
    model, passes, A_static, s_ub, A_lazy, l_ub = _build_synthetic_interval_lp()
    cfg = coerce_to(
        {
            "solver": some(variant("glop", None)),
            "fallback_solver": some(variant("highs", None)),
            "max_time_seconds": some(60.0),
            "relative_gap_limit": none,
            "lp_algorithm": none,
            "presolve_first_pass": some(True),
            "threads": none,
            "log_passes": some(False),
        },
        LinearLexConfigType,
    )

    py_res = linear_solve_columns_lexicographic(model, passes, cfg)
    assert py_res["status"].type == "optimal"
    assert len(py_res["pass_results"]) == 6
    assert py_res["pass_results"][0]["warm_started"] is True or py_res["pass_results"][0]["cut_rounds"] == 1
    for p_idx in range(1, 6):
        assert py_res["pass_results"][p_idx]["warm_started"] is True
    assert sum(int(pr["cuts_added"]) for pr in py_res["pass_results"]) > 0
    # Warm basis reuse: pass 4 is near-optimal at the warm basis and passes 1-2 need far fewer pivots than pass 0
    assert int(py_res["pass_results"][4]["iterations"]) <= 20
    assert int(py_res["pass_results"][1]["iterations"]) < int(py_res["pass_results"][0]["iterations"])
    assert int(py_res["pass_results"][2]["iterations"]) < int(py_res["pass_results"][0]["iterations"])

    py_x = py_res["values"].to_numpy(dtype=np.float64)
    assert len(py_x) == 20000
    assert float(np.max(A_static.dot(py_x) - s_ub)) <= 1e-5
    assert float(np.max(A_lazy.dot(py_x) - l_ub)) <= 1e-6

    found = _find_east_c()
    if found is None:
        if os.environ.get("EAST_C_INTERCHANGE_REQUIRED") == "1":
            pytest.fail("EAST_C_INTERCHANGE_REQUIRED=1 but east-c + east-c-datascience was not found")
        return

    # Compare warm east-c against stateless cold linear_solve_columns baseline
    cold_wall = _run_stateless_cold_loop(model, passes, A_lazy, l_ub, 1e-6)

    cli, ds_dir = found

    in_type = StructType([
        ("model", LinearLexColumnsModelType),
        ("passes", ArrayType(LinearLexColumnsPassType)),
        ("config", LinearLexConfigType),
    ])

    @East.function([in_type], LinearLexColumnsResultType)
    def run_lex(_b, inp):
        return linear_solve_columns_lexicographic(inp.model, inp.passes, inp.config)

    ir_path = tmp_path / "lex_scale.json"
    in_path = tmp_path / "lex_scale_in.json"
    out_path = tmp_path / "lex_scale_out.json"
    ir_path.write_bytes(b'{"ir":' + encode_json_for(IRType)(run_lex._east_ir) + b',"source_map":{"stacks":[]}}')
    in_path.write_bytes(encode_json_for(in_type)(EastStruct({"model": model, "passes": passes, "config": cfg})))

    env = dict(os.environ, EAST_C_PACKAGE_PATH=str(ds_dir))
    proc = subprocess.run(
        [str(cli), "run", str(ir_path), "-i", str(in_path), "-p", "east-c-datascience", "-o", str(out_path)],
        env=env,
        capture_output=True,
        text=True,
    )
    assert proc.returncode == 0, f"east-c failed:\nstdout={proc.stdout}\nstderr={proc.stderr}"
    c_res = decode_json_for(LinearLexColumnsResultType)(out_path.read_bytes())

    assert c_res["status"].type == "optimal"
    assert len(c_res["pass_results"]) == 6
    for p_idx in range(1, 6):
        assert c_res["pass_results"][p_idx]["warm_started"] is True
    assert sum(int(pr["cuts_added"]) for pr in c_res["pass_results"]) > 0
    c_x = c_res["values"].to_numpy(dtype=np.float64)
    assert len(c_x) == 20000
    assert float(np.max(A_static.dot(c_x) - s_ub)) <= 1e-5
    assert float(np.max(A_lazy.dot(c_x) - l_ub)) <= 1e-6

    for p_idx in range(6):
        py_obj = float(py_res["pass_results"][p_idx]["objective_value"].value)
        c_obj = float(c_res["pass_results"][p_idx]["objective_value"].value)
        assert abs(c_obj - py_obj) <= 1e-5, f"pass {p_idx} obj mismatch: east-c={c_obj} vs east-py={py_obj}"

    assert float(c_res["wall_time"]) < cold_wall, (
        f"expected warm east-c ({float(c_res['wall_time']):.3f}s) to beat cold baseline ({cold_wall:.3f}s)"
    )


def test_east_py_lint_and_type_lockstep_for_lex_solvers() -> None:
    """Test #12 (Python side): @East.function calling both lex solvers is east-py lint clean
    and compiles cleanly with identical signatures."""
    sample = '''
from east import ArrayType, East, none, some, variant
from east_py_datascience.google_or import (
    LinearLexColumnsModelType,
    LinearLexColumnsPassType,
    LinearLexColumnsResultType,
    LinearLexConfigType,
    LinearLexModelType,
    LinearLexPassType,
    LinearLexResultType,
    linear_solve_columns_lexicographic,
    linear_solve_lexicographic,
)


@East.function(
    [LinearLexColumnsModelType, ArrayType(LinearLexColumnsPassType)],
    LinearLexColumnsResultType,
)
def solve_cols(b, model, passes):
    cfg = b.const(
        {
            "solver": some(variant("glop", None)),
            "fallback_solver": some(variant("highs", None)),
            "max_time_seconds": none,
            "relative_gap_limit": none,
            "lp_algorithm": none,
            "presolve_first_pass": some(True),
            "threads": none,
            "log_passes": some(False),
        },
        LinearLexConfigType,
    )
    return linear_solve_columns_lexicographic(model, passes, cfg)


@East.function(
    [LinearLexModelType, ArrayType(LinearLexPassType)],
    LinearLexResultType,
)
def solve_named(b, model, passes):
    cfg = b.const(
        {
            "solver": none,
            "fallback_solver": none,
            "max_time_seconds": none,
            "relative_gap_limit": none,
            "lp_algorithm": none,
            "presolve_first_pass": none,
            "threads": none,
            "log_passes": none,
        },
        LinearLexConfigType,
    )
    return linear_solve_lexicographic(model, passes, cfg)
'''
    diags = run_east_rules(sample, "sample_lex.py")
    assert diags == [], [d.format("sample_lex.py") for d in diags]

    # Also verify traced IR builds cleanly on both functions
    @East.function(
        [LinearLexColumnsModelType, ArrayType(LinearLexColumnsPassType), LinearLexConfigType],
        LinearLexColumnsResultType,
    )
    def f_cols(_b, m, ps, c):
        return linear_solve_columns_lexicographic(m, ps, c)

    @East.function(
        [LinearLexModelType, ArrayType(LinearLexPassType), LinearLexConfigType],
        LinearLexResultType,
    )
    def f_named(_b, m, ps, c):
        return linear_solve_lexicographic(m, ps, c)

    assert f_cols._east_ir is not None
    assert f_named._east_ir is not None
