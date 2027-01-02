/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `Sheet` IR — the UIComponent-free types of the planning spreadsheet
 * (`libs/east-ui/docs/proposals/Sheet Spec.md` §4).
 *
 * A sheet's rows are the host's structs, projected by the factory into a
 * CLOSED wire row — an id, an `owned` flag and one cell per declared column
 * — through the columns' reified accessors (the Table `valueFn` move, the
 * Plan `derive` move). The host's row type `R` and the driver's row type `D`
 * never appear here: everything the author writes over them is bridged by
 * the factory into the closed context / cell / edit types below (§4.8), so
 * the root `<Sheet>`'s payload carries ({@link SheetRootType}) is a closed
 * type.
 *
 * This file holds only plain data and closed function types — no
 * `UIComponentType`. The author-facing TYPED constructors (`Sheet.Types.Context(R, D)`, `Fill(T)`,
 * `Patch(R)`, `Proposal(R)`, `CheckContext(R)`) live here too:
 * they are type-level twins of the wire types, instantiated per row type
 * (the `Plan.Types.Series(R)` pattern).
 *
 * @packageDocumentation
 */

import {
    type EastType,
    type SubtypeExprOrValue,
    ArrayType,
    type ArrayType as ArrayTypeOf,
    AsyncFunctionType,
    BooleanType,
    BlobType,
    DateTimeType,
    DictType,
    EastTypeType,
    FloatType,
    FunctionType,
    IntegerType,
    NullType,
    OptionType,
    SetType,
    StringType,
    StructType,
    VariantType,
} from "@elaraai/east";
import { LiteralValueType } from "@elaraai/east/internal";

import { ColoringType } from "../color/types.js";
import { SheetDraftTypeFor, type SheetDraftOf } from "./transactions.js";
import { SheetDraftGroupTypeFor, type SheetDraftGroupOf } from "./drafts.js";
import { SheetEditingType } from "./editing-types.js";
import { DensityType, Sparkline, StatusValueType, Trace } from "@elaraai/east-ui";
import { CarriedRowSourceType, FieldOptionType, FieldSpecType, NumberDomainType, RecordSlicesChromeType, RecordSliceStateType, TickFormatType } from "@elaraai/east-ui/internal";

// ============================================================================
// Links — members, the typed link value, the cell
// ============================================================================

/**
 * One member of a link half — what the link grammar resolves a token to
 * (B§4.1).
 *
 * @remarks
 * A member is never a bare string the host has to re-parse: a code that
 * resolved against the register is `identified`, a `R2140-45` span is a
 * `range` the register expands, a `4 × CNC router` count is `counted`, `TBC` is
 * the dashed `placeholder`, and anything the grammar did not recognise is
 * kept verbatim as `text` — typed entry is never blocked.
 *
 * @property identified - A register code (`"R2140"`)
 * @property range - A span of codes, `from` to `to` (`"R2140-45"`, the upper bound completed)
 * @property counted - A count of a countable member (`{ n: 4, key: "CNC router" }`)
 * @property placeholder - The `TBC` placeholder
 * @property text - Free text the grammar kept as typed
 */
export const SheetMemberType = VariantType({
    identified:  StructType({ key: StringType }),
    range:       StructType({ from: StringType, to: StringType }),
    counted:     StructType({ n: IntegerType, key: StringType }),
    placeholder: NullType,
    text:        StringType,
});
/** Type alias for {@link SheetMemberType}. */
export type SheetMemberType = typeof SheetMemberType;

/**
 * The typed link value — a directed hyperedge between two sets of members
 * (B§4).
 *
 * @remarks
 * A destination-only link is `from: []`; a source-only link is `to: []`, so
 * the single-set data of B§4.2 needs no migration. The renderer's grammar is
 * the kind's parse / print pair (`Sheet.link.parse` / `Sheet.link.print`).
 *
 * @property from - The source members
 * @property to - The destination members
 */
export const SheetLinkType = StructType({
    from: ArrayType(SheetMemberType),
    to:   ArrayType(SheetMemberType),
});
/** Type alias for {@link SheetLinkType}. */
export type SheetLinkType = typeof SheetLinkType;

/**
 * An action column's cell (#1474) — the case a row is in, and its value
 * encoded (beast2, at the case's type), which the column's case names.
 *
 * @property case - The case's name
 * @property value - Its value, encoded
 */
export const SheetActionCellType = StructType({ case: StringType, value: BlobType });
/** Type alias for {@link SheetActionCellType}. */
export type SheetActionCellType = typeof SheetActionCellType;

/**
 * The payload carried inside a variant column's cell (`SheetVariantCellType`)
 * — closed and non-recursive.
 *
 * @remarks
 * Primitive, register-key, and link cases store their payload directly in the
 * matching arm so inline rendering and editors need zero re-encoding. `NullType`
 * cases store `Null`. `StructType` and nested `VariantType` cases store beast2
 * bytes in `Blob` (matching {@link SheetActionCellType}). An unset/incomplete
 * non-`NullType` case keeps its tag with `value: Null`; an unparseable edit
 * keeps its tag with `value: Invalid(text)`.
 *
 * @property Invalid - Unparseable draft text inside the active case's subcell
 * @property Null - Empty payload (`NullType` case, or unset/incomplete subcell)
 * @property Boolean - A boolean subcell payload (`boolean` / `toggle`)
 * @property Integer - An integer subcell payload (`integer`)
 * @property Float - A float subcell payload (`quantity`)
 * @property String - A string or register-key subcell payload (`text`, `reference`, `enum`, `person`, `cycle`)
 * @property DateTime - A UTC-midnight date subcell payload (`date`)
 * @property Link - A typed link subcell payload (`set` / `link`)
 * @property Blob - A beast2-encoded `StructType` or nested `VariantType` payload
 */
export const SheetVariantValueType = VariantType({
    Invalid:  StringType,
    Null:     NullType,
    Boolean:  BooleanType,
    Integer:  IntegerType,
    Float:    FloatType,
    String:   StringType,
    DateTime: DateTimeType,
    Link:     SheetLinkType,
    Blob:     BlobType,
});
/** Type alias for {@link SheetVariantValueType}. */
export type SheetVariantValueType = typeof SheetVariantValueType;

/**
 * A variant column's cell (east-workspace#1955) — the active variant case tag
 * and its conditional typed payload.
 *
 * @property tag - The active case's name
 * @property value - The case's typed payload ({@link SheetVariantValueType})
 */
export const SheetVariantCellType = StructType({
    tag:   StringType,
    value: SheetVariantValueType,
});
/** Type alias for {@link SheetVariantCellType}. */
export type SheetVariantCellType = typeof SheetVariantCellType;

/**
 * One cell of the wire row — the Table's literal cell (#206) plus the
 * typed link.
 *
 * @remarks
 * `Null` is the blank cell. A scalar column's cell is the field's value at
 * the column kind's primitive; a `set` / `link` column's cell is a
 * {@link SheetLinkType} value, never a string.
 *
 * @property Invalid - Unparseable draft text, retained verbatim until corrected
 * @property Null - The blank cell
 * @property Boolean - A boolean value (a Record's `boolean` / `toggle` column's cell)
 * @property Integer - An integer value
 * @property Float - A float value (a `quantity` column's cell; a Record's meter's)
 * @property String - A string value (text · lookup · reference · enum · stamped; a Record's title · person · cycle)
 * @property DateTime - A UTC-midnight date (a `date` column's cell); the moment an `age` counts from, or an `audit`'s change was made
 * @property Link - A typed link (a `set` / `link` column's cell)
 * @property Action - An action column's case (#1474): its name, and its value encoded (beast2, at the case's type)
 * @property Series - A series of numbers, read only (east-workspace#1728): a Record's trace and sparkline columns' cell
 * @property Variant - A variant column's cell (east-workspace#1955): the active case tag and its conditional typed value
 */
export const SheetCellType = VariantType({
    Invalid:  StringType,
    Null:     NullType,
    Boolean:  BooleanType,
    Integer:  IntegerType,
    Float:    FloatType,
    String:   StringType,
    DateTime: DateTimeType,
    Link:     SheetLinkType,
    Action:   SheetActionCellType,
    Series:   ArrayType(FloatType),
    Variant:  SheetVariantCellType,
});
/** Type alias for {@link SheetCellType}. */
export type SheetCellType = typeof SheetCellType;

/**
 * One labelled fact of a sub row's detail (#844).
 *
 * @property label - What the fact is (the renderer sets it in capitals)
 * @property value - The fact, printed
 */
export const SheetFacetType = StructType({
    label: StringType,
    value: StringType,
});
/** Type alias for {@link SheetFacetType}. */
export type SheetFacetType = typeof SheetFacetType;

/**
 * One SUB ROW on the wire (#844) — a read-only row under a line (or a flat
 * row) that shares none of the sheet's columns: a lead (`code` and `name`),
 * a detail (`chips`, then `facets`) and an `id` pinned right.
 *
 * @remarks
 * `code` and `id` are display strings, `""` for none (the band's `sub`
 * precedent). Build one with `Sheet.subRow({ … })`; declare where they come
 * from with `Sheet.subRows(R, { … })`.
 *
 * @property code - The lead's code (`"ASM"`, or a word for what the row is); `""` for none
 * @property name - The lead's words
 * @property chips - The detail's parameter chips, first
 * @property facets - The detail's labelled facts, after the chips
 * @property id - The record the sub row traces to; `""` for none
 */
export const SheetSubRowType = StructType({
    code:   StringType,
    name:   StringType,
    chips:  ArrayType(StringType),
    facets: ArrayType(SheetFacetType),
    id:     StringType,
});
/** Type alias for {@link SheetSubRowType}. */
export type SheetSubRowType = typeof SheetSubRowType;

/**
 * One LINE of a group row on the wire (#740) — its cells, addressed within
 * its group by `key`.
 *
 * @remarks
 * A line has no id of its own: its `key` is its index in the group's lines
 * array, printed. The line's cells are the line columns' projection, exactly
 * a flat row's `cells`.
 *
 * @property key - The line's address within its group
 * @property cells - Column key → cell, one entry per declared line column
 * @property subRows - The line's sub rows, in declaration order (#844; empty without `subRows`)
 */
export const SheetLineType = StructType({
    key:     StringType,
    cells:   DictType(StringType, SheetCellType),
    subRows: ArrayType(SheetSubRowType),
});
/** Type alias for {@link SheetLineType}. */
export type SheetLineType = typeof SheetLineType;

/**
 * The band a group row draws above its lines (#740) — what the band shows
 * beside its cells.
 *
 * @property sub - The eyebrow under the title (display only; `""` for none)
 * @property folded - Whether the plan opens folded
 */
export const SheetBandType = StructType({
    sub:    StringType,
    folded: BooleanType,
});
/** Type alias for {@link SheetBandType}. */
export type SheetBandType = typeof SheetBandType;

/** The cell key a group row's title rides under (#740) — never a line column's key. */
export const SHEET_TITLE_CELL = "$title";

/**
 * The cell key a row's read at the day says why it failed under (east-workspace#1734's review): the message of a mark,
 * or a column from data's `read` or `mark`, that threw over the row, a String. The renderer keeps the row's own cells
 * then, every marked one locked, and the row's meters, each read apart, stand over them. The `$` prefix keeps it clear
 * of every field name, as {@link SHEET_TITLE_CELL} does.
 */
export const SHEET_UNREAD_CELL = "$unread";

/**
 * The key of an UNRENDERED cell a column's rule projects into (#844) — a
 * date column's `level` / `actual`, a column's `detail`. The `$` prefix keeps
 * it clear of every field name, as {@link SHEET_TITLE_CELL} is.
 *
 * @param rule - The rule (`"level"`, `"actual"`, `"detail"`; an action column's `"summary"`, `"name"`, `"title"`; an audit column's `"by"`, `"verb"`; a mark's `"mark"`, its words, and `"lock"`, whether it locks; a meter column's `"max"`, the row's max — or why the app's max or tone could not be read over it — and `"tone"`, its tone's case; a button column's `"tip"`, what its control does for the row, `"when"`, whether the row has one, and `"disabled"`, why it is off)
 * @param column - The column key
 * @returns The cell key (`"$level:start"`)
 */
