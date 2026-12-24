/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A panel's summary (#2113), pure: what the app's function is asked of a panel
 * — its columns, the bookings as drafted, what each resource has in each
 * column, and each stocked one's course — and what its answer is drawn by: a
 * bar a column, against its own capacity or the panel's fullest column.
 *
 * A panel that runs across asks of its bins, one that runs down of its lanes.
 * The figures are the board's own, the ones its rows show.
 *
 * What is asked is compared before it is written: encoding a period's bookings
 * is the cost, so a render that moved none of it asks nothing again.
 *
 * @packageDocumentation
 */

import { ArrayType, DictType, FloatType, SortedMap, StringType, encodeBeast2For, equalFor, none, some, type EastType, type ValueTypeOf } from "@elaraai/east";
import { AllocationSummaryColumnType, AllocationSummaryContextTypeFor, type AllocationSummaryNoteType, type AllocationSummaryType } from "@elaraai/e3-ui/internal";
import type { BarRing } from "../shared/bars/stacked-bar.js";
import { resolveStages, stackCeiling, stackTotal, stageAmount, type BarValues, type ResolvedBarStage } from "../shared/bars/stages.js";
import type { Range } from "../shared/schedule/window.js";
import { laneTotals } from "./amounts.js";
import { compareDate, compareFloat, compareString, type Booking, type Context, type Panel, type StockCourse } from "./model.js";
import type { HolderBoard, KindBoard } from "./panels-board.js";
import { landsOn, type StockView } from "./stock.js";

/** A summary's height at the head of its panel's rows, its rule included: with its bars at their full height, and folded (px). */
export const SUMMARY_OPEN = 96, SUMMARY_FOLDED = 28;

/** A panel's summary, as the payload carries it. */
export type SummaryValue = Extract<Panel["summary"], { type: "some" }>["value"];
/** One column of a panel. */
export type SummaryColumn = ValueTypeOf<typeof AllocationSummaryColumnType>;
/** What the app's function answers. */
type SummaryAnswer = ValueTypeOf<typeof AllocationSummaryType>;
/** The few words that sum a summary up. */
export type SummaryNote = { readonly text: string; readonly tone: "danger" | "warning" | undefined };

const sameKey = equalFor(StringType), sameColumns = equalFor(ArrayType(AllocationSummaryColumnType)), sameFigures = equalFor(DictType(StringType, ArrayType(FloatType)));

/** One kind's bookings on a panel: its own map, and the time of it the panel shows where the map holds more. */
interface SummaryBookings { readonly slot: string; readonly rowType: EastType; readonly bookings: SortedMap<string, Booking>; readonly over: Range | undefined }

/** What a panel's summary is worked out from. */
export interface SummaryAsk {
    readonly slot: string;
    readonly summary: SummaryValue;
    readonly day: Date;
    readonly columns: SummaryColumn[];
    readonly events: readonly SummaryBookings[];
    readonly resources: Context["resources"];
    /** A figure a column, by resource. */
    readonly figures: SortedMap<string, number[]>;
    /** Each stocked resource's stock through the time the panel shows. */
    readonly courses: readonly (readonly [string, StockView])[];
    readonly unit: string;
}

/** Each lane a panel that runs down shows. */
const lanesOf = (kind: KindBoard): KindBoard["value"]["lanes"] => {
    const { keys } = kind.lanesShown;
    return keys.type === "some" ? kind.value.lanes.filter(({ key }) => keys.value.has(key)) : kind.value.lanes;
};

/** A figure a column for every resource of a slot. */
const figuresOf = (holder: HolderBoard, of: (resource: string) => readonly number[]): SortedMap<string, number[]> =>
    new SortedMap(holder.resources.map(({ key }): [string, number[]] => [key, [...of(key)]]), compareString);

/** Each stocked resource's stock, by a view of it. */
const coursesOf = (holder: HolderBoard, view: (resource: string) => StockView | undefined): SummaryAsk["courses"] =>
    holder.resources.flatMap(({ key }) => { const seen = view(key); return seen === undefined ? [] : [[key, seen] as const]; });

/**
 * What a panel's summary is asked.
 *
 * @param panel - The panel
 * @param day - The plan day
 * @param kind - The kind that books into it; `undefined` for a panel that holds
 * @param holder - What the bookings are allocated to: the panel's own resources, or its neighbour's
 * @returns What it is asked; `undefined` for a panel with no summary
 */
