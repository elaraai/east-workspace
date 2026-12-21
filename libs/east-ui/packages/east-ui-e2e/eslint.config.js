import tseslint from '@typescript-eslint/eslint-plugin';
import tsparser from '@typescript-eslint/parser';
import reactHooks from 'eslint-plugin-react-hooks';
import east, { hostValueRules } from '@elaraai/eslint-plugin-east';

export default [
  {
    ignores: ['dist/**', 'node_modules/**']
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        project: './tsconfig.json',
        ecmaFeatures: {
          jsx: true
        }
      }
    },
    plugins: {
      '@typescript-eslint': tseslint,
      'react-hooks': reactHooks,
      'east': east
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': ['warn', { 'argsIgnorePattern': '^[$_]', 'varsIgnorePattern': '^[$_]' }],
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      // East values through East (docs/conventions/EAST_TS_INTEROP.md §11): East's own
      // rules over host code that builds or reads East values — none built or cast by
      // hand, none printed, parsed, compared or dispatched on as plain JavaScript — as
      // e3 and the UI libraries run them. They read types, from the project above.
      'east/east-rules': ['error', { only: hostValueRules }]
    }
  }
];
