/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The record oracle over real runner processes (#1990, C2).
 *
 * `record-oracle.spec.ts` runs its schemas on the portable runner, whose units
 * are this process's. Here each write's program and its apply are processes of
 * one stock runtime, over a repository on disk, as a local e3's are: on
 * east-c, and on east-node where no east-c runs. The records, one plain and one
 * composite, have every index kind between them, and are held after every
 * write to a rebuild the portable runner makes, byte for byte. Each launch's
 * answer is heard, so a delta a launch quietly left to the process, which
 * would come to the same bytes, fails the run.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DateTimeType, DictType, East, FloatType, IntegerType, NullType, OptionType, PatchType, SetType, SortedMap, SortedSet, StringType, StructType, VariantType,
  compareFor, diffFor, encodeBeast2For, isVariant, none, some, toEastTypeValue, variant, type ValueTypeOf,
} from '@elaraai/east';
import { randomStream } from '@elaraai/east/internal';
import e3 from '@elaraai/e3';
import { readManifest } from '../dataset-open.js';
import type { MutationResult, MutationSpec, TaskExecuteOptions, TaskRunner } from '../execution/interfaces.js';
import { LocalTaskRunner } from '../execution/LocalTaskRunner.js';
import { inputsHash } from '../executions.js';
import { packageImport } from '../package-files.js';
import { recordApplyMode } from '../record-apply.js';
import { splicePrimaryManifest } from '../record-composite.js';
import { readRecordState, recordMutate, recordSystemCommit } from '../records.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { LocalStorage } from '../storage/local/index.js';
import { repoInit } from '../storage/local/repository.js';
import { createTempDir, removeTempDir, stockRuntimesOnPath } from '../test-helpers.js';
import { datasetWrite } from '../trees.js';
import { workspaceDeploy } from '../workspace-files.js';
import { workspaceCreate } from '../workspaces.js';
import { ADVERSARIAL_INTEGERS, ADVERSARIAL_STRINGS, SCHEDULE_BOUNDARY_DATETIMES, runRecordOracleFuzz, type RecordOracleFuzzReport } from './record-oracle.js';

// =============================================================================
// A row every index kind files
// =============================================================================

const StepType = StructType({ title: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });
const RowType = StructType({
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
  metrics: DictType(StringType, IntegerType),
  steps: DictType(StringType, StepType),
  load: DictType(DateTimeType, FloatType),
});
type Row = ValueTypeOf<typeof RowType>;
const RowsType = DictType(StringType, RowType);
const KeyPairType = StructType({ hall: StringType, priority: IntegerType });

const textOrder = compareFor(StringType);
const timeOrder = compareFor(DateTimeType);
const HOUR = 3_600_000;
const SCHEDULE = SCHEDULE_BOUNDARY_DATETIMES[0]!.getTime();
const TAGS = ['rush', 'vip', 'night', 'qa'] as const;
const METRICS = ['cpu', 'mem', 'io', '\u{E000}', '\u{10FFFF}'] as const;

const pick = <T>(next: () => number, from: readonly T[]): T => from[Math.floor(next() * from.length)]!;
const times = <T>(next: () => number, most: number, make: (i: number) => T): T[] => Array.from({ length: Math.floor(next() * most) }, (_, i) => make(i));

/** A span on the schedule: on a tile's edge, inside it, open at its end, or none. */
function span(next: () => number): { start: Row['start']; end: Row['end'] } {
  const drawn = next();
  if (drawn < 0.1) return { start: none, end: none };
  const start = drawn < 0.25 ? pick(next, SCHEDULE_BOUNDARY_DATETIMES).getTime() : SCHEDULE + Math.floor(next() * 24 * 90) * HOUR;
  return { start: some(new Date(start)), end: next() < 0.1 ? none : some(new Date(start + Math.floor(next() * 72) * HOUR)) };
}

