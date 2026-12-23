/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The East programs a composite record's load is applied with.
 *
 * A load's program emits one delta of the whole record: the changes to its
 * source's rows, and to every index of them. Two programs over that delta are
 * built here, from its type alone, so a package carries neither:
 *
 * - its **merge**: the program gives a summary's changes some rows at a time,
 *   and may run in pieces, so one total is added to more than once, and the
 *   delta holds a key once;
 * - its **route** to one collection: the delta's changes to that collection, as
 *   the operations a `patch` unit takes. It runs in the launch that applies
 *   them, so a change is read, told apart and written by a runner, and this
 *   process reads none.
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
  FunctionType,
  IntegerType,
  NullType,
  OptionType,
  SourceMap,
  StringType,
  StructType,
  VariantType,
  encodeBeast2For,
  encodeEastIR,
  fromEastTypeValue,
  isTypeEqual,
  printType,
  variant,
  withLocationCapture,
  with_source_map,
  type EastType,
  type EastTypeValue,
  type FunctionExpr,
  type option,
} from '@elaraai/east';
import { RecordSummaryOpType, RecordSummaryTotalsType } from '@elaraai/e3-types';
import { hashMemo } from './memo.js';
import { computeHash } from './objects.js';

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

/** The keys a route gives operations of, and what they are for. */
export interface DeltaBounds {
  /** The manifest the operations are applied to, which tells two launches of
   *  one route apart. */
  readonly base: string;
  /** The first key; none for every key before `to`. */
  readonly from: option<unknown>;
  /** The key after the last; none for every key from `from`. */
  readonly to: option<unknown>;
}

/** A route to one collection. */
export interface DeltaRoute {
  /** `(delta, bounds, emit) → Null`, as a task runs it. */
  readonly ir: Uint8Array;
  /**
   * Encodes the program's second input.
   *
   * @param bounds - The keys it gives operations of
   * @returns The value's bytes
   */
  readonly encodeBounds: (bounds: DeltaBounds) => Uint8Array;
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

/** A program's IR, built with no source locations: one program a type,
 *  wherever it is built. */
function irOf<I extends EastType[], O extends EastType>(build: () => FunctionExpr<I, O>): Uint8Array {
  return encodeEastIR(with_source_map(new SourceMap(), () => withLocationCapture(false, () => build().toIR())));
}

/** What a route gives of an arm: the collection's own key and operation, and
 *  how a change of the arm becomes them. */
interface Giving {
  readonly keyType: EastType;
  readonly opType: EastType;
  /** Builds `(source, key, op, within, emit) → Null`: one change given to
   *  `emit`, where `within` says its key is one the launch changes. */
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
    opType: RecordSummaryTotalsType,
    give: () => {
      const own = ownOnly();
      const withinType = FunctionType([keyType], BooleanType);
      const emitType = FunctionType([keyType, RecordSummaryTotalsType], NullType);
      return East.function([StringType, changeKey, RecordSummaryOpType, withinType, emitType], NullType, ($, source, key, op, within, emit) => {
        const check = $.const(own);
        const total = $.const({ ik: key.ik, k: null }, keyType);
        const add = $.const(op.unwrap('add'));
        $(check(source, key.k));
        // What adds nothing would have its segment read for nothing
        $.if(within(total).and(() => add.count.notEquals(0n).or(() => add.ms.notEquals(0n))), ($) => {
          $(emit(total, add));
        });
      }) as unknown as FunctionExpr<EastType[], NullType>;
    },
  };
}

/** The changes of a collection keyed by the record's rows, given as they are:
 *  `sourceOf` builds `(key) → the source it is of`. */
function givingRows(keyType: EastType, opType: EastType, sourceOf: () => FunctionExpr<EastType[], StringType>): Giving {
  return {
    keyType,
    opType,
    give: () => {
      const own = ownOnly();
      const ofKey = sourceOf();
      const withinType = FunctionType([keyType], BooleanType);
      const emitType = FunctionType([keyType, opType], NullType);
      return East.function([StringType, keyType, opType, withinType, emitType], NullType, ($, source, key, op, within, emit) => {
        const check = $.const(own);
        const of = $.const(ofKey);
        $(check(source, of(key)));
        $.if(within(key), ($) => {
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

/** How many routes and merges are kept, the least recently used going first. */
const PROGRAMS_KEPT = 64;
const routes = hashMemo<DeltaRoute>(PROGRAMS_KEPT);
const merges = hashMemo<{ readonly ir: Uint8Array | null }>(PROGRAMS_KEPT);
const encodeType = encodeBeast2For(EastTypeValueType);
const named = (deltaType: EastTypeValue, ...parts: readonly string[]): string => [computeHash(encodeType(deltaType)), ...parts].join('\n');

/**
 * The route of a record's delta to one collection: the program whose output is
 * that collection's operations, a `patch` job's own.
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
 * const program = await storage.objects.write(repo, route.ir);
 * const every = await storage.objects.write(repo, route.encodeBounds({ base, from: none, to: none }));
 * ```
 */
export function deltaRoute(deltaType: EastTypeValue, arm: DeltaArm): DeltaRoute {
  const at = named(deltaType, arm.name, arm.holds, arm.source);
  const kept = routes.get(at);
  if (kept !== undefined) return kept;

  const { key, op } = armsOf(deltaType);
  const armKey: EastType | undefined = key.cases[arm.name];
  const armOp: EastType | undefined = op.cases[arm.name];
  if (armKey === undefined || armOp === undefined) throw new Error(`the delta names no '${arm.name}': it has ${Object.keys(key.cases).join(', ')}`);
  const { keyType, opType, give } = givingOf(arm, armKey, armOp);
  const boundsType = StructType({ base: StringType, from: OptionType(keyType), to: OptionType(keyType) });
  const withinType = FunctionType([keyType], BooleanType);
  const emitType = FunctionType([keyType, opType], NullType);
  const { name, source } = arm;

  const route: DeltaRoute = {
    ir: irOf(() => {
      const giving = give();
      // `(key, op, within, emit) → Null` of one change, whichever collection's it is
      const change = East.function([key, op, withinType, emitType], NullType, ($, at, change, within, emit) => {
        const giveFn = $.const(giving);
        const own = $.const(source);
        $.if(at.hasTag(name), ($) => {
          $(giveFn(own, at.unwrap(name), change.unwrap(name), within, emit));
        });
      });
      return East.function([DictType(key, op), boundsType, emitType], NullType, ($, delta, bounds, emit) => {
        const changeFn = $.const(change);
        const within = $.const(East.function([keyType], BooleanType, (_$, key) => (
          bounds.from.match({ none: () => true, some: (_$, from) => East.lessEqual<EastType>(from, key) })
            .and(() => bounds.to.match({ none: () => true, some: (_$, to) => East.less<EastType>(key, to) }))
        )));
        $.for(delta, ($, op, at) => {
          $(changeFn(at, op, within, emit));
        });
      });
    }),
    encodeBounds: encodeBeast2For(boundsType) as DeltaRoute['encodeBounds'],
  };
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
  /** `(a, b) → a + b`. */
  const sumOf = East.function([IntegerType, IntegerType], IntegerType, ($, a, b) => {
    const past = $.const(b.greaterThan(0n).and(() => a.greaterThan(East.value(INTEGER_MAX).subtract(b))));
    const under = $.const(b.lessThan(0n).and(() => a.lessThan(East.value(INTEGER_MIN).subtract(b))));
    $.if(past.or(() => under), ($) => {
      $.error('summary totals delta overflows 64-bit Integer');
    });
    return a.add(b);
  });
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
