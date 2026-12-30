#!/usr/bin/env bash
# Test: Docker image builds
# Verifies: every published image Dockerfile builds, and every runtime it
# carries starts in it (east-node, east-c, east-c-datascience and
# east-py-datascience FROM-chained, east-py, e3)
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

cd "$REPO_ROOT"

# Pin every lockstep package the images install to ONE version when
# EAST_RELEASE_VERSION is set — the docker workflow sets it from the release
# tag, after waiting for npm and PyPI to serve that version — so the test
# builds exactly what the publish jobs will build. Unset, every image installs
# `latest`, as a local run wants. Each image is given only the ARGs its
# Dockerfile declares.
pin() {
    local arg
    if [ -n "${EAST_RELEASE_VERSION:-}" ]; then
        for arg in "$@"; do
            printf -- '--build-arg %s=%s ' "$arg" "$EAST_RELEASE_VERSION"
        done
    fi
    return 0
}
NODE_ARGS="EAST_VERSION EAST_NODE_STD_VERSION EAST_NODE_IO_VERSION EAST_NODE_CLI_VERSION EAST_UI_VERSION"
E3_ARGS="E3_VERSION E3_TYPES_VERSION E3_CORE_VERSION E3_CLI_VERSION E3_API_CLIENT_VERSION E3_API_SERVER_VERSION"

# runs <image> <command...>: the command starts in the built image and exits
# 0. Building is not enough: a runtime that cannot start builds fine — e3 and
# east-node crashed on start beside TypeScript 7 in images these builds passed
# (#1042), and the east-c prebuilt once lacked a shared library the slim base
# does not ship (#336).
runs() {
    local image="$1"
    shift
    echo "  runs: $*"
    docker run --rm "$image" "$@" > /dev/null
}

# as_node <image>: the image runs as node (uid 1000), not root, with node's
# home as HOME, in a /workspace it can write to
as_node() {
    runs "$1" sh -c 'test "$(id -u)" = 1000 && test "$HOME" = /home/node && test "$(pwd)" = /workspace && test -w /workspace'
}

# The builds print their output (--progress=plain), not just an image id
# (--quiet): a failure inside the image is then in this job's log, which
# v1.0.71's and v1.0.83's were not.

# holds_pins <image>: for a named release, the image holds the build of
# everything its release pins for its Python (e3: a project and its tier
# resolve the same torch). Its own tier manifest says what it holds, and the
# pins it was installed under, its release's @elaraai/e3-core's, are in it.
# Unpinned, an image installs `latest` under no pins, and there is nothing to
# hold it to; and so does a release from before releases shipped pins, whose
# image install-packages.sh builds under none, keeping none (it keeps the pins
# of a release that ships them, or fails).
holds_pins() {
    local image="$1"
    if [ -z "${EAST_RELEASE_VERSION:-}" ]; then
        return 0
    fi
    if ! docker run --rm "$image" test -f /opt/e3/east-py-constraints.txt; then
        echo "  holds no pins: its release's @elaraai/e3-core ships none"
        return 0
    fi
    echo "  holds its release's pins"
    docker run --rm -v "$SCRIPT_DIR/check-tier-pins.py:/tmp/check-tier-pins.py:ro" "$image" \
        python3 /tmp/check-tier-pins.py /opt/e3/tier-manifest.json /opt/e3
}

echo "=== Testing Docker builds ==="
if [ -n "${EAST_RELEASE_VERSION:-}" ]; then
    echo "(every image pinned to ${EAST_RELEASE_VERSION})"
fi

# runs_default_tasks <image>: the image has what a task runs on that names no
# runner: east-c, at the release's version when one is named, and the libcurl
# it opens at a program's first fetch, by the name it opens it by (git brings
# another build of it, under another name)
runs_default_tasks() {
    runs "$1" east-c version
    if [ -n "${EAST_RELEASE_VERSION:-}" ]; then
        runs "$1" sh -c 'east-c version | grep -qxF "east-c-cli $1"' sh "$EAST_RELEASE_VERSION"
    fi
    runs "$1" python3 -c "import ctypes; ctypes.CDLL('libcurl.so.4')"
}

