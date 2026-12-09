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
| `lightgbm-4.6.0.tar.gz` | [microsoft/LightGBM 4.6.0](https://files.pythonhosted.org/packages/68/0b/a2e9f5c5da7ef047cc60cef37f86185088845e8433e54d2e7ed439cce8a3/lightgbm-4.6.0.tar.gz) (the PyPI release sdist, with its bundled `fast_double_parser`, `fmt` and `eigen` headers) | `cb1c59720eb569389c0ba74d14f52351b573af489f230032a1c9f314f8bab7fe` | MIT (`LICENSE`) | As a static library, CPU only, with `-DEAST_C_DATASCIENCE=ON` |
| `LBFGSpp-0.4.0.tar.gz` | [yixuan/LBFGSpp v0.4.0](https://github.com/yixuan/LBFGSpp/archive/refs/tags/v0.4.0.tar.gz) | `39c4aaebd8b94ccdc98191d51913a31cddd618cc0869d99f07a4b6da83ca6254` | MIT (`LICENSE.md`) | Header-only (L-BFGS / L-BFGS-B on Eigen3), with `-DEAST_C_DATASCIENCE=ON` |
| `nomad-4.5.1.tar.gz` | [bbopt/nomad v.4.5.1](https://github.com/bbopt/nomad/archive/refs/tags/v.4.5.1.tar.gz) (the upstream release tarball, including `ext/sgtelib` and pre-generated `Attribute/*.hpp`) | `ce5db6f0db0a410fd80ed251557272472a49efd911274d8a52959f24ed95368c` | LGPL-3.0 (`LICENSE`) | As a separate shared library (`libnomad.so`), dynamically linked for LGPL-3.0 compliance, with `-DEAST_C_DATASCIENCE=ON` |

The XGBoost, LightGBM, and NOMAD versions match what `libs/east-py/uv.lock` pins for
east-py-datascience, so both runners run the same native versions and share
compatible model blobs; bump them together (`make -C libs/east-c
sync-datascience-deps`).

OR-Tools is not checked in: it is linked from a prebuilt install
(`scripts/fetch-ortools.sh` fetches the pinned release archive, verifying its
SHA-256), as east-c-std links the system libcurl.
