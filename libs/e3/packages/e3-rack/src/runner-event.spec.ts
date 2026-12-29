/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A mutation's launch in a runner container (#1990): the event its launcher
 * sends, and what the container answers.
 *
 * The container here is this process, given what a real one is: the event as
 * JSON, and a store that serves the launch's closure and what the launch
 * itself wrote, and nothing else of the repository. Every write it makes is
 * made again on this machine over a workspace of its own, its delta applied
 * in a launch apart from its program's, which the cache answers, and the two
 * states are held to one hash. So is each task a load changes a collection by,
 * run in a container over its closure alone (#2141).
 *
 * And the runner a function's call is sent with.
 */

import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  DateTimeType, DictType, OptionType, PatchType, SortedMap, StringType, StructType,
  compareFor, diffFor, encodeBeast2For, equalFor, none, some, variant, type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { CompositeRecordIndexStateType, RunnerType, decodeTaskObject, type ProgramRunnerValue, type RunnerValue } from '@elaraai/e3-types';
import {
  LocalStorage, LocalTaskRunner, ObjectNotFoundError, datasetWrite, launchMutation, localRunnerOf, packageImport, recordLoad, recordMutate, taskExecute, toTaskResult, uuidv7,
  verifyRecord, workspaceCreate, workspaceDeploy,
  type MutationOutcome, type MutationResult, type MutationSpec, type MutationTargets, type ObjectStore, type StorageBackend, type TaskExecuteOptions, type TaskRunner,
} from '@elaraai/e3-core';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from '@elaraai/e3-core/test';
import { closeAll, event, fixture } from './hub/hub.test-utils.js';
import { mutationClosure, taskClosure } from './lease/closure.js';
import type { RackLeaseEvent } from './protocol/task-envelope.js';
import {
  decodeRunnerEvent, detachedSpecFromWire, detachedSpecToWire, mutationResultFromWire, mutationResultToWire, mutationTargetsFromWire, mutationTargetsToWire,
  type RunnerMutationEvent, type RunnerMutationResponse,
} from './runner-event.js';

const JobType = StructType({ press: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });
const JobsType = DictType(StringType, JobType);
type Jobs = ValueTypeOf<typeof JobsType>;

/** A record with an index and a summary, which a patch writes. */
const jobs = e3.record('jobs', JobsType, {
  initial: new SortedMap([], compareFor(StringType)),
  indexes: (index) => ({
    by_press: index.on(['press']),
    press_load: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'day' }),
  }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** The same rows from three sources, one of them no mutation's to write: a load puts each job it is given on a press. */
const LoadType = DictType(StringType, StringType);
const shifts = e3.recordComposite('shifts', JobType, {
  sources: (source) => ({
    erp: source.load(StringType, LoadType, ($, presses, _held, emit) => {
      $.for(presses, ($, press, id) => {
        const start = $.const(new Date('2026-02-01T06:00:00.000Z'), DateTimeType);
        $(emit.set(id, { press, start: some(start), end: some(start.addHours(4n)) }));
      });
    }, { runner: { runtime: 'east-c', platforms: [] } }),
    own: source.mutations(StringType),
    plan: source.mutations(StringType),
  }),
  initial: {},
  indexes: (index) => ({
    by_press: index.on(['press']),
    press_load: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'day' }),
  }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});
const ShiftsType = shifts.type;
type Shifts = ValueTypeOf<typeof ShiftsType>;

const jobId = (i: number): string => `j-${String(i).padStart(5, '0')}`;

function jobOf(i: number): ValueTypeOf<typeof JobType> {
  const start = Date.UTC(2026, 0, 1 + (i % 28), i % 24);
  return { press: `P${i % 40}`, start: some(new Date(start)), end: some(new Date(start + (1 + (i % 40)) * 3_600_000)) };
}

const jobsOf = (n: number): Jobs => new SortedMap(Array.from({ length: n }, (_, i) => [jobId(i), jobOf(i)] as const), compareFor(StringType));
const shiftsOf = (...rows: ReadonlyArray<readonly [source: 'erp' | 'own' | 'plan', n: number]>): Shifts =>
  new SortedMap(rows.flatMap(([source, n]) => Array.from({ length: n },
    (_, i): [ValueTypeOf<typeof ShiftsType.key>, ValueTypeOf<typeof JobType>] => [variant(source, jobId(i)), jobOf(i)])), compareFor(ShiftsType.key));

const jobsPatch = (from: Jobs, to: Jobs): Uint8Array => encodeBeast2For(PatchType(JobsType))(diffFor(JobsType)(from, to));
const shiftsPatch = (from: Shifts, to: Shifts): Uint8Array => encodeBeast2For(PatchType(ShiftsType))(diffFor(ShiftsType)(from, to));

/** A hash no object here has. */
const HASH = 'a'.repeat(64);

describe('a mutation\'s launch in a runner container', () => {
  let repo: string;
  let tempDir: string;
  let storage: LocalStorage;
  /** What each launch was asked and answered, in order. */
  let heard: Array<{ spec: MutationSpec; result: MutationResult }>;
  /** Each task that changed a collection in a container, in order: the
   *  collection it was given, and what it left. */
  let changed: Array<{ base: string; left: string }>;
  /** The objects a container asked for that its closure does not admit. */
  let refused: string[];

  before(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage();
    const zip = join(tempDir, 'contained.zip');
    await e3.export(e3.package('contained', '1.0.0', jobs, shifts), zip);
    await packageImport(storage, repo, zip);
    for (const workspace of ['contained', 'here']) {
      await workspaceCreate(storage, repo, workspace);
      await workspaceDeploy(storage, repo, workspace, 'contained', '1.0.0', { runner: new LocalTaskRunner(repo) });
    }
  });
  after(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });
  afterEach(closeAll);

  /** A store that serves a closure and what is written through it, each object
   *  placed by a download, as a container's is. */
  function admitting(closure: readonly string[]): StorageBackend {
    const inner = storage.objects;
    const admitted = new Set(closure);
    const admit = (hash: string): void => {
      if (admitted.has(hash)) return;
      refused.push(hash);
      throw new ObjectNotFoundError(hash);
    };
    const wrote = (hash: string): string => { admitted.add(hash); return hash; };
    const objects: ObjectStore = {
      placement: 'download',
      write: async (at, data) => wrote(await inner.write(at, data)),
      writeMany: async (at, data) => (await inner.writeMany(at, data)).map(wrote),
      writeStream: async (at, stream) => wrote(await inner.writeStream(at, stream)),
      adoptFile: async (at, file, hash) => { const adopted = await inner.adoptFile(at, file, hash); wrote(adopted.hash); return adopted; },
      touch: (at, hashes) => inner.touch(at, hashes),
      read: async (at, hash) => { admit(hash); return inner.read(at, hash); },
      readRange: async (at, hash, offset, length) => { admit(hash); return inner.readRange(at, hash, offset, length); },
      materialize: async (at, hash, dest, options) => { admit(hash); return inner.materialize(at, hash, dest, options); },
      stat: async (at, hash) => { admit(hash); return inner.stat(at, hash); },
      exists: (at, hash) => inner.exists(at, hash),
      list: (at) => inner.list(at),
      count: (at) => inner.count(at),
    };
    return Object.create(storage, { objects: { value: objects } }) as StorageBackend;
  }

  /** What a container does with an event: runs its launch, and answers. */
  async function container(json: string, store: StorageBackend, signal: AbortSignal | undefined): Promise<string> {
    const sent = decodeRunnerEvent(JSON.parse(json));
    assert(sent.mode === 'mutation');
    const spec: MutationSpec = { taskHash: sent.taskHash, inputHashes: [...sent.inputHashes], targets: mutationTargetsFromWire(sent.targets) };
    return JSON.stringify(mutationResultToWire(await launchMutation(spec, async (mutation) => toTaskResult(
      await taskExecute(store, sent.repo, spec.taskHash, spec.inputHashes, { mutation, timeout: sent.timeoutMs, ...(signal !== undefined && { signal }) }),
    ))));
  }

  /** A runner whose mutations are launched in a container, and the tasks that
   *  change a collection; any other task runs on this machine. */
  function launcher(): TaskRunner {
    const local = new LocalTaskRunner(repo);
    const execute: TaskRunner['execute'] = async (_storage, taskHash, inputHashes, options) => {
      const task = decodeTaskObject(await storage.objects.read(repo, taskHash));
      if (task.output.kind.type !== 'patch') return local.execute(storage, taskHash, inputHashes, options);
      const store = admitting(await taskClosure(storage, repo, taskHash, task, inputHashes));
      const result = toTaskResult(await taskExecute(store, repo, taskHash, inputHashes, {
        timeout: 60_000, ...(options?.force !== undefined && { force: options.force }), ...(options?.signal !== undefined && { signal: options.signal }),
      }));
      assert(result.outputHash !== undefined, result.error);
      changed.push({ base: inputHashes[0]!, left: result.outputHash });
      return result;
    };
    const executeMutation = async (_storage: StorageBackend, spec: MutationSpec, options?: TaskExecuteOptions): Promise<MutationResult> => {
      const task = decodeTaskObject(await storage.objects.read(repo, spec.taskHash));
      const sent: RunnerMutationEvent = {
        mode: 'mutation', launchId: uuidv7(), repo, timeoutMs: 60_000,
        taskHash: spec.taskHash, inputHashes: spec.inputHashes, targets: mutationTargetsToWire(spec.targets),
      };
      const answered = await container(JSON.stringify(sent), admitting(await mutationClosure(storage, repo, task, spec)), options?.signal);
      const result = mutationResultFromWire(JSON.parse(answered) as RunnerMutationResponse);
      heard.push({ spec, result });
      return result;
    };
    return Object.create(local, { execute: { value: execute }, executeMutation: { value: executeMutation } }) as TaskRunner;
  }

  /**
   * Makes a write in a container and again on this machine, each in its own
   * workspace, and asserts they come to the same: one state, or one refusal.
   */
  async function saved(record: 'jobs' | 'shifts', patch: Uint8Array): Promise<MutationOutcome> {
    heard = [];
    refused = [];
    const write = (runner: TaskRunner, workspace: string): Promise<MutationOutcome> =>
      recordMutate(storage, runner, repo, workspace, record, 'patch', [patch], { actor: 'test', maxAttempts: 1 });
    const contained = await write(launcher(), 'contained');
    assert.equal(heard.length, 1, 'one launch');
    assert.deepEqual(refused, [], 'the launch asked for nothing past its closure');
    const here = await write(new LocalTaskRunner(repo), 'here');
    // Each commit is its own, and the state it left is one
    const left = (outcome: MutationOutcome): unknown => outcome.kind === 'committed' ? { kind: outcome.kind, stateHash: outcome.stateHash } : outcome;
    assert.deepEqual(left(contained), left(here));
    const report = await verifyRecord(storage, repo, 'contained', record, { tier: 'equivalence' });
    assert.deepEqual(report.issues.map((issue) => issue.message), [], 'each index is what a rebuild holds');
    return contained;
  }

  /** How the last launch's delta was applied. */
  const applied = (): MutationResult['apply'] => heard[0]!.result.apply;

  it('applies a plain record\'s delta over its closure alone, to the state this machine writes, and refuses a stale one', async () => {
    const all = jobsOf(6_000);
    assert.equal((await saved('jobs', jobsPatch(jobsOf(0), all))).kind, 'committed');
    assert.equal(applied().kind, 'applied');

    const edited = new SortedMap(all, compareFor(StringType));
    edited.set(jobId(3_000), { ...jobOf(3_000), press: 'P7' });
    edited.delete(jobId(5_999));
    assert.equal((await saved('jobs', jobsPatch(all, edited))).kind, 'committed');
    const apply = applied();
    assert(apply.kind === 'applied' && apply.written.kind === 'plain');
    assert.deepEqual([...apply.written.targets.keys()].sort(), ['by_press', 'press_load', 'primary']);

    const stale = await saved('jobs', jobsPatch(jobsOf(0), jobsOf(2)));
    assert(stale.kind === 'conflict');
    assert.match(stale.detail ?? '', /insert of "j-00000", which the record already holds/);
    const refusal = applied();
    assert(refusal.kind === 'refused');
    assert.equal(refusal.refusal, 'conflict');
    assert.equal(heard[0]!.result.execution.state, 'success', 'the program\'s execution is a success, its output the delta');
  });

  it('applies a composite record\'s, each source\'s collections and the merged of them, and refuses another source\'s', async () => {
    const all = shiftsOf(['own', 4_000], ['plan', 3_000]);
    assert.equal((await saved('shifts', shiftsPatch(shiftsOf(), all))).kind, 'committed');
    const first = applied();
    assert(first.kind === 'applied' && first.written.kind === 'composite');
    assert.deepEqual([...first.written.result.sources.keys()], ['own', 'plan']);

    // One source's alone: the other's collections, and an index whose net is
    // nothing, are not among what the launch wrote
    const moved = new SortedMap(all, compareFor(ShiftsType.key));
    moved.set(variant('plan', jobId(2_000)), { ...jobOf(2_000), press: 'P7' });
    assert.equal((await saved('shifts', shiftsPatch(all, moved))).kind, 'committed');
    const second = applied();
    assert(second.kind === 'applied' && second.written.kind === 'composite');
    const { sources, indexes } = second.written.result;
    assert.deepEqual([...sources.keys()], ['plan']);
    assert.deepEqual([...indexes].map(([name, index]) => [name, [...index.sources.keys()], index.merged !== undefined]),
      [['by_press', ['plan'], false], ['press_load', ['plan'], true]]);

    const external = await saved('shifts', shiftsPatch(shiftsOf(), shiftsOf(['erp', 1])));
    assert.equal(external.kind, 'invalid');
    const refusal = applied();
    assert(refusal.kind === 'refused');
    assert.equal(refusal.refusal, 'external');
  });

  it('applies a load\'s changes to each collection over that collection alone, to the state this machine writes', async () => {
    const load = async (first: number, count: number, press: (i: number) => string): Promise<void> => {
      heard = [];
      changed = [];
      refused = [];
      const given = await datasetWrite(storage, repo,
        new SortedMap(Array.from({ length: count }, (_, i) => [jobId(first + i), press(i)] as const), compareFor(StringType)), LoadType);
      const states: string[] = [];
      // This machine's are forced, so none is served what the container left
      for (const [runner, workspace, force] of [[launcher(), 'contained', false], [new LocalTaskRunner(repo), 'here', true]] as const) {
        const outcome = await recordLoad(storage, runner, repo, workspace, 'shifts', 'erp', given, { actor: 'test', force });
        assert(outcome.kind === 'committed', outcome.kind === 'failed' ? outcome.stderr : outcome.kind);
        states.push(outcome.stateHash);
      }
      assert.deepEqual(refused, [], 'no task asked for anything past its closure');
      assert.equal(states[0], states[1]);
      const report = await verifyRecord(storage, repo, 'contained', 'shifts', { tier: 'equivalence' });
      assert.deepEqual(report.issues.map((issue) => issue.message), []);
      assert.deepEqual(heard, [], 'a mutation\'s launch is for a mutation alone');
    };
    // Most of the source is written anew, and a few rows of it by what they change: a task each for
    // its rows, its index, its totals, and the totals over every source
    await load(0, 6_000, (i) => `P${i % 40}`);
    assert.deepEqual(changed, []);
    await load(2_990, 20, () => 'P50');
    assert.equal(changed.length, 4);
    for (const { base, left } of changed) assert.notEqual(left, base);
  });

  it('carries what a delta is applied to whole, a collection of any name among them', () => {
    const through = (targets: MutationTargets): MutationTargets =>
      mutationTargetsFromWire((decodeRunnerEvent(JSON.parse(JSON.stringify(eventOf(targets)))) as RunnerMutationEvent).targets);
    const names = new Map([['primary', HASH], ['__proto__', 'b'.repeat(64)], ['', 'c'.repeat(64)], ['a "b"\n', 'd'.repeat(64)]]);
    const objects = new Map([...names.keys()].slice(1).map((name) => [name, 'e'.repeat(64)]));
    assert.deepEqual(through({ kind: 'plain', targets: names, indexes: objects }), { kind: 'plain', targets: names, indexes: objects });

    const sources = new SortedMap([['__proto__', HASH], ['own', 'b'.repeat(64)]], compareFor(StringType));
    const indexes = new Map([
      ['by_press', { index: 'c'.repeat(64), sources, merged: none }],
      ['press_load', { index: 'd'.repeat(64), sources, merged: some('e'.repeat(64)) }],
    ]);
    const read = through({ kind: 'composite', state: { sources, indexes }, allowed: new Set(['own', '']) });
    assert(read.kind === 'composite');
    assert.deepEqual([...read.state.sources], [...sources]);
    assert.deepEqual([...read.allowed], ['own', '']);
    assert.deepEqual([...read.state.indexes.keys()], [...indexes.keys()]);
    const sameIndex = equalFor(CompositeRecordIndexStateType);
    for (const [name, index] of indexes) assert(sameIndex(read.state.indexes.get(name)!, index), name);
  });

  it('carries a delta the launch left, and an execution that did not succeed', () => {
    const through = (result: MutationResult): MutationResult => mutationResultFromWire(JSON.parse(JSON.stringify(mutationResultToWire(result))) as RunnerMutationResponse);
    const left: MutationResult = { execution: { state: 'success', cached: true, executionId: uuidv7(), outputHash: HASH }, apply: { kind: 'left', why: 'served from the cache' } };
    assert.deepEqual(through(left), left);
    const failed: MutationResult = { execution: { state: 'failed', cached: false, executionId: uuidv7(), exitCode: 1, error: 'Exit code: 1' }, apply: { kind: 'left', why: 'its program did not succeed' } };
    assert.deepEqual(through(failed), failed);
  });

  it('refuses an event whose targets do not read, naming what is wrong', () => {
    const composite = { kind: 'composite', sources: [['own', HASH]], indexes: [{ name: 'i', index: HASH, sources: [], merged: null }], allowed: ['own'] };
    const plain = { kind: 'plain', targets: [['primary', HASH]], indexes: [] };
    const reads = (targets: unknown) => () => decodeRunnerEvent({ ...eventOf({ kind: 'plain', targets: new Map(), indexes: new Map() }), targets });
    assert.doesNotThrow(reads(composite));
    assert.doesNotThrow(reads(plain));
    for (const [targets, problem] of [
      [undefined, /targets is not an object/],
      [{ kind: 'other' }, /targets\.kind is "other", not plain or composite/],
      [{ ...plain, targets: { primary: HASH } }, /targets\.targets is not an array/],
      [{ ...plain, targets: [['primary', HASH, HASH]] }, /targets\.targets\[0\] is not a name and a manifest/],
      [{ ...plain, targets: [['primary', 'no hash']] }, /targets\.targets\[0\]\[1\] is not an object hash/],
      [{ ...plain, indexes: undefined }, /targets\.indexes is not an array/],
      [{ ...plain, indexes: [['i', 'no hash']] }, /targets\.indexes\[0\]\[1\] is not an object hash/],
      [{ ...composite, sources: [[1, HASH]] }, /targets\.sources\[0\]\[0\] is not a string/],
      [{ ...composite, indexes: [{ name: 'i', index: HASH, sources: [], merged: 'no hash' }] }, /targets\.indexes\[0\]\.merged is not an object hash/],
      [{ ...composite, indexes: [{ name: 'i', index: HASH, sources: [] }] }, /targets\.indexes\[0\]\.merged is not an object hash/],
      [{ ...composite, allowed: [null] }, /targets\.allowed\[0\] is not a string/],
    ] as const) assert.throws(reads(targets), problem);
  });

  it('is no rack\'s to run: the hub refuses its lease by name', async () => {
    const session = await (await fixture()).session();
    // A lease's type admits no such event: a caller that sends one is refused all the same
    const lease = { ...event([HASH]), runnerEvent: eventOf({ kind: 'plain', targets: new Map([['primary', HASH]]), indexes: new Map() }) } as unknown as RackLeaseEvent;
    await assert.rejects(session.create(lease), /a mutation runs where its record is/);
  });
});

