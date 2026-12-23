import tseslint from '@typescript-eslint/eslint-plugin';
import tsparser from '@typescript-eslint/parser';
import headers from 'eslint-plugin-headers';
import reactHooks from 'eslint-plugin-react-hooks';
import east, { hostValueRules } from '@elaraai/eslint-plugin-east';
import browserFloor from '../../../east/eslint/browser-floor.js';
import inlinePlaces from '../east-ui-components/eslint/inline-places.js';
import recipeStyles from '../east-ui-components/eslint/recipe-styles.js';
import { ONLY_SOLID_ICONS } from '../east-ui-components/eslint/icon-set.js';
import { NO_MODAL_MODULES, NO_MODAL_SYNTAX } from '../east-ui-components/eslint/no-modals.js';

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

// The harnesses beside the source: the snapshot page and the standalone
// export, each a Vite entry, what it draws and its Vite config.
const HARNESSES = ['snapshot/**/*.ts', 'snapshot/**/*.tsx', 'standalone-export/**/*.ts', 'standalone-export/**/*.tsx'];

// One formatter for every component (#850): numbers and dates print through
// @elaraai/east-ui-components' shared formatters — in the app's locale, dates in UTC. These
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

// The Plan renderer (#1177) derives over production row counts. A spread into
// a call — `Math.max(...xs)`, `out.push(...xs)`, `new Set(...xs)` — passes
// every element as a separate ARGUMENT, and past the engine's argument limit
// (~125,000 on Node 22) it throws RangeError: a big band crashed the canvas
// (#810). Array and object literals (`[...xs]`, `{...o}`) have no such limit
// and stay allowed. The selectors are ESLint's AST syntax: a `...` spread
// directly inside a function / constructor call.
const PLAN_NO_SPREAD = [
  {
    selector: 'CallExpression > SpreadElement',
    message: 'No spread into a call under src/plan/ — it throws RangeError past ~125,000 elements (#810). Use maxOf / minOf / appendAll from src/plan/reductions.ts.'
  },
  {
    selector: 'NewExpression > SpreadElement',
    message: 'No spread into a constructor call under src/plan/ — it throws RangeError past ~125,000 elements (#810). Build the arguments with a loop.'
  }
];

// The Sheet renderer (#1179) derives over production row counts too (#859):
// the same guard.
const SHEET_NO_SPREAD = [
  {
    selector: 'CallExpression > SpreadElement',
    message: 'No spread into a call under src/sheet/ — it throws RangeError past ~125,000 elements (#859). Push in a loop.'
  },
  {
    selector: 'NewExpression > SpreadElement',
    message: 'No spread into a constructor call under src/sheet/ — it throws RangeError past ~125,000 elements (#859). Build the arguments with a loop.'
  }
];

// A test reads, pages, saves and calls on e3 itself (#1375, #1380), never a
// stand-in that answers at once and says what the test wrote. These are the
// stand-ins the tests once held, each refused in a test or a test's helper and
// named with what replaces it: the e3-web harness. The in-memory APIs stay in
// the source, for the snapshot tool and hosts with no server.
const HARNESS = 'the e3-web harness (src/e3-web.test-utils.ts, src/e3-web-mount.test-utils.tsx, test/fixtures/e3.ts)';
const NO_STAND_INS = [
  {
    selector: 'Identifier[name=/^createInMemory(Record|Function)Api$/]',
    message: `The in-memory record and function APIs serve the snapshot tool and hosts with no server, never a test: a test reads and writes records and calls functions on e3 itself, through ${HARNESS} (#1380).`
  },
  {
    selector: "CallExpression[callee.object.name='vi'][callee.property.name=/^(mock|doMock)$/][arguments.0.value='@elaraai/e3-api-client']",
    message: `A test does not mock e3's client: its requests go to e3 itself through ${HARNESS}, and a fault is one at that fetch (h.e3.hold, h.e3.fail) (#1380).`
  },
  {
    selector: "CallExpression[callee.object.name='vi'][callee.property.name='stubGlobal'][arguments.0.value='fetch']",
    message: `A test does not stub the global fetch: its requests go to e3 through ${HARNESS}, whose fetch a fault is at (h.e3.fail), and the global one refuses every request (vitest.setup.ts) (#1380).`
  }
];

