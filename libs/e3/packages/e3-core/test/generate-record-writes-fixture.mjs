/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/*
 * Writes what a released e3 made of a fixed list of writes to its records,
 * which every later e3 makes again and is held to, hash for hash. There are
 * three lists:
 *
 * - `writes`, whose rows and patches are `record-writes.mjs`'s
 *   (`src/record-writes-over-release.spec.ts`, #1990). Its records are declared
 *   here, each index and mutation as the release's SDK takes them.
 * - `edits`, whose package, edits and loads are `record-edits.mjs`'s
 *   (`src/record-edits-over-release.spec.ts`, #2100).
 * - `functions`, a record whose index makes a function from each row, whose
 *   writes its spec holds to being committed
 *   (`src/record-functions.spec.ts`, #2165): its package alone.
 *
 * Of each it writes, by its name:
 *
 * - `record-<list>.zip`, the package of the records, as the release's SDK
 *   exported it: their indexes' and mutations' programs, which a state names;
 * - `record-<list>.json`, the release, the package, and for each record how the
 *   release answered each write: the state it committed, or the refusal in its
 *   words.
 *
 * A list's module is run here with the release's packages, and by its spec with
 * this build's.
 *
 * The fixture must not depend on the machine that wrote it, so the package is
 * built with East's source-location capture off, as the release fixtures'
 * generator builds them (`generate-release-fixtures.mjs`).
 *
 * Run it with the release's packages installed outside the workspace, never
 * from the workspace's own builds:
 *
 *   mkdir -p /tmp/e3-release && cd /tmp/e3-release && echo '{"type":"module"}' > package.json
 *   npm install --ignore-scripts @elaraai/e3@1.0.139 @elaraai/e3-core@1.0.139 @elaraai/east@1.0.139 @elaraai/east-node-cli@1.0.139
 *   node libs/e3/packages/e3-core/test/generate-record-writes-fixture.mjs /tmp/e3-release writes
 *
 * It writes `test/fixtures/release-<release>/`, the release as the installed e3
 * names it. `writes` is 1.0.139's, the release #1990's patch was built over: its
 * apply decodes each segment an operation lands in whole. `edits` is 1.0.147's,
 * run with `edits` in place of `writes` and `@elaraai/east-c-cli` beside the
 * packages above: the last release whose program of an edit or a load was one
 * function, which held every row it wrote. `functions` is 1.0.147's too: the last
 * whose programs asked `==` whether a row, or what an index carries of it,
 * changed.
 */

import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { answersOf, editedRecords, editsPackage } from './record-edits.mjs';
import { indexesOf, recordsOf, writeRecord } from './record-writes.mjs';

const [given, list] = process.argv.slice(2);
if (given === undefined || (list !== 'writes' && list !== 'edits' && list !== 'functions')) {
  throw new Error('usage: generate-record-writes-fixture.mjs <the directory the release is installed in> <writes|edits|functions>');
}
const installed = resolve(given);
const require = createRequire(join(installed, 'package.json'));
const load = (name) => import(pathToFileURL(require.resolve(name)).href);
const EAST = require.resolve('@elaraai/east');
for (const name of ['@elaraai/e3', '@elaraai/e3-core', '@elaraai/e3-types']) {
  const theirs = createRequire(require.resolve(name)).resolve('@elaraai/east');
  if (theirs !== EAST) throw new Error(`${name} builds with the East at ${theirs}, not the one at ${EAST} this generator switches capture off in`);
}
const east = await load('@elaraai/east');
east.setLocationCapture(false);
const { DictType, East, FunctionType, IntegerType, NullType, SortedMap, StringType, StructType, compareFor, variant } = east;
const { default: e3 } = await load('@elaraai/e3');
const core = await load('@elaraai/e3-core');
const types = await load('@elaraai/e3-types');

const out = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', `release-${types.E3_RELEASE}`);
mkdirSync(out, { recursive: true });

const INDEXES = indexesOf(east);

