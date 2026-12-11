/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The builder's inspector (#996): what it shows of the selected placement —
 * its name and its component's key (B16), the datasets it reads (B17), its
 * description (B18) and its layout (B20) — its sizes and the groups it sits
 * in (#1962) — computed in East over the listed components, the listed
 * sources' names and the placements as the canvas draws them; of a placement
 * that holds a visual or a text block (#1669); and of a group (#1962).
 */

import { ArrayType, East, FloatType, none, some, variant } from "@elaraai/east";
import { describeEast, Assert, TestImpl } from "@elaraai/east-node-std";
import e3 from "@elaraai/e3";
import { Reactive, Text, UIComponentType } from "@elaraai/east-ui/internal";

import { Data, Studio } from "@elaraai/e3-ui";
import { inspectorSelection } from "@elaraai/e3-ui/internal";

/** A dataset a component reads. */
const salesDaily = e3.input("inspector_sales_daily", ArrayType(FloatType), variant("value", []));

/** The trend's code. */
const trendFn = East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const sales = $.let(Data.bind(salesDaily));
    return Text.Root(East.print(sales.read().size()));
})));

/** A component that reads the dataset, with its description. */
const revenueTrend = Studio.component("revenue_trend", {
    name: "Revenue trend", category: "Charts", icon: "chart-area", span: 8n, description: "Weekly revenue, as an area.",
}, trendFn);

/** A component that reads nothing and says nothing. */
const kpiRail = Studio.component("kpi_rail", { name: "KPI rail", category: "Display", icon: "gauge-high" },
    East.function([], UIComponentType, (_$) => Text.Root("KPIs")));

/** The listed sources' names, by key. */
const SOURCES = new Map([["orders", "Orders"]]);

/** Revenue by month as columns, over the orders. */
const revenueByMonth = Studio.visual.of("orders", Studio.visual.column({
    x: Studio.visual.group("ordered_at", { bucket: "month" }),
    values: [Studio.visual.sum("revenue")],
}));
/** Stock on hand as a KPI, over a source the surface does not list. */
const stockOnHand = Studio.visual.of("stock", Studio.visual.kpi({ value: Studio.visual.sum("units") }));
/** A note. */
const aboutNote = Studio.visual.text("Figures are to last night.", "About");

