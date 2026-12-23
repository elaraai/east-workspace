/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The pages record's migrations (#1669, #1759, #1894, #1960, #1962) — the steps a
 * solution lists in its record's `migrations`, in order, so a deploy carries a
 * workspace's pages from the type an earlier release stored them as to the
 * one this release reads.
 *
 * ```ts
 * export const pages = e3.record("pages", Studio.Types.Pages, {
 *     initial: Studio.value([]),
 *     mutations: (mutation) => ({ patch: mutation.patch() }),
 *     migrations: (migration) => [
 *         migration.rows("entry_fields", Studio.migrations.entryFields),
 *         migration.rows("entry_published", Studio.migrations.entryPublished),
 *         migration.rows("chart_axes", Studio.migrations.chartAxes),
 *         migration.rows("entry_layout", Studio.migrations.entryLayout),
 *     ],
 * });
 * ```
 *
 * **Which steps a record lists.** e3 keeps the names of the steps a record
 * has applied, and a deploy runs the ones after them, from the first the
 * record lists that it has not applied. So a record lists a release's step
 * after the steps it listed before, and no others:
 *
 * - a record first declared once a placement held content has applied no
 *   step, and holds the form `entry_fields` takes: it lists `entry_fields`,
 *   then `entry_published`, then `chart_axes`, then `entry_layout`, as above;
 * - a record that listed `cell_content` lists `entry_fields` after it, then
 *   `entry_published`, then `chart_axes`, then `entry_layout`;
 * - a record that never listed a step and still holds the form before
 *   `cell_content`, a placement a component's key — its solution skipped the
 *   release that shipped that step — lists `cell_content`, then
 *   `entry_fields`, then `entry_published`, then `chart_axes`, then
 *   `entry_layout`;
 * - a record first declared once an entry held its fields, which listed no
 *   step, lists `entry_published`, then `chart_axes`, then `entry_layout`;
 * - a record first declared once an entry said whether it is published,
 *   which listed no step, lists `chart_axes`, then `entry_layout`;
 * - a record first declared once a chart held its axes, which listed no
 *   step, lists `entry_layout` alone.
 *
 * What decides is the form the workspace's record holds. Listing
 * `cell_content` on a record first declared at the content form has the
 * deploy refused: the record has applied none, so the deploy starts at that
 * step, which takes entries of a form the record never held. Listing
 * `entry_fields` alone on a record still at the form before it is refused the
 * same way. Either way the workspace keeps what it held.
 *
 * A step's types are frozen as they were released: the type it takes and the
 * type it leaves never change, whatever the pages record's type becomes after
 * it. So each is spelled out here, a copy of what the Studio declared when the
 * step shipped, and none is read from the types the Studio declares now. A
 * release that changes the pages record's type adds a step that takes the type
 * the last one leaves, and spells out its own.
 *
 * Every type the Studio declares is copied, and the snap grid's alignment,
 * size and direction with them. A date's resolution, a value's format, a status colour, a deck's
 * layout and jq are east's and east-ui's own wires, read here by name: a
 * change of one changes every record that holds it, and is those packages' to
 * migrate.
 *
 * @packageDocumentation
 */

import {
    ArrayType,
    BooleanType,
    DateTimeType,
    DictType,
    East,
    FloatType,
    IntegerType,
    JqType,
    NullType,
    OptionType,
    SetType,
    StringType,
    StructType,
    VariantType,
    none,
    some,
    variant,
} from "@elaraai/east";
import { Deck, StatusTokenType, TimeResolutionType } from "@elaraai/east-ui";
import { ChartCurveType, ValueFormatType } from "@elaraai/east-ui/internal";

// ============================================================================
// The pages record's type as `cell_content` leaves it — frozen
// ============================================================================
//
// A copy, never edited: the pages record's type the release that shipped
// `cell_content` read, and the type `entry_fields` takes.

/** A page's key. */
const KeyV1 = StructType({ project: StringType, page: StringType });
/** Where a placement sits in a taller row. */
const AlignV1 = VariantType({ top: NullType, center: NullType, stretch: NullType });

/** One value of a visual. */
const ValueV1 = StructType({
    measure: VariantType({
        count: NullType,
        sum: StringType,
        mean: StringType,
        min: StringType,
        max: StringType,
        distinct: StringType,
        ratio: StructType({ of: StringType, per: StringType }),
    }),
    label: OptionType(StringType),
    period: VariantType({ current: NullType, previous: NullType, year_ago: NullType }),
    goal: OptionType(FloatType),
    better: VariantType({ higher: NullType, lower: NullType }),
    format: OptionType(ValueFormatType),
});
/** What a visual groups its rows by. */
const GroupV1 = StructType({
    field: StringType,
    bucket: OptionType(TimeResolutionType),
    sort: VariantType({ natural: NullType, high: NullType, low: NullType, label: NullType }),
    top: OptionType(IntegerType),
});
/** How a chart's series stack. */
const StackV1 = VariantType({ none: NullType, stacked: NullType, percent: NullType });
/** Whether a chart draws its legend. */
const LegendV1 = VariantType({ auto: NullType, hidden: NullType });
/** A chart of series along one axis. */
const SeriesV1 = StructType({ x: GroupV1, values: ArrayType(ValueV1), split: OptionType(StringType), stack: StackV1, legend: LegendV1 });
/** A combo chart's value, and the axis it reads against. */
const AxisValueV1 = StructType({ value: ValueV1, right: BooleanType });
/** What a visual draws. */
const ViewV1 = VariantType({
    kpi: StructType({ value: ValueV1, compare: OptionType(ValueV1), trend: OptionType(StringType) }),
    chart: VariantType({
        column: SeriesV1,
        bar: SeriesV1,
        line: SeriesV1,
        area: SeriesV1,
        combo: StructType({ x: GroupV1, columns: ArrayType(AxisValueV1), lines: ArrayType(AxisValueV1), stack: StackV1, legend: LegendV1 }),
        scatter: StructType({ point: StringType, x: ValueV1, y: ValueV1, split: OptionType(StringType), legend: LegendV1 }),
        pie: StructType({ slice: GroupV1, value: ValueV1, donut: BooleanType, legend: VariantType({ values: NullType, names: NullType, hidden: NullType }) }),
    }),
    table: VariantType({
        records: StructType({ columns: ArrayType(StringType), sort: OptionType(StringType), descending: BooleanType }),
        summary: StructType({ rows: ArrayType(GroupV1), values: ArrayType(ValueV1), total: BooleanType }),
        pivot: StructType({ rows: GroupV1, columns: GroupV1, value: ValueV1, heat: BooleanType }),
    }),
    list: StructType({ item: GroupV1, caption: OptionType(StringType), values: ArrayType(ValueV1), bar: BooleanType }),
});
/** What a placement holds: a component's key, a visual or a text block. */
const ContentV1 = VariantType({
    component: StringType,
    visual: StructType({
        source: StringType,
        where: OptionType(JqType),
        view: ViewV1,
        click: VariantType({ select: NullType, filter: NullType, open: KeyV1, none: NullType }),
        follow: OptionType(StructType({
            leader: StringType,
            from: StringType,
            to: StringType,
            empty: VariantType({ all: NullType, prompt: NullType }),
        })),
    }),
    text: StructType({ heading: OptionType(StringType), body: StringType }),
});
/** One of a page's starting filters. */
const PageFilterV1 = StructType({ key: StringType, source: StringType, where: JqType });
/** A page's layout: its title, its placements and its starting filters. */
const PageV1 = StructType({
    title: StringType,
    cells: ArrayType(StructType({
        key: StringType,
        row: StringType,
        span: IntegerType,
        height: OptionType(IntegerType),
        align: AlignV1,
        title: OptionType(StringType),
        content: ContentV1,
    })),
    filters: ArrayType(PageFilterV1),
});
/** A published version of a page. */
const LiveV1 = StructType({ version: IntegerType, page: PageV1 });

const EntryV1Impl = VariantType({
    page: StructType({ draft: PageV1, live: OptionType(LiveV1) }),
    template: PageV1,
});
type EntryV1Impl = typeof EntryV1Impl;

/**
 * Type representing one entry of the pages record as `cell_content` leaves it.
 *
 * @remarks
 * An interface, so the step's type refers to it by name in declaration output
 * rather than spelling it out, which is past the length TypeScript will
 * serialize (TS7056).
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the empty interface is the point: it attaches a symbol the declaration emitter can reference by name
export interface StudioEntryV1Type extends EntryV1Impl {}

/**
 * One entry of the pages record as `cell_content` leaves it: the first type
 * whose placements hold content. Frozen — see the module docs.
 */
