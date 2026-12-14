/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Tests for record mutation execution: deploy genesis, the compare-and-swap
 * commit loop, history, and failure outcomes. The runner is faked where the
 * loop is the subject — a unit's result is what the test says, and no process
 * starts — and real where a program's behaviour is.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import { statSync, writeFileSync } from 'node:fs';
import assert from 'node:assert';
import { join, dirname } from 'node:path';
import { DateTimeType, East, IntegerType, NullType, PatchType, SortedMap, StringType, compareFor, encodeBeast2For, decodeBeast2For, isTypeValueEqual, printFor, readBeast2Type, sha256Hex, toEastTypeValue, ArrayType, BlobType, DictType, StructType, none, variant, type EastTypeValue, type PatchTypeOf, type ValueTypeOf } from '@elaraai/east';
import e3, { type MutationBuilder } from '@elaraai/e3';
import {
  RecordCommitType, RecordIndexObjectType, RecordStateType, TaskObjectType, decodeCollectionManifest, decodePackageObject, isCollectionManifestType,
} from '@elaraai/e3-types';
import type { DatasetRef, Structure, TreePath } from '@elaraai/e3-types';
import * as root from './index.js';
import * as portable from './portable.js';
import { DatasetSegments, readDatasetWhole } from './dataset-open.js';
import { commitDeployIndexes, recordMutate, recordHistory, recordCompact, recordDescribe, recordIndexNames, recordReindex, recordSystemCommit, readRecordState, resolveRecordIndex } from './records.js';
import { summarizeDelta } from './record-apply.js';
import { repoGc } from './gc.js';
import { snapshotInputVersions } from './dataset-refs.js';
import { WorkspaceLockError, WorkspaceNotDeployedError, WorkspaceNotFoundError, lockStateToHolderInfo } from './errors.js';
import { nameRefusal } from './contract/malformed.js';
import { workspaceGetDataset, workspaceGetDatasetStatus, workspaceSetDataset } from './trees.js';
import { packageExport, packageImport } from './package-files.js';
import { workspaceCreate, workspaceGetPackage } from './workspaces.js';
import { workspaceDeploy, workspaceExport } from './workspace-files.js';
import { createTestRepo, removeTestRepo, createTempDir, removeTempDir, stockRunners, withEnv } from './test-helpers.js';
import { LocalStorage } from './storage/local/index.js';
import { objectPath } from './storage/local/localHelpers.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { MockTaskRunner, type MockTaskResult } from './execution/MockTaskRunner.js';
import { inputsHash } from './executions.js';
import { uuidv7 } from './uuid.js';
import type { MutationOutcome, StorageBackend, TaskExecuteOptions, TaskResult, TaskRunner } from './index.js';

const encodeInt = encodeBeast2For(IntegerType);
const decodeInt = decodeBeast2For(IntegerType);
const counterPath: TreePath = [variant('field', 'records'), variant('field', 'counter')];
// The deployed workspace structure for the `.records.counter` leaf, used to
// drive snapshotInputVersions directly.
const counterStructure: Structure = variant('struct', new Map([
  ['records', variant('struct', new Map([
    ['counter', variant('value', { type: toEastTypeValue(IntegerType), writable: false })],
  ]))],
]));

/** A runner whose units answer as `impl` says, with no process. A mutation's
 *  program runs as a unit: `impl` is given its task, its inputs — the state,
 *  then each argument — and the run's options, its abort signal among them. A
 *  result that names no execution is given a fresh one, as a runner reports
 *  the attempt it ran. */
function runnerReturning(
  impl: (taskHash: string, inputs: string[], options?: TaskExecuteOptions) => Promise<MockTaskResult>,
): TaskRunner {
  return {
    execute: async (_storage: StorageBackend, taskHash: string, inputs: string[], options?: TaskExecuteOptions): Promise<TaskResult> => {
      const result = await impl(taskHash, inputs, options);
      return { ...result, executionId: result.executionId ?? uuidv7() };
    },
  } as unknown as TaskRunner;
}

/** What a store was asked during a call: an object write's start and end,
 *  with the object's hash and kind and the batch it was written in; a read of
 *  an object; and a ref's compare-and-swap, with the object writes then in
 *  flight. */
interface StoreEvent {
  event: 'start' | 'end' | 'read' | 'ref';
  hash: string;
  kind: string;
  /** Whether a unit's run asked it: a run reads what it is handed. */
  unit: boolean;
  /** The call that wrote the object: a `write` of it alone, or a `writeMany`
   *  or a `writeOrdered` of every object of its batch. */
  batch?: number;
  /** Where the object was given in a `writeOrdered` batch, from 0: the store
   *  holds it only once it holds every object given before it. A `write` and
   *  a `writeMany` promise no such order, and give none. */
  place?: number;
  /** The object writes in flight when a ref was written. */
  inFlight?: number;
}

/** One object write, by where its start and its end are in the log. */
interface WriteSpan {
  hash: string;
  kind: string;
  unit: boolean;
  batch: number;
  /** Its place in an ordered batch, when it was written in one. */
  place?: number;
  start: number;
  end: number;
}

/** The kind of object some bytes are, as a log names it. */
function objectKind(bytes: Uint8Array): string {
  let type: EastTypeValue;
  try {
    type = readBeast2Type(bytes);
  } catch {
    return 'object';
  }
  if (isCollectionManifestType(type)) return 'manifest';
  const kinds: Array<[string, EastTypeValue]> = [
    ['commit', toEastTypeValue(RecordCommitType)],
    ['state', toEastTypeValue(RecordStateType)],
    ['args', toEastTypeValue(ArrayType(BlobType))],
    ['task', toEastTypeValue(TaskObjectType)],
  ];
  return kinds.find(([, of]) => isTypeValueEqual(type, of))?.[0] ?? 'object';
}

/**
 * A store that logs what it is asked, and wraps a runner so that what a
 * unit's run asks is marked the unit's.
 *
 * @param inner - The store asked
 */
