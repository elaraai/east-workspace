# east-c — C port of the East language runtime
# Native build via CMake.

# The checkout's paths: its root, and the exported corpora the compliance and
# corpus gates run (EAST_TEST_IR_DIR, EAST_NODE_STD_IR)
include ../../paths.mk

.PHONY: build rebuild clean install-cli \
        unit test test-east-c test-east-c-std test-east-c-datascience test-east-c-datascience-profile test-east-c-llm test-all \
        leak-check leak-check-std leak-check-all fuzz bench-cli \
        gen-builtin-arity gen-case-map \
        help lint lint-format lint-sources lint-tidy format ensure-clang-format fetch-ortools fetch-libtorch fetch-llama sync-datascience-deps stage-datascience check-datascience-floor stage-llm check-llm-floor

# east-c-datascience (packages/east-c-datascience: OR-Tools and XGBoost) is
# built on request: `make build EAST_C_DATASCIENCE=ON`, after `make
# fetch-ortools` has put the pinned OR-Tools release at build-deps/or-tools and
# `make fetch-libtorch` the pinned libtorch at build-deps/libtorch.
# Off, the build is the C runtime, std and the CLI alone.
# Passed to CMake only when given: a build directory configured ON stays ON
# across `make build`/`make test` (an unset value used to reconfigure it OFF,
# leaving the datascience libraries stale beside a rebuilt runtime).
EAST_C_DATASCIENCE ?=
CMAKE_DATASCIENCE := $(if $(EAST_C_DATASCIENCE),-DEAST_C_DATASCIENCE=$(EAST_C_DATASCIENCE),)

# east-c-llm (packages/east-c-llm: language models on llama.cpp) is built on
# request in the same way: `make build EAST_C_LLM=ON`, after `make fetch-llama`
# has built the pinned llama.cpp at build-deps/llama.cpp. It needs nothing of
# east-c-datascience's, and either is built without the other.
EAST_C_LLM ?=
CMAKE_LLM := $(if $(EAST_C_LLM),-DEAST_C_LLM=$(EAST_C_LLM),)

# On Windows use Ninja (single-config) so test binaries land at
# build/packages/.../<name> as on Unix; the default Visual Studio generator is
# multi-config (adds a Debug/Release subdir the compliance scripts don't expect).
# Needs an MSVC environment (run from a Developer prompt / after vcvars).
ifeq ($(OS),Windows_NT)
CMAKE_GEN := -G Ninja
else
CMAKE_GEN :=
endif

# A compiler warning in east-c's own sources fails `make build`, as it fails
# CI's builds (GNU and Clang; the option is the root CMakeLists's, where it is
# OFF for anyone building the sources another way). `EAST_C_WERROR=OFF` builds
# past one, on a compiler newer than any CI has, while it is being fixed.
EAST_C_WERROR ?= ON

## Build native C libraries and tests (a compiler warning fails it)
build:
	@mkdir -p build && cd build && cmake .. $(CMAKE_GEN) $(CMAKE_DATASCIENCE) $(CMAKE_LLM) -DEAST_C_WERROR=$(EAST_C_WERROR) && cmake --build . -j$$(nproc)

## Fetch the pinned prebuilt OR-Tools release east-c-datascience links
## (build-deps/or-tools, gitignored; the script verifies its SHA-256)
fetch-ortools:
	@./scripts/fetch-ortools.sh

## Fetch the pinned libtorch release east-c-datascience's neural networks run on (build-deps/libtorch)
fetch-libtorch:
	@./scripts/fetch-libtorch.sh

## Fetch and build the pinned llama.cpp release east-c-llm runs on (build-deps/llama.cpp)
fetch-llama:
	@./scripts/fetch-llama.sh

## Sync east-c-datascience's native dependency pins (libtorch, XGBoost, OR-Tools) to libs/east-py/uv.lock
sync-datascience-deps:
	@node ../../scripts/sync-c-datascience-deps.mjs

## Clean and rebuild
rebuild: clean build

## Clean build artifacts
clean:
	@rm -rf build

