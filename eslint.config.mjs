// The lint of what no lib's own config reaches: the repo's release scripts
// (scripts/) and the tooling packages, which are the East rules themselves
// (east-diagnostics), their eslint and tsserver surfaces, the agent plugins
// and the project scaffolder (create).
//
// Each tooling package's `lint` script is `eslint .`, run in its own folder:
// eslint finds this file from there, and lints that folder alone. The root's
// `lint:scripts` lints scripts/. `make lint` at the root runs them all.
//
// A lib with a config of its own (east, e3, east-node, east-web, east-ui,
// east-py-datascience) is linted by that one, never by this.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from '@typescript-eslint/eslint-plugin';
import tsparser from '@typescript-eslint/parser';
import headers from 'eslint-plugin-headers';
import east, { hostValueRules } from '@elaraai/eslint-plugin-east';

/** The packages written in TypeScript, each typed by its own `tsconfig.json`. */
const typescript = [
  'libs/east-diagnostics/**/*.ts',
  'libs/eslint-plugin-east/**/*.ts',
  'libs/east-plugin/**/*.ts',
  'libs/east-claude-plugin/**/*.ts',
  'libs/east-codex-plugin/**/*.ts',
  'libs/create/packages/**/*.ts',
];

/** Their tests, where a promise is the test runner's to wait on. */
const tests = ['libs/*/test/**/*.ts', 'libs/create/packages/*/src/**/*.spec.ts'];

/** Plain JavaScript run by Node: the release scripts, and the packages' build and entry scripts. */
const javascript = [
  'eslint.config.mjs',
  'scripts/**/*.mjs',
  'libs/tsserver-plugin-east/**/*.mjs',
  'libs/create/packages/**/*.mjs',
];

/** The packages whose files carry the licence header. The agent plugins, the
 * scaffolder and the release scripts carry none, or another wording: what they
 * should say is not this config's to decide. */
const headed = [
  'libs/east-diagnostics/**/*.ts',
  'libs/eslint-plugin-east/**/*.ts',
  'libs/tsserver-plugin-east/**/*.mjs',
];

const typed = {
  parser: tsparser,
  // Each file by the nearest tsconfig.json above it
  parserOptions: { project: true, tsconfigRootDir: import.meta.dirname },
};

const sourceRules = {
  ...tseslint.configs.recommended.rules,
  '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
  '@typescript-eslint/no-unnecessary-type-constraint': 'off',
  '@typescript-eslint/no-floating-promises': 'error',
  '@typescript-eslint/require-await': 'error',
  '@typescript-eslint/no-misused-promises': 'error',
  // A promise returned unawaited from inside `try` escapes its `catch`, and
  // inside `try`/`finally` it has no handler until the `finally` completes: a
  // rejection there is unhandled, and Node ends the process.
  '@typescript-eslint/return-await': ['error', 'error-handling-correctness-only'],
};

export default [
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      // What the rules' own tests lint: wrong on purpose
      '**/test-fixtures/**',
      // A scaffolded project's sources, linted by the config each template carries
      'libs/create/templates/**',
      // The assembled plugins: build output, never committed
      'libs/east-plugin/marketplace/**',
      // Scripts an eval copies into the project it scaffolds, typed against that project
      'libs/east-plugin/evals/**',
    ],
  },
  {
    files: typescript,
    languageOptions: typed,
    plugins: { '@typescript-eslint': tseslint, east },
    rules: {
      ...sourceRules,
      // East values through East (docs/conventions/EAST_TS_INTEROP.md §11).
      // The rules read a value's type, so `any` is refused beside them: a
      // value typed `any` is one no rule can see.
      'east/east-rules': ['error', { only: hostValueRules }],
    },
  },
  {
    files: tests,
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^[$_]', varsIgnorePattern: '^[$_]' }],
      '@typescript-eslint/no-floating-promises': 'off',
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-misused-promises': 'off',
    },
  },
  {
    files: javascript,
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: globals.node },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
    },
  },
  {
    files: headed,
    plugins: { headers },
    rules: {
      'headers/header-format': ['error', {
        source: 'string',
        content: 'Copyright (c) 2025 Elara AI Pty Ltd\nDual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.',
      }],
    },
  },
];
