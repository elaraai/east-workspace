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
import {
  DictType, IntegerType, SortedMap, StringType, StructType, compareFor, encodeBeast2For, none, some, toEastTypeValue, variant,
} from '@elaraai/east';
import {
  PackageObjectType, RecordCommitType, RecordIndexObjectType, RecordObjectType, TaskObjectType, WorkspaceRecordType, indexCollectionType,
} from '@elaraai/e3-types';
import { DatasetSegments, readManifest } from './dataset-open.js';
import { DatasetNotFoundError, DatasetPathError, PayloadTooLargeError } from './errors.js';
import { hashMemo, storageIdOf, storageMemoKey } from './memo.js';
import { packageObjectRead } from './packages.js';
import { recordHistory, resolveRecordIndex, writeRecordState } from './records.js';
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
  const stateHash = await writeRecordState(storage, REPO, {
    primary: primaryHash,
    indexes: new Map([
      ['by_due', { manifest: indexA, index: decl }],
      ['by_due_copy', { manifest: indexB, index: decl }],
    ]),
  });
  const noteHash = await storage.objects.write(REPO, encodeBeast2For(StringType)('hello'));
  const structure = variant('struct', new Map([
    ['inputs', variant('struct', new Map([
      ['note', variant('value', { type: toEastTypeValue(StringType), writable: true })],
    ]))],
    ['records', variant('struct', new Map([
      ['plans', variant('value', { type: toEastTypeValue(PlansType), writable: false })],
    ]))],
  ]));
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
    records: new Map(),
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

    // Bogus 64-hex hash fails in O(1) without walking the record's chain
    let bogusReads = 0;
    const origRead = storage.objects.read.bind(storage.objects);
    storage.objects.read = async (repo: string, hash: string) => {
      bogusReads++;
      return origRead(repo, hash);
    };
    try {
      assert.deepEqual(await recordHistory(storage, REPO, 'ws-a', 'alpha', { from: 'f'.repeat(64) }), []);
      assert.equal(bogusReads, 1, 'nonexistent 64-hex cursor checks target once instead of walking from head');
    } finally {
      storage.objects.read = origRead;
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
    const origRead = storage.objects.read.bind(storage.objects);
    storage.objects.read = async (repo: string, hash: string) => {
      secondReads++;
      return origRead(repo, hash);
    };
    try {
      const second = await recordHistory(storage, REPO, 'ws-deep', 'deep', { from: deep![2155]!, limit: 5 });
      assert.deepEqual(second.map((e) => e.hash), deep!.slice(2155, 2160));
      assert.ok(secondReads <= 10, `expected cached parent walk with <=10 reads, got ${secondReads}`);
    } finally {
      storage.objects.read = origRead;
    }
  });
});
