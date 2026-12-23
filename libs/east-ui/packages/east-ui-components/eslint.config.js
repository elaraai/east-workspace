import tseslint from '@typescript-eslint/eslint-plugin';
import tsparser from '@typescript-eslint/parser';
import headers from 'eslint-plugin-headers';
import reactHooks from 'eslint-plugin-react-hooks';
import east, { hostValueRules } from '@elaraai/eslint-plugin-east';
import browserFloor from '../../../east/eslint/browser-floor.js';
import inlinePlaces from './eslint/inline-places.js';
import { ONLY_SOLID_ICONS } from './eslint/icon-set.js';
import { NO_MODAL_MODULES, NO_MODAL_SYNTAX } from './eslint/no-modals.js';

// East values through East (#963): source and tests run the rules over host code
// that builds or holds East values. The IR-authoring rules are for East programs,
// and where this package builds one (a handle builder, a test's helper) it is the
// library those rules are written for, as east-ui's factories are. The tests
// type-check under their own project, and the renderer's own rules below skip
// them, as they always have.
const EAST_HOST_VALUES = ['error', { only: hostValueRules }];
const TESTS = ['**/*.test.ts', '**/*.test.tsx', '**/*.test-utils.ts', '**/*.test-utils.tsx'];

// The licence header every source file opens with.
const LICENCE_HEADER = ['error', {
  source: 'string',
  content: 'Copyright (c) 2025 Elara AI Pty Ltd\nDual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.'
}];

// One formatter for every component (#850): numbers and dates print through
// src/format/ — in the app's locale, dates in UTC. These
// selectors are its drift guard: a direct Intl formatter, a toLocale* call, a
// local-time Date getter or setter, or a local-time Date constructor fails
// lint. (ESLint's AST selector syntax; the UTC methods — getUTCHours,
// setUTCDate — toLocaleUpperCase and an Intl.Segmenter, which splits text into
// its graphemes and formats nothing, stay allowed.)
const ONE_FORMATTER = [
  {
    selector: "NewExpression[callee.object.name='Intl'][callee.property.name!='Segmenter']",
    message: 'Format numbers and dates through the shared formatters (#850) — useFormatters() in a component, a Formatters parameter elsewhere — never a direct Intl formatter.'
  },
  {
    selector: "CallExpression[callee.object.name='Intl']",
    message: 'Format numbers and dates through the shared formatters (#850) — useFormatters() in a component, a Formatters parameter elsewhere — never a direct Intl formatter.'
  },
  {
    selector: "CallExpression[callee.property.name=/^toLocale(String|DateString|TimeString)$/]",
    message: "toLocaleString / toLocaleDateString / toLocaleTimeString print in the runtime's locale and the viewer's timezone. Use the shared formatters (#850)."
  },
  {
    selector: "CallExpression[callee.property.name=/^(get|set)(FullYear|Month|Date|Day|Hours|Minutes|Seconds|Milliseconds)$/]",
    message: "A local-time Date getter or setter reads the viewer's timezone, and an East DateTime is a UTC instant. Use the UTC method (getUTCHours, setUTCDate, …) or the shared formatters (#850)."
  },
  {
    selector: "NewExpression[callee.name='Date'][arguments.length>1]",
    message: 'new Date(y, m, …) builds a LOCAL-time date, and an East DateTime is a UTC instant. Use new Date(Date.UTC(y, m, …)) (#850).'
  }
];

