#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The Access reader east-py-io carries: access-parser 0.0.6 (#1661).

The Access compliance suite (east-node-io's, replayed by ``make
test-east-py-io``) pins what the Access functions return; these tests pin the
copy itself: that it is the release's code, recorded in its README, that the
Access functions import it and no ``access_parser`` installed beside it, that
it has what the functions call of it, and that what the package's extras
install reaches a rack, which installs wheels alone.
"""

import hashlib
import tomllib
from pathlib import Path

from east import none, struct

from east_py_io.sql import access
from east_py_io.sql.access import access_close, access_open
from east_py_io.sql.types import AccessConfigType
from east_py_io.third_party import access_parser as carried
from east_py_io.third_party.access_parser import AccessParser

COPY = Path(carried.__file__).parent
LIB = Path(__file__).resolve().parents[3]
# The Access tests' database, which east-node-io's suite writes and keeps
ACTORS = LIB.parent / "east-node" / "packages" / "east-node-io" / "test" / "sql" / "fixtures" / "actors.mdb"

# SHA-256 of each file of access_parser-0.0.6.tar.gz the copy holds unchanged,
# as its README.md records them
RELEASE = {
    "access_parser.py": "63b01f673155b6612e9883b097f8221fded5cadf1e54b043e645df084c0f94c4",
    "parsing_primitives.py": "2a8dc9518aab39977c65e9415999efa6a45a9098bf147df15869c9503f95313f",
    "utils.py": "33d259fd0d50dbe7c9ed3185e6dc2d72e4995f8f4039fe7736063895e476f12f",
    "LICENSE": "c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4",
}


def test_the_unchanged_files_are_the_releases() -> None:
    for name, digest in RELEASE.items():
        # A checkout may write its own line endings: the release's are LF
        data = (COPY / name).read_bytes().replace(b"\r\n", b"\n")
        assert hashlib.sha256(data).hexdigest() == digest, f"{name} is not access-parser 0.0.6's"


def test_the_readme_records_each_hash() -> None:
    readme = (COPY / "README.md").read_text(encoding="utf-8")
    for name, digest in RELEASE.items():
        assert f"| `{name}` | `{digest}` | no |" in readme


def test_the_copy_imports_itself() -> None:
    # The release's __init__ imports access_parser.access_parser, which would
    # be an installed release, or nothing
    assert AccessParser.__module__ == "east_py_io.third_party.access_parser.access_parser"


async def test_the_access_functions_open_with_the_copy() -> None:
    handle = await access_open(struct({"path": str(ACTORS), "password": none}, AccessConfigType))
    try:
        assert type(access._access_connections[handle]) is AccessParser
    finally:
        await access_close(handle)


def test_it_reads_a_table_as_the_access_functions_do() -> None:
    # get_table is what 0.0.4 and 0.0.5 lack, and a null is read as None
    reader = AccessParser(str(ACTORS))
    assert [name for name in reader.catalog if name != "MSysObjects"] == ["actor"]
    table = reader.get_table("actor")
    assert [column.col_name_str for column in table.columns.values()] == ["actor_id", "first_name", "last_name"]
    parsed = table.parse()
    assert parsed["actor_id"] == list(range(1, 11))
    assert parsed["first_name"][7] == "Harper"
    assert parsed["last_name"][7] == "Quiñones"
    assert parsed["last_name"][9] is None


def test_every_extra_installs_wheels_alone() -> None:
    # A rack installs an environment from wheels alone and builds nothing
    # (e3's `--no-build`): a distribution with no wheel keeps every task of
    # the environment local (environment:no-wheel:<distribution>)
    lock = tomllib.loads((LIB / "uv.lock").read_text(encoding="utf-8"))
    packages = {package["name"]: package for package in lock["package"]}
    extras = packages["elaraai-east-py-io"]["optional-dependencies"]
    for extra, requires in extras.items():
        # The package's own tests' and tools', which no task installs
        if extra == "dev":
            continue
        seen: set[str] = set()
        todo = [dependency["name"] for dependency in requires]
        while todo:
            name = todo.pop()
            if name in seen:
                continue
            seen.add(name)
            todo.extend(dependency["name"] for dependency in packages[name].get("dependencies", []))
        unbuilt = sorted(name for name in seen
                         if "registry" in packages[name]["source"] and not packages[name].get("wheels"))
        assert unbuilt == [], f"east-py-io[{extra}] installs {unbuilt}, which have no wheel"
