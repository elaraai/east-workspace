/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Internal exports for East
 * These are more internal APIs that may be useful for tools and integrations
 */

import { platform } from './expr/block.js';
import type { EastType } from './types.js';
export { TypeSymbol } from './expr/expr.js';

export * from './eastir.js';
export * from './platform.js';
export * from './expr/block.js';
export * from './expr/function.js';
export * from './error.js';
export * from './ir.js';
export { OutOfScopeException } from './ast_to_ir.js';
export * from './type_of_type.js';
export * from './type_diff.js';
export * from './types.js';
export * from './fuzz.js';
export { decodeBeast2For, encodeBeast2For, compileFunctionIR, compileAsyncFunctionIR, type Beast2DecodeOptions } from './serialization/beast2/index.js';
export { type RuntimeContext } from './compile.js';
export { SortedSet } from './containers/sortedset.js';
export { SortedMap } from './containers/sortedmap.js';
// What a platform function that reads or describes JSON asks of its type
export { assertJsonReadable, assertJsonDescribable } from './serialization/json_form.js';
// Patch system internals - value-level operations
export { diffFor } from './patch/diff.js';
export { applyFor } from './patch/apply.js';
export { invertFor } from './patch/invert.js';
export { composeFor } from './patch/compose.js';
export { type DiffContext, type ApplyContext, type ComposeContext, type InvertContext } from './patch/types.js';
export * from './datetime_format/types.js';
export * from './datetime_format/tokenize.js';
export * from './datetime_format/print.js';
export * from './datetime_format/parse.js';
// Profiling exports - for performance analysis
export { analyzeIR } from './analyze.js';
export { compile_internal, EAST_IR_SYMBOL, EAST_SOURCE_MAP_SYMBOL, printTypeValue } from './compile.js';
export { SourceMap, with_source_map, ensure_source_map, get_current_source_map, printLocation, printLocations, type Location } from './location.js';
// The runner protocol's host side — what a runner's file wrapper reads a
// unit's files through (east-node's `exec` and `run`)
export {
    resolveUnitPaths, unitFileFormat, loadUnitProgram, loadUnitInput, openUnitInputLazy, openUnitInputs, unitInputBytes, lazyInputBytesRead,
    type UnitFileFormat, type UnitInputOptions, type UnitInputsOptions,
} from './runner_io.js';
export { mergeUnitParts, loadUnitMergeFunction, type UnitMergeFunction, type UnitMergeOptions } from './runner_merge.js';
export { patchUnitJobs, patchUnitLandings, UnitPatchConflictError, type UnitPatchJob, type UnitPatchLanding, type UnitPatchOptions } from './runner_patch.js';
// What e3 reads and writes its zips with, in every runtime: a deflated entry
// inflated by Node's zlib where there is one and east's own inflate elsewhere,
// and the CRC-32 each entry's bytes are named by, likewise
export { inflateRawSync } from './serialization/beast2/v5/frames.js';
export { crc32 } from './serialization/crc32.js';
// What a pager's cache counts a decoded segment by (v5/SPEC.md, "The pager's
// cache"), the same in every runtime: what e3's API process weighs the decoded
// segments it keeps by
export { decodedWeightFor } from './serialization/beast2/v5/weight.js';
// A segment's rows read from its bytes one at a time (v5/segment-rows.ts): what e3's API process keeps a segment as, and
// reads a search's bounds and a run's rows from
export { beast2SegmentRowsFor, type Beast2SegmentRows } from './serialization/beast2/v5/segment-rows.js';
// Which case a blob's root variant holds, its value not decoded (v5/root-case.ts): what e3 tells a record's patch that
// names its rows from one that replaces them all by, whatever either holds
export { readBeast2RootCase } from './serialization/beast2/v5/root-case.js';
// What a struct is written as in TypeScript, an object literal: a key range's bound, and e3's index readers' `on`
export { isObjectLiteral } from './expr/key_range.js';
// A jq program's nodes walked as East's checker, translator and split planner
// walk them: each node's children, with the steps that lead to them — what a
// host reads a stored program's nodes by (e3-ui-components' Studio printer,
// which binds `.now` only for a visual whose filter reads `$now`)
export { jqChildren, type JqChild } from './query/jq/spans.js';
export { isoDateTime } from './query/jq/literals.js';

/**
 * Type helper for platform function definitions.
 * Use this to properly type platform function declarations.
 *
 * @typeParam Inputs - Tuple of input parameter types
 * @typeParam Output - Return type of the platform function
 *
 * @example
 * ```ts
 * import { East, StringType, NullType } from "@elaraai/east";
 * import type { PlatformFunctionDef } from "@elaraai/east/internal";
 *
 * export const console_log: PlatformFunctionDef<[typeof StringType], typeof NullType> =
 *     East.platform("console_log", [StringType], NullType);
 * ```
 */
export type PlatformFunctionDef<Inputs extends EastType[], Output extends EastType> =
    ReturnType<typeof platform<Inputs, Output>>;