// This is a BROWSER renderer package. The bare '@elaraai/e3-ui' barrel
// re-exports ui(), which value-imports the Node-only '@elaraai/e3' (node:fs
// via sha256/export) and so drags node:fs into browser bundles (issue #99).
// The e3-free '@elaraai/e3-ui/internal' entry exposes the same factories and
// types for renderers — always import from there.
const E3_UI_BARREL = {
  name: '@elaraai/e3-ui',
  message: "Import from '@elaraai/e3-ui/internal' instead — the bare '@elaraai/e3-ui' barrel pulls Node-only '@elaraai/e3' (node:fs) into the browser bundle (issue #99)."
};

// No dialogs and no modals of any kind (libs/east-ui/CLAUDE.md › No dialogs):
// east-ui-components' eslint/no-modals.js lists what is refused — a dialog or
// a modal by name from any module, drawn or written here, the <dialog>
// element, a `modal` overlay, and the packages that draw one — and ESLint's
// `no-alert` refuses the browser's own beside them. Every
// `no-restricted-syntax` list below carries NO_MODAL_SYNTAX, since a later
// block replaces a rule's options.
//
// And no popover built by hand. An anchored edit, form or picker is
// SliceEditPopover; a confirmation before a destructive or irreversible act
// is ConfirmPopover with ConfirmSentence (src/shared/library-frame.tsx); a
// name asked for is NamePopover (src/shared/name-popover.tsx). Chakra's
// `Popover` is imported only by the files of RAW_POPOVER_FILES, each listed
// with what it draws. A file joins that list with what it draws and why no
// shared part draws it, never to get past the rule.
const RAW_POPOVER = {
  name: '@chakra-ui/react',
  importNames: ['Popover'],
  message: "No popover built by hand: an anchored edit, form or picker is SliceEditPopover (@elaraai/east-ui-components), a confirmation is ConfirmPopover with ConfirmSentence (src/shared/library-frame.tsx), and a name asked for is NamePopover (src/shared/name-popover.tsx). Chakra's Popover is imported only by the files eslint.config.js lists in RAW_POPOVER_FILES — see docs/conventions/EAST_UI_DESIGN_GATE.md."
};
const RAW_POPOVER_FILES = [
  // The app's own popover body on a drawn element of the Plan's canvas: hung
  // from the element's rect, beside its hover card and its tooltip.
  'src/plan/root/overlays.tsx',
  // A table cell's typing field on a narrow canvas, floated over its cell:
  // the field alone, written as it is left, with no form around it.
  'src/plan/rows/TableRow.tsx',
  // A variant cell's list of cases: a listbox under its trigger, the keyboard
  // staying on the trigger, with no head, body or foot to it. Its struct form
  // and its calculator are SliceEditPopover.
  'src/sheet/cells/VariantEditor.tsx'
];

// One icon set (libs/east-ui/app_design_system/README.md › Icons): Font
// Awesome 6 Free, solid only. east-ui-components' eslint/icon-set.js lists
// Font Awesome's other styles and the other icon sets, each refused where it
// is imported. Every `no-restricted-imports` below carries REFUSED_MODULES,
// since a later block replaces a rule's options.
const REFUSED_MODULES = [...NO_MODAL_MODULES, ...ONLY_SOLID_ICONS];

