/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** Record Slice wire; the existing local Slice types remain unchanged. */
import {
    ArrayType, BlobType, BooleanType, DictType, East, FloatType, FunctionType, IntegerType, NullType,
    OptionType, SetType, StringType, StructType, VariantType, type EastType,
} from "@elaraai/east";
import { ValueFormatType } from "../../contracts/format.js";
import { IconType } from "../../display/icon/types.js";
import { TimeResolutionType } from "../../contracts/time.js";
import { LiveSourceType, SeekQueryType, SeekRangeType } from "../../contracts/source.js";

/**
 * One row field's narrowing, with values encoded as typed .east literals.
 * @remarks Prefix text is raw text; every exact value and range end is a literal.
 * A narrowing holds the choices of row fields and nothing else: a read by
 * area gives its clause beside it ({@link RecordSliceReadType}, #1432). A
 * narrowing is a Dict of choices, whose values beast2 reads at exactly their
 * written type, so one an earlier release wrote does not decode under this type
 * (docs/conventions/WIRE_MIGRATION.md).
 * @property values - Exact alternatives on a leading field (one on a Set field; any number on an entries index's
 *   field, whose picks weigh a reader's rows, #1522).
 * @property range - Half-open range on the next field.
 * @property prefix - String prefix on the next field.
 */
export const RecordSliceChoiceType = VariantType({
    values: ArrayType(StringType),
    range: StructType({ from: StringType, to: StringType }),
    prefix: StringType,
});
export type RecordSliceChoiceType = typeof RecordSliceChoiceType;

/** A narrowing keyed by row-field name; its clauses follow one index path. */
export const RecordSliceWhereType = DictType(StringType, RecordSliceChoiceType);
export type RecordSliceWhereType = typeof RecordSliceWhereType;

/**
 * What a read by area asks of an area index, beside the narrowing (#1385, #1432).
 * @property window - The rows whose box meets the viewport, in world units, grown by its margin (`areaQueries`)
 * @property unplaced - The rows with no place: their `x` or `y` is `none`
 */
export const RecordSliceAreaType = VariantType({
    window: StructType({ minX: FloatType, minY: FloatType, maxX: FloatType, maxY: FloatType }),
    unplaced: NullType,
});
export type RecordSliceAreaType = typeof RecordSliceAreaType;

/**
 * What a read asks: the narrowing, and, for a read by area, its clause (#1432).
 * @property where - The row fields' choices
 * @property area - The read by area's clause; `none` for any other read
 */
export const RecordSliceReadType = StructType({ where: RecordSliceWhereType, area: OptionType(RecordSliceAreaType) });
export type RecordSliceReadType = typeof RecordSliceReadType;

/**
 * Persistable record narrowing. Resolution changes presentation only.
 * @remarks What the store keeps is the viewer's own choices. What a Slice's
 * `read` answers is the narrowing every read of its source carries: those
 * choices and, on a scoped source, the page's scope with them (#1621).
 * @property where - Current field choices.
 * @property preset - Selected preset, if any.
 * @property resolution - Shared presentation resolution; never changes row count.
 */
export const RecordSliceStateType = StructType({
    where: RecordSliceWhereType,
    preset: OptionType(StringType),
    resolution: OptionType(TimeResolutionType),
});
export type RecordSliceStateType = typeof RecordSliceStateType;

/**
 * One named narrowing supplied by the author.
 * @property id - Stable preset identity.
 * @property name - Display name.
 * @property where - Narrowing selecting this preset applies.
 */
export const RecordSlicePresetType = StructType({ id: StringType, name: StringType, where: RecordSliceWhereType });
export type RecordSlicePresetType = typeof RecordSlicePresetType;

/**
 * A known field value, ready for a chip.
 * @property value - Canonical .east literal.
 * @property label - Display label.
 */
export const RecordSliceValueType = StructType({ value: StringType, label: StringType });
export type RecordSliceValueType = typeof RecordSliceValueType;

