/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { describe, it, before, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DictType, East, IntegerType, StringType, StructType, encodeBeast2For, none, some, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';
import {
  LocalStorage, inputsHash, packageImport, packageRead, uuidv7, workspaceCreate, workspaceDeploy, workspaceGetDataset,
  workspaceGetDatasetHash, workspaceSetDataset,
} from '@elaraai/e3-core';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from '@elaraai/e3-core/test';
import { inputPlanLine, outputsKeptLine, outputsStoppedLine, remoteDeployWarnings, remoteTaskStatus, workspaceCommand } from './workspace.js';

/** Run `fn` with console.log captured: the lines it printed. */
async function captured(fn: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const origLog = console.log;
  console.log = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); };
  try {
    await fn();
  } finally {
    console.log = origLog;
  }
  return lines;
}

describe('inputPlanLine', () => {
  it('takes an input from its file when the deploy reads it', () => {
    assert.strictEqual(
      inputPlanLine({ input: 'inputs/note', action: variant('file', { path: '/d/note.beast2', taken: true }) }),
      'take input inputs/note from its file, /d/note.beast2',
    );
  });

  it('leaves one unset when the deploy reads no file', () => {
    assert.strictEqual(
      inputPlanLine({ input: 'inputs/note', action: variant('file', { path: '/d/note.beast2', taken: false }) }),
      'leave input inputs/note unset for its file, /d/note.beast2, which this deploy does not read',
    );
  });

  it('says why it resets one', () => {
    assert.strictEqual(
      inputPlanLine({ input: 'inputs/note', action: variant('reset', { reason: 'was set in the workspace', policy: true }) }),
      'reset input inputs/note: it was set in the workspace',
    );
  });
});

describe('remoteTaskStatus', () => {
  it('reads each status a server answers with what it holds', () => {
    const at = new Date('2026-10-27T01:02:03.000Z');
    assert.deepEqual(remoteTaskStatus(variant('up-to-date', { cached: true })), { type: 'up-to-date', cached: true });
    assert.deepEqual(remoteTaskStatus(variant('ready', null)), { type: 'ready' });
    assert.deepEqual(remoteTaskStatus(variant('waiting', { reason: 'Waiting on .inputs.a' })), { type: 'waiting', reason: 'Waiting on .inputs.a' });
    assert.deepEqual(remoteTaskStatus(variant('in-progress', { pid: some(42n), startedAt: some(at) })), { type: 'in-progress', pid: 42, startedAt: at });
    assert.deepEqual(remoteTaskStatus(variant('failed', { exitCode: 2n, completedAt: some(at) })), { type: 'failed', exitCode: 2, completedAt: at });
    assert.deepEqual(remoteTaskStatus(variant('error', { message: 'boom', completedAt: none })), { type: 'error', message: 'boom', completedAt: undefined });
    assert.deepEqual(remoteTaskStatus(variant('stale-running', { pid: none, startedAt: some(at) })), { type: 'stale-running', pid: undefined, startedAt: at });
  });
});

describe('a local deploy\'s inputs', () => {
  const note = [variant('field', 'inputs'), variant('field', 'note')];
  let dir: string;
  const zips = new Map<string, string>();

  before(async () => {
    dir = createTempDir();
    for (const [version, value] of [['1.0.0', 'one'], ['2.0.0', 'two']] as const) {
      const zip = join(dir, `notes-${version}.zip`);
      await e3.export(e3.package('notes', version, e3.input('note', StringType, variant('value', value))), zip);
      zips.set(version, zip);
    }
  });

  after(() => removeTempDir(dir));

  /** A repository with 1.0.0 deployed to `main`, and its note set there. */
  const edited = async (t: TestContext): Promise<{ storage: LocalStorage; repo: string }> => {
    const repo = createTestRepo();
    t.after(() => removeTestRepo(repo));
    const storage = new LocalStorage();
    for (const zip of zips.values()) await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'main');
    await workspaceDeploy(storage, repo, 'main', 'notes', '1.0.0');
    await workspaceSetDataset(storage, repo, 'main', note, 'mine', StringType);
    return { storage, repo };
  };

  it('a deploy without --inputs keeps an edited input and says how to reset it', async (t) => {
    const { storage, repo } = await edited(t);
    const lines = await captured(() => workspaceCommand.deploy(repo, 'main', 'notes@2.0.0', { quiet: true }));
    assert.ok(lines.includes('  keep input inputs/note, as it was set in the workspace'), lines.join('\n'));
    assert.ok(lines.includes("Kept the inputs people set; deploy with --inputs reset to give them the package's values."), lines.join('\n'));
    assert.equal(await workspaceGetDataset(storage, repo, 'main', note), 'mine');
  });

  it('--inputs reset resets it and says how to keep it', async (t) => {
    const { storage, repo } = await edited(t);
    const lines = await captured(() => workspaceCommand.deploy(repo, 'main', 'notes@2.0.0', { inputs: 'reset', quiet: true }));
    assert.ok(lines.some((line) => line.startsWith('  reset input inputs/note: it was set in the workspace')), lines.join('\n'));
    assert.ok(lines.includes('Deploy without --inputs reset to keep the inputs people set.'), lines.join('\n'));
    assert.ok(!lines.some((line) => line.startsWith('Kept the inputs people set')), 'it kept none');
    assert.equal(await workspaceGetDataset(storage, repo, 'main', note), 'two');
  });
});