function watchedStore(inner: StorageBackend): {
  storage: StorageBackend;
  log: StoreEvent[];
  watch: (runner: TaskRunner) => TaskRunner;
} {
  const log: StoreEvent[] = [];
  let units = 0;
  let inFlight = 0;
  let batches = 0;
  const objects = new Proxy(inner.objects, {
    get(target, property, receiver) {
      if (property === 'write') {
        return async (repo: string, bytes: Uint8Array): Promise<string> => {
          const write = { hash: sha256Hex(bytes), kind: objectKind(bytes), unit: units > 0, batch: ++batches };
          log.push({ event: 'start', ...write });
          inFlight++;
          try {
            return await target.write(repo, bytes);
          } finally {
            inFlight--;
            log.push({ event: 'end', ...write });
          }
        };
      }
      if (property === 'writeMany' || property === 'writeOrdered') {
        return async (repo: string, objects: readonly Uint8Array[]): Promise<string[]> => {
          const batch = ++batches;
          // An ordered batch's objects are logged with their places in it
          const writes = objects.map((bytes, place) => ({
            hash: sha256Hex(bytes), kind: objectKind(bytes), unit: units > 0, batch, ...(property === 'writeOrdered' && { place }),
          }));
          for (const write of writes) log.push({ event: 'start', ...write });
          inFlight += writes.length;
          try {
            return await target[property](repo, objects);
          } finally {
            inFlight -= writes.length;
            for (const write of writes) log.push({ event: 'end', ...write });
          }
        };
      }
      if (property === 'read' || property === 'readRange' || property === 'stat') {
        const method = Reflect.get(target, property, receiver) as (repo: string, hash: string, ...rest: unknown[]) => unknown;
        return (repo: string, hash: string, ...rest: unknown[]): unknown => {
          log.push({ event: 'read', hash, kind: property, unit: units > 0 });
          return method.call(target, repo, hash, ...rest);
        };
      }
      const value = Reflect.get(target, property, receiver) as unknown;
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
  const datasets = new Proxy(inner.datasets, {
    get(target, property, receiver) {
      if (property === 'writeIf') {
        return (repo: string, ws: string, path: string, ref: DatasetRef, revision: string | null) => {
          log.push({ event: 'ref', hash: ref.type === 'value' ? ref.value.hash : '', kind: path, unit: false, inFlight });
          return target.writeIf(repo, ws, path, ref, revision);
        };
      }
      if (property === 'write') {
        return (repo: string, ws: string, path: string, ref: DatasetRef) => {
          log.push({ event: 'ref', hash: ref.type === 'value' ? ref.value.hash : '', kind: path, unit: false, inFlight });
          return target.write(repo, ws, path, ref);
        };
      }
      const value = Reflect.get(target, property, receiver) as unknown;
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
  // A Proxy, not a spread: a store is a class instance, and its methods live
  // on the prototype, where a spread does not reach them.
  const storage = new Proxy(inner, {
    get(target, property, receiver) {
      if (property === 'objects') return objects;
      if (property === 'datasets') return datasets;
      const value = Reflect.get(target, property, receiver) as unknown;
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
  const watch = (runner: TaskRunner): TaskRunner => ({
    execute: async (...args: Parameters<TaskRunner['execute']>): Promise<TaskResult> => {
      units++;
      try {
        return await runner.execute(...args);
      } finally {
        units--;
      }
    },
  }) as unknown as TaskRunner;
  return { storage, log, watch };
}

/** The object writes a log records, each by where it began and ended. */
function writesOf(log: readonly StoreEvent[]): WriteSpan[] {
  const writes: WriteSpan[] = [];
  const open: WriteSpan[] = [];
  for (const [at, event] of log.entries()) {
    if (event.event === 'start') {
      const write = {
        hash: event.hash, kind: event.kind, unit: event.unit, batch: event.batch!, ...(event.place !== undefined && { place: event.place }), start: at, end: -1,
      };
      writes.push(write);
      open.push(write);
    } else if (event.event === 'end') {
      const write = open.find((candidate) => candidate.hash === event.hash)!;
      open.splice(open.indexOf(write), 1);
      write.end = at;
    }
  }
  return writes;
}

/** Whether objects were written in one batch: one call to the store. */
function oneBatch(...writes: readonly WriteSpan[]): boolean {
  return writes.every((write) => write.batch === writes[0]!.batch);
}

/** Whether objects were written in one ordered batch (`writeOrdered`), each
 *  given after the one before it here: the store holds none of them without
 *  those before it. */
function oneOrderedBatch(...writes: readonly WriteSpan[]): boolean {
  return oneBatch(...writes)
    && writes.every((write, i) => write.place !== undefined && (i === 0 || writes[i - 1]!.place! < write.place));
}

/** The calls that wrote objects other than a unit's own: how often the
 *  operation itself waited on the store to write. */
function ownBatches(writes: readonly WriteSpan[]): number {
  return new Set(writes.filter((write) => !write.unit).map((write) => write.batch)).size;
}

/** The objects of an ordered batch, in the order given. */
function orderedBatchOf(writes: readonly WriteSpan[], batch: number): WriteSpan[] {
  return writes.filter((write) => write.batch === batch && write.place !== undefined).sort((a, b) => a.place! - b.place!);
}

/**
 * Asserts a record operation stored every object before its ref named any, a
 * manifest after the segments it names — its write begun once theirs had
 * ended, or given after them in one ordered batch — and read back nothing it
 * wrote, its unit's run aside, which reads what it is handed.
 *
 * @returns The writes, for a test's own assertions
 */
async function assertSafelyStored(storage: StorageBackend, repo: string, log: readonly StoreEvent[]): Promise<WriteSpan[]> {
  const writes = writesOf(log);
  const ref = log.findIndex((event) => event.event === 'ref');
  assert.ok(ref >= 0, 'the ref was written');
  assert.strictEqual(log[ref]!.inFlight, 0, 'no object write was in flight when the ref was written');
  for (const write of writes) {
    assert.ok(write.end >= 0 && write.end < ref, `the ${write.kind} ${write.hash.slice(0, 8)} was stored before the ref named it`);
  }
  for (const manifest of writes.filter((write) => write.kind === 'manifest')) {
    for (const entry of decodeCollectionManifest(await storage.objects.read(repo, manifest.hash)).entries) {
      const segment = writes.find((write) => write.hash === entry.hash);
      if (segment !== undefined) {
        assert.ok(segment.end < manifest.start || oneOrderedBatch(segment, manifest),
          `segment ${entry.hash.slice(0, 8)} was stored before the manifest naming it`);
      }
    }
  }
  for (const [at, event] of log.entries()) {
    if (event.event !== 'read' || event.unit) continue;
    const wrote = writes.find((write) => write.hash === event.hash && !write.unit && write.start < at);
    assert.strictEqual(wrote, undefined, `the ${wrote?.kind} ${event.hash.slice(0, 8)} it wrote was read back (${event.kind})`);
  }
  return writes;
}

/** The one write of a kind a log records. */
function writeOf(writes: readonly WriteSpan[], kind: string): WriteSpan {
  const found = writes.filter((write) => write.kind === kind && !write.unit);
  assert.strictEqual(found.length, 1, `one ${kind} written, not ${found.length}`);
  return found[0]!;
}

describe('records', () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;
  const ws = 'main';

  /** A unit's success: the new state `value`, stored as its output. */
  const succeeded = async (value: Uint8Array): Promise<MockTaskResult> =>
    ({ state: 'success', cached: false, outputHash: await storage.objects.write(repo, value) });
  /** A runner whose every unit succeeds with the new state `value`. */
  const successRunner = (value: Uint8Array): TaskRunner => runnerReturning(() => succeeded(value));

  beforeEach(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage();

    // counter record + increment(state, by) => state + by
    const counter = e3.record('counter', IntegerType, {
      initial: 0n,
      mutations: (mutation) => ({
        increment: mutation.reduce(East.function([IntegerType, IntegerType], IntegerType, ($, state, by) => state.add(by))),
      }),
    });
    const pkg = e3.package('counters', '1.0.0', counter);
    const zip = join(tempDir, 'counters.zip');
    await e3.export(pkg, zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, ws);
    await workspaceDeploy(storage, repo, ws, 'counters', '1.0.0');
  });

  afterEach(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  it('deploy mints a $init genesis commit and the initial state', async () => {
    const history = await recordHistory(storage, repo, ws, 'counter');
    assert.strictEqual(history.length, 1);
    assert.strictEqual(history[0]!.commit.mutation, '$init');
    assert.strictEqual(history[0]!.commit.parent.type, 'none');
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 0n);
  });

  it('commits a mutation: new state, commit chain, readable result', async () => {
    const runner = runnerReturning(async () => succeeded(encodeInt(5n)));

    const outcome = await recordMutate(storage, runner, repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'committed');

    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 5n);
    const history = await recordHistory(storage, repo, ws, 'counter');
    assert.strictEqual(history.length, 2);
    assert.strictEqual(history[0]!.commit.mutation, 'increment');
    assert.strictEqual(history[0]!.commit.actor, 'cli:test');
    assert.strictEqual(history[0]!.commit.parent.type, 'some'); // chained onto $init
  });

  it('the version self-entry equals the commit hash and the commit is timestamped (§6.3)', async () => {
    const outcome = await recordMutate(storage, successRunner(encodeInt(5n)), repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'committed');
    const commitHash = (outcome as { commitHash: string }).commitHash;

    // §6.3: the record ref's version self-entry carries the COMMIT hash (not the
    // state hash), so change detection is commit-granular — asserted equal here,
    // where other tests only observe that it changes.
    const versions = await snapshotInputVersions(storage, repo, ws, counterStructure, new Set());
    assert.strictEqual(versions.get('.records.counter'), commitHash, 'self-entry == commit hash');

    // The head commit is timestamped — the audit trail's `at`.
    const head = (await recordHistory(storage, repo, ws, 'counter'))[0]!.commit;
    assert.ok(!Number.isNaN(head.at.getTime()), 'commit.at is a valid timestamp');
  });

  it('a failed program commits nothing and leaves history intact', async () => {
    const runner = runnerReturning(async () => ({ state: 'failed', cached: false, exitCode: 1, error: 'reducer threw' }));

    const objectsBefore = (await storage.objects.list(repo)).length;
    const outcome = await recordMutate(storage, runner, repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'cli:test' });
    assert.deepStrictEqual(outcome, { kind: 'failed', exitCode: 1, stderr: 'reducer threw' });

    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 0n);
    assert.strictEqual((await recordHistory(storage, repo, ws, 'counter')).length, 1);
    // The run's task object and its argument are written before it runs, and
    // nothing names them; no state, args tuple or commit is written after it
    // fails.
    assert.strictEqual((await storage.objects.list(repo)).length, objectsBefore + 2, 'only the run\'s task object and its argument');
  });

  it('a whole-state write stores its run\'s task object and argument in one batch, then its tuple and commit in one ordered batch, and waits on the store for nothing else (#1088, #1573, #1981)', async () => {
    const watched = watchedStore(storage);
    const by = encodeInt(5n);
    const outcome = await recordMutate(watched.storage, watched.watch(successRunner(encodeInt(5n))), repo, ws, 'counter', 'increment', [by],
      { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'committed');

    const writes = await assertSafelyStored(storage, repo, watched.log);
    const task = writeOf(writes, 'task');
    const argument = writes.find((write) => write.hash === sha256Hex(by) && !write.unit);
    assert.ok(argument !== undefined && oneBatch(task, argument), 'the run\'s task object and its argument are stored in one batch');
    // The program's run reads them from the store, so they are stored as they
    // are made; what the write makes after it is held, and stored in order.
    assert.strictEqual(task.place, undefined, 'which is stored at once, and promises no order');
    const commit = writeOf(writes, 'commit');
    assert.ok(oneOrderedBatch(writeOf(writes, 'args'), commit), 'the arguments\' tuple, then the commit that names it, are stored in one ordered batch');
    assert.strictEqual(orderedBatchOf(writes, commit.batch).length, 2, 'of those two alone: its state is the run\'s own output');
    assert.strictEqual(ownBatches(writes), 2, 'and the write stores nothing else');
  });

  it('refuses a store that names an object otherwise than by its content\'s hash, and writes no ref naming it (#1088)', async () => {
    // A commit is encoded from the hashes of the objects it names before they
    // are stored, so a store naming them otherwise would leave it naming
    // nothing. What a write makes is stored in one ordered batch, which is
    // where the store names the arguments' tuple.
    const objects = storage.objects;
    const writeOrdered = objects.writeOrdered.bind(objects);
    objects.writeOrdered = async (r: string, batch: readonly Uint8Array[]) => {
      const hashes = await writeOrdered(r, batch);
      return hashes.map((hash, i) => (objectKind(batch[i]!) === 'args' ? 'f'.repeat(64) : hash));
    };
    try {
      await assert.rejects(
        recordMutate(storage, successRunner(encodeInt(5n)), repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'cli:test' }),
        { message: `the store named an object ${'f'.repeat(64)}, whose content's hash is ${sha256Hex(encodeBeast2For(ArrayType(BlobType))([encodeInt(5n)]))}` });
    } finally {
      objects.writeOrdered = writeOrdered;
    }
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 0n, 'the record holds what it held');
    assert.strictEqual((await recordHistory(storage, repo, ws, 'counter')).length, 1, 'and no commit');
  });

  it('rejects unknown records, unknown mutations, and wrong arity', async () => {
    const runner = runnerReturning(async () => succeeded(encodeInt(1n)));

    const unknownRecord = await recordMutate(storage, runner, repo, ws, 'nope', 'increment', [encodeInt(1n)], { actor: 'x' });
    assert.strictEqual(unknownRecord.kind, 'invalid');

    const unknownMutation = await recordMutate(storage, runner, repo, ws, 'counter', 'nope', [encodeInt(1n)], { actor: 'x' });
    assert.strictEqual(unknownMutation.kind, 'invalid');

    const wrongArity = await recordMutate(storage, runner, repo, ws, 'counter', 'increment', [], { actor: 'x' });
    assert.strictEqual(wrongArity.kind, 'invalid');

    // None of the rejects touched state or history.
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 0n);
    assert.strictEqual((await recordHistory(storage, repo, ws, 'counter')).length, 1);
  });

  it('keeps the whole commit chain reachable through gc', async () => {
    const runner = runnerReturning(async () => succeeded(encodeInt(5n)));
    await recordMutate(storage, runner, repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'cli:test' });

    // gc would collect every commit if the head-commit hash in the ref's
    // version vector and the chain it roots were not walked. The first sweep
    // takes the run's task object and argument, which nothing names, so the
    // second must take nothing.
    await repoGc(storage, repo, { minAge: 0 });
    const result = await repoGc(storage, repo, { minAge: 0 });
    assert.strictEqual(result.deletedObjects, 0, 'no reachable object collected');

    const history = await recordHistory(storage, repo, ws, 'counter');
    assert.strictEqual(history.length, 2, 'increment + $init survive');
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 5n);
  });

  it('retries when a concurrent writer wins the compare-and-swap', async () => {
    const genesis = await storage.datasets.read(repo, ws, 'records/counter');
    assert.ok(genesis && genesis.type === 'value');
    const stateHash = genesis.value.hash;

    let calls = 0;
    const runner = runnerReturning(async () => {
      calls++;
      if (calls === 1) {
        // Interfere mid-flight: same valid state, different version entry — the
        // changed bytes bump the ref revision so the first writeIf conflicts.
        await storage.datasets.write(repo, ws, 'records/counter', variant('value', {
          hash: stateHash,
          versions: new Map([['.records.counter', 'deadbeef'.padEnd(64, '0')]]),
        }));
      }
      return succeeded(encodeInt(7n));
    });

    const watched = watchedStore(storage);
    const outcome = await recordMutate(watched.storage, runner, repo, ws, 'counter', 'increment', [encodeInt(7n)], { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'committed');
    assert.strictEqual(calls, 2, 'reducer re-ran against fresher state after the conflict');
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 7n);

    // Each attempt stored what it made in one ordered batch before it wrote
    // the ref — the attempt that lost the swing too, whose objects nothing
    // names — and the run's task object and argument, the same for both, were
    // stored once (#1981).
    const writes = writesOf(watched.log);
    const refs = watched.log.flatMap((event, at) => (event.event === 'ref' ? [at] : []));
    assert.strictEqual(refs.length, 2, 'the ref was written twice: a swing lost, then one won');
    const commits = writes.filter((write) => write.kind === 'commit');
    assert.strictEqual(commits.length, 2, 'a commit an attempt');
    for (const [i, commit] of commits.entries()) {
      assert.ok(commit.place !== undefined && commit.end < refs[i]! && (i === 0 || commit.start > refs[i - 1]!),
        `attempt ${i + 1} stored its commit in an ordered batch of its own before it wrote the ref`);
    }
    assert.strictEqual(ownBatches(writes), 3, 'the program once, then one ordered batch an attempt');
  });

  it('change detection is commit-granular: an identical-state mutation still changes the version', async () => {
    const before = (await snapshotInputVersions(storage, repo, ws, counterStructure, new Set())).get('.records.counter');
    // A mutation that reproduces the identical state (state hash unchanged).
    const outcome = await recordMutate(storage, successRunner(encodeInt(0n)), repo, ws, 'counter', 'increment', [encodeInt(0n)], { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'committed');
    const after = (await snapshotInputVersions(storage, repo, ws, counterStructure, new Set())).get('.records.counter');
    // The snapshot keys on the commit hash, so it changes even though the state did not — no ABA.
    assert.notStrictEqual(after, before);
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 0n);
  });

  it('N concurrent increments all commit and converge with no lost updates', async () => {
    // The reducer reads the current state (input 0) and adds `by` (input 1).
    const adder = runnerReturning(async (_taskHash, inputs) => succeeded(encodeInt(
      decodeInt(await storage.objects.read(repo, inputs[0]!)) + decodeInt(await storage.objects.read(repo, inputs[1]!)))));

    const K = 8;
    const results = await Promise.all(
      Array.from({ length: K }, () => recordMutate(storage, adder, repo, ws, 'counter', 'increment', [encodeInt(1n)], { actor: 'cli:test' })),
    );
    // Assert on the outcome kinds (not just a boolean) so a future failure is
    // self-diagnosing: a residual `conflict` (CAS budget exhausted under
    // contention) reads differently from `failed`/`invalid`, and both read
    // differently from a converged-but-wrong value (a real lost update, caught by
    // the value assertion below). The in-process keyed mutex serializes these
    // same-process writers, so each should commit without a forced retry.
    const kinds = results.map((r) => r.kind);
    assert.ok(results.every((r) => r.kind === 'committed'), `every mutation committed; got ${JSON.stringify(kinds)}`);
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), BigInt(K), 'converged to K with no lost updates');
    // genesis + K commits, a single linear chain (no forks / lost updates).
    assert.strictEqual((await recordHistory(storage, repo, ws, 'counter')).length, K + 1);
  });

  // ---- OPS-3: idempotency key (issue #69) ----

  it('idempotent retry: same key returns the prior commit and does NOT re-run the reducer', async () => {
    let calls = 0;
    const runner = runnerReturning(async () => {
      calls++;
      return succeeded(encodeInt(5n));
    });

    const first = await recordMutate(storage, runner, repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'cli:test', idempotencyKey: 'k1' });
    const second = await recordMutate(storage, runner, repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'cli:test', idempotencyKey: 'k1' });

    assert.strictEqual(first.kind, 'committed');
    assert.strictEqual(second.kind, 'committed');
    if (first.kind === 'committed' && second.kind === 'committed') {
      assert.strictEqual(second.commitHash, first.commitHash, 'the retry returns the original commit');
    }
    assert.strictEqual(calls, 1, 'the reducer ran exactly once');
    assert.strictEqual((await recordHistory(storage, repo, ws, 'counter')).length, 2, 'genesis + one commit, no duplicate');
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 5n);
  });

  it('distinct idempotency keys each commit', async () => {
    await recordMutate(storage, successRunner(encodeInt(5n)), repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'cli:test', idempotencyKey: 'k1' });
    await recordMutate(storage, successRunner(encodeInt(8n)), repo, ws, 'counter', 'increment', [encodeInt(3n)], { actor: 'cli:test', idempotencyKey: 'k2' });
    assert.strictEqual((await recordHistory(storage, repo, ws, 'counter')).length, 3, 'genesis + two distinct commits');
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 8n);
  });

  /** A runner for a retry that must be answered: it fails the test if a unit runs. */
  const noRunner = runnerReturning(async () => { throw new Error('the retry ran the mutation again'); });

  /** One keyed `increment`, by 1, committed. */
  const keyed = async (key: string): Promise<MutationOutcome> => {
    const before = await workspaceGetDataset(storage, repo, ws, counterPath) as bigint;
    const outcome = await recordMutate(storage, successRunner(encodeInt(before + 1n)), repo, ws, 'counter', 'increment',
      [encodeInt(1n)], { actor: 'cli:test', idempotencyKey: key });
    assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));
    return outcome;
  };

  /** The record's ref. */
  const counterRef = async (): Promise<{ hash: string; versions: Map<string, string> }> => {
    const ref = await storage.datasets.read(repo, ws, 'records/counter');
    assert.ok(ref && ref.type === 'value');
    return ref.value;
  };

  it('a keyed request repeated after other writes is answered with its own commit and the state the record holds now, and runs nothing', async () => {
    // A client whose answer was lost asks again under the same key, after
    // other writes have landed: a keyed one, and one with no key.
    const first = await keyed('k1');
    const second = await keyed('k2');
    const plain = await recordMutate(storage, successRunner(encodeInt(3n)), repo, ws, 'counter', 'increment', [encodeInt(1n)], { actor: 'cli:test' });
    assert.strictEqual(plain.kind, 'committed');
    const commits = (await recordHistory(storage, repo, ws, 'counter')).length;
    // The state to read the record at: the one it holds, which the first
    // write's own no longer is
    const now = (await counterRef()).hash;
    assert.strictEqual(now, (plain as { stateHash: string }).stateHash);
    assert.notStrictEqual(now, (first as { stateHash: string }).stateHash);

    const retry = await recordMutate(storage, noRunner, repo, ws, 'counter', 'increment', [encodeInt(1n)], { actor: 'cli:test', idempotencyKey: 'k1' });
    assert.deepStrictEqual(retry, { kind: 'committed', commitHash: (first as { commitHash: string }).commitHash, stateHash: now },
      'the retry is answered with the first attempt\'s commit, and the state the record holds now');
    assert.deepStrictEqual(await recordMutate(storage, noRunner, repo, ws, 'counter', 'increment', [encodeInt(1n)], { actor: 'cli:test', idempotencyKey: 'k2' }),
      { kind: 'committed', commitHash: (second as { commitHash: string }).commitHash, stateHash: now },
      'and so is the keyed write a write with no key followed');
    assert.strictEqual((await recordHistory(storage, repo, ws, 'counter')).length, commits, 'nothing was committed');
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 3n, 'nothing was applied twice');
  });

  it('a record remembers its last sixteen keyed requests, and no more', async () => {
    const outcomes: MutationOutcome[] = [];
    for (let i = 1; i <= 17; i++) outcomes.push(await keyed(`k${i}`));

    // The sixteen newest are each answered with their own commit, the oldest
    // of them too
    const now = (await counterRef()).hash;
    for (const i of [17, 16, 9, 2]) {
      assert.deepStrictEqual(
        await recordMutate(storage, noRunner, repo, ws, 'counter', 'increment', [encodeInt(1n)], { actor: 'cli:test', idempotencyKey: `k${i}` }),
        { kind: 'committed', commitHash: (outcomes[i - 1] as { commitHash: string }).commitHash, stateHash: now }, `k${i} is answered with its commit`);
    }
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 17n);

    // The seventeenth is forgotten: asked again, it is a new request
    const again = await recordMutate(storage, successRunner(encodeInt(18n)), repo, ws, 'counter', 'increment', [encodeInt(1n)], { actor: 'cli:test', idempotencyKey: 'k1' });
    assert.strictEqual(again.kind, 'committed');
    assert.notStrictEqual((again as { commitHash: string }).commitHash, (outcomes[0] as { commitHash: string }).commitHash,
      'a request the record has forgotten is applied');
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 18n);
  });

  it('what a record remembers of its keyed requests is bounded, whatever the keys\' length', async () => {
    const long = (i: number): string => `${i}:${'x'.repeat(4096)}`;
    for (let i = 1; i <= 20; i++) await keyed(long(i));
    const { versions } = await counterRef();
    // The last key as it was given, as before; of those before it a digest
    // each, with the commit that answers it
    assert.strictEqual(versions.get('$idem'), long(20));
    const remembered = versions.get('$idem.log');
    assert.ok(remembered !== undefined, 'the requests before the last are remembered');
    assert.ok(remembered.length <= 65 + 15 * 130, `fifteen digests and commits, not ${remembered.length} characters`);
    assert.deepStrictEqual(
      await recordMutate(storage, noRunner, repo, ws, 'counter', 'increment', [encodeInt(1n)], { actor: 'cli:test', idempotencyKey: long(5) }),
      { kind: 'committed', commitHash: (await recordHistory(storage, repo, ws, 'counter'))[15]!.hash, stateHash: (await counterRef()).hash },
      'a long key is answered as a short one is');
  });

  it('names each remembered request by its key\'s digest and the commit that answers it, under the head it was written at', async () => {
    const first = await keyed('k1');
    const second = await keyed('k2');
    const { versions } = await counterRef();
    assert.strictEqual(versions.get('$idem'), 'k2');
    assert.strictEqual(versions.get('$idem.commit'), (second as { commitHash: string }).commitHash);
    assert.strictEqual(versions.get('$idem.log'),
      `${(second as { commitHash: string }).commitHash};${sha256Hex(new TextEncoder().encode('k1'))}=${(first as { commitHash: string }).commitHash}`);
  });

  it('a compaction answers every request the record remembers, whose commits it cuts from the chain', async () => {
    await keyed('k1');
    await keyed('k2');
    const compacted = await recordCompact(storage, repo, ws, 'counter', { actor: 'cli:test' });
    assert.strictEqual(compacted.kind, 'committed');
    // The chain the keyed commits were in is swept
    assert.ok((await repoGc(storage, repo, { minAge: 0 })).deletedObjects > 0);
    for (const key of ['k1', 'k2']) {
      assert.deepStrictEqual(
        await recordMutate(storage, noRunner, repo, ws, 'counter', 'increment', [encodeInt(1n)], { actor: 'cli:test', idempotencyKey: key }),
        compacted, `the compaction, whose state holds ${key}'s write, answers it`);
    }
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 2n);
  });

  it('forgets what a release that keeps no such memory carried over a commit of its own', async () => {
    // A release from before a record remembered more than its last request
    // carries every reserved slot it does not know, as it stands. Where its
    // own commit cut the remembered commits from the chain — a compaction —
    // or dropped the writes they made — a reset — what it carried names
    // commits that answer nothing: it is told by the head it was written at.
    await keyed('k1');
    await keyed('k2');
    const before = await counterRef();
    const elsewhere = await storage.objects.write(repo, encodeBeast2For(RecordCommitType)({
      parent: none, state: before.hash, mutation: '$compact', args: none, actor: 'an earlier release', at: new Date(), delta: none,
    }));
    const versions = new Map(before.versions);
    versions.set('.records.counter', elsewhere);
    versions.set('$idem.commit', elsewhere);
    await storage.datasets.write(repo, ws, 'records/counter', variant('value', { hash: before.hash, versions }));

    // The last key is answered as that release answers it; the one before is
    // a new request
    assert.deepStrictEqual(
      await recordMutate(storage, noRunner, repo, ws, 'counter', 'increment', [encodeInt(1n)], { actor: 'cli:test', idempotencyKey: 'k2' }),
      { kind: 'committed', commitHash: elsewhere, stateHash: before.hash });
    const again = await recordMutate(storage, successRunner(encodeInt(3n)), repo, ws, 'counter', 'increment', [encodeInt(1n)], { actor: 'cli:test', idempotencyKey: 'k1' });
    assert.strictEqual(again.kind, 'committed');
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 3n, 'applied: the record no longer remembers it');
    // And the commit that follows keeps none of what was carried
    assert.strictEqual((await counterRef()).versions.get('$idem.log'),
      `${(again as { commitHash: string }).commitHash};${sha256Hex(new TextEncoder().encode('k2'))}=${elsewhere}`);
  });

  // ---- OPS-1: wall-clock budget (issue #69) ----

  it('a spent budget returns conflict before running the reducer', async () => {
    let calls = 0;
    const runner = runnerReturning(async () => { calls++; return succeeded(encodeInt(5n)); });
    // budgetMs:0 -> the deadline is already past at the top of the first iteration.
    const outcome = await recordMutate(storage, runner, repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'cli:test', budgetMs: 0 });
    assert.strictEqual(outcome.kind, 'conflict');
    if (outcome.kind === 'conflict') assert.strictEqual(outcome.attempts, 0);
    assert.strictEqual(calls, 0, 'the reducer is not started past the deadline');
  });

  it('the budget bounds a contended retry loop to a typed conflict, not a hang', async (t) => {
    const genesis = await storage.datasets.read(repo, ws, 'records/counter');
    assert.ok(genesis && genesis.type === 'value');
    const stateHash = genesis.value.hash;

    // The clock moves only as the test moves it: each run of the reducer takes
    // a tenth of a second of it, so two spend the 200ms budget however slow
    // the machine, where the 30s default would take three hundred.
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    let calls = 0;
    const runner = runnerReturning(async () => {
      calls++;
      t.mock.timers.tick(100);
      // Always interfere so every writeIf conflicts (would retry to maxRetryMs=30s
      // without a budget); the budget must cut it far sooner.
      await storage.datasets.write(repo, ws, 'records/counter', variant('value', {
        hash: stateHash, versions: new Map([['.records.counter', calls.toString(16).padEnd(64, '0')]]),
      }));
      return succeeded(encodeInt(7n));
    });

    const outcome = await recordMutate(storage, runner, repo, ws, 'counter', 'increment', [encodeInt(7n)], { actor: 'cli:test', budgetMs: 200 });
    assert.deepStrictEqual(outcome, { kind: 'conflict', attempts: 2 }, 'the budget bounded the retry loop');
    assert.strictEqual(calls, 2, 'the reducer ran until the budget was spent, and no more');
  });

  it('stops a run at what remains of the budget, not at its own longer timeout', async () => {
    // The run's own timeout (50s) far exceeds the budget, so it must be
    // stopped at what remains of the budget — otherwise a single run could
    // overrun a caller's gateway. The runner holds the unit until it is
    // aborted, as a running program is.
    const runner = runnerReturning((_taskHash, _inputs, options) => new Promise((resolve) => {
      options!.signal!.addEventListener('abort', () => resolve({ state: 'error', cached: false, cancelled: true }), { once: true });
    }));
    const outcome = await recordMutate(storage, runner, repo, ws, 'counter', 'increment', [encodeInt(5n)], {
      actor: 'cli:test', budgetMs: 200,
      limits: { timeoutMs: 50_000, maxLogBytes: 64 * 1024 },
    });
    // The limit it reports is the one its timer ran to: the budget's rest, not
    // the run's 50s
    assert.strictEqual(outcome.kind, 'timed_out', JSON.stringify(outcome));
    if (outcome.kind === 'timed_out') assert.ok(outcome.ms >= 1 && outcome.ms <= 200, `the run's limit was the budget's rest, ${outcome.ms}ms`);
  });

  // ---- OPS-2: abort signal (issue #69) ----

  it('a pre-aborted signal returns failed/aborted without running the reducer', async () => {
    let calls = 0;
    const runner = runnerReturning(async () => { calls++; return succeeded(encodeInt(5n)); });
    const ac = new AbortController();
    ac.abort();
    const outcome = await recordMutate(storage, runner, repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'cli:test', signal: ac.signal });
    assert.strictEqual(outcome.kind, 'failed');
    if (outcome.kind === 'failed') assert.strictEqual(outcome.stderr, 'aborted');
    assert.strictEqual(calls, 0, 'the reducer is not started when already aborted');
  });

  it('forwards the abort signal to the runner', async () => {
    // The caller aborts while the unit runs: the unit's signal fires, and the
    // mutation reports the abort rather than a timeout.
    const ac = new AbortController();
    const runner = runnerReturning((_taskHash, _inputs, options) => new Promise((resolve) => {
      options!.signal!.addEventListener('abort', () => resolve({ state: 'error', cached: false, cancelled: true }), { once: true });
      ac.abort();
    }));
    const outcome = await recordMutate(storage, runner, repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'cli:test', signal: ac.signal });
    assert.deepStrictEqual(outcome, { kind: 'failed', exitCode: -1, stderr: 'aborted' });
  });

  it('recordCompact resets history to a $compact root and gc reclaims the prior chain', async () => {
    await recordMutate(storage, successRunner(encodeInt(5n)), repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'cli:test' });
    assert.strictEqual((await recordHistory(storage, repo, ws, 'counter')).length, 2);

    const outcome = await recordCompact(storage, repo, ws, 'counter', { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'committed');
    const hist = await recordHistory(storage, repo, ws, 'counter');
    assert.strictEqual(hist.length, 1);
    assert.strictEqual(hist[0]!.commit.mutation, '$compact');
    assert.strictEqual(hist[0]!.commit.parent.type, 'none');
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 5n); // state preserved

    const gc = await repoGc(storage, repo, { minAge: 0 });
    assert.ok(gc.deletedObjects > 0, 'the pre-compact commit chain is collected');
    assert.strictEqual((await recordHistory(storage, repo, ws, 'counter')).length, 1); // head survives
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 5n);
  });

  it('recordCompact on an unknown record is invalid', async () => {
    assert.strictEqual((await recordCompact(storage, repo, ws, 'nope', { actor: 'x' })).kind, 'invalid');
  });

  it('a budget stops a contended compaction\'s retries, as their own window does', async (t) => {
    const genesis = await storage.datasets.read(repo, ws, 'records/counter');
    assert.ok(genesis && genesis.type === 'value');
    const stateHash = genesis.value.hash;

    // The clock moves only as the test moves it: each attempt takes a tenth of
    // a second of it, so two spend the 200ms budget however slow the machine,
    // where the 30s retry window would take three hundred. Every attempt loses
    // its swap to a writer that commits between its read and its write.
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const datasets = storage.datasets;
    const readVersioned = datasets.readVersioned.bind(datasets);
    let attempts = 0;
    datasets.readVersioned = async (r: string, w: string, path: string) => {
      const read = await readVersioned(r, w, path);
      attempts++;
      t.mock.timers.tick(100);
      await datasets.write(r, w, path, variant('value', {
        hash: stateHash, versions: new Map([['.records.counter', attempts.toString(16).padEnd(64, '0')]]),
      }));
      return read;
    };
    let outcome: MutationOutcome;
    try {
      outcome = await recordCompact(storage, repo, ws, 'counter', { actor: 'cli:test', budgetMs: 200 });
    } finally {
      datasets.readVersioned = readVersioned;
    }
    assert.deepStrictEqual(outcome, { kind: 'conflict', attempts: 2 }, 'the budget stopped the retries');
    assert.strictEqual(attempts, 2, 'no attempt was made once the budget was spent');

    // The budget bounds the retries, and not the first attempt: spent before
    // it starts, an uncontended compaction still commits.
    assert.strictEqual((await recordCompact(storage, repo, ws, 'counter', { actor: 'cli:test', budgetMs: 0 })).kind, 'committed');
  });

  it('records the args tuple on a commit and none on $init', async () => {
    const decodeArgs = decodeBeast2For(ArrayType(BlobType));
    await recordMutate(storage, successRunner(encodeInt(5n)), repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'cli:test' });
    const hist = await recordHistory(storage, repo, ws, 'counter');

    const incArgs = hist[0]!.commit.args;
    if (incArgs.type !== 'some') throw new Error('expected the increment commit to record its args');
    const storedArgs = decodeArgs(await storage.objects.read(repo, incArgs.value));
    assert.strictEqual(storedArgs.length, 1);
    assert.ok(Buffer.from(storedArgs[0]!).equals(Buffer.from(encodeInt(5n))), 'stored args round-trip to the input bytes');

    assert.strictEqual(hist[1]!.commit.args.type, 'none'); // $init has no args
  });

  it('recordDescribe returns mutation signatures and null for an unknown record', async () => {
    const sig = await recordDescribe(storage, repo, ws, 'counter');
    assert.ok(sig);
    assert.strictEqual(sig.name, 'counter');
    assert.deepStrictEqual(sig.mutations.map((m) => m.name), ['increment']);
    assert.strictEqual(sig.mutations[0]!.argTypes.length, 1);
    assert.strictEqual(await recordDescribe(storage, repo, ws, 'nope'), null);
  });

  it('rejects a raw set on a record path (mutations are the only door)', async () => {
    await assert.rejects(
      workspaceSetDataset(storage, repo, ws, counterPath, 42n, IntegerType),
      /not writable/,
    );
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 0n);
  });

  it('redeploy preserves committed record state and history when the type is unchanged', async () => {
    await recordMutate(storage, successRunner(encodeInt(9n)), repo, ws, 'counter', 'increment', [encodeInt(9n)], { actor: 'cli:test' });
    const lenBefore = (await recordHistory(storage, repo, ws, 'counter')).length;

    await workspaceDeploy(storage, repo, ws, 'counters', '1.0.0'); // redeploy onto the live workspace

    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 9n); // not reset to 0n
    assert.strictEqual((await recordHistory(storage, repo, ws, 'counter')).length, lenBefore); // chain intact
  });

  it('a rejected type-change redeploy leaves the workspace fully intact', async () => {
    await recordMutate(storage, successRunner(encodeInt(3n)), repo, ws, 'counter', 'increment', [encodeInt(3n)], { actor: 'x' });
    const lenBefore = (await recordHistory(storage, repo, ws, 'counter')).length;

    // A new package version where `counter` is a String record instead of Integer.
    const counterStr = e3.record('counter', StringType, { initial: '' });
    const pkg2 = e3.package('counters', '2.0.0', counterStr);
    const zip2 = join(tempDir, 'counters2.zip');
    await e3.export(pkg2, zip2);
    await packageImport(storage, repo, zip2);
    await assert.rejects(workspaceDeploy(storage, repo, ws, 'counters', '2.0.0'), /changed type/);

    // The rejection fires before any destructive write, so state + history + the
    // Integer typing are all untouched (no torn workspace, no data loss).
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 3n);
    assert.strictEqual((await recordHistory(storage, repo, ws, 'counter')).length, lenBefore);
  });

  it('a redeploy without the record is refused, and drops it when allowed', async () => {
    await recordMutate(storage, successRunner(encodeInt(4n)), repo, ws, 'counter', 'increment', [encodeInt(4n)], { actor: 'x' });
    const noRecord = e3.package('counters', '3.0.0', e3.input('greeting', StringType, variant('value', 'hi')));
    const zip3 = join(tempDir, 'counters-norecord.zip');
    await e3.export(noRecord, zip3);
    await packageImport(storage, repo, zip3);
    // Dropping a record drops its state and history, so it is never silent.
    await assert.rejects(workspaceDeploy(storage, repo, ws, 'counters', '3.0.0'), /is not declared by the package/);
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 4n);
    await workspaceDeploy(storage, repo, ws, 'counters', '3.0.0', { allowDropRecords: true });
    await assert.rejects(workspaceGetDataset(storage, repo, ws, counterPath)); // path gone from the structure
  });

  it('a mutation and a compaction are fenced out by an exclusive deploy/remove lock', async () => {
    const held = await storage.locks.acquire(repo, ws, variant('deployment', null)); // default exclusive
    assert.ok(held);
    try {
      await assert.rejects(
        recordMutate(storage, successRunner(encodeInt(5n)), repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'x' }),
        WorkspaceLockError,
      );
      await assert.rejects(recordCompact(storage, repo, ws, 'counter', { actor: 'x' }), WorkspaceLockError);
      assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 0n); // untouched while fenced
    } finally {
      await held!.release();
    }
    // Once released, the mutation commits — proving it was the lock, not another failure.
    assert.strictEqual((await recordMutate(storage, successRunner(encodeInt(5n)), repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'x' })).kind, 'committed');
  });

  it('a mutation fenced out names the holder of the workspace\'s lock, as lockStateToHolderInfo gives it', async () => {
    const held = await storage.locks.acquire(repo, ws, variant('deployment', null)); // default exclusive
    assert.ok(held !== null, 'the workspace is free to hold');
    try {
      const state = await storage.locks.getState(repo, ws);
      assert.ok(state !== null, 'the lock records its holder');
      const holder = lockStateToHolderInfo(state);
      assert.strictEqual(holder.pid, process.pid, 'this process holds the lock');
      await assert.rejects(
        recordMutate(storage, successRunner(encodeInt(5n)), repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'x' }),
        (err: unknown) => {
          assert.ok(err instanceof WorkspaceLockError, `a WorkspaceLockError, not ${String(err)}`);
          assert.deepStrictEqual(err.holder, holder, 'the refusal names the holder lockStateToHolderInfo gives');
          assert.strictEqual(err.message, `Workspace '${ws}' is locked by process ${process.pid} (since ${printFor(DateTimeType)(holder.acquiredAt)})`);
          return true;
        },
      );
    } finally {
      await held.release();
    }
  });

  it('a record write refuses a name no workspace can have before it takes the lock', async () => {
    // A lock's name may hold `#`, and a backend's stores may take any name, so
    // a write checks the name as a workspace's itself. A storage with no
    // stores, and a runner that runs nothing, fail a write that asks either
    // otherwise than with the name's refusal.
    const noStores = {} as StorageBackend;
    const noRunner = {} as TaskRunner;
    for (const name of ['bad:name', 'a#b', 'main#dataflow']) {
      const refused = nameRefusal('workspace', name);
      await assert.rejects(recordMutate(noStores, noRunner, repo, name, 'counter', 'increment', [encodeInt(1n)], { actor: 'x' }), refused);
      await assert.rejects(recordReindex(noStores, noRunner, repo, name, 'counter', { actor: 'x' }), refused);
      await assert.rejects(recordCompact(noStores, repo, name, 'counter', { actor: 'x' }), refused);
      await assert.rejects(recordSystemCommit(noStores, noRunner, repo, name, 'counter', {
        name: '$rollback', target: { commit: 'a'.repeat(64) }, actor: 'x',
      }), refused);
    }
  });

  it('a record write refuses main#dataflow as no workspace\'s name while main\'s dataflow runs, not as a workspace that run holds', async () => {
    // A lock's name may hold `#`, so `main#dataflow` names main's dataflow
    // lock, which a run of main's dataflow holds.
    const held = await storage.locks.acquire(repo, `${ws}#dataflow`, variant('dataflow', null));
    assert.ok(held !== null, 'main\'s dataflow lock is free to hold');
    try {
      await assert.rejects(
        recordMutate(storage, successRunner(encodeInt(5n)), repo, `${ws}#dataflow`, 'counter', 'increment', [encodeInt(5n)], { actor: 'x' }),
        nameRefusal('workspace', `${ws}#dataflow`),
      );
    } finally {
      await held.release();
    }
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 0n, 'main\'s record is as it was');
  });

  it('a sweep is refused while a record write is in flight', async () => {
    // A write stores its state, commit and args before the ref swing names
    // them, so until it commits they are objects no root reaches — the ones a
    // sweep deletes. The write holds the tasks lock shared from start to end,
    // and gc takes that lock exclusively.
    let reducing!: () => void;
    const reduced = new Promise<void>((resolve) => { reducing = resolve; });
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    const runner = runnerReturning(async () => {
      reducing();
      await finished;
      return succeeded(encodeInt(5n));
    });

    const write = recordMutate(storage, runner, repo, ws, 'counter', 'increment', [encodeInt(5n)], { actor: 'cli:test' });
    await reduced;
    try {
      await assert.rejects(repoGc(storage, repo, { minAge: 0 }), /a task is running/);
    } finally {
      finish();
    }
    assert.strictEqual((await write).kind, 'committed');

    // The write released the lock when it committed, so the sweep runs now —
    // proving it was the lock that refused it.
    await repoGc(storage, repo, { minAge: 0 });
    assert.strictEqual(await workspaceGetDataset(storage, repo, ws, counterPath), 5n);
  });

  it('returns the tail of the program\'s stderr log when it fails or runs out of time', async () => {
    // A unit's stderr goes to its execution's log, and a failure returns the
    // last `maxLogBytes` of it, as a human debugging a body needs.
    const failedRun = uuidv7();
    const failing = runnerReturning(async (taskHash, inputs) => {
      await storage.logs.append(repo, taskHash, inputsHash(inputs), failedRun, 'stderr', `${'x'.repeat(100)}the tail`);
      return { state: 'failed', cached: false, exitCode: 3, executionId: failedRun };
    });
    const failed = await recordMutate(storage, failing, repo, ws, 'counter', 'increment', [encodeInt(1n)],
      { actor: 'x', limits: { timeoutMs: 60_000, maxLogBytes: 8 } });
    assert.deepStrictEqual(failed, { kind: 'failed', exitCode: 3, stderr: 'the tail' });

    const slowRun = uuidv7();
    const slow = runnerReturning((taskHash, inputs, options) => new Promise((resolve) => {
      options!.signal!.addEventListener('abort', () => {
        void storage.logs.append(repo, taskHash, inputsHash(inputs), slowRun, 'stderr', 'slow reducer')
          .then(() => resolve({ state: 'error', cached: false, cancelled: true, executionId: slowRun }));
      }, { once: true });
    }));
    const timedOut = await recordMutate(storage, slow, repo, ws, 'counter', 'increment', [encodeInt(1n)],
      { actor: 'x', limits: { timeoutMs: 50, maxLogBytes: 1024 } });
    assert.deepStrictEqual(timedOut, { kind: 'timed_out', ms: 50, stderr: 'slow reducer' });
  });

  it('carries a reserved $ slot through a mutation and a compaction', async () => {
    // A `$` slot is bookkeeping whose owner is whichever writer set it — the
    // applied-schema frontier, say. Every commit path builds its version vector
    // fresh, so a path that forgets to carry one erases it, and the writer that
    // set it reads the record afterwards as one that never had it.
    const ref = await storage.datasets.read(repo, ws, 'records/counter');
    assert.ok(ref && ref.type === 'value');
    const versions = new Map(ref.value.versions);
    versions.set('$schema', 'frontier-hash');
    await storage.datasets.write(repo, ws, 'records/counter',
      variant('value', { hash: ref.value.hash, versions }));

    const mutated = await recordMutate(storage, successRunner(encodeInt(3n)), repo, ws, 'counter', 'increment',
      [encodeInt(3n)], { actor: 'cli:test', idempotencyKey: 'k1' });
    assert.strictEqual(mutated.kind, 'committed');
    const afterMutate = await storage.datasets.read(repo, ws, 'records/counter');
    assert.ok(afterMutate && afterMutate.type === 'value');
    assert.strictEqual(afterMutate.value.versions.get('$schema'), 'frontier-hash');
    assert.strictEqual(afterMutate.value.versions.get('$idem'), 'k1', 'the writer that owns $idem still writes it');
    assert.strictEqual(afterMutate.value.versions.get('$idem.commit'), (mutated as { commitHash: string }).commitHash,
      'and names the commit the key answers');

    const compacted = await recordCompact(storage, repo, ws, 'counter', { actor: 'cli:test' });
    assert.strictEqual(compacted.kind, 'committed');
    const afterCompact = await storage.datasets.read(repo, ws, 'records/counter');
    assert.ok(afterCompact && afterCompact.type === 'value');
    assert.strictEqual(afterCompact.value.versions.get('$schema'), 'frontier-hash');
    assert.strictEqual(afterCompact.value.versions.get('$idem'), 'k1',
      'a compaction cuts the keyed commit out of the chain, but its state holds the keyed write');
    assert.strictEqual(afterCompact.value.versions.get('$idem.commit'), (compacted as { commitHash: string }).commitHash,
      'so the compaction answers the key, and a retry is not applied again');
  });

  it('history pages with a from cursor and ends gracefully on an unknown cursor', async () => {
    for (let i = 0; i < 3; i++) {
      await recordMutate(storage, successRunner(encodeInt(BigInt(i + 1))), repo, ws, 'counter', 'increment', [encodeInt(1n)], { actor: 'x' });
    }
    const all = await recordHistory(storage, repo, ws, 'counter');
    assert.strictEqual(all.length, 4); // $init + 3

    const page1 = await recordHistory(storage, repo, ws, 'counter', { limit: 2 });
    assert.deepStrictEqual(page1.map((e) => e.hash), all.slice(0, 2).map((e) => e.hash));

    const cursor = page1[1]!.commit.parent;
    assert.strictEqual(cursor.type, 'some');
    const page2 = await recordHistory(storage, repo, ws, 'counter', { from: cursor.type === 'some' ? cursor.value : undefined, limit: 10 });
    assert.deepStrictEqual(page2.map((e) => e.hash), all.slice(2).map((e) => e.hash)); // contiguous, no overlap

    // An unknown/garbage cursor terminates the walk rather than throwing.
    assert.deepStrictEqual(await recordHistory(storage, repo, ws, 'counter', { from: 'cafef00d'.padEnd(64, '0') }), []);
  });
});

