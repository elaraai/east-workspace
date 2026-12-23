/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Box, Button, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCalendarWeek, faCaretDown, faChevronLeft, faChevronRight } from "@fortawesome/free-solid-svg-icons";
import { DateTimeType, equalFor } from "@elaraai/east";
import { SliceEditPopover, useFormatters, type Formatters } from "@elaraai/east-ui-components";
import { useSlotStyles } from "@elaraai/east-ui-components/internal";
import { Seg } from "../schedule/segments.js";
import { DAY, dayStart, weekStart } from "../schedule/window.js";
import { isoWeekUTC, shiftCalendar, type TimeResolution } from "./scale.js";
import { useNow } from "./now-line.js";

type Period = TimeResolution;
type Panel = "day" | "week" | "month" | "year" | "range";
const NO_DATES: readonly Date[] = [];
const DAY_WEEK = [{ key: "day", label: "Days" }, { key: "week", label: "Weeks" }] as const;
const RANGE = { key: "range", label: "Range" } as const;
const DAY_WEEK_RANGE = [...DAY_WEEK, RANGE] as const;
/** The day panels a navigator offers where its host names none: Days and Weeks. */
const DAYS_AND_WEEKS: readonly ("day" | "week")[] = ["day", "week"];
/** The day panel wanted where it is offered, else the first offered (east-workspace#1844). */
const offeredPanel = (wanted: "day" | "week", offered: readonly ("day" | "week")[]): "day" | "week" => offered.includes(wanted) ? wanted : offered[0] ?? wanted;
const firstPanel = (period: Period, initial?: "day" | "week"): Panel => period === "year" ? "year" : period === "month" || period === "quarter" ? "month" : initial ?? (period === "week" ? "week" : "day");
const monthStart = (date: number) => { const d = new Date(date); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };
/** Whether two days, or two weeks' first days, are one: East's own equality (#1650). */
const sameDate = equalFor(DateTimeType);

/** Cached widest formatted sample strings per locale/formatter so step arrows stay stationary across dates. */
interface NavigatorSizerSamples {
    readonly dateTime: string;
    readonly dateTimeRange: string;
    readonly weekdayDate: string;
    readonly monthYear: string;
    readonly year: string;
    readonly fullRange: string;
    readonly weekRange: string;
}

const sizerCache = new WeakMap<Formatters, NavigatorSizerSamples>();

function widestOf(values: readonly string[]): string {
    let best = values[0] ?? "";
    for (let i = 1; i < values.length; i += 1) {
        if (values[i]!.length > best.length) best = values[i]!;
    }
    return best;
}

function sizerSamples(format: Formatters): NavigatorSizerSamples {
    const cached = sizerCache.get(format);
    if (cached !== undefined) return cached;
    // Probe all 12 months (using day 28 so every month has a two-digit day) in format context (not standalone `month`,
    // which differs from format-context abbreviations in locales like `de-DE` where standalone "Sep" becomes "Sept.").
    const monthLengths: { month: number; len: number }[] = [];
    const monthYears: string[] = [];
    for (let m = 0; m < 12; m += 1) {
        const probe = new Date(Date.UTC(2028, m, 28, 23, 59));
        monthYears.push(format.monthYear(probe));
        monthLengths.push({ month: m, len: format.dateTime(probe).length });
    }
    monthLengths.sort((a, b) => b.len - a.len || a.month - b.month);
    const widestMonthIndex = monthLengths[0]?.month ?? 8;
    const secondWidestMonthIndex = monthLengths[1]?.month ?? (widestMonthIndex === 11 ? 10 : widestMonthIndex + 1);
    const weekdayDates = Array.from({ length: 7 }, (_, i) => format.weekdayDate(new Date(Date.UTC(2028, widestMonthIndex, 22 + i))));
    // Pair the two widest distinct months in the SAME year so every same-year day/week/month step stays locked to one
    // width without inflating the toolbar fold budget for the rare Dec -> Jan cross-year label.
    const earlierMonth = Math.min(widestMonthIndex, secondWidestMonthIndex);
    const laterMonth = Math.max(widestMonthIndex, secondWidestMonthIndex);
    const a26 = new Date(Date.UTC(2026, earlierMonth, 28));
    const b26 = new Date(Date.UTC(2026, laterMonth, 28));
    const widestTime = new Date(Date.UTC(2026, widestMonthIndex, 28, 23, 59));
    const fullRange = format.range(a26, b26);
    const samples: NavigatorSizerSamples = {
        dateTime: format.dateTime(widestTime),
        dateTimeRange: `${format.dateTime(widestTime)} – ${format.dateTime(widestTime)}`,
        weekdayDate: widestOf(weekdayDates),
        monthYear: widestOf(monthYears),
        year: format.year(a26),
        fullRange,
        weekRange: `W${format.number(53)} · ${fullRange}`,
    };
    sizerCache.set(format, samples);
    return samples;
}

