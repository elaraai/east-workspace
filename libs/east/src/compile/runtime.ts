/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import type { BuiltinName } from "../builtins.js";
import { variant } from "../containers/variant.js";
import { EastError, InternalError, LazyReadError } from "../error.js";
import type { Location, SourceMap } from "../location.js";
import type { PlatformFunction } from "../platform.js";
import { printFor } from "../serialization/east.js";
import { type EastTypeValue, EastTypeValueType } from "../type_of_type.js";

/* The pieces every compiled closure and builtin shares: the context values
 * variables live in, the iteration locks, and the call into a compiled East
 * function a builtin makes. Control flow is compiled as values (`flow.ts`). */

export const printTypeValue = printFor(EastTypeValueType) as (type: EastTypeValue) => string;

// The symbols a compiled function value carries live in their own module, so
// the comparators that read function values need not import the compiler.
export { EAST_IR_SYMBOL, EAST_CAPTURES_SYMBOL, EAST_SOURCE_MAP_SYMBOL } from "../function_symbols.js";

// =============================================================================
// Context Value Types - for variables in execution context
// =============================================================================

/**
 * Context values are stored as variants to distinguish variables that keep their value from those that can change.
 * - variant("value", x): a variable that keeps its value
 * - variant("boxed", x): a variable that can change: every function that captures it holds this one box, and
 *   sees each assignment. Whether its IR marks it as `captured` is not read: the builders do not agree on the
 *   mark (#2177).
 */
export type ContextValue<T = unknown> =
  | variant<"value", T>
  | variant<"boxed", T>;

/** Runtime context mapping variable names to their wrapped values */
export type RuntimeContext = Record<string, ContextValue>;

/** Get a context value, throwing InternalError if missing */
export function getContextValue(ctx: RuntimeContext, name: string): ContextValue {
  const value = ctx[name];
  if (value === undefined) {
    throw new InternalError(`Variable '${name}' not found in runtime context`);
  }
  return value;
}

/** Assigns a variable: every assignment of a program goes through here. It is changed in the box that holds it,
 *  which each function that captured it reads too; a frozen decode froze the boxes of the functions it read. */
export function assignVariable(ctx: RuntimeContext, name: string, value: unknown, loc_id: bigint, source_map: SourceMap | null): void {
  const box = getContextValue(ctx, name);
  if (Object.isFrozen(box)) throw new EastError(FROZEN_FUNCTION_MESSAGE, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
  box.value = value;
}

// =============================================================================

/** @internal The frozen-mutation error message — identical across the TS, C
 * and Python runtimes (compliance-tested), so a body that mutates a frozen
 * task input fails the same way everywhere. */
export const FROZEN_MESSAGE = "cannot mutate a frozen value (task inputs are immutable) — copy first";

/** @internal The error of an assignment to a variable that a frozen function
 * captured — identical across the runtimes, as {@link FROZEN_MESSAGE} is. */
export const FROZEN_FUNCTION_MESSAGE = "cannot assign a variable that a frozen function captured (task inputs are immutable)";

/** @internal The error an East call nested too deeply raises — identical
 * across the TS, C and Python runtimes (compliance-tested), so runaway
 * recursion is one catchable East error everywhere rather than a crash. */
export const CALL_DEPTH_MESSAGE = "call stack exhausted: East calls nested too deeply";

/** @internal The error to throw for `e` at an East call site: JavaScript's
 * stack overflow becomes the East error {@link CALL_DEPTH_MESSAGE} at this
 * call's location, which a program can catch; anything else is thrown as it
 * is. Converting where the overflow is caught may itself overflow — the new
 * `RangeError` then reaches the next call site out, which tries again with
 * more stack. So the conversion runs nothing that fails otherwise there: the
 * message is searched as a string, never by a regular expression, which V8
 * compiles the first time it runs and which, compiled with no stack left,
 * throws a `SyntaxError` no call site converts. */
export function callDepthErrorAt(e: unknown, loc_id: bigint, source_map: SourceMap | null): unknown {
  return e instanceof RangeError && e.message.toLowerCase().includes("call stack")
    ? new EastError(CALL_DEPTH_MESSAGE, { location: (source_map?.resolve(loc_id) ?? []) as Location[] })
    : e;
}

/** @internal The platform of a decode given none, and so of the functions it
 * reads: one list, so that the compiler can tell such a function, and such
 * decodes share their compiled bodies. */
export const NO_PLATFORM = Object.freeze([]) as unknown as PlatformFunction[];

/** @internal What a call of the platform function `name` raises where
 * `platformDef` has none of that name. The words for a function that was read
 * ({@link NO_PLATFORM}) are identical across the TS, C and Python runtimes
 * (compliance-tested). */
export function missingPlatformMessage(name: string, platformDef: PlatformFunction[]): string {
  const missing = `Platform function '${name}' is not available`;
  return platformDef === NO_PLATFORM ? `${missing}: this function was read from stored data, and can only calculate` : missing;
}

/** @internal Track iteration locks to prevent concurrent modification */
export const iterationLocks = new WeakMap<any, number>();

/** @internal Lock a collection for iteration (prevents size/keyset modifications) */
export const lockForIteration = (obj: any) => {
  iterationLocks.set(obj, (iterationLocks.get(obj) || 0) + 1);
};

/** @internal Unlock a collection after iteration */
export const unlockForIteration = (obj: any) => {
  const count = iterationLocks.get(obj) || 0;
  if (count > 1) {
    iterationLocks.set(obj, count - 1);
  } else {
    iterationLocks.delete(obj);
  }
};

/** Used to call a compiled function with the given arguments within builtin functions: the function gives
 *  its value, and a call nested too deeply is an East error at the builtin's location. */
export function call_function(loc_id: bigint, source_map: SourceMap | null, compiled_f: (...args: any[]) => any, ...args: any[]): any {
  try {
    return compiled_f(...args);
  } catch (e: unknown) {
    throw callDepthErrorAt(e, loc_id, source_map);
  }
}

/** @internal Puts the entries of `from` into `into`, as a union and each `flattenToDict` do: where both have a key,
 *  `onConflict` gives its value. It may not add to `from` or take from it while it is walked through. */
export function mergeEntries(loc_id: bigint, source_map: SourceMap | null, into: Map<unknown, unknown>, from: ReadonlyMap<unknown, unknown>, onConflict: (existing: unknown, value: unknown, key: unknown) => unknown): void {
  lockForIteration(from);
  try {
    for (const [key, value] of from) {
      const existing = into.get(key);
      into.set(key, existing === undefined ? value : call_function(loc_id, source_map, onConflict, existing, value, key));
    }
  } finally {
    unlockForIteration(from);
  }
}

/** @internal The error a node that reads collections throws for `e`: a read a
 * lazy input served that failed becomes an East error at this node's
 * location, where east-c raises it, so a program can catch it; anything else
 * is thrown as it is. */
export function lazyReadErrorAt(e: unknown, loc_id: bigint, source_map: SourceMap | null): unknown {
  return e instanceof LazyReadError
    ? new EastError(e.message, { location: (source_map?.resolve(loc_id) ?? []) as Location[], cause: e })
    : e;
}

/** Builds a builtin's implementation from its node: its location and source map, for
 *  its errors, the platform, and its type parameters. */
export type BuiltinEvaluator = (loc_id: bigint, source_map: SourceMap | null, platformDef: PlatformFunction[], ...arg_types: any[]) => (...args: any[]) => any;

/** A domain's builtins, keyed by name. */
export type BuiltinEvaluators = Partial<Record<BuiltinName, BuiltinEvaluator>>;
