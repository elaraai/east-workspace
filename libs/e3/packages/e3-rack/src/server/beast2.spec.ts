/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A rack route's BEAST2 body behind a host's middleware, which reads the body
 * before the route does, through Hono or from a clone of the raw request: the
 * route decodes it whichever way the host read it, behind the rack's body
 * limit too, and refuses one that is not BEAST2 as it refuses it with no
 * middleware ahead of it.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Hono, type MiddlewareHandler } from 'hono';
import { IntegerType, decodeBeast2For, encodeBeast2For, equalFor } from '@elaraai/east';
import { BEAST2_CONTENT_TYPE } from '@elaraai/e3-types';
import { answer, decodeBody } from './beast2.js';
import { rackBodyLimit } from './body-limit.js';

const sameInteger = equalFor(IntegerType);
const decodeInteger = decodeBeast2For(IntegerType);

/** How a host's middleware reads the body ahead of the route, by name. */
const HOST_READS: Record<string, MiddlewareHandler> = {
  'no middleware': async (_c, next) => { await next(); },
  'a middleware that reads it through Hono': async (c, next) => { await c.req.arrayBuffer(); await next(); },
  'a middleware that reads it through Hono as a blob': async (c, next) => { await c.req.blob(); await next(); },
  'a middleware that reads a clone of the raw request': async (c, next) => { await c.req.raw.clone().arrayBuffer(); await next(); },
};

/**
 * A route behind the middleware given that decodes an integer and answers it,
 * and answers why it could not, as text with a 400.
 */
function routeBehind(...middleware: MiddlewareHandler[]): Hono {
  const app = new Hono();
  for (const each of middleware) app.use('*', each);
  app.post('/v1', async (c) => {
    try {
      return answer(IntegerType, await decodeBody(c, IntegerType));
    } catch (err) {
      return c.text((err as Error).message, 400);
    }
  });
  return app;
}

/** POSTs a body to the route, with the content type it names, if any. */
function post(app: Hono, body: Uint8Array | string, contentType?: string): Promise<Response> {
  return Promise.resolve(app.request('/v1', { method: 'POST', headers: contentType === undefined ? {} : { 'content-type': contentType }, body }));
}

/** The route's value, from an answer that must be one. */
async function decoded(response: Response): Promise<bigint> {
  assert.equal(response.status, 200, await response.clone().text());
  return decodeInteger(new Uint8Array(await response.arrayBuffer()));
}

/** Why the route refused, from an answer that must be a refusal. */
async function refusal(response: Response): Promise<string> {
  assert.equal(response.status, 400);
  return response.text();
}

/** The words a BEAST2 reader refuses bytes that are not BEAST2 with. */
const NOT_BEAST2 = new Uint8Array([1, 2, 3]);
const notBeast2Words = ((): string => {
  try {
    decodeInteger(NOT_BEAST2);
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
      assert(sameInteger(await decoded(await post(routeBehind(hostRead), encodeBeast2For(IntegerType)(42n), BEAST2_CONTENT_TYPE)), 42n));
    });

    it(`refuses a body that is not BEAST2 behind ${hostReading}, as with none`, async () => {
      const app = routeBehind(hostRead);
      assert.equal(await refusal(await post(app, '42', 'application/json')), `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got application/json`);
      assert.equal(await refusal(await post(app, encodeBeast2For(IntegerType)(42n))), `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got none`);
      assert.equal(await refusal(await post(app, NOT_BEAST2, BEAST2_CONTENT_TYPE)), notBeast2Words);
    });
  }

  it('decodes the body the rack\'s body limit counted, read ahead of the limit from a clone and after it through Hono, and the limit still refuses a body too large', async () => {
    const app = routeBehind(
      HOST_READS['a middleware that reads a clone of the raw request']!,
      rackBodyLimit(64),
      HOST_READS['a middleware that reads it through Hono']!,
    );
    assert(sameInteger(await decoded(await post(app, encodeBeast2For(IntegerType)(42n), BEAST2_CONTENT_TYPE)), 42n));
    assert.equal((await post(app, new Uint8Array(65), BEAST2_CONTENT_TYPE)).status, 413);
  });

  it('decodes the body a middleware read through Hono ahead of the rack\'s body limit, which still refuses a body too large', async () => {
    const app = routeBehind(HOST_READS['a middleware that reads it through Hono']!, rackBodyLimit(64));
    assert(sameInteger(await decoded(await post(app, encodeBeast2For(IntegerType)(42n), BEAST2_CONTENT_TYPE)), 42n));
    const tooLarge = await post(app, new Uint8Array(65), BEAST2_CONTENT_TYPE);
    assert.deepEqual([tooLarge.status, await tooLarge.json()], [413, { error: { code: 'too-large', message: 'Rack request body too large' } }]);
  });

  it('refuses another content type without reading the body, a body that never ends unless it is read', async () => {
    const unread = unreadBody();
    const request = new Request('http://e3.test/v1', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: unread.stream, duplex: 'half' } as RequestInit);
    assert.equal(await refusal(await routeBehind().request(request)), `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got text/plain`);
    assert.equal(unread.pulls(), 0, 'the body was read');
  });

  it('refuses a BEAST2 body a middleware read as text, which Hono hands on re-encoded', async () => {
    const body = encodeBeast2For(IntegerType)(42n);
    const app = routeBehind(async (c, next) => { await c.req.text(); await next(); });
    assert.equal(await refusal(await post(app, body, BEAST2_CONTENT_TYPE)), textReadWords(body));
  });
});
