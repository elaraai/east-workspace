/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * A Studio chart's spec (#1671), read from answers asked as e3 asks them:
 * each kind's frame and layers, the series colours and a stacked split's
 * (TIL-4), stacking and percent (CHT-3), a value over another period and a
 * goal (CHT-4), a combo's two axes (CHT-5), a scatter's split (CHT-6), a pie's
 * slices, Other and total (CHT-7), and a category past its first N (CHT-9) —
 * and each as its mock draws it: a measure's three ticks, short labels, a
 * line over dates edge to edge, a bar's value at its end, and the lines that
 * say what a scatter's axes and a pie's values are — and each axis as its
 * author set it (#1960), a line's, an area's and a combo's x over a number on
 * a number axis among them, without the groups that hold no number.
 */

import { describe, expect, it } from "vitest";
import { equalFor, none, printJq, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Studio } from "@elaraai/e3-ui";
import { Chart } from "@elaraai/east-ui/internal";
import { formatters } from "@elaraai/east-ui-components";
import { queryWords } from "../../query/model/words.js";
import { groupCondition } from "../../query/visual/clicks.js";
import type { PrintState } from "../../query/visual/print.js";
import { printStateOf } from "../../query/visual/filters.js";
import { LISTED_ORDERS, ORDERS_SOURCE, QUARTER_NOW, answered, condition } from "../../query/visual/visual.test-utils.js";
import { studioMessages } from "../messages-en.js";
import { GOAL_COLOR, NEG_COLOR, OTHER_COLOR, REFERENCE_COLOR, REFERENCE_WIDTH, alongAxis, chartModel, numberAxisField, type ChartModel, type ChartSpec, type ChartView } from "./chart-spec.js";

const v = Studio.visual;
const words = queryWords(formatters("en-AU"));
const m = studioMessages;

/** A series layer, decoded. */
type SeriesMark = ValueTypeOf<typeof Chart.Spec.Types.SeriesMark>;
/** A band layer, decoded. */
type BandArea = ValueTypeOf<typeof Chart.Spec.Types.BandArea>;

/** A chart visual's model, over the orders: the quarter's, unless the page's state is given. */
async function modelOf(content: ReturnType<typeof v.of>, state?: PrintState): Promise<ChartModel> {
    if (content.type !== "visual" || content.value.view.type !== "chart") throw new Error("not a chart");
    const chart: ChartView = content.value.view.value;
    const { asks, answers } = await answered(content, state);
    const model = chartModel(chart, asks, answers, LISTED_ORDERS, words, m);
    if (model === undefined) throw new Error("no groups answered");
    return model;
}

/** A frame's fields, narrowed on its tag. */
function frameOf(spec: ChartSpec) {
    if (spec.type !== "frame") throw new Error(`a ${spec.type}, not a frame`);
    return spec.value;
}

/** A frame's children: the recursive type's, which its decoded value holds. */
function childrenOf(spec: ChartSpec): readonly ChartSpec[] {
    return frameOf(spec).children;
}

/** A frame's series layers, in order. */
function layersOf(spec: ChartSpec): SeriesMark[] {
    return childrenOf(spec).flatMap((child): SeriesMark[] => (child.type === "series" ? [child.value] : []));
}

/** A frame's band layers, in order. */
function bandsOf(spec: ChartSpec): BandArea[] {
    return childrenOf(spec).flatMap((child): BandArea[] => (child.type === "bandArea" ? [child.value] : []));
}

/** A frame's axis of a side. */
function axisNode(spec: ChartSpec, side: "axisLeft" | "axisRight" | "axisBottom") {
    for (const child of childrenOf(spec)) if (child.type === side) return child.value;
    return undefined;
}

/** A frame's first rule: a goal's. */
function ruleNode(spec: ChartSpec) {
    for (const child of childrenOf(spec)) if (child.type === "rule") return child.value;
    return undefined;
}

/** A frame's grid rows. */
function gridRows(spec: ChartSpec) {
    for (const child of childrenOf(spec)) if (child.type === "gridRows") return child.value;
    return undefined;
}

/** An axis's own ticks and the domain they span, as `[ticks, [min, max]]`; and that it draws no title. */
function axisOf(spec: ChartSpec, side: "axisLeft" | "axisRight" | "axisBottom") {
    const axis = axisNode(spec, side);
    if (axis === undefined) return undefined;
    const ticks = axis.tickValues.type === "some" && axis.tickValues.value.type === "number" ? [...axis.tickValues.value.value] : undefined;
    const domain = axis.domain.type === "some" && axis.domain.value.type === "number" ? [axis.domain.value.value.min, axis.domain.value.value.max] : undefined;
    return { ticks, domain, titled: axis.label.type === "some" };
}

/** A month's short name, as the axis prints it. */
const month = (index: number) => words.formatters.month(new Date(Date.UTC(2026, index, 1)));

/** A layer's series as `[key, colour, [[category, value], …]]`. */
function seriesOf(layer: SeriesMark) {
    return layer.data.map(s => [s.key, s.color, s.points.map(p => [p.x.type === "category" ? p.x.value : p.x.value, p.value])]);
}

describe("chartModel", () => {
    it("draws a column chart's values as series in the chart rules' order, its axis in its first value's format", async () => {
        const model = await modelOf(v.of("orders", v.column({ x: v.group("region", { sort: "high" }), values: [v.sum("revenue"), v.count()] })));
        const frame = frameOf(model.spec);
        expect([frame.height, frame.xScale.type, frame.yScale.type, frame.legend.type]).toEqual([0, "band", "linear", "some"]);
        const [layer] = layersOf(model.spec);
        expect(layer!.mark.type).toBe("bar");
        expect(seriesOf(layer!)).toEqual([
            ["Revenue", "series.1", [["SA", 170], ["NSW", 50], ["VIC", 30], ["WA", 20]]],
            // A count of the orders is the orders.
            ["Orders", "series.2", [["SA", 2], ["NSW", 1], ["VIC", 1], ["WA", 1]]],
        ]);
        const left = childrenOf(model.spec).find(child => child.type === "axisLeft");
        expect(left?.type === "axisLeft" ? left.value.tickFormat : none).toEqual(some(variant("currency", { code: "AUD", compact: false })));
        expect(model.shown).toBeUndefined();
        // Its numbers are an axis's ticks; it has no line over its plot.
        expect([model.numbers, model.caption]).toEqual(["ticks", undefined]);
    });

    it("gives a measure axis three ticks from zero on a clean step, over every value drawn, and no title; its gridlines follow them (TIL-5)", async () => {
        // Revenue to 170 a region, beside counts of 1 and 2.
        const model = await modelOf(v.of("orders", v.column({ x: v.group("region", { sort: "high" }), values: [v.sum("revenue"), v.count()] })));
        expect(axisOf(model.spec, "axisLeft")).toEqual({ ticks: [0, 100, 200], domain: [0, 200], titled: false });
        expect(axisOf(model.spec, "axisBottom")).toEqual({ ticks: undefined, domain: undefined, titled: false });
        // Solid rows, drawn at the axis's own ticks by the chart.
        expect(gridRows(model.spec)).toEqual({ numTicks: none, dashArray: none });
        // A stack's axis reaches its tallest stack: SA's 170 and 2.
        const stacked = await modelOf(v.of("orders", v.column({ x: v.group("region"), values: [v.sum("revenue"), v.sum("units")], stack: "stacked" })));
        expect(axisOf(stacked.spec, "axisLeft")!.domain![1]).toBeGreaterThanOrEqual(170);
    });

    it("lays a bar chart along its categories, its values along x", async () => {
        const frame = frameOf((await modelOf(v.of("orders", v.bar({ x: v.group("region"), values: [v.sum("units")] })))).spec);
        expect([frame.xScale.type, frame.yScale.type, frame.legend.type]).toEqual(["linear", "band", "none"]);
    });

    it("stacks a split's first two series by their total, then Other, in the stacked split's colours (TIL-4, CHT-2)", async () => {
        const model = await modelOf(v.of("orders", v.column({
            x: v.group("ordered_at", { bucket: "month" }), values: [v.sum("revenue"), v.count()], split: "region", stack: "stacked",
        })));
        const [layer] = layersOf(model.spec);
        expect([layer!.stackId, layer!.stackOffset]).toEqual([some("stack"), none]);
        // South Australia 170, then New South Wales 50; Victoria and Western Australia Other.
        // Its months are of one year: each by its short name.
        expect(seriesOf(layer!)).toEqual([
            ["SA", "series.stack.1", [[month(6), 100], [month(7), 70]]],
            ["NSW", "series.stack.2", [[month(6), 50]]],
            ["Other", "series.stack.3", [[month(7), 30], [month(8), 20]]],
        ]);
        expect(frameOf(model.spec).xScale.type).toBe("band");
    });

    it("runs a line over dates edge to edge on a time axis, its ticks a short date; and draws no markers on it", async () => {
        const model = await modelOf(v.of("orders", v.line({ x: v.group("ordered_at", { bucket: "month" }), values: [v.sum("revenue")] })));
        const frame = frameOf(model.spec);
        expect(frame.xScale.type).toBe("time");
        const [layer] = layersOf(model.spec);
        expect([layer!.mark.type, layer!.dots]).toEqual(["line", some(false)]);
        const at = (index: number) => new Date(Date.UTC(2026, index, 1));
        expect(layer!.data[0]!.points.map(p => [p.x.type, p.x.value, p.value])).toEqual([["time", at(6), 150], ["time", at(7), 100], ["time", at(8), 20]]);
        // The axis spans its first month to its last, so the line starts and ends at the plot's edges.
        const bottom = axisNode(model.spec, "axisBottom")!;
        expect([bottom.domain, bottom.tickFormat, bottom.label]).toEqual([some(variant("time", { min: at(6), max: at(8) })), some(variant("date", "MMM")), none]);
        // A line's axis is over its values' own extent where they lie far from zero; these start near it.
        expect(axisOf(model.spec, "axisLeft")).toEqual({ ticks: [0, 100, 200], domain: [0, 200], titled: false });
        // A line over a field that is no date stays in bands.
        const byRegion = await modelOf(v.of("orders", v.line({ x: v.group("region"), values: [v.sum("revenue")] })));
        expect(frameOf(byRegion.spec).xScale.type).toBe("band");
    });

    it("prints a time axis's days and weeks with their year where they run past one year, as its months are — never three days that read as one week's", async () => {
        const byWeek = v.of("orders", v.line({ x: v.group("ordered_at", { bucket: "week" }), values: [v.sum("revenue")] }));
        const pattern = async (state?: PrintState) => axisNode((await modelOf(byWeek, state)).spec, "axisBottom")!.tickFormat;
        // The quarter's weeks are of one year: the day alone.
        expect(await pattern()).toEqual(some(variant("date", "MMM DD")));
        // Every order, with no filter — last year's too: a tick a year apart says its year.
        expect(await pattern({ filters: [] })).toEqual(some(variant("date", "MMM DD YYYY")));
        const byMonth = v.of("orders", v.line({ x: v.group("ordered_at", { bucket: "month" }), values: [v.sum("revenue")] }));
        expect(axisNode((await modelOf(byMonth, { filters: [] })).spec, "axisBottom")!.tickFormat).toEqual(some(variant("date", "MMM YYYY")));
    });

    it("stacks to a hundred percent, its axis a percent; and a line ignores the stack (CHT-1, CHT-3)", async () => {
        const percent = await modelOf(v.of("orders", v.area({ x: v.group("region"), values: [v.sum("revenue"), v.sum("units")], stack: "percent" })));
        const [layer] = layersOf(percent.spec);
        expect([layer!.mark.type, layer!.stackId, layer!.stackOffset]).toEqual(["area", some("stack"), some(variant("expand", null))]);
        const left = childrenOf(percent.spec).find(child => child.type === "axisLeft");
        expect(left?.type === "axisLeft" ? left.value.tickFormat : none).toEqual(some(variant("percent", null)));
        const line = await modelOf(v.of("orders", v.line({ x: v.group("region"), values: [v.sum("revenue")], stack: "stacked" })));
        expect(layersOf(line.spec)[0]!.stackId).toEqual(none);
    });

    it("draws a value over another period as a solid reference series in --ink-3, and a goal as a dashed rule with its label, a point on its wrong side --neg (CHT-4)", async () => {
        const model = await modelOf(v.of("orders", v.column({
            x: v.group("region", { sort: "high" }), values: [v.sum("revenue", { goal: 60 }), v.sum("revenue", { period: "year_ago", label: "A year ago" })],
        })));
        const [current, reference] = layersOf(model.spec);
        expect(current!.data[0]!.points.map(p => [p.x.value, p.color])).toEqual([["SA", none], ["NSW", some(NEG_COLOR)], ["VIC", some(NEG_COLOR)], ["WA", some(NEG_COLOR)]]);
        // What was is solid, 1.5px, with no markers; what is not yet so is dashed.
        expect([reference!.mark.type, reference!.dashArray, reference!.strokeWidth, reference!.dots, seriesOf(reference!)])
            .toEqual(["line", none, some(REFERENCE_WIDTH), some(false), [["A year ago", REFERENCE_COLOR, [["VIC", 40], ["QLD", 10]]]]]);
        // The goal's label rides its rule, inside the plot; no text stands apart from it. It reads as its axis's ticks do.
        expect(ruleNode(model.spec)).toEqual({ axis: variant("y", null), at: "60.0", stroke: GOAL_COLOR, dashArray: some("4 3"), label: some("goal 60") });
        expect(childrenOf(model.spec).some(child => child.type === "text")).toBe(false);
        // The axis holds the goal and the reference series with the columns.
        expect(axisOf(model.spec, "axisLeft")).toEqual({ ticks: [0, 100, 200], domain: [0, 200], titled: false });
    });

    it("says a bar chart's one value at each bar's end, with no axis and no grid under them; more series keep the axis", async () => {
        const model = await modelOf(v.of("orders", v.bar({ x: v.group("region", { sort: "high" }), values: [v.sum("revenue")] })));
        const kinds = childrenOf(model.spec).map(child => child.type);
        expect(kinds).toEqual(["series", "text", "text", "text", "text", "axisLeft"]);
        const ends = childrenOf(model.spec).flatMap(child => (child.type === "text" ? [[child.value.point.x.value, child.value.point.value, child.value.text, child.value.anchor, child.value.fontSize]] : []));
        // Each at its bar's own point, in the currency's amount; the chart stands it after the bar.
        expect(ends).toEqual([["SA", 170, "170.00", none, some(10)], ["NSW", 50, "50.00", none, some(10)], ["VIC", 30, "30.00", none, some(10)], ["WA", 20, "20.00", none, some(10)]]);
        // Its categories' labels are the chart rules': mono 11 in the ink.
        const left = axisNode(model.spec, "axisLeft")!;
        expect(left.tickStyle).toEqual(some({ fontSize: some("11px"), fontFamily: some(variant("mono", null)), fontWeight: some(variant("normal", null)), color: some("fg"), letterSpacing: none }));
        const two = await modelOf(v.of("orders", v.bar({ x: v.group("region"), values: [v.sum("revenue"), v.sum("units")] })));
        expect(childrenOf(two.spec).map(child => child.type)).toEqual(["gridColumns", "series", "axisBottom", "axisLeft"]);
        expect(axisOf(two.spec, "axisBottom")).toEqual({ ticks: [0, 100, 200], domain: [0, 200], titled: false });
    });

    it("folds a category past its first N into Other, exactly; a distinct count's rest is left out and said (CHT-9)", async () => {
        const folded = await modelOf(v.of("orders", v.bar({ x: v.group("region", { sort: "high", top: 2n }), values: [v.mean("revenue")] })));
        // Other says how many it holds, and its own bar is --ink-5.
        expect(seriesOf(layersOf(folded.spec)[0]!)).toEqual([["Average revenue", "series.1", [["SA", 85], ["NSW", 50], ["Other 2", 25]]]]);
        expect(layersOf(folded.spec)[0]!.data[0]!.points.map(p => p.color)).toEqual([none, none, some(OTHER_COLOR)]);
        // Its end's number is at the scale of the largest bar that is no Other.
        expect(childrenOf(folded.spec).flatMap(child => (child.type === "text" ? [child.value.text] : []))).toEqual(["85.00", "50.00", "25.00"]);
        expect(folded.shown).toBeUndefined();
        const distinct = await modelOf(v.of("orders", v.bar({ x: v.group("region", { sort: "high", top: 2n }), values: [v.distinct("customer")] })));
        expect(seriesOf(layersOf(distinct.spec)[0]!)[0]![2]).toHaveLength(2);
        expect(distinct.shown).toEqual({ shown: 2, of: 4 });
    });

    it("draws a combo's columns and lines against their axes, with no axis titles: the legend names the series read against the right (CHT-5)", async () => {
        const model = await modelOf(v.of("orders", v.combo({ x: v.group("region"), columns: [v.left(v.sum("revenue"))], lines: [v.right(v.ratio("revenue", "units"))] })));
        const frame = frameOf(model.spec);
        expect(frame.yScale2).toEqual(some(variant("linear", null)));
        // A combo's line marks its columns' categories.
        expect(layersOf(model.spec).map(layer => [layer.mark.type, layer.axis, layer.dots, layer.data.map(s => s.key)])).toEqual([
            ["bar", none, none, ["Revenue"]], ["line", some(variant("right", null)), some(true), ["Revenue per unit · right"]],
        ]);
        expect([axisOf(model.spec, "axisLeft")!.titled, axisOf(model.spec, "axisRight")!.titled]).toEqual([false, false]);
        // Each side has its own three ticks: the columns' from zero, the line's over its own values.
        expect(axisOf(model.spec, "axisLeft")!.ticks).toEqual([0, 100, 200]);
        expect(axisOf(model.spec, "axisRight")!.ticks).toHaveLength(3);
        // Migrated combos keep their series colours in order (`series.1`, `series.2`).
        expect(layersOf(model.spec).map(layer => layer.data.map(s => s.color))).toEqual([["series.1"], ["series.2"]]);
    });

    it("draws a combo's marks, styles, bands, draw order, column grouping and right-axis band (#1873)", async () => {
        const model = await modelOf(v.of("orders", v.combo({
            x: v.group("region", { sort: "high" }),
            series: [
                v.series(v.min("revenue", { label: "Spread" }), { mark: "band", high: v.max("revenue"), color: "series.4", fill: 0.2, curve: "linear", legend: false }),
                v.series(v.sum("revenue"), { mark: "column", color: "series.2", dash: "dashed", width: 4 }), // columns take colour only
                v.series(v.mean("revenue"), { mark: "line", dash: "dashed", width: 2.5, opacity: 0.8, curve: "stepAfter" }),
                v.series(v.sum("units"), { mark: "column" }), // joins the first left column bucket at slot 1
                v.series(v.max("units"), { mark: "points", size: 6, opacity: 0.7 }),
                v.series(v.min("units"), { mark: "area", fill: 0.35, width: 1.5, curve: "linear" }),
                v.series(v.min("margin", { label: "Margin band" }), { mark: "band", high: v.max("margin"), right: true }),
                v.series(v.count(), { mark: "band" }), // band with no high draws nothing
            ],
        })));
        // Draw order: band (0), grouped left columns (1), line (2), scatter (3), area (4), right band (5).
        const dataChildren = childrenOf(model.spec).filter((c) => c.type === "series" || c.type === "bandArea");
        expect(dataChildren.map((c) => (c.type === "bandArea" ? "bandArea" : c.value.mark.type))).toEqual(["bandArea", "bar", "line", "scatter", "area", "bandArea"]);

        const [leftBand, rightBand] = bandsOf(model.spec);
        expect([leftBand!.data[0]!.key, leftBand!.data[0]!.color, leftBand!.fillOpacity, leftBand!.curve, leftBand!.axis, leftBand!.legend])
            .toEqual(["Spread", "series.4", some(0.2), some(variant("linear", null)), none, some(false)]);
        expect([rightBand!.data[0]!.key, rightBand!.axis, rightBand!.legend])
            .toEqual(["Margin band · right", some(variant("right", null)), none]);
        // Right band alone enables yScale2 and axisRight.
        expect(frameOf(model.spec).yScale2).toEqual(some(variant("linear", null)));
        expect(axisNode(model.spec, "axisRight")).toBeDefined();

        const [bars, line, scatter, area] = layersOf(model.spec);
        // Both left columns share ONE bar layer at the first column's slot, taking colour only (no dash/width).
        expect(bars!.data.map((s) => [s.key, s.color])).toEqual([["Revenue", "series.2"], ["Units", "series.4"]]);
        expect([bars!.dashArray, bars!.strokeWidth]).toEqual([none, none]);
        // Line: dots false, dashed "6 4", width 2.5, opacity 0.8, stepAfter.
        expect([line!.dots, line!.dashArray, line!.strokeWidth, line!.opacity, line!.curve])
            .toEqual([some(false), some("6 4"), some(2.5), some(0.8), some(variant("stepAfter", null))]);
        // Points: scatter with radius 6, opacity 0.7.
        expect([scatter!.radius, scatter!.opacity]).toEqual([some(6), some(0.7)]);
        // Area: fillOpacity 0.35, width 1.5, curve linear.
        expect([area!.fillOpacity, area!.strokeWidth, area!.curve]).toEqual([some(0.35), some(1.5), some(variant("linear", null))]);
    });

    it("uses a time axis for a date-bucketed combo only when it has no column series (#1873)", async () => {
        const x = v.group("ordered_at", { bucket: "month" });
        const noColumns = await modelOf(v.of("orders", v.combo({
            x,
            series: [
                v.series(v.min("revenue"), { mark: "band", high: v.max("revenue") }),
                v.series(v.sum("units"), { mark: "points" }),
                v.series(v.mean("revenue"), { mark: "line", dash: "dotted" }),
            ],
        })));
        expect(frameOf(noColumns.spec).xScale.type).toBe("time");
        expect(layersOf(noColumns.spec)[1]!.dashArray).toEqual(some("2 3"));

        const withColumn = await modelOf(v.of("orders", v.combo({
            x,
            series: [
                v.series(v.sum("units"), { mark: "column" }),
                v.series(v.mean("revenue"), { mark: "line" }),
            ],
        })));
        expect(frameOf(withColumn.spec).xScale.type).toBe("band");
    });

    it("draws a combo's split series with per-value styles and clicks on both unsplit and split marks (#1873)", async () => {
        const model = await modelOf(v.of("orders", v.combo({
            x: v.group("ordered_at", { bucket: "month" }),
            series: [
                v.series(v.sum("revenue"), { mark: "line" }),
                v.series(v.sum("units"), {
                    mark: "line_points",
                    dash: "dashed",
                    split: {
                        field: "region",
                        styles: {
                            SA: { dash: "solid", color: "series.5" },
                            VIC: { dash: "dotted" },
                        },
                    },
                }),
            ],
        })));
        // Unsplit line first, then split values ranked by total units (SA 5, VIC 5, NSW 1, WA 1).
        const layers = layersOf(model.spec);
        expect(layers.map((l) => [l.data[0]!.key, l.data[0]!.color, l.dashArray, l.dots])).toEqual([
            ["Revenue", "series.1", none, some(false)],
            ["Units · SA", "series.5", none, some(true)],
            ["Units · VIC", "series.3", some("2 3"), some(true)],
            ["Units · NSW", "series.4", some("6 4"), some(true)],
            ["Units · WA", "series.5", some("6 4"), some(true)],
        ]);
        // Clicks: unsplit mark carries [x], split mark carries [x, region], split legend carries [region], unsplit legend carries none.
        const said = (groups: ReturnType<ChartModel["clicked"]>) => groups?.map((clicked) => printJq(groupCondition(clicked.group, clicked.key, clicked.type)!).text);
        const july = layers[0]!.data[0]!.points[0]!.x;
        expect(said(model.clicked({ series: "Revenue", x: july, other: false }))).toEqual([`(.ordered_at | strftime("%Y-%m")) == "2026-07"`]);
        expect(model.clicked({ series: "Revenue", x: undefined, other: false })).toBeUndefined();
        expect(said(model.clicked({ series: "Units · SA", x: july, other: false }))).toEqual([`(.ordered_at | strftime("%Y-%m")) == "2026-07"`, `.region == "SA"`]);
        expect(said(model.clicked({ series: "Units · SA", x: undefined, other: false }))).toEqual([`.region == "SA"`]);

        // An all-split combo (no unsplit series) still draws on a time axis.
        const allSplit = await modelOf(v.of("orders", v.combo({
            x: v.group("ordered_at", { bucket: "month" }),
            series: [v.series(v.sum("units"), { mark: "points", split: "region" })],
        })));
        expect([frameOf(allSplit.spec).xScale.type, layersOf(allSplit.spec).length]).toEqual(["time", 4]);
    });

    it("orders a combo's category axis by x.sort (natural, label, high, low), folds split series values for high/low, keeps Other last and leaves time axes unaffected (#1925)", async () => {
        const bottomCategories = (model: ChartModel) => {
            const d = axisNode(model.spec, "axisBottom")?.domain;
            return d?.type === "some" && d.value.type === "category" ? d.value.value : undefined;
        };

        // Date-bucketed combo WITH a column uses a band axis:
        // natural = chronological (Jul, Aug, Sep); label = A to Z (Aug, Jul, Sep);
        // high / low = by first series (sum revenue split by region, folded across regions per month: Jul 150, Aug 100, Sep 20).
        const byMonth = (sort: "natural" | "label" | "high" | "low") => modelOf(v.of("orders", v.combo({
            x: v.group("ordered_at", { bucket: "month", sort }),
            series: [
                v.series(v.sum("revenue"), { mark: "column", split: "region" }),
                v.series(v.sum("units"), { mark: "line_points", right: true }),
            ],
        })));
        const nat = await byMonth("natural");
        const lab = await byMonth("label");
        const hi = await byMonth("high");
        const lo = await byMonth("low");
        expect(bottomCategories(nat)).toEqual([month(6), month(7), month(8)]);
        expect(bottomCategories(lab)).toEqual([month(7), month(6), month(8)]);
        expect(bottomCategories(hi)).toEqual([month(6), month(7), month(8)]);
        expect(bottomCategories(lo)).toEqual([month(8), month(7), month(6)]);
        // Every series' points follow the axis order (the unsplit right-axis line matches low = Sep, Aug, Jul).
        expect(layersOf(lo.spec)[1]!.data[0]!.points.map((p) => p.x.value)).toEqual([month(8), month(7), month(6)]);

        // With top: 2n, the first 2 categories in the resolved order are kept and Other always lands last.
        const topLow = await modelOf(v.of("orders", v.combo({
            x: v.group("region", { sort: "low", top: 2n }),
            series: [
                v.series(v.sum("revenue"), { mark: "column" }),
                v.series(v.sum("units"), { mark: "line_points", right: true }),
            ],
        })));
        // Revenue by region: WA 20, VIC 30, NSW 50, SA 170 -> low top 2 keeps WA, VIC, then Other 2.
        expect(bottomCategories(topLow)).toEqual(["WA", "VIC", "Other 2"]);
        expect(layersOf(topLow.spec)[0]!.data[0]!.points.map((p) => p.x.value)).toEqual(["WA", "VIC", "Other 2"]);
        expect(layersOf(topLow.spec)[1]!.data[0]!.points.map((p) => p.x.value)).toEqual(["WA", "VIC", "Other 2"]);

        // An undrawable high-less band as series 0 is skipped when ranking high/low: the first drawable series ranks.
        const skipUndrawable = await modelOf(v.of("orders", v.combo({
            x: v.group("region", { sort: "low" }),
            series: [
                v.series(v.count(), { mark: "band" }),
                v.series(v.sum("revenue"), { mark: "column" }),
            ],
        })));
        expect(bottomCategories(skipUndrawable)).toEqual(["WA", "VIC", "NSW", "SA"]);

        // Categories only a later series holds (e.g. QLD from year_ago) land after series 1's under high/low,
        // and in East's key order under natural/label.
        const withLaterOnly = (sort: "natural" | "label" | "high" | "low") => modelOf(v.of("orders", v.combo({
            x: v.group("region", { sort }),
            series: [
                v.series(v.sum("revenue"), { mark: "column" }),
                v.series(v.sum("revenue", { period: "year_ago", label: "Year ago" }), { mark: "line_points" }),
            ],
        })));
        // Current quarter has NSW (50), SA (170), VIC (30), WA (20); year_ago has QLD (10) and VIC (40).
        expect(bottomCategories(await withLaterOnly("natural"))).toEqual(["NSW", "QLD", "SA", "VIC", "WA"]);
        expect(bottomCategories(await withLaterOnly("label"))).toEqual(["NSW", "QLD", "SA", "VIC", "WA"]);
        expect(bottomCategories(await withLaterOnly("high"))).toEqual(["SA", "NSW", "VIC", "WA", "QLD"]);
        expect(bottomCategories(await withLaterOnly("low"))).toEqual(["WA", "VIC", "NSW", "SA", "QLD"]);

        // A date-bucketed combo WITHOUT columns stays a time axis (no category domain)
        // and keeps its points strictly chronological even when x.sort is high or low.
        for (const sort of ["label", "high", "low"] as const) {
            const timed = await modelOf(v.of("orders", v.combo({
                x: v.group("ordered_at", { bucket: "month", sort }),
                series: [v.series(v.sum("revenue"), { mark: "line" })],
            })));
            expect(frameOf(timed.spec).xScale.type).toBe("time");
            const timedDomain = axisNode(timed.spec, "axisBottom")!.domain;
            expect(timedDomain.type === "some" ? timedDomain.value.type : undefined).toBe("time");
            const times = layersOf(timed.spec)[0]!.data[0]!.points.map((p) => (p.x.type === "time" ? p.x.value.getTime() : -1));
            expect(times.length).toBeGreaterThanOrEqual(2);
            for (let k = 1; k < times.length; k++) expect(times[k]!).toBeGreaterThan(times[k - 1]!);
        }
    });

    it("formats a percent-stacked combo column axis as shares and suppresses unscaled goals on that side", async () => {
        const model = await modelOf(v.of("orders", v.combo({
            x: v.group("region"),
            stack: "percent",
            series: [
                v.series(v.sum("revenue", { goal: 5000 }), { mark: "column" }),
                v.series(v.sum("units"), { mark: "column" }),
                v.series(v.mean("margin"), { mark: "line", right: true }),
            ],
        })));
        expect(axisNode(model.spec, "axisLeft")!.tickFormat).toEqual(some(variant("percent", null)));
        expect(axisOf(model.spec, "axisLeft")).toEqual({ ticks: [0, 0.5, 1], domain: [0, 1], titled: false });
        expect(ruleNode(model.spec)).toBeUndefined();
        expect(axisNode(model.spec, "axisRight")).toBeDefined();
    });

    it("steps an axis of shares by whole percents, as its ticks print them: none prints rounded, and no two alike", async () => {
        // Each region's average margin, a share, on a line of its own and on a combo's right axis.
        const wholePercents = (ticks: readonly number[] | undefined) => ticks?.map((tick) => Math.abs(tick * 100 - Math.round(tick * 100)) < 1e-9);
        const line = await modelOf(v.of("orders", v.line({ x: v.group("region"), values: [v.mean("margin")] })), { filters: [] });
        expect(wholePercents(axisOf(line.spec, "axisLeft")!.ticks)).toEqual([true, true, true]);
        const combo = await modelOf(v.of("orders", v.combo({ x: v.group("region"), columns: [v.left(v.sum("revenue"))], lines: [v.right(v.mean("margin"))] })), { filters: [] });
        expect(wholePercents(axisOf(combo.spec, "axisRight")!.ticks)).toEqual([true, true, true]);
    });

    it("draws a scatter's points at their two values, its split colouring them (CHT-6)", async () => {
        const model = await modelOf(v.of("orders", v.scatter({ point: "customer", x: v.sum("units"), y: v.sum("revenue"), split: "region" })));
        const frame = frameOf(model.spec);
        expect([frame.xScale.type, frame.legend.type]).toEqual(["linear", "some"]);
        expect(seriesOf(layersOf(model.spec)[0]!)).toEqual([
            ["NSW", "series.1", [[1, 50]]], ["SA", "series.2", [[8, 130], [3, 90]]],
        ]);
        // Four ticks across and three up, no titles: the line over the plot says what x and y are.
        // Units of 1 to 8 start near zero; revenue of 50 to 130 lies far from it, so its axis is over its own extent.
        expect([axisOf(model.spec, "axisBottom")!.ticks, axisOf(model.spec, "axisLeft")!.ticks]).toEqual([[0, 3, 6, 9], [50, 100, 150]]);
        expect([axisOf(model.spec, "axisBottom")!.titled, axisOf(model.spec, "axisLeft")!.titled]).toEqual([false, false]);
        expect(model.caption).toBe("x units · y revenue, AUD");
    });

    it("draws a pie's slices of a sum with its total, so Other is the rest of it; a pie of a mean draws every slice (CHT-7)", async () => {
        const [pie] = childrenOf((await modelOf(v.of("orders", v.pie({ slice: v.group("region", { top: 2n }), value: v.sum("revenue"), donut: true })))).spec);
        expect(pie?.type).toBe("pie");
        if (pie?.type !== "pie") return;
        // Other says how many regions it holds: the four less the two drawn.
        expect([pie.value.data.map(s => [s.key, s.value]), pie.value.top, pie.value.total, pie.value.donut, pie.value.other]).toEqual([
            [["NSW", 50], ["SA", 170], ["VIC", 30], ["WA", 20]], some(2n), some(270), true, some("Other 2"),
        ]);
        // A donut's total says what it is under it, and its note says it under its legend where its hole cannot (#1692).
        expect([pie.value.caption, pie.value.note]).toEqual([some("AUD · total"), some("AUD · share of 270.00")]);
        const mean = childrenOf((await modelOf(v.of("orders", v.pie({ slice: v.group("region"), value: v.mean("revenue") })))).spec)[0]!;
        expect(mean.type === "pie" ? [mean.value.top, mean.value.total, mean.value.other] : []).toEqual([some(4n), none, some("Other")]);
    });

    it("draws a chart's legend where it names more than one series, and none where the chart hides it", async () => {
        const x = v.group("region");
        const legendOf = async (view: ReturnType<typeof v.column>) => frameOf((await modelOf(v.of("orders", view))).spec).legend.type;
        // Two values, a split, a combo's two series, a scatter's split: each a legend, unless hidden.
        expect(await Promise.all([
            legendOf(v.column({ x, values: [v.sum("revenue"), v.count()] })),
            legendOf(v.column({ x, values: [v.sum("revenue"), v.count()], legend: "hidden" })),
            legendOf(v.area({ x, values: [v.sum("revenue")], split: "customer" })),
            legendOf(v.area({ x, values: [v.sum("revenue")], split: "customer", legend: "hidden" })),
            legendOf(v.combo({ x, columns: [v.left(v.sum("revenue"))], lines: [v.right(v.count())] })),
            legendOf(v.combo({ x, columns: [v.left(v.sum("revenue"))], lines: [v.right(v.count())], legend: "hidden" })),
            legendOf(v.scatter({ point: "customer", x: v.sum("units"), y: v.sum("revenue"), split: "region" })),
            legendOf(v.scatter({ point: "customer", x: v.sum("units"), y: v.sum("revenue"), split: "region", legend: "hidden" })),
        ])).toEqual(["some", "none", "some", "none", "some", "none", "some", "none"]);
        // One series has none to draw either way.
        expect(await legendOf(v.line({ x, values: [v.sum("revenue")] }))).toBe("none");
    });

    it("gives a pie the legend it says: its values, its names alone, or none", async () => {
        const legendOf = async (legend?: "values" | "names" | "hidden") => {
            const [pie] = childrenOf((await modelOf(v.of("orders", v.pie({ slice: v.group("region"), value: v.sum("revenue"), ...(legend === undefined ? {} : { legend }) })))).spec);
            return pie?.type === "pie" ? pie.value.legend : none;
        };
        expect([await legendOf(), await legendOf("values"), await legendOf("names"), await legendOf("hidden")])
            .toEqual([some(variant("values", null)), some(variant("values", null)), some(variant("names", null)), some(variant("hidden", null))]);
    });

    it("prints a value by its own format in place of its field's: an axis's ticks, a bar's end, a pie's values and what they are", async () => {
        const tickFormat = (model: ChartModel, side: "axisLeft" | "axisBottom") => axisNode(model.spec, side)!.tickFormat;
        // Revenue's field is a currency: its own compact takes the axis.
        const column = await modelOf(v.of("orders", v.column({ x: v.group("region"), values: [v.sum("revenue", { format: "compact" }), v.count()] })));
        expect(tickFormat(column, "axisLeft")).toEqual(some(variant("compact", null)));
        // A bar's end says a plain number where the field's currency would keep its cents.
        const bar = await modelOf(v.of("orders", v.bar({ x: v.group("region", { sort: "high" }), values: [v.sum("revenue", { format: "number" })] })));
        expect(childrenOf(bar.spec).flatMap(child => (child.type === "text" ? [child.value.text] : []))).toEqual(["170", "50", "30", "20"]);
        // A pie's values, and its note: with no currency of its own, it names none.
        const [pie] = childrenOf((await modelOf(v.of("orders", v.pie({ slice: v.group("region"), value: v.sum("revenue", { format: "number" }) })))).spec);
        expect(pie?.type === "pie" ? [pie.value.format, pie.value.note] : []).toEqual([some(variant("number", null)), some("share of 270")]);
        // A goal's label reads in the value's own format.
        const goal = await modelOf(v.of("orders", v.column({ x: v.group("region"), values: [v.sum("units", { goal: 0.5, format: "percent" })] })));
        expect(ruleNode(goal.spec)!.label).toEqual(some("goal 50%"));
    });

    it("says under a pie's legend what its values are and the total they are shares of; its numbers are values", async () => {
        const model = await modelOf(v.of("orders", v.pie({ slice: v.group("region"), value: v.sum("revenue") })));
        const [pie] = childrenOf(model.spec);
        expect(pie?.type === "pie" ? [pie.value.note, pie.value.caption] : []).toEqual([some("AUD · share of 270.00"), none]);
        expect([model.numbers, model.caption]).toEqual(["values", undefined]);
        // A count has no currency: its source is its unit.
        const counted = childrenOf((await modelOf(v.of("orders", v.pie({ slice: v.group("region"), value: v.count(), donut: true })))).spec)[0]!;
        expect(counted.type === "pie" ? counted.value.caption : none).toEqual(some("orders · total"));
    });
    it("says the groups a mark stands for: a column's category and its split's value, a legend row's split value — and none for Other's, or a legend row naming a value (CHT-8)", async () => {
        const split = await modelOf(v.of("orders", v.column({
            x: v.group("ordered_at", { bucket: "month" }), values: [v.sum("revenue")], split: "region", stack: "stacked",
        })));
        const said = (groups: ReturnType<ChartModel["clicked"]>) => groups?.map((clicked) => printJq(groupCondition(clicked.group, clicked.key, clicked.type)!).text);
        // July's South Australia: the month, and the region.
        expect(said(split.clicked({ series: "SA", x: variant("category", month(6)), other: false })))
            .toEqual([`(.ordered_at | strftime("%Y-%m")) == "2026-07"`, `.region == "SA"`]);
        // A legend row is its split's value alone; every series at an x, the month alone.
        expect(said(split.clicked({ series: "NSW", x: undefined, other: false }))).toEqual([`.region == "NSW"`]);
        expect(said(split.clicked({ series: undefined, x: variant("category", month(7)), other: false }))).toEqual([`(.ordered_at | strftime("%Y-%m")) == "2026-08"`]);
        // Other's series is no one region.
        expect(split.clicked({ series: "Other", x: variant("category", month(7)), other: false })).toBeUndefined();

        const values = await modelOf(v.of("orders", v.column({ x: v.group("region", { top: 2n }), values: [v.sum("revenue"), v.count()] })));
        // A series that is a value names no group: its mark is its category's, and its legend row no group's.
        expect(said(values.clicked({ series: "Revenue", x: variant("category", "SA"), other: false }))).toEqual([`.region == "SA"`]);
        expect(values.clicked({ series: "Revenue", x: undefined, other: false })).toBeUndefined();
        // Other's category is no one region.
        const other = childrenOf(values.spec).flatMap((child) => (child.type === "series" ? child.value.data.flatMap((series) => series.points.map((point) => point.x)) : []))
            .find((x) => x.type === "category" && x.value.startsWith("Other"));
        expect(other === undefined ? "no Other" : values.clicked({ series: "Revenue", x: other, other: false })).toBeUndefined();
    });

    it("says the group a line's point over dates, a pie's slice and a scatter's point stand for (CHT-8)", async () => {
        const said = (groups: ReturnType<ChartModel["clicked"]>) => groups?.map((clicked) => printJq(groupCondition(clicked.group, clicked.key, clicked.type)!).text);
        // A line over dates stands on a time axis: its point's x is its bucket's first instant.
        const line = await modelOf(v.of("orders", v.line({ x: v.group("ordered_at", { bucket: "month" }), values: [v.sum("revenue")] })));
        const [first] = layersOf(line.spec)[0]!.data[0]!.points;
        expect(first!.x.type).toBe("time");
        expect(said(line.clicked({ series: "Revenue", x: first!.x, other: false }))).toEqual([`(.ordered_at | strftime("%Y-%m")) == "2026-07"`]);

        const pie = await modelOf(v.of("orders", v.pie({ slice: v.group("region", { top: 2n }), value: v.sum("revenue") })));
        expect(said(pie.clicked({ series: undefined, x: variant("category", "SA"), other: false }))).toEqual([`.region == "SA"`]);
        expect(pie.clicked({ series: undefined, x: undefined, other: true })).toBeUndefined();

        const scatter = await modelOf(v.of("orders", v.scatter({ point: "customer", x: v.sum("units"), y: v.sum("revenue") })));
        const points = layersOf(scatter.spec)[0]!.data[0]!.points;
        const groups = points.map((point) => scatter.clicked({ series: undefined, x: point.x, other: false }));
        // Each point alone at its x is its customer's; two at one x are no one customer's.
        expect(groups.some((clicked) => clicked !== undefined && clicked[0]!.group.field === "customer")).toBe(true);
        const sameX = equalFor(Chart.Spec.Types.XCoord);
        points.forEach((point, k) => expect(groups[k] === undefined).toBe(points.filter((other) => sameX(other.x, point.x)).length > 1));
    });

    it("orders seriesChart categories (natural, label, high, low) and emits an explicit category domain for split and multi-period charts", async () => {
        const categoriesOf = (model: ChartModel, side: "axisBottom" | "axisLeft" = "axisBottom") => {
            const d = axisNode(model.spec, side)!.domain;
            return d.type === "some" && d.value.type === "category" ? d.value.value : undefined;
        };

        // Split column chart by month, split by region:
        // Largest split is SA (Jul 100, Aug 70 — misses Sep), while WA has Sep (20).
        // Under natural order: Jul, Aug, Sep; under label ("A to Z"): Aug, Jul, Sep!
        const naturalSplit = await modelOf(v.of("orders", v.column({
            x: v.group("ordered_at", { bucket: "month", sort: "natural" }),
            values: [v.sum("revenue")],
            split: "region",
        })));
        expect(categoriesOf(naturalSplit)).toEqual([month(6), month(7), month(8)]);

        const labelSplit = await modelOf(v.of("orders", v.column({
            x: v.group("ordered_at", { bucket: "month", sort: "label" }),
            values: [v.sum("revenue")],
            split: "region",
        })));
        expect(categoriesOf(labelSplit)).toEqual([month(7), month(6), month(8)]);
        // Every split series' points follow label order monotonically too.
        const saSeries = layersOf(labelSplit.spec)[0]!.data.find((s) => s.key === "SA")!;
        expect(saSeries.points.map((p) => (p.x.type === "category" ? p.x.value : ""))).toEqual([month(7), month(6)]);

        // Horizontal bar chart with label order puts explicit category domain on axisLeft.
        const labelBar = await modelOf(v.of("orders", v.bar({
            x: v.group("ordered_at", { bucket: "month", sort: "label" }),
            values: [v.sum("revenue")],
        })));
        expect(categoriesOf(labelBar, "axisLeft")).toEqual([month(7), month(6), month(8)]);

        // Split column chart ordered high first ranks by combined month total (Jul 150, Aug 100, Sep 20),
        // even when a single split in one month is larger or smaller.
        const highSplit = await modelOf(v.of("orders", v.column({
            x: v.group("ordered_at", { bucket: "month", sort: "high" }),
            values: [v.sum("revenue")],
            split: "region",
        })));
        expect(categoriesOf(highSplit)).toEqual([month(6), month(7), month(8)]);

        const lowSplit = await modelOf(v.of("orders", v.column({
            x: v.group("ordered_at", { bucket: "month", sort: "low" }),
            values: [v.sum("revenue")],
            split: "region",
        })));
        expect(categoriesOf(lowSplit)).toEqual([month(8), month(7), month(6)]);

        // Multi-period column chart: year_ago holds QLD (which current lacks), while current holds NSW, SA, VIC, WA.
        // Under natural order, QLD lands between NSW and SA instead of being appended at the tail by period arrival order.
        const multiPeriod = await modelOf(v.of("orders", v.column({
            x: v.group("region", { sort: "natural" }),
            values: [v.sum("revenue", { period: "year_ago" }), v.sum("revenue")],
        })));
        expect(categoriesOf(multiPeriod)).toEqual(["NSW", "QLD", "SA", "VIC", "WA"]);

        // Time-axis line chart over date buckets remains a time axis (not category) and keeps points in chronological order
        // under label, high, and low sort so lines never zig-zag backward across time.
        for (const sort of ["label", "high", "low"] as const) {
            const timedLine = await modelOf(v.of("orders", v.line({
                x: v.group("ordered_at", { bucket: "month", sort }),
                values: [v.sum("revenue")],
            })));
            const d = axisNode(timedLine.spec, "axisBottom")!.domain;
            expect(d.type === "some" ? d.value.type : "none", sort).toBe("time");
            const times = layersOf(timedLine.spec)[0]!.data[0]!.points.map((p) => (p.x.type === "time" ? p.x.value.getTime() : -1));
            expect(times, sort).toEqual([...times].sort((a, b) => a - b));
        }

        // Truncated split column chart with x.top: refuses bogus Other bar, reports shown.of = 600 (not 3),
        // and still folds excess split series into an Other split series on the kept x categories.
        const splitTopVisual = v.of("orders", v.column({
            x: v.group("ordered_at", { bucket: "month", top: 2n }),
            values: [v.sum("revenue")],
            split: "region",
            stack: "stacked",
        }));
        const { asks, answers: rawAnswers } = await answered(splitTopVisual);
        // Simulate server cutting 600 months down to the 3 returned months (5 pair rows).
        const cutAnswers = rawAnswers.map((ans) => (ans.kind === "answered" ? { ...ans, groups: 600 } : ans));
        if (splitTopVisual.type !== "visual" || splitTopVisual.value.view.type !== "chart") throw new Error("not a chart");
        const cutModel = chartModel(splitTopVisual.value.view.value, asks, cutAnswers, LISTED_ORDERS, words, m);
        expect(cutModel?.shown).toEqual({ shown: 2, of: 600 });
        const cutSeries = layersOf(cutModel!.spec)[0]!.data;
        // 2 kept stacked splits + Other split series (proving dim=1 fold still worked despite dim=0 cut).
        expect(cutSeries.map((s) => s.key)).toContain("Other");
        // No bogus Other category on the x axis.
        expect(categoriesOf(cutModel!)).toHaveLength(2);
    });
});

describe("chartModel — a chart's axes as its author set them (#1960)", () => {
    /** A time axis's domain and explicit ticks. */
    function timeAxisOf(spec: ChartSpec) {
        const axis = axisNode(spec, "axisBottom")!;
        return {
            domain: axis.domain.type === "some" && axis.domain.value.type === "time" ? [axis.domain.value.value.min, axis.domain.value.value.max] : undefined,
            ticks: axis.tickValues.type === "some" && axis.tickValues.value.type === "time" ? [...axis.tickValues.value.value] : undefined,
        };
    }
    const at = (month: number, day = 1) => new Date(Date.UTC(2026, month, day));

    it("set bounds are the domain, its ticks even across it; a column past them is still drawn, for the plot to cut", async () => {
        const model = await modelOf(v.of("orders", v.column({ x: v.group("region", { sort: "high" }), values: [v.sum("revenue")], axes: { value: { least: 0, greatest: 100 } } })));
        expect(axisOf(model.spec, "axisLeft")).toEqual({ ticks: [0, 50, 100], domain: [0, 100], titled: false });
        // South Australia's 170 stands past the greatest: its column is drawn, and the plot's clip cuts it at the edge.
        expect(seriesOf(layersOf(model.spec)[0]!)[0]![2]).toContainEqual(["SA", 170]);
        // Ticks set: four even steps.
        const ticked = await modelOf(v.of("orders", v.column({ x: v.group("region"), values: [v.sum("revenue")], axes: { value: { least: 0, greatest: 200, ticks: 5n } } })));
        expect(axisOf(ticked.spec, "axisLeft")!.ticks).toEqual([0, 50, 100, 150, 200]);
    });

    it("draws no rule for a goal past a bound, and the goal no longer widens the axis", async () => {
        const past = await modelOf(v.of("orders", v.column({ x: v.group("region"), values: [v.sum("revenue", { goal: 160 })], axes: { value: { greatest: 100 } } })));
        expect(ruleNode(past.spec)).toBeUndefined();
        expect(axisOf(past.spec, "axisLeft")!.domain).toEqual([0, 100]);
        const inside = await modelOf(v.of("orders", v.column({ x: v.group("region"), values: [v.sum("revenue", { goal: 60 })], axes: { value: { greatest: 100 } } })));
        expect(ruleNode(inside.spec)?.at).toBe("60.0");
    });

    it("draws a lone bar chart's axis, not its ends' numbers, once anything of its axis is set", async () => {
        const model = await modelOf(v.of("orders", v.bar({ x: v.group("region", { sort: "high" }), values: [v.sum("revenue")], axes: { value: { greatest: 100 } } })));
        expect(childrenOf(model.spec).map(child => child.type)).toEqual(["gridColumns", "series", "axisBottom", "axisLeft"]);
        expect(axisOf(model.spec, "axisBottom")).toEqual({ ticks: [0, 50, 100], domain: [0, 100], titled: false });
        const omitted = await modelOf(v.of("orders", v.bar({ x: v.group("region"), values: [v.sum("revenue")], axes: { value: { zero: "omit" } } })));
        expect(childrenOf(omitted.spec).some(child => child.type === "text")).toBe(false);
    });

    it("gives a combo's right axis the left's scale where it is shared, over both sides' values, in the right side's format", async () => {
        const combo = (right: "shared" | undefined) => v.of("orders", v.combo({
            x: v.group("region"), columns: [v.left(v.sum("units"))], lines: [v.right(v.sum("revenue"))], ...(right === undefined ? {} : { axes: { right } }),
        }));
        const own = await modelOf(combo(undefined));
        expect(axisOf(own.spec, "axisLeft")!.ticks).not.toEqual(axisOf(own.spec, "axisRight")!.ticks);
        const shared = await modelOf(combo("shared"));
        const left = axisOf(shared.spec, "axisLeft")!;
        expect(axisOf(shared.spec, "axisRight")).toEqual(left);
        // The left's ticks hold the revenue on the right: 170 at most.
        expect(left.domain![1]).toBeGreaterThanOrEqual(170);
        // The right axis prints its own side's numbers: the revenue's currency.
        expect(axisNode(shared.spec, "axisRight")!.tickFormat).toEqual(some(variant("currency", { code: "AUD", compact: false })));
    });

    it("sets a scatter's x and y each as its author set them", async () => {
        const model = await modelOf(v.of("orders", v.scatter({
            point: "customer", x: v.sum("units"), y: v.sum("revenue"), axes: { x: { least: 0, greatest: 10, ticks: 6n }, y: { zero: "include" } },
        })));
        expect(axisOf(model.spec, "axisBottom")).toEqual({ ticks: [0, 2, 4, 6, 8, 10], domain: [0, 10], titled: false });
        // Revenue of 50 to 130 would read over its own extent; zero included, from it.
        expect(axisOf(model.spec, "axisLeft")).toEqual({ ticks: [0, 100, 200], domain: [0, 200], titled: false });
    });

    it("runs a time axis over the span its author set, labelled across the whole of it in whole buckets; with nothing set it is the data's, the renderer's ticks", async () => {
        const plain = await modelOf(v.of("orders", v.line({ x: v.group("ordered_at", { bucket: "month" }), values: [v.sum("revenue")] })));
        expect(timeAxisOf(plain.spec)).toEqual({ domain: [at(6), at(8)], ticks: undefined });
        const spanned = await modelOf(v.of("orders", v.line({
            x: v.group("ordered_at", { bucket: "month" }), values: [v.sum("revenue")], axes: { x: { start: at(7), end: at(11, 31) } },
        })));
        // July stands before the span, its point cut by the plot; the span's months are its ticks, from its start.
        expect(timeAxisOf(spanned.spec)).toEqual({ domain: [at(7), at(11, 31)], ticks: [at(7), at(8), at(9), at(10), at(11)] });
        // One end alone: the other is the data's.
        const ended = await modelOf(v.of("orders", v.area({ x: v.group("ordered_at", { bucket: "month" }), values: [v.sum("revenue")], axes: { x: { end: at(11, 31) } } })));
        expect(timeAxisOf(ended.spec)).toEqual({ domain: [at(6), at(11, 31)], ticks: [at(6), at(7), at(8), at(9), at(10), at(11)] });
        // Columns stand in bands: they keep the span, unread.
        const columns = await modelOf(v.of("orders", v.column({ x: v.group("ordered_at", { bucket: "month" }), values: [v.sum("revenue")], axes: { x: { end: at(11, 31) } } })));
        expect(frameOf(columns.spec).xScale.type).toBe("band");
    });

    it("labels a span wider than the data before its first point and after its last, from the span's start, a steady whole number of buckets apart", async () => {
        const byDay = (axes?: { x: { start: Date; end: Date } }) => v.of("orders", v.line({
            x: v.group("ordered_at", { bucket: "day" }), values: [v.sum("revenue")], ...(axes === undefined ? {} : { axes }),
        }));
        const plain = await modelOf(byDay());
        const points = layersOf(plain.spec)[0]!.data[0]!.points.map((p) => (p.x.type === "time" ? p.x.value.getTime() : Number.NaN));
        // June to October, 153 days: past the 120 buckets an axis is given to thin, every second day.
        const spanned = await modelOf(byDay({ x: { start: at(5, 1), end: at(9, 31) } }));
        const ticks = timeAxisOf(spanned.spec).ticks!.map((tick) => tick.getTime());
        expect(ticks[0]).toBe(at(5, 1).getTime());
        expect(ticks[0]!).toBeLessThan(Math.min(...points));
        expect(ticks[ticks.length - 1]!).toBeGreaterThan(Math.max(...points));
        expect(ticks[ticks.length - 1]!).toBeLessThanOrEqual(at(9, 31).getTime());
        const steps = new Set(ticks.slice(1).map((tick, k) => tick - ticks[k]!));
        expect([...steps]).toEqual([2 * 86_400_000]);
        // The chart with no span keeps the renderer's ticks.
        expect(timeAxisOf(plain.spec).ticks).toBeUndefined();
    });

    it("says what each axis draws — where an Axes section's Set starts a part — and draws an axis set at what it draws as it drew it", async () => {
        const line = (axes?: Parameters<typeof v.line>[0]["axes"]) => v.of("orders", v.line({
            x: v.group("ordered_at", { bucket: "month" }), values: [v.sum("revenue")], ...(axes === undefined ? {} : { axes }),
        }));
        const plain = await modelOf(line());
        expect(plain.axes).toEqual({ value: { least: 0, greatest: 200, ticks: 3 }, span: { start: at(6), end: at(8) } });
        const scatter = await modelOf(v.of("orders", v.scatter({ point: "customer", x: v.sum("units"), y: v.sum("revenue") })));
        expect(scatter.axes).toEqual({ x: { least: 0, greatest: 9, ticks: 4 }, y: { least: 50, greatest: 150, ticks: 3 } });
        const pie = await modelOf(v.of("orders", v.pie({ slice: v.group("region"), value: v.sum("revenue") })));
        expect(pie.axes).toEqual({});
        // Each part set where it is drawn: the chart as it was.
        const sameSpec = equalFor(Chart.Spec.Types.Spec);
        const parts: Parameters<typeof v.line>[0]["axes"][] = [
            { value: { least: 0 } }, { value: { greatest: 200 } }, { value: { ticks: 3n } }, { x: { start: at(6) } }, { x: { end: at(8) } },
        ];
        for (const [k, axes] of parts.entries()) expect(sameSpec((await modelOf(line(axes))).spec, plain.spec), `part ${k}`).toBe(true);
    });

    it("bounds a stack of shares' axis as its author set it; with nothing set, 0, 50% and 100%", async () => {
        const area = (axes?: { value: { greatest: number; ticks: bigint } }) =>
            v.of("orders", v.area({ x: v.group("region"), values: [v.sum("revenue"), v.sum("units")], stack: "percent", ...(axes === undefined ? {} : { axes }) }));
        expect(axisOf((await modelOf(area())).spec, "axisLeft")).toEqual({ ticks: [0, 0.5, 1], domain: [0, 1], titled: false });
        expect(axisOf((await modelOf(area({ value: { greatest: 0.5, ticks: 6n } }))).spec, "axisLeft"))
            .toEqual({ ticks: [0, 0.1, 0.2, 0.3, 0.4, 0.5], domain: [0, 0.5], titled: false });
    });

    it("draws a column whose zero is `include` exactly as one left `auto`: a column starts at zero either way", async () => {
        const auto = await modelOf(v.of("orders", v.column({ x: v.group("region"), values: [v.sum("revenue")] })));
        const include = await modelOf(v.of("orders", v.column({ x: v.group("region"), values: [v.sum("revenue")], axes: { value: { zero: "include" } } })));
        expect(equalFor(Chart.Spec.Types.Spec)(include.spec, auto.spec)).toBe(true);
    });

    it("runs a line over a number on a number axis, each point at its number, edge to edge over its values, its ticks whole numbers along an Integer", async () => {
        // Orders of 1, 2, 3 and 5 units: none of 4, which a number axis leaves its room.
        const model = await modelOf(v.of("orders", v.line({ x: v.group("units"), values: [v.sum("revenue")] })));
        expect(frameOf(model.spec).xScale.type).toBe("linear");
        expect(layersOf(model.spec)[0]!.data[0]!.points.map(p => [p.x.type, p.x.value, p.value])).toEqual([["number", 1, 70], ["number", 2, 70], ["number", 3, 100], ["number", 5, 30]]);
        // Its ends are its values' own; its ticks say the 4 no order has.
        expect(axisOf(model.spec, "axisBottom")).toEqual({ ticks: [1, 2, 3, 4, 5], domain: [1, 5], titled: false });
        // Units declare no format: the tile's short numbers print them.
        expect(axisNode(model.spec, "axisBottom")!.tickFormat).toEqual(none);
        // The value axis is as any line's.
        expect(axisOf(model.spec, "axisLeft")).toEqual({ ticks: [0, 50, 100], domain: [0, 100], titled: false });
        // An area runs over it the same way.
        const area = await modelOf(v.of("orders", v.area({ x: v.group("units"), values: [v.sum("revenue")] })));
        expect([frameOf(area.spec).xScale.type, axisOf(area.spec, "axisBottom")!.domain]).toEqual(["linear", [1, 5]]);
    });

    it("runs a number axis over a Float as over an Integer, its ticks in the format its field declares; ordered another way, its x keeps a slot a group in that order (#1925)", async () => {
        // Revenue of 20, 30, 50, 70 and 100 dollars an order.
        const model = await modelOf(v.of("orders", v.line({ x: v.group("revenue", { sort: "natural" }), values: [v.sum("units")] })));
        expect(frameOf(model.spec).xScale.type).toBe("linear");
        expect(layersOf(model.spec)[0]!.data[0]!.points.map(p => [p.x.value, p.value])).toEqual([[20, 1], [30, 5], [50, 1], [70, 2], [100, 3]]);
        expect(axisOf(model.spec, "axisBottom")).toEqual({ ticks: [20, 30, 40, 50, 60, 70, 80, 90, 100], domain: [20, 100], titled: false });
        expect(axisNode(model.spec, "axisBottom")!.tickFormat).toEqual(some(variant("currency", { code: "AUD", compact: false })));
        // Ordered by its label or by its units, each revenue stands in its own slot, in that order: a line through them
        // runs in it. Units of 1 at 20, 5 at 30, 1 at 50, 2 at 70 and 3 at 100; the tie of 20 and 50 in their keys' order.
        // A to Z is by the label each slot prints, so 100 comes first.
        const bottomCategories = (ordered: ChartModel) => {
            const d = axisNode(ordered.spec, "axisBottom")?.domain;
            return d?.type === "some" && d.value.type === "category" ? d.value.value : undefined;
        };
        const orders: [sort: "label" | "high" | "low", labels: string[], values: number[]][] = [
            ["label", ["100.0", "20.0", "30.0", "50.0", "70.0"], [3, 1, 5, 1, 2]],
            ["high", ["30.0", "100.0", "70.0", "20.0", "50.0"], [5, 3, 2, 1, 1]],
            ["low", ["20.0", "50.0", "70.0", "100.0", "30.0"], [1, 1, 2, 3, 5]],
        ];
        for (const [sort, labels, values] of orders) {
            const ordered = await modelOf(v.of("orders", v.line({ x: v.group("revenue", { sort }), values: [v.sum("units")] })));
            expect(frameOf(ordered.spec).xScale.type, sort).toBe("band");
            const points = layersOf(ordered.spec)[0]!.data[0]!.points;
            expect(points.map(p => (p.x.type === "category" ? p.x.value : undefined)), sort).toEqual(labels);
            expect(points.map(p => p.value), sort).toEqual(values);
            expect(bottomCategories(ordered), sort).toEqual(labels);
        }
    });

    it("sets a number axis as a measure axis is set: its ends, its zero and its ticks — an end set holds, and zero is held only where it is `include`", async () => {
        const line = (number?: NonNullable<Parameters<typeof v.line>[0]["axes"]>["number"]) => v.of("orders", v.line({
            x: v.group("units"), values: [v.sum("revenue")], ...(number === undefined ? {} : { axes: { number } }),
        }));
        const bottom = async (number?: Parameters<typeof line>[0]) => axisOf((await modelOf(line(number))).spec, "axisBottom");
        expect(await bottom({ least: 0, greatest: 6, ticks: 4n })).toEqual({ ticks: [0, 2, 4, 6], domain: [0, 6], titled: false });
        // One end set: the other is the values' own.
        expect(await bottom({ greatest: 8 })).toEqual({ ticks: [1, 2, 3, 4, 5, 6, 7, 8], domain: [1, 8], titled: false });
        // Fewer ticks: a wider step, still whole numbers.
        expect(await bottom({ ticks: 3n })).toEqual({ ticks: [2, 4], domain: [1, 5], titled: false });
        // Zero: held where included; left `auto` or omitted, the axis is over its values.
        expect(await bottom({ zero: "include" })).toEqual({ ticks: [0, 1, 2, 3, 4, 5], domain: [0, 5], titled: false });
        expect(await bottom({ zero: "omit" })).toEqual(await bottom());
        expect(await bottom({ zero: "auto" })).toEqual(await bottom());
        // An end set short of the values leaves their points drawn, for the plot to cut.
        const cut = await modelOf(line({ greatest: 3 }));
        expect(axisOf(cut.spec, "axisBottom")!.domain).toEqual([1, 3]);
        expect(layersOf(cut.spec)[0]!.data[0]!.points.map(p => p.x.value)).toEqual([1, 2, 3, 5]);
    });

    it("says what a number axis draws, and draws one set at what it draws as it drew it", async () => {
        const line = (axes?: Parameters<typeof v.line>[0]["axes"]) => v.of("orders", v.line({ x: v.group("units"), values: [v.sum("revenue")], ...(axes === undefined ? {} : { axes }) }));
        const plain = await modelOf(line());
        expect(plain.axes).toEqual({ value: { least: 0, greatest: 100, ticks: 3 }, span: undefined, x: { least: 1, greatest: 5, ticks: 5 } });
        const sameSpec = equalFor(Chart.Spec.Types.Spec);
        const parts: Parameters<typeof v.line>[0]["axes"][] = [{ number: { least: 1 } }, { number: { greatest: 5 } }, { number: { ticks: 5n } }];
        for (const [k, axes] of parts.entries()) expect(sameSpec((await modelOf(line(axes))).spec, plain.spec), `part ${k}`).toBe(true);
        // A time axis's span set on it is kept, unread; and a line over dates keeps its number axis, unread.
        expect(sameSpec((await modelOf(line({ x: { start: new Date(Date.UTC(2026, 6, 1)) } }))).spec, plain.spec)).toBe(true);
        const dated = (axes?: Parameters<typeof v.line>[0]["axes"]) => v.of("orders", v.line({
            x: v.group("ordered_at", { bucket: "month" }), values: [v.sum("revenue")], ...(axes === undefined ? {} : { axes }),
        }));
        expect(sameSpec((await modelOf(dated({ number: { least: 0, greatest: 9 } }))).spec, (await modelOf(dated())).spec)).toBe(true);
        expect((await modelOf(dated())).axes.x).toBeUndefined();
    });

    it("keeps a column's and a bar's numbers in bands, in the number's order: a bar needs its slot", async () => {
        const column = await modelOf(v.of("orders", v.column({ x: v.group("units"), values: [v.sum("revenue")], axes: { number: { least: 0, greatest: 9 } } })));
        expect(frameOf(column.spec).xScale.type).toBe("band");
        expect(seriesOf(layersOf(column.spec)[0]!)).toEqual([["Revenue", "series.1", [["1", 70], ["2", 70], ["3", 100], ["5", 30]]]]);
        expect(column.axes.x).toBeUndefined();
        const bar = await modelOf(v.of("orders", v.bar({ x: v.group("units"), values: [v.sum("revenue"), v.count()] })));
        expect([frameOf(bar.spec).xScale.type, frameOf(bar.spec).yScale.type]).toEqual(["linear", "band"]);
        expect(bar.axes.x).toBeUndefined();
    });

    it("runs a combo over a number on a number axis only when it has no column series", async () => {
        const x = v.group("units");
        const noColumns = await modelOf(v.of("orders", v.combo({
            x,
            series: [v.series(v.min("revenue"), { mark: "band", high: v.max("revenue") }), v.series(v.sum("revenue"), { mark: "line_points" }), v.series(v.count(), { mark: "points", right: true })],
            axes: { number: { least: 0, greatest: 6, ticks: 4n } },
        })));
        expect(frameOf(noColumns.spec).xScale.type).toBe("linear");
        expect(axisOf(noColumns.spec, "axisBottom")).toEqual({ ticks: [0, 2, 4, 6], domain: [0, 6], titled: false });
        expect(noColumns.axes.x).toEqual({ least: 0, greatest: 6, ticks: 4 });
        expect(layersOf(noColumns.spec)[0]!.data[0]!.points.map(p => [p.x.type, p.x.value, p.value])).toEqual([["number", 1, 70], ["number", 2, 70], ["number", 3, 100], ["number", 5, 30]]);
        expect(bandsOf(noColumns.spec)[0]!.data[0]!.points.map(p => [p.x.value, p.low, p.high])).toEqual([[1, 20, 50], [2, 70, 70], [3, 100, 100], [5, 30, 30]]);
        const withColumn = await modelOf(v.of("orders", v.combo({
            x, series: [v.series(v.sum("revenue"), { mark: "column" }), v.series(v.count(), { mark: "line", right: true })], axes: { number: { least: 0, greatest: 6 } },
        })));
        expect(frameOf(withColumn.spec).xScale.type).toBe("band");
        expect(withColumn.axes.x).toBeUndefined();
    });

    it("keeps bands where a number axis has no place for a group: Other, one number alone with no end set", async () => {
        // Past its first two, the rest are Other, which is no number.
        const folded = await modelOf(v.of("orders", v.line({ x: v.group("units", { top: 2n }), values: [v.sum("revenue")] })));
        expect(frameOf(folded.spec).xScale.type).toBe("band");
        // New South Wales's one order: one number alone stands in its band — until its author sets an end.
        const nsw = printStateOf([{ source: "orders", where: condition(`.region == "NSW"`), from: none }], "orders", ORDERS_SOURCE, QUARTER_NOW);
        const one = (axes?: Parameters<typeof v.line>[0]["axes"]) => modelOf(v.of("orders", v.line({ x: v.group("units"), values: [v.sum("revenue")], ...(axes === undefined ? {} : { axes }) })), nsw);
        expect(frameOf((await one()).spec).xScale.type).toBe("band");
        const pinned = await one({ number: { least: 0 } });
        expect([frameOf(pinned.spec).xScale.type, axisOf(pinned.spec, "axisBottom")]).toEqual(["linear", { ticks: [0, 1], domain: [0, 1], titled: false }]);
    });

    it("leaves a group that holds no number out of a number axis, and says it holds fewer groups: one blank never costs a chart its axis", async () => {
        // Margins of 10%, 20%, 30% and 40%, and New South Wales's order, which has none.
        const line = await modelOf(v.of("orders", v.line({ x: v.group("margin"), values: [v.sum("revenue")] })));
        expect(frameOf(line.spec).xScale.type).toBe("linear");
        expect(layersOf(line.spec)[0]!.data[0]!.points.map(p => [p.x.type, p.x.value, p.value])).toEqual([["number", 0.1, 70], ["number", 0.2, 100], ["number", 0.3, 30], ["number", 0.4, 20]]);
        expect(axisOf(line.spec, "axisBottom")!.domain).toEqual([0.1, 0.4]);
        // Its tile says it holds four of the five groups.
        expect(line.shown).toEqual({ shown: 4, of: 5 });
        // A combo with no column series leaves it out of every series, split or not.
        const combo = await modelOf(v.of("orders", v.combo({
            x: v.group("margin"), series: [v.series(v.sum("revenue"), { mark: "line" }), v.series(v.sum("units"), { mark: "points", split: "region" })],
        })));
        expect(frameOf(combo.spec).xScale.type).toBe("linear");
        expect(layersOf(combo.spec).map(layer => [layer.data[0]!.key, layer.data[0]!.points.map(p => [p.x.value, p.value])])).toEqual([
            ["Revenue", [[0.1, 70], [0.2, 100], [0.3, 30], [0.4, 20]]],
            ["Units · SA", [[0.1, 2], [0.2, 3]]], ["Units · VIC", [[0.3, 5]]], ["Units · WA", [[0.4, 1]]],
        ]);
        expect(combo.shown).toEqual({ shown: 4, of: 5 });
        // Where its numbers stand a slot each — columns, or an order its author chose — the group with none keeps its slot.
        const slots = async (view: ReturnType<typeof v.column>) => {
            const model = await modelOf(v.of("orders", view));
            return [frameOf(model.spec).xScale.type, layersOf(model.spec)[0]!.data[0]!.points.length, model.shown];
        };
        expect(await slots(v.column({ x: v.group("margin"), values: [v.sum("revenue")] }))).toEqual(["band", 5, undefined]);
        expect(await slots(v.line({ x: v.group("margin", { sort: "high" }), values: [v.sum("revenue")] }))).toEqual(["band", 5, undefined]);
        // Kept to its first two, its rest is Other, which keeps it to bands: the two, and Other — of the four that hold a number.
        const kept = await modelOf(v.of("orders", v.line({ x: v.group("margin", { top: 2n }), values: [v.sum("revenue")] })));
        expect([frameOf(kept.spec).xScale.type, layersOf(kept.spec)[0]!.data[0]!.points.map(p => p.value), kept.shown]).toEqual(["band", [70, 100, 50], { shown: 4, of: 5 }]);
        // A chart every group of which holds its number says nothing of how many it holds.
        expect((await modelOf(v.of("orders", v.line({ x: v.group("units"), values: [v.sum("revenue")] })))).shown).toBeUndefined();
    });

    it("steps a number axis of shares by whole percents, every group a number", async () => {
        // The four orders whose margin is known: 10%, 20%, 30% and 40%.
        const known = printStateOf([{ source: "orders", where: condition(`.region != "NSW" and .ordered_at >= "2026-07-01"`), from: none }], "orders", ORDERS_SOURCE, QUARTER_NOW);
        const model = await modelOf(v.of("orders", v.line({ x: v.group("margin"), values: [v.sum("revenue")] })), known);
        expect(frameOf(model.spec).xScale.type).toBe("linear");
        // Five percent apart: on its own step a seven-tick axis of 0.1 to 0.4 would be the same, and a finer one never half a percent.
        expect(axisOf(model.spec, "axisBottom")).toEqual({ ticks: [0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4], domain: [0.1, 0.4], titled: false });
        expect(axisNode(model.spec, "axisBottom")!.tickFormat).toEqual(some(variant("percent", null)));
        // Asked for ten between 10% and 12%, it draws three: 10%, 11% and 12%, never 10.2%.
        const narrow = printStateOf([{ source: "orders", where: condition(`.region == "SA"`), from: none }], "orders", ORDERS_SOURCE, QUARTER_NOW);
        const pinned = await modelOf(v.of("orders", v.line({ x: v.group("margin"), values: [v.sum("revenue")], axes: { number: { least: 0.1, greatest: 0.12, ticks: 10n } } })), narrow);
        expect(axisOf(pinned.spec, "axisBottom")).toEqual({ ticks: [0.1, 0.11, 0.12], domain: [0.1, 0.12], titled: false });
    });

    it("says a mark on a number axis stands for its number's group", async () => {
        const model = await modelOf(v.of("orders", v.line({ x: v.group("units"), values: [v.sum("revenue")] })));
        const said = (groups: ReturnType<ChartModel["clicked"]>) => groups?.map((clicked) => printJq(groupCondition(clicked.group, clicked.key, clicked.type)!).text);
        const third = layersOf(model.spec)[0]!.data[0]!.points[2]!;
        expect(said(model.clicked({ series: "Revenue", x: third.x, other: false }))).toEqual([".units == 3"]);
    });

    it("takes a number field as a number axis's unless it is bucketed, ordered another way than by its values, holds IDs, or is no number", () => {
        const listed = (id: string, kind: "number" | "text" | "date") => ({ ...LISTED_ORDERS, fields: [...LISTED_ORDERS.fields, { id, label: id, kind: variant(kind, null), format: none }] });
        expect(numberAxisField(v.group("units"), LISTED_ORDERS)).toBe(true);
        expect(numberAxisField(v.group("revenue"), LISTED_ORDERS)).toBe(true);
        expect(numberAxisField(v.group("region"), LISTED_ORDERS)).toBe(false);
        expect(numberAxisField(v.group("ordered_at", { bucket: "month" }), LISTED_ORDERS)).toBe(false);
        // Ordered another way than by its values, its groups stand a slot each in that order (#1925).
        for (const sort of ["label", "high", "low"] as const) expect(numberAxisField(v.group("units", { sort }), LISTED_ORDERS), sort).toBe(false);
        expect(numberAxisField(v.group("units", { sort: "natural" }), LISTED_ORDERS)).toBe(true);
        // A field that holds IDs is a name, never an amount.
        expect(numberAxisField(v.group("order_id"), listed("order_id", "number"))).toBe(false);
        expect(numberAxisField(v.group("id"), listed("id", "number"))).toBe(false);
        expect(numberAxisField(v.group("line_order"), listed("line_order", "number"))).toBe(false);
        expect(numberAxisField(v.group("orders_held"), listed("orders_held", "number"))).toBe(true);
        // A field the source does not list, or no source at all.
        expect(numberAxisField(v.group("weight"), LISTED_ORDERS)).toBe(false);
        expect(numberAxisField(v.group("units"), undefined)).toBe(false);
    });

    it("says the axis each chart's x can stand on, which is the scale its frame draws: a time axis, a number axis, or bands", async () => {
        const byMonth = v.group("ordered_at", { bucket: "month" });
        const lines = [v.series(v.sum("revenue"), { mark: "line" }), v.series(v.count(), { mark: "points", right: true })];
        const columns = [v.series(v.sum("revenue"), { mark: "column" }), v.series(v.count(), { mark: "line", right: true })];
        const charts: [string, ReturnType<typeof v.column>, "time" | "number" | "band"][] = [
            ["a line over months", v.line({ x: byMonth, values: [v.sum("revenue")] }), "time"],
            ["an area over months", v.area({ x: byMonth, values: [v.sum("revenue")] }), "time"],
            ["a combo of lines over months", v.combo({ x: byMonth, series: lines }), "time"],
            ["a line over units", v.line({ x: v.group("units"), values: [v.sum("revenue")] }), "number"],
            ["an area over units", v.area({ x: v.group("units"), values: [v.sum("revenue")] }), "number"],
            ["a combo of lines over units", v.combo({ x: v.group("units"), series: lines }), "number"],
            // Names, and a quarter, which no date pattern says.
            ["a line over regions", v.line({ x: v.group("region"), values: [v.sum("revenue")] }), "band"],
            ["a line over quarters", v.line({ x: v.group("ordered_at", { bucket: "quarter" }), values: [v.sum("revenue")] }), "band"],
            // A number its author orders another way than by its values: a slot a group, in that order (#1925).
            ["a line over units, highest first", v.line({ x: v.group("units", { sort: "high" }), values: [v.sum("revenue")] }), "band"],
            ["a combo of lines over units, A to Z", v.combo({ x: v.group("units", { sort: "label" }), series: lines }), "band"],
            // A column needs its slot, whatever it stands over.
            ["columns over months", v.column({ x: byMonth, values: [v.sum("revenue")] }), "band"],
            ["columns over units", v.column({ x: v.group("units"), values: [v.sum("revenue")] }), "band"],
            ["a combo with a column over months", v.combo({ x: byMonth, series: columns }), "band"],
            ["a combo with a column over units", v.combo({ x: v.group("units"), series: columns }), "band"],
        ];
        const scale = { time: "time", number: "linear", band: "band" } as const;
        for (const [name, view, along] of charts) {
            if (view.type !== "chart") throw new Error("not a chart");
            expect(alongAxis(view.value, LISTED_ORDERS), name).toBe(along);
            expect(frameOf((await modelOf(v.of("orders", view))).spec).xScale.type, name).toBe(scale[along]);
        }
        // A bar chart's categories run down it; a scatter and a pie have no such x.
        const others = [v.bar({ x: v.group("units"), values: [v.sum("revenue")] }), v.scatter({ point: "customer", x: v.sum("units"), y: v.sum("revenue") }), v.pie({ slice: v.group("region"), value: v.sum("revenue") })];
        expect(others.map((view) => (view.type === "chart" ? alongAxis(view.value, LISTED_ORDERS) : ""))).toEqual(["band", "band", "band"]);
        // With no source listed, a number's field is not known to be one.
        const units = v.line({ x: v.group("units"), values: [v.sum("revenue")] });
        expect(units.type === "chart" ? alongAxis(units.value, undefined) : "").toBe("band");
    });

    it("reports drawn span for a single-bucket time chart so Axes → Set prefills that bucket's date rather than today (#1963)", async () => {
        const oneMonth = v.of("orders", v.line({
            x: v.group("ordered_at", { bucket: "month" }), values: [v.sum("revenue")],
        }), { where: condition(`(.ordered_at | strftime("%Y-%m")) == "2026-07"`) });
        const model = await modelOf(oneMonth);
        expect(model.axes.span).toEqual({ start: at(6), end: at(7) });
    });
});
