/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  ArrayType,
  AsyncFunctionType,
  BlobType,
  BooleanType,
  DateTimeType,
  DictType,
  East,
  FloatType,
  FunctionType,
  IntegerType,
  MatrixType,
  NeverType,
  NullType,
  OptionType,
  PatchType,
  RecursiveType,
  RefType,
  SetType,
  SortedMap,
  SortedSet,
  StringType,
  StructType,
  VariantType,
  VectorType,
  compareFor,
  diffFor,
  encodeBeast2For,
  equalFor,
  isValueOf,
  none,
  some,
  toEastTypeValue,
  variant,
  type EastTypeValue,
  type ValueTypeOf,
} from '@elaraai/east';
import { randomStream } from '@elaraai/east/internal';
import e3 from '@elaraai/e3';
import {
  ADVERSARIAL_DATETIMES,
  ADVERSARIAL_FLOATS,
  ADVERSARIAL_INTEGERS,
  ADVERSARIAL_STRINGS,
  SCHEDULE_BOUNDARY_DATETIMES,
  adversarialValueFor,
  checkPureDataType,
  isValidCollectionKeyType,
  runRecordOracleFuzz,
  verifyCollectionManifest,
  verifyRecordInvariants,
} from './record-oracle.js';
import { InProcessUnitRunner, SimulatedCluster, assertReferentialIntegrity } from './sim-cluster.js';
import { LocalStorage } from '../storage/local/index.js';
import { LocalTaskRunner } from '../execution/LocalTaskRunner.js';
import { readTestPieceBytesFrom } from '../execution/pieces.js';
import { repoGc } from '../gc.js';
import { packageImport } from '../package-files.js';
import { readRecordState, recordCompact, recordHistory, recordMutate, recordReindex } from '../records.js';
import { workspaceCreate } from '../workspaces.js';
import { workspaceDeploy } from '../workspace-files.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from '../test-helpers.js';

const strCmp = compareFor(StringType);
const strEq = equalFor(StringType);
const intEq = equalFor(IntegerType);
const floatEq = equalFor(FloatType);
const dtEq = equalFor(DateTimeType);
const encodeStr = encodeBeast2For(StringType);
const encodeInt = encodeBeast2For(IntegerType);

// =============================================================================
// Schema A: All 8 flat/spatial/time/summary index kinds on one record
// =============================================================================

const JobRowType = StructType({
  hall: StringType,
  press: StringType,
  priority: IntegerType,
  tags: SetType(StringType),
  start: OptionType(DateTimeType),
  end: OptionType(DateTimeType),
  x: OptionType(FloatType),
  y: OptionType(FloatType),
  w: FloatType,
  h: FloatType,
});
const JobsType = DictType(StringType, JobRowType);
type JobRow = ValueTypeOf<typeof JobRowType>;

const HALLS = ['H0', 'H1', 'H2', 'H3'] as const;
const PRESSES = ['P0', 'P1', 'P2', 'P3', 'P4', 'P5'] as const;
const TAGS = ['rush', 'vip', 'night', 'qa', 'hold'] as const;
const BASE_SCHEDULE_MS = SCHEDULE_BOUNDARY_DATETIMES[0]!.getTime();

function makeJobRow(next: () => number): JobRow {
  const hall = HALLS[Math.floor(next() * HALLS.length)]!;
  const press = PRESSES[Math.floor(next() * PRESSES.length)]!;
  const priority = BigInt(Math.floor(next() * 10) - 2);
  const tagSet = new SortedSet<string>(undefined, strCmp);
  const tagCount = Math.floor(next() * 4);
  for (let i = 0; i < tagCount; i++) {
    tagSet.add(TAGS[Math.floor(next() * TAGS.length)]!);
  }

  const timeRoll = next();
  let start: ValueTypeOf<ReturnType<typeof OptionType<typeof DateTimeType>>>;
  let end: ValueTypeOf<ReturnType<typeof OptionType<typeof DateTimeType>>>;
  if (timeRoll < 0.08) {
    start = none;
    end = none;
  } else if (timeRoll < 0.2) {
    const t = new Date(SCHEDULE_BOUNDARY_DATETIMES[Math.floor(next() * SCHEDULE_BOUNDARY_DATETIMES.length)]!.getTime());
    start = some(t);
    end = next() < 0.5 ? some(new Date(t.getTime())) : none;
  } else {
    const startOffsetHours = Math.floor(next() * 24 * 180);
    const durHours = Math.floor(next() * 72);
    const s = new Date(BASE_SCHEDULE_MS + startOffsetHours * 3_600_000);
    const e = new Date(s.getTime() + durHours * 3_600_000);
    start = some(s);
    end = some(e);
  }

  const unplaced = next() < 0.1;
  const x = unplaced ? none : some((next() - 0.5) * 400);
  const y = unplaced ? none : some((next() - 0.5) * 400);
  const w = next() * 25;
  const h = next() * 25;

  return { hall, press, priority, tags: tagSet, start, end, x, y, w, h };
}

function declareJobsRecord() {
  const KeyPairType = StructType({ hall: StringType, priority: IntegerType });
  return e3.record('jobs', JobsType, {
    initial: new Map(),
    indexes: (index) => ({
      by_hall: index.on(['hall']),
      by_key_pair: index.key(
        East.function([StringType, JobRowType], KeyPairType, (_$, _k, v) => ({ hall: v.hall, priority: v.priority })),
      ),
      by_tags: index.keys(
        East.function([StringType, JobRowType], SetType(StringType), (_$, _k, v) => v.tags),
      ),
      by_window: index.interval({ on: ['hall'], from: 'start', to: 'end' }),
      by_area: index.area({ on: ['hall'], x: 'x', y: 'y', width: 'w', height: 'h', cell: 0.25 }),
      by_series: index.flatSeries({ key: 'press', from: 'start', to: 'end', tile: 'week' }),
      by_summary: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'month' }),
      by_totals: index.totals({ on: ['hall'], from: 'start', to: 'end', tile: 'month' }),
    }),
    mutations: (mutation) => ({
      patch: mutation.patch(),
      bump_priority: mutation.edit(
        East.function([JobsType, StringType, IntegerType, e3.mutation.editType(JobsType)], NullType, ($, state, k, delta, edit) => {
          const row = $.let(state.get(k));
          $(edit.set(k, {
            hall: row.hall,
            press: row.press,
            priority: row.priority.add(delta),
            tags: row.tags,
            start: row.start,
            end: row.end,
            x: row.x,
            y: row.y,
            w: row.w,
            h: row.h,
          }));
        }),
      ),
    }),
  });
}