export const StudioEntryV1Type: StudioEntryV1Type = EntryV1Impl;

// ============================================================================
// cell_content — a placement's component key becomes its content
// ============================================================================

/** A placement as it was stored before a placement held content: a component's key. */
const CellBeforeContentType = StructType({
    key: StringType,
    row: StringType,
    span: IntegerType,
    height: OptionType(IntegerType),
    align: AlignV1,
    title: OptionType(StringType),
    component: StringType,
});

/** A page's layout, of such placements. */
const PageBeforeContentType = StructType({ title: StringType, cells: ArrayType(CellBeforeContentType) });

/** One entry of the pages record, of such layouts. */
const EntryBeforeContentType = VariantType({
    page: StructType({
        draft: PageBeforeContentType,
        live: OptionType(StructType({ version: IntegerType, page: PageBeforeContentType })),
    }),
    template: PageBeforeContentType,
});

/**
 * Carries one entry of the pages record to the type whose placements hold
 * content: every placement's component key becomes `component(key)`, in a
 * page's draft, its live version and a template; each starts with no
 * starting filters; and nothing else changes.
 *
 * @remarks
 * A solution lists it as a rows step of its pages record:
 * `migration.rows("cell_content", Studio.migrations.cellContent)`. A workspace
 * applies it once, at the deploy that brings the release in. It leaves an
 * entry as {@link StudioEntryV1Type}, whatever the pages record's type is now:
 * the step after it, {@link entryFields}, takes it from there.
 */
export const cellContent = East.function(
    [KeyV1, EntryBeforeContentType],
    StudioEntryV1Type,
    ($, _key, entry) => {
        const carried = $.const(East.function([PageBeforeContentType], PageV1, (_$2, page) => ({
            title: page.title,
            cells: page.cells.map((_$3, cell) => ({
                key: cell.key,
                row: cell.row,
                span: cell.span,
                height: cell.height,
                align: cell.align,
                title: cell.title,
                content: East.value(variant("component", cell.component), ContentV1),
            })),
            filters: East.value([], ArrayType(PageFilterV1)),
        })));
        return entry.match({
            page: (_$2, held) => East.value(variant("page", {
                draft: carried(held.draft),
                live: held.live.match({
                    some: (_$3, live) => East.value(some({ version: live.version, page: carried(live.page) }), OptionType(LiveV1)),
                    none: (_$3) => East.value(none, OptionType(LiveV1)),
                }),
            }), StudioEntryV1Type),
            template: (_$2, layout) => East.value(variant("template", carried(layout)), StudioEntryV1Type),
        });
    },
);

// ============================================================================
// The pages record's type as `entry_fields` leaves it — frozen
// ============================================================================
//
// A copy, never edited: the pages record's type the release that shipped
// `entry_fields` read, and the type `entry_published` takes. A layout and a
// published version are as `cell_content` left them, and are read from its
// copy.

const EntryV2Impl = StructType({
    kind: VariantType({ page: NullType, template: NullType }),
    project: StringType,
    title: StringType,
    tags: SetType(StringType),
    draft: PageV1,
    live: OptionType(LiveV1),
});
type EntryV2Impl = typeof EntryV2Impl;

/**
 * Type representing one entry of the pages record as `entry_fields` leaves it.
 *
 * @remarks
 * An interface, for the reason {@link StudioEntryV1Type} is one.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the empty interface is the point: it attaches a symbol the declaration emitter can reference by name
export interface StudioEntryV2Type extends EntryV2Impl {}

/**
 * One entry of the pages record as `entry_fields` leaves it: the first type
 * whose entries hold what they are, their project, their title and their tags
 * as fields of their own. Frozen — see the module docs.
 */
export const StudioEntryV2Type: StudioEntryV2Type = EntryV2Impl;

// ============================================================================
// entry_fields — an entry holds its kind, project, title and tags
// ============================================================================

/**
 * Carries one entry of the pages record to the type whose entries hold their
 * fields (#1759): a page keeps its draft and its published version, and a
 * template's layout becomes its draft with no published version; each is
 * what it was — a page or a template — under its key's project and its
 * layout's title, with no tags; and nothing else changes.
 *
 * @remarks
 * A solution lists it as a rows step of its pages record,
 * `migration.rows("entry_fields", Studio.migrations.entryFields)`: alone
 * where the record was first declared once a placement held content, and
 * after `cell_content` where it lists that step or still holds the form
 * before it (the module docs say why).
 * A workspace applies it once, at the deploy that brings the release in. It
 * takes an entry as {@link StudioEntryV1Type} and leaves it as
 * {@link StudioEntryV2Type}, whatever the pages record's type is now: the
 * step after it, {@link entryPublished}, takes it from there.
 */
export const entryFields = East.function(
    [KeyV1, StudioEntryV1Type],
    StudioEntryV2Type,
    (_$, key, entry) => entry.match({
        page: (_$2, held) => East.value({
            kind: variant("page", null),
            project: key.project,
            title: held.draft.title,
            tags: new Set<string>(),
            draft: held.draft,
            live: held.live,
        }, StudioEntryV2Type),
        template: (_$2, layout) => East.value({
            kind: variant("template", null),
            project: key.project,
            title: layout.title,
            tags: new Set<string>(),
            draft: layout,
            live: none,
        }, StudioEntryV2Type),
    }),
);

// ============================================================================
// The pages record's type as `entry_published` leaves it — frozen
// ============================================================================
//
// A copy, never edited: the pages record's type the release that shipped
// `entry_published` read, and the type `chart_axes` takes. A layout, a
// placement, what it holds, a visual and its view are copied here as the
// Studio declared them, and the step carries the form `entry_fields` left
// into them. What is
// as `cell_content` left it — a key, an alignment, a value, a group, a
// stack, a legend, a chart of series, a scatter, a pie, a table, a list, a
// KPI, what a click does, what a visual follows, a text block and a starting
// filter — is read from its copy. A deck (#1879) is a view no form before
// held, so no placement is carried into one; its status colour and its
// layout are east-ui's own wires, read by name.

/** One value of a deck's status field: the theme's status colour its tag is drawn in, and whether it pulses. */
const DeckStatusV3 = StructType({ value: StringType, color: StatusTokenType, pulse: BooleanType });
/** A deck: a card an item, its caption, its metrics, its status and their colours, its fill, its group and its layout. */
const DeckV3 = StructType({
    item: GroupV1,
    caption: OptionType(StringType),
    values: ArrayType(ValueV1),
    status: OptionType(StringType),
    read: VariantType({ latest: NullType, ranked: NullType }),
    statuses: ArrayType(DeckStatusV3),
    fill: OptionType(ValueV1),
    group: OptionType(StringType),
    layout: Deck.Types.Layout,
});

/** How a combo's series looks: each part `none` as its mark draws it (#1873). */
const SeriesStyleV3 = StructType({
    color: OptionType(StringType),
    opacity: OptionType(FloatType),
    width: OptionType(FloatType),
    dash: OptionType(VariantType({ dashed: NullType, dotted: NullType, solid: NullType })),
    curve: OptionType(ChartCurveType),
    size: OptionType(FloatType),
    fill: OptionType(FloatType),
});
/** One series of a combo chart, each drawn on its own (#1873). */
const ComboSeriesV3 = StructType({
    value: ValueV1,
    high: OptionType(ValueV1),
    mark: VariantType({ area: NullType, band: NullType, column: NullType, line: NullType, line_points: NullType, points: NullType }),
    right: BooleanType,
    style: SeriesStyleV3,
    legend: BooleanType,
    split: OptionType(StructType({ field: StringType, styles: DictType(StringType, SeriesStyleV3) })),
});
/** A combo chart: its series, in the order they are drawn (#1873). */
const ComboV3 = StructType({ x: GroupV1, series: ArrayType(ComboSeriesV3), stack: StackV1, legend: LegendV1 });

