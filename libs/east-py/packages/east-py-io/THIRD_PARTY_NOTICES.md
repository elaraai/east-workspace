# Third-Party Notices

east-py-io carries code from the following open source project in its own
package. Its licence applies to that code alone; the rest of east-py-io is under
`LICENSE.md`. Both licences, and this file, are the distribution's licence files:
in an installed wheel they are under `elaraai_east_py_io-<version>.dist-info/licenses/`.

---

## access-parser

**Source:** https://github.com/ClarotyICS/access_parser, release 0.0.6 on PyPI
(`access_parser-0.0.6.tar.gz`)
**License:** Apache License 2.0
**Copyright:** the access-parser authors; the release's metadata names its author as Uri Katz
**Used in:** `east_py_io/third_party/access_parser/`

The Microsoft Access reader under the Access functions (`east_py_io/sql/access.py`).
Its releases after 0.0.4 are source distributions only, which a rack, installing
wheels alone, refuses (#1661), so the release's code is carried in east-py-io's
wheel.

### License

The release's `LICENSE`, the Apache License 2.0, is kept beside the code as
`east_py_io/third_party/access_parser/LICENSE`, and is one of the distribution's
licence files. The release has no `NOTICE` file.

### Files Included

- `access_parser.py`, `parsing_primitives.py`, `utils.py`, `LICENSE`: the release's, unchanged
- `__init__.py` (modified)

### Modifications

- `__init__.py` imports `AccessParser` relatively (`from .access_parser import
  AccessParser`) where the release imports `access_parser.access_parser`, so the
  copy never imports an `access_parser` installed beside it. The file says so in
  its first lines.

The files' hashes, and how to update or remove the copy, are in
`east_py_io/third_party/access_parser/README.md`.
