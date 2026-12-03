/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Tests for the HTTP retry layer in http.ts.
 *
 * The client is the shared HTTP layer used by the compliance suite, the e3 CLI,
 * and the cloud. A single transient failure (a cold-Lambda dropped socket, or a
 * 429/502/503/504) must not hard-fail a call, but a retry must never double-apply
 * a non-idempotent write nor mask a real 500. These tests pin that contract:
 * which errors/statuses are retried, the idempotency gate, the attempt cap,
 * abort handling, and the backoff/Retry-After policy — and the statuses and
 * codes a caller answers itself, which by default it has none of. A host that answers e3's
 * API itself gives the `fetch` its requests go through: every helper, and
 * every attempt, goes through the given one, called as a plain function. A
 * client of a host's own route reads its refusals with `parseErrorBody`, as
 * the client's own functions do.
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { encodeBeast2For, variant, IntegerType } from '@elaraai/east';
import { BEAST2_CONTENT_TYPE } from '@elaraai/e3-types';
import {
  fetchWithRetry,
  fetchWithAuth,
  fetchWithProgress,
  parseRetryAfter,
  computeBackoffMs,
  isPreConnectNetworkError,
  isRetryableNetworkError,
  get,
  getConditional,
  del,
  post,
  put,
  putEmpty,
  pollRequestOptions,
  ApiError,
  NO_RETRY,
  type RetryOptions,
} from './http.js';
// Through the root entry, as a host reaches it.
import { parseErrorBody } from './index.js';
import { ResponseType } from './types.js';

// Zero-delay policy so the loop tests never actually wait.
const NO_WAIT: RetryOptions = { baseDelayMs: 0, maxDelayMs: 0 };
const URL = 'https://example.test/api/x';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/**
 * Install a fetch mock that runs `steps[i]` for the i-th call (the last step
 * repeats once exhausted, for "persistent failure" tests). Returns a live call
 * counter.
 */
type FetchStep = () => globalThis.Response | Promise<globalThis.Response>;

function mockFetch(steps: FetchStep[]): { calls: number } {
  const state = { calls: 0 };
  globalThis.fetch = (async () => {
    const i = state.calls++;
    return steps[Math.min(i, steps.length - 1)]();
  }) as typeof fetch;
  return state;
}

/** A connection-level fetch failure, the way Node's WHATWG fetch reports it. */
function networkError(): never {
  throw new TypeError('fetch failed');
}

/** An error carrying an errno code on `.cause`, as undici attaches it. */
function networkErrorWithCause(code: string): Error {
  return new TypeError('fetch failed', { cause: Object.assign(new Error('boom'), { code }) });
}

const ok = (): globalThis.Response => new Response('ok', { status: 200 });
const status = (code: number, headers: Record<string, string> = {}): globalThis.Response =>
  new Response(`{"error":{"type":"http"}}`, { status: code, headers });

// ===========================================================================
// fetchWithRetry — thrown network errors
// ===========================================================================

