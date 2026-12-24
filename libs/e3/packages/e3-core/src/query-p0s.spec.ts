/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Regression tests for Layer 2 `e3-core` query, cache-isolation, path-error,
 * deflate-bomb, and record-history ownership fixes.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  ArrayType, Beast2LimitError, BlobType, DictType, IntegerType, NullType, PatchType, SortedMap, StringType, StructType, compareFor,
  encodeBeast2For, none, some, toEastTypeValue, variant,
} from '@elaraai/east';
import {
  MutationObjectType, PackageObjectType, RecordCommitType, RecordIndexObjectType, RecordObjectType, TaskObjectType, WorkspaceRecordType,
  indexCollectionType,
} from '@elaraai/e3-types';
import { DatasetSegments, readManifest, readRecordStateObject } from './dataset-open.js';
import { DatasetNotFoundError, DatasetPathError, DatasetTypeMismatchError, PayloadTooLargeError, RecordHistoryDepthError } from './errors.js';
import { hashMemo, storageIdOf, storageMemoKey } from './memo.js';
import { packageObjectRead } from './packages.js';
import { plainState, writeRecordState } from './record-state.js';
import {
  MAX_RECORD_ACTOR_BYTES, recordCommitArgs, recordCompact, recordDraftMutation, recordHistory, recordIndexNames, recordLayDraft,
  recordMutate, recordReindex, recordSystemCommit, resolveRecord, resolveRecordIndex,
} from './records.js';
import { InMemoryStorage, encodeInSegmentsOf, storeSegmentsOf } from './test-helpers.js';
import { taskObjectRead } from './tasks.js';
import {
  datasetWrite, workspaceGetDataset, workspaceGetDatasetHash, workspaceGetDatasetStatus, workspaceGetTree, workspaceListTree,
  workspaceResolveDataset, workspaceSetDatasetByHash, workspaceSetDatasetBytes,
} from './trees.js';

const REPO = 'query-p0s-repo';
const WS = 'main';
const PLANS_PATH = [variant('field', 'records'), variant('field', 'plans')];
const RowType = StructType({ due: IntegerType, title: StringType });
const PlansType = DictType(StringType, RowType);

/**
 * A String of one letter repeated, packed as small as deflate packs it: about
 * a thousandth. East's encoder packs for speed, to a hundred-and-sixtieth.
 */
function packedString(letters: number): Uint8Array {
  const varint = (value: number): number[] => (value < 0x80 ? [value] : [(value % 0x80) | 0x80, ...varint(Math.floor(value / 0x80))]);
  const short = Buffer.from(encodeBeast2For(StringType)('A'));
  // Its one frame, unpacked: the codec, both of its lengths, then its value
  const frame = Buffer.from([0, 2, 2, ...varint(1), 0x41]);
  const at = short.indexOf(frame);
  assert.ok(at > 0, 'the frame of a short String is where it is looked for');
  const value = Buffer.concat([Buffer.from(varint(letters)), Buffer.alloc(letters, 'A')]);
  const packed = deflateRawSync(value, { level: 9 });
  return new Uint8Array(Buffer.concat([short.subarray(0, at), Buffer.from([1, ...varint(value.length), ...varint(packed.length)]), packed, short.subarray(at + frame.length)]));
}

/** Seeds a workspace with one writable string input, one nested struct, and an indexed record. */
async function seedWorkspace(storage: InMemoryStorage, ws = WS): Promise<{ stateHash: string; primaryHash: string; pkgHash: string }> {
  if (!(await storage.repos.exists(REPO))) await storage.repos.create(REPO);
  const rows = new SortedMap<string, { due: bigint; title: string }>(
    Array.from({ length: 300 }, (_, i) => [`k-${String(i).padStart(4, '0')}`, { due: BigInt(i), title: `Row ${i}` }]),
    compareFor(StringType),
  );
  const primaryHash = await storeSegmentsOf(storage, REPO, encodeInSegmentsOf(PlansType, 25)(rows));
  const EntryType = StructType({ ik: IntegerType, k: StringType });
  const entries = new SortedMap<{ ik: bigint; k: string }, string>(
    [...rows].map(([k, r]) => [{ ik: r.due, k }, r.title]),
    compareFor(EntryType),
  );
  const indexA = await storeSegmentsOf(storage, REPO, encodeInSegmentsOf(indexCollectionType(StringType, IntegerType, StringType), 25)(entries));
  const indexB = await storeSegmentsOf(storage, REPO, encodeInSegmentsOf(indexCollectionType(StringType, IntegerType, StringType), 25)(entries));
  const decl = await storage.objects.write(REPO, encodeBeast2For(RecordIndexObjectType)({
    keyIr: '0'.repeat(64), multi: false, valueIr: some('0'.repeat(64)),
    keyType: toEastTypeValue(IntegerType), valueType: toEastTypeValue(StringType),
    buildIr: '0'.repeat(64), runner: variant('east_node', { platforms: [], decode: variant('lazy', null) }),
    form: variant('entries', null),
  }));
  const stateHash = await writeRecordState(storage, REPO, plainState(primaryHash, [
    ['by_due', { manifest: indexA, index: decl }],
    ['by_due_copy', { manifest: indexB, index: decl }],
  ]));
  const noteHash = await storage.objects.write(REPO, encodeBeast2For(StringType)('hello'));
  const structure = variant('struct', new Map([
    ['inputs', variant('struct', new Map([
      ['note', variant('value', { type: toEastTypeValue(StringType), writable: true })],
    ]))],
    ['records', variant('struct', new Map([
      ['plans', variant('value', { type: toEastTypeValue(PlansType), writable: false })],
    ]))],
  ]));
  const plansRecObj = await storage.objects.write(REPO, encodeBeast2For(RecordObjectType)({
    path: 'records/plans',
    mutations: new Map(),
    indexes: new Map([['by_due', decl], ['by_due_copy', decl]]),
    sources: new Map(),
    migrations: [],
  }));
  const pkgHash = await storage.objects.write(REPO, encodeBeast2For(PackageObjectType)({
    tasks: new Map(),
    data: {
      structure,
      refs: new Map([
        ['inputs/note', variant('value', { hash: noteHash, versions: new Map() })],
        ['records/plans', variant('value', { hash: stateHash, versions: new Map() })],
      ]),
    },
    functions: new Map(),
    records: new Map([['plans', plansRecObj]]),
    sources: new Map(),
  }));
  await storage.refs.workspaceWrite(REPO, ws, encodeBeast2For(WorkspaceRecordType)(some({
    packageName: 'test-pkg', packageVersion: '1.0.0', packageHash: pkgHash, deployedAt: new Date(0), currentRunId: none,
  })));
  await storage.datasets.write(REPO, ws, 'inputs/note', variant('value', { hash: noteHash, versions: new Map() }));
  await storage.datasets.write(REPO, ws, 'records/plans', variant('value', { hash: stateHash, versions: new Map() }));
  return { stateHash, primaryHash, pkgHash };
}