// Reducer state is a task-input-like decode (issue #539): recordMutate hands
// it to the runner as input 0 of the mutation's unit, and every runner decodes
// its inputs frozen — so a reducer cannot mutate its state in place (copy
// first) and the state can be served lazily for any nested element shape.
// These tests pin that composition end-to-end against the real east-node
// runner; the machinery itself (collapsed shape gate, per-segment frozen
// service, refuse-before-hydrate) is pinned by libs/east test/frozen.spec.ts
// and the east-node runner spec.
describe('frozen reducer state (#539)', () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;
  const ws = 'main';

  const StateT = DictType(StringType, StructType({ n: IntegerType, xs: ArrayType(IntegerType) }));
  const kvPath: TreePath = [variant('field', 'records'), variant('field', 'kv')];
  const encodeStr = encodeBeast2For(StringType);
  const FROZEN = /cannot mutate a frozen value \(task inputs are immutable\) — copy first/;

  // The real runner, spawning the workspace's actual east-node CLI (resolved
  // by the node_modules/.bin walk up from this package): a mutation's program
  // runs as a unit, an ordinary task execution.
  let realRunner: TaskRunner;

  beforeEach(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    realRunner = new LocalTaskRunner(repo);

    const pokeBody = East.function([StateT, StringType, e3.mutation.editType(StateT)], NullType, ($, state, k, edit) => {
      const row = $.let(state.get(k));
      $(edit.set(k, { n: row.n.add(1n), xs: [] }));
    });
const kv = e3.record('kv', StateT, {
      initial: new Map(),
      mutations: (mutation) => ({
        seed: mutation.reduce(East.function([StateT], StateT, ($, _state) => {
          const out = $.let(new Map(), StateT);
          $.for(East.Array.range(0n, 2500n), ($, i) => {
            $(out.insert(East.str`k-${i}`, { n: i, xs: [] }));
          });
          return out;
        })),
        touch: mutation.reduce(East.function([StateT, StringType], StateT, ($, state, k) => {
          const row = $.let(state.get(k));
          const out = $.let(new Map(), StateT);
          $(out.insert(k, row));
          return out;
        })),
        bump: mutation.reduce(East.function([StateT], StateT, ($, state) => {
          $(state.insert('zzz', { n: 0n, xs: [] }));
          return state;
        })),
        bumpCopy: mutation.reduce(East.function([StateT], StateT, ($, state) => {
          const next = $.let(state.copy());
          $(next.insert('zzz', { n: 0n, xs: [] }));
          return next;
        })),
        poke: mutation.edit(pokeBody),
        // The same edit on a runner that decodes its inputs whole.
        pokeWhole: mutation.edit(pokeBody, { runner: { runtime: 'east-node', platforms: ['@elaraai/east-node-std'], decode: 'whole' } }),
      }),
    });
    const pkg = e3.package('kvrecords', '1.0.0', kv);
    const zip = join(tempDir, 'kvrecords.zip');
    await e3.export(pkg, zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, ws);
    await workspaceDeploy(storage, repo, ws, 'kvrecords', '1.0.0');
  });

  afterEach(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  it('reducer state is frozen: in-place mutation reports the uniform error, copy-first commits', async () => {
    const inPlace = await recordMutate(storage, realRunner, repo, ws, 'kv', 'bump', [], { actor: 'cli:test' });
    assert.strictEqual(inPlace.kind, 'failed', JSON.stringify(inPlace));
    assert.match((inPlace as { stderr: string }).stderr, FROZEN,
      `frozen refusal reaches the caller's stderr: ${JSON.stringify(inPlace)}`);
    assert.strictEqual((await recordHistory(storage, repo, ws, 'kv')).length, 1, 'nothing committed');

    const copied = await recordMutate(storage, realRunner, repo, ws, 'kv', 'bumpCopy', [], { actor: 'cli:test' });
    assert.strictEqual(copied.kind, 'committed', `copy-first reducer commits: ${JSON.stringify(copied)}`);
    const after = await workspaceGetDataset(storage, repo, ws, kvPath) as ValueTypeOf<typeof StateT>;
    assert.strictEqual(after.size, 1);
    assert.ok(after.has('zzz'));
  });

  it('a keyed-touch reducer over lazily-served frozen state commits (addendum fixture)', async () => {
    // Seed a 2500-row state through the real runner: a collection state goes
    // into the store as segment objects under a manifest, so it is pageable
    // and a later one-row commit shares every segment it did not touch.
    const seeded = await recordMutate(storage, realRunner, repo, ws, 'kv', 'seed', [], { actor: 'cli:test' });
    assert.strictEqual(seeded.kind, 'committed', `seed committed: ${JSON.stringify(seeded)}`);
    const ref = await storage.datasets.read(repo, ws, 'records/kv');
    assert.ok(ref && ref.type === 'value');
    const segments = await DatasetSegments.open(storage, repo, ref.value.hash);
    assert.ok(segments.segmentCount >= 2, `state is multi-segment (${segments.segmentCount})`);
    assert.strictEqual(segments.elementCount, 2500);

    // The nested-container element shape is exactly what the frozen gate
    // admits (unfrozen it would force a whole decode), so the runner opens the
    // reducer's state lazily, from the manifest it is staged as, as it opens
    // every collection input. What this pins is that a reducer over the lazily
    // opened state commits the row it touched; the next test pins the lazy
    // open.
    const outcome = await recordMutate(storage, realRunner, repo, ws, 'kv', 'touch', [encodeStr('k-0')], { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'committed', `touch committed: ${JSON.stringify(outcome)}`);

    const after = await workspaceGetDataset(storage, repo, ws, kvPath) as ValueTypeOf<typeof StateT>;
    assert.strictEqual(after.size, 1, 'the touched row is the whole new state');
    assert.strictEqual(after.get('k-0')!.n, 0n);
  });

  it('an edit reads only the segment its key is in: the runner opens the state lazily', async () => {
    // The last segment of a 2500-row state is overwritten with bytes no
    // decoder reads, as a damaged object would be. An edit of `k-0`, which
    // lives in the first segment, reads that segment alone when the runner
    // opens the state lazily, and so does the apply after it; a runner that
    // decoded the state whole would fail on the damaged one.
    const seeded = await recordMutate(storage, realRunner, repo, ws, 'kv', 'seed', [], { actor: 'cli:test' });
    assert.strictEqual(seeded.kind, 'committed', `seed committed: ${JSON.stringify(seeded)}`);
    const ref = await storage.datasets.read(repo, ws, 'records/kv');
    assert.ok(ref && ref.type === 'value');
    const segments = await DatasetSegments.open(storage, repo, ref.value.hash);
    assert.ok(segments.segmentCount >= 2, `state is multi-segment (${segments.segmentCount})`);
    const damaged = objectPath(repo, segments.manifest!.entries.at(-1)!.hash);
    writeFileSync(damaged, new Uint8Array(statSync(damaged).size).fill(0xff));

    const lazily = await recordMutate(storage, realRunner, repo, ws, 'kv', 'poke', [encodeStr('k-0')], { actor: 'cli:test' });
    assert.strictEqual(lazily.kind, 'committed', `the edit read only its key's segment: ${JSON.stringify(lazily)}`);

    // The same edit on a runner whose decode is whole: the runner decodes the
    // state before the program runs, reads the damaged segment and fails, so
    // the commit above is not one a whole decode could have made.
    const whole = await recordMutate(storage, realRunner, repo, ws, 'kv', 'pokeWhole', [encodeStr('k-0')], { actor: 'cli:test' });
    assert.strictEqual(whole.kind, 'failed', `a whole decode reads the damaged segment: ${JSON.stringify(whole)}`);
  });
});

