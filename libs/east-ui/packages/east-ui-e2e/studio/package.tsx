/** @jsxImportSource @elaraai/e3-ui */
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The studio lab's package: a page library in place (east-workspace#1890),
 * over a real e3 — the pages record paged through its indexes and never read
 * whole, a page shown and edited as one entry read by key.
 *
 * - `studio_library`: an author's library. A card's press shows its page in
 *   the library's frame; Edit shows it in the builder there, which saves and
 *   publishes through the entry it read; More duplicates a page, saves it as
 *   a template, and deletes it with its alerts.
 * - `studio_readers`: a readers' library over the same record, given no
 *   write: the published pages alone, each opened to read.
 *
 * The pages are a small sales desk's: two developers' components, and visuals
 * over the orders the surface lists as a source — one whose click opens
 * another page, narrowed to the bar clicked — with an alert set on one.
 *
 * @packageDocumentation
 */

import { ArrayType, DateTimeType, East, FloatType, IntegerType, StringType, StructType, none, parseJq, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Box, Format, Reactive, Slice, Stat, Table, UIComponentType } from "@elaraai/east-ui";
import { Data, Record, Studio, ui } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** An order: when it was placed, where and how, its revenue and its units. */
const Order = StructType({ ordered_at: DateTimeType, region: StringType, channel: StringType, revenue: FloatType, units: IntegerType });

/** The orders: a quarter's, in three regions through two channels. */
const orders = e3.input("lab_orders", ArrayType(Order), variant("value", [
    { ordered_at: new Date("2026-07-06T00:00:00.000Z"), region: "North", channel: "store", revenue: 18_400.0, units: 920n },
    { ordered_at: new Date("2026-07-13T00:00:00.000Z"), region: "North", channel: "online", revenue: 9_600.0, units: 600n },
    { ordered_at: new Date("2026-07-20T00:00:00.000Z"), region: "South", channel: "store", revenue: 15_300.0, units: 850n },
    { ordered_at: new Date("2026-08-03T00:00:00.000Z"), region: "South", channel: "online", revenue: 7_040.0, units: 440n },
    { ordered_at: new Date("2026-08-10T00:00:00.000Z"), region: "West", channel: "store", revenue: 21_000.0, units: 1_000n },
    { ordered_at: new Date("2026-08-17T00:00:00.000Z"), region: "West", channel: "online", revenue: 12_750.0, units: 750n },
    { ordered_at: new Date("2026-09-07T00:00:00.000Z"), region: "North", channel: "store", revenue: 16_800.0, units: 875n },
    { ordered_at: new Date("2026-09-14T00:00:00.000Z"), region: "South", channel: "online", revenue: 9_180.0, units: 540n },
    { ordered_at: new Date("2026-09-21T00:00:00.000Z"), region: "West", channel: "store", revenue: 22_500.0, units: 1_050n },
]));

/** The quarter's revenue, as one figure. */
const revenueTotal = Studio.component("revenue_total", {
    name: "Revenue total", category: "Display", icon: "gauge-high", span: 4n,
    description: "The quarter's revenue, every order's added up.",
}, East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const rows = $.let(Data.bind(orders).read());
        return (
            <Box padding="4">
                <Stat label="Revenue" value={rows.map((_$2, row) => row.revenue).sum()} format={Format.Currency({ currency: "USD", maximumFractionDigits: 0n })} />
            </Box>
        );
    }}</Reactive>
)));

/** The orders themselves, a row each. */
const ordersTable = Studio.component("orders_table", {
    name: "Orders table", category: "Collections", icon: "table", span: 12n,
    description: "Every order of the quarter: its region, its channel, its revenue and its units.",
}, East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const rows = $.let(Data.bind(orders).read());
        return <Table data={rows} columns={["region", "channel", "revenue", "units"]} />;
    }}</Reactive>
)));

const vis = Studio.visual;

/** Revenue by region, as bars: a click opens the Region orders page, narrowed to the bar's region. */
const byRegion = vis.of("orders", vis.bar({ x: vis.group("region", { sort: "high" }), values: [vis.sum("revenue")] }), {
    click: variant("open", { project: "Sales desk", page: "Region orders" }),
});

