/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * `e3-api-server` itself: it reports its package's version, refuses to start
 * on authentication flags that do not give one kind of authentication whole,
 * states the authentication it runs with as it starts, and answers each name
 * `--allowed-host` gives as well as the loopback names.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoInit } from '@elaraai/e3-core';
import { getWithHost } from './loopback.test-utils.js';

const cli = fileURLToPath(new URL('./cli.js', import.meta.url));

/** What `e3-api-server` printed as it started. */
interface Started {
  /** The line it states its authentication in */
  line: string;
  /** Every line it printed up to it */
  printed: string;
  /** The port it listens on */
  port: number;
}

/**
 * Starts `e3-api-server` over a fresh repository on a free port, waits for the
 * line it states its authentication in, runs the body while it serves, and
 * stops it.
 *
 * @param args - Flags beyond the repository and the port
 * @param env - Environment beyond the test's own
 * @param body - What to do while it serves
 * @returns What the body answers
 */
async function whileServing<T>(args: string[], env: NodeJS.ProcessEnv, body: (started: Started) => Promise<T>): Promise<T> {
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
      const started = await new Promise<Started>((resolve, reject) => {
        child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
          stdout += chunk;
          const line = stdout.split('\n').find((l) => l.startsWith('Authentication: '));
          const listening = /^e3-api-server listening on http:\/\/[^\n]*:(\d+)$/m.exec(stdout);
          if (line !== undefined && listening !== null) resolve({ line, printed: stdout, port: Number(listening[1]) });
        });
        child.once('exit', (code) => reject(new Error(`e3-api-server exited ${code} before it started:\n${stdout}\n${stderr}`)));
      });
      return await body(started);
    } finally {
      child.kill('SIGTERM');
      await exited;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Starts `e3-api-server` as {@link whileServing} does, and answers what it printed as it started. */
function startupLines(args: string[], env: NodeJS.ProcessEnv = {}): Promise<Started> {
  return whileServing(args, env, async (started) => started);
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

  it('answers each name --allowed-host gives, repeated, as well as the loopback names', async () => {
    // On 127.0.0.1, where getWithHost asks: `localhost`, the default, is ::1 alone on some machines
    await whileServing(['--host', '127.0.0.1', '--allowed-host', 'files.example', '--allowed-host', 'Proxy.Example'], {}, async ({ port }) => {
      for (const host of ['files.example', `proxy.example:${port}`, `localhost:${port}`]) {
        assert.equal((await getWithHost(port, '/api/repos', host)).status, 200, host);
      }
      assert.equal((await getWithHost(port, '/api/repos', 'other.example')).status, 421);
    });
  });

  it('refuses to start on an --allowed-host that names a port', () => {
    const run = spawnSync(process.execPath, [cli, '--repo', '/nonexistent', '--allowed-host', 'files.example:8443'], { encoding: 'utf8' });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /an allowed host is a host name or an IP address with no port, as files\.example, got 'files\.example:8443'/);
  });
});
