/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The device flow's pages: `GET /device` shows only a user code of the shape
 * the server issues, and every page carries the headers that keep it from
 * loading anything, being framed, or being kept.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import { createDeviceRoutes } from './device.js';
import { generateKeyPair } from './keys.js';

const keys = generateKeyPair();

/** The device flow's routes, approving each code at once or not. */
function deviceRoutes(autoApprove: boolean): Hono {
  return createDeviceRoutes({
    baseUrl: 'http://localhost:3000',
    keys,
    accessTokenExpiry: 3600,
    refreshTokenExpiry: 7776000,
    autoApprove,
  });
}

/** The policy of a page that runs no script. */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/** Asserts a response carries the headers every device page does, under the given policy. */
function assertPageHeaders(response: Response, policy: string): void {
  assert.equal(response.headers.get('content-security-policy'), policy);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(response.headers.get('cache-control'), 'no-store');
}

/** The approval page for a `user_code` query value. */
async function devicePage(app: Hono, userCode: string): Promise<{ response: Response; body: string }> {
  const response = await app.request(`/device?${new URLSearchParams({ user_code: userCode })}`);
  return { response, body: await response.text() };
}

describe('GET /device', () => {
  const app = deviceRoutes(false);

  it('shows no markup a user_code holds', async () => {
    for (const userCode of [
      '<script>alert(1)</script>',
      '"><img src=x onerror=alert(1)>',
      'ABCD-2345"><script>alert(1)</script>',
      "' autofocus onfocus='alert(1)",
    ]) {
      const { response, body } = await devicePage(app, userCode);
      assert.equal(response.status, 200);
      assert.ok(!body.includes('<script'), `${userCode}: the page carries a script`);
      assert.ok(!body.includes('<img'), `${userCode}: the page carries an image`);
      assert.ok(!body.includes('alert(1)'), `${userCode}: the page carries the value`);
      assert.ok(body.includes('<div class="code">(no code)</div>'), `${userCode}: the page shows a code`);
      assert.ok(body.includes('<input type="hidden" name="user_code" value="">'), `${userCode}: the form carries a code`);
    }
  });

  it('treats a value not of the shape the server issues as no code', async () => {
    // 1 and O are not among a code's characters; the others are the wrong length or form
    for (const userCode of ['ABCD-1234', 'ABCD-2O45', 'ABCD2345', 'ABC-2345', 'ABCD-23456', ' ABCD-2345', 'ABCD-2345\n']) {
      const { body } = await devicePage(app, userCode);
      assert.ok(body.includes('<div class="code">(no code)</div>'), JSON.stringify(userCode));
    }
  });

  it('shows a well-formed code in upper case, whatever its case', async () => {
    for (const userCode of ['ABCD-2345', 'abcd-2345', 'aBcD-2345']) {
      const { response, body } = await devicePage(app, userCode);
      assert.equal(response.status, 200);
      assert.ok(body.includes('<div class="code">ABCD-2345</div>'), userCode);
      assert.ok(body.includes('<input type="hidden" name="user_code" value="ABCD-2345">'), userCode);
    }
  });

  it('shows no code when none is given', async () => {
    const response = await app.request('/device');
    assert.ok((await response.text()).includes('<div class="code">(no code)</div>'));
  });

  it('answers with headers that load nothing and allow no script', async () => {
    const { response, body } = await devicePage(app, 'ABCD-2345');
    assertPageHeaders(response, POLICY);
    assert.ok(!body.includes('<script'));
  });

  it('allows its inline script only when it approves each code at once', async () => {
    const { response, body } = await devicePage(deviceRoutes(true), 'ABCD-2345');
    assertPageHeaders(response, `${POLICY}; script-src 'unsafe-inline'`);
    assert.ok(body.includes('<script>setTimeout(() => document.forms[0].submit(), 500);</script>'));
  });
});

describe('POST /device/approve', () => {
  const app = deviceRoutes(false);

  it('answers an approval with the headers every page carries', async () => {
    const started = await app.request('/oauth2/device_authorization', { method: 'POST' });
    const { user_code } = await started.json() as { user_code: string };
    const response = await app.request('/device/approve', { method: 'POST', body: new URLSearchParams({ user_code }) });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Approved/);
    assertPageHeaders(response, POLICY);
  });

  it('answers a code it does not hold with the same headers', async () => {
    // 1 is not among a code's characters, so the server never issued this one
    const response = await app.request('/device/approve', { method: 'POST', body: new URLSearchParams({ user_code: 'ZZZZ-1111' }) });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /Invalid or Expired Code/);
    assertPageHeaders(response, POLICY);
  });
});