## Install east-c CLI to ~/.local/bin and wire the workspace node_modules/.bin
## so the e3 runner resolves `east-c` in-repo.
install-cli: build
	install -d $(HOME)/.local/bin
	install build/packages/east-c-cli/east-c $(HOME)/.local/bin/east-c
	@echo "Installed east-c to $(HOME)/.local/bin/east-c"
	@# The e3 runner finds runtimes via node_modules/.bin (prepended to PATH),
	@# which shadows ~/.local/bin. The published @elaraai/east-c-cli is a thin
	@# launcher whose bin is provided by the per-platform packages at release —
	@# absent in a dev checkout — so point .bin/east-c straight at the built
	@# binary here (overwriting any stale shim). node_modules/.bin is never
	@# published, so this changes nothing about the package.
	@if [ -d "$(REPO_ROOT)/node_modules/.bin" ] || [ -d "$(REPO_ROOT)/node_modules" ]; then \
		mkdir -p "$(REPO_ROOT)/node_modules/.bin"; \
		ln -sf "$(abspath build/packages/east-c-cli/east-c)" "$(REPO_ROOT)/node_modules/.bin/east-c"; \
		echo "Linked east-c -> $(REPO_ROOT)/node_modules/.bin/east-c"; \
	fi

# ── Tests (compliance) ───────────────────────────────────────────────

## Run the ctest gates (value layout, recursive-type lifecycle, type-to-value
## interning, beast2 hardening, platform-signature parity). These need no
## exported IR, so they run before the compliance suites; the corpus gates
## among them run EAST_TEST_IR_DIR's export when there is one, and skip
## without it.
unit: build
	@cd build && ctest --output-on-failure

test-east-c: build
	@node scripts/gen-builtin-arity.mjs --check || [ $$? -eq 77 ]
	@./packages/east-c/scripts/run_compliance.sh $(EAST_TEST_IR_DIR)
	@./build/packages/east-c/test_platform_check $(EAST_TEST_IR_DIR)/platform_check || [ $$? -eq 77 ]
	@./build/packages/east-c/test_beast2_corpus $(EAST_TEST_IR_DIR)/beast2_corpus build || [ $$? -eq 77 ]
	@./build/packages/east-c/test_beast2_recut $(EAST_TEST_IR_DIR)/beast2_corpus || [ $$? -eq 77 ]
	@./build/packages/east-c/test_loop_projection_corpus $(EAST_TEST_IR_DIR)/loop_projection || [ $$? -eq 77 ]
	@cd build/packages/east-c-cli && ./test_cli_exec ./east-c $(EAST_TEST_IR_DIR)/runner_corpus || [ $$? -eq 77 ]

test-east-c-std: build
	@./packages/east-c/scripts/run_compliance.sh $(EAST_NODE_STD_IR) build/packages/east-c-std/test_std_compliance

# The suites east-py-datascience exports (`make -C libs/east-py test-export`,
# into EAST_DATASCIENCE_IR_DIR) that east-c-datascience implements: each
# family moves whole, so a family's suite runs here unchanged.
DATASCIENCE_SUITES := GoogleOr_platform_functions XGBoost_platform_functions LightGBM_platform_functions GP_platform_functions Scipy_platform_functions Sklearn_platform_functions PyMC_platform_functions MADS_platform_functions Optuna_platform_functions NeuralNet_platform_functions NeuralNet_training

## Stage east-c-datascience as the npm package ships it (build/stage-datascience/lib:
## the two libraries and every library they load; needs a build with
## EAST_C_DATASCIENCE=ON)
stage-datascience:
	@./scripts/stage-datascience.sh build build/stage-datascience

## Hold every staged file, and the binary, to the runner's glibc floor. Passes
## for a build on the floor (an AlmaLinux 9 container, as the release builds);
## a build on a newer host fails it by the host's own libstdc++ and libgomp.
check-datascience-floor: stage-datascience
	@node ../../scripts/check-glibc-floor.mjs build/stage-datascience/lib build/packages/east-c-cli/east-c

## The profiler's bridge line for a data-science call (#1357, R30): the GoogleOr
## suite under EAST_PROFILE, and `google_or_linear_solve`'s entry must carry
## the line that says what the call spent outside OR-Tools.
test-east-c-datascience-profile:
	@test -x build/packages/east-c-datascience/test_datascience_compliance || { \
		echo "Error: no east-c-datascience build: run make build EAST_C_DATASCIENCE=ON"; exit 1; }
	@EAST_PROFILE=1 ./build/packages/east-c-datascience/test_datascience_compliance \
		"$(EAST_DATASCIENCE_IR_DIR)/GoogleOr_platform_functions.json" > build/profile-googleor.out 2>&1 || { \
		cat build/profile-googleor.out; exit 1; }
	@grep -A1 '^  google_or_linear_solve ' build/profile-googleor.out | grep -q 'bridge .* converting arguments .* converting results' || { \
		echo "Error: no bridge line under google_or_linear_solve in the profile:"; grep -A1 'google_or_linear_solve' build/profile-googleor.out | head; exit 1; }
	@echo "the profile carries google_or_linear_solve's bridge line:"; grep -A1 '^  google_or_linear_solve ' build/profile-googleor.out | head -2

