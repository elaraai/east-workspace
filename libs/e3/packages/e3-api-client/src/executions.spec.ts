/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Tests for reading a run's events through polls that serve at most 1,000
 * each: `dataflowEventsRemain` says whether a poll left any, and
 * `dataflowExecute` reads them all before it answers with the run's end,
 * through a stand-in server given as the `fetch`.
 */

import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { encodeBeast2For, none, some, variant, type EastType, type ValueTypeOf } from '@elaraai/east';
import { ApiDataflowExecutionStateType, BEAST2_CONTENT_TYPE, DATAFLOW_POLL_EVENTS_MAX, DataflowStartResultType, ResponseType } from '@elaraai/e3-types';
import { dataflowEventsRemain, dataflowExecute, dataflowExecuteLaunch } from './executions.js';

const BASE = 'https://e3.test';
const AT = new Date('2026-10-04T00:00:00.000Z');

/** A BEAST2 success envelope, as the server sends one. */
function success<T extends EastType>(type: T, value: ValueTypeOf<T>, status = 200): globalThis.Response {
  const body = encodeBeast2For(ResponseType(type))(variant('success', value) as never);
  return new Response(body, { status, headers: { 'Content-Type': BEAST2_CONTENT_TYPE } });
}

/**
 * A server whose run has ended with `held` task completions, each its own
 * event, and which answers a poll as e3's does: at most its limit past its
 * cursor, and never more than the cap. Its summary names `last` as the run's
 * last event, `held` unless a test has it run ahead of the events.
 *
 * @returns Each poll's query, and the `fetch` the server answers
 */
function endedRun(held: number, last = held): { polls: string[]; fetch: typeof globalThis.fetch } {
  const polls: string[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if ((init?.method ?? 'GET') === 'POST' && url.pathname === '/api/repos/r/workspaces/ws/dataflow') {
      return success(DataflowStartResultType, variant('started', { runId: 'run-1' }), 202);
    }
    if (url.pathname !== '/api/repos/r/workspaces/ws/dataflow/execution') return new Response(`unexpected ${url.href}`, { status: 500 });
    polls.push(url.search);
    if (polls.length > 10) return new Response('the client polled on past the run\'s end', { status: 500 });
    const since = Number(url.searchParams.get('since') ?? '0');
    const limit = Math.min(Number(url.searchParams.get('limit') ?? DATAFLOW_POLL_EVENTS_MAX), DATAFLOW_POLL_EVENTS_MAX);
    const events = Array.from({ length: Math.max(0, Math.min(limit, held - since)) }, (_, i) =>
      variant('complete', { task: `t${since + i + 1}`, timestamp: AT, duration: 1, peakBytes: none }));
    return success(ApiDataflowExecutionStateType, {
      runId: 'run-1', status: variant('completed', null), startedAt: AT, completedAt: some(AT),
      summary: some({ executed: BigInt(held), cached: 0n, failed: 0n, skipped: 0n, waiting: 0n, duration: 1_000 }),
      events, nextSeq: BigInt(since + events.length), lastSeq: BigInt(last),
      budget: none, waiting: [], splits: [], loops: [],
    });
  }) as typeof globalThis.fetch;
  return { polls, fetch };
}

/** Counts the client's waits between polls, each answered at once. */
function countWaits(t: TestContext): () => number {
  const realSetTimeout = globalThis.setTimeout;
  const waits = t.mock.method(globalThis, 'setTimeout', ((callback: () => void) => realSetTimeout(callback, 0)) as never);
  return () => waits.mock.callCount();
}