/** A record of `writes` as the SDK declares it: its patch door, and for the jobs a program that copies one row under another key. */
function declare({ name, kind, row, key, filled }) {
  const indexes = INDEXES[kind](key, row);
  if (typeof filled !== 'number') {
    return e3.recordComposite(name, row, {
      sources: (source) => ({ erp: source.load(StringType, row, () => {}), own: source.mutations(StringType), plan: source.mutations(StringType) }),
      indexes,
      mutations: (mutation, { state, edit }) => ({
        patch: mutation.patch(),
        ...(kind === 'jobs' && {
          copy: mutation.edit(East.function([state, StringType, StringType, edit], NullType,
            ($, held, from, to, emit) => { $(emit.set(variant('own', to), held.get(variant('erp', from)))); })),
        }),
      }),
    });
  }
  const type = DictType(key, row);
  return e3.record(name, type, {
    initial: new Map(),
    indexes,
    mutations: (mutation) => ({
      patch: mutation.patch(),
      ...(kind === 'jobs' && {
        copy: mutation.edit(East.function([type, StringType, StringType, e3.mutation.editType(type)], NullType,
          ($, held, from, to, emit) => { $(emit.set(to, held.get(from))); })),
      }),
    }),
  });
}

/** The record of `functions`: rows that hold none, and an index that makes one from each. */
function made() {
  const row = StructType({ owner: StringType, rate: IntegerType });
  const rows = DictType(StringType, row);
  const edit = e3.mutation.editType(rows);
  const runner = { runtime: 'east-c', platforms: [] };
  return e3.record('plain', rows, {
    initial: () => new SortedMap(['a', 'b', 'c', 'd', 'e'].map((key) => [key, { owner: 'o', rate: 2n }]), compareFor(StringType)),
    indexes: (index) => ({
      by_owner: index.on(['owner'], {
        value: East.function([StringType, row], FunctionType([IntegerType], IntegerType), (_$, _key, held) =>
          East.function([IntegerType], IntegerType, (_$, x) => x.multiply(held.rate))),
        runner,
      }),
    }),
    mutations: (mutation) => ({
      rate: mutation.edit(East.function([rows, StringType, IntegerType, edit], NullType,
        ($, held, key, rate, emit) => { $(emit.set(key, { ...held.get(key), rate })); }), { runner }),
      move: mutation.edit(East.function([rows, StringType, StringType, edit], NullType,
        ($, held, key, owner, emit) => { $(emit.set(key, { ...held.get(key), owner })); }), { runner }),
    }),
  });
}

/** Each list's package, and how each of its records' writes were answered by the e3 they are made with. */
const LISTS = {
  functions: {
    pkg: () => e3.package('functions', '1.0.0', made()),
  },
  writes: {
    pkg: () => e3.package('record_writes', '1.0.0', ...recordsOf(east).map(declare)),
    answered: async (side) => {
      const records = [];
      for (const record of recordsOf(east)) records.push(await writeRecord(record, side));
      return { records };
    },
  },
  edits: {
    pkg: () => editsPackage({ east, e3 }),
    answered: async (side) => {
      const answers = {};
      for (const name of editedRecords(east)) answers[name] = await answersOf(name, side);
      return { answers };
    },
  },
};
const { pkg: declared, answered } = LISTS[list];
const pkg = declared();
const zip = join(out, `record-${list}.zip`);
await e3.export(pkg, zip);
if (answered === undefined) {
  console.log(`e3 ${types.E3_RELEASE}: a package of ${statSync(zip).size} bytes into ${out}`);
  process.exit(0);
}

const dir = mkdtempSync(join(tmpdir(), 'e3-release-'));
try {
  // e3 looks for a runner up from the directory it works in, beside the PATH: from the release's, with the release's
  // first, it runs the release's own and never this checkout's
  process.chdir(installed);
  process.env.PATH = [join(installed, 'node_modules', '.bin'), process.env.PATH].join(process.platform === 'win32' ? ';' : ':');
  const created = core.repoInit(join(dir, 'repo'));
  if (!created.success) throw created.error;
  const repo = created.repoPath;
  const storage = new core.LocalStorage(dirname(repo));
  const runner = new core.LocalTaskRunner(repo);
  const ws = 'main';
  await core.packageImport(storage, repo, zip);
  await core.workspaceCreate(storage, repo, ws);
  await core.workspaceDeploy(storage, repo, ws, pkg.name, pkg.version, { runner });
  const answers = await answered({ east, core, types, storage, runner, repo, ws });
  const json = join(out, `record-${list}.json`);
  writeFileSync(json, `${JSON.stringify({ release: types.E3_RELEASE, package: { name: pkg.name, version: pkg.version }, ...answers }, null, 2)}\n`);
  console.log(`e3 ${types.E3_RELEASE}: a package of ${statSync(zip).size} bytes, and ${statSync(json).size} bytes of answers, into ${out}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