describe('memo LRU & storage backend isolation', () => {
  it('refreshes recency on get() and set() so recently used entries are not evicted', () => {
    const memo = hashMemo<number>(2);
    memo.set('a', 1);
    memo.set('b', 2);
    // Touch 'a' so 'b' becomes LRU
    assert.equal(memo.get('a'), 1);
    memo.set('c', 3);
    assert.equal(memo.get('a'), 1, 'recently read entry stays');
    assert.equal(memo.get('b'), undefined, 'least recently used entry was evicted');
    assert.equal(memo.get('c'), 3);
    // Re-setting existing key refreshes recency
    memo.set('a', 10);
    memo.set('d', 4);
    assert.equal(memo.get('a'), 10);
    assert.equal(memo.get('c'), undefined);

    // Zero-capacity memo retains nothing
    const empty = hashMemo<number>(0);
    empty.set('x', 1);
    assert.equal(empty.get('x'), undefined);
  });

  it('isolates package, task, manifest, storedSize, and resolveRecordIndex memos across distinct backends', async () => {
    const backendA = new InMemoryStorage();
    const backendB = new InMemoryStorage();
    await backendB.repos.create(REPO);
    const { stateHash, primaryHash, pkgHash } = await seedWorkspace(backendA);

    assert.notEqual(storageIdOf(backendA), storageIdOf(backendB));
    assert.notEqual(storageMemoKey(backendA, REPO, primaryHash), storageMemoKey(backendB, REPO, primaryHash));

    // Populate caches on backendA
    await packageObjectRead(backendA, REPO, pkgHash);
    const taskHash = await backendA.objects.write(REPO, encodeBeast2For(TaskObjectType)({
      kind: '$task',
      body: variant('east', { program: 'a'.repeat(64) }),
      runner: variant('east_node', { platforms: [], decode: variant('lazy', null) }),
      inputs: [],
      output: { path: [variant('field', 'tasks'), variant('field', 't'), variant('field', 'output')], kind: variant('value', null) },
      role: variant('data', null),
      environment: none,
    }));
    await taskObjectRead(backendA, REPO, taskHash);
    assert.notEqual(await readManifest(backendA, REPO, primaryHash), null);
    await resolveRecordIndex(backendA, REPO, WS, 'records/plans', stateHash, 'by_due');
    const statusA = await workspaceGetDatasetStatus(backendA, REPO, WS, PLANS_PATH);
    assert.equal(statusA.refType, 'value');

    // backendB does NOT hold any of those objects — it must fail instead of returning backendA's cached entries!
    await assert.rejects(packageObjectRead(backendB, REPO, pkgHash));
    await assert.rejects(taskObjectRead(backendB, REPO, taskHash));
    await assert.rejects(readManifest(backendB, REPO, primaryHash));
    await assert.rejects(resolveRecordIndex(backendB, REPO, WS, 'records/plans', stateHash, 'by_due'));
  });
});

