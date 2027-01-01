/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A runner that could not read its unit (#2155): it exits 2 and leaves no
 * result, and the execution is recorded an error, and never the task's own
 * failure. A Save's launch that ends so is in `mutation-launch.spec.ts`, and
 * what a record answers of one in `record-unit-lost.spec.ts`. Below the words of
 * a runner that did not come with e3, there and where its result does not read,
 * is what to do about its release (#2162).
 *
 * The east-c here is a script of the test's own, which `EAST_C_BINARY` names.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ArrayType, DictType, East, IntegerType, SortedMap, compareFor, type EastType } from '@elaraai/east';
import { eastCBinary } from '@elaraai/east-c-cli/binary';
import e3, { type LoopDef, type TaskDef } from '@elaraai/e3';
import type { ExecutionStatus } from '@elaraai/e3-types';
import { executionReadLog, inputsHash } from '../executions.js';
import { packageImport } from '../package-files.js';
import { packageRead } from '../packages.js';
import { LocalStorage } from '../storage/local/index.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo, withEnv } from '../test-helpers.js';
import { datasetWrite } from '../trees.js';
import type { TaskResult } from './interfaces.js';
import { LocalTaskRunner } from './LocalTaskRunner.js';
import { otherRelease } from './runner-program.js';

const Integers = ArrayType(IntegerType);
const SalesType = DictType(IntegerType, IntegerType);
const sheets = e3.input('sheets', IntegerType);

describe('a runner that could not read its unit', {
  skip: process.platform === 'win32' ? 'the east-c here is a POSIX shell script' : false,
}, () => {
  let repo: string;
  let tempDir: string;
  let storage: LocalStorage;

  before(() => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
  });
  after(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  /** The local runner over an east-c that does as the lines of a script say. */
  function scripted(name: string, lines: string[]): LocalTaskRunner {
    const file = join(tempDir, name);
    writeFileSync(file, ['#!/bin/sh', ...lines, ''].join('\n'), { mode: 0o755 });
    return new LocalTaskRunner(repo, undefined, { env: { ...process.env, EAST_C_BINARY: file } });
  }

  /** Deploys a task in a package of its own, and runs it over the values of its
   *  inputs: how it ended, its record and its stderr log. */
  async function run(
    runner: LocalTaskRunner, task: TaskDef | LoopDef, inputs: [EastType, unknown][],
  ): Promise<{ result: TaskResult; record: ExecutionStatus | null; log: string }> {
    const zip = join(tempDir, `${task.name}.zip`);
    await e3.export(e3.package(task.name, '1.0.0', task), zip);
    await packageImport(storage, repo, zip);
    const taskHash = (await packageRead(storage, repo, task.name, '1.0.0')).tasks.get(task.name)!;
    const inputHashes: string[] = [];
    for (const [type, value] of inputs) inputHashes.push(await datasetWrite(storage, repo, value, type));
    const result = await runner.execute(storage, taskHash, inputHashes);
    const inHash = inputsHash(inputHashes);
    const record = await storage.refs.executionGet(repo, taskHash, inHash, result.executionId);
    const { data } = await executionReadLog(storage, repo, taskHash, inHash, result.executionId, 'stderr');
    return { result, record, log: data };
  }

  it('ends a task, a piece of one and a step of a loop in an error, with what it wrote to stderr and what to do', async () => {
    // As one of an earlier release refuses a unit of a type it does not know
    const lost = scripted('lost', ['echo "Error: the unit is of another type" >&2', 'exit 2']);
    const said = `the runner exited 2 without recording how its unit ended\nExit code: 2\nstderr:\nError: the unit is of another type\n${otherRelease(join(tempDir, 'lost'), 2, false)}`;
    const errored = ({ result, record }: Awaited<ReturnType<typeof run>>, message: RegExp): void => {
      assert.deepEqual([result.state, result.exitCode, record?.type], ['error', undefined, 'error'], result.error);
      assert.match(result.error ?? '', message);
      assert.ok(record?.type === 'error' && record.value.message === result.error, 'its record says the same');
    };

    const task = await run(lost, e3.task('doubled', [sheets], East.function([IntegerType], IntegerType, ($, n) => n.multiply(2n))), [[IntegerType, 3n]]);
    errored(task, new RegExp(`^${said}$`));
    assert.equal(task.log, 'Error: the unit is of another type\n');

    const sales = new SortedMap(Array.from({ length: 2_000 }, (_, i) => [BigInt(i), BigInt(i)] as [bigint, bigint]), compareFor(IntegerType));
    const pieces = await withEnv({ E3_TEST_PIECE_BYTES: '64' }, () => run(lost, e3.streamTask('kept', {
      inputs: [e3.partition(e3.input('sales', SalesType))],
      output: e3.output.dict(IntegerType, IntegerType),
    }, ($, sales, emit) => {
      $.for(sales, ($, amount, key) => {
        $(emit(key, amount));
      });
    }), [[SalesType, sales]]));
    errored(pieces, new RegExp(`^Piece \\d+ of \\d+ errored: ${said}$`));

    const loop = await run(lost, e3.for('stock', { over: e3.input('deliveries', Integers), state: e3.input('opening', IntegerType) }, (step) => {
      const received = e3.task('received', [step.state, step.item],
        East.function([IntegerType, IntegerType], IntegerType, ($, held, delivery) => held.add(delivery)));
      return { state: received.output };
    }), [[IntegerType, 100n], [Integers, [5n, 7n]]]);
    errored(loop, new RegExp(`^Step 1, task 'received' errored: ${said}$`));
  });

  it('is not one that recorded its unit done, nor a command of the author\'s own: either that exits 2 has failed', async () => {
    const failed = ({ result, record }: Awaited<ReturnType<typeof run>>): void => {
      assert.deepEqual([result.state, result.exitCode, result.error], ['failed', 2, 'Exit code: 2\nstderr:\nno luck']);
      assert.ok(record?.type === 'failed');
      assert.equal(record.value.exitCode, 2n);
    };
    // What its program left running ended it
    const done = scripted('done', [`${JSON.stringify(eastCBinary())} "$@"`, 'echo no luck >&2', 'exit 2']);
    failed(await run(done, e3.task('halved', [sheets], East.function([IntegerType], IntegerType, ($, n) => n.divide(2n))), [[IntegerType, 6n]]));

    failed(await run(new LocalTaskRunner(repo), e3.customTask('command', [sheets], IntegerType,
      (_$, _inputPaths, _outputPath) => East.str`echo no luck >&2; exit 2`), [[IntegerType, 6n]]));
  });

  it('is told apart, where it says how its unit ended, from one whose result does not read, which says what to do too', async () => {
    const halved = e3.task('ended', [sheets], East.function([IntegerType], IntegerType, ($, n) => n.divide(2n)));
    /** How a task ends on an east-c that says "no luck", leaves a result that does not read or none, and ends so. */
    const ended = async (name: string, leaves: boolean, end: string): Promise<[state: string, error: string | null | undefined]> => {
      const { result } = await run(scripted(name, [
        'for last; do :; done',
        'echo no luck >&2',
        ...(leaves ? ['echo torn > "$(dirname "$last")/result.beast2"'] : []),
        end,
      ]), halved, [[IntegerType, 6n]]);
      return [result.state, result.error];
    };
    const wrote = (name: string): string => otherRelease(join(tempDir, name), 0, true)!;

    assert.deepEqual(await ended('wrote-0', true, 'exit 0'), ['error', `the runner exited 0 without recording how its unit ended\n${wrote('wrote-0')}`]);
    assert.deepEqual(await ended('wrote-1', true, 'exit 1'), ['failed', `Exit code: 1\nstderr:\nno luck\n${wrote('wrote-1')}`]);
    assert.deepEqual(await ended('wrote-4', true, 'exit 4'),
      ['error', `the runner exited 4 without recording how its unit ended\nExit code: 4\nstderr:\nno luck\n${wrote('wrote-4')}`]);

    // One that leaves none has crashed, and so has one that ends as no unit does, whatever it left
    assert.deepEqual(await ended('crashed-1', false, 'exit 1'), ['failed', 'Exit code: 1\nstderr:\nno luck']);
    assert.deepEqual(await ended('crashed-3', true, 'exit 3'), ['failed', 'Exit code: 3\nstderr:\nno luck']);
    assert.deepEqual(await ended('killed', true, 'kill -9 $$'), ['failed', 'e3: runner killed by SIGKILL']);
  });
});
