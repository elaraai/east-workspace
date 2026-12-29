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
 * - A page held to its budget as the same rows of a plain record are, by their
 *   average stored size alone: covering and joined, by page and by runs.
 * - Spans and searches of every shape over sources of every size and overlap,
 *   drawn from a seed, held to the sorted entries: whole, and once a deadline
 *   has passed with some of their segments in hand, from the first on.
 * - What a read costs beside the same read of one collection: the store reads
 *   it makes and the rounds it makes them in, the segments it holds at once, the
 *   rows it decodes and the most of them between two turns of the event loop,
 *   and what it answers when its deadline passes part way, or has passed with
 *   every segment in hand.
 * - Shared `SEGMENT_READ_CONCURRENCY = 8` cap enforced across 12 sources simultaneously.
 * - Deadline discipline: the entries reached on `getDatasetRuns` / `rowsOfRuns`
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
import { randomStream } from '@elaraai/east/internal';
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
  plainState,
  readRecordState,
  resolveRecordIndex,
  splicePrimaryManifest,
  writeRecordState,
  type StorageBackend,
} from '@elaraai/e3-core/portable';
import { InMemoryStorage, encodeInSegmentsOf, storeSegmentsOf } from '@elaraai/e3-core/test';
import { findDatasetKey, getDatasetPage } from './datasets.js';
import { findDatasetKeys, getDatasetRows, getDatasetRuns } from './dataset-batches.js';
import { placeDatasetRuns, withinDatasetRuns } from './dataset-place.js';
import { cachedSegments, elementsOf, keysOf, locateAllIn, openIndexReader, VirtualCompositeIndex, type RowSpan } from './dataset-reads.js';
import type { KeyBound } from './key-search.js';
import {
  STEPS_PER_TURN, SEGMENTS_READ_AHEAD, SEGMENT_READ_CONCURRENCY, DeadlinePassedError, SegmentsAhead, decodedSegmentStats, keepDecodedSegments,
  releaseDecodedSegments,
} from './segments.js';

const REPO = 'test-repo';
const WS = 'main';
const PATH = [variant('field', 'records'), variant('field', 'jobs')];
const PLAIN_PATH = [variant('field', 'records'), variant('field', 'plain')];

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
  /** The state of `plain`, a plain record of the same rows and index. */
  readonly plainHash: string;
  readonly oraclePrimary: SortedMap<CompKey, RowVal>;
  readonly oracleEntries: readonly [EntryKey, string][];
}

