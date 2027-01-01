#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Compliance tests — runs TypeScript-exported IR through east-c via Python bridge.

Output matches east-c's run_compliance.sh. Usage:
  python tests/test_compliance.py           # parallel, verbose (default)
  python tests/test_compliance.py -q        # parallel, summary only
  python tests/test_compliance.py Array     # single file, verbose
  python tests/test_compliance.py --stage DIR  # copy DIR's suites to --ir-dir

The corpus is ``--ir-dir``, or ``EAST_TEST_IR_DIR``, which the root
``paths.mk`` sets to this checkout's ``tmp/east-test-ir`` when the run goes
through make (``make -C libs/east-py test-east-py``).
"""

import io
import os
import shutil
import sys
import time
from pathlib import Path


def _test_ir_dir() -> Path | None:
    """The exported corpus ``EAST_TEST_IR_DIR`` names, or None when it is unset."""
    s = os.environ.get("EAST_TEST_IR_DIR")
    return Path(s) if s else None


TEST_IR_DIR = _test_ir_dir()

# The suites beside the IR directory's own, each in a directory of its own:
# jq 1.8's conformance cases, translated (#924), the type matrix and the query
# corpus (#987). Compliance, the eager replay and the IR round trips
# (tests/conformance/) run them, as east-c's run_compliance.sh does, and CI
# stages them (`--stage`), so a local run and CI's run the same suites.
SUITE_SUBDIRECTORIES = ("query-conformance", "query-types", "query-corpus")

# CI's gate: an exported IR directory without one of those suites is a failure.
REQUIRED = os.environ.get("EAST_CONFORMANCE_REQUIRED") == "1"


def get_test_ir_files(ir_dir: Path | None = None, subdirectories: tuple[str, ...] = (),
                      required: bool = REQUIRED):
    """An IR directory's suites: its own, then each subdirectory's.

    Args:
        ir_dir: The directory; ``TEST_IR_DIR`` when omitted.
        subdirectories: The suites' directories beside the directory's own.
        required: Whether a subdirectory with no suites, in a directory that
            has some, is an error rather than nothing to run — CI's gate on the
            core export (``EAST_CONFORMANCE_REQUIRED=1``).

    Raises:
        RuntimeError: When ``required`` and a subdirectory holds no suites.
    """
    d = ir_dir or TEST_IR_DIR
    if d is None or not d.exists():
        return []
    files = sorted(d.glob("*.json"))
    for sub in subdirectories:
        found = sorted((d / sub).glob("*.json"))
        if required and files and not found:
            raise RuntimeError(
                f"EAST_CONFORMANCE_REQUIRED=1 but {d / sub} holds no suites "
                "(`make test-export` in libs/east writes them)")
        files += found
    return files


def stage(source: Path, target: Path | None = None) -> list[Path]:
    """Copies an exported IR directory's suites to where the pytest legs read them.

    Args:
        source: The exported directory (CI's downloaded artifact).
        target: Where to copy them; ``TEST_IR_DIR`` when omitted.

    Returns:
        The copies: the top-level suites, and each of ``SUITE_SUBDIRECTORIES``'s.
    """
    d = target or TEST_IR_DIR
    copies: list[Path] = []
    for f in get_test_ir_files(source, SUITE_SUBDIRECTORIES):
        to = d / f.relative_to(source)
        if to.exists() and to.samefile(f):
            copies.append(to)
            continue
        to.parent.mkdir(parents=True, exist_ok=True)
        copies.append(Path(shutil.copy(f, to)))
    return copies


def suite_name(ir_file: Path, ir_dir: Path | None = None) -> str:
    """A suite's name: its path under the IR directory, without `.json`."""
    d = ir_dir or TEST_IR_DIR
    try:
        return ir_file.relative_to(d).with_suffix("").as_posix()
    except ValueError:
        return ir_file.stem


def _freeze_platform() -> list:
    """The Frozen suite's per-type freeze capability (#539): an encode +
    frozen decode through the real beast2 path, so the fixtures exercise the
    same construction a frozen task input takes. The returned hold passes the
    branded C value straight through the platform bridge."""
    from east.runtime._compiler_eastc import freeze_value

    from east.runtime.platform import PlatformFunction
    from east.types.types import (
        ArrayType,
        DictType,
        FloatType,
        FunctionType,
        IntegerType,
        MatrixType,
        RefType,
        SetType,
        StringType,
        StructType,
        VectorType,
    )

    row = StructType([("id", IntegerType), ("xs", ArrayType(FloatType))])
    fixtures = {
        "freezeArray": ArrayType(IntegerType),
        "freezeSet": SetType(StringType),
        "freezeDict": DictType(StringType, row),
        "freezeRef": RefType(IntegerType),
        "freezeVector": VectorType(FloatType),
        "freezeMatrix": MatrixType(IntegerType),
        "freezeFunction": FunctionType([], IntegerType),
    }

    def impl_for(east_type):
        def freeze(x):
            return freeze_value(east_type, x)
        return freeze

    return [
        PlatformFunction(name=name, inputs=[t], output=t, type="sync", fn=impl_for(t))
        for name, t in fixtures.items()
    ]


X86_64_SUFFIX = " (x86-64)"
"""A test named with this suffix pins an answer only x86-64 gives — a native
library's own floating point, such as the bytes of an XGBoost fit — so this
harness, east-c's and east-node's skip it on another architecture, reported
as `[-]`, outside the passed and failed counts."""


def _is_x86_64() -> bool:
    import platform

    return platform.machine().lower() in ("x86_64", "amd64")


def run_one(ir_file: Path, out: io.StringIO | None = None, extra_platform: list | None = None) -> tuple[int, int]:
    """Run a single IR file. Returns (passed, failed). Writes east-c style output to `out`."""
    from east.runtime.compiler import compile_from_json
    from east.runtime.platform import PlatformFunction
    from east.types.types import AsyncFunctionType, NullType, StringType

    data = ir_file.read_bytes()
    is_async = b'"AsyncFunction"' in data[:100]

    passed = 0
    failed = 0
    skipped = 0
    # What the first testFail of the test under way said. A test in which
    # testFail was called has failed, whatever caught the error it raised:
    # assert.throws raises it where its own `catch` waits for an error, so on
    # this harness it never failed.
    failure = None
    depth = 0
    x86_64 = _is_x86_64()

    def describe(name, test_fn):
        nonlocal depth
        t0 = time.perf_counter()
        depth += 1
        if out and depth == 1:
            out.write(f"[>] {name}\n")
        try:
            if callable(test_fn):
                test_fn()
        except Exception:
            pass
        finally:
            depth -= 1
            if out and depth == 0:
                dur = (time.perf_counter() - t0) * 1000
                mark = "[+]" if failed == 0 else "[x]"
                out.write(f"{mark} {name} ({dur:.6f}ms)\n")

    def test_impl(name, test_fn):
        nonlocal passed, failed, skipped, failure
        if name.endswith(X86_64_SUFFIX) and not x86_64:
            skipped += 1
            if out:
                import platform

                out.write(f"{'  ' * depth}[-] {name} (an x86-64 answer; skipped on {platform.machine()})\n")
            return
        t0 = time.perf_counter()
        ok = True
        err = None
        failure = None
        try:
            if callable(test_fn):
                test_fn()
        except Exception as e:
            ok = False
            err = e
        if ok and failure is not None:
            ok = False
            err = failure
        dur = (time.perf_counter() - t0) * 1000
        if out:
            indent = "  " * depth
            mark = "[+]" if ok else "[x]"
            out.write(f"{indent}{mark} {name} ({dur:.6f}ms)\n")
            # Print why it failed (the East testFail message or the raised
            # exception), matching east-c's harness — otherwise the log only
            # says which test failed, not why.
            if not ok and err is not None:
                out.write(f"{indent}    {err}\n")
        if ok:
            passed += 1
        else:
            failed += 1

    def test_pass():
        pass

    def test_fail(msg):
        nonlocal failure
        if failure is None:
            failure = msg
        raise AssertionError(msg)

    # Declared types mirror the TS declarations (libs/east/test/platforms.spec.ts):
    # `test` / `describe` take an ASYNC function body. The compile-time
    # signature check (east_compile_checked) rejects a drifted mirror.
    platform = [
        PlatformFunction(name="describe", inputs=[StringType, AsyncFunctionType([], NullType)], output=NullType, type="sync", fn=describe),
        PlatformFunction(name="test", inputs=[StringType, AsyncFunctionType([], NullType)], output=NullType, type="sync", fn=test_impl),
        PlatformFunction(name="testPass", inputs=[], output=NullType, type="sync", fn=test_pass),
        PlatformFunction(name="testFail", inputs=[StringType], output=NullType, type="sync", fn=test_fail),
        *_freeze_platform(),
    ]

    # Filter out test harness functions from extra_platform — we provide our own
    # with counting/logging above
    test_names = {"describe", "test", "testPass", "testFail"}
    filtered_extra = [pf for pf in (extra_platform or []) if pf["name"] not in test_names]
    all_platform = platform + filtered_extra
    compiled = compile_from_json(data, all_platform, is_async=is_async)
    handle = compiled._eastc_handle
    from east.runtime._compiler_eastc import _eastc_call
    _eastc_call(handle._compiled, handle._input_types, handle._output_type, ())

    if out:
        out.write(f"[i] tests {passed + failed}\n")
        if skipped:
            out.write(f"[i] skipped {skipped}\n")

    return passed, failed


def _load_platform_module(module_name: str) -> list:
    """Import a platform module and return its platform list."""
    import importlib
    mod = importlib.import_module(module_name)
    return mod.platform


def _report_in_utf8() -> None:
    """Write this process's report in UTF-8, whatever the platform's default.

    A test name is any East string. On Windows a piped stdout takes the ANSI
    code page (cp1252 on the CI runners), which cannot encode most of them — a
    Bengali digit in a JsonStrict name crashed the whole file (#777). The
    report is UTF-8 everywhere, as east-c's is, and `run_one_in_subprocess`
    reads it back so. Each stream keeps its error handler.
    """
    for stream in (sys.stdout, sys.stderr):
        if isinstance(stream, io.TextIOWrapper):
            stream.reconfigure(encoding="utf-8", errors=stream.errors)


def run_one_in_subprocess(ir_file: Path, ir_dir: Path, platform_modules: list[str], timeout: float):
    """Run one IR file in a fresh interpreter — this script's single-file mode.

    Returns the `subprocess.CompletedProcess`: exit status 1 when a test
    failed, and the report decoded as the UTF-8 `_report_in_utf8` writes. A
    byte that is not UTF-8 (a native library's own message) shows as an
    escape rather than crashing the reader.
    """
    import subprocess

    cmd = [sys.executable, __file__, str(ir_file), '--ir-dir', str(ir_dir)]
    for mod_name in platform_modules:
        cmd += ['-p', mod_name]
    return subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8",
                          errors="backslashreplace", timeout=timeout, check=False)


