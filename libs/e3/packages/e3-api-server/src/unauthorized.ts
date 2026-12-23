/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The answer to a request auth refuses, as the server's auth middleware gives
 * it: declared apart from auth, which needs Node, so another host's auth — an
 * e3 in a browser page's, say — answers exactly as the server does.
 */

/**
 * Why auth refuses a request: it carries no Bearer token (`missing_token`), or
 * its token is refused (`invalid_token`).
 */
export type UnauthorizedReason = 'missing_token' | 'invalid_token';

/**
 * Answers a request auth refuses: `401` with the body `Unauthorized` and a
 * `WWW-Authenticate` challenge (RFC 6750), naming nothing of why.
 *
 * @param reason - Why the request is refused
 * @returns The response: challenged `Bearer` for a request with no Bearer
 *   token, `Bearer error="invalid_token"` for one whose token is refused
 *
 * @example
 * ```ts
 * app.use('/api/repos/:repo/*', async (c, next) => {
 *   const bearer = c.req.header('authorization')?.startsWith('Bearer ') === true;
 *   if (!bearer) return sendUnauthorized('missing_token');
 *   if (!(await verify(c.req.header('authorization')!))) return sendUnauthorized('invalid_token');
 *   await next();
 * });
 * ```
 */
export function sendUnauthorized(reason: UnauthorizedReason): Response {
  return new Response('Unauthorized', {
    status: 401,
    headers: { 'WWW-Authenticate': reason === 'missing_token' ? 'Bearer' : 'Bearer error="invalid_token"' },
  });
}
