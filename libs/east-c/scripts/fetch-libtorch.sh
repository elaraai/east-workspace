#!/usr/bin/env bash
# Fetch the pinned libtorch release east-c-datascience's neural-network family
# builds against (docs/neural-networks.md; east-workspace#1357), into
# build-deps/libtorch (gitignored), verified by SHA-256. CMake never downloads
# (scripts/check-native-sources.mjs); this script is the one place that does.
#
#   scripts/fetch-libtorch.sh                 # the CPU build, Linux x86_64
#   EAST_LIBTORCH_VARIANT=cu128 \
#   EAST_LIBTORCH_SHA256=<hex> scripts/fetch-libtorch.sh   # a CUDA build, its hash supplied
#   EAST_LIBTORCH_ARCHIVE=/path/libtorch.zip scripts/fetch-libtorch.sh   # an archive already fetched
#
# The version matches the torch python pins (libs/east-py/uv.lock), so a
# network trained on one runner runs on the other on the same kernels. The
# builds pinned are those in libtorch-pins.json; another variant
# (EAST_LIBTORCH_VARIANT=cu126, ...) must be given its SHA-256, which the
# script prints after a first download so it can be pinned there.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# The pins — the version and each variant's SHA-256 — are libtorch-pins.json
# beside this script, which the npm package's fetch (packages/east-c-datascience/
# npm/fetch-libtorch.mjs) reads too, so a build and an install take one build.
PINS="$here/libtorch-pins.json"
VERSION="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["version"])' "$PINS")"
VARIANT="${EAST_LIBTORCH_VARIANT:-cpu}"
PINNED_SHA256="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["variants"].get(sys.argv[2], {}).get("sha256", ""))' "$PINS" "$VARIANT")"
CUDNN_VERSION="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["variants"].get(sys.argv[2], {}).get("cudnn", {}).get("version", ""))' "$PINS" "$VARIANT")"
CUDNN_URL="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["variants"].get(sys.argv[2], {}).get("cudnn", {}).get("url", ""))' "$PINS" "$VARIANT")"
CUDNN_SHA256="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["variants"].get(sys.argv[2], {}).get("cudnn", {}).get("sha256", ""))' "$PINS" "$VARIANT")"

prefix="${1:-$here/../build-deps/libtorch}"
stamp="$prefix/.east-libtorch-$VERSION-$VARIANT"
expected="${PINNED_SHA256:-${EAST_LIBTORCH_SHA256:-}}"
expected_stamp="$VARIANT $expected${CUDNN_SHA256:+ cudnn=$CUDNN_VERSION:$CUDNN_SHA256}"

if [ "$(uname -s)" != "Linux" ] || [ "$(uname -m)" != "x86_64" ]; then
    echo "fetch-libtorch: only Linux x86_64 is pinned here; install libtorch $VERSION yourself and point EAST_LIBTORCH_PREFIX at it" >&2
    exit 1
fi

if [ -f "$stamp" ] && [ -n "$expected" ] && [ "$(cat "$stamp")" = "$expected_stamp" ]; then
    echo "fetch-libtorch: libtorch $VERSION ($VARIANT) already at $prefix"
    exit 0
fi

archive="${EAST_LIBTORCH_ARCHIVE:-}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if [ -z "$archive" ]; then
    url="https://download.pytorch.org/libtorch/$VARIANT/libtorch-shared-with-deps-$VERSION%2B$VARIANT.zip"
    echo "fetch-libtorch: downloading $url"
    archive="$tmp/libtorch.zip"
    curl -fsSL --retry 3 -o "$archive" "$url"
fi

actual="$(sha256sum "$archive" | cut -d' ' -f1)"
if [ -z "$expected" ]; then
    echo "fetch-libtorch: the $VARIANT build's SHA-256 is $actual" >&2
    echo "fetch-libtorch: pass it as EAST_LIBTORCH_SHA256 to accept this build" >&2
    exit 1
fi
if [ "$actual" != "$expected" ]; then
    echo "fetch-libtorch: SHA-256 mismatch for libtorch $VERSION ($VARIANT): expected $expected, got $actual" >&2
    exit 1
fi

python3 -I -c "import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$archive" "$tmp/extract"

# PyTorch's CUDA libtorch zip ships only the ~131 KB libcudnn.so.9 shim and
# omits the cuDNN 9 runtime sub-libraries (libcudnn_cnn.so.9, libcudnn_ops.so.9,
# ...). Extract them from the pinned nvidia-cudnn-cu* wheel into lib/.
if [ "$VARIANT" != "cpu" ] && [ -n "$CUDNN_URL" ]; then
    cudnn_archive="${EAST_CUDNN_ARCHIVE:-}"
    if [ -z "$cudnn_archive" ]; then
        echo "fetch-libtorch: downloading cuDNN $CUDNN_VERSION from $CUDNN_URL"
        cudnn_archive="$tmp/cudnn.whl"
        curl -fsSL --retry 3 -o "$cudnn_archive" "$CUDNN_URL"
    fi
    cudnn_actual="$(sha256sum "$cudnn_archive" | cut -d' ' -f1)"
    if [ "$cudnn_actual" != "$CUDNN_SHA256" ]; then
        echo "fetch-libtorch: SHA-256 mismatch for cuDNN $CUDNN_VERSION: expected $CUDNN_SHA256, got $cudnn_actual" >&2
        exit 1
    fi
    python3 -I - "$cudnn_archive" "$tmp/extract/libtorch/lib" <<'PY'
import os, re, shutil, sys, zipfile
whl, out_lib = sys.argv[1], sys.argv[2]
count = 0
with zipfile.ZipFile(whl) as zf:
    for info in zf.infolist():
        m = re.search(r'(?:^|/)nvidia/cudnn/lib/(libcudnn[^/]*\.so(?:\.[^/]+)*)$', info.filename)
        if not m:
            continue
        dest = os.path.join(out_lib, m.group(1))
        with zf.open(info) as src, open(dest, "wb") as dst:
            shutil.copyfileobj(src, dst)
        os.chmod(dest, 0o755)
        count += 1
if count == 0:
    sys.exit(f"fetch-libtorch: cuDNN wheel {whl} holds no nvidia/cudnn/lib/libcudnn*.so* libraries")
print(f"fetch-libtorch: extracted {count} cuDNN libraries into {out_lib}")
PY
fi

rm -rf "$prefix"
mkdir -p "$(dirname "$prefix")"
mv "$tmp/extract/libtorch" "$prefix"
printf '%s\n' "$expected_stamp" > "$stamp"
echo "fetch-libtorch: libtorch $VERSION ($VARIANT) at $prefix"