export function summaryAsk(panel: Panel, day: Date, kind: KindBoard | undefined, holder: HolderBoard): SummaryAsk | undefined {
    if (panel.summary.type !== "some") return undefined;
    const kinds = kind === undefined ? holder.kinds : [kind], first = kinds[0]!, common = { slot: panel.slot, summary: panel.summary.value, day, resources: first.context.resources, unit: holder.unit };
    const events = (over: Range | undefined): SummaryBookings[] => kinds.map(({ slot, domain, plan, today }) => ({ slot, rowType: domain.rowType, bookings: over === undefined ? today.plan.bookings : plan.bookings, over }));
    if (kind !== undefined && !kind.across) {
        const lanes = lanesOf(kind), at = new Map(lanes.map(({ key }, i) => [key, i] as const)), puts = new Map<string, number[]>();
        for (const { lane, allocations } of kind.today.plan.bookings.values()) {
            const column = at.get(lane);
            if (column === undefined) continue;
            for (const [resource, quantity] of allocations) {
                const own = puts.get(resource) ?? lanes.map(() => 0);
                own[column] = own[column]! + quantity;
                puts.set(resource, own);
            }
        }
        const hour = 3_600_000, from = new Date(day.getTime() + panel.hours.from * hour), to = new Date(day.getTime() + panel.hours.to * hour), nothing = lanes.map(() => 0);
        return { ...common, events: events(undefined), columns: lanes.map(({ key }) => ({ lane: some(key), from, to })), figures: figuresOf(holder, key => puts.get(key) ?? nothing), courses: coursesOf(holder, holder.today) };
    }
    const { bins } = holder, columns = bins.map(({ from, to }): SummaryColumn => ({ lane: none, from, to })), nothing = bins.map(() => 0);
    if (kind !== undefined) {
        const bookings = [...kind.today.plan.bookings.values()];
        return { ...common, events: events(undefined), columns, figures: figuresOf(holder, key => laneTotals(bookings, key, bins, kind.bin)), courses: [] };
    }
    if (holder.stocked) {
        const over = bins[0] === undefined ? undefined : { from: bins[0].from, to: bins[bins.length - 1]!.to };
        return { ...common, events: events(over), columns, figures: figuresOf(holder, key => holder.stock(key)?.figures ?? nothing), courses: coursesOf(holder, holder.stock) };
    }
    // What keeps no stock has the plan day's load, for as long as it is held.
    return { ...common, events: events(undefined), columns, courses: [], figures: figuresOf(holder, key => {
        const load = holder.loads?.get(key), held = load?.hold.type === "some" ? load.hold.value : undefined;
        return load === undefined || held === undefined ? nothing : bins.map(({ from, to }) => compareDate(from, held.to) < 0 && compareDate(to, held.from) > 0 ? load.fill : 0);
    }) };
}

/** Whether two summaries are asked the same: the bookings, and each course, by what they were made as, never read again. */
export function sameAsk(a: SummaryAsk, b: SummaryAsk): boolean {
    return Object.is(a.summary, b.summary) && compareDate(a.day, b.day) === 0 && Object.is(a.resources, b.resources) && sameKey(a.unit, b.unit)
        && a.events.length === b.events.length && a.events.every(({ bookings }, i) => Object.is(bookings, b.events[i]!.bookings))
        && a.courses.length === b.courses.length && a.courses.every(([, view], i) => Object.is(view, b.courses[i]![1]))
        && sameColumns(a.columns, b.columns) && sameFigures(a.figures, b.figures);
}

/** Whether a booking has any of its time, or of its landings, in a stretch of it. */
function within(booking: Booking, { from, to }: Range): boolean {
    const until = booking.end.type === "some" ? booking.end.value : booking.at, inside = (at: Date) => compareDate(at, from) >= 0 && compareDate(at, to) < 0;
    return inside(booking.at) || (compareDate(booking.at, from) < 0 && compareDate(until, from) > 0) || [...booking.allocations.keys()].some(resource => inside(landsOn(booking, resource)));
}

/** Each summary's context as bytes, by the summary: its type is its kinds' row types', and those are the payload's. */
const encoders = new WeakMap<SummaryValue, (context: object) => Uint8Array>();

/** What a summary is asked, as its function takes it. */
export function encodeSummaryAsk({ summary, day, columns, events, resources, figures, courses, unit }: SummaryAsk): Uint8Array {
    let encode = encoders.get(summary);
    if (encode === undefined) {
        encode = encodeBeast2For(AllocationSummaryContextTypeFor(Object.fromEntries(events.map(({ slot, rowType }) => [slot, rowType])))) as unknown as (context: object) => Uint8Array;
        encoders.set(summary, encode);
    }
    return encode({
        day, columns, resources, figures, unit,
        bookings: Object.fromEntries(events.map(({ slot, bookings, over }) => [slot, over === undefined ? bookings : new SortedMap([...bookings].filter(([, booking]) => within(booking, over)), compareString)])),
        courses: new SortedMap(courses.map(([key, { opening, steps }]): [string, StockCourse] => [key, { opening, steps: [...steps] }]), compareString),
    });
}

