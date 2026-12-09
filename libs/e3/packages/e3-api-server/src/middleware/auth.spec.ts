/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The auth middleware admits an access token that carries an expiry and
 * refuses every other request alike: `401 Unauthorized` with a
 * `WWW-Authenticate` challenge, naming nothing of why. Over a JWKS endpoint,
 * a token naming a key the cache does not hold fetches the key set at most
 * once every 30 seconds.
 */

import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Hono, type MiddlewareHandler } from 'hono';
import { generateKeyPair, publicKeyToJwk, signJwt, type JwtPayload, type KeyPair } from '../auth/keys.js';
import type { Identity } from '../identity.js';
import { createAuthMiddleware } from './auth.js';

const ISSUER = 'https://issuer.example';
const AUDIENCE = 'e3-api';

const keys = generateKeyPair();

/** The claims of a valid access token, as of now, with any of them changed. */
function claims(changes: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);
  return { sub: 'someone', iss: ISSUER, aud: AUDIENCE, iat: now, nbf: now, exp: now + 3600, ...changes };
}

/**
 * Signs claims as the built-in provider signs its tokens. The claims may leave
 * out or mistype what that provider's tokens carry, as a token from elsewhere
 * might, which `signJwt`'s type does not allow.
 */
function sign(payload: Record<string, unknown>, by: KeyPair = keys): string {
  return signJwt(payload as unknown as JwtPayload, by);
}

/** An app whose one route answers the identity the middleware set. */
function appWith(middleware: MiddlewareHandler): Hono<{ Variables: { identity?: Identity } }> {
  const app = new Hono<{ Variables: { identity?: Identity } }>();
  app.use('*', middleware);
  app.get('/who', (c) => c.json(c.get('identity') ?? null));
  return app;
}

/** A request to the app, with the token given as a Bearer token. */
function call(app: Hono<{ Variables: { identity?: Identity } }>, token: string): Promise<Response> {
  return Promise.resolve(app.request('/who', { headers: { Authorization: `Bearer ${token}` } }));
}

/** Asserts a response refuses a token, and says nothing of why. */
async function assertRefused(response: Response, what: string): Promise<void> {
  assert.equal(response.status, 401, what);
  assert.equal(response.headers.get('www-authenticate'), 'Bearer error="invalid_token"', what);
  assert.equal(await response.text(), 'Unauthorized', what);
}

