/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `<Record>`: the table for a system of records (`Record - DX Proposal.md`).
 * Its rows are an e3 record's entries, its grid the east-ui Table's anatomy,
 * and its column kinds the Sheet's, with the Record's own beside them — a
 * title, a person, a boolean, a toggle, a cycle, the time since a moment, the
 * last change the app kept, and a button that calls the app with the row's
 * key (east-workspace#1915). Every edit is a draft of the shared editing
 * session behind one history bar; Add drafts a record and Delete drafts a
 * removal. The app hears the rows its select column ticks (`onTick`).
 *
 * Its rows come from one of two sources:
 * - `record`, an e3 record bound with its patch mutation: its entries, in key
 *   order, each row's id its key's text; `window` (`Data.bindPaged(record)`)
 *   reads a large one a window at a time;
 * - the `rows` source of its `slice`, a `Slice.bindRecords` over the record:
 *   its rows, paged from it, the source's narrowing drawn over them. The
 *   record is handed beside it, `record`, as in the first form, and edits are
 *   committed through it (east-workspace#1622); without it, read only.
 *
 * Its columns from data read and write their cells at its day, and its ages in
 * days and weeks count to it: the day the page sets, `day`, as the page gives
 * it — else the viewer's own, the browser's local calendar date at UTC
 * midnight, which turns over at their midnight (east-workspace#1746). Its
 * action columns' functions — `blocked`, a form's `initial` and each case's
 * `updates` — are handed it too, as their context's `day`
 * (east-workspace#1915). A page that hears of the day a person chooses
 * (`onDayChange`) has the Record pick it in its toolbar, and say where unsaved
 * changes stand at a day not shown (east-workspace#1844).
 *
 * Its frame's start pane lists its columns in the grid's order, each under its
 * group, with an eye that hides it from the grid or shows it again: what a
 * viewer hides is theirs, kept in their browser, and no change to the record
 * (east-workspace#1844). A page that wants no such pane says so
 * (`columnsPane: "none"`).
 *
 * A Record wider than its frame holds columns at its two ends as the rest
 * scroll sideways between them (east-workspace#1915): its title at the left,
 * beside the select column, and whatever else the page names (`hold`) at the
 * left and at the right. A viewer holds any column, or lets one go, in the
 * Columns pane; that is theirs too, kept with what they hide.
 *
 * Its toolbar takes items of the app's own (`toolbarItems`, the option every
 * builder takes, east-workspace#1844): a start item after its title, an end
 * item before its history.
 *
 * The Record is an interface. Its payload holds the Sheet's root — the grid,
 * the rows and the session, built by the very code `<Sheet>` builds it with,
 * its title column the one a phone pins at the left — beside what only a
 * Record has: its title and noun, its column groups and its inspector's
 * forms. The `Record` renderer in `@elaraai/e3-ui-components` draws it.
 *
 * @packageDocumentation
 */

import {
    ArrayType,
    BooleanType,
    DateTimeType,
    East,
    Expr,
    FunctionType,
    NullType,
    OptionType,
    StringType,
    StructType,
    VariantType,
    none,
    some,
    variant,
    type EastType,
    type ExprType,
    type SetType,
    type StructType as StructTypeOf,
    type SubtypeExprOrValue,
    type ValueTypeOf,
} from "@elaraai/east";
import { Table, type UIElement } from "@elaraai/east-ui";
import { EastUI, type FieldHints, type RecordSlicesChromeOptions } from "@elaraai/east-ui/internal";
import { SheetRootType, SheetNounType } from "../sheet/types.js";
import {
    createSheetPayload, SheetInspectorPaneType, SheetHistoryType,
    type SheetCommon, type SheetRecordHandle,
} from "../sheet/sheet.js";
import type { SheetOptions } from "../sheet/options.js";
import type { RecordNamedColumn, SheetColumn, SheetFieldKey } from "../sheet/columns.js";
import type { RecordAgeColumn, RecordButtonColumn } from "../sheet/record-columns.js";
import type { RecordKeyField } from "../bind/record.js";
import type { KindKeyBuilder } from "../utils/record-kind.js";
import { groupMembers } from "../sheet/registers.js";
import { ToolbarItemsType, toolbarItemsOf, type ToolbarItemDeclaration } from "../utils/toolbar-items.js";
import type { Coloring } from "../color/helpers.js";

/** The Sheet's payload, as the Record reads the parts it keeps. */
type SheetPayloadParts = ExprType<StructType<{
    sheet: SheetRootType; inspector: OptionType<SheetInspectorPaneType>; history: OptionType<SheetHistoryType>;
    missing: OptionType<StringType>; autosave: BooleanType; initialColor: OptionType<StringType>; colorReadOnly: BooleanType; name: OptionType<StringType>;
}>>;

// ============================================================================
// The renderer's payload
// ============================================================================

/**
 * A Record's column group, as its payload holds it: the Table's own — its label and its columns' keys — and whether a
 * viewer may fold it into one column (east-workspace#1844).
 *
 * @property label - The group's label; `""` draws none, and so nothing to fold it from
 * @property columnKeys - Its columns' keys, adjacent and in column order: a struct's columns by `<key>:<field>`, a column from data's by `<key>:<member>`
 * @property foldable - Whether a viewer may fold it, from its label in the grid or its row in the Columns pane: the page's, `true` unless it says `false`; a group a column from data's `groups` makes always may
 */
export const RecordColumnGroupType = StructType({
    ...Table.Types.ColumnGroup.fields,
    foldable: BooleanType,
});

/** Type representing a Record's column group, as its payload holds it. */
export type RecordColumnGroupType = typeof RecordColumnGroupType;

/**
 * The `Record` renderer's payload: the Record's interface.
 *
 * @property sheet - The Sheet's root — the grid, the rows, the narrowing's chrome and the session, its columns the Record's, its title column the one a phone pins (`narrow.pin`)
 * @property title - The toolbar's lead, before the count of the record's rows
 * @property noun - What a row is called (`person`, `people`); `none`, the renderer's own word
 * @property columnGroups - The column-group row: each group a run of adjacent columns under one label, `""` drawing none, and whether a viewer may fold it — the Table's own type and `foldable` ({@link RecordColumnGroupType}); a column from data's `groups`, one per member of that register with columns under it
 * @property inspector - The inspector pane: the selected row's every field, and the batch's issues; `none`, no pane
 * @property history - Over `record`, its commits; `none` over the rail's rows
 * @property missing - The entry's key while the record does not hold it — never, for a Record over the record's own entries
 * @property autosave - Whether its Autosave begins on
 * @property day - The day its columns from data are read and written at, its action columns' functions are handed, and its ages in days and weeks count to, as the page gives it; `none`, the viewer's own — the browser's local calendar date at UTC midnight
 * @property onDayChange - Told the day a person chooses in its toolbar's day picker, which shows `day`; `none`, no picker
 * @property columnsPane - Where its Columns pane stands: `start`, the frame's start pane, where a viewer hides columns from the grid and shows them again; `none`, no pane, every column shown
 * @property hold - The columns held as the grid scrolls sideways, each side's by their keys in the grid's order: `start`, at the left beside the select column, the title among them; `end`, at the right
 * @property toolbarItems - The app's own items in its toolbar, in the order given; none, the Record's own alone
 * @property initialColor - The colouring it starts with, by its name among its rows' `colorings` (east-workspace#2172); `none`, none of them
 * @property colorReadOnly - Whether its colours are the app's alone: a person picks what to colour by, and changes none of them (east-workspace#2172)
 * @property name - Names the Record, when a surface holds two
 */
export const RecordPayloadType = StructType({
    sheet: SheetRootType,
    title: OptionType(StringType),
    noun: OptionType(SheetNounType),
    columnGroups: ArrayType(RecordColumnGroupType),
    inspector: OptionType(SheetInspectorPaneType),
    history: OptionType(SheetHistoryType),
    missing: OptionType(StringType),
    autosave: BooleanType,
    day: OptionType(DateTimeType),
    onDayChange: OptionType(FunctionType([DateTimeType], NullType)),
    columnsPane: VariantType({ start: NullType, none: NullType }),
    hold: StructType({ start: ArrayType(StringType), end: ArrayType(StringType) }),
    toolbarItems: ToolbarItemsType,
    initialColor: OptionType(StringType),
    colorReadOnly: BooleanType,
    name: OptionType(StringType),
});

/** Type representing the `Record` renderer's payload. */
export type RecordPayloadType = typeof RecordPayloadType;

/**
 * The `Record` carrier: `<Record>` builds a {@link RecordPayloadType} and
 * returns it through this {@link EastUI.component}. The React renderer
 * registers against it in `@elaraai/e3-ui-components`.
 */
export const RecordComponent = EastUI.component("Record", RecordPayloadType, { optional: true });

// ============================================================================
// <Record>'s props
// ============================================================================

/**
 * A Record's `columns`: a row field's key holds a column over that field, as
 * the Sheet's do, and any other key an age column or a button column, which
 * show no field, or a column from data naming the field it reads with `field`.
 *
 * @typeParam R - The record's row type
 * @typeParam C - The columns given
 */
export type RecordColumnSpec<R extends StructTypeOf, C> = {
    [K in keyof C]: K extends SheetFieldKey<R> ? SheetColumn<R, R["fields"][K]> : RecordAgeColumn<R> | RecordButtonColumn<R> | RecordNamedColumn<R>;
};

/** Where a Record's row type is read from its columns: each one's row type. */
type RecordColumnsOf<R extends StructTypeOf> = Readonly<Record<string, { readonly __row?: (r: R) => void }>>;

/**
 * One column group: a run of adjacent columns under one label — the Table's
 * own (`TableColumnGroupInput`) — and whether a viewer may fold it.
 *
 * @typeParam K - The columns' keys
 * @property label - The group's label; `""` draws no label and no rule
 * @property columnKeys - The group's columns, adjacent and in column order
 * @property foldable - Whether a viewer may fold the group into one column; `true` unless given
 */
export interface RecordColumnGroupInput<K extends string> {
    /** The group's label; `""` draws none. */
    label: string;
    /** The group's columns, adjacent and in column order. */
    columnKeys: K[];
    /**
     * Whether a viewer may fold the group into one column (east-workspace#1844): from its label in the grid, or its Fold
     * in the Columns pane — a stand-in in its columns' place, counting what each row holds of them. `true` unless given;
     * `false` keeps the group's columns in view, its label its words alone and its row in the pane with no Fold, and
     * what a viewer kept of folding it before is passed over. A group with no label never folds. A literal.
     */
    foldable?: boolean;
}

/**
 * What a row is called: `18 people`, `Added a person`, `No people match the
 * search`.
 *
 * @property singular - One row (`person`)
 * @property plural - Several (`people`)
 */
export interface RecordNounInput {
    /** One row. */
    singular: string;
    /** Several. */
    plural: string;
}

/**
 * The columns a Record holds as its grid scrolls sideways (east-workspace#1915).
 *
 * @typeParam K - The columns' keys
 * @property start - Columns held at the left with the title
 * @property end - Columns held at the right
 */
export interface RecordHoldInput<K extends string> {
    /** Columns held at the left with the title, which is held there unless `end` names it. */
    start?: readonly K[];
    /** Columns held at the right. */
    end?: readonly K[];
}

/**
 * The Sheet's options a Record takes as they are — its selection among them: `onSelect` as the ring moves, `selection`
 * to place it, and `onRowClick` (east-workspace#1727) for each click on a row, its key typed at the record's.
 */
type RecordSheetOptions = "registers" | "newRow" | "newKey" | "edits" | "owned" | "locked" | "readOnly" | "density" | "ready" | "onSelect" | "selection" | "onRowClick";

/**
 * What every `<Record>` takes beside its rows and its columns.
 *
 * @typeParam R - The record's row type
 * @typeParam C - The columns given
 * @typeParam N - The names of its colourings
 */
export interface RecordCommon<R extends StructTypeOf, C, N extends string = never> {
    /** The toolbar's lead: the title, then the count of the record's rows. */
    title?: string;
    /** What a row is called; left out, the renderer's own word. */
    noun?: RecordNounInput;
    /**
     * The column-group row: each group a run of adjacent columns under one label, `""` drawing none. The inspector's
     * sections follow them. A group may name a column made from a struct's fields, whose columns are known when the page
     * is built, and never one made from a register's members: those are grouped by its `groups`. A viewer folds a
     * labelled group into one column from its label, or its row in the Columns pane — theirs, kept in their browser —
     * unless the page gives it `foldable: false`; a group its `groups` makes folds too.
     */
    columnGroups?: RecordColumnGroupInput<Extract<keyof C, string>>[];
    /** The inspector pane: Details, the selected row's every field, and the batch's Issues; given the author's own Details for one row, those. */
    inspector?: SheetCommon<R>["inspector"];
    /** Hints for the inspector's form, by the row's field — `Record.field.*`. */
    fields?: FieldHints<R["fields"]>;
    /**
     * Whether Autosave — the switch in Save's menu — begins on; off by default. On, the Record's changes are saved by
     * themselves a pause after the viewer's last act: never an Undo or a Redo, which wait for a press of Save. A
     * literal, or an expression data drives. The viewer's own choice, once made, is kept in their browser for the data
     * set and the Record, and stands over it.
     */
    autosave?: SubtypeExprOrValue<BooleanType>;
    /**
     * The day the Record's columns from data read and write their cells at — each one's `read`, `write` and `mark`
     * handed it as the page gives it, never rounded — its action columns' functions are handed as their context's
     * `day` (`blocked`, a form's `initial` and each case's `updates`, east-workspace#1915), and its ages in days and
     * weeks count to: a value, or an
     * expression, a reactive state's `read()` or a dataset's value, so a page plans as at a day that is not the
     * viewer's today. As it changes, every row's cells from data are read again at the new day, with no remount, and
     * the drafts stay: a draft is the row's field, so a drafted field shows as read at the new day, Undo takes back
     * each edit whatever day it was made at, and Save commits the fields. An edit open as it changes — a cell's editor,
     * or the inspector with the keyboard — keeps the day it was opened on: the cells read that day until it closes,
     * and its text is saved at it. Left out, the viewer's own day: the browser's
     * local calendar date at UTC midnight, which turns over at their midnight. An age in hours counts to the browser's
     * clock either way. Given `onDayChange` beside it, the Record's toolbar shows the day in a day picker, which tells
     * the page of the day a person chooses; without it the Record draws nothing for the day: the page shows the day it
     * sets, and lets a person change it if it wants to.
     */
    day?: SubtypeExprOrValue<DateTimeType>;
    /**
     * Told the day a person chooses in the Record's day picker — a day of its Days panel, a step of one day by an
     * arrow, or Today — with that day, at UTC midnight (east-workspace#1844). Given it, the toolbar draws the picker
     * after the title and its count, wherever a column from data reads cells at the day — ‹, the day, › — showing
     * `day`, which the page sets from what it is told: the page holds the day, so `onDayChange` is given only beside
     * `day`. The picker is tinted while its day is not the viewer's today. Choosing a day changes no draft and is no
     * step of the history: a change made at one day stays a draft as the picker moves, Save writing every day's, and
     * while one stands at a day not shown, the picker carries a dot, its Days panel marks each such day, and the
     * footer says how many there are and at which day, its link going to the earliest. Passed through untouched,
     * never called at build: an East function over `DateTimeType`, or a bare lambda, which is built at that type.
     */
    onDayChange?: SubtypeExprOrValue<FunctionType<[DateTimeType], NullType>>;
    /**
     * Where the Columns pane stands (east-workspace#1844). `"start"`, the default: the frame's start pane, collapsed
     * until a viewer opens it, lists the columns in the grid's order — the title, then each column group's row with its
     * columns under it, one row for each member of a column from data, then the columns in no group — each with an eye
     * that hides it from the grid or shows it again, a group's eye every column under it. The title is never hidden.
     * While any column is hidden the toolbar's rail says how many, its × showing them all. What a viewer hides is
     * theirs, kept in their browser under the Record's `name`: no change to the record, nothing Save writes and no step
     * of the history; Go to on a place in a hidden column shows it again. `"none"`: no pane, and every column shown.
     * A literal.
     */
    columnsPane?: "start" | "none";
    /**
     * Columns held as the grid scrolls sideways (east-workspace#1915): at the start (the title, where left out) and at
     * the end. A Record wider than its frame, on any frame wider than a phone's, holds its title column at the left
     * beside the select column; `start` names others to hold there with it, and `end` those held at the right — what
     * a row ends with, an action column among them. A column of any kind may be named, at one end; one made from a
     * struct's fields holds each of its columns, and one made from a register's members, whose columns are known only
     * once the page runs, is held by a viewer alone. Held columns keep the grid's order and stand together at their
     * end, a rule drawn at their inner side while a column is scrolled under them, and a held column takes its
     * group's label with it. Where the frame is too narrow to leave the columns that scroll 240px, holds wait, the
     * right side's first and the title last, and come back as the frame widens. A viewer holds any column at either
     * end, or lets one go — the title too — in the Columns pane: the choice is theirs, kept in their browser with
     * what they hide, no change to the record and no step of the history. A Record that fits its frame holds nothing,
     * and a phone's frame pins its title alone, as it did. Literals.
     */
    hold?: RecordHoldInput<Extract<keyof C, string>>;
    /**
     * Items of the app's own in the toolbar (east-workspace#1844), each declared with `Toolbar.button`,
     * `Toolbar.segment` or `Toolbar.component` under a key of its own: the option every builder takes. A start item
     * stands after the title and its count, before the Record's own items; an end item after them, before the Elara
     * eye and the history, which stays last; items at one end keep the order given. Each is drawn with the Record's
     * own parts and folds with them — a button to its icon, a segmented choice to a menu chip — after every step of
     * the Record's own, unless it gives a `rank`. Where the row still does not fit, the buttons and the choices
     * gather in one More menu before the history, whose lines do what the controls do, and return to the row as it
     * widens; a phone's row holds them in More, before Filters and Add. Left out, the toolbar is the Record's own.
     */
    toolbarItems?: readonly ToolbarItemDeclaration[];
    /**
     * The ways its Colour by control may colour its rows, by name (`Color.category`, `Color.range`, `Color.when`), each
     * over the row's type: what a person picks from, in this order — one column shows the colour of the one that is on.
     *
     * The column of the field it colours by takes the colour, or the one `column` names. Where that column is hidden,
     * folded away or of a kind that draws colours of its own, and for a function or conditions naming none, a swatch
     * stands before the row's first words. A field an index of the page's slice starts with needs no values and no ends:
     * they are the index's. Rows read whole have their own, and a column drawn from a register its members, with their
     * words and their tones.
     */
    color?: { readonly [X in N]: Coloring<R> };
    /**
     * The colouring it starts with, by its name in `color`. Left out, its rows are drawn with none until a person picks
     * one; a person's own pick, once made, stands over it.
     */
    initialColor?: NoInfer<N>;
    /**
     * Whether its colours are the app's alone; off by default. On, a person still picks what to colour by, and changes no
     * colour and no end: the menu lists the colourings and opens nothing under them, and what they changed before is not used.
     */
    colorReadOnly?: SubtypeExprOrValue<BooleanType>;
    /** Names the Record — needed only when one surface holds two. */
    name?: string;
}

/**
 * What a Record's app hears of the rows its select column ticks (east-workspace#1737).
 *
 * @typeParam K - The record's key type
 */
export interface RecordTickOptions<K extends EastType> {
    /**
     * The ticked rows' keys, after each change of the ticks: a row's box ticked or unticked, the header's box ticking
     * every row shown or unticking them, and the ticks the Record lets go itself — Delete's, Discard's, a new search's or
     * filter's, a row Details deletes, a row an Undo or a Redo takes away, and every tick as the select column goes — in
     * a phone's frame — and as the Record is let go. Each change is one call with the whole Set as it now stands, at the
     * record's key type, a ticked row a paged record has scrolled away from among it, a ticked row an edit moves under
     * another key (`rowKey`) under the key it stands under now — an Undo putting it back — and a ticked new row the
     * drafts' carry-over gives another key, another Save having taken its own, under that key. The Record starts with
     * none ticked, and calls it then for nothing. Given, the select column shows — Delete on or off, read only too — as
     * it does wherever Delete is on; with neither, the Record has none, and on a phone it has none. Passed through
     * untouched, never called at build: an East function over `SetType(K)`, or a bare lambda, which is built at that
     * type — on `<Record slice>` alone, which says nothing else of K, an East function at the `rows` source's key type.
     */
    onTick?: SubtypeExprOrValue<FunctionType<[SetType<K>], NullType>>;
}

// ============================================================================
// The payload
// ============================================================================

/** The props, erased — what the implementation reads. */
type RecordAnyProps = {
    columns: Readonly<Record<string, SheetColumn<StructTypeOf, EastType> | undefined>>;
    title?: string;
    noun?: RecordNounInput;
    columnGroups?: readonly RecordColumnGroupInput<string>[];
    onTick?: unknown;
    day?: SubtypeExprOrValue<DateTimeType>;
    onDayChange?: SubtypeExprOrValue<FunctionType<[DateTimeType], NullType>>;
    columnsPane?: unknown;
    hold?: unknown;
    toolbarItems?: unknown;
} & Record<string, unknown>;

/** The Sheet's props a Record has no use for, each with what the Record does instead. */
const NOT_A_RECORD_PROP: Readonly<Record<string, string>> = {
    data: "a Record reads an e3 record — pass `record`, or the `rows` source of `slice`",
    entry: "a Record's rows are the record's own entries",
    group: "a Record draws no group rows — filter by the field through `slice`'s rail, over the record's index on it",
    templates: "a Record adds an empty record with Add",
    library: "a Record has no library pane — its start pane lists its columns (`columnsPane`)",
    optimise: "a Record has no optimiser",
    views: "a Record's narrowing is its `slice`",
    vocabulary: "a Record's words are its `noun`",
    subRows: "a Record has no sub rows",
    suggest: "a Record proposes no rows",
    driver: "a Record has no driver",
    footer: "a Record's footer counts its rows",
    searchRecords: "a Record's toolbar holds no Search Records",
    style: "a Record has no gutter",
    narrow: "a Record pins its title column on a phone",
    blanks: "a Record has no blank rows",
    groupFields: "a Record has no groups",
    newGroup: "a Record has no groups",
    id: "a Record's rows are identified by their key — where a field of theirs holds it too, name it with `keyField`",
    onUpdate: "a Record commits through the record",
    onApply: "a Record commits through the record it is handed — pass `record`, beside `slice` too",
    onPatch: "a Record commits through the record",
};

/** Where the Columns pane stands, as the payload holds it. */
type RecordColumnsPaneValue = ValueTypeOf<typeof RecordPayloadType.fields.columnsPane>;

/**
 * Where the Columns pane stands, as the payload holds it: the case the page's literal names — the frame's start
 * unless it says `"none"`. A case of the payload's own variant, never an Option.
 *
 * @param given - The page's `columnsPane`, checked already
 * @returns The payload's case
 */
function paneOf(given: "start" | "none" | undefined): RecordColumnsPaneValue {
    return given === "none" ? variant("none", null) : variant("start", null);
}

/** The columns a Record holds, as the payload holds them. */
type RecordHoldValue = ValueTypeOf<typeof RecordPayloadType.fields.hold>;

/** What a `hold` of another shape is refused with. */
const HOLD_SHAPE = "Record: `hold` is `{ start?, end? }`, each a list of column keys — literals, never an expression";

/**
 * The columns a Record holds, as the payload holds them: each side's drawn columns' keys, in the grid's order — a
 * column made from a struct's fields each of its columns — the title at the start unless the page holds it at the end.
 *
 * @param given - The page's `hold`
 * @param columns - The Record's columns, in the grid's order
 * @param titleKey - The title column's key, where the Record has one
 * @returns The payload's `hold`
 * @throws Error naming the side and the remedy: a `hold` that is not `{ start?, end? }`, each a list of column keys; a key that is no column, named twice on a side or at both ends; a column made from a register's members
 */
function heldColumns(given: unknown, columns: readonly [string, SheetColumn<StructTypeOf, EastType>][], titleKey: string | undefined): RecordHoldValue {
    if (given !== undefined && (typeof given !== "object" || given === null || Array.isArray(given))) throw new Error(HOLD_SHAPE);
    const hold = (given ?? {}) as { [side: string]: unknown };
    if (Object.keys(hold).some((side) => side !== "start" && side !== "end")) throw new Error(HOLD_SHAPE);
    const keys = columns.map(([key]) => key);
    const named = (side: "start" | "end"): Set<string> => {
        const list = hold[side] ?? [];
        if (!Array.isArray(list) || list.some((key) => typeof key !== "string")) throw new Error(HOLD_SHAPE);
        const out = new Set<string>();
        for (const key of list as string[]) {
            const col = columns.find(([k]) => k === key)?.[1];
            if (col === undefined) throw new Error(`Record: \`hold.${side}\` names "${key}", which is not a column (${keys.join(", ")})`);
            // A register's members are its columns, and they are known only once the page runs.
            const each = col.config.each;
            if (typeof each === "string") {
                throw new Error(`Record: \`hold.${side}\` names "${key}", whose columns are the members of "${each}", known only once the page runs — a viewer holds one of them in the Columns pane`);
            }
            if (out.has(key)) throw new Error(`Record: \`hold.${side}\` names "${key}" twice — a column is held once`);
            out.add(key);
        }
        return out;
    };
    const start = named("start");
    const end = named("end");
    for (const key of start) {
        if (end.has(key)) throw new Error(`Record: column "${key}" is in \`hold.start\` and \`hold.end\` — a column is held at one end`);
    }
    // The title is held at the start whatever `start` names, unless the page holds it at the end.
    if (titleKey !== undefined && !end.has(titleKey)) start.add(titleKey);
    const drawn = (side: ReadonlySet<string>): string[] => columns.flatMap(([key, col]) => {
        if (!side.has(key)) return [];
        const each = col.config.each;
        return each !== undefined && typeof each !== "string" ? Object.keys(each).map((field) => `${key}:${field}`) : [key];
    });
    return { start: drawn(start), end: drawn(end) };
}

/**
 * Creates the Record's payload alone — what `<Record>` returns through the
 * `Record` carrier — for the tests and the renderer's fixtures, which read it
 * whole.
 *
 * @param props - The Record's props, as `<Record>` takes them
 * @returns An East expression of {@link RecordPayloadType}
 * @throws Error naming the prop and the remedy: a Sheet's prop a Record has no use for; an `onDayChange` without `day`; a `columnsPane` other than `"start"` or `"none"`; a `hold` that is not `{ start?, end? }` of column keys, or that names a key that is no column, a column made from a register's members, a key twice on a side or a column at both ends; `toolbarItems` that is no list of declared items, or that holds an item with an empty key or two with one key; an `onTick` over anything but a Set of the record's keys; a `keyField` on a Record handed no record, or that is no field of its rows of its key's type; a `rowKey` on a Record handed no record, beside `newKey`, that builds no key of its key's type, or that reads the field `keyField` names; a column group naming a key that is not a column or a column made from a register's members, holding no columns, or columns that are not adjacent, a column in two groups, and a column group whose `foldable` is not `true` or `false`; and everything the Sheet's root refuses of the rows, the columns, the registers and the colourings
 * @internal
 */
export function createRecordPayload(props: { columns: unknown } & { [prop: string]: unknown }): ExprType<RecordPayloadType> {
    const { title, noun, columnGroups, onTick, day, onDayChange, columnsPane, hold, toolbarItems, ...sheet } = props as RecordAnyProps;
    for (const [prop, instead] of Object.entries(NOT_A_RECORD_PROP)) {
        if (prop in sheet) throw new Error(`Record: takes no \`${prop}\` — ${instead}`);
    }
    // The page holds the day the picker shows: told of another, it sets `day` from it.
    if (onDayChange !== undefined && day === undefined) {
        throw new Error("Record: `onDayChange` is given, so the page holds the day — give the day it holds as `day` too, which its day picker shows; or omit `onDayChange`, and the Record draws no picker");
    }
    // Where the Columns pane stands is a literal: the frame's start, or nowhere.
    if (columnsPane !== undefined && columnsPane !== "start" && columnsPane !== "none") {
        throw new Error("Record: `columnsPane` is \"start\", the Columns pane at the frame's start, or \"none\", no pane — a literal, never an expression");
    }
    const columns = Object.entries(sheet.columns).filter(([, col]) => col !== undefined) as [string, SheetColumn<StructTypeOf, EastType>][];
    const keys = columns.map(([key]) => key);
    // Column groups: runs of adjacent columns, each column in one group at most.
    const grouped = new Map<string, string>();
    for (const group of columnGroups ?? []) {
        const name = group.label === "" ? "an unlabelled group" : `group "${group.label}"`;
        if (group.columnKeys.length === 0) throw new Error(`Record: column ${name} holds no columns — give it its columns' keys`);
        // Whether a viewer may fold it is a literal: the page's, which no data turns over.
        if (group.foldable !== undefined && typeof group.foldable !== "boolean") {
            throw new Error(`Record: column ${name} takes \`foldable\` true or false — a literal, never an expression`);
        }
        const at = group.columnKeys.map((key) => {
            const index = keys.indexOf(key);
            if (index < 0) throw new Error(`Record: column ${name} names "${key}", which is not a column (${keys.join(", ")})`);
            // A register's members are its columns, and they are known only once the page runs.
            const each = columns[index]![1].config.each;
            if (typeof each === "string") {
                throw new Error(`Record: column ${name} names "${key}", whose columns are the members of "${each}", known only once the page runs — head them with its \`groups\``);
            }
            const other = grouped.get(key);
            if (other !== undefined) throw new Error(`Record: column "${key}" is in ${other} and ${name} — a column sits in one group at most`);
            grouped.set(key, name);
            return index;
        });
        const sorted = [...at].sort((a, b) => a - b);
        if (sorted.some((index, i) => i > 0 && index !== sorted[i - 1]! + 1) || at.some((index, i) => index !== sorted[i])) {
            throw new Error(`Record: column ${name} holds ${group.columnKeys.join(", ")} — a group is a run of adjacent columns, named in column order`);
        }
    }
    // On a phone the title column is pinned at the left, the Sheet's pager stepping through the rest: a row is picked by its title.
    const titleKey = columns.find(([, col]) => col.kind === "title" && col.config.each === undefined)?.[0];
    // The columns held as the grid scrolls sideways: the title, and those the page names.
    const held = heldColumns(hold, columns, titleKey);
    // The app's own items in the toolbar: each key its own.
    const appItems = toolbarItemsOf("Record", toolbarItems);
    let built: SheetPayloadParts;
    try {
        // A Record draws its own rows alone: Add drafts a new one, and no blank row invites it.
        // The rows its select column ticks reach the app at the record's key type, read back from their ids as the Sheet's root reads a key (east-workspace#1737).
        built = createSheetPayload({ ...sheet, blanks: 0, ...(titleKey !== undefined && { narrow: { pin: titleKey } }) }, { recordKinds: true, ...(onTick !== undefined ? { onTick } : {}) }) as unknown as SheetPayloadParts;
    } catch (e) {
        throw new Error(`Record: ${(e as Error).message.replace(/^Sheet: /, "")}`);
    }
    // What only a Record has, as the payload holds it.
    const own = {
        title: title === undefined ? none : some(title),
        noun: noun === undefined ? none : some({ singular: noun.singular, plural: noun.plural }),
        day: day === undefined ? none : some(day),
        onDayChange: onDayChange === undefined ? none : some(onDayChange),
        columnsPane: paneOf(columnsPane),
        hold: held,
        toolbarItems: appItems,
    };
    const startsAt = new Map((columnGroups ?? []).map((group) => [group.columnKeys[0]!, group]));
    const GroupsType = RecordPayloadType.fields.columnGroups;
    return Expr.block(($) => {
        const payload = $.const(built);
        const registers = $.const(payload.sheet.registers);
        // The column groups, in column order: the author's, a struct's columns named by their column's key; and each column
        // from data's own, one for each member of its `groups` register that heads any of its columns.
        const parts: ExprType<typeof GroupsType>[] = [];
        let fixed: { label: string; columnKeys: string[]; foldable: boolean }[] = [];
        for (const [key, col] of columns) {
            const group = startsAt.get(key);
            if (group !== undefined) {
                fixed.push({
                    label: group.label,
                    columnKeys: group.columnKeys.flatMap((named) => {
                        const each = columns.find(([k]) => k === named)![1].config.each;
                        return each !== undefined && typeof each !== "string" ? Object.keys(each).map((field) => `${named}:${field}`) : [named];
                    }),
                    foldable: group.foldable ?? true,
                });
            }
            const { each, groups } = col.config;
            if (typeof each !== "string" || groups === undefined) continue;
            if (fixed.length > 0) parts.push(East.value(fixed, GroupsType));
            fixed = [];
            parts.push(groupMembers(registers.get(each).members, registers.get(groups).members).map((_$2, heads) => East.value({
                label: heads.label,
                columnKeys: heads.members.map((_$3, member) => East.str`${key}:${member.key}`),
                foldable: true,
            }, GroupsType.value)));
        }
        if (fixed.length > 0 || parts.length === 0) parts.push(East.value(fixed, GroupsType));
        return $.const({
            sheet: payload.sheet, ...own,
            columnGroups: parts.slice(1).reduce((all, part) => all.concat(part), parts[0]!),
            inspector: payload.inspector, history: payload.history, missing: payload.missing, autosave: payload.autosave,
            initialColor: payload.initialColor, colorReadOnly: payload.colorReadOnly, name: payload.name,
        }, RecordPayloadType);
    }) as ExprType<RecordPayloadType>;
}

// ============================================================================
// <Record>
// ============================================================================

/**
 * `<Record record={people} columns={{ … }} />` — the record's entries are the
 * rows, in key order, each row's id its key's text; `window`
 * (`Data.bindPaged(record)`) reads a large record a window at a time. Apply
 * commits each batch through the record's patch mutation. Beside a `slice`
 * whose `rows` source reads the record — `<Record slice={{ slice }}
 * record={people} columns={{ … }} />` — the rows are the source's, paged from
 * it, the rail's narrowing drawn over them, and Apply commits through
 * `record` by key (east-workspace#1622). Where the rows hold their own key in
 * a field, `keyField` names it, and a record the Record adds holds its key
 * there. Where the app builds a row's key from the row, `rowKey` does, and a row
 * stands under the key it builds. `onTick` hears the keys of the rows its select
 * column ticks, after each change of the ticks.
 */
export function RecordTag<K extends EastType, R extends StructTypeOf, C extends RecordColumnSpec<R, C>, N extends string = never>(
    props: {
        record: SheetRecordHandle<K, R>;
        window?: unknown;
        /**
         * The field of the record's rows that holds each one's key, for a record whose rows carry their own — a crew
         * keyed by staff id, each member's `staff` their key. A row Add drafts shows its key there at once, and is
         * saved with it: where another Save takes the key first and the Record gives the row another, the field
         * follows. A column over the field shows it and takes no edit, and `newRow` need not give it. A row the
         * record holds already keeps what its field holds. The field is of the record's key type, and `rowKey` reads
         * another: one keyed by a field a person types takes `rowKey` alone.
         */
        keyField?: RecordKeyField<K, R>;
        /**
         * A row's key, built from the row: `(rack) => rack.code` keys each rack by the code a person types. A row Add
         * drafts goes under the key it builds at once, a cell still empty read as empty, and a row moves under another
         * key as an edit changes what its key reads — in the step of the edit, which Undo takes back with it. A key
         * another row stands under refuses the edit, and the Record says so. It builds a key of the record's key type,
         * and never reads the field `keyField` names. Never beside `newKey`.
         */
        rowKey?: KindKeyBuilder<R, K>;
        slice?: RecordSlicesChromeOptions;
        columns: C & RecordColumnsOf<R>;
    } & RecordCommon<R, C, N> & RecordTickOptions<K> & Pick<SheetOptions<R, K>, RecordSheetOptions>,
): UIElement;
/**
 * `<Record slice={{ slice }} columns={{ … }} />`
 * — the rows of the record the `rows` source of `slice` narrows, paged from
 * it, each row's id its record key: the rail draws its narrowing over them.
 * Handed no record, the Record is read only: with `record`, the record the
 * source reads, it saves (the form above). Nothing else this form is given
 * says the rows' key type, so its `onTick` is an East function at the `rows`
 * source's key type, `East.function([SetType(K)], NullType, …)`: a bare
 * lambda would hear a Set of no key type.
 */
export function RecordTag<K extends EastType, R extends StructTypeOf, C extends RecordColumnSpec<R, C>, N extends string = never>(
    props: {
        slice: RecordSlicesChromeOptions;
        columns: C & RecordColumnsOf<R>;
    } & RecordCommon<R, C, N> & RecordTickOptions<K> & Pick<SheetOptions<R, K>, RecordSheetOptions>,
): UIElement;
export function RecordTag(props: { columns: unknown }): UIElement {
    return RecordComponent.Root(createRecordPayload(props as { columns: unknown } & { [prop: string]: unknown }));
}

/** The type of `<Record>` as a tag: every form its props take. */
export type RecordTagType = typeof RecordTag;
