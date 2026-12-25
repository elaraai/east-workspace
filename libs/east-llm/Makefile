# east-llm — language models from East (TypeScript definitions)
# The runtimes are libs/east-py/packages/east-py-llm and
# libs/east-c/packages/east-c-llm, beside their own.
# Dependencies are managed by pnpm from the monorepo root.

# The checkout's paths: where the suites are exported to (EAST_LLM_IR_DIR)
include ../../paths.mk

.PHONY: build test test-export lint clean help

## Build the project: every package, in dependency order
build:
	pnpm -r --filter='./packages/*' run build

## Run all tests (builds first)
test:
	pnpm -r --filter='./packages/*' run build
	pnpm -r --filter='./packages/*' run test

## Export the shared suites to EAST_LLM_IR_DIR, this checkout's tmp/east-llm,
## for east-py-llm and east-c-llm to replay
test-export:
	pnpm --filter @elaraai/east-llm run test:export

## Run linter (builds first: the East rules the lint runs, east-diagnostics and
## then the eslint plugin that loads them from its dist, and the packages)
lint:
	pnpm --filter @elaraai/east-diagnostics --filter @elaraai/eslint-plugin-east run build
	pnpm -r --filter='./packages/*' run build
	pnpm -r --filter='./packages/*' run lint

## Clean build artifacts
clean:
	rm -rf packages/*/dist/
	rm -rf packages/*/.package/

## Show available targets
help:
	@echo "east-llm (language models from East: TypeScript definitions)"
	@echo ""
	@echo "  build        - Build the project"
	@echo "  test         - Run all tests"
	@echo "  test-export  - Export the shared suites, for east-py-llm and east-c-llm to replay"
	@echo "  lint         - Run linter"
	@echo "  clean        - Clean build artifacts"
	@echo ""
	@echo "Dependencies are managed by pnpm from the monorepo root."
