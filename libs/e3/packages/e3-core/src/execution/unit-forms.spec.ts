/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What units are made of. A task's program as one unit (`runUnitOf`), with the
 * functions that run before it, and the files its host places for it; and a mutation's
 * launch as one (`patchedUnitOf`): its program and then the patch of what it
 * emits, what the steps write, and what an execution's log says of where their
 * time went.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { none, some, unitSteps, variant, type Unit, type UnitStepResult } from '@elaraai/east';
import { TASK_OBJECT_KIND, type Before, type TaskObject } from '@elaraai/e3-types';
import type { DefaultRunner } from './interfaces.js';
import {
  UNIT_EMITTED_FILE, mergeUnitOf, patchUnitOf, patchedUnitOf, runUnitOf, stepsSaid, unitLoadsOf, unitOutputOf, unitWritesOf, type PatchJob, type UnitStage,
} from './unit-forms.js';

const program: Unit = {
  work: variant('run', { program: 'program.beast2', inputs: ['input-0.beast2'], output: variant('dict', { dir: 'output', merge: none }), decode: variant('lazy', null) }),
  platforms: [], threads: 2n, fetch: false, result: 'result.beast2',
};
const jobs: PatchJob[] = [
  { base: 'base-0.beast2', ops: variant('delta', { delta: UNIT_EMITTED_FILE, arm: 'primary', source: none, sum: false }), fold: none, output: 'patched-0.beast2' },
  { base: 'base-1.beast2', ops: variant('delta', { delta: UNIT_EMITTED_FILE, arm: 'run_load', source: none, sum: false }), fold: some('fold-0.beast2'), output: 'patched-1.beast2' },
];

describe('what a unit loads', () => {
  const byDefault: DefaultRunner = { runtime: 'east-web', platforms: ['@elaraai/east-web-std'] };

  it("is what its runner names, or its host's own library where its author named none", () => {
    const named = { platforms: ['east-c-std', 'east-c-tides'], decode: variant('whole', null) };
    assert.deepEqual(unitLoadsOf(variant('east_c', named), byDefault), named);
    assert.deepEqual(unitLoadsOf(variant('default', null), byDefault), { platforms: ['@elaraai/east-web-std'], decode: variant('lazy', null) });
  });

  it('is refused for a command, which runs no unit', () => {
    assert.throws(() => unitLoadsOf(variant('custom', { command: ['solve'] }), byDefault),
      /^Error: a unit runs on a stock runner, and the custom runtime runs a command of its own$/);
  });
});

