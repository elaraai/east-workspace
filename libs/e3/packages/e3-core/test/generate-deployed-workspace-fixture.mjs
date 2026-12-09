/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/*
 * Writes the checked-in repository a released e3 left a workspace in, which
 * every later e3 deploys a package of its own over and carries the
 * workspace's record forward (`src/deploy-over-release.spec.ts`):
 *
 * - `workspace.zip`, the repository, every file of it by its path within it,
 *   holding one workspace, `main`, as the release left it: its package
 *   deployed, its record's state and history, and an input set in it;
 * - `workspace.json`, the release, and what the workspace holds, which a deploy
 *   over it is held to.
 *
 * The workspace's history is a record's whole life under the release: `orders`
 * is deployed at 1.0.0, written by a mutation, deployed again at 2.0.0, whose
 * migration gives each row a status and whose index files the rows by it, and
 * written again by 2.0.0's mutation; the input `note` is set in the workspace.
 * So the package deployed holds a record object, mutations, an index and a
 * migration, each in the forms the release exported them.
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
 * from the workspace's own builds, and the release's runner on the PATH, as
 * its CLI puts it there: the mutations and the index build run on it.
 *
 *   mkdir -p /tmp/e3-release && cd /tmp/e3-release && echo '{"type":"module"}' > package.json
 *   npm install --ignore-scripts @elaraai/e3@1.0.122 @elaraai/e3-core@1.0.122 @elaraai/east@1.0.122 @elaraai/east-node-cli@1.0.122
 *   PATH="/tmp/e3-release/node_modules/.bin:$PATH" \
 *     node libs/e3/packages/e3-core/test/generate-deployed-workspace-fixture.mjs /tmp/e3-release
 *
 * It writes `test/fixtures/release-<release>/`, the release as the installed e3
 * names it. 1.0.122 is the last release before record objects gained `sources`
 * (1.0.124, #1465), so the record object it holds is of the form before them.
 */

