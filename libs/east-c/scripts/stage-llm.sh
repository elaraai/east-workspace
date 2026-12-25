#!/usr/bin/env bash
# Stages east-c-llm for distribution: what the per-platform npm package
# (@elaraai/east-c-llm-<target>) ships under lib/.
#
# Usage: scripts/stage-llm.sh <build-dir> <stage-dir>
#   build-dir  a build configured with -DEAST_C_LLM=ON
#   stage-dir  made afresh: lib/ holds libeast-c-llm with its installed rpath
#              ($ORIGIN), llama.cpp's libraries and every library they load
#              beside it under the name they load it by (its soname), the
#              backends llama.cpp opens itself (libggml-cpu and, in a CUDA
#              build, libggml-cuda), and the licences of llama.cpp and of what
#              its libraries carry.
#
# scripts/check-glibc-floor.mjs over <stage-dir>/lib then holds every library
# to the floor.
set -euo pipefail

BUILD="${1:?usage: stage-llm.sh <build-dir> <stage-dir>}"
STAGE="${2:?usage: stage-llm.sh <build-dir> <stage-dir>}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LLAMA="${EAST_LLAMA_PREFIX:-$HERE/../build-deps/llama.cpp}"

rm -rf "$STAGE"
cmake --install "$BUILD" --component east-c-llm --prefix "$STAGE" >/dev/null
LIB="$STAGE/lib"
test -f "$LIB/libeast-c-llm.so" || { echo "stage-llm: $BUILD has no east-c-llm build" >&2; exit 1; }

STAGE_NAME=stage-llm
STAGE_FROM=("$LLAMA/lib")
STAGE_ELSEWHERE=
. "$HERE/stage-common.sh"

stage_deps 0 "$LIB/libeast-c-llm.so"
# The backends are opened by name, so nothing lists them as needed.
backends=0
for backend in "$LLAMA/lib"/libggml-cpu*.so "$LLAMA/lib"/libggml-cuda*.so; do
    [ -e "$backend" ] || continue
    name="$(basename "$backend")"
    cp -L "$backend" "$LIB/$name"
    chmod 755 "$LIB/$name"
    stage_deps 0 "$LIB/$name"
    backends=$((backends + 1))
done
[ "$backends" -gt 0 ] || { echo "stage-llm: no ggml backend in $LLAMA/lib" >&2; exit 1; }

mkdir -p "$LIB/THIRD_PARTY_LICENSES"
cp "$LLAMA"/licenses/*.txt "$LIB/THIRD_PARTY_LICENSES/"

echo "stage-llm: $(ls "$LIB" | wc -l) entries, $(du -sh "$LIB" | cut -f1), at $LIB"
