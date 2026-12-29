/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The East programs a stored change of a record is applied with.
 *
 * A write's delta is applied by the launch that ran its program, as that emits
 * it. One that is stored already is applied by a runner too: a program reads it
 * and emits what the patch after it takes. So a change is read, told apart and
 * written by a runner, and this process reads none. They are built here, from
 * the types of what they read alone, so a package carries none of them:
 *
 * - the **relay** of a delta its program's launch did not apply: each change as
 *   it is;
 * - a load's **merge**: its program gives a summary's changes some rows at a
 *   time, and may run in pieces, so one total is added to more than once, and
 *   the delta holds a key once;
 *
 * and those of a task whose output is one collection changed
 * ({@link PatchProgram}):
 *
 * - a load's **route** to one collection: the delta's changes to that
 *   collection;
 * - what became of a collection between two versions of it, for another that is
 *   to change as it did: of an index's entries ({@link entriesMoved}), and of a
 *   summary's totals ({@link totalsMoved});
 * - what a summary's totals of every source are to change by, where they moved
 *   while a write was made: a delta's changes of it ({@link summaryNet}).
 *
 * Two versions of a source's rows are compared by {@link rowsNotIn}, whose
 * output is a collection of its own: no delta says what a load that writes every
 * row of its source changed.
 *
 * Portable: it reaches nothing of Node.
 *
 * @packageDocumentation
 */

import {
  BooleanType,
  DictType,
  East,
  EastTypeValueType,
  FloatType,
  FunctionType,
  IntegerType,
  NullType,
  OptionType,
  SourceMap,
  StringType,
  StructType,
  VariantType,
  encodeBeast2For,
  dictPatchOpsType,
  encodeEastIR,
  fromEastTypeValue,
  isTypeEqual,
  none,
  printType,
  some,
  toEastTypeValue,
  variant,
  withLocationCapture,
  with_source_map,
  type EastType,
  type EastTypeValue,
  type FunctionExpr,
  type option,
} from '@elaraai/east';
import { RecordSummaryOpType, RecordSummaryTotalsType } from '@elaraai/e3-types';
import { emittedCollectionType } from './execution/programs.js';
import { hashMemo, keptObject } from './memo.js';
import { computeHash } from './objects.js';
import { summaryFold } from './record-fold.js';
import type { StorageBackend } from './storage/interfaces.js';

/** The largest and the smallest Integer: East's addition wraps past either. */
const INTEGER_MAX = (1n << 63n) - 1n;
const INTEGER_MIN = -(1n << 63n);

/** A delta's changes of one collection, and the source they are of. */
export interface DeltaArm {
  /** The collection, as the delta names it: `primary`, or an index. */
  readonly name: string;
  /**
   * What the collection holds, which is where a change's key says its source:
   * `rows`, the record's own, whose key is a case of the source; `entries`, an
   * index's, each under its row's key; `totals`, a summary's, whose change
   * names the source and whose stored key does not.
   */
  readonly holds: 'rows' | 'entries' | 'totals';
  /** The source whose changes they are: one of another source is refused. */
  readonly source: string;
}

/**
 * A program whose output is a change to a collection it is given: what a task
 * runs whose output is its first input changed (`TaskOutputKindType`'s
 * `patch`).
 */
export interface PatchProgram {
  /** `(held, …, emit) → Null`: it is given the collection first, as a task is
   *  its inputs, and does not read it. What it emits is the operations on it,
   *  by key, or, with a fold, what each key's value is folded with. */
  readonly ir: Uint8Array;
  /** How many inputs it is given, the collection the first. */
  readonly inputs: number;
  /** The fold of a summary's totals, or `null` for a collection whose
   *  operations are its own. */
  readonly fold: Uint8Array | null;
}

/** The keys of a collection a program gives operations of. */
export interface KeyBounds {
  /** The first key; none for every key before `to`. */
  readonly from: option<unknown>;
  /** The key after the last; none for every key from `from`. */
  readonly to: option<unknown>;
}

/**
 * A program told which of the collection's keys it is to give operations of:
 * `(held, …, bounds, emit) → Null`. So a collection is changed a range at a
 * time, each by a task of its own, and what a program reads may hold the
 * changes of a neighbouring range too.
 */
