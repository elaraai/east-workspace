/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The record client reads a record response of its own release field by
 * field, and refuses a body of any other shape in the current type's words:
 * nothing reads an older server's.
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  ArrayType, EastTypeType, IntegerType, NullType, OptionType, StringType, StructType, decodeBeast2For, encodeBeast2For, equalFor, none,
  some, toEastTypeValue, variant,
} from '@elaraai/east';
import { BEAST2_CONTENT_TYPE, RecordSummaryTotalsType, type Error as ApiErrorValue } from '@elaraai/e3-types';
import { workspaceRecordDescribe, workspaceRecordHistory, workspaceRecordLoad, workspaceRecordMutate } from './records.js';
import {
  MutationsResultType, RecordCommitArgsType, RecordHistoryResultType, RecordLoadAnswerType, RecordMigrationAppliedType, RecordSignatureType, ResponseType,
  type RecordLoadAnswer, type RecordLoadState,
} from './types.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const BASE = 'https://example.test';
const HASH = 'a'.repeat(64);
const AT = new Date('2026-09-01T00:00:00.000Z');
const call = { args: [], actor: none, limits: none };

/** Answers every request with `body`, an encoded BEAST2 response. */
function serve(body: Uint8Array): void {
  globalThis.fetch = (async () => new Response(body, {
    status: 200,
    headers: { 'Content-Type': BEAST2_CONTENT_TYPE },
  })) as typeof fetch;
}

describe('record responses', () => {
  it('reads each field as sent', async () => {
    const applied = some({ at: some(AT), commit: some(HASH) });
    serve(encodeBeast2For(ResponseType(RecordSignatureType))(variant('success', {
      name: 'plans', mutations: [{ name: 'patch', argTypes: [], form: 'patch' }],
      indexes: [
        { name: 'by_status', keyType: toEastTypeValue(StringType), valueType: toEastTypeValue(NullType), multi: true, summary: false, built: false },
        { name: 'by_week_totals', keyType: toEastTypeValue(StringType), valueType: toEastTypeValue(RecordSummaryTotalsType), multi: true, summary: true, built: true },
      ],
      migrations: [{ name: 'add_owner', form: 'rows', from: toEastTypeValue(StringType), to: toEastTypeValue(IntegerType), applied }],
      sources: [],
    })));
    const signature = await workspaceRecordDescribe(BASE, 'r', 'ws', 'plans', { token: null });
    assert.equal(signature.mutations[0]!.form, 'patch');
    assert.deepEqual(signature.indexes.map(({ name, multi, summary, built }) => [name, multi, summary, built]),
      [['by_status', true, false, false], ['by_week_totals', true, true, true]]);
    assert.deepEqual(signature.migrations.map(({ name, form }) => [name, form]), [['add_owner', 'rows']]);
    assert.ok(equalFor(OptionType(RecordMigrationAppliedType))(signature.migrations[0]!.applied, applied));

    const args = some({
      hash: HASH,
      bytes: 40n,
      values: [{ type: toEastTypeValue(StringType), bytes: 31n, text: '"Q3 plan"', truncated: false }],
    });
    serve(encodeBeast2For(ResponseType(RecordHistoryResultType))(variant('success', { commits: [
      { hash: HASH, parent: none, state: HASH, mutation: 'retitle', actor: 'cli:x', at: AT, delta: some(HASH), args },
    ] })));
    const { commits } = await workspaceRecordHistory(BASE, 'r', 'ws', 'plans', 1, { token: null });
    assert.deepEqual(commits[0]!.delta, some(HASH));
    assert.ok(equalFor(OptionType(RecordCommitArgsType))(commits[0]!.args, args));

    serve(encodeBeast2For(ResponseType(MutationsResultType))(variant('success', {
      heard: { begun: HASH, count: 1n }, requestBytes: 1n << 20n, asks: [],
      saves: [variant('conflict', { attempts: 1n, detail: some('delete of "p-7", which the record does not hold') })],
      error: none,
    })));
    const result = await workspaceRecordMutate(BASE, 'r', 'ws', 'plans', 'drop', call, { token: null });
    assert.ok(result.outcome.type === 'conflict', `expected conflict, got ${result.outcome.type}`);
    assert.deepEqual(result.outcome.value.detail, some('delete of "p-7", which the record does not hold'));
  });

  it('refuses a body of another shape — an older server\'s — with the current type\'s error', async () => {
    // A describe from before each mutation carried its `form`.
    const PreFormSignature = StructType({
      name: StringType,
      mutations: ArrayType(StructType({ name: StringType, argTypes: ArrayType(EastTypeType) })),
    });
    const body = encodeBeast2For(ResponseType(PreFormSignature))(variant('success', {
      name: 'plans', mutations: [{ name: 'seed', argTypes: [] }],
    }));
    let current: string | undefined;
    try {
      decodeBeast2For(ResponseType(RecordSignatureType))(body);
    } catch (err) {
      current = (err as Error).message;
    }
    assert.ok(current !== undefined, 'the current type refuses the body');

    serve(body);
    await assert.rejects(workspaceRecordDescribe(BASE, 'r', 'ws', 'plans', { token: null }), { message: current });
  });
});

