import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { C_SOURCE_EXTENSIONS } from '../lib/c-sources.mjs';
import {
  LANGUAGES,
  PASSED_OVER,
  ROOT_LINT,
  UNLINTED,
  WITHOUT_EAST_RULES,
  coverageErrors,
  eastRuleErrors,
  eslintReach,
  eslintRunsFor,
  languageOf,
  unlintedCounts,
} from '../lib/lint-coverage.mjs';
import { triggerOf } from '../lib/pull-request-checks.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('the language a file is written in', () => {
  const cases = [
    ['libs/east/src/index.ts', 'script'],
    ['libs/east-ui/packages/east-ui/src/box.tsx', 'script'],
    ['libs/east-ui/scripts/snapshot-capture.mts', 'script'],
    ['libs/x/a.cts', 'script'],
    ['eslint.config.mjs', 'script'],
    ['libs/x/index.js', 'script'],
    ['libs/x/view.jsx', 'script'],
    ['libs/x/legacy.cjs', 'script'],
    ['scripts/east-py-constraints.py', 'python'],
    ['libs/east-py/packages/east-py/east/api.pyi', 'python'],
    ['libs/east-c/packages/east-c/src/values.c', 'c'],
    ['libs/east-c/packages/east-c/include/east/values.h', 'c'],
    ['libs/east-c/packages/east-c-datascience/src/ortools.cc', 'c'],
    ['libs/x/a.cpp', 'c'],
    ['libs/x/a.hpp', 'c'],
  ];
  for (const [file, id] of cases) {
    it(`${file} is ${id}`, () => {
      assert.equal(languageOf(file)?.id, id);
    });
  }

  it('is none for a declaration file, which holds no code', () => {
    for (const file of ['libs/x/src/fontsource.d.ts', 'libs/x/types.d.mts', 'libs/x/types.d.cts']) assert.equal(languageOf(file), null, file);
    assert.equal(languageOf('libs/x/src/add.ts')?.id, 'script', 'a name that ends in d.ts is not one');
  });

  it('is none for what is no code, and for code no lint is configured for', () => {
    for (const file of ['README.md', 'Makefile', 'package.json', 'libs/x/a.pyx', 'libs/x/run.sh', 'libs/x/CMakeLists.txt', 'libs/x/ts']) {
      assert.equal(languageOf(file), null, file);
    }
  });

  it('takes the C lints\' own extensions for C', () => {
    assert.deepEqual(LANGUAGES.find(({ id }) => id === 'c').extensions, C_SOURCE_EXTENSIONS);
  });

  it('names no extension twice, in a language or in what no lint is configured for', () => {
    const all = [...LANGUAGES, ...UNLINTED].flatMap(({ extensions }) => extensions);
    assert.equal(new Set(all).size, all.length);
  });
});

describe('code no lint is configured for', () => {
  it('is counted by kind, and a kind with none is left out', () => {
    assert.deepEqual(unlintedCounts(['a.pyx', 'b.pxd', 'c.sh', 'd.py', 'e.ts']), [{ name: 'Cython', count: 2 }, { name: 'shell', count: 1 }]);
    assert.deepEqual(unlintedCounts(['a.sh']), [{ name: 'shell', count: 1 }]);
    assert.deepEqual(unlintedCounts(['a.ts', 'b.py']), []);
  });
});