export interface RangeProgram extends PatchProgram {
  /**
   * Encodes the program's last input.
   *
   * @param bounds - The keys it gives operations of
   * @returns The value's bytes
   */
  readonly encodeBounds: (bounds: KeyBounds) => Uint8Array;
}

/** The variant a delta's keys are, or its operations: a case a collection. */
type Arms = VariantType<Record<string, EastType>>;
/** An index's key: its own, and whose entry it is. */
type EntryKey = StructType<{ ik: EastType; k: EastType }>;

/** A delta's key and operation types, by the collection they are of. */
function armsOf(deltaType: EastTypeValue): { readonly key: Arms; readonly op: Arms } {
  const delta = fromEastTypeValue(deltaType);
  if (delta.type !== 'Dict' || delta.key.type !== 'Variant' || delta.value.type !== 'Variant') {
    throw new Error(`a record's delta is a Dict keyed by what it changes, not ${printType(delta)}`);
  }
  return { key: delta.key as Arms, op: delta.value as Arms };
}

/** The Dict a program emits, from its IR bundle: one decoder for every program,
 *  so what it finds is kept by the program's hash ({@link keptObject}). */
function emittedDict(program: Uint8Array): EastTypeValue {
  return emittedCollectionType(program, 'dict');
}

/**
 * The type of the Dict a record's program emits, which its IR says: read once
 * for each program, and kept.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param program - The program's hash: a mutation's or a load's by its changes,
 *   which emits a delta; one that writes a source's rows; or an index's build
 * @returns The Dict's type
 */
export function emittedTypeOf(storage: StorageBackend, repo: string, program: string): Promise<EastTypeValue> {
  return keptObject(storage, repo, program, emittedDict);
}

/** A program's IR, built with no source locations: one program a type,
 *  wherever it is built. */
function irOf<I extends EastType[], O extends EastType>(build: () => FunctionExpr<I, O>): Uint8Array {
  return encodeEastIR(with_source_map(new SourceMap(), () => withLocationCapture(false, () => build().toIR())));
}

/** {@link KeyBounds} over a collection's keys, as a program is given them. */
function boundsOf(keyType: EastType) {
  return StructType({ from: OptionType(keyType), to: OptionType(keyType) });
}

/** `(bounds, key) → Boolean`: whether the key is one of the range's. */
function withinBounds(keyType: EastType) {
  return East.function([boundsOf(keyType), keyType], BooleanType, (_$, { from, to }, key) => (
    from.match({ none: () => true, some: (_$, first) => East.lessEqual<EastType>(first, key) })
      .and(() => to.match({ none: () => true, some: (_$, end) => East.less<EastType>(key, end) }))
  ));
}

/** A program's inputs, its fold and how its bounds are encoded, about its IR. */
function rangeProgram(ir: Uint8Array, keyType: EastType, inputs: number, summary: boolean): RangeProgram {
  return {
    ir, inputs, fold: summary ? foldOf(keyType) : null,
    encodeBounds: encodeBeast2For(boundsOf(keyType)) as RangeProgram['encodeBounds'],
  };
}

/** What a route gives of an arm: the collection's own key, value and operation,
 *  and how a change of the arm becomes them. */
interface Giving {
  readonly keyType: EastType;
  readonly valueType: EastType;
  readonly opType: EastType;
  /** Builds `(source, key, op, bounds, emit) → Null`: one change given to
   *  `emit`, where its key is within the bounds. */
  readonly give: () => FunctionExpr<EastType[], NullType>;
}

/** `(own, of) → Null`: refuses a change of a source that is not the load's own. */
function ownOnly() {
  return East.function([StringType, StringType], NullType, ($, own, of) => {
    $.if(own.notEquals(of), ($) => {
      $.error(East.str`cannot mutate external source '${of}'`);
    });
  });
}

