/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { decodeBeast2For } from '@elaraai/east';
import type { EastType, ValueTypeOf } from '@elaraai/east';
import { beast2Error, beast2Success, decodeBeast2Body } from '@elaraai/e3-types';
import type { Context } from 'hono';
import type { Error } from './types.js';

/**
 * Decodes a route's BEAST2 body as a value of a type, reading the body through
 * Hono, which keeps a body once it is read: a host's middleware that read it
 * ahead of the route, through Hono (`c.req.arrayBuffer()`) or from a clone of
 * the raw request, leaves the route its copy.
 *
 * @param c - The route's context, whose request's `Content-Type` must be
 *   BEAST2's
 * @param type - The type of the body's value
 * @returns The decoded value
 *
 * @throws {Error} When the content type is another, or the body does not decode
 *
 * @example
 * ```ts
 * const body = await decodeBody(c, WorkspaceCreateRequestType);
 * ```
 */
export async function decodeBody<T extends EastType>(
  c: Context,
  type: T
): Promise<ValueTypeOf<T>> {
  return decodeBeast2Body(c.req.header('content-type') ?? null, new Uint8Array(await c.req.arrayBuffer()), type);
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
