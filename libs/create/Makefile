# create — the npm create initializers (scaffold-core, create-east, create-e3)
# Dependencies are managed by pnpm from the monorepo root.

.PHONY: build test lint clean help

## Build every package, in dependency order
build:
	pnpm -r --filter='./packages/*' run build

## Run every package's tests (builds first)
test: build
	pnpm -r --filter='./packages/*' run test

## Run every package's linter: the repo's root config, eslint.config.mjs.
## Builds first: the East rules the lint runs, east-diagnostics and then the
## eslint plugin that loads them from its dist, and the packages.
lint:
	pnpm --filter @elaraai/east-diagnostics --filter @elaraai/eslint-plugin-east run build
	pnpm -r --filter='./packages/*' run build
	pnpm -r --filter='./packages/*' run lint

## Clean build artifacts
clean:
	rm -rf packages/*/dist

## Show available targets
help:
	@echo "create (the npm create initializers)"
	@echo ""
	@echo "  build  - Build scaffold-core, create-east and create-e3"
	@echo "  test   - Run their tests (builds first)"
	@echo "  lint   - Run their linters"
	@echo "  clean  - Clean build artifacts"
	@echo ""
	@echo "Dependencies are managed by pnpm from the monorepo root."
	@echo "Run 'pnpm install' from the workspace root to install deps."
