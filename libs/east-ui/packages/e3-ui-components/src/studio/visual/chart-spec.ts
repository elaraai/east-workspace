/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Studio chart's spec (#1671): its answers read into east-ui's `Chart.Spec`
 * nodes, which the chart's own renderer draws, each kind as its mock draws it
 * — a frame that fills its tile; its series layers; a measure axis of three
 * ticks on a clean step (`chart-axis.ts`), its gridlines on them; short
 * labels along its categories, and a line or an area over dates running edge
 * to edge on a time axis — over a number, on a number axis, each point at its
 * value (#1960); a bar chart's values at its bars' ends, with no axis under
 * them; a goal's dashed rule with its label; and a pie's slices, its note and
 * a donut's caption.
 *
 * Colour is decided, never picked (TIL-4): series take the theme's `series`
 * tokens in the chart rules' order; a stacked split its first two and Other;
 * a value over another period is a reference series, solid in `--ink-3`; a
 * goal a dashed rule, and a point on its wrong side `--neg`. A category past
 * its first N folds into Other where the fold is exact (CHT-9), named with
 * how many it holds; otherwise, and past the groups a program answers, the
 * model says what it holds of how many.
 *
 * It imports neither React nor the renderers.
 *
 * @packageDocumentation
 */

import { DateTimeType, FloatType, IntegerType, SortedMap, SortedSet, StringType, compareFor, equalFor, isValueOf, none, printFor, some, variant, type EastType, type ValueTypeOf, type option } from "@elaraai/east";
import type { Chart } from "@elaraai/east-ui/internal";
import type { ChartMark, ValueFormat } from "@elaraai/east-ui-components";
import { isIdName, type QueryWords } from "../../query/model/words.js";
import { baseType, optionPayload } from "../../query/steps/shape.js";
import { foldParts, partsValue, type ValueParts, type VisualAnswer } from "../../query/visual/ask.js";
import type { ClickedGroup } from "../../query/visual/clicks.js";
import { seriesIndexes, visualValues, type VisualAsk, type VisualValue } from "../../query/visual/print.js";
import { bucketStart, foldRest, partsAt, readGroups, readTotal, type ReadGroup, type ReadGroups } from "../../query/visual/read.js";
import type { StudioMessages } from "../messages.js";
import { axisTicks, spanTicks, type AxisSet, type AxisTicks, type AxisZero } from "./chart-axis.js";
import {
    axisLabel, bucketSpan, groupLabel, midSentence, shortNumber, unitLabel, valueFieldFormat, valueName, wrongSideOfGoal,
    type BucketSpan, type VisualGroup, type VisualShown, type VisualSource, type VisualView,
} from "./values.js";

/** A chart spec node, decoded. */
export type ChartSpec = ValueTypeOf<typeof Chart.Spec.Types.Spec>;
/** One series, decoded. */
type ChartSeries = ValueTypeOf<typeof Chart.Spec.Types.Series>;
/** One point, decoded. */
type ChartPoint = ValueTypeOf<typeof Chart.Spec.Types.Point>;
/** A point's x, decoded. */
type ChartX = ChartPoint["x"];
/** An axis's text style, decoded. */
type AxisTextStyle = ValueTypeOf<typeof Chart.Spec.Types.AxisTextStyle>;
/** A chart's view. */
export type ChartView = Extract<VisualView, { type: "chart" }>["value"];
/** A chart of series along one axis. */
type SeriesChart = Extract<ChartView, { type: "column" }>["value"];
/** A combo chart. */
type ComboChart = Extract<ChartView, { type: "combo" }>["value"];
/** One series of a combo chart. */
type ComboSeries = ComboChart["series"][number];
/** A series' style. */
type SeriesStyle = ComboSeries["style"];
/** A band point, decoded. */
type ChartBandPoint = ValueTypeOf<typeof Chart.Spec.Types.BandPoint>;
/** A scatter chart. */
type ScatterChart = Extract<ChartView, { type: "scatter" }>["value"];
/** A pie chart. */
type PieChart = Extract<ChartView, { type: "pie" }>["value"];
/** A measure axis as its chart's author set it (#1960). */
type AxisSetting = SeriesChart["axes"]["value"];
/** A time axis's span as its chart's author set it (#1960). */
type AxisSpanSetting = SeriesChart["axes"]["x"];
/** A date bucket's unit. */
type BucketUnit = Parameters<typeof bucketStart>[1];

/** The series colours, in the chart rules' order: `--brand-d`, teal, purple, blue, orange (TIL-4). */
export const SERIES_COLORS: readonly string[] = ["series.1", "series.2", "series.3", "series.4", "series.5"];
/** A stacked split's colours: `--brand-d`, `--brand`, then Other in `--ink-5` (TIL-4). */
export const STACK_COLORS: readonly string[] = ["series.stack.1", "series.stack.2"];
/** A stacked split's Other. */
const STACK_OTHER_COLOR = "series.stack.3";
/** Other, wherever it is a mark of its own: a side-by-side split's series, a category's bar, a pie's slice (`--ink-5`). */
export const OTHER_COLOR = "series.other";
/** A value over another period (TIL-4): the chart rules' reference series, `--ink-3`. */
export const REFERENCE_COLOR = "series.reference";
/** A reference series' line: the chart rules' 1.5px, solid — it is what was. */
export const REFERENCE_WIDTH = 1.5;
/** A goal's rule (CHT-4). */
export const GOAL_COLOR = "series.goal";
/** A point on its goal's wrong side (CHT-4). */
export const NEG_COLOR = "status.neg";
/** A goal's dash: it is what is not yet so. */
const DASH = "4 3";
/** A series' dash presets, as SVG dash patterns (#1873). */
const SERIES_DASH: Readonly<Record<string, string | undefined>> = { solid: undefined, dashed: "6 4", dotted: "2 3" };
/** A frame height of 0: the chart fills its tile, never less than its natural height. */
const FILL = 0;
/** How many slices a pie draws before Other when its slice names no number: the chart component's own. */
const PIE_TOP = 4;
/** A value at a bar's end: the chart rules' in-chart annotation, mono 10px. */
const END_LABEL_SIZE = 10;
/** A bar chart's category labels: mono 11 in `--ink`, as the chart rules' driver bars set them. */
const CATEGORY_STYLE: AxisTextStyle = {
    fontSize: some("11px"), fontFamily: some(variant("mono", null)), fontWeight: some(variant("normal", null)), color: some("fg"), letterSpacing: none,
};

const printFloat = printFor(FloatType);
const printInstant = printFor(DateTimeType);
const compareInt = compareFor(IntegerType);
const compareFloat = compareFor(FloatType);
const compareString = compareFor(StringType);
const compareDate = compareFor(DateTimeType);
const stringEqual = equalFor(StringType);

/**
 * A chart, read from its answers.
 *
 * @property spec - The chart, as east-ui-components' chart renderer draws it
 * @property shown - What it holds of how many groups, when it holds fewer (CHT-9) — a group a number axis leaves out among those it does not hold (#1960); `undefined` when it holds them all
 * @property caption - A line over the plot that says what its axes are — a scatter's `x units · y revenue per unit, AUD/unit`; `undefined` for none
 * @property numbers - How its renderer's numbers read: an axis's `ticks`, with no zeros ending their decimals, or a pie's `values`, each to three figures
 * @property clicked - The groups a mark stands for (CHT-8): what a click on it is made on
 * @property undrawn - A combo's series that drew no point, by index in its series (#1959)
 * @property axes - What each of its axes draws (#1960): where an Axes section's Set starts a part
 */
export interface ChartModel {
    /** The chart, as east-ui-components' chart renderer draws it. */
    readonly spec: ChartSpec;
    /** What it holds of how many groups, when it holds fewer (CHT-9) — a group a number axis leaves out among those it does not hold (#1960); `undefined` when it holds them all. */
    readonly shown: VisualShown | undefined;
    /** A line over the plot that says what its axes are; `undefined` for none. */
    readonly caption: string | undefined;
    /** How its renderer's numbers read: an axis's ticks, or a pie's values. */
    readonly numbers: "ticks" | "values";
    /**
     * The groups a mark stands for (CHT-8): a column's category, and its
     * split's; a legend row's split value; a slice's group; a point's.
     * `undefined` for a mark of no one group — Other's, and a legend row that
     * names a value.
     */
    readonly clicked: (mark: ChartMark) => readonly ClickedGroup[] | undefined;
    /** Combo series that drew no point, by index in the chart's series: `[]` where none of it drew, else the labels of its split values (Other as `m.other()`) that drew none. Absent when it drew whole; empty for other charts. */
    readonly undrawn: ReadonlyMap<number, readonly string[]>;
    /** What each of its axes draws (#1960), by the name its Axes section gives it; a pie's none. */
    readonly axes: DrawnAxes;
}

/**
 * A measure axis as its chart draws it (#1960).
 *
 * @property least - Its lowest tick: the domain's start
 * @property greatest - Its highest tick: the domain's end
 * @property ticks - How many ticks it draws
 */
export interface DrawnMeasure {
    /** Its lowest tick: the domain's start. */
    readonly least: number;
    /** Its highest tick: the domain's end. */
    readonly greatest: number;
    /** How many ticks it draws. */
    readonly ticks: number;
}

/**
 * A time axis's span as its chart draws it (#1960).
 *
 * @property start - Its first date: the domain's start
 * @property end - Its last date: the domain's end
 */
export interface DrawnSpan {
    /** Its first date: the domain's start. */
    readonly start: Date;
    /** Its last date: the domain's end. */
    readonly end: Date;
}

/**
 * What each axis of a chart draws (#1960), by the name its Axes section gives it — so a part Set there starts at what
 * the axis shows, and pressing Set changes nothing drawn. An axis with no scale drawn — no values on it, a band of
 * categories — is absent.
 *
 * @property value - A chart of series' measure axis
 * @property left - A combo's left axis
 * @property right - A combo's right axis on a scale of its own
 * @property x - A scatter's x; a line's, an area's or a combo's number x axis
 * @property y - A scatter's y
 * @property span - A line's, an area's or a combo's time axis
 */
export interface DrawnAxes {
    /** A chart of series' measure axis. */
    readonly value?: DrawnMeasure | undefined;
    /** A combo's left axis. */
    readonly left?: DrawnMeasure | undefined;
    /** A combo's right axis, on a scale of its own. */
    readonly right?: DrawnMeasure | undefined;
    /** A scatter's x; a line's, an area's or a combo's number x axis. */
    readonly x?: DrawnMeasure | undefined;
    /** A scatter's y. */
    readonly y?: DrawnMeasure | undefined;
    /** A line's, an area's or a combo's time axis. */
    readonly span?: DrawnSpan | undefined;
}

/** A chart none of whose series is a combo's: none undrawn. */
const NONE_UNDRAWN: ReadonlyMap<number, readonly string[]> = new Map();
/** A chart with no axis: a pie's. */
const NO_AXES: DrawnAxes = {};

/** A measure axis's ticks, as what it draws. */
function drawnOf(ticks: AxisTicks | undefined): DrawnMeasure | undefined {
    return ticks === undefined ? undefined : { least: ticks.min, greatest: ticks.max, ticks: ticks.ticks.length };
}

/** A number x axis, as what it draws: its ends, and its ticks — two at least, the fewest its author may ask for. */
function numberDrawn(number: NumberAxis | undefined): DrawnMeasure | undefined {
    return number === undefined ? undefined : { least: number.ticks.min, greatest: number.ticks.max, ticks: Math.max(2, number.ticks.ticks.length) };
}

/** A time axis, as the span it draws; none for a chart along categories. */
function spanDrawn(time: TimeAxis | undefined): DrawnSpan | undefined {
    return time === undefined ? undefined : { start: time.span[0], end: time.span[1] };
}

/**
 * What a chart's marks stand for, by their x's key and their series' key.
 *
 * @param xs - Each place's group, by its x's key; Other's place is in none
 * @param series - Each series' group, by its key, where a series is a group — a split's; `undefined` where a series is a value
 * @returns The groups of a mark
 */
function clickedBy(xs: ReadonlyMap<string, ClickedGroup>, series?: ReadonlyMap<string, ClickedGroup>): ChartModel["clicked"] {
    return (mark) => {
        if (mark.other) return undefined;
        const groups: ClickedGroup[] = [];
        if (mark.x !== undefined) {
            const at = xs.get(xKey(mark.x));
            if (at === undefined) return undefined;
            groups.push(at);
        }
        if (series !== undefined && mark.series !== undefined) {
            const of = series.get(mark.series);
            if (of === undefined) return undefined;
            groups.push(of);
        }
        return groups.length === 0 ? undefined : groups;
    };
}

/** Each place's group along a chart's categories, by its x's key: what a mark there stands for. */
function placesClicked(groups: readonly ReadGroup[], read: ReadGroups, x: VisualGroup, place: (group: ReadGroup) => Place): Map<string, ClickedGroup> {
    const xs = new Map<string, ClickedGroup>();
    const type = read.keyTypes[0];
    if (type === undefined) return xs;
    for (const group of groups) {
        const at = place(group);
        if (!at.other && group.keys[0] !== undefined) xs.set(xKey(at.x), { group: x, key: group.keys[0], type });
    }
    return xs;
}

/** What a chart model is made with. */
interface Made {
    readonly source: VisualSource;
    readonly words: QueryWords;
    readonly m: StudioMessages;
}

/** A value of a group, made of its parts; `undefined` for "no data". */
function valueAt(group: ReadGroup, index: number): number | undefined {
    return partsAt(group.parts, index);
}

/** A value's declared format, as an axis node and a short number take it. */
function formatOf(value: VisualValue | undefined, made: Made): ValueFormat | undefined {
    const declared = value === undefined ? none : valueFieldFormat(value, made.source);
    return declared.type === "some" ? declared.value : undefined;
}

/** An x as a key: what two points at one place share. */
function xKey(x: ChartX): string {
    switch (x.type) {
        case "category": return x.value;
        case "number": return printFloat(x.value);
        case "time": return printInstant(x.value);
    }
}

/** How many different first keys some groups hold. */
function firstKeyCount(groups: readonly ReadGroup[], type: EastType | undefined): number {
    return type === undefined ? groups.length : new SortedSet(groups.filter(group => group.keys[0] !== undefined).map(group => group.keys[0]), compareFor(type)).size;
}

/** Where a group stands along a chart's categories: its x, and whether it is Other. */
interface Place {
    readonly x: ChartX;
    readonly other: boolean;
}

/** A time axis: its span, first bucket to last, and the pattern its ticks print by. */
interface TimeAxis {
    readonly span: readonly [Date, Date];
    readonly pattern: string;
    /** The whole buckets across a span its author set past or short of the buckets (#1960), its ticks; the renderer's own ticks otherwise. */
    readonly ticks?: readonly Date[] | undefined;
}

/** A number x axis (#1960): its ends and its ticks, and the format its field declares, which its ticks print by. */
interface NumberAxis {
    readonly ticks: AxisTicks;
    readonly format: ValueFormat | undefined;
}

/**
 * Whether a chart's x groups by a number its axis can scale (#1960): a number
 * field in no bucket that holds no IDs, which are names and never amounts,
 * its groups in their values' own order — an x its author orders another way,
 * by label or by a series' value (#1925), asks for a slot a group in that
 * order, which no number axis draws.
 * A line, an area and a combo with no column series draw such an x on a
 * number axis, and their Axes section sets it as a measure axis is set.
 *
 * @param x - What the chart groups by
 * @param source - The source its field is of; `undefined` for a source the surface does not list
 * @returns Whether its x is a number along a number axis
 */
export function numberAxisField(x: VisualGroup, source: VisualSource | undefined): boolean {
    if (x.bucket.type === "some" || x.sort.type !== "natural" || isIdName(x.field)) return false;
    return source?.fields.find(field => stringEqual(field.id, x.field))?.kind.type === "number";
}

/** Whether a date bucket's unit is one a time axis says: any but a quarter, which no date pattern says. */
function timeUnit(unit: BucketUnit | undefined): unit is Exclude<BucketUnit, "quarter"> {
    return unit !== undefined && unit !== "quarter";
}

/**
 * The axis a chart's x stands on (#1960).
 *
 * @property time - A time axis: dates, edge to edge
 * @property number - A number axis: numbers, edge to edge
 * @property band - Bands: a slot a group, labelled
 */
export type AlongAxis = "time" | "number" | "band";

/**
 * The axis a chart's x can stand on (#1960), which its Axes section sets it
 * as: a time axis where a line, an area or a combo with no column series
 * groups by a date's bucket — any but a quarter; a number axis where one
 * groups by a number in its values' order ({@link numberAxisField}); and
 * bands for every other — a column or a bar chart, a combo with a column
 * series, an x of names, a number ordered another way — which have nothing
 * to set.
 *
 * @param chart - The chart
 * @param source - The source its fields are of; `undefined` for a source the surface does not list
 * @returns The axis its x can stand on; bands for a scatter and a pie, which have no such x
 *
 * @remarks
 * What it draws keeps to bands where its groups have no place on such an
 * axis: one that is Other or holds no date, or one alone with no end set. A
 * group that holds no number is left out of a chart whose x can stand on a
 * number axis ({@link numberedRead}), so one blank among its numbers never
 * costs it its axis. A time axis stands whatever its x's order, which it
 * draws in time's.
 */
export function alongAxis(chart: ChartView, source: VisualSource | undefined): AlongAxis {
    const of = (x: VisualGroup): AlongAxis => (
        timeUnit(x.bucket.type === "some" ? x.bucket.value.type : undefined) ? "time" : numberAxisField(x, source) ? "number" : "band"
    );
    switch (chart.type) {
        case "line": case "area": return of(chart.value.x);
        case "combo": return chart.value.series.some(series => series.mark.type === "column") ? "band" : of(chart.value.x);
        case "column": case "bar": case "scatter": case "pie": return "band";
    }
}

/**
 * What a chart gives of its number x axis (#1960).
 *
 * @property set - The axis as its author set it
 * @property draws - Whether a series draws a point at a group's key (#1925): the axis runs over the numbers that are drawn at
 */
interface NumberAxisOf {
    /** The axis as its author set it. */
    readonly set: AxisSetting;
    /** Whether a series draws a point at a group's key (#1925): the axis runs over the numbers that are drawn at. */
    readonly draws: (key: unknown) => boolean;
}

/** A group's key as a number along a number axis: an Integer's or a Float's, through its option; `undefined` for none, and for a key of any other type. */
function keyNumber(key: unknown, type: EastType): number | undefined {
    const payload = optionPayload(type);
    if (payload !== undefined) {
        const held = key as option<unknown>;
        return held.type === "some" ? keyNumber(held.value, payload) : undefined;
    }
    const at = isValueOf(key, IntegerType) ? Number(key as bigint) : isValueOf(key, FloatType) ? (key as number) : undefined;
    return at !== undefined && Number.isFinite(at) ? at : undefined;
}

/**
 * A read as a chart whose x can stand on a number axis holds it (#1960): without the groups whose number is missing,
 * which have no place along one — as a scatter's point with no x has none — and how many numbers it leaves out, which
 * the chart says it does not hold ({@link shownLess}). Other, the rest past a first N, is no such group: it keeps the
 * chart to bands.
 *
 * @param read - The chart's groups, as answered
 * @returns The groups that hold a number, counted as though the rest were never answered, and how many numbers were left out
 */
function numberedRead(read: ReadGroups): { readonly read: ReadGroups; readonly left: number } {
    const type = read.keyTypes[0];
    if (type === undefined) return { read, left: 0 };
    const groups = read.groups.filter(group => group.keys[0] === undefined || keyNumber(group.keys[0], type) !== undefined);
    const left = firstKeyCount(read.groups, type) - firstKeyCount(groups, type);
    return left === 0 ? { read, left } : { read: { ...read, groups, of: read.of - left }, left };
}

/**
 * What a chart holds of how many groups, the groups a number axis leaves out ({@link numberedRead}) among those it
 * does not hold.
 *
 * @param shown - What the chart holds of how many, of the groups that hold a number; `undefined` when it holds them all
 * @param held - How many groups that hold a number it holds
 * @param left - How many groups were left out
 * @returns What it holds of how many; `undefined` when it holds them all and none was left out
 */
function shownLess(shown: VisualShown | undefined, held: number, left: number): VisualShown | undefined {
    if (left === 0) return shown;
    return shown === undefined ? { shown: held, of: held + left } : { shown: shown.shown, of: shown.of + left };
}

/** An hour, a day and a week, in ms; and the Monday a week's count starts from, past 1970's first instant — as `bucketStart` reads them. */
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const WEEK_MS = 604_800_000;
const MONDAY_MS = 259_200_000;
/** The most whole buckets a set span's axis is given to thin: past it, a whole number of buckets apart. */
const SPAN_TICKS = 120n;

/** The period number of the bucket a date falls in: the inverse of `bucketStart`. */
function periodOf(date: Date, unit: Exclude<BucketUnit, "quarter">): bigint {
    const t = date.getTime();
    switch (unit) {
        case "hour": return BigInt(Math.floor(t / HOUR_MS));
        case "day": return BigInt(Math.floor(t / DAY_MS));
        case "week": return BigInt(Math.floor((t + MONDAY_MS) / WEEK_MS));
        case "year": return BigInt(date.getUTCFullYear());
        case "month": case "auto": return BigInt(date.getUTCFullYear() * 12 + date.getUTCMonth());
    }
}

/**
 * A set span's ticks (#1960): each whole bucket of the x's grain from the first that starts at or after the span's start
 * to the last that starts by its end — a whole number of them apart past {@link SPAN_TICKS} — which the renderer thins
 * to what its width fits, a steady step apart from the first.
 */
function bucketTicks(from: Date, to: Date, unit: Exclude<BucketUnit, "quarter">): Date[] {
    let first = periodOf(from, unit);
    if (compareDate(bucketStart(first, unit), from) < 0) first += 1n;
    const last = periodOf(to, unit);
    if (compareInt(first, last) > 0) return [];
    const count = last - first + 1n;
    const stride = compareInt(count, SPAN_TICKS) > 0 ? (count + SPAN_TICKS - 1n) / SPAN_TICKS : 1n;
    const ticks: Date[] = [];
    for (let period = first; compareInt(period, last) <= 0; period += stride) ticks.push(bucketStart(period, unit));
    return ticks;
}

/**
 * The East date pattern a time axis's ticks print by: short, leaving out what every bucket shares — and no more: days
 * and weeks that run past one year say their year, so three ticks a year apart never read as three days of one week.
 */
function datePattern(unit: Exclude<BucketUnit, "quarter">, span: BucketSpan): string {
    switch (unit) {
        case "hour": return span.oneDay ? "HH:mm" : "MMM DD HH:mm";
        case "day": case "week": return span.oneYear ? "MMM DD" : "MMM DD YYYY";
        case "year": return "YYYY";
        case "month": case "auto": return span.oneYear ? "MMM" : "MMM YYYY";
    }
}

/**
 * Where each group of a chart stands along its categories: on a time axis, at
 * its bucket's first instant, when the chart's marks run edge to edge over
 * dates; on a number axis, at its number, when they run over a number
 * (#1960); else at its category, labelled short ({@link axisLabel}) — Other
 * with how many it holds.
 *
 * @param groups - The chart's groups
 * @param read - The groups as read: their keys' types
 * @param x - What the chart groups by
 * @param folded - How many keys Other holds; 0 when it says no number
 * @param timed - Whether the chart's marks run edge to edge over dates or numbers: a line's and an area's
 * @param made - The source, the words and the Studio's words
 * @param set - The time axis's span its author set (#1960); neither end unless given
 * @param scale - The number axis as its author set it, and the groups a series draws at (#1960); `undefined` for a chart whose marks stand in bands
 * @returns Each group's place, the time axis when the chart has one, and the number axis when it has one
 */
function placesOf(
    groups: readonly ReadGroup[], read: ReadGroups, x: VisualGroup, folded: number, timed: boolean, made: Made, set: SpanSet = {}, scale?: NumberAxisOf,
): { readonly place: (group: ReadGroup) => Place; readonly time: TimeAxis | undefined; readonly number: NumberAxis | undefined; readonly span: DrawnSpan | undefined } {
    const unit = x.bucket.type === "some" ? x.bucket.value.type : undefined;
    const keyed = groups.filter(group => group.keys[0] !== undefined);
    const starts = unit === undefined ? [] : keyed.map(group => bucketStart(group.keys[0] as bigint, unit));
    const span = bucketSpan(starts, made.words.formatters);
    const other = folded > 0 ? made.m.otherCount({ n: made.words.formatters.number(folded) }) : made.m.other();
    // An end its author set makes a time axis of one bucket too (#1960).
    const pinned = set.start !== undefined || set.end !== undefined;
    // A time axis holds dates alone: every group a bucket, more than one of them, and no quarter, which no date pattern says.
    if (timed && timeUnit(unit) && keyed.length === groups.length && starts.length > (pinned ? 0 : 1)) {
        const sorted = [...new SortedSet(starts, compareDate)];
        const first = sorted[0]!;
        const last = sorted[sorted.length - 1]!;
        const from = set.start ?? first;
        // When only one bucket is present and Start is set at that bucket with no End, extend End to the next bucket so the scale has width and Set on End succeeds (#1963).
        const to = set.end ?? (compareDate(from, last) === 0 ? bucketStart(periodOf(last, unit) + 1n, unit) : last);
        // A span its author set past or short of the buckets is labelled across the whole of it (#1960): its whole buckets
        // from its start, which the renderer thins a steady step apart to what its width fits. A span set where the
        // buckets already run is labelled as one set nowhere.
        const moved = compareDate(from, first) !== 0 || compareDate(to, last) !== 0;
        const time: TimeAxis = {
            span: [from, to],
            pattern: datePattern(unit, span),
            ticks: pinned && moved ? bucketTicks(from, to, unit) : undefined,
        };
        return {
            place: group => ({ x: variant("time", bucketStart(group.keys[0] as bigint, unit)), other: false }),
            time,
            number: undefined,
            span: spanDrawn(time),
        };
    }
    // Even when a single date bucket draws in a band, report its bucket span so Axes → Set prefills the chart's own date rather than today (#1963).
    const singleSpan: DrawnSpan | undefined = timed && timeUnit(unit) && keyed.length === groups.length && starts.length === 1
        ? { start: starts[0]!, end: bucketStart(periodOf(starts[0]!, unit) + 1n, unit) }
        : undefined;
    // A number axis holds numbers alone (#1960): every group a number of a field that holds no IDs, in its values' own
    // order — a group that holds none is left out before it comes here (`numberedRead`). It runs over the numbers a
    // series draws at — a group none draws is no end of it, as it is no band's (#1925) — more than one of them: one
    // alone stands in its band, as one date does, unless its author set an end of it.
    const keyType = read.keyTypes[0];
    if (timed && scale !== undefined && keyType !== undefined && numberAxisField(x, made.source) && keyed.length === groups.length) {
        const at = (group: ReadGroup) => keyNumber(group.keys[0], keyType);
        const held = keyed.filter(group => scale.draws(group.keys[0]));
        const numbers = held.flatMap((group) => { const n = at(group); return n === undefined ? [] : [n]; });
        const ends = boundsOf(scale.set);
        if (keyed.every(group => at(group) !== undefined) && firstKeyCount(held, keyType) > (ends.least !== undefined || ends.greatest !== undefined ? 0 : 1)) {
            const declared = made.source.fields.find(field => stringEqual(field.id, x.field))?.format ?? none;
            const format = declared.type === "some" ? declared.value : undefined;
            return {
                place: group => ({ x: variant("number", at(group) ?? 0), other: false }),
                time: undefined,
                number: {
                    // Over its values' own ends, from zero only where its author says always; its ticks whole numbers along
                    // an Integer, and whole units of its format — a share's whole percents — along a Float.
                    ticks: spanTicks(
                        Math.min(...numbers), Math.max(...numbers), scale.set.zero.type === "include" ? "always" : "never",
                        scale.set.ticks.type === "some" ? Number(scale.set.ticks.value) : undefined, baseType(keyType).type === "Integer" ? 1 : unitOf(format), ends,
                    ),
                    format,
                },
                span: undefined,
            };
        }
    }
    return {
        place: (group) => {
            const key = group.keys[0];
            return key === undefined
                ? { x: variant("category", other), other: true }
                : { x: variant("category", axisLabel(key, read.keyTypes[0]!, x, span, made.words, made.m)), other: false };
        },
        time: undefined,
        number: undefined,
        span: singleSpan,
    };
}

/** A point at a place, its value: on its goal's wrong side `--neg` (CHT-4); Other's own mark `--ink-5`. */
function pointAt(place: Place, at: number, value: VisualValue, own: boolean): ChartPoint {
    const color = wrongSideOfGoal(value, at) ? some(NEG_COLOR) : place.other && own ? some(OTHER_COLOR) : none;
    return { x: place.x, value: at, size: none, color };
}

/** A frame around a chart's children. */
function frameOf(children: ChartSpec[], scales: { readonly x: "band" | "linear" | "time"; readonly y: "band" | "linear" }, legend: boolean, right: boolean): ChartSpec {
    return variant("frame", {
        height: FILL,
        width: none,
        // The chart rules' margins, each side as wide as its labels need: the renderer's.
        margin: none,
        xScale: variant(scales.x, null),
        yScale: variant(scales.y, null),
        yScale2: right ? some(variant("linear", null)) : none,
        tooltip: some({ cursor: none }),
        legend: legend ? some({ orientation: none, position: none }) : none,
        slice: none,
        children,
    });
}

/** The scale a chart's categories stand on: a time axis's, a number axis's (#1960), or bands. */
function scaleOf(time: TimeAxis | undefined, number: NumberAxis | undefined): "band" | "linear" | "time" {
    return time !== undefined ? "time" : number !== undefined ? "linear" : "band";
}

/** What an axis node is given. None draws a title: a chart's eyebrow and its legend name what it measures. */
interface AxisOptions {
    /** The format its ticks declare, which the tile's short numbers print by. */
    readonly format?: ValueFormat | undefined;
    /** A measure's ticks, and the domain they span. */
    readonly ticks?: AxisTicks | undefined;
    /** A time axis: its span, so the plot runs edge to edge, and its tick pattern. */
    readonly time?: TimeAxis | undefined;
    /** A band axis's categories, in the order they stand along the axis (#1925). */
    readonly categories?: readonly string[] | undefined;
    /** Its labels' type. */
    readonly style?: AxisTextStyle | undefined;
}

/** An axis node of a chart's frame. */
function axisOf(side: "axisBottom" | "axisLeft" | "axisRight", options: AxisOptions = {}): ChartSpec {
    const { format, ticks, time, categories, style } = options;
    return variant(side, {
        label: none,
        numTicks: none,
        tickValues: ticks !== undefined ? some(variant("number", [...ticks.ticks]))
            : time?.ticks !== undefined ? some(variant("time", [...time.ticks])) : none,
        hideTicks: none, hideLine: none,
        domain: ticks !== undefined ? some(variant("number", { min: ticks.min, max: ticks.max }))
            : time !== undefined ? some(variant("time", { min: time.span[0], max: time.span[1] }))
                : categories !== undefined ? some(variant("category", [...categories])) : none,
        tickFormat: time !== undefined ? some(variant("date", time.pattern)) : format === undefined ? none : some(format),
        tickStyle: style === undefined ? none : some(style),
        titleStyle: none, titleGap: none,
    });
}

/** A grid node: solid lines at the matching axis's ticks. */
function gridOf(tag: "gridRows" | "gridColumns"): ChartSpec {
    return variant(tag, { numTicks: none, dashArray: none });
}

/** Options for a series layer node. */
interface LayerOptions {
    readonly stack?: "stacked" | "percent" | undefined;
    readonly right?: boolean | undefined;
    readonly dots?: boolean | undefined;
    readonly width?: number | undefined;
    readonly dash?: string | undefined;
    readonly curve?: SeriesStyle["curve"] | undefined;
    readonly opacity?: number | undefined;
    readonly radius?: number | undefined;
    readonly fillOpacity?: number | undefined;
    readonly legend?: boolean | undefined;
}

/** A series layer: one mark a series, on one axis, stacked or not. */
function layerOf(data: ChartSeries[], mark: "line" | "bar" | "area" | "scatter", options: LayerOptions = {}): ChartSpec {
    return variant("series", {
        data,
        mark: variant(mark, null),
        curve: options.curve ?? none,
        stackId: options.stack === undefined ? none : some("stack"),
        stackOffset: options.stack === "percent" ? some(variant("expand", null)) : none,
        axis: options.right === true ? some(variant("right", null)) : none,
        strokeWidth: options.width === undefined ? none : some(options.width),
        dashArray: options.dash === undefined ? none : some(options.dash),
        // A line draws no markers unless its chart says so: a combo's line marks its columns' categories.
        dots: mark === "line" ? some(options.dots === true) : none,
        fillOpacity: options.fillOpacity === undefined ? none : some(options.fillOpacity),
        radius: options.radius === undefined ? none : some(options.radius),
        opacity: options.opacity === undefined ? none : some(options.opacity),
        legend: options.legend === false ? some(false) : none,
        tooltip: none,
    });
}

/** What some series draw along a measure: each point's value, or each place's diverging positive and negative totals where they stack. */
function drawn(data: readonly ChartSeries[], stacked: boolean): number[] {
    if (!stacked) return data.flatMap(series => series.points.map(point => point.value));
    const posTotals = new Map<string, number>();
    const negTotals = new Map<string, number>();
    for (const series of data) {
        for (const point of series.points) {
            const k = xKey(point.x);
            if (point.value < 0) negTotals.set(k, (negTotals.get(k) ?? 0) + point.value);
            else posTotals.set(k, (posTotals.get(k) ?? 0) + point.value);
        }
    }
    return [...posTotals.values(), ...negTotals.values()];
}

/** The least an axis's ticks say apart, by its format: a share's are whole percents; any other's, whatever its step is. */
function unitOf(format: ValueFormat | undefined): number {
    return format?.type === "percent" ? 0.01 : 0;
}

/**
 * A measure's ticks over what is drawn on it, a whole number of its format's units apart, its bounds, zero and ticks as
 * its author set them (#1960); `undefined` when nothing is drawn.
 */
function ticksOver(values: readonly number[], zero: AxisZero, format: ValueFormat | undefined, intervals = 2, set: AxisSet = {}): AxisTicks | undefined {
    return values.length === 0 ? undefined : axisTicks(Math.min(...values), Math.max(...values), zero, intervals, unitOf(format), set);
}

/** A time axis's span as its author set it (#1960): an end each, or none. */
interface SpanSet {
    /** Where it starts; the first bucket unless given. */
    readonly start?: Date | undefined;
    /** Where it ends; the last bucket unless given. */
    readonly end?: Date | undefined;
}

/**
 * Whether an axis holds zero (#1960): as its kind draws it where its author left it `auto` — always for a mark filled
 * from zero, near its values for any other — always where they chose `include`, never where `omit`.
 */
function zeroOf(axis: AxisSetting, filled: boolean): AxisZero {
    return axis.zero.type === "include" ? "always" : axis.zero.type === "omit" ? "never" : filled ? "always" : "near";
}

/** The bounds an author set of an axis (#1960); a pair that does not hold `axisTicks` reads as neither. */
function boundsOf(axis: AxisSetting): AxisSet {
    return {
        ...(axis.least.type === "some" ? { least: axis.least.value } : {}),
        ...(axis.greatest.type === "some" ? { greatest: axis.greatest.value } : {}),
    };
}

/** How many steps an axis's ticks make (#1960): one fewer than its author's ticks, held to 2–10 of them; `fallback` unless set. */
function intervalsOf(axis: AxisSetting, fallback: number): number {
    return axis.ticks.type === "some" ? Math.min(10, Math.max(2, Number(axis.ticks.value))) - 1 : fallback;
}

/** Whether its author set anything of an axis (#1960). */
function axisIsSet(axis: AxisSetting): boolean {
    return axis.least.type === "some" || axis.greatest.type === "some" || axis.ticks.type === "some" || axis.zero.type !== "auto";
}

/** A stack of shares' axis, from nothing to the whole, its bounds and ticks as its author set them (#1960): with nothing set, 0, 50% and 100%. */
function sharesOf(axis: AxisSetting): AxisTicks {
    return axisTicks(0, 1, "always", intervalsOf(axis, 2), 0.01, boundsOf(axis));
}

/** A time axis's span as its author set it (#1960): a start not before its end is as though neither were set. */
function spanOf(span: AxisSpanSetting): SpanSet {
    const start = span.start.type === "some" ? span.start.value : undefined;
    const end = span.end.type === "some" ? span.end.value : undefined;
    return start !== undefined && end !== undefined && compareDate(start, end) >= 0 ? {} : { start, end };
}

/** Each value's goal, for the axis to hold. */
function goalsOf(values: readonly VisualValue[]): number[] {
    return values.flatMap(value => (value.goal.type === "some" ? [value.goal.value] : []));
}

/**
 * A goal's dashed rule across the plot, its label inside the plot over it — `goal 450k`, at the axis's scale (CHT-4);
 * none for a goal past a bound its author set (#1960), which a rule, never clipped, would draw outside the plot.
 */
function goalNodes(values: readonly VisualValue[], axis: AxisTicks | undefined, made: Made): ChartSpec[] {
    return values.flatMap((value): ChartSpec[] => {
        if (value.goal.type === "none") return [];
        const goal = value.goal.value;
        if (axis !== undefined && (goal < axis.min || goal > axis.max)) return [];
        const label = made.m.goalLabel({ goal: shortNumber(goal, formatOf(value, made), made.words.formatters, axis?.max, true) });
        return [variant("rule", { axis: variant("y", null), at: printFloat(goal), stroke: GOAL_COLOR, dashArray: some(DASH), label: some(label) })];
    });
}

/**
 * A chart of series along one axis — columns, bars, lines or areas (CHT-1 to
 * CHT-4): each value a series, or with a split one series a split value of
 * the first; stacked as the chart says, which a line ignores.
 *
 * On a category (band) axis, categories and every series' points follow
 * `chart.x.sort` after joining every period and split: `natural` in East's
 * order for the key type; `label` A to Z by displayed axis label; `high` /
 * `low` by the first value (folded across splits when split), with categories
 * absent from the first value placed after in East's key order; `Other` (from
 * `top`) always last.
 */
function seriesChart(kind: "column" | "bar" | "line" | "area", chart: SeriesChart, read: ReadGroups, made: Made): ChartModel {
    const values = chart.split.type === "some" ? chart.values.slice(0, 1) : chart.values;
    const keyType = read.keyTypes[0];
    // Only include keys where at least one drawn value exists so all-`none` rows
    // never steal `x.top` slots or inflate `Other N`.
    const drawsGroup = (group: ReadGroup) => values.some((_v, i) => valueAt(group, i) !== undefined);
    const drawnKeys = keyType === undefined
        ? undefined
        : new SortedSet<unknown>(
            read.groups.flatMap((group) => (group.keys[0] === undefined || !drawsGroup(group) ? [] : [group.keys[0]])),
            compareFor(keyType),
        );
    const rawKeys = drawnKeys === undefined ? [] : [...drawnKeys];
    const rankValues = keyType === undefined
        ? undefined
        : rankValuesOf(read, 0, chart.split.type !== "none", keyType);
    const orderedKeys = keyType === undefined
        ? []
        : orderCategoryKeys(rawKeys, keyType, chart.x, rankValues!, made);

    const topN = chart.x.top.type === "none" ? undefined : Math.max(0, Number(chart.x.top.value));
    const keptKeySet = topN === undefined || keyType === undefined || topN >= orderedKeys.length
        ? undefined
        : new SortedSet<unknown>(orderedKeys.slice(0, topN), compareFor(keyType));
    const dim0Count = firstKeyCount(read.groups, keyType);
    const cut = read.of > dim0Count
        ? { shown: dim0Count, of: read.of }
        : undefined;
    let rawGroups: readonly ReadGroup[];
    let folded: ReadGroups;
    let hidden: number;
    let shown: ChartModel["shown"];
    if (keptKeySet === undefined) {
        rawGroups = read.groups;
        folded = read;
        hidden = 0;
        shown = cut;
    } else {
        const res = foldRest(read, 0, (key) => keptKeySet.has(key));
        rawGroups = res.exact ? [...res.kept, ...res.other] : res.kept;
        hidden = res.exact ? res.hidden : 0;
        shown = res.exact ? cut : { shown: keptKeySet.size, of: Math.max(orderedKeys.length, read.of) };
        folded = { ...read, groups: rawGroups, of: read.of };
    }

    const horizontal = kind === "bar";
    const mark = kind === "column" || kind === "bar" ? "bar" : kind;
    const stack = kind === "line" || chart.stack.type === "none" ? undefined : chart.stack.type;
    // A line or an area over dates runs edge to edge on a time axis, over the span its author set — and over a number
    // on a number axis, as its author set it, across the numbers a value is drawn at (#1960); columns and bars stand in
    // bands.
    const timed = kind === "line" || kind === "area";
    const { place, time, number, span: drawnSpan } = placesOf(
        rawGroups, folded, chart.x, hidden, timed, made, timed ? spanOf(chart.axes.x) : {},
        timed ? { set: chart.axes.number, draws: key => drawnKeys?.has(key) ?? false } : undefined,
    );

    // On a category (band) axis, fix both the band domain and every series'
    // point order to `chart.x.sort` (Other always last); a time axis and a
    // number axis — which stands only under the values' own order — sort by
    // their keys so lines/areas never zig-zag backward.
    const band = time === undefined && number === undefined && keyType !== undefined
        ? buildBandOrder(uniqueCategoryGroups([rawGroups], keyType), orderedKeys, keptKeySet, keyType, chart.x, place)
        : undefined;
    const compareTimeKey = (time !== undefined || number !== undefined) && keyType !== undefined ? compareFor(keyType) : undefined;
    const groups = band !== undefined
        ? band.sortGroups(rawGroups)
        : compareTimeKey !== undefined
            ? [...rawGroups].sort((a, b) => compareTimeKey(a.keys[0], b.keys[0]))
            : rawGroups;

    // One series alone owns its marks' colours: its Other bar is `--ink-5`.
    const alone = chart.split.type === "none" && values.length === 1;
    const seriesOf = (i: number, value: VisualValue, color: string): ChartSeries => ({
        key: valueName(value, made.source, made.m),
        color,
        points: groups.flatMap((group) => {
            const at = valueAt(group, i);
            if (at === undefined) return [];
            band?.markDrawn(group);
            return [pointAt(place(group), at, value, alone)];
        }),
    });
    // Each value a series, or a split's; one over another period a reference series (TIL-4).
    const current = chart.split.type === "some"
        ? splitSeries(folded, groups, values[0]!, stack !== undefined, place, made, (group) => band?.markDrawn(group))
        : values.flatMap((value, i) => (value.period.type === "current" ? [seriesOf(i, value, SERIES_COLORS[i % SERIES_COLORS.length]!)] : []));
    const reference = chart.split.type === "some" ? [] : values.flatMap((value, i) => (value.period.type === "current" ? [] : [seriesOf(i, value, REFERENCE_COLOR)]));
    // Its legend names more than one series, unless the chart hides it.
    const legend = chart.legend.type !== "hidden" && (chart.split.type === "some" || current.length + reference.length > 1);
    const layers: ChartSpec[] = [
        ...(current.length > 0 ? [layerOf(current, mark, stack === undefined ? {} : { stack })] : []),
        ...(reference.length > 0 ? [layerOf(reference, "line", { width: REFERENCE_WIDTH })] : []),
    ];
    const categories = band?.drawnCategories();

    // A mark stands for its category, and for its split's value where the chart splits.
    const splitType = folded.keyTypes[1];
    const splitField = chart.split.type === "some" ? chart.split.value : undefined;
    const splits = splitField === undefined || splitType === undefined ? undefined : new Map(groups.flatMap((group): [string, ClickedGroup][] => (
        group.keys[1] === undefined ? [] : [[groupLabel(group.keys[1], splitType, undefined, made.words, made.m), { group: { field: splitField, bucket: none }, key: group.keys[1], type: splitType }]]
    )));
    const clicked = clickedBy(placesClicked(groups, folded, chart.x, place), splits);
    const percent = stack === "percent";
    const format: ValueFormat | undefined = percent ? variant("percent", null) : formatOf(values[0], made);
    // The measure's ticks: over every value drawn and each goal, from zero for a mark filled from it — its bounds, zero
    // and ticks as its author set them (#1960).
    const valueAxis = chart.axes.value;
    const axis = percent ? sharesOf(valueAxis) : ticksOver(
        [...drawn(current, stack !== undefined), ...drawn(reference, false), ...goalsOf(values)], zeroOf(valueAxis, kind !== "line"), format,
        intervalsOf(valueAxis, 2), boundsOf(valueAxis),
    );
    const goals = goalNodes(percent ? [] : values, axis, made);
    if (horizontal) {
        const [only] = current;
        // One series of bars says each value at its bar's end, and draws no axis under them (the chart rules' driver bars) —
        // unless its author set its axis, whose bounds an end's number would stand past (#1960).
        if (alone && only !== undefined && reference.length === 0 && stack === undefined && !axisIsSet(valueAxis)) {
            // Each end's number at the scale of the largest bar that is no Other: `1210k` beside `612k`.
            const largest = groups.reduce((most, group) => {
                const at = valueAt(group, 0);
                return at === undefined || place(group).other ? most : Math.max(most, Math.abs(at));
            }, 0);
            const ends = only.points.map((point): ChartSpec => variant("text", {
                point: { x: point.x, value: point.value, size: none, color: none },
                text: shortNumber(point.value, format, made.words.formatters, largest === 0 ? undefined : largest),
                anchor: none, fill: none, fontSize: some(END_LABEL_SIZE), fontWeight: none,
            }));
            return { spec: frameOf([...layers, ...goals, ...ends, axisOf("axisLeft", { style: CATEGORY_STYLE, categories })], { x: "linear", y: "band" }, legend, false), shown, caption: undefined, numbers: "ticks", clicked, undrawn: NONE_UNDRAWN, axes: { value: drawnOf(axis) } };
        }
        const children = [gridOf("gridColumns"), ...layers, ...goals, axisOf("axisBottom", { format, ticks: axis }), axisOf("axisLeft", { style: CATEGORY_STYLE, categories })];
        return { spec: frameOf(children, { x: "linear", y: "band" }, legend, false), shown, caption: undefined, numbers: "ticks", clicked, undrawn: NONE_UNDRAWN, axes: { value: drawnOf(axis) } };
    }
    const children: ChartSpec[] = [
        gridOf("gridRows"),
        ...layers,
        ...goals,
        axisOf("axisBottom", number === undefined ? { time, categories } : { format: number.format, ticks: number.ticks }),
        axisOf("axisLeft", { format, ticks: axis }),
    ];
    return { spec: frameOf(children, { x: scaleOf(time, number), y: "linear" }, legend, false), shown, caption: undefined, numbers: "ticks", clicked, undrawn: NONE_UNDRAWN,
        axes: { value: drawnOf(axis), span: drawnSpan, x: numberDrawn(number) } };
}

/**
 * A split's series: one a split value, of the chart's first value — the first
 * two by their total, stacked, and the first five side by side — then the
 * rest folded into Other at each category where the fold is exact.
 */
function splitSeries(read: ReadGroups, groups: readonly ReadGroup[], value: VisualValue, stacked: boolean, place: (group: ReadGroup) => Place, made: Made, onDraw?: (group: ReadGroup) => void): ChartSeries[] {
    const type = read.keyTypes[1];
    if (type === undefined) return [];
    const compare = compareFor(type);
    // Each split value's total of the first value: what ranks it.
    const totals = new SortedMap<unknown, number>([], compare);
    for (const group of groups) {
        const key = group.keys[1];
        if (key === undefined) continue;
        totals.set(key, (totals.get(key) ?? 0) + (valueAt(group, 0) ?? 0));
    }
    const ranked = [...totals.entries()].sort((a, b) => compareFloat(b[1], a[1])).map(([key]) => key);
    const palette = stacked ? STACK_COLORS : SERIES_COLORS;
    const kept = new SortedSet(ranked.slice(0, palette.length), compare);
    const folded = foldRest({ ...read, groups }, 1, key => kept.has(key));
    const pointsOf = (among: readonly ReadGroup[]) => among.flatMap((group) => {
        const at = valueAt(group, 0);
        if (at === undefined) return [];
        onDraw?.(group);
        return [pointAt(place(group), at, value, false)];
    });
    const series = ranked.filter(key => kept.has(key)).map((key, rank): ChartSeries => ({
        key: groupLabel(key, type, undefined, made.words, made.m),
        color: palette[rank]!,
        points: pointsOf(folded.kept.filter(group => compare(group.keys[1], key) === 0)),
    }));
    if (folded.other.length === 0) return series;
    return [...series, { key: made.m.other(), color: stacked ? STACK_OTHER_COLOR : OTHER_COLOR, points: pointsOf(folded.other) }];
}

/** One series' style with a split value's overrides on top: each part unset on the value falls back to the series' own. */
function mergeStyle(base: SeriesStyle, over?: SeriesStyle): SeriesStyle {
    if (over === undefined) return base;
    return {
        color: over.color.type === "some" ? over.color : base.color,
        opacity: over.opacity.type === "some" ? over.opacity : base.opacity,
        width: over.width.type === "some" ? over.width : base.width,
        dash: over.dash.type === "some" ? over.dash : base.dash,
        curve: over.curve.type === "some" ? over.curve : base.curve,
        size: over.size.type === "some" ? over.size : base.size,
        fill: over.fill.type === "some" ? over.fill : base.fill,
    };
}

/** A split key as the text key a series' `split.styles` dict indexes it by (#1873). */
function splitStyleKey(key: unknown, type: EastType): string | undefined {
    const payload = optionPayload(type);
    const held = payload === undefined ? { value: key, type }
        : ((key as option<unknown>).type === "some" ? { value: (key as option<unknown>).value, type: payload } : undefined);
    if (held === undefined) return undefined;
    return isValueOf(held.value, StringType) ? (held.value as string) : printFor(held.type)(held.value);
}

/** A read's category groups folded by an already-chosen `keep` predicate on `dim = 0`. */
function foldCategory(read: ReadGroups, keep: ((key: unknown) => boolean) | undefined): { readonly groups: readonly ReadGroup[]; readonly read: ReadGroups; readonly exact: boolean; readonly hidden: number } {
    if (keep === undefined) return { groups: read.groups, read, exact: true, hidden: 0 };
    const folded = foldRest(read, 0, keep);
    const groups = folded.exact ? [...folded.kept, ...folded.other] : folded.kept;
    return {
        groups,
        read: { ...read, groups, of: read.of },
        exact: folded.exact,
        hidden: folded.hidden,
    };
}

/** One group per distinct category key across several reads, plus an Other representative when any has one. */
function uniqueCategoryGroups(reads: readonly (readonly ReadGroup[])[], type: EastType | undefined): ReadGroup[] {
    const seen = type === undefined ? undefined : new SortedSet<unknown>([], compareFor(type));
    const unique: ReadGroup[] = [];
    let other: ReadGroup | undefined;
    for (const groups of reads) {
        for (const group of groups) {
            const key = group.keys[0];
            if (key === undefined) {
                other ??= group;
                continue;
            }
            if (seen === undefined || !seen.has(key)) {
                seen?.add(key);
                unique.push(group);
            }
        }
    }
    if (other !== undefined) unique.push(other);
    return unique;
}

/** Whether a combo series draws a point for `group` (bands require both `low` and `high`). */
function comboDrawsGroup(series: ComboSeries, idx: { readonly value: number; readonly high: number | undefined }, group: ReadGroup): boolean {
    if (series.mark.type === "band") {
        return idx.high !== undefined && valueAt(group, idx.value) !== undefined && valueAt(group, idx.high) !== undefined;
    }
    return valueAt(group, idx.value) !== undefined;
}

/**
 * Each x category's ranking value for `high` / `low` ordering: reads
 * `valueIndex` from `read` (optionally filtering groups with `accept`, e.g.
 * skipping band groups missing `high`). When `split` is true, folds parts
 * across splits at each x with {@link foldParts} (or sums a split distinct
 * count, matching split-series totals). Categories with no qualifying value
 * are absent so they place after categories with one.
 */
function rankValuesOf(
    read: ReadGroups,
    valueIndex: number,
    split: boolean,
    keyType: EastType,
    accept?: (group: ReadGroup) => boolean,
): SortedMap<unknown, number> {
    const compareKey = compareFor(keyType);
    const values = new SortedMap<unknown, number>([], compareKey);
    if (!split) {
        for (const group of read.groups) {
            const key = group.keys[0];
            if (key === undefined || (accept !== undefined && !accept(group))) continue;
            const at = valueAt(group, valueIndex);
            if (at !== undefined) values.set(key, at);
        }
        return values;
    }
    const folded = new SortedMap<unknown, ValueParts>([], compareKey);
    for (const group of read.groups) {
        const key = group.keys[0];
        if (key === undefined || (accept !== undefined && !accept(group))) continue;
        const part = group.parts.get(valueIndex);
        if (part === undefined) continue;
        const prev = folded.get(key);
        if (prev === undefined) {
            folded.set(key, part);
        } else {
            const combined = foldParts(prev, part);
            if (combined !== undefined) {
                folded.set(key, combined);
            } else {
                const nextTop = prev.top === undefined ? part.top : part.top === undefined ? prev.top : prev.top + part.top;
                folded.set(key, { kind: "added", top: nextTop, bottom: 0 });
            }
        }
    }
    for (const [key, parts] of folded) {
        const at = partsValue(parts);
        if (at !== undefined) values.set(key, at);
    }
    return values;
}

/**
 * Each x category's ranking value for a combo chart's `high` / `low` order
 * (#1925): the value of the first drawable series whose read answered at that
 * category (skipping any band without a `high`, which draws nothing, and band
 * groups missing `high`).
 */
function comboRankValues(
    chart: ComboChart,
    indexes: ReturnType<typeof seriesIndexes>,
    unsplit: ReadGroups | undefined,
    splitReads: ReadonlyMap<string, ReadGroups>,
    keyType: EastType,
): SortedMap<unknown, number> {
    const readFor = (s: ComboSeries) => (s.split.type === "none" ? unsplit : splitReads.get(s.split.value.field));
    const firstIdx = chart.series.findIndex((s, i) => !(s.mark.type === "band" && indexes[i]!.high === undefined) && readFor(s) !== undefined);
    if (firstIdx < 0) return new SortedMap<unknown, number>([], compareFor(keyType));
    const series = chart.series[firstIdx]!;
    const idx = indexes[firstIdx]!;
    const read = readFor(series)!;
    return rankValuesOf(read, idx.value, series.split.type !== "none", keyType, (group) => comboDrawsGroup(series, idx, group));
}

/**
 * Orders distinct category keys of a chart by its x group's sort (#1925):
 * - `natural`: keys in East's order for `keyType` (`compareFor(keyType)`).
 * - `label`: axis labels A to Z (`compareFor(StringType)`), ties broken in
 *   East's key order.
 * - `high` / `low`: by `rankValues` descending / ascending
 *   (`compareFor(FloatType)`), with keys absent from `rankValues` placed after
 *   and ties broken in East's key order.
 */
function orderCategoryKeys(
    keys: readonly unknown[],
    keyType: EastType,
    x: VisualGroup,
    rankValues: SortedMap<unknown, number>,
    made: Made,
): unknown[] {
    const compareKey = compareFor(keyType);
    switch (x.sort.type) {
        case "natural":
            return [...keys].sort(compareKey);
        case "label": {
            const unit = x.bucket.type === "some" ? x.bucket.value.type : undefined;
            const starts = unit === undefined ? [] : keys.map((key) => bucketStart(key as bigint, unit));
            const span = bucketSpan(starts, made.words.formatters);
            const labels = new SortedMap<unknown, string>(
                keys.map((key): [unknown, string] => [key, axisLabel(key, keyType, x, span, made.words, made.m)]),
                compareKey,
            );
            return [...keys].sort((a, b) => {
                const byLabel = compareString(labels.get(a) ?? "", labels.get(b) ?? "");
                return byLabel !== 0 ? byLabel : compareKey(a, b);
            });
        }
        case "high": case "low": {
            const high = x.sort.type === "high";
            return [...keys].sort((a, b) => {
                const va = rankValues.get(a);
                const vb = rankValues.get(b);
                if (va === undefined && vb === undefined) return compareKey(a, b);
                if (va === undefined) return 1;
                if (vb === undefined) return -1;
                const byValue = high ? compareFloat(vb, va) : compareFloat(va, vb);
                return byValue !== 0 ? byValue : compareKey(a, b);
            });
        }
    }
}

/** Category-axis rank ordering shared by `seriesChart` and `comboChart`, tracking drawn categories by raw East key (not formatted label). */
function buildBandOrder(
    uniqueGroups: readonly ReadGroup[],
    orderedKeys: readonly unknown[],
    keptKeySet: SortedSet<unknown> | undefined,
    keyType: EastType,
    x: VisualGroup,
    place: (group: ReadGroup) => Place,
): {
    readonly sortGroups: (groups: readonly ReadGroup[]) => readonly ReadGroup[];
    readonly markDrawn: (group: ReadGroup) => void;
    readonly drawnCategories: () => string[] | undefined;
} {
    const compareKey = compareFor(keyType);
    const groupByKey = new SortedMap<unknown, ReadGroup>([], compareKey);
    let otherGroup: ReadGroup | undefined;
    for (const group of uniqueGroups) {
        const key = group.keys[0];
        if (key === undefined) otherGroup ??= group;
        else if (!groupByKey.has(key)) groupByKey.set(key, group);
    }
    const keptOrdered = keptKeySet === undefined ? orderedKeys : orderedKeys.filter((key) => keptKeySet.has(key));
    const presentKeys = keptOrdered.filter((key) => groupByKey.has(key));
    // For `label`, re-order against the final displayed labels in case `top`
    // narrowed a date span and shortened bucket labels.
    const finalKeys = x.sort.type === "label"
        ? [...presentKeys].sort((a, b) => {
            const byLabel = compareString(xKey(place(groupByKey.get(a)!).x), xKey(place(groupByKey.get(b)!).x));
            return byLabel !== 0 ? byLabel : compareKey(a, b);
        })
        : presentKeys;
    const orderedXGroups: readonly ReadGroup[] = [
        ...finalKeys.map((key) => groupByKey.get(key)!),
        ...(otherGroup === undefined ? [] : [otherGroup]),
    ];
    const categoryRank = new SortedMap<unknown, bigint>(
        finalKeys.map((key, idx): [unknown, bigint] => [key, BigInt(idx)]),
        compareKey,
    );
    const otherRank = BigInt(categoryRank.size);
    const rankOf = (group: ReadGroup): bigint => {
        const key = group.keys[0];
        return key === undefined ? otherRank : (categoryRank.get(key) ?? otherRank);
    };
    const drawnKeys = new SortedSet<unknown>([], compareKey);
    let drawnOther = false;
    return {
        sortGroups: (groups) => [...groups].sort((a, b) => compareInt(rankOf(a), rankOf(b))),
        markDrawn: (group) => {
            const key = group.keys[0];
            if (key === undefined) drawnOther = true;
            else drawnKeys.add(key);
        },
        drawnCategories: () => {
            const seen = new Set<string>();
            const list: string[] = [];
            for (const group of orderedXGroups) {
                const key = group.keys[0];
                const isDrawn = key === undefined ? drawnOther : drawnKeys.has(key);
                if (!isDrawn) continue;
                const placed = place(group).x;
                if (placed.type !== "category" || seen.has(placed.value)) continue;
                seen.add(placed.value);
                list.push(placed.value);
            }
            return list.length > 0 ? list : undefined;
        },
    };
}

/**
 * A combo chart (CHT-5, #1873, #1925): series along one axis — each drawn as
 * its own mark (line, line with points, points, area, column or band), against
 * the left or right axis, in its own style, and optionally split by a field
 * with per-value style overrides. All column series of one side share one bar
 * layer, emitted where the first of them stands; other marks emit one layer
 * per drawn series in series order.
 *
 * Uses a time axis when no series is a column and x is a date bucket, and a
 * number axis when none is and x is a number in its values' own order
 * (#1960), across the numbers a series draws at. On a
 * category (band) axis, the axis domain and every series' points follow
 * `chart.x.sort` after joining every read: `natural` in East's order for the
 * key type; `label` A to Z by displayed axis label; `high` / `low` by the
 * first drawable series' value (folded across splits when that series is
 * split), with categories only later series draw placed after in East's key
 * order; `Other` (from `top`) always last.
 */
function comboChart(chart: ComboChart, asks: readonly VisualAsk[], answers: readonly VisualAnswer[], values: readonly VisualValue[], made: Made): ChartModel | undefined {
    const indexes = seriesIndexes(chart);
    const drawable = chart.series.map((series, i) => ({ series, idx: indexes[i]! }))
        .filter(({ series, idx }) => !(series.mark.type === "band" && idx.high === undefined));
    const hasUnsplit = drawable.some(({ series }) => series.split.type === "none");
    // Over a number its axis can scale, each read leaves out the groups that hold none (#1960): `leftOut` of them.
    const numbered = !chart.series.some(series => series.mark.type === "column") && numberAxisField(chart.x, made.source);
    let leftOut = 0;
    const readOf = (split?: string): ReadGroups | undefined => {
        const read = readGroups(asks, answers, values, "groups", split);
        if (read === undefined || !numbered) return read;
        const held = numberedRead(read);
        leftOut = Math.max(leftOut, held.left);
        return held.read;
    };
    const unsplit = hasUnsplit ? readOf() : undefined;
    const splitReads = new Map<string, ReadGroups>();
    for (const { series } of drawable) {
        if (series.split.type !== "some") continue;
        const field = series.split.value.field;
        if (splitReads.has(field)) continue;
        const read = readOf(field);
        if (read !== undefined) splitReads.set(field, read);
    }
    // Fall back to any answered read so an all-incomplete band combo still returns an empty model instead of undefined.
    const primary = unsplit ?? splitReads.values().next().value ?? readOf();
    if (primary === undefined) return undefined;

    const keyType = primary.keyTypes[0];
    const rawReads = [
        ...(unsplit === undefined ? [] : [unsplit]),
        ...splitReads.values(),
    ];
    // Only include keys where at least one drawable series actually draws a
    // value, so all-`none` rows never steal `x.top` slots or inflate `Other N`.
    const drawableKeySet = keyType === undefined ? undefined : new SortedSet<unknown>([], compareFor(keyType));
    if (drawableKeySet !== undefined) {
        for (const { series, idx } of drawable) {
            const read = series.split.type === "none" ? unsplit : splitReads.get(series.split.value.field);
            if (read === undefined) continue;
            for (const group of read.groups) {
                const key = group.keys[0];
                if (key !== undefined && comboDrawsGroup(series, idx, group)) drawableKeySet.add(key);
            }
        }
    }
    const allRawKeys = drawableKeySet === undefined ? [] : [...drawableKeySet];
    const rankValues = keyType === undefined ? undefined : comboRankValues(chart, indexes, unsplit, splitReads, keyType);
    const orderedKeys = keyType === undefined ? [] : orderCategoryKeys(allRawKeys, keyType, chart.x, rankValues!, made);

    const topN = chart.x.top.type === "none" ? undefined : Math.max(0, Number(chart.x.top.value));
    const keptKeySet = topN === undefined || keyType === undefined || topN >= orderedKeys.length
        ? undefined
        : new SortedSet<unknown>(orderedKeys.slice(0, topN), compareFor(keyType));
    const keepX = keptKeySet === undefined ? undefined : (key: unknown) => keptKeySet.has(key);

    const unsplitCat = unsplit === undefined ? undefined : foldCategory(unsplit, keepX);
    const splitCats = new Map<string, ReturnType<typeof foldCategory>>();
    for (const [field, read] of splitReads) {
        splitCats.set(field, foldCategory(read, keepX));
    }
    const primaryCat = unsplitCat ?? splitCats.values().next().value ?? foldCategory(primary, keepX);
    const allCats = [
        ...(unsplitCat === undefined ? [] : [unsplitCat]),
        ...splitCats.values(),
    ];
    const allGroups = allCats.map((cat) => cat.groups);
    const hiddenCount = keptKeySet === undefined ? 0 : Math.max(0, orderedKeys.length - keptKeySet.size);
    const hasOther = allGroups.some((groups) => groups.some((group) => group.keys[0] === undefined));
    const allFoldedExact = allCats.every((cat) => cat.hidden === 0 || cat.exact);
    const foldedCount = hasOther ? Math.min(hiddenCount, Math.max(0, ...allCats.map((cat) => (cat.exact ? cat.hidden : 0)))) : 0;
    let cut: ChartModel["shown"];
    for (const read of rawReads) {
        const shownKeys = firstKeyCount(read.groups, keyType);
        if (read.of > shownKeys) {
            cut = { shown: shownKeys, of: read.of };
            break;
        }
    }
    const shown: ChartModel["shown"] = keptKeySet === undefined || hiddenCount === 0
        ? cut
        : allFoldedExact
            ? (cut === undefined ? undefined : { shown: keptKeySet.size, of: Math.max(orderedKeys.length, cut.of) })
            : { shown: keptKeySet.size, of: Math.max(orderedKeys.length, cut?.of ?? 0) };

    const hasColumns = chart.series.some((series) => series.mark.type === "column");
    const uniqueGroups = uniqueCategoryGroups(allGroups, keyType);
    const { place, time, number, span: drawnSpan } = placesOf(
        uniqueGroups, primaryCat.read, chart.x, foldedCount, !hasColumns, made, hasColumns ? {} : spanOf(chart.axes.x),
        hasColumns ? undefined : { set: chart.axes.number, draws: key => drawableKeySet?.has(key) ?? false },
    );

    // On a category (band) axis, fix both the band domain and each series' point
    // order to `chart.x.sort` (Other always last); a time axis is unaffected, and a number axis stands only under the
    // values' own order.
    const band = time === undefined && number === undefined && keyType !== undefined
        ? buildBandOrder(uniqueGroups, orderedKeys, keptKeySet, keyType, chart.x, place)
        : undefined;
    const compareTimeKey = (time !== undefined || number !== undefined) && keyType !== undefined ? compareFor(keyType) : undefined;
    const sortDrawn = (groups: readonly ReadGroup[]): readonly ReadGroup[] =>
        band !== undefined
            ? band.sortGroups(groups)
            : compareTimeKey !== undefined
                ? [...groups].sort((a, b) => compareTimeKey(a.keys[0], b.keys[0]))
                : groups;
    const markDrawn = (group: ReadGroup) => { band?.markDrawn(group); };

    // Clicks: x category from every read, split value by drawn series key (Other series are non-clickable).
    const xs = new Map<string, ClickedGroup>();
    const addXs = (groups: readonly ReadGroup[], read: ReadGroups) => {
        for (const [k, v] of placesClicked(groups, read, chart.x, place)) xs.set(k, v);
    };
    if (unsplitCat !== undefined) addXs(unsplitCat.groups, unsplitCat.read);
    for (const cat of splitCats.values()) addXs(cat.groups, cat.read);
    const seriesClicked = new Map<string, ClickedGroup>();
    const otherSeriesKeys = new Set<string>();

    const stack = chart.stack.type === "none" ? undefined : chart.stack.type;
    const layers: ChartSpec[] = [];
    // Column series of each side share one bar layer, emitted where the first of them stands.
    const columnBuckets: Record<"left" | "right", { slot: number; data: ChartSeries[]; legend: boolean } | undefined> = { left: undefined, right: undefined };
    const sides = {
        left: { values: [] as number[], zero: false, otherMarks: false },
        right: { values: [] as number[], zero: false, otherMarks: false },
    };
    const drawableBySide: Record<"left" | "right", VisualValue[]> = { left: [], right: [] };
    let drawnIndex = 0;
    let legendEntries = 0;
    // Each series that drew no point, by its index (#1959).
    const undrawn = new Map<number, readonly string[]>();

    const colorFor = (style: SeriesStyle, value: VisualValue, isOther: boolean): string => {
        const index = drawnIndex++;
        if (isOther) return OTHER_COLOR;
        if (style.color.type === "some") return style.color.value;
        return value.period.type === "current" ? SERIES_COLORS[index % SERIES_COLORS.length]! : REFERENCE_COLOR;
    };

    const emitDrawn = (
        series: ComboSeries,
        idx: { readonly value: number; readonly high: number | undefined },
        key: string,
        drawnGroups: readonly ReadGroup[],
        style: SeriesStyle,
        isOther: boolean,
    ): boolean => {
        const sideKey = series.right ? "right" : "left";
        const side = sides[sideKey];
        const color = colorFor(style, series.value, isOther);
        if (series.legend) legendEntries += 1;

        const ordered = sortDrawn(drawnGroups);
        if (series.mark.type === "band") {
            if (idx.high === undefined) return false;
            side.otherMarks = true;
            const points: ChartBandPoint[] = [];
            for (const group of ordered) {
                const lo = valueAt(group, idx.value);
                const hi = valueAt(group, idx.high);
                if (lo === undefined || hi === undefined) continue;
                const x = place(group).x;
                if (x.type === "category") markDrawn(group);
                points.push({ x, low: lo, high: hi });
                side.values.push(lo, hi);
            }
            layers.push(variant("bandArea", {
                data: [{ key, color, points }],
                curve: style.curve,
                fillOpacity: style.fill,
                axis: series.right ? some(variant("right", null)) : none,
                legend: series.legend ? none : some(false),
            }));
            return points.length > 0;
        }

        const points = ordered.flatMap((group) => {
            const at = valueAt(group, idx.value);
            if (at === undefined) return [];
            const pt = pointAt(place(group), at, series.value, false);
            if (pt.x.type === "category") markDrawn(group);
            return [pt];
        });
        const chartSeries: ChartSeries = { key, color, points };

        if (series.mark.type === "column") {
            let bucket = columnBuckets[sideKey];
            if (bucket === undefined) {
                bucket = { slot: layers.length, data: [], legend: false };
                columnBuckets[sideKey] = bucket;
                // Filled once every column series of this side has joined the bucket.
                layers.push(layerOf([], "bar", { right: series.right }));
            }
            bucket.data.push(chartSeries);
            bucket.legend ||= series.legend;
            side.zero = true;
            return points.length > 0;
        }

        const dash = style.dash.type === "some" ? SERIES_DASH[style.dash.value.type] : undefined;
        const width = style.width.type === "some" ? style.width.value : undefined;
        const opacity = style.opacity.type === "some" ? style.opacity.value : undefined;
        const radius = style.size.type === "some" ? style.size.value : undefined;
        const fillOpacity = style.fill.type === "some" ? style.fill.value : undefined;

        side.otherMarks = true;
        switch (series.mark.type) {
            case "line":
                layers.push(layerOf([chartSeries], "line", { right: series.right, dots: false, width, dash, curve: style.curve, opacity, legend: series.legend }));
                break;
            case "line_points":
                layers.push(layerOf([chartSeries], "line", { right: series.right, dots: true, width, dash, curve: style.curve, opacity, legend: series.legend }));
                break;
            case "points":
                layers.push(layerOf([chartSeries], "scatter", { right: series.right, radius, opacity, legend: series.legend }));
                break;
            case "area":
                layers.push(layerOf([chartSeries], "area", { right: series.right, width, curve: style.curve, opacity, fillOpacity, legend: series.legend }));
                side.zero = true;
                break;
        }
        side.values.push(...drawn([chartSeries], false));
        return points.length > 0;
    };

    chart.series.forEach((series, i) => {
        const idx = indexes[i]!;
        // A band without a high draws nothing.
        if (series.mark.type === "band" && idx.high === undefined) return;
        const sideKey = series.right ? "right" : "left";
        const baseName = valueName(series.value, made.source, made.m);
        const labelFor = (name: string) => (series.right ? made.m.rightAxis({ name }) : name);

        if (series.split.type === "none") {
            if (unsplitCat === undefined) return;
            drawableBySide[sideKey].push(series.value);
            if (!emitDrawn(series, idx, labelFor(baseName), unsplitCat.groups, series.style, false)) undrawn.set(i, []);
            return;
        }

        const splitField = series.split.value.field;
        const splitStyles = series.split.value.styles;
        const cat = splitCats.get(splitField);
        if (cat === undefined) return;
        const splitType = cat.read.keyTypes[1];
        if (splitType === undefined) return;
        drawableBySide[sideKey].push(series.value);
        const compare = compareFor(splitType);
        const totals = new SortedMap<unknown, number>([], compare);
        for (const group of cat.groups) {
            const key = group.keys[1];
            if (key === undefined) continue;
            totals.set(key, (totals.get(key) ?? 0) + (valueAt(group, idx.value) ?? 0));
        }
        const ranked = [...totals.entries()].sort((a, b) => compareFloat(b[1], a[1])).map(([key]) => key);
        const kept = new SortedSet(ranked.slice(0, SERIES_COLORS.length), compare);
        const folded = foldRest(cat.read, 1, (key) => kept.has(key));
        // The split values that drew no point, and how many it drew (#1959).
        const missed: string[] = [];
        let emitted = 0;
        for (const key of ranked.filter((k) => kept.has(k))) {
            const valueLabel = groupLabel(key, splitType, undefined, made.words, made.m);
            const seriesKey = labelFor(made.m.seriesSplitName({ name: baseName, value: valueLabel }));
            const styleKey = splitStyleKey(key, splitType);
            const merged = mergeStyle(series.style, styleKey === undefined ? undefined : splitStyles.get(styleKey));
            seriesClicked.set(seriesKey, { group: { field: splitField, bucket: none }, key, type: splitType });
            emitted += 1;
            if (!emitDrawn(series, idx, seriesKey, folded.kept.filter((group) => compare(group.keys[1], key) === 0), merged, false)) missed.push(valueLabel);
        }
        if (folded.other.length > 0) {
            const otherKey = labelFor(made.m.seriesSplitName({ name: baseName, value: made.m.other() }));
            otherSeriesKeys.add(otherKey);
            emitted += 1;
            if (!emitDrawn(series, idx, otherKey, folded.other, series.style, true)) missed.push(made.m.other());
        }
        if (missed.length > 0) undrawn.set(i, missed.length === emitted ? [] : missed);
    });

    // Finalise each side's grouped bar layer and accumulate its extent.
    for (const sideKey of ["left", "right"] as const) {
        const bucket = columnBuckets[sideKey];
        if (bucket === undefined) continue;
        const stacked = stack !== undefined;
        layers[bucket.slot] = layerOf(bucket.data, "bar", {
            ...(stacked ? { stack } : {}),
            right: sideKey === "right",
            legend: bucket.legend,
        });
        const side = sides[sideKey];
        side.values.push(...(stacked && stack === "percent" ? [0, 1] : drawn(bucket.data, stacked)));
    }

    const left = drawableBySide.left;
    const right = drawableBySide.right;
    const leftPercent = stack === "percent" && columnBuckets.left !== undefined && !sides.left.otherMarks;
    const rightPercent = stack === "percent" && columnBuckets.right !== undefined && !sides.right.otherMarks;
    const leftFormat: ValueFormat | undefined = leftPercent ? variant("percent", null) : formatOf(left[0], made);
    const rightFormat: ValueFormat | undefined = rightPercent ? variant("percent", null) : formatOf(right[0], made);
    // Each axis as its author set it (#1960). A right axis that shares the left's scale is the left's, worked out over
    // both sides' values and from zero where either side's marks are filled from it, drawn in the right side's format.
    const leftAxis = chart.axes.left;
    const shared = chart.axes.right.type === "shared";
    const leftValues = shared ? [...sides.left.values, ...sides.right.values, ...goalsOf(left)] : [...sides.left.values, ...goalsOf(left)];
    const leftTicks = leftPercent ? sharesOf(leftAxis) : ticksOver(
        leftValues, zeroOf(leftAxis, sides.left.zero || (shared && sides.right.zero)), leftFormat, intervalsOf(leftAxis, 2), boundsOf(leftAxis),
    );
    const rightTicks = chart.axes.right.type === "shared" ? leftTicks
        : rightPercent ? sharesOf(chart.axes.right.value)
            : ticksOver(sides.right.values, zeroOf(chart.axes.right.value, sides.right.zero), rightFormat, intervalsOf(chart.axes.right.value, 2), boundsOf(chart.axes.right.value));
    const categories = band?.drawnCategories();
    const children: ChartSpec[] = [
        gridOf("gridRows"),
        ...layers,
        ...goalNodes(leftPercent ? [] : left, leftTicks, made),
        axisOf("axisBottom", number === undefined ? { time, categories } : { format: number.format, ticks: number.ticks }),
        axisOf("axisLeft", { format: leftFormat, ticks: leftTicks }),
        ...(right.length > 0 ? [axisOf("axisRight", { format: rightFormat, ticks: rightTicks })] : []),
    ];
    const clicked: ChartModel["clicked"] = (mark) => {
        if (mark.other) return undefined;
        if (mark.series !== undefined && otherSeriesKeys.has(mark.series)) return undefined;
        const groups: ClickedGroup[] = [];
        if (mark.x !== undefined) {
            const at = xs.get(xKey(mark.x));
            if (at === undefined) return undefined;
            groups.push(at);
        }
        if (mark.series !== undefined) {
            const of = seriesClicked.get(mark.series);
            if (of !== undefined) groups.push(of);
        }
        return groups.length === 0 ? undefined : groups;
    };
    return {
        spec: frameOf(children, { x: scaleOf(time, number), y: "linear" }, chart.legend.type !== "hidden" && legendEntries > 1, right.length > 0),
        shown: shownLess(shown, firstKeyCount(primary.groups, keyType), leftOut),
        caption: undefined,
        numbers: "ticks",
        clicked,
        undrawn,
        axes: { left: drawnOf(leftTicks), right: shared ? undefined : drawnOf(rightTicks), span: drawnSpan, x: numberDrawn(number) },
    };
}

/**
 * A scatter chart (CHT-6): one point a group, at its two values; its split
 * colours the points, the first five then Other. Its axes draw no titles: a
 * line over the plot says what x and y are.
 */
function scatterChart(chart: ScatterChart, read: ReadGroups, made: Made): ChartModel {
    const shown = read.of > read.groups.length ? { shown: read.groups.length, of: read.of } : undefined;
    const splitType = read.extraTypes.get("s");
    const points = (groups: readonly ReadGroup[]) => groups.flatMap((group): ChartPoint[] => {
        const x = valueAt(group, 0);
        const y = valueAt(group, 1);
        return x === undefined || y === undefined ? [] : [{ x: variant("number", x), value: y, size: none, color: none }];
    });
    let data: ChartSeries[];
    if (splitType === undefined) {
        data = [{ key: valueName(chart.y, made.source, made.m), color: SERIES_COLORS[0]!, points: points(read.groups) }];
    } else {
        // The split's values in the order they first come, the first five a colour each and the rest Other.
        const compare = compareFor(splitType);
        const order = new SortedMap<unknown, ReadGroup[]>([], compare);
        const first: unknown[] = [];
        for (const group of read.groups) {
            const key = group.extras.get("s");
            const held = order.get(key);
            if (held === undefined) {
                order.set(key, [group]);
                first.push(key);
            } else held.push(group);
        }
        const kept = first.slice(0, SERIES_COLORS.length);
        const rest = first.slice(SERIES_COLORS.length).flatMap(key => order.get(key) ?? []);
        data = [
            ...kept.map((key, rank): ChartSeries => ({ key: groupLabel(key, splitType, undefined, made.words, made.m), color: SERIES_COLORS[rank]!, points: points(order.get(key) ?? []) })),
            ...(rest.length === 0 ? [] : [{ key: made.m.other(), color: OTHER_COLOR, points: points(rest) }]),
        ];
    }
    const every = data.flatMap(series => series.points);
    // Four ticks across and three up unless its author set them, each axis over its own values, as its author set it (#1960).
    const xTicks = ticksOver(
        every.flatMap(point => (point.x.type === "number" ? [point.x.value] : [])), zeroOf(chart.axes.x, false), formatOf(chart.x, made),
        intervalsOf(chart.axes.x, 3), boundsOf(chart.axes.x),
    );
    const yTicks = ticksOver(every.map(point => point.value), zeroOf(chart.axes.y, false), formatOf(chart.y, made), intervalsOf(chart.axes.y, 2), boundsOf(chart.axes.y));
    const children: ChartSpec[] = [
        gridOf("gridRows"),
        layerOf(data, "scatter"),
        axisOf("axisBottom", { format: formatOf(chart.x, made), ticks: xTicks }),
        axisOf("axisLeft", { format: formatOf(chart.y, made), ticks: yTicks }),
    ];
    const caption = made.m.scatterCaption({
        x: midSentence(valueName(chart.x, made.source, made.m)), xUnit: unitLabel(chart.x, made.source, made.m),
        y: midSentence(valueName(chart.y, made.source, made.m)), yUnit: unitLabel(chart.y, made.source, made.m),
    });
    // A point stands for its group, where it alone is at its x: two at one x are no one group's.
    const pointType = read.keyTypes[0];
    const xs = new Map<string, ClickedGroup>();
    const twice = new Set<string>();
    for (const group of read.groups) {
        const x = valueAt(group, 0);
        if (pointType === undefined || x === undefined || valueAt(group, 1) === undefined || group.keys[0] === undefined) continue;
        const key = xKey(variant("number", x));
        if (xs.has(key)) twice.add(key);
        xs.set(key, { group: { field: chart.point, bucket: none }, key: group.keys[0], type: pointType });
    }
    for (const key of twice) xs.delete(key);
    return { spec: frameOf(children, { x: "linear", y: "linear" }, chart.legend.type !== "hidden" && data.length > 1, false), shown, caption, numbers: "ticks", clicked: clickedBy(xs), undrawn: NONE_UNDRAWN,
        axes: { x: drawnOf(xTicks), y: drawnOf(yTicks) } };
}

/**
 * A pie (CHT-7): one slice a group, largest first; its first N — 4 unless its
 * slice says — then Other, the total less the slices drawn, which only a
 * count or a sum makes: a pie of any other value draws every slice, and says
 * what it holds of how many past the groups its program answered. Under its
 * legend, what its values are and the total they are shares of; a donut's
 * total stands over what it is, and its legend says so only where its hole
 * cannot hold that (#1692).
 */
function pieChart(chart: PieChart, read: ReadGroups, total: number | undefined, made: Made): ChartModel {
    const additive = chart.value.measure.type === "count" || chart.value.measure.type === "sum";
    const f = made.words.formatters;
    const format = formatOf(chart.value, made);
    const data = read.groups.flatMap((group) => {
        const at = valueAt(group, 0);
        return at === undefined ? [] : [{ key: groupLabel(group.keys[0], read.keyTypes[0]!, chart.slice, made.words, made.m), value: at, color: none }];
    });
    const whole = additive && total !== undefined;
    const cut = read.of > read.groups.length && !whole;
    // Other holds every group past the first ones: how many, where the pie's total makes it.
    const top = chart.slice.top.type === "some" ? Number(chart.slice.top.value) : PIE_TOP;
    const rest = whole ? Math.max(0, read.of - top) : 0;
    const unit = unitLabel(chart.value, made.source, made.m);
    const sum = whole ? total : data.reduce((held, slice) => held + slice.value, 0);
    const pie: ChartSpec = variant("pie", {
        data,
        top: additive ? (chart.slice.top.type === "some" ? some(chart.slice.top.value) : none) : some(BigInt(data.length)),
        total: whole ? some(total) : none,
        other: some(rest > 0 ? made.m.otherCount({ n: f.number(rest) }) : made.m.other()),
        donut: chart.donut,
        format: format === undefined ? none : some(format),
        // A donut's total says what it is under it; a pie's legend says what its values are shares of — and a donut's,
        // where its hole cannot hold its caption (#1692): the chart draws one or the other.
        caption: chart.donut ? some(made.m.pieCaption({ unit: unit ?? midSentence(valueName(chart.value, made.source, made.m)) })) : none,
        note: some(made.m.pieNote({ unit, total: shortNumber(sum, format, f) })),
        // What its legend shows: each slice's value and share, its name alone, or nothing — as the pie says.
        legend: some(chart.legend),
    });
    const spec: ChartSpec = variant("frame", {
        height: FILL, width: none, margin: none, xScale: variant("band", null), yScale: variant("linear", null), yScale2: none,
        tooltip: none, legend: none, slice: none, children: [pie],
    });
    // A slice stands for its group: its key is its label.
    const sliceType = read.keyTypes[0]!;
    const slices = new Map(read.groups.flatMap((group): [string, ClickedGroup][] => (
        group.keys[0] === undefined ? [] : [[groupLabel(group.keys[0], sliceType, chart.slice, made.words, made.m), { group: chart.slice, key: group.keys[0], type: sliceType }]]
    )));
    return { spec, shown: cut ? { shown: read.groups.length, of: read.of } : undefined, caption: undefined, numbers: "values", clicked: clickedBy(slices), undrawn: NONE_UNDRAWN, axes: NO_AXES };
}

/**
 * A chart visual's spec, read from its answers.
 *
 * @param chart - The chart
 * @param asks - Its asks, as the printer gave them
 * @param answers - Their answers
 * @param source - Its source
 * @param words - The words and formatters
 * @param m - The Studio's words
 * @returns The chart and what it holds; `undefined` when its groups' program did not answer
 */
export function chartModel(chart: ChartView, asks: readonly VisualAsk[], answers: readonly VisualAnswer[], source: VisualSource, words: QueryWords, m: StudioMessages): ChartModel | undefined {
    const values = visualValues(variant("chart", chart));
    const made: Made = { source, words, m };
    if (chart.type === "combo") return comboChart(chart.value, asks, answers, values, made);
    const read = readGroups(asks, answers, values, "groups");
    if (read === undefined) return undefined;
    switch (chart.type) {
        case "column": case "bar": return seriesChart(chart.type, chart.value, read, made);
        case "line": case "area": {
            // Over a number its axis can scale, it leaves out the groups that hold none (#1960).
            const held = alongAxis(chart, source) === "number" ? numberedRead(read) : { read, left: 0 };
            const model = seriesChart(chart.type, chart.value, held.read, made);
            return { ...model, shown: shownLess(model.shown, firstKeyCount(held.read.groups, held.read.keyTypes[0]), held.left) };
        }
        case "scatter": return scatterChart(chart.value, read, made);
        case "pie": {
            const total = readTotal(asks, answers, values);
            return pieChart(chart.value, read, total === undefined ? undefined : partsAt(total.parts, 0), made);
        }
    }
}
