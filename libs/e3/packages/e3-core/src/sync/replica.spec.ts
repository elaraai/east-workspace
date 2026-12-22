/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A replica of a selection, made in a second repository and run there with
 * e3's own dataflow, against the origin it was described from: the results
 * are the origin's, its structure is all it fetches before it runs, and
 * nothing a task of the selection does not read is fetched at all.
 */

import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { ArrayType, DictType, East, IntegerType, SortedMap, StringType, StructType, compareFor, encodeBeast2For, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';
import { decodeCollectionManifest, encodeCollectionManifest, type SyncDescription, type SyncSelection } from '@elaraai/e3-types';
import { dataflowGetGraph, dataflowResolveInputHashes } from '../dataflow.js';
import { SyncObjectError, SyncReleaseError, SyncSelectionError, WorkspaceExistsError } from '../errors.js';
import { dataflowExecute } from '../execution/local-orchestrator.js';
import { LocalTaskRunner } from '../execution/LocalTaskRunner.js';
import { inputsHash } from '../executions.js';
import { gcObjectReaders, markReachable } from '../gc-graph.js';
import { packageImport } from '../package-files.js';
import {
  LOAD_PENDING_SLOT, encodeFeedSlot, loadAsOfSlot, loadCommitSlot, loadExecutionSlot, loadFeedSlot, loadIdSlot, loadSourceSlot,
} from '../record-load-slots.js';
import { recordMutate } from '../records.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { LocalStorage } from '../storage/local/LocalBackend.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from '../test-helpers.js';
import { workspaceSetDataset } from '../trees.js';
import { uuidv7 } from '../uuid.js';
import { readStateOrThrow, workspaceCreate, workspaceDeploy } from '../workspaces.js';
import { syncDescribe } from './describe.js';
import { originObjects, replicaCreate, withReadThrough, type OriginObjects } from './replica.js';

const add = East.function([IntegerType], IntegerType, ($, x) => x.add(1n));
const RowsType = DictType(IntegerType, IntegerType);

/** 8,000 rows, stored as a collection of several segments. */
const rowsOf = (offset: bigint): SortedMap<bigint, bigint> =>
  new SortedMap(Array.from({ length: 8000 }, (_, i) => [BigInt(i), BigInt(i) + offset] as [bigint, bigint]), compareFor(IntegerType));

const tasks = (...names: string[]): SyncSelection => variant('partial', {
  tasks: names, binds: { paths: [], functions: [], records: [], pages: [] }, records: [],
});

/** An origin and a replica repository, in one local backend. */
function repositories(t: TestContext): { storage: StorageBackend; origin: string; replica: string; dir: string } {
  const origin = createTestRepo();
  const replica = createTestRepo();
  const dir = createTempDir();
  t.after(() => {
    removeTestRepo(origin);
    removeTestRepo(replica);
    removeTempDir(dir);
  });
  return { storage: new LocalStorage(), origin, replica, dir };
}

/** Deploys a package to workspace `ws` of a repository. */
async function deploy(storage: StorageBackend, repo: string, dir: string, name: string, pkg: Parameters<typeof e3.export>[0]): Promise<void> {
  const zip = join(dir, `${name}-${Math.random().toString(16).slice(2)}.zip`);
  await e3.export(pkg, zip);
  await packageImport(storage, repo, zip);
  await workspaceCreate(storage, repo, 'ws');
  await workspaceDeploy(storage, repo, 'ws', name, '1.0.0');
}

/** An origin's objects, every request to it recorded. */
function recording(origin: OriginObjects): OriginObjects & { readonly asked: string[]; readonly requests: number[] } {
  const asked: string[] = [];
  const requests: number[] = [];
  return {
    asked,
    requests,
    async read(hashes) {
      requests.push(hashes.length);
      asked.push(...hashes);
      return origin.read(hashes);
    },
  };
}

/** A task's latest execution over its current inputs, which must be a success. */
async function latest(storage: StorageBackend, repo: string, name: string): Promise<{ taskHash: string; inputsHash: string; outputHash: string; plan: boolean }> {
  const task = (await dataflowGetGraph(storage, repo, 'ws')).tasks.find((each) => each.name === name);
  assert.ok(task, `${name} is a task of ${repo}`);
  const inputs = await dataflowResolveInputHashes(storage, repo, 'ws', task);
  assert.ok(inputs.every((hash) => hash !== null), `${name}'s inputs are all assigned`);
  const inHash = inputsHash(inputs as string[]);
  const status = await storage.refs.executionGetLatest(repo, task.hash, inHash);
  assert.ok(status?.type === 'success', `${name} succeeded in ${repo}: ${status?.type}`);
  return { taskHash: task.hash, inputsHash: inHash, outputHash: status.value.outputHash, plan: status.value.plan.type === 'some' };
}

/** Holds each task's result at the replica to the origin's. */
async function sameResults(t: TestContext, storage: StorageBackend, origin: string, replica: string, names: readonly string[]): Promise<void> {
  for (const name of names) {
    const there = await latest(storage, origin, name);
    const here = await latest(storage, replica, name);
    t.diagnostic(`${name}: inputs ${here.inputsHash} output ${here.outputHash} at the replica; inputs ${there.inputsHash} output ${there.outputHash} at the origin`);
    assert.equal(here.taskHash, there.taskHash, `${name}'s task hash`);
    assert.equal(here.inputsHash, there.inputsHash, `${name}'s inputs hash`);
    assert.equal(here.outputHash, there.outputHash, `${name}'s output hash`);
  }
}

/** Everything a root reaches at the origin, as gc's mark finds it. */
async function closureOf(storage: StorageBackend, repo: string, root: string): Promise<Set<string>> {
  const { readObject, readHead } = gcObjectReaders(storage, repo);
  const reached = await markReachable(readObject, new Set([root]), { readHead });
  reached.add(root);
  return reached;
}

/** A dataset's value's hash at the origin. */
async function valueOf(storage: StorageBackend, repo: string, refPath: string): Promise<{ hash: string; self: string | undefined }> {
  const ref = await storage.datasets.read(repo, 'ws', refPath);
  assert.ok(ref?.type === 'value', `${refPath} has a value`);
  return { hash: ref.value.hash, self: [...ref.value.versions.values()][0] };
}

/** `a -> first -> second`, and beside it `other`, a large input only `use_other` reads. */
function chainWithOther(): Parameters<typeof e3.export>[0] {
  const a = e3.input('a', IntegerType, variant('value', 1n));
  const first = e3.task('first', [a], add);
  const second = e3.task('second', [first.output], add);
  const other = e3.input('other', RowsType, variant('value', rowsOf(7n)));
  const useOther = e3.task('use_other', [other], East.function([RowsType], IntegerType, ($, rows) => rows.size()));
  return e3.package('chain', '1.0.0', a, first, second, other, useOther);
}

describe('a replica of a selection', { concurrency: false }, () => {
  it('runs a whole chain to the origin\'s results, and fetches nothing of a dataset no task of it reads', async (t) => {
    const { storage, origin, replica, dir } = repositories(t);
    await deploy(storage, origin, dir, 'chain', chainWithOther());

    const description = await syncDescribe(storage, origin, 'ws', tasks('first', 'second'));
    const asked = recording(originObjects(storage, origin, description));
    await replicaCreate(storage, replica, 'ws', description, asked);
    const ran = await dataflowExecute(withReadThrough(storage, replica, asked), replica, 'ws');
    assert.equal(ran.success, true);
    assert.equal(ran.executed, 2);

    const there = await dataflowExecute(storage, origin, 'ws');
    assert.equal(there.success, true);
    await sameResults(t, storage, origin, replica, ['first', 'second']);

    // Nothing of `other` was asked for, and none of it may be read: not its
    // manifest, nor a segment of it
    const otherValue = (await valueOf(storage, origin, 'inputs/other')).hash;
    const other = await closureOf(storage, origin, otherValue);
    assert.deepEqual(asked.asked.filter((hash) => other.has(hash)), []);
    const segment = decodeCollectionManifest(await storage.objects.read(origin, otherValue)).entries[0]!.hash;
    assert.ok(other.has(segment) && segment !== otherValue, 'a segment of `other`');
    assert.equal((await originObjects(storage, origin, description).read([otherValue, segment])).size, 0);
    t.diagnostic(`the origin was asked for ${new Set(asked.asked).size} objects of the ${await storage.objects.count(origin)} it holds, in ${asked.requests.length} requests`);
  });

  it('runs the lower half of a chain from the upper half\'s output, which the origin made', async (t) => {
    const { storage, origin, replica, dir } = repositories(t);
    await deploy(storage, origin, dir, 'chain', chainWithOther());
    const firstOnly = await dataflowExecute(storage, origin, 'ws', { filter: 'first' });
    assert.equal(firstOnly.success, true);

    const description = await syncDescribe(storage, origin, 'ws', tasks('second'));
    const asked = recording(originObjects(storage, origin, description));
    await replicaCreate(storage, replica, 'ws', description, asked);
    assert.deepEqual((await dataflowGetGraph(storage, replica, 'ws')).tasks.map((task) => [task.name, task.dependsOn]), [['second', []]]);
    const ran = await dataflowExecute(withReadThrough(storage, replica, asked), replica, 'ws');
    assert.equal(ran.success, true);
    assert.equal(ran.executed, 1);

    assert.equal((await dataflowExecute(storage, origin, 'ws')).success, true);
    await sameResults(t, storage, origin, replica, ['second']);
  });

  it('runs a split task, and the task after it, to the origin\'s results', async (t) => {
    const pieceBytes = process.env.E3_TEST_PIECE_BYTES;
    // Pieces of 16 to 256 stored bytes: a piece a segment
    process.env.E3_TEST_PIECE_BYTES = '64';
    t.after(() => {
      if (pieceBytes === undefined) delete process.env.E3_TEST_PIECE_BYTES;
      else process.env.E3_TEST_PIECE_BYTES = pieceBytes;
    });
    const { storage, origin, replica, dir } = repositories(t);
    const rows = e3.input('rows', RowsType, variant('value', rowsOf(0n)));
    const total = e3.streamTask('total', {
      inputs: [e3.partition(rows)],
      output: e3.output.fold(IntegerType, { zero: 0n, combine: (_$, a, b) => a.add(b) }),
    }, ($, rows, emit) => {
      $.for(rows, ($, value) => {
        $(emit(value));
      });
    });
    const report = e3.task('report', [total.output], East.function([IntegerType], IntegerType, ($, sum) => sum.multiply(2n)));
    await deploy(storage, origin, dir, 'split', e3.package('split', '1.0.0', rows, total, report));

    const description = await syncDescribe(storage, origin, 'ws', tasks('total', 'report'));
    const asked = recording(originObjects(storage, origin, description));
    await replicaCreate(storage, replica, 'ws', description, asked);
    const ran = await dataflowExecute(withReadThrough(storage, replica, asked), replica, 'ws');
    assert.equal(ran.success, true);

    assert.equal((await dataflowExecute(storage, origin, 'ws')).success, true);
    await sameResults(t, storage, origin, replica, ['total', 'report']);
    assert.equal((await latest(storage, replica, 'total')).plan, true, 'the replica split the task');
    assert.equal((await latest(storage, origin, 'total')).plan, true, 'and so did the origin');
  });

  it('fetches only its structure as it is made: no segment of an input, in fewer requests than objects', async (t) => {
    const { storage, origin, replica, dir } = repositories(t);
    const rows = e3.input('rows', RowsType, variant('value', rowsOf(0n)));
    const counts = Array.from({ length: 6 }, (_, i) =>
      e3.task(`count_${i}`, [rows], East.function([RowsType], IntegerType, ($, rows) => rows.size().add(BigInt(i)))));
    await deploy(storage, origin, dir, 'counts', e3.package('counts', '1.0.0', rows, ...counts));

    const description = await syncDescribe(storage, origin, 'ws', tasks(...counts.map((_, i) => `count_${i}`)));
    const asked = recording(originObjects(storage, origin, description));
    await replicaCreate(storage, replica, 'ws', description, asked);

    const manifest = decodeCollectionManifest(await storage.objects.read(origin, (await valueOf(storage, origin, 'inputs/rows')).hash));
    assert.equal(manifest.level, 0n, 'the rows are one level of segments');
    assert.ok(manifest.entries.length > 1, `the rows are in several segments: ${manifest.entries.length}`);
    const segments = new Set(manifest.entries.map((entry) => entry.hash));
    assert.deepEqual(asked.asked.filter((hash) => segments.has(hash)), [], 'no segment was asked for');
    const fetched = new Set(asked.asked).size;
    t.diagnostic(`made with ${fetched} objects in ${asked.requests.length} requests (${asked.requests.join(', ')})`);
    assert.ok(asked.requests.length < fetched, `${asked.requests.length} requests for ${fetched} objects`);

    const ran = await dataflowExecute(withReadThrough(storage, replica, asked), replica, 'ws');
    assert.equal(ran.success, true);
    assert.equal(ran.executed, counts.length);
    assert.ok(asked.asked.some((hash) => segments.has(hash)), 'its run fetched the segments it read');
  });

  it('runs a task that reads a record from its state, fetching none of its commits', async (t) => {
    const { storage, origin, replica, dir } = repositories(t);
    const counter = e3.record('counter', IntegerType, {
      initial: 0n,
      mutations: (mutation) => ({
        increment: mutation.reduce(East.function([IntegerType, IntegerType], IntegerType, ($, state, by) => state.add(by))),
      }),
    });
    const reader = e3.task('reader', [counter], East.function([IntegerType], IntegerType, ($, c) => c.multiply(2n)));
    await deploy(storage, origin, dir, 'recflow', e3.package('recflow', '1.0.0', counter, reader));
    const outcome = await recordMutate(storage, new LocalTaskRunner(origin), origin, 'ws', 'counter', 'increment', [encodeBeast2For(IntegerType)(5n)], { actor: 'cli:test' });
    assert.equal(outcome.kind, 'committed');

    const held = await valueOf(storage, origin, 'records/counter');
    assert.ok(held.self !== undefined && held.self !== held.hash, 'the record names its head commit beside its state');
    const description = await syncDescribe(storage, origin, 'ws', tasks('reader'));
    const asked = recording(originObjects(storage, origin, description));
    await replicaCreate(storage, replica, 'ws', description, asked);
    const ran = await dataflowExecute(withReadThrough(storage, replica, asked), replica, 'ws');
    assert.equal(ran.success, true);

    assert.equal((await dataflowExecute(storage, origin, 'ws')).success, true);
    await sameResults(t, storage, origin, replica, ['reader']);
    assert.ok(asked.asked.includes(held.hash), 'the state was fetched');
    assert.ok(!asked.asked.includes(held.self), 'its head commit was not');
  });

  it('refuses a task whose inputs the origin made from two values of one input, and runs it with the task the origin makes again first', async (t) => {
    const { storage, origin, replica, dir } = repositories(t);
    const a = e3.input('a', IntegerType, variant('value', 1n));
    const left = e3.task('left', [a], add);
    const right = e3.task('right', [a], add);
    const joined = e3.task('join', [left.output, right.output], East.function([IntegerType, IntegerType], IntegerType, ($, l, r) => l.add(r)));
    await deploy(storage, origin, dir, 'diamond', e3.package('diamond', '1.0.0', a, left, right, joined));
    assert.equal((await dataflowExecute(storage, origin, 'ws')).success, true);
    // `left` made again from a new value of `a`, `right` still from the old
    await workspaceSetDataset(storage, origin, 'ws', [variant('field', 'inputs'), variant('field', 'a')], 2n, IntegerType);
    assert.equal((await dataflowExecute(storage, origin, 'ws', { filter: 'left' })).success, true);

    await assert.rejects(syncDescribe(storage, origin, 'ws', tasks('join')),
      (err: unknown) => err instanceof SyncSelectionError && /'join'/.test(err.message) && /'\.inputs\.a'/.test(err.message));
    const description = await syncDescribe(storage, origin, 'ws', tasks('right', 'join'));
    const asked = recording(originObjects(storage, origin, description));
    await replicaCreate(storage, replica, 'ws', description, asked);
    assert.equal((await dataflowExecute(withReadThrough(storage, replica, asked), replica, 'ws')).executed, 2);
    const there = await dataflowExecute(storage, origin, 'ws');
    assert.equal(there.executed, 2, 'the origin makes `right` again, then `join`');
    await sameResults(t, storage, origin, replica, ['right', 'join']);
  });

  describe('counts what a composite record was loaded from as what a task was made from', () => {
    const Line = StructType({ id: StringType, qty: IntegerType });
    const Book = ArrayType(Line);
    const OrderRow = StructType({ qty: IntegerType });
    const book = [variant('field', 'inputs'), variant('field', 'book')];
    const lines = (...ids: string[]) => ids.map((id) => ({ id, qty: 1n }));

    /**
     * `book`, read through a task (`copy`) and through a composite record
     * (`orders`), a record loaded from what a task makes of `orders`
     * (`ledger`), and tasks that read each beside `book`, or beside `other`,
     * a task's output made from it.
     */
    async function origins(t: TestContext): Promise<{ storage: StorageBackend; origin: string }> {
      const { storage, origin, dir } = repositories(t);
      const input = e3.input('book', Book, variant('value', lines('a')));
      const copy = e3.task('copy', [input], East.function([Book], Book, (_$, b) => b));
      const other = e3.task('other', [input], East.function([Book], IntegerType, (_$, b) => b.size()));
      const orders = e3.recordComposite('orders', OrderRow, {
        sources: (source) => ({
          erp: source.loadDiff(StringType, input, ($, rows, emit) => {
            $.for(rows, ($, row) => { $(emit(row.id, { qty: row.qty })); });
          }),
          own: source.mutations(StringType),
        }),
        initial: { own: new Map() },
      });
      const ofOrders = e3.task('of_orders', [orders], East.function([orders.type], Book, ($, rows) => [{ id: 'all', qty: rows.size() }]));
      const ledger = e3.recordComposite('ledger', OrderRow, {
        sources: (source) => ({
          totals: source.loadDiff(StringType, ofOrders, ($, rows, emit) => {
            $.for(rows, ($, row) => { $(emit(row.id, { qty: row.qty })); });
          }),
          own: source.mutations(StringType),
        }),
        initial: { own: new Map() },
      });
      const beside = <T extends typeof Book | typeof orders.type | typeof ledger.type>(type: T) =>
        East.function([type, Book], IntegerType, (_$, _x, b) => b.size());
      const joined = East.function([Book, IntegerType], IntegerType, (_$, x, n) => x.size().add(n));
      await deploy(storage, origin, dir, 'books', e3.package('books', '1.0.0', input, copy, other, orders, ofOrders, ledger,
        e3.task('task_beside', [copy.output, input], beside(Book)),
        e3.task('record_beside', [orders, input], beside(orders.type)),
        e3.task('chained_beside', [ledger, input], beside(ledger.type)),
        e3.task('task_joined', [copy.output, other.output], joined),
        e3.task('record_joined', [ofOrders.output, other.output], joined),
        e3.task('record_alone', [orders], East.function([orders.type], IntegerType, (_$, rows) => rows.size()))));
      assert.equal((await dataflowExecute(storage, origin, 'ws')).success, true);
      return { storage, origin };
    }

    const refusal = (name: string) => (err: unknown): boolean => err instanceof SyncSelectionError
      && err.message.endsWith(`'${name}' would read values made from two values of '.inputs.book': the origin makes the older again first`);

    it('describes each once the origin has run, a record by its head commit alone', async (t) => {
      const { storage, origin } = await origins(t);
      for (const name of ['task_beside', 'record_beside', 'chained_beside', 'task_joined', 'record_joined', 'record_alone']) {
        await syncDescribe(storage, origin, 'ws', tasks(name));
      }
      const held = await storage.datasets.read(origin, 'ws', 'records/orders');
      assert.ok(held?.type === 'value');
      const edge = (await syncDescribe(storage, origin, 'ws', tasks('record_beside'))).datasets.get('records/orders');
      assert.ok(edge?.type === 'value');
      assert.deepEqual([...edge.value.versions], [['.records.orders', held.value.versions.get('.records.orders')]]);
    });

    it('refuses the same mix of one input\'s values through a task and through a record, in the same words', async (t) => {
      const { storage, origin } = await origins(t);
      await workspaceSetDataset(storage, origin, 'ws', book, lines('a', 'b'), Book);
      for (const name of ['task_beside', 'record_beside', 'chained_beside']) {
        await assert.rejects(syncDescribe(storage, origin, 'ws', tasks(name)), refusal(name), name);
      }
      // What reads the older alone mixes nothing
      await syncDescribe(storage, origin, 'ws', tasks('record_alone'));
      await syncDescribe(storage, origin, 'ws', tasks('task_joined'));
      await syncDescribe(storage, origin, 'ws', tasks('record_joined'));

      // `other` made again from the new book, what reads `copy` and `orders` not
      assert.equal((await dataflowExecute(storage, origin, 'ws', { filter: 'other' })).success, true);
      for (const name of ['task_joined', 'record_joined']) {
        await assert.rejects(syncDescribe(storage, origin, 'ws', tasks(name)), refusal(name), name);
      }

      assert.equal((await dataflowExecute(storage, origin, 'ws')).success, true);
      for (const name of ['task_beside', 'record_beside', 'chained_beside', 'task_joined', 'record_joined']) {
        await syncDescribe(storage, origin, 'ws', tasks(name));
      }
    });

    it('refuses a value made from a commit its record has since been loaded past', async (t) => {
      const { storage, origin } = await origins(t);
      await workspaceSetDataset(storage, origin, 'ws', book, lines('a', 'b'), Book);
      // `orders` loaded again and `other` made again from the new book;
      // `of_orders` is still the first load's
      assert.equal((await dataflowExecute(storage, origin, 'ws', { filter: 'record_beside' })).success, true);
      assert.equal((await dataflowExecute(storage, origin, 'ws', { filter: 'other' })).success, true);
      await syncDescribe(storage, origin, 'ws', tasks('record_beside'));
      await assert.rejects(syncDescribe(storage, origin, 'ws', tasks('record_joined')), refusal('record_joined'));
    });

    it('refuses a record one of whose sources was loaded from an older value than another was', async (t) => {
      const { storage, origin, dir } = repositories(t);
      const input = e3.input('book', Book, variant('value', lines('a')));
      const orders = e3.recordComposite('orders', OrderRow, {
        sources: (source) => ({
          erp: source.loadDiff(StringType, input, ($, rows, emit) => {
            $.for(rows, ($, row) => { $(emit(row.id, { qty: row.qty })); });
          }),
          // Takes one line, and fails given more
          first: source.loadDiff(StringType, input, ($, rows, emit) => {
            $.if(rows.size().greater(1n), ($) => { $.error('one line at most'); });
            $.for(rows, ($, row) => { $(emit(row.id, { qty: row.qty })); });
          }),
        }),
      });
      await deploy(storage, origin, dir, 'books', e3.package('books', '1.0.0', input, orders,
        e3.task('record_alone', [orders], East.function([orders.type], IntegerType, (_$, rows) => rows.size()))));
      assert.equal((await dataflowExecute(storage, origin, 'ws')).success, true);
      await syncDescribe(storage, origin, 'ws', tasks('record_alone'));
      await workspaceSetDataset(storage, origin, 'ws', book, lines('a', 'b'), Book);
      assert.equal((await dataflowExecute(storage, origin, 'ws')).success, false, '`first` could not load the new book');
      await assert.rejects(syncDescribe(storage, origin, 'ws', tasks('record_alone')), refusal('record_alone'));
    });
  });

  it('takes an object too large to hold whole as a stream, and runs to the origin\'s result', async (t) => {
    const { storage, origin, replica, dir } = repositories(t);
    const big = e3.input('big', StringType);
    const size = e3.task('size', [big], East.function([StringType], IntegerType, ($, text) => text.length()));
    await deploy(storage, origin, dir, 'big', e3.package('big', '1.0.0', big, size));
    // Random, so that it is stored at about its size: 16 MiB of base64
    await workspaceSetDataset(storage, origin, 'ws', [variant('field', 'inputs'), variant('field', 'big')], randomBytes(12 * 1024 * 1024).toString('base64'), StringType);

    const description = await syncDescribe(storage, origin, 'ws', tasks('size'));
    const objects = originObjects(storage, origin, description);
    const streamed: string[] = [];
    const kinds: string[] = [];
    const watching: OriginObjects = {
      async read(hashes) {
        const answered = await objects.read(hashes);
        for (const [hash, bytes] of answered) {
          kinds.push(`${hash.slice(0, 8)}:${bytes instanceof Uint8Array ? `whole ${bytes.length}` : 'stream'}`);
          if (!(bytes instanceof Uint8Array)) streamed.push(hash);
        }
        return answered;
      },
    };
    await replicaCreate(storage, replica, 'ws', description, watching);
    assert.equal((await dataflowExecute(withReadThrough(storage, replica, watching), replica, 'ws')).success, true);
    const bigHash = (await valueOf(storage, origin, 'inputs/big')).hash;
    t.diagnostic(`the input is ${(await storage.objects.stat(origin, bigHash)).size} bytes; the origin answered ${kinds.join(', ')}`);
    assert.deepEqual(streamed, [bigHash], 'the input, and only it, came as a stream');
    assert.equal((await dataflowExecute(storage, origin, 'ws')).success, true);
    await sameResults(t, storage, origin, replica, ['size']);
  });

  it('works out the origin\'s closure again after a read that could not', async (t) => {
    const { storage, origin, dir } = repositories(t);
    await deploy(storage, origin, dir, 'chain', chainWithOther());
    const description = await syncDescribe(storage, origin, 'ws', tasks('first', 'second'));
    let fail = true;
    const objects = new Proxy(storage.objects, {
      get(target, key) {
        const member: unknown = Reflect.get(target, key, target);
        if (typeof member !== 'function') return member;
        return (...args: unknown[]): unknown => {
          if (fail && (key === 'read' || key === 'readRange')) {
            fail = false;
            return Promise.reject(new Error('the store is throttled'));
          }
          return Reflect.apply(member, target, args);
        };
      },
    });
    const flaky = new Proxy(storage, { get: (target, key) => (key === 'objects' ? objects : Reflect.get(target, key, target) as unknown) });
    const origins = originObjects(flaky, origin, description);
    const root = description.package.tasks.get('first')!;
    await assert.rejects(origins.read([root]));
    assert.equal((await origins.read([root])).size, 1, 'the next read worked it out');
  });

  it('names its package by the origin\'s name, at a version of its own', async (t) => {
    const { storage, origin, replica, dir } = repositories(t);
    await deploy(storage, origin, dir, 'chain', chainWithOther());
    const description = await syncDescribe(storage, origin, 'ws', tasks('first', 'second'));
    const { packageHash } = await replicaCreate(storage, replica, 'ws', description, originObjects(storage, origin, description));
    const state = await readStateOrThrow(storage, replica, 'ws');
    assert.equal(state.packageName, 'chain');
    assert.equal(state.packageVersion, `1.0.0-replica.${packageHash.slice(0, 12)}`);
    assert.equal(state.packageHash, packageHash);
  });

  describe('refuses', () => {
    async function described(t: TestContext): Promise<{ storage: StorageBackend; origin: string; replica: string; description: SyncDescription }> {
      const { storage, origin, replica, dir } = repositories(t);
      await deploy(storage, origin, dir, 'chain', chainWithOther());
      return { storage, origin, replica, description: await syncDescribe(storage, origin, 'ws', tasks('first', 'second')) };
    }

    it('a description a newer release wrote, and takes one an older release wrote', async (t) => {
      const { storage, origin, replica, description } = await described(t);
      const objects = originObjects(storage, origin, description);
      await assert.rejects(replicaCreate(storage, replica, 'ws', { ...description, release: '99.0.0' }, objects), SyncReleaseError);
      await replicaCreate(storage, replica, 'older', { ...description, release: '1.0.0' }, objects);
      assert.ok(await storage.refs.workspaceRead(replica, 'older') !== null);
    });

    it('a description that names no release', async (t) => {
      const { storage, origin, replica, description } = await described(t);
      await assert.rejects(replicaCreate(storage, replica, 'ws', { ...description, release: 'dev' }, originObjects(storage, origin, description)),
        (err: unknown) => err instanceof SyncObjectError && /'dev'/.test(err.message));
    });

    it('a description whose version vector names something that is no hash', async (t) => {
      const { storage, origin, replica, description } = await described(t);
      const [path, ref] = [...description.datasets].find(([, each]) => each.type === 'value')!;
      assert.ok(ref.type === 'value');
      const datasets = new Map(description.datasets).set(path, variant('value', { hash: ref.value.hash, versions: new Map([['.inputs.a', 'zz']]) }));
      await assert.rejects(replicaCreate(storage, replica, 'ws', { ...description, datasets }, originObjects(storage, origin, description)), /SHA-256/);
    });

    it('a workspace that exists', async (t) => {
      const { storage, origin, replica, description } = await described(t);
      await workspaceCreate(storage, replica, 'ws');
      await assert.rejects(replicaCreate(storage, replica, 'ws', description, originObjects(storage, origin, description)), WorkspaceExistsError);
    });

    it('an origin that answers other bytes for an object, keeping nothing under its name', async (t) => {
      const { storage, replica, description } = await described(t);
      const lying: OriginObjects = {
        read: (hashes) => Promise.resolve(new Map(hashes.map((hash) => [hash, new TextEncoder().encode(`not ${hash}`)]))),
      };
      await assert.rejects(replicaCreate(storage, replica, 'ws', description, lying), SyncObjectError);
      const task = description.package.tasks.get('first')!;
      assert.equal(await storage.objects.exists(replica, task), false);
      assert.equal(await storage.refs.workspaceRead(replica, 'ws'), null, 'and makes no workspace');
    });

    it('an origin that leaves a root out, naming it', async (t) => {
      const { storage, origin, replica, description } = await described(t);
      const objects = originObjects(storage, origin, description);
      const left = description.package.tasks.get('second')!;
      const leaving: OriginObjects = { read: async (hashes) => new Map([...await objects.read(hashes)].filter(([hash]) => hash !== left)) };
      await assert.rejects(replicaCreate(storage, replica, 'ws', description, leaving), (err: unknown) => err instanceof SyncObjectError && err.message.includes(left));
      assert.equal(await storage.refs.workspaceRead(replica, 'ws'), null, 'and makes no workspace');
    });

    it('an origin that leaves out an object below a root, naming it', async (t) => {
      const { storage, origin, replica, dir } = repositories(t);
      await deploy(storage, origin, dir, 'chain', chainWithOther());
      // `other` as a manifest a level above its own, which names it: what the
      // structure's read reaches below a root
      const below = (await valueOf(storage, origin, 'inputs/other')).hash;
      const manifest = decodeCollectionManifest(await storage.objects.read(origin, below));
      const above = await storage.objects.write(origin, encodeCollectionManifest({ ...manifest, level: 1n, entries: [{ ...manifest.entries[0]!, hash: below }] }));
      await storage.datasets.write(origin, 'ws', 'inputs/other', variant('value', { hash: above, versions: new Map() }));
      const description = await syncDescribe(storage, origin, 'ws', tasks('use_other'));
      const objects = originObjects(storage, origin, description);

      const leaving: OriginObjects = { read: async (hashes) => new Map([...await objects.read(hashes)].filter(([hash]) => hash !== below)) };
      await assert.rejects(replicaCreate(storage, replica, 'ws', description, leaving), (err: unknown) => err instanceof SyncObjectError && err.message.includes(below));
      assert.equal(await storage.refs.workspaceRead(replica, 'ws'), null, 'and makes no workspace');
      const asked = recording(objects);
      await replicaCreate(storage, replica, 'ws', description, asked);
      assert.ok(asked.asked.includes(below), 'an origin that gives it makes the replica, having read it');
    });

    it('accepts allowlisted $ record slots, a load source\'s every slot among them, and refuses unknown $ slots', async (t) => {
      const { storage, origin, replica, description } = await described(t);
      const [path, ref] = [...description.datasets].find(([, each]) => each.type === 'value')!;
      assert.ok(ref.type === 'value');
      const objects = originObjects(storage, origin, description);

      // Unknown $ slot must be rejected
      const badDatasets = new Map(description.datasets).set(path, variant('value', {
        hash: ref.value.hash,
        versions: new Map([['$unknown_slot', 'anything']]),
      }));
      await assert.rejects(
        replicaCreate(storage, replica, 'ws-bad', { ...description, datasets: badDatasets }, objects),
        /\$unknown_slot|version vector|SHA-256/i,
      );

      // A load source's slot that holds a hash or a load's id holds one
      for (const [slot, refused] of [
        [loadSourceSlot('erp'), /SHA-256/i], [loadCommitSlot('erp'), /SHA-256/i], [loadIdSlot('erp'), /UUIDv7/], ['$load.erp.other', /unknown version-vector slot/],
      ] as const) {
        const badLoad = new Map(description.datasets).set(path, variant('value', { hash: ref.value.hash, versions: new Map([[slot, 'neither']]) }));
        await assert.rejects(replicaCreate(storage, replica, 'ws-bad-load', { ...description, datasets: badLoad }, objects), refused, slot);
      }

      // Allowlisted $schema, $idem, and each slot of a load source are accepted
      const goodDatasets = new Map(description.datasets).set(path, variant('value', {
        hash: ref.value.hash,
        versions: new Map([
          ['$schema', 'm1,m2'],
          ['$idem', `abcd=${'a'.repeat(64)}`],
          [LOAD_PENDING_SLOT, 'erp'],
          [loadSourceSlot('erp'), 'c'.repeat(64)],
          [loadCommitSlot('erp'), 'b'.repeat(64)],
          [loadFeedSlot('erp'), encodeFeedSlot(new Map([['.inputs.book', 'd'.repeat(64)]]))],
          [loadAsOfSlot('erp'), '2026-06-01T00:00:00.000Z'],
          [loadExecutionSlot('erp'), uuidv7()],
          [loadIdSlot('erp'), uuidv7()],
        ]),
      }));
      await replicaCreate(storage, replica, 'ws-good', { ...description, datasets: goodDatasets }, objects);
      assert.ok(await storage.refs.workspaceRead(replica, 'ws-good') !== null);
    });
  });
});
