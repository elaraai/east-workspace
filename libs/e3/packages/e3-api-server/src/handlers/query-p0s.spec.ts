/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Regression tests for Layer 2 `e3-api-server` query, caching, security,
 * error-mapping, and hot-path performance fixes.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import {
  Beast2LimitError, DictType, IntegerType, SortedMap, StringType, StructType, compareFor, decodeBeast2For, encodeBeast2For,
  encodeBeast2SegmentsFor, none, some, toEastTypeValue, variant,
} from '@elaraai/east';
import {
  DatasetPathError, InMemoryTransferBackend, PayloadTooLargeError, RecordHistoryDepthError, WorkspaceConflictError, datasetWrite, plainState, repoInit,
  writeRecordState,
} from '@elaraai/e3-core';
import { InMemoryStorage, encodeInSegmentsOf, storeSegmentsOf } from '@elaraai/e3-core/test';
import {
  BEAST2_CONTENT_TYPE, DatasetFindKeysAnswerType, DatasetFindKeysRequestType, DatasetKeyFoundType, DatasetPlaceAnswerType, DatasetPlaceRequestType,
  DatasetRowsRequestType, DatasetWithinAnswerType, DatasetWithinRequestType, FunctionCallRequestType, MutationsRequestType, PackageObjectType,
  RecordCommitType, RecordHistoryResultType, RecordIndexObjectType, RecordObjectType, TRANSFER_PROTOCOL_VERSION, WorkspaceRecordType,
  decodeCollectionManifest, encodeCollectionManifest, indexCollectionType,
} from '@elaraai/e3-types';
import { decodeBody } from '../beast2.js';
import { e3ErrorHandler, sendJsonError } from '../errors.js';
import { ResponseType, TransferUploadRequestType } from '../types.js';
import { datasetPathOf } from '../routes/dataset-path.js';
import { createDatasetRoutes } from '../routes/datasets.js';
import { allowEveryDraft, createOneShotRoutes, createPackageFunctionRoutes, createWorkspaceFunctionRoutes } from '../routes/functions.js';
import { createObjectRoutes } from '../routes/objects.js';
import { createWorkspaceRecordRoutes } from '../routes/records.js';
import { createTransferRoutes } from '../routes/transfer.js';
import { createWorkspaceRoutes } from '../routes/workspaces.js';
import { createServer } from '../server.js';
import { findDatasetKeys, getDatasetRows } from './dataset-batches.js';
import { placeDatasetRuns, withinDatasetRuns } from './dataset-place.js';
import { cachedSegments, cachedSegmentsStats, rowsByKey } from './dataset-reads.js';
import { getDataset, getDatasetPage, getDatasetStatus, listDatasets, setDataset } from './datasets.js';
import { SegmentCorruptError, decodedSegmentStats, decodedSegments, releaseDecodedSegments } from './segments.js';
import { getWorkspaceStatus } from './workspaces.js';

const REPO = 'api-p0s-repo';
const WS = 'ws';
const RowType = StructType({ due: IntegerType, title: StringType });
const PlansType = DictType(StringType, RowType);

