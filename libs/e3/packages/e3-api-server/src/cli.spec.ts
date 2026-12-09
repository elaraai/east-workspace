/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * `e3-api-server` itself: it reports its package's version, refuses to start
 * on authentication flags that do not give one kind of authentication whole,
 * and states the authentication it runs with as it starts.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoInit } from '@elaraai/e3-core';

const cli = fileURLToPath(new URL('./cli.js', import.meta.url));

/**
 * Starts `e3-api-server` over a fresh repository on a free port, waits for the
 * line it states its authentication in, stops it, and answers that line.
 *
 * @param args - Flags beyond the repository and the port
 * @param env - Environment beyond the test's own
 * @returns The line, and every line it printed up to it
 */
async function startupLines(args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ line: string; printed: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'e3-api-server-cli-'));
  try {
    assert.equal(repoInit(join(dir, 'repo')).success, true);
    const child = spawn(process.execPath, [cli, '--repo', join(dir, 'repo'), '--port', '0', ...args], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    try {
      return await new Promise((resolve, reject) => {
        child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
          stdout += chunk;
          const line = stdout.split('\n').find((l) => l.startsWith('Authentication: '));
          if (line !== undefined) resolve({ line, printed: stdout });
        });
        child.once('exit', (code) => reject(new Error(`e3-api-server exited ${code} before it started:\n${stdout}\n${stderr}`)));
      });
    } finally {
      child.kill('SIGTERM');
      await exited;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('e3-api-server', () => {
  it('reports its package\'s version', () => {
    const { version } = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')) as { version: string };
    const run = spawnSync(process.execPath, [cli, '--version'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout.trim(), version);
  });

  it('refuses to start on one or two of the --auth-* flags, naming the ones missing', () => {
    const run = spawnSync(process.execPath, [cli, '--repo', '/nonexistent', '--auth-key', 'key.pem', '--auth-issuer', 'iss'], { encoding: 'utf8' });
    assert.equal(run.status, 1, run.stderr);
    assert.equal(run.stderr, 'Error: External authentication needs --auth-key, --auth-issuer and --auth-audience together: --auth-audience is missing\n');
  });

  it('refuses to start the development login off loopback without --oidc-allow-network', () => {
    const run = spawnSync(process.execPath, [cli, '--repo', '/nonexistent', '--oidc', '--host', '0.0.0.0'], { encoding: 'utf8' });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /^Error: --oidc is a development login that approves any device code for whoever can reach the server, and --host 0\.0\.0\.0 lets the network reach it\.\n/);
    assert.match(run.stderr, /--oidc-allow-network/);
  });

  it('refuses to start with --oidc and the --auth-* flags together', () => {
    const run = spawnSync(process.execPath, [cli, '--repo', '/nonexistent', '--oidc', '--auth-key', 'key.pem', '--auth-issuer', 'iss', '--auth-audience', 'aud'], { encoding: 'utf8' });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /^Error: --oidc and --auth-key, --auth-issuer, --auth-audience are two kinds of authentication/);
  });

  it('states as it starts that it runs without authentication, and who has access', async () => {
    const { line, printed } = await startupLines([]);
    const listening = /^e3-api-server listening on (http:\/\/localhost:\d+)$/m.exec(printed);
    assert.ok(listening, printed);
    assert.equal(line, `Authentication: none — anyone who can reach ${listening[1]} has full access`);
  });

  it('states as it starts that it runs the development login', async () => {
    const { line } = await startupLines(['--oidc'], { E3_AUTH_AUTO_APPROVE: '' });
    assert.equal(line, 'Authentication: development login (--oidc) — approves any device code');
  });
});
