# Python optional dependencies

**Applies to:** every Python package in this monorepo that consumes
heavy native libraries (numpy, scipy, pytorch, ortools, xgboost,
PyNomadBBO, pymongo, redis, …). Today that's
`libs/east-py/packages/east-py-datascience` and
`libs/east-py/packages/east-py-io`; expect the list to grow.

This pattern keeps the core package importable when an optional native
library isn't installed, without sprinkling `try/except ImportError`
throughout every implementation function.

---

## 1. Declare extras in `pyproject.toml`

Each module that depends on a third-party library declares an optional
extras group **named after the module**:

```toml
[project.optional-dependencies]
mads      = ["PyNomadBBO>=4.4.0"]
google-or = ["ortools>=9.9"]
xgboost   = ["xgboost>=2.0"]
optuna    = ["optuna>=3.5"]

# Convenience: install everything
all = [
    "PyNomadBBO>=4.4.0",
    "ortools>=9.9",
    "xgboost>=2.0",
    "optuna>=3.5",
]
```

Users install only what they need:

```bash
uv add east-py-datascience[xgboost,optuna]
```

---

## 2. Two-layer import guard

Each module that wraps an optional library uses **two layers**:

### Layer 1 — module-level `find_spec` check

Fast: avoids paying import cost at module load. Gate behind a single
`_check_*_support()` helper that raises a clear `NotImplementedError`:

```python
import importlib.util

_HAS_XGBOOST_SUPPORT = importlib.util.find_spec("xgboost") is not None


def _check_xgboost_support() -> None:
    """Raise if the xgboost extra isn't installed."""
    if not _HAS_XGBOOST_SUPPORT:
        raise NotImplementedError(
            "XGBoost support requires the 'xgboost' extra. "
            "Add east-py-datascience[xgboost] to your dependencies."
        )
```

**Check for a package-local helper before hand-writing that.**
`east-py-datascience` builds the same guard from one line —
`_check_xgboost_support = extra_guard("xgboost", "xgboost", "XGBoost")`
(`east_py_datascience._common.extra_guard`), which runs the `find_spec` probe
at import and returns the checker. `east-py-io` has no such helper, so it
spells the guard out as above. Follow the package you are editing.

### Layer 2 — bare lazy imports inside each impl function

Inside each implementation function, call the guard first, then **bare
import** the library (no `try/except ImportError` — the guard already
handled the missing-package case):

```python
def xgboost_fit(...):
    _check_xgboost_support()
    from xgboost import XGBRegressor
    # ... use it ...
```

Rules:

- Every impl function calls `_check_*_support()` first.
- No `try/except ImportError` inside functions — redundant with the
  guard.
- Never import the optional library at module top level. Module load
  must succeed without it.
- Core deps (`numpy`, `east-py` itself) may import at top level.

---

## 3. Mypy overrides

mypy can't resolve imports for libraries the developer hasn't
installed. Add an override in `pyproject.toml` for the external library:

```toml
[[tool.mypy.overrides]]
module = ["xgboost", "xgboost.*"]
ignore_missing_imports = true
```

A few libraries assemble their public names at import time (a lazy or star
re-export), so `ignore_missing_imports` leaves mypy seeing an empty module and
every attribute becomes an error. Those need `follow_imports = "skip"` instead
— see the list in `east-py-datascience/pyproject.toml`.

**Do not silence your own wrapper module.** An `ignore_errors = true` override
on `east_py_datascience.*` / `east_py_io.*` turns the type checker off for the
code you just wrote, which is exactly where the boundary bugs live. Type the
wrapper and let `make typecheck` cover it. Another project's release carried
in a package as it is — east-py-io's `east_py_io/third_party/access_parser/`
— is not your module: its `ignore_errors` override, like its ruff and
header-lint exclusions, covers that directory alone.

---

## 3a. A dependency needs a wheel

An environment is installed for a rack from wheels alone, with nothing built
(`--no-build`), for the platform the rack reports. Those are e3-core's
`hostEnvironmentPlatform` (`environment-target.ts`), uv's `--python-platform`
names, each for `x86_64` and `aarch64`: `<arch>-manylinux_2_28` on glibc 2.28
and later, `<arch>-manylinux_2_17` on glibc 2.17 to 2.27, and
`<arch>-apple-darwin`. One distribution with no wheel for that platform,
anywhere in what a package and its extra install, keeps every task of that
environment local (`environment:no-wheel:<distribution>`).

A floor does not decide what is installed: the resolver takes the newest
release the specifier admits. `access-parser>=0.0.4` had a floor with a wheel,
and locked 0.0.6, which has none (#1661). So the rule is on what can be
resolved:

- the release the lock resolves has a wheel for each rack platform, on the
  Pythons the packages support; and
- so has every release the specifier admits that a relock could pick: when
  newer releases dropped their wheels, give the specifier an upper bound
  below them (for access-parser, `<0.0.5`), and when a needed release has
  none, do not depend on it.

east-py-io's `tests/test_extras_wheels.py` checks the first against the
workspace lock, by each wheel's tags and by e3's own sync run dry, for the
platforms an east-py environment reaches today; its `PLATFORMS` says which it
leaves out, and why (aarch64 Linux has no east-py wheel; numpy and others are
locked at releases with none for glibc 2.17). No test
checks the second: read the files PyPI lists for each release the specifier
admits (`https://pypi.org/pypi/<name>/json`) when you write or widen one.

When the release a module needs has no wheel, carry its code in the package,
as east-py-io carries access-parser 0.0.6:

1. the release's files, unchanged, under `<package>/third_party/<project>/`,
   with the release's licence file beside them, and any file you change
   saying so in its first lines (Apache-2.0 §4(b) asks it);
2. a `README.md` there recording the release, its sdist's hash, each file's
   hash, what was changed, every place that names the copy, how to update it
   and when to remove it, and a test checking the hashes;
3. a `.gitattributes` rule (`-text`) so no checkout rewrites the files;
4. in `pyproject.toml`: the extra installs what the copy imports (each by the
   rule above); a `[tool.setuptools.package-data]` entry shipping the licence
   and README beside the code; `license` naming both licences and
   `license-files` listing the package's licence, `THIRD_PARTY_NOTICES.md` and
   the copy's licence, so the wheel's metadata is true; the copy excluded from
   ruff (`extend-exclude`) and mypy (`ignore_errors` for its modules alone);
5. the copy named in `scripts/check_headers.py`'s `CARRIED`, so no header of
   ours is added to it;
6. a `THIRD_PARTY_NOTICES.md` entry at the package's root: source, release,
   licence, copyright or author, files and modifications;
7. the lock and the tier pins written again (`uv lock`, then
   `scripts/east-py-constraints.py`; `make check-version` checks them).

---

## 4. Checklist when adding a new optional-dep module

1. Add the dep to `[project.optional-dependencies]` under a group named
   after the module. Add to `all` too. The release the lock resolves, and
   any a relock could pick within the specifier, has a wheel for each rack
   platform; bound it above where newer releases dropped their wheels
   (§3a).
2. Write `_HAS_<MODULE>_SUPPORT` and `_check_<module>_support()` at the
   top of the module.
3. In every impl function: call the guard, then bare-import inside
   the function body.
4. Add a `[[tool.mypy.overrides]]` block for the library
   (`ignore_missing_imports`; `follow_imports = "skip"` if its names are
   assembled at import time). Never `ignore_errors` your own module.
5. Update the parent package's CLAUDE.md `## Modules` table.
6. Run `make typecheck` and `make lint` from `libs/east-py`.
