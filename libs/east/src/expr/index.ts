/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

// Re-export all types
export * from './types.js';

// Re-export abstract base and concrete classes
import { Expr } from './expr.js';
export { Expr } from './expr.js';

export { NeverExpr } from './never.js';
export { NullExpr } from './null.js';
export { BooleanExpr } from './boolean.js';
export { IntegerExpr } from './integer.js';
export { FloatExpr } from './float.js';
export { DateTimeExpr } from './datetime.js';
export { StringExpr } from './string.js';
export { BlobExpr } from './blob.js';
export { RefExpr } from './ref.js';
export { ArrayExpr } from './array.js';
export { VectorExpr } from './vector.js';
export { MatrixExpr } from './matrix.js';
export { SetExpr } from './set.js';
export { DictExpr } from './dict.js';
export { StructExpr } from './struct.js';
export { VariantExpr } from './variant.js';
export { RecursiveExpr } from './recursive.js';
export { type CallableFunctionExpr, FunctionExpr } from './function.js';
export { type CallableAsyncFunctionExpr, AsyncFunctionExpr } from './asyncfunction.js';

// Import factory implementation
import { from, equal, notEqual, less, lessEqual, print, is, greaterEqual, greater, func, str, platform, asyncFunction, asyncPlatform, genericPlatform, asyncGenericPlatform, compile, compileAsync, equals, eq, notEquals, ne, lessThan, lt, lessThanOrEqual, lte, le, greaterThan, gt, greaterThanOrEqual, gte, ge, diff, applyPatch, composePatch, invertPatch, builtin, as, wrapRecursive, error, distance } from './block.js';
import { toSource } from '../codegen/index.js';
import { importFunction, exportFunctions, encodeFunctionManifest, decodeFunctionManifest, linkImports, platformDependencies } from '../functions.js';
import { jq } from './query.js';
import { field, fields, inCase, patchesFor, struct, withField } from './named.js';
export { type Patches } from './named.js';
export { BlockBuilder, type AsyncPlatformDefinition, type PlatformDefinition, type GenericPlatformDefinition, type AsyncGenericPlatformDefinition, type PlatformDeclaration, PLATFORM_DECLARATION, isPlatformDeclaration, equals, eq, notEquals, ne, lessThan, lt, lessThanOrEqual, lte, le, greaterThan, gt, greaterThanOrEqual, gte, ge, diff, applyPatch, composePatch, invertPatch } from './block.js';

// Import standard libraries
import IntegerLib from './libs/integer.js';
import FloatLib from './libs/float.js';
import DateTimeLib from './libs/datetime.js';
import StringLib from './libs/string.js';
import BlobLib from './libs/blob.js';
import ArrayLib from './libs/array.js';
import VectorLib from './libs/vector.js';
import MatrixLib from './libs/matrix.js';
import SetLib from './libs/set.js';
import DictLib from './libs/dict.js';

// Set up the factory in concrete classes so they can create expressions
// This allows methods like str.length() to work without passing factory manually
export type { ToExpr as ExprFactory } from './expr.js';

// /** Compile an East function to executable JavaScript.
//  *
//  * This is a convenience wrapper around `fn.toIR().compile(platform)`.
//  *
//  * @param fn - The East function to compile
//  * @param platform - Object mapping platform function names to their JavaScript implementations
//  * @returns Compiled JavaScript function that can be called with the specified input types
//  *
//  * @example
//  * ```ts
//  * const add = East.function([IntegerType, IntegerType], IntegerType, ($, a, b) => a.add(b));
//  * const compiled = East.compile(add, {});
//  * const result = compiled(5n, 3n); // 8n
//  * ```
//  */
// function compile<I extends any[], O extends any>(
//   fn: FunctionExpr<I, O>,
//   platform: Record<string, (...args: any[]) => any>
// ): any {
//   return fn.toIR().compile(platform);
// }

/**
 * Standard entry point for constructing East expressions.
 *
 * @example
 * ```ts
 * // Create expressions from values
 * East.value(3.14).add(2)
 *
 * // String interpolation
 * East.str`Hello, ${name}!`
 *
 * // Comparisons
 * East.equal(x, y)
 * East.less(x, y)
 *
 * // Create functions
 * East.function([IntegerType], IntegerType, ($, x) => $.return(x.add(1n)))
 *
 * // Standard library
 * East.Integer.printCommaSeperated(1234567890n)
 * East.Array.range(0n, 10n)
 * ```
 */