describe('fetchWithRetry: thrown network errors', () => {
  it('retries a thrown "fetch failed" for an idempotent request then resolves', async () => {
    const m = mockFetch([networkError, ok]);
    const res = await fetchWithRetry(URL, {}, { idempotent: true, retry: NO_WAIT });
    assert.equal(res.status, 200);
    assert.equal(m.calls, 2);
  });

  it('retries pre-connect network errors even for a non-idempotent request (request never reached server)', async () => {
    for (const code of ['ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT']) {
      const m = mockFetch([() => Promise.reject(networkErrorWithCause(code)), ok]);
      const res = await fetchWithRetry(URL, { method: 'POST' }, { idempotent: false, retry: NO_WAIT });
      assert.equal(res.status, 200, code);
      assert.equal(m.calls, 2, code);
    }
  });

  it('does NOT retry post-send or ambiguous network failures for a non-idempotent request', async () => {
    const ambiguous: Array<() => Error> = [
      () => networkErrorWithCause('ECONNRESET'),
      () => networkErrorWithCause('ETIMEDOUT'),
      () => networkErrorWithCause('EPIPE'),
      () => networkErrorWithCause('UND_ERR_SOCKET'),
      () => networkErrorWithCause('UND_ERR_HEADERS_TIMEOUT'),
      () => new TypeError('fetch failed'),
      () => new Error('socket hang up'),
    ];
    for (const makeErr of ambiguous) {
      const m = mockFetch([() => Promise.reject(makeErr()), ok]);
      await assert.rejects(
        fetchWithRetry(URL, { method: 'POST' }, { idempotent: false, retry: NO_WAIT }),
      );
      assert.equal(m.calls, 1, `non-idempotent POST must not retry ${makeErr().message}`);
    }
  });

  it('retries ECONNRESET and other post-send network failures when idempotent is true (e.g. POST with Idempotency-Key)', async () => {
    const m = mockFetch([() => Promise.reject(networkErrorWithCause('ECONNRESET')), ok]);
    const res = await fetchWithRetry(URL, { method: 'POST' }, { idempotent: true, retry: NO_WAIT });
    assert.equal(res.status, 200);
    assert.equal(m.calls, 2);
  });

  it('stops after the attempt cap on a persistent network error and rethrows', async () => {
    const m = mockFetch([networkError]);
    await assert.rejects(
      fetchWithRetry(URL, {}, { idempotent: true, retry: { ...NO_WAIT, attempts: 3 } }),
      (err: unknown) => err instanceof TypeError && err.message === 'fetch failed',
    );
    assert.equal(m.calls, 3);
  });

  it('does not retry a non-network thrown error', async () => {
    const m = mockFetch([() => Promise.reject(new Error('programmer bug'))]);
    await assert.rejects(
      fetchWithRetry(URL, {}, { idempotent: true, retry: NO_WAIT }),
      /programmer bug/,
    );
    assert.equal(m.calls, 1);
  });

  it('opts out of retries entirely with attempts: 1', async () => {
    const m = mockFetch([networkError]);
    await assert.rejects(fetchWithRetry(URL, {}, { idempotent: true, retry: { attempts: 1 } }));
    assert.equal(m.calls, 1);
  });

  it('builds the request afresh for every attempt when init is a function (a stream body is spent by one)', async () => {
    const bodies: unknown[] = [];
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      bodies.push(init?.body);
      if (bodies.length === 1) throw new TypeError('fetch failed');
      return new Response('ok', { status: 200 });
    }) as typeof fetch;
    let built = 0;
    const res = await fetchWithRetry(URL, () => {
      built++;
      return { method: 'PUT', body: new ReadableStream<Uint8Array>() };
    }, { idempotent: true, retry: NO_WAIT });
    assert.equal(res.status, 200);
    assert.equal(built, 2);
    assert.notEqual(bodies[0], bodies[1], 'the retry sends a new body, not the spent one');
  });
});

// ===========================================================================
// fetchWithRetry — transient response statuses + idempotency gate
// ===========================================================================

describe('fetchWithRetry: transient statuses', () => {
  for (const code of [429, 502, 503, 504]) {
    it(`retries ${code} for an idempotent request then resolves`, async () => {
      const m = mockFetch([() => Promise.resolve(status(code)), ok]);
      const res = await fetchWithRetry(URL, { method: 'GET' }, { idempotent: true, retry: NO_WAIT });
      assert.equal(res.status, 200);
      assert.equal(m.calls, 2);
    });
  }

  it('does NOT retry a transient status for a non-idempotent request (keyless POST)', async () => {
    const m = mockFetch([() => Promise.resolve(status(503))]);
    const res = await fetchWithRetry(URL, { method: 'POST' }, { idempotent: false, retry: NO_WAIT });
    assert.equal(res.status, 503); // returned as-is for the caller to surface
    assert.equal(m.calls, 1);
  });

  it('does NOT retry a 500 (could mask a real regression)', async () => {
    const m = mockFetch([() => Promise.resolve(status(500))]);
    const res = await fetchWithRetry(URL, { method: 'GET' }, { idempotent: true, retry: NO_WAIT });
    assert.equal(res.status, 500);
    assert.equal(m.calls, 1);
  });

  it('does NOT retry a 4xx other than 429', async () => {
    for (const code of [400, 403, 404, 409, 422]) {
      const m = mockFetch([() => Promise.resolve(status(code))]);
      const res = await fetchWithRetry(URL, { method: 'GET' }, { idempotent: true, retry: NO_WAIT });
      assert.equal(res.status, code);
      assert.equal(m.calls, 1);
    }
  });

  it('stops after the attempt cap on a persistent transient status and returns the last response', async () => {
    const m = mockFetch([() => Promise.resolve(status(503))]);
    const res = await fetchWithRetry(URL, { method: 'GET' }, { idempotent: true, retry: { ...NO_WAIT, attempts: 4 } });
    assert.equal(res.status, 503);
    assert.equal(m.calls, 4);
  });

  it('retries even when draining the discarded transient body rejects (broken cold-start stream)', async () => {
    // A 503 whose body stream cancel() throws must not abort the retry loop.
    const m = mockFetch([
      () => new Response(
        new ReadableStream({
          start(c) { c.enqueue(new Uint8Array([1])); },
          cancel() { throw new Error('cancel boom'); },
        }),
        { status: 503 },
      ),
      ok,
    ]);
    const res = await fetchWithRetry(URL, { method: 'GET' }, { idempotent: true, retry: NO_WAIT });
    assert.equal(res.status, 200);
    assert.equal(m.calls, 2);
  });
});

