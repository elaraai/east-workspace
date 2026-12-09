# Third-party sources for east-c-datascience

The upstream release archives east-c-datascience builds from, checked in so
that no build downloads anything (`scripts/check-native-sources.mjs` at the
workspace root refuses a CMake file that does). The rules are
[`packages/east-c/third_party/README.md`](../../east-c/third_party/README.md)'s:
each archive is the upstream release's own, named with its version, pinned by
its SHA-256 in the `CMakeLists.txt` that builds it.

| Archive | Upstream | SHA-256 | License | Built |
|---|---|---|---|---|
| `xgboost-src-3.4.1.tar.gz` | [dmlc/xgboost 3.4.1](https://github.com/dmlc/xgboost/releases/download/v3.4.1/xgboost-src-3.4.1.tar.gz) (the release's source archive, with its `dmlc-core` and `gputreeshap` submodules) | `34a5cb99a67bb98b44f204767eeeae642b65a86b2ecfca60082e4d74fd4d169a` | Apache-2.0 (`LICENSE`) | As a static library, CPU only, with `-DEAST_C_DATASCIENCE=ON` |

The version is the one `libs/east-py/uv.lock` pins for east-py-datascience,
so a model blob written by either runner is read by the other at the same
library version; bump both together.

OR-Tools is not checked in: it is linked from a prebuilt install
(`scripts/fetch-ortools.sh` fetches the pinned release archive, verifying its
SHA-256), as east-c-std links the system libcurl.
