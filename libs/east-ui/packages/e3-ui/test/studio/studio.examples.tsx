/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * The Studio (#787) as a solution writes it — the design of record: the data
 * its components read (`studio-data.ts`, each re-exported here), the
 * components it offers, the one pages record its
 * operators build, and the three surfaces it mounts: the builder, the page
 * library and a published page — and the page library in place (#1890), for
 * authors and for readers, over a copy of the record of its own. The record holds the mock of record's resting
 * state: the Ops console's Overview, live as v3 and drafted since, and the page
 * library's projects, pages and templates — each entry written with
 * `Studio.value` (#1759), some of them tagged — and declares the indexes a
 * page lists and narrows its entries by. A second record holds a page whose
 * placements hold content (#1669) — a text block and visuals over the two
 * sources the surface lists — and declares the steps that carry a workspace's
 * pages from the types earlier releases stored them as. A third holds a page of every form
 * a visual draws (#1671), over two years of a trade supplier's orders, its
 * readers starting in the latest quarter; a fourth, a page of the options a
 * chart and a value take (#1672); another, a page over orders whose status is
 * a variant of `Null` cases, read as text (#1874); and the last, a deck of a
 * plant floor's production lines, each line's state coloured (#1879).
 */

import {
    ArrayType, DateTimeType, East, FloatType, IntegerType, NullType, OptionType, StringType, StructType, VariantType,
    example, none, parseJq, some, variant,
} from "@elaraai/east";
import {
    BarStrip, Box, Button, Chart, Format, Grid, HStack, MetricChip, Reactive, Slice, SnapGrid, Table, Sparkline, Stat, State, Text, UIComponentType,
    VStack,
} from "@elaraai/east-ui";
import { Data, Record, Studio } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";
import {
    studioAreas, studioAssignmentsToday, studioKpis, studioOrdersWeekly, studioPeople, studioReturns, studioRevenueDaily,
    studioRotaWeek, studioSales, studioShifts, studioVisitsDaily,
} from "./studio-data.js";

// ============================================================================
// The data — what the components read (`studio-data.ts`)
// ============================================================================

export {
    studioAreas, studioAssignmentsToday, studioKpis, studioOrdersWeekly, studioPeople, studioReturns, studioRevenueDaily,
    studioRotaWeek, studioSales, studioShifts, studioVisitsDaily,
};

// ============================================================================
// The components — what the surfaces offer, each a self-contained East UI function
// ============================================================================

/**
 * The KPI rail's code: the week's four figures, each with its change on last week — four abreast where four of
 * 170px fit, else two and two, else one above another, so no row stands short beside an empty cell.
 */
const kpiRailUi = East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const kpis = $.let(Data.bind(studioKpis).read());
        return (
            <Box background="border.subtle"><Grid gap="1px" templateColumns="repeat(auto-fit, minmax(max(calc(25% - 1px), min(calc(50% - 1px), calc((683px - 100%) * 999)), min(100%, calc((341px - 100%) * 999))), 1fr))" items={kpis.map(($2, k) => Grid.Item(
                    <Box background="bg.surface"
                        padding={{ top: some("3"), right: some("4"), bottom: some("3"), left: some("4") }}>
                        <Stat label={k.label} value={k.value}
                            format={k.unit.match({
                                money: (_$3) => Format.Currency({ currency: "USD", compact: "short", maximumFractionDigits: 2n }),
                                count: (_$3) => Format.Number(),
                                price: (_$3) => Format.Currency({ currency: "USD", maximumFractionDigits: 0n }),
                                ratio: (_$3) => Format.Percent({ maximumFractionDigits: 0n }),
                            })}
                            baseline={
                                <MetricChip tone={k.change.greater(0.0).ifElse(
                                    _$3 => variant("positive", null),
                                    _$3 => k.change.less(0.0).ifElse(_$4 => variant("negative", null), _$4 => variant("neutral", null)),
                                )}>
                                    <Text>{k.change.greater(0.0).ifElse(
                                        _$3 => East.str`▲ ${East.print(k.change)}%`,
                                        _$3 => k.change.less(0.0).ifElse(
                                            _$4 => East.str`▼ ${East.print(k.change.negate())}%`,
                                            _$4 => "— flat",
                                        ),
                                    )}</Text>
                                </MetricChip>
                            } />
                    </Box>,
            ))} /></Box>
        );
    }}</Reactive>
));

/** The Revenue trend's code: revenue by day, as an area. */
const revenueTrendUi = East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const days = $.let(Data.bind(studioRevenueDaily).read());
        return (
            <Box height="168px" padding={{ top: some("4"), right: some("4"), bottom: some("3"), left: some("3") }}>
                <Chart height="fill" grid
                    layers={Chart.Area(days, { x: r => r.day, y: r => r.revenue }, { color: "brand.solid", fillOpacity: 0.08, curve: "linear" })}
                    x={{ format: Chart.format.date("MMM D") }}
                    y={{ format: Chart.format.compact() }} />
            </Box>
        );
    }}</Reactive>
));

/** The Breakdown bars' code: each region's share of this week's revenue, largest first. */
const breakdownBarsUi = East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const sales = $.let(Data.bind(studioSales).read());
        const total = $.let(sales.map(($2, r) => r.revenue).sum());
        const regions = $.let(sales
            .groupSum(($2, r) => r.region, ($2, r) => r.revenue)
            .toArray(($2, revenue, region) => ({ region, revenue })));
        return (
            <Box padding="4">
                <BarStrip data={regions} sort="desc" showValues={false}
                    item={r => ({
                        label: <Text>{r.region}</Text>,
                        value: r.revenue,
                        trailing: <Text>{East.str`${East.print(East.Float.roundHalf(r.revenue.divide(total).multiply(100.0)))}%`}</Text>,
                    })} />
            </Box>
        );
    }}</Reactive>
));

/** The Orders by week's code: orders placed each week. */
const ordersByWeekUi = East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const weeks = $.let(Data.bind(studioOrdersWeekly).read());
        return (
            <Box height="168px" padding={{ top: some("4"), right: some("4"), bottom: some("3"), left: some("3") }}>
                <Chart height="fill" grid layers={Chart.Column(weeks, { x: r => r.week, y: r => r.orders }, { color: "brand.solid" })} />
            </Box>
        );
    }}</Reactive>
));

/** The Visits sparkline's code: visits by day. */
const visitsSparklineUi = East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const visits = $.let(Data.bind(studioVisitsDaily).read());
        return (
            <Box padding="4">
                <Sparkline data={visits.map(($2, r) => r.visits)} type="area" width="100%" height="48px" />
            </Box>
        );
    }}</Reactive>
));

/** Today's assignments as a read-only table using the shared collection. */
const assignmentBoardUi = East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const areas = $.let(Data.bind(studioAreas).read().toDict((_$2, area) => area.id, (_$2, area) => area.name));
        const shifts = $.let(Data.bind(studioShifts).read().toDict((_$2, shift) => shift.id, (_$2, shift) => shift.name));
        const people = $.let(Data.bind(studioPeople).read().toDict((_$2, person) => person.id, (_$2, person) => person.name));
        const today = $.let(Data.bind(studioAssignmentsToday).read());
        return <Table data={today.map((_$2, row) => ({ person: people.get(row.person), area: areas.get(row.area), shift: shifts.get(row.shift) }))} columns={["person", "area", "shift"]} />;
    }}</Reactive>
));

/** The week's shifts as a read-only table; editable rostering belongs to e3-ui. */
const shiftRosterUi = East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const people = $.let(Data.bind(studioPeople).read().toDict((_$2, person) => person.id, (_$2, person) => person.name));
        const rota = $.let(Data.bind(studioRotaWeek).read());
        return <Table data={rota.map((_$2, row) => ({ person: people.get(row.person), day: row.day, hours: row.hours }))} columns={["person", "day", "hours"]} />;
    }}</Reactive>
));

export const kpiRail = Studio.component("kpi_rail", {
    name: "KPI rail", category: "Display", icon: "gauge-high", frame: "none",
    description: "Revenue, orders, average ticket and fill rate this week, each with its change on last week.",
    tags: ["kpi", "sales"],
}, kpiRailUi);

export const breakdownBars = Studio.component("breakdown_bars", {
    name: "Breakdown bars", category: "Display", icon: "chart-bar", span: 4n,
    description: "Each region's share of this week's revenue, largest first.",
    tags: ["sales"],
}, breakdownBarsUi);

export const revenueTrend = Studio.component("revenue_trend", {
    name: "Revenue trend", category: "Charts", icon: "chart-area", span: 8n,
    description: "Revenue by day, as an area.",
    tags: ["sales"],
}, revenueTrendUi);

export const ordersByWeek = Studio.component("orders_by_week", {
    name: "Orders by week", category: "Charts", icon: "chart-column", span: 6n,
    description: "Orders placed each week.",
    tags: ["orders"],
}, ordersByWeekUi);

export const visitsSparkline = Studio.component("visits_sparkline", {
    name: "Visits sparkline", category: "Charts", icon: "chart-line", span: 4n,
    description: "Visits by day, the last two weeks.",
    tags: ["traffic"],
}, visitsSparklineUi);

export const assignmentBoard = Studio.component("assignment_board", {
    name: "Assignment board", category: "Collections", icon: "border-all", span: 12n,
    description: "Today: who works where, by shift.",
    collections: ["People"],
}, assignmentBoardUi);

export const shiftRoster = Studio.component("shift_roster", {
    name: "Shift roster", category: "Collections", icon: "calendar-week", span: 12n,
    description: "This week: people, days and their assigned hours.",
    collections: ["People"],
}, shiftRosterUi);

// ============================================================================
// The pages — the one record the operators build
// ============================================================================

/**
 * The pages record: the Ops console's pages — the Overview live as v3, its
 * draft resizing the trend and adding the bars beside it — and its templates,
 * and the other projects' pages. Its indexes are each led by what an entry is,
 * so the pages and the templates are read apart: by its kind alone — how one
 * is found among its kind's by its key — by project, by tag — an entry filed
 * once under each tag it holds — and by title; and, for a readers' library,
 * the same led by whether a page is published too (#1894).
 */
