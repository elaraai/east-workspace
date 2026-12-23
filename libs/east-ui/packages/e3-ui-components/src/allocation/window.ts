/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { useCallback, useMemo, useRef } from "react";
import { AllocationLayoutType, AllocationPeriodType } from "@elaraai/e3-ui/internal";
import { usePageView } from "../shared/schedule/page-view.js";
import { periodRange, type Period, type Range } from "../shared/schedule/window.js";
import { shiftCalendar } from "../shared/time/calendar-math.js";
import { shownView, shownViews } from "../shared/views.js";
import type { AllocationReads } from "./data.js";
import { DAY, compareDate, dayStart, periodSpan, type AllocationPayload, type AllocationValue, type AllocationView } from "./model.js";
import type { PanelsView } from "./panels.js";

/**
 * The board's view: its layout and its day, the first the payload's, today by default — the page's own (#1398,
 * `shared/schedule/page-view.ts`), as the window it writes into its source is: another page keeping a view moves
 * neither, and a reload opens on the view kept last under the board's key.
 */
export interface AllocationWindow {
    view: AllocationView;
    /** The layouts this board offers, in the switch's order: the `views` prop's. */
    layouts: readonly AllocationView["layout"][];
    setView: (next: AllocationView) => void;
    /** The plan day: the view's UTC midnight. */
    day: Date;
    /** Steps the day by whole days. */
    step: (days: number) => void;
}

/** The layouts, in the switch's order. */
const LAYOUTS = Object.keys(AllocationLayoutType.cases) as readonly AllocationView["layout"][];

/**
 * The view storage keeps, read defensively — storage outlives versions, and anything may write it: an object whose
 * layout is a case of the board's own, and whose date is a finite epoch.
 *
 * @param stored - What storage keeps under the view's key
 * @returns The view; `undefined` for anything else
 */
function allocationViewOf(stored: unknown): AllocationView | undefined {
    if (typeof stored !== "object" || stored === null) return undefined;
    const { layout, date } = stored as Partial<Record<keyof AllocationView, unknown>>;
    if (typeof layout !== "string" || !Object.hasOwn(AllocationLayoutType.cases, layout)) return undefined;
    if (typeof date !== "number" || !Number.isFinite(date)) return undefined;
    return { layout: layout as AllocationView["layout"], date };
}

/**
 * The board's view and its day (see {@link AllocationWindow}).
 *
 * @param value - The payload: the author's view
 * @param key - The board's storage key
 * @returns The view, what moves it, its day and what steps it
 */
export function useAllocationWindow(value: AllocationValue, key: string): AllocationWindow {
    const { view: state, setView: setState } = usePageView<AllocationView>(`${key}.view`, {
        layout: value.settings.layout.type,
        date: dayStart(value.settings.date.type === "some" ? value.settings.date.value : new Date()).getTime(),
    }, allocationViewOf);
    const day = useMemo(() => dayStart(state.date), [state.date]);
    const views = value.settings.views;
    const layouts = useMemo(() => shownViews(LAYOUTS, views), [views]);
    // A layout this board offers: what is kept stands, so the layout comes back should the board offer it again.
    const layout = shownView(state.layout, layouts);
    const view = useMemo(() => layout === state.layout ? state : { ...state, layout }, [state, layout]);
    return { view, layouts, setView: setState, day, step: days => setState({ ...view, date: day.getTime() + days * DAY }) };
}

/** A board of panels' view (#2093): its layout and its plan day, the period its panels that hold draw, and the panels open in each layout. */
export interface PanelsBoardView extends AllocationView { period: Period; panels: PanelsView }

/** A board of panels' view, and what moves it. */
export interface PanelsWindow {
    readonly view: PanelsBoardView;
    /** The layouts and the periods this board offers, each in its switch's order. */
    readonly layouts: readonly AllocationView["layout"][];
    readonly periods: readonly Period[];
    readonly setView: (next: PanelsBoardView) => void;
    /** Changes the view as it stands, whatever else one gesture has changed of it already. */
    readonly change: (change: (view: PanelsBoardView) => PanelsBoardView) => void;
    /** The plan day: the view's UTC midnight. */
    readonly day: Date;
    /** The period holding it, `[from, to)`. */
    readonly range: Range;
    /** Steps the period: by a day, a week or a calendar month. */
    readonly step: (periods: number) => void;
}

/** The periods, in the switch's order. */
const PERIODS: readonly Period[] = ["day", "week", "month"];