/** A chart, by its kind. */
const ChartV3 = VariantType({
    column: SeriesV1,
    bar: SeriesV1,
    line: SeriesV1,
    area: SeriesV1,
    combo: ComboV3,
    scatter: ViewV1.cases.chart.cases.scatter,
    pie: ViewV1.cases.chart.cases.pie,
});
/** What a visual draws. */
const ViewV3 = VariantType({
    kpi: ViewV1.cases.kpi,
    chart: ChartV3,
    table: ViewV1.cases.table,
    list: ViewV1.cases.list,
    deck: DeckV3,
});
/** A visual: its source, its own filter, its view, what a click does and what it follows. */
const VisualV3 = StructType({ ...ContentV1.cases.visual.fields, view: ViewV3 });
/** What a placement holds: a component's key, a visual or a text block. */
const ContentV3 = VariantType({ component: StringType, visual: VisualV3, text: ContentV1.cases.text });
/** One placement of a layout: the last row it reaches down the page, too (#1868). */
const CellV3 = StructType({
    key: StringType,
    row: StringType,
    through: OptionType(StringType),
    span: IntegerType,
    height: OptionType(IntegerType),
    align: AlignV1,
    title: OptionType(StringType),
    content: ContentV3,
});
/** A page's layout: its title, its placements and its starting filters. */
const PageV3 = StructType({ title: StringType, cells: ArrayType(CellV3), filters: ArrayType(PageFilterV1) });
/** A published version of a page. */
const LiveV3 = StructType({ version: IntegerType, page: PageV3 });

const EntryV3Impl = StructType({
    kind: VariantType({ page: NullType, template: NullType }),
    project: StringType,
    title: StringType,
    tags: SetType(StringType),
    draft: PageV3,
    live: OptionType(LiveV3),
    published: BooleanType,
});
type EntryV3Impl = typeof EntryV3Impl;

/**
 * Type representing one entry of the pages record as `entry_published` leaves it.
 *
 * @remarks
 * An interface, for the reason {@link StudioEntryV1Type} is one.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the empty interface is the point: it attaches a symbol the declaration emitter can reference by name
export interface StudioEntryV3Type extends EntryV3Impl {}

/**
 * One entry of the pages record as `entry_published` leaves it: the first type
 * whose entries say whether they are published, as a field of their own.
 * Frozen — see the module docs.
 */
export const StudioEntryV3Type: StudioEntryV3Type = EntryV3Impl;

// ============================================================================
// entry_published — an entry says whether it is published
// ============================================================================

/**
 * Carries one entry of the pages record to the type whose entries say whether
 * they are published (#1894): published while it has a published version. A
 * template has none, so it is not. Its draft and its published version are
 * carried placement by placement into the form the Studio declares them in —
 * each placement, what it holds and a visual's view as they were, each
 * placement reaching no row past its own (#1868), and a combo chart's columns
 * and lines becoming its series (#1873): each column a `column` series and
 * each line a `line_points` one — a combo drew its lines' points — the columns
 * first, each against its axis, in its mark's own look, in the legend and not
 * split — and nothing else changes.
 *
 * @remarks
 * A solution lists it as a rows step of its pages record,
 * `migration.rows("entry_published", Studio.migrations.entryPublished)`, after
 * the steps it listed before (the module docs say which). A workspace applies
 * it once, at the deploy that brings the release in. It takes an entry as
 * {@link StudioEntryV2Type} and leaves it as {@link StudioEntryV3Type},
 * whatever the pages record's type is now; {@link chartAxes} takes it from
 * there.
 */
export const entryPublished = East.function(
    [KeyV1, StudioEntryV2Type],
    StudioEntryV3Type,
    ($, _key, entry) => {
        // A chart of each kind, as it was: a combo's columns and lines as its series.
        const style = $.const(East.value({ color: none, opacity: none, width: none, dash: none, curve: none, size: none, fill: none }, SeriesStyleV3));
        const axisSeries = $.const(East.function([AxisValueV1, ComboSeriesV3.fields.mark], ComboSeriesV3, (_$2, axis, mark) => East.value({
            value: axis.value,
            high: none,
            mark,
            right: axis.right,
            style,
            legend: true,
            split: none,
        }, ComboSeriesV3)));
        const chart = $.const(East.function([ViewV1.cases.chart], ChartV3, (_$2, drawn) => drawn.match({
            column: (_$3, series) => East.value(variant("column", series), ChartV3),
            bar: (_$3, series) => East.value(variant("bar", series), ChartV3),
            line: (_$3, series) => East.value(variant("line", series), ChartV3),
            area: (_$3, series) => East.value(variant("area", series), ChartV3),
            combo: (_$3, combo) => East.value(variant("combo", {
                x: combo.x,
                series: combo.columns.map((_$4, axis) => axisSeries(axis, East.value(variant("column", null), ComboSeriesV3.fields.mark)))
                    .concat(combo.lines.map((_$4, axis) => axisSeries(axis, East.value(variant("line_points", null), ComboSeriesV3.fields.mark)))),
                stack: combo.stack,
                legend: combo.legend,
            }), ChartV3),
            scatter: (_$3, scatter) => East.value(variant("scatter", scatter), ChartV3),
            pie: (_$3, pie) => East.value(variant("pie", pie), ChartV3),
        })));
        // A view of each kind, as it was: a chart carried by its kind.
        const view = $.const(East.function([ViewV1], ViewV3, (_$2, drawn) => drawn.match({
            kpi: (_$3, kpi) => East.value(variant("kpi", kpi), ViewV3),
            chart: (_$3, held) => East.value(variant("chart", chart(held)), ViewV3),
            table: (_$3, table) => East.value(variant("table", table), ViewV3),
            list: (_$3, list) => East.value(variant("list", list), ViewV3),
        })));
        // What a placement holds, as it was: a visual's view carried.
        const content = $.const(East.function([ContentV1], ContentV3, (_$2, held) => held.match({
            component: (_$3, key) => East.value(variant("component", key), ContentV3),
            visual: (_$3, visual) => East.value(variant("visual", {
                source: visual.source,
                where: visual.where,
                view: view(visual.view),
                click: visual.click,
                follow: visual.follow,
            }), ContentV3),
            text: (_$3, text) => East.value(variant("text", text), ContentV3),
        })));
        // A layout, each placement carried and what it holds.
        const page = $.const(East.function([PageV1], PageV3, (_$2, layout) => ({
            title: layout.title,
            cells: layout.cells.map((_$3, cell) => ({
                key: cell.key,
                row: cell.row,
                // No placement reached down the page before (#1868): each keeps to its own row.
                through: East.value(none, OptionType(StringType)),
                span: cell.span,
                height: cell.height,
                align: cell.align,
                title: cell.title,
                content: content(cell.content),
            })),
            filters: layout.filters,
        })));
        return East.value({
            kind: entry.kind,
            project: entry.project,
            title: entry.title,
            tags: entry.tags,
            draft: page(entry.draft),
            live: entry.live.match({
                some: (_$2, live) => East.value(some({ version: live.version, page: page(live.page) }), OptionType(LiveV3)),
                none: (_$2) => East.value(none, OptionType(LiveV3)),
            }),
            published: entry.live.hasTag("some"),
        }, StudioEntryV3Type);
    },
);

// ============================================================================
// The pages record's type as `chart_axes` leaves it — frozen
// ============================================================================
//
// A copy, never edited: the pages record's type the release that shipped
// `chart_axes` read (#1960), and the type `entry_layout` takes. A chart of series, a
// combo and a scatter are copied here with their axes; a pie and a deck are
// as `entry_published` left them, and so is everything else, read from its
// copy.

