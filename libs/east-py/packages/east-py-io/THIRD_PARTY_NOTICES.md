# Third-Party Notices

east-py-io carries code from the following open source project in its own
package. Its licence applies to that code alone; the rest of east-py-io is under
`LICENSE.md`.

---

## access-parser

**Source:** https://github.com/ClarotyICS/access_parser, release 0.0.6 on PyPI
**License:** Apache License 2.0
**Used in:** `east_py_io/third_party/access_parser/`

The Microsoft Access reader under the Access functions (`east_py_io/sql/access.py`).
Its releases after 0.0.4 are source distributions only, which a rack, installing
wheels alone, refuses (#1661), so the release's code is carried in east-py-io's
wheel. The licence is `east_py_io/third_party/access_parser/LICENSE`; the files,
their hashes, the one change (a relative import in `__init__.py`) and how to
update the copy are in `east_py_io/third_party/access_parser/README.md`.
