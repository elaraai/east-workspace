/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The pages record's migrations (#1669, #1759, #1894, #1960) — the steps a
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
 *   then `entry_published`, then `chart_axes`, as above;
 * - a record that listed `cell_content` lists `entry_fields` after it, then
 *   `entry_published`, then `chart_axes`;
 * - a record that never listed a step and still holds the form before
 *   `cell_content`, a placement a component's key — its solution skipped the
 *   release that shipped that step — lists `cell_content`, then
 *   `entry_fields`, then `entry_published`, then `chart_axes`;
 * - a record first declared once an entry held its fields, which listed no
 *   step, lists `entry_published`, then `chart_axes`;
 * - a record first declared once an entry said whether it is published,
 *   which listed no step, lists `chart_axes` alone.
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
 * Every type the Studio declares is copied, and the snap grid's alignment with
 * them. A date's resolution, a value's format, a status colour, a deck's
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
// A copy, never edited once the step has shipped: the pages record's type the
// release that ships `chart_axes` reads (#1960). Until then it follows the
// Studio's types, held to them by `migrations.spec.ts`. A chart of series, a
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
/** A chart of series along one axis, with its axes. */
const SeriesV4 = StructType({ ...SeriesV1.fields, axes: StructType({ value: AxisV4, x: AxisSpanV4 }) });
/** A combo chart, with its axes. */
const ComboV4 = StructType({ ...ComboV3.fields, axes: StructType({ left: AxisV4, right: RightAxisV4, x: AxisSpanV4 }) });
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
 * a combo's right axis its own, a time axis's span the data's — so each draws
 * as it did. Nothing else changes.
 *
 * @remarks
 * A solution lists it as a rows step of its pages record,
 * `migration.rows("chart_axes", Studio.migrations.chartAxes)`, after
 * `entry_published` — alone where the record was first declared once an
 * entry said whether it is published (the module docs say which). A
 * workspace applies it once, at the deploy that brings the release in. It
 * takes an entry as {@link StudioEntryV3Type} and leaves it as
 * {@link StudioEntryV4Type}, whatever the pages record's type is now: while
 * that is the Studio's own, the step is the record's last; once the Studio's
 * type moves on, the release that moves it ships the step after.
 */
export const chartAxes = East.function(
    [KeyV1, StudioEntryV3Type],
    StudioEntryV4Type,
    ($, _key, entry) => {
        // An axis with nothing set, and a span with neither end set.
        const axis = $.const(East.value({ least: none, greatest: none, zero: variant("auto", null), ticks: none }, AxisV4));
        const span = $.const(East.value({ start: none, end: none }, AxisSpanV4));
        // A chart of each kind, its axes with nothing set: a pie as it was.
        const series = $.const(East.function([SeriesV1], SeriesV4, (_$2, drawn) => ({
            x: drawn.x, values: drawn.values, split: drawn.split, stack: drawn.stack, legend: drawn.legend, axes: { value: axis, x: span },
        })));
        const chart = $.const(East.function([ChartV3], ChartV4, (_$2, drawn) => drawn.match({
            column: (_$3, held) => East.value(variant("column", series(held)), ChartV4),
            bar: (_$3, held) => East.value(variant("bar", series(held)), ChartV4),
            line: (_$3, held) => East.value(variant("line", series(held)), ChartV4),
            area: (_$3, held) => East.value(variant("area", series(held)), ChartV4),
            combo: (_$3, combo) => East.value(variant("combo", {
                x: combo.x, series: combo.series, stack: combo.stack, legend: combo.legend,
                axes: { left: axis, right: East.value(variant("own", axis), RightAxisV4), x: span },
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
}

/**
 * The pages record's migration steps, in the order they shipped. A record lists the ones it has not applied, never
 * all by rote: `entryFields`, `entryPublished` then `chartAxes` where it was first declared once a placement held
 * content (the module docs).
 */
export const StudioMigrations: StudioMigrationsNamespace = { cellContent, entryFields, entryPublished, chartAxes };
