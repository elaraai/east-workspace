# east-py — Python monorepo for the East language
# Python deps managed by uv. TS sub-package (east-py-datascience) uses pnpm from monorepo root.
#
# Native code is built by scikit-build-core when each package is installed.
# Each package's CMakeLists.txt locates the monorepo root via pnpm-workspace.yaml
# and add_subdirectory's east-c directly — no EAST_C_SOURCE_DIR env var needed.

# The checkout's paths: the exported corpora the compliance runs and the
# conformance suites read (EAST_TEST_IR_DIR, EAST_EXAMPLES_IR_DIR,
# EAST_NODE_STD_IR, EAST_NODE_IO_IR, EAST_DATASCIENCE_IR_DIR, EAST_LLM_IR_DIR), and the
# checkout's east-node CLI the three-way sweep runs (EAST_NODE_CLI)
include ../../paths.mk

# Build the native Cython extensions with the Ninja generator on every OS. On
# Windows this avoids scikit-build's default multi-config Visual Studio generator,
# whose deep TryCompile paths overflow MAX_PATH; ninja comes from build-deps (the
# pip 'ninja' package). Needs an MSVC environment on Windows (a Developer prompt).
export CMAKE_GENERATOR := Ninja

.PHONY: install install-cli test test-east-py test-east-py-std test-east-py-io test-east-py-datascience test-east-py-llm \
        test-east-py-cli test-conformance \
        reinstall-east-py reinstall-east-py-std reinstall-east-py-io build-deps \
        test-export lint lint-ruff lint-east lint-headers lint-headers-fix format typecheck check \
        vendor build-wheels clean build help

# ── Setup ─────────────────────────────────────────────────────────────

## Install Python dependencies. Two-step:
##   1. build-deps installs scikit-build-core/cython/numpy into .venv so the
##      no-build-isolation sync below can find them (uv sync would otherwise
##      remove them between steps because they're not in any dep list).
##   2. uv sync with --no-build-isolation + --reinstall-package forces every
##      native workspace package to actually run its build backend (uv treats
##      workspace members as up-to-date by default and skips rebuilds).
install: build-deps
	uv sync --all-extras --all-packages --no-build-isolation \
		--reinstall-package elaraai-east-py --refresh-package elaraai-east-py \
		--reinstall-package elaraai-east-py-std --refresh-package elaraai-east-py-std \
		--reinstall-package elaraai-east-py-io --refresh-package elaraai-east-py-io

## Build deps for the no-build-isolation flow. scikit-build-core is the build
## backend; cython + numpy are needed at build time by the CMakeLists.
## ninja is the CMake generator: under --no-build-isolation scikit-build-core
## won't auto-provision it, and with no system ninja it would otherwise cache an
## ephemeral build-env ninja path that breaks editable rebuilds.
## setuptools is for sloppy 3rd-party source distributions that need it at
## build time but don't declare it in their pyproject.toml.
BUILD_DEPS = scikit-build-core cython numpy setuptools ninja

build-deps:
	@test -d .venv || uv venv
	uv pip install $(BUILD_DEPS)

## Force-rebuild a single workspace package.
## Useful during native-build iteration. Equivalent to `install` but reinstalls
## only the named package (still runs the full workspace sync because uv won't
## install workspace members without --all-packages).
##
## --refresh-package: bust uv's source-tree fingerprint cache so a pyproject.toml
##   or CMakeLists.txt change actually triggers a rebuild.
reinstall-east-py: build-deps
	uv sync --all-extras --all-packages --reinstall-package elaraai-east-py --refresh-package elaraai-east-py --no-build-isolation

reinstall-east-py-std: build-deps
	uv sync --all-extras --all-packages --reinstall-package elaraai-east-py-std --refresh-package elaraai-east-py-std --no-build-isolation

reinstall-east-py-io: build-deps
	uv sync --all-extras --all-packages --reinstall-package elaraai-east-py-io --refresh-package elaraai-east-py-io --no-build-isolation

