/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A program, by the hash that names it.
 *
 * The hash of a task's program, a mutation's or a load's names one East
 * function's IR bundle; or, for a program that emits a Dict, it may name a
 * two-pass program (`TwoPassProgramType` in `@elaraai/e3-types`): two
 * functions, which one unit runs in turn (`runUnitOf`). Whatever has to know
 * which of them a hash names asks here, and whatever reads a function's IR
 * decodes it here, whether the function is async or not.
 *
 * @packageDocumentation
 */

import { decodeAsyncEastIR, decodeEastIR, variant, type AsyncFunctionIR, type EastTypeValue, type FunctionIR } from '@elaraai/east';
import { PROGRAM_HEAD_BYTES, decodeTwoPassProgram, isTwoPassProgram, twoPassProgramObjects, type TwoPassProgram } from '@elaraai/e3-types';
import { ObjectCorruptError } from '../errors.js';
import { hashMemo, storageMemoKey } from '../memo.js';
import type { StorageBackend } from '../storage/interfaces.js';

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

/** How many programs this process keeps the form of ({@link twoPassOf}). */
const PROGRAMS_KEPT = 256;

/** What programs turned out to be, by their repository and hash: their two
 *  functions, or `null` for one. */
const programs = hashMemo<TwoPassProgram | null>(PROGRAMS_KEPT);

/** Reads a program's object: its first `most` bytes, or all of it. */
export type ProgramRead = (most?: number) => Promise<Uint8Array>;

/**
 * The functions of a two-pass program, by the program's hash.
 *
 * @remarks
 * A program's head says which it is, so no function's IR is read to learn it,
 * and its hash fixes the answer, which the process keeps.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - The program's hash
 * @param read - Reads its object, for a host that has placed it already; from
 *   the store by default
 * @returns The two functions, or `null` where the program is one
 * @throws {ObjectCorruptError} When the object is tagged as a two-pass program
 *   and does not decode as one.
 */
export async function twoPassOf(
  storage: StorageBackend,
  repo: string,
  hash: string,
  read: ProgramRead = (most) => most === undefined ? storage.objects.read(repo, hash) : storage.objects.readRange(repo, hash, 0, most),
): Promise<TwoPassProgram | null> {
  const held = heldTwoPassOf(storage, repo, hash);
  if (held !== undefined) return held;
  const head = await read(PROGRAM_HEAD_BYTES);
  let program: TwoPassProgram | null = null;
  if (isTwoPassProgram(head)) {
    const bytes = head.length < PROGRAM_HEAD_BYTES ? head : await read();
    try {
      program = decodeTwoPassProgram(bytes);
    } catch (err) {
      throw new ObjectCorruptError(hash, err instanceof Error ? err.message : String(err));
    }
  }
  programs.set(storageMemoKey(storage, repo, hash), program);
  return program;
}

/**
 * What this process has found a program to be, reading nothing.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - The program's hash
 * @returns As {@link twoPassOf} answers, or `undefined` where the process does
 *   not hold the answer
 */
export function heldTwoPassOf(storage: StorageBackend, repo: string, hash: string): TwoPassProgram | null | undefined {
  return programs.get(storageMemoKey(storage, repo, hash));
}

/**
 * Every object a program is: the one its hash names, and, of a two-pass
 * program, its functions and the first's merge. What travels with a package,
 * and what a unit that runs the program is let read.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - The program's hash
 * @returns Their hashes, the program's own first
 * @throws {ObjectCorruptError} As {@link twoPassOf} does.
 */
export async function programObjects(storage: StorageBackend, repo: string, hash: string): Promise<string[]> {
  const passes = await twoPassOf(storage, repo, hash);
  return passes === null ? [hash] : [hash, ...twoPassProgramObjects(passes)];
}

/**
 * The collection an array, set or dict program emits into: of one function, the
 * type its trailing `emit` parameter takes — an Array or Set of its one
 * argument, or a Dict of its two — and of two, the type the program names.
 *
 * @param program - The program's object
 * @param kind - The output's kind
 * @returns The collection type
 * @throws {Error} When the bytes decode as neither a function nor a two-pass
 *   program.
 */
export function emittedCollectionType(program: Uint8Array, kind: 'array' | 'set' | 'dict'): EastTypeValue {
  if (isTwoPassProgram(program)) return decodeTwoPassProgram(program).type;
  const signature = decodeProgramIR(program).value.type.value as { inputs: EastTypeValue[] };
  const emitted = (signature.inputs.at(-1)!.value as { inputs: EastTypeValue[] }).inputs;
  const type = kind === 'array'
    ? variant('Array', emitted[0]!)
    : kind === 'set'
      ? variant('Set', emitted[0]!)
      : variant('Dict', { key: emitted[0]!, value: emitted[1]! });
  return type as EastTypeValue;
}
