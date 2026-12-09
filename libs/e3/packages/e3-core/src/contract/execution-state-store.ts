/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The execution state store's contract: what any backend's store of a
 * dataflow run's state does — the state an orchestrator persists, a poll reads
 * and a cancel ends, whichever process answers — and of its events, which the
 * store keeps apart from it.
 */

import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { ArrayType, IntegerType, encodeBeast2For, equalFor, lessFor, none, printFor, some, variant } from '@elaraai/east';
import {
  DataflowExecutionStateType, E3_RELEASE, ExecutionEventType, ExecutionStateSummaryType, dataflowForce, decodeDataflowExecutionState,
  executionStateSummary,
} from '@elaraai/e3-types';
import { eventSegment } from '../dataflow/state-store/events.js';
import type { ExecutionStateStore } from '../dataflow/state-store/interfaces.js';
import type { DataflowExecutionState, ExecutionEvent } from '../dataflow/types.js';
import { uuidv7 } from '../uuid.js';
import { MALFORMED_NAMES, nameRefusal } from './malformed.js';

/** Whether one event sequence number comes before another. */
const seqBefore = lessFor(IntegerType);
const printSeq = printFor(IntegerType);

const sameEvents = equalFor(ArrayType(ExecutionEventType));
const printEvents = printFor(ArrayType(ExecutionEventType));

/** A run's event, numbered: a task started. */
function started(seq: bigint, task = 'etl'): ExecutionEvent {
  return variant('task_started', { seq, timestamp: new Date(1_000), task });
}

/** Asserts a run's events are those expected, in order. */
function assertEvents(read: readonly ExecutionEvent[], expected: readonly ExecutionEvent[], what: string): void {
  assert.ok(sameEvents([...read], [...expected]), `${what}: ${printEvents([...read])}, not ${printEvents([...expected])}`);
}

/** A running run's state of one pending task, `etl`, in workspace `ws`. */
function runningState(repo: string, id: string): DataflowExecutionState {
  return {
    release: E3_RELEASE, id, repo, workspace: 'ws', startedAt: new Date(), force: dataflowForce(false), filter: none,
    graph: none, graphHash: none,
    tasks: new Map([['etl', {
      name: 'etl', status: 'pending', cached: none, outputHash: none, error: none, exitCode: none,
      startedAt: none, completedAt: none, duration: none, plan: none, execution: none,
    }]]),
    executed: 0n, cached: 0n, failed: 0n, skipped: 0n, status: 'running', completedAt: none, error: none,
    versionVectors: new Map(), inputSnapshot: new Map(), taskOutputPaths: [], reexecuted: 0n, events: [], eventSeq: 0n,
    alignBarrier: new Map(), pinnedOutputs: new Map(), alignStalls: 0n, loadFeeds: new Map(),
  };
}

/** Asserts a run's state is the one expected, whole. */
function assertState(read: DataflowExecutionState | null, expected: DataflowExecutionState, what: string): void {
  assert.ok(read !== null, `${what}: the store holds the run`);
  const print = printFor(DataflowExecutionStateType);
  assert.ok(equalFor(DataflowExecutionStateType)(read, expected), `${what}: ${print(read)}, not ${print(expected)}`);
}

/** Asserts a run's state is the one it ended with, whole. */
function assertEndedAs(read: DataflowExecutionState | null, ended: DataflowExecutionState | null, what: string): void {
  assert.ok(read !== null && ended !== null, `${what}: the store holds the run`);
  const print = printFor(DataflowExecutionStateType);
  assert.ok(equalFor(DataflowExecutionStateType)(read, ended), `${what}: ${print(read)}, not the state it ended with, ${print(ended)}`);
}

/**
 * A state store under test, and the repository its runs are of.
 */
export interface ExecutionStateStoreContext {
  /** The store under test */
  readonly store: ExecutionStateStore;
  /** The identifier of the repository the runs are of */
  readonly repo: string;
}

/**
 * Makes a fresh, empty state store for one test, and registers its cleanup
 * with `t.after`.
 */
export type ExecutionStateStoreSetup = (t: TestContext) => Promise<ExecutionStateStoreContext>;

/**
 * Registers the execution state store's contract suite over a store.
 *
 * @param setup - Makes a fresh, empty store for each test
 */