## Install east-py command globally (also syncs local .venv)
install-cli:
	uv sync --all-extras --all-packages
	uv tool install --force --editable packages/east-py-cli \
		--with-editable ./packages/east-py \
		--with-editable ./packages/east-py-std \
		--with-editable ./packages/east-py-io \
		--with-editable "./packages/east-py-datascience[all]" \
		--with-editable "./packages/east-py-llm[all]"

# ── Test IR Export ────────────────────────────────────────────────────

## Export test IR from TypeScript packages
test-export:
	@cd packages/east-py-datascience && pnpm run test:export

# ── Tests ─────────────────────────────────────────────────────────────

QUIET_FLAG = $(if $(EAST_QUIET),-q)

# The compliance script runs the corpus with per-file subprocess isolation;
# the pytest sweep is the WHOLE tests/ tree — the expression-builder suites,
# the eager-replay differential and its ratchets, the conformance round trip
# (#531: these were dormant while only tests/serialization ran).
test-east-py:
	uv run --package elaraai-east-py python packages/east-py/tests/test_compliance.py --ir-dir $(EAST_TEST_IR_DIR) $(QUIET_FLAG)
	cd packages/east-py && uv run pytest tests -q --no-cov

test-east-py-cli:
	cd packages/east-py-cli && uv run pytest tests -q --no-cov

## The IR -> python codegen conformance round trip (#627): every exported
## compliance-corpus program and every *.examples.ts example prints as python,
## rebuilds, and normalizes equal (needs EAST_TEST_IR_DIR's export, `make
## test-export` in libs/east; exports the examples IR itself).
test-conformance:
	@$(MAKE) --no-print-directory -C ../east export-examples
	cd packages/east-py && uv run pytest tests/conformance -q --no-cov

test-east-py-std:
	uv run --package elaraai-east-py-std python packages/east-py/tests/test_compliance.py --ir-dir $(EAST_NODE_STD_IR) -p east_py_std $(QUIET_FLAG)
	cd packages/east-py-std && uv run pytest tests -q --no-cov

## east-node-io's suites run from its package's directory, as they do on Node:
## a test opens a file the package keeps by its path from there (the Access
## tests' database, test/sql/fixtures/actors.mdb).
EAST_NODE_IO_DIR = ../east-node/packages/east-node-io

test-east-py-io:
	cd $(EAST_NODE_IO_DIR) && uv run --project $(CURDIR) --package elaraai-east-py-io python $(CURDIR)/packages/east-py/tests/test_compliance.py --ir-dir $(EAST_NODE_IO_IR) -p east_py_std -p east_py_io $(QUIET_FLAG)
	cd packages/east-py-io && uv run pytest tests -q --no-cov

## The model-blob specs (SAVED_GLOBALS is exactly what the pickles the package
## reads name; the loader, the only reader of a pickle, refuses the rest; a
## torch state dict reads weights-only; the portable readers refuse a pickle,
## a cut, or counts the bytes contradict) beside the compliance corpus: CI's
## datascience job runs the same command.
MODEL_BLOB_SPECS = tests/test_saved_globals.py tests/test_model_blob_loader.py \
	tests/test_torch_state_dict.py tests/test_portable_blob_readers.py
test-east-py-datascience:
	@cd packages/east-py-datascience && pnpm run test:export
	uv run --package elaraai-east-py-datascience python packages/east-py/tests/test_compliance.py --ir-dir $(EAST_DATASCIENCE_IR_DIR) -p east_py_datascience $(QUIET_FLAG)
	cd packages/east-py-datascience && uv run pytest $(MODEL_BLOB_SPECS) -q --no-cov

## The language models: @elaraai/east-llm's shared suites, exported afresh,
## then this package's own tests. A model is a file in EAST_LLM_MODEL_DIR, here
## the tiny one the suites are written for.
EAST_LLM_FIXTURES = $(REPO_ROOT)/libs/east-llm/packages/east-llm/test/fixtures
test-east-py-llm:
	@$(MAKE) --no-print-directory -C ../east-llm test-export
	EAST_LLM_MODEL_DIR=$(EAST_LLM_FIXTURES) uv run --package elaraai-east-py-llm --all-extras python packages/east-py/tests/test_compliance.py --ir-dir $(EAST_LLM_IR_DIR) -p east_py_llm $(QUIET_FLAG)
	cd packages/east-py-llm && uv run pytest tests -q --no-cov

