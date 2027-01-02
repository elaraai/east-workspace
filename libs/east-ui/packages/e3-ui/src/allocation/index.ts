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
 * The board is its resource kinds side by side, a panel each, joined by links
 * (`panels.ts`): one booking kind's lanes and its resources, or several kinds',
 * each with its own requests, fit, check and columns by its slot. `panels` says
 * how each is drawn, and is worked out from the booking kinds where it is left
 * out. Resources that give their `stock` show it over time (`stock.ts`).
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
    ArrayType, BlobType, BooleanType, DateTimeType, DictType, East, Expr, FloatType, FunctionType, NullType, OptionType, SetType, StringType, StructType, VariantType,
    isTypeEqual, none, printType, some, variant,
    type EastType, type ExprType, type SubtypeExprOrValue, type ValueTypeOf,
} from "@elaraai/east";
import { EastUI, StatusTokenType, TimeStepType, type UIElement } from "@elaraai/east-ui";
import { RecordSlicesChromeType, RowSourceType, type RecordSlicesChromeOptions } from "@elaraai/east-ui/internal";
import { FuncBindingType } from "../bind/func.js";
import { initialColorOf } from "../color/resolve.js";
import { ColoringType, ItemColorsType } from "../color/types.js";
import { scheduleCheck } from "../schedule/index.js";
import type { ScheduleEventKind } from "../schedule/events.js";
import { scheduleOptimiseRecords, type ScheduleOptimiseRecords } from "../schedule/optimise.js";
import type { SchedulePeriods } from "../schedule/periods.js";
import { SCHEDULE_REFERENCE, ScheduleReferenceType, referenceCheckRefusal, referenceRowType, scheduleReference } from "../schedule/reference.js";
import { SCHEDULE_DEF, type ScheduleResourceKind } from "../schedule/resources.js";
import { ScheduleAllocationBookingKindType, ScheduleAllocationNewBookingType, SchedulePeriodsKindType } from "../schedule/types.js";
import { optimiseBinding, type OptimiseHandle } from "../utils/optimise.js";
import { recordSources } from "../utils/record-sources.js";
import { ToolbarItemsType, toolbarItemsOf, type ToolbarItemDeclaration } from "../utils/toolbar-items.js";
import { firstView, viewsProp, type ViewsProp } from "../utils/views.js";
import {
    allocationBookedOf, allocationDurationsOf, allocationHoldsCheck, allocationRequestColorsOf, allocationRequests, allocationRequestsOf, allocationInitial,
    allocationLanesOf, allocationResourcesOf, allocationStocksOf, isAllocationRequests, type AllocationRequests,
} from "./adapters.js";
import {
    allocationAnswer, allocationCandidates, allocationCheck, allocationFit, allocationLoads, allocationLookahead, allocationSlots,
} from "./functions.js";
import {
    ALLOCATION_PERIODS, AllocationPanelType, allocationOpenOf, allocationPanelsFor, allocationPanelsOf, allocationSlotsOf, allocationStockCheck,
    type AllocationPanel, type AllocationPeriod, type AllocationPlace,
} from "./panels.js";
import { AllocationOptimiseDecisionRequestType, AllocationOptimiseRunType, allocationOptimiseRuns, type AllocationOptimiseDecision } from "./optimise-runs.js";
import { overBytes } from "./over-bytes.js";
import { allocationCourse, allocationFigures, allocationOpening, allocationStockAnswer, allocationStockReadings, allocationStockRule } from "./stock.js";
import * as T from "./types.js";

// ============================================================================
// The payload
// ============================================================================

/**
 * A declared library tab.
 *
 * @property requests - Requests: overdue, ready, removed from the plan, booked — of the `requests` slot it names, `requests` for a declaration with no slots
 * @property resources - Resources: free, loading and busy today
 */
export const AllocationLibraryTabType = VariantType({ requests: StringType, resources: NullType });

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
 * A booking kind's nouns, resolved: its own, each the board's where it gives none.
 *
 * @property lane - A lane it books into
 * @property request - What it books from
 * @property resource - A resource its allocations are on
 * @property booking - What it books
 * @property groups - The Library's groups of its requests, by where they stand
 */
export const AllocationKindNounsType = StructType({
    lane: AllocationNounType, request: AllocationNounType, resource: AllocationNounType, booking: AllocationNounType,
    groups: StructType({ overdue: StringType, ready: StringType, removed: StringType, allocated: StringType }),
});

/** Type representing {@link AllocationKindNounsType}. */
export type AllocationKindNounsType = typeof AllocationKindNounsType;

/**
 * The words for the stock of resources that keep it.
 *
 * @property name - What a resource has (`Stock`)
 * @property before - What it has before what lands (`On hand`)
 * @property in - What lands on it (`Lands`)
 * @property out - What is drawn from it (`Drawn`)
 * @property left - What it has after what is drawn (`Left`)
 */
export const AllocationStockLabelsType = StructType({ name: StringType, before: StringType, in: StringType, out: StringType, left: StringType });