/** A list of panels storage keeps, read defensively. */
const slotsOf = (stored: unknown): readonly string[] | undefined => Array.isArray(stored) && stored.every(slot => typeof slot === "string") ? stored as string[] : undefined;

/** A board of panels' view as storage keeps it, read as {@link allocationViewOf} reads a board's of one day. */
function panelsViewOf(stored: unknown): PanelsBoardView | undefined {
    const view = allocationViewOf(stored);
    if (view === undefined) return undefined;
    const { period, panels } = stored as Partial<Record<keyof PanelsBoardView, unknown>>;
    if (typeof period !== "string" || !Object.hasOwn(AllocationPeriodType.cases, period) || typeof panels !== "object" || panels === null) return undefined;
    const { timeline, table, last } = panels as Partial<Record<keyof PanelsView, unknown>>;
    const inTimeline = slotsOf(timeline), inTable = slotsOf(table);
    if (inTimeline === undefined || inTable === undefined || typeof last !== "string") return undefined;
    return { ...view, period: period as Period, panels: { timeline: inTimeline, table: inTable, last } };
}

/**
 * Steps a plan day by whole periods: a day, seven days, or a calendar month, the month's last day standing for one it lacks.
 *
 * @param day - The plan day
 * @param period - The period
 * @param by - How many, back where negative
 * @returns The day stepped to
 */
export const stepDay = (day: Date, period: Period, by: number): Date => shiftCalendar(day, period, by);

/**
 * A board of panels' view, and what moves it (see {@link PanelsWindow}): the author's at first — every panel open unless the
 * app says which, folding as the room decides — then the viewer's.
 *
 * @param payload - The payload: the author's view, and the panels
 * @param key - The board's storage key
 * @returns The view and what moves it
 */
export function usePanelsWindow(payload: AllocationPayload, key: string): PanelsWindow {
    const { settings } = payload;
    const { view: state, setView } = usePageView<PanelsBoardView>(`${key}.view`, {
        layout: settings.layout.type, date: dayStart(settings.date.type === "some" ? settings.date.value : new Date()).getTime(), period: settings.period.type,
        panels: { timeline: settings.open, table: settings.open, last: settings.open[0] ?? payload.panels[0]!.slot },
    }, panelsViewOf);
    const layouts = useMemo(() => shownViews(LAYOUTS, settings.views), [settings.views]);
    const periods = useMemo(() => shownViews(PERIODS, settings.viewPeriods), [settings.viewPeriods]);
    // What this board offers: what is kept stands, so it comes back should the board offer it again.
    const layout = shownView(state.layout, layouts), period = shownView(state.period, periods);
    const view = useMemo(() => layout === state.layout && period === state.period ? state : { ...state, layout, period }, [state, layout, period]);
    const day = useMemo(() => dayStart(view.date), [view.date]);
    const range = useMemo(() => periodRange(day, view.period, settings.weekStart.type === "sunday"), [day, view.period, settings.weekStart]);
    // A gesture may change the day and the panels both: the second starts from what the first left.
    const now = useRef(view);
    now.current = view;
    const change = useCallback((make: (was: PanelsBoardView) => PanelsBoardView) => {
        const next = make(now.current);
        if (Object.is(next, now.current)) return;
        now.current = next;
        setView(next);
    }, [setView]);
    return { view, layouts, periods, setView, change, day, range, step: by => change(was => ({ ...was, date: stepDay(dayStart(was.date), was.period, by).getTime() })) };
}

/** The furthest after its booking an allocation is offered to land, in days: how far before a stretch a booking may stand and still land in it. */
export const LANDS_WITHIN = 6;

/**
 * What a board of panels reads its records over (#2093): each kind's bookings from the earliest count — or the period's
 * start, whichever is earlier, and as many days before as an allocation may still be on its way — to the latest count, or
 * the period's end; and the own rows of the periods it shows, whole.
 *
 * @param payload - The payload: when each resource was counted, and the periods
 * @param day - The plan day
 * @param range - The period holding it
 * @returns The reads
 */
export function panelReads(payload: AllocationPayload, day: Date, range: Range): AllocationReads {
    let { from, to } = range;
    for (const { stocks } of payload.holders.values()) {
        if (stocks.type !== "some") continue;
        for (const { at } of stocks.value.values()) {
            if (compareDate(at, from) < 0) from = at;
            if (compareDate(at, to) > 0) to = at;
        }
    }
    return {
        day, window: { from: new Date(dayStart(from).getTime() - LANDS_WITHIN * DAY), to },
        periods: { from: periodSpan(payload, range.from).from, to: periodSpan(payload, new Date(range.to.getTime() - DAY)).to },
    };
}