/**
 * A field's control, derived at authoring time from its row type.
 * @property fieldId - Own row-field name.
 * @property label - Human label.
 * @property kind - string, boolean, enum, datetime, integer, or float.
 * @property optional - Offers an Unset choice.
 * @property multiple - Accepts multiple exact alternatives.
 * @property set - Indexes membership in a Set; requires exactly one value.
 * @property values - Known values and labels, including enum cases and hints.
 * @property format - Shared display format, or the kind's default.
 */
export const RecordSliceFieldType = StructType({
    fieldId: StringType, label: StringType, kind: StringType,
    optional: BooleanType, multiple: BooleanType, set: BooleanType,
    values: ArrayType(RecordSliceValueType), format: OptionType(ValueFormatType),
});
export type RecordSliceFieldType = typeof RecordSliceFieldType;

/**
 * The time tile a series or a summary index files a record's events by
 * (#1039): a day, an ISO week from Monday, a calendar month, a quarter or a
 * year, each in UTC.
 */
export const RecordSliceTileType = VariantType({ day: NullType, week: NullType, month: NullType, quarter: NullType, year: NullType });
export type RecordSliceTileType = typeof RecordSliceTileType;

/**
 * The order a series index files its entries in (#1710): by the key an event
 * is on, a key's events together, or by time, a tile's events together in
 * their keys' order. A summary index is filed by key.
 */
export const RecordSliceOrderType = VariantType({ key: NullType, time: NullType });
export type RecordSliceOrderType = typeof RecordSliceOrderType;

/**
 * What a series or a summary index files a record's events by (#1039).
 * @remarks A tiling is part of a record Slice's config, which beast2 reads at
 * exactly its written type: one an earlier release wrote holds no `copy`, and
 * does not decode under this type (docs/conventions/WIRE_MIGRATION.md).
 * @property key - The row field naming what an event is on: a Plan's resource.
 * @property from - The row field an event starts at.
 * @property to - The row field it ends at.
 * @property tile - The tile.
 * @property order - The order its entries are filed in (#1710): a series index's, by key or by time; a summary index's, by key.
 * @property copy - Whether a series index's entries carry a copy of each event — what its `value` gives of the row — in
 *   the row's place (#1725): a reader draws them as copies, and never takes one for a row. A summary index's is false.
 */
export const RecordSliceTilingType = StructType({
    key: StringType, from: StringType, to: StringType, tile: RecordSliceTileType, order: RecordSliceOrderType, copy: BooleanType,
});
export type RecordSliceTilingType = typeof RecordSliceTilingType;

/**
 * The record's totals a tile, which a summary index with no key keeps (#1732):
 * how many of its events touch each tile and the milliseconds of it they
 * cover, under its leading fields alone — what a source names in its
 * binding's `totals`, and a horizon's bars read.
 * @property from - The row field an event starts at.
 * @property to - The row field it ends at.
 * @property tile - The tile.
 */
export const RecordSliceTotalsType = StructType({ from: StringType, to: StringType, tile: RecordSliceTileType });
export type RecordSliceTotalsType = typeof RecordSliceTotalsType;

/**
 * What a summary index keeps (#1039, #1732): a resource's totals a tile, filed
 * by the key an event is on as a series index files its events (`keyed`), or
 * the record's totals a tile, under no key (`totals`). A reader of a
 * resource's totals reads the one; a horizon the other, so neither is taken
 * for the other.
 * @remarks Part of a record Slice's config, which beast2 reads at exactly its
 * written type: one an earlier release wrote, a tiling where this holds one of
 * two, does not decode under this type (docs/conventions/WIRE_MIGRATION.md).
 */
export const RecordSliceSummaryType = VariantType({ keyed: RecordSliceTilingType, totals: RecordSliceTotalsType });
export type RecordSliceSummaryType = typeof RecordSliceSummaryType;

