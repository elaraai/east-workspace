/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { rackBodyLimit } from './body-limit.js';

it('bounds actual request bytes before decoding, regardless of Content-Length', async () => {
    const app = new Hono();
    let decoded = 0;
    app.use('*', rackBodyLimit(4));
    app.post('/', async c => { decoded++; return c.text(await c.req.text()); });
    const ok = await app.request('/', { method: 'POST', body: 'four' });
    assert.equal(await ok.text(), 'four');
    for (const headers of [new Headers(), new Headers({ 'content-length': '1' })]) {
        const rejected = await app.request('/', { method: 'POST', body: 'too large', headers });
        assert.equal(rejected.status, 413);
    }
    assert.equal(decoded, 1);
});

it('times out stalled bodies and cancels their streams', async () => {
    const app = new Hono();
    app.use('*', rackBodyLimit(4, 10));
    app.post('/', c => c.text('unexpected'));
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({ cancel() { cancelled = true; } });
    const request = new Request('http://localhost/', { method: 'POST', body, duplex: 'half' } as RequestInit);
    assert.equal((await app.request(request)).status, 408);
    assert.ok(cancelled);
});

/** The refusal the limit answered: its status, and its JSON. */
async function refusalOf(response: Response): Promise<[number, unknown]> {
    return [response.status, await response.json()];
}

const TOO_LARGE = [413, { error: { code: 'too-large', message: 'Rack request body too large' } }];

for (const [hostReading, read] of [['arrayBuffer()', 'arrayBuffer'], ['blob()', 'blob']] as const) {
    it(`measures a body a host's middleware read through Hono with ${hostReading}, and refuses it past the bound in the same words`, async () => {
        const app = new Hono();
        app.use('*', async (c, next) => { await c.req[read](); await next(); });
        app.use('*', rackBodyLimit(4));
        app.post('/', async c => c.text(await c.req.text()));
        const ok = await app.request('/', { method: 'POST', body: 'four' });
        assert.equal(ok.status, 200);
        assert.equal(await ok.text(), 'four');
        assert.deepEqual(await refusalOf(await app.request('/', { method: 'POST', body: 'too large' })), TOO_LARGE);
    });
}

it('refuses, as a body it could not receive, one a middleware read from the raw request, leaving no copy', async () => {
    const app = new Hono();
    app.use('*', async (c, next) => { await c.req.raw.arrayBuffer(); await next(); });
    app.use('*', rackBodyLimit(4));
    app.post('/', c => c.text('unexpected'));
    assert.deepEqual(await refusalOf(await app.request('/', { method: 'POST', body: 'four' })),
        [400, { error: { code: 'invalid-request', message: 'Rack request body could not be received' } }]);
});

it('stops reading an unread body at the first chunk past the bound', async () => {
    const app = new Hono();
    app.use('*', rackBodyLimit(8));
    app.post('/', c => c.text('unexpected'));
    // A body that never ends: four bytes at each pull
    let pulls = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
        pull(controller) { pulls++; controller.enqueue(new Uint8Array(4)); },
        cancel() { cancelled = true; },
    }, { highWaterMark: 0 });
    const request = new Request('http://localhost/', { method: 'POST', body, duplex: 'half' } as RequestInit);
    assert.deepEqual(await refusalOf(await app.request(request)), TOO_LARGE);
    assert.ok(pulls <= 4, `${pulls} pulls of a body bounded at two`);
    assert.ok(cancelled);
});
