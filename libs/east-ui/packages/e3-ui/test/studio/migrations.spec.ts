/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The pages record's migrations (#1669, #1759, #1894, #1960, #1962), which a
 * solution's record declares as rows steps, in order.
 *
 * - `Studio.migrations.cellContent` carries an entry whose placements hold a
 *   component's key to one whose placements hold content — in a page's draft,
 *   its live version and a template, nothing else changed.
 * - `Studio.migrations.entryFields` carries that entry to one that holds what
 *   it is, its project, its title and its tags as fields of its own — a
 *   page's draft and live version as they were, a template's layout its draft.
 * - `Studio.migrations.entryPublished` carries that entry to one that says
 *   whether it is published — while it has a published version — each
 *   placement reaching no row past its own (#1868), a combo's columns and
 *   lines its series (#1873), and nothing else changed.
 * - `Studio.migrations.chartAxes` carries that entry to one whose charts hold
 *   their axes, each with nothing set (#1960), and nothing else changed.
 * - `Studio.migrations.entryLayout` (#1962) carries that entry to one whose
 *   pages lay their tiles out in rows and columns that nest: its draft and
 *   published version converted cell for cell as Reference 2 of #1962
 *   converts them, its worked examples A to G the fixtures.
 *
 * The types each takes and leaves are frozen copies. The last step's is the
 * pages record's own today, which a test holds it to, and stays as it is when
 * the Studio's type moves on — so a later form is another type, which the
 * record is refused at without a step of its own. A deploy that runs the steps
 * on a runner is e3-ui-cli's `studio-migration.spec.ts`.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
    ArrayType, DictType, East, Expr, SortedSet, StringType, StructType, VariantType, compareFor, equalFor, isTypeEqual, isValueOf, none, parseJq, printFor,
    printType, some, variant,
    type EastType, type JqNode, type ValueTypeOf,
} from "@elaraai/east";
import e3 from "@elaraai/e3";

import { Studio } from "@elaraai/e3-ui";
import { Studio as StudioInternal, StudioEntryV2Type, StudioEntryV3Type, StudioEntryV4Type, StudioEntryV5Type } from "@elaraai/e3-ui/internal";

type Key = ValueTypeOf<typeof Studio.Types.Key>;
type Entry = ValueTypeOf<typeof Studio.Types.Entry>;
/** An entry as `entry_fields` leaves it: before one said whether it is published. */
type FieldsEntry = ValueTypeOf<typeof StudioEntryV2Type>;
/** An entry as `entry_published` leaves it: before a chart held its axes. */
type PublishedEntry = ValueTypeOf<typeof StudioEntryV3Type>;
/** An entry as `chart_axes` leaves it: before a page laid its tiles out in rows and columns that nest. */
type AxesEntry = ValueTypeOf<typeof StudioEntryV4Type>;
/** A layout as `chart_axes` leaves it. */
type AxesPage = AxesEntry["draft"];
type Page = ValueTypeOf<typeof Studio.Types.Page>;

const carry = East.compile(Studio.migrations.cellContent, []);
const withFields = East.compile(Studio.migrations.entryFields, []);
const withPublished = East.compile(Studio.migrations.entryPublished, []);
const withAxes = East.compile(Studio.migrations.chartAxes, []);
const withLayout = East.compile(Studio.migrations.entryLayout, []);
const build = East.compile(StudioInternal.entry, []);
const sameEntry = equalFor(Studio.Types.Entry);
const printEntry = printFor(Studio.Types.Entry);
const sameAxesEntry = equalFor(StudioEntryV4Type);
const printAxesEntry = printFor(StudioEntryV4Type);
const sameFieldsEntry = equalFor(StudioEntryV2Type);
const printFieldsEntry = printFor(StudioEntryV2Type);
const samePublishedEntry = equalFor(StudioEntryV3Type);
const printPublishedEntry = printFor(StudioEntryV3Type);
const KEY: Key = { project: "ops", page: "overview" };

/** No tags, as an entry holds them. */
const noTags = (): Entry["tags"] => new SortedSet<string>([], compareFor(StringType));

/** A placement as a record held it before a placement held content. */
const before = (key: string, component: string, span = 12n) =>
    ({ key, row: "r1", span, height: some(96n), align: variant("stretch", null), title: some("Headline"), component });
/** The same placement, carried: a component's, a form every step since has held. */
const after = (key: string, component: string, span = 12n): FieldsPage["cells"][number] =>
    ({ key, row: "r1", span, height: some(96n), align: variant("stretch", null), title: some("Headline"), content: variant("component", component) });

/** A jq condition over one row, parsed. */
function jq(text: string): JqNode {
    const parsed = parseJq(text);
    if (parsed.program.type === "none") throw new Error(`does not parse: ${text}`);
    return parsed.program.value;
}

/** A layout as `entry_fields` leaves it. */
type FieldsPage = FieldsEntry["draft"];
/** What a placement of such a layout holds. */
type FieldsContent = FieldsPage["cells"][number]["content"];
/** A visual's view in such a layout. */
type FieldsView = Extract<FieldsContent, { type: "visual" }>["value"]["view"];
/** What a placement holds, as the Studio declares it. */
type Content = Page["cells"][number]["content"];
/** What a placement holds as `chart_axes` leaves it. */
type AxesContent = AxesPage["cells"][number]["content"];

/**
 * Content the Studio's own builders build, as `chart_axes` leaves it: every kind but a group, which no form before
 * `entry_layout` holds.
 */
function storedContent(content: Content): AxesContent {
    if (content.type === "group") assert.fail("a group is no placement's content before entry_layout");
    return content;
}

/** A value as `entry_fields` leaves it: a field's total, over the page's range unless another period is given, its other options their defaults. */
const total = (field: string, period: "current" | "previous" = "current") => ({
    measure: variant("sum", field), label: none, period: variant(period, null), goal: none, better: variant("higher", null), format: none,
});
/** A group as `entry_fields` leaves it: a field, by month where asked, in its own order, every group kept. */
const byField = (field: string, month = false) => ({
    field, bucket: month ? some(variant("month", null)) : none, sort: variant("natural", null), top: none,
});
/** A visual over the orders as `entry_fields` leaves it: its view, and its click — a chart's and a KPI's filters; a table's and a list's selects. */
const onOrders = (view: FieldsView, select = false): FieldsContent =>
    variant("visual", { source: "orders", where: none, view, click: select ? variant("select", null) : variant("filter", null), follow: none });
/** A placement as `entry_fields` leaves it, holding some content. */
const heldBefore = (key: string, content: FieldsContent): FieldsPage["cells"][number] =>
    ({ key, row: "r1", span: 6n, height: none, align: variant("top", null), title: none, content });
/** The same placement, carried, as `chart_axes` leaves it. */
const heldAfter = (key: string, content: Content): AxesPage["cells"][number] =>
    ({ key, row: "r1", through: none, span: 6n, height: none, align: variant("top", null), title: none, content: storedContent(content) });

/** A layout of one placement of every kind, as `entry_fields` leaves it: a visual of every view over the orders, a text block and a component. */
const EVERY_KIND: FieldsPage = {
    title: "Every kind",
    cells: [
        heldBefore("c-kpi", onOrders(variant("kpi", { value: total("revenue"), compare: some(total("revenue", "previous")), trend: some("ordered_at") }))),
        heldBefore("c-column", onOrders(variant("chart", variant("column", {
            x: byField("ordered_at", true), values: [total("revenue")], split: some("region"), stack: variant("stacked", null), legend: variant("auto", null),
        })))),
        heldBefore("c-combo", onOrders(variant("chart", variant("combo", {
            x: byField("region"), columns: [{ value: total("revenue"), right: false }], lines: [{ value: total("units"), right: true }],
            stack: variant("none", null), legend: variant("auto", null),
        })))),
        heldBefore("c-scatter", onOrders(variant("chart", variant("scatter", {
            point: "sku", x: total("units"), y: total("revenue"), split: none, legend: variant("hidden", null),
        })))),
        heldBefore("c-pie", onOrders(variant("chart", variant("pie", { slice: byField("region"), value: total("revenue"), donut: true, legend: variant("names", null) })))),
        heldBefore("c-records", onOrders(variant("table", variant("records", { columns: ["ordered_at", "region", "revenue"], sort: some("revenue"), descending: true })), true)),
        heldBefore("c-summary", onOrders(variant("table", variant("summary", { rows: [byField("region")], values: [total("revenue"), total("units")], total: true })), true)),
        heldBefore("c-pivot", onOrders(variant("table", variant("pivot", { rows: byField("region"), columns: byField("ordered_at", true), value: total("revenue"), heat: true })), true)),
        heldBefore("c-list", onOrders(variant("list", { item: byField("sku"), caption: some("region"), values: [total("revenue")], bar: true }), true)),
        heldBefore("c-text", variant("text", { heading: some("Notes"), body: "Read the month's revenue against the quarter's goal." })),
        heldBefore("c-component", variant("component", "kpi_rail")),
    ],
    filters: [{ key: "f-region", source: "orders", where: jq(`.region == "North"`) }],
};

/** The same layout, carried: each placement as `chart_axes` leaves it, as the Studio's own builders build what it holds. */
const vis = Studio.visual;
/** A measure axis with nothing set, and a time axis's span with neither end set (#1960): what `chart_axes` gives every chart. */
const NO_AXIS: ValueTypeOf<typeof Studio.Types.Axis> = { least: none, greatest: none, zero: variant("auto", null), ticks: none };
const NO_SPAN: ValueTypeOf<typeof Studio.Types.AxisSpan> = { start: none, end: none };
const EVERY_KIND_CARRIED: AxesPage = {
    title: "Every kind",
    cells: [
        heldAfter("c-kpi", vis.of("orders", vis.kpi({ value: vis.sum("revenue"), compare: vis.sum("revenue", { period: "previous" }), trend: "ordered_at" }))),
        heldAfter("c-column", vis.of("orders", vis.column({ x: vis.group("ordered_at", { bucket: "month" }), values: [vis.sum("revenue")], split: "region", stack: "stacked" }))),
        heldAfter("c-combo", vis.of("orders", vis.combo({ x: vis.group("region"), columns: [vis.left(vis.sum("revenue"))], lines: [vis.right(vis.sum("units"))] }))),
        heldAfter("c-scatter", vis.of("orders", vis.scatter({ point: "sku", x: vis.sum("units"), y: vis.sum("revenue"), legend: "hidden" }))),
        heldAfter("c-pie", vis.of("orders", vis.pie({ slice: vis.group("region"), value: vis.sum("revenue"), donut: true, legend: "names" }))),
        heldAfter("c-records", vis.of("orders", vis.records({ columns: ["ordered_at", "region", "revenue"], sort: "revenue", descending: true }))),
        heldAfter("c-summary", vis.of("orders", vis.summary({ rows: [vis.group("region")], values: [vis.sum("revenue"), vis.sum("units")], total: true }))),
        heldAfter("c-pivot", vis.of("orders", vis.pivot({ rows: vis.group("region"), columns: vis.group("ordered_at", { bucket: "month" }), value: vis.sum("revenue"), heat: true }))),
        heldAfter("c-list", vis.of("orders", vis.list({ item: vis.group("sku"), caption: "region", values: [vis.sum("revenue")], bar: true }))),
        heldAfter("c-text", vis.text("Read the month's revenue against the quarter's goal.", "Notes")),
        heldAfter("c-component", vis.component("kpi_rail")),
    ],
    filters: [{ key: "f-region", source: "orders", where: jq(`.region == "North"`) }],
};

/** The type a step takes its entries as, and the type it leaves them as. */
function stepTypes(step: EastType): { key: EastType; takes: EastType; leaves: EastType } {
    if (step.type !== "Function") assert.fail(`expected a function, got ${printType(step)}`);
    const [key, takes] = step.inputs as EastType[];
    return { key: key!, takes: takes!, leaves: step.output as EastType };
}

describe("Studio.migrations.cellContent (#1669)", () => {
    test("a page's draft and its live version are carried: each placement's component key is its content, its layout and title as they were", () => {
        const carried = carry(KEY, variant("page", {
            draft: { title: "Overview", cells: [before("c-kpi", "kpi_rail", 8n), before("c-trend", "revenue_trend", 4n)] },
            live: some({ version: 3n, page: { title: "Overview (v3)", cells: [before("c-kpi", "kpi_rail")] } }),
        }));
        // Each layout starts with no starting filters (#1673).
        assert.deepEqual(carried, variant("page", {
            draft: { title: "Overview", cells: [after("c-kpi", "kpi_rail", 8n), after("c-trend", "revenue_trend", 4n)], filters: [] },
            live: some({ version: 3n, page: { title: "Overview (v3)", cells: [after("c-kpi", "kpi_rail")], filters: [] } }),
        }));
    });

    test("a page never published keeps none live; a template and a page with no placements are carried", () => {
        assert.deepEqual(carry(KEY, variant("page", { draft: { title: "Blank", cells: [] }, live: none })),
            variant("page", { draft: { title: "Blank", cells: [], filters: [] }, live: none }));
        assert.deepEqual(carry(KEY, variant("template", { title: "Starter", cells: [before("t-kpi", "kpi_rail")] })),
            variant("template", { title: "Starter", cells: [after("t-kpi", "kpi_rail")], filters: [] }));
    });
});

describe("Studio.migrations.entryFields (#1759)", () => {
    const OVERVIEW: FieldsPage = { title: "Overview", cells: [after("c-kpi", "kpi_rail", 8n), after("c-trend", "revenue_trend", 4n)], filters: [] };
    const PUBLISHED: FieldsPage = { title: "Overview (v3)", cells: [after("c-kpi", "kpi_rail")], filters: [] };
    const STARTER: FieldsPage = { title: "Starter", cells: [after("t-kpi", "kpi_rail")], filters: [] };

    /** Holds a carried entry to the one expected, field for field. */
    const assertCarried = (carried: FieldsEntry, expected: FieldsEntry) =>
        assert.ok(sameFieldsEntry(carried, expected), `got ${printFieldsEntry(carried)}, expected ${printFieldsEntry(expected)}`);

    test("a page is carried under its key's project and its draft's title, with no tags: its draft and its live version as they were", () => {
        assertCarried(withFields(KEY, variant("page", { draft: OVERVIEW, live: some({ version: 3n, page: PUBLISHED }) })), {
            kind: variant("page", null), project: "ops", title: "Overview", tags: noTags(),
            draft: OVERVIEW, live: some({ version: 3n, page: PUBLISHED }),
        });
        assertCarried(withFields(KEY, variant("page", { draft: OVERVIEW, live: none })), {
            kind: variant("page", null), project: "ops", title: "Overview", tags: noTags(), draft: OVERVIEW, live: none,
        });
    });

    test("a template is carried under its key's project and its own title, with no tags: its layout its draft, and no published version", () => {
        assertCarried(withFields({ project: "retail", page: "tpl-starter" }, variant("template", STARTER)), {
            kind: variant("template", null), project: "retail", title: "Starter", tags: noTags(), draft: STARTER, live: none,
        });
    });

    test("the two steps chain — a record held before a placement held content is carried through both", () => {
        const first = carry(KEY, variant("page", {
            draft: { title: "Overview", cells: [before("c-kpi", "kpi_rail", 8n), before("c-trend", "revenue_trend", 4n)] },
            live: some({ version: 3n, page: { title: "Overview (v3)", cells: [before("c-kpi", "kpi_rail")] } }),
        }));
        assertCarried(withFields(KEY, first), {
            kind: variant("page", null), project: "ops", title: "Overview", tags: noTags(),
            draft: OVERVIEW, live: some({ version: 3n, page: PUBLISHED }),
        });
    });
});

describe("Studio.migrations.entryPublished (#1894)", () => {
    // As `entry_fields` leaves them; carried, each placement reaches no row past its own (#1868).
    const OVERVIEW: FieldsPage = { title: "Overview", cells: [after("c-kpi", "kpi_rail", 8n), after("c-trend", "revenue_trend", 4n)], filters: [] };
    const PUBLISHED: FieldsPage = { title: "Overview (v3)", cells: [after("c-kpi", "kpi_rail")], filters: [] };
    const STARTER: FieldsPage = { title: "Starter", cells: [after("t-kpi", "kpi_rail")], filters: [] };
    const afterCarried = (key: string, component: string, span = 12n): AxesPage["cells"][number] =>
        ({ key, row: "r1", through: none, span, height: some(96n), align: variant("stretch", null), title: some("Headline"), content: variant("component", component) });
    const OVERVIEW_CARRIED: AxesPage = { title: "Overview", cells: [afterCarried("c-kpi", "kpi_rail", 8n), afterCarried("c-trend", "revenue_trend", 4n)], filters: [] };
    const PUBLISHED_CARRIED: AxesPage = { title: "Overview (v3)", cells: [afterCarried("c-kpi", "kpi_rail")], filters: [] };
    const STARTER_CARRIED: AxesPage = { title: "Starter", cells: [afterCarried("t-kpi", "kpi_rail")], filters: [] };

    /** Holds a carried entry to the one expected, field for field, as the step leaves it. */
    const assertPublished = (carried: PublishedEntry, expected: PublishedEntry) =>
        assert.ok(samePublishedEntry(carried, expected), `got ${printPublishedEntry(carried)}, expected ${printPublishedEntry(expected)}`);
    /** Holds an entry carried on through `chart_axes` to the one expected, as that step leaves it. */
    const assertCarried = (carried: AxesEntry, expected: AxesEntry) =>
        assert.ok(sameAxesEntry(carried, expected), `got ${printAxesEntry(carried)}, expected ${printAxesEntry(expected)}`);
    /** Holds an entry carried on through `entry_layout` to the one every write of the record builds of its own layouts. */
    const assertBuilt = (laid: Entry) => {
        const built = build(KEY, laid.kind, laid.draft, laid.live, laid.tags);
        assert.ok(sameEntry(laid, built), `got ${printEntry(laid)}, expected ${printEntry(built)}`);
    };

    test("a page with a published version is carried published, and everything else of it as it was", () => {
        assertPublished(withPublished(KEY, {
            kind: variant("page", null), project: "ops", title: "Overview", tags: noTags(),
            draft: OVERVIEW, live: some({ version: 3n, page: PUBLISHED }),
        }), {
            kind: variant("page", null), project: "ops", title: "Overview", tags: noTags(),
            draft: OVERVIEW_CARRIED, live: some({ version: 3n, page: PUBLISHED_CARRIED }), published: true,
        });
    });

    test("a page never published, and a template, are carried as not published", () => {
        assertPublished(withPublished(KEY, { kind: variant("page", null), project: "ops", title: "Overview", tags: noTags(), draft: OVERVIEW, live: none }),
            { kind: variant("page", null), project: "ops", title: "Overview", tags: noTags(), draft: OVERVIEW_CARRIED, live: none, published: false });
        assertPublished(withPublished({ project: "retail", page: "tpl-starter" },
            { kind: variant("template", null), project: "retail", title: "Starter", tags: noTags(), draft: STARTER, live: none }),
        { kind: variant("template", null), project: "retail", title: "Starter", tags: noTags(), draft: STARTER_CARRIED, live: none, published: false });
    });

    test("each placement it carries reaches no row past its own, in a page's draft, its published version and a template (#1868)", () => {
        const page = withPublished(KEY, {
            kind: variant("page", null), project: "ops", title: "Overview", tags: noTags(), draft: OVERVIEW, live: some({ version: 3n, page: PUBLISHED }),
        });
        const template = withPublished(KEY, { kind: variant("template", null), project: "ops", title: "Starter", tags: noTags(), draft: STARTER, live: none });
        const live = page.live.type === "some" ? page.live.value.page.cells : [];
        assert.deepEqual([...page.draft.cells, ...live, ...template.draft.cells].map((cell) => [cell.key, cell.through]),
            [["c-kpi", none], ["c-trend", none], ["c-kpi", none], ["t-kpi", none]]);
    });

    test("it leaves an entry that `chart_axes`, then `entry_layout`, carry to one every write of the record builds", () => {
        const published = withAxes(KEY, withPublished(KEY, withFields(KEY, variant("page", { draft: OVERVIEW, live: some({ version: 3n, page: PUBLISHED }) }))));
        assertCarried(published, {
            kind: variant("page", null), project: "ops", title: "Overview", tags: noTags(), draft: OVERVIEW_CARRIED, live: some({ version: 3n, page: PUBLISHED_CARRIED }), published: true,
        });
        assertBuilt(withLayout(KEY, published));
        const drafted = withAxes(KEY, withPublished(KEY, withFields(KEY, variant("page", { draft: OVERVIEW, live: none }))));
        assertCarried(drafted, { kind: variant("page", null), project: "ops", title: "Overview", tags: noTags(), draft: OVERVIEW_CARRIED, live: none, published: false });
        assertBuilt(withLayout(KEY, drafted));
        const template = withAxes(KEY, withPublished(KEY, withFields(KEY, variant("template", STARTER))));
        assertCarried(template, { kind: variant("template", null), project: "ops", title: "Starter", tags: noTags(), draft: STARTER_CARRIED, live: none, published: false });
        assertBuilt(withLayout(KEY, template));
    });

    test("each placement is carried, and what it holds as it was: a visual of every view, a text block and a component, in its draft and its published version", () => {
        assertCarried(withAxes(KEY, withPublished(KEY, {
            kind: variant("page", null), project: "ops", title: "Every kind", tags: noTags(), draft: EVERY_KIND, live: some({ version: 2n, page: EVERY_KIND }),
        })), {
            kind: variant("page", null), project: "ops", title: "Every kind", tags: noTags(),
            draft: EVERY_KIND_CARRIED, live: some({ version: 2n, page: EVERY_KIND_CARRIED }), published: true,
        });
        assertCarried(withAxes(KEY, withPublished({ project: "ops", page: "tpl-every-kind" },
            { kind: variant("template", null), project: "ops", title: "Every kind", tags: noTags(), draft: EVERY_KIND, live: none })),
        { kind: variant("template", null), project: "ops", title: "Every kind", tags: noTags(), draft: EVERY_KIND_CARRIED, live: none, published: false });
    });

    test("a placement holding a deck, a view no form before held, is one the entry it leaves holds (#1879)", () => {
        const deck = vis.of("lines", vis.deck({
            item: vis.group("line"), caption: "team", values: [vis.mean("temperature")], status: "state", read: "ranked",
            statuses: [{ value: "fault", color: "danger", pulse: true }], fill: vis.mean("load", { goal: 1 }), group: "team", layout: "list",
        }));
        const lines: AxesPage = { title: "Lines", cells: [heldAfter("c-deck", deck)], filters: [] };
        const entry: AxesEntry = { kind: variant("page", null), project: "ops", title: "Lines", tags: noTags(), draft: lines, live: some({ version: 1n, page: lines }), published: true };
        assert.ok(isValueOf(entry, StudioEntryV3Type));
        // `chart_axes` carries it as it was: a deck holds no axes.
        assertCarried(withAxes(KEY, entry), entry);
    });

    test("a combo's columns and lines become its series (#1873): each column a column series, then each line a line with its points, each against its own axis, in its mark's own look, in the legend and not split", () => {
        const COMBO: FieldsPage = {
            title: "Combo",
            cells: [heldBefore("c-combo", onOrders(variant("chart", variant("combo", {
                x: byField("ordered_at", true),
                columns: [{ value: total("revenue"), right: false }, { value: total("margin"), right: true }],
                lines: [{ value: total("units"), right: true }, { value: total("returns"), right: false }],
                stack: variant("stacked", null), legend: variant("hidden", null),
            }))))],
            filters: [],
        };
        const noStyle = { color: none, opacity: none, width: none, dash: none, curve: none, size: none, fill: none };
        const drawn = (field: string, mark: "column" | "line_points", right: boolean) =>
            ({ value: vis.sum(field), high: none, mark: variant(mark, null), right, style: noStyle, legend: true, split: none });
        const CARRIED: AxesPage = {
            title: "Combo",
            cells: [heldAfter("c-combo", variant("visual", {
                source: "orders", where: none, click: variant("filter", null), follow: none,
                view: variant("chart", variant("combo", {
                    x: vis.group("ordered_at", { bucket: "month" }),
                    series: [drawn("revenue", "column", false), drawn("margin", "column", true), drawn("units", "line_points", true), drawn("returns", "line_points", false)],
                    stack: variant("stacked", null), legend: variant("hidden", null),
                    // `chart_axes` gives it its axes, nothing set.
                    axes: { left: NO_AXIS, right: variant("own", NO_AXIS), x: NO_SPAN, number: NO_AXIS },
                })),
            }))],
            filters: [],
        };
        assertCarried(withAxes(KEY, withPublished(KEY, { kind: variant("page", null), project: "ops", title: "Combo", tags: noTags(), draft: COMBO, live: none })),
            { kind: variant("page", null), project: "ops", title: "Combo", tags: noTags(), draft: CARRIED, live: none, published: false });
        // The Studio's own sugar for a combo's columns and lines builds the same series.
        assert.ok(equalFor(Studio.Types.Content)(CARRIED.cells[0]!.content, vis.of("orders", vis.combo({
            x: vis.group("ordered_at", { bucket: "month" }),
            columns: [vis.left(vis.sum("revenue")), vis.right(vis.sum("margin"))],
            lines: [vis.right(vis.sum("units")), vis.left(vis.sum("returns"))],
            stack: "stacked", legend: "hidden",
        }))));
    });

    test("the three steps chain — a record held before a placement held content is carried through all three", () => {
        const first = carry(KEY, variant("page", {
            draft: { title: "Overview", cells: [before("c-kpi", "kpi_rail", 8n), before("c-trend", "revenue_trend", 4n)] },
            live: some({ version: 3n, page: { title: "Overview (v3)", cells: [before("c-kpi", "kpi_rail")] } }),
        }));
        assertPublished(withPublished(KEY, withFields(KEY, first)), {
            kind: variant("page", null), project: "ops", title: "Overview", tags: noTags(),
            draft: OVERVIEW_CARRIED, live: some({ version: 3n, page: PUBLISHED_CARRIED }), published: true,
        });
    });
});

describe("Studio.migrations.chartAxes (#1960)", () => {
    /** Holds a carried entry to the one expected, field for field, as the step leaves it. */
    const assertCarried = (carried: AxesEntry, expected: AxesEntry) =>
        assert.ok(sameAxesEntry(carried, expected), `got ${printAxesEntry(carried)}, expected ${printAxesEntry(expected)}`);

    /** What a placement holds as `entry_published` leaves it, and a visual's view in it. */
    type PublishedContent = PublishedEntry["draft"]["cells"][number]["content"];
    type PublishedView = Extract<PublishedContent, { type: "visual" }>["value"]["view"];
    /** A visual over the orders as `entry_published` leaves it: a chart's and a KPI's click filters. */
    const onOrdersPublished = (view: PublishedView): PublishedContent =>
        variant("visual", { source: "orders", where: none, view, click: variant("filter", null), follow: none });
    /** A placement as `entry_published` leaves it, holding some content. */
    const heldPublished = (key: string, content: PublishedContent): PublishedEntry["draft"]["cells"][number] =>
        ({ key, row: "r1", through: none, span: 6n, height: none, align: variant("top", null), title: none, content });
    /** A series chart's form as `entry_published` leaves it: a field's total by month, in its own look. */
    type PublishedSeries = Extract<Extract<PublishedView, { type: "chart" }>["value"], { type: "column" }>["value"];
    const seriesBefore: PublishedSeries = { x: byField("ordered_at", true), values: [total("revenue")], split: none, stack: variant("none", null), legend: variant("auto", null) };
    /** A combo's series as `entry_published` leaves them: a column against the left axis, a line with its points against the right. */
    const noStyle = { color: none, opacity: none, width: none, dash: none, curve: none, size: none, fill: none };
    const comboSeries = (field: string, mark: "column" | "line_points", right: boolean) =>
        ({ value: total(field), high: none, mark: variant(mark, null), right, style: noStyle, legend: true, split: none });
    /** A layout of every chart kind as `entry_published` leaves it, and a KPI. */
    const CHARTS: PublishedEntry["draft"] = {
        title: "Charts",
        cells: [
            heldPublished("c-column", onOrdersPublished(variant("chart", variant("column", seriesBefore)))),
            heldPublished("c-bar", onOrdersPublished(variant("chart", variant("bar", seriesBefore)))),
            heldPublished("c-line", onOrdersPublished(variant("chart", variant("line", seriesBefore)))),
            heldPublished("c-area", onOrdersPublished(variant("chart", variant("area", seriesBefore)))),
            heldPublished("c-combo", onOrdersPublished(variant("chart", variant("combo", {
                x: byField("region"), series: [comboSeries("revenue", "column", false), comboSeries("units", "line_points", true)],
                stack: variant("none", null), legend: variant("auto", null),
            })))),
            heldPublished("c-scatter", onOrdersPublished(variant("chart", variant("scatter", { point: "sku", x: total("units"), y: total("revenue"), split: none, legend: variant("hidden", null) })))),
            heldPublished("c-pie", onOrdersPublished(variant("chart", variant("pie", { slice: byField("region"), value: total("revenue"), donut: true, legend: variant("values", null) })))),
            heldPublished("c-kpi", onOrdersPublished(variant("kpi", { value: total("revenue"), compare: none, trend: none }))),
        ],
        filters: [],
    };
    /** The same layout, carried: each chart as the Studio's own builders build it, its axes with nothing set. */
    const series = { x: vis.group("ordered_at", { bucket: "month" }), values: [vis.sum("revenue")] };
    const CHARTS_CARRIED: AxesPage = {
        title: "Charts",
        cells: [
            heldAfter("c-column", vis.of("orders", vis.column(series))),
            heldAfter("c-bar", vis.of("orders", vis.bar(series))),
            heldAfter("c-line", vis.of("orders", vis.line(series))),
            heldAfter("c-area", vis.of("orders", vis.area(series))),
            heldAfter("c-combo", vis.of("orders", vis.combo({ x: vis.group("region"), columns: [vis.left(vis.sum("revenue"))], lines: [vis.right(vis.sum("units"))] }))),
            heldAfter("c-scatter", vis.of("orders", vis.scatter({ point: "sku", x: vis.sum("units"), y: vis.sum("revenue"), legend: "hidden" }))),
            heldAfter("c-pie", vis.of("orders", vis.pie({ slice: vis.group("region"), value: vis.sum("revenue"), donut: true }))),
            heldAfter("c-kpi", vis.of("orders", vis.kpi({ value: vis.sum("revenue") }))),
        ],
        filters: [],
    };

    test("every chart is carried with its axes, nothing set, in a page's draft, its published version and a template; everything else as it was", () => {
        assertCarried(withAxes(KEY, {
            kind: variant("page", null), project: "ops", title: "Charts", tags: noTags(), draft: CHARTS, live: some({ version: 4n, page: CHARTS }), published: true,
        }), {
            kind: variant("page", null), project: "ops", title: "Charts", tags: noTags(), draft: CHARTS_CARRIED, live: some({ version: 4n, page: CHARTS_CARRIED }), published: true,
        });
        assertCarried(withAxes({ project: "ops", page: "tpl-charts" }, {
            kind: variant("template", null), project: "ops", title: "Charts", tags: noTags(), draft: CHARTS, live: none, published: false,
        }), { kind: variant("template", null), project: "ops", title: "Charts", tags: noTags(), draft: CHARTS_CARRIED, live: none, published: false });
        // Nothing set: every Option `none`, zero `auto`, the right axis its own.
        const combo = CHARTS_CARRIED.cells[4]!.content;
        assert.ok(combo.type === "visual" && combo.value.view.type === "chart" && combo.value.view.value.type === "combo");
        assert.ok(equalFor(Studio.Types.RightAxis)(combo.value.view.value.value.axes.right, variant("own", NO_AXIS)));
    });

    test("a chart of series and a combo are given a number x axis with nothing set, in a page's draft, its published version and a template; a scatter and a pie as before", () => {
        const axisEqual = equalFor(Studio.Types.Axis);
        const scatterAxesEqual = equalFor(Studio.Types.Chart.cases.scatter.fields.axes);
        const pieEqual = equalFor(Studio.Types.Chart.cases.pie);
        const page = withAxes(KEY, {
            kind: variant("page", null), project: "ops", title: "Charts", tags: noTags(), draft: CHARTS, live: some({ version: 4n, page: CHARTS }), published: true,
        });
        const template = withAxes({ project: "ops", page: "tpl-charts" }, {
            kind: variant("template", null), project: "ops", title: "Charts", tags: noTags(), draft: CHARTS, live: none, published: false,
        });
        if (page.live.type !== "some") assert.fail("the page is carried published");
        for (const layout of [page.draft, page.live.value.page, template.draft]) {
            const numbered: string[] = [];
            for (const cell of layout.cells) {
                if (cell.content.type !== "visual" || cell.content.value.view.type !== "chart") continue;
                const chart = cell.content.value.view.value;
                switch (chart.type) {
                    case "column": case "bar": case "line": case "area": case "combo":
                        assert.ok(axisEqual(chart.value.axes.number, NO_AXIS), `${cell.key}'s number x axis has nothing set`);
                        numbered.push(cell.key);
                        break;
                    case "scatter":
                        assert.ok(scatterAxesEqual(chart.value.axes, { x: NO_AXIS, y: NO_AXIS }), "a scatter's two measure axes, nothing set");
                        break;
                    case "pie": {
                        const pie = vis.pie({ slice: vis.group("region"), value: vis.sum("revenue"), donut: true });
                        assert.ok(pie.type === "chart" && pie.value.type === "pie" && pieEqual(chart.value, pie.value.value), "a pie as it was");
                        break;
                    }
                }
            }
            assert.deepEqual(numbered, ["c-column", "c-bar", "c-line", "c-area", "c-combo"]);
        }
    });

    test("the four steps chain — a record held before a placement held content is carried through all four to the entry `entry_layout` takes", () => {
        const first = carry(KEY, variant("page", {
            draft: { title: "Overview", cells: [before("c-kpi", "kpi_rail", 8n)] },
            live: some({ version: 3n, page: { title: "Overview (v3)", cells: [before("c-kpi", "kpi_rail")] } }),
        }));
        const cell = (span: bigint): AxesPage["cells"][number] =>
            ({ key: "c-kpi", row: "r1", through: none, span, height: some(96n), align: variant("stretch", null), title: some("Headline"), content: variant("component", "kpi_rail") });
        assertCarried(withAxes(KEY, withPublished(KEY, withFields(KEY, first))), {
            kind: variant("page", null), project: "ops", title: "Overview", tags: noTags(),
            draft: { title: "Overview", cells: [cell(8n)], filters: [] },
            live: some({ version: 3n, page: { title: "Overview (v3)", cells: [cell(12n)], filters: [] } }), published: true,
        });
        assert.ok(isTypeEqual(StudioEntryV4Type, stepTypes(Expr.type(Studio.migrations.entryLayout)).takes), "the entry it leaves is the one the step after takes");
    });

    test("a record that stops at `entry_published` is refused where it is declared: that step leaves the type the release before read", () => {
        assert.throws(() => e3.record("pages_before_axes", Studio.Types.Pages, {
            initial: Studio.value([]),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
            migrations: (migration) => [
                migration.rows("entry_fields", Studio.migrations.entryFields),
                migration.rows("entry_published", Studio.migrations.entryPublished),
            ],
        }), /^Error: e3\.record 'pages_before_axes' is declared as .+, but its last migration, 'entry_published', leaves it as /);
    });

    test("a record that stops at `chart_axes` is refused where it is declared: that step leaves the type the release before read (#1962)", () => {
        assert.throws(() => e3.record("pages_before_layout", Studio.Types.Pages, {
            initial: Studio.value([]),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
            migrations: (migration) => [
                migration.rows("entry_fields", Studio.migrations.entryFields),
                migration.rows("entry_published", Studio.migrations.entryPublished),
                migration.rows("chart_axes", Studio.migrations.chartAxes),
            ],
        }), /^Error: e3\.record 'pages_before_layout' is declared as .+, but its last migration, 'chart_axes', leaves it as /);
    });
});

describe("the pages record's migration steps, as a record declares them (#1669, #1759, #1894, #1960, #1962)", () => {
    test("the five steps, in order, leave the record as the type the Studio reads, so a solution lists them as its pages record's rows steps", () => {
        const pages = e3.record("pages", Studio.Types.Pages, {
            initial: Studio.value([]),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
            migrations: (migration) => [
                migration.rows("cell_content", Studio.migrations.cellContent),
                migration.rows("entry_fields", Studio.migrations.entryFields),
                migration.rows("entry_published", Studio.migrations.entryPublished),
                migration.rows("chart_axes", Studio.migrations.chartAxes),
                migration.rows("entry_layout", Studio.migrations.entryLayout),
            ],
        });
        assert.ok(isTypeEqual(pages.type, Studio.Types.Pages));
    });

    test("a record that never listed the first step — one first declared once a placement held content — lists the last four, which leave the type the Studio reads", () => {
        const pages = e3.record("pages_two_steps", Studio.Types.Pages, {
            initial: Studio.value([]),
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
        assert.ok(isTypeEqual(pages.type, Studio.Types.Pages));
    });

    test("a record first declared once an entry held its fields lists the last three steps", () => {
        const pages = e3.record("pages_two_last_steps", Studio.Types.Pages, {
            initial: Studio.value([]),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
            migrations: (migration) => [
                migration.rows("entry_published", Studio.migrations.entryPublished),
                migration.rows("chart_axes", Studio.migrations.chartAxes),
                migration.rows("entry_layout", Studio.migrations.entryLayout),
            ],
        });
        assert.ok(isTypeEqual(pages.type, Studio.Types.Pages));
    });

    test("a record first declared once an entry said whether it is published lists the last two steps", () => {
        const pages = e3.record("pages_last_two_steps", Studio.Types.Pages, {
            initial: Studio.value([]),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
            migrations: (migration) => [
                migration.rows("chart_axes", Studio.migrations.chartAxes),
                migration.rows("entry_layout", Studio.migrations.entryLayout),
            ],
        });
        assert.ok(isTypeEqual(pages.type, Studio.Types.Pages));
    });

    test("a record first declared once a chart held its axes lists the last step alone (#1962)", () => {
        const pages = e3.record("pages_one_step", Studio.Types.Pages, {
            initial: Studio.value([]),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
            migrations: (migration) => [migration.rows("entry_layout", Studio.migrations.entryLayout)],
        });
        assert.ok(isTypeEqual(pages.type, Studio.Types.Pages));
    });

    test("a record that stops at the step before the last is refused where it is declared: that step leaves the type the release before read", () => {
        assert.throws(() => e3.record("pages_before_published", Studio.Types.Pages, {
            initial: Studio.value([]),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
            migrations: (migration) => [migration.rows("entry_fields", Studio.migrations.entryFields)],
        }), /^Error: e3\.record 'pages_before_published' is declared as .+, but its last migration, 'entry_fields', leaves it as /);
    });

    test("a record that lists the first step alone is refused where it is declared: that step leaves the type the release before read", () => {
        assert.throws(() => e3.record("pages_first_step", Studio.Types.Pages, {
            initial: Studio.value([]),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
            migrations: (migration) => [migration.rows("cell_content", Studio.migrations.cellContent)],
        }), /^Error: e3\.record 'pages_first_step' is declared as .+, but its last migration, 'cell_content', leaves it as /);
    });

    test("each step takes what the one before leaves, and the last leaves the pages record's entry today — when the Studio's types move on this fails: before the step ships, bring its copies up to them; after, leave them and ship the step that carries its type on", () => {
        const first = stepTypes(Expr.type(Studio.migrations.cellContent));
        const second = stepTypes(Expr.type(Studio.migrations.entryFields));
        const third = stepTypes(Expr.type(Studio.migrations.entryPublished));
        const fourth = stepTypes(Expr.type(Studio.migrations.chartAxes));
        const last = stepTypes(Expr.type(Studio.migrations.entryLayout));
        assert.ok([first, second, third, fourth, last].every((step) => isTypeEqual(step.key, Studio.Types.Key)), "the key each takes is the pages record's key");
        assert.ok(isTypeEqual(second.takes, first.leaves), "the second takes the entry the first leaves");
        assert.ok(isTypeEqual(third.takes, second.leaves), "the third takes the entry the second leaves");
        assert.ok(isTypeEqual(fourth.takes, third.leaves), "the fourth takes the entry the third leaves");
        assert.ok(isTypeEqual(last.takes, fourth.leaves), "the fifth takes the entry the fourth leaves");
        assert.ok(isTypeEqual(last.leaves, Studio.Types.Entry), "the entry the last leaves is the pages record's entry");
    });

    test("a later form of an entry is another type: a record declared with it and these steps alone is refused where it is declared, so its release ships a step of its own", () => {
        // The pages record's type as a release that adds a kind of content would declare it: the last step still leaves
        // the type it shipped with, which is that type no longer.
        const WiderCell = StructType({ ...Studio.Types.Cell.fields, content: VariantType({ ...Studio.Types.Content.cases, embed: StringType }) });
        const WiderPage = StructType({ ...Studio.Types.Page.fields, cells: ArrayType(WiderCell) });
        const WiderEntry = StructType({ ...Studio.Types.Entry.fields, draft: WiderPage });
        assert.throws(() => e3.record("pages_wider", DictType(Studio.Types.Key, WiderEntry), {
            initial: new Map(),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
            migrations: (migration) => [
                migration.rows("cell_content", Studio.migrations.cellContent),
                migration.rows("entry_fields", Studio.migrations.entryFields),
                migration.rows("entry_published", Studio.migrations.entryPublished),
                migration.rows("chart_axes", Studio.migrations.chartAxes),
                migration.rows("entry_layout", Studio.migrations.entryLayout),
            ],
        }), /^Error: e3\.record 'pages_wider' is declared as .+, but its last migration, 'entry_layout', leaves it as /);
    });
});

describe("Studio.migrations.entryLayout (#1962)", () => {
    type StoredEntry = ValueTypeOf<typeof StudioEntryV4Type>;
    type StoredCell = StoredEntry["draft"]["cells"][number];
    type LaidEntry = ValueTypeOf<typeof StudioEntryV5Type>;
    type LaidPage = LaidEntry["draft"];
    type LaidCell = LaidPage["cells"][number];
    type Size = LaidCell["width"];

    const sameLaid = equalFor(StudioEntryV5Type);
    const printLaid = printFor(StudioEntryV5Type);
    const sameLaidPage = equalFor(StudioEntryV5Type.fields.draft);

    /** A placement as `chart_axes` leaves it, holding a component of its own key: its row, span, px height, alignment, and the row it reaches. */
    const stored = (key: string, row: string, span: bigint, height: bigint | null, align: "top" | "center" | "stretch", through?: string): StoredCell => ({
        key, row, through: through === undefined ? none : some(through), span, height: height === null ? none : some(height),
        align: variant(align, null), title: none, content: variant("component", key),
    });
    /** The sizes the step writes. */
    const share = (p: number): Size => variant("share", p);
    const fixed = (px: bigint): Size => variant("fixed", px);
    const content: Size = variant("content", null);
    /** A placement as the step leaves it: in a group, or on the page where `parent` is null. */
    const tile = (key: string, parent: string | null, width: Size, height: Size): LaidCell =>
        ({ key, parent: parent === null ? none : some(parent), width, height, title: none, content: variant("component", key) });
    /** A group as the step makes it. */
    const group = (key: string, parent: string | null, direction: "across" | "down", width: Size, height: Size): LaidCell =>
        ({ key, parent: parent === null ? none : some(parent), width, height, title: none, content: variant("group", variant(direction, null)) });

    /** A page never published, of these placements, as `chart_axes` leaves it. */
    const entryOf = (cells: StoredCell[]): StoredEntry =>
        ({ kind: variant("page", null), project: "ops", title: "Page", tags: noTags(), draft: { title: "Page", cells, filters: [] }, live: none, published: false });
    /** Holds an entry carried to the one expected. */
    const assertLaid = (carried: LaidEntry, expected: LaidEntry) =>
        assert.ok(sameLaid(carried, expected), `got ${printLaid(carried)}, expected ${printLaid(expected)}`);
    /** Holds a page of these placements to the placements expected, everything else of its entry as it was. */
    const assertCells = (cells: StoredCell[], expected: LaidCell[]) =>
        assertLaid(withLayout(KEY, entryOf(cells)), {
            kind: variant("page", null), project: "ops", title: "Page", tags: noTags(), draft: { title: "Page", cells: expected, filters: [] }, live: none, published: false,
        });

    // ---------- Reference 2's worked examples ----------

    test("A: a list reaching two rows beside a table over a chart — cut between columns, the list as tall as what it reaches", () => {
        assertCells([
            stored("d-tickets", "detail", 3n, null, "stretch", "trend"),
            stored("d-messages", "detail", 9n, 220n, "stretch"),
            stored("d-response", "trend", 9n, 220n, "stretch"),
        ], [
            group("run-detail", null, "across", share(100), share(100)),
            tile("d-tickets", "run-detail", share(300 / 12), share(100)),
            group("run-detail-1", "run-detail", "down", share(900 / 12), share(100)),
            tile("d-messages", "run-detail-1", share(100), fixed(220n)),
            tile("d-response", "run-detail-1", share(100), fixed(220n)),
        ]);
    });

    test("B: rows of stretched tiles with no heights, the last row not stretched", () => {
        assertCells([
            stored("o-kpi", "r1", 12n, null, "top"),
            stored("o-trend", "r2", 8n, null, "stretch"),
            stored("o-bars", "r2", 4n, null, "stretch"),
            stored("o-board", "r3", 12n, null, "top"),
        ], [
            group("page", null, "down", share(100), share(100)),
            tile("o-kpi", "page", share(100), content),
            group("row-r2", "page", "across", share(100), content),
            tile("o-trend", "row-r2", share(800 / 12), share(100)),
            tile("o-bars", "row-r2", share(400 / 12), share(100)),
            tile("o-board", "page", share(100), content),
        ]);
    });

    test("C: px heights, a stretched cell beside one, and a last row that fills", () => {
        assertCells([
            stored("s-note", "r1", 12n, null, "top"),
            stored("s-revenue", "r2", 8n, 240n, "top"),
            stored("s-top", "r2", 4n, 240n, "stretch"),
            stored("s-kpi", "r3", 12n, null, "top"),
            stored("s-reasons", "r4", 8n, 220n, "top"),
            stored("s-returned", "r4", 4n, null, "stretch"),
        ], [
            group("page", null, "down", share(100), share(100)),
            tile("s-note", "page", share(100), content),
            group("row-r2", "page", "across", share(100), content),
            tile("s-revenue", "row-r2", share(800 / 12), fixed(240n)),
            tile("s-top", "row-r2", share(400 / 12), fixed(240n)),
            tile("s-kpi", "page", share(100), content),
            group("row-r4", "page", "across", share(100), share(100)),
            tile("s-reasons", "row-r4", share(800 / 12), fixed(220n)),
            tile("s-returned", "row-r4", share(400 / 12), share(100)),
        ]);
    });

    test("D: a stretched cell with a px height beside taller and shorter ones; a row short of 12; a row that wraps", () => {
        assertCells([
            stored("a", "r1", 4n, 200n, "stretch"),
            stored("b", "r1", 4n, 320n, "stretch"),
            stored("c", "r1", 2n, null, "stretch"),
            stored("d", "r2", 8n, null, "top"),
            stored("e", "r2", 6n, 160n, "center"),
            stored("f", "r2", 6n, null, "top"),
        ], [
            group("page", null, "down", share(100), share(100)),
            group("row-r1", "page", "across", share(100), content),
            tile("a", "row-r1", share(400 / 12), share(100)),
            tile("b", "row-r1", share(400 / 12), fixed(320n)),
            tile("c", "row-r1", share(200 / 12), share(100)),
            tile("d", "page", share(800 / 12), content),
            group("row-r2-2", "page", "across", share(100), content),
            tile("e", "row-r2-2", share(600 / 12), fixed(160n)),
            tile("f", "row-r2-2", share(600 / 12), content),
        ]);
    });

    test("E: two reaches, one from the second row — cut between columns, then between lines", () => {
        assertCells([
            stored("side", "r1", 3n, null, "stretch", "r3"),
            stored("top", "r1", 9n, 200n, "top"),
            stored("mid", "r2", 4n, null, "top", "r3"),
            stored("m2", "r2", 5n, 180n, "top"),
            stored("low", "r3", 5n, null, "stretch"),
        ], [
            group("run-r1", null, "across", share(100), share(100)),
            tile("side", "run-r1", share(300 / 12), share(100)),
            group("run-r1-1", "run-r1", "down", share(900 / 12), share(100)),
            tile("top", "run-r1-1", share(100), fixed(200n)),
            group("run-r1-2", "run-r1-1", "across", share(100), share(100)),
            tile("mid", "run-r1-2", share(400 / 9), share(100)),
            group("run-r1-3", "run-r1-2", "down", share(500 / 9), share(100)),
            tile("m2", "run-r1-3", share(100), fixed(180n)),
            tile("low", "run-r1-3", share(100), share(100)),
        ]);
    });

    test("F: a run no straight line divides — the last reaching cell keeps to its own line", () => {
        assertCells([
            stored("a", "r1", 8n, 120n, "top"),
            stored("b", "r1", 4n, null, "stretch", "r2"),
            stored("c", "r2", 4n, null, "stretch", "r3"),
            stored("d", "r2", 4n, 120n, "top"),
            stored("e", "r3", 8n, 120n, "top"),
        ], [
            group("run-r1", null, "down", share(100), share(100)),
            group("run-r1-1", "run-r1", "across", share(100), content),
            group("run-r1-2", "run-r1-1", "down", share(800 / 12), share(100)),
            tile("a", "run-r1-2", share(100), fixed(120n)),
            group("run-r1-3", "run-r1-2", "across", share(100), content),
            tile("c", "run-r1-3", share(50), share(100)),
            tile("d", "run-r1-3", share(50), fixed(120n)),
            tile("b", "run-r1-1", share(400 / 12), share(100)),
            tile("e", "run-r1", share(800 / 12), fixed(120n)),
        ]);
    });

    test("G: a key a placement already holds — the group takes the next free one", () => {
        assertCells([
            stored("page", "r1", 12n, null, "top"),
            stored("row-r2", "r2", 6n, null, "top"),
            stored("x", "r2", 6n, null, "top"),
        ], [
            group("page-1", null, "down", share(100), share(100)),
            tile("page", "page-1", share(100), content),
            group("row-r2-1", "page-1", "across", share(100), content),
            tile("row-r2", "row-r2-1", share(50), content),
            tile("x", "row-r2-1", share(50), content),
        ]);
    });

    // ---------- The specification's section 3, a test a row ----------

    test("rows, top to bottom, are the children of a `down` group keyed `page`, both sizes `share(100)`; a page of one line has none", () => {
        assertCells([stored("a", "r1", 12n, null, "top"), stored("b", "r2", 12n, null, "top")], [
            group("page", null, "down", share(100), share(100)),
            tile("a", "page", share(100), content),
            tile("b", "page", share(100), content),
        ]);
        assertCells([stored("a", "r1", 6n, null, "top"), stored("b", "r1", 6n, null, "top")], [
            group("row-r1", null, "across", share(100), content),
            tile("a", "row-r1", share(50), content),
            tile("b", "row-r1", share(50), content),
        ]);
    });

    test("a row's line of two cells or more is an `across` group `row-<row key>`, a wrapped row's later lines `row-<row key>-2`, width `share(100)`, height `content`", () => {
        assertCells([
            stored("a", "r1", 8n, null, "top"), stored("b", "r1", 8n, null, "top"), stored("c", "r1", 4n, null, "top"), stored("x", "r2", 12n, null, "top"),
        ], [
            group("page", null, "down", share(100), share(100)),
            tile("a", "page", share(800 / 12), content),
            group("row-r1-2", "page", "across", share(100), content),
            tile("b", "row-r1-2", share(800 / 12), content),
            tile("c", "row-r1-2", share(400 / 12), content),
            tile("x", "page", share(100), content),
        ]);
    });

    test("a line of one cell is the cell itself, in the `page` group", () => {
        assertCells([stored("a", "r1", 6n, null, "top"), stored("b", "r2", 12n, null, "top")], [
            group("page", null, "down", share(100), share(100)),
            tile("a", "page", share(50), content),
            tile("b", "page", share(100), content),
        ]);
    });

    test("a span of s is a width of `share(s × 100 / 12)`, and a row short of 12 keeps its end empty", () => {
        assertCells([stored("a", "r1", 3n, null, "top"), stored("b", "r1", 6n, null, "top"), stored("x", "r2", 12n, null, "top")], [
            group("page", null, "down", share(100), share(100)),
            group("row-r1", "page", "across", share(100), content),
            tile("a", "row-r1", share(25), content),
            tile("b", "row-r1", share(50), content),
            tile("x", "page", share(100), content),
        ]);
    });

    test("a px height not stretched is a `fixed` height, to the nearest cell and one cell at least", () => {
        assertCells([stored("a", "r1", 6n, 230n, "top"), stored("b", "r1", 6n, 225n, "center"), stored("x", "r2", 12n, 5n, "top")], [
            group("page", null, "down", share(100), share(100)),
            group("row-r1", "page", "across", share(100), content),
            tile("a", "row-r1", share(50), fixed(240n)),
            tile("b", "row-r1", share(50), fixed(220n)),
            tile("x", "page", share(100), fixed(20n)),
        ]);
    });

    test("no px height, not stretched, is a `content` height", () => {
        assertCells([stored("a", "r1", 6n, null, "top"), stored("b", "r1", 6n, null, "center"), stored("x", "r2", 12n, null, "top")], [
            group("page", null, "down", share(100), share(100)),
            group("row-r1", "page", "across", share(100), content),
            tile("a", "row-r1", share(50), content),
            tile("b", "row-r1", share(50), content),
            tile("x", "page", share(100), content),
        ]);
    });

    test("stretched with no px height is `share(100)`: as tall as its line", () => {
        assertCells([stored("a", "r1", 6n, null, "stretch"), stored("b", "r1", 6n, 240n, "top"), stored("x", "r2", 12n, null, "top")], [
            group("page", null, "down", share(100), share(100)),
            group("row-r1", "page", "across", share(100), content),
            tile("a", "row-r1", share(50), share(100)),
            tile("b", "row-r1", share(50), fixed(240n)),
            tile("x", "page", share(100), content),
        ]);
    });

    test("stretched with a px height is `fixed` where no cell of its line has a greater one, else `share(100)`", () => {
        assertCells([
            stored("a", "r1", 4n, 200n, "stretch"), stored("b", "r1", 4n, 320n, "stretch"), stored("c", "r1", 4n, null, "top"), stored("x", "r2", 12n, null, "top"),
        ], [
            group("page", null, "down", share(100), share(100)),
            group("row-r1", "page", "across", share(100), content),
            tile("a", "row-r1", share(400 / 12), share(100)),
            tile("b", "row-r1", share(400 / 12), fixed(320n)),
            tile("c", "row-r1", share(400 / 12), content),
            tile("x", "page", share(100), content),
        ]);
    });

    test("a cell alone on its line is `fixed` or `content`, whatever its alignment", () => {
        assertCells([stored("a", "r1", 12n, null, "stretch"), stored("b", "r2", 12n, 200n, "stretch"), stored("x", "r3", 12n, null, "top")], [
            group("page", null, "down", share(100), share(100)),
            tile("a", "page", share(100), content),
            tile("b", "page", share(100), fixed(200n)),
            tile("x", "page", share(100), content),
        ]);
    });

    test("the page's last line, a cell of it stretched with no px height, takes the room left; a cell with a px height keeps it", () => {
        assertCells([stored("a", "r1", 12n, null, "top"), stored("b", "r2", 6n, null, "stretch"), stored("c", "r2", 6n, 200n, "stretch")], [
            group("page", null, "down", share(100), share(100)),
            tile("a", "page", share(100), content),
            group("row-r2", "page", "across", share(100), share(100)),
            tile("b", "row-r2", share(50), share(100)),
            tile("c", "row-r2", share(50), fixed(200n)),
        ]);
        assertCells([stored("a", "r1", 12n, null, "top"), stored("b", "r2", 12n, null, "stretch")], [
            group("page", null, "down", share(100), share(100)),
            tile("a", "page", share(100), content),
            tile("b", "page", share(100), share(100)),
        ]);
        assertCells([stored("a", "r1", 12n, null, "top"), stored("b", "r2", 12n, 300n, "stretch")], [
            group("page", null, "down", share(100), share(100)),
            tile("a", "page", share(100), content),
            tile("b", "page", share(100), fixed(300n)),
        ]);
    });

    test("a run is cut by straight lines into nested groups `run-<first row key>`, `-1`: a cell that reaches is `share(100)` high beside a `down` group of what it reaches", () => {
        assertCells([
            stored("side", "r1", 4n, null, "top", "r2"), stored("p", "r1", 8n, 120n, "top"), stored("q", "r2", 8n, null, "top"), stored("x", "r3", 12n, null, "top"),
        ], [
            group("page", null, "down", share(100), share(100)),
            group("run-r1", "page", "across", share(100), content),
            tile("side", "run-r1", share(400 / 12), share(100)),
            group("run-r1-1", "run-r1", "down", share(800 / 12), share(100)),
            tile("p", "run-r1-1", share(100), fixed(120n)),
            tile("q", "run-r1-1", share(100), content),
            tile("x", "page", share(100), content),
        ]);
    });

    test("a run no straight line divides: the last reaching cell in the page's order keeps to its own line, and the run is cut again", () => {
        assertCells([
            stored("a", "r1", 4n, 200n, "top", "r2"), stored("b", "r1", 4n, null, "top"), stored("c", "r2", 6n, null, "top", "r3"), stored("d", "r3", 8n, null, "stretch"),
        ], [
            group("run-r1", null, "down", share(100), share(100)),
            group("run-r1-1", "run-r1", "across", share(800 / 12), content),
            tile("a", "run-r1-1", share(50), fixed(200n)),
            tile("b", "run-r1-1", share(50), content),
            group("run-r1-2", "run-r1", "across", share(100), share(100)),
            tile("c", "run-r1-2", share(50), content),
            tile("d", "run-r1-2", share(50), share(100)),
        ]);
    });

    // ---------- What the step carries ----------

    test("a page whose draft is its published version converts to a draft that is its published version, everything else as it was", () => {
        const cells = [stored("o-kpi", "r1", 12n, null, "top"), stored("o-trend", "r2", 8n, null, "stretch"), stored("o-bars", "r2", 4n, null, "stretch")];
        const page = { title: "Overview", cells, filters: [{ key: "f-region", source: "orders", where: jq(`.region == "North"`) }] };
        const laid = withLayout(KEY, { kind: variant("page", null), project: "ops", title: "Overview", tags: noTags(), draft: page, live: some({ version: 3n, page }), published: true });
        const laidPage: LaidPage = {
            title: "Overview",
            cells: [
                group("page", null, "down", share(100), share(100)),
                tile("o-kpi", "page", share(100), content),
                group("row-r2", "page", "across", share(100), share(100)),
                tile("o-trend", "row-r2", share(800 / 12), share(100)),
                tile("o-bars", "row-r2", share(400 / 12), share(100)),
            ],
            filters: page.filters,
        };
        assertLaid(laid, { kind: variant("page", null), project: "ops", title: "Overview", tags: noTags(), draft: laidPage, live: some({ version: 3n, page: laidPage }), published: true });
        assert.ok(laid.live.type === "some" && sameLaidPage(laid.draft, laid.live.value.page), "the draft is still its published version");
    });

    test("an empty page converts to an empty page", () => {
        assertCells([], []);
    });

    test("the five steps chain — a record held before a placement held content is carried through all five to the entry every write builds, the Studio's own", () => {
        const first = carry(KEY, variant("page", {
            draft: { title: "Overview", cells: [before("c-kpi", "kpi_rail", 8n)] },
            live: some({ version: 3n, page: { title: "Overview (v3)", cells: [before("c-kpi", "kpi_rail")] } }),
        }));
        // One placement alone on its line, 96 px high: the nearest cell, 100 px.
        const cell = (width: Size): LaidCell => ({ ...tile("c-kpi", null, width, fixed(100n)), title: some("Headline"), content: variant("component", "kpi_rail") });
        const carried = withLayout(KEY, withAxes(KEY, withPublished(KEY, withFields(KEY, first))));
        assertLaid(carried, build(
            KEY, variant("page", null), { title: "Overview", cells: [cell(share(800 / 12))], filters: [] },
            some({ version: 3n, page: { title: "Overview (v3)", cells: [cell(share(100))], filters: [] } }), noTags(),
        ));
        assert.ok(isTypeEqual(StudioEntryV5Type, Studio.Types.Entry), "the entry it leaves is the pages record's entry");
    });

    test("a template, with no published version, is carried: its draft converted, a placement's title and what it holds as they were", () => {
        const text = vis.text("Read the month's revenue against the quarter's goal.", "Notes");
        const kpi = vis.of("orders", vis.kpi({ value: vis.sum("revenue") }));
        const cells: StoredCell[] = [
            { ...stored("t-note", "r1", 6n, null, "top"), title: some("Notes"), content: storedContent(text) },
            { ...stored("t-kpi", "r1", 6n, 160n, "top"), content: storedContent(kpi) },
        ];
        const template: StoredEntry = { kind: variant("template", null), project: "retail", title: "Starter", tags: noTags(), draft: { title: "Starter", cells, filters: [] }, live: none, published: false };
        assertLaid(withLayout({ project: "retail", page: "tpl-starter" }, template), {
            kind: variant("template", null), project: "retail", title: "Starter", tags: noTags(), live: none, published: false,
            draft: {
                title: "Starter",
                cells: [
                    group("row-r1", null, "across", share(100), content),
                    { ...tile("t-note", "row-r1", share(50), content), title: some("Notes"), content: text },
                    { ...tile("t-kpi", "row-r1", share(50), fixed(160n)), content: kpi },
                ],
                filters: [],
            },
        });
    });
});
