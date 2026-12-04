/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import {
  decodeBeast2For, readBeast2LogicalBytes,
} from '@elaraai/east';
import type { EastType, ValueTypeOf } from '@elaraai/east';
import { BEAST2_CONTENT_TYPE, beast2Error, beast2Success } from '@elaraai/e3-types';
import { PayloadTooLargeError } from '@elaraai/e3-core/portable';
import type { Context } from 'hono';
import type { Error } from './types.js';

/** Default cap on wire and inflated (logical) BEAST2 request body bytes for
 *  control-plane and RPC routes (`decodeBody`), protecting against oversized
 *  bodies and deflate bombs. */
export const DEFAULT_BODY_MAX_BYTES = 64 * 1024 * 1024;

/** Maximum BEAST2 type-section bytes accepted by `decodeBody`. Control-plane
 *  and RPC schemas are fixed small structs (well under 1 KiB); 16 KiB leaves
 *  wide headroom for host-defined schemas while rejecting multi-megabyte
 *  type-table amplification payloads before parsing. */
const BODY_MAX_TYPE_SECTION_BYTES = 16 * 1024;

/** Maximum entries in any single list/set/dict inside a `decodeBody` payload
 *  (~7 MiB worst case per list at ~109 B/entry). */
const BODY_MAX_ENTRIES = 65_536;

/** Maximum total entries across all collections inside a `decodeBody` payload
 *  (~28 MiB worst case; paired with `backReferences: false` so aliased arrays
 *  cannot bypass the total entry budget). */
const BODY_MAX_TOTAL_ENTRIES = 262_144;

/** BEAST2 v5 container magic (`0x89 'E' 'a' 's' 't' 0x0D 0x0A 0x05`, matching `MAGIC_BYTES_V5`). */
const V5_MAGIC = [0x89, 0x45, 0x61, 0x73, 0x74, 0x0D, 0x0A, 0x05] as const;

function isV5Container(bytes: Uint8Array): boolean {
  if (bytes.byteLength < V5_MAGIC.length) return false;
  for (let i = 0; i < V5_MAGIC.length; i++) {
    if (bytes[i] !== V5_MAGIC[i]) return false;
  }
  return true;
}

/** Reads a request body up to `maxBytes` without buffering unbounded streams. */
async function readBoundedRequestBytes(c: Context, maxBytes: number): Promise<Uint8Array> {
  const declared = c.req.header('content-length');
  if (declared !== undefined && Number(declared) > maxBytes) {
    if (!c.req.raw.bodyUsed) await c.req.raw.body?.cancel().catch(() => { /* ignore */ });
    throw new PayloadTooLargeError(`Request body is ${declared} bytes, exceeding the ${maxBytes} byte limit`);
  }
  if (c.req.raw.bodyUsed || c.req.raw.body === null) {
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.byteLength > maxBytes) {
      throw new PayloadTooLargeError(`Request body is ${bytes.byteLength} bytes, exceeding the ${maxBytes} byte limit`);
    }
    return bytes;
  }
  const reader = c.req.raw.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let done = false;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) {
        done = true;
        break;
      }
      total += next.value.byteLength;
      if (total > maxBytes) {
        throw new PayloadTooLargeError(`Request body exceeds the ${maxBytes} byte limit`);
      }
      chunks.push(next.value);
    }
  } finally {
    if (!done) await reader.cancel().catch(() => { /* ignore */ });
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/** Checks a BEAST2 v5 container's declared inflated size BEFORE inflating any frame.
 *  Indexed v5 footers are refused directly by `readBeast2LogicalBytes` so an attacker
 *  cannot smuggle unindexed frames past the logical-size or type-section caps. */
function checkLogicalBytes(bytes: Uint8Array, maxBytes: number): void {
  if (!isV5Container(bytes)) return;
  const logical = readBeast2LogicalBytes(bytes, { maxTypeSectionBytes: BODY_MAX_TYPE_SECTION_BYTES });
  if (logical > maxBytes) {
    throw new PayloadTooLargeError(`Request body inflates to ${logical} bytes, exceeding the ${maxBytes} byte limit`);
  }
}

/**
 * Decodes a route's BEAST2 body as a value of a type, bounding both wire bytes
 * and declared pre-inflation logical bytes to `maxBytes` (default 64 MiB).
 *
 * @remarks
 * If middleware ahead of the route already read the body through Hono
 * (`c.req.arrayBuffer()` or `c.req.blob()`), this reuses Hono's buffered copy;
 * otherwise it streams `c.req.raw.body` up to `maxBytes` and cancels the stream
 * immediately if exceeded. A body of another content type, or none, is refused
 * unread.
 *
 * @param c - The route's context, whose request's `Content-Type` must be
 *   BEAST2's
 * @param type - The type of the body's value
 * @param maxBytes - Maximum wire and inflated logical byte size (defaults to
 *   {@link DEFAULT_BODY_MAX_BYTES})
 * @returns The decoded value
 *
 * @throws {PayloadTooLargeError} When wire or declared inflated bytes exceed
 *   `maxBytes`
 * @throws {Error} When the content type is another or none, without reading
 *   the body; when the body cannot be read; or when it does not decode
 *
 * @example
 * ```ts
 * const body = await decodeBody(c, WorkspaceCreateRequestType);
 * ```
 */
export async function decodeBody<T extends EastType>(
  c: Context,
  type: T,
  maxBytes: number = DEFAULT_BODY_MAX_BYTES,
): Promise<ValueTypeOf<T>> {
  const contentType = c.req.header('content-type');
  if (contentType !== BEAST2_CONTENT_TYPE) {
    throw new Error(`Expected Content-Type: ${BEAST2_CONTENT_TYPE}, got ${contentType ?? 'none'}`);
  }
  const bytes = await readBoundedRequestBytes(c, maxBytes);
  checkLogicalBytes(bytes, maxBytes);
  return decodeBeast2For(type, {
    limits: {
      maxTypeSectionBytes: BODY_MAX_TYPE_SECTION_BYTES,
      maxEntries: BODY_MAX_ENTRIES,
      maxTotalEntries: BODY_MAX_TOTAL_ENTRIES,
      backReferences: false,
    },
  })(bytes);
}

/**
 * Decode raw BEAST2 bytes (for handlers that receive body directly).
 */
export function decodeBeast2<T extends EastType>(
  data: Uint8Array,
  type: T
): ValueTypeOf<T> {
  const decode = decodeBeast2For(type);
  return decode(data);
}

/**
 * Send BEAST2 success response.
 *
 * Returns a web Response object that can be used by both Hono routes and Lambda handlers.
 *
 * @param type - The type of the answer's value
 * @param value - The answer's value
 * @param headers - Headers beside the body's, such as the `ETag` a
 *   conditional route names its answer by
 * @returns The response
 */
export function sendSuccess<T extends EastType>(
  type: T,
  value: ValueTypeOf<T>,
  headers: Record<string, string> = {},
): Response {
  return beast2Success(type, value, { headers });
}

/**
 * Send BEAST2 error response.
 *
 * Returns a web Response object that can be used by both Hono routes and Lambda handlers.
 */
export function sendError<T extends EastType>(
  type: T,
  error: Error
): Response {
  return beast2Error(type, error);
}

/**
 * Send BEAST2 success response with custom HTTP status.
 */
export function sendSuccessWithStatus<T extends EastType>(
  type: T,
  value: ValueTypeOf<T>,
  status: number
): Response {
  return beast2Success(type, value, { status });
}