describe('resolveRecordIndex memoization & in-flight deduplication', () => {
  it('deduplicates concurrent resolutions and shares primary manifest type reads across sibling indexes', async () => {
    const storage = new InMemoryStorage();
    const { stateHash, primaryHash } = await seedWorkspace(storage);

    const readCounts = new Map<string, number>();
    const origRead = storage.objects.read.bind(storage.objects);
    const origReadRange = storage.objects.readRange.bind(storage.objects);
    storage.objects.read = async (repo: string, hash: string) => {
      readCounts.set(hash, (readCounts.get(hash) ?? 0) + 1);
      await new Promise((r) => setImmediate(r));
      return origRead(repo, hash);
    };
    storage.objects.readRange = async (repo: string, hash: string, offset: number, length: number) => {
      readCounts.set(hash, (readCounts.get(hash) ?? 0) + 1);
      await new Promise((r) => setImmediate(r));
      return origReadRange(repo, hash, offset, length);
    };

    try {
      const concurrent = await Promise.all(
        Array.from({ length: 10 }, () => resolveRecordIndex(storage, REPO, WS, 'records/plans', stateHash, 'by_due')),
      );
      for (const r of concurrent) assert.equal(r, concurrent[0], 'all concurrent callers receive the same resolved object');
      assert.equal(readCounts.get(stateHash), 1, '$record object read once across 10 concurrent calls');
      assert.equal(readCounts.get(primaryHash), 1, 'primary manifest read once across 10 concurrent calls');

      // Repeated call hits LRU with zero object reads
      const cached = await resolveRecordIndex(storage, REPO, WS, 'records/plans', stateHash, 'by_due');
      assert.equal(cached, concurrent[0]);
      assert.equal(readCounts.get(stateHash), 1);

      // Resolving a second index on the same record reuses the cached primary manifest type!
      const second = await resolveRecordIndex(storage, REPO, WS, 'records/plans', stateHash, 'by_due_copy');
      assert.ok(second !== null);
      assert.ok(second.primary === primaryHash);
      assert.equal(readCounts.get(primaryHash), 1, 'primary manifest was not re-downloaded for sibling index');

      // Flooding with > 1,024 distinct nonexistent index names must NOT evict cached positive resolutions
      for (let i = 0; i < 1100; i++) {
        assert.equal(await resolveRecordIndex(storage, REPO, WS, 'records/plans', stateHash, `missing_${i}`), null);
      }
      const readsBeforeHit = readCounts.get(stateHash) ?? 0;
      const stillCached = await resolveRecordIndex(storage, REPO, WS, 'records/plans', stateHash, 'by_due');
      assert.equal(stillCached, concurrent[0], 'positive index resolution survived negative-lookup flood');
      assert.equal(readCounts.get(stateHash), readsBeforeHit, 'zero object reads on cached positive resolution');
    } finally {
      storage.objects.read = origRead;
      storage.objects.readRange = origReadRange;
    }
  });
});

describe('DatasetSegments synchronous fence & segmentFor helpers', () => {
  it('matches async fence/segmentFor and rejects out-of-bounds indices', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create(REPO);
    const rows = new SortedMap<string, bigint>(
      Array.from({ length: 120 }, (_, i) => [`k-${String(i).padStart(4, '0')}`, BigInt(i)]),
      compareFor(StringType),
    );
    const hash = await storeSegmentsOf(storage, REPO, encodeInSegmentsOf(DictType(StringType, IntegerType), 15)(rows));
    const segments = await DatasetSegments.open(storage, REPO, hash);
    assert.ok(segments !== null && segments.segmentCount === 8);

    for (let i = 0; i < segments.segmentCount; i++) {
      assert.equal(segments.fenceSync(i), await segments.fence(i));
    }
    assert.throws(() => segments.fenceSync(-1), /out of range/);
    assert.throws(() => segments.fenceSync(segments.segmentCount), /out of range/);
    assert.throws(() => segments.fenceSync(Number.NaN), /out of range/);
    assert.throws(() => segments.fenceSync(1.5), /out of range/);

    for (const key of ['k-0000', 'k-0014', 'k-0015', 'k-0077', 'k-0119', 'z-after', 'a-before']) {
      assert.equal(segments.segmentForSync(key), await segments.segmentFor(key));
    }
  });
});

describe('typed DatasetNotFoundError / DatasetPathError & non-collection payload limits', () => {
  it('throws DatasetNotFoundError on missing paths and DatasetPathError on tree/dataset mismatches', async () => {
    const storage = new InMemoryStorage();
    await seedWorkspace(storage);

    await assert.rejects(
      workspaceResolveDataset(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'missing')]),
      DatasetNotFoundError,
    );
    await assert.rejects(
      workspaceResolveDataset(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'note'), variant('field', 'deeper')]),
      DatasetNotFoundError,
    );
    await assert.rejects(
      workspaceGetTree(storage, REPO, WS, [variant('field', 'does_not_exist')]),
      DatasetNotFoundError,
    );
    await assert.rejects(
      workspaceListTree(storage, REPO, WS, [variant('field', 'does_not_exist')]),
      DatasetNotFoundError,
    );
    await assert.rejects(
      workspaceGetDatasetStatus(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'missing')]),
      DatasetNotFoundError,
    );

    // Root path / tree-vs-dataset mismatches throw DatasetPathError (mapped to 400 in API server)
    await assert.rejects(workspaceGetDataset(storage, REPO, WS, []), DatasetPathError);
    await assert.rejects(workspaceGetDatasetHash(storage, REPO, WS, []), DatasetPathError);
    await assert.rejects(workspaceSetDatasetByHash(storage, REPO, WS, [], '0'.repeat(64), new Map()), DatasetPathError);
    await assert.rejects(workspaceGetDataset(storage, REPO, WS, [variant('field', 'inputs')]), DatasetPathError);
    await assert.rejects(workspaceGetTree(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'note')]), DatasetPathError);
    await assert.rejects(workspaceListTree(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'note')]), DatasetPathError);
  });

  it('rejects compressed BEAST2 v5 deflate bombs on non-collection workspaceSetDatasetBytes with PayloadTooLargeError', async () => {
    const storage = new InMemoryStorage();
    await seedWorkspace(storage);

    // 70 MiB of repeated ASCII compresses to ~70 KiB on the wire, but declares > 64 MiB logical bytes!
    const bomb = encodeBeast2For(StringType)('A'.repeat(70 * 1024 * 1024));
    assert.ok(bomb.byteLength < 512 * 1024, `bomb should compress small on wire, got ${bomb.byteLength}`);

    await assert.rejects(
      workspaceSetDatasetBytes(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'note')], [bomb]),
      PayloadTooLargeError,
    );
  });
});

