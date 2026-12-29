/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The dataflow routes run, poll and cancel a dataflow through the seams their
 * host gives — its orchestrator, and the state store the orchestrator writes —
 * as e3-cloud mounts them over its own; and they serve the budget the host's
 * runner holds. And a server's budget settings that do not resolve refuse the
 * server.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import {
  IntegerType, NullType, OptionType, decodeBeast2For, encodeBeast2For, equalFor, none, printFor, some, toEastTypeValue, variant,
} from '@elaraai/east';
import {
  Budget, InMemoryStateStore, LocalOrchestrator, MockTaskRunner, WorkspaceLockError, stateToStatus, storeDatasetBytes,
  type DataflowExecutionState, type DataflowOrchestrator, type ExecutionStateStore,
} from '@elaraai/e3-core';
import { InMemoryStorage } from '@elaraai/e3-core/test';
import { BEAST2_CONTENT_TYPE, E3_RELEASE, PackageObjectType, WorkspaceRecordType, dataflowForce } from '@elaraai/e3-types';
import { createExecutionRoutes } from '../routes/executions.js';
import { createServer } from '../server.js';
import { DataflowBudgetType, DataflowExecutionStateType, DataflowRequestType, DataflowStartResultType, ResponseType, WorkspaceStatusResultType } from '../types.js';

/** A run's state, of no tasks, in workspace `main` of `test-repo`. */
function runState(id: string, status: 'running' | 'completed' | 'failed' | 'cancelled'): DataflowExecutionState {
  return {
    release: E3_RELEASE, id, repo: 'test-repo', workspace: 'main', startedAt: new Date(Date.now() - 1000), force: dataflowForce(false), filter: none,
    graph: none, graphHash: none, tasks: new Map(), executed: 0n, cached: 0n, failed: 0n, skipped: 0n, status,
    completedAt: none, error: none, versionVectors: new Map(), inputSnapshot: new Map(), taskOutputPaths: [], reexecuted: 0n,
    events: [], eventSeq: 0n,
    alignBarrier: new Map(), pinnedOutputs: new Map(), alignStalls: 0n, loadFeeds: new Map(),
  };
}

/**
 * A state store that records the reads made of it, as a poll makes them: of
 * the whole state, of a run's summary, and of its events, with the most
 * events each read of them asks for and the last event it reads up to.
 */
function countingStore(inner: ExecutionStateStore): {
  store: ExecutionStateStore; reads: string[]; limits: (number | undefined)[]; lasts: (number | undefined)[];
} {
  const reads: string[] = [];
  const limits: (number | undefined)[] = [];
  const lasts: (number | undefined)[] = [];
  const store: ExecutionStateStore = {
    create: (state) => inner.create(state),
    read: (repo, workspace, id) => {
      reads.push('read');
      return inner.read(repo, workspace, id);
    },
    readLatest: (repo, workspace) => {
      reads.push('readLatest');
      return inner.readLatest(repo, workspace);
    },
    readLatestSummary: (repo, workspace) => {
      reads.push('readLatestSummary');
      return inner.readLatestSummary(repo, workspace);
    },
    update: (state, options) => inner.update(state, options),
    wake: (repo, workspace) => inner.wake(repo, workspace),
    readWake: (repo, workspace) => inner.readWake(repo, workspace),
    updateTaskStatus: (repo, workspace, id, task, status, details) => inner.updateTaskStatus(repo, workspace, id, task, status, details),
    updateStatus: (repo, workspace, id, status, details) => inner.updateStatus(repo, workspace, id, status, details),
    recordEvent: (repo, workspace, id, event) => inner.recordEvent(repo, workspace, id, event),
    getEventsSince: (repo, workspace, id, since, limit, lastSeq) => {
      reads.push('getEventsSince');
      limits.push(limit);
      lasts.push(lastSeq);
      return inner.getEventsSince(repo, workspace, id, since, limit, lastSeq);
    },
    delete: (repo, workspace, id) => inner.delete(repo, workspace, id),
    readStored: (repo) => inner.readStored(repo),
  };
  return { store, reads, limits, lasts };
}

/** A storage holding `main` in `test-repo`, with a package of one input,
 *  `inputs/x`, deployed to it. */
