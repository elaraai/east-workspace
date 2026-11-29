#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""What east-py-io and each of its extras install reaches a rack (#1661).

A rack installs an environment from wheels alone and builds nothing (e3-core's
``uv sync … --python-platform <platform> --no-build``): one distribution with
no wheel for the rack's platform keeps every task of the environment local
(``environment:no-wheel:<distribution>``).

From the workspace lock, which the packages' tests and the tier pins are of,
this walks what ``elaraai-east-py-io[<extra>]`` installs on each platform and
Python a rack runs east-py on: the package's own dependencies and the extra's,
each distribution at the version the lock resolves for that environment (a
name the lock holds at two versions is told apart by its markers), and the
extras each dependency asks for. A workspace package is not looked at itself
(an environment builds a project's own packages to wheels, which e3 checks are
pure), but what it depends on is. Every other distribution must have a wheel
whose tags that platform and Python install. Then e3's own sync runs, as a
dry run, for each extra and platform, on the Python the tests run on: offline,
from the lock alone.

Not covered: macOS racks; a Python other than 3.12 and 3.13 (the tier images'
and the published wheels'); whether the workspace's own packages are published
with a wheel for the platform (elaraai-east-py 1.0.118 has none for aarch64
Linux); what a project's own relock picks within the extras' specifiers; and the
``dev`` extra, which no task installs.
"""

import os
import shutil
import subprocess
import sys
import tomllib
from pathlib import Path
from typing import Any

import pytest
from packaging.markers import Marker
from packaging.tags import Tag, compatible_tags, cpython_tags
from packaging.utils import canonicalize_name, parse_wheel_filename

LIB = Path(__file__).resolve().parents[3]
PACKAGE = "elaraai-east-py-io"

# A rack's platforms, as e3 names them (`--python-platform`), and its Pythons
PLATFORMS = {"x86_64-manylinux_2_28": "x86_64", "aarch64-manylinux_2_28": "aarch64"}
PYTHONS = [(3, 12), (3, 13)]


def platform_tags(arch: str) -> list[str]:
    """The platform tags a glibc 2.28 Linux of `arch` installs, newest first."""
    tags = [f"manylinux_2_{minor}_{arch}" for minor in range(28, 4, -1)] + [f"manylinux2014_{arch}"]
    if arch == "x86_64":
        tags += ["manylinux2010_x86_64", "manylinux1_x86_64"]
    return tags


def supported(python: tuple[int, int], arch: str) -> set[Tag]:
    """Every wheel tag CPython `python` installs on a glibc 2.28 Linux of `arch`."""
    platforms = platform_tags(arch)
    return set(cpython_tags(python, platforms=platforms)) | set(compatible_tags(python, platforms=platforms))


def environment(python: tuple[int, int], arch: str) -> dict[str, str]:
    """The marker environment of CPython `python` on Linux of `arch`."""
    version = f"{python[0]}.{python[1]}"
    return {
        "implementation_name": "cpython", "implementation_version": f"{version}.0", "os_name": "posix",
        "platform_machine": arch, "platform_python_implementation": "CPython", "platform_release": "",
        "platform_system": "Linux", "platform_version": "", "python_full_version": f"{version}.0",
        "python_version": version, "sys_platform": "linux", "extra": "",
    }


def unbuilt(lock: dict[str, Any], extra: str, python: tuple[int, int], arch: str) -> list[str]:
    """The distributions ``elaraai-east-py-io[extra]`` installs on CPython
    `python` on Linux of `arch`, by the lock, that have no wheel it installs."""
    versions: dict[str, list[dict[str, Any]]] = {}
    for package in lock["package"]:
        versions.setdefault(canonicalize_name(package["name"]), []).append(package)
    env = environment(python, arch)
    tags = supported(python, arch)

    def applies(edge: dict[str, Any]) -> bool:
        return "marker" not in edge or Marker(edge["marker"]).evaluate(env)

    def resolve(edge: dict[str, Any]) -> dict[str, Any]:
        # The lock names an edge's version only when it holds the name at more
        # than one; the edge's marker then says which this environment takes
        candidates = versions[canonicalize_name(edge["name"])]
        if "version" in edge:
            candidates = [package for package in candidates if package["version"] == edge["version"]]
        assert len(candidates) == 1, f"the lock holds {edge['name']} at {[p['version'] for p in candidates]}"
        return candidates[0]

    root = resolve({"name": PACKAGE})
    todo = [*root.get("dependencies", []), *root["optional-dependencies"][extra]]
    seen: set[tuple[str, str, str]] = set()
    missing: list[str] = []
    while todo:
        edge = todo.pop()
        if not applies(edge):
            continue
        package = resolve(edge)
        for wanted in [None, *edge.get("extra", [])]:
            key = (package["name"], package["version"], wanted or "")
            if key in seen:
                continue
            seen.add(key)
            if wanted is None:
                todo.extend(package.get("dependencies", []))
            else:
                todo.extend(package["optional-dependencies"][wanted])
        source = package["source"]
        if "editable" in source or "virtual" in source:
            # A workspace package: built to a wheel by the environment's build
            continue
        wheels = [parse_wheel_filename(wheel["url"].rsplit("/", 1)[-1])[3] for wheel in package.get("wheels", [])]
        if not any(tags & wheel for wheel in wheels):
            missing.append(f"{package['name']}=={package['version']}")
    return sorted(set(missing))


LOCK = tomllib.loads((LIB / "uv.lock").read_text(encoding="utf-8"))
EXTRAS = sorted(extra for extra in next(p for p in LOCK["package"] if p["name"] == PACKAGE)["optional-dependencies"] if extra != "dev")


@pytest.mark.parametrize("platform", sorted(PLATFORMS))
@pytest.mark.parametrize("python", PYTHONS, ids=lambda python: f"cp{python[0]}{python[1]}")
@pytest.mark.parametrize("extra", EXTRAS)
def test_each_extra_installs_from_wheels_on_a_rack(extra: str, python: tuple[int, int], platform: str) -> None:
    assert unbuilt(LOCK, extra, python, PLATFORMS[platform]) == [], \
        f"{PACKAGE}[{extra}] on {platform}, CPython {python[0]}.{python[1]}, installs these with no wheel"


def test_the_walk_finds_what_has_no_wheel() -> None:
    # A lock of its own: what #1661 was (a dependency held as an sdist alone),
    # one reached through a dependency's extra, a wheel of another platform,
    # and a name held at two versions, told apart by their markers
    registry = {"registry": "https://pypi.org/simple"}

    def wheel(name: str) -> dict[str, str]:
        return {"url": f"https://example.invalid/{name}"}

    lock = {"package": [
        {"name": PACKAGE, "version": "1.0", "source": {"editable": "."}, "dependencies": [{"name": "base"}],
         "optional-dependencies": {"access": [{"name": "parser"}, {"name": "lib", "extra": ["fast"]}]}},
        {"name": "base", "version": "1.0", "source": registry, "wheels": [wheel("base-1.0-py3-none-any.whl")],
         "dependencies": [{"name": "twice", "version": "1.0", "marker": "platform_machine == 'x86_64'"},
                          {"name": "twice", "version": "2.0", "marker": "platform_machine != 'x86_64'"}]},
        {"name": "twice", "version": "1.0", "source": registry, "wheels": [wheel("twice-1.0-py3-none-any.whl")]},
        {"name": "twice", "version": "2.0", "source": registry, "sdist": wheel("twice-2.0.tar.gz")},
        {"name": "parser", "version": "0.0.6", "source": registry, "sdist": wheel("parser-0.0.6.tar.gz")},
        {"name": "lib", "version": "1.0", "source": registry, "wheels": [wheel("lib-1.0-py3-none-any.whl")],
         "optional-dependencies": {"fast": [{"name": "native"}]}},
        {"name": "native", "version": "1.0", "source": registry,
         "wheels": [wheel("native-1.0-cp312-cp312-manylinux_2_17_x86_64.manylinux2014_x86_64.whl")]},
    ]}
    assert unbuilt(lock, "access", (3, 12), "x86_64") == ["parser==0.0.6"]
    assert unbuilt(lock, "access", (3, 13), "x86_64") == ["native==1.0", "parser==0.0.6"]
    assert unbuilt(lock, "access", (3, 12), "aarch64") == ["native==1.0", "parser==0.0.6", "twice==2.0"]


@pytest.mark.parametrize("platform", sorted(PLATFORMS))
@pytest.mark.parametrize("extra", EXTRAS)
def test_each_extra_syncs_for_a_rack(extra: str, platform: str, tmp_path: Path) -> None:
    # e3-core's sync of a workspace member for another platform
    # (environment-build.ts: SYNC, syncedPackages, forPlatform), with the extra
    # the member asks for, as a dry run: uv refuses a distribution with no
    # wheel, as it does for a rack
    uv = os.environ.get("UV") or shutil.which("uv")
    if uv is None:
        pytest.fail("uv is not on PATH: run the tests with uv (make test-east-py-io)")
    done = subprocess.run(
        [uv, "sync", "--frozen", "--no-install-workspace", "--no-install-local", "--no-default-groups",
         "--package", PACKAGE, "--extra", extra, "--python", sys.executable,
         "--python-platform", platform, "--no-build", "--link-mode=copy", "--dry-run"],
        cwd=LIB, capture_output=True, text=True, check=False,
        # Into an environment of its own, which a dry run never makes
        env={**{name: value for name, value in os.environ.items() if name != "VIRTUAL_ENV"},
             "UV_PROJECT_ENVIRONMENT": str(tmp_path / "venv"), "UV_OFFLINE": "1", "UV_PYTHON_DOWNLOADS": "never"},
    )
    assert done.returncode == 0, done.stderr
