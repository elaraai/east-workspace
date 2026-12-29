/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A load's delta applied by launches (`record-patch.ts`), on east-c, held to
 * what the same changes come to on whole values (`verify/delta-model.ts`); and
 * what became of one collection done to others, held to those values stored.
 *
 * One property carries the module: **whatever a delta holds, and however many
 * launches it is spread over, the manifests are the model's**, or a launch says
 * why the collection refused them. The runner here runs each launch as any other
 * task, and counts them.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  DictType, IntegerType, NullType, SortedMap, StringType, StructType, VariantType, compareFor, diffFor, none, some, toEastTypeValue, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import {
  DELTA_CONFLICT, DELTA_EXTERNAL, RecordSummaryTotalsType, encodeCollectionManifest, encodeDatasetBlob, mutationDeltaType, type DeltaTarget,
} from '@elaraai/e3-types';
import { DatasetSegments } from './dataset-open.js';
import { ObjectNotFoundError } from './errors.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import type { TaskExecuteOptions, TaskResult, TaskRunner } from './execution/interfaces.js';
import { DeltaConflictError, ExternalSourceWriteError, type CompositeDeltaResult, type CompositeDeltaState } from './record-apply.js';
import {
  patchMoved, patchSource, unshared, type CollectionMoved, type MovedPatched, type SourcePatched,
} from './record-patch.js';
import type { StorageBackend } from './storage/interfaces.js';
import { LocalStorage } from './storage/local/index.js';
import { objectPath } from './storage/local/localHelpers.js';
import { createTestRepo, removeTestRepo, withEnv } from './test-helpers.js';
import { datasetWrite } from './trees.js';
import { modelApplied } from './verify/delta-model.js';

const JobType = StructType({ press: StringType, hours: IntegerType });
type Job = ValueTypeOf<typeof JobType>;
type Totals = ValueTypeOf<typeof RecordSummaryTotalsType>;
const PressType = StructType({ press: StringType });
const KeyType = VariantType({ erp: StringType, own: StringType });
const JobsType = DictType(KeyType, JobType);
const ByPressKey = StructType({ ik: PressType, k: KeyType });
const ByPressType = DictType(ByPressKey, IntegerType);
const LoadKeyType = StructType({ ik: PressType, k: NullType });
const LoadType = DictType(LoadKeyType, RecordSummaryTotalsType);
/** What a load's program emits of a summary, which says whose change it is. */
const LoadChangeKey = StructType({ ik: PressType, k: StringType });
/** The delta's targets, an index either side of `primary` in its order. */
const TARGETS: DeltaTarget[] = [
  { name: 'by_press', keyType: ByPressKey, collectionType: ByPressType },
  { name: 'primary', keyType: KeyType, collectionType: JobsType },
  { name: 'run_load', keyType: LoadChangeKey, collectionType: LoadType, summary: true },
];

const N = 6_000;
const PRESSES = 2_000;
const pressOf = (i: number): string => `P-${String(i).padStart(5, '0')}`;
const idOf = (i: number): string => `j-${String(i).padStart(6, '0')}`;
const jobOf = (i: number): Job => ({ press: pressOf(i % PRESSES), hours: BigInt(i % 9) });
const jobDiff = diffFor(JobType) as (a: Job, b: Job) => unknown;

/** An entry of a delta: its target, its key and its op. */
type Entry = [target: string, key: unknown, op: unknown];

