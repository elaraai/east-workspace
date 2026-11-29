# access-parser 0.0.6

The Microsoft Access reader under east-py-io's Access functions
(`east_py_io/sql/access.py`): the code of
[access-parser](https://github.com/ClarotyICS/access_parser) 0.0.6, as its
release on PyPI holds it, carried in east-py-io's own wheel.

## Why it is carried here

The Access functions call `AccessParser.get_table`, which access-parser has from
0.0.6 alone: with 0.0.4 or 0.0.5 every Access query fails. On PyPI, 0.0.4 is access-parser's last release with a wheel: 0.0.5 and 0.0.6
are source distributions only. An environment that depends on a source-only
release is refused for a rack, which installs wheels alone and builds nothing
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
hashes.

## Licence

Apache License 2.0, in `LICENSE` beside this file, copyright its authors. It
applies to this directory alone; the rest of east-py-io is under its own
licence (`../../../LICENSE.md`). The release has no `NOTICE` file.

## Updating it

1. Download the release's source distribution from PyPI and check its SHA-256
   against the one PyPI lists.
2. Replace `access_parser.py`, `parsing_primitives.py`, `utils.py` and
   `LICENSE` with the release's, and keep `__init__.py`'s import relative.
3. Write the new version, hashes and changes here and in
   `tests/test_access_parser_copy.py`, and the dependencies the release
   declares in the `access`, `sql` and `all` extras of `pyproject.toml`, each
   at a version with a wheel.
4. Run the Access tests: `make -C libs/east-py test-east-py-io`.
