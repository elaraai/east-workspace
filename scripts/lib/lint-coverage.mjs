/**
 * Whether every code file is read by a lint.
 *
 * A lint holds only the files it reads, and each one here finds its own: a
 * package's `eslint .` reads what its config gives a rule to, the root's
 * `lint:js` every plain-JavaScript file, ruff every python file its config does
 * not exclude, and East's rules for C the sources under the C runtime's
 * packages. So a file in a folder no config names, in a package with no lint,
 * or of a kind its config's patterns miss is read by none, and nothing says
 * so: the lint passes, having never run on it.
 *
 * `scripts/check-lint-coverage.mjs` asks each lint what it reads, as the lint
 * itself decides it, and this holds git's list of code files to the answers: a
 * code file is read by a lint, or sits under a folder `PASSED_OVER` lists with
 * why. A file no lint reads fails the check. So does a listing nothing needs
 * any more, so the list stays what the repository is.
 *
 * "Read" is the least a lint can do: the file is given a rule. Which rules
 * each file is held to is the lints' own configs' to say, but for one: the
 * East value rules (`east/east-rules`, docs/conventions/EAST_TS_INTEROP.md
 * §11) know an East value by its TypeScript type, so they run only where a
 * lint reads a file with types. So each TypeScript file a lint reads is read
 * with types and held to them, or sits under a folder `WITHOUT_EAST_RULES`
 * lists with why. That list is held the same way: a listing nothing needs
 * fails.
 */

import { C_SOURCE_EXTENSIONS } from './c-sources.mjs';

/** This module, as the messages name it. */
const LIST_FILE = 'scripts/lib/lint-coverage.mjs';

/** The languages a lint is held to read, each by its files' extensions. */
export const LANGUAGES = [
  {
    id: 'script',
    name: 'TypeScript and JavaScript',
    extensions: ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'],
    how: 'give it a rule in its package\'s eslint config, or move it into a package whose lint reads it',
  },
  {
    id: 'python',
    name: 'Python',
    extensions: ['py', 'pyi'],
    how: 'ruff reads every python file its config (ruff.toml, libs/east-py/pyproject.toml) does not exclude',
  },
  {
    id: 'c',
    name: 'C and C++',
    extensions: C_SOURCE_EXTENSIONS,
    how: 'the C lints (make -C libs/east-c lint) read the sources under libs/east-c/packages',
  },
];

/**
 * Code no lint is configured for. The check counts it and holds it to
 * nothing: a kind leaves this list for `LANGUAGES` when a lint reads it.
 */
export const UNLINTED = [
  { name: 'Cython', extensions: ['pyx', 'pxd'] },
  { name: 'shell', extensions: ['sh'] },
];

/**
 * The code no lint reads, and why not. `path` is a folder, ending in `/`, or
 * one file, from the repository's root.
 *
 * An entry is here because its code cannot be held to this repository's rules
 * — it is another project's, a project not yet made, or wrong on purpose — or
 * because nothing type-checks it yet, said as that. It is never here to get a
 * new file past the check: a new file is given a rule.
 */
export const PASSED_OVER = [
  {
    path: 'libs/create/templates/',
    why: 'What the scaffolder copies into a new project, some of it under a folder named for a placeholder it fills in (`__PACKAGE_NAME__`). The project made from it lints itself, by the config each template carries',
  },
  {
    path: 'libs/e3/contrib/',
    why: 'Experiments and scratch, kept beside the lib and held to nothing. Whether they are linted or deleted is not yet decided (#2023)',
  },
  {
    path: 'libs/e3/native/',
    why: 'The Windows job launcher of e3: one C program outside the C runtime, built at a release and on Windows alone. The C lints walk libs/east-c/packages',
  },
  {
    path: 'libs/east-diagnostics/test-fixtures/',
    why: 'What the East rules\' own tests lint: wrong on purpose',
  },
  {
    path: 'libs/east-plugin/evals/',
    why: 'Scripts an eval copies into the project it scaffolds, typed against that project',
  },
  {
    path: 'libs/east-py/packages/east-py-io/east_py_io/third_party/',
    why: 'A library vendored whole (access_parser): another project\'s code, kept as that project wrote it',
  },
  {
    path: 'libs/east-ui/app_design_system/',
    why: 'The design system as the design tool exports it, replaced whole when it changes and never edited here. Its script is the tool\'s bundle',
  },
  {
    path: 'libs/east-ui/packages/east-ui/contrib/',
    why: 'Experiments and scratch, kept beside the package and held to nothing. Whether they are linted or deleted is not yet decided (#2023)',
  },
  {
    path: 'libs/east/contrib/',
    why: 'Experiments and scratch (libs/east/CLAUDE.md), held to nothing. Whether they are linted or deleted is not yet decided (#2023)',
  },
  {
    path: 'libs/eslint-plugin-east/test-fixtures/',
    why: 'What the East rules\' own tests lint: wrong on purpose',
  },
];