import { createRequire } from 'node:module';
import { createWriteStream, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [installed] = process.argv.slice(2);
if (installed === undefined) throw new Error('usage: generate-deployed-workspace-fixture.mjs <the directory the release is installed in>');
const require = createRequire(join(installed, 'package.json'));
const load = (name) => import(pathToFileURL(require.resolve(name)).href);
const EAST = require.resolve('@elaraai/east');
for (const name of ['@elaraai/e3', '@elaraai/e3-core']) {
  const theirs = createRequire(require.resolve(name)).resolve('@elaraai/east');
  if (theirs !== EAST) throw new Error(`${name} builds with the East at ${theirs}, not the one at ${EAST} this generator switches capture off in`);
}
const east = await load('@elaraai/east');
east.setLocationCapture(false);
const { East, DictType, IntegerType, StringType, StructType, encodeBeast2For, variant } = east;
const { default: e3 } = await load('@elaraai/e3');
const {
  LocalStorage, LocalTaskRunner, ZipWriter, packageImport, recordHistory, repoInit, recordMutate, workspaceCreate,
  workspaceDeploy, workspaceGetDataset, workspaceSetDataset,
} = await load('@elaraai/e3-core');
const { E3_RELEASE } = await load('@elaraai/e3-types');

const out = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', `release-${E3_RELEASE}`);
mkdirSync(out, { recursive: true });

// 1.0.0: an order is an item and a quantity
const OrderV1 = StructType({ item: StringType, qty: IntegerType });
const OrdersV1 = DictType(StringType, OrderV1);
// 2.0.0: and a status, which a migration gives each row
const Order = StructType({ item: StringType, qty: IntegerType, status: StringType });
const Orders = DictType(StringType, Order);

const note = e3.input('note', StringType, variant('value', 'as the package gives it'));
const v1 = e3.package('orders', '1.0.0', note, e3.record('orders', OrdersV1, {
  initial: new Map([['o-1', { item: 'bolts', qty: 10n }], ['o-2', { item: 'nuts', qty: 20n }]]),
  mutations: (mutation) => ({
    place: mutation.reduce(East.function([OrdersV1, StringType, OrderV1], OrdersV1, ($, all, id, order) => {
      const next = $.let(all.copy());
      $(next.insertOrUpdate(id, order));
      return next;
    })),
  }),
}));
const v2 = e3.package('orders', '2.0.0', note, e3.record('orders', Orders, {
  initial: new Map(),
  indexes: (index) => ({
    by_status: index.key(East.function([StringType, Order], StringType, ($, _id, order) => order.status)),
  }),
  mutations: (mutation) => ({
    approve: mutation.reduce(East.function([Orders, StringType], Orders, ($, all, id) => {
      const next = $.let(all.copy());
      $.if(next.has(id), ($) => {
        const order = $.let(next.get(id));
        $(next.update(id, { item: order.item, qty: order.qty, status: 'approved' }));
      });
      return next;
    })),
  }),
  migrations: (migration) => [
    migration.rows('add_status', East.function([StringType, OrderV1], Order, ($, _id, order) => ({ item: order.item, qty: order.qty, status: 'open' }))),
  ],
}));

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
  const created = repoInit(join(dir, 'repo'));
  if (!created.success) throw created.error;
  const repo = created.repoPath;
  const storage = new LocalStorage(dirname(repo));
  const runner = new LocalTaskRunner(repo);
  const ws = 'main';
  const committed = (outcome) => {
    if (outcome.kind !== 'committed') throw new Error(`the mutation did not commit: ${JSON.stringify(outcome)}`);
  };

  await workspaceCreate(storage, repo, ws);
  for (const [pkg, written] of [
    [v1, () => recordMutate(storage, runner, repo, ws, 'orders', 'place',
      [encodeBeast2For(StringType)('o-3'), encodeBeast2For(OrderV1)({ item: 'washers', qty: 30n })], { actor: 'cli:test' })],
    [v2, () => recordMutate(storage, runner, repo, ws, 'orders', 'approve', [encodeBeast2For(StringType)('o-1')], { actor: 'cli:test' })],
  ]) {
    const zip = join(dir, `${pkg.name}-${pkg.version}.zip`);
    await e3.export(pkg, zip);
    await packageImport(storage, repo, zip);
    await workspaceDeploy(storage, repo, ws, pkg.name, pkg.version, { runner });
    committed(await written());
  }
  const notePath = [variant('field', 'inputs'), variant('field', 'note')];
  await workspaceSetDataset(storage, repo, ws, notePath, 'set in the workspace', StringType);

  const ref = await storage.datasets.read(repo, ws, 'records/orders');
  if (ref === null || ref.type !== 'value') throw new Error('the record holds no state');
  const history = await recordHistory(storage, repo, ws, 'orders');
  const rows = await workspaceGetDataset(storage, repo, ws, [variant('field', 'records'), variant('field', 'orders')]);

  const zipPath = join(out, 'workspace.zip');
  const sink = Writable.toWeb(createWriteStream(zipPath));
  const zip = new ZipWriter(sink);
  for (const file of filesUnder(repo)) {
    if (file.startsWith('locks/') || (file.startsWith('executions/') && file.endsWith('/owner.beast2'))) continue;
    await zip.add(file, readFileSync(join(repo, ...file.split('/'))));
  }
  const bytes = await zip.finish();
  await sink.close();

  writeFileSync(join(out, 'workspace.json'), `${JSON.stringify({
    release: E3_RELEASE,
    workspace: ws,
    package: { name: v2.name, version: v2.version },
    record: 'orders',
    state: ref.value.hash,
    head: history[0].hash,
    history: history.map((entry) => entry.commit.mutation),
    rows: [...rows].map(([id, order]) => ({ id, item: order.item, qty: Number(order.qty), status: order.status })),
    note: await workspaceGetDataset(storage, repo, ws, notePath),
    bytes,
  }, null, 2)}\n`);
  console.log(`e3 ${E3_RELEASE}: workspace ${ws} of ${v2.name}@${v2.version}, its record's history ${history.map((entry) => entry.commit.mutation).join(' < ')}, into ${out}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
