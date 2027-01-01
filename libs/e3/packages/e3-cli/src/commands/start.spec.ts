/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { East, IntegerType, StringType, none, some, variant } from '@elaraai/east';
import e3, { type TaskDef } from '@elaraai/e3';
import type { DataflowExecutionState } from '@elaraai/e3-api-client';
import { LocalStorage, packageImport, workspaceCreate, workspaceDeploy } from '@elaraai/e3-core';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo, withEnv } from '@elaraai/e3-core/test';
import { E3_RELEASE } from '@elaraai/e3-types';
import { followRemoteRun, forcedTasks, partitionLine, startCommand, taskResultLine } from './start.js';

describe('forcedTasks', () => {
  it('forces nothing unless told: --force every task, --force-task the tasks it names', () => {
    assert.equal(forcedTasks({}), undefined);
    assert.equal(forcedTasks({ force: false }), undefined);
    assert.equal(forcedTasks({ force: true }), true);
    assert.deepEqual(forcedTasks({ forceTask: ['import_sales', 'import_stock'] }), ['import_sales', 'import_stock']);
  });

  it('refuses --force with --force-task, which say different things', () => {
    assert.throws(() => forcedTasks({ force: true, forceTask: ['import_sales'] }), {
      message: '--force forces every task the run runs, and --force-task only the tasks it names: give one or the other',
    });
  });
});

const AT = new Date('2026-10-04T00:00:00.000Z');

/**
 * A remote run that has ended with `held` task completions, each its own
 * event, polled as e3 serves it: at most 1,000 past a cursor, its summary
 * naming `last` as its last event, `held` unless a test has it run ahead.
 *
 * @returns Each poll's cursor, and the poll
 */
function endedRun(held: number, last = held): { polls: bigint[]; poll: (since: bigint) => Promise<DataflowExecutionState> } {
  const polls: bigint[] = [];
  const poll = async (since: bigint): Promise<DataflowExecutionState> => {
    polls.push(since);
    if (polls.length > 10) throw new Error('polled on past the run\'s end');
    const from = Number(since);
    const events = Array.from({ length: Math.max(0, Math.min(1_000, held - from)) }, (_, i) =>
      variant('complete', { task: `t${from + i + 1}`, timestamp: AT, duration: 1, peakBytes: none }));
    return {
      runId: 'run-1', status: variant('completed', null), startedAt: AT, completedAt: some(AT), summary: none,
      events, nextSeq: BigInt(from + events.length), lastSeq: BigInt(last), budget: none, waiting: [], splits: [], loops: [],
    };
  };
  return { polls, poll };
}

describe('followRemoteRun', () => {
  it('prints every event of a run that ended before its first poll, polling again at once, before it answers', async (t) => {
    const printed = t.mock.method(console, 'log', () => {});
    let waits = 0;
    const { polls, poll } = endedRun(2_500);
    const ended = await followRemoteRun(poll, () => false, async () => {
      waits++;
    });
    assert.equal(ended?.status.type, 'completed');
    assert.equal(printed.mock.callCount(), 2_500);
    assert.deepEqual(printed.mock.calls.at(-1)?.arguments, ['  [DONE] t2500 [1ms]']);
    assert.deepEqual(polls, [0n, 1_000n, 2_000n]);
    assert.equal(waits, 0, 'no wait between polls that left events');
  });

  it('answers once a poll serves nothing past its cursor, whatever the summary names, rather than poll again at once', async (t) => {
    t.mock.method(console, 'log', () => {});
    // A store whose summary has run ahead of the events it holds.
    const { polls, poll } = endedRun(5, 10);
    const ended = await followRemoteRun(poll, () => false, async () => {});
    assert.equal(ended?.status.type, 'completed');
    assert.deepEqual(polls, [0n, 5n]);
  });

  it('follows a run asked to stop until it has stopped, not as it is stopping (#1286)', async () => {
    const statuses = [variant('running', null), variant('stopping', null), variant('stopping', null), variant('aborted', null)] as const;
    let polls = 0;
    const poll = async (): Promise<DataflowExecutionState> => {
      const status = statuses[Math.min(polls++, statuses.length - 1)]!;
      return {
        runId: 'run-1', status, startedAt: AT, completedAt: status.type === 'aborted' ? some(AT) : none, summary: none,
        events: [], nextSeq: 0n, lastSeq: 0n, budget: none, waiting: [], splits: [], loops: [],
      };
    };
    const ended = await followRemoteRun(poll, () => false, async () => {});
    assert.equal(ended?.status.type, 'aborted');
    assert.equal(polls, 4);
  });
});