/**
 * The TypeScript a lint reads without the East value rules, and why. `path`
 * is a folder, ending in `/`, or one file, from the repository's root.
 *
 * An entry is here because the rules cannot run there: no project types the
 * code, or the rules cannot tell an East value in it. It is never here to get
 * a finding past them: a finding is fixed
 * (docs/conventions/EAST_TS_INTEROP.md §11).
 */
export const WITHOUT_EAST_RULES = [
  {
    path: 'libs/east-ui/packages/e3-ui-cli/app/vite.config.ts',
    why: 'The Vite config of the terminal package\'s prebuilt browser app. The app\'s project (app/tsconfig.json) leaves it out, so no project types it',
  },
  {
    path: 'libs/east-ui/packages/e3-ui-components/snapshot/',
    why: 'The snapshot harness: a Vite entry, its shim and its config. Vite bundles them and no project type-checks them: the shim imports e3\'s sources by their paths, which the package\'s project cannot hold',
  },
  {
    path: 'libs/east-ui/packages/e3-ui-components/standalone-export/',
    why: 'The standalone export: a Vite entry, the page it draws and its config. Vite bundles them and no project type-checks them',
  },
  {
    path: 'libs/east-ui/packages/east-ui-components/snapshot/',
    why: 'The snapshot harness: a Vite entry and its config. Vite bundles them and no project type-checks them',
  },
  {
    path: 'libs/east-ui/scripts/',
    why: 'The two modules the renderer packages\' snapshot harnesses share, in no package. The root\'s lint reads them, and has no project that types them',
  },
  {
    path: 'libs/east/',
    why: 'East itself. Each rule knows an East value by an import of `@elaraai/east`, which East\'s own source does not have',
  },
];

/** A file's extension, without its dot; empty when it has none. */
const extensionOf = (file) => /\.([A-Za-z0-9]+)$/.exec(file)?.[1] ?? '';

/** The extensions of TypeScript, which a lint can read with types. */
const TYPESCRIPT = ['ts', 'tsx', 'mts', 'cts'];

/**
 * The language a file is written in, of those a lint is held to read.
 *
 * @param file - A file's path
 * @returns Its entry of `LANGUAGES`, or null for a file that is none of them.
 *   A declaration file (`.d.ts`) is none: it holds no code
 */
export function languageOf(file) {
  if (/\.d\.[cm]?ts$/.test(file)) return null;
  const extension = extensionOf(file);
  return LANGUAGES.find((language) => language.extensions.includes(extension)) ?? null;
}

/**
 * How many files there are of each kind no lint is configured for.
 *
 * @param files - Files' paths
 * @returns Each kind of `UNLINTED` that has a file, with how many
 */
export function unlintedCounts(files) {
  return UNLINTED
    .map(({ name, extensions }) => ({ name, count: files.filter((file) => extensions.includes(extensionOf(file))).length }))
    .filter(({ count }) => count > 0);
}

/** The root's `lint`: every package's `lint`, then the root's own `lint:js`. */
export const ROOT_LINT = 'pnpm -r run lint && pnpm run lint:js';