describe('fetchWithRetry: the statuses and codes a caller answers itself', () => {
  // A batch of key searches answers a timeout itself, by asking less: the
  // host's limit cut it off, and the same request asked again is cut off again.
  /** A 503 whose JSON body names `code`. */
  const refused = (code: string): globalThis.Response =>
    new Response(JSON.stringify({ error: { type: code, message: 'the request took too long' } }), { status: 503 });

  it('retries only the statuses its policy names: one left out is handed back at once', async () => {
    const policy: RetryOptions = { ...NO_WAIT, statuses: [429, 502, 503] };
    const left = mockFetch([() => status(504), ok]);
    const res = await fetchWithRetry(URL, { method: 'POST' }, { idempotent: true, retry: policy });
    assert.equal(res.status, 504);
    assert.equal(left.calls, 1, 'a 504 is the caller\'s');
    const named = mockFetch([() => status(503), ok]);
    assert.equal((await fetchWithRetry(URL, { method: 'POST' }, { idempotent: true, retry: policy })).status, 200);
    assert.equal(named.calls, 2, 'a 503 is retried as it always was');
  });

  it('hands back at once an answer whose code its policy names, its body left for the caller; another code is retried', async () => {
    const policy: RetryOptions = { ...NO_WAIT, handBackCodes: ['timed_out'] };
    const timedOut = mockFetch([() => refused('timed_out'), ok]);
    const res = await fetchWithRetry(URL, { method: 'POST' }, { idempotent: true, retry: policy });
    assert.equal(timedOut.calls, 1);
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: { type: 'timed_out', message: 'the request took too long' } }, 'its body unread');
    const other = mockFetch([() => refused('service_unavailable')]);
    assert.equal((await fetchWithRetry(URL, { method: 'POST' }, { idempotent: true, retry: policy })).status, 503);
    assert.equal(other.calls, 4, 'another 503 is given every attempt the policy has');
    const unnamed = mockFetch([() => status(503, {}), ok]);
    assert.equal((await fetchWithRetry(URL, { method: 'POST' }, { idempotent: true, retry: policy })).status, 200);
    assert.equal(unnamed.calls, 2);
  });

  it('by default retries a 503 whatever its code, and a 504, as it always has', async () => {
    const timedOut = mockFetch([() => refused('timed_out')]);
    assert.equal((await fetchWithRetry(URL, { method: 'POST' }, { idempotent: true, retry: NO_WAIT })).status, 503);
    assert.equal(timedOut.calls, 4);
    const gateway = mockFetch([() => status(504)]);
    assert.equal((await fetchWithRetry(URL, { method: 'POST' }, { idempotent: true, retry: NO_WAIT })).status, 504);
    assert.equal(gateway.calls, 4);
  });

  it('a client function throws the answer handed back as its refusal', async () => {
    const m = mockFetch([() => refused('timed_out'), ok]);
    await assert.rejects(get(URL, '/x', IntegerType, { token: null, retry: { ...NO_WAIT, handBackCodes: ['timed_out'] } }),
      (err: unknown) => err instanceof ApiError && err.code === 'timed_out');
    assert.equal(m.calls, 1);
  });
});

