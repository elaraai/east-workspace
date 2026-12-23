# east-diagnostics — East-aware diagnostic rules
# Dependencies are managed by pnpm from the monorepo root.

.PHONY: build test lint clean help

## Build the package
build:
	pnpm run build

## Run tests (builds first)
test:
	pnpm run test

## Run linter: the repo's root config, eslint.config.mjs. Builds first: this
## package, and the eslint plugin that loads its rules from this dist.
lint:
	pnpm --filter @elaraai/east-diagnostics --filter @elaraai/eslint-plugin-east run build
	pnpm run lint

## Clean build artifacts
clean:
	rm -rf ./dist

## Show available targets
help:
	@echo "east-diagnostics"
	@echo ""
	@echo "  build  - Build the package"
	@echo "  test   - Run tests"
	@echo "  lint   - Run linter (builds first)"
	@echo "  clean  - Clean build artifacts"
