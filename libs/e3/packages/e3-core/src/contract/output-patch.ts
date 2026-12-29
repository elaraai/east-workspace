/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a runner does with a task whose output is its first input changed
 * (`TaskOutputKindType`'s `patch`, #2141), over any runner: the output is the
 * collection as the program's operations leave it, stored, and found by the task
 * and its inputs as any output is; and operations the collection refuses fail the
 * execution with the exit code that says so, which nothing else ends one with.
 *
 * And what one does with the store it is given, for a runner whose work goes
 * through that store: of the collection no more is read, or looked for, than the
 * operations land in; and it is recorded running, then once how it ended, its
 * output stored by then.
 *
 * The program here emits the operations it is given, so a case is a collection
 * and its operations. What the task leaves is held to what the same operations
 * come to on whole values (`verify/delta-model.ts`), once it is found in the
 * store: the model stores what it comes to there too.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DictType, East, FunctionType, IntegerType, NullType, SetType, SortedMap, SortedSet, StringType, StructType,
  compareFor, dictPatchOpsType, diffFor, encodeBeast2For, encodeEastIR, none, setPatchOpsType, some, toEastTypeValue, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import { RecordSummaryTotalsType, TASK_OBJECT_KIND, TaskObjectType, type TaskObject } from '@elaraai/e3-types';
import { DatasetSegments } from '../dataset-open.js';
import { ObjectNotFoundError } from '../errors.js';
import type { TaskResult } from '../execution/interfaces.js';
import { executionReadLog, inputsHash } from '../executions.js';
import { touchReachable } from '../gc-graph.js';
import { summaryFold } from '../record-fold.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { datasetWrite } from '../trees.js';
import { modelPatched } from '../verify/delta-model.js';
import type { RunnerContext, RunnerSetup } from './default-runner.js';
import { watchExecutions, watchObjects } from './watched-objects.js';

const JobType = StructType({ press: StringType, hours: IntegerType });
type Job = ValueTypeOf<typeof JobType>;
/** The collection most cases change: jobs by their ids. */
export const JobsType = DictType(StringType, JobType);
/** The operations on it. */
export const JobOpsType = DictType(StringType, dictPatchOpsType(JobType));
/** A summary's totals, which are changed by amounts and a fold. */
export const TotalsType = DictType(StringType, RecordSummaryTotalsType);
const FlagsType = SetType(StringType);
const FlagOpsType = DictType(StringType, setPatchOpsType(StringType));

/** How many jobs there are: many segments of them. */
export const JOBS = 20_000;
/** The id of a job, in the order of its number. */
export const idOf = (i: number): string => `j-${String(i).padStart(6, '0')}`;
/** The job stored under an id. */
export const jobOf = (i: number): Job => ({ press: `P-${i % 40}`, hours: BigInt(i % 9) });
const jobDiff = diffFor(JobType) as (a: Job, b: Job) => unknown;
/** Entries as a Dict by text holds them. */
export const byText = (entries: Iterable<[string, unknown]>): SortedMap<string, unknown> => new SortedMap(entries, compareFor(StringType));

/** The fold a summary's totals are added to with. */
export const totalsFold = (): Uint8Array => summaryFold(toEastTypeValue(StringType));

/** Three changes, far apart: a job gone, one's hours changed, and one come. */
export const edits = (at = 0): [string, unknown][] => [
  [idOf(7 + at), variant('delete', jobOf(7 + at))],
  [idOf(9_000 + at), variant('update', jobDiff(jobOf(9_000 + at), { ...jobOf(9_000 + at), hours: 99n }))],
  [idOf(JOBS + 4 + at), variant('insert', jobOf(4))],
];

/** `(held, operations, emit) → Null`, emitting each operation: it reads nothing
 *  of the collection. */
export function relayOf(held: EastType, operations: DictType<StringType, EastType>): Uint8Array {
  return encodeEastIR(East.function([held, operations, FunctionType([operations.key, operations.value], NullType)], NullType, ($, _held, changes, emit) => {
    $.for(changes, ($, change, key) => {
      $(emit(key, change));
    });
  }).toIR());
}

/** `(held, operations, emit) → Null`, which fails for a reason of its own. */
export const raises = (): Uint8Array => encodeEastIR(East.function([JobsType, JobOpsType, FunctionType([StringType, JobOpsType.value], NullType)], NullType, ($, _held, _changes, _emit) => {
  $.error('the job is locked');
}).toIR());

/** What e3's own tasks over what is stored run on. */
const EAST_C = variant('east_c', { platforms: [], decode: variant('lazy', null) });

/**
 * Stores a task of two inputs, a collection and its operations, whose output is
 * the collection changed.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param program - The program, which emits the operations
 * @param fold - What the operations are folded with, or `null` where they are a
 *   patch's
 * @param on - The runner the task names
 * @returns The task, and its hash
 */
export async function patchedTask(
  storage: StorageBackend, repo: string, program: Uint8Array, fold: Uint8Array | null = null, on: TaskObject['runner'] = EAST_C,
): Promise<{ readonly hash: string; readonly task: TaskObject }> {
  const input = { path: [], index: none, source: none, partition: none };
  const task: TaskObject = {
    kind: TASK_OBJECT_KIND, body: variant('east', { program: await storage.objects.write(repo, program), before: [] }), runner: on,
    inputs: [input, input],
    output: { path: [], kind: variant('patch', { fold: fold === null ? none : some(await storage.objects.write(repo, fold)) }) },
    role: variant('data', null), environment: none,
  };
  return { hash: await storage.objects.write(repo, encodeBeast2For(TaskObjectType)(task)), task };
}

/** Stores the jobs. */
export const storeJobs = (storage: StorageBackend, repo: string): Promise<string> =>
  datasetWrite(storage, repo, byText(Array.from({ length: JOBS }, (_, i) => [idOf(i), jobOf(i)])), JobsType);

/** What each task runs as, as whatever runs one names it: by its name a rule says
 *  where it runs, and work without one goes to no rack. */
const NAMED = { taskName: 'jobs' };

/** Stores operations on the jobs. */
const jobOps = ({ storage, repo }: RunnerContext, entries: [string, unknown][]): Promise<string> => datasetWrite(storage, repo, byText(entries), JobOpsType);

/**
 * Registers the contract suite of a task whose output is its first input changed
 * over a runner.
 *
 * @remarks
 * What it holds a runner to is what the runner answers, and what the store says
 * once it has: so a runner whose work is another machine's, a rack's or a
 * hosted backend's, is held to it as one here is.
 *
 * @param setup - Makes a runner and a fresh repository for each test
 * @param on - The runner the tasks name: e3's own, for what it runs over what is
 *   stored, unless given
 *
 * @example
 * ```ts
 * describe('the local runner', () => {
 *   outputPatchTests(async (t) => {
 *     const repo = createTestRepo();
 *     t.after(() => removeTestRepo(repo));
 *     return { runner: new LocalTaskRunner(repo), storage: new LocalStorage(), repo };
 *   });
 * });
 * ```
 */
export function outputPatchTests(setup: RunnerSetup, on: TaskObject['runner'] = EAST_C): void {
  describe('a task whose output is its first input changed', () => {
    /** Runs a collection's operations, over again however often they ran before. What
     *  a success names is in the store. */
    const changed = async (
      { runner, storage, repo }: RunnerContext, program: Uint8Array, fold: Uint8Array | null, held: string, operations: string,
    ): Promise<TaskResult & { readonly hash: string }> => {
      const { hash } = await patchedTask(storage, repo, program, fold, on);
      const result = await runner.execute(storage, hash, [held, operations], { ...NAMED, force: true });
      if (result.state === 'success') assert.equal(await touchReachable(storage, repo, [result.outputHash!]), true, 'its output is stored');
      return { hash, ...result };
    };
    const amounts = ({ storage, repo }: RunnerContext, entries: [string, ValueTypeOf<typeof RecordSummaryTotalsType>][]): Promise<string> =>
      datasetWrite(storage, repo, byText(entries), TotalsType);

    it('leaves the collection its operations make of it, the manifest the store gives that value, found by the task and its inputs', async (t) => {
      const context = await setup(t);
      const { storage, repo } = context;
      const jobs = await storeJobs(storage, repo);
      const operations = await jobOps(context, edits());
      const result = await changed(context, relayOf(JobsType, JobOpsType), null, jobs, operations);
      assert.equal(result.state, 'success', result.error);
      assert.notEqual(result.outputHash, jobs);
      assert.deepEqual({ manifest: result.outputHash }, await modelPatched(storage, repo, jobs, operations, false));
      const record = await storage.refs.executionGet(repo, result.hash, inputsHash([jobs, operations]), result.executionId);
      assert.ok(record?.type === 'success');
      assert.equal(record.value.outputHash, result.outputHash);

      const flags = await datasetWrite(storage, repo, new SortedSet(Array.from({ length: 9_000 }, (_, i) => idOf(2 * i)), compareFor(StringType)), FlagsType);
      const flips = await datasetWrite(storage, repo, byText([[idOf(100), variant('delete', null)], [idOf(101), variant('insert', null)], [idOf(17_999), variant('insert', null)]]), FlagOpsType);
      const set = await changed(context, relayOf(FlagsType, FlagOpsType), null, flags, flips);
      assert.equal(set.state, 'success', set.error);
      assert.deepEqual({ manifest: set.outputHash }, await modelPatched(storage, repo, flags, flips, false));
    });

    it('adds to a summary\'s totals by its fold, and refuses, with an exit code of 4, what would leave one below nothing', async (t) => {
      const context = await setup(t);
      const { storage, repo } = context;
      const totals = await amounts(context, Array.from({ length: 6_000 }, (_, i) => [idOf(i), { count: 3n, ms: BigInt(i) }]));
      const added = await amounts(context, [[idOf(7), { count: -3n, ms: -7n }], [idOf(3_000), { count: 2n, ms: 60n }], ['q', { count: 1n, ms: 5n }]]);
      const result = await changed(context, relayOf(TotalsType, TotalsType), totalsFold(), totals, added);
      assert.equal(result.state, 'success', result.error);
      assert.deepEqual({ manifest: result.outputHash }, await modelPatched(storage, repo, totals, added, true));
      assert.equal((await DatasetSegments.open(storage, repo, result.outputHash!)).elementCount, 6_000, 'one gone, and one come');

      const refused = await changed(context, relayOf(TotalsType, TotalsType), totalsFold(), totals, await amounts(context, [[idOf(7), { count: -4n, ms: 0n }]]));
      assert.deepEqual([refused.state, refused.exitCode], ['failed', 4]);
      assert.match(refused.error ?? '', /would be -1 rows covering 7 ms — fewer than no rows/);
    });

    it('leaves the collection it was given where nothing changes', async (t) => {
      const context = await setup(t);
      const jobs = await storeJobs(context.storage, context.repo);
      for (const [what, entries] of [
        ['nothing emitted', []],
        ['an update that says what the row holds already', [[idOf(5), variant('update', jobDiff(jobOf(5), jobOf(5)))]]],
      ] as [string, [string, unknown][]][]) {
        const result = await changed(context, relayOf(JobsType, JobOpsType), null, jobs, await jobOps(context, entries));
        assert.equal(result.state, 'success', result.error);
        assert.equal(result.outputHash, jobs, what);
      }
    });

    it('fails with an exit code of 4 where the collection refuses its operations, its record keeping it and its log saying why', async (t) => {
      const context = await setup(t);
      const { storage, repo } = context;
      const jobs = await storeJobs(storage, repo);
      const operations = await jobOps(context, [[idOf(3), variant('insert', jobOf(3))]]);
      const result = await changed(context, relayOf(JobsType, JobOpsType), null, jobs, operations);
      assert.deepEqual([result.state, result.exitCode], ['failed', 4]);
      const why = /Cannot insert key "j-000003" - key already exists with value /;
      assert.match(result.error ?? '', why);
      const record = await storage.refs.executionGet(repo, result.hash, inputsHash([jobs, operations]), result.executionId);
      assert.ok(record?.type === 'failed');
      assert.equal(record.value.exitCode, 4n);
      assert.match((await executionReadLog(storage, repo, result.hash, inputsHash([jobs, operations]), result.executionId, 'stderr')).data, why);
    });

    it('is run beside another of the same task over other operations, each by its own', async (t) => {
      const context = await setup(t);
      const { runner, storage, repo } = context;
      const jobs = await storeJobs(storage, repo);
      const { hash } = await patchedTask(storage, repo, relayOf(JobsType, JobOpsType), null, on);
      const asked = await Promise.all([edits(), edits(100)].map((entries) => jobOps(context, entries)));
      const ran = await Promise.all(asked.map((operations) => runner.execute(storage, hash, [jobs, operations], NAMED)));
      for (const [i, { outputHash, error }] of ran.entries()) {
        assert.deepEqual({ manifest: outputHash }, await modelPatched(storage, repo, jobs, asked[i]!, false), error);
      }
    });

    it('fails as any task does where its program raises, or emits another collection\'s operations, and is no failure of its own where it is stopped', async (t) => {
      const context = await setup(t);
      const { runner, storage, repo } = context;
      const jobs = await storeJobs(storage, repo);
      const operations = await jobOps(context, edits());
      const raised = await changed(context, raises(), null, jobs, operations);
      assert.deepEqual([raised.state, raised.exitCode], ['failed', 1]);
      assert.match(raised.error ?? '', /the job is locked/);

      const others = await changed(context, relayOf(JobsType, TotalsType), null, jobs, await amounts(context, [[idOf(7), { count: 1n, ms: 0n }]]));
      assert.deepEqual([others.state, others.exitCode], ['failed', 1]);
      assert.match(others.error ?? '', /the ops hold \.Dict .*, and a patch of the base holds \.Dict /);

      const { hash } = await patchedTask(storage, repo, relayOf(JobsType, JobOpsType), null, on);
      const stopped = await runner.execute(storage, hash, [jobs, operations], { ...NAMED, signal: AbortSignal.abort() });
      assert.deepEqual([stopped.state, stopped.cancelled, stopped.exitCode], ['error', true, undefined]);
    });

    it('is served from the cache the second time, and runs again where it is told to', async (t) => {
      const context = await setup(t);
      const { runner, storage, repo } = context;
      const { hash } = await patchedTask(storage, repo, relayOf(JobsType, JobOpsType), null, on);
      const inputs = [await storeJobs(storage, repo), await jobOps(context, edits(20))];
      const first = await runner.execute(storage, hash, inputs, NAMED);
      assert.ok(first.outputHash !== undefined, first.error);
      assert.equal(await touchReachable(storage, repo, [first.outputHash]), true, 'its output is stored');
      const again = await runner.execute(storage, hash, inputs, NAMED);
      const forced = await runner.execute(storage, hash, inputs, { ...NAMED, force: true });
      assert.deepEqual([first.cached, again.cached, forced.cached], [false, true, false]);
      assert.deepEqual([again.outputHash, forced.outputHash], [first.outputHash, first.outputHash]);
      assert.equal(again.executionId, first.executionId);
    });
  });
}

/**
 * Registers what a task whose output is its first input changed asks of the store
 * it is run over, and records there, over a runner whose work goes through the
 * store each call gives it: beside {@link outputPatchTests}, which every runner
 * runs.
 *
 * @remarks
 * Each case watches the store it gives. A runner that hands its work to another
 * machine reads and records through that machine's own, so these see nothing of
 * it, and say nothing of whether it is right.
 *
 * @param setup - Makes a runner and a fresh repository for each test
 * @param on - The runner the tasks name: e3's own, for what it runs over what is
 *   stored, unless given
 */
export function outputPatchStoreTests(setup: RunnerSetup, on: TaskObject['runner'] = EAST_C): void {
  describe('a task whose output is its first input changed, and the store it is run over', () => {
    it('is recorded running, and once how it ended, with its output stored by then', async (t) => {
      const context = await setup(t);
      const { runner, storage, repo } = context;
      const jobs = await storeJobs(storage, repo);
      const { hash } = await patchedTask(storage, repo, relayOf(JobsType, JobOpsType), null, on);
      for (const [entries, ends] of [[edits(), 'success'], [[[idOf(3), variant('insert', jobOf(3))]], 'failed']] as [[string, unknown][], string][]) {
        const recorded: string[] = [];
        let stored = true;
        await runner.execute(watchExecutions(storage, async (status) => {
          recorded.push(status.type);
          if (status.type === 'success') stored = await touchReachable(storage, repo, [status.value.outputHash]);
        }), hash, [jobs, await jobOps(context, entries)]);
        assert.equal(recorded[0], 'running', 'which keeps its inputs from gc');
        assert.deepEqual(recorded.filter((status) => status !== 'running'), [ends]);
        assert.equal(stored, true, 'its output was stored before it was recorded');
      }
    });

    it('reads of the collection only the segments its changes land in, and those beside them, and looks for no other; and stopped as it reads one, or finding one gone, is not refused', async (t) => {
      const context = await setup(t);
      const { runner, storage, repo } = context;
      const jobs = await storeJobs(storage, repo);
      const segments = new Set((await DatasetSegments.open(storage, repo, jobs)).manifest.entries.map((entry) => entry.hash));
      const { hash } = await patchedTask(storage, repo, relayOf(JobsType, JobOpsType), null, on);
      const inputs = [jobs, await jobOps(context, [[idOf(9_000), variant('delete', jobOf(9_000))]])];
      const lookedFor = new Set<string>();
      /** Runs it over a store that does this as a segment of the collection is asked
       *  for, but not where it is only looked for. */
      const reading = (asked: (segment: string) => void, signal?: AbortSignal): Promise<TaskResult> => runner.execute(watchObjects(storage, (method, object) => {
        if (!segments.has(object)) return;
        if (method === 'touch') lookedFor.add(object);
        else asked(object);
      }), hash, inputs, { force: true, ...(signal !== undefined && { signal }) });

      const abort = new AbortController();
      const stopped = await reading(() => abort.abort(), abort.signal);
      assert.deepEqual([stopped.state, stopped.cancelled, stopped.exitCode], ['error', true, undefined]);

      // A runner may answer it as a failure of the task's, or raise it
      const gone = await reading((segment) => { throw new ObjectNotFoundError(segment); }).catch((err: unknown) => err);
      assert.ok(gone instanceof Error || ((gone as TaskResult).state !== 'success' && (gone as TaskResult).exitCode !== 4), 'one gone');

      const read = new Set<string>();
      const result = await reading((segment) => read.add(segment));
      assert.equal(result.state, 'success', result.error);
      assert.ok(read.size >= 1 && read.size <= 4 && segments.size > 8, `${read.size} of ${segments.size} segments`);
      assert.deepEqual([...lookedFor].filter((segment) => !read.has(segment)), [], 'what it changes nothing of is not looked for');
    });
  });
}