/** The Regions page's placements: the regions' bars, and the revenue beside them. */
const regionCells = [
    { key: "g-regions", row: "r1", span: 8n, height: some(260n), align: variant("stretch", null), title: some("Revenue by region"), content: byRegion },
    { key: "g-total", row: "r1", span: 4n, height: none, align: variant("stretch", null), title: none, content: vis.component("revenue_total") },
];

/** The Region orders page's placements: the orders' revenue, and the orders — narrowed to the region whose bar opened it. */
const regionOrderCells = [
    { key: "o-revenue", row: "r1", span: 12n, height: none, align: variant("stretch", null), title: none, content: vis.of("orders", vis.kpi({ value: vis.sum("revenue") })) },
    { key: "o-records", row: "r2", span: 12n, height: some(300n), align: variant("stretch", null), title: none,
        content: vis.of("orders", vis.records({ columns: ["ordered_at", "region", "channel", "revenue", "units"], sort: "ordered_at" })) },
];

/**
 * The pages record: the sales desk's pages — the Overview live and drafted
 * since, Regions and Region orders live as drafted, Pipeline never
 * published — a template, and another project's page. Its indexes are led by
 * what an entry is, for an author's library, and by whether a page is
 * published too, for a readers'.
 */
const pages = e3.record("lab_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: "Sales desk", page: "Overview" },
            tags: ["weekly"],
            draft: {
                title: "Overview",
                cells: [
                    { key: "v-total", row: "r1", span: 4n, height: none, align: variant("top", null), title: none, content: vis.component("revenue_total") },
                    { key: "v-table", row: "r2", span: 12n, height: some(320n), align: variant("stretch", null), title: some("Orders"), content: vis.component("orders_table") },
                ],
                filters: [],
            },
            live: {
                version: 2n,
                page: {
                    title: "Overview",
                    cells: [
                        { key: "v-table", row: "r1", span: 12n, height: some(320n), align: variant("stretch", null), title: some("Orders"), content: vis.component("orders_table") },
                    ],
                    filters: [],
                },
            },
        },
        {
            key: { project: "Sales desk", page: "Regions" },
            tags: ["regions", "weekly"],
            draft: { title: "Regions", cells: regionCells, filters: [] },
            live: { version: 1n, page: { title: "Regions", cells: regionCells, filters: [] } },
        },
        {
            key: { project: "Sales desk", page: "Region orders" },
            tags: ["regions"],
            draft: { title: "Region orders", cells: regionOrderCells, filters: [] },
            live: { version: 1n, page: { title: "Region orders", cells: regionOrderCells, filters: [] } },
        },
        {
            key: { project: "Sales desk", page: "Pipeline" },
            draft: {
                title: "Pipeline",
                cells: [
                    { key: "p-total", row: "r1", span: 4n, height: none, align: variant("top", null), title: none, content: vis.component("revenue_total") },
                ],
                filters: [],
            },
        },
        {
            key: { project: "Sales desk", page: "Summary" },
            template: {
                title: "Summary",
                cells: [
                    { key: "t-total", row: "r1", span: 4n, height: none, align: variant("top", null), title: none, content: vis.component("revenue_total") },
                    { key: "t-table", row: "r2", span: 12n, height: some(320n), align: variant("stretch", null), title: none, content: vis.component("orders_table") },
                ],
                filters: [],
            },
        },
        {
            key: { project: "Finance", page: "Ledger" },
            draft: {
                title: "Ledger",
                cells: [
                    { key: "l-table", row: "r1", span: 12n, height: some(320n), align: variant("top", null), title: none, content: vis.component("orders_table") },
                ],
                filters: [],
            },
            live: {
                version: 1n,
                page: {
                    title: "Ledger",
                    cells: [
                        { key: "l-table", row: "r1", span: 12n, height: some(320n), align: variant("top", null), title: none, content: vis.component("orders_table") },
                    ],
                    filters: [],
                },
            },
        },
    ]),
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
    }),
    indexes: (index) => ({
        pages_by_kind: index.on(["kind"]),
        pages_by_kind_project: index.on(["kind", "project"]),
        pages_by_kind_tag: index.on(["kind", "tags"]),
        pages_by_kind_title: index.on(["kind", "title"]),
        pages_by_kind_published: index.on(["kind", "published"]),
        pages_by_kind_published_project: index.on(["kind", "published", "project"]),
        pages_by_kind_published_tag: index.on(["kind", "published", "tags"]),
        pages_by_kind_published_title: index.on(["kind", "published", "title"]),
    }),
});

