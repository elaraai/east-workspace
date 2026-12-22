/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A deploy that migrates records and stops part way (#1998), at every write it
 * makes: the rows and the history are there whichever write was its last, and
 * the next deploy carries on from what it left, migrated or not. Over a plain
 * record and a composite one, on a real runner over a local repository. What a
 * stop does to records it migrates nothing of, and to inputs, is the deploy's
 * contract suite (`contract/workspace-deploy.ts`), which every backend runs.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  ArrayType, DictType, East, IntegerType, StringType, StructType, VariantType, encodeBeast2For, variant, type ValueTypeOf,
} from '@elaraai/east';
import e3, { type PackageDef } from '@elaraai/e3';
import { manifestElementCount, type TreePath } from '@elaraai/e3-types';
import { stopsAfter } from './contract/stopping-writes.js';
import { readManifest } from './dataset-open.js';
import { RecordDeployRefusedError } from './errors.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { packageImport } from './package-files.js';
import { verifyRecord } from './record-verify.js';
import { readRecordState } from './record-state.js';
import { appliedMigrations, recordHistory, recordMutate, type RecordRef } from './records.js';
import { LocalStorage } from './storage/local/index.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from './test-helpers.js';
import { workspaceGetDataset } from './trees.js';
import { workspaceDeploy } from './workspace-files.js';
import { workspaceCreate, workspaceGetPackage } from './workspaces.js';

const RowV1 = StructType({ title: StringType });
const RowV2 = StructType({ title: StringType, owner: StringType });
const PlansV1 = DictType(StringType, RowV1);
const PlansV2 = DictType(StringType, RowV2);
const ROWS = 20;

/** Rows of a title, and `seed(n)`, which writes rows p-0 … p-(n-1). */
const v1 = (): PackageDef<Record<string, unknown>> => e3.package('plans', '1.0.0', e3.record('plans', PlansV1, {
  initial: new Map(),
  mutations: (mutation) => ({
    seed: mutation.reduce(East.function([PlansV1, IntegerType], PlansV1, ($, _state, n) => {
      const out = $.let(new Map(), PlansV1);
      $.for(East.Array.range(0n, n), ($, i) => {
        $(out.insert(East.str`p-${i}`, { title: East.str`Plan ${i}` }));
      });
      return out;
    })),
  }),
}));

/** An owner on each row, by a step that changes the type, with an index by
 *  owner; and in 3.0.0 the rows keyed by their title, by a step that does not. */
const later = (version: '2.0.0' | '3.0.0'): PackageDef<Record<string, unknown>> => e3.package('plans', version, e3.record('plans', PlansV2, {
  initial: new Map(),
  indexes: (index) => ({ by_owner: index.on(['owner']) }),
  migrations: (migration) => [
    migration.rows('add_owner', East.function([StringType, RowV1], RowV2, ($, _id, row) => ({ title: row.title, owner: 'nobody' }))),
    ...(version === '3.0.0' ? [migration.rekey('by_title', East.function([StringType, RowV2], StructType({ key: StringType, value: RowV2 }),
      ($, _id, row) => ({ key: row.title, value: row })))] : []),
  ],
}));

