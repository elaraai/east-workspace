/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A server opens a repository before it serves it, as the CLI does: the one it
 * serves alone when it starts, and each of several at every request to it. One
 * this e3 cannot open is refused, naming the release that applied the upgrade
 * it does not know. A weight of kept segments no read could keep to is refused
 * as the server is made, before it opens a repository, and a malformed
 * `--kept-segments` before it serves anything; the segments a server kept to
 * its own budget go when it stops (#1837). With auth, the repository list
 * needs a token as each repository's routes do; and a server bound to a
 * loopback name answers only requests addressed to one, or to a name it is
 * told to answer to as well.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DictType, IntegerType, decodeBeast2For, encodeBeast2For, none, some, toEastTypeValue, variant } from '@elaraai/east';
import { LocalStorage, repoInit } from '@elaraai/e3-core';
import { encodeInSegmentsOf, storeSegmentsOf } from '@elaraai/e3-core/test';
import { E3_RELEASE, PackageObjectType, RepositoryRecordType, WorkspaceRecordType } from '@elaraai/e3-types';
import { generateKeyPair, signJwt } from './auth/keys.js';
import { decodedSegmentStats } from './handlers/segments.js';
import { getWithHost, statusLineWithoutHost } from './loopback.test-utils.js';
import { createServer, type ServerConfig } from './server.js';

/** Records that e3 999.0.0 applied an upgrade to the repository this e3 does not know. */
function upgradedByNewer(repoPath: string): void {
  const file = join(repoPath, 'repository.beast2');
  const record = decodeBeast2For(RepositoryRecordType)(readFileSync(file));
  writeFileSync(file, encodeBeast2For(RepositoryRecordType)({
    ...record, upgrades: [...record.upgrades, { name: 'from-a-newer-e3', release: '999.0.0' }],
  }));
}

const refusal = (repoPath: string) => `the repository at ${repoPath} has had the upgrade "from-a-newer-e3", which e3 999.0.0 applied ` +
  `and this e3, ${E3_RELEASE}, does not know — open it with e3 999.0.0 or a newer one`;

describe('a server opens the repositories it serves', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'e3-server-open-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses to serve one repository this e3 cannot open, naming the release that upgraded it', async () => {
    const repoPath = join(dir, 'repo');
    assert.equal(repoInit(repoPath).success, true);
    upgradedByNewer(repoPath);

    await assert.rejects(createServer({ singleRepoPath: repoPath, port: 0 }), { name: 'RepoLayoutError', message: refusal(repoPath) });
  });

  it('refuses each of several repositories this e3 cannot open at a request to it, naming the release that upgraded it', async () => {
    assert.equal(repoInit(join(dir, 'newer')).success, true);
    upgradedByNewer(join(dir, 'newer'));
    const server = await createServer({ reposDir: dir, port: 0, host: '127.0.0.1' });
    await server.start();
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/api/repos/newer/workspaces`);
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: { type: 'internal', message: refusal(join(dir, 'newer')) } });
    } finally {
      await server.stop();
    }
  });
});

/** Deploys workspace `ws` of a repository with one input, `.inputs.halves`: 500 even numbers, each holding its half, in six segments. */
async function seedHalves(repoPath: string): Promise<void> {
  const storage = new LocalStorage();
  const type = DictType(IntegerType, IntegerType);
  const halves = new Map<bigint, bigint>();
  for (let half = 0n; half < 500n; half++) halves.set(2n * half, half);
  const ref = variant('value', { hash: await storeSegmentsOf(storage, repoPath, encodeInSegmentsOf(type, 97)(halves)), versions: new Map() });
  const structure = variant('struct', new Map([
    ['inputs', variant('struct', new Map([['halves', variant('value', { type: toEastTypeValue(type), writable: true })]]))],
  ]));
  const packageHash = await storage.objects.write(repoPath, encodeBeast2For(PackageObjectType)({
    tasks: new Map(), data: { structure, refs: new Map([['inputs/halves', ref]]) }, functions: new Map(), records: new Map(), sources: new Map(),
  }));
  await storage.refs.workspaceWrite(repoPath, 'ws', encodeBeast2For(WorkspaceRecordType)(some({
    packageName: 'halves', packageVersion: '1.0.0', packageHash, deployedAt: new Date(0), currentRunId: none,
  })), null);
  await storage.datasets.write(repoPath, 'ws', 'inputs/halves', ref);
}

describe('a server\'s kept segments (#1837)', () => {
  it('refuses a weight that is no positive whole number of bytes, naming it, before it opens the repository', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'e3-server-kept-'));
    try {
      // No repository is there: one opened first would be refused as none.
      for (const keptSegmentsBytes of [0, 1.5]) {
        await assert.rejects(createServer({ singleRepoPath: join(dir, 'repo'), port: 0, keptSegmentsBytes }), {
          name: 'RangeError', message: `the kept segments' budget must be a positive whole number of bytes, got ${keptSegmentsBytes}`,
        });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('lets go of the segments it kept to its own budget when it stops', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'e3-server-kept-'));
    try {
      const repoPath = join(dir, 'repo');
      assert.equal(repoInit(repoPath).success, true);
      await seedHalves(repoPath);
      const server = await createServer({ singleRepoPath: repoPath, port: 0, host: '127.0.0.1', keptSegmentsBytes: 1024 * 1024 });
      const before = decodedSegmentStats();
      await server.start();
      try {
        const response = await fetch(`http://127.0.0.1:${server.port}/api/repos/default/workspaces/ws/datasets/inputs/halves?page=true&offset=0&limit=500`);
        assert.equal(response.status, 200, await response.clone().text());
        await response.arrayBuffer();
        assert.equal(decodedSegmentStats().segments - before.segments, 6, 'its read keeps the six segments it walked');
      } finally {
        await server.stop();
      }
      const stopped = decodedSegmentStats();
      assert.deepEqual([stopped.segments, stopped.weight], [before.segments, before.weight], 'and its stop lets them go');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('e3-api-server refuses a malformed --kept-segments before it serves anything, naming it', () => {
    const cli = fileURLToPath(new URL('./cli.js', import.meta.url));
    for (const value of ['big', '0', '-1G']) {
      const run = spawnSync(process.execPath, [cli, '--repo', '/nonexistent', '--kept-segments', value], { encoding: 'utf8' });
      assert.equal(run.status, 1, run.stderr);
      assert.match(run.stderr, new RegExp(`^Error: --kept-segments must be a size in bytes, or with a K, M, G or T suffix \\(binary units, as 2G\\), got '${value}'$`, 'm'));
    }
  });
});

