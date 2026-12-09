/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The loopback host's names, and the check that keeps a server bound to one
 * answering only requests addressed to one.
 *
 * @internal
 */

import type { MiddlewareHandler } from 'hono';

/** The names of the loopback host, which only this machine reaches. */
const LOOPBACK_NAMES: readonly string[] = ['localhost', '127.0.0.1', '::1'];

/** A `Host` header: a name, or an IPv6 address in brackets, and an optional port. */
const HOST_HEADER = /^(\[[^\]]*\]|[^:[\]]*)(?::\d+)?$/;

/**
 * Whether a host name is a loopback name: `localhost`, `127.0.0.1` or `::1`.
 *
 * @param name - The name, as a bind address or a URL gives it (an IPv6
 *   address in brackets or not)
 * @returns Whether it names the loopback host
 *
 * @example
 * ```ts
 * isLoopbackHost('localhost'); // true
 * isLoopbackHost('[::1]');     // true
 * isLoopbackHost('0.0.0.0');   // false
 * ```
 *
 * @internal
 */
export function isLoopbackHost(name: string): boolean {
  const bare = name.startsWith('[') && name.endsWith(']') ? name.slice(1, -1) : name;
  return LOOPBACK_NAMES.includes(bare.toLowerCase());
}

/**
 * Creates the middleware that answers only requests whose `Host` header names
 * a loopback name, for a server bound to one: a page served from another
 * name — one that resolves to this machine as it is loaded — is not answered.
 *
 * @returns The middleware: a request whose `Host` names another host, or that
 *   has no usable `Host`, is answered `421 Misdirected Request` with a
 *   plain-text body
 *
 * @internal
 */
export function createLoopbackHostCheck(): MiddlewareHandler {
  return async (c, next) => {
    const match = HOST_HEADER.exec(c.req.header('host') ?? '');
    if (match === null || !isLoopbackHost(match[1]!)) {
      return new Response('Misdirected Request: this server answers only requests addressed to localhost, 127.0.0.1 or [::1]\n', {
        status: 421,
      });
    }
    await next();
  };
}
