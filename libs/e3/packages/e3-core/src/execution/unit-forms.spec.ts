/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What units are made of. A task's program as one unit (`runUnitOf`), of one
 * function or of two, and the files its host places for it; and a mutation's
 * launch as one (`patchedUnitOf`): its program and then the patch of what it
 * emits, what the steps write, and what an execution's log says of where their
 * time went.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DictType, IntegerType, StringType, none, some, toEastTypeValue, unitSteps, variant, type UnitStepResult } from '@elaraai/east';
import { TASK_OBJECT_KIND, TWO_PASS_PROGRAM_KIND, encodeTwoPassProgram, type TaskObject, type TwoPassProgram } from '@elaraai/e3-types';
import { ObjectCorruptError } from '../errors.js';
import { InMemoryStorage } from '../storage/in-memory/InMemoryStorage.js';
import {
  UNIT_EMITTED_FILE, patchUnitOf, patchedUnitOf, runUnitOf, stepsSaid, unitOutputOf, unitWritesOf, type PatchJob, type UnitForm, type UnitStage,
} from './unit-forms.js';

const program: UnitForm = {
  runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
  unit: {
    work: variant('run', { program: 'program.beast2', inputs: ['input-0.beast2'], output: variant('dict', { dir: 'output', merge: none }), decode: variant('lazy', null) }),
    platforms: [], threads: 2n, fetch: false, result: 'result.beast2',
  },
};
const jobs: PatchJob[] = [
  { base: 'base-0.beast2', ops: variant('delta', { delta: UNIT_EMITTED_FILE, arm: 'primary', source: none, sum: false }), fold: none, output: 'patched-0.beast2' },
  { base: 'base-1.beast2', ops: variant('delta', { delta: UNIT_EMITTED_FILE, arm: 'run_load', source: none, sum: false }), fold: some('fold-0.beast2'), output: 'patched-1.beast2' },
];

describe("a task's program as one unit", () => {
  const INPUTS = ['input-0.beast2', 'input-1.beast2', 'input-2.beast2'];
  const decode = variant('lazy', null);
  const hashOf = (digit: string): string => digit.repeat(64);
  let storage: InMemoryStorage;
  let placed: string[];
  let read: number;

  beforeEach(async () => {
    storage = new InMemoryStorage();
    await storage.repos.create('repo');
    placed = [];
    read = 0;
  });

  /** Places a file as a host does, noting it, and each read of one placed. */
  const stage: UnitStage = (name, hash) => {
    placed.push(name);
    return Promise.resolve((most) => {
      read++;
      return most === undefined ? storage.objects.read('repo', hash) : storage.objects.readRange('repo', hash, 0, most);
    });
  };

  /** A task over three inputs that runs `program` into an output of `kind`. */
  const taskOf = (program: string, kind: TaskObject['output']['kind'] = variant('dict', { merge: some(hashOf('d')) })): TaskObject => ({
    kind: TASK_OBJECT_KIND, body: variant('east', { program }), runner: variant('east_c', { platforms: ['east-c-std'], decode }),
    inputs: INPUTS.map(() => ({ path: [], index: none, source: none, partition: none })), output: { path: [], kind }, role: variant('data', null), environment: none,
  });
  const unitOf = (task: TaskObject): Promise<UnitForm> => runUnitOf(storage, 'repo', task, INPUTS, 3, true, stage);

  const twoPass = (more: Partial<TwoPassProgram> = {}): Promise<string> => storage.objects.write('repo', encodeTwoPassProgram({
    kind: TWO_PASS_PROGRAM_KIND, first: { program: hashOf('a'), merge: some(hashOf('b')) }, second: { program: hashOf('c'), inputs: [2n, 0n] },
    type: toEastTypeValue(DictType(StringType, IntegerType)), ...more,
  }));
  const output = variant('dict', { dir: 'output', merge: some('merge.beast2') });

  it('is one run of a program of one function, its files placed as they always were', async () => {
    const program = await storage.objects.write('repo', new TextEncoder().encode('a function'));
    for (let round = 0; round < 2; round++) {
      placed = [];
      const { unit } = await unitOf(taskOf(program));
      assert.deepEqual(unit, {
        work: variant('run', { program: 'program.beast2', inputs: INPUTS, output, decode }), platforms: ['east-c-std'], threads: 3n, fetch: true, result: 'result.beast2',
      });
      assert.deepEqual(placed, ['merge.beast2', 'program.beast2']);
    }
    assert.equal(read, 1, 'its head, once a process');
  });

  it('is two runs of a program of two functions, the second over what the first emits and the inputs it names', async () => {
    const program = await twoPass();
    const steps = [
      variant('run', { program: 'first.beast2', inputs: INPUTS, output: variant('dict', { dir: 'written', merge: some('first-merge.beast2') }), decode }),
      variant('run', { program: 'second.beast2', inputs: ['written/0.beast2', 'input-2.beast2', 'input-0.beast2'], output, decode }),
    ];
    const { unit } = await unitOf(taskOf(program));
    assert.deepEqual(unit, { work: variant('steps', steps), platforms: ['east-c-std'], threads: 3n, fetch: true, result: 'result.beast2' });
    assert.deepEqual(placed, ['merge.beast2', 'program.beast2', 'first.beast2', 'second.beast2', 'first-merge.beast2']);

    placed = [];
    assert.deepEqual((await unitOf(taskOf(program))).unit, unit);
    assert.deepEqual(placed, ['merge.beast2', 'first.beast2', 'second.beast2', 'first-merge.beast2'], 'a process that knows it places what runs, and no more');
    assert.equal(unitOutputOf(unit), UNIT_EMITTED_FILE);
    assert.deepEqual(unitWritesOf(unit), ['written', 'written.runs', 'output', 'output.runs', 'result.beast2']);
  });

  it('places no merge where there is none, of the first function\'s or of the output', async () => {
    const program = await twoPass({ first: { program: hashOf('a'), merge: none } });
    const { unit } = await unitOf(taskOf(program, variant('dict', { merge: none })));
    assert.deepEqual(unitSteps(unit.work).map((step) => step.type === 'run' && step.value.output), [
      variant('dict', { dir: 'written', merge: none }), variant('dict', { dir: 'output', merge: none }),
    ]);
    assert.deepEqual(placed, ['program.beast2', 'first.beast2', 'second.beast2']);
  });

  it('refuses one whose second function takes an input the task has not, whether or not the process knows it', async () => {
    const program = await twoPass({ second: { program: hashOf('c'), inputs: [1n, 3n] } });
    for (let round = 0; round < 2; round++) {
      await assert.rejects(unitOf(taskOf(program)), (err: unknown) =>
        err instanceof ObjectCorruptError && /its second function takes input 3 of a task that has 3/.test(err.message));
    }
  });

  it('asks nothing of a program whose output is no Dict, which is one function', async () => {
    const program = await storage.objects.write('repo', new TextEncoder().encode('a function'));
    for (const kind of [variant('value', null), variant('array', null), variant('set', null), variant('fold', { zero: hashOf('e'), combine: hashOf('f') })]) {
      assert.equal((await unitOf(taskOf(program, kind))).unit.work.type, 'run');
    }
    assert.equal(read, 0);
  });
});

