/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The keys a partitioned `source.load` may reach.
 *
 * With `partition`, a load runs a piece of its delivery and of its source at a
 * time. A piece's body sees nothing of another's: a row it looked up would be
 * missing, and one it deleted would stay. So the body's reads and writes are
 * held to the rows it is given, and a key before the first of them or after
 * the last fails the load.
 *
 * @packageDocumentation
 */

import {
  East, Expr, NullType, OptionType, StringType, StructType, none, some,
  type BlockBuilder, type DictType, type EastType, type FunctionExpr, type SetType, type SubtypeExprOrValue, type VariantType,
} from '@elaraai/east';
import { cutTypes } from './partition-cut.js';

/** A partitioned load, as its body is built. */
export interface PartitionedLoad {
  /** The load, as a refusal names it: `e3.recordComposite 'jobs': source.load 'erp'`. */
  readonly where: string;
  /** The key fields its pieces are cut by; empty for the key itself. */
  readonly by: readonly string[];
  /** The delivery, a Set or a Dict. */
  readonly deliveryType: SetType<EastType> | DictType<EastType, EastType>;
  /** The source's rows as the body is given them, under the record's key. */
  readonly rowsType: DictType<VariantType<Record<string, EastType>>, EastType>;
  /** The source, whose case of the record's key its rows are under. */
  readonly source: string;
}

/** The first and the last cut of the rows a body is given: each none where it is given no row, which East orders before any cut. */
type EndsType = StructType<{ first: OptionType<EastType>; last: OptionType<EastType> }>;

/** What holds a partitioned load's body to its piece ({@link pieceFns}). */
export interface PieceFns {
  /** `(delivery, rows) → their ends`. */
  readonly given: FunctionExpr<[PartitionedLoad['deliveryType'], PartitionedLoad['rowsType']], EndsType>;
  /** `(key) → its cut`. */
  readonly cut: FunctionExpr<[EastType], EastType>;
  /** `(ends, what, key)`: the error of a key outside them. */
  readonly refuse: FunctionExpr<[EndsType, StringType, EastType], NullType>;
}

/** `(value) → what a path of fields reads of it`; the value itself for an empty one. */
function pathFn(type: EastType, path: readonly string[], to: EastType): FunctionExpr<[EastType], EastType> {
  const [name, ...rest] = path;
  if (name === undefined) return East.function([type], to, (_$, value) => value);
  const inner = pathFn((type as StructType<Record<string, EastType>>).fields[name]!, rest, to);
  return East.function([type], to, ($, value) => {
    const read = $.const(inner);
    return read(East.field(value, name));
  });
}

/** `(key) → its cut`: the fields `by` names, as `cutType` holds them, or the key itself where it names none. */
function cutFn(keyType: EastType, by: readonly string[], cutType: EastType): FunctionExpr<[EastType], EastType> {
  if (by.length === 0) return pathFn(keyType, [], keyType);
  // Every entry is a field of the key's, but the last, which may read into one.
  const fields = by.slice(0, -1);
  const [first, ...into] = by.at(-1)!.split('.');
  const last = pathFn(keyType, [first!, ...into], Object.values((cutType as StructType<Record<string, EastType>>).fields).at(-1)!);
  return East.function([keyType], cutType, ($, key) => {
    const lastOf = $.const(last);
    return East.struct(cutType, [...East.fields(key, fields), lastOf(key)]);
  });
}

/**
 * `(rows) → their ends`, the rows read a segment at a time: a pass over the
 * keys is the one way to the last of them.
 */
function endsFn(rowsType: PartitionedLoad['deliveryType'], cut: FunctionExpr<[EastType], EastType>, endsType: EndsType): FunctionExpr<[EastType], EndsType> {
  const keyType = OptionType(rowsType.key);
  const { first: endType } = endsType.fields;
  const cutEnds = East.function([keyType, keyType], endsType, ($, first, last) => {
    const cutOf = $.const(cut);
    const end = $.const(East.function([keyType], endType, (_$, key) => key.match({ none: () => none, some: (_$, key) => some(cutOf(key)) })));
    return { first: end(first), last: end(last) };
  });
  if (rowsType.type === 'Set') {
    return East.function([rowsType], endsType, ($, keys) => {
      const first = $.let(none, keyType);
      const last = $.let(none, keyType);
      $.for(keys, ($, key, label) => { $.assign(first, some(key)); $.break(label); });
      $.for(keys, ($, key) => { $.assign(last, some(key)); });
      const endsOf = $.const(cutEnds);
      return endsOf(first, last);
    });
  }
  return East.function([rowsType], endsType, ($, rows) => {
    const first = $.let(none, keyType);
    const last = $.let(none, keyType);
    $.for(rows, ($, _row, key, label) => { $.assign(first, some(key)); $.break(label); });
    $.for(rows, ($, _row, key) => { $.assign(last, some(key)); });
    const endsOf = $.const(cutEnds);
    return endsOf(first, last);
  });
}