/** Seeds a workspace with a multi-segment indexed record and a plain Dict input. */
async function seedRecord(storage: InMemoryStorage, n: number, perSegment = 20): Promise<{
  stateHash: string;
  primaryHash: string;
  indexHash: string;
  dictHash: string;
  emptyDictHash: string;
}> {
  if (!(await storage.repos.exists(REPO))) await storage.repos.create(REPO);
  const rows = new SortedMap<string, { due: bigint; title: string }>(
    Array.from({ length: n }, (_, i) => [`p-${String(i).padStart(5, '0')}`, { due: BigInt((i * 17) % n), title: `Plan ${i}` }]),
    compareFor(StringType),
  );
  const primaryHash = await storeSegmentsOf(storage, REPO, encodeInSegmentsOf(PlansType, perSegment)(rows));
  const EntryType = StructType({ ik: IntegerType, k: StringType });
  const entries = new SortedMap<{ ik: bigint; k: string }, string>(
    [...rows].map(([k, r]) => [{ ik: r.due, k }, r.title]),
    compareFor(EntryType),
  );
  const indexHash = await storeSegmentsOf(
    storage, REPO, encodeInSegmentsOf(indexCollectionType(StringType, IntegerType, StringType), perSegment)(entries),
  );
  const decl = await storage.objects.write(REPO, encodeBeast2For(RecordIndexObjectType)({
    keyIr: '0'.repeat(64), multi: false, valueIr: some('0'.repeat(64)),
    keyType: toEastTypeValue(IntegerType), valueType: toEastTypeValue(StringType),
    buildIr: '0'.repeat(64), runner: variant('east_node', { platforms: [], decode: variant('lazy', null) }),
    form: variant('entries', null),
  }));
  const stateHash = await writeRecordState(storage, REPO, plainState(primaryHash, [['by_due', { manifest: indexHash, index: decl }]]));
  const plain = new SortedMap<string, bigint>(
    Array.from({ length: 100 }, (_, i) => [`k-${String(i).padStart(4, '0')}`, BigInt(i)]),
    compareFor(StringType),
  );
  const dictHash = await storeSegmentsOf(storage, REPO, encodeInSegmentsOf(DictType(StringType, IntegerType), 10)(plain));
  const emptyDictHash = await datasetWrite(storage, REPO, new Map(), DictType(StringType, IntegerType));
  const structure = variant('struct', new Map([
    ['inputs', variant('struct', new Map([
      ['dict', variant('value', { type: toEastTypeValue(DictType(StringType, IntegerType)), writable: true })],
      ['empty', variant('value', { type: toEastTypeValue(DictType(StringType, IntegerType)), writable: true })],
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
        ['inputs/dict', variant('value', { hash: dictHash, versions: new Map() })],
        ['inputs/empty', variant('value', { hash: emptyDictHash, versions: new Map() })],
        ['records/plans', variant('value', { hash: stateHash, versions: new Map() })],
      ]),
    },
    functions: new Map(),
    records: new Map(),
    sources: new Map(),
  }));
  await storage.refs.workspaceWrite(REPO, WS, encodeBeast2For(WorkspaceRecordType)(some({
    packageName: 'plans', packageVersion: '1.0.0', packageHash: pkgHash, deployedAt: new Date(0), currentRunId: none,
  })), null);
  await storage.datasets.write(REPO, WS, 'inputs/dict', variant('value', { hash: dictHash, versions: new Map() }));
  await storage.datasets.write(REPO, WS, 'inputs/empty', variant('value', { hash: emptyDictHash, versions: new Map() }));
  await storage.datasets.write(REPO, WS, 'records/plans', variant('value', { hash: stateHash, versions: new Map() }));
  return { stateHash, primaryHash, indexHash, dictHash, emptyDictHash };
}

describe('segmentsCache accounting, in-flight dedup & releaseDecodedSegments purge', () => {
  it('deduplicates concurrent cold opens, accounts bytes once, and purges on releaseDecodedSegments', async () => {
    const storage = new InMemoryStorage();
    const { dictHash, primaryHash } = await seedRecord(storage, 100);
    const before = cachedSegmentsStats();

    let manifestReads = 0;
    const origRead = storage.objects.read.bind(storage.objects);
    const origReadRange = storage.objects.readRange.bind(storage.objects);
    storage.objects.read = async (repo: string, hash: string) => {
      if (hash === dictHash) {
        manifestReads++;
        await new Promise((r) => setImmediate(r));
      }
      return origRead(repo, hash);
    };
    storage.objects.readRange = async (repo: string, hash: string, offset: number, length: number) => {
      if (hash === dictHash) {
        manifestReads++;
        await new Promise((r) => setImmediate(r));
      }
      return origReadRange(repo, hash, offset, length);
    };

    try {
      const opened = await Promise.all(Array.from({ length: 20 }, () => cachedSegments(storage, REPO, dictHash)));
      assert.equal(manifestReads, 1, '20 concurrent cold opens read manifest once');
      for (const s of opened) assert.equal(s, opened[0]);

      const afterFirst = cachedSegmentsStats();
      assert.equal(afterFirst.entries - before.entries, 1, 'exactly 1 cache entry added');
      const firstBytes = afterFirst.bytes - before.bytes;
      assert.ok(firstBytes > 0 && firstBytes < 100_000, `bytes accounted once, got ${firstBytes}`);

      // Opening a second manifest coexists in the cache (did not collapse to size 1)
      await cachedSegments(storage, REPO, primaryHash);
      const afterSecond = cachedSegmentsStats();
      assert.equal(afterSecond.entries - before.entries, 2);

      // Releasing backend purges both manifests cleanly from segmentsCache
      releaseDecodedSegments(storage);
      const afterRelease = cachedSegmentsStats();
      assert.equal(afterRelease.entries, before.entries);
      assert.equal(afterRelease.bytes, before.bytes);
    } finally {
      storage.objects.read = origRead;
      storage.objects.readRange = origReadRange;
      releaseDecodedSegments(storage);
    }
  });
});

describe('decodedSegment cache isolation by collection type', () => {
  it('does not reuse a cached segment under a mismatched manifest type', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create(REPO);
    const strDict = DictType(StringType, IntegerType);
    const intDict = DictType(IntegerType, IntegerType);
    const rows = new SortedMap<string, bigint>([['alpha', 1n], ['beta', 2n]], compareFor(StringType));
    const hashA = await storeSegmentsOf(storage, REPO, encodeBeast2SegmentsFor(strDict, { codec: 'none' })([rows] as never));
    const manifestA = decodeCollectionManifest(await storage.objects.read(REPO, hashA));

    // Craft a mistyped manifest pointing to the exact same segment object hash with Integer keys
    const badManifestHash = await storage.objects.write(REPO, encodeCollectionManifest({
      ...manifestA,
      type: toEastTypeValue(intDict),
    }));

    const segA = await cachedSegments(storage, REPO, hashA);
    const segBad = await cachedSegments(storage, REPO, badManifestHash);
    try {
      const valid = (await decodedSegments(storage, REPO, segA, [0])).get(0)!;
      assert.equal(valid.key(0), 'alpha');

      // Reading the same segment hash through a mistyped manifest must NOT return the cached String-keyed segment
      await assert.rejects(decodedSegments(storage, REPO, segBad, [0]), SegmentCorruptError);
    } finally {
      releaseDecodedSegments(storage);
    }
  });
});

