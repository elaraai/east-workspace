/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `<Sheet>` (#1216): the planning spreadsheet, the one Sheet. It renders in
 * its `BuilderFrame` wherever it is used — one toolbar holding every control
 * the sheet has, the banners, the grid in main with its strip docked under
 * it, and the footer — and its panes are optional props: `library`, the
 * author's tabs of cards (#1186), and `inspector`, the selected row's every
 * field (#1188). No prop, no pane.
 *
 * Its rows come from one of three sources:
 * - `record`, an e3 record bound with its patch mutation: its entries, a
 *   window of them, or one entry's rows (#1182). Apply commits through the
 *   record, and the footer gives the record's last save;
 * - `data`, the host's rows: an array, a bind handle (`State.bind`,
 *   `Data.bind`) or a paged source (`Data.bindPaged`). Edits reach the host
 *   through `onApply`, `onUpdate` and `onPatch`, and with none of them the
 *   sheet is read only;
 * - the `rows` source of its `slice`, a `Slice.bindRecords` over records
 *   (#1345): its record's rows, every one in the record's order, paged from
 *   it, its record's keys their ids. The record is handed beside it, `record`,
 *   as in the first form, and Apply commits through it by key
 *   (east-workspace#1622); without `record` the sheet is read only.
 *
 * Its narrowing is that one `Slice.bindRecords`, one rail on its toolbar.
 * The `rows` source's narrowing is drawn over the rows as the lens (#1349),
 * as a filtered spreadsheet: only the rows it keeps, one after another, each
 * at its row number, placed by e3 from the source's index alone. Each other
 * source narrows the templates list or the library tab that names it.
 * Templates are records, each list its own source (#1340).
 *
 * The sheet is an interface. Its payload holds the sheet whole — its grid,
 * its rows, its narrowing's chrome and its session ({@link SheetRootType}) —
 * beside the templates' cards and seeds, the library's tabs, each source's
 * narrowed keys, the inspector's pane, the record's history, whether its
 * Autosave begins on, whether its toolbar holds Search Records, the app's own
 * items in its toolbar (`toolbarItems`, the option every builder takes,
 * east-workspace#1844) and the sheet's name. The `Sheet` renderer in
 * `@elaraai/e3-ui-components` draws it.
 *
 * @packageDocumentation
 */

import {
    ArrayType,
    BooleanType,
    DictType,
    East,
    Expr,
    FunctionType,
    NullType,
    OptionType,
    StringType,
    StructType,
    none,
    some,
    type EastType,
    type ExprType,
    type SubtypeExprOrValue,
    type ValueTypeOf,
} from "@elaraai/east";
import { RecordCommitInfoType } from "@elaraai/e3-types";
import { RowSourceType, UIComponentType, type UIElement } from "@elaraai/east-ui";
import {
    EastUI, isRecordSlices,
    type DataRowType, type FieldHints, type PagedSource, type RecordSlicesChromeOptions,
} from "@elaraai/east-ui/internal";
import { SheetRootType, type SheetEntryOf, type SheetLinesField, type SheetLineOf } from "./types.js";
import { createSheetBuild, type SheetBindHandle, type SheetBuild } from "./root.js";
import type { SheetEntriesOptions, SheetGroupedOptions, SheetOptions, SheetIndexedOptions, SheetStringField } from "./options.js";
import type { SheetColumnSpec, SheetFieldKey } from "./columns.js";
import type { SheetGroupValue } from "./group.js";
import type { SheetArrayField, SheetElementOf } from "./sub-rows.js";
import { railRecord, recordRows, type SheetRecordEntry } from "./record.js";
import type { RecordKeyField } from "../bind/record.js";
import type { KindKeyBuilder } from "../utils/record-kind.js";
import { buildTemplates, isSheetTemplates, SheetTemplateWireType, type SheetTemplatesList, type SheetTemplatesProp } from "./templates.js";
import { buildLibrary, librarySources, SheetLibraryTabType, type SheetLibraryTab } from "./library.js";
import { buildForms, SheetFormsType } from "./fields.js";
import { viewsOf } from "./views.js";
import type { OrderedRowSource } from "../utils/ordered-source.js";
import { recordBaseSource, recordSources, sliceSourceNames, templatesSource } from "../utils/record-sources.js";
import { heldHandle } from "../utils/held.js";
import { RowInspectorType, rowInspector } from "../utils/row-inspector.js";
import type { OptimiseHandle } from "../utils/optimise.js";
import { SheetOptimiseBindingType, sheetOptimiseBinding, type SheetSaves } from "./optimise.js";
import { VocabularyNounType, vocabularyNoun, vocabularyWord, type VocabularyNoun } from "../utils/vocabulary.js";
import { ToolbarItemsType, toolbarItemsOf, type ToolbarItemDeclaration } from "../utils/toolbar-items.js";
import type { Coloring } from "../color/helpers.js";
import { initialColorOf, type ColoringList } from "../color/resolve.js";

// ============================================================================
// The sheet's shared keys
// ============================================================================

/**
 * The names a sheet keeps its viewer's state under, by its `name`: its
 * frame's panes (their open tab and collapsed state), the columns this
 * viewer hides, its library's drag-source id, and the sheet's drop target.
 *
 * @remarks
 * As Studio's `builderKeys` and the query builder's `queryKeys`: two sheets
 * on one surface keep apart only when each is named.
 *
 * @param name - The sheet's name, when a surface holds more than one; omitted, the one sheet
 * @returns The keys
 */
export function sheetKeys(name: string | undefined): {
    /** The frame's storage key: each pane's open tab and collapsed state. */
    frame: string;
    /** The columns this viewer hides. */
    columns: string;
    /** The library's drag-source id: what the sheet takes cards from. */
    library: string;
    /** The sheet's drop target (#1187): where the library's cards and the rows' grips land. */
    surface: string;
} {
    const suffix = name === undefined ? "" : `.${name}`;
    return {
        frame: `sheet${suffix}.frame`,
        columns: `sheet${suffix}.columns`,
        library: `sheet.library${suffix}`,
        surface: `sheet${suffix}.surface`,
    };
}

// ============================================================================
// The renderer's payload
// ============================================================================

/**
 * An author's own Details on the wire (SB58): the row as bytes, and the
 * writer that takes the edited row back as bytes, to what Details shows in
 * place of the form. The sheet wraps the author's typed function in it — an
 * inspector's own UI for one row, as a Plan event kind's is.
 */
export const SheetInspectorType = RowInspectorType;

/** Type representing {@link SheetInspectorType}. */
export type SheetInspectorType = typeof SheetInspectorType;

/**
 * The inspector pane on the wire (#1188, #1216): the forms its Details draw,
 * and the author's own Details when the sheet was given them.
 *
 * @property forms - The forms: a row's (a grouped sheet's line's) and a group's, each field through its column or by its type, and the cells a patch of each sets (SB10)
 * @property custom - The author's own Details for a complete row (SB58); `none`, the form
 */
export const SheetInspectorPaneType = StructType({
    forms: SheetFormsType,
    custom: OptionType(SheetInspectorType),
});

/** Type representing {@link SheetInspectorPaneType}. */
export type SheetInspectorPaneType = typeof SheetInspectorPaneType;

/** The record's commits, newest first — what a sheet over a record reads its last save from. */
export const SheetHistoryType = FunctionType([], OptionType(ArrayType(RecordCommitInfoType)));

/** Type representing {@link SheetHistoryType}. */
export type SheetHistoryType = typeof SheetHistoryType;

/**
 * The app's own words for what the sheet draws of its own (#1516): each one given, `none` where the sheet's message table
 * keeps its word, so a host's translation (`SheetMessagesProvider`) stands where the app gave none.
 *
 * @property members - What a link cell holds (`member`, `members`)
 * @property unassigned - A counted member, which names no one in particular (`unassigned`)
 * @property source - A link's from half (`source`)
 * @property destination - A link's to half (`destination`)
 * @property wanted - The date a dated column's work is wanted (`wanted`)
 * @property actual - An instant that came on time (`actual`)
 */
export const SheetVocabularyType = StructType({
    members: OptionType(VocabularyNounType),
    unassigned: OptionType(StringType), source: OptionType(StringType), destination: OptionType(StringType),
    wanted: OptionType(StringType), actual: OptionType(StringType),
});

/**
 * The `Sheet` renderer's payload: the sheet's interface.
 *
 * @property sheet - The sheet whole — its grid, its rows, its narrowing's chrome and its session wired to its source
 * @property templates - The Rows tab's cards and their seeds, each with the source its list follows
 * @property library - The library pane's tabs, in the order `library` lists them; none, no library pane
 * @property narrowed - Each source of the slice's narrowed keys, paged through its part, by the source's name (#1345): what the Rows tab and an author's tab read to show a source's rows
 * @property inspector - The inspector pane: its forms, and the author's own Details; `none`, no inspector pane
 * @property optimise - The app's optimiser (#1409, east-workspace#1622): its `e3.function`'s binding, the record the sheet saves to, the type of the rows its Save reaches and, over one entry's rows, the entry's key — what the Elara eye calls with the sheet's unsaved edits as drafts, its answer's patch one edit of the session; `none`, no eye
 * @property history - Over a record, its commits: the last save, and who changed it; `none` over `data`
 * @property missing - With `entry`, the entry's key while the record does not hold it: what the frame's banner names
 * @property vocabulary - The app's words for what the sheet draws of its own (#1516)
 * @property autosave - Whether its Autosave begins on
 * @property searchRecords - Whether its toolbar holds Search Records (#1889): off, no key search, over its `rows` source or over rows paged from `record` or `data`
 * @property toolbarItems - The app's own items in its toolbar (east-workspace#1844), in the order given; none, the sheet's own alone
 * @property initialColor - The colouring it starts with, by its name among its groups' `colorings` and its rows' (east-workspace#2172); `none`, none of them
 * @property colorReadOnly - Whether its colours are the app's alone: a person picks what to colour by, and changes none of them (east-workspace#2172)
 * @property name - Names the sheet, when a surface holds two
 */
export const SheetPayloadType = StructType({
    sheet: SheetRootType,
    templates: ArrayType(SheetTemplateWireType),
    library: ArrayType(SheetLibraryTabType),
    narrowed: DictType(StringType, RowSourceType(ArrayType(StringType))),
    inspector: OptionType(SheetInspectorPaneType),
    optimise: OptionType(SheetOptimiseBindingType),
    history: OptionType(SheetHistoryType),
    missing: OptionType(StringType),
    vocabulary: SheetVocabularyType,
    autosave: BooleanType,
    searchRecords: BooleanType,
    toolbarItems: ToolbarItemsType,
    initialColor: OptionType(StringType),
    colorReadOnly: BooleanType,
    name: OptionType(StringType),
});

/** Type representing the `Sheet` renderer's payload. */
export type SheetPayloadType = typeof SheetPayloadType;

/**
 * The `Sheet` carrier: `<Sheet>` builds a {@link SheetPayloadType} and
 * returns it through this {@link EastUI.component}. The React renderer
 * registers against it in `@elaraai/e3-ui-components` via
 * `implementUIComponent`.
 */
export const SheetComponent = EastUI.component("Sheet", SheetPayloadType, { optional: true });

// ============================================================================
// <Sheet>'s props
// ============================================================================

/**
 * A record bound with its patch mutation, as the sheet reads it — what
 * `Record.bind(record), its record declaring patch: mutation.patch()` returns for a `Dict`.
 *
 * @typeParam K - The record's key type
 * @typeParam V - The record's entry type
 */
export interface SheetRecordHandle<K extends EastType, V extends EastType> {
    /** The record's entries. */
    read: (...args: never[]) => ExprType<DictType<K, V>>;
    /** The record's commits. */
    history: unknown;
    /** The record's binding. */
    binding: unknown;
}

/**
 * One entry's rows: the entry, its Array field of rows, and their String identity field.
 *
 * @typeParam K - The record's key type
 * @typeParam V - The record's entry type
 * @typeParam A - The entry's Array field holding the rows
 */
export interface SheetEntryRows<K extends EastType, V extends StructType, A extends SheetArrayField<V>> extends SheetRecordEntry<K> {
    /** The entry's Array field holding the rows. */
    rows: A;
    /** The rows' String identity field. */
    id: SheetStringField<Extract<SheetElementOf<V, A>, StructType>>;
}

/**
 * The fields of a record's entry that hold groups with LOOSE rows between
 * them (#846) — an `Array` of `Sheet.Types.Entry(P, "lines")`.
 *
 * @typeParam V - The record's entry type
 * @typeParam P - The group's row type
 * @typeParam F - The group's lines field
 */
export type SheetEntriesField<V extends StructType, P extends StructType, F extends SheetLinesField<P>> = {
    [K in SheetFieldKey<V>]: V["fields"][K] extends ArrayType<SheetEntryOf<P, F>> ? K : never
}[SheetFieldKey<V>];

/**
 * One entry's groups with loose rows between them (#846): the entry, its
 * Array field of `Sheet.Types.Entry(P, "lines")`, and the String field that
 * identifies a group and a loose row alike.
 *
 * @typeParam K - The record's key type
 * @typeParam V - The record's entry type
 * @typeParam P - The group's row type
 * @typeParam F - The group's lines field
 */
export interface SheetLooseEntryRows<K extends EastType, V extends StructType, P extends StructType, F extends SheetLinesField<P>> extends SheetRecordEntry<K> {
    /** The entry's Array field holding the groups and the loose rows. */
    rows: SheetEntriesField<V, P, F>;
    /** The String identity field of both the group type and the line type. */
    id: SheetStringField<P> & SheetStringField<SheetLineOf<P, F>>;
}

/** The app's words for what the sheet draws of its own: any left out keeps the sheet's word. */
export interface SheetVocabularyProp {
    members?: VocabularyNoun; unassigned?: string; source?: string; destination?: string; wanted?: string; actual?: string;
}

/**
 * The sheet's words as the payload carries them.
 *
 * @param given - The prop
 * @returns Each word given, and none for the rest
 * @throws {Error} Naming an entry given empty
 * @internal
 */
export function sheetVocabulary(given: SheetVocabularyProp | undefined): ValueTypeOf<typeof SheetVocabularyType> {
    const word = (name: Exclude<keyof SheetVocabularyProp, "members">) => {
        const said = given?.[name];
        return said === undefined ? none : some(vocabularyWord("Sheet", name, said, name));
    };
    return {
        members: given?.members === undefined ? none : some(vocabularyNoun("Sheet", "members", given.members, "member")),
        unassigned: word("unassigned"), source: word("source"), destination: word("destination"), wanted: word("wanted"), actual: word("actual"),
    };
}

/**
 * What every `<Sheet>` takes beside its rows, its columns and the sheet's
 * own options: its narrowing, its panes, its templates, its views and its
 * name.
 *
 * @typeParam L - The row type (a grouped sheet's line type)
 * @typeParam G - The group type, on a grouped sheet
 * @typeParam C - The names of its colourings
 * @typeParam GC - The names of its groups' colourings, on a grouped sheet
 */
export interface SheetCommon<L extends StructType, G extends StructType = never, C extends string = never, GC extends string = never> {
    /**
     * The narrowing (#1345): `slice={{ slice: Slice.bindRecords(key, { rows, … }) }}`,
     * one rail on the toolbar, with its `affordances` and `persist`. Its
     * `rows` source gives the sheet its record's rows, every one in the
     * record's order, paged from it, its narrowing drawn over them as the lens
     * (#1349) — then `data`, `entry` and `window` give none, and `record`, the
     * record the source reads, is what the sheet commits through, by key:
     * `<Sheet slice={{ slice }} record={orders} columns={…} />`
     * (east-workspace#1622). Without `record` the sheet is read only; `onApply`
     * and `onUpdate` beside the `rows` source are refused, naming `record`.
     * Each other source narrows the templates list or the library tab that
     * names it.
     * `Slice.bind`, a single `Slice.bindRecord` and a source nothing names are
     * refused.
     */
    slice?: RecordSlicesChromeOptions;
    /**
     * The Rows tab's cards: templates records, each list
     * `Sheet.templates(rows, { name, group?, values, source })` over its
     * record's `read()`, naming its source of `slice` — a grouped sheet's row
     * templates and group templates two lists, two records, two sources. A
     * list written in the code is refused.
     */
    templates?: SheetTemplatesProp<L, G>;
    /** The library pane's tabs, in order, each a `Sheet.library.*` call — `rows()`, `columns()` and `tab(data, { … })`; left out, or empty, no library pane (SB59). */
    library?: readonly SheetLibraryTab[];
    /**
     * The inspector pane. Given alone (`inspector`), Details shows the
     * selected row's every field — through its column's kind, or by its type,
     * hinted by `fields` and `groupFields` — and the pane lists the batch's
     * Issues. Given the author's own Details for one row (SB58) — an East
     * function over the row and a writer of the edited row,
     * `(row, update) => UIComponentType`, passed through untouched (never
     * called at build), capturing only data and bind handles — Details for a
     * complete row shows what it returns, and `update(edited)` is one
     * transaction; a row whose draft is incomplete shows the form until every
     * field has a value. Left out, no inspector pane.
     */
    inspector?: true | SubtypeExprOrValue<FunctionType<[L, FunctionType<[L], NullType>], UIComponentType>>;
    /**
     * The app's optimiser (#1409, east-workspace#1622): `Func.bind` of its `e3.function` from `Sheet.Types.OptimiseRequest()` —
     * the run's number and the rail's narrowing, no row — to `Sheet.Types.OptimiseResult(D)`, a patch of the rows the sheet's
     * Save reaches: `D` the record's own type, or over one entry's rows `DictType(StringType, Row)` by their identity field, and
     * the request then `Sheet.Types.OptimiseRequest({ entry: K })`, `K` the record's key type. The function lists the record
     * the sheet saves to in its `drafts`, and reads its rows with the sheet's unsaved edits laid over them. It is offered where
     * the sheet is handed that record, `record`, as every builder is handed the records it edits, and refused over `data`,
     * whose Save is the host's own. The Elara eye in the toolbar calls it once per run; its answer lands in the session as one
     * edit, which one Undo reverts and Save commits with everything else. Omitted, no eye. The tag cannot see the record in
     * TypeScript, so it checks the handle at build, naming what it asks and answers.
     */
    optimise?: OptimiseHandle;
    /** Hints for the inspector's form, by the row's field (a grouped sheet's line's) — `Sheet.field.*`: a label, a help line, an editor, read only or hidden; a column's kind is its field's default (SB10). */
    fields?: FieldHints<L["fields"]>;
    /** Hints for a group's own fields in the inspector, on a grouped sheet. */
    groupFields?: [G] extends [never] ? never : FieldHints<G["fields"]>;
    /** The saved views — a bind handle of `Array<Sheet.Types.RecordView>`, each every source's narrowing: `State.bind` keeps them per viewer, `Data.bind` shares them. Their tabs show while `slice` narrows the rows. */
    views?: unknown;
    /**
     * The app's own words for what the sheet draws of its own (#1516), each keeping the sheet's where left out: `members`,
     * `unassigned`, a link's `source` and `destination`, and a dated column's `wanted` and `actual`.
     */
    vocabulary?: SheetVocabularyProp;
    /**
     * Whether Autosave — the switch in Save's menu — begins on; off by default. On, the sheet's changes are saved by
     * themselves a pause after the viewer's last act: never an optimiser's result, an Undo or a Redo, which wait for a press of Save. A
     * literal, or an expression data drives. The viewer's own choice, once made, is kept in their browser for the data
     * set and the sheet, and stands over it.
     */
    autosave?: SubtypeExprOrValue<BooleanType>;
    /**
     * Whether the toolbar holds Search Records, the box that finds a row by its key — of the slice's `rows` source, or of
     * rows paged from `record` (`window`) or `data` (`Data.bindPaged`, its `seek`); on by default (#1889). Off, the
     * toolbar holds no key search over any of them: no box is drawn at any width, a phone's included, and nothing of a
     * search is read or asked of e3, every other item of the toolbar standing where it stands on a sheet with no rows to
     * search — the views' chip, which folds last into the search's popover, stays in the row. Go to issue, the pager and
     * the rail are not the search's, and stay. A literal, or an expression data drives.
     */
    searchRecords?: SubtypeExprOrValue<BooleanType>;
    /**
     * Items of the app's own in the toolbar (east-workspace#1844), each declared with `Toolbar.button`,
     * `Toolbar.segment` or `Toolbar.component` under a key of its own: the option every builder takes. A start item
     * leads the row, before the sheet's own items; an end item stands after them, before the Elara eye and the history,
     * which stays last; items at one end keep the order given. Each is drawn with the sheet's own parts and folds with
     * them — a button to its icon, a segmented choice to a menu chip — after every step of the sheet's own, unless it
     * gives a `rank`. Where the row still does not fit, the buttons and the choices gather in one More menu before the
     * history, whose lines do what the controls do, and return to the row as it widens; a phone's row holds them in
     * More. A sheet with no control of its own — read only, with no slice and no key search — draws its toolbar for
     * them. Left out, the toolbar is the sheet's own.
     */
    toolbarItems?: readonly ToolbarItemDeclaration[];
    /**
     * The ways its Colour by control may colour its rows, by name (`Color.category`, `Color.range`, `Color.when`): what a
     * person picks from, in this order — one column shows the colour of the one that is on. Each is over the row's type,
     * as a column is: a grouped sheet's over its lines', which its loose rows take too, its groups' own on `Sheet.group`.
     *
     * The column of the field it colours by takes the colour, or the one `column` names. Where that column is hidden,
     * folded away or of a kind that draws colours of its own, and for a function or conditions naming none, a swatch
     * stands beside the row's number. A field an index of the page's slice starts with needs no values and no ends: they
     * are the index's. Rows read whole have their own, and a column drawn from a register its members, with their words
     * and their tones. A grouped sheet's lines are in no index: read a page at a time, they take `values` or `colors`, or
     * `min` and `max`.
     */
    color?: { readonly [N in C]: Coloring<L> };
    /**
     * The colouring it starts with, by its name in `color` or in its group's. Left out, its rows are drawn with none until
     * a person picks one; a person's own pick, once made, stands over it.
     */
    initialColor?: NoInfer<C | GC>;
    /**
     * Whether its colours are the app's alone; off by default. On, a person still picks what to colour by, and changes no
     * colour and no end: the menu lists the colourings and opens nothing under them, and what they changed before is not used.
     */
    colorReadOnly?: SubtypeExprOrValue<BooleanType>;
    /** Names the sheet — needed only when one surface holds two. */
    name?: string;
}

/** The sheet's own options a sheet over a record takes another way: its rows' identity from their key or `entry.id`, and its Apply from the record. */
type SheetRecordOwned = "id" | "onApply" | "onUpdate";

// ============================================================================
// The payload
// ============================================================================

/** The props, erased — what the implementation reads. */
type SheetAnyProps = {
    record?: unknown;
    entry?: SheetRecordEntry<EastType>;
    window?: unknown;
    data?: unknown;
    columns: unknown;
    slice?: unknown;
    templates?: unknown;
    library?: readonly SheetLibraryTab[];
    fields?: Readonly<Record<string, unknown>>;
    groupFields?: Readonly<Record<string, unknown>>;
    inspector?: unknown;
    optimise?: unknown;
    views?: unknown;
    vocabulary?: SheetVocabularyProp;
    autosave?: SubtypeExprOrValue<BooleanType>;
    searchRecords?: SubtypeExprOrValue<BooleanType>;
    toolbarItems?: unknown;
    color?: ColoringList;
    initialColor?: string;
    colorReadOnly?: SubtypeExprOrValue<BooleanType>;
    name?: string;
    readOnly?: SubtypeExprOrValue<BooleanType> | boolean;
    newRow?: unknown;
    newGroup?: unknown;
    keyField?: string;
    rowKey?: unknown;
} & Record<string, unknown>;

/** How a templates refusal writes the declaration to make. */
const TEMPLATES_CALL = "Sheet.templates(rows, { …, source: \"rowTemplates\" })";

/** What the sheet's slice narrows, as the refusal of a source nothing names says it. */
const NARROWS = "its rows, and the templates lists and tabs that name a source";

/** Each source's narrowed keys on the wire, by the source's name. */
const NarrowedType = DictType(StringType, RowSourceType(ArrayType(StringType)));

/**
 * Creates the sheet's payload alone — what `<Sheet>` returns through the
 * `Sheet` carrier — for the tests and the renderer's fixtures, which read it
 * whole: the sheet over its rows, its templates, its library's tabs, each
 * source's narrowed keys, its inspector pane, the record's history, the
 * missing entry's key, whether its Autosave begins on, whether its toolbar
 * holds Search Records, the app's own items in its toolbar, the colouring it
 * starts with and the sheet's name.
 *
 * @param props - The sheet's props, as `<Sheet>` takes them
 * @param internal - What only e3-ui's own builders pass: `recordKinds`, for `<Record>`'s columns, and `onTick`, its app's function over the ticked rows' keys
 * @returns An East expression of {@link SheetPayloadType}
 * @throws Error naming the prop and the remedy: rows from both `record` and `data`, or from neither; `entry` or `window` without a record; `id`, `onApply` or `onUpdate` over a record; a `keyField` on a sheet handed no record, beside `entry`, that is no field of the record's entries of its key's type, or that a column writes; a `rowKey` on a sheet handed no record, beside `entry` or `newKey`, that builds no key of the record's key type, or that reads the field `keyField` names; `onViewsChange`, which `views` replaces; `toolbarItems` that is no list of declared items, or that holds an item with an empty key or two with one key (east-workspace#1844); `fields` or `groupFields` without an inspector; an `optimise` on a sheet handed no record, or that is not `Func.bind` of a function from `OptimiseRequest()` (`OptimiseRequest({ entry: K })` over one entry's rows) to `OptimiseResult(D)` over the rows the Save reaches (#1409, east-workspace#1622); a `slice` that is not `{ slice: Slice.bindRecords(…) }`, one holding a source nothing names, the rows of its `rows` source beside `data`, `entry` or `window`, `onApply` or `onUpdate` beside them, which `record` replaces, and a `record` whose entries the `rows` source does not page; `affordances` and `persist`, which moved into `slice`; a templates list written in the code or naming no source of the slice, and two naming the same; a `color` made by no `Color` helper, over another row type, with no conditions, or whose values or ends nothing it is given can say, a name a grouped sheet gives two kinds of colouring, and an `initialColor` that is none of them (east-workspace#2172); and everything `Sheet Spec.md` §3.12 and `Sheet Builder Spec.md` §4.3 refuse
 * @internal
 */
export function createSheetPayload(props: { columns: unknown } & { [prop: string]: unknown }, internal: { recordKinds?: boolean; onTick?: unknown } = {}): ExprType<SheetPayloadType> {
    const recordKinds = internal.recordKinds === true ? { recordKinds: true, ...(internal.onTick !== undefined ? { onTick: internal.onTick } : {}) } : {};
    const { record, entry, window, data, columns, slice, templates, library, fields, groupFields, inspector, optimise, views, vocabulary, autosave, searchRecords, toolbarItems, name, keyField, rowKey, color, initialColor, colorReadOnly, ...sheet } = props as SheetAnyProps;
    const words = sheetVocabulary(vocabulary);
    // The app's own items in the toolbar (east-workspace#1844): the option every builder takes, carried as given.
    const appItems = toolbarItemsOf("Sheet", toolbarItems);
    // Its groups' colourings and its rows' are held together by their names, the groups' first, as the menu lists them.
    const startsWith = initialColorOf("Sheet", [
        { slot: "Sheet.group", color: (sheet["group"] as SheetGroupValue<StructType, string> | undefined)?.config.color }, { slot: "Sheet", color },
    ], initialColor);
    // The narrowing's props #1345 retired, refused by name for an app that still passes them.
    if (slice instanceof Expr || (slice !== undefined && (typeof slice !== "object" || slice === null || !("slice" in slice)))) {
        throw new Error("Sheet: `slice` takes { slice } — slice={{ slice: Slice.bindRecords(key, { rows }) }}: the bare handle and data={Slice.rows(slice)} are gone, and the sheet reads its rows from the slice's `rows` source");
    }
    for (const prop of ["affordances", "persist"]) {
        if (prop in sheet) throw new Error(`Sheet: \`${prop}\` moved into \`slice\` — slice={{ slice, ${prop} }}`);
    }
    const narrowing = slice as RecordSlicesChromeOptions | undefined;
    if (narrowing?.affordances?.includes("brush") === true) {
        throw new Error("Sheet does not support the 'brush' affordance — it has no axis and no series. Mount fields, search, range, presets or summary.");
    }
    // Templates are records (#1340): each list a `Sheet.templates` over its record, naming its source of the slice.
    const lists = templates === undefined ? [] : Array.isArray(templates) ? templates as unknown[] : [templates];
    const declared = lists.filter(isSheetTemplates);
    const listed = declared.flatMap((list) => (list.source === undefined ? [] : [list.source]));
    const twice = listed.find((source, i) => listed.indexOf(source) !== i);
    if (twice !== undefined) {
        throw new Error(`Sheet: two templates lists name the source '${twice}' — each templates list is a record of its own, and its own source of the slice`);
    }
    if (listed.includes("rows")) {
        throw new Error("Sheet: a templates list names the source 'rows', which narrows the sheet's rows — each templates list is a record of its own, and its own source of the slice");
    }
    // Each list names one of the slice's sources, and a list written in the code names none — refused before a
    // source no list names is, so the refusal says the change to make. A slice of another kind is refused below.
    if (narrowing === undefined || isRecordSlices(narrowing.slice)) {
        const names = sliceSourceNames(narrowing);
        for (const list of lists) templatesSource("Sheet", TEMPLATES_CALL, isSheetTemplates(list) ? list.source : undefined, names);
    }
    // The slice's sources: its rows, and each a templates list or a tab names.
    const named = [...listed, ...librarySources(library)];
    const sources = recordSources(narrowing, {
        builder: "Sheet", names: ["rows", ...named.filter((source, i) => named.indexOf(source) === i && source !== "rows")], what: NARROWS,
        takes: (source) => source === "rows" || named.includes(source),
    });
    const checked = declared.map((list): SheetTemplatesList => ({ templates: list, source: templatesSource("Sheet", TEMPLATES_CALL, list.source, sources.names) }));
    if (record !== undefined && data !== undefined) {
        throw new Error("Sheet: takes its rows from `record` or from `data`, never both");
    }
    if (keyField !== undefined && record === undefined) {
        throw new Error("Sheet: `keyField` names the field of a record's rows that holds each one's key, which a sheet keeps for the rows it adds to the record it is handed — " +
            `pass \`record\`${data !== undefined ? "; `data`'s rows are identified by `id`" : ""}`);
    }
    if (rowKey !== undefined && (record === undefined || entry !== undefined)) {
        throw new Error("Sheet: `rowKey` builds a row's key from the row, for the rows a sheet adds to the record it is handed — " +
            (record === undefined ? `pass \`record\`${data !== undefined ? "; `data`'s rows are identified by `id`" : ""}`
                : "and with `entry` the rows are one entry's, identified by `entry.id`: leave it out"));
    }
    if ("onViewsChange" in sheet) {
        throw new Error("Sheet: `views` is a bind handle — State.bind keeps them per viewer, Data.bind shares them — and the sheet writes every change to them through it; it takes no `onViewsChange`");
    }
    const viewOptions = views === undefined ? {} : viewsOf(views);
    // The inspector's hints, which the root reads for what its form lets a person set on a new entry (#1536).
    const forms = inspector === undefined ? {} : { inspector: { fields, groupFields } };
    // The `rows` source's rows are the sheet's (#1345): paged from it, its record's keys their ids.
    const pagesRows = sources.names.includes("rows");
    if (pagesRows) {
        // The record is handed beside the rail, as every builder is handed the records it edits (east-workspace#1622, rule 5):
        // the sheet makes its Save from the handle, and takes none in its place.
        if ("onApply" in sheet) {
            throw new Error("Sheet: `onApply` beside `slice`'s `rows` source — the rows are a record's, and the sheet commits them through the record itself: " +
                "hand it the record, record={Record.bind(record)}, in place of onApply={Record.onApply(record, { keyed: true })}");
        }
        if ("onUpdate" in sheet) {
            throw new Error("Sheet: `onUpdate` writes `data` back, and `slice`'s `rows` source gives a record's rows — the sheet commits them through the record: record={Record.bind(record)}");
        }
        if (data !== undefined) {
            throw new Error("Sheet: `data={Slice.rows(slice)}` is gone — the sheet reads its rows from `slice`'s `rows` source: slice={{ slice }}");
        }
        if (window !== undefined) {
            throw new Error("Sheet: `window={Slice.rows(slice)}` is gone — the sheet reads its rows from `slice`'s `rows` source: slice={{ slice }}");
        }
        if (entry !== undefined) {
            throw new Error("Sheet: `entry` reads one entry's rows of a record, and `slice`'s `rows` source gives the rows — take them from one or the other");
        }
    } else if (record === undefined && data === undefined) {
        throw new Error("Sheet: needs its rows — `record`, an e3 record bound with its patch mutation, `data`: an array, a bind handle or a paged source, or the `rows` source of `slice`");
    } else if (record !== undefined) {
        for (const prop of ["onApply", "onUpdate"]) {
            if (prop in sheet) {
                throw new Error(`Sheet: \`${prop}\` writes \`data\` back — a sheet over \`record\` commits through the record's patch mutation`);
            }
        }
        if ("id" in sheet) {
            throw new Error("Sheet: `id` names the identity field of `data`'s rows — a record's rows are identified by their key, or by `entry.id`; to name the sheet, pass `name`; " +
                "and where a field of the record's rows holds their key too, name it with `keyField`");
        }
    } else if (entry !== undefined || window !== undefined) {
        throw new Error(`Sheet: \`${entry !== undefined ? "entry" : "window"}\` reads a record — pass \`record\` for it, or leave it out with \`data\``);
    }
    return Expr.block(($) => {
        const bound = sources.bind($);
        // The bridge's functions, each bound once here for every wire function the sheet builds to refer to.
        const hold = <T extends EastType>(value: ExprType<T>): ExprType<T> => $.const(value) as ExprType<T>;
        // The author's handles, each bound once here too (`heldHandle`, #1599): every function the sheet builds over one
        // — the page its rows are read through among them — captures this block's constant, never the author's own
        // variable, so it is the same function from one evaluation of the author's block to the next.
        const rowsData = heldHandle($, data);
        const rowsRecord = heldHandle($, record);
        const rowsWindow = heldHandle($, window);
        const narrowed = East.value(new Map(Object.entries(bound.keys)) as never, NarrowedType) as ExprType<typeof NarrowedType>;
        // What the sheet's Save writes, as its optimiser is held to it (east-workspace#1622): read from the record the sheet
        // is handed. A sheet handed none has no draft to send, and the host's own Save is named in the refusal.
        const own = "onApply" in sheet ? "onApply" as const : "onUpdate" in sheet ? "onUpdate" as const : undefined;
        const parts = {
            templates: checked, library, sources: sources.names, narrowed, fields, groupFields, inspector, optimise, vocabulary: words, autosave, searchRecords,
            toolbarItems: appItems, initialColor: startsWith, colorReadOnly, name,
            newRow: sheet.newRow, newGroup: sheet.newGroup, saves: undefined as SheetSaves | undefined, own,
        };
        if (pagesRows) {
            // The rows the page holds of the rows source's record — every row in its own order, or on a scoped page the
            // scope's alone (#1349, #1621) — the renderer draws the viewer's narrowing over them as the lens — and the
            // record's identity, which names the session over them.
            const part = bound.parts["rows"]!;
            const sourceId = (part as unknown as RecordRowsPart).sourceId;
            const rows = recordBaseSource(part);
            // The record handed beside the rail is the one its `rows` source reads: its entries are the source's, checked
            // where the page is built, and its name the source's identity, held as the page is evaluated — a handle is a
            // variable while a page is built, and two records of one type are told apart by their names alone.
            const saved = rowsRecord === undefined ? undefined : railRecord(rowsRecord, rows, keyField);
            if (saved !== undefined) {
                $.if(East.notEqual(saved.saves.record, sourceId), ($) => {
                    $.error(East.str`Sheet: \`record\` is the record '${saved.saves.record}', and \`slice\`'s \`rows\` source reads '${sourceId}' — a sheet saves the rows it reads: hand it the record its \`rows\` source reads`);
                });
            }
            const built = createSheetBuild(rows, columns, { ...sheet, ...viewOptions },
                { sourceId, slice: sources.chrome, color, part: part as unknown as ExprType<StructType>, hold, ...recordKinds, ...forms, ...(saved === undefined ? {} : { applyKeyed: saved.applyKeyed, keyField, rowKey, recordSources: saved.recordSources }) });
            return payloadOf(built, {
                ...parts, id: sheet.id as string | undefined, saves: saved?.saves, own: undefined,
                // The footer's last save and the inspector's record are the `record` form's alone, as before the record was
                // handed beside the rail: a sheet over a rail shows neither.
                history: East.value(none, OptionType(SheetHistoryType)),
                missing: East.value(none, OptionType(StringType)),
            });
        }
        if (rowsRecord === undefined) {
            const built = createSheetBuild(rowsData, columns, { ...sheet, ...viewOptions }, { slice: sources.chrome, color, hold, ...recordKinds, ...forms });
            return payloadOf(built, {
                ...parts, id: sheet.id as string | undefined,
                history: East.value(none, OptionType(SheetHistoryType)),
                missing: East.value(none, OptionType(StringType)),
            });
        }
        const rows = recordRows(rowsRecord, { entry, window: rowsWindow, keyField });
        // Read only by the author's word, or while the record does not hold the entry. The author's `true` stays itself,
        // so the build knows the sheet adds no rows (#1536).
        const readOnly = rows.options.readOnly === undefined || sheet.readOnly === true ? sheet.readOnly
            : sheet.readOnly === undefined ? rows.options.readOnly
                : East.value(sheet.readOnly as SubtypeExprOrValue<BooleanType>, BooleanType).or(() => rows.options.readOnly!);
        const built = createSheetBuild(rows.data, columns, {
            ...sheet,
            ...rows.options,
            ...viewOptions,
            ...(readOnly === undefined ? {} : { readOnly }),
        }, { ...rows.internal, rowKey, slice: sources.chrome, color, hold, ...recordKinds, ...forms });
        const history = (rowsRecord as { history: ExprType<SheetHistoryType> }).history;
        return payloadOf(built, {
            ...parts, id: rows.options.id, saves: rows.saves, own: undefined,
            history: East.value(some(history), OptionType(SheetHistoryType)),
            missing: rows.missing,
        });
    });
}

/** A `rows` source's part of the slice, as the sheet names the session over the rows its page holds by it: its record's identity. */
type RecordRowsPart = ExprType<StructType<{ sourceId: StringType }>>;

/** The payload around a built sheet: its templates, its library, each source's narrowed keys, its inspector pane, its history, whether its Autosave begins on, whether its toolbar holds Search Records, the app's own items in its toolbar, the colouring it starts with and its name. */
function payloadOf(built: SheetBuild, parts: {
    templates: readonly SheetTemplatesList[];
    library: SheetAnyProps["library"];
    sources: readonly string[];
    narrowed: ExprType<typeof NarrowedType>;
    fields: SheetAnyProps["fields"];
    groupFields: SheetAnyProps["groupFields"];
    inspector: unknown;
    optimise: unknown;
    vocabulary: ValueTypeOf<typeof SheetVocabularyType>;
    autosave: SubtypeExprOrValue<BooleanType> | undefined;
    searchRecords: SubtypeExprOrValue<BooleanType> | undefined;
    toolbarItems: ExprType<typeof ToolbarItemsType>;
    initialColor: ExprType<OptionType<StringType>>;
    colorReadOnly: SubtypeExprOrValue<BooleanType> | undefined;
    name: string | undefined;
    newRow: unknown;
    newGroup: unknown;
    saves: SheetSaves | undefined;
    own: "onApply" | "onUpdate" | undefined;
    id: string | undefined;
    history: ExprType<OptionType<SheetHistoryType>>;
    missing: ExprType<OptionType<StringType>>;
}): ExprType<SheetPayloadType> {
    return East.value({
        sheet: built.root,
        templates: buildTemplates(parts.templates, built.bridge, { newRow: parts.newRow, newGroup: parts.newGroup }),
        library: buildLibrary(parts.library, built.bridge, parts.sources),
        narrowed: parts.narrowed,
        inspector: buildInspectorPane(parts.inspector, built, { fields: parts.fields, groupFields: parts.groupFields, id: parts.id }),
        // The app's optimiser (#1409), held to the record the sheet is handed and saves to (east-workspace#1622).
        optimise: parts.optimise === undefined ? none : some(sheetOptimiseBinding(parts.optimise, parts.saves, parts.own)),
        history: parts.history,
        missing: parts.missing,
        vocabulary: parts.vocabulary,
        autosave: parts.autosave ?? false,
        searchRecords: parts.searchRecords ?? true,
        toolbarItems: parts.toolbarItems,
        initialColor: parts.initialColor,
        colorReadOnly: parts.colorReadOnly ?? false,
        name: parts.name === undefined ? none : some(parts.name),
    }, SheetPayloadType);
}

/**
 * The inspector pane on the wire (#1216): none without `inspector`; else the
 * forms its Details draw (SB10) and, given a function, the author's own
 * Details (SB58).
 *
 * @param inspector - The sheet's `inspector`: `true`, the author's function, or left out
 * @param built - The sheet as its root built it: its bridge, its columns and its registers
 * @param hints - `fields` and `groupFields`, and the rows' identity field, which the form leaves to its header
 * @returns The pane, or `none`
 * @throws Error naming the prop: `fields` or `groupFields` without an inspector, each refusal of a hint, and a function that is not `(Row, (Row) => Null) => UIComponentType`
 * @internal
 */
export function buildInspectorPane(
    inspector: unknown,
    built: SheetBuild,
    hints: { fields: Readonly<Record<string, unknown>> | undefined; groupFields: Readonly<Record<string, unknown>> | undefined; id: string | undefined },
): ExprType<OptionType<SheetInspectorPaneType>> {
    if (inspector === undefined) {
        for (const prop of ["fields", "groupFields"] as const) {
            if (hints[prop] !== undefined) {
                throw new Error(`Sheet: \`${prop}\` hints the inspector's form, and this sheet has no inspector — pass \`inspector\` to show the pane, or leave \`${prop}\` out`);
            }
        }
        return East.value(none, OptionType(SheetInspectorPaneType));
    }
    const forms = buildForms(built.bridge, built.metas, hints.fields, hints.groupFields, hints.id, built.registers, built.data, built.keyField);
    const custom = inspector === true
        ? East.value(none, OptionType(SheetInspectorType))
        : East.value(some(buildInspector(inspector, built.bridge.lineType)), OptionType(SheetInspectorType));
    return East.value(some({ forms, custom }), OptionType(SheetInspectorPaneType));
}

/**
 * The author's own Details on the wire (SB58): checked against the row type,
 * then wrapped so the row and the edited row cross as bytes. The author's
 * function is captured as it is and called only where the renderer draws
 * Details, never here.
 *
 * @param fn - The author's `inspector` function
 * @param rowType - The row type (a grouped sheet's line type)
 * @returns The wrapped function
 * @throws Error when the function is not `(Row, (Row) => Null) => UIComponentType`
 * @internal
 */
export function buildInspector(fn: unknown, rowType: StructType): ExprType<SheetInspectorType> {
    return rowInspector(fn, rowType,
        "Sheet: `inspector` is given alone, for the selected row's Details form, or as an East.function over the row and its writer — East.function([RowType, FunctionType([RowType], NullType)], UIComponentType, ($, row, update) => …), the row a grouped sheet's line");
}

// ============================================================================
// <Sheet>
// ============================================================================

/**
 * `<Sheet record={work} entry={{ key, rows: "entries", id: "id" }} group={Sheet.group(P, "lines", …)} columns={{ … }} />`
 * — one entry's groups with LOOSE rows between them (#846): the entry's
 * Array field holds `Sheet.Types.Entry(P, "lines")` entries, each a group or
 * a row of the line type; `columns` are declared over the line type, and
 * `entry.id` names a String field both types carry.
 */
export function SheetTag<K extends EastType, V extends StructType, P extends StructType, F extends SheetLinesField<P>, C extends string = never, GC extends string = never>(
    props: {
        record: SheetRecordHandle<K, V>;
        entry: SheetLooseEntryRows<K, V, P, F>;
        group: SheetGroupValue<P, F, GC>;
        columns: SheetColumnSpec<SheetLineOf<P, F>>;
    } & SheetCommon<SheetLineOf<P, F>, P, C, GC>
      & Omit<SheetEntriesOptions<P, F>, SheetRecordOwned | "group">,
): UIElement;
/**
 * `<Sheet record={orders} entry={{ key, rows: "ops", id: "id" }} group={Sheet.group(P, "lines", …)} columns={{ … }} />`
 * — one entry's rows, grouped: the entry's Array field holds the groups, and
 * `columns` are declared over their lines.
 */
export function SheetTag<K extends EastType, V extends StructType, A extends SheetArrayField<V>, F extends SheetLinesField<Extract<SheetElementOf<V, A>, StructType>>, C extends string = never, GC extends string = never>(
    props: {
        record: SheetRecordHandle<K, V>;
        entry: SheetEntryRows<K, V, A>;
        group: SheetGroupValue<Extract<SheetElementOf<V, A>, StructType>, F, GC>;
        columns: SheetColumnSpec<SheetLineOf<Extract<SheetElementOf<V, A>, StructType>, F>>;
    } & SheetCommon<SheetLineOf<Extract<SheetElementOf<V, A>, StructType>, F>, Extract<SheetElementOf<V, A>, StructType>, C, GC>
      & Omit<SheetGroupedOptions<Extract<SheetElementOf<V, A>, StructType>, F>, SheetRecordOwned | "group">,
): UIElement;
/**
 * `<Sheet record={plans} entry={{ key: week, rows: "rows", id: "id" }} columns={{ … }} />`
 * — one entry's rows: its Array field, in their own order, identified by `id`.
 */
export function SheetTag<K extends EastType, V extends StructType, A extends SheetArrayField<V>, C extends string = never>(
    props: {
        record: SheetRecordHandle<K, V>;
        entry: SheetEntryRows<K, V, A>;
        columns: SheetColumnSpec<Extract<SheetElementOf<V, A>, StructType>>;
    } & SheetCommon<Extract<SheetElementOf<V, A>, StructType>, never, C>
      & Omit<SheetOptions<Extract<SheetElementOf<V, A>, StructType>>, SheetRecordOwned>,
): UIElement;
/**
 * `<Sheet record={orders} group={Sheet.group(OrderType, "ops", …)} columns={{ … }} />`
 * — the record's entries are groups, in key order, and `columns` are declared
 * over their lines. Beside a `slice` whose `rows` source reads the record, the
 * groups are the source's, paged from it, the source's narrowing drawn over
 * them as the lens (#1345, #1349), and Save commits through `record` by key
 * (east-workspace#1622).
 */
export function SheetTag<K extends EastType, P extends StructType, F extends SheetLinesField<P>, C extends string = never, GC extends string = never>(
    props: {
        record: SheetRecordHandle<K, P>;
        window?: unknown;
        /**
         * The field of the record's groups that holds each one's key, for a record whose groups carry their own — a crew
         * keyed by staff id, each member's `staff` their key. A group the sheet adds shows its key there at once, and is
         * saved with it: where another Save takes the key first and the sheet gives the group another, the field follows.
         * A column over the field shows it and takes no edit, and `newGroup` need not give it. A group the record
         * holds already keeps what its field holds. The field is of the record's key type, and `rowKey` reads another: one
         * keyed by a field a person types takes `rowKey` alone.
         */
        keyField?: RecordKeyField<K, P>;
        /**
         * A group's key, built from the group: `(order) => order.ref` keys each order by the reference a person types.
         * A group the sheet adds goes under the key it builds at once, a field still empty read as empty, and a group
         * moves under another key as an edit changes what its key reads — in the step of the edit, which Undo takes
         * back with it. A key another group stands under refuses the edit, and the sheet says so. It builds a key of
         * the record's key type, and never reads the field `keyField` names. Never beside `newKey`.
         */
        rowKey?: KindKeyBuilder<P, K>;
        group: SheetGroupValue<P, F, GC>;
        columns: SheetColumnSpec<SheetLineOf<P, F>>;
    } & SheetCommon<SheetLineOf<P, F>, P, C, GC> & Omit<SheetGroupedOptions<P, F, K>, SheetRecordOwned | "group">,
): UIElement;
/**
 * `<Sheet record={jobs} columns={{ … }} />` — the record's entries are the
 * rows, in key order, each row's id its key's text; `window`
 * (`Data.bindPaged(record)`) reads a large record a window at a time. Beside
 * a `slice` whose `rows` source reads the record — `<Sheet slice={{ slice }}
 * record={jobs} columns={{ … }} />` — the rows are the source's, paged from it
 * in the record's order, the rail's narrowing drawn over them as the lens
 * (#1345, #1349), and Save commits through `record` by original primary key
 * (east-workspace#1622). Where the rows hold their own key in a field,
 * `keyField` names it, and a row the sheet adds holds its key there. Where
 * the app builds a row's key from the row, `rowKey` does, and a row stands under
 * the key it builds.
 */
export function SheetTag<K extends EastType, R extends StructType, C extends string = never>(
    props: {
        record: SheetRecordHandle<K, R>;
        window?: unknown;
        /**
         * The field of the record's rows that holds each one's key, for a record whose rows carry their own — a crew
         * keyed by staff id, each member's `staff` their key. A row the sheet adds shows its key there at once, and is
         * saved with it: where another Save takes the key first and the sheet gives the row another, the field follows.
         * A column over the field shows it and takes no edit, and `newRow` need not give it. A row the record
         * holds already keeps what its field holds. The field is of the record's key type, and `rowKey` reads another: one
         * keyed by a field a person types takes `rowKey` alone.
         */
        keyField?: RecordKeyField<K, R>;
        /**
         * A row's key, built from the row: `(rack) => rack.code` keys each rack by the code a person types. A row the
         * sheet adds goes under the key it builds at once, a cell still empty read as empty, and a row moves under
         * another key as an edit changes what its key reads — in the step of the edit, which Undo takes back with it.
         * A key another row stands under refuses the edit, and the sheet says so. It builds a key of the record's key
         * type, and never reads the field `keyField` names. Never beside `newKey`.
         */
        rowKey?: KindKeyBuilder<R, K>;
        columns: SheetColumnSpec<R>;
    } & SheetCommon<R, never, C> & Omit<SheetOptions<R, K>, SheetRecordOwned>,
): UIElement;
/**
 * `<Sheet data={entries} id="id" group={Sheet.group(P, "lines", …)} columns={{ … }} />`
 * — GROUPED rows with LOOSE rows between the groups (#846): `data` holds
 * `Sheet.Types.Entry(P, "lines")` entries, each a group or a row of the
 * line type; `columns` are declared over the line type.
 */
export function SheetTag<P extends StructType, F extends SheetLinesField<P>, C extends string = never, GC extends string = never>(
    props: {
        data: NoInfer<SubtypeExprOrValue<ArrayType<SheetEntryOf<P, F>>> | SheetBindHandle<SheetEntryOf<P, F>> | PagedSource<ArrayType<SheetEntryOf<P, F>>> | PagedSource<DictType<StringType, SheetEntryOf<P, F>>>>;
        columns: SheetColumnSpec<SheetLineOf<P, F>>;
    } & SheetCommon<SheetLineOf<P, F>, P, C, GC> & SheetEntriesOptions<P, F, GC>,
): UIElement;
/**
 * `<Sheet data={plans} id="id" group={Sheet.group(P, "lines", …)} columns={{ … }} />`
 * — GROUPED rows (#740): the rows are groups, `columns` are declared over
 * the line type the group's lines field holds.
 */
export function SheetTag<T extends SubtypeExprOrValue<ArrayType<StructType>>, F extends SheetLinesField<DataRowType<T>>, C extends string = never, GC extends string = never>(
    props: { data: T; columns: SheetColumnSpec<SheetLineOf<DataRowType<T>, F>> }
        & SheetCommon<SheetLineOf<DataRowType<T>, F>, DataRowType<T>, C, GC> & SheetGroupedOptions<DataRowType<T>, F, StringType, GC>,
): UIElement;
/** GROUPED rows over a whole-value bind handle of groups. */
export function SheetTag<P extends StructType, F extends SheetLinesField<P>, C extends string = never, GC extends string = never>(
    props: { data: SheetBindHandle<P>; columns: SheetColumnSpec<SheetLineOf<P, F>> }
        & SheetCommon<SheetLineOf<P, F>, P, C, GC> & SheetGroupedOptions<P, F, StringType, GC>,
): UIElement;
/** GROUPED rows over a paged source of groups. */
export function SheetTag<P extends StructType, F extends SheetLinesField<P>, C extends string = never, GC extends string = never>(
    props: { data: PagedSource<ArrayType<P>> | PagedSource<DictType<StringType, P>>; columns: SheetColumnSpec<SheetLineOf<P, F>> }
        & SheetCommon<SheetLineOf<P, F>, P, C, GC> & SheetGroupedOptions<P, F, StringType, GC>,
): UIElement;
/**
 * `<Sheet data={rows} id="id" columns={{ … }} />` — the host's rows, an
 * `Array<R>` value or expression. `columns` is typed as `SheetColumnSpec<R>`
 * (a mapped type over the row's fields), so a key that is not a data field,
 * or a column whose kind cannot sit on the field, is a type error.
 */
export function SheetTag<T extends SubtypeExprOrValue<ArrayType<StructType>>, C extends string = never>(
    props: { data: T; columns: SheetColumnSpec<DataRowType<T>> } & SheetCommon<DataRowType<T>, never, C> & SheetOptions<DataRowType<T>>,
): UIElement;
/** A whole-value bind handle — `data={jobs}` builds the same rows as `data={jobs.read()}`, and keeps the live reader `onUpdate` writes back through. */
export function SheetTag<R extends StructType, C extends string = never>(
    props: { data: SheetBindHandle<R>; columns: SheetColumnSpec<R> } & SheetCommon<R, never, C> & SheetOptions<R>,
): UIElement;
/** The PAGED arm — a windowed source of the same rows, positional or keyed; the row type rides structurally in its `page` signature. */
export function SheetTag<R extends StructType, C extends string = never>(
    props: { data: PagedSource<ArrayType<R>> | PagedSource<DictType<StringType, R>>; columns: SheetColumnSpec<R> } & SheetCommon<R, never, C> & SheetOptions<R>,
): UIElement;
/** Indexed record rows, in index order, with primary-key editing. */
export function SheetTag<K extends EastType, R extends StructType, P extends EastType, IK extends EastType, C extends string = never>(
    props: { data: OrderedRowSource<K, R, P, IK>; columns: SheetColumnSpec<R> } & SheetCommon<R, never, C> & SheetIndexedOptions<K, R>,
): UIElement;
/**
 * `<Sheet slice={{ slice }} group={Sheet.group(P, "lines", …)} columns={{ … }} />`
 * — the groups of the record the `rows` source of `slice` narrows (#1345),
 * paged from it in the record's order, each group's id its record key, the
 * source's narrowing drawn over them as the lens (#1349); `columns` are
 * declared over their lines. Handed no record, the sheet is read only: with
 * `record`, the record the source reads, it saves (the form above).
 */
export function SheetTag<K extends EastType, P extends StructType, F extends SheetLinesField<P>, C extends string = never, GC extends string = never>(
    props: {
        slice: RecordSlicesChromeOptions;
        group: SheetGroupValue<P, F, GC>;
        columns: SheetColumnSpec<SheetLineOf<P, F>>;
    } & SheetCommon<SheetLineOf<P, F>, P, C, GC> & Omit<SheetGroupedOptions<P, F, K>, "group" | "onApply" | "onUpdate">,
): UIElement;
/**
 * `<Sheet slice={{ slice }} columns={{ … }} />`
 * — the rows of the record the `rows` source of `slice` narrows (#1345), paged
 * from it in the record's order, each row's id its record key: `slice`'s rail
 * draws its narrowing over them as the lens (#1349). Handed no record, the
 * sheet is read only: with `record`, the record the source reads, it saves
 * (the form above).
 */
export function SheetTag<K extends EastType, R extends StructType, C extends string = never>(
    props: { slice: RecordSlicesChromeOptions; columns: SheetColumnSpec<R> } & SheetCommon<R, never, C> & Omit<SheetOptions<R, K>, "onApply" | "onUpdate">,
): UIElement;
export function SheetTag(props: { columns: unknown }): UIElement {
    return SheetComponent.Root(createSheetPayload(props as { columns: unknown } & { [prop: string]: unknown }));
}

/** The type of `<Sheet>` as a tag: every form its props take. */
export type SheetTagType = typeof SheetTag;
