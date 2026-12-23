/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Plan's canvas — `Plan.Root`, which assembles the canvas's root
 * ({@link PlanRootType}): its rows over `data`, its axis, links, editing
 * session and the rest. `<Plan>` carries it in its payload (#1191),
 * beside the event kinds and their resources.
 *
 * @packageDocumentation
 */

import {
    type EastType,
    type ExprType,
    type SubtypeExprOrValue,
    East,
    Expr,
    ArrayType,
    BlobType,
    BooleanType,
    DictType,
    FunctionType,
    IntegerType,
    NullType,
    OptionType,
    SetType,
    StringType,
    StructType,
    isTypeEqual,
    printType,
    ref,
    toEastTypeValue,
    variant,
    some,
    none,
    type option,
    type ValueTypeOf,
} from "@elaraai/east";
import {
    DensityType,
    PickBindType,
    StatusValueType,
    UIComponentType,
    type DensityLiteral,
    type PagedSourceLike,
    type StatusValueLiteral,
} from "@elaraai/east-ui";
import {
    EditingApplyResultType,
    EditingChangeSetTypeFor,
    EditingDraftFieldType,
    EditingPatchEventTypeWith,
    EditingReadinessType,
    EditingWireApplyType,
    CarriedEntryType,
    CarriedWindowType,
    buildCarriedRowSource,
    buildPagedWindow,
    buildWireApply,
    buildWireObserver,
    buildWireToDraft,
    checkedEditingCallback,
    resolveRowSource,
    resolveTag,
    withEditingSave,
    type EditingSaveExpr,
    type EditingWireToDraftType,
    type RecordSlicesChromeType,
    type ResolvedRowSource,
} from "@elaraai/east-ui/internal";
import {
    PlanAxisType,
    PlanGrainType,
    type PlanGrainLiteral,
    PlanLinkType,
    PlanRowIdType,
    PlanGroupToggleEventType,
    PlanFooterItemType,
    PlanStyleType,
    PlanElementRefType,
    PlanBlocksType,
    PlanRowsType,
    PlanUiBindType,
    PlanEditingType,
    PlanReadyEntryType,
    PlanWriteRequestType,
    PLAN_PAGE_SIZE,
    type PlanAxisKindLiteral,
    type PlanAxisInput,
    type PlanBlocksValue,
} from "./types.js";
import { Record, recordSourcesOf } from "../bind/record.js";
import { orderedPlanSource, type PlanSeriesApply } from "./ordered-source.js";
import { PlanRootType } from "./ir.js";
import { WINDOWLESS_AXES, axisKindOf, axisResolutionsOf } from "./builders.js";
import { checkPlanNested, nestedPartOf, planNestedIndex, type PlanNestedIndex, type PlanNestedRead } from "./nested-checks.js";
import { planNestedRestatement } from "./nested-patch.js";
import { PlanNestedLevelType, PlanNestedType, PlanWalkType, planNestedShaded, planNestedShadedScalar, planNestedUses } from "./nested-read.js";
import { buildPlanTreeSeam, checkPlanTree, type PlanTreeSeamType } from "./tree-read.js";
import { pickRefusal, planSeriesTitles, planShown, type PlanShown } from "./pick.js";
import { PlanCanDropType } from "./candidate.js";
import {
    checkSeries, planLandings, planSeriesDrawn, planSeriesWithin, planTreeOf, seriesApplyFn, seriesWalkFn, seriesWriteFn, PlanCarriedType, PlanHiddenType,
    type PlanSeriesInput,
} from "./series.js";


// ============================================================================
// Root
// ============================================================================

/**
 * The record a Plan's rows save through (#1541, U4): the record they are read from, bound with its patch mutation —
 * what `Record.bind(record)`, its record declaring `patch: mutation.patch()`, returns for a `Dict`.
 */
export interface PlanRecordHandle {
    /** The record's entries. */
    read: (...args: never[]) => Expr<DictType<EastType, EastType>>;
    /** The record's binding. */
    binding: unknown;
}

/**
 * The canvas's editing session (#880) — the Sheet's, over the canvas's entries:
 * every dropped card and every moved or resized element (#825) is a DRAFT of
 * the entry it was made on, each gesture one undoable transaction, and Save
 * one checked, idempotent batch against the base the drafts began from.
 *
 * @remarks
 * `<Plan>` builds it from its props (#1541, U4): `record`, the Plan's one save
 * door, with `onPatch` and `ready`. A Plan over `data` that is no record does
 * not edit. The canvas's own declaration, which `Plan.Root` takes, has the seam
 * under `record` too: `onApply`, the commit itself, which a record's is built
 * as (`Record.onApply(record, { keyed: true })`) and a test of the wire may
 * give of its own.
 *
 * The entries are `data`'s top-level entries: a gesture on a row at any depth
 * drafts the entry its row came from (the whole subtree rides in it), and the
 * canvas draws a draft by deriving the entry's rows again — exactly what
 * Save leaves. The callbacks are East functions over the canvas's own entry
 * type `R` and key type `K`:
 *
 * - `record` commits a batch to the record the entries are read from, through
 *   its patch door, each change its entry's insert, update or delete by key.
 *   Its base is the inline `Dict`'s snapshot, or a paged source's revision; a
 *   batch against a record that moved is refused, never rebased. The session
 *   can hand the same batch over as the draft of that commit (#1620): the
 *   record's Save carries its draft form.
 * - `onApply(Editing.Types.ChangeSet(R, K)) → Editing.Types.ApplyResult` is the
 *   commit as a function, sync or async, which has no draft form — or the Save
 *   with its draft form that `Record.onApply(record, { keyed: true })` answers,
 *   which is what `record` gives. Exclusive with `record`.
 * - `onPatch(Plan.Types.PatchEvent(R))` observes every gesture.
 * - `ready(R, K) → Editing.Types.Readiness` is the author's check over one
 *   drafted entry; a refusal holds Save and names the entry.
 *
 * @property record - The record the entries are read from, bound with its patch mutation: what Save commits to
 * @property onApply - Commit one checked batch (sync or async): the seam `record` fills
 * @property onPatch - Observe every gesture
 * @property ready - The author's readiness check over a drafted entry
 */
export interface PlanEditingConfig {
    /** The record the entries are read from, bound with its patch mutation — `Record.bind(record)`: Save commits each batch to it by key. Exclusive with `onApply`. */
    record?: PlanRecordHandle;
    /** Commit one checked batch — `Fn(Editing.Types.ChangeSet(R, K)) → Editing.Types.ApplyResult`, sync or async, or
     *  the Save with its draft form that `Record.onApply(record, { keyed: true })` answers: the seam `record` fills. */
    onApply?: ExprType<EastType> | EditingSaveExpr;
    /** Observe every gesture — `Fn(Plan.Types.PatchEvent(R)) → Null`. */
    onPatch?: ExprType<EastType>;
    /** The author's check over one drafted entry — `Fn(R, K) → Editing.Types.Readiness`. */
    ready?: ExprType<EastType>;
}

/**
 * A whole-value bind handle (`State.bind` / `Data.bind` / `Record.bind`) over a
 * keyed collection — accepted as `data`. The canvas reads it as the inline arm.
 */
export interface PlanBindHandle {
    /** The handle's read. */
    read: (...args: never[]) => Expr<DictType<EastType, EastType>>;
}

/**
 * The canvas's configuration — {@link createPlanRoot}'s (`Plan.Root`), and
 * what `<Plan>` takes for its rows over `data` (#1191).
 *
 * @remarks
 * `K` is the canvas's axis kind, inferred from `axis` ALONE (`series` is a
 * `NoInfer` site): a `Plan.axis.number(...)` fixes `K = "number"`, and every
 * series in the array must then carry a kind within it — a `"time"` series
 * is a compile error at the tag. An erased axis (a `$.let`-bound expression,
 * a variant value) leaves `K` at every kind, so the render-time diagnostic
 * decides; an erased series (`$.const`-bound list, East expression) is
 * accepted on any axis for the same reason.
 *
 * @typeParam K - The canvas's axis kind — inferred from `axis`
 * @property axis - The shared axis declaration (`Plan.axis` / `.time` / `.number` / `.ordinal`)
 * @property data - The source — a `Dict<K, R>` value/expression, a bind handle over one, or a paged source of one; pairs with `series`
 * @property series - The row series over `data` — `Plan.series.*` values; the list IS the layout
 * @property hidden - The keys of the series off to start (#1541, U3): any series of `series`, nested or not, or a member of a `views` or a case of a `kinds`
 * @property picked - The State key the series' pick is kept under, where they are picked: what `<Plan>` gives where its library lists the Series tab
 * @property links - The link graph (R1) — run-edge quantity links (`Plan.link` values)
 * @property grain - Initial grain (`"group"` / `"resource"`; default resource)
 * @property popover - Generalized click-popover resolver over the element ref (`none` result ⇒ no surface)
 * @property hover - Generalized hovercard resolver over the element ref (`none` result ⇒ no surface)
 * @property expandRender - The R2 developer render for rows declaring `expand` (called with the row's id)
 * @property expandGutter - The R2 gutter render — fills the expanded row's grown gutter cell (called with the row's id)
 * @property editing - The editing session (#880) — every dropped card, move and resize a draft, saved as one checked batch; `<Plan>` builds it from `record`, `onPatch` and `ready` (#1541)
 * @property footer - Status-footer items
 * @property id - DnD target identity — what a Library beside the Plan reaches it by
 * @property sources - The ids of the Libraries beside the Plan whose cards it takes; its own library panel's need none
 * @property canDrop - The drop veto (#1541, U7): what a drop would do (`Plan.Types.Candidate`) to its refusal's message, said on the ghost — consulted where a drag rests and again before its drop becomes a draft
 * @property onSelect - Row click (selection)
 * @property onElementClick - A click on any element — run, tile, mark, chip, cell or link ribbon — by its ref (#824)
 * @property onGroupToggle - A row with children expanded or collapsed
 * @property onGrainChange - Grain segment change
 * @property ui - A bound interaction state (`State.bind` at `Plan.Types.UiState`, #824)
 * @property style - Sizing, density and gutter width
 * @property rightAxis - The right axis's rail (#1750): a column after every row's plot, where a chart row's right axis reads its numbers
 */
export interface PlanConfig<K extends PlanAxisKindLiteral = PlanAxisKindLiteral> {
    /** The shared axis declaration (`Plan.axis` / `.time` / `.number` / `.ordinal`) — fixes the canvas kind `K`.
     *  A time or number axis states its `window`, or a source of the Plan's `slice` holds it in its `range`
     *  (#1344) — an event kind's or a tab's, never the canvas's rows' — there is no fit to the data (#822), inline or
     *  paged. */
    axis: PlanAxisInput<K>;
    /** The source — a KEYED collection: a `Dict<K, R>` value or expression (a
     *  `$.let`-bound map, `Data.bind(...).read()`) or a whole-value bind handle
     *  over one (`data={handle}`) for the INLINE arm, or a `$.let`-bound paged handle over one
     *  (`Data.bindPaged(ops)`) for the PAGED arm; the East type is the
     *  discriminant. Any key type: a row's path
     *  starts with its entry's key (the String itself, any other key as its
     *  `.east` text), so the canvas is addressed by the keys the source is
     *  searched and windowed by. Entries may be any East type — a struct, a
     *  recursive node, or a collection (`groupToDicts`' groups).
     *
     *  A positional collection is refused — key it at the call site with
     *  `rows.toDict((_$, r) => r.id)`, which makes the choice explicit. */
    data: SubtypeExprOrValue<DictType<EastType, EastType>> | PlanBindHandle | PagedSourceLike;
    /**
     * How the canvas pages its rows (#1714): `entries`, how many of the rows' entries it reads, and makes rows for, at
     * a time — {@link PLAN_PAGE_SIZE} (200) without it. Rows held whole are not paged, so it changes nothing for them.
     *
     * @remarks
     * Under `Plan.series.group` an entry is a group with every row it nests: where each holds hundreds of rows, give 1
     * or a few, and the canvas makes rows only for the groups near the view. Every other group stands as a band of its
     * height, estimated from the windows read, until the view nears it — so a group far off shows no header row until
     * then, and the scroll bar moves as groups of very different sizes are read. A whole number of 1 or more.
     */
    paging?: {
        /** How many of the rows' entries a window holds: a whole number of 1 or more. */
        entries?: number;
    };
    /** The row series over `data` — `Plan.series.*` values, a TS array or an
     *  East expression of `ArrayType(Plan.Types.Series(R))`.
     *
     *  The list IS the layout (#822): each series contributes one contiguous
     *  block, top to bottom in declared order, its rows in source order, each
     *  parent followed by its subtree. Series keys must be unique across the
     *  whole series tree — a TS array is checked here.
     *
     *  Every series' axis kind must lie within the axis's (`K`): a `"time"`
     *  series on a `"number"` axis fails to compile here. */
    series?: PlanSeriesInput<NoInfer<K>>;
    /**
     * The keys of the series off to start (#1541, U3) — any series of
     * `series`, nested or not, or a member of a `views` or a case of a
     * `kinds`, each by its one key.
     *
     * @remarks
     * Where the Plan's library lists `Plan.library.series()` the series are
     * picked: the Series tab lists each with its eye, each followed by the
     * series nested in it — a `views` as its members and a `kinds` as its
     * cases, each switched alone — what a viewer switches there is kept under
     * the Plan's `id`, and `hidden` is what a viewer who has switched nothing
     * sees off. A Plan without the tab binds no state, and `hidden` names the
     * series it does not draw. A series off takes what is nested in it with
     * it; a resources series or a case off, the events landing on its rows.
     *
     * A key naming no series, or a `views` or a `kinds` block itself (its
     * members and cases show and hide each alone), is refused as the Plan is
     * built.
     */
    hidden?: readonly string[];
    /**
     * The State key `data`'s series are picked under — what `<Plan>` gives
     * where its library lists the Series tab (#1541, U3), its `id`'s
     * (`planKeys`). With it the canvas binds the pick, carries it for the tab
     * and leaves out what a viewer switches off. A pick is STATE, so such a
     * canvas sits inside a `Reactive`: it binds through `State.bind`, and a
     * bind outside a reactive evaluation promotes the enclosing function to
     * async.
     *
     * @internal
     */
    picked?: string;
    /** The link graph (R1) — run-edge quantity links (`Plan.link` values, map-derivable
     *  from data, their ends `Plan.ref(series, …path)`); the links-focus control gathers a
     *  row's transitive family over it. */
    links?: SubtypeExprOrValue<ArrayType<PlanLinkType>>;
    /** Initial grain (default `"resource"`). */
    grain?: PlanGrainLiteral | SubtypeExprOrValue<PlanGrainType>;
    /** Generalized click-popover resolver — called with the clicked element's
     *  ref (`run` / `event` / `chip` / `mark` / `cell` arm, each carrying the
     *  row's id, or a ribbon's `link` arm); returning `none` opens no surface. */
    popover?: SubtypeExprOrValue<FunctionType<[PlanElementRefType], OptionType<UIComponentType>>>;
    /** Generalized hovercard resolver — the hover twin of `popover`. */
    hover?: SubtypeExprOrValue<FunctionType<[PlanElementRefType], OptionType<UIComponentType>>>;
    /** The R2 developer render — called with the row's id when a row declaring
     *  `expand` focuses; builds the mounted body from captured data /
     *  bind-handles. */
    expandRender?: SubtypeExprOrValue<FunctionType<[PlanRowIdType], UIComponentType>>;
    /** The R2 GUTTER render — an expanded row's gutter cell grows with the row
     *  (one tall cell, top-aligned under the row's name), and this fills the
     *  space that opens up: the identity, measures or controls that only earn
     *  their place once the row has the canvas. Called with the same row id
     *  as `expandRender`. */
    expandGutter?: SubtypeExprOrValue<FunctionType<[PlanRowIdType], UIComponentType>>;
    /** The canvas's editing session (#880) — see {@link PlanEditingConfig}. Without it the canvas takes no gesture: no
     *  card lands and nothing moves. `<Plan>` takes none: it builds the session from its `record`, `onPatch` and `ready`
     *  (#1541). */
    editing?: PlanEditingConfig;
    /** Status-footer items (`end: true` right-aligns). */
    footer?: {
        /** The footer text. */
        text: SubtypeExprOrValue<StringType>;
        /** Optional status tint. */
        tone?: StatusValueLiteral | SubtypeExprOrValue<StatusValueType>;
        /** Right-align the item. */
        end?: boolean;
    }[];
    /** DnD target identity — names the Plan in drag-grammar cell refs, which is how a Library beside the Plan
     *  reaches it: its cards land only on a Plan with an `id` whose `sources` lists it. The Plan's own library
     *  panel needs neither — an author's tab's cards land without them (#1259). A card lands only on a row whose
     *  series declares `edit: { create }` (how it becomes an item, under the id the canvas mints, #1436). The
     *  canvas's own elements move whether or not it has an `id` — where their series declares `edit`, its elements
     *  read with `Plan.items` (#825, #1436). Each is a draft of the editing session, saved through `record`. */
    id?: string;
    /** The ids of the Libraries beside the Plan whose cards it takes (`add`), reached by its `id` — its own
     *  library panel's need none (omit = no Library beside it). */
    sources?: string[];
    /** The drop veto (#1541, U7) — asked what a drop would do (`Plan.Types.Candidate`: an `add` for a card, a
     *  `move` or a `resize` for an element moved, #825, a `remove` for one taken off the canvas) where the drag
     *  rests and again before it becomes a draft; `some(message)` ⇒ the ⊘ invalid stage, the message on the
     *  ghost; a throwing check fails open. */
    canDrop?: SubtypeExprOrValue<PlanCanDropType>;
    /** Row click (selection) — the row's id. */
    onSelect?: SubtypeExprOrValue<FunctionType<[PlanRowIdType], NullType>>;
    /** A click on any element, by its ref (#824) — `run` (`{ row, run }`), `event` (`{ row, event }`),
     *  `mark` (an event mark or a decision diamond, `{ row, mark }`), `chip` (`{ row, chip }`), `cell`
     *  (`{ row, at }` — the bucket's instant, not an index) or a link ribbon's `link` (`{ key, from, to }`).
     *  One function over one variant, as the `popover` / `hover` resolvers are: `ref.match({ … })`. */
    onElementClick?: SubtypeExprOrValue<FunctionType<[PlanElementRefType], NullType>>;
    /** A row with children expanded or collapsed (fires after the in-place swap). */
    onGroupToggle?: SubtypeExprOrValue<FunctionType<[PlanGroupToggleEventType], NullType>>;
    /** Grain segment change (grain is Plan-local state; initial via `grain`). */
    onGrainChange?: SubtypeExprOrValue<FunctionType<[PlanGrainType], NullType>>;
    /**
     * The canvas's interaction state, held by the host (#824) — a
     * `State.bind([Plan.Types.UiState], key, Plan.uiState())` handle.
     *
     * @remarks
     * Bound, the canvas reads it and writes the user's actions back: the
     * selection, the rows folded or opened against what they declare, the
     * charts expanded. Write it from outside to select a row, fold or open one,
     * expand a chart, or — through `focus` — bring a row into view (a deep
     * link, a list beside the canvas); the canvas spends a `focus` request
     * once it has. Unbound, the canvas keeps the state itself and persists the
     * user's folds and charts under its storage key (#813).
     *
     * A write re-renders whatever reads the state, like any `State.bind`: read
     * it in the `Reactive` that renders the canvas only for what depends on it.
     */
    ui?: SubtypeExprOrValue<PlanUiBindType>;
    /** Sizing (#320), density, gutter width. */
    style?: {
        /** Definite height (`"fill"` fills the parent). */
        height?: SubtypeExprOrValue<StringType>;
        /** Max-height cap. */
        maxHeight?: SubtypeExprOrValue<StringType>;
        /** Row rhythm. */
        density?: DensityLiteral | SubtypeExprOrValue<DensityType>;
        /** Gutter width — a CSS px size (`"240px"`; default 240) where the canvas opens. A viewer drags its right rule
         *  between 168 and 360 (widened to take this), and the canvas keeps where they left it. */
        gutterWidth?: SubtypeExprOrValue<StringType>;
    };
    /**
     * The right axis's rail (#1750) — `<Plan … rightAxis />`. On, every row has a column after its plot, so the plot is
     * one width on every row and the date columns run straight down the canvas: a chart row whose series declares a
     * right axis reads its numbers there, any other row leaves it empty, and the ruler leaves a blank cell over it. Off
     * (the default), a right axis reads its numbers inside its plot's right edge.
     *
     * @remarks
     * A chart that declares a right axis never turns it on by itself: a series list that is stored or bound cannot be read
     * as the page is built, and one chart on two axes would narrow every row's plot. A phone's cards have no rail: a card
     * reads its right numbers inside its plot, as it does without one.
     */
    rightAxis?: SubtypeExprOrValue<BooleanType>;
}

/** The source collection a series list's East type reads — its `derive`'s input, when the list's element is a series variant. */
function seriesSourceOf(list: ExprType<EastType>): EastType | undefined {
    const element = (Expr.type(list as unknown as Expr) as { value?: { type?: string; cases?: Record<string, { fields?: Record<string, { inputs?: EastType[] }> }> } }).value;
    if (element?.type !== "Variant") return undefined;
    return element.cases?.["span"]?.fields?.["derive"]?.inputs?.[0];
}

/**
 * Creates the canvas's root — the {@link PlanRootType} value `<Plan>`
 * carries as its payload's `plan` — for the tests and the renderer's own
 * fixtures, which read it whole.
 *
 * @typeParam K - The canvas's axis kind, inferred from `config.axis`; every series must lie within it
 * @param config - The canvas's configuration ({@link PlanConfig})
 * @returns An East expression of {@link PlanRootType}
 * @throws {Error} When `data` is not a keyed source or has no `series`, two series share a key, `hidden` names a key
 *   no viewer could switch back on, the removed `pick` is given, a bound series list reads another key type than
 *   `data`, or the axis states no window — the canvas alone holds no slice, whose sources' ranges are a Plan's window
 *   (`<Plan slice>`, #1344)
 *
 * @remarks
 * Window and resolution have no callbacks by design: they are writes to the
 * ranges and resolutions of a Plan's slice — hosts observe the slice — or,
 * while no source of it holds the window, the canvas's own (#1344). A change
 * to the data — a dropped card, a moved or resized element — is a draft of the
 * editing session, saved as one checked batch (#880, #825).
 */
export function createPlanRoot<K extends PlanAxisKindLiteral = PlanAxisKindLiteral>(config: PlanConfig<K>): ExprType<PlanRootType> {
    if ("pick" in (config as object)) throw new Error(pickRefusal());
    if (config.hidden === undefined && config.picked === undefined) return buildPlanRoot(config, undefined, none);
    // What it shows of its series (#1541, U3), worked out in a block of its own: a pick is bound in it once.
    return Expr.block(($) => buildPlanRoot(config, undefined, none, undefined, undefined,
        planShown($, config.series, config.hidden, config.picked))) as ExprType<PlanRootType>;
}

/**
 * The canvas's configuration with `data` optional (#1191): a Plan of event
 * kinds, or of `rows` alone, has none.
 *
 * @internal
 */
export type PlanCanvasOptions = Omit<PlanConfig, "data"> & { data?: PlanConfig["data"] };

/**
 * Builds the canvas's root (#1191): its rows over `data`, and then `extra`,
 * fixed blocks every window serves alike — or, with no `data`, `extra`
 * alone — and the chrome of the Plan's narrowing, its sources already
 * checked (`recordSources`, #1344).
 *
 * @param config - The canvas's configuration, `data` optional
 * @param extra - The fixed blocks after `data`'s: a Plan's `rows`
 * @param chrome - The chrome of the Plan's `Slice.bindRecords`; `none` with no slice
 * @param rowsNested - The nested part of the Slice's `rows` source, where it gives the canvas its rows
 * @param rowsBinding - The binding the Slice's `rows` source narrows, there: what its nested index is read through
 * @param shown - What it shows of its series (#1541, U3), worked out in the block the root is built in
 *   ({@link planShown}): the pick the Series tab switches them through, and the keys left out, read wherever rows are
 *   made. None, every series shows and nothing picks
 * @returns An East expression of {@link PlanRootType}
 * @throws {Error} As {@link createPlanRoot} does — an axis stating no window is taken beside a slice, a source of which
 *   holds the window in its `range`; and with no `data`, a `series` or `editing`, each of which reads it
 * @internal
 */
export function buildPlanRoot(config: PlanCanvasOptions, extra: ExprType<PlanBlocksType> | undefined,
    chrome: option<ExprType<RecordSlicesChromeType>>, rowsNested?: EastType, rowsBinding?: ExprType<StructType>,
    shown?: PlanShown): ExprType<PlanRootType> {
    // A canvas is DEFINED as data + series (+ the root resolvers) — there
    // is no rows-authoring channel; the IR's inline arm is what inline
    // application collapses to. A Plan of event kinds or `rows` alone has no data.
    if (config.data === undefined && extra === undefined) {
        throw new Error("Plan: `data` is required — a canvas is its data plus the series over it");
    }
    // The removed callbacks and options, named (#880, #1260, #1536) — a plain JS
    // caller would otherwise lose them silently.
    if ("onDrag" in (config as object)) {
        throw new Error(
            "Plan: `onDrag` is removed (#880) — a card dropped on a row is a draft of the editing session: declare " +
            "`edit: { create }` on the series it lands on, and save through `record`, the record the rows are read from");
    }
    if ("review" in (config as object)) {
        throw new Error(
            "Plan: `review` is removed (#1260) — a Plan approves and rejects nothing: its changes are drafts of the " +
            "editing session, undone, redone, discarded or saved together");
    }
    if ("applyMode" in (config as object)) {
        throw new Error("Plan: `applyMode` is removed (#1536) — every edit waits for Save: the Plan's changes are drafts, undone, " +
            "redone, discarded or saved together");
    }
    if (typeof config.editing === "object" && "mode" in config.editing) {
        throw new Error("Plan: `editing.mode` is removed (#1536) — every edit waits for Save: the session's drafts are undone, " +
            "redone, discarded or saved together");
    }
    if (typeof config.editing === "object" && "onUpdate" in config.editing) {
        throw new Error("Plan: `editing.onUpdate` is removed (#1541) — a Plan saves through a record's patch door alone, so one over " +
            "data that is no record does not edit: bind the record the rows are read from and give it as `record` (Record.bind(record), " +
            "its record declaring patch: mutation.patch())");
    }
    if ("pick" in (config as object)) throw new Error(pickRefusal());
    if (config.data === undefined) {
        for (const prop of ["series", "editing"] as const) {
            if (config[prop] !== undefined) {
                throw new Error(`Plan: \`${prop}\` reads \`data\`'s entries — pass \`data\` with it, or place read-only rows with \`rows\``);
            }
        }
    } else if (config.series === undefined) {
        throw new Error("Plan: `data` is laid out by its `series` — give the list, which is the layout: series={[Plan.series.span(…), …]}");
    }
    // There is no fit to the data (#822): every canvas states its window, or
    // its slice holds it, a source's `range` — inline and paged alike — never
    // the canvas's rows' (#1344).
    if (WINDOWLESS_AXES.has(config.axis as object) && chrome.type === "none") {
        throw new Error(
            "Plan: the axis states no `window` and no `slice` is bound — declare the window " +
            "(`Plan.axis({ window: { min, max }, … })`), or bind a slice a source of which holds it in its `range` — " +
            "an event kind's, or a tab's: slice={{ slice: Slice.bindRecords(key, { <kind>: { source, range } }) }}. " +
            "A canvas never fits its axis to the data, so it reads the same inline and paged.",
        );
    }
    // How many of the rows' entries a paged canvas reads, and makes rows for, at a time (#1714).
    const windowEntries = planWindowEntries(config.paging);
    // Over a record's paged rows, each series is held to the rows' nested series index first (#1435): where its slice's
    // `rows` source gives them, or `data` is the record's indexed binding, whose type carries its nested part. Rows paged
    // whole (`Data.bindPaged(dataset)`) are read as #1436 reads them.
    const nested = config.data === undefined ? undefined
        : rowsNested ?? nestedPartOf(Expr.type(East.value(config.data as SubtypeExprOrValue<EastType>) as Expr) as EastType);
    let reads: readonly PlanNestedRead[] = [];
    if (nested !== undefined) {
        // What each series reads is known as the Plan is built, from the list it was given: an East expression of one is
        // a list whose series the build cannot see.
        const declared = config.series;
        const index = planNestedIndex(nested);
        if (index !== undefined && !Array.isArray(declared)) {
            throw new Error("Plan: its rows are read through a nested series index, a cell at a time, by what each series reads — known as the Plan is " +
                "built — and its `series` are an East expression of a list. Give `series` the list itself: [Plan.series.span(…), …]");
        }
        reads = checkPlanNested(declared, { index, axisKind: axisKindOf(config.axis), resolutions: axisResolutionsOf(config.axis) });
    }
    if (config.series !== undefined) checkSeries(config.series, "Plan", axisKindOf(config.axis));
    const treeDecl = planTreeOf(config.series);
    if (treeDecl !== undefined) {
        const bindingExpr = rowsBinding ?? (config.data !== undefined ? East.value(config.data as SubtypeExprOrValue<EastType>) : undefined);
        const bindingType = bindingExpr === undefined ? undefined : Expr.type(bindingExpr as unknown as Expr) as EastType;
        checkPlanTree(treeDecl.meta, treeDecl.memberFacts, bindingType);
    }
    const data = config.data;
    if (data === undefined) {
        return rootOf(config, East.value(variant("inline", extra!), PlanRowsType), undefined, chrome, undefined, undefined, undefined, undefined, undefined, undefined, windowEntries);
    }
    // The canvas applies the list it was given, leaving out what is hidden (#1541, U3): the pick's state where the
    // series are picked, read wherever rows are made, or the keys `hidden` names. A gesture writes the data whichever
    // series show (#1440): the session's writer is built over the whole list, so a number written as its series is
    // switched off — its field leaving with its row — lands, never refused.
    const seriesInput = config.series as PlanSeriesInput;
    const hidden = shown?.hidden;
    // The shared row-source resolution (#567): inline collection, paged
    // source, or a whole-value bind handle — one dispatch, one vocabulary,
    // and the series pipeline is the `make` that turns each window's entries
    // into canvas rows (the single R-erasure point).
    const incoming = resolveRowSource(data, "Plan");
    const ordered = incoming.kind === "ordered" ? orderedPlanSource(incoming) : undefined;
    const resolved = ordered?.resolved ?? incoming;
    // The canvas is KEYED: a row's path starts with its entry's key, which is
    // what keeps the canvas addressable by the keys the source is searched and
    // windowed by (#568). Refuse anything else rather than inventing keys.
    const collectionType = resolved.collectionType as { type: string };
    if (collectionType.type !== "Dict") {
        throw new Error(
            "Plan: `data` must be a keyed collection (`Dict<K, R>`) — a row's path starts with its entry's " +
            "key, so the canvas is addressed the same way the source is (the row space a paged source windows " +
            `and seeks). Got a ${collectionType.type}; key it at the call site, e.g. ` +
            "`data={rows.toDict((_$, r) => r.id)}`.",
        );
    }
    // A series list bound as an East value was built for its declared key
    // type — it must read the source's.
    if (!Array.isArray(seriesInput)) {
        const reads = seriesSourceOf(seriesInput as unknown as ExprType<EastType>);
        if (reads !== undefined && !isTypeEqual(reads, resolved.collectionType)) {
            throw new Error(
                "Plan: the series list is typed for another source than `data` — a list bound as an East value " +
                "(a `$.const` list) is built for the entries' declared key type, String unless a " +
                "series says `keyType`. Declare `keyType` on each series and type the list " +
                "`Plan.Types.Series(R, keyType)`, or pass the series as a TS array, which is built for `data` itself.",
            );
        }
    }
    // Whether a window carries the stored entries its rows were made from (#1599): where the canvas edits rows it pages
    // whole. Its rows stand at the revision they were read at while their windows are read again — after a Save, or
    // another session's write — and an entry read as a gesture runs is read at the revision now, on its way: arriving
    // with its window, it is at hand. Rows read lean beside their nested series index (#1438) hold no whole entry — a
    // gesture reads its row whole, by key — and rows held whole are read from as they are: neither carries any.
    const index = planNestedIndex(nested);
    const carries = config.editing !== undefined && resolved.kind === "paged" && index === undefined;
    const entryId = planEntryId((resolved.collectionType as DictType<EastType, EastType>).key);
    // Over rows read lean beside their nested series index, where every series makes its rows by one walk (#1847): the
    // walk the canvas makes them by — whole — and a window some of them — those a refill names, those under the page's
    // folds — each series' row functions held once.
    const walkFn = index === undefined || ordered === undefined ? undefined : seriesWalkFn(seriesInput, resolved.collectionType);
    return Expr.block(($) => {
        // The series over a collection of the source's rows, written out once (#1541): a canvas makes its rows in
        // several places — each window, each window with the drafts in place, one drafted entry — and every one
        // calls this function, where the series written out at each would copy every series' code into each. What
        // is hidden is read at each call, so a window read later sees what the viewer has switched since. Over rows
        // read lean it is the series' walk where they give one, made whole by the walk held beside it (#1847).
        // Each is bound in a declaration of its own, which is what the payload names it by (#639): bound inside a
        // conditional it is `_N`, and every Plan's payload would differ from what it was by that name alone.
        const { applied, walked, whole } = (() => {
            if (walkFn === undefined) {
                const applied = $.const(seriesApplyFn(seriesInput, resolved.collectionType));
                return { applied, walked: undefined, whole: undefined };
            }
            const walked = $.const(walkFn);
            const whole = $.const(East.value({ named: none, folds: none, depth: 0n, shows: true }, PlanWalkType));
            return { applied: undefined, walked, whole };
        })();
        const apply: PlanSeriesApply = walked === undefined
            ? (source) => applied!(source, hidden ?? East.value(new Set<string>(), PlanHiddenType)) as PlanBlocksValue
            : (source) => walked(source, hidden ?? East.value(new Set<string>(), PlanHiddenType), whole!) as PlanBlocksValue;
        // The canvas's BLOCKS, in layout order (#823): inline, the whole source's;
        // paged, each window's share of every block — one read serves them all.
        // A Plan's `rows` follow as fixed blocks, which every window serves alike.
        const rowsValue = buildCarriedRowSource(
            incoming,
            PlanBlocksType,
            (source) => {
                const blocks = ordered === undefined ? apply(source) : ordered.make(apply, source);
                return extra === undefined ? blocks : blocks.concat(extra);
            },
            !carries ? undefined : ordered !== undefined ? ordered.carried
                : (source) => (source as unknown as ExprType<DictType<EastType, EastType>>).toArray((_$, value, key) => ({ id: entryId(key), entry: East.Blob.encodeBeast(value, "v2") })),
        ) as unknown as ExprType<PlanRowsType>;
        // The rows the Slice's `rows` source narrows, every one (#1541): the record's own entries through the binding the
        // narrowing narrows, made by the same series — what a pane names a resource the narrowing leaves out by, its row
        // read by its key, where the narrowing's own key search finds none of them.
        // Its entries come as the canvas's own do: in an index's order, where the binding serves them so.
        // Only a resource that is an entry of the rows is read by its key among them: with no landing at the top of the
        // series, none is, and the Plan carries no second source of its rows. A series list not known until it runs
        // may hold one.
        const landings = planLandings(seriesInput);
        const named = landings === undefined || landings.some((landing) => landing.top);
        const every = rowsBinding === undefined || !named ? undefined : resolveRowSource(rowsBinding as unknown as SubtypeExprOrValue<EastType>, "Plan");
        const everyOrdered = every?.kind === "ordered" ? orderedPlanSource(every) : undefined;
        const unnarrowed = every === undefined ? undefined
            : buildCarriedRowSource(every, PlanBlocksType, (source) => (everyOrdered === undefined ? apply(source) : everyOrdered.make(apply, source)),
                undefined) as unknown as ExprType<PlanRowsType>;
        const editing = config.editing === undefined ? undefined
            : buildPlanEditing(resolved, seriesInput, apply, config.editing, windowEntries, planNestedIndex(nested));
        // Paged beside their nested series index (#1438): the seam the reader reads the index's cells through, and the window
        // its rows are drawn from with what it read — the binding's, or the one the Slice's `rows` source narrows.
        const binding = (rowsBinding ?? config.data) as unknown as { id: ExprType<StringType>; fill?: { unwrap(): ExprType<EastType> } };
        const uses = index === undefined ? [] : planNestedUses(reads, index);
        // How each series' rows shade past the cap: the share booked, where they draw bars or chips; their values folded,
        // on the scale, ring and format each row's own heat declares (#1828); every other, how many.
        const booked = new Set(uses.filter((use) => use.shade.type === "booked").map((use) => use.series));
        const folded = new Set(uses.filter((use) => use.shade.type === "fold" || use.shade.type === "bars").map((use) => use.series));
        // The shading, written out once (#1828): a window's `rows` and its `refill` both call this one function, where each
        // holding its own wrote it out twice in every such Plan's payload. Plans without `Plan.barCells` use the lean scalar variant.
        const hasBars = uses.some((use) => use.shade.type === "bars");
        const shade = index === undefined || ordered === undefined ? undefined : $.const(hasBars ? planNestedShaded : planNestedShadedScalar);
        // Where every series makes its rows by the walk (#1847), a window's rows by it: every row; some of them again, the
        // rows whose cells changed, which the reader patches in, rather than every row of every entry in the window
        // (#1438); and those that stand under the page's folds — the three reading the window through one reader.
        const windows = walked === undefined || ordered === undefined || shade === undefined ? undefined
            : ordered.nestedWalked($, apply, (source, walk) => walked(source, hidden ?? East.value(new Set<string>(), PlanHiddenType), walk) as PlanBlocksValue,
                binding.fill!.unwrap(), booked, folded, shade);
        const nestedSeam = index === undefined || ordered === undefined || shade === undefined ? undefined : East.value({
            index: index.name,
            source: binding.id,
            tile: variant(index.tile, null),
            // The periods the index keeps each node's totals and the record's totals at, finest first (#1739): a row past
            // the cap shades from one of the first, and the horizon's bars are read at one of the second.
            summary: index.summary.map((period) => variant(period, null)),
            totals: index.totals.map((period) => variant(period, null)),
            uses,
            rows: windows?.rows ?? ordered.nestedRows(apply, binding.fill!.unwrap(), booked, folded, shade),
            refill: windows === undefined ? none : some(windows.refill),
            lazy: windows === undefined ? none : some({
                rows: windows.lazy, series: shownSeries(seriesInput, uses.map((use) => use.series), hidden), levels: shownLevels(seriesInput, hidden),
            }),
        } as never, PlanNestedType) as ExprType<PlanNestedType>;
        const sourceType = resolved.collectionType as DictType<EastType, EastType>;
        const entryType = sourceType.value;
        const keyType = sourceType.key;
        const keyOf = ((keyType as { type: string }).type === "String"
            ? East.function([StringType], StringType, (_$, id) => id)
            : East.function([StringType], keyType, (_$, id) => id.parse(keyType))) as unknown as ExprType<FunctionType<[StringType], EastType>>;
        // Parent-keyed flat-node tree seam (`Plan.series.tree`): built over any paged indexed binding.
        const treeSeam = treeDecl === undefined || ordered === undefined ? undefined : buildPlanTreeSeam({
            meta: treeDecl.meta,
            sourceId: binding.id,
            sourceType,
            keyOf,
            hidden,
            fill: index === undefined || binding.fill === undefined ? undefined : binding.fill.unwrap(),
            shade,
            booked,
            folded,
        });
        // One entry's rows, every series shown (#1815): what the inspector names a group and its nested resources by
        // when their entry is not loaded on the canvas (read by key through `recordSliceRows`), reusing `applied`.
        const rowsOfEntry = East.function([StringType, BlobType], PlanBlocksType, ($2, id, bytes) => {
            const parse = $2.const(keyOf);
            const one = $2.let(new Map(), sourceType);
            $2(one.insert(parse(id), bytes.decodeBeast(entryType, "v2")));
            return (walked === undefined
                ? applied!(one, East.value(new Set<string>(), PlanHiddenType))
                : walked(one, East.value(new Set<string>(), PlanHiddenType), whole!)) as PlanBlocksValue;
        });
        return rootOf(config, rowsValue, editing === undefined ? undefined : ordered?.editing(editing) ?? editing, chrome, nestedSeam, shown, unnarrowed,
            keyType, entryType, rowsOfEntry, windowEntries, treeSeam);
    }) as ExprType<PlanRootType>;
}

/**
 * How many of the rows' entries a paged canvas reads, and makes rows for, at a time (#1714): its `paging.entries`, or
 * {@link PLAN_PAGE_SIZE}.
 *
 * @param paging - The canvas's `paging`
 * @returns The window's size, in entries
 * @throws {Error} Naming the option, for anything but a whole number of 1 or more
 */
function planWindowEntries(paging: PlanConfig["paging"]): number {
    const entries = paging?.entries;
    if (entries === undefined) return PLAN_PAGE_SIZE;
    if (typeof entries !== "number" || !Number.isInteger(entries) || entries < 1) {
        throw new Error(`Plan: \`paging.entries\` is how many of the rows' entries the canvas reads, and makes rows for, at a time — ` +
            `a whole number of 1 or more, and this one is ${typeof entries === "number" ? `${entries}` : typeof entries}`);
    }
    return entries;
}

/**
 * The series a canvas shows of those its nested seam reads (#1847): `() → Set<String>`, the keys of the series `uses`
 * names that the canvas does not leave out as it is called — a series is left out where what is hidden holds its key, or
 * that of any series it is nested in. What the page counts the horizon's bars over, where the rows it holds no longer
 * hold a row of every series.
 *
 * @param series - The `series` input: a list written in place, each series a builder's
 * @param used - The keys of the series the seam's `uses` name
 * @param hidden - The keys the canvas leaves out, read where it is written: the pick's state, or the list `hidden` gave;
 *   none where every series shows
 * @returns The function
 */
function shownSeries(series: PlanSeriesInput, used: readonly string[], hidden: ExprType<PlanHiddenType> | undefined): ExprType<FunctionType<[], SetType<StringType>>> {
    const within = planSeriesWithin(series) ?? new Map<string, readonly string[]>();
    // Each series read, with the keys of the series it is nested in and its own.
    const chains = new Map([...new Set(used)].map((key) => [key, [...(within.get(key) ?? []), key]]));
    return East.function([], SetType(StringType), ($) => {
        const off = $.let(hidden ?? East.value(new Set<string>(), PlanHiddenType), PlanHiddenType);
        const read = $.const(chains, DictType(StringType, ArrayType(StringType)));
        return read.filter((_$2, keys) => keys.every((_$3, key) => off.has(key).not())).keys();
    });
}

/** Each series drawn at one depth beneath the top: how it stands beneath the rows above, and the keys that leave it out. */
const PlanLevelSeriesType = DictType(StringType, StructType({ level: PlanNestedLevelType, chain: ArrayType(StringType) }));

/**
 * The series of each level a canvas's rows stand at beneath the top, as it shows them (#1847): `() → Array<Dict<String,
 * Plan.Types.NestedLevel>>`, for each depth from 1 down — as the walk counts it, the drawn rows above
 * ({@link planSeriesDrawn}) — each series whose rows stand there that the canvas does not leave out as it is called, by
 * its key, with the key of the series whose rows they nest under and how the walk makes them beneath its rows: whole,
 * and however folded. A series is left out where what is hidden holds its key, or that of any series it is nested in.
 * What a canvas whose rows are made a level at a time counts and names the levels it can be open down to by, before it
 * holds the rows of any of them, and what it cuts the rows it holds to new folds by.
 *
 * @param series - The `series` input: a list written in place, each series a builder's
 * @param hidden - The keys the canvas leaves out, read where it is written: the pick's state, or the list `hidden` gave;
 *   none where every series shows
 * @returns The function
 */
function shownLevels(series: PlanSeriesInput, hidden: ExprType<PlanHiddenType> | undefined): ExprType<FunctionType<[], ArrayType<DictType<StringType, PlanNestedLevelType>>>> {
    const drawn = planSeriesDrawn(series) ?? new Map<string, never>();
    const within = planSeriesWithin(series) ?? new Map<string, readonly string[]>();
    // Each depth from 1: each series drawn there, how it stands beneath the rows above, and the keys above it with its own.
    const beneath: Map<string, { level: ValueTypeOf<PlanNestedLevelType>; chain: string[] }>[] = [];
    for (const [key, at] of drawn) {
        if (at.under === undefined) continue;
        while (beneath.length < at.depth) beneath.push(new Map());
        beneath[at.depth - 1]!.set(key, { level: { under: at.under, whole: at.whole, pins: at.pins }, chain: [...(within.get(key) ?? []), key] });
    }
    return East.function([], ArrayType(DictType(StringType, PlanNestedLevelType)), ($) => {
        const off = $.let(hidden ?? East.value(new Set<string>(), PlanHiddenType), PlanHiddenType);
        const levels = $.const(beneath, ArrayType(PlanLevelSeriesType));
        return levels.map((_$2, at) => at.filter((_$3, s) => s.chain.every((_$4, key) => off.has(key).not())).map((_$3, s) => s.level));
    });
}

/**
 * The canvas's root around its rows, its editing session and its narrowing's chrome.
 *
 * @param config - The canvas's configuration
 * @param rowsValue - Its rows: inline blocks, or a paged source of them
 * @param editing - Its editing session over `data`, if it has one
 * @param chrome - The chrome of the Plan's `Slice.bindRecords`; `none` with no slice
 * @param nested - What its paged rows' reader reads of their nested series index, if it reads it (#1438)
 * @param shown - What it shows of `data`'s series (#1541, U3): the pick over them, where they are picked, and each
 *   series' title off the pick's lines, where it holds a list known only as it runs (#1853)
 * @param unnarrowed - Every row the Slice's `rows` source narrows, where it gives the canvas its rows (#1541)
 * @param rowsKeyType - The type of the keys `data` holds its entries by (east-workspace#1696); `undefined` with no `data`
 * @param rowsEntryType - The type of each entry of `data` (#1815); `undefined` with no `data`
 * @param rowsOfEntry - Derives one entry's canvas rows from its key text and beast2 bytes (#1815); `undefined` with no `data`
 * @param windowEntries - How many of the rows' entries a paged canvas reads at a time (#1714)
 * @returns An East expression of {@link PlanRootType}
 */
function rootOf(config: PlanCanvasOptions, rowsValue: ExprType<PlanRowsType>, editing: ExprType<PlanEditingType> | undefined,
    chrome: option<ExprType<RecordSlicesChromeType>>, nested: ExprType<PlanNestedType> | undefined,
    shown: PlanShown | undefined, unnarrowed: ExprType<PlanRowsType> | undefined, rowsKeyType: EastType | undefined,
    rowsEntryType: EastType | undefined, rowsOfEntry: ExprType<FunctionType<[StringType, BlobType], PlanBlocksType>> | undefined,
    windowEntries: number, tree?: ExprType<PlanTreeSeamType>): ExprType<PlanRootType> {
    const pick = shown?.pick;
    const style = config.style;
    const styleValue = style !== undefined
        ? some(East.value({
            height:      style.height !== undefined ? some(style.height) : none,
            maxHeight:   style.maxHeight !== undefined ? some(style.maxHeight) : none,
            density:     style.density !== undefined ? some(resolveTag(style.density, DensityType)) : none,
            gutterWidth: style.gutterWidth !== undefined ? some(style.gutterWidth) : none,
        }, PlanStyleType))
        : none;
    return East.value({
        rows:     rowsValue,
        unnarrowed: unnarrowed !== undefined ? some(unnarrowed) : none,
        rowsKeyType: rowsKeyType !== undefined ? some(toEastTypeValue(rowsKeyType)) : none,
        rowsEntryType: rowsEntryType !== undefined ? some(toEastTypeValue(rowsEntryType)) : none,
        rowsOfEntry: rowsOfEntry !== undefined ? some(rowsOfEntry) : none,
        windowEntries: BigInt(windowEntries),
        links:    East.value(config.links ?? [], ArrayType(PlanLinkType)),
        axis:     config.axis as SubtypeExprOrValue<PlanAxisType>,
        grain:    config.grain !== undefined ? some(resolveTag(config.grain, PlanGrainType)) : none,
        // East.value pins the exact function type (the Schematic `itemHover`
        // pattern), so a resolver's result is the payload's UIComponentType.
        popover: config.popover !== undefined
            ? some(East.value(config.popover, FunctionType([PlanElementRefType], OptionType(UIComponentType))))
            : none,
        hover: config.hover !== undefined
            ? some(East.value(config.hover, FunctionType([PlanElementRefType], OptionType(UIComponentType))))
            : none,
        expandRender: config.expandRender !== undefined
            ? some(East.value(config.expandRender, FunctionType([PlanRowIdType], UIComponentType)))
            : none,
        expandGutter: config.expandGutter !== undefined
            ? some(East.value(config.expandGutter, FunctionType([PlanRowIdType], UIComponentType)))
            : none,
        editing:  editing !== undefined ? some(editing) : none,
        // The library rides as chrome, like the slice rail: the non-generic
        // contract only, since the payload must stay a closed East type.
        pick:     pick !== undefined ? some(East.value(pick, PickBindType)) : none,
        // Each series' title by its key, pick or no pick: what the canvas names a level of its rows by — off the lines the
        // pick holds, where it holds them, so they are made once (#1853).
        seriesTitles: shown?.titles ?? planSeriesTitles(config.series as PlanSeriesInput | undefined),
        slice:    chrome,
        nested:   nested !== undefined ? some(nested) : none,
        tree:     tree !== undefined ? some(tree) : none,
        footer:   (config.footer ?? []).map(f => East.value({
            text: f.text,
            tone: f.tone !== undefined ? some(resolveTag(f.tone, StatusValueType)) : none,
            end:  f.end ?? false,
        }, PlanFooterItemType)),
        id:       config.id !== undefined ? some(config.id) : none,
        sources:  East.value(config.sources ?? [], ArrayType(StringType)),
        canDrop:  config.canDrop !== undefined ? some(config.canDrop) : none,
        onSelect: config.onSelect !== undefined ? some(config.onSelect) : none,
        onElementClick: config.onElementClick !== undefined
            ? some(East.value(config.onElementClick, FunctionType([PlanElementRefType], NullType)))
            : none,
        onGroupToggle: config.onGroupToggle !== undefined ? some(config.onGroupToggle) : none,
        onGrainChange: config.onGrainChange !== undefined ? some(config.onGrainChange) : none,
        ui:       config.ui !== undefined ? some(East.value(config.ui, PlanUiBindType)) : none,
        style:    styleValue,
        rightAxis: config.rightAxis ?? false,
    }, PlanRootType);
}

// ============================================================================
// Editing (#880) — the canvas's side of the shared session
// ============================================================================

/**
 * An entry's id from its key: its key's text — a String key as it is, any other key its `.east` text — the first
 * segment of its rows' paths, and what the editing session's drafts and a window's carried entries are named by.
 *
 * @param keyType - The source's key type
 * @returns The function, on the wire
 */
function planEntryId(keyType: EastType): ExprType<FunctionType<[EastType], StringType>> {
    return ((keyType as { type: string }).type === "String"
        ? East.function([StringType], StringType, (_$, key) => key)
        : East.function([keyType], StringType, (_$, key) => East.print(key))) as unknown as ExprType<FunctionType<[EastType], StringType>>;
}

/**
 * A record's commit of the canvas's batches (#1541, U4): `Record.onApply(record, { keyed: true })`, the record held to
 * the rows it saves — it is the record they are read from, so it holds their entries under their keys.
 *
 * @param record - The record, bound with its patch mutation
 * @param sourceType - The rows' source: `Dict<K, R>`
 * @returns The commit over `Editing.Types.ChangeSet(R, K)`: the Save with its draft form (#1620)
 * @throws {Error} Naming `record` and the remedy: no bound record, one bound to be read alone (`Data.bind`), one that is
 *   no Dict or is not bound with its patch mutation, or one holding other entries than the rows'
 */
function planRecordApply(record: PlanRecordHandle, sourceType: DictType<EastType, EastType>): ExprType<EastType> | EditingSaveExpr {
    const bound = "Plan: `record` is the record the rows are read from, bound with its patch mutation — Record.bind(record), its record declaring patch: mutation.patch()";
    if (!(record instanceof Expr)) throw new Error(`${bound} — and this one is no bound record`);
    const type = Expr.type(record as unknown as Expr) as EastType;
    const fields = type.type === "Struct" ? type.fields as Readonly<globalThis.Record<string, EastType>> : undefined;
    const read = fields?.["read"];
    if (read === undefined || read.type !== "Function") throw new Error(`${bound} — and this one is ${printType(type)}`);
    const recordType = read.output as EastType;
    if (!isTypeEqual(recordType, sourceType)) {
        throw new Error("Plan: `record` saves the rows by key, so it is the record they are read from — and this record holds " +
            `${printType(recordType)} where the rows are ${printType(sourceType)}`);
    }
    // Its writes: a handle bound to be read alone — Data.bind's — has none. One with no patch door among them is refused by
    // the commit itself, naming the mutation to declare.
    const commits = fields?.["commit"];
    if (commits === undefined || commits.type !== "Struct") {
        throw new Error(`${bound} — and this one is bound to be read alone, as Data.bind binds a record, which writes nothing`);
    }
    return Record.onApply(record as never, { keyed: true }) as unknown as ExprType<EastType> | EditingSaveExpr;
}

/**
 * The canvas's editing declaration (#880) — the shared session's fields over
 * the source's top-level entries, and the canvas's own: its blocks with the
 * drafted entries in place, one entry's blocks, the gestures written into
 * entries, a window's entry ids and the author's readiness check.
 *
 * @remarks
 * Everything crosses as bytes at the exact entry type the wire names, so the
 * payload stays closed. The entries are read where the canvas reads them — the
 * inline `Dict`, or the very windows the canvas pages (`buildPagedWindow`), so
 * an entry read back for a gesture is a window the canvas already holds.
 *
 * @param resolved - The resolved `data` — a keyed collection, inline or paged
 * @param series - The series input, whole: what a gesture is written through, whichever series show (#1440)
 * @param apply - The canvas's series over a collection of its rows, what it leaves out left out (#1541, U3): a draft
 *   draws as the canvas does
 * @param input - The author's editing declaration
 * @param windowEntries - How many entries a window of the canvas's holds (#1714): an entry is read back from its window
 * @param nested - The rows' nested series index, where they are read beside it (#1438)
 * @returns The editing declaration, on the wire
 * @throws {Error} When the declaration is inconsistent, or a callback has another signature
 */
function buildPlanEditing(resolved: ResolvedRowSource, series: PlanSeriesInput, apply: PlanSeriesApply, input: PlanEditingConfig,
    windowEntries: number, nested?: PlanNestedIndex): ExprType<PlanEditingType> {
    if (input.onApply !== undefined && input.record !== undefined) {
        throw new Error("Plan: editing takes `record`, whose patch door commits each batch, or `onApply`, the commit itself — not both");
    }
    // The record's commit (#1541, U4): each batch's changes its entries' inserts, updates and deletes by key, through its
    // patch door. It is the record the rows are read from, so its entries are theirs.
    const save = input.record === undefined ? input.onApply
        : planRecordApply(input.record, resolved.collectionType as DictType<EastType, EastType>);
    const recordSources = input.record === undefined ? [] : recordSourcesOf(input.record);
    const recordName = input.record === undefined ? undefined
        : ((input.record as unknown as { binding?: { name?: ExprType<StringType> } }).binding?.name);
    // The Save handed over as a draft (#1620). What `Record.onApply` answered is the Save with its draft form: bound
    // once where the session is made, its apply the session's Save and its draft form the session's. A Save of the
    // host's own is a function, and carries none.
    return withEditingSave(save, PlanEditingType, (commit, draftForm) => planEditing(
        resolved, series, apply, commit === undefined ? { ...input, onApply: undefined } : { ...input, onApply: commit }, draftForm, windowEntries, nested, recordSources, recordName));
}

/** A Plan's editing declaration, its commit a function of the batch: the record's, or the seam's own. */
type PlanEditingInput = Omit<PlanEditingConfig, "onApply" | "record"> & { onApply: ExprType<EastType> | undefined };

/**
 * {@link buildPlanEditing}, over an `onApply` that is a function of the batch.
 *
 * @param draftForm - The Save's draft form, over the batch the Save takes; `undefined` for a Save of the host's own
 * @param windowEntries - How many entries a window of the canvas's holds (#1714)
 */
function planEditing(resolved: ResolvedRowSource, series: PlanSeriesInput, apply: PlanSeriesApply, input: PlanEditingInput,
    draftForm: ExprType<EastType> | undefined, windowEntries: number, nested?: PlanNestedIndex,
    recordSources: readonly { readonly name: string; readonly external: boolean }[] = [],
    recordName?: ExprType<StringType>): ExprType<PlanEditingType> {
    const sourceType = resolved.collectionType as DictType<EastType, EastType>;
    const entryType = sourceType.value;
    const keyType = sourceType.key;
    const draftType = EditingDraftFieldType(entryType);
    const batchType = EditingChangeSetTypeFor(entryType, keyType);
    const eventType = EditingPatchEventTypeWith(entryType, draftType);
    const DraftsType = DictType(StringType, BlobType);
    const applyInput = input.onApply;
    if (resolved.kind !== "inline" && !resolved.pinned && applyInput !== undefined) {
        throw new Error(
            "Plan: editing a paged source needs its revision and refresh — a pinned source (Data.bindPaged's handle): " +
            "a batch is checked against the revision it began at, and the drafts retire once the source reads back at " +
            "the revision it committed");
    }

    // An entry's id is its key's text — the first segment of its rows' paths:
    // a String key as it is, any other key its `.east` text.
    const keyOf = ((keyType as { type: string }).type === "String"
        ? East.function([StringType], StringType, (_$, id) => id)
        : East.function([StringType], keyType, (_$, id) => id.parse(keyType))) as unknown as ExprType<FunctionType<[StringType], EastType>>;
    const idOf = planEntryId(keyType);

    // Where the entries are read: the inline Dict, or the canvas's own windows.
    const inline = resolved.kind === "inline" ? resolved.rows as unknown as ExprType<DictType<EastType, EastType>> : undefined;
    const window = resolved.kind === "paged"
        ? buildPagedWindow(resolved) as unknown as ExprType<FunctionType<[IntegerType, IntegerType], OptionType<DictType<EastType, EastType>>>>
        : undefined;
    const pageSize = BigInt(windowEntries);

    // One entry, read back: inline by key; paged from the window it came from
    // (aligned to the canvas's windows, #1714), the very request the canvas made.
    const readEntry = East.function([StringType, IntegerType], OptionType(BlobType), ($, id, offset) => {
        const parse = $.const(keyOf);
        const key = $.let(parse(id));
        const result = $.let(none, OptionType(BlobType));
        if (inline !== undefined) {
            const all = $.const(inline);
            $.match(all.tryGet(key), {
                some: ($2, entry) => { $2.assign(result, some(East.Blob.encodeBeast(entry, "v2"))); },
            });
        } else {
            const read = $.const(window!);
            const start = $.let(offset.subtract(offset.remainder(pageSize)));
            const piece = $.let(read(start, pageSize));
            $.match(piece, {
                some: ($2, entries) => {
                    $2.match(entries.tryGet(key), {
                        some: ($3, entry) => { $3.assign(result, some(East.Blob.encodeBeast(entry, "v2"))); },
                    });
                },
            });
        }
        return result;
    });

    // The entries with the drafted ones in their place — a new collection, the
    // source's untouched — and the series applied to it: a draft draws exactly
    // as the applied batch will.
    const withDrafts = East.function([sourceType, DraftsType], sourceType, ($, entries, drafts) => {
        const idText = $.const(idOf);
        return entries.map(($2, value, key) => {
            const id = $2.let(idText(key));
            return drafts.has(id).ifElse(() => drafts.get(id).decodeBeast(entryType, "v2"), () => value);
        });
    });
    const WindowType = CarriedWindowType(PlanBlocksType);
    // A window's stored entries, each under its id, in the source's order: what it carries beside its blocks (#1599).
    const carried = East.function([sourceType], ArrayType(CarriedEntryType), ($, entries) => {
        const idText = $.const(idOf);
        return entries.toArray(($2, value, key) => ({ id: idText(key), entry: East.Blob.encodeBeast(value, "v2") }));
    });
    const derive = East.function([IntegerType, IntegerType, DraftsType], OptionType(WindowType), ($, offset, limit, drafts) => {
        const draft = $.const(withDrafts);
        const result = $.let(none, OptionType(WindowType));
        if (inline !== undefined) {
            const all = $.const(inline);
            const drafted = $.let(draft(all, drafts));
            // Held whole, the source is read from as it is: nothing is carried.
            $.assign(result, some({ rows: apply(drafted), entries: East.value([], ArrayType(CarriedEntryType)) }));
        } else {
            const read = $.const(window!);
            const stored = $.const(carried);
            const piece = $.let(read(offset, limit));
            $.match(piece, {
                some: ($2, entries) => {
                    const drafted = $2.let(draft(entries, drafts));
                    // One read: the blocks with the drafts in place, and the entries as the source holds them.
                    $2.assign(result, some({ rows: apply(drafted), entries: stored(entries) }));
                },
            });
        }
        return result;
    });

    // A window's blocks from the entries it carried, the drafted ones in their place, reading nothing (#1599): what a
    // window standing in while it is read again draws a draft made meanwhile from.
    const deriveWindow = East.function([ArrayType(CarriedEntryType), DraftsType], PlanBlocksType, ($, entries, drafts) => {
        const parse = $.const(keyOf);
        const held = $.let(new Map(), sourceType);
        $.for(entries, ($2, carriedEntry) => {
            const bytes = $2.let(drafts.has(carriedEntry.id).ifElse(() => drafts.get(carriedEntry.id), () => carriedEntry.entry));
            $2(held.insert(parse(carriedEntry.id), bytes.decodeBeast(entryType, "v2")));
        });
        return apply(held);
    });

    // One entry's blocks — what a draft is compared by, row by row.
    const deriveEntry = East.function([StringType, BlobType], PlanBlocksType, ($, id, bytes) => {
        const parse = $.const(keyOf);
        const one = $.let(new Map(), sourceType);
        $(one.insert(parse(id), bytes.decodeBeast(entryType, "v2")));
        return apply(one);
    });

    // Gestures written into their entries, through the series that made each
    // row; `none` for an entry no series took the gesture on. A move to
    // another row carries its item from the row that gives it up to the row
    // that takes it — the requests are in that order (#825) — and an item
    // still carried at the end is a move that landed nowhere: the batch is
    // refused whole, so an item is never taken without being put.
    const writeOne = seriesWriteFn(series, sourceType);
    const write = East.function([ArrayType(PlanWriteRequestType)], ArrayType(OptionType(BlobType)), ($, requests) => {
        const writeRow = $.const(writeOne);
        const parse = $.const(keyOf);
        const carried = $.let(ref(East.value(none, OptionType(BlobType))), PlanCarriedType);
        const written = $.let(requests.map(($2, request) => {
            const key = $2.let(parse(request.id));
            const entry = $2.let(request.entry.decodeBeast(entryType, "v2"), entryType);
            const out = $2.let(none, OptionType(BlobType));
            $2.for(request.rows, ($3, row) => {
                const next = $3.let(writeRow(entry, key, row, request.gesture, carried));
                $3.match(next, { some: ($4, value) => { $4.assign(entry, value); } });
                $3.if(next.hasTag("some"), ($4) => { $4.assign(out, some(East.Blob.encodeBeast(entry, "v2"))); });
            });
            return out;
        }), ArrayType(OptionType(BlobType)));
        const stranded = $.let(carried.get(), OptionType(BlobType));
        return stranded.hasTag("some").ifElse(
            () => written.map((_$2) => East.value(none, OptionType(BlobType))),
            () => written);
    });

    // A window's entry ids, in the source's order.
    const entryIds = East.function([IntegerType, IntegerType], OptionType(ArrayType(StringType)), ($, offset, limit) => {
        const idText = $.const(idOf);
        const result = $.let(none, OptionType(ArrayType(StringType)));
        if (inline !== undefined) {
            const all = $.const(inline);
            const ids = $.let(all.toArray(($2, _value, key) => idText(key)));
            const n = $.let(ids.size());
            const start = $.let(offset.less(n).ifElse(() => offset, () => n));
            const end = $.let(offset.add(limit).less(n).ifElse(() => offset.add(limit), () => n));
            $.assign(result, some(ids.slice(start, end)));
        } else {
            const read = $.const(window!);
            const piece = $.let(read(offset, limit));
            $.match(piece, {
                some: ($2, entries) => { $2.assign(result, some(entries.toArray(($3, _value, key) => idText(key)))); },
            });
        }
        return result;
    });

    // The author's readiness check, one result per drafted entry, in order. A
    // check that throws refuses its own entry alone.
    const authorReady = input.ready === undefined ? undefined : checkedEditingCallback("Plan", input.ready, [entryType, keyType], EditingReadinessType,
        "editing.ready", false, "over this canvas's entry and key (R, K), returning Editing.Types.Readiness");
    const ready = authorReady === undefined ? undefined : East.function([ArrayType(PlanReadyEntryType)], ArrayType(EditingReadinessType), ($, batch) => {
        const check = $.const(authorReady as unknown as ExprType<FunctionType<[EastType, EastType], typeof EditingReadinessType>>);
        const parse = $.const(keyOf);
        return batch.map(($2, item) => {
            const result = $2.let(variant("ready", null), EditingReadinessType);
            $2.try(($3) => {
                $3.assign(result, check(item.entry.decodeBeast(entryType, "v2"), parse(item.id)));
            }).catch(($3, message) => {
                $3.assign(result, variant("invalid", [{ field: "", message: East.str`Readiness check failed: ${message}` }]));
            });
            return result;
        });
    });

    // The authoritative apply: the record's commit, or the seam's own function.
    const live = resolved.kind === "inline" ? resolved.live : undefined;
    const reader = live !== undefined
        ? (live as unknown as ExprType<StructType<{ read: FunctionType<[], DictType<EastType, EastType>> }>>).read
        : undefined;
    const authorApply = applyInput === undefined ? undefined : checkedEditingCallback("Plan", applyInput, [batchType], EditingApplyResultType,
        "editing.onApply", true, "over Editing.Types.ChangeSet(R, K) — this canvas's entry and key types — returning Editing.Types.ApplyResult");
    // A paged source is one of the contract's shapes, both of which carry `id`.
    const sourceId: ExprType<StringType> = resolved.kind === "paged"
        ? (resolved.source as unknown as ExprType<StructType<{ id: StringType }>>).id
        : recordName !== undefined ? recordName
            : reader !== undefined ? East.print(East.Blob.encodeBeast(reader, "v2"))
                : authorApply !== undefined ? East.print(East.Blob.encodeBeast(authorApply, "v2"))
                    : East.value("readonly-inline", StringType);
    const externalSources = recordSources.filter((s) => s.external).map((s) => s.name);
    /** A function of the session's batch answering the batch the Save takes. */
    type Restate = ExprType<EastType>;
    // Over rows read beside their nested series index (#1438), each change's patch restated by key before the author's
    // apply: a collection's whole `replace` the operations it stands for, so a commit names only what it changed.
    const restatement = authorApply === undefined || nested === undefined ? undefined
        : planNestedRestatement(entryType, keyType, nested) as unknown as Restate | undefined;
    /**
     * The session's Save, and that Save handed over as a draft (#1620): a Save of the host's own, a function, carries
     * no draft form.
     *
     * @param restate - The restatement, bound where the session is made; none where a batch goes as it is
     */
    const doors = (restate: Restate | undefined): { onApply?: ExprType<typeof EditingWireApplyType>; toDraft?: ExprType<typeof EditingWireToDraftType> } => {
        if (authorApply === undefined) return {};
        // The Save's draft form is over the batch the Save takes — restated by key where the Save's is, so the draft's
        // patch is the patch that Save commits.
        const onApply = buildWireApply(batchType, authorApply, restate);
        return draftForm === undefined ? { onApply } : { onApply, toDraft: buildWireToDraft(batchType, draftForm, restate) };
    };
    const authorPatch = input.onPatch === undefined ? undefined : checkedEditingCallback("Plan", input.onPatch, [eventType], NullType,
        "editing.onPatch", false, "over Plan.Types.PatchEvent(R), returning Null");
    const onPatch = authorPatch === undefined ? undefined : buildWireObserver(eventType, authorPatch);

    const session = ({ onApply, toDraft }: ReturnType<typeof doors>): ExprType<PlanEditingType> => East.value({
        sourceId,
        entryType: toEastTypeValue(entryType),
        idField: none,
        draftType: toEastTypeValue(draftType),
        children: none,
        keyType: some(toEastTypeValue(keyType)),
        snapshot: inline !== undefined ? some(East.Blob.encodeBeast(inline, "v2")) : none,
        readEntry,
        onPatch: onPatch !== undefined ? some(onPatch) : none,
        onApply: onApply !== undefined ? some(onApply) : none,
        toDraft: toDraft !== undefined ? some(toDraft) : none,
        derive,
        deriveWindow,
        deriveEntry,
        write,
        entryIds,
        ready: ready !== undefined ? some(ready) : none,
        externalSources: East.value(externalSources, ArrayType(StringType)),
    }, PlanEditingType);
    if (restatement === undefined) return session(doors(undefined));
    // The restatement is written out once, bound where the session is made: its Save and its draft form both call it.
    return East.function([], PlanEditingType, ($) => session(doors($.const(restatement))))();
}
