/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A load's delta applied by launches (`record-patch.ts`), on east-c, held to
 * what the same changes come to on whole values (`verify/delta-model.ts`).
 *
 * One property carries the module: **whatever a delta holds, and however many
 * launches it is spread over, the manifests are the model's**, or the refusal
 * is in its class and words. The runner here runs each launch as any other task,
 * and counts them.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import {
  DictType, IntegerType, NullType, SortedMap, StringType, StructType, VariantType, compareFor, diffFor, none, some, toEastTypeValue, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import { DELTA_CONFLICT, DELTA_EXTERNAL, RecordSummaryTotalsType, encodeDatasetBlob, mutationDeltaType, type DeltaTarget } from '@elaraai/e3-types';
import { DatasetSegments } from './dataset-open.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import type { TaskExecuteOptions, TaskResult, TaskRunner } from './execution/interfaces.js';
import {
  DeltaConflictError, ExternalSourceWriteError, IndexIntegrityError, type CompositeDeltaResult, type CompositeDeltaState,
} from './record-apply.js';
import { patchSource, type SourcePatched } from './record-patch.js';
import { LocalStorage } from './storage/local/index.js';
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
    assert.deepEqual(answer, { kind: 'patched', result: { sources: new Map(), indexes: new Map() } });
    assert.equal(launches.length, 0);
  });

  it('refuses a stale change, a total no summary holds and another source\'s row, and what the program refused', async () => {
    // The collection, and then its execution's own words
    const stale = await deltaOf([['primary', variant('erp', idOf(3)), variant('insert', jobOf(3))]]);
    await assert.rejects(patched(state, stale), (err) => err instanceof DeltaConflictError && /^primary:erp: [^]*Cannot insert key \.erp "j-000003" - /.test(err.message));
    const short = await deltaOf([['run_load', { ik: { press: pressOf(7) }, k: 'erp' }, variant('add', { count: -9n, ms: 0n })]]);
    await assert.rejects(patched(state, short), (err) => err instanceof IndexIntegrityError && /^run_load: [^]*the total under .* fewer than no rows/.test(err.message));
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

  it('reads no segment of the delta or of a collection in this process', async () => {
    const delta = await deltaOf(everywhere());
    const manifests = [delta, ...state.sources.values(), ...[...state.indexes.values()].flatMap(({ sources, merged }) => [...sources.values(), ...(merged.type === 'some' ? [merged.value] : [])])];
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
    const answer = await patchSource(watched, { execute: (_on, ...rest) => counted.execute(storage, ...rest) }, repo, { state, source: 'erp', delta });
    assert.equal(answer.kind, 'patched');
    assert.equal(launches.length, 4);
    assert.deepEqual(read, []);
  });
});
