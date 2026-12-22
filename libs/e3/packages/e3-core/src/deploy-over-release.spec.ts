/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A deploy of this build's package over a workspace a released e3 deployed,
 * in the repository that release wrote: the release upgraded in place as this
 * build opens it, and the workspace's record carried forward, its state and
 * history, and the input set in it kept.
 *
 * The repository is `test/fixtures/release-1.0.122/`, as
 * `test/generate-deployed-workspace-fixture.mjs` wrote it with that release's
 * packages: the last release before record objects gained `sources`, so the
 * package the workspace has deployed holds a record object, mutations, an index
 * and a migration in the forms it exported them. A wire that changes and leaves
 * a deploy unable to read what a workspace an earlier release deployed holds
 * fails here.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DictType, East, IntegerType, SortedMap, StringType, StructType, compareFor, encodeBeast2For, equalFor, variant,
  type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { decodeDeployedRecordObject, decodePackageObject, decodeRecordObject, type InputPlan, type RecordIndexPlan, type RecordPlan, type TreePath } from '@elaraai/e3-types';
import { readRecordState } from './record-state.js';
import { appliedMigrations, recordDescribe, recordHistory, recordMutate } from './records.js';
import { workspaceGetDataset } from './trees.js';
import { openZip, packageImport } from './package-files.js';
import { iterateZipEntries } from './zip.js';
import { repositoryOpen } from './repository-record.js';
import { workspaceDeploymentReads, workspaceGetPackage, workspaceGetState } from './workspaces.js';
import { workspaceDeploy } from './workspace-files.js';
import { createTempDir, removeTempDir } from './test-helpers.js';
import { LocalStorage } from './storage/local/index.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import type { StorageBackend, TaskRunner } from './index.js';

/** The repository the 1.0.122 release left the workspace in, and what it says
 *  the workspace holds. */
const RELEASED = fileURLToPath(new URL('../../test/fixtures/release-1.0.122/', import.meta.url));

/** What `workspace.json` says the release left in the workspace. */
interface Released {
  release: string;
  workspace: string;
  package: { name: string; version: string };
  record: string;
  state: string;
  head: string;
  history: string[];
  rows: Array<{ id: string; item: string; qty: number; status: string }>;
  note: string;
}

const OrderV1 = StructType({ item: StringType, qty: IntegerType });
const Order = StructType({ item: StringType, qty: IntegerType, status: StringType });
const Orders = DictType(StringType, Order);
const sameOrders = equalFor(Orders);
const ordersPath: TreePath = [variant('field', 'records'), variant('field', 'orders')];
const notePath: TreePath = [variant('field', 'inputs'), variant('field', 'note')];

/** This build's release of the package the workspace has deployed: the record
 *  as the release's 2.0.0 declared it — its type, its migration, its index and
 *  its mutation — and the input, each built and exported by this build's SDK. */
