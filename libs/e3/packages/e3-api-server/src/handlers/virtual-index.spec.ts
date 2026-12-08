/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Exhaustive tests for {@link VirtualCompositeIndex} and every composite entry
 * index HTTP handler (`getDatasetPage`, `findDatasetKey`, `findDatasetKeys`,
 * `getDatasetRuns`, `getDatasetRows` (`keysOf`), `placeDatasetRuns`,
 * `withinDatasetRuns`):
 *
 * - Single-source fast path returns raw `DatasetSegments` directly (zero virtual overhead).
 * - Multi-segment 3-source overlapping + disjoint fixtures verified differentially
 *   against a materialized sorted oracle across every query form, span, small gap
 *   (`< 64`), large gap (`>= 64`), covering page, joined page, `place`, `within`,
 *   and `rows` (`keysOf`).
 * - Actual accumulated entry byte budget clamping under heavily skewed source row sizes.
 * - Shared `SEGMENT_READ_CONCURRENCY = 8` cap enforced across 12 sources simultaneously.
 * - Deadline discipline: `partialOnDeadline: true` on `getDatasetRuns` / `rowsOfRuns`
 *   vs strict `503 timed_out` on `placeDatasetRuns` / `withinDatasetRuns` / `findDatasetKeys`.
 * - `SegmentCorruptError` propagation (`400 dataset_not_canonical`).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ArrayType,
  DictType,
  IntegerType,
  NullType,
  OptionType,
  SortedMap,
  StringType,
  StructType,
  VariantType,
  compareFor,
  decodeBeast2For,
  encodeBeast2For,
  equalFor,
  none,
  printFor,
  some,
  toEastTypeValue,
  variant,
  type ValueTypeOf,
} from '@elaraai/east';
import {
  COMPOSITE_RECORD_STATE_KIND,
  CompositeRecordStateType,
  DatasetFindKeysAnswerType,
  DatasetKeyFoundType,
  DatasetPlaceAnswerType,
  DatasetWithinAnswerType,
  PackageObjectType,
  RecordIndexObjectType,
  RecordObjectType,
  WorkspaceRecordType,
  datasetRowsType,
} from '@elaraai/e3-types';
import {
  DatasetSegments,
  datasetWrite,
  readManifest,
  readRecordState,
  resolveRecordIndex,
  splicePrimaryManifest,
  writeRecordState,
  type StorageBackend,
} from '@elaraai/e3-core/portable';
import { InMemoryStorage } from '@elaraai/e3-core';
import { findDatasetKey, getDatasetPage } from './datasets.js';
import { findDatasetKeys, getDatasetRows, getDatasetRuns } from './dataset-batches.js';
import { placeDatasetRuns, withinDatasetRuns } from './dataset-place.js';
import { openIndexReader, VirtualCompositeIndex } from './dataset-reads.js';
import { SEGMENT_READ_CONCURRENCY, releaseDecodedSegments } from './segments.js';

const REPO = 'test-repo';
const WS = 'main';
const PATH = [variant('field', 'records'), variant('field', 'jobs')];

const KeyType = VariantType({ erp: StringType, own: StringType, wms: StringType });
type CompKey = ValueTypeOf<typeof KeyType>;

const RowType = StructType({ group: StringType, score: IntegerType, payload: StringType });
type RowVal = ValueTypeOf<typeof RowType>;

const PrimaryType = DictType(KeyType, RowType);
const IndexKeyType = StructType({ group: StringType, score: IntegerType });
type IkVal = ValueTypeOf<typeof IndexKeyType>;

const EntryKeyType = StructType({ ik: IndexKeyType, k: KeyType });
type EntryKey = ValueTypeOf<typeof EntryKeyType>;

const IndexCollectionType = DictType(EntryKeyType, StringType);
const IndexWindowType = ArrayType(StructType({
  ik: IndexKeyType,
  key: KeyType,
  value: StringType,
  row: OptionType(RowType),
}));