function makeRow(next: () => number): Row {
  const placed = next() < 0.9;
  return {
    hall: next() < 0.1 ? pick(next, ADVERSARIAL_STRINGS) : `H${Math.floor(next() * 4)}`,
    press: `P${Math.floor(next() * 6)}`,
    priority: BigInt(Math.floor(next() * 10) - 2),
    tags: new SortedSet(times(next, 4, () => pick(next, TAGS)), textOrder),
    ...span(next),
    x: placed ? some((next() - 0.5) * 400) : none,
    y: placed ? some((next() - 0.5) * 400) : none,
    w: next() * 25,
    h: next() * 25,
    metrics: new SortedMap(times(next, 4, () => [pick(next, METRICS), next() < 0.2 ? pick(next, ADVERSARIAL_INTEGERS) : BigInt(Math.floor(next() * 100))] as [string, bigint]), textOrder),
    steps: new SortedMap(times(next, 3, (i) => [`s${i}`, { title: `step ${i}`, ...span(next) }] as [string, ValueTypeOf<typeof StepType>]), textOrder),
    load: new SortedMap(times(next, 3, () => [new Date(SCHEDULE + Math.floor(next() * 24 * 60) * HOUR), Math.round(next() * 100) / 10] as [Date, number]), timeOrder),
  };
}

/** A row changed in a few fields, or drawn anew. */
function changeRow(row: Row, next: () => number): Row {
  const fresh = makeRow(next);
  return next() < 0.5 ? fresh : { ...row, hall: fresh.hall, tags: fresh.tags, metrics: fresh.metrics };
}

// =============================================================================
// The records
// =============================================================================

/** A plain record, with an index of each kind but entries, which no record has
 *  beside a nested series. */
const jobs = e3.record('jobs', RowsType, {
  initial: new Map(),
  indexes: (index) => ({
    by_hall: index.on(['hall']),
    by_key_pair: index.key(East.function([StringType, RowType], KeyPairType, (_$, _k, v) => ({ hall: v.hall, priority: v.priority }))),
    by_tags: index.keys(East.function([StringType, RowType], SetType(StringType), (_$, _k, v) => v.tags)),
    by_window: index.interval({ on: ['hall'], from: 'start', to: 'end' }),
    by_area: index.area({ on: ['hall'], x: 'x', y: 'y', width: 'w', height: 'h', cell: 0.25 }),
    by_series: index.flatSeries({ key: 'press', from: 'start', to: 'end', tile: 'week' }),
    by_summary: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'month' }),
    by_totals: index.totals({ on: ['hall'], from: 'start', to: 'end', tile: 'month' }),
    in_time: index.nestedSeries({
      collections: { steps: index.nestedSeries.items({ from: 'start', to: 'end' }), load: index.nestedSeries.values() },
      tile: 'week', summary: ['week', 'month'], totals: ['month'],
    }),
  }),
  mutations: (mutation) => ({
    patch: mutation.patch(),
    bump_priority: mutation.edit(
      East.function([RowsType, StringType, IntegerType, e3.mutation.editType(RowsType)], NullType, ($, state, key, delta, edit) => {
        const row = $.let(state.get(key));
        $(edit.set(key, { ...row, priority: row.priority.add(delta) }));
      }),
    ),
  }),
});

const ShiftKeyType = VariantType({ erp: StringType, own: StringType, plan: StringType });
type ShiftKey = ValueTypeOf<typeof ShiftKeyType>;

/** A composite one, a source of which no mutation writes, with an index of each
 *  kind but a nested series. */
const shifts = e3.recordComposite('shifts', RowType, {
  sources: (source) => ({
    erp: source.load(StringType, RowType, () => {}),
    own: source.mutations(StringType),
    plan: source.mutations(StringType),
  }),
  indexes: (index) => ({
    by_hall: index.on(['hall']),
    by_key_pair: index.key(East.function([ShiftKeyType, RowType], KeyPairType, (_$, _k, v) => ({ hall: v.hall, priority: v.priority }))),
    by_tags: index.keys(East.function([ShiftKeyType, RowType], SetType(StringType), (_$, _k, v) => v.tags)),
    by_window: index.interval({ on: ['hall'], from: 'start', to: 'end' }),
    by_area: index.area({ on: ['hall'], x: 'x', y: 'y', width: 'w', height: 'h', cell: 0.25 }),
    by_series: index.flatSeries({ key: 'press', from: 'start', to: 'end', tile: 'week' }),
    by_summary: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'month' }),
    by_totals: index.totals({ on: ['hall'], from: 'start', to: 'end', tile: 'month' }),
    by_metric: index.entries('metrics'),
  }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});
const ShiftsType = DictType(ShiftKeyType, RowType);

// =============================================================================
// The runs
// =============================================================================

const onPath = stockRuntimesOnPath();