export function executionStateStoreTests(setup: ExecutionStateStoreSetup): void {
  describe('the execution state store', () => {
    it('creates a run\'s state, which a read by its id and the workspace\'s latest return, and refuses to create it twice', async (t) => {
      const { store, repo } = await setup(t);
      const id = uuidv7();
      const state: DataflowExecutionState = {
        release: E3_RELEASE, id, repo, workspace: 'ws', startedAt: new Date('2026-09-28T00:00:00.000Z'), force: dataflowForce(false), filter: none,
        graph: some({ tasks: [{ name: 'etl', hash: 'a'.repeat(64), inputs: ['.inputs.sales'], output: '.tasks.etl.output', dependsOn: [], load: none }] }),
        graphHash: none,
        tasks: new Map([['etl', {
          name: 'etl', status: 'pending', cached: none, outputHash: none, error: none, exitCode: none,
          startedAt: none, completedAt: none, duration: none, plan: none, execution: none,
        }]]),
        executed: 0n, cached: 0n, failed: 0n, skipped: 0n, status: 'running', completedAt: none, error: none,
        versionVectors: new Map([['.inputs.sales', new Map([['.inputs.sales', 'b'.repeat(64)]])]]),
        inputSnapshot: new Map([['.inputs.sales', 'b'.repeat(64)]]), taskOutputPaths: ['.tasks.etl.output'], reexecuted: 0n,
        events: [], eventSeq: 0n,
        alignBarrier: new Map(), pinnedOutputs: new Map(), alignStalls: 0n, loadFeeds: new Map(),
      };
      await store.create(state);

      const read = await store.read(repo, 'ws', id);
      assert.equal(read?.id, id);
      assert.equal(read?.tasks.get('etl')?.status, 'pending');
      assert.equal((await store.readLatest(repo, 'ws'))?.id, id);
      await assert.rejects(store.create(state));
    });

    it('reads no run it was not given: another id, another workspace\'s, another repository\'s', async (t) => {
      const { store, repo } = await setup(t);
      assert.equal(await store.readLatest(repo, 'ws'), null);
      const id = uuidv7();
      await store.create({
        release: E3_RELEASE, id, repo, workspace: 'ws', startedAt: new Date(), force: dataflowForce(false), filter: none,
        graph: none, graphHash: none, tasks: new Map(), executed: 0n, cached: 0n, failed: 0n, skipped: 0n,
        status: 'running', completedAt: none, error: none, versionVectors: new Map(), inputSnapshot: new Map(),
        taskOutputPaths: [], reexecuted: 0n, events: [], eventSeq: 0n,
        alignBarrier: new Map(), pinnedOutputs: new Map(), alignStalls: 0n, loadFeeds: new Map(),
      });
      assert.equal(await store.read(repo, 'ws', uuidv7()), null);
      assert.equal(await store.read(repo, 'other', id), null);
      assert.equal(await store.readLatest(repo, 'other'), null);
      assert.equal(await store.read(`${repo}-other`, 'ws', id), null);
    });

    it('takes a later run for the workspace\'s latest', async (t) => {
      const { store, repo } = await setup(t);
      const first = uuidv7();
      const second = uuidv7();
      const earlier: DataflowExecutionState = {
        release: E3_RELEASE, id: first, repo, workspace: 'ws', startedAt: new Date(), force: dataflowForce(false), filter: none,
        graph: none, graphHash: none, tasks: new Map(), executed: 1n, cached: 0n, failed: 0n, skipped: 0n,
        status: 'completed', completedAt: some(new Date()), error: none, versionVectors: new Map(), inputSnapshot: new Map(),
        taskOutputPaths: [], reexecuted: 0n, events: [], eventSeq: 0n,
        alignBarrier: new Map(), pinnedOutputs: new Map(), alignStalls: 0n, loadFeeds: new Map(),
      };
      await store.create(earlier);
      await store.create({ ...earlier, id: second, status: 'running', completedAt: none, executed: 0n });
      const latest = await store.readLatest(repo, 'ws');
      assert.equal(latest?.id, second);
      assert.equal(latest?.status, 'running');
    });

    it('summarises the workspace\'s latest run as its state holds it, with its last event\'s sequence however the event came; none for a workspace with no run', async (t) => {
      const { store, repo } = await setup(t);
      assert.equal(await store.readLatestSummary(repo, 'ws'), null);
      await store.create({ ...runningState(repo, uuidv7()), status: 'completed', completedAt: some(new Date()) });
      const id = uuidv7();
      const state = runningState(repo, id);
      await store.create(state);
      const summary = async () => {
        const read = await store.readLatestSummary(repo, 'ws');
        assert.ok(read !== null, 'the store summarises the run');
        const whole = executionStateSummary((await store.readLatest(repo, 'ws'))!);
        const print = printFor(ExecutionStateSummaryType);
        assert.ok(equalFor(ExecutionStateSummaryType)(read, whole), `${print(read)}, not the summary of the state, ${print(whole)}`);
        // A poll reads the events after the summary, and serves them up to the
        // summary's last: a summary never names an event its store does not
        // hold yet, or the poll would wait on it.
        const events = await store.getEventsSince(repo, 'ws', read.id, 0);
        const reached = events.at(-1)?.value.seq ?? 0n;
        assert.ok(!seqBefore(reached, read.lastSeq), `the events read after the summary end at ${printSeq(reached)}, before its last, ${printSeq(read.lastSeq)}`);
        return read;
      };
      assert.equal((await summary()).id, id, 'the latest run\'s');

      // Events a whole state carries, and one recorded on its own
      await store.update({
        ...state,
        executed: 1n,
        events: [
          variant('task_ready', { seq: 1n, timestamp: new Date(), task: 'etl' }),
          variant('task_started', { seq: 2n, timestamp: new Date(), task: 'etl' }),
        ],
        eventSeq: 2n,
      });
      assert.equal((await summary()).lastSeq, 2n);
      await store.recordEvent(repo, 'ws', id, variant('task_failed', {
        seq: 3n, timestamp: new Date(), task: 'etl', error: some('exit code 2'), exitCode: some(2n), duration: 30n,
      }));
      await store.updateStatus(repo, 'ws', id, 'failed', { error: 'etl failed' });
      const ended = await summary();
      assert.deepEqual([ended.status, ended.executed, ended.lastSeq, ended.error], ['failed', 1n, 3n, some('etl failed')]);
      assert.equal(ended.completedAt.type, 'some');
      assert.equal(await store.readLatestSummary(repo, 'other'), null);
    });

    it('updates a run\'s state whole, and keeps a run that has ended as it ended: every later write is dropped, whatever it writes', async (t) => {
      const { store, repo } = await setup(t);
      for (const ended of ['completed', 'failed', 'cancelled'] as const) {
        const id = uuidv7();
        const state = runningState(repo, id);
        await store.create(state);
        assert.equal(await store.update({ ...state, executed: 2n, cached: 1n }), 'applied');
        assert.equal((await store.read(repo, 'ws', id))?.executed, 2n);

        assert.equal(await store.updateStatus(repo, 'ws', id, ended, { error: `the run ${ended}` }), 'applied');
        const atEnd = await store.read(repo, 'ws', id);
        assert.equal(atEnd?.status, ended);

        // A run's loop may persist what it had in memory after its end has
        // landed, and another process may end a run that has ended: the run
        // keeps the state it ended with, and every write says it was dropped.
        assert.equal(await store.update({ ...state, executed: 3n }), 'dropped', `a running state over a ${ended} run`);
        assert.equal(await store.update({ ...state, status: ended, executed: 4n }), 'dropped', `a ${ended} state over a ${ended} run`);
        for (const status of ['running', 'completed', 'failed', 'cancelled'] as const) {
          assert.equal(await store.updateStatus(repo, 'ws', id, status, { error: 'later' }), 'dropped', `${status} over a ${ended} run`);
        }
        assert.equal(await store.updateTaskStatus(repo, 'ws', id, 'etl', 'completed', { cached: false, outputHash: 'c'.repeat(64) }), 'dropped',
          `a task's status in a ${ended} run`);
        assert.equal(await store.recordEvent(repo, 'ws', id, variant('task_started', { seq: 1n, timestamp: new Date(), task: 'etl' })), 'dropped',
          `an event of a ${ended} run`);
        assertEndedAs(await store.read(repo, 'ws', id), atEnd, `a ${ended} run`);
      }
    });

    it('keeps a run as its end left it when writes of it are made at once: the end lands, and nothing after it', async (t) => {
      const { store, repo } = await setup(t);
      for (const ended of ['completed', 'failed', 'cancelled'] as const) {
        // A run's whole states, written at once, one of them its end: what a
        // store shared by more than one writer sees.
        const id = uuidv7();
        const state = runningState(repo, id);
        await store.create(state);
        const end: DataflowExecutionState = { ...state, status: ended, executed: 100n, completedAt: some(new Date()) };
        const writes = Array.from({ length: 16 }, (_, i) => i === 8 ? end : { ...state, executed: BigInt(i) });
        const outcomes = await Promise.all(writes.map((write) => store.update(write)));
        assert.equal(outcomes[8], 'applied', `the ${ended} write lands`);
        assert.ok(outcomes.every((outcome) => outcome === 'applied' || outcome === 'dropped'), `${ended}: every write applied or dropped`);
        const read = await store.read(repo, 'ws', id);
        assert.equal(read?.status, ended, `${ended}: no write made with it took the run back`);
        assert.equal(read?.executed, 100n, `${ended}: the state its end carried, whole`);

        // Its status, set at once with whole states, a task's status and an
        // event: the run keeps the state its end left, whatever lands around
        // it.
        const other = uuidv7();
        const running = runningState(repo, other);
        await store.create(running);
        const mixed = await Promise.all([
          store.update({ ...running, executed: 1n }),
          store.recordEvent(repo, 'ws', other, variant('task_started', { seq: 1n, timestamp: new Date(), task: 'etl' })),
          store.updateStatus(repo, 'ws', other, ended, { error: `the run ${ended}` }),
          store.updateTaskStatus(repo, 'ws', other, 'etl', 'completed', { cached: false, outputHash: 'd'.repeat(64) }),
          store.update({ ...running, executed: 2n }),
        ]);
        assert.equal(mixed[2], 'applied', `the ${ended} status lands`);
        const atEnd = await store.read(repo, 'ws', other);
        assert.equal(atEnd?.status, ended);
        assert.equal(await store.update({ ...running, executed: 3n }), 'dropped', `a write once ${ended} is dropped`);
        assertEndedAs(await store.read(repo, 'ws', other), atEnd, `a ${ended} run after writes made with its end`);
      }
    });

    it('sets a run\'s status, ending it unless it is running, with its error and its summary', async (t) => {
      const { store, repo } = await setup(t);
      const id = uuidv7();
      await store.create({
        release: E3_RELEASE, id, repo, workspace: 'ws', startedAt: new Date(), force: dataflowForce(false), filter: none,
        graph: none, graphHash: none, tasks: new Map(), executed: 0n, cached: 0n, failed: 0n, skipped: 0n,
        status: 'running', completedAt: none, error: none, versionVectors: new Map(), inputSnapshot: new Map(),
        taskOutputPaths: [], reexecuted: 0n, events: [], eventSeq: 0n,
        alignBarrier: new Map(), pinnedOutputs: new Map(), alignStalls: 0n, loadFeeds: new Map(),
      });
      await store.updateStatus(repo, 'ws', id, 'failed', { error: 'etl failed', summary: { executed: 3, cached: 2, failed: 1, skipped: 4 } });

      const ended = await store.read(repo, 'ws', id);
      assert.equal(ended?.status, 'failed');
      assert.equal(ended?.completedAt.type, 'some');
      assert.deepEqual(ended?.error, some('etl failed'));
      assert.deepEqual([ended?.executed, ended?.cached, ended?.failed, ended?.skipped], [3n, 2n, 1n, 4n]);
      await assert.rejects(store.updateStatus(repo, 'ws', uuidv7(), 'completed'), 'a run it does not hold');
    });

    it('sets a task\'s status with what it finished with, and counts it in the run\'s summary', async (t) => {
      const { store, repo } = await setup(t);
      const id = uuidv7();
      await store.create({
        release: E3_RELEASE, id, repo, workspace: 'ws', startedAt: new Date(), force: dataflowForce(false), filter: none,
        graph: none, graphHash: none,
        tasks: new Map([
          ['ran', {
            name: 'ran', status: 'in_progress', cached: none, outputHash: none, error: none, exitCode: none,
            startedAt: some(new Date()), completedAt: none, duration: none, plan: none, execution: none,
          }],
          ['served', {
            name: 'served', status: 'ready', cached: none, outputHash: none, error: none, exitCode: none,
            startedAt: none, completedAt: none, duration: none, plan: none, execution: none,
          }],
          ['broke', {
            name: 'broke', status: 'in_progress', cached: none, outputHash: none, error: none, exitCode: none,
            startedAt: some(new Date()), completedAt: none, duration: none, plan: none, execution: none,
          }],
        ]),
        executed: 0n, cached: 0n, failed: 0n, skipped: 0n, status: 'running', completedAt: none, error: none,
        versionVectors: new Map(), inputSnapshot: new Map(), taskOutputPaths: [], reexecuted: 0n, events: [], eventSeq: 0n,
        alignBarrier: new Map(), pinnedOutputs: new Map(), alignStalls: 0n, loadFeeds: new Map(),
      });
      await store.updateTaskStatus(repo, 'ws', id, 'ran', 'completed', { cached: false, outputHash: 'c'.repeat(64), duration: 120 });
      await store.updateTaskStatus(repo, 'ws', id, 'served', 'completed', { cached: true, outputHash: 'd'.repeat(64) });
      await store.updateTaskStatus(repo, 'ws', id, 'broke', 'failed', { error: 'exit code 2', exitCode: 2, duration: 30 });

      const state = await store.read(repo, 'ws', id);
      const ran = state?.tasks.get('ran');
      assert.equal(ran?.status, 'completed');
      assert.deepEqual([ran?.cached, ran?.outputHash, ran?.duration], [some(false), some('c'.repeat(64)), some(120n)]);
      assert.equal(ran?.completedAt.type, 'some');
      const broke = state?.tasks.get('broke');
      assert.deepEqual([broke?.status, broke?.error, broke?.exitCode], ['failed', some('exit code 2'), some(2n)]);
      assert.deepEqual([state?.executed, state?.cached, state?.failed], [1n, 1n, 1n], 'each counted as it finished');

      await assert.rejects(store.updateTaskStatus(repo, 'ws', id, 'unknown', 'completed'), 'a task the run does not have');
      await assert.rejects(store.updateTaskStatus(repo, 'ws', uuidv7(), 'ran', 'completed'), 'a run it does not hold');
    });

    it('keeps a run\'s events apart from its state: records each, and reads those after a sequence number, at most a limit of them', async (t) => {
      const { store, repo } = await setup(t);
      const id = uuidv7();
      await store.create(runningState(repo, id));
      const events: ExecutionEvent[] = [
        variant('execution_started', { seq: 1n, timestamp: new Date(1_000), executionId: id, totalTasks: 1n }),
        started(2n),
        variant('task_ready', { seq: 3n, timestamp: new Date(1_003), task: 'report' }),
      ];
      for (const event of events) assert.equal(await store.recordEvent(repo, 'ws', id, event), 'applied');

      assertEvents(await store.getEventsSince(repo, 'ws', id, 1), events.slice(1), 'past the first');
      assertEvents(await store.getEventsSince(repo, 'ws', id, 0, 2), events.slice(0, 2), 'the first two');
      assertEvents(await store.getEventsSince(repo, 'ws', id, 3), [], 'past the last');
      // A poll that read the run's summary passes the last event it names:
      // nothing past it is read, however many the run has recorded since.
      assertEvents(await store.getEventsSince(repo, 'ws', id, 0, undefined, 2), events.slice(0, 2), 'up to the last given');
      assertEvents(await store.getEventsSince(repo, 'ws', id, 1, 5, 2), events.slice(1, 2), 'past the cursor, up to the last given');
      assertEvents(await store.getEventsSince(repo, 'ws', id, 2, undefined, 2), [], 'none past a last that is the cursor');
      const read = await store.read(repo, 'ws', id);
      assert.deepEqual([read?.events.length, read?.eventSeq], [0, 3n], 'the state holds none, and numbers the last');
      assertEvents(await store.getEventsSince(repo, 'ws', uuidv7(), 0), [], 'a run it does not hold has none');
    });

    it('appends the events each write of the state holds, copying none it holds already, and takes a write\'s events for those it holds from the first of them on', async (t) => {
      const { store, repo } = await setup(t);
      const id = uuidv7();
      const state = runningState(repo, id);
      await store.create({ ...state, events: [started(1n)], eventSeq: 1n });
      assert.equal(await store.update({ ...state, events: [started(2n), started(3n)], eventSeq: 3n }), 'applied');
      assert.equal(await store.update({ ...state, executed: 1n, eventSeq: 3n }), 'applied', 'a write with no new event');
      assertEvents(await store.getEventsSince(repo, 'ws', id, 0), [started(1n), started(2n), started(3n)], 'each write\'s, after those before');
      assert.deepEqual([(await store.read(repo, 'ws', id))?.events.length, (await store.readLatestSummary(repo, 'ws'))?.lastSeq], [0, 3n]);

      // A run taken up after a crash between a write of its events and the
      // write of its state numbers its next events from the state's: they take
      // the place of those the store holds from the first of them on.
      assert.equal(await store.update({ ...state, events: [started(3n, 'retried'), started(4n)], eventSeq: 4n }), 'applied');
      assertEvents(await store.getEventsSince(repo, 'ws', id, 0), [started(1n), started(2n), started(3n, 'retried'), started(4n)], 'from the first held on');

      // Many, written in writes of 700, read back in order, a window at a time.
      const many = Array.from({ length: 2_500 }, (_, i) => started(BigInt(i + 5)));
      for (let from = 0; from < many.length; from += 700) {
        const write = many.slice(from, from + 700);
        assert.equal(await store.update({ ...state, events: write, eventSeq: write.at(-1)!.value.seq }), 'applied');
      }
      assert.equal((await store.getEventsSince(repo, 'ws', id, 0)).length, 2_504);
      assertEvents(await store.getEventsSince(repo, 'ws', id, 1_200, 1_000), many.slice(1_196, 2_196), 'a thousand past a cursor');
      assertEvents(await store.getEventsSince(repo, 'ws', id, 2_499), many.slice(2_495), 'the last few');

      // A write whose first event the store holds among others before and
      // after it: those from it on are the write's.
      assert.equal(await store.update({ ...state, events: [started(1_500n, 'again')], eventSeq: 1_500n }), 'applied');
      assertEvents(await store.getEventsSince(repo, 'ws', id, 1_490), [...many.slice(1_486, 1_495), started(1_500n, 'again')], 'the held before it, then it');
      assert.equal((await store.readLatestSummary(repo, 'ws'))?.lastSeq, 1_500n);

      // A write the store drops, the run having ended, has its events dropped.
      await store.updateStatus(repo, 'ws', id, 'completed');
      assert.equal(await store.update({ ...state, events: [started(1_501n)], eventSeq: 1_501n }), 'dropped');
      assertEvents(await store.getEventsSince(repo, 'ws', id, 1_500), [], 'none of a dropped write');
    });

    it('stores a segment of a run\'s events as given, whatever the run\'s status, over one of the same first event: what an upgrade writes', async (t) => {
      const { store, repo } = await setup(t);
      const ended: DataflowExecutionState = { ...runningState(repo, uuidv7()), status: 'completed', completedAt: some(new Date()) };
      await store.create(ended);
      const [stored] = await store.readStored(repo);
      assert.ok(stored !== undefined, 'the store holds the run');

      await stored.writeEvents(ended.id, eventSegment([started(1n), started(2n)]));
      await stored.writeEvents(ended.id, eventSegment([started(3n)]));
      assertEvents(await store.getEventsSince(repo, 'ws', ended.id, 0), [started(1n), started(2n), started(3n)], 'the segments, as given');
      await stored.writeEvents(ended.id, eventSegment([started(1n, 'again'), started(2n)]));
      assertEvents(await store.getEventsSince(repo, 'ws', ended.id, 0), [started(1n, 'again'), started(2n), started(3n)], 'one written again over itself');

      // Events of a form this e3 does not read are refused when a poll reads them.
      await stored.writeEvents(ended.id, { first: 4n, last: 4n, bytes: encodeBeast2For(IntegerType)(4n) });
      await assert.rejects(store.getEventsSince(repo, 'ws', ended.id, 3), /the run's events are in a form this e3 does not read/);
    });

    it('deletes a run\'s state by its id, with its events, and no other run\'s', async (t) => {
      const { store, repo } = await setup(t);
      const id = uuidv7();
      await store.create({
        release: E3_RELEASE, id, repo, workspace: 'ws', startedAt: new Date(), force: dataflowForce(false), filter: none,
        graph: none, graphHash: none, tasks: new Map(), executed: 0n, cached: 0n, failed: 0n, skipped: 0n,
        status: 'completed', completedAt: some(new Date()), error: none, versionVectors: new Map(), inputSnapshot: new Map(),
        taskOutputPaths: [], reexecuted: 0n, events: [started(1n)], eventSeq: 1n,
        alignBarrier: new Map(), pinnedOutputs: new Map(), alignStalls: 0n, loadFeeds: new Map(),
      });
      await store.delete(repo, 'ws', uuidv7());
      assert.equal((await store.read(repo, 'ws', id))?.id, id, 'deleting another id leaves the run');
      assertEvents(await store.getEventsSince(repo, 'ws', id, 0), [started(1n)], 'and its events');
      await store.delete(repo, 'ws', id);
      assert.equal(await store.read(repo, 'ws', id), null);
      assert.equal(await store.readLatest(repo, 'ws'), null);
      assertEvents(await store.getEventsSince(repo, 'ws', id, 0), [], 'its events go with it');
      // Updating a deleted/non-existent run must fail rather than resurrecting it
      await assert.rejects(store.update(runningState(repo, id)), /not found/);
    });

    it('holds each run\'s state as stored, and stores what a replace gives in its place, whatever the run\'s status: what an upgrade reads and writes', async (t) => {
      const { store, repo } = await setup(t);
      assert.deepEqual(await store.readStored(repo), [], 'a repository with no run holds none');
      // A run that has ended, and one that runs, each a workspace's latest
      const ended: DataflowExecutionState = { ...runningState(repo, uuidv7()), status: 'completed', completedAt: some(new Date()) };
      const running: DataflowExecutionState = { ...runningState(repo, uuidv7()), workspace: 'other' };
      await store.create(ended);
      await store.create(running);

      const stored = await store.readStored(repo);
      assert.deepEqual(stored.map(({ workspace }) => workspace).sort(), ['other', 'ws']);
      const of = async (workspace: string) => (await store.readStored(repo)).find((each) => each.workspace === workspace)!;
      assertState(decodeDataflowExecutionState((await of('ws')).bytes), ended, 'the ended run, as stored');
      assertState(decodeDataflowExecutionState((await of('other')).bytes), running, 'the running run, as stored');

      // A replace is taken as given, by a run that has ended too: it changes
      // the state's form, not the run.
      const carried: DataflowExecutionState = { ...ended, force: dataflowForce(['etl']) };
      await (await of('ws')).replace(encodeBeast2For(DataflowExecutionStateType)(carried));
      assertState(await store.read(repo, 'ws', ended.id), carried, 'the ended run, replaced');
      assertState(decodeDataflowExecutionState((await of('ws')).bytes), carried, 'and stored so');

      // Bytes of no state are stored as given, and refused when the run is read.
      await (await of('other')).replace(new TextEncoder().encode('not a run'));
      assert.deepEqual(new Uint8Array((await of('other')).bytes), new TextEncoder().encode('not a run'));
      await assert.rejects(store.read(repo, 'other', running.id), /not an execution state/);
    });

    it('refuses a workspace\'s name that cannot be one path segment, naming it, before it reads or writes anything', async (t) => {
      const { store, repo } = await setup(t);
      const id = uuidv7();
      for (const workspace of MALFORMED_NAMES['workspace']) {
        const refused = nameRefusal('workspace', workspace);
        const state: DataflowExecutionState = { ...runningState(repo, id), workspace };
        await assert.rejects(store.create(state), refused);
        await assert.rejects(store.read(repo, workspace, id), refused);
        await assert.rejects(store.readLatest(repo, workspace), refused);
        await assert.rejects(store.readLatestSummary(repo, workspace), refused);
        await assert.rejects(store.update(state), refused);
        await assert.rejects(store.wake(repo, workspace), refused);
        await assert.rejects(store.readWake(repo, workspace), refused);
        await assert.rejects(store.updateTaskStatus(repo, workspace, id, 'etl', 'completed'), refused);
        await assert.rejects(store.updateStatus(repo, workspace, id, 'completed'), refused);
        await assert.rejects(store.recordEvent(repo, workspace, id, variant('task_started', { seq: 1n, timestamp: new Date(), task: 'etl' })), refused);
        await assert.rejects(store.getEventsSince(repo, workspace, id, 0), refused);
        await assert.rejects(store.delete(repo, workspace, id), refused);
      }
      assert.deepEqual(await store.readStored(repo), [], 'no run is written');
    });

    it('answers a read with a state it does not share: a change to one read never reaches the next', async (t) => {
      const { store, repo } = await setup(t);
      const id = uuidv7();
      await store.create({
        release: E3_RELEASE, id, repo, workspace: 'ws', startedAt: new Date(), force: dataflowForce(false), filter: none,
        graph: none, graphHash: none,
        tasks: new Map([['etl', {
          name: 'etl', status: 'pending', cached: none, outputHash: none, error: none, exitCode: none,
          startedAt: none, completedAt: none, duration: none, plan: none, execution: none,
        }]]),
        executed: 0n, cached: 0n, failed: 0n, skipped: 0n, status: 'running', completedAt: none, error: none,
        versionVectors: new Map([['.x', new Map([['.x', 'hash-1']])]]), inputSnapshot: new Map([['.input', 'hash-1']]),
        taskOutputPaths: ['.output'], reexecuted: 0n, events: [], eventSeq: 0n,
        alignBarrier: new Map([['.input', { vvHash: 'vv-1', contentHash: 'c-1' }]]),
        pinnedOutputs: new Map([['.output', { hash: 'o-1', versions: new Map([['.input', 'vv-1']]) }]]),
        alignStalls: 1n,
        loadFeeds: new Map([['orders.erp', new Map([['.inputs.erp', 'e-1']])]]),
      });

      const changed = (await store.read(repo, 'ws', id))!;
      changed.versionVectors.get('.x')!.set('.y', 'leaked');
      changed.inputSnapshot.set('.leaked', 'bad');
      changed.taskOutputPaths.push('.leaked');
      changed.alignBarrier.set('.input', { vvHash: 'vv-leaked', contentHash: 'c-leaked' });
      changed.pinnedOutputs.get('.output')!.versions.set('.input', 'vv-leaked');
      changed.loadFeeds.get('orders.erp')!.set('.inputs.erp', 'e-leaked');
      (changed.tasks.get('etl') as { status: string }).status = 'completed';

      const again = (await store.read(repo, 'ws', id))!;
      assert.equal(again.versionVectors.get('.x')!.has('.y'), false);
      assert.equal(again.inputSnapshot.has('.leaked'), false);
      assert.deepEqual(again.taskOutputPaths, ['.output']);
      assert.deepEqual(again.alignBarrier.get('.input'), { vvHash: 'vv-1', contentHash: 'c-1' });
      assert.equal(again.pinnedOutputs.get('.output')!.versions.get('.input'), 'vv-1');
      assert.equal(again.loadFeeds.get('orders.erp')!.get('.inputs.erp'), 'e-1');
      assert.equal(again.tasks.get('etl')?.status, 'pending');
    });

    it('tracks a workspace\'s durable wake counter and guards conditional update with expectedWake', async (t) => {
      const { store, repo } = await setup(t);
      assert.equal(await store.readWake(repo, 'ws'), 0n, 'a fresh workspace starts at wake 0');
      assert.equal(await store.wake(repo, 'ws'), 1n);
      assert.equal(await store.wake(repo, 'ws'), 2n);
      assert.equal(await store.readWake(repo, 'ws'), 2n);
      assert.equal(await store.readWake(repo, 'other'), 0n, 'wakes are isolated per workspace');

      const id = uuidv7();
      const state = runningState(repo, id);
      await store.create(state);

      // Update succeeds when expectedWake matches current wake counter
      assert.equal(await store.update({ ...state, executed: 1n, events: [started(1n)], eventSeq: 1n }, { expectedWake: 2n }), 'applied');
      assert.equal((await store.read(repo, 'ws', id))?.executed, 1n);
      assertEvents(await store.getEventsSince(repo, 'ws', id, 0), [started(1n)], 'events appended when expectedWake matched');

      // Concurrent wake invalidates expectedWake -> 'wake_changed', leaving state & events untouched
      assert.equal(await store.wake(repo, 'ws'), 3n);
      assert.equal(
        await store.update({ ...state, status: 'completed', executed: 2n, completedAt: some(new Date()), events: [started(2n)], eventSeq: 2n }, { expectedWake: 2n }),
        'wake_changed',
      );
      const stillRunning = await store.read(repo, 'ws', id);
      assert.equal(stillRunning?.status, 'running', 'state stayed running on wake_changed');
      assert.equal(stillRunning?.executed, 1n);
      assertEvents(await store.getEventsSince(repo, 'ws', id, 0), [started(1n)], 'events not appended on wake_changed');

      // Retrying with the fresh wake counter lands
      assert.equal(
        await store.update({ ...state, status: 'completed', executed: 2n, completedAt: some(new Date()), events: [started(2n)], eventSeq: 2n }, { expectedWake: 3n }),
        'applied',
      );
      assert.equal((await store.read(repo, 'ws', id))?.status, 'completed');
    });
  });
}
