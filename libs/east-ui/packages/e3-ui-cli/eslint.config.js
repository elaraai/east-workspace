import tseslint from '@typescript-eslint/eslint-plugin';
import tsparser from '@typescript-eslint/parser';
import headers from 'eslint-plugin-headers';
import east, { hostValueRules } from '@elaraai/eslint-plugin-east';

const AGPL_HEADER = 'Copyright (c) 2025 Elara AI Pty Ltd\nDual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.';

export default [
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**']
  },
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        project: './tsconfig.json'
      }
    },
    plugins: {
      '@typescript-eslint': tseslint,
      'headers': headers
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      // `any` is refused, here and in the app and the specs' fixtures below
      // (docs/conventions/EAST_TS_INTEROP.md §11): the East rules read a
      // value's type, and one typed `any` is one they cannot see.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { 'argsIgnorePattern': '^_', 'varsIgnorePattern': '^_' }],
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-unnecessary-type-constraint': 'off',
      '@typescript-eslint/no-floating-promises': 'off',
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-misused-promises': 'off',
      'headers/header-format': ['error', {
        source: 'string',
        content: AGPL_HEADER
      }]
    }
  },
  // East values through East (docs/conventions/EAST_TS_INTEROP.md §11): East's own
  // rules over host code that builds or reads East values, in the sources and the
  // specs beside them — none built or cast by hand, none printed, parsed, compared
  // or dispatched on as plain JavaScript — as e3 and the UI libraries run them.
  // They read types, from the project the block above parses with.
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    plugins: { east },
    rules: {
      'east/east-rules': ['error', { only: hostValueRules }]
    }
  },
  {
    // The prebuilt browser app (`app/`) is AGPL source too: the header, on
    // its entry and on its Vite config, which no project holds.
    files: ['app/**/*.ts', 'app/**/*.tsx'],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        ecmaFeatures: { jsx: true }
      }
    },
    plugins: {
      '@typescript-eslint': tseslint,
      'headers': headers
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'headers/header-format': ['error', {
        source: 'string',
        content: AGPL_HEADER
      }]
    }
  },
  {
    // The app decodes the payload it draws: the East rules, with the types of
    // the project its build checks it by (`tsc -p app/tsconfig.json`).
    files: ['app/**/*.tsx'],
    languageOptions: {
      parserOptions: {
        project: './app/tsconfig.json'
      }
    },
    plugins: { east },
    rules: {
      'east/east-rules': ['error', { only: hostValueRules }]
    }
  },
  {
    // The specs' fixtures are what a project writes — a component, a ui() task,
    // a folder of them — loaded by path as the CLI loads a project's. The East
    // rules, with the types of the project the build checks them by
    // (`tsc -p test/tsconfig.json`).
    files: ['test/**/*.ts', 'test/**/*.tsx'],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        project: './test/tsconfig.json',
        ecmaFeatures: { jsx: true }
      }
    },
    plugins: { '@typescript-eslint': tseslint, east },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'east/east-rules': ['error', { only: hostValueRules }]
    }
  }
];