## Run the data-science compliance suites (needs a build with EAST_C_DATASCIENCE=ON)
test-east-c-datascience:
	@test -x build/packages/east-c-datascience/test_datascience_compliance || { \
		echo "Error: no east-c-datascience build: run make build EAST_C_DATASCIENCE=ON (after make fetch-ortools fetch-libtorch)"; exit 1; }
	@fail=0; for suite in $(DATASCIENCE_SUITES); do \
		echo "── $$suite ──────────────────────────────────────────"; \
		./build/packages/east-c-datascience/test_datascience_compliance "$(EAST_DATASCIENCE_IR_DIR)/$$suite.json" || fail=1; \
	done; exit $$fail

## Run @elaraai/east-llm's inference suite (`make -C libs/east-llm test-export`,
## into EAST_LLM_IR_DIR) over the tiny model beside it (needs a build with
## EAST_C_LLM=ON)
test-east-c-llm:
	@test -x build/packages/east-c-llm/test_llm_compliance || { \
		echo "Error: no east-c-llm build: run make build EAST_C_LLM=ON (after make fetch-llama)"; exit 1; }
	@EAST_LLM_MODEL_DIR="$(REPO_ROOT)/libs/east-llm/packages/east-llm/test/fixtures" \
		./build/packages/east-c-llm/test_llm_compliance "$(EAST_LLM_IR_DIR)/LLM_Inference_platform_functions.json"

## Stage east-c-llm as the npm package ships it (build/stage-llm/lib: the
## library and llama.cpp's; needs a build with EAST_C_LLM=ON)
stage-llm:
	@./scripts/stage-llm.sh build build/stage-llm

## Hold the staged east-c-llm to the runner's glibc floor
check-llm-floor: stage-llm
	@node ../../scripts/check-glibc-floor.mjs build/stage-llm/lib build/packages/east-c-cli/east-c

## Run native tests (gates + east-c + east-c-std)
test: unit test-east-c test-east-c-std

## Run all tests
test-all: unit test-east-c test-east-c-std

## Regenerate packages/east-c/src/builtin_arity.inc — every builtin's argument
## count — from libs/east/src/builtins.ts (needs a built libs/east). The
## compliance run (test-east-c) fails when the committed table differs.
gen-builtin-arity:
	@node scripts/gen-builtin-arity.mjs

## Regenerate packages/east-c/src/builtins/case_map.inc — what upper and lower
## case make of each character — from the running Node, when it knows a newer
## Unicode.
gen-case-map:
	@node scripts/gen-case-map.mjs

# ── Benchmarks ──────────────────────────────────────────────────────

## The shapes the CLI is profiled on — a long fold of spliced calls with
## struct-keyed Dict reads, an out-of-order Dict emit with nested values (a
## unit's dict output), and a light scan over a paged input with nested arrays
## (deflate and raw) — generated by the contrib scripts (needs a built
## libs/east and `pnpm install`) and run with the -v epilogue, every input
## opened lazily. Compare Execute, Output and Peak RSS before and after an
## interpreter, sink or decoder change; add --profile to the first for the
## per-function view.
BENCH_DIR := build/bench
bench-cli: build
	@node packages/east-c-cli/contrib/bench_755.mjs $(BENCH_DIR)/b755 > /dev/null
	@node packages/east-c-cli/contrib/bench_756.mjs $(BENCH_DIR)/b756 > /dev/null
	@node packages/east-c-cli/contrib/bench_759.mjs $(BENCH_DIR)/b759 > /dev/null
	@echo "== bench_755: for + spliced calls + struct-keyed Dict.get"
	@./build/packages/east-c-cli/east-c run \
		$(BENCH_DIR)/b755/ir.beast2 -i $(BENCH_DIR)/b755/rows.beast2 \
		-i $(BENCH_DIR)/b755/table.beast2 -o $(BENCH_DIR)/b755/out.beast2 -v 2>&1 \
		| grep -E "Execute|Peak RSS"
	@echo "== bench_756: out-of-order Dict emit, nested values"
	@rm -rf $(BENCH_DIR)/b756/out
	@./build/packages/east-c-cli/east-c exec \
		$(BENCH_DIR)/b756/unit.beast2 -v 2>&1 | grep -E "Execute|Output:|Peak RSS"
	@echo "== bench_759: paged scan of nested arrays, deflate then raw"
	@./build/packages/east-c-cli/east-c run \
		$(BENCH_DIR)/b759/e3.beast2 -i $(BENCH_DIR)/b759/erows.beast2 -v 2>&1 \
		| grep -E "Execute|Peak RSS"
	@./build/packages/east-c-cli/east-c run \
		$(BENCH_DIR)/b759/e3.beast2 -i $(BENCH_DIR)/b759/erows_none.beast2 -v 2>&1 \
		| grep -E "Execute|Peak RSS"