# Test 1: east-node image: East's AGPL Node packages alone. No e3 (its core,
# CLI and API packages are BUSL), which e3-cloud's node-tier runner, built on
# this image, bundles itself; no east-c; no Python.
echo "[1/5] Building Dockerfile.east-node..."
# shellcheck disable=SC2046 # `pin` emits whitespace-separated --build-arg pairs
docker build -f docker/images/Dockerfile.east-node $(pin $NODE_ARGS) -t test-east-node-$$ . --progress=plain
runs test-east-node-$$ east-node --version
as_node test-east-node-$$
# Every package of East's in it is AGPL, one nested under another included
echo "  runs: check-licence.mjs"
docker run --rm -v "$SCRIPT_DIR/check-licence.mjs:/tmp/check-licence.mjs:ro" test-east-node-$$ \
    sh -c 'node /tmp/check-licence.mjs AGPL-3.0-or-later "$(npm root -g)"'
# Its tier manifest names what it holds, for a node environment built over
# it: East's packages, each at the release's version when one is named
echo "  runs: check-node-tier.mjs"
docker run --rm -e "RELEASE=${EAST_RELEASE_VERSION:-}" -v "$SCRIPT_DIR/check-node-tier.mjs:/tmp/check-node-tier.mjs:ro" test-east-node-$$ \
    node /tmp/check-node-tier.mjs /opt/e3/tier-manifest.json @elaraai/east @elaraai/east-node-cli @elaraai/east-node-io @elaraai/east-node-std @elaraai/east-ui
docker rmi test-east-node-$$ > /dev/null
echo "[OK] Dockerfile.east-node (builds + east-node runs + tier manifest, and East's packages in it are all AGPL)"

# Test 2: east-c image (tiny — just the prebuilt evaluator).
echo "[2/5] Building Dockerfile.east-c..."
# shellcheck disable=SC2046
docker build -f docker/images/Dockerfile.east-c $(pin EAST_C_CLI_VERSION) -t test-east-c-$$ . --progress=plain
runs test-east-c-$$ east-c version
as_node test-east-c-$$
echo "[OK] Dockerfile.east-c (builds + evaluator runs)"

# Test 2b: east-c-datascience image, FROM the east-c image just built (as the
# publish job chains it): the package installed beside the runner, libtorch
# fetched, and `east-c version -p east-c-datascience` naming both.
echo "[2b/5] Building Dockerfile.east-c-datascience (FROM the east-c image above)..."
# shellcheck disable=SC2046
docker build -f docker/images/Dockerfile.east-c-datascience --build-arg BASE_IMAGE=test-east-c-$$ $(pin EAST_C_VERSION) -t test-east-c-datascience-$$ . --progress=plain
runs test-east-c-datascience-$$ east-c version -p east-c-datascience
runs test-east-c-datascience-$$ sh -c 'east-c version -p east-c-datascience | grep -q "libtorch 2"'
runs test-east-c-datascience-$$ sh -c 'east-c version -p east-c-llm | grep -q "llama.cpp"'
as_node test-east-c-datascience-$$
docker rmi test-east-c-datascience-$$ > /dev/null
docker rmi test-east-c-$$ > /dev/null
echo "[OK] Dockerfile.east-c-datascience (builds + the package and libtorch load)"