/**
 * One available query path, invisible to users.
 * @remarks An index's metadata is part of a record Slice's config, which a
 * component's IR carries, and beast2 reads it at exactly its written type: a
 * config an earlier release wrote does not decode under this one
 * (docs/conventions/WIRE_MIGRATION.md).
 * @property name - Source selector.
 * @property fields - The row fields the index is led by, in order (#1432): a plain index's fields, a generated
 *   index's `on` — never e3's own parts, which its kind names (`interval`, `area`, `series`, `summary`).
 * @property sets - Fields that fan out; all must be fixed to one exact value.
 * @property structured - Whether the index's key is a struct of its parts, each read by its name, and not its one
 *   field's value itself: an index declared on several fields, one whose key a function computes to a struct — of a
 *   single field too — and every generated index, whose key nests its fields under `on`. An index declared on one
 *   field, or computed to one value, files each row under that value itself, whatever its type — a struct's too — and
 *   is not. It is read off the index's declaration, as its binding carries it — the fields it is declared on, its kind,
 *   and for a computed key what the binding states (`key`) — never off the shape of the key's type.
 * @property interval - An interval index: its key `{ on, node, at }`, the overlap of the row field `from` with an
 *   interval read by distinct start and carry-in queries; `from` follows the leading fields as a range the rail reads.
 * @property area - An area index (#1385): its key `{ on, area }`; the row fields its box is read from (`x`, `y`,
 *   and `width` and `height` unless the rows are points), whether `x`, `y` is the box's centre or its minimum corner,
 *   the finest cell's side in world units (a power of two), and whether `x` and `y` are Options, which makes the
 *   unplaced clause meaningful. Its entries carry their rows.
 * @property series - A series index (#1039): its events filed by the key they are on and by time, each once at the
 *   level its length fits from `tile` up, `{ on, key, level, tile }` (#1433) — or, in time order, `{ on, level, tile,
 *   key, past }` (#1710) — carrying their rows, or a copy of each (`copy`, #1725). It never serves the rail's narrowing, which would count an event past
 *   a year once for each year it is filed under: a reader reads its cells (`levelCellQueries`, `inTimeCellQueries`).
 * @property summary - A summary index (#1039): under each key and tile, `{ on, key, tile }`, how many rows touch
 *   the tile and the milliseconds of it they cover (`keyed`) — or, with no key, the record's totals under each tile,
 *   `{ on, tile }`, which a source names in its binding's `totals` (#1732). Its entries name no row, so it never serves
 *   the rail's narrowing either; a reader reads its cells (`summaryCellQueries`, `totalsCellQueries`).
 * @property entries - An entries index (#1522): its one field a Dict field of the rows, which e3 files entry by entry,
 *   each under its own key, so a key's entries across the record are one range. The rail lists the Dict's keys as the
 *   field's values, each counted by its range alone, and takes several. Its picks weigh a reader's rows — the picked
 *   entries are what a reader draws of each row, added up — and never narrow them: it answers no narrowing, and its
 *   picks stand beside every other field's choices.
 */
export const RecordSliceIndexType = StructType({
    name: StringType, fields: ArrayType(StringType), sets: SetType(StringType), structured: BooleanType,
    interval: OptionType(StructType({ from: StringType, to: StringType, optional: BooleanType })),
    area: OptionType(StructType({
        x: StringType, y: StringType, width: OptionType(StringType), height: OptionType(StringType),
        centre: BooleanType, cell: FloatType, optional: BooleanType,
    })),
    series: OptionType(RecordSliceTilingType),
    summary: OptionType(RecordSliceSummaryType),
    entries: BooleanType,
});
export type RecordSliceIndexType = typeof RecordSliceIndexType;