// The paged canvases' shared parts — the window ledger and the residency
// policy, the Plan's and the Sheet's (both e3-ui-components' now, #1177,
// #1179) — derive over production row counts. A spread into a call — `Math.max(...xs)`,
// `out.push(...xs)`, `new Set(...xs)` — passes every element as a separate
// ARGUMENT, and past the engine's argument limit (~125,000 on Node 22) it
// throws RangeError: a big band crashed the Plan's canvas (#810). Array and
// object literals (`[...xs]`, `{...o}`) have no such limit and stay allowed.
// The selectors are ESLint's AST syntax: a `...` spread directly inside a
// function / constructor call.
const PAGING_NO_SPREAD = [
  {
    selector: 'CallExpression > SpreadElement',
    message: 'No spread into a call in a paged canvas\'s shared parts — it throws RangeError past ~125,000 elements (#810). Loop instead.'
  },
  {
    selector: 'NewExpression > SpreadElement',
    message: 'No spread into a constructor call in a paged canvas\'s shared parts — it throws RangeError past ~125,000 elements (#810). Build the arguments with a loop.'
  }
];

// No dialogs and no modals of any kind (libs/east-ui/CLAUDE.md › No dialogs).
// A confirmation before a destructive or irreversible act, and a form that
// makes or names something — a new page, a template, a cohort — are each the
// edit popover (SliceEditPopover) hanging from the control that starts it.
// ./eslint/no-modals.js lists what is refused: a dialog or a modal by name
// from any module, drawn or written here, the <dialog> element, a `modal`
// overlay, and the packages that draw one; ESLint's `no-alert` refuses the
// browser's own beside them. Every `no-restricted-syntax` list below carries
// NO_MODAL_SYNTAX, since a later block replaces a rule's options.
//
// And no popover built by hand. An anchored edit, form or picker is
// SliceEditPopover (src/slice/edit), which every builder shares; an app's own
// popover is east-ui's <Popover>. Chakra's `Popover` is imported only by the
// files of RAW_POPOVER_FILES: the shared popovers themselves, and two
// components' own. A file joins that list with what it draws and why
// neither shared part draws it, never to get past the rule.
const RAW_POPOVER = {
  name: '@chakra-ui/react',
  importNames: ['Popover'],
  message: "No popover built by hand: an anchored edit, form or picker is SliceEditPopover (src/slice/edit), and an app's own popover is east-ui's <Popover> (src/overlays/popover). Chakra's Popover is imported only by the files eslint.config.js lists in RAW_POPOVER_FILES — see docs/conventions/EAST_UI_DESIGN_GATE.md."
};
const RAW_POPOVER_FILES = [
  // The shared popovers themselves.
  'src/slice/edit/index.tsx', // SliceEditPopover
  'src/overlays/popover/index.tsx', // east-ui's <Popover>
  'src/overlays/toggle-tip/index.tsx', // east-ui's <ToggleTip>
  'src/overlays/tooltip/index.tsx', // east-ui's <Tooltip>
  // A component's own, anchored to what the component draws.
  'src/collections/deck/index.tsx', // a Deck card's view, hung from the card's own rect
  'src/collections/matrix/index.tsx' // a Matrix cell's popover body
];
// One icon set (libs/east-ui/app_design_system/README.md › Icons): Font
// Awesome 6 Free, solid only. ./eslint/icon-set.js lists Font Awesome's other
// styles and the other icon sets, each refused where it is imported. Every
// `no-restricted-imports` below carries REFUSED_MODULES, since a later block
// replaces a rule's options.
const REFUSED_MODULES = [...NO_MODAL_MODULES, ...ONLY_SOLID_ICONS];
const NO_MODAL_IMPORTS = ['error', { paths: [RAW_POPOVER], patterns: REFUSED_MODULES }];