describe('fetchWithRetry: Retry-After wiring', () => {
  it('reads the Retry-After header and lets it drive the backoff delay (end-to-end)', async (t) => {
    // baseDelayMs:0 means a working wiring waits 50ms (the header), while a
    // regression that ignored/misread the header would back off ~0ms. The
    // clock moves only as the test moves it, a millisecond at a time, until
    // the retry goes out.
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
    const m = mockFetch([() => status(503, { 'retry-after': '0.05' }), ok]);
    const retrying = fetchWithRetry(URL, { method: 'GET' }, { idempotent: true, retry: { baseDelayMs: 0, maxDelayMs: 10_000 } });
    await settle();
    let waited = 0;
    while (m.calls < 2 && waited < 10_000) {
      t.mock.timers.tick(1);
      waited++;
      await settle();
    }
    const res = await retrying;
    assert.equal(res.status, 200);
    assert.equal(m.calls, 2);
    assert.equal(waited, 50, 'the Retry-After (50ms) drove the delay');
  });

  it('waits a Retry-After past the backoff cap by default: the repository gate\'s 5 s', async (t) => {
    // e3-api-server's gate answers 503 `repository_upgrade_pending` with
    // `Retry-After: 5` while an upgrade waits. The default policy's own backoff
    // is capped at 2 s; the server's hint is waited for as it asks.
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
    const m = mockFetch([() => status(503, { 'retry-after': '5' }), ok]);
    const retrying = fetchWithRetry(URL, { method: 'GET' }, { idempotent: true });
    await settle();
    t.mock.timers.tick(4_999);
    await settle();
    assert.equal(m.calls, 1, 'not asked again before the server said');
    t.mock.timers.tick(1);
    await settle();
    assert.equal(m.calls, 2, 'asked again once the server said');
    assert.equal((await retrying).status, 200);
  });
});

// ===========================================================================
// fetchWithRetry — AbortSignal
// ===========================================================================

describe('fetchWithRetry: AbortSignal', () => {
  it('throws on a pre-aborted signal without calling fetch', async () => {
    const m = mockFetch([ok]);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(fetchWithRetry(URL, { signal: controller.signal }, { idempotent: true, retry: NO_WAIT }));
    assert.equal(m.calls, 0);
  });

  it('stops retrying when the signal aborts during backoff', async () => {
    const controller = new AbortController();
    // First attempt aborts the controller, then throws a retryable error; the
    // backoff sleep must observe the abort and reject instead of retrying.
    const m = mockFetch([() => { controller.abort(); return Promise.reject(new TypeError('fetch failed')); }]);
    await assert.rejects(
      fetchWithRetry(URL, { signal: controller.signal }, { idempotent: true, retry: { baseDelayMs: 10_000, maxDelayMs: 10_000 } }),
    );
    assert.equal(m.calls, 1);
  });

  it('propagates RequestOptions.signal through fetchWithAuth and cancels backoff sleep', async () => {
    const controller = new AbortController();
    const seenSignals: (AbortSignal | null | undefined)[] = [];
    const customFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      seenSignals.push(init?.signal);
      // Respond with 503 + long Retry-After; abort right after so sleep must reject immediately.
      queueMicrotask(() => controller.abort(new DOMException('cancelled', 'AbortError')));
      return status(503, { 'retry-after': '60' });
    }) as typeof fetch;
    await assert.rejects(
      fetchWithAuth(URL, { method: 'GET' }, {
        token: 'tok',
        fetch: customFetch,
        signal: controller.signal,
        retry: { attempts: 4, baseDelayMs: 10_000, maxDelayMs: 10_000 },
      }),
    );
    assert.equal(seenSignals.length, 1);
    assert.ok(seenSignals[0] !== undefined && seenSignals[0] !== null);
  });

  it('keeps combined init.signal + RequestOptions.signal wired after response headers resolve (body streaming abort)', async () => {
    const reqCtrl = new AbortController();
    const optCtrl = new AbortController();
    let passedSignal: AbortSignal | null | undefined;
    const customFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      passedSignal = init?.signal;
      return ok();
    }) as typeof fetch;
    const res = await fetchWithAuth(URL, { method: 'GET', signal: reqCtrl.signal }, {
      token: 'tok',
      fetch: customFetch,
      signal: optCtrl.signal,
    });
    assert.equal(res.status, 200);
    assert.ok(passedSignal !== undefined && passedSignal !== null);
    assert.equal(passedSignal.aborted, false);
    // Aborting options.signal AFTER headers resolve must still abort the signal bound to the response body.
    optCtrl.abort(new DOMException('body cancelled', 'AbortError'));
    assert.equal(passedSignal.aborted, true);
  });
});

