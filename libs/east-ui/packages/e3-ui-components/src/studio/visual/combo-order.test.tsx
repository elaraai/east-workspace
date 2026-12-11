/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * A Studio combo chart's category x-axis order (#1925), measured on the SVG
 * rendered by `EastVisxChart` for the issue's reproduction: one row per day
 * (Integer 1–14), two split series where the first (`max(a)`) has no value on
 * day 1 and days 10–14 while the second (`sum(b)`) draws every day. And the
 * series of such a combo that drew no point (#1959): its model's `undrawn`,
 * and the legend rows the renderer says have no values.
 */

import { afterEach, describe, expect, it, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { ArrayType, FloatType, IntegerType, OptionType, StringType, StructType, none, some, toEastTypeValue, variant, type ValueTypeOf } from "@elaraai/east";
import { TreePathType } from "@elaraai/e3-types";
import { Studio } from "@elaraai/e3-ui";
import type { StudioSourceType } from "@elaraai/e3-ui/internal";
import { EastVisxChart, formatters, system } from "@elaraai/east-ui-components";
import { createInMemoryQueryCall } from "../../query/in-memory-call.js";
import { queryRoot } from "../../query/one-shot.js";
import { queryWords } from "../../query/model/words.js";
import { askProgram } from "../../query/visual/ask.js";
import { printVisual } from "../../query/visual/print.js";
import { printSourceOf } from "../../query/visual/source.js";
import { QUARTER_NOW, visualOf } from "../../query/visual/visual.test-utils.js";
import { studioMessages } from "../messages-en.js";
import { chartModel, type ChartSpec, type ChartView } from "./chart-spec.js";

class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
(globalThis as never as { ResizeObserver: unknown }).ResizeObserver ??= ResizeObserverStub;

afterEach(cleanup);

const v = Studio.visual;
const words = queryWords(formatters("en-AU"));
const m = studioMessages;

const DayRow = StructType({
    day: IntegerType,
    kind: StringType,
    a: OptionType(FloatType),
    b: OptionType(FloatType),
});

/**
 * Issue #1925 reproduction rows:
 * - day 1: actual, a = none, b = none
 * - days 2..9: actual, a set (non-monotonic so high/low differ from natural), b set
 * - days 10..14: forecast, a = none, b = none
 */
const A_VALUES: readonly number[] = [40, 10, 70, 20, 80, 30, 60, 50]; // days 2..9
const ROWS: ValueTypeOf<typeof DayRow>[] = [
    { day: 1n, kind: "actual", a: none, b: none },
    ...A_VALUES.map((a, i): ValueTypeOf<typeof DayRow> => ({
        day: BigInt(i + 2),
        kind: "actual",
        a: some(a),
        b: some(i + 1),
    })),
    ...[10n, 11n, 12n, 13n, 14n].map((day): ValueTypeOf<typeof DayRow> => ({
        day,
        kind: "forecast",
        a: none,
        b: none,
    })),
];

/**
 * Variant where the second-ranked split (`forecast`, lower total than `actual`)
 * holds the global highest (day 11 = 95) and global lowest (day 10 = 5) values
 * of series 1, proving `high` and `low` order across splits rather than split
 * by split.
 */
const CROSS_SPLIT_ROWS: ValueTypeOf<typeof DayRow>[] = [
    { day: 1n, kind: "actual", a: none, b: none },
    ...A_VALUES.map((a, i): ValueTypeOf<typeof DayRow> => ({
        day: BigInt(i + 2),
        kind: "actual",
        a: some(a),
        b: some(i + 1),
    })),
    { day: 10n, kind: "forecast", a: some(5), b: some(1) },
    { day: 11n, kind: "forecast", a: some(95), b: some(2) },
    { day: 12n, kind: "forecast", a: none, b: none },
];

const PATH: ValueTypeOf<typeof TreePathType> = [variant("field", "inputs"), variant("field", "daily")];
const LISTED_DAILY: ValueTypeOf<typeof StudioSourceType> = {
    key: "daily",
    name: "Daily",
    icon: "chart-line",
    description: none,
    binding: { name: "daily", source: variant("value", PATH), type: toEastTypeValue(ArrayType(DayRow)) },
    fields: [
        { id: "day", label: "Day", kind: variant("number", null), format: none },
        { id: "kind", label: "Kind", kind: variant("text", null), format: none },
        { id: "a", label: "A", kind: variant("number", null), format: none },
        { id: "b", label: "B", kind: variant("number", null), format: none },
    ],
    range: none,
};

const SOURCE = printSourceOf(LISTED_DAILY)!;
const ROOT = queryRoot([{ name: "daily", path: PATH, type: toEastTypeValue(ArrayType(DayRow)) }]);

/** Runs the reproduction combo visual over `rows` and measures its rendered bottom axis ticks and point circles. */
async function renderCombo(sort: "natural" | "label" | "high" | "low", rows: ValueTypeOf<typeof DayRow>[] = ROWS) {
    const seams = { call: createInMemoryQueryCall([{ path: PATH, type: ArrayType(DayRow), value: rows }]), split: undefined, collection: undefined, status: undefined };
    const content = v.of("daily", v.combo({
        x: v.group("day", { sort }),
        series: [
            v.series(v.max("a"), { mark: "line_points", right: true, split: "kind" }),
            v.series(v.sum("b"), { mark: "line_points", split: "kind" }),
        ],
    }));
    const visual = visualOf(content);
    if (visual.view.type !== "chart") throw new Error("not a chart");
    const chart: ChartView = visual.view.value;
    const printed = printVisual(visual, SOURCE, { filters: [] });
    if (printed.kind !== "asks") throw new Error(`printed ${printed.kind}`);
    const answers = await Promise.all(printed.asks.map(async (ask) => {
        const kept = await askProgram(ask.program, ROOT, seams, { now: QUARTER_NOW }, new AbortController().signal);
        if (kept === undefined) throw new Error("abandoned");
        return kept.value;
    }));
    const model = chartModel(chart, printed.asks, answers, LISTED_DAILY, words, m);
    if (model === undefined) throw new Error("no model");
    if (model.spec.type !== "frame") throw new Error("not a frame");
    const sized: ChartSpec = variant("frame", { ...model.spec.value, width: some(900), height: 260 });
    const { container } = render(<ChakraProvider value={system}><EastVisxChart value={sized} /></ChakraProvider>);
    const bottomTicks = [...container.querySelectorAll(".visx-axis-bottom .visx-axis-tick text")].map((t) => t.textContent ?? "");
    const circlesByGroup = [...container.querySelectorAll("svg > g > g")].map((g) => [...g.querySelectorAll("circle")].map((c) => Number(c.getAttribute("cx"))));
    return { model, bottomTicks, circlesByGroup };
}

/** Asserts every non-empty series group renders its circles strictly left-to-right. */
function expectMonotonicLeftToRight(circlesByGroup: readonly (readonly number[])[], minSeries: number) {
    const nonEmpty = circlesByGroup.filter((xs) => xs.length > 0);
    expect(nonEmpty.length).toBeGreaterThanOrEqual(minSeries);
    for (const xs of nonEmpty) {
        for (let i = 1; i < xs.length; i++) {
            expect(xs[i]!).toBeGreaterThan(xs[i - 1]!);
        }
    }
}

describe("Studio combo chart category x-axis order (#1925)", () => {
    it("places day 1 first under natural (Value order) and draws series 2 left-to-right without looping back", async () => {
        const { bottomTicks, circlesByGroup } = await renderCombo("natural");
        expect(bottomTicks).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14"]);
        expectMonotonicLeftToRight(circlesByGroup, 3);
    });

    it("orders categories A to Z under label", async () => {
        const { bottomTicks, circlesByGroup } = await renderCombo("label");
        expect(bottomTicks).toEqual(["1", "10", "11", "12", "13", "14", "2", "3", "4", "5", "6", "7", "8", "9"]);
        expectMonotonicLeftToRight(circlesByGroup, 3);
    });

    it("orders categories by the first series descending under high, with categories missing from series 1 placed after in East key order", async () => {
        const { bottomTicks, circlesByGroup } = await renderCombo("high");
        expect(bottomTicks).toEqual(["6", "4", "8", "9", "2", "7", "5", "3", "1", "10", "11", "12", "13", "14"]);
        expectMonotonicLeftToRight(circlesByGroup, 3);

        // Across splits: forecast's day 11 (95) lands first even though actual's split total is higher.
        const cross = await renderCombo("high", CROSS_SPLIT_ROWS);
        expect(cross.bottomTicks).toEqual(["11", "6", "4", "8", "9", "2", "7", "5", "3", "10", "1", "12"]);
        expectMonotonicLeftToRight(cross.circlesByGroup, 4);
    });

    it("orders categories by the first series ascending under low, with categories missing from series 1 placed after in East key order", async () => {
        const { bottomTicks, circlesByGroup } = await renderCombo("low");
        expect(bottomTicks).toEqual(["3", "5", "7", "2", "9", "8", "4", "6", "1", "10", "11", "12", "13", "14"]);
        expectMonotonicLeftToRight(circlesByGroup, 3);

        // Across splits: forecast's day 10 (5) lands first even though actual's split total is higher.
        const cross = await renderCombo("low", CROSS_SPLIT_ROWS);
        expect(cross.bottomTicks).toEqual(["10", "3", "5", "7", "2", "9", "8", "4", "6", "11", "1", "12"]);
        expectMonotonicLeftToRight(cross.circlesByGroup, 4);
    });

    it("omits categories that no series draws from the band domain", async () => {
        const seams = { call: createInMemoryQueryCall([{ path: PATH, type: ArrayType(DayRow), value: ROWS }]), split: undefined, collection: undefined, status: undefined };
        const content = v.of("daily", v.combo({
            x: v.group("day", { sort: "natural" }),
            series: [
                v.series(v.max("a"), { mark: "line_points", right: true, split: "kind" }),
                v.series(v.max("b"), { mark: "line_points", split: "kind" }),
            ],
        }));
        const visual = visualOf(content);
        if (visual.view.type !== "chart") throw new Error("not a chart");
        const printed = printVisual(visual, SOURCE, { filters: [] });
        if (printed.kind !== "asks") throw new Error(`printed ${printed.kind}`);
        const answers = await Promise.all(printed.asks.map(async (ask) => {
            const kept = await askProgram(ask.program, ROOT, seams, { now: QUARTER_NOW }, new AbortController().signal);
            if (kept === undefined) throw new Error("abandoned");
            return kept.value;
        }));
        const model = chartModel(visual.view.value, printed.asks, answers, LISTED_DAILY, words, m);
        if (model === undefined || model.spec.type !== "frame") throw new Error("no frame");
        const sized: ChartSpec = variant("frame", { ...model.spec.value, width: some(900), height: 260 });
        const { container } = render(<ChakraProvider value={system}><EastVisxChart value={sized} /></ChakraProvider>);
        const bottomTicks = [...container.querySelectorAll(".visx-axis-bottom .visx-axis-tick text")].map((t) => t.textContent ?? "");
        // Days 1 and 10..14 have neither `a` nor `b`, so only days 2..9 appear on the axis.
        expect(bottomTicks).toEqual(["2", "3", "4", "5", "6", "7", "8", "9"]);
    });

    it("does not let undrawn all-none categories steal x.top slots or inflate Other", async () => {
        const sparse: ValueTypeOf<typeof DayRow>[] = [
            { day: 1n, kind: "actual", a: none, b: none },
            { day: 5n, kind: "actual", a: some(50), b: some(10) },
            { day: 6n, kind: "actual", a: none, b: some(20) },
        ];
        const seams = { call: createInMemoryQueryCall([{ path: PATH, type: ArrayType(DayRow), value: sparse }]), split: undefined, collection: undefined, status: undefined };
        const content = v.of("daily", v.combo({
            x: v.group("day", { sort: "high", top: 2n }),
            series: [
                v.series(v.max("a"), { mark: "line_points", right: true }),
                v.series(v.max("b"), { mark: "line_points" }),
            ],
        }));
        const visual = visualOf(content);
        if (visual.view.type !== "chart") throw new Error("not a chart");
        const printed = printVisual(visual, SOURCE, { filters: [] });
        if (printed.kind !== "asks") throw new Error(`printed ${printed.kind}`);
        const answers = await Promise.all(printed.asks.map(async (ask) => {
            const kept = await askProgram(ask.program, ROOT, seams, { now: QUARTER_NOW }, new AbortController().signal);
            if (kept === undefined) throw new Error("abandoned");
            return kept.value;
        }));
        const model = chartModel(visual.view.value, printed.asks, answers, LISTED_DAILY, words, m);
        if (model === undefined || model.spec.type !== "frame") throw new Error("no frame");
        const sized: ChartSpec = variant("frame", { ...model.spec.value, width: some(600), height: 260 });
        const { container } = render(<ChakraProvider value={system}><EastVisxChart value={sized} /></ChakraProvider>);
        const bottomTicks = [...container.querySelectorAll(".visx-axis-bottom .visx-axis-tick text")].map((t) => t.textContent ?? "");
        // Undrawn day 1 must not steal slot #2 from drawn day 6 or create an Other bucket.
        expect(bottomTicks).toEqual(["5", "6"]);
    });
});

/** The model of a combo of `series` over `rows` — the reproduction's by default. */
async function comboModel(series: ReturnType<typeof v.series>[], rows: ValueTypeOf<typeof DayRow>[] = ROWS) {
    const seams = { call: createInMemoryQueryCall([{ path: PATH, type: ArrayType(DayRow), value: rows }]), split: undefined, collection: undefined, status: undefined };
    const visual = visualOf(v.of("daily", v.combo({ x: v.group("day", { sort: "natural" }), series })));
    if (visual.view.type !== "chart") throw new Error("not a chart");
    const printed = printVisual(visual, SOURCE, { filters: [] });
    if (printed.kind !== "asks") throw new Error(`printed ${printed.kind}`);
    const answers = await Promise.all(printed.asks.map(async (ask) => {
        const kept = await askProgram(ask.program, ROOT, seams, { now: QUARTER_NOW }, new AbortController().signal);
        if (kept === undefined) throw new Error("abandoned");
        return kept.value;
    }));
    const model = chartModel(visual.view.value, printed.asks, answers, LISTED_DAILY, words, m);
    if (model === undefined) throw new Error("no model");
    return model;
}

describe("A Studio combo's series that drew no point (#1959)", () => {
    test("a split value no row holds a value of is its series' undrawn value: forecast, of max(a) and of max(b)", async () => {
        const model = await comboModel([v.series(v.max("a"), { mark: "line_points", split: "kind" }), v.series(v.max("b"), { mark: "line_points", split: "kind" })]);
        expect([...model.undrawn]).toEqual([[0, ["forecast"]], [1, ["forecast"]]]);
    });

    test("a series none of which drew is undrawn whole; one that drew whole is absent", async () => {
        // `a` none on every day: max(a) draws no point; sum(b) draws every day it has a value.
        const rows = ROWS.map((row): ValueTypeOf<typeof DayRow> => ({ ...row, a: none }));
        const model = await comboModel([v.series(v.max("a"), { mark: "line_points" }), v.series(v.sum("b"), { mark: "line" })], rows);
        expect([...model.undrawn]).toEqual([[0, []]]);
    });

    test("drawn with what a row with no points says, exactly the legend rows whose series have no points say so", async () => {
        const model = await comboModel([v.series(v.max("a"), { mark: "line_points", split: "kind" }), v.series(v.max("b"), { mark: "line_points", split: "kind" })]);
        if (model.spec.type !== "frame") throw new Error("not a frame");
        const empty = new Set<string>();
        for (const child of model.spec.value.children) {
            if (child.type === "series") for (const s of child.value.data) if (s.points.length === 0) empty.add(s.key);
        }
        const sized: ChartSpec = variant("frame", { ...model.spec.value, width: some(900), height: 260 });
        const { container } = render(<ChakraProvider value={system}><EastVisxChart value={sized} noValues={m.chartNoValues()} /></ChakraProvider>);
        const rows = [...container.querySelectorAll("[data-chart-legend-entry]")];
        expect(rows.length).toBeGreaterThan(empty.size);
        expect(rows.filter((row) => row.hasAttribute("data-no-values")).map((row) => row.getAttribute("data-chart-legend-entry")).sort())
            .toEqual([...empty].sort());
        expect(empty.size).toBe(2);
    });
});
