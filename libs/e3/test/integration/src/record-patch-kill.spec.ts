/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Real processes killed in a mutation's patch unit (#1990, C11).
 *
 * A Save of a record is made on a real east-c over a repository on disk, and
 * `SIGKILL` is sent at random instants from the moment its patch unit starts:
 * to the runner, with e3 looking on, and to the `e3 mutate` process that
 * started it, which can tidy nothing. After each the record is exactly the
 * state before the write or the state after it, the write is made again, and
 * at the end a sweep leaves nothing of what was abandoned.
 *
 * Each write is made to a second workspace too, with nothing killed, so the
 * state after it is known by its hash.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  DateTimeType, DictType, OptionType, PatchType, SortedMap, StringType, StructType, compareFor, diffFor, encodeBeast2For, some, type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import {
  LocalStorage, LocalTaskRunner, packageImport, recordMutate, repoGc, repoInit, sweepScratchDirs, verifyRecord, workspaceCreate, workspaceDeploy,
  type MutationOutcome,
} from '@elaraai/e3-core';
import { alive, createTestDir, exitsWithin, removeTestDir, spawnE3Command } from './helpers.js';

const JobType = StructType({ press: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });
const JobsType = DictType(StringType, JobType);
type Jobs = ValueTypeOf<typeof JobsType>;
const jobs = e3.record('jobs', JobsType, {
  initial: new SortedMap([], compareFor(StringType)),
  indexes: (index) => ({
    by_press: index.on(['press']),
    press_load: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'day' }),
  }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});

const ROWS = 20_000;
const KILLS = 10;

const jobId = (i: number): string => `j-${String(i).padStart(6, '0')}`;
function jobOf(i: number, save: number): ValueTypeOf<typeof JobType> {
  const start = Date.UTC(2026, 0, 1 + (i % 28), i % 24);
  return { press: `P${(i + 7 * save) % 400}`, start: some(new Date(start)), end: some(new Date(start + (1 + (i % 40)) * 3_600_000)) };
}

const onPath = spawnSync('east-c', ['version'], { stdio: 'ignore' }).status === 0;

