/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The patch that follows a task's program (`program-patch.ts`): which one an
 * execution has, by its task and what it is given, and what the two leave stored.
 * What each runner does with it is the runners' own suites
 * (`contract/output-patch.ts`, `mutation-launch.spec.ts`).
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { DictType, IntegerType, SortedMap, StringType, compareFor, none, variant } from '@elaraai/east';
import { TASK_OBJECT_KIND, type TaskObject, type TaskOutputKind } from '@elaraai/e3-types';
import type { MutationLaunch } from '../record-launch.js';
import { LocalStorage } from '../storage/local/index.js';
import { createTestRepo, removeTestRepo } from '../test-helpers.js';
import { datasetWrite } from '../trees.js';
import type { MutationApply } from './interfaces.js';
import { patchAfter, storeExecution, type ProgramPatch, type ProgramPatched } from './program-patch.js';

const taskOf = (kind: TaskOutputKind): TaskObject => ({
  kind: TASK_OBJECT_KIND, body: variant('east', { program: 'a'.repeat(64), before: [] }), runner: variant('default', null),
  inputs: [{ path: [], index: none, source: none, partition: none }], output: { path: [], kind }, role: variant('data', null), environment: none,
});

describe('the patch after a program', () => {
  let repo: string;
  let storage: LocalStorage;
  let rows: string;
  let launch: MutationLaunch;
  before(async () => {
    repo = createTestRepo();
    storage = new LocalStorage(dirname(repo));
    rows = await datasetWrite(storage, repo, new SortedMap([['a', 1n]], compareFor(StringType)), DictType(StringType, IntegerType));
    launch = { targets: { kind: 'plain', targets: new Map([['primary', rows]]), indexes: new Map() }, answered: () => {} };
  });
  after(() => removeTestRepo(repo));

  it('is none for a task that makes its output anew and is no mutation\'s', () => {
    for (const kind of [variant('value', null), variant('dict', { merge: none })] as const) assert.equal(patchAfter(storage, repo, taskOf(kind), [rows], null), null);
  });

  it('makes the output of a task whose output is its first input changed, whatever else it is given', async () => {
    for (const given of [null, launch]) {
      const patch = patchAfter(storage, repo, taskOf(variant('patch', { fold: none })), [rows], given)!;
      assert.deepEqual([patch.makesOutput, [...patch.changes]], [true, ['input-0.beast2']]);
      const plan = await patch.plan();
      assert.deepEqual(plan.jobs.map(({ base, job }) => [base, job.base]), [[rows, 'input-0.beast2']]);
      assert.deepEqual(plan.stored(new Map([[0, 'b'.repeat(64)]])), { kind: 'output', outputHash: 'b'.repeat(64) });
      assert.deepEqual(plan.stored(new Map()), { kind: 'output', outputHash: rows }, 'nothing changed');
      assert.equal(plan.refused(variant('conflict', { job: 0n, message: 'no', locations: [] })), null, 'a refusal is the execution\'s failure');
    }
    // One with no input names nothing to change
    await assert.rejects(patchAfter(storage, repo, taskOf(variant('patch', { fold: none })), [], null)!.plan(), /its first input changed, and it has no input/);
  });

  it('applies the delta of a mutation\'s program, and answers a refusal', async () => {
    const patch = patchAfter(storage, repo, taskOf(variant('dict', { merge: none })), ['c'.repeat(64)], launch)!;
    assert.deepEqual([patch.makesOutput, patch.changes.size], [false, 0]);
    const plan = await patch.plan();
    assert.deepEqual(plan.jobs.map(({ base }) => base), [rows]);
    assert.deepEqual(plan.stored(new Map([[0, 'b'.repeat(64)]])),
      { kind: 'delta', apply: { kind: 'applied', written: { kind: 'plain', targets: new Map([['primary', 'b'.repeat(64)]]) } } });
    assert.deepEqual(plan.refused(variant('conflict', { job: 0n, message: 'row a is there', locations: [] })),
      { kind: 'delta', apply: { kind: 'refused', refusal: 'conflict', message: 'primary: row a is there' } });
    assert.equal(plan.refused(variant('failed', { message: 'no', locations: [] })), null);
  });
});

describe('what an execution leaves', () => {
  const making: ProgramPatch = { makesOutput: true, changes: new Set(), plan: () => Promise.reject(new Error('planned already')) };
  const applying: ProgramPatch = { ...making, makesOutput: false };
  const apply: MutationApply = { kind: 'refused', refusal: 'conflict', message: 'stale' };
  const output = (): Promise<string> => Promise.resolve('the program\'s');
  const patched = (answer: ProgramPatched) => (): Promise<ProgramPatched> => Promise.resolve(answer);

  it('is what its program wrote, and what became of its delta; or what the patch made, and nothing its program wrote', async () => {
    assert.deepEqual(await storeExecution(null, output, null), { outputHash: 'the program\'s', applied: undefined });
    assert.deepEqual(await storeExecution(applying, output, patched({ kind: 'delta', apply })), { outputHash: 'the program\'s', applied: apply });
    let stored = false;
    const program = (): Promise<string> => { stored = true; return output(); };
    assert.deepEqual(await storeExecution(making, program, patched({ kind: 'output', outputHash: 'the patch\'s' })), { outputHash: 'the patch\'s', applied: undefined });
    assert.equal(stored, false);
    await assert.rejects(storeExecution(making, program, null), /^Error: nothing made the task's output/);
  });

  it('raises a failure of either once both have settled, the program\'s first', async () => {
    let settled = 0;
    const late = <T>(answer: () => T) => async (): Promise<T> => {
      await new Promise((resolve) => { setImmediate(resolve); });
      settled++;
      return answer();
    };
    const fails = (why: string) => (): never => { throw new Error(why); };
    for (const [program, patch, why] of [
      [() => Promise.reject(new Error('the disk is full')), late((): ProgramPatched => ({ kind: 'delta', apply })), /^Error: the disk is full$/],
      [late(() => 'the program\'s'), () => Promise.reject(new Error('a segment is gone')), /^Error: a segment is gone$/],
    ] as [() => Promise<string>, () => Promise<ProgramPatched>, RegExp][]) {
      settled = 0;
      await assert.rejects(storeExecution(applying, program, patch), why);
      assert.equal(settled, 1, 'the other had ended');
    }
    await assert.rejects(storeExecution(applying, late(fails('the program\'s')), late(fails('the patch\'s'))), /^Error: the program's$/);
  });
});
