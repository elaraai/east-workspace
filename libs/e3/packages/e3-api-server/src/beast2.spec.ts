/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A route's BEAST2 body behind a host's middleware: a host mounts the routes
 * behind middleware of its own, some of which reads the body before the route
 * does, through Hono or from a clone of the raw request. The route decodes the
 * body whichever way the host read it, and refuses one that is not BEAST2 as
 * it refuses it with no middleware ahead of it.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Hono, type MiddlewareHandler } from 'hono';
import { IntegerType, decodeBeast2For, encodeBeast2For, equalFor, none, variant } from '@elaraai/east';
import { InMemoryTransferBackend, MockTaskRunner } from '@elaraai/e3-core';
import { InMemoryStorage } from '@elaraai/e3-core/test';
import { BEAST2_CONTENT_TYPE } from '@elaraai/e3-types';
import { decodeBody, sendError, sendSuccess } from './beast2.js';
import { createWorkspaceRoutes } from './routes/workspaces.js';
import { ResponseType, WorkspaceCreateRequestType, WorkspaceInfoType } from './types.js';

const sameAnswer = equalFor(ResponseType(IntegerType));
const decodeAnswer = decodeBeast2For(ResponseType(IntegerType));

/** How a host's middleware reads the body ahead of the route, by name. */
const HOST_READS: Record<string, MiddlewareHandler> = {
  'no middleware': async (_c, next) => { await next(); },
  'a middleware that reads it through Hono': async (c, next) => { await c.req.arrayBuffer(); await next(); },
  'a middleware that reads it through Hono as a blob': async (c, next) => { await c.req.blob(); await next(); },
  'a middleware that reads a clone of the raw request': async (c, next) => { await c.req.raw.clone().arrayBuffer(); await next(); },
};

/**
 * A host's app: its middleware, then a route that decodes an integer and
 * answers it, and a route's error answered as an `internal` error, as a host
 * answers one.
 */
function hostApp(hostRead: MiddlewareHandler): Hono {
  const app = new Hono();
  app.use('*', hostRead);
  app.post('/v1', async (c) => sendSuccess(IntegerType, await decodeBody(c, IntegerType)));
  app.onError((err) => sendError(IntegerType, variant('internal', { message: err.message })));
  return app;
}

/** POSTs a body to the host's route, with the content type it names, if any. */
async function post(app: Hono, body: Uint8Array | string, contentType?: string): Promise<ValueOfAnswer> {
  const response = await app.request('/v1', { method: 'POST', headers: contentType === undefined ? {} : { 'content-type': contentType }, body });
  assert.equal(response.headers.get('content-type'), BEAST2_CONTENT_TYPE, `answered ${response.status} ${await response.clone().text()}`);
  return decodeAnswer(new Uint8Array(await response.arrayBuffer()));
}
type ValueOfAnswer = ReturnType<typeof decodeAnswer>;

/** The words a BEAST2 reader refuses bytes that are not BEAST2 with. */
const NOT_BEAST2 = new Uint8Array([1, 2, 3]);
const notBeast2Words = ((): string => {
  try {
    decodeBeast2For(IntegerType)(NOT_BEAST2);
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error('the bytes decoded');
})();

/**
 * A body that never ends unless it is read: pulled only when a reader asks
 * (no high-water mark), it fails at its first pull, so a read of it ends at
 * once; and how many times it was pulled.
 */
function unreadBody(): { stream: ReadableStream<Uint8Array>; pulls: () => number } {
  let pulls = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { pulls++; controller.error(new Error('the body was read')); },
  }, { highWaterMark: 0 });
  return { stream, pulls: () => pulls };
}

/** The words a BEAST2 reader refuses a BEAST2 body with once it is re-encoded from text, as Hono hands on a body a middleware read as text. */
function textReadWords(body: Uint8Array): string {
  try {
    decodeBeast2For(IntegerType)(new TextEncoder().encode(new TextDecoder().decode(body)));
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error('the re-encoded bytes decoded');
}

describe('decodeBody behind a host\'s middleware', () => {
  for (const [hostReading, hostRead] of Object.entries(HOST_READS)) {
    it(`decodes the body behind ${hostReading}`, async () => {
      const answer = await post(hostApp(hostRead), encodeBeast2For(IntegerType)(42n), BEAST2_CONTENT_TYPE);
      assert(sameAnswer(answer, variant('success', 42n)), `answered ${answer.type}`);
    });

    it(`refuses a body that is not BEAST2 behind ${hostReading}, as with none`, async () => {
      const app = hostApp(hostRead);
      const refused = (message: string) => variant('error', variant('internal', { message }));
      assert(sameAnswer(await post(app, '42', 'application/json'), refused(`Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got application/json`)));
      assert(sameAnswer(await post(app, encodeBeast2For(IntegerType)(42n)), refused(`Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got none`)));
      assert(sameAnswer(await post(app, NOT_BEAST2, BEAST2_CONTENT_TYPE), refused(notBeast2Words)));
    });
  }

  it('refuses another content type without reading the body, a body that never ends unless it is read', async () => {
    const unread = unreadBody();
    const request = new Request('http://e3.test/v1', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: unread.stream, duplex: 'half' } as RequestInit);
    const response = await hostApp(HOST_READS['no middleware']!).request(request);
    const answer = decodeAnswer(new Uint8Array(await response.arrayBuffer()));
    assert(sameAnswer(answer, variant('error', variant('internal', { message: `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got text/plain` }))), `answered ${answer.type}`);
    assert.equal(unread.pulls(), 0, 'the body was read');
  });

  it('refuses a BEAST2 body a middleware read as text, which Hono hands on re-encoded', async () => {
    const body = encodeBeast2For(IntegerType)(42n);
    const app = hostApp(async (c, next) => { await c.req.text(); await next(); });
    assert(sameAnswer(await post(app, body, BEAST2_CONTENT_TYPE), variant('error', variant('internal', { message: textReadWords(body) }))));
  });

  it('creates a workspace through the workspace routes a host mounts behind a middleware that reads the body', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create('acme');
    const app = new Hono();
    app.use('/api/repos/:repo/*', HOST_READS['a middleware that reads it through Hono']!);
    app.route('/api/repos/:repo/workspaces', createWorkspaceRoutes(
      storage, (repo) => repo, new InMemoryTransferBackend({ storage, getRepoPath: (repo) => repo }), () => new MockTaskRunner(),
    ));

    const response = await app.request('/api/repos/acme/workspaces', {
      method: 'POST',
      headers: { 'content-type': BEAST2_CONTENT_TYPE },
      body: encodeBeast2For(WorkspaceCreateRequestType)({ name: 'production' }),
    });
    assert.equal(response.headers.get('content-type'), BEAST2_CONTENT_TYPE, `answered ${response.status} ${await response.clone().text()}`);
    const created = decodeBeast2For(ResponseType(WorkspaceInfoType))(new Uint8Array(await response.arrayBuffer()));
    assert(equalFor(ResponseType(WorkspaceInfoType))(created,
      variant('success', { name: 'production', deployed: false, packageName: none, packageVersion: none })), `answered ${created.type}`);
    assert.deepEqual(await storage.refs.workspaceList('acme'), ['production']);
  });
});
