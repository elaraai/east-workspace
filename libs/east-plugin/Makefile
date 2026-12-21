.PHONY: build index package test lint help
build:
	pnpm run build
## Lint with the repo's root config, eslint.config.mjs. Builds first: the East
## rules the lint runs, east-diagnostics and then the eslint plugin that loads
## them from its dist, and this package
lint:
	pnpm --filter @elaraai/east-diagnostics --filter @elaraai/eslint-plugin-east run build
	pnpm run build
	pnpm run lint
index:
	pnpm run generate-index
## Assemble both plugins as the hosts install them, under marketplace/ (a local
## marketplace): this package built first, since the hosts' bundles inline its dist
package:
	pnpm run build
	pnpm --filter @elaraai/east-claude-plugin run bundle
	pnpm --filter @elaraai/east-codex-plugin run bundle
	pnpm run package
test:
	pnpm test
help:
	@echo "Shared East plugin runtime: build, index, package (build, bundle both hosts, assemble both plugins under marketplace/), test, lint"
