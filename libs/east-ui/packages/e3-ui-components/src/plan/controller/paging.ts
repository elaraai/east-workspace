/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * The paged canvas's driver (#577), framework-free (#815) — the loop between
 * where the viewport is and which windows are resident, as plain state. The
 * run, its bands, the stand-in, the demand and the jump's pin are the windowed
 * logic it shares with the Sheet's driver (`shared/windowed.ts`, #1398); what
 * is the Plan's own is its blocks, their skeletons, the rows it has seen and
 * the committed-snapshot handshake its jumps settle on.
 *
 * # Blocks page on their own (#823)
 *
 * A canvas is its series list's blocks, one after another. Each data series is
 * a PAGED block — its entries' rows, each entry whole — and a section's header
 * or a list of hand-built rows is a FIXED block, the same in every window and
 * drawn once. One read of a window serves every block (the derived source
 * applies the whole series list to it), so windows are fetched and cached
 * ONCE, for all of them. What each paged block owns is its geometry:
 *
 * - a {@link WindowLedger}, the scroll geometry of its rows in source
 *   ELEMENTS, which remembers every window it has ever measured;
 * - a {@link Residency}, one contiguous run of whole windows, which follows
 *   the viewport a window at a time and rebases on a far jump;
 * - the SKELETON of every window it has seen ({@link WindowSkeleton}) — what
 *   its rows' heights depend on, and nothing else — so the ledger is measured
 *   under the CURRENT collapse, grain and charts, and an evicted window's band
 *   follows them exactly ({@link PagingDriver.remeasure}).
 *
 * The viewport is in one block at a time: a report names a row, a band or a
 * failed window, which name their block, and only that block's demand moves.
 * A jump moves every block — the first one that shows the sought entry is
 * where the canvas scrolls.
 *
 * ```
 * viewport ──▶ block's residency.advance ──▶ readWindows ──▶ each block's ledger
 *     ▲                                                              │
 *     └──────────────────── the renderer's range signal ◀────────────┘
 * ```
 *
 * # A window loading beside the run never moves it (#876)
 *
 * What a block draws is its RUN: the stretch of its resident windows that are
 * in — landed, or failed (#811) — around the one nearest the element the
 * viewport is centred on. A window still in flight ends the stretch, since its
 * rows are not there to hold its slot: it, and every window past it, stay the
 * band's until it lands, and landing it takes exactly the band's slot. So a
 * window loading above or below the rows on screen never takes them off it,
 * even when a window beyond it lands first, and a rebased run whose windows
 * are all on the wire is still the whole of its block — its bands meet where
 * it will land. The bands follow the run, not the residency, and so does
 * where a band report measures from. The Sheet's driver does the same.
 *
 * # One settle, one notification
 *
 * Every input — a source, a viewport report, a jump, a Retry, a window landing
 * (its tracked channel firing) — runs ONE settle: read the demanded windows,
 * teach the ledgers what landed, advance the demand, and read again while the
 * demand moved, until it holds still. Only then is the snapshot published, and
 * only when it differs (#815). Each read says first which windows the cache
 * holds (`retain`, #1712): a source that keeps what it made for a window keeps
 * as many as the driver does, and no window the driver has let go.
 *
 * # A band report carries pixels
 *
 * A head/tail band is a single body item spanning every unloaded window on that
 * side, so "over the band" alone can only name the window adjacent to the run
 * — which walks the gap one fetch per landing. The report therefore carries how
 * many PIXELS into the band the viewport center sits (#612), measured from the
 * band's own top, which the block's ledger places exactly (the band was sized
 * FROM the ledger): the window under the scrollbar thumb resolves through
 * {@link elementAtOffset}, and a far drag rebases instead of walking.
 *
 * The pixels are read only once the block's ledger has a rate to read them by
 * — a window of it has landed (`elementInBand`). Before one has, the band is
 * sized at a row's height an entry, and the middle of a view that has not
 * scrolled, read through it, is an entry well down the source: where an entry
 * is a group nesting its rows, windows past the view, every one of them read as
 * the page opens. So an open reads its first window and what is read ahead of
 * it, the view standing at the entry its block already stands at; the first
 * landing gives the rate, and the reports are read from then. A view's place
 * over rows not read is kept by its entry on the same terms (`unreadPlace`).
 *
 * # Demand follows intent
 *
 * Nothing is fetched or evicted while the view flies past: the frame reports
 * a scroll at rest once it shows intent — held still 100 ms, a scrollbar
 * drag's pause among them, or slowed below a viewport per 200 ms (#1398, CL6)
 * — so a fling asks for the window it slows over before the gesture ends. Each
 * block reads ahead the way its viewport travels, two windows ahead and one
 * behind (`travelOf`).
 *
 * # What the view waits for
 *
 * The footer's loading line and the frame's busy follow the windows the view
 * shows — each row's in the reported range, a run's nearest its rows, the
 * window under the view and a jump's target (`viewLoading`) — never a window
 * read ahead of it, which nothing on screen waits for (#1398). Settled with
 * the rest, so a landing says it in the commit that draws it. They follow them
 * from the moment the view shows them: the window under the view that is
 * neither in nor asked yet — the view on its way over rows not read, or
 * resting there before it has shown the intent its read waits for (CL6) — is
 * waited for already, so the line's reveal clock runs from the view's arrival,
 * never from the read's.
 *
 * # A jump owns the viewport (#812)
 *
 * A key search REBASES every block on its target window, but the canvas can
 * only scroll to the target once its row is on screen. Until then every
 * viewport report is taken from where the canvas still is, and honouring one
 * would rebase a run back and undo the jump. So while the target window is
 * pinned, reports move nothing. The pin drops once the window SETTLES (it
 * lands, or its read fails) AND the canvas has committed a snapshot that holds
 * it ({@link PagingDriver.committed}).
 *
 * # A far key keeps the view it left standing (#1398, CL10)
 *
 * Home and End past a run go to the source's first or last window as a jump
 * does, but fetch, then move: where the jump takes the rows drawn off the run
 * — its demand rebases there — the view the key left stands in until that
 * window is in — the snapshot drawn as the key came, whole, its rows where
 * they were (`standing`) — and the windows it drew stay in the cache, never
 * pruned for the jump's run. The far window landing (or failing) publishes the
 * jump's own view in the same settle. A clear before then (`clearJump`) — the
 * keyboard moving on among the rows that stand in — puts every block back as
 * it was, the windows it drew still read, so nothing is read again for it.
 *
 * # A failure belongs to its window (#811)
 *
 * A window whose read throws is one error band at its ledger slot in each
 * block that holds it, with a Retry, while every other window keeps landing.
 * A `total()` that throws is the SOURCE's failure and surfaces as
 * `sourceError`; neither ever replaces the canvas.
 *
 * # A revision change keeps the rows (#821)
 *
 * The rows cached for a PINNED source belong to its `revision()`. When the
 * revision moves, the resident windows are read again at the new one, and
 * until each lands the rows it had stand in: the canvas never empties between
 * two snapshots of its data. The geometry stays too — the ledgers' measured
 * heights and their total, until the new snapshot's total says otherwise. A
 * fixed block's rows are the revision's as well: the first window read at a
 * new revision brings them, and the old ones stand in until it lands (#1192 —
 * a Plan's event rows ride its source's windows as fixed blocks, and move with
 * every revision). A `paged` source names no snapshot: its rows are its id's
 * for as long as the canvas holds it. A source the canvas composes over another
 * names the snapshot of its data apart from its revision (#1199), and the
 * snapshot is published beside the revision: a new revision over the same
 * data reads the windows again and is no new snapshot, which is what a key
 * search's answer indexes.
 *
 * # A new narrowing is a new result (#1344, #1354)
 *
 * A `live` source — the rail's `rows` source (#1344) — keeps its id under
 * every narrowing, and
 * names the narrowing its windows belong to (`query`), read before the windows
 * as the revision is. A new narrowing holds other rows at other positions, so
 * it is a new result, as a new source of the same record is: the view the last
 * one drew stands in, whole, until the new one's first window lands — whatever
 * window read ahead beside it lands before it — and its geometry and its
 * windows start again from its first. The snapshot names the narrowing its
 * rows belong to (`narrowing`), the stand-in's the last one's.
 *
 * # A window holds the root's count of entries (#1714)
 *
 * A window holds as many of the source's entries as its root says — 200
 * unless the Plan's `paging.entries` says otherwise — handed with the source.
 * Every window, band, origin and position the driver counts is in it, and its
 * snapshot says it (`windowEntries`), so whatever reads those counts in the
 * same. Windows of another size hold other entries: a new result, as a new
 * narrowing is.
 *
 * # A source that derives its rows another way keeps the view (#1599)
 *
 * The derived `page` wraps the series pipeline and the Plan's own rows, so a
 * source whose `page` is not EQUIVALENT to the one that filled the cache
 * derives other rows from the same windows under the same id and revision
 * (#809): its windows are read again. At rest the runtime still holds their
 * raw pages, and they are read in the same settle. While a read of the source
 * is on its way — after a Save, another session's write, a task run again —
 * it holds none: the view the last source drew stands in, whole and retained
 * (`standing`), until the window under the view is in, as a far key's view
 * does. Dropped with nothing to stand in, every row left the canvas until that
 * read landed, whenever the author's block was evaluated again meanwhile — a
 * record it reads whole having moved, the Plan's own rows' among them.
 *
 * @packageDocumentation
 */

import { StringType, equalFor, equivalentFor } from "@elaraai/east";
import { Plan } from "@elaraai/e3-ui/internal";
import {
    createTrackedRead, createLedger, observeWindow, offsetOfWindow, elementAtOffset, elementsIn, isRated, reseed,
    type WindowLedger, NO_RESIDENCY, DEFAULT_RESIDENCY, isEmpty, residentWindows, unpinAll,
    snapshotOf, type Residency, type ResidencyOptions,
} from "@elaraai/east-ui-components/internal";
import {
    WindowStore, advanceAtRest, bandsAround, elementInBand, failedSpan, firstWindow, pinTarget, retryWindows, runAround, sourceChange,
    type WindowRun, type WindowTravel,
} from "../../shared/windowed.js";
import { keyAcrossBlocks, type PlanBand, type PlanRowValue, type PlanWindowFailure, type WindowSkeleton } from "../model.js";
import type { RowKey } from "../plan-state.js";
import { planWindowReader, type BlockShape, type WindowRead, type WindowRows } from "../window-reader.js";
import { appendAll, maxOf, minOf } from "../reductions.js";
import {
    PLAN_PAGE_SIZE, FAILED_BAND_MIN_PX,
    type PlanMadeAhead, type PlanPagedSourceValue, type PlanViewport, type PlanViewportAt,
} from "../use-plan-paging.js";

/** Whether two paged sources derive the same rows: the same id AND equivalent
 *  functions — `page` wraps the series pipeline, so its captures are what the
 *  rows are derived WITH (#809). The test a layer's wrapper over a source is
 *  kept by, too (`../root/wrapped-source.ts`). */
export const pagedSourceEquivalent: (a: PlanPagedSourceValue, b: PlanPagedSourceValue) => boolean = equivalentFor(Plan.Types.Root.fields.rows.cases.paged);
/** Whether two narrowings, as a live source prints them, are the same one (#1354). */
const sameNarrowing = equalFor(StringType);
/** Whether two sources' ids are the same one. */
const sameSourceId = equalFor(StringType);

/** Settle steps before giving up — each block's demand moves one window per
 *  step, so a healthy settle takes a handful per block; only a source whose
 *  `total()` keeps moving under one id could spin, and it is stopped and
 *  reported. */
const MAX_SETTLE_STEPS = 256;

/** Where a resident row came from — its block and its window (#823). */
export interface PlanRowOrigin {
    block: number;
    w: number;
}

/** A landed element span — where it starts and ends, and how many elements it holds. */
export interface PlanResidentSpan {
    /** The first landed element. */
    from: number;
    /** The element after the last landed one (exclusive). */
    to: number;
    /** How many elements have landed — fewer than the span when a window
     *  inside it failed (#811). (A window still in flight is never inside
     *  it: it ends the run, #876.) */
    elements: number;
}

/** One block of a paged canvas — what it holds and what stands for the rest (#823). */
export interface PlanPagedBlock {
    /** Its place in the canvas's layout. */
    index: number;
    /** Whether no entry produces its rows (a section's header, hand-built
     *  rows): drawn once, never paged. */
    fixed: boolean;
    /** The key of the row its top rows nest under — the header of the section
     *  it sits in — if any. Its bands hide with that row's subtree. */
    parent: RowKey | undefined;
    /** How many chart rows each of the source's entries makes in it, when every entry makes as many — its shape's
     *  (#1398): what the narrow layout's Measures tab counts the source by; `undefined` where that varies by entry, and
     *  for a fixed block. */
    charts: number | undefined;
    /** Every element above its run (#876) — not resident, still loading, or
     *  past a window still loading — if any. */
    head: PlanBand | undefined;
    /** Every element below its run, likewise, if any. */
    tail: PlanBand | undefined;
    /** Its run's windows whose read failed, ascending (#811). */
    failures: readonly PlanWindowFailure[];
    /** What has LANDED of its run. */
    resident: PlanResidentSpan | undefined;
}

/** What the canvas renders from the driver — replaced whole, and only when
 *  something in it changed. */
export interface PlanPagingSnapshot {
    /** Which publish this is — they count up, so the canvas can say which one
     *  it committed. */
    seq: number;
    /** The resident rows — block after block, each paged block's windows
     *  concatenated in window order (#823). */
    rows: readonly PlanRowValue[];
    /** Which block and window each paged row came from. */
    origin: ReadonlyMap<string, PlanRowOrigin>;
    /** The canvas's blocks, in layout order — empty on an inline canvas. */
    blocks: readonly PlanPagedBlock[];
    /** The source's element count, once known. */
    total: number | undefined;
    /** How many of the source's elements each window holds (#1714): what this snapshot's windows, bands and origins count in. */
    windowEntries: number;
    /** What has landed of the block the viewport is in — of its run (#876),
     *  never the demanded interval, which would claim elements are loaded
     *  that are still on the wire. The span and the count differ when a
     *  window inside the run failed (#811). */
    resident: PlanResidentSpan | undefined;
    /** Whether every paged block holds every element — the source's rows are
     *  all on the canvas, so no count on it is partial. */
    complete: boolean;
    /** Whether a requested window is still in flight — one the view shows, or one read ahead of it. */
    loading: boolean;
    /**
     * Whether the view waits for a window it shows (#1398): one in flight, or the window under it not read and not asked
     * yet — the view on its way over rows not read, or resting there before its read is asked (CL6). What the footer's
     * loading line and the frame's busy follow — never a window read ahead of the view, which nothing on screen waits for.
     */
    viewLoading: boolean;
    /** The elements being read (#1398, CL3): of the bands of the block the
     *  viewport is in, the loading span nearest it — what the footer's loading
     *  line names; `undefined` while none is, or before the source's count. */
    reading: { from: number; to: number } | undefined;
    /** Whether the view the last narrowing drew stands in while a new one's
     *  first window is read (#1354): the footer's line says it is filtering. */
    replacing: boolean;
    /**
     * Whether the view a far key left stands in while the window it goes to is read (#1398, CL10) — Home or End past
     * a run: its rows where they were, retained, and the line saying that window is read (`reading`). So does the view
     * a source drew before it derived its rows another way, while the window under it is read again (#1599).
     */
    standing: boolean;
    /** The narrowing the rows belong to, as a live source names it (`query()`,
     *  #1354) — the stand-in's the last narrowing's until the new one's rows
     *  land (#1344): what the rows in view are reported under, so a reader of
     *  their cells reads none of another narrowing's. `undefined` for a source
     *  that names none. */
    narrowing: string | undefined;
    /** The resident windows whose read failed, ascending — one each, whatever
     *  blocks hold it (#811). */
    failures: readonly PlanWindowFailure[];
    /** Why the SOURCE could not be read — its `total()` threw. Chrome, never a
     *  canvas replacement (#811). */
    sourceError: string | undefined;
    /** The source's revision — the snapshot of its data these rows are read
     *  from — once it names one (#821). */
    revision: string | undefined;
    /** The snapshot of the data itself (#1199): the source's own `snapshot()`,
     *  or its revision when it names none. A revision that moved over the same
     *  data — windows read again, new rows composed into them — leaves it. */
    dataSnapshot: string | undefined;
}

/** No failed windows — one shared list, so an unfailed canvas's memos hold. */
const NO_FAILURES: readonly PlanWindowFailure[] = [];
/** A block that draws no window (#876). */
const NO_RUN: WindowRun = { from: 0, to: -1 };
const NO_ROWS: readonly PlanRowValue[] = [];
const NO_ORIGIN: ReadonlyMap<string, PlanRowOrigin> = new Map();
const NO_BLOCKS: readonly PlanPagedBlock[] = [];

/** The snapshot of a driver with no source (an inline canvas). */
export const IDLE_PAGING: PlanPagingSnapshot = {
    seq: 0, rows: NO_ROWS, origin: NO_ORIGIN, blocks: NO_BLOCKS,
    total: undefined, windowEntries: PLAN_PAGE_SIZE, resident: undefined, complete: true, loading: false, viewLoading: false, reading: undefined, replacing: false,
    standing: false, narrowing: undefined, failures: NO_FAILURES, sourceError: undefined, revision: undefined, dataSnapshot: undefined,
};

/** Where a row the body does not hold sits (#823): in one of its block's
 *  bands, this many px below the band's top — the ledger offset of the window
 *  it was last seen in. */
export interface PlanRowPlace {
    block: number;
    at: "head" | "tail";
    px: number;
}

/**
 * Where a view resting over rows not read rests (#1398) — over one of a
 * block's bands, or a failed window's: the source element under its top, and
 * how many px into that element's window it is, by the ledger's geometry. What
 * a remount opens at, and puts the view back on.
 */
export interface PlanUnreadPlace {
    /** The element under the view's top. */
    element: number;
    /** Px from the top of the element's window to the view's top. */
    px: number;
}

/** Options for {@link createPagingDriver}. */
export interface PagingDriverOptions {
    /** One block's rows from one landed window, as the heights need them — its
     *  skeleton, taken once per landing (#823) — with every block's rows that
     *  read served: the row its top rows nest under, its section's header, is
     *  among them, though the canvas holds it only once the first windows to
     *  land are drawn. */
    skeletonOf: (rows: readonly PlanRowValue[], read: readonly WindowRows[]) => WindowSkeleton;
    /** A skeleton's height under the CURRENT UI state — the body's own height
     *  arithmetic, so a band is exactly as tall as the rows it stands for. */
    heightOf: (sk: WindowSkeleton) => number;
    /** A skeleton's height AT REST — declared collapse, or what Collapse all or
     *  Expand all left standing (#1777), no charts expanded, no focus: what the
     *  ledger seeds its slot rate from, and seeds it from again as what stands
     *  moves ({@link PagingDriver.remeasure}). */
    restHeightOf: (sk: WindowSkeleton) => number;
    /** Residency policy (defaults to {@link DEFAULT_RESIDENCY}). */
    policy?: ResidencyOptions | undefined;
    /** Called once per settle that changed the snapshot. */
    onChange: () => void;
}

/** The driver's handle. */
export interface PagingDriver {
    /** The current snapshot — the same object until something changes. */
    getSnapshot(): PlanPagingSnapshot;
    /**
     * Drive a (new) source; `undefined` idles the driver (an inline canvas).
     *
     * @param source - The source
     * @param retainPrevious - Whether the rows standing stand in for a new result's until its first window lands
     * @param windowEntries - How many of its entries a window holds (#1714): the root's; {@link PLAN_PAGE_SIZE} left out.
     *   Another size than the windows held is a new result, as a new narrowing is
     */
    setSource(source: PlanPagedSourceValue | undefined, retainPrevious?: boolean, windowEntries?: number): void;
    /** Where the viewport is. Ignored while a jump is pending — the jump owns
     *  the viewport until its window settles (#812). */
    reportViewport(at: PlanViewport, scrolling: boolean): void;
    /** Jump to a source element (a seek result): pin its window in every
     *  block and move the demand there — a run extends to a near target and
     *  rebases on a far one (the step policy's `rebaseGap`), so the windows in
     *  between a far jump are never fetched. */
    jumpToElement(element: number): void;
    /**
     * Go to a source element the keyboard goes to — Home or End past a run (#1398, CL10): a jump, but while its window
     * is not in, the view drawn as the key came stands in (`standing`), its windows kept, until it lands; a clear
     * ({@link clearJump}) before then puts that view back.
     */
    standTo(element: number): void;
    /** Whether a far key's view stands in now ({@link standTo}). */
    standing(): boolean;
    /** Open at a source element — where a remounted canvas left off (#813).
     *  Like a jump, but the run STARTS there however near the resident one
     *  is: nothing between is fetched for a place the user is not going to
     *  scroll through. With a block, only that block opens there. */
    openAt(element: number, block?: number): void;
    /** Drop any pending jump pin — a cleared search has no target (#614) — or, while a far key's view stands in, put
     *  that view back as it was: every block where it was, nothing read again for it (#1398). */
    clearJump(): void;
    /**
     * The canvas committed `rendered`: it is on screen, and the canvas has
     * scrolled to a jump's target if it could. A jump whose window settled in
     * or before that snapshot hands the viewport back (#812).
     */
    committed(rendered: PlanPagingSnapshot): void;
    /**
     * Ask a failed window again — or, with none named, every failed window and
     * the source's own reads: has the source rearm what failed (its `refresh`),
     * then drops the failure records and reads again, a microtask on, once it
     * has (#811, #1398). A source with no `refresh` is read again at once.
     */
    retry(w?: number): void;
    /**
     * The stored entry the window standing at a source position read with the entry of an id (#1599) — the window
     * whose rows the canvas draws there, landed or standing in from before: what a gesture on a row the canvas shows
     * begins from, whatever revision its source has moved to since. `undefined` where the source's windows carry none.
     */
    entryOf(id: string, at: number): Uint8Array | undefined;
    /**
     * Whether the window at a source position has landed at the revision the driver reads at — its rows the source's
     * own now, never ones standing in from before (#1599): what a Save landed of an entry there is the window's to
     * draw from then on.
     */
    landedAt(at: number): boolean;
    /**
     * Whether the window at a source position is still held by the driver — landed at this revision, or in flight while
     * the previous revision's window stands in for it (#1847).
     */
    residentAt(at: number): boolean;
    /**
     * Make ahead the rows of some entries of a window the source holds, under the page's folds now, handing nothing on
     * (#1847, the source's `ahead`): nothing is read again and the snapshot does not move.
     *
     * @param w - The window
     * @param entries - The entries to make first, by their keys
     * @param rows - How many rows to make at most, past the first entry; 0 makes none, asking only what the source holds
     * @returns What the source holds of the window made under the folds now; `undefined` where it cannot say
     */
    ahead(w: number, entries: readonly string[], rows: number): PlanMadeAhead | undefined;
    /** Settle again with the current inputs. */
    refresh(): void;
    /**
     * Remeasure every window each block has seen from its skeleton and settle
     * (#823) when what the rows draw at changed (a collapse, the grain, a
     * chart toggle, an expand focus, the density). What they draw at rest may
     * have moved with it — Collapse all or Expand all left standing (#1777),
     * under which every window still to land arrives — so each block's rate is
     * seeded again from the window that seeded it, at its height at rest now.
     *
     * @param focus - Optional anchored group's block and window to keep
     *   resident and pinned until committed so bulk Collapse all / Expand all
     *   keeps the viewer's place (#1817)
     */
    remeasure(focus?: PlanRowOrigin): void;
    /** What a skeleton is taken with changed (the axis kind, which decides
     *  which rows are diagnostics): resident windows take theirs again. */
    reskeleton(): void;
    /** Where a visited row the body does not hold sits — in which block's
     *  band, and how far down it (#823: a link into an evicted window, or
     *  into a landed one past a window still in flight, #876). `undefined`
     *  for a row never seen, or one whose window is in its block's run. */
    placeOf(key: RowKey): PlanRowPlace | undefined;
    /**
     * Where a view whose top is `px` into a band of rows not read rests (#1398): one of a block's bands, or a failed
     * window's, as drawn — by the elements it stands for, never the run the driver has moved on to since. `undefined`
     * for a block the driver does not page, or before its ledger knows a window — or has a rate to read pixels by, a
     * window of the block landed: a band sized before then says nothing of which entry a place in it is.
     */
    unreadPlace(band: Pick<PlanBand, "block" | "from" | "to">, px: number): PlanUnreadPlace | undefined;
    /** Which block and window a row was last seen in, resident or evicted —
     *  what a request to bring it into view opens (#824). `undefined` for a
     *  row no window has shown. */
    seenAt(key: RowKey): PlanRowOrigin | undefined;
    /**
     * The depth on the canvas each of some rows was last seen at, resident or evicted — its window's skeleton's (#823):
     * what a number of open levels sets a parent whose window has left by (#1853). Each window's skeleton is walked
     * once, however many of its rows are asked.
     *
     * @param keys - The rows
     * @returns Each row's depth, by its key — none for a row no window of this result has shown
     */
    depthsSeen(keys: Iterable<RowKey>): Map<RowKey, number>;
    /**
     * How many levels the rows of every window seen are open down to, resident or evicted (#1853): one more than the
     * depth of the deepest row with rows under it that is open with every row above it open — a top-level row's depth
     * is 0 — by each window's skeleton (#823), as a band is as tall as the rows it stands for. What the level stepper
     * says is open where the windows that showed the deeper levels have left.
     *
     * @param folded - Whether a row with rows under it is folded as the canvas draws it now: its key, whether it
     *   declares a collapse, and its depth
     * @param shown - Whether the row a block's top rows nest under — its section's header, outside every window —
     *   shows them: it is open, and every row above it
     * @param drawn - Whether the canvas draws a row at all; left out, it draws every one. A row it does not draw
     *   opens no level, and is no row under another
     * @returns The number of open levels among them; 0 where no such row is open, or no window has been seen
     */
    openSeen(
        folded: (key: RowKey, declared: boolean, depth: number) => boolean, shown: (parent: RowKey) => boolean,
        drawn?: (key: RowKey) => boolean,
    ): number;
    /** Whether a jump is pending (its window pinned). */
    jumping(): boolean;
    /**
     * Keep loaded windows resident without trimming by row budget while `keep` is true (#1813) — used by the narrow
     * Groups tab so revealed groups stay in the list instead of being evicted as more load. Prefetch bounds (`behind`,
     * `ahead`) are unchanged; turning `keep` off settles immediately so normal `maxRows` eviction resumes.
     *
     * @param keep - Whether to retain loaded windows past `maxRows`
     */
    setKeepLoaded(keep: boolean): void;
    /** Stop listening to the source's channels until the next settle — a
     *  `refresh` subscribes afresh. State is kept. */
    disconnect(): void;
}

/** One line naming why a source read failed. */
function readFailure(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

/** What one read of the demanded windows returned. */
interface ReadOutcome {
    /** The source's own `total()` — never the ledgers' stand-in. */
    total: number | undefined;
    resident: { w: number; read: WindowRead }[];
    /** The demanded windows still on the wire. */
    inFlight: readonly number[];
    failed: { w: number; error: string }[];
    sourceError: string | undefined;
    /** The revision the windows were read at. */
    revision: string | undefined;
    /** The snapshot of the data they were read from (#1199). */
    dataSnapshot: string | undefined;
}

const NOTHING_READ: ReadOutcome = {
    total: undefined, resident: [], inFlight: [], failed: [], sourceError: undefined, revision: undefined, dataSnapshot: undefined,
};

/** One paged block's geometry (#823). */
interface Lane {
    ledger: WindowLedger;
    residency: Residency;
    /** The window the viewport was last in, within this block. */
    viewportWindow: number;
    /** The element the viewport was last centred on, within this block — what
     *  its run is anchored nearest (#876). */
    viewportAt: number;
    /** Which way the viewport travels through this block's windows, and the window it was in when the demand last
     *  moved (#1398, CL6): the demand reads ahead that way. */
    travel: WindowTravel;
    /** How far this block's demand reaches each way, in pixels (#1710): half the view's rows' height as the view last
     *  stood in it, so a screen of windows a row or a few each is all read. `0` where no report said: windows alone. */
    reachPx: number;
    /** The run the last settle drew (#876) — where its bands start and end. */
    run: WindowRun;
    /** Every window this block has seen: which read its skeleton was taken
     *  from (a re-read at a new revision takes it again), the skeleton, its
     *  height at rest and how many rows it holds. Never the rows themselves —
     *  an evicted window's rows must be free to go. */
    skeletons: Map<number, { read: number; sk: WindowSkeleton; restPx: number; rows: number }>;
}

/** Which read a window's rows came from — a number per rows array, held
 *  weakly, so a skeleton can tell a re-read without keeping the rows alive. */
const readIds = new WeakMap<WindowRows, number>();
let nextReadId = 0;

function readIdOf(rows: WindowRows): number {
    let id = readIds.get(rows);
    if (id === undefined) {
        nextReadId += 1;
        id = nextReadId;
        readIds.set(rows, id);
    }
    return id;
}

/** Where one paged block stood: what a far key's clear puts back (#1398). */
type LaneAt = Pick<Lane, "residency" | "viewportWindow" | "viewportAt" | "travel" | "run">;

/**
 * A far key's jump while its window is not in (#1398, CL10): the window it goes
 * to, the view drawn as the key came, where each block stood then and the block
 * the view was in, and the windows that view drew — kept in the cache while it
 * stands, so a clear draws it again at once.
 */
interface Standing {
    readonly w: number;
    readonly view: PlanPagingSnapshot;
    readonly lanes: ReadonlyMap<number, LaneAt>;
    readonly focusBlock: number;
    readonly keep: ReadonlySet<number>;
}

/** One part of the assembled rows — a fixed block's rows, or one window of a paged block's. */
interface Piece {
    b: number;
    w: number | undefined;
    rows: WindowRows;
}

function samePieces(a: readonly Piece[], b: readonly Piece[]): boolean {
    return a.length === b.length && a.every((x, i) => x.b === b[i]!.b && x.w === b[i]!.w && x.rows === b[i]!.rows);
}

function sameShape(a: readonly BlockShape[], b: readonly BlockShape[]): boolean {
    return a.length === b.length && a.every((x, i) => x.fixed === b[i]!.fixed && x.parent === b[i]!.parent && x.charts === b[i]!.charts);
}

function sameLoading(a: PlanBand["loading"], b: PlanBand["loading"]): boolean {
    if (a === undefined || b === undefined) return a === b;
    return a.from === b.from && a.to === b.to;
}

/**
 * Of a block's bands, the loading span nearest the element the viewport is
 * centred on (#1398): what the footer's loading line names.
 *
 * @param block - The block the viewport is in
 * @param at - The element it is centred on
 * @returns The span; `undefined` when neither band is loading
 */
function readingOf(block: PlanPagedBlock | undefined, at: number): PlanBand["loading"] {
    const head = block?.head?.loading;
    const tail = block?.tail?.loading;
    if (head === undefined || tail === undefined) return head ?? tail;
    const distance = (span: { from: number; to: number }) => (at < span.from ? span.from - at : at > span.to ? at - span.to : 0);
    return distance(tail) <= distance(head) ? tail : head;
}

function sameBand(a: PlanBand | undefined, b: PlanBand | undefined): boolean {
    if (a === undefined || b === undefined) return a === b;
    return a.block === b.block && a.at === b.at && a.from === b.from && a.to === b.to && a.px === b.px
        && sameLoading(a.loading, b.loading);
}

function sameFailures(a: readonly PlanWindowFailure[], b: readonly PlanWindowFailure[]): boolean {
    return a.length === b.length && a.every((f, i) => {
        const g = b[i]!;
        return f.block === g.block && f.w === g.w && f.from === g.from && f.to === g.to && f.px === g.px && f.error === g.error;
    });
}

function sameResident(a: PlanResidentSpan | undefined, b: PlanResidentSpan | undefined): boolean {
    if (a === undefined || b === undefined) return a === b;
    return a.from === b.from && a.to === b.to && a.elements === b.elements;
}

function sameBlock(a: PlanPagedBlock, b: PlanPagedBlock): boolean {
    return a.index === b.index && a.fixed === b.fixed && a.parent === b.parent && a.charts === b.charts && a.head === b.head
        && a.tail === b.tail && a.failures === b.failures && a.resident === b.resident;
}

/**
 * Create a paging driver.
 *
 * @param options - See {@link PagingDriverOptions}
 * @returns The driver
 */
export function createPagingDriver(options: PagingDriverOptions): PagingDriver {
    const policy = options.policy ?? DEFAULT_RESIDENCY;

    let source: PlanPagedSourceValue | undefined;
    // Read-once cache of DERIVED rows, keyed by the source that derived them.
    // The id alone cannot key it: the derived `page` wraps the series
    // pipeline, and a series whose closures changed derives different rows
    // from the same windows under the same id (#809). So the cache belongs to
    // the source that filled it and is dropped when the next one is not
    // equivalent — the resident windows re-read (the runtime still holds their
    // raw pages), while the ledgers keep their measured heights, so nothing
    // jumps. The failure record (#811) belongs to the same source, and so do
    // the revision its windows were read at and the previous revision's
    // windows, each standing in until this revision's copy lands (#821).
    let filledBy: PlanPagedSourceValue | undefined;
    const store = new WindowStore<WindowRead>();
    // The snapshot of the data the last read was of (#1199), kept through a read that failed.
    let dataSnapshot: string | undefined;
    // The narrowing a live source's windows belong to (#1354): a new one is a new result.
    let narrowing: string | undefined;
    // The source's element count as the ledgers know it, and the revision it
    // was learned (or last confirmed) under.
    let total = 0;
    let totalRevision: string | undefined;
    // How many of the source's entries a window holds (#1714): the root's, handed with its source.
    let windowEntries = PLAN_PAGE_SIZE;
    // The blocks' shape — from the first window to land (#823). Until then the
    // canvas is one paged block, whose demand reads that first window.
    let shape: readonly BlockShape[] | undefined;
    // Each fixed block's rows — every window of a revision serves them alike,
    // so the first that did is theirs — and the revision they were read at.
    let fixedRows = new Map<number, WindowRows>();
    let fixedAt: string | undefined;
    // Each paged block's geometry, by its place in the layout.
    let lanes = new Map<number, Lane>([[0, newLane()]]);
    /** The lane kept while a window draws no paged block: no block's index. */
    const STANDBY_LANE = -1;
    // Where every row a block has seen sits: its block and window (#823).
    const located = new Map<RowKey, PlanRowOrigin>();
    // The block the viewport was last reported in — what the transport counts.
    let focusBlock = 0;
    let isScrolling = false;
    // While true, skip maxRows trimming so revealed group windows stay resident on the narrow Groups tab (#1813).
    let keepLoaded = false;
    // The windows the view last said it shows (#1398): what `viewLoading` follows; none said, any window in flight.
    let viewShows: readonly number[] | undefined;
    let last: ReadOutcome = NOTHING_READ;
    let snapshot: PlanPagingSnapshot = IDLE_PAGING;
    // A different narrowing has different positions. Keep the previous view as
    // one bounded stand-in until the replacement's first window or error lands.
    let transition: PlanPagingSnapshot | undefined;
    // A far key's jump whose window is not in: the view it left stands in until it is (#1398, CL10).
    let standing: Standing | undefined;
    // The view the last source drew, standing in while the same source — its id the same, its page deriving the rows
    // another way (#809) — reads the window under the view again (#1599).
    let rederiving: PlanPagingSnapshot | undefined;
    let assembled: { pieces: readonly Piece[]; rows: readonly PlanRowValue[]; origin: ReadonlyMap<string, PlanRowOrigin> } =
        { pieces: [], rows: NO_ROWS, origin: NO_ORIGIN };
    let settling = false;
    let pending = false;
    let spinWarned = false;
    // The last publish's number, and the jump's progress: its pinned window
    // has settled, in the publish numbered `settledSeq` (the canvas has not
    // necessarily shown it yet).
    let published = 0;
    let pinsSettled = false;
    let settledSeq: number | undefined;

    // A landing fires the channel the in-flight window's read registered.
    const tracked = createTrackedRead(() => settle());

    function newLane(from?: Lane): Lane {
        return {
            ledger: createLedger(total, windowEntries),
            residency: from?.residency ?? NO_RESIDENCY,
            viewportWindow: from?.viewportWindow ?? 0,
            viewportAt: from?.viewportAt ?? 0,
            travel: from?.travel ?? { at: 0, way: 1 },
            reachPx: from?.reachPx ?? 0,
            run: from?.run ?? NO_RUN,
            skeletons: new Map(),
        };
    }

    /** Every window that is IN after the last read — landed (or standing in
     *  from the previous revision, #821), or failed (#811). */
    function windowsIn(): Set<number> {
        const out = new Set<number>();
        for (const r of last.resident) out.add(r.w);
        for (const f of last.failed) out.add(f.w);
        return out;
    }

    /** Every window some block demands, ascending. */
    function wantedWindows(): number[] {
        const wanted = new Set<number>();
        for (const lane of lanes.values()) for (const w of residentWindows(lane.residency)) wanted.add(w);
        return [...wanted].sort((a, b) => a - b);
    }

    /** Every pinned window. */
    function pinnedWindows(): number[] {
        const out = new Set<number>();
        for (const lane of lanes.values()) for (const w of lane.residency.pins) out.add(w);
        return [...out];
    }

    /** What the cache keeps when the demand moves: every window some block demands, and, while a far key's view
     *  stands in, the windows it drew (#1398). */
    function keptWindows(): Set<number> {
        const keep = new Set(wantedWindows());
        if (standing !== undefined) for (const w of standing.keep) keep.add(w);
        return keep;
    }

    /** Whether a window is in for the view: landed at this revision or standing in from the last, or failed. */
    function windowIn(w: number): boolean {
        return store.windows.has(w) || store.stale?.has(w) === true || store.failures.has(w);
    }

    /** A far key's view put back as it was (#1398): every block where it stood, the jump's pin gone, and read again —
     *  from the cache, which kept what it drew. */
    function standDown(): void {
        const s = standing;
        if (s === undefined) return;
        standing = undefined;
        for (const [b, lane] of lanes) {
            const was = s.lanes.get(b);
            if (was === undefined) continue;
            lane.residency = unpinAll(was.residency);
            lane.viewportWindow = was.viewportWindow;
            lane.viewportAt = was.viewportAt;
            lane.travel = was.travel;
            lane.run = was.run;
        }
        focusBlock = s.focusBlock;
        pinsSettled = false;
        settledSeq = undefined;
        settle();
    }

    /** Drop every window the cache holds, and what came with them: a source's
     *  rows that another source, or another narrowing, does not serve. */
    function dropWindows(): void {
        store.drop();
        // Its series may lay the blocks out otherwise, and its fixed rows
        // may differ: both come with its first window again.
        fixedRows = new Map();
        fixedAt = undefined;
    }

    /** A new result of the same record (#1344, #1354): the view the last one drew
     *  stands in, whole, until the new one's first window lands; its geometry
     *  starts at zero, so no offset of the old result drives its requests. */
    function startResult(): void {
        // What stands in is the view drawn last, whoever drew it: a far key's stand-in gives way to the new result's.
        transition = standing !== undefined ? standing.view : rederiving !== undefined ? rederiving : snapshot.rows.length > 0 ? snapshot : transition;
        standing = undefined;
        rederiving = undefined;
        total = 0;
        totalRevision = undefined;
        shape = undefined;
        lanes = new Map([[0, newLane()]]);
        located.clear();
        focusBlock = 0;
        isScrolling = false;
        viewShows = undefined;
        unpinEvery();
    }

    function readOnce(src: PlanPagedSourceValue): ReadOutcome {
        // How the source handed stands to the one that filled the windows held: the one rule every driver asks (#1599).
        const change = sourceChange(filledBy, src, pagedSourceEquivalent);
        if (change !== "same") {
            // The same source, deriving its rows another way (#809): the view it drew stands in until the window under
            // the view is read again (#1599) — at rest, in this settle; else for as long as that read is on its way.
            if (change === "reread" && rederiving === undefined && transition === undefined && standing === undefined && snapshot.rows.length > 0) rederiving = snapshot;
            filledBy = src;
            dropWindows();
            narrowing = undefined;
        }
        const out = tracked.run((): ReadOutcome => {
            let sourceError: string | undefined;
            // A live source's narrowing first (#1354): its channel re-fires this
            // read when a choice moves it, and a new one is a new result.
            if (src.query !== undefined) {
                try {
                    const q = src.query();
                    if (narrowing !== undefined && !sameNarrowing(q, narrowing)) {
                        startResult();
                        dropWindows();
                    }
                    narrowing = q;
                } catch (err) {
                    console.error("[Plan] paged source narrowing failed:", err);
                    sourceError = readFailure(err);
                }
            }
            const wanted = wantedWindows();
            // The snapshot next: every window below is read at it, and its
            // channel re-fires this read when it moves. A source that cannot
            // say which snapshot it serves has failed as a whole (#811) — its
            // windows then say so each, where their rows would be. A `paged`
            // source names none.
            let current = store.revision;
            try {
                const r = src.revision?.();
                current = r?.type === "some" ? r.value : undefined;
            } catch (err) {
                console.error("[Plan] paged source revision failed:", err);
                sourceError ??= readFailure(err);
            }
            // A new revision is read afresh, the windows held standing in until each lands (#821) — and those a far key's
            // standing view drew for as long as it stands, so a clear draws it back from them (#1398, CL10).
            store.at(current, standing?.keep);
            // The snapshot of the data: the source's own when it names it apart from its revision (#1199), else its
            // revision — with a live source's narrowing, whose rows a key search's answer names (#1354).
            let data = current;
            if (sourceError === undefined) {
                try {
                    const own = src.snapshot !== undefined ? src.snapshot() : snapshotOf(src);
                    data = own !== undefined && own.type === "some" ? own.value : undefined;
                } catch (err) {
                    console.error("[Plan] paged source snapshot failed:", err);
                    sourceError = readFailure(err);
                }
            }
            if (sourceError === undefined) dataSnapshot = data;
            // What the cache holds of the source's windows, said before they are read (#1712): a source that keeps what
            // it made for each keeps those, however many, and lets go of every window that has left them.
            src.retain?.([...keptWindows()].map((w) => BigInt(w * windowEntries)));
            let t: number | undefined;
            try {
                const read = src.total();
                if (read.type === "some") t = Number(read.value);
            } catch (err) {
                console.error("[Plan] paged source total failed:", err);
                sourceError ??= readFailure(err);
            }
            // Once every demanded window reads at the new revision, the old snapshot has nothing left to stand in for — but
            // the windows a far key's standing view drew, while it stands (#1398, CL10).
            const result = store.read(planWindowReader(src), wanted, windowEntries, standing?.keep);
            return {
                total: t, resident: result.resident, inFlight: result.inFlight, failed: result.failed, sourceError,
                revision: current, dataSnapshot,
            };
        });
        // The read catches every window's own failure, so a run that still
        // threw is the source's failure too — chrome, like a throwing `total()`.
        return out.ok ? out.value : { ...NOTHING_READ, sourceError: readFailure(out.error), revision: store.revision, dataSnapshot };
    }

    /** Lay the canvas out by the blocks a window says it has (#823): each
     *  paged block keeps its geometry where it still is one, and a new one
     *  starts where the demand already is. */
    function adopt(next: readonly BlockShape[]): void {
        const template = lanes.values().next().value;
        const nextLanes = new Map<number, Lane>();
        next.forEach((s, b) => {
            if (s.fixed) return;
            nextLanes.set(b, lanes.get(b) ?? newLane(template));
        });
        // A window drawing no paged block — every series a pick shows switched off — keeps one lane apart, reading the
        // windows the blocks read: a revision that brings blocks back is read, its shape adopted, its lanes from these.
        if (nextLanes.size === 0) nextLanes.set(STANDBY_LANE, template ?? newLane());
        lanes = nextLanes;
        shape = next;
        fixedRows = new Map();
        fixedAt = undefined;
        if (!lanes.has(focusBlock)) focusBlock = lanes.keys().next().value ?? 0;
    }

    /** Teach one block what one landed window of it draws at now. */
    function observe(b: number, lane: Lane, w: number, landed: WindowRead): void {
        const rows = landed.blocks[b] ?? NO_ROWS;
        const read = readIdOf(rows);
        let held = lane.skeletons.get(w);
        if (held === undefined || held.read !== read) {
            const sk = options.skeletonOf(rows, landed.blocks);
            held = { read, sk, restPx: options.restHeightOf(sk), rows: rows.length };
            lane.skeletons.set(w, held);
            for (const key of sk.keys) located.set(key, { block: b, w });
        }
        lane.ledger = observeWindow(lane.ledger, w, { px: options.heightOf(held.sk), rows: held.rows, restPx: held.restPx });
    }

    /** Apply one read: returns whether the DEMAND moved (another read is due). */
    function apply(out: ReadOutcome): boolean {
        let moved = false;
        // ── The source's size defines the geometry ────────────────────────
        if (out.total !== undefined && out.total !== total) {
            // Same id and revision ⇒ same rows is the source contract, so a
            // total that MOVES under one revision has violated it. The geometry
            // rebuilds either way — and the read-once cache must go with it, or
            // the canvas silently serves the OLD rows against the new geometry
            // (#614). A total that moved WITH the revision is the content
            // changing (#821): the new snapshot's rows are what the cache
            // holds, and the viewport keeps its window.
            if (total > 0 && totalRevision === out.revision) {
                console.warn(`[Plan] paged source ${source !== undefined ? `"${source.id}" ` : ""}changed total() ${total} → ${out.total} under one id and revision — same id and revision must serve same rows; dropping cached windows.`);
                store.windows = new Map();
                store.stale = undefined;
                store.failures = new Map();
            }
            total = out.total;
            totalRevision = out.revision;
            for (const lane of lanes.values()) {
                lane.ledger = createLedger(total, windowEntries);
                lane.residency = NO_RESIDENCY;
                lane.skeletons.clear();
            }
            located.clear();
            // The geometry a far key's view was drawn in is gone with it: the source's own view is drawn from here.
            standing = undefined;
            rederiving = undefined;
            return true;
        }
        // The same total at this revision: the geometry holds for it.
        if (out.total !== undefined) totalRevision = out.revision;
        // ── The blocks come with the first window to land (#823) ──────────
        const first = out.resident[0];
        if (first !== undefined && (shape === undefined || !sameShape(shape, first.read.shape))) {
            adopt(first.read.shape);
            moved = true;
        }
        // ── A fixed block's rows are its revision's (#821, #1192) ─────────
        // A window read at this revision (the cache holds only this one's)
        // brings them; until one lands, the previous revision's stand in.
        const fresh = out.resident.find((r) => store.windows.get(r.w) === r.read);
        if (fresh !== undefined && fixedAt !== out.revision) {
            fixedRows = new Map();
            fixedAt = out.revision;
            fresh.read.shape.forEach((s, b) => {
                if (s.fixed) fixedRows.set(b, fresh.read.blocks[b] ?? NO_ROWS);
            });
        }
        // ── Landed windows teach each paged block's ledger ────────────────
        for (const { w, read } of out.resident) {
            read.shape.forEach((s, b) => {
                if (s.fixed && !fixedRows.has(b)) fixedRows.set(b, read.blocks[b] ?? NO_ROWS);
            });
            for (const [b, lane] of lanes) observe(b, lane, w, read);
        }
        // ── A pin protects the jump target until it SETTLES ───────────────
        // It lands, or its read fails (#811) — and the canvas commits that
        // (`committed`), when the pin drops. Left in place it would keep one
        // window trim-exempt for the session (#614) and, since a pending jump
        // owns the viewport (#812), a target that failed would freeze the
        // demand where it was.
        const pins = pinnedWindows();
        if (pins.length > 0 && !pinsSettled) {
            const settled = new Set(out.resident.map((r) => r.w));
            for (const f of out.failed) settled.add(f.w);
            if (pins.every((w) => settled.has(w))) pinsSettled = true;
        }
        // ── Demand follows the viewport, block by block, at idle only ─────
        let demanded = false;
        for (const lane of lanes.values()) {
            // Bootstrap (`firstWindow`): window 0 is demanded before the ledger knows a window, and the total arrives with
            // it; a source that never reports a total simply has no bands and no extent beyond what is resident. Else
            // read ahead the way the viewport travels, at rest (#1398, CL6).
            let next = lane.residency;
            if (lane.ledger.windows === 0) next = firstWindow(lane.residency);
            else if (!isScrolling) {
                // The demand reaches as far as the view is tall where a report said so (#1710), and the policy's own reach else.
                // While keeping revealed group windows resident (#1813), skip maxRows eviction without changing prefetch reach.
                let reaching = lane.reachPx > (policy.reachPx ?? 0) ? { ...policy, reachPx: lane.reachPx } : policy;
                if (keepLoaded) reaching = { ...reaching, maxRows: Infinity };
                const step = advanceAtRest(lane.residency, lane.ledger, lane.viewportWindow, reaching, lane.travel);
                lane.travel = step.travel;
                next = step.residency;
            }
            if (next !== lane.residency) {
                lane.residency = next;
                demanded = true;
            }
        }
        if (demanded) {
            // Whatever left every block's residency leaves the cache with it —
            // the half of eviction that actually frees memory. A failure
            // record leaves too: a window demanded again later is asked afresh.
            // What a far key's standing view drew stays while it stands (#1398).
            store.prune(keptWindows());
        }
        return moved || demanded;
    }

    /** The rows, block after block, and where each paged one came from —
     *  each paged block's run's landed windows (#876) — rebuilt only when what
     *  they are made of moved. */
    function assemble(landed: ReadonlyMap<number, WindowRead>): void {
        const pieces: Piece[] = [];
        const count = shape?.length ?? 1;
        for (let b = 0; b < count; b++) {
            if (shape?.[b]?.fixed === true) {
                const rows = fixedRows.get(b);
                if (rows !== undefined) pieces.push({ b, w: undefined, rows });
                continue;
            }
            const lane = lanes.get(b);
            if (lane === undefined) continue;
            for (let w = lane.run.from; w <= lane.run.to; w++) {
                const read = landed.get(w);
                if (read !== undefined) pieces.push({ b, w, rows: read.blocks[b] ?? NO_ROWS });
            }
        }
        if (samePieces(assembled.pieces, pieces)) return;
        const all: PlanRowValue[] = [];
        for (const p of pieces) appendAll(all, p.rows);
        // Each window was keyed on its own; a later block repeating an
        // earlier one's id is keyed here, as it would be inline.
        const rows = keyAcrossBlocks(all);
        const origin = new Map<string, PlanRowOrigin>();
        let i = 0;
        for (const p of pieces) {
            for (let k = 0; k < p.rows.length; k++, i++) {
                if (p.w !== undefined) origin.set(rows[i]!.key, { block: p.b, w: p.w });
            }
        }
        assembled = { pieces, rows, origin };
    }

    /**
     * Moves the demand of the block a viewport report names to where the view
     * stands in it: a row's window, a failed window, or the place in a band
     * its pixels map to through the ledger the band was sized from
     * (`elementInBand`, #612) — whatever the resident rows in between rendered
     * at, a far drag rebases; without pixels, the element just outside the run
     * on that side. A band report that names no element — its pixels left
     * unread before a window of the block has landed — leaves the view standing
     * where it stood in the block. A fixed block's row names no window: its
     * demand stays.
     * Where the report says how tall the view's rows are, the block's demand
     * reaches half that each way (#1710): the view's center stands half a view
     * from either end of it, and a block beside the center's, from its edge
     * nearest the center, less than half a view, or the center would be in it.
     *
     * @param at - Where the view stands in the block
     * @param viewPx - How tall the view's rows are, in pixels; `undefined` keeps the block's reach
     * @returns The block whose demand moved; `undefined` for none
     */
    function aim(at: PlanViewportAt, viewPx: number | undefined): number | undefined {
        let lane: Lane | undefined;
        let block: number;
        if (at.kind === "row") {
            const o = snapshot.origin.get(at.key);
            lane = o !== undefined ? lanes.get(o.block) : undefined;
            if (o === undefined || lane === undefined) return undefined;
            lane.viewportWindow = o.w;
            lane.viewportAt = o.w * windowEntries;
            block = o.block;
        } else {
            lane = lanes.get(at.block);
            if (lane === undefined) return undefined;
            const element = at.kind === "window" ? at.w * windowEntries : elementInBand(lane.ledger, lane.run, at.at, at.px, windowEntries);
            if (element !== undefined) {
                lane.viewportAt = element;
                lane.viewportWindow = Math.floor(element / windowEntries);
            }
            block = at.block;
        }
        if (viewPx !== undefined) lane.reachPx = viewPx / 2;
        return block;
    }

    /** Which elements of a block's windows `fromW` to `toW` are loading
     *  (#1082) — those of the windows its residency demands that are still
     *  on the wire — as one span, from the first such window's first
     *  element to the last one's last; `undefined` when none is. */
    function loadingIn(lane: Lane, inFlight: ReadonlySet<number>, fromW: number, toW: number, known: number): PlanBand["loading"] {
        let lo: number | undefined;
        let hi: number | undefined;
        for (let w = Math.max(fromW, lane.residency.lo); w <= Math.min(toW, lane.residency.hi); w++) {
            if (!inFlight.has(w)) continue;
            lo ??= w;
            hi = w;
        }
        if (lo === undefined || hi === undefined) return undefined;
        return { from: lo * windowEntries, to: Math.min(known, (hi + 1) * windowEntries) - 1 };
    }

    /** One paged block as the canvas draws it — its run between its bands
     *  (#876) — reusing the previous object's parts that did not move. */
    function blockOf(
        b: number, lane: Lane, known: number | undefined, landedWindows: ReadonlySet<number>, inFlight: ReadonlySet<number>,
        prev: PlanPagedBlock | undefined,
    ): PlanPagedBlock {
        const { ledger, residency, run } = lane;
        let head: PlanBand | undefined;
        let tail: PlanBand | undefined;
        if (known !== undefined) {
            // The bands follow the run, not the residency (`bandsAround`): a window still in flight, and every window
            // past it, are theirs until it lands. Each says which of its windows are loading — only those (#1082).
            const spans = bandsAround(ledger, residency, run, windowEntries, known);
            head = spans.head === undefined ? undefined
                : { block: b, at: "head", ...spans.head, loading: loadingIn(lane, inFlight, 0, run.from - 1, known) };
            tail = spans.tail === undefined ? undefined
                : { block: b, at: "tail", ...spans.tail, loading: loadingIn(lane, inFlight, run.to + 1, ledger.windows - 1, known) };
        }
        // Each failed window in the run as its band (#811, `failedSpan`): at its ledger slot, floored so the reason and the
        // Retry stay legible — a short last window, or a window 0 that failed before any landing taught the ledger a
        // geometry.
        const inRun = last.failed.filter((f) => f.w >= run.from && f.w <= run.to);
        const failed: PlanWindowFailure[] = inRun.map(({ w, error }) => (
            { block: b, w, ...failedSpan(ledger, w, known, windowEntries, FAILED_BAND_MIN_PX), error }
        ));
        let resident: PlanResidentSpan | undefined;
        const mine: number[] = [];
        for (let w = run.from; w <= run.to; w++) if (landedWindows.has(w)) mine.push(w);
        if (mine.length > 0 && known !== undefined) {
            // The SPAN of what landed — not of what was demanded.
            const lo = minOf(mine);
            const hi = maxOf(mine);
            let elements = 0;
            for (const w of mine) elements += elementsIn({ pageSize: windowEntries, total: known }, w);
            resident = { from: lo * windowEntries, to: Math.min(known, (hi + 1) * windowEntries), elements };
        }
        const next: PlanPagedBlock = {
            index: b,
            fixed: false,
            parent: shape?.[b]?.parent,
            charts: shape?.[b]?.charts,
            head: prev !== undefined && sameBand(prev.head, head) ? prev.head : head,
            tail: prev !== undefined && sameBand(prev.tail, tail) ? prev.tail : tail,
            failures: failed.length === 0 ? NO_FAILURES
                : prev !== undefined && sameFailures(prev.failures, failed) ? prev.failures : failed,
            resident: prev !== undefined && sameResident(prev.resident, resident) ? prev.resident : resident,
        };
        return prev !== undefined && sameBlock(prev, next) ? prev : next;
    }

    /** The snapshot for the last read — reusing every part that did not move. */
    function publish(): void {
        if (transition !== undefined) {
            // The new result's view opens on its first window, or on a jump's target: until that lands — whatever
            // windows read ahead beside it land first (#1344) — the last view stands in, unless the result is empty or a
            // read failed.
            const opensAt = pinnedWindows();
            const opened = opensAt.length > 0 ? opensAt.some((w) => store.windows.has(w)) : store.windows.has(0);
            if (!opened && last.total !== 0 && last.failed.length === 0 && last.sourceError === undefined) {
                if (!snapshot.loading || snapshot.rows !== transition.rows) {
                    snapshot = { ...transition, seq: ++published, loading: true, viewLoading: true, complete: false, reading: undefined, replacing: true };
                    options.onChange();
                }
                return;
            }
            transition = undefined;
        }
        if (rederiving !== undefined) {
            // Read again, then draw (#1599): until the window under the view — a jump's target, where one is pinned — is
            // in for the source as it derives its rows now, or the source has said it cannot be read, the view the last
            // one drew stands in, whole and retained, the line saying that window is read.
            const w = pinnedWindows()[0] ?? lanes.get(focusBlock)?.viewportWindow ?? 0;
            if (!windowIn(w) && last.sourceError === undefined && last.total !== 0) {
                const known = last.total ?? (total > 0 ? total : undefined);
                const end = (w + 1) * windowEntries;
                const reading = { from: w * windowEntries, to: (known === undefined ? end : Math.min(known, end)) - 1 };
                if (!snapshot.standing || snapshot.rows !== rederiving.rows || !sameLoading(snapshot.reading, reading)) {
                    snapshot = { ...rederiving, seq: ++published, loading: true, viewLoading: true, reading, replacing: false, standing: true };
                    options.onChange();
                }
                return;
            }
            rederiving = undefined;
        }
        if (standing !== undefined) {
            // Fetch, then move (#1398, CL10): until the far key's window is in — landed, standing in from the last
            // revision, or failed — or the source has said it cannot be read, the view the key left stands in, whole,
            // the line saying the window it goes to is read.
            const s = standing;
            if (!windowIn(s.w) && last.sourceError === undefined && last.total !== 0) {
                const known = last.total ?? (total > 0 ? total : undefined);
                const end = (s.w + 1) * windowEntries;
                const reading = { from: s.w * windowEntries, to: (known === undefined ? end : Math.min(known, end)) - 1 };
                if (!snapshot.standing || snapshot.rows !== s.view.rows || !sameLoading(snapshot.reading, reading)) {
                    snapshot = { ...s.view, seq: ++published, loading: true, viewLoading: true, reading, replacing: false, standing: true };
                    options.onChange();
                }
                return;
            }
            // In: the jump's own view is drawn now, and what the stand-in drew leaves the cache with it.
            standing = undefined;
            store.prune(keptWindows());
        }
        const prev = snapshot;
        const landed = new Map(last.resident.map((r) => [r.w, r.read]));
        // What each paged block draws, from what is in now (#876, `runAround`): the stretch of its resident windows that
        // are in around the one nearest the element its viewport is centred on.
        const isIn = windowsIn();
        const inNow = (w: number) => isIn.has(w);
        for (const lane of lanes.values()) lane.run = runAround(lane.residency, inNow, lane.viewportAt, windowEntries);
        assemble(landed);
        // Between two revisions the source knows no total until the new one's
        // first window lands; the geometry stands meanwhile, so the bands and
        // the scroll extent do not collapse under the reader (#821).
        const known = last.total ?? (store.stale !== undefined && total > 0 ? total : undefined);
        const landedWindows = new Set(landed.keys());
        const inFlight = new Set(last.inFlight);
        const count = shape?.length ?? 1;
        const blocks: PlanPagedBlock[] = [];
        for (let b = 0; b < count; b++) {
            const before = prev.blocks[b];
            const lane = lanes.get(b);
            if (shape?.[b]?.fixed === true || lane === undefined) {
                const fixed: PlanPagedBlock = {
                    index: b, fixed: true, parent: shape?.[b]?.parent, charts: undefined,
                    head: undefined, tail: undefined, failures: NO_FAILURES, resident: undefined,
                };
                blocks.push(before !== undefined && sameBlock(before, fixed) ? before : fixed);
                continue;
            }
            blocks.push(blockOf(b, lane, known, landedWindows, inFlight, before));
        }
        const sameBlocks = blocks.length === prev.blocks.length && blocks.every((x, i) => x === prev.blocks[i]);
        const paged = blocks.filter((x) => !x.fixed);
        const focus = blocks[focusBlock]?.fixed === false ? blocks[focusBlock] : paged[0];
        const complete = known !== undefined && paged.every((x) =>
            x.head === undefined && x.tail === undefined && x.failures.length === 0
            && x.resident !== undefined && x.resident.elements >= known);
        // Every failed window once, whichever blocks hold it.
        const failures: PlanWindowFailure[] = [];
        const seen = new Set<number>();
        for (const x of paged) {
            for (const f of x.failures) {
                if (seen.has(f.w)) continue;
                seen.add(f.w);
                failures.push(f);
            }
        }
        failures.sort((a, b) => a.w - b.w);
        const reading = readingOf(focus, (focus === undefined ? undefined : lanes.get(focus.index)?.viewportAt) ?? 0);
        // What the view waits for (#1398): a window in flight it shows — one the range showed, the window under the
        // view, a jump's target — never one read ahead of it; with nothing said of what it shows, any. And the window
        // under the view that is neither in nor asked yet: the view on its way over rows not read, or resting there
        // before it has shown the intent their read waits for (CL6), waits for them from the moment it shows them — the
        // line's reveal clock runs from then, never from their read.
        const focusLane = focus === undefined ? undefined : lanes.get(focus.index);
        const under = focusLane?.viewportWindow;
        const pins = pinnedWindows();
        const awaiting = viewShows !== undefined && focusLane !== undefined && under !== undefined && under < focusLane.ledger.windows
            && last.sourceError === undefined && !windowIn(under) && !last.inFlight.includes(under);
        const viewLoading = viewShows === undefined ? last.inFlight.length > 0
            : awaiting || last.inFlight.some((w) => viewShows!.includes(w) || w === under || pins.includes(w));
        const next: PlanPagingSnapshot = {
            seq: prev.seq,
            rows: assembled.rows,
            origin: assembled.origin,
            blocks: sameBlocks ? prev.blocks : blocks,
            total: known,
            windowEntries,
            resident: sameResident(prev.resident, focus?.resident) ? prev.resident : focus?.resident,
            complete,
            loading: last.inFlight.length > 0,
            viewLoading,
            reading: sameLoading(prev.reading, reading) ? prev.reading : reading,
            replacing: false,
            standing: false,
            narrowing,
            failures: failures.length === 0 ? NO_FAILURES
                : sameFailures(prev.failures, failures) ? prev.failures : failures,
            sourceError: last.sourceError,
            revision: last.revision,
            dataSnapshot: last.dataSnapshot,
        };
        const changed = next.rows !== prev.rows || next.origin !== prev.origin || next.blocks !== prev.blocks
            || next.total !== prev.total || next.windowEntries !== prev.windowEntries || next.resident !== prev.resident || next.complete !== prev.complete
            || next.loading !== prev.loading || next.viewLoading !== prev.viewLoading || next.reading !== prev.reading
            || next.replacing !== prev.replacing || next.standing !== prev.standing || next.narrowing !== prev.narrowing
            || next.failures !== prev.failures || next.sourceError !== prev.sourceError
            || next.revision !== prev.revision || next.dataSnapshot !== prev.dataSnapshot;
        if (!changed) return;
        published += 1;
        snapshot = { ...next, seq: published };
        options.onChange();
    }

    /** The window an element sits in. A target past the end (an anchor saved
     *  against a longer source) is the last window — pinned beyond it, a jump
     *  would never settle. */
    function windowOf(element: number): number {
        const w = Math.floor(Math.max(0, element) / windowEntries);
        const windows = Math.ceil(total / windowEntries);
        return windows > 0 ? Math.min(w, windows - 1) : w;
    }

    /** Move the demand to window `w` and pin it until it lands and is shown;
     *  `rebase` starts the run there however near the old one was. Every
     *  block moves, or only `block`. A far key's jump (`stand`) that takes the
     *  rows drawn off a block's run — its demand rebases there — leaves the
     *  view drawn now standing in until its window is in (#1398): the first
     *  such view, however often the keys go again meanwhile. Any other jump
     *  takes its place. */
    function jump(w: number, rebase: boolean, only?: number, stand = false): void {
        const leaves = (): boolean => [...lanes].some(([b, lane]) => {
            if ((only !== undefined && b !== only) || lane.run.to < lane.run.from) return false;
            const jumpPolicy = keepLoaded ? { ...policy, maxRows: Infinity } : policy;
            const next = advanceAtRest(pinTarget(lane.residency, w, rebase), lane.ledger, w, jumpPolicy, lane.travel).residency;
            return next.hi < lane.run.from || next.lo > lane.run.to;
        });
        if (stand && standing !== undefined) standing = { ...standing, w };
        else if (stand && transition === undefined && snapshot.rows.length > 0 && leaves()) {
            const at = new Map<number, LaneAt>();
            for (const [b, lane] of lanes) {
                at.set(b, { residency: lane.residency, viewportWindow: lane.viewportWindow, viewportAt: lane.viewportAt, travel: lane.travel, run: lane.run });
            }
            standing = { w, view: snapshot, lanes: at, focusBlock, keep: new Set(wantedWindows()) };
        } else {
            standing = undefined;
        }
        isScrolling = false;
        // A block the canvas does not page (yet) — its shape still to land —
        // moves them all.
        const block = only !== undefined && lanes.has(only) ? only : undefined;
        for (const [b, lane] of lanes) {
            // One jump at a time: every other pin goes.
            if (block !== undefined && b !== block) {
                lane.residency = unpinAll(lane.residency);
                continue;
            }
            lane.viewportWindow = w;
            lane.viewportAt = w * windowEntries;
            // Pin it so no trim can drop the destination before it lands (`pinTarget`).
            lane.residency = pinTarget(lane.residency, w, rebase);
        }
        if (block !== undefined) focusBlock = block;
        pinsSettled = false;
        settledSeq = undefined;
        settle();
    }

    /** Drop every pin — the jump has landed, or the search was cleared. */
    function unpinEvery(): void {
        for (const lane of lanes.values()) lane.residency = unpinAll(lane.residency);
        pinsSettled = false;
        settledSeq = undefined;
    }

    /** Read, apply, and read again while the demand moves — then publish once. */
    function settle(): void {
        // A landing can fire while a settle is reading (a synchronous source,
        // or a notification during `total()`): note it and loop once more
        // rather than re-entering.
        if (settling) { pending = true; return; }
        const src = source;
        if (src === undefined) return;
        settling = true;
        try {
            let steps = 0;
            do {
                pending = false;
                last = readOnce(src);
                const moved = apply(last);
                if (!moved && !pending) break;
                steps += 1;
            } while (steps < MAX_SETTLE_STEPS);
            if (steps >= MAX_SETTLE_STEPS && !spinWarned) {
                spinWarned = true;
                console.warn(`[Plan] paged source "${src.id}" did not settle — its total() keeps moving under one id`);
            }
        } finally {
            settling = false;
        }
        publish();
        // The snapshot a settled jump target is first on screen in.
        if (pinsSettled && settledSeq === undefined) settledSeq = snapshot.seq;
    }

    return {
        getSnapshot: () => snapshot,
        setSource(next, retainPrevious = false, entries = PLAN_PAGE_SIZE) {
            const resized = entries !== windowEntries;
            if (next === source && !resized) return;
            // Windows of another size hold other entries (#1714): a new result, as a new narrowing is — its geometry
            // and its windows start again from its first.
            if (resized) {
                windowEntries = entries;
                startResult();
                dropWindows();
            }
            // The new result starts at zero; offsets from the old result
            // must never drive its requests while those rows stand in.
            if (retainPrevious && next !== undefined && source !== undefined && next.id !== source.id) startResult();
            else if (!retainPrevious) {
                transition = undefined;
                standing = undefined;
            }
            // Another source's rows are no stand-in for this one's.
            if (next === undefined || source === undefined || !sameSourceId(next.id, source.id)) rederiving = undefined;
            source = next;
            if (next === undefined) {
                transition = undefined;
                // Idle: the channels go quiet and the canvas renders inline rows.
                tracked.release();
                last = NOTHING_READ;
                if (snapshot !== IDLE_PAGING) {
                    snapshot = IDLE_PAGING;
                    assembled = { pieces: [], rows: NO_ROWS, origin: NO_ORIGIN };
                    options.onChange();
                }
                return;
            }
            settle();
        },
        reportViewport(at, scrolling) {
            if (transition !== undefined || rederiving !== undefined) return;
            isScrolling = scrolling;
            // What the view shows is the view's, a jump pending or not: the line follows it (#1398).
            viewShows = at.shows;
            // A jump owns the viewport until its window settles (#812). The
            // canvas cannot scroll to a row that has not landed, so every report
            // until then is taken from where the canvas still IS — and demanding
            // that window would rebase a run back and undo the jump.
            if (pinnedWindows().length > 0) return;
            // Each other block the view shows first (#1710), so the block under the center is the focus: every block's
            // demand follows its own rows in view, and the windows they share are read once.
            for (const other of at.beside ?? []) aim(other, at.viewPx);
            const block = aim(at, at.viewPx);
            if (block !== undefined) focusBlock = block;
            settle();
        },
        jumpToElement(element) {
            jump(windowOf(element), false);
        },
        standTo(element) {
            jump(windowOf(element), false, undefined, true);
        },
        standing: () => standing !== undefined,
        openAt(element, block) {
            jump(windowOf(element), true, block);
        },
        clearJump() {
            if (standing !== undefined) {
                standDown();
                return;
            }
            if (pinnedWindows().length === 0) return;
            unpinEvery();
            settle();
        },
        committed(rendered) {
            // Before the canvas has put the landed target on screen, what it
            // reports is where it WAS — the jump keeps the viewport.
            if (settledSeq === undefined || rendered.seq < settledSeq) return;
            unpinEvery();
            settle();
        },
        entryOf: (id, at) => store.entryOf(id, at, windowEntries),
        landedAt: (at) => store.windows.has(Math.floor(at / windowEntries)),
        residentAt: (at) => {
            const w = Math.floor(at / windowEntries);
            return store.windows.has(w) || (store.stale?.has(w) === true && !store.failures.has(w) && last.inFlight.includes(w));
        },
        // Asked of the source as its windows are read: by the window's offset and size.
        ahead: (w, entries, rows) => source?.ahead?.(BigInt(w * windowEntries), BigInt(windowEntries), entries, rows),
        retry(w) {
            // A Retry asks again now (#1398, `retryWindows`): the source rearms what failed for a reason a retry can
            // fix — a read alone waits out the runtime's retry gap after the last failure, so a Retry pressed within it
            // asked nothing — then the failure records go and the windows are read again.
            retryWindows(source, () => {
                store.forget(w);
                settle();
            });
        },
        refresh() {
            settle();
        },
        remeasure(focus) {
            for (const lane of lanes.values()) {
                for (const [w, held] of lane.skeletons) {
                    lane.ledger = observeWindow(lane.ledger, w, {
                        px: options.heightOf(held.sk), rows: held.rows, restPx: held.restPx,
                    });
                }
                // Every window not read yet lands as rest now is (#1777): described by the window the rate was seeded
                // from, at its height at rest now — folded by Collapse all, a band each, so the demand reaches a screen
                // of them and reads them together, where windows described open were read one a landing.
                const seeded = lane.ledger.seed === undefined ? undefined : lane.skeletons.get(lane.ledger.seed);
                if (seeded !== undefined) lane.ledger = reseed(lane.ledger, options.restHeightOf(seeded.sk));
            }
            if (focus !== undefined) {
                // Keep the anchored group's window centered and pinned until the canvas scrolls to it and commits
                // (#1817): on Expand all from folded halls the pre-fold viewport center can sit many windows away and
                // would otherwise evict the anchor hall before React renders.
                const target = lanes.get(focus.block);
                if (target !== undefined && focus.w >= 0 && focus.w < target.ledger.windows) {
                    isScrolling = false;
                    for (const [b, lane] of lanes) {
                        if (b !== focus.block) {
                            lane.residency = unpinAll(lane.residency);
                            continue;
                        }
                        lane.viewportWindow = focus.w;
                        lane.viewportAt = focus.w * windowEntries;
                        lane.residency = pinTarget(lane.residency, focus.w, false);
                    }
                    focusBlock = focus.block;
                    pinsSettled = false;
                    settledSeq = undefined;
                }
            }
            settle();
        },
        reskeleton() {
            // A resident window takes its skeleton again on the next settle;
            // an evicted one keeps what it had until it is read again.
            for (const lane of lanes.values()) {
                for (const held of lane.skeletons.values()) held.read = -1;
            }
            settle();
        },
        placeOf(key) {
            const o = located.get(key);
            const lane = o !== undefined ? lanes.get(o.block) : undefined;
            // While a far key's view stands in, its bands are the ones drawn (#1398).
            const drawn = o !== undefined ? standing?.lanes.get(o.block) : undefined;
            if (o === undefined || lane === undefined || isEmpty(drawn?.residency ?? lane.residency)) return undefined;
            // The bands are the run's (#876).
            const { from, to } = drawn?.run ?? lane.run;
            if (o.w < from) return { block: o.block, at: "head", px: offsetOfWindow(lane.ledger, o.w) };
            if (o.w > to) {
                return { block: o.block, at: "tail", px: offsetOfWindow(lane.ledger, o.w) - offsetOfWindow(lane.ledger, to + 1) };
            }
            return undefined;
        },
        unreadPlace(band, px) {
            const ledger = lanes.get(band.block)?.ledger;
            if (ledger === undefined || ledger.windows === 0 || !isRated(ledger)) return undefined;
            // A band's top is where its first element's window starts — the head band's the rows' own top, the tail's
            // where the run it was drawn beside ends, a failed window's its slot (`bandsAround`, `failedSpan`) — and the
            // element `px` below it one of its own, however far a failed band's floored height reaches past its slot.
            const at = offsetOfWindow(ledger, Math.floor(band.from / windowEntries)) + Math.max(0, px);
            const element = Math.min(band.to, Math.max(band.from, elementAtOffset(ledger, at)));
            return { element, px: at - offsetOfWindow(ledger, Math.floor(element / windowEntries)) };
        },
        seenAt: (key) => located.get(key),
        depthsSeen(keys) {
            // The rows asked of each window's skeleton, so each is walked once.
            const asked = new Map<WindowSkeleton, Set<RowKey>>();
            for (const key of keys) {
                const o = located.get(key);
                const sk = o === undefined ? undefined : lanes.get(o.block)?.skeletons.get(o.w)?.sk;
                if (sk === undefined) continue;
                const of = asked.get(sk);
                if (of === undefined) asked.set(sk, new Set([key]));
                else of.add(key);
            }
            const depths = new Map<RowKey, number>();
            for (const [sk, of] of asked) {
                sk.keys.forEach((key, i) => {
                    // A skeleton with no depths takes every row's as 0.
                    if (of.has(key)) depths.set(key, sk.depths?.[i] ?? 0);
                });
            }
            return depths;
        },
        openSeen(folded, shown, drawn) {
            let open = 0;
            for (const [b, lane] of lanes) {
                const under = shape?.[b]?.parent;
                const outside = under === undefined || shown(under);
                for (const { sk } of lane.skeletons.values()) {
                    // No row of the window has rows under it: it opens no level.
                    if (sk.parent === undefined) continue;
                    // Which rows have a row the canvas draws under them: every one that has rows, where it draws them all.
                    let heads = sk.parent;
                    if (drawn !== undefined) {
                        const under = new Array<boolean>(sk.keys.length).fill(false);
                        sk.parents.forEach((p, i) => { if (p >= 0 && drawn(sk.keys[i]!)) under[p] = true; });
                        heads = under.map((has, i) => has && drawn(sk.keys[i]!));
                    }
                    // Whether each row is open and shows its rows — every row above it open too. A parent comes before
                    // its rows in the stream, so its own is known first.
                    const opens: boolean[] = [];
                    for (let i = 0; i < sk.keys.length; i += 1) {
                        const p = sk.parents[i]!;
                        const showing = p >= 0 ? opens[p]! : sk.top[i]! || outside;
                        const depth = sk.depths?.[i] ?? 0;
                        const opened = heads[i]! && showing && !folded(sk.keys[i]!, sk.declared[i]!, depth);
                        opens.push(opened);
                        if (opened && depth >= open) open = depth + 1;
                    }
                }
            }
            return open;
        },
        jumping: () => pinnedWindows().length > 0,
        setKeepLoaded(keep) {
            if (keep === keepLoaded) return;
            keepLoaded = keep;
            if (!keepLoaded) settle();
        },
        disconnect() {
            tracked.release();
        },
    };
}