const primaryKeyCmp = compareFor(KeyType);
const entryKeyCmp = compareFor(EntryKeyType);
const printEntryKey = printFor(EntryKeyType);
const printIk = printFor(IndexKeyType);

const decodeKeyFound = decodeBeast2For(DatasetKeyFoundType);
const decodeFindKeys = decodeBeast2For(DatasetFindKeysAnswerType);
const decodeWindow = decodeBeast2For(IndexWindowType);
const decodePlace = decodeBeast2For(DatasetPlaceAnswerType);
const decodeWithin = decodeBeast2For(DatasetWithinAnswerType);
const decodeRows = decodeBeast2For(datasetRowsType(KeyType, RowType));

interface SeededComposite {
  readonly storage: InMemoryStorage;
  readonly stateHash: string;
  readonly oraclePrimary: SortedMap<CompKey, RowVal>;
  readonly oracleEntries: readonly [EntryKey, string][];
}

/** Seeds a composite record `jobs` with per-source primary & covering entry index `by_group`. */
async function seedComposite(
  rowsBySource: Record<'erp' | 'own' | 'wms', readonly [string, RowVal][]>,
): Promise<SeededComposite> {
  const storage = new InMemoryStorage();
  await storage.repos.create(REPO);

  const sourceNames = ['erp', 'own', 'wms'] as const;
  const sourcePrimaries = new Map<string, string>();
  const sourceIndexes = new Map<string, string>();
  const allPrimary: [CompKey, RowVal][] = [];
  const allEntries: [EntryKey, string][] = [];

  for (const s of sourceNames) {
    const pPairs: [CompKey, RowVal][] = rowsBySource[s].map(([id, row]) => [variant(s, id) as CompKey, row]);
    const ePairs: [EntryKey, string][] = pPairs.map(([k, row]) => [{ ik: { group: row.group, score: row.score }, k }, row.payload]);
    allPrimary.push(...pPairs);
    allEntries.push(...ePairs);
    sourcePrimaries.set(s, await datasetWrite(storage, REPO, new SortedMap(pPairs, primaryKeyCmp), PrimaryType));
    sourceIndexes.set(s, await datasetWrite(storage, REPO, new SortedMap(ePairs, entryKeyCmp), IndexCollectionType));
  }

  const splicedPrimary = await splicePrimaryManifest(storage, REPO, sourcePrimaries, toEastTypeValue(PrimaryType));
  const dummyIr = await storage.objects.write(REPO, new Uint8Array([1, 2, 3]));
  const idxObjHash = await storage.objects.write(REPO, encodeBeast2For(RecordIndexObjectType)({
    keyIr: dummyIr,
    multi: false,
    valueIr: none,
    keyType: toEastTypeValue(IndexKeyType),
    valueType: toEastTypeValue(StringType),
    buildIr: dummyIr,
    runner: variant('east_node', { platforms: [], decode: variant('lazy', null) }),
    form: variant('entries', null),
  }));

  const stateHash = await storage.objects.write(REPO, encodeBeast2For(CompositeRecordStateType)({
    kind: COMPOSITE_RECORD_STATE_KIND,
    primary: splicedPrimary,
    sources: sourcePrimaries,
    indexes: new Map([['by_group', { index: idxObjHash, sources: sourceIndexes, merged: none }]]),
  }));

  const recObjHash = await storage.objects.write(REPO, encodeBeast2For(RecordObjectType)({
    path: 'records/jobs',
    mutations: new Map(),
    indexes: new Map([['by_group', idxObjHash]]),
    migrations: [],
    sources: new Map([
      ['erp', { keyType: toEastTypeValue(StringType), kind: variant('mutations', null) }],
      ['own', { keyType: toEastTypeValue(StringType), kind: variant('mutations', null) }],
      ['wms', { keyType: toEastTypeValue(StringType), kind: variant('mutations', null) }],
    ]),
  }));

  const structure = variant('struct', new Map([
    ['records', variant('struct', new Map([
      ['jobs', variant('value', { type: toEastTypeValue(PrimaryType), writable: false })],
    ]))],
  ]));
  const pkgHash = await storage.objects.write(REPO, encodeBeast2For(PackageObjectType)({
    tasks: new Map(),
    data: { structure, refs: new Map([['records/jobs', variant('value', { hash: stateHash, versions: new Map() })]]) },
    functions: new Map(),
    records: new Map([['jobs', recObjHash]]),
    sources: new Map(),
  }));
  await storage.refs.packageWrite(REPO, 'comp', '1.0.0', pkgHash);
  await storage.refs.workspaceWrite(REPO, WS, encodeBeast2For(WorkspaceRecordType)(some({
    packageName: 'comp',
    packageVersion: '1.0.0',
    packageHash: pkgHash,
    deployedAt: new Date(0),
    currentRunId: none,
  })));
  await storage.datasets.write(REPO, WS, 'records/jobs', variant('value', { hash: stateHash, versions: new Map() }));

  allEntries.sort((a, b) => entryKeyCmp(a[0], b[0]));
  return {
    storage,
    stateHash,
    oraclePrimary: new SortedMap(allPrimary, primaryKeyCmp),
    oracleEntries: allEntries,
  };
}