/** A summary's changes, given under the key its manifest holds. */
function givingTotals(ik: EastType): Giving {
  const changeKey = StructType({ ik, k: StringType });
  const keyType = StructType({ ik, k: NullType });
  return {
    keyType,
    valueType: RecordSummaryTotalsType,
    opType: RecordSummaryTotalsType,
    give: () => {
      const own = ownOnly();
      const inRange = withinBounds(keyType);
      const emitType = FunctionType([keyType, RecordSummaryTotalsType], NullType);
      return East.function([StringType, changeKey, RecordSummaryOpType, boundsOf(keyType), emitType], NullType, ($, source, key, op, bounds, emit) => {
        const check = $.const(own);
        const within = $.const(inRange);
        const total = $.const({ ik: key.ik, k: null }, keyType);
        const add = $.const(op.unwrap('add'));
        $(check(source, key.k));
        // What adds nothing would have its segment read for nothing
        $.if(within(bounds, total).and(() => add.count.notEquals(0n).or(() => add.ms.notEquals(0n))), ($) => {
          $(emit(total, add));
        });
      }) as unknown as FunctionExpr<EastType[], NullType>;
    },
  };
}

/** The changes of a collection keyed by the record's rows, given as they are:
 *  `sourceOf` builds `(key) → the source it is of`. */
function givingRows(keyType: EastType, opType: EastType, sourceOf: () => FunctionExpr<EastType[], StringType>): Giving {
  // A delete holds the value it takes away (`dictPatchOpsType`)
  const valueType: EastType | undefined = opType.type === 'Variant' ? (opType as Arms).cases.delete : undefined;
  if (valueType === undefined) throw new Error(`a change of a row is one of a Dict's own operations, not ${printType(opType)}`);
  return {
    keyType,
    valueType,
    opType,
    give: () => {
      const own = ownOnly();
      const ofKey = sourceOf();
      const inRange = withinBounds(keyType);
      const emitType = FunctionType([keyType, opType], NullType);
      return East.function([StringType, keyType, opType, boundsOf(keyType), emitType], NullType, ($, source, key, op, bounds, emit) => {
        const check = $.const(own);
        const of = $.const(ofKey);
        const within = $.const(inRange);
        $(check(source, of(key)));
        $.if(within(bounds, key), ($) => {
          $(emit(key, op));
        });
      }) as unknown as FunctionExpr<EastType[], NullType>;
    },
  };
}

/** What a route gives of an arm of these types. */
function givingOf({ name, holds }: DeltaArm, armKey: EastType, armOp: EastType): Giving {
  const refused = (): Error => new Error(`a composite record's delta says whose change of '${name}' it holds by its key, and it is under ${printType(armKey)}`);
  if (holds === 'rows') {
    if (armKey.type !== 'Variant') throw refused();
    const rowKey = armKey as Arms;
    return givingRows(rowKey, armOp, () => East.function([rowKey], StringType, (_$, key) => key.getTag()) as unknown as FunctionExpr<EastType[], StringType>);
  }
  if (armKey.type !== 'Struct') throw refused();
  const { ik, k } = (armKey as EntryKey).fields;
  if (holds === 'totals') {
    if (k?.type !== 'String' || !isTypeEqual(armOp, RecordSummaryOpType)) throw refused();
    return givingTotals(ik);
  }
  if (k?.type !== 'Variant') throw refused();
  const entryKey = StructType({ ik, k: k as Arms });
  return givingRows(entryKey, armOp, () => East.function([entryKey], StringType, (_$, key) => key.k.getTag()) as unknown as FunctionExpr<EastType[], StringType>);
}

/** How many programs of each kind are kept, the least recently used going first. */
const PROGRAMS_KEPT = 64;
const routes = hashMemo<RangeProgram>(PROGRAMS_KEPT);
const merges = hashMemo<{ readonly ir: Uint8Array | null }>(PROGRAMS_KEPT);
const programs = hashMemo<Uint8Array>(PROGRAMS_KEPT);
const encodeType = encodeBeast2For(EastTypeValueType);
const named = (deltaType: EastTypeValue, ...parts: readonly string[]): string => [computeHash(encodeType(deltaType)), ...parts].join('\n');

/** The program kept under a name, built the first time it is asked for. */
function keptProgram(at: string, build: () => Uint8Array): Uint8Array {
  const kept = programs.get(at);
  if (kept !== undefined) return kept;
  const ir = build();
  programs.set(at, ir);
  return ir;
}

