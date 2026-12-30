#!/usr/bin/env bash
# Core package installation for East ecosystem
# Used by both Dockerfiles and local install scripts
#
# Environment variables for version pinning (optional, defaults to "latest"):
#   EAST_VERSION, EAST_NODE_STD_VERSION, EAST_NODE_IO_VERSION,
#   EAST_NODE_CLI_VERSION, EAST_UI_VERSION, E3_VERSION, etc.
#   TYPESCRIPT_VERSION defaults to the TypeScript the workspace builds with.
#
# EAST_PY_PINS_DIR (optional): where the pins a named release's python
#   packages are installed under are kept: east-py-constraints.txt and
#   east-py-overrides.txt, as that release's published @elaraai/e3-core ships
#   them (its `tier/`, written from the east-py workspace's lock by
#   scripts/east-py-constraints.py at the release's version bump). They are
#   fetched from npm, never taken from a checkout, whose pins are its lock's
#   as it stands; an image then holds what its release was tested with.
#   `latest` is installed under none, and keeps none; so is a release from
#   before releases shipped pins, as it was built then, and the build says so.
#
# Flags (each selects one image's package set; default = the e3 everything image):
#   --node-only    East's Node.js packages only (east-node image: no e3, no
#                  Python, no east-c)
#   --py-only      Python packages minus datascience, and east-c (east-py
#                  image: no Node East packages; datascience is the
#                  east-py-datascience image's own FROM-layer)
#   --datascience-only
#                  The datascience and language-model packages alone, over
#                  an east-py image (east-py-datascience image's own layer)
#   --c-only       east-c binary only (east-c image)
#   --skip-verify  Skip verification step

set -e

# Parse arguments
INSTALL_NODE=true
INSTALL_E3=true
INSTALL_PYTHON=true
INSTALL_DATASCIENCE=true
INSTALL_EAST_C=true
VERIFY=true

for arg in "$@"; do
    case $arg in
        # --node-only = the minimal AGPL east-node image: East's Node packages
        # only — no e3 (its core, CLI and API packages are BUSL), no Python
        # and no native east-c runtime.
        --node-only) INSTALL_E3=false; INSTALL_PYTHON=false; INSTALL_DATASCIENCE=false; INSTALL_EAST_C=false ;;
        # --py-only = the slim BUSL east-py image: python runtime without the
        # multi-GB datascience stack (elaraai/east-workspace#299), and east-c,
        # which a task that names no runner runs on.
        --py-only) INSTALL_NODE=false; INSTALL_E3=false; INSTALL_DATASCIENCE=false ;;
        # --datascience-only = the east-py-datascience image's one layer, over
        # the east-py image it is built from, which holds everything else.
        --datascience-only) INSTALL_NODE=false; INSTALL_E3=false; INSTALL_PYTHON=false; INSTALL_EAST_C=false ;;
        # --c-only = the tiny BUSL east-c image: just the prebuilt evaluator.
        --c-only) INSTALL_NODE=false; INSTALL_E3=false; INSTALL_PYTHON=false; INSTALL_DATASCIENCE=false ;;
        --skip-verify) VERIFY=false ;;
    esac
done

# Default versions to "latest" if not set
EAST_VERSION="${EAST_VERSION:-latest}"
EAST_NODE_STD_VERSION="${EAST_NODE_STD_VERSION:-latest}"
EAST_NODE_IO_VERSION="${EAST_NODE_IO_VERSION:-latest}"
EAST_NODE_CLI_VERSION="${EAST_NODE_CLI_VERSION:-latest}"
EAST_UI_VERSION="${EAST_UI_VERSION:-latest}"
E3_VERSION="${E3_VERSION:-latest}"
E3_TYPES_VERSION="${E3_TYPES_VERSION:-latest}"
E3_CORE_VERSION="${E3_CORE_VERSION:-latest}"
E3_CLI_VERSION="${E3_CLI_VERSION:-latest}"
E3_API_CLIENT_VERSION="${E3_API_CLIENT_VERSION:-latest}"
E3_API_SERVER_VERSION="${E3_API_SERVER_VERSION:-latest}"
# Native east-c (npm) + Python east-py (PyPI) — pinned to the lockstep release
# like the Node packages above, not built from `main` / installed unpinned.
EAST_C_CLI_VERSION="${EAST_C_CLI_VERSION:-latest}"
EAST_PY_VERSION="${EAST_PY_VERSION:-latest}"
# The TypeScript the workspace builds with (5.9.x), not `latest`: east reads a
# body's parameter names with its compiler API, and /compile type-checks with
# its tsc. `latest` has been TypeScript 7 since 2026-07, whose package carries
# no compiler API, and east 1.0.69 to 1.0.83 failed at import beside it (#1042).
TYPESCRIPT_VERSION="${TYPESCRIPT_VERSION:-5.9}"

