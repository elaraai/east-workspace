/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A program's IR bundle, read: its function, whether async or not, and the
 * collection it emits into. Whatever reads a program's IR reads it here.
 *
 * @packageDocumentation
 */

import { decodeAsyncEastIR, decodeEastIR, variant, type AsyncFunctionIR, type EastTypeValue, type FunctionIR } from '@elaraai/east';

/**
 * A program's function, from its IR bundle: a function's or an async one's.
 *
 * @param bytes - The IR bundle
 * @returns The function's IR
 * @throws {Error} When the bytes decode as neither.
 */
export function decodeProgramIR(bytes: Uint8Array): FunctionIR | AsyncFunctionIR {
  try {
    return decodeEastIR(bytes).ir;
  } catch (err) {
    try {
      return decodeAsyncEastIR(bytes).ir;
    } catch {
      throw err;
    }
  }
}

/**
 * The collection an array, set or dict program emits into, from the type its
 * trailing `emit` parameter takes: an Array or Set of its one argument, or a
 * Dict of its two.
 *
 * @param program - The program's IR bundle
 * @param kind - The output's kind
 * @returns The collection type
 * @throws {Error} When the bytes decode as no function.
 */
export function emittedCollectionType(program: Uint8Array, kind: 'array' | 'set' | 'dict'): EastTypeValue {
  const signature = decodeProgramIR(program).value.type.value as { inputs: EastTypeValue[] };
  const emitted = (signature.inputs.at(-1)!.value as { inputs: EastTypeValue[] }).inputs;
  const type = kind === 'array'
    ? variant('Array', emitted[0]!)
    : kind === 'set'
      ? variant('Set', emitted[0]!)
      : variant('Dict', { key: emitted[0]!, value: emitted[1]! });
  return type as EastTypeValue;
}