describe('a local deploy\'s loads', () => {
  let dir: string;
  const zips: string[] = [];

  before(async () => {
    dir = createTempDir();
    const Row = StructType({ qty: IntegerType });
    const feed = e3.input('feed', DictType(StringType, Row), variant('value', new Map([['a', { qty: 5n }]])));
    for (const plus of [0n, 1n]) {
      const orders = e3.recordComposite('orders', Row, {
        sources: (source) => ({
          adds: source.load(StringType, feed, ($, rows, _current, emit) => {
            $.for(rows, ($, row, key) => { $(emit.set(key, { qty: row.qty.add(plus) })); });
          }),
          replaces: source.loadDiff(StringType, feed, ($, rows, emit) => {
            $.for(rows, ($, row, key) => { $(emit(key, { qty: row.qty.add(plus) })); });
          }),
          own: source.mutations(StringType),
        }),
        initial: { own: new Map() },
      });
      const zip = join(dir, `loads-${plus}.zip`);
      await e3.export(e3.package('loads', `${plus + 1n}.0.0`, feed, orders), zip);
      zips.push(zip);
    }
  });

  after(() => removeTempDir(dir));

  it('a deploy that changes a load\'s code says when each source takes it, and its plan says it first', async (t) => {
    const repo = createTestRepo();
    t.after(() => removeTestRepo(repo));
    const storage = new LocalStorage();
    for (const zip of zips) await packageImport(storage, repo, zip);
    const said = async (version: string, plan = false) =>
      (await captured(() => workspaceCommand.deploy(repo, 'main', `loads@${version}`, { quiet: true, plan }))).filter((line) => line.includes('load records/'));
    await workspaceCreate(storage, repo, 'main');
    assert.deepEqual(await said('1.0.0'), []);
    const lines = [
      '  change load records/orders.adds: its new code takes effect with its next delivery, and the rows it holds stay as they are',
      '  change load records/orders.replaces: its new code takes effect at the next run, which loads its last delivery again',
    ];
    assert.deepEqual(await said('2.0.0', true), lines);
    assert.deepEqual(await said('2.0.0'), lines);
    assert.deepEqual(await said('2.0.0'), []);
  });
});

describe('a local deploy\'s task outputs', () => {
  const note = [variant('field', 'inputs'), variant('field', 'note')];
  let dir: string;
  let zip: string;

  before(async () => {
    dir = createTempDir();
    zip = join(dir, 'echo.zip');
    const input = e3.input('note', StringType, variant('value', 'one'));
    await e3.export(e3.package('echo', '1.0.0', input, e3.task('echo', [input], East.function([StringType], StringType, ($, x) => x))), zip);
  });

  after(() => removeTempDir(dir));

  it('names them, or says nothing when it kept none', () => {
    assert.strictEqual(outputsKeptLine(['line_totals', 'week_totals', 'dashboard']), 'kept 3 task outputs from earlier runs: line_totals, week_totals, dashboard');
    assert.strictEqual(outputsKeptLine(['echo']), 'kept 1 task output from earlier runs: echo');
    assert.strictEqual(outputsKeptLine([]), null);
  });

  it('names the first ten of many, and counts the rest', () => {
    const tasks = Array.from({ length: 1000 }, (_, i) => `t${i}`);
    assert.strictEqual(outputsKeptLine(tasks), 'kept 1000 task outputs from earlier runs: t0, t1, t2, t3, t4, t5, t6, t7, t8, t9 and 990 more');
    assert.strictEqual(outputsKeptLine(tasks.slice(0, 10)), 'kept 10 task outputs from earlier runs: t0, t1, t2, t3, t4, t5, t6, t7, t8, t9');
  });

  it('prints a server\'s warnings, a keep cut short among them, but those of the file sources it sends itself', () => {
    const kept = 'kept 2 task outputs and no more (its host stopped it); 3 tasks left for the next run';
    const file = 'input \'table\' is left unassigned: a file source (/d/table.beast2) is resolved by the deploying client, not by this server';
    assert.deepEqual(remoteDeployWarnings([file, kept], ['table']), [kept]);
    assert.deepEqual(remoteDeployWarnings([file], ['tables']), [file], 'a warning of an input the CLI sends nothing for');
    assert.deepEqual(remoteDeployWarnings([], ['table']), []);
  });

  it('says in one line when it stopped short, and how many tasks it left for the next run', () => {
    assert.strictEqual(outputsStoppedLine({ tasks: ['a'], left: 2, stopped: 'the store failed a write' }),
      'kept no more task outputs (the store failed a write); 2 tasks left for the next run');
    assert.strictEqual(outputsStoppedLine({ tasks: ['a'], left: 0, stopped: null }), null);
  });

  it('a local deploy says which outputs it kept', async (t) => {
    const repo = createTestRepo();
    t.after(() => removeTestRepo(repo));
    const storage = new LocalStorage();
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'main');
    await workspaceDeploy(storage, repo, 'main', 'echo', '1.0.0');
    // `echo`'s execution over the note, as a run records it
    const noted = (await workspaceGetDatasetHash(storage, repo, 'main', note)).hash!;
    const output = await storage.objects.write(repo, encodeBeast2For(StringType)('one'));
    const taskHash = (await packageRead(storage, repo, 'echo', '1.0.0')).tasks.get('echo')!;
    const executionId = uuidv7();
    await storage.refs.executionWrite(repo, taskHash, inputsHash([noted]), executionId, variant('success', {
      executionId, inputHashes: [noted], outputHash: output, startedAt: new Date(), completedAt: new Date(), peakBytes: none, plan: none, unit: false,
    }));

    const lines = await captured(() => workspaceCommand.deploy(repo, 'main', 'echo@1.0.0', { quiet: true }));
    assert.ok(lines.includes('  kept 1 task output from earlier runs: echo'), lines.join('\n'));
    assert.equal(await workspaceGetDataset(storage, repo, 'main', [variant('field', 'tasks'), variant('field', 'echo'), variant('field', 'output')]), 'one');
  });
});