/**
 * The relay of a Dict a program emitted: `(stored, emit) → Null`, which emits
 * each entry as it is.
 *
 * @remarks
 * What a launch's program emits is applied by the launch. Where one emitted a
 * delta its launch did not apply, a launch of the relay over the stored delta
 * does, to the same bytes.
 *
 * @param type - The Dict's type, as its manifest names it
 * @returns The program's IR
 * @throws {Error} When it is no Dict's
 *
 * @example
 * ```ts
 * const { typeValue } = await DatasetSegments.open(storage, repo, delta);
 * const program = storedRelay(typeValue);
 * ```
 */
export function storedRelay(type: EastTypeValue): Uint8Array {
  return keptProgram(named(type, 'relay'), () => {
    const stored = fromEastTypeValue(type);
    if (stored.type !== 'Dict') throw new Error(`a launch applies a Dict of changes, not ${printType(stored)}`);
    const { key, value } = stored as DictType<EastType, EastType>;
    return irOf(() => East.function([DictType(key, value), FunctionType([key, value], NullType)], NullType, ($, changes, emit) => {
      $.for(changes, ($, change, at) => {
        $(emit(at, change));
      });
    }));
  });
}

/** `(a, b) → a + b` of two Integers, refusing a sum no Integer holds. */
function integerSum() {
  return East.function([IntegerType, IntegerType], IntegerType, ($, a, b) => {
    const past = $.const(b.greaterThan(0n).and(() => a.greaterThan(East.value(INTEGER_MAX).subtract(b))));
    const under = $.const(b.lessThan(0n).and(() => a.lessThan(East.value(INTEGER_MIN).subtract(b))));
    $.if(past.or(() => under), ($) => {
      $.error('summary totals delta overflows 64-bit Integer');
    });
    return a.add(b);
  });
}

/** `(a, b) → a + b` of two totals, refusing a sum no Integer holds. */
function totalsSum() {
  const sumOf = integerSum();
  return East.function([RecordSummaryTotalsType, RecordSummaryTotalsType], RecordSummaryTotalsType, ($, a, b) => {
    const sum = $.const(sumOf);
    return { count: sum(a.count, b.count), ms: sum(a.ms, b.ms) };
  });
}

/** `(key, change, emit) → Null`: what a summary's total is to change by, given
 *  unless it is nothing, which would have its segment read for nothing. */
function changeGiven(keyType: EastType) {
  const emitType = FunctionType([keyType, RecordSummaryTotalsType], NullType);
  return East.function([keyType, RecordSummaryTotalsType, emitType], NullType, ($, key, change, emit) => {
    $.if(change.count.notEquals(0n).or(() => change.ms.notEquals(0n)), ($) => {
      $(emit(key, change));
    });
  });
}

/** The fold of a summary's totals under a key of this type. */
const foldOf = (keyType: EastType): Uint8Array => summaryFold(toEastTypeValue(keyType));

/**
 * What a composite record's delta adds to one summary's totals of every source:
 * `(totals, delta, emit) → Null`, which emits the net of the sources' changes
 * of each total, under the key the totals hold it by, and nothing of any other
 * collection.
 *
 * @remarks
 * A write's own launch changes those totals as they were when it began. Where
 * another write has changed them since, a task of this over the delta changes
 * them as they are now.
 *
 * A delta is in the order of its keys, and a change of a total is under the
 * total and then its source. So a total's changes are together, and the program
 * holds one total, however many the write moved.
 *
 * @param deltaType - The delta's type, as its manifest names it
 * @param name - The summary
 * @returns The program
 * @throws {Error} When the delta names no such summary
 *
 * @example
 * ```ts
 * const answer = await executePatch(storage, runner, repo, summaryNet(delta.typeValue, 'by_month'), [merged, delta.hash]);
 * ```
 */