export const studioPages = e3.record("studio_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: "Ops console", page: "Account detail" },
            draft: {
                title: "Account detail",
                cells: [
                    { key: "a-kpi", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("component", "kpi_rail") },
                    { key: "r2", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
                    { key: "a-orders", parent: some("r2"), width: variant("share", 66.67), height: variant("fixed", 240n), title: none, content: variant("component", "orders_by_week") },
                    { key: "a-bars", parent: some("r2"), width: variant("share", 33.33), height: variant("fixed", 240n), title: none, content: variant("component", "breakdown_bars") },
                    { key: "a-trend", parent: none, width: variant("share", 100.0), height: variant("fixed", 200n), title: none, content: variant("component", "revenue_trend") },
                ],
                filters: [],
            },
        },
        {
            key: { project: "Ops console", page: "Overview" },
            tags: ["operations", "weekly"],
            draft: {
                title: "Overview",
                cells: [
                    { key: "o-kpi", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("component", "kpi_rail") },
                    { key: "r2", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
                    { key: "o-trend", parent: some("r2"), width: variant("share", 66.67), height: variant("share", 100.0), title: none, content: variant("component", "revenue_trend") },
                    { key: "o-bars", parent: some("r2"), width: variant("share", 33.33), height: variant("share", 100.0), title: none, content: variant("component", "breakdown_bars") },
                    { key: "o-board", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("component", "assignment_board") },
                ],
                filters: [],
            },
            live: {
                version: 3n,
                page: {
                    title: "Overview",
                    cells: [
                        { key: "o-kpi", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("component", "kpi_rail") },
                        { key: "o-trend", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("component", "revenue_trend") },
                        { key: "o-board", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("component", "assignment_board") },
                    ],
                    filters: [],
                },
            },
        },
        {
            key: { project: "Ops console", page: "Regional rollup" },
            tags: ["sales"],
            draft: {
                title: "Regional rollup",
                cells: [
                    { key: "r-trend", parent: none, width: variant("share", 100.0), height: variant("fixed", 240n), title: none, content: variant("component", "revenue_trend") },
                    { key: "r2", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
                    { key: "r-bars", parent: some("r2"), width: variant("share", 50.0), height: variant("fixed", 200n), title: some("By region"), content: variant("component", "breakdown_bars") },
                    { key: "r-visits", parent: some("r2"), width: variant("share", 50.0), height: variant("fixed", 200n), title: none, content: variant("component", "visits_sparkline") },
                ],
                filters: [],
            },
            live: {
                version: 1n,
                page: {
                    title: "Regional rollup",
                    cells: [
                        { key: "r-trend", parent: none, width: variant("share", 100.0), height: variant("fixed", 240n), title: none, content: variant("component", "revenue_trend") },
                        { key: "r2", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
                        { key: "r-bars", parent: some("r2"), width: variant("share", 50.0), height: variant("fixed", 200n), title: some("By region"), content: variant("component", "breakdown_bars") },
                        { key: "r-visits", parent: some("r2"), width: variant("share", 50.0), height: variant("fixed", 200n), title: none, content: variant("component", "visits_sparkline") },
                    ],
                    filters: [],
                },
            },
        },
        {
            key: { project: "Ops console", page: "Weekly export" },
            tags: ["export", "weekly"],
            draft: {
                title: "Weekly export",
                cells: [
                    { key: "w-orders", parent: none, width: variant("share", 100.0), height: variant("fixed", 320n), title: none, content: variant("component", "orders_by_week") },
                    { key: "w-roster", parent: none, width: variant("share", 100.0), height: variant("fixed", 240n), title: none, content: variant("component", "shift_roster") },
                ],
                filters: [],
            },
            live: { version: 2n, page: { title: "Weekly export", cells: [], filters: [] } },
        },
        {
            key: { project: "Ops console", page: "Ops board" },
            template: {
                title: "Ops board",
                cells: [
                    { key: "r1", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
                    { key: "t-orders", parent: some("r1"), width: variant("share", 66.67), height: variant("fixed", 320n), title: none, content: variant("component", "orders_by_week") },
                    { key: "t-bars", parent: some("r1"), width: variant("share", 33.33), height: variant("fixed", 320n), title: none, content: variant("component", "breakdown_bars") },
                ],
                filters: [],
            },
        },
        {
            key: { project: "Ops console", page: "Report brief" },
            template: {
                title: "Report brief",
                cells: [
                    { key: "t-trend", parent: none, width: variant("share", 100.0), height: variant("fixed", 240n), title: none, content: variant("component", "revenue_trend") },
                    { key: "r2", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
                    { key: "t-orders", parent: some("r2"), width: variant("share", 50.0), height: variant("fixed", 200n), title: none, content: variant("component", "orders_by_week") },
                    { key: "t-visits", parent: some("r2"), width: variant("share", 50.0), height: variant("fixed", 200n), title: none, content: variant("component", "visits_sparkline") },
                ],
                filters: [],
            },
        },
        {
            key: { project: "Ops console", page: "Summary" },
            template: {
                title: "Summary",
                cells: [
                    { key: "t-kpi", parent: none, width: variant("share", 100.0), height: variant("fixed", 100n), title: none, content: variant("component", "kpi_rail") },
                    { key: "r2", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
                    { key: "t-trend", parent: some("r2"), width: variant("share", 66.67), height: variant("fixed", 240n), title: none, content: variant("component", "revenue_trend") },
                    { key: "t-bars", parent: some("r2"), width: variant("share", 33.33), height: variant("fixed", 240n), title: none, content: variant("component", "breakdown_bars") },
                ],
                filters: [],
            },
        },
        {
            key: { project: "Finance portal", page: "Ledger" },
            draft: {
                title: "Ledger",
                cells: [
                    { key: "l-trend", parent: none, width: variant("share", 100.0), height: variant("fixed", 240n), title: none, content: variant("component", "revenue_trend") },
                ],
                filters: [],
            },
        },
        {
            key: { project: "HR roster", page: "Rota" },
            draft: {
                title: "Rota",
                cells: [
                    { key: "h-roster", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("component", "shift_roster") },
                ],
                filters: [],
            },
            live: {
                version: 1n,
                page: {
                    title: "Rota",
                    cells: [
                        { key: "h-roster", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("component", "shift_roster") },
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
    // What a page lists and narrows the entries by, each led by what an entry is: a page or a template.
    indexes: (index) => ({
        pages_by_kind: index.on(["kind"]),
        pages_by_kind_project: index.on(["kind", "project"]),
        pages_by_kind_tag: index.on(["kind", "tags"]),
        pages_by_kind_title: index.on(["kind", "title"]),
        // What a readers' library lists and narrows the published pages by (#1894), each led by what an entry is and whether
        // it is published.
        pages_by_kind_published: index.on(["kind", "published"]),
        pages_by_kind_published_project: index.on(["kind", "published", "project"]),
        pages_by_kind_published_tag: index.on(["kind", "published", "tags"]),
        pages_by_kind_published_title: index.on(["kind", "published", "title"]),
    }),
    // A record an earlier release wrote is carried by these steps, in order: its entries given fields of their own, then
    // each saying whether it is published, then each chart holding its axes, then each page laid out in rows and columns
    // that nest. The record never listed a step before them.
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});


// ============================================================================
// The surfaces
// ============================================================================

export const studioBuilder = example({
    keywords: [
        "Studio", "Studio.Builder", "builder", "canvas", "palette", "inspector", "publish preview", "Preview", "Publish",
        "SnapGrid", "toolbar", "history", "Undo", "Save", "Save as template", "Record.bind", "patch", "e3.record",
        "mutation.patch", "Studio.component", "components", "pages", "Desktop", "Tablet",
        "Studio.value", "seed", "initial", "tags", "template", "index.on", "indexes", "kind", "project", "title",
    ],
    description: "The builder over the pages record — its pages and templates written with Studio.value (a page its `draft`, its `live` version and its `tags`; a template its `template`), its indexes led by what an entry is (`index.on([\"kind\"])`, `[\"kind\", \"project\"]`, `[\"kind\", \"tags\"]`, `[\"kind\", \"title\"]`): the Ops console's Overview on the canvas under one toolbar — its status, the zoom, the history item, Desktop · Tablet, Save as template, Preview and Publish — the palette of the seven components before it and the inspector after it; Preview and Publish open the publish preview in the canvas's place, its two changes since v3, and Exit returns; the page it shows is the surface's own state, given as `page` and changed in `onOpen` when the palette's Pages tab asks for another",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const components = $.let([kpiRail, breakdownBars, revenueTrend, ordersByWeek, visitsSparkline, assignmentBoard, shiftRoster]);
            const pages = $.let(Record.bind(studioPages));
            // The open page is the surface's — the project's first to begin with: the builder shows it, and the page library below opens another.
            const open = $.let(State.bind([Studio.Types.Key], "ex.studio.open", { project: "Ops console", page: "Account detail" }));
            const go = $.const(East.function([Studio.Types.Key], NullType, ($2, key) => { $2(open.write(key)); }));
            return (
                <Box height="760px">
                    <Studio.Builder pages={pages} components={components} project="Ops console" id="studio"
                        page={open.read()} onOpen={go} />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const studioBuilderMobile = example({
    keywords: ["Studio", "Studio.Builder", "builder", "mobile", "phone", "pane strip", "drawer", "palette", "inspector", "second row", "history"],
    description: "The same builder over the pages record in a phone's 390-wide frame: the toolbar over its second row — the history at 44px — the canvas the frame's whole width, and the palette and the inspector a strip of drawers along the bottom edge; given no `page`, it holds its own open page, the project's first to begin with",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const components = $.let([kpiRail, breakdownBars, revenueTrend, ordersByWeek, visitsSparkline, assignmentBoard, shiftRoster]);
            const pages = $.let(Record.bind(studioPages));
            return (
                <Box width="390px" maxWidth="100%" height="760px">
                    <Studio.Builder pages={pages} components={components} project="Ops console" id="studioMobile" />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

/**
 * A page's tiles each narrower, a share of its group's width 5 less — one a quarter wide or less, or fixed or its
 * content's width, as it was — and its groups as they were: what someone else's save changes (#1962).
 */
const tilesNarrower = East.function([Studio.Types.Page], Studio.Types.Page, (_$, page) => ({
    title: page.title,
    cells: page.cells.map((_$2, cell) => ({
        key: cell.key, parent: cell.parent,
        width: cell.content.hasTag("group").ifElse(
            () => cell.width,
            () => cell.width.match({
                share: (_$3, percent) => percent.greater(25.0).ifElse(
                    () => East.value(variant("share", percent.subtract(5.0)), SnapGrid.Types.Size),
                    () => cell.width,
                ),
            }, (_$3) => cell.width),
        ),
        height: cell.height, title: cell.title, content: cell.content,
    })),
    filters: page.filters,
}));

/** The pages the conflicts example edits, as the builder's start, in a record of their own so no other example's edits meet them. */
export const studioConflictPages = e3.record("studio_conflict_pages", Studio.Types.Pages, {
    initial: studioPages.default!,
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
        // Someone else's save: every page's tiles narrower in its draft, its templates as they were.
        elsewhere: mutation.reduce(East.function([Studio.Types.Pages], Studio.Types.Pages, ($, pages) => {
            const narrower = $.const(tilesNarrower);
            return pages.map((_$2, entry) => entry.kind.match({
                page: (_$3) => East.value({
                    kind: entry.kind, project: entry.project, title: entry.title, tags: entry.tags,
                    draft: narrower(entry.draft), live: entry.live, published: entry.published,
                }, Studio.Types.Entry),
                template: (_$3) => entry,
            }));
        })),
    }),
    // A record an earlier release wrote is carried by these steps, in order: its entries given fields of their own, then
    // each saying whether it is published, then each chart holding its axes, then each page laid out in rows and columns
    // that nest. The record never listed a step before them.
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

/**
 * Your edits meeting someone else's save, in one window: edit, then press
 * Someone else saves, which saves another person's change to the same pages —
 * every tile a share 5 narrower. A tile you made wider or narrower too is a
 * conflict, waiting for you to choose; a tile you moved or made taller
 * combines with theirs. Each press saves their change again.
 */
export const studioConflicts = example({
    keywords: ["Studio", "Studio.Builder", "conflict", "conflicts", "combine", "someone else", "Choose", "tile", "width", "share", "Record.bind", "mutate", "Button", "Save"],
    description: "Your edits meeting someone else's save, in one window — make a tile wider or narrower, then press Someone else saves, which saves another person's change to the same pages (every tile a share 5 narrower), so yours conflict and wait to be chosen; a tile you move or make taller combines with theirs",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const components = $.let([kpiRail, breakdownBars, revenueTrend, ordersByWeek, visitsSparkline, assignmentBoard, shiftRoster]);
            const pages = $.let(Record.bind(studioConflictPages, ["patch"]));
            const others = $.let(Record.bind(studioConflictPages, ["elsewhere"]));
            const theirs = $.const(East.function([], NullType, ($) => { $(others.mutate.elsewhere()); }));
            return (
                <VStack gap="3" align="stretch">
                    <HStack gap="3">
                        <Button variant="outline" onClick={theirs} loading={others.mutate.pending()}>Someone else saves</Button>
                        <Text color="fg.muted">Their change: every tile a share 5 narrower</Text>
                    </HStack>
                    <Box height="760px">
                        <Studio.Builder pages={pages} components={components} project="Ops console" id="conflicts" />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const studioLibrary = example({
    keywords: [
        "Studio", "Studio.Library", "page library", "pages", "templates", "cards", "grid", "wireframe", "new page", "project", "tags",
        "Slice.bindRecords", "Data.bindPaged", "scope", "kind", "indexes", "rail", "Record.bind", "patch", "e3.record", "onOpen", "page",
        "State.bind", "navigate", "Open in builder", "Library",
    ],
    description: "The page library over the same record: one toolbar — Pages · Templates, the rail over the view shown (Name, Project, Tag) and \"+ New page\" — over a responsive grid of cards, read a window at a time through the record's indexes and never whole: a page's card is a wireframe of its layout, its title, what it places, its tags, and its project and how many components it places, with \"Open in builder →\", which tells the surface in `onOpen`; a template's card starts a new page from it. A new page takes a name, its project and its tags, is one patch commit, and is then told to the surface. The surface holds the open page, which the builder above — a surface of its own — shows; this example says what it was asked to open",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const components = $.let([kpiRail, breakdownBars, revenueTrend, ordersByWeek, visitsSparkline, assignmentBoard, shiftRoster]);
            // The record bound to write a new page, and its rows paged through its indexes: the library never reads it whole.
            const pages = $.let(Record.bind(studioPages));
            const rows = $.let(Data.bindPaged(studioPages, { indexes: ["pages_by_kind", "pages_by_kind_project", "pages_by_kind_tag", "pages_by_kind_title"] }));
            // One rail over the pages and the templates, each source scoped to its kind of entry.
            const slice = $.let(Slice.bindRecords("ex.studio.library", {
                rows: {
                    source: rows, label: "Pages", scope: { kind: ["page"] }, search: ["title", "project", "tags"],
                    fields: { title: { label: "Name" }, project: { label: "Project" }, tags: { label: "Tag" } },
                },
                templates: { source: rows, label: "Templates", scope: { kind: ["template"] }, search: ["title"], fields: { title: { label: "Name" } } },
            }));
            // The open page is the surface's: the builder above shows it. A host with routes navigates here instead.
            const open = $.let(State.bind([Studio.Types.Key], "ex.studio.open", { project: "Ops console", page: "Account detail" }));
            const go = $.const(East.function([Studio.Types.Key], NullType, ($2, key) => { $2(open.write(key)); }));
            const asked = $.let(East.str`Open in the builder: ${open.read().page}, in ${open.read().project}`);
            return (
                <VStack gap="2" align="stretch">
                    <Text color="fg.muted">{asked}</Text>
                    <Box height="720px">
                        <Studio.Library pages={pages} components={components} project="Ops console" slice={{ slice }} page={open.read()} onOpen={go} />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

/**
 * The pages a page library reads and edits in place (#1890), as the page
 * library's start, in a record of their own so no other example's edits — a
 * page deleted, published or copied here — meet them. Its indexes are the
 * pages record's: led by what an entry is for an author's library, and by
 * whether a page is published too for a readers'.
 */
export const studioPlacePages = e3.record("studio_place_pages", Studio.Types.Pages, {
    initial: studioPages.default!,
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
    // A record an earlier release wrote is carried by these steps, in order: its entries given fields of their own, then
    // each saying whether it is published, then each chart holding its axes, then each page laid out in rows and columns
    // that nest. The record never listed a step before them.
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

export const studioLibraryInPlace = example({
    keywords: [
        "Studio", "Studio.Library", "page library", "inPlace", "in place", "one frame", "Back to library", "Open", "View", "Edit", "builder",
        "Duplicate", "Save as template", "Delete", "More", "status", "Live", "Draft", "shows", "onShow", "Studio.Types.Shows", "breadcrumb", "route",
        "deep link", "Slice.bindRecords", "Data.bindPaged", "Record.bind", "read by key", "pages", "templates", "cards",
    ],
    description: "The page library in place, for authors: one frame takes turns showing the cards, a page and the builder. A card's press opens its page to read — its published version, under a toolbar that leads with Back to library — and Edit, the pen at the card's foot or the View · Edit switch, shows the same page in the builder there; a page never published opens in the builder, as a new page and a copy do once made. More, on a card and in both views, duplicates a page, saves it as a template, and deletes it after asking in a popover. An author's card says where its page stands: Live, Live · edited or Draft. The record is bound to write (`pages`) and paged through its indexes (`slice`): the library never reads it whole, and the page it shows is one entry read by key. `inPlace.edit: true` turns on the builder in place. What the frame shows is the surface's here (`shows`, `onShow`, a `Studio.Types.Shows`), which draws its breadcrumb from it — the frame draws no title — as a host with routes holds it in its route",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const components = $.let([kpiRail, breakdownBars, revenueTrend, ordersByWeek, visitsSparkline, assignmentBoard, shiftRoster]);
            // The record bound to write, and its rows paged through its indexes: the library never reads it whole.
            const pages = $.let(Record.bind(studioPlacePages));
            const rows = $.let(Data.bindPaged(studioPlacePages, { indexes: ["pages_by_kind", "pages_by_kind_project", "pages_by_kind_tag", "pages_by_kind_title"] }));
            const slice = $.let(Slice.bindRecords("ex.studio.place", {
                rows: {
                    source: rows, label: "Pages", scope: { kind: ["page"] }, search: ["title", "project", "tags"],
                    fields: { title: { label: "Name" }, project: { label: "Project" }, tags: { label: "Tag" } },
                },
                templates: { source: rows, label: "Templates", scope: { kind: ["template"] }, search: ["title"], fields: { title: { label: "Name" } } },
            }));
            // What the frame shows is the surface's, which draws its breadcrumb from it. A host with routes holds it in its route.
            const shows = $.let(State.bind([Studio.Types.Shows], "ex.studio.place.shows", variant("library", null)));
            const go = $.const(East.function([Studio.Types.Shows], NullType, ($2, next) => { $2(shows.write(next)); }));
            const crumb = $.let(shows.read().match({
                library: (_$2) => East.value("Library"),
                page: (_$2, key) => East.str`Library / ${key.page}`,
                edit: (_$2, key) => East.str`Library / ${key.page} / Edit`,
            }));
            return (
                <VStack gap="2" align="stretch">
                    <Text color="fg.muted">{crumb}</Text>
                    <Box height="760px">
                        <Studio.Library pages={pages} components={components} project="Ops console" slice={{ slice }}
                            inPlace={{ edit: true }}
                            shows={shows.read()} onShow={go} />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const studioLibraryReaders = example({
    keywords: [
        "Studio", "Studio.Library", "page library", "readers", "read only", "published", "inPlace", "in place", "Open", "Back to library",
        "scope", "kind", "published pages", "indexes", "Slice.bindRecords", "Data.bindPaged", "no pages", "viewer",
    ],
    description: "The page library for readers: given no `pages`, nothing writes — no Templates, New page, Edit or More, and no status on a card — and its one source lists the published pages alone, scoped by what an entry is and whether it is published (`scope: { kind: [\"page\"], published: [true] }`) through indexes led by both. A card's press opens its page in the library's own frame, under Back to library alone; the library holds what its frame shows itself, kept for a reload",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const components = $.let([kpiRail, breakdownBars, revenueTrend, ordersByWeek, visitsSparkline, assignmentBoard, shiftRoster]);
            // The published pages, paged through the indexes led by what an entry is and whether it is published.
            const rows = $.let(Data.bindPaged(studioPlacePages, {
                indexes: ["pages_by_kind_published", "pages_by_kind_published_project", "pages_by_kind_published_tag", "pages_by_kind_published_title"],
            }));
            const slice = $.let(Slice.bindRecords("ex.studio.readers", {
                rows: {
                    source: rows, label: "Pages", scope: { kind: ["page"], published: [true] }, search: ["title", "project", "tags"],
                    fields: { title: { label: "Name" }, project: { label: "Project" }, tags: { label: "Tag" } },
                },
            }));
            return (
                <Box height="720px">
                    <Studio.Library components={components} project="Ops console" slice={{ slice }} inPlace={{}} />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// Content — a text block, and visuals over the sources the surface lists (#1669)
// ============================================================================

/** This week's revenue by region, as columns split by channel. */
const revenueByRegion = Studio.visual.of("sales", Studio.visual.column({
    x: Studio.visual.group("region"),
    values: [Studio.visual.sum("revenue", { label: "Revenue" })],
    split: "channel",
    stack: "stacked",
}));

/** The regions by revenue, largest first, each with a bar. */
const topRegions = Studio.visual.of("sales", Studio.visual.list({
    item: Studio.visual.group("region", { sort: "high", top: 5n }),
    values: [Studio.visual.sum("revenue")],
    bar: true,
}));

/** This week's refunds by why the items came back, the largest first. */
const refundsByReason = Studio.visual.of("returns", Studio.visual.bar({
    x: Studio.visual.group("reason", { sort: "high" }),
    values: [Studio.visual.sum("refunded")],
}));

/** How many items came back this week. */
const itemsReturned = Studio.visual.of("returns", Studio.visual.kpi({
    value: Studio.visual.sum("items", { label: "Items returned" }),
}));

/**
 * The pages of a project whose placements hold content: a text block, two
 * visuals over the sales, a developer's component, and two visuals over the
 * returns — so a filter's editor asks which dataset it is on. Its migration
 * steps carry a workspace's pages from the types earlier releases stored them
 * as: `cell_content`, for pages stored before a placement held content — each
 * component key becomes `component(key)` — then `entry_fields`, for entries
 * stored before one held what it is, its project, its title and its tags, then
 * `entry_published`, for entries stored before one said whether it is
 * published, then `chart_axes`, for charts stored before one held its axes,
 * then `entry_layout`, for pages stored in rows of 12 columns before a page
 * laid its tiles out in rows and columns that nest. A workspace deployed fresh
 * counts all five applied.
 */
export const studioContentPages = e3.record("studio_content_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: "Sales desk", page: "This week" },
            draft: {
                title: "This week",
                cells: [
                    { key: "s-note", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none,
                        content: Studio.visual.text("Figures are to last night's close.\n\nRevenue is in US dollars, before returns.", "About these numbers") },
                    { key: "r2", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
                    { key: "s-revenue", parent: some("r2"), width: variant("share", 66.67), height: variant("fixed", 240n), title: some("Revenue by region"), content: revenueByRegion },
                    { key: "s-top", parent: some("r2"), width: variant("share", 33.33), height: variant("fixed", 240n), title: none, content: topRegions },
                    { key: "s-kpi", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: Studio.visual.component("kpi_rail") },
                    { key: "r4", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
                    { key: "s-reasons", parent: some("r4"), width: variant("share", 66.67), height: variant("fixed", 220n), title: some("Refunds by reason"), content: refundsByReason },
                    { key: "s-returned", parent: some("r4"), width: variant("share", 33.33), height: variant("share", 100.0), title: none, content: itemsReturned },
                ],
                filters: [],
            },
        },
    ]),
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
    }),
    // Pages an earlier release stored are carried by these steps, in order.
    migrations: (migration) => [
        migration.rows("cell_content", Studio.migrations.cellContent),
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

export const studioContent = example({
    keywords: [
        "Studio", "Studio.source", "sources", "source", "fields", "Studio.visual", "visual", "KPI", "chart", "column", "list", "table",
        "text block", "text", "content", "Studio.Types.Content", "Studio.value", "Studio.migrations", "cellContent", "entryFields",
        "migration.rows", "migrations", "Data.bind", "Studio.Builder", "e3.record", "two sources", "datasets", "starting filters", "filter",
    ],
    description: "A page whose placements hold content: a text block, visuals over the two sources the surface lists — over the sales, revenue by region as stacked columns and the top regions as a list; over the returns, refunds by reason as bars and the items returned as a KPI — and a developer's component. The surface lists its sources with Studio.source — a bound handle, a name, an icon and its fields' labels and formats — and a filter is on one of the sources the page's visuals read: here two, so a new starting filter's editor asks which, and the rail names each source once before its chips. The page is written with Studio.value and its content built with Studio.visual, and its pages record declares the steps that carry pages an earlier release stored, in order: Studio.migrations.cellContent, for pages stored before a placement held content, then Studio.migrations.entryFields, for entries stored before one held what it is, its project, its title and its tags",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const components = $.let([kpiRail]);
            const pages = $.let(Record.bind(studioContentPages));
            const sales = $.let(Data.bind(studioSales));
            const returns = $.let(Data.bind(studioReturns));
            return (
                <Box height="760px">
                    <Studio.Builder pages={pages} components={components} project="Sales desk" id="studioContent"
                        sources={{
                            sales: Studio.source(sales, {
                                name: "Sales", icon: "receipt", description: "One row per region per channel",
                                fields: {
                                    region: { label: "Region" },
                                    channel: { label: "Channel" },
                                    revenue: { label: "Revenue", format: { currency: { code: "USD" } } },
                                },
                            }),
                            returns: Studio.source(returns, {
                                name: "Returns", icon: "rotate-left", description: "One row per region, channel and reason",
                                fields: {
                                    region: { label: "Region" },
                                    channel: { label: "Channel" },
                                    reason: { label: "Reason" },
                                    items: { label: "Items" },
                                    refunded: { label: "Refunded", format: { currency: { code: "USD" } } },
                                },
                            }),
                        }} />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// Visuals — every form a visual draws, from its answer (#1671)
// ============================================================================

/** One order: when it was placed, its region, category and customer, its revenue and units, and its margin — none where none was recorded. */
const OrderType = StructType({
    ordered_at: DateTimeType, region: StringType, category: StringType, customer: StringType, revenue: FloatType, units: IntegerType, margin: OptionType(FloatType),
});

/** One part of an order, drawn from its number: the number through the part's own stride, modulo a prime — so no two parts move in step. */
const drawPart = East.function([IntegerType, IntegerType], IntegerType, (_$, n, stride) => n.multiply(stride).add(stride.remainder(9_973n)).remainder(1_000_003n));

/**
 * A trade supplier's orders over two years, made from each order's number
 * alone — the same rows every time, varied as real ones are:
 *
 * - placed on a working day from 1 October 2024 to 30 September 2026, spread
 *   a couple of days either way, so no two weeks are alike;
 * - for one of fourteen customers, each as often as it buys, each in its own
 *   region — New South Wales sells the most, South Australia the least — and
 *   of one of three categories: Tools the most, then Electrical, then Garden;
 * - its units following its category's season — the garden's spring, the end
 *   of the financial year in June, the trades' summer break — and its prices
 *   rising about a tenth a year;
 * - its margin its category's, give or take, with one order in about a
 *   hundred recording none.
 */
const generateOrders = East.function([IntegerType], ArrayType(OrderType), ($, count) => {
    const draw = $.const(drawPart);
    // The Monday before the first working day, Tuesday 1 October 2024, and the working days from it to Wednesday 30 September 2026.
    const monday = $.const(new Date("2024-09-30T00:00:00Z"), DateTimeType);
    const workdays = $.const(522n);
    // The customers, each in its region, and how often each buys: of forty orders, Harbour five, Northwind four, …
    const customers = $.const(["Harbour", "Northwind", "Ironbark", "Bluewater", "Summit", "Redgum", "Kestrel", "Coastline", "Tallowood", "Saltbush", "Granite Peak", "Banksia", "Acme", "Mallee"]);
    const regions = $.const(["NSW", "NSW", "NSW", "NSW", "VIC", "VIC", "VIC", "QLD", "QLD", "QLD", "WA", "WA", "SA", "SA"]);
    const buyers = $.const([0n, 0n, 0n, 0n, 0n, 1n, 1n, 1n, 1n, 2n, 2n, 3n, 4n, 4n, 4n, 4n, 5n, 5n, 5n, 6n, 6n, 6n, 7n, 7n, 7n, 7n, 8n, 8n, 9n, 9n, 10n, 10n, 10n, 10n, 11n, 11n, 12n, 12n, 12n, 13n]);
    // The categories, how often each sells — of twenty orders, Tools nine, Electrical seven, Garden four — a unit's price and the margin of each.
    const categories = $.const(["Tools", "Electrical", "Garden"]);
    const sold = $.const([0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 1n, 1n, 1n, 1n, 1n, 1n, 1n, 2n, 2n, 2n, 2n]);
    const prices = $.const([11.8, 10.9, 8.7]);
    const margins = $.const([0.22, 0.16, 0.19]);
    // Each category's season, January to December: the trades slow over summer and busy before the financial year ends in June; the garden's spring.
    const seasons = $.const([
        [0.8, 0.95, 1.05, 1.0, 1.05, 1.3, 0.95, 1.0, 1.05, 1.05, 1.1, 0.75],
        [0.8, 0.95, 1.0, 1.0, 1.05, 1.25, 1.0, 1.0, 1.0, 1.05, 1.1, 0.8],
        [0.9, 0.85, 0.95, 0.85, 0.7, 0.6, 0.6, 0.85, 1.35, 1.45, 1.4, 1.05],
    ]);
    return East.Array.generate(count, OrderType, ($2, i) => {
        // Its working day: spread evenly over the two years, then a couple either way.
        const spread = $2.let(i.multiply(workdays).divide(count).add(draw(i, 390_383n).remainder(5n)).subtract(1n));
        const day = $2.let(spread.less(1n).ifElse(() => 1n, () => spread.greater(workdays).ifElse(() => workdays, () => spread)));
        const at = $2.let(monday.addDays(day.divide(5n).multiply(7n).add(day.remainder(5n))));
        const buyer = $2.let(buyers.get(draw(i, 479_909n).remainder(40n)));
        const category = $2.let(sold.get(draw(i, 350_377n).remainder(20n)));
        const season = $2.let(seasons.get(category).get(at.getMonth().subtract(1n)));
        const units = $2.let(East.Float.roundHalf(draw(i, 611_953n).remainder(150n).add(8n).toFloat().multiply(season)));
        // Prices about a tenth higher a year on, each order give or take eight in a hundred.
        const growth = $2.let(day.toFloat().divide(261.0).multiply(0.1).add(1.0));
        const noise = $2.let(draw(i, 104_729n).remainder(17n).toFloat().divide(100.0).add(0.92));
        const revenue = $2.let(East.Float.roundHalf(units.toFloat().multiply(prices.get(category)).multiply(noise).multiply(growth).multiply(100.0)).toFloat().divide(100.0));
        const margin = $2.let(East.Float.roundHalf(margins.get(category).add(draw(i, 746_773n).remainder(11n).subtract(5n).toFloat().divide(100.0)).multiply(100.0)).toFloat().divide(100.0));
        return {
            ordered_at: at,
            region: regions.get(buyer),
            category: categories.get(category),
            customer: customers.get(buyer),
            revenue,
            units,
            margin: draw(i, 821_641n).remainder(97n).equal(0n).ifElse(() => East.value(none, OptionType(FloatType)), () => some(margin)),
        };
    });
});

/** The supplier's orders, two years of them: each one's date, region, category, customer, revenue, units and margin. */
export const studioOrders = e3.input("studio_orders", ArrayType(OrderType), variant("value", East.compile(generateOrders, [])(2_920n)));

const vis = Studio.visual;

/** The orders' fields, as every page over them lists them: each one's label, and how a number of it prints. */
export const orderFields = {
    ordered_at: { label: "Ordered" },
    region: { label: "Region" },
    category: { label: "Category" },
    customer: { label: "Customer" },
    revenue: { label: "Revenue", format: { currency: { code: "AUD" } } },
    units: { label: "Units" },
    margin: { label: "Margin", format: "percent" },
} as const;

/**
 * The Visuals page's placements: the quarter's revenue against its goal and
 * a year ago, and its orders against the quarter before, and a donut; the
 * series charts, the combo and the scatter; the list; the summary and the
 * pivot; and the records.
 */
const visualCells = [
    { key: "r1", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
    { key: "v-revenue", parent: some("r1"), width: variant("share", 33.33), height: variant("share", 100.0), title: none, content: vis.of("orders", vis.kpi({
        value: vis.sum("revenue", { goal: 400000 }), compare: vis.sum("revenue", { period: "year_ago" }), trend: "ordered_at",
    })) },
    { key: "v-orders", parent: some("r1"), width: variant("share", 33.33), height: variant("share", 100.0), title: none, content: vis.of("orders", vis.kpi({
        value: vis.count(), compare: vis.count({ period: "previous" }), trend: "ordered_at",
    })) },
    { key: "v-share", parent: some("r1"), width: variant("share", 33.33), height: variant("fixed", 240n), title: none, content: vis.of("orders", vis.pie({ slice: vis.group("category"), value: vis.sum("revenue"), donut: true })) },
    { key: "r2", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
    { key: "v-months", parent: some("r2"), width: variant("share", 50.0), height: variant("fixed", 240n), title: none, content: vis.of("orders", vis.column({ x: vis.group("ordered_at", { bucket: "month" }), values: [vis.sum("revenue")], split: "region", stack: "stacked" })) },
    { key: "v-customers", parent: some("r2"), width: variant("share", 50.0), height: variant("fixed", 240n), title: none, content: vis.of("orders", vis.bar({ x: vis.group("customer", { sort: "high", top: 4n }), values: [vis.sum("revenue")] })) },
    { key: "r3", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
    { key: "v-units", parent: some("r3"), width: variant("share", 33.33), height: variant("fixed", 220n), title: none, content: vis.of("orders", vis.line({ x: vis.group("ordered_at", { bucket: "week" }), values: [vis.sum("units")] })) },
    { key: "v-trend", parent: some("r3"), width: variant("share", 33.33), height: variant("fixed", 220n), title: none, content: vis.of("orders", vis.area({ x: vis.group("ordered_at", { bucket: "month" }), values: [vis.sum("revenue", { goal: 130000 })] })) },
    { key: "v-scatter", parent: some("r3"), width: variant("share", 33.33), height: variant("fixed", 220n), title: none, content: vis.of("orders", vis.scatter({ point: "customer", x: vis.sum("units"), y: vis.sum("revenue"), split: "region" })) },
    { key: "r4", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
    { key: "v-combo", parent: some("r4"), width: variant("share", 50.0), height: variant("fixed", 240n), title: none, content: vis.of("orders", vis.combo({
        x: vis.group("region"), columns: [vis.left(vis.sum("revenue"))], lines: [vis.right(vis.mean("margin"))],
    })) },
    { key: "v-list", parent: some("r4"), width: variant("share", 50.0), height: variant("fixed", 240n), title: none, content: vis.of("orders", vis.list({ item: vis.group("customer", { sort: "high" }), caption: "region", values: [vis.sum("revenue"), vis.count()], bar: true })) },
    { key: "r5", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
    { key: "v-summary", parent: some("r5"), width: variant("share", 50.0), height: variant("fixed", 300n), title: none, content: vis.of("orders", vis.summary({
        rows: [vis.group("region", { sort: "high" }), vis.group("category")],
        values: [vis.sum("revenue"), vis.ratio("revenue", "units", { goal: 13.5 })], total: true,
    })) },
    { key: "v-pivot", parent: some("r5"), width: variant("share", 50.0), height: variant("fixed", 300n), title: none, content: vis.of("orders", vis.pivot({
        rows: vis.group("region"), columns: vis.group("ordered_at", { bucket: "month" }), value: vis.count(), heat: true,
    })) },
    { key: "v-records", parent: none, width: variant("share", 100.0), height: variant("fixed", 320n), title: none, content: vis.of("orders", vis.records({ columns: ["ordered_at", "customer", "region", "revenue", "units", "margin"], sort: "ordered_at", descending: true })) },
];

/**
 * Where every reader of the Visuals page starts: the latest quarter, July to
 * September 2026 — the page's window on the orders' dates, which a value over
 * another period moves.
 */
const latestQuarter = parseJq(`.ordered_at >= "2026-07-01" and .ordered_at < "2026-10-01"`).program;
if (latestQuarter.type === "none") throw new Error("The latest quarter's condition does not parse");
const visualFilters = [{ key: "f-quarter", source: "orders", where: latestQuarter.value }];

/** The pages of the visuals' project: one page, Visuals, live as it was drafted, its readers starting in the latest quarter. */
export const studioVisualPages = e3.record("studio_visual_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: "Sales desk", page: "Visuals" },
            draft: { title: "Visuals", cells: visualCells, filters: visualFilters },
            live: { version: 1n, page: { title: "Visuals", cells: visualCells, filters: visualFilters } },
        },
    ]),
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
    }),
    // A record an earlier release wrote is carried by these steps, in order: its entries given fields of their own, then
    // each saying whether it is published, then each chart holding its axes, then each page laid out in rows and columns
    // that nest. The record never listed a step before them.
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

export const studioVisuals = example({
    keywords: [
        "Studio", "Studio.Page", "Studio.visual", "visual", "KPI", "goal", "trend", "chart", "column", "bar", "line", "area", "combo", "scatter",
        "pie", "donut", "list", "ranking bar", "table", "records", "summary", "total", "pivot", "heat", "Studio.source", "Data.bind",
    ],
    description: "Every form a visual draws, on a published page over two years of orders, every reader starting in the latest quarter — the page's starting filter on the orders' dates, its window: the quarter's revenue as a KPI with its goal, its change on a year ago (`period: \"year_ago\"`) and its trend, and its orders' count against the quarter before (`period: \"previous\"`); a donut of revenue by category; columns stacked by region, the top customers' bars, a line, an area and a scatter; a combo of revenue against margin on its right axis; the customers as a list with ranking bars; a summary of regions over categories with its total row and a goal its cells are marked against; a pivot of orders by region and month on the heat ramp; and the latest orders, a page at a time",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const pages = $.let(Data.bind(studioVisualPages));
            const orders = $.let(Data.bind(studioOrders));
            return (
                <Studio.Page pages={pages.read()} components={[]} page={{ project: "Sales desk", page: "Visuals" }}
                    sources={{
                        orders: Studio.source(orders, {
                            name: "Orders", icon: "receipt", description: "One row per order",
                            fields: orderFields,
                            range: "ordered_at",
                        }),
                    }} />
            );
        }}</Reactive>
    )),
    inputs: [],
});

/** The Chart options page's placements: a pie whose legend names its slices alone, a donut with no legend, stacked columns with their legend hidden, and a summary whose average order and margin are each printed as its field's format says and in a format of its own. */
const chartOptionCells = [
    { key: "r1", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
    { key: "c-names", parent: some("r1"), width: variant("share", 33.33), height: variant("fixed", 240n), title: none, content: vis.of("orders", vis.pie({ slice: vis.group("category"), value: vis.sum("revenue"), legend: "names" })) },
    { key: "c-alone", parent: some("r1"), width: variant("share", 33.33), height: variant("fixed", 240n), title: none, content: vis.of("orders", vis.pie({ slice: vis.group("region"), value: vis.sum("revenue"), donut: true, legend: "hidden" })) },
    { key: "c-columns", parent: some("r1"), width: variant("share", 33.33), height: variant("fixed", 240n), title: none, content: vis.of("orders", vis.column({ x: vis.group("ordered_at", { bucket: "month" }), values: [vis.sum("revenue")], split: "region", stack: "stacked", legend: "hidden" })) },
    { key: "c-formats", parent: none, width: variant("share", 100.0), height: variant("fixed", 260n), title: none, content: vis.of("orders", vis.summary({
        rows: [vis.group("region", { sort: "high" })],
        values: [
            vis.mean("revenue", { label: "Average order" }), vis.mean("revenue", { label: "Average order, as a number", format: "number" }),
            vis.mean("margin"), vis.mean("margin", { label: "Margin, as a number", format: "number" }),
        ],
    })) },
];

/** The pages of the chart options' project: one page, Chart options, live as it was drafted. */
export const studioChartOptionPages = e3.record("studio_chart_option_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: "Sales desk", page: "Chart options" },
            draft: { title: "Chart options", cells: chartOptionCells, filters: [] },
            live: { version: 1n, page: { title: "Chart options", cells: chartOptionCells, filters: [] } },
        },
    ]),
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
    }),
    // A record an earlier release wrote is carried by these steps, in order: its entries given fields of their own, then
    // each saying whether it is published, then each chart holding its axes, then each page laid out in rows and columns
    // that nest. The record never listed a step before them.
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

export const studioChartOptions = example({
    keywords: [
        "Studio", "Studio.Page", "Studio.visual", "visual", "chart", "options", "legend", "hidden", "names", "values", "no legend", "pie", "donut", "column",
        "format", "value format", "number", "percent", "currency", "summary", "Studio.source", "Data.bind",
    ],
    description: "The options a chart and a value take, on a published page over two years of orders: a pie whose legend names its slices alone (`legend: \"names\"`), a donut with no legend (`\"hidden\"`) — a pie's legend shows each slice's value and share unless it says otherwise — stacked columns with their legend hidden (a chart draws its legend where it names more than one series, `\"auto\"`, or never, `\"hidden\"`), and a summary whose average order and margin are each printed as its field's format says — a currency, a percentage — beside the same value as a plain number (`format: \"number\"`) — a value's `format` (`\"number\"`, `\"percent\"`, `{ currency: { code: \"AUD\" } }`) takes the place of its field's wherever its numbers are printed",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const pages = $.let(Data.bind(studioChartOptionPages));
            const orders = $.let(Data.bind(studioOrders));
            return (
                <Studio.Page pages={pages.read()} components={[]} page={{ project: "Sales desk", page: "Chart options" }}
                    sources={{
                        orders: Studio.source(orders, {
                            name: "Orders", icon: "receipt", description: "One row per order",
                            fields: orderFields,
                        }),
                    }} />
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// Clicks — a visual's click selects, filters or opens; a visual follows another (#1673)
// ============================================================================

/** The customers list a click selects in: what the Customers page's other visuals follow. */
const followCustomers = { leader: "k-customers", from: "customer", to: "customer" } as const;

/**
 * The Customers page's placements: a list of customers, whose click selects;
 * revenue by month, which follows it and shows every customer until one is
 * picked; the mean margin, which follows it and asks for a pick; a donut of
 * revenue by category, whose click filters the page; and the regions' bars,
 * whose click opens the Region orders page.
 */
const customerCells = [
    { key: "r1", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
    { key: "k-customers", parent: some("r1"), width: variant("share", 33.33), height: variant("fixed", 300n), title: none, content: vis.of("orders", vis.list({ item: vis.group("customer", { sort: "high" }), values: [vis.sum("revenue"), vis.count()], bar: true })) },
    { key: "k-months", parent: some("r1"), width: variant("share", 66.67), height: variant("fixed", 300n), title: none, content: vis.of("orders", vis.column({ x: vis.group("ordered_at", { bucket: "month" }), values: [vis.sum("revenue")] }), {
        follow: { ...followCustomers, empty: variant("all", null) },
    }) },
    { key: "r2", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
    { key: "k-margin", parent: some("r2"), width: variant("share", 33.33), height: variant("fixed", 240n), title: none, content: vis.of("orders", vis.kpi({ value: vis.mean("margin") }), {
        follow: { ...followCustomers, empty: variant("prompt", null) },
    }) },
    { key: "k-category", parent: some("r2"), width: variant("share", 33.33), height: variant("fixed", 240n), title: none, content: vis.of("orders", vis.pie({ slice: vis.group("category"), value: vis.sum("revenue"), donut: true }), {
        click: variant("filter", null),
    }) },
    { key: "k-regions", parent: some("r2"), width: variant("share", 33.33), height: variant("fixed", 240n), title: none, content: vis.of("orders", vis.bar({ x: vis.group("region", { sort: "high" }), values: [vis.sum("revenue")] }), {
        click: variant("open", { project: "Sales desk", page: "Region orders" }),
    }) },
];

/** The Region orders page's placements: the orders' revenue and count, and the orders themselves — narrowed to the region whose bar opened it. */
const regionCells = [
    { key: "r1", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
    { key: "g-revenue", parent: some("r1"), width: variant("share", 50.0), height: variant("share", 100.0), title: none, content: vis.of("orders", vis.kpi({ value: vis.sum("revenue") })) },
    { key: "g-orders", parent: some("r1"), width: variant("share", 50.0), height: variant("share", 100.0), title: none, content: vis.of("orders", vis.kpi({ value: vis.count() })) },
    { key: "g-records", parent: none, width: variant("share", 100.0), height: variant("fixed", 320n), title: none, content: vis.of("orders", vis.records({ columns: ["ordered_at", "customer", "region", "category", "revenue"], sort: "ordered_at", descending: true })) },
];

/** The pages of the clicks' project: Customers, and Region orders, each live as it was drafted. */
export const studioClickPages = e3.record("studio_click_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: "Sales desk", page: "Customers" },
            draft: { title: "Customers", cells: customerCells, filters: [] },
            live: { version: 1n, page: { title: "Customers", cells: customerCells, filters: [] } },
        },
        {
            key: { project: "Sales desk", page: "Region orders" },
            draft: { title: "Region orders", cells: regionCells, filters: [] },
            live: { version: 1n, page: { title: "Region orders", cells: regionCells, filters: [] } },
        },
    ]),
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
    }),
    // A record an earlier release wrote is carried by these steps, in order: its entries given fields of their own, then
    // each saying whether it is published, then each chart holding its axes, then each page laid out in rows and columns
    // that nest. The record never listed a step before them.
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

export const studioClicks = example({
    keywords: [
        "Studio", "Studio.Page", "Studio.visual", "visual", "click", "select", "selection", "filter", "open", "onOpen", "follow", "follower", "leader",
        "linked visuals", "master detail", "drill through", "page filters", "filter chip", "State.bind", "navigate", "Studio.source", "Data.bind",
    ],
    description: "What a click on a visual does, on a published page over two years of orders: a list of customers whose click selects (a list's and a table's click, unless it says otherwise) — ⌘-click adds, Esc or a click on the selection again clears; revenue by month follows it (`follow: { leader, from, to, empty: \"all\" }`), showing every customer until one is picked, its eyebrow then saying whom; the mean margin follows it too and asks for a pick first (`empty: \"prompt\"`); a donut whose click filters the page (`click: \"filter\"`, a chart's and a KPI's unless it says otherwise) — the slice joins the page's filters as a chip over the grid, which every visual of the source reads; and the regions' bars, whose click opens the Region orders page (`click: { open: key }`) narrowed to that region: the page's `onOpen` is told its key, and the surface, which holds the open page in a State, shows it — its filter chip the reader's to clear",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const pages = $.let(Data.bind(studioClickPages));
            const orders = $.let(Data.bind(studioOrders));
            // The open page is the surface's: a click that opens a page writes it. A host with routes navigates here instead.
            const open = $.let(State.bind([Studio.Types.Key], "ex.studio.clicks.open", { project: "Sales desk", page: "Customers" }));
            const go = $.const(East.function([Studio.Types.Key], NullType, ($2, key) => { $2(open.write(key)); }));
            return (
                <Studio.Page pages={pages.read()} components={[]} page={open.read()} onOpen={go}
                    sources={{
                        orders: Studio.source(orders, {
                            name: "Orders", icon: "receipt", description: "One row per order",
                            fields: orderFields,
                            range: "ordered_at",
                        }),
                    }} />
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// A closed set kept as a variant — read as text, each value its case's name (#1874)
// ============================================================================

/** Where an order stands: open, shipped or returned — a closed set, kept as a variant whose cases carry nothing. */
const OrderStatus = VariantType({ open: NullType, shipped: NullType, returned: NullType });

/** How an order went out: by road or by air — none while it is open. */
const OrderCarrier = VariantType({ road: NullType, air: NullType });

/** This week's orders: each one's date, region, where it stands, how it went out and its revenue. */
export const studioOrderStatus = e3.input("studio_order_status", ArrayType(StructType({
    ordered_at: DateTimeType, region: StringType, status: OrderStatus, carrier: OptionType(OrderCarrier), revenue: FloatType,
})), variant("value", [
    { ordered_at: new Date("2026-03-16T09:00:00Z"), region: "North", status: variant("shipped", null), carrier: some(variant("road", null)), revenue: 420.0 },
    { ordered_at: new Date("2026-03-16T14:00:00Z"), region: "South", status: variant("shipped", null), carrier: some(variant("air", null)), revenue: 310.0 },
    { ordered_at: new Date("2026-03-17T10:00:00Z"), region: "North", status: variant("returned", null), carrier: some(variant("road", null)), revenue: 95.0 },
    { ordered_at: new Date("2026-03-17T16:00:00Z"), region: "West", status: variant("open", null), carrier: none, revenue: 260.0 },
    { ordered_at: new Date("2026-03-18T11:00:00Z"), region: "South", status: variant("open", null), carrier: none, revenue: 180.0 },
    { ordered_at: new Date("2026-03-18T15:00:00Z"), region: "West", status: variant("shipped", null), carrier: some(variant("road", null)), revenue: 540.0 },
    { ordered_at: new Date("2026-03-19T09:00:00Z"), region: "North", status: variant("open", null), carrier: none, revenue: 150.0 },
    { ordered_at: new Date("2026-03-19T13:00:00Z"), region: "South", status: variant("returned", null), carrier: some(variant("air", null)), revenue: 75.0 },
]));

/**
 * The Order status page's placements: the orders by where they stand, revenue
 * by region split by it, the orders by how they went out, and the orders
 * themselves.
 */
const statusCells = [
    { key: "r1", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
    { key: "t-status", parent: some("r1"), width: variant("share", 33.33), height: variant("fixed", 240n), title: none, content: vis.of("status_orders", vis.list({ item: vis.group("status"), values: [vis.count()] })) },
    { key: "t-regions", parent: some("r1"), width: variant("share", 66.67), height: variant("fixed", 240n), title: none, content: vis.of("status_orders", vis.column({ x: vis.group("region"), values: [vis.sum("revenue")], split: "status", stack: "stacked" })) },
    { key: "r2", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
    { key: "t-carrier", parent: some("r2"), width: variant("share", 33.33), height: variant("fixed", 240n), title: none, content: vis.of("status_orders", vis.pie({ slice: vis.group("carrier"), value: vis.count(), donut: true })) },
    { key: "t-records", parent: some("r2"), width: variant("share", 66.67), height: variant("fixed", 240n), title: none, content: vis.of("status_orders", vis.records({ columns: ["ordered_at", "region", "status", "carrier", "revenue"], sort: "status" })) },
];

/** The pages of the order status' project: one page, Order status, live as it was drafted. */
export const studioStatusPages = e3.record("studio_status_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: "Sales desk", page: "Order status" },
            draft: { title: "Order status", cells: statusCells, filters: [] },
            live: { version: 1n, page: { title: "Order status", cells: statusCells, filters: [] } },
        },
    ]),
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
    }),
    // A record an earlier release wrote is carried by these steps, in order: its entries given fields of their own, then
    // each saying whether it is published, then each chart holding its axes, then each page laid out in rows and columns
    // that nest. The record never listed a step before them.
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

export const studioOrderStatusPage = example({
    keywords: [
        "Studio", "Studio.Page", "Studio.source", "field", "kind", "text", "variant", "VariantType", "cases", "NullType", "closed set", "status",
        "enum", "Option", "group", "split", "filter", "case name", "Data.bind",
    ],
    description: "A field kept as a closed set, as East keeps one — a variant whose every case is `Null`, an order's `open | shipped | returned` — is text to a page's visuals, each value its case's name, and so is an option of one (`carrier`, none while an order is open): a list groups the orders by where they stand, columns of revenue by region are split by it, a donut groups them by how they went out, and the records show both as names; a filter on it lists every case in the variant's order, those no order holds included. A variant whose cases carry data stays no well's",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const pages = $.let(Data.bind(studioStatusPages));
            const orders = $.let(Data.bind(studioOrderStatus));
            return (
                <Studio.Page pages={pages.read()} components={[]} page={{ project: "Sales desk", page: "Order status" }}
                    sources={{
                        status_orders: Studio.source(orders, {
                            name: "Orders", icon: "receipt", description: "One row per order this week",
                            fields: {
                                ordered_at: { label: "Ordered" },
                                region: { label: "Region" },
                                status: { label: "Status" },
                                carrier: { label: "Carrier" },
                                revenue: { label: "Revenue", format: { currency: { code: "USD" } } },
                            },
                        }),
                    }} />
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const studioOpsConsole = example({
    keywords: [
        "Studio", "Studio.Page", "published page", "live", "Data.bind", "e3.record", "components", "SnapGrid",
    ],
    description: "A published page, for everyone else: the Overview's live version, v3, each placement its component's own UI — the page reads the record and writes nothing",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const components = $.let([kpiRail, breakdownBars, revenueTrend, ordersByWeek, visitsSparkline, assignmentBoard, shiftRoster]);
            const pages = $.let(Data.bind(studioPages));
            return <Studio.Page pages={pages.read()} components={components} page={{ project: "Ops console", page: "Overview" }} />;
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// A deck — a source's items as east-ui's cards, its status coloured (#1879)
// ============================================================================

/** Where a production line stands: running, at fault or on standby — a closed set, read as text. */
const LineState = VariantType({ running: NullType, fault: NullType, standby: NullType });

/**
 * The plant floor's readings this morning: each line read every two hours — its team, where it stands, its
 * temperature, its rate in units an hour and its load, a share of its capacity. Line B ran, then faulted; Line E
 * faulted, then ran again; Line F stood by, then started.
 */
export const studioLineReadings = e3.input("studio_line_readings", ArrayType(StructType({
    read_at: DateTimeType, line: StringType, team: StringType, state: LineState, temperature: FloatType, rate: FloatType, load: FloatType,
})), variant("value", [
    { read_at: new Date("2026-03-19T06:00:00Z"), line: "Line A", team: "Alpha", state: variant("running", null), temperature: 43.8, rate: 118.0, load: 0.58 },
    { read_at: new Date("2026-03-19T08:00:00Z"), line: "Line A", team: "Alpha", state: variant("running", null), temperature: 44.6, rate: 121.0, load: 0.62 },
    { read_at: new Date("2026-03-19T10:00:00Z"), line: "Line A", team: "Alpha", state: variant("running", null), temperature: 45.1, rate: 122.0, load: 0.64 },
    { read_at: new Date("2026-03-19T06:00:00Z"), line: "Line B", team: "Beta", state: variant("running", null), temperature: 52.4, rate: 104.0, load: 0.78 },
    { read_at: new Date("2026-03-19T08:00:00Z"), line: "Line B", team: "Beta", state: variant("running", null), temperature: 63.9, rate: 96.0, load: 0.82 },
    { read_at: new Date("2026-03-19T10:00:00Z"), line: "Line B", team: "Beta", state: variant("fault", null), temperature: 71.6, rate: 0.0, load: 0.86 },
    { read_at: new Date("2026-03-19T06:00:00Z"), line: "Line C", team: "Alpha", state: variant("running", null), temperature: 47.2, rate: 124.0, load: 0.79 },
    { read_at: new Date("2026-03-19T08:00:00Z"), line: "Line C", team: "Alpha", state: variant("running", null), temperature: 47.9, rate: 126.0, load: 0.81 },
    { read_at: new Date("2026-03-19T10:00:00Z"), line: "Line C", team: "Alpha", state: variant("running", null), temperature: 48.3, rate: 127.0, load: 0.83 },
    { read_at: new Date("2026-03-19T06:00:00Z"), line: "Line D", team: "Beta", state: variant("standby", null), temperature: 22.3, rate: 0.0, load: 0.12 },
    { read_at: new Date("2026-03-19T08:00:00Z"), line: "Line D", team: "Beta", state: variant("standby", null), temperature: 22.1, rate: 0.0, load: 0.12 },
    { read_at: new Date("2026-03-19T10:00:00Z"), line: "Line D", team: "Beta", state: variant("standby", null), temperature: 22.0, rate: 0.0, load: 0.11 },
    { read_at: new Date("2026-03-19T06:00:00Z"), line: "Line E", team: "Gamma", state: variant("fault", null), temperature: 68.4, rate: 0.0, load: 0.40 },
    { read_at: new Date("2026-03-19T08:00:00Z"), line: "Line E", team: "Gamma", state: variant("running", null), temperature: 51.0, rate: 88.0, load: 0.55 },
    { read_at: new Date("2026-03-19T10:00:00Z"), line: "Line E", team: "Gamma", state: variant("running", null), temperature: 49.6, rate: 93.0, load: 0.57 },
    { read_at: new Date("2026-03-19T06:00:00Z"), line: "Line F", team: "Gamma", state: variant("standby", null), temperature: 21.4, rate: 0.0, load: 0.10 },
    { read_at: new Date("2026-03-19T08:00:00Z"), line: "Line F", team: "Gamma", state: variant("standby", null), temperature: 21.9, rate: 0.0, load: 0.10 },
    { read_at: new Date("2026-03-19T10:00:00Z"), line: "Line F", team: "Gamma", state: variant("running", null), temperature: 39.2, rate: 64.0, load: 0.34 },
]));

/**
 * The Lines page's placements: the lines as a deck — each card its line's name, its team under it, where its latest
 * reading has it as its status, its mean temperature and rate as its metrics and its load as its fill, against all of
 * its capacity; grouped by team — and the temperature of the line picked there, read by the hour, which asks for a
 * pick until one is made.
 */
const lineCells = [
    { key: "r1", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
    { key: "d-lines", parent: some("r1"), width: variant("share", 58.33), height: variant("fixed", 360n), title: none, content: vis.of("lines", vis.deck({
        item: vis.group("line"),
        caption: "team",
        values: [vis.mean("temperature", { label: "Temp" }), vis.mean("rate", { label: "Rate" })],
        status: "state",
        statuses: [
            { value: "fault", color: "danger" },
            { value: "running", color: "success", pulse: true },
            { value: "standby", color: "info" },
        ],
        fill: vis.mean("load", { label: "Load", goal: 1, format: "percent" }),
        group: "team",
    })) },
    { key: "d-temperature", parent: some("r1"), width: variant("share", 41.67), height: variant("fixed", 360n), title: none, content: vis.of("lines", vis.line({
        x: vis.group("read_at", { bucket: "hour" }), values: [vis.mean("temperature", { label: "Temperature" })],
    }), {
        follow: { leader: "d-lines", from: "line", to: "line", empty: variant("prompt", null) },
    }) },
];

/** The pages of the plant floor's project: one page, Lines, live as it was drafted. */
export const studioDeckPages = e3.record("studio_deck_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: "Plant floor", page: "Lines" },
            draft: { title: "Lines", cells: lineCells, filters: [] },
            live: { version: 1n, page: { title: "Lines", cells: lineCells, filters: [] } },
        },
    ]),
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
    }),
    // A record an earlier release wrote is carried by these steps, in order: its entries given fields of their own, then
    // each saying whether it is published, then each chart holding its axes, then each page laid out in rows and columns
    // that nest. The record never listed a step before them.
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

export const studioDeck = example({
    keywords: [
        "Studio", "Studio.Page", "Studio.visual", "deck", "Studio.visual.deck", "cards", "Deck", "status", "statuses", "pulse", "fill",
        "metrics", "group", "layout", "grid", "latest", "ranked", "follow", "select", "Studio.source", "Data.bind",
    ],
    description: "A deck, on a published page over a plant floor's readings: a card a line (`Studio.visual.deck`), its name its title and its team under it (`caption`), its mean temperature and rate its metrics (`values`, four at most), its load its fill bar, drawn against its goal (`fill: Studio.visual.mean(\"load\", { goal: 1 })` — with no goal, against the largest card's); its state its status, as its latest reading has it by the source's `range` (`read: \"ranked\"` shows the first of `statuses` its rows hold), each value coloured by `statuses` in the theme's status colours — fault red, running green and pulsing, standby blue — and any other a neutral tag of its own words; its cards grouped by team (`group`) as a wrapping grid (`layout: \"list\"` for rows), scrolling inside its placement. A card's click selects its line, as a list's row does, and the line chart beside it follows (`follow: { leader, from, to, empty: \"prompt\" }`)",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const pages = $.let(Data.bind(studioDeckPages));
            const readings = $.let(Data.bind(studioLineReadings));
            return (
                <Studio.Page pages={pages.read()} components={[]} page={{ project: "Plant floor", page: "Lines" }}
                    sources={{
                        lines: Studio.source(readings, {
                            name: "Lines", icon: "industry", description: "One row per reading of a production line",
                            fields: {
                                read_at: { label: "Read" },
                                line: { label: "Line" },
                                team: { label: "Team" },
                                state: { label: "State" },
                                temperature: { label: "Temperature" },
                                rate: { label: "Rate" },
                                load: { label: "Load", format: "percent" },
                            },
                            range: "read_at",
                        }),
                    }} />
            );
        }}</Reactive>
    )),
    inputs: [],
});

/** The plant floor's pages the deck's builder edits, as the builder's start, in a record of their own so no other example's edits meet them. */
export const studioDeckBuilderPages = e3.record("studio_deck_builder_pages", Studio.Types.Pages, {
    initial: studioDeckPages.default!,
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
    }),
    // A record an earlier release wrote is carried by these steps, in order: its entries given fields of their own, then
    // each saying whether it is published, then each chart holding its axes, then each page laid out in rows and columns
    // that nest. The record never listed a step before them.
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

export const studioDeckBuilder = example({
    keywords: [
        "Studio", "Studio.Builder", "deck", "Deck", "palette", "Configure", "statuses", "status colour", "pulse", "rank", "wells", "Metrics",
        "Status", "Fill", "Group by", "Layout", "Studio.source", "Record.bind",
    ],
    description: "The plant floor's Lines page in the builder: the palette offers a Deck beside the charts, the tables and the list, and a deck's Configure tab fills its wells as any visual's — Item, Caption, Metrics (four at most), Status (a text field), Fill and Group by — and sets its options: Layout (Grid · List), Status shown (Latest · By rank) and Statuses, a row a value of its status field with how many readings hold it, each value's colour picked from the theme's five status colours and its pulse switched, ⌥↑ and ⌥↓ moving a coloured value in the rank; each edit one gesture of the page's session",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const pages = $.let(Record.bind(studioDeckBuilderPages));
            const readings = $.let(Data.bind(studioLineReadings));
            return (
                <Box height="760px">
                    <Studio.Builder pages={pages} components={[]} project="Plant floor" id="studioDeck"
                        sources={{
                            lines: Studio.source(readings, {
                                name: "Lines", icon: "industry", description: "One row per reading of a production line",
                                fields: {
                                    read_at: { label: "Read" },
                                    line: { label: "Line" },
                                    team: { label: "Team" },
                                    state: { label: "State" },
                                    temperature: { label: "Temperature" },
                                    rate: { label: "Rate" },
                                    load: { label: "Load", format: "percent" },
                                },
                                range: "read_at",
                            }),
                        }} />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// Combo of configurable series — bands, dashed lines, split styles, right axis (#1873)
// ============================================================================

/** Whether a day's unit figure is observed or forecasted — a closed set read as text. */
const ForecastKind = VariantType({ historic: NullType, predicted: NullType });

/** Daily sales forecast rows: observed vs predicted units, median forecast, 50% and 90% bands, and unit price. */
export const studioDailyForecast = e3.input("studio_daily_forecast", ArrayType(StructType({
    day: DateTimeType,
    kind: ForecastKind,
    units: IntegerType,
    median: FloatType,
    p25: FloatType,
    p75: FloatType,
    p05: FloatType,
    p95: FloatType,
    price: FloatType,
})), variant("value", [
    { day: new Date("2026-08-01T00:00:00Z"), kind: variant("historic", null), units: 118n, median: 120.0, p25: 112.0, p75: 128.0, p05: 102.0, p95: 138.0, price: 24.5 },
    { day: new Date("2026-08-02T00:00:00Z"), kind: variant("historic", null), units: 126n, median: 123.0, p25: 115.0, p75: 131.0, p05: 105.0, p95: 141.0, price: 24.8 },
    { day: new Date("2026-08-03T00:00:00Z"), kind: variant("historic", null), units: 122n, median: 126.0, p25: 118.0, p75: 134.0, p05: 108.0, p95: 144.0, price: 25.1 },
    { day: new Date("2026-08-04T00:00:00Z"), kind: variant("historic", null), units: 134n, median: 130.0, p25: 122.0, p75: 138.0, p05: 112.0, p95: 148.0, price: 25.4 },
    { day: new Date("2026-08-05T00:00:00Z"), kind: variant("historic", null), units: 129n, median: 133.0, p25: 125.0, p75: 141.0, p05: 114.0, p95: 152.0, price: 25.9 },
    { day: new Date("2026-08-06T00:00:00Z"), kind: variant("historic", null), units: 141n, median: 137.0, p25: 128.0, p75: 146.0, p05: 117.0, p95: 157.0, price: 26.2 },
    { day: new Date("2026-08-07T00:00:00Z"), kind: variant("historic", null), units: 138n, median: 140.0, p25: 131.0, p75: 149.0, p05: 119.0, p95: 161.0, price: 26.5 },
    { day: new Date("2026-08-08T00:00:00Z"), kind: variant("historic", null), units: 147n, median: 144.0, p25: 134.0, p75: 154.0, p05: 121.0, p95: 167.0, price: 27.0 },
    { day: new Date("2026-08-09T00:00:00Z"), kind: variant("historic", null), units: 145n, median: 148.0, p25: 137.0, p75: 159.0, p05: 123.0, p95: 173.0, price: 27.4 },
    { day: new Date("2026-08-10T00:00:00Z"), kind: variant("predicted", null), units: 152n, median: 152.0, p25: 140.0, p75: 164.0, p05: 124.0, p95: 180.0, price: 27.9 },
    { day: new Date("2026-08-11T00:00:00Z"), kind: variant("predicted", null), units: 158n, median: 156.0, p25: 142.0, p75: 170.0, p05: 124.0, p95: 188.0, price: 28.4 },
    { day: new Date("2026-08-12T00:00:00Z"), kind: variant("predicted", null), units: 163n, median: 160.0, p25: 144.0, p75: 176.0, p05: 124.0, p95: 196.0, price: 29.0 },
    { day: new Date("2026-08-13T00:00:00Z"), kind: variant("predicted", null), units: 168n, median: 165.0, p25: 147.0, p75: 183.0, p05: 125.0, p95: 205.0, price: 29.6 },
    { day: new Date("2026-08-14T00:00:00Z"), kind: variant("predicted", null), units: 174n, median: 170.0, p25: 150.0, p75: 190.0, p05: 126.0, p95: 214.0, price: 30.2 },
]));

const comboSeriesCells = [
    {
        key: "cs-forecast", parent: none, width: variant("share", 100.0), height: variant("fixed", 340n), title: some("Daily units forecast and unit price"),
        content: vis.of("daily_sales", vis.combo({
            x: vis.group("day", { bucket: "day" }),
            series: [
                vis.series(vis.mean("p05", { label: "90% interval" }), { mark: "band", high: vis.mean("p95"), color: "series.2", fill: 0.12, legend: false }),
                vis.series(vis.mean("p25", { label: "50% interval" }), { mark: "band", high: vis.mean("p75"), color: "series.2", fill: 0.28 }),
                vis.series(vis.mean("median", { label: "Forecast median" }), { mark: "line", color: "series.2", dash: "dashed", width: 2 }),
                vis.series(vis.sum("units", { label: "Units" }), {
                    mark: "line_points",
                    split: {
                        field: "kind",
                        styles: {
                            historic: { color: "series.1" },
                            predicted: { color: "series.1", dash: "dashed", opacity: 0.75 },
                        },
                    },
                }),
                vis.series(vis.mean("price", { label: "Unit price" }), { mark: "points", right: true, color: "series.4", size: 5 }),
            ],
        })),
    },
];

/** The pages of the combo series example: one page, Forecast, live as it was drafted. */
export const studioComboSeriesPages = e3.record("studio_combo_series_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: "Sales desk", page: "Forecast" },
            draft: { title: "Forecast", cells: comboSeriesCells, filters: [] },
            live: { version: 1n, page: { title: "Forecast", cells: comboSeriesCells, filters: [] } },
        },
    ]),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

export const studioComboSeries = example({
    keywords: [
        "Studio", "Studio.Page", "Studio.visual", "combo", "series", "Studio.visual.series", "band", "high", "dash", "dashed",
        "line", "line_points", "points", "right axis", "split", "styles", "legend", "forecast", "interval",
    ],
    description: "A combo chart built from an ordered list of configurable series (`Studio.visual.combo({ x, series })` with `Studio.visual.series`): outer 90% (`p05–p95`, hidden from the legend with `legend: false`) and inner 50% (`p25–p75`) forecast bands behind a dashed forecast median line, daily units split by the closed-set `kind` (`historic` solid, `predicted` dashed), and unit price drawn as points against the right axis — all over a time x-axis because the combo has no column series",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const pages = $.let(Data.bind(studioComboSeriesPages));
            const daily = $.let(Data.bind(studioDailyForecast));
            return (
                <Studio.Page pages={pages.read()} components={[]} page={{ project: "Sales desk", page: "Forecast" }}
                    sources={{
                        daily_sales: Studio.source(daily, {
                            name: "Daily sales", icon: "chart-line", description: "One row per day with observed or predicted units, forecast bands and price",
                            fields: {
                                day: { label: "Day" },
                                kind: { label: "Kind" },
                                units: { label: "Units" },
                                median: { label: "Forecast median" },
                                p25: { label: "P25" },
                                p75: { label: "P75" },
                                p05: { label: "P05" },
                                p95: { label: "P95" },
                                price: { label: "Unit price", format: { currency: { code: "AUD" } } },
                            },
                            range: "day",
                        }),
                    }} />
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// A series with no values — its legend row and its pill say so (#1959)
// ============================================================================

/** Daily units: measured on the historic days, none on the predicted ones, beside the forecast median every day. */
export const studioDailyUnits = e3.input("studio_daily_units", ArrayType(StructType({
    day: DateTimeType,
    kind: ForecastKind,
    units: OptionType(IntegerType),
    median: FloatType,
})), variant("value", [
    { day: new Date("2026-08-01T00:00:00Z"), kind: variant("historic", null), units: some(118n), median: 120.0 },
    { day: new Date("2026-08-02T00:00:00Z"), kind: variant("historic", null), units: some(126n), median: 123.0 },
    { day: new Date("2026-08-03T00:00:00Z"), kind: variant("historic", null), units: some(122n), median: 126.0 },
    { day: new Date("2026-08-04T00:00:00Z"), kind: variant("historic", null), units: some(134n), median: 130.0 },
    { day: new Date("2026-08-05T00:00:00Z"), kind: variant("historic", null), units: some(129n), median: 133.0 },
    { day: new Date("2026-08-06T00:00:00Z"), kind: variant("predicted", null), units: none, median: 137.0 },
    { day: new Date("2026-08-07T00:00:00Z"), kind: variant("predicted", null), units: none, median: 140.0 },
    { day: new Date("2026-08-08T00:00:00Z"), kind: variant("predicted", null), units: none, median: 144.0 },
]));

const comboNoValuesCells = [
    {
        key: "nv-units", parent: none, width: variant("share", 100.0), height: variant("fixed", 320n), title: some("Units sold and forecast"),
        content: vis.of("daily_units", vis.combo({
            x: vis.group("day", { bucket: "day" }),
            series: [
                vis.series(vis.max("units", { label: "Units sold" }), { mark: "line_points", split: "kind" }),
                vis.series(vis.mean("median", { label: "Forecast median" }), { mark: "line", dash: "dashed" }),
            ],
        })),
    },
];

/** The pages of the no-values example: one page, Units, drafted. */
export const studioComboNoValuesPages = e3.record("studio_combo_no_values_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: "Sales desk", page: "Units" },
            draft: { title: "Units", cells: comboNoValuesCells, filters: [] },
        },
    ]),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

export const studioComboNoValues = example({
    keywords: [
        "Studio", "Studio.Builder", "combo", "series", "split", "no values", "empty series", "none", "Option", "legend", "pill", "Configure",
        "max", "forecast", "measured",
    ],
    description: "A combo series with no values, in the builder: units sold (`max(\"units\")`, an `Option` none on the predicted days) split by `kind` beside a dashed forecast median line — the predicted split draws no point, so its legend row says No values on hover, is drawn as having none and takes no click, and the series pill in the Configure tab's Series well says `split by Kind · no values for predicted`",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const pages = $.let(Record.bind(studioComboNoValuesPages));
            const daily = $.let(Data.bind(studioDailyUnits));
            return (
                <Box height="760px">
                    <Studio.Builder pages={pages} components={[]} project="Sales desk" id="studioComboNoValues"
                        sources={{
                            daily_units: Studio.source(daily, {
                                name: "Daily units", icon: "chart-line", description: "One row per day: units measured on the historic days, and the forecast median",
                                fields: {
                                    day: { label: "Day" },
                                    kind: { label: "Kind" },
                                    units: { label: "Units" },
                                    median: { label: "Forecast median" },
                                },
                            }),
                        }} />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// Rows and columns that nest — a support desk page with a list beside a table over a chart (#1868, #1962)
// ============================================================================

/** One support ticket message, with its day, ticket id, subject, priority and response time in minutes. */
export const studioSupportTickets = e3.input("studio_support_tickets", ArrayType(StructType({
    logged_at: DateTimeType, ticket: StringType, subject: StringType, priority: StringType, sender: StringType, response_min: FloatType,
})), variant("value", [
    { logged_at: new Date("2026-03-16T09:10:00Z"), ticket: "T-1042", subject: "Refund not received", priority: "High", sender: "Customer", response_min: 38.0 },
    { logged_at: new Date("2026-03-16T09:48:00Z"), ticket: "T-1042", subject: "Refund not received", priority: "High", sender: "Agent", response_min: 24.0 },
    { logged_at: new Date("2026-03-17T10:15:00Z"), ticket: "T-1043", subject: "Password reset link expired", priority: "Normal", sender: "Customer", response_min: 44.0 },
    { logged_at: new Date("2026-03-17T11:02:00Z"), ticket: "T-1043", subject: "Password reset link expired", priority: "Normal", sender: "Agent", response_min: 19.0 },
    { logged_at: new Date("2026-03-18T08:30:00Z"), ticket: "T-1047", subject: "Order arrived damaged", priority: "High", sender: "Customer", response_min: 52.0 },
    { logged_at: new Date("2026-03-18T09:20:00Z"), ticket: "T-1047", subject: "Order arrived damaged", priority: "High", sender: "Agent", response_min: 31.0 },
    { logged_at: new Date("2026-03-19T13:05:00Z"), ticket: "T-1050", subject: "Change delivery address", priority: "Low", sender: "Customer", response_min: 28.0 },
    { logged_at: new Date("2026-03-20T14:40:00Z"), ticket: "T-1051", subject: "Invoice shows wrong total", priority: "Normal", sender: "Customer", response_min: 35.0 },
]));

/**
 * The Support desk page's placements (#1962): a row of open tickets, a list 320 px wide down the page's side, beside a
 * column of the ticket's messages over its response times, 40 and 60 of the column's height — written with
 * `Studio.across` and `Studio.down`, which make each group and write each placement's `parent`.
 */
const followTicket = { leader: "d-tickets", from: "ticket", to: "ticket", empty: variant("all", null) } as const;
const supportDeskCells = Studio.across([
    { key: "d-tickets", width: variant("fixed", 320n), height: variant("share", 100.0), title: some("Open tickets"),
        content: vis.of("tickets", vis.list({ item: vis.group("ticket", { sort: "high" }), values: [vis.count()] })) },
    Studio.down([
        { key: "d-messages", width: variant("share", 100.0), height: variant("share", 40.0), title: some("Messages"),
            content: vis.of("tickets", vis.records({ columns: ["logged_at", "ticket", "subject", "priority", "sender"], sort: "logged_at", descending: true }), { follow: followTicket }) },
        { key: "d-response", width: variant("share", 100.0), height: variant("share", 60.0), title: some("Response times"),
            content: vis.of("tickets", vis.line({ x: vis.group("logged_at", { bucket: "day" }), values: [vis.mean("response_min", { label: "Response min" })] }), { follow: followTicket }) },
    ]),
]);

/** The pages of the support desk project: one page, Support desk, live as it was drafted. */
export const studioSupportPages = e3.record("studio_support_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: "Support desk", page: "Support desk" },
            draft: { title: "Support desk", cells: supportDeskCells, filters: [] },
            live: { version: 1n, page: { title: "Support desk", cells: supportDeskCells, filters: [] } },
        },
    ]),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

export const studioSupportDesk = example({
    keywords: [
        "Studio", "Studio.Page", "Studio.across", "Studio.down", "rows and columns", "nested", "group", "parent", "fixed", "share",
        "320 px", "40 60", "SnapGrid", "master-detail", "follow", "support desk", "tickets", "messages", "response times", "list",
        "records", "line", "Data.bind",
    ],
    description: "A support desk page laid out in rows and columns that nest (#1962): a list 320 px wide — the open tickets — beside a table over a chart, the ticket's messages 40 and its response times 60 of the column's height, both following the picked ticket. The page is written with `Studio.across` and `Studio.down`, which make the row and the column as placements of the page and write each placement's `parent`; a list's width is fixed in px, and the table and the chart share their column's height",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const pages = $.let(Data.bind(studioSupportPages));
            const tickets = $.let(Data.bind(studioSupportTickets));
            return (
                <Studio.Page pages={pages.read()} components={[]} page={{ project: "Support desk", page: "Support desk" }}
                    sources={{
                        tickets: Studio.source(tickets, {
                            name: "Tickets", icon: "ticket", description: "Support ticket messages and response times",
                            fields: {
                                logged_at: { label: "Logged" },
                                ticket: { label: "Ticket" },
                                subject: { label: "Subject" },
                                priority: { label: "Priority" },
                                sender: { label: "From" },
                                response_min: { label: "Response min" },
                            },
                        }),
                    }} />
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// Axes — a chart's bounds, its zero, its ticks and a time axis's span (#1960)
// ============================================================================

/**
 * The Response axes page's placements: response times by day on a fixed scale over the whole of March, the mean and the
 * longest response by priority on one scale, each ticket's total response capped below its largest, and each ticket's
 * messages against its mean response on a fixed range both ways.
 */
const axesCells = [
    { key: "x-response", parent: none, width: variant("share", 100.0), height: variant("fixed", 240n), title: some("Response times, March"),
        content: vis.of("tickets", vis.line({
            x: vis.group("logged_at", { bucket: "day" }), values: [vis.mean("response_min", { label: "Response min", better: "lower" })],
            axes: {
                value: { least: 0, greatest: 60, ticks: 4n },
                x: { start: new Date("2026-03-01T00:00:00Z"), end: new Date("2026-03-31T00:00:00Z") },
            },
        })) },
    { key: "r2", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
    { key: "x-priority", parent: some("r2"), width: variant("share", 33.33), height: variant("fixed", 240n), title: some("Mean and longest by priority"),
        content: vis.of("tickets", vis.combo({
            x: vis.group("priority"),
            series: [
                vis.series(vis.mean("response_min", { label: "Mean min" }), { mark: "column" }),
                vis.series(vis.max("response_min", { label: "Longest min" }), { mark: "line_points", right: true }),
            ],
            axes: { right: "shared" },
        })) },
    { key: "x-tickets", parent: some("r2"), width: variant("share", 33.33), height: variant("fixed", 240n), title: some("Response by ticket, capped at 60"),
        content: vis.of("tickets", vis.bar({
            x: vis.group("ticket", { sort: "high" }), values: [vis.sum("response_min", { label: "Response min" })],
            axes: { value: { greatest: 60 } },
        })) },
    { key: "x-scatter", parent: some("r2"), width: variant("share", 33.33), height: variant("fixed", 240n), title: some("Messages and mean response by ticket"),
        content: vis.of("tickets", vis.scatter({
            point: "ticket", x: vis.count({ label: "Messages" }), y: vis.mean("response_min", { label: "Mean response min" }),
            axes: { x: { least: 0, greatest: 3 }, y: { least: 0, greatest: 60, ticks: 4n } },
        })) },
];

/** The pages of the response axes' project: one page, Response axes, live as it was drafted. */
export const studioAxesPages = e3.record("studio_axes_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: "Support desk", page: "Response axes" },
            draft: { title: "Response axes", cells: axesCells, filters: [] },
            live: { version: 1n, page: { title: "Response axes", cells: axesCells, filters: [] } },
        },
    ]),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

export const studioChartAxes = example({
    keywords: [
        "Studio", "Studio.Page", "Studio.visual", "axes", "axis", "least", "greatest", "bounds", "domain", "scale", "fixed scale", "zero",
        "starts at zero", "ticks", "span", "start", "end", "time axis", "right axis", "shared", "combo", "line", "bar", "scatter", "range", "cut", "clip",
        "Studio.Types.Axis", "Studio.migrations.chartAxes", "chart_axes",
    ],
    description: "A chart's axes as its author sets them (`axes`, #1960), on a published page over a support desk's tickets: response times by day as a line whose value axis runs from 0 to 60 minutes in 4 ticks (`axes: { value: { least: 0, greatest: 60, ticks: 4n } }`) over the whole of March (`x: { start, end }`), so the line stops where the data does with the rest of the month empty, its dates labelled across the whole month from its first day — a set span is labelled in whole buckets from its start, as many as its width fits; the mean response as columns and the longest as a line on the right axis, which shares the left's scale (`axes: { right: \"shared\" }`), its ticks at the left's heights; and each ticket's total response as bars capped at 60 (`axes: { value: { greatest: 60 } }`), the bars past it cut at the plot's edge and the axis drawn; and each ticket's messages against its mean response as a scatter on a fixed range both ways — x from 0 to 3 messages, y from 0 to 60 minutes in 4 ticks (`axes: { x: { least: 0, greatest: 3 }, y: { least: 0, greatest: 60, ticks: 4n } }`). Each measure axis takes a least, a greatest, whether it starts at zero (`zero: \"auto\" | \"include\" | \"omit\"`) and its ticks (2–10); a part left out fits the values, so a chart with nothing set draws as it always has; a stored chart is given its axes, nothing set, by `Studio.migrations.chartAxes`",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const pages = $.let(Data.bind(studioAxesPages));
            const tickets = $.let(Data.bind(studioSupportTickets));
            return (
                <Studio.Page pages={pages.read()} components={[]} page={{ project: "Support desk", page: "Response axes" }}
                    sources={{
                        tickets: Studio.source(tickets, {
                            name: "Tickets", icon: "ticket", description: "Support ticket messages and response times",
                            fields: {
                                logged_at: { label: "Logged" },
                                ticket: { label: "Ticket" },
                                subject: { label: "Subject" },
                                priority: { label: "Priority" },
                                sender: { label: "From" },
                                response_min: { label: "Response min" },
                            },
                        }),
                    }} />
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// A number axis — a line's and a combo's x axis over an Integer or a Float field (#1960)
// ============================================================================

/**
 * A call desk's day, a row an hour of each desk's: the calls it took, its load — calls an agent — and its mean wait in
 * minutes. Hours 3, 4 and 5 hold no row, for either desk: the desks are closed.
 */
export const studioQueueHours = e3.input("studio_queue_hours", ArrayType(StructType({
    desk: StringType, hour: IntegerType, calls: IntegerType, load: FloatType, wait_min: FloatType,
})), variant("value", [
    { desk: "Sales", hour: 0n, calls: 4n, load: 0.64, wait_min: 0.79 },
    { desk: "Sales", hour: 1n, calls: 4n, load: 0.67, wait_min: 1.02 },
    { desk: "Sales", hour: 2n, calls: 4n, load: 0.69, wait_min: 0.96 },
    { desk: "Sales", hour: 6n, calls: 6n, load: 1.01, wait_min: 1.19 },
    { desk: "Sales", hour: 7n, calls: 10n, load: 1.63, wait_min: 1.61 },
    { desk: "Sales", hour: 8n, calls: 16n, load: 2.69, wait_min: 2.53 },
    { desk: "Sales", hour: 9n, calls: 25n, load: 4.23, wait_min: 4.55 },
    { desk: "Sales", hour: 10n, calls: 34n, load: 5.61, wait_min: 6.46 },
    { desk: "Sales", hour: 11n, calls: 38n, load: 6.31, wait_min: 7.52 },
    { desk: "Sales", hour: 12n, calls: 36n, load: 6.03, wait_min: 6.99 },
    { desk: "Sales", hour: 13n, calls: 32n, load: 5.31, wait_min: 6.07 },
    { desk: "Sales", hour: 14n, calls: 30n, load: 4.93, wait_min: 5.44 },
    { desk: "Sales", hour: 15n, calls: 28n, load: 4.71, wait_min: 5.06 },
    { desk: "Sales", hour: 16n, calls: 25n, load: 4.14, wait_min: 4.22 },
    { desk: "Sales", hour: 17n, calls: 18n, load: 3.01, wait_min: 3.08 },
    { desk: "Sales", hour: 18n, calls: 11n, load: 1.78, wait_min: 1.8 },
    { desk: "Sales", hour: 19n, calls: 6n, load: 1.07, wait_min: 1.16 },
    { desk: "Sales", hour: 20n, calls: 4n, load: 0.74, wait_min: 0.86 },
    { desk: "Sales", hour: 21n, calls: 4n, load: 0.68, wait_min: 1.03 },
    { desk: "Sales", hour: 22n, calls: 4n, load: 0.71, wait_min: 0.98 },
    { desk: "Sales", hour: 23n, calls: 4n, load: 0.65, wait_min: 0.87 },
    { desk: "Support", hour: 0n, calls: 5n, load: 0.66, wait_min: 0.8 },
    { desk: "Support", hour: 1n, calls: 5n, load: 0.72, wait_min: 1.05 },
    { desk: "Support", hour: 2n, calls: 5n, load: 0.73, wait_min: 0.99 },
    { desk: "Support", hour: 6n, calls: 7n, load: 1.02, wait_min: 1.19 },
    { desk: "Support", hour: 7n, calls: 11n, load: 1.59, wait_min: 1.57 },
    { desk: "Support", hour: 8n, calls: 18n, load: 2.59, wait_min: 2.43 },
    { desk: "Support", hour: 9n, calls: 28n, load: 4.04, wait_min: 4.3 },
    { desk: "Support", hour: 10n, calls: 37n, load: 5.33, wait_min: 6.03 },
    { desk: "Support", hour: 11n, calls: 42n, load: 5.98, wait_min: 6.98 },
    { desk: "Support", hour: 12n, calls: 40n, load: 5.73, wait_min: 6.51 },
    { desk: "Support", hour: 13n, calls: 35n, load: 5.05, wait_min: 5.68 },
    { desk: "Support", hour: 14n, calls: 33n, load: 4.69, wait_min: 5.1 },
    { desk: "Support", hour: 15n, calls: 31n, load: 4.49, wait_min: 4.75 },
    { desk: "Support", hour: 16n, calls: 28n, load: 3.96, wait_min: 3.99 },
    { desk: "Support", hour: 17n, calls: 20n, load: 2.89, wait_min: 2.95 },
    { desk: "Support", hour: 18n, calls: 12n, load: 1.74, wait_min: 1.77 },
    { desk: "Support", hour: 19n, calls: 8n, load: 1.08, wait_min: 1.17 },
    { desk: "Support", hour: 20n, calls: 5n, load: 0.75, wait_min: 0.86 },
    { desk: "Support", hour: 21n, calls: 5n, load: 0.76, wait_min: 1.08 },
    { desk: "Support", hour: 22n, calls: 5n, load: 0.77, wait_min: 1.02 },
    { desk: "Support", hour: 23n, calls: 5n, load: 0.78, wait_min: 0.95 },
]));

/**
 * The Queue by hour page's placements: the mean wait by hour of day, a line over its hours with nothing set; under it,
 * beside one another, the mean wait by load as a combo's line from 0 to 8 calls an agent in 5 ticks at most, and the
 * calls by hour as columns.
 */
const numberAxisCells = [
    { key: "n-wait", parent: none, width: variant("share", 100.0), height: variant("fixed", 240n), title: some("Wait by hour of day"),
        content: vis.of("queue", vis.line({ x: vis.group("hour"), values: [vis.mean("wait_min", { label: "Wait min", better: "lower" })] })) },
    { key: "r2", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("group", variant("across", null)) },
    { key: "n-load", parent: some("r2"), width: variant("share", 50.0), height: variant("fixed", 240n), title: some("Wait by load, 0 to 8 calls an agent"),
        content: vis.of("queue", vis.combo({
            x: vis.group("load"),
            series: [vis.series(vis.mean("wait_min", { label: "Wait min" }), { mark: "line_points" })],
            axes: { number: { least: 0, greatest: 8, ticks: 5n } },
        })) },
    { key: "n-calls", parent: some("r2"), width: variant("share", 50.0), height: variant("fixed", 240n), title: some("Calls by hour"),
        content: vis.of("queue", vis.column({ x: vis.group("hour"), values: [vis.sum("calls", { label: "Calls" })] })) },
];

/** The pages of the call desk's project: one page, Queue by hour, live as it was drafted. */
export const studioNumberAxisPages = e3.record("studio_number_axis_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: "Call desk", page: "Queue by hour" },
            draft: { title: "Queue by hour", cells: numberAxisCells, filters: [] },
            live: { version: 1n, page: { title: "Queue by hour", cells: numberAxisCells, filters: [] } },
        },
    ]),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

export const studioNumberAxis = example({
    keywords: [
        "Studio", "Studio.visual", "Studio.Builder", "number axis", "numeric x axis", "x axis", "Integer", "Float", "linear", "axes", "number",
        "least", "greatest", "ticks", "zero", "line", "combo", "column", "hour", "gap", "Record.bind",
    ],
    description: "A chart's number x axis (`axes.number`, #1960), in the builder over a call desk's day, a row an hour of each desk's: a line, an area, or a combo with no column series, whose x groups by an Integer or a Float field that holds no IDs (not `id`, a name ending `_id`, or `order`), is drawn on a number scale, each point standing at its value — so the mean wait by hour of day leaves its gap at hours 3 to 5, which hold no row, rather than closing it up — the axis running edge to edge over its values with its ticks on a clean step, whole numbers for an Integer field, as many as fit, 10 at most, where nothing is set. Its x axis takes a measure axis's settings (`Studio.Types.Axis`), read along x: `least` and `greatest` are its two ends, each the values' own where left out; `zero: \"include\"` runs it from zero, and `\"auto\"` and `\"omit\"` leave it over its values; `ticks` is the most ticks it draws, 2–10 — here the mean wait by load as a combo's line from 0 to 8 calls an agent in 5 ticks at most (`axes: { number: { least: 0, greatest: 8, ticks: 5n } }`). A column chart keeps a label an hour, in the number's order, as do a bar chart and a combo with a column series, and an x ordered another way than by its values (`sort`) keeps a label a group in that order; a stored chart is given its number x axis, nothing set, by `Studio.migrations.chartAxes`",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const pages = $.let(Record.bind(studioNumberAxisPages));
            const queue = $.let(Data.bind(studioQueueHours));
            return (
                <Box height="760px">
                    <Studio.Builder pages={pages} components={[]} project="Call desk" id="studioNumberAxis"
                        sources={{
                            queue: Studio.source(queue, {
                                name: "Queue", icon: "headset", description: "One row per hour of each desk's day: its calls, its load and its mean wait",
                                fields: {
                                    desk: { label: "Desk" },
                                    hour: { label: "Hour" },
                                    calls: { label: "Calls" },
                                    load: { label: "Load" },
                                    wait_min: { label: "Wait min" },
                                },
                            }),
                        }} />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// A component's least height — what a page fitted to a short screen takes its placement no lower than
// ============================================================================

/** The visits sparkline as a strip: it reads at 100 px, so a placement of it given a height may go that low. */
const visitsStrip = Studio.component("visits_strip", {
    name: "Visits strip", category: "Charts", icon: "chart-line", minHeight: 100n,
    description: "Visits by day, the last two weeks, as a strip that reads at 100 px.",
}, visitsSparklineUi);

/** Orders by week, declaring no least height: a placement of it given a height goes no lower than 160 px. */
const weeklyOrders = Studio.component("weekly_orders", {
    name: "Weekly orders", category: "Charts", icon: "chart-column",
    description: "Orders placed each week.",
}, ordersByWeekUi);

/** The Visits page's placements, down the page, each a height in px: the visits strip 240 px, over the weekly orders 320 px. */
const componentHeightCells = [
    { key: "h-visits", parent: none, width: variant("share", 100.0), height: variant("fixed", 240n), title: none, content: variant("component", "visits_strip") },
    { key: "h-orders", parent: none, width: variant("share", 100.0), height: variant("fixed", 320n), title: none, content: variant("component", "weekly_orders") },
];

/** The pages of the traffic desk's project: one page, Visits, live as it was drafted. */
export const studioComponentHeightPages = e3.record("studio_component_height_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: "Traffic desk", page: "Visits" },
            draft: { title: "Visits", cells: componentHeightCells, filters: [] },
            live: { version: 1n, page: { title: "Visits", cells: componentHeightCells, filters: [] } },
        },
    ]),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
    migrations: (migration) => [
        migration.rows("entry_fields", Studio.migrations.entryFields),
        migration.rows("entry_published", Studio.migrations.entryPublished),
        migration.rows("chart_axes", Studio.migrations.chartAxes),
        migration.rows("entry_layout", Studio.migrations.entryLayout),
    ],
});

export const studioComponentHeights = example({
    keywords: [
        "Studio", "Studio.component", "minHeight", "least height", "min height", "component", "height", "fixed", "px", "fit",
        "short screen", "give way", "160 px", "grid cell", "Studio.Builder", "Record.bind",
    ],
    description: "A component's least height, declared in `Studio.component`'s meta (`minHeight: 100n`, px): a page fitted to a screen too short for its heights (L7) gives its fixed heights way together, a placement of a component given a height — px, a share or a fill — going no lower than its component's least height, rounded up to a whole grid cell of 20 px and never under one; a component that declares none goes no lower than 160 px, since it may hold a chart, a table or a list. Here the builder's Visits page places a visits strip that declares 100 px over weekly orders that declare none, each a height in px; the canvas, the Preview, the published page and a library card's wireframe all lay them out so. A placement sized by its content is as tall as its content, whatever its component declares",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const components = $.let([visitsStrip, weeklyOrders]);
            const pages = $.let(Record.bind(studioComponentHeightPages));
            return (
                <Box height="760px">
                    <Studio.Builder pages={pages} components={components} project="Traffic desk" id="studioComponentHeights" />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