describe('a function\'s call in a runner container', () => {
  it('is sent with the runner a container runs it on, one its author left out included, so no event says none was named', () => {
    const sent = (runner: ProgramRunnerValue): RunnerValue => {
      const spec = detachedSpecToWire({ bodyIr: new Uint8Array([1]), args: [], runner, limits: { timeoutMs: 1_000, maxResultBytes: 1_024, maxLogBytes: 1_024 } });
      const event = decodeRunnerEvent(JSON.parse(JSON.stringify({ mode: 'run-detached', launchId: uuidv7(), repo: 'repo', timeoutMs: 1_000, spec })));
      assert(event.mode === 'run-detached');
      const read = detachedSpecFromWire(event.spec).runner;
      assert(read.type !== 'default');
      return read;
    };
    const same = equalFor(RunnerType);
    assert(same(sent(variant('default', null)), localRunnerOf(variant('default', null))));
    const named = variant('east_node', { platforms: ['@elaraai/east-node-io'], decode: variant('whole', null) });
    assert(same(sent(named), named), 'one its author named is sent as it is');
  });
});

/** An event of a launch whose delta is applied to the targets given. */
function eventOf(targets: MutationTargets): RunnerMutationEvent {
  return { mode: 'mutation', launchId: uuidv7(), repo: 'repo', timeoutMs: 1_000, taskHash: HASH, inputHashes: [HASH], targets: mutationTargetsToWire(targets) };
}