// Where the store cuts a collection goes by its keys: a few hundred of these,
// the even ones of the first, make two segments, where most would make one
const jobId = (i: number): string => `j-${String(i).padStart(5, '0')}`;
const orderId = (i: number): string => `ord-${String(i).padStart(4, '0')}`;

/** A short run, checked after every step, of whose writes about one in three is
 *  something else than a Save: each has every kind of step in it. */
const SMALL_TIER = {
  operations: 30, verifyEvery: 1,
  compactProb: 0.1, reindexProb: 0.07, rollbackProb: 0.1, gcProb: 0.1, staleConflictProb: 0.1, idempotentRetryProb: 0.3,
} as const;

for (const runtime of ['east-c', 'east-node'] as const) {
  // Without an east-c, the east-node run is what a local e3 does anyway
  const skip = runtime === 'east-c'
    ? (onPath.includes('east-c') ? false : 'no east-c on PATH')
    : (process.platform === 'win32' ? 'the east-c that does not run is a POSIX shell script' : false);

  describe(`the record oracle on ${runtime}`, { skip }, () => {
    let home: string;
    let repo: string;
    let storage: StorageBackend;
    let runner: TaskRunner;
    /** How each launch's delta was applied, and what e3 said of it in its log. */
    let heard: string[];

    beforeEach(async () => {
      home = createTempDir();
      const made = repoInit(join(home, 'repo'));
      assert.ok(made.success);
      repo = made.repoPath;
      storage = new LocalStorage(home);
      heard = [];
      if (runtime === 'east-node') {
        // Found ahead of any other: an east-c whose platform has no binary
        const bin = join(home, 'node_modules', '.bin');
        mkdirSync(bin, { recursive: true });
        writeFileSync(join(bin, 'east-c'), `#!/bin/sh\necho tried >> ${JSON.stringify(join(home, 'tried'))}\nexit 1\n`, { mode: 0o755 });
      }
      runner = hearing(new LocalTaskRunner(repo));
      const zip = join(home, 'oracle.zip');
      await e3.export(e3.package('oracle', '1.0.0', jobs, shifts), zip);
      await packageImport(storage, repo, zip);
      await workspaceCreate(storage, repo, 'ws');
      await workspaceDeploy(storage, repo, 'ws', 'oracle', '1.0.0', { runner });
    });
    afterEach(() => {
      removeTempDir(home);
    });

    /** A local runner, with each mutation's launch heard. */
    function hearing(local: LocalTaskRunner): TaskRunner {
      const executeMutation = async (on: StorageBackend, spec: MutationSpec, options?: TaskExecuteOptions): Promise<MutationResult> => {
        const result = await local.executeMutation(on, spec, options);
        const log = (await on.logs.read(repo, spec.taskHash, inputsHash(spec.inputHashes), result.execution.executionId, 'stderr')).data;
        const said = log.split('\n').filter((line) => line.startsWith('e3: '));
        heard.push([result.apply.kind, ...said].join('; '));
        return result;
      };
      return Object.create(local, { executeMutation: { value: executeMutation } }) as TaskRunner;
    }

    /** Asserts the run made every kind of change, each write's launch applied
     *  or refused its delta, and all of it on this runtime. `brought` is the
     *  index that the record's nested one brings. */
    function assertRan(report: RecordOracleFuzzReport, brought: 'in_time_span' | 'by_metric_rows'): void {
      assert.ok(report.maxPrimarySegments >= 2, 'the record has several segments');
      const ofSeveral = [...report.maxIndexSegments].filter(([, segments]) => segments >= 2).map(([name]) => name);
      assert.ok(ofSeveral.length >= 2, `and so have some of its indexes, not ${ofSeveral.join(', ') || 'none'} alone`);
      assert.ok(report.maxIndexSegments.has(brought), `${brought} is among its indexes`);
      for (const [made, count] of Object.entries({
        committed: report.committedMutations, conflicts: report.conflictsVerified, replays: report.idempotentHitsVerified,
        compactions: report.compactions, reindexes: report.reindexes, rollbacks: report.rollbacks, sweeps: report.gcSweeps,
      })) assert.ok(count > 0, `the run has ${made}`);
      if (recordApplyMode() === 'segments') {
        assert.deepEqual(heard, [], 'the apply before the patch is the process\'s alone');
      } else {
        // Word for word: a launch that left its delta, or that ran anything
        // elsewhere than its runtime, says so in its log
        assert.deepEqual([...new Set(heard)].sort(), ['applied', 'refused']);
      }
      assert.equal(existsSync(join(home, 'tried')), runtime === 'east-node', 'the east-c that does not run was tried where there is one');
    }

    it('holds a plain record to a rebuild after every write', async () => {
      const next = randomStream(11_001);
      const initial = new SortedMap<string, Row>(undefined, textOrder);
      for (let i = 0; i < 700; i++) initial.set(jobId(2 * i), makeRow(next));
      const seeded = await recordMutate(storage, runner, repo, 'ws', 'jobs', 'patch',
        [encodeBeast2For(PatchType(RowsType))(diffFor(RowsType)(new SortedMap(undefined, textOrder), initial))], { actor: 'oracle:seed' });
      assert.equal(seeded.kind, 'committed');

      const encodeKey = encodeBeast2For(StringType);
      const encodeDelta = encodeBeast2For(IntegerType);
      const report = await runRecordOracleFuzz<string, Row>({
        storage, runner, repo, workspace: 'ws', recordName: 'jobs', keyType: StringType, rowType: RowType, initialRows: initial, patchMutation: 'patch',
        editMutation: {
          name: 'bump_priority',
          makeArgs: (key, draw) => {
            const delta = BigInt(Math.floor(draw() * 5) - 2);
            return {
              args: [encodeKey(key), encodeDelta(delta)],
              applyOracle: (oracle) => { const row = oracle.get(key)!; oracle.set(key, { ...row, priority: row.priority + delta }); },
            };
          },
        },
        ...SMALL_TIER, seed: 11_002,
        generateKey: (draw) => jobId(Math.floor(draw() * 1_400)),
        generateRow: makeRow, mutateRow: changeRow,
      });
      assertRan(report, 'in_time_span');
    });

    it('holds a composite record to a rebuild after every write, its external source untouched', async () => {
      const next = randomStream(12_001);
      const keyOrder = compareFor(ShiftKeyType);
      const initial = new SortedMap<ShiftKey, Row>(undefined, keyOrder);
      const sources = new Map<string, string>();
      for (const [source, count] of [['erp', 200], ['own', 600], ['plan', 100]] as const) {
        const rows = new SortedMap<ShiftKey, Row>(undefined, keyOrder);
        for (let i = 0; i < count; i++) rows.set(variant(source, orderId(i)), makeRow(next));
        for (const [key, row] of rows) initial.set(key, row);
        sources.set(source, await datasetWrite(storage, repo, rows, ShiftsType));
      }
      assert.ok((await readManifest(storage, repo, sources.get('own')!))!.entries.length >= 2, 'a source that mutations write has several segments');
      const seeded = await recordSystemCommit(storage, runner, repo, 'ws', 'shifts', {
        name: '$restore', target: { state: await splicePrimaryManifest(storage, repo, sources, toEastTypeValue(ShiftsType)), applied: [] }, actor: 'oracle:seed',
      });
      assert.equal(seeded.kind, 'committed');
      /** The external source's collections: its rows, and its part of each index. */
      const external = async (stateHash: string): Promise<Array<[string, string]>> => {
        const state = await readRecordState(storage, repo, stateHash);
        assert.ok(state.kind === 'composite');
        return [['primary', state.sources.get('erp')!], ...[...state.indexes].map(([name, index]): [string, string] => [name, index.sources.get('erp')!])];
      };
      const before = await external(seeded.stateHash);

      const report = await runRecordOracleFuzz<ShiftKey, Row>({
        storage, runner, repo, workspace: 'ws', recordName: 'shifts', keyType: ShiftKeyType, rowType: RowType, initialRows: initial, patchMutation: 'patch',
        isWritableKey: (key) => isVariant(key) && key.type !== 'erp',
        ...SMALL_TIER, seed: 12_002,
        generateKey: (draw): ShiftKey => variant(draw() < 0.7 ? 'own' : 'plan', orderId(Math.floor(draw() * 800))),
        generateRow: makeRow, mutateRow: changeRow,
      });
      assertRan(report, 'by_metric_rows');

      const ref = await storage.datasets.read(repo, 'ws', 'records/shifts');
      assert.ok(ref?.type === 'value');
      assert.deepEqual(await external(ref.value.hash), before, 'nothing of the external source was written');
    });
  });
}
