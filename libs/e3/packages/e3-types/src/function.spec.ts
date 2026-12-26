/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Function object wire: the function object's round trip, with an input that
 * is an index of a record; the form before an input named a source, which
 * reads; and the refusal of the form before an input was more than a path.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ArrayType, EastTypeType, IntegerType, OptionType, StringType, StructType, encodeBeast2For, equalFor, none, some, toEastTypeValue, variant } from '@elaraai/east';
import { FunctionObjectType, decodeFunctionObject, type FunctionObject } from './function.js';
import { RunnerType, type RunnerValue } from './runner.js';
import { TreePathType } from './structure.js';

describe('FunctionObjectType', () => {
  const jobs = [variant('field', 'records'), variant('field', 'jobs')];
  const presses = [variant('field', 'inputs'), variant('field', 'presses')];
  /** A runner its author named, as every form of a function object holds one. */
  const named: RunnerValue = variant('east_c', { platforms: [], decode: variant('lazy', null) });
  const base: FunctionObject = {
    bodyIr: 'a'.repeat(64),
    inputs: [],
    drafts: [],
    argTypes: [toEastTypeValue(StringType)],
    outputType: toEastTypeValue(IntegerType),
    runner: named,
    environment: none,
  };

  it('round-trips a function that reads nothing, datasets, and an index of a record beside the record', () => {
    const functions: FunctionObject[] = [
      base,
      { ...base, inputs: [{ path: presses, index: none, source: none }], environment: some('b'.repeat(64)) },
      {
        ...base,
        inputs: [
          { path: jobs, index: some('jobs_by_press'), source: some('own') },
          { path: jobs, index: some('jobs_by_press'), source: none },
          { path: jobs, index: none, source: none },
        ],
        drafts: ['jobs'],
      },
      // One whose author named no runner
      { ...base, runner: variant('default', null) },
    ];
    const encode = encodeBeast2For(FunctionObjectType);
    const same = equalFor(FunctionObjectType);
    for (const original of functions) {
      assert.ok(same(decodeFunctionObject(encode(original)), original), `a function with ${original.inputs.length} inputs decodes as it was encoded`);
    }
  });

  it('reads a function object whose inputs predate the source of a record they may name: they name none', () => {
    const older = encodeBeast2For(StructType({
      ...FunctionObjectType.fields,
      inputs: ArrayType(StructType({ path: TreePathType, index: OptionType(StringType) })),
    }))({ ...base, inputs: [{ path: jobs, index: some('jobs_by_press') }, { path: presses, index: none }] });
    assert.ok(equalFor(FunctionObjectType)(decodeFunctionObject(older),
      { ...base, inputs: [{ path: jobs, index: some('jobs_by_press'), source: none }, { path: presses, index: none, source: none }] }));
  });

  it('reads a function object exported before a function could name no runner: it keeps the runner it names', () => {
    const older = encodeBeast2For(StructType({ ...FunctionObjectType.fields, runner: RunnerType }))({ ...base, runner: named });
    assert.ok(equalFor(FunctionObjectType)(decodeFunctionObject(older), base));
  });

  it('refuses a function object whose inputs predate the index they may name, saying to re-export the package', () => {
    // A function object as a package exported before an input could be an
    // index of a record: each input its dataset's path alone.
    const older = encodeBeast2For(StructType({
      bodyIr: StringType,
      inputs: ArrayType(TreePathType),
      drafts: ArrayType(StringType),
      argTypes: ArrayType(EastTypeType),
      outputType: EastTypeType,
      runner: RunnerType,
      environment: OptionType(StringType),
    }))({ ...base, runner: named, inputs: [presses] });
    assert.throws(() => decodeFunctionObject(older), /exported by an older e3 SDK — re-export it with the current one/);
  });

  it('throws for bytes of no known function shape', () => {
    assert.throws(() => decodeFunctionObject(encodeBeast2For(IntegerType)(7n)), /re-export/);
  });
});