describe('fetchWithAuth: Headers instance preservation', () => {
  it('preserves Headers instances and tuple headers while adding Authorization', async () => {
    const captured: Headers[] = [];
    const customFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      captured.push(new Headers(init?.headers));
      return ok();
    }) as typeof fetch;

    const h1 = new Headers({ 'Accept': BEAST2_CONTENT_TYPE, 'X-Custom': 'val1' });
    await fetchWithAuth(URL, { method: 'GET', headers: h1 }, { token: 'secret', fetch: customFetch });
    assert.equal(captured[0]!.get('accept'), BEAST2_CONTENT_TYPE);
    assert.equal(captured[0]!.get('x-custom'), 'val1');
    assert.equal(captured[0]!.get('authorization'), 'Bearer secret');

    await fetchWithAuth(URL, { method: 'GET', headers: [['X-Tuple', 'val2']] }, { token: 'secret2', fetch: customFetch });
    assert.equal(captured[1]!.get('x-tuple'), 'val2');
    assert.equal(captured[1]!.get('authorization'), 'Bearer secret2');
  });
});

// ===========================================================================
// Idempotency wiring through the BEAST2 helpers (get / del / post)
// ===========================================================================

describe('helper idempotency wiring', () => {
  it('get retries a network error then decodes the success body', async () => {
    const body = encodeBeast2For(ResponseType(IntegerType))(variant('success', 42n));
    const m = mockFetch([
      networkError,
      () => Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': BEAST2_CONTENT_TYPE } })),
    ]);
    const result = await get(URL, '/x', IntegerType, { token: null, retry: NO_WAIT });
    assert.equal(result, 42n);
    assert.equal(m.calls, 2);
  });

  it('del (idempotent) retries a transient 503 up to the cap, then surfaces ApiError', async () => {
    const m = mockFetch([() => Promise.resolve(status(503))]);
    await assert.rejects(
      del(URL, '/x', IntegerType, { token: null, retry: { ...NO_WAIT, attempts: 3 } }),
      ApiError,
    );
    assert.equal(m.calls, 3); // idempotent DELETE retried
  });

  it('keyless POST does NOT retry a transient 503 — surfaces ApiError immediately', async () => {
    const m = mockFetch([() => Promise.resolve(status(503))]);
    await assert.rejects(
      post(URL, '/x', 1n, IntegerType, IntegerType, { token: null, retry: { ...NO_WAIT, attempts: 3 } }),
      ApiError,
    );
    assert.equal(m.calls, 1); // non-idempotent, no key → no retry
  });

  it('POST carrying an Idempotency-Key DOES retry a transient 503', async () => {
    const m = mockFetch([() => Promise.resolve(status(503))]);
    await assert.rejects(
      post(URL, '/x', 1n, IntegerType, IntegerType, { token: null, retry: { ...NO_WAIT, attempts: 3 } }, { 'Idempotency-Key': 'k1' }),
      ApiError,
    );
    assert.equal(m.calls, 3); // key makes the retry safe
  });
});

// ===========================================================================
// Conditional GET, and a poll's one attempt
// ===========================================================================