# ── Memory leak checks ──────────────────────────────────────────────

## Compliance corpus under LSan, plus the ctest gates in the same ASan tree —
## several gates (recursive-type lifecycle, gc pacing/untracking, value
## layout) state ASan/LSan as their oracle, which only holds if they run here.
leak-check:
	@./packages/east-c/scripts/run_leak_check.sh $(EAST_TEST_IR_DIR)
	@ASAN_OPTIONS="detect_leaks=1" ctest --test-dir build-asan --output-on-failure

leak-check-std:
	@./packages/east-c/scripts/run_leak_check.sh $(EAST_NODE_STD_IR) packages/east-c-std/test_std_compliance

leak-check-all: leak-check leak-check-std

# ── Fuzzing ─────────────────────────────────────────────────────────

## Fuzz what a patch unit reads — a segment, a patch's operations, a fence and
## a manifest — with clang's libFuzzer under AddressSanitizer
## (packages/east-c/fuzz/fuzz_patch.c), for FUZZ_SECONDS. The inputs it finds
## are kept in FUZZ_CORPUS between runs, which starts from the seeds the
## harness writes; an input that crashes is left in build-fuzz/ as crash-*,
## and `build-fuzz/packages/east-c/fuzz_patch_replay <file>` replays one.
## Needs clang; FUZZ_SANITIZERS adds to the sanitizers (address,undefined).
FUZZ_SECONDS ?= 60
FUZZ_CORPUS ?= build-fuzz/corpus
FUZZ_SANITIZERS ?= address
fuzz:
	@mkdir -p build-fuzz $(FUZZ_CORPUS)
	@cd build-fuzz && CC=clang cmake .. -DCMAKE_BUILD_TYPE=RelWithDebInfo -DEAST_C_FUZZ=ON \
		-DCMAKE_C_FLAGS="-fsanitize=fuzzer-no-link,$(FUZZ_SANITIZERS) -fno-omit-frame-pointer" \
		&& cmake --build . -j$$(nproc) --target fuzz_patch fuzz_patch_replay
	@./build-fuzz/packages/east-c/fuzz_patch_replay --write-seeds $(FUZZ_CORPUS)
	@cd build-fuzz && ./packages/east-c/fuzz_patch -max_total_time=$(FUZZ_SECONDS) -max_len=262144 \
		-timeout=30 -rss_limit_mb=4096 -print_final_stats=1 $(abspath $(FUZZ_CORPUS))

# ── Lint / Format (C) ───────────────────────────────────────────────
#
# Three checks, none of which builds anything: the sources' formatting, East's
# own rules for C, and clang-tidy's bug-finding checks
# (docs/conventions/EAST_C_INTEROP.md). The compiler holds the rest: `make
# build` fails on a warning.
#
# Formatting uses the LLVM clang-format binary, installed via `uv tool install
# clang-format` (a PyPI wrapper that ships the binary). Lives in uv's
# tool dir (~/.local/share/uv/tools/clang-format), separate from any
# project venv.
#
# CLANG_FORMAT_VERSION pins the binary across devs + CI. Bump to refresh.

CLANG_FORMAT_VERSION := 18.1.8

# Files to lint/format — all .c, .cc and .h under packages/,
# excluding build dirs and FetchContent-vendored deps.
C_SOURCES := $(shell find packages -type f \( -name '*.c' -o -name '*.cc' -o -name '*.h' \) \
	-not -path '*/build*/*' \
	-not -path '*/_deps/*' \
	-not -path '*/node_modules/*' 2>/dev/null)

ensure-clang-format:
	@if ! uv tool list 2>/dev/null | grep -q "^clang-format "; then \
		echo "Installing clang-format $(CLANG_FORMAT_VERSION) via uv tool..."; \
		uv tool install clang-format==$(CLANG_FORMAT_VERSION); \
	fi