# Test 3: east-py image (python runtime, no datascience, and east-c). Kept for test 4's
# FROM chain, removed after. `east-py version` exits 0 when east cannot
# import, so the import is checked on its own.
echo "[3/5] Building Dockerfile.east-py..."
# shellcheck disable=SC2046
docker build -f docker/images/Dockerfile.east-py $(pin EAST_PY_VERSION EAST_C_CLI_VERSION) -t test-east-py-$$ . --progress=plain
runs test-east-py-$$ east-py version
runs_default_tasks test-east-py-$$
as_node test-east-py-$$
runs test-east-py-$$ python3 -c "import east, east_py_std, east_py_io"
# Its tier manifest names what it holds, for an environment built over it
runs test-east-py-$$ python3 -c "import json; m = json.load(open('/opt/e3/tier-manifest.json')); names = [d['name'] for d in m['distributions']]; assert m['version'] == 1 and m['python']['executable'] == '/opt/venv/bin/python' and m['python']['version'].startswith('3.12.') and m['python']['base'].startswith('/opt/python/') and isinstance(m['namespaces'], list) and 'east' not in m['namespaces'] and 'elaraai-east-py-std' in names and 'elaraai-east-py-datascience' not in names, names"
# Its virtualenv was made without pip: it holds what was installed into it,
# and no pip or setuptools a Python seeds a virtualenv with. An image built
# from it adds a package with uv, which installs into that virtualenv as the
# image's user, node, without root: reinstalled, so that it is written there
# whether or not the image already holds it
runs test-east-py-$$ python3 -c "import json; names = [d['name'] for d in json.load(open('/opt/e3/tier-manifest.json'))['distributions']]; assert 'pip' not in names, names"
runs test-east-py-$$ uv pip install --reinstall-package six six
# uv finds the image's Python for a virtualenv of 3.12, and fetches none; a
# Python it fetches for an environment of another goes where it would for the
# user, not under /opt/python, which is root's
runs test-east-py-$$ sh -c 'UV_PYTHON_DOWNLOADS=never uv venv -q --python 3.12 /tmp/v && test "$(uv python dir)" != /opt/python'
holds_pins test-east-py-$$
echo "[OK] Dockerfile.east-py (builds + east-py and east-c run + tier manifest)"

# Test 4: east-py-datascience FROM the image test 3 just built (BASE_IMAGE
# override — the ghcr base doesn't exist for unpublished versions). Proves
# the FROM chain and the single-layer datascience delta.
echo "[4/5] Building Dockerfile.east-py-datascience (FROM local east-py)..."
# shellcheck disable=SC2046
docker build -f docker/images/Dockerfile.east-py-datascience \
    --build-arg BASE_IMAGE=test-east-py-$$ $(pin EAST_PY_VERSION) \
    -t test-east-py-ds-$$ . --progress=plain
runs test-east-py-ds-$$ east-py version
runs_default_tasks test-east-py-ds-$$
as_node test-east-py-ds-$$
runs test-east-py-ds-$$ python3 -c "import east, east_py_datascience, east_py_llm"
# torch and xgboost load in one process, over the one NCCL library they share
runs test-east-py-ds-$$ python3 -c "import torch, xgboost"
# Its manifest is its own, written again once the datascience packages are in
runs test-east-py-ds-$$ python3 -c "import json; m = json.load(open('/opt/e3/tier-manifest.json')); names = [d['name'] for d in m['distributions']]; assert 'elaraai-east-py-datascience' in names and 'elaraai-east-py-llm' in names and 'elaraai-east-py-std' in names, names"
holds_pins test-east-py-ds-$$
if [ -n "${EAST_RELEASE_VERSION:-}" ]; then
    # The torch a project gets by asking for the package's extras is the
    # image's: the extras pin it exactly, at the version installed here
    runs test-east-py-ds-$$ python3 -c "from importlib.metadata import requires, version; pins = [r.split(';')[0].replace(' ', '') for r in requires('elaraai-east-py-datascience') if r.replace(' ', '').startswith('torch')]; assert pins and all(pin == 'torch==' + version('torch') for pin in pins), (pins, version('torch'))"
fi
docker rmi test-east-py-ds-$$ test-east-py-$$ > /dev/null
echo "[OK] Dockerfile.east-py-datascience (builds + its platform imports + east-c runs + tier manifest)"

# Test 5: e3 image (the everything / local-dev image)
echo "[5/5] Building Dockerfile.e3..."
# shellcheck disable=SC2046
docker build -f docker/images/Dockerfile.e3 \
    $(pin $NODE_ARGS $E3_ARGS EAST_C_CLI_VERSION EAST_PY_VERSION) \
    -t test-e3-$$ . --progress=plain
runs test-e3-$$ e3 --version
as_node test-e3-$$
# Its e3 data directory is node's
runs test-e3-$$ test -w /home/node/.e3
runs test-e3-$$ east-node --version
runs test-e3-$$ east-c version
runs test-e3-$$ east-py version
runs test-e3-$$ python3 -c "import east, east_py_std, east_py_io, east_py_datascience, east_py_llm"
docker rmi test-e3-$$ > /dev/null
echo "[OK] Dockerfile.e3 (builds + e3, east-node, east-c and east-py run)"

echo "=== Docker builds PASSED ==="