// =============================================================================
// Schema B: `entries` (+ `_rows`) + Adversarial Scalar Values
// =============================================================================

const MetricRowType = StructType({
  label: StringType,
  score: FloatType,
  big: IntegerType,
  stamped: DateTimeType,
  metrics: DictType(StringType, IntegerType),
});
const MetricsType = DictType(StringType, MetricRowType);
type MetricRow = ValueTypeOf<typeof MetricRowType>;

const METRIC_KEYS = ['cpu', 'mem', 'io', 'net', 'err', '..', '\uE000', '\u{10FFFF}'] as const;

function makeAdversarialMetricRow(next: () => number): MetricRow {
  const label = next() < 0.35
    ? ADVERSARIAL_STRINGS[Math.floor(next() * ADVERSARIAL_STRINGS.length)]!
    : `lbl-${Math.floor(next() * 20)}`;
  const score = next() < 0.35
    ? ADVERSARIAL_FLOATS[Math.floor(next() * ADVERSARIAL_FLOATS.length)]!
    : (next() - 0.5) * 1000;
  const big = next() < 0.35
    ? ADVERSARIAL_INTEGERS[Math.floor(next() * ADVERSARIAL_INTEGERS.length)]!
    : BigInt(Math.floor(next() * 500) - 250);
  const stamped = next() < 0.4
    ? new Date(ADVERSARIAL_DATETIMES[Math.floor(next() * ADVERSARIAL_DATETIMES.length)]!.getTime())
    : new Date(BASE_SCHEDULE_MS + Math.floor(next() * 86_400_000 * 30));
  const metrics = new SortedMap<string, bigint>(undefined, strCmp);
  const count = Math.floor(next() * 4);
  for (let i = 0; i < count; i++) {
    const mk = METRIC_KEYS[Math.floor(next() * METRIC_KEYS.length)]!;
    const mv = next() < 0.25
      ? ADVERSARIAL_INTEGERS[Math.floor(next() * ADVERSARIAL_INTEGERS.length)]!
      : BigInt(Math.floor(next() * 100));
    metrics.set(mk, mv);
  }
  return { label, score, big, stamped, metrics };
}

// =============================================================================
// Schema C: `nestedSeries` (+ `_span`) + lean `on`
// =============================================================================

const NestedJobType = StructType({
  title: StringType,
  start: OptionType(DateTimeType),
  end: OptionType(DateTimeType),
});
const MachineRowType = StructType({
  site: StringType,
  jobs: DictType(StringType, NestedJobType),
  load: DictType(DateTimeType, FloatType),
});
const MachinesType = DictType(StringType, MachineRowType);
type MachineRow = ValueTypeOf<typeof MachineRowType>;
type NestedJob = ValueTypeOf<typeof NestedJobType>;

const SITES = ['S0', 'S1', 'S2'] as const;
const dtCmp = compareFor(DateTimeType);

function makeMachineRow(next: () => number): MachineRow {
  const site = SITES[Math.floor(next() * SITES.length)]!;
  const jobs = new SortedMap<string, NestedJob>(undefined, strCmp);
  const jobCount = Math.floor(next() * 3);
  for (let i = 0; i < jobCount; i++) {
    const startH = Math.floor(next() * 24 * 60);
    const s = new Date(BASE_SCHEDULE_MS + startH * 3_600_000);
    const e = new Date(s.getTime() + Math.floor(next() * 48) * 3_600_000);
    jobs.set(`j${i}`, {
      title: `job-${i}`,
      start: next() < 0.1 ? none : some(s),
      end: next() < 0.1 ? none : some(e),
    });
  }
  const load = new SortedMap<Date, number>(undefined, dtCmp);
  const loadCount = Math.floor(next() * 3);
  for (let i = 0; i < loadCount; i++) {
    const t = new Date(BASE_SCHEDULE_MS + Math.floor(next() * 24 * 60) * 3_600_000);
    load.set(t, Math.round(next() * 100) / 10);
  }
  return { site, jobs, load };
}

// =============================================================================
// Schema D: Wide Rows (> 1 MiB across < 15 rows -> byte-size CDC split)
// =============================================================================

const WideRowType = StructType({ tag: StringType, payload: StringType });
const WideDictType = DictType(StringType, WideRowType);
type WideRow = ValueTypeOf<typeof WideRowType>;

// =============================================================================
// Schema E: Non-String Struct<Float, Integer> Primary Key + Unindexed ownDelta
// =============================================================================

const CompositeKeyType = StructType({ bucket: FloatType, id: IntegerType });
const SimpleValType = StructType({ note: StringType, qty: IntegerType });
const KeyedNumbersType = DictType(CompositeKeyType, SimpleValType);
type CompositeKey = ValueTypeOf<typeof CompositeKeyType>;
type SimpleVal = ValueTypeOf<typeof SimpleValType>;
const compKeyCmp = compareFor(CompositeKeyType);