describe('what a lint script hands eslint', () => {
  it('is every file under the package for `eslint .`', () => {
    assert.deepEqual(eslintReach('eslint .'), [{ under: '', extensions: null }]);
  });

  it('is the files of the extensions a quoted pattern names, anywhere or under its folder', () => {
    assert.deepEqual(eslintReach('eslint "**/*.{js,mjs,cjs}"'), [{ under: '', extensions: ['js', 'mjs', 'cjs'] }]);
    assert.deepEqual(eslintReach('eslint "**/*.{js,mjs,cjs}" "libs/east-ui/scripts/**/*.{tsx,mts}"'), [
      { under: '', extensions: ['js', 'mjs', 'cjs'] },
      { under: 'libs/east-ui/scripts/', extensions: ['tsx', 'mts'] },
    ]);
    assert.deepEqual(eslintReach('eslint "src/**/*.{ts}"'), [{ under: 'src/', extensions: ['ts'] }]);
  });

  it('is the same for eslint run by node with a heap of its own', () => {
    assert.deepEqual(eslintReach('node --max-old-space-size=8192 node_modules/eslint/bin/eslint.js .'), [{ under: '', extensions: null }]);
    assert.deepEqual(eslintReach('node --max-old-space-size=4096 node_modules/eslint/bin/eslint.js "src/**/*.{ts,tsx}"'), [{ under: 'src/', extensions: ['ts', 'tsx'] }]);
  });

  it('refuses a script written any other way', () => {
    for (const script of [
      'node node_modules/eslint/bin/eslint.js .',
      'node --max-old-space-size=8192 node_modules/eslint/bin/eslint.js',
      'node --max-old-space-size=8192 node_modules/eslint/bin/eslint.js . --fix',
      'node --max-old-space-size=8192 scripts/lint.js .',
      'node --max-old-space-size=big node_modules/eslint/bin/eslint.js .',
      'NODE_OPTIONS=--max-old-space-size=8192 eslint .',
      'tsc --noEmit',
      'eslint',
      'eslint src',
      'eslint . --fix',
      'eslint . && tsc',
      'eslint "src/**"',
      'eslint "**/*.js"',
      'eslint \'**/*.{js}\'',
      'eslint "../other/**/*.{ts}" x',
      'pnpm exec eslint .',
      'eslint  .',
    ]) {
      assert.throws(() => eslintReach(script), /cannot read/, script);
    }
  });
});