export function sheetRuleCell(rule: "level" | "actual" | "detail" | "summary" | "name" | "title" | "by" | "verb" | "mark" | "lock" | "max" | "tone" | "tip" | "when" | "disabled", column: string): string {
    return `$${rule}:${column}`;
}

/**
 * One wire row — the closed projection of a host row.
 *
 * @remarks
 * `cells` carries one entry per DECLARED column, always present (a blank
 * cell is `Null`); a field of the host's row with no column never crosses
 * the wire — the bridge (§4.8) reads it off the real row instead. Blank
 * padding rows are renderer state, never rows.
 *
 * On a GROUPED sheet (#740) a group row's `cells` hold the band's cells (the
 * group's fields under line columns, the title under
 * {@link SHEET_TITLE_CELL}), `lines` its lines and `band` is `some`. On a
 * flat sheet `lines` is empty and `band` is `none` — and so on a grouped
 * sheet with LOOSE rows between its groups (#846): a loose row is a row of
 * the line type, its `cells` the line columns' projection, with no lines
 * and no band.
 *
 * @property id - The row identity (the `id` field, or a keyed source's key)
 * @property owned - `true` ⇒ the row belongs to the upstream system: no copilot, stamped columns read-only
 * @property cells - Column key → cell, one entry per declared column
 * @property lines - A group row's lines, in order (empty on a flat sheet, and for a loose row)
 * @property band - A group row's band (`none` on a flat sheet, and for a loose row)
 * @property subRows - A flat or loose row's sub rows (#844; empty for a group row, whose lines carry them)
 */
export const SheetRowType = StructType({
    id:      StringType,
    owned:   BooleanType,
    locked:  OptionType(StringType),
    cells:   DictType(StringType, SheetCellType),
    lines:   ArrayType(SheetLineType),
    band:    OptionType(SheetBandType),
    subRows: ArrayType(SheetSubRowType),
});
/** Type alias for {@link SheetRowType}. */
export type SheetRowType = typeof SheetRowType;

/**
 * The sheet's own row COLLECTION — wire rows in sheet order.
 *
 * @remarks
 * The Sheet is POSITIONAL like the Table: the planner's order is the source's
 * order, so the collection is an `Array` (a `Dict` inline is refused at
 * build time — a sorted map would sit rows in key order).
 */
export const SheetRowsCollectionType = ArrayType(SheetRowType);
/** Type alias for {@link SheetRowsCollectionType}. */
export type SheetRowsCollectionType = typeof SheetRowsCollectionType;

/**
 * How a sheet's rows arrive — inline, or a window at a time — the shared
 * row-source contract (#567 / #576) at the sheet's row collection, each window
 * carrying the stored entries its rows were made from (#1599,
 * east-ui's `CarriedRowSourceType`): a sheet that writes over rows read a
 * window at a time takes a gesture on a row it shows from the entry that
 * arrived with the row's window, never from a read of its own, which is on its
 * way while the windows are read again — after a Save, or another session's
 * write. So do the rows of one that lists ways to colour them
 * (east-workspace#2172), each coloured by the entry it was made from. A sheet
 * that writes nothing and colours nothing, and one whose rows are held whole,
 * carries none.
 */
export const SheetRowsType = CarriedRowSourceType(SheetRowsCollectionType);
/** Type alias for {@link SheetRowsType}. */
export type SheetRowsType = typeof SheetRowsType;

// ============================================================================
// Registers and the driver
// ============================================================================

/**
 * One register member — the grammar's vocabulary, and nothing else.
 *
 * @remarks
 * There is no attribute bag: what a declaration needs from a driver row
 * (`uom`, `sides`) is read by an accessor at build time and stored per driver
 * key on the column that needs it ({@link SheetColumnKindType}); what a
 * provider needs (`ctx.driver`) is the typed row, looked up by the bridge.
 *
 * @property key - What the grammar resolves (`"R2140"`, `"Bay 2"`, `"CNC router"`)
 * @property label - What a chip prints
 * @property kind - The member kind (`"machine"` · `"bay"` · `"family"` · `"activity"` · …)
 * @property aliases - Alternative spellings the grammar also resolves (`"the 2 bay"`)
 * @property meta - Chip meta, shown when a half holds one chip (`"CNC router"`, `"bay · 96"`)
 * @property parent - A member's parent key — countable → identified resolution and "enumerate"
 * @property tone - An `enum` member's valence dot
 */
export const SheetRegisterMemberType = StructType({
    key:     StringType,
    label:   StringType,
    kind:    StringType,
    aliases: ArrayType(StringType),
    meta:    OptionType(StringType),
    parent:  OptionType(StringType),
    tone:    OptionType(StatusValueType),
});
/** Type alias for {@link SheetRegisterMemberType}. */
export type SheetRegisterMemberType = typeof SheetRegisterMemberType;

/**
 * One register — a list of members a column resolves against.
 *
 * @property members - The members, in declaration order
 */
export const SheetRegisterType = StructType({
    members: ArrayType(SheetRegisterMemberType),
});
/** Type alias for {@link SheetRegisterType}. */
export type SheetRegisterType = typeof SheetRegisterType;

/**
 * The driver — the `lookup` column whose member decides what the row does
 * (B§1), with its members.
 *
 * @property column - The driver column's key
 * @property members - The driver's register members
 */
export const SheetDriverType = StructType({
    column:  StringType,
    members: ArrayType(SheetRegisterMemberType),
});
/** Type alias for {@link SheetDriverType}. */
export type SheetDriverType = typeof SheetDriverType;

// ============================================================================
// Link-column vocabulary — halves, sides, locks, counted members
// ============================================================================

/**
 * One half of a link.
 *
 * @property from - The source half
 * @property to - The destination half
 */
export const SheetHalfType = VariantType({ from: NullType, to: NullType });
/** Type alias for {@link SheetHalfType}. */
export type SheetHalfType = typeof SheetHalfType;
/** String-literal shorthand for {@link SheetHalfType}. */
export type SheetHalfLiteral = "from" | "to";

/**
 * Which halves of a link column a driver member makes live (B§4.2) —
 * `Sheet.Types.Sides`, the type a driver row's `sides` field carries.
 *
 * @property both - Both halves live
 * @property from - Only the source half
 * @property to - Only the destination half
 * @property in - In place: the minus glyph, neither half moves anything
 */
export const SheetSidesValueType = VariantType({ both: NullType, from: NullType, to: NullType, in: NullType });
/** Type alias for {@link SheetSidesValueType}. */
export type SheetSidesValueType = typeof SheetSidesValueType;
/** String-literal shorthand for {@link SheetSidesValueType}. */
export type SheetSidesLiteral = "both" | "from" | "to" | "in";

/**
 * How a `String`-backed link column writes its commit back (B§4.2).
 *
 * @property asTyped - The planner's text, verbatim
 * @property canonical - Rewritten to register labels (evaluated by the renderer)
 */
export const SheetStoreType = VariantType({ asTyped: NullType, canonical: NullType });
/** Type alias for {@link SheetStoreType}. */
export type SheetStoreType = typeof SheetStoreType;
/** String-literal shorthand for {@link SheetStoreType}. */
export type SheetStoreLiteral = "asTyped" | "canonical";

/**
 * One member kind a link column accepts, and how (B§4.1).
 *
 * @property kind - The register member kind (`"machine"`, `"bay"`, `"family"`, `"range"`)
 * @property identified - The kind resolves by code (bare digits try the code prefix)
 * @property countable - The kind takes the counted form (`N x kind`)
 * @property resolvesTo - What a counted member of this kind resolves to later (`"machine"`)
 * @property ranged - Runs of consecutive identified codes are offered and printed as one range (`R2140-45`, #844)
 */
export const SheetMemberKindType = StructType({
    kind:       StringType,
    identified: BooleanType,
    countable:  BooleanType,
    resolvesTo: OptionType(StringType),
    ranged:     BooleanType,
});
/** Type alias for {@link SheetMemberKindType}. */
export type SheetMemberKindType = typeof SheetMemberKindType;

/**
 * The counted-member grammar a link column declares (B§4.1).
 *
 * @property forms - The accepted forms (`"N x kind"`, `"kind x N"`)
 * @property ops - The multiplication tokens (`"x"`, `"X"`, `"*"`, `"×"`)
 * @property appliesTo - Which member kinds may be counted (`"countable"`)
 */
export const SheetMultipleType = StructType({
    forms:     ArrayType(StringType),
    ops:       ArrayType(StringType),
    appliesTo: StringType,
});
/** Type alias for {@link SheetMultipleType}. */
export type SheetMultipleType = typeof SheetMultipleType;

/**
 * One lock rule — the tag a half shows when the driver's sides value makes
 * it read-only (B§4.2).
 *
 * @property half - The locked half
 * @property when - The driver's sides value that locks it
 * @property label - The lock tag text (`"external"`, `"in place"`)
 */
export const SheetSideLockType = StructType({
    half:  SheetHalfType,
    when:  SheetSidesValueType,
    label: StringType,
});
/** Type alias for {@link SheetSideLockType}. */
export type SheetSideLockType = typeof SheetSideLockType;

/**
 * A link column's sides declaration — the driver's `sides` accessor APPLIED
 * over the driver data, plus the lock rules.
 *
 * @remarks
 * The accessor itself never reaches the wire: the builder reifies it against
 * the driver's row type and the root evaluates it once per driver member, so
 * the renderer looks a row's sides up by its driver key.
 *
 * @property byDriver - Driver member key → the sides value
 * @property locks - The lock rules
 */
export const SheetSidesType = StructType({
    byDriver: DictType(StringType, SheetSidesValueType),
    locks:    ArrayType(SheetSideLockType),
});
/** Type alias for {@link SheetSidesType}. */
export type SheetSidesType = typeof SheetSidesType;

/**
 * A count of a countable member — the `n × CNC router` form (B§4.5) —
 * `Sheet.Types.Counted`, what an arity rule proposes.
 *
 * @property n - The count
 * @property key - The countable member's key
 */
export const SheetCountedType = StructType({ n: IntegerType, key: StringType });
/** Type alias for {@link SheetCountedType}. */
export type SheetCountedType = typeof SheetCountedType;

// ============================================================================
// The copilot — the WIRE context, fills, proposals, providers
// ============================================================================

/**
 * The WIRE copilot context — what the renderer hands a bridged provider.
 *
 * @remarks
 * The bridge (§4.8) rebuilds the author's typed context from it: `row` is
 * decoded over the REAL source row (`rowById(rowId, offset)`), every entry of
 * `rows` over its own (`rowsOffset + index`), and `driver` through the
 * driver lookup — so a field of the host's row that has no column keeps its
 * value in every provider, check, edit event and patch.
 *
 * @property drafts - Row id → its current draft, encoded
 * @property rowIndex - The row's index in `rows` (a grouped sheet: a line's index within its group)
 * @property rowId - The row's id — the source lookup's argument (a grouped sheet: a line's GROUP's id, a loose row's own)
 * @property offset - The row's source offset — the paged arm's `page` lookup
 * @property line - A grouped sheet: the line's address within its group; `none` on a flat sheet, and for a loose row (#846)
 * @property row - The row as it would be if the open editor committed (a grouped sheet: the LINE's cells)
 * @property rows - The resident sheet, real rows in sheet order (a grouped sheet: the resident GROUP rows and loose rows)
 * @property rowsOffset - The source offset of `rows[0]` (`0` on the inline arm)
 * @property partial - `true` on a paged sheet whose source is not exhausted
 * @property driver - The resolved driver member's key
 * @property today - UTC midnight — so providers stay pure
 */
