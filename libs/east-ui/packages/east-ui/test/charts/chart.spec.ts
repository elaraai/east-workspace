/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describeEast, Assert, TestImpl } from "@elaraai/east-node-std";
import { East, IntegerType, StringType, StructType, ArrayType, FloatType, BooleanType } from "@elaraai/east";
import { Chart } from "@elaraai/east-ui/internal";
import { type ExprType } from "@elaraai/east";
import { UIComponentType } from "@elaraai/east-ui";
import * as ex from "./chart.examples.js";

describeEast("Chart", (test) => {
    Assert.examples(test, {
        lineBasic: ex.lineBasic,
        lineVariants: ex.lineVariants,
        columnGrouped: ex.columnGrouped,
        columnStacked: ex.columnStacked,
        columnPercent: ex.columnPercent,
        barStacked: ex.barStacked,
        areaStacked: ex.areaStacked,
        bandConfidence: ex.bandConfidence,
        scatterQuadrants: ex.scatterQuadrants,
        scatterBubble: ex.scatterBubble,
        pieShares: ex.pieShares,
        pieLegendNames: ex.pieLegendNames,
        composedColumnLine: ex.composedColumnLine,
        composedDualAxis: ex.composedDualAxis,
        composedAnnotations: ex.composedAnnotations,
        tooltipOverStickyTable: ex.tooltipOverStickyTable,
    });

    // =========================================================================
    // Configurators — the variant panels are live Configurator surfaces (#455).
    // Everything each configurator needs — the axis arrays, the switch bindings
    // and the per-cell chart subtrees — is declared inside the example body,
    // because the documentation capture only extracts `fn`. That puts the
    // tables inside the Reactive body, which TestImpl does not execute, so they
    // cannot be asserted from here; `Assert.examples` above still compiles and
    // evaluates the outer function. Per-encoding coverage lives in the
    // structure tests below, which construct each mark directly.
    // =========================================================================

    test("lineVariants drives its preview from inline option tables", $ => {
        const panel = $.const(ex.lineVariants.fn() as ExprType<UIComponentType>);
        $(Assert.equal(panel.unwrap().hasTag("ReactiveComponent"), true));
    });

    test("columnGrouped evaluates to a sized chart Box", $ => {
        const panel = $.const(ex.columnGrouped.fn() as ExprType<UIComponentType>);
        $(Assert.equal(panel.unwrap().hasTag("Box"), true));
    });

    test("areaStacked evaluates to a sized chart Box", $ => {
        const panel = $.const(ex.areaStacked.fn() as ExprType<UIComponentType>);
        $(Assert.equal(panel.unwrap().hasTag("Box"), true));
    });

    test("composedColumnLine evaluates to a sized chart Box", $ => {
        const panel = $.const(ex.composedColumnLine.fn() as ExprType<UIComponentType>);
        $(Assert.equal(panel.unwrap().hasTag("Box"), true));
    });

    // =========================================================================
    // Structure — Chart.Root assembles a VisxChart frame
    // =========================================================================

    test("Chart.Root wraps a VisxChart frame with the given height + inferred scale", $ => {
        const rows = $.const([
            { month: "Jan", sales: 100n }, { month: "Feb", sales: 150n },
        ], ArrayType(StructType({ month: StringType, sales: IntegerType })));
        const chart = $.let(Chart.Root(Chart.Line(rows, { x: r => r.month, y: r => r.sales }), { height: 200 }));
        const frame = chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame");
        $(Assert.equal(frame.height, 200.0));
        $(Assert.equal(frame.xScale.hasTag("band"), true));
    });

    test("a dual-axis chart enables the secondary y-scale", $ => {
        const rows = $.const([
            { month: "Jan", a: 10n, b: 100n }, { month: "Feb", a: 20n, b: 120n },
        ], ArrayType(StructType({ month: StringType, a: IntegerType, b: IntegerType })));
        const chart = $.let(Chart.Root([
            Chart.Column(rows, { x: r => r.month, y: r => r.a }),
            Chart.Line(rows, { x: r => r.month, y: r => r.b }, { axis: "right" }),
        ], { y2: { label: "Secondary" } }));
        const frame = chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame");
        $(Assert.equal(frame.yScale2.hasTag("some"), true));
    });

    test("axis tickStyle / titleStyle lower onto the axis nodes (#315)", $ => {
        const rows = $.const([
            { month: "Jan", sales: 100n }, { month: "Feb", sales: 150n },
        ], ArrayType(StructType({ month: StringType, sales: IntegerType })));
        const chart = $.let(Chart.Root(Chart.Line(rows, { x: r => r.month, y: r => r.sales }), {
            grid: false,
            x: { tickStyle: { fontSize: "12px", fontFamily: "sans", color: "fg.default" } },
            y: { label: "kL", titleStyle: { fontWeight: "semibold", letterSpacing: "0.02em" }, titleGap: 6.0 },
        }));
        // grid: false + one layer ⇒ children = [series, axisBottom, axisLeft].
        const frame = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame"));
        const xAxis = $.const(frame.children.get(1n).unwrap().unwrap("axisBottom"));
        const tick = $.const(xAxis.tickStyle.unwrap("some"));
        $(Assert.equal(tick.fontSize.unwrap("some"), "12px"));
        $(Assert.equal(tick.fontFamily.unwrap("some").hasTag("sans"), true));
        $(Assert.equal(tick.color.unwrap("some"), "fg.default"));
        $(Assert.equal(xAxis.titleStyle.hasTag("none"), true));
        $(Assert.equal(xAxis.titleGap.hasTag("none"), true));
        const yAxis = $.const(frame.children.get(2n).unwrap().unwrap("axisLeft"));
        const title = $.const(yAxis.titleStyle.unwrap("some"));
        $(Assert.equal(title.fontWeight.unwrap("some").hasTag("semibold"), true));
        $(Assert.equal(title.letterSpacing.unwrap("some"), "0.02em"));
        $(Assert.equal(yAxis.tickStyle.hasTag("none"), true));
        // #327 — titleGap lowers onto the axis node as an optional Float band.
        $(Assert.equal(yAxis.titleGap.unwrap("some"), 6.0));
    });

    // =========================================================================
    // Per-line stroke opacity + per-layer legend / tooltip opt-out (issues #108, #117)
    // =========================================================================

    test("MarkStyle.opacity lowers to some(opacity) on the series node", $ => {
        const rows = $.const([
            { month: "Jan", sales: 100n }, { month: "Feb", sales: 150n },
        ], ArrayType(StructType({ month: StringType, sales: IntegerType })));
        const chart = $.let(Chart.Root(Chart.Line(rows, { x: r => r.month, y: r => r.sales }, { opacity: 0.2 }), { grid: false }));
        const series = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("series"));
        $(Assert.equal(series.opacity.hasTag("some"), true));
        $(Assert.equal(series.opacity.unwrap("some"), 0.2));
        $(Assert.equal(series.legend.hasTag("none"), true));
    });

    test("MarkStyle.legend false lowers to some(false) on a by-split series node", $ => {
        const rows = $.const([
            { month: "Jan", os: "Mac", n: 10n }, { month: "Jan", os: "Linux", n: 120n },
            { month: "Feb", os: "Mac", n: 95n }, { month: "Feb", os: "Linux", n: 110n },
        ], ArrayType(StructType({ month: StringType, os: StringType, n: IntegerType })));
        const chart = $.let(Chart.Root(Chart.Line(rows, { x: r => r.month, y: r => r.n, by: r => r.os }, { legend: false }), { grid: false }));
        const series = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("series"));
        $(Assert.equal(series.legend.hasTag("some"), true));
        $(Assert.equal(series.legend.unwrap("some"), false));
        $(Assert.equal(series.opacity.hasTag("none"), true));
    });

    test("MarkStyle.tooltip false lowers to some(false) on a by-split series node", $ => {
        const rows = $.const([
            { month: "Jan", os: "Mac", n: 10n }, { month: "Jan", os: "Linux", n: 120n },
            { month: "Feb", os: "Mac", n: 95n }, { month: "Feb", os: "Linux", n: 110n },
        ], ArrayType(StructType({ month: StringType, os: StringType, n: IntegerType })));
        const chart = $.let(Chart.Root(Chart.Line(rows, { x: r => r.month, y: r => r.n, by: r => r.os }, { tooltip: false }), { grid: false }));
        const series = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("series"));
        $(Assert.equal(series.tooltip.hasTag("some"), true));
        $(Assert.equal(series.tooltip.unwrap("some"), false));
        // legend is a separate, untouched knob.
        $(Assert.equal(series.legend.hasTag("none"), true));
    });

    test("MarkStyle legend and tooltip are independent: legend false leaves tooltip none", $ => {
        const rows = $.const([
            { month: "Jan", os: "Mac", n: 10n }, { month: "Jan", os: "Linux", n: 120n },
            { month: "Feb", os: "Mac", n: 95n }, { month: "Feb", os: "Linux", n: 110n },
        ], ArrayType(StructType({ month: StringType, os: StringType, n: IntegerType })));
        const chart = $.let(Chart.Root(Chart.Line(rows, { x: r => r.month, y: r => r.n, by: r => r.os }, { legend: false }), { grid: false }));
        const series = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("series"));
        $(Assert.equal(series.legend.unwrap("some"), false));
        $(Assert.equal(series.tooltip.hasTag("none"), true));
    });

    test("both legend and tooltip false lower to some(false) — the decoration-layer case", $ => {
        const rows = $.const([
            { t: 0n, sid: "s0", y: 10.0 }, { t: 1n, sid: "s0", y: 14.0 },
            { t: 0n, sid: "s1", y: 11.0 }, { t: 1n, sid: "s1", y: 9.0 },
        ], ArrayType(StructType({ t: IntegerType, sid: StringType, y: FloatType })));
        const chart = $.let(Chart.Root(Chart.Line(rows, { x: r => r.t, y: r => r.y, by: r => r.sid }, { opacity: 0.2, legend: false, tooltip: false }), { grid: false }));
        const series = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("series"));
        $(Assert.equal(series.legend.unwrap("some"), false));
        $(Assert.equal(series.tooltip.unwrap("some"), false));
        $(Assert.equal(series.opacity.unwrap("some"), 0.2));
    });

    test("omitting opacity + legend + tooltip leaves all three fields none (backward compatible)", $ => {
        const rows = $.const([
            { month: "Jan", sales: 100n }, { month: "Feb", sales: 150n },
        ], ArrayType(StructType({ month: StringType, sales: IntegerType })));
        const chart = $.let(Chart.Root(Chart.Line(rows, { x: r => r.month, y: r => r.sales }), { grid: false }));
        const series = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("series"));
        $(Assert.equal(series.opacity.hasTag("none"), true));
        $(Assert.equal(series.legend.hasTag("none"), true));
        $(Assert.equal(series.tooltip.hasTag("none"), true));
    });

    // =========================================================================
    // A band's axis and legend (#1873) — carried onto the bandArea node as a series layer's are
    // =========================================================================

    test("Chart.Band's axis right and legend false lower to some(right) and some(false) on the bandArea node, and enable the right axis", $ => {
        const rows = $.const([
            { month: "Jan", units: 5.0, lo: 200.0, hi: 600.0 }, { month: "Feb", units: 10.0, lo: 400.0, hi: 1000.0 },
        ], ArrayType(StructType({ month: StringType, units: FloatType, lo: FloatType, hi: FloatType })));
        const chart = $.let(Chart.Root([
            Chart.Line(rows, { x: r => r.month, y: r => r.units }),
            Chart.Band(rows, { x: r => r.month, low: r => r.lo, high: r => r.hi }, { key: "Range", axis: "right", legend: false }),
        ], { grid: false }));
        // grid: false ⇒ children = [series, bandArea, axisBottom, axisLeft, axisRight].
        const frame = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame"));
        const band = $.const(frame.children.get(1n).unwrap().unwrap("bandArea"));
        $(Assert.equal(band.axis.unwrap("some").hasTag("right"), true));
        $(Assert.equal(band.legend.unwrap("some"), false));
        // The band is the chart's only right-axis layer, and it still gets the right axis.
        $(Assert.equal(frame.yScale2.hasTag("some"), true));
        $(Assert.equal(frame.children.get(4n).unwrap().hasTag("axisRight"), true));
    });

    test("a Chart.Band given no axis or legend carries none of either", $ => {
        const rows = $.const([
            { month: "Jan", lo: 200.0, hi: 600.0 },
        ], ArrayType(StructType({ month: StringType, lo: FloatType, hi: FloatType })));
        const chart = $.let(Chart.Root(Chart.Band(rows, { x: r => r.month, low: r => r.lo, high: r => r.hi }), { grid: false }));
        const frame = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame"));
        const band = $.const(frame.children.get(0n).unwrap().unwrap("bandArea"));
        $(Assert.equal(band.axis.hasTag("none"), true));
        $(Assert.equal(band.legend.hasTag("none"), true));
        $(Assert.equal(frame.yScale2.hasTag("none"), true));
    });

    // =========================================================================
    // Horizontal bars — Chart.Bar (numeric x, categorical y) + Chart.Column (#249)
    // =========================================================================

    test("Chart.Bar flips the frame horizontal: linear xScale + band yScale", $ => {
        const rows = $.const([
            { site: "North", throughput: 120n }, { site: "South", throughput: 90n },
        ], ArrayType(StructType({ site: StringType, throughput: IntegerType })));
        const chart = $.let(Chart.Root(Chart.Bar(rows, { x: r => r.throughput, y: r => r.site })));
        const frame = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame"));
        $(Assert.equal(frame.xScale.hasTag("linear"), true));
        $(Assert.equal(frame.yScale.hasTag("band"), true));
    });

    test("Chart.Column keeps the vertical frame: band xScale + linear yScale", $ => {
        const rows = $.const([
            { q: "Q1", revenue: 186n }, { q: "Q2", revenue: 305n },
        ], ArrayType(StructType({ q: StringType, revenue: IntegerType })));
        const chart = $.let(Chart.Root(Chart.Column(rows, { x: r => r.q, y: r => r.revenue })));
        const frame = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame"));
        $(Assert.equal(frame.xScale.hasTag("band"), true));
        $(Assert.equal(frame.yScale.hasTag("linear"), true));
    });

    test("Chart.Bar pivots the category into the point's coordinate and the numeric x into its value", $ => {
        const rows = $.const([
            { site: "North", throughput: 120n },
        ], ArrayType(StructType({ site: StringType, throughput: IntegerType })));
        const chart = $.let(Chart.Root(Chart.Bar(rows, { x: r => r.throughput, y: r => r.site }), { grid: false }));
        const series = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("series"));
        const point = $.const(series.data.get(0n).points.get(0n));
        $(Assert.equal(point.x.unwrap("category"), "North"));
        $(Assert.equal(point.value, 120.0));
        $(Assert.equal(series.mark.hasTag("bar"), true));
    });

    test("a horizontal columns encoding fans one series per named column over the y categories", $ => {
        const rows = $.const([
            { site: "North", loaded: 42n, empty: 18n }, { site: "South", loaded: 35n, empty: 25n },
        ], ArrayType(StructType({ site: StringType, loaded: IntegerType, empty: IntegerType })));
        const chart = $.let(Chart.Root(Chart.Bar(rows, { y: r => r.site, columns: { Loaded: r => r.loaded, Empty: r => r.empty } }), { grid: false }));
        const series = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("series"));
        $(Assert.equal(series.data.length(), 2n));
        $(Assert.equal(series.data.get(0n).key, "Loaded"));
        $(Assert.equal(series.data.get(0n).points.get(1n).x.unwrap("category"), "South"));
        $(Assert.equal(series.data.get(1n).points.get(0n).value, 18.0));
    });

    // The orientation guards throw while the chart VALUE is being built (plain
    // JS), so the assertions capture the JS error and check it as East data.
    // The would-be chart is bound with `$.const` so a regression (no throw)
    // still leaves a tracked, well-formed test body.

    test("composing Chart.Bar with a vertical mark layer is a build-time error", $ => {
        const rows = $.const([
            { site: "North", v: 120n }, { site: "South", v: 90n },
        ], ArrayType(StructType({ site: StringType, v: IntegerType })));
        let msg = "";
        try {
            $.const(Chart.Root([
                Chart.Bar(rows, { x: r => r.v, y: r => r.site }),
                Chart.Line(rows, { x: r => r.site, y: r => r.v }),
            ]));
        } catch (e) { msg = (e as Error).message; }
        $(Assert.equal(East.value(msg.includes("one categorical axis"), BooleanType), true));
    });

    test("y2 with Chart.Bar is a build-time error", $ => {
        const rows = $.const([
            { site: "North", v: 120n },
        ], ArrayType(StructType({ site: StringType, v: IntegerType })));
        let msg = "";
        try {
            $.const(Chart.Root(Chart.Bar(rows, { x: r => r.v, y: r => r.site }), { y2: { label: "Trend" } }));
        } catch (e) { msg = (e as Error).message; }
        $(Assert.equal(East.value(msg.includes("y2"), BooleanType), true));
    });

    test("Chart.Bar with a numeric y is a build-time error pointing at Chart.Column", $ => {
        const rows = $.const([
            { site: "North", v: 120n },
        ], ArrayType(StructType({ site: StringType, v: IntegerType })));
        let msg = "";
        // Dodge the encoding types the way a plain-JS caller would (a vertical
        // encoding fed to Chart.Bar); the runtime guard still catches it.
        try {
            (Chart.Bar as typeof Chart.Column)(rows, { x: r => r.site, y: r => r.v });
        } catch (e) { msg = (e as Error).message; }
        $(Assert.equal(East.value(msg.includes("Chart.Column"), BooleanType), true));
    });

    // =========================================================================
    // Pie — shares of one total, a chart of its own (#1671)
    // =========================================================================

    test("Chart.Pie lowers to a pie node alone in its frame — no axes, no gridlines — a slice per row", $ => {
        const rows = $.const([
            { region: "NSW", revenue: 420.0 }, { region: "VIC", revenue: 310.0 },
        ], ArrayType(StructType({ region: StringType, revenue: FloatType })));
        const chart = $.let(Chart.Root(Chart.Pie(rows, { label: r => r.region, value: r => r.revenue }), { height: 200 }));
        const frame = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame"));
        $(Assert.equal(frame.height, 200.0));
        $(Assert.equal(frame.children.length(), 1n));
        const pie = $.const(frame.children.get(0n).unwrap().unwrap("pie"));
        $(Assert.equal(pie.data.length(), 2n));
        $(Assert.equal(pie.data.get(0n).key, "NSW"));
        $(Assert.equal(pie.data.get(1n).value, 310.0));
        $(Assert.equal(pie.data.get(0n).color.hasTag("none"), true));
        $(Assert.equal(pie.top.hasTag("none"), true));
        $(Assert.equal(pie.total.hasTag("none"), true));
        $(Assert.equal(pie.donut, false));
        // Its legend carries each slice's value and share unless it says otherwise.
        $(Assert.equal(pie.legend.hasTag("none"), true));
    });

    test("Chart.Pie's legend is as it says: its slices' names alone, or none at all", $ => {
        const rows = $.const([
            { region: "NSW", revenue: 420.0 }, { region: "VIC", revenue: 310.0 },
        ], ArrayType(StructType({ region: StringType, revenue: FloatType })));
        const names = $.let(Chart.Root(Chart.Pie(rows, { label: r => r.region, value: r => r.revenue }, { legend: "names" })));
        const namesPie = $.const(names.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("pie"));
        $(Assert.equal(namesPie.legend.unwrap("some").hasTag("names"), true));
        const hidden = $.let(Chart.Root(Chart.Pie(rows, { label: r => r.region, value: r => r.revenue }, { legend: "hidden" })));
        const hiddenPie = $.const(hidden.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("pie"));
        $(Assert.equal(hiddenPie.legend.unwrap("some").hasTag("hidden"), true));
        const values = $.let(Chart.Root(Chart.Pie(rows, { label: r => r.region, value: r => r.revenue }, { legend: "values" })));
        const valuesPie = $.const(values.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("pie"));
        $(Assert.equal(valuesPie.legend.unwrap("some").hasTag("values"), true));
    });

    test("Chart.Pie prints a label that is no text as East prints it, and takes a slice's colour by its label", $ => {
        const rows = $.const([
            { year: 2025n, units: 12n }, { year: 2026n, units: 30n },
        ], ArrayType(StructType({ year: IntegerType, units: IntegerType })));
        const chart = $.let(Chart.Root(Chart.Pie(rows, { label: r => r.year, value: r => r.units }, { colors: { "2026": "teal.solid" } })));
        const pie = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("pie"));
        $(Assert.equal(pie.data.get(0n).key, "2025"));
        $(Assert.equal(pie.data.get(0n).value, 12.0));
        $(Assert.equal(pie.data.get(0n).color.hasTag("none"), true));
        $(Assert.equal(pie.data.get(1n).color.unwrap("some"), "teal.solid"));
    });

    test("Chart.Pie's options lower onto the node: the slices before Other, the total, Other's label, a donut, the value format, a donut's caption and the legend's note", $ => {
        const rows = $.const([
            { region: "NSW", revenue: 420.0 },
        ], ArrayType(StructType({ region: StringType, revenue: FloatType })));
        const chart = $.let(Chart.Root(Chart.Pie(rows, { label: r => r.region, value: r => r.revenue }, {
            top: 3n, total: 1000.0, other: "Rest", donut: true, format: Chart.format.percent(), caption: "AUD · total", note: "AUD · share of 1,000",
        })));
        const pie = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("pie"));
        $(Assert.equal(pie.top.unwrap("some"), 3n));
        $(Assert.equal(pie.total.unwrap("some"), 1000.0));
        $(Assert.equal(pie.other.unwrap("some"), "Rest"));
        $(Assert.equal(pie.donut, true));
        $(Assert.equal(pie.format.unwrap("some").hasTag("percent"), true));
        $(Assert.equal(pie.caption.unwrap("some"), "AUD · total"));
        $(Assert.equal(pie.note.unwrap("some"), "AUD · share of 1,000"));
    });

    test("a pie with no caption and no note carries none", $ => {
        const rows = $.const([
            { region: "NSW", revenue: 420.0 },
        ], ArrayType(StructType({ region: StringType, revenue: FloatType })));
        const chart = $.let(Chart.Root(Chart.Pie(rows, { label: r => r.region, value: r => r.revenue })));
        const pie = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("pie"));
        $(Assert.equal(pie.caption.hasTag("none"), true));
        $(Assert.equal(pie.note.hasTag("none"), true));
    });

    // =========================================================================
    // The chart rules — a reference line's colour and caption, solid gridlines (#1671)
    // =========================================================================

    test("Chart.refLine lowers to a rule in the chart rules' ink, its label kept and its dash as given", $ => {
        const rows = $.const([
            { month: "Jan", sales: 100n }, { month: "Feb", sales: 150n },
        ], ArrayType(StructType({ month: StringType, sales: IntegerType })));
        const chart = $.let(Chart.Root([
            Chart.Line(rows, { x: r => r.month, y: r => r.sales }),
            Chart.refLine({ y: 120, label: "target 120", dash: "4 3" }),
            Chart.refLine({ x: "Feb" }),
        ], { grid: false }));
        // grid: false ⇒ children = [series, rule, rule, axisBottom, axisLeft].
        const frame = $.const(chart.unwrap().unwrap("VisxChart").unwrap().unwrap("frame"));
        const target = $.const(frame.children.get(1n).unwrap().unwrap("rule"));
        $(Assert.equal(target.axis.hasTag("y"), true));
        $(Assert.equal(target.at, "120.0"));
        $(Assert.equal(target.stroke, "fg.muted"));
        $(Assert.equal(target.dashArray.unwrap("some"), "4 3"));
        $(Assert.equal(target.label.unwrap("some"), "target 120"));
        const bare = $.const(frame.children.get(2n).unwrap().unwrap("rule"));
        $(Assert.equal(bare.axis.hasTag("x"), true));
        $(Assert.equal(bare.at, "Feb"));
        $(Assert.equal(bare.dashArray.hasTag("none"), true));
        $(Assert.equal(bare.label.hasTag("none"), true));
    });

    test("a chart's gridlines are solid: rows under a vertical chart, columns under a horizontal one", $ => {
        const rows = $.const([
            { site: "North", v: 120n }, { site: "South", v: 90n },
        ], ArrayType(StructType({ site: StringType, v: IntegerType })));
        const vertical = $.let(Chart.Root(Chart.Column(rows, { x: r => r.site, y: r => r.v })));
        const gridRows = $.const(vertical.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("gridRows"));
        $(Assert.equal(gridRows.dashArray.hasTag("none"), true));
        const horizontal = $.let(Chart.Root(Chart.Bar(rows, { x: r => r.v, y: r => r.site })));
        const gridColumns = $.const(horizontal.unwrap().unwrap("VisxChart").unwrap().unwrap("frame").children.get(0n).unwrap().unwrap("gridColumns"));
        $(Assert.equal(gridColumns.dashArray.hasTag("none"), true));
    });

    test("Chart.Pie beside another layer, or with axis options, is a build-time error naming why", $ => {
        const rows = $.const([
            { region: "NSW", revenue: 420.0 },
        ], ArrayType(StructType({ region: StringType, revenue: FloatType })));
        let beside = "";
        try {
            $.const(Chart.Root([Chart.Pie(rows, { label: r => r.region, value: r => r.revenue }), Chart.refLine({ y: 100 })]));
        } catch (e) { beside = (e as Error).message; }
        $(Assert.equal(East.value(beside.includes("a chart of its own"), BooleanType), true));
        let axes = "";
        try {
            $.const(Chart.Root(Chart.Pie(rows, { label: r => r.region, value: r => r.revenue }), { y: { label: "Revenue" } }));
        } catch (e) { axes = (e as Error).message; }
        $(Assert.equal(East.value(axes.includes("draws no axes — drop y"), BooleanType), true));
    });

    test("a categorical y on a vertical mark is a build-time error pointing at Chart.Bar", $ => {
        const rows = $.const([
            { site: "North", v: 120n },
        ], ArrayType(StructType({ site: StringType, v: IntegerType })));
        let msg = "";
        try {
            (Chart.Line as typeof Chart.Bar)(rows, { x: r => r.v, y: r => r.site });
        } catch (e) { msg = (e as Error).message; }
        $(Assert.equal(East.value(msg.includes("Chart.Bar"), BooleanType), true));
    });
}, { platformFns: TestImpl });
