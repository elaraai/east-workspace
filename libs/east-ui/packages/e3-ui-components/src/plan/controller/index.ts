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
 * # The folds a window of lean rows is made under (#1847)
 *
 * Over lean rows whose series make their rows by one walk (the root's seam
 * carries `lazy`), a window holds the rows that show and the rows directly
 * beneath them, made under the store's folds: each row the viewer toggled and
 * what Collapse all or Expand all left standing — the same formula the store
 * folds a row by — and the paths the page asks the walk to step beneath
 * whatever the folds say ({@link PlanFolds}). The canvas's wrapper reads them
 * as it is asked for a window ({@link PlanController.folds}). Every action that
 * moves them — a group toggled, Collapse all or Expand all, a bound `ui` state
 * taken, a row revealed, a links focus — reads the windows again in its own
 * batch, after the store has stepped and before the heights are synced, so the
 * render that first shows a row holds the rows beneath it; a landing's
 * notification does so as it ends. A row asked for that no window made — it
 * stands beneath a folded row — has the walk step through its path, is
 * revealed as any row is, and is let go once its ancestors are open. Nothing
 * of it runs for a Plan whose seam carries no `lazy`, nor below 480px, where
 * the narrow layout's cards walk every row a group nests.
 *
 * Collapse all, Expand all or a number of open levels left standing anew
 * opens the windows an entry at a time (`waiting`) — the one mechanism,
 * whichever stands, differing only in the folds the rows are made under:
 * every window held waits, keeping the rows it was made under. The source is
 * asked at once what it holds of each made under the folds now, making none
 * (the driver's `ahead`, no rows asked for): every entry whose rows held cut
 * to them — the rows that show and those directly beneath them, the very
 * rows, by the walk's own rule (e3-ui's `planNestedCut`) — stands under them
 * from the click on, and a window every entry of which does so waits no more,
 * handed on whole in the click with no row of it made by the walk. So a level
 * folded, fewer open levels or Collapse all over rows held makes none, and a
 * level opened makes only the entries whose new level's rows are not all
 * held. An entry the walk is to make — a row above the new level that was
 * folded before, or a row deriving from rows beneath it that the new folds
 * flip — waits as Expand all's does: in the click's own batch only the
 * entries the view shows are opened —
 * from the anchor's down until the rows made fill the view and the overscan
 * its frame mounts below it, and the one above while those above it do not
 * fill the overscan — each read again, grafted into its window, before the
 * next is looked for. A window is handed on mixed: its entries opened made
 * under the folds now, the rest as they were made. The rest of each window is
 * made ahead a slice at a time, a task a slice (`setTimeout`, so input is taken
 * between), nearest the view first, a slice about `AHEAD_ROWS` rows: the
 * wrapper keeps what it makes beside the window and hands nothing on (the
 * driver's `ahead`), so no slice moves the folds' version or costs the page a
 * pass over its rows — and the layers over it do to the slice what they do to a
 * window's rows as it is made (the event kinds' join), and it is keyed for the
 * canvas, so none of that is left for the landing. Once every window waiting is
 * made, they all land together, in one task of their own: they wait no more,
 * and are handed on whole — one read of the windows, one join of none of their
 * rows, one render, where a landing a window paid each of those once a window.
 * What the view comes to show is opened at once — the entries
 * of the rows on screen, from the first down, as the view reports them; the
 * entry the keyboard's focus lands on, or a `focus` request's row's; and the
 * entries a fold or a path stepped through touches — and the window a seek
 * goes to whole. While any window waits, the driver keeps every window it has
 * read, whatever its row budget says (the narrow Groups tab's `keepLoaded`):
 * a window trimmed before it is made would keep the height its rows made
 * under the folds before draw at now — short of every row the new folds open
 * beneath them — and its band would stand at that height until the window is
 * read again. Once the opening ends the budget trims as before. One the
 * driver lets go all the same — a new result, a new count — waits no more,
 * and is made as it is read again. With no row in view as it is pressed,
 * nothing is made in its
 * click: the view's next report opens what it shows. What stands anew while
 * one runs starts it again: an entry it opened whose rows cut to the folds
 * now stands under them, one whose rows cut back to its window's stands under
 * those again, and is opened as the others are.
 *
 * The levels the toolbar's stepper counts and names over lean rows are the
 * series' (#1847): the rows held are only those that show and those directly
 * beneath them, so the parents they name are not every level the canvas can be
 * open down to. The seam says, as it is asked, which series stand at each depth
 * beneath the top — as the walk counts a depth, the drawn rows above — and
 * under which series, leaving out those the viewer hides (`lazy.levels`): the
 * levels are those, named by their series as the rows held name them. How far
 * the canvas is open is read from the rows as over any paged source (#1853):
 * those held, and, where every level they show is open, the windows that have
 * left. Where every level the rows read have shown is open and the series nest
 * deeper, the deeper levels are as what stands has them: a window waiting
 * holds its rows as made before, their parents a level short, and a level the
 * series allow may be one no row fills.
 *
 * @packageDocumentation
 */

import { ArrayType, DictType, StringType, equalFor, none, printFor, some, type ValueTypeOf } from "@elaraai/east";
import { Plan, PlanNestedLevelType } from "@elaraai/e3-ui/internal";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import type { PlanElementRefValue, PlanElementResolver } from "../context.js";
import {
    bodyItemKey, canvasRowsOf, deriveLinkFamily, drawnHeights, isGroupGrainTop, restUi, rowIdOfKey, rowItemKey, rowKeyOf, rowKeyWords, skeletonHeight, toCanvasRows, windowSkeleton,
    type LinkFamily, type PlanBodyItem, type PlanFocusCtx, type PlanRootValue, type PlanRowId, type PlanRowValue, type SkeletonUi,
} from "../model.js";
import {
    initialPlanStore, planStoreReducer, sameToggles, standingFolds,
    type PlanEvent, type PlanGrain, type PlanStanding, type PlanStore, type PlanUiState, type RowKey,
} from "../plan-state.js";
import { type ResidencyOptions, getStore, windowedSourceOf } from "@elaraai/east-ui-components/internal";
import type { PlanMadeAhead, PlanPagedSourceValue, PlanViewport } from "../use-plan-paging.js";
import type { PlanSearch } from "../use-seek.js";
import {
    NOT_PERSISTED, sameAnchor, sameKey, sameList, sameOwnWindow, sameToggle,
    type PlanAnchor, type PlanOwnWindow, type PlanPersisted,
} from "../persisted.js";
import {
    createPagingDriver, pagedSourceEquivalent, type PlanPagedBlock, type PlanPagingSnapshot, type PlanRowOrigin, type PlanRowPlace,
} from "./paging.js";
import { createSeekDriver, firstAtOrAfter, planRowKeyText, planRowKeys, type PlanSeekSnapshot } from "./seek.js";
import { STRING_KEYS, type KindKeys } from "../../shared/schedule/kind-keys.js";
import { axisTimePeriodMode } from "../axis.js";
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
    /** Its event's colour in words, its last line, while a colouring is on (east-workspace#2172). */
    said?: string | undefined;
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

/**
 * What a window of lean rows is made under (#1847, see the module docs): the
 * store's folds, the paths the walk steps beneath whatever they say, and
 * whether the canvas draws the layout that makes its rows under them — read
 * by the canvas's wrapper as it is asked for a window. The same object while
 * none of them moves.
 */
export interface PlanFolds {
    /** Whether the canvas draws its wide layout: only there are a window's rows made under the folds — the narrow
     *  layout's cards walk every row a group nests. */
    readonly wide: boolean;
    /** Each row the viewer folded (`true`) or opened (`false`), by its key: the store's toggles. */
    readonly overrides: ReadonlyMap<RowKey, boolean>;
    /** What Collapse all (`true`), Expand all (`false`) or a number of open levels left standing; `undefined` for none. */
    readonly standing: PlanStanding;
    /**
     * The paths the walk steps beneath whatever the folds say, each by its text — East's print of the path — beside
     * its keys: every path above a row the page names that stands beneath a folded row — one revealed, the rows a links
     * focus gathers, the selected or focused row — so it is made.
     */
    readonly through: ReadonlyMap<string, readonly string[]>;
    /**
     * The windows what stands anew — Expand all, Collapse all, a number of open levels — has yet to open, by the offsets
     * of their first entries, each with the entries opened in it by their keys (see the module docs): handed on mixed —
     * the entries opened, and those whose rows held cut to the folds now, under the folds now; every other as it was
     * made, under the folds kept with the window — until it lands. None outside an opening.
     */
    readonly waiting: ReadonlyMap<number, ReadonlySet<string>>;
    /** Moves each time any of the above does. */
    readonly version: number;
}

/**
 * Where the view stands as Collapse all or Expand all is pressed (#1817, #1847): the outermost row of the first row in
 * view, none at the rows' top, and how tall the view is.
 */
export interface PlanFoldAnchor {
    /** The row the view keeps its place by; `undefined` at the rows' top. */
    readonly key: RowKey | undefined;
    /** The view's height, in pixels: `0` where it cannot be read. */
    readonly viewPx: number;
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
    /** Whether the canvas draws its wide layout now, read as it is asked (#1847): only there are the windows of lean
     *  rows made under the folds ({@link PlanFolds.wide}). Always, where none is given. */
    wide?: (() => boolean) | undefined;
}

/** The canvas controller's handle. */
/** Optional nested row target and/or event selection after {@link PlanController.goToRow} lands its entry (#1904). */
export type PlanRowTarget =
    /** A known row key beneath the entry (for example an event's resolved landing/step row). */
    | { readonly kind: "row"; readonly key: RowKey; readonly selectEvents?: readonly string[] | undefined }
    /** A nested child row chosen among the entry's drawn rows (probing lazily beneath the entry under #1847). */
    | {
        readonly kind: "match";
        readonly match: (rows: readonly PlanRowValue[]) => PlanRowValue | undefined;
        readonly selectEvents?: readonly string[] | undefined;
    };

export interface PlanController {
    getSnapshot(): PlanSnapshot;
    subscribe(listener: () => void): () => void;
    /** Props sync — the latest root, and its data-stable twin (a new `data`
     *  identity is a data change: the UI state reconciles). */
    setValue(value: PlanRootValue, data: PlanRootValue): void;
    /**
     * Syncs the active resident tree rows, container parent keys, and declared max depth when the Plan
     * uses `Plan.series.tree` (`PlanTreeDriver` owns paging in place of the flat paging driver).
     */
    setTreeModel(rows: readonly PlanRowValue[], parents: ReadonlySet<RowKey>, maxDepth: number): void;
    /**
     * Unfolds every ancestor row key in `ancestorRowKeys` in one batch, scrolls to `targetRowKey`,
     * and optionally selects `selectEvents` on it (used by `Plan.series.tree` `jumpToPath`).
     */
    revealTreeTarget(ancestorRowKeys: readonly RowKey[], targetRowKey: RowKey, selectEvents?: readonly string[]): void;
    /** The canvas's words (#820) — the message table and locale its live
     *  region speaks in. The canvas root hands them over whenever either
     *  changes; English in `en-US` until then. */
    setWords(words: PlanWords): void;
    /** An interaction — the transition, then its effects. */
    dispatch(e: PlanEvent): void;
    /**
     * What a window of lean rows is made under now (#1847): the store's folds, the paths the walk steps beneath, and
     * whether the wide layout draws — read as the canvas's wrapper is asked for a window, so an action's batch that
     * moved them is seen by the windows it reads again.
     */
    folds(): PlanFolds;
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
     * more of the record is read for it. Over lean rows (#1847), the levels
     * its series nest to, as the seam says the canvas shows them (see the
     * module docs).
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
     * there belong to. Over lean rows (#1847), by the series that stand at each
     * depth, as the seam says.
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
     * so too of a view over rows not read yet, which holds no parent. Over
     * lean rows (#1847), where every level the rows read have shown is open
     * and the series nest deeper — a window waiting to be opened, a level no
     * row fills — those are as what stands has them: a number of open levels
     * by their depths, Collapse all folded, Expand all open, and open with
     * nothing standing.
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
     * (#1817), and how tall the view is: what Expand all makes in its own click
     * over lean rows (#1847).
     *
     * @param reader - Returns the topmost visible root key — none at the top of
     *   the canvas — and the view's height, or `undefined` when nothing is in view
     */
    setFoldAnchorReader(reader: (() => PlanFoldAnchor | undefined) | undefined): void;
    /**
     * Reveal the deepest row `find` finds among the rows held (#1847): where that row stands beneath a folded row of a
     * window made under the folds, the walk steps beneath it — by the row's own path — and the rows are found again,
     * until no deeper row is found; then the row found is opened under its folded rows, as {@link revealRow} opens one.
     * One action. A conflict's Go to, whose row may stand levels beneath a row that shows.
     *
     * @param find - The row sought among the rows given; `undefined` for none
     * @returns The row revealed; `undefined` where `find` found none
     */
    revealFound(find: (rows: readonly PlanRowValue[]) => PlanRowValue | undefined): PlanRowValue | undefined;
    /**
     * Select events from outside the canvas (#1198) — the overlaps chip's
     * first pair, a peer the inspector's banner names: the selection replaced
     * by them, on `row`, the row that draws them, which is brought into view
     * as a host's `focus` request brings one — its folded ancestors and the
     * group grain opened, scrolled to and made the tab stop, DOM focus left
     * where it is. With no row (the viewer hid the series that draws them),
     * the events are selected and nothing scrolls.
     */
    selectEvents(keys: readonly string[], row: RowKey | null, fromSearch?: boolean): void;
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
     * Go to a row of the `rows` source Search Records found (#1513, #1904): its window opened as a key search's jump opens it,
     * once the source reads the narrowing the row was placed in, and the view brought to the row (or an optional nested child
     * row / selected event beneath it) as it lands.
     *
     * @param key - The row's element key
     * @param row - Its place among the narrowing's rows
     * @param narrowing - The narrowing, as the source names it
     * @param target - Optional nested child target and/or event keys to select once the entry lands
     */
    goToRow(key: string, row: number, narrowing: string, target?: PlanRowTarget): void;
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
const entriesCache = new WeakMap<readonly PlanRowValue[], ReadonlySet<string>>();
/** The entries some rows stand in: the first key of each row's path. */
function entriesOf(rows: readonly PlanRowValue[]): ReadonlySet<string> {
    let entries = entriesCache.get(rows);
    if (entries === undefined) {
        const built = new Set<string>();
        for (const row of rows) if (row.id.value.path.length > 0) built.add(row.id.value.path[0]!);
        entriesCache.set(rows, built);
        entries = built;
    }
    return entries;
}
/** No path stepped through. */
const NO_THROUGH: ReadonlyMap<string, readonly string[]> = new Map();
const printPath = printFor(ArrayType(StringType));
/** How many times one notification reads the windows again for the folds an action or a landing moved: each read can
 *  serve a row revealed, which opens its ancestors, which moves the folds once more. */
const REFOLDS = 4;
/** No window waits to be opened (#1847). */
const NO_WAITING: ReadonlyMap<number, ReadonlySet<string>> = new Map();
/** No entry opened. */
const NONE_OPENED: ReadonlySet<string> = new Set();
/** How many rows the canvas's frame mounts beyond each edge of the view: `VirtualRows`' own overscan, which it keeps. */
const VIEW_OVERSCAN = 4;
/** What a row's item key starts with: a row's key follows it. */
const ROW_ITEM = rowItemKey("");
/** How many deeper rows a found row is stepped beneath at most: as deep as a Plan's rows nest, and more. */
const FOUND_STEPS = 64;
/** How many entries filling the view opens at most, one at a time: a screen of rows, an entry or a few a row. */
const FILL_STEPS = 64;
/** How many rows filling the view weighs at first, from where it stands: twice as many each time they fall short. */
const FILL_ROWS = 64;
/**
 * About how many rows Expand all makes ahead in a task, one entry at least (#1847): a slice of the walk — the rows made,
 * the event kinds' join of them and their keys — short enough that input is taken between slices. Counted in rows, so
 * what a slice is does not hang on the device's speed.
 */
const AHEAD_ROWS = 1_000;
/** The slice the tests make ahead, where one is set. */
let aheadRows: number | undefined;
/** Make ahead `rows` rows a slice while Expand all opens the windows, or as many as the canvas does (#1847). Test use only. */
export function setAheadRows(rows: number | undefined): void {
    aheadRows = rows;
}
/** The residency policy the tests set for every canvas created after, where one is set and none is given. */
let testPolicy: ResidencyOptions | undefined;
/** Read a canvas's paged windows under `policy` — a row budget a test's few rows overrun — or as the canvas does. Test use only. */
export function setPagingPolicy(policy: ResidencyOptions | undefined): void {
    testPolicy = policy;
}
/** The entries a paged snapshot holds: each one's window, and each window's, in their order — an entry by its key. */
interface EntryPlaces {
    readonly windowOf: ReadonlyMap<string, number>;
    readonly entriesIn: ReadonlyMap<number, readonly string[]>;
}
/** The entry a row stands in: the first key of its path; `undefined` for a top-level section or row that is no entry's. */
const entryOfRow = (row: PlanRowValue): string | undefined => (row.id.value.path.length > 0 ? row.id.value.path[0] : undefined);
const entryPlacesCache = new WeakMap<readonly PlanRowValue[], EntryPlaces>();
/** Where each entry a paged snapshot holds stands, worked out once its rows (#1847). */
function entryPlacesOf(p: PlanPagingSnapshot): EntryPlaces {
    let places = entryPlacesCache.get(p.rows);
    if (places === undefined) {
        const windowOf = new Map<string, number>();
        const entriesIn = new Map<number, string[]>();
        for (const row of p.rows) {
            const w = p.origin.get(row.key)?.w;
            const entry = entryOfRow(row);
            if (w === undefined || entry === undefined || windowOf.has(entry)) continue;
            windowOf.set(entry, w);
            const held = entriesIn.get(w);
            if (held === undefined) entriesIn.set(w, [entry]);
            else held.push(entry);
        }
        places = { windowOf, entriesIn };
        entryPlacesCache.set(p.rows, places);
    }
    return places;
}
/**
 * Whether rows of these heights, in order from a view's top, fill it and the overscan its frame mounts below it.
 *
 * @param heights - The heights of the rows that draw, px
 * @param px - The view's height
 * @returns Whether they reach past its foot by the overscan
 */
function fillsView(heights: readonly number[], px: number): boolean {
    let sum = 0;
    for (let i = 0; i < heights.length; i++) {
        sum += heights[i]!;
        if (sum >= px) return heights.length - (i + 1) >= VIEW_OVERSCAN;
    }
    return false;
}
/**
 * Test-only probe of each walk the paths stepped through are worked out by (#1847) — lets "the folds asked again over
 * the same rows and state walk nothing" be asserted. `undefined` outside tests.
 */
let throughProbe: (() => void) | undefined;
/** Install (or clear) the test probe of the walks the paths stepped through are worked out by. Test use only. */
export function setThroughWalkProbe(fn: (() => void) | undefined): void {
    throughProbe = fn;
}
/**
 * The entry and the path of the row a key names (#1847): its id's path, of an entry's row or an inner section row.
 *
 * @param key - The row's key
 * @returns Its path; `undefined` for a top-level section or a key that names no entry's row
 */
function entryPathOf(key: RowKey): readonly string[] | undefined {
    const id = rowIdOfKey(key);
    return id === undefined || id.value.path.length === 0 ? undefined : id.value.path;
}
/**
 * The parent entry path the walk must step through to materialize `key`: for an entry row, its path minus its own
 * trailing key (`path.length >= 2`); for an inner `section` row (which adds no path segment), `path` itself
 * (`path.length >= 1`). `undefined` for top-level rows with no enclosing entry parent.
 */
function parentPathOf(key: RowKey): readonly string[] | undefined {
    const id = rowIdOfKey(key);
    if (id === undefined) return undefined;
    if (id.type === "section") return id.value.path.length >= 1 ? id.value.path : undefined;
    return id.value.path.length >= 2 ? id.value.path.slice(0, -1) : undefined;
}
/** Whether two sets of paths stepped through hold the same paths. */
function sameThrough(a: ReadonlyMap<string, readonly string[]>, b: ReadonlyMap<string, readonly string[]>): boolean {
    if (a.size !== b.size) return false;
    for (const text of a.keys()) if (!b.has(text)) return false;
    return true;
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
/** The series at each depth beneath the top, as the seam says it (`lazy.levels`, #1847): each by its key, with the series it nests under
 *  and how the walk makes it beneath that series' rows. */
const BeneathType = ArrayType(DictType(StringType, PlanNestedLevelType));
/** Whether two readings of the series at each depth beneath the top say the same. */
const sameBeneath = equalFor(BeneathType);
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
    // Bound-only per-row fold map kept alongside `store.standing` so a bound `Plan.Types.UiState` (which has no
    // standing field) still receives the explicit `collapsed`/`expanded` lists while `store.overrides` stays minimal (#1901).
    let boundFolds: Map<RowKey, boolean> | undefined;
    // A write-back queued for the end of the turn.
    let writing = false;
    // Whether `placeAnchor` already revealed folded ancestors for the restored anchor (#1901) — guards against looping
    // when the row stays absent from `items` (e.g. hidden by series visibility).
    let anchorRevealed = false;
    // The anchor row key `placeAnchor` asked `throughTo` to step through (#1901), cleared whenever the anchor reveals
    // or settles so `revealing` never leaks or clobbers a concurrent `focusRequest`.
    let anchorThrough: RowKey | undefined;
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
    let searchRequest: {
        key: string;
        row: number;
        narrowing?: string | undefined;
        target?: PlanRowTarget | undefined;
        probe?: { readonly added: RowKey[]; readonly seen: Set<RowKey>; steps: number } | undefined;
    } | undefined;
    let searchThrough: RowKey | undefined;
    let searchJump = 0;
    // A row Search Records over the `rows` source goes to (#1513): the key and its place among the narrowing's rows, as e3
    // placed them. It waits for the source to read that narrowing, a pick's clear having just written it, as a jump made
    // under the last one would be dropped with its rows. `goingToRow` holds its target: no query of the seek driver's does.
    let rowGoal: { key: string; row: number; narrowing: string; target?: PlanRowTarget | undefined } | undefined;
    let goingToRow = false;
    let nav = NO_NAV;
    let navSeq = 0;
    // The item a far key set out from while the view it left stands in (#1398, CL10): the focus moving anywhere else
    // puts that view back.
    let edgeFrom: string | undefined;
    let announce: PlanAnnouncement | null = null;
    let words: PlanWords = PLAN_WORDS;
    // Live reader returning the root group/row currently first in view before bulk folding (#1817), and the view's height.
    let readFoldAnchor: (() => PlanFoldAnchor | undefined) | undefined;
    // How many levels were open when last asked, and what it was worked out from: the rows drawn and the windows the
    // driver has seen, the folds, the grain, the levels there are and those the rows read have shown, the toggles and
    // what stands.
    let openLevelsAt: {
        rows: readonly PlanRowValue[]; paging: PlanPagingSnapshot; collapsed: ReadonlySet<RowKey>; grain: PlanGrain; count: number; shown: number;
        overrides: PlanStore["overrides"]; standing: PlanStanding; open: number;
    } | undefined;
    // What the viewer hides of the Plan's own rows, as the canvas last said (#1853).
    let rowsHidden: PlanRowsHidden | undefined;
    // What the levels of the paged rows drawn have shown, their windows coming and going (#1853).
    let levelsSeen: PlanLevelsSeen | undefined;
    // The levels lean rows' series nest to as the seam last said them, and what it said (#1847).
    let nestedLevelsAt: { beneath: ValueTypeOf<typeof BeneathType>; levels: PlanLevelNames } | undefined;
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
    // What the windows of lean rows are made under (#1847): the folds as last read, and the version of them the paging
    // driver last read its windows again at.
    let foldsHeld: PlanFolds = { wide: true, overrides: store.overrides, standing: store.standing, through: NO_THROUGH, waiting: NO_WAITING, version: 0 };
    let refolded = 0;
    // The rows asked for that stand beneath a folded row, by their keys, each with the deepest path the walk steps beneath
    // for it and the version of the folds it was first asked under: the walk steps through it until it is revealed. Its
    // count of changes says the paths stepped through may have moved.
    const revealing = new Map<RowKey, { readonly beneath: readonly string[]; readonly at: number }>();
    let revealingMoved = 0;
    // The paths stepped through as last worked out, and what they were worked out from: held while all of it is the same.
    let throughHeld: {
        readonly rows: readonly PlanRowValue[]; readonly selected: RowKey | null; readonly focus: PlanStore["ui"]["focus"];
        readonly collapsed: ReadonlySet<RowKey>; readonly links: PlanRootValue["links"] | undefined; readonly revealing: number;
        readonly through: ReadonlyMap<string, readonly string[]>;
    } | undefined;
    // Expand all opening the windows an entry at a time (#1847, see the module docs): those still waiting, by their
    // offsets, each with the entries opened in it; what the source last said it holds of each made under the folds now;
    // the window the view was last in, which the next is the nearest to, and the entry at its middle; and the task that
    // makes the next slice.
    let opening: {
        waiting: ReadonlyMap<number, ReadonlySet<string>>;
        readonly made: Map<number, PlanMadeAhead>;
        view: number;
        near: string | undefined;
        revision: string | undefined;
        timer: ReturnType<typeof setTimeout> | undefined;
    } | undefined;
    // A landing's notification in progress: the windows are read again as it ends, never inside the read that landed.
    let landing = 0;
    // A fold-driven refresh in progress: distinguishes fold revision bumps from external commits/drafts/picks (#1847).
    let refolding = 0;
    // Whether the narrow Groups tab asks the driver to keep the windows it has read (#1813): kept too while an opening has
    // windows waiting (#1847, {@link keepNow}).
    let keepGroups = false;
    // The links focus's family, as last derived: kept while its row and the links hold.
    let family: { key: RowKey; links: PlanRootValue["links"]; family: LinkFamily } | undefined;
    // Active `Plan.series.tree` resident rows, container parent keys, and max depth (`undefined` on non-tree Plans).
    const isTreeRoot = (r: { readonly tree?: PlanRootValue["tree"] } | undefined): boolean => r?.tree?.type === "some";
    let treeRows: readonly PlanRowValue[] | undefined;
    let treeParents: ReadonlySet<RowKey> | undefined;
    let treeMaxDepth = 0;

    /** All collapsible parent keys among `current`, including unloaded `Plan.series.tree` container nodes. */
    function allParentsOf(current: readonly PlanRowValue[]): readonly RowKey[] {
        const base = groupKeysOf(current);
        if (!isTreeRoot(data) || treeParents === undefined || treeParents.size === 0) return base;
        return [...new Set([...base, ...treeParents])];
    }

    /** Parent depths among `current`, including unloaded `Plan.series.tree` container nodes. */
    function allParentDepthsOf(current: readonly PlanRowValue[]): Map<RowKey, number> {
        const depths = new Map(levelsOf(current).depths);
        if (!isTreeRoot(data) || treeParents === undefined || treeParents.size === 0) return depths;
        const parents = parentOfMap(current);
        for (const key of treeParents) {
            if (!depths.has(key)) depths.set(key, depthIn(key, parents));
        }
        return depths;
    }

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
        policy: options.policy ?? testPolicy,
        // A landing's notification: the folds it moved are read under as it ends (#1847).
        onChange: () => landingBatch(() => {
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
            // A non-fold revision move (data commit, draft edit, pick switch, link-row load) may have rebuilt a waiting
            // window with its `ahead` slices cleared (#1847): drop stale controller progress so `openStep` re-queries.
            if (opening !== undefined && landed.revision !== opening.revision) {
                if (refolding === 0) opening.made.clear();
                opening.revision = landed.revision;
            }
            // A row a `focus` request waits for may have landed (#824).
            serveFocus();
            // The narrowing a pick left may be what the source reads now (#1513).
            serveRowGoal();
            // Resume progressive opening if `openStep` paused while waiting for an in-flight window to land (#1847).
            if (opening !== undefined) openLater();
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
            adopt(read, true);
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
            clearSearchThrough();
            searchRequest = undefined;
            if (scroll.targetKey !== undefined) scroll = { ...scroll, targetKey: undefined };
        } else if (searchRequest !== undefined && searchRequest.target === undefined && !p.replacing && landedAt(p, searchRequest.row)) {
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
        return rows().find((r) => r.key === key)?.gutter.label
            ?? rowKeyWords(key, (entry) => (data === undefined ? STRING_KEYS.drawnOfText : planRowKeyText(data))(entry));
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
            // The folds the action, or a landing it served, moved: the windows of lean rows read again under them before
            // anyone is told (#1847) — inside the batch, so what that read lands joins this notification. Run `refold`
            // before releasing `keepLoaded` so opened windows land and record their full heights before trimming, then
            // re-check `refold` in case trimming changed `through`.
            if (depth === 1 && landing === 0) {
                refold();
                serveSearchTarget();
                keepNow();
                refold();
            }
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

    /** A landing's notification as one action: the folds it moves are read under as the action ends, never inside the
     *  read that landed (#1847). */
    function landingBatch(fn: () => void): void {
        batch(() => {
            landing += 1;
            try {
                fn();
            } finally {
                landing -= 1;
            }
        });
    }

    // ── The folds a window of lean rows is made under (#1847) ──────────────

    /** Whether the windows are made under the folds: the root's seam makes its rows a level at a time, and the canvas
     *  draws its wide layout. */
    function lazyRows(): boolean {
        return value !== undefined && value.nested.type === "some" && value.nested.value.lazy.type === "some" && (options.wide?.() ?? true);
    }

    /**
     * How many levels of parents the canvas has, and the series of each level it can be open down to (see the module
     * docs): over lean rows, the levels their series nest to as the seam says it shows them as it is asked — at each depth
     * beneath the top, the series that stand there, by the series they nest under: the parents at a depth are the rows of
     * those, and the levels as many as the deepest depth a series shows at — the same object while it says the same; else
     * those the rows drawn have shown ({@link levels}, #1853).
     */
    function levelsNow(): PlanLevelNames {
        if (isTreeRoot(value)) {
            const base = levels();
            const count = Math.max(base.count, treeMaxDepth);
            if (count === base.count) return base;
            const series: (string | undefined)[] = [...base.series];
            while (series.length <= count) series.push(undefined);
            return { count, series };
        }
        const seam = value?.nested.type === "some" ? value.nested.value.lazy : undefined;
        if (seam?.type !== "some" || !lazyRows()) return levels();
        const beneath = seam.value.levels();
        const held = nestedLevelsAt;
        if (held !== undefined && sameBeneath(held.beneath, beneath)) return held.levels;
        let count = 0;
        beneath.forEach((at, i) => { if (at.size > 0) count = i + 1; });
        // The one series of some, or none where they are several.
        const one = (keys: Iterable<string>): string | undefined => {
            let only: string | undefined;
            for (const key of keys) {
                if (only === undefined) only = key;
                else if (!sameSeries(only, key)) return undefined;
            }
            return only;
        };
        // A depth holding parents is named by the series they belong to, the one the rows beneath it nest under; the last
        // by the series the rows beneath the deepest parents belong to.
        const series = count === 0 ? [] : [
            ...beneath.slice(0, count).map((at) => one([...at.values()].map((level) => level.under))), one(beneath[count - 1]!.keys()),
        ];
        const said: PlanLevelNames = { count, series };
        nestedLevelsAt = { beneath, levels: said };
        return said;
    }

    /** A path and every path above it, each as East prints it, beside its keys: what the walk steps beneath. */
    function stepsBeneath(path: readonly string[], into: Map<string, readonly string[]>): void {
        for (let depth = 1; depth <= path.length; depth++) {
            const above = path.slice(0, depth);
            into.set(printPath(above), above);
        }
    }

    /**
     * The paths the walk steps beneath whatever the folds say (#1847): above each row revealed; above each row a links
     * focus gathers, wherever it stands; and above the selected row and the focused one where they stand beneath a
     * folded row, or no window made them though one holds their entry — so a fold leaves them made, as a whole build
     * holds them. Held while the rows, the selection, the focus, the folded rows, the links and the rows asked for are
     * the same: the wrapper asks for the folds at every window it makes, and at every revision.
     */
    function throughNow(): ReadonlyMap<string, readonly string[]> {
        const current = rows();
        const ui = store.ui;
        const links = data?.links;
        const held = throughHeld;
        if (held !== undefined && held.rows === current && held.selected === ui.selected && held.focus === ui.focus && held.collapsed === ui.collapsed
            && Object.is(held.links, links) && held.revealing === revealingMoved) return held.through;
        throughProbe?.();
        const through = throughWalked(current);
        throughHeld = { rows: current, selected: ui.selected, focus: ui.focus, collapsed: ui.collapsed, links, revealing: revealingMoved, through };
        return through;
    }

    /** The paths the walk steps beneath, worked out over the rows held ({@link throughNow}). */
    function throughWalked(current: readonly PlanRowValue[]): ReadonlyMap<string, readonly string[]> {
        const out = new Map<string, readonly string[]>();
        for (const asked of revealing.values()) stepsBeneath(asked.beneath, out);
        const focus = store.ui.focus;
        if (focus?.kind === "links" && data !== undefined) {
            if (family === undefined || family.key !== focus.key || !Object.is(family.links, data.links)) {
                family = { key: focus.key, links: data.links, family: deriveLinkFamily(data.links, focus.key) };
            }
            for (const key of [focus.key, ...family.family.all]) {
                const parentPath = parentPathOf(key);
                if (parentPath !== undefined) stepsBeneath(parentPath, out);
            }
        }
        const named = [store.ui.selected, focus?.key].filter((key): key is RowKey => key !== null && key !== undefined);
        if (named.length > 0) {
            const resident = residentKeysOf(current);
            const parents = parentOfMap(current);
            for (const key of named) {
                const parentPath = parentPathOf(key);
                if (parentPath === undefined) continue;
                const under = resident.has(key) ? hasCollapsedAncestor(key, parents, store.ui.collapsed) : entriesOf(current).has(parentPath[0]!);
                if (under) stepsBeneath(parentPath, out);
            }
        }
        return out.size === 0 ? NO_THROUGH : out;
    }

    /** What the windows are made under now: the same object while nothing of it moved. */
    function foldsNow(): PlanFolds {
        const wide = options.wide?.() ?? true;
        const through = throughNow();
        const held = foldsHeld;
        // A row toggled, or a path stepped through, while Expand all opens the windows: the windows they stand in now.
        const touchedTopSection = opening !== undefined && held.standing === store.standing ? openTouched(held, through) : false;
        const waiting = opening?.waiting ?? NO_WAITING;
        if (held.wide === wide && held.overrides === store.overrides && held.standing === store.standing && sameThrough(held.through, through)
            && held.waiting === waiting && !touchedTopSection) return held;
        foldsHeld = { wide, overrides: store.overrides, standing: store.standing, through, waiting, version: held.version + 1 };
        // Re-probe waiting windows progressively when a top-level section toggles during an opening, instead of
        // cancelling progressive opening across all remaining windows via `openWhole`.
        if (touchedTopSection && opening !== undefined) {
            probeOpening();
            if (opening !== undefined) {
                const afterWaiting = opening.waiting;
                if (afterWaiting !== foldsHeld.waiting) foldsHeld = { ...foldsHeld, waiting: afterWaiting };
            } else if (foldsHeld.waiting !== NO_WAITING) {
                foldsHeld = { ...foldsHeld, waiting: NO_WAITING };
            }
        }
        return foldsHeld;
    }

    // ── Expand all, an entry at a time (#1847, see the module docs) ────────

    /**
     * Windows still waiting under Expand all made whole now: read again with the next read of the windows, as the folds'
     * version moves — the source taking what it made of them ahead as it is, making only the rest. The opening ends with
     * its last.
     *
     * @param ws - The windows, by their numbers
     */
    function openWhole(ws: Iterable<number>): void {
        const o = opening;
        if (o === undefined) return;
        const entries = paging.getSnapshot().windowEntries;
        let next: Map<number, ReadonlySet<string>> | undefined;
        for (const w of ws) {
            const at = w * entries;
            if (!o.waiting.has(at)) continue;
            next ??= new Map(o.waiting);
            next.delete(at);
            o.made.delete(at);
        }
        if (next === undefined) return;
        if (next.size > 0) o.waiting = next;
        else endOpening();
    }

    /**
     * Entries of windows still waiting under Expand all opened now: read again with the next read of the windows, each
     * window handed on mixed — those entries made under the folds now and grafted in — with the entries made ahead of it
     * beside them, which the source grafts as they are. A window all of whose entries are so opened is made whole.
     *
     * @param want - The entries, by their keys, by their windows' numbers
     */
    function openEntries(want: ReadonlyMap<number, Iterable<string>>): void {
        const o = opening;
        if (o === undefined) return;
        const p = paging.getSnapshot();
        const places = entryPlacesOf(p);
        let next: Map<number, ReadonlySet<string>> | undefined;
        const whole: number[] = [];
        for (const [w, entries] of want) {
            const at = w * p.windowEntries;
            const was = o.waiting.get(at);
            if (was === undefined) continue;
            let opened: Set<string> | undefined;
            for (const entry of entries) if (!was.has(entry)) (opened ??= new Set(was)).add(entry);
            if (opened === undefined) continue;
            for (const entry of o.made.get(at)?.made ?? NONE_OPENED) opened.add(entry);
            if ((places.entriesIn.get(w) ?? []).every((entry) => opened.has(entry))) whole.push(w);
            else (next ??= new Map(o.waiting)).set(at, opened);
        }
        if (next !== undefined) o.waiting = next;
        if (whole.length > 0) openWhole(whole);
    }

    /** The opening let go: whatever still waits is made as it is read again. The driver trims its windows again as the
     *  action ends ({@link keepNow}). */
    function endOpening(): void {
        if (opening?.timer !== undefined) clearTimeout(opening.timer);
        opening = undefined;
    }

    /**
     * Whether the driver keeps every window it has read, past its row budget: while the narrow Groups tab asks it to
     * (#1813), and while an opening has windows waiting (#1847) — a window trimmed before the opening makes it would
     * keep the height its rows made under the folds before draw at now, short of every row the new folds open beneath
     * them. Kept from the click that starts an opening, which trims nothing; let go as the action that ends it ends, as
     * letting go trims at once.
     */
    function keepNow(): void {
        paging.setKeepLoaded(keepGroups || opening !== undefined);
    }

    /** The entries of the rows toggled since the folds held, and of the paths stepped through that moved: opened now. */
    function openTouched(held: PlanFolds, through: ReadonlyMap<string, readonly string[]>): boolean {
        const p = paging.getSnapshot();
        const want = new Map<number, string[]>();
        const add = (w: number | undefined, entry: string | undefined): void => {
            if (w === undefined || entry === undefined) return;
            const some = want.get(w);
            if (some === undefined) want.set(w, [entry]);
            else some.push(entry);
        };
        let touchedTopSection = false;
        if (held.overrides !== store.overrides) {
            for (const key of new Set([...held.overrides.keys(), ...store.overrides.keys()])) {
                if (held.overrides.get(key) === store.overrides.get(key)) continue;
                const id = rowIdOfKey(key);
                if (id?.type === "section" && id.value.path.length === 0) {
                    touchedTopSection = true;
                    continue;
                }
                add(p.origin.get(key)?.w, entryPathOf(key)?.[0]);
            }
        }
        if (!sameThrough(held.through, through)) {
            const places = entryPlacesOf(p);
            for (const [from, to] of [[held.through, through], [through, held.through]] as const) {
                for (const [text, path] of from) {
                    const entry = path[0];
                    if (!to.has(text) && entry !== undefined) add(places.windowOf.get(entry), entry);
                }
            }
        }
        if (want.size > 0) openEntries(want);
        return touchedTopSection;
    }

    /**
     * Collapse all, Expand all or a number of open levels left standing anew over lean rows: every window held waits,
     * its rows as they were made, none of its entries opened yet — what the view shows is opened next ({@link fillView},
     * or the view's next report).
     *
     * @param anchored - The window of the row the view keeps its place by; none at the rows' top, or with no row in view
     * @param anchor - That row
     */
    function startOpening(anchored: number | undefined, anchor: RowKey | undefined): void {
        const p = paging.getSnapshot();
        let first = anchored;
        for (let i = 0; first === undefined && i < p.rows.length; i++) first = p.origin.get(p.rows[i]!.key)?.w;
        if (first === undefined) return;
        const waiting = new Map<number, ReadonlySet<string>>();
        for (const o of p.origin.values()) waiting.set(o.w * p.windowEntries, NONE_OPENED);
        const near = anchor === undefined ? undefined : entryPathOf(anchor)?.[0];
        opening = { waiting, made: new Map(), view: first, near, revision: p.revision, timer: undefined };
        // Every window kept until it is made: the heights synced in this click trim none of them.
        keepNow();
    }

    /**
     * What the source holds of each window waiting made under the folds now, asked as an opening starts, none made for
     * it (the driver's `ahead`, no rows asked for): the entries whose rows held cut to them (#1847). A window it holds
     * every entry of so — the source cannot say, or holds it under them already — waits no more, and is handed on whole
     * in the click, no row of it made by the walk; of any other, those entries are opened now, so they stand under the
     * folds now from the click on, and the rest wait to be opened.
     */
    function probeOpening(): void {
        const o = opening;
        if (o === undefined) return;
        const entries = paging.getSnapshot().windowEntries;
        const whole: number[] = [];
        const held = new Map<number, ReadonlySet<string>>();
        for (const at of o.waiting.keys()) {
            let made: PlanMadeAhead | undefined;
            try {
                made = paging.ahead(at / entries, [], 0);
            } catch (error) {
                console.error("[Plan] probing waiting window failed; falling back to whole window:", error);
                made = undefined;
            }
            if (made === undefined || made.rest === 0) whole.push(at / entries);
            else {
                o.made.set(at, made);
                if (made.made.size > 0) held.set(at / entries, made.made);
            }
        }
        openEntries(held);
        openWhole(whole);
    }

    /** First index of the enclosing entry (or root row) at or before `idx`, so skeleton collapse & depth are exact. */
    function entryStart(all: readonly PlanRowValue[], idx: number): number {
        let base = idx;
        const entry = entryOfRow(all[base]!);
        while (base > 0 && all[base]!.parent.type === "some") {
            if (entry !== undefined && entryOfRow(all[base - 1]!) !== entry) break;
            base -= 1;
        }
        return base;
    }

    /**
     * Whether the rows from `from` up to `to` that draw fill the view and the overscan its frame mounts below it: weighed
     * a stretch at a time from `from`, as many rows as the view needs at most.
     */
    function fillsFrom(
        all: readonly PlanRowValue[], from: number, to: number, viewPx: number,
        drawn: (rows: readonly PlanRowValue[], sliceFrom: number, sliceTo: number) => number[],
    ): boolean {
        for (let n = FILL_ROWS; ; n *= 2) {
            const end = Math.min(to, from + n);
            if (fillsView(drawn(all, from, end), viewPx)) return true;
            if (end >= to) return false;
        }
    }

    /**
     * Whether the rows from `to` back to `from` that draw fill the overscan the frame mounts above the view: weighed a
     * stretch at a time back from `to`.
     */
    function overscannedFrom(
        all: readonly PlanRowValue[], from: number, to: number,
        drawn: (rows: readonly PlanRowValue[], sliceFrom: number, sliceTo: number) => number[],
    ): boolean {
        for (let n = FILL_ROWS; ; n *= 2) {
            const start = Math.max(from, to - n);
            if (drawn(all, start, to).length >= VIEW_OVERSCAN) return true;
            if (start <= from) return false;
        }
    }

    /**
     * What the view shows under Expand all, opened now an entry at a time: from the row at its top — the rows' first, at
     * their top — down past its foot and the overscan its frame mounts there, and the overscan above it. An entry those
     * reach that waits is opened, and the windows read again, before the next is looked for.
     *
     * @param anchor - The row at the view's top; none at the rows' top
     * @param viewPx - The view's height
     */
    function fillView(anchor: RowKey | undefined, viewPx: number): void {
        const dense = value !== undefined && denseOf(value);
        for (let step = 0; opening !== undefined && step < FILL_STEPS; step++) {
            const p = paging.getSnapshot();
            const waiting = opening.waiting;
            const unopened = (row: PlanRowValue) => {
                if (row.id.type === "section" && row.id.value.path.length === 0) return false;
                const o = p.origin.get(row.key);
                const opened = o === undefined ? undefined : waiting.get(o.w * p.windowEntries);
                if (opened === undefined) return false;
                const entry = entryOfRow(row);
                return entry === undefined || !opened.has(entry);
            };
            const all = drawnRows();
            const parents = parentOfMap(all);
            const under = (parent: RowKey): number => depthIn(parent, parents) + 1;
            const drawn = (rowsAll: readonly PlanRowValue[], sliceFrom: number, sliceTo: number): number[] => {
                if (sliceFrom >= sliceTo) return [];
                const base = entryStart(rowsAll, sliceFrom);
                return drawnHeights(
                    windowSkeleton(rowsAll.slice(base, sliceTo), value?.axis.type, under),
                    skeletonUi, dense, expandFocus(), sliceFrom - base,
                );
            };
            const at = anchor === undefined ? 0 : all.findIndex((row) => row.key === anchor);
            if (at < 0) return;
            let end = at;
            while (end < all.length && !unopened(all[end]!)) end++;
            let start = at;
            while (start > 0 && !unopened(all[start - 1]!)) start--;
            const short = end < all.length && !fillsFrom(all, at, end, viewPx, drawn) ? all[end]
                : start > 0 && !overscannedFrom(all, start, at, drawn) ? all[start - 1] : undefined;
            if (short === undefined) return;
            const w = p.origin.get(short.key)!.w;
            const entry = entryOfRow(short);
            if (entry === undefined) openWhole([w]);
            else openEntries(new Map([[w, [entry]]]));
            refold();
        }
    }

    /** The keyboard's focus landing on a row of a window still waiting: the row's entry opened now. */
    function openFocused(item: string): void {
        if (opening === undefined || !item.startsWith(ROW_ITEM)) return;
        const key = item.slice(ROW_ITEM.length);
        const w = paging.getSnapshot().origin.get(key)?.w;
        if (w === undefined) return;
        const entry = entryPathOf(key)?.[0];
        if (entry === undefined) openWhole([w]);
        else openEntries(new Map([[w, [entry]]]));
    }

    /** A seek going to a source element in a window still waiting: where it lands in the window is not known, so the window is made whole first. */
    function openAtElement(element: number): void {
        if (opening !== undefined) openWhole([Math.floor(Math.max(0, element) / paging.getSnapshot().windowEntries)]);
    }

    /** The view reported (#1398): what it shows of a window still waiting opened now, and the next made nearest it. */
    function openInView(at: PlanViewport): void {
        const o = opening;
        if (o === undefined) return;
        const p = paging.getSnapshot();
        const w = at.kind === "row" ? p.origin.get(at.key)?.w : at.kind === "window" ? at.w : undefined;
        if (w !== undefined) o.view = w;
        if (at.kind === "row") o.near = entryPathOf(at.key)?.[0];
        // The entries of the rows on screen, from the first down; with no row on screen, the windows it shows.
        if (at.top !== undefined) fillView(at.top, at.viewPx ?? 0);
        else openWhole(at.shows ?? []);
    }

    /** The next slice Expand all makes, in a task of its own (see {@link openStep}). */
    function openLater(): void {
        const o = opening;
        if (o === undefined || o.timer !== undefined || !connected) return;
        o.timer = setTimeout(() => {
            o.timer = undefined;
            if (opening !== o || !connected) return;
            let more = false;
            try {
                more = batch(() => openStep(o));
            } catch (error) {
                console.error("[Plan] progressive opening step failed; opening remaining windows whole:", error);
                batch(() => { endOpening(); });
                return;
            }
            if (more) openLater();
        }, 0);
    }

    /**
     * One task of Expand all's opening: every window waiting, all of whose entries the source holds made, lands at once,
     * whole — one landing for them all, in a task of its own; else the window nearest the view not yet made has a slice of
     * its entries made ahead, nearest the view first, handed on by nothing, and keyed for the canvas as a window read is.
     * A window the source cannot make ahead, or makes no more of, is made whole.
     *
     * @param o - The opening
     * @returns Whether another immediate task should be scheduled (false when finished or paused on in-flight reads)
     */
    function openStep(o: NonNullable<typeof opening>): boolean {
        // Below 480px, or a seam that makes no rows under the folds: every window is made whole as it is read.
        if (!lazyRows()) {
            endOpening();
            return false;
        }
        const p = paging.getSnapshot();
        const entries = p.windowEntries;
        // Separate landed windows, windows still in flight at a new revision (which wait to land), and genuinely evicted
        // windows (`gone`) that wait no more (#1847).
        const gone: number[] = [];
        const held: number[] = [];
        let inFlight = false;
        for (const at of o.waiting.keys()) {
            const w = at / entries;
            if (paging.landedAt(at)) held.push(w);
            else if (paging.residentAt(at)) inFlight = true;
            else gone.push(w);
        }
        if (gone.length > 0) openWhole(gone);
        if (opening !== o) return false;
        // Nearest the view first; of two as near, the one below.
        held.sort((a, b) => Math.abs(a - o.view) - Math.abs(b - o.view) || b - a);
        // Every window made: they land together (once no waiting window is still in flight at a new revision).
        const w = held.find((one) => o.made.get(one * entries)?.rest !== 0);
        if (w === undefined) {
            if (!inFlight) openWhole(held);
            return false;
        }
        const at = w * entries;
        const opened = o.waiting.get(at) ?? NONE_OPENED;
        const before = o.made.get(at)?.made ?? NONE_OPENED;
        const all = entryPlacesOf(p).entriesIn.get(w) ?? [];
        const left = all.filter((entry) => !opened.has(entry) && !before.has(entry));
        // Below the view, from its top down; above it, from its foot up; in its own window, out from its middle.
        let order = left;
        if (w < o.view) order = [...left].reverse();
        else if (w === o.view) {
            const place = new Map(all.map((entry, i) => [entry, i]));
            const near = o.near === undefined ? -1 : place.get(o.near) ?? -1;
            order = [...left].sort((a, b) => Math.abs(place.get(a)! - near) - Math.abs(place.get(b)! - near) || place.get(b)! - place.get(a)!);
        }
        let made: PlanMadeAhead | undefined;
        try {
            made = paging.ahead(w, order, aheadRows ?? AHEAD_ROWS);
            // Keyed now, as the driver keys a window it reads (`readWindow`), each block's rows at their block's place:
            // the window's landing finds them keyed.
            made?.blocks?.forEach((block, b) => { toCanvasRows(block.rows, b); });
        } catch (error) {
            console.error("[Plan] making rows ahead failed; opening window whole:", error);
            openWhole([w]);
            return opening === o;
        }
        const more = made !== undefined && (made.rest === 0 || [...made.made].some((entry) => !opened.has(entry) && !before.has(entry)));
        if (made === undefined || !more) openWhole([w]);
        else o.made.set(at, made);
        return opening === o;
    }

    /**
     * The windows of lean rows read again where what they are made under moved (#1847): in an action's own batch, after
     * the store has stepped and before the heights are synced, so the render that first shows a row holds the rows
     * beneath it. Inside a landing's notification it waits for the batch's end. Nothing for a Plan whose seam does not
     * make its rows a level at a time, nor in the narrow layout.
     */
    function refold(): void {
        if (landing > 0 || !lazyRows()) return;
        for (let i = 0; i < REFOLDS; i++) {
            const version = foldsNow().version;
            if (version === refolded) return;
            refolded = version;
            refolding += 1;
            try {
                paging.refresh();
            } finally {
                refolding -= 1;
            }
        }
    }

    /**
     * A row asked for that no window made (#1847): where its entry is held — it stands beneath a folded row — the walk
     * steps through its path and the windows are read again, at once in an action, or as a landing's notification
     * ends. A row whose entry no window holds is today's case: none is made.
     *
     * @param key - The row
     * @param fallbackBeneath - Optional entry path to step beneath when `key` has no nested entry path of its own (#1901)
     * @returns The row, made; `"waiting"` while the windows are still to be read again for it; `undefined` where none is
     *   made for it
     */
    function throughTo(key: RowKey, fallbackBeneath?: readonly string[]): PlanRowValue | "waiting" | undefined {
        if (!lazyRows()) return undefined;
        const p = paging.getSnapshot();
        const asked = revealing.get(key);
        if (asked !== undefined) {
            const w = entryPlacesOf(p).windowOf.get(asked.beneath[0]!);
            const at = w === undefined ? undefined : w * p.windowEntries;
            if (at !== undefined && !paging.landedAt(at) && paging.residentAt(at)) return "waiting";
            // Asked through before, and the windows read since without it: no such row.
            if (refolded > asked.at) {
                revealed(key);
                return undefined;
            }
            return "waiting";
        }
        const beneath = parentPathOf(key) ?? fallbackBeneath;
        if (beneath === undefined || beneath.length === 0 || !entriesOf(rows()).has(beneath[0]!)) return undefined;
        const now = foldsNow();
        const w = entryPlacesOf(p).windowOf.get(beneath[0]!);
        const at = w === undefined ? undefined : w * p.windowEntries;
        const windowPending = at !== undefined && (!paging.landedAt(at) || opening?.waiting.get(at)?.has(beneath[0]!) === false);
        // Every ancestor path was already stepped through in the landed window under the latest folds: no such row exists.
        if (!windowPending && refolded === now.version && beneath.every((_, i) => now.through.has(printPath(beneath.slice(0, i + 1))))) {
            return undefined;
        }
        revealing.set(key, { beneath, at: now.version });
        revealingMoved += 1;
        refold();
        if (landing > 0) return "waiting";
        const made = rows().find((r) => r.key === key);
        if (made === undefined) {
            const after = paging.getSnapshot();
            const afterW = entryPlacesOf(after).windowOf.get(beneath[0]!);
            const afterAt = afterW === undefined ? undefined : afterW * after.windowEntries;
            if (afterAt !== undefined && !paging.landedAt(afterAt) && paging.residentAt(afterAt)) return "waiting";
            revealed(key);
        }
        return made;
    }

    /** A row revealed: the walk need step through its path no more, its ancestors open (#1847). */
    function revealed(key: RowKey): void {
        if (revealing.delete(key)) revealingMoved += 1;
    }

    /** Releases any pending `throughTo` entry owned by `placeAnchor` without disturbing a concurrent `focusRequest` or `searchThrough` (#1901, #1904). */
    function clearAnchorThrough(): void {
        if (anchorThrough !== undefined) {
            if (focusRequest?.key !== anchorThrough && searchThrough !== anchorThrough) revealed(anchorThrough);
            anchorThrough = undefined;
        }
    }

    /** Releases any pending `throughTo` or BFS probe entries owned by `goToRow` without disturbing concurrent `focusRequest` or `anchorThrough` (#1904). */
    function clearSearchThrough(): void {
        if (searchThrough !== undefined) {
            if (focusRequest?.key !== searchThrough && anchorThrough !== searchThrough) revealed(searchThrough);
            searchThrough = undefined;
        }
        if (searchRequest?.probe !== undefined) {
            for (const key of searchRequest.probe.added) {
                if (focusRequest?.key !== key && anchorThrough !== key) revealed(key);
            }
            searchRequest.probe = undefined;
        }
    }

    /** Outermost-first parent row keys above `row` within `all`, or `undefined` for top-level rows (#1901). */
    function ancestorsOf(row: PlanRowValue, all: readonly PlanRowValue[]): string[] | undefined {
        if (row.parent.type !== "some") return undefined;
        const parents = parentOfMap(all);
        const chain: string[] = [];
        const seen = new Set<string>();
        for (let up: string | undefined = row.parent.value; up !== undefined && !seen.has(up); up = parents.get(up)) {
            seen.add(up);
            chain.push(up);
        }
        return chain.length > 0 ? chain.reverse() : undefined;
    }

    /** Deepest `entry` path among saved ancestor keys — lets lazy `throughTo` step beneath an entry for nested section rows (#1901). */
    function deepestEntryPath(ancestors: readonly string[] | undefined): readonly string[] | undefined {
        if (ancestors === undefined) return undefined;
        for (let i = ancestors.length - 1; i >= 0; i--) {
            const path = entryPathOf(ancestors[i]!);
            if (path !== undefined && path.length > 0) return path;
        }
        return undefined;
    }

    /** Updates `focusRequest`, dropping any pending `revealing` entry for a superseded or cleared request (#1847). */
    function setFocusRequest(next: typeof focusRequest): void {
        if (focusRequest !== undefined && focusRequest.key !== next?.key) revealed(focusRequest.key);
        focusRequest = next;
    }

    /**
     * Whether a window holds the rows directly beneath a row it holds (#1847): the walk made them where the row shows
     * under the folds its window was made under — no row above it folded — or where it steps beneath the row's path. Of
     * an entry Expand all has yet to open, made under the folds kept with its window, not known here: not held.
     *
     * @param row - The row, which a window holds
     * @param path - Its path
     * @returns Whether the rows beneath it are made
     */
    function madeBeneath(row: PlanRowValue, path: readonly string[]): boolean {
        const p = paging.getSnapshot();
        const o = p.origin.get(row.key);
        const opened = o === undefined ? undefined : foldsHeld.waiting.get(o.w * p.windowEntries);
        if (opened !== undefined && !opened.has(path[0]!)) return false;
        if (foldsHeld.through.has(printPath([...path]))) return true;
        return foldsHeld.overrides === store.overrides && foldsHeld.standing === store.standing
            && !hasCollapsedAncestor(row.key, parentOfMap(rows()), store.ui.collapsed);
    }

    /**
     * The deepest row `find` finds, the rows beneath each row it finds made until it finds none deeper (#1847): the walk
     * steps beneath the row found, by its own path, and the rows are found again — a row whose rows beneath are made
     * already ({@link madeBeneath}) is the one. Where the rows are made under no folds the first row found is the one.
     *
     * @param find - The row sought among the rows given
     * @returns The row; `undefined` where none is found
     */
    function foundDeepest(find: (rows: readonly PlanRowValue[]) => PlanRowValue | undefined): PlanRowValue | undefined {
        let row = find(rows());
        const stepped: RowKey[] = [];
        for (let step = 0; row !== undefined && lazyRows() && landing === 0 && step < FOUND_STEPS; step++) {
            const path = entryPathOf(row.key);
            // The rows beneath it made already: what `find` found among them is the deepest there is.
            if (path === undefined || madeBeneath(row, path)) break;
            revealing.set(row.key, { beneath: path, at: foldsNow().version });
            revealingMoved += 1;
            stepped.push(row.key);
            refold();
            const deeper = find(rows());
            const depth = deeper === undefined ? undefined : entryPathOf(deeper.key)?.length;
            if (deeper === undefined || depth === undefined || depth <= path.length) break;
            row = deeper;
        }
        // Each row found stood beneath a folded row or above the one sought: opened as the one sought is revealed.
        for (const key of stepped) revealed(key);
        return row;
    }

    /** The depth of a window's row that nests under `parent`, a row outside the window: one under that row, as the
     *  blocks of the window's read place it — never the rows the canvas holds, which lack it while the first windows
     *  to land are measured. Asked once a window, as its skeleton is taken. */
    function underOf(parent: RowKey, read: readonly (readonly PlanRowValue[])[]): number {
        const parents = new Map<RowKey, RowKey>();
        for (const block of read) for (const row of block) if (row.parent.type === "some") parents.set(row.key, row.parent.value);
        return depthIn(parent, parents) + 1;
    }

    /** The canvas's rows — inline, `Plan.series.tree` resident rows, or the resident paged ones. Read through
     *  the data-stable root, so the inline rows are the canvas's own objects. */
    function rows(): readonly PlanRowValue[] {
        if (data === undefined) return NO_ROWS;
        if (isTreeRoot(data)) return treeRows ?? NO_ROWS;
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
        // Bound `Plan.Types.UiState` has no standing field, so include previously seen/seeded parents for it (#1901);
        // unbound canvases include resident parents, existing overrides, and resident seeded rows (e.g. childless
        // declared-collapsed groups) since `standing` covers evicted windows. Changing a fold never reads the rest of the record.
        const current = rows();
        const resident = residentKeysOf(current);
        const parents = allParentsOf(current);
        const keys = bound !== undefined
            ? [...new Set([...parents, ...(boundFolds?.keys() ?? []), ...store.overrides.keys(), ...store.seeded])]
            : [...new Set([...parents, ...store.overrides.keys(), ...[...store.seeded].filter((k) => resident.has(k))])];
        // With no parent held and none toggled — a view over rows not read — it still stands, for the parents the
        // windows away have shown (#1853), or, over lean rows, the levels their series nest to (#1847).
        if (keys.length > 0 || store.seeded.size > 0 || levelsNow().count > 0) foldGroups({ t: "groups.set", keys, collapsed });
    }

    /**
     * When an explicit fold action collapses an ancestor of the persisted scroll anchor, re-anchor synchronously onto
     * that outermost collapsed ancestor so an immediate reload (before scroll settle fires) never undoes the fold (#1901).
     *
     * @param e - The fold event that just ran
     * @returns Whether `persisted.anchor` changed
     */
    function reanchorIfFolded(e: PlanEvent): boolean {
        const restoring = anchor.phase !== "settled" && !anchor.keeping;
        const saved = restoring ? (anchor.saved ?? persisted.anchor) : persisted.anchor;
        if (saved === null || saved.element !== undefined || !saved.key.startsWith(ROW_ITEM)) return false;
        const savedRowKey = saved.key.slice(ROW_ITEM.length);
        const current = rows();
        const chain = saved.ancestors ?? (() => {
            const savedRow = current.find((r) => r.key === savedRowKey);
            return savedRow === undefined ? undefined : ancestorsOf(savedRow, current);
        })();
        if (chain === undefined || chain.length === 0) return false;
        let collapsedIdx = -1;
        if (e.t === "groups.set") {
            if (e.collapsed) collapsedIdx = 0;
        } else if (e.t === "groups.levels") {
            if (e.open < chain.length) collapsedIdx = e.open;
        } else if (e.t === "group.toggle") {
            // Under an active links focus, folding an ancestor of a gathered family row does not hide it from view.
            const focus = store.ui.focus;
            if (focus?.kind === "links" && data !== undefined) {
                if (family === undefined || family.key !== focus.key || !Object.is(family.links, data.links)) {
                    family = { key: focus.key, links: data.links, family: deriveLinkFamily(data.links, focus.key) };
                }
                if (savedRowKey === focus.key || family.family.all.has(savedRowKey)) return false;
            }
            if (store.ui.collapsed.has(e.key) && chain.includes(e.key)) {
                collapsedIdx = chain.findIndex((k) => store.ui.collapsed.has(k));
            }
        }
        if (collapsedIdx < 0) return false;
        const targetKey = chain[collapsedIdx]!;
        const targetRow = current.find((r) => r.key === targetKey);
        const targetAncestors = targetRow !== undefined
            ? ancestorsOf(targetRow, current)
            : collapsedIdx > 0 ? chain.slice(0, collapsedIdx) : undefined;
        const origin = paging.getSnapshot().origin.get(targetKey);
        const fixedOrInline = targetRow !== undefined && origin === undefined;
        const window = origin !== undefined ? origin.w : fixedOrInline ? null : saved.window;
        const block = origin !== undefined ? origin.block : fixedOrInline ? null : saved.block;
        const entries = origin !== undefined ? paging.getSnapshot().windowEntries : fixedOrInline ? undefined : saved.entries;
        const next: PlanAnchor = {
            key: rowItemKey(targetKey),
            offset: 0,
            index: saved.index,
            window,
            block,
            ...(entries !== undefined && window !== null && { entries }),
            ...(targetAncestors !== undefined && { ancestors: targetAncestors }),
        };
        if (restoring) {
            anchor = { ...anchor, saved: next };
            anchorRevealed = false;
            clearAnchorThrough();
        }
        if (sameAnchor(persisted.anchor, next)) return false;
        persisted = { ...persisted, anchor: next };
        return true;
    }

    /** Fold or open every parent in one action — Collapse all, Expand all, or a number of open levels — anchored on the
     *  first group or row in view, so the viewer keeps their place (#1817). */
    function foldGroups(e: Extract<PlanEvent, { t: "groups.set" | "groups.levels" }>): void {
        batch(() => {
            const view = readFoldAnchor?.();
            const anchorKey = view?.key;
            const anchorOrigin = anchorKey === undefined
                ? undefined
                : paging.getSnapshot().origin.get(anchorKey) ?? paging.seenAt(anchorKey);
            const was = store.standing;
            step(e);
            const anchorMoved = reanchorIfFolded(e);
            persistToggles(anchorMoved);
            // What stands anew — Collapse all, Expand all, a number of open levels — over lean rows opens the windows an
            // entry at a time (#1847): the entries whose rows held cut to it at once, a window every entry of which does
            // so handed on whole in the click with none of its rows made — so a level folded, or Collapse all, over rows
            // held makes none — and the rest those the view shows now, the others made ahead a slice a task; with no row
            // in view, those wait for the view's next report. The same pressed again while that runs leaves it running,
            // the view filled again under the folds as they now stand.
            if (store.standing !== was) {
                endOpening();
                if (lazyRows()) {
                    startOpening(anchorOrigin?.w, anchorKey);
                    probeOpening();
                }
            }
            // What now stands made again under it, before the heights follow (#1847): the view's entries opened first,
            // so the windows are read again with the first of them, not once more before it.
            if (opening !== undefined && view !== undefined) fillView(anchorKey, view.viewPx);
            refold();
            syncHeights(anchorOrigin);
            if (anchorKey !== undefined) {
                navSeq += 1;
                scroll = { ...scroll, owner: "nav", nav: { key: rowItemKey(anchorKey), align: "start", seq: navSeq } };
            }
        });
        openLater();
    }

    /**
     * Write the user's toggles, and what Collapse all or Expand all left standing (#1777), when they differ from what
     * storage holds (#813) — unless the root binds a `ui` state, which holds them instead (#824).
     *
     * @param forcePersist - When true, flush `persisted` even if toggles/standing did not change (e.g. anchor updated)
     */
    function persistToggles(forcePersist = false): void {
        if (bound !== undefined) {
            if (forcePersist) options.persist?.(persisted);
            return;
        }
        const collapse = [...store.overrides];
        const charts = [...store.ui.chartsExpanded];
        if (!forcePersist && sameList(persisted.collapse, collapse, sameToggle) && sameList(persisted.charts, charts, sameKey)
            && persisted.standing === store.standing) return;
        persisted = {
            collapse,
            charts,
            ...(store.standing !== undefined ? { standing: store.standing } : {}),
            anchor: persisted.anchor,
            ...(persisted.window !== undefined ? { window: persisted.window } : {}),
        };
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
        const inline = v.rows.type === "inline" && !isTreeRoot(v);
        const current = rows();
        store = planStoreReducer(store, {
            t: "reconcile",
            alive: new Set(current.map((r) => r.key)),
            // A paged source's resident rows are not all its rows: a key
            // missing from them may simply not have landed (#813).
            complete: inline,
            declaredCollapsed: declaredCollapsedOf(current),
            declaredGrain: declaredGrainOf(v),
            parents: allParentsOf(current),
            depths: allParentDepthsOf(current),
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
        const event = e.t === "group.toggle" && e.depth === undefined && typeof store.standing === "number"
            ? { ...e, depth: levelsOf(rows()).depths.get(e.key) }
            : e;
        const prevOverrides = store.overrides;
        const next = planStoreReducer(store, { t: "event", e: event });
        store = next.store;
        if (bound !== undefined) {
            if (event.t === "groups.set") {
                const map = new Map<RowKey, boolean>();
                for (const key of (boundFolds ?? prevOverrides).keys()) map.set(key, event.collapsed);
                for (const key of event.keys) map.set(key, event.collapsed);
                boundFolds = map;
            } else if (event.t === "groups.levels") {
                boundFolds = new Map(event.keys.map((key) => [key, store.ui.collapsed.has(key)] as const));
            } else if (event.t === "group.toggle" && boundFolds !== undefined) {
                boundFolds = new Map(boundFolds).set(event.key, store.ui.collapsed.has(event.key));
            }
        }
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
        for (const [key, collapsed] of (boundFolds ?? store.overrides)) (collapsed ? folded : opened).push(key);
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
    function adopt(s: PlanUiStateValue, initial = false): void {
        const collapse = new Map<RowKey, boolean>();
        for (const id of s.expanded) collapse.set(rowKeyOf(id), false);
        // A row both folded and opened is folded.
        for (const id of s.collapsed) collapse.set(rowKeyOf(id), true);
        const wasStanding = store.standing;
        const foldsUnchanged = !initial && sameToggles(boundFolds ?? store.overrides, collapse);
        if (!foldsUnchanged) boundFolds = undefined;
        store = planStoreReducer(store, {
            t: "external",
            selected: s.selected.type === "some" ? rowKeyOf(s.selected.value) : null,
            ...(foldsUnchanged ? {} : { collapse }),
            charts: new Set(s.charts.map(rowKeyOf)),
        }).store;
        // Host-written ui state replaces standing folds: end any progressive opening targeting the prior standing (#1847).
        if (store.standing !== wasStanding) endOpening();
        if (s.focus.type === "some") {
            setFocusRequest({ key: rowKeyOf(s.focus.value), id: s.focus.value, phase: "resolve" });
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
            boundFolds = undefined;
            return;
        }
        // The canvas's own write is on its way: what the handle holds is older.
        if (writing) return;
        const read = readBound(bound);
        if (read === undefined || (boundSeen !== undefined && uiStateEqual(read, boundSeen))) return;
        const initial = boundSeen === undefined;
        boundSeen = read;
        adopt(read, initial);
        serveFocus();
        // The host's folds, the windows of lean rows read under them before the heights follow (#1847).
        refold();
        syncHeights();
    }

    /** Open a row's folded ancestors — and the group grain, when it folds a
     *  top-level entry group the row sits under — as the user would to see it. */
    function reveal(row: PlanRowValue, byKey: ReadonlyMap<RowKey, PlanRowValue>): void {
        let foldedByGroupGrain = false;
        for (let up = row.parent; up.type === "some";) {
            const parent = byKey.get(up.value);
            if (parent === undefined) break;
            if (store.ui.collapsed.has(parent.key)) step({ t: "group.toggle", key: parent.key });
            if (isGroupGrainTop(parent)) foldedByGroupGrain = true;
            up = parent.parent;
        }
        if (foldedByGroupGrain && store.ui.grain === "group") {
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
        let row = rows().find((r) => r.key === req.key);
        if (row === undefined) {
            // Beneath a folded row of a window held (#1847): made by the walk stepping through its path.
            const through = throughTo(req.key);
            // Served meanwhile, by the windows that read brought; or still to be read for it.
            if (focusRequest !== req || through === "waiting") return;
            row = through;
        }
        if (row !== undefined) {
            setFocusRequest(undefined);
            reveal(row, new Map(rows().map((r) => [r.key, r])));
            revealed(row.key);
            // To the top of the view, and the tab stop — DOM focus stays where
            // it is: the host asked for the row to be shown, not the keyboard.
            const item = rowItemKey(row.key);
            navSeq += 1;
            nav = { ...nav, active: item };
            scroll = { ...scroll, owner: "nav", nav: { key: item, align: "start", seq: navSeq } };
            persistToggles();
            refold();
            syncHeights();
            writeBound();
            return;
        }
        // Not on the canvas: a paged row may yet land; an inline one will not.
        if (value.rows.type === "inline") {
            setFocusRequest(undefined);
            return;
        }
        switch (req.phase) {
            case "resolve": {
                // Seen before — its window, opened.
                const seen = paging.seenAt(req.key);
                if (seen !== undefined) {
                    setFocusRequest({ ...req, phase: "opening" });
                    // Its entry opened, where Expand all has yet to open its window (#1847).
                    const entry = req.id.value.path.length > 0 ? req.id.value.path[0] : undefined;
                    if (entry === undefined) openWhole([seen.w]);
                    else openEntries(new Map([[seen.w, [entry]]]));
                    paging.openAt(seen.w * paging.getSnapshot().windowEntries, seen.block);
                    return;
                }
                // Never seen — sought by the key of the element it comes from: a String key by its literal, a key of any
                // other type by its text, which is its literal (east-workspace#1696).
                const element = req.id.value.path.length > 0 ? req.id.value.path[0] : undefined;
                if (element === undefined || value.rows.value.seek.type !== "some") {
                    setFocusRequest(undefined);
                    return;
                }
                const waiting = { ...req, phase: "seeking" as const };
                setFocusRequest(waiting);
                seek.find({ key: rowKeys().text ? printString(element) : element }).then(
                    (range) => batch(() => {
                        if (focusRequest !== waiting) return;
                        // The request's search, not the toolbar's: it leaves
                        // no query behind to take the scroll back.
                        seek.clear();
                        if (!range.found) {
                            setFocusRequest(undefined);
                            return;
                        }
                        setFocusRequest({ ...req, phase: "opening" });
                        openAtElement(range.row);
                        paging.jumpToElement(range.row);
                        serveFocus();
                    }),
                    () => batch(() => { if (focusRequest === waiting) setFocusRequest(undefined); }),
                );
                return;
            }
            case "seeking":
                return;
            case "opening":
                // Its window settled without the row: nowhere left to look.
                if (!paging.jumping()) setFocusRequest(undefined);
                return;
        }
    }

    /** Go to the row a pick placed, once the source reads the narrowing it was placed in (#1513). */
    function serveRowGoal(): void {
        const goal = rowGoal;
        const reading = paging.getSnapshot().narrowing;
        if (goal === undefined || reading === undefined || !sameNarrowing(reading, goal.narrowing)) return;
        rowGoal = undefined;
        clearSearchThrough();
        searchRequest = { key: goal.key, row: goal.row, narrowing: goal.narrowing, target: goal.target };
        openAtElement(goal.row);
        paging.jumpToElement(goal.row);
    }

    /**
     * Resolves a `goToRow` request that targets a nested child row and/or selects events once its entry's window lands (#1904).
     * Runs outside `landingBatch` (`landing === 0`) so lazy `#1847` rows beneath the target entry can be materialized
     * via `throughTo` or bounded single-entry BFS probing (supporting both synchronous and async lazy windows), then
     * trimmed back to only the target's ancestors.
     */
    function serveSearchTarget(): void {
        const req = searchRequest;
        if (req === undefined || req.target === undefined || landing > 0) return;
        const p = paging.getSnapshot();
        if (req.narrowing !== undefined && !sameSaid(p.narrowing, req.narrowing)) {
            clearSearchThrough();
            searchRequest = undefined;
            return;
        }
        if (p.replacing || !landedAt(p, req.row)) return;
        const target = req.target;
        const loaded = elementRowsOf(p);
        let resolved: PlanRowValue | undefined;
        let targetRowKey: RowKey | undefined;
        if (target.kind === "row") {
            targetRowKey = target.key;
            const held = rows().find((r) => r.key === target.key);
            if (held !== undefined) {
                resolved = drawnRows().find((r) => r.key === target.key);
            } else if (lazyRows()) {
                const made = throughTo(target.key);
                if (made === "waiting") {
                    searchThrough = target.key;
                    return;
                }
                if (made !== undefined) {
                    resolved = drawnRows().find((r) => r.key === made.key);
                }
            }
        } else {
            const entryId = req.key;
            const ofEntry = (): readonly PlanRowValue[] => drawnRows().filter((r) => entryOfRow(r) === entryId);
            const windowPending = (): boolean => {
                const cur = paging.getSnapshot();
                const w = entryPlacesOf(cur).windowOf.get(entryId);
                const at = w === undefined ? undefined : w * cur.windowEntries;
                return at !== undefined && !paging.landedAt(at) && paging.residentAt(at);
            };
            resolved = target.match(ofEntry());
            if (resolved === undefined && lazyRows()) {
                if (req.probe !== undefined && windowPending()) return;
                // Bounded single-entry BFS probe strictly within `entryId` to locate a nested child under lazy folds (#1847).
                // Only probe rows whose series actually have nested child levels beneath them (skipping leaf/chart rows).
                const PROBE_CAP = 64;
                const probe = (req.probe ??= { added: [], seen: new Set<RowKey>(), steps: 0 });
                const seam = value?.nested.type === "some" ? value.nested.value.lazy : undefined;
                const beneath = seam?.type === "some" ? seam.value.levels() : undefined;
                try {
                    while (probe.steps < FOUND_STEPS && resolved === undefined && probe.added.length < PROBE_CAP) {
                        const frontier: { readonly key: RowKey; readonly path: readonly string[] }[] = [];
                        const currentRows = rows();
                        const parents = parentOfMap(currentRows);
                        for (const r of currentRows) {
                            if (entryOfRow(r) !== entryId || probe.seen.has(r.key) || r.id.value.path.length === 0) continue;
                            const path = r.id.value.path;
                            if (beneath !== undefined && beneath.length > 0) {
                                // `beneath` is indexed by drawn depth (`beneath[d]` holds direct children of depth `d`),
                                // so top-level sections shift drawn depth by +1 relative to `path.length - 1`.
                                const childLevels = beneath[depthIn(r.key, parents)];
                                if (childLevels === undefined) continue;
                                let hasChildren = false;
                                for (const level of childLevels.values()) {
                                    if (sameSeries(level.under, r.id.value.series)) { hasChildren = true; break; }
                                }
                                if (!hasChildren) continue;
                            }
                            if (madeBeneath(r, path) && !store.ui.collapsed.has(r.key)) continue;
                            probe.seen.add(r.key);
                            frontier.push({ key: r.key, path });
                            if (probe.added.length + frontier.length >= PROBE_CAP) break;
                        }
                        if (frontier.length === 0) break;
                        probe.steps += 1;
                        const version = foldsNow().version;
                        for (const item of frontier) {
                            if (!revealing.has(item.key)) {
                                revealing.set(item.key, { beneath: item.path, at: version });
                                revealingMoved += 1;
                                probe.added.push(item.key);
                            }
                        }
                        refold();
                        resolved = target.match(ofEntry());
                        // Async lazy window still in flight: keep probe entries active so `landingBatch` resumes on landing.
                        if (resolved === undefined && windowPending()) return;
                    }
                } catch (error) {
                    clearSearchThrough();
                    searchRequest = undefined;
                    throw error;
                }
            }
        }
        // Only fall back to the sought entry itself (never an unrelated neighbouring entry) so `selectEvents` is never misbound.
        const exactEntry = drawnRows().find((r) => entryOfRow(r) === req.key && r.id.type === "entry" && r.id.value.path.length === 1)
            ?? loaded.find((r) => entryOfRow(r) === req.key);
        const finalRow = resolved ?? exactEntry;
        if (finalRow !== undefined) {
            const all = new Map(rows().map((row) => [row.key, row]));
            reveal(finalRow, all);
            clearSearchThrough();
            if (targetRowKey !== undefined && focusRequest?.key !== targetRowKey && anchorThrough !== targetRowKey) revealed(targetRowKey);
            if (focusRequest?.key !== finalRow.key && anchorThrough !== finalRow.key) revealed(finalRow.key);
            searchRequest = undefined;
            if (target.selectEvents !== undefined && target.selectEvents.length > 0) {
                step({ t: "elements.select", keys: target.selectEvents, row: finalRow.key });
            }
            persistToggles();
            writeBound();
            refold();
            syncHeights();
            scroll = { ...scroll, owner: "search", targetKey: finalRow.key, searchSeq: scroll.searchSeq + 1 };
        } else {
            clearSearchThrough();
            if (targetRowKey !== undefined && focusRequest?.key !== targetRowKey && anchorThrough !== targetRowKey) revealed(targetRowKey);
            searchRequest = undefined;
            if (target.selectEvents !== undefined && target.selectEvents.length > 0) {
                step({ t: "elements.select", keys: target.selectEvents, row: null });
            }
            refold();
            syncHeights();
        }
    }

    /** Ask for the row of the standing search's match the box names by `row`: one past its last asks for none. */
    function requestSearch(row: number): void {
        const sought = seek.getSnapshot().sought;
        const element = seek.elementAt(row);
        if (sought !== null && element !== undefined) {
            clearSearchThrough();
            searchRequest = { key: seek.keyAt(row) ?? sought.key, row: element };
        }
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
                clearSearchThrough();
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
            const element = seek.elementAt(row);
            if (element === undefined) return;
            openAtElement(element);
            paging.jumpToElement(element);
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
                const prevEntries = paging.getSnapshot().windowEntries;
                const prevSrc = prev === undefined || isTreeRoot(prev) ? undefined : windowedSourceOf(prev.rows);
                const dataChanged = !Object.is(nextData, data);
                value = next;
                data = nextData;
                bound = getSomeorUndefined(next.ui);
                const isTree = isTreeRoot(next);
                const src = isTree ? undefined : windowedSourceOf(next.rows);
                seek.setSource(src);
                // The rows of one record narrowed anew (#1344): the same record, so the rows standing are kept until
                // the new narrowing's windows land.
                const before = prev === undefined ? undefined : planPart(planSlices(prev), ROWS_SOURCE);
                const after = planPart(planSlices(next), ROWS_SOURCE);
                const keep = before !== undefined && after !== undefined && sameSource(before.sourceId, after.sourceId);
                // End an active opening when the source, window size, or lazy eligibility changes so stale offsets and
                // `keepLoaded` are never carried across mismatched windows (#1847).
                if (opening !== undefined && (!lazyRows() || src === undefined || prevEntries !== Number(next.windowEntries)
                    || (prevSrc !== undefined && !sameSource(prevSrc.id, src.id)))) {
                    endOpening();
                }
                // Its windows hold as many entries as the root says (#1714).
                paging.setSource(src, keep, Number(next.windowEntries));
                // Which rows draw as diagnostics is the axis kind's to say:
                // the windows take their skeletons again.
                if (prev !== undefined && src !== undefined && prev.axis.type !== next.axis.type) paging.reskeleton();
                if (dataChanged) {
                    const grain = store.declaredGrain;
                    const preOverrides = store.overrides;
                    reconcile(next);
                    const reconciled = store;
                    // Bound, the host's word outranks what the reconcile
                    // pruned: a row it names that only now arrives follows it.
                    if (bound !== undefined && boundSeen !== undefined) {
                        if (boundFolds === undefined) {
                            adopt(boundSeen);
                        } else {
                            // Restore host-held selection and expanded charts (omitting `collapse` so `store.standing`
                            // and `boundFolds` stay intact), then restore host-agreed hand toggles pruned during a
                            // temporary absence and keep live rows aligned with `boundFolds` (#1901).
                            store = planStoreReducer(store, {
                                t: "external",
                                selected: boundSeen.selected.type === "some" ? rowKeyOf(boundSeen.selected.value) : null,
                                charts: new Set(boundSeen.charts.map(rowKeyOf)),
                            }).store;
                            let nextOverrides: Map<RowKey, boolean> | undefined;
                            let nextCollapsed: Set<RowKey> | undefined;
                            const currentRows = rows();
                            const depths = typeof store.standing === "number" ? levelsOf(currentRows).depths : undefined;
                            for (const [key, folded] of preOverrides) {
                                if (!store.overrides.has(key) && boundFolds.get(key) === folded) {
                                    (nextOverrides ??= new Map(store.overrides)).set(key, folded);
                                }
                            }
                            for (const row of currentRows) {
                                const want = boundFolds.get(row.key);
                                if (want === undefined) continue;
                                const nowFolded = (nextCollapsed ?? store.ui.collapsed).has(row.key);
                                if (nowFolded !== want) {
                                    const col = nextCollapsed ??= new Set(store.ui.collapsed);
                                    if (want) col.add(row.key);
                                    else col.delete(row.key);
                                    const stands = typeof store.standing === "boolean"
                                        ? store.standing
                                        : typeof store.standing === "number"
                                            ? (() => { const d = depths?.get(row.key); return d === undefined ? undefined : standingFolds(store.standing, d); })()
                                            : undefined;
                                    if (stands === undefined || want !== stands) {
                                        (nextOverrides ??= new Map(store.overrides)).set(row.key, want);
                                    }
                                }
                            }
                            if (nextOverrides !== undefined || nextCollapsed !== undefined) {
                                store = {
                                    ...store,
                                    overrides: nextOverrides ?? store.overrides,
                                    ui: nextCollapsed === undefined ? store.ui : { ...store.ui, collapsed: nextCollapsed },
                                };
                            }
                        }
                    }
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
                // The folds the host's state moved, the windows of lean rows read under them (#1847).
                refold();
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
                const periodModeBefore = e.t === "resolution.set" && value !== undefined ? axisTimePeriodMode(value.axis) : undefined;
                const resolutionBefore = e.t === "resolution.set" && value !== undefined
                    ? (periodModeBefore !== undefined
                        ? (options.windowHold?.activePeriod ?? periodModeBefore.period)
                        : currentScale(value, options.windowHold)?.resolution)
                    : undefined;
                // Bound, what the user did is the host's to hold (#824) —
                // written back by the step, ahead of the callbacks it fires.
                step(e);
                const anchorMoved = reanchorIfFolded(e);
                persistToggles(anchorMoved);
                // A fold toggled, or a links focus, makes the windows of lean rows again under it (#1847): the render
                // that first shows a row holds the rows beneath it.
                refold();
                // A collapse, the grain, a chart or an expand focus redraws the
                // paged windows' rows at other heights (#823).
                syncHeights();
                // What the interaction changed, for the live region (#819) —
                // said by the action that did it, so a reconcile or a landing
                // that moves the same state says nothing.
                say(announcementOf(e, before, store.ui, labelOf, words));
                if (e.t === "resolution.set" && value !== undefined) {
                    const periodModeAfter = axisTimePeriodMode(value.axis);
                    const after = periodModeAfter !== undefined
                        ? (options.windowHold?.activePeriod ?? periodModeAfter.period)
                        : currentScale(value, options.windowHold)?.resolution;
                    if (after !== undefined && after !== resolutionBefore) say(words.m.announceResolution({ resolution: after }));
                }
            });
        },
        setTreeModel(nextRows, parents, maxDepth) {
            const rowsMoved = treeRows !== nextRows;
            const parentsMoved = treeParents !== parents;
            const depthMoved = treeMaxDepth !== maxDepth;
            if (!rowsMoved && !parentsMoved && !depthMoved) return;
            treeRows = nextRows;
            treeParents = parents;
            treeMaxDepth = maxDepth;
            if (value !== undefined && isTreeRoot(value)) {
                const v = value;
                batch(() => { reconcile(v); });
            }
        },
        revealTreeTarget(ancestorRowKeys, targetRowKey, selectEvents) {
            batch(() => {
                const nextCollapsed = new Set(store.ui.collapsed);
                const nextOverrides = new Map(store.overrides);
                for (const key of ancestorRowKeys) {
                    nextCollapsed.delete(key);
                    nextOverrides.set(key, false);
                }
                const nextUi: PlanUiState = {
                    ...store.ui,
                    grain: "resource",
                    collapsed: nextCollapsed,
                    ...(selectEvents !== undefined && selectEvents.length > 0
                        ? { elements: [...selectEvents], selected: targetRowKey }
                        : { selected: targetRowKey }),
                };
                store = { ...store, ui: nextUi, overrides: nextOverrides };
                goingToRow = true;
                scroll = { ...scroll, owner: "search", targetKey: targetRowKey, searchSeq: scroll.searchSeq + 1 };
                persistToggles();
                writeBound();
            });
        },
        folds: () => foldsNow(),
        groupKeys: () => allParentsOf(rows()),
        allGroupsFolded(givenKeys) {
            const current = rows();
            const keys = givenKeys ?? allParentsOf(current);
            if (keys.length === 0) return false;
            if (store.ui.grain === "group") return true;
            const isTree = isTreeRoot(data);
            const isPaged = data !== undefined && data.rows.type !== "inline";
            const incomplete = (isPaged && !isTree && !paging.getSnapshot().complete) || isTree;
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
                // Under the folds (#1847), a nested row (`path.length >= 2`) whose entry is resident in its own block
                // and was not made stands beneath a row that does not show: folded away, as a whole build says.
                const lazy = lazyRows();
                let entriesByBlock: Map<number, Set<string>> | undefined;
                let pagedBlocks: number[] | undefined;
                if (lazy) {
                    const p = paging.getSnapshot();
                    entriesByBlock = new Map();
                    for (const row of current) {
                        const entry = entryOfRow(row);
                        const o = entry === undefined ? undefined : p.origin.get(row.key);
                        if (entry === undefined || o === undefined) continue;
                        let mine = entriesByBlock.get(o.block);
                        if (mine === undefined) { mine = new Set(); entriesByBlock.set(o.block, mine); }
                        mine.add(entry);
                    }
                    pagedBlocks = p.blocks.filter((b) => !b.fixed).map((b) => b.index);
                }
                const lazySnap = lazy ? paging.getSnapshot() : undefined;
                const parents = parentOfMap(current);
                for (const [key, isCollapsed] of store.overrides) {
                    if (isCollapsed || resident.has(key)) continue;
                    const id = rowIdOfKey(key);
                    const path = entryPathOf(key);
                    const entry = path?.[0];
                    const nested = id !== undefined && path !== undefined && (id.type === "section" ? path.length >= 1 : path.length >= 2);
                    const seen = paging.seenAt(key);
                    if (!nested && seen !== undefined && lazySnap !== undefined) {
                        const blockParent = lazySnap.blocks[seen.block]?.parent;
                        if (blockParent !== undefined) {
                            if (store.ui.collapsed.has(blockParent) || hasCollapsedAncestor(blockParent, parents, store.ui.collapsed)) {
                                continue;
                            }
                        }
                    }
                    if (!lazy || !nested || entry === undefined) return false;
                    const held = seen !== undefined
                        ? entriesByBlock!.get(seen.block)?.has(entry) === true
                        : pagedBlocks!.length > 0 && pagedBlocks!.every((b) => entriesByBlock!.get(b)?.has(entry) === true);
                    if (!held) return false;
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
        levelCount: () => levelsNow().count,
        levelNames() {
            const titles = value?.seriesTitles;
            return levelsNow().series.map((series) => (series === undefined ? undefined : titles?.get(series)));
        },
        openLevels() {
            const current = drawnRows();
            const { collapsed, grain } = store.ui;
            // The levels there are: over lean rows, as many as their series nest to (#1847).
            const known = levelsNow().count;
            // Those the rows read have shown, their windows coming and going (#1853): every one there is, but over lean
            // rows, whose series may nest deeper than any row read.
            const shown = Math.min(known, levels().count);
            const { overrides, standing } = store;
            const p = paging.getSnapshot();
            // The toolbar asks as each action ends: worked out again only as the rows, their folds or their levels move.
            const held = openLevelsAt;
            if (held !== undefined && held.rows === current && held.paging === p && held.collapsed === collapsed && held.grain === grain
                && held.count === known && held.shown === shown && held.overrides === overrides && held.standing === standing) return held.open;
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
                // never past the levels shown. A row the viewer hides opens none, and is no row under another.
                if (open === count && count < shown) {
                    const hidden = rowsHidden;
                    const draws = (key: RowKey): boolean => {
                        const id = hidden === undefined ? undefined : rowIdOfKey(key);
                        return hidden === undefined || id === undefined || !hidesRow(hidden, id);
                    };
                    const seen = paging.openSeen(
                        (key, declared, depth) => skeletonUi.collapsed(key, declared, true, depth),
                        (parent) => draws(parent) && !collapsed.has(parent) && !hasCollapsedAncestor(parent, parents, collapsed),
                        hidden === undefined ? undefined : draws);
                    open = Math.min(shown, Math.max(open, seen));
                }
                // Every level the rows read have shown is open, and the series nest deeper (#1847): a window waiting to be
                // opened holds its rows as made before, their parents a level short; and a level the series allow may be
                // one no row fills. Those levels are as what stands has them — a number of open levels by their depths,
                // Collapse all folded, Expand all open, and open with nothing standing. With no parent shown, the rows
                // say nothing.
                if (shown > 0 && open === shown && shown < known) {
                    if (typeof standing === "number") open = Math.max(shown, Math.min(standing, known));
                    else if (standing !== true) open = known;
                }
            }
            openLevelsAt = { rows: current, paging: p, collapsed, grain, count: known, shown, overrides, standing, open };
            return open;
        },
        setOpenLevels(open) {
            // Every parent held, by its depth — those the viewer hides too, as Collapse all folds them — though the
            // levels there are, and so where Expand all begins, are those the rows drawn have shown (#1853): over lean
            // rows, as many as their series nest to (#1847).
            const current = rows();
            const held = allParentDepthsOf(current);
            const { count } = levelsNow();
            // No more than the levels there are: none open is Collapse all, every one open Expand all.
            if (open <= 0 || open >= count) {
                setGroupsCollapsed(open <= 0);
                return;
            }
            // Bound `Plan.Types.UiState` has no standing field, so carry previously seen/seeded evicted parents by their
            // seen depths (#1853, #1901). Unbound canvases only need resident parents since `standing` folds evicted windows
            // on arrival by depth. Changing a fold never reads the rest of the record.
            let depths = held;
            if (bound !== undefined) {
                const resident = residentKeysOf(current);
                const away = paging.depthsSeen(
                    [...new Set([...(boundFolds?.keys() ?? []), ...store.overrides.keys(), ...store.seeded])].filter((key) => !resident.has(key)),
                );
                if (away.size > 0) depths = new Map([...held, ...away]);
            }
            foldGroups({ t: "groups.levels", keys: [...depths.keys()], depths, open });
        },
        setFoldAnchorReader(reader) {
            readFoldAnchor = reader;
        },
        revealFound(find) {
            return batch(() => {
                const row = foundDeepest(find);
                if (row === undefined) return undefined;
                reveal(row, new Map(rows().map((r) => [r.key, r])));
                revealed(row.key);
                persistToggles();
                refold();
                syncHeights();
                return row;
            });
        },
        selectEvents(keys, row, fromSearch) {
            batch(() => {
                const before = store.ui;
                let at = row !== null ? rows().find((r) => r.key === row) : undefined;
                // A row beneath a folded row of a window held (#1847): made by the walk stepping through its path.
                if (at === undefined && row !== null) {
                    const through = throughTo(row);
                    at = through === "waiting" ? undefined : through;
                }
                // Opened first: a grain change clears the selection.
                if (at !== undefined) reveal(at, new Map(rows().map((r) => [r.key, r])));
                if (row !== null && focusRequest?.key !== row && anchorThrough !== row && searchThrough !== row) revealed(row);
                const e: PlanEvent = { t: "elements.select", keys, row };
                step(e);
                if (fromSearch === true) {
                    goingToRow = true;
                    scroll = { ...scroll, owner: "search", targetKey: at?.key, searchSeq: scroll.searchSeq + 1 };
                } else if (at !== undefined) {
                    // Into view, and the tab stop — DOM focus stays on the
                    // control that asked, as a host's focus request leaves it.
                    const item = rowItemKey(at.key);
                    navSeq += 1;
                    nav = { ...nav, active: item };
                    scroll = { ...scroll, owner: "nav", nav: { key: item, align: "auto", seq: navSeq, row: at.key } };
                }
                persistToggles();
                refold();
                syncHeights();
                // The selection is what the reader asked for: the folds and the
                // grain it took are said by the canvas as it draws them.
                say(announcementOf(e, before, store.ui, labelOf, words));
            });
        },
        revealRow(key) {
            batch(() => {
                let row = rows().find((r) => r.key === key);
                // A row beneath a folded row of a window held (#1847): made by the walk stepping through its path.
                if (row === undefined) {
                    const through = throughTo(key);
                    row = through === "waiting" ? undefined : through;
                }
                if (row === undefined) return;
                reveal(row, new Map(rows().map((r) => [r.key, r])));
                revealed(key);
                persistToggles();
                refold();
                syncHeights();
            });
        },
        focusItem(key, align) {
            batch(() => {
                focusMoved(key);
                openFocused(key);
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
                openFocused(key);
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
                if (overlay.tooltip?.key === tip.key && overlay.tooltip.text === tip.text && overlay.tooltip.said === tip.said) return;
                overlay = { ...overlay, tooltip: tip };
            });
        },
        refreshSource() {
            batch(() => {
                if (opening !== undefined) {
                    if (!lazyRows()) endOpening();
                    else opening.made.clear();
                }
                paging.refresh();
            });
        },
        reportViewport(at, scrolling) {
            // While a remount anchor is seeking its window or revealing folded ancestors (#1901), or a new result's top
            // row is still being placed (#1344), hold viewport reports so `RangeReporter` at scrollTop=0 cannot rebase
            // residency away from the anchor's target window before the frame scrolls to it.
            if (anchor.phase !== "settled" && (anchor.keeping || anchor.phase === "seeking")) {
                heldReport = { at, scrolling };
                return;
            }
            batch(() => {
                paging.reportViewport(at, scrolling);
                openInView(at);
            });
        },
        setKeepLoaded(keep) {
            batch(() => { keepGroups = keep; });
        },
        jumpToEdge(edge, from) {
            batch(() => {
                const total = paging.getSnapshot().total;
                const element = edge === "first" ? 0 : total === undefined ? undefined : Math.max(0, total - 1);
                if (element === undefined) return;
                edgeFrom = from;
                openAtElement(element);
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
        goToRow(key, row, narrowing, target) {
            batch(() => {
                goingToRow = true;
                clearSearchThrough();
                searchRequest = undefined;
                rowGoal = { key, row, narrowing, target };
                if (scroll.owner !== "search") scroll = { ...scroll, owner: "search" };
                serveRowGoal();
            });
        },
        leaveRow() {
            batch(() => {
                goingToRow = false;
                rowGoal = undefined;
                clearSearchThrough();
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
                const settle = (restore?: { index: number; offset: number }): void => {
                    clearAnchorThrough();
                    const held = heldReport;
                    heldReport = undefined;
                    anchor = restore !== undefined
                        ? { ...anchor, phase: "settled", keeping: false, restore }
                        : { ...anchor, phase: "settled", keeping: false };
                    // Replay any held viewport report when settling without scrolling, or when clamping onto an unloaded
                    // head band at scrollTop = 0 where `scrollToOffset(0)` will not move the scroll position.
                    const replays = restore === undefined
                        || (restore.index === 0 && restore.offset === 0 && items[0]?.kind === "band");
                    if (replays && held !== undefined) {
                        paging.reportViewport(held.at, held.scrolling);
                        openInView(held.at);
                    }
                };
                if (anchor.keeping) {
                    // A new result's rows (#1344, #1354): the row at the top of the view put back by its key and the px
                    // into it where they draw it, and else the view at the top — a bounded frame's, which scrolls
                    // itself; an unbounded canvas's place is its page's, and the narrow list keeps none.
                    if (bounded && saved !== null) {
                        if (items.length === 0) return;
                        // Only a row is kept: a run of rows not read is keyed by its side alone, and the new result's run
                        // on that side stands for other rows — a view that rested over one starts at the top.
                        const at = items.findIndex((it) => it.kind === "row" && bodyItemKey(it) === saved.key);
                        // The frame's scroll to the row reports where it lands.
                        settle(at >= 0 ? { index: at, offset: saved.offset } : { index: 0, offset: 0 });
                        return;
                    }
                    // Nothing scrolls the view: where it rested while it was being placed is its place again.
                    settle();
                    return;
                }
                // Only a bounded frame scrolls itself: an unbounded canvas's
                // place is its page's, and the narrow list keeps none.
                if (saved === null || !bounded) {
                    settle();
                    return;
                }
                if (items.length === 0) {
                    // Nothing drawn yet: what the place is put back against is still to land — unless nothing ever will,
                    // the rows inline and none of them, or the paged source counted empty under its narrowing (#1398).
                    // Then there is nothing to seek, and the place settles where the view is.
                    const snap = paging.getSnapshot();
                    const empty = value !== undefined && (value.rows.type === "inline" || (snap.total === 0 && !snap.replacing));
                    if (empty) settle();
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
                    settle(first >= 0
                        ? { index: first, offset: w === savedW ? saved.offset : 0 }
                        : { index: Math.min(saved.index, items.length - 1), offset: 0 });
                    return;
                }
                const at = items.findIndex((it) => bodyItemKey(it) === saved.key);
                const anchorRowKey = saved.key.startsWith(ROW_ITEM) ? saved.key.slice(ROW_ITEM.length) : undefined;
                if (at < 0) {
                    const current = rows();
                    const anchorParentPath = anchorRowKey === undefined ? undefined : parentPathOf(anchorRowKey);
                    const hasNestedPath = anchorParentPath !== undefined;
                    const fallbackPath = hasNestedPath ? undefined : deepestEntryPath(saved.ancestors);
                    const anchorEntry = (anchorRowKey === undefined ? undefined : entryPathOf(anchorRowKey)?.[0]) ?? fallbackPath?.[0];
                    const alreadyHeld = anchorRowKey !== undefined
                        && (current.some((r) => r.key === anchorRowKey)
                            || (lazyRows() && anchorEntry !== undefined && entriesOf(current).has(anchorEntry)));
                    if (!alreadyHeld && value !== undefined && value.rows.type !== "inline" && saved.window !== null) {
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
                    // The window landed (or rows are inline), yet the anchor row is not drawn: on an unbound canvas it
                    // may sit under folded ancestors — e.g. reached via `#1847`'s `through` (links focus) with no toggle
                    // saved (#1901). Materialize it when lazy and open its live drawable ancestors as `reveal` does.
                    // Bound hosts own their fold state (#824), and hidden-series rows are skipped without opening folds.
                    const anchorId = anchorRowKey === undefined ? undefined : rowIdOfKey(anchorRowKey);
                    const hiddenBySeries = rowsHidden !== undefined && anchorId !== undefined && hidesRow(rowsHidden, anchorId);
                    if (anchorRowKey !== undefined && !anchorRevealed && bound === undefined && !hiddenBySeries) {
                        const beforePaging = paging.getSnapshot();
                        let row = current.find((r) => r.key === anchorRowKey);
                        if (row === undefined && lazyRows()) {
                            anchorThrough = anchorRowKey;
                            const through = throughTo(anchorRowKey, fallbackPath);
                            if (through === "waiting") {
                                if (anchor.phase !== "seeking") anchor = { ...anchor, phase: "seeking" };
                                return;
                            }
                            row = through;
                            if (row === undefined) clearAnchorThrough();
                        }
                        if (row !== undefined) {
                            const drawnByKey = new Map(drawnRows().map((r) => [r.key, r]));
                            let drawable = drawnByKey.has(row.key);
                            const seenUp = new Set<RowKey>();
                            for (let up = row.parent; drawable && up.type === "some"; ) {
                                if (seenUp.has(up.value)) { drawable = false; break; }
                                seenUp.add(up.value);
                                const parent = drawnByKey.get(up.value);
                                if (parent === undefined) { drawable = false; break; }
                                up = parent.parent;
                            }
                            if (drawable) {
                                anchorRevealed = true;
                                const beforeCollapsed = store.ui.collapsed;
                                const beforeGrain = store.ui.grain;
                                reveal(row, drawnByKey);
                                clearAnchorThrough();
                                persistToggles();
                                refold();
                                syncHeights(paging.getSnapshot().origin.get(row.key));
                                if (store.ui.collapsed !== beforeCollapsed || store.ui.grain !== beforeGrain || paging.getSnapshot() !== beforePaging) {
                                    if (anchor.phase !== "seeking") anchor = { ...anchor, phase: "seeking" };
                                    return;
                                }
                            }
                        }
                    }
                }
                settle(at >= 0
                    ? { index: at, offset: saved.offset }
                    : { index: Math.min(saved.index, items.length - 1), offset: 0 });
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
            // Parent keys above an anchored row, outermost first (#1901): tracks folded-anchor re-anchoring and lets a
            // remount materialize nested section anchors even when no toggle was saved.
            const ancestors = item.kind === "row" ? ancestorsOf(item.row.row, rows()) : undefined;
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
                    ...(ancestors !== undefined && { ancestors }),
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
            // An opening of Expand all goes on while the canvas listens (#1847).
            openLater();
            return () => {
                connected = false;
                clearAnchorThrough();
                clearSearchThrough();
                searchRequest = undefined;
                if (opening?.timer !== undefined) {
                    clearTimeout(opening.timer);
                    opening.timer = undefined;
                }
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
