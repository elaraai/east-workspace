/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Loops (east-workspace#1949): `e3.for` and `e3.while`, through the routes a
 * page and a deployment call — a dataflow run, a dataset read and set, a
 * task's details, its log and the workspace's status — against a real server
 * and runner.
 *
 * The fixture is a plan over shifts: each step fans out a unit per line with
 * `e3.forEach`, takes what the lines can make off a backlog, and returns what
 * the day made; and a loop that halves an amount while it is above ten. Each
 * case holds the loop to what its steps compute, and to what a run says it ran:
 * no case leans on a timing.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import {
  ArrayType, FloatType, IntegerType, SortedMap, StringType, compareFor, decodeBeast2For, encodeBeast2For, equalFor, none, printFor, variant,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import {
  datasetGet,
  datasetSet,
  dataflowExecute,
  taskGet,
  taskLogs,
  workspaceStatus,
  type DataflowResult,
  type RequestOptions,
} from '@elaraai/e3-api-client';
import { TaskInputType, type TreePath } from '@elaraai/e3-types';

import { assertDataflowSucceeded, describeDataflowResult } from '../assertions.js';
import type { TestContext } from '../context.js';
import type { TestSetup } from '../setup.js';
import { templateWorkspace } from '../template.js';
import { LinesType, MadeType, ShiftsType, halvingLoop, planLoop } from '../loop-fixtures.js';

const PKG = 'loops-pkg';
const VERSION = '1.0.0';

/** What a task's details say it reads. */
const TaskInputsType = ArrayType(TaskInputType);

const input = (name: string): TreePath => [variant('field', 'inputs'), variant('field', name)];
const output = (task: string): TreePath => [variant('field', 'tasks'), variant('field', task), variant('field', 'output')];

/** Three shifts as deployed, and a fourth a test adds. */
const SHIFTS = [{ day: 'd01', hours: 8 }, { day: 'd02', hours: 8 }, { day: 'd03', hours: 4 }];
const FOURTH = { day: 'd04', hours: 8 };

/**
 * The loops package, as a zip: the plan over `shifts` from `backlog`, three
 * lines making 77.5 units an hour between them, and the halving of `start`.
 *
 * @param tempDir - Where the zip is written
 * @returns The zip's path
 */
async function createLoopsPackageZip(tempDir: string): Promise<string> {
  mkdirSync(tempDir, { recursive: true });
  const shifts = e3.input('shifts', ShiftsType, variant('value', SHIFTS));
  const lines = e3.input('lines', LinesType, variant('value', [{ name: 'lathe', rate: 25 }, { name: 'press', rate: 40 }, { name: 'saw', rate: 12.5 }]));
  const backlog = e3.input('backlog', FloatType, variant('value', 2000));
  const start = e3.input('start', IntegerType, variant('value', 100n));
  const most = e3.input('most', IntegerType, variant('value', 20n));

  const plan = planLoop({ shifts, lines, backlog });
  const halving = halvingLoop({ start, most });

  const zipPath = join(tempDir, `${PKG}-${VERSION}.zip`);
  await e3.export(e3.package(PKG, VERSION, plan, halving), zipPath);
  return zipPath;
}

const decodeMade = decodeBeast2For(MadeType);
const decodeFloat = decodeBeast2For(FloatType);
const decodeInteger = decodeBeast2For(IntegerType);
const sameMade = equalFor(MadeType);
const printMade = printFor(MadeType);

/** What each day made, by day. */
function madeBy(days: [string, number][]): ReturnType<typeof decodeMade> {
  return new SortedMap<string, number>(days, compareFor(StringType));
}

/** How a run left a task: whether the cache served it. */
function ranOf(result: DataflowResult, task: string): { cached: boolean } {
  const ran = result.tasks.find(({ name }) => name === task);
  if (ran === undefined) assert.fail(`the run names no task ${task}:\n${describeDataflowResult(result)}`);
  return { cached: ran.cached };
}

/** How each step of a loop's latest run ended, in order, as its log says it. */
async function stepStates(ctx: TestContext, ws: string, loop: string, opts: RequestOptions): Promise<string[]> {
  const log = await taskLogs(ctx.config.baseUrl, ctx.repoName, ws, loop, {}, opts);
  return log.data.split('\n').flatMap((line) => {
    const step = /^step \d+\/\S+ (\w+) /.exec(line);
    return step === null ? [] : [step[1]!];
  });
}

/**
 * Register the tests of loops.
 *
 * @param setup - Factory that creates a fresh test context per test
 */
export function loopTests(setup: TestSetup<TestContext>): void {
  describe('loops', { concurrency: false }, () => {
    /** A copy of a workspace the fixture is deployed to, the test's own.
     *  Deployed once for the suite. */
    const withLoops = templateWorkspace(setup, async (ctx, ws) => {
      await ctx.importPackage(await createLoopsPackageZip(ctx.tempDir));
      await ctx.createWorkspace(ws);
      await ctx.deployPackage(ws, `${PKG}@${VERSION}`);
    });

    /** What the plan's steps made, collected, and the backlog its last step left. */
    async function planned(ctx: TestContext, ws: string, opts: RequestOptions): Promise<{ made: ReturnType<typeof decodeMade>; left: number }> {
      const base = ctx.config.baseUrl;
      return {
        made: decodeMade((await datasetGet(base, ctx.repoName, ws, output('plan_output'), opts)).data),
        left: decodeFloat((await datasetGet(base, ctx.repoName, ws, output('plan'), opts)).data),
      };
    }

    it('a run runs a loop a step at a time, each step\'s fan-out within it, and leaves its state and what its steps made', async (t) => {
      const { ctx, workspace: ws } = await withLoops(t);
      const opts = await ctx.opts();
      const base = ctx.config.baseUrl;

      const first = await dataflowExecute(base, ctx.repoName, ws, {}, opts);
      assertDataflowSucceeded(first, 'the first run');
      // A loop is a task of the run, and the task that collects its steps another: a step's tasks are neither
      assert.deepEqual(first.tasks.map(({ name }) => name).sort(), ['halving', 'plan', 'plan_output'], describeDataflowResult(first));
      assert.deepEqual([ranOf(first, 'plan'), ranOf(first, 'plan_output')], [{ cached: false }, { cached: false }]);

      // 77.5 units an hour off a backlog of 2000: 620, 620 and 310
      const { made, left } = await planned(ctx, ws, opts);
      const expected = madeBy([['d01', 620], ['d02', 620], ['d03', 310]]);
      assert.ok(sameMade(made, expected), `the days made ${printMade(made)}, expected ${printMade(expected)}`);
      assert.equal(left, 450);
      assert.deepEqual(await stepStates(ctx, ws, 'plan', opts), ['completed', 'completed', 'completed']);

      const tasks = (await workspaceStatus(base, ctx.repoName, ws, opts)).tasks;
      assert.deepEqual(tasks.map(({ name, status }) => [name, status.type]).sort(),
        [['halving', 'up-to-date'], ['plan', 'up-to-date'], ['plan_output', 'up-to-date']]);

      // The same inputs again: the loop is one cache hit, and no step is walked
      const again = await dataflowExecute(base, ctx.repoName, ws, {}, opts);
      assertDataflowSucceeded(again, 'the run over the same inputs');
      assert.equal(again.executed, 0n, `nothing ran again:\n${describeDataflowResult(again)}`);
    });

    it('a loop\'s details name what it reads: its first state, what it runs over, and what its step\'s tasks read from outside the step', async (t) => {
      const { ctx, workspace: ws } = await withLoops(t);
      const opts = await ctx.opts();
      const base = ctx.config.baseUrl;
      const reads = (name: string) => ({ path: input(name), index: none, source: none, partition: none });

      const plan = await taskGet(base, ctx.repoName, ws, 'plan', opts);
      assert.ok(equalFor(TaskInputsType)(plan.inputs, [reads('backlog'), reads('shifts'), reads('lines')]),
        `plan reads ${printFor(TaskInputsType)(plan.inputs)}`);
      // The task that collects its steps reads what the loop reads, then the loop's state
      const collect = await taskGet(base, ctx.repoName, ws, 'plan_output', opts);
      assert.ok(equalFor(TaskInputsType)(collect.inputs, [
        reads('backlog'), reads('shifts'), reads('lines'), { path: output('plan'), index: none, source: none, partition: none },
      ]), `plan_output reads ${printFor(TaskInputsType)(collect.inputs)}`);
    });

    it('a longer collection runs only its new steps, and the collected output gains what they made', async (t) => {
      const { ctx, workspace: ws } = await withLoops(t);
      const opts = await ctx.opts();
      const base = ctx.config.baseUrl;
      assertDataflowSucceeded(await dataflowExecute(base, ctx.repoName, ws, {}, opts), 'the first run');

      await datasetSet(base, ctx.repoName, ws, input('shifts'), encodeBeast2For(ShiftsType)([...SHIFTS, FOURTH]), opts);
      const longer = await dataflowExecute(base, ctx.repoName, ws, {}, opts);
      assertDataflowSucceeded(longer, 'the run over four shifts');
      assert.deepEqual([ranOf(longer, 'plan'), ranOf(longer, 'plan_output')], [{ cached: false }, { cached: false }]);
      assert.deepEqual(await stepStates(ctx, ws, 'plan', opts), ['cached', 'cached', 'cached', 'completed']);

      // The fourth day takes the 450 left, of the 620 its lines could make
      const { made, left } = await planned(ctx, ws, opts);
      const expected = madeBy([['d01', 620], ['d02', 620], ['d03', 310], ['d04', 450]]);
      assert.ok(sameMade(made, expected), `the days made ${printMade(made)}, expected ${printMade(expected)}`);
      assert.equal(left, 0);
    });

    it('a loop with a condition ends when it is false, and one bounded below that at its bound', async (t) => {
      const { ctx, workspace: ws } = await withLoops(t);
      const opts = await ctx.opts();
      const base = ctx.config.baseUrl;
      const halved = async (): Promise<bigint> => decodeInteger((await datasetGet(base, ctx.repoName, ws, output('halving'), opts)).data);
      const lastLine = async (): Promise<string | undefined> =>
        (await taskLogs(base, ctx.repoName, ws, 'halving', {}, opts)).data.split('\n').filter((line) => line.startsWith('loop ended')).at(-1);

      // 100 → 50 → 25 → 12 → 6
      assertDataflowSucceeded(await dataflowExecute(base, ctx.repoName, ws, {}, opts), 'the first run');
      assert.equal(await halved(), 6n);
      assert.equal(await lastLine(), 'loop ended at step 4: condition false');

      // Bounded at two steps: 100 → 50 → 25, each step found where the first run left it
      await datasetSet(base, ctx.repoName, ws, input('most'), encodeBeast2For(IntegerType)(2n), opts);
      const bounded = await dataflowExecute(base, ctx.repoName, ws, {}, opts);
      assertDataflowSucceeded(bounded, 'the run bounded at two steps');
      assert.deepEqual(ranOf(bounded, 'halving'), { cached: false });
      assert.equal(await halved(), 25n);
      assert.equal(await lastLine(), 'loop ended at step 2: max reached');
      assert.deepEqual(await stepStates(ctx, ws, 'halving', opts), ['cached', 'cached']);
    });
  });
}