/**
 * Data-only schema of a record slice's controls and supported paths.
 * @property fields - Offered controls in author order.
 * @property indexes - Available query paths.
 * @property range - The field the range pill and a Plan's axis share.
 * @property search - Fields offered for prefix search.
 * @property presets - Named supported narrowings.
 * @property scope - The page's scope (#1621): each scoped field's exact values, as `.east` literals. Every read of the
 *   source carries it beside the viewer's choices, the rail offers no control of a scoped field, and nothing the viewer
 *   does clears it. A field whose list is empty — one that was an East expression — reads no rows. A config an earlier
 *   release wrote holds none, and does not decode under this type (docs/conventions/WIRE_MIGRATION.md).
 */
export const RecordSliceConfigType = StructType({
    fields: ArrayType(RecordSliceFieldType), indexes: ArrayType(RecordSliceIndexType),
    range: OptionType(StringType), search: ArrayType(StringType), presets: ArrayType(RecordSlicePresetType),
    scope: RecordSliceWhereType,
});
export type RecordSliceConfigType = typeof RecordSliceConfigType;

/**
 * A value's exact count under the other fields' choices: the rows the
 * narrowing holds with that value alone chosen for its field, as a faceted
 * search counts (#1393) — never what a click on it would show.
 * @property value - Canonical .east literal.
 * @property label - Display label.
 * @property count - Exact result count, none while pending or failed.
 * @property selected - Currently selected as an exact value.
 * @property error - Read failure for this choice, shown with Retry.
 */
export const RecordSliceCountType = StructType({
    value: StringType, label: StringType, count: OptionType(IntegerType), selected: BooleanType, error: OptionType(StringType),
});
export type RecordSliceCountType = typeof RecordSliceCountType;

/** Canonical endpoints of a field's non-empty data extent (both inclusive). */
export const RecordSliceDomainType = StructType({ from: StringType, to: StringType });
export type RecordSliceDomainType = typeof RecordSliceDomainType;

/**
 * The lowest and the highest number the rows a page holds have of a field,
 * both inclusive, both finite: a whole number's as a Float.
 * @property min - The lowest.
 * @property max - The highest.
 */
export const RecordSliceEndsType = StructType({ min: FloatType, max: FloatType });
export type RecordSliceEndsType = typeof RecordSliceEndsType;

/**
 * Record controls' non-generic handle, safe to embed in component IR.
 * @remarks The typed authoring handle adds data; chrome keeps only this shape.
 * @property key - Store identity.
 * @property config - Controls and supported paths, and the page's scope.
 * @property read - Read tracked narrowing state: the narrowing every read of the source carries, the viewer's choices and
 *   the page's scope together (#1621).
 * @property write - Replace state after validating its complete path. A scoped field's clause is the page's: the state is
 *   kept without it, and one that holds another clause for it is refused.
 * @property choose - Choose canonical values for a field; empty clears it. A scoped field takes none.
 * @property range - Set a half-open range, with canonical endpoints.
 * @property prefix - Set a String prefix.
 * @property clear - Clear one field and any dependent trailing choices; never a scoped field.
 * @property clearAll - Clear the viewer's choices; the page's scope stays.
 * @property count - Exact narrowed count; none while pending.
 * @property countWhere - Exact count of a read — a saved narrowing, and a read by area's clause — without changing current
 *   state. The read is counted as given: one that is to hold the page's scope names it, as the narrowing `read` answers does.
 * @property total - Exact count of the rows the source holds, what a narrowed count is out of: the record's primary rows,
 *   or on a scoped source the rows its page's scope holds (#1621); none while pending.
 * @property domain - Inclusive numeric/date extent, ignoring that field's range and passing over unset and NaN; none while pending or empty.
 * @property ends - A number field's lowest and highest over the rows the page holds, whatever is chosen: read off the index
 *   `recordFieldIndex` names, or the scope's own values of a field the page is scoped by, so a field the rail does not offer has
 *   them too. Unset, NaN and infinite numbers are passed over. Outer none is pending; inner none is a field no row holds a number of.
 * @property firstValues - A field's first values in their own order, each once, at most as many as asked, over the rows the page
 *   holds, whatever is chosen: read as `ends` is. An Option's are what it holds, as literals of the type it holds; each is labelled
 *   by its own words. None is pending; an empty list is a field no row holds a value of.
 * @property values - Known values, each with its exact count under the other fields' choices, the chosen marked.
 * @property suggest - At most eight distinct String values with exact counts.
 * @property replaces - Field labels a new choice would replace.
 * @property togglePreset - Set or clear a named narrowing.
 * @property setResolution - Set presentation resolution without changing narrowing.
 * @property retry - Retry failed reads against the current record revision.
 * @property sourceId - Stable record identity for a shared editing session.
 * @property contains - Exact indexed membership of a primary identity in a captured narrowing; internal editing integration.
 * @property containsRow - Exact indexed membership of an entry whose row the caller holds at the record's current revision — a Save's: the row its request began from, or the one its confirmation read back — its maintained keys sought without reading the row again; internal editing integration.
 * @property readEntry - Confirm an entry by primary identity: outer none is pending, inner none is confirmed absent. Internal editing integration.
 */