async function storageWithWorkspace(): Promise<InMemoryStorage> {
  const storage = new InMemoryStorage();
  await storage.repos.create('test-repo');
  const x = await storeDatasetBytes(storage, 'test-repo', encodeBeast2For(IntegerType)(1n));
  const structure = variant('struct', new Map([
    ['inputs', variant('struct', new Map([['x', variant('value', { type: toEastTypeValue(IntegerType), writable: true })]]))],
  ]));
  const pkg = await storage.objects.write('test-repo', encodeBeast2For(PackageObjectType)({
    tasks: new Map(),
    data: { structure, refs: new Map([['inputs/x', variant('value', { hash: x, versions: new Map() })]]) },
    functions: new Map(),
    records: new Map(),
    sources: new Map(),
  }));
  await storage.refs.workspaceWrite('test-repo', 'main', encodeBeast2For(WorkspaceRecordType)(some({
    packageName: 'one', packageVersion: '1.0.0', packageHash: pkg, deployedAt: new Date(0), currentRunId: none,
  })), null);
  await storage.datasets.write('test-repo', 'main', 'inputs/x', variant('value', { hash: x, versions: new Map() }));
  return storage;
}

describe('dataflow routes', () => {
  it('start, poll and cancel a run through the orchestrator and the state store their host gives', async () => {
    // A host's own orchestrator, which records its run in the host's store.
    const stateStore = new InMemoryStateStore();
    const cancelled: string[] = [];
    const orchestrator: DataflowOrchestrator = {
      start: async (_storage, repo, workspace) => {
        await stateStore.create({
          release: E3_RELEASE, id: 'run-1', repo, workspace, startedAt: new Date(Date.now() - 1000), force: dataflowForce(false), filter: none,
          graph: none, graphHash: none, tasks: new Map(), executed: 0n, cached: 0n, failed: 0n, skipped: 0n, status: 'running',
          completedAt: none, error: none, versionVectors: new Map(), inputSnapshot: new Map(), taskOutputPaths: [], reexecuted: 0n,
          events: [], eventSeq: 0n,
          alignBarrier: new Map(), pinnedOutputs: new Map(), alignStalls: 0n, loadFeeds: new Map(),
        });
        return { id: 'run-1', repo, workspace };
      },
      wait: () => new Promise(() => {}),
      getStatus: async (handle) => stateToStatus((await stateStore.read(handle.repo, handle.workspace, handle.id))!),
      getProgress: () => Promise.resolve({
        waiting: [{ task: 'train', unit: none, needs: 1024n, since: new Date(0) }],
        splits: [],
      }),
      cancel: async (handle) => {
        cancelled.push(handle.id);
        await stateStore.updateStatus(handle.repo, handle.workspace, handle.id, 'cancelled');
      },
      getEvents: async () => [],
    };
    const app = new Hono();
    app.route('/api/repos/:repo/workspaces/:ws/dataflow', createExecutionRoutes(new InMemoryStorage(), () => 'test-repo', {
      getRunner: () => new MockTaskRunner(),
      getOrchestrator: () => orchestrator,
      getStateStore: () => stateStore,
    }));
    const decodeNull = decodeBeast2For(ResponseType(NullType));
    const decodeStart = decodeBeast2For(ResponseType(DataflowStartResultType));
    const decodeState = decodeBeast2For(ResponseType(DataflowExecutionStateType));
    const postStart = async (body?: Uint8Array) => decodeStart(new Uint8Array(await (await app.request('/api/repos/r/workspaces/main/dataflow', {
      method: 'POST',
      headers: { 'Content-Type': BEAST2_CONTENT_TYPE },
      ...(body !== undefined && { body }),
    })).arrayBuffer()));
    const postCancel = async () => decodeNull(new Uint8Array(await (await app.request('/api/repos/r/workspaces/main/dataflow/cancel', {
      method: 'POST',
      headers: { 'Content-Type': BEAST2_CONTENT_TYPE },
    })).arrayBuffer()));
    const poll = async () => decodeState(new Uint8Array(await (await app.request('/api/repos/r/workspaces/main/dataflow/execution')).arrayBuffer()));

    const started = await postStart(encodeBeast2For(DataflowRequestType)({ force: dataflowForce(false), filter: none }));
    assert.deepEqual(started, variant('success', variant('started', { runId: 'run-1' })));
    const running = await poll();
    if (running.type !== 'success') assert.fail(`the poll was refused: ${running.value.type}`);
    assert.equal(running.value.status.type, 'running');
    assert.deepEqual(running.value.waiting.map((wait) => wait.task), ['train'], 'the orchestrator running the run answers its waits');

    assert.equal((await postCancel()).type, 'success');
    assert.deepEqual(cancelled, ['run-1'], 'the host\'s orchestrator cancels the run its state names');
    const ended = await poll();
    if (ended.type !== 'success') assert.fail(`the poll was refused: ${ended.value.type}`);
    assert.equal(ended.value.status.type, 'aborted');

    const again = await postCancel();
    assert.equal(again.type, 'error', 'no run is running');
  });

  it('start a run and leave nothing of it in the request\'s host: the orchestrator\'s wait is never called', async () => {
    // A host whose runs execute elsewhere: its wait lasts as long as the run,
    // so a route that called it would hold the host for the whole run.
    let waits = 0;
    const orchestrator: DataflowOrchestrator = {
      start: async (_storage, repo, workspace) => ({ id: 'run-1', repo, workspace }),
      wait: () => {
        waits++;
        throw new Error('the route waited on a run another host executes');
      },
      getStatus: () => Promise.reject(new Error('not polled')),
      getProgress: () => Promise.reject(new Error('not polled')),
      cancel: async () => {},
      getEvents: async () => [],
    };
    const app = new Hono();
    app.route('/api/repos/:repo/workspaces/:ws/dataflow', createExecutionRoutes(new InMemoryStorage(), () => 'test-repo', {
      getRunner: () => new MockTaskRunner(),
      getOrchestrator: () => orchestrator,
      getStateStore: () => new InMemoryStateStore(),
    }));

    const response = await app.request('/api/repos/r/workspaces/main/dataflow', {
      method: 'POST',
      headers: { 'Content-Type': BEAST2_CONTENT_TYPE },
      body: encodeBeast2For(DataflowRequestType)({ force: dataflowForce(false), filter: none }),
    });
    assert.equal(response.status, 202);
    assert.deepEqual(
      decodeBeast2For(ResponseType(DataflowStartResultType))(new Uint8Array(await response.arrayBuffer())),
      variant('success', variant('started', { runId: 'run-1' })),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(waits, 0);
  });

  it('start refuses a name no workspace can have, as invalid_name of a workspace, before it asks the orchestrator', async () => {
    // A host's own orchestrator may take a lock named for whatever it is
    // given, and a lock's name may hold `#`: the route checks the name as a
    // workspace's itself, so every host refuses it alike.
    let starts = 0;
    const orchestrator: DataflowOrchestrator = {
      start: async (_storage, repo, workspace) => {
        starts++;
        return { id: 'run-1', repo, workspace };
      },
      wait: () => new Promise(() => {}),
      getStatus: () => Promise.reject(new Error('not polled')),
      getProgress: () => Promise.reject(new Error('not polled')),
      cancel: async () => {},
      getEvents: async () => [],
    };
    const app = new Hono();
    app.route('/api/repos/:repo/workspaces/:ws/dataflow', createExecutionRoutes(new InMemoryStorage(), () => 'test-repo', {
      getRunner: () => new MockTaskRunner(),
      getOrchestrator: () => orchestrator,
      getStateStore: () => new InMemoryStateStore(),
    }));
    const Answer = ResponseType(DataflowStartResultType);
    const decode = decodeBeast2For(Answer);
    const joins = 'holds "#", which joins the parts of a lock\'s name';

    for (const [name, why] of [
      ['bad:name', 'holds ":", which a file name cannot'],
      ['a#b', joins],
      ['main#dataflow', joins],
    ] as const) {
      const response = await app.request(`/api/repos/r/workspaces/${encodeURIComponent(name)}/dataflow`, {
        method: 'POST',
        headers: { 'Content-Type': BEAST2_CONTENT_TYPE },
        body: encodeBeast2For(DataflowRequestType)({ force: dataflowForce(false), filter: none }),
      });
      const answer = decode(new Uint8Array(await response.arrayBuffer()));
      const refused = variant('error', variant('invalid_name', {
        kind: 'workspace', name, message: `the workspace name ${JSON.stringify(name)} ${why}`,
      }));
      assert.ok(equalFor(Answer)(answer, refused), `${name}: answered ${printFor(Answer)(answer)}`);
    }
    assert.equal(starts, 0, 'the orchestrator was never asked');
  });

  it('poll a run by its cursor: the API\'s events past it, at most a limit, and the cursor past them, reading the run\'s summary and its events a page of the limit at a time', async () => {
    const { store, reads } = countingStore(new InMemoryStateStore());
    const at = new Date(0);
    // Seven events, three the API does not show: the run's start and end, and
    // a task made ready
    await store.create({
      ...runState('run-1', 'failed'),
      completedAt: some(at),
      events: [
        variant('execution_started', { seq: 1n, timestamp: at, executionId: 'run-1', totalTasks: 2n }),
        variant('task_started', { seq: 2n, timestamp: at, task: 'etl' }),
        variant('task_completed', { seq: 3n, timestamp: at, task: 'etl', cached: false, outputHash: 'a'.repeat(64), duration: 5n, peakBytes: none }),
        variant('task_ready', { seq: 4n, timestamp: at, task: 'report' }),
        variant('task_started', { seq: 5n, timestamp: at, task: 'report' }),
        variant('task_failed', { seq: 6n, timestamp: at, task: 'report', error: none, exitCode: some(1n), duration: 7n }),
        variant('execution_completed', { seq: 7n, timestamp: at, success: false, executed: 1n, cached: 0n, failed: 1n, skipped: 0n, duration: 12n }),
      ],
      eventSeq: 7n,
    });
    const app = new Hono();
    app.route('/api/repos/:repo/workspaces/:ws/dataflow', createExecutionRoutes(new InMemoryStorage(), () => 'test-repo', {
      getRunner: () => new MockTaskRunner(),
      getOrchestrator: () => new LocalOrchestrator(store),
      getStateStore: () => store,
    }));
    const decodeState = decodeBeast2For(ResponseType(DataflowExecutionStateType));
    const poll = async (query: string) => {
      reads.length = 0;
      const answer = decodeState(new Uint8Array(await (await app.request(`/api/repos/r/workspaces/main/dataflow/execution${query}`)).arrayBuffer()));
      if (answer.type !== 'success') assert.fail(`the poll ${query} was refused: ${answer.value.type}`);
      return { events: answer.value.events.map((event) => `${event.type} ${event.value.task}`), nextSeq: answer.value.nextSeq, reads: [...reads] };
    };

    assert.deepEqual(await poll(''), {
      events: ['start etl', 'complete etl', 'start report', 'failed report'], nextSeq: 7n, reads: ['readLatestSummary', 'getEventsSince'],
    });
    assert.deepEqual(await poll('?since=7'), { events: [], nextSeq: 7n, reads: ['readLatestSummary'] }, 'a poll that has every event reads none');
    assert.deepEqual(await poll('?limit=0'), { events: [], nextSeq: 0n, reads: ['readLatestSummary'] }, 'nor does one that asks for none');
    assert.deepEqual(await poll('?limit=1'), {
      events: ['start etl'], nextSeq: 2n, reads: ['readLatestSummary', 'getEventsSince', 'getEventsSince'],
    }, 'a page of one at a time, past the run\'s start, which the API does not show');
    assert.deepEqual(await poll('?since=2&limit=2'), {
      events: ['complete etl', 'start report'], nextSeq: 5n, reads: ['readLatestSummary', 'getEventsSince', 'getEventsSince'],
    }, 'the cursor moves past an event the API does not show between two it serves');
    assert.deepEqual(await poll('?since=5'), { events: ['failed report'], nextSeq: 7n, reads: ['readLatestSummary', 'getEventsSince'] });

    const refused = await app.request('/api/repos/r/workspaces/main/dataflow/execution?since=-1');
    assert.equal(refused.status, 400);
    assert.deepEqual(await refused.json(), { error: { type: 'bad_request', message: 'since must be a non-negative integer, got "-1"' } });
  });

  it('poll a run of more events than a poll is served: at most 1,000, however many it asks for, with the run\'s id and its last event, which say what a poll left', async () => {
    const { store, limits, lasts } = countingStore(new InMemoryStateStore());
    const at = new Date(0);
    await store.create({
      ...runState('run-1', 'completed'),
      completedAt: some(at),
      events: Array.from({ length: 1_500 }, (_, i) => variant('task_started', { seq: BigInt(i + 1), timestamp: at, task: `t${i + 1}` })),
      eventSeq: 1_500n,
    });
    const app = new Hono();
    app.route('/api/repos/:repo/workspaces/:ws/dataflow', createExecutionRoutes(new InMemoryStorage(), () => 'test-repo', {
      getRunner: () => new MockTaskRunner(),
      getOrchestrator: () => new LocalOrchestrator(store),
      getStateStore: () => store,
    }));
    const decodeState = decodeBeast2For(ResponseType(DataflowExecutionStateType));
    const poll = async (query: string) => {
      const answer = decodeState(new Uint8Array(await (await app.request(`/api/repos/r/workspaces/main/dataflow/execution${query}`)).arrayBuffer()));
      if (answer.type !== 'success') assert.fail(`the poll ${query} was refused: ${answer.value.type}`);
      const { runId, events, nextSeq, lastSeq } = answer.value;
      return { runId, served: events.length, first: events[0]?.value.task ?? null, nextSeq, lastSeq };
    };

    assert.deepEqual(await poll(''), { runId: 'run-1', served: 1_000, first: 't1', nextSeq: 1_000n, lastSeq: 1_500n }, 'a poll that names no limit');
    assert.deepEqual(await poll('?limit=5000'), { runId: 'run-1', served: 1_000, first: 't1', nextSeq: 1_000n, lastSeq: 1_500n }, 'one that names a larger');
    assert.deepEqual(await poll('?since=1000'), { runId: 'run-1', served: 500, first: 't1001', nextSeq: 1_500n, lastSeq: 1_500n }, 'the rest, from the cursor it left');
    assert.deepEqual(await poll('?limit=0'), { runId: 'run-1', served: 0, first: null, nextSeq: 0n, lastSeq: 1_500n }, 'a poll of no events sees where the run\'s events end');
    assert.deepEqual(limits, [1_000, 1_000, 1_000], 'each poll asks the store for no more events than it serves');
    assert.deepEqual(lasts, [1_500, 1_500, 1_500], 'and for none past the last event its summary named');
  });

  it('answer the workspace\'s status with its ETag, and 304 to a poll holding it until something moves, each no-store', async () => {
    const storage = await storageWithWorkspace();
    const app = new Hono();
    app.route('/api/repos/:repo/workspaces/:ws/dataflow', createExecutionRoutes(storage, () => 'test-repo', {
      getRunner: () => new MockTaskRunner(),
      getOrchestrator: () => new LocalOrchestrator(),
      getStateStore: () => new InMemoryStateStore(),
    }));
    const decode = decodeBeast2For(ResponseType(WorkspaceStatusResultType));
    const status = async (headers: Record<string, string> = {}) => {
      const response = await app.request('/api/repos/r/workspaces/main/dataflow', { headers });
      const body = new Uint8Array(await response.arrayBuffer());
      return { code: response.status, etag: response.headers.get('etag'), cache: response.headers.get('cache-control'), body: body.length === 0 ? null : decode(body) };
    };

    const first = await status();
    assert.equal(first.code, 200);
    assert.match(first.etag ?? '', /^"[0-9a-f]{64}"$/);
    assert.equal(first.cache, 'no-store');
    assert.equal(first.body?.type, 'success');
    const reads: string[] = [];
    const readAll = storage.datasets.readAll.bind(storage.datasets);
    storage.datasets.readAll = (repo, ws) => { reads.push('readAll'); return readAll(repo, ws); };
    assert.deepEqual(await status({ 'If-None-Match': first.etag! }), { code: 304, etag: first.etag, cache: 'no-store', body: null });
    assert.deepEqual(reads, [], 'a 304 reads no ref');

    const x = await storage.datasets.read('test-repo', 'main', 'inputs/x');
    await storage.datasets.write('test-repo', 'main', 'inputs/x', x!);
    const moved = await status({ 'If-None-Match': first.etag! });
    assert.deepEqual([moved.code, moved.body?.type], [200, 'success']);
    assert.notEqual(moved.etag, first.etag);
  });

  it('poll a run whose events the API mostly does not show: a page of the limit at a time, at most eight, and the rest over the polls after', async () => {
    const { store, limits } = countingStore(new InMemoryStateStore());
    const at = new Date(0);
    // Twenty tasks made ready, which the API does not show, and two started
    await store.create({
      ...runState('run-1', 'completed'),
      completedAt: some(at),
      events: [
        ...Array.from({ length: 20 }, (_, i) => variant('task_ready', { seq: BigInt(i + 1), timestamp: at, task: `t${i + 1}` })),
        variant('task_started', { seq: 21n, timestamp: at, task: 't1' }),
        variant('task_started', { seq: 22n, timestamp: at, task: 't2' }),
      ],
      eventSeq: 22n,
    });
    const app = new Hono();
    app.route('/api/repos/:repo/workspaces/:ws/dataflow', createExecutionRoutes(new InMemoryStorage(), () => 'test-repo', {
      getRunner: () => new MockTaskRunner(),
      getOrchestrator: () => new LocalOrchestrator(store),
      getStateStore: () => store,
    }));
    const decodeState = decodeBeast2For(ResponseType(DataflowExecutionStateType));
    const poll = async (query: string) => {
      limits.length = 0;
      const answer = decodeState(new Uint8Array(await (await app.request(`/api/repos/r/workspaces/main/dataflow/execution${query}`)).arrayBuffer()));
      if (answer.type !== 'success') assert.fail(`the poll ${query} was refused: ${answer.value.type}`);
      return { events: answer.value.events.map((event) => event.value.task), nextSeq: answer.value.nextSeq, pages: limits.length };
    };

    assert.deepEqual(await poll('?limit=2'), { events: [], nextSeq: 16n, pages: 8 }, 'eight pages of two, none of them shown: the cursor past them');
    assert.deepEqual(await poll('?since=16&limit=2'), { events: ['t1', 't2'], nextSeq: 22n, pages: 3 }, 'the rest, from that cursor');
  });

  it('poll a run up to the last event its summary names: one the run records after the summary is read is the next poll\'s', async () => {
    const inner = new InMemoryStateStore();
    const at = new Date(0);
    await inner.create({ ...runState('run-1', 'running'), events: [variant('task_started', { seq: 1n, timestamp: at, task: 'etl' })], eventSeq: 1n });
    // The run records its next event between the poll's read of its summary
    // and its read of the events.
    let races = true;
    const store: ExecutionStateStore = {
      ...countingStore(inner).store,
      getEventsSince: async (repo, workspace, id, since) => {
        if (races) {
          races = false;
          await inner.recordEvent(repo, workspace, id, variant('task_started', { seq: 2n, timestamp: at, task: 'report' }));
        }
        return inner.getEventsSince(repo, workspace, id, since);
      },
    };
    const app = new Hono();
    app.route('/api/repos/:repo/workspaces/:ws/dataflow', createExecutionRoutes(new InMemoryStorage(), () => 'test-repo', {
      getRunner: () => new MockTaskRunner(),
      getOrchestrator: () => new LocalOrchestrator(store),
      getStateStore: () => store,
    }));
    const decodeState = decodeBeast2For(ResponseType(DataflowExecutionStateType));
    const poll = async (query: string) => {
      const answer = decodeState(new Uint8Array(await (await app.request(`/api/repos/r/workspaces/main/dataflow/execution${query}`)).arrayBuffer()));
      if (answer.type !== 'success') assert.fail(`the poll ${query} was refused: ${answer.value.type}`);
      return [answer.value.events.map((event) => `${event.type} ${event.value.task}`), answer.value.nextSeq, answer.value.lastSeq];
    };

    assert.deepEqual(await poll(''), [['start etl'], 1n, 1n], 'the events its summary names, and no later one');
    assert.deepEqual(await poll('?since=1'), [['start report'], 2n, 2n], 'the next poll serves it');
  });

  it('poll a run another host runs without reading its state for the waits and progress, which only that host holds', async () => {
    const { store, reads } = countingStore(new InMemoryStateStore());
    await store.create(runState('run-1', 'running'));
    const app = new Hono();
    // This host's orchestrator, over the store the run is kept in, runs none
    // of the runs it is asked of.
    app.route('/api/repos/:repo/workspaces/:ws/dataflow', createExecutionRoutes(new InMemoryStorage(), () => 'test-repo', {
      getRunner: () => new MockTaskRunner(),
      getOrchestrator: () => new LocalOrchestrator(store),
      getStateStore: () => store,
    }));
    const answer = decodeBeast2For(ResponseType(DataflowExecutionStateType))(
      new Uint8Array(await (await app.request('/api/repos/r/workspaces/main/dataflow/execution')).arrayBuffer()));
    if (answer.type !== 'success') assert.fail(`the poll was refused: ${answer.value.type}`);
    assert.equal(answer.value.status.type, 'running');
    assert.deepEqual([answer.value.waiting, answer.value.splits], [[], []]);
    assert.deepEqual(reads, ['readLatestSummary'], 'the run\'s summary alone: it has no events past the cursor');
  });

  it('serve the budget a run gets, with what its runners hold now, and none when mounted without one', async () => {
    const decode = decodeBeast2For(ResponseType(OptionType(DataflowBudgetType)));
    const budgetOf = async (app: Hono) =>
      decode(new Uint8Array(await (await app.request('/api/repos/r/workspaces/main/dataflow/budget')).arrayBuffer()));
    const seams = {
      getRunner: () => new MockTaskRunner(),
      getOrchestrator: () => new LocalOrchestrator(),
      getStateStore: () => new InMemoryStateStore(),
    };

    const budget = new Budget({ cores: 3, memory: 4 * 1024 ** 3 });
    const held = await budget.acquire({ memory: 1024 ** 3 });
    const withBudget = new Hono();
    withBudget.route('/api/repos/:repo/workspaces/:ws/dataflow', createExecutionRoutes(new InMemoryStorage(), () => 'test-repo', {
      ...seams,
      width: budget.cores,
      budget,
    }));
    assert.deepEqual(await budgetOf(withBudget), variant('success', some({ cores: 3n, memory: 4n * 1024n ** 3n, coresInUse: 1n, memoryInUse: 1024n ** 3n })));
    held.release();

    const without = new Hono();
    without.route('/api/repos/:repo/workspaces/:ws/dataflow', createExecutionRoutes(new InMemoryStorage(), () => 'test-repo', seams));
    assert.deepEqual(await budgetOf(without), variant('success', none));
  });

  it('hands off a plain start to a healthy active run via atomic wake-then-inspect, and refuses forced, filtered, failing, or deploy-locked starts', async () => {
    const storage = new InMemoryStorage();
    const inner = new InMemoryStateStore();
    const order: string[] = [];
    const store: ExecutionStateStore = {
      ...countingStore(inner).store,
      wake: async (repo, ws) => {
        order.push('wake');
        return inner.wake(repo, ws);
      },
      readLatestSummary: async (repo, ws) => {
        order.push('readLatestSummary');
        return inner.readLatestSummary(repo, ws);
      },
    };
    const refusing: DataflowOrchestrator = {
      start: () => Promise.reject(new WorkspaceLockError('main')),
      wait: () => new Promise(() => {}),
      getStatus: () => Promise.reject(new Error('not polled')),
      getProgress: () => Promise.reject(new Error('not polled')),
      cancel: async () => {},
      getEvents: async () => [],
    };
    const app = new Hono();
    app.route('/api/repos/:repo/workspaces/:ws/dataflow', createExecutionRoutes(storage, () => 'test-repo', {
      getRunner: () => new MockTaskRunner(),
      getOrchestrator: () => refusing,
      getStateStore: () => store,
    }));
    const decodeStart = decodeBeast2For(ResponseType(DataflowStartResultType));
    const postStart = async (req: { force: ReturnType<typeof dataflowForce>; filter: typeof none | ReturnType<typeof some<string>> }) => {
      const response = await app.request('/api/repos/r/workspaces/main/dataflow', {
        method: 'POST',
        headers: { 'Content-Type': BEAST2_CONTENT_TYPE },
        body: encodeBeast2For(DataflowRequestType)(req),
      });
      return { status: response.status, answer: decodeStart(new Uint8Array(await response.arrayBuffer())) };
    };

    // Active healthy whole-workspace run holding main#dataflow with eventSeq=7
    const lock = await storage.locks.acquire('test-repo', 'main#dataflow', variant('dataflow', null));
    assert.ok(lock !== null);
    await inner.create({ ...runState('run-active', 'running'), eventSeq: 7n });

    order.length = 0;
    const handed = await postStart({ force: dataflowForce(false), filter: none });
    assert.equal(handed.status, 202);
    assert.deepEqual(handed.answer, variant('success', variant('handed', { runId: 'run-active', since: 7n })));
    assert.equal(await inner.readWake('test-repo', 'main'), 1n, 'wake counter incremented before inspecting summary');
    // stoppingRunBefore calls readLatestSummary once before orchestrator.start;
    // on lock contention, wake MUST precede the post-wake readLatestSummary.
    const wakeIdx = order.indexOf('wake');
    assert.ok(wakeIdx >= 0 && order.indexOf('readLatestSummary', wakeIdx) > wakeIdx, `expected wake before inspect, got ${order.join(' -> ')}`);

    // Forced or filtered requests MUST NOT hand off
    const forced = await postStart({ force: dataflowForce(true), filter: none });
    assert.equal(forced.answer.type, 'error');
    assert.equal(forced.answer.value.type, 'workspace_locked');

    const filteredReq = await postStart({ force: dataflowForce(false), filter: some('taskA') });
    assert.equal(filteredReq.answer.type, 'error');
    assert.equal(filteredReq.answer.value.type, 'workspace_locked');

    // Active run with filter set MUST NOT accept a whole-workspace handoff
    await inner.create({ ...runState('run-filtered', 'running'), filter: some('taskA') });
    const againstFiltered = await postStart({ force: dataflowForce(false), filter: none });
    assert.equal(againstFiltered.answer.type, 'error');
    assert.equal(againstFiltered.answer.value.type, 'workspace_locked');

    // Active run with failed tasks MUST NOT accept handoff
    await inner.create({ ...runState('run-failing', 'running'), failed: 1n });
    const againstFailing = await postStart({ force: dataflowForce(false), filter: none });
    assert.equal(againstFailing.answer.type, 'error');
    assert.equal(againstFailing.answer.value.type, 'workspace_locked');

    // Stale running summary while deploy holds workspace (no #dataflow lock) MUST NOT hand off
    // AND MUST NOT call stateStore.wake() (avoiding resurrecting removed workspace wake files).
    await lock.release();
    const wakeBeforeDeploy = await inner.readWake('test-repo', 'main');
    const deployLock = await storage.locks.acquire('test-repo', 'main', variant('deployment', null));
    await inner.create(runState('run-crashed', 'running'));
    const againstDeploy = await postStart({ force: dataflowForce(false), filter: none });
    assert.equal(againstDeploy.answer.type, 'error');
    assert.equal(againstDeploy.answer.value.type, 'workspace_locked');
    assert.equal(await inner.readWake('test-repo', 'main'), wakeBeforeDeploy, 'must not wake when no dataflow holds #dataflow');
    await deployLock?.release();

    // workspaceCopy holding main#dataflow over a stale crashed 'running' summary MUST NOT hand off or wake
    const copyLock = await storage.locks.acquire('test-repo', 'main#dataflow', variant('workspace_copy', null));
    const againstCopy = await postStart({ force: dataflowForce(false), filter: none });
    assert.equal(againstCopy.answer.type, 'error');
    assert.equal(againstCopy.answer.value.type, 'workspace_locked');
    assert.equal(await inner.readWake('test-repo', 'main'), wakeBeforeDeploy, 'must not wake when workspace_copy holds #dataflow');
    await copyLock?.release();
  });

  it('retries orchestrator.start once when the active run finishes and releases its locks right as wake inspects', async () => {
    const storage = new InMemoryStorage();
    const inner = new InMemoryStateStore();
    await inner.create(runState('run-old', 'running'));
    let attempts = 0;
    const racing: DataflowOrchestrator = {
      start: async (_storage, repo, workspace) => {
        attempts++;
        if (attempts === 1) {
          // Simulate run-old finishing and releasing locks right before we wake/inspect
          await inner.updateStatus(repo, workspace, 'run-old', 'completed');
          throw new WorkspaceLockError(workspace);
        }
        return { id: 'run-fresh', repo, workspace };
      },
      wait: () => new Promise(() => {}),
      getStatus: () => Promise.reject(new Error('not polled')),
      getProgress: () => Promise.reject(new Error('not polled')),
      cancel: async () => {},
      getEvents: async () => [],
    };
    const app = new Hono();
    app.route('/api/repos/:repo/workspaces/:ws/dataflow', createExecutionRoutes(storage, () => 'test-repo', {
      getRunner: () => new MockTaskRunner(),
      getOrchestrator: () => racing,
      getStateStore: () => inner,
    }));
    const response = await app.request('/api/repos/r/workspaces/main/dataflow', {
      method: 'POST',
      headers: { 'Content-Type': BEAST2_CONTENT_TYPE },
      body: encodeBeast2For(DataflowRequestType)({ force: dataflowForce(false), filter: none }),
    });
    assert.equal(response.status, 202);
    assert.deepEqual(
      decodeBeast2For(ResponseType(DataflowStartResultType))(new Uint8Array(await response.arrayBuffer())),
      variant('success', variant('started', { runId: 'run-fresh' })),
    );
    assert.equal(attempts, 2);
  });
});

describe('the server budget', () => {
  it('refuses settings that do not resolve, naming the flag', async () => {
    await assert.rejects(
      createServer({ singleRepoPath: '/nonexistent', budget: { jobs: '0' } }),
      { name: 'RangeError', message: "--jobs must be a positive integer, got '0'" },
    );
    await assert.rejects(
      createServer({ singleRepoPath: '/nonexistent', budget: { memory: 'lots' } }),
      { name: 'RangeError', message: "--memory must be a size in bytes, or with a K, M, G or T suffix (binary units, as 8G), got 'lots'" },
    );
  });
});