/**
 * The functions a partitioned load's body is held to its piece by
 * ({@link heldKeys}): a key it reads or writes outside the piece fails the
 * load, naming the key and `partition`.
 *
 * A piece is a run of the source, of whole groups of the fields `by` names. A
 * key is taken to be in it when its group is between the first and the last
 * the piece holds a row of, in the delivery or in the source: every such key
 * is the piece's, and any other may be another's. The program is not told
 * where its piece ends, nor that a load small enough is run whole, so a key
 * past the ends is refused of that load too.
 *
 * @param load - The load, whose `by` names leading fields of both keys
 * @returns The functions, for the body to bind and call
 */
export function pieceFns(load: PartitionedLoad): PieceFns {
  const { where, by, deliveryType, rowsType, source } = load;
  const compositeKeyType = rowsType.key;
  const keyType = compositeKeyType.cases[source]!;
  const cutType = by.length === 0 ? keyType : StructType(cutTypes(where, keyType, by).map((type, i) => [by[i]!, type] as const));
  const endsType: EndsType = StructType({ first: OptionType(cutType), last: OptionType(cutType) });
  const cut = cutFn(keyType, by, cutType);
  const rowCut = East.function([compositeKeyType], cutType, ($, key) => {
    const cutOf = $.const(cut);
    return cutOf(key.unwrap(source));
  });
  const refuse = East.function([endsType, StringType, keyType], NullType, ($, ends, what, key) => {
    const rows = $.const(ends.first.match({
      none: () => 'none',
      some: (_$, first) => East.str`${East.print(first)} to ${East.print(ends.last.unwrap('some'))}`,
    }));
    $.error(East.str`${where}: ${what} of ${East.print(key)} is outside the rows it was given (${rows}) — with \`partition\` a load runs a piece of its source at a time, and a key outside the piece is another's: name the key fields such rows share in \`partition.by\`, or leave \`partition\` out`);
  });
  const deliveryEnds = endsFn(deliveryType, cutFn(deliveryType.key, by, cutType), endsType);
  const sourceEnds = endsFn(rowsType, rowCut, endsType);

  const given = East.function([deliveryType, rowsType], endsType, ($, delivery, rows) => {
    const deliveryEndsOf = $.const(deliveryEnds);
    const sourceEndsOf = $.const(sourceEnds);
    const delivered = $.const(deliveryEndsOf(delivery));
    const held = $.const(sourceEndsOf(rows));
    // The lesser first and the greater last, of those given a row: none is before every cut, so only the first need ask.
    const first = $.const(held.first.hasTag('none').or(() => delivered.first.hasTag('some').and(() => East.less(delivered.first, held.first)))
      .ifElse(() => delivered.first, () => held.first), endsType.fields.first);
    return { first, last: East.less(delivered.last, held.last).ifElse(() => held.last, () => delivered.last) };
  });
  return { given, cut, refuse };
}

/** Holds a key a load's body reads or writes: given what is done with it and the key, the key to use. */
export type HeldKey<K extends EastType> = (what: string, id: SubtypeExprOrValue<K>) => SubtypeExprOrValue<K>;

/**
 * Binds a load's {@link pieceFns} in its body's block, before the author's code.
 *
 * @typeParam K - The source's own key type
 * @param $ - The body's block
 * @param piece - The functions; absent for a load with no `partition`, whose keys are as they are
 * @param delivery - The delivery the body is given
 * @param rows - The source's rows the body is given
 * @returns What each key the body reads or writes is passed through
 */
export function heldKeys<K extends EastType>($: BlockBuilder<NullType>, piece: PieceFns | undefined, delivery: Expr, rows: Expr): HeldKey<K> {
  if (piece === undefined) return (_what, id) => id;
  const givenOf = $.const(piece.given);
  const given = $.const(givenOf(delivery as never, rows as never));
  const cutOf = $.const(piece.cut);
  const refuse = $.const(piece.refuse);
  const keyType = Expr.type(piece.cut).inputs[0] as EastType;
  const cutType = OptionType(Expr.type(piece.cut).output as EastType);
  const held = $.const(East.function([StringType, keyType], keyType, ($, what, key) => {
    const at = $.const(some(cutOf(key)), cutType);
    $.if(East.less(at, given.first), ($) => { $(refuse(given, what, key)); });
    $.if(East.less(given.last, at), ($) => { $(refuse(given, what, key)); });
    return key;
  }));
  return (what, id) => held(what, id as never) as never;
}
