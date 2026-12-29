/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a program emitted applied in its execution with every file in memory
 * (`applyInMemory`, #1990): what a browser's runner and the simulator's share.
 *
 * Each case is a mutation's delta and the collections it is applied to, or one
 * collection's operations, and what it comes to is held to what the same changes
 * come to on whole values (`verify/delta-model.ts`). The unit's host takes the
 * bytes it is given, as one that moves them to a worker does, so a file
 * something else still holds is found emptied.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import {
  DictType, InMemoryUnitIO, IntegerType, NullType, SortedMap, StringType, StructType,
  compareFor, decodeCollectionManifest, dictPatchOpsType, encodeBeast2For, executeUnit, none, toEastTypeValue, variant, type EastType, type Unit,
} from '@elaraai/east';
import {
  DELTA_CONFLICT, RecordIndexObjectType, RecordSummaryTotalsType, TASK_OBJECT_KIND, encodeDatasetBlob, mutationDeltaType,
  type DeltaTarget, type TaskObject,
} from '@elaraai/e3-types';
import { planLaunch } from '../record-launch.js';
import { SEAM_READ_AHEAD } from '../store-collection.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { LocalStorage } from '../storage/local/index.js';
import { createTestRepo, removeTestRepo } from '../test-helpers.js';
import { datasetWrite } from '../trees.js';
import { modelApplied, modelPatched } from '../verify/delta-model.js';
import type { MutationApply, MutationTargets } from './interfaces.js';
import { outputPatchOf } from './output-patch.js';
import { applyInMemory, type MemoryPatchHost, type MemoryPatched, type ProgramInMemory } from './patch-memory.js';
import { UNIT_EMITTED_FILE } from './unit-forms.js';

const RowsType = DictType(IntegerType, IntegerType);
const PressType = StructType({ press: StringType });
const LoadKeyType = StructType({ ik: PressType, k: NullType });
const LoadType = DictType(LoadKeyType, RecordSummaryTotalsType);
const TARGETS: DeltaTarget[] = [
  { name: 'primary', keyType: IntegerType, collectionType: RowsType },
  { name: 'run_load', keyType: LoadKeyType, collectionType: LoadType, summary: true },
];
const DeltaType = mutationDeltaType(TARGETS);

const N = 60_000;
const valueOf = (i: number): bigint => BigInt(i % 9);
const loadKey = (i: number) => ({ ik: { press: `P-${String(i).padStart(5, '0')}` }, k: null });
const add = (count: bigint) => variant('add', { count, ms: 0n });

/** An entry of a delta: its target, its key and its op. */
type Entry = [target: string, key: unknown, op: unknown];

const removed = (i: number): Entry => ['primary', BigInt(i), variant('delete', valueOf(i))];
const inserted = (i: number): Entry => ['primary', BigInt(i), variant('insert', 1n)];

describe('what a program emitted, applied in memory', () => {
  let repo: string;
  let storage: LocalStorage;
  let targets: Extract<MutationTargets, { kind: 'plain' }>;
  /** Where each segment of `primary` starts, and its hash. */
  let segments: Array<{ first: number; count: number; hash: string }>;

  before(async () => {
    repo = createTestRepo();
    storage = new LocalStorage(dirname(repo));
    const primary = await datasetWrite(storage, repo, sorted(IntegerType, Array.from({ length: N }, (_, i) => [BigInt(i), valueOf(i)])), RowsType);
    const load = await datasetWrite(storage, repo, sorted(LoadKeyType, Array.from({ length: 4_000 }, (_, i) => [loadKey(i), { count: 3n, ms: 0n }])), LoadType);
    const object = await storage.objects.write(repo, encodeBeast2For(RecordIndexObjectType)({
      keyIr: 'a'.repeat(64), multi: false, valueIr: none, keyType: toEastTypeValue(PressType), valueType: toEastTypeValue(RecordSummaryTotalsType),
      buildIr: 'b'.repeat(64), runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }), form: variant('summary', { mergeIr: 'c'.repeat(64) }),
    }));
    targets = { kind: 'plain', targets: new Map([['primary', primary], ['run_load', load]]), indexes: new Map([['run_load', object]]) };
    let first = 0;
    segments = decodeCollectionManifest(await storage.objects.read(repo, primary)).entries.map((entry) => {
      const at = { first, count: Number(entry.count), hash: entry.hash };
      first += at.count;
      return at;
    });
    assert.ok(segments.length > 40, `${segments.length} segments`);
  });
  after(() => removeTestRepo(repo));

  const sorted = (type: EastType, entries: Iterable<[unknown, unknown]>): SortedMap<unknown, unknown> =>
    new SortedMap(entries, compareFor(toEastTypeValue(type)) as (a: unknown, b: unknown) => -1 | 0 | 1);

  /** Stores a delta. */
  async function deltaOf(entries: Entry[]): Promise<string> {
    const held = sorted(DeltaType.key, entries.map(([target, key, op]): [unknown, unknown] => [variant(target, key), variant(target, op)]));
    return storage.objects.write(repo, await encodeDatasetBlob(DeltaType, held, (objects) => storage.objects.writeMany(repo, objects)));
  }

  /** A program that has run and left a delta in memory. */
  async function programLeft(delta: string): Promise<ProgramInMemory> {
    const unit: Unit = {
      work: variant('run', { program: 'program.beast2', inputs: [], output: variant('dict', { dir: 'output', merge: none }), decode: variant('lazy', null) }),
      platforms: [], threads: 1n, fetch: false, result: 'result.beast2',
    };
    const manifest = await storage.objects.read(repo, delta);
    const files = new Map([['output/0.beast2', manifest]]);
    for (const { hash } of decodeCollectionManifest(manifest).entries) files.set(`output/0.beast2.segments/${hash}.beast2`, await storage.objects.read(repo, hash));
    return { unit, files };
  }

  /** Files taken as a worker may take them: whoever gave them holds their bytes
   *  no longer, and finds nothing there. */
  function moved(files: ReadonlyMap<string, Uint8Array>): ReadonlyMap<string, Uint8Array> {
    const taken = new Map([...files].map(([file, bytes]) => [file, new Uint8Array(bytes)]));
    for (const bytes of files.values()) bytes.fill(0);
    return taken;
  }

  /** A host that runs the unit here: what it was given, and what it noted. */
  function hosting(run?: MemoryPatchHost<string>['run']) {
    const given: string[][] = [];
    const notes: string[] = [];
    const host: MemoryPatchHost<string> = {
      run: async (unit, files) => {
        given.push([...files.keys()].sort());
        if (run !== undefined) return run(unit, files);
        const io = new InMemoryUnitIO(moved(files));
        const { outcome } = await executeUnit(unit, io, { platforms: () => [] });
        return { outcome, files: io.files };
      },
      note: (line) => {
        notes.push(line);
        return Promise.resolve();
      },
    };
    return { host, given, notes };
  }

  /** The storage, with some of its objects' members in place of its own. */
  function withObjects(members: Partial<StorageBackend['objects']>): StorageBackend {
    const objects = Object.create(storage.objects, Object.fromEntries(Object.entries(members).map(([name, value]) => [name, { value }]))) as StorageBackend['objects'];
    return Object.create(storage, { objects: { value: objects } }) as StorageBackend;
  }

  /** Applies what a mutation's program left to a record's collections. */
  const applying = (
    program: ProgramInMemory, host: MemoryPatchHost<string>, on: StorageBackend = storage, to: MutationTargets = targets,
  ): Promise<MemoryPatched<MutationApply, string>> => applyInMemory(on, repo, program, () => planLaunch(on, repo, to, UNIT_EMITTED_FILE), host);

  /** Applies a delta in its launch, and answers what the launch does. */
  async function launched(delta: string, host: MemoryPatchHost<string>, on: StorageBackend = storage): Promise<MutationApply> {
    const patched = await applying(await programLeft(delta), host, on);
    assert.ok('store' in patched);
    return patched.store();
  }

  /** What a delta must come to. */
  const modelled = (delta: string): Promise<MutationApply> => modelApplied(storage, repo, targets, delta);

  /** What the patch was applied to, as the log of a launch that failed says it. */
  const APPLIED = (): string => `job 0 is primary, ${targets.targets.get('primary')!}; job 1 is run_load, ${targets.targets.get('run_load')!}`;

  /** The segments of `primary` a unit was given, by their places. */
  const places = (given: readonly string[], base: string): number[] =>
    segments.flatMap(({ hash }, i) => given.includes(`${base}.segments/${hash}.beast2`) ? [i] : []);

  it('stores the manifests of the values after, given of a collection the segments its changes land in and those beside them', async () => {
    const at = segments[20]!;
    const last = segments.at(-1)!;
    for (const [entries, landed] of [
      [[removed(at.first + 5), ['run_load', loadKey(7), add(-1n)]], [20]],
      // A segment's first row: the segment before it is looked into
      [[removed(at.first)], [20]],
      [[removed(0)], [0]],
      [[inserted(N)], [segments.length - 1]],
      [[removed(at.first + 5), removed(segments[21]!.first + 5), removed(segments[30]!.first), removed(last.first + 1)], [20, 21, 30, segments.length - 1]],
    ] as Array<[Entry[], number[]]>) {
      const delta = await deltaOf(entries);
      const { host, given, notes } = hosting();
      assert.deepEqual(await launched(delta, host), await modelled(delta));
      assert.deepEqual(notes, []);
      assert.equal(given.length, 1, 'one unit, whatever it changes');
      const beside = new Set(landed.flatMap((i) => Array.from({ length: 2 + SEAM_READ_AHEAD }, (_, j) => i - 1 + j)).filter((i) => i >= 0 && i < segments.length));
      assert.deepEqual(places(given[0]!, 'base-0.beast2'), [...beside].sort((a, b) => a - b));
    }
  });

  it('reads of the store no segment it does not give the unit', async () => {
    const read: string[] = [];
    const { host, given } = hosting();
    const delta = await deltaOf([removed(segments[20]!.first + 5)]);
    await launched(delta, host, withObjects({ read: (at, hash) => { read.push(hash); return storage.objects.read(at, hash); } }));
    assert.deepEqual(segments.flatMap(({ hash }, i) => read.includes(hash) ? [i] : []), places(given[0]!, 'base-0.beast2'));
  });

  it('applies a summary\'s changes launch after launch, whatever becomes of the bytes a launch gave its unit', async () => {
    // The fold is one program this process keeps, and a worker is moved its files
    for (const press of [7, 8, 9]) {
      const delta = await deltaOf([['run_load', loadKey(press), add(-1n)]]);
      const { host, notes } = hosting();
      assert.deepEqual(await launched(delta, host), await modelled(delta));
      assert.deepEqual(notes, []);
    }
  });

  it('is run again with the segments its re-cut went on to, and more after them, until it ends', async () => {
    // Segment 5 emptied: the cut realigns four segments later
    const { first, count } = segments[5]!;
    const delta = await deltaOf(Array.from({ length: count }, (_, i) => removed(first + i)));
    const { host, given, notes } = hosting();
    assert.deepEqual(await launched(delta, host), await modelled(delta));
    assert.deepEqual(given.map((files) => places(files, 'base-0.beast2')), [[4, 5, 6, 7], [4, 5, 6, 7, 8, 9, 10, 11, 12]],
      'the one it asked for, and twice as many after it as it was given at first');
    assert.deepEqual(notes, [`the patch reads on past the segments it was given: running it again with base-0.beast2.segments/${segments[8]!.hash}.beast2 and those after`]);
  });

  it('gives a re-cut that goes on to the end every segment to it, in a few runs', async () => {
    // Segments emptied one after another, each run of them longer than the last
    // was given: the changes land in all but the ends
    const from = segments[2]!;
    const to = segments.at(-2)!;
    const delta = await deltaOf(Array.from({ length: to.first - from.first }, (_, i) => removed(from.first + i)));
    const { host, given } = hosting();
    assert.deepEqual(await launched(delta, host), await modelled(delta));
    assert.ok(given.length <= 3, `${given.length} runs`);
  });

  it('refuses as the model refuses, storing nothing', async () => {
    const stored: number[] = [];
    const counting = withObjects({ write: (at, bytes) => { stored.push(bytes.length); return storage.objects.write(at, bytes); } });
    for (const [refusal, entry] of [
      ['conflict', inserted(3)],
      ['integrity', ['run_load', loadKey(7), add(-9n)]],
    ] as Array<[string, Entry]>) {
      const delta = await deltaOf([entry]);
      const { host, notes } = hosting();
      const apply = await launched(delta, host, counting);
      assert.ok(apply.kind === 'refused' && apply.refusal === refusal, apply.kind);
      assert.deepEqual(apply, await modelled(delta));
      assert.deepEqual(notes, []);
    }
    assert.deepEqual(stored, []);
  });

  it('reads no collection for a delta that changes nothing, and refuses one its program refused', async () => {
    const { host, given, notes } = hosting();
    const nothing: MutationApply = { kind: 'applied', written: { kind: 'plain', targets: new Map() } };
    assert.deepEqual(await launched(await deltaOf([]), host), nothing);
    assert.deepEqual(given, [['fold-0.beast2', 'output/0.beast2']], 'the unit is given the delta and the fold, and no collection');
    assert.deepEqual(await launched(await deltaOf([[DELTA_CONFLICT, 'row 3 is not as it was read', null], removed(3)]), host),
      { kind: 'refused', refusal: 'conflict', message: 'row 3 is not as it was read' });
    assert.deepEqual(notes, []);
  });

  it('fails the execution whose delta changes a collection the record does not hold, its log saying what the patch was applied to', async () => {
    const { host, given, notes } = hosting();
    const load = targets.targets.get('run_load')!;
    const patched = await applying(await programLeft(await deltaOf([removed(3)])), host, storage, { ...targets, targets: new Map([['run_load', load]]) });
    assert.deepEqual(patched, { failed: "patch: no job takes the delta's change under .primary 3", exitCode: 1 });
    assert.equal(given.length, 1, 'a unit that asked for no segment is not run again');
    assert.deepEqual(notes, [`the patch failed: job 0 is run_load, ${load}`]);
  });

  it('makes a task\'s output of its first input, and leaves that input for a program that emitted nothing', async () => {
    const base = targets.targets.get('primary')!;
    const task: TaskObject = {
      kind: TASK_OBJECT_KIND, body: variant('east', { program: 'a'.repeat(64), before: [] }), runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
      inputs: [{ path: [], index: none, source: none, partition: none }], output: { path: [], kind: variant('patch', { fold: none }) }, role: variant('data', null), environment: none,
    };
    const changed = async (operations: Array<[bigint, unknown]>) => {
      const ops = await datasetWrite(storage, repo, sorted(IntegerType, operations), DictType(IntegerType, dictPatchOpsType(IntegerType)));
      const program = await programLeft(ops);
      const { host, given, notes } = hosting();
      const patched = await applyInMemory(storage, repo, program, async () => (await outputPatchOf(storage, repo, task, [base]))!, host);
      return { patched, given, notes, model: await modelPatched(storage, repo, base, ops, false) };
    };

    const some = await changed([[BigInt(segments[20]!.first + 5), variant('delete', valueOf(segments[20]!.first + 5))], [BigInt(N), variant('insert', 1n)]]);
    assert.ok('store' in some.patched && 'manifest' in some.model);
    assert.equal(await some.patched.store(), some.model.manifest);
    assert.notEqual(some.model.manifest, base);
    assert.equal(some.given.length, 1);
    assert.ok(places(some.given[0]!, 'input-0.beast2').length < 8, 'the segments its changes land in, and those beside them');

    const nothing = await changed([]);
    assert.ok('store' in nothing.patched);
    assert.equal(await nothing.patched.store(), base);
    assert.deepEqual(places(nothing.given[0]!, 'input-0.beast2'), []);

    // Operations the collection refuses fail the execution, by the code a runner's process ends with for them
    const refused = await changed([[3n, variant('insert', 1n)]]);
    assert.ok('refused' in refused.model);
    assert.deepEqual(refused.patched, { failed: refused.model.refused, exitCode: 4 });
    assert.deepEqual(refused.notes, [`the patch failed: it changes the task's first input, ${base}`]);
    assert.deepEqual([...some.notes, ...nothing.notes], []);
  });

  it('fails the execution whose program left no file for the delta, whose collection does not read, or whose patch nothing could run, its log saying why where no unit does', async () => {
    const program = await programLeft(await deltaOf([removed(3)]));
    const failed = (host: MemoryPatchHost<string>, of: ProgramInMemory = program, on: StorageBackend = storage): Promise<unknown> => applying(of, host, on);

    const torn = hosting();
    assert.deepEqual(await failed(torn.host, { unit: program.unit, files: new Map() }), { failed: 'patch: job 0: no such file: output/0.beast2', exitCode: 1 });
    assert.deepEqual(torn.notes, [`the patch failed: ${APPLIED()}`]);
    const unread = hosting();
    const failing = withObjects({ read: (at, hash) => hash === segments[0]!.hash ? Promise.reject(new Error('the disk answered with an error')) : storage.objects.read(at, hash) });
    assert.deepEqual(await failed(unread.host, program, failing), { unrun: 'the disk answered with an error' });
    assert.equal(unread.given.length, 0);
    assert.deepEqual(unread.notes, [`the patch could not be run: the disk answered with an error; ${APPLIED()}`]);

    for (const run of [() => Promise.resolve({ unrun: 'the worker stopped' }), () => Promise.reject(new Error('the worker stopped'))]) {
      const { host, notes } = hosting(run);
      assert.deepEqual(await failed(host), { unrun: 'the worker stopped' });
      assert.deepEqual(notes, [`the patch could not be run: the worker stopped; ${APPLIED()}`]);
      assert.deepEqual(await failed({ ...host, note: () => Promise.reject(new Error('the log is gone')) }), { unrun: 'the worker stopped' });
    }

    // Before anything is planned, there is nothing it is applied to
    const { host, notes } = hosting();
    const unnamed: MutationTargets = { ...targets, indexes: new Map() };
    const why = "the record's state names no object for its index 'run_load'";
    assert.deepEqual(await applying(program, host, storage, unnamed), { unrun: why });
    assert.deepEqual(notes, [`the patch could not be run: ${why}`]);
  });

  it('ends with an execution that was stopped, and says nothing of its delta', async () => {
    const { host, notes } = hosting(() => Promise.resolve({ ended: 'aborted' }));
    assert.deepEqual(await applying(await programLeft(await deltaOf([removed(3)])), host), { ended: 'aborted' });
    assert.deepEqual(notes, []);
  });

  it('raises what its unit wrote and the store did not take, or that is not what its manifest names', async () => {
    const delta = await deltaOf([removed(3)]);
    await assert.rejects(launched(delta, hosting().host, withObjects({ write: () => Promise.reject(new Error('the disk is full')) })), /^Error: the disk is full$/);
    const tampered = hosting(async (unit, files) => {
      const io = new InMemoryUnitIO(files);
      const { outcome } = await executeUnit(unit, io, { platforms: () => [] });
      return { outcome, files: new Map([...io.files].map(([file, bytes]) => [file, file.startsWith('patched-0.beast2.segments/') ? new Uint8Array([...bytes, 0]) : bytes])) };
    });
    await assert.rejects(launched(delta, tampered.host), /^Error: the segment [0-9a-f]{64} of patched-0\.beast2 holds bytes whose hash is [0-9a-f]{64}$/);
    const lost = hosting(async (unit, files) => {
      const io = new InMemoryUnitIO(files);
      const { outcome } = await executeUnit(unit, io, { platforms: () => [] });
      return { outcome, files: new Map([...io.files].filter(([file]) => !file.startsWith('patched-0.beast2.segments/'))) };
    });
    await assert.rejects(launched(delta, lost.host), /names segment [0-9a-f]{8}, which it did not write and its base does not hold/);
  });
});