describe("a mutation's launch as one unit", () => {
  it('is its program and then the patch, on the program\'s runner, their segments left to the host', () => {
    const { runner, unit } = patchedUnitOf(program, jobs);
    assert.equal(runner, program.runner);
    assert.deepEqual(unitSteps(unit.work), [program.unit.work, variant('patch', { jobs })]);
    assert.deepEqual({ ...unit, work: null }, { ...program.unit, work: null, fetch: true });
  });

  it('writes the delta as its output, and a collection for each job', () => {
    const { unit } = patchedUnitOf(program, jobs);
    assert.equal(unitOutputOf(unit), UNIT_EMITTED_FILE);
    assert.deepEqual(unitWritesOf(unit), [
      'output', 'output.runs', 'patched-0.beast2', 'patched-0.beast2.segments', 'patched-1.beast2', 'patched-1.beast2.segments', 'result.beast2',
    ]);
    assert.throws(() => unitOutputOf(patchUnitOf(jobs, 1, false)), /^Error: a patch unit writes an output for each of its jobs, not one$/);
  });

  it('says where its time went, of the steps it began', () => {
    const { unit } = patchedUnitOf(program, jobs);
    const ran: UnitStepResult = { timings: { load: 1.11, compile: 2, execute: 5.94, output: 1.25 }, unchanged: [] };
    const patched: UnitStepResult = { timings: { load: 3, compile: 0, execute: 4.5, output: 0.04 }, unchanged: [1n] };
    const first = 'its program took 10.3 ms (load 1.1, compile 2.0, execute 5.9, output 1.3)';
    assert.equal(stepsSaid(unit, [ran, patched]), `${first}; the patch took 7.5 ms (load 3.0, compile 0.0, execute 4.5, output 0.0)`);
    assert.equal(stepsSaid(unit, [ran]), first);
    assert.equal(stepsSaid(unit, []), null);
    const passes = patchedUnitOf({ ...program, unit: { ...program.unit, work: variant('steps', [...unitSteps(program.unit.work), ...unitSteps(program.unit.work)]) } }, jobs);
    assert.equal(stepsSaid(passes.unit, [ran, ran, patched]),
      `${first}; its second pass took 10.3 ms (load 1.1, compile 2.0, execute 5.9, output 1.3); the patch took 7.5 ms (load 3.0, compile 0.0, execute 4.5, output 0.0)`);
  });
});
