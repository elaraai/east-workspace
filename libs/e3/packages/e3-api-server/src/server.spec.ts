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
 * its own budget go when it stops (#1837).
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DictType, IntegerType, decodeBeast2For, encodeBeast2For, none, some, toEastTypeValue, variant } from '@elaraai/east';
import { LocalStorage, repoInit } from '@elaraai/e3-core';
import { encodeInSegmentsOf, storeSegmentsOf } from '@elaraai/e3-core/test';
import { E3_RELEASE, PackageObjectType, RepositoryRecordType, WorkspaceRecordType } from '@elaraai/e3-types';
import { decodedSegmentStats } from './handlers/segments.js';
import { createServer } from './server.js';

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
  })));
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