describe('reading a run\'s events', () => {
  it('says whether a poll left events for the next', () => {
    assert.deepEqual(
      [{ nextSeq: 3n, lastSeq: 7n }, { nextSeq: 7n, lastSeq: 7n }, { nextSeq: 0n, lastSeq: 0n }].map(dataflowEventsRemain),
      [true, false, false],
    );
  });

  it('reads every event of a run that ended before its first poll, polling again at once, before it answers', async (t) => {
    const waits = countWaits(t);
    const server = endedRun(2_500);
    const result = await dataflowExecute(BASE, 'r', 'ws', {}, { token: null, fetch: server.fetch });
    assert.equal(result.tasks.length, 2_500);
    assert.deepEqual([result.tasks[0]!.name, result.tasks.at(-1)!.name], ['t1', 't2500']);
    assert.deepEqual(server.polls, ['?since=0', '?since=1000', '?since=2000']);
    assert.equal(waits(), 0, 'no wait between polls that left events');
  });

  it('answers once a poll serves nothing past its cursor, whatever the summary names, rather than poll again at once', async () => {
    // A store whose summary has run ahead of the events it holds.
    const server = endedRun(5, 10);
    const result = await dataflowExecute(BASE, 'r', 'ws', {}, { token: null, fetch: server.fetch });
    assert.equal(result.tasks.length, 5);
    assert.deepEqual(server.polls, ['?since=0', '?since=5']);
  });

  it('starts polling from since when launch hands off to an active run, and resets cursor if a newer run follows', async () => {
    const polls: string[] = [];
    let pollIdx = 0;
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if ((init?.method ?? 'GET') === 'POST' && url.pathname === '/api/repos/r/workspaces/ws/dataflow') {
        return success(DataflowStartResultType, variant('handed', { runId: 'run-1', since: 4n }), 202);
      }
      polls.push(url.search);
      pollIdx++;
      if (pollIdx === 1) {
        return success(ApiDataflowExecutionStateType, {
          runId: 'run-1', status: variant('running', null), startedAt: AT, completedAt: none, summary: none,
          events: [variant('complete', { task: 't5', timestamp: AT, duration: 1, peakBytes: none })],
          nextSeq: 5n, lastSeq: 5n, budget: none, waiting: [], splits: [], loops: [],
        });
      }
      return success(ApiDataflowExecutionStateType, {
        runId: 'run-1', status: variant('completed', null), startedAt: AT, completedAt: some(AT),
        summary: some({ executed: 6n, cached: 0n, failed: 0n, skipped: 0n, waiting: 0n, duration: 10 }),
        events: [variant('complete', { task: 't6', timestamp: AT, duration: 1, peakBytes: none })],
        nextSeq: 6n, lastSeq: 6n, budget: none, waiting: [], splits: [], loops: [],
      });
    }) as typeof globalThis.fetch;

    const launch = await dataflowExecuteLaunch(BASE, 'r', 'ws', {}, { token: null, fetch });
    assert.deepEqual(launch, variant('handed', { runId: 'run-1', since: 4n }));

    const result = await dataflowExecute(BASE, 'r', 'ws', {}, { token: null, fetch }, { pollInterval: 1 });
    assert.equal(result.success, true);
    assert.deepEqual(polls, ['?since=4', '?since=5']);
    assert.deepEqual(result.tasks.map((t) => t.name), ['t5', 't6']);
  });

  it('waits past a stale older runId visible on early polls without regressing followedRunId', async () => {
    const oldRun = '01950000-0000-7000-8000-000000000001';
    const newRun = '01950000-0000-7000-8000-000000000002';
    let pollIdx = 0;
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if ((init?.method ?? 'GET') === 'POST' && url.pathname === '/api/repos/r/workspaces/ws/dataflow') {
        return success(DataflowStartResultType, variant('started', { runId: newRun }), 202);
      }
      pollIdx++;
      if (pollIdx === 1) {
        // Stale prior completed run still visible before newRun lands in stateStore
        return success(ApiDataflowExecutionStateType, {
          runId: oldRun, status: variant('completed', null), startedAt: AT, completedAt: some(AT),
          summary: some({ executed: 1n, cached: 0n, failed: 0n, skipped: 0n, waiting: 0n, duration: 5 }),
          events: [variant('complete', { task: 'stale_task', timestamp: AT, duration: 1, peakBytes: none })],
          nextSeq: 1n, lastSeq: 1n, budget: none, waiting: [], splits: [], loops: [],
        });
      }
      return success(ApiDataflowExecutionStateType, {
        runId: newRun, status: variant('completed', null), startedAt: AT, completedAt: some(AT),
        summary: some({ executed: 1n, cached: 0n, failed: 0n, skipped: 0n, waiting: 0n, duration: 9 }),
        events: [variant('complete', { task: 'fresh_task', timestamp: AT, duration: 1, peakBytes: none })],
        nextSeq: 1n, lastSeq: 1n, budget: none, waiting: [], splits: [], loops: [],
      });
    }) as typeof globalThis.fetch;

    const result = await dataflowExecute(BASE, 'r', 'ws', {}, { token: null, fetch }, { pollInterval: 1 });
    assert.equal(result.success, true);
    assert.equal(pollIdx, 2, 'must wait for newRun instead of accepting stale oldRun');
    assert.deepEqual(result.tasks.map((t) => t.name), ['fresh_task']);
  });
});