export const SheetContextType = StructType({
    drafts:     DictType(StringType, BlobType),
    rowIndex:   IntegerType,
    rowId:      StringType,
    offset:     IntegerType,
    line:       OptionType(StringType),
    row:        DictType(StringType, SheetCellType),
    rows:       ArrayType(SheetRowType),
    rowsOffset: IntegerType,
    partial:    BooleanType,
    driver:     OptionType(StringType),
    today:      DateTimeType,
});
/** Type alias for {@link SheetContextType}. */
export type SheetContextType = typeof SheetContextType;

/**
 * One row check of a readiness batch ({@link SheetReadyBatchType}, #882) —
 * where its row sits among the batch's rows, and its driver.
 * @internal
 *
 * @property index - The checked row's index in the batch's `rows` (a grouped sheet: a line's GROUP's)
 * @property line - A grouped sheet: the checked line's index within its group; `none` on a flat sheet, and for a loose row (#846)
 * @property driver - The resolved driver member's key
 */
export const SheetReadyCheckType = StructType({
    index:  IntegerType,
    line:   OptionType(IntegerType),
    driver: OptionType(StringType),
});
/** Type alias for {@link SheetReadyCheckType}. */
export type SheetReadyCheckType = typeof SheetReadyCheckType;

/**
 * The WIRE readiness batch (#882) — every row check of one readiness
 * evaluation, over the rows they share; and every row an action column's gate
 * is asked of at once ({@link SheetActionKindType}, east-workspace#1915).
 * @internal
 *
 * @remarks
 * The shared fields cross the wire once, and the bridge builds the typed
 * rows from them once. A check carries only its place and its driver: its
 * row is the draft the bridge built at that place — the row's own cells over
 * its own draft — so nothing is substituted into the rows, as a
 * {@link SheetContextType}'s provisional row is.
 *
 * @property drafts - Row id → its current draft, encoded
 * @property rows - The rows, in sheet order (a grouped sheet: the GROUP rows)
 * @property rowsOffset - The source offset of `rows[0]`
 * @property partial - `true` on a paged sheet whose source is not exhausted
 * @property today - UTC midnight — so checks stay pure
 * @property checks - The checks; their results return in this order
 */
export const SheetReadyBatchType = StructType({
    drafts:     DictType(StringType, BlobType),
    rows:       ArrayType(SheetRowType),
    rowsOffset: IntegerType,
    partial:    BooleanType,
    today:      DateTimeType,
    checks:     ArrayType(SheetReadyCheckType),
});
/** Type alias for {@link SheetReadyBatchType}. */
export type SheetReadyBatchType = typeof SheetReadyBatchType;

/**
 * The WIRE fill — one proposed cell value with its provenance (B§5.1).
 *
 * @property value - The proposed cell
 * @property meta - The provenance line the strip prints
 */
export const SheetFillType = StructType({ value: SheetCellType, meta: StringType });
/** Type alias for {@link SheetFillType}. */
export type SheetFillType = typeof SheetFillType;

/**
 * The WIRE proposal — one proposed row as the cells a patch set, with its
 * provenance (B§5.2).
 *
 * @property cells - The set fields, encoded; a field the patch left `none` is absent
 * @property meta - The provenance line
 */
export const SheetProposalType = StructType({ cells: DictType(StringType, SheetCellType), meta: StringType });
/** Type alias for {@link SheetProposalType}. */
export type SheetProposalType = typeof SheetProposalType;

/**
 * One fill provider on the wire — synchronous, or asynchronous (a model
 * call). The factory picks the arm from the author's function value's East
 * type and bridges it (§4.8).
 *
 * @property sync - Runs inline within the kind's latency
 * @property async - The strip shows a pending chip; the result lands reactively, latest wins
 */
export const SheetProviderType = VariantType({
    sync:  FunctionType([SheetContextType], OptionType(SheetFillType)),
    async: AsyncFunctionType([SheetContextType], OptionType(SheetFillType)),
});
/** Type alias for {@link SheetProviderType}. */
export type SheetProviderType = typeof SheetProviderType;

/**
 * One row proposer on the wire — synchronous, or asynchronous.
 *
 * @property sync - Runs inline
 * @property async - Pending chip; latest wins
 */
export const SheetProposerType = VariantType({
    sync:  FunctionType([SheetContextType], ArrayType(SheetProposalType)),
    async: AsyncFunctionType([SheetContextType], ArrayType(SheetProposalType)),
});
/** Type alias for {@link SheetProposerType}. */
export type SheetProposerType = typeof SheetProposerType;

/**
 * The copilot's row-proposal declaration (B§5.2).
 *
 * @property ahead - At most this many proposed rows below the anchor
 * @property triggers - Column keys whose commit re-asks the proposers
 * @property ghost - Draw proposed rows as hatched ghosts (the default)
 * @property propose - The proposers, first that returns rows wins
 */
export const SheetSuggestType = StructType({
    ahead:    IntegerType,
    triggers: ArrayType(StringType),
    ghost:    BooleanType,
    propose:  ArrayType(SheetProposerType),
});
/** Type alias for {@link SheetSuggestType}. */
export type SheetSuggestType = typeof SheetSuggestType;

// ============================================================================
// Checks and arity — the WIRE check context
// ============================================================================

/**
 * The WIRE check context — what a bridged member check receives (B§2).
 *
 * @property drafts - Row id → its current draft, encoded
 * @property group - A grouped sheet: the line's GROUP row; `none` on a flat sheet, and for a loose row (#846)
 * @property rowIndex - Sheet position among real rows (a grouped sheet: a line's index within its group, a loose row's among the loose rows)
 * @property rowId - The row's id (the source lookup's argument; a grouped sheet: a line's GROUP's id, a loose row's own)
 * @property offset - The row's source offset
 * @property line - A grouped sheet: the line's address within its group; `none` on a flat sheet, and for a loose row (#846)
 * @property row - The row as it would be if the editor committed (a grouped sheet: the LINE's cells)
 * @property half - The half being edited
 * @property member - The resolved member under check
 */
export const SheetCheckContextType = StructType({
    drafts:   DictType(StringType, BlobType),
    group:    OptionType(SheetRowType),
    rowIndex: IntegerType,
    rowId:    StringType,
    offset:   IntegerType,
    line:     OptionType(StringType),
    row:      DictType(StringType, SheetCellType),
    half:     SheetHalfType,
    member:   SheetMemberType,
});
/** Type alias for {@link SheetCheckContextType}. */
export type SheetCheckContextType = typeof SheetCheckContextType;

/**
 * One member check on a link column.
 *
 * @property exists - The grammar's own: the member must resolve in the register
 * @property custom - An author rule — `some(message)` flags the member, `none` passes
 */
export const SheetCheckType = VariantType({
    exists: NullType,
    custom: FunctionType([SheetCheckContextType], OptionType(StringType)),
});
/** Type alias for {@link SheetCheckType}. */
export type SheetCheckType = typeof SheetCheckType;

/**
 * A link column's arity rule — how many members a half should hold, and
 * which countable member to propose when none are named (B§4.6).
 *
 * @property half - The half the rule counts
 * @property implied - The bridged rule over the wire context
 */
export const SheetArityType = StructType({
    half:    SheetHalfType,
    implied: FunctionType([SheetContextType], OptionType(SheetCountedType)),
});
/** Type alias for {@link SheetArityType}. */
export type SheetArityType = typeof SheetArityType;

// ============================================================================
// Column kinds
// ============================================================================

/**
 * How deep a date column reads and takes a row's date (#844) —
 * `Sheet.Types.DateLevel`, what a date column's `level` rule returns.
 *
 * @remarks
 * The cell is still one UTC instant; the level says how it is printed,
 * typed and compared with an `actual`.
 *
 * @property week - The week the date falls in (printed as its Monday)
 * @property day - The day
 * @property range - One end of the days the work may run in
 * @property time - The day and the time of day
 */
export const SheetDateLevelType = VariantType({ week: NullType, day: NullType, range: NullType, time: NullType });
/** Type alias for {@link SheetDateLevelType}. */
export type SheetDateLevelType = typeof SheetDateLevelType;
/** String-literal shorthand for {@link SheetDateLevelType}. */
export type SheetDateLevelLiteral = "week" | "day" | "range" | "time";

/**
 * A column's OPTIONS rule on the wire (#844) — the register member keys a
 * row may be offered; `none` offers the whole register.
 */
export const SheetOptionsRuleType = FunctionType([SheetContextType], OptionType(ArrayType(StringType)));
/** Type alias for {@link SheetOptionsRuleType}. */
export type SheetOptionsRuleType = typeof SheetOptionsRuleType;

// ============================================================================
// Action columns (#1474) — a variant's state machine as a column
// ============================================================================

/**
 * How an action column's case is asked for (`Sheet Actions - DX Proposal.md`
 * §2): by its type, or by the author's `take`.
 *
 * @property button - Nothing to ask (`NullType`): taken on click
 * @property menu - A choice among a variant's cases, each `NullType`, with their words
 * @property register - A choice of a register's members, by the register's name (a `String` value)
 * @property form - A form of fields over the case's value — `Fields`' specs; `scalar` when the value is no struct, its one field at the case's name
 */
export const SheetActionTakeType = VariantType({
    button:   NullType,
    menu:     ArrayType(FieldOptionType),
    register: StringType,
    form:     StructType({ specs: ArrayType(FieldSpecType), scalar: BooleanType }),
});
/** Type alias for {@link SheetActionTakeType}. */
export type SheetActionTakeType = typeof SheetActionTakeType;

/**
 * What else an action wrote, as the cells its patches set: the row's, by
 * column, and its group's band, by the column each band cell sits under.
 *
 * @property row - The row's cells
 * @property group - The band's cells (empty on a flat sheet)
 */
export const SheetActionUpdatesType = StructType({
    row:   DictType(StringType, SheetCellType),
    group: DictType(StringType, SheetCellType),
});
/** Type alias for {@link SheetActionUpdatesType}. */
export type SheetActionUpdatesType = typeof SheetActionUpdatesType;

/**
 * Whether a row may act now.
 *
 * @property open - It may: its offer is its state's `next` (or `start`)
 * @property blocked - It may not, and why — the column's `blocked` said so
 * @property incomplete - It may not: these fields of its draft are still missing or unread (T6)
 */
export const SheetActionGateType = VariantType({
    open:       NullType,
    blocked:    StringType,
    incomplete: ArrayType(StringType),
});
/** Type alias for {@link SheetActionGateType}. */
export type SheetActionGateType = typeof SheetActionGateType;

/**
 * One case of an action column on the wire — a state and the action into it.
 *
 * @property case - The case's name
 * @property label - The action's verb ("Complete")
 * @property state - The state's word ("Completed")
 * @property tone - The state's tone; `none` is neutral
 * @property icon - A Font Awesome solid icon's name
 * @property next - The cases a row in this state may go to, in order; empty for a final state
 * @property take - How the case is asked for
 * @property valueType - The case's value type
 * @property initial - What a form opens with, over the wire context and the day ({@link SheetActionKindType}), encoded at the case's type
 * @property updates - What else taking the case writes: its value encoded, the wire context, the moment and the day → the cells
 */
export const SheetActionCaseType = StructType({
    case:      StringType,
    label:     StringType,
    state:     StringType,
    tone:      OptionType(StatusValueType),
    icon:      OptionType(StringType),
    next:      ArrayType(StringType),
    take:      SheetActionTakeType,
    valueType: EastTypeType,
    initial:   OptionType(FunctionType([SheetContextType, DateTimeType], BlobType)),
    updates:   OptionType(FunctionType([BlobType, SheetContextType, DateTimeType, DateTimeType], SheetActionUpdatesType)),
});
/** Type alias for {@link SheetActionCaseType}. */
export type SheetActionCaseType = typeof SheetActionCaseType;

/**
 * What an action column's gate reads to decide whether a row may act (east-workspace#1946).
 *
 * @property draft - No `blocked` rule: checks only whether the row's own draft is complete
 * @property entry - `blocked` on a plain grouped sheet: reads the row's own entry and its lines alone
 * @property siblings - `blocked` on a flat or loose-row sheet: reads sibling entries in the contiguous run
 */
