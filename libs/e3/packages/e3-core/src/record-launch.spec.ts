/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A mutation's delta applied by the jobs a launch names before its program runs,
 * held to what the same changes come to on whole values
 * (`verify/delta-model.ts`).
 *
 * One property carries the module: **whatever a delta holds, the launch
 * answers what the model does.** Each case applies one delta both ways. The
 * launch stores the manifests the store gives the values after the write, or
 * refuses in the model's class and words, the first of several in one order.
 * The unit is given no segment of the record but those its runner asks for, so
 * a case can say what a write reads.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import {
  ArrayType, Beast2ManifestWriter, DictType, InMemoryUnitIO, IntegerType, NullType, SetType, SortedMap, SortedSet, StringType, StructType, VariantType,
  compareFor, decodeCollectionManifest, diffFor, encodeBeast2For, executeUnit, none, some, toEastTypeValue, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import {
  DELTA_CONFLICT, DELTA_EXTERNAL, RecordIndexObjectType, RecordSummaryTotalsType, TASK_OBJECT_KIND, TaskObjectType, encodeDatasetBlob, mutationDeltaType,
  type DeltaTarget,
} from '@elaraai/e3-types';
import { DatasetSegments } from './dataset-open.js';
import type { MutationApply, MutationResult, MutationSpec, MutationTargets, TaskResult } from './execution/interfaces.js';
import { UNIT_EMITTED_FILE, patchUnitOf } from './execution/unit-forms.js';
import { inputsHash } from './executions.js';
import { DeltaConflictError, ExternalSourceWriteError, IndexIntegrityError } from './record-apply.js';
import { storedRelay } from './record-delta-programs.js';
import { appliedDelta, executeLaunch, failureOf, planLaunch, type LaunchJob, type LaunchRunner } from './record-launch.js';
import type { StorageBackend } from './storage/interfaces.js';
import { storePatchOutput } from './store-collection.js';
import { createTestRepo, encodeInSegmentsOf, removeTestRepo, storeSegmentsOf } from './test-helpers.js';
import { datasetWrite } from './trees.js';
import { LocalStorage } from './storage/local/index.js';
import { uuidv7 } from './uuid.js';
import { modelApplied } from './verify/delta-model.js';
import { InProcessUnitRunner } from './verify/sim-runner.js';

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

/** A launch's files, whose host places a segment of the record where the patch
 *  asks for it, and no other. */
class LaunchIO extends InMemoryUnitIO {
  /** The segments asked for, by their files. */
  readonly asked = new Set<string>();

  constructor(files: ReadonlyMap<string, Uint8Array>, private readonly segments: ReadonlyMap<string, Uint8Array>) {
    super(files);
  }

  override segment(path: string, fetch: boolean): void {
    assert.ok(fetch, 'the unit leaves its segments to the host');
    this.wantSegment(path);
  }

  override wantSegment(path: string): void {
    const bytes = this.segments.get(path);
    if (bytes === undefined || this.files.has(path)) return;
    this.asked.add(path);
    this.makeDirectory(dirname(path));
    this.write(path, bytes);
  }
}

/** A job a launch ran. */
type RanJob = LaunchJob & {
  /** Whether it changed something. */
  readonly changed: boolean;
  /** How many segments its collection has, and how many of them were read. */
  readonly segments: number;
  readonly read: number;
};

/** What a launch came to: its answer, or its unit's failure, which is the
 *  execution's. */
interface Ran {
  readonly apply: MutationApply | { readonly kind: 'failed'; readonly message: string };
  readonly jobs: readonly RanJob[];
}

/** The jobs that changed something, by the collections they are of. */
const changedOf = (jobs: readonly RanJob[]): string[] => jobs.filter(({ changed }) => changed).map(({ target }) => target);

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

  /** Stores the object of an index by press: of entries that hold `Integer`s, or
   *  a summary. */
  const indexOf = (form: 'entries' | 'summary'): Promise<string> => storage.objects.write(repo, encodeBeast2For(RecordIndexObjectType)({
    keyIr: 'a'.repeat(64), multi: false, valueIr: none,
    keyType: toEastTypeValue(PressType), valueType: toEastTypeValue(form === 'summary' ? TotalsType : IntegerType),
    buildIr: 'b'.repeat(64), runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
    form: form === 'summary' ? variant('summary', { mergeIr: 'c'.repeat(64) }) : variant('entries', null),
  }));

  /** Applies a stored delta as a launch does, with its unit run here: what it
   *  came to, and the jobs it was given. */
  async function inLaunch(targets: MutationTargets, delta: string): Promise<Ran> {
    const plan = await planLaunch(storage, repo, targets);
    const files = new Map(plan.folds);
    /** Stages a manifest at a file, its segments among `segments`. */
    const stage = async (hash: string, file: string, segments: Map<string, Uint8Array>): Promise<number> => {
      const manifest = await storage.objects.read(repo, hash);
      const { entries } = decodeCollectionManifest(manifest);
      files.set(file, manifest);
      for (const entry of entries) segments.set(`${file}.segments/${entry.hash}.beast2`, await storage.objects.read(repo, entry.hash));
      return entries.length;
    };
    // What the program wrote lies in the launch's directory already
    await stage(delta, UNIT_EMITTED_FILE, files);
    const held = new Map<string, Uint8Array>();
    const counts: number[] = [];
    for (const { base, job } of plan.jobs) counts.push(await stage(base, job.base, held));

    const io = new LaunchIO(files, held);
    const { outcome, steps } = await executeUnit(patchUnitOf(plan.jobs.map(({ job }) => job), 1, true), io, { platforms: () => [] });
    const unchanged = new Set(steps[0]!.unchanged.map(Number));
    const jobs = plan.jobs.map((of, at): RanJob => ({
      ...of, changed: outcome.type === 'ok' && !unchanged.has(at), segments: counts[at]!,
      read: [...io.asked].filter((file) => file.startsWith(`${of.job.base}.segments/`)).length,
    }));
    if (outcome.type !== 'ok') {
      assert.ok(!plan.jobs.some(({ job }) => io.files.has(job.output)), 'a unit that did not do its work leaves no manifest');
      return { apply: plan.refused(outcome) ?? { kind: 'failed', message: outcome.value.message }, jobs };
    }
    const manifests = new Map<number, string>();
    for (const [at, { base, job, changed }] of jobs.entries()) {
      assert.equal(io.files.has(job.output), changed, `job ${at} wrote ${job.output} where it changed something`);
      if (!changed) continue;
      const manifest = decodeCollectionManifest(files.get(job.base)!);
      manifests.set(at, await storePatchOutput(storage, repo, { stored: base, manifest }, io.files.get(job.output)!, async (hash) => {
        const segment = io.files.get(`${job.output}.segments/${hash}.beast2`);
        if (segment !== undefined) await storage.objects.write(repo, segment);
        return segment !== undefined;
      }));
    }
    return { apply: plan.stored(manifests), jobs };
  }

  /** Applies a delta both ways, and answers what both answered. */
  async function agreed(targets: MutationTargets, delta: string): Promise<{ apply: MutationApply; jobs: readonly RanJob[] }> {
    const { apply, jobs } = await inLaunch(targets, delta);
    assert.deepEqual(apply, await modelApplied(storage, repo, targets, delta));
    return { apply: apply as MutationApply, jobs };
  }

  /** The launch's unit fails on a delta no program of e3's emits: with `why`, in
   *  words that name what stopped it. */
  async function fails(targets: MutationTargets, delta: string, why: RegExp): Promise<void> {
    const { apply } = await inLaunch(targets, delta);
    assert.ok(apply.kind === 'failed', `the launch ended ${apply.kind}`);
    assert.match(apply.message, why);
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
    let indexes: Map<string, string>;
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
      indexes = new Map([['by_press', await indexOf('entries')], ['run_load', await indexOf('summary')]]);
      targets = { kind: 'plain', targets: held, indexes };
    });
    /** A record of rows alone. */
    const rowsOf = (primary: string): MutationTargets => ({ kind: 'plain', targets: new Map([['primary', primary]]), indexes: new Map() });

    /** A job moved to another press: what its Save's program emits. */
    const moved = (i: number, press: string): Entry[] => {
      const { press: from, hours } = jobOf(i);
      return [
        ['by_press', { ik: { press: from }, k: idOf(i) }, variant('delete', hours)],
        ['by_press', { ik: { press }, k: idOf(i) }, variant('insert', hours)],
        ['primary', idOf(i), variant('update', jobDiff(jobOf(i), { press, hours }))],
      ];
    };

    it('stores the manifests of the values after, reading of each collection only the segments its changes land in', async () => {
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
      assert.deepEqual(jobs.map(({ target }) => target), ['primary', 'by_press', 'run_load'], 'the rows, then the indexes by name');
      assert.deepEqual(changedOf(jobs), ['primary', 'by_press', 'run_load']);
      for (const { target, base, segments, read, job } of jobs) {
        assert.equal(base, held.get(target));
        assert.equal(job.fold.type, target === 'run_load' ? 'some' : 'none', target);
        // Those its changes land in, and one beside each a re-cut may look into
        assert.ok(read >= 1 && read <= 6 && read < segments, `${target}: ${read} of ${segments} segments`);
      }
    });

    it('stores them for changes in every segment, and reads nothing of a target the delta does not name', async () => {
      const everywhere = Array.from({ length: N / 40 }, (_, i): Entry => ['primary', idOf(i * 40), variant('update', jobDiff(jobOf(i * 40), { ...jobOf(i * 40), hours: 99n }))]);
      const { apply, jobs } = await agreed(targets, await deltaOf(TARGETS, everywhere));
      assert.deepEqual(changedOf(jobs), ['primary']);
      assert.deepEqual(jobs.map(({ read }) => read), [jobs[0]!.segments, 0, 0]);
      assert.ok(apply.kind === 'applied' && apply.written.kind === 'plain');
      assert.deepEqual([...apply.written.targets.keys()], ['primary']);
    });

    it('stores them for more changes than a file of operations is written at once, past its first segment', async () => {
      const inserts = Array.from({ length: 30_000 }, (_, i): Entry => ['primary', `${idOf(N + i)}`, variant('insert', jobOf(i))]);
      const { apply } = await agreed(targets, await deltaOf(TARGETS, inserts));
      assert.equal(apply.kind, 'applied');
    });

    it('answers a delta that changes nothing with nothing changed, and reads nothing', async () => {
      const { apply, jobs } = await agreed(targets, await deltaOf(TARGETS, []));
      assert.deepEqual(apply, { kind: 'applied', written: { kind: 'plain', targets: new Map() } });
      assert.deepEqual(jobs.map(({ changed, read }) => [changed, read]), [[false, 0], [false, 0], [false, 0]]);
    });

    it('changes a Set by its own operations, and a collection from empty and to it', async () => {
      const FlagsType = SetType(StringType);
      const flags = await store(FlagsType, new SortedSet(Array.from({ length: 9_000 }, (_, i) => idOf(2 * i)), compareFor(StringType)));
      const flagTargets: DeltaTarget[] = [{ name: 'primary', keyType: StringType, collectionType: FlagsType }];
      const { jobs } = await agreed(rowsOf(flags), await deltaOf(flagTargets, [
        ['primary', idOf(100), variant('delete', null)],
        ['primary', idOf(101), variant('insert', null)],
        ['primary', idOf(17_999), variant('insert', null)],
      ]));
      assert.equal(jobs.length, 1);

      const few = Array.from({ length: 3 }, (_, i): [string, Job] => [idOf(i), jobOf(i)]);
      const primary = [TARGETS[1]!];
      await agreed(rowsOf(await store(JobsType, sorted(StringType, []))), await deltaOf(primary, few.map(([k, v]): Entry => ['primary', k, variant('insert', v)])));
      await agreed(rowsOf(await store(JobsType, sorted(StringType, few))), await deltaOf(primary, few.map(([k, v]): Entry => ['primary', k, variant('delete', v)])));
    });

    it('refuses what the delta refuses itself, before any collection is read', async () => {
      const { apply, jobs } = await agreed(targets, await deltaOf(TARGETS, [[DELTA_CONFLICT, 'job j-000007 is not as it was read', null], ...moved(5, pressOf(9))]));
      assert.deepEqual(apply, { kind: 'refused', refusal: 'conflict', message: 'job j-000007 is not as it was read' });
      assert.ok(jobs.every(({ read }) => read === 0));
    });

    it('refuses a stale change and a total a summary cannot hold, naming the target', async () => {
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

    it('refuses the first of several: the rows\' before any index\'s, the indexes by name, and each in the order of its keys', async () => {
      const byPress: Entry = ['by_press', { ik: { press: pressOf(1) }, k: idOf(1) }, variant('insert', 1n)];
      const primary: Entry = ['primary', idOf(3), variant('insert', jobOf(3))];
      const later: Entry = ['primary', idOf(9_000), variant('delete', jobOf(1))];
      const load: Entry = ['run_load', loadKey(pressOf(7)), add(-4n, 0n)];
      // A write the rows disagree with is stale, whatever an index then makes
      // of it; one they agree with is not, and the index is what is wrong
      const first = async (entries: Entry[]): Promise<string> => {
        const { apply } = await agreed(targets, await deltaOf(TARGETS, entries));
        assert.ok(apply.kind === 'refused', `the launch ended ${apply.kind}`);
        return `${apply.refusal}: ${apply.message.slice(0, 35)}`;
      };
      assert.equal(await first([byPress, primary, later, load]), 'conflict: primary: Cannot insert key "j-00000');
      assert.equal(await first([byPress, later, load]), 'conflict: primary: Cannot delete key "j-00900');
      assert.equal(await first([byPress, load]), 'integrity: by_press: Cannot insert key (ik=(pr');
      assert.equal(await first([load]), 'integrity: run_load: the total under (ik=(pres');
      const { apply } = await agreed(targets, await deltaOf(TARGETS, [byPress]));
      assert.ok(apply.kind === 'refused');
      assert.match(apply.message, /key already exists with value 1: the index disagrees with its record; rebuild it \(e3 reindex\)$/);
    });

    it('fails on a target the record does not hold, an Array, a summary\'s op that adds nothing, and a collection an older e3 cut', async () => {
      const ghost: DeltaTarget = { name: 'by_ghost', keyType: StringType, collectionType: JobsType };
      await fails(targets, await deltaOf([ghost, ...TARGETS], [['by_ghost', 'a', variant('insert', jobOf(1))], ...moved(5, pressOf(9))]),
        /^patch: no job takes the delta's change under \.by_ghost "a"$/);

      const list = await store(ArrayType(JobType), [jobOf(1)]);
      await fails(rowsOf(list), await deltaOf([TARGETS[1]!], [['primary', 'a', variant('insert', jobOf(1))]]),
        /^patch: job 0: the base is not a Set's or a Dict's manifest$/);

      const older = await storeSegmentsOf(storage, repo, encodeInSegmentsOf(JobsType, 700)(sorted(StringType, Array.from({ length: 2_000 }, (_, i) => [idOf(i), jobOf(i)])) as never));
      await fails(rowsOf(older), await deltaOf([TARGETS[1]!], [['primary', idOf(3), variant('delete', jobOf(3))]]),
        /^patch: job 0: the base is cut under another rule than the Writer's$/);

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
      // The delta has the one arm, so it is a record's with the one index
      const summaryAlone: MutationTargets = { kind: 'plain', targets: new Map([['run_load', held.get('run_load')!]]), indexes };
      await fails(summaryAlone, await storage.objects.write(repo, manifest!), /^patch: job 0: the ops hold /);
    });

    it('plans nothing over a state that names no object for one of its indexes', async () => {
      await assert.rejects(planLaunch(storage, repo, { kind: 'plain', targets: held, indexes: new Map([...indexes].slice(0, 1)) }),
        /^Error: the record's state names no object for its index 'run_load'$/);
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
            ['by_press', { index: await indexOf('entries'), sources: byPress, merged: none }],
            ['run_load', { index: await indexOf('summary'), sources: load, merged: some(await store(LoadType, sorted(LoadKeyType, [...merged].map(([press, t]) => [loadKey(press), t])))) }],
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

    it('changes each source\'s own collections and the net in a summary\'s merged, and no other source\'s', async () => {
      const { apply, jobs } = await agreed(targets, await composite([...moved('own', 100, pressOf(1_500)), ...moved('shop', 7_000, pressOf(44))]));
      assert.ok(apply.kind === 'applied' && apply.written.kind === 'composite');
      const { sources, indexes } = apply.written.result;
      assert.deepEqual([...sources.keys()], ['own', 'shop']);
      assert.deepEqual([...indexes.get('run_load')!.sources.keys()].sort(), ['own', 'shop']);
      assert.notEqual(indexes.get('run_load')!.merged, (targets.state.indexes.get('run_load')!.merged as { value: string }).value);
      assert.equal(indexes.get('by_press')!.merged, undefined);
      // The rows, then each index by name, a source at a time, a summary's merged last
      assert.deepEqual(jobs.map(({ target, source, job }) => [target, source, job.fold.type]), [
        ['primary:own', 'own', 'none'], ['primary:shop', 'shop', 'none'], ['by_press', 'own', 'none'], ['by_press', 'shop', 'none'],
        ['run_load', 'own', 'some'], ['run_load', 'shop', 'some'], ['run_load', null, 'some'],
      ]);
      assert.equal(changedOf(jobs).length, 7);
      assert.equal(jobs.at(-1)!.base, (targets.state.indexes.get('run_load')!.merged as { value: string }).value);
      const external = new Set([targets.state.sources.get('erp'), ...[...targets.state.indexes.values()].map((index) => index.sources.get('erp'))]);
      assert.ok(jobs.every(({ base }) => !external.has(base)), 'no job of the source no mutation writes');
    });

    it('reads nothing of a source the write leaves as it was, though it might have changed it', async () => {
      const { jobs } = await agreed(targets, await composite(moved('own', 100, pressOf(1_500))));
      assert.deepEqual(jobs.map(({ source, changed }) => [source, changed]), [
        ['own', true], ['shop', false], ['own', true], ['shop', false], ['own', true], ['shop', false], [null, true],
      ]);
      assert.ok(jobs.every(({ changed, read, segments }) => changed ? read > 0 && read < segments : read === 0));
    });

    it('answers a delta that changes nothing with nothing changed, and reads nothing', async () => {
      const { apply, jobs } = await agreed(targets, await composite([]));
      assert.deepEqual(apply, { kind: 'applied', written: { kind: 'composite', result: { sources: new Map(), indexes: new Map() } } });
      assert.ok(jobs.every(({ changed, read }) => !changed && read === 0));
    });

    it('reads why its program refused a write that may change no source, and lets no change of one pass', async () => {
      for (const allowed of [new Set<string>(), new Set(['ghost'])]) {
        const none: MutationTargets = { ...targets, allowed };
        const refused = await inLaunch(none, await composite([[DELTA_EXTERNAL, "cannot mutate external source 'erp'", null]]));
        assert.deepEqual(refused.apply, { kind: 'refused', refusal: 'external', message: "cannot mutate external source 'erp'" });
        assert.deepEqual(refused.jobs.map(({ target, read }) => [target, read]), [['primary:erp', 0]], 'one job, of the first source, to read it by');
        assert.deepEqual((await inLaunch(none, await composite([]))).apply, { kind: 'applied', written: { kind: 'composite', result: { sources: new Map(), indexes: new Map() } } });
        // No program of e3's emits these
        assert.deepEqual((await inLaunch(none, await composite([['primary', keyOf('erp', 3), variant('delete', jobOf(3))]]))).apply,
          { kind: 'refused', refusal: 'external', message: "cannot mutate external source 'erp'" });
        await fails(none, await composite(moved('own', 5, pressOf(9))), /^patch: no job takes the delta's change under \.by_press /);
      }
    });

    it('keeps the merged a summary holds where the sources\' changes come to nothing together', async () => {
      const { apply, jobs } = await agreed(targets, await composite([
        ['run_load', loadOf('own', pressOf(5)), add(-1n, 0n)],
        ['run_load', loadOf('shop', pressOf(5)), add(1n, 0n)],
      ]));
      assert.deepEqual(changedOf(jobs), ['run_load', 'run_load']);
      assert.equal(jobs.at(-1)!.changed, false);
      assert.ok(apply.kind === 'applied' && apply.written.kind === 'composite');
      assert.equal(apply.written.result.indexes.get('run_load')!.merged, (targets.state.indexes.get('run_load')!.merged as { value: string }).value);
    });

    it('refuses a write of an external source its program refused, ahead of a conflict', async () => {
      const { apply, jobs } = await agreed(targets, await composite([
        [DELTA_CONFLICT, 'stale', null], [DELTA_EXTERNAL, "cannot mutate external source 'erp'", null], ...moved('own', 5, pressOf(9)),
      ]));
      assert.deepEqual(apply, { kind: 'refused', refusal: 'external', message: "cannot mutate external source 'erp'" });
      assert.ok(jobs.every(({ read }) => read === 0));
    });

    it('refuses a source\'s stale change, and a source\'s total before the merged one', async () => {
      const stale = await agreed(targets, await composite([...moved('own', 5, pressOf(9)), ['primary', keyOf('shop', 3), variant('insert', jobOf(3))]]));
      assert.ok(stale.apply.kind === 'refused' && stale.apply.refusal === 'conflict');
      assert.match(stale.apply.message, /^primary:shop: Cannot insert key \.shop "j-000003" - /);

      // A source of two rows there takes three, and the sources' six take seven:
      // both totals are refused, and the source's is the one said
      const short = await agreed(targets, await composite([['run_load', loadOf('own', pressOf(5)), add(-7n, 0n)]]));
      assert.ok(short.apply.kind === 'refused' && short.apply.refusal === 'integrity');
      assert.match(short.apply.message, /^run_load: the total under \(ik=\(press="P-00005"\), k=null\) would be -5 rows /);
    });

    it('fails on a change to a source no mutation writes, and on one to a source there is none of', async () => {
      // A program refuses such a write itself: these are a delta no program of
      // e3's emits, and no launch lets it pass
      await fails(targets, await composite([...moved('own', 5, pressOf(9)), ['primary', keyOf('erp', 3), variant('delete', jobOf(3))]]),
        /^patch: no job takes the delta's change under \.primary \.erp "j-000003"$/);
      const ghost: MutationTargets = { ...targets, allowed: new Set([...SOURCES, 'ghost']), state: { ...targets.state, sources: new Map([...targets.state.sources].filter(([s]) => s !== 'own')) } };
      await fails(ghost, await composite(moved('own', 5, pressOf(9))), /^patch: no job takes the delta's change under \.by_press /);
    });

    it('refuses sources\' changes whose sum no Integer holds, by the true sum', async () => {
      // Each source's total is one an Integer holds, and three of them wrap to
      // one it holds too
      const largest = (1n << 63n) - 1n;
      const every: MutationTargets = { ...targets, allowed: new Set(SOURCES) };
      for (const sources of [SOURCES, SOURCES.slice(1)]) {
        const delta = await composite(sources.map((source): Entry => ['run_load', loadOf(source, pressOf(5)), add(1n, largest)]));
        const { apply } = await agreed(every, delta);
        assert.ok(apply.kind === 'refused' && apply.refusal === 'integrity');
        assert.equal(apply.message, `run_load: the ms of the changes under (ik=(press="P-00005"), k=null) come to ${BigInt(sources.length) * largest}, which no Integer holds`);
      }
    });

    it('answers what the model does, whatever mix of changes a fixed stream makes', async () => {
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

  describe('taken by the write that launched it', () => {
    const JobsType = DictType(StringType, JobType);
    const TARGETS: DeltaTarget[] = [{ name: 'primary', keyType: StringType, collectionType: JobsType }];
    let targets: Extract<MutationTargets, { kind: 'plain' }>;
    let delta: string;
    let stale: string;
    /** What the delta leaves of the rows. */
    let after: MutationApply;
    before(async () => {
      const rows = Array.from({ length: 3_000 }, (_, i): [string, Job] => [idOf(i), jobOf(i)]);
      targets = { kind: 'plain', targets: new Map([['primary', await store(JobsType, sorted(StringType, rows))]]), indexes: new Map() };
      delta = await deltaOf(TARGETS, [['primary', idOf(7), variant('delete', jobOf(7))]]);
      stale = await deltaOf(TARGETS, [['primary', idOf(7), variant('insert', jobOf(7))]]);
      after = await modelApplied(storage, repo, targets, delta);
      assert.equal(after.kind, 'applied');
    });

    it('is the manifests it applied it to, or its refusal in the refusal\'s class and the launch\'s words', () => {
      assert.ok(after.kind === 'applied' && after.written.kind === 'plain');
      assert.equal(appliedDelta(targets, after).targets.get('primary'), after.written.targets.get('primary'));
      for (const [refusal, of] of [['external', ExternalSourceWriteError], ['conflict', DeltaConflictError], ['integrity', IndexIntegrityError]] as const) {
        assert.throws(() => appliedDelta(targets, { kind: 'refused', refusal, message: `the ${refusal} one` }), (err) => {
          assert.ok(err instanceof of, `${refusal} is thrown as ${of.name}`);
          assert.equal(err.message, `the ${refusal} one`);
          return true;
        });
      }
    });

    it('is no answer where it left the delta, or holds another kind of record\'s manifests', () => {
      assert.throws(() => appliedDelta(targets, { kind: 'left', why: 'a test' }), /^Error: no launch applied the delta: a test$/);
      assert.throws(() => appliedDelta(targets, { kind: 'applied', written: { kind: 'composite', result: { sources: new Map(), indexes: new Map() } } }),
        /a launch answered a plain record's delta with a composite record's manifests/);
    });

    describe('where its launch left the delta', () => {
      /** A program that emits the delta it is given, as a task. */
      let program: string;
      before(async () => {
        const relay = await storage.objects.write(repo, storedRelay((await DatasetSegments.open(storage, repo, delta)).typeValue));
        program = await storage.objects.write(repo, encodeBeast2For(TaskObjectType)({
          kind: TASK_OBJECT_KIND, body: variant('east', { program: relay, before: [] }), runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
          inputs: [{ path: [], index: none, source: none, partition: none }], output: { path: [], kind: variant('dict', { merge: none }) }, role: variant('data', null), environment: none,
        }));
      });

      /** A runner that runs its units here, keeping what each launch was given
       *  and answered, `of` changing an answer by its place. */
      function kept(of: (result: MutationResult, at: number) => MutationResult = (result) => result): LaunchRunner & { readonly specs: MutationSpec[]; readonly answers: MutationResult[] } {
        const runner = new InProcessUnitRunner({ repo });
        const specs: MutationSpec[] = [];
        const answers: MutationResult[] = [];
        return {
          specs,
          answers,
          executeMutation: async (on, spec, options) => {
            specs.push(spec);
            const answer = of(await runner.executeMutation(on, spec, options), answers.length);
            answers.push(answer);
            return answer;
          },
        };
      }
      const leaving = (result: MutationResult): MutationResult => ({ ...result, apply: { kind: 'left', why: 'a test' } });

      it('applies it in a launch of its own, to the same bytes, running the program no more', async () => {
        const spec: MutationSpec = { taskHash: program, inputHashes: [delta], targets };
        const first = kept();
        const answer = await executeLaunch(storage, first, repo, spec);
        assert.deepEqual(answer.apply, after);
        assert.equal(first.answers.length, 1);

        // The cache answers the program's execution now, and another process applies its delta all the same
        const again = kept();
        const served = await executeLaunch(new LocalStorage(dirname(repo)), again, repo, spec);
        assert.deepEqual(again.answers.map(({ execution, apply }) => [execution.cached, apply.kind]), [[true, 'left'], [false, 'applied']]);
        assert.deepEqual(served.apply, after);
        assert.deepEqual([served.taskHash, served.execution.executionId, served.execution.outputHash], [program, answer.execution.executionId, delta], 'the execution is the program\'s');
      });

      it('gives the answer again with no launch of its own where this process has it, re-referencing what was written and nothing it was applied to', async () => {
        const spec: MutationSpec = { taskHash: program, inputHashes: [delta], targets };
        const own = new LocalStorage(dirname(repo));
        await executeLaunch(own, kept(), repo, spec);

        const touched: string[] = [];
        let gone = false;
        const objects = new Proxy(own.objects, {
          get(target, key): unknown {
            if (key === 'touch') {
              return (of: string, hashes: string[]): Promise<boolean[]> => {
                touched.push(...hashes);
                return gone ? Promise.resolve(hashes.map(() => false)) : target.touch(of, hashes);
              };
            }
            const member: unknown = Reflect.get(target, key, target);
            return typeof member === 'function' ? (member as (...args: unknown[]) => unknown).bind(target) : member;
          },
        });
        const watched = Object.create(own, { objects: { value: objects } }) as LocalStorage;
        const again = kept();
        const served = await executeLaunch(watched, again, repo, spec);
        assert.deepEqual(again.answers.map(({ apply }) => apply.kind), ['left'], 'the program alone is asked of the runner, and the cache has it');
        assert.deepEqual(served.apply, after);

        assert.ok(after.kind === 'applied' && after.written.kind === 'plain');
        const manifest = after.written.targets.get('primary')!;
        const entriesOf = async (hash: string): Promise<string[]> => (await DatasetSegments.open(storage, repo, hash)).manifest.entries.map((entry) => entry.hash);
        const before = new Set(await entriesOf(targets.targets.get('primary')!));
        const made = (await entriesOf(manifest)).filter((hash) => !before.has(hash));
        assert.ok(made.length > 0 && made.length < before.size, `${made.length} of ${before.size} segments were made`);
        assert.deepEqual(touched.sort(), [manifest, ...made].sort());

        // Once gc has taken what it wrote, it is applied again
        gone = true;
        const collected = kept();
        assert.deepEqual((await executeLaunch(watched, collected, repo, spec)).apply, after);
        assert.deepEqual(collected.answers.map(({ apply }) => apply.kind), ['left', 'applied']);
      });

      it('keeps an answer by the delta and by everything it was applied to', async () => {
        const base = targets.targets.get('primary')!;
        const other = await store(JobsType, sorted(StringType, []));
        const [entries, summary] = [await indexOf('entries'), await indexOf('summary')];
        const plain = (primary: string, index?: readonly [manifest: string, object: string]): MutationTargets => ({
          kind: 'plain',
          targets: new Map([['primary', primary], ...(index === undefined ? [] : [['by_press', index[0]] as const])]),
          indexes: new Map(index === undefined ? [] : [['by_press', index[1]]]),
        });
        const composite = (
          { source = base, allowed = ['own'], object = entries, held = base, merged = none }:
          { source?: string; allowed?: string[]; object?: string; held?: string; merged?: ReturnType<typeof some<string>> | typeof none },
        ): MutationTargets => ({
          kind: 'composite',
          state: { sources: new Map([['erp', base], ['own', source]]), indexes: new Map([['by_press', { index: object, sources: new Map([['erp', base], ['own', held]]), merged }]]) },
          allowed: new Set(allowed),
        });
        const over: MutationTargets[] = [
          plain(base), plain(other), plain(base, [base, entries]), plain(base, [other, entries]), plain(base, [base, summary]),
          composite({}), composite({ source: other }), composite({ allowed: [] }), composite({ allowed: ['erp', 'own'] }), composite({ object: summary }),
          composite({ held: other }), composite({ merged: some(base) }), composite({ merged: some(other) }),
        ];

        // The program's launch leaves its delta, and one of its own answers what no other does
        let launches = 0;
        const runner = (of: string): LaunchRunner => ({
          executeMutation: (_on, spec) => {
            launches++;
            const relays = spec.inputHashes[0] === of && spec.taskHash !== 'the program';
            return Promise.resolve({
              execution: { state: 'success', cached: !relays, outputHash: of, executionId: `${launches}` },
              apply: relays ? { kind: 'refused', refusal: 'conflict', message: `launch ${launches}` } : { kind: 'left', why: 'a test' },
            });
          },
        });
        const own = new LocalStorage(dirname(repo));
        const ask = async (of: string, on: MutationTargets): Promise<{ said: string; ran: number }> => {
          const began = launches;
          const { apply } = await executeLaunch(own, runner(of), repo, { taskHash: 'the program', inputHashes: [of], targets: on });
          assert.ok(apply.kind === 'refused');
          return { said: apply.message, ran: launches - began };
        };
        const asks = [delta, stale].flatMap((of) => over.map((on) => [of, on] as const));
        const first: { said: string; ran: number }[] = [];
        for (const [of, on] of asks) first.push(await ask(of, on));
        assert.ok(first.every(({ ran }) => ran === 2), 'each is another question');
        assert.equal(new Set(first.map(({ said }) => said)).size, asks.length);
        for (const [at, [of, on]] of asks.entries()) assert.deepEqual(await ask(of, on), { said: first[at]!.said, ran: 1 }, `question ${at}, asked again`);
      });

      it('answers that launch\'s refusal, and its failure as its own', async () => {
        const refused = await executeLaunch(storage, kept((result, at) => (at === 0 ? leaving(result) : result)), repo, { taskHash: program, inputHashes: [stale], targets });
        assert.equal(refused.execution.state, 'success');
        assert.deepEqual(refused.apply, await modelApplied(storage, repo, targets, stale));
        assert.equal(refused.apply.kind, 'refused');

        const elsewhere: MutationTargets = { ...targets, targets: new Map([['by_ghost', targets.targets.get('primary')!]]), indexes: new Map([['by_ghost', await indexOf('entries')]]) };
        const runner = kept((result, at) => (at === 0 ? { execution: { ...result.execution, state: 'success', outputHash: delta }, apply: { kind: 'left', why: 'a test' } } : result));
        const failed = await executeLaunch(storage, runner, repo, { taskHash: program, inputHashes: [delta], targets: elsewhere });
        assert.equal(failed.execution.state, 'failed');
        assert.deepEqual([failed.taskHash, failed.inputHashes], [runner.specs[1]!.taskHash, runner.specs[1]!.inputHashes], 'its log is found by its own task');
      });

      it('raises where that one leaves it too', async () => {
        await assert.rejects(executeLaunch(new LocalStorage(dirname(repo)), kept(leaving), repo, { taskHash: program, inputHashes: [delta], targets }),
          new RegExp(`^Error: no launch applied the delta ${delta}: its program's left it \\(a test\\), and so did its own \\(a test\\)$`));
      });
    });
  });

  it('fails on a collection that is no delta', async () => {
    const FlagsType = SetType(StringType);
    const flags = await store(FlagsType, new SortedSet(['a'], compareFor(StringType)));
    const odd = await store(DictType(StringType, IntegerType), sorted(StringType, [['a', 1n]]));
    const { apply } = await inLaunch({ kind: 'plain', targets: new Map([['primary', flags]]), indexes: new Map() }, odd);
    assert.ok(apply.kind === 'failed');
    assert.match(apply.message, /^patch: job 0: the delta holds \.Dict .*, and a delta is a Dict of variants of the same cases$/);
  });

  it('tells an execution that failed by its log, and one that ended in an error by the error first', async () => {
    const task = 'a'.repeat(64);
    const inputs = inputsHash([]);
    const told = async (of: Partial<TaskResult>, log: string, maxLogBytes = 1024, on: StorageBackend = storage): ReturnType<typeof failureOf> => {
      const executionId = uuidv7();
      if (log !== '') await storage.logs.append(repo, task, inputs, executionId, 'stderr', log);
      return failureOf(on, repo, task, inputs, { state: 'error', cached: false, executionId, ...of }, maxLogBytes);
    };
    const lost = 'the runner exited 2\nstderr:\nno such type\n\n  at row 3';
    for (const [what, of, log, stderr] of [
      ['a failure', { state: 'failed', error: 'Exit code: 1\nstderr:\nout of luck' }, 'out of luck\n', 'out of luck\n'],
      ['a failure with no log', { state: 'failed', error: 'Exit code: 1' }, '', 'Exit code: 1'],
      ['a failure nothing says a word of', { state: 'failed' }, '', ''],
      ['an error with no log', { error: 'the disk is full' }, '', 'the disk is full'],
      ['an error its log says nothing of', { error: 'the disk is full' }, 'a warning\n\ne3: it took 3 ms\n', 'the disk is full\na warning\n\ne3: it took 3 ms'],
      ['an error that quotes its log', { error: lost }, 'no such type\n\n  at row 3\n', lost],
      ['an error that quotes some of its log', { error: lost }, 'no such type\n\n  at row 3\ne3: it ran task b\n', `${lost}\ne3: it ran task b`],
      ['an error its log ends with', { error: 'cancelled: by e3', cancelled: true }, 'a warning\ne3: cancelled: by e3\n', 'a warning\ne3: cancelled: by e3\n'],
      ['an error with no words', {}, 'a warning\n', 'a warning\n'],
    ] as const) {
      assert.deepEqual(await told(of, log), { stderr, cut: false }, what);
    }

    // The log is read from its end, and an error is told whole
    assert.deepEqual(await told({ state: 'failed', error: 'Exit code: 1' }, `${'x'.repeat(100)}the tail`, 8), { stderr: 'the tail', cut: true });
    assert.deepEqual(await told({ error: 'the disk is full' }, `${'x'.repeat(100)}the tail`, 8), { stderr: 'the disk is full\nthe tail', cut: true });
    // A log that does not read hides no error
    const unread = Object.create(storage, { logs: { value: { read: () => Promise.reject(new Error('the disk answered with an error')) } } }) as LocalStorage;
    for (const state of ['failed', 'error'] as const) {
      assert.deepEqual(await told({ state, error: 'out of luck' }, 'a warning\n', 1024, unread), { stderr: 'out of luck', cut: false }, state);
    }
  });
});
