# access-parser 0.0.6

The Microsoft Access reader under east-py-io's Access functions
(`east_py_io/sql/access.py`): the code of
[access-parser](https://github.com/ClarotyICS/access_parser) 0.0.6, as its
release on PyPI holds it, carried in east-py-io's own wheel.

## Why it is carried here

The Access functions call `AccessParser.get_table`, which access-parser has
from 0.0.6 alone: with 0.0.4 or 0.0.5 every Access query fails. On PyPI, 0.0.4
is access-parser's last release with a wheel: 0.0.5 and 0.0.6 are source
distributions only. An environment that depends on a source-only release is
refused for a rack, which installs wheels alone and builds nothing
(`environment:no-wheel:access-parser`, #1661). Carried here, the reader comes
with east-py-io's wheel, and the `access` extra installs only what it imports,
`construct` and `tabulate`, which have wheels.

## What is here

From `access_parser-0.0.6.tar.gz`
(SHA-256 `4fe1eb197cd49fa0b8ac02320d8dd98e07795f6fc01a59061434f50c064b4c69`),
uploaded to PyPI on 23 January 2025:

| File | SHA-256 of the release's file | Changed |
|---|---|---|
| `access_parser.py` | `63b01f673155b6612e9883b097f8221fded5cadf1e54b043e645df084c0f94c4` | no |
| `parsing_primitives.py` | `2a8dc9518aab39977c65e9415999efa6a45a9098bf147df15869c9503f95313f` | no |
| `utils.py` | `33d259fd0d50dbe7c9ed3185e6dc2d72e4995f8f4039fe7736063895e476f12f` | no |
| `LICENSE` | `c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4` | no |
| `__init__.py` | `4016e1fc6eb16df38740a1ab5f14ba624d28c42d7608f3303d12e58feac4262f` | yes |

`__init__.py` imports `AccessParser` relatively (`from .access_parser import
AccessParser`) where the release imports it as `access_parser.access_parser`,
so this copy never imports an `access_parser` installed beside it; it says so
in its first lines. Nothing else is changed.
`tests/test_access_parser_copy.py` checks the unchanged files against these
hashes. The repository's `.gitattributes` checks this directory out byte for
byte (`-text`), on Windows too.

## Licence

Apache License 2.0, in `LICENSE` beside this file, copyright the access-parser
authors (the release's metadata names its author as Uri Katz). It applies to
this directory alone; the rest of east-py-io is under its own licence,
`LICENSE.md`. Both, and `THIRD_PARTY_NOTICES.md`, which names this copy, are
the distribution's licence files: at the package's root in the repository and
the sdist, and under `elaraai_east_py_io-<version>.dist-info/licenses/` in an
installed wheel. The release has no `NOTICE` file.

What carries the copy, which updating or removing it touches:

- `pyproject.toml`: the `access`, `sql` and `all` extras (what the copy
  imports); `license` and `license-files`; the `package-data` entry that ships
  `LICENSE` and this file; the mypy override; ruff's `extend-exclude`;
- `../../../../../scripts/check_headers.py`: `CARRIED`, which header lint skips;
- `../../../../../../../.gitattributes`: the `-text` rule for this directory;
- `THIRD_PARTY_NOTICES.md`, `CLAUDE.md` and `SKILL.md` at the package's root,
  `east_py_io/sql/access.py`'s module docstring, and
  `tests/test_access_parser_copy.py`, which name the version or the copy;
- the workspace lock, `libs/east-py/uv.lock`, and the tier pins exported from
  it, `libs/e3/packages/e3-core/tier/east-py-constraints.txt`.

## Updating it

1. Download the release's source distribution from PyPI, into a directory of
   its own, and check its SHA-256 against the one PyPI lists. Run nothing in
   it.
2. Replace `access_parser.py`, `parsing_primitives.py`, `utils.py` and
   `LICENSE` with the release's, and keep `__init__.py`'s import relative.
3. Write the new version, hashes and changes here, in `RELEASE` and the
   docstring of `tests/test_access_parser_copy.py`, and in each place above
   that names the version.
4. Give the `access`, `sql` and `all` extras the dependencies the release
   declares, each with a specifier the resolver can only satisfy with a wheel
   (`docs/conventions/PYTHON_OPTIONAL_DEPS.md` §3a).
5. Relock (`uv lock` in `libs/east-py`) and write the tier pins again:
   `python3 scripts/east-py-constraints.py libs/east-py libs/e3/packages/e3-core/tier --release <the workspace's version>`,
   from the repository's root. `make check-version` checks them against the
   lock.
6. Run the Access tests: `make -C libs/east-py test-east-py-io`.

## Removing it

Once access-parser publishes a release that has `AccessParser.get_table` and a
wheel (`py3-none-any`), depend on it again and remove the copy:

1. In the `access`, `sql` and `all` extras, put `access-parser` back in place
   of `construct` and `tabulate`, with a specifier that admits only releases
   with a wheel (`>=<that release>`, and an upper bound if later releases have
   none).
2. Import it in `east_py_io/sql/access.py` (`from access_parser import
   AccessParser`, its guard probing `access_parser`), and add `access_parser`
   to the mypy overrides' `ignore_missing_imports`.
3. Delete this directory and `east_py_io/third_party/` with it, and every
   entry listed above: the `package-data` entry, the mypy override, ruff's
   exclusion, `CARRIED` in the header check, the `.gitattributes` rule,
   `THIRD_PARTY_NOTICES.md` and its licence-file entry (and `license` back to
   `BSL-1.1`), `tests/test_access_parser_copy.py`'s copy tests, and the
   notes in `CLAUDE.md`, `SKILL.md` and `docs/conventions/PYTHON_OPTIONAL_DEPS.md`.
4. Relock, write the tier pins again, and run the Access tests, as above.