describe('getConditional', () => {
  const answer = (etag: string): globalThis.Response => new Response(
    encodeBeast2For(ResponseType(IntegerType))(variant('success', 42n)),
    { status: 200, headers: { 'Content-Type': BEAST2_CONTENT_TYPE, ETag: etag } },
  );

  it('asks with the tag it holds, and decodes an answer with the tag it carries', async () => {
    const sent: (string | null)[] = [];
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      sent.push(new Headers(init?.headers).get('if-none-match'));
      return answer('"two"');
    }) as typeof fetch;
    assert.deepEqual(await getConditional(URL, '/x', IntegerType, null, { token: null }), { value: 42n, etag: '"two"' });
    assert.deepEqual(await getConditional(URL, '/x', IntegerType, '"one"', { token: 'tok' }), { value: 42n, etag: '"two"' });
    assert.deepEqual(sent, [null, '"one"'], 'no tag for a first ask, then the one held');
  });

  it('answers null to a 304, reading no body', async () => {
    const m = mockFetch([() => new Response(null, { status: 304, headers: { ETag: '"one"' } })]);
    assert.equal(await getConditional(URL, '/x', IntegerType, '"one"', { token: null }), null);
    assert.equal(m.calls, 1);
  });

  it('answers an answer with no tag as one, whose next ask is unconditional', async () => {
    mockFetch([() => new Response(
      encodeBeast2For(ResponseType(IntegerType))(variant('success', 42n)),
      { status: 200, headers: { 'Content-Type': BEAST2_CONTENT_TYPE } },
    )]);
    assert.deepEqual(await getConditional(URL, '/x', IntegerType, '"one"', { token: null }), { value: 42n, etag: null });
  });

  it('throws the error an answer carries, and retries a network error as get does', async () => {
    mockFetch([() => new Response(
      encodeBeast2For(ResponseType(IntegerType))(variant('error', variant('workspace_not_found', { workspace: 'ws' }))),
      { status: 200, headers: { 'Content-Type': BEAST2_CONTENT_TYPE } },
    )]);
    await assert.rejects(getConditional(URL, '/x', IntegerType, null, { token: null }),
      (err: unknown) => err instanceof ApiError && err.code === 'workspace_not_found');
    const m = mockFetch([networkError, () => answer('"one"')]);
    assert.deepEqual(await getConditional(URL, '/x', IntegerType, null, { token: null, retry: NO_WAIT }), { value: 42n, etag: '"one"' });
    assert.equal(m.calls, 2);
  });
});

describe('pollRequestOptions', () => {
  it('gives a poll one attempt unless its caller set a policy, which it keeps', () => {
    assert.deepEqual(pollRequestOptions({ token: 'tok' }), { token: 'tok', retry: NO_RETRY });
    const own = { token: null, retry: { attempts: 2 } };
    assert.equal(pollRequestOptions(own), own);
  });

  it('makes a poll\'s request once: a network error is the poll\'s, and its next poll its retry', async () => {
    const m = mockFetch([networkError, ok]);
    await assert.rejects(get(URL, '/x', IntegerType, pollRequestOptions({ token: null })), /fetch failed/);
    assert.equal(m.calls, 1);
    const transient = mockFetch([() => status(503), ok]);
    await assert.rejects(getConditional(URL, '/x', IntegerType, null, pollRequestOptions({ token: null })), ApiError);
    assert.equal(transient.calls, 1);
  });

  it('a download takes the caller\'s policy too', async () => {
    const m = mockFetch([networkError, ok]);
    await assert.rejects(fetchWithProgress(URL, undefined, undefined, undefined, NO_RETRY), /fetch failed/);
    assert.equal(m.calls, 1);
    const retried = mockFetch([networkError, () => new Response('ok', { status: 200 })]);
    assert.deepEqual(await fetchWithProgress(URL, undefined, undefined, undefined, NO_WAIT), new TextEncoder().encode('ok'));
    assert.equal(retried.calls, 2);
  });
});

// ===========================================================================
// A given fetch (RequestOptions.fetch)
// ===========================================================================