describeEast("The builder's inspector — what it shows of the selected placement (#996)", (test) => {
    test("B16–B18: the placement's name, its component's key, the data its code reads in words — never a keypath — and its description", $ => {
        const cells = $.const([
            { key: "c-kpi", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("component", "kpi_rail") },
            { key: "charts", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
            { key: "c-trend", parent: some("charts"), width: variant("share", 66.67), height: variant("fixed", 240n), title: none, content: variant("component", "revenue_trend") },
            { key: "c-regions", parent: some("charts"), width: variant("share", 33.33), height: variant("share", 100.0), title: some("Regions"), content: variant("component", "kpi_rail") },
        ], ArrayType(Studio.Types.Cell));
        const listed = $.let([revenueTrend, kpiRail]);
        const trend = $.let(inspectorSelection(listed, SOURCES, cells, some("c-trend")).unwrap("some"));
        $(Assert.equal(trend.key, "c-trend"));
        $(Assert.equal(trend.name, "Revenue trend"));
        $(Assert.equal(trend.content, variant("component", {
            key: "revenue_trend", reads: ["Inspector sales daily"], description: some("Weekly revenue, as an area."),
        })));
        // B20 (#1962): its sizes, as it holds them; a tile lays nothing out and holds nothing; it sits in the row.
        $(Assert.equal(trend.layout, {
            width: variant("share", 66.67), height: variant("fixed", 240n), direction: none, children: 0n,
            within: [{ key: "charts", name: "Row" }],
        }));
        // The placement itself, as the canvas draws it: what the Configure tab edits (#1672).
        $(Assert.equal(trend.cell, cells.get(2n)));
        // A placement's own title names it; a component that reads nothing lists nothing, and has no description.
        const regions = $.let(inspectorSelection(listed, SOURCES, cells, some("c-regions")).unwrap("some"));
        $(Assert.equal(regions.name, "Regions"));
        $(Assert.equal(regions.content, variant("component", { key: "kpi_rail", reads: [], description: none })));
        // A placement on the page sits in no group.
        const kpi = $.let(inspectorSelection(listed, SOURCES, cells, some("c-kpi")).unwrap("some"));
        $(Assert.equal(kpi.layout.within.size(), 0n));
    });

    test("a placement whose component the surface does not list is named by its component's key, and reads nothing", $ => {
        const cells = $.const([
            { key: "c-gone", parent: none, width: variant("share", 50.0), height: variant("content", null), title: none, content: variant("component", "retired_chart") },
        ], ArrayType(Studio.Types.Cell));
        const gone = $.let(inspectorSelection([revenueTrend], SOURCES, cells, some("c-gone")).unwrap("some"));
        $(Assert.equal(gone.name, "retired_chart"));
        $(Assert.equal(gone.content, variant("component", { key: "retired_chart", reads: [], description: none })));
        $(Assert.equal(gone.layout, { width: variant("share", 50.0), height: variant("content", null), direction: none, children: 0n, within: [] }));
    });

    test("#1669: a visual is named by its view and its source, and shows its view and its source's name — its key where the surface lists none of it; a text block is named Text; a title names either", $ => {
        const cells = $.const([
            { key: "top", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
            { key: "c-revenue", parent: some("top"), width: variant("share", 50.0), height: variant("share", 100.0), title: none, content: revenueByMonth },
            { key: "c-stock", parent: some("top"), width: variant("share", 50.0), height: variant("share", 100.0), title: some("Stock on hand"), content: stockOnHand },
            { key: "c-note", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: aboutNote },
        ], ArrayType(Studio.Types.Cell));
        const listed = $.let([kpiRail]);
        const revenue = $.let(inspectorSelection(listed, SOURCES, cells, some("c-revenue")).unwrap("some"));
        $(Assert.equal(revenue.name, "Column chart · Orders"));
        $(Assert.equal(revenue.content, variant("visual", { view: "Column chart", source: "Orders" })));
        $(Assert.equal(revenue.layout.width, variant("share", 50.0)));
        const stock = $.let(inspectorSelection(listed, SOURCES, cells, some("c-stock")).unwrap("some"));
        $(Assert.equal(stock.name, "Stock on hand"));
        $(Assert.equal(stock.content, variant("visual", { view: "KPI", source: "stock" })));
        const note = $.let(inspectorSelection(listed, SOURCES, cells, some("c-note")).unwrap("some"));
        $(Assert.equal(note.name, "Text"));
        $(Assert.equal(note.content, variant("text", null)));
    });

    test("nothing selected, or a key the page does not hold, shows nothing", $ => {
        const cells = $.const([
            { key: "c-kpi", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("component", "kpi_rail") },
        ], ArrayType(Studio.Types.Cell));
        const listed = $.let([kpiRail]);
        $(Assert.equal(inspectorSelection(listed, SOURCES, cells, none).hasTag("none"), true));
        $(Assert.equal(inspectorSelection(listed, SOURCES, cells, some("c-elsewhere")).hasTag("none"), true));
    });

    test("#1962: a group answers as a tile does — named Row or Column, its sizes, its direction, the placements it holds and the groups it sits in, outermost first", $ => {
        // A list 320 px wide beside a column of a table over a chart, 40 and 60 of its height.
        const cells = $.const([
            { key: "desk", parent: none, width: variant("share", 100.0), height: variant("share", 100.0), title: none, content: variant("group", variant("across", null)) },
            { key: "c-tickets", parent: some("desk"), width: variant("fixed", 320n), height: variant("share", 100.0), title: some("Open tickets"), content: variant("component", "kpi_rail") },
            { key: "detail", parent: some("desk"), width: variant("share", 100.0), height: variant("share", 100.0), title: none, content: variant("group", variant("down", null)) },
            { key: "c-messages", parent: some("detail"), width: variant("share", 100.0), height: variant("share", 40.0), title: some("Messages"), content: variant("component", "revenue_trend") },
            { key: "c-response", parent: some("detail"), width: variant("share", 100.0), height: variant("share", 60.0), title: some("Response times"), content: variant("component", "revenue_trend") },
        ], ArrayType(Studio.Types.Cell));
        const listed = $.let([revenueTrend, kpiRail]);
        const detail = $.let(inspectorSelection(listed, SOURCES, cells, some("detail")).unwrap("some"));
        $(Assert.equal(detail.name, "Column"));
        $(Assert.equal(detail.content, variant("group", null)));
        $(Assert.equal(detail.layout, {
            width: variant("share", 100.0), height: variant("share", 100.0), direction: some(variant("down", null)), children: 2n,
            within: [{ key: "desk", name: "Row" }],
        }));
        const desk = $.let(inspectorSelection(listed, SOURCES, cells, some("desk")).unwrap("some"));
        $(Assert.equal(desk.name, "Row"));
        $(Assert.equal(desk.layout.children, 2n));
        $(Assert.equal(desk.layout.within.size(), 0n));
        // The chart sits in the column, which sits in the row: outermost first.
        const response = $.let(inspectorSelection(listed, SOURCES, cells, some("c-response")).unwrap("some"));
        $(Assert.equal(response.layout.within, [{ key: "desk", name: "Row" }, { key: "detail", name: "Column" }]));
        $(Assert.equal(response.layout.height, variant("share", 60.0)));
    });

    test("#1962: a parent that names no group, or the placement itself, sits it on the page — and parents that come round again end the walk", $ => {
        const cells = $.const([
            { key: "c-kpi", parent: some("c-kpi"), width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("component", "kpi_rail") },
            { key: "c-trend", parent: some("c-kpi"), width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("component", "revenue_trend") },
            { key: "a", parent: some("b"), width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
            { key: "b", parent: some("a"), width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("down", null)) },
        ], ArrayType(Studio.Types.Cell));
        const listed = $.let([revenueTrend, kpiRail]);
        $(Assert.equal(inspectorSelection(listed, SOURCES, cells, some("c-kpi")).unwrap("some").layout.within.size(), 0n));
        $(Assert.equal(inspectorSelection(listed, SOURCES, cells, some("c-trend")).unwrap("some").layout.within.size(), 0n));
        $(Assert.equal(inspectorSelection(listed, SOURCES, cells, some("a")).unwrap("some").layout.within, [{ key: "b", name: "Column" }]));
    });
}, { platformFns: TestImpl });
