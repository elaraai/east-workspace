/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the two panels that run across share (#2094): the one that holds, a
 * resource's stock in each bin (`holder-panel.tsx`), and the one that books
 * across, an amount in each bin of a booking (`row-panel.tsx`). The period is
 * across in the panel's own bins, which share its width down to a least of
 * their own; narrower than that it scrolls sideways under its labels. Its head
 * is the ruler, whose days make the plan day, and what is followed is brought
 * into view both ways.
 *
 * @packageDocumentation
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import { Box } from "@chakra-ui/react";
import { formatDatePattern, useRevealed } from "@elaraai/east-ui-components/internal";
import { useScrollLeft } from "../shared/links/scroll.js";
import type { Range } from "../shared/schedule/window.js";
import { useNow } from "../shared/time/now-line.js";
import { TimeRulerRow, createViewStart, timeRulerUnits } from "../shared/time/ruler.js";
import { isoWeekUTC, timeWords, type Scale } from "../shared/time/scale.js";
import { PANEL_HEAD, usePanelPlace, type PanelPlaces } from "./panel-places.js";
import { binsInView, type BinWindow } from "./panel-rows.js";
import { severalDays, type PanelsBoard } from "./panels-board.js";
import { useRunPlace, type RunStretch } from "./run-landing.js";
import { binAt } from "./stock.js";
import { LABEL_W, ROW_H } from "./timeline-layout.js";

/** The plan day's column, as shares of the plot. */
export interface DaySpan { readonly left: number; readonly width: number }

/** The whole of a plot. */
const WHOLE: DaySpan = { left: 0, width: 1 };

/** What {@link useAcross} is given. */
export interface AcrossArgs {
    readonly board: PanelsBoard;
    readonly slot: string;
    readonly bins: readonly Range[];
    readonly scale: Scale<Date, "time"> | undefined;
    /** A bin's least width (px). */
    readonly least: number;
    readonly root: RefObject<HTMLElement | null>;
    readonly places: PanelPlaces;
    /** What is followed into view: how far down its row stands and how tall it is (px), and when it is; `undefined` for nothing here. */
    readonly to: { readonly top: number; readonly height: number } | undefined;
    readonly when: Date | undefined;
    /** The rows a run of the app's optimiser changed, worked out as it lands. */
    readonly changed: () => readonly RunStretch[];
}

/** A panel that runs across, as it is laid out and scrolled. */
export interface AcrossPane {
    readonly pane: RefObject<HTMLDivElement | null>;
    /** How far it has scrolled across, the room its plot shows in, and the plot's whole width (px). */
    readonly across: number;
    readonly room: number;
    readonly plot: number;
    /** The bins in view: what its rows draw. */
    readonly drawn: BinWindow;
    /** Where the now line stands, as a share of the plot; `undefined` out of the time drawn. */
    readonly now: number | undefined;
    /** The plan day's column over several days; none over the day alone. */
    readonly today: DaySpan | undefined;
    /** Where the view starts, for the ruler's sticky labels. */
    readonly start: ReturnType<typeof createViewStart>;
}

/** A panel that runs across (see the module docs). */
export function useAcross({ board, slot, bins, scale, least, root, places, to: wanted, when, changed }: AcrossArgs): AcrossPane {
    const { day, period, range, follow } = board, pane = useRef<HTMLDivElement | null>(null), under = board.summaries.of(slot)?.height ?? 0;
    usePanelPlace(places, slot, root, pane, under);
    useRunPlace(board.runPlaces, slot, { pane, pinned: PANEL_HEAD + under, changed });
    const across = useScrollLeft(pane, true), [room, setRoom] = useState(0);
    useLayoutEffect(() => {
        const el = pane.current;
        if (el === null) return undefined;
        const measure = () => setRoom(Math.max(0, el.clientWidth - LABEL_W));
        measure();
        if (typeof ResizeObserver === "undefined") return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);
    const plot = Math.max(room, bins.length * least), drawn = binsInView(bins.length, across, room, plot);
    const [start] = useState(createViewStart);
    const from = bins[0]?.from.getTime() ?? range.from.getTime(), to = bins[bins.length - 1]?.to.getTime() ?? range.to.getTime();
    useEffect(() => { start.set(from + (plot > 0 ? across / plot : 0) * (to - from)); }, [start, from, to, across, plot]);
    const clock = useNow(undefined).getTime(), now = clock >= from && clock < to ? (clock - from) / (to - from) : undefined;
    const aim = useRef({ to: wanted, bin: -1, under });
    aim.current = { to: wanted, under, bin: binAt(bins, when ?? (now === undefined ? day : new Date(clock))) };
    useLayoutEffect(() => {
        const el = pane.current, { to: at, under: pinned } = aim.current;
        if (follow.nonce === 0 || el === null || at === undefined) return;
        const view = el.clientHeight - PANEL_HEAD - pinned;
        if (at.top >= el.scrollTop && at.top + at.height <= el.scrollTop + view) return;
        el.setAttribute("data-snap-suspended", "");
        el.scrollTop = Math.max(0, Math.round((at.top - view / 3) / ROW_H) * ROW_H);
        const settle = requestAnimationFrame(() => requestAnimationFrame(() => el.removeAttribute("data-snap-suspended")));
        return () => { cancelAnimationFrame(settle); el.removeAttribute("data-snap-suspended"); };
    }, [follow.nonce]);
    // Across, it opens at the period's start where what is followed shows whole there, else a bin before it.
    const measured = room > 0;
    useLayoutEffect(() => {
        const el = pane.current, { bin } = aim.current;
        if (el === null || !measured || bin < 0) return;
        const wide = Math.max(el.clientWidth - LABEL_W, bins.length * least) / bins.length, seen = el.clientWidth - LABEL_W;
        if (bin * wide >= el.scrollLeft && (bin + 1) * wide <= el.scrollLeft + seen) return;
        el.scrollLeft = (bin + 1) * wide <= seen ? 0 : Math.max(0, (bin - 1) * wide);
        // A new period, a new selection and the first layout are the triggers.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [follow.nonce, period, range.from.getTime(), measured]);
    const left = scale === undefined || !severalDays(bins) ? undefined : (day.getTime() - from) / (to - from), width = 86_400_000 / (to - from);
    const today = useMemo(() => left === undefined ? undefined : { left, width }, [left, width]);
    return { pane, across, room, plot, drawn, now, today, start };
}

/** Props of {@link AcrossHead}. */
export interface AcrossHeadProps {
    readonly board: PanelsBoard;
    readonly slot: string;
    readonly bins: readonly Range[];
    readonly scale: Scale<Date, "time"> | undefined;
    readonly start: AcrossPane["start"];
    /** What stands over the units row, and over the labels: `Week`, `Shelf`. */
    readonly captions: readonly [string, string];
    /** What the units over the bins are: the week over days, the day over hours. */
    readonly units: "day" | "week";
    /** How wide a bin is (px), where it may be too narrow for its whole day: `Tue 11`, then `Tu 11`, then `11`. */
    readonly wide?: number;
    /** The days in ink: those what is selected is held for. */
    readonly marked?: Range | undefined;
}

/** A day's bin, by how wide it is (px): its weekday's name whole, short, or none. */
const dayPattern = (wide: number): string => wide >= 48 ? "ddd DD" : wide >= 36 ? "dd DD" : "DD";

/** Its head: the ruler over its bins. A press on it makes the day there the plan day (§5.5); a day's own ruler has one day. */
export function AcrossHead({ board, slot, bins, scale, start, captions, units: of, wide, marked }: AcrossHeadProps) {
    const { styles, day, format } = board, time = useMemo(() => timeWords(format.locale), [format.locale]), several = severalDays(bins);
    const units = useMemo(() => {
        const row = scale === undefined ? undefined : timeRulerUnits(scale, time, of);
        if (row === undefined || of === "day") return row;
        // A week by its number, and the day it starts, where that is drawn: `W19 · May 10`, or `W18` for one cut at the start.
        const from = bins[0]?.from.getTime() ?? 0;
        return { ...row, buckets: row.buckets.map(week => ({ ...week, label: `${time.m.rulerWeek({ week: time.number(isoWeekUTC(week.start)) })}${week.start.getTime() >= from ? ` · ${format.monthDay(week.start)}` : ""}` })) };
    }, [scale, time, of, bins, format]);
    const pattern = wide === undefined || !several ? undefined : dayPattern(wide);
    const ticks = useMemo(() => scale === undefined || pattern === undefined ? scale : { ...scale, buckets: scale.buckets.map(bin => ({ ...bin, label: formatDatePattern(pattern, bin.start) })) }, [scale, pattern]);
    const pickDay = (event: MouseEvent<HTMLElement>) => {
        if (!several) return;
        const box = event.currentTarget.getBoundingClientRect(), at = scale?.bucketAtFrac((event.clientX - box.left) / box.width) ?? -1;
        if (at >= 0) board.toDay(bins[at]!.from);
    };
    // The plan day's badge is on the day itself: its bin, or, over bins under a day, the day over them.
    const over = several && of === "day" ? units?.buckets.findIndex(({ start: from, end }) => from.getTime() <= day.getTime() && day.getTime() < end.getTime()) ?? -1 : -1;
    return <Box css={[styles.head, styles.resourceHead]} data-allocation-resource-head="" data-allocation-panel={slot}>
        <Box data-head-caption="" css={styles.headCaption}><span>{captions[0]}</span><span>{captions[1]}</span></Box>
        <Box css={styles.ruler} data-allocation-days={several ? "" : undefined} onClick={pickDay}>
            {units !== undefined && <TimeRulerRow scale={units} styles={styles} band="units" owner="allocation" sticky={start} highlight={over < 0 ? undefined : over} />}
            {ticks !== undefined && <TimeRulerRow scale={ticks} styles={styles} band="ticks" owner="allocation" sticky={start} highlight={!several || over >= 0 ? undefined : binAt(bins, day)}
                marked={marked === undefined ? undefined : bin => bin.start.getTime() < marked.to.getTime() && bin.end.getTime() > marked.from.getTime()} />}
        </Box>
    </Box>;
}

/** The plan day's column, over several days; or the days what is selected is held for, from it on. */
export function DayColumn({ board, today }: { readonly board: PanelsBoard; readonly today: DaySpan | undefined }) {
    return today === undefined ? null : <Box css={board.styles.span} style={{ left: `${today.left * 100}%`, width: `${today.width * 100}%` }} data-allocation-span="" />;
}

/** The bins of time not read yet: one bar across them — over those a row has nothing outside, where it says which — unseen until the frame's reveal says so (#1398, CL4). */
export function PendingBar({ board, over = WHOLE }: { readonly board: PanelsBoard; readonly over?: DaySpan | undefined }) {
    const hidden = useRevealed() === false ? "" : undefined;
    return <Box css={board.styles.bar} style={{ left: `${over.left * 100}%`, width: `${over.width * 100}%` }} data-kind="pending" data-allocation-load-pending="" data-unrevealed={hidden} aria-hidden="true" />;
}