/** Whether a measure axis starts at zero: as its kind draws it, always, or never. */
const AxisZeroV4 = VariantType({ auto: NullType, include: NullType, omit: NullType });
/** A measure axis as its author set it: each part `none` fits the values. */
const AxisV4 = StructType({ least: OptionType(FloatType), greatest: OptionType(FloatType), zero: AxisZeroV4, ticks: OptionType(IntegerType) });
/** A combo's right axis: a scale of its own, or the left's. */
const RightAxisV4 = VariantType({ own: AxisV4, shared: NullType });
/** A time axis's span: each end `none` the data's. */
const AxisSpanV4 = StructType({ start: OptionType(DateTimeType), end: OptionType(DateTimeType) });
/** A chart of series along one axis, with its axes: `{ value, x, number }`, its measure axis, a time axis's span and its x axis where x groups by a number. */
const SeriesV4 = StructType({ ...SeriesV1.fields, axes: StructType({ value: AxisV4, x: AxisSpanV4, number: AxisV4 }) });
/** A combo chart, with its axes: `{ left, right, x, number }`, its two measure axes, a time axis's span and its x axis where x groups by a number. */
const ComboV4 = StructType({ ...ComboV3.fields, axes: StructType({ left: AxisV4, right: RightAxisV4, x: AxisSpanV4, number: AxisV4 }) });
/** A scatter chart, with its axes. */
const ScatterV4 = StructType({ ...ViewV1.cases.chart.cases.scatter.fields, axes: StructType({ x: AxisV4, y: AxisV4 }) });
/** A chart, by its kind. */
const ChartV4 = VariantType({
    column: SeriesV4,
    bar: SeriesV4,
    line: SeriesV4,
    area: SeriesV4,
    combo: ComboV4,
    scatter: ScatterV4,
    pie: ViewV1.cases.chart.cases.pie,
});
/** What a visual draws. */
const ViewV4 = VariantType({
    kpi: ViewV1.cases.kpi,
    chart: ChartV4,
    table: ViewV1.cases.table,
    list: ViewV1.cases.list,
    deck: DeckV3,
});
/** A visual: its source, its own filter, its view, what a click does and what it follows. */
const VisualV4 = StructType({ ...ContentV1.cases.visual.fields, view: ViewV4 });
/** What a placement holds: a component's key, a visual or a text block. */
const ContentV4 = VariantType({ component: StringType, visual: VisualV4, text: ContentV1.cases.text });
/** One placement of a layout. */
const CellV4 = StructType({ ...CellV3.fields, content: ContentV4 });
/** A page's layout: its title, its placements and its starting filters. */
const PageV4 = StructType({ title: StringType, cells: ArrayType(CellV4), filters: ArrayType(PageFilterV1) });
/** A published version of a page. */
const LiveV4 = StructType({ version: IntegerType, page: PageV4 });

const EntryV4Impl = StructType({
    kind: VariantType({ page: NullType, template: NullType }),
    project: StringType,
    title: StringType,
    tags: SetType(StringType),
    draft: PageV4,
    live: OptionType(LiveV4),
    published: BooleanType,
});
type EntryV4Impl = typeof EntryV4Impl;

/**
 * Type representing one entry of the pages record as `chart_axes` leaves it.
 *
 * @remarks
 * An interface, for the reason {@link StudioEntryV1Type} is one.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the empty interface is the point: it attaches a symbol the declaration emitter can reference by name
export interface StudioEntryV4Type extends EntryV4Impl {}

/**
 * One entry of the pages record as `chart_axes` leaves it: the first type
 * whose charts hold their axes (#1960). Frozen once the step ships — see the
 * module docs.
 */
export const StudioEntryV4Type: StudioEntryV4Type = EntryV4Impl;

// ============================================================================
// chart_axes — a chart holds its axes
// ============================================================================

/**
 * Carries one entry of the pages record to the type whose charts hold their
 * axes (#1960): every chart of series, combo and scatter, in its draft, its
 * published version or a template, holds its axes with nothing set — each
 * measure axis fitting its values and starting at zero as its kind draws it,
 * a combo's right axis its own, a time axis's span the data's, and a chart of
 * series' and a combo's number x axis — its x axis where x groups by a
 * number — with nothing set as a measure axis is — so each draws as it did.
 * Nothing else changes.
 *
 * @remarks
 * A solution lists it as a rows step of its pages record,
 * `migration.rows("chart_axes", Studio.migrations.chartAxes)`, after
 * `entry_published` — alone where the record was first declared once an
 * entry said whether it is published (the module docs say which). A
 * workspace applies it once, at the deploy that brings the release in. It
 * takes an entry as {@link StudioEntryV3Type} and leaves it as
 * {@link StudioEntryV4Type}, whatever the pages record's type is now: the
 * step after it, {@link entryLayout}, takes it from there.
 */
export const chartAxes = East.function(
    [KeyV1, StudioEntryV3Type],
    StudioEntryV4Type,
    ($, _key, entry) => {
        // An axis with nothing set — a measure axis or a number x axis — and a span with neither end set.
        const axis = $.const(East.value({ least: none, greatest: none, zero: variant("auto", null), ticks: none }, AxisV4));
        const span = $.const(East.value({ start: none, end: none }, AxisSpanV4));
        // A chart of each kind, its axes with nothing set: a pie as it was.
        const series = $.const(East.function([SeriesV1], SeriesV4, (_$2, drawn) => ({
            x: drawn.x, values: drawn.values, split: drawn.split, stack: drawn.stack, legend: drawn.legend, axes: { value: axis, x: span, number: axis },
        })));
        const chart = $.const(East.function([ChartV3], ChartV4, (_$2, drawn) => drawn.match({
            column: (_$3, held) => East.value(variant("column", series(held)), ChartV4),
            bar: (_$3, held) => East.value(variant("bar", series(held)), ChartV4),
            line: (_$3, held) => East.value(variant("line", series(held)), ChartV4),
            area: (_$3, held) => East.value(variant("area", series(held)), ChartV4),
            combo: (_$3, combo) => East.value(variant("combo", {
                x: combo.x, series: combo.series, stack: combo.stack, legend: combo.legend,
                axes: { left: axis, right: East.value(variant("own", axis), RightAxisV4), x: span, number: axis },
            }), ChartV4),
            scatter: (_$3, scatter) => East.value(variant("scatter", {
                point: scatter.point, x: scatter.x, y: scatter.y, split: scatter.split, legend: scatter.legend, axes: { x: axis, y: axis },
            }), ChartV4),
            pie: (_$3, pie) => East.value(variant("pie", pie), ChartV4),
        })));
        // A view of each kind, as it was: a chart carried by its kind.
        const view = $.const(East.function([ViewV3], ViewV4, (_$2, drawn) => drawn.match({
            kpi: (_$3, kpi) => East.value(variant("kpi", kpi), ViewV4),
            chart: (_$3, held) => East.value(variant("chart", chart(held)), ViewV4),
            table: (_$3, table) => East.value(variant("table", table), ViewV4),
            list: (_$3, list) => East.value(variant("list", list), ViewV4),
            deck: (_$3, deck) => East.value(variant("deck", deck), ViewV4),
        })));
        // What a placement holds, as it was: a visual's view carried.
        const content = $.const(East.function([ContentV3], ContentV4, (_$2, held) => held.match({
            component: (_$3, key) => East.value(variant("component", key), ContentV4),
            visual: (_$3, visual) => East.value(variant("visual", {
                source: visual.source,
                where: visual.where,
                view: view(visual.view),
                click: visual.click,
                follow: visual.follow,
            }), ContentV4),
            text: (_$3, text) => East.value(variant("text", text), ContentV4),
        })));
        // A layout, each placement as it was but what it holds.
        const page = $.const(East.function([PageV3], PageV4, (_$2, layout) => ({
            title: layout.title,
            cells: layout.cells.map((_$3, cell) => ({
                key: cell.key,
                row: cell.row,
                through: cell.through,
                span: cell.span,
                height: cell.height,
                align: cell.align,
                title: cell.title,
                content: content(cell.content),
            })),
            filters: layout.filters,
        })));
        return East.value({
            kind: entry.kind,
            project: entry.project,
            title: entry.title,
            tags: entry.tags,
            draft: page(entry.draft),
            live: entry.live.match({
                some: (_$2, live) => East.value(some({ version: live.version, page: page(live.page) }), OptionType(LiveV4)),
                none: (_$2) => East.value(none, OptionType(LiveV4)),
            }),
            published: entry.published,
        }, StudioEntryV4Type);
    },
);

// ============================================================================
// The pages record's type as `entry_layout` leaves it — frozen
// ============================================================================
//
// A copy, never edited once the step has shipped: the pages record's type the
// release that ships `entry_layout` reads (#1962), a page's tiles in rows and
// columns that nest. Until then it follows the Studio's types, held to them by
// `migrations.spec.ts`. A size, a direction, what a placement holds — with its
// `group` case — a placement, a layout, a published version and an entry are
// copied here; a visual and a text block are as `chart_axes` left them, read
// from its copy.

/** A size: a share of the room, in percent; a visible size in px; its content's own; or a fill, the room left. */
const SizeV5 = VariantType({ share: FloatType, fixed: IntegerType, content: NullType, fill: NullType });
/** The way a group lays out its children. */
const DirectionV5 = VariantType({ across: NullType, down: NullType });
/** What a placement holds: a component's key, a visual, a text block, or — a group — the way it lays out its children. */
const ContentV5 = VariantType({ component: StringType, visual: VisualV4, text: ContentV1.cases.text, group: DirectionV5 });
/** One placement of a layout, a tile or a group: the group it sits in, by key — `none`, the page — and its sizes. */
const CellV5 = StructType({
    key: StringType,
    parent: OptionType(StringType),
    width: SizeV5,
    height: SizeV5,
    title: OptionType(StringType),
    content: ContentV5,
});
/** A page's layout: its title, its placements and its starting filters. */
const PageV5 = StructType({ title: StringType, cells: ArrayType(CellV5), filters: ArrayType(PageFilterV1) });
/** A published version of a page. */
const LiveV5 = StructType({ version: IntegerType, page: PageV5 });

