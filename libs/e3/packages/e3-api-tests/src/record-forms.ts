/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The two forms a suite's record takes: a record of its own, its rows keyed by
 * their ids, and a composite one, the same rows each under a source (#2061).
 *
 * A composite record keeps an index a source and answers their merge, so what
 * a read of it answers is held to what the same rows answer in one index: a
 * suite of reads runs its tests over each form ({@link RECORD_FORMS}). It
 * names its rows by their ids: a form gives the key the record holds a row
 * under, a fixture declares its record in the form it is given
 * ({@link recordIn}), and what a read answers is read back by id
 * ({@link recordRows}, {@link indexEntries}).
 *
 * The composite's sources are all solution sources, which the record's own
 * mutations write: it is filled as the plain one is, by a mutation of pure
 * East, so any host that runs the suites runs them over it.
 */

import e3, { type IndexBuilder, type IndexDraft, type MutationBuilder, type MutationDraft, type RecordDef } from '@elaraai/e3';
import {
  ArrayType, DictType, East, OptionType, PatchType, SortedMap, StringType, StructType, VariantType, compareFor, decodeBeast2For, diffFor,
  encodeBeast2For, printFor, variant, type EastType, type FunctionExpr, type ValueTypeOf,
} from '@elaraai/east';

/** A form a suite's record takes. */
export interface RecordForm {
  /** The form, as a suite's `describe` names it. */
  readonly name: 'a record' | 'a composite record';
  /** The type of the record's keys. */
  readonly KeyType: EastType;
  /** The key the record holds a row under, by the row's id: what a fixture files its rows by. */
  readonly keyFor: FunctionExpr<[StringType], EastType>;
  /** The key the record holds a row under, by the row's id. */
  keyOf(id: string): ValueTypeOf<EastType>;
  /** A row's id, by the key the record holds it under. */
  idOf(key: ValueTypeOf<EastType>): string;
}

/** A composite record's key: a row's source, and its id there. */
const SourcedKeyType = VariantType({ desk: StringType, floor: StringType, web: StringType });

/** The source a row is under, by how its id ends: a third of a fixture's numbered rows each, so every source holds rows
 *  from one end of an index to the other. */
const sourcedKey = East.function([StringType], SourcedKeyType, ($, id) => {
  $.if(id.contains(/[0-3ab]$/), ($) => {
    $.return(variant('desk', id));
  });
  $.if(id.contains(/[4-6cd]$/), ($) => {
    $.return(variant('floor', id));
  });
  return $.return(variant('web', id));
});
const sourced = East.compile(sourcedKey, []);

/** A record of its own, its rows keyed by their ids. */
export const PLAIN: RecordForm = {
  name: 'a record',
  KeyType: StringType,
  keyFor: East.function([StringType], StringType, ($, id) => id),
  keyOf: (id) => id,
  idOf: (key: string) => key,
};

/** A composite record, its rows under three sources. */
const COMPOSITE: RecordForm = {
  name: 'a composite record',
  KeyType: SourcedKeyType,
  keyFor: sourcedKey,
  keyOf: (id) => sourced(id),
  idOf: (key: ValueTypeOf<typeof SourcedKeyType>) => key.value,
};

/** The forms a suite of reads runs over. */
export const RECORD_FORMS: readonly RecordForm[] = [PLAIN, COMPOSITE];

/** What a fixture declares of a record it makes in either form: its first rows, by their ids, its indexes and its mutations. */
export interface RecordParts<Row extends EastType> {
  readonly rows?: ReadonlyMap<string, ValueTypeOf<Row>>;
  readonly indexes?: (index: IndexBuilder<DictType<EastType, Row>>) => Readonly<Record<string, IndexDraft>>;
  readonly mutations?: (mutation: MutationBuilder<DictType<EastType, Row>>) => Readonly<Record<string, MutationDraft>>;
}

/**
 * Declares a fixture's record in a form: `e3.record`, or `e3.recordComposite`
 * of three solution sources.
 *
 * @param form - The form it takes: its functions name its rows' keys by the
 *   form's `KeyType`, and file a row by the form's `keyFor`
 * @param name - The record's name
 * @param rowType - Its rows' type
 * @param parts - Its first rows, none unless given; its indexes; its mutations
 * @returns The record
 */
export function recordIn<Row extends EastType>(form: RecordForm, name: string, rowType: Row, parts: RecordParts<Row>): RecordDef {
  const rows = [...(parts.rows ?? [])];
  const indexes = (index: unknown) => parts.indexes?.(index as IndexBuilder<DictType<EastType, Row>>) ?? {};
  const mutations = (mutation: unknown) => parts.mutations?.(mutation as MutationBuilder<DictType<EastType, Row>>) ?? {};
  if (form === PLAIN) return e3.record(name, DictType(StringType, rowType), { initial: new Map(rows), indexes, mutations });
  const under = (source: keyof typeof SourcedKeyType.cases) => new Map(rows.filter(([id]) => sourced(id).type === source));
  return e3.recordComposite(name, rowType, {
    sources: (source) => ({ desk: source.mutations(StringType), floor: source.mutations(StringType), web: source.mutations(StringType) }),
    initial: { desk: under('desk'), floor: under('floor'), web: under('web') },
    indexes,
    mutations,
  });
}

/** A record's rows as its reads and its patch door carry them, read and written by their ids. */
export interface RecordRows<Row extends EastType> {
  /** The rows of a window of the record, or of the whole of it, by their ids, in the record's order. */
  decode(bytes: Uint8Array): Map<string, ValueTypeOf<Row>>;
  /** The patch door's argument taking the record from some rows to others, each by their ids. */
  patch(before: ReadonlyMap<string, ValueTypeOf<Row>>, after: ReadonlyMap<string, ValueTypeOf<Row>>): Uint8Array;
}

/**
 * Reads and writes a record's rows by their ids, in the form it takes.
 *
 * @param form - The record's form
 * @param rowType - Its rows' type
 * @returns The rows' decoder, and the patch door's encoder
 */
export function recordRows<Row extends EastType>(form: RecordForm, rowType: Row): RecordRows<Row> {
  const StateType = DictType(form.KeyType, rowType);
  const decode = decodeBeast2For(StateType);
  const diff = diffFor(StateType);
  const encodePatch = encodeBeast2For(PatchType(StateType));
  const order = compareFor(form.KeyType);
  const keyed = (rows: ReadonlyMap<string, ValueTypeOf<Row>>) =>
    new SortedMap([...rows].map(([id, row]): [ValueTypeOf<EastType>, ValueTypeOf<Row>] => [form.keyOf(id), row]), order);
  return {
    decode: (bytes) => new Map([...decode(bytes)].map(([key, row]) => [form.idOf(key), row])),
    patch: (before, after) => encodePatch(diff(keyed(before), keyed(after))),
  };
}

/** An entry of a window of a record's index, its row named by id. */
export interface IndexEntry<IK extends EastType, P extends EastType, Row extends EastType> {
  readonly ik: ValueTypeOf<IK>;
  readonly key: string;
  readonly value: ValueTypeOf<P>;
  readonly row: ValueTypeOf<OptionType<Row>>;
}

/** The windows a read of a record's index answers. */
export interface IndexEntries<IK extends EastType, P extends EastType, Row extends EastType> {
  /** The window's type, as a client spells it: a suite holds it to e3-types' `indexWindowType`. */
  readonly WindowType: EastType;
  /** A window's entries, in the index's order. */
  decode(bytes: Uint8Array): IndexEntry<IK, P, Row>[];
}

/**
 * Reads the windows of a record's index, each entry naming its row by its id,
 * in the form the record takes.
 *
 * @param form - The record's form
 * @param ik - The index's key type
 * @param value - What its entries carry
 * @param row - The record's rows' type
 * @returns The window's type and its decoder
 */
export function indexEntries<IK extends EastType, P extends EastType, Row extends EastType>(
  form: RecordForm, ik: IK, value: P, row: Row,
): IndexEntries<IK, P, Row> {
  const WindowType = ArrayType(StructType({ ik, key: form.KeyType, value, row: OptionType(row) }));
  const decode = decodeBeast2For(WindowType) as (bytes: Uint8Array) => (Omit<IndexEntry<IK, P, Row>, 'key'> & { key: ValueTypeOf<EastType> })[];
  return { WindowType, decode: (bytes) => decode(bytes).map((entry) => ({ ...entry, key: form.idOf(entry.key) })) };
}

/**
 * A row's key as a search names it: its `.east` literal, by the row's id.
 *
 * @param form - The record's form
 * @returns The printer
 */
export function keyLiteral(form: RecordForm): (id: string) => string {
  const print = printFor(form.KeyType);
  return (id) => print(form.keyOf(id));
}
