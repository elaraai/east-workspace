/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Task object wire: the typed task object's round trip, an earlier release's
 * read as today's, and its refusals.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ArrayType, BlobType, DictType, FloatType, IntegerType, OptionType, StringType, StructType, VariantType, encodeBeast2For, equalFor, none, printFor, some, toEastTypeValue, variant } from '@elaraai/east';
import {
  TASK_OBJECT_KIND,
  TaskBodyType,
  TaskInputType,
  TaskObjectType,
  TaskOutputKindType,
  TaskOutputType,
  TaskPartitionType,
  TaskRoleType,
  beforeObjects,
  decodeTaskObject,
  outputObjects,
  outputPrograms,
  type TaskObject,
  type TaskOutputKind,
} from './task.js';
import { RunnerType, type RunnerValue } from './runner.js';
import { TreePathType } from './structure.js';

describe('TaskObjectType', () => {
  const sales = [variant('field', 'inputs'), variant('field', 'sales')];
  const rates = [variant('field', 'inputs'), variant('field', 'rates')];
  const jobs = [variant('field', 'records'), variant('field', 'jobs')];
  const totals = [variant('field', 'tasks'), variant('field', 'totals'), variant('field', 'output')];
  /** A runner its author named, as every form of a task object holds one. */
  const named: RunnerValue = variant('east_node', { platforms: ['@elaraai/east-node-std'], decode: variant('lazy', null) });
  const base: TaskObject = {
    kind: TASK_OBJECT_KIND,
    body: variant('east', { program: 'a'.repeat(64), before: [] }),
    runner: named,
    inputs: [{ path: sales, index: none, source: none, partition: none }],
    output: { path: totals, kind: variant('value', null) },
    role: variant('data', null),
    environment: none,
  };

  it('round-trips every body, output kind and role', () => {
    const tasks: TaskObject[] = [
      base,
      {
        ...base,
        body: variant('command', { commandIr: 'b'.repeat(64) }),
        runner: variant('custom', { command: [] }),
        environment: some('c'.repeat(64)),
      },
      {
        ...base,
        inputs: [{ path: sales, index: none, source: none, partition: some(variant('cut', { by: ['account', 'at.day'] })) }, { path: rates, index: none, source: none, partition: none }],
        output: { path: totals, kind: variant('dict', { merge: some('d'.repeat(64)) }) },
      },
      {
        ...base,
        inputs: [{ path: jobs, index: none, source: some('erp'), partition: some(variant('cut_case', { by: ['account'], case: 'erp' })) }],
        output: { path: totals, kind: variant('dict', { merge: none }) },
      },
      {
        ...base,
        inputs: [{ path: sales, index: none, source: none, partition: some(variant('each', null)) }, { path: rates, index: none, source: none, partition: none }],
        output: { path: totals, kind: variant('array', null) },
      },
      { ...base, output: { path: totals, kind: variant('fold', { zero: 'e'.repeat(64), combine: 'f'.repeat(64) }) } },
      { ...base, output: { path: totals, kind: variant('set', null) } },
      // A change applied to its first input, and one whose changes are folded with what is there
      { ...base, output: { path: totals, kind: variant('patch', { fold: none }) } },
      { ...base, output: { path: totals, kind: variant('patch', { fold: some('9'.repeat(64)) }) } },
      // Changes to a table's rows, a mutation's or a load's
      { ...base, output: { path: totals, kind: variant('changes', { merge: some('d'.repeat(64)) }) } },
      // Functions that run before its program
      {
        ...base,
        body: variant('east', {
          program: 'a'.repeat(64), before: [{ program: '6'.repeat(64), merge: some('7'.repeat(64)) }, { program: '8'.repeat(64), merge: none }],
        }),
      },
      { ...base, runner: variant('east_py', { platforms: ['east-py-std'], decode: variant('whole', null) }) },
      // One whose author named no runner
      { ...base, runner: variant('default', null) },
      { ...base, role: variant('ui', { paths: [sales], functions: ['forecast'], records: ['plans'], pages: [rates] }) },
      // An index of a record, read beside the record itself (and per-source composite index)
      { ...base, inputs: [{ path: jobs, index: some('jobs_by_press'), source: some('own'), partition: none }, { path: jobs, index: none, source: none, partition: none }] },
      // A loop over a collection: its step's tasks, each input from the step, the loop or a task before it
      {
        ...base,
        body: variant('loop', {
          state: 1n,
          over: some(0n),
          max: none,
          condition: none,
          tasks: [
            { name: 'candidates', task: '1'.repeat(64), inputs: [variant('state', null), variant('item', null), variant('input', 2n)] },
            { name: 'left', task: '2'.repeat(64), inputs: [variant('state', null), variant('task', 0n), variant('index', null)] },
          ],
          next: 1n,
          part: some(0n),
        }),
        runner: variant('custom', { command: [] }),
        inputs: [{ path: sales, index: none, source: none, partition: none }, { path: rates, index: none, source: none, partition: none }, { path: jobs, index: none, source: none, partition: none }],
      },
      // A loop that runs while its condition holds, up to a bound
      {
        ...base,
        body: variant('loop', {
          state: 0n,
          over: none,
          max: some(1n),
          condition: some({ name: '$condition', task: '3'.repeat(64), inputs: [variant('state', null), variant('index', null)] }),
          tasks: [{ name: 'improved', task: '4'.repeat(64), inputs: [variant('state', null)] }],
          next: 0n,
          part: none,
        }),
        runner: variant('custom', { command: [] }),
        inputs: [{ path: sales, index: none, source: none, partition: none }, { path: rates, index: none, source: none, partition: none }],
      },
      // What a loop's steps added, collected by the output kind
      {
        ...base,
        body: variant('collect', { loop: '5'.repeat(64), type: toEastTypeValue(DictType(StringType, FloatType)) }),
        output: { path: totals, kind: variant('dict', { merge: some('d'.repeat(64)) }) },
      },
    ];
    const encode = encodeBeast2For(TaskObjectType);
    // Compared as East values: a type a task object holds is one, whatever
    // its decoder leaves off the object it builds
    const equal = equalFor(TaskObjectType);
    const print = printFor(TaskObjectType);
    for (const original of tasks) {
      const decoded = decodeTaskObject(encode(original));
      assert.ok(equal(decoded, original), `${print(decoded)} is not ${print(original)}`);
    }
  });

  it('refuses a task object an older SDK exported, saying to re-export the package', () => {
    const PreCutoverTaskObjectType = StructType({
      commandIr: StringType,
      inputs: ArrayType(TreePathType),
      output: TreePathType,
      kind: OptionType(StringType),
      metadata: OptionType(BlobType),
      runner: RunnerType,
      environment: OptionType(StringType),
    });
    const older = encodeBeast2For(PreCutoverTaskObjectType)({
      commandIr: 'a'.repeat(64),
      inputs: [[variant('field', 'tasks'), variant('field', 'totals'), variant('field', 'function_ir')], sales],
      output: totals,
      kind: none,
      metadata: none,
      runner: variant('east_node', { platforms: [], decode: variant('lazy', null) }),
      environment: none,
    });
    assert.throws(() => decodeTaskObject(older), /exported by an older e3 SDK — re-export it with the current one/);
  });

  it('refuses a task object whose runner predates its decode, saying to re-export the package', () => {
    // A stock runner as a package exported before runners said how they read
    // a program's inputs: its platforms alone.
    const PreDecodeRunnerType = VariantType({
      east_node: StructType({ platforms: ArrayType(StringType) }),
      east_py: StructType({ platforms: ArrayType(StringType) }),
      east_c: StructType({ platforms: ArrayType(StringType) }),
      custom: StructType({ command: ArrayType(StringType) }),
    });
    const older = encodeBeast2For(StructType({
      kind: StringType,
      body: TaskBodyType,
      runner: PreDecodeRunnerType,
      inputs: ArrayType(TaskInputType),
      output: TaskOutputType,
      role: TaskRoleType,
      environment: OptionType(StringType),
    }))({ ...base, runner: variant('east_node', { platforms: ['@elaraai/east-node-std'] }) });
    assert.throws(() => decodeTaskObject(older), /exported by an older e3 SDK — re-export it with the current one/);
  });

  it('reads a task object whose inputs predate the index and the source they may name: they name none', () => {
    // An input as a package exported before an input could be an index of a
    // record: its path and its partition alone.
    const older = encodeBeast2For(StructType({
      kind: StringType,
      body: TaskBodyType,
      runner: RunnerType,
      inputs: ArrayType(StructType({ path: TreePathType, partition: TaskInputType.fields.partition })),
      output: TaskOutputType,
      role: TaskRoleType,
      environment: OptionType(StringType),
    }))({ ...base, runner: named, inputs: [{ path: sales, partition: some(variant('each', null)) }] });
    assert.ok(equalFor(TaskObjectType)(decodeTaskObject(older),
      { ...base, inputs: [{ path: sales, index: none, source: none, partition: some(variant('each', null)) }] }));
  });

  it('refuses a task object whose inputs predate TaskSplitType, saying to re-export the package', () => {
    // An input as a package exported before `each` joined `cut`: partition was
    // Option<TaskPartitionType> directly.
    const older = encodeBeast2For(StructType({
      kind: StringType,
      body: TaskBodyType,
      runner: RunnerType,
      inputs: ArrayType(StructType({ path: TreePathType, index: OptionType(StringType), partition: OptionType(TaskPartitionType) })),
      output: TaskOutputType,
      role: TaskRoleType,
      environment: OptionType(StringType),
    }))({ ...base, runner: named, inputs: [{ path: sales, index: none, partition: some({ by: [] }) }] });
    assert.throws(() => decodeTaskObject(older), /exported by an older e3 SDK — re-export it with the current one/);
  });

  it('names every function that runs before a program, and its merge, in the order they run', () => {
    assert.deepEqual(beforeObjects([]), []);
    assert.deepEqual(beforeObjects([{ program: 'a', merge: some('b') }, { program: 'c', merge: none }]), ['a', 'b', 'c']);
  });

  it('names every object an output kind is made with, and which of them are programs', () => {
    const kinds: [TaskOutputKind, objects: string[], programs: string[]][] = [
      [variant('value', null), [], []],
      [variant('array', null), [], []],
      [variant('set', null), [], []],
      [variant('dict', { merge: none }), [], []],
      [variant('dict', { merge: some('merge') }), ['merge'], ['merge']],
      [variant('fold', { zero: 'zero', combine: 'combine' }), ['zero', 'combine'], ['combine']],
      [variant('patch', { fold: none }), [], []],
      [variant('patch', { fold: some('fold') }), ['fold'], ['fold']],
      [variant('changes', { merge: none }), [], []],
      [variant('changes', { merge: some('merge') }), ['merge'], ['merge']],
    ];
    for (const [kind, objects, programs] of kinds) {
      assert.deepEqual(outputObjects(kind), objects, kind.type);
      assert.deepEqual(outputPrograms(kind), programs, kind.type);
    }
    // Every kind there is, so a new one is asked for what it names
    assert.deepEqual([...new Set(kinds.map(([kind]) => kind.type))].sort(), Object.keys(TaskOutputKindType.cases).sort());
  });

  it('reads a task object exported before an output could be a change to the first input, or changes to rows', () => {
    const { patch: _patch, changes: _changes, ...before } = TaskOutputKindType.cases;
    const older = encodeBeast2For(StructType({
      ...TaskObjectType.fields, output: StructType({ path: TreePathType, kind: VariantType(before) }),
    }))({ ...base, output: { path: totals, kind: variant('dict', { merge: some('d'.repeat(64)) }) } });
    assert.ok(equalFor(TaskObjectType)(decodeTaskObject(older),
      { ...base, output: { path: totals, kind: variant('dict', { merge: some('d'.repeat(64)) }) } }));
  });

  it('reads a task object whose body predates loops, and functions that run before a program: none do', () => {
    // A body as a package exported before a task could be a loop or collect
    // one's steps: an East program or a command alone.
    const older = encodeBeast2For(StructType({
      kind: StringType,
      body: VariantType({ east: StructType({ program: StringType }), command: StructType({ commandIr: StringType }) }),
      runner: RunnerType,
      inputs: ArrayType(TaskInputType),
      output: TaskOutputType,
      role: TaskRoleType,
      environment: OptionType(StringType),
    }))({ ...base, runner: named, body: variant('east', { program: 'a'.repeat(64) }) });
    assert.ok(equalFor(TaskObjectType)(decodeTaskObject(older), base));
  });

  it('reads a task object exported before a task could name no runner: it keeps the runner it names', () => {
    const older = encodeBeast2For(StructType({ ...TaskObjectType.fields, runner: RunnerType }))({ ...base, runner: named });
    assert.ok(equalFor(TaskObjectType)(decodeTaskObject(older), base));
  });

  it('refuses an object of the task shape that carries another kind tag', () => {
    assert.throws(() => decodeTaskObject(encodeBeast2For(TaskObjectType)({ ...base, kind: '$plan' })), /its kind is '\$plan', not '\$task'/);
  });

  it('throws for bytes of no known task shape', () => {
    assert.throws(() => decodeTaskObject(encodeBeast2For(IntegerType)(7n)), /re-export/);
  });
});
