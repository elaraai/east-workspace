/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A mutation's arguments, which its declaration lists by position.
 *
 * A mutation's program is called as the runner calls every write — `(State,
 * …Args, Emit) → Null`, with as many arguments as the mutation declares — and
 * calls the author's function with them. The places a program meets the
 * arguments by position are made here: the program's entry, which hands them
 * on as one struct, `{ arg0, arg1, … }`; the author's function, called with
 * that struct's fields in order; and the entry of a program over what a
 * function before it wrote, which reads none of them. Each builds and reads the
 * struct by its fields' names (`East.struct`, `East.fields`), which East checks
 * against its type as the program is built; everything between is ordinary East
 * over the struct.
 *
 * @packageDocumentation
 */
import { East, NullType, StructType, type EastType, type FunctionExpr } from '@elaraai/east';
import { functionAt, type IndexFunction } from './record-guards.js';

/** A mutation's arguments as one struct, by position: `{ arg0, arg1, … }`. */
export type ArgumentsType = StructType<Record<string, EastType>>;

/**
 * The struct a mutation's arguments are handed on in.
 *
 * @param argTypes - The arguments' types, in order
 * @returns `{ arg0, arg1, … }`
 */
export function argumentsType(argTypes: readonly EastType[]): ArgumentsType {
  return StructType(argTypes.map((type, at): readonly [string, EastType] => [`arg${at}`, type]));
}

/**
 * A mutation's program as the runner calls it, `(State, …Args, Emit) → Null`:
 * the state, the arguments as one struct, and the emit, handed to `write`.
 *
 * @param stateType - The record's state type
 * @param argTypes - The arguments' types, in order
 * @param emitType - The delta's emit
 * @param write - `(State, Args, Emit) → Null`
 * @returns The program
 */
export function programOverArguments(
  stateType: EastType, argTypes: readonly EastType[], emitType: EastType, write: FunctionExpr<[EastType, ArgumentsType, EastType], NullType>,
): FunctionExpr<EastType[], NullType> {
  const argsType = argumentsType(argTypes);
  const restType = argumentsAndEmitType(argTypes, emitType);
  const argNames = Object.keys(argsType.fields);
  return East.function([stateType, ...argTypes, emitType], NullType, ($, state, ...rest) => {
    const writeFn = $.const(write);
    const after = $.let(East.struct(restType, rest));
    $(writeFn(state, East.struct(argsType, East.fields(after, argNames)), East.field(after, 'emit')));
  });
}

/** The parameters after the state, as one struct: the arguments in order, then the emit. */
function argumentsAndEmitType(argTypes: readonly EastType[], emitType: EastType): ArgumentsType {
  return StructType([...Object.entries(argumentsType(argTypes).fields), ["emit", emitType] as const]);
}

/**
 * A mutation's program over what the function before it wrote, as the runner
 * calls it, `(Writes, State, …Args, Emit) → Null`: the writes, the state and the
 * emit, handed to `write`. The arguments are the function before's to read.
 *
 * @param writesType - The Dict the function before it emitted
 * @param stateType - The record's state type
 * @param argTypes - The arguments' types, in order
 * @param emitType - The delta's emit
 * @param write - `(Writes, State, Emit) → Null`
 * @returns The program
 */
export function programOverWrites(
  writesType: EastType, stateType: EastType, argTypes: readonly EastType[], emitType: EastType, write: FunctionExpr<[EastType, EastType, EastType], NullType>,
): FunctionExpr<EastType[], NullType> {
  const restType = argumentsAndEmitType(argTypes, emitType);
  return East.function([writesType, stateType, ...argTypes, emitType], NullType, ($, writes, state, ...rest) => {
    const writeFn = $.const(write);
    const after = $.let(East.struct(restType, rest));
    $(writeFn(writes, state, East.field(after, 'emit')));
  });
}

/**
 * The author's function called with the struct of its arguments: `(State,
 * Args, …after) → output`, which calls `fn(state, args.arg0, …, …after)`.
 *
 * @param fn - The author's function, `(State, …Args, …after) → output`
 * @param stateType - The record's state type
 * @param argTypes - The arguments' types, in order
 * @param after - What the function takes after them: an `edit` body's capability
 * @param output - What it returns
 * @returns The function over the struct
 * @throws {Error} When `fn` is not the East function of that signature
 */
export function callWithArguments(
  fn: IndexFunction, stateType: EastType, argTypes: readonly EastType[], after: readonly EastType[], output: EastType,
): FunctionExpr<EastType[], EastType> {
  const call = functionAt(fn, [stateType, ...argTypes, ...after], output);
  const argsType = argumentsType(argTypes);
  return East.function([stateType, argsType, ...after], output, ($, state, args, ...rest) => {
    const callFn = $.const(call);
    return callFn(state, ...East.fields(args), ...rest);
  });
}
