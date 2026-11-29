/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */
import type { MiddlewareHandler } from 'hono';
import { refuse } from './beast2.js';

/**
 * Bound control messages before BEAST2 decoding, counting streamed bytes
 * even when Content-Length lies. Object transfers use separate routes.
 *
 * @remarks
 * An unread body is read from the raw request as it arrives, and its read
 * stops at the first byte past the bound: the route is handed a request over
 * the bytes counted. A body a host's middleware read already through Hono
 * (`c.req.arrayBuffer()` or `c.req.blob()`) is in Hono's copy, which the
 * limit measures, refusing it past the bound in the same words, and which the
 * route reads. A body read from the raw request some other way, leaving no
 * copy, is refused as one that could not be received.
 *
 * @param maxBytes - Maximum encoded body size
 * @param timeoutMs - Maximum time to receive the body
 * @returns Middleware refusing with 413 on excess, 408 on timeout and 400 for
 *   a body it cannot receive, as the machine protocol refuses: a status and
 *   JSON
 * @example
 * app.use('/api/rack/enroll', rackBodyLimit(64 * 1024));
 */
export function rackBodyLimit(maxBytes: number, timeoutMs = 15_000): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.raw.bodyUsed) {
      // Read ahead of the limit: Hono's copy, when it read it, is what the
      // route reads, and all of it is in memory already
      let bytes: number;
      try {
        bytes = (await c.req.arrayBuffer()).byteLength;
      } catch {
        return refuse(400, 'invalid-request', 'Rack request body could not be received');
      }
      if (bytes > maxBytes) return refuse(413, 'too-large', 'Rack request body too large');
      await next();
      return;
    }
    const body = c.req.raw.body;
    if (body === null) { await next(); return; }
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Rack body timeout')), timeoutMs);
    });
    try {
      reader = body.getReader();
      for (;;) {
        const chunk = await Promise.race([reader.read(), timeout]);
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > maxBytes) return refuse(413, 'too-large', 'Rack request body too large');
        chunks.push(chunk.value);
      }
      const data = new Uint8Array(bytes);
      let offset = 0;
      for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
      c.req.raw = new Request(c.req.raw, { body: data });
    } catch (error) {
      return error instanceof Error && error.message === 'Rack body timeout'
        ? refuse(408, 'timeout', 'Rack request body could not be received')
        : refuse(400, 'invalid-request', 'Rack request body could not be received');
    } finally {
      clearTimeout(timer);
      if (reader !== undefined) {
        void reader.cancel().catch(() => { /* a disconnected peer needs no answer */ });
        reader.releaseLock();
      }
    }
    await next();
  };
}
