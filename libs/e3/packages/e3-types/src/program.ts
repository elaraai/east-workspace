/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a program's hash names.
 *
 * A task's program, a mutation's and a load's are each named by a hash. It is
 * the hash of an East function's IR bundle. Or, for a program that emits a
 * Dict, it may be the hash of a **two-pass program** ({@link
 * TwoPassProgramType}): two East functions, which one unit runs in turn (#2100).
 *
 * Two-pass programs are package-borne, beside the task, mutation and record
 * objects that name them, and stored content-addressed, so the hash of what
 * names one covers both functions.
 */

import {
  ArrayType, EastTypeValueType, IntegerType, OptionType, StringType, StructType, decodeBeast2For, encodeBeast2For, readBeast2Type,
  type EastTypeValue, type ValueTypeOf,
} from '@elaraai/east';

/** The kind tag a two-pass program carries: what tells it from a function's
 *  IR, and what the garbage collector dispatches on. */
export const TWO_PASS_PROGRAM_KIND = '$two_pass';

/**
 * A program of two East functions, which one unit runs in turn.
 *
 * @remarks
 * The first emits entries in any order, as it comes to them. The runner sorts
 * them, as it sorts what any task emits into a Dict, in the unit's own folder.
 * The second goes over them in key order, beside the task's inputs, and emits
 * what the program gives. So a program that has to take what it makes in order
 * holds none of it.
 *
 * @property kind - Always {@link TWO_PASS_PROGRAM_KIND}
 * @property first - The function over the task's inputs, `(…inputs, emit) →
 *   Null`: the hash of its IR bundle, and of the `(K, V, V) → V` bundle that
 *   makes one of a key it emits again, which is refused where there is none
 * @property second - The function over the Dict the first emitted, `(emitted,
 *   …inputs, emit) → Null`: the hash of its IR bundle, and the positions, among
 *   the task's inputs, of those it takes after the Dict
 * @property type - The Dict the second emits into, which is the program's: as
 *   its last parameter says, so that nothing decodes a function to learn it
 */
export const TwoPassProgramType = StructType({
  kind: StringType,
  first: StructType({ program: StringType, merge: OptionType(StringType) }),
  second: StructType({ program: StringType, inputs: ArrayType(IntegerType) }),
  type: EastTypeValueType,
});
export type TwoPassProgramType = typeof TwoPassProgramType;
export type TwoPassProgram = ValueTypeOf<typeof TwoPassProgramType>;

/** Encodes a {@link TwoPassProgramType} object for the object store. */
export const encodeTwoPassProgram: (program: TwoPassProgram) => Uint8Array = encodeBeast2For(TwoPassProgramType);

const decodeCurrentProgram = decodeBeast2For(TwoPassProgramType);

/** The bytes of a program's head that say which of the two it is
 *  ({@link isTwoPassProgram}): many times what either's type takes. */
export const PROGRAM_HEAD_BYTES = 64 * 1024;

/**
 * Whether a program's bytes are a two-pass program's, and not a function's IR.
 *
 * @remarks
 * The type the bytes begin with says so: a two-pass program is a struct led by
 * its kind tag, and an IR bundle is of a recursive type. Bytes that name no
 * type are left to whatever runs the program, which says what is wrong with
 * them.
 *
 * @param head - The program's bytes, or their first {@link PROGRAM_HEAD_BYTES}
 * @returns Whether {@link decodeTwoPassProgram} is what reads the program
 *
 * @example
 * ```ts
 * const bytes = await storage.objects.read(repo, task.body.value.program);
 * const program = isTwoPassProgram(bytes) ? decodeTwoPassProgram(bytes) : null;
 * ```
 */
export function isTwoPassProgram(head: Uint8Array): boolean {
  let type: EastTypeValue;
  try {
    type = readBeast2Type(head);
  } catch {
    return false;
  }
  if (type.type !== 'Struct') return false;
  const tag = type.value[0];
  return tag !== undefined && tag.name === 'kind' && tag.type.type === 'String';
}

/**
 * Decode a two-pass program.
 *
 * @param data - The stored bytes
 * @returns The program
 * @throws {Error} When the bytes are not a current two-pass program: a package
 *   exported by another release of the SDK, or an object that is no program
 */
export function decodeTwoPassProgram(data: Uint8Array): TwoPassProgram {
  let program: TwoPassProgram;
  try {
    program = decodeCurrentProgram(data);
  } catch (err) {
    throw new Error(
      `the program does not decode: the package was exported by another release of the e3 SDK — re-export it with the current one ` +
      `(${err instanceof Error ? err.message : String(err)})`,
    );
  }
  if (program.kind !== TWO_PASS_PROGRAM_KIND) {
    throw new Error(`the object is not a program: its kind is '${program.kind}', not '${TWO_PASS_PROGRAM_KIND}'`);
  }
  return program;
}

/**
 * Every object a two-pass program names: its functions, and its first
 * function's merge where it has one.
 *
 * @param program - The program
 * @returns Their hashes, in the order a unit runs them
 */
export function twoPassProgramObjects(program: TwoPassProgram): string[] {
  const { first, second } = program;
  return [first.program, ...(first.merge.type === 'some' ? [first.merge.value] : []), second.program];
}
