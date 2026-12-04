/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The builder's inspector (#996): what it shows of the selected placement —
 * its name and its component's key (B16), the datasets it reads (B17), its
 * description (B18) and its layout (B20) — computed in East over the listed
 * components, the listed sources' names and the placements as the canvas
 * draws them; and of a placement that holds a visual or a text block (#1669).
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
            { key: "c-kpi", row: "r1", through: none, span: 12n, height: none, align: variant("top", null), title: none, content: variant("component", "kpi_rail") },
            { key: "c-trend", row: "r2", through: none, span: 8n, height: some(240n), align: variant("stretch", null), title: none, content: variant("component", "revenue_trend") },
            { key: "c-regions", row: "r2", through: none, span: 3n, height: none, align: variant("top", null), title: some("Regions"), content: variant("component", "kpi_rail") },
        ], ArrayType(Studio.Types.Cell));
        const listed = $.let([revenueTrend, kpiRail]);
        const trend = $.let(inspectorSelection(listed, SOURCES, cells, some("c-trend")).unwrap("some"));
        $(Assert.equal(trend.key, "c-trend"));
        $(Assert.equal(trend.name, "Revenue trend"));
        $(Assert.equal(trend.content, variant("component", {
            key: "revenue_trend", reads: ["Inspector sales daily"], description: some("Weekly revenue, as an area."),
        })));
        // B20: row 2 of 2; the 3 columns the row's other placement spans leave it 9 at most.
        $(Assert.equal(trend.layout, { span: 8n, most: 9n, row: 2n, rows: 2n, height: some(240n), align: variant("stretch", null), reach: 1n, reachMost: 1n }));
        // The placement itself, as the canvas draws it: what the Configure tab edits (#1672).
        $(Assert.equal(trend.cell, cells.get(1n)));
        // A placement's own title names it; a component that reads nothing lists nothing, and has no description.
        const regions = $.let(inspectorSelection(listed, SOURCES, cells, some("c-regions")).unwrap("some"));
        $(Assert.equal(regions.name, "Regions"));
        $(Assert.equal(regions.content, variant("component", { key: "kpi_rail", reads: [], description: none })));
        $(Assert.equal(regions.layout.most, 4n));
    });

    test("a placement whose component the surface does not list is named by its component's key, and reads nothing", $ => {
        const cells = $.const([
            { key: "c-gone", row: "r1", through: none, span: 6n, height: none, align: variant("center", null), title: none, content: variant("component", "retired_chart") },
        ], ArrayType(Studio.Types.Cell));
        const gone = $.let(inspectorSelection([revenueTrend], SOURCES, cells, some("c-gone")).unwrap("some"));
        $(Assert.equal(gone.name, "retired_chart"));
        $(Assert.equal(gone.content, variant("component", { key: "retired_chart", reads: [], description: none })));
        $(Assert.equal(gone.layout, { span: 6n, most: 12n, row: 1n, rows: 1n, height: none, align: variant("center", null), reach: 1n, reachMost: 1n }));
    });

    test("#1669: a visual is named by its view and its source, and shows its view and its source's name — its key where the surface lists none of it; a text block is named Text; a title names either", $ => {
        const cells = $.const([
            { key: "c-revenue", row: "r1", through: none, span: 6n, height: none, align: variant("top", null), title: none, content: revenueByMonth },
            { key: "c-stock", row: "r1", through: none, span: 6n, height: none, align: variant("top", null), title: some("Stock on hand"), content: stockOnHand },
            { key: "c-note", row: "r2", through: none, span: 12n, height: none, align: variant("top", null), title: none, content: aboutNote },
        ], ArrayType(Studio.Types.Cell));
        const listed = $.let([kpiRail]);
        const revenue = $.let(inspectorSelection(listed, SOURCES, cells, some("c-revenue")).unwrap("some"));
        $(Assert.equal(revenue.name, "Column chart · Orders"));
        $(Assert.equal(revenue.content, variant("visual", { view: "Column chart", source: "Orders" })));
        $(Assert.equal(revenue.layout.most, 6n));
        const stock = $.let(inspectorSelection(listed, SOURCES, cells, some("c-stock")).unwrap("some"));
        $(Assert.equal(stock.name, "Stock on hand"));
        $(Assert.equal(stock.content, variant("visual", { view: "KPI", source: "stock" })));
        const note = $.let(inspectorSelection(listed, SOURCES, cells, some("c-note")).unwrap("some"));
        $(Assert.equal(note.name, "Text"));
        $(Assert.equal(note.content, variant("text", null)));
    });

    test("nothing selected, or a key the page does not hold, shows nothing", $ => {
        const cells = $.const([
            { key: "c-kpi", row: "r1", through: none, span: 12n, height: none, align: variant("top", null), title: none, content: variant("component", "kpi_rail") },
        ], ArrayType(Studio.Types.Cell));
        const listed = $.let([kpiRail]);
        $(Assert.equal(inspectorSelection(listed, SOURCES, cells, none).hasTag("none"), true));
        $(Assert.equal(inspectorSelection(listed, SOURCES, cells, some("c-elsewhere")).hasTag("none"), true));
    });

    test("#1868: reach, reachMost and most for placements reaching down the page and beside them", $ => {
        const cells = $.const([
            { key: "c-tickets", row: "detail", through: some("trend"), span: 3n, height: none, align: variant("top", null), title: some("Open tickets"), content: variant("component", "kpi_rail") },
            { key: "c-messages", row: "detail", through: none, span: 9n, height: none, align: variant("top", null), title: some("Messages"), content: variant("component", "revenue_trend") },
            { key: "c-response", row: "trend", through: none, span: 6n, height: some(220n), align: variant("top", null), title: some("Response times"), content: variant("component", "revenue_trend") },
            { key: "c-notes", row: "notes", through: none, span: 12n, height: none, align: variant("top", null), title: some("Notes"), content: variant("component", "kpi_rail") },
        ], ArrayType(Studio.Types.Cell));
        const listed = $.let([revenueTrend, kpiRail]);
        // Tickets reaches row 2 of 3; messages (span 9) in row 1 caps its most at 3; it may reach down to row 3.
        const tickets = $.let(inspectorSelection(listed, SOURCES, cells, some("c-tickets")).unwrap("some"));
        $(Assert.equal(tickets.layout, { span: 3n, most: 3n, row: 1n, rows: 3n, height: none, align: variant("top", null), reach: 2n, reachMost: 3n }));
        // Messages (span 9) beside tickets (span 3 reaching row 2): 3 + 9 > 10, so messages cannot reach past row 1.
        const messages = $.let(inspectorSelection(listed, SOURCES, cells, some("c-messages")).unwrap("some"));
        $(Assert.equal(messages.layout.most, 9n));
        $(Assert.equal(messages.layout.reach, 1n));
        $(Assert.equal(messages.layout.reachMost, 1n));
        // Response times in row 2: tickets reaches into row 2 with span 3, leaving 9 columns; it can reach row 3 (3 + 6 <= 10).
        const response = $.let(inspectorSelection(listed, SOURCES, cells, some("c-response")).unwrap("some"));
        $(Assert.equal(response.layout.most, 9n));
        $(Assert.equal(response.layout.reach, 1n));
        $(Assert.equal(response.layout.reachMost, 2n));
        // Notes in the last row: reachMost is 1.
        const notes = $.let(inspectorSelection(listed, SOURCES, cells, some("c-notes")).unwrap("some"));
        $(Assert.equal(notes.layout.most, 12n));
        $(Assert.equal(notes.layout.reach, 1n));
        $(Assert.equal(notes.layout.reachMost, 1n));
    });
}, { platformFns: TestImpl });
