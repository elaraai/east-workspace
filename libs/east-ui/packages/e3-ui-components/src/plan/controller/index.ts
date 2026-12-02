/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * The canvas controller (#815) — ONE framework-free store for everything a
 * Plan canvas remembers between renders: the UI state machine, the paged
 * source's residency, the key search, the open element overlay, the scroll
 * anchor and the scroll target.
 *
 * # Actions run their own effects
 *
 * Every action is a synchronous method: it makes the state transition, then
 * runs the effects that transition returned (slice writes, the author's
 * callbacks, page requests) before it returns. There is no effect batch held
 * in state for a later drain, so two effectful actions in one handler both
 * run — the drain this replaces saw only the last batch.
 *
 * # One notification per action
 *
 * An action — or a window landing, which arrives as a channel firing — changes
 * any number of parts and notifies ONCE, at its end, and only when the
 * snapshot changed. Subscribers select the part they read (`usePlanSelector`),
 * so a row re-renders only when its own slice of the state moves.
 *
 * # Reconcile
 *
 * A host data commit reconciles the UI state against the new rows (#610). The
 * canvas's first render with a new value already draws the reconciled VIEW
 * ({@link reconciledUi}, the same pure transition) — no flash of a vanished
 * row's focus — and `setValue`, the layout-effect sync, commits it so the
 * pruning is real (a row that comes back does not bring its old selection).
 * That commit notifies nobody: it moves nothing a reader shows — the view was
 * drawn from it, and what it prunes belongs to rows that are gone — so the
 * value renders once. The one exception is a changed DECLARED grain, which
 * clears the selection and focus of rows that are still there.
 *
 * # A bound `ui` state (#824)
 *
 * A root may bind the canvas's interaction state to the host (`ui`, a
 * `State.bind` handle). The controller reads it before the first render, then
 * again whenever the state store says something was written and on every
 * `setValue`: a state it has not seen is the host's write, and replaces the
 * selection, the rows folded or opened against their declaration, and the
 * expanded charts. The user's own actions are written back, once per action
 * and only when they moved it. Bound, the canvas persists no toggles of its
 * own under its storage key — the host holds them — though its scroll anchor
 * still is.
 *
 * `focus` in the state is a REQUEST — bring this row into view — which the
 * canvas spends at once (it writes `focus: none` back) and then serves: a row
 * on the canvas has its folded ancestors opened and is scrolled to the top
 * and made the tab stop; a paged row seen before has its window opened
 * first; one never seen is sought by its element's key, when the source can
 * seek. A request that cannot be served is dropped.
 *
 * # A new result keeps the row at the top (#1344, #1354)
 *
 * A new narrowing of the paged rows — the `rows` source's — is a new
 * result: the view the last one drew
 * stands in until its first window lands (the paging driver's `replacing`).
 * Once it has, a bounded frame puts the row at the top of its view back where
 * it was, by its key and the px into it, where the new rows draw it, and else
 * starts at the top — as the Sheet does over a narrowed source's own rows —
 * never seeking the row at the window it was in, which another narrowing's
 * positions do not hold. Where the view rests until the row is placed is the
 * last result's place: the driver is told of it only where nothing scrolls the
 * view, so no window of the new result is read for it.
 *
 * # A place over rows not read is kept by its element (#1398)
 *
 * A view that rests over rows not read — a run, or a window whose read failed
 * — is saved by the source element under its top and the px into that
 * element's window (the paging driver's `unreadPlace`), never by the run's key,
 * which names only its side: the run a remount draws on that side stands for
 * other rows. A remount opens that window where it is (`openAt`), as it opens
 * the window of a row it has not read, and puts the view back as many px into
 * the window once it is in — its rows, or its failure's band.
 *
 * # A saved window is counted at its own size (#1714)
 *
 * A place saved over a row names the window the row came from, and how many
 * entries a window held then. A canvas's windows hold as many as its root
 * says, which a deploy may change: a remount opens the window that holds the
 * entry the saved one began at, at the size it reads at now — never the
 * window of the same number, which at another size is other rows, or past
 * the source's end.
 *
 * @packageDocumentation
 */

import { StringType, equalFor, none, printFor, some, type ValueTypeOf } from "@elaraai/east";
import { Plan } from "@elaraai/e3-ui/internal";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import type { PlanElementRefValue, PlanElementResolver } from "../context.js";
import {
    bodyItemKey, canvasRowsOf, restUi, rowIdOfKey, rowItemKey, rowKeyOf, rowKeyWords, skeletonHeight, windowSkeleton,
    type PlanBodyItem, type PlanFocusCtx, type PlanRootValue, type PlanRowId, type PlanRowValue, type SkeletonUi,
} from "../model.js";
import {
    initialPlanStore, planStoreReducer, standingFolds,
    type PlanEvent, type PlanGrain, type PlanStanding, type PlanStore, type PlanUiState, type RowKey,
} from "../plan-state.js";
import { type ResidencyOptions, getStore, windowedSourceOf } from "@elaraai/east-ui-components/internal";
import type { PlanPagedSourceValue, PlanViewport } from "../use-plan-paging.js";
import type { PlanSearch } from "../use-seek.js";
import {
    NOT_PERSISTED, sameAnchor, sameKey, sameList, sameOwnWindow, sameToggle,
    type PlanAnchor, type PlanOwnWindow, type PlanPersisted,
} from "../persisted.js";
import {
    createPagingDriver, pagedSourceEquivalent, type PlanPagedBlock, type PlanPagingSnapshot, type PlanRowOrigin, type PlanRowPlace,
} from "./paging.js";
import { createSeekDriver, firstAtOrAfter, planRowKeys, type PlanSeekSnapshot } from "./seek.js";
import { STRING_KEYS, type KindKeys } from "../../shared/schedule/kind-keys.js";
import { currentScale, runPlanEffects } from "./effects.js";
import { planPart, planSlices, planWindowParts, ROWS_SOURCE } from "../root/sources.js";
import type { PlanWindowHold } from "../root/window.js";
import { announcementOf } from "../a11y.js";
import { PLAN_WORDS, type PlanWords } from "../words.js";
import { drawnRowsOf, hidesRow, sameRowsHidden, type PlanRowsHidden } from "../frame/hidden.js";

/** A resolved overlay body (a resolver's some-value). */
export type PlanOverlayBody = Extract<ReturnType<PlanElementResolver>, { type: "some" }>["value"];

/** A decoded bound `ui` handle — the root's `ui` some-value (#824). */
export type PlanUiBindValue = ValueTypeOf<typeof Plan.Types.UiBind>;
/** A decoded bound `ui` state. */
export type PlanUiStateValue = ValueTypeOf<typeof Plan.Types.UiState>;

/** One open element overlay — the element it belongs to, and its body. */
export interface PlanOverlay {
    ref: PlanElementRefValue;
    body: PlanOverlayBody;
}

/** An open tooltip — a labelled mark's own text (a port, a cell marker). */
export interface PlanTooltip {
    /** Which mark it belongs to — its row and the mark's own attribute. */
    key: string;
    text: string;
}

/** The canvas's open surfaces — at most one of each kind (#816: one overlay
 *  layer serves every element). */
export interface PlanOverlays {
    popover: PlanOverlay | null;
    hover: PlanOverlay | null;
    tooltip: PlanTooltip | null;
}

/** Where the persisted scroll anchor is in its restore (#813). */
export interface PlanAnchorState {
    /** The anchor the last session left, if any — or, while it is `keeping`, the row at the top of the view. */
    saved: PlanAnchor | null;
    /** `pending` until the body can place it, `seeking` while a paged canvas
     *  loads its window, `settled` once restored (or found gone). */
    phase: "pending" | "seeking" | "settled";
    /**
     * Whether it is the row at the top of the view a new result of the paged
     * rows keeps (#1344, #1354) — a new narrowing's, once its rows land: put
     * back by its key and the px into it where they draw it, and else the view
     * starts at the top; never sought at the window it was in, which another
     * narrowing's positions do not hold.
     */
    keeping: boolean;
    /** Where the frame scrolls to restore it — set once, when it settles. */
    restore: { index: number; offset: number } | undefined;
}

/** How a keyboard move brings its item into view (#819) — the least scroll
 *  that shows it, or one of its edges at the viewport's. */
export type PlanNavAlign = "auto" | "start" | "end";

/** Who owns the scroll position the frame is asked for (#811). */
export interface PlanScrollTarget {
    /** A key search's target, the first skipped row the chip seeks, or the
     *  item keyboard navigation moved to (#819). */
    owner: "search" | "skipped" | "nav";
    /** Bumped per chip click, so the chip scrolls there again after the user moved. */
    skippedSeq: number;
    /** Bumped each time a key search's request is served — its target row
     *  resolved — so the frame brings it in once per search (#574). */
    searchSeq: number;
    /** The key search's target row — the first LOADED row at-or-after the
     *  sought key, resolved ONCE per search, when the window holding the
     *  matched element has landed. */
    targetKey: string | undefined;
    /** The keyboard's target item (`bodyItemKey`), how to bring it into view,
     *  and a nonce per move — so moving back onto a row the user has since
     *  scrolled away from scrolls to it again. `row` names the row itself
     *  when a selection made outside the canvas asks for it (#1198): the
     *  narrow layout, which has no grid to scroll, brings its card into view. */
    nav: { key: string; align: PlanNavAlign; seq: number; row?: RowKey | undefined } | undefined;
}

/**
 * Where keyboard focus rests in the canvas (#819) — the roving tab stop, and a
 * move of DOM focus the keyboard asked for.
 */
export interface PlanNav {
    /** The body item (`bodyItemKey`) holding the canvas's ONE tab stop — the
     *  last one focused. `null` until something in the grid takes focus: the
     *  grid itself is the tab stop until then, and whenever the active item
     *  is not mounted. */
    active: string | null;
    /** A requested move of DOM focus: the item focuses itself once it is
     *  mounted (it may first have to scroll into view), then reports
     *  {@link PlanController.focusDone} — so a later remount never takes
     *  focus back. */
    request: { key: string; seq: number } | null;
}

/** The live region's latest message (#819). `seq` counts up, so the same
 *  words said twice are two messages. */
export interface PlanAnnouncement {
    text: string;
    seq: number;
}

/** Everything the canvas renders from — replaced whole, parts kept by identity. */
export interface PlanSnapshot {
    store: PlanStore;
    /** Parent rows available to the fold control, including the first inline render. */
    groups: readonly RowKey[];
    paging: PlanPagingSnapshot;
    seek: PlanSeekSnapshot;
    overlay: PlanOverlays;
    anchor: PlanAnchorState;
    scroll: PlanScrollTarget;
    nav: PlanNav;
    announce: PlanAnnouncement | null;
    /** What the viewer hides of the Plan's own rows in the Series tab (#1195): the canvas draws none of them, and its
     *  levels count none (#1853). `undefined` while it hides none. */
    rowsHidden: PlanRowsHidden | undefined;
}

/** Options for {@link createPlanController}. */
export interface PlanControllerOptions {
    /** The declared grain at mount. */
    grain: PlanGrain;
    /** The declared-collapsed row keys at mount. */
    collapsed: Iterable<RowKey>;
    /** What the last session persisted under the canvas's `storageKey` (#813). */
    restored?: PlanPersisted | undefined;
    /** Write the persisted state — the canvas passes its storage setter. */
    persist?: ((next: PlanPersisted) => void) | undefined;
    /** Residency policy for a paged source (tests tune it). */
    policy?: ResidencyOptions | undefined;
    /** The root's bound `ui` handle at mount (#824) — read before the first
     *  render, so a bound canvas draws the host's state from its first frame. */
    ui?: PlanUiBindValue | undefined;
    /** Listen for writes to the state a bound `ui` handle reads. The canvas
     *  passes the state store's own subscribe: a handle names no key to
     *  listen to, so every write is looked at, and one that did not move the
     *  canvas's state does nothing. */
    subscribeUi?: ((listener: () => void) => () => void) | undefined;
    /** The canvas's window hold (#1344): the window last shown while no source of its slice holds one — what a
     *  pan or the now rung moves, as the reader sees it, and what the controller keeps under the canvas's
     *  storage key as each gesture moves it (#813). */
    windowHold?: PlanWindowHold | undefined;
}

/** The canvas controller's handle. */
export interface PlanController {
    getSnapshot(): PlanSnapshot;
    subscribe(listener: () => void): () => void;
    /** Props sync — the latest root, and its data-stable twin (a new `data`
     *  identity is a data change: the UI state reconciles). */
    setValue(value: PlanRootValue, data: PlanRootValue): void;
    /** The canvas's words (#820) — the message table and locale its live
     *  region speaks in. The canvas root hands them over whenever either
     *  changes; English in `en-US` until then. */
    setWords(words: PlanWords): void;
    /** An interaction — the transition, then its effects. */
    dispatch(e: PlanEvent): void;
    /** Parent rows in the current canvas, including nested parents. */
    groupKeys(): readonly RowKey[];
    /**
     * Check whether every collapsible parent in the canvas is folded (#1817):
     * the toolbar shows "Expand all" only when true, and "Collapse all" while
     * any parent remains open.
     *
     * @param givenKeys - Parent keys to check (defaults to {@link groupKeys})
     * @returns `true` when there is at least one parent and every visible or
     *   offscreen parent is folded; `false` otherwise
     */
    allGroupsFolded(givenKeys?: readonly RowKey[]): boolean;
    /**
     * Fold or open every parent in one action, retaining offscreen overrides —
     * and it stands (#1777): every parent the canvas reads from then on
     * arrives so, but one the user toggles, until the other is asked for. It
     * stands too where no parent is held and none was toggled — a view over
     * rows not read — while the windows away have shown a level (#1853); with
     * no level known, there is nothing to fold and nothing moves.
     */
    setGroupsCollapsed(collapsed: boolean): void;
    /**
     * What the viewer hides of the Plan's own rows in the Series tab (#1195) —
     * the canvas's `rowsHidden`, which it draws none of: the levels are those
     * of the rows it draws (#1853).
     *
     * @param hidden - What is hidden; `undefined` for none
     */
    setRowsHidden(hidden: PlanRowsHidden | undefined): void;
    /**
     * How many levels of parents the canvas has: one more than the deepest
     * parent's depth among the rows it draws (a top-level parent's is 0) —
     * those it holds but the ones the viewer hides in the Series tab — so it
     * may grow as deeper parents are read. Over a paged source it never shrinks
     * as their windows leave: what a window showed when it was last read stays
     * known, its names too, and a window read again shows what its rows have
     * now — until the windows away may hold other rows: the source, how it
     * derives its rows, its narrowing or its count of entries moves, the
     * Series tab shows other series, its sections are laid out another way —
     * one gone, or come — or the viewer hides other rows (#1853). Nothing
     * more of the record is read for it.
     *
     * @returns The number of levels; 0 with no parent
     */
    levelCount(): number;
    /**
     * The name of each level the canvas can be open down to, as the series of
     * the rows that level draws names it — the root's `seriesTitles`: the top
     * rows' with every parent folded, then each level a fold opens, and last
     * the rows beneath the deepest parents. A depth holding parents is named
     * by the one series they belong to, the last by the one series the rows
     * there belong to.
     *
     * @returns One entry a number of open levels, from none to
     *   {@link PlanController.levelCount} — `undefined` where the rows belong
     *   to several series, or the root names none of theirs; none with no parent
     */
    levelNames(): readonly (string | undefined)[];
    /**
     * How many levels are open, as the rows drawn show them: one more than the
     * depth of the deepest parent that is open with every parent above it open
     * — 0 when every parent is folded, {@link PlanController.levelCount} when
     * every one is open. Where every level the rows held show is open and
     * deeper ones were seen in windows that have left, those windows' rows are
     * read as they would draw now — by the skeletons their heights are
     * measured from, under what the viewer toggled, what was left standing and
     * what each row declares — and the deepest level open among them is said:
     * so too of a view over rows not read yet, which holds no parent.
     *
     * @returns The number of open levels
     */
    openLevels(): number;
    /**
     * Open the parents to `open` levels in one action — every parent at a depth
     * under `open` open, every deeper one folded — keeping the viewer's place as
     * Collapse all does (#1817). It stands as Collapse all does (#1777): every
     * parent read from then on arrives so, by its depth, but one the user
     * toggles. A parent toggled, or declared folded, whose window has left is
     * set by the depth it was seen at, as Collapse all sets it (#1853). 0 is
     * Collapse all; {@link PlanController.levelCount} or more is Expand all.
     *
     * @param open - The number of levels to open
     */
    setOpenLevels(open: number): void;
    /**
     * Register a live reader that returns the root group or row currently first
     * in view so bulk Collapse all and Expand all keep the viewer's place
     * (#1817).
     *
     * @param reader - Returns the topmost visible root key, or `undefined` when
     *   at the top of the canvas or nothing is in view
     */
    setFoldAnchorReader(reader: (() => RowKey | undefined) | undefined): void;
    /**
     * Select events from outside the canvas (#1198) — the overlaps chip's
     * first pair, a peer the inspector's banner names: the selection replaced
     * by them, on `row`, the row that draws them, which is brought into view
     * as a host's `focus` request brings one — its folded ancestors and the
     * group grain opened, scrolled to and made the tab stop, DOM focus left
     * where it is. With no row (the viewer hid the series that draws them),
     * the events are selected and nothing scrolls.
     */
    selectEvents(keys: readonly string[], row: RowKey | null): void;
    /**
     * Open a row's folded ancestors — and the group grain, where it folds the
     * top group the row sits under — as the user would to see it: a
     * conflict's Go to does, before it selects the row and shows it.
     *
     * @param key - The row
     */
    revealRow(key: RowKey): void;
    /** An element click — reported to the root's `onElementClick` (#824). */
    elementClick(ref: PlanElementRefValue): void;
    /** An element's popover / hover card wants to open or close. Opening runs
     *  the root's resolver first, and only a `some` body opens; an element whose
     *  surface is already open is not resolved again. A popover takes the
     *  surface from a hover card. */
    overlayIntent(kind: "popover" | "hover", ref: PlanElementRefValue, open: boolean): void;
    /** A labelled mark's tooltip opens, or closes (`null`). */
    tooltipIntent(tip: PlanTooltip | null): void;
    /** The paged source's content moved under the same source — a drafted
     *  canvas's windows, derived with new drafts (#880): read its windows
     *  again at the revision it names now, the rows it has standing in until
     *  they land (#821). */
    refreshSource(): void;
    /** Where the viewport is — the paged source's demand (#577). */
    reportViewport(at: PlanViewport, scrolling: boolean): void;
    /**
     * Keep loaded windows resident without trimming by row budget while `keep` is true (#1813) — used by the narrow
     * Groups tab so revealed groups stay resident as more load; turning it off settles immediately so normal eviction
     * resumes on the unscoped Rows tab and wide canvas.
     *
     * @param keep - Whether to retain loaded windows past `maxRows`
     */
    setKeepLoaded(keep: boolean): void;
    /**
     * Home or End past a run not read (#1398, CL10): the source's first or last window read where it is — pinned as a
     * key search's jump is, so the view's reports leave it be — and the view the key left standing in, retained, until
     * it lands (the paging snapshot's `standing`); the keyboard's intent lands on its row. The focus moving to any item
     * but `from` meanwhile puts that view back and reads nothing for the jump. A source that has not counted itself has
     * no last window to ask for.
     */
    jumpToEdge(edge: "first" | "last", from: string): void;
    /** The canvas committed a render of `paging` (the paging driver's
     *  `committed`). Call it after every commit: a jump hands the viewport back
     *  only once the canvas has shown — and scrolled to — its target (#812). */
    committed(paging: PlanPagingSnapshot): void;
    /** Ask a failed window again (#811) — or, with none named, every failed
     *  window and the source's own failed reads, at once (#1398: the footer
     *  line's Retry). */
    retry(w?: number): void;
    /**
     * The stored entry the window the canvas draws at a source position read with the entry of an id (#1599, the paging
     * driver's `entryOf`): what a gesture on a row the canvas shows begins from while its window is read again.
     */
    entryOf(id: string, at: number): Uint8Array | undefined;
    /** Whether the window the canvas draws at a source position has landed at the revision it reads at, never standing in from before (#1599, the paging driver's `landedAt`). */
    landedAt(at: number): boolean;
    /** Where a paged row the body does not hold sits — its block's band, and
     *  how far down it (#823: a link into an evicted window). */
    placeOf(key: RowKey): PlanRowPlace | undefined;
    /** The key search, for the toolbar (its `find` / `jump` / `clear` are this
     *  controller's). Mount it only where the source declares `seek`; its
     *  `requery` is the seek snapshot's `again` (#821, #1199), its `resetKey`
     *  the source's id, and its `keyType` the rows' ({@link planRowKeys},
     *  east-workspace#1696). */
    readonly search: Omit<PlanSearch, "resetKey" | "requery" | "keyType">;
    /**
     * Go to a row of the `rows` source Search Records found (#1513): its window opened as a key search's jump opens it,
     * once the source reads the narrowing the row was placed in, and the view brought to the row as it lands.
     *
     * @param key - The row's element key
     * @param row - Its place among the narrowing's rows
     * @param narrowing - The narrowing, as the source names it
     */
    goToRow(key: string, row: number, narrowing: string): void;
    /** Drop what {@link PlanController.goToRow} asked: the box cleared. */
    leaveRow(): void;
    /** The diagnostics chip asked for the first skipped row (#811). */
    seekSkipped(): void;
    /**
     * Keyboard navigation (#819): make `key` (a `bodyItemKey`) the canvas's
     * tab stop and move DOM focus onto it — scrolled into view first when an
     * `align` is given (a move onto an item already beside the focused one
     * needs none).
     */
    focusItem(key: string, align?: PlanNavAlign): void;
    /**
     * Scroll an item into view, the focus left where it is: for a cell of the
     * item to take the focus as it draws, as a conflict's Go to focuses a
     * table row's cell.
     *
     * @param key - The item's key
     * @param align - Where the view puts it
     */
    showItem(key: string, align: PlanNavAlign): void;
    /** DOM focus landed in an item (a click, a Tab) — it holds the tab stop. */
    itemFocused(key: string): void;
    /** The item a focus request named has taken focus. */
    focusDone(seq: number): void;
    /** Place the persisted anchor against the body the canvas rendered (#813).
     *  A no-op once it has settled. */
    placeAnchor(items: readonly PlanBodyItem[], bounded: boolean): void;
    /** The frame's scroll settled here — persisted once the anchor has settled. */
    anchorChanged(at: { index: number; offset: number }, items: readonly PlanBodyItem[]): void;
    /**
     * Listen to the source's channels while the canvas is mounted — call it
     * from an effect and return what it returns. The controller listens from
     * its first read, so the first `connect` only hands back the
     * disconnect; a `connect` after a disconnect (StrictMode rehearsing an
     * unmount, a canvas remounting the same controller) re-reads the source
     * and any pending search, which subscribes their channels afresh. State
     * outlives a disconnect.
     *
     * @returns Stop listening
     */
    connect(): () => void;
}

const NO_OVERLAYS: PlanOverlays = { popover: null, hover: null, tooltip: null };
const NO_NAV: PlanNav = { active: null, request: null };
const NO_ROWS: readonly PlanRowValue[] = [];
const groupKeysCache = new WeakMap<readonly PlanRowValue[], readonly RowKey[]>();
function groupKeysOf(rows: readonly PlanRowValue[]): readonly RowKey[] {
    let keys = groupKeysCache.get(rows);
    if (keys === undefined) {
        keys = [...new Set(rows.flatMap(row => row.parent.type === "some" ? [row.parent.value] : []))];
        groupKeysCache.set(rows, keys);
    }
    return keys;
}
const parentOfCache = new WeakMap<readonly PlanRowValue[], ReadonlyMap<RowKey, RowKey>>();
function parentOfMap(rows: readonly PlanRowValue[]): ReadonlyMap<RowKey, RowKey> {
    let parents = parentOfCache.get(rows);
    if (parents === undefined) {
        const built = new Map<RowKey, RowKey>();
        for (const row of rows) {
            if (row.parent.type === "some") built.set(row.key, row.parent.value);
        }
        parentOfCache.set(rows, built);
        parents = built;
    }
    return parents;
}
const residentKeysCache = new WeakMap<readonly PlanRowValue[], ReadonlySet<RowKey>>();
function residentKeysOf(rows: readonly PlanRowValue[]): ReadonlySet<RowKey> {
    let resident = residentKeysCache.get(rows);
    if (resident === undefined) {
        const built = new Set<RowKey>();
        for (const row of rows) built.add(row.key);
        residentKeysCache.set(rows, built);
        resident = built;
    }
    return resident;
}
/** The parents among some rows, by their depths — a top-level parent's is 0. */
interface PlanLevels {
    /** Each parent's depth, by its key. */
    readonly depths: ReadonlyMap<RowKey, number>;
    /** How many depths they are at: one more than the deepest's; 0 with no parent. */
    readonly count: number;
    /**
     * The series of the rows at each depth the canvas can be open down to, top first — one more than `count`, none with
     * no parent: at a depth holding parents, the key of the one series they belong to; at the depth beneath the deepest
     * parents, of the one series the rows there belong to. `undefined` where they belong to several, or none is held.
     */
    readonly series: readonly (string | undefined)[];
    /** The depths of `series` whose rows belong to several series — every other `undefined` there holds none. */
    readonly mixed: ReadonlySet<number>;
}
const levelsCache = new WeakMap<readonly PlanRowValue[], PlanLevels>();
function levelsOf(rows: readonly PlanRowValue[]): PlanLevels {
    let levels = levelsCache.get(rows);
    if (levels === undefined) {
        const parents = parentOfMap(rows);
        const depths = new Map(groupKeysOf(rows).map((key) => [key, depthIn(key, parents)] as const));
        let count = 0;
        for (const depth of depths.values()) count = Math.max(count, depth + 1);
        const series: (string | undefined)[] = count === 0 ? [] : new Array<string | undefined>(count + 1).fill(undefined);
        const mixed = new Set<number>();
        for (const row of rows) {
            // A parent names its own depth; a row beneath a deepest parent, the last. Any other row names none: a level
            // is what a fold opens, and it opens the parents there.
            let depth = depths.get(row.key);
            if (depth === undefined) {
                if (row.parent.type !== "some" || depths.get(row.parent.value) !== count - 1) continue;
                depth = count;
            }
            if (mixed.has(depth)) continue;
            const own = row.id.value.series;
            const held = series[depth];
            if (held === undefined) series[depth] = own;
            else if (!sameSeries(held, own)) {
                series[depth] = undefined;
                mixed.add(depth);
            }
        }
        levels = { depths, count, series, mixed };
        levelsCache.set(rows, levels);
    }
    return levels;
}
/** The levels a stepper offers: how many, and the series naming each — as {@link PlanLevels} has them. */
type PlanLevelNames = Pick<PlanLevels, "count" | "series">;
const NO_LEVELS: PlanLevelNames = { count: 0, series: [] };
/** The levels one window of a paged result's rows shows, as the rows drawn last held it. */
interface PlanWindowLevels {
    /** One more than the depth of the deepest row its rows nest under; 0 where none of them nests. */
    count: number;
    /** The series of the rows its rows nest under, at each depth: their one series, or `null` where they belong to two. */
    readonly parents: Map<number, string | null>;
    /** The series of its rows that nest under a row and have none under them, at each depth — their own, one under the
     *  row's they nest under: their one series, or `null` where they belong to two. The last level's name is among them. */
    readonly beneath: Map<number, string | null>;
}
/** Where the levels the rows no window brought show are kept — a fixed block's: a section's header, the Plan's own rows. */
const FIXED_ROWS = "fixed";
/** Where one window of a paged block's levels are kept. */
const windowLevelsKey = (block: number, w: number): string => `${block}|${w}`;
/**
 * What the levels of one paged result have shown as its windows came and went (#1853): each window's as the rows drawn
 * last held it. A window read again — at a new revision, its rows made another way — is taken in again, so a level its
 * rows no longer have goes with them; one that has left keeps what it showed, so the count and the names never shrink
 * as the view moves. A level is shown by the rows that nest: a section's header heads a level by the rows of each
 * window under it, so it is known still while no window is held.
 */
interface PlanLevelsSeen {
    /** The result they are of — the source as it derives its rows, its narrowing, how many entries a window of it holds
     *  and how many it counts, which of its series its pick shows, by the version of the pick's state, and how its blocks
     *  are laid out, a window being kept by its block's place among them — and what the viewer hides of its rows:
     *  another of any starts them again. */
    source: PlanPagedSourceValue;
    readonly narrowing: string | undefined;
    readonly entries: number;
    total: number | undefined;
    readonly picked: number;
    readonly hidden: PlanRowsHidden | undefined;
    blocks: readonly PlanPagedBlock[];
    /** The revision the rows last taken in were read at: a pick's switch starts the levels again at the next one. */
    revision: string | undefined;
    /** The rows last taken in. */
    rows: readonly PlanRowValue[] | undefined;
    /** Each window's levels ({@link windowLevelsKey}); under {@link FIXED_ROWS}, those the rows no window brought show. */
    readonly windows: Map<string, PlanWindowLevels>;
    /** The windows read since the levels started, under the pick they are of ({@link windowLevelsKey}): one that leaves
     *  is kept only if it is among them. A window the revision before left standing in — its rows another pick's, or
     *  another layout's — shows its levels while it is drawn, and none once it has left unread; and so every window
     *  held from a switch of the pick until the rows are read again. */
    readonly landed: Set<string>;
    /** The levels as they stand: as many as the deepest window's, each named by the series there. */
    levels: PlanLevelNames;
}
/** Take one depth's series in: the one series there, `null` once it holds two — `mixed`, or another's. */
function seeSeries(seen: Map<number, string | null>, depth: number, series: string | undefined, mixed: boolean): void {
    const held = seen.get(depth);
    if (held === null) return;
    if (mixed) seen.set(depth, null);
    else if (series === undefined) return;
    else if (held === undefined) seen.set(depth, series);
    else if (!sameSeries(held, series)) seen.set(depth, null);
}
/**
 * Take a rows array's levels in, once: each window the canvas holds as its rows show it now, in place of what that
 * window showed when it was last drawn, and the levels of every window seen worked out again.
 *
 * @param seen - What the result's windows have shown
 * @param rows - The rows drawn
 * @param p - The paging snapshot they are drawn from: which block and window each paged row came from, and the windows
 *   each block holds
 * @param landed - Whether a window has been read at the revision the snapshot is of, under the pick the levels are of,
 *   rather than standing in from the revision, or the pick, before
 */
function seeLevels(seen: PlanLevelsSeen, rows: readonly PlanRowValue[], p: PlanPagingSnapshot, landed: (w: number) => boolean): void {
    // A window read is one whose levels are kept once it leaves — said before the rows are looked at: a read that
    // brings the rows a window had draws the array it drew.
    for (const block of p.blocks) {
        if (block.fixed || block.resident === undefined) continue;
        for (let w = Math.floor(block.resident.from / p.windowEntries); w * p.windowEntries < block.resident.to; w += 1) {
            if (landed(w)) seen.landed.add(windowLevelsKey(block.index, w));
        }
    }
    if (seen.rows === rows) return;
    seen.rows = rows;
    const now = new Map<string, PlanWindowLevels>();
    const at = (key: string): PlanWindowLevels => {
        let held = now.get(key);
        if (held === undefined) {
            held = { count: 0, parents: new Map(), beneath: new Map() };
            now.set(key, held);
        }
        return held;
    };
    // The fixed blocks' rows are held whole, and every window a paged block holds is taken in again — one that draws no
    // row that nests too: its rows gone at a new revision, or hidden. A window whose read failed shows nothing new.
    at(FIXED_ROWS);
    for (const block of p.blocks) {
        if (block.fixed || block.resident === undefined) continue;
        for (let w = Math.floor(block.resident.from / p.windowEntries); w * p.windowEntries < block.resident.to; w += 1) {
            if (!block.failures.some((failure) => failure.w === w)) at(windowLevelsKey(block.index, w));
        }
    }
    const { depths } = levelsOf(rows);
    // Each row that rows nest under names its depth by its series, where it is among the rows drawn.
    const seriesOf = new Map<RowKey, string>();
    for (const row of rows) if (depths.has(row.key)) seriesOf.set(row.key, row.id.value.series);
    for (const row of rows) {
        if (row.parent.type !== "some") continue;
        const depth = depths.get(row.parent.value);
        if (depth === undefined) continue;
        // A row that nests shows the level its parent heads, in the window that brought it; with none under it, it is
        // among the rows the level under that shows.
        const o = p.origin.get(row.key);
        const held = at(o === undefined ? FIXED_ROWS : windowLevelsKey(o.block, o.w));
        if (depth >= held.count) held.count = depth + 1;
        const series = seriesOf.get(row.parent.value);
        if (series !== undefined) seeSeries(held.parents, depth, series, false);
        if (!depths.has(row.key)) seeSeries(held.beneath, depth + 1, row.id.value.series, false);
    }
    // A window that shows no level now is kept as none.
    for (const [key, held] of now) {
        if (held.count === 0) seen.windows.delete(key);
        else seen.windows.set(key, held);
    }
    // One that has left is kept as it was read. Rows that stood in from the revision before, gone before their window
    // was read, are none of this result's: they may be another pick's, or laid out as the blocks were.
    for (const key of seen.windows.keys()) if (!now.has(key) && !seen.landed.has(key)) seen.windows.delete(key);
    let count = 0;
    for (const held of seen.windows.values()) count = Math.max(count, held.count);
    if (count === 0) {
        seen.levels = NO_LEVELS;
        return;
    }
    // Each level but the last is named by the rows that head it, the last by the rows beneath the deepest of those.
    const parents = new Map<number, string | null>();
    const last = new Map<number, string | null>();
    for (const held of seen.windows.values()) {
        for (const [depth, series] of held.parents) seeSeries(parents, depth, series ?? undefined, series === null);
        const beneath = held.beneath.get(count);
        if (beneath !== undefined) seeSeries(last, count, beneath ?? undefined, beneath === null);
    }
    seen.levels = {
        count,
        series: Array.from({ length: count + 1 }, (_u, depth) => (depth < count ? parents.get(depth) : last.get(depth)) ?? undefined),
    };
}
/**
 * Each parent's depth among some rows — a top-level parent's is 0 — as a reconcile against them folds or opens it under
 * a number of open levels left standing. Worked out with the rows' levels, once per rows array.
 *
 * @param rows - The rows
 * @returns Each parent's depth, by its key
 */
export function planLevelDepths(rows: readonly PlanRowValue[]): ReadonlyMap<RowKey, number> {
    return levelsOf(rows).depths;
}
/** How many rows `key` nests under, as far as `parents` knows them. */
function depthIn(key: RowKey, parents: ReadonlyMap<RowKey, RowKey>): number {
    let depth = 0;
    for (let up = parents.get(key); up !== undefined && depth < parents.size; up = parents.get(up)) depth += 1;
    return depth;
}
function hasCollapsedAncestor(key: RowKey, parents: ReadonlyMap<RowKey, RowKey>, collapsed: ReadonlySet<RowKey>): boolean {
    let cur = parents.get(key);
    let steps = 0;
    while (cur !== undefined && steps < parents.size) {
        if (collapsed.has(cur)) return true;
        cur = parents.get(cur);
        steps += 1;
    }
    return false;
}
const refEqual = equalFor(Plan.Types.ElementRef);
/** Whether two series keys are the same series. */
const sameSeries = equalFor(StringType);
/** Whether two record Slices narrow one record: its editing identity. */
const sameSource = equalFor(StringType);
/** Whether two narrowings, as a live source prints them, are the same one (#1354). */
const sameNarrowing = equalFor(StringType);
/** Whether two narrowings a paged source may leave unsaid are the same: both unsaid, or alike. */
function sameSaid(a: string | undefined, b: string | undefined): boolean {
    return a === undefined ? b === undefined : b !== undefined && sameNarrowing(a, b);
}
/** Whether two results' blocks are laid out alike: as many, each fixed or paged as the other's at its place, under the
 *  same row — what the paging driver lays its own windows out again by. A block at a place is then the same block. */
function sameLayout(a: readonly PlanPagedBlock[], b: readonly PlanPagedBlock[]): boolean {
    if (a === b) return true;
    return a.length === b.length && a.every((x, i) => {
        const y = b[i]!;
        return x.fixed === y.fixed && (x.parent === undefined ? y.parent === undefined : y.parent !== undefined && sameKey(x.parent, y.parent));
    });
}
const uiStateEqual = equalFor(Plan.Types.UiState);
/** A String key's `.east` literal — how an exact key search names it. */
const printString = printFor(StringType);

/**
 * The declared-collapsed row keys among `rows`.
 *
 * @param rows - Canvas rows
 * @returns The keys of the rows that declare `collapsed: true` — any row with
 *   children may (#822)
 */
export function declaredCollapsedOf(rows: readonly PlanRowValue[]): ReadonlySet<RowKey> {
    const out = new Set<RowKey>();
    for (const row of rows) {
        if (row.collapsed) out.add(row.key);
    }
    return out;
}

/** The declared grain of a root. */
export function declaredGrainOf(value: PlanRootValue): PlanGrain {
    return getSomeorUndefined(value.grain)?.type ?? "resource";
}

/** Whether a root declares the compact density. */
export function denseOf(value: PlanRootValue): boolean {
    return getSomeorUndefined(getSomeorUndefined(value.style)?.density)?.type === "compact";
}

/** What a reconcile is judged against — the rows the canvas renders now. */
export interface PlanReconcileModel {
    /** Every row key the canvas holds. */
    alive: ReadonlySet<RowKey>;
    /** Whether `alive` is every row the canvas has (inline), or only the resident ones (paged). */
    complete: boolean;
    /** The declared-collapsed row keys among them. */
    declaredCollapsed: ReadonlySet<RowKey>;
    /** The declared grain. */
    declaredGrain: PlanGrain;
    /** The keys of the rows among them that rows nest under: what Collapse all
     *  or Expand all, left standing, folds or opens (#1777). The canvas always
     *  gives them; absent, none moves. */
    parents?: readonly RowKey[];
    /** Each of `parents`' depth, as the commit's reconcile takes it ({@link planLevelDepths}): what a number of open
     *  levels, left standing, folds or opens it by. The canvas always gives them; absent, a number of open levels
     *  moves none. */
    depths?: ReadonlyMap<RowKey, number>;
}

/** Each snapshot's element rows, once. */
const elementRowsCache = new WeakMap<PlanPagingSnapshot, readonly PlanRowValue[]>();

/**
 * A paged canvas's rows that its source's elements placed — its paged blocks'
 * — which are what a key search looks among. A fixed block's rows are no
 * element's (a section's header, `rows`, the event kinds' rows, #1192), though
 * their ids may read like one.
 *
 * @param p - The paging snapshot
 * @returns Its paged blocks' rows, in order — the same array when no block is fixed
 */
export function elementRowsOf(p: PlanPagingSnapshot): readonly PlanRowValue[] {
    if (!p.blocks.some((b) => b.fixed)) return p.rows;
    let rows = elementRowsCache.get(p);
    if (rows === undefined) {
        rows = p.rows.filter((r) => p.blocks[r.block]?.fixed === false);
        elementRowsCache.set(p, rows);
    }
    return rows;
}

/**
 * The window the paging driver opens for a saved place's window `w` (#1398):
 * `w` itself, or — `w` past the end of a source that has shrunk since the
 * place was saved — the source's last window, as `openAt` reads it.
 *
 * @param p - The paging snapshot
 * @param w - The window a saved place names
 * @returns The window opened for it
 */
function openedWindow(p: PlanPagingSnapshot, w: number): number {
    const windows = p.total !== undefined ? Math.ceil(p.total / p.windowEntries) : 0;
    return windows > 0 ? Math.min(w, windows - 1) : w;
}

/**
 * The UI state as a reconcile against `model` would leave it — what the canvas
 * renders its first frame of a new value with, before `setValue` commits the
 * same transition.
 *
 * @param store - The current store
 * @param model - The rows the canvas renders now
 * @returns The reconciled UI state
 */
export function reconciledUi(store: PlanStore, model: PlanReconcileModel): PlanUiState {
    return planStoreReducer(store, { t: "reconcile", ...model }).store.ui;
}

/**
 * Create a canvas controller.
 *
 * @param options - See {@link PlanControllerOptions}
 * @returns The controller
 */
export function createPlanController(options: PlanControllerOptions): PlanController {
    const restored = options.restored ?? NOT_PERSISTED;
    let value: PlanRootValue | undefined;
    let data: PlanRootValue | undefined;
    // The host's interaction state, when the root binds one (#824). Bound, the
    // host holds the toggles: none are restored from storage, or persisted.
    let bound = options.ui;
    // What the canvas last read from, or wrote to, the bound handle — an
    // outside write is a state it has not seen.
    let boundSeen: PlanUiStateValue | undefined;
    // A write-back queued for the end of the turn.
    let writing = false;
    // A `focus` request — bring the row into view — until it is served or
    // given up: `resolve` looks for it, `seeking` waits for the key search,
    // `opening` for its window.
    let focusRequest: { key: RowKey; id: PlanRowId; phase: "resolve" | "seeking" | "opening" } | undefined;
    let store = initialPlanStore(options.grain, options.collapsed,
        bound !== undefined ? { collapse: [], charts: [] } : restored);
    let overlay = NO_OVERLAYS;
    // Nothing saved is nothing to restore: settled from the start, so a canvas
    // with no anchor never re-renders to say so.
    let anchor: PlanAnchorState = {
        saved: restored.anchor,
        phase: restored.anchor === null ? "settled" : "pending",
        keeping: false,
        restore: undefined,
    };
    // Whether the view the last result drew stands in for a new one (#1344, #1354) — and, while the row at the top of
    // the view is put back once the new one's rows land, where the view last said it rests: the last result's place,
    // which the new rows do not hold, given the driver only where nothing scrolls the view.
    let replacing = false;
    let heldReport: { at: PlanViewport; scrolling: boolean } | undefined;
    // The narrowing the rows the canvas last drew belong to (#1344, #1354): another's rows landing are a new result's,
    // whether the last view stood in for them or not — a view that showed only rows not read yet had nothing to stand in.
    let narrowingDrawn: string | undefined;
    let scroll: PlanScrollTarget = { owner: "search", skippedSeq: 0, searchSeq: 0, targetKey: undefined, nav: undefined };
    // A key search waiting to be served (#574): the key it sought and the
    // source element its answer (or its jump) named. Served once, when the
    // window holding that element has landed — like the Sheet's — and never
    // again for that search: a window landing above the row, or the row's
    // window leaving as the reader scrolls on, retargets nothing.
    let searchRequest: { key: string; row: number } | undefined;
    let searchJump = 0;
    // A row Search Records over the `rows` source goes to (#1513): the key and its place among the narrowing's rows, as e3
    // placed them. It waits for the source to read that narrowing, a pick's clear having just written it, as a jump made
    // under the last one would be dropped with its rows. `goingToRow` holds its target: no query of the seek driver's does.
    let rowGoal: { key: string; row: number; narrowing: string } | undefined;
    let goingToRow = false;
    let nav = NO_NAV;
    let navSeq = 0;
    // The item a far key set out from while the view it left stands in (#1398, CL10): the focus moving anywhere else
    // puts that view back.
    let edgeFrom: string | undefined;
    let announce: PlanAnnouncement | null = null;
    let words: PlanWords = PLAN_WORDS;
    // Live reader returning the root group/row currently first in view before bulk folding (#1817).
    let readFoldAnchor: (() => RowKey | undefined) | undefined;
    // How many levels were open when last asked, and what it was worked out from: the rows drawn and the windows the
    // driver has seen, the folds, the grain, the levels, the toggles and what stands.
    let openLevelsAt: {
        rows: readonly PlanRowValue[]; paging: PlanPagingSnapshot; collapsed: ReadonlySet<RowKey>; grain: PlanGrain; count: number;
        overrides: PlanStore["overrides"]; standing: PlanStanding; open: number;
    } | undefined;
    // What the viewer hides of the Plan's own rows, as the canvas last said (#1853).
    let rowsHidden: PlanRowsHidden | undefined;
    // What the levels of the paged rows drawn have shown, their windows coming and going (#1853).
    let levelsSeen: PlanLevelsSeen | undefined;
    // The snapshot of the paged source's data the canvas last showed (#821, #1199).
    let pagingSnapshot: string | undefined;
    // What storage holds — compared before every write, so nothing is written
    // that is already there.
    let persisted = restored;

    const listeners = new Set<() => void>();
    let depth = 0;
    let dirty = false;
    let connected = true;
    // A store the canvas has already drawn — committed without a notification.
    let quietStore: PlanStore | undefined;

    /** The UI state a paged window's height reads (#823) — the store's grain
     *  and charts, and each row's collapse as the canvas draws it: a declared
     *  collapse not seeded yet is the collapse its landing will seed, and a
     *  parent the user never toggled takes what Collapse all, Expand all or a
     *  number of open levels left standing as it lands (#1777), so a window
     *  measures the same before and after its rows land. */
    const skeletonUi: SkeletonUi = {
        get grain() { return store.ui.grain; },
        collapsed: (key, declared, parent, depth) => {
            const own = store.overrides.get(key);
            if (own !== undefined) return own;
            if (parent && store.standing !== undefined) return standingFolds(store.standing, depth)!;
            return declared && !store.seeded.has(key) ? store.standing !== false : store.ui.collapsed.has(key);
        },
        get chartsExpanded() { return store.ui.chartsExpanded; },
    };
    /** The expand focus's context strips — what a window's rows draw at under
     *  it (a links focus elides runs across windows, and measures unfocused). */
    const expandFocus = (): PlanFocusCtx | undefined =>
        (store.ui.focus?.kind === "expand" ? { kind: "expand", key: store.ui.focus.key } : undefined);

    const paging = createPagingDriver({
        // Each landed window's height facts, once (#823) — the axis kind says
        // which rows draw as diagnostics.
        // A window's rows nesting under a row outside it — its block's section header — are a level under that
        // row, as the read that brought them places it: every window's read serves the header, so the first windows
        // to land, read before the canvas holds it, measure as every other does.
        skeletonOf: (rows, read) => windowSkeleton(rows, value?.axis.type, (parent) => underOf(parent, read)),
        // What the window's rows draw at NOW — the ledger follows the canvas's
        // collapse, grain, charts and expand focus, so a band that stands for
        // evicted rows is exactly as tall as they would draw.
        heightOf: (sk) => (value === undefined ? 0 : skeletonHeight(sk, skeletonUi, denseOf(value), expandFocus())),
        // At rest (#613): declared collapse, no charts, no focus — what the
        // slot rate is seeded from, so a first window that landed mid-collapse
        // does not describe every unvisited one by it. What Collapse all or
        // Expand all left standing is rest (#1777): every window still to land
        // arrives under it, so the rate follows it.
        restHeightOf: (sk) => (value === undefined ? 0 : skeletonHeight(sk, restUi(declaredGrainOf(value), store.standing), denseOf(value))),
        policy: options.policy,
        onChange: () => batch(() => {
            const landed = paging.getSnapshot();
            // A new result's rows have landed — a new narrowing's (#1344, #1354), or a new source's of the same record:
            // the row at the top of the view keeps its place where they draw it, and else the view starts at the top —
            // in this notification, so the canvas places it as it first draws them. A session's anchor still being
            // restored goes on. A new narrowing's rows are a new result's whether or not the last view stood in for
            // them: one that showed only rows not read yet stood in for nothing, and kept its offset into the new rows.
            const rowsIn = !landed.replacing && landed.rows.length > 0;
            const anew = rowsIn && narrowingDrawn !== undefined && landed.narrowing !== undefined && !sameNarrowing(landed.narrowing, narrowingDrawn);
            // A row a pick goes to (#1513) takes the view: no top row is kept for it to fight.
            const goesToRow = rowGoal !== undefined || searchRequest !== undefined;
            if (((replacing && !landed.replacing) || anew) && anchor.phase === "settled" && !goesToRow) {
                anchor = { saved: persisted.anchor, phase: "pending", keeping: true, restore: anchor.restore };
            }
            if (rowsIn) narrowingDrawn = landed.narrowing;
            replacing = landed.replacing;
            // Rows that arrive WITHOUT a data change carry their own declared
            // collapse: seed each declared key ONCE, the first time its row
            // appears — in the same notification as the rows themselves — and
            // each parent takes what Collapse all or Expand all left standing
            // (#1777), unless the user toggled it.
            store = planStoreReducer(store, {
                t: "seed", declaredCollapsed: declaredCollapsedOf(landed.rows), parents: groupKeysOf(landed.rows),
                depths: levelsOf(landed.rows).depths,
            }).store;
            // The levels the rows show, taken in as they land: known still once their windows leave (#1853).
            levels();
            // A window landing says nothing in the canvas's live region: what the source reads is the footer's
            // loading line's to say, once a load (#1398, CL12).
            // The source's data moved off the snapshot a search was answered
            // in: its match positions index rows that may have moved (#821), so
            // the query standing is asked again there (#1199). A new revision
            // over the same data — its windows read again, new events placed on
            // them, new drafts — is no new snapshot, and leaves the search
            // standing. The first snapshot a source names is not a move — a
            // search asked before it waited for it.
            if (landed.dataSnapshot !== pagingSnapshot) {
                if (pagingSnapshot !== undefined) seek.askAgain();
                pagingSnapshot = landed.dataSnapshot;
            }
            // A row a `focus` request waits for may have landed (#824).
            serveFocus();
            // The narrowing a pick left may be what the source reads now (#1513).
            serveRowGoal();
        }),
    });
    const seek = createSeekDriver({
        clearJump: () => paging.clearJump(),
        onChange: () => batch(() => undefined),
        keys: rowKeys,
    });

    /** The keys the rows name their elements by, as the root names them now (east-workspace#1696): String's before it has. */
    function rowKeys(): KindKeys {
        return data === undefined ? STRING_KEYS : planRowKeys(data.rowsKeyType);
    }

    // A bound state is the host's from the first frame (#824) — read before
    // the first snapshot, so the canvas never draws its own first.
    if (bound !== undefined) {
        const read = readBound(bound);
        if (read !== undefined) {
            boundSeen = read;
            adopt(read);
        }
    }

    let snapshot: PlanSnapshot = {
        store, groups: groupKeysOf(NO_ROWS), paging: paging.getSnapshot(), seek: seek.getSnapshot(), overlay, anchor, scroll, nav, announce,
        rowsHidden,
    };

    // What the paged windows' heights were last measured under (#823).
    let measuredUnder: {
        grain: PlanGrain; overrides: PlanStore["overrides"]; standing: PlanStanding; charts: ReadonlySet<RowKey>;
        expand: RowKey | undefined; dense: boolean;
    } | undefined;

    /** Measure every window the paged blocks have seen again when what their
     *  rows draw at moved — a collapse toggle, the grain, a chart toggle, an
     *  expand focus, the density — so the bands that stand for evicted rows
     *  follow, exactly as the rows would move inline (#823). A seed moves
     *  nothing here: a window measures an unseeded declared collapse as the
     *  collapse its seed will be. */
    function syncHeights(focus?: PlanRowOrigin): void {
        if (value === undefined || value.rows.type === "inline") return;
        const expand = store.ui.focus?.kind === "expand" ? store.ui.focus.key : undefined;
        const dense = denseOf(value);
        const m = measuredUnder;
        if (m !== undefined && m.grain === store.ui.grain && m.overrides === store.overrides && m.standing === store.standing
            && m.charts === store.ui.chartsExpanded && m.expand === expand && m.dense === dense) return;
        measuredUnder = {
            grain: store.ui.grain, overrides: store.overrides, standing: store.standing, charts: store.ui.chartsExpanded, expand, dense,
        };
        if (m !== undefined) paging.remeasure(focus);
    }

    /** Whether the window holding source element `row` has landed in a block. */
    function landedAt(p: PlanPagingSnapshot, row: number): boolean {
        const windows = p.total !== undefined ? Math.max(1, Math.ceil(p.total / p.windowEntries)) : undefined;
        const w = Math.floor(Math.max(0, row) / p.windowEntries);
        // An answer past the end (a key after every element) is the last window.
        const at = windows !== undefined ? Math.min(w, windows - 1) : w;
        for (const o of p.origin.values()) if (o.w === at) return true;
        return false;
    }

    /** Rebuild the snapshot from the parts — the same object when none moved. */
    function refresh(): void {
        const p = paging.getSnapshot();
        const s = seek.getSnapshot();
        const currentGroups = groupKeysOf(rows());
        // A data commit with the same parents needs no extra render.
        const groups = sameList(snapshot.groups, currentGroups, sameKey) ? snapshot.groups : currentGroups;
        // The key search's target: the first loaded row whose element sorts
        // at-or-after the sought key (a row's id starts with the key of the
        // element it came from, and the source serves its elements in key
        // order — #822), resolved once the matched element's window has
        // landed. A search SERVED takes the viewport back from the
        // skipped-row chip — the latest request wins — and is not served
        // again: the rows around it may land and leave as the reader scrolls.
        if (s.sought === null && !goingToRow) {
            searchRequest = undefined;
            if (scroll.targetKey !== undefined) scroll = { ...scroll, targetKey: undefined };
        } else if (searchRequest !== undefined && !p.replacing && landedAt(p, searchRequest.row)) {
            const loaded = elementRowsOf(p);
            const targetKey = loaded[firstAtOrAfter(loaded, searchRequest.key, rowKeys())]?.key;
            searchRequest = undefined;
            if (targetKey !== undefined) {
                const target = loaded.find((row) => row.key === targetKey)!;
                reveal(target, new Map(p.rows.map((row) => [row.key, row])));
                persistToggles();
                writeBound();
                scroll = { ...scroll, owner: "search", targetKey, searchSeq: scroll.searchSeq + 1 };
            }
        }
        const quiet = store === quietStore;
        quietStore = undefined;
        const othersSame = snapshot.groups === groups && snapshot.paging === p && snapshot.seek === s && snapshot.overlay === overlay
            && snapshot.anchor === anchor && snapshot.scroll === scroll && snapshot.nav === nav
            && snapshot.announce === announce && snapshot.rowsHidden === rowsHidden;
        if (snapshot.store === store && othersSame) return;
        // Only the store moved, and to what every reader already shows: no one
        // needs telling (see `setValue`).
        const drawn = quiet && othersSame;
        snapshot = { store, groups, paging: p, seek: s, overlay, anchor, scroll, nav, announce, rowsHidden };
        if (!drawn) dirty = true;
    }

    /** A row's name as the live region says it — its gutter label, or its
     *  key's words when the row is not at hand (#822). */
    function labelOf(key: RowKey): string {
        return rows().find((r) => r.key === key)?.gutter.label ?? rowKeyWords(key);
    }

    /** Put words in the live region (#819) — nothing when there are none. */
    function say(text: string | undefined): void {
        if (text !== undefined) announce = { text, seq: (announce?.seq ?? 0) + 1 };
    }

    /** The focus is on `key` now (#1398, CL10): an item but the one a far key set out from puts the view that key left
     *  back, while it stands in — the viewer moved on among its rows, and nothing is read for the jump. */
    function focusMoved(key: string): void {
        if (edgeFrom === undefined || key === edgeFrom) return;
        edgeFrom = undefined;
        if (paging.standing()) paging.clearJump();
    }

    /** Run `fn` as one action: whatever it changes notifies once, at the end. */
    function batch<T>(fn: () => T): T {
        depth += 1;
        try {
            return fn();
        } finally {
            depth -= 1;
            if (depth === 0) {
                refresh();
                if (dirty) {
                    dirty = false;
                    for (const listener of [...listeners]) listener();
                }
            }
        }
    }

    /** The depth of a window's row that nests under `parent`, a row outside the window: one under that row, as the
     *  blocks of the window's read place it — never the rows the canvas holds, which lack it while the first windows
     *  to land are measured. Asked once a window, as its skeleton is taken. */
    function underOf(parent: RowKey, read: readonly (readonly PlanRowValue[])[]): number {
        const parents = new Map<RowKey, RowKey>();
        for (const block of read) for (const row of block) if (row.parent.type === "some") parents.set(row.key, row.parent.value);
        return depthIn(parent, parents) + 1;
    }

    /** The canvas's rows — inline, or the resident paged ones. Read through
     *  the data-stable root, so the inline rows are the canvas's own objects. */
    function rows(): readonly PlanRowValue[] {
        if (data === undefined) return NO_ROWS;
        return data.rows.type === "inline" ? canvasRowsOf(data.rows.value) : paging.getSnapshot().rows;
    }

    /** The rows the canvas draws — its rows but those the viewer hides in the Series tab (#1853): the array the canvas
     *  draws, left out once per rows array. */
    function drawnRows(): readonly PlanRowValue[] {
        return drawnRowsOf(rows(), rowsHidden);
    }

    /** The levels of the rows the canvas draws (#1853) — a paged source's as its windows have shown them: what a window
     *  showed is known still once it leaves, so the count and the names never shrink as the view moves, and a window
     *  read again shows what its rows have now. They start again where the windows away may hold other rows: another
     *  source, or the same one deriving its rows another way (the paging driver's own test, #809); another narrowing,
     *  windows of another size or another count of entries, as the driver's own record of its windows does; the pick
     *  showing other series (#590), which a window's rows are made under; its blocks laid out another way — a section
     *  gone, or come — a window being kept by its block's place; or other rows hidden. Never at a new revision alone —
     *  a source the canvas composes over another names one at every read of its cells — whose windows are each taken in
     *  again as they land. Each rows array is taken in once, over the levels worked out once for it. */
    function levels(): PlanLevelNames {
        const drawn = drawnRows();
        const src = value === undefined ? undefined : windowedSourceOf(value.rows);
        if (value === undefined || src === undefined) return levelsOf(drawn);
        const p = paging.getSnapshot();
        let seen = levelsSeen;
        // The view the last result drew stands in while another is read (the driver's `replacing` and `standing`): the
        // rows drawn are that result's, and so are the levels — none of them is the new one's to take in.
        if (p.replacing || p.standing) return seen !== undefined && seen.hidden === rowsHidden ? seen.levels : levelsOf(drawn);
        // Which of its series the pick shows moves its state's version, as the wrappers' revisions name it. The switch
        // reaches the rows at the next revision the driver reads — every window read from then is made under it — so
        // the levels start again there, never while the toolbar, told of the write first, asks over the rows as they
        // were: those would be taken for the new pick's, and kept. A source naming no revision starts them at once.
        const picked = value.pick.type === "some" ? getStore().getKeyVersion(value.pick.value.key) : 0;
        const switched = seen !== undefined && seen.picked !== picked && (p.revision === undefined || p.revision !== seen.revision);
        const same = seen !== undefined && (seen.source === src || pagedSourceEquivalent(seen.source, src))
            && sameSaid(seen.narrowing, p.narrowing) && seen.entries === p.windowEntries
            && (seen.total === undefined || p.total === undefined || seen.total === p.total)
            && !switched && seen.hidden === rowsHidden && sameLayout(seen.blocks, p.blocks);
        if (seen === undefined || !same) {
            seen = {
                source: src, narrowing: p.narrowing, entries: p.windowEntries, total: p.total, picked, hidden: rowsHidden,
                blocks: p.blocks, revision: p.revision, rows: undefined, windows: new Map(), landed: new Set(), levels: NO_LEVELS,
            };
            levelsSeen = seen;
        }
        // The source handed now, where another one reads the same rows the same way; its count, once it is known; and
        // the revision its rows are read at.
        seen.source = src;
        if (p.total !== undefined) seen.total = p.total;
        seen.blocks = p.blocks;
        seen.revision = p.revision;
        // From the pick's switch until that revision the rows held are the last pick's, whose windows the next read
        // makes again: each shows its levels while it is drawn, and none is kept once it leaves — those away already
        // go now.
        const waiting = seen.picked !== picked;
        if (waiting && seen.landed.size > 0) {
            seen.landed.clear();
            seen.rows = undefined;
        }
        seeLevels(seen, drawn, p, (w) => !waiting && paging.landedAt(w * p.windowEntries));
        return seen.levels;
    }

    /** Fold or open every parent: Collapse all, or Expand all. */
    function setGroupsCollapsed(collapsed: boolean): void {
        // Include previously visited parents whose pages are evicted.
        // Changing a fold never reads the rest of the record.
        const keys = [...new Set([...groupKeysOf(rows()), ...store.overrides.keys(), ...store.seeded])];
        // With no parent held and none toggled — a view over rows not read — it still stands, for the parents the
        // windows away have shown (#1853).
        if (keys.length > 0 || levels().count > 0) foldGroups({ t: "groups.set", keys, collapsed });
    }

    /** Fold or open every parent in one action — Collapse all, Expand all, or a number of open levels — anchored on the
     *  first group or row in view, so the viewer keeps their place (#1817). */
    function foldGroups(e: Extract<PlanEvent, { t: "groups.set" | "groups.levels" }>): void {
        batch(() => {
            const anchorKey = readFoldAnchor?.();
            const anchorOrigin = anchorKey === undefined
                ? undefined
                : paging.getSnapshot().origin.get(anchorKey) ?? paging.seenAt(anchorKey);
            step(e);
            persistToggles();
            syncHeights(anchorOrigin);
            if (anchorKey !== undefined) {
                navSeq += 1;
                scroll = { ...scroll, owner: "nav", nav: { key: rowItemKey(anchorKey), align: "start", seq: navSeq } };
            }
        });
    }

    /** Write the user's toggles, and what Collapse all or Expand all left
     *  standing (#1777), when they differ from what storage holds (#813) —
     *  unless the root binds a `ui` state, which holds them instead (#824). */
    function persistToggles(): void {
        if (bound !== undefined) return;
        const collapse = [...store.overrides];
        const charts = [...store.ui.chartsExpanded];
        if (sameList(persisted.collapse, collapse, sameToggle) && sameList(persisted.charts, charts, sameKey)
            && persisted.standing === store.standing) return;
        persisted = { ...persisted, collapse, charts };
        if (store.standing !== undefined) persisted.standing = store.standing;
        options.persist?.(persisted);
    }

    /** Keep the canvas's own window under its storage key as a gesture moves it (#813, #1344): what a remount opens
     *  on. The hold moves only while no source of the slice holds the window — a source's window is its own state —
     *  and nothing is written that storage already holds. Bound or not: the window is the reader's place, as the
     *  scroll anchor is, never a toggle the host holds. It is kept as a range (#1740): the period its columns take is
     *  worked out again as the canvas opens. */
    function persistWindow(): void {
        const hold = options.windowHold;
        const shown = hold?.last;
        const kind = value?.axis.type;
        if (hold === undefined || shown === undefined || (kind !== "time" && kind !== "number")) return;
        // A source holding the window keeps it in its own state.
        if (planWindowParts(planSlices(value!), kind, hold.rows).length > 0) return;
        const next: PlanOwnWindow = { kind, min: shown[0], max: shown[1] };
        if (sameOwnWindow(persisted.window, next)) return;
        persisted = { ...persisted, window: next };
        options.persist?.(persisted);
    }

    /** Reconcile the UI state against the rows the value holds (#610). */
    function reconcile(v: PlanRootValue): void {
        const inline = v.rows.type === "inline";
        const current = rows();
        store = planStoreReducer(store, {
            t: "reconcile",
            alive: new Set(current.map((r) => r.key)),
            // A paged source's resident rows are not all its rows: a key
            // missing from them may simply not have landed (#813).
            complete: inline,
            declaredCollapsed: declaredCollapsedOf(current),
            declaredGrain: declaredGrainOf(v),
            parents: groupKeysOf(current),
            depths: levelsOf(current).depths,
        }).store;
        persistToggles();
    }

    /** One interaction's transition and its effects — the core of `dispatch`,
     *  for the canvas's own moves too (a focus request opening a section).
     *
     *  Bound, the write-back is queued BEFORE the effects queue the author's
     *  callbacks (#824): a callback that reads the bound state reads the
     *  interaction in it, and what it writes lands after the canvas's own
     *  write — the host's word, taken — rather than under it. */
    function step(e: PlanEvent): void {
        const next = planStoreReducer(store, { t: "event", e });
        store = next.store;
        writeBound();
        if (value !== undefined && next.effects.length > 0) runPlanEffects(next.effects, value, options.windowHold);
    }

    // ── The bound `ui` state (#824) ────────────────────────────────────────

    /** The bound handle's state — `undefined` when reading it throws. */
    function readBound(handle: PlanUiBindValue): PlanUiStateValue | undefined {
        try {
            return handle.read();
        } catch (err) {
            console.error("[Plan] ui state read failed:", err);
            return undefined;
        }
    }

    /** The ids of `keys`, in the order `before` lists them, the rest after —
     *  so a write-back moves no id the host placed. */
    function idsOf(keys: Iterable<RowKey>, before: readonly PlanRowId[]): PlanRowId[] {
        const wanted = new Map<RowKey, PlanRowId>();
        for (const key of keys) {
            // A repeated row names its original's id (`rowIdOfKey`) — once.
            const id = rowIdOfKey(key);
            if (id !== undefined && !wanted.has(rowKeyOf(id))) wanted.set(rowKeyOf(id), id);
        }
        const out: PlanRowId[] = [];
        for (const id of before) {
            const text = rowKeyOf(id);
            if (wanted.has(text)) {
                out.push(id);
                wanted.delete(text);
            }
        }
        for (const id of wanted.values()) out.push(id);
        return out;
    }

    /** The canvas's interaction state as a bound state — a request spent. */
    function boundStateOf(): PlanUiStateValue {
        const folded: RowKey[] = [];
        const opened: RowKey[] = [];
        for (const [key, collapsed] of store.overrides) (collapsed ? folded : opened).push(key);
        const selected = store.ui.selected !== null ? rowIdOfKey(store.ui.selected) : undefined;
        return {
            selected: selected !== undefined ? some(selected) : none,
            collapsed: idsOf(folded, boundSeen?.collapsed ?? []),
            expanded: idsOf(opened, boundSeen?.expanded ?? []),
            charts: idsOf(store.ui.chartsExpanded, boundSeen?.charts ?? []),
            focus: none,
        };
    }

    /** Write the canvas's state back to the host, when it moved — at the end
     *  of the turn, the latest state once. */
    function writeBound(): void {
        if (bound === undefined) return;
        const next = boundStateOf();
        if (boundSeen !== undefined && uiStateEqual(next, boundSeen)) return;
        boundSeen = next;
        if (writing) return;
        writing = true;
        queueMicrotask(() => {
            writing = false;
            const handle = bound;
            const state = boundSeen;
            if (handle === undefined || state === undefined) return;
            try {
                handle.write(state);
            } catch (err) {
                console.error("[Plan] ui state write failed:", err);
            }
        });
    }

    /** Take the host's state: its selection, folds and charts replace the
     *  canvas's, and a `focus` request is spent and queued. */
    function adopt(s: PlanUiStateValue): void {
        const collapse = new Map<RowKey, boolean>();
        for (const id of s.expanded) collapse.set(rowKeyOf(id), false);
        // A row both folded and opened is folded.
        for (const id of s.collapsed) collapse.set(rowKeyOf(id), true);
        store = planStoreReducer(store, {
            t: "external",
            selected: s.selected.type === "some" ? rowKeyOf(s.selected.value) : null,
            collapse,
            charts: new Set(s.charts.map(rowKeyOf)),
        }).store;
        if (s.focus.type === "some") {
            focusRequest = { key: rowKeyOf(s.focus.value), id: s.focus.value, phase: "resolve" };
            // Spent at once: the state says so whatever serving it takes.
            writeBound();
        }
    }

    /** Look at the bound state — a state the canvas has not seen is the
     *  host's write, and is taken. */
    function syncBound(): void {
        // Bound no more: the next binding is read afresh.
        if (bound === undefined) {
            boundSeen = undefined;
            return;
        }
        // The canvas's own write is on its way: what the handle holds is older.
        if (writing) return;
        const read = readBound(bound);
        if (read === undefined || (boundSeen !== undefined && uiStateEqual(read, boundSeen))) return;
        boundSeen = read;
        adopt(read);
        serveFocus();
        syncHeights();
    }

    /** Open a row's folded ancestors — and the group grain, when it folds the
     *  top group the row sits under — as the user would to see it. */
    function reveal(row: PlanRowValue, byKey: ReadonlyMap<RowKey, PlanRowValue>): void {
        let top = row;
        for (let up = row.parent; up.type === "some";) {
            const parent = byKey.get(up.value);
            if (parent === undefined) break;
            if (store.ui.collapsed.has(parent.key)) step({ t: "group.toggle", key: parent.key });
            top = parent;
            up = parent.parent;
        }
        if (top !== row && top.kind.type === "group" && store.ui.grain === "group") {
            // A grain change clears the selection — the user's rule when they
            // switch; the host's request keeps what the host selected.
            const selected = store.ui.selected;
            step({ t: "grain.set", grain: "resource" });
            if (selected !== null && store.ui.selected !== selected) store = { ...store, ui: { ...store.ui, selected } };
        }
    }

    /** Serve a `focus` request as far as it can go now. */
    function serveFocus(): void {
        const req = focusRequest;
        if (req === undefined || value === undefined) return;
        const current = rows();
        const row = current.find((r) => r.key === req.key);
        if (row !== undefined) {
            focusRequest = undefined;
            reveal(row, new Map(current.map((r) => [r.key, r])));
            // To the top of the view, and the tab stop — DOM focus stays where
            // it is: the host asked for the row to be shown, not the keyboard.
            const item = rowItemKey(row.key);
            navSeq += 1;
            nav = { ...nav, active: item };
            scroll = { ...scroll, owner: "nav", nav: { key: item, align: "start", seq: navSeq } };
            persistToggles();
            syncHeights();
            writeBound();
            return;
        }
        // Not on the canvas: a paged row may yet land; an inline one will not.
        if (value.rows.type === "inline") {
            focusRequest = undefined;
            return;
        }
        switch (req.phase) {
            case "resolve": {
                // Seen before — its window, opened.
                const seen = paging.seenAt(req.key);
                if (seen !== undefined) {
                    focusRequest = { ...req, phase: "opening" };
                    paging.openAt(seen.w * paging.getSnapshot().windowEntries, seen.block);
                    return;
                }
                // Never seen — sought by the key of the element it comes from: a String key by its literal, a key of any
                // other type by its text, which is its literal (east-workspace#1696).
                const element = req.id.type === "entry" ? req.id.value.path[0] : undefined;
                if (element === undefined || value.rows.value.seek.type !== "some") {
                    focusRequest = undefined;
                    return;
                }
                const waiting = { ...req, phase: "seeking" as const };
                focusRequest = waiting;
                seek.find({ key: rowKeys().text ? printString(element) : element }).then(
                    (range) => batch(() => {
                        if (focusRequest !== waiting) return;
                        // The request's search, not the toolbar's: it leaves
                        // no query behind to take the scroll back.
                        seek.clear();
                        if (!range.found) {
                            focusRequest = undefined;
                            return;
                        }
                        focusRequest = { ...req, phase: "opening" };
                        paging.jumpToElement(range.row);
                        serveFocus();
                    }),
                    () => batch(() => { if (focusRequest === waiting) focusRequest = undefined; }),
                );
                return;
            }
            case "seeking":
                return;
            case "opening":
                // Its window settled without the row: nowhere left to look.
                if (!paging.jumping()) focusRequest = undefined;
                return;
        }
    }

    /** Go to the row a pick placed, once the source reads the narrowing it was placed in (#1513). */
    function serveRowGoal(): void {
        const goal = rowGoal;
        const reading = paging.getSnapshot().narrowing;
        if (goal === undefined || reading === undefined || !sameNarrowing(reading, goal.narrowing)) return;
        rowGoal = undefined;
        searchRequest = { key: goal.key, row: goal.row };
        paging.jumpToElement(goal.row);
    }

    /** Ask for the row of the element `row` under the standing search. */
    function requestSearch(row: number): void {
        const sought = seek.getSnapshot().sought;
        if (sought !== null) searchRequest = { key: seek.keyAt(row) ?? sought.key, row };
    }

    const search: Omit<PlanSearch, "resetKey" | "requery" | "keyType"> = {
        find: (q, again) => {
            searchJump++;
            // The query standing, asked again at a new snapshot (#1199): its
            // answer indexes that snapshot's rows, and the view stays put.
            if (again === true) return seek.find(q);
            // A new search takes the viewport back from the skipped-row chip,
            // and the previous one's row, still waiting, is not served.
            batch(() => {
                searchRequest = undefined;
                if (scroll.owner !== "search") scroll = { ...scroll, owner: "search" };
            });
            const found = seek.find(q);
            // Its answer names the element the match run starts at (or would
            // sit at): the canvas goes there once that element's window is on
            // it — typed ahead over loaded rows, at once. A superseded search
            // rejects, and asks for nothing.
            found.then((range) => batch(() => requestSearch(range.row)), () => undefined);
            return found;
        },
        listRange: (row, limit) => seek.listRange(row, limit),
        // Hand the driver the matched ELEMENT: residency rebases there and the
        // windows in between are never fetched (#577) — and the canvas goes to
        // the search's row once that window lands.
        jump: (row) => batch(() => {
            const seq = ++searchJump;
            paging.jumpToElement(row);
            if (seek.keyAt(row) !== undefined) requestSearch(row);
            else void seek.listRange(row, 1).then(() => batch(() => {
                if (seq === searchJump) requestSearch(row);
            }), () => undefined);
        }),
        clear: () => batch(() => { searchJump++; seek.clear(); }),
    };

    return {
        getSnapshot: () => snapshot,
        subscribe(listener) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
        setValue(next, nextData) {
            batch(() => {
                const prev = value;
                const dataChanged = !Object.is(nextData, data);
                value = next;
                data = nextData;
                bound = getSomeorUndefined(next.ui);
                const src = windowedSourceOf(next.rows);
                seek.setSource(src);
                // The rows of one record narrowed anew (#1344): the same record, so the rows standing are kept until
                // the new narrowing's windows land.
                const before = prev === undefined ? undefined : planPart(planSlices(prev), ROWS_SOURCE);
                const after = planPart(planSlices(next), ROWS_SOURCE);
                const keep = before !== undefined && after !== undefined && sameSource(before.sourceId, after.sourceId);
                // Its windows hold as many entries as the root says (#1714).
                paging.setSource(src, keep, Number(next.windowEntries));
                // Which rows draw as diagnostics is the axis kind's to say:
                // the windows take their skeletons again.
                if (prev !== undefined && src !== undefined && prev.axis.type !== next.axis.type) paging.reskeleton();
                if (dataChanged) {
                    const grain = store.declaredGrain;
                    reconcile(next);
                    const reconciled = store;
                    // Bound, the host's word outranks what the reconcile
                    // pruned: a row it names that only now arrives follows it.
                    if (bound !== undefined && boundSeen !== undefined) adopt(boundSeen);
                    // The canvas drew this value's reconciled view, so the
                    // commit moves nothing a reader shows — unless the declared
                    // grain changed, which clears the selection and focus of
                    // rows that are still there (and read the store itself),
                    // or the host's state put back what the reconcile pruned.
                    if (store.declaredGrain === grain && store === reconciled) quietStore = store;
                }
                // The host's write — its Reactive rendered this value (#824).
                syncBound();
                // A row a `focus` request waits for may have arrived.
                serveFocus();
                // A new density, or a grain the declaration changed, redraws
                // the paged windows' rows at other heights.
                syncHeights();
            });
        },
        setWords(next) {
            // Nothing on screen reads them from here — only what is said next.
            words = next;
        },
        dispatch(e) {
            batch(() => {
                const before = store.ui;
                // The period the columns take follows the range a preset sets: what it was, to say what it became.
                const resolutionBefore = e.t === "resolution.set" && value !== undefined
                    ? currentScale(value, options.windowHold)?.resolution : undefined;
                // Bound, what the user did is the host's to hold (#824) —
                // written back by the step, ahead of the callbacks it fires.
                step(e);
                persistToggles();
                // A collapse, the grain, a chart or an expand focus redraws the
                // paged windows' rows at other heights (#823).
                syncHeights();
                // What the interaction changed, for the live region (#819) —
                // said by the action that did it, so a reconcile or a landing
                // that moves the same state says nothing.
                say(announcementOf(e, before, store.ui, labelOf, words));
                if (e.t === "resolution.set" && value !== undefined) {
                    const after = currentScale(value, options.windowHold)?.resolution;
                    if (after !== undefined && after !== resolutionBefore) say(words.m.announceResolution({ resolution: after }));
                }
            });
        },
        groupKeys: () => groupKeysOf(rows()),
        allGroupsFolded(givenKeys) {
            const current = rows();
            const keys = givenKeys ?? groupKeysOf(current);
            if (keys.length === 0) return false;
            if (store.ui.grain === "group") return true;
            const isPaged = data !== undefined && data.rows.type !== "inline";
            const incomplete = isPaged && !paging.getSnapshot().complete;
            // Under Expand all, or a number of open levels, the top parents not read yet arrive open.
            if (incomplete && (store.standing === false || typeof store.standing === "number")) return false;
            const collapsed = store.ui.collapsed;
            const parents = parentOfMap(current);
            for (const key of keys) {
                if (!collapsed.has(key) && !hasCollapsedAncestor(key, parents, collapsed)) return false;
            }
            if (incomplete && store.standing !== true) {
                for (const key of keys) {
                    if (!hasCollapsedAncestor(key, parents, collapsed) && !store.seeded.has(key)) return false;
                }
            }
            if (store.overrides.size > 0) {
                const resident = residentKeysOf(current);
                for (const [key, isCollapsed] of store.overrides) {
                    if (!isCollapsed && !resident.has(key)) return false;
                }
            }
            return true;
        },
        setGroupsCollapsed,
        setRowsHidden(hidden) {
            // Another reading that hides the same rows is no change: the rows drawn, and their levels, are the ones held.
            if (sameRowsHidden(hidden, rowsHidden)) return;
            // A new snapshot, so whoever reads the levels reads them again — started again here, from the rows drawn now,
            // whether or not anyone asks before their windows leave.
            batch(() => {
                rowsHidden = hidden;
                levels();
            });
        },
        levelCount: () => levels().count,
        levelNames() {
            const titles = value?.seriesTitles;
            return levels().series.map((series) => (series === undefined ? undefined : titles?.get(series)));
        },
        openLevels() {
            const current = drawnRows();
            const { collapsed, grain } = store.ui;
            const known = levels().count;
            const { overrides, standing } = store;
            const p = paging.getSnapshot();
            // The toolbar asks as each action ends: worked out again only as the rows, their folds or their levels move.
            const held = openLevelsAt;
            if (held !== undefined && held.rows === current && held.paging === p && held.collapsed === collapsed && held.grain === grain
                && held.count === known && held.overrides === overrides && held.standing === standing) return held.open;
            let open = 0;
            if (grain !== "group") {
                const { depths, count } = levelsOf(current);
                const parents = parentOfMap(current);
                for (const [key, depth] of depths) {
                    if (depth >= open && !collapsed.has(key) && !hasCollapsedAncestor(key, parents, collapsed)) open = depth + 1;
                    // Every level open: none deeper to find.
                    if (open === count) break;
                }
                // Every level the rows held show is open, and deeper ones were seen in windows that have left (#1853):
                // those are open as far as their rows would draw now — each window's skeleton, under the folds as they
                // stand: what the viewer toggled, what was left standing, what a row declares — never guessed, and
                // never past the levels there are. A row the viewer hides opens none, and is no row under another.
                if (open === count && count < known) {
                    const hidden = rowsHidden;
                    const draws = (key: RowKey): boolean => {
                        const id = hidden === undefined ? undefined : rowIdOfKey(key);
                        return hidden === undefined || id === undefined || !hidesRow(hidden, id);
                    };
                    const seen = paging.openSeen(
                        (key, declared, depth) => skeletonUi.collapsed(key, declared, true, depth),
                        (parent) => draws(parent) && !collapsed.has(parent) && !hasCollapsedAncestor(parent, parents, collapsed),
                        hidden === undefined ? undefined : draws);
                    open = Math.min(known, Math.max(open, seen));
                }
            }
            openLevelsAt = { rows: current, paging: p, collapsed, grain, count: known, overrides, standing, open };
            return open;
        },
        setOpenLevels(open) {
            // Every parent held, by its depth — those the viewer hides too, as Collapse all folds them — though the
            // levels there are, and so where Expand all begins, are those the rows drawn have shown (#1853).
            const current = rows();
            const held = levelsOf(current).depths;
            const count = levels().count;
            // No more than the levels there are: none open is Collapse all, every one open Expand all.
            if (open <= 0 || open >= count) {
                setGroupsCollapsed(open <= 0);
                return;
            }
            // The parents held, by their depths; and, as Collapse all keeps them, those the user toggled or that declared
            // a fold whose windows have left, by the depths they were seen at (#1853). A parent of no depth known — never
            // seen by this result — is set as it is read, by its depth: the level takes its toggle, as Collapse all and
            // Expand all take every toggle for their own (`groups.levels`). Changing a fold never reads the rest of the record.
            const resident = residentKeysOf(current);
            const away = paging.depthsSeen([...new Set([...store.overrides.keys(), ...store.seeded])].filter((key) => !resident.has(key)));
            const depths = away.size === 0 ? held : new Map([...held, ...away]);
            foldGroups({ t: "groups.levels", keys: [...depths.keys()], depths, open });
        },
        setFoldAnchorReader(reader) {
            readFoldAnchor = reader;
        },
        selectEvents(keys, row) {
            batch(() => {
                const before = store.ui;
                const current = rows();
                const at = row !== null ? current.find((r) => r.key === row) : undefined;
                // Opened first: a grain change clears the selection.
                if (at !== undefined) reveal(at, new Map(current.map((r) => [r.key, r])));
                const e: PlanEvent = { t: "elements.select", keys, row };
                step(e);
                if (at !== undefined) {
                    // Into view, and the tab stop — DOM focus stays on the
                    // control that asked, as a host's focus request leaves it.
                    const item = rowItemKey(at.key);
                    navSeq += 1;
                    nav = { ...nav, active: item };
                    scroll = { ...scroll, owner: "nav", nav: { key: item, align: "auto", seq: navSeq, row: at.key } };
                }
                persistToggles();
                syncHeights();
                // The selection is what the reader asked for: the folds and the
                // grain it took are said by the canvas as it draws them.
                say(announcementOf(e, before, store.ui, labelOf, words));
            });
        },
        revealRow(key) {
            batch(() => {
                const current = rows();
                const row = current.find((r) => r.key === key);
                if (row === undefined) return;
                reveal(row, new Map(current.map((r) => [r.key, r])));
                persistToggles();
                syncHeights();
            });
        },
        focusItem(key, align) {
            batch(() => {
                focusMoved(key);
                navSeq += 1;
                nav = { active: key, request: { key, seq: navSeq } };
                if (align !== undefined) scroll = { ...scroll, owner: "nav", nav: { key, align, seq: navSeq } };
            });
        },
        showItem(key, align) {
            batch(() => {
                navSeq += 1;
                scroll = { ...scroll, owner: "nav", nav: { key, align, seq: navSeq } };
            });
        },
        itemFocused(key) {
            if (nav.active === key) return;
            batch(() => {
                focusMoved(key);
                nav = { ...nav, active: key };
            });
        },
        focusDone(seq) {
            if (nav.request === null || nav.request.seq !== seq) return;
            batch(() => { nav = { ...nav, request: null }; });
        },
        elementClick(ref) {
            // ONE callback over the element ref (#824) — the LATEST root's.
            const fn = value !== undefined ? getSomeorUndefined(value.onElementClick) : undefined;
            if (fn !== undefined) queueMicrotask(() => fn(ref));
        },
        overlayIntent(kind, ref, open) {
            batch(() => {
                const current = overlay[kind];
                if (!open) {
                    // Close unmounts the body — never a stale hidden surface.
                    if (current !== null && refEqual(current.ref, ref)) overlay = { ...overlay, [kind]: null };
                    return;
                }
                // Already open for this element: resolved once per open, never
                // again while it stays open.
                if (current !== null && refEqual(current.ref, ref)) return;
                const resolver = value !== undefined
                    ? getSomeorUndefined(kind === "popover" ? value.popover : value.hover)
                    : undefined;
                if (resolver === undefined) return;
                // The resolver runs FIRST and only a `some` body opens — an
                // empty surface never flashes. One that throws opens nothing.
                let body: PlanOverlayBody | undefined;
                try {
                    const res = resolver(ref);
                    body = res.type === "some" ? res.value : undefined;
                } catch (err) {
                    console.error(`[Plan] ${kind} resolver failed:`, err);
                }
                if (body === undefined) return;
                overlay = kind === "popover"
                    // A click takes the surface: the hover card over the same
                    // spot would sit on top of what was asked for.
                    ? { ...overlay, popover: { ref, body }, hover: null }
                    : { ...overlay, hover: { ref, body } };
            });
        },
        tooltipIntent(tip) {
            batch(() => {
                if (tip === null) {
                    if (overlay.tooltip !== null) overlay = { ...overlay, tooltip: null };
                    return;
                }
                if (overlay.tooltip?.key === tip.key && overlay.tooltip.text === tip.text) return;
                overlay = { ...overlay, tooltip: tip };
            });
        },
        refreshSource() {
            batch(() => paging.refresh());
        },
        reportViewport(at, scrolling) {
            // The new result's top row still to be put back (#1344): where the view rests is the last result's place,
            // held until the canvas places the row — honoured then only where nothing scrolls the view.
            if (anchor.keeping && anchor.phase !== "settled") {
                heldReport = { at, scrolling };
                return;
            }
            batch(() => paging.reportViewport(at, scrolling));
        },
        setKeepLoaded(keep) {
            batch(() => paging.setKeepLoaded(keep));
        },
        jumpToEdge(edge, from) {
            batch(() => {
                const total = paging.getSnapshot().total;
                const element = edge === "first" ? 0 : total === undefined ? undefined : Math.max(0, total - 1);
                if (element === undefined) return;
                edgeFrom = from;
                paging.standTo(element);
            });
        },
        committed(rendered) {
            batch(() => {
                paging.committed(rendered);
                // A `focus` request's window settled — with its row, or not.
                serveFocus();
            });
        },
        retry(w) {
            batch(() => paging.retry(w));
        },
        entryOf: (id, at) => paging.entryOf(id, at),
        landedAt: (at) => paging.landedAt(at),
        placeOf: (key) => paging.placeOf(key),
        search,
        goToRow(key, row, narrowing) {
            batch(() => {
                goingToRow = true;
                searchRequest = undefined;
                rowGoal = { key, row, narrowing };
                if (scroll.owner !== "search") scroll = { ...scroll, owner: "search" };
                serveRowGoal();
            });
        },
        leaveRow() {
            batch(() => {
                goingToRow = false;
                rowGoal = undefined;
                searchRequest = undefined;
                paging.clearJump();
            });
        },
        seekSkipped() {
            batch(() => { scroll = { ...scroll, owner: "skipped", skippedSeq: scroll.skippedSeq + 1 }; });
        },
        placeAnchor(items, bounded) {
            if (anchor.phase === "settled") return;
            batch(() => {
                const saved = anchor.saved;
                if (anchor.keeping) {
                    // A new result's rows (#1344, #1354): the row at the top of the view put back by its key and the px
                    // into it where they draw it, and else the view at the top — a bounded frame's, which scrolls
                    // itself; an unbounded canvas's place is its page's, and the narrow list keeps none.
                    const held = heldReport;
                    if (bounded && saved !== null) {
                        if (items.length === 0) return;
                        // Only a row is kept: a run of rows not read is keyed by its side alone, and the new result's run
                        // on that side stands for other rows — a view that rested over one starts at the top.
                        const at = items.findIndex((it) => it.kind === "row" && bodyItemKey(it) === saved.key);
                        // The frame's scroll to the row reports where it lands.
                        heldReport = undefined;
                        anchor = { saved, phase: "settled", keeping: false, restore: at >= 0 ? { index: at, offset: saved.offset } : { index: 0, offset: 0 } };
                        return;
                    }
                    // Nothing scrolls the view: where it rested while it was being placed is its place again.
                    heldReport = undefined;
                    anchor = { ...anchor, phase: "settled", keeping: false };
                    if (held !== undefined) paging.reportViewport(held.at, held.scrolling);
                    return;
                }
                // Only a bounded frame scrolls itself: an unbounded canvas's
                // place is its page's, and the narrow list keeps none.
                if (saved === null || !bounded) {
                    anchor = { ...anchor, phase: "settled" };
                    return;
                }
                if (items.length === 0) {
                    // Nothing drawn yet: what the place is put back against is still to land — unless nothing ever will,
                    // the rows inline and none of them, or the paged source counted empty under its narrowing (#1398).
                    // Then there is nothing to seek, and the place settles where the view is.
                    const snap = paging.getSnapshot();
                    const empty = value !== undefined && (value.rows.type === "inline" || (snap.total === 0 && !snap.replacing));
                    if (empty) anchor = { ...anchor, phase: "settled" };
                    return;
                }
                if (saved.element !== undefined && value !== undefined && value.rows.type !== "inline") {
                    // The view rested over rows not read (#1398): its element's window opened where it is — a rebase,
                    // not a walk — and the view put back as many px into that window once it is in, as its rows or as
                    // its failure's band. Never the saved key: the run on that side stands for other rows now.
                    const block = saved.block ?? undefined;
                    if (anchor.phase === "pending") {
                        anchor = { ...anchor, phase: "seeking" };
                        paging.openAt(saved.element, block);
                        return;
                    }
                    const snap = paging.getSnapshot();
                    // An element past the end — saved against a longer source — is in the last window, as `openAt` reads it.
                    const savedW = Math.floor(saved.element / snap.windowEntries);
                    const w = openedWindow(snap, savedW);
                    const ours = (b: number) => block === undefined || b === block;
                    const first = items.findIndex((it) => {
                        if (it.kind === "failed") return it.failure.w === w && ours(it.failure.block);
                        if (it.kind !== "row") return false;
                        const o = snap.origin.get(it.row.row.key);
                        return o !== undefined && o.w === w && ours(o.block);
                    });
                    // On its way still; once the jump has settled without an item of the window — its rows all folded
                    // away — the clamped index, as for a row gone.
                    if (first < 0 && paging.jumping()) return;
                    anchor = {
                        ...anchor,
                        phase: "settled",
                        restore: first >= 0
                            ? { index: first, offset: w === savedW ? saved.offset : 0 }
                            : { index: Math.min(saved.index, items.length - 1), offset: 0 },
                    };
                    return;
                }
                const at = items.findIndex((it) => bodyItemKey(it) === saved.key);
                if (at < 0 && value !== undefined && value.rows.type !== "inline" && saved.window !== null) {
                    // A paged canvas may simply not have loaded the row yet:
                    // open its block at the window it came from before calling
                    // it gone — a rebase, not a walk.
                    const block = saved.block ?? undefined;
                    if (anchor.phase === "pending") {
                        anchor = { ...anchor, phase: "seeking" };
                        // The entry its window began at, by the size the window was counted in (#1714): a window's size
                        // is the root's to say, and may be another now. An anchor that names none is read at the size now.
                        paging.openAt(saved.window * (saved.entries ?? paging.getSnapshot().windowEntries), block);
                        return;
                    }
                    // On its way still. Once the jump has settled — the window opened for it in and drawn: its last, past
                    // the end of a source that has shrunk since (#1398), its rows or its failure's band — a row it did not
                    // bring settles the place on the clamped index, as for a row gone: whatever drew none of it, a source
                    // with no row left or blocks laid out anew, as the element path settles.
                    if (paging.jumping()) return;
                }
                anchor = {
                    ...anchor,
                    phase: "settled",
                    restore: at >= 0
                        ? { index: at, offset: saved.offset }
                        : { index: Math.min(saved.index, items.length - 1), offset: 0 },
                };
            });
        },
        anchorChanged(at, items) {
            // Nothing is persisted until the saved anchor is restored: the
            // restore's own scroll must not overwrite what it is restoring.
            if (anchor.phase !== "settled") return;
            const item = items[at.index];
            if (item === undefined) return;
            // Over rows not read — a run, or a failed window's band (#1398) — the element under the view's top, and the
            // px into its window: a run's key names only its side, which stands for other rows by the time a remount
            // draws it, and a failed band's names a window that may read by then. The band as these items drew it: the
            // view's own report at the same rest may have moved the driver's run on already.
            const band = item.kind === "band" ? item.band : item.kind === "failed" ? item.failure : undefined;
            const unread = band === undefined ? undefined : paging.unreadPlace(band, at.offset);
            const origin = item.kind === "row" ? paging.getSnapshot().origin.get(item.row.row.key) : undefined;
            // A window's number is counted in windows of the size the canvas reads at now, which the place says (#1714).
            const entries = paging.getSnapshot().windowEntries;
            const next: PlanAnchor = band !== undefined && unread !== undefined
                ? {
                    key: bodyItemKey(item),
                    offset: unread.px,
                    index: at.index,
                    window: Math.floor(unread.element / entries),
                    block: band.block,
                    element: unread.element,
                    entries,
                }
                : {
                    key: bodyItemKey(item),
                    offset: at.offset,
                    index: at.index,
                    window: origin?.w ?? null,
                    block: origin?.block ?? null,
                    ...(origin !== undefined && { entries }),
                };
            if (sameAnchor(persisted.anchor, next)) return;
            persisted = { ...persisted, anchor: next };
            options.persist?.(persisted);
        },
        connect() {
            if (!connected) {
                connected = true;
                batch(() => {
                    paging.refresh();
                    seek.refresh();
                });
            }
            // A bound state is written from outside while the canvas listens
            // (#824) — and may have been while it did not.
            const stopUi = options.subscribeUi?.(() => batch(() => syncBound()));
            // Each move of the canvas's own window — a key, the brush, the date navigator — kept as it lands (#813).
            const stopWindow = options.windowHold?.subscribe(persistWindow);
            batch(() => syncBound());
            return () => {
                connected = false;
                stopUi?.();
                stopWindow?.();
                paging.disconnect();
                seek.disconnect();
            };
        },
    };
}

export type { PlanPagingSnapshot } from "./paging.js";
export type { PlanSeekSnapshot } from "./seek.js";
