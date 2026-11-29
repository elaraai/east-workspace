/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { IntegerType, decodeBeast2For, encodeBeast2For, equalFor, variant } from '@elaraai/east';
import { ResponseType } from './api.js';
import { BEAST2_CONTENT_TYPE } from './constants.js';
import { beast2Error, beast2Success, decodeBeast2Body, decodeBeast2Request } from './beast2-http.js';

const sameAnswer = equalFor(ResponseType(IntegerType));
const decodeAnswer = decodeBeast2For(ResponseType(IntegerType));
const sameInteger = equalFor(IntegerType);

/** Bytes no BEAST2 reader takes, and the words the reader refuses them with. */
const NOT_BEAST2 = new Uint8Array([1, 2, 3]);
const notBeast2Words = ((): string => {
  try {
    decodeBeast2For(IntegerType)(NOT_BEAST2);
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error('the bytes decoded');
})();

/** A POST to one route, with a body and the content type it names, if any. */
function post(body: Uint8Array | string, contentType?: string): Request {
  return new Request('http://e3.test/v1', { method: 'POST', headers: contentType === undefined ? {} : { 'content-type': contentType }, body });
}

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

describe('beast2 over Request and Response', () => {
  it('decodes a BEAST2 request body and refuses another content type', async () => {
    const body = encodeBeast2For(IntegerType)(42n);
    assert(sameInteger(await decodeBeast2Request(post(body, BEAST2_CONTENT_TYPE), IntegerType), 42n));
    await assert.rejects(decodeBeast2Request(post('42', 'application/json'), IntegerType), { message: `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got application/json` });
    await assert.rejects(decodeBeast2Request(post(body), IntegerType), { message: `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got none` });
    await assert.rejects(decodeBeast2Request(post(NOT_BEAST2, BEAST2_CONTENT_TYPE), IntegerType), { message: notBeast2Words });
  });

  it('decodes a body the host reads its own way, as a request is decoded, and refuses as a request is refused', async () => {
    const body = encodeBeast2For(IntegerType)(42n);
    // The host read a clone, and the route reads the request itself
    const request = post(body, BEAST2_CONTENT_TYPE);
    const hostRead = new Uint8Array(await request.clone().arrayBuffer());
    assert(sameInteger(await decodeBeast2Body(request.headers.get('content-type'), () => hostRead, IntegerType), 42n));
    assert(sameInteger(await decodeBeast2Body(BEAST2_CONTENT_TYPE, () => Promise.resolve(hostRead.slice().buffer), IntegerType), 42n));
    assert(sameInteger(await decodeBeast2Request(request, IntegerType), 42n));

    await assert.rejects(decodeBeast2Body(BEAST2_CONTENT_TYPE, () => NOT_BEAST2, IntegerType), { message: notBeast2Words });
    await assert.rejects(decodeBeast2Body(BEAST2_CONTENT_TYPE, () => Promise.reject(new Error('the client went away')), IntegerType), { message: 'the client went away' });
  });

  it('refuses another content type, or none, without reading the body', async () => {
    let reads = 0;
    const read = (): Uint8Array => { reads++; return encodeBeast2For(IntegerType)(42n); };
    await assert.rejects(decodeBeast2Body('application/json', read, IntegerType), { message: `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got application/json` });
    await assert.rejects(decodeBeast2Body(null, read, IntegerType), { message: `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got none` });
    await assert.rejects(decodeBeast2Body(undefined, read, IntegerType), { message: `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got none` });
    assert.equal(reads, 0, 'the body was read');

    // A request's body that never ends unless it is read, which then fails
    const unread = unreadBody();
    const request = new Request('http://e3.test/v1', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: unread.stream, duplex: 'half' } as RequestInit);
    await assert.rejects(decodeBeast2Request(request, IntegerType), { message: `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got text/plain` });
    assert.equal(unread.pulls(), 0, 'the body was read');
    assert.equal(request.bodyUsed, false);
  });

  it('refuses a request whose body was read already in the content type\'s words when it is of another type, and its stream\'s when BEAST2', async () => {
    const json = post('42', 'application/json');
    await json.arrayBuffer();
    await assert.rejects(decodeBeast2Request(json, IntegerType), { message: `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got application/json` });

    const request = post(encodeBeast2For(IntegerType)(42n), BEAST2_CONTENT_TYPE);
    const read = new Uint8Array(await request.arrayBuffer());
    await assert.rejects(decodeBeast2Request(request, IntegerType), TypeError);
    // A host that read it decodes the bytes it read
    assert(sameInteger(await decodeBeast2Body(request.headers.get('content-type'), () => read, IntegerType), 42n));
  });

  it('answers success and error envelopes with the status and headers asked for', async () => {
    const ok = beast2Success(IntegerType, 7n, { status: 202, headers: { ETag: '"a"' } });
    assert.equal(ok.status, 202);
    assert.equal(ok.headers.get('content-type'), BEAST2_CONTENT_TYPE);
    assert.equal(ok.headers.get('etag'), '"a"');
    const bytes = new Uint8Array(await ok.arrayBuffer());
    assert.equal(ok.headers.get('content-length'), String(bytes.byteLength));
    assert(sameAnswer(decodeAnswer(bytes), variant('success', 7n)));
    const failed = beast2Error(IntegerType, variant('internal', { message: 'no' }));
    assert.equal(failed.status, 200);
    assert(sameAnswer(decodeAnswer(new Uint8Array(await failed.arrayBuffer())), variant('error', variant('internal', { message: 'no' }))));
  });
});
