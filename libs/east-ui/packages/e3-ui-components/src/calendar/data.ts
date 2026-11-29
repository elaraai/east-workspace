/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Tracked Schedule reads over the author-selected window, two of them, each a
 * read of its own (#1343, #1398):
 *
 * - **The window**: every event kind's events over it. Once the window has
 *   landed, what a step goes to is read ahead (`shared/schedule/read-ahead.ts`,
 *   CL7) in a read of its own, so a step to it shows it at once and a page of
 *   it landing hands the frame nothing: the periods either side, on every
 *   layout. A step further drops their reads. It reads what a step will find,
 *   and draws nothing it works out, so the drafts are no part of it: a drop
 *   works out neither period again (#1594).
 * - **The backlog apart**: each backlog kind's not narrowed through a source
 *   of the slice — read whole, or through its backlog index — which follows no
 *   window. Read once, no date change reads it again: it stands through every
 *   step. A kind narrowed through its source has its
 *   backlog read a page at a time by the Backlog tab itself (`backlog-pages.ts`,
 *   #1424), through the source with its start Unset, never with the window:
 *   its window's read reads the window's rows alone, and its drafts are the
 *   shared reader's — those of events its narrowing does not hold left out — so
 *   a backlog event a gesture scheduled draws where it is placed.
 *
 * The first read lands whole: the frame hears of neither until both have, so
 * it reveals what it read at once (CL5).
 *
 * Every kind is counted before one of its events is read (#1424), by the
 * shared schedule reader (`cells.ts`), which reads beside the window in the
 * same component. A kind read a window at a time — one event by its key — is
 * the reader's to read (#1599): within `SCHEDULE_EVENT_CAP` over the window it
 * gives the window's read the kind's cells, its window's own rows, which stand
 * while they are read again, so a draft made meanwhile draws at once; past the
 * cap, none of its events is read or drawn (`capped`), its drafts alone drawn
 * where they place their events, and its backlog read alone, beside them. A
 * kind read whole is counted in memory and read here, within the cap. Where the
 * view lays out the paged resource kind's resources (`pages.ts`), a kind placed
 * on it is read a cell at a time instead, around the rows the views say they
 * show. Either way the window's read takes a paged kind's events from the
 * reader's cells — never over the window.
 *
 * What the frame is told of a read on its way is the one rule every builder
 * reads its rows by (`../shared/view-read.ts`): a period stepped to holds none
 * of the last one's events; other choices of the same period leave the last
 * choices' standing in (`filtering`); and a read again of the view shown — a
 * Save, another session's write — leaves the frame live.
 *
 * @packageDocumentation
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { DateTimeType, SetType, SortedMap, SortedSet, StringType, compareFor, equalFor, some } from "@elaraai/east";
import { useTrackedEvaluation } from "@elaraai/east-ui-components";
import {
    SCHEDULE_READ_WINDOW, schedulePeriodFailure, scheduleWithinCap, type ScheduleCellResources, type ScheduleCellSpan, type ScheduleCellsRead,
} from "../shared/schedule/cells.js";
import { viewOfPeriod } from "../shared/view-read.js";
import { EMPTY_SCHEDULE_DRAFTS, type ScheduleEditing, type ScheduleEventDraftsValue } from "../shared/schedule/editing.js";
import { asTimeInstant, timeRange } from "../shared/schedule/instant.js";
import { useReadAhead } from "../shared/schedule/use-read-ahead.js";
import { calendarCellSpan, calendarCellsPaged, useCalendarCells, type CalendarBucket } from "./cells.js";
import { calendarAhead, chronological, resourceKey, type CalendarItem, type CalendarRange, type CalendarRow, type CalendarValue, type CalendarView } from "./model.js";
import type { CalendarPagedDemand, CalendarPagedView, CalendarPages } from "./pages.js";
import { calendarEventParts } from "./window.js";

/** A window read: every kind's events over it. */
export interface CalendarData {
    items: CalendarItem[]; loading: boolean; saved: Date | undefined;
    /**
     * The kinds past the cap over the window (#1424): none of their events is read or drawn but their drafts, so no
     * figure the Calendar says counts them — it says they are not counted, never 0.
     */
    capped: ReadonlySet<string>;
    /**
     * What the shared reader read of the kinds as this read took it (#1424) — the resources' shading and the notices of
     * the kinds past the cap — held with the events, so the frame hears of them as it hears of the window, whole;
     * `undefined` before a read.
     */
    cells: ScheduleCellsRead | undefined;
}
/** No kind past the cap. */
const NONE_CAPPED: ReadonlySet<string> = new Set();
const EMPTY: CalendarData = { items: [], loading: true, saved: undefined, capped: NONE_CAPPED, cells: undefined };
const compareDate = compareFor(DateTimeType);
const compareString = compareFor(StringType);
/** No drafts: a read-only Calendar's. */
const NO_DRAFTS: ScheduleEventDraftsValue = new SortedMap([], compareString);
/** No kinds, by their slots: those a reader gives cells before it has read. */
const NO_SLOTS = new SortedSet<string>([], compareString);
/** Whether two sets of kinds, by their slots, are the same kinds. */
const sameSlots = equalFor(SetType(StringType));

/**
 * The backlog of every kind whose backlog follows no window, read apart from
 * the window: its last complete read, which stands while another is in flight.
 */
export interface CalendarApartBacklog {
    /** Its rows, in the kinds' order: none before its first read lands. */
    readonly items: readonly CalendarItem[];
    /** Whether a read of it has completed. */
    readonly ready: boolean;
    /** Whether a read of it is in flight. */
    readonly loading: boolean;
    /** Why its latest read failed. */
    readonly error: string | undefined;
}

/** What the frame shows of the window read: the last complete read, its range, and whether a newer one is in flight or failed. */
export interface CalendarDataState extends CalendarData {
    /** The range the held read covers. */
    range: CalendarRange;
    /** Whether any read has completed. */
    ready: boolean;
    /**
     * Whether what it holds stands in for other choices of the same period (`../shared/view-read.ts`): the last choices'
     * events, retained until the new ones' land. A read again of the view shown is no filtering.
     */
    filtering: boolean;
    /** Why the latest read failed. */
    error: string | undefined;
    /** The backlog of each kind that reads its backlog apart from the window. */
    apart: CalendarApartBacklog;
}

/** The backlog apart, before its first read. */
const NO_APART: CalendarApartBacklog = { items: [], ready: false, loading: true, error: undefined };

/**
 * The frame's data before its reader first reports: nothing held, a read in flight.
 *
 * @param range - The range the frame reads
 * @returns The state
 */
export function initialCalendarData(range: CalendarRange): CalendarDataState {
    return { ...EMPTY, range, ready: false, filtering: false, error: undefined, apart: NO_APART };
}

/**
 * Test-only probe — lets "a drop works out the periods either side no more" be asserted as the reads ahead themselves
 * (#1594). `undefined` outside tests.
 */
let readAheadProbe: ((next: CalendarRange) => void) | undefined;
/**
 * Install (or clear) the read-ahead probe. Test use only.
 *
 * @param fn - Called with a period each time it is read ahead; `undefined` clears it
 */
export function setCalendarReadAheadProbe(fn: ((next: CalendarRange) => void) | undefined): void {
    readAheadProbe = fn;
}

/** The whole of time: what a kind whose backlog follows no window is asked its backlog over — it takes no notice of it. */
const EVER = timeRange(new Date(-8_640_000_000_000_000), new Date(8_640_000_000_000_000));

/** Why a read failed, in its own words: an Error's message, never its `Error: ` prefix. */
function reasonOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * The kinds whose backlog is paged through their sources (#1424): each backlog kind narrowed through its source of the
 * slice (#1343) — read a page at a time by the Backlog tab, through the source with its start Unset (`backlog-pages.ts`).
 * Every other reads its backlog whole or through its backlog index, apart from the window.
 *
 * @param value - The payload
 * @returns Their slots
 */
export function windowedBacklogKinds(value: CalendarValue): ReadonlySet<string> {
    return new Set(calendarEventParts(value).flatMap(({ kind }) => kind.backlog ? [kind.key] : []));
}

/**
 * The window's read and the backlog's apart from it (see the module docs), and once the window lands, what a step goes
 * to read ahead.
 *
 * @param value - The payload
 * @param range - The window shown
 * @param editing - The editing whose drafts the reads hold
 * @param view - The view: what a step from it goes to is read ahead
 * @param cells - What the shared reader read of the kinds (#1424, #1599): a kind it gives cells — its series index's, or
 *   its window's own rows; past the cap, none — is read from them; a kind read a window at a time it has given none yet
 *   waits on it; a kind read whole is counted over the window and read only within the cap
 * @returns What the frame shows
 */
export function useCalendarData(value: CalendarValue, range: CalendarRange, editing: ScheduleEditing | undefined, view: CalendarView,
    cells: ScheduleCellsRead): CalendarDataState {
    const drafts = editing?.drafts;
    const windowed = useMemo(() => windowedBacklogKinds(value), [value]);
    const read = useCallback((): CalendarData => {
        const items: CalendarItem[] = [];
        let loading = false;
        let saved: Date | undefined;
        const capped = new Set<string>();
        const from = asTimeInstant(range.from);
        const to = asTimeInstant(range.to);
        for (const kind of value.events) {
            // A kind the reader gives cells is read from them — past the cap, none: its drafts alone draw, where they place
            // their events (#1424). Every kind's drafts are the reader's: a kind read by its cells, or over the window's
            // rows alone, without those of events its narrowing does not hold.
            const held = cells.reads.get(kind.key);
            const changes = cells.drafts.get(kind.key) ?? EMPTY_SCHEDULE_DRAFTS;
            // What the reader read of it, or — a kind it names not — its window (#1771).
            const given = held ?? SCHEDULE_READ_WINDOW;
            if (held === undefined) {
                // A kind read a window at a time is the reader's to read (#1599): until it gives the kind cells, the
                // window waits on it, and nothing reads the kind's window apart from it.
                if (kind.entries.type === "some") { loading = true; continue; }
                // A kind read whole is read here once its count over the window says it is within the cap: past it, the
                // window waits on the reader, which gives it no cells.
                const within = scheduleWithinCap(kind.count, from, to);
                if (within.type !== "some" || !within.value) { loading = true; continue; }
            } else if (cells.capped.has(kind.key)) {
                capped.add(kind.key);
            } else if (cells.windowed.has(kind.key) && !viewOfPeriod(cells.view)) {
                // Its window's rows are another period's, the period's own on their way: none of them is this one's to draw.
                loading = true;
                continue;
            }
            const scheduled = kind.items(from, to, changes, given);
            if (scheduled.type === "some") { for (const item of scheduled.value) items.push(item); } else loading = true;
            const history = kind.history();
            const latest = history.type === "some" ? history.value[0]?.at : undefined;
            if (latest !== undefined && (saved === undefined || compareDate(latest, saved) > 0)) saved = latest;
        }
        return { items: chronological(items), loading, saved, capped: capped.size === 0 ? NONE_CAPPED : capped, cells };
    }, [value.events, range.from, range.to, cells]);
    const { result } = useTrackedEvaluation(read);
    // The backlog apart from the window: asked over no window, so no date change asks it again.
    const readApart = useCallback(() => {
        const items: CalendarItem[] = [];
        let loading = false;
        for (const kind of value.events) {
            if (!kind.backlog || windowed.has(kind.key)) continue;
            const unscheduled = kind.unscheduled(EVER.from, EVER.to, drafts?.get(kind.key) ?? EMPTY_SCHEDULE_DRAFTS, SCHEDULE_READ_WINDOW);
            if (unscheduled.type === "some") { for (const item of unscheduled.value) items.push(item); } else loading = true;
        }
        return { items, loading };
    }, [value.events, drafts, windowed]);
    const { result: apartResult } = useTrackedEvaluation(readApart);
    // Once the window has landed, what a step goes to is read ahead (CL7), each as it is read — in a read of its own, so a
    // page of it landing runs the window's read no more.
    const ahead = useMemo(() => calendarAhead(view, value.settings), [view, value.settings]);
    // All a read ahead asks of the reader, which hands on a new read as a draft moves: the kinds it reads by their series
    // index's cells — never over a window — the same object while they are the same kinds. A kind given its window's own
    // rows is read ahead as any kind read over the window is: the same read, which a step to the period then finds held.
    const givenCells = useRef(NO_SLOTS);
    const nowGiven = new SortedSet([...cells.reads.keys()].filter(slot => !cells.windowed.has(slot)), compareString);
    if (!sameSlots(givenCells.current, nowGiven)) givenCells.current = nowGiven;
    const byCells = givenCells.current;
    // Asked with no drafts: what it works out is never drawn, and they read nothing a step waits on (#1594).
    const readNext = useCallback((next: CalendarRange) => {
        readAheadProbe?.(next);
        const nextFrom = asTimeInstant(next.from);
        const nextTo = asTimeInstant(next.to);
        for (const kind of value.events) {
            // A kind read by its series index's cells is never read over a window (#1424). Every other is counted there
            // first, and read only within the cap.
            if (byCells.has(kind.key)) continue;
            kind.items(nextFrom, nextTo, EMPTY_SCHEDULE_DRAFTS, SCHEDULE_READ_WINDOW);
        }
    }, [value.events, byCells]);
    useReadAhead(result.ok && !result.value.loading, ahead, readNext);
    const held = useRef(EMPTY);
    const heldRange = useRef(range);
    // A pending or failed replacement is not a partial/empty result. Publish
    // scheduled rows, backlog and their time geometry together when ready.
    if (result.ok && !result.value.loading) { held.current = result.value; heldRange.current = range; }
    const complete = held.current;
    const completeRange = heldRange.current;
    // A read on its way: the window's own, or the reader's of a windowed kind's rows, whatever stands in for them meanwhile.
    const windowReading = cells.windowed.size > 0 && (cells.view === "rereading" || cells.view === "filtering");
    const loading = result.ok && (result.value.loading || windowReading);
    const filtering = cells.view === "filtering";
    // Why the period could not be read: the window's own read, or the reader's of a kind — its window, its count, or its
    // cells over the paged resources (#1710), which nothing else says: their rows would wait on cells no read brings. A
    // read of the paged resources' own rows that failed is said where those rows are, never as the period's.
    const error = result.ok ? schedulePeriodFailure(cells)?.reason : reasonOf(result.error);
    const heldApart = useRef<readonly CalendarItem[] | undefined>(undefined);
    if (apartResult.ok && !apartResult.value.loading) heldApart.current = apartResult.value.items;
    const apartItems = heldApart.current;
    const apartLoading = apartResult.ok && apartResult.value.loading;
    const apartError = apartResult.ok ? undefined : reasonOf(apartResult.error);
    const apart = useMemo((): CalendarApartBacklog => ({ items: apartItems ?? NO_APART.items, ready: apartItems !== undefined, loading: apartLoading, error: apartError }),
        [apartItems, apartLoading, apartError]);
    // The first read lands whole (CL5): until the window and the backlog apart have both landed — or one failed — the
    // frame hears nothing of either.
    const first = complete !== EMPTY && (apart.ready || apart.error !== undefined);
    // Intermediate page arrivals advance the tracked read, but do not change
    // the displayed window. Keep its identity until there is something to show.
    return useMemo(() => first || error !== undefined
        ? { ...complete, range: completeRange, ready: complete !== EMPTY, loading, filtering, error, apart }
        : { ...EMPTY, range: completeRange, ready: false, loading: true, filtering: false, error: undefined, apart: NO_APART },
    [first, complete, completeRange, loading, filtering, error, apart]);
}

/** Nothing to hear: no paged resource kind. */
const NOTHING = () => () => {};
/** No places in view: no paged resource kind. */
const NO_VIEW = (): CalendarPagedView | undefined => undefined;

/**
 * The window read, in a component of its own (#1343): each search that lands re-runs it alone, and it hands the frame
 * its data only when what the frame shows moves. A kind narrowed through an interval index lands some fifty-five
 * searches before its count is known, and each would otherwise re-render the whole frame. The kinds' counts, and past
 * the cap their shading and their notices, are read here too, by the shared reader (#1424) — and where the view lays out
 * the paged resource kind's resources, the cells of a kind placed on it, around the rows the views say they show, which
 * they report to a store this component alone hears: a scroll renders nothing of the frame.
 *
 * @param props - The payload, the range read, the editing whose drafts the read holds, the view (what a step from it goes
 *   to is read ahead once the window lands); the resource kinds the view lays out, each its rows the rail shows, and the
 *   periods a resource's shading is cut into — none in a view with no resource axis; what the frame holds of the paged
 *   resource kind and where the views report its places they show; and where the data goes
 * @returns Nothing: it reads
 */
export function CalendarDataReader({ value, range, editing, view, resources, bucket, pages, demand, onData }: {
    value: CalendarValue; range: CalendarRange; editing: ScheduleEditing | undefined; view: CalendarView;
    resources: readonly ScheduleCellResources[]; bucket: CalendarBucket | undefined;
    pages: CalendarPages | undefined; demand: CalendarPagedDemand | undefined;
    onData: (data: CalendarDataState) => void;
}): null {
    const parts = useMemo(() => calendarEventParts(value), [value]);
    // The paged kind, where the view lays its resources out: a kind placed on it is read a cell at a time, around the
    // rows the views say they show. A view that lays no resource out counts such a kind over the window, as any other.
    const paged = useMemo(() => (value.paged.type === "some" && bucket !== undefined ? calendarCellsPaged(value.paged.value) : undefined), [value.paged, bucket]);
    const places = useSyncExternalStore(demand?.subscribe ?? NOTHING, demand?.get ?? NO_VIEW, demand?.get ?? NO_VIEW);
    const standing = useRef<ScheduleCellSpan | undefined>(undefined);
    const span = calendarCellSpan(places, pages, standing.current);
    standing.current = span;
    // What a Save landed of a kind read by its cells draws as the Save left it until they are read again (the shared
    // reader's `landed`): its confirmation reads the saved events by their keys, never the cells.
    const cells = useCalendarCells({ kinds: value.events, parts, resources, range, bucket, drafts: editing?.drafts ?? NO_DRAFTS, paged, span: paged === undefined ? undefined : span,
        editing });
    const data = useCalendarData(value, range, editing, view, cells);
    const reported = useRef<CalendarDataState | undefined>(undefined);
    useLayoutEffect(() => {
        const was = reported.current;
        // The same held read over the same range, in the same state, and the same cells: nothing the frame shows has moved.
        if (was !== undefined && Object.is(was.items, data.items) && Object.is(was.range, data.range)
            && was.ready === data.ready && was.loading === data.loading && was.filtering === data.filtering && was.error === data.error && Object.is(was.apart, data.apart)
            && Object.is(was.cells, data.cells)) return;
        reported.current = data;
        onData(data);
    });
    return null;
}

/** Named resource rows, preserving the author's declaration order. */
export function resourceRows(resources: CalendarValue["resources"]): CalendarRow[] {
    return resources.flatMap(kind => kind.rows.map(row => ({ key: resourceKey({ kind: kind.key, key: row.key }),
        label: row.label, meta: row.meta.type === "some" ? row.meta.value : "", group: kind.name, icon: kind.icon,
        resource: some({ kind: kind.key, key: row.key }),
    })));
}