export const SheetActionGateScopeType = VariantType({
    draft:    NullType,
    entry:    NullType,
    siblings: NullType,
});
/** Type alias for {@link SheetActionGateScopeType}. */
export type SheetActionGateScopeType = typeof SheetActionGateScopeType;

/**
 * An action column's kind on the wire (#1474).
 *
 * @remarks
 * Its functions — the gate and each case's `initial` and `updates` — are handed the day after their other inputs
 * (east-workspace#1915): the day the sheet reads its cells at, as `cellsAt` is — a Record's, the day its page sets,
 * else the browser's local calendar date at UTC midnight — held while an edit is open as the cells' is. The author's
 * functions read it as their context's `day`.
 *
 * The gate is asked of rows a batch at a time ({@link SheetReadyBatchType}): the rows a sheet draws, or the rows an
 * action is taken on, over the rows they stand among, which cross the wire and are built once a batch, never once a
 * row. Without `blocked`, a row's answer reads its own draft alone; with it, the rows are completed once, and each
 * check's `blocked` reads them. A check whose `blocked` throws is blocked, its reason the error's message; the
 * others answer as they would.
 *
 * @property start - What a row with nothing taken may do (an `Option` field's)
 * @property cases - Every case, in the author's order
 * @property gate - Whether each row of a batch may act now, at the day, its answers in the checks' order: its draft complete, and not `blocked`
 * @property scope - What the gate reads ({@link SheetActionGateScopeType}): `draft` (no `blocked`), `entry` (plain grouped `blocked`), or `siblings` (flat/loose `blocked`)
 * @property summary - The rule cell holding a row's summary (S7)
 * @property name - The rule cell holding how menus, forms and the strip name the row; `none` names it by its number
 * @property title - The rule cell holding the row's words beside its name
 */
export const SheetActionKindType = StructType({
    start:   ArrayType(StringType),
    cases:   ArrayType(SheetActionCaseType),
    gate:    FunctionType([SheetReadyBatchType, DateTimeType], ArrayType(SheetActionGateType)),
    scope:   SheetActionGateScopeType,
    summary: StringType,
    name:    OptionType(StringType),
    title:   OptionType(StringType),
});
/** Type alias for {@link SheetActionKindType}. */
export type SheetActionKindType = typeof SheetActionKindType;

// ============================================================================
// The Record's kinds — a system of records' columns
// ============================================================================

/**
 * The last change to a row, as the app keeps it — `Record.Types.Change`, the
 * type a row field holds for an audit column to show and an age column to
 * count from.
 *
 * @remarks
 * The app's own processes write it (an import, an integration, a mutation of
 * its own); a Record reads it and never writes it.
 *
 * @property at - When the row last changed, or was confirmed
 * @property by - Who did it, as the app names them
 * @property verb - What they did ("changed", "confirmed", "created")
 */
export const RecordChangeType = StructType({
    at:   DateTimeType,
    by:   StringType,
    verb: StringType,
});
/** Type alias for {@link RecordChangeType}. */
export type RecordChangeType = typeof RecordChangeType;

/**
 * A cell's mark — `Record.Types.Mark`, what a column's `mark` returns: words
 * drawn in the cell, or a lock.
 *
 * @remarks
 * A locked cell takes no gesture — the grid won't step it, type into it,
 * paste into it or clear it — and its line in the side panel is read only.
 *
 * @property note - Words drawn in the cell
 * @property lock - Words drawn in a cell the grid then won't edit
 */
export const RecordMarkType = VariantType({
    note: StringType,
    lock: StringType,
});
/** Type alias for {@link RecordMarkType}. */
export type RecordMarkType = typeof RecordMarkType;

/**
 * How a cycle or toggle cell draws its state.
 *
 * @property chip - A chip holding the state's label
 * @property mark - A quieter mark: pips for a scale, a dot and a word for a tone
 */
export const SheetLookType = VariantType({ chip: NullType, mark: NullType });
/** Type alias for {@link SheetLookType}. */
export type SheetLookType = typeof SheetLookType;
/** String-literal shorthand for {@link SheetLookType}. */
export type SheetLookLiteral = "chip" | "mark";

/**
 * What an age column counts.
 *
 * @property hours - Whole hours, to the browser's clock
 * @property days - Days, from the moment's date to the Record's day — the day its page sets, else the viewer's own: one more at each of their midnights
 * @property weeks - Whole weeks of those days
 */
export const SheetAgeUnitType = VariantType({ hours: NullType, days: NullType, weeks: NullType });
/** Type alias for {@link SheetAgeUnitType}. */
export type SheetAgeUnitType = typeof SheetAgeUnitType;
/** String-literal shorthand for {@link SheetAgeUnitType}. */
export type SheetAgeUnitLiteral = "hours" | "days" | "weeks";

/**
 * How an audit cell reads its change.
 *
 * @property date - The date, its verb and who in the tooltip
 * @property blame - The date, then the verb and who beside it
 */
export const SheetAuditModeType = VariantType({ date: NullType, blame: NullType });
/** Type alias for {@link SheetAuditModeType}. */
export type SheetAuditModeType = typeof SheetAuditModeType;
/** String-literal shorthand for {@link SheetAuditModeType}. */
export type SheetAuditModeLiteral = "date" | "blame";

/**
 * What a button column's control draws (east-workspace#1915): its label, its icon, or both.
 *
 * @property label - The label alone
 * @property icon - The icon alone, the label its name and its tooltip
 * @property both - The icon, then the label
 */
export const SheetButtonShowsType = VariantType({ label: NullType, icon: NullType, both: NullType });
/** Type alias for {@link SheetButtonShowsType}. */
export type SheetButtonShowsType = typeof SheetButtonShowsType;
/** String-literal shorthand for {@link SheetButtonShowsType}. */
export type SheetButtonShowsLiteral = "label" | "icon" | "both";

/**
 * A button column's kind on the wire (east-workspace#1915): one control in each row, which calls the app with the
 * row's key and edits nothing.
 *
 * @remarks
 * Its cell is `Null`: the column sits on no field of the row. What the app says of each row — what the control does,
 * whether the row has one, and why it is off — are rule cells ({@link sheetRuleCell}), computed with the row's other
 * cells as its window is read, over the row as stored, never a draft. A rule the app gave none of has no cell.
 *
 * @property label - The control's words; with an icon alone, its name and its tooltip
 * @property icon - A Font Awesome solid icon's name; `none` without one
 * @property shows - What the control draws: the label, the icon, or both
 * @property tip - The rule cell holding what the control does for the row (a String; `Null` where the app's `tip` gave none); `none` where the column has no `tip`
 * @property when - The rule cell holding whether the row has a control (a Boolean); `none` where the column has no `when`, and every row has one
 * @property disabled - The rule cell holding why the row's control is off (a String), `Null` where it is on; `none` where the column has no `disabled`, and every control is on
 * @property press - Calls the app's `onPress` with the row's key, read back from the row's id as the row click's is
 */
export const SheetButtonKindType = StructType({
    label:    StringType,
    icon:     OptionType(StringType),
    shows:    SheetButtonShowsType,
    tip:      OptionType(StringType),
    when:     OptionType(StringType),
    disabled: OptionType(StringType),
    press:    FunctionType([StringType], NullType),
});
/** Type alias for {@link SheetButtonKindType}. */
export type SheetButtonKindType = typeof SheetButtonKindType;

/**
 * The tone of an explanatory note inside a calculated column's editor.
 *
 * @property neutral - Calm instruction / context note
 * @property info - Highlighted guidance note
 * @property warning - Caution note (e.g. unit conversion or operational constraint)
 */
export const SheetCalculatedNoteToneType = VariantType({
    neutral: NullType,
    info:    NullType,
    warning: NullType,
});
/** Type alias for {@link SheetCalculatedNoteToneType}. */
export type SheetCalculatedNoteToneType = typeof SheetCalculatedNoteToneType;
/** String-literal shorthand for {@link SheetCalculatedNoteToneType}. */
export type SheetCalculatedNoteToneLiteral = "neutral" | "info" | "warning";

/**
 * The wire outcome of evaluating a calculated column's formula over filled inputs
 * and the active row's draft context.
 *
 * @property ok - Valid calculated cell value (stored on Apply)
 * @property invalid - Validation message explaining why the inputs cannot be applied (`""` for a generic message)
 */
export const SheetCalculatedResultType = VariantType({
    ok:      SheetCellType,
    invalid: StringType,
});
/** Type alias for {@link SheetCalculatedResultType}. */
export type SheetCalculatedResultType = typeof SheetCalculatedResultType;

/**
 * One ordered item inside a calculated column's editor form.
 *
 * @property field - Input field name into `SheetCalculatedKindType.specs` (`spec.path[0]`)
 * @property note - Explanatory text block (static text or indexed into `evaluateContext`)
 * @property readonly - Read-only row/context value readout (indexed into `evaluateContext`)
 */
export const SheetCalculatedItemType = VariantType({
    field: StringType,
    note: StructType({
        tone:         SheetCalculatedNoteToneType,
        staticText:   OptionType(StringType),
        dynamicIndex: OptionType(IntegerType),
    }),
    readonly: StructType({
        label:        StringType,
        help:         OptionType(StringType),
        dynamicIndex: IntegerType,
    }),
});
/** Type alias for {@link SheetCalculatedItemType}. */
export type SheetCalculatedItemType = typeof SheetCalculatedItemType;

/**
 * A calculated column's kind on the wire — both standalone (`Sheet.column.calculated` /
 * `Record.column.calculated`) and as a `column.variant` case value subcell.
 *
 * @property inputType - Synthesized `StructType` of all declared `calculated.field` items (for beast2 encode/decode)
 * @property outputType - Target cell value East type `V`
 * @property specs - Resolved `FieldForm` specs for the input struct
 * @property items - Ordered form items (fields, notes, and read-only context readouts)
 * @property overrideSpec - Optional `FieldForm` spec for manual override of type `Option<V>` (`none` when override is disabled)
 * @property outputLabel - Heading above the read-only calculated preview well (`none` ⇒ localized default)
 * @property actionLabel - Primary commit button label (`none` ⇒ localized default "Apply")
 * @property unit - Static unit suffix printed after Float/Integer outputs
 * @property uom - Driver-dependent unit dictionary keyed by driver member key
 * @property format - Optional numeric display format (for Float/Integer outputs)
 * @property print - Optional custom display formatter (`SheetCellType → String`)
 * @property calculate - Synchronous formula (`(inputsBlob, ctx) → SheetCalculatedResultType`)
 * @property initial - Optional initial-input seed (`(currentCell, ctx) → Option<inputsBlob>`)
 * @property evaluateContext - Optional batched evaluator for dynamic notes and read-only items (`ctx → Array<Option<String>>`)
 */
export const SheetCalculatedKindType = StructType({
    inputType:       EastTypeType,
    outputType:      EastTypeType,
    specs:           ArrayType(FieldSpecType),
    items:           ArrayType(SheetCalculatedItemType),
    overrideSpec:    OptionType(FieldSpecType),
    outputLabel:     OptionType(StringType),
    actionLabel:     OptionType(StringType),
    unit:            OptionType(StringType),
    uom:             OptionType(DictType(StringType, StringType)),
    format:          OptionType(TickFormatType),
    print:           OptionType(FunctionType([SheetCellType], StringType)),
    calculate:       FunctionType([BlobType, SheetContextType], SheetCalculatedResultType),
    initial:         OptionType(FunctionType([SheetCellType, SheetContextType], OptionType(BlobType))),
    evaluateContext: OptionType(FunctionType([SheetContextType], ArrayType(OptionType(StringType)))),
});
/** Type alias for {@link SheetCalculatedKindType}. */
export type SheetCalculatedKindType = typeof SheetCalculatedKindType;