// What a component draws is styled by its slot recipe (`east-ui/recipe-styles`,
// east-ui-components' eslint/recipe-styles.js): no Chakra style prop on an
// element, and no `css` object written in place. A new file holds none.
//
// A file below was written before the recipes and holds some still: the task
// and dataset previews, the Decide loop and the Ontology, 1,087 between them.
// Every builder holds none. A file's number is how many it holds, and it is
// a ceiling: at it the file passes; one more fails; and one fewer fails too,
// until the number here is lowered to match, so a ceiling only ever goes
// down and is removed at none. No file is added to this list, and no number
// in it is raised.
const RECIPE_STYLE_CEILINGS = {
  'src/components/DatasetPreview.tsx': 25,
  'src/components/DataTaskPreview.tsx': 13,
  'src/components/EastValueViewer.tsx': 102,
  'src/components/InputPreview.tsx': 15,
  'src/components/PagedDatasetPreview.tsx': 27,
  'src/components/StatusDisplay.tsx': 51,
  'src/components/TaskPreview.tsx': 16,
  'src/components/UITaskPreview.tsx': 4,
  'src/decision/facets.tsx': 201,
  'src/decision/journal.tsx': 43,
  'src/decision/lever-editor.tsx': 15,
  'src/decision/queue.tsx': 69,
  'src/ontology/index.tsx': 106,
  'src/ontology/NodePropertiesDrawer.tsx': 65,
  'src/ontology/OntologyEdge.tsx': 14,
  'src/ontology/OntologyNode.tsx': 67,
  'src/ontology/OntologyTable.tsx': 254
};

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
      // A place a renderer works out goes through `style`, never a Chakra style prop (#1440); every other style is
      // its slot recipe's.
      'east-ui': { rules: { 'inline-places': inlinePlaces, 'recipe-styles': recipeStyles } }
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      // `any` is refused, here and in the tests, the tools and the harnesses
      // below (docs/conventions/EAST_TS_INTEROP.md §11): the East rules read a
      // value's type, and one typed `any` is one they cannot see.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { 'argsIgnorePattern': '^_', 'varsIgnorePattern': '^_' }],
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-unnecessary-type-constraint': 'off',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'east/east-rules': EAST_HOST_VALUES,
      'east-ui/inline-places': 'error',
      'east-ui/recipe-styles': ['error', { ceilings: RECIPE_STYLE_CEILINGS }],
      'no-restricted-imports': ['error', { paths: [E3_UI_BARREL, RAW_POPOVER], patterns: REFUSED_MODULES }],
      'no-alert': 'error',
      'headers/header-format': LICENCE_HEADER,
      'no-restricted-syntax': ['error', ...NO_MODAL_SYNTAX, ...ONE_FORMATTER]
    }
  },
  {
    // The files that may import Chakra's Popover: the rule without that one path.
    files: RAW_POPOVER_FILES,
    rules: {
      'no-restricted-imports': ['error', { paths: [E3_UI_BARREL], patterns: REFUSED_MODULES }]
    }
  },
  {
    // A later block REPLACES a rule's options for the files it matches, so the
    // Plan's list carries the modal and formatter guards as well as its own (#810).
    files: ['src/plan/**/*.ts', 'src/plan/**/*.tsx'],
    ignores: TESTS,
    rules: {
      'no-restricted-syntax': ['error', ...NO_MODAL_SYNTAX, ...ONE_FORMATTER, ...PLAN_NO_SPREAD]
    }
  },
  {
    // The Sheet's own block, carrying the modal and formatter guards as well as its own (#859).
    files: ['src/sheet/**/*.ts', 'src/sheet/**/*.tsx'],
    ignores: TESTS,
    rules: {
      'no-restricted-syntax': ['error', ...NO_MODAL_SYNTAX, ...ONE_FORMATTER, ...SHEET_NO_SPREAD]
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
      'east/east-rules': EAST_HOST_VALUES,
      'no-restricted-syntax': ['error', ...NO_STAND_INS]
    }
  },
  {
    // The package's tools — its probes and its snapshot script, and the build
    // and test configs beside the source — hold decoded East values too. They
    // type-check under the tests' project; the in-memory APIs are theirs to use.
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
    // The harnesses. Vite bundles them and no project type-checks them (the
    // snapshot's shim imports e3's sources by their paths), so the rules that
    // read types are not theirs yet. The rest are: the header, unused names,
    // the hooks' rules, one icon set and no modal.
    files: HARNESSES,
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
  }
];