export const RecordSliceBindType = StructType({
    key: StringType,
    config: RecordSliceConfigType,
    read: FunctionType([], RecordSliceStateType),
    write: FunctionType([RecordSliceStateType], NullType),
    choose: FunctionType([StringType, ArrayType(StringType)], NullType),
    range: FunctionType([StringType, StringType, StringType], NullType),
    prefix: FunctionType([StringType, StringType], NullType),
    clear: FunctionType([StringType], NullType),
    clearAll: FunctionType([], NullType),
    count: FunctionType([], OptionType(IntegerType)),
    countWhere: FunctionType([RecordSliceReadType], OptionType(IntegerType)),
    total: FunctionType([], OptionType(IntegerType)),
    domain: FunctionType([StringType], OptionType(RecordSliceDomainType)),
    ends: FunctionType([StringType], OptionType(OptionType(RecordSliceEndsType))),
    firstValues: FunctionType([StringType, IntegerType], OptionType(ArrayType(RecordSliceValueType))),
    values: FunctionType([StringType], ArrayType(RecordSliceCountType)),
    suggest: FunctionType([StringType, StringType], OptionType(ArrayType(RecordSliceCountType))),
    replaces: FunctionType([StringType], ArrayType(StringType)),
    togglePreset: FunctionType([StringType], NullType),
    setResolution: FunctionType([OptionType(TimeResolutionType)], NullType),
    retry: FunctionType([], NullType),
    sourceId: StringType,
    readEntry: FunctionType([StringType], OptionType(OptionType(BlobType))),
    contains: FunctionType([RecordSliceWhereType, StringType], OptionType(BooleanType)),
    containsRow: FunctionType([RecordSliceWhereType, StringType, BlobType], OptionType(BooleanType)),
});
export type RecordSliceBindType = typeof RecordSliceBindType;

/**
 * Typed authoring handle; `data` preserves the narrowed window type through
 * $.let, `indexes` and `nested` the binding's declarations as its type holds
 * them, and `source` the binding itself.
 * @remarks `data` is a live source (#1354): one per binding, whatever the
 * narrowing, its reads reading the narrowing as it stands when they run and
 * its `query` naming it — so a component built over it is not built again when
 * a choice changes. `indexes` is each index's marked fields and kind (#1432),
 * and `nested` a nested series index's declaration in a part of its own
 * (#1435), as the binding gives them: a reader of the narrowed rows reads what
 * their record declares from the Slice alone. The nested part is no index's
 * marker, so the Slice offers no field of it and plans no narrowing through it.
 * `source` is the binding the Slice narrows (#1438): what a builder reading
 * the narrowed rows' nested series index reads through — its cells, its
 * maintenance and its fill of a page — the record's, whatever the narrowing.
 * `scoped` names the fields the page's scope holds (#1621), each a field of a
 * Struct whose values say nothing: the names are known where the page is
 * built, though the scope's values are the page's to give when it runs, so a
 * builder that writes a new row's scoped fields adds code for those fields
 * alone, and none over a source with no scope. `pageBase` pages the rows the
 * page holds of the source, whatever the viewer chooses (#1621): the record's
 * own, in its order, or on a scoped page the scope's, through the index on
 * exactly its fields, in their keys' order under each of its values — a
 * Sheet's rows over the source, which its key search seeks.
 * @typeParam C - The collection type one narrowed window serves.
 * @typeParam M - Each index's metadata, as the binding's type holds it.
 * @typeParam N - The binding's nested part, as its type holds it.
 * @typeParam S - The binding's type.
 * @typeParam X - The scoped fields, a Struct with a Null field named for each.
 * @param collection - Window type.
 * @param indexes - Each index's metadata type.
 * @param nested - The nested part's type.
 * @param source - The binding's type.
 * @param scoped - The scoped fields' type.
 * @returns The typed record Slice handle.
 */
