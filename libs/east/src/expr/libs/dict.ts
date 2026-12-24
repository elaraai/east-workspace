/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { DictType, IntegerType, NullType, type EastType, FunctionType, printType } from "../../types.js";
import { isBeast2LazySafe } from "../../serialization/beast2/v5/lazy.js";
import { AstSymbol, Expr } from "../expr.js";
import type { SubtypeExprOrValue, ExprType } from "../types.js";

/** What a key given twice comes to: the function given for it, or an error naming the key. */
function conflictExpr<K extends EastType, V extends EastType>(keyType: K, valueType: V, onConflict: SubtypeExprOrValue<FunctionType<[NoInfer<V>, NoInfer<V>, NoInfer<K>], NoInfer<V>>> | undefined): Expr {
  if (onConflict) return Expr.from(onConflict, FunctionType([valueType, valueType, keyType], valueType));
  return Expr.function([valueType, valueType, keyType], valueType as any, ($, _v1, _v2, key) => $.error(Expr.str`Duplicate key ${key} in dict`));
}

/** Standard library functions for dictionaries */
export default {
  /**
   * Generates a dictionary of a given size programmatically with functions from index to key and value.
   *
   * @typeParam K - The type of the dictionary keys
   * @typeParam V - The type of the dictionary values
   * @param size - The number of entries to generate
   * @param keyType - The East type of the dictionary keys
   * @param valueType - The East type of the dictionary values
   * @param keyFn - A function that takes an index and returns the key at that index
   * @param valueFn - A function that takes an index and returns the value at that index
   * @param onConflict - Optional function `(oldValue, newValue, key) => resolvedValue` to handle duplicate keys
   * @returns A dictionary expression containing the programmatically generated entries
   *
   * @throws East runtime error if duplicate keys are produced and no onConflict is provided
   *
   * @remarks
   * If the generator produces duplicate keys, an error will be thrown by default.
   * To handle duplicates, provide an `onConflict` function that receives the old value,
   * new value, and the conflicting key, and returns the value to use.
   *
   * @example
   * ```ts
   * // Generate dict with string keys and integer values
   * const makeDict = East.function([], DictType(StringType, IntegerType), ($) => {
   *   $.return(East.Dict.generate(
   *     3n,
   *     StringType,
   *     IntegerType,
   *     ($, i) => Expr.str`key${i}`,
   *     ($, i) => i.multiply(10n)
   *   ));
   * });
   * const compiled = East.compile(makeDict, []);
   * compiled();  // { "key0": 0n, "key1": 10n, "key2": 20n }
   * ```
   *
   * @example
   * ```ts
   * // Generate dict with conflict resolution (keep larger value)
   * const makeDictConflict = East.function([], DictType(IntegerType, IntegerType), ($) => {
   *   $.return(East.Dict.generate(
   *     5n,
   *     IntegerType,
   *     IntegerType,
   *     ($, i) => i.remainder(3n),  // Creates duplicates: 0,1,2,0,1
   *     ($, i) => i,
   *     ($, oldVal, newVal, key) => oldVal.greaterThan(newVal).ifElse(() => oldVal, () => newVal)
   *   ));
   * });
   * const compiled = East.compile(makeDictConflict, []);
   * compiled();  // { 0n: 3n, 1n: 4n, 2n: 2n }
   * ```
   */
  generate<K extends EastType, V extends EastType>(size: Expr<IntegerType> | bigint, keyType: K, valueType: V, keyFn: SubtypeExprOrValue<FunctionType<[IntegerType], NoInfer<K>>>, valueFn: SubtypeExprOrValue<FunctionType<[IntegerType], NoInfer<V>>>, onConflict?: SubtypeExprOrValue<FunctionType<[NoInfer<V>, NoInfer<V>, NoInfer<K>], NoInfer<V>>>): ExprType<DictType<K, V>> {
    const length_expr = Expr.from(size, IntegerType);
    const key_expr = Expr.from(keyFn, FunctionType([IntegerType], keyType));
    const value_expr = Expr.from(valueFn, FunctionType([IntegerType], valueType));
    const on_conflict_expr = conflictExpr(keyType, valueType, onConflict);

    return Expr.fromAst({
      ast_type: "Builtin",
      type: DictType(keyType, valueType),
      builtin: "DictGenerate",
      type_parameters: [keyType, valueType],
      arguments: [length_expr[AstSymbol], key_expr[AstSymbol], value_expr[AstSymbol], on_conflict_expr[AstSymbol]],
      loc_id: length_expr[AstSymbol].loc_id,
    });
  },

  /**
   * Makes a dictionary of the entries a function emits, in any order and however many there are.
   *
   * @typeParam K - The type of the dictionary keys
   * @typeParam V - The type of the dictionary values
   * @param keyType - The East type of the dictionary keys
   * @param valueType - The East type of the dictionary values, which hold no function and no Ref
   * @param body - A function `(emit) => …` that calls `emit(key, value)` once for each entry
   * @param onConflict - Optional function `(oldValue, newValue, key) => resolvedValue` to handle a key emitted more than once
   * @returns A dictionary expression holding the entries
   *
   * @throws {TypeError} When the values of `valueType` hold a function or a Ref
   * @throws East runtime error if a key is emitted more than once and no onConflict is provided
   *
   * @remarks
   * Use it for a dictionary that may be larger than memory. On east-c the entries are held encoded, and once they come to
   * 131,072, or to 64 MiB, they are sorted and written to disk, so what is held does not grow with what is emitted; the
   * dictionary is then read from there a part at a time. {@link generate} and `insert` hold every entry.
   *
   * The dictionary cannot be changed, as a task's input cannot: `copy()` it first. An entry is taken as it is when it is
   * emitted, so a change made to a value after is not seen.
   *
   * `onConflict` folds a key's values in the order they were emitted, but in groups, so it must be associative:
   * `f(f(a, b), c)` is `f(a, f(b, c))`. An emit that fails fails the dictionary, though the body catches its error.
   *
   * @example
   * ```ts
   * // How many orders each customer has
   * const perCustomer = East.function([ArrayType(StringType)], DictType(StringType, IntegerType), ($, customers) => {
   *   $.return(East.Dict.collect(StringType, IntegerType, ($, emit) => {
   *     $.for(customers, ($, customer) => {
   *       $(emit(customer, 1n));
   *     });
   *   }, ($, held, more) => held.add(more)));
   * });
   * const compiled = East.compile(perCustomer, []);
   * compiled(["b", "a", "b"]);  // { "a": 1n, "b": 2n }
   * ```
   */
  collect<K extends EastType, V extends EastType>(keyType: K, valueType: V, body: SubtypeExprOrValue<FunctionType<[FunctionType<[NoInfer<K>, NoInfer<V>], NullType>], NullType>>, onConflict?: SubtypeExprOrValue<FunctionType<[NoInfer<V>, NoInfer<V>, NoInfer<K>], NoInfer<V>>>): ExprType<DictType<K, V>> {
    const type = DictType(keyType, valueType);
    if (!isBeast2LazySafe(type, { frozen: true })) {
      throw new TypeError(`East.Dict.collect holds its entries encoded, so their values hold no function and no Ref: got ${printType(valueType)}`);
    }
    const body_expr = Expr.from(body, FunctionType([FunctionType([keyType, valueType], NullType)], NullType));
    const on_conflict_expr = conflictExpr(keyType, valueType, onConflict);

    return Expr.fromAst({
      ast_type: "Builtin",
      type,
      builtin: "DictCollect",
      type_parameters: [keyType, valueType],
      arguments: [body_expr[AstSymbol], on_conflict_expr[AstSymbol]],
      loc_id: body_expr[AstSymbol].loc_id,
    });
  },
}
