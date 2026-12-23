/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a placement holds (#1669): `Studio.visual`'s builders, each with its
 * defaults, so a visual is valid as soon as its view and its source are set;
 * a view, a placement's content and its tile, in words, and a text block's
 * paragraphs, computed in East; and the types a solution seeds its pages
 * record with.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { ArrayType, East, FloatType, OptionType, SortedMap, StringType, StructType, checkJq, compareFor, equalFor, isTypeEqual, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { describeEast, Assert, TestImpl } from "@elaraai/east-node-std";
import { SnapGrid, Text, UIComponentType } from "@elaraai/east-ui/internal";

import { Studio } from "@elaraai/e3-ui";
import {
    StudioContentType, StudioSeriesSplitType, StudioStackType, StudioViewType, StudioVisualType, canvasTiles, componentFrames, componentNames, contentFramed, contentTile,
    contentWords, textParagraphs, viewIcon, viewWords, visualWords,
} from "@elaraai/e3-ui/internal";

const v = Studio.visual;
const compareString = compareFor(StringType);
const splitEqual = equalFor(OptionType(StudioSeriesSplitType));
const month = v.group("ordered_at", { bucket: "month" });
const revenue = v.sum("revenue");
/** A chart's series side by side: the stack's own `none` case, typed as the stack's so it is not read as an Option's. */
const BESIDE: ValueTypeOf<typeof StudioStackType> = variant("none", null);
/** A combo's series' look with every part as its mark draws it. */
const NO_STYLE = { color: none, opacity: none, width: none, dash: none, curve: none, size: none, fill: none };
/** A measure axis with nothing set, and a time axis's span with neither end set (#1960). */
const NO_AXIS: ValueTypeOf<typeof Studio.Types.Axis> = { least: none, greatest: none, zero: variant("auto", null), ticks: none };
const NO_SPAN: ValueTypeOf<typeof Studio.Types.AxisSpan> = { start: none, end: none };

/** Every form a visual takes, with the words and the icon it is known by. */
const FORMS = [
    { view: v.kpi({ value: revenue }), words: "KPI", icon: "gauge-high" },
    { view: v.column({ x: month, values: [revenue] }), words: "Column chart", icon: "chart-column" },
    { view: v.bar({ x: month, values: [revenue] }), words: "Bar chart", icon: "chart-bar" },
    { view: v.line({ x: month, values: [revenue] }), words: "Line chart", icon: "chart-line" },
    { view: v.area({ x: month, values: [revenue] }), words: "Area chart", icon: "chart-area" },
    { view: v.combo({ x: month, columns: [v.left(revenue)], lines: [v.right(v.count())] }), words: "Combo chart", icon: "chart-simple" },
    { view: v.scatter({ point: "customer", x: revenue, y: v.sum("units") }), words: "Scatter chart", icon: "braille" },
    { view: v.pie({ slice: v.group("region"), value: revenue }), words: "Pie chart", icon: "chart-pie" },
    { view: v.pie({ slice: v.group("region"), value: revenue, donut: true }), words: "Donut chart", icon: "chart-pie" },
    { view: v.records({ columns: ["ordered_at", "region", "revenue"] }), words: "Records table", icon: "table-list" },
    { view: v.summary({ rows: [v.group("region")], values: [revenue] }), words: "Summary table", icon: "table" },
    { view: v.pivot({ rows: v.group("region"), columns: month, value: revenue }), words: "Pivot table", icon: "table-cells" },
    { view: v.list({ item: v.group("customer"), values: [revenue] }), words: "List", icon: "list" },
    { view: v.deck({ item: v.group("customer"), values: [revenue] }), words: "Deck", icon: "layer-group" },
] as const;

describe("Studio.visual — a visual's parts, each with its defaults (#1669)", () => {
    test("a value is its measure, measured over the page's range, higher the better, with no label, no goal and its field's format unless given", () => {
        assert.deepEqual(v.sum("revenue"), { measure: variant("sum", "revenue"), label: none, period: variant("current", null), goal: none, better: variant("higher", null), format: none });
        assert.deepEqual(v.count().measure, variant("count", null));
        assert.deepEqual([v.mean("revenue").measure, v.min("revenue").measure, v.max("revenue").measure, v.distinct("customer").measure],
            [variant("mean", "revenue"), variant("min", "revenue"), variant("max", "revenue"), variant("distinct", "customer")]);
        assert.deepEqual(v.ratio("revenue", "units").measure, variant("ratio", { of: "revenue", per: "units" }));
        assert.deepEqual(v.sum("cost", { label: "Cost", period: "year_ago", goal: 5000, better: "lower" }),
            { measure: variant("sum", "cost"), label: some("Cost"), period: variant("year_ago", null), goal: some(5000), better: variant("lower", null), format: none });
        // A format of its own, written as a source's field writes one.
        assert.deepEqual(v.sum("cost", { format: "compact" }).format, some(variant("compact", null)));
        assert.deepEqual(v.sum("cost", { format: { currency: { code: "AUD" } } }).format, some(variant("currency", { code: "AUD", compact: false })));
    });

    test("a group is its field in its own order, every group kept, bucketed only when asked", () => {
        assert.deepEqual(v.group("region"), { field: "region", bucket: none, sort: variant("natural", null), top: none });
        assert.deepEqual(v.group("ordered_at", { bucket: "week", sort: "high", top: 5n }),
            { field: "ordered_at", bucket: some(variant("week", null)), sort: variant("high", null), top: some(5n) });
    });

    test("each view fills what it is not given: no split, side by side, its legend drawn, no compare or trend, a pie not a donut with its values in its legend, no total, no heat, no bar, ascending", () => {
        assert.deepEqual(v.column({ x: month, values: [revenue] }),
            variant("chart", variant("column", {
                x: month, values: [revenue], split: none, stack: BESIDE, legend: variant("auto", null), axes: { value: NO_AXIS, x: NO_SPAN, number: NO_AXIS },
            })));
        assert.deepEqual(v.area({ x: month, values: [revenue], split: "region", stack: "percent", legend: "hidden" }), variant("chart", variant("area", {
            x: month, values: [revenue], split: some("region"), stack: variant("percent", null), legend: variant("hidden", null),
            axes: { value: NO_AXIS, x: NO_SPAN, number: NO_AXIS },
        })));
        assert.deepEqual(v.kpi({ value: revenue }), variant("kpi", { value: revenue, compare: none, trend: none }));
        // A combo's columns and lines are its column series, then its lines with their points, each against its axis (#1873).
        assert.deepEqual(v.combo({ x: month, columns: [v.left(revenue)], lines: [v.right(v.count())] }), variant("chart", variant("combo", {
            x: month,
            series: [
                { value: revenue, high: none, mark: variant("column", null), right: false, style: NO_STYLE, legend: true, split: none },
                { value: v.count(), high: none, mark: variant("line_points", null), right: true, style: NO_STYLE, legend: true, split: none },
            ],
            stack: BESIDE, legend: variant("auto", null), axes: { left: NO_AXIS, right: variant("own", NO_AXIS), x: NO_SPAN, number: NO_AXIS },
        })));
        assert.deepEqual(v.scatter({ point: "customer", x: revenue, y: v.sum("units") }), variant("chart", variant("scatter", {
            point: "customer", x: revenue, y: v.sum("units"), split: none, legend: variant("auto", null), axes: { x: NO_AXIS, y: NO_AXIS },
        })));
        assert.deepEqual(v.pie({ slice: v.group("region"), value: revenue }),
            variant("chart", variant("pie", { slice: v.group("region"), value: revenue, donut: false, legend: variant("values", null) })));
        assert.deepEqual(v.pie({ slice: v.group("region"), value: revenue, legend: "names" }),
            variant("chart", variant("pie", { slice: v.group("region"), value: revenue, donut: false, legend: variant("names", null) })));
        assert.deepEqual(v.records({ columns: ["region"] }), variant("table", variant("records", { columns: ["region"], sort: none, descending: false })));
        assert.deepEqual(v.summary({ rows: [v.group("region")], values: [revenue] }),
            variant("table", variant("summary", { rows: [v.group("region")], values: [revenue], total: false })));
        assert.deepEqual(v.pivot({ rows: v.group("region"), columns: month, value: revenue }),
            variant("table", variant("pivot", { rows: v.group("region"), columns: month, value: revenue, heat: false })));
        assert.deepEqual(v.list({ item: v.group("customer"), values: [revenue] }),
            variant("list", { item: v.group("customer"), caption: none, values: [revenue], bar: false }));
    });

    test("a deck shows its status as its item's latest row has it, colours none of its values, draws no fill and groups none, as a grid (#1879)", () => {
        assert.deepEqual(v.deck({ item: v.group("line"), values: [v.mean("temperature")] }), variant("deck", {
            item: v.group("line"), caption: none, values: [v.mean("temperature")], status: none, read: variant("latest", null),
            statuses: [], fill: none, group: none, layout: variant("grid", null),
        }));
        // Its statuses in the order given — their rank — each still unless it pulses.
        assert.deepEqual(v.deck({
            item: v.group("line"), caption: "team", values: [], status: "state", read: "ranked", fill: v.mean("load", { goal: 1 }), group: "team", layout: "list",
            statuses: [{ value: "fault", color: "danger", pulse: true }, { value: "running", color: "success" }],
        }), variant("deck", {
            item: v.group("line"), caption: some("team"), values: [], status: some("state"), read: variant("ranked", null),
            statuses: [{ value: "fault", color: variant("danger", null), pulse: true }, { value: "running", color: variant("success", null), pulse: false }],
            fill: some(v.mean("load", { goal: 1 })), group: some("team"), layout: variant("list", null),
        }));
    });

    test("a combo's series is a line against the left axis, as its mark draws it, in the legend and whole, unless given (#1873)", () => {
        assert.deepEqual(v.series(revenue), { value: revenue, high: none, mark: variant("line", null), right: false, style: NO_STYLE, legend: true, split: none });
        assert.deepEqual(v.series(v.sum("p05"), {
            mark: "band", high: v.sum("p95"), right: true, legend: false,
            color: "series.3", opacity: 0.8, width: 2, dash: "dotted", curve: "stepAfter", size: 4, fill: 0.2,
        }), {
            value: v.sum("p05"), high: some(v.sum("p95")), mark: variant("band", null), right: true, legend: false, split: none,
            style: {
                color: some("series.3"), opacity: some(0.8), width: some(2), dash: some(variant("dotted", null)), curve: some(variant("stepAfter", null)),
                size: some(4), fill: some(0.2),
            },
        });
        // A split by a field alone, or with the look of each value that has one of its own.
        assert.ok(splitEqual(v.series(v.sum("units"), { mark: "points", split: "kind" }).split, some({ field: "kind", styles: new SortedMap([], compareString) })));
        assert.ok(splitEqual(v.series(v.sum("units"), { split: { field: "kind", styles: { predicted: { dash: "dashed" } } } }).split,
            some({ field: "kind", styles: new SortedMap([["predicted", { ...NO_STYLE, dash: some(variant("dashed", null)) }]], compareString) })));
        // A combo of series keeps them in order, as given.
        const series = [v.series(v.sum("p25"), { mark: "band", high: v.sum("p75") }), v.series(v.sum("units"), { mark: "points" }), v.series(v.mean("price"), { right: true })];
        assert.deepEqual(v.combo({ x: month, series, stack: "stacked", legend: "hidden" }),
            variant("chart", variant("combo", {
                x: month, series, stack: variant("stacked", null), legend: variant("hidden", null),
                axes: { left: NO_AXIS, right: variant("own", NO_AXIS), x: NO_SPAN, number: NO_AXIS },
            })));
    });

    test("a chart's axes are set where given (#1960): a measure axis's least, greatest, zero and ticks, a combo's right axis its own or shared, a time axis's span", () => {
        const march = { start: new Date("2026-03-01T00:00:00Z"), end: new Date("2026-03-31T00:00:00Z") };
        assert.deepEqual(v.line({ x: month, values: [revenue], axes: { value: { least: 0, greatest: 60, zero: "omit", ticks: 4n }, x: march } }),
            variant("chart", variant("line", {
                x: month, values: [revenue], split: none, stack: BESIDE, legend: variant("auto", null),
                axes: {
                    value: { least: some(0), greatest: some(60), zero: variant("omit", null), ticks: some(4n) },
                    x: { start: some(march.start), end: some(march.end) },
                    number: NO_AXIS,
                },
            })));
        const combo = v.combo({ x: month, series: [], axes: { left: { greatest: 48 }, right: "shared", x: { end: march.end } } });
        assert.ok(combo.type === "chart" && combo.value.type === "combo");
        assert.deepEqual(combo.value.value.axes, {
            left: { ...NO_AXIS, greatest: some(48) }, right: variant("shared", null), x: { start: none, end: some(march.end) }, number: NO_AXIS,
        });
        const own = v.combo({ x: month, series: [], axes: { right: { zero: "include" } } });
        assert.ok(own.type === "chart" && own.value.type === "combo");
        assert.deepEqual(own.value.value.axes.right, variant("own", { ...NO_AXIS, zero: variant("include", null) }));
        const scatter = v.scatter({ point: "customer", x: revenue, y: revenue, axes: { x: { ticks: 2n }, y: { least: -1 } } });
        assert.ok(scatter.type === "chart" && scatter.value.type === "scatter");
        assert.deepEqual(scatter.value.value.axes, { x: { ...NO_AXIS, ticks: some(2n) }, y: { ...NO_AXIS, least: some(-1) } });
    });

    test("a chart's builder refuses a least not under its greatest, a start not before its end, or ticks outside 2 to 10 (#1960)", () => {
        assert.throws(() => v.column({ x: month, values: [revenue], axes: { value: { least: 10, greatest: 10 } } }), /least \(10\) must be under its greatest \(10\)/);
        assert.throws(() => v.combo({ x: month, series: [], axes: { right: { least: 5, greatest: 1 } } }), /must be under its greatest/);
        assert.throws(() => v.scatter({ point: "p", x: revenue, y: revenue, axes: { y: { ticks: 1n } } }), /2 to 10 ticks, not 1/);
        assert.throws(() => v.bar({ x: month, values: [revenue], axes: { value: { ticks: 11n } } }), /2 to 10 ticks, not 11/);
        const day = new Date("2026-03-01T00:00:00Z");
        assert.throws(() => v.area({ x: month, values: [revenue], axes: { x: { start: day, end: day } } }), /a span's start must be before its end/);
        // One end alone, and ticks at the edges of the range, hold.
        assert.doesNotThrow(() => v.line({ x: month, values: [revenue], axes: { value: { greatest: -5, ticks: 2n }, x: { start: day } } }));
        assert.doesNotThrow(() => v.line({ x: month, values: [revenue], axes: { value: { least: 7, ticks: 10n } } }));
    });

    test("a chart of series' and a combo's number x axis has nothing set unless given, holds what is given, and is refused as a measure axis is (#1960)", () => {
        const axisEqual = equalFor(Studio.Types.Axis);
        const hour = v.group("hour");
        const set = { least: 0, greatest: 8, ticks: 5n };
        const SET: ValueTypeOf<typeof Studio.Types.Axis> = { least: some(0), greatest: some(8), zero: variant("auto", null), ticks: some(5n) };
        // Nothing set unless given.
        const line = v.line({ x: hour, values: [revenue] });
        assert.ok(line.type === "chart" && line.value.type === "line");
        assert.ok(axisEqual(line.value.value.axes.number, NO_AXIS));
        const combo = v.combo({ x: hour, series: [v.series(revenue)] });
        assert.ok(combo.type === "chart" && combo.value.type === "combo");
        assert.ok(axisEqual(combo.value.value.axes.number, NO_AXIS));
        // What is given, and nothing else of the chart's axes.
        const setLine = v.line({ x: hour, values: [revenue], axes: { number: set } });
        assert.ok(setLine.type === "chart" && setLine.value.type === "line");
        assert.ok(axisEqual(setLine.value.value.axes.number, SET));
        assert.ok(axisEqual(setLine.value.value.axes.value, NO_AXIS));
        const setCombo = v.combo({ x: hour, series: [v.series(revenue)], axes: { number: set } });
        assert.ok(setCombo.type === "chart" && setCombo.value.type === "combo");
        assert.ok(axisEqual(setCombo.value.value.axes.number, SET));
        assert.ok(axisEqual(setCombo.value.value.axes.left, NO_AXIS));
        // Refused as a measure axis is: a least not under its greatest, ticks outside 2 to 10.
        assert.throws(() => v.line({ x: hour, values: [revenue], axes: { number: { least: 8, greatest: 8 } } }), /least \(8\) must be under its greatest \(8\)/);
        assert.throws(() => v.combo({ x: hour, series: [], axes: { number: { least: 9, greatest: 1 } } }), /must be under its greatest/);
        assert.throws(() => v.area({ x: hour, values: [revenue], axes: { number: { ticks: 1n } } }), /2 to 10 ticks, not 1/);
        assert.throws(() => v.combo({ x: hour, series: [], axes: { number: { ticks: 11n } } }), /2 to 10 ticks, not 11/);
    });

    test("a visual over a source keeps every row, follows none, and takes its view's click: a chart and a KPI filter, a table, a list and a deck select", () => {
        const click = (view: (typeof FORMS)[number]["view"]) => {
            const content = v.of("orders", view);
            if (content.type !== "visual") assert.fail("expected a visual");
            assert.deepEqual([content.value.source, content.value.where, content.value.follow], ["orders", none, none]);
            return content.value.click.type;
        };
        assert.deepEqual(FORMS.map(({ view, words }) => [words, click(view)]), [
            ["KPI", "filter"], ["Column chart", "filter"], ["Bar chart", "filter"], ["Line chart", "filter"], ["Area chart", "filter"],
            ["Combo chart", "filter"], ["Scatter chart", "filter"], ["Pie chart", "filter"], ["Donut chart", "filter"],
            ["Records table", "select"], ["Summary table", "select"], ["Pivot table", "select"], ["List", "select"], ["Deck", "select"],
        ]);
    });

    test("a visual's own filter is a checked jq condition, its click and the visual it follows as given", () => {
        const Row = StructType({ export: FloatType, region: StringType });
        const where = checkJq(".export > 0", Row).program;
        if (where === null) assert.fail("the condition checks");
        const follow = { leader: "c-list", from: "region", to: "region", empty: variant("prompt", null) };
        const content = v.of("orders", v.kpi({ value: revenue }), { where, click: variant("open", { project: "ops", page: "detail" }), follow });
        if (content.type !== "visual") assert.fail("expected a visual");
        assert.deepEqual([content.value.where, content.value.click, content.value.follow],
            [some(where), variant("open", { project: "ops", page: "detail" }), some(follow)]);
    });

    test("a component and a text block are a placement's content too", () => {
        assert.deepEqual(v.component("kpi_rail"), variant("component", "kpi_rail"));
        assert.deepEqual(v.text("Figures are to last night."), variant("text", { heading: none, body: "Figures are to last night." }));
        assert.deepEqual(v.text("Figures are to last night.", "About"), variant("text", { heading: some("About"), body: "Figures are to last night." }));
    });

    test("the types a solution seeds its pages with are on Studio.Types", () => {
        assert.ok(isTypeEqual(Studio.Types.Content, StudioContentType));
        assert.ok(isTypeEqual(Studio.Types.Visual, StudioVisualType));
        assert.ok(isTypeEqual(Studio.Types.View, StudioViewType));
        // A variant's cases are held in name order.
        assert.deepEqual(Object.keys(Studio.Types.Content.cases), ["component", "group", "text", "visual"]);
        assert.deepEqual(Object.keys(Studio.Types.View.cases), ["chart", "deck", "kpi", "list", "table"]);
        // A page's filter: a jq condition on one source's rows, and the placement whose click made it.
        assert.deepEqual(Object.keys(Studio.Types.Filter.fields), ["source", "where", "from"]);
        assert.deepEqual(Object.keys(Studio.Types.Chart.cases), ["area", "bar", "column", "combo", "line", "pie", "scatter"]);
        assert.deepEqual(Object.keys(Studio.Types.Table.cases), ["pivot", "records", "summary"]);
        // A placement (#1962): the group it sits in, its sizes, its title and what it holds — a group's content the way it lays out.
        assert.deepEqual(Object.keys(Studio.Types.Cell.fields), ["key", "parent", "width", "height", "title", "content"]);
        assert.ok(isTypeEqual(Studio.Types.Content.cases.group, SnapGrid.Types.Direction));
        assert.ok(isTypeEqual(Studio.Types.Cell.fields.width, SnapGrid.Types.Size));
        // An axis (#1960): nothing set is every Option `none`, zero's first case `auto`, the right axis's first case its own.
        assert.deepEqual(Object.keys(Studio.Types.Axis.fields), ["least", "greatest", "zero", "ticks"]);
        assert.deepEqual(Object.keys(Studio.Types.Axis.fields.zero.cases), ["auto", "include", "omit"]);
        assert.deepEqual(Object.keys(Studio.Types.RightAxis.cases), ["own", "shared"]);
        assert.deepEqual(Object.keys(Studio.Types.AxisSpan.fields), ["start", "end"]);
        // A chart of series' and a combo's axes, the number x axis last.
        assert.deepEqual(Object.keys(Studio.Types.Chart.cases.line.fields.axes.fields), ["value", "x", "number"]);
        assert.deepEqual(Object.keys(Studio.Types.Chart.cases.combo.fields.axes.fields), ["left", "right", "x", "number"]);
    });
});

/** Contents the East tests read: a column and a line over the listed source, a KPI over one not listed, two listed components and an unlisted one, a text block. */
const COLUMN = v.of("orders", v.column({ x: month, values: [revenue] }));
const LINE = v.of("orders", v.line({ x: month, values: [revenue] }));
const UNLISTED_KPI = v.of("stock", v.kpi({ value: revenue }));
const RAIL = v.component("kpi_rail");
const TREND = v.component("revenue_trend");
const RETIRED = v.component("retired");
const NOTE = v.text("A note");
/** A row and a column: a group's content, the way it lays out its placements (#1962). */
const ROW = variant("group", variant("across", null));
const COLUMN_GROUP = variant("group", variant("down", null));
/** Each form's view, words and icon, in order. */
const VIEWS = FORMS.map((form) => form.view);
const WORDS = FORMS.map((form) => form.words);
const ICONS = FORMS.map((form) => form.icon);

/** A listed component, and its tile. */
const kpiRail = Studio.component("kpi_rail", { name: "KPI rail", category: "Display", icon: "gauge-high", frame: "none" },
    East.function([], UIComponentType, (_$) => Text.Root("KPIs")));
/** A listed component drawn in a tile frame, as a component is unless it says otherwise. */
const trend = Studio.component("revenue_trend", { name: "Revenue trend", category: "Charts", icon: "chart-area" },
    East.function([], UIComponentType, (_$) => Text.Root("Trend")));
/** The visuals of the contents above, as the words of a visual alone take them. */
const COLUMN_VISUAL = COLUMN.type === "visual" ? COLUMN.value : undefined;
const UNLISTED_VISUAL = UNLISTED_KPI.type === "visual" ? UNLISTED_KPI.value : undefined;
if (COLUMN_VISUAL === undefined || UNLISTED_VISUAL === undefined) throw new Error("expected visuals");

describeEast("A placement's content, in words (#1669)", (test) => {
    test("each of a visual's forms is known by its words and its icon", $ => {
        const views = $.const(VIEWS, ArrayType(Studio.Types.View));
        $(Assert.equal(views.map((_$2, view) => viewWords(view)), WORDS));
        $(Assert.equal(views.map((_$2, view) => viewIcon(view)), ICONS));
    });

    test("a visual is its view and its source's name — its source's key where the surface lists none of it; a component its name — its key where the surface lists none of it; a text block Text; a group Row or Column", $ => {
        const sources = $.const(new Map([["orders", "Orders"]]));
        const components = $.let(componentNames([kpiRail, trend]));
        $(Assert.equal(components, new Map([["kpi_rail", "KPI rail"], ["revenue_trend", "Revenue trend"]])));
        $(Assert.equal(contentWords(COLUMN, sources, components), "Column chart · Orders"));
        $(Assert.equal(contentWords(UNLISTED_KPI, sources, components), "KPI · stock"));
        $(Assert.equal(contentWords(RAIL, sources, components), "KPI rail"));
        $(Assert.equal(contentWords(RETIRED, sources, components), "retired"));
        $(Assert.equal(contentWords(NOTE, sources, components), "Text"));
        // A group by the way it lays out (#1962).
        $(Assert.equal(contentWords(ROW, sources, components), "Row"));
        $(Assert.equal(contentWords(COLUMN_GROUP, sources, components), "Column"));
        // A visual alone, as its tile and a page's placeholder name it.
        $(Assert.equal(visualWords(East.value(COLUMN_VISUAL, StudioVisualType), sources), "Column chart · Orders"));
        $(Assert.equal(visualWords(East.value(UNLISTED_VISUAL, StudioVisualType), sources), "KPI · stock"));
    });

    test("a text block's paragraphs: its text cut at each blank line — empty, or only spaces — each trimmed and none empty, a line break inside one kept", $ => {
        $(Assert.equal(textParagraphs("One.\nStill one.\n\nTwo.\n   \n\n\nThree.  "), ["One.\nStill one.", "Two.", "Three."]));
        $(Assert.equal(textParagraphs("One.\r\n\r\nTwo."), ["One.", "Two."]));
        $(Assert.equal(textParagraphs("Only one."), ["Only one."]));
        $(Assert.equal(textParagraphs("  \n\n ").size(), 0n));
        $(Assert.equal(textParagraphs("").size(), 0n));
    });

    test("a placement's tile: a listed component's own, none for one not listed; a visual's framed, named and iconed by its view, its source its meta; a text block's bare; none for a group", $ => {
        const tiles = $.let(canvasTiles([kpiRail]));
        const sources = $.const(new Map([["orders", "Orders"]]));
        $(Assert.equal(contentTile(RAIL, tiles, sources), some({ frame: false, name: "KPI rail", icon: "gauge-high", meta: "" })));
        $(Assert.equal(contentTile(RETIRED, tiles, sources), none));
        $(Assert.equal(contentTile(LINE, tiles, sources), some({ frame: true, name: "Line chart · Orders", icon: "chart-line", meta: "Orders" })));
        $(Assert.equal(contentTile(NOTE, tiles, sources), some({ frame: false, name: "Text", icon: "align-left", meta: "" })));
        // A group is no tile (#1962).
        $(Assert.equal(contentTile(ROW, tiles, sources), none));
    });

    test("whether a placement is framed is read by what it holds alone: a listed component as it chose, one not listed in a frame, a visual in one, a text block and a group bare", $ => {
        const frames = $.let(componentFrames([kpiRail, trend]));
        $(Assert.equal(frames, new Map([["kpi_rail", false], ["revenue_trend", true]])));
        $(Assert.equal(contentFramed(RAIL, frames), false));
        $(Assert.equal(contentFramed(TREND, frames), true));
        $(Assert.equal(contentFramed(RETIRED, frames), true));
        $(Assert.equal(contentFramed(LINE, frames), true));
        $(Assert.equal(contentFramed(NOTE, frames), false));
        $(Assert.equal(contentFramed(COLUMN_GROUP, frames), false));
    });
}, { platformFns: TestImpl });
