/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a program's hash names: a two-pass program's round trip and its
 * refusals, and what tells one from a function's IR.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ArrayType, DictType, East, FunctionType, IntegerType, NullType, StringType, StructType, encodeBeast2For, encodeEastIR, equalFor, none, some,
  toEastTypeValue,
} from '@elaraai/east';
import {
  PROGRAM_HEAD_BYTES, TWO_PASS_PROGRAM_KIND, TwoPassProgramType, decodeTwoPassProgram, encodeTwoPassProgram, isTwoPassProgram, twoPassProgramObjects,
  type TwoPassProgram,
} from './program.js';

const same = equalFor(TwoPassProgramType);
const [FIRST, MERGE, SECOND] = ['1', '2', '3'].map((digit) => digit.repeat(64)) as [string, string, string];

/** A program that emits into a Dict of Integers. */
const program = (over: Partial<TwoPassProgram> = {}): TwoPassProgram => ({
  kind: TWO_PASS_PROGRAM_KIND,
  first: { program: FIRST, merge: some(MERGE) },
  second: { program: SECOND, inputs: [1n] },
  type: toEastTypeValue(DictType(StringType, IntegerType)),
  ...over,
});

const emitType = FunctionType([StringType, IntegerType], NullType);
const FUNCTIONS = {
  'a function': East.function([ArrayType(StringType), emitType], NullType, ($, rows, emit) => {
    $.for(rows, ($, row) => { $(emit(row, 1n)); });
  }),
  'an async function': East.asyncFunction([ArrayType(StringType), emitType], NullType, ($, rows, emit) => {
    $.for(rows, ($, row) => { $(emit(row, 1n)); });
  }),
};

describe('a two-pass program', () => {
  it('is read back as it was written, with a merge and with none', () => {
    for (const written of [program(), program({ first: { program: FIRST, merge: none }, second: { program: SECOND, inputs: [] } })]) {
      const bytes = encodeTwoPassProgram(written);
      assert.ok(isTwoPassProgram(bytes));
      assert.ok(same(decodeTwoPassProgram(bytes), written));
    }
  });

  it('names its functions and the merge of the first, in the order a unit runs them', () => {
    assert.deepEqual(twoPassProgramObjects(program()), [FIRST, MERGE, SECOND]);
    assert.deepEqual(twoPassProgramObjects(program({ first: { program: FIRST, merge: none } })), [FIRST, SECOND]);
  });

  it("is told from a function's IR by the head of its bytes", () => {
    for (const [what, fn] of Object.entries(FUNCTIONS)) assert.equal(isTwoPassProgram(encodeEastIR(fn.toIR())), false, what);
    // Of a type far longer than what is read of it: what says which it is comes before it
    const wide = StructType(Array.from({ length: 6_000 }, (_, i) => [`a_field_of_a_wide_row_${i}`, IntegerType] as const));
    const bytes = encodeTwoPassProgram(program({ type: toEastTypeValue(DictType(StringType, wide)) }));
    const most = PROGRAM_HEAD_BYTES / 16;
    assert.ok(bytes.length > most, `${bytes.length} bytes`);
    assert.ok(isTwoPassProgram(bytes.subarray(0, most)));
    assert.equal(isTwoPassProgram(encodeEastIR(FUNCTIONS['a function'].toIR()).subarray(0, most)), false);
  });

  it('is not what bytes that name no type are, nor a value a program is not', () => {
    assert.equal(isTwoPassProgram(new Uint8Array()), false);
    assert.equal(isTwoPassProgram(new TextEncoder().encode('not beast2')), false);
    assert.equal(isTwoPassProgram(encodeBeast2For(DictType(StringType, IntegerType))(new Map())), false);
    assert.equal(isTwoPassProgram(encodeBeast2For(StructType({ name: StringType }))({ name: 'kind' })), false);
  });

  it('refuses one of another release, saying to re-export the package', () => {
    const earlier = StructType({ kind: StringType, first: StringType, second: StringType });
    const bytes = encodeBeast2For(earlier)({ kind: TWO_PASS_PROGRAM_KIND, first: FIRST, second: SECOND });
    assert.ok(isTwoPassProgram(bytes), 'it is read as a program, and refused, and never handed to a runner');
    assert.throws(() => decodeTwoPassProgram(bytes), /the program does not decode: .* re-export it with the current one/);
    assert.throws(() => decodeTwoPassProgram(encodeEastIR(FUNCTIONS['a function'].toIR())), /the program does not decode/);
  });

  it('refuses an object of its shape that carries another kind tag', () => {
    assert.throws(() => decodeTwoPassProgram(encodeTwoPassProgram(program({ kind: '$task' }))), /the object is not a program: its kind is '\$task', not '\$two_pass'/);
  });
});