export function summaryNet(deltaType: EastTypeValue, name: string): PatchProgram {
  const { key, op } = armsOf(deltaType);
  const armKey: EastType | undefined = key.cases[name];
  const armOp: EastType | undefined = op.cases[name];
  if (armKey?.type !== 'Struct' || armOp === undefined || !isTypeEqual(armOp, RecordSummaryOpType)) {
    throw new Error(`the delta names no summary '${name}': it has ${Object.keys(key.cases).join(', ')}`);
  }
  const { ik } = (armKey as EntryKey).fields;
  const keyType = StructType({ ik, k: NullType });
  const ir = keptProgram(named(deltaType, 'net', name), () => {
    const changeKey = StructType({ ik, k: StringType });
    const emitType = FunctionType([keyType, RecordSummaryTotalsType], NullType);
    // The total being added up, and what its changes so far come to
    const runningType = OptionType(StructType({ ik, change: RecordSummaryTotalsType }));
    return irOf(() => {
      const added = totalsSum();
      const given = changeGiven(keyType);
      // `(running, key, change, emit) → running`: one source's change, added to the total being added up where it is
      // of that total; else that total is given, and the change begins its own
      const taken = East.function([runningType, changeKey, RecordSummaryOpType, emitType], runningType, ($, running, at, change, emit) => {
        const sum = $.const(added);
        const give = $.const(given);
        const more = $.const(change.unwrap('add'));
        $.match(running, {
          some: ($, held) => {
            $.if(East.equal<EastType>(held.ik, at.ik), ($) => {
              $.return(some({ ik: held.ik, change: sum(held.change, more) }));
            });
            $(give({ ik: held.ik, k: null }, held.change, emit));
          },
          none: () => {},
        });
        return some({ ik: at.ik, change: more });
      });
      return East.function([DictType(keyType, RecordSummaryTotalsType), DictType(key, op), emitType], NullType, ($, _totals, delta, emit) => {
        const take = $.const(taken);
        const give = $.const(given);
        const running = $.let(none, runningType);
        $.for(delta, ($, change, at) => {
          $.if(at.hasTag(name), ($) => {
            $.assign(running, take(running, at.unwrap(name) as never, change.unwrap(name) as never, emit));
          });
        });
        $.match(running, {
          some: ($, last) => {
            $(give({ ik: last.ik, k: null }, last.change, emit));
          },
          none: () => {},
        });
      });
    });
  });
  return { ir, inputs: 2, fold: foldOf(keyType) };
}

/**
 * What a summary's totals moved by between two versions of them, added to other
 * totals: `(totals, before, after, bounds, emit) → Null`.
 *
 * @remarks
 * A total only one of the two holds came or went whole. So they may be given as
 * the segments that differ alone: a total of a segment both hold did not move.
 *
 * @param totalsType - The totals' type, as their manifest names it
 * @returns The program
 * @throws {Error} When it is no summary's totals'
 *
 * @example
 * ```ts
 * const program = totalsMoved(held.typeValue);
 * const every = program.encodeBounds({ from: none, to: none });
 * const answer = await executePatch(storage, runner, repo, program, [merged, before, after, every]);
 * ```
 */
export function totalsMoved(totalsType: EastTypeValue): RangeProgram {
  const totals = fromEastTypeValue(totalsType);
  if (totals.type !== 'Dict' || !isTypeEqual(totals.value as EastType, RecordSummaryTotalsType)) {
    throw new Error(`a summary's totals are a Dict of what each comes to, not ${printType(totals)}`);
  }
  const keyType = totals.key as EastType;
  const ir = keptProgram(named(totalsType, 'moved'), () => {
    const heldType = DictType(keyType, RecordSummaryTotalsType);
    const emitType = FunctionType([keyType, RecordSummaryTotalsType], NullType);
    return irOf(() => {
      const given = changeGiven(keyType);
      const inRange = withinBounds(keyType);
      return East.function([heldType, heldType, heldType, boundsOf(keyType), emitType], NullType, ($, _totals, before, after, bounds, emit) => {
        const give = $.const(given);
        const within = $.const(inRange);
        const nothing = $.const({ count: 0n, ms: 0n }, RecordSummaryTotalsType);
        $.for(before, ($, was, at) => {
          $.if(within(bounds, at), ($) => {
            const now = $.const(after.tryGet(at).unwrap('some', () => nothing));
            $(give(at, { count: now.count.subtract(was.count), ms: now.ms.subtract(was.ms) }, emit));
          });
        });
        $.for(after, ($, now, at) => {
          $.if(within(bounds, at).and(() => before.has(at).not()), ($) => {
            $(give(at, now, emit));
          });
        });
      });
    });
  });
  return rangeProgram(ir, keyType, 4, true);
}