describe('a Save whose processes are killed in its patch unit', {
  skip: process.platform === 'win32' ? 'the runner here is started by a POSIX shell script' : onPath ? false : 'no east-c on PATH',
}, () => {
  let dir: string;
  let repo: string;
  let storage: LocalStorage;
  /** Where the runner of a patch unit writes its pid as it starts. */
  let patching: string;
  let rows: Jobs;

  beforeEach(async () => {
    dir = createTestDir();
    repo = join(dir, 'repo');
    patching = join(dir, 'patching');
    mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true });
    assert.ok(repoInit(repo).success);
    storage = new LocalStorage();
    // Found ahead of any other: the real east-c, in whose process it says that
    // a patch unit starts
    const eastC = execFileSync('sh', ['-c', 'command -v east-c'], { encoding: 'utf8' }).trim();
    writeFileSync(join(dir, 'node_modules', '.bin', 'east-c'), [
      '#!/bin/sh',
      'case "$*" in',
      `  *patch-unit.beast2*) echo $$ > ${JSON.stringify(`${patching}.new`)} && mv ${JSON.stringify(`${patching}.new`)} ${JSON.stringify(patching)} ;;`,
      'esac',
      `exec ${JSON.stringify(eastC)} "$@"`,
      '',
    ].join('\n'), { mode: 0o755 });

    const zip = join(dir, 'kill.zip');
    await e3.export(e3.package('kill', '1.0.0', jobs), zip);
    await packageImport(storage, repo, zip);
    rows = new SortedMap(Array.from({ length: ROWS }, (_, i) => [jobId(i), jobOf(i, 0)] as [string, ValueTypeOf<typeof JobType>]), compareFor(StringType));
    for (const workspace of ['ws', 'control']) {
      await workspaceCreate(storage, repo, workspace);
      await workspaceDeploy(storage, repo, workspace, 'kill', '1.0.0', { runner: new LocalTaskRunner(repo) });
      assert.equal((await save(workspace, patchOf(new SortedMap([], compareFor(StringType)), rows))).kind, 'committed');
    }
    rmSync(patching, { force: true });
  });
  afterEach(() => {
    removeTestDir(dir);
  });

  const patchOf = (from: Jobs, to: Jobs): Uint8Array => encodeBeast2For(PatchType(JobsType))(diffFor(JobsType)(from, to));
  const save = (workspace: string, patch: Uint8Array, runner = new LocalTaskRunner(repo)): Promise<MutationOutcome> =>
    recordMutate(storage, runner, repo, workspace, 'jobs', 'patch', [patch], { actor: 'kill', maxAttempts: 1 });

  async function stateOf(workspace: string): Promise<string> {
    const ref = await storage.datasets.read(repo, workspace, 'records/jobs');
    assert.ok(ref?.type === 'value');
    return ref.value.hash;
  }

  /** The Save numbered `n`: a row in ten moved to another press, so every
   *  segment of each collection is written again. */
  function nextSave(n: number): { patch: Uint8Array; next: Jobs } {
    const next = new SortedMap(rows, compareFor(StringType));
    for (let i = n % 10; i < ROWS; i += 10) next.set(jobId(i), jobOf(i, n));
    return { patch: patchOf(rows, next), next };
  }

  /** The pid of the patch unit's runner, as soon as it starts. */
  async function patchStarts(): Promise<number> {
    const deadline = Date.now() + 60_000;
    while (!existsSync(patching)) {
      assert.ok(Date.now() < deadline, 'a patch unit starts');
      await delay(1);
    }
    const pid = Number(readFileSync(patching, 'utf8'));
    rmSync(patching);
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

  /** How long a patch unit of these Saves runs, in ms. */
  async function patchTakes(): Promise<number> {
    const { patch, next } = nextSave(1);
    const saving = save('ws', patch);
    const pid = await patchStarts();
    const started = performance.now();
    while (alive(pid)) await delay(1);
    const took = performance.now() - started;
    assert.equal((await saving).kind, 'committed');
    assert.equal((await save('control', patch)).kind, 'committed');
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

  it('commits a Save whose runner is killed at any instant, the patch run again on another', async (t) => {
    const span = await patchTakes();
    let hits = 0;
    for (let k = 0; k < KILLS; k++) {
      const { patch, next } = nextSave(k + 2);
      const saving = save('ws', patch);
      const pid = await patchStarts();
      await delay(instant(k, span));
      if (killed(pid)) hits++;
      const outcome = await saving;
      assert.ok(outcome.kind === 'committed', JSON.stringify(outcome));
      const wanted = await save('control', patch);
      assert.ok(wanted.kind === 'committed');
      assert.equal(outcome.stateHash, wanted.stateHash, 'to the bytes of a Save with nothing killed');
      rows = next;
    }
    t.diagnostic(`${hits} of ${KILLS} kills reached a patch unit, which runs about ${Math.round(span)} ms`);
    assert.ok(hits > 0, 'the kill made as the unit starts reaches it');
    await assertSwept();
  });

  it('leaves the record before or after a Save whose e3 is killed at any instant, and the Save is made again', async (t) => {
    const span = await patchTakes();
    let before = 0;
    for (let k = 0; k < KILLS; k++) {
      const { patch, next } = nextSave(k + 2);
      const file = join(dir, `save-${k}.beast2`);
      writeFileSync(file, patch);
      const was = await stateOf('ws');
      const proc = spawnE3Command(['mutate', repo, 'jobs.patch', file, '-w', 'ws'], dir);
      try {
        const runner = await patchStarts();
        // Long past the unit's own time, as what it wrote is stored and committed
        await delay(instant(k, 5 * span));
        killed(proc.pid);
        await proc.result;
        assert.ok(await exitsWithin(runner, 30_000), 'the runner goes with the e3 that started it');
      } finally {
        killed(proc.pid);
      }

      const now = await stateOf('ws');
      const wanted = await save('control', patch);
      assert.ok(wanted.kind === 'committed');
      const again = await save('ws', patch);
      if (now === was) {
        before++;
        assert.ok(again.kind === 'committed', `made again, it commits: ${JSON.stringify(again)}`);
      } else {
        assert.equal(now, wanted.stateHash, 'the record is as the write leaves it, if not as it was');
        assert.equal(again.kind, 'conflict', 'a write that landed is not made twice');
      }
      assert.equal(await stateOf('ws'), wanted.stateHash, 'the record comes to the bytes of a Save with nothing killed');
      rows = next;
      rmSync(patching, { force: true });
    }
    t.diagnostic(`${before} of ${KILLS} kills came before the commit, ${KILLS - before} after it; a patch unit runs about ${Math.round(span)} ms`);
    assert.ok(before > 0, 'the kill made as the unit starts comes before the commit');
    await assertSwept();
  });
});
