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
  DateTimeType,
  DictType,
  East,
  FloatType,
  FunctionType,
  IntegerType,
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
  compareFor,
  diffFor,
  encodeBeast2For,
  equalFor,
  none,
  some,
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
} from './record-oracle.js';
import { InProcessUnitRunner, SimulatedCluster } from './sim-cluster.js';
import { LocalStorage } from '../storage/local/index.js';
import { LocalTaskRunner } from '../execution/LocalTaskRunner.js';
import { packageImport } from '../package-files.js';
import { readRecordState, recordMutate } from '../records.js';
import { workspaceCreate } from '../workspaces.js';
import { workspaceDeploy } from '../workspace-files.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from '../test-helpers.js';

const strCmp = compareFor(StringType);
const strEq = equalFor(StringType);
const intEq = equalFor(IntegerType);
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

  // Mix: missing start (backlog), instant (start == end), normal multi-hour/day span, boundary timestamps
  const timeRoll = next();
  let start: ValueTypeOf<ReturnType<typeof OptionType<typeof DateTimeType>>>;
  let end: ValueTypeOf<ReturnType<typeof OptionType<typeof DateTimeType>>>;
  if (timeRoll < 0.08) {
    start = none;
    end = none;
  } else if (timeRoll < 0.2) {
    const t = SCHEDULE_BOUNDARY_DATETIMES[Math.floor(next() * SCHEDULE_BOUNDARY_DATETIMES.length)]!;
    start = some(t);
    end = next() < 0.5 ? some(t) : none;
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

const METRIC_KEYS = ['cpu', 'mem', 'io', 'net', 'err', '..'] as const;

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
    ? ADVERSARIAL_DATETIMES[Math.floor(next() * ADVERSARIAL_DATETIMES.length)]!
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
// Schema D: Wide Rows (> 64 KiB across < 10 rows -> byte-size CDC split)
// =============================================================================

const WideRowType = StructType({ tag: StringType, payload: StringType });
const WideDictType = DictType(StringType, WideRowType);
type WideRow = ValueTypeOf<typeof WideRowType>;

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

  describe('pure-data type validator & adversarial mixer (negative refusal suite)', () => {
    it('rejects Function, AsyncFunction, Ref, Never, and Recursive types hiding impure leaves', () => {
      assert.notEqual(checkPureDataType(FunctionType([IntegerType], IntegerType)), null);
      assert.notEqual(checkPureDataType(AsyncFunctionType([StringType], NullType)), null);
      assert.notEqual(checkPureDataType(RefType(IntegerType)), null);
      assert.notEqual(checkPureDataType(NeverType), null);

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

      // Pure recursive & compound types pass cleanly
      const goodRec = RecursiveType((self) => StructType({
        label: StringType,
        children: ArrayType(self),
      }));
      assert.equal(checkPureDataType(goodRec), null);
      assert.equal(checkPureDataType(JobRowType), null);
      assert.equal(isValidCollectionKeyType(VariantType({ erp: StringType, own: IntegerType })), true);
      assert.equal(isValidCollectionKeyType(RefType(StringType)), false);

      assert.throws(() => adversarialValueFor(badRecFn, { seed: 1 }), /refused impure type/);
    });

    it('adversarialValueFor mixes boundary values deterministically over East randomValueFor', () => {
      const SampleType = StructType({
        s: StringType,
        i: IntegerType,
        f: FloatType,
        d: DateTimeType,
      });
      // East's randomValueFor reads from its module-level fuzz stream, so two
      // sequential runs with the same seed reproduce identical streams.
      const gen1 = adversarialValueFor(SampleType, { seed: 99, adversarialRate: 0.5 });
      const seq1 = Array.from({ length: 60 }, () => gen1());
      const gen2 = adversarialValueFor(SampleType, { seed: 99, adversarialRate: 0.5 });
      const seq2 = Array.from({ length: 60 }, () => gen2());
      const eq = equalFor(SampleType);

      let sawNaN = false;
      let sawEmptyStr = false;
      let sawExtremeInt = false;
      for (let k = 0; k < 60; k++) {
        const a = seq1[k]!;
        const b = seq2[k]!;
        assert.equal(eq(a, b), true, `non-deterministic output at sample ${k}`);
        if (Number.isNaN(a.f)) sawNaN = true;
        if (a.s === '') sawEmptyStr = true;
        if (a.i === (1n << 63n) - 1n || a.i === -(1n << 63n)) sawExtremeInt = true;
      }
      assert.ok(sawNaN && sawEmptyStr && sawExtremeInt, 'expected adversarial boundary coverage');
    });
  });

  it('Schema A (multi-segment, 450 ops across 8 index kinds: on, key, keys, interval, area, flatSeries, summary, totals)', async () => {
    const cluster = new SimulatedCluster({ seed: 1001 });
    await cluster.init();
    const runner = cluster.createInstance().runner;

    const jobs = declareJobsRecord();
    await deployIntoCluster(cluster, 'ws', e3.package('oracle_jobs', '1.0.0', jobs), runner);

    // Seed 1,600 rows to cross BEAST2 v5's 256-1024 CDC cut -> guaranteed multi-segment primary & indexes!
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
      operations: 450,
      verifyEvery: 225,
      reindexProb: 0.01,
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
        }
      },
    });

    assert.equal(report.operationsExecuted, 450);
    assert.ok(report.maxPrimarySegments >= 2, `expected multi-segment primary, got ${report.maxPrimarySegments}`);
    assert.ok((report.maxIndexSegments.get('by_hall') ?? 0) >= 2, 'expected multi-segment by_hall index');
    assert.ok(report.committedMutations > 250);
    assert.ok(report.conflictsVerified > 0);
    assert.ok(report.idempotentHitsVerified > 0);
    assert.ok(report.reindexes > 0 || report.compactions > 0 || report.rollbacks > 0);
  });

  it('Schema B (multi-segment, 350 ops on entries + _rows + adversarial NaN/±Inf/MAX_INT/NUL/LAST_INSTANT values)', async () => {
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
      operations: 350,
      verifyEvery: 175,
      reindexProb: 0.01,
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
          // Lean rows kept beside `entries` index must have `metrics` emptied
          assert.equal(decodedIndex.size, oracleRows.size);
          for (const [, val] of decodedIndex) {
            const lean = val as MetricRow;
            assert.equal(lean.metrics.size, 0);
          }
        }
      },
    });

    assert.equal(report.operationsExecuted, 350);
    assert.ok(report.maxPrimarySegments >= 2, `expected multi-segment metrics primary, got ${report.maxPrimarySegments}`);
    assert.ok((report.maxIndexSegments.get('by_metric') ?? 0) >= 2, 'expected multi-segment by_metric index');
  });

  it('Schema C (multi-segment, 250 ops on nestedSeries + _span + lean on)', async () => {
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
      operations: 250,
      verifyEvery: 250,
      reindexProb: 0.01,
      generateKey: (next) => `mc-${String(Math.floor(next() * 2_000)).padStart(4, '0')}`,
      generateRow: makeMachineRow,
      mutateRow: (_existing, next) => makeMachineRow(next),
    });

    assert.equal(report.operationsExecuted, 250);
    assert.ok(report.maxPrimarySegments >= 2, `expected multi-segment machines primary, got ${report.maxPrimarySegments}`);
    assert.ok((report.maxIndexSegments.get('in_time') ?? 0) >= 2, 'expected multi-segment nestedSeries index');
    assert.ok(report.maxIndexSegments.has('in_time_span'), 'expected companion _span summary index');
  });

  it('Wide-row CDC tier (> 1 MiB across < 15 rows splits by byte threshold and preserves equivalence)', async () => {
    const cluster = new SimulatedCluster({ seed: 4001 });
    await cluster.init();
    const runner = cluster.createInstance().runner;

    const wide = e3.record('wide', WideDictType, {
      initial: new Map(),
      indexes: (index) => ({ by_tag: index.on(['tag']) }),
      mutations: (mutation) => ({ patch: mutation.patch() }),
    });
    await deployIntoCluster(cluster, 'ws', e3.package('oracle_wide', '1.0.0', wide), runner);

    // 14 rows × 200 KiB (~2.8 MiB total) crosses BEAST2 v5's 1 MiB byte CDC target in < 15 rows!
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
      operations: 30,
      verifyEvery: 15,
      generateKey: (next) => `w-${String(Math.floor(next() * 18)).padStart(2, '0')}`,
      generateRow: makeWideRow,
      mutateRow: (_existing, next) => makeWideRow(next),
    });

    assert.equal(report.operationsExecuted, 30);
    assert.ok(report.maxPrimarySegments >= 2, `expected byte-threshold split for > 1 MiB wide rows, got ${report.maxPrimarySegments}`);
  });

  it('InProcessUnitRunner matches real LocalTaskRunner byte-for-byte on primary and all 8 index manifests', async () => {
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

      const rand = randomStream(5001);
      const rows = new SortedMap<string, JobRow>(undefined, strCmp);
      for (let i = 0; i < 40; i++) {
        rows.set(`p-${String(i).padStart(3, '0')}`, makeJobRow(rand));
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
        assert.equal(simState.primary, localState.primary, 'primary manifest hash matches real runner byte-for-byte');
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
