/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The East programs a nested series index's declaration builds (#1434): a
 * row's entries, `(K, V) → Dict<IK, P>`, and its lean form, `(K, V) → V`.
 *
 * A row's nodes are walked a group at a time ({@link NestedGroup}): the row
 * itself, then each group's nodes from its parent group's — a node's child
 * rows under its field, and beside `recursive()` every row beneath them
 * through it, by East's `flattenTree`. Each node carries its path, the Dict
 * keys from the row down, and the node above it. Of a collection's group:
 *
 * - each item is filed by #1433's levels (`eventFilings`), carrying the item;
 * - each node's totals are kept a tile at a time, at each period the index
 *   keeps them at — its summary tiles;
 * - an item rolled up is filed under every ancestor too, and each ancestor
 *   keeps its subtree's totals;
 * - a collection of values rolled up keeps every parent's subtotals, composed
 *   bottom-up by East's `toTree` over the nodes from the row down to it, each
 *   node's result carrying its subtree's subtotals to its parent.
 *
 * A write is maintained by its patch where the patch can say what it touched
 * ({@link nestedEntries}' `byPatch`). The patch is walked along the
 * declaration — each collection's Dict patch, and each child-rows
 * collection's, down through the child rows it updates — to the row before
 * and after holding only the items it names, and the child rows it inserts or
 * deletes whole. Their entries are compared, with the totals of only the
 * summary tiles they touch and the subtotals of only the tiles they touch at
 * each level. A replace on the way — which a recursive type's patch always is
 * — leaves the row to be compared whole.
 *
 * The index's span — the record's totals, each collection's tiles at each
 * period they are kept at ({@link nestedSpan}) — is kept by the same walk
 * ({@link nestedSpanDefinition}'s `touched`): its totals are sums, so what the
 * items a patch names took away and gave is what the two rows' difference is.
 *
 * The functions here are typed East over fixed shapes, or factories of one
 * from a declaration's types. A program holds once each function its parts
 * share, however many collections call it: it binds the tiles' steps, filing
 * and sharing an item out, and the totals' and subtotals' functions in its kit
 * ({@link programKit}), which every part is given, and each group's part binds
 * the group's walk once for its collections ({@link groupEntries}). What a
 * collection's part does at a period is written once too, however many periods
 * its totals are kept at: a period is a value the part is given, and it goes
 * through the index's in turn. A node is read and rebuilt, and an item placed
 * in its place's variants, by the names a declaration gives, through East's
 * own builders for names held as values (`East.field`, `East.withField`,
 * `East.inCase`), which check each name against its type as the program is
 * built.
 *
 * @packageDocumentation
 */
import {
  ArrayType, BooleanType, DateTimeType, DictType, East, FloatType, FunctionType, IntegerType, NullType, OptionType, SetType, StringType,
  StructType, VariantType, none, printType, some, variant,
  type CallableFunctionExpr, type EastType, type Expr, type FunctionExpr, type VariantExpr,
} from '@elaraai/east';
import {
  NestedEntryKeyType, NestedEntryType, NestedSpanKeyType, RecordLevelType, RecordNestedPathType, RecordNestedRunType,
  RecordNestedTotalsType, RecordRollupType, RecordSummaryTotalsType, nestedPathValue, nestedSpanName,
  type NestedItemType, type NestedPathType, type RecordLevel, type RecordNestedPath,
} from '@elaraai/e3-types';
import { checkNested, type NestedCollection, type NestedDeclaration, type NestedGroup, type NestedItems, type NestedValues } from './record-nested.js';
import {
  INDEX_PURITY, checkEntryParams, checkPure, functionAt, indexRunner, indexedEntry, onlyOptions, sameEastType, signatureOf, type IndexConstructor,
} from './record-guards.js';
import { fieldReader } from './record-keys.js';
import { patchTypeOf } from './record-patches.js';
import {
  RECORD_TILES, TILE_FNS, TileFilingType, TileShareType, TileStepFnType, checkTile,
  type RecordTile,
} from './record-tiles.js';
import { summaryMerge } from './record-series.js';
import type { RecordDef, RecordIndexDef } from './types.js';
import type { FunctionRunner } from './runner.js';
import { lazyBuilds, withoutLocation } from './lazy-build.js';

/** Largest signed 64-bit East Integer and overflow message for nested totals. */
const INTEGER_MAX = (1n << 63n) - 1n;
const PAST_INTEGER_MAX = 'nested series totals sum past the largest Integer: declare a finer tile, whose totals are smaller';

// ── Fixed shapes ──────────────────────────────────────────────────────────────

/**
 * A node of a group, as the walk gives it: its keys, the node above it — none
 * for the row — and the node itself.
 *
 * @param shapes - The index's shapes
 * @param node - The group's node type
 * @returns The struct type
 */
function NodeAtType(shapes: Pick<NestedShapes, 'KeysType' | 'NodeKeyType'>, node: EastType) {
  return StructType({ path: shapes.KeysType, parent: OptionType(shapes.NodeKeyType), node });
}

/**
 * A node of a group: `(keys, parent, node) → NodeAt`.
 *
 * @param shapes - The index's shapes
 * @param node - The group's node type
 * @returns The constructor
 */
function nodeAtOf(shapes: Pick<NestedShapes, 'KeysType' | 'NodeKeyType'>, node: EastType) {
  const type = NodeAtType(shapes, node);
  return East.function([shapes.KeysType, OptionType(shapes.NodeKeyType), node], type, (_$, path, parent, at) => ({ path, parent, node: at }));
}

/**
 * A collection's place as an entry's key holds it (e3-types'
 * `RecordNestedPathType`): its field names, folded from the last.
 *
 * @param place - The field names from the row down to the collection
 * @returns The place, as a key's value
 */
export function placePath(place: readonly string[]): RecordNestedPath {
  return nestedPathValue(place) as RecordNestedPath;
}

/**
 * `(keys) → Path` for an index's readers: a node's keys — each an id of the
 * index's — as its entry key holds them ({@link shapesFor}'s `pathOf`).
 *
 * @param decl - The checked declaration
 * @param entryKey - The entry key, `IK`
 * @returns The function, and the keys' Array type it takes
 */
export function nestedPathOf(decl: NestedDeclaration, entryKey: EastType) {
  const shapes = shapesOf(decl, entryKey);
  return { pathOf: shapes.fns.pathOf, KeysType: shapes.KeysType, ItemType: shapes.ItemType };
}

/**
 * `(keys) → Option<keys>`: the keys of the node above, within a walk of a
 * Dict's rows; none for one of its own.
 *
 * @param keys - The keys' Array type
 * @returns The function, over those keys
 */
function keysAboveOf<A extends ArrayType<EastType>>(keys: A) {
  return East.function([keys], OptionType(keys), (_$, at) =>
    East.greater(at.size(), 1n).ifElse(() => some(at.slice(0n, at.size().subtract(1n))), () => none) as never);
}

/** No totals: a tile's before any item touches it. */
const NO_TOTALS = { count: 0n, ms: 0n, values: none, byKey: none };

/** Per-key running totals inside {@link NESTED_FNS.dictValueTotals} before finalizing `atLast`. */
const DictAccumKeyType = StructType({
  count: IntegerType,
  positive: IntegerType,
  sum: FloatType,
  min: FloatType,
  max: FloatType,
  last: FloatType,
  lastStep: IntegerType,
});

/** Running tile accumulator inside {@link NESTED_FNS.dictValueTotals}. */
const DictAccumTileType = StructType({
  count: IntegerType,
  keys: DictType(StringType, DictAccumKeyType),
});

// ── The tiles totals are worked out at ────────────────────────────────────────

/** A write's summary tiles, and their span: from the first's start to the last's end. */
const SpanType = StructType({ tiles: SetType(DateTimeType), from: DateTimeType, to: DateTimeType });

/**
 * The summary tiles totals are worked out at: `all`, as a row's entries are;
 * `only` a write's — those the items its patch names touch — outside whose
 * span an item touches none of them.
 */
const WithinType = VariantType({ all: NullType, only: SpanType });

/** The epoch: either end of no tiles' span. */
const EPOCH = new Date(0);

// ── The tiles subtotals are worked out at ─────────────────────────────────────

/**
 * The tiles a parent's subtotals are worked out at: `all`, as a row's entries
 * are; `only` a write's, by level — the tiles of each level the values its
 * patch names fall in, and their span. A value in none of them moves none of
 * the subtotals the write compares.
 */
const SubtotalTilesType = VariantType({ all: NullType, only: DictType(RecordLevelType, SpanType) });

// ── Parents' subtotals: composed bottom-up ────────────────────────────────────

/** What a node draws by one rollup, at one level, in one tile. */
const DrawKeyType = StructType({ rollup: RecordRollupType, level: RecordLevelType, tile: DateTimeType });

/** What a node's own values in a tile come to, before a rollup's fold picks one: their sum and how many, the least, the greatest and the latest. */
const FoldedType = StructType({ sum: FloatType, n: IntegerType, min: FloatType, max: FloatType, last: FloatType });

/** What a parent's children draw in a tile come to, before a rollup's aggregate picks one. */
const GatheredType = StructType({ sum: FloatType, n: IntegerType, min: FloatType, max: FloatType });

// ── What a declaration's types make ───────────────────────────────────────────

/** An entry's key, `IK` (e3-types' `NestedEntryKeyType`), at some row key. */
type EntryKeyType = ReturnType<typeof NestedEntryKeyType<EastType, EastType>>;

/** An entry's value, `P` (e3-types' `NestedEntryType`), at some places. */
type EntryValueType = ReturnType<typeof NestedEntryType<EastType>>;

/** A row's entries, `Dict<IK, P>`. */
type EntriesType = DictType<EntryKeyType, EntryValueType>;

/** The types a nested series index's programs are built over. */
interface NestedTypes {
  /** The record's key type, `K`. */
  readonly keyType: EastType;
  /** The record's row type, `V`. */
  readonly rowType: EastType;
  /** The entry key, `IK`. */
  readonly entryKey: EntryKeyType;
  /** The entry value, `P`. */
  readonly entryValue: EntryValueType;
  /** A row's entries, `Dict<IK, P>`. */
  readonly entries: EntriesType;
  /** A row's entries before a write and after it. */
  readonly changed: ChangedType;
  /** The index's finest level, as a level. */
  readonly tile: RecordLevel;
  /** The periods each node's totals are kept at, as levels, finest first; none where no totals are kept. */
  readonly summary: readonly RecordLevel[];
  /** The levels a parent's subtotals are kept at: from the index's tile up to the year. */
  readonly levels: readonly RecordLevel[];
  /** The shapes that hold the index's ids, and the functions over them ({@link shapesFor}). */
  readonly shapes: NestedShapes;
}

/** A row's entries before a write and after it. */
type ChangedType = StructType<{ before: EntriesType; after: EntriesType }>;

/** A row's entries: `(K, V) → Dict<IK, P>`. */
type RowEntries = FunctionExpr<[EastType, EastType], EntriesType>;

/** A group's nodes from a row: `(V) → Array<NodeAt>`. */
type NodesOf = FunctionExpr<[EastType], ArrayType<ReturnType<typeof NodeAtType>>>;

/** A level, as an index keeps it. */
function levelOf(tile: RecordTile): RecordLevel {
  return variant(tile, null);
}

/** The groups from the row down to one, the row's first. */
function chainTo(decl: NestedDeclaration, group: number): readonly NestedGroup[] {
  const chain: NestedGroup[] = [];
  for (let at: NestedGroup | undefined = decl.groups[group]; at !== undefined; at = at.parent === undefined ? undefined : decl.groups[at.parent.group]) {
    chain.unshift(at);
  }
  return chain;
}

/**
 * A collection's values as Floats: `(Dict<DateTime, V>) → Dict<DateTime,
 * Float>`, an Integer's converted — the declaration checked they are numbers.
 *
 * @param valueType - The values' type
 * @param numeric - Their kind
 * @returns The conversion, at the values' own type
 */
function floatsOf(valueType: EastType, numeric: 'Float' | 'Integer'): FunctionExpr<[EastType], DictType<DateTimeType, FloatType>> {
  return functionAt<[EastType], DictType<DateTimeType, FloatType>>(
    numeric === 'Integer' ? NESTED_FNS.integersAsFloats : NESTED_FNS.floatsAsFloats, [DictType(DateTimeType, valueType)], DictType(DateTimeType, FloatType));
}

/**
 * A collection's keyed numeric values as Floats: `(Dict<DateTime, Dict<String, V>>) →
 * Dict<DateTime, Dict<String, Float>>`, Integer entries converted (#1983).
 *
 * @param valueType - The values' Dict type
 * @param numeric - The inner value kind
 * @returns The conversion, at the values' own type
 */
function dictFloatsOf(valueType: EastType, numeric: 'Float' | 'Integer'): FunctionExpr<[EastType], DictType<DateTimeType, DictType<StringType, FloatType>>> {
  return functionAt<[EastType], DictType<DateTimeType, DictType<StringType, FloatType>>>(
    numeric === 'Integer' ? NESTED_FNS.dictIntegersAsFloats : NESTED_FNS.dictFloatsAsFloats,
    [DictType(DateTimeType, valueType)],
    DictType(DateTimeType, DictType(StringType, FloatType)),
  );
}

/**
 * A node's field: `(N) → T`, the field named, which the declaration checked
 * is of the type given — read through a recursive node.
 *
 * @param nodeType - The node's type: a Struct, or a RecursiveType of one
 * @param field - The field
 * @param type - Its type
 * @returns The reader
 */
function fieldOf<T extends EastType>(nodeType: EastType, field: string, type: T): FunctionExpr<[EastType], T> {
  const read: EastType = type;
  return functionAt<[EastType], T>(East.function([nodeType], read, (_$, node) => East.field(node, field, read)), [nodeType], type);
}

/**
 * A node rebuilt: `(N) → N`, each field named given what its function makes
 * of the node, every other field as it is — a field at a time, each step
 * calling the one before it.
 *
 * @param nodeType - The node's type: a Struct, or a RecursiveType of one
 * @param fields - The fields rebuilt, each by a function of the node
 * @returns The rebuild
 */
function rebuiltNode(nodeType: EastType, fields: Readonly<Record<string, FunctionExpr<[EastType], EastType>>>): FunctionExpr<[EastType], EastType> {
  return Object.entries(fields).reduce<FunctionExpr<[EastType], EastType>>(
    (before, [field, make]) => East.function([nodeType], nodeType, ($, node) => {
      const earlier = $.const(before);
      const value = $.const(make);
      const held = $.let(earlier(node));
      return East.withField(held, field, value(node));
    }),
    East.function([nodeType], nodeType, (_$, node) => node),
  );
}

/**
 * A node with one field replaced: `(N, F) → N`.
 *
 * @param nodeType - The node's type: a Struct, or a RecursiveType of one
 * @param field - The field
 * @param type - Its type, `F`
 * @returns The rebuild
 */
function withField(nodeType: EastType, field: string, type: EastType): FunctionExpr<[EastType, EastType], EastType> {
  return East.function([nodeType, type], nodeType, (_$, node, value) => East.withField(node, field, value));
}

/**
 * An item of a collection as its entry carries it: `(I) → P`, the item placed
 * in the variants of the collection's place, nesting as the declaration
 * nests (`.item .members .load 0.82`) — a case at a time, from the item out,
 * each step calling the one before it.
 *
 * @param decl - The declaration
 * @param collection - The collection
 * @param itemType - Its items' type
 * @param entryValue - The entry value, `P`
 * @returns The placing
 */
function placedItem(decl: NestedDeclaration, collection: NestedCollection, itemType: EastType, entryValue: EntryValueType): FunctionExpr<[EastType], EntryValueType> {
  // The cases from the item out: its field in its group's places, then each rows field in its parent's.
  const cases: { readonly name: string; readonly type: EastType }[] = [];
  for (let group = decl.groups[collection.group]!, name = collection.field; ;) {
    cases.push({ name, type: group.places });
    if (group.parent === undefined) break;
    name = group.parent.field;
    group = decl.groups[group.parent.group]!;
  }
  cases.push({ name: 'item', type: entryValue });
  const placed = cases.reduce<FunctionExpr<[EastType], EastType>>(
    (inner, at) => East.function([itemType], at.type, ($, item) => {
      const within = $.const(inner);
      return East.inCase(at.type, at.name, within(item));
    }),
    East.function([itemType], itemType, (_$, item) => item),
  );
  return functionAt<[EastType], EntryValueType>(placed, [itemType], entryValue);
}

/** The empty collection a lean node holds in place of a listed one: `(N) → Dict<…>`, empty. */
function emptied(nodeType: EastType, type: DictType<EastType, EastType>): FunctionExpr<[EastType], EastType> {
  return East.function([nodeType], type, () => new Map());
}

/**
 * A node of a collection's own group, its values as Floats: `(N) → Dict<DateTime, Float>`.
 *
 * @param nodeType - The group's node type
 * @param collection - The collection, whose group it is
 * @param numeric - Its values' kind
 * @returns The node's values
 */
function valuesAsFloats(nodeType: EastType, collection: NestedValues, numeric: 'Float' | 'Integer'): FunctionExpr<[EastType], DictType<DateTimeType, FloatType>> {
  const holding = fieldOf(nodeType, collection.field, DictType(DateTimeType, collection.valueType));
  const asFloats = floatsOf(collection.valueType, numeric);
  return East.function([nodeType], DictType(DateTimeType, FloatType), ($, node) => {
    const held = $.const(holding);
    const floats = $.const(asFloats);
    return floats(held(node));
  });
}

/** A node above a collection's group, which holds none of its values: `(N) → Dict<DateTime, Float>`, empty. */
function noValues(nodeType: EastType): FunctionExpr<[EastType], DictType<DateTimeType, FloatType>> {
  return East.function([nodeType], DictType(DateTimeType, FloatType), () => new Map());
}

// ── A row's nodes ─────────────────────────────────────────────────────────────

/**
 * Each group's nodes from the row: `(V) → Array<NodeAt>`, the row's own the
 * row, and each other group's its parent group's nodes' child rows under its
 * field — beside `recursive()`, with every row beneath them through it, by
 * `flattenTree` — each with its keys and the node above it.
 */
function groupNodes(decl: NestedDeclaration, shapes: NestedShapes, rowType: EastType): readonly NodesOf[] {
  const nodes: NodesOf[] = [];
  for (const group of decl.groups) {
    const nodeAt = ArrayType(NodeAtType(shapes, group.type));
    const make = nodeAtOf(shapes, group.type);
    if (group.parent === undefined) {
      nodes.push(East.function([rowType], nodeAt, ($, row) => {
        const at = $.const(make);
        return [at([], none, row)];
      }));
      continue;
    }
    const parent = decl.groups[group.parent.group]!;
    const above = nodes[parent.index]!;
    // The group's rows by their keys, each key an id of the index's under the group's case (#1540).
    const keyed = keyedOf(group);
    const rowsType = DictType(keyed.type, group.type);
    const rowsOf = fieldOf(parent.type, group.parent.field, rowsType);
    const idOf = idIn(decl, keyed.idCase, keyed.type);
    const parentGroup = BigInt(parent.index);
    const ownGroup = BigInt(group.index);
    if (group.through === undefined) {
      nodes.push(East.function([rowType], nodeAt, ($, row) => {
        const up = $.const(above);
        const rows = $.const(rowsOf);
        const id = $.const(idOf);
        const nodeAt = $.const(make);
        return up(row).flatMap((_$, at) => rows(at.node).toArray((_$, node, key) =>
          nodeAt(at.path.concat([id(key)]), some({ path: at.path, group: parentGroup }), node)));
      }));
      continue;
    }
    const deeper = fieldOf(group.type, group.through, rowsType);
    nodes.push(East.function([rowType], nodeAt, ($, row) => {
      const up = $.const(above);
      const rows = $.const(rowsOf);
      const beneath = $.const(deeper);
      const id = $.const(idOf);
      const keysOver = $.const(shapes.fns.keysAbove);
      const nodeAt = $.const(make);
      return up(row).flatMap((_$, at) => rows(at.node).flattenTree((_$, node) => beneath(node)).map(($2, entry) => {
        const ids = $2.let(entry.path.map((_$, key) => id(key)), shapes.KeysType);
        return nodeAt(
          at.path.concat(ids),
          // A node's parent: the row above it in this walk, or the parent group's node holding the walk's root.
          some(keysOver(ids).match({
            some: (_$, keys) => ({ path: at.path.concat(keys), group: ownGroup }),
            none: () => ({ path: at.path, group: parentGroup }),
          })),
          entry.node,
        );
      }));
    }));
  }
  return nodes;
}

/** A group's nodes from a row, as a function a part is given: `(V) → Array<NodeAt>`. */
function WalkType(types: Pick<NestedTypes, 'shapes' | 'rowType'>, group: NestedGroup) {
  return FunctionType([types.rowType], ArrayType(NodeAtType(types.shapes, group.type)));
}

/** What a group's nodes are keyed by beneath the node holding them: every group's but the row's. */
function keyedOf(group: NestedGroup): NonNullable<NestedGroup['keyed']> {
  if (group.keyed === undefined) throw new Error('a nested series index\'s row is keyed by its record, not beneath a node');
  return group.keyed;
}

/**
 * A key as the index's id (#1540): `(K) → Id`, the key under its collection's
 * case of the index's ids, in its own type.
 *
 * @param decl - The checked declaration
 * @param idCase - The collection's case of the index's ids
 * @param keyType - The collection's Dict's key type
 * @returns The wrapping
 */
function idIn(decl: NestedDeclaration, idCase: string, keyType: EastType): FunctionExpr<[EastType], EastType> {
  const idType: EastType = decl.idType;
  return East.function([keyType], idType, (_$, key) => East.inCase(idType, idCase, key));
}

/**
 * An id's key (#1540): `(Id) → K`, the key out of its collection's case of the
 * index's ids. The inverse of {@link idIn}.
 *
 * @param decl - The checked declaration
 * @param idCase - The collection's case of the index's ids
 * @param keyType - The collection's Dict's key type
 * @returns The unwrapping
 */
function idOut(decl: NestedDeclaration, idCase: string, keyType: EastType): FunctionExpr<[EastType], EastType> {
  const idType: EastType = decl.idType;
  return East.function([idType], keyType, (_$, id) => (id as unknown as VariantExpr<Record<string, EastType>>).unwrap(idCase) as never);
}

// ── A program's kit ───────────────────────────────────────────────────────────

/** `(tile, start, end, what, startOf, nextOf) → Array<TileFiling>`: `placedFilingsOver`'s type. */
const FileFnType = FunctionType(
  [RecordLevelType, OptionType(DateTimeType), OptionType(DateTimeType), StringType, TileStepFnType, TileStepFnType], ArrayType(TileFilingType));

/** `(tile, start, end, what, startOf, nextOf) → Array<TileShare>`: `placedSharesOver`'s type. */
const ShareFnType = FunctionType(
  [RecordLevelType, OptionType(DateTimeType), OptionType(DateTimeType), StringType, TileStepFnType, TileStepFnType], ArrayType(TileShareType));

/** `(shares) → Dict<tile, Totals>`: `sharedTotals`' type. */
const TotalledFnType = FunctionType([ArrayType(TileShareType)], DictType(DateTimeType, RecordNestedTotalsType));

/** `(instants, level, startOf) → Dict<tile, Totals>`: `instantTotals`' type. */
const CountedFnType = FunctionType([SetType(DateTimeType), RecordLevelType, TileStepFnType], DictType(DateTimeType, RecordNestedTotalsType));

/** `(values, level, startOf) → Dict<tile, Totals>`: `valueTotals`' type. */
const SummedFnType = FunctionType(
  [DictType(DateTimeType, FloatType), RecordLevelType, TileStepFnType], DictType(DateTimeType, RecordNestedTotalsType));

/** `(values, level, startOf) → Dict<tile, Totals>`: `dictValueTotals`' type (#1983). */
const KeyedSummedFnType = FunctionType(
  [DictType(DateTimeType, DictType(StringType, FloatType)), RecordLevelType, TileStepFnType], DictType(DateTimeType, RecordNestedTotalsType));

/** `(tiles, level, nextOf) → Within`: `tilesWithin`'s type. */
const WithinFnType = FunctionType([SetType(DateTimeType), RecordLevelType, TileStepFnType], WithinType);

/** `(instants, levels, startOf, nextOf) → SubtotalTiles`: `subtotalTiles`' type. */
const LevelsWithinFnType = FunctionType([SetType(DateTimeType), ArrayType(RecordLevelType), TileStepFnType, TileStepFnType], SubtotalTilesType);

// ── The shapes an index's ids make ────────────────────────────────────────────

/**
 * The shapes of a nested series index that hold its ids (#1540): a child
 * row's key on the way from a row down to a node, each in its own type under
 * its collection's case. They are the index's own, made once of its ids and
 * of its key's path and item types, with the functions over them, each built
 * the first time it is read.
 *
 * @param id - The index's ids (e3-types' `NestedIdType`)
 * @param PathType - Its key's path type, over those ids
 * @param ItemType - Its key's item type, over them
 * @returns The shapes, and the functions over them
 */
function shapesFor(id: EastType, PathType: ReturnType<typeof NestedPathType<EastType>>, ItemType: ReturnType<typeof NestedItemType<EastType, EastType>>) {
  /** A node's keys, from the row down to it, as a row's tree is walked: an Array, which a key may not hold. */
  const KeysType = ArrayType(id);
  /** A node of a row's tree: its keys, and its group, which tells nodes of two groups at one path apart. */
  const NodeKeyType = StructType({ path: KeysType, group: IntegerType });
  /** A node's items' shares of the summary tiles they touch. */
  const NodeSharesType = StructType({ path: KeysType, shares: ArrayType(TileShareType) });
  /** A node of the tree from a row down to a collection of values rolled up: where it is, the node above it, and its own values as Floats. */
  const SubtotalNodeType = StructType({ key: NodeKeyType, parent: OptionType(NodeKeyType), own: DictType(DateTimeType, FloatType) });
  /** A parent's subtotal: its path, the rollup, the level and the tile. */
  const SubtotalKeyType = StructType({ path: PathType, rollup: RecordRollupType, level: RecordLevelType, tile: DateTimeType });
  /** A node's result, carried to its parent: what it draws, and the subtotals of every parent at or beneath it. */
  const ComposedType = StructType({ draws: DictType(DrawKeyType, FloatType), subtotals: DictType(SubtotalKeyType, FloatType) });
  /** Where a node's items are filed: its collection's place and its path, as an entry's key holds them. */
  const NodePlaceType = StructType({ collection: RecordNestedPathType, path: PathType });
  /** `(keys) → Path`: `pathOf`'s type. */
  const PathFnType = FunctionType([KeysType], PathType);
  /** `(nodes, rollups, levels, tiles, startOf, nextOf) → Dict<SubtotalKey, Float>`: `subtotalsOf`' type. */
  const SubtotalsFnType = FunctionType(
    [ArrayType(SubtotalNodeType), ArrayType(RecordRollupType), ArrayType(RecordLevelType), SubtotalTilesType, TileStepFnType, TileStepFnType],
    DictType(SubtotalKeyType, FloatType));
  /**
   * A program's kit: the functions its parts call, bound once in the program's
   * body and handed to every part ({@link programKit}), so a program holds each
   * once, however many of its parts call it. A function stepping through the
   * tiles is given the kit's `startOf` and `nextOf` by its caller.
   */
  const KitType = StructType({
    /** `tileStart` */
    startOf: TileStepFnType,
    /** `tileNext` */
    nextOf: TileStepFnType,
    /** `pathOf` */
    path: PathFnType,
    /** Where an item is filed: `placedFilingsOver` */
    file: FileFnType,
    /** An item's shares of the tiles it touches: `placedSharesOver` */
    share: ShareFnType,
    /** `sharedTotals` */
    totalled: TotalledFnType,
    /** `instantTotals` */
    counted: CountedFnType,
    /** `valueTotals` */
    summed: SummedFnType,
    /** `dictValueTotals` */
    keyedSummed: KeyedSummedFnType,
    /** `tilesWithin` */
    within: WithinFnType,
    /** `subtotalTiles` */
    levelsWithin: LevelsWithinFnType,
    /** `subtotalsOf` */
    subtotals: SubtotalsFnType,
  });
  const fns = lazyBuilds({
    /** `(keys) → Path`: a node's keys as a key holds them, folded from the last. */
    get pathOf() {
      return East.function([KeysType], PathType, ($, keys) => {
        const end = $.const(variant('end', null), PathType);
        return keys.reverse().reduce((_$, rest, key) => variant('step', { key, rest }) as never, end);
      });
    },
    /** `(path) → keys`: a node's keys out of a key's path, from the row down — the inverse of `pathOf`. */
    get keysOf() {
      return East.function([PathType], KeysType, ($, path) => {
        const keys = $.let([], KeysType);
        const at = $.let(path);
        $.while(true, ($2, label) => {
          $2.match(at.unwrap(), {
            step: ($3, step) => {
              $3(keys.pushLast(step.key));
              $3.assign(at, step.rest);
            },
            end: ($3) => {
              $3.break(label);
            },
          });
        });
        return keys;
      });
    },
    /** `(keys) → Option<keys>`: the keys of the node above, within a walk of a Dict's rows; none for one of its own. */
    get keysAbove() {
      return keysAboveOf(KeysType);
    },
    /**
     * `(node, children, rollups, levels, tiles, startOf, nextOf) → Composed`: a node's
     * result, at the tiles asked for. One holding values of its own draws them,
     * and keeps no subtotal; one holding none draws its children's, and keeps what
     * it draws, where it draws, as its subtotals. Either way, it carries every
     * subtotal beneath it on to its parent.
     */
    get composed() {
      return East.function(
        [SubtotalNodeType, ArrayType(ComposedType), ArrayType(RecordRollupType), ArrayType(RecordLevelType), SubtotalTilesType, TileStepFnType, TileStepFnType],
        ComposedType,
        ($, node, children, rollups, levels, tiles, startOf, nextOf) => {
          const own = $.const(NESTED_FNS.ownDraws);
          const gathered = $.const(NESTED_FNS.childDraws);
          const path = $.const(fns.pathOf);
          const beneath = $.let(children.flatMap((_$, child) => child.subtotals.toArray((_$, value, key) => ({ key, value })))
            .toDict((_$, subtotal) => subtotal.key, (_$, subtotal) => subtotal.value));
          $.if(East.greater(node.own.size(), 0n), ($) => {
            $.return({ draws: own(node.own, rollups, levels, tiles, startOf, nextOf), subtotals: beneath });
          });
          const draws = $.let(gathered(children.map((_$, child) => child.draws)));
          const here = $.let(path(node.key.path));
          $(beneath.unionInPlace(draws.toDict(
            (_$, _value, key) => ({ path: here, rollup: key.rollup, level: key.level, tile: key.tile }),
            (_$, value) => value,
          )));
          return { draws, subtotals: beneath };
        },
      );
    },
    /**
     * `(nodes, rollups, levels, tiles, startOf, nextOf) → Dict<SubtotalKey, Float>`:
     * every parent's subtotals of a collection of values at the tiles asked for,
     * composed bottom-up by `toTree` over the nodes from the row down to the
     * collection, each node's result carried to its parent. A tile no
     * descendant's value touches has none.
     */
    get subtotalsOf() {
      return East.function(SubtotalsFnType.inputs, SubtotalsFnType.output, ($, nodes, rollups, levels, tiles, startOf, nextOf) => {
        const compose = $.const(fns.composed);
        const roots = $.let(nodes.toTree(ComposedType, (_$, node) => node.key, (_$, node) => node.parent,
          (_$, node, _i, children) => compose(node, children, rollups, levels, tiles, startOf, nextOf)));
        return roots.flatMap((_$, root) => root.subtotals.toArray((_$, value, key) => ({ key, value })))
          .toDict((_$, subtotal) => subtotal.key, (_$, subtotal) => subtotal.value);
      });
    },
    /** `subtotalsOf`, as a kit holds it where none of its program's parts calls it: one of its type making nothing. */
    get noSubtotals() {
      return East.function(SubtotalsFnType.inputs, SubtotalsFnType.output, () => new Map());
    },
  });
  return { id, KeysType, PathType, ItemType, NodeKeyType, NodeSharesType, SubtotalNodeType, SubtotalKeyType, ComposedType, NodePlaceType, KitType, fns };
}

/** The shapes of a nested series index that hold its ids ({@link shapesFor}). */
type NestedShapes = ReturnType<typeof shapesFor>;
/** A node's keys, from the row down to it ({@link shapesFor}). */
type KeysType = NestedShapes['KeysType'];
/** A node's items' shares of the summary tiles they touch ({@link shapesFor}). */
type NodeSharesType = NestedShapes['NodeSharesType'];
/** A node of the tree from a row down to a collection of values rolled up ({@link shapesFor}). */
type SubtotalNodeType = NestedShapes['SubtotalNodeType'];
/** A program's kit ({@link shapesFor}). */
type KitType = NestedShapes['KitType'];

/** A function of a program's kit only some parts call, by its name: every part calls the tiles' steps and a path's. */
type KitName = 'file' | 'share' | 'totalled' | 'counted' | 'summed' | 'keyedSummed' | 'within' | 'levelsWithin' | 'subtotals';



/** Each function of a kit only some parts call that every index shares, as they call it: each read the first time a kit holds it (#1466). */
export const KIT_CALLED = lazyBuilds({
  get file() { return TILE_FNS.placedFilingsOver; },
  get share() { return TILE_FNS.placedSharesOver; },
  get totalled() { return NESTED_FNS.sharedTotals; },
  get counted() { return NESTED_FNS.instantTotals; },
  get summed() { return NESTED_FNS.valueTotals; },
  get keyedSummed() { return NESTED_FNS.dictValueTotals; },
  get within() { return NESTED_FNS.tilesWithin; },
  get levelsWithin() { return NESTED_FNS.subtotalTiles; },
});

/**
 * Each function of a kit only some parts call that every index shares, as a
 * kit holds it where none of its program's parts calls it: one of its type
 * making nothing, so a program holds only the functions its parts call. Each
 * built the first time a kit holds it ({@link lazyBuilds}, #1466). A parent's
 * subtotals are an index's own, over its ids ({@link shapesFor}).
 */
export const KIT_UNCALLED = lazyBuilds({
  get file() { return East.function(FileFnType.inputs, FileFnType.output, () => []); },
  get share() { return East.function(ShareFnType.inputs, ShareFnType.output, () => []); },
  get totalled() { return East.function(TotalledFnType.inputs, TotalledFnType.output, () => new Map()); },
  get counted() { return East.function(CountedFnType.inputs, CountedFnType.output, () => new Map()); },
  get summed() { return East.function(SummedFnType.inputs, SummedFnType.output, () => new Map()); },
  get keyedSummed() { return East.function(KeyedSummedFnType.inputs, KeyedSummedFnType.output, () => new Map()); },
  get within() { return East.function(WithinFnType.inputs, WithinFnType.output, () => variant('all', null)); },
  get levelsWithin() { return East.function(LevelsWithinFnType.inputs, LevelsWithinFnType.output, () => variant('all', null)); },
});

/**
 * A program's kit ({@link shapesFor}): `() → Kit`, each function its parts
 * call bound once — the tiles' steps and a path's always, each other the parts
 * name, and in place of each they do not, one making nothing.
 *
 * @param shapes - The index's shapes
 * @param calls - What the program's parts call of the kit, beside the tiles' steps and a path's
 * @returns The kit
 */
function programKit(shapes: NestedShapes, calls: ReadonlySet<KitName>): CallableFunctionExpr<[], KitType> {
  const { KitType, fns } = shapes;
  const kit = {
    startOf: TILE_FNS.tileStart,
    nextOf: TILE_FNS.tileNext,
    path: fns.pathOf,
    file: calls.has('file') ? KIT_CALLED.file : KIT_UNCALLED.file,
    share: calls.has('share') ? KIT_CALLED.share : KIT_UNCALLED.share,
    totalled: calls.has('totalled') ? KIT_CALLED.totalled : KIT_UNCALLED.totalled,
    counted: calls.has('counted') ? KIT_CALLED.counted : KIT_UNCALLED.counted,
    summed: calls.has('summed') ? KIT_CALLED.summed : KIT_UNCALLED.summed,
    keyedSummed: calls.has('keyedSummed') ? KIT_CALLED.keyedSummed : KIT_UNCALLED.keyedSummed,
    within: calls.has('within') ? KIT_CALLED.within : KIT_UNCALLED.within,
    levelsWithin: calls.has('levelsWithin') ? KIT_CALLED.levelsWithin : KIT_UNCALLED.levelsWithin,
    subtotals: calls.has('subtotals') ? fns.subtotalsOf : fns.noSubtotals,
  };
  return East.function([], KitType, () => kit);
}

// ── What a write's patch touches ──────────────────────────────────────────────

/**
 * What a write's patch touched of a node: `replaced` — a replace on the way,
 * so the row is compared whole — `unchanged`, or the node before and after,
 * holding of its collections and child rows only what the patch names.
 *
 * @param node - The node's type
 * @returns The variant type
 */
export function NestedTouchedType(node: EastType) {
  return VariantType({ replaced: NullType, unchanged: NullType, touched: StructType({ held: node, next: node }) });
}

/** A node's walk: `(N, N, Patch) → Touched`, given the node before and after a write and the patch between them. */
type NodeWalk = FunctionExpr<[EastType, EastType, EastType], ReturnType<typeof NestedTouchedType>>;

/**
 * A Dict's walk: `(D, D, Patch) → Option<{ held, next }>`, given the Dict
 * before and after a write and the patch between them, what the patch names
 * of each; none where it was replaced.
 */
type DictWalk = FunctionExpr<[EastType, EastType, EastType], OptionType<StructType<{ held: EastType; next: EastType }>>>;

/**
 * A Dict's patch, as East types it: `unchanged`, a `replace`, or an op a key —
 * an `insert` or a `delete` of a value, or an `update` by the value's patch.
 *
 * @param keyType - The Dict's key type
 * @param valueType - Its value type
 * @returns The patch type
 * @throws {Error} When it is not East's own
 */
function dictPatchType<K extends EastType, V extends EastType>(keyType: K, valueType: V) {
  const dictType = DictType(keyType, valueType);
  const patchType = VariantType({
    unchanged: NullType,
    replace: StructType({ before: dictType, after: dictType }),
    patch: DictType(keyType, VariantType({ insert: valueType, delete: valueType, update: patchTypeOf(valueType) })),
  });
  if (!sameEastType(patchType, patchTypeOf(dictType))) {
    throw new Error(`a nested series index's patch of ${printType(dictType)} is not East's ${printType(patchTypeOf(dictType))}`);
  }
  return patchType;
}

/**
 * A collection's walk ({@link DictWalk}): the items its patch names, before
 * and after — one inserted after, one deleted before, one updated both.
 *
 * @param keyType - The collection's key type
 * @param itemType - Its items' type
 * @returns The walk
 */
function touchedItems(keyType: EastType, itemType: EastType): DictWalk {
  const dictType = DictType(keyType, itemType);
  const patchType = dictPatchType(keyType, itemType);
  const pairType = StructType<{ held: EastType; next: EastType }>({ held: dictType, next: dictType });
  return East.function([dictType, dictType, patchType], OptionType(pairType), ($, held, next, patch) => {
    $.match(patch, {
      unchanged: ($) => {
        $.return(some({ held: new Map(), next: new Map() }));
      },
      replace: ($) => {
        $.return(none);
      },
      patch: ($, ops) => {
        $.return(some({
          held: ops.filterMap((_$, _op, key) => held.tryGet(key)),
          next: ops.filterMap((_$, _op, key) => next.tryGet(key)),
        }));
      },
    });
    return none;
  });
}

/**
 * Child rows' walk ({@link DictWalk}): the rows their patch names, before and
 * after — one inserted or deleted whole, with everything beneath it, one
 * updated as its own walk leaves it — and none where one on the way was
 * replaced.
 *
 * @param keyType - The child rows' Dict's key type
 * @param nodeType - The child rows' type
 * @param walk - Their walk
 * @returns The walk
 */
function touchedRows(keyType: EastType, nodeType: EastType, walk: NodeWalk): DictWalk {
  const rowsType = DictType(keyType, nodeType);
  const patchType = dictPatchType(keyType, nodeType);
  const pairType = StructType<{ held: EastType; next: EastType }>({ held: rowsType, next: rowsType });
  return East.function([rowsType, rowsType, patchType], OptionType(pairType), ($, held, next, patch) => {
    const child = $.const(walk);
    $.match(patch, {
      unchanged: ($) => {
        $.return(some({ held: new Map(), next: new Map() }));
      },
      replace: ($) => {
        $.return(none);
      },
      patch: ($, ops) => {
        const before = $.let(new Map(), rowsType);
        const after = $.let(new Map(), rowsType);
        $.for(ops, ($, op, key) => {
          $.match(op, {
            insert: ($) => {
              $(after.insert(key, next.get(key)));
            },
            delete: ($) => {
              $(before.insert(key, held.get(key)));
            },
            update: ($, rowPatch) => {
              $.match(child(held.get(key), next.get(key), rowPatch), {
                replaced: ($) => {
                  $.return(none);
                },
                unchanged: () => {},
                touched: ($, both) => {
                  $(before.insert(key, both.held));
                  $(after.insert(key, both.next));
                },
              });
            },
          });
        });
        $.return(some({ held: before, next: after }));
      },
    });
    return none;
  });
}

/**
 * A recursive node's walk ({@link NodeWalk}): East patches a recursive type
 * only whole, so a change of one is a replace.
 *
 * @param nodeType - The node's type
 * @returns The walk
 * @throws {Error} When its patch is not East's own
 */
function touchedRecursive(nodeType: EastType): NodeWalk {
  const patchType = VariantType({ unchanged: NullType, replace: StructType({ before: nodeType, after: nodeType }) });
  if (!sameEastType(patchType, patchTypeOf(nodeType))) {
    throw new Error(`a nested series index's patch of ${printType(nodeType)} is not East's ${printType(patchTypeOf(nodeType))}`);
  }
  const touchedType = NestedTouchedType(nodeType);
  return East.function([nodeType, nodeType, patchType], touchedType, ($, _held, _next, patch) => {
    $.match(patch, {
      unchanged: ($) => {
        $.return(variant('unchanged', null));
      },
      replace: ($) => {
        $.return(variant('replaced', null));
      },
    });
    return variant('replaced', null);
  });
}

/** A field of a node a write's patch may name — a collection's or child rows' — with its Dict's type and walk. */
interface FieldWalk {
  readonly field: string;
  readonly type: EastType;
  readonly walk: DictWalk;
}

/**
 * A struct node's walk ({@link NodeWalk}): each field holding a collection or
 * child rows walked by its patch in turn, and the node rebuilt holding what
 * each walk leaves; every other field as it is.
 *
 * @param nodeType - The node's type, a Struct
 * @param fields - Its fields' walks
 * @returns The walk
 * @throws {Error} When its patch is not East's own
 */
function touchedStruct(nodeType: EastType, fields: readonly FieldWalk[]): NodeWalk {
  if (nodeType.type !== 'Struct') throw new Error(`a nested series index's node is a Struct, not ${nodeType.type}`);
  // In the node's order, as a list, as East's own patch type lists them (#1574)
  const patchesType = StructType(Object.entries(nodeType.fields).map(([name, type]) => [name, patchTypeOf(type)] as const));
  const patchType = VariantType({ unchanged: NullType, replace: StructType({ before: nodeType, after: nodeType }), patch: patchesType });
  if (!sameEastType(patchType, patchTypeOf(nodeType))) {
    throw new Error(`a nested series index's patch of ${printType(nodeType)} is not East's ${printType(patchTypeOf(nodeType))}`);
  }
  const pairType = StructType({ held: nodeType, next: nodeType });
  // Each field in turn, the node before and after holding what the walks before it left; none once one was replaced.
  const walked = fields.reduce(
    (before, at) => {
      const read = fieldOf(nodeType, at.field, at.type);
      const patchOf = fieldOf(patchesType, at.field, patchTypeOf(at.type));
      const put = withField(nodeType, at.field, at.type);
      return East.function([pairType, patchesType], OptionType(pairType), ($, pair, patches) => {
        const earlier = $.const(before);
        const readFn = $.const(read);
        const patchFn = $.const(patchOf);
        const walkFn = $.const(at.walk);
        const putFn = $.const(put);
        $.match(earlier(pair, patches), {
          some: ($, so) => {
            $.match(walkFn(readFn(so.held), readFn(so.next), patchFn(patches)), {
              some: ($, both) => {
                $.return(some({ held: putFn(so.held, both.held), next: putFn(so.next, both.next) }));
              },
              none: () => {},
            });
          },
          none: () => {},
        });
        return none;
      });
    },
    East.function([pairType, patchesType], OptionType(pairType), (_$, pair) => some(pair)),
  );
  const touchedType = NestedTouchedType(nodeType);
  return East.function([nodeType, nodeType, patchType], touchedType, ($, held, next, patch) => {
    const walk = $.const(walked);
    $.match(patch, {
      unchanged: ($) => {
        $.return(variant('unchanged', null));
      },
      replace: ($) => {
        $.return(variant('replaced', null));
      },
      patch: ($, patches) => {
        $.match(walk({ held, next }, patches), {
          some: ($, both) => {
            $.return(variant('touched', both));
          },
          none: () => {},
        });
      },
    });
    return variant('replaced', null);
  });
}

/**
 * The row's walk ({@link NodeWalk}): each group's from its child groups' — a
 * recursive group's, whole.
 *
 * @param decl - The checked declaration
 * @returns The row's walk
 */
function rowWalk(decl: NestedDeclaration): NodeWalk {
  const walks: NodeWalk[] = [];
  for (const group of [...decl.groups].reverse()) {
    if (group.type.type !== 'Struct') {
      walks[group.index] = touchedRecursive(group.type);
      continue;
    }
    walks[group.index] = touchedStruct(group.type, [
      ...group.collections.map((collection): FieldWalk => {
        const type = filledType(collection);
        return { field: collection.field, type, walk: touchedItems(type.key, type.value) };
      }),
      ...group.rows.map((child): FieldWalk => {
        const childGroup = decl.groups[child.group]!;
        const keyType = keyedOf(childGroup).type;
        return { field: child.field, type: DictType(keyType, childGroup.type), walk: touchedRows(keyType, childGroup.type, walks[child.group]!) };
      }),
    ]);
  }
  return walks[0]!;
}

// ── A collection's parts ──────────────────────────────────────────────────────

/** A collection's words in a refusal: the row's key, its place, and the item's key, printed. */
function whatWords(collection: NestedCollection): string {
  return collection.place.join(' ');
}

/** No items or values: a tile's totals before any is counted. */
const NO_SPAN_TOTALS = { count: 0n, ms: 0n };

/** The periods the record's totals are kept at where a declaration names none: a Plan's horizon draws months, quarters and years. */
const DEFAULT_TOTALS: readonly RecordTile[] = Object.freeze<RecordTile[]>(['month', 'quarter', 'year']);

/** A row's tiles, by collection and period: `Dict<{ collection, level, tile }, Totals>`. */
const SpanTotalsType = DictType(NestedSpanKeyType, RecordSummaryTotalsType);
type SpanTotalsType = typeof SpanTotalsType;

/** A group's nodes from a row, as a part is given them: `(V) → Array<NodeAt>`. */
type WalkFnType = ReturnType<typeof WalkType>;

/** A group's collections' entries of a row, a program's part of them: `(K, V, Kit) → Dict<IK, P>`. */
type EntriesPart = CallableFunctionExpr<[EastType, EastType, KitType], EntriesType>;

/**
 * What a write changes of a group's collections' entries, by its patch, a
 * program's part of it: `(K, V, V, V, V, Kit) → { before, after }`, given the
 * row before and after, and the row before and after holding only what the
 * write's patch touched.
 */
type PatchedPart = CallableFunctionExpr<[EastType, EastType, EastType, EastType, EastType, KitType], ChangedType>;

/** A group's collections' tiles of a row, a program's part of the index's span: `(K, V, Kit) → Dict<{ collection, level, tile }, Totals>`. */
type SpanPart = CallableFunctionExpr<[EastType, EastType, KitType], SpanTotalsType>;

/** A collection's entries of a row, given its group's nodes: `(K, V, Nodes, Kit) → Dict<IK, P>`. */
type NodesEntries = CallableFunctionExpr<[EastType, EastType, WalkFnType, KitType], EntriesType>;

/** Things people drag's entries from their shares of a period's tiles: `(K, Level, Array<{ path, shares }>, Kit) → Dict<IK, P>`. */
type SharedEntries = CallableFunctionExpr<[EastType, typeof RecordLevelType, ArrayType<NodeSharesType>, KitType], EntriesType>;

/** Each node's items' shares of a period's tiles, of those asked for: `(K, V, Level, Within, Nodes, Kit) → Array<{ path, shares }>`. */
type NodesShares = CallableFunctionExpr<[EastType, EastType, typeof RecordLevelType, typeof WithinType, WalkFnType, KitType], ArrayType<NodeSharesType>>;

/** A collection of values' totals at a period's tiles, of those asked for: `(K, V, Level, Within, Nodes, Kit) → Dict<IK, P>`. */
type WithinEntries = CallableFunctionExpr<[EastType, EastType, typeof RecordLevelType, typeof WithinType, WalkFnType, KitType], EntriesType>;

/**
 * What a write changes of a collection's entries, by its patch — or moves of
 * its totals and subtotals — given its group's nodes: `(K, V, V, V, V, Nodes,
 * Kit) → { before, after }`, given what a {@link PatchedPart} is.
 */
type NodesChanged = CallableFunctionExpr<[EastType, EastType, EastType, EastType, EastType, WalkFnType, KitType], ChangedType>;

/** A collection's tiles of a row, for the index's span, given its group's nodes: `(K, V, Nodes, Kit) → Dict<{ collection, level, tile }, Totals>`. */
type NodesSpan = CallableFunctionExpr<[EastType, EastType, WalkFnType, KitType], SpanTotalsType>;

/** Every node from the row down to a collection of values' group: `(V, Nodes) → Array<SubtotalNode>`. */
type Gathered = CallableFunctionExpr<[EastType, WalkFnType], ArrayType<SubtotalNodeType>>;

/** Every parent's subtotals of a collection of values: `(K, Array<SubtotalNode>, SubtotalTiles, Kit) → Dict<IK, P>`. */
type SubtotalEntries = CallableFunctionExpr<[EastType, ArrayType<SubtotalNodeType>, typeof SubtotalTilesType, KitType], EntriesType>;

/** `(K, V, Nodes, Kit) → Dict<IK, P>`: parts' entries, one after another, each a function calling the parts before it. */
function nodesUnion(types: NestedTypes, nodesType: WalkFnType, parts: readonly NodesEntries[]): NodesEntries {
  const { KitType } = types.shapes;
  const [first, ...rest] = parts;
  if (first === undefined) return East.function([types.keyType, types.rowType, nodesType, KitType], types.entries, () => new Map());
  return rest.reduce<NodesEntries>((before, part) => East.function([types.keyType, types.rowType, nodesType, KitType], types.entries,
    ($, key, row, nodes, kit) => {
      const all = $.let(before(key, row, nodes, kit));
      $(all.unionInPlace(part(key, row, nodes, kit)));
      return all;
    }), first);
}

/** `(K, Level, shares, Kit) → Dict<IK, P>`: two parts' entries from the same shares, one's then the other's. */
function sharedBoth(types: NestedTypes, first: SharedEntries, second: SharedEntries): SharedEntries {
  const { NodeSharesType, KitType } = types.shapes;
  return East.function([types.keyType, RecordLevelType, ArrayType(NodeSharesType), KitType], types.entries, ($, key, level, shared, kit) => {
    const all = $.let(first(key, level, shared, kit));
    $(all.unionInPlace(second(key, level, shared, kit)));
    return all;
  });
}

/** `(K, V, V, V, V, Nodes, Kit) → { before, after }`: what parts change, one after another, each a function calling the parts before it. */
function changedUnion(types: NestedTypes, nodesType: WalkFnType, parts: readonly NodesChanged[]): NodesChanged {
  const { KitType } = types.shapes;
  const { keyType, rowType, changed } = types;
  const [first, ...rest] = parts;
  if (first === undefined) {
    return East.function([keyType, rowType, rowType, rowType, rowType, nodesType, KitType], changed, () => ({ before: new Map(), after: new Map() }));
  }
  return rest.reduce<NodesChanged>((before, part) => East.function([keyType, rowType, rowType, rowType, rowType, nodesType, KitType], changed,
    ($, key, held, next, heldTouched, nextTouched, nodes, kit) => {
      const all = $.let(before(key, held, next, heldTouched, nextTouched, nodes, kit));
      const more = $.let(part(key, held, next, heldTouched, nextTouched, nodes, kit));
      $(all.before.unionInPlace(more.before));
      $(all.after.unionInPlace(more.after));
      return all;
    }), first);
}

/** `(K, V, Nodes, Kit) → Dict<{ collection, level, tile }, Totals>`: parts' tiles, one after another, each a function calling the parts before it. */
function spanNodesUnion(types: NestedTypes, nodesType: WalkFnType, parts: readonly NodesSpan[]): NodesSpan {
  const { KitType } = types.shapes;
  const [first, ...rest] = parts;
  if (first === undefined) return East.function([types.keyType, types.rowType, nodesType, KitType], SpanTotalsType, () => new Map());
  return rest.reduce<NodesSpan>((before, part) => East.function([types.keyType, types.rowType, nodesType, KitType], SpanTotalsType,
    ($, key, row, nodes, kit) => {
      const all = $.let(before(key, row, nodes, kit));
      $(all.unionInPlace(part(key, row, nodes, kit)));
      return all;
    }), first);
}

/**
 * A group's collections' entries of a row ({@link EntriesPart}): the group's
 * walk bound once, and given to each collection's.
 *
 * @param types - The index's types
 * @param nodes - The group's walk
 * @param entries - Its collections' entries, given the walk
 * @returns The part
 */
function groupEntries(types: NestedTypes, nodes: NodesOf, entries: NodesEntries): EntriesPart {
  const { KitType } = types.shapes;
  return East.function([types.keyType, types.rowType, KitType], types.entries, ($, key, row, kit) => {
    const walk = $.const(nodes);
    return entries(key, row, walk, kit);
  });
}

/**
 * A group's collections' part of a write's entries, by its patch ({@link
 * PatchedPart}): the group's walk bound once, and given to each collection's.
 *
 * @param types - The index's types
 * @param nodes - The group's walk
 * @param changed - Its collections' parts, given the walk
 * @returns The part
 */
function groupPatched(types: NestedTypes, nodes: NodesOf, changed: NodesChanged): PatchedPart {
  const { KitType } = types.shapes;
  const { keyType, rowType } = types;
  return East.function([keyType, rowType, rowType, rowType, rowType, KitType], types.changed, ($, key, held, next, heldTouched, nextTouched, kit) => {
    const walk = $.const(nodes);
    return changed(key, held, next, heldTouched, nextTouched, walk, kit);
  });
}

/**
 * A group's collections' tiles of a row, for the index's span ({@link
 * SpanPart}): the group's walk bound once, and given to each collection's.
 *
 * @param types - The index's types
 * @param nodes - The group's walk
 * @param span - Its collections' tiles, given the walk
 * @returns The part
 */
function groupSpan(types: NestedTypes, nodes: NodesOf, span: NodesSpan): SpanPart {
  const { KitType } = types.shapes;
  return East.function([types.keyType, types.rowType, KitType], SpanTotalsType, ($, key, row, kit) => {
    const walk = $.const(nodes);
    return span(key, row, walk, kit);
  });
}

/**
 * What a write changes of a collection's entries, by its patch, given its
 * group's nodes ({@link NodesChanged}): the entries of the items or values it
 * touched, before and after, and, where it touched any, what it moves of the
 * collection's totals and subtotals.
 *
 * @param types - The index's types
 * @param nodesType - The group's walk's type
 * @param filed - The collection's items or values filed, given the walk
 * @param moved - What a write moves of its totals and subtotals; none where it keeps neither
 * @returns The collection's part
 */
function patchedWith(types: NestedTypes, nodesType: WalkFnType, filed: NodesEntries, moved: NodesChanged | undefined): NodesChanged {
  const { KitType } = types.shapes;
  const { keyType, rowType, changed } = types;
  if (moved === undefined) {
    return East.function([keyType, rowType, rowType, rowType, rowType, nodesType, KitType], changed,
      ($, key, _held, _next, heldTouched, nextTouched, nodes, kit) => {
        const filing = $.const(filed);
        return { before: filing(key, heldTouched, nodes, kit), after: filing(key, nextTouched, nodes, kit) };
      });
  }
  return East.function([keyType, rowType, rowType, rowType, rowType, nodesType, KitType], changed,
    ($, key, held, next, heldTouched, nextTouched, nodes, kit) => {
      const filing = $.const(filed);
      const before = $.let(filing(key, heldTouched, nodes, kit));
      const after = $.let(filing(key, nextTouched, nodes, kit));
      // Nothing of the collection touched: none of its totals or subtotals moves.
      $.if(East.greater(before.size(), 0n).or(() => East.greater(after.size(), 0n)), ($) => {
        const more = $.let(moved(key, held, next, heldTouched, nextTouched, nodes, kit));
        $(before.unionInPlace(more.before));
        $(after.unionInPlace(more.after));
      });
      return { before, after };
    });
}

/** Things people drag, filed: `(K, V, Nodes, Kit) → Dict<IK, P>`, each item once (or once a year past a year), at the level its length fits, under its node. */
function itemEntries(decl: NestedDeclaration, types: NestedTypes, collection: NestedItems, nodesType: WalkFnType): NodesEntries {
  const placed = placePath(collection.place);
  const { KitType, ItemType } = types.shapes;
  const group = decl.groups[collection.group]!;
  const { keyType, rowType, entryKey, entries, tile } = types;
  const holding = fieldOf(group.type, collection.field, DictType(collection.keyType, collection.itemType));
  const readStart = fieldReader(collection.keyType, collection.itemType, { option: collection.start });
  const readEnd = fieldReader(collection.keyType, collection.itemType, { option: collection.end });
  const place = placedItem(decl, collection, collection.itemType, types.entryValue);
  const asId = idIn(decl, collection.idCase, collection.keyType);
  const words = whatWords(collection);
  return East.function([keyType, rowType, nodesType, KitType], entries, ($, key, row, nodes, kit) => {
    const startOf = $.const(kit.startOf);
    const nextOf = $.const(kit.nextOf);
    const file = $.const(kit.file);
    const path = $.const(kit.path);
    const held = $.const(holding);
    const begins = $.const(readStart);
    const ends = $.const(readEnd);
    const into = $.const(place);
    const idOf = $.const(asId);
    const collectionPath = $.let(placed, RecordNestedPathType);
    return nodes(row).flattenToDict(($, node) => {
      const here = $.let(path(node.path));
      return held(node.node).flattenToDict(($, item, id) => {
        const value = $.let(into(item));
        const filed = $.let(variant('id', idOf(id)), ItemType);
        return file(tile, begins(id, item), ends(id, item), East.str`${East.print(key)} ${words} ${East.print(id)}`, startOf, nextOf).toDict(
          (_$, filing) => East.value({
            collection: collectionPath, row: key, path: here, run: variant('items', null), level: filing.level, tile: filing.tile,
            item: filed as never,
          }, entryKey),
          () => value,
        );
      });
    });
  });
}

/**
 * Things people drag rolled up, filed under every ancestor too: `(K, V,
 * Nodes, Kit) → Dict<IK, P>`, in the run `subtree` of the row and of each node
 * on the way, at the level and tile of the item's own filing, the keys from
 * the ancestor down naming the item.
 */
function itemSubtreeEntries(decl: NestedDeclaration, types: NestedTypes, collection: NestedItems, nodesType: WalkFnType): NodesEntries {
  const placed = placePath(collection.place);
  const { KitType, ItemType } = types.shapes;
  const group = decl.groups[collection.group]!;
  const { keyType, rowType, entryKey, entries, tile } = types;
  const holding = fieldOf(group.type, collection.field, DictType(collection.keyType, collection.itemType));
  const readStart = fieldReader(collection.keyType, collection.itemType, { option: collection.start });
  const readEnd = fieldReader(collection.keyType, collection.itemType, { option: collection.end });
  const place = placedItem(decl, collection, collection.itemType, types.entryValue);
  const asId = idIn(decl, collection.idCase, collection.keyType);
  const words = whatWords(collection);
  return East.function([keyType, rowType, nodesType, KitType], entries, ($, key, row, nodes, kit) => {
    const startOf = $.const(kit.startOf);
    const nextOf = $.const(kit.nextOf);
    const file = $.const(kit.file);
    const path = $.const(kit.path);
    const held = $.const(holding);
    const begins = $.const(readStart);
    const ends = $.const(readEnd);
    const into = $.const(place);
    const idOf = $.const(asId);
    const collectionPath = $.let(placed, RecordNestedPathType);
    return nodes(row).flattenToDict(($, node) => held(node.node).flattenToDict(($, item, id) => {
      const value = $.let(into(item));
      const filings = $.let(file(tile, begins(id, item), ends(id, item), East.str`${East.print(key)} ${words} ${East.print(id)}`, startOf, nextOf));
      const itemId = $.let(idOf(id));
      return East.Array.range(0n, node.path.size()).flattenToDict(($, depth) => {
        const ancestor = $.let(path(node.path.slice(0n, depth)));
        const under = $.let(variant('under', { path: path(node.path.slice(depth, node.path.size())), id: itemId }), ItemType);
        return filings.toDict(
          (_$, filing) => East.value({
            collection: collectionPath, row: key, path: ancestor, run: variant('subtree', null), level: filing.level, tile: filing.tile,
            item: under as never,
          }, entryKey),
          () => value,
        );
      });
    }));
  });
}

/** Things people drag, filed ({@link itemEntries}), and, rolled up, under every ancestor too ({@link itemSubtreeEntries}). */
function itemsFiled(decl: NestedDeclaration, types: NestedTypes, collection: NestedItems, nodesType: WalkFnType): NodesEntries {
  const own = itemEntries(decl, types, collection, nodesType);
  return collection.rollup ? nodesUnion(types, nodesType, [own, itemSubtreeEntries(decl, types, collection, nodesType)]) : own;
}

/**
 * Each node's items' shares of the tiles of a period they touch ({@link
 * NodesShares}), of the tiles asked for — an item that cannot touch them not
 * shared out at all — an item with no start touching none.
 */
function itemShares(decl: NestedDeclaration, types: NestedTypes, collection: NestedItems, nodesType: WalkFnType): NodesShares {
  const { NodeSharesType, KitType } = types.shapes;
  const group = decl.groups[collection.group]!;
  const holding = fieldOf(group.type, collection.field, DictType(collection.keyType, collection.itemType));
  const readStart = fieldReader(collection.keyType, collection.itemType, { option: collection.start });
  const readEnd = fieldReader(collection.keyType, collection.itemType, { option: collection.end });
  const words = whatWords(collection);
  return East.function([types.keyType, types.rowType, RecordLevelType, WithinType, nodesType, KitType], ArrayType(NodeSharesType), ($, key, row, level, within, nodes, kit) => {
    const startOf = $.const(kit.startOf);
    const nextOf = $.const(kit.nextOf);
    const share = $.const(kit.share);
    const held = $.const(holding);
    const begins = $.const(readStart);
    const ends = $.const(readEnd);
    const may = $.const(NESTED_FNS.reaches);
    const kept = $.const(NESTED_FNS.sharesWithin);
    return nodes(row).map((_$, node) => ({
      path: node.path,
      shares: held(node.node).flattenToArray(($, item, id) => {
        const start = $.let(begins(id, item));
        const end = $.let(ends(id, item));
        const shares = $.let([], ArrayType(TileShareType));
        $.if(may(within, start, end), ($) => {
          $.assign(shares, kept(share(level, start, end, East.str`${East.print(key)} ${words} ${East.print(id)}`, startOf, nextOf), within));
        });
        return shares;
      }),
    }));
  });
}

/** Things people drag, totalled from their shares of a period's tiles ({@link SharedEntries}): each node's items' count and milliseconds in each tile of it they touch. */
function itemTotals(types: NestedTypes, collection: NestedItems): SharedEntries {
  const placed = placePath(collection.place);
  const { NodeSharesType, KitType } = types.shapes;
  const { keyType, entryKey, entryValue, entries } = types;
  return East.function([keyType, RecordLevelType, ArrayType(NodeSharesType), KitType], entries, ($, key, level, shared, kit) => {
    const totalled = $.const(kit.totalled);
    const path = $.const(kit.path);
    const collectionPath = $.let(placed, RecordNestedPathType);
    return shared.flattenToDict(($, node) => {
      const here = $.let(path(node.path));
      return totalled(node.shares).toDict(
        (_$, _totals, tile) => East.value({
          collection: collectionPath, row: key, path: here, run: variant('totals', null), level, tile, item: variant('none', null),
        }, entryKey),
        (_$, totals) => East.value(variant('totals', totals), entryValue),
      );
    });
  });
}

/**
 * Things people drag rolled up, each ancestor's totals of its subtree's items,
 * from their shares of a period's tiles ({@link SharedEntries}): in the run
 * `subtreeTotals`.
 */
function itemSubtreeTotals(types: NestedTypes, collection: NestedItems): SharedEntries {
  const placed = placePath(collection.place);
  const { NodeSharesType, KitType } = types.shapes;
  const { keyType, entryKey, entryValue, entries } = types;
  return East.function([keyType, RecordLevelType, ArrayType(NodeSharesType), KitType], entries, ($, key, level, shared, kit) => {
    const totalled = $.const(kit.totalled);
    const path = $.const(kit.path);
    const collectionPath = $.let(placed, RecordNestedPathType);
    // Every node's shares, under each of its ancestors: the row, and each node on the way.
    const beneath = $.let(shared.flatMap((_$, node) => East.Array.range(0n, node.path.size()).flatMap((_$, depth) =>
      node.shares.map((_$, share) => ({ ancestor: path(node.path.slice(0n, depth)), share })))));
    return beneath.groupToArrays((_$, at) => at.ancestor, (_$, at) => at.share).flattenToDict((_$, shares, ancestor) =>
      totalled(shares).toDict(
        (_$, _totals, tile) => East.value({
          collection: collectionPath, row: key, path: ancestor, run: variant('subtreeTotals', null), level, tile,
          item: variant('none', null),
        }, entryKey),
        (_$, totals) => East.value(variant('totals', totals), entryValue),
      ));
  });
}

/** Things people drag's totals from their shares of a period's tiles ({@link itemTotals}), and, rolled up, each ancestor's ({@link itemSubtreeTotals}). */
function itemsTotalled(types: NestedTypes, collection: NestedItems): SharedEntries {
  const own = itemTotals(types, collection);
  return collection.rollup ? sharedBoth(types, own, itemSubtreeTotals(types, collection)) : own;
}

/**
 * `(K, V, Nodes, Kit) → Dict<IK, P>`: things people drag's totals at every
 * tile of each period the index keeps them at — a period's shares, totalled.
 */
function itemsTotalledAll(types: NestedTypes, nodesType: WalkFnType, shares: NodesShares, totals: SharedEntries): NodesEntries {
  const { KitType } = types.shapes;
  const { summary } = types;
  return East.function([types.keyType, types.rowType, nodesType, KitType], types.entries, ($, key, row, nodes, kit) => {
    const shared = $.const(shares);
    const totalled = $.const(totals);
    const periods = $.let([...summary], ArrayType(RecordLevelType));
    return periods.flattenToDict((_$, level) => totalled(key, level, shared(key, row, level, variant('all', null), nodes, kit), kit));
  });
}

/**
 * What a write moves of things people drag's totals ({@link NodesChanged}): at
 * each period the index keeps them at, the totals of the tiles the items it
 * touched touch, of the row before and after.
 */
function itemsMoved(types: NestedTypes, nodesType: WalkFnType, shares: NodesShares, totals: SharedEntries): NodesChanged {
  const { KitType } = types.shapes;
  const { keyType, rowType, entries, changed, summary } = types;
  return East.function([keyType, rowType, rowType, rowType, rowType, nodesType, KitType], changed,
    ($, key, held, next, heldTouched, nextTouched, nodes, kit) => {
      const shared = $.const(shares);
      const totalled = $.const(totals);
      const within = $.const(kit.within);
      const nextOf = $.const(kit.nextOf);
      const periods = $.let([...summary], ArrayType(RecordLevelType));
      const before = $.let(new Map(), entries);
      const after = $.let(new Map(), entries);
      $.for(periods, ($, level) => {
        // The period's tiles the items the patch names touch, before it and after.
        const touched = $.let(
          shared(key, heldTouched, level, variant('all', null), nodes, kit).concat(shared(key, nextTouched, level, variant('all', null), nodes, kit)));
        const at = $.let(within(touched.flattenToSet((_$, node) => node.shares.toSet((_$, share) => share.tile)), level, nextOf));
        $(before.unionInPlace(totalled(key, level, shared(key, held, level, at, nodes, kit), kit)));
        $(after.unionInPlace(totalled(key, level, shared(key, next, level, at, nodes, kit), kit)));
      });
      return { before, after };
    });
}

/**
 * The tiles a row's things people drag touch, at each period the record's
 * totals are kept at, each with how many of them touch it and the milliseconds
 * of it they cover ({@link SpanPart}), an item across a tile's end counted in
 * each — once in each tile of a period it touches, so a period's totals are
 * read as they are kept.
 */
function itemsSpan(types: NestedTypes, collection: NestedItems, nodesType: WalkFnType, levels: readonly RecordLevel[], shares: NodesShares): NodesSpan {
  const placed = placePath(collection.place);
  const { KitType } = types.shapes;
  return East.function([types.keyType, types.rowType, nodesType, KitType], SpanTotalsType, ($, key, row, nodes, kit) => {
    const shared = $.const(shares);
    const totalled = $.const(kit.totalled);
    const at = $.let(placed, RecordNestedPathType);
    const periods = $.let([...levels], ArrayType(RecordLevelType));
    return periods.flattenToDict((_$, period) => totalled(
      shared(key, row, period, variant('all', null), nodes, kit).flatMap((_$, node) => node.shares),
    ).toDict(
      (_$, _totals, tile) => ({ collection: at, level: period, tile }),
      (_$, totals) => ({ count: totals.count, ms: totals.ms }),
    ));
  });
}

/** A collection of values, filed: `(K, V, Nodes, Kit) → Dict<IK, P>`, each value at its instant, at the index's tile. */
function valueEntries(decl: NestedDeclaration, types: NestedTypes, collection: NestedValues, nodesType: WalkFnType): NodesEntries {
  const { KitType } = types.shapes;
  const group = decl.groups[collection.group]!;
  const { keyType, rowType, entryKey, entries, tile } = types;
  const holding = fieldOf(group.type, collection.field, DictType(DateTimeType, collection.valueType));
  const place = placedItem(decl, collection, collection.valueType, types.entryValue);
  const words = whatWords(collection);
  const collectionPlace = placePath(collection.place);
  return East.function([keyType, rowType, nodesType, KitType], entries, ($, key, row, nodes, kit) => {
    const startOf = $.const(kit.startOf);
    const nextOf = $.const(kit.nextOf);
    const file = $.const(kit.file);
    const path = $.const(kit.path);
    const held = $.const(holding);
    const into = $.const(place);
    const collectionPath = $.let(collectionPlace, RecordNestedPathType);
    return nodes(row).flattenToDict(($, node) => {
      const here = $.let(path(node.path));
      return held(node.node).flattenToDict(($, value, at) => {
        const instant = $.let(some(at), OptionType(DateTimeType));
        const placed = $.let(into(value));
        return file(tile, instant, instant, East.str`${East.print(key)} ${words} ${East.print(at)}`, startOf, nextOf).toDict(
          (_$, filing) => East.value({
            collection: collectionPath, row: key, path: here, run: variant('items', null), level: filing.level, tile: filing.tile,
            item: variant('at', at),
          }, entryKey),
          () => placed,
        );
      });
    });
  });
}

/**
 * A node's values' totals in each tile of a level: `(values, level, Kit) →
 * Dict<tile, Totals>` — numbers' carry their values (`valueTotals`);
 * any other's count them (`instantTotals`).
 */
function valuesTotalled(types: NestedTypes, collection: NestedValues) {
  const { KitType } = types.shapes;
  const valuesType = DictType(DateTimeType, collection.valueType);
  const totalsType = DictType(DateTimeType, RecordNestedTotalsType);
  if (collection.numeric !== undefined) {
    const asFloats = floatsOf(collection.valueType, collection.numeric);
    return East.function([valuesType, RecordLevelType, KitType], totalsType, ($, values, level, kit) => {
      const startOf = $.const(kit.startOf);
      const floats = $.const(asFloats);
      const summed = $.const(kit.summed);
      return summed(floats(values), level, startOf);
    });
  }
  if (collection.keyedNumeric !== undefined) {
    const asFloats = dictFloatsOf(collection.valueType, collection.keyedNumeric);
    return East.function([valuesType, RecordLevelType, KitType], totalsType, ($, values, level, kit) => {
      const startOf = $.const(kit.startOf);
      const floats = $.const(asFloats);
      const keyedSummed = $.const(kit.keyedSummed);
      return keyedSummed(floats(values), level, startOf);
    });
  }
  return East.function([valuesType, RecordLevelType, KitType], totalsType, ($, values, level, kit) => {
    const startOf = $.const(kit.startOf);
    const counted = $.const(kit.counted);
    return counted(values.keys(), level, startOf);
  });
}

/**
 * A collection of values, totalled ({@link WithinEntries}): each node's
 * values in each tile of a period, of the tiles asked for: how many, and, for
 * numbers, their sum, the least, the greatest and the latest.
 */
function valueTotalsOf(decl: NestedDeclaration, types: NestedTypes, collection: NestedValues, nodesType: WalkFnType): WithinEntries {
  const placed = placePath(collection.place);
  const { KitType } = types.shapes;
  const group = decl.groups[collection.group]!;
  const { keyType, rowType, entryKey, entryValue, entries } = types;
  const holding = fieldOf(group.type, collection.field, DictType(DateTimeType, collection.valueType));
  const totalsOf = valuesTotalled(types, collection);
  return East.function([keyType, rowType, RecordLevelType, WithinType, nodesType, KitType], entries, ($, key, row, level, within, nodes, kit) => {
    const nextOf = $.const(kit.nextOf);
    const path = $.const(kit.path);
    const held = $.const(holding);
    const totalled = $.const(totalsOf);
    const collectionPath = $.let(placed, RecordNestedPathType);
    return nodes(row).flattenToDict(($, node) => {
      const here = $.let(path(node.path));
      const values = $.let(held(node.node));
      const counted = $.let(within.match({
        all: () => values,
        only: (_$, span) => span.tiles.flattenToDict((_$, tile) => values.range({ from: tile, to: nextOf(level, tile) })),
      }));
      return totalled(counted, level, kit).toDict(
        (_$, _totals, tile) => East.value({
          collection: collectionPath, row: key, path: here, run: variant('totals', null), level, tile, item: variant('none', null),
        }, entryKey),
        (_$, totals) => East.value(variant('totals', totals), entryValue),
      );
    });
  });
}

/** `(K, V, Nodes, Kit) → Dict<IK, P>`: a collection of values' totals at every tile of each period the index keeps them at. */
function valuesTotalledAll(types: NestedTypes, nodesType: WalkFnType, totals: WithinEntries): NodesEntries {
  const { KitType } = types.shapes;
  const { summary } = types;
  return East.function([types.keyType, types.rowType, nodesType, KitType], types.entries, ($, key, row, nodes, kit) => {
    const totalled = $.const(totals);
    const periods = $.let([...summary], ArrayType(RecordLevelType));
    return periods.flattenToDict((_$, level) => totalled(key, row, level, variant('all', null), nodes, kit));
  });
}

/**
 * What a write moves of a collection of values' totals ({@link NodesChanged}):
 * at each period the index keeps them at, the totals of the tiles the values
 * it touched are in, of the row before and after.
 */
function valuesMoved(decl: NestedDeclaration, types: NestedTypes, collection: NestedValues, nodesType: WalkFnType, totals: WithinEntries): NodesChanged {
  const { KitType } = types.shapes;
  const group = decl.groups[collection.group]!;
  const { keyType, rowType, entries, changed, summary } = types;
  const holding = fieldOf(group.type, collection.field, DictType(DateTimeType, collection.valueType));
  return East.function([keyType, rowType, rowType, rowType, rowType, nodesType, KitType], changed,
    ($, key, held, next, heldTouched, nextTouched, nodes, kit) => {
      const startOf = $.const(kit.startOf);
      const nextOf = $.const(kit.nextOf);
      const within = $.const(kit.within);
      const holds = $.const(holding);
      const totalled = $.const(totals);
      const periods = $.let([...summary], ArrayType(RecordLevelType));
      // The instants of the values the patch names, before it and after.
      const touched = $.let(nodes(heldTouched).concat(nodes(nextTouched)).flattenToSet((_$, node) => holds(node.node).keys()));
      const before = $.let(new Map(), entries);
      const after = $.let(new Map(), entries);
      $.for(periods, ($, level) => {
        // The period's tiles they are in.
        const at = $.let(within(touched.toSet((_$, instant) => startOf(level, instant)), level, nextOf));
        $(before.unionInPlace(totalled(key, held, level, at, nodes, kit)));
        $(after.unionInPlace(totalled(key, next, level, at, nodes, kit)));
      });
      return { before, after };
    });
}

/**
 * Every node from the row down to a collection of values' group ({@link
 * Gathered}): each group's above it, holding none of its values, then its own
 * group's, holding its values as Floats.
 */
function valuesGathered(decl: NestedDeclaration, types: NestedTypes, collection: NestedValues, nodesOf: readonly NodesOf[], numeric: 'Float' | 'Integer'): Gathered {
  const { SubtotalNodeType } = types.shapes;
  const { rowType } = types;
  const group = decl.groups[collection.group]!;
  // The nodes of each group above the collection's, from the row down.
  const above = chainTo(decl, collection.group).slice(0, -1).reduce<FunctionExpr<[EastType], ArrayType<SubtotalNodeType>>>((before, at) => {
    const nodes = nodesOf[at.index]!;
    const atGroup = BigInt(at.index);
    const none = noValues(at.type);
    return East.function([rowType], ArrayType(SubtotalNodeType), ($, row) => {
      const earlier = $.const(before);
      const these = $.const(nodes);
      const values = $.const(none);
      return earlier(row).concat(these(row).map((_$, node) => ({
        key: { path: node.path, group: atGroup }, parent: node.parent, own: values(node.node),
      })));
    });
  }, East.function([rowType], ArrayType(SubtotalNodeType), () => []));
  const own = valuesAsFloats(group.type, collection, numeric);
  const ownGroup = BigInt(group.index);
  const nodesType = WalkType(types, group);
  return East.function([rowType, nodesType], ArrayType(SubtotalNodeType), ($, row, nodes) => {
    const earlier = $.const(above);
    const values = $.const(own);
    return earlier(row).concat(nodes(row).map((_$, node) => ({ key: { path: node.path, group: ownGroup }, parent: node.parent, own: values(node.node) })));
  });
}

/** A collection of values rolled up, every parent's subtotals at the tiles asked for ({@link SubtotalEntries}), composed bottom-up (`subtotalsOf`). */
function valueSubtotals(types: NestedTypes, collection: NestedValues): SubtotalEntries {
  const placed = placePath(collection.place);
  const { SubtotalNodeType, KitType } = types.shapes;
  const { keyType, entryKey, entryValue, entries, levels } = types;
  return East.function([keyType, ArrayType(SubtotalNodeType), SubtotalTilesType, KitType], entries, ($, key, nodes, tiles, kit) => {
    const startOf = $.const(kit.startOf);
    const nextOf = $.const(kit.nextOf);
    const compose = $.const(kit.subtotals);
    const collectionPath = $.let(placed, RecordNestedPathType);
    const rollups = $.let([...collection.rollups], ArrayType(RecordRollupType));
    const tiers = $.let([...levels], ArrayType(RecordLevelType));
    return compose(nodes, rollups, tiers, tiles, startOf, nextOf).toDict(
      (_$, _value, subtotal) => East.value({
        collection: collectionPath, row: key, path: subtotal.path, run: variant('subtotals', subtotal.rollup),
        level: subtotal.level, tile: subtotal.tile, item: variant('none', null),
      }, entryKey),
      (_$, value) => East.value(variant('subtotal', value), entryValue),
    );
  });
}

/** `(K, V, Nodes, Kit) → Dict<IK, P>`: a collection of values rolled up, every parent's subtotals at every tile. */
function valuesSubtotalledAll(types: NestedTypes, nodesType: WalkFnType, gathered: Gathered, subtotals: SubtotalEntries): NodesEntries {
  const { KitType } = types.shapes;
  return East.function([types.keyType, types.rowType, nodesType, KitType], types.entries, (_$, key, row, nodes, kit) =>
    subtotals(key, gathered(row, nodes), variant('all', null), kit));
}

/**
 * What a write moves of a collection of values' subtotals ({@link NodesChanged}):
 * every parent's subtotals of the tiles at each level the values it touched
 * are at, of the row before and after — where no node holding the
 * collection's values is a parent of another; in a recursive tree, every
 * subtotal, for a node given its first value keeps subtotals at no tile, and
 * one losing its last begins to at every tile.
 */
function valuesSubtotalsMoved(decl: NestedDeclaration, types: NestedTypes, collection: NestedValues, nodesType: WalkFnType, gathered: Gathered, subtotals: SubtotalEntries): NodesChanged {
  const { KitType } = types.shapes;
  const { keyType, rowType, changed, levels } = types;
  if (decl.groups[collection.group]!.through !== undefined) {
    return East.function([keyType, rowType, rowType, rowType, rowType, nodesType, KitType], changed,
      ($, key, held, next, _heldTouched, _nextTouched, nodes, kit) => {
        const gather = $.const(gathered);
        const composed = $.const(subtotals);
        return { before: composed(key, gather(held, nodes), variant('all', null), kit), after: composed(key, gather(next, nodes), variant('all', null), kit) };
      });
  }
  return East.function([keyType, rowType, rowType, rowType, rowType, nodesType, KitType], changed,
    ($, key, held, next, heldTouched, nextTouched, nodes, kit) => {
      const startOf = $.const(kit.startOf);
      const nextOf = $.const(kit.nextOf);
      const levelsWithin = $.const(kit.levelsWithin);
      const gather = $.const(gathered);
      const composed = $.const(subtotals);
      const tiers = $.let([...levels], ArrayType(RecordLevelType));
      // The tiles at each level the values the patch names are at, before it and after.
      const touched = $.let(gather(heldTouched, nodes).concat(gather(nextTouched, nodes)).flattenToSet((_$, node) => node.own.keys()));
      const at = $.let(levelsWithin(touched, tiers, startOf, nextOf));
      return { before: composed(key, gather(held, nodes), at, kit), after: composed(key, gather(next, nodes), at, kit) };
    });
}

/**
 * The tiles a row's values are in, at each period the record's totals are kept
 * at, each with how many are in it ({@link SpanPart}), a value covering no
 * milliseconds.
 */
function valuesSpan(decl: NestedDeclaration, types: NestedTypes, collection: NestedValues, nodesType: WalkFnType, levels: readonly RecordLevel[]): NodesSpan {
  const placed = placePath(collection.place);
  const { KitType } = types.shapes;
  const group = decl.groups[collection.group]!;
  const holding = fieldOf(group.type, collection.field, DictType(DateTimeType, collection.valueType));
  return East.function([types.keyType, types.rowType, nodesType, KitType], SpanTotalsType, ($, _key, row, nodes, kit) => {
    const startOf = $.const(kit.startOf);
    const held = $.const(holding);
    const at = $.let(placed, RecordNestedPathType);
    const periods = $.let([...levels], ArrayType(RecordLevelType));
    // Each node's values' instants, read once: every period counts its tiles from them.
    const instants = $.let(nodes(row).flatMap((_$, node) => held(node.node).toArray((_$, _value, instant) => instant)));
    return periods.flattenToDict((_$, period) => instants.groupReduce(
      (_$, instant) => ({ collection: at, level: period, tile: startOf(period, instant) }),
      ($) => $.const(NO_SPAN_TOTALS, RecordSummaryTotalsType),
      ($, totals) => {
        const max = $.const(INTEGER_MAX);
        $.if(totals.count.equal(max), ($) => {
          $.error(PAST_INTEGER_MAX);
        });
        return { count: totals.count.add(1n), ms: totals.ms };
      },
    ));
  });
}

/**
 * A collection's entries of a row, given its group's nodes ({@link
 * NodesEntries}): its items or values filed — rolled up, under every ancestor
 * too — and its totals at each period the index keeps them at; where its
 * values roll up, every parent's subtotals.
 *
 * @param decl - The checked declaration
 * @param types - The index's types
 * @param collection - The collection
 * @param nodesOf - Each group's nodes from a row
 * @returns Its entries
 */
function collectionEntries(decl: NestedDeclaration, types: NestedTypes, collection: NestedCollection, nodesOf: readonly NodesOf[]): NodesEntries {
  const nodesType = WalkType(types, decl.groups[collection.group]!);
  const { summary } = types;
  if (collection.kind === 'items') {
    // A period's totals are its own shares, totalled: an item counts once in each tile of the period it touches.
    return nodesUnion(types, nodesType, [
      itemsFiled(decl, types, collection, nodesType),
      ...(summary.length === 0 ? [] : [itemsTotalledAll(
        types, nodesType, itemShares(decl, types, collection, nodesType), itemsTotalled(types, collection))]),
    ]);
  }
  const totals = summary.length === 0 ? [] : [valuesTotalledAll(types, nodesType, valueTotalsOf(decl, types, collection, nodesType))];
  const subtotals = collection.numeric === undefined || collection.rollups.length === 0 ? [] : [valuesSubtotalledAll(
    types, nodesType, valuesGathered(decl, types, collection, nodesOf, collection.numeric), valueSubtotals(types, collection))];
  return nodesUnion(types, nodesType, [valueEntries(decl, types, collection, nodesType), ...totals, ...subtotals]);
}

/**
 * A collection's part of a write's entries, by its patch, given its group's
 * nodes ({@link NodesChanged}): the entries of the items or values it touched,
 * before and after, and, where it touched any, the totals of the summary tiles
 * they touch, at each period the index keeps them at, and every parent's
 * subtotals of the tiles at each level they touch — every subtotal, in a
 * recursive tree — of the row before and after.
 *
 * @param decl - The checked declaration
 * @param types - The index's types
 * @param collection - The collection
 * @param nodesOf - Each group's nodes from a row
 * @returns Its part
 */
function collectionPatched(decl: NestedDeclaration, types: NestedTypes, collection: NestedCollection, nodesOf: readonly NodesOf[]): NodesChanged {
  const nodesType = WalkType(types, decl.groups[collection.group]!);
  const { summary } = types;
  if (collection.kind === 'items') {
    const moved = summary.length === 0 ? undefined : itemsMoved(
      types, nodesType, itemShares(decl, types, collection, nodesType), itemsTotalled(types, collection));
    return patchedWith(types, nodesType, itemsFiled(decl, types, collection, nodesType), moved);
  }
  const moved = [
    ...(summary.length === 0 ? [] : [valuesMoved(decl, types, collection, nodesType, valueTotalsOf(decl, types, collection, nodesType))]),
    ...(collection.numeric === undefined || collection.rollups.length === 0 ? [] : [valuesSubtotalsMoved(
      decl, types, collection, nodesType, valuesGathered(decl, types, collection, nodesOf, collection.numeric), valueSubtotals(types, collection))]),
  ];
  return patchedWith(types, nodesType, valueEntries(decl, types, collection, nodesType), moved.length === 0 ? undefined : changedUnion(types, nodesType, moved));
}

/**
 * A collection's tiles of a row, for the index's span, given its group's nodes
 * ({@link NodesSpan}): its items' or values' at each period the record's
 * totals are kept at.
 *
 * @param decl - The checked declaration
 * @param types - The index's types
 * @param collection - The collection
 * @param totals - The periods the record's totals are kept at, finest first
 * @returns Its tiles
 */
function collectionSpan(decl: NestedDeclaration, types: NestedTypes, collection: NestedCollection, totals: readonly RecordLevel[]): NodesSpan {
  const nodesType = WalkType(types, decl.groups[collection.group]!);
  return collection.kind === 'items'
    ? itemsSpan(types, collection, nodesType, totals, itemShares(decl, types, collection, nodesType))
    : valuesSpan(decl, types, collection, nodesType, totals);
}

/** The groups holding a collection: a program's parts are theirs, each binding its group's walk once for its collections. */
function groupsHolding(decl: NestedDeclaration): readonly NestedGroup[] {
  return decl.groups.filter((group) => group.collections.length > 0);
}

/**
 * What a collection's part of a program calls of the kit ({@link KitType})
 * beside the tiles' steps and a path's: filing, and where a summary is
 * declared, its totals' — sharing items out, or counting or summing values —
 * and its parents' subtotals where its values roll up; a write's, too, the
 * tiles it touches; a span's, sharing items out.
 *
 * @param decl - The checked declaration
 * @param types - The index's types
 * @param collection - The collection
 * @param program - The program
 * @returns What it calls
 */
function kitCalls(decl: NestedDeclaration, types: NestedTypes, collection: NestedCollection, program: 'entries' | 'byPatch' | 'span'): readonly KitName[] {
  if (program === 'span') return collection.kind === 'items' ? ['share', 'totalled'] : [];
  const calls: KitName[] = ['file'];
  if (types.summary.length > 0) {
    if (collection.kind === 'items') calls.push('share', 'totalled');
    else calls.push(collection.numeric !== undefined ? 'summed' : collection.keyedNumeric !== undefined ? 'keyedSummed' : 'counted');
    if (program === 'byPatch') calls.push('within');
  }
  if (collection.kind === 'values' && collection.numeric !== undefined && collection.rollups.length > 0) {
    calls.push('subtotals');
    if (program === 'byPatch' && decl.groups[collection.group]!.through === undefined) calls.push('levelsWithin');
  }
  return calls;
}

// ── The programs ──────────────────────────────────────────────────────────────

/** `(K, V, Kit) → Dict<IK, P>`: parts' entries, one after another, each a function calling the parts before it. */
function entriesUnion(types: NestedTypes, parts: readonly EntriesPart[]): EntriesPart {
  const { KitType } = types.shapes;
  const [first, ...rest] = parts;
  if (first === undefined) return East.function([types.keyType, types.rowType, KitType], types.entries, () => new Map());
  return rest.reduce<EntriesPart>((before, part) => East.function([types.keyType, types.rowType, KitType], types.entries, ($, key, row, kit) => {
    const all = $.let(before(key, row, kit));
    $(all.unionInPlace(part(key, row, kit)));
    return all;
  }), first);
}

/** `(K, V, V, V, V, Kit) → { before, after }`: parts of a write's entries, one after another, each a function calling the parts before it. */
function patchedUnion(types: NestedTypes, parts: readonly PatchedPart[]): PatchedPart {
  const { KitType } = types.shapes;
  const { keyType, rowType, changed } = types;
  const [first, ...rest] = parts;
  if (first === undefined) {
    return East.function([keyType, rowType, rowType, rowType, rowType, KitType], changed, () => ({ before: new Map(), after: new Map() }));
  }
  return rest.reduce<PatchedPart>((before, part) => East.function(
    [keyType, rowType, rowType, rowType, rowType, KitType], changed, ($, key, held, next, heldTouched, nextTouched, kit) => {
      const all = $.let(before(key, held, next, heldTouched, nextTouched, kit));
      const more = $.let(part(key, held, next, heldTouched, nextTouched, kit));
      $(all.before.unionInPlace(more.before));
      $(all.after.unionInPlace(more.after));
      return all;
    },
  ), first);
}

/** `(K, V, Kit) → Dict<{ collection, level, tile }, Totals>`: parts of the span, one after another, each a function calling the parts before it. */
function spanUnion(types: NestedTypes, parts: readonly SpanPart[]): SpanPart {
  const { KitType } = types.shapes;
  const [first, ...rest] = parts;
  if (first === undefined) return East.function([types.keyType, types.rowType, KitType], SpanTotalsType, () => new Map());
  return rest.reduce<SpanPart>((before, part) => East.function([types.keyType, types.rowType, KitType], SpanTotalsType, ($, key, row, kit) => {
    const all = $.let(before(key, row, kit));
    $(all.unionInPlace(part(key, row, kit)));
    return all;
  }), first);
}

/** The types a nested series index's programs are built over ({@link NestedTypes}). */
function nestedTypes(decl: NestedDeclaration, keyType: EastType, rowType: EastType, tile: RecordTile, summary: readonly RecordTile[]): NestedTypes {
  const entryKey: EntryKeyType = NestedEntryKeyType(keyType, decl.idType);
  const entryValue = NestedEntryType(decl.places);
  const entries = DictType(entryKey, entryValue);
  return {
    keyType, rowType, entryKey, entryValue, entries,
    shapes: shapesOf(decl, entryKey),
    changed: StructType({ before: entries, after: entries }),
    tile: levelOf(tile),
    summary: summary.map(levelOf),
    levels: RECORD_TILES.slice(RECORD_TILES.indexOf(tile)).map(levelOf),
  };
}

/** A program's kit, holding each function its collections' parts call ({@link kitCalls}). */
function kitOf(decl: NestedDeclaration, types: NestedTypes, program: 'entries' | 'byPatch' | 'span'): CallableFunctionExpr<[], KitType> {
  return programKit(types.shapes, new Set(decl.collections.flatMap((collection) => kitCalls(decl, types, collection, program))));
}

/**
 * The shapes of an index's ids ({@link shapesFor}), over the path and the item
 * its entry key holds: the key's own types, so a path the programs make is
 * the key's.
 *
 * @param decl - The checked declaration
 * @param entryKey - The entry key, `IK`
 * @returns The shapes
 */
function shapesOf(decl: NestedDeclaration, entryKey: EastType): NestedShapes {
  const fields = (entryKey as EntryKeyType).fields;
  return shapesFor(decl.idType, fields.path, fields.item);
}

/** A row's entries: `(K, V) → Dict<IK, P>`, each group's part's, over a kit binding once each function they call. */
function entriesProgram(decl: NestedDeclaration, types: NestedTypes, nodesOf: readonly NodesOf[]): RowEntries {
  const kit = kitOf(decl, types, 'entries');
  const parts = entriesUnion(types, groupsHolding(decl).map((group) => groupEntries(types, nodesOf[group.index]!, nodesUnion(
    types, WalkType(types, group), group.collections.map((collection) => collectionEntries(decl, types, collection, nodesOf))))));
  return East.function([types.keyType, types.rowType], types.entries, ($, key, row) => {
    const tools = $.const(kit());
    return parts(key, row, tools);
  });
}

// ── The row's entries, a write's by its patch, and the row's lean form ───────

/**
 * What a write's patch makes of a row's entries: `whole` where it cannot say
 * — a replace on the way — or the entries it changes, before and after.
 *
 * @param entries - The row's entries, `Dict<IK, P>`
 * @returns The variant type
 */
export function NestedPatchedType<E extends EastType>(entries: E) {
  return VariantType({ whole: NullType, changed: StructType({ before: entries, after: entries }) });
}

/**
 * A write's entries of a row, by its patch: `(K, V, V, Patch) → Patched`,
 * given the row before and after and the patch between them — the row walked
 * by the patch ({@link rowWalk}), and each collection's entries what it
 * touched moves, before and after ({@link collectionPatched}), over a kit
 * binding once each function they call; `whole` where a replace on the way
 * leaves the row to be compared whole.
 *
 * @param decl - The checked declaration
 * @param types - The index's types
 * @param nodesOf - Each group's nodes from a row
 * @returns The function
 */
function nestedByPatch(decl: NestedDeclaration, types: NestedTypes, nodesOf: readonly NodesOf[]) {
  const { keyType, rowType, entries } = types;
  const walk = rowWalk(decl);
  const kit = kitOf(decl, types, 'byPatch');
  const parts = patchedUnion(types, groupsHolding(decl).map((group) => groupPatched(types, nodesOf[group.index]!, changedUnion(
    types, WalkType(types, group), group.collections.map((collection) => collectionPatched(decl, types, collection, nodesOf))))));
  const patchType = patchTypeOf(rowType);
  const patchedType = NestedPatchedType(entries);
  return East.function([keyType, rowType, rowType, patchType], patchedType, ($, key, held, next, patch) => {
    const touched = $.const(walk);
    $.match(touched(held, next, patch), {
      replaced: ($) => {
        $.return(variant('whole', null));
      },
      unchanged: ($) => {
        $.return(variant('changed', { before: new Map(), after: new Map() }));
      },
      touched: ($, rows) => {
        const tools = $.const(kit());
        $.return(variant('changed', parts(key, held, next, rows.held, rows.next, tools)));
      },
    });
    return variant('whole', null);
  });
}

/**
 * A row's entries: `(K, V) → Dict<IK, P>`, each collection's part's — its
 * items or values filed, its totals at each period a summary is declared at,
 * its subtree filing where it rolls items up, and its parents' subtotals where
 * it rolls values up — one after another, over a kit binding once each
 * function they call ({@link programKit}). And a write's, by its patch
 * ({@link nestedByPatch}).
 *
 * @param decl - The checked declaration
 * @param keyType - The record's key type
 * @param rowType - The record's row type
 * @param tile - The index's tile
 * @param summary - The periods each node's totals are kept at, finest first; none where no totals are kept
 * @returns The entries, a write's by its patch, and their key and value types
 */
export function nestedEntries(
  decl: NestedDeclaration, keyType: EastType, rowType: EastType, tile: RecordTile, summary: readonly RecordTile[],
): {
  readonly entries: RowEntries;
  readonly byPatch: FunctionExpr<[EastType, EastType, EastType, EastType], ReturnType<typeof NestedPatchedType>>;
  readonly entryKey: EastType;
  readonly entryValue: EastType;
} {
  const types = nestedTypes(decl, keyType, rowType, tile, summary);
  const nodesOf = groupNodes(decl, types.shapes, rowType);
  return {
    entries: entriesProgram(decl, types, nodesOf),
    byPatch: nestedByPatch(decl, types, nodesOf),
    entryKey: types.entryKey,
    entryValue: types.entryValue,
  };
}

// ── Its span (#1438) ───────────────────────────────────────────────────────────

/**
 * A nested series index's span of a row (#1438): `(K, V) → Dict<{ collection,
 * level, tile }, Totals>`, each collection's tiles the row's items or values
 * touch, at each period the record's totals are kept at, each with how many
 * of them touch it and the milliseconds of it its items cover. Summed across
 * the record's rows as a summary index's totals are, and a tile let go once
 * nothing touches it, a collection's first and last tile held at a period are
 * its span: the time a Plan's series reading it cover, whatever rows they
 * show. Its tiles' counts are how much there is in each: a Plan's horizon
 * strip draws them as its bars, a bar from the period it is drawn at — an
 * item counts once in each tile of a period it touches, so a quarter's bar is
 * read from the quarters, never added up from its months.
 *
 * @param decl - The checked declaration
 * @param keyType - The record's key type
 * @param rowType - The record's row type
 * @param tile - The index's tile
 * @param totals - The periods the record's totals are kept at, finest first
 * @returns A row's tiles, by collection and period
 */
export function nestedSpan(
  decl: NestedDeclaration, keyType: EastType, rowType: EastType, tile: RecordTile, totals: readonly RecordTile[],
): FunctionExpr<[EastType, EastType], SpanTotalsType> {
  const types = nestedTypes(decl, keyType, rowType, tile, []);
  const nodesOf = groupNodes(decl, types.shapes, rowType);
  const kit = kitOf(decl, types, 'span');
  const levels = totals.map(levelOf);
  const parts = spanUnion(types, groupsHolding(decl).map((group) => groupSpan(types, nodesOf[group.index]!, spanNodesUnion(
    types, WalkType(types, group), group.collections.map((collection) => collectionSpan(decl, types, collection, levels))))));
  return East.function([keyType, rowType], SpanTotalsType, ($, key, row) => {
    const tools = $.const(kit());
    return parts(key, row, tools);
  });
}

/**
 * A nested series index's span (#1438), an index of the record's beside it,
 * named by `nestedSpanName`: its rows' tiles by collection and period
 * ({@link nestedSpan}), summed as a summary index's totals are, and what a
 * row's patch touched of the row ({@link rowWalk}), which a write keeps the
 * totals by.
 *
 * @param name - The nested series index
 * @param rec - Its record
 * @param decl - Its checked declaration
 * @param keyType - The record's key type
 * @param rowType - The record's row type
 * @param tile - Its tile
 * @param totals - The periods the record's totals are kept at, finest first
 * @param runner - Its runner selection
 * @returns The span's definition
 */
function nestedSpanDefinition(
  name: string, rec: RecordDef, decl: NestedDeclaration, keyType: EastType, rowType: EastType, tile: RecordTile, totals: readonly RecordTile[],
  runner: RecordIndexDef['runner'],
): RecordIndexDef {
  const spanName = nestedSpanName(name);
  const keyFn = nestedSpan(decl, keyType, rowType, tile, totals);
  const touched = rowWalk(decl);
  checkPure(`index.nestedSeries '${name}' span`, keyFn, INDEX_PURITY);
  checkPure(`index.nestedSeries '${name}' span by a patch`, touched, INDEX_PURITY);
  return {
    kind: 'recordIndex',
    name: spanName,
    record: rec,
    on: Object.freeze([]),
    span: Object.freeze({ of: name, tiles: totals, touched }),
    keyFn,
    mergeFn: summaryMerge(spanName, NestedSpanKeyType),
    // A row touches several tiles, and a tile stands for every row touching it.
    multi: true,
    keyType: NestedSpanKeyType,
    valueType: RecordSummaryTotalsType,
    runner,
  };
}

/**
 * An item out of its entry's value: `(P) → I`, from the outside in — the
 * `item` case, then each child rows' field from the row down, then the
 * collection's own (`.item .members .load 0.82` → `0.82`). The inverse of
 * {@link placedItem}.
 *
 * @param decl - The declaration
 * @param collection - The collection
 * @param itemType - Its items' type
 * @param entryValue - The entry value, `P`
 * @returns The item
 */
export function itemOf(decl: NestedDeclaration, collection: NestedCollection, itemType: EastType, entryValue: EastType): FunctionExpr<[EastType], EastType> {
  const names: string[] = [];
  for (let group = decl.groups[collection.group]!, name = collection.field; ;) {
    names.unshift(name);
    if (group.parent === undefined) break;
    name = group.parent.field;
    group = decl.groups[group.parent.group]!;
  }
  // The names are the declaration's, each a case of the variant it unwraps, so the variant's type is the one before.
  return East.function([entryValue], itemType, (_$, value) => ['item', ...names].reduce<Expr>(
    (within, name) => (within as unknown as VariantExpr<Record<string, EastType>>).unwrap(name), value as unknown as Expr) as never);
}

/**
 * A collection of a node, filled: `(keys, byPlace) → Dict<…>`, the items its
 * entries name at the node's path, under each one's id or instant — an item
 * filed in several tiles once.
 *
 * @param decl - The declaration
 * @param shapes - The index's shapes
 * @param collection - The collection
 * @param entry - An entry's type, `{ ik, value }`
 * @param entryValue - The entry value, `P`
 * @returns The filling
 */
function collectionFill(
  decl: NestedDeclaration, shapes: NestedShapes, collection: NestedCollection, entry: EastType, entryValue: EastType,
): FunctionExpr<[KeysType, EastType], EastType> {
  const placed = placePath(collection.place);
  const { KeysType, NodePlaceType, ItemType } = shapes;
  const byPlace = DictType(NodePlaceType, ArrayType(entry));
  const itemType: EastType = collection.kind === 'items' ? collection.itemType : collection.valueType;
  const filled = filledType(collection);
  const item = itemOf(decl, collection, itemType, entryValue);
  // An item by its id, out of its collection's case of the index's ids, in the collection's own key type (#1540).
  const keyOf = collection.kind === 'items'
    ? ((unwrap) => East.function([entry], collection.keyType, ($, filed) => {
      const key = $.const(unwrap);
      return key(East.field(East.field(filed, 'ik'), 'item', ItemType).unwrap('id'));
    }))(idOut(decl, collection.idCase, collection.keyType))
    : East.function([entry], DateTimeType, (_$, filed) => East.field(East.field(filed, 'ik'), 'item', ItemType).unwrap('at'));
  return East.function([KeysType, byPlace], filled, ($, keys, entries) => {
    const path = $.const(shapes.fns.pathOf);
    const itemFrom = $.const(item);
    const key = $.const(keyOf);
    const here = $.let({ collection: placed, path: path(keys) }, NodePlaceType);
    return entries.get(here, () => East.value([], ArrayType(entry))).toDict(
      (_$, filed) => key(filed),
      (_$, filed) => itemFrom(East.field(filed, 'value', entryValue)),
      (_$, kept) => kept,
    );
  });
}

/** A collection's type: its items by their ids, in its own key type, or its values by their instants. */
function filledType(collection: NestedCollection): DictType<EastType, EastType> {
  return collection.kind === 'items' ? DictType(collection.keyType, collection.itemType) : DictType(DateTimeType, collection.valueType);
}

/**
 * An entry as a fill puts its item back: `(entry) → Option<entry>` — one filed
 * at its own node as it is; one filed under a parent (`subtree`) at the node
 * holding it, its path the parent's then the keys down to it, its item its id;
 * a total or a subtotal none.
 *
 * @param shapes - The index's shapes
 * @param entry - An entry's type, `{ ik, value }`
 * @returns The placing
 */
function fillingEntry(shapes: NestedShapes, entry: StructType<{ ik: EastType; value: EastType }>) {
  const { PathType, ItemType } = shapes;
  return East.function([entry], OptionType(entry), ($, filed) => {
    const keys = $.const(shapes.fns.keysOf);
    const ik = $.let(filed.ik);
    return East.field(ik, 'run', RecordNestedRunType).match({
      items: () => some(filed),
      subtree: ($2) => {
        const under = $2.let(East.field(ik, 'item', ItemType).unwrap('under'));
        const path = $2.let(keys(East.field(ik, 'path', PathType)).reverse().reduce(
          (_$, rest, key) => variant('step', { key, rest }) as never, under.path));
        const item = $2.let(variant('id', under.id), ItemType);
        return some({ ik: East.withField(East.withField(ik, 'path', path), 'item', item), value: filed.value });
      },
    }, () => none);
  });
}

/**
 * A lean row filled with items read of it: `(K, V, Array<{ ik, value }>) →
 * V`, each item the entries file — of a node, by its path, and a collection,
 * by its place — put back in its collection under its id or its instant, an
 * item filed in several tiles once, and every other field as the lean row
 * holds it. The inverse of the filing: a row's lean form filled with all its
 * entries is the row, and filled with the entries of some cells, the row
 * holding the items read there. An item filed under a parent is put back in
 * the node holding it, as its own entry puts it — so a parent's items read
 * whole are its descendants' — and totals and subtotals fill nothing.
 *
 * @param decl - The checked declaration
 * @param keyType - The record's key type
 * @param rowType - The record's row type
 * @param entryKey - The entry key, `IK`
 * @param entryValue - The entry value, `P`
 * @returns The filling
 */
export function nestedFill(decl: NestedDeclaration, keyType: EastType, rowType: EastType, entryKey: EastType, entryValue: EastType) {
  const shapes = shapesOf(decl, entryKey);
  const { KeysType, NodePlaceType, PathType } = shapes;
  const entry = StructType({ ik: entryKey, value: entryValue });
  const byPlace = DictType(NodePlaceType, ArrayType(entry));
  // Each group's node filled, `(N, keys, byPlace) → N`, and its rows filled under a node at keys, `(Dict<K, N>, keys, byPlace) → Dict`:
  // its child groups' first.
  const fillOf: FunctionExpr<[EastType, KeysType, typeof byPlace], EastType>[] = [];
  const rowsFillOf: FunctionExpr<[EastType, KeysType, typeof byPlace], DictType<EastType, EastType>>[] = [];
  for (const group of [...decl.groups].reverse()) {
    const fields: { readonly field: string; readonly fill: FunctionExpr<[EastType, KeysType, typeof byPlace], EastType> }[] = [];
    for (const collection of group.collections) {
      const filled = collectionFill(decl, shapes, collection, entry, entryValue);
      const type = filledType(collection) as EastType;
      fields.push({ field: collection.field, fill: East.function([group.type, KeysType, byPlace], type, ($, _node, keys, entries) => {
        const fill = $.const(filled);
        return fill(keys, entries);
      }) });
    }
    for (const child of group.rows) {
      const childGroup = decl.groups[child.group]!;
      const rowsType = DictType(keyedOf(childGroup).type, childGroup.type);
      const rowsOf = fieldOf(group.type, child.field, rowsType);
      const rowsFill = rowsFillOf[child.group]!;
      fields.push({ field: child.field, fill: East.function([group.type, KeysType, byPlace], rowsType, ($, node, keys, entries) => {
        const rows = $.const(rowsOf);
        const fill = $.const(rowsFill);
        return fill(rows(node), keys, entries);
      }) });
    }
    const own = fields.reduce<FunctionExpr<[EastType, KeysType, typeof byPlace], EastType>>(
      (before, { field, fill }) => East.function([group.type, KeysType, byPlace], group.type, ($, node, keys, entries) => {
        const earlier = $.const(before);
        const value = $.const(fill);
        const held = $.let(earlier(node, keys, entries));
        return East.withField(held, field, value(node, keys, entries));
      }),
      East.function([group.type, KeysType, byPlace], group.type, (_$, node) => node),
    );
    fillOf[group.index] = own;
    // The row's own group is the record's row, held by no node: no rows of it are filled.
    if (group.keyed === undefined) continue;
    const rowsType = DictType(group.keyed.type, group.type);
    const idOf = idIn(decl, group.keyed.idCase, group.keyed.type);
    if (group.through === undefined) {
      rowsFillOf[group.index] = East.function([rowsType, KeysType, byPlace], rowsType, ($, rows, keys, entries) => {
        const fill = $.const(own);
        const id = $.const(idOf);
        return rows.map((_$, node, key) => fill(node, keys.concat([id(key)]), entries));
      });
      continue;
    }
    // Beside recursive(): every row beneath, flattened, each filled at its keys, then rebuilt bottom-up, holding its own rebuilt rows.
    const keyed = StructType({ key: group.keyed.type, node: group.type });
    const deeper = fieldOf(group.type, group.through, rowsType);
    const holding = withField(group.type, group.through, rowsType);
    const keysAbove = keysAboveOf(ArrayType(group.keyed.type));
    rowsFillOf[group.index] = East.function([rowsType, KeysType, byPlace], rowsType, ($, rows, keys, entries) => {
      const beneath = $.const(deeper);
      const fill = $.const(own);
      const hold = $.const(holding);
      const id = $.const(idOf);
      const above = $.const(keysAbove);
      const roots = $.let(rows.flattenTree((_$, node) => beneath(node)).toTree(
        keyed,
        (_$, at) => at.path,
        (_$, at) => above(at.path),
        (_$, at, _i, children) => ({
          key: at.path.get(at.path.size().subtract(1n)),
          node: hold(fill(at.node, keys.concat(at.path.map((_$, key) => id(key))), entries), children.toDict((_$, child) => child.key, (_$, child) => child.node)),
        }),
      ));
      return roots.toDict((_$, root) => root.key, (_$, root) => root.node);
    });
  }
  const rowFill = fillOf[0]!;
  const filling = fillingEntry(shapes, entry);
  return East.function([keyType, rowType, ArrayType(entry)], rowType, ($, _key, row, entries) => {
    const fill = $.const(rowFill);
    const place = $.const(filling);
    const own = $.let(entries
      .filterMap((_$, filed) => place(filed))
      .groupToArrays(($2, filed) => {
        const ik = $2.let(East.field(filed, 'ik'));
        const place = $2.let({ collection: East.field(ik, 'collection', RecordNestedPathType), path: East.field(ik, 'path', PathType) }, NodePlaceType);
        return place;
      }));
    return fill(row, East.value([], KeysType), own);
  });
}

/**
 * A row's lean form: `(K, V) → V`, every listed collection empty, each child
 * row kept with its own listed collections empty — a recursive group's rows
 * rebuilt bottom-up by `toTree` over `flattenTree`'s nodes. What the record's
 * other indexes carry beside a nested series index.
 *
 * @param decl - The checked declaration
 * @param keyType - The record's key type
 * @param rowType - The record's row type
 * @returns The lean form
 */
export function nestedLean(decl: NestedDeclaration, keyType: EastType, rowType: EastType): FunctionExpr<[EastType, EastType], EastType> {
  // Each group's own lean form, its child groups' first: their collections emptied, their child rows' lean.
  const leanOf: FunctionExpr<[EastType], EastType>[] = [];
  const rowsLeanOf: FunctionExpr<[EastType], DictType<EastType, EastType>>[] = [];
  for (const group of [...decl.groups].reverse()) {
    const fields: Record<string, FunctionExpr<[EastType], EastType>> = {};
    const struct = group.type.type === 'Recursive' ? group.type.node : group.type;
    if (struct.type !== 'Struct') throw new Error(`a nested series index's node is a Struct, not ${struct.type}`);
    for (const collection of group.collections) fields[collection.field] = emptied(group.type, struct.fields[collection.field] as DictType<EastType, EastType>);
    for (const child of group.rows) {
      const childGroup = decl.groups[child.group]!;
      const rowsType = DictType(keyedOf(childGroup).type, childGroup.type);
      const rowsOf = fieldOf(group.type, child.field, rowsType);
      const leanRows = rowsLeanOf[child.group]!;
      fields[child.field] = East.function([group.type], rowsType, ($, node) => {
        const rows = $.const(rowsOf);
        const lean = $.const(leanRows);
        return lean(rows(node));
      });
    }
    const own = rebuiltNode(group.type, fields);
    leanOf[group.index] = own;
    // The row's own group is the record's row, held by no node: no rows of it are made lean.
    if (group.keyed === undefined) continue;
    const rowsType = DictType(group.keyed.type, group.type);
    if (group.through === undefined) {
      rowsLeanOf[group.index] = East.function([rowsType], rowsType, ($, rows) => {
        const lean = $.const(own);
        return rows.map((_$, node) => lean(node));
      });
      continue;
    }
    // Beside recursive(): every row beneath, flattened, then rebuilt bottom-up, each lean and holding its own rebuilt rows.
    const keyed = StructType({ key: group.keyed.type, node: group.type });
    const deeper = fieldOf(group.type, group.through, rowsType);
    const holding = withField(group.type, group.through, rowsType);
    const keysAbove = keysAboveOf(ArrayType(group.keyed.type));
    rowsLeanOf[group.index] = East.function([rowsType], rowsType, ($, rows) => {
      const beneath = $.const(deeper);
      const lean = $.const(own);
      const hold = $.const(holding);
      const above = $.const(keysAbove);
      const roots = $.let(rows.flattenTree((_$, node) => beneath(node)).toTree(
        keyed,
        (_$, entry) => entry.path,
        (_$, entry) => above(entry.path),
        (_$, entry, _i, children) => ({
          key: entry.path.get(entry.path.size().subtract(1n)),
          node: hold(lean(entry.node), children.toDict((_$, child) => child.key, (_$, child) => child.node)),
        }),
      ));
      return roots.toDict((_$, root) => root.key, (_$, root) => root.node);
    });
  }
  const rowLean = leanOf[0]!;
  return East.function([keyType, rowType], rowType, ($, _key, row) => {
    const lean = $.const(rowLean);
    return lean(row);
  });
}

// ── The definition ────────────────────────────────────────────────────────────

/**
 * The periods an option of the declaration names — its `summary`, each
 * node's totals', or its `totals`, the record's — finest first, whatever
 * order they are written in: the same periods build the same programs.
 *
 * @param constructor - The declaration, as a refusal names it
 * @param name - The index
 * @param option - The option
 * @param written - What it was given
 * @returns The periods, finest first; undefined where the option is omitted
 * @throws {Error} When it is no list, names what is no period, or names one twice
 */
function periodsOf(constructor: IndexConstructor, name: string, option: 'summary' | 'totals', written: unknown): readonly RecordTile[] | undefined {
  if (written === undefined) return undefined;
  const periods = RECORD_TILES.map((tile) => `"${tile}"`).join(', ');
  if (!Array.isArray(written)) {
    throw new Error(`${constructor} '${name}' ${option} takes a list of periods, each of ${periods}, as ${option}: ["month"] — got ${JSON.stringify(written)}`);
  }
  const named: unknown[] = written;
  for (const [at, period] of named.entries()) {
    if (typeof period !== 'string' || !(RECORD_TILES as readonly string[]).includes(period)) {
      throw new Error(`${constructor} '${name}' ${option} takes periods: ${periods} — got ${JSON.stringify(period)}`);
    }
    if (named.indexOf(period) !== at) throw new Error(`${constructor} '${name}' ${option} names "${period}" twice — name each period once`);
  }
  return Object.freeze(RECORD_TILES.filter((tile) => named.includes(tile)));
}

/**
 * The nested series index's definition (`index.nestedSeries`, #1434): its key function a row's entries, `(K, V) →
 * Dict<IK, P>` — every declared collection's items filed by #1433's levels,
 * each node's totals at each period a summary is declared at, each item
 * rolled up filed under every ancestor too, and every parent's subtotals of
 * each collection of values rolled up — a write's entries by its patch, which
 * a write maintains it by where the patch can say what it touched, and, for
 * the record's other indexes, its lean row. Beside it, its span: the record's
 * totals, at each period `totals` names ({@link nestedSpanDefinition}).
 *
 * @param constructor - The declaration, as a refusal names it
 * @param name - The index
 * @param rec - Its record
 * @param spec - `collections`, `tile`, `summary` and `totals`, as written
 * @param config - Its runner selection
 * @returns The definition: its key e3-types' `NestedEntryKeyType`, its value `NestedEntryType`
 * @throws {Error} Beside `collections`, the key form's fields, `on` or a `value`; a tile of none of the five; a
 *   `summary` or `totals` that is no list of periods, or names one twice; `totals` naming none; a second nested series
 *   index on the record; or what {@link checkNested} refuses, each in its words
 */
export function nestedDefinition(
  constructor: IndexConstructor, name: string, rec: RecordDef, spec: object, config: { runner?: FunctionRunner } | undefined,
): RecordIndexDef {
  const { keyType, valueType } = indexedEntry(constructor, name, rec);
  if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) {
    throw new Error(`${constructor} '${name}' takes an options object ({ collections, tile, summary, totals })`);
  }
  if ('key' in spec || 'from' in spec || 'to' in spec) {
    throw new Error(`${constructor} '${name}' takes collections, tile, summary and totals — key, from and to file the record's own events: index.flatSeries({ key, from, to, tile })`);
  }
  if ('on' in spec) {
    throw new Error(`${constructor} '${name}' takes no on with collections — a nested collection is read by its row's key, which the rail's indexes page`);
  }
  if ('value' in spec) throw new Error(`${constructor} '${name}' takes no value — each entry carries its own item, totals or subtotal`);
  onlyOptions(constructor, name, spec, ['collections', 'tile', 'summary', 'totals']);
  const written = spec as { readonly collections?: unknown; readonly tile?: unknown; readonly summary?: unknown; readonly totals?: unknown };
  const tile = checkTile(constructor, name, written.tile);
  const summary = periodsOf(constructor, name, 'summary', written.summary) ?? Object.freeze<RecordTile[]>([]);
  const totals = periodsOf(constructor, name, 'totals', written.totals) ?? DEFAULT_TOTALS;
  if (totals.length === 0) {
    throw new Error(`${constructor} '${name}' totals names no period — the record's totals are kept at one period at least: ` +
      'leave totals out to keep a month, a quarter and a year');
  }
  const already = Object.values(rec.indexes).find((index) => index.nested !== undefined);
  if (already !== undefined) {
    throw new Error(`${constructor} '${name}': record '${rec.name}' has a nested series index already, '${already.name}' — one declares every collection a record nests`);
  }
  const decl = checkNested(constructor, name, valueType, written.collections);
  const runner = indexRunner(config);
  const { entries, byPatch, entryKey, entryValue, fill, lean, span } = withoutLocation(() => {
    const generated = nestedEntries(decl, keyType, valueType, tile, summary);
    return {
      ...generated,
      fill: nestedFill(decl, keyType, valueType, generated.entryKey, generated.entryValue),
      lean: nestedLean(decl, keyType, valueType),
      span: nestedSpanDefinition(name, rec, decl, keyType, valueType, tile, totals, runner),
    };
  });
  checkPure(`${constructor} '${name}' entries`, entries, INDEX_PURITY);
  checkPure(`${constructor} '${name}' entries by a patch`, byPatch, INDEX_PURITY);
  checkEntryParams(constructor, name, 'entries', keyType, valueType, signatureOf(entries).inputs);
  const def: RecordIndexDef = {
    kind: 'recordIndex',
    name,
    record: rec,
    // No field leads it: a nested collection is read by its row's key.
    on: Object.freeze([]),
    nested: Object.freeze({
      collections: written.collections, tile, summary, totals, declaration: decl.declaration, lean, byPatch, fill, span,
    }),
    keyFn: entries,
    // A row gives many entries, each with its own value.
    multi: true,
    keyType: entryKey,
    valueType: entryValue,
    runner,
  };
  return def;
}

// ── The functions, each built the first time it is read ──────────────────────

/**
 * A nested series index's shared East functions, each built the first time it
 * is read, with no location captured ({@link lazyBuilds}, #1466): importing
 * the SDK builds none of them. The functions over an index's ids — a path of
 * its keys, and a parent's subtotals by path — are the index's own
 * ({@link shapesFor}).
 */
export const NESTED_FNS = lazyBuilds({
  /** `(shares) → Dict<tile, Totals>`: items' totals in each summary tile they touch — how many, and the milliseconds they cover. */
  get sharedTotals() {
    return East.function([ArrayType(TileShareType)], DictType(DateTimeType, RecordNestedTotalsType), (_$, shares) =>
      shares.groupReduce(
        (_$, share) => share.tile,
        ($) => $.const(NO_TOTALS, RecordNestedTotalsType),
        ($, totals, share) => {
          const max = $.const(INTEGER_MAX);
          $.if(totals.count.equal(max).or(() => totals.ms.greater(max.subtract(share.ms))), ($) => {
            $.error(PAST_INTEGER_MAX);
          });
          return { count: totals.count.add(1n), ms: totals.ms.add(share.ms), values: totals.values, byKey: totals.byKey };
        },
      ));
  },
  /**
   * `(instants, level, startOf) → Dict<tile, Totals>`: values' totals in each
   * summary tile, an instant covering none of it: how many.
   */
  get instantTotals() {
    return East.function(
      [SetType(DateTimeType), RecordLevelType, TileStepFnType], DictType(DateTimeType, RecordNestedTotalsType),
      (_$, instants, level, startOf) => instants.groupReduce(
        (_$, at) => startOf(level, at),
        ($) => $.const(NO_TOTALS, RecordNestedTotalsType),
        ($, totals) => {
          const max = $.const(INTEGER_MAX);
          $.if(totals.count.equal(max), ($) => {
            $.error(PAST_INTEGER_MAX);
          });
          return { count: totals.count.add(1n), ms: totals.ms, values: totals.values, byKey: totals.byKey };
        },
      ),
    );
  },
  /**
   * `(values, level, startOf) → Dict<tile, Totals>`: Float values' totals in
   * each summary tile — how many, and their sum, the least, the greatest and the
   * value at the latest instant, taken in key order, so every runtime adds them
   * alike.
   */
  get valueTotals() {
    return East.function(
      [DictType(DateTimeType, FloatType), RecordLevelType, TileStepFnType], DictType(DateTimeType, RecordNestedTotalsType),
      (_$, values, level, startOf) => values.groupReduce(
        (_$, _value, at) => startOf(level, at),
        ($) => $.const(NO_TOTALS, RecordNestedTotalsType),
        ($, totals, value) => {
          const max = $.const(INTEGER_MAX);
          $.if(totals.count.equal(max), ($) => {
            $.error(PAST_INTEGER_MAX);
          });
          return {
            count: totals.count.add(1n),
            ms: totals.ms,
            values: some(totals.values.match({
              none: () => ({ sum: value, min: value, max: value, last: value }),
              some: (_$, was) => ({ sum: was.sum.add(value), min: East.min(was.min, value), max: East.max(was.max, value), last: value }),
            })),
            byKey: totals.byKey,
          };
        },
      ),
    );
  },
  /**
   * `(values, level, startOf) → Dict<tile, Totals>`: `Dict<String, Float>`
   * values' totals in each summary tile (#1983) — how many instants, and for
   * each key appearing in the tile, its count, positive count, sum, least,
   * greatest, latest value and whether it appeared at the tile's own latest
   * instant, taken in key order so every runtime adds them alike.
   */
  get dictValueTotals() {
    return East.function(
      [DictType(DateTimeType, DictType(StringType, FloatType)), RecordLevelType, TileStepFnType],
      DictType(DateTimeType, RecordNestedTotalsType),
      ($, values, level, startOf) => {
        const grouped = $.let(values.groupReduce(
          (_$, _entry, at) => startOf(level, at),
          ($2) => $2.const({ count: 0n, keys: new Map() }, DictAccumTileType),
          ($2, tile, entry) => {
            const max = $2.const(INTEGER_MAX);
            $2.if(tile.count.equal(max), ($3) => {
              $3.error(PAST_INTEGER_MAX);
            });
            const step = $2.let(tile.count.add(1n));
            const keys = $2.let(tile.keys);
            $2.for(entry, ($3, value, key) => {
              const pos = $3.let(East.greater(value, 0.0).ifElse(() => 1n, () => 0n));
              $3(keys.insertOrUpdate(
                key,
                { count: 1n, positive: pos, sum: value, min: value, max: value, last: value, lastStep: step },
                (_$4, was, next) => ({
                  count: was.count.add(1n),
                  positive: was.positive.add(next.positive),
                  sum: was.sum.add(next.sum),
                  min: East.min(was.min, next.min),
                  max: East.max(was.max, next.max),
                  last: next.last,
                  lastStep: next.lastStep,
                }),
              ));
            });
            return { count: step, keys };
          },
        ));
        return grouped.map((_$, tile) => East.value({
          count: tile.count,
          ms: 0n,
          values: none,
          byKey: some(tile.keys.map((_$, k) => ({
            count: k.count,
            positive: k.positive,
            sum: k.sum,
            min: k.min,
            max: k.max,
            last: k.last,
            atLast: East.equal(k.lastStep, tile.count),
          }))),
        }, RecordNestedTotalsType));
      },
    );
  },
  /** `(Dict<DateTime, Integer>) → Dict<DateTime, Float>`: Integer values as their totals and subtotals take them. */
  get integersAsFloats() {
    return East.function([DictType(DateTimeType, IntegerType)], DictType(DateTimeType, FloatType), (_$, values) =>
      values.map((_$, value) => value.toFloat()));
  },
  /** `(Dict<DateTime, Float>) → Dict<DateTime, Float>`: Float values as their totals and subtotals take them. */
  get floatsAsFloats() {
    return East.function([DictType(DateTimeType, FloatType)], DictType(DateTimeType, FloatType), (_$, values) => values);
  },
  /** `(Dict<DateTime, Dict<String, Integer>>) → Dict<DateTime, Dict<String, Float>>`: Integer dict values as their totals take them. */
  get dictIntegersAsFloats() {
    return East.function(
      [DictType(DateTimeType, DictType(StringType, IntegerType))],
      DictType(DateTimeType, DictType(StringType, FloatType)),
      (_$, values) => values.map((_$, entry) => entry.map((_$, value) => value.toFloat())),
    );
  },
  /** `(Dict<DateTime, Dict<String, Float>>) → Dict<DateTime, Dict<String, Float>>`: Float dict values as their totals take them. */
  get dictFloatsAsFloats() {
    return East.function(
      [DictType(DateTimeType, DictType(StringType, FloatType))],
      DictType(DateTimeType, DictType(StringType, FloatType)),
      (_$, values) => values,
    );
  },
  /** `(tiles, level, nextOf) → Within`: a write's tiles of a level, and their span. */
  get tilesWithin() {
    return East.function([SetType(DateTimeType), RecordLevelType, TileStepFnType], WithinType, ($, tiles, level, after) => {
      const starts = $.let(tiles.toArray((_$, start) => start));
      $.if(East.equal(starts.size(), 0n), ($) => {
        $.return(variant('only', { tiles, from: EPOCH, to: EPOCH }));
      });
      return variant('only', { tiles, from: starts.get(0n), to: after(level, starts.get(starts.size().subtract(1n))) });
    });
  },
  /**
   * `(within, start, end) → Boolean`: whether an item may touch the tiles — any
   * item with a start may touch some tile; of a write's tiles, one that starts
   * before their span ends, and ends, or starts, at or after it begins. An item
   * with no start touches none.
   */
  get reaches() {
    return East.function([WithinType, OptionType(DateTimeType), OptionType(DateTimeType)], BooleanType, (_$, within, start, end) =>
      start.match({
        none: () => false,
        some: (_$, from) => within.match({
          all: () => true,
          only: (_$, span) => East.greater(span.tiles.size(), 0n)
            .and(() => East.less(from, span.to))
            .and(() => East.greaterEqual(East.max(from, end.unwrap('some', () => from)), span.from)),
        }),
      }));
  },
  /** `(shares, within) → shares`: an item's shares of the tiles totals are worked out at. */
  get sharesWithin() {
    return East.function([ArrayType(TileShareType), WithinType], ArrayType(TileShareType), (_$, shares, within) =>
      within.match({
        all: () => shares,
        only: (_$, span) => shares.filter((_$, share) => span.tiles.has(share.tile)),
      }));
  },
  /** `(instants, levels, startOf, nextOf) → SubtotalTiles`: the tiles of each level some values' instants fall in. */
  get subtotalTiles() {
    return East.function(
      [SetType(DateTimeType), ArrayType(RecordLevelType), TileStepFnType, TileStepFnType], SubtotalTilesType,
      ($, instants, levels, startOf, nextOf) => {
        const within = $.const(NESTED_FNS.tilesWithin);
        return variant('only', levels.toDict(
          (_$, level) => level,
          (_$, level) => within(instants.toSet((_$, at) => startOf(level, at)), level, nextOf).unwrap('only'),
        ));
      },
    );
  },
  /** `(own, level, tiles, nextOf) → own`: a node's own values in the tiles of a level its subtotals are worked out at. */
  get valuesAt() {
    return East.function(
      [DictType(DateTimeType, FloatType), RecordLevelType, SubtotalTilesType, TileStepFnType], DictType(DateTimeType, FloatType),
      (_$, own, level, tiles, nextOf) => tiles.match({
        all: () => own,
        only: (_$, spans) => spans.get(level).tiles.flattenToDict((_$, tile) => own.range({ from: tile, to: nextOf(level, tile) })),
      }),
    );
  },
  /** `(own, level, startOf) → Dict<tile, Folded>`: a node's own values a tile of a level at a time, in key order. */
  get foldedTiles() {
    return East.function(
      [DictType(DateTimeType, FloatType), RecordLevelType, TileStepFnType], DictType(DateTimeType, FoldedType),
      (_$, own, level, startOf) => own.groupReduce(
        (_$, _value, at) => startOf(level, at),
        ($) => $.const({ sum: 0.0, n: 0n, min: 0.0, max: 0.0, last: 0.0 }, FoldedType),
        ($, folded, value) => {
          const max = $.const(INTEGER_MAX);
          $.if(folded.n.equal(max), ($) => {
            $.error(PAST_INTEGER_MAX);
          });
          return {
            sum: folded.sum.add(value),
            n: folded.n.add(1n),
            min: East.equal(folded.n, 0n).ifElse(() => value, () => East.min(folded.min, value)),
            max: East.equal(folded.n, 0n).ifElse(() => value, () => East.max(folded.max, value)),
            last: value,
          };
        },
      ),
    );
  },
  /** `(folded, rollup) → Float`: a node's own values in a tile, folded by a rollup's fold. */
  get foldedBy() {
    return East.function([FoldedType, RecordRollupType], FloatType, (_$, folded, rollup) =>
      rollup.fold.match({
        sum: () => folded.sum,
        mean: () => folded.sum.divide(folded.n.toFloat()),
        min: () => folded.min,
        max: () => folded.max,
        last: () => folded.last,
        count: () => folded.n.toFloat(),
      }));
  },
  /**
   * `(folded, rollup) → Float`: what a node holding values draws in a tile by a
   * rollup: its values folded; under a count, one — a leaf row with a value,
   * whatever the value.
   */
  get ownDraw() {
    return East.function([FoldedType, RecordRollupType], FloatType, ($, folded, rollup) => {
      const fold = $.const(NESTED_FNS.foldedBy);
      return rollup.aggregate.match({ count: () => 1.0 }, () => fold(folded, rollup));
    });
  },
  /**
   * `(own, rollups, levels, tiles, startOf, nextOf) → Dict<DrawKey, Float>`: what a
   * node holding values draws, by each rollup, at each level, in each tile its
   * values touch of those asked for.
   */
  get ownDraws() {
    return East.function(
      [DictType(DateTimeType, FloatType), ArrayType(RecordRollupType), ArrayType(RecordLevelType), SubtotalTilesType, TileStepFnType, TileStepFnType],
      DictType(DrawKeyType, FloatType),
      ($, own, rollups, levels, at, startOf, nextOf) => {
        const tiles = $.const(NESTED_FNS.foldedTiles);
        const within = $.const(NESTED_FNS.valuesAt);
        const draw = $.const(NESTED_FNS.ownDraw);
        return levels.flattenToDict((_$, level) => tiles(within(own, level, at, nextOf), level, startOf).flattenToDict((_$, folded, tile) =>
          rollups.toDict((_$, rollup) => ({ rollup, level, tile }), (_$, rollup) => draw(folded, rollup))));
      },
    );
  },
  /**
   * `(children's draws) → Dict<DrawKey, Float>`: what a parent draws, by each rollup, at
   * each level, in each tile one of its children draws in: what they draw there,
   * in key order, by the rollup's aggregate — their sum, mean, least or
   * greatest; under a count, their counts' sum.
   */
  get childDraws() {
    return East.function([ArrayType(DictType(DrawKeyType, FloatType))], DictType(DrawKeyType, FloatType), ($, children) => {
      const drawn = $.let(children.flatMap((_$, draws) => draws.toArray((_$, value, key) => ({ key, value }))));
      const gathered = $.let(drawn.groupReduce(
        (_$, draw) => draw.key,
        ($) => $.const({ sum: 0.0, n: 0n, min: 0.0, max: 0.0 }, GatheredType),
        ($, all, draw) => {
          const max = $.const(INTEGER_MAX);
          $.if(all.n.equal(max), ($) => {
            $.error(PAST_INTEGER_MAX);
          });
          return {
            sum: all.sum.add(draw.value),
            n: all.n.add(1n),
            min: East.equal(all.n, 0n).ifElse(() => draw.value, () => East.min(all.min, draw.value)),
            max: East.equal(all.n, 0n).ifElse(() => draw.value, () => East.max(all.max, draw.value)),
          };
        },
      ));
      return gathered.map((_$, all, key) => key.rollup.aggregate.match({
        sum: () => all.sum,
        mean: () => all.sum.divide(all.n.toFloat()),
        min: () => all.min,
        max: () => all.max,
        count: () => all.sum,
      }));
    });
  },
});