export const East = {
  // Expr factories

  /** 
   * Compiles an East function into JavaScript function. 
   * 
   * @param f the function expression to compile
   * @param platform the platform functions available during compilation
   * @returns the compiled function
   * 
   * @example
   * ```ts
   * const add = East.function(
   *  [IntegerType, IntegerType],
   *  IntegerType,
   *  ($, a, b) => $.return(a.add(b))
   * );
   * const compiledAdd = East.compile(add, []);
   * console.log(compiledAdd(2n, 3n));
   * 
   **/
  compile: compile,

  /** 
   * Compiles an asyncronous East function into an asynchronous JavaScript function. 
   * 
   * @param f the async function expression to compile
   * @param platform the platform functions available during compilation
   * @returns the compiled async function
   * 
   * @example
   * ```ts
   * const add = East.asyncFunction(
   *  [IntegerType, IntegerType],
   *  IntegerType,
   *  ($, a, b) => $.return(a.add(b))
   * );
   * const compiledAdd = East.compileAsync(add, []);
   * console.log(await compiledAdd(2n, 3n));
   * 
   **/
  compileAsync: compileAsync,

  /**
   * Creates an East expression from a JavaScript value.
   * Type is inferred from the value, or can be explicitly specified.
   *
   * @param value - The JavaScript value to convert to an East expression
   * @param type - Optional explicit type specification
   * @returns An East expression wrapping the value
   *
   * @example
   * ```ts
   * East.value(42n)                    // IntegerExpr
   * East.value(3.14)                   // FloatExpr
   * East.value("hello")                // StringExpr
   * East.value([1n, 2n, 3n])           // ArrayExpr<IntegerType>
   * East.value(new Map([[1n, "a"]]))   // DictExpr<IntegerType, StringType>
   * ```
   */
  value: from,

  /**
   * Creates a string expression with interpolation support.
   * Allows embedding East expressions inside template literals.
   *
   * @returns A StringExpr with the interpolated values
   *
   * @example
   * ```ts
   * East.str`Hello, ${name}!`
   * East.str`Total: ${count} items`
   * East.str`Result: ${x.add(y)}`
   * ```
   */
  str,

  /**
   * Creates an East function with typed inputs and output.
   * Functions can be nested, serialized to IR, and compiled to JavaScript.
   *
   * @param inputs - Array of East types for function parameters
   * @param output - East type for function return value
   * @param body - Function body using block builder and parameters
   * @returns A FunctionExpr that can be compiled or serialized
   *
   * @example
   * ```ts
   * const add = East.function(
   *   [IntegerType, IntegerType],
   *   IntegerType,
   *   ($, a, b) => $.return(a.add(b))
   * );
   *
   * const fibonacci = East.function([IntegerType], IntegerType, ($, n) => {
   *   $.if(East.lessEqual(n, 1n), $ => $.return(n));
   *   $.return(fibonacci(n.subtract(1n)).add(fibonacci(n.subtract(2n))));
   * });
   * ```
   */
  function: func,

  /**
   * Creates an async East function with typed inputs and output.
   * Functions can be nested, serialized to IR, and compiled to JavaScript.
   *
   * @param inputs - Array of East types for function parameters
   * @param output - East type for function return value
   * @param body - Function body using block builder and parameters
   * @returns An AsyncFunctionExpr that can be compiled or serialized
   *
   * @example
   * ```ts
   * // An async function that pauses the program for a given number of milliseconds
   * const sleep = East.asyncPlatform("sleep", [IntegerType], NullType);
   *
   * // Wrap it in an async East function to wait whole number of seconds
   * const sleepSeconds = East.asyncFunction(
   *   [IntegerType],
   *   NullType,
   *   ($, seconds) => $(sleep(seconds.multiply(1000n)))
   * );
   * ```
   */
  asyncFunction,

  /**
   * Defines a platform function that can be called from East code.
   * Platform functions allow East code to interact with the external environment.
   *
   * @param name - The name of the platform function
   * @param inputs - Array of East types for the function parameters
   * @param output - East type for the function return value
   * @returns A callable platform function helper
   * 
   * @see {@link asyncPlatform} for defining async platform functions.
   *
   * @example
   * ```ts
   * const log = East.platform("log", [StringType], NullType);
   * const readFile = East.platform("readFile", [StringType], StringType);
   *
   * const myFunction = East.function([StringType], NullType, ($, msg) => {
   *   $(log(East.str`Message: ${msg}`));
   *   $.return(null);
   * });
   *
   * const platform = [
   *   log.implement(console.log),
   *   readFile.implement(fs.readFileSync),
   * ];
   * ```
   */
  platform,

  /**
   * Defines an asynchronous platform function that can be called from East code.
   * Platform functions allow East code to interact with the external environment.
   * East will handle awaiting the result automatically, but the platform function can only
   * be called from async East functions.
   *
   * @param name - The name of the platform function
   * @param inputs - Array of East types for the function parameters
   * @param output - East type for the function return value
   * @returns A callable platform function helper
   * 
   * @see {@link platform} for synchronous platform functions.
   *
   * @example
   * ```ts
   * const log = East.platform("log", [StringType], NullType);
   * const readFile = East.asyncPlatform("readFile", [StringType], StringType);
   *
   * const myFunction = East.asyncFunction([StringType], NullType, ($, msg) => {
   *   $(log(East.str`Message: ${msg}`));
   *   $.return(null);
   * });
   *
   * const asyncPlatform = [
   *   log.implement(console.log),
   *   readFile.implement(fs.promises.readFile),
   * ];
   * ```
   */
  asyncPlatform,

  /**
   * Defines a generic (polymorphic) platform function with type parameters.
   * Type parameters are passed at call time and flow through to the implementation.
   *
   * @param name - The name of the platform function
   * @param typeParams - Array of type parameter names (e.g., `["T", "U"]`)
   * @param inputsFn - Callback that receives placeholder types and returns input types
   * @param outputFn - Callback that receives placeholder types and returns output type
   * @returns A callable generic platform function helper
   *
   * @see {@link platform} for non-generic platform functions.
   * @see {@link asyncGenericPlatform} for async generic platform functions.
   *
   * @example
   * ```ts
   * // Define a generic log function
   * const log = East.genericPlatform(
   *   "log",
   *   ["T"],
   *   (T) => [T],
   *   (_T) => NullType
   * );
   *
   * // Use it - type is passed first, then value
   * const myFunction = East.function([StringType], NullType, ($, s) => {
   *   $(log(StringType, s));
   * });
   *
   * // Implementation receives type params as a factory
   * const platform = [
   *   log.implement((T) => (value) => {
   *     console.log(printFor(T)(value));
   *     return null;
   *   }),
   * ];
   * ```
   */
  genericPlatform,

  /**
   * Defines an asynchronous generic (polymorphic) platform function with type parameters.
   * The async variant of `genericPlatform`.
   *
   * @param name - The name of the platform function
   * @param typeParams - Array of type parameter names (e.g., `["T", "U"]`)
   * @param inputsFn - Callback that receives placeholder types and returns input types
   * @param outputFn - Callback that receives placeholder types and returns output type
   * @returns A callable async generic platform function helper
   *
   * @see {@link genericPlatform} for sync generic platform functions.
   * @see {@link asyncPlatform} for non-generic async platform functions.
   *
   * @example
   * ```ts
   * // Define an async generic fetch function
   * const fetchAs = East.asyncGenericPlatform(
   *   "fetchAs",
   *   ["T"],
   *   (_T) => [StringType],  // URL input
   *   (T) => T               // Returns parsed value of type T
   * );
   *
   * // Implementation receives type params and returns async function
   * const platform = [
   *   fetchAs.implement((T) => async (url) => {
   *     const response = await fetch(url);
   *     return parseFor(T)(await response.text());
   *   }),
   * ];
   * ```
   */
  asyncGenericPlatform,

  /**
   * Prints an East function (or its IR) as the TypeScript module that
   * rebuilds it — the `East.function` builder surface, the type constructors
   * hoisted to constants. The python twin is `east.codegen.to_python_source`;
   * `east-node transpile` is the CLI. Rebuilding the printed module yields
   * the same IR under `east-c ir normalize`.
   *
   * @param fnOrIr - An `East.function` result, its `toIR()`, or an IR value
   * @param options - `name` (the export, default `main`) and `importFrom`
   *   (the module specifier, default `@elaraai/east`)
   * @returns The module source
   *
   * @example
   * ```ts
   * const double = East.function([IntegerType], IntegerType, ($, x) => x.multiply(2n));
   * East.toSource(double);
   * // export const main = East.function([IntegerType], IntegerType, ($, _0) => {
   * //   return _0.multiply(2n);
   * // });
   * ```
   */
  toSource,

  /**
   * Refers to a function exported by another package — authored in either
   * language — as a typed, callable function expression. Unresolved it is a
   * `Platform` node named `east.importFunction`; `East.linkImports` (which
   * `e3 export` runs on every task) embeds the exported IR after checking
   * the declared type equals the exported type exactly. Python's
   * `East.import_function`.
   *
   * @param pkg - The exporting package's name (its manifest's `package`)
   * @param name - The function's name in that package
   * @param type - The declared `FunctionType` / `AsyncFunctionType`
   * @returns A callable function expression of `type`
   *
   * @example
   * ```ts
   * const score = East.importFunction("pricing", "score", FunctionType([RowType], FloatType));
   * const total = East.function([ArrayType(RowType)], FloatType, ($, rows) => rows.map(($, r) => score(r)).sum());
   * ```
   */
  importFunction,

  /**
   * Builds a package's function manifest — each function's IR, declared
   * type and platform dependencies — for other packages (in either language)
   * to import. Functions must be closed values: no captures, no unresolved
   * imports. Python's `East.export_functions`; the CLIs are `east-node
   * export-functions` / `east-py export-functions`.
   *
   * @param pkg - The package name importers will use
   * @param version - Its version
   * @param functions - Name → `East.function` result
   * @param options - `providers`: platform name → the package implementing it
   * @returns The manifest value (`East.encodeFunctionManifest` writes it)
   *
   * @example
   * ```ts
   * const manifest = East.exportFunctions("maths", "1.0.0", { double, halve });
   * writeFileSync("maths.functions.beast2", East.encodeFunctionManifest(manifest));
   * ```
   */
  exportFunctions,

  /** Encodes a function manifest as beast2 (readable by either language). */
  encodeFunctionManifest,

  /** Decodes a function manifest written by either language. */
  decodeFunctionManifest,

  /**
   * Resolves every `East.importFunction` in a function against the given
   * manifests: exact type check, then the exported IR embedded as a
   * `Let`-bound constant. Returns the linked IR and the imports resolved
   * (with their platform dependencies, which `e3 export` validates against
   * the task's runner). Python's `East.link_imports`.
   *
   * @param fnOrIr - The importing function (or its IR)
   * @param manifests - The exporting packages' manifests
   * @returns `{ ir, imports }`
   *
   * @example
   * ```ts
   * const { ir } = East.linkImports(total, [East.decodeFunctionManifest(readFileSync("pricing.functions.beast2"))]);
   * East.compile(new EastIR(ir), [])(rows);
   * ```
   */
  linkImports,

  /**
   * The platform functions a function calls — name, signature, asyncness —
   * in first-use order. What an export manifest records per function.
   *
   * @param fnOrIr - The function (or its IR)
   * @param providers - Platform name → the package implementing it, recorded when given
   * @returns The dependencies
   */
  platformDependencies,

  /**
   * Calls an East builtin by name — the raw spelling for a builtin the
   * surface has no method for (see `RAW_ONLY`).
   *
   * @param name - The builtin's IR name
   * @param typeParameters - Its type parameters, in declaration order
   * @param args - Its arguments in IR order
   * @param outputType - The type of the result
   * @returns The builtin call expression
   *
   * @example
   * ```ts
   * East.builtin("ArraySize", [IntegerType], [xs], IntegerType)
   * ```
   */
  builtin,

  /**
   * Widens a value to a declared supertype explicitly (an `As` node) —
   * python's `East.as_`.
   *
   * @param value - The value or expression to widen
   * @param type - The wider type
   * @returns The value as an expression of `type`
   *
   * @example
   * ```ts
   * East.as(East.value(variant("circle", 2.0)), VariantType({ circle: FloatType, square: FloatType }))
   * ```
   */
  as,

  /**
   * Wraps a value of a recursive type's node type in the recursive type
   * (a `WrapRecursive` node); `.unwrap()` is its inverse.
   *
   * @param value - The value or expression of the node type
   * @param type - The recursive type
   * @returns A `RecursiveExpr` of `type`
   *
   * @example
   * ```ts
   * East.wrapRecursive(variant("nil", null), ListType)
   * ```
   */
  wrapRecursive,

  /**
   * Raises an East runtime error with the given message — the Never-typed
   * error EXPRESSION (the statement form is `$.error`).
   *
   * @param message - The error message
   * @returns A `NeverExpr`
   *
   * @example
   * ```ts
   * const checked = East.function([IntegerType], IntegerType, ($, x) =>
   *   East.less(x, 0n).ifElse(() => East.error("negative"), () => x));
   * ```
   */
  error,

  /**
   * Converts any East expression to its string representation.
   * Uses the East serialization format (not JSON).
   *
   * @param expr - The expression to convert to a string
   * @returns A StringExpr containing the string representation
   *
   * @example
   * ```ts
   * East.print(42n)                    // "42"
   * East.print(3.14)                   // "3.14"
   * East.print([1n, 2n, 3n])           // "[1, 2, 3]"
   * East.print({a: 1n, b: true})       // "(a=1, b=true)"
   * ```
   */
  print,

  /**
   * Deep equality comparison between two expressions.
   * Compares values recursively, including nested structures.
   *
   * @param a - First expression to compare
   * @param b - Second expression to compare
   * @returns BooleanExpr that is true if values are deeply equal
   *
   * @example
   * ```ts
   * East.equal(42n, 42n)                     // true
   * East.equal([1n, 2n], [1n, 2n])           // true
   * East.equal({a: 1n}, {a: 1n})             // true
   * East.equal(x, y)                         // compare two expressions
   * ```
   */
  equal,

  /**
   * Deep inequality comparison between two expressions.
   * Returns true if values are not deeply equal.
   *
   * @param a - First expression to compare
   * @param b - Second expression to compare
   * @returns BooleanExpr that is true if values are not equal
   *
   * @example
   * ```ts
   * East.notEqual(42n, 43n)                  // true
   * East.notEqual([1n, 2n], [1n, 3n])        // true
   * ```
   */
  notEqual,

  /**
   * Less-than comparison using East's total ordering.
   * All East types have a defined total ordering, even complex structures.
   *
   * @param a - First expression to compare
   * @param b - Second expression to compare
   * @returns BooleanExpr that is true if a < b
   *
   * @example
   * ```ts
   * East.less(1n, 2n)                        // true
   * East.less(3.14, 2.0)                     // false
   * East.less("apple", "banana")             // true
   * ```
   */
  less,

  /**
   * Less-than-or-equal comparison using East's total ordering.
   *
   * @param a - First expression to compare
   * @param b - Second expression to compare
   * @returns BooleanExpr that is true if a <= b
   *
   * @example
   * ```ts
   * East.lessEqual(1n, 1n)                   // true
   * East.lessEqual(2n, 1n)                   // false
   * ```
   */
  lessEqual,

  /**
   * Greater-than comparison using East's total ordering.
   *
   * @param a - First expression to compare
   * @param b - Second expression to compare
   * @returns BooleanExpr that is true if a > b
   *
   * @example
   * ```ts
   * East.greater(2n, 1n)                     // true
   * East.greater("banana", "apple")          // true
   * ```
   */
  greater,

  /**
   * Greater-than-or-equal comparison using East's total ordering.
   *
   * @param a - First expression to compare
   * @param b - Second expression to compare
   * @returns BooleanExpr that is true if a >= b
   *
   * @example
   * ```ts
   * East.greaterEqual(2n, 2n)                // true
   * East.greaterEqual(1n, 2n)                // false
   * ```
   */
  greaterEqual,

  // ============================================================================
  // Comparison function aliases
  // ============================================================================

  /** Alias for {@link equal} */
  equals,
  /** Alias for {@link equal} */
  eq,

  /** Alias for {@link notEqual} */
  notEquals,
  /** Alias for {@link notEqual} */
  ne,

  /** Alias for {@link less} */
  lessThan,
  /** Alias for {@link less} */
  lt,

  /** Alias for {@link lessEqual} */
  lessThanOrEqual,
  /** Alias for {@link lessEqual} */
  lte,
  /** Alias for {@link lessEqual} */
  le,

  /** Alias for {@link greater} */
  greaterThan,
  /** Alias for {@link greater} */
  gt,

  /** Alias for {@link greaterEqual} */
  greaterThanOrEqual,
  /** Alias for {@link greaterEqual} */
  gte,
  /** Alias for {@link greaterEqual} */
  ge,

  /**
   * Reference equality comparison for mutable types (Array, Set, Dict).
   * Checks if two expressions reference the same object in memory.
   *
   * @param a - First expression to compare
   * @param b - Second expression to compare
   * @returns BooleanExpr that is true if they reference the same object
   *
   * @example
   * ```ts
   * const arr = $.let(East.value([1n, 2n]));
   * East.is(arr, arr)                        // true (same reference)
   * East.is([1n, 2n], [1n, 2n])              // false (different objects)
   * ```
   */
  is,

  /**
   * How far apart two values of one type are, as a float that is never
   * negative and never NaN, the same on every runtime. Two values
   * {@link East.equal} finds equal are at 0, and the distance from `a` to `b`
   * is the one from `b` to `a`. Python's `East.distance`; `distanceFor` is the
   * same function over decoded values, and says what each type comes to.
   *
   * @param a - The first value
   * @param b - The second, a value or expression of the first's type
   * @param measure - A `DistanceMeasureType`: `normalized` (from 0 to 1, so
   *   `1 - distance` is a similarity) when not given, `max` (the largest
   *   difference of any one part, for a comparison to a tolerance), `l1` or `l2`
   * @returns The distance, as a Float expression
   *
   * @example
   * ```ts
   * const Order = StructType({ sku: StringType, quantity: IntegerType, price: FloatType });
   * const similarity = East.function([Order, Order], FloatType, ($, a, b) =>
   *   East.value(1.0).subtract(East.distance(a, b)));
   * const sameWithin = East.function([Order, Order], BooleanType, ($, a, b) =>
   *   East.lessEqual(East.distance(a, b, variant("max", null)), 1e-9));
   * const compiled = East.compile(similarity, []);
   * compiled({ sku: "A-1", quantity: 2n, price: 9.5 }, { sku: "A-1", quantity: 3n, price: 9.5 });  // 0.9444…
   * ```
   */
  distance,

  // ============================================================================
  // Patch Operations
  // ============================================================================

  /**
   * Compute the difference between two values of the same type.
   * Returns a patch that, when applied to `before`, produces `after`.
   *
   * @param before - The original value
   * @param after - The modified value
   * @returns A patch describing the changes
   *
   * @example
   * ```ts
   * const before = East.value([1n, 2n, 3n]);
   * const after = East.value([1n, 4n, 3n]);
   * const patch = East.diff(before, after);
   * ```
   */
  diff,

  /**
   * Apply a patch to a value, producing the modified value.
   *
   * @param value - The value to patch
   * @param patch - The patch to apply
   * @returns The patched value
   * @throws East runtime error if the patch conflicts with the value
   *
   * @example
   * ```ts
   * const result = East.applyPatch(original, patch);
   * ```
   */
  applyPatch,

  /**
   * Compose two patches into a single patch.
   * The result is a patch that has the same effect as applying `first` then `second`.
   *
   * @param first - The first patch to apply
   * @param second - The second patch to apply
   * @param type - The East type of the values being patched
   * @returns A composed patch
   * @throws East runtime error if the patches are incompatible
   *
   * @example
   * ```ts
   * const composed = East.composePatch(patch1, patch2, ArrayType(IntegerType));
   * ```
   */
  composePatch,

  /**
   * Invert a patch, producing a patch that undoes the original.
   * Applying the inverted patch to the "after" value produces the "before" value.
   *
   * @param patch - The patch to invert
   * @param type - The East type of the values being patched
   * @returns An inverted patch
   *
   * @example
   * ```ts
   * const inverted = East.invertPatch(patch, ArrayType(IntegerType));
   * const original = East.applyPatch(modified, inverted);
   * ```
   */
  invertPatch,

  // ============================================================================
  // Names and types held as values
  // ============================================================================

  /**
   * Reads a struct's field by a name held as a value — what `value.name`
   * reads where the name is written — for code building East programs over
   * types it is handed. A recursive value is read through to its node.
   *
   * @param value - A struct, or a recursive value whose node is one
   * @param name - The field
   * @param type - The field's type, where the caller holds it: checked, and the expression typed by it
   * @returns The field's expression
   * @throws {Error} When the value is not a struct, has no field of the name, or the field is not of the type given —
   *   as the program is built
   *
   * @example
   * ```ts
   * const Row = StructType({ name: StringType, site: StringType });
   * const readOf = (name: string) => East.function([Row], StringType, ($, row) => East.field(row, name, StringType));
   * const compiled = East.compile(readOf("site"), []);
   * compiled({ name: "Press 1", site: "North" });  // "North"
   * ```
   */
  field,

  /**
   * A struct's fields by names held as values: each field's expression, in
   * the order given, or in the struct's own — to spread into a call, or into
   * {@link East.struct}. The value is read once a field: give a variable.
   *
   * @param value - A struct, or a recursive value whose node is one
   * @param names - The fields, in the order wanted; every field, in the struct's order, where none are given
   * @returns The fields' expressions
   * @throws {Error} When the value is not a struct, or has no field of a name given — as the program is built
   *
   * @example
   * ```ts
   * const Row = StructType({ name: StringType, site: StringType, status: StringType });
   * const Place = StructType({ site: StringType, name: StringType });
   * const placeOf = East.function([Row], Place, ($, row) => East.struct(Place, East.fields(row, ["site", "name"])));
   * const compiled = East.compile(placeOf, []);
   * compiled({ name: "Press 1", site: "North", status: "up" });  // { site: "North", name: "Press 1" }
   * ```
   */
  fields,

  /**
   * Builds a struct of a type held as a value from its fields, by name or in
   * the type's order — what a struct literal builds where its names are
   * written. A recursive type's node is built, and wrapped in it.
   *
   * @param type - A struct type, or a recursive type whose node is one
   * @param values - Each field's value or expression: by name, every field once; or in the type's order, one a field
   * @returns The struct's expression
   * @throws {Error} When the type is not a struct, a name is not one of its fields, a field has no value, or a value
   *   is not of its field's type — as the program is built
   *
   * @example
   * ```ts
   * const Pair = StructType({ low: IntegerType, high: IntegerType });
   * const ordered = East.function([IntegerType, IntegerType], Pair, ($, a, b) =>
   *   East.struct(Pair, [East.min(a, b), East.max(a, b)]));
   * const compiled = East.compile(ordered, []);
   * compiled(7n, 3n);  // { low: 3n, high: 7n }
   * ```
   */
  struct,

  /**
   * A struct with one field replaced, by a name held as a value: the same
   * type, every other field as it is. A recursive value's node is rebuilt,
   * and wrapped again. The value is read once a field: give a variable.
   *
   * @param value - A struct, or a recursive value whose node is one
   * @param name - The field replaced
   * @param replacement - Its new value or expression
   * @returns The struct with the field replaced
   * @throws {Error} When the value is not a struct, has no field of the name, or the replacement is not of its type —
   *   as the program is built
   *
   * @example
   * ```ts
   * const Row = StructType({ name: StringType, status: StringType });
   * const stopped = East.function([Row], Row, ($, row) => East.withField(row, "status", "down"));
   * const compiled = East.compile(stopped, []);
   * compiled({ name: "Press 1", status: "up" });  // { name: "Press 1", status: "down" }
   * ```
   */
  withField,

  /**
   * A variant of a type held as a value, holding a value in a case by a name
   * held as a value — what `variant(name, value)` builds where the case is
   * written. A recursive type's node is built, and wrapped in it.
   *
   * @param type - A variant type, or a recursive type whose node is one
   * @param name - The case
   * @param value - Its value or expression
   * @returns The variant's expression
   * @throws {Error} When the type is not a variant, has no case of the name, or the value is not of the case's type —
   *   as the program is built
   *
   * @example
   * ```ts
   * const Reading = VariantType({ load: FloatType, output: FloatType });
   * const readingOf = (place: string) => East.function([FloatType], Reading, ($, x) => East.inCase(Reading, place, x));
   * const compiled = East.compile(readingOf("output"), []);
   * compiled(0.82);  // variant("output", 0.82)
   * ```
   */
  inCase,

  /**
   * The patch functions of a type held as a value: diff, apply, compose and
   * invert, each an East function of the type, bound and called as any other
   * — what {@link East.diff}, {@link East.applyPatch},
   * {@link East.composePatch} and {@link East.invertPatch} build where the
   * type is written.
   *
   * @param type - The type patched
   * @returns Its patch type, and its patch functions
   *
   * @example
   * ```ts
   * const Row = StructType({ name: StringType, status: StringType });
   * const { diff, apply } = East.patchesFor(Row);
   * const roundTrip = East.function([Row, Row], Row, ($, before, after) => {
   *   const diffFn = $.const(diff);
   *   const applyFn = $.const(apply);
   *   return applyFn(before, diffFn(before, after));
   * });
   * const compiled = East.compile(roundTrip, []);
   * compiled({ name: "Press 1", status: "up" }, { name: "Press 1", status: "down" });  // { name: "Press 1", status: "down" }
   * ```
   */
  patchesFor,

  // ============================================================================
  // Queries
  // ============================================================================

  /**
   * A jq query over East values, as East code: parsed, checked against the
   * inputs' types and translated to ordinary East IR when the program is
   * built (`devdocs/QUERY.md` §15).
   *
   * @param input - an expression, or an object of named expressions the query
   *   reads as an e3 root
   * @param program - the jq text
   * @param resultType - the query's result type (its outputs' type for one
   *   output, an `Option` of it for at most one, an `Array` of it for any
   *   number), which the query must check to exactly
   * @returns the query's result, an expression of `resultType`: typed by it,
   *   so its methods chain
   * @throws {QueryError} When the query does not check, or does not check to
   *   `resultType`.
   * @throws East runtime error if the query raises one as it runs.
   *
   * @example
   * ```ts
   * const Order = StructType({ id: IntegerType, total: FloatType });
   * const bigOrders = East.function([ArrayType(Order)], ArrayType(IntegerType), ($, orders) =>
   *   East.jq(orders, "[.[] | select(.total > 1000) | .id]", ArrayType(IntegerType)));
   * const compiled = East.compile(bigOrders, []);
   * compiled([{ id: 1n, total: 250.0 }, { id: 2n, total: 1200.0 }]);  // [2n]
   * ```
   */
  jq,

  // Root stdlib

  /**
   * Returns the minimum of two values using East's total ordering.
   *
   * @param a - First value
   * @param b - Second value
   * @returns The smaller of the two values
   *
   * @example
   * ```ts
   * East.min(5n, 3n)                         // 3n
   * East.min(3.14, 2.71)                     // 2.71
   * ```
   */
  min: Expr.min,

  /**
   * Returns the maximum of two values using East's total ordering.
   *
   * @param a - First value
   * @param b - Second value
   * @returns The larger of the two values
   *
   * @example
   * ```ts
   * East.max(5n, 3n)                         // 5n
   * East.max(3.14, 2.71)                     // 3.14
   * ```
   */
  max: Expr.max,

  /**
   * Clamps a value between minimum and maximum bounds.
   *
   * @param value - The value to clamp
   * @param min - The minimum bound
   * @param max - The maximum bound
   * @returns The clamped value
   *
   * @example
   * ```ts
   * East.clamp(5n, 0n, 10n)                  // 5n
   * East.clamp(-5n, 0n, 10n)                 // 0n
   * East.clamp(15n, 0n, 10n)                 // 10n
   * ```
   */
  clamp: Expr.clamp,

  // Type stdlibs

  /**
   * Standard library functions for Integer operations.
   * Provides formatting, rounding, and utility functions for integers.
   *
   * @example
   * ```ts
   * East.Integer.printCommaSeperated(1234567n)   // "1,234,567"
   * East.Integer.printCompact(1500000n)          // "1.5M"
   * East.Integer.printOrdinal(42n)               // "42nd"
   * East.Integer.roundNearest(47n, 10n)          // 50n
   * ```
   */
  Integer: IntegerLib,

  /**
   * Standard library functions for Float operations.
   * Provides rounding, formatting, and comparison functions for floating-point numbers.
   *
   * @example
   * ```ts
   * East.Float.roundToDecimals(3.14159, 2n)      // 3.14
   * East.Float.printCurrency(1234.56)            // "$1234.56"
   * East.Float.printPercentage(0.452, 1n)        // "45.2%"
   * East.Float.approxEqual(0.1, 0.10001, 0.001)  // true
   * ```
   */
  Float: FloatLib,

  /**
   * Standard library functions for DateTime operations.
   * Provides construction, parsing, and rounding functions for date/time values.
   *
   * @example
   * ```ts
   * East.DateTime.fromEpochMilliseconds(1640000000000n)
   * East.DateTime.fromComponents(2025n, 1n, 15n, 10n, 30n)
   * East.DateTime.roundDownDay(date, 1n)
   * East.DateTime.parseFormatted("%Y-%m-%d", "2025-01-15")
   * ```
   */
  DateTime: DateTimeLib,

  /**
   * Standard library functions for String operations.
   * Provides error formatting utilities.
   *
   * @example
   * ```ts
   * East.String.printError(errorMsg, stackTrace)
   * ```
   */
  String: StringLib,

  /**
   * Standard library functions for Blob operations.
   * Provides binary encoding utilities.
   *
   * @example
   * ```ts
   * East.Blob.encodeBeast(myValue, 'v2')         // Encode to BEAST format
   * ```
   */
  Blob: BlobLib,

  /**
   * Standard library functions for Array operations.
   * Provides generation utilities for creating arrays.
   *
   * @example
   * ```ts
   * East.Array.range(0n, 10n, 2n)                // [0n, 2n, 4n, 6n, 8n]
   * East.Array.linspace(0.0, 1.0, 11n)           // [0.0, 0.1, ..., 1.0]
   * East.Array.generate(5n, IntegerType, ($, i) => i.multiply(i))
   * ```
   */
  Array: ArrayLib,

  /**
   * Standard library functions for Vector operations.
   * Provides creation utilities for creating vectors.
   */
  Vector: VectorLib,

  /**
   * Standard library functions for Matrix operations.
   * Provides creation utilities for creating matrices.
   */
  Matrix: MatrixLib,

  /**
   * Standard library functions for Set operations.
   * Provides generation utilities for creating sets.
   *
   * @example
   * ```ts
   * East.Set.generate(5n, IntegerType, ($, i) => i.multiply(2n))
   * ```
   */
  Set: SetLib,

  /**
   * Standard library functions for Dict operations.
   * Provides generation utilities for creating dictionaries.
   *
   * @example
   * ```ts
   * East.Dict.generate(
   *   5n,
   *   IntegerType,
   *   IntegerType,
   *   ($, i) => i,
   *   ($, i) => i.multiply(10n)
   * )
   * ```
   */
  Dict: DictLib,
};