## Run all tests
test:
	@cd packages/east-py-datascience && pnpm run test:export
	@exit_code=0; \
	$(MAKE) test-east-py || exit_code=1; \
	$(MAKE) test-east-py-cli || exit_code=1; \
	$(MAKE) test-east-py-std || exit_code=1; \
	$(MAKE) test-east-py-io || exit_code=1; \
	$(MAKE) test-east-py-datascience || exit_code=1; \
	$(MAKE) test-east-py-llm || exit_code=1; \
	exit $$exit_code

# ── Code Quality ─────────────────────────────────────────────────────

## Run linter. The python first: the license headers, ruff, the East rules
## and mypy, each a target below. Then east-py-datascience's TypeScript, whose
## lint runs TypeScript's East rules: east-diagnostics, and the eslint plugin
## that loads them from its dist, are built first.
lint: lint-headers lint-ruff lint-east typecheck
	pnpm --filter @elaraai/east-diagnostics --filter @elaraai/eslint-plugin-east run build
	cd packages/east-py-datascience && pnpm run lint

## ruff over every python file in the checkout, wherever it sits: this lib's by
## its own configuration, the rest (the release scripts, docker's checks, a
## package's python tests) by the root's ruff.toml, which is this lib's rule set
lint-ruff:
	uv run ruff check $(REPO_ROOT)

## The East rules (#638) over this lib's python, as `east-py lint` walks it:
## every rule over the packages' sources, bench and scripts — the build's
## refusals at edit time, as an editor sees them — and the rules over python's
## own handling of East values over each test tree. No path is listed: a new
## package or folder is walked with nothing added. What the walk passes over is
## in pyproject.toml ([tool.east-py]), with why.
lint-east:
	uv run east-py lint packages scripts

## Check license headers (fails if any files need updating)
lint-headers:
	uv run python scripts/check_headers.py

## Fix license headers
lint-headers-fix:
	uv run python scripts/check_headers.py --fix

## Format code
format:
	uv run ruff format packages/

## Type check: mypy over each package's source, by the package's own
## configuration. Part of `lint`. It says the same with the optional libraries
## installed (`make install`) and without them (CI's lint job).
typecheck:
	cd packages/east-py && uv run mypy east
	cd packages/east-py-std && uv run mypy east_py_std
	cd packages/east-py-io && uv run mypy east_py_io
	cd packages/east-py-cli && uv run mypy east_py_cli
	cd packages/east-py-datascience && uv run mypy src/east_py_datascience
	cd packages/east-py-llm && uv run mypy src/east_py_llm

## Run all quality checks
check: lint test

# ── Build ─────────────────────────────────────────────────────────────

## Build packages
build:
	uv build --package elaraai-east-py
	uv build --package elaraai-east-py-std
	uv build --package elaraai-east-py-io
	uv build --package elaraai-east-py-cli
	cd packages/east-py-datascience && pnpm run build
	uv build --package elaraai-east-py-datascience
	uv build --package elaraai-east-py-llm

# ── Native wheel packaging (release-parity, local) ────────────────────

## Stage east-c (+ east-py .pxd) into each Cython package's _vendor/ so it
## builds without the monorepo — the same staging the release workflow does
## before cibuildwheel / sdist. A no-op for normal dev builds (the CMakeLists
## prefer the monorepo when present); _vendor/ is gitignored.
vendor:
	python3 scripts/vendor-native.py --package packages/east-py

## Build manylinux wheels locally for the Cython package (east-py) via
## cibuildwheel — the exact path the release runs on Linux, so isolation
## bugs surface here instead of in CI. Requires Docker.
## Override the target interpreter with e.g. CIBW_BUILD=cp313-manylinux_x86_64.
CIBW ?= uvx --from 'cibuildwheel<3' cibuildwheel
CIBW_BUILD ?= cp312-manylinux_x86_64
# Drop any in-tree .so from the container copy so the wheel only ships freshly
# built extensions (the host tree — and your editable install — is untouched).
export CIBW_BEFORE_BUILD = find {project} -name '*.cpython-*.so' -delete
export CIBW_SKIP = *-musllinux_*
build-wheels: vendor
	cd packages/east-py && CIBW_BUILD="$(CIBW_BUILD)" $(CIBW) --platform linux --output-dir "$(CURDIR)/dist-wheels"