const text = e3.input('text', StringType, variant('value', 'four'));

/**
 * Runs one task here, with no rack, in a repository of the test's own.
 *
 * @param env - Environment variables set while it runs
 * @returns The repository, each line the command printed and each it wrote to
 *   stderr, and the exit code it left, `undefined` for none
 */
async function localRun(
  t: TestContext, task: TaskDef, env: Record<string, string> = {},
): Promise<{ repo: string; lines: string[]; errors: string[]; exitCode: typeof process.exitCode }> {
  const repo = createTestRepo();
  const temp = createTempDir();
  t.after(() => {
    removeTestRepo(repo);
    removeTempDir(temp);
  });
  const zip = join(temp, 'package.zip');
  await e3.export(e3.package('local', '1.0.0', task), zip);
  const storage = new LocalStorage();
  await packageImport(storage, repo, zip);
  await workspaceCreate(storage, repo, 'dev');
  await workspaceDeploy(storage, repo, 'dev', 'local', '1.0.0');

  const lines: string[] = [];
  const errors: string[] = [];
  t.mock.method(console, 'log', (...args: unknown[]) => { lines.push(args.map(String).join(' ')); });
  t.mock.method(console, 'error', (...args: unknown[]) => { errors.push(args.map(String).join(' ')); });
  const exitCode = process.exitCode;
  process.exitCode = undefined;
  try {
    // No policy file: the policy is off, and no flag asks for a rack
    await withEnv({ E3_RACK_HOME: join(temp, 'rack-home'), ...env }, () => startCommand(repo, 'dev', {}));
    return { repo, lines, errors, exitCode: process.exitCode };
  } finally {
    process.exitCode = exitCode;
  }
}

describe('a local run without a rack', () => {
  it('runs its tasks and keeps no placement record: no rack/placement directory', async (t) => {
    // A custom task's command, which needs no East runner on this package's path
    const task = e3.customTask('length', [text], StringType, (_$, inputs, output) => East.str`cp ${inputs.get(0n)} ${output}`);
    const { repo, lines, exitCode } = await localRun(t, task);
    assert.equal(exitCode, undefined, lines.join('\n'));
    assert.ok(lines.some((line) => /^ {2}\[DONE\] length/.test(line)), lines.join('\n'));
    assert.ok(!lines.some((line) => line.startsWith('Rack')), 'no rack line');
    assert.equal(existsSync(join(repo, 'rack', 'placement')), false);
  });

  it('lists a task whose runner could not read its unit in the runner\'s words, and says below them what to do', {
    skip: process.platform === 'win32' ? 'the east-c here is a POSIX shell script' : false,
  }, async (t) => {
    const dir = createTempDir();
    t.after(() => removeTempDir(dir));
    const eastC = join(dir, 'east-c');
    writeFileSync(eastC, '#!/bin/sh\necho "Error: the unit is of another type" >&2\nexit 2\n', { mode: 0o755 });
    const task = e3.task('counted', [text], East.function([StringType], IntegerType, ($, value) => value.length()));
    const { errors, exitCode } = await localRun(t, task, { EAST_C_BINARY: eastC });
    assert.equal(exitCode, 1);
    assert.deepEqual(errors, ['', 'Failed tasks:',
      '  counted: the runner exited 2 without recording how its unit ended\nExit code: 2\nstderr:\nError: the unit is of another type\n'
      + `If it could not read its unit, ${eastC} is of a release that e3 ${E3_RELEASE} does not run. `
      + `Lock the project's East at ${E3_RELEASE} and install it, or name another runner where you named this one. `
      + 'Export the package again if the task has an environment.']);
  });
});