describe('Layer 3: Multi-Segment Differential Oracle', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = createTempDir();
  });

  afterEach(() => {
    removeTempDir(tempDir);
  });

  async function deployIntoCluster(
    cluster: SimulatedCluster,
    ws: string,
    pkg: ReturnType<typeof e3.package>,
    runner: InProcessUnitRunner,
  ): Promise<void> {
    const zip = join(tempDir, `${pkg.name}-${pkg.version}.zip`);
    await e3.export(pkg, zip);
    await packageImport(cluster.storage, cluster.repo, zip);
    await workspaceCreate(cluster.storage, cluster.repo, ws);
    await workspaceDeploy(cluster.storage, cluster.repo, ws, pkg.name, pkg.version, { runner });
  }

  describe('pure-data type validator, key immutability & adversarial mixer', () => {
    it('rejects impure leaves, empty Variants, sibling recursive ID collisions, dangling refs, and mutable collection keys', () => {
      assert.notEqual(checkPureDataType(FunctionType([IntegerType], IntegerType)), null);
      assert.notEqual(checkPureDataType(AsyncFunctionType([StringType], NullType)), null);
      assert.notEqual(checkPureDataType(RefType(IntegerType)), null);
      assert.notEqual(checkPureDataType(NeverType), null);
      assert.notEqual(checkPureDataType(VariantType({})), null);

      // Nested inside Struct / Array / Dict / Variant
      assert.notEqual(checkPureDataType(StructType({ ok: StringType, bad: FunctionType([], NullType) })), null);
      assert.notEqual(checkPureDataType(ArrayType(RefType(StringType))), null);
      assert.notEqual(checkPureDataType(DictType(StringType, OptionType(AsyncFunctionType([], NullType)))), null);

      // Inside RecursiveType — cycle-safe check MUST terminate and reject!
      const badRecFn = RecursiveType((self) => StructType({
        next: OptionType(self),
        cb: FunctionType([IntegerType], IntegerType),
      }));
      assert.notEqual(checkPureDataType(badRecFn), null);

      const badRecRef = RecursiveType((self) => VariantType({
        done: NullType,
        more: RefType(self),
      }));
      assert.notEqual(checkPureDataType(badRecRef), null);

      // Cross-sibling Recursive ID collision regression (both wrappers use id=0n; second hides Function!)
      const goodRecVal = toEastTypeValue(RecursiveType((self) => StructType({ next: OptionType(self) })));
      const badRecVal = toEastTypeValue(badRecFn);
      const siblingStructVal: EastTypeValue = variant('Struct', [
        { name: 'first', type: goodRecVal },
        { name: 'second', type: badRecVal },
      ]);
      assert.notEqual(checkPureDataType(siblingStructVal), null, 'sibling recursive ID=0n must not skip second branch');

      // Dangling Recursive ref and invalid Vector element in raw EastTypeValue
      const danglingRef: EastTypeValue = variant('Recursive', variant('ref', 99n));
      assert.notEqual(checkPureDataType(danglingRef), null);
      const badVec: EastTypeValue = variant('Vector', variant('Function', { input: [], output: variant('Null', null) }));
      assert.notEqual(checkPureDataType(badVec), null);

      // Collection key immutability MUST match @elaraai/east (reject Array, Set, Dict!)
      assert.equal(isValidCollectionKeyType(ArrayType(IntegerType)), false);
      assert.equal(isValidCollectionKeyType(SetType(StringType)), false);
      assert.equal(isValidCollectionKeyType(DictType(StringType, IntegerType)), false);
      assert.equal(isValidCollectionKeyType(StructType({ xs: ArrayType(StringType) })), false);
      assert.equal(isValidCollectionKeyType(RefType(StringType)), false);
      assert.equal(isValidCollectionKeyType(VariantType({})), false);
      assert.equal(isValidCollectionKeyType(VariantType({ erp: StringType, own: IntegerType })), true);
      assert.equal(isValidCollectionKeyType(CompositeKeyType), true);

      // Pure recursive & compound types pass checkPureDataType
      const goodRec = RecursiveType((self) => StructType({ label: StringType, children: ArrayType(self) }));
      assert.equal(checkPureDataType(goodRec), null);
      assert.equal(checkPureDataType(JobRowType), null);

      assert.throws(() => adversarialValueFor(badRecFn, { seed: 1 }), /refused impure type/);
      assert.throws(() => adversarialValueFor(VariantType({}), { seed: 1 }), /refused impure type/);
    });

    it('adversarialValueFor satisfies isValueOf across all pure East types and stays deterministic when interleaved', () => {
      const RecTreeType = RecursiveType((self) => StructType({
        label: StringType,
        score: FloatType,
        children: ArrayType(self),
      }));
      const RichType = StructType({
        s: StringType,
        i: IntegerType,
        f: FloatType,
        b: BooleanType,
        n: NullType,
        d: DateTimeType,
        bin: BlobType,
        vf: VectorType(FloatType),
        vi: VectorType(IntegerType),
        mf: MatrixType(FloatType),
        arr: ArrayType(StringType),
        set: SetType(StringType),
        dict: DictType(StringType, IntegerType),
        opt: OptionType(IntegerType),
        tree: RecTreeType,
      });

      // Interleaved generators with identical seed MUST produce identical streams!
      const genA = adversarialValueFor(RichType, { seed: 99, adversarialRate: 0.4 });
      const genB = adversarialValueFor(RichType, { seed: 99, adversarialRate: 0.4 });
      const genNoise = adversarialValueFor(StringType, { seed: 777, adversarialRate: 0.5 });
      const eq = equalFor(RichType);

      let sawNaN = false;
      let sawSurrogateSeam = false;
      let sawExtremeInt = false;
      for (let k = 0; k < 80; k++) {
        const a = genA();
        genNoise(); // Interleaved third generator MUST NOT perturb genA or genB!
        const b = genB();
        assert.equal(isValueOf(a, RichType), true, `sample ${k} failed isValueOf`);
        assert.equal(eq(a, b), true, `interleaved non-determinism at sample ${k}`);
        if (Number.isNaN(a.f)) sawNaN = true;
        if (a.s === '\uE000' || a.s === '\uFFFF' || a.s === '\u{10FFFF}') sawSurrogateSeam = true;
        if (a.i === (1n << 63n) - 1n || a.i === -(1n << 63n)) sawExtremeInt = true;
      }
      assert.ok(sawNaN && sawSurrogateSeam && sawExtremeInt, 'expected adversarial boundary coverage');
    });
  });

  it('Schema A (multi-segment, 180 ops across 8 index kinds with independent oracles, read-only verify check, and multi-piece summary mergeIr)', async () => {
    const cluster = new SimulatedCluster({ seed: 1001 });
    await cluster.init();
    const runner = cluster.createInstance().runner;

    const jobs = declareJobsRecord();
    await deployIntoCluster(cluster, 'ws', e3.package('oracle_jobs', '1.0.0', jobs), runner);

    const seedRand = randomStream(1001);
    const initial = new SortedMap<string, JobRow>(undefined, strCmp);
    for (let i = 0; i < 1_600; i++) {
      initial.set(`job-${String(i).padStart(4, '0')}`, makeJobRow(seedRand));
    }
    const seedPatch = diffFor(JobsType)(new SortedMap<string, JobRow>(undefined, strCmp), initial);
    const seeded = await recordMutate(
      cluster.storage,
      runner,
      cluster.repo,
      'ws',
      'jobs',
      'patch',
      [encodeBeast2For(PatchType(JobsType))(seedPatch)],
      { actor: 'oracle:seed' },
    );
    assert.equal(seeded.kind, 'committed');

    // Regression test (C-C2): verifyRecordInvariants MUST perform ZERO writes to live storage!
    const writesBefore = cluster.storage.metrics.objectWrites;
    const execsBefore = (await cluster.rawStorage.refs.executionList(cluster.repo)).length;
    await verifyRecordInvariants(cluster.storage, runner, cluster.repo, 'ws', 'jobs', initial, StringType, JobRowType);
    assert.equal(cluster.storage.metrics.objectWrites, writesBefore, 'verifyRecordInvariants must not write objects to live storage');
    assert.equal((await cluster.rawStorage.refs.executionList(cluster.repo)).length, execsBefore, 'verifyRecordInvariants must not write execution records to live storage');

    const report = await runRecordOracleFuzz<string, JobRow>({
      storage: cluster.storage,
      runner,
      repo: cluster.repo,
      workspace: 'ws',
      recordName: 'jobs',
      keyType: StringType,
      rowType: JobRowType,
      initialRows: initial,
      patchMutation: 'patch',
      editMutation: {
        name: 'bump_priority',
        makeArgs: (key, next) => {
          const delta = BigInt(Math.floor(next() * 5) - 2);
          return {
            args: [encodeStr(key), encodeInt(delta)],
            applyOracle: (oracle) => {
              const cur = oracle.get(key)!;
              oracle.set(key, { ...cur, priority: cur.priority + delta });
            },
          };
        },
      },
      seed: 1002,
      operations: 180,
      verifyEvery: 90,
      compactProb: 0.03,
      reindexProb: 0.04,
      rollbackProb: 0.04,
      gcProb: 0.04,
      generateKey: (next) => `job-${String(Math.floor(next() * 2_200)).padStart(4, '0')}`,
      generateRow: makeJobRow,
      mutateRow: (existing, next) => {
        const fresh = makeJobRow(next);
        return next() < 0.5 ? fresh : { ...existing, hall: fresh.hall, priority: existing.priority + 1n, tags: fresh.tags };
      },
      checkIndex: (indexName, decodedIndex, oracleRows) => {
        if (indexName === 'by_hall') {
          assert.equal(decodedIndex.size, oracleRows.size);
          for (const [entryKey] of decodedIndex) {
            const { ik, k } = entryKey as { ik: string; k: string };
            const row = oracleRows.get(k);
            assert.ok(row !== undefined && strEq(row.hall, ik), `by_hall entry mismatch for ${k}`);
          }
        } else if (indexName === 'by_key_pair') {
          assert.equal(decodedIndex.size, oracleRows.size);
          for (const [entryKey] of decodedIndex) {
            const { ik, k } = entryKey as { ik: { hall: string; priority: bigint }; k: string };
            const row = oracleRows.get(k);
            assert.ok(row !== undefined && strEq(row.hall, ik.hall) && intEq(row.priority, ik.priority));
          }
        } else if (indexName === 'by_tags') {
          let expectedCount = 0;
          for (const row of oracleRows.values()) expectedCount += row.tags.size;
          assert.equal(decodedIndex.size, expectedCount);
          for (const [entryKey] of decodedIndex) {
            const { ik, k } = entryKey as { ik: string; k: string };
            const row = oracleRows.get(k);
            assert.ok(row !== undefined && row.tags.has(ik), `by_tags entry (${ik}, ${k}) missing in oracle`);
          }
        } else if (indexName === 'by_window') {
          // Every row has >= 1 interval entry (including backlog sentinel); verify hall & key match oracle
          const seenKeys = new Set<string>();
          for (const [entryKey] of decodedIndex) {
            const { ik, k } = entryKey as { ik: { on: string | { hall: string } }; k: string };
            const row = oracleRows.get(k);
            const hall = typeof ik.on === 'string' ? ik.on : ik.on.hall;
            assert.ok(row !== undefined && strEq(row.hall, hall), `by_window hall mismatch for ${k}`);
            seenKeys.add(k);
          }
          assert.equal(seenKeys.size, oracleRows.size, 'by_window must cover every row');
        } else if (indexName === 'by_area') {
          // Area index files every row once: unplaced rows under area=-1n, placed rows under area>=0n
          assert.equal(decodedIndex.size, oracleRows.size);
          for (const [entryKey] of decodedIndex) {
            const { ik, k } = entryKey as { ik: { on: string | { hall: string }; area: bigint }; k: string };
            const row = oracleRows.get(k);
            assert.ok(row !== undefined, `by_area unknown key ${k}`);
            const hall = typeof ik.on === 'string' ? ik.on : ik.on.hall;
            assert.ok(strEq(row.hall, hall), `by_area hall mismatch for ${k}`);
            const placed = row.x.type === 'some' && row.y.type === 'some';
            if (placed) assert.ok(ik.area >= 0n, `placed row ${k} must have non-negative area code`);
            else assert.equal(ik.area, -1n, `unplaced row ${k} must have AREA_UNPLACED (-1n)`);
          }
        } else if (indexName === 'by_series') {
          const seenKeys = new Set<string>();
          for (const [entryKey] of decodedIndex) {
            const { k } = entryKey as { k: string };
            const row = oracleRows.get(k);
            assert.ok(row !== undefined, `by_series unknown key ${k}`);
            seenKeys.add(k);
          }
          let scheduledRows = 0;
          for (const row of oracleRows.values()) if (row.start.type === 'some') scheduledRows++;
          assert.ok(seenKeys.size >= scheduledRows, 'by_series must cover all scheduled rows');
        } else if (indexName === 'by_summary' || indexName === 'by_totals') {
          // Summary/totals tile entries must all have strictly positive count and non-empty coverage when rows scheduled
          let totalCount = 0n;
          for (const [, val] of decodedIndex) {
            const totals = val as { count: bigint };
            assert.ok(totals.count > 0n, `${indexName} emitted non-positive summary tile count`);
            totalCount += totals.count;
          }
          let scheduledRows = 0;
          for (const row of oracleRows.values()) if (row.start.type === 'some') scheduledRows++;
          assert.ok(totalCount >= BigInt(scheduledRows), `${indexName} total tile count ${totalCount} < scheduled rows ${scheduledRows}`);
        }
      },
    });

    assert.equal(report.operationsExecuted, 180);
    assert.ok(report.maxPrimarySegments >= 2);
    assert.ok((report.maxIndexSegments.get('by_hall') ?? 0) >= 2);
    assert.ok(report.committedMutations > 90);
    assert.ok(report.conflictsVerified > 0);
    assert.ok(report.idempotentHitsVerified > 0);
    assert.ok(report.compactions > 0);
    assert.ok(report.reindexes > 0);
    assert.ok(report.rollbacks > 0);

    // Multi-piece split rebuild: force 4 KiB pieces so `buildIr` AND `summary` `mergeIr` execute across pieces!
    const preRef = await cluster.rawStorage.datasets.read(cluster.repo, 'ws', 'records/jobs');
    assert.ok(preRef !== null && preRef.type === 'value');
    const preState = await readRecordState(cluster.rawStorage, cluster.repo, preRef.value.hash);
    readTestPieceBytesFrom(() => '4096');
    try {
      const splitReindex = await recordReindex(cluster.storage, runner, cluster.repo, 'ws', 'jobs', { actor: 'oracle:multi-piece' });
      assert.equal(splitReindex.kind, 'committed');
      if (splitReindex.kind === 'committed') {
        const postState = await readRecordState(cluster.rawStorage, cluster.repo, splitReindex.stateHash);
        for (const [idxName, preEntry] of preState.indexes) {
          assert.equal(postState.indexes.get(idxName)?.manifest, preEntry.manifest, `multi-piece mergeIr mismatch on '${idxName}'`);
        }
      }
    } finally {
      readTestPieceBytesFrom(() => undefined);
    }
  });

  it('Schema B (multi-segment, 150 ops on entries + _rows + on + adversarial NaN/±Inf/-0.0/MAX_INT/NUL/UTF8-surrogate/LAST_INSTANT values)', async () => {
    const cluster = new SimulatedCluster({ seed: 2001 });
    await cluster.init();
    const runner = cluster.createInstance().runner;

    const metricsRec = e3.record('metrics', MetricsType, {
      initial: new Map(),
      indexes: (index) => ({
        by_metric: index.entries('metrics'),
        by_label: index.on(['label']),
      }),
      mutations: (mutation) => ({ patch: mutation.patch() }),
    });
    await deployIntoCluster(cluster, 'ws', e3.package('oracle_metrics', '1.0.0', metricsRec), runner);

    const seedRand = randomStream(2001);
    const initial = new SortedMap<string, MetricRow>(undefined, strCmp);
    for (let i = 0; i < 2_100; i++) {
      const k = i < ADVERSARIAL_STRINGS.length
        ? ADVERSARIAL_STRINGS[i]!
        : `m-${String(i).padStart(4, '0')}`;
      initial.set(k, makeAdversarialMetricRow(seedRand));
    }
    const seedPatch = diffFor(MetricsType)(new SortedMap<string, MetricRow>(undefined, strCmp), initial);
    const seeded = await recordMutate(
      cluster.storage,
      runner,
      cluster.repo,
      'ws',
      'metrics',
      'patch',
      [encodeBeast2For(PatchType(MetricsType))(seedPatch)],
      { actor: 'oracle:seed' },
    );
    assert.equal(seeded.kind, 'committed');

    const report = await runRecordOracleFuzz<string, MetricRow>({
      storage: cluster.storage,
      runner,
      repo: cluster.repo,
      workspace: 'ws',
      recordName: 'metrics',
      keyType: StringType,
      rowType: MetricRowType,
      initialRows: initial,
      patchMutation: 'patch',
      seed: 2002,
      operations: 150,
      verifyEvery: 75,
      compactProb: 0.03,
      reindexProb: 0.03,
      rollbackProb: 0.03,
      generateKey: (next) => next() < 0.15
        ? ADVERSARIAL_STRINGS[Math.floor(next() * ADVERSARIAL_STRINGS.length)]!
        : `m-${String(Math.floor(next() * 2_600)).padStart(4, '0')}`,
      generateRow: makeAdversarialMetricRow,
      mutateRow: (_existing, next) => makeAdversarialMetricRow(next),
      checkIndex: (indexName, decodedIndex, oracleRows) => {
        if (indexName === 'by_metric') {
          let expectedEntries = 0;
          for (const row of oracleRows.values()) expectedEntries += row.metrics.size;
          assert.equal(decodedIndex.size, expectedEntries);
          for (const [entryKey, val] of decodedIndex) {
            const { ik, k } = entryKey as { ik: string; k: string };
            const row = oracleRows.get(k);
            assert.ok(row !== undefined && row.metrics.has(ik));
            assert.ok(intEq(val as bigint, row.metrics.get(ik)!));
          }
        } else if (indexName === 'by_metric_rows') {
          assert.equal(decodedIndex.size, oracleRows.size);
          for (const [entryKey, val] of decodedIndex) {
            const { k } = entryKey as { k: string };
            const orig = oracleRows.get(k);
            const lean = val as MetricRow;
            assert.ok(orig !== undefined, `by_metric_rows unknown key ${k}`);
            assert.equal(lean.metrics.size, 0);
            assert.ok(strEq(lean.label, orig.label));
            assert.ok(floatEq(lean.score, orig.score));
            assert.ok(intEq(lean.big, orig.big));
            assert.ok(dtEq(lean.stamped, orig.stamped));
          }
        } else if (indexName === 'by_label') {
          assert.equal(decodedIndex.size, oracleRows.size);
          for (const [entryKey] of decodedIndex) {
            const { ik, k } = entryKey as { ik: string; k: string };
            const orig = oracleRows.get(k);
            assert.ok(orig !== undefined && strEq(orig.label, ik));
          }
        }
      },
    });

    assert.equal(report.operationsExecuted, 150);
    assert.ok(report.maxPrimarySegments >= 2);
    assert.ok((report.maxIndexSegments.get('by_metric') ?? 0) >= 2);
  });

  it('Schema C (multi-segment, 120 ops on nestedSeries + _span + lean on with independent oracle checks)', async () => {
    const cluster = new SimulatedCluster({ seed: 3001 });
    await cluster.init();
    const runner = cluster.createInstance().runner;

    const machines = e3.record('machines', MachinesType, {
      initial: new Map(),
      indexes: (index) => ({
        in_time: index.nestedSeries({
          collections: {
            jobs: index.nestedSeries.items({ from: 'start', to: 'end' }),
            load: index.nestedSeries.values(),
          },
          tile: 'week',
          summary: ['week', 'month'],
          totals: ['month', 'quarter'],
        }),
        by_site: index.on(['site']),
      }),
      mutations: (mutation) => ({ patch: mutation.patch() }),
    });
    await deployIntoCluster(cluster, 'ws', e3.package('oracle_machines', '1.0.0', machines), runner);

    const seedRand = randomStream(3001);
    const initial = new SortedMap<string, MachineRow>(undefined, strCmp);
    for (let i = 0; i < 1_600; i++) {
      initial.set(`mc-${String(i).padStart(4, '0')}`, makeMachineRow(seedRand));
    }
    const seedPatch = diffFor(MachinesType)(new SortedMap<string, MachineRow>(undefined, strCmp), initial);
    const seeded = await recordMutate(
      cluster.storage,
      runner,
      cluster.repo,
      'ws',
      'machines',
      'patch',
      [encodeBeast2For(PatchType(MachinesType))(seedPatch)],
      { actor: 'oracle:seed' },
    );
    assert.equal(seeded.kind, 'committed');

    const report = await runRecordOracleFuzz<string, MachineRow>({
      storage: cluster.storage,
      runner,
      repo: cluster.repo,
      workspace: 'ws',
      recordName: 'machines',
      keyType: StringType,
      rowType: MachineRowType,
      initialRows: initial,
      patchMutation: 'patch',
      seed: 3002,
      operations: 120,
      verifyEvery: 60,
      compactProb: 0.03,
      reindexProb: 0.03,
      rollbackProb: 0.03,
      generateKey: (next) => `mc-${String(Math.floor(next() * 2_000)).padStart(4, '0')}`,
      generateRow: makeMachineRow,
      mutateRow: (_existing, next) => makeMachineRow(next),
      checkIndex: (indexName, decodedIndex, oracleRows) => {
        if (indexName === 'by_site') {
          assert.equal(decodedIndex.size, oracleRows.size);
          for (const [entryKey] of decodedIndex) {
            const { ik, k } = entryKey as { ik: string; k: string };
            const row = oracleRows.get(k);
            assert.ok(row !== undefined && strEq(row.site, ik));
          }
        } else if (indexName === 'in_time') {
          for (const [entryKey] of decodedIndex) {
            const { row: rowKey } = entryKey as { row: string };
            assert.ok(oracleRows.has(rowKey), `in_time references non-existent row ${rowKey}`);
          }
        } else if (indexName === 'in_time_span') {
          assert.ok(decodedIndex.size > 0, 'in_time_span must cover active tiles');
          for (const [, val] of decodedIndex) {
            const totals = val as { count: bigint };
            assert.ok(totals.count > 0n, 'in_time_span tile must have count > 0');
          }
        }
      },
    });

    assert.equal(report.operationsExecuted, 120);
    assert.ok(report.maxPrimarySegments >= 2);
    assert.ok((report.maxIndexSegments.get('in_time') ?? 0) >= 2);
    assert.ok(report.maxIndexSegments.has('in_time_span'));
  });

  it('Schema D: wide-row CDC tier (> 1 MiB across < 15 rows splits by byte threshold and preserves equivalence)', async () => {
    const cluster = new SimulatedCluster({ seed: 4001 });
    await cluster.init();
    const runner = cluster.createInstance().runner;

    const wide = e3.record('wide', WideDictType, {
      initial: new Map(),
      indexes: (index) => ({ by_tag: index.on(['tag']) }),
      mutations: (mutation) => ({ patch: mutation.patch() }),
    });
    await deployIntoCluster(cluster, 'ws', e3.package('oracle_wide', '1.0.0', wide), runner);

    const makeWideRow = (next: () => number): WideRow => ({
      tag: `t${Math.floor(next() * 3)}`,
      payload: String.fromCharCode(65 + Math.floor(next() * 26)).repeat(200_000),
    });

    const seedRand = randomStream(4001);
    const initial = new SortedMap<string, WideRow>(undefined, strCmp);
    for (let i = 0; i < 14; i++) {
      initial.set(`w-${String(i).padStart(2, '0')}`, makeWideRow(seedRand));
    }
    const seedPatch = diffFor(WideDictType)(new SortedMap<string, WideRow>(undefined, strCmp), initial);
    const seeded = await recordMutate(
      cluster.storage,
      runner,
      cluster.repo,
      'ws',
      'wide',
      'patch',
      [encodeBeast2For(PatchType(WideDictType))(seedPatch)],
      { actor: 'oracle:wide' },
    );
    assert.equal(seeded.kind, 'committed');

    const report = await runRecordOracleFuzz<string, WideRow>({
      storage: cluster.storage,
      runner,
      repo: cluster.repo,
      workspace: 'ws',
      recordName: 'wide',
      keyType: StringType,
      rowType: WideRowType,
      initialRows: initial,
      patchMutation: 'patch',
      seed: 4002,
      operations: 25,
      verifyEvery: 12,
      generateKey: (next) => `w-${String(Math.floor(next() * 18)).padStart(2, '0')}`,
      generateRow: makeWideRow,
      mutateRow: (_existing, next) => makeWideRow(next),
    });

    assert.equal(report.operationsExecuted, 25);
    assert.ok(report.maxPrimarySegments >= 2);
  });

  it('Schema E: non-String Struct<Float, Integer> keys (NaN/±Inf/-0.0/MAX_INT), unindexed ownDelta, bulk collapse to 0 & regrow, replace patch, and GC reclamation', async () => {
    const cluster = new SimulatedCluster({ seed: 6001 });
    await cluster.init();
    const runner = cluster.createInstance().runner;

    // Unindexed record exercises the `ownDelta` / `patchDelta` 0-index fast path!
    const ledger = e3.record('ledger', KeyedNumbersType, {
      initial: new Map(),
      mutations: (mutation) => ({ patch: mutation.patch() }),
    });
    await deployIntoCluster(cluster, 'ws', e3.package('oracle_ledger', '1.0.0', ledger), runner);

    const encodeLedgerPatch = encodeBeast2For(PatchType(KeyedNumbersType));
    const diffLedger = diffFor(KeyedNumbersType);
    const seedRand = randomStream(6001);

    const makeKey = (next: () => number): CompositeKey => ({
      bucket: next() < 0.3 ? ADVERSARIAL_FLOATS[Math.floor(next() * ADVERSARIAL_FLOATS.length)]! : Math.floor(next() * 50) / 10,
      id: next() < 0.2 ? ADVERSARIAL_INTEGERS[Math.floor(next() * ADVERSARIAL_INTEGERS.length)]! : BigInt(Math.floor(next() * 2_500)),
    });
    const makeVal = (next: () => number): SimpleVal => ({
      note: next() < 0.3 ? ADVERSARIAL_STRINGS[Math.floor(next() * ADVERSARIAL_STRINGS.length)]! : `n-${Math.floor(next() * 20)}`,
      qty: BigInt(Math.floor(next() * 100)),
    });

    // Seed 2,000 rows crossing multi-segment boundary including all Float/Integer extreme keys
    const initial = new SortedMap<CompositeKey, SimpleVal>(undefined, compKeyCmp);
    for (const f of ADVERSARIAL_FLOATS) {
      for (const id of ADVERSARIAL_INTEGERS) {
        initial.set({ bucket: f, id }, makeVal(seedRand));
      }
    }
    for (let i = 0; i < 2_000; i++) {
      initial.set({ bucket: (i % 17) * 0.5, id: BigInt(i) }, makeVal(seedRand));
    }
    const seedRes = await recordMutate(
      cluster.storage,
      runner,
      cluster.repo,
      'ws',
      'ledger',
      'patch',
      [encodeLedgerPatch(diffLedger(new SortedMap<CompositeKey, SimpleVal>(undefined, compKeyCmp), initial))],
      { actor: 'oracle:seed' },
    );
    assert.equal(seedRes.kind, 'committed');

    const report = await runRecordOracleFuzz<CompositeKey, SimpleVal>({
      storage: cluster.storage,
      runner,
      repo: cluster.repo,
      workspace: 'ws',
      recordName: 'ledger',
      keyType: CompositeKeyType,
      rowType: SimpleValType,
      initialRows: initial,
      patchMutation: 'patch',
      seed: 6002,
      operations: 80,
      verifyEvery: 40,
      compactProb: 0.05,
      reindexProb: 0,
      rollbackProb: 0.05,
      gcProb: 0.08,
      generateKey: makeKey,
      generateRow: makeVal,
      mutateRow: (_e, next) => makeVal(next),
    });
    assert.ok(report.maxPrimarySegments >= 2);
    assert.ok(report.committedMutations > 30);

    // Bulk collapse ALL rows to 0 via `replace` patch, verify 0-segment manifest, then re-grow via `replace`!
    const refBeforeCollapse = await cluster.rawStorage.datasets.read(cluster.repo, 'ws', 'records/ledger');
    assert.ok(refBeforeCollapse !== null && refBeforeCollapse.type === 'value');
    const stBeforeCollapse = await readRecordState(cluster.rawStorage, cluster.repo, refBeforeCollapse.value.hash);
    const verifiedBefore = await verifyCollectionManifest(cluster.rawStorage, cluster.repo, stBeforeCollapse.primary, 'pre-collapse');
    const liveRows = verifiedBefore.entries as SortedMap<CompositeKey, SimpleVal>;
    assert.ok(verifiedBefore.segmentCount >= 2, `expected multi-segment ledger before collapse, got ${verifiedBefore.segmentCount}`);
    const emptyMap = new SortedMap<CompositeKey, SimpleVal>(undefined, compKeyCmp);
    const collapsePatch = variant('replace', { before: liveRows, after: emptyMap });
    const collapsed = await recordMutate(
      cluster.storage,
      runner,
      cluster.repo,
      'ws',
      'ledger',
      'patch',
      [encodeLedgerPatch(collapsePatch as never)],
      { actor: 'oracle:collapse' },
    );
    assert.equal(collapsed.kind, 'committed');
    const emptySnap = await verifyRecordInvariants(cluster.storage, runner, cluster.repo, 'ws', 'ledger', emptyMap, CompositeKeyType, SimpleValType);
    assert.equal(emptySnap.primarySegments, 0);

    // Compact & GC MUST reclaim dropped pre-collapse segments!
    const compacted = await recordCompact(cluster.storage, cluster.repo, 'ws', 'ledger', { actor: 'oracle:compact-empty' });
    assert.equal(compacted.kind, 'committed');
    const gcRes = await repoGc(cluster.storage, cluster.repo, { minAge: 0 });
    assert.ok(gcRes.deletedObjects > 0n, `expected GC to reclaim unreachable objects after collapse+compact, got ${gcRes.deletedObjects}`);
    await assertReferentialIntegrity(cluster.storage, cluster.repo);

    // Re-grow from empty back to multi-segment and verify!
    const regrown = await recordMutate(
      cluster.storage,
      runner,
      cluster.repo,
      'ws',
      'ledger',
      'patch',
      [encodeLedgerPatch(diffLedger(emptyMap, initial))],
      { actor: 'oracle:regrow' },
    );
    assert.equal(regrown.kind, 'committed');
    const regrownSnap = await verifyRecordInvariants(cluster.storage, runner, cluster.repo, 'ws', 'ledger', initial, CompositeKeyType, SimpleValType);
    assert.ok(regrownSnap.primarySegments >= 2);
    const hist = await recordHistory(cluster.storage, cluster.repo, 'ws', 'ledger', { limit: 5 });
    assert.equal(hist.length, 2, 'compact head + regrow commit');
  });

  it('InProcessUnitRunner matches real LocalTaskRunner byte-for-byte on multi-segment primary and all 8 index manifests', async () => {
    const localRepo = createTestRepo();
    try {
      const localStorage = new LocalStorage(dirname(localRepo));
      const localRunner = new LocalTaskRunner(localRepo);

      const simCluster = new SimulatedCluster({ seed: 5001 });
      await simCluster.init();
      const simRunner = simCluster.createInstance().runner;

      const jobs = declareJobsRecord();
      const pkg = e3.package('parity_jobs', '1.0.0', jobs);
      const zip = join(tempDir, 'parity_jobs.zip');
      await e3.export(pkg, zip);

      await packageImport(localStorage, localRepo, zip);
      await workspaceCreate(localStorage, localRepo, 'ws');
      await workspaceDeploy(localStorage, localRepo, 'ws', 'parity_jobs', '1.0.0', { runner: localRunner });

      await packageImport(simCluster.storage, simCluster.repo, zip);
      await workspaceCreate(simCluster.storage, simCluster.repo, 'ws');
      await workspaceDeploy(simCluster.storage, simCluster.repo, 'ws', 'parity_jobs', '1.0.0', { runner: simRunner });

      // 1,300 rows -> crosses multi-segment CDC boundary on BOTH LocalTaskRunner and InProcessUnitRunner!
      const rand = randomStream(5001);
      const rows = new SortedMap<string, JobRow>(undefined, strCmp);
      for (let i = 0; i < 1_300; i++) {
        rows.set(`p-${String(i).padStart(4, '0')}`, makeJobRow(rand));
      }
      const patchBytes = encodeBeast2For(PatchType(JobsType))(
        diffFor(JobsType)(new SortedMap<string, JobRow>(undefined, strCmp), rows),
      );

      const localRes = await recordMutate(localStorage, localRunner, localRepo, 'ws', 'jobs', 'patch', [patchBytes], { actor: 'parity' });
      const simRes = await recordMutate(simCluster.storage, simRunner, simCluster.repo, 'ws', 'jobs', 'patch', [patchBytes], { actor: 'parity' });
      assert.equal(localRes.kind, 'committed');
      assert.equal(simRes.kind, 'committed');
      if (localRes.kind === 'committed' && simRes.kind === 'committed') {
        const localState = await readRecordState(localStorage, localRepo, localRes.stateHash);
        const simState = await readRecordState(simCluster.storage, simCluster.repo, simRes.stateHash);
        assert.equal(simState.primary, localState.primary, 'multi-segment primary manifest hash matches real runner byte-for-byte');
        assert.equal(simState.indexes.size, localState.indexes.size);
        for (const [name, entry] of localState.indexes) {
          assert.equal(simState.indexes.get(name)?.manifest, entry.manifest, `index '${name}' manifest matches real runner byte-for-byte`);
        }
      }
    } finally {
      removeTestRepo(localRepo);
    }
  });
});
