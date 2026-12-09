/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Loop parity across all three stock runners (`east-node`, `east-c`,
 * `east-py`) for `e3.for` and `e3.while` (issue #1949).
 *
 * Per runner on PATH, through the CLI:
 * - A plan over six shifts — each step fans out a unit per line with
 *   `e3.forEach`, takes what the lines can make off a backlog, and returns
 *   what the day made — leaves the state, and collects the days, that one task
 *   looping over the same shifts computes, bit for bit.
 * - Extending the shifts from six to eight runs only the two new steps, and
 *   serves the first six from the execution cache.
 * - `e3 dataflow run` prints each step as it ends, and a step's units by the
 *   loop's and the task's names.
 * - A loop with a condition ends when its condition is false, on a runner the
 *   condition was not written for.
 *
 * Across all runners on PATH, the loop writes the exact same state and the
 * exact same collected manifest.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import e3, { type DatasetDef, type Runner } from '@elaraai/e3';
import {
  ArrayType,
  DictType,
  East,
  FloatType,
  IntegerType,
  SortedMap,
  StringType,
  StructType,
  compareFor,
  decodeBeast2For,
  encodeBeast2For,
  encodeBeast2PagedFor,
  equalFor,
  printFor,
} from '@elaraai/east';
import { LocalStorage, readDatasetWhole, workspaceGetDatasetHash } from '@elaraai/e3-core';
import { createTestDir, removeTestDir, runE3Command } from './helpers.js';

const ShiftType = StructType({ day: StringType, hours: FloatType });
const ShiftsType = ArrayType(ShiftType);
const LineType = StructType({ rate: FloatType });
const LinesType = DictType(StringType, LineType);
const MadeType = DictType(StringType, FloatType);

/** `n` shifts, a day each, of eight hours, and four every third day. */
function shiftsOf(n: number): { day: string; hours: number }[] {
  return Array.from({ length: n }, (_, i) => ({ day: `d${String(i + 1).padStart(2, '0')}`, hours: i % 3 === 2 ? 4 : 8 }));
}

const LINES = new SortedMap<string, { rate: number }>([['lathe', { rate: 25 }], ['press', { rate: 40 }], ['saw', { rate: 12.5 }]], compareFor(StringType));
const BACKLOG = 3000;

/** What a day makes: what its lines can, and no more than is left. */
const madeOf = East.function([MadeType, FloatType], FloatType, ($, byLine, left) => {
  const total = $.let(0.0);
  $.for(byLine, ($, units) => { $.assign(total, total.add(units)); });
  return East.less(total, left).ifElse(() => total, () => left);
});

/** Builds the loop and its one-task equivalents for one stock runner. */
function parityPackage(name: string, runner: Runner) {
  const shifts = e3.input('shifts', ShiftsType);
  const lines = e3.input('lines', LinesType);
  const backlog = e3.input('backlog', FloatType);
  const start = e3.input('start', IntegerType);
  const most = e3.input('most', IntegerType);

  const plan = e3.for('plan', { over: shifts, state: backlog, output: e3.output.dict(StringType, FloatType), runner }, (step) => {
    const capacity = e3.streamTask('capacity', {
      inputs: [e3.forEach(lines), step.item],
      output: e3.output.dict(StringType, FloatType),
      runner,
    }, ($, line, shift, emit) => {
      $(emit(line.key, line.value.rate.multiply(shift.hours)));
    });
    const made = e3.task('made', [capacity.output, step.state], madeOf, { runner });
    const remaining = e3.task('remaining', [step.state, made.output],
      East.function([FloatType, FloatType], FloatType, ($, left, units) => left.subtract(units)), { runner });
    const byDay = e3.task('by_day', [step.item, made.output],
      East.function([ShiftType, FloatType], MadeType, ($, shift, units) => new Map([[shift.day, units]])), { runner });
    return { state: remaining.output, output: byDay.output };
  });

  // The same plan as one task: a loop over the shifts inside its program
  const serialState = e3.task('serial_state', [shifts, lines, backlog],
    East.function([ShiftsType, LinesType, FloatType], FloatType, ($, allShifts, allLines, opening) => {
      const left = $.let(opening);
      $.for(allShifts, ($, shift) => {
        const byLine = $.let(new Map(), MadeType);
        $.for(allLines, ($, line, key) => { $(byLine.insert(key, line.rate.multiply(shift.hours))); });
        $.assign(left, left.subtract(madeOf(byLine, left)));
      });
      return left;
    }), { runner });
  const serialMade = e3.task('serial_made', [shifts, lines, backlog],
    East.function([ShiftsType, LinesType, FloatType], MadeType, ($, allShifts, allLines, opening) => {
      const left = $.let(opening);
      const days = $.let(new Map(), MadeType);
      $.for(allShifts, ($, shift) => {
        const byLine = $.let(new Map(), MadeType);
        $.for(allLines, ($, line, key) => { $(byLine.insert(key, line.rate.multiply(shift.hours))); });
        const units = $.const(madeOf(byLine, left));
        $(days.insert(shift.day, units));
        $.assign(left, left.subtract(units));
      });
      return days;
    }), { runner });

  // Halves an amount while it is above ten: its condition runs on any runtime
  const halving = e3.while('halving', {
    state: start,
    condition: ($, amount, _round) => East.greater(amount, 10n),
    max: most,
  }, (step) => {
    const halved = e3.task('halved', [step.state], East.function([IntegerType], IntegerType, ($, amount) => amount.divide(2n)), { runner });
    return { state: halved.output };
  });

  return { plan, serialState, serialMade, halving, pkg: e3.package(name, '1.0.0', plan, serialState, serialMade, halving) };
}

/** Whether `binary` resolves on PATH and answers `version`. */
function onPath(binary: string): boolean {
  return spawnSync(binary, ['version'], { stdio: 'ignore', shell: process.platform === 'win32' }).status === 0;
}

const RUNNERS: { name: string; runner: Runner }[] = [
  { name: 'east-node', runner: { runtime: 'east-node', platforms: ['@elaraai/east-node-std'] } },
  { name: 'east-c', runner: { runtime: 'east-c', platforms: ['east-c-std'] } },
  { name: 'east-py', runner: { runtime: 'east-py', platforms: ['east-py-std'] } },
];

/** What each runner's loop wrote, for cross-runner parity: its state, and its collected output. */
const written = new Map<string, { state: string; made: string }>();

describe('e3.for and e3.while parity across runners', () => {
  let inputDir: string;
  const inputFiles: Record<string, string> = {};

  before(() => {
    inputDir = createTestDir();
    mkdirSync(inputDir, { recursive: true });
    const files: Record<string, Uint8Array> = {
      shifts: encodeBeast2PagedFor(ShiftsType)(shiftsOf(6)),
      shifts_extended: encodeBeast2PagedFor(ShiftsType)(shiftsOf(8)),
      lines: encodeBeast2PagedFor(LinesType)(LINES),
      backlog: encodeBeast2For(FloatType)(BACKLOG),
      start: encodeBeast2For(IntegerType)(100n),
      most: encodeBeast2For(IntegerType)(20n),
    };
    for (const [name, bytes] of Object.entries(files)) {
      inputFiles[name] = join(inputDir, `${name}.beast2`);
      writeFileSync(inputFiles[name], bytes);
    }
  });

  after(() => {
    removeTestDir(inputDir);
  });

  for (const { name, runner } of RUNNERS) {
    describe(name, { skip: onPath(name) ? false : `${name} not on PATH` }, () => {
      let dir: string;
      let repo: string;
      let built: ReturnType<typeof parityPackage>;
      let firstRun = '';
      const storage = new LocalStorage();

      const hashOf = async (dataset: DatasetDef): Promise<string> => {
        const { hash } = await workspaceGetDatasetHash(storage, repo, 'ws', dataset.path);
        assert.ok(hash !== null, `${dataset.path.map((segment) => segment.value).join('.')} holds a value`);
        return hash;
      };

      /** How each step of the plan's latest run ended, in order, as its log says it. */
      const stepLines = async (): Promise<string[]> => {
        const logs = await runE3Command(['task', 'logs', repo, 'ws.plan', '--all'], dir);
        assert.equal(logs.exitCode, 0, logs.stderr);
        return logs.stdout.split('\n').filter((line) => line.startsWith('step '));
      };

      before(async () => {
        dir = createTestDir();
        mkdirSync(dir, { recursive: true });
        repo = join(dir, 'repo');
        const packageName = `loop_parity_${name.replace('-', '_')}`;
        built = parityPackage(packageName, runner);
        const zip = join(dir, 'loop-parity.zip');
        await e3.export(built.pkg, zip);

        for (const args of [
          ['repo', 'create', repo],
          ['package', 'import', repo, zip],
          ['workspace', 'create', repo, 'ws'],
          ['workspace', 'deploy', repo, 'ws', `${packageName}@1.0.0`],
          ['dataset', 'set', repo, 'ws.shifts', '--from-file', inputFiles['shifts']!],
          ['dataset', 'set', repo, 'ws.lines', '--from-file', inputFiles['lines']!],
          ['dataset', 'set', repo, 'ws.backlog', '--from-file', inputFiles['backlog']!],
          ['dataset', 'set', repo, 'ws.start', '--from-file', inputFiles['start']!],
          ['dataset', 'set', repo, 'ws.most', '--from-file', inputFiles['most']!],
        ]) {
          const res = await runE3Command(args, dir);
          assert.equal(res.exitCode, 0, `e3 ${args.join(' ')}:\n${res.stderr}\n${res.stdout}`);
        }
        const runRes = await runE3Command(['dataflow', 'run', repo, 'ws'], dir);
        assert.equal(runRes.exitCode, 0, `dataflow run:\n${runRes.stderr}\n${runRes.stdout}`);
        firstRun = runRes.stdout;
      });

      after(() => {
        removeTestDir(dir);
      });

      it('leaves the state, and collects the days, that one task looping over the shifts computes, bit for bit', async () => {
        const steps = await stepLines();
        assert.equal(steps.filter((line) => /^step \d+\/6 completed /.test(line)).length, 6, steps.join('\n'));
        const state = await hashOf(built.plan.state);
        const made = await hashOf(built.plan.output!);
        assert.equal(state, await hashOf(built.serialState.output), 'the state its last step left');
        assert.equal(made, await hashOf(built.serialMade.output), 'what its steps made, collected');
        written.set(name, { state, made });

        // Six days at 620 or 310 units, off a backlog of 3000: 2480 + 520 on the fifth, and none on the sixth
        const days = decodeBeast2For(MadeType)(await readDatasetWhole(storage, repo, made));
        const expected = new SortedMap<string, number>(
          [['d01', 620], ['d02', 620], ['d03', 310], ['d04', 620], ['d05', 620], ['d06', 210]], compareFor(StringType));
        assert.ok(equalFor(MadeType)(days, expected), printFor(MadeType)(days));
        assert.equal(decodeBeast2For(FloatType)(await readDatasetWhole(storage, repo, state)), 0);
      });

      it('prints each step as it ends, and a step\'s units by the loop\'s and the task\'s names', () => {
        const steps = firstRun.split('\n').filter((line) => /^\s*\[STEP\] plan /.test(line));
        assert.deepEqual(steps.map((line) => /\[STEP\] plan (\d+\/\d+)/.exec(line)![1]), ['1/6', '2/6', '3/6', '4/6', '5/6', '6/6'], firstRun);
        const units = firstRun.split('\n').filter((line) => /^\s*\[PART\] plan\.capacity /.test(line));
        assert.equal(units.length, 18, `three lines a step, six steps:\n${firstRun}`);
      });

      it('ends a loop with a condition when it is false: 100, 50, 25, 12, 6', async () => {
        assert.equal(decodeBeast2For(IntegerType)(await readDatasetWhole(storage, repo, await hashOf(built.halving.state))), 6n);
        const logs = await runE3Command(['task', 'logs', repo, 'ws.halving', '--all'], dir);
        assert.equal(logs.exitCode, 0, logs.stderr);
        assert.match(logs.stdout, /^loop ended at step 4: condition false$/m);
      });

      it('runs only the new steps when the shifts grow from six to eight', async () => {
        for (const args of [
          ['dataset', 'set', repo, 'ws.shifts', '--from-file', inputFiles['shifts_extended']!],
          ['dataflow', 'run', repo, 'ws'],
        ]) {
          const res = await runE3Command(args, dir);
          assert.equal(res.exitCode, 0, `e3 ${args.join(' ')}:\n${res.stderr}\n${res.stdout}`);
        }
        const steps = await stepLines();
        assert.equal(steps.filter((line) => /^step \d+\/8 cached /.test(line)).length, 6, steps.join('\n'));
        assert.equal(steps.filter((line) => /^step \d+\/8 completed /.test(line)).length, 2, steps.join('\n'));
        assert.equal(await hashOf(built.plan.state), await hashOf(built.serialState.output));
        assert.equal(await hashOf(built.plan.output!), await hashOf(built.serialMade.output));
      });
    });
  }

  it('writes the exact same state and collected manifest across all runners on PATH', {
    skip: RUNNERS.filter(({ name }) => onPath(name)).length < 2 ? 'fewer than two runners on PATH' : false,
  }, () => {
    const [first, ...rest] = [...written];
    assert.ok(first !== undefined && rest.length > 0, `outputs from ${written.size} runner(s)`);
    for (const [runnerName, hashes] of rest) {
      assert.deepEqual(hashes, first[1], `${runnerName}'s loop differs from ${first[0]}'s`);
    }
  });
});