/**
 * Starts a server over a fresh directory holding one repository, `one`, runs
 * the body against it, and stops it and removes the directory.
 *
 * @param config - The server's configuration, less its repositories and port
 * @param body - What to do with the server, given its port and directory
 */
async function withServer(config: Omit<ServerConfig, 'reposDir' | 'port'>, body: (port: number, dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'e3-server-auth-'));
  try {
    const reposDir = join(dir, 'repos');
    mkdirSync(reposDir);
    assert.equal(repoInit(join(reposDir, 'one')).success, true);
    const server = await createServer({ ...config, reposDir, port: 0 });
    await server.start();
    try {
      await body(server.port, dir);
    } finally {
      await server.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('a server with auth answers its repository list only to a valid token', () => {
  const ISSUER = 'e3-server-spec';
  const AUDIENCE = 'e3-server-spec';

  it('refuses the list without a token, and answers it with one, with external tokens', async () => {
    const keys = generateKeyPair();
    const dir = mkdtempSync(join(tmpdir(), 'e3-server-key-'));
    try {
      const publicKeyPath = join(dir, 'public.pem');
      writeFileSync(publicKeyPath, keys.publicKey.export({ type: 'spki', format: 'pem' }));
      await withServer({ host: '127.0.0.1', auth: { publicKeyPath, issuer: ISSUER, audience: AUDIENCE } }, async (port) => {
        const base = `http://127.0.0.1:${port}`;
        const now = Math.floor(Date.now() / 1000);
        const token = signJwt({ sub: 'someone', iss: ISSUER, aud: AUDIENCE, iat: now, nbf: now, exp: now + 3600 }, keys);

        const refused = await fetch(`${base}/api/repos`);
        assert.equal(refused.status, 401);
        assert.equal(refused.headers.get('www-authenticate'), 'Bearer');
        assert.equal(await refused.text(), 'Unauthorized');

        const listed = await fetch(`${base}/api/repos`, { headers: { Authorization: `Bearer ${token}` } });
        assert.equal(listed.status, 200, await listed.clone().text());
        await listed.arrayBuffer();

        // As each repository's routes do; an upload's or a download's URL is
        // its own capability, and needs none
        assert.equal((await fetch(`${base}/api/repos/one/status`)).status, 401);
        const download = await fetch(`${base}/api/downloads/00000000-0000-0000-0000-000000000000`);
        assert.notEqual(download.status, 401);
        await download.arrayBuffer();
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses the list without a token, and answers it with one, with the built-in provider', async () => {
    await withServer({ host: '127.0.0.1', oidc: { baseUrl: 'http://127.0.0.1', autoApprove: true } }, async (port) => {
      const base = `http://127.0.0.1:${port}`;
      const refused = await fetch(`${base}/api/repos`);
      assert.equal(refused.status, 401);
      assert.equal(await refused.text(), 'Unauthorized');

      // A token as `e3 auth login` gets one, its code approved at once
      const started = await fetch(`${base}/oauth2/device_authorization`, { method: 'POST' });
      const { device_code } = await started.json() as { device_code: string };
      const tokens = await fetch(`${base}/oauth2/token`, {
        method: 'POST',
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code }),
      });
      const { access_token, refresh_token } = await tokens.json() as { access_token: string; refresh_token: string };

      const listed = await fetch(`${base}/api/repos`, { headers: { Authorization: `Bearer ${access_token}` } });
      assert.equal(listed.status, 200, await listed.clone().text());
      await listed.arrayBuffer();

      // The refresh token is exchanged at the token endpoint, never presented
      const refreshed = await fetch(`${base}/api/repos`, { headers: { Authorization: `Bearer ${refresh_token}` } });
      assert.equal(refreshed.status, 401);
      assert.equal(refreshed.headers.get('www-authenticate'), 'Bearer error="invalid_token"');
      await refreshed.arrayBuffer();
    });
  });

  it('answers the list to anyone without auth', async () => {
    await withServer({ host: '127.0.0.1' }, async (port) => {
      const listed = await fetch(`http://127.0.0.1:${port}/api/repos`);
      assert.equal(listed.status, 200, await listed.clone().text());
      await listed.arrayBuffer();
    });
  });
});

/** The body of a request the loopback `Host` check refuses, which names no host. */
const MISDIRECTED = 'Misdirected Request: this server does not answer requests addressed to this host\n';

describe('a server bound to a loopback name answers only requests addressed to one', () => {
  it('answers a request whose Host is a loopback name', async () => {
    await withServer({ host: '127.0.0.1' }, async (port) => {
      for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`, 'LOCALHOST', '127.0.0.1']) {
        const { status } = await getWithHost(port, '/api/repos', host);
        assert.equal(status, 200, host);
      }
    });
  });

  it('refuses a request whose Host names another host, 421', async () => {
    await withServer({ host: '127.0.0.1' }, async (port) => {
      for (const host of ['files.example', `files.example:${port}`, `localhost.files.example:${port}`, `127.0.0.1.files.example`, '0.0.0.0']) {
        for (const path of ['/api/repos', '/api/repos/one/status', '/api/downloads/00000000-0000-0000-0000-000000000000']) {
          const { status, body } = await getWithHost(port, path, host);
          assert.equal(status, 421, `${host} ${path}`);
          assert.equal(body, MISDIRECTED);
        }
      }
    });
  });

  it('refuses a request with no Host, 421', async () => {
    await withServer({ host: '127.0.0.1' }, async (port) => {
      assert.match(await statusLineWithoutHost(port, '/api/repos'), /^HTTP\/1\.[01] 421 /);
    });
  });

  it('answers a request whose Host is an allowed host, with or without a port, in any case', async () => {
    await withServer({ host: '127.0.0.1', allowedHosts: ['Files.Example', '[FD00::1]', '192.0.2.7'] }, async (port) => {
      for (const host of [
        // (@hono/node-server refuses an upper-case Host that carries a port, 400, before the check)
        'files.example', `files.example:${port}`, 'FILES.EXAMPLE', '[fd00::1]', `[fd00::1]:${port}`, '192.0.2.7:8443',
        `localhost:${port}`,
      ]) {
        const { status } = await getWithHost(port, '/api/repos', host);
        assert.equal(status, 200, host);
      }
    });
  });

  it('still refuses a request whose Host is neither a loopback name nor an allowed host, 421', async () => {
    await withServer({ host: '127.0.0.1', allowedHosts: ['files.example'] }, async (port) => {
      for (const host of ['other.example', `files.example.other.example:${port}`, `sub.files.example:${port}`, '192.0.2.7']) {
        const { status, body } = await getWithHost(port, '/api/repos', host);
        assert.equal(status, 421, host);
        assert.equal(body, MISDIRECTED);
      }
      assert.match(await statusLineWithoutHost(port, '/api/repos'), /^HTTP\/1\.[01] 421 /);
    });
  });

  it('refuses an allowed host that names a port or is no host name, as the server is made', async () => {
    for (const allowed of ['files.example:8443', '[fd00::1]:8443', 'files example', '', 'files.example/x']) {
      await assert.rejects(createServer({ singleRepoPath: '/nonexistent', allowedHosts: [allowed] }), {
        name: 'RangeError',
        message: `an allowed host is a host name or an IP address with no port, as files.example, got '${allowed}'`,
      }, JSON.stringify(allowed));
    }
  });

  it('checks no Host when bound to any other address, allowed hosts or none', async () => {
    for (const allowedHosts of [undefined, ['files.example']]) {
      await withServer({ host: '0.0.0.0', ...(allowedHosts && { allowedHosts }) }, async (port) => {
        for (const host of ['files.example', `other.example:${port}`]) {
          const { status } = await getWithHost(port, '/api/repos', host);
          assert.equal(status, 200, `${host} with ${JSON.stringify(allowedHosts)}`);
        }
      });
    }
  });
});