const PlanRowType = StructType({ status: StringType, due: IntegerType, title: StringType });
/** What one touched key of a plans patch carries — derived from the patch type
 *  rather than hand-written, so it follows the row type. */
type PlanOp = Extract<ValueTypeOf<PatchTypeOf<typeof PlansType>>, { type: 'patch' }>['value'] extends Map<string, infer Op>
  ? Op : never;
const PlansType = DictType(StringType, PlanRowType);
const StatusKeyType = StructType({ status: StringType, due: IntegerType });

/**
 * Secondary indexes end to end, on the real runner.
 *
 * An index is a second canonical collection maintained inside the same commit
 * as the primary, so what is asserted here is that one commit moves both and
 * that the maintained index is the one a rebuild writes — which is what makes
 * a page through an index trustworthy at all.
 */
describe('record indexes', () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;
  const ws = 'main';

  // A real TaskRunner: an index build and a mutation run as ordinary task
  // executions.
  let realRunner: TaskRunner;

  beforeEach(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    realRunner = new LocalTaskRunner(repo);

    const plans = e3.record('plans', PlansType, {
      initial: new Map(),
      indexes: (index) => ({
        by_status: index.key(East.function([StringType, PlanRowType], StatusKeyType, ($, _k, v) => ({ status: v.status, due: v.due })), { value: East.function([StringType, PlanRowType], StringType, ($, _k, v) => v.title) }),
      }),
      mutations: (mutation) => ({
        seed: mutation.reduce(East.function([PlansType], PlansType, ($, _state) => {
          const out = $.let(new Map(), PlansType);
          $.for(East.Array.range(0n, 600n), ($, i) => {
            const status = $.let('ok');
            $.if(East.equal(i.remainder(3n), 0n), ($) => {
              $.assign(status, 'late');
            });
            $(out.insert(East.str`p-${i}`, { status, due: i, title: East.str`Plan ${i}` }));
          });
          return out;
        })),
        seed_many: mutation.reduce(East.function([PlansType, IntegerType], PlansType, ($, _state, rows) => {
          const out = $.let(new Map(), PlansType);
          $.for(East.Array.range(0n, rows), ($, i) => {
            const status = $.let('ok');
            $.if(East.equal(i.remainder(3n), 0n), ($) => {
              $.assign(status, 'late');
            });
            $(out.insert(East.str`p-${i}`, { status, due: i, title: East.str`Plan ${i}` }));
          });
          return out;
        })),
        retitle: mutation.reduce(East.function([PlansType, StringType], PlansType, ($, state, k) => {
          const next = $.let(state.copy());
          const row = $.let(state.get(k));
          $(next.insertOrUpdate(k, { status: row.status, due: row.due, title: 'RETITLED' }));
          return next;
        })),
      }),
    });

    const pkg = e3.package('planrecords', '1.0.0', plans);
    const zip = join(tempDir, 'planrecords.zip');
    await e3.export(pkg, zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, ws);
    await workspaceDeploy(storage, repo, ws, 'planrecords', '1.0.0', { runner: realRunner });
  });

  afterEach(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  /** How many task executions the repository has recorded, over every task —
   *  the units of a record operation included. */
  async function countExecutions(): Promise<number> {
    let total = 0;
    for (const { taskHash, inputsHash } of await storage.refs.executionList(repo)) {
      total += (await storage.refs.executionListIds(repo, taskHash, inputsHash)).length;
    }
    return total;
  }

  /** The record's state refs. */
  async function state(): Promise<{ primary: string; indexes: Map<string, { manifest: string; index: string }> }> {
    const ref = await storage.datasets.read(repo, ws, 'records/plans');
    assert.ok(ref && ref.type === 'value');
    const st = await readRecordState(storage, repo, ref.value.hash);
    if (st.kind === 'composite') throw new Error('expected plain record state');
    return st;
  }

  it('deploy builds a declared index, and the state names it beside the primary', async () => {
    const built = await state();
    assert.deepStrictEqual([...built.indexes.keys()], ['by_status']);
    // An empty record: the index is empty too, and both are real manifests.
    const index = await DatasetSegments.open(storage, repo, built.indexes.get('by_status')!.manifest);
    assert.strictEqual(index.elementCount, 0);

    const history = await recordHistory(storage, repo, ws, 'plans');
    assert.deepStrictEqual(history.map((e) => e.commit.mutation), ['$reindex', '$init']);
  });

  it('a commit moves the primary and the index together', async () => {
    const seeded = await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' });
    assert.strictEqual(seeded.kind, 'committed', JSON.stringify(seeded));

    const after = await state();
    const index = await DatasetSegments.open(storage, repo, after.indexes.get('by_status')!.manifest);
    const primary = await DatasetSegments.open(storage, repo, after.primary);
    assert.strictEqual(primary.elementCount, 600, 'the primary holds every row');
    assert.strictEqual(index.elementCount, 600, 'the index holds one entry per row');

    // The index is sorted by the index key first: every `late` row precedes
    // every `ok` one, whatever their primary keys.
    // The index collection's key is `{ik, k}` — the index key first, so every
    // entry sharing one is a contiguous run ordered by primary key inside it.
    const collection = DictType(StructType({ ik: StatusKeyType, k: StringType }), StringType);
    const whole = decodeBeast2For(collection)(await readDatasetWhole(storage, repo, after.indexes.get('by_status')!.manifest)) as Map<{ ik: { status: string; due: bigint }; k: string }, string>;
    const statuses = [...whole.keys()].map((entry) => entry.ik.status);
    assert.strictEqual(statuses.indexOf('ok'), statuses.lastIndexOf('late') + 1, 'one contiguous run per status');
    assert.strictEqual(whole.size, 600);
  });

  it('a maintained index equals the one a reindex rebuilds, hash for hash', async () => {
    assert.strictEqual((await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' })).kind, 'committed');
    const retitled = await recordMutate(storage, realRunner, repo, ws, 'plans', 'retitle', [encodeBeast2For(StringType)('p-7')], { actor: 'cli:test' });
    assert.strictEqual(retitled.kind, 'committed', JSON.stringify(retitled));
    const maintained = await state();

    const rebuilt = await recordReindex(storage, realRunner, repo, ws, 'plans', { actor: 'cli:test' });
    assert.strictEqual(rebuilt.kind, 'committed', JSON.stringify(rebuilt));
    const after = await state();

    assert.strictEqual(after.primary, maintained.primary, 'a reindex never touches the primary');
    assert.strictEqual(
      after.indexes.get('by_status')!.manifest,
      maintained.indexes.get('by_status')!.manifest,
      'maintained ≡ rebuilt — the same value gives the same segments',
    );
  });

  it('a fanned-out build writes what the one-unit build writes, hash for hash', async () => {
    // Big enough to span segments, which is what `plan` cuts into slices.
    assert.strictEqual((await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed_many',
      [encodeBeast2For(IntegerType)(5_000n)], { actor: 'cli:test' })).kind, 'committed');
    const primary = await DatasetSegments.open(storage, repo, (await state()).primary);
    assert.ok(primary.segmentCount > 1, `a 5,000-row record should span segments, not ${primary.segmentCount}`);
    const built = (await state()).indexes.get('by_status')!.manifest;

    // Pieces small enough to cut the record into several: each piece's unit
    // emits its entries in any order and its RunSorter sorts them, and merge
    // units join the pieces whose key ranges overlap. The value is the same
    // value, so its segments are the same objects — segmentation is a
    // function of the value, not of how many processes produced it.
    const before = await countExecutions();
    const rebuilt = await withEnv({ E3_TEST_PIECE_BYTES: String(32 * 1024) }, () =>
      recordReindex(storage, realRunner, repo, ws, 'plans', { actor: 'cli:test' }));
    assert.strictEqual(rebuilt.kind, 'committed', JSON.stringify(rebuilt));
    assert.ok(await countExecutions() >= before + 2, 'the build really did fan out');
    assert.strictEqual((await state()).indexes.get('by_status')!.manifest, built,
      'the fan-out and the single unit agree to the byte');
  });

  it('a fanned-out build never reads the record whole', async () => {
    // The orchestrator's own reads, which a unit's are no part of. The pieces
    // are sub-manifests naming the record's own segment objects, and the
    // units are staged with those linked, so no segment of the record is
    // ever read whole, however far the build fans out.
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed_many',
      [encodeBeast2For(IntegerType)(12_000n)], { actor: 'cli:test' });
    const primary = await DatasetSegments.open(storage, repo, (await state()).primary);
    assert.ok(primary.segmentCount > 4, `the record spans segments, got ${primary.segmentCount}`);
    const segmentObjects = new Set(primary.manifest!.entries.map((entry) => entry.hash));
    const before = await countExecutions();

    const objects = storage.objects;
    const read = objects.read.bind(objects);
    const readWhole: string[] = [];
    objects.read = (r: string, h: string) => {
      if (segmentObjects.has(h)) readWhole.push(h);
      return read(r, h);
    };
    let rebuilt: MutationOutcome;
    try {
      rebuilt = await withEnv({ E3_TEST_PIECE_BYTES: String(4 * 1024) }, () =>
        recordReindex(storage, realRunner, repo, ws, 'plans', { actor: 'cli:test' }));
    } finally {
      objects.read = read;
    }
    assert.strictEqual(rebuilt.kind, 'committed', JSON.stringify(rebuilt));
    assert.ok(await countExecutions() >= before + 2, 'the build really did fan out');
    assert.deepStrictEqual(readWhole, [], 'no segment of the record is read whole');
  });

  it('a rebuild over an unchanged record re-runs no unit', async () => {
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed_many',
      [encodeBeast2For(IntegerType)(5_000n)], { actor: 'cli:test' });
    const before = await countExecutions();
    const pieces = { E3_TEST_PIECE_BYTES: String(32 * 1024) };
    const first = await withEnv(pieces, () => recordReindex(storage, realRunner, repo, ws, 'plans', { actor: 'cli:test' }));
    assert.strictEqual(first.kind, 'committed', JSON.stringify(first));
    const after = await countExecutions();
    assert.ok(after >= before + 2, 'the first build fanned out into units of its own');

    // The build is an ordinary content-addressed execution, so the second
    // finds it in the cache and records no new one.
    const second = await withEnv(pieces, () => recordReindex(storage, realRunner, repo, ws, 'plans', { actor: 'cli:test' }));
    assert.strictEqual(second.kind, 'committed', JSON.stringify(second));
    assert.strictEqual(await countExecutions(), after, 'the rebuild re-ran nothing');
  });

  it('reads only the segments a write touches: the runner gets the record as its manifest, linked', async () => {
    // The program opens the state from the manifest it is staged as, whose
    // segments are links to the record's own objects, so handing the record
    // over reads none of it. What this process reads is the apply's: the
    // segment the rewritten row lives in.
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed_many',
      [encodeBeast2For(IntegerType)(12_000n)], { actor: 'cli:test' });
    const primary = await DatasetSegments.open(storage, repo, (await state()).primary);
    assert.ok(primary.segmentCount > 4, `the record spans segments, got ${primary.segmentCount}`);
    const segmentObjects = new Set(primary.manifest!.entries.map((entry) => entry.hash));

    const objects = storage.objects;
    const read = objects.read.bind(objects);
    const reads: string[] = [];
    objects.read = (r: string, h: string) => {
      if (segmentObjects.has(h)) reads.push(h);
      return read(r, h);
    };
    let outcome: MutationOutcome;
    try {
      outcome = await recordMutate(storage, realRunner, repo, ws, 'plans', 'retitle',
        [encodeBeast2For(StringType)('p-7')], { actor: 'cli:test' });
    } finally {
      objects.read = read;
    }
    assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));
    assert.ok(reads.length <= 1, `a one-row write read ${reads.length} of the record's ${primary.segmentCount} segments`);
  });

  it('a deploy says what it is about to do to each index — build, drop or keep', async () => {
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' });

    // Redeploying the same package: the state already names the index built
    // under this declaration, so nothing runs.
    const kept: string[] = [];
    await workspaceDeploy(storage, repo, ws, 'planrecords', '1.0.0',
      { runner: realRunner, onRecordIndex: (plan) => kept.push(`${plan.index}:${plan.action.type}`) });
    assert.deepStrictEqual(kept, ['by_status:keep']);

    // A package that drops the index and declares another: one `drop`, one
    // `build`, and afterwards the state names only the new one.
    const plans = e3.record('plans', PlansType, {
      initial: new Map(),
      indexes: (index) => ({
        by_due: index.key(East.function([StringType, PlanRowType], IntegerType, ($, _k, v) => v.due)),
      }),
    });
    const zip = join(tempDir, 'planrecords-2.zip');
    await e3.export(e3.package('planrecords', '2.0.0', plans), zip);
    await packageImport(storage, repo, zip);

    const moved: string[] = [];
    await workspaceDeploy(storage, repo, ws, 'planrecords', '2.0.0',
      { runner: realRunner, onRecordIndex: (plan) => moved.push(`${plan.index}:${plan.action.type}`) });
    assert.deepStrictEqual(moved.sort(), ['by_due:build', 'by_status:drop']);
    assert.deepStrictEqual([...(await state()).indexes.keys()], ['by_due']);
  });

  it('a reindex carries a reserved $ slot, whether run by hand or by a deploy', async () => {
    // Both reindexes build their version vector fresh, as every commit path
    // does, so a `$` slot either one fails to carry is erased — and the
    // writer that set it reads the record afterwards as one that never had it.
    // The key's slot, since a deploy reads `$schema` for itself.
    const ref = await storage.datasets.read(repo, ws, 'records/plans');
    assert.ok(ref && ref.type === 'value');
    const versions = new Map(ref.value.versions);
    versions.set('$idem', 'k1');
    await storage.datasets.write(repo, ws, 'records/plans',
      variant('value', { hash: ref.value.hash, versions }));

    const rebuilt = await recordReindex(storage, realRunner, repo, ws, 'plans', { actor: 'cli:test' });
    assert.strictEqual(rebuilt.kind, 'committed', JSON.stringify(rebuilt));
    const afterReindex = await storage.datasets.read(repo, ws, 'records/plans');
    assert.ok(afterReindex && afterReindex.type === 'value');
    assert.strictEqual(afterReindex.value.versions.get('$idem'), 'k1',
      'a reindex changes no row a retry could apply twice, so the key still answers');

    // A changed declaration: the deploy reindexes the record itself.
    const plans = e3.record('plans', PlansType, {
      initial: new Map(),
      indexes: (index) => ({
        by_due: index.key(East.function([StringType, PlanRowType], IntegerType, ($, _k, v) => v.due)),
      }),
    });
    const zip = join(tempDir, 'planrecords-2.zip');
    await e3.export(e3.package('planrecords', '2.0.0', plans), zip);
    await packageImport(storage, repo, zip);
    await workspaceDeploy(storage, repo, ws, 'planrecords', '2.0.0', { runner: realRunner });

    const [head] = await recordHistory(storage, repo, ws, 'plans', { limit: 1 });
    assert.strictEqual(head!.commit.mutation, '$reindex');
    assert.strictEqual(head!.commit.actor, 'system:deploy', 'the deploy wrote the last commit');
    const afterDeploy = await storage.datasets.read(repo, ws, 'records/plans');
    assert.ok(afterDeploy && afterDeploy.type === 'value');
    assert.strictEqual(afterDeploy.value.versions.get('$idem'), 'k1');
  });

  it('a keyed retry after a reindex returns the commit it answers, and applies nothing twice', async () => {
    // A client whose response was lost retries with the same key. A reindex
    // committed in between changed no row, so the key still answers: the
    // retry gets the first attempt's commit, with the state the record holds
    // — which a reindex of an unchanged record leaves as it was, hash for
    // hash — and nothing runs.
    const first = await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test', idempotencyKey: 'k1' });
    assert.strictEqual(first.kind, 'committed', JSON.stringify(first));
    assert.strictEqual((await recordReindex(storage, realRunner, repo, ws, 'plans', { actor: 'cli:test' })).kind, 'committed');
    const commits = (await recordHistory(storage, repo, ws, 'plans')).length;

    const noRunner = {
      execute: () => { throw new Error('the retry ran the mutation again'); },
    } as unknown as TaskRunner;
    const retry = await recordMutate(storage, noRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test', idempotencyKey: 'k1' });
    assert.deepStrictEqual(retry, first, 'the retry answers with the first attempt\'s commit, and the state the record holds');
    assert.strictEqual((await recordHistory(storage, repo, ws, 'plans')).length, commits, 'nothing was committed');
  });

  it('a reindex carries every request the record remembers, by hand or by a deploy, each still answered with its own commit', async () => {
    // Two keyed writes, so the first is remembered beside the last, then a
    // reindex of each kind: neither changes a row, so both keys still answer.
    const first = await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test', idempotencyKey: 'k1' });
    assert.strictEqual(first.kind, 'committed', JSON.stringify(first));
    const second = await recordMutate(storage, realRunner, repo, ws, 'plans', 'retitle', [encodeBeast2For(StringType)('p-1')], { actor: 'cli:test', idempotencyKey: 'k2' });
    assert.strictEqual(second.kind, 'committed', JSON.stringify(second));
    const noRunner = {
      execute: () => { throw new Error('the retry ran the mutation again'); },
    } as unknown as TaskRunner;
    const answered = async (after: string): Promise<void> => {
      const ref = await storage.datasets.read(repo, ws, 'records/plans');
      assert.ok(ref && ref.type === 'value');
      assert.deepStrictEqual(await recordMutate(storage, noRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test', idempotencyKey: 'k1' }),
        { kind: 'committed', commitHash: (first as { commitHash: string }).commitHash, stateHash: ref.value.hash },
        `after ${after}, the first request is answered with its commit and the state the record holds`);
      assert.deepStrictEqual(await recordMutate(storage, noRunner, repo, ws, 'plans', 'retitle', [encodeBeast2For(StringType)('p-1')], { actor: 'cli:test', idempotencyKey: 'k2' }),
        { kind: 'committed', commitHash: (second as { commitHash: string }).commitHash, stateHash: ref.value.hash },
        `after ${after}, so is the last`);
    };

    assert.strictEqual((await recordReindex(storage, realRunner, repo, ws, 'plans', { actor: 'cli:test' })).kind, 'committed');
    await answered('a reindex');

    // A changed declaration: the deploy reindexes the record itself. The
    // mutations stay, for the retries to name.
    const plans = e3.record('plans', PlansType, {
      initial: new Map(),
      indexes: (index) => ({
        by_due: index.key(East.function([StringType, PlanRowType], IntegerType, ($, _k, v) => v.due)),
      }),
      mutations: (mutation) => ({
        seed: mutation.reduce(East.function([PlansType], PlansType, ($, state) => state)),
        retitle: mutation.reduce(East.function([PlansType, StringType], PlansType, ($, state, _k) => state)),
      }),
    });
    const zip = join(tempDir, 'planrecords-3.zip');
    await e3.export(e3.package('planrecords', '3.0.0', plans), zip);
    await packageImport(storage, repo, zip);
    await workspaceDeploy(storage, repo, ws, 'planrecords', '3.0.0', { runner: realRunner });
    const [head] = await recordHistory(storage, repo, ws, 'plans', { limit: 1 });
    assert.strictEqual(head!.commit.mutation, '$reindex');
    assert.strictEqual(head!.commit.actor, 'system:deploy', 'the deploy wrote the last commit');
    await answered('a deploy\'s reindex');
  });

  it('a deploy that cannot build an owed index leaves the workspace as it was', async () => {
    // A deploy's index builds run user East, so they are the step likeliest
    // to fail, and a deploy that fails must leave the workspace as it found
    // it. 2.0.0 declares an input 1.0.0 does not: a deploy that had already
    // replaced the refs when its build failed would show here as that input.
    const plans = e3.record('plans', PlansType, {
      initial: new Map(),
      indexes: (index) => ({
        by_due: index.key(East.function([StringType, PlanRowType], IntegerType, ($, _k, v) => v.due)),
      }),
    });
    const zip = join(tempDir, 'planrecords-2.zip');
    await e3.export(e3.package('planrecords', '2.0.0', plans, e3.input('note', StringType, variant('value', '2.0.0'))), zip);
    await packageImport(storage, repo, zip);

    const datasets = await storage.datasets.list(repo, ws);
    const record = await storage.datasets.read(repo, ws, 'records/plans');
    const failing = new MockTaskRunner();
    failing.setDefaultResult({ state: 'failed', cached: false, exitCode: 1 });
    for (const [runner, refusal] of [
      [undefined, /given no task runner/],
      [failing, /building the indexes of record 'records\/plans' failed/],
    ] as const) {
      await assert.rejects(workspaceDeploy(storage, repo, ws, 'planrecords', '2.0.0', { runner }), refusal);
      assert.strictEqual((await workspaceGetPackage(storage, repo, ws)).version, '1.0.0');
      assert.deepStrictEqual(await storage.datasets.list(repo, ws), datasets, 'no ref of 2.0.0 was written');
      assert.deepStrictEqual(await storage.datasets.read(repo, ws, 'records/plans'), record);
    }
  });

  it('resolves the index for reading, with the window and collection types', async () => {
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' });
    const ref = await storage.datasets.read(repo, ws, 'records/plans');
    assert.ok(ref && ref.type === 'value');

    const resolved = await resolveRecordIndex(storage, repo, ws, 'records/plans', ref.value.hash, 'by_status');
    assert.ok(resolved !== null);
    assert.strictEqual(resolved.collectionType.type, 'Dict');
    assert.strictEqual(resolved.windowType.type, 'Array');
    assert.strictEqual(await resolveRecordIndex(storage, repo, ws, 'records/plans', ref.value.hash, 'nope'), null);
    assert.deepStrictEqual(await recordIndexNames(storage, repo, ref.value.hash), ['by_status']);
  });

  it('resolves a record by name through either entry: its path, its type and its declarations', async () => {
    // A host labels a backup with a record's type, or checks a state it
    // restores against it, with the resolution every record operation uses.
    const resolved = await root.resolveRecord(storage, repo, ws, 'plans');
    assert.ok(resolved !== null);
    assert.strictEqual(resolved.refPath, 'records/plans');
    assert.strictEqual(resolved.selfKeypath, '.records.plans');
    assert.ok(isTypeValueEqual(resolved.type, toEastTypeValue(PlansType)), 'the type the package declares');
    assert.deepStrictEqual(new Set(resolved.mutations.keys()), new Set(['seed', 'seed_many', 'retitle']));
    assert.deepStrictEqual([...resolved.indexes.keys()], ['by_status']);
    assert.strictEqual(resolved.indexes.get('by_status'), (await state()).indexes.get('by_status')!.index,
      'the declaration the deploy built the index under');

    assert.strictEqual(await root.resolveRecord(storage, repo, ws, 'nope'), null, 'a name the package does not declare');
    await assert.rejects(root.resolveRecord(storage, repo, 'nope', 'plans'), WorkspaceNotFoundError);
    await workspaceCreate(storage, repo, 'bare');
    await assert.rejects(root.resolveRecord(storage, repo, 'bare', 'plans'), WorkspaceNotDeployedError);

    // The leaf's type, read from the package's structure by ref path.
    const { structure } = decodePackageObject(
      await storage.objects.read(repo, (await workspaceGetPackage(storage, repo, ws)).hash)).data;
    assert.ok(isTypeValueEqual(root.recordLeafType(structure, 'records/plans')!, resolved.type));
    assert.strictEqual(root.recordLeafType(structure, 'records'), undefined, 'a struct is no leaf');
    assert.strictEqual(root.recordLeafType(structure, 'records/nope'), undefined, 'a path the structure does not hold');

    // A host in a page reaches the same two through the portable entry.
    assert.strictEqual(portable.resolveRecord, root.resolveRecord);
    assert.strictEqual(portable.recordLeafType, root.recordLeafType);
  });

  it('keeps every object an index names reachable through gc', async () => {
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' });
    const after = await state();
    const entry = after.indexes.get('by_status')!;

    // The first sweep takes the runs' scratch — the task objects a build and
    // a mutation run as, and a mutation's arguments, which nothing names. The
    // SECOND must take nothing: what is left is the record's own closure, and
    // a sweep that keeps shrinking it is one eating the record.
    await repoGc(storage, repo, { minAge: 0 });
    const result = await repoGc(storage, repo, { minAge: 0 });
    assert.strictEqual(result.deletedObjects, 0, 'nothing the record names is collected');
    // The index's manifest, its segments, and the declaration it was built
    // under — a state read at an older commit names all three.
    await storage.objects.read(repo, entry.manifest);
    await storage.objects.read(repo, entry.index);
    const index = await DatasetSegments.open(storage, repo, entry.manifest);
    for (const segment of index.manifest!.entries) await storage.objects.read(repo, segment.hash);
    // ...and the IR bundles the declaration names, which nothing else in the
    // store reaches. A rebuild runs those programs, so an index whose bundles
    // are gone is one that can never be rebuilt again.
    const declared = decodeBeast2For(RecordIndexObjectType)(await storage.objects.read(repo, entry.index));
    for (const ir of [declared.keyIr, declared.buildIr]) await storage.objects.read(repo, ir);
    if (declared.valueIr.type === 'some') await storage.objects.read(repo, declared.valueIr.value);
  });

  it('an export carries the primary, every index, and what each was built from', async () => {
    // A record's ref names a `$record` state, and the manifests hang off
    // that: an export that walked only the ref's own object would import a
    // record whose primary is a hash nothing in the bundle defines and whose
    // indexes are not there at all.
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' });
    const exported = await state();
    const zip = join(tempDir, 'planrecords-export.zip');
    await workspaceExport(storage, repo, ws, zip);

    const freshRepo = createTestRepo();
    const freshStorage = new LocalStorage(dirname(freshRepo));
    try {
      await packageImport(freshStorage, freshRepo, zip);
      for (const manifest of [exported.primary, ...[...exported.indexes.values()].map((i) => i.manifest)]) {
        const opened = await DatasetSegments.open(freshStorage, freshRepo, manifest);
        await opened.head();
        for (let i = 0; i < opened.segmentCount; i++) await opened.segment(i);
      }
      // ...and the declaration each index was built under, with the programs
      // it names: a deploy of the imported package compares that declaration
      // against its own to decide whether the index needs rebuilding.
      for (const entry of exported.indexes.values()) {
        const declared = decodeBeast2For(RecordIndexObjectType)(await freshStorage.objects.read(freshRepo, entry.index));
        for (const ir of [declared.keyIr, declared.buildIr]) await freshStorage.objects.read(freshRepo, ir);
      }
    } finally {
      removeTestRepo(freshRepo);
    }
  });

  it('an exported record redeploys, mutates and reads through its index', async () => {
    // The end of the same road: an imported bundle must carry enough to DEPLOY
    // — the record object, every mutation's program, every index declaration —
    // not just enough to read the bytes back.
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' });
    const zip = join(tempDir, 'planrecords-roundtrip.zip');
    const { name, version } = await workspaceExport(storage, repo, ws, zip);

    const freshRepo = createTestRepo();
    const freshStorage = new LocalStorage(dirname(freshRepo));
    try {
      await packageImport(freshStorage, freshRepo, zip);
      await workspaceCreate(freshStorage, freshRepo, ws);
      await workspaceDeploy(freshStorage, freshRepo, ws, name, version, { runner: new LocalTaskRunner(freshRepo) });

      const ref = await freshStorage.datasets.read(freshRepo, ws, 'records/plans');
      assert.ok(ref && ref.type === 'value');
      const imported = await readRecordState(freshStorage, freshRepo, ref.value.hash);
      if (imported.kind === 'composite') throw new Error('expected plain record state');
      const index = await DatasetSegments.open(freshStorage, freshRepo, imported.indexes.get('by_status')!.manifest);
      assert.strictEqual(index.elementCount, 600, 'the imported record reads through its index');
      assert.ok(await resolveRecordIndex(freshStorage, freshRepo, ws, 'records/plans', ref.value.hash, 'by_status'));
    } finally {
      removeTestRepo(freshRepo);
    }
  });

  it('a package export carries its records and its collections whole', async () => {
    // `e3 package export` ships a package as its author exported it: a
    // collection default is a manifest over segments, and a record names its
    // mutations and index declarations. An export that walked only each ref's
    // own object would import defaults with no segments, and records nothing
    // could deploy.
    const rows = new SortedMap<string, ValueTypeOf<typeof PlanRowType>>(
      Array.from({ length: 5_000 }, (_, i) =>
        [`p-${i}`, { status: i % 3 === 0 ? 'late' : 'ok', due: BigInt(i), title: `Plan ${i}` }] as [string, ValueTypeOf<typeof PlanRowType>]),
      compareFor(StringType),
    );
    const plans = e3.record('plans', PlansType, {
      initial: rows,
      indexes: (index) => ({
        by_status: index.key(East.function([StringType, PlanRowType], StatusKeyType, ($, _k, v) => ({ status: v.status, due: v.due }))),
      }),
      mutations: (mutation) => ({
        retitle: mutation.edit(East.function([PlansType, StringType, e3.mutation.editType(PlansType)], NullType, ($, state, key, edit) => {
          const row = $.let(state.get(key));
          $(edit.set(key, { status: row.status, due: row.due, title: 'RETITLED' }));
        })),
      }),
    });
    const authored = join(tempDir, 'planexport.zip');
    await e3.export(e3.package('planexport', '1.0.0', plans), authored);
    await packageImport(storage, repo, authored);
    const zip = join(tempDir, 'planexport-again.zip');
    await packageExport(storage, repo, 'planexport', '1.0.0', zip);

    const freshRepo = createTestRepo();
    const freshStorage = new LocalStorage(dirname(freshRepo));
    try {
      await packageImport(freshStorage, freshRepo, zip);
      const runner = new LocalTaskRunner(freshRepo);
      await workspaceCreate(freshStorage, freshRepo, ws);
      await workspaceDeploy(freshStorage, freshRepo, ws, 'planexport', '1.0.0', { runner });
      const outcome = await recordMutate(freshStorage, runner, freshRepo, ws, 'plans', 'retitle',
        [encodeBeast2For(StringType)('p-7')], { actor: 'cli:test' });
      assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));

      const ref = await freshStorage.datasets.read(freshRepo, ws, 'records/plans');
      assert.ok(ref && ref.type === 'value');
      const held = await readRecordState(freshStorage, freshRepo, ref.value.hash);
      if (held.kind === 'composite') throw new Error('expected plain record state');
      const primary = await DatasetSegments.open(freshStorage, freshRepo, held.primary);
      assert.ok(primary.segmentCount > 1, `the default spans segments, not ${primary.segmentCount}`);
      const read = decodeBeast2For(PlansType)(await readDatasetWhole(freshStorage, freshRepo, held.primary)) as Map<string, { title: string }>;
      assert.strictEqual(read.size, 5_000);
      assert.strictEqual(read.get('p-7')!.title, 'RETITLED');
      const index = await DatasetSegments.open(freshStorage, freshRepo, held.indexes.get('by_status')!.manifest);
      assert.strictEqual(index.elementCount, 5_000, 'the imported record reads through its index');
    } finally {
      removeTestRepo(freshRepo);
    }
  });

  it("a record's stored size is its primary's, not its state object's", async () => {
    // The status geometry resolves the record the way every reader does, so
    // the segment count, the rows and the bytes are the primary's — a
    // `$record` state is a couple of hundred bytes and describes nothing.
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' });
    const primary = await DatasetSegments.open(storage, repo, (await state()).primary);
    const status = await workspaceGetDatasetStatus(storage, repo, ws,
      [variant('field', 'records'), variant('field', 'plans')], { geometry: true });

    assert.strictEqual(status.rows, 600);
    assert.strictEqual(status.segments, primary.segmentCount);
    assert.strictEqual(status.storedBytes, primary.bytes,
      'the bytes a record costs are its manifest plus the segments it names');
  });

  it('rebuilds an index after a sweep', async () => {
    // The sweep read from the other end: what survives it has to be enough to
    // run a rebuild, which is the one thing every index, however old, must
    // stay able to do.
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' });
    const built = (await state()).indexes.get('by_status')!.manifest;
    await repoGc(storage, repo, { minAge: 0 });

    const rebuilt = await recordReindex(storage, realRunner, repo, ws, 'plans', { actor: 'cli:test' });
    assert.strictEqual(rebuilt.kind, 'committed', JSON.stringify(rebuilt));
    assert.strictEqual((await state()).indexes.get('by_status')!.manifest, built,
      'the rebuild after a sweep writes the index the sweep kept');
  });
});