echo "Installing East packages..."

if [ "$INSTALL_NODE" = true ]; then
    # Install Node.js packages (AGPL)
    echo "Installing Node.js packages..."
    npm install -g \
        "typescript@${TYPESCRIPT_VERSION}" \
        @types/node \
        "@elaraai/east@${EAST_VERSION}" \
        "@elaraai/east-node-std@${EAST_NODE_STD_VERSION}" \
        "@elaraai/east-node-io@${EAST_NODE_IO_VERSION}" \
        "@elaraai/east-node-cli@${EAST_NODE_CLI_VERSION}" \
        "@elaraai/east-ui@${EAST_UI_VERSION}"
fi

# Install e3 Node.js packages (AGPL + BUSL): the e3 image's alone. The
# east-node image is AGPL and carries East's runtime; e3-cloud's node-tier
# runner, built on it, bundles the e3 it runs.
if [ "$INSTALL_E3" = true ]; then
    echo "Installing e3 packages..."
    npm install -g \
        "@elaraai/e3@${E3_VERSION}" \
        "@elaraai/e3-types@${E3_TYPES_VERSION}" \
        "@elaraai/e3-core@${E3_CORE_VERSION}" \
        "@elaraai/e3-cli@${E3_CLI_VERSION}" \
        "@elaraai/e3-api-client@${E3_API_CLIENT_VERSION}" \
        "@elaraai/e3-api-server@${E3_API_SERVER_VERSION}"
fi

# Install native east-c from the published npm package (same artifact `npm
# create` projects use). The @elaraai/east-c-cli meta-package pulls the
# matching prebuilt binary via a per-platform optional dependency
# (east-c-cli-<platform>/east-c, which declares bin: east-c). npm doesn't link
# a transitive dep's bin onto PATH, so symlink it to /usr/local/bin/east-c.
# Skipped for --node-only (the minimal east-node image carries no east-c).
if [ "$INSTALL_EAST_C" = true ]; then
    echo "Installing east-c..."
    npm install -g "@elaraai/east-c-cli@${EAST_C_CLI_VERSION}"
    # The prebuilt binary lives in the per-platform optional dep
    # (@elaraai/east-c-cli-<arch>/east-c). npm nests it under east-c-cli for a
    # -g install but hoists it for a local install, and the <arch> suffix
    # varies — so locate it with `find` rather than a hardcoded path.
    EAST_C_BIN="$(find "$(npm root -g)" -type f -name east-c -path '*@elaraai/east-c-cli-*' 2>/dev/null | head -1)"
    if [ -z "$EAST_C_BIN" ]; then
        echo "east-c binary not found after installing @elaraai/east-c-cli@${EAST_C_CLI_VERSION}" >&2
        echo "Contents of $(npm root -g)/@elaraai:" >&2
        ls -la "$(npm root -g)/@elaraai/" >&2 || true
        exit 1
    fi
    chmod +x "$EAST_C_BIN"
    ln -sf "$EAST_C_BIN" /usr/local/bin/east-c

    # east-c-datascience (OR-Tools, XGBoost and the neural networks on east-c;
    # e3's stock platform for an east-c runner beside east-c-std), with the
    # pinned CPU libtorch fetched beside it — as the east-c-datascience tier
    # image has them, so a task naming the package runs in the full image too.
    # The package is linked where the raw binary looks on its own
    # (/usr/local/lib/east-c), the launcher not being on PATH here.
    if [ "$INSTALL_DATASCIENCE" = true ]; then
        echo "Installing east-c-datascience..."
        npm install -g "@elaraai/east-c-datascience@${EAST_C_CLI_VERSION}"
        DS_LIB="$(find "$(npm root -g)" -name libeast-c-datascience.so -path '*@elaraai/east-c-datascience-*' 2>/dev/null | head -1)"
        if [ -z "$DS_LIB" ]; then
            echo "east-c-datascience libraries not found after installing @elaraai/east-c-datascience@${EAST_C_CLI_VERSION}" >&2
            exit 1
        fi
        mkdir -p /usr/local/lib/east-c
        ln -sfn "$(dirname "$(dirname "$DS_LIB")")" /usr/local/lib/east-c/east-c-datascience
        east-c-datascience fetch-libtorch
        east-c version -p east-c-datascience | grep -q 'libtorch 2' || {
            echo "east-c does not report east-c-datascience's libtorch" >&2; exit 1; }

        # east-c-llm (language models on llama.cpp), linked where the binary
        # looks in the same way. A model is never in an image.
        echo "Installing east-c-llm..."
        npm install -g "@elaraai/east-c-llm@${EAST_C_CLI_VERSION}"
        LLM_LIB="$(find "$(npm root -g)" -name libeast-c-llm.so -path '*@elaraai/east-c-llm-*' 2>/dev/null | head -1)"
        if [ -z "$LLM_LIB" ]; then
            echo "east-c-llm libraries not found after installing @elaraai/east-c-llm@${EAST_C_CLI_VERSION}" >&2
            exit 1
        fi
        ln -sfn "$(dirname "$(dirname "$LLM_LIB")")" /usr/local/lib/east-c/east-c-llm
        east-c version -p east-c-llm | grep -q 'llama.cpp' || {
            echo "east-c does not report east-c-llm's llama.cpp" >&2; exit 1; }
    fi