/**
 * How a variant column case's conditional value subcell is rendered and edited
 * (east-workspace#1955) — closed and non-recursive.
 *
 * @property empty - `NullType` case: no divider and no value subcell
 * @property text - Inline text editor
 * @property integer - Inline integer editor
 * @property quantity - Inline float editor with optional unit/uom/format
 * @property date - Inline date editor with optional base column and format
 * @property reference - Inline register lookup
 * @property enum - Inline register enum picker
 * @property set - Inline register member set
 * @property link - Inline directed link
 * @property custom - Author parse/print pair
 * @property boolean - Inline checkbox (`<Record>` only)
 * @property toggle - Inline two-state word toggle (`<Record>` only)
 * @property cycle - Inline stepped register/variant cycle (`<Record>` only)
 * @property person - Inline person picker (`<Record>` only)
 * @property form - Anchored `FieldForm` popover over `FieldSpecType`s (`StructType` or nested `VariantType` payload in `Blob`)
 * @property calculated - Calculated input subcell (`SheetCalculatedKindType`): opens an input form, evaluates a synchronous formula live, and commits `V` on Apply
 */
export const SheetVariantSubcellType = VariantType({
    empty:     NullType,
    text:      NullType,
    integer:   NullType,
    quantity:  StructType({ uom: OptionType(DictType(StringType, StringType)), unit: OptionType(StringType), format: OptionType(TickFormatType) }),
    date:      StructType({ base: OptionType(StringType), format: OptionType(StringType) }),
    reference: StructType({ register: StringType }),
    enum:      StructType({ register: StringType, options: OptionType(SheetOptionsRuleType) }),
    set:       StructType({
        register: StringType,
        members:  ArrayType(SheetMemberKindType),
        multiple: OptionType(SheetMultipleType),
        store:    SheetStoreType,
    }),
    link:      StructType({
        register: StringType,
        members:  ArrayType(SheetMemberKindType),
        multiple: OptionType(SheetMultipleType),
        sides:    OptionType(SheetSidesType),
        arity:    OptionType(SheetArityType),
        check:    ArrayType(SheetCheckType),
        store:    SheetStoreType,
        options:  OptionType(SheetOptionsRuleType),
    }),
    custom:    StructType({
        accepts: StringType,
        parse:   FunctionType([StringType, SheetContextType], OptionType(SheetCellType)),
        print:   FunctionType([SheetCellType], StringType),
    }),
    calculated: SheetCalculatedKindType,
    boolean:   NullType,
    toggle:    StructType({ on: StringType, off: StringType, look: SheetLookType }),
    cycle:     StructType({ register: StringType, scale: BooleanType, look: SheetLookType }),
    person:    StructType({ register: StringType, unassigned: OptionType(StringType) }),
    form:      StructType({ specs: ArrayType(FieldSpecType), scalar: BooleanType }),
});
/** Type alias for {@link SheetVariantSubcellType}. */
export type SheetVariantSubcellType = typeof SheetVariantSubcellType;

/**
 * One case of a variant column on the wire (east-workspace#1955).
 *
 * @property case - The case's name
 * @property label - Full case label shown in the dropdown listbox and inspector
 * @property short - Optional compact label shown on the inline cell trigger
 * @property tone - Valence dot and tag tone; `none` is neutral
 * @property aliases - Extra spellings typed entry and paste resolve to this case
 * @property valueType - The case's East payload type
 * @property subcell - How the case's conditional value subcell draws and edits ({@link SheetVariantSubcellType})
 * @property default - Static default payload seeded when switching into this case
 * @property defaultFn - Dynamic default payload evaluated over the wire context when switching into this case
 * @property summary - Live summary printer for `Blob` payloads (`StructType` / nested `VariantType`) over `(bytes, ctx)`
 */
export const SheetVariantCaseType = StructType({
    case:      StringType,
    label:     StringType,
    short:     OptionType(StringType),
    tone:      OptionType(StatusValueType),
    aliases:   ArrayType(StringType),
    valueType: EastTypeType,
    subcell:   SheetVariantSubcellType,
    default:   OptionType(SheetVariantValueType),
    defaultFn: OptionType(FunctionType([SheetContextType], OptionType(SheetVariantValueType))),
    summary:   OptionType(FunctionType([BlobType, SheetContextType], OptionType(StringType))),
});
/** Type alias for {@link SheetVariantCaseType}. */
export type SheetVariantCaseType = typeof SheetVariantCaseType;

/**
 * A variant column's kind on the wire (east-workspace#1955).
 *
 * @property cases - Every case of the variant in author declaration order
 * @property summary - Optional rule cell key holding pre-projected summaries for `Blob` cases
 * @property optional - Whether the column accepts `none` (`Option<V>` field, or an `each` column that clears to `none`)
 * @property tagWidth - Optional fixed CSS width for the tag select rail (e.g. `"84px"`); auto-sized per column from widest case label when `none`
 */
export const SheetVariantKindType = StructType({
    cases:    ArrayType(SheetVariantCaseType),
    summary:  OptionType(StringType),
    optional: BooleanType,
    tagWidth: OptionType(StringType),
});
/** Type alias for {@link SheetVariantKindType}. */
export type SheetVariantKindType = typeof SheetVariantKindType;

/**
 * The column kind — what a column parses, displays and proposes (§3.2).
 *
 * @remarks
 * Every function stored here takes the CLOSED context / cell types; the
 * author's typed functions are bridged into them by the factory. The
 * accessors that read the driver's row (`uom`, `sides.value`) are not stored
 * at all — the builder reifies them against the driver's row type, the root
 * applies them over the driver data, and they land as dictionaries keyed by
 * the driver member's key.
 *
 * A date's `level` and `actual` and an `options` rule (#844) ride here too:
 * `level` / `actual` name the unrendered cell ({@link sheetRuleCell}) the
 * row projection filled, `options` is the bridged rule over the wire
 * context — the renderer offers only those members, while typed text still
 * resolves against the whole register.
 *
 * @property text - Free text
 * @property date - A UTC-midnight date; `base` names the column relative entry counts from, `format` a display pattern, `level` the cell holding the row's {@link SheetDateLevelType} tag, `actual` the cell holding when the work really happened
 * @property quantity - A float with a unit per driver member (`uom`) or one `unit` for every row, and a display format
 * @property integer - A whole number
 * @property lookup - A scored register lookup — the driver column names the driver's register; `options` narrows what a row is offered
 * @property reference - A lookup over a flat member list
 * @property enum - An upper-cased register word with a valence dot; `options` narrows what a row is offered
 * @property set - Comma members, the link grammar without an arrow
 * @property link - `from > to` — the split cell (§3.4); `options` narrows what a row is offered
 * @property stamped - A read-only code an upstream system owns
 * @property custom - An author parse / print pair over the field's own payload
 * @property action - A variant's state machine: each case a state and the action into it (#1474)
 * @property variant - A typed variant column: inline select tag picker plus conditional typed value subcell (east-workspace#1955)
 * @property calculated - A calculated input column (`SheetCalculatedKindType`): opens an input form, evaluates a synchronous East formula live, and commits `V` on Apply
 * @property title - A record's title, its initials before it when `avatar`; a Record's
 * @property person - A person, by a register's key: neutral initials, or no one; a Record's
 * @property boolean - A checkbox; a Record's
 * @property toggle - Two states on a Boolean, each a word; a Record's
 * @property cycle - A register's members, stepped by a click — a `scale` steps up the heat ramp, otherwise each member's tone; a Record's
 * @property age - Hours from a moment to the browser's clock, or days or weeks from its date to the Record's day: `elapsed(since, at)` — `at` the clock's instant for hours; for days and weeks the day the Record's page sets, as it gives it, else the viewer's day at UTC midnight — warning at `stale`; read only, a Record's
 * @property audit - The last change the app kept: the cell its moment, `by` and `verb` the rule cells holding who and what; read only, a Record's
 * @property trace - A row's series as one track of value-coloured steps (east-workspace#1728), drawn with east-ui's Trace: its `now`, its steps' labels (`axis`), its `scale` and its `future`, Trace's own, `domain` one scale for every row, and the words for a row with no series (`absent`); read only, a Record's
 * @property sparkline - A row's series as a line or an area across the cell (east-workspace#1729), drawn with east-ui's Sparkline: its `type`, Sparkline's own, `domain` one vertical scale for every row, and the words for a row with no series (`absent`); read only, a Record's
 * @property meter - A row's value against its max as a filled bar and its percent (east-workspace#1730), drawn with east-ui's Meter: `max` the cell holding the row's max, a Float — or, where the app's max or tone threw over the row, the error's message, a String — `tone` the one holding its tone's case (`none` without a tone, the bar the brand's) — each read at the day over the row's entry or its draft (`cellsAt`), so they follow the draft — and the words for a row with no value (`absent`); read only, a Record's
 * @property button - One control in each row, its label, its icon or both, a press calling the app with the row's key (east-workspace#1915): on no field, its cell `Null`, the rule cells `tip`, `when` and `disabled` saying what it does, whether the row has one and why it is off ({@link SheetButtonKindType}); it edits nothing, a Record's
 */
export const SheetColumnKindType = VariantType({
    text:      NullType,
    date:      StructType({
        base:   OptionType(StringType),
        format: OptionType(StringType),
        level:  OptionType(StringType),
        actual: OptionType(StringType),
    }),
    quantity:  StructType({ uom: OptionType(DictType(StringType, StringType)), unit: OptionType(StringType), format: OptionType(TickFormatType) }),
    integer:   NullType,
    lookup:    StructType({ register: StringType, options: OptionType(SheetOptionsRuleType) }),
    reference: StructType({ register: StringType }),
    enum:      StructType({ register: StringType, options: OptionType(SheetOptionsRuleType) }),
    set:       StructType({
        register: StringType,
        members:  ArrayType(SheetMemberKindType),
        multiple: OptionType(SheetMultipleType),
        store:    SheetStoreType,
    }),
    link:      StructType({
        register: StringType,
        members:  ArrayType(SheetMemberKindType),
        multiple: OptionType(SheetMultipleType),
        sides:    OptionType(SheetSidesType),
        arity:    OptionType(SheetArityType),
        check:    ArrayType(SheetCheckType),
        store:    SheetStoreType,
        options:  OptionType(SheetOptionsRuleType),
    }),
    stamped:   StructType({ owner: OptionType(StringType) }),
    custom:    StructType({
        accepts: StringType,
        parse:   FunctionType([StringType, SheetContextType], OptionType(SheetCellType)),
        print:   FunctionType([SheetCellType], StringType),
    }),
    calculated: SheetCalculatedKindType,
    action:    SheetActionKindType,
    variant:   SheetVariantKindType,
    title:     StructType({ avatar: BooleanType }),
    person:    StructType({ register: StringType, unassigned: OptionType(StringType) }),
    boolean:   NullType,
    toggle:    StructType({ on: StringType, off: StringType, look: SheetLookType }),
    cycle:     StructType({ register: StringType, scale: BooleanType, look: SheetLookType }),
    age:       StructType({
        unit:    SheetAgeUnitType,
        stale:   OptionType(IntegerType),
        absent:  OptionType(StringType),
        elapsed: FunctionType([DateTimeType, DateTimeType], IntegerType),
    }),
    audit:     StructType({ mode: SheetAuditModeType, absent: OptionType(StringType), by: StringType, verb: StringType }),
    trace:     StructType({
        now:    OptionType(IntegerType),
        axis:   OptionType(ArrayType(StringType)),
        scale:  Trace.Types.Scale,
        future: Trace.Types.Future,
        domain: OptionType(NumberDomainType),
        absent: OptionType(StringType),
    }),
    sparkline: StructType({
        type:   Sparkline.Types.ChartType,
        domain: OptionType(NumberDomainType),
        absent: OptionType(StringType),
    }),
    meter:     StructType({ max: StringType, tone: OptionType(StringType), absent: OptionType(StringType) }),
    button:    SheetButtonKindType,
});
/** Type alias for {@link SheetColumnKindType}. */
export type SheetColumnKindType = typeof SheetColumnKindType;
/** String-literal shorthand for the arms of {@link SheetColumnKindType}. */
export type SheetColumnKindLiteral =
    | "text" | "date" | "quantity" | "integer" | "lookup" | "reference" | "enum"
    | "set" | "link" | "stamped" | "custom" | "calculated" | "action" | "variant"
    | "title" | "person" | "boolean" | "toggle" | "cycle" | "age" | "audit"
    | "trace" | "sparkline" | "meter" | "button";