/**
 * The types of the lists, sets and dicts a value of a type may hold, each in one
 * place at most; or `null` where two that are equal may be stored as different
 * bytes.
 *
 * @remarks
 * There are two ways they may. beast2 writes a list, set or dict a value holds in
 * a second place as a reference to the first, where one of the same type can be
 * there: so one value that holds a list twice, and another that holds two lists
 * alike, are equal and are other bytes. And it writes a vector or a matrix of
 * Floats as the memory it is, where a NaN is one of many.
 *
 * @param type - The type
 * @param within - The recursive types `type` is part of
 * @returns The types, none for a value that holds none; or `null`
 */
function heldOnce(type: EastType, within: readonly EastType[] = []): EastType[] | null {
  if (within.includes(type)) return [];
  /** Those of each part, where a value holds every part; `null` where two may be one. */
  const beside = (parts: readonly EastType[]): EastType[] | null => {
    const held: EastType[] = [];
    for (const part of parts) {
      const own = heldOnce(part, within);
      if (own === null || own.some((one) => held.some((other) => isTypeEqual(one, other)))) return null;
      held.push(...own);
    }
    return held;
  };
  /** Whether many values of a type may lie side by side: none holds one. */
  const repeats = (of: EastType): boolean => heldOnce(of, within)?.length === 0;
  switch (type.type) {
    case 'Vector':
    case 'Matrix': return isTypeEqual(type.element, FloatType) ? null : [];
    case 'Array': return repeats(type.value) ? [type] : null;
    // A key holds no list, set or dict: it may be a vector, or hold one
    case 'Set': return heldOnce(type.key, within) === null ? null : [type];
    case 'Dict': return heldOnce(type.key, within) !== null && repeats(type.value) ? [type] : null;
    case 'Struct': return beside(Object.values(type.fields));
    case 'Variant': {
      // A value is of one case, so what two of them hold is not held twice
      const cases = Object.values(type.cases).map((of) => heldOnce(of, within));
      return cases.includes(null) ? null : cases.flatMap((held) => held!);
    }
    // One value of it holds others, so each may hold what the next does
    case 'Recursive': return heldOnce(type.node, [...within, type])?.length === 0 ? [] : null;
    case 'Ref':
    case 'Function':
    case 'AsyncFunction': return null;
    default: return [];
  }
}

/**
 * Whether equal values of a type are always stored as the same bytes, wherever
 * each was made ({@link heldOnce}).
 *
 * @param type - The type
 * @returns Whether they are
 * @internal
 */
export function storedAlike(type: EastType): boolean {
  return heldOnce(type) !== null;
}

/**
 * `(a, b) → Boolean`: whether two values are stored as different bytes.
 *
 * @remarks
 * What is made of one row is stored otherwise than what is made of another that
 * is equal, where the two are stored otherwise themselves. A comparison that
 * called them the same would then leave an index other bytes than a build gives
 * it. So where that may be, their bytes are compared, which writes both. Of every
 * other type East's own equality says it, and reads no further than the first
 * difference.
 */
function storedOtherwise(type: EastType) {
  return East.function([type, type], BooleanType, storedAlike(type)
    ? (_$, a, b) => East.notEqual<EastType>(a, b)
    : (_$, a, b) => East.Blob.encodeBeast(a, 'v2').notEquals(East.Blob.encodeBeast(b, 'v2')));
}

/**
 * What became of an index's entries between two versions of them, done to
 * others: `(entries, before, after, bounds, emit) → Null`, an operation for
 * each entry the two do not store alike.
 *
 * @remarks
 * {@link totalsMoved}'s sibling, and given the two versions as that is. The
 * operations are a Dict's own, each checked against the entry it lands on: one
 * that was not as `before` has it is refused. An entry that changed is replaced,
 * since a difference between two that are equal says nothing changed.
 *
 * @param entriesType - The entries' type, as their manifest names it
 * @returns The program
 * @throws {Error} When it is no Dict's
 *
 * @example
 * ```ts
 * const program = entriesMoved(held.typeValue);
 * const every = program.encodeBounds({ from: none, to: none });
 * const answer = await executePatch(storage, runner, repo, program, [entries, before, after, every]);
 * ```
 */