describe('a deploy that migrates, and stops part way', () => {
  let repo: string;
  let tempDir: string;
  let storage: LocalStorage;
  let runner: LocalTaskRunner;

  before(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);
    for (const pkg of [v1(), later('2.0.0'), later('3.0.0')]) await imported(pkg);
  });
  after(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  async function imported(pkg: PackageDef<Record<string, unknown>>): Promise<void> {
    const zip = join(tempDir, `${pkg.name}-${pkg.version}.zip`);
    await e3.export(pkg, zip);
    await packageImport(storage, repo, zip);
  }

  const deploy = (ws: string, pkg: string, version: string, writes = Infinity): Promise<void> =>
    workspaceDeploy(stopsAfter(storage, writes), repo, ws, pkg, version, { runner });

  /** Deploys and stops after so many writes: whether it was cut short. */
  const stops = (ws: string, pkg: string, version: string, writes: number): Promise<boolean> =>
    deploy(ws, pkg, version, writes).then(() => false, (err: Error) => {
      assert.equal(err.message, 'the writer has stopped');
      return true;
    });

  async function refOf(ws: string, record: string): Promise<RecordRef> {
    const ref = await storage.datasets.read(repo, ws, `records/${record}`);
    assert.ok(ref?.type === 'value', `${ws}: the record holds a state`);
    return ref.value;
  }

  /** Asserts the record holds so many rows, at whatever type they are. */
  async function assertRows(ws: string, record: string, rows: number): Promise<void> {
    const state = await readRecordState(storage, repo, (await refOf(ws, record)).hash);
    assert.equal(manifestElementCount((await readManifest(storage, repo, state.primary))!), rows, `${ws}: every row is there`);
  }

  /** Asserts the record is whole, each index what a rebuild holds. */
  async function assertWhole(ws: string, record: string): Promise<void> {
    const report = await verifyRecord(storage, repo, ws, record, { tier: 'equivalence' });
    assert.deepEqual(report.issues.map((issue) => issue.message), [], ws);
  }

  /** Workspace `ws` at 1.0.0, its record seeded. */
  async function seeded(ws: string): Promise<void> {
    await workspaceCreate(storage, repo, ws);
    await deploy(ws, 'plans', '1.0.0');
    const outcome = await recordMutate(storage, runner, repo, ws, 'plans', 'seed', [encodeBeast2For(IntegerType)(BigInt(ROWS))], { actor: 'test' });
    assert.equal(outcome.kind, 'committed', JSON.stringify(outcome));
  }

  const plansPath: TreePath = [variant('field', 'records'), variant('field', 'plans')];

  /** Asserts `ws` is what 3.0.0 makes of the seeded record: its rows, its
   *  history with each step in it once, and its indexes. */
  async function assertAtV3(ws: string, state: string): Promise<void> {
    assert.equal((await workspaceGetPackage(storage, repo, ws)).version, '3.0.0');
    const rows = await workspaceGetDataset(storage, repo, ws, plansPath) as ValueTypeOf<typeof PlansV2>;
    assert.equal(rows.size, ROWS);
    assert.deepEqual(rows.get('Plan 7'), { title: 'Plan 7', owner: 'nobody' });
    const ref = await refOf(ws, 'plans');
    assert.equal(ref.hash, state, `${ws}: the state a deploy that does not stop leaves`);
    assert.deepEqual(appliedMigrations(ref.versions), ['add_owner', 'by_title']);
    const history = (await recordHistory(storage, repo, ws, 'plans')).map(({ commit }) => commit.mutation).reverse();
    assert.deepEqual(history.filter((name) => !['$deploy', '$reindex'].includes(name)),
      ['$init', 'seed', '$migrate:add_owner', '$migrate:by_title'], `${ws}: each commit once`);
    await assertWhole(ws, 'plans');
  }

  it('keeps a record\'s rows and history wherever it stops, and migrates it once', async () => {
    await seeded('whole');
    await deploy('whole', 'plans', '3.0.0');
    const state = (await refOf('whole', 'plans')).hash;
    await assertAtV3('whole', state);

    let writes = 0;
    for (let stopped = true; stopped; writes++) {
      const ws = `direct-${writes}`;
      await seeded(ws);
      stopped = await stops(ws, 'plans', '3.0.0', writes);
      await assertRows(ws, 'plans', ROWS);
      await deploy(ws, 'plans', '3.0.0');
      await assertAtV3(ws, state);
    }
    assert.ok(writes > 3, `it stopped at each of the deploy's writes: ${writes - 1}`);
  });

  it('carries a record a stopped deploy had migrated on to a later package', async () => {
    await seeded('steps');
    await deploy('steps', 'plans', '2.0.0');
    await deploy('steps', 'plans', '3.0.0');
    const state = (await refOf('steps', 'plans')).hash;

    let carried = 0;
    for (let writes = 0, stopped = true; stopped; writes++) {
      const ws = `later-${writes}`;
      await seeded(ws);
      stopped = await stops(ws, 'plans', '2.0.0', writes);
      const { version } = await workspaceGetPackage(storage, repo, ws);
      if (version === '1.0.0' && appliedMigrations((await refOf(ws, 'plans')).versions).length === 1) carried++;
      await deploy(ws, 'plans', '3.0.0');
      await assertAtV3(ws, state);
    }
    assert.ok(carried > 0, 'some stopped with the record migrated and the workspace naming the package before');
  });

  it('refuses to take such a record back to the package the workspace names, and leaves it', async () => {
    await seeded('back');
    assert.ok(await stops('back', 'plans', '2.0.0', 1));
    const ref = await refOf('back', 'plans');
    assert.deepEqual(appliedMigrations(ref.versions), ['add_owner']);
    await assert.rejects(deploy('back', 'plans', '1.0.0'), (err: Error) => {
      assert.ok(err instanceof RecordDeployRefusedError);
      assert.match(err.message, /'add_owner' applied, and the package declares none/);
      return true;
    });
    assert.equal((await refOf('back', 'plans')).hash, ref.hash);
  });

  it('keeps a composite record\'s rows and sources wherever it stops, and migrates it once', async () => {
    const Delivery = ArrayType(StructType({ id: StringType, hours: IntegerType }));
    const JobV1 = StructType({ status: StringType, hours: IntegerType });
    const JobV2 = StructType({ status: StringType, hours: IntegerType, note: StringType });
    const Key = VariantType({ erp: StringType, own: StringType });
    const initial = new Map(Array.from({ length: ROWS }, (_, i): [string, ValueTypeOf<typeof JobV1>] => [`k${i}`, { status: 'open', hours: BigInt(i) }]));
    await imported(e3.package('jobs', '1.0.0', e3.recordComposite('jobs', JobV1, {
      sources: (source) => ({ erp: source.load(StringType, Delivery, () => {}), own: source.mutations(StringType) }),
      initial: { own: initial },
      indexes: (index) => ({ by_status: index.on(['status']) }),
    })));
    await imported(e3.package('jobs', '2.0.0', e3.recordComposite('jobs', JobV2, {
      sources: (source) => ({ erp: source.load(StringType, Delivery, () => {}), own: source.mutations(StringType) }),
      indexes: (index) => ({ by_status: index.on(['status']) }),
      migrations: (migration) => [
        migration.rows('add_note', East.function([Key, JobV1], JobV2, (_$, _key, row) => ({ status: row.status, hours: row.hours, note: 'migrated' }))),
      ],
    })));
    await workspaceCreate(storage, repo, 'jobs-whole');
    await deploy('jobs-whole', 'jobs', '1.0.0');
    await deploy('jobs-whole', 'jobs', '2.0.0');
    const state = (await refOf('jobs-whole', 'jobs')).hash;

    let writes = 0;
    for (let stopped = true; stopped; writes++) {
      const ws = `jobs-${writes}`;
      await workspaceCreate(storage, repo, ws);
      await deploy(ws, 'jobs', '1.0.0');
      stopped = await stops(ws, 'jobs', '2.0.0', writes);
      await assertRows(ws, 'jobs', ROWS);
      await deploy(ws, 'jobs', '2.0.0');
      const ref = await refOf(ws, 'jobs');
      assert.equal(ref.hash, state, `${ws}: the state a deploy that does not stop leaves`);
      const history = (await recordHistory(storage, repo, ws, 'jobs')).map(({ commit }) => commit.mutation).reverse();
      assert.deepEqual(history.filter((name) => !['$deploy', '$reindex'].includes(name)), ['$init', '$migrate:add_note'], ws);
      const held = await readRecordState(storage, repo, ref.hash);
      assert.ok(held.kind === 'composite');
      assert.deepEqual([...held.sources.keys()].sort(), ['erp', 'own']);
      await assertWhole(ws, 'jobs');
    }
    assert.ok(writes > 3, `it stopped at each of the deploy's writes: ${writes - 1}`);
  });
});
