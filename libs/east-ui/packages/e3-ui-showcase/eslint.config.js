import tseslint from '@typescript-eslint/eslint-plugin';
import tsparser from '@typescript-eslint/parser';
import east, { hostValueRules } from '@elaraai/eslint-plugin-east';

export default [
  {
    ignores: ['dist/**', 'node_modules/**']
  },
  {
    files: ['**/*.ts'],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        project: './tsconfig.json'
      }
    },
    plugins: {
      '@typescript-eslint': tseslint,
      'east': east
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      // `any` is refused (docs/conventions/EAST_TS_INTEROP.md §11): the East
      // rules below read a value's type, and one typed `any` is one they cannot see.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['warn', { 'argsIgnorePattern': '^[$_]', 'varsIgnorePattern': '^[$_]' }],
      '@typescript-eslint/explicit-function-return-type': 'off',
      'no-console': 'off',
      // East values through East (docs/conventions/EAST_TS_INTEROP.md §11): East's own
      // rules over host code that builds or reads East values — none built or cast by
      // hand, none printed, parsed, compared or dispatched on as plain JavaScript — as
      // e3 and the UI libraries run them. They read types, from the project above.
      'east/east-rules': ['error', { only: hostValueRules }]
    }
  }
];