const EntryV5Impl = StructType({
    kind: VariantType({ page: NullType, template: NullType }),
    project: StringType,
    title: StringType,
    tags: SetType(StringType),
    draft: PageV5,
    live: OptionType(LiveV5),
    published: BooleanType,
});
type EntryV5Impl = typeof EntryV5Impl;

/**
 * Type representing one entry of the pages record as `entry_layout` leaves it.
 *
 * @remarks
 * An interface, for the reason {@link StudioEntryV1Type} is one.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the empty interface is the point: it attaches a symbol the declaration emitter can reference by name
export interface StudioEntryV5Type extends EntryV5Impl {}

/**
 * One entry of the pages record as `entry_layout` leaves it: the first type
 * whose pages lay their tiles out in rows and columns that nest, each sized
 * as a share, in px, by its content or to the room left (#1962). Frozen once
 * the step ships — see the module docs.
 */
export const StudioEntryV5Type: StudioEntryV5Type = EntryV5Impl;

// ============================================================================
// entry_layout — a page's rows become rows and columns that nest
// ============================================================================
//
// The conversion works over where today's layout draws each placement, which
// is no stored form: these types are the conversion's own.

/** Where a placement is drawn in a band: its index in the page's cells, its first column and its columns of 12, its first line and its lines. */
const PlacedV5 = StructType({ cell: IntegerType, col: IntegerType, cols: IntegerType, line: IntegerType, lines: IntegerType });
/** One line of a row no placement reaches into or past (`run` false, `n` its line from 1), or a run of rows joined by a reach (`run` true). */
const BandV5 = StructType({ run: BooleanType, row: StringType, n: IntegerType, lines: IntegerType, rects: ArrayType(PlacedV5) });
/** A placement of a run as its rows are laid out: its index, line and columns, the index of the last row it reaches, and whether it reaches past its own. */
const DrawnV5 = StructType({ cell: IntegerType, line: IntegerType, column: IntegerType, columns: IntegerType, through: IntegerType, reaches: BooleanType });
/** A run's row: its first line and its lines — none where all its placements are carried down to the next. */
const RowLinesV5 = StructType({ line: IntegerType, lines: IntegerType });
/** A block cut by straight lines: between lines (`down`) or between columns, into its parts. */
const CutV5 = StructType({ down: BooleanType, parts: ArrayType(ArrayType(PlacedV5)) });
/** A block still to cut: its placements, the group it sits in, whether it is its band's own, whether it takes the room left, and its sizes. */
const BlockV5 = StructType({
    rects: ArrayType(PlacedV5),
    parent: OptionType(StringType),
    top: BooleanType,
    fills: BooleanType,
    width: SizeV5,
    height: SizeV5,
});

/**
 * A page's placements as `chart_axes` leaves them, in rows of 12 columns that
 * a placement may reach down from, laid out as rows and columns that nest
 * (#1962): what `entry_layout` does to a page's draft and to its published
 * version.
 *
 * @remarks
 * Where today's layout draws each placement decides. Rows are in the order
 * their keys first appear. A row no placement reaches into or past is one line
 * or more — a placement that does not fit the columns left starts a line — and
 * rows joined by a reach are a run, laid out as the snap grid lays one out,
 * each placement reaching no further than leaves 10 columns a row. Those lines
 * and runs, top to bottom, are the page's bands: more than one are the
 * children of a `down` group keyed `page`. A band of one placement is the
 * placement; any other is cut by straight lines — between lines where a line
 * divides it, a `down` group, else between columns, an `across` group — and
 * each part is cut again, until each is one placement. A block no straight
 * line divides has its last reaching placement, in the page's order, keep to
 * its own line. A line's group is `row-<row key>` (a wrapped row's later lines
 * `row-<row key>-2`, `-3`), a run's `run-<first row key>` then `-1`, `-2` in
 * the order they are made; a key a placement holds gets `-1`, `-2` until free,
 * so equal layouts convert to equal layouts.
 *
 * A part's width is the columns it holds, as a share of the columns its group
 * shares out: 12 for a band, the columns its placements hold inside one. Its
 * height, across an `across` group, is `share(100)` for a block and for a
 * placement that reaches; any other placement's by its own fields — not
 * stretched, its px height to the nearest 20 px, or its content's; stretched,
 * `share(100)`, but where it has a px height no placement beside it on the
 * line exceeds, that height. Along a `down` group a block is `content`, a
 * placement its px height or its content's. The page's last band takes the
 * room left where a placement on its last line stretches with no px height, or
 * reaches; inside it, so does the last part of each `down` group holding one.
 *
 * A group comes before its children, siblings in the page's order. A group's
 * title is `none`; a placement's title and what it holds are carried as they
 * are. Not carried: `center` alignment, the 960 px rule, a px height as the
 * floor of a placement that stretches beside a taller one or reaches, and
 * columns no placement of a run holds.
 */
