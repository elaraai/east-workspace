/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The East programs a record's declarations generate.
 *
 * An author declares what an index keys on, how a mutation writes and how a
 * migration changes a row; what actually runs is a program built from those
 * declarations — an ordinary East function assembled at export time from the
 * author's own expressions, as a stream task's output kind builds its merge
 * function. It is linked and encoded like any other body, runs on the runner
 * the author chose, and is what keeps e3 out of the business of evaluating
 * user East: the engine runs a program and applies what it emits.
 *
 * Each program is assembled from typed East functions, each built from the
 * declaration's types: the record's key and row, an index's key and
 * projection, a mutation's arguments. Where a declaration chooses — a
 * mutation's form, whether its record has indexes, which kind each index is —
 * the choice is made as the program is built, never inside it. The author's
 * functions are bound as function values and CALLED, never spliced: a spliced
 * expression tree would be re-evaluated per reference and could capture the
 * wrong bindings.
 *
 * A program that needs what an author's body writes in key order has a function
 * run before it ({@link GeneratedProgram}, #2100): the body's, which emits each
 * write as the body makes it. The runner puts the writes in order, and the
 * program goes over them. So a write of any number of rows holds one of them.
 *
 * @packageDocumentation
 */

import {
  ArrayType, BooleanType, DictType, East, FunctionType, IntegerType, NullType, OptionType, PatchType, RefType, SetType, StringType, StructType,
  VariantType, compareFor, none, printType, ref, some, variant,
  type BlockBuilder, type EastIR, type EastType, type Expr, type FunctionExpr, type Patches,
} from '@elaraai/east';
import {
  DELTA_CONFLICT, DELTA_EXTERNAL, RecordSummaryOpType, RecordSummaryTotalsType, editTypeOf, indexCollectionType, mutationDeltaType, patchOpsType,
  type DeltaTarget,
} from '@elaraai/e3-types';
import { functionAt, sameEastType, signatureOf, type IndexFunction } from './record-guards.js';
import { argumentsType, callWithArguments, programOverArguments, programOverWrites } from './record-arguments.js';
import { emptiedRow } from './record-index.js';
import { NestedPatchedType, NestedTouchedType } from './record-nested-programs.js';
import type { RowType } from './record-keys.js';
import { patchTypeOf, structPatchOf } from './record-patches.js';
import { sourceLoadEmitType } from './record-composite.js';
import type { IRBundle, MigrationDef, MutationDef, RecordDef, RecordIndexDef, RecordSourceLoadDef } from './types.js';
import { lazyBuilds, withoutLocation } from './lazy-build.js';

const compareString = compareFor(StringType);

/** A function a unit runs before a program, which emits entries of a Dict in any order: what an export writes as one of `BeforeType`'s. */
export interface GeneratedBefore {
  /** `(…inputs, emit) → Null`; one that is not the first is given what the one before it emitted, ahead of the inputs. */
  readonly program: IRBundle;
  /** `(K, V, V) → V`, which makes one of two values it emitted under one key, the earlier first. With none, a key it emits again is refused. */
  readonly merge?: IRBundle;
}

/** What a declaration generates: a program, and the functions a unit runs before it, in order. */
export interface GeneratedProgram {
  /** `(…inputs, emit) → Null`; where functions run before it, `(emitted, …inputs, emit) → Null`, over the Dict the last of them emitted. */
  readonly program: IRBundle;
  /** None for most. */
  readonly before: readonly GeneratedBefore[];
}

/**
 * Builds a program's IR with no source location captured.
 *
 * @remarks
 * A program is built as its package exports, so a location captured then
 * would name the code that called `e3.export`, and two exports of one
 * declaration would give two programs (#1284). e3 keeps a program, and every
 * object that names it, by its hash, so its bytes are the declaration's
 * alone. The author's functions it calls keep the locations they were built
 * with.
 *
 * @param build - Builds the program
 * @returns The program's IR bundle
 */
function locationFree<I extends EastType[], O extends EastType>(build: () => FunctionExpr<I, O>): EastIR<I, O> {
  return withoutLocation(() => build().toIR());
}

/**
 * The entry key an index collection sorts under: `{ik, k}`.
 *
 * @remarks
 * `ik` first, so every entry with one index key is a contiguous run — ordered
 * by primary key inside it — and a range of index keys is one contiguous run
 * too. Struct keys compare field by field in declaration order, which is what
 * makes that true rather than merely intended.
 *
 * @param keyType - the record's primary key type
 * @param indexKeyType - the index key
 * @returns the entry key type
 */
export function indexEntryKeyType(keyType: EastType, indexKeyType: EastType): StructType<{ ik: EastType; k: EastType }> {
  return StructType({ ik: indexKeyType, k: keyType });
}

/** A Dict record's key and row types; any other record is refused, naming `what` reads it. */
function dictEntry(recordType: EastType, what: string): { keyType: EastType; valueType: EastType } {
  if (recordType.type !== 'Dict') throw new Error(`${what} reads a Dict record, not ${printType(recordType)}`);
  return { keyType: recordType.key, valueType: recordType.value };
}

/**
 * Whether an index sums its rows' totals under each key, as a summary index
 * does (#1039): a summary's, or a nested series index's span (#1438). Its
 * entry stands for every row of its key, so its `k` is Null, and a write adds
 * to its totals rather than patching them.
 *
 * @param index - The index
 * @returns Whether it is summed
 */
export function summed(index: RecordIndexDef): boolean {
  return index.summary !== undefined || index.span !== undefined;
}

/**
 * A record's index as it is built and bound (#1434, #1521): as declared, but,
 * beside a nested series index or an entries index of the record, one that
 * carries nothing — a plain or an interval index with no `value` — or the row
 * — an area index, a series index declared with no `value` — carries the lean
 * row instead:
 * its rows without the nested series index's collections, or with every field
 * the entries indexes file emptied, so a page of them reads no nested item, no
 * entry and no segment of the record's own. An index with a `value` of its
 * own carries its own, an entries index's lean rows among them.
 *
 * @param rec - The record, its indexes declared
 * @param index - One of its indexes
 * @returns The index as it is built
 */
export function builtIndex(rec: RecordDef, index: RecordIndexDef): RecordIndexDef {
  if (index.nested !== undefined || index.entries !== undefined || summed(index)) return index;
  const carriesTheRow = index.area !== undefined || index.series?.carries === 'row';
  if (index.valueFn !== undefined && !carriesTheRow) return index;
  const lean = leanRowOf(rec);
  if (lean === undefined) return index;
  const { valueType } = dictEntry(rec.type, `index '${index.name}'`);
  return { ...index, valueFn: lean, valueType };
}

/** Each record's lean row beside several entries indexes, built the first time it is read ({@link leanRowOf}). */
const ENTRIES_LEAN = new WeakMap<RecordDef, { toIR(): unknown }>();

/**
 * The lean row a record's other indexes carry ({@link builtIndex}): beside its
 * nested series index, the row without the collections it files (#1434);
 * beside its entries indexes, the row with every field they file emptied —
 * the one's own lean row, or, beside several, one emptying each (#1521); none
 * beside neither. A record declares one kind or the other, never both.
 *
 * @param rec - The record, its indexes declared
 * @returns The lean row, `(K, V) -> V`; undefined where the record files neither a nested nor an entries field
 */
function leanRowOf(rec: RecordDef): { toIR(): unknown } | undefined {
  const indexes = Object.values(rec.indexes);
  const nested = indexes.find((other) => other.nested !== undefined)?.nested;
  if (nested !== undefined) return nested.lean;
  const fields = indexes.flatMap((other) => (other.entries === undefined ? [] : [other.entries]));
  if (fields.length <= 1) return fields[0]?.lean;
  let lean = ENTRIES_LEAN.get(rec);
  if (lean === undefined) {
    const { keyType, valueType } = dictEntry(rec.type, `record '${rec.name}'`);
    // With no location captured, so its bytes are the declaration's alone, wherever it is first read.
    const emptied = fields.map((entries) => entries.field).sort();
    lean = withoutLocation(() => emptiedRow(keyType, valueType, emptied));
    ENTRIES_LEAN.set(rec, lean);
  }
  return lean;
}

/** An index's keys for a row: `(K, V) → Set<IK>` — its `keys` function, or its `key` function's one key. */
function indexKeys(index: RecordIndexDef, keyType: EastType, valueType: EastType) {
  const keysType = SetType(index.keyType);
  if (index.multi) return functionAt(index.keyFn, [keyType, valueType], keysType);
  const key = functionAt(index.keyFn, [keyType, valueType], index.keyType);
  return East.function([keyType, valueType], keysType, ($, k, v) => {
    const keyOf = $.const(key);
    return new Set([keyOf(k, v)]);
  });
}

/** An index's projection of a row: `(K, V) → P` — its `value` function, or `Null` where it carries none. */
function indexProjection(index: RecordIndexDef, keyType: EastType, valueType: EastType) {
  if (index.valueFn !== undefined) return functionAt(index.valueFn, [keyType, valueType], index.valueType);
  return East.function([keyType, valueType], NullType, () => null);
}

/**
 * The build program of an index: `(piece, emit) => Null`.
 *
 * @remarks
 * Called with a piece of the primary — a whole small record, or one piece of a
 * large one — it emits each row's index entries as it reads the row. Index
 * order is not primary order, and need not be: the runner writes a `dict`
 * output through its RunSorter, which sorts what it is given, so the program
 * holds no more than the row in hand.
 *
 * A summary's program emits each row's contributions under their keys, `k`
 * Null (#1039). Two rows, in one piece or two, contribute to one key: the
 * build's output names the merge that sums them ({@link summaryMergeProgram}).
 * A nested series index's emits each row's entries, each with its own value
 * (#1434), and an entries index's each key its field holds, with the key's
 * value (#1521).
 *
 * @param recordType - the record's state type, `Dict<K, V>`
 * @param def - the index declaration
 * @returns the program's IR bundle
 */
export function indexBuildProgram(recordType: EastType, def: RecordIndexDef) {
  const { keyType, valueType } = dictEntry(recordType, `index '${def.name}'`);
  const pieceType = DictType(keyType, valueType);
  if (summed(def)) {
    const contributions = functionAt(def.keyFn, [keyType, valueType], DictType(def.keyType, RecordSummaryTotalsType));
    const emitType = FunctionType([indexEntryKeyType(NullType, def.keyType), RecordSummaryTotalsType], NullType);
    return locationFree(() => East.function([pieceType, emitType], NullType, ($, piece, emit) => {
      const contribute = $.const(contributions);
      $.for(piece, ($, row, key) => {
        $.for(contribute(key, row), ($, totals, ik) => {
          $(emit({ ik, k: null }, totals));
        });
      });
    }));
  }
  const emitType = FunctionType([indexEntryKeyType(keyType, def.keyType), def.valueType], NullType);
  if (def.nested !== undefined || def.entries !== undefined) {
    // A nested series index's row gives its entries with their values (#1434), and an entries index's its field's
    // (#1521), each under the row's key.
    const entries = functionAt(def.keyFn, [keyType, valueType], DictType(def.keyType, def.valueType));
    return locationFree(() => East.function([pieceType, emitType], NullType, ($, piece, emit) => {
      const entriesOf = $.const(entries);
      $.for(piece, ($, row, key) => {
        $.for(entriesOf(key, row), ($, value, ik) => {
          $(emit({ ik, k: key }, value));
        });
      });
    }));
  }
  return locationFree(() => {
    const keys = indexKeys(def, keyType, valueType);
    const projection = indexProjection(def, keyType, valueType);
    return East.function([pieceType, emitType], NullType, ($, piece, emit) => {
      const keysOf = $.const(keys);
      const project = $.const(projection);
      $.for(piece, ($, row, key) => {
        const value = $.let(project(key, row));
        $.for(keysOf(key, row), ($, ik) => {
          $(emit({ ik, k: key }, value));
        });
      });
    });
  });
}

/**
 * A summary index's build merge (#1039): `({ik, k}, Totals, Totals) =>
 * Totals`, the sum of two pieces' totals for one key. Integer addition is
 * associative and commutative, so a build split into any pieces sums to the
 * totals a single piece would; a sum past the largest Integer fails the build,
 * naming the summary and the key, rather than wrap.
 *
 * @param def - The summary's declaration
 * @returns The merge's IR bundle
 * @throws {Error} When the index is not a summary
 */
export function summaryMergeProgram(def: RecordIndexDef) {
  if (!summed(def) || def.mergeFn === undefined) throw new Error(`index '${def.name}' is not a summary, and its build merges nothing`);
  const totals = RecordSummaryTotalsType;
  const merge = functionAt(def.mergeFn, [indexEntryKeyType(NullType, def.keyType), totals, totals], totals);
  return locationFree(() => merge);
}

/**
 * A Dict `rekey` step's function as `(K, V) → { key, value }`, whichever order
 * the entry it returns declares its two fields in.
 */
function rekeyStep(fn: IndexFunction, fromKey: EastType, fromValue: EastType, toKey: EastType, toValue: EastType) {
  const entryType = StructType({ key: toKey, value: toValue });
  if (sameEastType(signatureOf(fn).output, entryType)) return functionAt(fn, [fromKey, fromValue], entryType);
  const swapped = functionAt(fn, [fromKey, fromValue], StructType({ value: toValue, key: toKey }));
  return East.function([fromKey, fromValue], entryType, ($, key, row) => {
    const step = $.const(swapped);
    const entry = $.let(step(key, row));
    return { key: entry.key, value: entry.value };
  });
}

/**
 * The program a `rows` or `rekey` migration runs over each piece of a record's
 * state: `(piece, emit) => Null`.
 *
 * @remarks
 * It calls the author's function on each row, or element, as it reads it, and
 * emits what the function returns: a `rows` step under the row's own key, or
 * in order over an Array; a `rekey` step under the key the function returns,
 * or, over a Set, as the element it returns. The runner writes a `dict` or
 * `set` output through its RunSorter, which sorts what it is given, and an
 * `array` output in the order emitted, so the program holds no more than the
 * row in hand.
 *
 * @param def - the migration, a `rows` or `rekey` step
 * @returns the program's IR bundle
 * @throws {Error} When the step is a `value` step, whose own function runs.
 */
export function migrationProgram(def: MigrationDef) {
  if (def.form === 'value') {
    throw new Error(`e3.record '${def.record.name}': migration.value '${def.name}' runs its own function, and has no program`);
  }
  const from: EastType = def.from;
  const to: EastType = def.to;
  if (from.type === 'Dict' && to.type === 'Dict') {
    const fromKey: EastType = from.key;
    const fromValue: EastType = from.value;
    const toKey: EastType = to.key;
    const toValue: EastType = to.value;
    const emitType = FunctionType([toKey, toValue], NullType);
    if (def.form === 'rows') {
      // Each row under its own key.
      const step = functionAt(def.fn, [fromKey, fromValue], toValue);
      return locationFree(() => East.function([DictType(fromKey, fromValue), emitType], NullType, ($, piece, emit) => {
        const stepFn = $.const(step);
        $.for(piece, ($, row, key) => {
          $(emit(key, stepFn(key, row)));
        });
      }));
    }
    // Each row under the key its step gives it.
    return locationFree(() => {
      const step = rekeyStep(def.fn, fromKey, fromValue, toKey, toValue);
      return East.function([DictType(fromKey, fromValue), emitType], NullType, ($, piece, emit) => {
        const stepFn = $.const(step);
        $.for(piece, ($, row, key) => {
          const entry = $.let(stepFn(key, row));
          $(emit(entry.key, entry.value));
        });
      });
    });
  }
  if (from.type === 'Set' && to.type === 'Set') {
    const fromKey: EastType = from.key;
    const toKey: EastType = to.key;
    const step = functionAt(def.fn, [fromKey], toKey);
    return locationFree(() => East.function([SetType(fromKey), FunctionType([toKey], NullType)], NullType, ($, piece, emit) => {
      const stepFn = $.const(step);
      $.for(piece, ($, element) => {
        $(emit(stepFn(element)));
      });
    }));
  }
  if (from.type === 'Array' && to.type === 'Array') {
    const fromValue: EastType = from.value;
    const toValue: EastType = to.value;
    const step = functionAt(def.fn, [fromValue], toValue);
    return locationFree(() => East.function([ArrayType(fromValue), FunctionType([toValue], NullType)], NullType, ($, piece, emit) => {
      const stepFn = $.const(step);
      $.for(piece, ($, element) => {
        $(emit(stepFn(element)));
      });
    }));
  }
  throw new Error(`e3.record '${def.record.name}': migration.${def.form} '${def.name}' migrates a Dict, a Set or an Array, from ${printType(from)} to ${printType(to)}`);
}

/**
 * The delta's targets for a record: its own collection, then each index.
 *
 * @remarks
 * The names become the delta's variant cases, which is why `primary` is a
 * reserved index name. Returned in the order the cases compare in — variant
 * values order by case NAME — which is the order the delta holds their ops in.
 *
 * @param recordType - the record's state type, a Dict or a Set
 * @param indexes - the record's index declarations
 * @returns the targets, in canonical case order
 */
export function deltaTargets(
  recordType: EastType,
  indexes: readonly RecordIndexDef[],
  options?: { readonly composite?: boolean },
): DeltaTarget[] {
  if (recordType.type !== 'Dict' && recordType.type !== 'Set') {
    throw new Error(`a mutation delta addresses a Dict or a Set by key, not ${printType(recordType)}`);
  }
  const keyType: EastType = recordType.key;
  const composite = options?.composite === true;
  const targets: DeltaTarget[] = [
    { name: 'primary', keyType, collectionType: recordType },
  ];
  for (const index of indexes) {
    // A summary's entry stands for every row of its key, so its stored `k` is
    // Null (#1039). In a composite record's mutation delta, `k` carries the
    // owning source name (`StringType`) so multi-source mutations can apply
    // per-source summary deltas AND fold the combined net delta into `merged`.
    const storedK = summed(index) ? NullType : keyType;
    const deltaK = summed(index) ? (composite ? StringType : NullType) : keyType;
    targets.push({
      name: index.name,
      keyType: indexEntryKeyType(deltaK, index.keyType),
      collectionType: indexCollectionType(storedK, index.keyType, index.valueType),
      ...(summed(index) && { summary: true }),
    });
  }
  return targets.sort((a, b) => compareString(a.name, b.name));
}

/** Whether a record's own collection has a delta at all: one addressed by key,
 *  which is what lets a commit rebuild only the segments it touched. An Array
 *  record's patch is positional, and a scalar's is a replace. */
export function hasKeyedDelta(recordType: EastType): boolean {
  return recordType.type === 'Dict' || recordType.type === 'Set';
}

/**
 * What an `edit` body does with one row, before the state resolves it into an
 * insert, a delete or an update: the row it sets, the patch it updates the row
 * by, or a `delete`.
 *
 * @remarks
 * `set` is deliberately not an insert or an update: which it becomes depends on
 * whether the record already holds the key, and the body is not the place that
 * knows.
 */
function rowWriteType(valueType: EastType, rows: Patches) {
  return VariantType({ delete: NullType, set: valueType, update: rows.patchType });
}

/** The writes an `edit` body makes: each under the row it is of and how many the body made before it, so a row's come together, in the order it made them. */
function rowWritesType(keyType: EastType, valueType: EastType, rows: Patches) {
  return DictType(StructType({ row: keyType, n: IntegerType }), rowWriteType(valueType, rows));
}

/** The emit a write's program hands its delta to, entry by entry: `(DeltaKey, DeltaOp) → Null`. */
function deltaEmitType(
  recordType: EastType,
  indexes: readonly RecordIndexDef[],
  options?: { readonly composite?: boolean },
) {
  const composite = options?.composite === true;
  const delta = mutationDeltaType(deltaTargets(recordType, indexes, { composite }), { externalRefusal: composite });
  return FunctionType([delta.key, delta.value], NullType);
}

/** What rows move of a summary's totals: by the key of each, what it is to have added. */
function summaryMovesType(index: RecordIndexDef) {
  return DictType(index.keyType, RecordSummaryTotalsType);
}

/** What a write's program holds of one summary while it goes over the write's rows ({@link summedRow}). */
function summaryTableType(index: RecordIndexDef) {
  return StructType({
    /** What the rows have moved of its totals, one with another, since the table was last given. */
    sums: summaryMovesType(index),
    /** The source those rows are of, in a composite record. */
    source: RefType(StringType),
    /** How many moves came to those sums. */
    summed: RefType(IntegerType),
    /** How many moves are to be given as they come before the table is used again. */
    unsummed: RefType(IntegerType),
  });
}

/** What a write's program holds of its record's summaries: the table of each, by the summary's name. */
function summaryTablesType(indexes: readonly RecordIndexDef[]) {
  return StructType(indexes.filter(summed).map((index): readonly [string, EastType] => [index.name, summaryTableType(index)]));
}

/** Builds `(key: CompositeKey) => Option<String>`: `some(source)` for external sources, `none` for solution sources. */
function externalSourceFn(keyType: VariantType<Record<string, EastType>>, externalSources: readonly string[]) {
  const externalSet = new Set(externalSources);
  const branches = Object.fromEntries(
    Object.keys(keyType.cases).map((name) => [
      name,
      externalSet.has(name)
        ? (b: BlockBuilder<OptionType<StringType>>) => { b.return(some(name)); }
        : (b: BlockBuilder<OptionType<StringType>>) => { b.return(none); },
    ]),
  );
  return East.function([keyType], OptionType(StringType), ($, key) => {
    $.match(key as never, branches as never);
    return none;
  });
}

/** Builds `(key: CompositeKey) => String`: returns the variant case name (owning source name). */
function sourceTagFn(keyType: VariantType<Record<string, EastType>>) {
  const branches = Object.fromEntries(
    Object.keys(keyType.cases).map((name) => [
      name,
      (b: BlockBuilder<StringType>) => { b.return(name); },
    ]),
  );
  return East.function([keyType], StringType, ($, key) => {
    $.match(key as never, branches as never);
    return '';
  });
}

/** Builds `(id: SourceKey) => CompositeKey`: tags a per-source key into the composite Variant. */
function wrapSourceKeyFn(
  compositeKeyType: VariantType<Record<string, EastType>>,
  srcName: string,
  srcKeyType: EastType,
) {
  return East.function([srcKeyType], compositeKeyType, (_$, id) => East.value(variant(srcName, id) as never, compositeKeyType));
}

/** Builds `(key: CompositeKey) => Option<SourceKey>`: extracts `id` iff `key` belongs to `srcName`. */
function extractSourceKeyFn(
  compositeKeyType: VariantType<Record<string, EastType>>,
  srcName: string,
  srcKeyType: EastType,
) {
  const branches = Object.fromEntries(
    Object.keys(compositeKeyType.cases).map((c) => [
      c,
      c === srcName
        ? (b: BlockBuilder<OptionType<EastType>>, id: Expr) => { b.return(some(id)); }
        : (b: BlockBuilder<OptionType<EastType>>) => { b.return(none); },
    ]),
  );
  return East.function([compositeKeyType], OptionType(srcKeyType), ($, key) => {
    $.match(key as never, branches as never);
    return none;
  });
}

/** Composite write configuration passed into {@link dictWrite}. */
interface CompositeWriteConfig {
  /** External source names refused by mutations (empty for load delta programs). */
  readonly externalSources: readonly string[];
  /** Solution source key cases (for `edit` capability typing and widening). */
  readonly solutionCases?: Readonly<Record<string, EastType>>;
}

/**
 * The types a Dict record's write is built over: its state; its rows'
 * patches; its patch and its ops, typed to the depth a write reads them — an
 * op's `update` is its row's patch, which the write passes on whole — and
 * checked to be East's own; the emit, and the tables its summaries' totals are
 * summed in; and what each index makes of a row the write changes.
 */
function dictWrite(
  keyType: EastType,
  valueType: EastType,
  indexes: readonly RecordIndexDef[],
  composite?: CompositeWriteConfig,
) {
  const stateType = DictType(keyType, valueType);
  const rows = East.patchesFor(valueType);
  const opsType = DictType(keyType, VariantType({ delete: valueType, insert: valueType, update: rows.patchType }));
  const patchType = VariantType({ unchanged: NullType, replace: StructType({ before: stateType, after: stateType }), patch: opsType });
  if (!sameEastType(patchType, patchTypeOf(stateType))) {
    throw new Error(`a write's patch of ${printType(stateType)} is not East's ${printType(patchTypeOf(stateType))}`);
  }
  const isComposite = composite !== undefined;
  const variantKey = isComposite ? (keyType as VariantType<Record<string, EastType>>) : undefined;
  const emitType = deltaEmitType(stateType, indexes, { composite: isComposite });
  const tablesType = summaryTablesType(indexes);
  return {
    keyType,
    valueType,
    stateType,
    rows,
    patchType,
    opsType,
    emitType,
    tablesType,
    /** What each index makes of one row a write changes, in the indexes' order ({@link indexChange}). */
    changesType: ArrayType(FunctionType([keyType, OptionType(valueType), OptionType(valueType), OptionType(rows.patchType), emitType, tablesType], NullType)),
    isComposite,
    externalSources: composite?.externalSources ?? [],
    externalOf: variantKey !== undefined && composite!.externalSources.length > 0
      ? externalSourceFn(variantKey, composite!.externalSources)
      : undefined,
    tagOf: variantKey !== undefined ? sourceTagFn(variantKey) : undefined,
    solutionCases: composite?.solutionCases,
  };
}

/** The types a Dict record's write is built over. */
type DictWrite = ReturnType<typeof dictWrite>;

/** What of them a write gives its summaries' totals by. */
type SummariesWrite = Pick<DictWrite, 'emitType' | 'tablesType' | 'isComposite'>;

/**
 * Folds a patch of a Dict record into per-key ops: `(State, Patch, verify, Emit) → Ops`.
 *
 * @remarks
 * A patch has three arms and the delta has one shape, so all three land here.
 * `replace` is the interesting one: `diff` produces it whenever every key
 * changed, and a client may send it outright — so it is turned into per-key
 * ops against the state rather than carried through, which is what keeps the
 * apply's cost proportional to what actually differs. For composite records,
 * external source key changes are checked and refused with {@link DELTA_EXTERNAL}
 * strictly BEFORE `whole.before != state`, so a stale `replace` touching an
 * external source always returns `invalid` rather than `conflict`.
 */
export function dictPatchOps(types: DictWrite) {
  const { stateType, rows, patchType, opsType, emitType, externalOf } = types;
  const replaceToOps = East.function([stateType, stateType, stateType, BooleanType, emitType], opsType, ($, state, before, after, verify, emit) => {
    const diff = $.const(rows.diff);
    const ops = $.let(new Map(), opsType);
    $.if(verify.and(() => East.notEqual<EastType>(before, state)), ($) => {
      $(emit(variant(DELTA_CONFLICT, 'the patch replaces a state the record no longer holds'), variant(DELTA_CONFLICT, null)));
      $.return(ops);
    });
    $.for(state, ($, value, key) => {
      $.if(after.has(key).not(), ($) => {
        $(ops.insertOrUpdate(key, variant('delete', value)));
      });
    });
    $.for(after, ($, value, key) => {
      $.match(state.tryGet(key), {
        none: ($) => {
          $(ops.insertOrUpdate(key, variant('insert', value)));
        },
        some: ($, held) => {
          $.if(East.notEqual<EastType>(held, value), ($) => {
            $(ops.insertOrUpdate(key, variant('update', diff(held, value))));
          });
        },
      });
    });
    return ops;
  });

  if (externalOf === undefined) {
    return East.function([stateType, patchType, BooleanType, emitType], opsType, ($, state, patch, verify, emit) => {
      const toReplaceOps = $.const(replaceToOps);
      const ops = $.let(new Map(), opsType);
      $.match(patch, {
        unchanged: () => {},
        patch: ($, entries) => { $.assign(ops, entries); },
        replace: ($, whole) => {
          $.assign(ops, toReplaceOps(state, whole.before, whole.after, verify, emit));
        },
      });
      return ops;
    });
  }

  return East.function([stateType, patchType, BooleanType, emitType], opsType, ($, state, patch, verify, emit) => {
    const toReplaceOps = $.const(replaceToOps);
    const extOf = $.const(externalOf);
    const ops = $.let(new Map(), opsType);
    $.match(patch, {
      unchanged: () => {},
      patch: ($, entries) => {
        $.for(entries, ($, _op, key) => {
          $.match(extOf(key as never), {
            some: ($, src) => {
              $(emit(variant(DELTA_EXTERNAL, East.str`cannot mutate external source '${src}'`), variant(DELTA_EXTERNAL, null)));
              $.return(ops);
            },
            none: () => {},
          });
        });
        $.assign(ops, entries);
      },
      replace: ($, whole) => {
        // Check external source mutations BEFORE stale-state conflict so a
        // stale replace touching an external key returns `invalid`, never `conflict`.
        $.for(whole.before, ($, beforeVal, key) => {
          $.match(extOf(key as never), {
            some: ($, src) => {
              $.match(whole.after.tryGet(key), {
                none: ($) => {
                  $(emit(variant(DELTA_EXTERNAL, East.str`cannot mutate external source '${src}'`), variant(DELTA_EXTERNAL, null)));
                  $.return(ops);
                },
                some: ($, afterVal) => {
                  $.if(East.notEqual<EastType>(beforeVal, afterVal), ($) => {
                    $(emit(variant(DELTA_EXTERNAL, East.str`cannot mutate external source '${src}'`), variant(DELTA_EXTERNAL, null)));
                    $.return(ops);
                  });
                },
              });
            },
            none: () => {},
          });
        });
        $.for(whole.after, ($, _afterVal, key) => {
          $.match(extOf(key as never), {
            some: ($, src) => {
              $.if(whole.before.has(key).not(), ($) => {
                $(emit(variant(DELTA_EXTERNAL, East.str`cannot mutate external source '${src}'`), variant(DELTA_EXTERNAL, null)));
                $.return(ops);
              });
            },
            none: () => {},
          });
        });
        $.assign(ops, toReplaceOps(state, whole.before, whole.after, verify, emit));
      },
    });
    return ops;
  });
}

/**
 * One row's op written out: `(K, Option<V>, Op, IndexChanges, Emit, Tables) →
 * Option<String>`, the op emitted under its key and then what it changes of each
 * index, given the row the record holds.
 *
 * @remarks
 * Applying a patch verifies the row it was made against, and a row that no
 * longer matches is a stale write — the conflict the engine reports when it
 * applies an unindexed record's patch. Nothing is then emitted, and the answer
 * says what is stale, in words every runtime shares: each one's own apply
 * message is different. The row it leaves is what each index is given, as the
 * apply gives the record: the entries are then the ones a rebuild files.
 */
function indexedRowStep(types: DictWrite) {
  const { keyType, valueType, rows, opsType, changesType, emitType, tablesType } = types;
  const inputs = [keyType, OptionType(valueType), opsType.value, changesType, emitType, tablesType] as const;
  return East.function([...inputs], OptionType(StringType), ($, key, held, op, changes, emit, tables) => {
    const apply = $.const(rows.apply);
    const next = $.let(none, OptionType(valueType));
    const patched = $.let(none, OptionType(rows.patchType));
    $.match(op, {
      insert: ($, value) => {
        $.match(held, {
          some: ($) => {
            $.return(some(East.str`insert of ${East.print(key)}, which the record already holds`));
          },
          none: () => {},
        });
        $.assign(next, some(value));
      },
      update: ($, patch) => {
        $.assign(patched, some(patch));
        $.match(held, {
          some: ($, value) => {
            $.try(($) => {
              $.assign(next, some(apply(value, patch)));
            }).catch(($) => {
              $.return(some(East.str`update of ${East.print(key)}, whose row no longer matches the patch`));
            });
          },
          none: ($) => {
            $.return(some(East.str`update of ${East.print(key)}, which the record does not hold`));
          },
        });
      },
      delete: ($, expected) => {
        $.match(held, {
          some: ($, value) => {
            $.if(East.notEqual<EastType>(value, expected), ($) => {
              $.return(some(East.str`delete of ${East.print(key)}, whose row no longer matches the patch`));
            });
          },
          none: ($) => {
            $.return(some(East.str`delete of ${East.print(key)}, which the record does not hold`));
          },
        });
      },
    });
    $(emit(variant('primary', key), variant('primary', op)));
    $.for(changes, ($, change) => {
      $(change(key, held, next, patched, emit, tables));
    });
    return none;
  });
}

/** {@link indexedRowStep} for a record of no index: the op under its key, and nothing checked, as the patch that applies it checks the row. */
function plainRowStep(types: DictWrite) {
  const { keyType, valueType, opsType, changesType, emitType, tablesType } = types;
  const inputs = [keyType, OptionType(valueType), opsType.value, changesType, emitType, tablesType] as const;
  return East.function([...inputs], OptionType(StringType), ($, key, _held, op, _changes, emit, _tables) => {
    $(emit(variant('primary', key), variant('primary', op)));
    return none;
  });
}

/** How a row's op is written out, for a record's indexes: {@link indexedRowStep}, or {@link plainRowStep} for one that has none. */
function rowStep(types: DictWrite, indexes: readonly RecordIndexDef[]) {
  return indexes.length === 0 ? plainRowStep(types) : indexedRowStep(types);
}

/**
 * An index's maintenance for one row (#1437): the changes a row going from
 * `held` to `next` makes to the index, `(K, Option<V>, Option<V>,
 * Option<RowPatch>) → Dict<EntryKey, Op>` — the ops a mutation delta's arm for
 * the index holds, by entry.
 *
 * @remarks
 * For an index of entries they are its patch, East's own ops for its
 * collection: a row's entry gone a `delete`, one come an `insert`, and one
 * whose value changed an `update` by the value's own patch. For a summary
 * index they are the row's `add`s: under each key it moves, what it took away
 * and gave, summed, and none where they cancel (#1039). A nested series index
 * is maintained by the row's patch where one is given and says what it touched
 * (#1434), and by the two rows whole otherwise, and its span the same way
 * (#1739); an entries index extracts only the keys its row patch names
 * (#1521) and falls back to the two rows whole on replace; every other index
 * compares the rows' entries whole.
 *
 * A write's program runs it on each row the write touches, and a binding
 * carries it, so a page previews a drafted row's Save with the function the
 * commit runs.
 *
 * @param rec - The record, a Dict
 * @param index - One of its indexes, as it is built ({@link builtIndex})
 * @returns The function. The patch, where given, is the row's update, so the
 *   row is present before and after.
 * @throws {Error} When the record is not a Dict
 */
export function indexMaintenance(rec: RecordDef, index: RecordIndexDef): IndexMaintenance {
  const { keyType, valueType } = dictEntry(rec.type, `index '${index.name}' of record '${rec.name}'`);
  const rowPatchType = East.patchesFor(valueType).patchType;
  return summed(index) ? summaryMaintenance(index, keyType, valueType, rowPatchType) : entriesMaintenance(index, keyType, valueType, rowPatchType);
}

/** An index's maintenance for one row ({@link indexMaintenance}): `(K, Option<V>, Option<V>, Option<RowPatch>) → Dict<EntryKey, Op>`. */
export type IndexMaintenance = FunctionExpr<[EastType, EastType, EastType, EastType], EastType>;

/**
 * Patch-driven extraction for an `index.entries` field (#1521): reads only the
 * keys named by the row patch instead of diffing the whole Dict on every edit.
 * Unrelated scalar-field edits return empty `{ before, after }` in O(1).
 */
function entriesByPatch(
  keyType: EastType, valueType: EastType, field: string, indexKeyType: EastType, indexValueType: EastType,
): IndexFunction {
  const entriesType = DictType(indexKeyType, indexValueType);
  const patchedType = NestedPatchedType(entriesType);
  return withoutLocation(() => {
    if (valueType.type === 'Recursive') {
      const rowPatchType = VariantType({ unchanged: NullType, replace: StructType({ before: valueType, after: valueType }) });
      if (!sameEastType(rowPatchType, patchTypeOf(valueType))) {
        throw new Error(`an entries index's patch of ${printType(valueType)} is not East's ${printType(patchTypeOf(valueType))}`);
      }
      return East.function([keyType, valueType, valueType, rowPatchType], patchedType, ($, _key, _held, _next, patch) => {
        $.match(patch, {
          unchanged: ($) => {
            $.return(variant('changed', { before: new Map(), after: new Map() }));
          },
          replace: () => {},
        });
        return variant('whole', null);
      });
    }
    if (valueType.type !== 'Struct') {
      throw new Error(`an entries index's row is a Struct, not ${printType(valueType)}`);
    }
    const rowPatchType = structPatchOf(valueType);
    const fieldPatchType = VariantType({
      unchanged: NullType,
      replace: StructType({ before: entriesType, after: entriesType }),
      patch: DictType(indexKeyType, VariantType({ insert: indexValueType, delete: indexValueType, update: patchTypeOf(indexValueType) })),
    });
    if (!sameEastType(fieldPatchType, patchTypeOf(entriesType))) {
      throw new Error(`an entries index's field patch of ${printType(entriesType)} is not East's ${printType(patchTypeOf(entriesType))}`);
    }
    return East.function([keyType, valueType, valueType, rowPatchType], patchedType, ($, _key, held, next, patch) => {
      $.match(patch, {
        unchanged: ($) => {
          $.return(variant('changed', { before: new Map(), after: new Map() }));
        },
        replace: () => {},
        patch: ($, fields) => {
          const fieldPatch = $.let(East.field(fields, field, fieldPatchType));
          $.match(fieldPatch, {
            unchanged: ($) => {
              $.return(variant('changed', { before: new Map(), after: new Map() }));
            },
            replace: () => {},
            patch: ($, ops) => {
              const heldDict = $.let(East.field(held, field, entriesType));
              const nextDict = $.let(East.field(next, field, entriesType));
              $.return(variant('changed', {
                before: ops.filterMap((_$, _op, ik) => heldDict.tryGet(ik)),
                after: ops.filterMap((_$, _op, ik) => nextDict.tryGet(ik)),
              }));
            },
          });
        },
      });
      return variant('whole', null);
    });
  });
}

/** {@link indexMaintenance} for an index of entries — a nested series index, an entries index or any other but a summary — at a Dict record's types. */
function entriesMaintenance(index: RecordIndexDef, keyType: EastType, valueType: EastType, rowPatchType: EastType) {
  if (index.nested !== undefined) return rowEntriesMaintenance(index, index.nested.byPatch, keyType, valueType, rowPatchType);
  if (index.entries !== undefined) {
    return rowEntriesMaintenance(
      index, entriesByPatch(keyType, valueType, index.entries.field, index.keyType, index.valueType), keyType, valueType, rowPatchType,
    );
  }
  return entryMaintenance(index, keyType, valueType, rowPatchType);
}

/** What {@link indexMaintenance} gives for an index, by entry: its collection's patch ops, or a summary's `add`. */
function maintenanceOpsType(index: RecordIndexDef, keyType: EastType) {
  // A summary's entry stands for every row of its key, so its `k` is Null.
  const k = summed(index) ? NullType : keyType;
  const op = summed(index) ? RecordSummaryOpType : patchOpsType(indexCollectionType(k, index.keyType, index.valueType));
  return DictType(indexEntryKeyType(k, index.keyType), op);
}

/**
 * The maintenance of an index of entries for one row ({@link indexMaintenance}):
 * its entries before and after, compared.
 *
 * @remarks
 * An entry is `{ik, k}`, so a row moving from one index key to another is a
 * delete at the old entry and an insert at the new one — not an update. Only
 * an entry that keeps its index key and whose projection changed is an update,
 * and an index carrying no projection, whose projection is Null, has none of
 * those at all. The three sets are disjoint, so no entry changes twice.
 */
function entryMaintenance(index: RecordIndexDef, keyType: EastType, valueType: EastType, rowPatchType: EastType) {
  const opsType = maintenanceOpsType(index, keyType);
  const keys = indexKeys(index, keyType, valueType);
  const projection = indexProjection(index, keyType, valueType);
  const projected = East.patchesFor(index.valueType);
  // A row's entries: its index keys and its projection; none for no row.
  const entriesType = StructType({ keys: SetType(index.keyType), value: OptionType(index.valueType) });
  const entriesOf = East.function([keyType, OptionType(valueType)], entriesType, ($, key, row) => {
    const keysOf = $.const(keys);
    const project = $.const(projection);
    $.match(row, {
      some: ($, value) => {
        $.return({ keys: keysOf(key, value), value: some(project(key, value)) });
      },
      none: () => {},
    });
    return { keys: new Set([]), value: none };
  });
  if (index.valueType.type === 'Null') {
    return East.function([keyType, OptionType(valueType), OptionType(valueType), OptionType(rowPatchType)], opsType, ($, key, held, next, _patch) => {
      const entries = $.const(entriesOf);
      const ops = $.let(new Map(), opsType);
      const before = $.let(entries(key, held));
      const after = $.let(entries(key, next));
      $.for(before.keys.difference(after.keys), ($, ik) => {
        $(ops.insert({ ik, k: key }, variant('delete', before.value.unwrap())));
      });
      $.for(after.keys.difference(before.keys), ($, ik) => {
        $(ops.insert({ ik, k: key }, variant('insert', after.value.unwrap())));
      });
      return ops;
    });
  }
  return East.function([keyType, OptionType(valueType), OptionType(valueType), OptionType(rowPatchType)], opsType, ($, key, held, next, _patch) => {
    const entries = $.const(entriesOf);
    const diff = $.const(projected.diff);
    const ops = $.let(new Map(), opsType);
    const before = $.let(entries(key, held));
    const after = $.let(entries(key, next));
    $.for(before.keys.difference(after.keys), ($, ik) => {
      $(ops.insert({ ik, k: key }, variant('delete', before.value.unwrap())));
    });
    $.for(after.keys.difference(before.keys), ($, ik) => {
      $(ops.insert({ ik, k: key }, variant('insert', after.value.unwrap())));
    });
    const retained = $.let(before.keys.intersection(after.keys));
    $.if(retained.size().greater(0n), ($) => {
      const was = $.let(before.value.unwrap());
      const is = $.let(after.value.unwrap());
      $.if(East.notEqual<EastType>(was, is), ($) => {
        const patch = $.let(diff(was, is));
        $.for(retained, ($, ik) => {
          $(ops.insert({ ik, k: key }, variant('update', patch)));
        });
      });
    });
    return ops;
  });
}

/**
 * The maintenance for one row ({@link indexMaintenance}) of an index whose row
 * gives its entries with their values — a nested series index's (#1434) or an
 * entries index's (#1521): its entries before and after compared by key — one
 * gone a delete, one come an insert, one whose value changed an update. Both
 * kinds read the row's patch where one is given (`byPatchFn`) so only the
 * entries it touched, before and after, are compared — unless a replace on the
 * way leaves the row to be compared whole, as a row inserted or deleted is.
 * Both give the same ops. The entries are filed under the row's own key, so no
 * two rows share one.
 */
function rowEntriesMaintenance(
  index: RecordIndexDef, byPatchFn: IndexFunction | undefined, keyType: EastType, valueType: EastType, rowPatchType: EastType,
) {
  const opsType = maintenanceOpsType(index, keyType);
  const entriesType = DictType(index.keyType, index.valueType);
  const changedType = StructType({ before: entriesType, after: entriesType });
  const entries = functionAt(index.keyFn, [keyType, valueType], entriesType);
  const values = East.patchesFor(index.valueType);
  // A row's entries; none for no row.
  const entriesOf = East.function([keyType, OptionType(valueType)], entriesType, ($, key, row) => {
    const of = $.const(entries);
    $.match(row, {
      some: ($, value) => {
        $.return(of(key, value));
      },
      none: () => {},
    });
    return new Map();
  });
  // A row's entries before and after: by its patch where the index reads one, it is given and it can say what it
  // touched; whole otherwise.
  const byPatch = byPatchFn === undefined ? undefined : functionAt(byPatchFn, [keyType, valueType, valueType, rowPatchType], NestedPatchedType(entriesType));
  const changedOf = byPatch === undefined
    ? East.function([keyType, OptionType(valueType), OptionType(valueType), OptionType(rowPatchType)], changedType,
      ($, key, held, next, _patch) => {
        const of = $.const(entriesOf);
        return { before: of(key, held), after: of(key, next) };
      })
    : East.function([keyType, OptionType(valueType), OptionType(valueType), OptionType(rowPatchType)], changedType,
      ($, key, held, next, patch) => {
        const of = $.const(entriesOf);
        const patched = $.const(byPatch);
        $.match(patch, {
          some: ($, rowPatch) => {
            $.match(patched(key, held.unwrap(), next.unwrap(), rowPatch), {
              changed: ($, both) => {
                $.return(both);
              },
              whole: () => {},
            });
          },
          none: () => {},
        });
        return { before: of(key, held), after: of(key, next) };
      });
  return East.function([keyType, OptionType(valueType), OptionType(valueType), OptionType(rowPatchType)], opsType, ($, key, held, next, patch) => {
    const changedFn = $.const(changedOf);
    const diff = $.const(values.diff);
    const ops = $.let(new Map(), opsType);
    const both = $.let(changedFn(key, held, next, patch));
    const before = $.let(both.before);
    const after = $.let(both.after);
    $.for(before, ($, was, ik) => {
      $.match(after.tryGet(ik), {
        none: ($) => {
          $(ops.insert({ ik, k: key }, variant('delete', was)));
        },
        some: ($, is) => {
          $.if(East.notEqual<EastType>(was, is), ($) => {
            $(ops.insert({ ik, k: key }, variant('update', diff(was, is))));
          });
        },
      });
    });
    $.for(after, ($, is, ik) => {
      $.if(before.has(ik).not(), ($) => {
        $(ops.insert({ ik, k: key }, variant('insert', is)));
      });
    });
    return ops;
  });
}

/**
 * A summary index's maintenance for one row ({@link indexMaintenance}, #1039):
 * what the row moves of its totals ({@link summaryMoves}), each as an `add`.
 */
function summaryMaintenance(index: RecordIndexDef, keyType: EastType, valueType: EastType, rowPatchType: EastType) {
  const opsType = maintenanceOpsType(index, keyType);
  const moves = summaryMoves(index, keyType, valueType, rowPatchType);
  return East.function([keyType, OptionType(valueType), OptionType(valueType), OptionType(rowPatchType)], opsType, ($, key, held, next, patch) => {
    const movesOf = $.const(moves);
    // A summary's entry stands for every row of its key, so its `k` is Null.
    return movesOf(key, held, next, patch).toDict((_$, _change, ik) => ({ ik, k: null }), (_$, change) => variant('add', change));
  });
}

/**
 * What one row moves of a summary's totals: `(K, Option<V>, Option<V>,
 * Option<RowPatch>) → Moves`, under each key what it took away and what it
 * gives, summed, and none where the two cancel.
 *
 * @remarks
 * A write reads the record, never the summary, so it says what changed rather
 * than what a total becomes; the apply adds it to the total held.
 *
 * A nested series index's span is kept by the row's patch where one is given
 * and says what it touched (#1739): its totals are sums over the row's items
 * and values, so what those the patch names took away and gave is what the two
 * rows' difference is, and a write reads no item it did not touch. A replace
 * on the way leaves the two rows to be read whole, as a row inserted or
 * deleted is. Both give the same.
 */
function summaryMoves(index: RecordIndexDef, keyType: EastType, valueType: EastType, rowPatchType: EastType) {
  const whole = wholeRowsMoves(index, keyType, valueType, rowPatchType);
  if (index.span === undefined) return whole;
  const movesType = summaryMovesType(index);
  const walk = functionAt(index.span.touched, [valueType, valueType, rowPatchType], NestedTouchedType(valueType));
  return East.function([keyType, OptionType(valueType), OptionType(valueType), OptionType(rowPatchType)], movesType, ($, key, held, next, patch) => {
    const sums = $.const(whole);
    const touched = $.const(walk);
    $.match(patch, {
      some: ($, rowPatch) => {
        $.match(touched(held.unwrap(), next.unwrap(), rowPatch), {
          replaced: () => {},
          unchanged: ($) => {
            $.return(new Map());
          },
          touched: ($, rows) => {
            $.return(sums(key, some(rows.held), some(rows.next), none));
          },
        });
      },
      none: () => {},
    });
    return sums(key, held, next, patch);
  });
}

/** What one row moves of a summary's totals, from the two rows whole ({@link summaryMoves}): what the row before took away, and what the row after gives. */
function wholeRowsMoves(index: RecordIndexDef, keyType: EastType, valueType: EastType, rowPatchType: EastType) {
  const movesType = summaryMovesType(index);
  const contributions = functionAt(index.keyFn, [keyType, valueType], movesType);
  return East.function([keyType, OptionType(valueType), OptionType(valueType), OptionType(rowPatchType)], movesType, ($, key, held, next, _patch) => {
    const contribute = $.const(contributions);
    const add = $.const(PROGRAM_FNS.addedTotals);
    const sums = $.let(new Map(), movesType);
    $.match(held, {
      some: ($, row) => {
        $.assign(sums, contribute(key, row).map((_$, part) => ({ count: part.count.negate(), ms: part.ms.negate() })));
      },
      none: () => {},
    });
    $.match(next, {
      some: ($, row) => {
        $(sums.unionInPlace(contribute(key, row), (_$, was, part) => add(was, part)));
      },
      none: () => {},
    });
    return sums.filter((_$, change) => change.count.notEqual(0n).or(() => change.ms.notEqual(0n)));
  });
}

/**
 * The row's fields that alone say what an index holds of a row, where it is
 * declared by fields and carries nothing of the row: an index `on` fields, an
 * interval index, a summary and the record's totals.
 *
 * @returns The fields; undefined for an index whose key is a function of the
 *   author's, for one that carries something of its row, and for one that is
 *   maintained by the row's patch already
 */
function fieldsRead({ on = [], interval, summary, valueFn, nested, entries, span }: RecordIndexDef): readonly string[] | undefined {
  if (valueFn !== undefined || nested !== undefined || entries !== undefined || span !== undefined) return undefined;
  const event = interval ?? summary;
  const fields = [...on, ...(summary?.key === undefined ? [] : [summary.key]), ...(event === undefined ? [] : [event.from, event.to])];
  // Each once: an event may start and end at one field, and an interval index may be led by the field its events end at
  return fields.length === 0 ? undefined : [...new Set(fields)];
}

/** Whether a row's patch leaves some of its fields as they were: `(RowPatch) → Boolean`. One that replaces the row, or a field, changes it. */
function leavesFields(rowType: RowType, fields: readonly string[]) {
  const patchType = structPatchOf(rowType);
  // Those fields' patches, and what they are where each leaves its field
  const patchesType: RowType = StructType(fields.map((field): readonly [string, EastType] => [field, patchType.cases.patch.fields[field]!]));
  const left = Object.fromEntries(fields.map((field) => [field, variant('unchanged', null)]));
  return East.function([patchType], BooleanType, ($, patch) => {
    const unchanged = $.const(left, patchesType);
    $.match(patch, {
      unchanged: ($) => {
        $.return(true);
      },
      replace: () => {},
      patch: ($, patches) => {
        $.return(East.equal(East.struct(patchesType, East.fields(patches, fields)), unchanged));
      },
    });
    return false;
  });
}

/**
 * What one index makes of one row a write changes: `(K, Option<V>, Option<V>,
 * Option<RowPatch>, Emit, Tables) → Null`, an index of entries as {@link maintainedRow}
 * makes it and a summary as {@link summedRow}, which `most` is for. An index is
 * passed over for a row whose patch leaves every field it reads as it was
 * ({@link fieldsRead}): what it holds of the row is what it held.
 */
function indexChange(index: RecordIndexDef, types: DictWrite, most?: bigint) {
  const { keyType, valueType, rows, emitType, tablesType } = types;
  const maintained = summed(index) ? summedRow(index, types, most) : maintainedRow(index, types);
  const fields = fieldsRead(index);
  if (fields === undefined || valueType.type !== 'Struct') return maintained;
  const leaves = leavesFields(valueType, fields);
  const inputs = [keyType, OptionType(valueType), OptionType(valueType), OptionType(rows.patchType), emitType, tablesType] as const;
  return East.function([...inputs], NullType, ($, key, held, next, patch, emit, tables) => {
    const leavesFn = $.const(leaves);
    const maintainFn = $.const(maintained);
    $.match(patch, {
      some: ($, rowPatch) => {
        $.if(leavesFn(rowPatch as never), ($) => {
          $.return(null);
        });
      },
      none: () => {},
    });
    $(maintainFn(key, held, next, patch, emit, tables));
  });
}

/** An index of entries' maintenance ({@link indexMaintenance}) run on one row a write changes, and each op it gives emitted under the index. */
function maintainedRow(index: RecordIndexDef, types: DictWrite) {
  const { keyType, valueType, rows, emitType, tablesType } = types;
  const inputs = [keyType, OptionType(valueType), OptionType(valueType), OptionType(rows.patchType), emitType, tablesType] as const;
  const maintain = entriesMaintenance(index, keyType, valueType, rows.patchType);
  return East.function([...inputs], NullType, ($, key, held, next, patch, emit, _tables) => {
    const maintainFn = $.const(maintain);
    $.for(maintainFn(key, held, next, patch), ($, op, entry) => {
      $(emit(variant(index.name, entry), variant(index.name, op)));
    });
  });
}

/**
 * A summary's part of one row a write changes: what the row moves of its totals
 * ({@link summaryMoves}), summed in the summary's table ({@link summedMoves}),
 * since many rows move one total.
 *
 * @remarks
 * In a composite record a total is kept for each source, and a table is of one
 * source's rows: what it holds is given where another's begin. Rows are gone over
 * in key order, so a source's come together.
 */
function summedRow(index: RecordIndexDef, types: DictWrite, most?: bigint) {
  const { keyType, valueType, rows, emitType, tablesType, tagOf } = types;
  const inputs = [keyType, OptionType(valueType), OptionType(valueType), OptionType(rows.patchType), emitType, tablesType] as const;
  const tableType = summaryTableType(index);
  const moves = summaryMoves(index, keyType, valueType, rows.patchType);
  const sum = summedMoves(index, types, most);
  if (tagOf === undefined) {
    return East.function([...inputs], NullType, ($, key, held, next, patch, emit, tables) => {
      const movesOf = $.const(moves);
      const sumFn = $.const(sum);
      $(sumFn(East.field(tables, index.name, tableType), movesOf(key, held, next, patch), emit));
    });
  }
  const give = givenTable(index, types);
  return East.function([...inputs], NullType, ($, key, held, next, patch, emit, tables) => {
    const movesOf = $.const(moves);
    const sumFn = $.const(sum);
    const giveFn = $.const(give);
    const sourceOf = $.const(tagOf);
    const table = $.const(East.field(tables, index.name, tableType));
    const source = $.const(sourceOf(key as never));
    $.if(table.source.get().notEqual(source), ($) => {
      $(giveFn(table, emit));
      $(table.source.update(source));
    });
    $(sumFn(table, movesOf(key, held, next, patch), emit));
  });
}

/**
 * The most totals of one summary a program with a function before it sums at
 * once, but for what one row moves. Where a write moves more, it gives them a
 * table at a time, and its output's merge makes one of what was given of each.
 */
const TOTALS_HELD = 16_384n;

/**
 * How many moves of each of its totals, one with another, make a table worth
 * having filled. To sum a move costs most of what giving it costs, so a table
 * that made few of its moves one cost more than it saved.
 */
const MOVES_A_TOTAL = 4n;

/** How many tables' worth of moves are given as they come after a table that was not worth it, before the next: later rows may share what those did not. */
const TABLES_UNSUMMED = 32n;

/**
 * Sums what a row moves of a summary's totals in its table: `(Table, Moves, Emit)
 * → Null`.
 *
 * @remarks
 * Given `most`, a table that has come to hold more totals than that is given and
 * begun again; or, where it made few of its moves one ({@link MOVES_A_TOTAL}),
 * what the next rows move is given as it comes first ({@link TABLES_UNSUMMED}). A
 * total may so be given again, which only an output whose kind names the merge
 * that sums them takes (e3-core's `deltaMerge`), as that of a program with a
 * function before it does.
 */
function summedMoves(index: RecordIndexDef, types: SummariesWrite, most?: bigint) {
  const inputs = [summaryTableType(index), summaryMovesType(index), types.emitType] as const;
  if (most === undefined) {
    return East.function([...inputs], NullType, ($, table, moved, _emit) => {
      const added = $.const(PROGRAM_FNS.addedTotals);
      $(table.sums.unionInPlace(moved, (_$, was, part) => added(was, part)));
    });
  }
  const give = givenTotals(index, types);
  const giveTable = givenTable(index, types);
  return East.function([...inputs], NullType, ($, table, moved, emit) => {
    const added = $.const(PROGRAM_FNS.addedTotals);
    const giveFn = $.const(give);
    const giveTableFn = $.const(giveTable);
    const unsummed = $.const(table.unsummed.get());
    $.if(unsummed.greater(0n), ($) => {
      $(table.unsummed.update(unsummed.subtract(moved.size())));
      $(giveFn(table.source.get(), moved, emit));
      $.return(null);
    });
    $(table.sums.unionInPlace(moved, (_$, was, part) => added(was, part)));
    $(table.summed.update(table.summed.get().add(moved.size())));
    $.if(table.sums.size().greater(most), ($) => {
      $.if(table.summed.get().less(most * MOVES_A_TOTAL), ($) => {
        const until = $.const(most * TABLES_UNSUMMED);
        $(table.unsummed.update(until));
      });
      $(giveTableFn(table, emit));
    });
  });
}

/** Gives what rows of a source moved of a summary's totals: `(String, Moves, Emit) → Null`, each an `add` of its entry, but for one that comes to nothing. */
function givenTotals(index: RecordIndexDef, { emitType, isComposite }: SummariesWrite) {
  const inputs = [StringType, summaryMovesType(index), emitType] as const;
  if (isComposite) {
    return East.function([...inputs], NullType, ($, source, moved, emit) => {
      $.for(moved, ($, change, ik) => {
        $.if(change.count.notEqual(0n).or(() => change.ms.notEqual(0n)), ($) => {
          $(emit(variant(index.name, { ik, k: source }), variant(index.name, variant('add', change))));
        });
      });
    });
  }
  return East.function([...inputs], NullType, ($, _source, moved, emit) => {
    $.for(moved, ($, change, ik) => {
      $.if(change.count.notEqual(0n).or(() => change.ms.notEqual(0n)), ($) => {
        $(emit(variant(index.name, { ik, k: null }), variant(index.name, variant('add', change))));
      });
    });
  });
}

/** Gives what a summary's table holds, and empties it: `(Table, Emit) → Null`. */
function givenTable(index: RecordIndexDef, types: SummariesWrite) {
  const tableType = summaryTableType(index);
  const give = givenTotals(index, types);
  return East.function([tableType, types.emitType], NullType, ($, table, emit) => {
    const giveFn = $.const(give);
    const zero = $.const(0n);
    $(giveFn(table.source.get(), table.sums, emit));
    $(table.sums.clear());
    $(table.summed.update(zero));
  });
}

/**
 * The program a runner calls, from the walk over a write's rows: `(A, B, Emit)
 * → Null` from `(A, B, Emit, Tables) → Null`, which emits each row's ops as it
 * reaches the row and sums what the row moves of each summary's totals in that
 * summary's table ({@link summedRow}). What a table still holds is given once the
 * walk has ended.
 */
function withTables<B extends EastType>(
  a: EastType, b: B, walk: FunctionExpr<[EastType, B, EastType, EastType], NullType>, indexes: readonly RecordIndexDef[], types: SummariesWrite,
): FunctionExpr<[EastType, B, EastType], NullType>;
function withTables(
  a: EastType, b: EastType, walk: FunctionExpr<[EastType, EastType, EastType, EastType], NullType>, indexes: readonly RecordIndexDef[], types: SummariesWrite,
): FunctionExpr<[EastType, EastType, EastType], NullType> {
  const { emitType, tablesType } = types;
  const summaries = indexes.filter(summed);
  const begun = Object.fromEntries(summaries.map(({ name }) => [name, { sums: new Map(), source: ref(''), summed: ref(0n), unsummed: ref(0n) }]));
  const left = summaries.map((index) => {
    const tableType = summaryTableType(index);
    const give = givenTable(index, types);
    return East.function([tablesType, emitType], NullType, ($, tables, emit) => {
      const giveFn = $.const(give);
      $(giveFn(East.field(tables, index.name, tableType), emit));
    });
  });
  return East.function([a, b, emitType], NullType, ($, first, second, emit) => {
    const walkFn = $.const(walk);
    const leftIn = $.const(left, ArrayType(FunctionType([tablesType, emitType], NullType)));
    const tables = $.let(begun, tablesType);
    $(walkFn(first, second, emit, tables));
    $.for(leftIn, ($, give) => {
      $(give(tables, emit));
    });
  });
}

/** The delta of a write whose record has no indexes, once its ops are known: `(State, Ops, Emit, Tables) → Null`, each op under its key. */
function primaryApply(stateType: EastType, opsType: DictType<EastType, EastType>, { emitType, tablesType }: SummariesWrite) {
  return East.function([stateType, opsType, emitType, tablesType], NullType, ($, _state, ops, emit, _tables) => {
    $.for(ops, ($, op, key) => {
      $(emit(variant('primary', key), variant('primary', op)));
    });
  });
}

/**
 * The delta of a Dict record's write, once its ops are known: `(State, Ops,
 * Emit, Tables) → Null`, each op under its key and, where the record has indexes,
 * each index's changes for the row it touches, a row at a time in key order.
 *
 * @remarks
 * The first stale row ends the write: it is emitted as the delta's conflict,
 * with neither its op nor any index's. The ops of the rows before it may have
 * been emitted by then. They are never applied, since a delta that holds a
 * conflict is refused for it before any of it is.
 */
function dictApply(indexes: readonly RecordIndexDef[], types: DictWrite) {
  const { stateType, opsType, emitType, tablesType, changesType } = types;
  if (indexes.length === 0) return primaryApply(stateType, opsType, types);
  const step = indexedRowStep(types);
  const own = indexes.map((index) => indexChange(index, types));
  return East.function([stateType, opsType, emitType, tablesType], NullType, ($, state, ops, emit, tables) => {
    const stepFn = $.const(step);
    const changes = $.const(own, changesType);
    $.for(ops, ($, op, key) => {
      $.match(stepFn(key, state.tryGet(key), op, changes, emit, tables), {
        none: () => {},
        some: ($, stale) => {
          $(emit(variant(DELTA_CONFLICT, stale), variant(DELTA_CONFLICT, null)));
          $.return(null);
        },
      });
    });
  });
}

/**
 * What a row's writes come to, and the one made after them, as one: `(K,
 * Option<V>, Write, Write) → Option<Write>`, given the row the record holds.
 *
 * @remarks
 * A `set` takes the place of what came before it, an `update` after a `set`
 * changes the row set, and an `update` after another composes with it. A row
 * the body set itself and deletes again was never the record's, so nothing is
 * left of it.
 *
 * An `update` of a row the body deleted fails the mutation, as does one whose
 * patch does not fit what the body had made of the row: the row it set, or, as
 * far as two patches tell, its update before. So the writes are taken one at a
 * time, in the order made: two updates made one before the `set` they follow
 * would lose what the second was made against.
 */
function foldedWrite(types: DictWrite) {
  const { keyType, valueType, rows } = types;
  const writeType = rowWriteType(valueType, rows);
  return East.function([keyType, OptionType(valueType), writeType, writeType], OptionType(writeType), ($, key, held, made, write) => {
    const apply = $.const(rows.apply);
    const compose = $.const(rows.compose);
    const now = $.let(some(write), OptionType(writeType));
    $.match(write, {
      set: () => {},
      delete: ($) => {
        $.if(held.hasTag('none').and(() => made.hasTag('set')), ($) => {
          $.assign(now, none);
        });
      },
      update: ($, patch) => {
        $.if(made.hasTag('delete'), ($) => {
          $.error(East.str`update of ${East.print(key)}, which this mutation already deleted`);
        });
        $.try(($) => {
          $.match(made, {
            set: ($, value) => {
              $.assign(now, some(variant('set', apply(value, patch))));
            },
            update: ($, first) => {
              $.assign(now, some(variant('update', compose(first, patch))));
            },
            delete: () => {},
          });
        }).catch(($, why) => {
          $.error(East.str`update of ${East.print(key)}, whose patch does not fit what this mutation had made of the row: ${why}`);
        });
      },
    });
    return now;
  });
}

/**
 * A row's end: `(K, Option<V>, Option<Write>, IndexChanges, Emit, Tables) →
 * Option<String>`, what the body's writes of it come to, resolved against the
 * row the record holds and written out by `step`; or why it is stale.
 *
 * @remarks
 * Here a `set` becomes an insert or an update, which is a fact about the
 * record, and here a `delete` or an `update` of a key the record does not hold
 * is found, named as an apply would name it, rather than reaching the apply as
 * an op that cannot be represented. A `set` of what the record already holds
 * changed nothing, and a delta says what changed: an op for it would re-cut the
 * segment to the bytes it already has and count itself in the history.
 */
function settledRow(types: DictWrite, step: ReturnType<typeof indexedRowStep>) {
  const { keyType, valueType, rows, changesType, emitType, tablesType } = types;
  const writeType = rowWriteType(valueType, rows);
  const inputs = [keyType, OptionType(valueType), OptionType(writeType), changesType, emitType, tablesType] as const;
  return East.function([...inputs], OptionType(StringType), ($, key, held, made, changes, emit, tables) => {
    const diff = $.const(rows.diff);
    const stepFn = $.const(step);
    $.match(made, {
      none: () => {},
      some: ($, write) => {
        $.match(write, {
          set: ($, value) => {
            $.match(held, {
              some: ($, prior) => {
                $.if(East.notEqual<EastType>(prior, value), ($) => {
                  $.return(stepFn(key, held, variant('update', diff(prior, value)), changes, emit, tables));
                });
              },
              none: ($) => {
                $.return(stepFn(key, held, variant('insert', value), changes, emit, tables));
              },
            });
          },
          delete: ($) => {
            $.match(held, {
              some: ($, prior) => {
                $.return(stepFn(key, held, variant('delete', prior), changes, emit, tables));
              },
              none: ($) => {
                $.return(some(East.str`delete of ${East.print(key)}, which the record does not hold`));
              },
            });
          },
          update: ($, patch) => {
            $.match(held, {
              some: ($) => {
                $.return(stepFn(key, held, variant('update', patch), changes, emit, tables));
              },
              none: ($) => {
                $.return(some(East.str`update of ${East.print(key)}, which the record does not hold`));
              },
            });
          },
        });
      },
    });
    return none;
  });
}

/**
 * The function an `edit` runs before its program: `(State, Args, Emit) → Null`,
 * the author's body run against a capability that emits each write as the body
 * makes it, under its row and how many came before it.
 *
 * @remarks
 * A row is taken as it is when it is handed over: the runner writes an entry as
 * it is emitted.
 */
function editWrites(fn: IndexFunction, argTypes: readonly EastType[], types: DictWrite) {
  const { keyType, valueType, stateType, rows, solutionCases } = types;
  const capKeyType: EastType = solutionCases !== undefined ? VariantType(solutionCases) : keyType;
  // The capability, typed as the ops are: its `update` takes the row's patch, checked to be East's own.
  const editType = StructType({
    set: FunctionType([capKeyType, valueType], NullType),
    delete: FunctionType([capKeyType], NullType),
    update: FunctionType([capKeyType, rows.patchType], NullType),
  });
  const declared: EastType = DictType(capKeyType, valueType);
  if (!sameEastType(editType, editTypeOf(declared))) {
    throw new Error(`an edit's capability over ${printType(declared)} is not ${printType(editTypeOf(declared))}`);
  }
  const widenKeyFn = solutionCases !== undefined
    ? (() => {
      const branches = Object.fromEntries(
        Object.keys(solutionCases).map((name) => [
          name,
          (b: BlockBuilder<OptionType<EastType>>, id: Expr) => {
            b.return(some(East.value(variant(name, id) as never, keyType)));
          },
        ]),
      );
      const widenOpt = East.function([capKeyType], OptionType(keyType), ($, k) => {
        $.match(k as never, branches as never);
        return none;
      });
      return East.function([capKeyType], keyType, ($, solKey) => {
        const widen = $.const(widenOpt);
        return widen(solKey).unwrap();
      });
    })()
    : East.function([capKeyType], keyType, (_$, key) => key);
  const writesType = rowWritesType(keyType, valueType, rows);
  const writeEmitType = FunctionType([writesType.key, writesType.value], NullType);
  const argsType = argumentsType(argTypes);
  const body = callWithArguments(fn, stateType, argTypes, [editType], NullType);
  return East.function([stateType, argsType, writeEmitType], NullType, ($, state, args, emit) => {
    const run = $.const(body);
    const widen = $.const(widenKeyFn);
    const n = $.let(0n);
    const write = $.const(East.function([keyType, writesType.value], NullType, ($, row, more) => {
      $(emit({ row, n }, more));
      $.assign(n, n.add(1n));
    }));
    const capability = $.const({
      set: East.function([capKeyType, valueType], NullType, ($, key, value) => {
        $(write(widen(key), variant('set', value)));
      }),
      delete: East.function([capKeyType], NullType, ($, key) => {
        $(write(widen(key), variant('delete', null)));
      }),
      update: East.function([capKeyType, rows.patchType], NullType, ($, key, patch) => {
        $(write(widen(key), variant('update', patch)));
      }),
    }, editType);
    $(run(state, args, capability));
  });
}

/**
 * What an `edit`'s program does: `(Writes, State, Emit, Tables) → Null`, over
 * what the body wrote ({@link editWrites}), a row at a time in key order: the
 * writes of a row made one as they come ({@link foldedWrite}), and what that
 * changes of the record and of each index written out at the row's end
 * ({@link settledRow}).
 *
 * @remarks
 * The first stale row is emitted as the delta's conflict, and nothing after it:
 * a delta that holds a conflict is refused for it before any of it is applied,
 * whatever was emitted before. The writes of the rows after it are still made
 * one, so a mutation that must fail does, whichever of its rows is stale.
 */
function editDelta(indexes: readonly RecordIndexDef[], types: DictWrite) {
  const { keyType, valueType, stateType, rows, changesType, emitType, tablesType } = types;
  const writesType = rowWritesType(keyType, valueType, rows);
  const folded = foldedWrite(types);
  const settled = settledRow(types, rowStep(types, indexes));
  const own = indexes.map((index) => indexChange(index, types, TOTALS_HELD));
  return East.function([writesType, stateType, emitType, tablesType], NullType, ($, writes, state, emit, tables) => {
    const fold = $.const(folded);
    const settle = $.const(settled);
    const changes = $.const(own, changesType);
    // The row in hand, as the record holds it, and what the body has made of it
    const row = $.let(none, OptionType(keyType));
    const held = $.let(none, OptionType(valueType));
    const made = $.let(none, OptionType(writesType.value));
    const stale = $.let(false);
    const end = $.const(East.function([], NullType, ($) => {
      $.match(row, {
        none: () => {},
        some: ($, key) => {
          $.if(stale.not(), ($) => {
            $.match(settle(key, held, made, changes, emit, tables), {
              none: () => {},
              some: ($, why) => {
                $(emit(variant(DELTA_CONFLICT, why), variant(DELTA_CONFLICT, null)));
                $.assign(stale, true);
              },
            });
          });
        },
      });
    }));
    $.for(writes, ($, write, at) => {
      const of = $.const(some(at.row), OptionType(keyType));
      $.if(East.notEqual(row, of), ($) => {
        $(end());
        $.assign(row, of);
        $.assign(held, state.tryGet(at.row));
        $.assign(made, none);
      });
      $.match(made, {
        none: ($) => {
          $.assign(made, some(write));
        },
        some: ($, before) => {
          $.assign(made, fold(at.row, held, before, write));
        },
      });
    });
    $(end());
  });
}

/**
 * Folds a patch of a Set record into per-key ops: `(State, Patch, verify,
 * Emit) → Ops`, as {@link dictPatchOps} folds a Dict's.
 */
function setPatchOps(keyType: EastType, emitType: DictWrite['emitType']) {
  const stateType = SetType(keyType);
  const patchType = PatchType(stateType);
  const opsType = patchType.cases.patch;
  return East.function([stateType, patchType, BooleanType, emitType], opsType, ($, state, patch, verify, emit) => {
    const ops = $.let(new Map(), opsType);
    $.match(patch, {
      unchanged: () => {},
      patch: ($, entries) => {
        $.assign(ops, entries);
      },
      replace: ($, whole) => {
        $.if(verify.and(() => East.notEqual<EastType>(whole.before, state)), ($) => {
          $(emit(variant(DELTA_CONFLICT, 'the patch replaces a state the record no longer holds'), variant(DELTA_CONFLICT, null)));
          $.return(ops);
        });
        $.for(state, ($, key) => {
          $.if(whole.after.has(key).not(), ($) => {
            $(ops.insertOrUpdate(key, variant('delete', null)));
          });
        });
        $.for(whole.after, ($, key) => {
          $.if(state.has(key).not(), ($) => {
            $(ops.insertOrUpdate(key, variant('insert', null)));
          });
        });
      },
    });
    return ops;
  });
}

/** What a write's program is built from, whatever its record's collection: its types, and its steps. */
interface WriteSteps {
  readonly stateType: EastType;
  /** The state's patch type, as a client's patch arrives. */
  readonly patchType: EastType;
  /** The per-key ops a write's delta carries for its record's own collection. */
  readonly opsType: EastType;
  /** What the delta is emitted by, and its summaries' totals given by. */
  readonly delta: SummariesWrite;
  /** `(before, after) → the patch between two states` */
  readonly diff: FunctionExpr<[EastType, EastType], EastType>;
  /** `(State, Patch, verify, Emit) → Ops` */
  readonly patchOps: FunctionExpr<[EastType, EastType, BooleanType, EastType], EastType>;
  /** `(State, Ops, Emit, Tables) → Null`: the delta, once the ops are known. */
  readonly apply: FunctionExpr<[EastType, EastType, EastType, EastType], NullType>;
}

/** A Dict record's write steps. */
function dictSteps(types: DictWrite, indexes: readonly RecordIndexDef[]): WriteSteps {
  const { diff } = East.patchesFor(types.stateType);
  return {
    stateType: types.stateType,
    patchType: types.patchType,
    opsType: types.opsType,
    delta: types,
    diff,
    patchOps: dictPatchOps(types),
    apply: dictApply(indexes, types),
  };
}

/** A Set record's write steps: it is indexed by nothing, so its delta is its own ops. */
function setSteps(keyType: EastType): WriteSteps {
  const stateType = SetType(keyType);
  const patchType = PatchType(stateType);
  const opsType = patchType.cases.patch;
  const delta = { emitType: deltaEmitType(stateType, []), tablesType: summaryTablesType([]), isComposite: false };
  const { diff } = East.patchesFor(stateType);
  return {
    stateType,
    patchType,
    opsType,
    delta,
    diff,
    patchOps: setPatchOps(keyType, delta.emitType),
    apply: primaryApply(stateType, opsType, delta),
  };
}

/** A mutation's body; a `patch` mutation has none. */
function bodyOf(mut: MutationDef): IndexFunction {
  if (mut.fn === undefined) throw new Error(`e3 mutation '${mut.name}' has no body to build its program from`);
  return mut.fn;
}

/**
 * A reducer's ops: `(State, Args, Emit) → Ops`, the per-key ops a diff of the
 * whole new state it returns gives — the diff's `before` is the state, so it
 * needs no check.
 */
function reduceOps(fn: IndexFunction, argTypes: readonly EastType[], steps: WriteSteps) {
  const { stateType, opsType, delta: { emitType }, diff, patchOps } = steps;
  const reduce = callWithArguments(fn, stateType, argTypes, [], stateType);
  const argsType = argumentsType(argTypes);
  return East.function([stateType, argsType, emitType], opsType, ($, state, args, emit) => {
    const reduceFn = $.const(reduce);
    const diffFn = $.const(diff);
    const opsOf = $.const(patchOps);
    const next = $.let(reduceFn(state, args));
    return opsOf(state, diffFn(state, next), false, emit);
  });
}

/**
 * The program every write form runs: `(State, …Args | Patch, Emit) => Null`.
 *
 * @remarks
 * One program, three forms, one output — the mutation delta, emitted entry by
 * entry as it is computed, in any order: the runner writes a `dict` output
 * through its RunSorter, which sorts it. e3 stores the delta as segments and
 * applies it one target segment at a time; it never evaluates the author's
 * East itself, which is what keeps one rule for where user code runs and gives
 * the three runtimes something to agree on byte for byte.
 *
 * The three forms differ only in how the per-key ops are reached — a diff of
 * the reducer's result, the writes of an `edit` body, or the client's own patch
 * — after which the rest is shared: a row at a time in key order, its op
 * emitted under its key, and each index asked what the row's entries were and
 * what they become, but for one that reads none of what the row's patch changes
 * ({@link indexChange}).
 *
 * An `edit` runs its body before its program: the body emits its writes as it
 * makes them ({@link editWrites}), and the program goes over them
 * ({@link editDelta}). So it holds one row of the record however many it
 * changes. A `patch` holds the patch, which is the client's, and a reducer the
 * state it returns.
 *
 * A write the state moved under — a patch whose `before` the record no longer
 * holds, an update of a row that no longer matches, a delete or update of a
 * key the record does not hold — is emitted as a {@link DELTA_CONFLICT} entry
 * naming it, which sorts first, rather than failing the program: a caller
 * resubmits a conflict and gives up on a failure.
 *
 * @param rec - the record, carrying its indexes
 * @param mut - the mutation declaration
 * @returns the program, and an `edit`'s body before it
 * @throws {Error} When the record's collection has no keyed delta, an `edit`
 *   mutation writes a Set, or an `edit` / `reduce` mutation has no body.
 */
export function buildMutationProgram(rec: RecordDef, mut: MutationDef): GeneratedProgram {
  const recordType: EastType = rec.type;
  if (recordType.type !== 'Dict' && recordType.type !== 'Set') {
    throw new Error(
      `e3.record '${rec.name}': mutation.${mut.form} '${mut.name}' writes a delta, ` +
      `which addresses a Dict or a Set by key, and the record holds ${recordType.type}.`);
  }
  // A Set record is indexed by nothing, and written by a patch or a reducer: an edit writes a Dict.
  if (recordType.type === 'Set' && mut.form === 'edit') {
    throw new Error(`e3.record '${rec.name}': mutation.edit '${mut.name}' writes a Dict record, and the record holds a Set`);
  }
  if (mut.form !== 'patch') bodyOf(mut);
  return mut.form === 'edit' ? editProgram(rec, mut) : { program: locationFree(() => writeProgram(rec, mut)), before: [] };
}

/** A record's indexes as they are built ({@link builtIndex}), in the order of their names. */
function builtIndexes(rec: RecordDef): RecordIndexDef[] {
  return Object.values(rec.indexes)
    .map((index) => builtIndex(rec, index))
    .sort((a, b) => compareString(a.name, b.name));
}

/** The types a mutation of a Dict record is built over: a composite record's refuse a write of its external sources. */
function mutationWrite(rec: RecordDef, indexes: readonly RecordIndexDef[]): DictWrite {
  const { keyType, valueType } = dictEntry(rec.type, `a mutation of record '${rec.name}'`);
  if (rec.sources === undefined || Object.keys(rec.sources).length === 0) return dictWrite(keyType, valueType, indexes);
  const externalSources = Object.entries(rec.sources)
    .filter(([, def]) => def.kind === 'load')
    .map(([name]) => name)
    .sort(compareString);
  const solutionCases: Record<string, EastType> = {};
  for (const [name, def] of Object.entries(rec.sources).sort(([a], [b]) => compareString(a, b))) {
    if (def.kind === 'mutations') solutionCases[name] = def.keyType;
  }
  return dictWrite(keyType, valueType, indexes, { externalSources, solutionCases });
}

/** An `edit`'s program (see {@link buildMutationProgram}): what its body's writes change, and the body before it. */
function editProgram(rec: RecordDef, mut: MutationDef): GeneratedProgram {
  const indexes = builtIndexes(rec);
  const types = withoutLocation(() => mutationWrite(rec, indexes));
  const { keyType, valueType, stateType, rows, emitType } = types;
  const writesType = rowWritesType(keyType, valueType, rows);
  return {
    program: locationFree(() => programOverWrites(
      writesType, stateType, mut.argTypes, emitType, withTables(writesType, stateType, editDelta(indexes, types), indexes, types))),
    before: [{
      program: locationFree(() => programOverArguments(
        stateType, mut.argTypes, FunctionType([writesType.key, writesType.value], NullType), editWrites(bodyOf(mut), mut.argTypes, types))),
    }],
  };
}

/**
 * The program of a `patch` or a reducer (see {@link buildMutationProgram}): its
 * record's steps, its form's ops, and the program the runner calls.
 */
function writeProgram(rec: RecordDef, mut: MutationDef): FunctionExpr<EastType[], NullType> {
  const recordType: EastType = rec.type;
  const indexes = builtIndexes(rec);
  let steps: WriteSteps;
  if (recordType.type === 'Dict') {
    steps = dictSteps(mutationWrite(rec, indexes), indexes);
  } else if (recordType.type === 'Set') {
    steps = setSteps(recordType.key);
  } else {
    throw new Error(`a write addresses a Dict or a Set by key, not ${printType(recordType)}`);
  }
  const { stateType, patchType, delta, patchOps, apply } = steps;
  const { emitType, tablesType } = delta;
  if (mut.form === 'patch') {
    // The client's own, checked against the state it was made from.
    const patched = East.function([stateType, patchType, emitType, tablesType], NullType, ($, state, patch, emit, tables) => {
      const opsOf = $.const(patchOps);
      const applyFn = $.const(apply);
      const ops = $.let(opsOf(state, patch, true, emit));
      $(applyFn(state, ops, emit, tables));
    });
    return withTables(stateType, patchType, patched, indexes, delta);
  }
  const reduced = reduceOps(bodyOf(mut), mut.argTypes, steps);
  const argsType = argumentsType(mut.argTypes);
  const reduce = East.function([stateType, argsType, emitType, tablesType], NullType, ($, state, args, emit, tables) => {
    const opsOf = $.const(reduced);
    const applyFn = $.const(apply);
    const ops = $.let(opsOf(state, args, emit));
    $(applyFn(state, ops, emit, tables));
  });
  return programOverArguments(stateType, mut.argTypes, emitType, withTables(stateType, argsType, reduce, indexes, delta));
}

/**
 * The function a `source.load` runs before its programs: `(delivery, oldSource,
 * emit) → Null`, its body run against a capability that emits each row it sets
 * under its id as it sets it, and `none` for one it deletes.
 */
function loadWrites(source: RecordSourceLoadDef, oldSourceType: EastType, rowType: EastType) {
  const loadEmit = sourceLoadEmitType(source.keyType, rowType);
  const body = functionAt(source.fn, [source.deliveryType, oldSourceType, loadEmit], NullType);
  const writeEmit = FunctionType([source.keyType, OptionType(rowType)], NullType);
  return East.function([source.deliveryType, oldSourceType, writeEmit], NullType, ($, delivery, oldSource, emit) => {
    const run = $.const(body);
    const capability = $.const({
      set: East.function([source.keyType, rowType], NullType, ($, id, row) => {
        $(emit(id, some(row)));
      }),
      delete: East.function([source.keyType], NullType, ($, id) => {
        $(emit(id, none));
      }),
    }, loadEmit);
    $(run(delivery, oldSource, capability));
  });
}

/** What a `source.load`'s body comes to where it writes one id twice: `(Id, Option<Row>, Option<Row>) → Option<Row>`, the later write. */
function lastWrite(source: RecordSourceLoadDef, rowType: EastType) {
  const writeType = OptionType(rowType);
  return East.function([source.keyType, writeType, writeType], writeType, (_$, _id, _earlier, later) => later);
}

/**
 * A load's program as the runner calls it, over what its body gave: `(given,
 * delivery, oldSource, emit) → Null`, of which `over` takes what was given and
 * the rows the source holds, `(given, oldSource, emit) → Null`.
 */
function programOverGiven(
  source: RecordSourceLoadDef, givenType: EastType, oldSourceType: EastType, emitType: EastType, over: FunctionExpr<[EastType, EastType, EastType], NullType>,
): FunctionExpr<[EastType, EastType, EastType, EastType], NullType> {
  return East.function([givenType, source.deliveryType, oldSourceType, emitType], NullType, ($, given, _delivery, oldSource, emit) => {
    const overFn = $.const(over);
    $(overFn(given, oldSource, emit));
  });
}

/**
 * A `source.load`'s program over what its body writes, the body before it: its
 * writes of one id come to the last of them, and `over` takes those and the
 * rows the source holds, `(Dict<Id, Option<Row>>, oldSource, emit) → Null`.
 */
function overWrites(
  source: RecordSourceLoadDef, oldSourceType: EastType, rowType: EastType, emitType: EastType,
  over: () => FunctionExpr<[EastType, EastType, EastType], NullType>,
): GeneratedProgram {
  return {
    program: locationFree(() => programOverGiven(source, DictType(source.keyType, OptionType(rowType)), oldSourceType, emitType, over())),
    before: [{
      program: locationFree(() => loadWrites(source, oldSourceType, rowType)),
      merge: locationFree(() => lastWrite(source, rowType)),
    }],
  };
}

/**
 * Stage 1 primary build program for a composite external load source:
 * `(deliveryPiece, oldSourcePiece, emit) => Null`, emitting `(variant(source, id), row)`
 * directly into the per-source `CollectionManifest`.
 *
 * @remarks
 * A `loadDiff`'s emits each row as its body gives it. A `load`'s goes over the
 * rows the source holds and the ones its body wrote, the body run before it.
 *
 * @param rec - The record
 * @param source - The source
 * @returns The program, and a `load`'s body before it
 */
export function sourceLoadPrimaryProgram(rec: RecordDef, source: RecordSourceLoadDef): GeneratedProgram {
  const { keyType: compositeKeyType, valueType: rowType } = dictEntry(rec.type, `composite source '${rec.name}.${source.name}'`);
  if (source.mode === 'replace') return { program: locationFree(() => deliveredRows(source, compositeKeyType, rowType)), before: [] };
  const oldSourceType = DictType(compositeKeyType, rowType);
  return overWrites(source, oldSourceType, rowType, FunctionType([compositeKeyType, rowType], NullType), () => rewrittenRows(source, compositeKeyType, rowType));
}

/** The rows of a `loadDiff`'s source, from its delivery alone: `(delivery, _oldSource, emit) → Null`. */
function deliveredRows(source: RecordSourceLoadDef, compositeKeyType: EastType, rowType: EastType) {
  const oldSourceType = DictType(compositeKeyType, rowType);
  const outEmitType = FunctionType([compositeKeyType, rowType], NullType);
  const body = functionAt(source.fn, [source.deliveryType, FunctionType([source.keyType, rowType], NullType)], NullType);
  return East.function([source.deliveryType, oldSourceType, outEmitType], NullType, ($, delivery, _oldSource, emit) => {
    const run = $.const(body);
    const wrappedEmit = $.const(East.function([source.keyType, rowType], NullType, ($, id, row) => {
      $(emit(East.value(variant(source.name, id) as never, compositeKeyType), row));
    }));
    $(run(delivery, wrappedEmit));
  });
}

/** The rows a `load` leaves its source: `(Writes, oldSource, emit) → Null`, over what its body wrote ({@link loadWrites}). */
function rewrittenRows(source: RecordSourceLoadDef, compositeKeyType: EastType, rowType: EastType) {
  const oldSourceType = DictType(compositeKeyType, rowType);
  const outEmitType = FunctionType([compositeKeyType, rowType], NullType);
  const srcName = source.name;
  const extractKey = extractSourceKeyFn(compositeKeyType as VariantType<Record<string, EastType>>, srcName, source.keyType);
  return East.function([DictType(source.keyType, OptionType(rowType)), oldSourceType, outEmitType], NullType, ($, written, oldSource, emit) => {
    const extract = $.const(extractKey);
    // The rows the load does not write, and then those it does.
    $.for(oldSource, ($, row, compositeKey) => {
      $.match(extract(compositeKey as never), {
        some: ($, id) => {
          $.if(written.has(id).not(), ($) => {
            $(emit(compositeKey, row));
          });
        },
        none: () => {},
      });
    });
    $.for(written, ($, next, id) => {
      $.match(next, {
        some: ($, row) => {
          $(emit(East.value(variant(srcName, id) as never, compositeKeyType), row));
        },
        none: () => {},
      });
    });
  });
}

/**
 * One row a load writes: `(K, Option<V>, Option<V>, IndexChanges, Emit, Tables) →
 * Null`, the row under a key before the load and after it, written out as an
 * `edit` that set it, or deleted it, writes it ({@link settledRow}).
 *
 * @remarks
 * A load reads the row it changes, where a write is checked against it: no op
 * here can conflict. And one that takes away a row its source does not hold
 * changes nothing, where an `edit`'s is stale.
 */
function loadedRow(types: DictWrite, indexes: readonly RecordIndexDef[]) {
  const { keyType, valueType, changesType, emitType, tablesType } = types;
  const inputs = [keyType, OptionType(valueType), OptionType(valueType), changesType, emitType, tablesType] as const;
  const settled = settledRow(types, rowStep(types, indexes));
  return East.function([...inputs], NullType, ($, key, held, next, changes, emit, tables) => {
    const settle = $.const(settled);
    $.match(next, {
      some: ($, row) => {
        $(settle(key, held, some(variant('set', row)), changes, emit, tables));
      },
      none: ($) => {
        $.if(held.hasTag('some'), ($) => {
          $(settle(key, held, some(variant('delete', null)), changes, emit, tables));
        });
      },
    });
  });
}

/**
 * The program that emits what a composite external source's load changes:
 * `(given, delivery, oldSource, emit) => Null`, the composite delta a record's
 * Save emits, of the source's rows and of every index of them.
 *
 * @remarks
 * It goes over the rows the load's body gave, the body run before it, each
 * beside the row held. A `loadDiff` reads every row the source holds, to find
 * those the delivery leaves out; a `load` reads the rows its body asks for and
 * those it writes, so it costs what it changes.
 *
 * @param rec - The record
 * @param source - The source
 * @returns The program, and the load's body before it
 */
export function sourceLoadDeltaProgram(rec: RecordDef, source: RecordSourceLoadDef): GeneratedProgram {
  const { keyType: compositeKeyType, valueType: rowType } = dictEntry(rec.type, `composite source '${rec.name}.${source.name}'`);
  const indexes = builtIndexes(rec);
  // A load writes its own source: nothing it changes is refused as an external source's
  const types = withoutLocation(() => dictWrite(compositeKeyType, rowType, indexes, { externalSources: [] }));
  const { stateType: oldSourceType, emitType } = types;
  if (source.mode === 'replace') {
    const rowsType = DictType(source.keyType, rowType);
    return {
      program: locationFree(() => programOverGiven(source, rowsType, oldSourceType, emitType,
        withTables(rowsType, oldSourceType, diffChanges(source, indexes, types), indexes, types))),
      before: [{ program: locationFree(() => diffRows(source, oldSourceType, rowType)) }],
    };
  }
  const writesType = DictType(source.keyType, OptionType(rowType));
  return overWrites(source, oldSourceType, rowType, emitType,
    () => withTables(writesType, oldSourceType, loadChanges(source, indexes, types), indexes, types));
}

/** The function a `loadDiff` made by its changes runs before its program: `(delivery, _oldSource, emit) → Null`, its body, whose emit is the function's. An id it gives twice is refused, as what it writes anew is. */
function diffRows(source: RecordSourceLoadDef, oldSourceType: EastType, rowType: EastType) {
  const rowEmit = FunctionType([source.keyType, rowType], NullType);
  const body = functionAt(source.fn, [source.deliveryType, rowEmit], NullType);
  return East.function([source.deliveryType, oldSourceType, rowEmit], NullType, ($, delivery, _oldSource, emit) => {
    const run = $.const(body);
    $(run(delivery, emit));
  });
}

/** What a `loadDiff` changes: `(Dict<Id, Row>, oldSource, Emit, Tables) → Null`, over the rows its body gave: the rows held that are not among them go, and each of them is compared with the row held. */
function diffChanges(source: RecordSourceLoadDef, indexes: readonly RecordIndexDef[], types: DictWrite) {
  const { keyType: compositeKeyType, valueType: rowType, stateType: oldSourceType, changesType, emitType, tablesType } = types;
  const change = loadedRow(types, indexes);
  const own = indexes.map((index) => indexChange(index, types, TOTALS_HELD));
  const variantCompositeKey = compositeKeyType as VariantType<Record<string, EastType>>;
  const extractKey = extractSourceKeyFn(variantCompositeKey, source.name, source.keyType);
  const wrapKey = wrapSourceKeyFn(variantCompositeKey, source.name, source.keyType);
  return East.function([DictType(source.keyType, rowType), oldSourceType, emitType, tablesType], NullType, ($, rows, oldSource, emit, tables) => {
    const extract = $.const(extractKey);
    const tagKey = $.const(wrapKey);
    const changed = $.const(change);
    const changes = $.const(own, changesType);
    $.for(oldSource, ($, oldRow, compositeKey) => {
      $.match(extract(compositeKey as never), {
        some: ($, id) => {
          $.if(rows.has(id).not(), ($) => {
            $(changed(compositeKey, some(oldRow), none, changes, emit, tables));
          });
        },
        none: () => {},
      });
    });
    $.for(rows, ($, row, id) => {
      const cKey = $.const(tagKey(id));
      $(changed(cKey, oldSource.tryGet(cKey), some(row), changes, emit, tables));
    });
  });
}

/** What a `load` changes: `(Dict<Id, Option<Row>>, oldSource, Emit, Tables) → Null`, over what its body wrote ({@link loadWrites}), each row beside the one held. */
function loadChanges(source: RecordSourceLoadDef, indexes: readonly RecordIndexDef[], types: DictWrite) {
  const { keyType: compositeKeyType, valueType: rowType, stateType: oldSourceType, changesType, emitType, tablesType } = types;
  const change = loadedRow(types, indexes);
  const own = indexes.map((index) => indexChange(index, types, TOTALS_HELD));
  const wrapKey = wrapSourceKeyFn(compositeKeyType as VariantType<Record<string, EastType>>, source.name, source.keyType);
  return East.function([DictType(source.keyType, OptionType(rowType)), oldSourceType, emitType, tablesType], NullType, ($, writes, oldSource, emit, tables) => {
    const tagKey = $.const(wrapKey);
    const changed = $.const(change);
    const changes = $.const(own, changesType);
    $.for(writes, ($, next, id) => {
      const cKey = $.const(tagKey(id));
      $(changed(cKey, oldSource.tryGet(cKey), next, changes, emit, tables));
    });
  });
}

// ── The functions, each built the first time it is read ──────────────────────

/** Largest and smallest signed 64-bit East Integers. */
const INTEGER_MAX = (1n << 63n) - 1n;
const INTEGER_MIN = -(1n << 63n);

/**
 * A summary's write's East functions, each built the first time it is read,
 * with no location captured ({@link lazyBuilds}, #1466): importing the SDK
 * builds none of them.
 */
export const PROGRAM_FNS = lazyBuilds({
  /** `(a, b) → a + b`: two signed changes to one key's totals, guarded against 64-bit Integer wraparound. */
  get addedTotals() {
    return East.function([RecordSummaryTotalsType, RecordSummaryTotalsType], RecordSummaryTotalsType, ($, a, b) => {
      const max = $.const(INTEGER_MAX);
      const min = $.const(INTEGER_MIN);
      $.if(
        b.count.greater(0n).and(() => a.count.greater(max.subtract(b.count)))
          .or(() => b.count.less(0n).and(() => a.count.less(min.subtract(b.count))))
          .or(() => b.ms.greater(0n).and(() => a.ms.greater(max.subtract(b.ms))))
          .or(() => b.ms.less(0n).and(() => a.ms.less(min.subtract(b.ms)))),
        ($) => {
          $.error('summary totals delta overflows 64-bit Integer');
        },
      );
      return { count: a.count.add(b.count), ms: a.ms.add(b.ms) };
    });
  },
});
