/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A workspace a released e3 deployed, in the repository that release wrote,
 * upgraded in place as this build opens it. It works as it is, through the
 * package the release exported — a write, a call, a run, a load, gc, an export
 * and an import — and a deploy of this build's package over it carries its
 * records forward, their states and histories, and keeps the input set in it.
 *
 * Each repository is `test/fixtures/release-<release>/`, as
 * `test/generate-deployed-workspace-fixture.mjs` wrote it with that release's
 * packages. A change to what a package's objects say that leaves this build
 * unable to read one an earlier release exported fails here.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as east from '@elaraai/east';
import {
  DictType, IntegerType, SortedMap, StringType, StructType, VariantType, compareFor, decodeBeast2For, encodeBeast2For, equalFor, none, printFor, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import e3, { type PackageDef } from '@elaraai/e3';
import type { InputPlan, RecordIndexPlan, RecordPlan, TreePath } from '@elaraai/e3-types';
import { repoGc } from './gc.js';
import { recordLoad } from './record-load.js';
import { readRecordState } from './record-state.js';
import { appliedMigrations, recordDescribe, recordHistory, recordMutate } from './records.js';
import { datasetWrite, workspaceGetDataset, workspaceSetDataset } from './trees.js';
import { openZip, packageExport, packageImport } from './package-files.js';
import { iterateZipEntries } from './zip.js';
import { repositoryOpen } from './repository-record.js';
import { workspaceDeploymentReads, workspaceGetPackage } from './workspaces.js';
import { workspaceDeploy, workspaceExport } from './workspace-files.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from './test-helpers.js';
import { LocalStorage } from './storage/local/index.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { functionCallRun, functionCallStart } from './execution/functionCall.js';
import { dataflowExecute } from './execution/local-orchestrator.js';
import type { StorageBackend, TaskRunner } from './index.js';

/** The releases whose repositories are kept: each the last before a package's
 *  objects changed. The first has no composite record. */
const RELEASES = ['1.0.122', '1.0.128', '1.0.147'];

/** What `workspace.json` says the release left in the workspace. */
interface Released {
  release: string;
  workspace: string;
  package: { name: string; version: string };
  records: Record<string, { state: string; head: string; history: string[] }>;
}

/** `test/released-workspace.mjs`: the package, which the release's generator builds too. */
const { ordersPackage } = await import(new URL('../../test/released-workspace.mjs', import.meta.url).href) as {
  ordersPackage(sdk: { east: typeof east; e3: typeof e3 }, version: string): PackageDef<Record<string, unknown>>;
};

const Orders = DictType(StringType, StructType({ item: StringType, qty: IntegerType, status: StringType }));
const Stock = DictType(VariantType({ fed: StringType, loaded: StringType, own: StringType }), StructType({ item: StringType, count: IntegerType }));
const Counts = DictType(StringType, IntegerType);
const [text, integer] = [encodeBeast2For(StringType), encodeBeast2For(IntegerType)];
const at = (...names: string[]): TreePath => names.map((name) => variant('field', name));
const [ordersPath, stockPath] = [at('records', 'orders'), at('records', 'stock')];

/** The orders, each `[item, quantity, status]`, as the record holds them. */
const ordersOf = (rows: Record<string, [string, bigint, string]>): ValueTypeOf<typeof Orders> =>
  new SortedMap(Object.entries(rows).map(([id, [item, qty, status]]) => [id, { item, qty, status }]), compareFor(StringType));
/** The stock, each source's items by their counts, as the record holds it. */
const stockOf = (sources: Partial<Record<'fed' | 'loaded' | 'own', Record<string, bigint>>>): ValueTypeOf<typeof Stock> =>
  new SortedMap(Object.entries(sources).flatMap(([source, counts]) => Object.entries(counts).map(([item, count]) =>
    [variant(source as 'own', item), { item, count }] as [ValueTypeOf<typeof Stock.key>, ValueTypeOf<typeof Stock.value>])), compareFor(Stock.key));
/** The orders the release left. */
const ORDERS = { 'o-1': ['bolts', 10n, 'approved'], 'o-2': ['nuts', 20n, 'open'], 'o-3': ['washers', 30n, 'open'] } satisfies Record<string, [string, bigint, string]>;
/** The stock the release left: what its run fed, its load and its mutation wrote. */
const STOCK = { fed: { bolts: 5n, nuts: 7n }, loaded: { washers: 11n }, own: { screws: 13n } };

for (const release of RELEASES) describe(`a workspace e3 ${release} deployed`, () => {
  const kept = fileURLToPath(new URL(`../../test/fixtures/release-${release}/`, import.meta.url));
  let tempDir: string;
  let repo: string;
  let storage: StorageBackend;
  let runner: TaskRunner;
  let released: Released;
  let ws: string;

  beforeEach(async () => {
    tempDir = createTempDir();
    repo = join(tempDir, 'repo');
    released = JSON.parse(await readFile(join(kept, 'workspace.json'), 'utf8')) as Released;
    assert.equal(released.release, release);
    ws = released.workspace;
    // The repository, every file where the release wrote it
    const zip = await openZip(join(kept, 'workspace.zip'));
    try {
      for await (const entry of iterateZipEntries(zip)) {
        const file = join(repo, ...entry.fileName.split('/'));
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, await entry.getData());
      }
    } finally {
      zip.close();
    }
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);
    await repositoryOpen(storage, repo);
  });

  afterEach(() => {
    removeTempDir(tempDir);
  });

  /** Checks what a dataset holds. */
  async function holds<T extends EastType>(path: TreePath, type: T, expected: ValueTypeOf<T>, of = { storage, repo }): Promise<void> {
    const held = await workspaceGetDataset(of.storage, of.repo, ws, path) as ValueTypeOf<T>;
    assert.ok(equalFor(type)(held, expected), `${printFor(type)(held)} is not ${printFor(type)(expected)}`);
  }
  /** Writes a record through the package deployed. */
  async function write(record: string, mutation: string, args: Uint8Array[], of = { storage, runner, repo }): Promise<void> {
    const outcome = await recordMutate(of.storage, of.runner, of.repo, ws, record, mutation, args, { actor: 'cli:test' });
    assert.equal(outcome.kind, 'committed', JSON.stringify(outcome));
  }
  /** The names of a record's commits, newest first. */
  async function history(record: string): Promise<string[]> {
    return (await recordHistory(storage, repo, ws, record)).map((entry) => entry.commit.mutation);
  }
  /** Runs the dataflow, and how many tasks and loads it executed. */
  async function run(): Promise<number> {
    const result = await dataflowExecute(storage, repo, ws, { runner });
    assert.ok(result.success, JSON.stringify(result.tasks));
    return result.executed;
  }
  /** Calls `worth`, which reads the input `price`, 3. */
  async function worth(qty: bigint): Promise<bigint> {
    const job = await functionCallStart(storage, repo, ws, 'worth',
      { args: [variant('value', integer(qty))], runner: none, limits: none, drafts: [] }, { caller: 'cli:test' });
    const { result } = await functionCallRun(storage, runner, repo, ws, job.call.id);
    if (result?.outcome.type !== 'success') assert.fail(`the call ended ${result?.outcome.type}: ${result?.stderr}`);
    return decodeBeast2For(IntegerType)(result.outcome.value.value);
  }

  it('works as it is, before a sweep and after it: read, written, called, run and loaded through the package the release exported', async () => {
    assert.deepEqual(await workspaceGetPackage(storage, repo, ws).then(({ name, version }) => ({ name, version })), released.package);
    await workspaceDeploymentReads(storage, repo, ws); // so a deploy over it reads it too
    for (const [record, { history: left }] of Object.entries(released.records)) {
      assert.deepEqual(await history(record), left);
      const signature = await recordDescribe(storage, repo, ws, record);
      assert.ok(signature !== null && signature.indexes.length === 1 && signature.indexes[0]!.built, `${record}'s index is built`);
    }
    await holds(ordersPath, Orders, ordersOf(ORDERS));
    if ('stock' in released.records) await holds(stockPath, Stock, stockOf(STOCK));

    // Nothing it ran before is run again: not a task, and not a load of what it was fed
    assert.equal(await run(), 0);
    await holds(at('tasks', 'approved', 'output'), IntegerType, 10n);
    assert.equal(await worth(4n), 12n);
    await repoGc(storage, repo, { minAge: 0 });

    await write('orders', 'approve', [text('o-2')]);
    await holds(ordersPath, Orders, ordersOf({ ...ORDERS, 'o-2': ['nuts', 20n, 'approved'] }));
    assert.equal(await run(), 1, 'the task that reads the orders');
    await holds(at('tasks', 'approved', 'output'), IntegerType, 30n);
    if ('stock' in released.records) {
      const delivery = (rows: [string, bigint][]): ValueTypeOf<typeof Counts> => new SortedMap(rows, compareFor(StringType));
      await workspaceSetDataset(storage, repo, ws, at('inputs', 'counts'), delivery([['nuts', 8n], ['rivets', 9n]]), Counts);
      await run();
      const loaded = await recordLoad(storage, runner, repo, ws, 'stock', 'loaded',
        await datasetWrite(storage, repo, delivery([['washers', 12n]]), Counts), { actor: 'cli:test' });
      assert.equal(loaded.kind, 'committed', JSON.stringify(loaded));
      await write('stock', 'count', [text('bolts'), integer(14n)]);
      await holds(stockPath, Stock, stockOf({ fed: { nuts: 8n, rivets: 9n }, loaded: { washers: 12n }, own: { bolts: 14n, screws: 13n } }));
      assert.deepEqual(await history('stock'), ['count', '$load:loaded', '$load:fed', ...released.records['stock']!.history]);
    }
    assert.deepEqual(await history('orders'), ['approve', ...released.records['orders']!.history]);

    // And all of it once more, after a sweep of all nothing names
    await repoGc(storage, repo, { minAge: 0 });
    assert.equal((await repoGc(storage, repo, { minAge: 0 })).deletedObjects, 0, 'a second sweep takes nothing');
    assert.equal(await worth(5n), 15n);
    await write('orders', 'approve', [text('o-3')]);
    assert.equal(await run(), 1);
    await holds(at('tasks', 'approved', 'output'), IntegerType, 60n);
  });

  it('exports, as a workspace and as a package, to another repository that takes it in and writes it', async () => {
    const zips = join(tempDir, 'zips');
    await mkdir(zips);
    await workspaceExport(storage, repo, ws, join(zips, 'workspace.zip'), 'orders', '2.0.1');
    await packageExport(storage, repo, released.package.name, released.package.version, join(zips, 'package.zip'));
    for (const [zip, version, orders] of [['workspace.zip', '2.0.1', ORDERS], ['package.zip', '2.0.0', {}]] as const) {
      const elsewhere = createTestRepo();
      try {
        const there = { storage: new LocalStorage(dirname(elsewhere)), runner: new LocalTaskRunner(elsewhere), repo: elsewhere };
        await packageImport(there.storage, elsewhere, join(zips, zip));
        await workspaceDeploy(there.storage, elsewhere, ws, 'orders', version, { runner: there.runner });
        await holds(ordersPath, Orders, ordersOf(orders), there);
        await write('orders', 'approve', [text('o-2')], there);
        await holds(ordersPath, Orders, ordersOf(version === '2.0.1' ? { ...ORDERS, 'o-2': ['nuts', 20n, 'approved'] } : {}), there);
        if ('stock' in released.records) {
          await write('stock', 'count', [text('pins'), integer(1n)], there);
          await holds(stockPath, Stock, stockOf(version === '2.0.1' ? { ...STOCK, own: { pins: 1n, screws: 13n } } : { own: { pins: 1n } }), there);
        }
      } finally {
        removeTestRepo(elsewhere);
      }
    }
  });

  it("carries its records forward under this build's package, their states and histories, and keeps the input set in it", async () => {
    const pkg = ordersPackage({ east, e3 }, '3.0.0');
    const zip = join(tempDir, 'orders-3.0.0.zip');
    await e3.export(pkg, zip);
    await packageImport(storage, repo, zip);
    const [records, indexes, inputs]: [RecordPlan[], RecordIndexPlan[], InputPlan[]] = [[], [], []];
    await workspaceDeploy(storage, repo, ws, pkg.name, pkg.version, {
      runner,
      onRecordPlan: (plan) => records.push(plan),
      onRecordIndex: (plan) => indexes.push(plan),
      onInputPlan: (plan) => inputs.push(plan),
    });
    assert.equal((await workspaceGetPackage(storage, repo, ws)).version, '3.0.0');

    // Each kept: the release's history, with a $deploy commit, and its index,
    // built again where this build's object for it is not the release's. A
    // record the release did not have is new.
    const keeps = (record: string): boolean => record in released.records;
    for (const record of ['orders', 'stock']) {
      assert.deepEqual(records.filter((plan) => plan.record === `records/${record}`).map(({ action }) => action),
        [keeps(record) ? variant('keep', { deploy: true }) : variant('mint', null)]);
      assert.ok((await recordDescribe(storage, repo, ws, record))!.indexes.every(({ built }) => built));
      if (!keeps(record)) continue;
      const { state, head, history: left } = released.records[record]!;
      const reindexed = indexes.some((plan) => plan.record === `records/${record}` && plan.action.type === 'build') ? ['$reindex'] : [];
      assert.deepEqual(await history(record), [...reindexed, '$deploy', ...left]);
      const deployed = (await recordHistory(storage, repo, ws, record))[reindexed.length];
      assert.equal(deployed!.commit.parent.type === 'some' && deployed!.commit.parent.value, head, 'on the head the release left');
      assert.equal(deployed!.commit.state, state, 'over the state the release left');
      const ref = await storage.datasets.read(repo, ws, `records/${record}`);
      assert.ok(ref !== null && ref.type === 'value');
      assert.equal((await readRecordState(storage, repo, ref.value.hash)).primary, (await readRecordState(storage, repo, state)).primary,
        'the rows, as the release held them');
      assert.deepEqual(appliedMigrations(ref.value.versions), record === 'orders' ? ['add_status'] : []);
    }

    // The input set in the workspace, kept
    assert.equal(inputs.find((plan) => plan.input === 'inputs/note')?.action.type, 'keep');
    await holds(at('inputs', 'note'), StringType, 'set in the workspace');

    // And this build writes them, through its own mutations
    await write('orders', 'approve', [text('o-2')]);
    await holds(ordersPath, Orders, ordersOf({ ...ORDERS, 'o-2': ['nuts', 20n, 'approved'] }));
    await write('stock', 'count', [text('pins'), integer(1n)]);
    await holds(stockPath, Stock, stockOf(keeps('stock') ? { ...STOCK, own: { pins: 1n, screws: 13n } } : { own: { pins: 1n } }));
    assert.equal((await history('orders'))[0], 'approve');
  });
});
