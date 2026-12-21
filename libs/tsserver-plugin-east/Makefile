# tsserver-plugin-east — East diagnostics as a TypeScript language service plugin
# Dependencies are managed by pnpm from the monorepo root.

.PHONY: build test lint clean help

## Build the package
build:
	pnpm run build

## Run tests (builds first)
test:
	pnpm run test

## Run linter: the repo's root config, eslint.config.mjs. Builds first: the
## East rules the config loads, east-diagnostics and then the eslint plugin.
lint:
	pnpm --filter @elaraai/east-diagnostics --filter @elaraai/eslint-plugin-east run build
	pnpm run lint

## Clean build artifacts
clean:
	rm -rf ./dist

## Show available targets
help:
	@echo "tsserver-plugin-east"
	@echo ""
	@echo "  build  - bundle dist/index.cjs"
	@echo "  test   - build + smoke tests"
	@echo "  lint   - run linter (builds the rules first)"
	@echo "  clean  - remove dist"
