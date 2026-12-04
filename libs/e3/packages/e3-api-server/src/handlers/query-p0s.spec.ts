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
  DictType, IntegerType, SortedMap, StringType, StructType, compareFor, decodeBeast2For, encodeBeast2For,
  encodeBeast2SegmentsFor, none, some, toEastTypeValue, variant,
} from '@elaraai/east';
import { InMemoryTransferBackend, PayloadTooLargeError, datasetWrite, repoInit, writeRecordState } from '@elaraai/e3-core';
import { InMemoryStorage, encodeInSegmentsOf, storeSegmentsOf } from '@elaraai/e3-core/test';
import {
  BEAST2_CONTENT_TYPE, DatasetFindKeysAnswerType, DatasetFindKeysRequestType, DatasetKeyFoundType, DatasetPlaceAnswerType, DatasetPlaceRequestType,
  DatasetRowsRequestType, DatasetWithinAnswerType, DatasetWithinRequestType, PackageObjectType, RecordCommitType,
  RecordHistoryResultType, RecordIndexObjectType, RecordObjectType, TRANSFER_PROTOCOL_VERSION, WorkspaceRecordType, decodeCollectionManifest,
  encodeCollectionManifest, indexCollectionType,
} from '@elaraai/e3-types';
import { decodeBody } from '../beast2.js';
import { sendJsonError } from '../errors.js';
import { ResponseType, TransferUploadRequestType, TransferUploadResponseType } from '../types.js';
import { datasetPathOf } from '../routes/dataset-path.js';
import { createDatasetRoutes } from '../routes/datasets.js';
import { createObjectRoutes } from '../routes/objects.js';
import { createWorkspaceRecordRoutes } from '../routes/records.js';
import { createTransferRoutes } from '../routes/transfer.js';
import { createServer } from '../server.js';
import { findDatasetKeys, getDatasetRows } from './dataset-batches.js';
import { placeDatasetRuns, withinDatasetRuns } from './dataset-place.js';
import { cachedSegments, cachedSegmentsStats, rowsByKey } from './dataset-reads.js';
import { getDataset, getDatasetPage } from './datasets.js';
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
  const stateHash = await writeRecordState(storage, REPO, {
    primary: primaryHash,
    indexes: new Map([['by_due', { manifest: indexHash, index: decl }]]),
  });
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
  })));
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
      const corruptProjState = await writeRecordState(storage, REPO, {
        primary: primaryHash,
        indexes: new Map([['by_corrupt_proj', { manifest: corruptIdxManifest, index: corruptIdxDecl }]]),
      });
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
      const brokenState = await writeRecordState(storage, REPO, {
        primary: emptyPrimary,
        indexes: new Map([['by_due', { manifest: indexHash, index: indexDecl }]]),
      });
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
      assert.equal(rootUpload.status, 200);
      const uploadEnvelope = decodeBeast2For(ResponseType(TransferUploadResponseType))(new Uint8Array(await rootUpload.arrayBuffer()));
      assert.equal(uploadEnvelope.type, 'error');
      assert.notEqual(uploadEnvelope.value.type, 'dataset_not_found', 'root /datasets/upload must not resolve to dataset .upload');
      assert.equal(uploadEnvelope.value.type, 'internal', 'empty root path fails at dataset path check rather than protocol check');
      assert.match((uploadEnvelope.value as { value: { message: string } }).value.message, /root path|cannot set dataset/i);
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
      path: 'records/rec_a', mutations: new Map(), indexes: new Map(), migrations: [],
    }));
    const recBObj = await storage.objects.write(REPO, encodeBeast2For(RecordObjectType)({
      path: 'records/rec_b', mutations: new Map(), indexes: new Map(), migrations: [],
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
    })));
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