describe('placeDatasetRuns, withinDatasetRuns, rowsByKey & locateAll hot-path fixes', () => {
  it('placeDatasetRuns decodes primary fences lazily (O(log S)), handles wanted=0 and empty primary, and keysOf skips corrupt projection values', async () => {
    const storage = new InMemoryStorage();
    const { stateHash, primaryHash, indexHash } = await seedRecord(storage, 400, 20);
    const plansPath = [variant('field', 'records'), variant('field', 'plans')];

    try {
      // wanted === 0 returns empty placement without reading any segments
      const zeroRes = await placeDatasetRuns(storage, REPO, WS, plansPath, { index: 'by_due', runs: [[0, 10]], limit: 0, hash: stateHash });
      assert.equal(zeroRes.status, 200);
      const zeroBody = decodeBeast2For(DatasetPlaceAnswerType)(new Uint8Array(await zeroRes.arrayBuffer()));
      assert.deepEqual(zeroBody, { segments: [], placed: 0n });

      // Placing 1 row on a 20-segment primary decodes only O(log S) fences, not all 20
      const primary = await cachedSegments(storage, REPO, primaryHash);
      assert.equal(primary.segmentCount, 20);
      const origFenceSync = primary.fenceSync.bind(primary);
      let fenceCalls = 0;
      primary.fenceSync = (i: number) => {
        fenceCalls++;
        return origFenceSync(i);
      };
      try {
        const oneRes = await placeDatasetRuns(storage, REPO, WS, plansPath, { index: 'by_due', runs: [[0, 1]], hash: stateHash });
        assert.equal(oneRes.status, 200);
        const oneBody = decodeBeast2For(DatasetPlaceAnswerType)(new Uint8Array(await oneRes.arrayBuffer()));
        assert.equal(oneBody.placed, 1n);
        assert.equal(oneBody.segments.length, 1);
        assert.ok(fenceCalls <= 7, `expected O(log 20) lazy fence calls, got ${fenceCalls}`);
      } finally {
        primary.fenceSync = origFenceSync;
      }

      // Corrupting a covering projection value in an index segment must NOT break placeDatasetRuns or withinDatasetRuns,
      // proving both decode keys alone (`keysOf`) without touching covering projections.
      const NestedVal = DictType(IntegerType, StringType);
      const corruptIdxType = indexCollectionType(StringType, IntegerType, NestedVal);
      const badOrder = compareFor(IntegerType);
      const corruptEntries = new SortedMap<{ ik: bigint; k: string }, SortedMap<bigint, string>>([
        [{ ik: 0n, k: 'p-00000' }, new SortedMap([[1n, 'early'], [2n, 'late']], badOrder)],
      ], compareFor(StructType({ ik: IntegerType, k: StringType })));
      const cleanIdxHash = await storeSegmentsOf(storage, REPO, encodeBeast2SegmentsFor(corruptIdxType, { codec: 'none' })([corruptEntries] as never));
      const cleanManifest = decodeCollectionManifest(await storage.objects.read(REPO, cleanIdxHash));
      const segBytes = new Uint8Array(await storage.objects.read(REPO, cleanManifest.entries[0]!.hash));
      const earlyAt = segBytes.findIndex((_, at) => new TextDecoder().decode(segBytes.subarray(at, at + 5)) === 'early');
      assert.ok(earlyAt > 2, 'located nested projection key bytes');
      segBytes[earlyAt - 2] = 6; // inner dict key 1 -> 3 (out of order > 2: corrupt value!)
      const badSegHash = await storage.objects.write(REPO, segBytes);
      const corruptIdxManifest = await storage.objects.write(REPO, encodeCollectionManifest({
        ...cleanManifest,
        entries: [{ ...cleanManifest.entries[0]!, hash: badSegHash }],
      }));
      const corruptIdxDecl = await storage.objects.write(REPO, encodeBeast2For(RecordIndexObjectType)({
        keyIr: '0'.repeat(64), multi: false, valueIr: some('0'.repeat(64)),
        keyType: toEastTypeValue(IntegerType), valueType: toEastTypeValue(NestedVal),
        buildIr: '0'.repeat(64), runner: variant('east_node', { platforms: [], decode: variant('lazy', null) }),
        form: variant('entries', null),
      }));
      const corruptProjState = await writeRecordState(storage, REPO, plainState(primaryHash, [['by_corrupt_proj', { manifest: corruptIdxManifest, index: corruptIdxDecl }]]));
      await storage.datasets.write(REPO, WS, 'records/plans', variant('value', { hash: corruptProjState, versions: new Map() }));
      const placeCorrupt = await placeDatasetRuns(storage, REPO, WS, plansPath, {
        index: 'by_corrupt_proj', runs: [[0, 1]], hash: corruptProjState,
      });
      assert.equal(placeCorrupt.status, 200, 'placeDatasetRuns skips corrupt covering projection values');
      const withinCorrupt = await withinDatasetRuns(storage, REPO, WS, plansPath, {
        index: 'by_corrupt_proj', runs: [[0, 1]], keys: ['(ik=0, k="p-00000")'], hash: corruptProjState,
      });
      assert.equal(withinCorrupt.status, 200, 'withinDatasetRuns skips corrupt covering projection values');
      assert.deepEqual(decodeBeast2For(DatasetWithinAnswerType)(new Uint8Array(await withinCorrupt.arrayBuffer())), [true]);

      // Empty primary with non-empty index returns 400 dataset_not_canonical (not 500)
      const emptyPrimary = await datasetWrite(storage, REPO, new Map(), PlansType);
      const decl = (await storage.objects.read(REPO, stateHash));
      assert.ok(decl.byteLength > 0);
      const indexDecl = await storage.objects.write(REPO, encodeBeast2For(RecordIndexObjectType)({
        keyIr: '0'.repeat(64), multi: false, valueIr: some('0'.repeat(64)),
        keyType: toEastTypeValue(IntegerType), valueType: toEastTypeValue(StringType),
        buildIr: '0'.repeat(64), runner: variant('east_node', { platforms: [], decode: variant('lazy', null) }),
        form: variant('entries', null),
      }));
      const brokenState = await writeRecordState(storage, REPO, plainState(emptyPrimary, [['by_due', { manifest: indexHash, index: indexDecl }]]));
      await storage.datasets.write(REPO, WS, 'records/plans', variant('value', { hash: brokenState, versions: new Map() }));
      const corruptRes = await placeDatasetRuns(storage, REPO, WS, plansPath, { index: 'by_due', runs: [[0, 1]], hash: brokenState });
      assert.equal(corruptRes.status, 400);
      const corruptJson = await corruptRes.json() as { error: { type: string } };
      assert.equal(corruptJson.error.type, 'dataset_not_canonical');
    } finally {
      releaseDecodedSegments(storage);
    }
  });

  it('withinDatasetRuns never opens primary manifest and short-circuits empty keys/runs', async () => {
    const storage = new InMemoryStorage();
    const { stateHash, primaryHash } = await seedRecord(storage, 100, 20);
    const plansPath = [variant('field', 'records'), variant('field', 'plans')];

    // Prime resolveRecordIndex once, then verify withinDatasetRuns never touches primary manifest
    await withinDatasetRuns(storage, REPO, WS, plansPath, { index: 'by_due', runs: [], keys: [], hash: stateHash });
    releaseDecodedSegments(storage);

    let primaryTouches = 0;
    const origRead = storage.objects.read.bind(storage.objects);
    const origStat = storage.objects.stat.bind(storage.objects);
    storage.objects.read = async (repo: string, hash: string) => {
      if (hash === primaryHash) primaryTouches++;
      return origRead(repo, hash);
    };
    storage.objects.stat = async (repo: string, hash: string) => {
      if (hash === primaryHash) primaryTouches++;
      return origStat(repo, hash);
    };
    try {
      const res = await withinDatasetRuns(storage, REPO, WS, plansPath, {
        index: 'by_due', runs: [[0, 10]], keys: ['(ik=0, k="p-00000")'], hash: stateHash,
      });
      assert.equal(res.status, 200);
      assert.deepEqual(decodeBeast2For(DatasetWithinAnswerType)(new Uint8Array(await res.arrayBuffer())), [true]);
      assert.equal(primaryTouches, 0, 'withinDatasetRuns must not open primary manifest');
    } finally {
      storage.objects.read = origRead;
      storage.objects.stat = origStat;
      releaseDecodedSegments(storage);
    }
  });

  it('rowsByKey and getDatasetRows handle empty Dicts and skip segment 0 when key < fence(0)', async () => {
    const storage = new InMemoryStorage();
    const { dictHash, emptyDictHash } = await seedRecord(storage, 40, 10);

    try {
      const emptySegs = await cachedSegments(storage, REPO, emptyDictHash);
      const emptyRows = await rowsByKey(storage, REPO, emptySegs, ['k-0000']);
      assert.deepEqual(emptyRows, [none]);

      const emptyRes = await getDatasetRows(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'empty')], {
        keys: ['"k-0000"'], hash: emptyDictHash,
      });
      assert.equal(emptyRes.status, 200);

      // Query key strictly less than fence(0) ("k-0000") — must read 0 segments!
      releaseDecodedSegments(storage);
      const before = decodedSegmentStats();
      const dictSegs = await cachedSegments(storage, REPO, dictHash);
      const below = await rowsByKey(storage, REPO, dictSegs, ['a-before-all']);
      assert.deepEqual(below, [none]);
      assert.equal(decodedSegmentStats().decodes - before.decodes, 0, 'key < fence(0) skipped segment 0');
    } finally {
      releaseDecodedSegments(storage);
    }
  });

  it('locateAll exact-fence short-circuit resolves exact fence hits with 0 segment reads', async () => {
    const storage = new InMemoryStorage();
    const { dictHash } = await seedRecord(storage, 40, 10);

    try {
      const segs = await cachedSegments(storage, REPO, dictHash);
      assert.equal(segs.segmentCount, 10);
      const fence3 = segs.fenceSync(3) as string; // "k-0030"
      const fence4 = segs.fenceSync(4) as string; // "k-0040"

      const before = decodedSegmentStats();
      const res = await findDatasetKeys(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'dict')], {
        queries: [{ from: [`"${fence3}"`], to: [`"${fence4}"`] }],
        hash: dictHash,
      });
      assert.equal(res.status, 200);
      assert.equal(decodedSegmentStats().decodes - before.decodes, 0, 'range [fence(3), fence(4)) decoded 0 segments');
      const located = decodeBeast2For(DatasetFindKeysAnswerType)(new Uint8Array(await res.arrayBuffer()));
      assert.deepEqual(located[0], { found: true, row: 30n, count: 10n });
    } finally {
      releaseDecodedSegments(storage);
    }
  });
});