/** Seeds a composite record `jobs` with per-source primary & covering entry index `by_group`, and a plain record `plain` of the same rows. */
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

  const plainHash = await writeRecordState(storage, REPO, plainState(
    await datasetWrite(storage, REPO, new SortedMap(allPrimary, primaryKeyCmp), PrimaryType),
    [['by_group', { manifest: await datasetWrite(storage, REPO, new SortedMap(allEntries, entryKeyCmp), IndexCollectionType), index: idxObjHash }]],
  ));
  const plainObjHash = await storage.objects.write(REPO, encodeBeast2For(RecordObjectType)({
    path: 'records/plain',
    mutations: new Map(),
    indexes: new Map([['by_group', idxObjHash]]),
    migrations: [],
    sources: new Map(),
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
      ['plain', variant('value', { type: toEastTypeValue(PrimaryType), writable: false })],
    ]))],
  ]));
  const pkgHash = await storage.objects.write(REPO, encodeBeast2For(PackageObjectType)({
    tasks: new Map(),
    data: {
      structure,
      refs: new Map([
        ['records/jobs', variant('value', { hash: stateHash, versions: new Map() })],
        ['records/plain', variant('value', { hash: plainHash, versions: new Map() })],
      ]),
    },
    functions: new Map(),
    records: new Map([['jobs', recObjHash], ['plain', plainObjHash]]),
    sources: new Map(),
  }));
  await storage.refs.packageWrite(REPO, 'comp', '1.0.0', pkgHash);
  await storage.refs.workspaceWrite(REPO, WS, encodeBeast2For(WorkspaceRecordType)(some({
    packageName: 'comp',
    packageVersion: '1.0.0',
    packageHash: pkgHash,
    deployedAt: new Date(0),
    currentRunId: none,
  })), null);
  await storage.datasets.write(REPO, WS, 'records/jobs', variant('value', { hash: stateHash, versions: new Map() }));
  await storage.datasets.write(REPO, WS, 'records/plain', variant('value', { hash: plainHash, versions: new Map() }));

  allEntries.sort((a, b) => entryKeyCmp(a[0], b[0]));
  return {
    storage,
    stateHash,
    plainHash,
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

  it('holds a page to its budget as a plain record of the same rows does, by their average stored size', async () => {
    // Rows whose text the store compresses to a fraction of what it holds in
    // memory, and one source's far wider than the other's
    const rowsOf = (prefix: string, group: string, n: number, width: number): [string, RowVal][] => Array.from({ length: n }, (_, i) => [
      `${prefix}-${String(i).padStart(5, '0')}`,
      { group: `${group}-${i % 7}`, score: BigInt(i), payload: 'W'.repeat(width) },
    ]);
    const { storage, stateHash, plainHash, oracleEntries } = await seedComposite({
      erp: rowsOf('e', 'z', 9_000, 40), own: rowsOf('o', 'a', 3_000, 2_048), wms: [],
    });
    const records = [['jobs', PATH, stateHash], ['plain', PLAIN_PATH, plainHash]] as const;
    try {
      for (const join of [false, true]) {
        for (const byteBudget of [undefined, 8 * 1024]) {
          const counts: Record<string, number[]> = {};
          for (const [name, path, hash] of records) {
            const resolved = (await resolveRecordIndex(storage, REPO, WS, `records/${name}`, hash, 'by_group'))!;
            const index = await openIndexReader(storage, REPO, resolved);
            const primary = await cachedSegments(storage, REPO, resolved.primary);
            // The rule: the entries, and a joined read's rows, by their average stored size
            const perEntry = index.bytes / index.elementCount + (join ? primary.bytes / primary.elementCount : 0);
            const most = Math.min(10_000, Math.floor((byteBudget ?? 4 * 1024 * 1024) / perEntry));
            const limits = byteBudget === undefined ? {} : { byteBudget };
            const page = await getDatasetPage(storage, REPO, WS, path, { index: 'by_group', hash, offset: 0, limit: 10_000, join }, limits);
            const runs = await getDatasetRuns(storage, REPO, WS, path, { index: 'by_group', hash, runs: [[0, 12_000]], join }, limits);
            counts[name] = [page, runs].map((response) => Number(response.headers.get('X-Page-Count')));
            assert.deepEqual(counts[name], [most, most], `${name}, ${join ? 'joined' : 'covering'}, a budget of ${byteBudget ?? 'the default'}`);
            const window = decodeWindow(new Uint8Array(await page.arrayBuffer()));
            assert.equal(window.length, most);
            assert.ok(equalFor(EntryKeyType)({ ik: window[most - 1]!.ik, k: window[most - 1]!.key }, oracleEntries[most - 1]![0]));
          }
          if (byteBudget === undefined) assert.deepEqual(counts['jobs'], [10_000, 10_000], 'the entries a page takes at most, in both records');
        }
      }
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
      const located = await locateAllIn(instrumented, REPO, vidx, preds);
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

/** An index's entries, each a row of one of 16 sources. */
const SOURCES = Array.from({ length: 16 }, (_, i) => `s${String(i).padStart(2, '0')}`);
const SourceKeyType = VariantType(Object.fromEntries(SOURCES.map((name) => [name, IntegerType])));
const TwinEntryType = StructType({ ik: IntegerType, k: SourceKeyType });
const TwinType = DictType(TwinEntryType, StringType);
type TwinEntry = ValueTypeOf<typeof TwinEntryType>;
const compareTwin = compareFor(TwinEntryType);

/** The same entries over several sources and as one collection, and in order. */
interface Twins {
  readonly storage: StorageBackend;
  readonly composite: VirtualCompositeIndex;
  readonly plain: DatasetSegments;
  readonly entries: readonly TwinEntry[];
  /** The store reads made since {@link Twins.count} last began, and the rounds
   *  they were made in: reads asked while others are out land with them. */
  count(): { reads: number; rounds: number };
}

/**
 * Sources of so many entries each, their keys drawn by `ikOf`, through a
 * backend that lands the reads asked in one turn together, as a store far away
 * does. Their segments are cut as any collection's are, or hold `perSegment`
 * entries each.
 */
async function twins(sizes: readonly number[], ikOf: (row: number, source: number) => bigint, perSegment?: number): Promise<Twins> {
  const raw = new InMemoryStorage();
  await raw.repos.create(REPO);
  let reads = 0;
  let rounds = 0;
  let waiting: (() => void)[] = [];
  const land = (): void => {
    rounds++;
    const landing = waiting;
    waiting = [];
    for (const each of landing) each();
  };
  const objects: StorageBackend['objects'] = new Proxy(raw.objects, {
    get(target, prop) {
      const member = Reflect.get(target, prop, target) as unknown;
      if (typeof member !== 'function') return member;
      return async (...args: unknown[]): Promise<unknown> => {
        if (prop === 'read') {
          reads++;
          await new Promise<void>((resolve) => { if (waiting.push(resolve) === 1) setImmediate(land); });
        }
        return Reflect.apply(member, target, args) as unknown;
      };
    },
  });
  const storage = new Proxy(raw, { get: (target, prop) => (prop === 'objects' ? objects : Reflect.get(target, prop, target) as unknown) }) as StorageBackend;
  keepDecodedSegments(storage, 512 * 1024 * 1024);
  const entries: TwinEntry[] = [];
  const opened: DatasetSegments[] = [];
  const store = async (keys: readonly TwinEntry[]): Promise<DatasetSegments> => {
    const value = new SortedMap(keys.map((key) => [key, `v${key.ik}`] as const), compareTwin);
    return DatasetSegments.open(storage, REPO, perSegment === undefined
      ? await datasetWrite(raw, REPO, value, TwinType) : await storeSegmentsOf(raw, REPO, encodeInSegmentsOf(TwinType, perSegment)(value)));
  };
  for (const [s, size] of sizes.entries()) {
    const own = Array.from({ length: size }, (_, i): TwinEntry => ({ ik: ikOf(i, s), k: variant(SOURCES[s]!, BigInt(i)) }));
    entries.push(...own);
    opened.push(await store(own));
  }
  entries.sort(compareTwin);
  const plain = await store(entries);
  return {
    storage, plain, entries, composite: new VirtualCompositeIndex(opened, toEastTypeValue(TwinType)),
    count() {
      const counted = { reads, rounds };
      reads = 0;
      rounds = 0;
      return counted;
    },
  };
}

/** The steps a read took, each a row decoded or a fence compared, and the most of them between two turns of the event loop. */
async function stepsHeld(read: () => Promise<unknown>): Promise<{ steps: number; longest: number }> {
  const first = decodedSegmentStats().steps;
  let last = first;
  let longest = 0;
  let reading = true;
  const look = (): void => {
    const now = decodedSegmentStats().steps;
    longest = Math.max(longest, now - last);
    last = now;
    if (reading) setImmediate(look);
  };
  setImmediate(look);
  await read();
  reading = false;
  look();
  return { steps: last - first, longest };
}

/** Where each of some keys would fall. */
const boundsAt = (keys: readonly TwinEntry[]): KeyBound[] => keys.map((key) => (entry: unknown) => compareTwin(entry as TwinEntry, key) >= 0);

describe('a composite index read by place and by key, over sources of every size and overlap', () => {
  it('answers any spans and searches as its entries in order do, and past a deadline the first of them', async (t) => {
    const cases = { spans: 0, cut: 0, refused: 0, searches: 0 };
    for (let seed = 1; seed <= 12; seed++) {
      const random = randomStream(seed);
      const draw = (n: number): number => Math.floor(random() * n);
      const oneOf = <T>(of: readonly T[]): T => of[draw(of.length)]!;
      const sizes = Array.from({ length: 2 + draw(seed % 3 === 0 ? 15 : 4) }, () => 1 + draw(oneOf([2, 400, 2_000, 7_000])));
      // How the sources lie over one another: many rows a key; each over the whole of the others; one after another; and at random
      const ikOf = oneOf<(row: number, source: number) => bigint>([
        () => BigInt(draw(5)), (row) => BigInt(row), (row, s) => BigInt(s * 5_000 + row), () => BigInt(draw(100_000)),
      ]);
      const { storage, composite, entries } = await twins(sizes, ikOf);
      const where = `seed ${seed}, sources of ${sizes.join(', ')}`;
      const spansFrom = (first: number): RowSpan[] => {
        const spans: RowSpan[] = [];
        for (let from = first; from < entries.length && spans.length < 200;) {
          const to = Math.min(entries.length, from + 1 + draw(oneOf([1, 5, 70, 3_000])));
          spans.push({ from, to });
          from = to + draw(oneOf([1, 3, 130, 2_000]));
        }
        return spans;
      };
      const assertFirst = (answer: readonly TwinEntry[], spans: readonly RowSpan[], what: string): number => {
        const wanted = spans.flatMap(({ from, to }) => entries.slice(from, to));
        assert.ok(answer.length <= wanted.length, `${where}, ${what}: ${answer.length} of ${wanted.length}`);
        for (const [i, key] of answer.entries()) assert.ok(compareTwin(key, wanted[i]!) === 0, `${where}, ${what}: entry ${i} of [${spans[0]!.from}, …`);
        return wanted.length;
      };
      try {
        for (let k = 0; k < 30; k++) {
          const spans = spansFrom(draw(entries.length));
          // Past its deadline, with the segments of another read kept: what they reach of the spans, from the first
          releaseDecodedSegments(storage);
          const before = draw(3) === 0 ? draw(entries.length) : Math.max(0, spans[0]!.from - draw(300));
          await keysOf(storage, REPO, composite, spansFrom(before).slice(0, 1 + draw(20)));
          try {
            const reached = await keysOf(storage, REPO, composite, spans, Date.now() - 1) as TwinEntry[];
            assert.ok(reached.length > 0, `${where}: some, or a refusal`);
            if (reached.length < assertFirst(reached, spans, 'past its deadline')) cases.cut++;
          } catch (err) {
            assert.ok(err instanceof DeadlinePassedError, String(err));
            cases.refused++;
          }
          const whole = (await elementsOf(storage, REPO, composite, spans) as [TwinEntry, string][]).map(([key]) => key);
          assert.equal(whole.length, assertFirst(whole, spans, 'whole'), where);
          cases.spans++;
        }
        const asked = Array.from({ length: 100 }, (): TwinEntry => {
          const near = oneOf(entries);
          return draw(2) === 0 ? near : { ik: near.ik + BigInt(draw(3) - 1), k: variant(oneOf(SOURCES), BigInt(draw(7_000))) };
        });
        for (const [i, found] of (await locateAllIn(storage, REPO, composite, boundsAt(asked))).entries()) {
          const row = entries.findIndex((key) => compareTwin(key, asked[i]!) >= 0);
          assert.equal(found.row, row < 0 ? entries.length : row, `${where}: search ${i}`);
          assert.ok(found.hasKey ? compareTwin(found.key as TwinEntry, entries[row]!) === 0 : row < 0, `${where}: search ${i}'s key`);
          cases.searches++;
        }
      } finally {
        releaseDecodedSegments(storage);
      }
    }
    t.diagnostic(`${cases.spans} reads by place, ${cases.cut} cut and ${cases.refused} refused past a deadline; ${cases.searches} searches`);
    assert.ok(cases.cut > 20 && cases.refused > 20, 'some reads past their deadline are cut, and some refused');
  });
});

describe('what a read of a composite index costs beside the same read of one collection', () => {
  it('reads the segments its spans need together, as many at a time as a plain read does', async (t) => {
    for (const [sources, per] of [[4, 30_000], [16, 8_000]] as const) {
      const { storage, composite, plain, entries, count } = await twins(new Array<number>(sources).fill(per), (row, s) => BigInt((row * 7919 + s * 131) % 50_000));
      const middle = entries.length >> 1;
      const spread = (n: number): RowSpan[] => Array.from({ length: n }, (_, i) => ({ from: i * Math.floor(entries.length / n), to: i * Math.floor(entries.length / n) + 1 }));
      const reads: readonly (readonly [string, readonly RowSpan[]])[] = [
        ['one row, deep', [{ from: middle + 777, to: middle + 778 }]],
        ['a page of 1,000, deep', [{ from: middle, to: middle + 1_000 }]],
        ['a page of 10,000', [{ from: 5_000, to: 15_000 }]],
        ['a run of 40,000', [{ from: 5_000, to: 45_000 }]],
        ['300 runs of one row', spread(300)],
        ['10,000 runs of one row', spread(10_000)],
      ];
      try {
        for (const [what, spans] of reads) {
          const costs: Record<string, { reads: number; rounds: number }> = {};
          for (const [name, reader] of [['composite', composite], ['plain', plain]] as const) {
            releaseDecodedSegments(storage);
            count();
            const answer = await elementsOf(storage, REPO, reader, spans) as [TwinEntry, string][];
            costs[name] = count();
            const wanted = spans.flatMap(({ from, to }) => entries.slice(from, to));
            assert.equal(answer.length, wanted.length, `${what}, ${name}`);
            for (const [i, key] of wanted.entries()) assert.ok(compareTwin(answer[i]![0], key) === 0, `${what}, ${name}: row ${i}`);
          }
          const { composite: merged, plain: one } = costs;
          t.diagnostic(`${sources} sources, ${what}: ${merged!.reads} reads in ${merged!.rounds} rounds; one collection ${one!.reads} in ${one!.rounds}`);
          assert.equal(merged!.rounds, Math.ceil(merged!.reads / SEGMENT_READ_CONCURRENCY), `${what}: every round but the last is full`);
          // A source's segment that straddles a span's end is read for each
          // source, and so is one beside it, which may hold the end instead
          assert.ok(merged!.reads <= one!.reads + 3 * sources, `${what}: ${merged!.reads} segments, one collection's ${one!.reads}`);
        }
      } finally {
        releaseDecodedSegments(storage);
      }
    }
  });

  it('holds a segment of each source and those read ahead, however many it goes over', async (t) => {
    const sources = 16;
    const { storage, composite, entries } = await twins(new Array<number>(sources).fill(2_000), (row, s) => BigInt((row * 7919 + s * 131) % 50_000), 20);
    const letGo = SegmentsAhead.prototype.letGo;
    let gone = 0;
    let most = 0;
    const before = decodedSegmentStats().decodes;
    // Those walked, less those let go: the most just before one is let go, or at the end
    const count = (): void => { most = Math.max(most, decodedSegmentStats().decodes - before - gone); };
    t.mock.method(SegmentsAhead.prototype, 'letGo', function counted(this: SegmentsAhead, place: number) {
      count();
      gone++;
      letGo.call(this, place);
    });
    try {
      for (const [what, spans] of [
        ['every row', [{ from: 0, to: entries.length }]],
        ['300 runs of one row', Array.from({ length: 300 }, (_, i): RowSpan => ({ from: i * 100, to: i * 100 + 1 }))],
      ] as const) {
        releaseDecodedSegments(storage);
        gone = decodedSegmentStats().decodes - before;
        most = 0;
        const first = gone;
        const keys = await keysOf(storage, REPO, composite, spans) as TwinEntry[];
        count();
        const wanted = spans.flatMap(({ from, to }) => entries.slice(from, to));
        assert.ok(keys.length === wanted.length && keys.every((key, i) => compareTwin(key, wanted[i]!) === 0), what);
        const walked = decodedSegmentStats().decodes - before - first;
        t.diagnostic(`${what}: ${walked} segments walked, at most ${most} held`);
        assert.ok(walked > 1_000, `${what}: ${walked} segments walked`);
        assert.ok(most <= SEGMENTS_READ_AHEAD + 3 * sources, `${what}: ${most} segments held at once`);
      }
    } finally {
      releaseDecodedSegments(storage);
    }
  });

  it('answers the first rows alone when its deadline passes part way, and starts no read after it', async (t) => {
    const { storage, composite, entries } = await twins(new Array<number>(5).fill(2_000), (row, s) => BigInt((row * 7919 + s * 131) % 50_000), 20);
    const before = decodedSegmentStats().decodes;
    // A clock that moves on with each segment walked
    t.mock.method(Date, 'now', () => decodedSegmentStats().decodes - before);
    try {
      const keys = await keysOf(storage, REPO, composite, [{ from: 0, to: entries.length }], 100) as TwinEntry[];
      const walked = decodedSegmentStats().decodes - before;
      assert.ok(walked >= 100 && walked < 100 + SEGMENT_READ_CONCURRENCY, `${walked} segments walked`);
      assert.ok(keys.length > 80 * 20 && keys.length <= walked * 20, `${keys.length} rows of ${walked} segments`);
      assert.ok(keys.every((key, i) => compareTwin(key, entries[i]!) === 0));
    } finally {
      releaseDecodedSegments(storage);
    }
  });

  it('answers whole from the segments in hand once its deadline has passed, as a plain read does', async () => {
    const { storage, composite, plain, entries, count } = await twins(new Array<number>(5).fill(6_000), (row, s) => BigInt((row * 7919 + s * 131) % 3_000));
    const spread = Array.from({ length: 300 }, (_, i): RowSpan => ({ from: i * 90, to: i * 90 + 1 }));
    const bounds = boundsAt(spread.map(({ from }) => entries[from]!));
    try {
      for (const [name, reader] of [['composite', composite], ['plain', plain]] as const) {
        await keysOf(storage, REPO, reader, [{ from: 0, to: entries.length }]);
        count();
        const passed = Date.now() - 1;
        const keys = await keysOf(storage, REPO, reader, spread, passed) as TwinEntry[];
        const elements = await elementsOf(storage, REPO, reader, spread, passed) as [TwinEntry, string][];
        const located = await locateAllIn(storage, REPO, reader, bounds, passed);
        assert.deepEqual([keys.length, elements.length, located.length], [300, 300, 300], name);
        for (const [i, { from }] of spread.entries()) {
          assert.ok(compareTwin(keys[i]!, entries[from]!) === 0 && compareTwin(elements[i]![0], entries[from]!) === 0, `${name}: run ${i}`);
          assert.equal(located[i]!.row, from, `${name}: search ${i}`);
        }
        assert.deepEqual(count(), { reads: 0, rounds: 0 }, `${name}: nothing was read`);
      }
    } finally {
      releaseDecodedSegments(storage);
    }
  });

  it('gives the event loop a turn every so many rows, and passes each row between its runs once', async (t) => {
    const { storage, composite, entries } = await twins(new Array<number>(16).fill(10_000), (row, s) => BigInt(row * 11 + s * 7));
    // The most a request may ask: 10,000 runs, or as many searches of two bounds
    const runs = Array.from({ length: 10_000 }, (_, i): RowSpan => ({ from: i * 16, to: i * 16 + 1 }));
    const bounds = boundsAt(Array.from({ length: 20_000 }, (_, i) => entries[(i * 7919) % entries.length]!));
    try {
      await keysOf(storage, REPO, composite, [{ from: 0, to: entries.length }]);
      const found = await stepsHeld(() => keysOf(storage, REPO, composite, runs));
      const spread = await stepsHeld(() => keysOf(storage, REPO, composite, runs.filter((_, i) => i % 80 === 0)));
      const searched = await stepsHeld(() => locateAllIn(storage, REPO, composite, bounds));
      t.diagnostic(`of ${entries.length} entries over 16 sources: 10,000 runs in ${found.steps} steps, at most ${found.longest} between two turns; `
        + `125 runs in ${spread.steps}; 20,000 bounds in ${searched.steps}, at most ${searched.longest}`);
      assert.ok(found.longest <= 2 * STEPS_PER_TURN, `runs: ${found.longest} steps between two turns of the event loop`);
      assert.ok(searched.longest <= 2 * STEPS_PER_TURN, `searches: ${searched.longest} steps between two turns of the event loop`);
      // Each run is reached from where the last ended: a step an entry when they are close, and few of the entries when they are not
      assert.ok(found.steps <= entries.length + 4 * runs.length, `${found.steps} steps to find 10,000 runs among ${entries.length} entries`);
      assert.ok(spread.steps <= entries.length / 2, `${spread.steps} steps to find 125 runs among ${entries.length} entries`);
    } finally {
      releaseDecodedSegments(storage);
    }
  });
});