export const layoutCells = East.function(
    [ArrayType(CellV4)],
    ArrayType(CellV5),
    ($, cells) => {
        // ---------- Sizes, and what a placement holds ----------
        const full = $.const(variant("share", 100), SizeV5);
        const ofContent = $.const(variant("content", null), SizeV5);
        // A share of the columns a group shares out.
        const shareOf = $.const(East.function([IntegerType, IntegerType], SizeV5, (_$2, cols, columns) =>
            East.value(variant("share", cols.multiply(100n).toFloat().divide(columns.toFloat())), SizeV5)));
        // A px height to the nearest 20 px, one cell at least; none, its content's.
        const along = $.const(East.function([CellV4], SizeV5, (_$2, cell) => cell.height.match({
            none: (_$3) => East.value(variant("content", null), SizeV5),
            some: (_$3, px) => East.value(variant("fixed", East.max(px.add(10n).divide(20n).multiply(20n), 20n)), SizeV5),
        })));
        // Across an `across` group: a stretched placement is as tall as the group, but one with a px height no mate's exceeds keeps it.
        const across = $.const(East.function([CellV4, ArrayType(OptionType(IntegerType))], SizeV5, ($2, cell, mates) => {
            const kept = $2.const(along(cell));
            $2.if(cell.align.hasTag("stretch").not(), ($3) => {
                $3.return(kept);
            });
            return cell.height.match({
                none: (_$3) => full,
                some: (_$3, px) => mates.map((_$4, mate) => mate.match({
                    none: (_$5) => true,
                    some: (_$5, theirs) => East.lessEqual(theirs, px),
                })).every().ifElse((_$4) => kept, (_$4) => full),
            });
        }));
        // Whether a placement grows with its room: it stretches, with no px height or reaching past its line.
        const grows = $.const(East.function([CellV4, IntegerType], BooleanType, (_$2, cell, lines) =>
            cell.align.hasTag("stretch").and((_$3) => cell.height.hasTag("none").or((_$4) => East.greater(lines, 1n)))));
        const spanHeld = $.const(East.function([IntegerType], IntegerType, (_$2, span) => East.max(East.min(span, 12n), 1n)));
        // What a placement holds, as it was.
        const held = $.const(East.function([ContentV4], ContentV5, (_$2, content) => content.match({
            component: (_$3, key) => East.value(variant("component", key), ContentV5),
            visual: (_$3, visual) => East.value(variant("visual", visual), ContentV5),
            text: (_$3, text) => East.value(variant("text", text), ContentV5),
        })));
        // The first key from `base` no placement or group holds: `base`, then `base-1`, `base-2`.
        const freeKey = $.const(East.function([SetType(StringType), StringType], StringType, ($2, taken, base) => {
            const key = $2.let(base, StringType);
            const n = $2.let(1n, IntegerType);
            $2.while(taken.has(key), ($3) => {
                $3.assign(key, East.str`${base}-${n}`);
                $3.assign(n, n.add(1n));
            });
            return key;
        }));
        // The columns a block's placements span: its first column, and the column after its last.
        const columnsOf = $.const(East.function([ArrayType(PlacedV5)], StructType({ from: IntegerType, to: IntegerType }), ($2, rects) => {
            const from = $2.let(rects.get(0n).col, IntegerType);
            const to = $2.let(rects.get(0n).col.add(rects.get(0n).cols), IntegerType);
            $2.for(rects, ($3, rect) => {
                $3.assign(from, East.min(from, rect.col));
                $3.assign(to, East.max(to, rect.col.add(rect.cols)));
            });
            return { from, to };
        }));

        // ---------- Where a run's placements are drawn ----------
        // Whether a column of a line is taken: by a placement drawn on it, or by one reaching down past it into row `row`.
        const taken = $.const(East.function([ArrayType(DrawnV5), IntegerType, IntegerType, IntegerType], BooleanType, (_$2, drawn, line, column, row) =>
            drawn.map((_$3, d) => East.greaterEqual(column, d.column)
                .and((_$4) => East.less(column, d.column.add(d.columns)))
                .and((_$4) => East.equal(d.line, line).or((_$5) => d.reaches.and((_$6) => East.less(d.line, line)).and((_$6) => East.greaterEqual(d.through, row)))))
                .some()));
        // The first column from `from` with `span` free columns on a line; 0 where there is none.
        const stretch = $.const(East.function([ArrayType(DrawnV5), IntegerType, IntegerType, IntegerType, IntegerType], IntegerType, ($2, drawn, line, from, span, row) => {
            const free = $2.let(0n, IntegerType);
            const column = $2.let(from, IntegerType);
            $2.while(East.lessEqual(column, 12n), ($3) => {
                $3.assign(free, taken(drawn, line, column, row).ifElse((_$4) => 0n, (_$4) => free.add(1n)));
                $3.if(East.equal(free, span), ($4) => {
                    $4.return(column.subtract(span).add(1n));
                });
                $3.assign(column, column.add(1n));
            });
            return 0n;
        }));
        // The widest run of free columns from `from` on a line, the first of the widest.
        const widest = $.const(East.function([ArrayType(DrawnV5), IntegerType, IntegerType, IntegerType], StructType({ column: IntegerType, columns: IntegerType }), ($2, drawn, line, from, row) => {
            const best = $2.let(from, IntegerType);
            const most = $2.let(0n, IntegerType);
            const free = $2.let(0n, IntegerType);
            const column = $2.let(from, IntegerType);
            $2.while(East.lessEqual(column, 12n), ($3) => {
                $3.assign(free, taken(drawn, line, column, row).ifElse((_$4) => 0n, (_$4) => free.add(1n)));
                $3.if(East.greater(free, most), ($4) => {
                    $4.assign(best, column.subtract(free).add(1n));
                    $4.assign(most, free);
                });
                $3.assign(column, column.add(1n));
            });
            return { column: best, columns: most };
        }));

        // ---------- The straight lines that divide a block ----------
        // Between lines first, then between columns; `none` where none does.
        const cuts = $.const(East.function([ArrayType(PlacedV5)], OptionType(CutV5), ($2, rects) => {
            const parts = $2.let([], ArrayType(ArrayType(PlacedV5)));
            const edges = $2.let([], ArrayType(IntegerType));
            // Between lines.
            const top = $2.let(rects.get(0n).line, IntegerType);
            const bottom = $2.let(rects.get(0n).line.add(rects.get(0n).lines), IntegerType);
            $2.for(rects, ($3, rect) => {
                $3.assign(top, East.min(top, rect.line));
                $3.assign(bottom, East.max(bottom, rect.line.add(rect.lines)));
            });
            $2(edges.pushLast(top));
            const l = $2.let(top.add(1n), IntegerType);
            $2.while(East.less(l, bottom), ($3) => {
                $3.if(rects.map((_$4, rect) => East.less(rect.line, l).and((_$5) => East.greater(rect.line.add(rect.lines), l))).some().not(), ($4) => {
                    $4(edges.pushLast(l));
                });
                $3.assign(l, l.add(1n));
            });
            $2.if(East.greater(edges.size(), 1n), ($3) => {
                $3(edges.pushLast(bottom));
                const i = $3.let(0n, IntegerType);
                $3.while(East.less(i.add(1n), edges.size()), ($4) => {
                    const part = $4.const(rects.filter((_$5, rect) => East.greaterEqual(rect.line, edges.get(i)).and((_$6) => East.less(rect.line, edges.get(i.add(1n))))));
                    $4.if(East.greater(part.size(), 0n), ($5) => {
                        $5(parts.pushLast(part));
                    });
                    $4.assign(i, i.add(1n));
                });
                $3.return(East.value(some({ down: true, parts }), OptionType(CutV5)));
            });
            // Between columns.
            const span = $2.const(columnsOf(rects));
            $2.assign(edges, [span.from]);
            const c = $2.let(span.from.add(1n), IntegerType);
            $2.while(East.less(c, span.to), ($3) => {
                $3.if(rects.map((_$4, rect) => East.less(rect.col, c).and((_$5) => East.greater(rect.col.add(rect.cols), c))).some().not(), ($4) => {
                    $4(edges.pushLast(c));
                });
                $3.assign(c, c.add(1n));
            });
            $2.if(East.greater(edges.size(), 1n), ($3) => {
                $3(edges.pushLast(span.to));
                const i = $3.let(0n, IntegerType);
                $3.while(East.less(i.add(1n), edges.size()), ($4) => {
                    const part = $4.const(rects.filter((_$5, rect) => East.greaterEqual(rect.col, edges.get(i)).and((_$6) => East.less(rect.col, edges.get(i.add(1n))))));
                    $4.if(East.greater(part.size(), 0n), ($5) => {
                        $5(parts.pushLast(part));
                    });
                    $4.assign(i, i.add(1n));
                });
                $3.return(East.value(some({ down: false, parts }), OptionType(CutV5)));
            });
            return East.value(none, OptionType(CutV5));
        }));

        // ---------- 1. Where today's layout draws each placement ----------
        // Rows in the order their keys first appear; each placement's row by its index.
        const index = $.let(new Map(), DictType(StringType, IntegerType));
        const rowKeys = $.let([], ArrayType(StringType));
        $.for(cells, ($2, cell) => {
            $2.if(index.has(cell.row).not(), ($3) => {
                $3(index.insert(cell.row, rowKeys.size()));
                $3(rowKeys.pushLast(cell.row));
            });
        });
        const rowCount = $.const(rowKeys.size());
        const own = $.const(cells.map((_$2, cell) => index.get(cell.row)));
        const indexes = $.const(cells.map((_$2, _cell, i) => i));

        // How far each placement reaches, by key: the index of the last row it reaches, no further than leaves 10 columns a row.
        const reach = $.let(new Map(), DictType(StringType, IntegerType));
        $.for(cells, ($2, cell, i) => {
            const mine = $2.const(own.get(i));
            const named = $2.const(cell.through.match({
                none: (_$3) => -1n,
                some: (_$3, through) => index.get(through, (_$4) => -1n),
            }));
            $2(reach.insertOrUpdate(cell.key, East.greater(named, mine).ifElse((_$3) => named, (_$3) => mine), (_$3, _was, now) => now));
        });
        const r = $.let(0n, IntegerType);
        $.while(East.less(r, rowCount), ($2) => {
            // The placements reaching across row `r`, in the page's order; the last of them give way first.
            const holding = $2.const(indexes.filter(($3, i) => {
                const mine = $3.const(own.get(i));
                const last = $3.const(reach.get(cells.get(i).key));
                return East.greater(last, mine).and((_$4) => East.lessEqual(mine, r)).and((_$4) => East.lessEqual(r, last));
            }));
            const columns = $2.let(holding.reduce(($3, sum, i) => sum.add(spanHeld(cells.get(i).span)), 0n), IntegerType);
            const h = $2.let(holding.size().subtract(1n), IntegerType);
            $2.while(East.greaterEqual(h, 0n).and((_$3) => East.greater(columns, 10n)), ($3) => {
                const i = $3.const(holding.get(h));
                $3(reach.update(cells.get(i).key, East.max(own.get(i), r.subtract(1n))));
                $3.assign(columns, columns.subtract(spanHeld(cells.get(i).span)));
                $3.assign(h, h.subtract(1n));
            });
            $2.assign(r, r.add(1n));
        });
        // A row a placement above reaches into is joined to the row before it.
        const joined = $.let(rowKeys.map((_$2, _key) => false), ArrayType(BooleanType));
        $.for(cells, ($2, cell, i) => {
            const j = $2.let(own.get(i).add(1n), IntegerType);
            const last = $2.const(reach.get(cell.key));
            $2.while(East.lessEqual(j, last), ($3) => {
                $3(joined.update(j, true));
                $3.assign(j, j.add(1n));
            });
        });

        // The page's bands, top to bottom.
        const bands = $.let([], ArrayType(BandV5));
        const first = $.let(0n, IntegerType);
        $.while(East.less(first, rowCount), ($2) => {
            const last = $2.let(first, IntegerType);
            $2.while(East.less(last.add(1n), rowCount).and((_$3) => joined.get(last.add(1n))), ($3) => {
                $3.assign(last, last.add(1n));
            });
            $2.if(East.greater(last, first), ($3) => {
                // A run: rows `first` to `last`, as the snap grid lays one out.
                const drawn = $3.let([], ArrayType(DrawnV5));
                const rowLines = $3.let([], ArrayType(RowLinesV5));
                const lines = $3.let(0n, IntegerType);
                const carried = $3.let([], ArrayType(IntegerType));
                const row = $3.let(first, IntegerType);
                $3.while(East.lessEqual(row, last), ($4, rows) => {
                    const mine = $4.const(indexes.filter((_$5, i) => East.equal(own.get(i), row)));
                    // A row whose placements all reach past it is carried down to the next.
                    $4.if(East.less(row, last).and((_$5) => mine.map((_$6, i) => East.greater(reach.get(cells.get(i).key), row)).every()), ($5) => {
                        $5(carried.append(mine));
                        $5(rowLines.pushLast({ line: lines.add(1n), lines: 0n }));
                        $5.assign(row, row.add(1n));
                        $5.continue(rows);
                    });
                    const placing = $4.const(carried.concat(mine));
                    $4.assign(carried, []);
                    const start = $4.const(lines.add(1n));
                    const line = $4.let(start, IntegerType);
                    const cursor = $4.let(1n, IntegerType);
                    const fresh = $4.let(true, BooleanType);
                    const before = $4.let(-1n, IntegerType);
                    $4.for(placing, ($5, i) => {
                        const ownRow = $5.const(own.get(i));
                        const through = $5.const(reach.get(cells.get(i).key));
                        const reaches = $5.const(East.greater(through, ownRow));
                        $5.if(East.notEqual(before, -1n).and((_$6) => East.notEqual(ownRow, before)).and((_$6) => fresh), ($6) => {
                            $6.assign(cursor, 1n);
                        });
                        $5.assign(before, ownRow);
                        const span = $5.const(spanHeld(cells.get(i).span));
                        const column = $5.let(stretch(drawn, line, cursor, span, row), IntegerType);
                        $5.if(East.equal(column, 0n).and((_$6) => fresh.not()), ($6) => {
                            $6.assign(line, line.add(1n));
                            $6.assign(cursor, 1n);
                            $6.assign(fresh, true);
                            $6.assign(column, stretch(drawn, line, cursor, span, row));
                        }).elseIf(East.equal(column, 0n).and((_$6) => fresh).and((_$6) => East.greater(cursor, 1n)), ($6) => {
                            $6.assign(column, stretch(drawn, line, 1n, span, row));
                        });
                        const columns = $5.let(span, IntegerType);
                        $5.if(East.equal(column, 0n), ($6) => {
                            const room = $6.const(widest(drawn, line, fresh.ifElse((_$7) => 1n, (_$7) => cursor), row));
                            $6.assign(column, room.column);
                            $6.assign(columns, East.max(East.min(span, room.columns), 1n));
                        });
                        $5(drawn.pushLast({ cell: i, line, column, columns, through, reaches }));
                        $5.assign(cursor, column.add(columns));
                        $5.if(reaches.not(), ($6) => {
                            $6.assign(fresh, false);
                        });
                    });
                    $4.assign(lines, line);
                    $4(rowLines.pushLast({ line: start, lines: line.subtract(start).add(1n) }));
                    $4.assign(row, row.add(1n));
                });
                // A placement that reaches is drawn down to the last line of the last row it reaches.
                const rects = $3.const(drawn.map((_$4, d) => ({
                    cell: d.cell, col: d.column, cols: d.columns, line: d.line,
                    lines: d.reaches.ifElse(($5) => {
                        const reached = $5.const(rowLines.get(d.through.subtract(first)));
                        return East.max(reached.line.add(East.max(reached.lines, 1n)).subtract(1n).subtract(d.line).add(1n), 1n);
                    }, (_$5) => 1n),
                })));
                $3(bands.pushLast({ run: true, row: rowKeys.get(first), n: 1n, lines, rects }));
            }).else(($3) => {
                // A row alone is a 12-column grid whose placements take `span n`: one that does not fit the columns left starts a line.
                const n = $3.let(1n, IntegerType);
                const cursor = $3.let(1n, IntegerType);
                const rects = $3.let([], ArrayType(PlacedV5));
                $3.for(indexes.filter((_$4, i) => East.equal(own.get(i), first)), ($4, i) => {
                    const span = $4.const(spanHeld(cells.get(i).span));
                    $4.if(East.greater(cursor, 1n).and((_$5) => East.greater(cursor.add(span).subtract(1n), 12n)), ($5) => {
                        $5(bands.pushLast({ run: false, row: rowKeys.get(first), n, lines: 1n, rects: rects.copy() }));
                        $5.assign(n, n.add(1n));
                        $5.assign(cursor, 1n);
                        $5.assign(rects, []);
                    });
                    $4(rects.pushLast({ cell: i, col: cursor, cols: span, line: 1n, lines: 1n }));
                    $4.assign(cursor, cursor.add(span));
                });
                $3(bands.pushLast({ run: false, row: rowKeys.get(first), n, lines: 1n, rects: rects.copy() }));
            });
            $2.assign(first, last.add(1n));
        });

        // ---------- 2. The tree ----------
        const out = $.let([], ArrayType(CellV5));
        $.if(East.equal(bands.size(), 0n), ($2) => {
            $2.return(out);
        });
        const keys = $.let(new Set([]), SetType(StringType));
        const order = $.let(new Map(), DictType(StringType, IntegerType));
        $.for(cells, ($2, cell, i) => {
            $2(keys.tryInsert(cell.key));
            $2(order.insertOrUpdate(cell.key, i, (_$3, _was, now) => now));
        });
        // More than one band: a `down` group, the page.
        const page = $.let(none, OptionType(StringType));
        $.if(East.greater(bands.size(), 1n), ($2) => {
            const key = $2.const(freeKey(keys, "page"));
            $2(keys.insert(key));
            $2.assign(page, some(key));
            $2(out.pushLast({ key, parent: none, width: full, height: full, title: none, content: East.value(variant("group", variant("down", null)), ContentV5) }));
        });
        const lastBand = $.const(bands.size().subtract(1n));
        $.for(bands, ($2, band, b) => {
            // The page's last band takes the room left where a placement on its last line grows.
            const fills = $2.const(East.equal(b, lastBand).and((_$3) => band.rects.map((_$4, rect) =>
                East.equal(rect.line.add(rect.lines).subtract(1n), band.lines).and((_$5) => grows(cells.get(rect.cell), rect.lines))).some()));
            const base = $2.const(band.run.ifElse(
                (_$3) => East.str`run-${band.row}`,
                (_$3) => East.equal(band.n, 1n).ifElse((_$4) => East.str`row-${band.row}`, (_$4) => East.str`row-${band.row}-${band.n}`),
            ));
            const made = $2.let(0n, IntegerType);
            const span = $2.const(columnsOf(band.rects));
            const alone = $2.const(East.equal(band.rects.size(), 1n));
            // The worklist: a block, the entry it sits in, and the sizes that entry gives it. The band's own block first.
            const work = $2.let([{
                rects: band.rects,
                parent: page,
                top: true,
                fills,
                width: alone.ifElse((_$3) => shareOf(East.max(span.to, 1n).subtract(span.from), 12n), (_$3) => full),
                height: fills.ifElse((_$3) => full, (_$3) => alone.ifElse((_$4) => along(cells.get(band.rects.get(0n).cell)), (_$4) => ofContent)),
            }], ArrayType(BlockV5));
            $2.while(East.greater(work.size(), 0n), ($3, blocks) => {
                const item = $3.const(work.popLast());
                $3.if(East.equal(item.rects.size(), 1n), ($4) => {
                    const cell = $4.const(cells.get(item.rects.get(0n).cell));
                    $4(out.pushLast({ key: cell.key, parent: item.parent, width: item.width, height: item.height, title: cell.title, content: held(cell.content) }));
                    $4.continue(blocks);
                });
                // No straight line divides it: the last of its reaching placements, in the page's order, keeps to its own line.
                // With none reaching, two of them are drawn over the same columns: they are set side by side, in the page's order.
                const rects = $3.let(item.rects.copy(), ArrayType(PlacedV5));
                const cut = $3.let(cuts(rects), OptionType(CutV5));
                $3.while(cut.hasTag("none"), ($4, again) => {
                    const pick = $4.let(-1n, IntegerType);
                    const latest = $4.let(-1n, IntegerType);
                    $4.for(rects, ($5, rect, j) => {
                        const at = $5.const(order.get(cells.get(rect.cell).key));
                        $5.if(East.greater(rect.lines, 1n).and((_$6) => East.greaterEqual(at, latest)), ($6) => {
                            $6.assign(pick, j);
                            $6.assign(latest, at);
                        });
                    });
                    $4.if(East.equal(pick, -1n), ($5) => {
                        const count = $5.const(rects.size());
                        const sorted = $5.const(rects.map(($6, rect, j) => ({ rect, by: order.get(cells.get(rect.cell).key).multiply(count).add(j) }))
                            .sort((_$6, entry) => entry.by));
                        $5.assign(cut, East.value(some({ down: false, parts: sorted.map((_$6, entry) => [entry.rect]) }), OptionType(CutV5)));
                        $5.break(again);
                    });
                    const reaching = $4.const(rects.get(pick));
                    $4(rects.update(pick, { cell: reaching.cell, col: reaching.col, cols: reaching.cols, line: reaching.line, lines: 1n }));
                    $4.assign(cut, cuts(rects));
                });
                const parts = $3.const(cut.unwrap().parts);
                const down = $3.const(cut.unwrap().down);
                const key = $3.const(freeKey(keys, East.equal(made, 0n).ifElse((_$4) => base, (_$4) => East.str`${base}-${made}`)));
                $3(keys.insert(key));
                $3.assign(made, made.add(1n));
                $3(out.pushLast({
                    key, parent: item.parent, width: item.width, height: item.height, title: none,
                    content: down.ifElse(
                        (_$4) => East.value(variant("group", variant("down", null)), ContentV5),
                        (_$4) => East.value(variant("group", variant("across", null)), ContentV5),
                    ),
                }));
                // What the group shares out: 12 columns for a band's own block, the columns its placements hold otherwise.
                const spanned = $3.const(columnsOf(rects));
                const columns = $3.const(item.top.ifElse((_$4) => 12n, (_$4) => spanned.to.subtract(spanned.from)));
                // Its parts, pushed last first so the first is cut first.
                const p = $3.let(parts.size().subtract(1n), IntegerType);
                $3.while(East.greaterEqual(p, 0n), ($4) => {
                    const part = $4.const(parts.get(p));
                    const cols = $4.const(columnsOf(part));
                    const width = $4.const(shareOf(cols.to.subtract(cols.from), columns));
                    const one = $4.const(East.equal(part.size(), 1n));
                    $4.if(down.not(), ($5) => {
                        // Across: a placement that reaches is as tall as what it reaches; a block is as tall as the group.
                        const mates = $5.const(parts
                            .filter((_$6, other, q) => East.notEqual(q, p).and((_$7) => East.equal(other.size(), 1n)).and((_$7) => East.equal(other.get(0n).lines, 1n)))
                            .map((_$6, other) => cells.get(other.get(0n).cell).height));
                        const height = $5.const(one.ifElse(
                            (_$6) => East.greater(part.get(0n).lines, 1n).ifElse((_$7) => full, (_$7) => across(cells.get(part.get(0n).cell), mates)),
                            (_$6) => full,
                        ));
                        $5(work.pushLast({ rects: part, parent: some(key), top: false, fills: item.fills, width, height }));
                    }).else(($5) => {
                        // Down: each takes its own height; the last takes the room left where the band fills and a placement of it grows.
                        const bottom = $5.const(part.reduce((_$6, most, rect) => East.max(most, rect.line.add(rect.lines).subtract(1n)), part.get(0n).line.add(part.get(0n).lines).subtract(1n)));
                        const takes = $5.const(item.fills.and((_$6) => East.equal(p, parts.size().subtract(1n))).and((_$6) => part.map((_$7, rect) =>
                            East.equal(rect.line.add(rect.lines).subtract(1n), bottom).and((_$8) => grows(cells.get(rect.cell), rect.lines))).some()));
                        const height = $5.const(takes.ifElse((_$6) => full, (_$6) => one.ifElse((_$7) => along(cells.get(part.get(0n).cell)), (_$7) => ofContent)));
                        $5(work.pushLast({ rects: part, parent: some(key), top: false, fills: takes, width, height }));
                    });
                    $4.assign(p, p.subtract(1n));
                });
            });
        });
        return out;
    },
);

