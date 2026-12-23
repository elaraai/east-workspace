// The lint of what no lib's own config reaches:
//
// - Every plain-JavaScript file in the repo, wherever it sits: the release
//   scripts (scripts/), a package's entry, build, bench and fixture scripts,
//   the lint configs and the rules written beside them, and the scripts of the
//   C and Python libs and of docker/, which have no eslint of their own. No
//   lib's config lints JavaScript, so a new script is linted from the day it
//   is written, with nothing to add anywhere.
// - The tooling packages' TypeScript: the East rules themselves
//   (east-diagnostics), their eslint and tsserver surfaces, the agent plugins
//   and the project scaffolder (create).
// - TypeScript that sits in no package, which `lint:js` names by its folder:
//   libs/east-ui/scripts.
//
// The root's `lint:js` lints the JavaScript, and that folder. Each tooling
// package's `lint` script is `eslint .`, run in its own folder: eslint finds
// this file from there, and lints that folder alone. `make lint` at the root
// runs them all.
//
// The TypeScript of a lib with a config of its own (east, e3, east-node,
// east-web, east-ui, east-py-datascience) is linted by that one, never by this.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from '@typescript-eslint/eslint-plugin';
import tsparser from '@typescript-eslint/parser';
import headers from 'eslint-plugin-headers';
import east, { hostValueRules } from '@elaraai/eslint-plugin-east';

/** The tooling libs written in TypeScript; create's packages sit a level down. */
const tooling = ['east-diagnostics', 'eslint-plugin-east', 'east-plugin', 'east-claude-plugin', 'east-codex-plugin'];

/** Their TypeScript, each package typed by its own `tsconfig.json`. */
const typescript = [...tooling.map((lib) => `libs/${lib}/**/*.ts`), 'libs/create/packages/**/*.ts'];

/** Their tests, where a promise is the test runner's to wait on. Theirs alone:
 * a block that names a rule of a plugin must match no file outside
 * `typescript`, where the plugin is given. */
const tests = [...tooling.map((lib) => `libs/${lib}/test/**/*.ts`), 'libs/create/packages/*/src/**/*.spec.ts'];

/** Plain JavaScript, all of it. Node runs it, but for `browser` below. */
const javascript = ['**/*.js', '**/*.mjs', '**/*.cjs'];

/** JavaScript a page runs: the scripts of the design proposals' own pages. */
const browser = ['libs/east-ui/docs/**/*.js'];

/** TypeScript at a lib's root, in no package: the two modules the east-ui
 * renderer packages' snapshot harnesses share. */
const shared = ['libs/east-ui/scripts/**/*.tsx', 'libs/east-ui/scripts/**/*.mts'];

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
      // What a build, a test run or an install leaves, none of it committed
      '**/dist/**',
      '**/node_modules/**',
      '**/build/**',
      '**/.build/**',
      '**/.package/**',
      '**/coverage/**',
      '**/.venv/**',
      'libs/east-plugin/marketplace/**',
      // What the rules' own tests lint: wrong on purpose
      'libs/east-diagnostics/test-fixtures/**',
      'libs/eslint-plugin-east/test-fixtures/**',
      // A scaffolded project's sources, linted by the config each template
      // carries; and the copy of them each initializer's build takes
      'libs/create/templates/**',
      'libs/create/packages/*/templates/**',
      // Scripts an eval copies into the project it scaffolds, typed against that project
      'libs/east-plugin/evals/**',
      // The design system as the design tool exports it, replaced whole when
      // it changes and never edited here; its script is the tool's bundle
      'libs/east-ui/app_design_system/**',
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
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
  },
  {
    files: browser,
    languageOptions: { globals: globals.browser },
  },
  {
    // No project of this config's types them (each renderer package's harness
    // imports them by path, and Vite bundles one of the two), so the rules
    // that read types are not theirs: the rest of the recommended set is.
    files: shared,
    languageOptions: { parser: tsparser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { '@typescript-eslint': tseslint },
    rules: {
      ...tseslint.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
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
