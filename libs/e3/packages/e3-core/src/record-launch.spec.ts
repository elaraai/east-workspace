/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A mutation's delta routed to a patch unit's jobs, held to the process that
 * applies the same delta (`record-apply.ts`).
 *
 * One property carries the module: **whatever a delta holds, the launch
 * answers what the process does, or leaves it to the process.** Each case
 * applies one delta both ways. Where the process stores manifests the launch
 * stores the same ones, and where it refuses the launch refuses in the same
 * class and words, or answers `left`. The unit is given only the segments the
 * routing says its operations land in, so one it says too few of fails.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import {
  ArrayType, Beast2ManifestWriter, DictType, InMemoryUnitIO, IntegerType, NullType, SetType, SortedMap, SortedSet, StringType, StructType, VariantType,
  compareFor, decodeCollectionManifest, dictPatchOpsType, diffFor, executeUnit, none, some, toEastTypeValue, unitOutcomeReport, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import { DELTA_CONFLICT, DELTA_EXTERNAL, RecordSummaryTotalsType, encodeDatasetBlob, mutationDeltaType, type DeltaTarget } from '@elaraai/e3-types';
import { DatasetSegments } from './dataset-open.js';
import type { CollectionTarget, LaunchTargets, MutationApply, MutationTargets } from './execution/interfaces.js';
import { patchUnitOf } from './execution/unit-forms.js';
import { DeltaConflictError, ExternalSourceWriteError, SummaryIntegrityError, applyCompositeDelta, applyDelta } from './record-apply.js';
import { appliedDelta, landingSegments, routeMutation, type LaunchDelta, type MutationJob } from './record-launch.js';
import { storePatchOutput } from './store-collection.js';
import { createTestRepo, encodeInSegmentsOf, removeTestRepo, storeSegmentsOf } from './test-helpers.js';
import { datasetWrite } from './trees.js';
import { LocalStorage } from './storage/local/index.js';

const JobType = StructType({ press: StringType, hours: IntegerType });
type Job = ValueTypeOf<typeof JobType>;
const TotalsType = RecordSummaryTotalsType;
type Totals = ValueTypeOf<typeof TotalsType>;
const PressType = StructType({ press: StringType });
const LoadKeyType = StructType({ ik: PressType, k: NullType });
const LoadType = DictType(LoadKeyType, TotalsType);

const pressOf = (i: number): string => `P-${String(i).padStart(5, '0')}`;
const idOf = (i: number): string => `j-${String(i).padStart(6, '0')}`;
const jobOf = (i: number): Job => ({ press: pressOf(i % 4_000), hours: BigInt(i % 9) });
const loadKey = (press: string) => ({ ik: { press }, k: null });
const jobDiff = diffFor(JobType) as (a: Job, b: Job) => unknown;
const add = (count: bigint, ms: bigint) => variant('add', { count, ms });

/** An entry of a delta: its target, its key and its op. */
type Entry = [target: string, key: unknown, op: unknown];

describe("a mutation's delta in its launch", () => {
  let repo: string;
  let storage: LocalStorage;
  before(() => {
    repo = createTestRepo();
    storage = new LocalStorage(dirname(repo));
  });
  after(() => removeTestRepo(repo));

  const store = (type: EastType, value: unknown): Promise<string> => datasetWrite(storage, repo, value, type);
  const sorted = (type: EastType, entries: Iterable<[unknown, unknown]>): SortedMap<unknown, unknown> =>
    new SortedMap(entries, compareFor(toEastTypeValue(type)) as (a: unknown, b: unknown) => -1 | 0 | 1);

  /** Stores a delta over these targets, as a composite record's program types
   *  it when `composite`. */
  async function deltaOf(targets: DeltaTarget[], entries: Entry[], composite = false): Promise<string> {
    const type = mutationDeltaType(targets, composite ? { externalRefusal: true } : undefined);
    const held = sorted(type.key, entries.map(([target, key, op]): [unknown, unknown] => [variant(target, key), variant(target, op)]));
    return storage.objects.write(repo, await encodeDatasetBlob(type, held, (objects) => storage.objects.writeMany(repo, objects)));
  }

  /** A stored delta, as a program that emitted it leaves it in its launch. */
  const launched = (manifest: Uint8Array): LaunchDelta => ({ file: 'output/0.beast2', manifest, segment: (hash) => storage.objects.read(repo, hash) });

  /** A job as its unit is staged, the segments its operations land in known. */
  type RoutedJob = MutationJob & { readonly lands: readonly string[] };

  /** Applies a stored delta as a launch does, with the unit run here over the
   *  files in memory: its answer, and the jobs it ran. */
  async function inLaunch(targets: LaunchTargets, delta: string): Promise<{ apply: MutationApply; jobs: readonly RoutedJob[] }> {
    const files = new Map<string, Uint8Array>();
    const emitted = launched(await storage.objects.read(repo, delta));
    const routed = await routeMutation(storage, repo, targets, emitted,
      // Kept as a host with a disk keeps it: a moment later
      { write: async (name, bytes) => { await Promise.resolve(); files.set(name, bytes); } });
    if ('answer' in routed) return { apply: routed.answer, jobs: [] };
    const jobs = await Promise.all(routed.jobs.map(async (job) => ({ ...job, lands: job.lands ?? await landingSegments(emitted, job.base.manifest) })));
    // What the program wrote lies in the launch's directory already
    files.set(emitted.file, emitted.manifest);
    for (const { hash } of decodeCollectionManifest(emitted.manifest).entries) files.set(`${emitted.file}.segments/${hash}.beast2`, await emitted.segment(hash));
    for (const { base, lands, job } of jobs) {
      files.set(job.base, await storage.objects.read(repo, base.stored));
      for (const hash of lands) files.set(`${job.base}.segments/${hash}.beast2`, await storage.objects.read(repo, hash));
    }
    const io = new InMemoryUnitIO(files);
    const { outcome } = await executeUnit(patchUnitOf(jobs.map(({ job }) => job), 1, false), io, { platforms: () => [] });
    if (outcome.type === 'conflict') return { apply: routed.refused(Number(outcome.value.job), outcome.value.message), jobs };
    assert.equal(unitOutcomeReport(outcome), null);
    const manifests: string[] = [];
    for (const { base, job } of jobs) {
      manifests.push(await storePatchOutput(storage, repo, base, io.files.get(job.output)!, async (hash) => {
        const segment = io.files.get(`${job.output}.segments/${hash}.beast2`);
        if (segment !== undefined) await storage.objects.write(repo, segment);
        return segment !== undefined;
      }));
    }
    return { apply: routed.stored(manifests), jobs };
  }

  /** What the process answers for the same delta, as a launch says it. */
  async function inProcess(targets: LaunchTargets, delta: string): Promise<MutationApply> {
    try {
      switch (targets.kind) {
        case 'plain':
          return { kind: 'applied', written: { kind: 'plain', targets: await applyDelta(storage, repo, new Map(targets.targets), delta) } };
        case 'composite':
          return { kind: 'applied', written: { kind: 'composite', result: await applyCompositeDelta(storage, repo, targets.state, delta, targets.allowed) } };
        case 'collection':
          return { kind: 'applied', written: await appliedDelta(storage, repo, targets, delta, { kind: 'left', why: 'a test' }) };
      }
    } catch (err) {
      const refusal = err instanceof ExternalSourceWriteError ? 'external' : err instanceof DeltaConflictError ? 'conflict' : err instanceof SummaryIntegrityError ? 'integrity' : null;
      if (refusal === null) throw err;
      return { kind: 'refused', refusal, message: (err as Error).message };
    }
  }

  /** Applies a delta both ways, and answers what both answered. */
  async function agreed(targets: LaunchTargets, delta: string): Promise<{ apply: MutationApply; jobs: readonly RoutedJob[] }> {
    const answered = await inLaunch(targets, delta);
    assert.deepEqual(answered.apply, await inProcess(targets, delta));
    return answered;
  }

  /** The launch leaves a delta the process refuses: with `why`, in words that
   *  name what stopped it. */
  async function left(targets: LaunchTargets, delta: string, why: RegExp, refused: RegExp): Promise<void> {
    const { apply } = await inLaunch(targets, delta);
    assert.equal(apply.kind, 'left');
    assert.match((apply as Extract<MutationApply, { kind: 'left' }>).why, why);
    await assert.rejects(async () => {
      const answer = await inProcess(targets, delta);
      if (answer.kind === 'refused') throw new Error(answer.message);
    }, refused);
  }

  describe('of a plain record', () => {
    const JobsType = DictType(StringType, JobType);
    const ByPressKey = StructType({ ik: PressType, k: StringType });
    const ByPressType = DictType(ByPressKey, IntegerType);
    const N = 12_000;
    // Index names either side of `primary` in the delta's order
    const TARGETS: DeltaTarget[] = [
      { name: 'by_press', keyType: ByPressKey, collectionType: ByPressType },
      { name: 'primary', keyType: StringType, collectionType: JobsType },
      { name: 'run_load', keyType: LoadKeyType, collectionType: LoadType, summary: true },
    ];
    let held: Map<string, string>;
    let targets: MutationTargets;
    before(async () => {
      const rows = Array.from({ length: N }, (_, i): [string, Job] => [idOf(i), jobOf(i)]);
      const loads = new Map<string, Totals>();
      for (const [, { press }] of rows) loads.set(press, { count: (loads.get(press)?.count ?? 0n) + 1n, ms: 0n });
      held = new Map([
        ['primary', await store(JobsType, sorted(StringType, rows))],
        ['by_press', await store(ByPressType, sorted(ByPressKey, rows.map(([k, { press, hours }]) => [{ ik: { press }, k }, hours])))],
        ['run_load', await store(LoadType, sorted(LoadKeyType, [...loads].map(([press, totals]) => [loadKey(press), totals])))],
      ]);
      targets = { kind: 'plain', targets: held };
    });

    /** A job moved to another press: what its Save's program emits. */
    const moved = (i: number, press: string): Entry[] => {
      const { press: from, hours } = jobOf(i);
      return [
        ['by_press', { ik: { press: from }, k: idOf(i) }, variant('delete', hours)],
        ['by_press', { ik: { press }, k: idOf(i) }, variant('insert', hours)],
        ['primary', idOf(i), variant('update', jobDiff(jobOf(i), { press, hours }))],
      ];
    };

    it('stores the manifests the process stores, reading of each collection only the segments its changes land in', async () => {
      // One job moved, and one deleted whose press had three
      const entries: Entry[] = [
        ...moved(5_000, pressOf(2_222)),
        ['by_press', { ik: { press: pressOf(7) }, k: idOf(7) }, variant('delete', jobOf(7).hours)],
        ['primary', idOf(7), variant('delete', jobOf(7))],
        ['run_load', loadKey(pressOf(7)), add(-1n, 0n)],
        ['run_load', loadKey(pressOf(1_000)), add(-1n, 0n)],
        ['run_load', loadKey(pressOf(2_222)), add(1n, 0n)],
      ];
      const { apply, jobs } = await agreed(targets, await deltaOf(TARGETS, entries));
      assert.equal(apply.kind, 'applied');
      assert.deepEqual(jobs.map(({ target }) => target), ['by_press', 'primary', 'run_load'], 'a job a target, in the delta\'s order');
      for (const { target, base, lands, job } of jobs) {
        assert.equal(base.stored, held.get(target));
        assert.equal(job.fold.type, target === 'run_load' ? 'some' : 'none', target);
        assert.equal(new Set(lands).size, lands.length, 'each segment once');
        assert.ok(lands.length >= 1 && lands.length <= 3 && lands.length < base.manifest.entries.length, `${target}: ${lands.length} of ${base.manifest.entries.length} segments`);
      }
    });

    it('stores them for changes in every segment, and leaves out a target the delta does not name', async () => {
      const everywhere = Array.from({ length: N / 40 }, (_, i): Entry => ['primary', idOf(i * 40), variant('update', jobDiff(jobOf(i * 40), { ...jobOf(i * 40), hours: 99n }))]);
      const { apply, jobs } = await agreed(targets, await deltaOf(TARGETS, everywhere));
      assert.equal(jobs.length, 1);
      assert.equal(jobs[0]!.lands.length, jobs[0]!.base.manifest.entries.length);
      assert.ok(apply.kind === 'applied' && apply.written.kind === 'plain');
      assert.deepEqual([...apply.written.targets.keys()], ['primary']);
    });

    it('stores them for more changes than a file of operations is written at once, past its first segment', async () => {
      const inserts = Array.from({ length: 30_000 }, (_, i): Entry => ['primary', `${idOf(N + i)}`, variant('insert', jobOf(i))]);
      const { apply } = await agreed(targets, await deltaOf(TARGETS, inserts));
      assert.equal(apply.kind, 'applied');
    });

    it('answers a delta that changes nothing with nothing changed, and runs no unit', async () => {
      const { apply, jobs } = await agreed(targets, await deltaOf(TARGETS, []));
      assert.deepEqual(apply, { kind: 'applied', written: { kind: 'plain', targets: new Map() } });
      assert.equal(jobs.length, 0);
      // A program that emits nothing leaves no file to read the delta from
      const nothing = await routeMutation(storage, repo, targets, null, { write: () => assert.fail('there is nothing to keep') });
      assert.deepEqual(nothing, { answer: apply });
    });

    it('changes a Set by its own operations, and a collection from empty and to it', async () => {
      const FlagsType = SetType(StringType);
      const flags = await store(FlagsType, new SortedSet(Array.from({ length: 9_000 }, (_, i) => idOf(2 * i)), compareFor(StringType)));
      const flagTargets: DeltaTarget[] = [{ name: 'primary', keyType: StringType, collectionType: FlagsType }];
      const { jobs } = await agreed({ kind: 'plain', targets: new Map([['primary', flags]]) }, await deltaOf(flagTargets, [
        ['primary', idOf(100), variant('delete', null)],
        ['primary', idOf(101), variant('insert', null)],
        ['primary', idOf(17_999), variant('insert', null)],
      ]));
      assert.equal(jobs.length, 1);

      const few = Array.from({ length: 3 }, (_, i): [string, Job] => [idOf(i), jobOf(i)]);
      const primary = [TARGETS[1]!];
      const empty: MutationTargets = { kind: 'plain', targets: new Map([['primary', await store(JobsType, sorted(StringType, []))]]) };
      await agreed(empty, await deltaOf(primary, few.map(([k, v]): Entry => ['primary', k, variant('insert', v)])));
      const three: MutationTargets = { kind: 'plain', targets: new Map([['primary', await store(JobsType, sorted(StringType, few))]]) };
      await agreed(three, await deltaOf(primary, few.map(([k, v]): Entry => ['primary', k, variant('delete', v)])));
    });

    it('refuses what the delta refuses itself, before any unit runs', async () => {
      const { apply, jobs } = await agreed(targets, await deltaOf(TARGETS, [[DELTA_CONFLICT, 'job j-000007 is not as it was read', null], ...moved(5, pressOf(9))]));
      assert.deepEqual(apply, { kind: 'refused', refusal: 'conflict', message: 'job j-000007 is not as it was read' });
      assert.equal(jobs.length, 0);
    });

    it('refuses a stale change and a total a summary cannot hold as the process does, naming the target', async () => {
      const stale: Entry = ['primary', idOf(3), variant('insert', jobOf(3))];
      const conflict = await agreed(targets, await deltaOf(TARGETS, [...moved(5, pressOf(9)), stale]));
      assert.ok(conflict.apply.kind === 'refused' && conflict.apply.refusal === 'conflict');
      assert.match(conflict.apply.message, /^primary: Cannot insert key "j-000003" - key already exists with value /);

      const integrity = await agreed(targets, await deltaOf(TARGETS, [['run_load', loadKey(pressOf(7)), add(-4n, 0n)]]));
      assert.deepEqual(integrity.apply, {
        kind: 'refused', refusal: 'integrity',
        message: 'run_load: the total under (ik=(press="P-00007"), k=null) would be -1 rows covering 0 ms — fewer than no rows: the summary disagrees with its record; rebuild it (e3 reindex)',
      });
    });

    it('refuses the first of several, in the order of the delta\'s targets and then of their keys', async () => {
      const byPress: Entry = ['by_press', { ik: { press: pressOf(1) }, k: idOf(1) }, variant('insert', 1n)];
      const primary: Entry = ['primary', idOf(3), variant('insert', jobOf(3))];
      const later: Entry = ['primary', idOf(9_000), variant('delete', jobOf(1))];
      const load: Entry = ['run_load', loadKey(pressOf(7)), add(-4n, 0n)];
      const first = async (entries: Entry[]): Promise<string> => {
        const { apply } = await agreed(targets, await deltaOf(TARGETS, entries));
        assert.equal(apply.kind, 'refused');
        return (apply as Extract<MutationApply, { kind: 'refused' }>).message.slice(0, 35);
      };
      assert.equal(await first([byPress, primary, later, load]), 'by_press: Cannot insert key (ik=(pr');
      assert.equal(await first([primary, later, load]), 'primary: Cannot insert key "j-00000');
      assert.equal(await first([later, load]), 'primary: Cannot delete key "j-00900');
    });

    it('leaves to the process a target the record does not hold, an Array, a summary\'s op that adds nothing, and a collection an older e3 cut', async () => {
      const ghost: DeltaTarget = { name: 'by_ghost', keyType: StringType, collectionType: JobsType };
      await left(targets, await deltaOf([ghost, ...TARGETS], [['by_ghost', 'a', variant('insert', jobOf(1))], ...moved(5, pressOf(9))]),
        /names target 'by_ghost', which this record does not hold/, /names target 'by_ghost', which this record does not hold/);

      const list = await store(ArrayType(JobType), [jobOf(1)]);
      await left({ kind: 'plain', targets: new Map([['primary', list]]) }, await deltaOf([TARGETS[1]!], [['primary', 'a', variant('insert', jobOf(1))]]),
        /'primary' holds Array/, /a mutation delta addresses Set and Dict targets by key; 'primary' holds Array/);

      const older = await storeSegmentsOf(storage, repo, encodeInSegmentsOf(JobsType, 700)(sorted(StringType, Array.from({ length: 2_000 }, (_, i) => [idOf(i), jobOf(i)])) as never));
      await left({ kind: 'plain', targets: new Map([['primary', older]]) }, await deltaOf([TARGETS[1]!], [['primary', idOf(3), variant('delete', jobOf(3))]]),
        /'primary' was cut under test\/as-encoded/, /an older e3 wrote this repository/);

      // No program writes one, so its delta's type is made by hand: a summary's
      // arm whose second op is no `add`
      const OpType = VariantType({ run_load: VariantType({ add: TotalsType, delete: TotalsType }) });
      const MixedType = DictType(VariantType({ run_load: LoadKeyType }), OpType);
      const objects: Uint8Array[] = [];
      let manifest: Uint8Array | undefined;
      const writer = new Beast2ManifestWriter(MixedType, { object: (_hash, bytes) => { objects.push(bytes); }, manifest: (bytes) => { manifest = bytes; } });
      writer.add([variant('run_load', loadKey(pressOf(1))), variant('run_load', variant('add', { count: 1n, ms: 0n }))]);
      writer.add([variant('run_load', loadKey(pressOf(2))), variant('run_load', variant('delete', { count: 1n, ms: 0n }))]);
      writer.finish();
      await storage.objects.writeMany(repo, objects);
      await left(targets, await storage.objects.write(repo, manifest!),
        /^run_load: a summary's arm carries 'delete' under/, /^Error: run_load: a summary's arm carries 'delete' under/);
    });

    it('leaves the delta to the process where the launch cannot keep a file, with no write still under way', async () => {
      const unhandled: unknown[] = [];
      const note = (err: unknown): void => { unhandled.push(err); };
      process.on('unhandledRejection', note);
      try {
        const delta = await deltaOf(TARGETS, Array.from({ length: 30_000 }, (_, i): Entry => ['primary', idOf(N + i), variant('insert', jobOf(i))]));
        const opened = launched(await storage.objects.read(repo, delta));
        for (const failing of [0, 1, 4]) {
          let begun = 0;
          let under = 0;
          const routed = await routeMutation(storage, repo, targets, opened, {
            write: async () => {
              const at = begun++;
              under++;
              // The write that fails does so at once, and the others land later
              if (at !== failing) await new Promise((resolve) => setTimeout(resolve, 20));
              under--;
              if (at === failing) throw new Error('no space left on device');
            },
          });
          assert.deepEqual(routed, { answer: { kind: 'left', why: 'no space left on device' } });
          assert.equal(under, 0, `writes still under way once write ${failing} had failed`);
          assert.ok(begun > failing);
        }
        await new Promise((resolve) => setImmediate(resolve));
        assert.deepEqual(unhandled, []);
      } finally {
        process.off('unhandledRejection', note);
      }
    });
  });

  describe('of a composite record', () => {
    const KeyType = VariantType({ erp: StringType, own: StringType, shop: StringType });
    const JobsType = DictType(KeyType, JobType);
    const ByPressKey = StructType({ ik: PressType, k: KeyType });
    const ByPressType = DictType(ByPressKey, IntegerType);
    // What the program emits of a summary names the source a change is of
    const LoadDeltaKey = StructType({ ik: PressType, k: StringType });
    const TARGETS: DeltaTarget[] = [
      { name: 'by_press', keyType: ByPressKey, collectionType: ByPressType },
      { name: 'primary', keyType: KeyType, collectionType: JobsType },
      { name: 'run_load', keyType: LoadDeltaKey, collectionType: LoadType, summary: true },
    ];
    const N = 8_000;
    type Source = 'erp' | 'own' | 'shop';
    const SOURCES: readonly Source[] = ['erp', 'own', 'shop'];
    const keyOf = (source: Source, i: number) => variant(source, idOf(i));
    const loadOf = (source: string, press: string) => ({ ik: { press }, k: source });
    let targets: Extract<MutationTargets, { kind: 'composite' }>;
    before(async () => {
      const sources = new Map<string, string>();
      const byPress = new Map<string, string>();
      const load = new Map<string, string>();
      const merged = new Map<string, Totals>();
      for (const source of SOURCES) {
        // The external source holds a row fewer, so its summary is an object of its own
        const rows = Array.from({ length: source === 'erp' ? N - 1 : N }, (_, i): [unknown, Job] => [keyOf(source, i), jobOf(i)]);
        sources.set(source, await store(JobsType, sorted(KeyType, rows)));
        byPress.set(source, await store(ByPressType, sorted(ByPressKey, rows.map(([k, { press, hours }]) => [{ ik: { press }, k }, hours]))));
        const totals = new Map<string, Totals>();
        for (const [, { press }] of rows) {
          for (const into of [totals, merged]) into.set(press, { count: (into.get(press)?.count ?? 0n) + 1n, ms: 0n });
        }
        load.set(source, await store(LoadType, sorted(LoadKeyType, [...totals].map(([press, t]) => [loadKey(press), t]))));
      }
      targets = {
        kind: 'composite',
        state: {
          sources,
          indexes: new Map([
            ['by_press', { index: 'a'.repeat(64), sources: byPress, merged: none }],
            ['run_load', { index: 'b'.repeat(64), sources: load, merged: some(await store(LoadType, sorted(LoadKeyType, [...merged].map(([press, t]) => [loadKey(press), t])))) }],
          ]),
        },
        allowed: new Set(['own', 'shop']),
      };
    });
    const composite = (entries: Entry[]): Promise<string> => deltaOf(TARGETS, entries, true);

    /** A job of a source moved from its press to another. */
    const moved = (source: Source, i: number, press: string): Entry[] => {
      const { press: from, hours } = jobOf(i);
      return [
        ['by_press', { ik: { press: from }, k: keyOf(source, i) }, variant('delete', hours)],
        ['by_press', { ik: { press }, k: keyOf(source, i) }, variant('insert', hours)],
        ['primary', keyOf(source, i), variant('update', jobDiff(jobOf(i), { press, hours }))],
        ['run_load', loadOf(source, from), add(-1n, 0n)],
        ['run_load', loadOf(source, press), add(1n, 0n)],
      ];
    };

    it('changes each source\'s own collections and the net in a summary\'s merged, as the process does, and no other source\'s', async () => {
      const { apply, jobs } = await agreed(targets, await composite([...moved('own', 100, pressOf(1_500)), ...moved('shop', 7_000, pressOf(44))]));
      assert.ok(apply.kind === 'applied' && apply.written.kind === 'composite');
      const { sources, indexes } = apply.written.result;
      assert.deepEqual([...sources.keys()], ['own', 'shop']);
      assert.deepEqual([...indexes.get('run_load')!.sources.keys()].sort(), ['own', 'shop']);
      assert.notEqual(indexes.get('run_load')!.merged, (targets.state.indexes.get('run_load')!.merged as { value: string }).value);
      assert.equal(indexes.get('by_press')!.merged, undefined);
      // The delta's order of targets; within one its sources as it meets them, a summary's merged last
      assert.deepEqual(jobs.map(({ target, job }) => [target, job.fold.type]), [
        ['by_press', 'none'], ['by_press', 'none'], ['primary:own', 'none'], ['primary:shop', 'none'],
        ['run_load', 'some'], ['run_load', 'some'], ['run_load', 'some'],
      ]);
      assert.equal(jobs.at(-1)!.base.stored, (targets.state.indexes.get('run_load')!.merged as { value: string }).value);
      const external = new Set([targets.state.sources.get('erp'), ...[...targets.state.indexes.values()].map((index) => index.sources.get('erp'))]);
      assert.ok(jobs.every(({ base }) => !external.has(base.stored)), 'no job of the source no mutation writes');
    });

    it('answers a delta that changes nothing with nothing changed, and runs no unit', async () => {
      const { apply, jobs } = await agreed(targets, await composite([]));
      assert.equal(jobs.length, 0);
      assert.deepEqual(await routeMutation(storage, repo, targets, null, { write: () => assert.fail('there is nothing to keep') }), { answer: apply });
    });

    it('keeps the merged a summary holds where the sources\' changes come to nothing together', async () => {
      const { apply, jobs } = await agreed(targets, await composite([
        ['run_load', loadOf('own', pressOf(5)), add(-1n, 0n)],
        ['run_load', loadOf('shop', pressOf(5)), add(1n, 0n)],
      ]));
      assert.equal(jobs.length, 2);
      assert.ok(apply.kind === 'applied' && apply.written.kind === 'composite');
      assert.equal(apply.written.result.indexes.get('run_load')!.merged, (targets.state.indexes.get('run_load')!.merged as { value: string }).value);
    });

    it('refuses a write of an external source its program refused, ahead of a conflict', async () => {
      const { apply, jobs } = await agreed(targets, await composite([
        [DELTA_CONFLICT, 'stale', null], [DELTA_EXTERNAL, "cannot mutate external source 'erp'", null], ...moved('own', 5, pressOf(9)),
      ]));
      assert.deepEqual(apply, { kind: 'refused', refusal: 'external', message: "cannot mutate external source 'erp'" });
      assert.equal(jobs.length, 0);
    });

    it('refuses a source\'s stale change and a source\'s total before the merged one, each as the process does', async () => {
      const stale = await agreed(targets, await composite([...moved('own', 5, pressOf(9)), ['primary', keyOf('shop', 3), variant('insert', jobOf(3))]]));
      assert.ok(stale.apply.kind === 'refused' && stale.apply.refusal === 'conflict');
      assert.match(stale.apply.message, /^primary:shop: Cannot insert key \.shop "j-000003" - /);

      // A source of two rows there takes three, and the sources' six take seven:
      // both totals are refused, and the source's is the one said
      const short = await agreed(targets, await composite([['run_load', loadOf('own', pressOf(5)), add(-7n, 0n)]]));
      assert.ok(short.apply.kind === 'refused' && short.apply.refusal === 'integrity');
      assert.match(short.apply.message, /^run_load: the total under \(ik=\(press="P-00005"\), k=null\) would be -5 rows /);
    });

    it('leaves to the process a change to a source no mutation writes, and one to a source there is none of', async () => {
      await left(targets, await composite([...moved('own', 5, pressOf(9)), ['primary', keyOf('erp', 3), variant('delete', jobOf(3))]]),
        /^cannot mutate external source 'erp'$/, /cannot mutate external source 'erp'/);
      const ghost: MutationTargets = { ...targets, allowed: new Set([...SOURCES, 'ghost']), state: { ...targets.state, sources: new Map([...targets.state.sources].filter(([s]) => s !== 'own')) } };
      await left(ghost, await composite(moved('own', 5, pressOf(9))), /names unknown source 'own'/, /names unknown source 'own'/);
    });

    it('leaves to the process sources\' changes whose sum no Integer holds, which it refuses by the true sum', async () => {
      // Each source's total is one an Integer holds, and three of them wrap to
      // one it holds too
      const largest = (1n << 63n) - 1n;
      const every: MutationTargets = { ...targets, allowed: new Set(SOURCES) };
      for (const sources of [SOURCES, SOURCES.slice(1)]) {
        await left(every, await composite(sources.map((source): Entry => ['run_load', loadOf(source, pressOf(5)), add(1n, largest)])),
          /^the change to 'run_load' is one no Integer holds$/,
          new RegExp(`run_load: the total under .* would be ${6 + sources.length} rows covering ${BigInt(sources.length) * largest} ms — past the largest Integer`));
      }
    });

    it('answers what the process does, whatever mix of changes a fixed stream makes', async () => {
      // xorshift32: a fixed stream, so a failure reproduces exactly
      let state = 0x51ed27;
      const next = (below: number): number => {
        state ^= state << 13; state >>>= 0;
        state ^= state >>> 17;
        state ^= state << 5; state >>>= 0;
        return state % below;
      };
      const kinds = new Map<string, number>();
      for (let round = 0; round < 30; round++) {
        const entries = new Map<string, Entry>();
        const keep = (entry: Entry, at: string): void => { entries.set(at, entry); };
        for (let n = next(60) + 1; n > 0; n--) {
          const source = SOURCES[1 + next(2)]!;
          const i = next(N);
          for (const entry of moved(source, i, pressOf(next(4_200)))) {
            const [target, key] = entry;
            keep(entry, target === 'primary' ? `p${source}${i}` : target === 'by_press' ? `b${source}${i}${(key as { ik: { press: string } }).ik.press}` : `l${source}${(key as { ik: { press: string } }).ik.press}`);
          }
        }
        // One round in three holds a change the record disagrees with
        if (next(3) === 0) keep(['primary', keyOf('own', N + 5), variant('delete', jobOf(1))], 'bad');
        const { apply } = await agreed(targets, await composite([...entries.values()]));
        kinds.set(apply.kind, (kinds.get(apply.kind) ?? 0) + 1);
      }
      assert.ok((kinds.get('applied') ?? 0) > 5 && (kinds.get('refused') ?? 0) > 2, `both happen: ${JSON.stringify([...kinds])}`);
    });
  });

  describe('of one collection, whose program emitted its operations', () => {
    const JobsType = DictType(StringType, JobType);
    const JobOps = DictType(StringType, dictPatchOpsType(JobType));
    const LoadOps = DictType(LoadKeyType, TotalsType);
    const N = 12_000;
    let jobs: CollectionTarget;
    let load: CollectionTarget;
    before(async () => {
      const rows = Array.from({ length: N }, (_, i): [string, Job] => [idOf(i), jobOf(i)]);
      jobs = { kind: 'collection', target: 'primary:erp', base: await store(JobsType, sorted(StringType, rows)), summary: false };
      load = {
        kind: 'collection', target: 'run_load', summary: true,
        base: await store(LoadType, sorted(LoadKeyType, Array.from({ length: 4_000 }, (_, i) => [loadKey(pressOf(i)), { count: 3n, ms: 0n }]))),
      };
    });
    const jobOps = (entries: [string, unknown][]): Promise<string> => store(JobOps, sorted(StringType, entries));

    it('stores the manifest the process stores, its operations the file the program wrote, read by nothing here', async () => {
      const ops = await jobOps([
        [idOf(7), variant('delete', jobOf(7))],
        [idOf(9_000), variant('update', jobDiff(jobOf(9_000), { ...jobOf(9_000), hours: 99n }))],
        [idOf(N + 4), variant('insert', jobOf(4))],
      ]);
      const { apply, jobs: ran } = await agreed(jobs, ops);
      assert.ok(apply.kind === 'applied' && apply.written.kind === 'collection');
      assert.notEqual(apply.written.manifest, jobs.base);
      assert.equal(ran.length, 1);
      assert.equal(ran[0]!.job.ops, 'output/0.beast2');
      assert.equal(ran[0]!.job.fold.type, 'none');
      assert.equal(ran[0]!.lands.length, 3, 'each lands in a segment of its own');

      // The routing opens the operations' manifest, and no segment of them
      const routed = await routeMutation(storage, repo, jobs,
        { ...launched(await storage.objects.read(repo, ops)), segment: () => assert.fail('nothing here reads a change') },
        { write: () => assert.fail('there is no file to write') });
      assert.ok('jobs' in routed);
      assert.equal(routed.jobs[0]!.lands, null);
    });

    it('adds a summary\'s changes to its totals, and leaves a program that emitted nothing its manifest', async () => {
      const { apply, jobs: ran } = await agreed(load, await store(LoadOps, sorted(LoadKeyType, [
        [loadKey(pressOf(7)), { count: -3n, ms: 0n }], [loadKey(pressOf(3_000)), { count: 2n, ms: 60n }], [loadKey('Q'), { count: 1n, ms: 5n }],
      ])));
      assert.ok(apply.kind === 'applied' && apply.written.kind === 'collection');
      assert.equal(ran[0]!.job.fold.type, 'some');
      const held = await DatasetSegments.open(storage, repo, apply.written.manifest);
      assert.equal(held.elementCount, 4_000, 'one gone, and one come');

      for (const targets of [jobs, load]) {
        const nothing = await routeMutation(storage, repo, targets, null, { write: () => assert.fail('there is nothing to keep') });
        assert.deepEqual(nothing, { answer: { kind: 'applied', written: { kind: 'collection', manifest: targets.base } } });
      }
      assert.deepEqual((await inProcess(jobs, await jobOps([]))), { kind: 'applied', written: { kind: 'collection', manifest: jobs.base } });
    });

    it('refuses a stale change and a total a summary cannot hold as the process does, naming the collection', async () => {
      const stale = await agreed(jobs, await jobOps([[idOf(3), variant('insert', jobOf(3))]]));
      assert.ok(stale.apply.kind === 'refused' && stale.apply.refusal === 'conflict');
      assert.match(stale.apply.message, /^primary:erp: Cannot insert key "j-000003" - key already exists with value /);
      const short = await agreed(load, await store(LoadOps, sorted(LoadKeyType, [[loadKey(pressOf(7)), { count: -4n, ms: 0n }]])));
      assert.ok(short.apply.kind === 'refused' && short.apply.refusal === 'integrity');
      assert.match(short.apply.message, /^run_load: the total under .* would be -1 rows covering 0 ms — fewer than no rows/);
    });

    it('leaves operations that are another collection\'s, and applies none of them', async () => {
      const { apply } = await inLaunch(jobs, await store(LoadOps, sorted(LoadKeyType, [[loadKey(pressOf(7)), { count: 1n, ms: 0n }]])));
      assert.ok(apply.kind === 'left');
      assert.match(apply.why, /^the changes to 'primary:erp' are \.Dict .*, and it takes \.Dict /);
    });

    it('answers what the process does, whatever changes a fixed stream makes', async () => {
      let state = 0x2f6e2b1;
      const next = (below: number): number => {
        state ^= state << 13; state >>>= 0;
        state ^= state >>> 17;
        state ^= state << 5; state >>>= 0;
        return state % below;
      };
      for (let round = 0; round < 20; round++) {
        const entries = new Map<string, unknown>();
        for (let n = next(400) + 1; n > 0; n--) {
          const i = next(N + 2_000);
          entries.set(idOf(i), i >= N ? variant('insert', jobOf(i)) : next(2) === 0 ? variant('delete', jobOf(i))
            : variant('update', jobDiff(jobOf(i), { press: pressOf(next(4_000)), hours: 50n })));
        }
        assert.equal((await agreed(jobs, await jobOps([...entries]))).apply.kind, 'applied');
      }
    });
  });

  describe('taken by the write that launched it', () => {
    const JobsType = DictType(StringType, JobType);
    const TARGETS: DeltaTarget[] = [{ name: 'primary', keyType: StringType, collectionType: JobsType }];
    let targets: Extract<MutationTargets, { kind: 'plain' }>;
    let delta: string;
    let stale: string;
    /** What the process leaves of the delta, and a manifest it does not. */
    let after: string;
    let other: string;
    before(async () => {
      const rows = Array.from({ length: 3_000 }, (_, i): [string, Job] => [idOf(i), jobOf(i)]);
      other = await store(JobsType, sorted(StringType, rows));
      targets = { kind: 'plain', targets: new Map([['primary', other]]) };
      delta = await deltaOf(TARGETS, [['primary', idOf(7), variant('delete', jobOf(7))]]);
      stale = await deltaOf(TARGETS, [['primary', idOf(7), variant('insert', jobOf(7))]]);
      after = (await applyDelta(storage, repo, new Map(targets.targets), delta)).get('primary')!;
      message = await applyDelta(storage, repo, new Map(targets.targets), stale).then(() => assert.fail('the delta is stale'), (err: Error) => err.message);
      assert.match(message, /^primary: Cannot insert key "j-000007" - key already exists with value /);
    });
    const applied = (hash: string): MutationApply => ({ kind: 'applied', written: { kind: 'plain', targets: new Map([['primary', hash]]) } });
    /** What the process says of the stale delta. */
    let message: string;

    /** The primary the write takes from an answer. */
    async function taken(deltaHash: string, apply: MutationApply): Promise<string | undefined> {
      return (await appliedDelta(storage, repo, targets, deltaHash, apply)).targets.get('primary');
    }

    it('is the launch\'s where it applied it, and the process\'s where it left it', async () => {
      // A manifest the process would not leave says whose answer is taken
      assert.equal(await taken(delta, applied(other)), other);
      assert.equal(await taken(delta, { kind: 'left', why: 'a test' }), after);
    });

    it('refuses in the class the process refuses in, and the launch\'s words', async () => {
      for (const [refusal, of] of [['external', ExternalSourceWriteError], ['conflict', DeltaConflictError], ['integrity', SummaryIntegrityError]] as const) {
        await assert.rejects(taken(delta, { kind: 'refused', refusal, message: `the ${refusal} one` }), (err) => {
          assert.ok(err instanceof of, `${refusal} is thrown as ${of.name}`);
          assert.equal(err.message, `the ${refusal} one`);
          return true;
        });
      }
      await assert.rejects(taken(stale, { kind: 'left', why: 'a test' }), (err) => err instanceof DeltaConflictError && err.message === message);
    });

    it('is no answer where it holds another kind of record\'s manifests', async () => {
      await assert.rejects(taken(delta, { kind: 'applied', written: { kind: 'composite', result: { sources: new Map(), indexes: new Map() } } }),
        /a launch answered a plain record's delta with a composite record's manifests/);
    });
  });

  it('reads a delta that is no target\'s as none it can route', async () => {
    const odd = await store(DictType(StringType, IntegerType), sorted(StringType, [['a', 1n]]));
    const { apply } = await inLaunch({ kind: 'plain', targets: new Map() }, odd);
    assert.deepEqual(apply, { kind: 'left', why: "the delta holds an entry that is no target's" });
    assert.equal((await DatasetSegments.open(storage, repo, odd)).segmentCount, 1);
  });
});