export function RecordSliceHandleType<C extends EastType | string, M extends EastType | string, N extends EastType | string, S extends EastType | string,
    X extends EastType | string>(
    collection: C, indexes: M, nested: N, source: S, scoped: X,
) {
    return StructType({ ...RecordSliceBindType.fields, data: LiveSourceType(collection),
        /** Read a captured narrowing — and a read by area's clause — without replacing the shared controls' state. */
        pageWhere: FunctionType([RecordSliceReadType, IntegerType, IntegerType], OptionType(collection)),
        /** Read a window of the rows the page holds of the source: the record's own, or the scope's, in their keys' order under each of its values. */
        pageBase: FunctionType([IntegerType, IntegerType], OptionType(collection)),
        indexes,
        nested,
        source,
        scoped,
    });
}

/**
 * One source of a Slice over several records: its name, how the rail names it, and its controls.
 * @property source - The source's name (`lanes`), what `Slice.rows(slice, source)` names.
 * @property label - How the rail names it (`Bays`); none, the host's noun for it.
 * @property icon - Its icon on the rail, a Font Awesome solid icon; none, the rail's own.
 * @property slice - Its record Slice's controls, a part like any other.
 */
export const RecordSlicePartType = StructType({ source: StringType, label: OptionType(StringType), icon: OptionType(IconType), slice: RecordSliceBindType });
export type RecordSlicePartType = typeof RecordSlicePartType;

/**
 * A named narrowing over several sources, selected as one.
 * @property id - Stable preset identity, shared by each part's preset.
 * @property name - Display name.
 */
export const RecordSlicesPresetType = StructType({ id: StringType, name: StringType });
export type RecordSlicesPresetType = typeof RecordSlicesPresetType;

/**
 * A Slice over several records' non-generic handle: the product of one record
 * Slice per source, safe to embed in component IR.
 * @remarks No index relates two records, so a choice in one part never changes
 * another's result or counts. The product keeps no state of its own: its state
 * is each part's.
 * @property key - Store identity; each part's is `${key}.${source}`.
 * @property parts - Each source's controls, in source order.
 * @property presets - Narrowings over several sources; a part holds each as a preset of the same id.
 * @property clearAll - Clear every part.
 * @property togglePreset - Select a preset in every part, or clear every part when each already has it.
 */
export const RecordSlicesBindType = StructType({
    key: StringType,
    parts: ArrayType(RecordSlicePartType),
    presets: ArrayType(RecordSlicesPresetType),
    clearAll: FunctionType([], NullType),
    togglePreset: FunctionType([StringType], NullType),
});
export type RecordSlicesBindType = typeof RecordSlicesBindType;

/**
 * Typed authoring handle over several records; `sources` keeps each part's typed handle through $.let.
 * @typeParam S - Each source's typed record Slice handle type, by name.
 * @param sources - The handle types.
 * @returns The typed handle type.
 */
export function RecordSlicesHandleType<S extends Record<string, EastType>>(sources: S) {
    // The sources as a list, in the order the parts are: an object would list a source named like an integer first,
    // and StructType refuses one (#1574)
    return StructType({ ...RecordSlicesBindType.fields, sources: StructType(Object.entries(sources)) as StructType<S> });
}

