/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The rows of a panel that books, in the Table (#2096), pure: one a booking of
 * the plan day, its allocations a line each and what they leave a line of its
 * own, and one a run of a lane's free bins, cut where a time band starts; in
 * the app's time bands and narrowed as the rail says
 * (`table-rows.ts`). What an allocation's resource has with it is read from
 * the stock's own steps (`stock.ts`); none of it is worked out here.
 *
 * @packageDocumentation
 */

import { StringType, equalFor, some, type option } from "@elaraai/east";
import { remainderOf } from "./actions.js";
import { amountsOf, laneTotals, overBins } from "./amounts.js";
import { binsOf, dayBins, endOf, type DayBins } from "./lane-time.js";
import { DAY, allocationWords, allocationsOf, compareDate, compareFloat, compareString, dayKey, type Booking, type Day } from "./model.js";
import { counted, lower } from "./nouns.js";
import { binNoun, dayText, loadLine, quantityText, startText, timeText, troubleText, type HolderBoard, type KindBoard } from "./panels-board.js";
import { sameDay, type Period } from "../shared/schedule/window.js";
import { binAt, landsOn, type StockStep, type StockView } from "./stock.js";
import { DEFAULT_BANDS, narrowBands, tableBands, type BandStart, type TableBand, type TableRow } from "./table-rows.js";

const sameKey = equalFor(StringType);
const HOUR_MS = 3_600_000;

/** What a panel's rows are made of. */
export interface PanelRowsArgs {
    /** The plan day, at UTC midnight. */
    readonly day: Date;
    /** The hours of a day the panel draws, and its bin, in milliseconds. */
    readonly hours: { readonly from: number; readonly to: number };
    readonly bin: number;
    /** Its lanes, in order, each with how far its bins are offset, in milliseconds. */
    readonly lanes: readonly { readonly key: string; readonly offset: number }[];
    /** The plan day's bookings, a row each. */
    readonly today: ReadonlyMap<string, Booking>;
    /** Every booking the board read: one of the day before may still have its lane. */
    readonly plan: Iterable<readonly [string, Booking]>;
    /** The time bands' starts. */
    readonly bands: readonly BandStart[];
    /** The bins of a panel run across, in place of its hours on the plan day: the period's, a band a day of it ({@link dayBands}), and a free run goes on from one into the next. */
    readonly across?: DayBins | undefined;
}

/**
 * The bands of a panel run across: a day each, whose hours are counted from the period's first.
 *
 * @param from - The period's first day, at UTC midnight
 * @param to - Its end
 * @returns The bands' starts, each named by its day
 */
export const dayBands = (from: Date, to: Date): BandStart[] =>
    Array.from({ length: Math.round((to.getTime() - from.getTime()) / DAY) }, (_, i) => ({ from: i * 24, label: some(dayText(new Date(from.getTime() + i * DAY))) }));

/** The bins of a lane that its bookings take, of a run of them. */
function takenBins(bookings: readonly Booking[], from: number, bin: number, count: number): boolean[] {
    const taken = Array<boolean>(count).fill(false);
    for (const booking of bookings) {
        const first = Math.floor((booking.at.getTime() - from) / bin);
        // One with an end has every bin it is drawn over, and one it only runs into: a booking there would be refused.
        const last = booking.end.type === "some" ? Math.max(first + binsOf(booking, bin), Math.ceil((endOf(booking, bin).getTime() - from) / bin)) : first + 1;
        for (let i = Math.max(0, first); i < Math.min(count, last); i++) taken[i] = true;
    }
    return taken;
}

/**
 * The plan day's rows: one a booking, and one a run of free bins of a lane, by time, a booking before a free run of the same
 * time, then by the lanes' order. A free run is over where a booking is, where the panel's bins end, and where a band starts.
 * Of a panel run across, the period's rows: a free run is a lane's bins with nothing in them, whatever the days it goes on into.
 *
 * @param args - The day, the panel's bins, its lanes, its bookings and the bands
 * @returns The rows
 */
export function panelRows({ day, hours, bin, lanes, today, plan, bands, across }: PanelRowsArgs): TableRow[] {
    const starts = bands.length === 0 ? DEFAULT_BANDS : bands, midnight = (across?.from ?? day).getTime(), closes = across === undefined ? midnight + DAY : midnight + across.count * bin;
    const bandOf = (at: number): number => starts.reduce((held, band, i) => compareFloat(band.from, (at - midnight) / HOUR_MS) <= 0 ? i : held, 0);
    const rows = [...today].map(([id, booking]): TableRow => ({
        // One that started before the period is in its first band.
        key: `booking:${id}`, lane: booking.lane, at: booking.at, slotAt: across !== undefined && booking.at.getTime() < midnight ? across.from : booking.at, booking: id, kind: booking.request.type === "none" ? "reserved" : "booking",
    }));
    const byLane = new Map<string, Booking[]>();
    for (const [, booking] of plan) { const there = byLane.get(booking.lane); if (there === undefined) byLane.set(booking.lane, [booking]); else there.push(booking); }
    const { from, count } = across ?? dayBins(day, hours, bin, today.values());
    for (const { key, offset } of lanes) {
        const opens = from.getTime() + offset, taken = takenBins(byLane.get(key) ?? [], opens, bin, count), startOf = (i: number) => opens + i * bin;
        const free = (i: number) => i < count && taken[i] === false && startOf(i) < closes;
        for (let i = 0; i < count;) {
            if (!free(i)) { i++; continue; }
            let end = i + 1;
            while (free(end) && (across !== undefined || bandOf(startOf(end)) === bandOf(startOf(i)))) end++;
            const at = new Date(startOf(i));
            rows.push({ key: `slot:${key}|${dayKey(at)}`, lane: key, at, slotAt: at, booking: undefined, kind: "free", until: new Date(startOf(end)) });
            i = end;
        }
    }
    const order = new Map(lanes.map(({ key }, i) => [key, i] as const)), place = (lane: string) => order.get(lane) ?? lanes.length;
    return rows.sort((a, b) => compareDate(a.at, b.at) || Number(a.kind === "free") - Number(b.kind === "free") || place(a.lane) - place(b.lane) || compareString(a.key, b.key));
}

/** What the rail shows of a panel's rows: the lanes, the resources and the requests; `none`, every one. */
export interface RowsShown { readonly lanes: option<ReadonlySet<string>>; readonly resources: option<ReadonlySet<string>>; readonly requests: option<ReadonlySet<string>> }

/**
 * The rows in their time bands, narrowed; a band with nothing in it is not drawn, as a panel draws its own hours alone.
 *
 * @param rows - The rows
 * @param today - The plan day as drafted
 * @param day - The plan day
 * @param bands - The bands' starts
 * @param shown - What the rail shows
 * @returns The bands
 */
export function panelBands(rows: readonly TableRow[], today: Day, day: Date, bands: readonly BandStart[], shown: RowsShown): TableBand[] {
    return narrowBands(tableBands(rows, today, day, bands.length === 0 ? DEFAULT_BANDS : bands), today, shown.lanes, shown.resources, shown.requests).filter(band => band.rows.length > 0);
}

/**
 * A band's line: `96 pal · 4 free`, its reservations said where it has some, and `· collapsed` when it is folded.
 *
 * @param band - The band
 * @param unit - The quantity's unit
 * @param collapsed - Whether it is folded
 * @param reserved - The board's word for what is held with nothing booked in it
 * @returns Its line
 */
export function panelBandLine(band: TableBand, unit: string, collapsed: boolean, reserved: string): string {
    return [quantityText(band.quantity, unit), ...(band.reserved > 0 ? [`${band.reserved} ${lower(reserved)}`] : []), `${band.free} free`, ...(collapsed ? ["collapsed"] : [])].join(" · ");
}

/** A row of a panel run across: how much of its booking is in each bin, how long it is, what is in no bin, and the bins of its that are over its lane's most. */
export interface AcrossLine { readonly amounts: string; readonly length: string; readonly left: string | undefined; readonly over: readonly string[] }

/**
 * A booking's row of a panel run across.
 *
 * @param kind - Its kind, with the bookings in the period
 * @param holder - Its lanes, as what they take, and the period's bins
 * @param booking - The booking
 * @returns Its words
 */
export function acrossLine(kind: Pick<KindBoard, "bin" | "today" | "across">, holder: Pick<HolderBoard, "bins" | "byKey" | "unit">, booking: Booking): AcrossLine {
    const { bins, unit } = holder, { bin } = kind, first = bins[0]?.from.getTime() ?? 0, from = Math.floor((booking.at.getTime() - first) / bin), long = binsOf(booking, bin), left = remainderOf(booking);
    const over = overBins(laneTotals(kind.today.plan.bookings.values(), booking.lane, bins, bin), holder.byKey.get(booking.lane)?.max ?? 0).filter(({ bin: at }) => at >= from && at < from + long);
    return {
        amounts: amountsOf(booking, bin).map(amount => quantityText(amount, "")).join(" · "), length: counted(long, binNoun(bin)),
        left: compareFloat(left, 0) > 0 ? quantityText(left, unit) : undefined, over: over.map(({ bin: at, by }) => `over max by ${quantityText(by, unit)} on ${startText(kind, bins[at]!.from)}`),
    };
}

// ── A booking's lines ──

/** What an allocation's figures are read from. */
export type FiguresHolder = Pick<HolderBoard, "stock" | "today" | "loads" | "stocked" | "byKey" | "unit" | "bins" | "kinds">;
/** The kind an allocation's booking is of, as its figures read it. */
export type FiguresKind = Pick<KindBoard, "slot" | "flow" | "held">;

/** A figure, and whether it says trouble, or that there is none to show. */
export interface Figure { readonly text: string; readonly tone: "danger" | "warning" | undefined; readonly quiet: boolean }
const figure = (text: string, danger = false): Figure => ({ text, tone: danger ? "danger" : undefined, quiet: false });
/** A landing past the time the board shows: its stock is not read there. */
const NOT_IN_VIEW: Figure = { text: "not in view", tone: undefined, quiet: true };

/** One line of a booking's row: an allocation, when it lands or is drawn, and what its resource then has. */
export interface AllocationLine {
    readonly key: string;
    readonly name: string;
    readonly quantity: number;
    /** When it lands, or is drawn. */
    readonly at: Date;
    /** What is there as it is drawn; `undefined` for one that lands. */
    readonly there: Figure | undefined;
    /** What is there with it, of the most, or what it leaves. */
    readonly figure: Figure;
    /** Whether it is not as the record holds it: how much, or when. */
    readonly draft: boolean;
}

/** A resource's stock where a time is in view: over the period, else over the plan day, whose hours the period's bins may leave out. */
export function stockAt(holder: Pick<HolderBoard, "stock" | "today" | "bins">, resource: string, at: Date, day: Date): StockView | undefined {
    return binAt(holder.bins, at) >= 0 ? holder.stock(resource) : sameDay(at, day) ? holder.today(resource) : undefined;
}

/** A booking's own step on a resource: what is there before it, and after. */
export function stepOf(view: StockView | undefined, kind: string, booking: string): StockStep | undefined {
    return view?.steps.find(({ move }) => sameKey(move.kind, kind) && sameKey(move.booking, booking));
}

/** What a resource has at a time, as its steps say it: after the last by then, else as the stretch opens. */
export function standingAt(view: StockView, at: Date): number {
    return view.steps.reduce((held, { move, after }) => compareDate(move.at, at) <= 0 ? after : held, view.opening);
}

/** The most a resource has from a move of its on to that day's end, as its steps say it: one that lands is in trouble where that is over (§5.10). */
export function peakFrom(view: StockView, step: StockStep): number {
    return view.steps.slice(view.steps.indexOf(step)).reduce((most, { move, after }) => sameDay(move.at, step.move.at) ? Math.max(most, after) : most, step.after);
}

/** What is there of the most it takes: `40 of 60 pal`; or, where the most it comes to is over that, `4 pal over`. */
export const ofMost = (has: number, max: number, unit: string, peak = has): Figure =>
    compareFloat(peak, max) > 0 ? figure(`${quantityText(peak - max, unit)} over`, true) : figure(`${quantityText(has, "")} of ${quantityText(max, unit)}`);

/** Whether an allocation is not as the record holds it: how much is on its resource, or when it lands. */
export function allocationDrafted(held: Day, id: string, booking: Booking, resource: string): boolean {
    const was = held.bookings.get(id), before = was?.allocations.get(resource), now = booking.allocations.get(resource);
    return was === undefined || before === undefined || now === undefined || compareFloat(before, now) !== 0 || compareDate(landsOn(was, resource), landsOn(booking, resource)) !== 0;
}

/**
 * A booking's allocations as its row's lines, the largest first: each with what its resource has with it, read from the
 * stock's own step of it — or, where the resources keep none, the day's load.
 *
 * @param kind - The booking's kind
 * @param holder - The resources its allocations are on
 * @param id - The booking's key
 * @param booking - The booking as drafted
 * @param day - The plan day
 * @returns A line an allocation
 */
export function allocationLines(kind: FiguresKind, holder: FiguresHolder, id: string, booking: Booking, day: Date): AllocationLine[] {
    return allocationsOf(booking).map(({ key, quantity }): AllocationLine => {
        const resource = holder.byKey.get(key), at = landsOn(booking, key), max = resource?.max ?? 0;
        const line = { key, name: resource?.label ?? key, quantity, at, draft: allocationDrafted(kind.held, id, booking, key) };
        if (!holder.stocked) {
            const load = loadLine(holder, day, key), tone = load?.tone.type;
            return { ...line, there: undefined, figure: { text: load?.text ?? "", tone: tone === "danger" || tone === "warning" ? tone : undefined, quiet: false } };
        }
        const view = stockAt(holder, key, at, day);
        if (view === undefined) return { ...line, there: kind.flow === "out" ? NOT_IN_VIEW : undefined, figure: NOT_IN_VIEW };
        // An allocation of nothing moves nothing: what stands there then is what it finds and leaves.
        const step = stepOf(view, kind.slot, id), standing = standingAt(view, at), before = step?.before ?? standing, after = step?.after ?? standing;
        if (kind.flow === "in") return { ...line, there: undefined, figure: ofMost(after, max, holder.unit, step === undefined ? after : peakFrom(view, step)) };
        const short = compareFloat(after, 0) < 0;
        return { ...line, there: figure(quantityText(Math.max(0, before), holder.unit), short),
            // No more is short of a draw than it is of: what others before it lack is theirs.
            figure: short ? figure(`${quantityText(Math.min(quantity, -after), holder.unit)} short`, true) : figure(quantityText(after, holder.unit)) };
    });
}

/**
 * How many 36px lines a booking's row takes: one an allocation, one more for what they leave unallocated, and one for a
 * booking on nothing.
 *
 * @param booking - The booking; `undefined` for a free row
 * @returns The lines, at least one
 */
export function rowLines(booking: Booking | undefined): number {
    if (booking === undefined || booking.allocations.size === 0) return 1;
    return booking.allocations.size + (compareFloat(remainderOf(booking), 0) > 0 ? 1 : 0);
}

/**
 * What is wrong with a booking's resources on the plan day, in words: each one's first trouble of the day, or, where the
 * resources keep no stock, more on it than its most or a hold running into its next job.
 *
 * @param holder - The resources
 * @param booking - The booking
 * @param day - The plan day
 * @param reserved - The board's word for a reservation
 * @returns A line a resource in trouble; none, and its Status says no Check
 */
export function rowTroubles(holder: Pick<HolderBoard, "today" | "loads" | "stocked" | "byKey" | "unit">, booking: Booking, day: Date, reserved: string): string[] {
    return [...booking.allocations.keys()].flatMap((key): string[] => {
        const resource = holder.byKey.get(key), name = resource?.label ?? key;
        if (holder.stocked) { const trouble = troubleText(holder.today(key), holder.unit, "day"); return trouble === undefined ? [] : [`${name}: ${trouble}`]; }
        const load = holder.loads?.get(key);
        if (resource === undefined || load === undefined) return [];
        const line = allocationWords().line(day, resource, load, holder.unit, lower(reserved));
        return line.over || line.overlap ? [`${name}: ${line.text}`] : [];
    });
}

/**
 * When an allocation lands, as its bin of the resources' panel says it (§5.10): `08:00–12:00` where the board shows its day,
 * else its day, `Tue 11`.
 *
 * @param holder - The resources' bins over the period
 * @param at - When it lands
 * @param day - The plan day
 * @param period - The period in view
 * @returns The words
 */
export function landingText(holder: Pick<HolderBoard, "bins">, at: Date, day: Date, period: Period): string {
    if (period !== "day" || !sameDay(at, day)) return dayText(at);
    const bin = holder.bins[binAt(holder.bins, at)];
    return bin === undefined ? timeText(at) : binText(bin);
}

/** A bin of a day, in words: `08:00–12:00`, one that ends the day at `24:00`. */
export const binText = ({ from, to }: { readonly from: Date; readonly to: Date }): string => `${timeText(from)}–${sameDay(from, to) ? timeText(to) : "24:00"}`;
