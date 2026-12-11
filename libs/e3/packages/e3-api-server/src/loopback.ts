/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The loopback host's names, and the check that keeps a server bound to one
 * answering only requests addressed to one, or to a name it is told to
 * answer to as well.
 *
 * @internal
 */

import type { MiddlewareHandler } from 'hono';

/** The names of the loopback host, which only this machine reaches. */
const LOOPBACK_NAMES: readonly string[] = ['localhost', '127.0.0.1', '::1'];

/** A `Host` header: a name, or an IPv6 address in brackets, and an optional port. */
const HOST_HEADER = /^(\[[^\]]*\]|[^:[\]]*)(?::\d+)?$/;

/** A host name or an IPv4 address. */
const HOST_NAME = /^[a-z0-9._-]+$/i;

/** An IPv6 address, without its brackets. */
const IPV6_ADDRESS = /^[0-9a-f.:]+$/i;

/**
 * A host name as it is compared: in lower case, an IPv6 address without its
 * brackets.
 */
function bareName(name: string): string {
  const bare = name.startsWith('[') && name.endsWith(']') ? name.slice(1, -1) : name;
  return bare.toLowerCase();
}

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
  return LOOPBACK_NAMES.includes(bareName(name));
}

/**
 * Reads a name a server bound to a loopback name answers to as well, as
 * `--allowed-host` and `ServerConfig.allowedHosts` give it.
 *
 * @param name - A host name or an IPv4 address, or an IPv6 address in
 *   brackets or not, with no port
 * @returns The name as it is compared: in lower case, an IPv6 address
 *   without its brackets
 * @throws {RangeError} When it is empty, carries a port, or is no host name
 *   or IP address
 *
 * @example
 * ```ts
 * parseAllowedHost('Files.Example'); // 'files.example'
 * parseAllowedHost('[FD00::1]');     // 'fd00::1'
 * parseAllowedHost('files.example:8443'); // throws RangeError
 * ```
 *
 * @internal
 */
export function parseAllowedHost(name: string): string {
  const bare = bareName(name);
  const valid = bare.includes(':')
    ? IPV6_ADDRESS.test(bare) && bare.split(':').length >= 3
    : HOST_NAME.test(bare);
  if (!valid) {
    throw new RangeError(`an allowed host is a host name or an IP address with no port, as files.example, got '${name}'`);
  }
  return bare;
}

/**
 * Creates the middleware that answers only requests whose `Host` header names
 * a loopback name, or one of the names given, for a server bound to a
 * loopback name: a page served from another name — one that resolves to this
 * machine as it is loaded — is not answered.
 *
 * @param allowedHosts - Names the server answers to as well, such as the
 *   `Host` a proxy in front of it forwards, each as {@link parseAllowedHost}
 *   reads it, compared with no regard to case or to a request's port
 * @returns The middleware: a request whose `Host` names another host, or that
 *   has no usable `Host`, is answered `421 Misdirected Request` with a
 *   plain-text body
 * @throws {RangeError} When an allowed host is not one {@link parseAllowedHost}
 *   reads
 *
 * @internal
 */
export function createLoopbackHostCheck(allowedHosts: readonly string[] = []): MiddlewareHandler {
  const answered = new Set([...LOOPBACK_NAMES, ...allowedHosts.map(parseAllowedHost)]);
  return async (c, next) => {
    const match = HOST_HEADER.exec(c.req.header('host') ?? '');
    if (match === null || !answered.has(bareName(match[1]!))) {
      return new Response('Misdirected Request: this server does not answer requests addressed to this host\n', {
        status: 421,
      });
    }
    await next();
  };
}