/**
 * Worst-case formatted label text for reserving a stable trigger width between `<` and `>` arrows.
 * Returns `undefined` in `compact` mode (no toolbar arrows) and `shortLabel` mode (tight toolbar fallback where
 * preserving arrow room takes precedence over worst-case sizer padding).
 *
 * @param args - Formatter and display mode flags for the current navigator trigger
 * @returns Invisible sizer text, or `undefined` when width reservation is disabled
 */
export function timeNavigatorSizer(args: {
    readonly format: Formatters;
    readonly period: Period;
    readonly compact: boolean;
    readonly shortLabel: boolean;
    readonly hasRangeLabel: boolean;
    readonly rangeSizer?: string | undefined;
}): string | undefined {
    const { format, period, compact, shortLabel, hasRangeLabel, rangeSizer } = args;
    if (compact || shortLabel) return undefined;
    const s = sizerSamples(format);
    if (hasRangeLabel) return rangeSizer ?? (period === "hour" ? s.dateTimeRange : s.fullRange);
    if (period === "hour") return s.dateTime;
    if (period === "day") return s.weekdayDate;
    if (period === "week") return s.weekRange;
    if (period === "year") return s.year;
    return s.monthYear;
}

/** A host's own step of its navigator's arrows: where each has anywhere to go, and the step. */
export interface TimeNavigatorStep {
    /** Whether there is anywhere earlier to step to. */
    readonly back: boolean;
    /** Whether there is anywhere later to step to. */
    readonly forward: boolean;
    /** Steps the host's dates: `-1` earlier, `1` later. */
    readonly go: (direction: -1 | 1) => void;
}

/** Internal controlled time navigation. The host retains its Slice, records and view unit. */
export interface TimeNavigatorProps {
    date: number;
    period: Period;
    sunday: boolean;
    onChange: (date: number) => void;
    now?: Date;
    compact?: boolean;
    /**
     * The short label between the arrows (#1740): what a row short of room keeps before its arrows go, words giving way
     * before a control does. `compact` takes the arrows too.
     */
    shortLabel?: boolean;
    /**
     * How many of its periods an arrow steps (#1740): a host whose window spans several steps its whole length, a
     * screenful — a week of days by a week. One period where left out.
     */
    stride?: number;
    /**
     * The host's own step (#1740): given, an arrow asks the host to step — which may stop short, at the end of what it
     * has to show — and is disabled, saying why, where the host has nowhere to go that way. Left out, an arrow moves
     * `date` by `stride` periods through `onChange`.
     */
    step?: TimeNavigatorStep | undefined;
    /** Optional hard lower/upper UTC bounds in epoch ms (#1985) disabling out-of-range dates in the picker. */
    bounds?: { readonly min: number | undefined; readonly max: number | undefined } | undefined;
    /** A truthful visible/custom range may replace the anchor's label. */
    rangeLabel?: string | undefined;
    /** Optional short/compact replacement label (e.g. `Q3 2026` in `Plan.axis.period` quarter mode). */
    shortRangeLabel?: string | undefined;
    /** Optional worst-case sample string for a custom `rangeLabel` format so toolbar step arrows stay stationary. */
    rangeSizer?: string | undefined;
    /**
     * The window's last instant, where it spans several periods — the Plan's window of buckets (#1680's review): the
     * short label names the periods from `date`'s to this one's, as `rangeLabel` names the range. Left out, the window
     * is the one period `date` is in.
     */
    end?: number | undefined;
    label?: string;
    scope: string;
    /** Weekly records open on their weeks, even while the main shows one day. */
    initialPanel?: "day" | "week";
    /** Read just the open month's week statuses. Closing/unmounting releases them. */
    onWeeks?: (dates: readonly Date[]) => void;
    weekMarker?: (date: Date) => ReactNode;
    /** A mark in each day of the day panel — a day record's status (Published · Draft · Not started), read for the open month through `onWeeks`. */
    dayMarker?: (date: Date) => ReactNode;
    legend?: ReactNode;
    /** Final toolbar fold: view controls share the same reachable popover. */
    controls?: ReactNode;
    /** The host's existing Slice editor; no second range state lives here. */
    rangeEditor?: ReactNode;
    /** Told when Today is pressed, after its date is chosen: a host that shows the time of day brings the now line into view (#1398). */
    onToday?: (() => void) | undefined;
    /**
     * The panels the popover offers of its Days and Weeks (east-workspace#1844): a host whose dates are days alone
     * offers its days alone. With one, and no `rangeEditor`, no Choose by strip is drawn. Days and Weeks where left out.
     */
    panels?: readonly ("day" | "week")[] | undefined;
    /**
     * Marks the trigger while `date` is not the viewer's today (east-workspace#1844): `data-away` on it, which the
     * recipe tints. Today is `now`'s day, the clock's where no `now` is given. Unmarked where left out.
     */
    marksAway?: boolean | undefined;
    /**
     * Names the trigger with the date it shows (east-workspace#1844) — `Choose date, Sat, Dec 12, 2026`, its label then
     * its full label — so its name says the day in every form, its icon alone among them. Its label alone where left out.
     */
    namesDate?: boolean | undefined;
    /**
     * Draws the compact form's trigger as the calendar icon alone, as one holding `controls` is (east-workspace#1844):
     * for a host whose short label tells its row nothing a narrower form needs. Left out, a compact trigger without
     * `controls` shows its short label.
     */
    compactIcon?: boolean | undefined;
    /**
     * Says drafts stand at dates the host is not showing (east-workspace#1844): the pending dot in the trigger, and these
     * words after its name for a screen reader — `Unsaved changes at days not shown`. No dot where left out.
     */
    pending?: string | undefined;
}