export default [
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**']
  },
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: TESTS,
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
      'headers': headers,
      'react-hooks': reactHooks,
      'east': east,
      // A place a renderer works out goes through `style`, never a Chakra style prop (#1440).
      'east-ui': { rules: { 'inline-places': inlinePlaces } }
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      // `any` is refused, here and in the tests, the tools, the snapshot
      // harness and the dev page below (docs/conventions/EAST_TS_INTEROP.md
      // §11): the East rules read a value's type, and one typed `any` is one
      // they cannot see.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { 'argsIgnorePattern': '^_', 'varsIgnorePattern': '^_' }],
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-unnecessary-type-constraint': 'off',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'east/east-rules': EAST_HOST_VALUES,
      'east-ui/inline-places': 'error',
      'no-restricted-imports': NO_MODAL_IMPORTS,
      'no-restricted-syntax': ['error', ...NO_MODAL_SYNTAX],
      'no-alert': 'error',
      'headers/header-format': LICENCE_HEADER
    }
  },
  {
    // The files that may import Chakra's Popover: the rule without that one path.
    files: RAW_POPOVER_FILES,
    rules: {
      'no-restricted-imports': ['error', { patterns: REFUSED_MODULES }]
    }
  },
  {
    // Everything but the formatter module itself formats through it (#850).
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['src/format/**', ...TESTS],
    rules: {
      'no-restricted-syntax': ['error', ...NO_MODAL_SYNTAX, ...ONE_FORMATTER]
    }
  },
  {
    // A later block REPLACES a rule's options for the files it matches, so the
    // paged canvases' shared parts carry the formatter guard as well as their own (#810).
    files: ['src/collections/window-ledger.ts', 'src/collections/window-residency.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...NO_MODAL_SYNTAX, ...ONE_FORMATTER, ...PAGING_NO_SPREAD]
    }
  },
  {
    // The renderers run in a browser, on iPhones back to iOS 16.4: their source names no built-in newer than ES2023
    // (docs/conventions/BROWSER_FLOOR.md). The rule reads types, from the project the source block parses with.
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: TESTS,
    plugins: { 'east-floor': { rules: { 'browser-floor': browserFloor } } },
    rules: { 'east-floor/browser-floor': 'error' }
  },
  {
    // The tests hold decoded East values: the host-value rules (#963).
    files: [...TESTS.map((glob) => `src/${glob}`), 'test/**/*.ts', 'test/**/*.tsx'],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        project: './tsconfig.typecheck.json',
        ecmaFeatures: {
          jsx: true
        }
      }
    },
    plugins: {
      '@typescript-eslint': tseslint,
      'east': east
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'east/east-rules': EAST_HOST_VALUES
    }
  },
  {
    // The package's tools — its probes and its snapshot script, and the build
    // and test configs beside the source — hold decoded East values too. They
    // type-check under the tests' project.
    files: ['scripts/**/*.ts', '*.ts'],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        project: './tsconfig.typecheck.json'
      }
    },
    plugins: {
      '@typescript-eslint': tseslint,
      'east': east
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'east/east-rules': EAST_HOST_VALUES
    }
  },
  {
    // The snapshot harness beside the source: a Vite entry and its config.
    // Vite bundles it and no project type-checks it, so the rules that read
    // types are not its yet. The rest are: the header, unused names, the
    // hooks' rules, one icon set and no modal.
    files: ['snapshot/**/*.ts', 'snapshot/**/*.tsx'],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        ecmaFeatures: {
          jsx: true
        }
      }
    },
    plugins: {
      '@typescript-eslint': tseslint,
      'headers': headers,
      'react-hooks': reactHooks
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { 'argsIgnorePattern': '^_', 'varsIgnorePattern': '^_' }],
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-restricted-imports': ['error', { patterns: REFUSED_MODULES }],
      'no-alert': 'error',
      'no-restricted-syntax': ['error', ...NO_MODAL_SYNTAX],
      'headers/header-format': LICENCE_HEADER
    }
  },
  {
    files: ['dev/**/*.ts', 'dev/**/*.tsx'],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        ecmaFeatures: {
          jsx: true
        }
      }
    },
    plugins: {
      '@typescript-eslint': tseslint,
      'react-hooks': reactHooks
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['warn', { 'argsIgnorePattern': '^[$_]', 'varsIgnorePattern': '^[$_]' }],
      '@typescript-eslint/explicit-function-return-type': 'off',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-console': 'off'
    }
  }
];
