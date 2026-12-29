/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A task whose output is its first input changed (`TaskOutputKindType`'s
 * `patch`, #2141), held to one behaviour on every stock runner this machine has
 * and in memory.
 *
 * The program here emits the operations it is given, so a case is a collection
 * and its operations. What the task leaves is held to what the same operations
 * come to on whole values (`verify/delta-model.ts`), and what refuses them to
 * the exit code that says so.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import {
  DictType, East, FunctionType, IntegerType, NullType, SetType, SortedMap, SortedSet, StringType, StructType,
  compareFor, dictPatchOpsType, diffFor, encodeBeast2For, encodeEastIR, none, setPatchOpsType, some, toEastTypeValue, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import {
  RecordSummaryTotalsType, TASK_OBJECT_KIND, TaskObjectType, type TaskObject,
} from '@elaraai/e3-types';
import { DatasetSegments } from '../dataset-open.js';
import { inputsHash } from '../executions.js';
import { gcObjectReaders, markReachable } from '../gc-graph.js';
import { summaryFold } from '../record-fold.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { LocalStorage } from '../storage/local/index.js';
import { createTestRepo, removeTestRepo, stockRuntimesOnPath, watchObjects } from '../test-helpers.js';
import { datasetWrite } from '../trees.js';
import { modelPatched } from '../verify/delta-model.js';
import { InProcessUnitRunner } from '../verify/sim-runner.js';
import { isSplitTask } from './engine.js';
import type { TaskRunner } from './interfaces.js';
import { LocalTaskRunner } from './LocalTaskRunner.js';
import { touchOutput } from './output-patch.js';

const JobType = StructType({ press: StringType, hours: IntegerType });
type Job = ValueTypeOf<typeof JobType>;
const JobsType = DictType(StringType, JobType);
const JobOpsType = DictType(StringType, dictPatchOpsType(JobType));
const TotalsType = DictType(StringType, RecordSummaryTotalsType);
const FlagsType = SetType(StringType);
const FlagOpsType = DictType(StringType, setPatchOpsType(StringType));

const N = 20_000;
const idOf = (i: number): string => `j-${String(i).padStart(6, '0')}`;
const jobOf = (i: number): Job => ({ press: `P-${i % 40}`, hours: BigInt(i % 9) });
const jobDiff = diffFor(JobType) as (a: Job, b: Job) => unknown;

/** `(held, operations, emit) → Null`, emitting each operation: it reads nothing
 *  of the collection. */
function relayOf(held: EastType, operations: DictType<StringType, EastType>): Uint8Array {
  return encodeEastIR(East.function([held, operations, FunctionType([operations.key, operations.value], NullType)], NullType, ($, _held, changes, emit) => {
    $.for(changes, ($, change, key) => {
      $(emit(key, change));
    });
  }).toIR());
}

/** `(held, operations, emit) → Null`, which fails for a reason of its own. */
const raises = encodeEastIR(East.function([JobsType, JobOpsType, FunctionType([StringType, JobOpsType.value], NullType)], NullType, ($, _held, _changes, _emit) => {
  $.error('the job is locked');
}).toIR());

const lazy = variant('lazy', null);
/** How a task names each stock runner. */
const RUNNERS = {
  'east-node': variant('east_node', { platforms: [], decode: lazy }),
  'east-c': variant('east_c', { platforms: [], decode: lazy }),
  'east-py': variant('east_py', { platforms: [], decode: lazy }),
} as const satisfies Record<string, TaskObject['runner']>;

describe('a task whose output is its first input changed', () => {
  let repo: string;
  let storage: LocalStorage;
  let jobs: string;
  let totals: string;
  let flags: string;

  before(async () => {
    repo = createTestRepo();
    storage = new LocalStorage(dirname(repo));
    jobs = await datasetWrite(storage, repo, sorted(Array.from({ length: N }, (_, i) => [idOf(i), jobOf(i)])), JobsType);
    totals = await datasetWrite(storage, repo, sorted(Array.from({ length: 6_000 }, (_, i) => [idOf(i), { count: 3n, ms: BigInt(i) }])), TotalsType);
    flags = await datasetWrite(storage, repo, new SortedSet(Array.from({ length: 9_000 }, (_, i) => idOf(2 * i)), compareFor(StringType)), FlagsType);
  });
  after(() => removeTestRepo(repo));

  const sorted = (entries: Iterable<[string, unknown]>): SortedMap<string, unknown> => new SortedMap(entries, compareFor(StringType));
  const jobOps = (entries: [string, unknown][]): Promise<string> => datasetWrite(storage, repo, sorted(entries), JobOpsType);
  /** Three changes, far apart: a job gone, one's hours changed, and one come. */
  const edits = (at = 0): Promise<string> => jobOps([
    [idOf(7 + at), variant('delete', jobOf(7 + at))],
    [idOf(9_000 + at), variant('update', jobDiff(jobOf(9_000 + at), { ...jobOf(9_000 + at), hours: 99n }))],
    [idOf(N + 4 + at), variant('insert', jobOf(4))],
  ]);

  /** Stores a task of two inputs, the collection and its operations. */
  async function taskOf(program: Uint8Array, runner: TaskObject['runner'], fold: Uint8Array | null = null): Promise<{ hash: string; task: TaskObject }> {
    const input = { path: [], index: none, source: none, partition: none };
    const task: TaskObject = {
      kind: TASK_OBJECT_KIND, body: variant('east', { program: await storage.objects.write(repo, program), before: [] }), runner,
      inputs: [input, input],
      output: { path: [], kind: variant('patch', { fold: fold === null ? none : some(await storage.objects.write(repo, fold)) }) },
      role: variant('data', null), environment: none,
    };
    return { hash: await storage.objects.write(repo, encodeBeast2For(TaskObjectType)(task)), task };
  }

  for (const [name, on, runnerOf] of [
    ...stockRuntimesOnPath().map((runtime) => [`on ${runtime}`, RUNNERS[runtime], () => new LocalTaskRunner(repo)] as const),
    ['in memory', RUNNERS['east-c'], () => new InProcessUnitRunner({ repo })] as const,
  ]) {
    describe(name, () => {
      let runner: Pick<TaskRunner, 'execute'>;
      before(() => { runner = runnerOf(); });

      /** Runs a collection's operations, over again however often they ran
       *  before: one runner's task is another's in memory. */
      const changed = async (program: Uint8Array, fold: Uint8Array | null, held: string, operations: string, store: StorageBackend = storage) => {
        const { hash } = await taskOf(program, on, fold);
        return { hash, ...await runner.execute(store, hash, [held, operations], { force: true }) };
      };

      it('leaves the collection its operations make of it, the manifest the store gives that value', async () => {
        const operations = await edits();
        const result = await changed(relayOf(JobsType, JobOpsType), null, jobs, operations);
        assert.equal(result.state, 'success', result.error);
        assert.notEqual(result.outputHash, jobs);
        assert.deepEqual({ manifest: result.outputHash }, await modelPatched(storage, repo, jobs, operations, false));

        const some = await datasetWrite(storage, repo, sorted([[idOf(100), variant('delete', null)], [idOf(101), variant('insert', null)], [idOf(17_999), variant('insert', null)]]), FlagOpsType);
        const set = await changed(relayOf(FlagsType, FlagOpsType), null, flags, some);
        assert.equal(set.state, 'success', set.error);
        assert.deepEqual({ manifest: set.outputHash }, await modelPatched(storage, repo, flags, some, false));
      });

      it('adds to a summary\'s totals by its fold', async () => {
        const fold = summaryFold(toEastTypeValue(StringType));
        const operations = await datasetWrite(storage, repo, sorted([[idOf(7), { count: -3n, ms: -7n }], [idOf(3_000), { count: 2n, ms: 60n }], ['q', { count: 1n, ms: 5n }]]), TotalsType);
        const result = await changed(relayOf(TotalsType, TotalsType), fold, totals, operations);
        assert.equal(result.state, 'success', result.error);
        assert.deepEqual({ manifest: result.outputHash }, await modelPatched(storage, repo, totals, operations, true));
        assert.equal((await DatasetSegments.open(storage, repo, result.outputHash!)).elementCount, 6_000, 'one gone, and one come');
      });

      it('leaves the collection it was given where nothing changes', async () => {
        const result = await changed(relayOf(JobsType, JobOpsType), null, jobs, await jobOps([]));
        assert.equal(result.state, 'success', result.error);
        assert.equal(result.outputHash, jobs);
        // An update that says what the row holds already changes nothing either
        const same = await jobOps([[idOf(5), variant('update', jobDiff(jobOf(5), jobOf(5)))]]);
        const unmoved = await changed(relayOf(JobsType, JobOpsType), null, jobs, same);
        assert.equal(unmoved.state, 'success', unmoved.error);
        assert.equal(unmoved.outputHash, jobs);
      });

      it('fails with an exit code of 4 where the collection refuses its operations, and its record keeps it', async () => {
        const fold = summaryFold(toEastTypeValue(StringType));
        for (const [program, of, held, operations, why] of [
          [relayOf(JobsType, JobOpsType), null, jobs, await jobOps([[idOf(3), variant('insert', jobOf(3))]]), /Cannot insert key "j-000003" - key already exists with value /],
          [relayOf(TotalsType, TotalsType), fold, totals, await datasetWrite(storage, repo, sorted([[idOf(7), { count: -4n, ms: 0n }]]), TotalsType), /would be -1 rows covering 7 ms — fewer than no rows/],
        ] as const) {
          const result = await changed(program, of, held, operations);
          assert.equal(result.state, 'failed');
          assert.equal(result.exitCode, 4);
          assert.match(result.error ?? '', why);
          const record = await storage.refs.executionGet(repo, result.hash, inputsHash([held, operations]), result.executionId);
          assert.ok(record?.type === 'failed');
          assert.equal(record.value.exitCode, 4n);
        }
      });

      it('fails as any task does where its program raises, or emits another collection\'s operations', async () => {
        const raised = await changed(raises, null, jobs, await edits());
        assert.deepEqual([raised.state, raised.exitCode], ['failed', 1]);
        assert.match(raised.error ?? '', /the job is locked/);

        const others = await changed(relayOf(JobsType, TotalsType), null, jobs, await datasetWrite(storage, repo, sorted([[idOf(7), { count: 1n, ms: 0n }]]), TotalsType));
        assert.deepEqual([others.state, others.exitCode], ['failed', 1]);
        assert.match(others.error ?? '', /the ops hold \.Dict .*, and a patch of the base holds \.Dict /);
      });

      it('is served from the cache the second time, and runs again where it is told to', async () => {
        const { hash } = await taskOf(relayOf(JobsType, JobOpsType), on);
        const inputs = [jobs, await edits(name.length)];
        const first = await runner.execute(storage, hash, inputs, { force: true });
        const again = await runner.execute(storage, hash, inputs);
        const forced = await runner.execute(storage, hash, inputs, { force: true });
        assert.deepEqual([first.cached, again.cached, forced.cached], [false, true, false]);
        assert.ok(first.outputHash !== undefined && first.outputHash !== null);
        assert.deepEqual([again.outputHash, forced.outputHash], [first.outputHash, first.outputHash]);
        assert.equal(again.executionId, first.executionId);
      });

      it('reads of the collection only the segments its changes land in, and those beside them', async () => {
        const { manifest } = await DatasetSegments.open(storage, repo, jobs);
        const segments = new Set(manifest.entries.map((entry) => entry.hash));
        const asked = new Set<string>();
        const result = await changed(relayOf(JobsType, JobOpsType), null, jobs, await jobOps([[idOf(9_000), variant('delete', jobOf(9_000))]]),
          watchObjects(storage, (method, hash) => { if (segments.has(hash) && method !== 'touch') asked.add(hash); }));
        assert.equal(result.state, 'success', result.error);
        assert.ok(asked.size >= 1 && asked.size <= 4 && segments.size > 8, `${asked.size} of ${segments.size} segments`);
      });
    });
  }

  it('is looked for by what it adds to its first input, and one object of that gone is found', async () => {
    const { hash, task } = await taskOf(relayOf(JobsType, JobOpsType), RUNNERS['east-c']);
    const inputHashes = [jobs, await edits(50)];
    const { outputHash } = await new LocalTaskRunner(repo).execute(storage, hash, inputHashes);
    const entriesOf = async (of: string): Promise<string[]> => (await DatasetSegments.open(storage, repo, of)).manifest.entries.map((entry) => entry.hash);
    const held = new Set(await entriesOf(jobs));
    const made = (await entriesOf(outputHash!)).filter((entry) => !held.has(entry));
    assert.ok(made.length >= 1 && made.length <= 6 && held.size > 8, `${made.length} of ${held.size} segments are its own`);

    const touched: string[] = [];
    const objects = Object.create(storage.objects, {
      touch: { value: (at: string, hashes: string[]) => { touched.push(...hashes); return storage.objects.touch(at, hashes); } },
    }) as StorageBackend['objects'];
    const watched = Object.create(storage, { objects: { value: objects } }) as StorageBackend;
    assert.equal(await touchOutput(watched, repo, { task, inputHashes }, outputHash!), true);
    assert.deepEqual(touched.sort(), [outputHash!, ...made].sort());

    // One that is not of the collection's own, whichever it is
    for (const gone of [outputHash!, ...made]) {
      const lost = Object.create(storage, {
        objects: { value: Object.create(storage.objects, { touch: { value: async (at: string, hashes: string[]) => (await storage.objects.touch(at, hashes)).map((there, i) => there && hashes[i] !== gone) } }) as StorageBackend['objects'] },
      }) as StorageBackend;
      assert.equal(await touchOutput(lost, repo, { task, inputHashes }, outputHash!), false, gone);
    }

    // A task that makes its output anew is looked for whole
    touched.length = 0;
    const anew: TaskObject = { ...task, output: { path: [], kind: variant('dict', { merge: none }) } };
    assert.equal(await touchOutput(watched, repo, { task: anew, inputHashes }, outputHash!), true);
    assert.ok(touched.length > held.size);
  });

  it('keeps its fold, as its task does its program, and runs as one unit whatever its inputs are cut by', async () => {
    const fold = summaryFold(toEastTypeValue(StringType));
    const { hash, task } = await taskOf(relayOf(TotalsType, TotalsType), RUNNERS['east-c'], fold);
    const kept = await markReachable(gcObjectReaders(storage, repo).readObject, new Set([hash]));
    assert.ok(task.output.kind.type === 'patch' && task.output.kind.value.fold.type === 'some' && task.body.type === 'east');
    assert.ok(kept.has(task.output.kind.value.fold.value) && kept.has(task.body.value.program));

    const cut = task.inputs.map((input) => ({ ...input, partition: some(variant('cut', { by: [] })) }));
    assert.equal(isSplitTask({ ...task, inputs: cut }), false);
    assert.equal(isSplitTask({ ...task, inputs: cut, output: { path: [], kind: variant('dict', { merge: none }) } }), true);
  });
});
