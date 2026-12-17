/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A mutation's delta applied in its program's launch with every file in memory
 * (`applyInMemory`, #1990): what a browser's runner and the simulator's share.
 *
 * Each case is a delta and the collections it is applied to, and what the
 * launch answers is held to what the process answers for the same delta
 * (`applyDelta`). The unit's host takes the bytes it is given, as one that moves
 * them to a worker does, so a file something else still holds is found emptied.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import {
  DictType, InMemoryUnitIO, IntegerType, NullType, SortedMap, StringType, StructType,
  compareFor, decodeCollectionManifest, executeUnit, none, toEastTypeValue, variant, type EastType, type Unit,
} from '@elaraai/east';
import { DELTA_CONFLICT, RecordSummaryTotalsType, encodeDatasetBlob, mutationDeltaType, type DeltaTarget } from '@elaraai/e3-types';
import { SEAM_READ_AHEAD } from '../store-collection.js';
import { applyDelta } from '../record-apply.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { LocalStorage } from '../storage/local/index.js';
import { createTestRepo, removeTestRepo } from '../test-helpers.js';
import { datasetWrite } from '../trees.js';
import type { MutationApply, MutationTargets } from './interfaces.js';
import { applyInMemory, type MemoryPatchHost, type ProgramInMemory } from './mutation-memory.js';

const RowsType = DictType(IntegerType, IntegerType);
const LoadKeyType = StructType({ ik: StructType({ press: StringType }), k: NullType });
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

describe("a mutation's delta applied in its launch, in memory", () => {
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
    targets = { kind: 'plain', targets: new Map([['primary', primary], ['run_load', load]]) };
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

  /** A program that has run and left a delta, or nothing, in memory. */
  async function programLeft(delta: string | null): Promise<ProgramInMemory> {
    const unit: Unit = {
      work: variant('run', { program: 'program.beast2', inputs: [], output: variant('dict', { dir: 'output', merge: none }), decode: variant('lazy', null) }),
      platforms: [], threads: 1n, fetch: false, result: 'result.beast2',
    };
    if (delta === null) return { unit, runs: [], files: new Map() };
    const manifest = await storage.objects.read(repo, delta);
    const files = new Map([['output/0.beast2', manifest]]);
    for (const { hash } of decodeCollectionManifest(manifest).entries) files.set(`output/0.beast2.segments/${hash}.beast2`, await storage.objects.read(repo, hash));
    return { unit, runs: ['output/0.beast2'], files };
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

  /** Applies a delta in its launch, and answers what the launch does. */
  async function launched(delta: string | null, host: MemoryPatchHost<string>, on: StorageBackend = storage): Promise<MutationApply> {
    const patched = await applyInMemory(on, repo, await programLeft(delta), targets, host);
    assert.ok('store' in patched);
    return patched.store();
  }

  /** What the process leaves of a delta. */
  const processed = async (delta: string): Promise<MutationApply> =>
    ({ kind: 'applied', written: { kind: 'plain', targets: await applyDelta(storage, repo, new Map(targets.targets), delta) } });

  /** The segments of `primary` a unit was given, by their places. */
  const places = (given: readonly string[], base: string): number[] =>
    segments.flatMap(({ hash }, i) => given.includes(`${base}.segments/${hash}.beast2`) ? [i] : []);

  it('leaves the manifests the process leaves, given of a collection the segments its changes land in and those beside them', async () => {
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
      assert.deepEqual(await launched(delta, host), await processed(delta));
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
      assert.deepEqual(await launched(delta, host), await processed(delta));
      assert.deepEqual(notes, []);
    }
  });

  it('leaves a delta whose re-cut goes on past the segments it was given, and the process applies it', async () => {
    // Segment 5 emptied: the cut realigns four segments later
    const { first, count } = segments[5]!;
    const delta = await deltaOf(Array.from({ length: count }, (_, i) => removed(first + i)));
    const { host, given, notes } = hosting();
    const apply = await launched(delta, host);
    assert.deepEqual(places(given[0]!, 'base-0.beast2'), [4, 5, 6, 7]);
    assert.ok(apply.kind === 'left');
    assert.match(apply.why, new RegExp(`no such file: base-0\\.beast2\\.segments/${segments[8]!.hash}\\.beast2$`));
    assert.deepEqual(notes, [`the launch did not apply the delta, so e3 applies it in its own process: ${apply.why}`]);
    assert.equal((await processed(delta)).kind, 'applied');
  });

  it('refuses as the process refuses, storing nothing', async () => {
    const stored: number[] = [];
    const counting = withObjects({ write: (at, bytes) => { stored.push(bytes.length); return storage.objects.write(at, bytes); } });
    for (const [refusal, entry] of [
      ['conflict', inserted(3)],
      ['integrity', ['run_load', loadKey(7), add(-9n)]],
    ] as Array<[string, Entry]>) {
      const delta = await deltaOf([entry]);
      const { host, notes } = hosting();
      const message = await processed(delta).then(() => assert.fail('the process refuses it'), (err: Error) => err.message);
      assert.deepEqual(await launched(delta, host, counting), { kind: 'refused', refusal, message });
      assert.deepEqual(notes, []);
    }
    assert.deepEqual(stored, []);
  });

  it('runs no unit for a delta that changes nothing, that its program refused, or that cannot be routed', async () => {
    const { host, given, notes } = hosting();
    const nothing: MutationApply = { kind: 'applied', written: { kind: 'plain', targets: new Map() } };
    assert.deepEqual(await launched(null, host), nothing);
    assert.deepEqual(await launched(await deltaOf([]), host), nothing);
    assert.deepEqual(await launched(await deltaOf([[DELTA_CONFLICT, 'row 3 is not as it was read', null], removed(3)]), host),
      { kind: 'refused', refusal: 'conflict', message: 'row 3 is not as it was read' });
    assert.deepEqual(notes, []);

    const { kind, targets: held } = targets;
    const patched = await applyInMemory(storage, repo, await programLeft(await deltaOf([removed(3)])), { kind, targets: new Map([...held].filter(([name]) => name !== 'primary')) }, host);
    assert.ok('store' in patched);
    const apply = await patched.store();
    assert.ok(apply.kind === 'left');
    assert.match(apply.why, /names target 'primary', which this record does not hold/);
    assert.equal(notes.length, 1);
    assert.equal(given.length, 0);
  });

  it('leaves a delta whose program left no file for it, whose collection does not read, or whose unit nothing could run', async () => {
    const delta = await deltaOf([removed(3)]);
    const { unit, runs } = await programLeft(delta);
    const said = async (patched: Awaited<ReturnType<typeof applyInMemory<string>>>): Promise<MutationApply> => {
      assert.ok('store' in patched);
      return patched.store();
    };

    const torn = hosting();
    assert.deepEqual(await said(await applyInMemory(storage, repo, { unit, runs, files: new Map() }, targets, torn.host)), { kind: 'left', why: 'the unit wrote no output/0.beast2' });
    const unread = hosting();
    const failing = withObjects({ read: (at, hash) => hash === segments[0]!.hash ? Promise.reject(new Error('the disk answered with an error')) : storage.objects.read(at, hash) });
    assert.deepEqual(await launched(delta, unread.host, failing), { kind: 'left', why: 'the disk answered with an error' });
    assert.equal(torn.given.length + unread.given.length, 0);

    for (const run of [() => Promise.resolve({ unrun: 'the worker stopped' }), () => Promise.reject(new Error('the worker stopped'))]) {
      const { host, notes } = hosting(run);
      assert.deepEqual(await launched(delta, host), { kind: 'left', why: 'the worker stopped' });
      assert.deepEqual(notes, ['the launch did not apply the delta, so e3 applies it in its own process: the worker stopped']);
    }
  });

  it('ends with an execution that was stopped, and says nothing of its delta', async () => {
    const { host, notes } = hosting(() => Promise.resolve({ ended: 'aborted' }));
    assert.deepEqual(await applyInMemory(storage, repo, await programLeft(await deltaOf([removed(3)])), targets, host), { ended: 'aborted' });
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