/**
 * The column from data and the member a wire column was made for, the field
 * it reads and writes, and whether its cells take a clear.
 *
 * @property column - The column from data, by its key in the columns map
 * @property field - The row's field the column reads and writes: its key, or the one its `field` names
 * @property member - The register member's key, or the struct's field, whose value the column's cells show
 * @property clears - Whether a clear writes `none`: the cell's value is an `Option` — a `Dict`'s entry, a struct's optional field, or a `write` that takes one; where it isn't, the cell refuses a clear
 */
export const SheetColumnFromType = StructType({
    column:  StringType,
    field:   StringType,
    member:  StringType,
    clears:  BooleanType,
});
/** Type alias for {@link SheetColumnFromType}. */
export type SheetColumnFromType = typeof SheetColumnFromType;

/**
 * Where a column's marks cross: two unrendered cells beside each of its cells,
 * as an audit column's `by` and `verb` do — a mark's words, and whether it
 * locks the cell. A row with no mark there holds neither.
 *
 * @property words - The cell holding the mark's words, a `String`
 * @property lock - The cell holding whether the mark locks its cell, a `Boolean`
 */
export const SheetMarkCellsType = StructType({
    words: StringType,
    lock:  StringType,
});
/** Type alias for {@link SheetMarkCellsType}. */
export type SheetMarkCellsType = typeof SheetMarkCellsType;

/**
 * One declared column.
 *
 * @remarks
 * `dataType` is the row field's static type and `payloadType` the kind's
 * payload (a custom kind's primitive), both as type values, so the renderer
 * parses and prints without the host types (the Table `dataType` / `valueType`
 * precedent). `editable` is `false` for a stamped column, a `value`-projected
 * column, or by option.
 *
 * A column from data crosses as one wire column per member, each keyed
 * `column:member` and naming both in `from`; its `dataType` is the value one
 * cell holds. Its cells, and every column's marks, are no part of a row: the
 * renderer reads them at its day through the root's `cellsAt`.
 *
 * @property key - The column key — the row field it sits on; a column from data's, `column:member`
 * @property header - The header line
 * @property sub - The grey second header line
 * @property width - CSS width
 * @property kind - The column kind
 * @property dataType - The row field's static type; a column from data's, the value one cell holds
 * @property payloadType - The kind's payload type
 * @property editable - Whether the sheet writes the column
 * @property fill - The fill providers; the first that yields wins
 * @property detailCell - The unrendered cell whose text is the column's detail — the hover and the strip (#844)
 * @property from - A column from data's: the column and member it was made for, the field it reads and writes, and whether its cells take a clear
 * @property mark - Where the column's marks cross, when it has a `mark`
 */
export const SheetColumnType = StructType({
    key:         StringType,
    header:      StringType,
    sub:         OptionType(StringType),
    width:       OptionType(StringType),
    kind:        SheetColumnKindType,
    dataType:    EastTypeType,
    payloadType: EastTypeType,
    editable:    BooleanType,
    fill:        ArrayType(SheetProviderType),
    detailCell:  OptionType(StringType),
    from:        OptionType(SheetColumnFromType),
    mark:        OptionType(SheetMarkCellsType),
});
/** Type alias for {@link SheetColumnType}. */
export type SheetColumnType = typeof SheetColumnType;

// ============================================================================
// Grouped rows (#740) — the band's cells and the group declaration
// ============================================================================

/**
 * One cell of a group row's band (#740) — a group field drawn under a line
 * column (or the title), exactly a column declared over the group's row.
 *
 * @property key - The cell key: a line column's key, or {@link SHEET_TITLE_CELL}
 * @property field - The group row's field the cell reads and writes
 * @property kind - The cell's kind (the §3.2 table; no `lookup`, `set`, `link` or `custom` in a band)
 * @property dataType - The group field's static type
 * @property payloadType - The kind's payload type
 * @property editable - Whether the band writes the field
 */
export const SheetGroupCellType = StructType({
    key:         StringType,
    field:       StringType,
    kind:        SheetColumnKindType,
    dataType:    EastTypeType,
    payloadType: EastTypeType,
    editable:    BooleanType,
});
/** Type alias for {@link SheetGroupCellType}. */
export type SheetGroupCellType = typeof SheetGroupCellType;

/**
 * The host's word for a group (#844) — what fold-all, the footer count, hints
 * and the new-group button call a group. When the declaration names none the
 * wire carries none, and the renderer says its own word — its message
 * table's, so a translation reaches it (#861).
 *
 * @property singular - One group (`"order"`)
 * @property plural - Several (`"orders"`)
 */
export const SheetNounType = StructType({
    singular: StringType,
    plural:   StringType,
});
/** Type alias for {@link SheetNounType}. */
export type SheetNounType = typeof SheetNounType;

/**
 * The group declaration (#740) — how a grouped sheet's rows carry their
 * lines, and what the band draws.
 *
 * @property lines - The group row's field that holds the lines — an `Array<L>`, so a line's key is its position
 * @property cells - The band's cells, the title first under {@link SHEET_TITLE_CELL}
 * @property noun - The host's word for a group (#844); `none` ⇒ the renderer's own (#861)
 * @property loose - `true` ⇒ the source's entries are `Sheet.Types.Entry(P, "lines")`: a group, or a LOOSE row of the line type between the groups (#846) — a wire row with no band
 * @property colorings - The ways its groups' own rows may be coloured (east-workspace#2172), in the order `Sheet.group`'s `color` lists them: what the first answers of a group's {@link SheetRowColorsType} are to
 */
export const SheetGroupType = StructType({
    lines: StringType,
    cells: ArrayType(SheetGroupCellType),
    noun:  OptionType(SheetNounType),
    loose: BooleanType,
    colorings: ArrayType(ColoringType),
});
/** Type alias for {@link SheetGroupType}. */
export type SheetGroupType = typeof SheetGroupType;

// ============================================================================
// Views, edits, selection, footer, style
// ============================================================================

/**
 * One saved view (B§8, #1345) — `Sheet.Types.RecordView`: the narrowing of
 * every source of the sheet's `Slice.bindRecords` when the view was made, by
 * the source's name, evaluated live as a tab.
 *
 * @remarks
 * A source the view does not hold opens with nothing chosen, as a preset
 * clears a source it does not name. The `rows` source's narrowing is drawn
 * over the record's rows as the lens (B§8, #1349): a filtered spreadsheet,
 * showing only the rows the narrowing keeps, each at its row number.
 *
 * @property id - Stable identity
 * @property name - The tab name
 * @property narrowing - Each source's narrowing, by the source's name (`rows`, `rowTemplates`)
 * @property folds - A grouped sheet's fold overrides (#740): group id → folded; a group not listed opens as its `folded` accessor says
 */
export const SheetRecordViewType = StructType({
    id:        StringType,
    name:      StringType,
    narrowing: DictType(StringType, RecordSliceStateType),
    folds:     DictType(StringType, BooleanType),
});
/** Type alias for {@link SheetRecordViewType}. */
export type SheetRecordViewType = typeof SheetRecordViewType;


/**
 * Where an edit came from — provenance a host can measure copilot uptake by (B§1).
 *
 * @property typed - The planner typed it
 * @property pasted - A paste
 * @property fill - A copilot fill was taken
 * @property row - A row fill (⌘⏎)
 * @property pattern - A proposed row was taken
 */
export const SheetSourceType = VariantType({
    typed:   NullType,
    pasted:  NullType,
    fill:    NullType,
    row:     NullType,
    pattern: NullType,
});
/** Type alias for {@link SheetSourceType}. */
export type SheetSourceType = typeof SheetSourceType;
/** String-literal shorthand for {@link SheetSourceType}. */
export type SheetSourceLiteral = "typed" | "pasted" | "fill" | "row" | "pattern";

/**
 * The WIRE edit event — a raw commit / insert / remove carrying the wire row
 * inside a renderer gesture. These records never call an author callback;
 * the editing session emits one complete PatchEvent after the gesture.
 * @internal
 *
 * On a grouped sheet (#740) the three row arms are the GROUP's — a band
 * cell committed, a group created, groups removed — and the line arms carry
 * a line's address within its group; `row` is always the whole group row.
 *
 * @property commit - One cell committed: the row AFTER the commit, and its source offset
 * @property insert - A row appended after `afterRowId` (`none` ⇒ at the end)
 * @property remove - Rows removed by id
 * @property lineCommit - A line's cell committed: the GROUP row after the commit, the line's key, the column
 * @property lineInsert - A line inserted into a group after `after` (`none` ⇒ first), at `line`
 * @property lineRemove - Lines removed from a group, by key
 */
export const SheetEditType = VariantType({
    commit:     StructType({ rowId: StringType, offset: IntegerType, key: StringType, row: SheetRowType, source: SheetSourceType }),
    insert:     StructType({ afterRowId: OptionType(StringType), row: SheetRowType, source: SheetSourceType }),
    remove:     StructType({ rowIds: ArrayType(StringType) }),
    lineCommit: StructType({ rowId: StringType, offset: IntegerType, line: StringType, key: StringType, row: SheetRowType, source: SheetSourceType }),
    lineInsert: StructType({ rowId: StringType, offset: IntegerType, after: OptionType(StringType), line: StringType, row: SheetRowType, source: SheetSourceType }),
    lineRemove: StructType({ rowId: StringType, offset: IntegerType, lines: ArrayType(StringType), row: SheetRowType }),
});
/** Type alias for {@link SheetEditType}. */
export type SheetEditType = typeof SheetEditType;

/**
 * The selection ring's position — `Sheet.Types.Selection`.
 *
 * @property rowId - The selected row (`none` ⇒ a blank padding row or nothing); a grouped sheet: the GROUP's id
 * @property line - A grouped sheet: the selected line's key within its group (`none` on the band, a blank line, or a flat sheet)
 * @property key - The selected column (a band: the line column the cell sits under, or `$title`)
 */
export const SheetSelectionType = StructType({
    rowId: OptionType(StringType),
    line:  OptionType(StringType),
    key:   OptionType(StringType),
});
/** Type alias for {@link SheetSelectionType}. */
export type SheetSelectionType = typeof SheetSelectionType;

/**
 * A click on a row, as the grid reports it (east-workspace#1727): the row by its id, its place in its group, and the
 * column clicked. The sheet reads the id back as the rows' key and calls the author's `onRowClick` with
 * `Sheet.Types.RowClick(K)` ({@link SheetRowClickTypeFor}).
 *
 * @property rowId - The row clicked, as the grid identifies it — on a grouped sheet, the GROUP's id
 * @property index - A grouped sheet: the clicked line's place among its group's lines, from 0 (`none` on the band, a loose row, or a flat sheet)
 * @property column - The column clicked, as {@link SheetSelectionType} names it (a band: the line column the cell sits under, or `$title`); `none` for the row's number
 */
export const SheetRowClickType = StructType({
    rowId:  StringType,
    index:  OptionType(IntegerType),
    column: OptionType(StringType),
});
/** Type alias for {@link SheetRowClickType}. */
export type SheetRowClickType = typeof SheetRowClickType;

/**
 * One footer item (B§9).
 *
 * @property text - The footer text
 * @property tone - Optional status tint
 */
export const SheetFooterItemType = StructType({
    text: StringType,
    tone: OptionType(StatusValueType),
});
/** Type alias for {@link SheetFooterItemType}. */
export type SheetFooterItemType = typeof SheetFooterItemType;

