/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Function object types for e3.
 *
 * An `e3.function` is a named, typed function stored in a package and
 * invoked by name with argument values over the CLI and HTTP API. It may
 * read datasets of the workspace a call runs through — its inputs — beside
 * the arguments its caller passes, and name the records among them a call
 * may pass drafts of: mutation calls that are not committed, laid over the
 * record for that call alone. Unlike a task it is not part of the dataflow
 * graph, and triggers no recomputation.
 *
 * The function object stores its signature explicitly so `describe` and
 * arity/type validation work from the small function object without
 * loading the IR bundle, and so dynamic callers (CLI literal parsing,
 * non-TS clients) have the types they need to encode arguments.
 */

import { StructType, StringType, ArrayType, EastTypeType, OptionType, ValueTypeOf, decodeBeast2For } from '@elaraai/east';
import { RunnerType } from './runner.js';
import { TreePathType, pathToString } from './structure.js';

/**
 * What a function reads from the workspace a call runs in: a dataset, or an
 * index of a record, which is read through the record's dataset.
 *
 * @property path - The dataset's path: for an index, its record's
 * @property index - The index of the record at `path` the input reads, by its
 *   name on the record: the body is given the index's entries,
 *   `Dict<{ ik, k }, P>`, at the state the record is pinned at. `none` for the
 *   dataset itself
 * @property source - For a composite record's entry index, the source name
 *   whose per-source manifest this parameter reads; `none` for plain records,
 *   composite primaries, and composite summary indexes
 */
export const FunctionInputType = StructType({
  path: TreePathType,
  index: OptionType(StringType),
  source: OptionType(StringType),
});
export type FunctionInputType = typeof FunctionInputType;
export type FunctionInput = ValueTypeOf<typeof FunctionInputType>;

/**
 * An input as a message names it: its dataset's keypath, or, for an index of a
 * record, the index (and optional composite source) and its record's keypath.
 *
 * @param input - The input: a function's, a task's, or one a call read
 * @returns `.inputs.prices`, or `the index jobs_by_press of .records.jobs`
 */
export function inputLabel(input: Pick<FunctionInput, 'path' | 'index'> & { readonly source?: FunctionInput['source'] }): string {
  const at = pathToString(input.path);
  if (input.index.type === 'some') {
    const src = input.source?.type === 'some' ? ` (source ${input.source.value})` : '';
    return `the index ${input.index.value}${src} of ${at}`;
  }
  return input.source?.type === 'some' ? `source ${input.source.value} of ${at}` : at;
}

/**
 * Function object stored in the object store, referenced by name from
 * `PackageObject.functions`.
 */
export const FunctionObjectType = StructType({
  /** Hash of the encoded EastIR bundle (encodeEastIR), as a task's program is.
   *  Its parameters are the inputs' types, in `inputs` order, then
   *  `argTypes`. */
  bodyIr: StringType,
  /** What a call reads from the workspace it runs in ({@link FunctionInputType}):
   *  each dataset pinned at its hash when the call launches and passed before
   *  the caller's arguments, the inputs of one record — the record and any of
   *  its indexes — at one state of it; empty for a function that reads none. */
  inputs: ArrayType(FunctionInputType),
  /** The records a call may pass drafts of, by name: each a record one of
   *  `inputs` reads, which the call then reads with its drafts laid over it.
   *  A call that passes a draft of any other record is `invalid`; empty for a
   *  function that takes none. */
  drafts: ArrayType(StringType),
  /** The types of the arguments a caller passes, after the inputs, surfaced
   *  for arity/type validation and `describe` without decoding the whole
   *  IR. */
  argTypes: ArrayType(EastTypeType),
  /** Return type — used to decode the result `value` blob client-side. */
  outputType: EastTypeType,
  /** Author-chosen runtime: a stock runner runs the function as a unit, and a
   *  `custom` one runs its command with `run`'s arguments. */
  runner: RunnerType,
  /**
   * Hash of an `EnvironmentSpecType` object the function executes in;
   * `none` ⇒ the stock runtime image.
   */
  environment: OptionType(StringType),
});
export type FunctionObjectType = typeof FunctionObjectType;

export type FunctionObject = ValueTypeOf<typeof FunctionObjectType>;

const decodeCurrentFunction = decodeBeast2For(FunctionObjectType);

/**
 * Decode a `FunctionObject` from BEAST2 bytes.
 *
 * @remarks
 * A package-borne wire, so it changes by hard cutover: a package exported by
 * an older SDK is re-exported with the current one, and this says so.
 *
 * @param data - the stored bytes
 * @returns the function object
 * @throws {Error} When the bytes are not a current function object — a
 *   package exported by an older SDK, which is re-exported with the current
 *   one.
 */
export function decodeFunctionObject(data: Uint8Array): FunctionObject {
  try {
    return decodeCurrentFunction(data);
  } catch (err) {
    throw new Error(
      `the function object does not decode: the package was exported by an older e3 SDK — re-export it with the current one ` +
      `(${err instanceof Error ? err.message : String(err)})`,
    );
  }
}