/** A region's revenue over 50,000: what the Regions page's alert fires on. */
const regionOver = parseJq(`.revenue > 50000`).program;
if (regionOver.type === "none") throw new Error("The alert's condition does not parse");

/** The alerts record: one alert, on the Regions page's bars — what a delete of that page removes with it. */
const alerts = e3.record("lab_alerts", Studio.Types.Alerts, {
    initial: new Map<string, ValueTypeOf<typeof Studio.Types.Alert>>([
        ["Region over 50,000", { page: { project: "Sales desk", page: "Regions" }, cell: "g-regions", condition: regionOver.value, filters: [], paused: false, firing: none }],
    ]),
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
    }),
});

/** The orders' fields, as a page over them lists them. */
const orderFields = {
    ordered_at: { label: "Ordered" },
    region: { label: "Region" },
    channel: { label: "Channel" },
    revenue: { label: "Revenue", format: { currency: { code: "USD" } } },
    units: { label: "Units" },
} as const;

/** An author's page library, in place: browse, read and edit in its one frame. */
const studioLibrary = ui("studio_library", [], East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const components = $.let([revenueTotal, ordersTable]);
        // The record bound to write, and its rows paged through its indexes: the library never reads it whole.
        const bound = $.let(Record.bind(pages));
        const rows = $.let(Data.bindPaged(pages, { indexes: ["pages_by_kind", "pages_by_kind_project", "pages_by_kind_tag", "pages_by_kind_title"] }));
        const slice = $.let(Slice.bindRecords("lab.studio", {
            rows: {
                source: rows, label: "Pages", scope: { kind: ["page"] }, search: ["title", "project", "tags"],
                fields: { title: { label: "Name" }, project: { label: "Project" }, tags: { label: "Tag" } },
            },
            templates: { source: rows, label: "Templates", scope: { kind: ["template"] }, search: ["title"], fields: { title: { label: "Name" } } },
        }));
        const sold = $.let(Data.bind(orders));
        const held = $.let(Record.bind(alerts));
        return (
            <Box height="calc(100dvh - 48px)">
                <Studio.Library pages={bound} components={components} project="Sales desk" slice={{ slice }}
                    inPlace={{
                        sources: { orders: Studio.source(sold, { name: "Orders", icon: "receipt", description: "One row per order", fields: orderFields, range: "ordered_at" }) },
                        alerts: held,
                        edit: { env: "Staging", audience: "Sales · 12 users", rollout: "Immediate" },
                    }} />
            </Box>
        );
    }}</Reactive>
)));

/** A readers' page library: the published pages, each opened to read; nothing writes. */
const studioReaders = ui("studio_readers", [], East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const components = $.let([revenueTotal, ordersTable]);
        const rows = $.let(Data.bindPaged(pages, {
            indexes: ["pages_by_kind_published", "pages_by_kind_published_project", "pages_by_kind_published_tag", "pages_by_kind_published_title"],
        }));
        const slice = $.let(Slice.bindRecords("lab.studio.readers", {
            rows: {
                source: rows, label: "Pages", scope: { kind: ["page"], published: [true] }, search: ["title", "project", "tags"],
                fields: { title: { label: "Name" }, project: { label: "Project" }, tags: { label: "Tag" } },
            },
        }));
        const sold = $.let(Data.bind(orders));
        return (
            <Box height="calc(100dvh - 48px)">
                <Studio.Library components={components} project="Sales desk" slice={{ slice }}
                    inPlace={{
                        sources: { orders: Studio.source(sold, { name: "Orders", icon: "receipt", description: "One row per order", fields: orderFields, range: "ordered_at" }) },
                    }} />
            </Box>
        );
    }}</Reactive>
)));

export default e3.package("studio_lab", "1.0.0", studioLibrary, studioReaders, pages, alerts, orders);