describe('a given fetch', () => {
  /** A global fetch that fails any request that reaches it. */
  function refuseGlobalFetch(): void {
    globalThis.fetch = (async (input: string | URL | Request) => {
      throw new Error(`the global fetch was called for ${String(input)}`);
    }) as typeof fetch;
  }

  /** A BEAST2 success answer carrying 42. */
  const answer = (): globalThis.Response => new Response(
    encodeBeast2For(ResponseType(IntegerType))(variant('success', 42n)),
    { status: 200, headers: { 'Content-Type': BEAST2_CONTENT_TYPE } },
  );

  it('takes every attempt of a request, and the global fetch none', async () => {
    refuseGlobalFetch();
    let calls = 0;
    const given = (async () => (++calls === 1 ? networkError() : ok())) as typeof fetch;
    const res = await fetchWithRetry(URL, {}, { idempotent: true, retry: NO_WAIT, fetch: given });
    assert.equal(res.status, 200);
    assert.equal(calls, 2, 'the retry went through the given fetch too');
  });

  it('takes the requests of every helper', async () => {
    refuseGlobalFetch();
    const methods: string[] = [];
    const given = (async (_input: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method ?? 'GET');
      return answer();
    }) as typeof fetch;
    const options = { token: 'tok', fetch: given };
    assert.equal(await get(URL, '/x', IntegerType, options), 42n);
    assert.equal(await post(URL, '/x', 1n, IntegerType, IntegerType, options), 42n);
    assert.equal(await put(URL, '/x', 1n, IntegerType, IntegerType, options), 42n);
    assert.equal(await del(URL, '/x', IntegerType, options), 42n);
    assert.equal(await putEmpty(URL, '/x', IntegerType, options), 42n);
    assert.equal((await fetchWithAuth(URL, { method: 'GET' }, options)).status, 200);
    assert.deepEqual(methods, ['GET', 'POST', 'PUT', 'DELETE', 'PUT', 'GET']);
  });

  it('is called as a plain function, never as a method of the options', async () => {
    refuseGlobalFetch();
    // A browser's fetch refuses to run with another object as its `this`.
    const receivers: unknown[] = [];
    const given = function (this: unknown) {
      receivers.push(this);
      return Promise.resolve(answer());
    } as unknown as typeof fetch;
    assert.equal(await get(URL, '/x', IntegerType, { token: null, fetch: given }), 42n);
    assert.deepEqual(receivers, [undefined]);
  });

  it('takes a download, with its progress', async () => {
    refuseGlobalFetch();
    const bytes = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
    const given = (async () => new Response(new Blob([bytes]).stream(), {
      status: 200,
      headers: { 'Content-Length': String(bytes.length) },
    })) as typeof fetch;
    const heard: number[] = [];
    const downloaded = await fetchWithProgress(URL, (done) => heard.push(done), undefined, given);
    assert.deepEqual(downloaded, bytes);
    assert.equal(heard.at(-1), bytes.length);
  });
});

// ===========================================================================
// Pure policy: isRetryableNetworkError / parseRetryAfter / computeBackoffMs
// ===========================================================================

describe('isRetryableNetworkError', () => {
  it('treats "fetch failed" as retryable', () => {
    assert.equal(isRetryableNetworkError(new TypeError('fetch failed')), true);
  });
  it('treats "socket hang up" as retryable', () => {
    assert.equal(isRetryableNetworkError(new Error('socket hang up')), true);
  });
  it('treats a retryable errno code (direct or on .cause) as retryable', () => {
    assert.equal(isRetryableNetworkError(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })), true);
    assert.equal(isRetryableNetworkError(networkErrorWithCause('EAI_AGAIN')), true);
  });
  it('treats a plain error as non-retryable', () => {
    assert.equal(isRetryableNetworkError(new Error('boom')), false);
  });
  it('never treats an AbortError as retryable', () => {
    const e = new Error('aborted');
    e.name = 'AbortError';
    assert.equal(isRetryableNetworkError(e), false);
    assert.equal(isPreConnectNetworkError(e), false);
  });
  it('distinguishes pre-connect errors from post-send/ambiguous errors', () => {
    assert.equal(isPreConnectNetworkError(networkErrorWithCause('ECONNREFUSED')), true);
    assert.equal(isPreConnectNetworkError(networkErrorWithCause('EAI_AGAIN')), true);
    assert.equal(isPreConnectNetworkError(networkErrorWithCause('ENOTFOUND')), true);
    assert.equal(isPreConnectNetworkError(networkErrorWithCause('UND_ERR_CONNECT_TIMEOUT')), true);
    assert.equal(isPreConnectNetworkError(networkErrorWithCause('ECONNRESET')), false);
    assert.equal(isPreConnectNetworkError(networkErrorWithCause('ETIMEDOUT')), false);
    assert.equal(isPreConnectNetworkError(networkErrorWithCause('UND_ERR_HEADERS_TIMEOUT')), false);
    assert.equal(isPreConnectNetworkError(new TypeError('fetch failed')), false);
  });
});

