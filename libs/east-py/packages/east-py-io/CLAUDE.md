# east-py-io

I/O platform functions for East on Python — mirror of
`@elaraai/east-node-io`. SQL/NoSQL databases, S3 storage, file
transfer, file formats, compression.

Pure Python today (no native code) — the placeholder `CMakeLists.txt`
exists only so scikit-build-core has something to consume.

## Optional dependencies

Every module that wraps a third-party native library follows the
two-layer `find_spec` + lazy-import guard pattern in
[`../../../../docs/conventions/PYTHON_OPTIONAL_DEPS.md`](../../../../docs/conventions/PYTHON_OPTIONAL_DEPS.md).
**Read that before adding a new module.**

A dependency an environment needs that has no wheel keeps every task of
that environment off a rack, which installs wheels alone. Every extra's
dependencies have a wheel (`tests/test_access_parser_copy.py` checks the
lock). access-parser, whose releases after 0.0.4 have none, is carried in
`east_py_io/third_party/access_parser/`, as its release has it: its
`README.md` says what was changed and how to update it, and header lint,
ruff and mypy leave it alone. Never edit it in place.

## See also

- [`../east-py/CLAUDE.md`](../east-py/CLAUDE.md) — core Python runtime.
- [`../east-py-datascience/CLAUDE.md`](../east-py-datascience/CLAUDE.md)
  — sibling package using the same optional-deps pattern; reference for
  module structure.
- [`../../CLAUDE.md`](../../CLAUDE.md) — lib-level overview.