export function entriesMoved(entriesType: EastTypeValue): RangeProgram {
  const { key: keyType, value: valueType } = dictOf(entriesType, "an index's entries are");
  const ir = keptProgram(named(entriesType, 'entries moved'), () => {
    const heldType = DictType(keyType, valueType);
    const emitType = FunctionType([keyType, dictPatchOpsType(valueType)], NullType);
    return irOf(() => {
      const inRange = withinBounds(keyType);
      const otherwise = storedOtherwise(valueType);
      return East.function([heldType, heldType, heldType, boundsOf(keyType), emitType], NullType, ($, _entries, before, after, bounds, emit) => {
        const within = $.const(inRange);
        const changed = $.const(otherwise);
        $.for(before, ($, was, at) => {
          $.if(within(bounds, at), ($) => {
            $.match(after.tryGet(at), {
              some: ($, now) => {
                $.if(changed(was, now), ($) => {
                  $(emit(at, variant('update', variant('replace', { before: was, after: now }))));
                });
              },
              none: ($) => {
                $(emit(at, variant('delete', was)));
              },
            });
          });
        });
        $.for(after, ($, now, at) => {
          $.if(within(bounds, at).and(() => before.has(at).not()), ($) => {
            $(emit(at, variant('insert', now)));
          });
        });
      });
    });
  });
  return rangeProgram(ir, keyType, 4, false);
}

/**
 * The rows of a source that another version of it does not store as they are:
 * `(rows, others, emit) → Null`, which emits each such row as it is.
 *
 * @remarks
 * Given the two versions one way round, then the other, it says which rows came,
 * and which went. They may be given as the segments that differ alone, and in
 * pieces cut at the same keys.
 *
 * @param rowsType - The rows' type, as their manifest names it
 * @returns The program's IR
 * @throws {Error} When it is no Dict's
 *
 * @example
 * ```ts
 * const program = rowsNotIn(written.typeValue);
 * ```
 */
export function rowsNotIn(rowsType: EastTypeValue): Uint8Array {
  const { key: keyType, value: valueType } = dictOf(rowsType, "a source's rows are");
  return keptProgram(named(rowsType, 'not in'), () => {
    const heldType = DictType(keyType, valueType);
    return irOf(() => {
      const otherwise = storedOtherwise(valueType);
      return East.function([heldType, heldType, FunctionType([keyType, valueType], NullType)], NullType, ($, rows, others, emit) => {
        const changed = $.const(otherwise);
        $.for(rows, ($, row, at) => {
          $.match(others.tryGet(at), {
            some: ($, other) => {
              $.if(changed(row, other), ($) => {
                $(emit(at, row));
              });
            },
            none: ($) => {
              $(emit(at, row));
            },
          });
        });
      });
    });
  });
}

/** A stored Dict's type, `what` said of one that is none. */
function dictOf(typeValue: EastTypeValue, what: string): DictType<EastType, EastType> {
  const type = fromEastTypeValue(typeValue);
  if (type.type !== 'Dict') throw new Error(`${what} a Dict, not ${printType(type)}`);
  return type as DictType<EastType, EastType>;
}

/**
 * The route of a record's delta to one collection: the program that applies
 * the delta's changes of it.
 *
 * @remarks
 * It walks the delta it is given and emits each change of the collection
 * between its bounds, in the delta's order, which is the collection's. A change
 * of another collection is passed over, so a delta is given to it whole, or as
 * any run of its segments that holds the collection's. A change of another
 * source is refused: a load writes its own.
 *
 * A summary's changes come out under the key its manifest holds, `{ik, k:
 * Null}`, each as what it adds, and one that adds nothing is left out.
 *
 * Built the first time a delta's type is routed so, and kept.
 *
 * @param deltaType - The delta's type, as its manifest names it
 * @param arm - The collection, and the source whose changes they are
 * @returns The route
 * @throws {Error} When the delta names no such collection, or holds its changes
 *   under another key than a composite record's
 *
 * @example
 * ```ts
 * const route = deltaRoute(delta.typeValue, { name: 'primary', holds: 'rows', source: 'erp' });
 * const every = route.encodeBounds({ from: none, to: none });
 * const answer = await executePatch(storage, runner, repo, route, [rows, delta.hash, every]);
 * ```
 */