/**
 * Carries one entry of the pages record to the type whose pages lay their
 * tiles out in rows and columns that nest (#1962): its draft and its published
 * version are each laid out by {@link layoutCells}, so a page whose draft is
 * its published version stays published; a template's draft too. Nothing else
 * changes.
 *
 * @remarks
 * A solution lists it as a rows step of its pages record,
 * `migration.rows("entry_layout", Studio.migrations.entryLayout)`, after
 * `chart_axes` — alone where the record was first declared once a chart held
 * its axes (the module docs say which). A workspace applies it once, at the
 * deploy that brings the release in. It takes an entry as
 * {@link StudioEntryV4Type} and leaves it as {@link StudioEntryV5Type},
 * whatever the pages record's type is now: while that is the Studio's own, the
 * step is the record's last; once the Studio's type moves on, the release that
 * moves it ships the step after.
 */
export const entryLayout = East.function(
    [KeyV1, StudioEntryV4Type],
    StudioEntryV5Type,
    ($, _key, entry) => {
        const cells = $.const(layoutCells);
        // A layout, its placements laid out, its title and starting filters as they were.
        const page = $.const(East.function([PageV4], PageV5, (_$2, layout) => ({
            title: layout.title,
            cells: cells(layout.cells),
            filters: layout.filters,
        })));
        return East.value({
            kind: entry.kind,
            project: entry.project,
            title: entry.title,
            tags: entry.tags,
            draft: page(entry.draft),
            live: entry.live.match({
                some: (_$2, live) => East.value(some({ version: live.version, page: page(live.page) }), OptionType(LiveV5)),
                none: (_$2) => East.value(none, OptionType(LiveV5)),
            }),
            published: entry.published,
        }, StudioEntryV5Type);
    },
);