describe('HTTP route hardening, validation, CORS, ETags, and Cache-Control', () => {
  it('rejects join=true on valuePage and segment on indexPage with 400', async () => {
    const storage = new InMemoryStorage();
    await seedRecord(storage, 40, 10);

    const joinVal = await getDatasetPage(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'dict')], { join: true });
    assert.equal(joinVal.status, 400);

    const segIdx = await getDatasetPage(storage, REPO, WS, [variant('field', 'records'), variant('field', 'plans')], {
      index: 'by_due', segment: 0,
    });
    assert.equal(segIdx.status, 400);
    releaseDecodedSegments(storage);
  });

  it('supports batchBody behind Hono middleware reading c.req.arrayBuffer() and enforces RFC 9110 Accept + 404 + %ZZ 400 + root /upload', async () => {
    const storage = new InMemoryStorage();
    const { dictHash, stateHash } = await seedRecord(storage, 40, 10);
    const transfer = new InMemoryTransferBackend({ storage, getRepoPath: () => REPO });

    const app = new Hono();
    app.use('*', async (c, next) => {
      if (c.req.method === 'POST') await c.req.arrayBuffer();
      await next();
    });
    app.route('/api/repos/:repo/workspaces/:ws/datasets', createTransferRoutes(storage, () => REPO, transfer).api);
    app.route('/api/repos/:repo/workspaces/:ws/datasets', createDatasetRoutes(storage, () => REPO, transfer));

    try {
      // POST findKeys behind middleware reading c.req.arrayBuffer()
      const findBody = encodeBeast2For(DatasetFindKeysRequestType)({
        queries: [{ key: some('"k-0010"'), prefix: none, fields: none, from: none, to: none }],
      });
      const findRes = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/inputs/dict?findKeys=true&hash=${dictHash}`, {
        method: 'POST', headers: { 'Content-Type': BEAST2_CONTENT_TYPE }, body: findBody,
      });
      assert.equal(findRes.status, 200, await findRes.clone().text());

      // POST place behind middleware reading c.req.arrayBuffer()
      const placeBody = encodeBeast2For(DatasetPlaceRequestType)({
        index: 'by_due', runs: [{ row: 0n, count: 5n }], offset: none, limit: none,
      });
      const placeRes = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/records/plans?place=true&hash=${stateHash}`, {
        method: 'POST', headers: { 'Content-Type': BEAST2_CONTENT_TYPE }, body: placeBody,
      });
      assert.equal(placeRes.status, 200);

      // POST rows & within behind middleware
      const rowsBody = encodeBeast2For(DatasetRowsRequestType)(variant('keys', ['"k-0001"']));
      const rowsRes = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/inputs/dict?rows=true&hash=${dictHash}`, {
        method: 'POST', headers: { 'Content-Type': BEAST2_CONTENT_TYPE }, body: rowsBody,
      });
      assert.equal(rowsRes.status, 200);

      const withinBody = encodeBeast2For(DatasetWithinRequestType)({
        index: 'by_due', runs: [{ row: 0n, count: 5n }], keys: [],
      });
      const withinRes = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/records/plans?within=true&hash=${stateHash}`, {
        method: 'POST', headers: { 'Content-Type': BEAST2_CONTENT_TYPE }, body: withinBody,
      });
      assert.equal(withinRes.status, 200);

      // RFC 9110 Accept specificity & qvalue validation:
      const rejectedAccept = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/inputs/dict?find=true&key=%22k-0000%22`, {
        headers: { Accept: `${BEAST2_CONTENT_TYPE};q=0, */*;q=0.5` },
      });
      assert.equal(rejectedAccept.status, 406);
      // Empty q= is malformed (not q=0) -> skipped, falling back to */*;q=0.5 -> 200
      const emptyQ = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/inputs/dict?find=true&key=%22k-0000%22`, {
        headers: { Accept: `${BEAST2_CONTENT_TYPE}; q=, */*; q=0.5` },
      });
      assert.equal(emptyQ.status, 200);
      // Out-of-range q=2 is malformed -> skipped -> 406
      const outOfRangeQ = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/inputs/dict?find=true&key=%22k-0000%22`, {
        headers: { Accept: `${BEAST2_CONTENT_TYPE}; q=2` },
      });
      assert.equal(outOfRangeQ.status, 406);
      // Quoted comma inside parameter does not split before q=0 -> 406
      const quotedCommaQ = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/inputs/dict?find=true&key=%22k-0000%22`, {
        headers: { Accept: `${BEAST2_CONTENT_TYPE}; p="a,b"; q=0, */*; q=0.5` },
      });
      assert.equal(quotedCommaQ.status, 406);
      // Positive beast2 accept succeeds
      const okAccept = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/inputs/dict?find=true&key=%22k-0000%22`, {
        headers: { Accept: `${BEAST2_CONTENT_TYPE};q=0.8, */*;q=0` },
      });
      assert.equal(okAccept.status, 200);
      assert.equal(decodeBeast2For(DatasetKeyFoundType)(new Uint8Array(await okAccept.arrayBuffer())).found, true);

      // Malformed percent-encoding -> 400 (not 500)
      const badPct = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/inputs/%ZZ?page=true`);
      assert.equal(badPct.status, 400);

      // Missing dataset path -> 404 (not 500)
      const missingPage = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/inputs/nope?page=true`);
      assert.equal(missingPage.status, 404);
      const missingFind = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/inputs/nope?find=true&key=%22a%22`, {
        headers: { Accept: BEAST2_CONTENT_TYPE },
      });
      assert.equal(missingFind.status, 404);

      // Root /datasets/upload routes with datasetPath '' (NOT 'upload'):
      const pathProbe = new Hono();
      let capturedPath = 'unset';
      pathProbe.post('/api/repos/:repo/workspaces/:ws/datasets/*', (c) => {
        capturedPath = datasetPathOf(c, '/upload');
        return c.text('ok');
      });
      await pathProbe.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/upload`, { method: 'POST' });
      assert.equal(capturedPath, '', 'datasetPathOf strips /upload at root without returning "upload"');

      const rootUpload = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/upload?protocol=${TRANSFER_PROTOCOL_VERSION}`, {
        method: 'POST',
        headers: { 'Content-Type': BEAST2_CONTENT_TYPE },
        body: encodeBeast2For(TransferUploadRequestType)({
          hash: '0'.repeat(64), size: 10n,
        }),
      });
      assert.equal(rootUpload.status, 400, 'root /datasets/upload refuses empty dataset path with 400 bad_request');
      const uploadErr = await rootUpload.json() as { error: { type: string; message: string } };
      assert.equal(uploadErr.error.type, 'bad_request');
      assert.match(uploadErr.error.message, /root path|cannot set dataset|tree/i, 'root /datasets/upload must not resolve to dataset .upload');
    } finally {
      releaseDecodedSegments(storage);
    }
  });

  it('rejects deflate bombs and forged v5 index footers in decodeBody before inflating', async () => {
    const app = new Hono();
    app.post('/test', async (c) => {
      try {
        await decodeBody(c, StringType, 1024 * 1024);
        return c.text('ok');
      } catch (err) {
        if (err instanceof PayloadTooLargeError) return c.text('too-large', 413);
        return c.text(err instanceof Error ? err.message : 'bad', 400);
      }
    });
    const bomb = encodeBeast2For(StringType)('B'.repeat(4 * 1024 * 1024));
    assert.ok(bomb.byteLength < 64 * 1024);
    const res = await app.request('/test', {
      method: 'POST', headers: { 'Content-Type': BEAST2_CONTENT_TYPE }, body: bomb,
    });
    assert.equal(res.status, 413);

    // Appending a forged v5 footer magic cannot bypass readBeast2LogicalBytes
    const footerMagic = new Uint8Array([0x89, 0x45, 0x61, 0x73, 0x74, 0x0D, 0x0A, 0xF5]);
    const forged = new Uint8Array(bomb.byteLength + 16);
    forged.set(bomb, 0);
    forged.set(footerMagic, bomb.byteLength + 8);
    const forgedRes = await app.request('/test', {
      method: 'POST', headers: { 'Content-Type': BEAST2_CONTENT_TYPE }, body: forged,
    });
    assert.equal(forgedRes.status, 400);
    assert.match(await forgedRes.text(), /index footer/);
  });

  it('exposes batch/index/retry CORS headers, varies workspace status ETag by ?path=, and sets Cache-Control correctly', async () => {
    const storage = new InMemoryStorage();
    const { dictHash } = await seedRecord(storage, 20, 10);
    const transfer = new InMemoryTransferBackend({ storage, getRepoPath: () => REPO });

    // CORS exposeHeaders in createServer
    const dir = mkdtempSync(join(tmpdir(), 'e3-cors-p0-'));
    try {
      const repoPath = join(dir, 'repo');
      assert.equal(repoInit(repoPath).success, true);
      const server = await createServer({ singleRepoPath: repoPath, port: 0, host: '127.0.0.1', cors: true });
      await server.start();
      try {
        const corsRes = await fetch(`http://127.0.0.1:${server.port}/health`, { headers: { Origin: 'http://example.com' } });
        const exposed = (corsRes.headers.get('Access-Control-Expose-Headers') ?? '').split(',').map((h: string) => h.trim());
        for (const h of ['Retry-After', 'X-Run-Entries', 'X-Window-Index', 'X-Window-Joined', 'X-Content-SHA256', 'X-Total-Elements']) {
          assert.ok(exposed.includes(h), `CORS exposeHeaders missing ${h}; got ${exposed.join(', ')}`);
        }

        // Deflate bomb (> 64 MiB logical) sent to server control-plane routes & POST /:ws/export returns 413 (not 500 or swallowed)
        const serverBomb = encodeBeast2For(StringType)('Z'.repeat(66 * 1024 * 1024));
        const createBomb = await fetch(`http://127.0.0.1:${server.port}/api/repos/default/workspaces`, {
          method: 'POST', headers: { 'Content-Type': BEAST2_CONTENT_TYPE }, body: serverBomb,
        });
        assert.equal(createBomb.status, 413, 'server maps PayloadTooLargeError to 413');
        const exportBomb = await fetch(`http://127.0.0.1:${server.port}/api/repos/default/workspaces/ws/export`, {
          method: 'POST', headers: { 'Content-Type': BEAST2_CONTENT_TYPE }, body: serverBomb,
        });
        assert.equal(exportBomb.status, 413, 'POST /:ws/export does not swallow PayloadTooLargeError');
      } finally {
        await server.stop();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // getWorkspaceStatus ETag varies with ?path=, is order/duplicate-invariant, and avoids `/` collisions
    const fakeRunner = { isExecutionAlive: async () => false } as never;
    const pathDict = [variant('field', 'inputs'), variant('field', 'dict')];
    const pathEmpty = [variant('field', 'inputs'), variant('field', 'empty')];
    const stAll = await getWorkspaceStatus(storage, fakeRunner, REPO, WS);
    const stDict = await getWorkspaceStatus(storage, fakeRunner, REPO, WS, [pathDict]);
    const stEmpty = await getWorkspaceStatus(storage, fakeRunner, REPO, WS, [pathEmpty]);
    assert.notEqual(stAll.headers.get('ETag'), stDict.headers.get('ETag'));
    assert.notEqual(stDict.headers.get('ETag'), stEmpty.headers.get('ETag'));

    const stPairA = await getWorkspaceStatus(storage, fakeRunner, REPO, WS, [pathDict, pathEmpty]);
    const stPairB = await getWorkspaceStatus(storage, fakeRunner, REPO, WS, [pathEmpty, pathDict, pathDict]);
    assert.equal(stPairA.headers.get('ETag'), stPairB.headers.get('ETag'), 'ETag is order- and duplicate-invariant');

    const stSlashField = await getWorkspaceStatus(storage, fakeRunner, REPO, WS, [[variant('field', 'inputs'), variant('field', 'a/b')]]);
    const stNestedFields = await getWorkspaceStatus(storage, fakeRunner, REPO, WS, [[variant('field', 'inputs'), variant('field', 'a'), variant('field', 'b')]]);
    assert.notEqual(stSlashField.headers.get('ETag'), stNestedFields.headers.get('ETag'), 'field containing / does not collide with nested fields');

    // Passing dict's ETag to unfiltered status must NOT return 304
    const noStale304 = await getWorkspaceStatus(storage, fakeRunner, REPO, WS, undefined, stDict.headers.get('ETag') ?? undefined);
    assert.equal(noStale304.status, 200);

    // Cache-Control headers on objects, errors, and mutable getDataset
    const objApp = new Hono();
    objApp.route('/api/repos/:repo/objects', createObjectRoutes(storage, () => REPO, transfer));
    const smallHash = await storage.objects.write(REPO, encodeBeast2For(StringType)('small'));
    const inlineObj = await objApp.request(`/api/repos/${REPO}/objects/${smallHash}`);
    assert.equal(inlineObj.status, 200);
    assert.equal(inlineObj.headers.get('Cache-Control'), 'private, max-age=31536000, immutable');

    const mutableDs = await getDataset(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'dict')]);
    assert.equal(mutableDs.headers.get('Cache-Control'), 'no-store');
    assert.equal(sendJsonError(new Error('boom')).headers.get('Cache-Control'), 'no-store');

    // Cross-record history cursor isolation over HTTP route
    const recApp = new Hono();
    recApp.route('/api/repos/:repo/workspaces/:ws/records', createWorkspaceRecordRoutes(storage, () => REPO, () => fakeRunner));
    const cA = await storage.objects.write(REPO, encodeBeast2For(RecordCommitType)({
      parent: none, state: dictHash, mutation: '$init', actor: 'test', at: new Date(1), delta: none, args: none,
    }));
    const cB = await storage.objects.write(REPO, encodeBeast2For(RecordCommitType)({
      parent: none, state: dictHash, mutation: '$init', actor: 'test', at: new Date(2), delta: none, args: none,
    }));
    const recAObj = await storage.objects.write(REPO, encodeBeast2For(RecordObjectType)({
      path: 'records/rec_a', mutations: new Map(), indexes: new Map(), migrations: [], sources: new Map(),
    }));
    const recBObj = await storage.objects.write(REPO, encodeBeast2For(RecordObjectType)({
      path: 'records/rec_b', mutations: new Map(), indexes: new Map(), migrations: [], sources: new Map(),
    }));
    const histPkg = await storage.objects.write(REPO, encodeBeast2For(PackageObjectType)({
      tasks: new Map(),
      data: {
        structure: variant('struct', new Map([['records', variant('struct', new Map([
          ['rec_a', variant('value', { type: toEastTypeValue(IntegerType), writable: false })],
          ['rec_b', variant('value', { type: toEastTypeValue(IntegerType), writable: false })],
        ]))]])),
        refs: new Map(),
      },
      functions: new Map(),
      records: new Map([['rec_a', recAObj], ['rec_b', recBObj]]),
      sources: new Map(),
    }));
    await storage.refs.workspaceWrite(REPO, 'hist-ws', encodeBeast2For(WorkspaceRecordType)(some({
      packageName: 'hist', packageVersion: '1.0.0', packageHash: histPkg, deployedAt: new Date(0), currentRunId: none,
    })), null);
    await storage.datasets.write(REPO, 'hist-ws', 'records/rec_a', variant('value', { hash: dictHash, versions: new Map([['.records.rec_a', cA]]) }));
    await storage.datasets.write(REPO, 'hist-ws', 'records/rec_b', variant('value', { hash: dictHash, versions: new Map([['.records.rec_b', cB]]) }));
    const leakAttempt = await recApp.request(`/api/repos/${REPO}/workspaces/hist-ws/records/rec_a/history?from=${cB}`);
    assert.equal(leakAttempt.status, 200);
    const leakBody = decodeBeast2For(ResponseType(RecordHistoryResultType))(new Uint8Array(await leakAttempt.arrayBuffer()));
    assert.equal(leakBody.type, 'success');
    assert.equal(leakBody.value.commits.length, 0, 'foreign record commit cursor rejected over HTTP');

    // Unused helper reference check: findDatasetKeys still works with zero stat() calls
    const fk = await findDatasetKeys(storage, REPO, WS, [variant('field', 'inputs'), variant('field', 'dict')], {
      queries: [{ key: '"k-0001"' }], hash: dictHash,
    });
    assert.equal(fk.status, 200);
    releaseDecodedSegments(storage);
  });
});