function current() {
  return e3.package('orders', '3.0.0', e3.input('note', StringType, variant('value', 'as the package gives it')), e3.record('orders', Orders, {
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
}

/** The rows the release left, as the record holds them. */
function rowsOf(released: Released): ValueTypeOf<typeof Orders> {
  return new SortedMap(released.rows.map(({ id, item, qty, status }): [string, ValueTypeOf<typeof Order>] =>
    [id, { item, qty: BigInt(qty), status }]), compareFor(StringType));
}

describe('a deploy over a workspace a released e3 deployed', () => {
  let tempDir: string;
  let repo: string;
  let storage: StorageBackend;
  let runner: TaskRunner;
  let released: Released;

  beforeEach(async () => {
    tempDir = createTempDir();
    repo = join(tempDir, 'repo');
    released = JSON.parse(await readFile(join(RELEASED, 'workspace.json'), 'utf8')) as Released;
    // The repository, every file where the release wrote it
    const zip = await openZip(join(RELEASED, 'workspace.zip'));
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

  /** The names of the record's commits, newest first. */
  async function history(): Promise<string[]> {
    return (await recordHistory(storage, repo, released.workspace, released.record)).map((entry) => entry.commit.mutation);
  }

  it("holds a package whose record object is of the release's form, which only a deploy over it reads", async () => {
    const state = await workspaceGetState(storage, repo, released.workspace);
    assert.ok(state !== null);
    assert.equal(state.packageVersion, released.package.version);
    const pkg = decodePackageObject(await storage.objects.read(repo, state.packageHash));
    const bytes = await storage.objects.read(repo, pkg.records.get(released.record)!);
    assert.throws(() => decodeRecordObject(bytes), /the package was exported by an older e3 SDK/);
    assert.equal(decodeDeployedRecordObject(bytes).path, `records/${released.record}`);
    await workspaceDeploymentReads(storage, repo, released.workspace); // so a deploy over it reads it
    // Its rows read, as the release's stored state, upgraded as this build
    // opened it; the record, through the package, only once a package this
    // build exported is deployed over it
    assert.ok(sameOrders(await workspaceGetDataset(storage, repo, released.workspace, ordersPath) as ValueTypeOf<typeof Orders>, rowsOf(released)));
    await assert.rejects(history(), /the record object does not decode: the package was exported by an older e3 SDK — re-export it with the current one/);
  });

  it("carries the workspace's record forward, its state and history, and keeps the input set in it", async () => {
    const pkg = current();
    const zip = join(tempDir, 'orders-3.0.0.zip');
    await e3.export(pkg, zip);
    await packageImport(storage, repo, zip);
    const records: RecordPlan[] = [];
    const indexes: RecordIndexPlan[] = [];
    const inputs: InputPlan[] = [];
    await workspaceDeploy(storage, repo, released.workspace, pkg.name, pkg.version, {
      runner,
      onRecordPlan: (plan) => records.push(plan),
      onRecordIndex: (plan) => indexes.push(plan),
      onInputPlan: (plan) => inputs.push(plan),
    });
    assert.equal((await workspaceGetPackage(storage, repo, released.workspace)).version, '3.0.0');

    // Kept at the end of its chain: the release's history, with a $deploy
    // commit, and its index built again under this build's object for it
    assert.deepEqual(records, [{ record: `records/${released.record}`, action: variant('keep', { deploy: true }) }]);
    assert.deepEqual(indexes, [{ record: `records/${released.record}`, index: 'by_status', action: variant('build', null) }]);
    assert.deepEqual(await history(), ['$reindex', '$deploy', ...released.history]);
    const [, deployed] = await recordHistory(storage, repo, released.workspace, released.record);
    assert.equal(deployed!.commit.parent.type === 'some' && deployed!.commit.parent.value, released.head, 'on the head the release left');
    assert.equal(deployed!.commit.state, released.state, 'over the state the release left');

    const ref = await storage.datasets.read(repo, released.workspace, `records/${released.record}`);
    assert.ok(ref !== null && ref.type === 'value');
    assert.equal((await readRecordState(storage, repo, ref.value.hash)).primary, (await readRecordState(storage, repo, released.state)).primary,
      'the rows, as the release held them');
    assert.deepEqual(appliedMigrations(ref.value.versions), ['add_status']);
    assert.ok(sameOrders(await workspaceGetDataset(storage, repo, released.workspace, ordersPath) as ValueTypeOf<typeof Orders>, rowsOf(released)));
    const signature = await recordDescribe(storage, repo, released.workspace, released.record);
    assert.deepEqual(signature?.indexes.map(({ name, built }) => [name, built]), [['by_status', true]]);

    // The input set in the workspace, kept
    assert.deepEqual(inputs.map((plan) => [plan.input, plan.action.type]), [['inputs/note', 'keep']]);
    assert.equal(await workspaceGetDataset(storage, repo, released.workspace, notePath), released.note);

    // And this build writes it, through its own mutation
    const approved = await recordMutate(storage, runner, repo, released.workspace, released.record, 'approve',
      [encodeBeast2For(StringType)('o-2')], { actor: 'cli:test' });
    assert.equal(approved.kind, 'committed', JSON.stringify(approved));
    const rows = await workspaceGetDataset(storage, repo, released.workspace, ordersPath) as ValueTypeOf<typeof Orders>;
    assert.equal(rows.get('o-2')?.status, 'approved');
    assert.deepEqual((await history()).slice(0, 3), ['approve', '$reindex', '$deploy']);
  });
});
