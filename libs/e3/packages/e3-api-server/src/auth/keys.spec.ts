/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The built-in provider's token check, which its token endpoint verifies a
 * refresh token with: a token must carry an expiry, and one passed is refused.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, signJwt, verifyJwt, type JwtPayload } from './keys.js';

const keys = generateKeyPair();

/** The claims of a valid refresh token, as of now, with any of them changed. */
function claims(changes: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);
  return { sub: 'someone', iss: 'http://localhost:3000', aud: 'http://localhost:3000', iat: now, nbf: now, exp: now + 3600, token_type: 'refresh', ...changes };
}

/**
 * Signs claims with the provider's keys. The claims may leave out or mistype
 * what the provider's tokens carry, which `signJwt`'s type does not allow.
 */
function sign(payload: Record<string, unknown>): string {
  return signJwt(payload as unknown as JwtPayload, keys);
}

describe('verifyJwt', () => {
  it('returns the payload of a token with an expiry', () => {
    const payload = claims();
    assert.deepEqual(verifyJwt(sign(payload), keys), payload);
  });

  it('refuses a token without a numeric expiry', () => {
    const { exp: _exp, ...noExpiry } = claims();
    assert.throws(() => verifyJwt(sign(noExpiry), keys), { message: 'Token has no expiry' });
    assert.throws(() => verifyJwt(sign(claims({ exp: String(Math.floor(Date.now() / 1000) + 3600) })), keys), { message: 'Token has no expiry' });
    assert.throws(() => verifyJwt(sign(claims({ exp: null })), keys), { message: 'Token has no expiry' });
  });

  it('refuses an expired token', () => {
    assert.throws(() => verifyJwt(sign(claims({ exp: Math.floor(Date.now() / 1000) - 60 })), keys), { message: 'Token expired' });
  });

  it('refuses a token whose nbf is still to come', () => {
    assert.throws(() => verifyJwt(sign(claims({ nbf: Math.floor(Date.now() / 1000) + 3600 })), keys), { message: 'Token not yet valid' });
  });

  it('refuses a token another key signed', () => {
    assert.throws(() => verifyJwt(signJwt(claims() as unknown as JwtPayload, generateKeyPair()), keys), { message: 'Invalid JWT signature' });
  });
});
