#!/usr/bin/env bash
# Stages east-c-datascience for distribution: what the per-platform npm package
# (@elaraai/east-c-datascience-<target>) ships under lib/.
#
# Usage: scripts/stage-datascience.sh <build-dir> <stage-dir>
#   build-dir  a build configured with -DEAST_C_DATASCIENCE=ON
#   stage-dir  made afresh: lib/ holds libeast-c-datascience and libeast-c-nn
#              with their installed rpaths ($ORIGIN; $ORIGIN/../libtorch/lib),
#              and every library they load that is neither the system's nor
#              libtorch's — OR-Tools' and XGBoost's OpenMP runtime — copied
#              beside them under the name they load it by (its soname), so the
#              directory is complete on any machine the runner's glibc floor
#              admits. libtorch is fetched into <package>/libtorch at install
#              (npm/fetch-libtorch.mjs), not staged.
#
# scripts/check-glibc-floor.mjs over <stage-dir>/lib then holds every library
# to the floor.
set -euo pipefail

BUILD="${1:?usage: stage-datascience.sh <build-dir> <stage-dir>}"
STAGE="${2:?usage: stage-datascience.sh <build-dir> <stage-dir>}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ORTOOLS="${EAST_ORTOOLS_PREFIX:-$HERE/../build-deps/or-tools}"
LIBTORCH="${EAST_LIBTORCH_PREFIX:-$HERE/../build-deps/libtorch}"

rm -rf "$STAGE"
cmake --install "$BUILD" --component east-c-datascience --prefix "$STAGE" >/dev/null
LIB="$STAGE/lib"
test -f "$LIB/libeast-c-datascience.so" || { echo "stage-datascience: $BUILD has no east-c-datascience build" >&2; exit 1; }

# OR-Tools' install, then the compiler's runtime (libgomp, XGBoost's OpenMP).
STAGE_NAME=stage-datascience
STAGE_FROM=("$ORTOOLS/lib64" "$ORTOOLS/lib")
STAGE_ELSEWHERE="$LIBTORCH/lib"  # libtorch's, fetched at install
. "$HERE/stage-common.sh"

# Stage libeast-c-datascience.so's dependencies first (NEVER skip via torch_lib,
# because libtorch is optional at install time and libtorch 2.15 bundles its own
# libgomp.so.1 which XGBoost also needs when EAST_LIBTORCH=skip!). Then stage
# libeast-c-nn.so's non-libtorch dependencies.
stage_deps 0 "$LIB/libeast-c-datascience.so"
stage_deps 1 "$LIB/libeast-c-nn.so"

# Stage NOMAD's LGPL-3.0 license text alongside libnomad.so (in a subdirectory
# so scripts/check-glibc-floor.mjs only scans top-level shared libraries in lib/).
NOMAD_TAR="$(ls "$HERE/../packages/east-c-datascience/third_party"/nomad-*.tar.gz 2>/dev/null | head -1 || true)"
if [ -n "$NOMAD_TAR" ] && [ -f "$LIB/libnomad.so" ]; then
    mkdir -p "$LIB/THIRD_PARTY_LICENSES"
    tar -xOf "$NOMAD_TAR" --wildcards 'nomad-*/LICENSE' > "$LIB/THIRD_PARTY_LICENSES/NOMAD-LGPL-3.0.txt"
fi

echo "stage-datascience: $(ls "$LIB" | wc -l) entries, $(du -sh "$LIB" | cut -f1), at $LIB"
