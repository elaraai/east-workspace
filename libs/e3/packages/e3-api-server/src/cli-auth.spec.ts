/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * `e3-api-server`'s authentication flags fail closed: a combination that does
 * not give one kind of authentication whole is refused, naming what is
 * wrong, and the development login is refused off loopback unless the network
 * is allowed. The line the server starts with says which authentication it
 * runs with.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { authenticationLine, resolveCliAuth, type CliAuthOptions } from './cli-auth.js';

/** The flags of a server given none of the authentication ones, on localhost. */
const BASE: CliAuthOptions = { host: 'localhost', port: 3000, tokenExpiry: '1h', refreshTokenExpiry: '90d' };

describe('resolveCliAuth', () => {
  it('gives no authentication when no authentication flag is given', () => {
    assert.deepEqual(resolveCliAuth(BASE), { auth: { type: 'none' } });
    assert.deepEqual(resolveCliAuth({ ...BASE, host: '0.0.0.0' }), { auth: { type: 'none' } });
  });

  it('gives external tokens when --auth-key, --auth-issuer and --auth-audience are all given', () => {
    assert.deepEqual(resolveCliAuth({ ...BASE, authKey: 'key.pem', authIssuer: 'https://issuer.example', authAudience: 'e3' }), {
      auth: { type: 'external', auth: { publicKeyPath: 'key.pem', issuer: 'https://issuer.example', audience: 'e3' } },
    });
  });

  it('refuses one or two of the --auth-* flags, naming the ones missing', () => {
    const cases: [Partial<CliAuthOptions>, string][] = [
      [{ authKey: 'key.pem' }, '--auth-issuer and --auth-audience are missing'],
      [{ authIssuer: 'iss' }, '--auth-key and --auth-audience are missing'],
      [{ authAudience: 'aud' }, '--auth-key and --auth-issuer are missing'],
      [{ authKey: 'key.pem', authIssuer: 'iss' }, '--auth-audience is missing'],
      [{ authKey: 'key.pem', authAudience: 'aud' }, '--auth-issuer is missing'],
      [{ authIssuer: 'iss', authAudience: 'aud' }, '--auth-key is missing'],
    ];
    for (const [flags, named] of cases) {
      assert.deepEqual(resolveCliAuth({ ...BASE, ...flags }), {
        error: `External authentication needs --auth-key, --auth-issuer and --auth-audience together: ${named}`,
      }, JSON.stringify(flags));
    }
  });

  it('counts an --auth-* flag given empty as missing', () => {
    assert.deepEqual(resolveCliAuth({ ...BASE, authKey: 'key.pem', authIssuer: '', authAudience: 'aud' }), {
      error: 'External authentication needs --auth-key, --auth-issuer and --auth-audience together: --auth-issuer is missing',
    });
    assert.deepEqual(resolveCliAuth({ ...BASE, authKey: '', authIssuer: '', authAudience: '' }), {
      error: 'External authentication needs --auth-key, --auth-issuer and --auth-audience together: --auth-key, --auth-issuer and --auth-audience are missing',
    });
  });

  it('gives the development login on a loopback name', () => {
    for (const host of ['localhost', '127.0.0.1', '::1']) {
      assert.deepEqual(resolveCliAuth({ ...BASE, host, oidc: true, tokenExpiry: '15m', refreshTokenExpiry: '7d' }), {
        auth: { type: 'oidc', oidc: { baseUrl: `http://${host}:3000`, tokenExpiry: '15m', refreshTokenExpiry: '7d' } },
      }, host);
    }
  });

  it('refuses the development login on any other address, saying what it does and how to allow it', () => {
    for (const host of ['0.0.0.0', '192.168.1.20', 'files.example']) {
      assert.deepEqual(resolveCliAuth({ ...BASE, host, oidc: true }), {
        error: `--oidc is a development login that approves any device code for whoever can reach the server, and --host ${host} lets the network reach it.\n`
          + 'Bind to localhost, or give --oidc-allow-network as well to serve it on a trusted development network.',
      }, host);
    }
  });

  it('gives the development login on any other address with --oidc-allow-network', () => {
    assert.deepEqual(resolveCliAuth({ ...BASE, host: '192.168.1.20', oidc: true, oidcAllowNetwork: true }), {
      auth: { type: 'oidc', oidc: { baseUrl: 'http://192.168.1.20:3000', tokenExpiry: '1h', refreshTokenExpiry: '90d' } },
    });
  });

  it('refuses --oidc with any of the --auth-* flags', () => {
    assert.deepEqual(resolveCliAuth({ ...BASE, oidc: true, authKey: 'key.pem', authIssuer: 'iss', authAudience: 'aud' }), {
      error: '--oidc and --auth-key, --auth-issuer, --auth-audience are two kinds of authentication: give --oidc, or all of --auth-key, --auth-issuer and --auth-audience',
    });
    assert.deepEqual(resolveCliAuth({ ...BASE, oidc: true, authIssuer: 'iss' }), {
      error: '--oidc and --auth-issuer are two kinds of authentication: give --oidc, or all of --auth-key, --auth-issuer and --auth-audience',
    });
  });
});

describe('authenticationLine', () => {
  it('names the external tokens\' issuer', () => {
    assert.equal(
      authenticationLine({ type: 'external', auth: { publicKeyPath: 'key.pem', issuer: 'https://issuer.example', audience: 'e3' } }, 'localhost', 3000),
      'Authentication: external tokens (issuer https://issuer.example)',
    );
  });

  it('says the development login approves any device code', () => {
    assert.equal(
      authenticationLine({ type: 'oidc', oidc: { baseUrl: 'http://localhost:3000' } }, 'localhost', 3000),
      'Authentication: development login (--oidc) — approves any device code',
    );
  });

  it('says who has access without authentication', () => {
    assert.equal(
      authenticationLine({ type: 'none' }, '0.0.0.0', 8080),
      'Authentication: none — anyone who can reach http://0.0.0.0:8080 has full access',
    );
  });
});
