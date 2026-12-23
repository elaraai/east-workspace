/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The answer to a request auth refuses: 401, the body `Unauthorized`, and a
 * challenge that says only whether a token was missing or refused.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sendUnauthorized } from './unauthorized.js';

describe('sendUnauthorized', () => {
  it('challenges a request with no Bearer token for one', async () => {
    const response = sendUnauthorized('missing_token');
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('www-authenticate'), 'Bearer');
    assert.equal(await response.text(), 'Unauthorized');
  });

  it('says a refused token is invalid, and nothing more', async () => {
    const response = sendUnauthorized('invalid_token');
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('www-authenticate'), 'Bearer error="invalid_token"');
    assert.equal(await response.text(), 'Unauthorized');
  });
});
