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

describe('beast2 over Request and Response', () => {
  it('decodes a BEAST2 request body and refuses another content type', async () => {
    const body = encodeBeast2For(IntegerType)(42n);
    assert(sameInteger(await decodeBeast2Request(post(body, BEAST2_CONTENT_TYPE), IntegerType), 42n));
    await assert.rejects(decodeBeast2Request(post('42', 'application/json'), IntegerType), { message: `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got application/json` });
    await assert.rejects(decodeBeast2Request(post(body), IntegerType), { message: `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got none` });
    await assert.rejects(decodeBeast2Request(post(NOT_BEAST2, BEAST2_CONTENT_TYPE), IntegerType), { message: notBeast2Words });
  });

  it('decodes a body read already, as a host reads it ahead of the route, and refuses as a request is refused', async () => {
    const body = encodeBeast2For(IntegerType)(42n);
    // The host read a clone, and the route reads the request itself
    const request = post(body, BEAST2_CONTENT_TYPE);
    const hostRead = new Uint8Array(await request.clone().arrayBuffer());
    assert(sameInteger(decodeBeast2Body(request.headers.get('content-type'), hostRead, IntegerType), 42n));
    assert(sameInteger(await decodeBeast2Request(request, IntegerType), 42n));

    assert.throws(() => decodeBeast2Body('application/json', body, IntegerType), { message: `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got application/json` });
    assert.throws(() => decodeBeast2Body(null, body, IntegerType), { message: `Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got none` });
    assert.throws(() => decodeBeast2Body(BEAST2_CONTENT_TYPE, NOT_BEAST2, IntegerType), { message: notBeast2Words });
  });

  it('refuses a request whose body was read already, which a host reading it its own way decodes from its bytes', async () => {
    const request = post(encodeBeast2For(IntegerType)(42n), BEAST2_CONTENT_TYPE);
    const read = new Uint8Array(await request.arrayBuffer());
    await assert.rejects(decodeBeast2Request(request, IntegerType), TypeError);
    assert(sameInteger(decodeBeast2Body(request.headers.get('content-type'), read, IntegerType), 42n));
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