/**
 * eslint run by node with a heap of its own: how a package whose typed lint
 * outgrows node's default heap writes `eslint`, so that every way of running
 * its lint gives it the memory.
 */
const ESLINT_WITH_HEAP = /^node --max-old-space-size=\d+ node_modules\/eslint\/bin\/eslint\.js(?= )/;

/**
 * What a lint script hands eslint, in the forms this repository's scripts are
 * written: `eslint .` is every file under the package, and each quoted pattern
 * after `eslint` — `"**\/*.{js,mjs}"`, `"some/folder/**\/*.{tsx,mts}"` — is
 * the files of those extensions, anywhere or under that folder. `eslint` may
 * be written with a heap, `node --max-old-space-size=8192
 * node_modules/eslint/bin/eslint.js`: it is handed the same.
 *
 * @param script - A package.json script
 * @returns Each thing handed over: `under`, the folder from the package it
 *   reaches into, ending in `/` (empty for the package itself), and
 *   `extensions`, the extensions it names, or null for every file
 * @throws When the script is written another way, so that a lint this cannot
 *   read fails the check and is never taken to read what it may not
 */
export function eslintReach(script) {
  const [command, ...words] = script.replace(ESLINT_WITH_HEAP, 'eslint').split(' ');
  if (command !== 'eslint' || words.length === 0) {
    throw new Error(`cannot read the lint script \`${script}\`: a lint is \`eslint .\`, or \`eslint\` with a quoted pattern for each set of files, as \`"**/*.{js,mjs}"\``);
  }
  return words.map((word) => {
    if (word === '.') return { under: '', extensions: null };
    const pattern = /^"((?:[\w.-]+\/)*)\*\*\/\*\.\{([a-z]+(?:,[a-z]+)*)\}"$/.exec(word);
    if (pattern === null) {
      throw new Error(`cannot read ${word} in the lint script \`${script}\`: a lint is \`eslint .\`, or \`eslint\` with a quoted pattern for each set of files, as \`"**/*.{js,mjs}"\``);
    }
    return { under: pattern[1], extensions: pattern[2].split(',') };
  });
}

/**
 * The eslint runs of `make lint` that a file is handed to: its own package's
 * `lint` and that of each package above it, nearest first, and the root's
 * `lint:js` last. Whether a run gives the file a rule is its config's to say.
 *
 * @param file - A file's path from the repository's root
 * @param packages - Each workspace package: `dir`, its folder from the root
 *   (empty for the root itself), and `scripts`, its package.json's
 * @returns Each run: the package's `dir` and the script's name
 * @throws When a lint script is one `eslintReach` cannot read, or the root's
 *   `lint` is no longer `ROOT_LINT`
 */
export function eslintRunsFor(file, packages) {
  const above = packages
    .filter(({ dir }) => dir === '' || file.startsWith(`${dir}/`))
    .sort((a, b) => b.dir.length - a.dir.length);
  const runs = [];
  for (const { dir, scripts } of above) {
    let name = 'lint';
    if (dir === '') {
      if (scripts.lint !== ROOT_LINT) {
        throw new Error(`the root's lint is \`${scripts.lint}\`, and this reads \`${ROOT_LINT}\`: say in ${LIST_FILE} what it runs now`);
      }
      name = 'lint:js';
    }
    const script = scripts[name];
    if (script === undefined) continue;
    const inPackage = dir === '' ? file : file.slice(dir.length + 1);
    const handed = eslintReach(script).some(({ under, extensions }) =>
      inPackage.startsWith(under) && (extensions === null || extensions.includes(extensionOf(file))));
    if (handed) runs.push({ dir, script: name });
  }
  return runs;
}

/** The entry of a list that takes a file: the longest whose folder holds it, or that names it. */
function entryFor(file, list) {
  let found = null;
  for (const entry of list) {
    const holds = entry.path.endsWith('/') ? file.startsWith(entry.path) : file === entry.path;
    if (holds && (found === null || entry.path.length > found.path.length)) found = entry;
  }
  return found;
}

