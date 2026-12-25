/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/*
 * Writes the checked-in repository a released e3 left a workspace in, which
 * every later e3 works as it is, through the package the release exported, and
 * deploys a package of its own over, carrying the workspace's records forward
 * (`src/deploy-over-release.spec.ts`):
 *
 * - `workspace.zip`, the repository, every file of it by its path within it,
 *   holding one workspace, `main`, as the release left it: its package
 *   deployed, its records' states and histories, a run's outputs, and an input
 *   set in it;
 * - `workspace.json`, the release, and what the workspace holds, which a later
 *   e3 is held to.
 *
 * The package is `released-workspace.mjs`'s, and the workspace's history the
 * whole life of its records under the release. `orders` is deployed at 1.0.0,
 * written by a mutation, deployed again at 2.0.0, whose migration gives each row
 * a status and whose index files the rows by it, and written again by 2.0.0's
 * mutation. The input `note` is set in the workspace, and the dataflow run. Of a
 * release that has composite records, the run feeds `stock`, which is then
 * loaded by hand and written by its mutation. So the package deployed holds
 * each of a package's objects, in the forms the release exported them.
 *
 * A release that changes the type of one of those objects adds its own fixture,
 * written by the release before it: 1.0.122 is the last before records and
 * inputs gained sources (#1465), 1.0.128 the last before tasks gained loops, and
 * 1.0.147 the last before a program named the functions to run before it.
 *
 * The fixture must not depend on the machine that wrote it, so the packages are
 * built with East's source-location capture off, as the release fixtures'
 * generator builds them (`generate-release-fixtures.mjs`), and each mutation
 * names an invented actor. What names the process and machine that wrote the
 * repository is left out: its locks, none held once the generator ends, and
 * each execution's owner, which a store reads as none recorded and asks only of
 * an execution still running.
 *
 * Run it with the release's packages installed outside the workspace, never
 * from the workspace's own builds:
 *
 *   mkdir -p /tmp/e3-release && cd /tmp/e3-release && echo '{"type":"module"}' > package.json
 *   npm install --ignore-scripts @elaraai/e3@1.0.122 @elaraai/e3-core@1.0.122 @elaraai/east@1.0.122 @elaraai/east-node-cli@1.0.122
 *   node libs/e3/packages/e3-core/test/generate-deployed-workspace-fixture.mjs /tmp/e3-release
 *
 * It writes `test/fixtures/release-<release>/`, the release as the installed e3
 * names it.
 */

import { createRequire } from 'node:module';
import { createWriteStream, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ordersPackage } from './released-workspace.mjs';

const [given] = process.argv.slice(2);
if (given === undefined) throw new Error('usage: generate-deployed-workspace-fixture.mjs <the directory the release is installed in>');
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
const { DictType, IntegerType, SortedMap, StringType, StructType, compareFor, encodeBeast2For, variant } = east;
const { default: e3 } = await load('@elaraai/e3');
const core = await load('@elaraai/e3-core');
const { E3_RELEASE } = await load('@elaraai/e3-types');

const out = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', `release-${E3_RELEASE}`);
mkdirSync(out, { recursive: true });

/** Every file under a directory, by its path within it, `/`-separated, in order. */
function filesUnder(dir) {
  const files = [];
  const walk = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) walk(path);
      else files.push(relative(dir, path).split(sep).join('/'));
    }
  };
  walk(dir);
  return files.sort();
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
  const [text, integer] = [encodeBeast2For(StringType), encodeBeast2For(IntegerType)];
  const at = (...names) => names.map((name) => variant('field', name));
  const write = async (record, mutation, ...args) => {
    const outcome = await core.recordMutate(storage, runner, repo, ws, record, mutation, args, { actor: 'cli:test' });
    if (outcome.kind !== 'committed') throw new Error(`${mutation} did not commit: ${JSON.stringify(outcome)}`);
  };
  const deploy = async (version) => {
    const pkg = ordersPackage({ east, e3 }, version);
    const zip = join(dir, `${pkg.name}-${pkg.version}.zip`);
    await e3.export(pkg, zip);
    await core.packageImport(storage, repo, zip);
    await core.workspaceDeploy(storage, repo, ws, pkg.name, pkg.version, { runner });
    return pkg;
  };

  await core.workspaceCreate(storage, repo, ws);
  await deploy('1.0.0');
  const OrderV1 = StructType({ item: StringType, qty: IntegerType });
  await write('orders', 'place', text('o-3'), encodeBeast2For(OrderV1)({ item: 'washers', qty: 30n }));
  const pkg = await deploy('2.0.0');
  await write('orders', 'approve', text('o-1'));
  await core.workspaceSetDataset(storage, repo, ws, at('inputs', 'note'), 'set in the workspace', StringType);
  const run = await core.dataflowExecute(storage, repo, ws, { runner });
  if (!run.success) throw new Error(`the dataflow did not run: ${JSON.stringify(run)}`);
  if ('stock' in pkg.records) {
    const Counts = DictType(StringType, IntegerType);
    const delivery = await core.datasetWrite(storage, repo, new SortedMap([['washers', 11n]], compareFor(StringType)), Counts);
    const loaded = await core.recordLoad(storage, runner, repo, ws, 'stock', 'loaded', delivery, { actor: 'cli:test' });
    if (loaded.kind !== 'committed') throw new Error(`the load did not commit: ${JSON.stringify(loaded)}`);
    await write('stock', 'count', text('screws'), integer(13n));
  }

  const records = {};
  for (const name of Object.keys(pkg.records)) {
    const ref = await storage.datasets.read(repo, ws, `records/${name}`);
    if (ref === null || ref.type !== 'value') throw new Error(`${name} holds no state`);
    const history = await core.recordHistory(storage, repo, ws, name);
    records[name] = { state: ref.value.hash, head: history[0].hash, history: history.map((entry) => entry.commit.mutation) };
  }

  const zipPath = join(out, 'workspace.zip');
  const sink = Writable.toWeb(createWriteStream(zipPath));
  const zip = new core.ZipWriter(sink);
  for (const file of filesUnder(repo)) {
    if (file.startsWith('locks/') || (file.startsWith('executions/') && file.endsWith('/owner.beast2'))) continue;
    await zip.add(file, readFileSync(join(repo, ...file.split('/'))));
  }
  const bytes = await zip.finish();
  await sink.close();

  writeFileSync(join(out, 'workspace.json'), `${JSON.stringify({
    release: E3_RELEASE,
    workspace: ws,
    package: { name: pkg.name, version: pkg.version },
    records,
    bytes,
  }, null, 2)}\n`);
  console.log(`e3 ${E3_RELEASE}: ${pkg.name}@${pkg.version} in workspace ${ws}, ${bytes} bytes, into ${out}`);
  for (const [name, { history }] of Object.entries(records)) console.log(`  ${name}: ${history.join(' < ')}`);
} finally {
  process.chdir(tmpdir());
  rmSync(dir, { recursive: true, force: true });
}
