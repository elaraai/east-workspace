/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * How `e3-api-server`'s authentication flags resolve to the authentication a
 * server runs with, and the line it states it in as it starts.
 *
 * @internal
 */

import type { OidcConfig } from './auth/index.js';
import type { AuthConfig } from './middleware/auth.js';
import { isLoopbackHost } from './loopback.js';

/** The authentication flags `e3-api-server` was given, and where it binds. */
export interface CliAuthOptions {
  /** The bind address (`--host`) */
  host: string;
  /** The port (`--port`) */
  port: number;
  /** The development login (`--oidc`) */
  oidc?: boolean;
  /** Serve the development login on an address other than loopback (`--oidc-allow-network`) */
  oidcAllowNetwork?: boolean;
  /** The development login's access token expiry (`--token-expiry`) */
  tokenExpiry: string;
  /** The development login's refresh token expiry (`--refresh-token-expiry`) */
  refreshTokenExpiry: string;
  /** The external tokens' public key, a PEM file (`--auth-key`) */
  authKey?: string;
  /** The external tokens' issuer (`--auth-issuer`) */
  authIssuer?: string;
  /** The external tokens' audience (`--auth-audience`) */
  authAudience?: string;
}

/** The authentication a server runs with, as its flags give it. */
export type CliAuth =
  /** Tokens an external provider signs, checked against its public key */
  | { type: 'external'; auth: AuthConfig }
  /** The built-in development login */
  | { type: 'oidc'; oidc: OidcConfig }
  /** None: every request is answered */
  | { type: 'none' };

/**
 * Resolves `e3-api-server`'s authentication flags.
 *
 * `--auth-key`, `--auth-issuer` and `--auth-audience` go together: all three
 * give external tokens, and one or two of them are refused, naming the rest,
 * so a server is never started open by a flag left out. `--oidc` is a
 * development login that approves any device code for whoever can reach the
 * server: it is refused with the `--auth-*` flags, and on an address other
 * than loopback unless `--oidc-allow-network` is given too.
 *
 * @param options - The flags given, and where the server binds
 * @returns The authentication to run with, or the error to refuse to start
 *   with
 *
 * @example
 * ```ts
 * resolveCliAuth({ host: 'localhost', port: 3000, tokenExpiry: '1h', refreshTokenExpiry: '90d', authKey: 'key.pem' });
 * // { error: 'External authentication needs --auth-key, --auth-issuer and --auth-audience together: --auth-issuer and --auth-audience are missing' }
 * ```
 *
 * @internal
 */
export function resolveCliAuth(options: CliAuthOptions): { auth: CliAuth } | { error: string } {
  const external: [flag: string, value: string | undefined][] = [
    ['--auth-key', options.authKey],
    ['--auth-issuer', options.authIssuer],
    ['--auth-audience', options.authAudience],
  ];
  const given = external.filter(([, value]) => value !== undefined);
  const missing = external.filter(([, value]) => value === undefined || value === '').map(([flag]) => flag);

  if (options.oidc && given.length > 0) {
    return { error: `--oidc and ${given.map(([flag]) => flag).join(', ')} are two kinds of authentication: give --oidc, or all of --auth-key, --auth-issuer and --auth-audience` };
  }

  if (given.length > 0) {
    if (missing.length > 0) {
      const named = missing.length === 1 ? `${missing[0]} is missing` : `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)} are missing`;
      return { error: `External authentication needs --auth-key, --auth-issuer and --auth-audience together: ${named}` };
    }
    return {
      auth: {
        type: 'external',
        auth: { publicKeyPath: options.authKey!, issuer: options.authIssuer!, audience: options.authAudience! },
      },
    };
  }

  if (options.oidc) {
    if (!isLoopbackHost(options.host) && !options.oidcAllowNetwork) {
      return {
        error: `--oidc is a development login that approves any device code for whoever can reach the server, and --host ${options.host} lets the network reach it.\n`
          + 'Bind to localhost, or give --oidc-allow-network as well to serve it on a trusted development network.',
      };
    }
    return {
      auth: {
        type: 'oidc',
        oidc: {
          baseUrl: `http://${options.host}:${options.port}`,
          tokenExpiry: options.tokenExpiry,
          refreshTokenExpiry: options.refreshTokenExpiry,
        },
      },
    };
  }

  return { auth: { type: 'none' } };
}

/**
 * The line `e3-api-server` states its authentication in as it starts.
 *
 * @param auth - The authentication it runs with
 * @param host - The address it is bound to
 * @param port - The port it listens on
 * @returns The line
 *
 * @internal
 */
export function authenticationLine(auth: CliAuth, host: string, port: number): string {
  switch (auth.type) {
    case 'external':
      return `Authentication: external tokens (issuer ${auth.auth.issuer})`;
    case 'oidc':
      return 'Authentication: development login (--oidc) — approves any device code';
    case 'none':
      return `Authentication: none — anyone who can reach http://${host}:${port} has full access`;
  }
}