fi

# Deduplicate the @elaraai packages this run installed to a SINGLE instance each.
#
# `npm install -g` nests a private copy of every shared @elaraai dependency
# (e.g. @elaraai/east, @elaraai/e3-types) under each package that depends on it,
# rather than hoisting to one. beast2's value/type tables dedup by CONSTRUCTOR
# IDENTITY, so two east/e3-types module instances make equal composite types
# compare unequal — on deploy the encoder mis-resolves a nested struct type onto
# an outer ref value and every `e3 workspace deploy` fails with
# "value is not iterable". pnpm hoists to one instance (dev works); npm -g does
# not. All @elaraai packages are the same lockstep version, so collapse every
# nested copy to a symlink to its top-level copy → exactly one instance of each.
# Only when this run installed npm packages: the datascience layer leaves the
# global npm root as it found it.
NM=""
if [ "$INSTALL_NODE" = true ] || [ "$INSTALL_E3" = true ] || [ "$INSTALL_EAST_C" = true ]; then
    NM="$(npm root -g)"
fi
if [ -n "$NM" ] && [ -d "$NM/@elaraai" ]; then
echo "Deduplicating @elaraai packages under ${NM}..."
for top in "$NM"/@elaraai/*; do
    [ -d "$top" ] || continue
    canon="$(readlink -f "$top")"
    for nested in $(find "$NM" -type d -path "*/node_modules/@elaraai/$(basename "$top")" 2>/dev/null); do
        [ "$(readlink -f "$nested")" = "$canon" ] && continue
        rm -rf "$nested"
        ln -sfn "$canon" "$nested"
    done
done
fi