/** Encode a BEAST2 success response for {@link RecordLoadAnswerType}. */
function loadSuccess(answer: RecordLoadAnswer): globalThis.Response {
  const body = encodeBeast2For(ResponseType(RecordLoadAnswerType))(variant('success', answer));
  return new Response(body, { status: 200, headers: { 'Content-Type': BEAST2_CONTENT_TYPE } });
}

/** Encode a BEAST2 error response for {@link RecordLoadAnswerType}. */
function loadError(error: ApiErrorValue): globalThis.Response {
  const body = encodeBeast2For(ResponseType(RecordLoadAnswerType))(variant('error', error));
  return new Response(body, { status: 200, headers: { 'Content-Type': BEAST2_CONTENT_TYPE } });
}

const LOAD_REQ = { deliveryHash: HASH, actor: none, force: false, verbose: false };
const QUEUED: RecordLoadState = variant('queued', null);
const RUNNING: RecordLoadState = variant('running', null);
const CANCELLED: RecordLoadState = variant('cancelled', { by: none });
const LOAD_ID = '01950000-0000-7000-8000-000000000001';
const ALT_LOAD_ID = '01950000-0000-7000-8000-000000000002';

/** Wait until `arr.length >= count` or throw on timeout. */
async function waitCount(arr: readonly unknown[], count: number, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (arr.length < count) {
    if (Date.now() >= deadline) {
      throw new Error(`timed out waiting for count ${count} (got ${arr.length})`);
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('workspaceRecordLoad abort/cancel handling', () => {
  it('keeps the mutating start POST unabortable, rejects promptly on abort, and cancels by pre-minted id', async () => {
    let releaseStart!: () => void;
    const startGate = new Promise<void>((r) => { releaseStart = r; });
    const seen: Array<{ method: string; path: string; hasSignal: boolean; keepalive: boolean }> = [];

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      seen.push({
        method,
        path: url.pathname,
        hasSignal: init?.signal !== undefined && init.signal !== null,
        keepalive: init?.keepalive === true,
      });
      if (method === 'POST' && url.pathname.endsWith('/sources/erp/loads')) {
        await startGate;
        return loadSuccess({ id: LOAD_ID, state: CANCELLED });
      }
      if (method === 'POST' && url.pathname.endsWith(`/loads/${LOAD_ID}/cancel`)) {
        return loadSuccess({ id: LOAD_ID, state: CANCELLED });
      }
      throw new Error(`unexpected request: ${method} ${url.pathname}`);
    };

    const ac = new AbortController();
    const loading = workspaceRecordLoad(
      BASE, 'r', 'ws', 'orders', 'erp', LOAD_REQ,
      { token: null, fetch: mockFetch, signal: ac.signal },
      { id: LOAD_ID, pollWaitMs: 10_000 },
    );

    await waitCount(seen, 1);
    assert.equal(seen[0]!.hasSignal, false, 'start POST must not be aborted locally by caller signal');

    ac.abort(new Error('caller-abort'));
    await assert.rejects(loading, { message: 'caller-abort' });
    assert.equal(seen.length, 2, 'first cancel should complete before abort rejection');
    assert.equal(seen[1]!.path, `/api/repos/r/workspaces/ws/records/orders/loads/${LOAD_ID}/cancel`);
    assert.equal(seen[1]!.keepalive, true);

    releaseStart();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(seen.length, 2, 'terminal start settlement must not send a duplicate cancel');
  });

  it('retries cancel on execution_not_found while start POST is still in flight', async () => {
    let releaseStart!: () => void;
    const startGate = new Promise<void>((r) => { releaseStart = r; });
    let cancelCalls = 0;
    const cancelPaths: string[] = [];

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      if (method === 'POST' && url.pathname.endsWith('/sources/erp/loads')) {
        await startGate;
        return loadSuccess({ id: LOAD_ID, state: CANCELLED });
      }
      if (method === 'POST' && url.pathname.endsWith('/cancel')) {
        cancelCalls++;
        cancelPaths.push(url.pathname);
        if (cancelCalls === 1) {
          // Simulate abort racing ahead of recordLoadSubmit committing the job.
          return loadError(variant('execution_not_found', { task: LOAD_ID }));
        }
        return loadSuccess({ id: LOAD_ID, state: CANCELLED });
      }
      throw new Error(`unexpected request: ${method} ${url.pathname}`);
    };

    const ac = new AbortController();
    const loading = workspaceRecordLoad(
      BASE, 'r', 'ws', 'orders', 'erp', LOAD_REQ,
      { token: null, fetch: mockFetch, signal: ac.signal },
      { id: LOAD_ID, pollWaitMs: 10_000 },
    );
    await new Promise((r) => setTimeout(r, 15));

    ac.abort(new Error('race-abort'));
    await assert.rejects(loading, { message: 'race-abort' });
    assert.equal(cancelCalls, 1, 'first cancel got execution_not_found');

    // Without opening startGate, the background retry must fire and cancel the load.
    await waitCount(cancelPaths, 2);
    assert.equal(cancelCalls, 2);
    assert.equal(cancelPaths[1], `/api/repos/r/workspaces/ws/records/orders/loads/${LOAD_ID}/cancel`);

    releaseStart();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(cancelCalls, 2);
  });

  it('falls back to cancelling via start settlement when start resolves non-terminal after 404 cancel', async () => {
    let releaseStart!: () => void;
    const startGate = new Promise<void>((r) => { releaseStart = r; });
    const cancelPaths: string[] = [];

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      if (method === 'POST' && url.pathname.endsWith('/sources/erp/loads')) {
        // Mirror real fetch: reject if a signal was mistakenly forwarded to start.
        await new Promise<void>((resolve, reject) => {
          if (init?.signal?.aborted) {
            reject(init.signal.reason);
            return;
          }
          const onAbort = (): void => reject(init!.signal!.reason);
          init?.signal?.addEventListener('abort', onAbort, { once: true });
          void startGate.then(() => {
            init?.signal?.removeEventListener('abort', onAbort);
            resolve();
          });
        });
        // Server returned a non-terminal state (and even a different id) after cold start.
        return loadSuccess({ id: ALT_LOAD_ID, state: RUNNING });
      }
      if (method === 'POST' && url.pathname.endsWith('/cancel')) {
        cancelPaths.push(url.pathname);
        if (url.pathname.endsWith(`/loads/${LOAD_ID}/cancel`)) {
          return loadError(variant('execution_not_found', { task: LOAD_ID }));
        }
        return loadSuccess({ id: ALT_LOAD_ID, state: CANCELLED });
      }
      throw new Error(`unexpected request: ${method} ${url.pathname}`);
    };

    const ac = new AbortController();
    const loading = workspaceRecordLoad(
      BASE, 'r', 'ws', 'orders', 'erp', LOAD_REQ,
      { token: null, fetch: mockFetch, signal: ac.signal },
      { id: LOAD_ID, pollWaitMs: 10_000 },
    );
    await new Promise((r) => setTimeout(r, 15));

    ac.abort(new Error('cold-start-abort'));
    await assert.rejects(loading, { message: 'cold-start-abort' });
    assert.equal(cancelPaths.length, 1);

    // Resolve start before the 100ms retry fires -> starting.then backstop cancels ALT_LOAD_ID.
    releaseStart();
    await waitCount(cancelPaths, 2);
    assert.deepEqual(cancelPaths, [
      `/api/repos/r/workspaces/ws/records/orders/loads/${LOAD_ID}/cancel`,
      `/api/repos/r/workspaces/ws/records/orders/loads/${ALT_LOAD_ID}/cancel`,
    ]);
  });

  it('stops cancel retries immediately when start POST rejects after abort', async () => {
    let failStart!: (err: Error) => void;
    const startGate = new Promise<never>((_resolve, reject) => { failStart = reject; });
    let cancelCalls = 0;

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      if (method === 'POST' && url.pathname.endsWith('/sources/erp/loads')) {
        return startGate;
      }
      if (method === 'POST' && url.pathname.endsWith('/cancel')) {
        cancelCalls++;
        return loadError(variant('execution_not_found', { task: LOAD_ID }));
      }
      throw new Error(`unexpected request: ${method} ${url.pathname}`);
    };

    const ac = new AbortController();
    const loading = workspaceRecordLoad(
      BASE, 'r', 'ws', 'orders', 'erp', LOAD_REQ,
      { token: null, fetch: mockFetch, signal: ac.signal, retry: { attempts: 1 } },
      { id: LOAD_ID, pollWaitMs: 10_000 },
    );
    await new Promise((r) => setTimeout(r, 15));

    ac.abort(new Error('abort-before-failure'));
    await assert.rejects(loading, { message: 'abort-before-failure' });
    assert.equal(cancelCalls, 1);

    failStart(new Error('network down'));
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(cancelCalls, 1, 'no retry should fire once start POST has rejected');
  });

  it('aborts the read-only status long-poll and cancels the load when signal aborts after start', async () => {
    let statusAborted = false;
    const seen: string[] = [];

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      seen.push(`${method} ${url.pathname}`);
      if (method === 'POST' && url.pathname.endsWith('/sources/erp/loads')) {
        return loadSuccess({ id: LOAD_ID, state: QUEUED });
      }
      if (method === 'GET' && url.pathname.endsWith(`/loads/${LOAD_ID}/status`)) {
        return new Promise<globalThis.Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            statusAborted = true;
            reject(init.signal!.reason);
          }, { once: true });
        });
      }
      if (method === 'POST' && url.pathname.endsWith(`/loads/${LOAD_ID}/cancel`)) {
        return loadSuccess({ id: LOAD_ID, state: CANCELLED });
      }
      throw new Error(`unexpected request: ${method} ${url.pathname}`);
    };

    const ac = new AbortController();
    const loading = workspaceRecordLoad(
      BASE, 'r', 'ws', 'orders', 'erp', LOAD_REQ,
      { token: null, fetch: mockFetch, signal: ac.signal },
      { id: LOAD_ID, pollWaitMs: 10_000 },
    );

    await waitCount(seen, 2);
    ac.abort(new Error('poll-abort'));
    await assert.rejects(loading, { message: 'poll-abort' });
    assert.equal(statusAborted, true, 'read-only status GET must receive and abort on caller signal');
    assert.deepEqual(seen, [
      'POST /api/repos/r/workspaces/ws/records/orders/sources/erp/loads',
      `GET /api/repos/r/workspaces/ws/records/orders/loads/${LOAD_ID}/status`,
      `POST /api/repos/r/workspaces/ws/records/orders/loads/${LOAD_ID}/cancel`,
    ]);
  });
});