describe('PR 3.1 e3-api-server hardening: decodeBody limits, 413/400 error mapping, query/path edge cases', () => {
  it('enforces tight type-section (16 KiB), entry count (65,536), and backReferences=false limits in decodeBody', async () => {
    const app = new Hono();
    app.onError(e3ErrorHandler);
    app.post('/mut', async (c) => {
      await decodeBody(c, MutationsRequestType);
      return c.text('ok');
    });
    app.post('/fn', async (c) => {
      await decodeBody(c, FunctionCallRequestType);
      return c.text('ok');
    });

    // 1. Entry-count bomb: 70,000 empty Blob args (> 65,536 maxEntries) -> HTTP 400 bad_request
    const manyBlobs = encodeBeast2For(MutationsRequestType)({
      asks: [], close: false, from: none,
      saves: [{ mutation: 'm', args: Array.from({ length: 70_000 }, () => new Uint8Array(0)) }],
      actor: none,
      limits: none,
    });
    const entryRes = await app.request('/mut', {
      method: 'POST', headers: { 'Content-Type': BEAST2_CONTENT_TYPE }, body: manyBlobs,
    });
    assert.equal(entryRes.status, 400);
    assert.equal(((await entryRes.json()) as { error: { type: string } }).error.type, 'bad_request');

    // 2. Back-reference aliasing across drafts -> HTTP 400 bad_request
    const sharedArgs = [new Uint8Array([1, 2, 3])];
    const aliasedReq = encodeBeast2For(FunctionCallRequestType)({
      args: [],
      runner: none,
      limits: none,
      drafts: [
        { record: 'r1', mutation: 'm1', args: sharedArgs },
        { record: 'r2', mutation: 'm2', args: sharedArgs },
      ],
    });
    const aliasRes = await app.request('/fn', {
      method: 'POST', headers: { 'Content-Type': BEAST2_CONTENT_TYPE }, body: aliasedReq,
    });
    assert.equal(aliasRes.status, 400);
    assert.equal(((await aliasRes.json()) as { error: { type: string } }).error.type, 'bad_request');

    // 3. Oversized type section (> 16 KiB) declared in v5 header -> HTTP 400 bad_request (never 500)
    // v5 magic + structural kind (0x00) + varint(20_000) = [0xA0, 0x9C, 0x01] + dummy bytes
    const bigTypeSec = new Uint8Array([0x89, 0x45, 0x61, 0x73, 0x74, 0x0D, 0x0A, 0x05, 0x00, 0xA0, 0x9C, 0x01, 0x00, 0x00]);
    const typeRes = await app.request('/mut', {
      method: 'POST', headers: { 'Content-Type': BEAST2_CONTENT_TYPE }, body: bigTypeSec,
    });
    assert.equal(typeRes.status, 400);
    assert.equal(((await typeRes.json()) as { error: { type: string } }).error.type, 'bad_request');

    // 4. POST /workspaces/:ws/export does not swallow Beast2LimitError (returns 400 bad_request via e3ErrorHandler)
    const wsStorage = new InMemoryStorage();
    await wsStorage.repos.create(REPO);
    const wsTransfer = new InMemoryTransferBackend({ storage: wsStorage, getRepoPath: () => REPO });
    const wsApp = new Hono();
    wsApp.onError(e3ErrorHandler);
    wsApp.route('/api/repos/:repo/workspaces', createWorkspaceRoutes(wsStorage, () => REPO, wsTransfer, () => ({} as never)));
    const expLimit = await wsApp.request(`/api/repos/${REPO}/workspaces/${WS}/export`, {
      method: 'POST', headers: { 'Content-Type': BEAST2_CONTENT_TYPE }, body: bigTypeSec,
    });
    assert.equal(expLimit.status, 400);
    assert.equal(((await expLimit.json()) as { error: { type: string } }).error.type, 'bad_request');
  });

  it('returns HTTP 413 (not 200 internal) across all 8 routes for deflate bombs, 400 for Beast2LimitError & RecordHistoryDepthError, and 409 for a write another\'s refused', async () => {
    const storage = new InMemoryStorage();
    await seedRecord(storage, 5, 5);
    const transfer = new InMemoryTransferBackend({ storage, getRepoPath: () => REPO });
    const fakeRunner = {} as never;
    const allowAll = () => 'any' as const;

    const app = new Hono();
    app.onError(e3ErrorHandler);
    app.route('/api/repos/:repo/workspaces/:ws/datasets', createDatasetRoutes(storage, () => REPO, transfer));
    app.route('/api/repos/:repo/workspaces/:ws/records', createWorkspaceRecordRoutes(storage, () => REPO, () => fakeRunner));
    app.route('/api/repos/:repo/packages/:pkg/:version/functions', createPackageFunctionRoutes(storage, () => REPO, () => fakeRunner));
    app.route('/api/repos/:repo/workspaces/:ws/functions', createWorkspaceFunctionRoutes(storage, () => REPO, transfer, () => fakeRunner, {
      access: allowAll, draftAccess: allowEveryDraft,
    }));
    app.route('/api/repos/:repo/workspaces/:ws/one-shot', createOneShotRoutes(storage, () => REPO, transfer, () => fakeRunner, {
      access: allowAll,
    }));

    // Seed a writable String input so PUT /datasets/inputs/note exercises non-collection deflate cap
    const noteHash = await datasetWrite(storage, REPO, 'hi', toEastTypeValue(StringType));
    const pkg = await storage.objects.write(REPO, encodeBeast2For(PackageObjectType)({
      tasks: new Map(),
      data: {
        structure: variant('struct', new Map([['inputs', variant('struct', new Map([
          ['note', variant('value', { type: toEastTypeValue(StringType), writable: true })],
        ]))]])),
        refs: new Map([['inputs/note', variant('value', { hash: noteHash, versions: new Map() })]]),
      },
      functions: new Map(),
      records: new Map(),
      sources: new Map(),
    }));
    await storage.refs.workspaceWrite(REPO, 'put-ws', encodeBeast2For(WorkspaceRecordType)(some({
      packageName: 'put-pkg', packageVersion: '1.0.0', packageHash: pkg, deployedAt: new Date(0), currentRunId: none,
    })), null);
    await storage.datasets.write(REPO, 'put-ws', 'inputs/note', variant('value', { hash: noteHash, versions: new Map() }));

    const bomb = encodeBeast2For(StringType)('Q'.repeat(66 * 1024 * 1024));
    const routes: Array<[string, string, string]> = [
      ['PUT', `/api/repos/${REPO}/workspaces/put-ws/datasets/inputs/note`, 'PUT /datasets/*'],
      ['POST', `/api/repos/${REPO}/workspaces/${WS}/records/plans/mutations`, 'POST /records/:rec/mutations'],
      ['POST', `/api/repos/${REPO}/packages/p/1.0.0/functions/f`, 'POST /packages/.../functions/:fn'],
      ['POST', `/api/repos/${REPO}/workspaces/${WS}/functions/f/calls`, 'POST /workspaces/:ws/functions/:fn/calls'],
      ['POST', `/api/repos/${REPO}/workspaces/${WS}/functions/f`, 'POST /workspaces/:ws/functions/:fn'],
      ['POST', `/api/repos/${REPO}/workspaces/${WS}/one-shot`, 'POST /one-shot'],
      ['POST', `/api/repos/${REPO}/workspaces/${WS}/one-shot/calls`, 'POST /one-shot/calls'],
      ['POST', `/api/repos/${REPO}/workspaces/${WS}/one-shot/split`, 'POST /one-shot/split'],
    ];
    for (const [method, url, label] of routes) {
      const res = await app.request(url, {
        method, headers: { 'Content-Type': BEAST2_CONTENT_TYPE }, body: bomb,
      });
      assert.equal(res.status, 413, `${label} must return 413 on deflate bomb (got ${res.status})`);
      const body = await res.json() as { error: { type: string } };
      assert.equal(body.error.type, 'payload_too_large', label);
      assert.equal(res.headers.get('Cache-Control'), 'no-store', label);
    }

    // e3ErrorHandler maps RecordHistoryDepthError, Beast2LimitError, DatasetPathError -> 400, WorkspaceConflictError -> 409 and PayloadTooLargeError -> 413
    const errApp = new Hono();
    errApp.onError(e3ErrorHandler);
    errApp.get('/depth', () => { throw new RecordHistoryDepthError('plans', 50_000); });
    errApp.get('/limit', () => { throw new Beast2LimitError('maxEntries', 70_000, null, 'too many entries'); });
    errApp.get('/path', () => { throw new DatasetPathError(WS, 'bad', 'invalid segment'); });
    errApp.get('/conflict', () => { throw new WorkspaceConflictError(WS); });
    errApp.get('/large', () => { throw new PayloadTooLargeError('too big'); });

    const rDepth = await errApp.request('/depth');
    assert.equal(rDepth.status, 400);
    assert.equal(((await rDepth.json()) as { error: { type: string } }).error.type, 'history_depth_exceeded');

    const rLimit = await errApp.request('/limit');
    assert.equal(rLimit.status, 400);
    assert.equal(((await rLimit.json()) as { error: { type: string } }).error.type, 'bad_request');

    const rPath = await errApp.request('/path');
    assert.equal(rPath.status, 400);
    assert.equal(((await rPath.json()) as { error: { type: string } }).error.type, 'bad_request');

    const rConflict = await errApp.request('/conflict');
    assert.equal(rConflict.status, 409);
    assert.deepEqual(await rConflict.json(), {
      error: { type: 'workspace_conflict', message: `workspace '${WS}' was changed by another writer, and that change was not written over` },
    });

    const rLarge = await errApp.request('/large');
    assert.equal(rLarge.status, 413);
    assert.equal(((await rLarge.json()) as { error: { type: string } }).error.type, 'payload_too_large');
  });

  it('fixes recursive=true structured 400 + Cache-Control, RFC 9110 q=1., percent-encoded /upload suffix, transfer URIError, and DatasetPathError', async () => {
    const storage = new InMemoryStorage();
    await seedRecord(storage, 5, 5);
    const transfer = new InMemoryTransferBackend({ storage, getRepoPath: () => REPO });
    const app = new Hono();
    app.onError(e3ErrorHandler);
    app.route('/api/repos/:repo/workspaces/:ws/datasets', createTransferRoutes(storage, () => REPO, transfer).api);
    app.route('/api/repos/:repo/workspaces/:ws/datasets', createDatasetRoutes(storage, () => REPO, transfer));

    // recursive=true without list=true returns structured { error: { type: 'bad_request', message } } + Cache-Control: no-store
    for (const url of [
      `/api/repos/${REPO}/workspaces/${WS}/datasets?recursive=true`,
      `/api/repos/${REPO}/workspaces/${WS}/datasets/inputs?recursive=true`,
    ]) {
      const res = await app.request(url);
      assert.equal(res.status, 400);
      assert.equal(res.headers.get('Cache-Control'), 'no-store');
      const body = await res.json() as { error: { type: string; message: string } };
      assert.equal(body.error.type, 'bad_request');
      assert.match(body.error.message, /recursive requires list=true/);
    }

    // RFC 9110 trailing-dot qvalue (`q=1.` accepted, `q=0.` rejected)
    const q1 = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/inputs/dict?find=true&key=%22p-00000%22`, {
      headers: { Accept: `${BEAST2_CONTENT_TYPE};q=1.` },
    });
    assert.equal(q1.status, 200, 'q=1. is valid RFC 9110 qvalue');
    const q0 = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/inputs/dict?find=true&key=%22p-00000%22`, {
      headers: { Accept: `${BEAST2_CONTENT_TYPE};q=0., */*;q=0.5` },
    });
    assert.equal(q0.status, 406, 'explicit q=0. rejects beast2 even with */*');

    // datasetPathOf strips percent-encoded /%75pload suffix
    const pathApp = new Hono();
    pathApp.post('/api/repos/:repo/workspaces/:ws/datasets/*', (c) => c.text(datasetPathOf(c, '/upload')));
    const encRes = await pathApp.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/inputs/dict/%75pload`, { method: 'POST' });
    assert.equal(await encRes.text(), 'inputs/dict');

    // Transfer upload init with malformed percent-encoding returns 400 bad_request (not 200 internal / 500)
    const badPct = await app.request(`/api/repos/${REPO}/workspaces/${WS}/datasets/foo%ZZ/upload?protocol=${TRANSFER_PROTOCOL_VERSION}`, {
      method: 'POST',
      headers: { 'Content-Type': BEAST2_CONTENT_TYPE },
      body: encodeBeast2For(TransferUploadRequestType)({ hash: '0'.repeat(64), size: 10n }),
    });
    assert.equal(badPct.status, 400);
    assert.equal(((await badPct.json()) as { error: { type: string } }).error.type, 'bad_request');

    // DatasetPathError on BEAST2-envelope dataset handlers returns HTTP 400 bad_request JSON
    // (list on a leaf dataset, status/set on a tree node, and empty root path with stream close)
    const leafPath = [variant('field', 'inputs'), variant('field', 'dict')];
    const treePath = [variant('field', 'inputs')];
    let emptyClosed = false;
    const emptyBody = {
      [Symbol.asyncIterator]() {
        return {
          async next() { return { done: false as const, value: new Uint8Array(8) }; },
          async return() { emptyClosed = true; return { done: true as const, value: undefined }; },
        };
      },
    };
    for (const res of [
      await listDatasets(storage, REPO, WS, leafPath),
      await getDatasetStatus(storage, REPO, WS, treePath),
      await setDataset(storage, REPO, WS, treePath, [encodeBeast2For(StringType)('x')]),
      await getDatasetStatus(storage, REPO, WS, []),
      await setDataset(storage, REPO, WS, [], emptyBody),
    ]) {
      assert.equal(res.status, 400);
      assert.equal(((await res.json()) as { error: { type: string } }).error.type, 'bad_request');
    }
    assert.equal(emptyClosed, true, 'setDataset closes body stream when rejecting empty root path');
  });
});