/** New record-arm bind; local slice_bind remains byte-for-byte unchanged. @internal */
export const recordSliceBindPlatform = East.genericPlatform("slice_bind_record", ["S", "C", "M", "N", "X"],
    [StringType, "S", RecordSliceConfigType, RecordSliceStateType], RecordSliceHandleType("C", "M", "N", "S", "X"), { optional: true });

const descriptor = [StringType, "S", RecordSliceConfigType, RecordSliceStateType] as const;
function op<const A extends readonly (EastType | string)[], O extends EastType | string>(name: string, args: A, output: O) {
    return East.genericPlatform(`slice_record_${name}`, ["S", "C"], [...descriptor, ...args], output, { optional: true });
}

/**
 * Serializable operations carrying the binding descriptor, including after decode.
 * @remarks The narrowed data's reads (`dataPage`, `dataSeek`, `dataQuery`) read
 * the binding's narrowing when they run, so its handle captures none (#1354);
 * its total is `count`.
 * @internal
 */
export const RecordSlicePrimitives = {
    read: op("read", [], RecordSliceStateType),
    write: op("write", [RecordSliceStateType], NullType),
    choose: op("choose", [StringType, ArrayType(StringType)], NullType),
    range: op("range", [StringType, StringType, StringType], NullType),
    prefix: op("prefix", [StringType, StringType], NullType),
    clear: op("clear", [StringType], NullType),
    clearAll: op("clear_all", [], NullType),
    count: op("count", [], OptionType(IntegerType)),
    countWhere: op("count_where", [RecordSliceReadType], OptionType(IntegerType)),
    total: op("total", [], OptionType(IntegerType)),
    domain: op("domain", [StringType], OptionType(RecordSliceDomainType)),
    ends: op("ends", [StringType], OptionType(OptionType(RecordSliceEndsType))),
    firstValues: op("first_values", [StringType, IntegerType], OptionType(ArrayType(RecordSliceValueType))),
    values: op("values", [StringType], ArrayType(RecordSliceCountType)),
    suggest: op("suggest", [StringType, StringType], OptionType(ArrayType(RecordSliceCountType))),
    replaces: op("replaces", [StringType], ArrayType(StringType)),
    togglePreset: op("toggle_preset", [StringType], NullType),
    setResolution: op("set_resolution", [OptionType(TimeResolutionType)], NullType),
    pageWhere: op("page_where", [RecordSliceReadType, IntegerType, IntegerType], OptionType("C")),
    pageBase: op("page_base", [IntegerType, IntegerType], OptionType("C")),
    dataPage: op("data_page", [IntegerType, IntegerType], OptionType("C")),
    dataSeek: op("data_seek", [SeekQueryType], OptionType(SeekRangeType)),
    dataQuery: op("data_query", [], StringType),
    revision: op("revision", [], OptionType(StringType)),
    refresh: op("refresh", [OptionType(StringType)], NullType),
    retry: op("retry", [], NullType),
    readEntry: op("read_entry", [StringType], OptionType(OptionType(BlobType))),
    contains: op("contains", [RecordSliceWhereType, StringType], OptionType(BooleanType)),
    containsRow: op("contains_row", [RecordSliceWhereType, StringType, BlobType], OptionType(BooleanType)),
};

/**
 * Read one active indexed result incrementally in the renderer's read scope.
 * The result belongs to that reader; this does not extend either page cache.
 * @internal
 */
export const recordSliceReadPlatform = East.genericPlatform("slice_record_scan", ["C"], [
    StringType,
    FunctionType([], OptionType(StringType)),
    FunctionType([RecordSliceReadType], OptionType(IntegerType)),
    FunctionType([RecordSliceReadType, IntegerType, IntegerType], OptionType("C" as const)),
    RecordSliceReadType,
], OptionType("C" as const), { optional: true });