describe('recordHistory cursor ownership & validation', () => {
  /** Deploys one workspace with named records, each having a commit chain of `counts[name]` commits (newest-first). */
  async function deployRecords(storage: InMemoryStorage, ws: string, counts: Record<string, number>): Promise<Record<string, string[]>> {
    const chains: Record<string, string[]> = {};
    const recordMap = new Map<string, string>();
    const structFields = new Map<string, ReturnType<typeof variant<'value', { type: ReturnType<typeof toEastTypeValue>; writable: boolean }>>>();
    const refs = new Map<string, ReturnType<typeof variant<'value', { hash: string; versions: Map<string, string> }>>>();
    let salt = ws.charCodeAt(ws.length - 1) * 1000;
    for (const [name, count] of Object.entries(counts)) {
      const hashes: string[] = [];
      let parent: string | undefined;
      let latestState = '';
      for (let i = 0; i < count; i++) {
        latestState = await datasetWrite(storage, REPO, BigInt(++salt), IntegerType);
        const commitBytes = encodeBeast2For(RecordCommitType)({
          parent: parent === undefined ? none : some(parent),
          state: latestState,
          mutation: i === 0 ? '$init' : 'inc',
          actor: 'test',
          at: new Date(1000 + salt),
          delta: none,
          args: none,
        });
        const hash = await storage.objects.write(REPO, commitBytes);
        hashes.unshift(hash);
        parent = hash;
      }
      chains[name] = hashes;
      const recObjHash = await storage.objects.write(REPO, encodeBeast2For(RecordObjectType)({
        path: `records/${name}`,
        mutations: new Map(),
        indexes: new Map(),
        sources: new Map(),
        migrations: [],
      }));
      recordMap.set(name, recObjHash);
      structFields.set(name, variant('value', { type: toEastTypeValue(IntegerType), writable: false }));
      const ref = variant('value', { hash: latestState, versions: new Map([[`.records.${name}`, hashes[0]!]]) });
      refs.set(`records/${name}`, ref);
      await storage.datasets.write(REPO, ws, `records/${name}`, ref);
    }
    const pkgHash = await storage.objects.write(REPO, encodeBeast2For(PackageObjectType)({
      tasks: new Map(),
      data: { structure: variant('struct', new Map([['records', variant('struct', structFields)]])), refs },
      functions: new Map(),
      records: recordMap,
      sources: new Map(),
    }));
    await storage.refs.workspaceWrite(REPO, ws, encodeBeast2For(WorkspaceRecordType)(some({
      packageName: 'hist-pkg', packageVersion: '1.0.0', packageHash: pkgHash, deployedAt: new Date(0), currentRunId: none,
    })));
    return chains;
  }

  it('rejects foreign workspace/record commits and non-SHA-256 cursors while allowing valid paging', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create(REPO);
    const wsA = await deployRecords(storage, 'ws-a', { alpha: 4, beta: 3 });
    const wsB = await deployRecords(storage, 'ws-b', { alpha: 2 });

    // Normal paging works
    const page1 = await recordHistory(storage, REPO, 'ws-a', 'alpha', { limit: 2 });
    assert.deepEqual(page1.map((e) => e.hash), wsA.alpha!.slice(0, 2));
    const page2 = await recordHistory(storage, REPO, 'ws-a', 'alpha', { from: wsA.alpha![2]!, limit: 2 });
    assert.deepEqual(page2.map((e) => e.hash), wsA.alpha!.slice(2, 4));

    // Foreign record in same workspace is rejected
    assert.deepEqual(await recordHistory(storage, REPO, 'ws-a', 'alpha', { from: wsA.beta![0]! }), []);
    // Foreign workspace is rejected
    assert.deepEqual(await recordHistory(storage, REPO, 'ws-a', 'alpha', { from: wsB.alpha![0]! }), []);
    // Non-SHA-256 cursor is rejected without reading objects
    assert.deepEqual(await recordHistory(storage, REPO, 'ws-a', 'alpha', { from: 'not-a-sha256' }), []);

    // Bogus 64-hex hash NEVER reads or caches the target hash (eliminates large-object OOM & cross-workspace oracle)
    const touched: string[] = [];
    const origReadRange = storage.objects.readRange.bind(storage.objects);
    storage.objects.readRange = async (repo: string, hash: string, offset: number, length: number) => {
      touched.push(hash);
      return origReadRange(repo, hash, offset, length);
    };
    const bogusHash = 'f'.repeat(64);
    try {
      assert.deepEqual(await recordHistory(storage, REPO, 'ws-a', 'alpha', { from: bogusHash }), []);
      assert.equal(touched.includes(bogusHash), false, 'unverified bogus cursor is never read from object storage');
      assert.deepEqual(await recordHistory(storage, REPO, 'ws-a', 'alpha', { from: wsB.alpha![0]! }), []);
      assert.equal(touched.includes(wsB.alpha![0]!), false, 'foreign workspace commit is never read or cached');
    } finally {
      storage.objects.readRange = origReadRange;
    }

    // Exceeding maxVerifySteps throws RecordHistoryDepthError (not silent []) on a fresh uncached store,
    // while exact chain length == maxVerifySteps + 1 with a bogus cursor cleanly returns []
    const exactStorage = new InMemoryStorage();
    await exactStorage.repos.create(REPO);
    await deployRecords(exactStorage, 'ws-exact', { exact: 4 }); // 4 commits = 3 hops to genesis
    assert.deepEqual(
      await recordHistory(exactStorage, REPO, 'ws-exact', 'exact', { from: bogusHash, maxVerifySteps: 3 }),
      [],
      'bogus cursor on a chain of exact length maxSteps + 1 returns [] (chain ended at genesis)',
    );
    // NaN maxVerifySteps falls back to default cap instead of disabling bounds
    assert.deepEqual(
      await recordHistory(exactStorage, REPO, 'ws-exact', 'exact', { from: bogusHash, maxVerifySteps: Number.NaN }),
      [],
    );

    const depthStorage = new InMemoryStorage();
    await depthStorage.repos.create(REPO);
    const { deep } = await deployRecords(depthStorage, 'ws-cap', { deep: 10 });
    const touchedDepth: string[] = [];
    const origCapRange = depthStorage.objects.readRange.bind(depthStorage.objects);
    depthStorage.objects.readRange = async (repo: string, hash: string, offset: number, length: number) => {
      touchedDepth.push(hash);
      return origCapRange(repo, hash, offset, length);
    };
    try {
      // Fresh uncached store: deep[4] is 4 hops away (> maxVerifySteps = 3) -> throws RecordHistoryDepthError
      // and never reads deep[4] itself (only checks parents along hops 0..3 -> 4 reads).
      await assert.rejects(
        recordHistory(depthStorage, REPO, 'ws-cap', 'deep', { from: deep![4]!, maxVerifySteps: 3 }),
        (err: unknown) => err instanceof RecordHistoryDepthError && err.record === 'deep' && err.maxSteps === 3,
      );
      assert.equal(touchedDepth.includes(deep![4]!), false, 'must not read commit beyond maxVerifySteps');
      assert.equal(touchedDepth.length, 4, 'reads exactly head + 3 parents to confirm chain continues past cap');

      // At maxVerifySteps = 3, commit deep[3] (3 hops from head) is reachable
      const atBoundary = await recordHistory(depthStorage, REPO, 'ws-cap', 'deep', { from: deep![3]!, limit: 1, maxVerifySteps: 3 });
      assert.equal(atBoundary.length, 1);
      assert.equal(atBoundary[0]!.hash, deep![3]!);
    } finally {
      depthStorage.objects.readRange = origCapRange;
    }
  });

  it('verifies cursors past RECORD_COMMITS_KEPT (2048) via commitParents without thrashing storage', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create(REPO);
    const { deep } = await deployRecords(storage, 'ws-deep', { deep: 2200 });

    // First walk to commit #2150 warms commitParents (65,536-entry LRU)
    const first = await recordHistory(storage, REPO, 'ws-deep', 'deep', { from: deep![2150]!, limit: 5 });
    assert.deepEqual(first.map((e) => e.hash), deep!.slice(2150, 2155));

    // Subsequent walk to commit #2155 reuses cached parent links (only reads the 5 returned commits if evicted from recordCommits, NOT 2155 commits!)
    let secondReads = 0;
    const origReadRange = storage.objects.readRange.bind(storage.objects);
    storage.objects.readRange = async (repo: string, hash: string, offset: number, length: number) => {
      secondReads++;
      return origReadRange(repo, hash, offset, length);
    };
    try {
      const second = await recordHistory(storage, REPO, 'ws-deep', 'deep', { from: deep![2155]!, limit: 5 });
      assert.deepEqual(second.map((e) => e.hash), deep!.slice(2155, 2160));
      assert.ok(secondReads <= 10, `expected cached parent walk with <=10 reads, got ${secondReads}`);
    } finally {
      storage.objects.readRange = origReadRange;
    }
  });
});