/** One column's bar, as it is drawn. */
export interface SummaryBar {
    readonly values: BarValues;
    /** What its whole height is. */
    readonly ceiling: number;
    readonly ring: BarRing;
    /** What is printed on it. */
    readonly label: string;
    /** What it says in full, after its column's name: its label, what it comes to and against what, and each of its parts. */
    readonly says: string;
}

/** A panel's summary, as it is drawn. */
export interface PanelSummary {
    readonly stages: readonly ResolvedBarStage[];
    /** A bar a column; `undefined` for one the app answered none for. */
    readonly bars: readonly (SummaryBar | undefined)[];
    readonly note: SummaryNote | undefined;
}

/** A panel's summary as it was worked out: the columns it was asked of, and what it is drawn as; nothing where the app's function failed. */
export interface MadeSummary { readonly columns: readonly SummaryColumn[]; readonly drawn: PanelSummary | undefined }

/** What a run of the app's optimiser changed of a summary: each column's bar, and its words. */
export interface SummaryRun { readonly bars: readonly boolean[]; readonly note: boolean }

/**
 * What a run changed of a panel's summary: each bar that says or is ringed otherwise than it was as the run landed,
 * and its words where they are others.
 *
 * @param was - The summary as the run landed, before the board drew it
 * @param now - The summary as it is drawn
 * @returns What differs; `undefined` where nothing does, or the panel shows other columns than it did
 */
export function summaryRun(was: MadeSummary | undefined, now: MadeSummary | undefined): SummaryRun | undefined {
    if (was?.drawn === undefined || now?.drawn === undefined || !sameColumns([...was.columns], [...now.columns])) return undefined;
    const before = was.drawn, bars = now.drawn.bars.map((bar, i) => {
        const old = before.bars[i];
        return bar?.says !== old?.says || bar?.ring !== old?.ring;
    });
    const note = now.drawn.note?.text !== before.note?.text;
    return note || bars.includes(true) ? { bars, note } : undefined;
}

/** A figure in words, and a share. */
export interface SummaryWords { readonly number: (value: number) => string; readonly percent: (share: number) => string }

/** A bar's ring: its own tone's; with none, over where it comes to more than its capacity. */
function ringOf(tone: SummaryAnswer["columns"][number]["tone"], over: boolean): BarRing {
    if (tone.type !== "some") return over ? "over" : undefined;
    return tone.value.type === "danger" ? "over" : tone.value.type === "warning" ? "warn" : undefined;
}

/** A note as it is shown. */
function noteOf({ text, tone }: ValueTypeOf<typeof AllocationSummaryNoteType>): SummaryNote {
    const said = tone.type === "some" ? tone.value.type : undefined;
    return { text, tone: said === "danger" || said === "warning" ? said : undefined };
}

/**
 * An app's answer, as a panel draws it.
 *
 * @param answer - What the app's function answered
 * @param summary - The summary: its stages
 * @param count - How many columns the panel has
 * @param words - Figures and shares in words
 * @returns A bar for each column, its stages and its note
 */
export function drawnSummary({ columns, note }: SummaryAnswer, summary: Pick<SummaryValue, "stages">, count: number, words: SummaryWords): PanelSummary {
    const stages = resolveStages(summary.stages, columns.map(({ values }) => values)), fullest = stackCeiling(undefined, columns.map(({ values }) => values), stages);
    return {
        stages, note: note.type === "some" ? noteOf(note.value) : undefined,
        bars: Array.from({ length: count }, (_, i): SummaryBar | undefined => {
            const column = columns[i];
            if (column === undefined) return undefined;
            const { values, tone } = column, total = stackTotal(values, stages), max = column.max.type === "some" ? column.max.value : undefined, of = words.number(total);
            const label = column.label.type === "some" ? column.label.value : max !== undefined && compareFloat(max, 0) > 0 ? words.percent(total / max) : of, against = max === undefined ? of : `${of} of ${words.number(max)}`;
            const parts = stages.flatMap(stage => { const amount = stageAmount(values, stage); return amount === undefined ? [] : [`${stage.label} ${words.number(amount)}`]; });
            const ring = ringOf(tone, max !== undefined && compareFloat(total, max + Math.abs(max) * 1e-9) > 0);
            return { values, ceiling: max ?? fullest, ring, label,
                says: [...new Set([label, against]), ...(ring === "over" ? ["over"] : []), ...(parts.length === 0 ? [] : [parts.join(", ")])].join(" · ") };
        }),
    };
}