describe('VirtualCompositeIndex and HTTP composite index handlers', () => {
  it('uses single-source DatasetSegments fast path when <= 1 source is non-empty', async () => {
    const empty = await seedComposite({ erp: [], own: [], wms: [] });
    const resEmpty = (await resolveRecordIndex(empty.storage, REPO, WS, 'records/jobs', empty.stateHash, 'by_group'))!;
    assert.equal(resEmpty.kind, 'composite');
    const readerEmpty = await openIndexReader(empty.storage, REPO, resEmpty);
    assert.ok(readerEmpty instanceof DatasetSegments, '0 non-empty sources returns DatasetSegments fast path');
    assert.equal(readerEmpty.elementCount, 0);

    const oneSource = await seedComposite({
      erp: [],
      own: [['o1', { group: 'alpha', score: 10n, payload: 'p1' }]],
      wms: [],
    });
    const resOne = (await resolveRecordIndex(oneSource.storage, REPO, WS, 'records/jobs', oneSource.stateHash, 'by_group'))!;
    assert.equal(resOne.kind, 'composite');
    const readerOne = await openIndexReader(oneSource.storage, REPO, resOne);
    assert.ok(readerOne instanceof DatasetSegments, '1 non-empty source returns DatasetSegments fast path');
    assert.equal(readerOne.elementCount, 1);

    releaseDecodedSegments(empty.storage);
    releaseDecodedSegments(oneSource.storage);
  });

  it('matches a materialized sorted oracle across multi-segment overlapping sources on every HTTP endpoint', async () => {
    // 2,400 rows per source (7,200 total, multiple BEAST2 segments per source) with heavily overlapping `ik` values!
    const makeRows = (prefix: string, n: number, groupOffset: number): [string, RowVal][] =>
      Array.from({ length: n }, (_, i) => [
        `${prefix}-${String(i).padStart(5, '0')}`,
        {
          group: `g-${String((i + groupOffset) % 40).padStart(2, '0')}`,
          score: BigInt((i * 7 + groupOffset) % 100),
          payload: `v-${prefix}-${i}`,
        },
      ]);

    const { storage, stateHash, oraclePrimary, oracleEntries } = await seedComposite({
      erp: makeRows('e', 2_400, 0),
      own: makeRows('o', 2_400, 5),
      wms: makeRows('w', 2_400, 11),
    });

    try {
      const resolved = (await resolveRecordIndex(storage, REPO, WS, 'records/jobs', stateHash, 'by_group'))!;
      assert.equal(resolved.kind, 'composite');
      const reader = await openIndexReader(storage, REPO, resolved);
      assert.ok(reader instanceof VirtualCompositeIndex);
      assert.equal(reader.elementCount, oracleEntries.length);
      for (const src of reader.sources) {
        assert.ok(src.segmentCount >= 2, `each source spans >= 2 segments (got ${src.segmentCount})`);
      }

      // 1. ?find (key, prefix/fields, from/to range)
      const probeIks: IkVal[] = [
        oracleEntries[0]![0].ik,
        oracleEntries[1_234]![0].ik,
        oracleEntries[5_555]![0].ik,
        { group: 'g-99', score: 999n }, // miss
      ];
      for (const ik of probeIks) {
        const res = await findDatasetKey(storage, REPO, WS, PATH, { index: 'by_group', hash: stateHash, key: printIk(ik) });
        assert.equal(res.status, 200);
        const found = decodeKeyFound(new Uint8Array(await res.arrayBuffer()));
        const expectedFirst = oracleEntries.findIndex(([k]) => compareFor(IndexKeyType)(k.ik, ik) >= 0);
        const expectedRow = expectedFirst === -1 ? oracleEntries.length : expectedFirst;
        const expectedCount = oracleEntries.filter(([k]) => compareFor(IndexKeyType)(k.ik, ik) === 0).length;
        assert.equal(found.found, expectedCount > 0);
        assert.equal(Number(found.row), expectedRow);
        assert.equal(Number(found.count), expectedCount);
      }

      // 2. ?findKeys batch (prefix + fields + from/to)
      const batchRes = await findDatasetKeys(storage, REPO, WS, PATH, {
        index: 'by_group',
        hash: stateHash,
        queries: [
          { fields: ['"g-10"'] },
          { prefix: 'g-1' },
          { from: ['"g-05"', '20'], to: ['"g-08"', '50'] },
          { key: printIk(oracleEntries[3_333]![0].ik) },
        ],
      });
      assert.equal(batchRes.status, 200);
      const batchFound = decodeFindKeys(new Uint8Array(await batchRes.arrayBuffer()));
      assert.equal(batchFound.length, 4);
      // Verify `fields: ['"g-10"']`
      const g10First = oracleEntries.findIndex(([k]) => k.ik.group === 'g-10');
      const g10Count = oracleEntries.filter(([k]) => k.ik.group === 'g-10').length;
      assert.equal(Number(batchFound[0]!.row), g10First);
      assert.equal(Number(batchFound[0]!.count), g10Count);
      // Verify `prefix: 'g-1'`
      const g1xFirst = oracleEntries.findIndex(([k]) => k.ik.group.startsWith('g-1'));
      const g1xCount = oracleEntries.filter(([k]) => k.ik.group.startsWith('g-1')).length;
      assert.equal(Number(batchFound[1]!.row), g1xFirst);
      assert.equal(Number(batchFound[1]!.count), g1xCount);

      // 3. ?page (covering & joined across multiple offsets spanning segment seams)
      for (const offset of [0, 317, 2_500, 7_150]) {
        const limit = 75;
        const covRes = await getDatasetPage(storage, REPO, WS, PATH, { index: 'by_group', hash: stateHash, offset, limit });
        assert.equal(covRes.status, 200);
        const covPage = decodeWindow(new Uint8Array(await covRes.arrayBuffer()));
        const expectedSlice = oracleEntries.slice(offset, offset + limit);
        assert.equal(covPage.length, expectedSlice.length);
        for (let i = 0; i < expectedSlice.length; i++) {
          assert.ok(equalFor(EntryKeyType)({ ik: covPage[i]!.ik, k: covPage[i]!.key }, expectedSlice[i]![0]));
          assert.equal(covPage[i]!.value, expectedSlice[i]![1]);
          assert.equal(covPage[i]!.row.type, 'none');
        }

        const joinRes = await getDatasetPage(storage, REPO, WS, PATH, { index: 'by_group', hash: stateHash, offset, limit, join: true });
        assert.equal(joinRes.status, 200);
        const joinPage = decodeWindow(new Uint8Array(await joinRes.arrayBuffer()));
        assert.equal(joinPage.length, expectedSlice.length);
        for (let i = 0; i < expectedSlice.length; i++) {
          assert.equal(joinPage[i]!.row.type, 'some');
          assert.deepEqual(joinPage[i]!.row.value, oraclePrimary.get(expectedSlice[i]![0].k));
        }
      }

      // 4. ?runs (mixing small gap < 64 and large gap >= 64, covering & joined)
      const runs: readonly [number, number][] = [[10, 15], [40, 12], [3_000, 20], [3_030, 8], [7_190, 10]];
      const runsRes = await getDatasetRuns(storage, REPO, WS, PATH, { index: 'by_group', hash: stateHash, runs, join: true });
      assert.equal(runsRes.status, 200);
      const runsPage = decodeWindow(new Uint8Array(await runsRes.arrayBuffer()));
      const expectedRuns = runs.flatMap(([r, c]) => oracleEntries.slice(r, r + c));
      assert.equal(runsPage.length, expectedRuns.length);
      for (let i = 0; i < expectedRuns.length; i++) {
        assert.ok(equalFor(EntryKeyType)({ ik: runsPage[i]!.ik, k: runsPage[i]!.key }, expectedRuns[i]![0]));
        assert.equal(runsPage[i]!.row.type, 'some');
        assert.deepEqual(runsPage[i]!.row.value, oraclePrimary.get(expectedRuns[i]![0].k));
      }

      // 5. ?rows (`keysOf` reading primary rows via composite entry index runs)
      const rowsRes = await getDatasetRows(storage, REPO, WS, PATH, {
        hash: stateHash,
        keysOf: { path: PATH, index: 'by_group', runs, hash: stateHash },
      });
      assert.equal(rowsRes.status, 200);
      const rowsAns = decodeRows(new Uint8Array(await rowsRes.arrayBuffer()));
      assert.equal(rowsAns.length, expectedRuns.length);
      for (let i = 0; i < expectedRuns.length; i++) {
        assert.ok(equalFor(KeyType)(rowsAns[i]!.key, expectedRuns[i]![0].k));
        assert.equal(rowsAns[i]!.row.type, 'some');
        assert.deepEqual(rowsAns[i]!.row.value, oraclePrimary.get(expectedRuns[i]![0].k));
      }

      // 6. ?place (places composite index runs into spliced primary segments)
      const placeRes = await placeDatasetRuns(storage, REPO, WS, PATH, { index: 'by_group', hash: stateHash, runs });
      assert.equal(placeRes.status, 200);
      const placed = decodePlace(new Uint8Array(await placeRes.arrayBuffer()));
      assert.equal(Number(placed.placed), expectedRuns.length);
      const totalPlacedRows = placed.segments.reduce((sum, seg) => sum + Number(seg.rows), 0);
      assert.equal(totalPlacedRows, expectedRuns.length);

      // 7. ?within (membership probes across multiple disjoint runs, both in and out)
      const probeIndices = [0, 9, 10, 24, 25, 40, 51, 52, 2_999, 3_000, 3_019, 3_020, 3_030, 3_037, 7_195, 7_199];
      const probeKeys = probeIndices.map((idx) => printEntryKey(oracleEntries[idx]![0]));
      const withinRes = await withinDatasetRuns(storage, REPO, WS, PATH, {
        index: 'by_group', hash: stateHash, runs, keys: probeKeys,
      });
      assert.equal(withinRes.status, 200);
      const withinAns = decodeWithin(new Uint8Array(await withinRes.arrayBuffer()));
      const expectedWithin = probeIndices.map((idx) => runs.some(([start, count]) => idx >= start && idx < start + count));
      assert.deepEqual(withinAns, expectedWithin);
    } finally {
      releaseDecodedSegments(storage);
    }
  });

  it('enforces actual accumulated entry byte budget under heavily skewed source row sizes', async () => {
    // Source `erp` holds 2,000 tiny rows (~20 B each), while `own` holds 30 wide rows (16 KiB each)
    // landing in group 'a-heavy' right at offset 0!
    const tinyErp: [string, RowVal][] = Array.from({ length: 2_000 }, (_, i) => [
      `e-${String(i).padStart(4, '0')}`,
      { group: 'z-tiny', score: BigInt(i), payload: 'x' },
    ]);
    const wideOwn: [string, RowVal][] = Array.from({ length: 30 }, (_, i) => [
      `o-${String(i).padStart(4, '0')}`,
      { group: 'a-heavy', score: BigInt(i), payload: 'W'.repeat(16_384) },
    ]);
    const { storage, stateHash } = await seedComposite({ erp: tinyErp, own: wideOwn, wms: [] });

    try {
      // Request 500 rows from offset 0 with a 64 KiB byteBudget:
      // Global avg bytes would allow hundreds of rows, but actual accumulated entry bytes caps it around ~3–4 rows!
      const res = await getDatasetPage(storage, REPO, WS, PATH, {
        index: 'by_group', hash: stateHash, offset: 0, limit: 500,
      }, { byteBudget: 64 * 1024 });
      assert.equal(res.status, 200);
      const page = decodeWindow(new Uint8Array(await res.arrayBuffer()));
      assert.ok(page.length >= 1, 'always emits at least 1 entry');
      assert.ok(page.length <= 5, `actual entry byte budget clamped skewed wide rows (got ${page.length})`);
    } finally {
      releaseDecodedSegments(storage);
    }
  });

  it('enforces the single SEGMENT_READ_CONCURRENCY=8 cap across 12 composite sources and handles deadlines & corruption', async () => {
    // Build a 12-source VirtualCompositeIndex directly over an instrumented StorageBackend
    const rawStorage = new InMemoryStorage();
    await rawStorage.repos.create(REPO);

    const cases: Record<string, typeof StringType> = {};
    const names: string[] = [];
    for (let i = 0; i < 12; i++) {
      const name = `s${String(i).padStart(2, '0')}`;
      names.push(name);
      cases[name] = StringType;
    }
    const K12 = VariantType(cases);
    const EK12 = StructType({ ik: StringType, k: K12 });
    const Idx12 = DictType(EK12, NullType);
    const cmp12 = compareFor(EK12);

    const manifests: DatasetSegments[] = [];
    for (let i = 0; i < 12; i++) {
      const name = names[i]!;
      const pairs: [ValueTypeOf<typeof EK12>, null][] = Array.from({ length: 600 }, (_, r) => [
        { ik: `k-${String(r % 200).padStart(4, '0')}`, k: variant(name, `id-${String(r).padStart(4, '0')}`) as ValueTypeOf<typeof K12> },
        null,
      ]);
      const hash = await datasetWrite(rawStorage, REPO, new SortedMap(pairs, cmp12), Idx12);
      manifests.push(await DatasetSegments.open(rawStorage, REPO, hash));
    }

    let inFlight = 0;
    let maxInFlight = 0;
    const countedObjects: StorageBackend['objects'] = new Proxy(rawStorage.objects, {
      get(target, prop, receiver) {
        const fn = Reflect.get(target, prop, receiver) as unknown;
        if (prop === 'read' && typeof fn === 'function') {
          return async (...args: unknown[]) => {
            inFlight++;
            if (inFlight > maxInFlight) maxInFlight = inFlight;
            await new Promise((r) => setTimeout(r, 4));
            try {
              return await (fn as (...a: unknown[]) => Promise<unknown>).apply(target, args);
            } finally {
              inFlight--;
            }
          };
        }
        return fn;
      },
    });
    const instrumented: StorageBackend = new Proxy(rawStorage, {
      get(target, prop, receiver) {
        if (prop === 'objects') return countedObjects;
        const val = Reflect.get(target, prop, receiver) as unknown;
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
    // Re-open manifests bound to instrumented storage so segment reads go through it
    const boundManifests: DatasetSegments[] = [];
    for (const m of manifests) {
      boundManifests.push(await DatasetSegments.open(instrumented, REPO, m.hash));
    }

    try {
      const vidx = new VirtualCompositeIndex(boundManifests, toEastTypeValue(Idx12));
      // Batch 20 predicates hitting uncached segments across all 12 sources simultaneously
      const preds = Array.from({ length: 20 }, (_, i) => {
        const target = `k-${String(i * 9 + 3).padStart(4, '0')}`;
        return (ek: unknown) => compareFor(StringType)((ek as { ik: string }).ik, target) >= 0;
      });
      const located = await vidx.locateAll(instrumented, REPO, preds);
      assert.equal(located.length, 20);
      assert.ok(maxInFlight > 0, 'actually read segments from storage');
      assert.ok(
        maxInFlight <= SEGMENT_READ_CONCURRENCY,
        `max in-flight segment reads (${maxInFlight}) must stay <= SEGMENT_READ_CONCURRENCY (${SEGMENT_READ_CONCURRENCY}) across 12 sources`,
      );

      // Strict vs partial deadline test on a fresh uncached storage instance
      const { storage: dStorage, stateHash: dHash } = await seedComposite({
        erp: Array.from({ length: 2_000 }, (_, i) => [`e-${String(i).padStart(4, '0')}`, { group: 'a', score: BigInt(i), payload: 'p' }]),
        own: Array.from({ length: 2_000 }, (_, i) => [`o-${String(i).padStart(4, '0')}`, { group: 'a', score: BigInt(i), payload: 'p' }]),
        wms: [],
      });
      try {
        const expired = Date.now() - 1;
        // Strict: placeDatasetRuns & withinDatasetRuns & findDatasetKeys must answer 503 timed_out
        const placeTimeout = await placeDatasetRuns(dStorage, REPO, WS, PATH, {
          index: 'by_group', hash: dHash, runs: [[1_500, 10]],
        }, { deadline: expired });
        assert.equal(placeTimeout.status, 503);

        const withinTimeout = await withinDatasetRuns(dStorage, REPO, WS, PATH, {
          index: 'by_group', hash: dHash, runs: [[1_500, 10]], keys: [printEntryKey({ ik: { group: 'a', score: 1n }, k: variant('erp', 'e-0001') })],
        }, { deadline: expired });
        assert.equal(withinTimeout.status, 503);

        const findTimeout = await findDatasetKeys(dStorage, REPO, WS, PATH, {
          index: 'by_group', hash: dHash, queries: [{ key: printIk({ group: 'a', score: 1_500n }) }],
        }, { deadline: expired });
        assert.equal(findTimeout.status, 503);

        // Partial on deadline: warm segment 0 (rows 0..10), leave far run uncached, pass expired deadline to getDatasetRuns -> returns partial prefix!
        const warmRes = await getDatasetPage(dStorage, REPO, WS, PATH, { index: 'by_group', hash: dHash, offset: 0, limit: 5 });
        assert.equal(warmRes.status, 200);
        const partialRuns = await getDatasetRuns(dStorage, REPO, WS, PATH, {
          index: 'by_group', hash: dHash, runs: [[0, 3], [3_500, 3]],
        }, { deadline: Date.now() - 1 });
        assert.equal(partialRuns.status, 200);
        assert.equal(partialRuns.headers.get('X-Page-Count'), '3', 'returned warmed prefix before unread far segment');

        // Corrupt segment propagation -> 400 dataset_not_canonical
        const resIdx = (await resolveRecordIndex(dStorage, REPO, WS, 'records/jobs', dHash, 'by_group'))!;
        assert.equal(resIdx.kind, 'composite');
        const ownManifest = (await readManifest(dStorage, REPO, resIdx.sources.get('own')!))!;
        const segHash = ownManifest.entries[ownManifest.entries.length - 1]!.hash;
        // Overwrite segment bytes in memory store with corrupt garbage under same hash key
        const corruptObjects: StorageBackend['objects'] = new Proxy(dStorage.objects, {
          get(target, prop, receiver) {
            const fn = Reflect.get(target, prop, receiver) as unknown;
            if (prop === 'read' && typeof fn === 'function') {
              return async (repoArg: string, hashArg: string) => {
                if (hashArg === segHash) return new Uint8Array([0xff, 0x00, 0xde, 0xad]);
                return (fn as (r: string, h: string) => Promise<Uint8Array>).call(target, repoArg, hashArg);
              };
            }
            return fn;
          },
        });
        const corruptStorage: StorageBackend = new Proxy(dStorage, {
          get(target, prop, receiver) {
            if (prop === 'objects') return corruptObjects;
            const val = Reflect.get(target, prop, receiver) as unknown;
            return typeof val === 'function' ? val.bind(target) : val;
          },
        });
        const corruptRes = await getDatasetPage(corruptStorage, REPO, WS, PATH, {
          index: 'by_group', hash: dHash, offset: 3_990, limit: 10,
        });
        assert.equal(corruptRes.status, 400);
        const body = await corruptRes.json() as { error: { type: string } };
        assert.equal(body.error.type, 'dataset_not_canonical');

        // Corrupt 0-source composite entry index encountered during `openIndexReader`
        // must return 400 `dataset_not_canonical` across page, runs, place, and findKeys (never 500).
        const origStateRef = (await dStorage.datasets.read(REPO, WS, 'records/jobs'))!;
        assert.equal(origStateRef.type, 'value');
        const origCompState = await readRecordState(dStorage, REPO, dHash);
        assert.equal(origCompState.kind, 'composite');
        const emptySourcesIndexes = new Map(origCompState.indexes);
        const origByGroup = origCompState.indexes.get('by_group')!;
        emptySourcesIndexes.set('by_group', { index: origByGroup.index, sources: new Map(), merged: none });
        const emptySourcesHash = await writeRecordState(dStorage, REPO, {
          kind: 'composite',
          primary: origCompState.primary,
          sources: origCompState.sources,
          indexes: emptySourcesIndexes,
        });
        await dStorage.datasets.write(REPO, WS, 'records/jobs', variant('value', {
          hash: emptySourcesHash,
          versions: origStateRef.value.versions,
        }));

        const badOpenPage = await getDatasetPage(dStorage, REPO, WS, PATH, {
          index: 'by_group', hash: emptySourcesHash, offset: 0, limit: 5,
        });
        assert.equal(badOpenPage.status, 400);
        assert.equal((await badOpenPage.json() as { error: { type: string } }).error.type, 'dataset_not_canonical');

        const badOpenRuns = await getDatasetRuns(dStorage, REPO, WS, PATH, {
          index: 'by_group', hash: emptySourcesHash, runs: [[0, 1]],
        });
        assert.equal(badOpenRuns.status, 400);
        assert.equal((await badOpenRuns.json() as { error: { type: string } }).error.type, 'dataset_not_canonical');

        const badOpenPlace = await placeDatasetRuns(dStorage, REPO, WS, PATH, {
          index: 'by_group', hash: emptySourcesHash, runs: [[0, 1]],
        });
        assert.equal(badOpenPlace.status, 400);
        assert.equal((await badOpenPlace.json() as { error: { type: string } }).error.type, 'dataset_not_canonical');

        const badOpenFind = await findDatasetKeys(dStorage, REPO, WS, PATH, {
          index: 'by_group', hash: emptySourcesHash, queries: [{ key: printIk({ group: 'a', score: 1n }) }],
        });
        assert.equal(badOpenFind.status, 400);
        assert.equal((await badOpenFind.json() as { error: { type: string } }).error.type, 'dataset_not_canonical');

        releaseDecodedSegments(corruptStorage);
      } finally {
        releaseDecodedSegments(dStorage);
      }
    } finally {
      releaseDecodedSegments(rawStorage);
      releaseDecodedSegments(instrumented);
    }
  });
});