describe("a load's delta, applied by launches", () => {
  let repo: string;
  let storage: LocalStorage;
  let runner: LocalTaskRunner;
  let state: CompositeDeltaState;
  /** The launches made, and how each ended. */
  let launches: TaskResult[] = [];
  /** The runner, its launches kept. */
  let counted: Pick<TaskRunner, 'execute'>;

  const sorted = (type: EastType, entries: Iterable<[unknown, unknown]>): SortedMap<unknown, unknown> =>
    new SortedMap(entries, compareFor(toEastTypeValue(type)) as (a: unknown, b: unknown) => -1 | 0 | 1);
  const store = (type: DictType<EastType, EastType>, entries: Iterable<[unknown, unknown]>): Promise<string> =>
    datasetWrite(storage, repo, sorted(type.key, entries), type);

  /** The collections of a record whose sources hold these jobs. */
  async function stateOf(held: Record<string, ReadonlyArray<readonly [string, Job]>>): Promise<CompositeDeltaState> {
    const sources = new Map<string, string>();
    const byPress = new Map<string, string>();
    const load = new Map<string, string>();
    const merged = new Map<string, Totals>();
    for (const [source, jobs] of Object.entries(held)) {
      const rows = jobs.map(([id, job]) => [variant(source, id), job] as const);
      sources.set(source, await store(JobsType, rows.map(([k, job]) => [k, job])));
      byPress.set(source, await store(ByPressType, rows.map(([k, { press, hours }]) => [{ ik: { press }, k }, hours])));
      const totals = new Map<string, Totals>();
      for (const [, { press }] of rows) {
        for (const into of [totals, merged]) into.set(press, { count: (into.get(press)?.count ?? 0n) + 1n, ms: 0n });
      }
      load.set(source, await store(LoadType, [...totals].map(([press, t]) => [{ ik: { press }, k: null }, t])));
    }
    return {
      sources,
      indexes: new Map([
        ['by_press', { index: 'a'.repeat(64), sources: byPress, merged: none }],
        ['run_load', { index: 'b'.repeat(64), sources: load, merged: some(await store(LoadType, [...merged].map(([press, t]) => [{ ik: { press }, k: null }, t]))) }],
      ]),
    };
  }

  async function deltaOf(entries: Iterable<Entry>): Promise<string> {
    const type = mutationDeltaType(TARGETS, { externalRefusal: true });
    const held = sorted(type.key, [...entries].map(([target, key, op]): [unknown, unknown] => [variant(target, key), variant(target, op)]));
    return storage.objects.write(repo, await encodeDatasetBlob(type, held, (objects) => storage.objects.writeMany(repo, objects)));
  }

  /** The delta of jobs of `erp` that go from what they were to what they are,
   *  as a load's program emits it. */
  function changing(jobs: Iterable<readonly [id: string, was: Job | null, is: Job | null]>): Entry[] {
    const entries: Entry[] = [];
    const net = new Map<string, bigint>();
    for (const [id, was, is] of jobs) {
      const k = variant('erp', id);
      entries.push(['primary', k, was === null ? variant('insert', is) : is === null ? variant('delete', was) : variant('update', jobDiff(was, is))]);
      const moved = was?.press !== is?.press;
      if (was !== null && moved) entries.push(['by_press', { ik: { press: was.press }, k }, variant('delete', was.hours)]);
      if (is !== null && moved) entries.push(['by_press', { ik: { press: is.press }, k }, variant('insert', is.hours)]);
      if (was !== null) net.set(was.press, (net.get(was.press) ?? 0n) - 1n);
      if (is !== null) net.set(is.press, (net.get(is.press) ?? 0n) + 1n);
    }
    for (const [press, count] of net) if (count !== 0n) entries.push(['run_load', { ik: { press }, k: 'erp' }, variant('add', { count, ms: 0n })]);
    return entries;
  }

  /** A result over every collection, changed or not. */
  const whole = (of: CompositeDeltaState, result: CompositeDeltaResult): unknown => ({
    sources: [...of.sources].map(([source, held]) => [source, result.sources.get(source) ?? held]),
    indexes: [...of.indexes].map(([name, index]) => [
      name,
      [...index.sources].map(([source, held]) => [source, result.indexes.get(name)?.sources.get(source) ?? held]),
      result.indexes.get(name)?.merged ?? (index.merged.type === 'some' ? index.merged.value : null),
    ]),
  });

  const patched = (of: CompositeDeltaState, delta: string, options?: TaskExecuteOptions): Promise<SourcePatched> => {
    launches = [];
    return patchSource(storage, counted, repo, { state: of, source: 'erp', delta }, options);
  };

  /** What the launches that failed said. */
  const said = (): string => launches.filter(({ state }) => state === 'failed').map(({ error }) => error).join('\n');

  /** Applies a delta both ways, and answers the launches it took. */
  async function agreed(of: CompositeDeltaState, delta: string, options?: TaskExecuteOptions): Promise<TaskResult[]> {
    const answer = await patched(of, delta, options);
    assert.ok(answer.kind === 'patched');
    const model = await modelApplied(storage, repo, { kind: 'composite', state: of, allowed: new Set(['erp']) }, delta);
    assert.ok(model.kind === 'applied' && model.written.kind === 'composite');
    assert.deepEqual(whole(of, answer.result), whole(of, model.written.result));
    return launches;
  }

  before(async () => {
    repo = createTestRepo();
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);
    counted = {
      execute: async (...args) => {
        const result = await runner.execute(...args);
        launches.push(result);
        return result;
      },
    };
    const jobs = Array.from({ length: N }, (_, i) => [idOf(i), jobOf(i)] as const);
    state = await stateOf({ erp: jobs, own: jobs.slice(0, 3_000) });
  });
  after(() => removeTestRepo(repo));

  /** Every eleventh job moved, a run of them gone, and some new. */
  const everywhere = (): Entry[] => changing([
    ...Array.from({ length: Math.floor(N / 11) }, (_, i) => i * 11).filter((i) => i < 5_000 || i >= 5_400)
      .map((i) => [idOf(i), jobOf(i), { press: pressOf((i * 7) % (PRESSES + 50)), hours: 77n }] as const),
    ...Array.from({ length: 400 }, (_, i) => [idOf(5_000 + i), jobOf(5_000 + i), null] as const),
    ...Array.from({ length: 700 }, (_, i) => [idOf(N + i), null, jobOf(i)] as const),
  ]);

  it('stores the manifests of the values after, a launch a collection, each patched where its program ran', async () => {
    const ran = await agreed(state, await deltaOf(changing([
      [idOf(7), jobOf(7), null], [idOf(4_500), jobOf(4_500), { press: pressOf(3), hours: 5n }], [idOf(N + 1), null, jobOf(1)],
    ])));
    // The rows, the entries, and the summary's own totals and its merged
    assert.deepEqual(ran.map(({ state, cached }) => [state, cached]), Array.from({ length: 4 }, () => ['success', false]));
  });

  it('is served what its launches left when it is made again, and runs them again where it is told to', async () => {
    const delta = await deltaOf(changing([[idOf(9), jobOf(9), null], [idOf(N + 2), null, jobOf(2)]]));
    const cachedOf = (ran: readonly TaskResult[]): boolean[] => ran.map(({ cached }) => cached);
    assert.deepEqual(cachedOf(await agreed(state, delta)), [false, false, false, false]);
    assert.deepEqual(cachedOf(await agreed(state, delta)), [true, true, true, true]);
    assert.deepEqual(cachedOf(await agreed(state, delta, { force: true })), [false, false, false, false]);
    // Over collections that hold anything else, they are other launches
    const moved = await stateOf({ erp: Array.from({ length: N - 1 }, (_, i) => [idOf(i), jobOf(i)] as const), own: [[idOf(0), jobOf(0)]] });
    assert.deepEqual(cachedOf(await agreed(moved, delta)), [false, false, false, false]);
  });

  it('answers two callers at once alike', async () => {
    const delta = await deltaOf(changing([[idOf(13), jobOf(13), null], [idOf(N + 3), null, jobOf(3)]]));
    const [one, other] = await Promise.all([patched(state, delta), patched(state, delta)]);
    assert.ok(one.kind === 'patched' && other.kind === 'patched');
    assert.deepEqual(one.result, other.result);
  });

  it('stores the same however many launches a collection is spread over', async () => {
    const delta = await deltaOf(everywhere());
    const few = await agreed(state, delta);
    assert.equal(few.length, 4);
    // Launches of several segments each, and of one each
    const counts = [];
    for (const bytes of ['32768', '64']) {
      const many = await withEnv({ E3_TEST_PIECE_BYTES: bytes }, () => agreed(state, delta));
      assert.ok(many.every((launch) => launch.state === 'success'));
      counts.push(many.length);
    }
    assert.ok(few.length < counts[0]! && counts[0]! < counts[1]!, `launches: ${[few.length, ...counts].join(', ')}`);
    // Asked to run whole, it spreads nothing
    const wholly = await withEnv({ E3_TEST_PIECE_BYTES: '64' }, async () => {
      launches = [];
      await patchSource(storage, counted, repo, { state, source: 'erp', delta }, { whole: true });
      return launches.length;
    });
    assert.equal(wholly, 4);
  });

  it('stores the same of a source that holds nothing, and of one that is left with nothing', async () => {
    const empty = await stateOf({ erp: [], own: [] });
    const inserts = Array.from({ length: 5_000 }, (_, i) => [idOf(i), null, jobOf(i)] as const);
    await agreed(empty, await deltaOf(changing(inserts)));
    const few = await stateOf({ erp: inserts.slice(0, 900).map(([id, , job]) => [id, job] as const), own: [] });
    await withEnv({ E3_TEST_PIECE_BYTES: '64' }, async () => {
      await agreed(empty, await deltaOf(changing(inserts)));
      await agreed(few, await deltaOf(changing(inserts.slice(0, 900).map(([id, , job]) => [id, job, null] as const))));
    });
    // With no other source, a summary's own totals are its merged, and are changed once
    const alone = await stateOf({ erp: inserts.slice(0, 900).map(([id, , job]) => [id, job] as const) });
    assert.equal((await agreed(alone, await deltaOf(changing([[idOf(1), jobOf(1), null]])))).length, 3);
  });

  it('changes nothing, and launches nothing, for a delta that holds nothing', async () => {
    const answer = await patched(state, await deltaOf([]));
    assert.deepEqual(answer, { kind: 'patched', result: { sources: new Map(), indexes: new Map() }, cached: true });
    assert.equal(launches.length, 0);
  });

  it('refuses a stale change, a total no summary holds and another source\'s row, and what the program refused', async () => {
    // The launch says why, in its execution's own words
    const stale = await deltaOf([['primary', variant('erp', idOf(3)), variant('insert', jobOf(3))]]);
    assert.deepEqual(await patched(state, stale), { kind: 'refused' });
    assert.match(said(), /Cannot insert key \.erp "j-000003" - /);
    const short = await deltaOf([['run_load', { ik: { press: pressOf(7) }, k: 'erp' }, variant('add', { count: -9n, ms: 0n })]]);
    assert.deepEqual(await patched(state, short), { kind: 'refused' });
    assert.match(said(), /the total under .* fewer than no rows/);
    await assert.rejects(patched(state, await deltaOf([[DELTA_CONFLICT, 'stale', null]])), (err) => err instanceof DeltaConflictError && err.message === 'stale');
    await assert.rejects(patched(state, await deltaOf([[DELTA_CONFLICT, 'stale', null], [DELTA_EXTERNAL, 'no', null]])), (err) => err instanceof ExternalSourceWriteError && err.message === 'no');

    // A launch that failed for a reason of its own says nothing of the collection
    const others = await patched(state, await deltaOf([['primary', variant('own', idOf(3)), variant('delete', jobOf(3))]]));
    assert.ok(others.kind === 'ended');
    assert.equal(others.target, 'primary:erp');
    assert.match(others.execution.error ?? '', /cannot mutate external source 'own'/);
  });

  it('answers a launch that was stopped with its execution', async () => {
    const stop = new AbortController();
    stop.abort();
    // One no launch has applied: what the cache holds is answered, stopped or not
    const answer = await patched(state, await deltaOf(changing([[idOf(17), jobOf(17), null]])), { signal: stop.signal });
    assert.ok(answer.kind === 'ended' && answer.execution.cancelled === true);
  });

  it('answers what the model does, whatever mix of changes a fixed stream makes, in one launch a collection or many', async () => {
    // xorshift32: a fixed stream, so a failure reproduces exactly
    let seed = 0x51ed27;
    const next = (below: number): number => {
      seed ^= seed << 13; seed >>>= 0;
      seed ^= seed >>> 17;
      seed ^= seed << 5; seed >>>= 0;
      return seed % below;
    };
    for (let round = 0; round < 8; round++) {
      const jobs = new Map<string, readonly [string, Job | null, Job | null]>();
      const near = next(2) === 0 ? next(N) : null;
      for (let n = next(600) + 1; n > 0; n--) {
        // Spread over the source, or gathered in one place of it, or past its end
        const i = near === null ? next(N + 1_500) : near + next(400);
        const was = i < N ? jobOf(i) : null;
        const is = was !== null && next(3) === 0 ? null : { press: pressOf(next(PRESSES + 100)), hours: 60n };
        jobs.set(idOf(i), [idOf(i), was, is]);
      }
      const delta = await deltaOf(changing(jobs.values()));
      if (round % 2 === 0) await agreed(state, delta);
      else await withEnv({ E3_TEST_PIECE_BYTES: String(64 << (round * 2)) }, () => agreed(state, delta));
    }
  });

  /** Runs `patch` over a store that says which segments of these collections it
   *  was asked for by this process, and not by a launch. */
  async function segmentsRead(manifests: readonly string[], patch: (on: StorageBackend, runner: Pick<TaskRunner, 'execute'>) => Promise<unknown>): Promise<string[]> {
    const segments = new Set((await Promise.all(manifests.map(async (hash) => (await DatasetSegments.open(storage, repo, hash)).manifest.entries.map((entry) => entry.hash)))).flat());
    const read: string[] = [];
    const objects = new Proxy(storage.objects, {
      get(target, name) {
        const member = Reflect.get(target, name) as unknown;
        if (typeof member !== 'function') return member;
        return (...args: unknown[]): unknown => {
          if ((name === 'read' || name === 'readRange') && segments.has(args[1] as string)) read.push(args[1] as string);
          return Reflect.apply(member, target, args);
        };
      },
    });
    const watched = new Proxy(storage, { get: (target, name) => (name === 'objects' ? objects : Reflect.get(target, name) as unknown) });
    launches = [];
    // The launches read theirs through the store the runner is given
    await patch(watched, { execute: (_on, ...rest) => counted.execute(storage, ...rest) });
    return read;
  }

  it('reads no segment of the delta or of a collection in this process', async () => {
    const delta = await deltaOf(everywhere());
    const manifests = [delta, ...state.sources.values(), ...[...state.indexes.values()].flatMap(({ sources, merged }) => [...sources.values(), ...(merged.type === 'some' ? [merged.value] : [])])];
    const read = await segmentsRead(manifests, async (on, runner) => {
      assert.equal((await patchSource(on, runner, repo, { state, source: 'erp', delta })).kind, 'patched');
    });
    assert.equal(launches.length, 4);
    assert.deepEqual(read, []);
  });

  describe('what became of one collection, done to others', () => {
    type EntryOf = [ValueTypeOf<typeof ByPressKey>, bigint];
    const entry = (source: 'erp' | 'own', i: number, hours = BigInt(i % 9)): EntryOf => [{ ik: { press: pressOf(i % PRESSES) }, k: variant(source, idOf(i)) }, hours];
    const total = (i: number, count: bigint): [ValueTypeOf<typeof LoadKeyType>, Totals] => [{ ik: { press: pressOf(i) }, k: null }, { count, ms: 0n }];
    const range = (from: number, to: number): number[] => Array.from({ length: to - from }, (_, i) => from + i);
    const moved = (of: CollectionMoved, options?: TaskExecuteOptions): Promise<MovedPatched> => {
      launches = [];
      return patchMoved(storage, counted, repo, of, options);
    };
    /** Asserts the collections come to these, in one launch each and in pieces of
     *  a segment, and answers how many launches those were. */
    async function become(of: CollectionMoved, wanted: readonly string[]): Promise<number> {
      for (const bytes of [undefined, '32768', '64']) {
        const answer = await withEnv({ E3_TEST_PIECE_BYTES: bytes }, () => moved(of));
        assert.ok(answer.kind === 'patched', said());
        assert.deepEqual(answer.manifests, wanted, `pieces of ${bytes ?? 'the usual size'}`);
        if (bytes === undefined) assert.equal(launches.length, new Set(of.held).size, 'a launch a collection');
      }
      return launches.length;
    }

    it("an index's entries that came, went and changed, at the ends, at one place and all over", async () => {
      const was = range(0, N).map((i) => entry('erp', i));
      const before = await store(ByPressType, was);
      const near = new Set(range(700, 760));
      const spread: number[] = [];
      for (const is of [
        // One entry
        was.map((of, i) => (i === 4_000 ? entry('erp', i, 77n) : of)),
        // The first and the last, gone, and new ones past both
        [[{ ik: { press: 'A' }, k: variant('erp', 'first') }, 1n] as EntryOf, ...was.slice(1, -1), [{ ik: { press: 'Z' }, k: variant('erp', 'last') }, 1n] as EntryOf],
        was.filter((_, i) => !near.has(i)),
        was.flatMap((of, i) => (i % 13 === 0 ? [] : i % 11 === 0 ? [entry('erp', i, 60n)] : i % 17 === 0 ? [of, entry('erp', N + i)] : [of])),
        [],
      ]) {
        const after = await store(ByPressType, is);
        // Another collection holds them among more, and one that is them alone
        const more = range(0, 3_000).map((i) => entry('own', i));
        spread.push(await become({ summary: false, before, after, held: [before, await store(ByPressType, [...was, ...more])] },
          [after, await store(ByPressType, [...is, ...more])]));
      }
      assert.ok(spread[3]! > 10 && spread[4]! > 10, `launches: ${spread.join(', ')}`);
      // One entry lies in one segment, which one launch changes however small it is to be
      const one = await store(ByPressType, was.map((of, i) => (i === 4_000 ? entry('erp', i, 77n) : of)));
      assert.equal(await become({ summary: false, before, after: one, held: [before] }, [one]), 1);
      // From nothing
      const empty = await store(ByPressType, []);
      await become({ summary: false, before: empty, after: before, held: [empty] }, [before]);
    });

    it("a summary's totals, among those of every source", async () => {
      const before = await store(LoadType, range(0, PRESSES).map((i) => total(i, 3n)));
      const after = await store(LoadType, range(5, PRESSES + 40).map((i) => total(i, i % 7 === 0 ? 9n : 3n)));
      const every = await store(LoadType, range(0, PRESSES).map((i) => total(i, 5n)));
      const wanted = await store(LoadType, range(0, PRESSES + 40).map((i) => total(i, (i < PRESSES ? 2n : 0n) + (i < 5 ? 0n : i % 7 === 0 ? 9n : 3n))));
      await become({ summary: true, before, after, held: [before, every] }, [after, wanted]);
      // Collections that are one are changed once
      const twice = await moved({ summary: true, before, after, held: [before, before] });
      assert.ok(twice.kind === 'patched');
      assert.deepEqual([twice.manifests, launches.length], [[after, after], 1]);
    });

    it('nothing, by no launch, where nothing did', async () => {
      const held = await store(ByPressType, [entry('erp', 1)]);
      const other = await store(ByPressType, [entry('own', 1)]);
      assert.deepEqual(await moved({ summary: false, before: held, after: held, held: [other] }), { kind: 'patched', manifests: [other], cached: true });
      assert.equal(launches.length, 0);
    });

    it('is refused by one that does not hold what moved, which its launch says, and by one an older release cut, by no launch', async () => {
      const [before, after] = [await store(ByPressType, [entry('erp', 1), entry('erp', 2)]), await store(ByPressType, [entry('erp', 1, 8n)])];
      assert.deepEqual(await moved({ summary: false, before, after, held: [await store(ByPressType, [entry('erp', 1)])] }), { kind: 'refused' });
      assert.match(said(), /Cannot delete key /);
      assert.deepEqual(await moved({
        summary: true, before: await store(LoadType, [total(1, 4n)]), after: await store(LoadType, []), held: [await store(LoadType, [total(1, 3n)])],
      }), { kind: 'refused' });
      assert.match(said(), /fewer than no rows/);

      const { manifest } = await DatasetSegments.open(storage, repo, before);
      const older = await storage.objects.write(repo, encodeCollectionManifest({ ...manifest, rule: 'an older rule' }));
      for (const now of [after, before]) {
        assert.deepEqual(await moved({ summary: false, before, after: now, held: [older] }), { kind: 'refused' }, now === before ? 'though nothing moved' : '');
        assert.equal(launches.length, 0);
      }
    });

    it('fails, and is not refused, where the store has lost a part of one, or of what moved', async () => {
      const lost = async (hash: string): Promise<string> => {
        for (const { hash: segment } of (await DatasetSegments.open(storage, repo, hash)).manifest.entries) rmSync(objectPath(repo, segment));
        return hash;
      };
      const [before, after, other] = await Promise.all([[entry('erp', 51)], [entry('erp', 52)], [entry('erp', 51), entry('own', 53)]].map((held) => store(ByPressType, held)));
      const stored = { before: before!, after: after! };
      // The patch asks for its segments as it runs, and what moved is staged before it does
      const answer = await moved({ summary: false, ...stored, held: [await lost(other!)] });
      assert.ok(answer.kind === 'ended' && answer.execution.state !== 'success' && answer.execution.cancelled !== true, answer.kind);
      await assert.rejects(moved({ summary: false, ...stored, after: await lost(after!), held: [before!] }), ObjectNotFoundError);
      // Its manifest gone, there is nothing to launch
      const gone = 'f'.repeat(64);
      for (const of of [{ ...stored, held: [gone] }, { ...stored, before: gone, held: [before!] }]) {
        await assert.rejects(moved({ summary: false, ...of }), ObjectNotFoundError);
        assert.equal(launches.length, 0);
      }
    });

    it('answers a launch that was stopped with its execution', async () => {
      const [before, after] = [await store(ByPressType, [entry('erp', 41)]), await store(ByPressType, [entry('erp', 42)])];
      const answer = await moved({ summary: false, before, after, held: [before] }, { signal: AbortSignal.abort() });
      assert.ok(answer.kind === 'ended' && answer.execution.cancelled === true);
    });

    it('reads no segment in this process, though the segments that differ lie apart', async () => {
      const was = range(0, N).map((i) => entry('erp', i));
      const before = await store(ByPressType, was);
      const after = await store(ByPressType, was.map((of, i) => (i % 1_500 === 3 ? entry('erp', i, 77n) : of)));
      const read = await segmentsRead([before, after], async (on, runner) => {
        const answer = await patchMoved(on, runner, repo, { summary: false, before, after, held: [before] });
        assert.ok(answer.kind === 'patched');
        assert.deepEqual(answer.manifests, [after]);
      });
      assert.deepEqual(read, []);
    });

    it('is read from the segments that differ alone, each between its own keys and those of the segment after it', async () => {
      const was = range(0, N).map((i) => entry('erp', i));
      const [before, after] = await Promise.all([
        store(ByPressType, was), store(ByPressType, was.map((of, i) => (i === 1_500 || i === 4_500 ? entry('erp', i, 77n) : of))),
      ].map(async (hash) => DatasetSegments.open(storage, repo, await hash)));
      const { stored, runs } = await unshared(storage, repo, before!, after!);
      assert.deepEqual([stored.segmentCount, runs.length], [2, 2]);
      for (const { segment, count, low, high } of runs) {
        const { hash } = stored.manifest.entries[segment]!;
        const i = before!.manifest.entries.findIndex((of) => of.hash === hash);
        assert.deepEqual([count, low, high], [before!.counts[i], { key: before!.fenceSync(i) }, { key: before!.fenceSync(i + 1) }]);
      }
      // Where they share nothing, they are the collection itself
      const none = await DatasetSegments.open(storage, repo, await store(ByPressType, []));
      assert.equal((await unshared(storage, repo, before!, none)).stored, before);
    });
  });
});