def main():
    _report_in_utf8()

    import argparse

    # Auto-detect EAST_QUIET env var
    env_quiet = os.environ.get("EAST_QUIET") == "1"

    parser = argparse.ArgumentParser(description="East compliance test runner")
    parser.add_argument("file", nargs="?", help="Single IR file or stem name")
    parser.add_argument("-q", "--quiet", action="store_true", help="Summary only")
    parser.add_argument("--ir-dir", type=Path, default=TEST_IR_DIR,
                        help="IR directory (default: EAST_TEST_IR_DIR)")
    parser.add_argument("-p", "--platform", action="append", default=[], help="Platform module(s) to import")
    parser.add_argument("--stage", type=Path, help="Copy this exported IR directory's suites to --ir-dir, and exit")
    args = parser.parse_args()

    quiet = args.quiet or env_quiet
    ir_dir = args.ir_dir
    platform_modules = args.platform

    if ir_dir is None and not (args.file and Path(args.file).exists()):
        print("Error: EAST_TEST_IR_DIR is unset: pass --ir-dir, "
              "or run it through make (make -C libs/east-py test-east-py)")
        sys.exit(1)

    if args.stage is not None:
        copies = stage(args.stage, ir_dir)
        if not copies:
            print(f"Error: No test IR files in {args.stage}")
            sys.exit(1)
        print(f"Staged {len(copies)} suites from {args.stage} in {ir_dir}")
        sys.exit(0)

    # Single file mode
    if args.file:
        f = Path(args.file)
        if not f.exists():
            f = ir_dir / f"{args.file}.json"
        extra = []
        for mod_name in platform_modules:
            extra.extend(_load_platform_module(mod_name))
        buf = io.StringIO()
        p, fl = run_one(f, out=buf, extra_platform=extra)
        sys.stdout.write(buf.getvalue())
        print(f"\nResults: {p}/{p + fl} passed")
        sys.exit(1 if fl > 0 else 0)

    # The default directory is the core export, which holds the query suites;
    # another is whatever export it names (east-py-std's, a test's), which may not.
    files = get_test_ir_files(ir_dir, SUITE_SUBDIRECTORIES, required=REQUIRED and ir_dir == TEST_IR_DIR)
    if not files:
        print(f"Error: No test IR files in {ir_dir}")
        sys.exit(1)

    # Run each IR file in its own isolated subprocess by re-invoking this script.
    # ProcessPoolExecutor reuses workers, causing ML libraries (PyTorch, sklearn,
    # XGBoost) loaded by early tasks to corrupt state for later ones. A fresh process
    # per file avoids this entirely.
    import re

    total_pass = total_fail = total_crash = 0

    t_start = time.perf_counter()
    for f in files:
        name = suite_name(f, ir_dir)
        result = run_one_in_subprocess(f, ir_dir, platform_modules, timeout=300)
        out = result.stdout + result.stderr
        m = re.search(r'Results:\s*(\d+)/(\d+)', out)
        if m:
            p, total = int(m.group(1)), int(m.group(2))
            fl = total - p
            total_pass += p
            total_fail += fl
            if fl == 0:
                print(f"  [+] {name} ({p}/{total})", flush=True)
            else:
                print(f"  [x] {name} ({p}/{total}, {fl} failed)", flush=True)
                if not quiet:
                    sys.stdout.write(out)
        elif result.returncode != 0:
            total_crash += 1
            stderr_first = out.strip().splitlines()[-1] if out.strip() else f"exit {result.returncode}"
            print(f"  [!] {name} ({stderr_first})", flush=True)

    wall = (time.perf_counter() - t_start) * 1000

    print()
    print("=" * 41)
    print(f"  Total: {total_pass} passed, {total_fail} failed, {total_crash} crashed")
    print(f"  Wall:  {wall:.0f}ms")
    print("=" * 41)
    sys.exit(1 if (total_fail + total_crash) > 0 else 0)


# ─── Pytest integration ──────────────────────────────────────────────────

def pytest_generate_tests(metafunc):
    if "test_file" in metafunc.fixturenames:
        files = get_test_ir_files(subdirectories=SUITE_SUBDIRECTORIES)
        metafunc.parametrize("test_file", files, ids=[suite_name(f) for f in files])


def test_compliance(test_file):
    p, f = run_one(test_file)
    assert f == 0, f"{f} test(s) failed in {test_file.stem}"
    assert p > 0, f"No tests executed in {test_file.stem}"


if __name__ == "__main__":
    main()