# Native Cython extensions are built automatically by scikit-build-core when
# packages are installed (see each package's pyproject.toml +
# CMakeLists.txt). The standalone `build-cython*` and `build-eastc` targets
# from the setuptools era are no longer needed — `make install` or
# `make reinstall-east-py` handles everything via the build backend.

# ── Clean ─────────────────────────────────────────────────────────────

## Clean build artifacts (everything scikit-build-core or pytest generated)
clean:
	rm -rf .venv uv.lock dist/ dist-wheels/
	find packages -name "build" -type d -not -path "*/node_modules/*" -exec rm -rf {} + 2>/dev/null || true
	find packages -name "_vendor" -type d -exec rm -rf {} + 2>/dev/null || true
	find packages -name "__pycache__" -type d -exec rm -rf {} + 2>/dev/null || true
	find packages -name "*.egg-info" -type d -exec rm -rf {} + 2>/dev/null || true
	find packages -name ".pytest_cache" -type d -exec rm -rf {} + 2>/dev/null || true
	find packages -name ".mypy_cache" -type d -exec rm -rf {} + 2>/dev/null || true
	# In-tree Cython artefacts alongside .pyx sources. Compiled .so files are
	# always safe to remove; .c files are only deleted when a matching .pyx
	# exists in the same directory so hand-written C is never touched.
	find packages -name "*.so" -delete 2>/dev/null || true
	find packages -name "*.pyx" -print0 2>/dev/null | xargs -0 -I{} sh -c 'rm -f "$${1%.pyx}.c"' _ {} 2>/dev/null || true

# ── Help ─────────────────────────────────────────────────────────────

help:
	@echo "east-py (Python monorepo)"
	@echo ""
	@echo "  install           - Install Python dependencies (uv sync)"
	@echo "  install-cli       - Install east-py CLI globally"
	@echo ""
	@echo "  test              - Run all tests"
	@echo "  test-east-py      - Run east-py compliance tests"
	@echo "  test-east-py-cli  - Run east-py-cli tests (run, exec, transpile, lint)"
	@echo "  test-conformance  - IR -> python -> IR round trip over the corpus + examples (#627)"
	@echo "  test-east-py-std  - Run east-py-std tests"
	@echo "  test-east-py-io   - Run east-py-io tests"
	@echo "  test-east-py-datascience - Run east-py-datascience tests"
	@echo "  test-east-py-llm  - Run east-py-llm tests (exports @elaraai/east-llm's suites first)"
	@echo "  test-export       - Export test IR from TypeScript packages"
	@echo ""
	@echo "  lint              - Run linter (license headers, ruff, the East rules, mypy, then the TypeScript)"
	@echo "  lint-ruff         - ruff over every python file in the checkout"
	@echo "  lint-east         - The East rules over this lib's python (east-py lint packages scripts)"
	@echo "  lint-headers      - Check license headers only"
	@echo "  lint-headers-fix  - Add missing license headers"
	@echo "  format            - Format code"
	@echo "  typecheck         - Type check (mypy over each package's source); part of lint"
	@echo "  check             - Run lint + test"
	@echo ""
	@echo "  build             - Build wheels for all packages"
	@echo "  vendor            - Stage east-c (+ east-py .pxd) into _vendor/ for packaged builds"
	@echo "  build-wheels      - Build manylinux wheels locally via cibuildwheel (needs Docker)"
	@echo "  reinstall-east-py - Force-rebuild east-py via scikit-build-core"
	@echo "  reinstall-east-py-std - Force-rebuild east-py-std"
	@echo "  reinstall-east-py-io - Force-rebuild east-py-io"
	@echo ""
	@echo "  clean             - Clean build artifacts (.venv, build/, caches)"