describe('the auth middleware', () => {
  const middleware = createAuthMiddleware({ issuer: ISSUER, audience: AUDIENCE, _internalKeys: keys });

  it('admits an access token with an expiry, setting whom it names on the request', async () => {
    const app = appWith(await middleware);
    const plain = await call(app, sign(claims()));
    assert.equal(plain.status, 200);
    assert.deepEqual(await plain.json(), { sub: 'someone', roles: [] });
    const named = await call(app, sign(claims({ token_type: 'access', email: 'someone@example.com', roles: ['admin'] })));
    assert.equal(named.status, 200);
    assert.deepEqual(await named.json(), { sub: 'someone', email: 'someone@example.com', roles: ['admin'] });
  });

  it('answers a request with no Bearer token 401, challenging for one', async () => {
    const app = appWith(await middleware);
    const cases: Record<string, string>[] = [{}, { Authorization: 'Basic c29tZW9uZTpzZWNyZXQ=' }, { Authorization: 'Bearer' }];
    for (const headers of cases) {
      const response = await app.request('/who', { headers });
      assert.equal(response.status, 401, JSON.stringify(headers));
      assert.equal(response.headers.get('www-authenticate'), 'Bearer', JSON.stringify(headers));
      assert.equal(await response.text(), 'Unauthorized', JSON.stringify(headers));
    }
  });

  it('refuses a token without a numeric expiry', async () => {
    const app = appWith(await middleware);
    const { exp: _exp, ...noExpiry } = claims();
    await assertRefused(await call(app, sign(noExpiry)), 'no exp');
    await assertRefused(await call(app, sign(claims({ exp: String(Math.floor(Date.now() / 1000) + 3600) }))), 'exp as text');
    await assertRefused(await call(app, sign(claims({ exp: null }))), 'exp null');
  });

  it('refuses an expired token, and one not yet valid', async () => {
    const app = appWith(await middleware);
    const now = Math.floor(Date.now() / 1000);
    await assertRefused(await call(app, sign(claims({ exp: now - 60 }))), 'expired');
    await assertRefused(await call(app, sign(claims({ nbf: now + 600 }))), 'not yet valid');
  });

  it('refuses a refresh token presented as a Bearer token', async () => {
    const app = appWith(await middleware);
    await assertRefused(await call(app, sign(claims({ token_type: 'refresh' }))), 'refresh token');
  });

  it('refuses every other token alike, naming neither the issuer nor the audience it expects', async () => {
    const app = appWith(await middleware);
    const other = generateKeyPair();
    const unsigned = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify(claims())).toString('base64url')}.`;
    for (const [what, token] of [
      ['another issuer', sign(claims({ iss: 'https://elsewhere.example' }))],
      ['another audience', sign(claims({ aud: 'elsewhere' }))],
      ['another key', sign(claims(), other)],
      ['no signature', unsigned],
      ['not a token', 'not-a-token'],
      ['a header that is no JSON', 'e30x.e30.e30'],
    ] as const) {
      const response = await call(app, token);
      await assertRefused(response, what);
    }
  });
});

describe('the auth middleware over a JWKS endpoint', () => {
  const JWKS_URL = 'https://issuer.example/.well-known/jwks.json';

  /** Serves the given keys' set at the JWKS endpoint for the test, recording each fetch. */
  function serveKeys(t: TestContext, served: () => KeyPair[]): string[] {
    const fetched: string[] = [];
    t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
      fetched.push(String(input));
      return Response.json({ keys: served().map(publicKeyToJwk) });
    });
    return fetched;
  }

  it('fetches the key set again for a key it does not hold at most once every 30 seconds', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
    const first = generateKeyPair();
    const second = generateKeyPair();
    const third = generateKeyPair();
    let served = [first];
    const fetched = serveKeys(t, () => served);
    const app = appWith(await createAuthMiddleware({ jwksUrl: JWKS_URL, issuer: ISSUER, audience: AUDIENCE }));

    // The first token fetches the set
    assert.equal((await call(app, sign(claims(), first))).status, 200);
    assert.deepEqual(fetched, [JWKS_URL]);

    // The set gains a key; a token naming it is refused from the cache until
    // 30 seconds have passed since the last fetch
    served = [first, second];
    await assertRefused(await call(app, sign(claims(), second)), 'just after a fetch');
    t.mock.timers.tick(29_999);
    await assertRefused(await call(app, sign(claims(), second)), 'within 30 seconds of a fetch');
    assert.equal(fetched.length, 1);

    // Then it fetches the set again, and holds the key from then on
    t.mock.timers.tick(1);
    assert.equal((await call(app, sign(claims(), second))).status, 200);
    assert.equal(fetched.length, 2);
    assert.equal((await call(app, sign(claims(), second))).status, 200);
    assert.equal((await call(app, sign(claims(), first))).status, 200);
    assert.equal(fetched.length, 2);

    // A key the set never holds fetches it at most once every 30 seconds,
    // however many tokens name it
    for (let i = 0; i < 10; i++) {
      await assertRefused(await call(app, sign(claims(), third)), `unknown key, try ${i}`);
    }
    assert.equal(fetched.length, 2);
    t.mock.timers.tick(30_000);
    for (let i = 0; i < 10; i++) {
      await assertRefused(await call(app, sign(claims(), third)), `unknown key after 30 seconds, try ${i}`);
    }
    assert.equal(fetched.length, 3);
  });

  it('shares one fetch among the requests waiting on it', async (t) => {
    const first = generateKeyPair();
    const fetched = serveKeys(t, () => [first]);
    const app = appWith(await createAuthMiddleware({ jwksUrl: JWKS_URL, issuer: ISSUER, audience: AUDIENCE }));

    const responses = await Promise.all(Array.from({ length: 5 }, () => call(app, sign(claims(), first))));
    assert.deepEqual(responses.map((response) => response.status), [200, 200, 200, 200, 200]);
    assert.equal(fetched.length, 1);
  });
});