export function deltaRoute(deltaType: EastTypeValue, arm: DeltaArm): RangeProgram {
  const at = named(deltaType, arm.name, arm.holds, arm.source);
  const kept = routes.get(at);
  if (kept !== undefined) return kept;

  const { key, op } = armsOf(deltaType);
  const armKey: EastType | undefined = key.cases[arm.name];
  const armOp: EastType | undefined = op.cases[arm.name];
  if (armKey === undefined || armOp === undefined) throw new Error(`the delta names no '${arm.name}': it has ${Object.keys(key.cases).join(', ')}`);
  const { keyType, valueType, opType, give } = givingOf(arm, armKey, armOp);
  const emitType = FunctionType([keyType, opType], NullType);
  const { name, source } = arm;

  const ir = irOf(() => {
    const giving = give();
    // `(key, op, bounds, emit) → Null` of one change, whichever collection's it is
    const change = East.function([key, op, boundsOf(keyType), emitType], NullType, ($, at, change, bounds, emit) => {
      const giveFn = $.const(giving);
      const own = $.const(source);
      $.if(at.hasTag(name), ($) => {
        $(giveFn(own, at.unwrap(name), change.unwrap(name), bounds, emit));
      });
    });
    return East.function([DictType(keyType, valueType), DictType(key, op), boundsOf(keyType), emitType], NullType, ($, _held, delta, bounds, emit) => {
      const changeFn = $.const(change);
      $.for(delta, ($, op, at) => {
        $(changeFn(at, op, bounds, emit));
      });
    });
  });
  const route = rangeProgram(ir, keyType, 3, arm.holds === 'totals');
  routes.set(at, route);
  return route;
}

/**
 * The merge of a load's delta: `(key, change, change) → change`, what one
 * key's changes come to.
 *
 * @remarks
 * A load changes a row, and an index's entry of it, once, whichever piece holds
 * it: two changes of one are refused by name. A total of a summary stands for
 * many rows, of many pieces, and what they add to it is summed; a sum past the
 * largest Integer is refused rather than wrap. A sum may come to nothing, which
 * a {@link deltaRoute} leaves out.
 *
 * Its bytes are part of what names a load: a load's execution is recorded under
 * its task's hash, and its task names its merge. So a change of them has every
 * load recorded before it read as one that never ran, and a test holds them to
 * those release 1.0.147 made.
 *
 * Built the first time a delta's type is asked for, and kept.
 *
 * @param deltaType - The delta's type, as its program emits it
 * @returns The merge's IR, or `null` for a delta of no summary, which gives no
 *   key twice
 */
export function deltaMerge(deltaType: EastTypeValue): Uint8Array | null {
  const at = named(deltaType);
  const kept = merges.get(at);
  if (kept !== undefined) return kept.ir;
  const { key, op } = armsOf(deltaType);
  const summaries = Object.entries(op.cases).filter(([, type]) => isTypeEqual(type, RecordSummaryOpType)).map(([name]) => name);
  const ir = summaries.length === 0 ? null : irOf(() => mergeOf(key, op, summaries));
  merges.set(at, { ir });
  return ir;
}

/** `(key, change, change) → change` ({@link deltaMerge}): each summary's own
 *  sum, tried in turn, and any other two changes refused. */
function mergeOf(key: Arms, op: Arms, summaries: readonly string[]): FunctionExpr<[Arms, Arms, Arms], Arms> {
  const sumOf = integerSum();
  const bothOf = East.function([RecordSummaryOpType, RecordSummaryOpType], RecordSummaryOpType, ($, a, b) => {
    const sum = $.const(sumOf);
    const was = $.const(a.unwrap('add'));
    const more = $.const(b.unwrap('add'));
    return variant('add', { count: sum(was.count, more.count), ms: sum(was.ms, more.ms) });
  });
  const refused = East.function([key, op, op], op, ($, at, held, _more) => {
    $.error(East.str`the load changes ${East.print(at)} twice`);
    return held;
  });
  return summaries.reduce((others, name) => {
    // One summary's sum, under its case of the delta's operations
    const summed = East.function([op, op], op, ($, held, more) => {
      const both = $.const(bothOf);
      return East.value(variant(name, both(held.unwrap(name) as never, more.unwrap(name) as never)) as never, op);
    });
    return East.function([key, op, op], op, ($, at, held, more) => {
      const sum = $.const(summed);
      const other = $.const(others);
      $.if(at.hasTag(name), ($) => {
        $.return(sum(held, more));
      });
      return other(at, held, more);
    });
  }, refused);
}
