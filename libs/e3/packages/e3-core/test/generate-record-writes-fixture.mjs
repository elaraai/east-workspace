/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/*
 * Writes what a released e3 made of a fixed list of writes to its records,
 * which every later e3 makes again and is held to, hash for hash
 * (`src/record-writes-over-release.spec.ts`, #1990):
 *
 * - `record-writes.zip`, the package of the records, as the release's SDK
 *   exported it: their indexes' and mutations' programs, which a state names;
 * - `record-writes.json`, the release, the package, and for each record the
 *   state it was filled to and how the release answered each write — the state
 *   it committed, or the refusal in its words.
 *
 * The records' rows and the writes are `record-writes.mjs`'s, which this runs
 * with the release's packages and the spec with this build's. This declares the
 * records themselves, each index and mutation as the release's SDK takes them.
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
 *   node libs/e3/packages/e3-core/test/generate-record-writes-fixture.mjs /tmp/e3-release
 *
 * It writes `test/fixtures/release-<release>/`, the release as the installed e3
 * names it. 1.0.139 is the release #1990's patch was built over: its apply
 * decodes each segment an operation lands in whole.
 */

import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { recordsOf, writeRecord } from './record-writes.mjs';

const [given] = process.argv.slice(2);
if (given === undefined) throw new Error('usage: generate-record-writes-fixture.mjs <the directory the release is installed in>');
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
const { DictType, East, IntegerType, NullType, SetType, StringType, StructType, variant } = east;
const { default: e3 } = await load('@elaraai/e3');
const core = await load('@elaraai/e3-core');
const types = await load('@elaraai/e3-types');

const out = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', `release-${types.E3_RELEASE}`);
mkdirSync(out, { recursive: true });

/** Each kind's indexes, over a key and a row. */
const INDEXES = {
  jobs: (Key, Row) => (index) => ({
    by_hall: index.on(['hall']),
    by_hall_priority: index.key(East.function([Key, Row], StructType({ hall: StringType, priority: IntegerType }),
      (_$, _key, row) => ({ hall: row.hall, priority: row.priority }))),
    by_tag: index.keys(East.function([Key, Row], SetType(StringType), (_$, _key, row) => row.tags)),
    by_window: index.interval({ on: ['hall'], from: 'start', to: 'end' }),
    by_area: index.area({ on: ['hall'], x: 'x', y: 'y', width: 'w', height: 'h', cell: 0.25 }),
    by_series: index.flatSeries({ key: 'press', from: 'start', to: 'end', tile: 'week' }),
    by_summary: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'month' }),
    by_totals: index.totals({ on: ['hall'], from: 'start', to: 'end', tile: 'month' }),
  }),
  metrics: () => (index) => ({ by_metric: index.entries('metrics'), by_label: index.on(['label']) }),
  machines: () => (index) => ({
    in_time: index.nestedSeries({
      collections: { jobs: index.nestedSeries.items({ from: 'start', to: 'end' }), load: index.nestedSeries.values() },
      tile: 'week', summary: ['week', 'month'], totals: ['month', 'quarter'],
    }),
    by_site: index.on(['site']),
  }),
};

/** A record as the SDK declares it: its patch door, and for the jobs a program that copies one row under another key. */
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

const records = recordsOf(east);
const pkg = e3.package('record_writes', '1.0.0', ...records.map(declare));
const zip = join(out, 'record-writes.zip');
await e3.export(pkg, zip);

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
  const answered = [];
  for (const record of records) answered.push(await writeRecord(record, { east, core, types, storage, runner, repo, ws }));
  writeFileSync(join(out, 'record-writes.json'), `${JSON.stringify({
    release: types.E3_RELEASE, package: { name: pkg.name, version: pkg.version }, records: answered,
  }, null, 2)}\n`);
  console.log(`e3 ${types.E3_RELEASE}: ${answered.length} records and ${answered.reduce((n, { writes }) => n + writes.length, 0)} writes, `
    + `a package of ${statSync(zip).size} bytes, into ${out}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