describe('a local run\'s completion lines (#1723)', () => {
  const timing = 'granted +12 s · fetched 903 MB (0 B cached) 260 s · booted 3 s · ran 19 s · sent 4 MB 1 s';

  it('say where a rack unit\'s time went after its duration, and nothing more of one that ran here', () => {
    const piece = { phase: 'partition', index: 2, total: 48, completed: 3, state: 'completed', cached: false, duration: 271_204.4 } as const;
    assert.equal(partitionLine('scores', piece), '  [PART] scores 3/48 #3 [271204ms]');
    assert.equal(partitionLine('scores', { ...piece, timing }), `  [PART] scores 3/48 #3 [271204ms] — ${timing}`);
    assert.equal(partitionLine('scores', { ...piece, phase: 'merge', total: 2, completed: 1, timing }), `  [MERGE] scores 1/2 [271204ms] — ${timing}`);
    assert.equal(partitionLine('scores', { phase: 'partition', index: 0, total: 48, completed: 0, state: 'started' }), undefined);
  });

  it('say each step of a loop as it ends, and name a unit of a step\'s task after the loop and the task', () => {
    const step = { phase: 'step', index: 11, total: 96, completed: 12, state: 'completed', cached: false, duration: 3_204.2 } as const;
    assert.equal(partitionLine('plan', step), '  [STEP] plan 12/96 [3204ms]');
    assert.equal(partitionLine('plan', { ...step, cached: true, duration: 2 }), '  [STEP] plan 12/96 (cached) [2ms]');
    assert.equal(partitionLine('plan', { ...step, state: 'started' }), undefined);
    const unit = { phase: 'partition', index: 2, total: 40, completed: 3, state: 'completed', cached: false, duration: 812, task: 'scored' } as const;
    assert.equal(partitionLine('plan', unit), '  [PART] plan.scored 3/40 #3 [812ms]');
    assert.equal(partitionLine('plan', { ...unit, phase: 'merge', total: 2, completed: 1 }), '  [MERGE] plan.scored 1/2 [812ms]');
    assert.equal(partitionLine('plan', { ...unit, phase: 'combine', total: 2, completed: 1, timing }), `  [COMBINE] plan.scored 1/2 [812ms] — ${timing}`);
  });

  it('say it of a whole task, done or failed', () => {
    const done = { name: 'train', cached: false, state: 'success', duration: 41_870, timing } as const;
    assert.equal(taskResultLine(done), `  [DONE] train [41870ms] — ${timing}`);
    assert.equal(taskResultLine({ ...done, state: 'failed', exitCode: 2 }), `  [FAIL] train [41870ms] (exit code 2) — ${timing}`);
    assert.equal(taskResultLine({ name: 'train', cached: false, state: 'success', duration: 5 }), '  [DONE] train [5ms]');
    assert.equal(taskResultLine({ ...done, cached: true }), '  [CACHED] train');
  });
});

describe('bin/e3.mjs async spawn wrapper', () => {
  it('runs the CLI via async spawn and returns exit code 0 for --version', async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const binPath = resolve(here, '..', '..', '..', 'bin', 'e3.mjs');
    const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null; stdout: string }>((res, rej) => {
      const child = spawn(process.execPath, [binPath, '--version'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
      child.on('error', rej);
      child.on('exit', (code, signal) => res({ code, signal, stdout }));
    });
    assert.equal(result.code, 0);
    assert.equal(result.signal, null);
    assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+/);
  });
});