/** The pages record's migration steps, on the `Studio` namespace. */
export interface StudioMigrationsNamespace {
    /** A placement's component key becomes its content ({@link cellContent}): `migration.rows("cell_content", Studio.migrations.cellContent)`. */
    cellContent: typeof cellContent;
    /**
     * An entry holds what it is, its project, its title and its tags ({@link entryFields}):
     * `migration.rows("entry_fields", Studio.migrations.entryFields)` — first where the record was first declared once a
     * placement held content, and after `cell_content` where it lists that step or still holds the form before it.
     */
    entryFields: typeof entryFields;
    /**
     * An entry says whether it is published ({@link entryPublished}):
     * `migration.rows("entry_published", Studio.migrations.entryPublished)`, after the steps the record listed before.
     */
    entryPublished: typeof entryPublished;
    /**
     * A chart holds its axes, nothing set (#1960, {@link chartAxes}):
     * `migration.rows("chart_axes", Studio.migrations.chartAxes)`, after `entry_published` — alone where the record
     * was first declared once an entry said whether it is published.
     */
    chartAxes: typeof chartAxes;
    /**
     * A page's rows become rows and columns that nest (#1962, {@link entryLayout}):
     * `migration.rows("entry_layout", Studio.migrations.entryLayout)`, after `chart_axes` — alone where the record was
     * first declared once a chart held its axes.
     */
    entryLayout: typeof entryLayout;
}

/**
 * The pages record's migration steps, in the order they shipped. A record lists the ones it has not applied, never
 * all by rote: `entryFields`, `entryPublished`, `chartAxes` then `entryLayout` where it was first declared once a
 * placement held content (the module docs).
 */
export const StudioMigrations: StudioMigrationsNamespace = { cellContent, entryFields, entryPublished, chartAxes, entryLayout };