describe('parseRetryAfter', () => {
  const now = Date.parse('2020-01-01T00:00:00Z');
  it('parses the delta-seconds form to milliseconds', () => {
    assert.equal(parseRetryAfter('2', now), 2000);
    assert.equal(parseRetryAfter('0', now), 0);
  });
  it('parses the HTTP-date form relative to now', () => {
    const when = new Date(now + 5000).toUTCString();
    assert.equal(parseRetryAfter(when, now), 5000);
  });
  it('returns undefined for an absent or unparseable header', () => {
    assert.equal(parseRetryAfter(null, now), undefined);
    assert.equal(parseRetryAfter('  ', now), undefined);
    assert.equal(parseRetryAfter('soon', now), undefined);
  });
});

describe('computeBackoffMs', () => {
  const cfg = { attempts: 4, baseDelayMs: 100, maxDelayMs: 2000, maxRetryAfterMs: 30_000 };
  it('honours a Retry-After hint past the backoff cap, up to maxRetryAfterMs', () => {
    assert.equal(computeBackoffMs(0, cfg, 1500), 1500);
    assert.equal(computeBackoffMs(0, cfg, 5000), 5000); // past maxDelayMs, as the server asked
    assert.equal(computeBackoffMs(0, cfg, 60_000), 30_000); // capped at maxRetryAfterMs
  });
  it('applies full jitter within [0, exponential ceiling]', () => {
    // attempt 2 → ceiling = min(2000, 100·2^2) = 400.
    assert.equal(computeBackoffMs(2, cfg, undefined, () => 1), 400);
    assert.equal(computeBackoffMs(2, cfg, undefined, () => 0), 0);
    assert.equal(computeBackoffMs(2, cfg, undefined, () => 0.5), 200);
  });
  it('caps the exponential ceiling at maxDelayMs', () => {
    assert.equal(computeBackoffMs(10, cfg, undefined, () => 1), 2000);
  });
});

describe('parseErrorBody', () => {
  it('reads an error answer as the ApiError every client function throws', () => {
    const cases: Array<[body: string, fallback: string, expected: { code: string; details: unknown }]> = [
      // What a route that answers JSON, and the repository gate, refuse with.
      [JSON.stringify({ error: { type: 'repository_upgrade_pending', message: 'retry once it has' } }), 'http_503',
        { code: 'repository_upgrade_pending', details: 'retry once it has' }],
      [JSON.stringify({ message: 'no such route' }), 'http_404', { code: 'http_404', details: 'no such route' }],
      ['Bad Gateway', 'http_502', { code: 'http_502', details: 'Bad Gateway' }],
      ['', 'http_500', { code: 'http_500', details: undefined }],
    ];
    for (const [body, fallback, expected] of cases) {
      const error = parseErrorBody(body, fallback);
      assert.ok(error instanceof ApiError, body);
      assert.deepEqual({ code: error.code, details: error.details }, expected, body);
    }
  });

  it('carries the answer\'s status where its reader names one: a gateway\'s 504 names no code', () => {
    const timedOut = parseErrorBody(JSON.stringify({ error: { type: 'timed_out', message: 'too long' } }), 'http_503', 503);
    assert.deepEqual({ code: timedOut.code, status: timedOut.status }, { code: 'timed_out', status: 503 });
    const gateway = parseErrorBody(JSON.stringify({ message: 'Endpoint request timed out' }), 'http_504', 504);
    assert.deepEqual({ code: gateway.code, status: gateway.status }, { code: 'http_504', status: 504 });
    assert.equal(parseErrorBody('Gateway Timeout', 'http_504', 504).status, 504);
    assert.equal(parseErrorBody('Gateway Timeout', 'http_504').status, undefined, 'none named, none carried');
  });
});