/**
 * The Sheet style — the gutter width. The sheet fills the box it is given,
 * its frame's, and scrolls its own rows there (#1216).
 *
 * @property gutterWidth - The row-number gutter width, a CSS px size
 */
export const SheetStyleType = StructType({
    gutterWidth: OptionType(StringType),
});
/** Type alias for {@link SheetStyleType}. */
export type SheetStyleType = typeof SheetStyleType;

/**
 * The Sheet on a phone (`Mobile Sheet Spec.md` §9): a frame 560 px wide or
 * narrower pages a window of its columns, and pins the column `pin` names at
 * the left beside it — none unless it names one (ruled 3 Nov 2026). Above
 * 560 px it does nothing.
 *
 * @property pin - The column the phone pins at the left; `none` pins none
 * @property columns - How many columns the window shows at once beside any pinned one, 1 to 3; `none` shows 2
 */
export const SheetNarrowType = StructType({
    pin:     OptionType(StringType),
    columns: OptionType(IntegerType),
});
/** Type alias for {@link SheetNarrowType}. */
export type SheetNarrowType = typeof SheetNarrowType;

// ============================================================================
// Root
// ============================================================================

/**
 * What a row's cells at a day are read over: its entry, as the source holds
 * it, or its draft, once the session holds one — each encoded at the editing
 * session's schemas (`entryType`, `draftType`).
 *
 * @property entry - The row's entry, as `editing.readEntry` answers it
 * @property draft - The row's draft, as the session holds it
 */
export const SheetReadFromType = VariantType({
    entry: BlobType,
    draft: BlobType,
});
/** Type alias for {@link SheetReadFromType}. */
export type SheetReadFromType = typeof SheetReadFromType;

/**
 * What a row answers to each of its kind's colourings (east-workspace#2172),
 * in their order: a flat or a loose row its own, a group its own and each of
 * its lines'. An answer is as an item's is (`ItemColorsType`): Null for no
 * value, no condition holding, or a function that threw; a category's value or
 * a condition's words; a range's number. It is `none` for one the row's draft
 * cannot answer yet, where the row keeps the answer it had: a function of a
 * row not yet whole, and for a group one whose every line is not.
 *
 * @property row - The row's own: a flat or a loose row's to the root's `colorings`, a group's to its group's
 * @property lines - A group's lines', each line by its place among the lines the row was read over, to the root's `colorings`; empty for any other row, and where the lines list none
 */
export const SheetRowColorsType = StructType({
    row:   ArrayType(OptionType(LiteralValueType)),
    lines: ArrayType(ArrayType(OptionType(LiteralValueType))),
});
/** Type alias for {@link SheetRowColorsType}. */
export type SheetRowColorsType = typeof SheetRowColorsType;

/**
 * The Sheet root IR — the whole planning spreadsheet, a CLOSED struct: the
 * grid, its rows and its session, which `<Sheet>`'s payload carries as its
 * `sheet`.
 *
 * @remarks
 * `editing` carries the exact schemas and checked batch callbacks. The
 * live onUpdate adapter writes once per application. `selection` present
 * makes the selection controlled (§3.14).
 *
 * @property rows - The row source: inline wire rows, or a paged source of them — with a `rows` source, its record's own rows, every one in the record's order, which the renderer draws the source's narrowing over as the lens (#1349): only the rows it keeps, each at its row number
 * @property columns - The declared columns, in order
 * @property registers - Register name → register
 * @property driver - The driver column and its members
 * @property suggest - The row-proposal declaration
 * @property slice - The narrowing's chrome (#1345): one rail over the sheet's `Slice.bindRecords`, its `rows` source the rows' own narrowing
 * @property views - The saved views, each every source's narrowing
 * @property activeView - The active view's id
 * @property onViewsChange - Views changed (snapshot, rename, reorder, close)
 * @property onSelect - The ring moved
 * @property onRowClick - A pointer click on a row (east-workspace#1727) — never a key, nor a press that ticks, steps a cell, drags or takes an action: the author's `onRowClick`, its row read back from the row's id ({@link SheetRowClickType})
 * @property selection - Controlled selection when `some`
 * @property onTick - A Record's ticked rows, after each change of its ticks (east-workspace#1737): their ids, which the app's `onTick` hears read back as the record's keys; `none` where the Record is given no `onTick`, and on every Sheet
 * @property newKey - A new entry's key from the keys taken, each as its text — the app's `newKey`, a key that is no String read and printed by the factory; with none, an Integer key's one past the largest (#1549); `none`, a UUID the renderer mints
 * @property group - The group declaration (#740); `none` on a flat sheet
 * @property readOnly - The whole sheet is read-only
 * @property blanks - Padding rows below the last real one (default 18)
 * @property density - Row rhythm
 * @property footer - Footer items
 * @property style - The gutter width
 * @property narrow - On a phone: any column it pins, and how many it shows at once ({@link SheetNarrowType})
 * @property cellsAt - A row's cells at a day — a Record's, the day its page sets, else the browser's local calendar date at UTC midnight — read over its draft or its entry: each column from data's, its member's value through the column's `read`, every column's marks ({@link SheetMarkCellsType}), and each meter's max and tone's name (east-workspace#1730); `none` where no column reads any. A row from the source holds none of them, so its projection stays pure, as an age cell's count does
 * @property colorings - The ways its rows may be coloured (east-workspace#2172), in the order its `color` lists them — a grouped sheet's lines and loose rows, its groups' own `group.colorings`
 * @property colorsOf - What a row answers to each of its colourings ({@link SheetRowColorsType}), read over its entry or its draft as `cellsAt` is, so a changed value changes colour as it is typed; `none` where nothing is listed. Its answers are no cells: nothing that reads a row's cells meets them, and no day changes them
 */
export const SheetRootType = StructType({
    rows:          SheetRowsType,
    editing:       SheetEditingType,
    cellsAt:       OptionType(FunctionType([SheetReadFromType, DateTimeType], DictType(StringType, SheetCellType))),
    colorings:     ArrayType(ColoringType),
    colorsOf:      OptionType(FunctionType([SheetReadFromType], SheetRowColorsType)),
    columns:       ArrayType(SheetColumnType),
    registers:     DictType(StringType, SheetRegisterType),
    driver:        OptionType(SheetDriverType),
    suggest:       OptionType(SheetSuggestType),
    slice:         OptionType(RecordSlicesChromeType),
    views:         ArrayType(SheetRecordViewType),
    activeView:    OptionType(StringType),
    onViewsChange: OptionType(FunctionType([ArrayType(SheetRecordViewType)], NullType)),
    onSelect:      OptionType(FunctionType([SheetSelectionType], NullType)),
    onRowClick:    OptionType(FunctionType([SheetRowClickType], NullType)),
    selection:     OptionType(SheetSelectionType),
    onTick:        OptionType(FunctionType([SetType(StringType)], NullType)),
    newKey:        OptionType(FunctionType([SetType(StringType)], StringType)),
    group:         OptionType(SheetGroupType),
    readOnly:      OptionType(BooleanType),
    blanks:        OptionType(IntegerType),
    density:       OptionType(DensityType),
    footer:        ArrayType(SheetFooterItemType),
    style:         OptionType(SheetStyleType),
    narrow:        OptionType(SheetNarrowType),
    /** Source order is authoritative, including when drafts are overlaid. */
    ordered: BooleanType,
});
/** Type alias for {@link SheetRootType}. */
export type SheetRootType = typeof SheetRootType;

// ============================================================================
// The TYPED constructors — the author's side (the `Plan.Types.Series(R)` pattern)
// ============================================================================

/**
 * `Sheet.Types.Context(R, D)` — the copilot context as the author sees it:
 * the host's row, the resident rows and the driver's row, all typed.
 *
 * @remarks
 * A constructor rather than a generic wire type, so the row type lives
 * structurally in a provider's signature: a provider written for one sheet
 * is a compile error on another. Omit `D` on a sheet without a driver —
 * `driver` is then `Option<Null>`, always `none`.
 *
 * @typeParam R - The host's row type
 * @typeParam D - The driver's row type
 * @param rowType - The row type value
 * @param driverType - The driver's row type value (default `NullType`)
 * @returns The concrete context `StructType`
 *
 * @property rowIndex - Sheet position among REAL (resident) rows
 * @property row - The row as it would be if the open editor committed — the host's struct
 * @property rows - The resident sheet, real rows in sheet order
 * @property partial - `true` on a paged sheet whose source is not exhausted
 * @property driver - The driver's row for `row` — typed, no attribute bag
 * @property today - UTC midnight — so providers stay pure
 */
export function SheetContextTypeFor<R extends StructType, D extends EastType = NullType>(rowType: R, driverType?: D) {
    return StructType({
        rowIndex: IntegerType,
        row:      SheetDraftTypeFor(rowType),
        rows:     ArrayType(SheetDraftTypeFor(rowType)),
        group:    OptionType(NullType),
        partial:  BooleanType,
        driver:   OptionType((driverType ?? NullType) as D),
        today:    DateTimeType,
    });
}

/**
 * `Sheet.Types.CalculatedResult(V)` — the author-facing outcome of a calculated
 * column's `calculate` function when returning an explicit validation reason.
 *
 * @typeParam V - The target cell's East value type
 * @param valueType - The target value East type
 * @returns `VariantType({ ok: V, invalid: StringType })`
 */
export function SheetCalculatedOutcomeTypeFor<V extends EastType>(valueType: V) {
    return VariantType({ ok: valueType, invalid: StringType });
}

/** The TS type of `Sheet.Types.CalculatedResult(V)`. */
export type SheetCalculatedOutcomeOf<V extends EastType> = ReturnType<typeof SheetCalculatedOutcomeTypeFor<V>>;

/**
 * `Sheet.Types.Fill(T)` — one proposed value of a column's payload with its
 * provenance, as a provider returns it.
 *
 * @typeParam T - The column kind's payload type (§3.2)
 * @param payloadType - The payload type value
 * @returns The concrete fill `StructType`
 *
 * @property value - The proposed value
 * @property meta - The provenance line the strip prints
 */
export function SheetFillTypeFor<T extends EastType>(payloadType: T) {
    return StructType({ value: payloadType, meta: StringType });
}

/**
 * `Sheet.Types.RowClick(K)` — a click on a row as the author's `onRowClick` hears it (east-workspace#1727): the row's
 * key, typed at the rows' key type, its place in its group, and the column clicked.
 *
 * @typeParam K - The rows' key type: a record's own; `String` where the rows are identified by an id field (`data`, `entry`)
 * @param keyType - The key type value
 * @returns The concrete click `StructType`
 *
 * @property key - The row's key as the session holds it — a row added this session, the key it was given; a row an edit moved under another key, the one it stands under now; on a grouped sheet, the group's
 * @property index - On a grouped sheet, the clicked line's place among its group's lines, from 0; `none` for the group's band, a loose row and every flat sheet
 * @property column - The clicked column's key, as `Sheet.Types.Selection` names it; `none` for a press on the row's number
 */
export function SheetRowClickTypeFor<K extends EastType>(keyType: K) {
    return StructType({ key: keyType, index: OptionType(IntegerType), column: OptionType(StringType) });
}

/**
 * The click `onRowClick` hears over rows keyed by `K` ({@link SheetRowClickTypeFor}).
 *
 * @typeParam K - The rows' key type
 */
export type SheetRowClickOf<K extends EastType> = ReturnType<typeof SheetRowClickTypeFor<K>>;

/**
 * The fields of a struct type as a record of East types — the shape every
 * per-field constructor below maps over.
 *
 * @typeParam R - The struct type
 */
export type SheetFieldsOf<R extends StructType> = R["fields"];

/**
 * `Sheet.Types.Patch(R)` — a row patch: every field of `R` as an `Option`,
 * `none` meaning "left blank".
 *
 * @remarks
 * Built with `Sheet.patch(R, { … })`, which takes the literal-record form of
 * `R`'s fields and fills the omitted ones with `none`. The runner encodes the
 * set fields that have editable columns; a set field with no column, a
 * stamped column or a `value`-projected column is ignored.
 *
 * @typeParam R - The host's row type
 * @param rowType - The row type value
 * @returns The concrete patch `StructType`
 */
