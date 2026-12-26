/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Real processes killed in a mutation's launch (#1990, C11).
 *
 * A Save of a record is made on a real east-c over a repository on disk, and
 * `SIGKILL` is sent at random instants from the moment its launch starts: to
 * the runner, with e3 looking on, which says so and makes no Save of it unless
 * the runner was done; and to the `e3 mutate` process that started it, which
 * can tidy nothing. After each the record is exactly the state before the
 * write or the state after it, the write is made again, and at the end a sweep
 * leaves nothing of what was abandoned.
 *
 * Each write is made to a second workspace too, with nothing killed, so the
 * state after it is known by its hash.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  LocalStorage, LocalTaskRunner, recordMutate, repoGc, repoInit, sweepScratchDirs, verifyRecord, workspaceCreate, workspaceDeploy,
  type MutationOutcome,
} from '@elaraai/e3-core';
import { alive, createTestDir, exitsWithin, removeTestDir, spawnE3Command } from './helpers.js';
import { eastCDoing, firstJobs, importJobs, jobId, jobOf, jobsOf, noScripts, patchOf, pidTo, stateOf, type Jobs } from './record-jobs.js';

const ROWS = 20_000;
const KILLS = 10;

describe('a Save whose processes are killed in its launch', { skip: noScripts }, () => {
  let dir: string;
  let repo: string;
  let storage: LocalStorage;
  let eastCAsBefore: () => void;
  /** Where a runner writes its pid as it starts. */
  let started: string;
  let rows: Jobs;

  beforeEach(async () => {
    dir = createTestDir();
    repo = join(dir, 'repo');
    started = join(dir, 'started');
    mkdirSync(dir, { recursive: true });
    assert.ok(repoInit(repo).success);
    storage = new LocalStorage();
    eastCAsBefore = eastCDoing(dir, pidTo(started));
    await importJobs(storage, repo, dir, 1);
    rows = firstJobs(ROWS);
    for (const workspace of ['ws', 'control']) {
      await workspaceCreate(storage, repo, workspace);
      await workspaceDeploy(storage, repo, workspace, 'jobs', '1.0.0', { runner: new LocalTaskRunner(repo) });
      assert.equal((await save(workspace, patchOf(jobsOf([]), rows))).kind, 'committed');
    }
    rmSync(started, { force: true });
  });
  afterEach(() => {
    eastCAsBefore();
    removeTestDir(dir);
  });

  const save = (workspace: string, patch: Uint8Array): Promise<MutationOutcome> =>
    recordMutate(storage, new LocalTaskRunner(repo), repo, workspace, 'jobs', 'patch', [patch], { actor: 'kill', maxAttempts: 1 });

  /** The Save numbered `n`: a row in ten moved to another press, so every
   *  segment of each collection is written again. */
  function nextSave(n: number): { patch: Uint8Array; next: Jobs } {
    const next = jobsOf(rows);
    for (let i = n % 10; i < ROWS; i += 10) next.set(jobId(i), jobOf(i, n));
    return { patch: patchOf(rows, next), next };
  }

  /** The state a Save leaves with nothing killed, which the control makes. Its
   *  program is answered from the cache, and a launch of its own applies what
   *  the program emitted: that runner's pid is taken away, being no kill's. */
  async function unharmed(patch: Uint8Array): Promise<string> {
    const outcome = await save('control', patch);
    rmSync(started, { force: true });
    if (outcome.kind !== 'committed') assert.fail(JSON.stringify(outcome));
    return outcome.stateHash;
  }

  /** The pid of a launch's runner, as soon as it starts. */
  async function launchStarts(): Promise<number> {
    const deadline = Date.now() + 60_000;
    while (!existsSync(started)) {
      assert.ok(Date.now() < deadline, 'a launch starts');
      await delay(1);
    }
    const pid = Number(readFileSync(started, 'utf8'));
    rmSync(started);
    return pid;
  }

  /** Sends SIGKILL, unless the process has gone. */
  function killed(pid: number): boolean {
    try {
      return process.kill(pid, 'SIGKILL');
    } catch {
      return false;
    }
  }

  /** How long the launch of one of these Saves runs, in ms. */
  async function launchTakes(): Promise<number> {
    const { patch, next } = nextSave(1);
    const saving = save('ws', patch);
    const pid = await launchStarts();
    const from = performance.now();
    while (alive(pid)) await delay(1);
    const took = performance.now() - from;
    assert.equal((await saving).kind, 'committed');
    await unharmed(patch);
    rows = next;
    return took;
  }

  /** When the kill numbered `k` is sent, in ms: the first at once, and each at
   *  random in its own part of a span, so together they cover it. */
  const instant = (k: number, span: number): number => k === 0 ? 0 : ((k + Math.random()) / KILLS) * span;

  /** Asserts the record is whole, and that a sweep leaves nothing abandoned. */
  async function assertSwept(): Promise<void> {
    await repoGc(storage, repo, { minAge: 0 });
    assert.equal((await repoGc(storage, repo, { minAge: 0 })).deletedObjects, 0, 'one sweep takes every object no state names');
    assert.equal(await sweepScratchDirs(repo), 0, 'and every directory a launch left');
    const report = await verifyRecord(storage, repo, 'ws', 'jobs', { tier: 'equivalence' });
    assert.deepEqual(report.issues.map((issue) => issue.message), [], 'each index is what a rebuild holds');
  }

  it('fails a Save whose runner is killed at any instant before it is done, saying so, the record as it was, and the Save is made again', async (t) => {
    const span = await launchTakes();
    let failed = 0;
    for (let k = 0; k < KILLS; k++) {
      const { patch, next } = nextSave(k + 2);
      const was = await stateOf(storage, repo, 'ws');
      const saving = save('ws', patch);
      const pid = await launchStarts();
      await delay(instant(k, span));
      killed(pid);
      let outcome = await saving;
      if (outcome.kind !== 'committed') {
        failed++;
        assert.ok(outcome.kind === 'failed' && outcome.stderr.endsWith('e3: runner killed by SIGKILL\n'), JSON.stringify(outcome));
        assert.equal(await stateOf(storage, repo, 'ws'), was, 'the record is as it was');
        outcome = await save('ws', patch);
        rmSync(started, { force: true });
      }
      assert.ok(outcome.kind === 'committed', JSON.stringify(outcome));
      assert.equal(outcome.stateHash, await unharmed(patch), 'to the bytes of a Save with nothing killed');
      rows = next;
    }
    t.diagnostic(`${failed} of ${KILLS} kills came before a launch was done, which runs about ${Math.round(span)} ms`);
    assert.ok(failed > 0, 'the kill made as the launch starts does');
    await assertSwept();
  });

  it('leaves the record before or after a Save whose e3 is killed at any instant, and the Save is made again', async (t) => {
    const span = await launchTakes();
    let before = 0;
    for (let k = 0; k < KILLS; k++) {
      const { patch, next } = nextSave(k + 2);
      const file = join(dir, `save-${k}.beast2`);
      writeFileSync(file, patch);
      const was = await stateOf(storage, repo, 'ws');
      const proc = spawnE3Command(['mutate', repo, 'jobs.patch', file, '-w', 'ws'], dir);
      try {
        const runner = await launchStarts();
        // Long past the launch's own time, as what it wrote is stored and committed
        await delay(instant(k, 5 * span));
        killed(proc.pid);
        await proc.result;
        assert.ok(await exitsWithin(runner, 30_000), 'the runner goes with the e3 that started it');
      } finally {
        killed(proc.pid);
      }

      const now = await stateOf(storage, repo, 'ws');
      const wanted = await unharmed(patch);
      const again = await save('ws', patch);
      if (now === was) {
        before++;
        assert.ok(again.kind === 'committed', `made again, it commits: ${JSON.stringify(again)}`);
      } else {
        assert.equal(now, wanted, 'the record is as the write leaves it, if not as it was');
        assert.equal(again.kind, 'conflict', 'a write that landed is not made twice');
      }
      assert.equal(await stateOf(storage, repo, 'ws'), wanted, 'the record comes to the bytes of a Save with nothing killed');
      rows = next;
      rmSync(started, { force: true });
    }
    t.diagnostic(`${before} of ${KILLS} kills came before the commit, ${KILLS - before} after it; a launch runs about ${Math.round(span)} ms`);
    assert.ok(before > 0, 'the kill made as the launch starts comes before the commit');
    await assertSwept();
  });
});