/**
 * Test-only probe — lets "a navigator drawn again draws with the styles made once for the theme" be asserted as the
 * styles each render draws with (#1398, CL9). `undefined` outside tests.
 */
let navigatorStylesProbe: ((styles: object) => void) | undefined;
/**
 * Install (or clear) the navigator styles probe. Test use only.
 *
 * @param fn - Called with the styles a navigator draws with, each time it renders; `undefined` clears it
 */
export function setNavigatorStylesProbe(fn: ((styles: object) => void) | undefined): void {
    navigatorStylesProbe = fn;
}

/** One date/range trigger between arrows, with the same Today action in every popup. */
export function TimeNavigator({ date, period, sunday, onChange, now: givenNow, compact = false, shortLabel = false, stride = 1, step, bounds, rangeLabel, shortRangeLabel, rangeSizer, end, label = "Choose date", scope, initialPanel, onWeeks, weekMarker, dayMarker, legend, controls, rangeEditor, onToday, panels, marksAway = false, namesDate = false, compactIcon = false, pending }: TimeNavigatorProps) {
    const format = useFormatters();
    const now = useNow(givenNow);
    // Its styles made once for the theme (#1398, CL9): the navigator draws again with every step of its builder's dates.
    const styles = useSlotStyles("timeNavigator");
    navigatorStylesProbe?.(styles);
    // The day panel it opens on, of those it offers (#1844): its host's, else its period's.
    const dayInitial = offeredPanel(initialPanel ?? (period === "week" ? "week" : "day"), panels ?? DAYS_AND_WEEKS);
    const ranged = rangeEditor !== undefined;
    // The Choose by strip's choices: the day panels offered, then Range where the host gives its editor.
    const units = useMemo(() => panels === undefined ? (ranged ? DAY_WEEK_RANGE : DAY_WEEK)
        : [...DAY_WEEK.filter(item => panels.includes(item.key)), ...(ranged ? [RANGE] : [])], [panels, ranged]);
    const [open, setOpen] = useState(false);
    const [month, setMonth] = useState(() => monthStart(date));
    const [panel, setPanel] = useState<Panel>(firstPanel(period, dayInitial));
    const [dayPanel, setDayPanel] = useState<"day" | "week">(dayInitial);
    // The panel the viewer chose last, which the popover opens on again (#1740): one choice a navigator, kept while it is mounted.
    const [chosen, setChosen] = useState<"day" | "week" | "range" | undefined>(undefined);
    const current = dayStart(date);
    const start = weekStart(current, sunday);
    const today = dayStart(now);
    const year = new Date(month).getUTCFullYear();
    const yearBase = Math.floor(year / 12) * 12;
    const weeks = useMemo(() => {
        const first = weekStart(new Date(month), sunday).getTime();
        const end = shiftCalendar(new Date(month), "month", 1).getTime();
        return Array.from({ length: Math.ceil((end - first) / (7 * DAY)) }, (_, i) => new Date(first + i * 7 * DAY));
    }, [month, sunday]);
    useEffect(() => {
        if (!open || (panel !== "day" && panel !== "week") || onWeeks === undefined) return;
        onWeeks(weeks);
        return () => onWeeks(NO_DATES);
    }, [open, panel, weeks, onWeeks]);
    const changeOpen = (next: boolean) => {
        setOpen(next);
        if (next) {
            setMonth(monthStart(date));
            // The panel chosen last, where the period's own first panel is one of the choices: a month's or a year's
            // grid is its period's, whatever was chosen at days.
            const initial = chosen === "day" || chosen === "week" ? chosen : dayInitial;
            const first = firstPanel(period, initial);
            setDayPanel(initial);
            setPanel(chosen === "range" && rangeEditor !== undefined && (first === "day" || first === "week") ? "range" : first);
        }
    };
    const commit = (next: number) => { onChange(next); setOpen(false); };
    const choose = (next: number) => {
        let target = dayStart(next).getTime() + date - current.getTime();
        if (bounds?.min !== undefined && target < bounds.min) target = bounds.min;
        if (bounds?.max !== undefined && target >= bounds.max) target = bounds.max - 1;
        commit(target);
    };
    const move = (direction: -1 | 1) => {
        if (step === undefined) return commit(shiftCalendar(new Date(date), period, direction * stride).getTime());
        step.go(direction);
        setOpen(false);
    };
    // What an arrow steps, as its name says it: one period, or the several of a screenful.
    const stepped = stride === 1 ? period : `${stride} ${period}s`;
    // An arrow with nowhere to go is disabled, and says why (#1740): only a host that steps its own dates knows.
    const earlier = step !== undefined && !step.back ? { disabled: true, title: "No earlier dates" } : {};
    const later = step !== undefined && !step.forward ? { disabled: true, title: "No later dates" } : {};
    const weekNumber = (d: Date) => `W${format.number(isoWeekUTC(new Date(d.getTime() + 3 * DAY)))}`;
    const weekLabel = (d: Date) => `${weekNumber(d)} · ${format.range(d, new Date(d.getTime() + 6 * DAY))}`;
    const fullLabel = rangeLabel ?? (period === "hour" ? format.dateTime(new Date(date)) : period === "day" ? format.weekdayDate(current) : period === "week" ? weekLabel(start) : period === "year" ? format.year(current) : format.monthYear(current));
    // The short label stays narrower than the full range while carrying the month and year (#1820):
    // a single week names its week beside its month and year (`W5 · Jan 2028`), and a multi-week span
    // names its month range (`Nov 2026`, `Oct – Nov 2026`, `Dec 2026 – Jan 2027`).
    const last = dayStart(end ?? date);
    const lastWeek = weekStart(last, sunday);
    const shortText = shortRangeLabel ?? (period === "week"
        ? (sameDate(lastWeek, start)
            ? `${weekNumber(start)} · ${format.periodRange(current, last, "month")}`
            : format.periodRange(current, last, "month"))
        : format.periodRange(current, last, period === "hour" || period === "day" ? "day" : period === "year" ? "year" : "month"));
    const browse = (step: number) => setMonth(shiftCalendar(new Date(month), panel === "year" || panel === "month" ? "year" : "month", step * (panel === "year" ? 12 : 1)).getTime());
    const heading = panel === "year" ? `${format.year(new Date(Date.UTC(yearBase, 0, 1)))}–${format.year(new Date(Date.UTC(yearBase + 11, 0, 1)))}` : panel === "month" ? format.year(new Date(month)) : format.monthYear(new Date(month));
    // In the toolbar's row, the trigger and the arrows beside it stand as tall as every control there (`sm`, 28px, ruled
    // 23 Oct 2026); the popover's own buttons keep its density. When the toolbar arrows are shown (`!compact`), only the
    // popover header arrows browse the calendar (#1819); in `compact` mode the toolbar hides its arrows, so the popover
    // footer keeps them reachable on narrow viewports.
    const arrows = <>
        <Button size="xs" variant="ghost" aria-label={`Previous ${stepped}`} {...earlier} onClick={() => move(-1)}><FontAwesomeIcon icon={faChevronLeft} /></Button>
        <Button size="xs" variant="ghost" aria-label={`Next ${stepped}`} {...later} onClick={() => move(1)}><FontAwesomeIcon icon={faChevronRight} /></Button>
    </>;
    const sizerText = timeNavigatorSizer({
        format,
        period,
        compact,
        shortLabel,
        hasRangeLabel: rangeLabel !== undefined,
        rangeSizer,
    });
    // Where its host asks (#1844): marked away from today, named with its date, its drafts at dates not shown said by a
    // dot and after its name.
    const away = marksAway && !sameDate(current, today);
    const named = [label, ...(namesDate ? [fullLabel] : []), ...(pending === undefined ? [] : [pending])].join(", ");
    const dot = pending === undefined ? null : <Box as="span" css={styles.pending} aria-hidden="true" data-time-pending="" />;
    const overlapsBounds = (lo: number, hi: number): boolean => (
        bounds === undefined
        || ((bounds.min === undefined || hi > bounds.min) && (bounds.max === undefined || lo < bounds.max))
    );
    const browseStart = panel === "year" ? Date.UTC(yearBase, 0, 1) : panel === "month" ? Date.UTC(year, 0, 1) : month;
    const browseEnd = panel === "year" ? Date.UTC(yearBase + 12, 0, 1) : panel === "month" ? Date.UTC(year + 1, 0, 1) : shiftCalendar(new Date(month), "month", 1).getTime();
    const canBrowseBack = bounds?.min === undefined || browseStart > bounds.min;
    const canBrowseForward = bounds?.max === undefined || browseEnd < bounds.max;
    const todayAllowed = overlapsBounds(today.getTime(), today.getTime() + DAY);
    const picker = <SliceEditPopover open={open} onOpenChange={changeOpen} label={label}
        trigger={<Button size="sm" variant="ghost" css={styles.trigger} aria-label={named} title={fullLabel} data-time-trigger="" data-away={away ? "" : undefined}>
            {compact && (controls !== undefined || compactIcon) ? <><FontAwesomeIcon icon={faCalendarWeek} data-time-icon="" />{dot}</> : <><Box as="span" css={styles.label} data-time-label="" data-time-sizer={sizerText}>{compact || shortLabel ? shortText : fullLabel}</Box>{dot}<FontAwesomeIcon icon={faCaretDown} /></>}
        </Button>}
        footLeft={compact ? <Box css={styles.footer}>{arrows}</Box> : undefined}
        footActions={<Button size="xs" variant="solid" disabled={!todayAllowed} onClick={() => { choose(today.getTime()); onToday?.(); }}>Today</Button>}>
        <Box css={styles.body} data-time-picker={scope} data-time-panel={panel}>
            {panel !== "range" && <Box css={styles.header}>
                <Button size="xs" variant="ghost" disabled={!canBrowseBack} aria-label={`Previous ${panel === "year" ? "12 years" : panel === "month" ? "year" : "month"}`} onClick={() => browse(-1)}><FontAwesomeIcon icon={faChevronLeft} /></Button>
                <Button size="xs" variant="ghost" css={styles.heading} aria-label={panel === "year" ? "Choose month" : panel === "month" ? "Choose year" : "Choose month"} onClick={() => setPanel(panel === "month" ? "year" : "month")}>{heading}<FontAwesomeIcon icon={faCaretDown} /></Button>
                <Button size="xs" variant="ghost" disabled={!canBrowseForward} aria-label={`Next ${panel === "year" ? "12 years" : panel === "month" ? "year" : "month"}`} onClick={() => browse(1)}><FontAwesomeIcon icon={faChevronRight} /></Button>
            </Box>}
            {(panel === "day" || panel === "week" || ranged) && units.length > 1 && <Seg label="Choose by" name="picker-unit" scope={scope} fullWidth items={units} active={panel} onPick={next => { if (next !== "range") setDayPanel(next); setPanel(next); setChosen(next); }} />}
            {panel === "range" && rangeEditor}
            {panel === "week" && <Box css={styles.weeks}>{weeks.map(week => {
                const disabled = !overlapsBounds(week.getTime(), week.getTime() + 7 * DAY);
                return <chakra.button key={week.getTime()} type="button" css={styles.week} disabled={disabled}
                    {...{ [`data-${scope}-picker-week`]: week.toISOString().slice(0, 10) }} data-time-week={week.getTime()}
                    data-selected={sameDate(week, start) ? "" : undefined} aria-pressed={sameDate(week, start)}
                    aria-current={sameDate(week, weekStart(now, sunday)) ? "date" : undefined}
                    onClick={() => choose(week.getTime() + current.getTime() - start.getTime())}>
                    {weekMarker?.(week)}{weekLabel(week)}
                </chakra.button>;
            })}</Box>}
            {panel === "day" && <Box css={styles.days}>
                {Array.from({ length: 7 }, (_, i) => <Box key={i} css={styles.weekday}>{format.weekday(new Date(weeks[0]!.getTime() + i * DAY))}</Box>)}
                {weeks.flatMap(week => Array.from({ length: 7 }, (_, i) => new Date(week.getTime() + i * DAY))).map(day => {
                    const disabled = !overlapsBounds(day.getTime(), day.getTime() + DAY);
                    return <chakra.button key={day.getTime()} type="button" css={styles.day} disabled={disabled}
                        aria-label={format.weekdayDate(day)} aria-pressed={sameDate(day, current)} aria-current={sameDate(day, today) ? "date" : undefined}
                        data-time-day={day.getTime()} data-selected={sameDate(day, current) ? "" : undefined} data-outside={day.getUTCMonth() !== new Date(month).getUTCMonth() ? "" : undefined}
                        onClick={() => choose(day.getTime())}>{format.number(day.getUTCDate())}
                        {dayMarker !== undefined && <Box as="span" css={styles.dayMark} data-time-daymark="">{dayMarker(day)}</Box>}</chakra.button>;
                })}
            </Box>}
            {panel === "month" && <Box css={styles.choices}>{Array.from({ length: 12 }, (_, i) => {
                const disabled = !overlapsBounds(Date.UTC(year, i, 1), Date.UTC(year, i + 1, 1));
                return <chakra.button key={i} type="button" css={styles.choice} disabled={disabled}
                    aria-label={format.monthYear(new Date(Date.UTC(year, i, 1)))} data-time-month={i}
                    data-selected={current.getUTCFullYear() === year && current.getUTCMonth() === i ? "" : undefined}
                    onClick={() => {
                        if (period === "month" || period === "quarter") choose(shiftCalendar(current, "month", (year - current.getUTCFullYear()) * 12 + i - current.getUTCMonth()).getTime());
                        else { setMonth(Date.UTC(year, i, 1)); setPanel(dayPanel); }
                    }}>{format.month(new Date(Date.UTC(year, i, 1)))}</chakra.button>;
            })}</Box>}
            {panel === "year" && <Box css={styles.choices}>{Array.from({ length: 12 }, (_, i) => yearBase + i).map(y => {
                const disabled = !overlapsBounds(Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1));
                return <chakra.button key={y} type="button" css={styles.choice} disabled={disabled}
                    data-selected={current.getUTCFullYear() === y ? "" : undefined} onClick={() => { if (period === "year") choose(shiftCalendar(current, "year", y - current.getUTCFullYear()).getTime()); else { setMonth(Date.UTC(y, new Date(month).getUTCMonth(), 1)); setPanel("month"); } }}>{format.year(new Date(Date.UTC(y, 0, 1)))}</chakra.button>;
            })}</Box>}
            {(panel === "week" || (panel === "day" && dayMarker !== undefined)) && legend !== undefined && <Box css={styles.legend}>{legend}</Box>}
            {controls !== undefined && <Box css={styles.controls}>{controls}</Box>}
        </Box>
    </SliceEditPopover>;
    return <Box css={styles.root} data-time-navigation={scope} data-time-period={period} data-time-anchor={date}>
        {!compact && <Button size="sm" variant="ghost" aria-label={`Previous ${stepped}`} {...earlier} onClick={() => move(-1)}><FontAwesomeIcon icon={faChevronLeft} /></Button>}
        {picker}
        {!compact && <Button size="sm" variant="ghost" aria-label={`Next ${stepped}`} {...later} onClick={() => move(1)}><FontAwesomeIcon icon={faChevronRight} /></Button>}
    </Box>;
}