describe("a task's program as one unit", () => {
  const INPUTS = ['input-0.beast2', 'input-1.beast2', 'input-2.beast2'];
  const decode = variant('lazy', null);
  const hashOf = (digit: string): string => digit.repeat(64);
  /** Each file placed, by name, and the object it holds. */
  let placed: Map<string, string>;

  beforeEach(() => {
    placed = new Map();
  });

  /** Places a file as a host does, noting it. */
  const stage: UnitStage = (name, hash) => {
    placed.set(name, hash);
    return Promise.resolve();
  };

  /** The unit of a task over three inputs that runs the program `c`, after `before`, into an output of `kind`. */
  const unitOf = (before: Before, kind: TaskObject['output']['kind'] = variant('dict', { merge: some(hashOf('d')) })): Promise<Unit> => runUnitOf({
    kind: TASK_OBJECT_KIND, body: variant('east', { program: hashOf('c'), before }), runner: variant('default', null),
    inputs: INPUTS.map(() => ({ path: [], index: none, source: none, partition: none })), output: { path: [], kind }, role: variant('data', null), environment: none,
  }, { platforms: ['east-c-std'], decode }, INPUTS, 3, true, stage);

  const output = variant('dict', { dir: 'output', merge: some('merge.beast2') });

  it('is one run where no function runs before the program', async () => {
    assert.deepEqual(await unitOf([]), {
      work: variant('run', { program: 'program.beast2', inputs: INPUTS, output, decode }), platforms: ['east-c-std'], threads: 3n, fetch: true, result: 'result.beast2',
    });
    assert.deepEqual(placed, new Map([['merge.beast2', hashOf('d')], ['program.beast2', hashOf('c')]]));
  });

  it('runs each function before the program, in order, what comes after one given what it emitted ahead of the inputs', async () => {
    const unit = await unitOf([{ program: hashOf('a'), merge: some(hashOf('b')) }, { program: hashOf('e'), merge: none }]);
    assert.deepEqual(unit, {
      work: variant('steps', [
        variant('run', { program: 'before-0.beast2', inputs: INPUTS, output: variant('changes', { dir: 'before-0', merge: some('before-0-merge.beast2') }), decode }),
        variant('run', { program: 'before-1.beast2', inputs: ['before-0/0.beast2', ...INPUTS], output: variant('changes', { dir: 'before-1', merge: none }), decode }),
        variant('run', { program: 'program.beast2', inputs: ['before-1/0.beast2', ...INPUTS], output, decode }),
      ]),
      platforms: ['east-c-std'], threads: 3n, fetch: true, result: 'result.beast2',
    });
    assert.deepEqual(placed, new Map([
      ['merge.beast2', hashOf('d')], ['program.beast2', hashOf('c')],
      ['before-0.beast2', hashOf('a')], ['before-0-merge.beast2', hashOf('b')], ['before-1.beast2', hashOf('e')],
    ]));
    assert.equal(unitOutputOf(unit), UNIT_EMITTED_FILE);
    assert.deepEqual(unitWritesOf(unit), ['before-0', 'before-0.runs', 'before-1', 'before-1.runs', 'output', 'output.runs', 'result.beast2']);
  });

  it('writes the task\'s output from its program\'s run, whatever its kind', async () => {
    for (const kind of [variant('value', null), variant('array', null), variant('set', null), variant('fold', { zero: hashOf('e'), combine: hashOf('f') })]) {
      const [first, last] = unitSteps((await unitOf([{ program: hashOf('a'), merge: none }], kind)).work);
      assert.ok(first?.type === 'run' && last?.type === 'run');
      assert.deepEqual([first.value.output.type, last.value.output.type], ['changes', kind.type]);
    }
  });

  it('writes changes of any length where its output is changes, and where it is its first input changed', async () => {
    // A task's rows are asked how long they are, and a change to them is not
    const merge = some(hashOf('d'));
    for (const [kind, written] of [
      [variant('changes', { merge }), variant('changes', { dir: 'output', merge: some('merge.beast2') })],
      [variant('changes', { merge: none }), variant('changes', { dir: 'output', merge: none })],
      [variant('patch', { fold: some(hashOf('f')) }), variant('changes', { dir: 'output', merge: none })],
      [variant('dict', { merge }), variant('dict', { dir: 'output', merge: some('merge.beast2') })],
    ] as const) {
      const unit = await unitOf([], kind);
      assert.ok(unit.work.type === 'run');
      assert.deepEqual(unit.work.value.output, written);
      assert.equal(unitOutputOf(unit), UNIT_EMITTED_FILE);
      assert.deepEqual(unitWritesOf(unit), ['output', 'output.runs', 'result.beast2']);
    }
  });

  /** The unit that merges two parts of a task whose output is of `kind`. */
  const mergeOf = (kind: TaskObject['output']['kind']): Promise<Unit> => mergeUnitOf({
    kind: TASK_OBJECT_KIND, body: variant('east', { program: hashOf('c'), before: [] }), runner: variant('default', null),
    inputs: [], output: { path: [], kind }, role: variant('data', null), environment: none,
  }, { platforms: [], decode }, ['part-0.beast2', 'part-1.beast2'], 'range.beast2', 2, false, stage);

  it('merges the parts of a split changes task as changes', async () => {
    const unit = await mergeOf(variant('changes', { merge: some(hashOf('d')) }));
    assert.deepEqual(unit.work, variant('merge', {
      parts: ['part-0.beast2', 'part-1.beast2'], range: some('range.beast2'), output: variant('changes', { dir: 'output', merge: some('merge.beast2') }),
    }));
    assert.deepEqual(placed, new Map([['merge.beast2', hashOf('d')]]));
  });

  it('merges no parts of a value, an array or a patch, and names the outputs whose parts it does', async () => {
    for (const kind of [variant('value', null), variant('array', null), variant('patch', { fold: none })]) {
      await assert.rejects(mergeOf(kind), {
        message: `a merge unit assembles a set, dict, changes or fold output, and this task's output is ${kind.type}, whose parts no unit merges`,
      });
    }
    assert.equal(placed.size, 0, 'nothing is placed for one');
  });
});

describe("a mutation's launch as one unit", () => {
  it('is its program and then the patch, their segments left to the host', () => {
    const unit = patchedUnitOf(program, jobs);
    assert.deepEqual(unitSteps(unit.work), [program.work, variant('patch', { jobs })]);
    assert.deepEqual({ ...unit, work: null }, { ...program, work: null, fetch: true });
  });

  it('writes the delta as its output, and a collection for each job', () => {
    const unit = patchedUnitOf(program, jobs);
    assert.equal(unitOutputOf(unit), UNIT_EMITTED_FILE);
    assert.deepEqual(unitWritesOf(unit), [
      'output', 'output.runs', 'patched-0.beast2', 'patched-0.beast2.segments', 'patched-1.beast2', 'patched-1.beast2.segments', 'result.beast2',
    ]);
    assert.throws(() => unitOutputOf(patchUnitOf(jobs, 1, false)), /^Error: a patch unit writes an output for each of its jobs, not one$/);
  });

  it('says where its time went, of the steps it began', () => {
    const unit = patchedUnitOf(program, jobs);
    const ran: UnitStepResult = { timings: { load: 1.11, compile: 2, execute: 5.94, output: 1.25 }, unchanged: [] };
    const patched: UnitStepResult = { timings: { load: 3, compile: 0, execute: 4.5, output: 0.04 }, unchanged: [1n] };
    const first = 'its program took 10.3 ms (load 1.1, compile 2.0, execute 5.9, output 1.3)';
    assert.equal(stepsSaid(unit, [ran, patched]), `${first}; the patch took 7.5 ms (load 3.0, compile 0.0, execute 4.5, output 0.0)`);
    assert.equal(stepsSaid(unit, [ran]), first);
    assert.equal(stepsSaid(unit, []), null);
    const after = patchedUnitOf({ ...program, work: variant('steps', [...unitSteps(program.work), ...unitSteps(program.work)]) }, jobs);
    assert.equal(stepsSaid(after, [ran, ran, patched]),
      `a function before ${first}; ${first}; the patch took 7.5 ms (load 3.0, compile 0.0, execute 4.5, output 0.0)`);
  });
});