describe('the eslint runs a file is handed to', () => {
  const root = { dir: '', scripts: { lint: ROOT_LINT, 'lint:js': 'eslint "**/*.{js,mjs}" "tools/shared/**/*.{tsx}"' } };
  const lib = { dir: 'libs/thing', scripts: { build: 'tsc' } };
  const inner = { dir: 'libs/thing/packages/core', scripts: { lint: 'eslint .' } };
  const outer = { dir: 'libs/other', scripts: { lint: 'eslint .' } };
  const nested = { dir: 'libs/other/test/integration', scripts: { lint: 'eslint .' } };
  const packages = [lib, root, nested, inner, outer];

  it("is its own package's lint", () => {
    assert.deepEqual(eslintRunsFor('libs/thing/packages/core/src/a.ts', packages), [{ dir: 'libs/thing/packages/core', script: 'lint' }]);
  });

  it('is each package above it, nearest first, and the root last for a file the root names', () => {
    assert.deepEqual(eslintRunsFor('libs/other/test/integration/run.mjs', packages), [
      { dir: 'libs/other/test/integration', script: 'lint' },
      { dir: 'libs/other', script: 'lint' },
      { dir: '', script: 'lint:js' },
    ]);
    assert.deepEqual(eslintRunsFor('libs/other/test/integration/run.ts', packages), [
      { dir: 'libs/other/test/integration', script: 'lint' },
      { dir: 'libs/other', script: 'lint' },
    ]);
  });

  it('passes over a package with no lint', () => {
    assert.deepEqual(eslintRunsFor('libs/thing/scripts/build.ts', packages), []);
    assert.deepEqual(eslintRunsFor('libs/thing/scripts/build.mjs', packages), [{ dir: '', script: 'lint:js' }]);
  });

  it("is the root's alone for a file in no package: plain JavaScript anywhere, and what it names by folder", () => {
    assert.deepEqual(eslintRunsFor('scripts/release.mjs', packages), [{ dir: '', script: 'lint:js' }]);
    assert.deepEqual(eslintRunsFor('tools/shared/page.tsx', packages), [{ dir: '', script: 'lint:js' }]);
    assert.deepEqual(eslintRunsFor('tools/shared/deep/page.tsx', packages), [{ dir: '', script: 'lint:js' }]);
    assert.deepEqual(eslintRunsFor('tools/shared/page.ts', packages), []);
    assert.deepEqual(eslintRunsFor('tools/other/page.tsx', packages), []);
    assert.deepEqual(eslintRunsFor('tools/shared-more/page.tsx', packages), []);
  });

  it('takes a package by its folder, never by a name that starts the same', () => {
    assert.deepEqual(eslintRunsFor('libs/other-thing/src/a.ts', packages), []);
  });

  it("refuses a root whose lint is no longer every package's and then its own", () => {
    const changed = [{ dir: '', scripts: { lint: 'pnpm -r run lint', 'lint:js': 'eslint "**/*.{js}"' } }];
    assert.throws(() => eslintRunsFor('a.js', changed), /the root's lint is `pnpm -r run lint`/);
  });

  it('refuses a package whose lint it cannot read', () => {
    const odd = [root, { dir: 'libs/odd', scripts: { lint: 'biome check .' } }];
    assert.throws(() => eslintRunsFor('libs/odd/src/a.ts', odd), /cannot read the lint script `biome check \.`/);
    assert.doesNotThrow(() => eslintRunsFor('libs/elsewhere/a.ts', odd));
  });
});

describe('where the code files part from the lints', () => {
  const read = (file) => ({ file, readBy: 'a lint' });
  const unread = (file, because = 'nothing names it') => ({ file, readBy: null, because });
  const list = [
    { path: 'libs/thing/contrib/', why: 'scratch' },
    { path: 'libs/thing/contrib/vendored/', why: 'another project\'s' },
    { path: 'libs/thing/generated.ts', why: 'generated' },
  ];

  it('is nowhere when every file is read or passed over, and counts what is passed over', () => {
    const files = [
      read('libs/thing/src/a.ts'),
      unread('libs/thing/contrib/try.ts'),
      unread('libs/thing/contrib/deep/try.py'),
      unread('libs/thing/contrib/vendored/lib.c'),
      unread('libs/thing/generated.ts'),
    ];
    assert.deepEqual(coverageErrors(files, list), { errors: [], passed: 4 });
  });

  it('names a file no lint reads, why, and how its language is linted', () => {
    const { errors, passed } = coverageErrors([unread('libs/new/src/a.ts', 'no package above it has a lint'), unread('tools/x.py', 'ruff\'s config excludes it'), unread('libs/n/a.c', 'outside')], []);
    assert.equal(passed, 0);
    assert.equal(errors.length, 3);
    assert.match(errors[0], /^libs\/new\/src\/a\.ts: no lint reads it \(no package above it has a lint\)\. To lint it: give it a rule in its package's eslint config/);
    assert.match(errors[1], /^tools\/x\.py: no lint reads it \(ruff's config excludes it\)\. To lint it: ruff reads every python file/);
    assert.match(errors[2], /^libs\/n\/a\.c: .*the C lints \(make -C libs\/east-c lint\)/);
    for (const error of errors) assert.match(error, /PASSED_OVER \(scripts\/lib\/lint-coverage\.mjs\) with why$/);
  });

  it('passes a file over by its folder or its own path, never by a name that starts the same', () => {
    const { errors } = coverageErrors([
      unread('libs/thing/contrib/a.ts'),
      unread('libs/thing/contrib/vendored/b.ts'),
      unread('libs/thing/generated.ts'),
      unread('libs/thing/contribution.ts'),
      unread('libs/thing/generated.tsx'),
    ], list);
    assert.deepEqual(errors.map((error) => error.split(':')[0]), ['libs/thing/contribution.ts', 'libs/thing/generated.tsx']);
  });

  it('fails a listing that passes over nothing: its folder is gone, or every file there is read', () => {
    const { errors } = coverageErrors([read('libs/thing/contrib/a.ts'), unread('libs/thing/contrib/vendored/b.ts')], list);
    assert.equal(errors.length, 2);
    assert.match(errors[0], /^scripts\/lib\/lint-coverage\.mjs: libs\/thing\/contrib\/ is passed over, and every code file there is read by a lint or by a nearer entry/);
    assert.match(errors[1], /^scripts\/lib\/lint-coverage\.mjs: libs\/thing\/generated\.ts is passed over/);
  });

  it('gives a file to the nearest listing that holds it, so a wider one with nothing else is dropped', () => {
    const { errors, passed } = coverageErrors([unread('libs/thing/contrib/vendored/b.ts'), unread('libs/thing/generated.ts')], list);
    assert.equal(passed, 2);
    assert.deepEqual(errors.map((error) => /: (\S+) is passed over/.exec(error)[1]), ['libs/thing/contrib/']);
  });

  it('holds a read file to nothing, wherever it sits', () => {
    assert.deepEqual(coverageErrors([read('libs/thing/contrib/a.ts'), read('anywhere.py')], []), { errors: [], passed: 0 });
  });
});

describe('where the TypeScript a lint reads parts from the East value rules', () => {
  const held = (file) => ({ file, readBy: "libs/thing's lint", typed: true, eastRules: true });
  const typed = (file) => ({ file, readBy: "libs/thing's lint", typed: true, eastRules: false });
  const untyped = (file, eastRules = false) => ({ file, readBy: "libs/thing's lint", typed: false, eastRules });
  const list = [
    { path: 'libs/thing/harness/', why: 'no project types it' },
    { path: 'libs/thing/vite.config.ts', why: 'its project leaves it out' },
  ];

  it('is nowhere when every TypeScript file read is typed and held, or listed, and counts each', () => {
    const files = [
      held('libs/thing/src/a.ts'),
      held('libs/thing/src/b.tsx'),
      held('libs/thing/src/c.mts'),
      untyped('libs/thing/harness/main.tsx'),
      typed('libs/thing/harness/deep/shim.ts'),
      untyped('libs/thing/vite.config.ts'),
    ];
    assert.deepEqual(eastRuleErrors(files, list), { errors: [], held: 3, without: 3 });
  });

  it('names a file read with types and without the rules, and says to turn them on', () => {
    const { errors, held: count } = eastRuleErrors([typed('libs/thing/scripts/run.ts'), held('libs/thing/src/a.ts')], []);
    assert.equal(count, 1);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^libs\/thing\/scripts\/run\.ts: libs\/thing's lint reads it with types and does not run the East value rules on it\. Turn on east\/east-rules, at error/);
    assert.match(errors[0], /WITHOUT_EAST_RULES \(scripts\/lib\/lint-coverage\.mjs\) with why$/);
  });

  it('names a file read with no types, and says to give it a project', () => {
    const { errors } = eastRuleErrors([untyped('libs/thing/tools/page.tsx'), untyped('libs/thing/tools/odd.ts', true)], []);
    assert.equal(errors.length, 2);
    assert.match(errors[0], /^libs\/thing\/tools\/page\.tsx: libs\/thing's lint reads it with no types, so no East value rule can run on it\. Give the block of its eslint config a project/);
    assert.match(errors[1], /^libs\/thing\/tools\/odd\.ts: .* reads it with no types/, 'the rules named in a block with no project run on nothing');
  });

  it('holds only the TypeScript a lint reads: not JavaScript, a declaration, another language, or a file passed over', () => {
    const files = [
      { file: 'libs/thing/build.mjs', readBy: "the root's lint:js", typed: false, eastRules: false },
      { file: 'libs/thing/src/types.d.ts', readBy: "libs/thing's lint", typed: true, eastRules: false },
      { file: 'libs/thing/tool.py', readBy: 'ruff' },
      { file: 'libs/thing/a.c', readBy: "East's rules for C" },
      { file: 'libs/thing/contrib/try.ts', readBy: null, because: 'nothing names it' },
    ];
    assert.deepEqual(eastRuleErrors(files, []), { errors: [], held: 0, without: 0 });
  });

  it('fails a listing nothing needs: its folder is gone, or every file there is held', () => {
    const { errors } = eastRuleErrors([held('libs/thing/harness/main.tsx'), untyped('libs/thing/vite.config.ts')], list);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^scripts\/lib\/lint-coverage\.mjs: libs\/thing\/harness\/ is listed without the East value rules, and every TypeScript file there is held to them/);
    assert.match(errors[0], /drop it from WITHOUT_EAST_RULES$/);
  });
});

for (const [name, entries] of [['what is passed over', PASSED_OVER], ['what is read without the East value rules', WITHOUT_EAST_RULES]]) {
  describe(`the list of ${name}`, () => {
    it('names each path once, in order, a folder ending in `/`', () => {
      const paths = entries.map(({ path: entry }) => entry);
      assert.deepEqual(paths, [...new Set(paths)].sort(), 'no path twice, and the list in path order');
      for (const entry of paths) {
        const full = path.join(repoRoot, entry);
        assert.ok(fs.existsSync(full), `${entry} is in the repository`);
        assert.equal(entry.endsWith('/'), fs.statSync(full).isDirectory(), `${entry} ends in / exactly when it is a folder`);
        assert.ok(!entry.startsWith('/') && !entry.includes('..') && !entry.includes('*'), `${entry} is a plain path from the root`);
      }
    });

    it('says why for each, in a sentence', () => {
      for (const { path: entry, why } of entries) {
        assert.ok(typeof why === 'string' && why.length >= 40 && /^[A-Z]/.test(why) && !why.endsWith('.'), `${entry}: ${why}`);
      }
    });
  });
}

describe('the two lists', () => {
  it('name no path both ways: what no lint reads is held to no rule of one', () => {
    const passed = PASSED_OVER.map(({ path: entry }) => entry);
    for (const { path: entry } of WITHOUT_EAST_RULES) {
      assert.ok(!passed.some((over) => entry === over || (over.endsWith('/') && entry.startsWith(over))), `${entry} is not under a folder passed over`);
    }
  });
});

describe('the workflow that runs the check', () => {
  const source = fs.readFileSync(path.join(repoRoot, '.github/workflows/lint-coverage.yml'), 'utf8');

  it('starts for a change to a file of any language the check holds, on a pull request and on main', () => {
    for (const event of ['pull_request', 'push']) {
      const { paths } = triggerOf(source, event);
      for (const { name, extensions } of LANGUAGES) {
        for (const extension of extensions) assert.ok(paths.includes(`**/*.${extension}`), `${event}: ${name} .${extension}`);
      }
    }
  });

  it('starts for a change to what decides which files a lint reads', () => {
    for (const event of ['pull_request', 'push']) {
      const { paths } = triggerOf(source, event);
      for (const decides of [
        '**/package.json',
        '**/eslint.config.js',
        'eslint.config.mjs',
        'pnpm-workspace.yaml',
        'ruff.toml',
        'libs/east-py/pyproject.toml',
        'libs/east-py/uv.lock',
        'scripts/check-lint-coverage.mjs',
        'scripts/lib/lint-coverage.mjs',
        'scripts/lib/c-sources.mjs',
        '.github/workflows/lint-coverage.yml',
      ]) {
        assert.ok(paths.includes(decides), `${event}: ${decides}`);
      }
    }
  });

  it('names the same paths for a pull request and for main', () => {
    assert.deepEqual(triggerOf(source, 'pull_request').paths, triggerOf(source, 'push').paths);
  });
});

describe("this repository's root", () => {
  it('has the lint the check reads, and a lint:js it can read', () => {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    assert.equal(scripts.lint, ROOT_LINT);
    assert.doesNotThrow(() => eslintReach(scripts['lint:js']));
    assert.deepEqual(eslintRunsFor('scripts/check-lint-coverage.mjs', [{ dir: '', scripts }]), [{ dir: '', script: 'lint:js' }]);
  });
});