# Install Python packages if requested
PYTHON_INSTALLED=false
DATASCIENCE_INSTALLED=false
if [ "$INSTALL_PYTHON" = true ] || [ "$INSTALL_DATASCIENCE" = true ]; then
    # Python packages that were asked for are installed, or the build fails:
    # an image must not ship without what it says it holds
    if ! command -v uv &> /dev/null; then
        echo "uv is not on PATH: the python packages cannot be installed" >&2
        exit 1
    fi
    echo "Installing Python packages..."
    # Pin east-py to the lockstep release (==${EAST_PY_VERSION}) — unpinned
    # installs pulled whatever was newest on PyPI, drifting the runtime out of
    # lockstep with the IR. "latest" means no constraint (dev/local
    # convenience).
    if [ "$EAST_PY_VERSION" = "latest" ]; then EAST_PY_PIN=""; else EAST_PY_PIN="==${EAST_PY_VERSION}"; fi
    # A named release is installed under its pins, when a directory is given
    # for them: every third-party package is then the build the release's
    # lock holds, and its overrides are what make those pins resolve. They are
    # the release's own, as its published @elaraai/e3-core ships them, and
    # name the release in their first line. `latest` is installed under none,
    # and keeps none, a base image's included, so no image says it holds pins
    # it does not; and so is a release whose e3-core ships none, one from
    # before releases shipped them, which is then built as it was.
    EAST_PY_PINS=()
    if [ -n "${EAST_PY_PINS_DIR:-}" ] && [ "$EAST_PY_VERSION" = "latest" ]; then
        rm -f "${EAST_PY_PINS_DIR}/east-py-constraints.txt" "${EAST_PY_PINS_DIR}/east-py-overrides.txt"
    elif [ -n "${EAST_PY_PINS_DIR:-}" ]; then
        FETCHED="$(mktemp -d)"
        ( cd "$FETCHED" && npm pack --silent --cache "$FETCHED/.npm" "@elaraai/e3-core@${EAST_PY_VERSION}" > /dev/null )
        LISTED="$(tar -tzf "$FETCHED"/*.tgz)"
        SHIPPED="$(printf '%s\n' "$LISTED" | grep -cxE 'package/tier/east-py-(constraints|overrides)\.txt' || true)"
        if [ "$SHIPPED" = 0 ]; then
            echo "@elaraai/e3-core@${EAST_PY_VERSION} ships no python pins, as no release did before they were kept: its python packages are installed under none" >&2
            rm -f "${EAST_PY_PINS_DIR}/east-py-constraints.txt" "${EAST_PY_PINS_DIR}/east-py-overrides.txt"
        elif [ "$SHIPPED" = 2 ]; then
            tar -xzf "$FETCHED"/*.tgz -C "$FETCHED" package/tier/east-py-constraints.txt package/tier/east-py-overrides.txt
            mkdir -p "$EAST_PY_PINS_DIR"
            cp "$FETCHED"/package/tier/east-py-constraints.txt "$FETCHED"/package/tier/east-py-overrides.txt "$EAST_PY_PINS_DIR"/
            EAST_PY_PINS=(--constraint "${EAST_PY_PINS_DIR}/east-py-constraints.txt" --override "${EAST_PY_PINS_DIR}/east-py-overrides.txt")
        else
            echo "@elaraai/e3-core@${EAST_PY_VERSION} ships one of its two python pin files" >&2
            exit 1
        fi
        rm -rf "$FETCHED"
    fi
    if [ "$INSTALL_PYTHON" = true ]; then
        PYTHON_INSTALLED=true
        # numba/llvmlite at versions that go together
        uv pip install "${EAST_PY_PINS[@]}" \
            "numba>=0.58.0" \
            "llvmlite>=0.41.0" \
            "elaraai-east-py${EAST_PY_PIN}" \
            "elaraai-east-py-std${EAST_PY_PIN}" \
            "elaraai-east-py-io[all]${EAST_PY_PIN}" \
            "elaraai-east-py-cli${EAST_PY_PIN}"
    fi
    # The datascience stack (torch, sklearn, pymc, …) is what makes an image
    # multi-GB — the slim east-py image skips it; the east-py-datascience
    # image adds it as its own FROM-layer, and the language models with it,
    # which run on the same torch.
    if [ "$INSTALL_DATASCIENCE" = true ]; then
        DATASCIENCE_INSTALLED=true
        uv pip install "${EAST_PY_PINS[@]}" \
            "elaraai-east-py-datascience[all]${EAST_PY_PIN}" \
            "elaraai-east-py-llm[all]${EAST_PY_PIN}"
    fi
    # The pins name the release they are of as PEP 440 writes it, and are
    # this release's, or the build fails: compared with the version uv
    # installed, the index's own spelling of EAST_PY_VERSION, so nothing here
    # spells a version that the release's bump (scripts/set-python-version.mjs)
    # must agree with.
    if [ ${#EAST_PY_PINS[@]} -gt 0 ]; then
        if [ "$INSTALL_DATASCIENCE" = true ]; then RELEASED=elaraai-east-py-datascience; else RELEASED=elaraai-east-py; fi
        EAST_PY_RELEASE="$(uv pip show "$RELEASED" | sed -n 's/^Version: //p')"
        if [ -z "$EAST_PY_RELEASE" ]; then
            echo "${RELEASED} is not installed: the pins cannot be held to its release" >&2
            exit 1
        fi
        for pins in east-py-constraints.txt east-py-overrides.txt; do
            if ! head -n 1 "${EAST_PY_PINS_DIR}/${pins}" | grep -qF " of release ${EAST_PY_RELEASE} "; then
                echo "@elaraai/e3-core@${EAST_PY_VERSION}'s ${pins} is not release ${EAST_PY_VERSION}'s (${EAST_PY_RELEASE}, as installed)" >&2
                exit 1
            fi
        done
    fi
fi

# Verify installations: every runtime installed starts, or the install fails.
# A runtime that cannot start must fail the build rather than ship — e3 and
# east-node crashed on start beside TypeScript 7 in images this step passed,
# its checks each guarded by `|| echo` (#1042). (`east-py version` prints
# "not installed" and exits 0 when east cannot import, hence the imports.)
if [ "$VERIFY" = true ]; then
    echo "Verifying installations..."
    if [ "$INSTALL_NODE" = true ]; then
        east-node --version
    fi
    if [ "$INSTALL_E3" = true ]; then
        e3 --version
    fi
    if [ "$INSTALL_EAST_C" = true ]; then
        east-c version
    fi
    if [ "$PYTHON_INSTALLED" = true ]; then
        east-py version
        python3 -c "import east, east_py_std, east_py_io"
    fi
    if [ "$DATASCIENCE_INSTALLED" = true ]; then
        python3 -c "import east_py_datascience, east_py_llm"
        # torch and xgboost load in one process. Both need NCCL, and share one
        # library, nvidia-nccl-cu13: an xgboost before 3.4 asks for
        # nvidia-nccl-cu12, which installs the same file, and with it on top
        # torch does not import (`undefined symbol: ncclCommResume`).
        python3 -c "import torch, xgboost"
    fi
fi

echo "East packages installed successfully"
