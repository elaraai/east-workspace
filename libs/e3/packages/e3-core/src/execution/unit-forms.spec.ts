/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A mutation's launch as one unit (`patchedUnitOf`): its program and then the
 * patch of what it emits, what the two write, and what an execution's log says
 * of where their time went.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { none, some, unitSteps, variant, type UnitStepResult } from '@elaraai/east';
import { UNIT_EMITTED_FILE, patchUnitOf, patchedUnitOf, stepsSaid, unitOutputOf, unitWritesOf, type PatchJob, type UnitForm } from './unit-forms.js';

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
  });
});