describe('PR 3.1 e3-core hardening: readHeadType, argument bombs, argPreview, actor cap, keptObject, state memo', () => {
  it('readHeadType fails fast on bad magic, closes stream on type mismatch, and keeps small-chunk probing linear', async () => {
    const storage = new InMemoryStorage();
    await seedWorkspace(storage);

    // Bad magic fails immediately on chunk 1 without reading chunks 2..N
    let badChunksRead = 0;
    const badStream = {
      [Symbol.asyncIterator]() {
        return {
          async next() {
            badChunksRead++;
            if (badChunksRead > 100) return { done: true as const, value: undefined };
            return { done: false as const, value: new Uint8Array(64).fill(0x41) };
          },
        };
      },
    };
    await assert.rejects(
      workspaceSetDatasetBytes(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'note')], badStream),
      /not a beast2 container/,
    );
    assert.equal(badChunksRead, 1, 'bad magic must stop after first chunk');

    // Type mismatch closes underlying stream iterator via return()
    let returned = false;
    const intBlob = encodeBeast2For(IntegerType)(42n);
    const mismatchStream = {
      [Symbol.asyncIterator]() {
        let idx = 0;
        return {
          async next() {
            if (idx === 0) {
              idx++;
              return { done: false as const, value: intBlob };
            }
            if (idx === 1) {
              idx++;
              return { done: false as const, value: new Uint8Array(1024) };
            }
            return { done: true as const, value: undefined };
          },
          async return() {
            returned = true;
            return { done: true as const, value: undefined };
          },
        };
      },
    };
    await assert.rejects(
      workspaceSetDatasetBytes(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'note')], mismatchStream),
      DatasetTypeMismatchError,
    );
    assert.equal(returned, true, 'stream iterator must be closed when checkDatasetType rejects');

    // 1-byte chunks with interspersed zero-length chunks succeed cleanly through readHeadType
    const strBlob = encodeBeast2For(StringType)('trickle-ok');
    async function* trickleWithEmpties(): AsyncGenerator<Uint8Array> {
      for (let i = 0; i < strBlob.length; i++) {
        yield new Uint8Array(0);
        yield strBlob.subarray(i, i + 1);
      }
    }
    await workspaceSetDatasetBytes(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'note')], trickleWithEmpties());
    assert.equal(await workspaceGetDataset(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'note')]), 'trickle-ok');

    // Oversized type section (> 16 MiB) declared in v5 header fails immediately with Beast2LimitError without reading further chunks
    let limitChunks = 0;
    async function* hugeTypeStream(): AsyncGenerator<Uint8Array> {
      limitChunks++;
      // v5 magic + structural kind (0x00) + varint(20_000_000) = [0x80, 0xD4, 0xC4, 0x09] + padding
      yield new Uint8Array([0x89, 0x45, 0x61, 0x73, 0x74, 0x0D, 0x0A, 0x05, 0x00, 0x80, 0xD4, 0xC4, 0x09, 0x00]);
      limitChunks++;
      yield new Uint8Array(1024);
    }
    await assert.rejects(
      workspaceSetDatasetBytes(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'note')], hugeTypeStream()),
      (err: unknown) => err instanceof Beast2LimitError && err.limit === 'maxTypeSectionBytes',
    );
    assert.equal(limitChunks, 1, 'readHeadType stops on first chunk when Beast2LimitError triggers');

    // Non-collection dataset with aliased (back-referenced) arrays succeeds (backReferences: true)
    const SharedArrType = StructType({ a: ArrayType(IntegerType), b: ArrayType(IntegerType) });
    const shared = [1n, 2n, 3n];
    const sharedBlob = encodeBeast2For(SharedArrType)({ a: shared, b: shared });
    const s2 = new InMemoryStorage();
    await s2.repos.create(REPO);
    const initHash = await datasetWrite(s2, REPO, { a: [], b: [] }, toEastTypeValue(SharedArrType));
    const pkg2 = await s2.objects.write(REPO, encodeBeast2For(PackageObjectType)({
      tasks: new Map(),
      data: {
        structure: variant('struct', new Map([['inputs', variant('struct', new Map([
          ['pair', variant('value', { type: toEastTypeValue(SharedArrType), writable: true })],
        ]))]])),
        refs: new Map([['inputs/pair', variant('value', { hash: initHash, versions: new Map() })]]),
      },
      functions: new Map(),
      records: new Map(),
      sources: new Map(),
    }));
    await s2.refs.workspaceWrite(REPO, WS, encodeBeast2For(WorkspaceRecordType)(some({
      packageName: 'pair-pkg', packageVersion: '1.0.0', packageHash: pkg2, deployedAt: new Date(0), currentRunId: none,
    })));
    await s2.datasets.write(REPO, WS, 'inputs/pair', variant('value', { hash: initHash, versions: new Map() }));
    await workspaceSetDatasetBytes(s2, REPO, WS, [variant('field', 'inputs'), variant('field', 'pair')], [sharedBlob]);

    // Non-collection Array<Null> exceeding 4M entries is rejected with Beast2LimitError
    const NullArrType = StructType({ xs: ArrayType(NullType) });
    const s3 = new InMemoryStorage();
    await s3.repos.create(REPO);
    const init3 = await datasetWrite(s3, REPO, { xs: [] }, toEastTypeValue(NullArrType));
    const pkg3 = await s3.objects.write(REPO, encodeBeast2For(PackageObjectType)({
      tasks: new Map(),
      data: {
        structure: variant('struct', new Map([['inputs', variant('struct', new Map([
          ['nulls', variant('value', { type: toEastTypeValue(NullArrType), writable: true })],
        ]))]])),
        refs: new Map([['inputs/nulls', variant('value', { hash: init3, versions: new Map() })]]),
      },
      functions: new Map(),
      records: new Map(),
      sources: new Map(),
    }));
    await s3.refs.workspaceWrite(REPO, WS, encodeBeast2For(WorkspaceRecordType)(some({
      packageName: 'nulls-pkg', packageVersion: '1.0.0', packageHash: pkg3, deployedAt: new Date(0), currentRunId: none,
    })));
    await s3.datasets.write(REPO, WS, 'inputs/nulls', variant('value', { hash: init3, versions: new Map() }));
    // Non-collection Array<Null> exceeding 4M entries is rejected with Beast2LimitError
    const bigNulls = encodeBeast2For(NullArrType)({ xs: new Array<null>(4_000_001).fill(null) });
    await assert.rejects(
      workspaceSetDatasetBytes(s3, REPO, WS, [variant('field', 'inputs'), variant('field', 'nulls')], [bigNulls]),
      (err: unknown) => err instanceof Beast2LimitError && err.limit === 'maxEntries',
    );
  });

  it('refuses a patch that inflates past what was sent before any launch, in a Save and a draft; leaves what its values share to the runner; refuses oversized actors', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create(REPO);
    const recType = DictType(StringType, ArrayType(IntegerType));
    // Stored as e3 stores a record's state: a write patches it through the
    // store's door, which takes only a manifest the Writer cut.
    const primaryHash = await datasetWrite(storage, REPO, new SortedMap<string, bigint[]>([], compareFor(StringType)), recType);
    // No launch below runs the program, but a write reads its head, to learn whether it is two functions
    const program = await storage.objects.write(REPO, encodeBeast2For(NullType)(null));
    const mutHash = await storage.objects.write(REPO, encodeBeast2For(MutationObjectType)({
      bodyIr: '0'.repeat(64),
      programIr: program,
      argTypes: [toEastTypeValue(PatchType(recType))],
      runner: variant('east_node', { platforms: [], decode: variant('lazy', null) }),
      form: variant('patch', null),
    }));
    const recObjHash = await storage.objects.write(REPO, encodeBeast2For(RecordObjectType)({
      path: 'records/items',
      mutations: new Map([['patch', mutHash]]),
      indexes: new Map(),
      sources: new Map(),
      migrations: [],
    }));
    const pkgHash = await storage.objects.write(REPO, encodeBeast2For(PackageObjectType)({
      tasks: new Map(),
      data: {
        structure: variant('struct', new Map([['records', variant('struct', new Map([
          ['items', variant('value', { type: toEastTypeValue(recType), writable: false })],
        ]))]])),
        refs: new Map([['records/items', variant('value', { hash: primaryHash, versions: new Map() })]]),
      },
      functions: new Map(),
      records: new Map([['items', recObjHash]]),
      sources: new Map(),
    }));
    await storage.refs.workspaceWrite(REPO, WS, encodeBeast2For(WorkspaceRecordType)(some({
      packageName: 'rec-pkg', packageVersion: '1.0.0', packageHash: pkgHash, deployedAt: new Date(0), currentRunId: none,
    })));
    await storage.datasets.write(REPO, WS, 'records/items', variant('value', { hash: primaryHash, versions: new Map() }));

    // A runner whose every launch fails: what reaches it is decoded there, and
    // nowhere in this process
    let launches = 0;
    const runner = {
      executeMutation: () => {
        launches++;
        return Promise.resolve({
          execution: { state: 'failed', cached: false, executionId: '01950000-0000-7000-8000-000000000001', exitCode: 1, error: 'the runner ran out of memory' },
          apply: { kind: 'left', why: 'its program failed' },
        });
      },
    } as never;

    // 1. 66 MiB logical deflate bomb inside args[0] -> terminal invalid without spawning runner
    const bombArg = packedString(66 * 1024 * 1024);
    const outcome = await recordMutate(storage, runner, REPO, WS, 'items', 'patch', [bombArg], { actor: 'test' });
    assert.equal(outcome.kind, 'invalid', 'a bomb is refused, not launched');
    assert.match(outcome.message, /inflates to 69\d+ bytes from \d+, more than 256 times over/);
    assert.equal(launches, 0);

    // 2. An array of 50,000 shared by 100 keys is 5,000,000 entries to whoever
    //    expands it: the runner's to read, and to run out of memory over
    const bigArr = Array.from({ length: 50_000 }, (_, i) => BigInt(i));
    const ampEntries = Array.from({ length: 100 }, (_, i): [string, ReturnType<typeof variant<'insert', bigint[]>>] => [
      `amp-${i}`,
      variant('insert', bigArr),
    ]);
    const ampPatch = encodeBeast2For(PatchType(recType))(variant('patch', new SortedMap(ampEntries, compareFor(StringType))));
    const aliasOutcome = await recordMutate(storage, runner, REPO, WS, 'items', 'patch', [ampPatch], { actor: 'test' });
    assert.ok(aliasOutcome.kind === 'failed', aliasOutcome.kind);
    assert.match(aliasOutcome.stderr, /the runner ran out of memory/);
    assert.equal(launches, 1, 'one launch, which is not tried again');

    // 3. recordDraftMutation rejects oversized type-section & deflate bombs in draft args up front
    const resolved = await resolveRecord(storage, REPO, WS, 'items');
    assert.ok(resolved !== null);
    const bigDraftType = new Uint8Array([0x89, 0x45, 0x61, 0x73, 0x74, 0x0D, 0x0A, 0x05, 0x00, 0x80, 0x80, 0x20, 0x00, 0x00]); // 524,288 > 256 KiB
    const draftTypeRes = await recordDraftMutation(storage, REPO, resolved, 'items', 'patch', [bigDraftType]);
    assert.ok('invalid' in draftTypeRes, 'recordDraftMutation rejects oversized type section');
    const draftBombRes = await recordDraftMutation(storage, REPO, resolved, 'items', 'patch', [bombArg]);
    assert.ok('invalid' in draftBombRes && /inflates to/.test(draftBombRes.invalid), 'recordDraftMutation rejects deflate bomb');

    // 4. recordLayDraft refuses the bomb before any launch, as a Save does
    const laid = await recordLayDraft(
      storage, runner, REPO, plainState(primaryHash),
      { mutation: mutHash, args: [bombArg] },
      { timeoutMs: 5000, maxLogBytes: 1024 },
    );
    assert.equal(laid.kind, 'invalid', 'an invalid draft, and no error thrown');
    assert.match(laid.message, /inflates to/);
    assert.equal(launches, 1, 'only the shared one was launched');

    // 5. Oversized actor (> MAX_RECORD_ACTOR_BYTES) refused specifically with actor message across all commit doors
    const validPatch = encodeBeast2For(PatchType(recType))(variant('patch', new SortedMap([], compareFor(StringType))));
    const hugeActor = 'x'.repeat(MAX_RECORD_ACTOR_BYTES + 1);
    const mRes = await recordMutate(storage, runner, REPO, WS, 'items', 'patch', [validPatch], { actor: hugeActor });
    assert.ok(mRes.kind === 'invalid' && /actor/.test(mRes.message));
    const cRes = await recordCompact(storage, REPO, WS, 'items', { actor: hugeActor });
    assert.ok(cRes.kind === 'invalid' && /actor/.test(cRes.message));
    const rRes = await recordReindex(storage, runner, REPO, WS, 'items', { actor: hugeActor });
    assert.ok(rRes.kind === 'invalid' && /actor/.test(rRes.message));
    const sRes = await recordSystemCommit(storage, runner, REPO, WS, 'items', {
      name: '$rollback', target: { commit: '0'.repeat(64) }, actor: hugeActor,
    });
    assert.ok(sRes.kind === 'invalid' && /actor/.test(sRes.message));
  });

  it('recordCommitArgs / argPreview truncates deflate bombs and huge collections without inflating or building megabyte strings', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create(REPO);
    // Compressed string inflating to 2 MiB (> 64 KiB RECORD_ARG_TEXT_BYTES) whose wire length is tiny (~3 KiB)
    const bombArg = encodeBeast2For(StringType)('B'.repeat(2 * 1024 * 1024));
    assert.ok(bombArg.byteLength < 64 * 1024);
    // Compressed Array<String> with 5,000 elements (> 1024 preview maxEntries) whose wire length is tiny (~5 KiB)
    const manyStrings = encodeBeast2For(ArrayType(StringType))(Array.from({ length: 5000 }, () => 'hello'));
    assert.ok(manyStrings.byteLength < 64 * 1024);
    const normalArg = encodeBeast2For(StringType)('ok');

    const tupleHash = await storage.objects.write(REPO, encodeBeast2For(ArrayType(BlobType))([bombArg, manyStrings, normalArg]));
    const preview = await recordCommitArgs(storage, REPO, tupleHash);
    assert.equal(preview.values.length, 3);
    assert.equal(preview.values[0]!.truncated, true);
    assert.equal(preview.values[0]!.text, '', 'deflate bomb arg truncated without inflating');
    assert.equal(preview.values[1]!.truncated, true);
    assert.equal(preview.values[1]!.text, '', 'oversized collection arg truncated by preview maxEntries');
    assert.equal(preview.values[2]!.truncated, false);
    assert.equal(preview.values[2]!.text, '"ok"');
  });

  it('keptObject isolates cached record/package objects across distinct backends and readRecordStateObject memoizes & defensively clones', async () => {
    const storageA = new InMemoryStorage();
    const { stateHash, pkgHash } = await seedWorkspace(storageA);
    const storageB = new InMemoryStorage();
    await storageB.repos.create(REPO);

    // Populate keptObject cache in storageA via resolveRecord
    const recA = await resolveRecord(storageA, REPO, WS, 'plans');
    assert.ok(recA !== null);
    // Point storageB's workspace at the same pkgHash without storing pkgHash in storageB's object store:
    // if keptObject leaked across backends, resolveRecord(storageB, ...) would return recA instead of rejecting!
    await storageB.refs.workspaceWrite(REPO, WS, encodeBeast2For(WorkspaceRecordType)(some({
      packageName: 'p0-pkg', packageVersion: '1.0.0', packageHash: pkgHash, deployedAt: new Date(0), currentRunId: none,
    })));
    await assert.rejects(resolveRecord(storageB, REPO, WS, 'plans'), /not found|Object/i);

    // ResolveRecordIndex miss populates recordStateCache; subsequent recordIndexNames does zero storage reads
    const missA = await resolveRecordIndex(storageA, REPO, WS, 'records/plans', stateHash, 'no_such_index');
    assert.equal(missA, null);

    let stateReads = 0;
    const origRange = storageA.objects.readRange.bind(storageA.objects);
    storageA.objects.readRange = async (repo: string, hash: string, offset: number, length: number) => {
      stateReads++;
      return origRange(repo, hash, offset, length);
    };
    try {
      const names = await recordIndexNames(storageA, REPO, stateHash);
      assert.deepEqual(names, ['by_due', 'by_due_copy']);
      assert.equal(stateReads, 0, 'recordIndexNames reuses cached RecordState from resolveRecordIndex');

      // Mutating the Map returned by readRecordStateObject must not corrupt recordStateCache
      const st1 = await readRecordStateObject(storageA, REPO, stateHash);
      assert.ok(st1 !== null);
      st1.indexes.clear();
      const st2 = await readRecordStateObject(storageA, REPO, stateHash);
      assert.deepEqual([...st2!.indexes.keys()], ['by_due', 'by_due_copy']);
    } finally {
      storageA.objects.readRange = origRange;
    }

    // Distinct backend with same stateHash does NOT see storageA's cached RecordState
    await assert.rejects(recordIndexNames(storageB, REPO, stateHash));
  });
});