## Lint C sources: their formatting, East's rules for C and clang-tidy's
## checks (non-modifying).
lint: lint-format lint-sources lint-tidy

## Fail if any C source would be reformatted.
lint-format: ensure-clang-format
	@uv tool run clang-format --dry-run --Werror $(C_SOURCES)

## Hold the C and C++ sources to East's rules for C (scripts/lib/c-sources.mjs):
## no call the runtime has its own function for, no read of a field only a
## value's own code may touch, no two values compared by hand. Needs node.
lint-sources:
	@node ../../scripts/check-c-sources.mjs

# clang-tidy comes as clang-format does: a PyPI wheel of the LLVM binary, run
# through uv. CLANG_TIDY_VERSION pins it across devs + CI — the checks are
# named one by one in .clang-tidy, and a newer clang-tidy reads the same
# sources differently. Bump to refresh, and fix what the new one finds.
CLANG_TIDY_VERSION := 23.1.7

# Configured for its compile commands alone, and never built: the C runtime,
# std and the CLI, whatever the build directory beside it was configured with.
TIDY_DIR := build-tidy

## Hold east-c's own C sources to clang-tidy's bug-finding checks
## (.clang-tidy), each as the build compiles it. Needs cmake, uv and node.
lint-tidy:
	@mkdir -p $(TIDY_DIR)
	@cmake -S . -B $(TIDY_DIR) $(CMAKE_GEN) -DCMAKE_EXPORT_COMPILE_COMMANDS=ON > $(TIDY_DIR)/configure.log 2>&1 \
		|| { cat $(TIDY_DIR)/configure.log; exit 1; }
	@node ../../scripts/run-clang-tidy.mjs $(TIDY_DIR) -- uv tool run --from clang-tidy==$(CLANG_TIDY_VERSION) clang-tidy

## Apply clang-format in place to all C sources.
format: ensure-clang-format
	@uv tool run clang-format -i $(C_SOURCES)

## Show available targets
help:
	@echo "east-c (C runtime)"
	@echo ""
	@echo "  build          - Build native C libraries (cmake); a compiler warning fails it (EAST_C_WERROR=OFF builds past one); EAST_C_DATASCIENCE=ON adds east-c-datascience, EAST_C_LLM=ON east-c-llm"
	@echo "  fetch-ortools  - Fetch the pinned OR-Tools release east-c-datascience links (build-deps/or-tools)"
	@echo "  fetch-libtorch - Fetch the pinned libtorch release its neural networks run on (build-deps/libtorch)"
	@echo "  fetch-llama    - Fetch and build the pinned llama.cpp east-c-llm runs on (build-deps/llama.cpp)"
	@echo "  rebuild        - Clean and rebuild"
	@echo "  clean          - Remove build directory"
	@echo "  install-cli    - Install east-c CLI to ~/.local/bin"
	@echo ""
	@echo "  unit           - Run the ctest gates (no exported IR needed)"
	@echo "  test-east-c    - Run east-c compliance tests"
	@echo "  test-east-c-std - Run east-c-std compliance tests"
	@echo "  test-east-c-datascience - Run the data-science suites east-c-datascience implements"
	@echo "  test-east-c-llm - Run the inference suite east-c-llm implements"
	@echo "  test-all       - Run all compliance tests"
	@echo "  bench-cli      - Interpreter, dict-output and paged-read benchmarks (needs a built libs/east)"
	@echo "  gen-builtin-arity - Regenerate the builtin argument-count table (needs a built libs/east)"
	@echo "  gen-case-map   - Regenerate the case-mapping table from Node's Unicode"
	@echo ""
	@echo "  leak-check     - Run memory leak checks (east-c core)"
	@echo "  leak-check-std - Run std memory leak checks"
	@echo "  leak-check-all - Run all memory leak checks"
	@echo "  fuzz           - Fuzz what a patch unit reads with libFuzzer under ASan (needs clang; FUZZ_SECONDS=60)"
	@echo ""
	@echo "  lint           - lint-format, lint-sources and lint-tidy"
	@echo "  lint-format    - clang-format --dry-run on all .c/.cc/.h sources"
	@echo "  lint-sources   - East's rules for C over the sources (needs node; docs/conventions/EAST_C_INTEROP.md)"
	@echo "  lint-tidy      - clang-tidy's bug-finding checks (.clang-tidy) over the C sources (needs cmake, uv, node)"
	@echo "  format         - clang-format -i (modifies files in place)"
