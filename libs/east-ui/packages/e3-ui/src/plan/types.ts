/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `Plan` IR — the UIComponent-free types. A Plan is an axis-aligned
 * composite canvas: ONE shared axis — `{ time | number | ordinal }`, declared
 * once by the root and carried by every element instant (#631) — divided into
 * `n` buckets (a window ÷ a resolution or step, or an ordinal list) over
 * heterogeneous rows — Gantt-style state-runs, Planner allocation lanes,
 * Chart measures, Matrix heat cells, Table numerals, Roster chips and event
 * marks — sliced and planned as one surface.
 *
 * Rows are an ordered STREAM in the IR (`ArrayType(PlanRowType)`, #822): the
 * stream IS the render order. The top-level series list is the layout — each
 * series contributes its rows in declared order, as BLOCKS that travel apart
 * ({@link PlanBlockType}, #823): a data series is one block of its entries'
 * rows, which a paged canvas pages on its own, and a section's header and
 * hand-built rows are fixed blocks drawn once — and a parent is followed by
 * its descendants. A row has a TYPED identity
 * ({@link PlanRowIdType}: the series that made it and the path of entry keys
 * that leads to it), which is what `parent` references, what `links` address,
 * what every callback reports and what focus / collapse / selection state is
 * keyed on. Hierarchy comes from the data's own nesting (a series'
 * `children`), never from a field value; parent aggregates (rollup bands,
 * per-bucket heat means, table subtotals) are derived renderer-side from the
 * tree the `parent` ids encode.
 *
 * This file holds only plain data — no UIComponent slots. Since the
 * data-interface redesign (`Plan Data Interface.md` §3.2/§3.3) that includes
 * the WHOLE row vocabulary: elements (runs, bucket events, chips, event marks,
 * decisions), the row kind and the row itself carry **no `UIComponentType`
 * and no per-element UI embeds** — rich surfaces resolve through the ROOT's
 * `popover` / `hover` / `expandRender` functions over
 * {@link PlanElementRefType} / row refs, so a row is a storable, pageable
 * dataset element. Only the root and the resolver signatures are
 * UIComponent-coupled (`./ir.ts` — the canvas's root, which the `Plan`
 * carrier's payload holds as its `plan`).
 *
 * @packageDocumentation
 */

import {
    type EastType,
    type Expr,
    type ExprType,
    type SubtypeExprOrValue,
    ArrayType,
    BlobType,
    BooleanType,
    DateTimeType,
    DictType,
    FloatType,
    FunctionType,
    IntegerType,
    NullType,
    OptionType,
    StringType,
    StructType,
    VariantType,
} from "@elaraai/east";

import {
    DensityType,
    EventStateType,
    IconType,
    LibraryRefType,
    PagedSourceType,
    StatusValueType,
    TimeResolutionType,
    type TimeResolutionLiteral,
} from "@elaraai/east-ui";
import {
    CarriedEntryType,
    CarriedRowSourceType,
    CarriedWindowType,
    ChartCurveType,
    ChartDomainType,
    ChartTickValuesType,
    ColorSchemeType,
    EditingDraftFieldType,
    EditingPatchEventTypeWith,
    EditingReadinessType,
    EditingSessionFields,
    MatrixFillType,
    TableAggregateType,
    TickFormatType,
    ValueFormatType,
} from "@elaraai/east-ui/internal";
import { ItemColorsType } from "../color/types.js";
import { StatusLookType } from "../utils/status.js";

// ============================================================================
// Instants + axis — the shared scale, in one of three kinds
// ============================================================================

/**
 * One instant on the Plan's shared axis — `{ time | number | ordinal }`, the
 * retired Planner's slot type verbatim (#631). The axis KIND rides every
 * element, so a canvas is typed end to end: a run's `start` / `end`, a tile's
 * `at`, a chart point's `t`, a chip's `from` / `to` and a click payload's
 * `at` are all this variant, and the root's {@link PlanAxisType} declares
 * which arm the canvas positions on.
 *
 * @remarks
 * Every instant on a canvas must ride the axis's arm — a row whose instants
 * ride another arm is a render-time diagnostic naming the row and the axis
 * kind, never a silent misplacement (the Planner's single-axis-kind rule).
 *
 * The element builders take the JS-typed sugar (`Date` ⇒ `time`, `number`
 * ⇒ `number`, `string` ⇒ `ordinal`) and wrap East expressions by their
 * STATIC type (`DateTimeType` ⇒ `time`, `FloatType` / `IntegerType` ⇒
 * `number`, `StringType` ⇒ `ordinal`), so a `DateTimeType` accessor keeps
 * compiling unchanged; `Plan.at.time` / `.number` / `.ordinal` build one
 * explicitly, and element RECORDS stored in data carry the variant itself.
 *
 * @property time - A UTC instant on a `time` axis
 * @property number - A position on a `number` axis (day 1..8, a shift index, a distance)
 * @property ordinal - A declared value on an `ordinal` axis (a workflow phase)
 */
export const PlanInstantType = VariantType({ time: DateTimeType, number: FloatType, ordinal: StringType });
export type PlanInstantType = typeof PlanInstantType;

/** The axis kinds — the arms of {@link PlanInstantType} / {@link PlanAxisType}. */
export type PlanAxisKindLiteral = "time" | "number" | "ordinal";

// ============================================================================
// The phantom axis kind — a TYPE-only brand (#631)
// ============================================================================

/**
 * The phantom axis-kind brand — a `unique symbol` that exists only in the
 * TYPES. Every builder result whose instants have a known kind is intersected
 * with `{ readonly [PlanAxisKindBrand]?: K }` ({@link PlanKinded}): `Plan.at.time(d)`
 * is `"time"`, `Plan.run({ start: r.start })` takes the kind of `r.start`'s
 * static type ({@link PlanKindOf}), a `Plan.series.span` whose accessor
 * returns such runs collects their kind, `Plan.axis.number(...)` declares
 * `"number"` — and the root demands every series' kind lie WITHIN its
 * axis's. A `"time"` series on a `"number"` axis is then a compile error at
 * the `<Plan>` tag, before anything renders.
 *
 * @remarks
 * Nothing changes at runtime or on the wire: the property is optional and
 * never written. Kind-ERASED values — a stored `Plan.Types.Run`, an
 * `Expr<PlanInstantType>`, an East-mapped element list, a `$.let`-bound axis
 * or series list — carry no brand, are accepted on any axis, and remain the
 * render-time `AXIS MISMATCH` diagnostic's job. Chart rows are erased too:
 * a Chart layer's TS face does not expose its x type.
 */
export const PlanAxisKindBrand: unique symbol = Symbol("PlanAxisKind");
/** The type of {@link PlanAxisKindBrand}. */
export type PlanAxisKindBrand = typeof PlanAxisKindBrand;

/**
 * A face `T` branded with the axis kind `K` its instants ride. `never` is the
 * erased brand (assignable to every kind); a union (`"time" | "number"`) is a
 * MIXED face, assignable to no single-kind axis — which is the point.
 *
 * @typeParam T - The TS face (an `ExprType`)
 * @typeParam K - The axis kind(s) the face's instants ride
 */
export type PlanKinded<T, K extends PlanAxisKindLiteral> = T & { readonly [PlanAxisKindBrand]?: K };

/** The raw kind classification of an instant input — see {@link PlanKindOf}. */
type PlanKindOfRaw<T> =
    T extends Date | Expr<DateTimeType> ? "time" :
    T extends number | bigint | Expr<FloatType> | Expr<IntegerType> ? "number" :
    T extends string | Expr<StringType> ? "ordinal" :
    PlanAxisKindBrand extends keyof T
        ? (T extends { readonly [PlanAxisKindBrand]?: infer K } ? Exclude<K, undefined> : never)
        : never;

/**
 * The axis kind an instant INPUT's static type implies — `Date` /
 * `DateTimeType` ⇒ `"time"`; `number` / `bigint` / `FloatType` / `IntegerType`
 * ⇒ `"number"`; `string` / `StringType` ⇒ `"ordinal"`; a branded `Plan.at.*`
 * value its own arm — and `never` when the type says nothing (an
 * `Expr<PlanInstantType>`, a bare variant value, an `Expr<NeverType>`, or a
 * value typed as the whole input union), so an erased input constrains no
 * axis. Distributes over unions: a `Date | number` input is
 * `"time" | "number"`, a MIXED kind no single axis accepts.
 */
export type PlanKindOf<T> = PlanAxisKindLiteral extends PlanKindOfRaw<T> ? never : PlanKindOfRaw<T>;

/**
 * Optional hard lower/upper limits on a `time` axis (#1985): clamps the
 * visible window, horizon brush track, slice range controls, date navigator,
 * panning, `scroll.toNow`, and drag snaps. Independent `min` and `max` allow
 * both two-sided (`{ min: start, max: end }`) and one-sided (`{ min: start }`)
 * constraints.
 *
 * @property min - Hard lower bound (inclusive UTC instant); `none` ⇒ unbounded below
 * @property max - Hard upper bound (exclusive end of the half-open UTC domain); `none` ⇒ unbounded above
 */
export const PlanTimeBoundsType = StructType({
    min: OptionType(DateTimeType),
    max: OptionType(DateTimeType),
});
export type PlanTimeBoundsType = typeof PlanTimeBoundsType;

/**
 * Calendar span unit for `Plan.axis.period` — locks the visible x-axis range to
 * one whole calendar period (`day`, `week`, `month`, `quarter`, or `year`), like
 * Calendar's Timeline view.
 */
export const PlanTimePeriodType = VariantType({
    day:     NullType,
    week:    NullType,
    month:   NullType,
    quarter: NullType,
    year:    NullType,
});
export type PlanTimePeriodType = typeof PlanTimePeriodType;

/** String-literal shorthand for {@link PlanTimePeriodType}. */
export type PlanTimePeriodLiteral = "day" | "week" | "month" | "quarter" | "year";

/**
 * How a `time` axis navigates its window:
 * - `resolution` (`Plan.axis` / `Plan.axis.time`): free-ranging window with
 *   resolution switching (`DAY | WEEK | MONTH`) and optional `HorizonBrush`.
 * - `period` (`Plan.axis.period`): period-locked calendar range (1 whole day,
 *   week, month, quarter, or year) stepped period-by-period, with no brush.
 */
export const PlanTimeModeType = VariantType({
    resolution: StructType({
        window:      OptionType(StructType({ min: DateTimeType, max: DateTimeType })),
        resolution:  TimeResolutionType,
        resolutions: ArrayType(TimeResolutionType),
    }),
    period: StructType({
        period:  PlanTimePeriodType,
        periods: ArrayType(PlanTimePeriodType),
        date:    OptionType(DateTimeType),
    }),
});
export type PlanTimeModeType = typeof PlanTimeModeType;

/**
 * The `time` axis — its navigation mode (`resolution` or `period`), the
 * observed/plan divider, tick format, and optional hard UTC bounds.
 *
 * @remarks
 * Construct via `Plan.axis({ … })` / `Plan.axis.time({ … })` (`resolution`
 * mode) or `Plan.axis.period({ … })` (`period` mode). All timestamps are
 * interpreted in UTC with half-open `[min, max)` windows. When a bound slice
 * carries a datetime range, the slice state supersedes the axis's initial
 * window; there is no fit to the data (#822).
 *
 * @property mode - Navigation mode ({@link PlanTimeModeType}): `resolution` (free window + brush) or `period` (single calendar period, no brush)
 * @property now - The observed/plan split instant. `none` ⇒ no now-line
 * @property format - Tick-label pattern override; `none` ⇒ resolution defaults matching the spec ruler (week ⇒ ISO week `"W27"`, day ⇒ uppercase weekday `"MON"`)
 * @property bounds - Hard UTC lower/upper limits clamping window, brush, range inputs, date picker, panning, and drag snaps (#1985). `none` ⇒ unbounded
 */
export const PlanTimeAxisType = StructType({
    mode:   PlanTimeModeType,
    now:    OptionType(DateTimeType),
    format: OptionType(StringType),
    bounds: OptionType(PlanTimeBoundsType),
});
export type PlanTimeAxisType = typeof PlanTimeAxisType;

/**
 * Optional hard lower/upper limits on a `number` axis (#1985): clamps the
 * visible window, horizon brush track, slice range controls, panning, and
 * `scroll.toNow`. Independent `min` and `max` allow both two-sided (`{ min: 0,
 * max: 24 }`) and one-sided (`{ min: 0 }`) constraints.
 *
 * @property min - Hard lower bound (inclusive); `none` ⇒ unbounded below
 * @property max - Hard upper bound (exclusive end of the half-open domain); `none` ⇒ unbounded above
 */
export const PlanNumberBoundsType = StructType({
    min: OptionType(FloatType),
    max: OptionType(FloatType),
});
export type PlanNumberBoundsType = typeof PlanNumberBoundsType;

/**
 * The `number` axis — a numeric window divided by a `step` (the
 * `TimeResolution` rule, numerically): `[min, max)` ÷ `step` = `n` buckets,
 * bucket edges on whole multiples of `step`.
 *
 * @remarks
 * Construct via `Plan.axis.number({ … })`. When a bound slice carries a
 * `float` / `integer` range, that range is the window (the horizon brush and
 * the `[` / `]` / `n` keys write it back); `window` seeds the unbound case —
 * there is no fit to the data (#822). There is no resolution segment on a
 * number axis — `step` is fixed by the declaration.
 *
 * @property window - Explicit half-open window `[min, max)`. `none` ⇒ the bound slice's numeric range
 * @property step - The bucket width (`> 0`) — `n = window ÷ step`
 * @property now - The observed/plan split position. `none` ⇒ no now-line
 * @property format - Tick-label format (the shared {@link ValueFormatType} — `Chart.format.*`); `none` ⇒ plain numbers
 * @property bounds - Hard lower/upper limits clamping window, brush, range inputs and panning (#1985). `none` ⇒ unbounded
 */
export const PlanNumberAxisType = StructType({
    window: OptionType(StructType({ min: FloatType, max: FloatType })),
    step:   FloatType,
    now:    OptionType(FloatType),
    format: OptionType(ValueFormatType),
    bounds: OptionType(PlanNumberBoundsType),
});
export type PlanNumberAxisType = typeof PlanNumberAxisType;

/**
 * The `ordinal` axis — the declared values ARE the buckets, one column each,
 * in the declared order; the window is the whole list.
 *
 * @remarks
 * Construct via `Plan.axis.ordinal({ … })`. An ordinal axis has no slice
 * range arm: the horizon brush does not mount and the window keys idle — the
 * list is the window. An instant naming a value outside the list positions
 * nowhere (it is culled, like an instant outside a time window).
 *
 * @property values - The ordered labels — the bucket identities and their ruler ticks
 * @property now - The observed/plan split value. `none` ⇒ no now-line
 */
export const PlanOrdinalAxisType = StructType({
    values: ArrayType(StringType),
    now:    OptionType(StringType),
});
export type PlanOrdinalAxisType = typeof PlanOrdinalAxisType;

/**
 * The Plan axis declaration — ONE of the three kinds. The arm IS the
 * declaration: a canvas cannot mix kinds, and every element instant on it
 * must ride the same arm ({@link PlanInstantType}).
 *
 * @property time - A calendar axis: UTC window ÷ resolution ({@link PlanTimeAxisType})
 * @property number - A numeric axis: window ÷ step ({@link PlanNumberAxisType})
 * @property ordinal - A declared list of values, one bucket each ({@link PlanOrdinalAxisType})
 */
export const PlanAxisType = VariantType({
    time:    PlanTimeAxisType,
    number:  PlanNumberAxisType,
    ordinal: PlanOrdinalAxisType,
});
export type PlanAxisType = typeof PlanAxisType;

/**
 * The two grains of one canvas — GROUP (heat strips) and RESOURCE (rows, the
 * default).
 *
 * @remarks
 * The grain changes rows — never the axis, the charts or the vocabulary. Set
 * the initial grain via the root's `grain`; thereafter the toolbar segment
 * drives it as renderer state (observe via `onGrainChange`).
 *
 * @property group - Every group collapsed to its summary heat strip
 * @property resource - Resource rows (the default)
 */
export const PlanGrainType = VariantType({ group: NullType, resource: NullType });
export type PlanGrainType = typeof PlanGrainType;

/** String-literal shorthand for {@link PlanGrainType}. */
export type PlanGrainLiteral = "group" | "resource";

// ============================================================================
// Values — quantities, and how a bucket folds what falls in it (#824)
// ============================================================================

/**
 * How the values that fall in one bucket fold into the one value it shows
 * (#824). A canvas re-buckets every cell and chart point at the scale's
 * resolution: switch WEEK → MONTH over weekly cells and each month shows ONE
 * cell, the fold of its weeks, where it used to stack four.
 *
 * @remarks
 * A bucket holding one value shows it as it is — its label, its text, its own
 * instant — for every fold but `count`. A bucket holding several shows their
 * fold at the bucket's start. Values with nothing in them (a `none` cell, a
 * gap in a chart) are skipped; a bucket with no values left shows none.
 *
 * The defaults follow what the values mean: a heat cell is a level (`mean`),
 * a weight cell the FRACTION of its bucket booked (`mean` — a month's fraction
 * is its weeks' mean, where a sum would fill every bar), a segment the amount
 * each fill holds (`sum`), a table numeral and a chart column an amount
 * (`sum`), and a line or an area a level (`mean`).
 *
 * @property sum - The values added up
 * @property mean - Their mean
 * @property min - The least of them
 * @property max - The greatest of them
 * @property last - The one at the latest instant
 * @property count - How many there are
 */
export const PlanFoldType = VariantType({
    sum:   NullType,
    mean:  NullType,
    min:   NullType,
    max:   NullType,
    last:  NullType,
    count: NullType,
});
export type PlanFoldType = typeof PlanFoldType;

/** String-literal shorthand for {@link PlanFoldType}. */
export type PlanFoldLiteral = "sum" | "mean" | "min" | "max" | "last" | "count";

/**
 * How a line or an area shows the points that fall in one bucket (#1807): as
 * one vertex, their fold ({@link PlanFoldType} — their `mean` unless it
 * declares another), or every point at its own instant (`none`).
 *
 * @remarks
 * `none` keeps a series' detail at every resolution: readings taken many times
 * a bucket each draw where they were taken, so a step line changes at the
 * instant its value did, and a forecast drawn from its last reading meets it
 * there. Where a paged canvas shades its rows past the cap, such a line or
 * area shades by its points' `mean`, the level it draws.
 *
 * @property sum - The values added up
 * @property mean - Their mean
 * @property min - The least of them
 * @property max - The greatest of them
 * @property last - The one at the latest instant
 * @property count - How many there are
 * @property none - No fold: every point drawn at its own instant
 */
export const PlanLineFoldType = VariantType({
    sum:   NullType,
    mean:  NullType,
    min:   NullType,
    max:   NullType,
    last:  NullType,
    count: NullType,
    none:  NullType,
});
export type PlanLineFoldType = typeof PlanLineFoldType;

/** String-literal shorthand for {@link PlanLineFoldType}. */
export type PlanLineFoldLiteral = PlanFoldLiteral | "none";

/**
 * A quantity — a number, its unit, and how it prints (#824). Runs and links
 * carry one: a run's bar prints it after its label, a link prints it as its
 * caption and takes its weight from it, and a parent's rollup band sums its
 * runs' quantities unit by unit.
 *
 * @remarks
 * The number is the value the canvas computes with, and the words are derived
 * from it: `format` (the shared `Format.*` vocabulary, in the viewer's locale)
 * prints `value`, followed by `unit`. `text` overrides the printed caption
 * where the author wants their own words — the value still sums and weighs.
 *
 * @property value - The amount — what sums, weighs and compares
 * @property unit - The unit it is in (`"k sheets"`); quantities in different units never sum together
 * @property format - How `value` prints (`Format.*`); `none` ⇒ the canvas's plain number
 * @property text - The caption to print instead of the formatted value and unit
 */
export const PlanQuantityType = StructType({
    value:  FloatType,
    unit:   OptionType(StringType),
    format: OptionType(TickFormatType),
    text:   OptionType(StringType),
});
export type PlanQuantityType = typeof PlanQuantityType;

/**
 * The scale heat cells paint on — the value at no depth, the value at full
 * depth, and the threshold at or above which a cell wears the warn ring
 * (#824 names it; it used to be three loose options on the heat arm).
 *
 * @property min - The value painted at no depth; `none` ⇒ the least value shown
 * @property max - The value painted at full depth; `none` ⇒ the greatest value shown
 * @property warnAt - The warn-ring threshold (a cell at or above it rings); `none` ⇒ no ring
 */
export const PlanHeatScaleType = StructType({
    min:    OptionType(FloatType),
    max:    OptionType(FloatType),
    warnAt: OptionType(FloatType),
});
export type PlanHeatScaleType = typeof PlanHeatScaleType;

// ============================================================================
// Gutter — the left cell's identity vocabulary
// ============================================================================

/**
 * One chart-series legend chip printed in the gutter (colour swatch + label).
 *
 * @property color - The swatch colour (theme token, e.g. `"teal.solid"`, or CSS colour)
 * @property label - The swatch caption (e.g. `"col"`, `"trend"`)
 */
export const PlanGutterSwatchType = StructType({
    color: StringType,
    label: StringType,
});
export type PlanGutterSwatchType = typeof PlanGutterSwatchType;

/**
 * The gutter identity — the left cell's whole vocabulary.
 *
 * @remarks
 * The factories flatten these fields into their input bags (`label`, `id`,
 * `sub`, `value`, `meta`, `stacked`, `swatches` ride on every row factory).
 *
 * @property label - The row name (12.5/500; groups and names)
 * @property id - `true` ⇒ the label renders as a mono row id (11.5/600 — `H1-P03`, `ON-TIME`); `false` by default
 * @property sub - The muted mono sub line (`"12k/h"`, `"week · 1 lane"`)
 * @property value - The right-aligned mono value slot (`"94.2%"`, `"82"`) — the same aggregate slot a table group header uses
 * @property meta - The group meta line (`"8 rs · 82%"`)
 * @property stacked - `true` ⇒ two-line layout (label over sub; row min-height 42px); `false` by default
 * @property swatches - Chart-series legend chips printed under the label
 */
export const PlanGutterType = StructType({
    label:    StringType,
    id:       BooleanType,
    sub:      OptionType(StringType),
    value:    OptionType(StringType),
    meta:     OptionType(StringType),
    stacked:  BooleanType,
    swatches: ArrayType(PlanGutterSwatchType),
});
export type PlanGutterType = typeof PlanGutterType;

// ============================================================================
// Span-row leaf data — ports, rollup, bands
// ============================================================================

/**
 * A quantity in/out port glyph on a span row — cross-row relations are
 * quantity through ports, never dependency arrows.
 *
 * @property at - The instant the quantity moves
 * @property label - Optional port caption (e.g. `"−24 k sheets"`)
 */
export const PlanPortType = StructType({
    at:    PlanInstantType,
    label: OptionType(StringType),
});
export type PlanPortType = typeof PlanPortType;

/**
 * How a parent span row rolls its descendants' runs up into bands.
 *
 * @property union - One band per busy interval (any child busy — the default)
 * @property byStatus - One thin band per status, stacked
 * @property sum - Quantity series emphasis (band quantities carry the sums — feed a chart row for the full series)
 */
export const PlanRollupType = VariantType({ union: NullType, byStatus: NullType, sum: NullType });
export type PlanRollupType = typeof PlanRollupType;

/** String-literal shorthand for {@link PlanRollupType}. */
export type PlanRollupLiteral = "union" | "byStatus" | "sum";

/**
 * How an event kind draws on a Plan (#1190, `Plan Builder Spec.md` §5.1) — a
 * kind's `draw`. A resource shows one row per way its kinds draw, and kinds
 * that draw alike share it.
 *
 * @property span - Bars from a start to an end
 * @property buckets - Tiles in bucket cells
 * @property cards - Chips spanning whole buckets
 * @property marks - Marks at instants
 */
export const PlanDrawType = VariantType({ span: NullType, buckets: NullType, cards: NullType, marks: NullType });
export type PlanDrawType = typeof PlanDrawType;

/** String-literal shorthand for {@link PlanDrawType}. */
export type PlanDrawLiteral = "span" | "buckets" | "cards" | "marks";

// ============================================================================
// Bucket-row leaf data — cell markers + the tile geometry vocabulary
// ============================================================================

/**
 * A status marker on a bucket cell — rings the cell, paints the corner status
 * icon, and surfaces `message` as a hover tooltip (the Planner marker,
 * verbatim).
 *
 * @property at - The bucket instant the marker rings
 * @property lane - The lane key within the cell (`none` in an unbucketed row)
 * @property status - The semantic status — drives colour + paired icon
 * @property message - The tooltip text
 */
export const PlanCellMarkerType = StructType({
    at:      PlanInstantType,
    lane:    OptionType(StringType),
    status:  StatusValueType,
    message: StringType,
});
export type PlanCellMarkerType = typeof PlanCellMarkerType;

/**
 * Which axis a bucket-event tile stretches to fill its cell on. Absent ⇒ the
 * tile is content-sized (intrinsic).
 *
 * @property horizontal - Fill the cell width
 * @property vertical - Fill the cell height
 * @property both - Fill both axes
 */
export const PlanStretchType = VariantType({ horizontal: NullType, vertical: NullType, both: NullType });
export type PlanStretchType = typeof PlanStretchType;

/** String-literal shorthand for {@link PlanStretchType}. */
export type PlanStretchLiteral = "horizontal" | "vertical" | "both";

/**
 * One alignment position for a tile's content along a single axis.
 *
 * @property start - Align to the start (left / top)
 * @property center - Centre
 * @property end - Align to the end (right / bottom)
 */
export const PlanContentAlignType = VariantType({ start: NullType, center: NullType, end: NullType });
export type PlanContentAlignType = typeof PlanContentAlignType;

/** String-literal shorthand for {@link PlanContentAlignType}. */
export type PlanContentAlignLiteral = "start" | "center" | "end";

/**
 * Where a bucket-event tile's content sits inside the tile — a two-axis
 * alignment. Both axes default to `start` (top-left) when omitted.
 *
 * @property horizontal - Horizontal content alignment (→ `justifyContent`)
 * @property vertical - Vertical content alignment (→ `alignItems`)
 */
export const PlanContentType = StructType({
    horizontal: OptionType(PlanContentAlignType),
    vertical:   OptionType(PlanContentAlignType),
});
export type PlanContentType = typeof PlanContentType;

/**
 * A bucket-event tile's optional attention animation. `pulse` honours
 * `prefers-reduced-motion`.
 *
 * @property none - No animation (the default)
 * @property pulse - A gentle opacity pulse
 */
export const PlanAnimationType = VariantType({ none: NullType, pulse: NullType });
export type PlanAnimationType = typeof PlanAnimationType;

/** String-literal shorthand for {@link PlanAnimationType}. */
export type PlanAnimationLiteral = "none" | "pulse";

// ============================================================================
// Chart-row leaf data — first-class, data-only layers
// ============================================================================

/**
 * One `{t, y}` point of a Plan chart layer — the reified form every consumed
 * Chart layer builder reduces to. The x accessor's arm follows its static
 * type (`DateTimeType` ⇒ `time`, numeric ⇒ `number`, `StringType` ⇒
 * `ordinal`) and must match the canvas axis at render.
 *
 * @remarks
 * A `y` that is not a finite number (`NaN`) is a GAP — a missing
 * observation: a line or an area breaks there instead of bridging it, a
 * column draws nothing, and the value counts toward no axis domain.
 *
 * @property t - The instant on the shared scale
 * @property y - The measure value (`NaN` ⇒ a gap)
 */
export const PlanChartPointType = StructType({ t: PlanInstantType, y: FloatType });
export type PlanChartPointType = typeof PlanChartPointType;

/**
 * Which y-axis a chart layer scales against. Left ticks print inside the
 * plot's left edge; right ticks inside its right edge.
 *
 * @property left - The left (primary) y-axis
 * @property right - The right (secondary) y-axis
 */
export const PlanAxisSideType = VariantType({ left: NullType, right: NullType });
export type PlanAxisSideType = typeof PlanAxisSideType;

/** String-literal shorthand for {@link PlanAxisSideType}. */
export type PlanAxisSideLiteral = "left" | "right";

/**
 * A breach threshold on a chart layer — buckets/points beyond it render in
 * the warn tone, and contiguous breach buckets derive the outlined breach
 * rectangle at expanded density.
 *
 * @property above - Breach when the value exceeds this threshold
 * @property below - Breach when the value falls below this threshold
 */
export const PlanBreachType = VariantType({ above: FloatType, below: FloatType });
export type PlanBreachType = typeof PlanBreachType;

/**
 * One `{t, lo, hi}` point of a band (area-range) chart layer. A bound that is
 * not finite (`NaN`) makes the point a gap: the band breaks there.
 *
 * @property t - The instant on the shared scale
 * @property lo - The lower bound
 * @property hi - The upper bound
 */
export const PlanChartBandPointType = StructType({ t: PlanInstantType, lo: FloatType, hi: FloatType });
export type PlanChartBandPointType = typeof PlanChartBandPointType;

/**
 * One `{t, y, size}` point of a scatter chart layer (#1753) — a point, and the
 * magnitude a bubble draws it at.
 *
 * @remarks
 * A point with a `size` is a bubble: its area is in proportion to its size,
 * against the greatest size among the row's scatter points — a `Chart.Scatter`'s
 * `size` encoding gives one. A point with none draws its layer's dot. A `y`
 * that is not finite (`NaN`) draws nothing.
 *
 * @property t - The instant on the shared scale
 * @property y - The measure value (`NaN` ⇒ nothing drawn)
 * @property size - Its magnitude, which its bubble's area is in proportion to (`none` ⇒ its layer's dot)
 */
export const PlanChartScatterPointType = StructType({ t: PlanInstantType, y: FloatType, size: OptionType(FloatType) });
export type PlanChartScatterPointType = typeof PlanChartScatterPointType;

/**
 * How a chart layer draws (#1753) — the styling its `Chart.*` builder carries
 * (east-ui's `MarkStyle`), or a `Plan.layer` / `Plan.line` … channel gives it,
 * kept for the canvas to draw. Each part left unset draws its mark's own look.
 *
 * @remarks
 * A layer with a `label` is a named SERIES: the legend and the tooltip call it
 * by it, and layers of one name are one series, which share a colour. A
 * named series with no `color` takes the next of the chart rules' series
 * colours — the brand, then teal, purple, blue and orange — in the order its
 * name first appears in the row; an unnamed layer with none draws in its
 * mark's own ink.
 *
 * A line draws solid up to now and dashed after it, its planned part. A line
 * with a `dash` of its own keeps it on both sides of now, its planned part
 * drawn fainter.
 *
 * @property label - Its name, which the legend and the tooltip call it by
 * @property color - Its colour: a theme token (`"teal.solid"`) or a CSS colour
 * @property curve - How a line, an area or a band joins its points (`none` ⇒ straight): a `stepAfter` holds each value up to its next point, and up to a gap that follows it, where the series breaks (#1807)
 * @property width - A stroke's width, px
 * @property dash - A stroke's dash pattern (`"6 4"`); `none` ⇒ solid
 * @property dots - Whether every point draws a dot — a point with no neighbour to join draws one regardless
 * @property fillOpacity - An area's or a band's fill strength, 0–1 (`none` ⇒ its mark's light wash)
 * @property opacity - A stroke's or a dot's strength, 0–1
 * @property size - A scatter's dot radius, px, for a point with no size of its own
 * @property stack - The stack it piles on: the columns that share one accumulate, as do the areas that share one; columns that share none stand side by side
 * @property legend - Whether the legend lists it
 * @property tooltip - Whether the tooltip reads it
 * @property order - Where it draws among the row's layers: higher draws later (`none` ⇒ 0, in the order declared)
 */
export const PlanChartStyleType = StructType({
    label:       OptionType(StringType),
    color:       OptionType(StringType),
    curve:       OptionType(ChartCurveType),
    width:       OptionType(FloatType),
    dash:        OptionType(StringType),
    dots:        BooleanType,
    fillOpacity: OptionType(FloatType),
    opacity:     OptionType(FloatType),
    size:        OptionType(FloatType),
    stack:       OptionType(StringType),
    legend:      BooleanType,
    tooltip:     BooleanType,
    order:       OptionType(FloatType),
});
export type PlanChartStyleType = typeof PlanChartStyleType;

/**
 * A chart row's y-axis declaration — the Chart axis vocabulary
 * ({@link ChartDomainType} / {@link ChartTickValuesType} /
 * {@link ValueFormatType}), restricted to a value axis: only the `number`
 * arms are meaningful (a Plan chart row's time axis is the shared canvas
 * scale, never per-axis).
 *
 * @property domain - Explicit `[min, max]` extent (`none` ⇒ derived from what the row draws: its values, an area's and each column's baseline, every stack's ends, and its reference lines' values and target zones' ranges)
 * @property tickValues - Explicit tick positions printed at the gutter/plot edge (`none` ⇒ `numTicks`' round values, else none)
 * @property numTicks - About how many numbers it prints where it declares no `tickValues` (#1753): round values across its domain, which they never move (`none` ⇒ none)
 * @property format - Optional tick format (the shared {@link ValueFormatType} — `Chart.format.*`)
 * @property label - Its unit (`"k sheets"`), which a legend names beside each series on the axis (#1753)
 */
export const PlanChartAxisType = StructType({
    domain:     OptionType(ChartDomainType),
    tickValues: OptionType(ChartTickValuesType),
    numTicks:   OptionType(FloatType),
    format:     OptionType(ValueFormatType),
    label:      OptionType(StringType),
});
export type PlanChartAxisType = typeof PlanChartAxisType;

/**
 * One data-only chart layer on a chart row — the reified form of a consumed
 * `Chart.*` layer builder. The canvas renders every mark itself against the
 * shared scale; nothing of `ChartSpec` reaches the Plan IR.
 *
 * @remarks
 * Renderer vocabulary (fixed by the spec, not the IR): lines draw solid ≤ now
 * and dashed after; columns observed `ink`, planned brand at half strength,
 * breach warn; columns that share a `stack` accumulate, each value axis
 * stacking on its own — positive parts up from the baseline, negative parts
 * down — and the columns of a bucket that share no stack stand side by side
 * in it, a stack in one place; areas that share a `stack` pile up as columns
 * do; a scatter point with a `size` is a bubble. Each data layer draws as its
 * `style` says ({@link PlanChartStyleType}, #1753). A refLine is a dotted rule
 * with a mono caption — or ruled in its own `dash` — in its `color` or the
 * label ink, its caption in its colour too; a refBand washes a span of
 * instants (`x`), a range of values on its axis (`y`, a target zone), or the
 * rectangle where they meet, a bound it is not given reaching the plot's edge,
 * in its `color` or the paper wash. Every mark sits at its true instant — a
 * point beyond the window keeps its position and the plot clips it. Hovering
 * a bucket reads each data layer's value there, where the row's `tooltip` is
 * on.
 * `Chart.Bar` (horizontal) is a build-time error on every axis kind —
 * horizontal bars flip the frame the shared axis owns.
 *
 * A line, an area and a column series FOLD what falls in one bucket (#824):
 * at a coarser resolution than its points, a column series draws one column
 * per bucket — the `sum` of its points there by default — and a line or an
 * area one vertex — their `mean` ({@link PlanFoldType}). A line or an area
 * whose fold is `none` draws every point at its own instant instead
 * ({@link PlanLineFoldType}, #1807). Scatter points and bands draw every point
 * where it is.
 *
 * @property line - A continuous line series (optional breach threshold; folds by `mean`, or keeps every point)
 * @property area - A filled area series (folds by `mean`, or keeps every point; its style's `stack` piles it)
 * @property column - Per-bucket columns (optional breach; folds by `sum`; its style's `stack` piles it)
 * @property scatter - Point markers, a point with a `size` a bubble ({@link PlanChartScatterPointType})
 * @property band - A filled range (lo/hi per instant)
 * @property refLine - A horizontal reference line at a y value: its caption, its `dash` (`none` ⇒ dotted) and its `color` (`none` ⇒ the label ink)
 * @property refBand - A reference band (#1753): a span of instants (`x`), a range of values on its `axis` (`y` — a target zone), or both; `none` reaches the plot's edge. Its caption and its `color` (`none` ⇒ the paper wash)
 * @property refDot - A reference marker at an instant × y value
 */
export const PlanChartLayerType = VariantType({
    line:    StructType({ points: ArrayType(PlanChartPointType), axis: PlanAxisSideType,
                          breach: OptionType(PlanBreachType), fold: PlanLineFoldType, style: PlanChartStyleType }),
    area:    StructType({ points: ArrayType(PlanChartPointType), axis: PlanAxisSideType, fold: PlanLineFoldType,
                          style: PlanChartStyleType }),
    column:  StructType({ points: ArrayType(PlanChartPointType), axis: PlanAxisSideType,
                          breach: OptionType(PlanBreachType), fold: PlanFoldType, style: PlanChartStyleType }),
    scatter: StructType({ points: ArrayType(PlanChartScatterPointType), axis: PlanAxisSideType, style: PlanChartStyleType }),
    band:    StructType({ points: ArrayType(PlanChartBandPointType), axis: PlanAxisSideType, style: PlanChartStyleType }),
    refLine: StructType({ y: FloatType, axis: PlanAxisSideType, label: OptionType(StringType),
                          dash: OptionType(StringType), color: OptionType(StringType) }),
    refBand: StructType({ x: OptionType(StructType({ from: PlanInstantType, to: PlanInstantType })),
                          y: OptionType(StructType({ lo: FloatType, hi: FloatType })), axis: PlanAxisSideType,
                          label: OptionType(StringType), color: OptionType(StringType) }),
    refDot:  StructType({ t: PlanInstantType, y: FloatType, axis: PlanAxisSideType,
                          label: OptionType(StringType) }),
});
export type PlanChartLayerType = typeof PlanChartLayerType;

/**
 * A chart row's height mode — spark (32px resting), expanded (88px), or an
 * explicit height for a composed chart (via `Plan.fixed("120px")` — a CSS px
 * size, the same String type as every component height).
 *
 * @property spark - The 32px resting sparkline density
 * @property expanded - The 88px expanded density
 * @property fixed - An explicit CSS px size (`"120px"`)
 */
export const PlanChartHeightType = VariantType({ spark: NullType, expanded: NullType, fixed: StringType });
export type PlanChartHeightType = typeof PlanChartHeightType;

/** String-literal shorthand for the non-fixed arms of {@link PlanChartHeightType}. */
export type PlanChartHeightLiteral = "spark" | "expanded";

// ============================================================================
// Heat-row leaf data — heat depth / weight bars / segment compositions
// ============================================================================

/**
 * One heat cell — a per-bucket scalar rendered as colour depth.
 *
 * @property at - The bucket instant
 * @property value - The scalar (`none` ⇒ the 45° no-data hatch + `–`)
 * @property label - Optional printed value text (shown when the cell is ≥ 12px tall); without one, a cell prints
 *   its value only when its arm declares a `format` (#824)
 */
export const PlanHeatCellType = StructType({
    at:    PlanInstantType,
    value: OptionType(FloatType),
    label: OptionType(StringType),
});
export type PlanHeatCellType = typeof PlanHeatCellType;

/**
 * One weight cell — a per-bucket booked-vs-free bar (the Matrix weight-bar
 * recipe). Planned buckets render pale.
 *
 * @property at - The bucket instant
 * @property fraction - The 0..1 filled fraction
 * @property planned - `true` ⇒ the pale planned treatment
 */
export const PlanWeightCellType = StructType({
    at:       PlanInstantType,
    fraction: FloatType,
    planned:  BooleanType,
});
export type PlanWeightCellType = typeof PlanWeightCellType;

/**
 * One segment of a segment-cell bar (the Matrix segment recipe).
 *
 * @property fill - The status-leveraged fill (see `MatrixFillType`)
 * @property weight - The proportional weight (normalised with siblings)
 * @property label - Optional in-bar % text (printed when the segment is wide enough)
 */
export const PlanSegmentType = StructType({
    fill:   MatrixFillType,
    weight: FloatType,
    label:  OptionType(StringType),
});
export type PlanSegmentType = typeof PlanSegmentType;

/**
 * One segment cell — a per-bucket composition bar.
 *
 * @property at - The bucket instant
 * @property segments - The weighted segments
 */
export const PlanSegmentCellType = StructType({
    at:       PlanInstantType,
    segments: ArrayType(PlanSegmentType),
});
export type PlanSegmentCellType = typeof PlanSegmentCellType;

/**
 * One declared stage (category) of a stacked vertical bar cell (#1983).
 *
 * @property key - Category key matching entries in each cell's `values` dict
 * @property label - Optional display label for tooltips and the docked legend (defaults to `key`)
 * @property color - Optional theme colour token (e.g. `"brand.solid"`, `"accent.orange"`) or CSS colour; `none` ⇒ design-system accent sequence
 */
export const PlanBarStageType = StructType({
    key:   StringType,
    label: OptionType(StringType),
    color: OptionType(StringType),
});
export type PlanBarStageType = typeof PlanBarStageType;

/**
 * One stacked vertical bar cell — a per-bucket category breakdown (#1983).
 *
 * @property at - The bucket instant
 * @property values - Category amounts keyed by stage key (`Dict<String, Float>`)
 * @property label - Optional printed value text (shown when the column has room)
 */
export const PlanBarCellType = StructType({
    at:     PlanInstantType,
    values: DictType(StringType, FloatType),
    label:  OptionType(StringType),
});
export type PlanBarCellType = typeof PlanBarCellType;

/**
 * A heat row's cells — one of the four cell recipes, each declaring how a
 * bucket folds the cells that fall in it and how their values print (#824, #1983).
 *
 * @remarks
 * `heat` carries the scale its own cells paint on ({@link PlanHeatScaleType}:
 * `min`/`max`, defaulting to the extent shown, and the `warnAt` ring). Group
 * summary strips (§5) are any arm of this variant computed over descendants or
 * declared on the group.
 *
 * `fold` ({@link PlanFoldType}) is how a coarser resolution than the cells'
 * shows them — one cell per bucket: heat `mean`, weight `mean`, bars `mean` by
 * default (levels and capacity fractions), segments `sum` (each fill's weight
 * adds up, then normalises). `format` prints the arm's values where the canvas
 * prints one: a heat cell without a `label` of its own, a folded or derived
 * heat cell, a bar cell's breakdown and total, and the words a reader hears
 * for a weight or a segment share.
 *
 * @property heat - Colour-depth cells, their scale, fold (`mean`) and format
 * @property weight - Booked-vs-free weight bars, their fold (`mean`) and format
 * @property segments - Weighted segment compositions, their fold (`sum`) and format
 * @property bars - Stacked vertical bar cells scaled against `max`, their stages, outline, warn threshold, fold (`mean`), format and docked legend options
 */
export const PlanHeatCellsType = VariantType({
    heat:     StructType({ cells: ArrayType(PlanHeatCellType), scale: PlanHeatScaleType,
                           fold: PlanFoldType, format: OptionType(TickFormatType) }),
    weight:   StructType({ cells: ArrayType(PlanWeightCellType),
                           fold: PlanFoldType, format: OptionType(TickFormatType) }),
    segments: StructType({ cells: ArrayType(PlanSegmentCellType),
                           fold: PlanFoldType, format: OptionType(TickFormatType) }),
    bars:     StructType({
        cells:       ArrayType(PlanBarCellType),
        stages:      ArrayType(PlanBarStageType),
        max:         OptionType(FloatType),
        warnAt:      OptionType(FloatType),
        outline:     BooleanType,
        fold:        PlanFoldType,
        format:      OptionType(TickFormatType),
        legend:      BooleanType,
        legendTitle: OptionType(StringType),
    }),
});
export type PlanHeatCellsType = typeof PlanHeatCellsType;

/**
 * How a parent heat row derives its per-bucket cells from its children.
 *
 * @property mean - The per-bucket mean over children
 * @property max - The per-bucket maximum
 * @property sum - The per-bucket sum
 */
export const PlanAggregateType = VariantType({ mean: NullType, max: NullType, sum: NullType });
export type PlanAggregateType = typeof PlanAggregateType;

/** String-literal shorthand for {@link PlanAggregateType}. */
export type PlanAggregateLiteral = "mean" | "max" | "sum";

/**
 * What a collapsed group strip shows (#824) — ONE declaration, where there
 * used to be two independent options (explicit cells, and an aggregate) that
 * could both be set.
 *
 * @property none - A plain band
 * @property cells - Explicit strip cells
 * @property aggregate - Cells the canvas derives from the members' heat cells, per bucket
 */
export const PlanGroupSummaryType = VariantType({
    none:      NullType,
    cells:     PlanHeatCellsType,
    aggregate: PlanAggregateType,
});
export type PlanGroupSummaryType = typeof PlanGroupSummaryType;

// ============================================================================
// Table-row leaf data — bucketed numerals
// ============================================================================

/**
 * A table cell's semantic tone.
 *
 * @property neg - Negative emphasis (shortfalls print in the negative ink)
 * @property muted - Muted (the no-data em-dash)
 */
export const PlanTableToneType = VariantType({ neg: NullType, muted: NullType });
export type PlanTableToneType = typeof PlanTableToneType;

/**
 * One table-row cell — a per-bucket numeral.
 *
 * @remarks
 * The RENDERER prints `value` through the row's `format` (the shared
 * {@link ValueFormatType}); `text` is an explicit display override and
 * `tone` an explicit tone override (else negatives derive `neg`, `none`
 * the muted em-dash).
 *
 * @property at - The bucket instant
 * @property value - The numeric value (`none` ⇒ the muted em-dash)
 * @property text - Optional explicit display override
 * @property tone - Optional explicit semantic tone override
 */
export const PlanTableCellType = StructType({
    at:    PlanInstantType,
    value: OptionType(FloatType),
    text:  OptionType(StringType),
    tone:  OptionType(PlanTableToneType),
});
export type PlanTableCellType = typeof PlanTableCellType;

/** String-literal shorthand for {@link PlanTableToneType}. */
export type PlanTableToneLiteral = "neg" | "muted";

/**
 * How a multi-series table row lays its per-bucket values out — side by side
 * (`horizontal`, the default) or stacked lines (`vertical`; the row grows to
 * fit the stack).
 *
 * @property horizontal - Values print side by side in the right-aligned cell
 * @property vertical - Values stack as lines (the row grows)
 */
export const PlanTableSplitType = VariantType({ horizontal: NullType, vertical: NullType });
export type PlanTableSplitType = typeof PlanTableSplitType;

/** String-literal shorthand for {@link PlanTableSplitType}. */
export type PlanTableSplitLiteral = "horizontal" | "vertical";

/**
 * One value series of a table row — its own raw cells plus the POSITION's
 * style declarations. Style is declared ONCE per series (wire-lean — never
 * replicated per cell); the cells stay raw values, with the same rare
 * per-cell `text`/`tone` overrides a single-series cell has.
 *
 * @property cells - The series' per-bucket cells (raw values)
 * @property format - Numeral format override for this series (`none` ⇒ the row's `format`)
 * @property tone - Default tone for the series' values (per-cell tones and derived neg/muted win)
 * @property strong - Semibold emphasis for this series' values (`false` by default)
 * @property rollup - `true` ⇒ this series feeds declared parent aggregation — flag none and every series does (`false` by default)
 * @property fold - How a bucket folds the cells that fall in it at a coarser resolution ({@link PlanFoldType}; `sum` by default, #824)
 */
export const PlanTableSeriesType = StructType({
    cells:  ArrayType(PlanTableCellType),
    format: OptionType(TickFormatType),
    tone:   OptionType(PlanTableToneType),
    strong: BooleanType,
    rollup: BooleanType,
    fold:   PlanFoldType,
});
export type PlanTableSeriesType = typeof PlanTableSeriesType;

/**
 * A table row's emphasis — body, header (caption-styled numerals) or footer
 * (the 2px top rule).
 *
 * @property body - A plain body row
 * @property header - The caption-styled header emphasis
 * @property footer - The footer emphasis (2px top rule, bold numerals)
 */
export const PlanTableEmphasisType = VariantType({ body: NullType, header: NullType, footer: NullType });
export type PlanTableEmphasisType = typeof PlanTableEmphasisType;

/** String-literal shorthand for {@link PlanTableEmphasisType}. */
export type PlanTableEmphasisLiteral = "body" | "header" | "footer";

// ============================================================================
// Event-row leaf data — the mark kind
// ============================================================================

/**
 * An event mark's kind — ● milestone, ◇/◆ decision (pending / applied), or
 * ▲ exception.
 *
 * @property milestone - A milestone dot (`--ink-4`)
 * @property decision - A decision diamond; `applied` fills it
 * @property exception - A warn exception triangle
 */
export const PlanEventMarkKindType = VariantType({
    milestone: NullType,
    decision:  StructType({ applied: BooleanType }),
    exception: NullType,
});
export type PlanEventMarkKindType = typeof PlanEventMarkKindType;

// ============================================================================
// Refs + callback payloads
// ============================================================================

/**
 * A row's identity (#822) — which series made it, and the path of entry keys
 * that leads to it. Every callback that names a row (`onSelect`, an element
 * ref's `row`, `links`, `expand`) carries this; `Plan.ref` /
 * `Plan.sectionRef` build one.
 *
 * @remarks
 * A path segment is an entry's key: at the top level the source key — the
 * String itself, or its `.east` text (`printFor(K)`) for any other key type —
 * and below that a `Dict` child's key or an `Array` child's index. A path is
 * unique by construction (keys within a collection, indices within an array),
 * and series keys are unique across the whole series tree, so two rows can
 * share an id only when a hand-built `Plan.series.rows` repeats a key — which
 * renders as a row diagnostic, never a silent drop.
 *
 * A drag grammar `CellRef.row` carries the id's canonical text
 * (`printFor(PlanRowIdType)`), so the shared drag grammar stays string-based.
 *
 * @property entry - A row made from a source entry (or a hand-built row): `{ series, path }` — `["H1"]`, `["H1", "p03"]`
 * @property section - A section header (`Plan.series.section`), at its parent's path
 */
export const PlanRowIdType = VariantType({
    entry:   StructType({ series: StringType, path: ArrayType(StringType) }),
    section: StructType({ series: StringType, path: ArrayType(StringType) }),
});
export type PlanRowIdType = typeof PlanRowIdType;

/**
 * One run, by reference — its row's id and its key. What a `run` element ref
 * carries, and what a link's two ends are.
 *
 * @property row - The row's id
 * @property run - The run key
 */
export const PlanRunRefType = StructType({ row: PlanRowIdType, run: StringType });
export type PlanRunRefType = typeof PlanRunRefType;

/**
 * One canvas element, by reference — what the root's ONE element callback
 * (`onElementClick`, #824) and its generalized `popover` / `hover` resolvers
 * (`Plan Data Interface.md` §3.3) are called with. Each ref carries the row's
 * id plus the element's key, so one function covers every element kind.
 *
 * @remarks
 * Span decision diamonds ride the `mark` arm (mark keys are unique per row).
 * A cell names its bucket by its instant (on the axis's arm), never an index:
 * the cell's own instant, or — for a bucket that folds several cells — the
 * bucket's start. A link names itself by its key and its two ends; it belongs
 * to no one row. A resolver returning `none` for a ref opens no surface —
 * per-element presence is the author's decision, made lazily at interaction
 * time.
 *
 * @property run - A span run bar (`{ row, run }`)
 * @property event - A bucket-event tile (`{ row, event }`)
 * @property chip - A cards chip (`{ row, chip }`)
 * @property mark - An event-row mark or span decision diamond (`{ row, mark }`)
 * @property cell - A heat / table / weight / segment bucket cell (`{ row, at }`)
 * @property link - A link ribbon (`{ key, from, to }` — the runs it joins)
 */
export const PlanElementRefType = VariantType({
    run:   PlanRunRefType,
    event: StructType({ row: PlanRowIdType, event: StringType }),
    chip:  StructType({ row: PlanRowIdType, chip: StringType }),
    mark:  StructType({ row: PlanRowIdType, mark: StringType }),
    cell:  StructType({ row: PlanRowIdType, at: PlanInstantType }),
    link:  StructType({ key: StringType, from: PlanRunRefType, to: PlanRunRefType }),
});
export type PlanElementRefType = typeof PlanElementRefType;

/**
 * The `onGroupToggle` payload — a row with children was expanded or collapsed
 * (fires after the in-place swap).
 *
 * @property row - The row's id
 * @property expanded - The new expansion state
 */
export const PlanGroupToggleEventType = StructType({ row: PlanRowIdType, expanded: BooleanType });
export type PlanGroupToggleEventType = typeof PlanGroupToggleEventType;

// ============================================================================
// Editing — the gestures a draft is made by (#880)
// ============================================================================

/**
 * A library card dropped on a row (#880) — what an editable series' `create`
 * builds its new item from.
 *
 * @remarks
 * `at` is the start of the bucket the card landed in, on the axis's arm (a
 * time axis's UTC instant, a number axis's bucket start, an ordinal axis's
 * value) — the same instant a `cell` element ref reports.
 *
 * `id` is the new item's id (#1436): the renderer mints it as the card lands,
 * unique among every id the canvas holds (`crypto.randomUUID()`, as a Roster's
 * keys are), and the series puts the item into its collection under it.
 *
 * @property from - The card — the library that declared it and its item key
 * @property row - The row it landed on
 * @property at - The start of the bucket it landed in
 * @property duplicate - Whether the drag was an alt-drag copy
 * @property id - The new item's id, minted by the renderer
 */
export const PlanDropType = StructType({
    from:      LibraryRefType,
    row:       PlanRowIdType,
    at:        PlanInstantType,
    duplicate: BooleanType,
    id:        StringType,
});
export type PlanDropType = typeof PlanDropType;

/**
 * A run, chip, tile or mark moved or resized (#825) — where its item goes and
 * the instants it takes there, which the series writes into the time fields
 * its elements' read names (`Plan.items(field, { from, to } | { at }, draw)`,
 * #1436).
 *
 * @remarks
 * `key` is the element's key, which is its item's id in the collection. A move
 * along its own row, or a resize, has `to` equal to `from`, and sets the
 * item's instants where it is. A move to another row takes the item out of
 * its row's collection under its id and puts it, with its new instants, into
 * the target row's under the same id — even when the two rows come from
 * different entries, which is then one gesture over both. A point element (a
 * tile, a mark) moves to `start`, and `end` repeats it. A row's collection
 * keeps its ids unique, so a move onto a row whose collection already holds
 * the id is refused.
 *
 * @property key - The element's key — its item's id
 * @property from - The row it was on
 * @property to - The row it goes to — `from` itself for a resize, or a move along its row
 * @property start - Its start after the gesture (a point element's instant)
 * @property end - Its end after the gesture (a point element's instant again)
 */
export const PlanMoveType = StructType({
    key:   StringType,
    from:  PlanRowIdType,
    to:    PlanRowIdType,
    start: PlanInstantType,
    end:   PlanInstantType,
});
export type PlanMoveType = typeof PlanMoveType;

/**
 * A number typed into a table row's cell (#1436) — the value its position's
 * collection holds at the bucket's start, the collection's key: set where the
 * collection holds one there, added where it holds none, deleted when the
 * cell is cleared.
 *
 * @remarks
 * A position takes typed numbers when its series declares `edit: true` over
 * a values read — `Plan.series.table`'s `cells`, or a `Plan.tableSeries`
 * position — which its rows say in {@link PlanRowEditsType}'s `values`. The
 * number is the value stored: a `Float` collection's as it is, an `Option` of
 * a `Float`'s as `some`, an `Integer` collection's when it is whole.
 *
 * @property row - The row it was typed on
 * @property position - The position typed into: its index among the row's table series, `0` for its `cells`
 * @property at - The bucket's start, on the axis arm — the key the value is written under
 * @property value - The number typed, or `none` when the cell was cleared
 */
export const PlanValueEditType = StructType({
    row:      PlanRowIdType,
    position: IntegerType,
    at:       PlanInstantType,
    value:    OptionType(FloatType),
});
export type PlanValueEditType = typeof PlanValueEditType;

/**
 * A gesture on the canvas — what one draft is made by (#880). A series writes
 * it into the entry its row came from, through the collection its elements'
 * read names (#1436): a drop as a new item under its minted id, a move into
 * the item's named times (and, across rows, into another row's collection —
 * #825).
 *
 * @property drop - A library card dropped on a row
 * @property move - A run, chip, tile or mark moved or resized ({@link PlanMoveType}, #825)
 * @property value - A number typed into a table cell, or the cell cleared ({@link PlanValueEditType}, #1436)
 */
export const PlanGestureType = VariantType({
    drop:    PlanDropType,
    move:    PlanMoveType,
    value:   PlanValueEditType,
});
export type PlanGestureType = typeof PlanGestureType;

/**
 * How a row's elements move (#825) — present when its series declares `edit`,
 * its elements read with `Plan.items`, whose named times a move writes
 * (#1436).
 *
 * @remarks
 * `items` is the East type of the row's items, as East prints it: a run, chip,
 * tile or mark moves onto another row only when that row's items are the same
 * type, since the item itself changes lists. `resize` says whether the
 * elements have two ends to drag (a run, a chip) or one instant (a tile, a
 * mark).
 *
 * @property items - The row's item type, printed — rows of one item type share it
 * @property resize - Whether its elements have a start and an end to resize
 */
export const PlanMoveEditsType = StructType({
    items:  StringType,
    resize: BooleanType,
});
export type PlanMoveEditsType = typeof PlanMoveEditsType;

/**
 * A table position that takes a typed number (#1436, #1438): which one, and
 * whether its collection holds whole numbers, so the canvas's input refuses a
 * fraction where the series would write nothing.
 *
 * @property position - Its index among the row's table series, `0` for its `cells`
 * @property whole - Its collection holds Integers: it takes whole numbers only
 */
export const PlanTypedPositionType = StructType({
    position: IntegerType,
    whole:    BooleanType,
});
export type PlanTypedPositionType = typeof PlanTypedPositionType;

/**
 * Which gestures a row takes (#880) — whether its series declares the fields
 * each one writes, so the canvas offers only what a draft can hold: a card
 * lands only on a `drop` row, and an element is picked up only on a `move`
 * row (#825).
 *
 * @property drop - Its series makes an item of a dropped card (`edit: { create }`)
 * @property move - Its series moves its elements (`edit`, its elements read with `Plan.items`) — {@link PlanMoveEditsType}
 * @property values - The table positions whose values take a typed number (`edit: true` over a values read, #1436) — {@link PlanTypedPositionType}; none for another kind
 */
export const PlanRowEditsType = StructType({
    drop:    BooleanType,
    move:    OptionType(PlanMoveEditsType),
    values:  ArrayType(PlanTypedPositionType),
});
export type PlanRowEditsType = typeof PlanRowEditsType;

/**
 * The entries in one window a paged canvas reads unless its `paging.entries`
 * says otherwise (#1714) — it pages its source at `w × entries`, and the
 * editing session takes an entry from the very window it came in, so a gesture
 * never waits on a request (#880, #1599).
 */
export const PLAN_PAGE_SIZE = 200;

// ============================================================================
// The bound UI state (#824)
// ============================================================================

/**
 * The canvas's interaction state, as a host holds it — the value behind a
 * root's bound `ui` ({@link PlanUiBindType}). Bound, the canvas reads it and
 * writes the user's actions back to it: a host selects a row, opens or folds
 * one, expands a chart or brings a row into view from outside (a deep link, a
 * list beside the canvas), and reads what the user did.
 *
 * @remarks
 * Rows are named by their typed ids ({@link PlanRowIdType}) in lists — an
 * East `Set` needs an immutable element type, and an id's path is an `Array`.
 * The canvas treats each list as a set, keeps the order of what it finds there
 * and adds what is new at the end.
 *
 * A row's collapse is the one it DECLARES (`collapsed`, per row) until
 * someone decides otherwise: `collapsed` lists the rows folded against it
 * or by the user, `expanded` the rows opened, and a row in neither follows its
 * declaration — so binding `ui` changes nothing about a canvas until someone
 * acts, and a row a paged window has not landed yet still folds as it
 * declares. A row in both lists is collapsed.
 *
 * `focus` is a REQUEST, not a state: write a row's id and the canvas brings
 * that row into view (opening the rows it nests under, and on a paged canvas
 * loading its window — through the source's `seek` for a row it has not
 * loaded yet), makes it the row the keyboard starts from, and clears the
 * request (`none`). A row it cannot find clears it too.
 *
 * @property selected - The selected row (`none` ⇒ no selection)
 * @property collapsed - Rows folded — overriding what they declare
 * @property expanded - Rows opened — overriding what they declare
 * @property charts - Chart rows expanded from spark to full height
 * @property focus - A row to bring into view — spent (`none`) once the canvas has
 */
export const PlanUiStateType = StructType({
    selected:  OptionType(PlanRowIdType),
    collapsed: ArrayType(PlanRowIdType),
    expanded:  ArrayType(PlanRowIdType),
    charts:    ArrayType(PlanRowIdType),
    focus:     OptionType(PlanRowIdType),
});
export type PlanUiStateType = typeof PlanUiStateType;

/**
 * A bound {@link PlanUiStateType} — EXACTLY `State.bind`'s handle at it, so
 * `State.bind([Plan.Types.UiState], key, Plan.uiState())` passes straight
 * through as a root's `ui` (#824).
 *
 * @remarks
 * Field order is `read` / `write` / `has`: East struct subtyping is exact, so
 * declaring the shape here means a change to `State.bind`'s fails this file's
 * build rather than a canvas's.
 *
 * @property read - The current state
 * @property write - Replace it
 * @property has - Whether the key is set
 */
export const PlanUiBindType = StructType({
    read:  FunctionType([], PlanUiStateType),
    write: FunctionType([PlanUiStateType], NullType),
    has:   FunctionType([], BooleanType),
});
export type PlanUiBindType = typeof PlanUiBindType;

// ============================================================================
// Footer + style
// ============================================================================

/**
 * One status-footer item (mono 10px). Items with `end: true` right-align.
 *
 * @property text - The footer text (`"512 RESOURCES · 12 GROUPS · 3 IN VIEW"`)
 * @property tone - Optional status tint (`warning` for the exceptions count)
 * @property end - `true` ⇒ pushed to the right edge (`false` by default)
 */
export const PlanFooterItemType = StructType({
    text: StringType,
    tone: OptionType(StatusValueType),
    end:  BooleanType,
});
export type PlanFooterItemType = typeof PlanFooterItemType;

/**
 * The Plan style — uniform sizing (#320), density, and the gutter width.
 *
 * @property height - Definite height (`"fill"` fills the parent); header chrome pinned, body scrolls within
 * @property maxHeight - Max-height cap; content-sized up to it, then scrolls
 * @property density - Row rhythm (`compact` ⇒ dense 24px span rows)
 * @property gutterWidth - The gutter's width where the canvas opens, a CSS px size (`"240px"`; default 240) — a viewer drags its right rule between 168 and 360 (widened to take this), and the canvas keeps where they left it
 */
export const PlanStyleType = StructType({
    height:      OptionType(StringType),
    maxHeight:   OptionType(StringType),
    density:     OptionType(DensityType),
    gutterWidth: OptionType(StringType),
});
export type PlanStyleType = typeof PlanStyleType;

// ============================================================================
// Links + expand — the plain vocabulary
// ============================================================================


/**
 * One quantity link between two runs — the Plan's edge vocabulary. The root's
 * `links` graph carries them and the links-focus control gathers a row's
 * transitive upstream/downstream family over these edges. Each edge renders as
 * an arrow out of its source run's end and into its destination run's start,
 * each as it draws; its geometry is fixed by the links spec and lives in the
 * renderer, and nothing of it leaves the plot.
 *
 * @remarks
 * The quantity is a number with its unit and format (#824): its value's third
 * of the family's largest sets the link's weight (2, 4 or 6), and its caption —
 * `text`, else the value formatted with its unit — prints on the link, on a
 * paper knockout. A link without one draws at the thinnest weight (1.5) and
 * prints nothing. A click on a link reports the `link` arm of the element ref,
 * which names the link by its `key`.
 *
 * @property key - The link's identity (what a `link` element ref names it by)
 * @property from - The source run (`{ row, run }` — the link leaves its end)
 * @property to - The destination run (the link enters at its start)
 * @property quantity - The moved quantity (the link's weight and caption)
 */
export const PlanLinkType = StructType({
    key:      StringType,
    from:     PlanRunRefType,
    to:       PlanRunRefType,
    quantity: OptionType(PlanQuantityType),
});
export type PlanLinkType = typeof PlanLinkType;

/**
 * How a row's expand-in-place developer render treats the shared axis lines
 * (grid columns + the now-line) INSIDE the expanded row — the ruler above
 * never moves.
 *
 * @property keep - Run the grid + now-line through the render (the default)
 * @property dim - Wash them to 40% behind dense content
 * @property off - Suppress them inside the row only
 */
export const PlanExpandAxisType = VariantType({ keep: NullType, dim: NullType, off: NullType });
export type PlanExpandAxisType = typeof PlanExpandAxisType;

/** String-literal shorthand for {@link PlanExpandAxisType}. */
export type PlanExpandAxisLiteral = "keep" | "dim" | "off";

// ============================================================================
// Elements + rows — the data-only row vocabulary (pageable dataset shapes)
// ============================================================================

/**
 * An item's status (#1541, U8) — what `Plan.status(words, tone, { ring? })`
 * builds, and what a run, a tile, a chip and a mark each carry as `status`:
 * the builders' one status ({@link StatusLookType}), as an event kind's status
 * case is (`Schedule.Types.Status`).
 *
 * @remarks
 * The item draws its tone — a bar, a tile and a chip a 1.5px ring in the
 * tone's colour, a mark its glyph in it — and with `ring` it draws as an open
 * ring, as a tentative status does. Its words are what its accessible name
 * says of it.
 *
 * @property label - Its words
 * @property tone - Its tone: success, warning, danger, info or neutral
 * @property ring - Whether the item draws as an open ring
 */
export const PlanStatusType = StatusLookType;
/** Type alias for {@link PlanStatusType}. */
export type PlanStatusType = typeof PlanStatusType;

/**
 * One span run — a continuous `[start, end)` state-run bar
 * (`"RUN · J-4642 · 96 k sheets"`). Runs are quantity-bearing states, not tasks: no
 * dependency arrows, no critical path.
 *
 * @remarks
 * `quantity` is ONE value (#824, {@link PlanQuantityType}): the bar prints its
 * caption after the label (the muted `.q` suffix, `"96 k sheets"`), and a parent's
 * rollup band sums its runs' values unit by unit. `state` is the shared
 * `EventStateType` lifecycle driving the bar recipe; `status` rings the bar in
 * its tone ({@link PlanStatusType} — a warning's is the over-dwell ring);
 * `moved` collapses same-status churn to a `moved ×k`
 * counter. Rich click/hover surfaces resolve through the ROOT's `popover` /
 * `hover` functions with the `run` arm of {@link PlanElementRefType}.
 * `locked` holds it where it is (#1541, U9): drawn as any other, its reason
 * said on hover, and not moved, resized or removed.
 * `colors` is an event's answer to each of its kind's colourings, in their order
 * (east-workspace#2172): empty for a run of the Plan's own `series`, which take
 * none.
 */
export const PlanRunType = StructType({
    key: StringType,
    start: PlanInstantType,
    end: PlanInstantType,
    label: StringType,
    quantity: OptionType(PlanQuantityType),
    state: EventStateType,
    status: OptionType(PlanStatusType),
    moved: OptionType(IntegerType),
    icon: OptionType(IconType),
    locked: OptionType(StringType),
    colors: ItemColorsType,
});
/** Type alias for {@link PlanRunType}. */
export type PlanRunType = typeof PlanRunType;

/**
 * One decision mark — the ◇/◆ diamond sitting on the run transition it
 * fires (`applied` fills it). Decision detail resolves through the root's
 * `popover` with the `mark` arm of {@link PlanElementRefType}.
 */
export const PlanDecisionMarkType = StructType({
    key: StringType,
    at: PlanInstantType,
    applied: BooleanType,
});
/** Type alias for {@link PlanDecisionMarkType}. */
export type PlanDecisionMarkType = typeof PlanDecisionMarkType;

/**
 * One bucket-event tile — the full Planner point-event grammar carried over
 * whole (everything `PlannerEventType` had except `endSlot` — multi-bucket
 * spans are span rows; the slot coordinate is the shared
 * {@link PlanInstantType}).
 *
 * @remarks
 * `label: none` ⇒ the resting look — a ✓ chip for confirmed/actual, the
 * dashed `plan` chip for proposed. `icon` with `label: none` ⇒ an icon-only
 * tile. In a laned row, `lane: none` is the mixed grammar — the tile takes
 * the full cell across lanes. `status` rings the tile in its tone
 * ({@link PlanStatusType}). Rich surfaces resolve through the root's
 * `popover` / `hover` with the `event` arm of {@link PlanElementRefType}.
 * `colors` is an event's answer to each of its kind's colourings, in their order
 * (east-workspace#2172): empty for a tile of the Plan's own `series`, whose
 * `colorPalette` colours it.
 */
export const PlanBucketEventType = StructType({
    key: StringType,
    at: PlanInstantType,
    lane: OptionType(StringType),
    label: OptionType(StringType),
    icon: OptionType(IconType),
    state: EventStateType,
    status: OptionType(PlanStatusType),
    color: OptionType(StringType),
    colorPalette: OptionType(ColorSchemeType),
    stretch: OptionType(PlanStretchType),
    content: OptionType(PlanContentType),
    animation: OptionType(PlanAnimationType),
    // Held where it is (#1541, U9): drawn as any other, its reason said on hover, and not moved or removed.
    locked: OptionType(StringType),
    colors: ItemColorsType,
});
/** Type alias for {@link PlanBucketEventType}. */
export type PlanBucketEventType = typeof PlanBucketEventType;

/**
 * One cards chip — a Roster shift chip spanning whole buckets. `confirmed`
 * renders the brand-tint chip, proposals dashed (`+64h`),
 * `proposed(removed)` the warn strikethrough, `estimated` the faint ghost a
 * tap would accept. `status` rings the chip in its tone
 * ({@link PlanStatusType}). Chip detail resolves through the root's `popover`
 * with the `chip` arm of {@link PlanElementRefType}.
 * `locked` holds it where it is (#1541, U9): drawn as any other, its reason
 * said on hover, and not moved, resized or removed.
 * `colors` is an event's answer to each of its kind's colourings, in their order
 * (east-workspace#2172): empty for a chip of the Plan's own `series`.
 */
export const PlanChipType = StructType({
    key: StringType,
    from: PlanInstantType,
    to: PlanInstantType,
    label: StringType,
    state: EventStateType,
    status: OptionType(PlanStatusType),
    icon: OptionType(IconType),
    locked: OptionType(StringType),
    colors: ItemColorsType,
});
/** Type alias for {@link PlanChipType}. */
export type PlanChipType = typeof PlanChipType;

/**
 * One event-row mark — ● milestone · ◇/◆ decision · ▲ exception at an
 * instant. Clusters collapse to `◇ ×3` in the renderer; labels print when
 * there is room. `icon` swaps the kind's default glyph for an FA icon
 * (12px, still kind-coloured) — hosts choose the glyph, never the geometry.
 * `status` draws the glyph in its tone, in its kind's colour's place
 * ({@link PlanStatusType}). Mark detail resolves through the root's
 * `popover` with the `mark` arm of {@link PlanElementRefType}.
 * `locked` holds it where it is (#1541, U9): drawn as any other, its reason
 * said on hover, and not moved, resized or removed.
 * `colors` is an event's answer to each of its kind's colourings, in their order
 * (east-workspace#2172): empty for a mark of the Plan's own `series`.
 */
export const PlanEventMarkType = StructType({
    key: StringType,
    at: PlanInstantType,
    kind: PlanEventMarkKindType,
    status: OptionType(PlanStatusType),
    icon: OptionType(IconType),
    label: OptionType(StringType),
    locked: OptionType(StringType),
    colors: ItemColorsType,
});
/** Type alias for {@link PlanEventMarkType}. */
export type PlanEventMarkType = typeof PlanEventMarkType;

/**
 * One bucket-row lane — a sub-slot within each column cell (`AM`/`PM`). Its
 * label prints once, in the row's gutter, on the lane's own line; `label:
 * none` renders an unlabelled lane strip.
 */
export const PlanLaneType = StructType({
    key: StringType,
    label: OptionType(StringType),
});
/** Type alias for {@link PlanLaneType}. */
export type PlanLaneType = typeof PlanLaneType;

/**
 * A row's expand-in-place declaration (R2) — pure data: the row grows and
 * the ROOT's `expandRender` resolver builds the mounted body when the
 * `expand` control fires. `height` is the developer region's minimum, a CSS
 * px size (`none` ⇒ the renderer default); `axis` chooses how the shared
 * grid + now-line run through the focused row's own plot.
 */
export const PlanExpandType = StructType({
    height: OptionType(StringType),
    axis: PlanExpandAxisType,
});
/** Type alias for {@link PlanExpandType}. */
export type PlanExpandType = typeof PlanExpandType;

/**
 * The eight-arm row kind — `group · span · buckets · chart · heat · table ·
 * cards · events` — each keeping its source component's rendered surface.
 *
 * @remarks
 * `span` positions continuously (real instants, may cross bucket edges);
 * `buckets` / `heat` / `table` / `cards` quantise to the bucket grid;
 * `chart` draws per-bucket and continuous marks; `events` places instant
 * marks; `group` is the heterogeneous container whose collapsed form is
 * its `summary` heat strip. Whether a row with children starts collapsed is
 * the ROW's `collapsed` (every kind may have children, #822).
 *
 * A span parent's rollup bands sum its runs' quantities unit by unit — the
 * unit rides each quantity (#824). A heat parent's derived cells paint on the
 * kind's `scale` (#824 — it used to ride an empty cells arm). A chart row's
 * height is its `height` mode (`fixed` is its px), `expandedHeight` what the
 * expanded state opens to, and `expandable` whether the user may toggle it;
 * `grid`, `legend` and `tooltip` say whether it draws a gridline at each tick,
 * lists its series in a legend, and reads its values where the pointer rests
 * (#1753).
 */
export const PlanRowKindType = VariantType({
    group: StructType({
        summary: PlanGroupSummaryType,
    }),
    span: StructType({
        runs: ArrayType(PlanRunType),
        decisions: ArrayType(PlanDecisionMarkType),
        ports: ArrayType(PlanPortType),
        rollup: OptionType(PlanRollupType),
    }),
    buckets: StructType({
        lanes: ArrayType(PlanLaneType),
        events: ArrayType(PlanBucketEventType),
        markers: ArrayType(PlanCellMarkerType),
    }),
    chart: StructType({
        layers: ArrayType(PlanChartLayerType),
        left: OptionType(PlanChartAxisType),
        right: OptionType(PlanChartAxisType),
        height: PlanChartHeightType,
        /** Height the EXPANDED state opens to, a CSS px size like every
         *  component height (`"120px"`; `none` ⇒ the 88px default). */
        expandedHeight: OptionType(StringType),
        expandable: BooleanType,
        /** Whether it draws a gridline at each tick — its numbers print either way (#1753). */
        grid: BooleanType,
        /** Whether a legend lists its series (#1753). */
        legend: BooleanType,
        /** Whether hovering a bucket reads its values there (#1753). */
        tooltip: BooleanType,
    }),
    heat: StructType({
        cells: PlanHeatCellsType,
        aggregate: OptionType(PlanAggregateType),
        /** The scale a parent's DERIVED cells paint on (#824); `none` ⇒ the extent they span. */
        scale: OptionType(PlanHeatScaleType),
    }),
    table: StructType({
        series: ArrayType(PlanTableSeriesType),
        split: PlanTableSplitType,
        aggregate: OptionType(TableAggregateType),
        format: OptionType(TickFormatType),
        emphasis: PlanTableEmphasisType,
    }),
    cards: StructType({
        chips: ArrayType(PlanChipType),
    }),
    events: StructType({
        marks: ArrayType(PlanEventMarkType),
    }),
});
/** Type alias for {@link PlanRowKindType}. */
export type PlanRowKindType = typeof PlanRowKindType;

/**
 * One canvas row — a pure-data, storable, pageable dataset element (no
 * `UIComponentType`, no `FunctionType`).
 *
 * @remarks
 * Rows ride the canvas's STREAM ({@link PlanRowsCollectionType}), whose order
 * is the render order. `id` is the row's typed identity and `parent` the id of
 * the row it nests under — the tree the renderer derives aggregates from and
 * collapses by. A parent precedes its descendants, but they need not follow it
 * directly: an entry's children under `Plan.series.views` come after ALL of
 * that entry's view rows while nesting under the first of them. `collapsed` is
 * the initial state of a row that has children; `pinned` rows render above
 * the virtualised body under the ruler (both `false` unless declared, #824);
 * `height` is a fixed CSS-px override; `status` the quiet gutter dot;
 * `expand` the R2 declaration (the render itself is the root's
 * `expandRender` resolver); `edits` the gestures the row takes (#880 —
 * neither, unless its series declares the fields they write).
 */
export const PlanRowType = StructType({
    id: PlanRowIdType,
    parent: OptionType(PlanRowIdType),
    gutter: PlanGutterType,
    kind: PlanRowKindType,
    collapsed: BooleanType,
    pinned: BooleanType,
    height: OptionType(StringType),
    status: OptionType(StatusValueType),
    expand: OptionType(PlanExpandType),
    edits: PlanRowEditsType,
});
/** Type alias for {@link PlanRowType}. */
export type PlanRowType = typeof PlanRowType;

/**
 * The canvas's rows — an ordered STREAM (#822). The stream IS the render
 * order: the top-level series each contribute one contiguous block in
 * declared order, and a parent is followed by its subtree.
 *
 * @remarks
 * It used to be a `Dict` keyed by a row string, so the canvas sat in KEY
 * order and authors numbered their keys to get a layout; two series emitting
 * the same key silently lost a row. Identity is now the typed
 * {@link PlanRowIdType}, which is unique by construction, and order is the
 * series list's.
 */
export const PlanRowsCollectionType = ArrayType(PlanRowType);
/** Type alias for {@link PlanRowsCollectionType}. */
export type PlanRowsCollectionType = typeof PlanRowsCollectionType;

/**
 * The row stream every kind factory returns — branded with the axis kind its
 * rows' instants ride ({@link PlanKinded}; `never` ⇒ erased, the default).
 *
 * @typeParam K - The axis kind(s) the rows' instants ride
 */
export type PlanRowsValue<K extends PlanAxisKindLiteral = never> = PlanKinded<ExprType<PlanRowsCollectionType>, K>;

/**
 * One BLOCK of the canvas's rows (#823) — the unit a paged canvas pages.
 *
 * @remarks
 * The series list lays the canvas out block by block, top to bottom. A data
 * series (`span`, `buckets`, `chart`, `heat`, `table`, `cards`, `events`,
 * `group`, `views`) is one block of its entries' rows, each entry's row
 * followed by its subtree: a window of a paged source holds its entries'
 * share, and a paged canvas pages each such block on its own over the one
 * source. A section's header and a `Plan.series.rows` block are FIXED — no
 * entry produces them, so every window serves them alike and the canvas draws
 * them once. A section is its header's block followed by its members' blocks,
 * so the series inside a section page on their own too: inline or paged, the
 * canvas draws the same rows in the same order.
 *
 * A block says how many chart rows each of its entries makes, where every
 * entry makes as many (`charts`, #1398) — a fact of its series' definition, so
 * a paged canvas counts its measures by the source's count of entries, never
 * by the rows it has read: a chart series' entry makes one, a `views` entry one
 * a chart member, an entry with nothing in its tree a chart none.
 *
 * @property fixed - `true` when no entry produces the rows — a section's header, hand-built rows — so every window serves them alike
 * @property parent - The row the block's top rows nest under — the header of the section it sits in — or `none` at the top of the canvas
 * @property charts - How many chart rows each of the block's entries makes, when every entry makes as many; `none` where that varies by entry — a `match` on a series that makes one, children whose rows hold one, as many as the data's — and for a fixed block, which no entry makes
 * @property rows - The block's rows, in stream order
 */
export const PlanBlockType = StructType({
    fixed:  BooleanType,
    parent: OptionType(PlanRowIdType),
    charts: OptionType(IntegerType),
    rows:   PlanRowsCollectionType,
});
/** Type alias for {@link PlanBlockType}. */
export type PlanBlockType = typeof PlanBlockType;

/**
 * The canvas's BLOCKS (#823), in layout order — the series list's blocks, one
 * after another ({@link PlanBlockType}).
 *
 * @remarks
 * The blocks travel apart rather than concatenated so a paged canvas can page
 * each one on its own. A window of a paged source is every block's share of
 * that window's entries, so ONE read of a window serves every block, while
 * each block keeps its own residency over the source. Inline, the blocks are
 * the whole canvas, drawn one after another: the same rows in the same order
 * either way.
 */
export const PlanBlocksType = ArrayType(PlanBlockType);
/** Type alias for {@link PlanBlocksType}. */
export type PlanBlocksType = typeof PlanBlocksType;

/** The canvas's blocks as an expression — what the series list applied to a source makes. */
export type PlanBlocksValue = ExprType<PlanBlocksType>;

/**
 * The paged source of a `data` + `series` canvas — the SHARED row-source
 * contract ({@link PagedSourceType}) instantiated at the canvas's BLOCKS
 * (`Plan Data Interface.md` §3.8). The factory builds it from the author's
 * source (a `Data.bindPaged` handle — paged data is bound) by wrapping each
 * window with the series' `derive` functions, so the renderer only ever sees
 * typed canvas-row windows — no domain types. A window is the canvas's blocks
 * over that window's entries: each data series' block holds the rows it
 * derives from them, every entry with its whole subtree, and each fixed block
 * its rows as ever (#823) — and, beside them, the stored entries those rows
 * were made from, where the canvas edits them (#1599, east-ui's
 * `CarriedWindowType`).
 */
export const PlanPagedSourceType = PagedSourceType(CarriedWindowType(PlanBlocksType));
/** Type alias for {@link PlanPagedSourceType}. */
export type PlanPagedSourceType = typeof PlanPagedSourceType;

/**
 * The root's rows channel — the shared row-source contract at the canvas's
 * BLOCKS: `inline` blocks (what a `data`+`series` canvas over a collection
 * collapses to) or a `paged` source serving a window of every block at once.
 * One vocabulary across every collection, so a component never sniffs shapes
 * of its own (#567).
 *
 * Each window carries the stored entries its rows were made from (#1599,
 * east-ui's `CarriedRowSourceType`) where the canvas edits rows it pages
 * whole: a gesture on a row the canvas shows begins from the entry that
 * arrived with the row's window, never from a read of its own, which is on its
 * way while the windows are read again — after a Save, or another session's
 * write. A canvas that edits nothing carries none, nor does one whose rows are
 * read lean beside their nested series index (#1438), whose entries are read
 * whole by key.
 */
export const PlanRowsType = CarriedRowSourceType(PlanBlocksType);
/** Type alias for {@link PlanRowsType}. */
export type PlanRowsType = typeof PlanRowsType;

// ============================================================================
// The editing wire (#880) — what the canvas hands the shared session
// ============================================================================

/**
 * What a Plan's `onPatch` receives for entries of `R` (#880) — the
 * shared patch event (`Editing.Types.PatchEvent`) over the Plan's drafts,
 * which are whole entries (`Editing.Types.DraftField(R)`): every gesture
 * writes a complete entry, so a draft is always its `value`.
 *
 * @typeParam R - The entry type
 * @param entryType - The canvas's entry type
 * @returns The patch event type
 */
export function PlanPatchEventTypeFor<R extends EastType>(entryType: R) {
    return EditingPatchEventTypeWith(entryType, EditingDraftFieldType(entryType));
}

/**
 * One entry's gesture, to be written (#880) — the entry's id (its key's text),
 * its bytes, the rows the gesture was made on, and the gesture. A move to
 * another row writes the entry holding its source row, then the one holding
 * its target (#825) — one request when both rows are the same entry's.
 *
 * @internal
 * @property id - The entry's id — its key, as a row path's first segment spells it
 * @property entry - The entry as it stands now (its draft, else the source's), encoded
 * @property rows - The rows the gesture was made on — one, or a move's source then target
 * @property gesture - The gesture
 */
export const PlanWriteRequestType = StructType({
    id:      StringType,
    entry:   BlobType,
    rows:    ArrayType(PlanRowIdType),
    gesture: PlanGestureType,
});
export type PlanWriteRequestType = typeof PlanWriteRequestType;

/**
 * A drafted entry the author's readiness check reads (#880).
 *
 * @internal
 * @property id - The entry's id
 * @property entry - The drafted entry, encoded
 */
export const PlanReadyEntryType = StructType({ id: StringType, entry: BlobType });
export type PlanReadyEntryType = typeof PlanReadyEntryType;

const PlanEditingTypeImpl = StructType({
    ...EditingSessionFields,
    derive:          FunctionType([IntegerType, IntegerType, DictType(StringType, BlobType)], OptionType(CarriedWindowType(PlanBlocksType))),
    deriveWindow:    FunctionType([ArrayType(CarriedEntryType), DictType(StringType, BlobType)], PlanBlocksType),
    deriveEntry:     FunctionType([StringType, BlobType], PlanBlocksType),
    write:           FunctionType([ArrayType(PlanWriteRequestType)], ArrayType(OptionType(BlobType))),
    entryIds:        FunctionType([IntegerType, IntegerType], OptionType(ArrayType(StringType))),
    ready:           OptionType(FunctionType([ArrayType(PlanReadyEntryType)], ArrayType(EditingReadinessType))),
    externalSources: ArrayType(StringType),
});

type PlanEditingTypeImpl = typeof PlanEditingTypeImpl;

/**
 * The type of {@link PlanEditingType}.
 *
 * @remarks
 * An interface, so a type that mentions it refers to it by name in
 * declaration output rather than spelling out every field — above all
 * `UIComponentType`, whose inferred type sits near the length TypeScript will
 * serialize (TS7056); this one holds the canvas's blocks twice over.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the empty interface is the point: it attaches a symbol the declaration emitter can reference by name
export interface PlanEditingType extends PlanEditingTypeImpl {}

/**
 * The Plan's editing declaration, on the wire (#880) — the shared session's
 * fields ({@link EditingSessionFields}) and the canvas's own. Every value
 * crosses as bytes at the exact entry type the wire names, so the payload
 * stays a closed type whatever the canvas's entries are.
 *
 * @internal
 * @property derive - The canvas's blocks with drafted entries in place of the source's — `(offset, limit, drafts by id)`: inline the whole source (offset and limit unread), paged the window `(offset, limit)`, `none` while it is in flight. The series applied to the drafted entries, so a draft draws exactly as the applied batch would. A paged window arrives with its stored entries beside its blocks, as the canvas's own windows do (#1599): the source's, never the drafts'.
 * @property deriveWindow - A window's blocks from the entries it carried, with drafted entries in place of them — `(entries, drafts by id)` — reading nothing (#1599): what a window standing in while it is read again draws a draft made meanwhile from, at once
 * @property deriveEntry - One entry's blocks — `(id, entry)` — the rows a draft is compared by, where it was made
 * @property write - Gestures written into their entries — each request's entry, or `none` when no series takes it; a move carries its item from the request holding its source row to the one holding its target, and is refused whole (every result `none`) unless both take it — a target whose list already holds the item's key does not (#825)
 * @property entryIds - The ids of the source's entries `[offset, offset + limit)`, `none` while in flight — how the session reads an entry back after an Apply
 * @property ready - The author's readiness check over drafted entries, one result each, in order
 */
export const PlanEditingType: PlanEditingType = PlanEditingTypeImpl;


// ============================================================================
// TypeScript input interfaces (UIComp-free)
// ============================================================================

/**
 * The East types an instant may be WRITTEN as — what every element builder
 * accepts for a `start` / `end` / `at` / `from` / `to`, as
 * `SubtypeExprOrValue<PlanInstantLikeType>` (the Chart `CoordScalar`
 * precedent: one `SubtypeExprOrValue` over a set of East types). The arm is
 * inferred from the value's static type: `DateTimeType` ⇒ `time`,
 * `FloatType` / `IntegerType` ⇒ `number`, `StringType` ⇒ `ordinal`, and a
 * {@link PlanInstantType} value (`Plan.at.*`) as is — so a `Date`, a number,
 * a string, or a typed accessor each land on their arm with nothing written.
 */
export type PlanInstantLikeType = DateTimeType | FloatType | IntegerType | StringType | PlanInstantType;

/** The instant INPUT every element builder accepts — a {@link PlanInstantLikeType} value or expression. */
export type PlanInstantInput = SubtypeExprOrValue<PlanInstantLikeType>;

// ── Kinded faces — what the builders return, the brand riding along ─────────

/** An instant expression branded with its kind — what `Plan.at.*` returns. */
export type PlanInstantExpr<K extends PlanAxisKindLiteral = never> = PlanKinded<ExprType<PlanInstantType>, K>;
/** A kinded span run — what `Plan.run` returns. */
export type PlanRunExpr<K extends PlanAxisKindLiteral = never> = PlanKinded<ExprType<PlanRunType>, K>;
/** A kinded decision diamond — what `Plan.decision` returns. */
export type PlanDecisionMarkExpr<K extends PlanAxisKindLiteral = never> = PlanKinded<ExprType<PlanDecisionMarkType>, K>;
/** A kinded port glyph — what `Plan.port` returns. */
export type PlanPortExpr<K extends PlanAxisKindLiteral = never> = PlanKinded<ExprType<PlanPortType>, K>;
/** A kinded bucket-event tile — what `Plan.event` returns. */
export type PlanBucketEventExpr<K extends PlanAxisKindLiteral = never> = PlanKinded<ExprType<PlanBucketEventType>, K>;
/** A kinded cell marker — what `Plan.marker` returns. */
export type PlanCellMarkerExpr<K extends PlanAxisKindLiteral = never> = PlanKinded<ExprType<PlanCellMarkerType>, K>;
/** A kinded cards chip — what `Plan.chip` returns. */
export type PlanChipExpr<K extends PlanAxisKindLiteral = never> = PlanKinded<ExprType<PlanChipType>, K>;
/** A kinded event mark — what `Plan.mark` returns. */
export type PlanEventMarkExpr<K extends PlanAxisKindLiteral = never> = PlanKinded<ExprType<PlanEventMarkType>, K>;
/** A kinded heat-cells value — what `Plan.heatCells` / `weightCells` / `segmentCells` / `barCells` return. */
export type PlanHeatCellsExpr<K extends PlanAxisKindLiteral = never> = PlanKinded<ExprType<PlanHeatCellsType>, K>;
/** A kinded table-cells list — what `Plan.tableCells` returns. */
export type PlanTableCellsExpr<K extends PlanAxisKindLiteral = never> = PlanKinded<ExprType<ArrayType<PlanTableCellType>>, K>;
/** A kinded table value series — what `Plan.tableSeries` returns. */
export type PlanTableSeriesExpr<K extends PlanAxisKindLiteral = never> = PlanKinded<ExprType<PlanTableSeriesType>, K>;
/** A kinded axis declaration — what `Plan.axis` / `.time` / `.number` / `.ordinal` return. */
export type PlanAxisExpr<K extends PlanAxisKindLiteral = never> = PlanKinded<ExprType<PlanAxisType>, K>;

// ── Kinded inputs — what the factories accept, the brand inferred ───────────

/**
 * A list of elements — the TS-array form keeps the elements' kind (inferred
 * from the `Plan.run` / `event` / `chip` / … results in it); an East array
 * expression or plain records are kind-erased.
 *
 * @typeParam T - The element's East type
 * @typeParam K - The kind inferred from the list's elements
 */
export type PlanElementsInput<T extends EastType, K extends PlanAxisKindLiteral = never> =
    | SubtypeExprOrValue<ArrayType<T>>
    | PlanKinded<ExprType<T>, K>[];

/** The literal-record form of a struct input (`SubtypeExprOrValue`'s record arm). */
export type PlanRecordInput<T> = T extends StructType<infer F> ? { [P in keyof F]: SubtypeExprOrValue<F[P]> } : never;

/** A literal cell record whose `at` is a kinded instant (a `Plan.at.*` value). */
export type PlanKindedRecord<T, K extends PlanAxisKindLiteral> = Omit<PlanRecordInput<T>, "at"> & { at: PlanInstantExpr<K> };

/**
 * A cells input — literal records keep the kind of their `Plan.at.*`
 * instants; an East array or bare variant values are kind-erased.
 *
 * @typeParam T - The cell's East type
 * @typeParam K - The kind inferred from the records' `at`
 */
export type PlanCellsInput<T extends StructType, K extends PlanAxisKindLiteral = never> =
    | SubtypeExprOrValue<ArrayType<T>>
    | PlanKindedRecord<T, K>[];

/** A heat-cells input — a kinded `Plan.heatCells`-style value, or any `PlanHeatCellsType` value / expression (erased). */
export type PlanHeatCellsInput<K extends PlanAxisKindLiteral = never> = SubtypeExprOrValue<PlanHeatCellsType> | PlanHeatCellsExpr<K>;
/** A table-cells input — a kinded `Plan.tableCells` result, or any cell list (erased). */
export type PlanTableCellsInput<K extends PlanAxisKindLiteral = never> = SubtypeExprOrValue<ArrayType<PlanTableCellType>> | PlanTableCellsExpr<K>;
/**
 * The root's `axis` input — a kinded declaration (`Plan.axis.*`), which fixes
 * the canvas kind `K`, or any `PlanAxisType` value / expression (erased ⇒ the
 * root accepts every kind and the render-time diagnostic decides).
 */
export type PlanAxisInput<K extends PlanAxisKindLiteral = PlanAxisKindLiteral> = SubtypeExprOrValue<PlanAxisType> | PlanAxisExpr<K>;

/**
 * Hard lower/upper UTC domain bounds for `Plan.axis` / `Plan.axis.time` (#1985).
 * At least one of `min` or `max` must be provided.
 */
export interface PlanTimeAxisBounds {
    /** Hard lower bound (inclusive UTC instant) on the time axis. */
    min?: SubtypeExprOrValue<DateTimeType>;
    /** Hard upper bound (exclusive end of the half-open UTC domain). */
    max?: SubtypeExprOrValue<DateTimeType>;
}

/**
 * Options for `Plan.axis` / `Plan.axis.time` — the `time` axis declaration.
 *
 * @property window - Explicit half-open window `[min, max)` (Dates or expressions); omit ⇒ the bound slice's range (a canvas with neither is refused)
 * @property resolution - The initial bucket unit (string shorthand or expression)
 * @property resolutions - Resolution segment options (e.g. `["week", "day"]`); omit ⇒ no segment
 * @property now - The observed/plan split instant; omit ⇒ no now-line
 * @property format - Tick-label pattern override (Chart date tokens); omit ⇒ resolution defaults
 * @property bounds - Optional hard lower/upper UTC limits clamping window, brush, range inputs, navigator, panning and dragging (#1985)
 */
export interface PlanAxisOptions {
    /** Explicit half-open window `[min, max)`; omit ⇒ the bound slice's datetime range. There is no fit to
     *  the data (#822): a canvas that neither states a window nor binds a slice is refused. */
    window?: { min: SubtypeExprOrValue<DateTimeType>; max: SubtypeExprOrValue<DateTimeType> };
    /** The initial bucket unit. The toolbar segment (if any) overrides via slice state. */
    resolution: SubtypeExprOrValue<TimeResolutionType> | TimeResolutionLiteral;
    /** Resolution segment options (e.g. `["week", "day"]`); omit ⇒ no segment shown. */
    resolutions?: (SubtypeExprOrValue<TimeResolutionType> | TimeResolutionLiteral)[];
    /** The observed/plan split instant; omit ⇒ no now-line. */
    now?: SubtypeExprOrValue<DateTimeType>;
    /** Tick-label pattern override; omit ⇒ resolution defaults matching the spec ruler. */
    format?: SubtypeExprOrValue<StringType>;
    /** Optional hard lower/upper UTC limits clamping window, brush, slice range inputs, navigator, panning and dragging (#1985). */
    bounds?: PlanTimeAxisBounds;
}

/**
 * Options for `Plan.axis.period` — a period-locked calendar axis displaying one
 * whole `day`, `week`, `month`, `quarter`, or `year` at a time (like Calendar's
 * Timeline view) with no HorizonBrush.
 *
 * @property period - Initial displayed calendar span (`"day" | "week" | "month" | "quarter" | "year"`)
 * @property periods - Period switcher choices shown in the toolbar; omit ⇒ single fixed period
 * @property date - Initial anchor UTC instant; omit ⇒ falls back to `now`, else the bound slice's range
 * @property now - The observed/plan split instant; omit ⇒ no now-line
 * @property format - Tick-label pattern override (Chart date tokens); omit ⇒ resolution defaults
 * @property bounds - Optional hard lower/upper UTC limits clamping stepping, picker dates, and dragging
 */
export interface PlanPeriodAxisOptions {
    /** Initial displayed calendar span (`"day" | "week" | "month" | "quarter" | "year"`). */
    period: SubtypeExprOrValue<PlanTimePeriodType> | PlanTimePeriodLiteral;
    /** Period switcher choices shown in the toolbar; omit ⇒ single fixed period (no switcher). */
    periods?: (SubtypeExprOrValue<PlanTimePeriodType> | PlanTimePeriodLiteral)[];
    /** Initial anchor UTC instant; omit ⇒ uses `now`, else the bound slice's range. */
    date?: SubtypeExprOrValue<DateTimeType>;
    /** The observed/plan split instant; omit ⇒ no now-line. */
    now?: SubtypeExprOrValue<DateTimeType>;
    /** Tick-label pattern override; omit ⇒ resolution defaults matching the spec ruler. */
    format?: SubtypeExprOrValue<StringType>;
    /** Optional hard lower/upper UTC limits clamping stepping, picker dates, and dragging (#1985). */
    bounds?: PlanTimeAxisBounds;
}

/**
 * Hard lower/upper domain bounds for `Plan.axis.number` (#1985).
 * At least one of `min` or `max` must be provided.
 */
export interface PlanNumberAxisBounds {
    /** Hard lower bound (inclusive) on the numeric axis. */
    min?: SubtypeExprOrValue<FloatType>;
    /** Hard upper bound (exclusive end of the half-open numeric domain). */
    max?: SubtypeExprOrValue<FloatType>;
}

/**
 * Options for `Plan.axis.number` — the `number` axis declaration.
 *
 * @property window - Explicit half-open window `[min, max)` (numbers or expressions); omit ⇒ the bound slice's `float` / `integer` range (a canvas with neither is refused)
 * @property step - The bucket width (`> 0`); bucket edges sit on whole multiples of it
 * @property now - The observed/plan split position; omit ⇒ no now-line
 * @property format - Tick-label format (`Chart.format.*`); omit ⇒ plain numbers
 * @property bounds - Optional hard lower/upper limits clamping window, brush, range inputs and panning (#1985)
 */
export interface PlanNumberAxisOptions {
    /** Explicit half-open window `[min, max)`; omit ⇒ the bound slice's numeric range. There is no fit to
     *  the data (#822): a canvas that neither states a window nor binds a slice is refused. */
    window?: { min: SubtypeExprOrValue<FloatType>; max: SubtypeExprOrValue<FloatType> };
    /** The bucket width (`> 0`) — `n = window ÷ step`, edges on whole multiples of `step`. */
    step: SubtypeExprOrValue<FloatType>;
    /** The observed/plan split position; omit ⇒ no now-line. */
    now?: SubtypeExprOrValue<FloatType>;
    /** Tick-label format — the shared `Chart.format.*` vocabulary; omit ⇒ plain numbers. */
    format?: SubtypeExprOrValue<ValueFormatType>;
    /** Optional hard lower/upper limits clamping window, brush, slice range inputs and panning (#1985). */
    bounds?: PlanNumberAxisBounds;
}

/**
 * Options for `Plan.axis.ordinal` — the `ordinal` axis declaration.
 *
 * @property values - The ordered labels (strings or an expression) — the buckets, one each, and the ruler ticks
 * @property now - The observed/plan split value; omit ⇒ no now-line
 */
export interface PlanOrdinalAxisOptions {
    /** The ordered labels — the buckets, one each, in this order. */
    values: SubtypeExprOrValue<ArrayType<StringType>> | string[];
    /** The observed/plan split value; omit ⇒ no now-line. */
    now?: SubtypeExprOrValue<StringType>;
}