describe('the mutation delta', () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;
  const ws = 'main';
  const plain = 'plain';
  const ROWS = 600;

  // A real TaskRunner: an index build and a mutation run as ordinary task
  // executions.
  let realRunner: TaskRunner;
  /** A runner that must never be reached — the fast path runs no process. */
  const noRunner = {
    execute: () => { throw new Error('a process was started'); },
  } as unknown as TaskRunner;

  const encodePlansPatch = encodeBeast2For(PatchType(PlansType));
  const planKeys = compareFor(StringType);

  /** The seed mutation's rows, as this process sees them. */
  function seeded(): Map<string, { status: string; due: bigint; title: string }> {
    const rows = new Map<string, { status: string; due: bigint; title: string }>();
    for (let i = 0; i < ROWS; i++) {
      rows.set(`p-${i}`, { status: i % 3 === 0 ? 'late' : 'ok', due: BigInt(i), title: `Plan ${i}` });
    }
    return rows;
  }

  /** A record with `seed`, an `edit` retitle and a `patch` door, indexed when asked. */
  function planPackage(name: string, indexed: boolean): ReturnType<typeof e3.package> {
    const mutations = (mutation: MutationBuilder<typeof PlansType>) => ({
      seed: mutation.reduce(East.function([PlansType], PlansType, ($, _state) => {
        const out = $.let(new Map(), PlansType);
        $.for(East.Array.range(0n, BigInt(ROWS)), ($, i) => {
          const status = $.let('ok');
          $.if(East.equal(i.remainder(3n), 0n), ($) => {
            $.assign(status, 'late');
          });
          $(out.insert(East.str`p-${i}`, { status, due: i, title: East.str`Plan ${i}` }));
        });
        return out;
      })),
      retitle: mutation.edit(East.function([PlansType, StringType, e3.mutation.editType(PlansType)], NullType, ($, state, key, edit) => {
        const row = $.let(state.get(key));
        $(edit.set(key, { status: row.status, due: row.due, title: 'RETITLED' }));
      })),
      patch: mutation.patch(),
    });
    const plans = indexed
      ? e3.record('plans', PlansType, {
        initial: new Map(),
        indexes: (index) => ({
          by_status: index.key(East.function([StringType, PlanRowType], StatusKeyType, ($, _k, v) => ({ status: v.status, due: v.due })), {
            value: East.function([StringType, PlanRowType], StringType, ($, _k, v) => v.title),
          }),
        }),
        mutations,
      })
      : e3.record('plans', PlansType, { initial: new Map(), mutations });
    return e3.package(name, '1.0.0', plans);
  }

  beforeEach(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    realRunner = new LocalTaskRunner(repo);

    for (const [name, workspace, indexed] of [['planrecords', ws, true], ['plainrecords', plain, false]] as const) {
      const zip = join(tempDir, `${name}.zip`);
      await e3.export(planPackage(name, indexed), zip);
      await packageImport(storage, repo, zip);
      await workspaceCreate(storage, repo, workspace);
      await workspaceDeploy(storage, repo, workspace, name, '1.0.0', { runner: realRunner });
    }
  });

  afterEach(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  async function state(workspace: string): Promise<{ primary: string; indexes: Map<string, { manifest: string; index: string }> }> {
    const ref = await storage.datasets.read(repo, workspace, 'records/plans');
    assert.ok(ref && ref.type === 'value');
    const st = await readRecordState(storage, repo, ref.value.hash);
    if (st.kind === 'composite') throw new Error('expected plain record state');
    return st;
  }

  it('an edit mutation commits, and the commit names the delta it applied', async () => {
    assert.strictEqual((await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' })).kind, 'committed');
    const before = await state(ws);

    const outcome = await recordMutate(storage, realRunner, repo, ws, 'plans', 'retitle',
      [encodeBeast2For(StringType)('p-7')], { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));

    const after = await state(ws);
    assert.notStrictEqual(after.primary, before.primary);
    const rows = decodeBeast2For(PlansType)(await readDatasetWhole(storage, repo, after.primary)) as Map<string, { title: string }>;
    assert.strictEqual(rows.get('p-7')!.title, 'RETITLED');
    assert.strictEqual(rows.size, ROWS);

    const [head] = await recordHistory(storage, repo, ws, 'plans', { limit: 1 });
    assert.strictEqual(head!.commit.delta.type, 'some', 'the commit records what changed');
  });

  it('an edit mutation maintains every index: maintained ≡ rebuilt, hash for hash', async () => {
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' });
    for (const key of ['p-7', 'p-100', 'p-599']) {
      const outcome = await recordMutate(storage, realRunner, repo, ws, 'plans', 'retitle',
        [encodeBeast2For(StringType)(key)], { actor: 'cli:test' });
      assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));
    }
    const maintained = await state(ws);

    assert.strictEqual((await recordReindex(storage, realRunner, repo, ws, 'plans', { actor: 'cli:test' })).kind, 'committed');
    const rebuilt = await state(ws);
    assert.strictEqual(rebuilt.primary, maintained.primary, 'a reindex never touches the primary');
    assert.strictEqual(rebuilt.indexes.get('by_status')!.manifest, maintained.indexes.get('by_status')!.manifest);
  });

  it('a patch on a record with no index commits with no process at all', async () => {
    assert.strictEqual((await recordMutate(storage, realRunner, repo, plain, 'plans', 'seed', [], { actor: 'cli:test' })).kind, 'committed');
    const before = await state(plain);

    const ops = new SortedMap<string, PlanOp>([
      ['p-7', variant('update', variant('patch', {
        status: variant('unchanged', null),
        due: variant('unchanged', null),
        title: variant('replace', { before: 'Plan 7', after: 'PATCHED' }),
      }))],
      ['p-zzz', variant('insert', { status: 'ok', due: 9_999n, title: 'New' })],
    ], planKeys);
    const outcome = await recordMutate(storage, noRunner, repo, plain, 'plans', 'patch',
      [encodePlansPatch(variant('patch', ops))], { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));

    const after = await state(plain);
    const rows = decodeBeast2For(PlansType)(await readDatasetWhole(storage, repo, after.primary)) as Map<string, { title: string }>;
    assert.strictEqual(rows.get('p-7')!.title, 'PATCHED');
    assert.strictEqual(rows.size, ROWS + 1);

    // The whole point: the new state IS the old one bar the segments the two
    // touched keys fell in.
    const was = await DatasetSegments.open(storage, repo, before.primary);
    const now = await DatasetSegments.open(storage, repo, after.primary);
    const moved = now.manifest!.entries.filter((e) => !was.manifest!.entries.some((o) => o.hash === e.hash));
    assert.ok(moved.length <= 2, `a two-key patch rewrote ${moved.length} segments`);
  });

  it('a patch on an indexed record runs the program and moves the index with it', async () => {
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' });
    const ops = new SortedMap<string, PlanOp>([
      ['p-7', variant('delete', seeded().get('p-7')!)],
    ], planKeys);
    const outcome = await recordMutate(storage, realRunner, repo, ws, 'plans', 'patch',
      [encodePlansPatch(variant('patch', ops))], { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));

    const after = await state(ws);
    const primary = await DatasetSegments.open(storage, repo, after.primary);
    const index = await DatasetSegments.open(storage, repo, after.indexes.get('by_status')!.manifest);
    assert.strictEqual(primary.elementCount, ROWS - 1);
    assert.strictEqual(index.elementCount, ROWS - 1, 'the index lost the entry with the row');
  });

  it('a stale patch is a conflict naming the key, and writes nothing', async () => {
    await recordMutate(storage, realRunner, repo, plain, 'plans', 'seed', [], { actor: 'cli:test' });
    const before = await storage.datasets.read(repo, plain, 'records/plans');
    const objectsBefore = (await storage.objects.list(repo)).sort();

    const ops = new SortedMap<string, PlanOp>([
      ['p-7', variant('delete', { status: 'ok', due: 7n, title: 'SOMETHING ELSE' })],
    ], planKeys);
    const watched = watchedStore(storage);
    const outcome = await recordMutate(watched.storage, noRunner, repo, plain, 'plans', 'patch',
      [encodePlansPatch(variant('patch', ops))], { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'conflict', JSON.stringify(outcome));
    assert.match((outcome as { detail?: string }).detail ?? '', /p-7/);
    assert.deepStrictEqual(await storage.datasets.read(repo, plain, 'records/plans'), before);
    // The patch is its own delta, which is made while it is applied: neither
    // it nor anything the apply made before it met the row that disagrees is
    // stored by an attempt that ends in a conflict (#1981).
    assert.deepStrictEqual(writesOf(watched.log), [], 'the store was asked to write no object');
    assert.deepStrictEqual((await storage.objects.list(repo)).sort(), objectsBefore, 'and holds what it held');
  });

  it('a stale update on an indexed record is a conflict naming the key, not a failed program', async () => {
    // The indexed door applies the patch inside the program, to learn where the
    // row's index entries move. A row that no longer matches the patch has to
    // come back as the conflict the unindexed door reports: a caller re-reads
    // and resubmits a conflict, and gives up on a failure.
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' });
    const before = await storage.datasets.read(repo, ws, 'records/plans');

    const ops = new SortedMap<string, PlanOp>([
      ['p-7', variant('update', variant('patch', {
        status: variant('unchanged', null),
        due: variant('unchanged', null),
        title: variant('replace', { before: 'SOMETHING ELSE', after: 'PATCHED' }),
      }))],
    ], planKeys);
    const watched = watchedStore(storage);
    const outcome = await recordMutate(watched.storage, watched.watch(realRunner), repo, ws, 'plans', 'patch',
      [encodePlansPatch(variant('patch', ops))], { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'conflict', JSON.stringify(outcome));
    assert.strictEqual((outcome as { detail?: string }).detail, 'update of "p-7", whose row no longer matches the patch');
    assert.deepStrictEqual(await storage.datasets.read(repo, ws, 'records/plans'), before, 'nothing was written');
    // What the attempt itself stored is what its program's run reads, the
    // task object and the argument, in their one batch: nothing after it.
    const own = writesOf(watched.log).filter((write) => !write.unit);
    assert.deepStrictEqual(own.map((write) => write.kind).sort(), ['object', 'task'], 'the run\'s task object and its argument');
    assert.ok(oneBatch(...own), 'in one batch');
    assert.strictEqual(watched.log.some((event) => event.event === 'ref'), false, 'and no ref was written');
  });

  it('an edit that writes back what the record holds moves nothing', async () => {
    // A delta says what CHANGED. An `edit` body that sets a row to the value
    // already there changed nothing, so the record must land on the state it
    // was already in — the same primary, the same index, and a delta that
    // claims no row was updated.
    assert.strictEqual((await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' })).kind, 'committed');
    const retitle = (): Promise<MutationOutcome> => recordMutate(storage, realRunner, repo, ws, 'plans', 'retitle',
      [encodeBeast2For(StringType)('p-7')], { actor: 'cli:test' });
    assert.strictEqual((await retitle()).kind, 'committed');
    const before = await state(ws);

    // The same edit again: the row already reads RETITLED.
    assert.strictEqual((await retitle()).kind, 'committed');
    const after = await state(ws);

    assert.strictEqual(after.primary, before.primary, 'the record holds the state it already held');
    assert.strictEqual(after.indexes.get('by_status')!.manifest, before.indexes.get('by_status')!.manifest);
    const [head] = await recordHistory(storage, repo, ws, 'plans', { limit: 1 });
    assert.strictEqual(head!.commit.delta.type, 'some', 'the commit still records a delta');
    assert.deepStrictEqual(await summarizeDelta(storage, repo, head!.commit.delta.value), [],
      'and that delta names no target, because nothing changed');
  });

  it('a stale whole-state replace is a conflict too, not a program failure', async () => {
    // The other door to the same situation: an indexed record runs the
    // program, and a `replace` arm is the one the program checks itself. It
    // can only report that by failing, and a caller retries a conflict and
    // gives up on a failure — so what the two doors call a stale write has to
    // be the same thing.
    assert.strictEqual((await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' })).kind, 'committed');
    const before = await storage.datasets.read(repo, ws, 'records/plans');

    const stale = new SortedMap(
      [...seeded()].map(([key, row]) => [key, { ...row, title: 'NEVER COMMITTED' }] as [string, typeof row]), planKeys);
    const outcome = await recordMutate(storage, realRunner, repo, ws, 'plans', 'patch',
      [encodePlansPatch(variant('replace', { before: stale, after: new SortedMap(seeded(), planKeys) }))],
      { actor: 'cli:test' });

    assert.strictEqual(outcome.kind, 'conflict', JSON.stringify(outcome));
    assert.match((outcome as { detail?: string }).detail ?? '', /no longer holds/);
    assert.deepStrictEqual(await storage.datasets.read(repo, ws, 'records/plans'), before, 'nothing was written');
  });

  it('two patches on different keys both commit — the loser re-applies against fresher state', async () => {
    // The compare-and-swap loop is what makes a delta safe to retry: the
    // second writer's ops are re-applied to the state the first committed,
    // not to the one it read. Two keys, two commits, both changes present.
    assert.strictEqual((await recordMutate(storage, realRunner, repo, plain, 'plans', 'seed', [], { actor: 'cli:test' })).kind, 'committed');
    const rows = seeded();
    const retitle = (key: string, title: string): Promise<MutationOutcome> => recordMutate(
      storage, noRunner, repo, plain, 'plans', 'patch',
      [encodePlansPatch(variant('patch', new SortedMap<string, PlanOp>([
        [key, variant('update', variant('patch', {
          status: variant('unchanged', null),
          due: variant('unchanged', null),
          title: variant('replace', { before: rows.get(key)!.title, after: title }),
        }))],
      ], planKeys)))],
      { actor: 'cli:test' });

    const outcomes = await Promise.all([retitle('p-1', 'FIRST'), retitle('p-2', 'SECOND')]);
    assert.deepStrictEqual(outcomes.map((o) => o.kind), ['committed', 'committed'],
      JSON.stringify(outcomes));

    const after = await state(plain);
    const held = decodeBeast2For(PlansType)(await readDatasetWhole(storage, repo, after.primary)) as Map<string, { title: string }>;
    assert.strictEqual(held.get('p-1')!.title, 'FIRST');
    assert.strictEqual(held.get('p-2')!.title, 'SECOND', 'neither write was lost');
    assert.strictEqual((await recordHistory(storage, repo, plain, 'plans')).length, 4,
      'one unbroken chain: $init, seed, and a commit per patch — no fork');
  });

  it('an indexed record reads back through the ordinary dataset door', async () => {
    // A record that declares an index stores a `$record` state naming the
    // primary and every index. Every read door must still answer with the
    // ROWS — otherwise declaring an index silently changes what `e3 get`, a
    // page and a task input see.
    const plansPath: TreePath = [variant('field', 'records'), variant('field', 'plans')];
    for (const workspace of [ws, plain]) {
      assert.strictEqual((await recordMutate(storage, realRunner, repo, workspace, 'plans', 'seed', [], { actor: 'cli:test' })).kind, 'committed');
      const rows = await workspaceGetDataset(storage, repo, workspace, plansPath) as Map<string, { title: string }>;
      assert.strictEqual(rows.size, ROWS, `the ${workspace} record reads as its rows`);
      assert.strictEqual(rows.get('p-7')!.title, 'Plan 7');
    }
    const indexed = await state(ws);
    assert.ok(indexed.indexes.has('by_status'), 'the indexed workspace really does hold an index');
  });

  it('describes each mutation\'s write form and each index\'s types, so a caller knows what its arguments mean and how to read an index', async () => {
    const signature = await recordDescribe(storage, repo, ws, 'plans');
    assert.deepStrictEqual(
      Object.fromEntries(signature!.mutations.map((m) => [m.name, m.form])),
      { seed: 'reduce', retitle: 'edit', patch: 'patch' });
    assert.deepStrictEqual(signature!.indexes.map(({ name, multi }) => [name, multi]), [['by_status', false]]);
    assert.ok(isTypeValueEqual(signature!.indexes[0]!.keyType, toEastTypeValue(StatusKeyType)), 'the index key\'s type');
    assert.ok(isTypeValueEqual(signature!.indexes[0]!.valueType, toEastTypeValue(StringType)), 'the covering projection\'s type');
    assert.deepStrictEqual((await recordDescribe(storage, repo, plain, 'plans'))!.indexes, [], 'a record that declares none names none');
  });

  it('keeps every object a commit names — the delta included — reachable through gc', async () => {
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' });
    await recordMutate(storage, realRunner, repo, ws, 'plans', 'retitle',
      [encodeBeast2For(StringType)('p-7')], { actor: 'cli:test' });
    const [head] = await recordHistory(storage, repo, ws, 'plans', { limit: 1 });
    assert.strictEqual(head!.commit.delta.type, 'some');

    await repoGc(storage, repo, { minAge: 0 });
    assert.strictEqual((await repoGc(storage, repo, { minAge: 0 })).deletedObjects, 0,
      'a second sweep takes nothing: what is left is the record\'s own closure');
    const delta = await DatasetSegments.open(storage, repo, head!.commit.delta.value);
    for (const segment of delta.manifest!.entries) await storage.objects.read(repo, segment.hash);
  });

  // A store whose writes are round trips is waited on once for everything a
  // mutation makes after its program has run: one ordered batch, each object
  // after those it names, before the ref names its commit (#1981), where each
  // wave of them was a batch of its own (#1573). And every record write is
  // stored crash-safely: every object before the ref names it, and a manifest
  // after the segments it names (#1088).

  it('a patch stores everything it makes in one ordered batch — its delta, the new state, its tuple, and the commit last — and reads back nothing it wrote', async () => {
    assert.strictEqual((await recordMutate(storage, realRunner, repo, plain, 'plans', 'seed', [], { actor: 'cli:test' })).kind, 'committed');
    const watched = watchedStore(storage);
    const outcome = await recordMutate(watched.storage, noRunner, repo, plain, 'plans', 'patch',
      [encodePlansPatch(variant('patch', new SortedMap<string, PlanOp>([
        ['p-7', variant('update', variant('patch', {
          status: variant('unchanged', null),
          due: variant('unchanged', null),
          title: variant('replace', { before: 'Plan 7', after: 'PATCHED' }),
        }))],
      ], planKeys)))],
      { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));

    // The patch runs no program, so the one batch is its only write: the
    // delta is made while it is applied from the entries in hand, and neither
    // waits on the store.
    const writes = await assertSafelyStored(storage, repo, watched.log);
    assert.strictEqual(ownBatches(writes), 1, 'the store is asked to write once');
    const commit = writeOf(writes, 'commit');
    const batch = orderedBatchOf(writes, commit.batch);
    assert.strictEqual(batch.length, writes.length, 'an ordered batch of every object the patch made');
    assert.strictEqual(batch.at(-1), commit, 'the commit, which names the rest, is given last');
    assert.ok(oneOrderedBatch(writeOf(writes, 'args'), commit), 'after the arguments\' tuple');
    const [head] = await recordHistory(storage, repo, plain, 'plans', { limit: 1 });
    assert.strictEqual(head!.hash, commit.hash);
    const delta = head!.commit.delta;
    assert.ok(delta.type === 'some', 'the commit names the delta');
    for (const named of [head!.commit.state, delta.value]) {
      const manifest = batch.find((write) => write.hash === named);
      assert.ok(manifest?.kind === 'manifest', `the manifest ${named.slice(0, 8)} the commit names is of the batch`);
    }
  });

  it('an edit stores its run\'s task object and argument in one batch, then everything it makes of the run\'s delta in one ordered batch: the manifests, then the state, its tuple and the commit', async () => {
    assert.strictEqual((await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' })).kind, 'committed');
    const watched = watchedStore(storage);
    const key = encodeBeast2For(StringType)('p-7');
    const outcome = await recordMutate(watched.storage, watched.watch(realRunner), repo, ws, 'plans', 'retitle', [key], { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));

    const writes = await assertSafelyStored(storage, repo, watched.log);
    const task = writeOf(writes, 'task');
    const argument = writes.find((write) => write.hash === sha256Hex(key) && !write.unit);
    assert.ok(argument !== undefined && oneBatch(task, argument), 'the run\'s task object and its argument are stored in one batch');
    const [state, tuple, commit] = ['state', 'args', 'commit'].map((kind) => writeOf(writes, kind));
    assert.ok(oneOrderedBatch(state!, tuple!, commit!), 'the state, the arguments\' tuple and the commit are stored in one ordered batch, the commit after what it names');
    // The state names the primary and the index, whose manifests the apply
    // made: they are of the same batch, before the state.
    const held = await readRecordState(storage, repo, state!.hash);
    if (held.kind === 'composite') throw new Error('expected plain record state');
    for (const named of [held.primary, held.indexes.get('by_status')!.manifest]) {
      const manifest = writes.find((write) => write.hash === named && !write.unit);
      assert.ok(manifest !== undefined && oneOrderedBatch(manifest, state!), `the manifest ${named.slice(0, 8)} is given before the state that names it`);
    }
    assert.strictEqual(ownBatches(writes), 2, 'and the edit itself stores nothing else: the program\'s batch, then the one ordered batch');
    assert.ok(task.end < writes.find((write) => write.batch === commit!.batch)!.start, 'the ordered batch is begun once the program\'s is stored');
  });

  it('a reindex stores its state and commit in one batch', async () => {
    assert.strictEqual((await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' })).kind, 'committed');
    const watched = watchedStore(storage);
    const outcome = await recordReindex(watched.storage, watched.watch(realRunner), repo, ws, 'plans', { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));

    const writes = await assertSafelyStored(storage, repo, watched.log);
    assert.ok(oneBatch(writeOf(writes, 'state'), writeOf(writes, 'commit')), 'the state and the commit are stored in one batch');
  });

  it('a system commit stores its state, arguments and commit in one batch', async () => {
    assert.strictEqual((await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' })).kind, 'committed');
    const [seeded] = await recordHistory(storage, repo, ws, 'plans', { limit: 1 });
    assert.strictEqual((await recordMutate(storage, realRunner, repo, ws, 'plans', 'retitle',
      [encodeBeast2For(StringType)('p-7')], { actor: 'cli:test' })).kind, 'committed');
    const watched = watchedStore(storage);
    const outcome = await recordSystemCommit(watched.storage, watched.watch(realRunner), repo, ws, 'plans', {
      name: '$rollback', target: { commit: seeded!.hash }, actor: 'cli:test', args: [encodeBeast2For(StringType)('backup 1')],
    });
    assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));

    const writes = await assertSafelyStored(storage, repo, watched.log);
    const [state, tuple, commit] = ['state', 'args', 'commit'].map((kind) => writeOf(writes, kind));
    assert.ok(oneBatch(state!, tuple!, commit!), 'the state, the arguments\' tuple and the commit are stored in one batch');
  });

  it('a deploy\'s index commit stores its state and commit in one batch', async () => {
    assert.strictEqual((await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' })).kind, 'committed');
    const ref = await storage.datasets.read(repo, ws, 'records/plans');
    assert.ok(ref && ref.type === 'value');
    const held = await readRecordState(storage, repo, ref.value.hash);
    if (held.kind === 'composite') throw new Error('expected plain record state');
    const watched = watchedStore(storage);
    await commitDeployIndexes(watched.storage, repo, ws,
      [{ path: 'records/plans', state: ref.value.hash, primary: held.primary, indexes: held.indexes }]);

    const writes = await assertSafelyStored(storage, repo, watched.log);
    assert.ok(oneBatch(writeOf(writes, 'state'), writeOf(writes, 'commit')), 'the state and the commit are stored in one batch');
  });

  it('a deploy\'s index commit refuses a store that names an object of its batch otherwise than by its content\'s hash, and writes no ref naming it (#1088)', async () => {
    // A commit that stores its own batch, where a mutation's is stored with
    // everything the mutation made: the same refusal, of the batch it stores.
    assert.strictEqual((await recordMutate(storage, realRunner, repo, ws, 'plans', 'seed', [], { actor: 'cli:test' })).kind, 'committed');
    const ref = await storage.datasets.read(repo, ws, 'records/plans');
    assert.ok(ref && ref.type === 'value');
    const held = await readRecordState(storage, repo, ref.value.hash);
    if (held.kind === 'composite') throw new Error('expected plain record state');

    const objects = storage.objects;
    const writeMany = objects.writeMany.bind(objects);
    let state = '';
    objects.writeMany = async (r: string, batch: readonly Uint8Array[]) => {
      const hashes = await writeMany(r, batch);
      return hashes.map((hash, i) => {
        if (objectKind(batch[i]!) !== 'state') return hash;
        state = hash;
        return 'f'.repeat(64);
      });
    };
    try {
      await assert.rejects(
        commitDeployIndexes(storage, repo, ws, [{ path: 'records/plans', state: ref.value.hash, primary: held.primary, indexes: held.indexes }]),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.strictEqual(err.message, `the store named an object ${'f'.repeat(64)}, whose content's hash is ${state}`);
          return true;
        });
    } finally {
      objects.writeMany = writeMany;
    }
    assert.deepStrictEqual(await storage.datasets.read(repo, ws, 'records/plans'), ref, 'the record\'s ref is as it was');
  });
});

/**
 * Three runtimes, one delta.
 *
 * A mutation runs on the runner its author chose, and the engine applies what
 * it emits — so the three runtimes must agree, byte for byte, on what a write
 * changed. They cannot be checked by comparing programs: what has to match is
 * the RESULT, so this deploys the same record to a workspace per runtime,
 * applies the same writes, and compares the state hashes. Anything that
 * diverges — an emit sink that orders differently, a patch builtin that
 * produces a different op, a segment cut elsewhere — shows up as one hash.
 *
 * Compares every runtime installed, and skips with fewer than two. CI has all
 * three on Linux and macOS, and east-node and east-py on Windows, where it
 * builds no east-c.
 */
describe('the mutation delta — cross-runtime parity', () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;
  const ROWS = 400n;

  // A real TaskRunner: an index build and a mutation run as ordinary task
  // executions.
  let realRunner: TaskRunner;

  /** The runtimes to compare — east-node, and east-c and east-py where installed — and why their parity skips with fewer than two. */
  const { runtimes, missing } = stockRunners();

  beforeEach(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    realRunner = new LocalTaskRunner(repo);
    if (missing) return;

    for (const { ws, runner } of runtimes) {
      const plans = e3.record('plans', PlansType, {
        initial: new Map(),
        indexes: (index) => ({
          by_status: index.key(East.function([StringType, PlanRowType], StatusKeyType, ($, _k, v) => ({ status: v.status, due: v.due })), {
            value: East.function([StringType, PlanRowType], StringType, ($, _k, v) => v.title),
            ...runner,
          }),
        }),
        mutations: (mutation) => ({
          seed: mutation.reduce(East.function([PlansType], PlansType, ($, _state) => {
            const out = $.let(new Map(), PlansType);
            $.for(East.Array.range(0n, ROWS), ($, i) => {
              const status = $.let('ok');
              $.if(East.equal(i.remainder(3n), 0n), ($) => {
                $.assign(status, 'late');
              });
              $(out.insert(East.str`p-${i}`, { status, due: i, title: East.str`Plan ${i}` }));
            });
            return out;
          }), runner),
          retitle: mutation.edit(East.function([PlansType, StringType, e3.mutation.editType(PlansType)], NullType, ($, state, key, edit) => {
            const row = $.let(state.get(key));
            $(edit.set(key, { status: 'late', due: row.due, title: 'RETITLED' }));
          }), runner),
          drop: mutation.edit(East.function([PlansType, StringType, e3.mutation.editType(PlansType)], NullType, ($, _state, key, edit) => {
            $(edit.delete(key));
          }), runner),
          patch: mutation.patch(runner),
        }),
      });
      const pkg = e3.package(`parity-${ws}`, '1.0.0', plans);
      const zip = join(tempDir, `parity-${ws}.zip`);
      await e3.export(pkg, zip);
      await packageImport(storage, repo, zip);
      await workspaceCreate(storage, repo, ws);
      await workspaceDeploy(storage, repo, ws, `parity-${ws}`, '1.0.0', { runner: realRunner });
    }
  });

  afterEach(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  it('every runtime writes the same state, hash for hash', { skip: missing }, async () => {
    const hashes: Array<{ ws: string; primary: string; index: string }> = [];
    for (const { ws } of runtimes) {
      for (const [mutation, args] of [
        ['seed', []],
        ['retitle', [encodeBeast2For(StringType)('p-7')]],
        ['patch', [encodeBeast2For(PatchType(PlansType))(variant('patch', new SortedMap<string, PlanOp>([
          ['p-zzz', variant('insert', { status: 'late', due: 9_999n, title: 'New' })],
        ], compareFor(StringType))))]],
      ] as const) {
        const outcome = await recordMutate(storage, realRunner, repo, ws, 'plans', mutation, [...args], { actor: 'cli:test' });
        assert.strictEqual(outcome.kind, 'committed', `${ws}/${mutation}: ${JSON.stringify(outcome)}`);
      }
      const ref = await storage.datasets.read(repo, ws, 'records/plans');
      assert.ok(ref && ref.type === 'value');
      const state = await readRecordState(storage, repo, ref.value.hash);
      if (state.kind === 'composite') throw new Error('expected plain record state');
      hashes.push({ ws, primary: state.primary, index: state.indexes.get('by_status')!.manifest });
    }
    for (const seen of hashes.slice(1)) {
      assert.strictEqual(seen.primary, hashes[0]!.primary, `${seen.ws} disagrees with ${hashes[0]!.ws} on the record`);
      assert.strictEqual(seen.index, hashes[0]!.index, `${seen.ws} disagrees with ${hashes[0]!.ws} on the index`);
    }
  });

  it('every runtime skips a no-op write and refuses a stale one, in the same words', { skip: missing }, async () => {
    // Both happen INSIDE the generated program, so each runtime evaluates them
    // for itself: a `set` of the value already held must emit nothing, and a
    // stale write must come back as a conflict naming what disagreed — the
    // delta's conflict entry, in the words that runtime's program wrote.
    const words: Array<{ ws: string; stale: string; missing: string; update: string }> = [];
    for (const { ws } of runtimes) {
      const mutate = (mutation: string, args: Uint8Array[]): Promise<MutationOutcome> =>
        recordMutate(storage, realRunner, repo, ws, 'plans', mutation, args, { actor: 'cli:test' });
      const held = async (): Promise<{ primary: string; index: string }> => {
        const ref = await storage.datasets.read(repo, ws, 'records/plans');
        assert.ok(ref && ref.type === 'value');
        const state = await readRecordState(storage, repo, ref.value.hash);
        if (state.kind === 'composite') throw new Error('expected plain record state');
        return { primary: state.primary, index: state.indexes.get('by_status')!.manifest };
      };

      assert.strictEqual((await mutate('seed', [])).kind, 'committed');
      assert.strictEqual((await mutate('retitle', [encodeBeast2For(StringType)('p-7')])).kind, 'committed');
      const before = await held();
      // The same edit again: the row already reads RETITLED.
      assert.strictEqual((await mutate('retitle', [encodeBeast2For(StringType)('p-7')])).kind, 'committed');
      assert.deepStrictEqual(await held(), before, `${ws}: writing back the held row moved the record`);
      const [head] = await recordHistory(storage, repo, ws, 'plans', { limit: 1 });
      assert.strictEqual(head!.commit.delta.type, 'some');
      assert.deepStrictEqual(
        await summarizeDelta(storage, repo, head!.commit.delta.type === 'some' ? head!.commit.delta.value : ''), [],
        `${ws}: a no-op edit's delta names a target`);

      // A replace whose `before` is not the record, and a delete of a key the
      // record never held: both refused by the program, both conflicts.
      const stale = await mutate('patch', [encodeBeast2For(PatchType(PlansType))(variant('replace', {
        before: new SortedMap<string, { status: string; due: bigint; title: string }>([], compareFor(StringType)),
        after: new SortedMap<string, { status: string; due: bigint; title: string }>([], compareFor(StringType)),
      }))]);
      assert.strictEqual(stale.kind, 'conflict', `${ws}/stale replace: ${JSON.stringify(stale)}`);
      const missing = await mutate('drop', [encodeBeast2For(StringType)('p-nope')]);
      assert.strictEqual(missing.kind, 'conflict', `${ws}/missing delete: ${JSON.stringify(missing)}`);
      // An update whose row has moved on: each runtime's own apply refuses it
      // in its own words, and the program must still say it the one way.
      const update = await mutate('patch', [encodeBeast2For(PatchType(PlansType))(variant('patch', new SortedMap<string, PlanOp>([
        ['p-7', variant('update', variant('patch', {
          status: variant('unchanged', null),
          due: variant('unchanged', null),
          title: variant('replace', { before: 'NOT THE TITLE', after: 'PATCHED' }),
        }))],
      ], compareFor(StringType))))]);
      assert.strictEqual(update.kind, 'conflict', `${ws}/stale update: ${JSON.stringify(update)}`);
      words.push({
        ws,
        stale: (stale as { detail?: string }).detail ?? '',
        missing: (missing as { detail?: string }).detail ?? '',
        update: (update as { detail?: string }).detail ?? '',
      });
    }
    assert.match(words[0]!.stale, /^the patch replaces a state the record no longer holds$/);
    assert.match(words[0]!.missing, /^delete of "p-nope", which the record does not hold$/);
    assert.match(words[0]!.update, /^update of "p-7", whose row no longer matches the patch$/);
    for (const seen of words.slice(1)) {
      assert.deepStrictEqual(
        { stale: seen.stale, missing: seen.missing, update: seen.update },
        { stale: words[0]!.stale, missing: words[0]!.missing, update: words[0]!.update },
        `${seen.ws} words a refusal differently from ${words[0]!.ws}`);
    }
  });
});
