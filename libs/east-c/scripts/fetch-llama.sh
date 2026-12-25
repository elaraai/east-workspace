#!/usr/bin/env bash
# Fetch and build the pinned llama.cpp release east-c-llm (`libeast-c-llm.so`)
# links against, into build-deps/llama.cpp (gitignored),
# verified by SHA-256. CMake never downloads (`scripts/check-native-sources.mjs`);
# this script is the one place that fetches the upstream release archive.
#
# Usage:
#   scripts/fetch-llama.sh                              # CPU dynamic backend
#   EAST_LLAMA_VARIANT=cu132 scripts/fetch-llama.sh     # CPU + CUDA dynamic backends (sm_89;sm_90;sm_120)
#   EAST_LLAMA_ARCHIVE=/path/llama.tar.gz scripts/fetch-llama.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PINS="$HERE/llama-pins.json"
TAG="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["tag"])' "$PINS")"
SHA256="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["sha256"])' "$PINS")"
URL_TMPL="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["url"])' "$PINS")"
VARIANT="${EAST_LLAMA_VARIANT:-cpu}"
PREFIX="${1:-$HERE/../build-deps/llama.cpp}"

STAMP="$PREFIX/.east-llama-$TAG-$VARIANT"
# "licences": a build from before they were kept is made again
EXPECTED_STAMP="$TAG $VARIANT $SHA256 licences"

if [ -f "$STAMP" ] && [ "$(cat "$STAMP")" = "$EXPECTED_STAMP" ]; then
    echo "fetch-llama: llama.cpp $TAG ($VARIANT) already at $PREFIX"
    exit 0
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

ARCHIVE="${EAST_LLAMA_ARCHIVE:-}"
if [ -z "$ARCHIVE" ]; then
    URL="${URL_TMPL//\{tag\}/$TAG}"
    echo "fetch-llama: downloading $URL"
    ARCHIVE="$TMP/llama-$TAG.tar.gz"
    curl -fsSL --retry 3 -o "$ARCHIVE" "$URL"
fi

sha256_file() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | cut -d' ' -f1
    else
        shasum -a 256 "$1" | cut -d' ' -f1
    fi
}

cpu_count() {
    if command -v nproc >/dev/null 2>&1; then
        nproc
    else
        sysctl -n hw.ncpu
    fi
}

ACTUAL="$(sha256_file "$ARCHIVE")"
if [ "$ACTUAL" != "$SHA256" ]; then
    echo "fetch-llama: SHA-256 mismatch for llama.cpp $TAG: expected $SHA256, got $ACTUAL" >&2
    exit 1
fi

echo "fetch-llama: extracting llama.cpp $TAG..."
tar xzf "$ARCHIVE" -C "$TMP"
SRC_DIR="$TMP/llama.cpp-$TAG"

if [ "$(uname -s)" = "Darwin" ]; then
    INSTALL_RPATH='@loader_path'
else
    INSTALL_RPATH='$ORIGIN'
fi

CMAKE_ARGS=(
    -DCMAKE_BUILD_TYPE=Release
    -DCMAKE_INSTALL_PREFIX="$PREFIX"
    # One place on every system: AlmaLinux's own default is lib64
    -DCMAKE_INSTALL_LIBDIR=lib
    -DBUILD_SHARED_LIBS=ON
    -DCMAKE_POSITION_INDEPENDENT_CODE=ON
    -DGGML_BACKEND_DL=ON
    -DGGML_CPU=ON
    -DGGML_NATIVE=OFF
    -DLLAMA_BUILD_COMMON=ON
    -DLLAMA_BUILD_TESTS=OFF
    -DLLAMA_BUILD_TOOLS=OFF
    -DLLAMA_BUILD_EXAMPLES=OFF
    -DLLAMA_BUILD_SERVER=OFF
    -DLLAMA_BUILD_APP=OFF
    -DLLAMA_BUILD_UI=OFF
    -DLLAMA_OPENSSL=OFF
    -DLLAMA_SUBPROCESS=OFF
    -DCMAKE_INSTALL_RPATH="$INSTALL_RPATH"
)

if [ "$VARIANT" != "cpu" ]; then
    CUDA_ARCHS="${EAST_CUDA_ARCHITECTURES:-89;90;120}"
    CMAKE_ARGS+=(
        -DGGML_CUDA=ON
        -DCMAKE_CUDA_ARCHITECTURES="$CUDA_ARCHS"
    )
fi

JOBS="$(cpu_count)"
rm -rf "$PREFIX"
mkdir -p "$PREFIX"
cmake -S "$SRC_DIR" -B "$TMP/build" "${CMAKE_ARGS[@]}"
cmake --build "$TMP/build" -j"$JOBS" --target llama ggml ggml-base ggml-cpu llama-common
if [ "$VARIANT" != "cpu" ]; then
    cmake --build "$TMP/build" -j"$JOBS" --target ggml-cuda
fi
cmake --install "$TMP/build" --prefix "$PREFIX"

# Also stage llama-common + json-schema-to-grammar + nlohmann headers (llama's
# install target installs libllama/libggml but omits common utils).
mkdir -p "$PREFIX/include/llama-common" "$PREFIX/include/nlohmann" "$PREFIX/lib"
cp "$SRC_DIR/common/json-schema-to-grammar.h" "$PREFIX/include/llama-common/"
cp "$SRC_DIR/common/json-schema.h" "$PREFIX/include/llama-common/"
cp "$SRC_DIR/common/json.h" "$PREFIX/include/llama-common/"
cp "$SRC_DIR/common/common.h" "$PREFIX/include/llama-common/"
cp -r "$SRC_DIR/vendor/nlohmann/"* "$PREFIX/include/nlohmann/"
# Its licence, and those of what libllama-common carries, go wherever the
# libraries do (scripts/stage-llm.sh)
mkdir -p "$PREFIX/licenses"
cp "$SRC_DIR/LICENSE" "$PREFIX/licenses/llama.cpp-MIT.txt"
cp "$SRC_DIR/vendor/cpp-httplib/LICENSE" "$PREFIX/licenses/cpp-httplib-MIT.txt"
cp "$SRC_DIR/licenses/LICENSE-jsonhpp" "$PREFIX/licenses/nlohmann-json-MIT.txt"
# Stage dynamic ggml backend plugins (libggml-cpu* / libggml-cuda*) and libllama-common into lib/
staged_backends=0
for search_dir in "$TMP/build/bin" "$TMP/build/ggml" "$TMP/build/common"; do
    [ -d "$search_dir" ] || continue
    while IFS= read -r -d '' libf; do
        cp -fP "$libf" "$PREFIX/lib/"
        case "$(basename "$libf")" in
            libggml-cpu*) staged_backends=$((staged_backends + 1)) ;;
        esac
    done < <(find "$search_dir" -maxdepth 4 \( -type f -o -type l \) \
        \( -name "libggml-*.so*" -o -name "libllama*.so*" -o -name "libggml-*.dylib" -o -name "libllama*.dylib" \) -print0)
done
if [ "$staged_backends" -eq 0 ] && ! compgen -G "$PREFIX/lib/libggml-cpu*" >/dev/null; then
    echo "fetch-llama: failed to stage libggml-cpu backend plugin into $PREFIX/lib" >&2
    exit 1
fi

printf '%s\n' "$EXPECTED_STAMP" > "$STAMP"
echo "fetch-llama: installed llama.cpp $TAG ($VARIANT) at $PREFIX"