/**
 * Holds files to a rule or to a list of what the rule leaves out: each file
 * that breaks the rule and is not listed is a fault, and so is each entry of
 * the list that no file needs.
 *
 * @param files - The files held
 * @param list - What the rule leaves out: each entry's `path`
 * @param holds - Whether a file keeps the rule
 * @param unlisted - The fault to report for a file that does not, and is not listed
 * @param unneeded - The fault to report for an entry's path no file needs
 * @returns `errors`, one line for each fault; and `listed`, how many files the
 *   list takes
 */
function heldTo(files, list, { holds, unlisted, unneeded }) {
  const errors = [];
  const needed = new Set();
  let listed = 0;
  for (const entry of files) {
    if (holds(entry)) continue;
    const taken = entryFor(entry.file, list);
    if (taken === null) {
      errors.push(unlisted(entry));
    } else {
      needed.add(taken.path);
      listed += 1;
    }
  }
  for (const { path } of list) {
    if (!needed.has(path)) errors.push(unneeded(path));
  }
  return { errors, listed };
}

/**
 * Where the code files part from the lints: each file no lint reads that the
 * list does not pass over, and each entry of the list that passes over nothing.
 *
 * @param files - Each code file: `file`, its path from the root; `readBy`, the
 *   lint that reads it, or null; and for one no lint reads, `because`
 * @param passedOver - The folders and files passed over, each with why
 * @returns `errors`, one line for each fault, saying what to do; and
 *   `passed`, how many files the list passes over
 */
export function coverageErrors(files, passedOver = PASSED_OVER) {
  const { errors, listed } = heldTo(files, passedOver, {
    holds: ({ readBy }) => readBy !== null,
    unlisted: ({ file, because }) => {
      const how = languageOf(file)?.how ?? 'give it a lint';
      return `${file}: no lint reads it (${because}). To lint it: ${how}. A folder that cannot be linted is listed in PASSED_OVER (${LIST_FILE}) with why`;
    },
    unneeded: (path) => `${LIST_FILE}: ${path} is passed over, and every code file there is read by a lint or by a nearer entry, or there is none: drop it from PASSED_OVER`,
  });
  return { errors, passed: listed };
}

/**
 * Where the TypeScript a lint reads parts from the East value rules: each file
 * read without types, or with types and without the rules, that the list does
 * not name, and each entry of the list that names nothing.
 *
 * @param files - Each code file, as `coverageErrors` takes them; and for a
 *   TypeScript file a lint reads, `typed`, whether its lint reads it with
 *   types, and `eastRules`, whether that lint runs the East value rules on it
 * @param without - The folders and files read without the rules, each with why
 * @returns `errors`, one line for each fault, saying what to do; `held`, how
 *   many TypeScript files are read with types and held to the rules; and
 *   `without`, how many the list names
 */
export function eastRuleErrors(files, without = WITHOUT_EAST_RULES) {
  const read = files.filter(({ file, readBy }) => readBy !== null && TYPESCRIPT.includes(extensionOf(file)) && languageOf(file) !== null);
  const holds = ({ typed, eastRules }) => typed && eastRules;
  const listedIn = `A folder they cannot run in is listed in WITHOUT_EAST_RULES (${LIST_FILE}) with why`;
  const { errors, listed } = heldTo(read, without, {
    holds,
    unlisted: ({ file, readBy, typed }) => (typed
      ? `${file}: ${readBy} reads it with types and does not run the East value rules on it. Turn on east/east-rules, at error, in the block of its eslint config that types it (docs/conventions/EAST_TS_INTEROP.md §11). ${listedIn}`
      : `${file}: ${readBy} reads it with no types, so no East value rule can run on it. Give the block of its eslint config a project that type-checks it (parserOptions.project), and east/east-rules at error. ${listedIn}`),
    unneeded: (path) => `${LIST_FILE}: ${path} is listed without the East value rules, and every TypeScript file there is held to them or by a nearer entry, or there is none: drop it from WITHOUT_EAST_RULES`,
  });
  return { errors, held: read.filter(holds).length, without: listed };
}
