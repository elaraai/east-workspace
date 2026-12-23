/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `<Allocation>` (#1371, `Builder Interfaces Spec.md` §6, `Allocation Spec.md`):
 * a day's requests booked into timed lane slots, and each booking allocated to
 * resources with room and time for its hold, over the app's own records, in the
 * renderer's BuilderFrame. It writes the app's bookings through the booking kind's roles
 * (`Schedule.events`), reads its lanes and its resources (`Schedule.resources`)
 * and what it books from (`Allocation.requests`), and publishes the app's days,
 * or its weeks (`Schedule.periods`, #1550). It stores nothing in a shape of its own.
 *
 * The tag validates, builds the lanes, the resources and the requests from
 * their accessors, and assembles the closed payload; it composes no East UI
 * component and emits no layout, session or gesture program. The app's booking row
 * type `R` crosses the payload as beast2 bytes, as Schedule's kinds' rows do:
 * the app's `check` over bytes at `CheckContext(R)` — or, over a reference
 * record the slice's `reference` source reads (#1551), `CheckContext(R, P)`,
 * its rows crossing as bytes beside their type — and its columns over bytes
 * at `R`. The fit's and the optimiser's bindings are checked against their
 * request and answer, neither of which carries a row (east-workspace#1622,
 * #1624). The renderer compiles the Allocation's functions over `R`, the booking
 * kind's `rowType`, and calls the fit, the app's `e3.function`, by name: it
 * computes no fit of its own.
 *
 * @packageDocumentation
 */

import {
    ArrayType, BlobType, BooleanType, DateTimeType, DictType, East, Expr, FloatType, FunctionType, NullType, OptionType, StringType, StructType, VariantType,
    isTypeEqual, none, printType, some, variant,
    type EastType, type ExprType, type SubtypeExprOrValue, type ValueTypeOf,
} from "@elaraai/east";
import { EastUI, StatusTokenType, TimeStepType, type UIElement } from "@elaraai/east-ui";
import { RecordSlicesChromeType, RowSourceType, type RecordSlicesChromeOptions } from "@elaraai/east-ui/internal";
import { FuncBindingType } from "../bind/func.js";
import { scheduleCheck } from "../schedule/index.js";
import type { ScheduleEventKind } from "../schedule/events.js";
import type { SchedulePeriods } from "../schedule/periods.js";
import { SCHEDULE_REFERENCE, ScheduleReferenceType, referenceCheckRefusal, referenceRowType, scheduleReference } from "../schedule/reference.js";
import { SCHEDULE_DEF, type ScheduleResourceKind } from "../schedule/resources.js";
import { ScheduleAllocationKindType, ScheduleAllocationNewBookingType, SchedulePeriodsKindType } from "../schedule/types.js";
import { optimiseBinding, type OptimiseHandle } from "../utils/optimise.js";
import { recordSources } from "../utils/record-sources.js";
import { ToolbarItemsType, toolbarItemsOf, type ToolbarItemDeclaration } from "../utils/toolbar-items.js";
import { firstView, viewsProp, type ViewsProp } from "../utils/views.js";
import {
    allocationRequests, allocationRequestsOf, allocationInitial, allocationLanesOf, allocationResourcesOf, isAllocationRequests, type AllocationRequests,
} from "./adapters.js";
import {
    allocationAnswer, allocationCandidates, allocationCheck, allocationFit, allocationLoads, allocationLookahead, allocationSlots,
} from "./functions.js";
import * as T from "./types.js";

// ============================================================================
// The payload
// ============================================================================

/**
 * A declared library tab.
 *
 * @property requests - Requests: overdue, ready, removed from the plan, booked
 * @property resources - Resources: free, loading and busy today
 */
export const AllocationLibraryTabType = VariantType({ requests: NullType, resources: NullType });

/** Type representing {@link AllocationLibraryTabType}. */
export type AllocationLibraryTabType = typeof AllocationLibraryTabType;

/**
 * One of the app's booking fields shown as a Table column and an inspector row.
 *
 * @property key - Its key
 * @property label - Its heading (`Spec`)
 * @property text - Its text, from the booking's row as bytes at the row type
 * @property tone - Its tone, from the row as bytes; `none` for plain text
 * @property table - Whether the Table shows it; the inspector always does
 */
export const AllocationColumnType = StructType({
    key: StringType, label: StringType, text: FunctionType([BlobType], StringType),
    tone: OptionType(FunctionType([BlobType], OptionType(StatusTokenType))), table: BooleanType,
});

/** Type representing {@link AllocationColumnType}. */
export type AllocationColumnType = typeof AllocationColumnType;

/**
 * One of the board's nouns, resolved: as a heading writes it, its plural, and its article.
 *
 * @property one - The singular, as a heading writes it (`Bay`)
 * @property other - The plural (`Bays`)
 * @property article - `a` or `an`, before the singular in running text
 */
export const AllocationNounType = StructType({ one: StringType, other: StringType, article: StringType });

/** Type representing {@link AllocationNounType}. */
export type AllocationNounType = typeof AllocationNounType;

/**
 * The board's nouns, the app's, everywhere the board writes them (D12).
 *
 * @property lane - A lane (`Lane`)
 * @property request - What the board books from (`Request`)
 * @property resource - A resource (`Resource`)
 * @property quantity - The quantity's heading word (`QTY`)
 * @property booking - What the board books (`Booking`) (#1516)
 * @property reservation - A slot held with nothing booked in it (`Reservation`)
 * @property reserved - What a slot held with nothing booked in it is (`Reserved`)
 * @property priorJob - The Timeline's legend's job before the day (`Prior job`)
 * @property nextJob - Its job after the day (`Next job`)
 * @property hold - How long a resource holds what it is given (`Hold`)
 * @property groups - The Library's groups: its requests by where they stand, its resources by their day
 */
export const AllocationLabelsType = StructType({
    lane: AllocationNounType, request: AllocationNounType, resource: AllocationNounType, quantity: StringType,
    booking: AllocationNounType, reservation: AllocationNounType, reserved: StringType, priorJob: StringType, nextJob: StringType, hold: StringType,
    groups: StructType({ overdue: StringType, ready: StringType, removed: StringType, allocated: StringType, free: StringType, loading: StringType, busy: StringType }),
});

/** Type representing {@link AllocationLabelsType}. */
export type AllocationLabelsType = typeof AllocationLabelsType;

/**
 * One of the Table's time bands: it runs from its hour to the next band's, the last to midnight.
 *
 * @property from - Its first hour of the day, `0 ≤ from < 24` (a fraction is minutes: `7.5` is 07:30)
 * @property label - Its heading; `none`, its hours (`06:00–12:00`)
 */
export const AllocationBandType = StructType({ from: FloatType, label: OptionType(StringType) });

/** Type representing {@link AllocationBandType}. */
export type AllocationBandType = typeof AllocationBandType;

/**
 * The Table's options.
 *
 * @property bands - Its time bands, the first from 00:00, each later than the one before
 */
export const AllocationTableOptionsType = StructType({ bands: ArrayType(AllocationBandType) });

/** Type representing {@link AllocationTableOptionsType}. */
export type AllocationTableOptionsType = typeof AllocationTableOptionsType;

/**
 * The board's settings.
 *
 * @property layout - The first layout
 * @property views - The layouts the board offers; empty, every one
 * @property date - The first day; today when `none`
 * @property horizon - The Timeline's resource axis around the day
 * @property title - The summary's heading
 * @property readOnly - No edits; a published day is always read-only
 * @property autosave - Whether the board's Autosave begins on
 * @property weekStart - The day a week starts on, where the board publishes a week at a time (#1550)
 * @property searchRecords - Whether the toolbar holds Search Records (#1885)
 */
export const AllocationSettingsType = StructType({
    layout: T.AllocationLayoutType, views: ArrayType(T.AllocationLayoutType), date: OptionType(DateTimeType), horizon: StructType({ before: TimeStepType, after: TimeStepType }),
    title: StringType, readOnly: BooleanType, autosave: BooleanType, weekStart: VariantType({ monday: NullType, sunday: NullType }), searchRecords: BooleanType,
});

/** Type representing {@link AllocationSettingsType}. */
export type AllocationSettingsType = typeof AllocationSettingsType;

/**
 * The closed renderer payload (`Builder Interfaces Spec.md` §6). BuilderFrame
 * is internal to the renderer.
 *
 * @property booking - The booking kind: the app's bookings read and written through their roles, over bytes at the row type — its `unit` the quantity's, its `values` the fields no role maps
 * @property lanes - Every lane, in order, from the lanes' resource kind's accessors
 * @property every - The slot spacing
 * @property resources - Every resource, from the resources' kind's accessors: the calculation scope, whatever the slice shows
 * @property requests - Every request the day may book, from `Allocation.requests`' accessors
 * @property initial - A new booking's own fields, by its request's key, as bytes at the booking kind's `values`: what its `create` takes; `none`, their types' defaults
 * @property periods - The app's days: their status, and Publish; `none`, no status chip and no Publish
 * @property narrowed - Each narrowed source's keys, paged through its part of `slice`: the lanes, the resources and the requests that show
 * @property fit - The app's fit, by its `e3.function`'s name
 * @property optimise - The app's optimiser, by its `e3.function`'s name: what the Elara eye calls over the day in view, its result one edit of the session; `none`, no eye (#1409)
 * @property check - The app's issues, from a `CheckContext(R)` as bytes — or, with `reference`, a `CheckContext(R, P)`
 * @property reference - The reference record the app's check reads (#1551): its rows in a window, through the slice's `reference` source, as bytes beside their type; `none` without one
 * @property columns - The app's booking fields as columns and inspector rows
 * @property rules - The built-in rules
 * @property toolbarItems - The app's own items in its toolbar (east-workspace#1844), in the order given; none, the board's own alone
 * @property library - The library's tabs, in order
 * @property inspector - Whether the inspector pane shows: the booking kind's own `inspector`, or its form over `fields`, draws in it
 * @property slice - The narrowing's chrome: a Slice over the bookings', the lanes', the resources' and the requests' records, one rail
 * @property settings - The board's settings
 * @property id - Storage keys and drag-source ids
 * @property labels - The board's nouns
 * @property table - The Table's options
 */
export const AllocationPayloadType = StructType({
    booking: ScheduleAllocationKindType,
    lanes: ArrayType(T.AllocationLaneType),
    every: TimeStepType,
    resources: ArrayType(T.AllocationResourceType),
    requests: ArrayType(T.AllocationRequestType),
    initial: FunctionType([StringType], OptionType(BlobType)),
    periods: OptionType(SchedulePeriodsKindType),
    narrowed: StructType({
        lanes: OptionType(RowSourceType(ArrayType(StringType))), resources: OptionType(RowSourceType(ArrayType(StringType))),
        requests: OptionType(RowSourceType(ArrayType(StringType))),
    }),
    fit: FuncBindingType,
    optimise: OptionType(FuncBindingType),
    check: OptionType(FunctionType([BlobType], ArrayType(T.AllocationIssueType))),
    reference: OptionType(ScheduleReferenceType),
    columns: ArrayType(AllocationColumnType),
    rules: T.AllocationRulesType,
    toolbarItems: ToolbarItemsType,
    library: ArrayType(AllocationLibraryTabType),
    inspector: BooleanType,
    slice: OptionType(RecordSlicesChromeType),
    settings: AllocationSettingsType,
    id: OptionType(StringType),
    labels: AllocationLabelsType,
    table: AllocationTableOptionsType,
});

/** Type representing {@link AllocationPayloadType}. */
export type AllocationPayloadType = typeof AllocationPayloadType;

/** Carrier registered by e3-ui-components. */
export const AllocationComponent = EastUI.component("Allocation", AllocationPayloadType, { optional: true });

// ============================================================================
// The props
// ============================================================================

/**
 * One of the board's nouns: the singular as a heading writes it (`Bay`), or with
 * its plural and article when they aren't regular. The plural defaults to the
 * singular and `s`; the article to `an` before a vowel letter, else `a`.
 */
export type AllocationNoun = string | { one: string; other?: string; article?: "a" | "an" };

/** A library tab declaration. Omit the library to omit its pane. */
export type AllocationLibraryDeclaration = { readonly kind: "requests" | "resources" };

/**
 * One of the app's booking fields shown as a column.
 *
 * @typeParam R - The app's booking row type
 */
export interface AllocationColumn<R extends EastType> {
    /** Its key, unique among the columns. */
    key: string;
    /** Its heading. */
    label: string;
    /** Its text from the booking's row. */
    text: (row: ExprType<R>) => SubtypeExprOrValue<StringType>;
    /** Its tone from the row: `some(variant("warning", null))` draws it in warning text. */
    tone?: (row: ExprType<R>) => SubtypeExprOrValue<OptionType<typeof StatusTokenType>>;
    /** Whether the Table shows it; `false` shows it in the inspector only. True by default. */
    table?: boolean;
}

/**
 * The `<Allocation>` props (§6.1).
 *
 * @typeParam R - The app's booking row type: the booking kind's row
 * @typeParam P - The row type of the reference record the app's `check` reads (#1551), the slice's `reference` source's; none without one
 */
export interface AllocationProps<R extends EastType = EastType, P extends EastType = never> {
    /**
     * Exactly one event kind, the bookings, an instant kind: `{ booking: Schedule.events(Record.bind(bookings), { at, resource, request,
     * quantity, allocations, hold, kind? }) }`. Its record may be keyed by any type: a String key the board makes up, an Integer
     * one it counts on, and any other the kind's `rowKey` or `newKey` makes.
     */
    events: Readonly<Record<string, ScheduleEventKind<EastType, R>>>;
    /**
     * The lanes' kind, under the slot the booking kind's `resource.of` names, and the resources' kind, under the slot its `allocations.of`
     * names — `{ bays: Schedule.resources(rows, { name, icon, label, offset? }), kilns: Schedule.resources(rows, { name, icon,
     * label, min, max, … }) }` — each read whole and keyed by String. Fits, checks and totals read every one.
     */
    resources: Readonly<Record<string, ScheduleResourceKind<EastType, EastType>>>;
    /** Every request the day may book: `Allocation.requests(rows, { label, quantity, hold, … })` over the app's rows. */
    requests: AllocationRequests;
    /**
     * What the board publishes (#1550): the app's days, `Schedule.periods(Record.bind(days), { every: "day", status })`, Publish
     * writing the day in view's row; or its weeks, `{ every: "week", … }`, each keyed by its first day as `week` says, Publish
     * writing the week holding the day in view and every day of a published week read-only. Omitted, no Publish.
     */
    periods?: SchedulePeriods;
    /**
     * The fit (east-workspace#1624): `Func.bind` of the app's `e3.function` from `Allocation.Types.FitRequest()` — the plan
     * day, the question and the page's scope, no row — to `Allocation.Types.FitResult()`; over bookings keyed by other than
     * String, each made over their key type, `{ key: IntegerType }` (east-workspace#1709), so a booking is named by its own key.
     * The function reads the day's bookings through the bookings' record's indexes, and the requests and the resources from the
     * app's own records; it lists in its `drafts` each record it reads that the board edits — the bookings', and the periods' —
     * and reads them with the board's unsaved edits laid over them. `Allocation.candidates()`, `answer()` and `lookahead()`
     * are the ready-made parts, over what the function read (`Allocation.Types.FitContext()`), made over the same key type.
     * A resource, a booking or a request the answer does not name has no verdict. The board has no fit of its own, and checks
     * the handle at build, naming what it asks and answers.
     */
    fit: OptimiseHandle;
    /**
     * The app's optimiser (#1409, east-workspace#1622): `Func.bind` of its `e3.function` from `Allocation.Types.OptimiseRequest` —
     * the day in view, the run's number and the rail's narrowing, no row — to `Allocation.Types.OptimiseResult(D)`, a patch of the
     * bookings' record `D`. The function reads the day's bookings through the record's indexes, and the requests and the resources from
     * the app's own records; it lists in its `drafts` each record it reads that the board edits — the bookings', and the periods'
     * where it publishes them — and reads them with the board's unsaved edits laid over them. The Elara eye in the toolbar calls
     * it once per run; its answer lands in the session as one edit, which one Undo reverts and Save commits with everything
     * else. Omitted, no eye. The board checks the handle at build, naming what it asks and answers.
     */
    optimise?: OptimiseHandle;
    /**
     * Items of the app's own in the toolbar (east-workspace#1844), each declared with `Toolbar.button`,
     * `Toolbar.segment` or `Toolbar.component` under a key of its own: the option every builder takes. A start item
     * leads the row, before the rail and the board's own items; an end item stands after them, before the Elara eye
     * and the history — the board's own Publish, which follows the history, stays last; items at one end keep the
     * order given. Each is drawn with the board's own parts and folds with them — a button to its icon, a segmented
     * choice to a menu chip — after every step of the board's own, unless it gives a `rank`. Where the row still does
     * not fit, the buttons and the choices gather in one More menu before the history, whose lines do what the controls
     * do, and return to the row as it widens; a phone's row holds them in More. Left out, the toolbar is the board's own.
     */
    toolbarItems?: readonly ToolbarItemDeclaration[];
    /**
     * The app's issues, after the built-in ones wherever issues show: an East function from `Allocation.Types.CheckContext(R)` to
     * `Array<Allocation.Types.Issue>` — or, beside the slice's `reference` source (#1551), from `Allocation.Types.CheckContext(R, P)`,
     * `P` the reference record's row type, which holds as `reference` the record's rows overlapping the day, by key: a delivery
     * schedule the bookings carry out, which the check holds the day to. A slice with a `reference` source takes a check over it, and
     * one without takes none over one.
     */
    check?: SubtypeExprOrValue<FunctionType<[T.AllocationCheckContextType<R>], ArrayType<T.AllocationIssueType>>>
        | SubtypeExprOrValue<FunctionType<[T.AllocationReferenceCheckContextType<R, P>], ArrayType<T.AllocationIssueType>>>;
    /** The app's booking fields as Table columns (after Quantity) and inspector rows, over the booking's row. */
    columns?: readonly AllocationColumn<R>[];
    /** The slot spacing for every lane; an hour by default. */
    every?: SubtypeExprOrValue<TimeStepType>;
    /**
     * The narrowing: one `Slice.bindRecords`, a source per record it narrows — the booking kind's slot (its interval index from `at`
     * to `at`, its `range` `"at"`, which the board's navigation writes; the kind given `entries`), the lanes' slot, the resources'
     * slot and `requests` — one rail in both layouts. Each source narrows every place its rows appear, the Library's tabs
     * included. Fits, checks and totals still read every lane, resource and request, and every booking of the day. Beside them,
     * `reference` (#1551): a record the app's `check` reads, through an interval index led by no field, with a `range` —
     * `reference: { source: Data.bindPaged(deliveries, { indexes: ["deliveries_by_time"] }), range: "start" }`, the field the
     * board reads it over. The navigation writes the day into it as into the bookings' source, and the check is given its rows
     * overlapping the day in view, every one whatever choice its source holds. It narrows nothing: the rail offers none of its
     * fields, and nothing draws its rows.
     */
    slice?: RecordSlicesChromeOptions;
    /** The built-in rules: whether `Allocation.fit` and `Allocation.check` warn under min (true). */
    rules?: { under?: SubtypeExprOrValue<BooleanType> };
    /** The library's tabs, in order: `Allocation.library.requests()`, `Allocation.library.resources()`. Omitted, no start pane. */
    library?: readonly AllocationLibraryDeclaration[];
    /** Shows the inspector pane: the booking kind's own `inspector`, or its form over `fields`, draws in it. */
    inspector?: boolean;
    /** The first view, then persisted under `id`. Today's date by default. */
    view?: { layout?: "timeline" | "table"; date?: SubtypeExprOrValue<DateTimeType> };
    /**
     * The layouts this instance offers: literal tags (`["table"]`), `Allocation.Types.Layout` values, or an expression of an array of
     * them, which a page's state can choose as it runs. Omitted, or empty as the page runs, both. One left, no switch shows, in any
     * form of the toolbar; a layout left out is never drawn, so a viewer's kept view of it opens on the first offered.
     */
    views?: ViewsProp<typeof T.AllocationLayoutType, "timeline" | "table">;
    /** The Timeline's resource axis around the day; 3 days before and 10 after by default. */
    horizon?: { before?: SubtypeExprOrValue<TimeStepType>; after?: SubtypeExprOrValue<TimeStepType> };
    /** The summary's heading; `Allocation` by default. */
    title?: string;
    /** No edits; a published day is always read-only. */
    readOnly?: SubtypeExprOrValue<BooleanType>;
    /**
     * Whether Autosave — the switch in Save's menu — begins on; off by default. On, the board's changes are saved by
     * themselves a pause after the viewer's last act: never an optimiser's result, an Undo or a Redo, which wait for a
     * press of Save. A literal, or an expression data drives. The viewer's own choice, once made, is kept in their
     * browser for the data set and the board, and stands over it.
     */
    autosave?: SubtypeExprOrValue<BooleanType>;
    /**
     * Whether the toolbar holds Search Records, the box that finds a booking by its key; on by default (#1885). Off, no box is
     * drawn at any width, a phone's included, and nothing of the search is read or asked of e3: every other item of the
     * toolbar stands where it stands on a board with no bookings to search. A literal, or an expression data drives.
     */
    searchRecords?: SubtypeExprOrValue<BooleanType>;
    /** Where a week starts, for a board publishing a week at a time (`periods` every `"week"`); Monday by default. */
    week?: { start?: "monday" | "sunday" };
    /** Storage keys and drag-source ids, when a surface holds two boards. */
    id?: string;
    /**
     * The board's nouns, everywhere it writes them: `{ lane: "Bay", request: "Load", resource: "Kiln" }`. Lane, Request and
     * Resource by default; `quantity` is the quantity's heading word, `QTY` by default. Running text writes a noun in lower
     * case unless it is written in capitals.
     */
    labels?: {
        lane?: AllocationNoun; request?: AllocationNoun; resource?: AllocationNoun; quantity?: string;
        /** What the board books, `Booking` by default (#1516). */
        booking?: AllocationNoun;
        /** A slot held with nothing booked in it, `Reservation` by default. */
        reservation?: AllocationNoun;
        /** What such a slot is, `Reserved` by default. */
        reserved?: string;
        /** The Timeline's legend's job before the day and after it: `Prior job`, `Next job` by default. */
        priorJob?: string; nextJob?: string;
        /** How long a resource holds what it is given, `Hold` by default. */
        hold?: string;
        /** The Library's groups; each keeps its place and its look whatever it is called. */
        groups?: { overdue?: string; ready?: string; removed?: string; allocated?: string; free?: string; loading?: string; busy?: string };
    };
    /**
     * The Table's time bands: each runs from its hour to the next band's, the last to midnight — `[{ from: 0, label: "Night" },
     * { from: 6, label: "Day" }, { from: 18 }]`. The first is from 0; each later than the one before; a band's heading is its
     * hours unless labelled. Four by default: 00–06 · 06–12 · 12–18 · 18–24.
     */
    table?: { bands?: readonly { from: number; label?: string }[] };
}

/** The booking kind, as the refusals write it. */
const BOOKINGS = "events={{ booking: Schedule.events(Record.bind(bookings), { at, resource, request, quantity, allocations, hold }) }}";

/** The requests' declaration, as the refusals write it. */
const REQUESTS = "Allocation.requests(rows, { label, quantity, hold, … })";

/** The props §2 removed, each refused by name with the form that replaces it (B4). */
const REMOVED: readonly (readonly [string, string])[] = [
    ["arrivals", `\`arrivals\` is \`requests\` now — what the board books from: requests={${REQUESTS}}`],
    ["days", `\`days\` is gone — the Allocation writes the app's own bookings, ${BOOKINGS}, and publishes the app's own days, ` +
        "periods={Schedule.periods(Record.bind(days), { every: \"day\", status })}"],
    ["window", "`window` is gone — the Allocation reads a day's bookings through the booking kind's source of its slice, an interval index from `at` to `at`: " +
        "slice={{ slice: Slice.bindRecords(key, { booking: { source: Data.bindPaged(bookings, { indexes: [\"by_time\"] }), range: \"at\" } }) }}, the kind given " +
        "`entries`; or the record whole"],
    ["lanes", "`lanes` moves to `resources`: resources={{ <lanes>: Schedule.resources(rows, { name, icon, label, offset }), … }}, under the slot " +
        "the booking kind's `resource.of` names — Allocation.lanes is gone"],
    ["publish", "`publish` is gone — Publish is the app's own days, periods={Schedule.periods(Record.bind(days), { every: \"day\", status })}; " +
        "leave `periods` out for no Publish"],
    ["quantity", "`quantity` is gone — the unit is the booking kind's `quantity` role's: Schedule.events(record, { …, quantity: { field, unit: \"m³\" } })"],
];

/** A noun, resolved: its plural the singular and `s`, its article `an` before a vowel letter, unless given. */
function nounOf(input: AllocationNoun | undefined, fallback: string, prop: string): ValueTypeOf<typeof AllocationNounType> {
    const given = input === undefined ? { one: fallback } : typeof input === "string" ? { one: input } : input;
    if (given.one.trim() === "") throw new Error(`Allocation: \`labels.${prop}\` must not be empty`);
    return { one: given.one, other: given.other ?? `${given.one}s`, article: given.article ?? (/^[aeiou]/i.test(given.one) ? "an" : "a") };
}

/**
 * The board's nouns, resolved (D12): each the app's, or Lane, Request and
 * Resource, with its plural and article; the quantity's heading `QTY`.
 *
 * @param labels - The `labels` prop, if given
 * @returns The nouns, as the payload carries them
 * @throws {Error} For `labels.event`, which is gone, and `labels.arrival`, both naming `labels.request`; for `labels.bin`, naming
 *   `labels.booking`; and for a noun that is empty
 * @internal
 */
export function allocationLabels(labels: AllocationProps["labels"]): ValueTypeOf<typeof AllocationLabelsType> {
    if (labels !== undefined && (labels as Readonly<Record<string, unknown>>)["event"] !== undefined) {
        throw new Error("Allocation: `labels.event` is gone — the board's noun for what it books is `labels.request`, \"Request\" by default");
    }
    for (const [old, now] of [["arrival", "request"], ["bin", "booking"]] as const) {
        if (labels !== undefined && (labels as Readonly<Record<string, unknown>>)[old] !== undefined) {
            throw new Error(`Allocation: \`labels.${old}\` is \`labels.${now}\` now`);
        }
    }
    return {
        lane: nounOf(labels?.lane, "Lane", "lane"), request: nounOf(labels?.request, "Request", "request"),
        resource: nounOf(labels?.resource, "Resource", "resource"), quantity: labels?.quantity ?? "QTY",
        booking: nounOf(labels?.booking, "Booking", "booking"), reservation: nounOf(labels?.reservation, "Reservation", "reservation"), reserved: labels?.reserved ?? "Reserved",
        priorJob: labels?.priorJob ?? "Prior job", nextJob: labels?.nextJob ?? "Next job", hold: labels?.hold ?? "Hold",
        groups: {
            overdue: labels?.groups?.overdue ?? "Overdue", ready: labels?.groups?.ready ?? "Ready around now", removed: labels?.groups?.removed ?? "Removed from plan",
            allocated: labels?.groups?.allocated ?? "Allocated", free: labels?.groups?.free ?? "Free today", loading: labels?.groups?.loading ?? "Loading today", busy: labels?.groups?.busy ?? "Busy today",
        },
    };
}

/**
 * The Table's bands, checked: from 00:00, increasing, inside the day; four by
 * default.
 *
 * @param bands - `table.bands`, if given
 * @returns The bands, as the payload carries them
 * @throws {Error} When there is none, the first is not from 0, one does not start after the one before, or one starts outside the day
 * @internal
 */
export function allocationBands(bands: readonly { from: number; label?: string }[] | undefined): ValueTypeOf<typeof AllocationBandType>[] {
    const given = bands ?? [{ from: 0 }, { from: 6 }, { from: 12 }, { from: 18 }];
    if (given.length === 0) throw new Error("Allocation: `table.bands` needs at least one band, from 0");
    given.forEach((band, i) => {
        if (!Number.isFinite(band.from) || band.from < 0 || band.from >= 24) throw new Error(`Allocation: \`table.bands\`' band ${i + 1} starts at ${band.from}: a band starts within the day, 0 to under 24`);
        if (i === 0 && band.from !== 0) throw new Error("Allocation: `table.bands`' first band starts at 0, so every slot of the day is in one");
        if (i > 0 && band.from <= given[i - 1]!.from) throw new Error(`Allocation: \`table.bands\` start in order: band ${i + 1} starts at ${band.from}, not after ${given[i - 1]!.from}`);
    });
    return given.map(band => ({ from: band.from, label: band.label === undefined ? none : some(band.label) }));
}

/**
 * An app's function over a request of the booking row type, checked, then wrapped
 * so the request crosses as bytes.
 *
 * @param fn - The app's function
 * @param asks - The request type over the booking row type
 * @param answers - What it answers
 * @param refusal - What a function of another type is refused with, naming the prop
 * @returns The function over bytes
 * @throws {Error} With `refusal` when the function asks or answers another type
 */
function overBytes<O extends EastType>(fn: unknown, asks: EastType, answers: O, refusal: string): ExprType<FunctionType<[BlobType], O>> {
    const author = East.value(fn as SubtypeExprOrValue<FunctionType>) as ExprType<FunctionType>;
    const type = Expr.type(author as unknown as Expr) as EastType;
    if (type.type !== "Function" || type.inputs.length !== 1 || !isTypeEqual(type.inputs[0]!, asks) || !isTypeEqual(type.output, answers)) {
        throw new Error(refusal);
    }
    return East.function([BlobType], answers as EastType, ($, bytes) => {
        const call = $.const(author as unknown as ExprType<FunctionType<[EastType], EastType>>);
        return call(bytes.decodeBeast(asks, "v2"));
    }) as unknown as ExprType<FunctionType<[BlobType], O>>;
}

/**
 * The fit's binding, checked (east-workspace#1624): `Func.bind` of an `e3.function` from `Allocation.Types.FitRequest()` to
 * `Allocation.Types.FitResult()` — each made over the bookings' key type (east-workspace#1709), which names a booking by its own key
 * — which lists in its `drafts` each record it reads that the board edits: the optimiser's check (`utils/optimise.ts`), in
 * the fit's words.
 *
 * @param fit - What the app passed as `fit`
 * @param key - The bookings' record's key type
 * @param edits - The records the board edits, each by its name in the deployed package ({@link allocationEdits})
 * @returns The binding's descriptor, which names the function; evaluated, it fails where the function reads a record the
 *   board edits and does not list it in `drafts`
 * @throws {Error} When it is not a `Func.bind` handle, or its function asks or answers another type — a booking named by a key
 *   of another type than the bookings' among them — naming it
 * @internal
 */
export function allocationFitBinding(fit: unknown, key: EastType, edits: readonly ExprType<StringType>[]): ExprType<typeof FuncBindingType> {
    // A fit over bookings keyed by other than String names their key type, which a refusal names.
    const text = key.type === "String";
    const keyed = text ? "" : "{ key: K }";
    const of = text ? "" : `, K the bookings' key type ${printType(key)}`;
    return optimiseBinding(fit, {
        builder: "Allocation",
        prop: {
            name: "fit", asked: "the question and the page's scope", answers: "a verdict for each resource, booking or request the function considered",
            unseen: "answer around",
        },
        request: T.AllocationFitRequestTypeFor({ key }), result: T.AllocationFitResultTypeFor({ key }),
        signature: `from Allocation.Types.FitRequest(${keyed}) to Allocation.Types.FitResult(${keyed})${of}`,
        names: { request: `Allocation.Types.FitRequest(${keyed})${of}`, result: `Allocation.Types.FitResult(${keyed})${of}` },
        edits,
    });
}

/**
 * The records the board edits, each by its name in the deployed package: the bookings', and the periods' where it publishes —
 * what a function it asks, its fit or its optimiser, lists in `drafts` where it reads one.
 *
 * @param kind - The booking kind
 * @param periods - What it publishes, where it publishes
 * @returns The records' names
 * @internal
 */
export function allocationEdits(kind: ScheduleEventKind<EastType, EastType>, periods: SchedulePeriods | undefined): readonly ExprType<StringType>[] {
    return [kind.record, ...(periods === undefined ? [] : [periods.record])];
}

/**
 * The Allocation's `optimise` binding, checked (#1409, east-workspace#1622): `Func.bind` of an `e3.function` from
 * `Allocation.Types.OptimiseRequest` to `Allocation.Types.OptimiseResult(D)` over the bookings' record, which lists in its
 * `drafts` each record it reads that the board edits.
 *
 * @param optimise - What the app passed as `optimise`
 * @param bookings - The bookings' record type, `DictType(K, R)`
 * @param edits - The records the board edits, each by its name in the deployed package ({@link allocationEdits})
 * @returns The binding's descriptor, which names the function; evaluated, it fails where the function reads a record the
 *   board edits and does not list it in `drafts`
 * @throws {Error} When it is not a `Func.bind` handle, or its function asks or answers another type, naming it
 * @internal
 */
export function allocationOptimiseBinding(optimise: unknown, bookings: DictType<EastType, EastType>, edits: readonly ExprType<StringType>[]): ExprType<typeof FuncBindingType> {
    const given = printType(bookings);
    return optimiseBinding(optimise, {
        builder: "Allocation", request: T.AllocationOptimiseRequestType, result: T.AllocationOptimiseResultTypeFor(bookings),
        signature: `from Allocation.Types.OptimiseRequest to Allocation.Types.OptimiseResult(D), D the bookings' record type — here ${given}`,
        names: { request: "Allocation.Types.OptimiseRequest", result: `Allocation.Types.OptimiseResult(${given})` },
        edits,
    });
}

/**
 * Validates the declarations and assembles the Allocation's interface. View
 * and interaction behaviour belong to the renderer, not this factory.
 *
 * @typeParam R - The app's booking row type
 * @typeParam P - The reference record's row type, if the slice has one
 * @param props - The board's props
 * @returns The closed payload
 * @throws {Error} Naming the change to make (B4): a removed prop — `arrivals`, `days`, `window`, `lanes`, `publish`, `quantity`,
 *   `resources` as values, `inspector={{ bin }}`, `labels.event`, `labels.arrival` or `labels.bin`; `events` holding other than one kind; a booking kind with
 *   no lane (`resource`) or no `allocations`, or whose slot, lanes' slot or resources' slot names a source of the slice twice;
 *   `resources` holding other than the lanes' kind and the resources' kind, one read a window at a time, resources keyed
 *   by anything but String, or a resources kind with no `min` or `max`; `requests` that is not `Allocation.requests`, and
 *   its `values` returning another struct than the booking kind's own fields; `periods` that is not `Schedule.periods`; a
 *   `fit` that is not `Func.bind` of a function from `FitRequest()` to `FitResult()` over the bookings' key type, naming what it
 *   asks and answers (east-workspace#1624, #1709); an `optimise` that is not `Func.bind` of a function from `OptimiseRequest` to `OptimiseResult(D)` over the bookings'
 *   record, naming what it asks and answers (#1409, east-workspace#1622); `toolbarItems` that is no list of declared items, or that holds an item with an empty key or two with one key (east-workspace#1844); a `views` that lists nothing, names no layout, or leaves out `view.layout`; a `check` of another type; a library tab or a column key listed twice; a label that is empty; the Table's
 *   bands not starting at 0 and rising within the day; a bookings', lanes' or resources' slot named `reference`, and a `check` that
 *   does not go with the slice's reference record (#1551) — a `reference` source and no check, a check over a reference the
 *   slice holds none of, one over the bookings alone beside one, or one over another reference row type; and as `Schedule`'s checks, the booking kind's build
 *   (`buildAllocation`) and the slice's (`recordSources`) do
 * @internal
 */
export function createAllocationPayload<R extends EastType, P extends EastType = never>(props: AllocationProps<R, P>): ExprType<typeof AllocationPayloadType> {
    const given = props as unknown as Readonly<Record<string, unknown>>;
    for (const [prop, refusal] of REMOVED) {
        if (given[prop] !== undefined) throw new Error(`Allocation: ${refusal}`);
    }
    // The app's own items in the toolbar (east-workspace#1844): the option every builder takes, carried as given.
    const appItems = toolbarItemsOf("Allocation", props.toolbarItems);
    if (given["resources"] instanceof Expr) {
        throw new Error("Allocation: `resources` holds Schedule.resources kinds by slot — the lanes' (the booking kind's `resource.of`) and the resources' " +
            "(its `allocations.of`): resources={{ bays: Schedule.resources(rows, { …, offset }), kilns: Schedule.resources(rows, { …, min, max }) }} — " +
            "Allocation.resources values are gone");
    }
    if (props.inspector !== undefined && typeof props.inspector !== "boolean") {
        throw new Error("Allocation: `inspector` is true or false — a booking's own form is the booking kind's `inspector` (Schedule.events(record, { …, inspector }))");
    }
    const labels = allocationLabels(props.labels);
    const views = viewsProp("Allocation", T.AllocationLayoutType, props.views, props.view?.layout);
    const bands = allocationBands(props.table?.bands);

    // The bookings: exactly one event kind.
    const events = given["events"];
    if (events instanceof Expr || (events !== undefined && (typeof events !== "object" || events === null))) {
        throw new Error(`Allocation: \`events\` holds the bookings, one Schedule.events kind — ${BOOKINGS}; what the board books from is requests={${REQUESTS}}`);
    }
    const kinds = Object.entries(props.events ?? {});
    if (kinds.length !== 1) {
        throw new Error(kinds.length === 0
            ? `Allocation: \`events\` holds the bookings — ${BOOKINGS}`
            : `Allocation: \`events\` holds one kind, the bookings — and it holds ${kinds.length} (${kinds.map(([slot]) => slot).join(", ")})`);
    }
    const [slot, kind] = kinds[0]!;
    const resources = props.resources ?? {};
    scheduleCheck(resources, props.events as Readonly<Record<string, ScheduleEventKind<EastType, EastType>>>, "Allocation");
    // The lanes' slot, the booking kind's `resource.of`; and the resources', its `allocations.of`.
    if (kind.takes.length === 0) {
        throw new Error(`Allocation: events.${slot} books each booking into one lane — give it a \`resource\`, a String field naming a key of the lanes' kind: ` +
            "resource: { field, of: \"<lanes>\" }");
    }
    if (kind.takes.length > 1) {
        throw new Error(`Allocation: events.${slot} books each booking into one lane — its \`resource\` is a String field naming a key of the lanes' kind, ` +
            `and this one names a kind per case (${kind.takes.join(", ")})`);
    }
    const lanesSlot = kind.takes[0]!;
    const allocationsSlot = kind.allocationsOf;
    if (allocationsSlot === undefined) {
        throw new Error(`Allocation: events.${slot} allocates each booking to resources — give it \`allocations\`, a Dict of String to Float field and the resources' slot: ` +
            "allocations: { field, of: \"<resources>\" }");
    }
    // The slice names a source after each: the bookings, the lanes, the resources and the requests.
    if (slot === "requests" || lanesSlot === "requests" || allocationsSlot === "requests" || slot === lanesSlot || slot === allocationsSlot) {
        throw new Error(`Allocation: the slice names a source after the bookings' slot ("${slot}"), the lanes' ("${lanesSlot}"), the resources' ("${allocationsSlot}") ` +
            "and the requests (`requests`) — give the bookings a slot of their own, and none of them `requests`");
    }
    if (slot === SCHEDULE_REFERENCE || lanesSlot === SCHEDULE_REFERENCE || allocationsSlot === SCHEDULE_REFERENCE) {
        throw new Error(`Allocation: the slice's \`reference\` source is the record the check reads beside the bookings — name the bookings' slot ("${slot}"), ` +
            `the lanes' ("${lanesSlot}") and the resources' ("${allocationsSlot}") otherwise`);
    }
    for (const name of Object.keys(resources)) {
        if (name !== lanesSlot && name !== allocationsSlot) {
            throw new Error(`Allocation: \`resources\` holds the lanes' kind (\`${lanesSlot}\`, the slot events.${slot}'s resource names) and the resources' kind ` +
                `(\`${allocationsSlot}\`, the slot its allocations name) — and it holds \`${name}\``);
        }
    }
    const resourcesKind = resources[allocationsSlot];
    if (resourcesKind === undefined) {
        throw new Error(`Allocation: events.${slot}'s allocations name the slot "${allocationsSlot}", and \`resources\` has no slot of that name (${Object.keys(resources).join(", ") || "none"})`);
    }
    if (!isTypeEqual(resourcesKind.keyType, StringType)) {
        throw new Error(`Allocation: events.${slot}'s allocations hold String keys of resources.${allocationsSlot}, which is keyed by ${printType(resourcesKind.keyType)} — key the resources by String`);
    }
    // The lanes' kind is there and keyed by String: `scheduleCheck` holds the slot the booking kind's resource names to it.
    const lanesKind = resources[lanesSlot]!;
    for (const [name, resourceKind, reads] of [
        [lanesSlot, lanesKind, "the board draws every lane, and slots and checks read every one"],
        [allocationsSlot, resourcesKind, "fits, checks and totals read every one"],
    ] as const) {
        if (resourceKind.source === undefined) {
            throw new Error(`Allocation: resources.${name} is read whole — ${reads} — so give the rows as a Dict, usually a record's read(), not a paged read`);
        }
    }
    if (resourcesKind.accessors.min === undefined || resourcesKind.accessors.max === undefined) {
        throw new Error(`Allocation: resources.${allocationsSlot} gives each resource's \`min\` and \`max\` — ` +
            `Schedule.resources(${allocationsSlot}.read(), { …, min: (k) => k.min, max: (k) => k.max })`);
    }
    // What the board books from.
    if (!isAllocationRequests(given["requests"])) {
        throw new Error(`Allocation: \`requests\` is ${REQUESTS} over the app's rows — every request the day may book` +
            (given["requests"] instanceof Expr ? " — Allocation.Types.Request values are gone" : ""));
    }
    const requests = given["requests"];
    const periods = props.periods;
    if (periods !== undefined && (periods as { [SCHEDULE_DEF]?: unknown })[SCHEDULE_DEF] !== "periods") {
        throw new Error("Allocation: `periods` is what the board publishes, the app's days or weeks — " +
            "periods={Schedule.periods(Record.bind(days), { every: \"day\", status })}, or { every: \"week\", … } over its weeks");
    }

    // The app's functions over the booking row type.
    const rowType = kind.rowType as EastType;
    // The fit and the optimiser, each held to the records the board edits: the bookings', and the periods' (#1622, #1624) — a
    // function that reads one lists it in `drafts`.
    const edits = allocationEdits(kind as ScheduleEventKind<EastType, EastType>, periods);
    const fit = allocationFitBinding(props.fit, kind.keyType as EastType, edits);
    const optimise = props.optimise === undefined ? undefined : allocationOptimiseBinding(props.optimise, DictType(kind.keyType, rowType), edits);
    // The check reads the slice's reference record beside the bookings where it has one (#1551): CheckContext(R, P).
    const row = printType(rowType);
    const reference = referenceRowType(props.slice, "Allocation");
    const unmatched = referenceCheckRefusal(props.check, reference, { builder: "Allocation", context: "Allocation.Types.CheckContext", row });
    if (unmatched !== undefined) throw new Error(unmatched);
    const checked = reference === undefined ? row : `${row}, ${printType(reference)}`;
    const check = props.check === undefined ? undefined : overBytes(props.check,
        reference === undefined ? T.AllocationCheckContextTypeFor(rowType) : T.AllocationCheckContextTypeFor(rowType, reference), ArrayType(T.AllocationIssueType),
        `Allocation: \`check\` is an East function from Allocation.Types.CheckContext(${checked}) to Array<Allocation.Types.Issue>`);
    // A new booking's own fields, the ones no role maps: each request's `values`, at the booking kind's (B13).
    const initial = allocationInitial(requests, kind.allocationValues);
    // The app's columns over its booking row, as bytes.
    const keys = new Set<string>();
    const columns = (props.columns ?? []).map(column => {
        if (keys.has(column.key)) throw new Error(`Allocation: duplicate column ${column.key}`);
        keys.add(column.key);
        // An author's accessor may return a subtype (a tone of one case): widened to the column's type here.
        const text = East.function([rowType], StringType, (_$, row) => East.as(column.text(row as ExprType<R>), StringType));
        const tone = column.tone === undefined ? undefined
            : East.function([rowType], OptionType(StatusTokenType), (_$, row) => East.as(column.tone!(row as ExprType<R>) as never, OptionType(StatusTokenType)));
        return East.value({
            key: column.key, label: column.label,
            text: East.function([BlobType], StringType, ($, bytes) => {
                const textOf = $.const(text);
                return textOf(bytes.decodeBeast(rowType, "v2"));
            }),
            tone: tone === undefined ? none : some(East.function([BlobType], OptionType(StatusTokenType), ($, bytes) => {
                const toneOf = $.const(tone);
                return toneOf(bytes.decodeBeast(rowType, "v2"));
            })),
            table: column.table ?? true,
        }, AllocationColumnType);
    });
    // The library's tabs, each once.
    const seen = new Set<string>();
    const library = (props.library ?? []).map(tab => {
        if (tab.kind !== "requests" && tab.kind !== "resources") {
            throw new Error(`Allocation: a library tab is Allocation.library.requests() or Allocation.library.resources() — and this one is ${String(tab.kind)}`);
        }
        if (seen.has(tab.kind)) throw new Error(`Allocation: duplicate library tab ${tab.kind}`);
        seen.add(tab.kind);
        return East.value(variant(tab.kind, null), AllocationLibraryTabType);
    });
    // The narrowing: a source per record it narrows, named after what it narrows.
    const narrowing = recordSources(props.slice, {
        builder: "Allocation", names: [...new Set([slot, lanesSlot, allocationsSlot, "requests", SCHEDULE_REFERENCE])],
        what: `its bookings (${slot}), its lanes (${lanesSlot}), its resources (${allocationsSlot}), its requests and the reference record its check reads`,
    });
    return Expr.block($ => {
        const bound = narrowing.bind($);
        const shown = (name: string) => {
            const source = bound.keys[name];
            return source === undefined ? none : some(source as never);
        };
        return East.value({
            // The bookings, narrowed through their own source of the slice when the slice has one.
            booking: kind.buildAllocation(slot, bound.parts[slot]),
            lanes: allocationLanesOf(lanesKind),
            every: props.every ?? variant("hours", 1.0),
            resources: allocationResourcesOf(resourcesKind),
            requests: allocationRequestsOf(requests),
            initial,
            periods: periods === undefined ? none : some(periods.build()),
            narrowed: { lanes: shown(lanesSlot), resources: shown(allocationsSlot), requests: shown("requests") },
            fit,
            optimise: optimise === undefined ? none : some(optimise),
            check: check === undefined ? none : some(check),
            reference: reference === undefined ? none : some(scheduleReference(bound.parts[SCHEDULE_REFERENCE]!, reference, "Allocation")),
            columns,
            rules: { under: props.rules?.under ?? true },
            toolbarItems: appItems,
            library,
            inspector: props.inspector ?? false,
            slice: narrowing.chrome,
            settings: {
                layout: variant(props.view?.layout ?? firstView(["timeline", "table"] as const, props.views), null), views, date: props.view?.date === undefined ? none : some(props.view.date),
                horizon: { before: props.horizon?.before ?? variant("days", 3.0), after: props.horizon?.after ?? variant("days", 10.0) },
                title: props.title ?? "Allocation", readOnly: props.readOnly ?? false, autosave: props.autosave ?? false, weekStart: variant(props.week?.start ?? "monday", null),
                searchRecords: props.searchRecords ?? true,
            },
            id: props.id === undefined ? none : some(props.id),
            labels,
            table: { bands },
        } as never, AllocationPayloadType);
    }) as ExprType<typeof AllocationPayloadType>;
}

// ============================================================================
// The context, from the app's own rows
// ============================================================================

/**
 * What {@link allocationContext} builds the board's context from: the app's own rows, read where the context is wanted —
 * an optimiser's or a fit's body, over the records it takes as inputs — through the declarations the board takes.
 */
export interface AllocationContextConfig {
    /** The lanes' kind, its rows read whole: `Schedule.resources(rows, { name, icon, label, offset? })`. */
    lanes: ScheduleResourceKind<EastType, EastType>;
    /** The resources' kind, its rows read whole: `Schedule.resources(rows, { name, icon, label, min, max, … })`. */
    resources: ScheduleResourceKind<EastType, EastType>;
    /** Every request: `Allocation.requests(rows, { label, quantity, hold, … })`. */
    requests: AllocationRequests;
    /** The slot spacing for every lane; an hour by default, as the board's. */
    every?: SubtypeExprOrValue<TimeStepType>;
    /** The built-in rules: whether a fit and the check warn under min; on by default, as the board's. */
    rules?: { under?: SubtypeExprOrValue<BooleanType> };
    /** The quantity's unit (`m³`); none by default. */
    unit?: SubtypeExprOrValue<StringType>;
}

/**
 * The board's context, from the app's own rows (east-workspace#1622): every lane, every resource and every request, the
 * slot spacing, the rules and the unit — what `Allocation.fit`, `.candidates`, `.loads`, `.check` and `.slots` read
 * beside a day. An optimiser is asked no context: it reads the records behind the board's lanes, resources and requests
 * itself, and builds the context here where it reuses those functions, through the same declarations the board takes,
 * so it reads them as the board does.
 *
 * @param config - The lanes', the resources' and the requests' declarations over the rows read, and the board's settings
 * @returns The context, `Allocation.Types.Context`
 * @throws {Error} When the requests are no `Allocation.requests` declaration, a kind is read a window at a time, or the
 *   resources' kind gives no `min` or `max`, naming the fix
 *
 * @example
 * ```ts
 * // Inside an optimiser's body, over the yard's records it takes as inputs:
 * const context = $.const(Allocation.context({
 *     lanes: Schedule.resources(bays, { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
 *     resources: Schedule.resources(kilns, { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max }),
 *     requests: Allocation.requests(loads, { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays) }),
 *     unit: "m³",
 * }));
 * ```
 */
function allocationContext(config: AllocationContextConfig): ExprType<typeof T.AllocationContextType> {
    if (!isAllocationRequests(config.requests)) {
        throw new Error(`Allocation.context: \`requests\` is ${REQUESTS} over the app's rows — every request the day may book`);
    }
    return East.value({
        lanes: allocationLanesOf(config.lanes),
        every: config.every ?? variant("hours", 1.0),
        requests: allocationRequestsOf(config.requests).toDict((_$, request) => request.key, (_$, request) => request),
        resources: allocationResourcesOf(config.resources).toDict((_$, resource) => resource.key, (_$, resource) => resource),
        rules: { under: config.rules?.under ?? true },
        unit: config.unit ?? "",
    } as never, T.AllocationContextType) as ExprType<typeof T.AllocationContextType>;
}

// ============================================================================
// The namespace
// ============================================================================

/** Declares the Requests tab. */
function allocationRequestsTab(): AllocationLibraryDeclaration { return { kind: "requests" }; }
/** Declares the Resources tab. */
function allocationResourcesTab(): AllocationLibraryDeclaration { return { kind: "resources" }; }

/**
 * Refuses a removed helper by name, with the form that replaces it.
 *
 * @param refusal - The words
 * @returns A function that refuses
 */
function removed(refusal: string): (...args: never[]) => never {
    return () => { throw new Error(refusal); };
}

/** The tag, its declaration of the requests, its pure functions over the booking row type, and its types. */
export interface AllocationNamespace {
    /** Renders a board over the app's own records. */
    <R extends EastType, P extends EastType = never>(props: AllocationProps<R, P>): UIElement;
    /** Declares what the board books from, the requests, from the app's keyed rows. */
    requests: typeof allocationRequests;
    /** The board's context from the app's own rows, for a function that reads them itself: an optimiser's or a fit's (#1622). */
    context: typeof allocationContext;
    /** `fit({ key? })`: the built-in rules, one verdict per candidate, over the bookings' key type (east-workspace#1709). */
    fit: typeof allocationFit;
    /** `loads(R)`: every resource's load on the plan day. */
    loads: typeof allocationLoads;
    /** `candidates({ key? })`: a fit's candidates, over what its function read: `(request, context) → Array<Candidate>` (east-workspace#1624). */
    candidates: typeof allocationCandidates;
    /** `answer({ key? })`: a fit's answer from a fit per candidate: `(request, context, fit, basis) → FitResult` (east-workspace#1624). */
    answer: typeof allocationAnswer;
    /** `lookahead({ key? })`: a greedy look-ahead over a fit: `(context, candidate, fit) → Fit` (east-workspace#1624). */
    lookahead: typeof allocationLookahead;
    /** `check(R)`: the built-in checks. */
    check: typeof allocationCheck;
    /** `slots(R)`: the day's lane slots. */
    slots: typeof allocationSlots;
    /** Declares the library's tabs. */
    library: {
        requests: typeof allocationRequestsTab; resources: typeof allocationResourcesTab;
        /** @deprecated Removed (#1371): the Requests tab is `Allocation.library.requests()`. */
        events: (...args: never[]) => never;
        /** @deprecated Renamed (#2090): the tab is `Allocation.library.requests()`. */
        arrivals: (...args: never[]) => never;
    };
    /** @deprecated Renamed (#2090): what the board books from is `Allocation.requests(rows, { label, quantity, hold, … })`. */
    arrivals: (...args: never[]) => never;
    /** @deprecated Removed (#1371): what the board books from is `requests={Allocation.requests(rows, { label, quantity, hold, … })}`. */
    events: (...args: never[]) => never;
    /** @deprecated Removed (#1371): the lanes are a `Schedule.resources` kind under the slot the booking kind's `resource` names. */
    lanes: (...args: never[]) => never;
    /** @deprecated Removed (#1371): the resources are a `Schedule.resources` kind under the slot the booking kind's `allocations` name. */
    resources: (...args: never[]) => never;
    /**
     * The Allocation's East types; those over a day are constructors of the app's booking row type, the optimiser's answer of the
     * bookings' record type, and the fit's of the bookings' key type (east-workspace#1709): `FitRequest({ key: IntegerType })`.
     */
    Types: {
        Lane: typeof T.AllocationLaneType; Status: typeof T.AllocationStatusType;
        Booking: typeof T.AllocationBookingTypeFor; Day: typeof T.AllocationDayTypeFor;
        Interval: typeof T.AllocationIntervalType; Job: typeof T.AllocationJobType; Detail: typeof T.AllocationDetailType;
        Request: typeof T.AllocationRequestType; Resource: typeof T.AllocationResourceType; Rules: typeof T.AllocationRulesType;
        Context: typeof T.AllocationContextType; LoadState: typeof T.AllocationLoadStateType; Load: typeof T.AllocationLoadType;
        /** `Candidate({ key? })`: one quantity on one resource, its booking by the bookings' key type. */
        Candidate: typeof T.AllocationCandidateTypeFor; Refusal: typeof T.AllocationRefusalType; Fit: typeof T.AllocationFitType;
        /** `FitAsk({ key? })`: the question a fit answers, a booking by the bookings' key type. */
        FitAsk: typeof T.AllocationFitAskTypeFor;
        /** `FitRequest({ key? })`: what the app's fit is asked (east-workspace#1624) — the plan day, the question and the page's scope, and no row. */
        FitRequest: typeof T.AllocationFitRequestTypeFor;
        /** `FitContext({ key? })`: what a fit's function read, which the ready-made parts answer from (east-workspace#1624) — the day's bookings as their roles by the bookings' key type, the requests, the resources, the rules and the unit. */
        FitContext: typeof T.AllocationFitContextTypeFor;
        /** `FitResult({ key? })`: a fit's answer, a booking's verdict by the bookings' key type. */
        FitResult: typeof T.AllocationFitResultTypeFor;
        Fix: typeof T.AllocationFixType; IssueKind: typeof T.AllocationIssueKindType; Issue: typeof T.AllocationIssueType;
        CheckContext: typeof T.AllocationCheckContextTypeFor; SlotStatus: typeof T.AllocationSlotStatusType; Slot: typeof T.AllocationSlotType;
        Layout: typeof T.AllocationLayoutType;
        OptimiseRequest: typeof T.AllocationOptimiseRequestType; OptimiseResult: typeof T.AllocationOptimiseResultTypeFor;
        /** A reservation, a booking's roles but its request: what the booking kind's `values` gives its own fields from (#1526). */
        NewBooking: typeof ScheduleAllocationNewBookingType;
    };
}

/**
 * Books a day's requests into timed lane slots and allocates each booking to
 * resources, over the app's own records, in an internal BuilderFrame.
 *
 * @param props - The bookings, the lanes and resources, the requests and the fit, and the optional days, check, library, inspector and narrowing
 * @returns The Allocation extension
 * @remarks Every gesture is one undo step; Save sends each record's changes as its own request, and Publish saves, then the day's status. Issues never block either. Below 480px of main the same commands are explicit card actions.
 */
export const Allocation: AllocationNamespace = Object.assign(
    <R extends EastType, P extends EastType = never>(props: AllocationProps<R, P>): UIElement => AllocationComponent.Root(createAllocationPayload(props)),
    {
        requests: allocationRequests, context: allocationContext, fit: allocationFit, loads: allocationLoads, candidates: allocationCandidates, answer: allocationAnswer,
        lookahead: allocationLookahead, check: allocationCheck, slots: allocationSlots,
        library: {
            requests: allocationRequestsTab, resources: allocationResourcesTab,
            events: removed("Allocation.library.events is gone — the Requests tab is Allocation.library.requests()"),
            arrivals: removed("Allocation.library.arrivals is Allocation.library.requests now"),
        },
        arrivals: removed(`Allocation.arrivals is Allocation.requests now — ${REQUESTS}`),
        events: removed(`Allocation.events is gone — what the board books from is requests={${REQUESTS}}, and its \`events\` are its bookings, ${BOOKINGS}`),
        lanes: removed("Allocation.lanes is gone — the lanes are a Schedule.resources kind under the slot the booking kind's `resource` names: " +
            "resources={{ <lanes>: Schedule.resources(rows, { name, icon, label, offset }), … }}"),
        resources: removed("Allocation.resources is gone — the resources are a Schedule.resources kind under the slot the booking kind's `allocations` name: " +
            "resources={{ …, <resources>: Schedule.resources(rows, { name, icon, label, min, max }) }}"),
        Types: {
            Lane: T.AllocationLaneType, Status: T.AllocationStatusType, Booking: T.AllocationBookingTypeFor, Day: T.AllocationDayTypeFor,
            Interval: T.AllocationIntervalType, Job: T.AllocationJobType, Detail: T.AllocationDetailType, Request: T.AllocationRequestType,
            Resource: T.AllocationResourceType, Rules: T.AllocationRulesType, Context: T.AllocationContextType, LoadState: T.AllocationLoadStateType,
            Load: T.AllocationLoadType, Candidate: T.AllocationCandidateTypeFor, Refusal: T.AllocationRefusalType, Fit: T.AllocationFitType,
            FitAsk: T.AllocationFitAskTypeFor, FitRequest: T.AllocationFitRequestTypeFor, FitContext: T.AllocationFitContextTypeFor,
            FitResult: T.AllocationFitResultTypeFor, Fix: T.AllocationFixType,
            IssueKind: T.AllocationIssueKindType, Issue: T.AllocationIssueType, CheckContext: T.AllocationCheckContextTypeFor,
            SlotStatus: T.AllocationSlotStatusType, Slot: T.AllocationSlotType, Layout: T.AllocationLayoutType,
            OptimiseRequest: T.AllocationOptimiseRequestType, OptimiseResult: T.AllocationOptimiseResultTypeFor,
            NewBooking: ScheduleAllocationNewBookingType,
        },
    },
);