export function SheetPatchTypeFor<R extends StructType>(rowType: R): StructType<{ [K in keyof SheetFieldsOf<R>]: OptionType<SheetFieldsOf<R>[K]> }> {
    // The row's fields in its order, as a list: an object would list a field named like an integer first (#1574)
    const fields = Object.entries(rowType.fields as Record<string, EastType>).map(([name, type]) => [name, OptionType(type)] as const);
    return StructType(fields) as unknown as StructType<{ [K in keyof SheetFieldsOf<R>]: OptionType<SheetFieldsOf<R>[K]> }>;
}

/**
 * `Sheet.Types.Proposal(R)` — one proposed row: a patch plus its provenance.
 *
 * @typeParam R - The host's row type
 * @param rowType - The row type value
 * @returns The concrete proposal `StructType`
 *
 * @property patch - The fields the proposal sets (`Sheet.patch(R, …)`)
 * @property meta - The provenance line
 */
export function SheetProposalTypeFor<R extends StructType>(rowType: R) {
    return StructType({ patch: SheetPatchTypeFor(rowType), meta: StringType });
}

/**
 * `Sheet.Types.CheckContext(R)` — what an author's member check sees (§3.4):
 * the typed row, the half and the resolved member.
 *
 * @typeParam R - The host's row type
 * @param rowType - The row type value
 * @returns The concrete check-context `StructType`
 *
 * @property rowIndex - Sheet position among real rows
 * @property row - The row as it would be if the editor committed
 * @property half - The half being edited
 * @property member - The resolved member under check
 */
export function SheetCheckContextTypeFor<R extends StructType>(rowType: R) {
    return StructType({
        rowIndex: IntegerType,
        row:      SheetDraftTypeFor(rowType),
        group:    OptionType(NullType),
        half:     SheetHalfType,
        member:   SheetMemberType,
    });
}

// ============================================================================
// Grouped rows (#740) — the lines field and the grouped typed constructors
// ============================================================================

/**
 * The keys of a group row whose field can hold the lines — an `Array<L>` of
 * structs.
 *
 * @typeParam P - The group's row type
 */
export type SheetLinesField<P extends StructType> = {
    [K in Extract<keyof P["fields"], string>]:
        P["fields"][K] extends ArrayTypeOf<StructType> ? K : never
}[Extract<keyof P["fields"], string>];

/**
 * The LINE type a group row's lines field holds.
 *
 * @typeParam P - The group's row type
 * @typeParam F - The lines field
 */
export type SheetLineOf<P extends StructType, F extends SheetLinesField<P>> =
    P["fields"][F] extends ArrayTypeOf<infer L extends StructType> ? L
    : never;

/**
 * One entry of a source that holds LOOSE rows between its groups (#846) —
 * `Sheet.Types.Entry(P, "lines")`: a group, or a row of the line type.
 *
 * @typeParam P - The group's row type
 * @typeParam F - The lines field
 */
export type SheetEntryOf<P extends StructType, F extends SheetLinesField<P>> = VariantType<{ group: P; row: SheetLineOf<P, F> }>;

/**
 * The line type a group row's lines field holds, checked at build time.
 *
 * @param groupType - The group's row type value
 * @param field - The lines field
 * @returns The line type
 * @throws Error naming the field when it is not an `Array<Struct>`
 */
export function sheetLinesOf(groupType: StructType, field: string): { lineType: StructType } {
    const fields = groupType.fields as Record<string, EastType>;
    const t = fields[field] as { type?: string; key?: EastType; value?: EastType } | undefined;
    if (t === undefined) {
        throw new Error(`Sheet: \`group\` names "${field}", which is not a field of the row type (${Object.keys(fields).join(", ")})`);
    }
    if (t.type === "Array" && (t.value as { type?: string } | undefined)?.type === "Struct") {
        return { lineType: t.value as StructType };
    }
    throw new Error(`Sheet: the lines field "${field}" must be an Array of row structs — got ${t.type ?? "an unknown type"}`);
}

/**
 * `Sheet.Types.Context(P, "lines", D)` — the copilot context of a GROUPED
 * sheet: the line as it would be, its group's lines, the group, the resident
 * groups and the driver's row, all typed.
 *
 * @typeParam P - The group's row type
 * @typeParam F - The lines field
 * @typeParam D - The driver's row type
 * @param groupType - The group's row type value
 * @param lines - The lines field
 * @param driverType - The driver's row type value (default `NullType`)
 * @returns The concrete context `StructType`
 *
 * On a sheet with loose rows between its groups (#846), a LOOSE row's
 * context has no group: `rows` are the resident loose rows, `rowIndex` its
 * index among them.
 *
 * @property rowIndex - The line's index WITHIN its group (a loose row: its index in `rows`)
 * @property row - The line as it would be if the open editor committed
 * @property rows - The group's lines, in order (a loose row: the resident loose rows)
 * @property group - The group row (`none` for a loose row)
 * @property groups - The resident groups, in sheet order
 * @property partial - `true` on a paged sheet whose source is not exhausted
 * @property driver - The driver's row for `row`
 * @property today - UTC midnight
 */
export function SheetGroupContextTypeFor<P extends StructType, F extends SheetLinesField<P>, D extends EastType = NullType>(
    groupType: P, lines: F, driverType?: D,
): SheetGroupContextOf<P, SheetLineOf<P, F>, D, F> {
    const { lineType } = sheetLinesOf(groupType, lines);
    return StructType({
        rowIndex: IntegerType,
        row:      SheetDraftTypeFor(lineType),
        rows:     ArrayType(SheetDraftTypeFor(lineType)),
        group:    OptionType(SheetDraftGroupTypeFor(groupType, lines)),
        groups:   ArrayType(SheetDraftGroupTypeFor(groupType, lines)),
        partial:  BooleanType,
        driver:   OptionType((driverType ?? NullType) as D),
        today:    DateTimeType,
    }) as unknown as SheetGroupContextOf<P, SheetLineOf<P, F>, D, F>;
}

/**
 * `Sheet.Types.CheckContext(P, "lines")` — what an author's member check
 * sees on a GROUPED sheet: the typed line, its group, the half and the member.
 *
 * @typeParam P - The group's row type
 * @typeParam F - The lines field
 * @param groupType - The group's row type value
 * @param lines - The lines field
 * @returns The concrete check-context `StructType`
 */
export function SheetGroupCheckContextTypeFor<P extends StructType, F extends SheetLinesField<P>>(groupType: P, lines: F): SheetGroupCheckContextOf<P, F> {
    const { lineType } = sheetLinesOf(groupType, lines);
    return StructType({
        rowIndex: IntegerType,
        row:      SheetDraftTypeFor(lineType),
        group:    OptionType(SheetDraftGroupTypeFor(groupType, lines)),
        half:     SheetHalfType,
        member:   SheetMemberType,
    }) as unknown as SheetGroupCheckContextOf<P, F>;
}

// ============================================================================
// TypeScript faces of the typed constructors
// ============================================================================

/** The TS type of `Sheet.Types.Context(R, D)`. */
export type SheetContextOf<R extends StructType, D extends EastType = NullType> = ReturnType<typeof SheetContextTypeFor<R, D>>;
/** The TS type of `Sheet.Types.Fill(T)`. */
export type SheetFillOf<T extends EastType> = ReturnType<typeof SheetFillTypeFor<T>>;
/** The TS type of `Sheet.Types.Patch(R)`. */
export type SheetPatchOf<R extends StructType> = ReturnType<typeof SheetPatchTypeFor<R>>;
/** The TS type of `Sheet.Types.Proposal(R)`. */
export type SheetProposalOf<R extends StructType> = ReturnType<typeof SheetProposalTypeFor<R>>;
/** The TS type of `Sheet.Types.CheckContext(R)`. */
export type SheetCheckContextOf<R extends StructType> = ReturnType<typeof SheetCheckContextTypeFor<R>>;
/** The TS type of `Sheet.Types.Context(P, "lines", D)` — parameterised by the LINE type the context carries. */
export type SheetGroupContextOf<P extends StructType, L extends StructType, D extends EastType = NullType, F extends SheetLinesField<P> = SheetLinesField<P>> = StructType<{
    rowIndex: IntegerType;
    row:      SheetDraftOf<L>;
    rows:     ArrayTypeOf<SheetDraftOf<L>>;
    group:    OptionType<SheetDraftGroupOf<P, F>>;
    groups:   ArrayTypeOf<SheetDraftGroupOf<P, F>>;
    partial:  BooleanType;
    driver:   OptionType<D>;
    today:    DateTimeType;
}>;
/** The TS type of `Sheet.Types.CheckContext(P, "lines")` — the LINE's draft as the row, so a check reads the line's fields. */
export type SheetGroupCheckContextOf<P extends StructType, F extends SheetLinesField<P>> = StructType<{
    rowIndex: IntegerType;
    row:      SheetDraftOf<SheetLineOf<P, F>>;
    group:    OptionType<SheetDraftGroupOf<P, F>>;
    half:     SheetHalfType;
    member:   SheetMemberType;
}>;
/** Either context an author function may take — a flat sheet's over `R`, or a grouped sheet's over the line `R` — its driver's row of the type given, or of any. */
export type SheetAnyContextOf<R extends StructType, D extends EastType = EastType> = SheetContextOf<R, D> | StructType<{
    rowIndex: IntegerType;
    row: SheetDraftOf<R>;
    rows: ArrayTypeOf<SheetDraftOf<R>>;
    group: OptionType<StructType>;
    groups: ArrayTypeOf<StructType>;
    partial: BooleanType;
    driver: OptionType<D>;
    today: DateTimeType;
}>;
/** Either check context an author check may take — a flat sheet's over `R`, or a grouped sheet's over the line `R`. */
export type SheetAnyCheckContextOf<R extends StructType> = SheetCheckContextOf<R> | StructType<{ rowIndex: IntegerType; row: SheetDraftOf<R>; group: OptionType<StructType>; half: SheetHalfType; member: SheetMemberType }>;

/**
 * `Sheet.Types.Context` — the copilot context: `Context(R, D?)` on a flat
 * sheet, `Context(P, "lines", D?)` on a grouped one.
 */
export function sheetContextType<R extends StructType, D extends EastType = NullType>(rowType: R, driverType?: D): SheetContextOf<R, D>;
export function sheetContextType<P extends StructType, F extends SheetLinesField<P>, D extends EastType = NullType>(groupType: P, lines: F, driverType?: D): SheetGroupContextOf<P, SheetLineOf<P, F>, D, F>;
export function sheetContextType(first: StructType, second?: unknown, third?: unknown): unknown {
    if (typeof second === "string") return SheetGroupContextTypeFor(first, second as never, third as EastType | undefined);
    return SheetContextTypeFor(first, second as EastType | undefined);
}

/** `Sheet.Types.CheckContext` — a member check's context: `CheckContext(R)` on a flat sheet, `CheckContext(P, "lines")` on a grouped one. */
export function sheetCheckContextType<R extends StructType>(rowType: R): SheetCheckContextOf<R>;
export function sheetCheckContextType<P extends StructType, F extends SheetLinesField<P>>(groupType: P, lines: F): SheetGroupCheckContextOf<P, F>;
export function sheetCheckContextType(first: StructType, second?: unknown): unknown {
    if (typeof second === "string") return SheetGroupCheckContextTypeFor(first, second as never);
    return SheetCheckContextTypeFor(first);
}

/**
 * The literal-record input of `Sheet.patch(R, …)` — every field of `R`
 * optional, each a literal or an expression of the FIELD's type (the Plan
 * `PlanRecordInput` shape); an omitted field is `none`.
 *
 * @typeParam R - The host's row type
 */
export type SheetPatchInput<R extends StructType> = { [K in keyof SheetFieldsOf<R>]?: SubtypeExprOrValue<SheetFieldsOf<R>[K]> };