/** Type representing {@link AllocationStockLabelsType}. */
export type AllocationStockLabelsType = typeof AllocationStockLabelsType;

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
 * @property horizon - How far around the plan day a panel of resources that keep no stock reaches
 * @property period - The first period
 * @property viewPeriods - The periods the board offers; empty, every one. A day alone where no panel draws a period: none keeps stock, or has an amount in each bin
 * @property open - The panels first open, left to right
 * @property title - The summary's heading
 * @property readOnly - No edits; a published day is always read-only
 * @property autosave - Whether the board's Autosave begins on
 * @property weekStart - The day a week starts on, where the board publishes a week at a time (#1550)
 * @property searchRecords - Whether the toolbar holds Search Records (#1885)
 */
export const AllocationSettingsType = StructType({
    layout: T.AllocationLayoutType, views: ArrayType(T.AllocationLayoutType), date: OptionType(DateTimeType), horizon: StructType({ before: TimeStepType, after: TimeStepType }),
    period: T.AllocationPeriodType, viewPeriods: ArrayType(T.AllocationPeriodType), open: ArrayType(StringType),
    title: StringType, readOnly: BooleanType, autosave: BooleanType, weekStart: VariantType({ monday: NullType, sunday: NullType }), searchRecords: BooleanType,
});

/** Type representing {@link AllocationSettingsType}. */
export type AllocationSettingsType = typeof AllocationSettingsType;

/** A narrowed source's keys, paged through its part of the slice; `none` for a source the slice does not narrow. */
const NarrowedType = OptionType(RowSourceType(ArrayType(StringType)));

/**
 * One booking kind: what books into one resource slot's lanes, its allocations on another's resources.
 *
 * @property booking - The booking kind: the app's bookings read and written through their roles, over bytes at the row type — its `unit` the quantity's, its `values` the fields no role maps, its `lanes` and its `allocations` the resource slots it joins
 * @property lanes - Every lane, in order, from the lanes' resource kind's accessors
 * @property every - The slot spacing: its lanes' panel's bin, where the board has panels
 * @property source - The `requests` slot it books from, and the slice's source of them: `requests` for a declaration with no slots
 * @property requests - Every request it may book, from `Allocation.requests`' accessors
 * @property durations - How long a booking of each request takes its lane, by the request's key; empty, one bin
 * @property requestColorings - The ways its requests may be coloured, in the app's order (east-workspace#2172); the bookings' own are `booking.kind.colorings`
 * @property requestColors - Each request's answer to each of `requestColorings`, in their order, by its key; empty for requests that list none
 * @property booked - The requests a booking of the record has already, whenever it is: one with none in what the board reads is not offered again
 * @property initial - A new booking's own fields, by its request's key, as bytes at the booking kind's `values`: what its `create` takes; `none`, their types' defaults
 * @property narrowed - Each narrowed source's keys, paged through its part of `slice`: the lanes and the requests that show
 * @property fit - The app's fit, by its `e3.function`'s name: asked a `FitRequest`, or, where its resources keep stock, a `StockFitRequest`; `none` for a kind with an amount in each bin, which the board holds to each resource's `max` a bin itself
 * @property check - The app's issues, from a `CheckContext(R)` as bytes — or, with `reference`, a `CheckContext(R, P)`, or, where its resources keep stock, a `StockCheckContext(R)`
 * @property columns - The app's booking fields as columns and inspector rows
 * @property labels - Its nouns
 */
export const AllocationKindPartType = StructType({
    booking: ScheduleAllocationBookingKindType,
    lanes: ArrayType(T.AllocationLaneType),
    every: TimeStepType,
    source: StringType,
    requests: ArrayType(T.AllocationRequestType),
    durations: DictType(StringType, TimeStepType),
    requestColorings: ArrayType(ColoringType),
    requestColors: DictType(StringType, ItemColorsType),
    booked: SetType(StringType),
    initial: FunctionType([StringType], OptionType(BlobType)),
    narrowed: StructType({ lanes: NarrowedType, requests: NarrowedType }),
    fit: OptionType(FuncBindingType),
    check: OptionType(FunctionType([BlobType], ArrayType(T.AllocationIssueType))),
    columns: ArrayType(AllocationColumnType),
    labels: AllocationKindNounsType,
});

/** Type representing {@link AllocationKindPartType}. */
export type AllocationKindPartType = typeof AllocationKindPartType;

/**
 * One slot's resources that allocations are on, and what each was last counted at.
 *
 * @property resources - Every resource, from the resources' kind's accessors: the calculation scope, whatever the slice shows
 * @property stocks - What each was last counted at, and when, by its key; `none` for resources that keep no stock, which hold a day's load
 * @property narrowed - The resources that show, where the slice narrows them
 */
export const AllocationHolderType = StructType({
    resources: ArrayType(T.AllocationResourceType),
    stocks: OptionType(DictType(StringType, T.AllocationStockType)),
    narrowed: NarrowedType,
});

/** Type representing {@link AllocationHolderType}. */
export type AllocationHolderType = typeof AllocationHolderType;

/**
 * The closed renderer payload (`Builder Interfaces Spec.md` §6). BuilderFrame
 * is internal to the renderer.
 *
 * @property kinds - The booking kinds, in the order given
 * @property holders - The resources allocations are on, by their `resources` slot: each slot some kind's allocations are on
 * @property panels - The panels, left to right: a kind's lanes, then the resources its allocations are on, kind by kind, unless the app says
 * @property periods - The app's days: their status, and Publish; `none`, no status chip and no Publish
 * @property optimise - The app's optimiser, a run for each decision it takes, each by its `e3.function`'s name: what the Elara eye and its menu call over the day in view, each result one edit of the session; none, no eye (#1409)
 * @property reference - The reference record the app's check reads (#1551): its rows in a window, through the slice's `reference` source, as bytes beside their type; `none` without one
 * @property rules - The built-in rules
 * @property initialColor - The colouring it starts with, of its booking kinds' `colorings` or its requests', by its name (east-workspace#2172); `none`, none of them
 * @property colorReadOnly - Whether its colours are the app's alone: a person picks what to colour by, and changes none of them (east-workspace#2172)
 * @property toolbarItems - The app's own items in its toolbar (east-workspace#1844), in the order given; none, the board's own alone
 * @property library - The library's tabs, in order
 * @property inspector - Whether the inspector pane shows: the booking kind's own `inspector`, or its form over `fields`, draws in it
 * @property slice - The narrowing's chrome: a Slice over the bookings', the lanes', the resources' and the requests' records, one rail
 * @property settings - The board's settings
 * @property id - Storage keys and drag-source ids
 * @property labels - The board's nouns
 * @property stock - The words for the stock of resources that keep it
 * @property table - The Table's options
 */
export const AllocationPayloadType = StructType({
    kinds: ArrayType(AllocationKindPartType),
    holders: DictType(StringType, AllocationHolderType),
    panels: ArrayType(AllocationPanelType),
    periods: OptionType(SchedulePeriodsKindType),
    optimise: ArrayType(AllocationOptimiseRunType),
    reference: OptionType(ScheduleReferenceType),
    rules: T.AllocationRulesType,
    initialColor: OptionType(StringType),
    colorReadOnly: BooleanType,
    toolbarItems: ToolbarItemsType,
    library: ArrayType(AllocationLibraryTabType),
    inspector: BooleanType,
    slice: OptionType(RecordSlicesChromeType),
    settings: AllocationSettingsType,
    id: OptionType(StringType),
    labels: AllocationLabelsType,
    stock: AllocationStockLabelsType,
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

/** A booking kind's nouns, over the board's: each falls back to the board's own. */
export interface AllocationKindLabels {
    /** A lane it books into. */
    lane?: AllocationNoun;
    /** What it books from. */
    request?: AllocationNoun;
    /** A resource its allocations are on. */
    resource?: AllocationNoun;
    /** What it books. */
    booking?: AllocationNoun;
    /** The Library's groups of its requests. */
    groups?: { overdue?: string; ready?: string; removed?: string; allocated?: string };
}

/** A library tab declaration. Omit the library to omit its pane. */
export interface AllocationLibraryDeclaration {
    /** What it lists. */
    readonly kind: "requests" | "resources";
    /** The `requests` slot a Requests tab lists, on a board whose requests are by slot. */
    readonly of?: string;
}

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
     * The bookings, one event kind: `{ booking: Schedule.events(Record.bind(bookings), { at, resource, request, quantity,
     * allocations, hold, kind? }) }`. Its record may be keyed by any type: a String key the board makes up, an Integer
     * one it counts on, and any other the kind's `rowKey` or `newKey` makes. A booking may have a `start` and an `end` in
     * place of `at`, over whole bins of its lane; several kinds each go under a slot ({@link AllocationKindsProps}). A kind may
     * hold how much of a booking is in each bin it covers, `amounts: { field }` in place of `allocations`: delivery windows on
     * warehouses, an amount a day. Its bookings are then on the one resource their lane is, drawn in one panel across.
     */
    events: Readonly<Record<string, ScheduleEventKind<EastType, R>>>;
    /**
     * The lanes' kind, under the slot the booking kind's `resource.of` names, and the resources' kind, under the slot its `allocations.of`
     * names — `{ bays: Schedule.resources(rows, { name, icon, label, offset? }), kilns: Schedule.resources(rows, { name, icon,
     * label, min, max, … }) }` — each read whole and keyed by String. Fits, checks and totals read every one. Resources that
     * keep stock give what each was last counted at, `stock: row => ({ at, quantity })`, and show it over time; those that keep
     * none hold what is on them that day, for as long as its request's `hold` says.
     */
    resources: Readonly<Record<string, ScheduleResourceKind<EastType, EastType>>>;
    /**
     * The board's panels, left to right: each of its `resources` slots, once — `[{ of: "bays", every: variant("minutes", 30),
     * hours: { from: 6, to: 15 } }, { of: "shelves", every: { day: variant("hours", 4) } }]`. A panel whose slot a kind books
     * into runs down, a lane a resource; one whose slot its allocations are on runs across, a row a resource; and a kind's
     * two stand beside each other, joined by its links. Each may have a `summary` over its rows, a bar for each of its columns
     * that a function of the app's works out (#2113). Omitted, a panel for each slot: a kind's lanes, then the resources its
     * allocations are on, kind by kind, each with its own defaults, and the lanes' bins `every`'s.
     */
    panels?: readonly AllocationPanel[];
    /**
     * Every request the day may book: `Allocation.requests(rows, { label, quantity, hold, … })` over the app's rows. The board
     * reads the bookings of the time it shows and no others, so leave out a request a later day already books: it would be
     * offered again.
     */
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
     * the handle at build, naming what it asks and answers. Where the resources keep stock the function is from
     * `Allocation.Types.StockFitRequest()` to `Allocation.Types.StockFitResult`, a verdict for each placement asked about, which
     * `Allocation.stock.answer()` makes over what it read (`Allocation.Types.StockFitContext`). A kind with an amount in each
     * bin (`amounts`) takes none: the board holds it to each resource's `max` a bin.
     */
    fit?: OptimiseHandle;
    /**
     * The app's optimiser (#1409, east-workspace#1622): `Func.bind` of its `e3.function` from `Allocation.Types.OptimiseRequest` —
     * the day in view, the run's number and the rail's narrowing, no row — to `Allocation.Types.OptimiseResult(D)`, a patch of the
     * bookings' record `D`. The function reads the day's bookings through the record's indexes, and the requests and the resources from
     * the app's own records; it lists in its `drafts` each record it reads that the board edits — the bookings', and the periods'
     * where it publishes them — and reads them with the board's unsaved edits laid over them. The Elara eye in the toolbar calls
     * it once per run; its answer lands in the session as one edit, which one Undo reverts and Save commits with everything
     * else. Omitted, no eye. The board checks the handle at build, naming what it asks and answers.
     *
     * Or a run for each decision, by a name of its own — `{ day: { run: planDay, label: "Whole day" }, kilns: { run: chooseKilns,
     * changes: { booking: "allocations" } } }` — the eye starts the one that may change everything, and its menu lists them all.
     * Each has a function of its own, or several share one from `Allocation.Types.OptimiseDecisionRequest`, which is told the name
     * of the run picked. An answer that changes what its run does not decide is refused whole.
     */
    optimise?: OptimiseHandle | Readonly<Record<string, AllocationOptimiseDecision>>;
    /**
     * The colouring its Colour by control starts with, by its name in a booking kind's `color` or the requests'. Left out, its bookings and requests are
     * drawn with none until a person picks one; a person's own pick, once made, stands over it.
     */
    initialColor?: string;
    /**
     * Whether its colours are the app's alone; off by default. On, a person still picks what to colour by, and changes no
     * colour and no end: the menu lists the colourings and opens nothing under them, and what they changed before is not used.
     */
    colorReadOnly?: SubtypeExprOrValue<BooleanType>;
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
     * one without takes none over one. Where the resources keep stock, from `Allocation.Types.StockCheckContext(R)`, each
     * resource's stock through the day in place of its load.
     */
    check?: SubtypeExprOrValue<FunctionType<[T.AllocationCheckContextType<R>], ArrayType<T.AllocationIssueType>>>
        | SubtypeExprOrValue<FunctionType<[T.AllocationReferenceCheckContextType<R, P>], ArrayType<T.AllocationIssueType>>>
        | SubtypeExprOrValue<FunctionType<[T.AllocationStockCheckContextType<R>], ArrayType<T.AllocationIssueType>>>;
    /** The app's booking fields as Table columns (after Quantity) and inspector rows, over the booking's row. */
    columns?: readonly AllocationColumn<R>[];
    /** The bin of every panel a kind books into, where `panels` is left out; an hour by default. `panels` gives each panel's own. */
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
     * fields, and nothing draws its rows. On a board whose requests are by slot, their sources are named after those slots.
     */
    slice?: RecordSlicesChromeOptions;
    /** The built-in rules: whether `Allocation.fit` and `Allocation.check` warn under min (true). */
    rules?: { under?: SubtypeExprOrValue<BooleanType> };
    /**
     * The library's tabs, in order: `Allocation.library.requests()`, or `.requests("<slot>")` on a board whose requests are by
     * slot, and `Allocation.library.resources()`. Omitted, no start pane.
     */
    library?: readonly AllocationLibraryDeclaration[];
    /** Shows the inspector pane: the booking kind's own `inspector`, or its form over `fields`, draws in it. */
    inspector?: boolean;
    /**
     * The first view, then persisted under `id`. Today's date by default. `period` is how much time the panels of resources
     * that keep `stock`, and of a kind with `amounts`, show, a day by default; a board with neither has none. `open` is the
     * panels first open, every one by default: those that do not fit fold.
     */
    view?: { layout?: "timeline" | "table"; date?: SubtypeExprOrValue<DateTimeType>; period?: AllocationPeriod; open?: readonly string[] };
    /** The periods the board offers, as `views` lists the layouts: `["day", "week"]`. Every one by default, where it has a `view.period`. */
    viewPeriods?: ViewsProp<typeof T.AllocationPeriodType, AllocationPeriod>;
    /**
     * The layouts this instance offers: literal tags (`["table"]`), `Allocation.Types.Layout` values, or an expression of an array of
     * them, which a page's state can choose as it runs. Omitted, or empty as the page runs, both. One left, no switch shows, in any
     * form of the toolbar; a layout left out is never drawn, so a viewer's kept view of it opens on the first offered.
     */
    views?: ViewsProp<typeof T.AllocationLayoutType, "timeline" | "table">;
    /** How far around the plan day the panels of resources that keep no `stock` reach, so a hold shows whole; 3 days before and 10 after by default. */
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
        /** What a resource that keeps stock has: `Stock`, `On hand` before what lands, `Lands`, `Drawn` and `Left` by default. */
        stock?: { name?: string; before?: string; in?: string; out?: string; left?: string };
        /** A booking kind's own nouns, by its `events` slot, each over the board's. */
        kinds?: Readonly<Record<string, AllocationKindLabels>>;
    };
    /**
     * The Table's time bands: each runs from its hour to the next band's, the last to midnight — `[{ from: 0, label: "Night" },
     * { from: 6, label: "Day" }, { from: 18 }]`. The first is from 0; each later than the one before; a band's heading is its
     * hours unless labelled. Four by default: 00–06 · 06–12 · 12–18 · 18–24.
     */
    table?: { bands?: readonly { from: number; label?: string }[] };
}

/** A board's booking kinds, each under its slot. */
export type AllocationKinds = Readonly<Record<string, ScheduleEventKind<EastType, EastType>>>;

/** A booking kind's row type. */
export type AllocationRowOf<K> = K extends ScheduleEventKind<EastType, infer R extends EastType> ? R : never;

/**
 * The props of a board of several booking kinds, each under its slot, its fits, its checks and its columns each kind's own.
 *
 * @typeParam E - The booking kinds, by slot
 */
export interface AllocationKindsProps<E extends AllocationKinds> extends Omit<AllocationProps<EastType, never>, "events" | "requests" | "fit" | "check" | "columns" | "optimise"> {
    /** The booking kinds, each under its slot, its `request` naming the `requests` slot it books from: `request: { field, of }`. */
    events: E;
    /** Each kind's requests, under the slot its `request.of` names: every one the time shown may book, as `requests` of one kind are. */
    requests: Readonly<Record<string, AllocationRequests>>;
    /**
     * Each kind's fit, by its slot. One function may serve several, where their records are of one key type: it is told which
     * kind it is asked about. A fit may read every kind's record, and lists in its `drafts` each it reads.
     */
    fit: { readonly [S in keyof E]: OptimiseHandle };
    /**
     * The app's optimiser: one function over every kind, or a run for each decision, by a name of its own, each saying by the
     * kinds' slots what it may change: `{ day: { run: planDay, label: "Whole day" }, bays: { run: bookBays, changes: { deliveries:
     * "booking" } }, shelves: { run: chooseShelves, changes: { deliveries: "allocations" } } }`. Several may share one function.
     */
    optimise?: OptimiseHandle | Readonly<Record<string, AllocationOptimiseDecision<keyof E & string>>>;
    /** Each kind's own issues, by its slot. */
    check?: {
        readonly [S in keyof E]?: SubtypeExprOrValue<FunctionType<[T.AllocationCheckContextType<AllocationRowOf<E[S]>>], ArrayType<T.AllocationIssueType>>>
            | SubtypeExprOrValue<FunctionType<[T.AllocationStockCheckContextType<AllocationRowOf<E[S]>>], ArrayType<T.AllocationIssueType>>>
    };
    /** Each kind's own fields as columns and inspector rows, by its slot. */
    columns?: { readonly [S in keyof E]?: readonly AllocationColumn<AllocationRowOf<E[S]>>[] };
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
 * A booking kind's nouns, resolved: its own, each the board's where it gives none.
 *
 * @param labels - The `labels` prop, if given
 * @param slot - The kind's `events` slot
 * @param board - The board's nouns, resolved ({@link allocationLabels})
 * @returns The kind's nouns, as the payload carries them
 * @throws {Error} For a noun that is empty, naming it
 * @internal
 */
export function allocationKindLabels(
    labels: AllocationProps["labels"], slot: string, board: ValueTypeOf<typeof AllocationLabelsType>,
): ValueTypeOf<typeof AllocationKindNounsType> {
    const own = labels?.kinds?.[slot], groups = own?.groups;
    const noun = (name: "lane" | "request" | "resource" | "booking") =>
        own?.[name] === undefined ? board[name] : nounOf(own[name], "", `kinds.${slot}.${name}`);
    return {
        lane: noun("lane"), request: noun("request"), resource: noun("resource"), booking: noun("booking"),
        groups: {
            overdue: groups?.overdue ?? board.groups.overdue, ready: groups?.ready ?? board.groups.ready,
            removed: groups?.removed ?? board.groups.removed, allocated: groups?.allocated ?? board.groups.allocated,
        },
    };
}

/**
 * The words for the stock of resources that keep it, resolved.
 *
 * @param labels - The `labels` prop, if given
 * @returns The words, as the payload carries them
 * @internal
 */
export function allocationStockLabels(labels: AllocationProps["labels"]): ValueTypeOf<typeof AllocationStockLabelsType> {
    const stock = labels?.stock;
    return { name: stock?.name ?? "Stock", before: stock?.before ?? "On hand", in: stock?.in ?? "Lands", out: stock?.out ?? "Drawn", left: stock?.left ?? "Left" };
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
 * The fit's binding, checked (east-workspace#1624): `Func.bind` of an `e3.function` from `Allocation.Types.FitRequest()` to
 * `Allocation.Types.FitResult()` — each made over the bookings' key type (east-workspace#1709), which names a booking by its own key
 * — which lists in its `drafts` each record it reads that the board edits: the optimiser's check (`utils/optimise.ts`), in
 * the fit's words. Where the bookings' resources keep stock it is a function from `Allocation.Types.StockFitRequest()` to
 * `Allocation.Types.StockFitResult`.
 *
 * @param fit - What the app passed as `fit`
 * @param key - The bookings' record's key type
 * @param edits - The records the board edits, each by its name in the deployed package ({@link allocationEdits})
 * @param stocked - Whether the resources the bookings' allocations are on keep stock
 * @param prop - The prop, as a refusal names it: `fit`, or `fit.<slot>` for one kind's of several
 * @returns The binding's descriptor, which names the function; evaluated, it fails where the function reads a record the
 *   board edits and does not list it in `drafts`
 * @throws {Error} When it is not a `Func.bind` handle, or its function asks or answers another type — a booking named by a key
 *   of another type than the bookings' among them — naming it
 * @internal
 */
export function allocationFitBinding(
    fit: unknown, key: EastType, edits: readonly ExprType<StringType>[], stocked: boolean = false, prop: string = "fit",
): ExprType<typeof FuncBindingType> {
    // A fit over bookings keyed by other than String names their key type, which a refusal names.
    const text = key.type === "String";
    const keyed = text ? "" : "{ key: K }";
    const of = text ? "" : `, K the bookings' key type ${printType(key)}`;
    const names = stocked
        ? { request: `Allocation.Types.StockFitRequest(${keyed})`, result: "Allocation.Types.StockFitResult" }
        : { request: `Allocation.Types.FitRequest(${keyed})`, result: `Allocation.Types.FitResult(${keyed})` };
    return optimiseBinding(fit, {
        builder: "Allocation",
        prop: {
            name: prop, asked: stocked ? "the placements asked about and the page's scope" : "the question and the page's scope",
            answers: stocked ? "a verdict for each placement, by its index" : "a verdict for each resource, booking or request the function considered",
            unseen: "answer around",
        },
        request: stocked ? T.AllocationStockFitRequestTypeFor({ key }) : T.AllocationFitRequestTypeFor({ key }),
        result: stocked ? T.AllocationStockFitResultType : T.AllocationFitResultTypeFor({ key }),
        signature: `from ${names.request} to ${names.result}${of}`,
        names: { request: `${names.request}${of}`, result: `${names.result}${of}` },
        edits,
    });
}

/**
 * The records the board edits, each by its name in the deployed package: the bookings', and the periods' where it publishes —
 * what a function it asks, its fit or its optimiser, lists in `drafts` where it reads one.
 *
 * @param kind - The booking kind, or each of a board of several: any kind's function may read every one's record
 * @param periods - What it publishes, where it publishes
 * @returns The records' names
 * @internal
 */
export function allocationEdits(
    kind: ScheduleEventKind<EastType, EastType> | readonly ScheduleEventKind<EastType, EastType>[], periods: SchedulePeriods | undefined,
): readonly ExprType<StringType>[] {
    const kinds = [kind].flat() as readonly ScheduleEventKind<EastType, EastType>[];
    return [...kinds.map((each) => each.record), ...(periods === undefined ? [] : [periods.record])];
}

/**
 * The Allocation's `optimise` binding, checked (#1409, east-workspace#1622): `Func.bind` of an `e3.function` from
 * `Allocation.Types.OptimiseRequest` to `Allocation.Types.OptimiseResult(D)` over the bookings' record, which lists in its
 * `drafts` each record it reads that the board edits. On a board of several booking kinds it answers a patch of each kind's
 * record, `Allocation.Types.OptimiseResult({ <slot>: D, … })`.
 *
 * @param optimise - What the app passed as `optimise`
 * @param bookings - The bookings' record type, `DictType(K, R)`; or each kind's by its slot, for a board of several
 * @param edits - The records the board edits, each by its name in the deployed package ({@link allocationEdits})
 * @param name - The prop, as a refusal names it: `optimise`, or `optimise.<run>.run` for one of several
 * @param told - Whether the function is told which decision was picked: asked an `Allocation.Types.OptimiseDecisionRequest`
 * @returns The binding's descriptor, which names the function; evaluated, it fails where the function reads a record the
 *   board edits and does not list it in `drafts`
 * @throws {Error} When it is not a `Func.bind` handle, or its function asks or answers another type, naming it
 * @internal
 */
export function allocationOptimiseBinding(
    optimise: unknown, bookings: DictType<EastType, EastType> | ScheduleOptimiseRecords, edits: readonly ExprType<StringType>[], name: string = "optimise", told: boolean = false,
): ExprType<typeof FuncBindingType> {
    const one = typeof bookings.type === "string" ? bookings as DictType<EastType, EastType> : undefined;
    const several = bookings as ScheduleOptimiseRecords;
    const given = one !== undefined ? printType(one) : `{ ${Object.keys(several).sort().map((slot) => `${slot}: ${printType(several[slot]!)}`).join(", ")} }`;
    const request = `Allocation.Types.${told ? "OptimiseDecisionRequest" : "OptimiseRequest"}`;
    return optimiseBinding(optimise, {
        builder: "Allocation", request: told ? AllocationOptimiseDecisionRequestType : T.AllocationOptimiseRequestType,
        ...(name === "optimise" ? {} : { prop: {
            name, asked: `the day in view, the run's number and the page's narrowing${told ? ", and the decision picked" : ""}`,
            answers: "a patch of each record the Allocation edits", unseen: "plan around",
        } }),
        result: one !== undefined ? T.AllocationOptimiseResultTypeFor(one) : T.AllocationOptimiseResultTypeFor(several),
        signature: `from ${request} to Allocation.Types.OptimiseResult(D), D the bookings' record type${one !== undefined ? "" : " of each kind, by its slot"} — here ${given}`,
        names: { request, result: `Allocation.Types.OptimiseResult(${given})` },
        edits,
    });
}

/** Names as a refusal lists them. */
const quoted = (names: readonly string[]): string => names.length === 0 ? "none" : names.map((name) => `"${name}"`).join(", ");

/** The props as the tag reads them, a board's of one kind or of several: what one takes bare and the other by slot, as it was given. */
type Board = Omit<AllocationProps<EastType, never>, "events" | "requests" | "fit" | "check" | "columns"> & {
    readonly events?: AllocationKinds; readonly requests?: unknown; readonly fit?: unknown; readonly check?: unknown; readonly columns?: unknown;
};

/** One kind's own of a prop, and the prop as a refusal names it. */
interface Own { readonly name: string; readonly value: unknown }

/**
 * Each kind's own of a prop: given bare on a board of one kind, or by the kinds' `events` slots.
 *
 * @param prop - The prop
 * @param given - What the app gave
 * @param slots - The kinds' `events` slots
 * @returns Each kind's own, by its slot; its value `undefined` where it is given none
 * @throws {Error} When it is bare on a board of several kinds, or names a slot that is none of them
 */
function eachKinds(prop: "fit" | "check" | "columns", given: unknown, slots: readonly string[]): (slot: string) => Own {
    if (given === undefined || given === null || typeof given !== "object" || given instanceof Expr || Array.isArray(given)) {
        if (slots.length > 1 && given !== undefined) {
            throw new Error(`Allocation: \`${prop}\` is each kind's own on a board of ${slots.length} — ${prop}={{ ${slots.map((slot) => `${slot}: …`).join(", ")} }}`);
        }
        return (slot) => ({ name: slots.length > 1 ? `${prop}.${slot}` : prop, value: given });
    }
    const other = Object.keys(given).find((name) => !slots.includes(name));
    if (other !== undefined) throw new Error(`Allocation: \`${prop}\` is each kind's own, by its \`events\` slot — ${quoted(slots)} — and it names "${other}"`);
    return (slot) => ({ name: `${prop}.${slot}`, value: (given as Readonly<Record<string, unknown>>)[slot] });
}

/**
 * The board's requests, by slot: a declaration with none goes under `requests`.
 *
 * @param given - The `requests` prop
 * @param kinds - How many booking kinds the board has
 * @returns The declarations by slot, and whether they were given with none
 * @throws {Error} When one is no `Allocation.requests`, or a board of several kinds is given one with no slot
 */
function requestsBySlot(given: unknown, kinds: number): { readonly bare: boolean; readonly slots: Readonly<Record<string, AllocationRequests>> } {
    if (isAllocationRequests(given)) {
        if (kinds > 1) {
            throw new Error(`Allocation: \`requests\` is by slot on a board of ${kinds} kinds, each under the slot its kind's \`request.of\` names — requests={{ <requests>: ${REQUESTS}, … }}`);
        }
        return { bare: true, slots: { requests: given } };
    }
    if (given === undefined || given === null || typeof given !== "object" || given instanceof Expr) {
        throw new Error(`Allocation: \`requests\` is ${REQUESTS} over the app's rows — every request the day may book` +
            (given instanceof Expr ? " — Allocation.Types.Request values are gone" : ""));
    }
    const slots = given as Readonly<Record<string, AllocationRequests>>;
    for (const [slot, requests] of Object.entries(slots)) {
        if (!isAllocationRequests(requests)) throw new Error(`Allocation: requests.${slot} is ${REQUESTS} over the app's rows — every request the day may book`);
    }
    return { bare: false, slots };
}

/**
 * The `requests` slot a booking kind books from: the one its `request.of` names, or the only one there is.
 *
 * @param place - The kind's place
 * @param requests - The board's requests ({@link requestsBySlot})
 * @param alone - Whether the kind is the board's only one, whose `request` may be its field's name alone
 * @returns The slot
 * @throws {Error} When it names no slot there is
 */
function requestsSlotOf(place: AllocationPlace, requests: ReturnType<typeof requestsBySlot>, alone: boolean): string {
    const slots = Object.keys(requests.slots), of = place.kind.requestsOf;
    if (of === undefined && alone && slots.length === 1) return slots[0]!;
    if (of !== undefined && slots.includes(of)) return of;
    if (requests.bare) {
        throw new Error(`Allocation: events.${place.slot} books from the \`requests\` slot "${of}", and \`requests\` is one declaration with no slot — ` +
            "leave `request.of` out, or give it by slot");
    }
    throw new Error(`Allocation: events.${place.slot} books from a \`requests\` slot — request: { field, of }, of one of ${quoted(slots)}, and it names ${of === undefined ? "none" : `"${of}"`}`);
}

/**
 * Refuses two of a board's slots of one name: the slice names a source after each, and the rail reads and narrows
 * by it.
 *
 * @param slots - Each slot, with the prop it is under
 * @throws {Error} Naming the slot and the props
 */
function oneNameEach(slots: readonly (readonly ["events" | "resources" | "requests", string])[]): void {
    const seen = new Map<string, string>();
    for (const [prop, slot] of slots) {
        if (slot === SCHEDULE_REFERENCE) {
            throw new Error(`Allocation: the slice's \`reference\` source is the record the check reads beside the bookings — name ${prop}.${slot} otherwise`);
        }
        const before = seen.get(slot);
        if (before !== undefined) {
            throw new Error(`Allocation: the slice names a source after each slot of \`events\`, \`resources\` and \`requests\`, and "${slot}" is one of \`${before}\` and of \`${prop}\` — ` +
                "give each a name of its own");
        }
        seen.set(slot, prop);
    }
}

/**
 * The app's columns over its booking row, as bytes.
 *
 * @param columns - The columns, if given
 * @param rowType - The booking row type
 * @returns The columns, as the payload carries them
 * @throws {Error} For a key listed twice
 */
function columnsOver(columns: readonly AllocationColumn<EastType>[] | undefined, rowType: EastType): ExprType<typeof AllocationColumnType>[] {
    const keys = new Set<string>();
    return (columns ?? []).map(column => {
        if (keys.has(column.key)) throw new Error(`Allocation: duplicate column ${column.key}`);
        keys.add(column.key);
        // An author's accessor may return a subtype (a tone of one case): widened to the column's type here.
        const text = East.function([rowType], StringType, (_$, row) => East.as(column.text(row), StringType));
        const tone = column.tone === undefined ? undefined
            : East.function([rowType], OptionType(StatusTokenType), (_$, row) => East.as(column.tone!(row) as never, OptionType(StatusTokenType)));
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
}

/**
 * The library's tabs, each once.
 *
 * @param tabs - The `library` prop, if given
 * @param requests - The board's requests ({@link requestsBySlot})
 * @returns The tabs, as the payload carries them
 * @throws {Error} For a tab that is none of the library's, one listed twice, and a Requests tab naming no slot there is
 */
function libraryTabs(tabs: readonly AllocationLibraryDeclaration[] | undefined, requests: ReturnType<typeof requestsBySlot>): ExprType<typeof AllocationLibraryTabType>[] {
    const slots = Object.keys(requests.slots);
    const seen = new Set<string>();
    return (tabs ?? []).map(tab => {
        if (tab.kind !== "requests" && tab.kind !== "resources") {
            throw new Error(`Allocation: a library tab is Allocation.library.requests() or Allocation.library.resources() — and this one is ${String(tab.kind)}`);
        }
        const of = tab.of ?? (slots.length === 1 ? slots[0] : undefined);
        if (tab.kind === "requests" && (of === undefined || !slots.includes(of))) {
            throw new Error("Allocation: a Requests tab lists one of the board's `requests` slots — Allocation.library.requests(slot), " +
                `slot one of ${quoted(slots)} — and this one names ${of === undefined ? "none" : `"${of}"`}`);
        }
        const name = tab.kind === "resources" || requests.bare ? tab.kind : `${tab.kind} "${of}"`;
        if (seen.has(name)) throw new Error(`Allocation: duplicate library tab ${name}`);
        seen.add(name);
        return East.value(tab.kind === "resources" ? variant("resources", null) : variant("requests", of!), AllocationLibraryTabType);
    });
}

/**
 * Validates the declarations and assembles the Allocation's interface. View
 * and interaction behaviour belong to the renderer, not this factory.
 *
 * @typeParam E - The booking kinds, by slot
 * @param props - The props of a board of several booking kinds
 * @returns The closed payload
 * @throws {Error} As the one-kind form does
 * @internal
 */
export function createAllocationPayload<E extends AllocationKinds>(props: AllocationKindsProps<E>): ExprType<typeof AllocationPayloadType>;
/**
 * Validates the declarations and assembles the Allocation's interface. View
 * and interaction behaviour belong to the renderer, not this factory.
 *
 * @typeParam R - The app's booking row type
 * @typeParam P - The reference record's row type, if the slice has one
 * @param props - The board's props
 * @returns The closed payload
 * @throws {Error} Naming the change to make (B4): a removed prop — `arrivals`, `days`, `window`, `lanes`, `publish`, `quantity`,
 *   `resources` as values, `inspector={{ bin }}`, `labels.event`, `labels.arrival` or `labels.bin`; `events` holding no kind; a booking kind with
 *   no lane (`resource`) or no `allocations`, or whose slot, lanes' slot or resources' slot names a source of the slice twice;
 *   `resources` holding other than the lanes' kind and the resources' kind, one read a window at a time, resources keyed
 *   by anything but String, or a resources kind with no `min` or `max`; `requests` that is not `Allocation.requests`, or gives no `hold` beside resources that
 *   keep no stock, and its `values` returning another struct than the booking kind's own fields; `periods` that is not `Schedule.periods`; a
 *   `fit` that is not `Func.bind` of a function from `FitRequest()` to `FitResult()` over the bookings' key type — or, where the resources keep
 *   stock, from `StockFitRequest()` to `StockFitResult` — naming what it
 *   asks and answers (east-workspace#1624, #1709); an `optimise` that is not `Func.bind` of a function from `OptimiseRequest` to `OptimiseResult(D)` over the bookings'
 *   record, naming what it asks and answers (#1409, east-workspace#1622), or runs by name of which one holds no function, or changes nothing or what is no booking kind's; `toolbarItems` that is no list of declared items, or that holds an item with an empty key or two with one key (east-workspace#1844); two colourings of one name that cannot be one, or an `initialColor` naming none of them (east-workspace#2172); a `views` that lists nothing, names no layout, or leaves out `view.layout`; a `check` of another type; a library tab or a column key listed twice; a label that is empty; the Table's
 *   bands not starting at 0 and rising within the day; a bookings', lanes' or resources' slot named `reference`, and a `check` that
 *   does not go with the slice's reference record (#1551) — a `reference` source and no check, a check over a reference the
 *   slice holds none of, one over the bookings alone beside one, or one over another reference row type; and as `Schedule`'s checks, the booking kind's build
 *   (`buildAllocation`) and the slice's (`recordSources`) do. Of a board's `panels`: `every` beside them; panels that are not the
 *   board's slots, once each, or whose kind's two are not neighbours; an arrangement that is not drawn yet; resources that need `stock` and give
 *   none; a `view.open` naming no panel, a `viewPeriods` that leaves out `view.period`, and either on a board no panel of which draws a
 *   period; a `horizon` where every resource keeps stock; what is each kind's own given bare to several;
 *   a `request.of`, a `labels.kinds` or a library tab naming no slot there is; two slots of one name; a `reference` source beside stock; and a
 *   panel's `summary` with no title, or whose function is over other booking kinds than the panel's (#2113)
 * @internal
 */
export function createAllocationPayload<R extends EastType, P extends EastType = never>(props: AllocationProps<R, P>): ExprType<typeof AllocationPayloadType>;
export function createAllocationPayload(props: object): ExprType<typeof AllocationPayloadType> {
    return allocationPayloadOf(props);
}

/**
 * The payload of either form of the props ({@link createAllocationPayload}).
 *
 * @param props - The board's props
 * @returns The closed payload
 */
function allocationPayloadOf(props: object): ExprType<typeof AllocationPayloadType> {
    const given = props as Readonly<Record<string, unknown>>;
    const board = props as Board;
    for (const [prop, refusal] of REMOVED) {
        if (given[prop] !== undefined) throw new Error(`Allocation: ${refusal}`);
    }
    if (board.panels !== undefined && board.every !== undefined) {
        throw new Error("Allocation: `every` moves to `panels` — each panel has its own `every`");
    }
    // The app's own items in the toolbar (east-workspace#1844): the option every builder takes, carried as given.
    const appItems = toolbarItemsOf("Allocation", board.toolbarItems);
    if (given["resources"] instanceof Expr) {
        throw new Error("Allocation: `resources` holds Schedule.resources kinds by slot — the lanes' (the booking kind's `resource.of`) and the resources' " +
            "(its `allocations.of`): resources={{ <lanes>: Schedule.resources(rows, { …, offset }), <resources>: Schedule.resources(rows, { …, min, max }) }} — " +
            "Allocation.resources values are gone");
    }
    if (board.inspector !== undefined && typeof board.inspector !== "boolean") {
        throw new Error("Allocation: `inspector` is true or false — a booking's own form is the booking kind's `inspector` (Schedule.events(record, { …, inspector }))");
    }
    const labels = allocationLabels(board.labels);
    const views = viewsProp("Allocation", T.AllocationLayoutType, board.views, board.view?.layout);
    const bands = allocationBands(board.table?.bands);

    // The bookings: one event kind, or several.
    const events = given["events"];
    if (events instanceof Expr || (events !== undefined && (typeof events !== "object" || events === null))) {
        throw new Error(`Allocation: \`events\` holds the bookings, one Schedule.events kind — ${BOOKINGS}; what the board books from is requests={${REQUESTS}}`);
    }
    const entries = Object.entries(board.events ?? {});
    if (entries.length === 0) throw new Error(`Allocation: \`events\` holds the bookings — ${BOOKINGS}`);
    const resources = board.resources ?? {};
    scheduleCheck(resources, board.events as AllocationKinds, "Allocation");
    // Each kind's lanes' slot, its `resource.of`; and its resources', its `allocations.of`.
    const places = entries.map(([slot, kind]): AllocationPlace => {
        if (kind.takes.length === 0) {
            throw new Error(`Allocation: events.${slot} books each booking into one lane — give it a \`resource\`, a String field naming a key of the lanes' kind: ` +
                "resource: { field, of: \"<lanes>\" }");
        }
        if (kind.takes.length > 1) {
            throw new Error(`Allocation: events.${slot} books each booking into one lane — its \`resource\` is a String field naming a key of the lanes' kind, ` +
                `and this one names a kind per case (${kind.takes.join(", ")})`);
        }
        const lanes = kind.takes[0]!;
        // A booking with an amount in each bin is on the one resource its lane is. Any other board of one panel is a kind with
        // no allocations, which `allocationPanelsOf` refuses with what is not drawn yet.
        const allocations = kind.amounts ? lanes : kind.allocationsOf ?? (entries.length === 1 && board.panels?.length === 1 ? lanes : undefined);
        if (allocations === undefined) {
            throw new Error(`Allocation: events.${slot} allocates each booking to resources — give it \`allocations\`, a Dict of String to Float field and the resources' slot: ` +
                "allocations: { field, of: \"<resources>\" }");
        }
        return { slot, kind, lanes, allocations };
    });
    const slots = entries.map(([slot]) => slot);
    const placed = allocationSlotsOf(places);
    const holders = [...new Set(places.map((place) => place.allocations))];
    for (const name of Object.keys(resources)) {
        if (placed.includes(name)) continue;
        throw new Error(places.length === 1
            ? `Allocation: \`resources\` holds the lanes' kind (\`${places[0]!.lanes}\`, the slot events.${places[0]!.slot}'s resource names) and the resources' kind ` +
                `(\`${places[0]!.allocations}\`, the slot its allocations name) — and it holds \`${name}\``
            : `Allocation: \`resources\` holds a kind for each slot the events book into or have allocations on — ${quoted(placed)} — and it holds "${name}"`);
    }
    for (const { slot, allocations } of places) {
        const kind = resources[allocations];
        if (kind === undefined) {
            throw new Error(`Allocation: events.${slot}'s allocations name the slot "${allocations}", and \`resources\` has no slot of that name (${Object.keys(resources).join(", ") || "none"})`);
        }
        if (!isTypeEqual(kind.keyType, StringType)) {
            throw new Error(`Allocation: events.${slot}'s allocations hold String keys of resources.${allocations}, which is keyed by ${printType(kind.keyType)} — key the resources by String`);
        }
    }
    const panels = allocationPanelsOf(board.panels ?? allocationPanelsFor(places, board.every), places, resources);
    // Every slot's kind is there and keyed by String: the lanes' as `scheduleCheck` holds them, the resources' as just checked.
    for (const { lanes, allocations } of places) {
        for (const [name, reads] of [
            [lanes, "the board draws every lane, and slots and checks read every one"],
            [allocations, "fits, checks and totals read every one"],
        ] as const) {
            if (resources[name]!.source === undefined) {
                throw new Error(`Allocation: resources.${name} is read whole — ${reads} — so give the rows as a Dict, usually a record's read(), not a paged read`);
            }
        }
    }
    for (const name of holders) {
        const kind = resources[name]!;
        if (kind.accessors.min === undefined || kind.accessors.max === undefined) {
            throw new Error(`Allocation: resources.${name} gives each resource's \`min\` and \`max\` — ` +
                `Schedule.resources(${name}.read(), { …, min: (k) => k.min, max: (k) => k.max })`);
        }
        allocationStockCheck(name, kind, places);
    }
    // A panel draws a period where its resources keep stock, or its kind has an amount in each bin; one of a day's loads reaches
    // around the plan day, as far as its holds do. A board with none of the first has the plan day alone.
    const periodic = holders.some((name) => resources[name]!.accessors.stock !== undefined || places.some((place) => place.allocations === name && place.kind.amounts));
    for (const [prop, asked] of [["view.period", board.view?.period], ["viewPeriods", board.viewPeriods]] as const) {
        if (asked !== undefined && !periodic) {
            throw new Error(`Allocation: \`${prop}\` is how much time the panels of resources that keep stock, or of a kind with \`amounts\`, show, and this board has neither — ` +
                `leave it out, or give ${holders.map((name) => `resources.${name}`).join(" and ")} a \`stock\``);
        }
    }
    if (board.horizon !== undefined && holders.every((name) => resources[name]!.accessors.stock !== undefined || places.some((place) => place.allocations === name && place.kind.amounts))) {
        throw new Error("Allocation: `horizon` is how far around the plan day the resources that keep no stock reach, and this board has none — its panels show the period, `view.period`");
    }
    const viewPeriods = viewsProp("Allocation", T.AllocationPeriodType, periodic ? board.viewPeriods : ["day"], board.view?.period, "viewPeriods");
    // What the board books from.
    const requests = requestsBySlot(given["requests"], places.length);
    const sources = Object.keys(requests.slots);
    oneNameEach([...slots.map((slot) => ["events", slot] as const), ...placed.map((slot) => ["resources", slot] as const), ...sources.map((slot) => ["requests", slot] as const)]);
    const booksFrom = new Map(places.map((place) => [place.slot, requestsSlotOf(place, requests, places.length === 1)]));
    const unread = sources.find((source) => ![...booksFrom.values()].includes(source));
    if (unread !== undefined) throw new Error(`Allocation: \`requests\` holds "${unread}", which no \`events\` kind books from — name it in one's request: { field, of: "${unread}" }, or leave it out`);
    const periods = board.periods;
    if (periods !== undefined && (periods as { [SCHEDULE_DEF]?: unknown })[SCHEDULE_DEF] !== "periods") {
        throw new Error("Allocation: `periods` is what the board publishes, the app's days or weeks — " +
            "periods={Schedule.periods(Record.bind(days), { every: \"day\", status })}, or { every: \"week\", … } over its weeks");
    }
    const other = Object.keys(board.labels?.kinds ?? {}).find((slot) => !slots.includes(slot));
    if (other !== undefined) throw new Error(`Allocation: \`labels.kinds\` names a kind's \`events\` slot — ${quoted(slots)} — and it names "${other}"`);

    // The fits and the optimiser, each held to the records the board edits: every kind's bookings', and the periods' (#1622,
    // #1624) — a function that reads one lists it in `drafts`.
    const edits = allocationEdits(places.map((place) => place.kind), periods);
    // The colouring it starts with is one its booking kinds or its requests list, the requests' last.
    const initialColor = initialColorOf("Allocation", [
        ...places.map(({ slot, kind }) => ({ slot, color: kind.color })), ...sources.map((slot) => ({ slot, color: requests.slots[slot]!.color })),
    ], board.initialColor);
    // A check reads the slice's reference record beside the bookings where it has one (#1551): CheckContext(R, P).
    const reference = referenceRowType(board.slice, "Allocation");
    const stockHolder = holders.find((name) => resources[name]!.accessors.stock !== undefined);
    if (reference !== undefined && stockHolder !== undefined) {
        throw new Error(`Allocation: the slice's \`reference\` source is read for a check of a day's loads, and resources.${stockHolder} keeps stock, ` +
            "whose check is from Allocation.Types.StockCheckContext(R) — leave the source out");
    }
    const fitOf = eachKinds("fit", given["fit"], slots);
    const checkOf = eachKinds("check", given["check"], slots);
    const columnsOf = eachKinds("columns", given["columns"], slots);
    const checked = slots.some((slot) => checkOf(slot).value !== undefined);
    // Each kind's own: the app's functions over its booking row type, its columns and its nouns.
    const parts = places.map((place) => {
        const { slot, kind, lanes, allocations } = place;
        const stocked = resources[allocations]!.accessors.stock !== undefined;
        const source = booksFrom.get(slot)!;
        const booked = requests.slots[source]!;
        allocationHoldsCheck(booked, resources[allocations]!, kind.amounts);
        const rowType = kind.rowType;
        const row = printType(rowType);
        const fit = fitOf(slot), check = checkOf(slot);
        if (kind.amounts && fit.value !== undefined) {
            throw new Error(`Allocation: \`${fit.name}\` judges what a booking is allocated to, and events.${slot} holds an amount in each bin of its own lane, ` +
                "which the board holds to that resource's `max` a bin — leave it out");
        }
        const binding = kind.amounts ? undefined : allocationFitBinding(fit.value, kind.keyType, edits, stocked, fit.name);
        const unmatched = stocked || (check.value === undefined && checked) ? undefined
            : referenceCheckRefusal(check.value, reference, { builder: "Allocation", context: "Allocation.Types.CheckContext", row });
        if (unmatched !== undefined) throw new Error(unmatched);
        const asked = stocked ? `StockCheckContext(${row})` : `CheckContext(${reference === undefined ? row : `${row}, ${printType(reference)}`})`;
        return {
            place, stocked, source, booked, fit: binding,
            every: panels.find((panel) => panel.slot === lanes)!.every.day,
            check: check.value === undefined ? undefined : overBytes(check.value,
                stocked ? T.AllocationStockCheckContextTypeFor(rowType)
                    : reference === undefined ? T.AllocationCheckContextTypeFor(rowType) : T.AllocationCheckContextTypeFor(rowType, reference),
                ArrayType(T.AllocationIssueType), `Allocation: \`${check.name}\` is an East function from Allocation.Types.${asked} to Array<Allocation.Types.Issue>`),
            // A new booking's own fields, the ones no role maps: each request's `values`, at the booking kind's (B13).
            initial: allocationInitial(booked, kind.allocationValues),
            requestColors: allocationRequestColorsOf(booked),
            columns: columnsOver(columnsOf(slot).value as readonly AllocationColumn<EastType>[] | undefined, rowType),
            labels: allocationKindLabels(board.labels, slot, labels),
        };
    });
    const optimise = allocationOptimiseRuns(board.optimise, places.map(({ slot, kind }) => ({ slot, amounts: kind.amounts })), (run, name, told) => allocationOptimiseBinding(run,
        places.length === 1 ? DictType(places[0]!.kind.keyType, places[0]!.kind.rowType) : scheduleOptimiseRecords(places.map((place) => [place.slot, place.kind])), edits, name, told));
    const library = libraryTabs(board.library, requests);
    const opened = panels.map((panel) => panel.slot);
    const open = allocationOpenOf(board.view?.open, opened);
    // The narrowing: a source per record it narrows, named after what it narrows.
    const lanes = [...new Set(places.map((place) => place.lanes))];
    const narrowing = recordSources(board.slice, {
        builder: "Allocation", names: [...new Set([...slots, ...lanes, ...holders, ...sources, SCHEDULE_REFERENCE])],
        what: `its bookings (${slots.join(", ")}), its lanes (${lanes.join(", ")}), its resources (${holders.join(", ")}), ` +
            `its requests${requests.bare ? "" : ` (${sources.join(", ")})`} and the reference record its check reads`,
    });
    return Expr.block($ => {
        const bound = narrowing.bind($);
        const shown = (name: string) => {
            const source = bound.keys[name];
            return source === undefined ? none : some(source as never);
        };
        return East.value({
            kinds: parts.map(({ place, stocked, source, booked, fit, every, check, initial, requestColors, columns, labels }) => ({
                // The bookings, narrowed through their own source of the slice when the slice has one.
                booking: place.kind.buildAllocation(place.slot, bound.parts[place.slot], stocked),
                lanes: allocationLanesOf(resources[place.lanes]!),
                every, source,
                requests: allocationRequestsOf(booked),
                durations: allocationDurationsOf(booked),
                requestColorings: requestColors.colorings,
                requestColors: requestColors.colors,
                booked: allocationBookedOf(booked),
                initial,
                narrowed: { lanes: shown(place.lanes), requests: shown(source) },
                fit: fit === undefined ? none : some(fit),
                check: check === undefined ? none : some(check),
                columns, labels,
            })),
            holders: new Map(holders.map((name) => [name, {
                resources: allocationResourcesOf(resources[name]!),
                stocks: resources[name]!.accessors.stock === undefined ? none : some(allocationStocksOf(resources[name]!)),
                narrowed: shown(name),
            }])),
            panels,
            periods: periods === undefined ? none : some(periods.build()),
            optimise,
            reference: reference === undefined ? none : some(scheduleReference(bound.parts[SCHEDULE_REFERENCE]!, reference, "Allocation")),
            rules: { under: board.rules?.under ?? true },
            initialColor, colorReadOnly: board.colorReadOnly ?? false,
            toolbarItems: appItems,
            library,
            inspector: board.inspector ?? false,
            slice: narrowing.chrome,
            settings: {
                layout: variant(board.view?.layout ?? firstView(["timeline", "table"] as const, board.views), null), views, date: board.view?.date === undefined ? none : some(board.view.date),
                horizon: { before: board.horizon?.before ?? variant("days", 3.0), after: board.horizon?.after ?? variant("days", 10.0) },
                period: variant(board.view?.period ?? firstView(ALLOCATION_PERIODS, board.viewPeriods), null), viewPeriods, open: [...open],
                title: board.title ?? "Allocation", readOnly: board.readOnly ?? false, autosave: board.autosave ?? false, weekStart: variant(board.week?.start ?? "monday", null),
                searchRecords: board.searchRecords ?? true,
            },
            id: board.id === undefined ? none : some(board.id),
            labels, stock: allocationStockLabels(board.labels),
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
    allocationHoldsCheck(config.requests, config.resources);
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

/**
 * Declares a Requests tab.
 *
 * @param of - The `requests` slot it lists, on a board whose requests are by slot
 * @returns The tab
 */
function allocationRequestsTab(of?: string): AllocationLibraryDeclaration { return of === undefined ? { kind: "requests" } : { kind: "requests", of }; }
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
    /** Renders a board of several booking kinds, each under its slot, over the app's own records. */
    <E extends AllocationKinds>(props: AllocationKindsProps<E>): UIElement;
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
    /** The arithmetic of resources that keep stock: what the board draws, and what the app's fit judges a placement by. */
    stock: {
        /** `(Stock, Array<StockMove>, at) → Float`: what a resource has at an instant, on from its count or back from it. */
        opening: typeof allocationOpening;
        /** `(opening, moves, from, to) → StockCourse`: before and after each move, in time order. */
        course: typeof allocationCourse;
        /** `(StockCourse, Array<Interval>) → Array<Float>`: the figure in each bin, the most the resource has in it. */
        figures: typeof allocationFigures;
        /** `readings({ key? })`: `(StockFitRequest, StockFitContext) → Array<StockReading>`, what each placement finds and leaves for the rest of its day. */
        readings: typeof allocationStockReadings;
        /** `(StockReading, unit) → Fit`: the built-in rule, refusing more than the most, too little there, and a draw left short. */
        rule: typeof allocationStockRule;
        /** `answer({ key? })`: `(request, context, rule, basis) → StockFitResult`, a stock fit's whole answer. */
        answer: typeof allocationStockAnswer;
    };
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
        /** An `OptimiseRequest`, and the `decision` picked: what a function that serves several of the board's `optimise` runs is asked. */
        OptimiseDecisionRequest: typeof AllocationOptimiseDecisionRequestType;
        /** A reservation, a booking's roles but its request: what the booking kind's `values` gives its own fields from (#1526). */
        NewBooking: typeof ScheduleAllocationNewBookingType;
        /** What a resource was last counted at, and when: what a resource kind's `stock` returns. */
        Stock: typeof T.AllocationStockType;
        /** Whether an allocation lands on its resource (`in`) or is drawn from it (`out`). */
        Flow: typeof T.AllocationFlowType;
        /** The period the board shows: a day, a week or a month. */
        Period: typeof T.AllocationPeriodType;
        /** One allocation as stock moving: what a stock fit's function makes of the bookings it reads. */
        StockMove: typeof T.AllocationMoveType;
        /** One move in a resource's course: what it has before and after it. */
        StockStep: typeof T.AllocationStepType;
        /** One resource's stock over a stretch of time. */
        StockCourse: typeof T.AllocationCourseType;
        /** `StockCandidate({ key? })`: one placement asked about, its booking by the bookings' key type. */
        StockCandidate: typeof T.AllocationStockCandidateTypeFor;
        /** `StockFitRequest({ key? })`: what the fit of a kind whose resources keep stock is asked. */
        StockFitRequest: typeof T.AllocationStockFitRequestTypeFor;
        /** A stock fit's answer: each placement's verdict, by its index. */
        StockFitResult: typeof T.AllocationStockFitResultType;
        /** What a stock fit's function read: the counts, the most each resource takes, and every move. */
        StockFitContext: typeof T.AllocationStockFitContextType;
        /** What a placement finds on its resource and leaves for the rest of its day: what a rule judges. */
        StockReading: typeof T.AllocationStockReadingType;
        /** `StockCheckContext(R)`: what the `check` of a kind whose resources keep stock is given. */
        StockCheckContext: typeof T.AllocationStockCheckContextTypeFor;
        /** One column of a panel, a bin or a lane: what its summary has a bar for. */
        SummaryColumn: typeof T.AllocationSummaryColumnType;
        /** `SummaryContext({ <slot>: R })`: what a panel's `summary` is worked out from, over each booking kind on it. */
        SummaryContext: typeof T.AllocationSummaryContextTypeFor;
        /** One column's bar: its parts by stage, what it is held to, its label and its tone. */
        SummaryBar: typeof T.AllocationSummaryBarType;
        /** The few words that sum a summary up. */
        SummaryNote: typeof T.AllocationSummaryNoteType;
        /** What a panel's `summary` answers: a bar for each column, and its note. */
        Summary: typeof T.AllocationSummaryType;
    };
}

/**
 * Books a day's requests into timed lane slots and allocates each booking to
 * resources, over the app's own records, in an internal BuilderFrame: its
 * resource kinds side by side, a panel each, joined by links, over one booking
 * kind or several.
 *
 * @param props - The bookings, the lanes and resources, the requests and the fit, and the optional panels, days, check, library, inspector and narrowing
 * @returns The Allocation extension
 * @remarks Every gesture is one undo step; Save sends each record's changes as its own request, and Publish saves, then the day's status. Issues never block either. Below 480px of main the same commands are explicit card actions.
 */
export const Allocation: AllocationNamespace = Object.assign(
    (props: object): UIElement => AllocationComponent.Root(allocationPayloadOf(props)),
    {
        requests: allocationRequests, context: allocationContext, fit: allocationFit, loads: allocationLoads, candidates: allocationCandidates, answer: allocationAnswer,
        lookahead: allocationLookahead, check: allocationCheck, slots: allocationSlots,
        stock: {
            opening: allocationOpening, course: allocationCourse, figures: allocationFigures, readings: allocationStockReadings, rule: allocationStockRule,
            answer: allocationStockAnswer,
        },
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
            OptimiseDecisionRequest: AllocationOptimiseDecisionRequestType,
            NewBooking: ScheduleAllocationNewBookingType,
            Stock: T.AllocationStockType, Flow: T.AllocationFlowType, Period: T.AllocationPeriodType, StockMove: T.AllocationMoveType,
            StockStep: T.AllocationStepType, StockCourse: T.AllocationCourseType, StockCandidate: T.AllocationStockCandidateTypeFor,
            StockFitRequest: T.AllocationStockFitRequestTypeFor, StockFitResult: T.AllocationStockFitResultType,
            StockFitContext: T.AllocationStockFitContextType, StockReading: T.AllocationStockReadingType,
            StockCheckContext: T.AllocationStockCheckContextTypeFor,
            SummaryColumn: T.AllocationSummaryColumnType, SummaryContext: T.AllocationSummaryContextTypeFor, SummaryBar: T.AllocationSummaryBarType,
            SummaryNote: T.AllocationSummaryNoteType, Summary: T.AllocationSummaryType,
        },
    },
);
