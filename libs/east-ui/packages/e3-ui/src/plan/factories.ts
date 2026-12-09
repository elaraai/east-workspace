/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Plan kind factories — `span` / `buckets` / `chart` / `heat` / `table` /
 * `cards` / `events` / `group` — the vocabulary for rows no dataset holds,
 * placed on a canvas by a `Plan.series.rows` entry. Each returns its row's
 * STREAM (`PlanRowsValue` — the row, then its nested rows), so factories
 * compose: a nested `rows:` input is other factories' results, placed under
 * the parent in order (#822). A nesting parent DECLARES its rollup / aggregate
 * / subtotal; the renderer derives the values from the subtree.
 *
 * The per-kind constructors ({@link spanKind} … {@link groupKind}) are shared
 * with the data-driven series, so a hand-built row and a row made from a
 * source entry carry the same kind for the same input.
 *
 * @packageDocumentation
 */

import {
    type EastType,
    type ExprType,
    type SubtypeExprOrValue,
    East,
    Expr,
    ArrayType,
    BooleanType,
    DictType,
    FloatType,
    OptionType,
    StringType,
    isVariant,
    variant,
    some,
    none,
} from "@elaraai/east";

import {
    ChartCurveType,
    ChartXType,
    TableAggregateType,
    TickFormatType,
    resolveTag,
    type AxisOptions,
    type ChartCurveLiteral,
    type ChartLayer,
    type MarkStyle,
    type RefBandOptions,
    type RefDotOptions,
    type RefLineOptions,
    type TableAggregateLiteral,
} from "@elaraai/east-ui/internal";
import {
    type PlanRollupLiteral,
    type PlanAggregateLiteral,
    PlanAggregateType,
    type PlanTableEmphasisLiteral,
    PlanTableEmphasisType,
    PlanTableSeriesType,
    PlanTableSplitType,
    type PlanTableSplitLiteral,
    PlanChartAxisType,
    PlanChartHeightType,
    type PlanChartHeightLiteral,
    PlanHeatCellsType,
    PlanTableCellType,
    PlanPortType,
    PlanCellMarkerType,
    PlanChartPointType,
    PlanChartBandPointType,
    PlanChartScatterPointType,
    PlanChartLayerType,
    PlanChartStyleType,
    PlanAxisSideType,
    type PlanAxisSideLiteral,
    PlanBreachType,
    PlanFoldType,
    PlanLineFoldType,
    type PlanLineFoldLiteral,
    PlanRollupType,
    PlanRunType,
    PlanDecisionMarkType,
    PlanBucketEventType,
    PlanChipType,
    PlanEventMarkType,
    PlanLaneType,
    PlanRowKindType,
    PlanInstantType,
    PlanHeatScaleType,
    PlanGroupSummaryType,
    type PlanInstantLikeType,
    type PlanRowsValue,
    type PlanAxisKindLiteral,
    type PlanElementsInput,
    type PlanHeatCellsInput,
    type PlanTableCellsInput,
} from "./types.js";
import {
    createHeatCells, createHeatScale, resolveFold, resolveInstant,
    type PlanChartBandLook, type PlanChartPointLook, type PlanFoldInput, type PlanFoldOf, type PlanHeatScaleInput,
} from "./builders.js";
import { planReadOf, planUse, refuseReadOutsideSeries, type PlanValuesInput, type PlanValuesUse } from "./reads.js";
import {
    type PlanRowBaseInput,
    type PlanRowsInput,
    makeRow,
    assembleNested,
} from "./assemble.js";

// ============================================================================
// Chart-layer consumption — Chart builders in, data-only layers out
// ============================================================================

/**
 * The channels a chart layer carries: the Plan's own (its axis, its breach and its fold), and how it draws (#1753) —
 * the styling a `Chart.*` layer carries itself (east-ui's `MarkStyle`), under the same names but `label`, its
 * `key`. A layer over a values read (`Plan.line` …) takes them here; a `Plan.layer` wrap's win over its layer's own.
 * A reference layer takes its `axis`, and its caption as its `label`; a reference line its `color` and `dash`, and a
 * reference band its `color` too.
 *
 * @property axis - Which y-axis the layer scales against (default `"left"`)
 * @property breach - Breach threshold (`{ above }` / `{ below }`) — beyond it, marks render warn
 * @property fold - How a line, area or column layer folds the points in one bucket (#824); `"none"` draws every point of a line or an area at its own instant
 * @property label - Its name, which the legend and the tooltip call it by; layers of one name share a colour
 * @property color - Its colour, a theme token (`"teal.solid"`) or a CSS colour; unset, a named layer takes the next series colour
 * @property curve - How a line, an area or a band joins its points (`"linear"` unless given)
 * @property width - A stroke's width, px
 * @property dash - A stroke's dash pattern (`"6 4"`)
 * @property dots - A dot at every point
 * @property fillOpacity - An area's or a band's fill strength, 0–1
 * @property opacity - A stroke's or a dot's strength, 0–1
 * @property size - A scatter's dot radius, px, for a point with no size of its own
 * @property stack - The stack it piles on: columns sharing one accumulate, as do areas; columns sharing none stand side by side
 * @property legend - `false` keeps it out of the legend
 * @property tooltip - `false` keeps it out of the tooltip
 * @property order - Where it draws among the row's layers: higher draws later
 */
export interface PlanLayerChannels {
    /** Which y-axis the layer scales against (default `"left"`; left ticks print in the gutter edge). */
    axis?: PlanAxisSideLiteral;
    /** Breach threshold — marks beyond it render in the warn tone. */
    breach?: { above: SubtypeExprOrValue<FloatType> | number } | { below: SubtypeExprOrValue<FloatType> | number };
    /** How a line, area or column layer folds the points in one bucket at a coarser resolution than
     *  theirs — `"sum"` / `"mean"` / `"min"` / `"max"` / `"last"` / `"count"` (default: a column's
     *  `"sum"`, a line's or an area's `"mean"`, #824) — or, for a line or an area, `"none"` (#1807): every
     *  point drawn at its own instant, at every resolution. A column, one bar a bucket, refuses `"none"`.
     *  Scatter and band layers draw every point. */
    fold?: PlanLineFoldInput;
    /** Its name, which the legend and the tooltip call it by — a `Chart.*` layer's `key`. Layers of one name are one
     *  series, which share a colour. */
    label?: SubtypeExprOrValue<StringType>;
    /** Its colour — a theme token (`"teal.solid"`) or a CSS colour. Unset, a named layer takes the next of the
     *  chart rules' series colours, and an unnamed one its mark's own ink. */
    color?: SubtypeExprOrValue<StringType>;
    /** How a line, an area or a band joins its points: `"linear"` (the default), `"monotoneX"`, `"natural"`,
     *  `"step"`, `"stepBefore"` or `"stepAfter"`. */
    curve?: SubtypeExprOrValue<ChartCurveType> | ChartCurveLiteral;
    /** A stroke's width, px. */
    width?: SubtypeExprOrValue<FloatType>;
    /** A stroke's dash pattern (`"6 4"`); solid unless given. A line with a dash keeps it on both sides of now, its
     *  planned part drawn fainter. */
    dash?: SubtypeExprOrValue<StringType>;
    /** A dot at every point. A point with no neighbour to join draws one regardless. */
    dots?: SubtypeExprOrValue<BooleanType>;
    /** An area's or a band's fill strength, 0–1. */
    fillOpacity?: SubtypeExprOrValue<FloatType>;
    /** A stroke's or a dot's strength, 0–1. */
    opacity?: SubtypeExprOrValue<FloatType>;
    /** A scatter's dot radius, px, for a point with no size of its own — a `Chart.Scatter`'s `size` encoding gives each
     *  point one, and draws it as a bubble. */
    size?: SubtypeExprOrValue<FloatType>;
    /** The stack it piles on: the columns that share one accumulate, as do the areas that share one, each value axis
     *  on its own — positive parts up, negative parts down. The columns of a bucket that share none stand side by side. */
    stack?: SubtypeExprOrValue<StringType>;
    /** `false` keeps it out of the legend. */
    legend?: SubtypeExprOrValue<BooleanType>;
    /** `false` keeps it out of the tooltip. */
    tooltip?: SubtypeExprOrValue<BooleanType>;
    /** Where it draws among the row's layers: higher draws later (default 0, in the order declared). */
    order?: number;
}

/** A line's or an area's fold input — a {@link PlanLineFoldLiteral} or a `PlanLineFoldType` value / expression. */
export type PlanLineFoldInput = PlanLineFoldLiteral | SubtypeExprOrValue<PlanLineFoldType>;

/** Why a column refuses `fold: "none"`. */
const UNFOLDED_COLUMN = "Plan.chart: a column draws one bar a bucket, so it folds the points in it — `fold: \"none\"` keeps every point of a line or an area";

/** The tag name of a fold input written as a literal string or East variant value; `undefined` for an expression. */
function foldLiteral(fold: PlanLineFoldInput | undefined): PlanLineFoldLiteral | undefined {
    if (typeof fold === "string") return fold;
    if (isVariant(fold)) return fold.type as PlanLineFoldLiteral;
    return undefined;
}

/**
 * A column layer's fold — the points in a bucket folded to one column, their
 * `sum` unless it declares another (#824).
 *
 * @param fold - The declared fold, if any
 * @returns The fold
 * @throws {Error} When it declares `"none"`: only a line or an area keeps every point
 */
function columnFold(fold: PlanLineFoldInput | undefined): ExprType<PlanFoldType> {
    if (foldLiteral(fold) === "none") throw new Error(UNFOLDED_COLUMN);
    // A fold given as an expression of a line's fold type: East refuses one that can be `none`.
    return resolveTag((fold ?? "sum") as PlanFoldInput, PlanFoldType);
}

/** A Chart layer wrapped with Plan-only channels — see {@link Plan.layer}. */
export interface PlanWrappedLayer {
    /** Discriminant. */
    plan: true;
    /** The wrapped Chart layer builder result. */
    layer: ChartLayer;
    /** The Plan-only channels. */
    channels: PlanLayerChannels;
}

/** A chart-row layer input — a bare Chart layer builder result or a {@link Plan.layer} wrap. */
export type PlanChartLayerInput = ChartLayer | PlanWrappedLayer;

/**
 * Wraps a Chart layer builder result with the Plan's channels (axis side,
 * breach threshold, how a coarser bucket folds its points) and any styling to
 * draw it with in place of its own (#1753) — a reference line's colour and
 * dash, and a reference band's colour and the axis its range of values is on.
 *
 * @param layer - The `Chart.Line` / `Column` / `Area` / `Scatter` / `Band` / `ref*` builder result
 * @param channels - The channels ({@link PlanLayerChannels})
 * @returns The wrapped layer for `Plan.chart`'s `layers`
 */
export function createLayer(layer: ChartLayer, channels: PlanLayerChannels): PlanWrappedLayer {
    return { plan: true, layer, channels };
}

/** Resolve an axis side literal into a `PlanAxisSideType` value. */
function axisSide(side: PlanAxisSideLiteral | undefined): ExprType<PlanAxisSideType> {
    return East.value(variant(side ?? "left", null), PlanAxisSideType);
}

/** Envelope the optional breach channel. */
function breachOpt(breach: PlanLayerChannels["breach"]): ExprType<OptionType<PlanBreachType>> {
    if (breach === undefined) return East.value(none, OptionType(PlanBreachType));
    const arm = "above" in breach
        ? variant("above", breach.above)
        : variant("below", breach.below);
    return East.value(some(arm), OptionType(PlanBreachType));
}

/**
 * How a layer draws, on the wire (#1753): each part its channels give, else
 * the layer's own styling.
 *
 * @param own - The Chart layer's own styling (`{}` for a layer over a values read)
 * @param channels - The channels, which win
 * @param label - Its name as the layer has it — a series' key, `none` where it has none
 * @param color - The colour its author chose for this series by its value — a split's `colors`
 * @param size - A scatter layer's own dot radius
 * @returns The style
 */
function chartStyle(
    own: MarkStyle, channels: PlanLayerChannels,
    label: SubtypeExprOrValue<OptionType<StringType>>, color: SubtypeExprOrValue<OptionType<StringType>>,
    size?: SubtypeExprOrValue<FloatType>,
): ExprType<PlanChartStyleType> {
    const curve = channels.curve ?? own.curve;
    const width = channels.width ?? own.width;
    const dash = channels.dash ?? own.dash;
    const fillOpacity = channels.fillOpacity ?? own.fillOpacity;
    const opacity = channels.opacity ?? own.opacity;
    const radius = channels.size ?? size;
    const stack = channels.stack ?? own.stack;
    const order = channels.order ?? own.order;
    const chosen = channels.color ?? own.color;
    return East.value({
        label:       channels.label !== undefined ? East.value(some(channels.label), OptionType(StringType)) : label,
        color:       chosen !== undefined ? East.value(some(chosen), OptionType(StringType)) : color,
        curve:       curve !== undefined ? some(resolveTag(curve, ChartCurveType)) : none,
        width:       width !== undefined ? some(width) : none,
        dash:        dash !== undefined ? some(dash) : none,
        dots:        channels.dots ?? own.dots ?? false,
        fillOpacity: fillOpacity !== undefined ? some(fillOpacity) : none,
        opacity:     opacity !== undefined ? some(opacity) : none,
        size:        radius !== undefined ? some(radius) : none,
        stack:       stack !== undefined ? some(stack) : none,
        legend:      channels.legend ?? own.legend ?? true,
        tooltip:     channels.tooltip ?? own.tooltip ?? true,
        order:       order !== undefined ? some(order) : none,
    }, PlanChartStyleType);
}

/**
 * A consumed layer point's x coordinate as a canvas instant (#631). The
 * Chart builder already typed the coordinate by the accessor's STATIC type
 * (`ChartXType`: `time` / `number` / `category` — `scaleFor`), so the arm
 * is known here without an East match: a `DateTimeType` x is a `time`
 * instant, a numeric x a `number` instant, a `StringType` x an `ordinal`
 * one. Which arm the canvas accepts is the root axis's; the renderer holds
 * every row against it.
 */
function pointInstant(x: ExprType<ChartXType>, xScale: "band" | "linear" | "time"): ExprType<PlanInstantType> {
    switch (xScale) {
        case "time":   return East.value(variant("time", x.unwrap("time")), PlanInstantType);
        case "linear": return East.value(variant("number", x.unwrap("number")), PlanInstantType);
        default:       return East.value(variant("ordinal", x.unwrap("category")), PlanInstantType);
    }
}

/**
 * Consumes one chart-row layer input into `ArrayType(PlanChartLayerType)`
 * arms (one per series for multi-series layers).
 */
function consumeLayer(input: PlanChartLayerInput | ExprType<ArrayType<PlanChartLayerType>>): ExprType<ArrayType<PlanChartLayerType>> {
    // A chart series' layer over a values read, already built for its row (#1436).
    if (input instanceof Expr) return input as ExprType<ArrayType<PlanChartLayerType>>;
    refuseReadOutsideSeries(input);
    const wrapped = (input as PlanWrappedLayer).plan === true;
    const layer = wrapped ? (input as PlanWrappedLayer).layer : (input as ChartLayer);
    const channels: PlanLayerChannels = wrapped ? (input as PlanWrappedLayer).channels : {};

    if (layer.kind === "ref") {
        const side = axisSide(channels.axis);
        // Its caption and its colour, a channel's over its own (#1753).
        const caption = (own: SubtypeExprOrValue<StringType> | undefined) => {
            const words = channels.label ?? own;
            return words !== undefined ? some(words) : none;
        };
        const color = channels.color !== undefined ? some(channels.color) : none;
        if (layer.refKind === "line") {
            const o = layer.refOptions as RefLineOptions;
            if (o.y === undefined) {
                throw new Error("Plan.chart: vertical (x) refLines are not supported — instants are event marks (Plan.events) or the axis now-line");
            }
            const dash = channels.dash ?? o.dash;
            return East.value([East.value(variant("refLine", {
                y: o.y, axis: side, label: caption(o.label),
                dash: dash !== undefined ? some(dash) : none,
                color,
            }), PlanChartLayerType)], ArrayType(PlanChartLayerType));
        }
        if (layer.refKind === "band") {
            // A span of instants, a range of values — a target zone — or the rectangle where they meet, as a chart
            // draws it: a bound it is not given reaches the plot's edge.
            const o = layer.refOptions as RefBandOptions;
            return East.value([East.value(variant("refBand", {
                x: o.x !== undefined
                    ? some({
                        from: resolveInstant(o.x[0] as SubtypeExprOrValue<PlanInstantLikeType>, "refBand x bounds"),
                        to:   resolveInstant(o.x[1] as SubtypeExprOrValue<PlanInstantLikeType>, "refBand x bounds"),
                    })
                    : none,
                y: o.y !== undefined ? some({ lo: o.y[0], hi: o.y[1] }) : none,
                axis: side, label: caption(o.label), color,
            }), PlanChartLayerType)], ArrayType(PlanChartLayerType));
        }
        if (layer.refKind === "dot") {
            const o = layer.refOptions as RefDotOptions;
            return East.value([East.value(variant("refDot", {
                t: resolveInstant(o.x as SubtypeExprOrValue<PlanInstantLikeType>, "refDot x"), y: o.y, axis: side,
                label: caption(o.label),
            }), PlanChartLayerType)], ArrayType(PlanChartLayerType));
        }
        throw new Error("Plan.chart: unsupported annotation layer");
    }

    if (layer.kind === "pie") {
        throw new Error("Plan.chart: Chart.Pie is a chart of its own — a chart row draws layers along the shared axis (Chart.Line / Column / Area / Scatter / Band)");
    }

    // A layer's series: each its own name — a split's by its value or its column, a single series by its `key`, which
    // is empty where it has none — and its colour where its author chose one by its value (#1753). Built fresh per
    // series, as every shared channel is, so no East expression is spliced twice.
    const seriesLabel = (key: ExprType<StringType>) => key.equal("").ifElse(
        () => East.value(none, OptionType(StringType)),
        () => East.value(some(key), OptionType(StringType)),
    );
    const byColors = layer.kind === "series" ? layer.byColors : undefined;
    const seriesColor = (key: ExprType<StringType>) => byColors !== undefined
        ? East.value(new Map(Object.entries(byColors)), DictType(StringType, StringType)).tryGet(key)
        : East.value(none, OptionType(StringType));

    if (layer.kind === "band") {
        const xScale = layer.xScale;
        return layer.data.map((_$, s) => East.value(variant("band", {
            points: s.points.map((_$2, p) => East.value({
                t: pointInstant(p.x, xScale), lo: p.low, hi: p.high,
            }, PlanChartBandPointType)),
            axis: axisSide(channels.axis ?? layer.style.axis),
            style: chartStyle(layer.style, channels, seriesLabel(s.key), seriesColor(s.key)),
        }), PlanChartLayerType)) as ExprType<ArrayType<PlanChartLayerType>>;
    }

    // Series layer — line / column / area / scatter.
    if (layer.orientation === "horizontal") {
        throw new Error("Plan.chart: Chart.Bar (horizontal) flips the frame the shared axis owns — use Chart.Column (vertical)");
    }
    const xScale = layer.xScale;
    if (layer.mark === "line") {
        return layer.data.map((_$, s) => East.value(variant("line", {
            points: s.points.map((_$2, p) => East.value({ t: pointInstant(p.x, xScale), y: p.value }, PlanChartPointType)),
            axis: axisSide(channels.axis ?? layer.style.axis), breach: breachOpt(channels.breach),
            // A line is a level: a bucket folds its points to their mean (#824), unless it keeps every point.
            fold: resolveTag(channels.fold ?? "mean", PlanLineFoldType),
            style: chartStyle(layer.style, channels, seriesLabel(s.key), seriesColor(s.key)),
        }), PlanChartLayerType)) as ExprType<ArrayType<PlanChartLayerType>>;
    }
    if (layer.mark === "area") {
        return layer.data.map((_$, s) => East.value(variant("area", {
            points: s.points.map((_$2, p) => East.value({ t: pointInstant(p.x, xScale), y: p.value }, PlanChartPointType)),
            axis: axisSide(channels.axis ?? layer.style.axis),
            fold: resolveTag(channels.fold ?? "mean", PlanLineFoldType),
            style: chartStyle(layer.style, channels, seriesLabel(s.key), seriesColor(s.key)),
        }), PlanChartLayerType)) as ExprType<ArrayType<PlanChartLayerType>>;
    }
    if (layer.mark === "scatter") {
        return layer.data.map((_$, s) => East.value(variant("scatter", {
            // Each point keeps the size its `size` encoding gave it: a bubble's (#1753).
            points: s.points.map((_$2, p) => East.value({ t: pointInstant(p.x, xScale), y: p.value, size: p.size }, PlanChartScatterPointType)),
            axis: axisSide(channels.axis ?? layer.style.axis),
            style: chartStyle(layer.style, channels, seriesLabel(s.key), seriesColor(s.key), layer.radius),
        }), PlanChartLayerType)) as ExprType<ArrayType<PlanChartLayerType>>;
    }
    return layer.data.map((_$, s) => East.value(variant("column", {
        points: s.points.map((_$2, p) => East.value({ t: pointInstant(p.x, xScale), y: p.value }, PlanChartPointType)),
        axis:   axisSide(channels.axis ?? layer.style.axis),
        breach: breachOpt(channels.breach),
        // A column is an amount: a bucket folds its points to their sum (#824).
        fold: columnFold(channels.fold),
        style: chartStyle(layer.style, channels, seriesLabel(s.key), seriesColor(s.key)),
    }), PlanChartLayerType)) as ExprType<ArrayType<PlanChartLayerType>>;
}

/**
 * Concatenate the consumed layers of a chart row — each a Chart layer, a
 * `Plan.layer` wrap, or (a chart series' own) a layer built for the row from a
 * values read (#1436).
 */
export function consumeLayers(
    inputs: PlanChartLayerInput | ExprType<ArrayType<PlanChartLayerType>> | (PlanChartLayerInput | ExprType<ArrayType<PlanChartLayerType>>)[],
): ExprType<ArrayType<PlanChartLayerType>> {
    const list = Array.isArray(inputs) ? inputs : [inputs];
    return list.reduce<ExprType<ArrayType<PlanChartLayerType>>>(
        (acc, l) => acc.concat(consumeLayer(l)) as ExprType<ArrayType<PlanChartLayerType>>,
        East.value([], ArrayType(PlanChartLayerType)),
    );
}

// ============================================================================
// Data layers over a row's values — Plan.line / area / column / scatter / band (#1436)
// ============================================================================

/** The marks a chart row's data layer over a values read draws. */
type PlanValuesMark = "line" | "area" | "column" | "scatter" | "band";

/**
 * One data layer of a chart row over the points a values read gives (#1436),
 * with its channels — the arm the canvas draws.
 *
 * @param mark - The mark
 * @param points - The row's points (`PlanChartPointType`, or `PlanChartBandPointType` for a band)
 * @param channels - The Plan channels ({@link PlanLayerChannels})
 * @returns The layer, as the one-element list a chart row's layers concatenate
 */
function valuesLayer(mark: PlanValuesMark, points: ExprType<EastType>, channels: PlanLayerChannels): ExprType<ArrayType<PlanChartLayerType>> {
    const axis = axisSide(channels.axis);
    // How it draws is its channels' alone: a values read carries no styling of its own (#1753).
    const style = chartStyle({}, channels, East.value(none, OptionType(StringType)), East.value(none, OptionType(StringType)));
    const arm = (() => {
        switch (mark) {
            case "line":    return variant("line", {
                points, axis, breach: breachOpt(channels.breach), fold: resolveTag(channels.fold ?? "mean", PlanLineFoldType), style,
            });
            case "area":    return variant("area", { points, axis, fold: resolveTag(channels.fold ?? "mean", PlanLineFoldType), style });
            case "column":  return variant("column", {
                points, axis,
                breach: breachOpt(channels.breach),
                fold:   columnFold(channels.fold),
                style,
            });
            // A values read gives a point its value alone: each draws the layer's own dot.
            case "scatter": return variant("scatter", {
                points: (points as ExprType<ArrayType<PlanChartPointType>>).map((_$, p) => East.value(
                    { t: p.t, y: p.y, size: East.value(none, OptionType(FloatType)) }, PlanChartScatterPointType)),
                axis, style,
            });
            case "band":    return variant("band", { points, axis, style });
        }
    })();
    return East.value([East.value(arm as SubtypeExprOrValue<PlanChartLayerType>, PlanChartLayerType)], ArrayType(PlanChartLayerType));
}

/**
 * A data layer over a values read, as a description its chart series builds
 * per row (#1436).
 *
 * @param mark - The mark
 * @param values - The read
 * @param channels - The Plan channels
 * @returns The description
 * @throws {Error} When `values` is not a `Plan.values` read, or a column declares `fold: "none"`
 */
function valuesLayerUse<T>(mark: PlanValuesMark, values: unknown, channels: PlanLayerChannels | undefined): T {
    const read = planReadOf(values);
    const where = `Plan.${mark}`;
    if (read === undefined || read.kind !== "values") {
        throw new Error(`${where} draws a row's values, a point at each instant: give it Plan.values(field, (v) => ({ ${mark === "band" ? "lo, hi" : "y"} }))`);
    }
    const fold = mark === "line" || mark === "area" ? "mean" : mark === "column" ? "sum" : undefined;
    const declared = channels?.fold;
    const literal = foldLiteral(declared);
    if (mark === "column" && literal === "none") throw new Error(UNFOLDED_COLUMN);
    // What its rows past the cap shade by: a line or an area that keeps every point, by their mean — the level it draws.
    const shade = literal === "none" ? "mean" : literal;
    return planUse<T>({
        makes: "layer", read, cell: mark === "band" ? "band" : "point",
        fold: declared === undefined ? fold : shade,
        rollup: false,
        wrap: (points) => valuesLayer(mark, points, channels ?? {}),
    });
}

/**
 * A chart row's line over a row's values — a vertex at each value's instant,
 * its key (#1436). A bucket folds the points in it to their mean by default;
 * `fold: "none"` draws every point at its own instant, at every resolution.
 *
 * @typeParam R - The entry type, inferred from where the layer is used
 * @typeParam K - The axis kind the values' key rides
 * @typeParam U - What it reads
 * @typeParam C - The channels, as written
 * @param values - `Plan.values(field, (v) => ({ y }))`
 * @param channels - `breach`, `axis`, `fold`, and how it draws ({@link PlanLayerChannels})
 * @returns The layer, for a chart series' `layers`
 */
export function createLine<R extends EastType, K extends PlanAxisKindLiteral, U, const C extends PlanLayerChannels = PlanLayerChannels>(
    values: PlanValuesInput<R, PlanChartPointLook, K, U>, channels?: C,
): PlanValuesUse<"layer", R, K, U, PlanFoldOf<C, "mean">> {
    return valuesLayerUse("line", values, channels);
}

/**
 * A chart row's filled area over a row's values (#1436). A bucket folds the
 * points in it to their mean by default; `fold: "none"` draws every point at
 * its own instant, at every resolution.
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind the values' key rides
 * @typeParam U - What it reads
 * @typeParam C - The channels, as written
 * @param values - `Plan.values(field, (v) => ({ y }))`
 * @param channels - `axis`, `fold`, `stack` (the areas sharing one pile up), and how it draws ({@link PlanLayerChannels})
 * @returns The layer, for a chart series' `layers`
 */
export function createArea<R extends EastType, K extends PlanAxisKindLiteral, U, const C extends PlanLayerChannels = PlanLayerChannels>(
    values: PlanValuesInput<R, PlanChartPointLook, K, U>, channels?: C,
): PlanValuesUse<"layer", R, K, U, PlanFoldOf<C, "mean">> {
    return valuesLayerUse("area", values, channels);
}

/**
 * A chart row's columns over a row's values (#1436). A bucket folds the
 * points in it to their sum by default.
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind the values' key rides
 * @typeParam U - What it reads
 * @typeParam C - The channels, as written
 * @param values - `Plan.values(field, (v) => ({ y }))`
 * @param channels - `breach`, `axis`, `stack` (the columns sharing one pile up; those sharing none stand side by side), `fold`, and how it draws ({@link PlanLayerChannels})
 * @returns The layer, for a chart series' `layers`
 */
export function createColumn<R extends EastType, K extends PlanAxisKindLiteral, U, const C extends PlanLayerChannels = PlanLayerChannels>(
    values: PlanValuesInput<R, PlanChartPointLook, K, U>, channels?: C,
): PlanValuesUse<"layer", R, K, U, PlanFoldOf<C, "sum">> {
    return valuesLayerUse("column", values, channels);
}

/**
 * A chart row's point markers over a row's values (#1436): every point drawn
 * where it is, at the layer's one dot size — bubbles, a size a point, come
 * from a `Chart.Scatter`'s `size` encoding.
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind the values' key rides
 * @typeParam U - What it reads
 * @param values - `Plan.values(field, (v) => ({ y }))`
 * @param channels - `axis`, and how it draws — its `size` its dots' radius ({@link PlanLayerChannels})
 * @returns The layer, for a chart series' `layers`
 */
export function createScatter<R extends EastType, K extends PlanAxisKindLiteral, U>(
    values: PlanValuesInput<R, PlanChartPointLook, K, U>, channels?: PlanLayerChannels,
): PlanValuesUse<"layer", R, K, U> {
    return valuesLayerUse("scatter", values, channels);
}

/** Split-series input for {@link createBand}: two scalar value series (lower and upper edges) joined by instant. */
export interface PlanBandPairInput<
    R extends EastType,
    K extends PlanAxisKindLiteral,
    UL,
    UH,
> {
    /** Lower edge values (`Plan.values(field, (v) => ({ y: v }))`). */
    lo: PlanValuesInput<R, PlanChartPointLook, K, UL>;
    /** Upper edge values (`Plan.values(field, (v) => ({ y: v }))`). */
    hi: PlanValuesInput<R, PlanChartPointLook, K, UH>;
}

/** Zips two `PlanChartPointType` arrays (low edge, high edge) by matching instant into `PlanChartBandPointType[]`. */
const ZIP_BAND_POINTS = East.function(
    [ArrayType(PlanChartPointType), ArrayType(PlanChartPointType)],
    ArrayType(PlanChartBandPointType),
    ($, loPoints, hiPoints) => {
        const hiByInstant = $.let(new Map(), DictType(PlanInstantType, FloatType));
        $.for(hiPoints, ($2, p) => {
            $2(hiByInstant.insert(p.t, p.y));
        });
        const out = $.let([], ArrayType(PlanChartBandPointType));
        $.for(loPoints, ($2, p) => {
            $2.match(hiByInstant.tryGet(p.t), {
                some: ($3, hi) => {
                    $3(out.pushLast(East.value({ t: p.t, lo: p.y, hi }, PlanChartBandPointType)));
                },
            });
        });
        return out;
    },
);

/**
 * A chart row's filled range over a row's values — a low and a high edge at
 * each value's instant (#1436). Accepts either a single read returning `{ lo, hi }`
 * (`Plan.values(field, (v) => ({ lo, hi }))`) or a pair of scalar float series
 * (`{ lo: Plan.values(loField, ...), hi: Plan.values(hiField, ...) }`) so each
 * edge rides its own numeric `nestedSeries.values()` collection with exact summary
 * tile aggregation (`min` / `max`).
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind the values' key rides
 * @typeParam U - What it reads
 * @param values - `Plan.values(field, (v) => ({ lo, hi }))` or `{ lo, hi }` paired `Plan.values` reads
 * @param channels - `axis`, and how it draws ({@link PlanLayerChannels})
 * @returns The layer, for a chart series' `layers`
 */
export function createBand<R extends EastType, K extends PlanAxisKindLiteral, U = unknown, UL = never, UH = never>(
    values: PlanValuesInput<R, PlanChartBandLook, K, U> | PlanBandPairInput<R, K, UL, UH>,
    channels?: PlanLayerChannels,
): PlanValuesUse<"layer", R, K, [UL] extends [never] ? U : UL & UH> {
    if (values !== null && typeof values === "object" && "lo" in values && "hi" in values) {
        const pair = values as { readonly lo: unknown; readonly hi: unknown };
        const loRead = planReadOf(pair.lo);
        const hiRead = planReadOf(pair.hi);
        if (loRead === undefined || loRead.kind !== "values" || hiRead === undefined || hiRead.kind !== "values") {
            throw new Error("Plan.band({ lo, hi }) takes two Plan.values reads: { lo: Plan.values(minField, (v) => ({ y: v })), hi: Plan.values(maxField, (v) => ({ y: v })) }");
        }
        return planUse({
            makes: "layer",
            read: loRead,
            second: hiRead,
            cell: "point",
            fold: "min",
            secondFold: "max",
            rollup: false,
            wrap: (loPoints, hiPoints) => valuesLayer("band", ZIP_BAND_POINTS(
                loPoints as ExprType<ArrayType<PlanChartPointType>>,
                hiPoints as ExprType<ArrayType<PlanChartPointType>>,
            ), channels ?? {}),
        }) as unknown as PlanValuesUse<"layer", R, K, [UL] extends [never] ? U : UL & UH>;
    }
    return valuesLayerUse("band", values as PlanValuesInput<R, PlanChartBandLook, K, U>, channels) as unknown as PlanValuesUse<"layer", R, K, [UL] extends [never] ? U : UL & UH>;
}

/**
 * Pins a chart row to an explicit height (composed charts — §4·K3's 120px
 * OUT + DEFECTS row), a CSS px size like every component height.
 *
 * @param size - The CSS px size (`"120px"`)
 * @returns A `PlanChartHeightType` expression with the `fixed` arm
 */
export function createFixedHeight(size: SubtypeExprOrValue<StringType>): ExprType<PlanChartHeightType> {
    return East.value(variant("fixed", size), PlanChartHeightType);
}

/**
 * A chart-row y-axis input — the `Chart.Root` axis vocabulary
 * ({@link AxisOptions}), restricted to the members a Plan chart row's
 * value axis supports: `domain` (`[min, max]`), `tickValues`, `numTicks`
 * (about how many round values it prints where it declares no `tickValues`,
 * never moving its domain), `format`, and `label` (its unit, which a legend
 * names beside each series on the axis) (#1753). Same names, same types, same
 * guards as a `Chart.Root` y-axis — temporal domains / tick positions are a
 * build-time error (the time axis is the shared canvas scale, `Plan.axis`).
 */
export type PlanChartAxisInput = Pick<AxisOptions, "domain" | "tickValues" | "numTicks" | "format" | "label">;

/** Whether a domain bound is temporal — mirrors `Chart.Root`'s `isTemporalBound`. */
function isTemporalBound(bound: NonNullable<AxisOptions["domain"]>[0]): boolean {
    if (bound instanceof Date) return true;
    if (typeof bound === "number") return false;
    return (Expr.type(bound as Expr) as unknown as { type: string }).type === "DateTime";
}

/** Whether explicit tick positions are temporal — mirrors `Chart.Root`'s `isTemporalTickValues`. */
function isTemporalTickValues(tv: AxisOptions["tickValues"]): boolean {
    if (tv === undefined) return false;
    const expr = East.value(tv as SubtypeExprOrValue<ArrayType<FloatType>>) as ExprType<ArrayType<FloatType>>;
    return (Expr.type(expr) as unknown as ArrayType).value.type === "DateTime";
}

/** Envelope a chart-row y-axis input (`Chart.Root`'s y-axis rules — value axes are numeric). */
function buildChartAxis(a: PlanChartAxisInput, side: "left" | "right"): ExprType<PlanChartAxisType> {
    if (a.domain !== undefined && isTemporalBound(a.domain[0])) {
        throw new Error(`Plan.chart: the ${side} axis is a numeric value axis — a temporal extent belongs to the shared time axis (Plan.axis window)`);
    }
    if (isTemporalTickValues(a.tickValues)) {
        throw new Error(`Plan.chart: Date tickValues are only valid on a time axis — the ${side} axis is numeric; pass float tick positions`);
    }
    return East.value({
        domain: a.domain !== undefined
            ? some(variant("number", { min: a.domain[0] as SubtypeExprOrValue<FloatType>, max: a.domain[1] as SubtypeExprOrValue<FloatType> }))
            : none,
        tickValues: a.tickValues !== undefined
            ? some(variant("number", a.tickValues as SubtypeExprOrValue<ArrayType<FloatType>>))
            : none,
        numTicks: a.numTicks !== undefined ? some(a.numTicks) : none,
        format: a.format !== undefined ? some(a.format) : none,
        label: a.label !== undefined ? some(a.label) : none,
    }, PlanChartAxisType);
}

// ============================================================================
// Kind constructors — shared by the literal factories and the data series
// ============================================================================

/**
 * The parts of a span row's kind. A band's sums come from the runs'
 * quantities, unit by unit — each quantity carries its own unit (#824).
 *
 * @typeParam K - The axis kind the parts' instants ride
 * @property runs - The row's own runs
 * @property decisions - Decision diamonds on run transitions
 * @property ports - Quantity in/out glyphs
 */
export interface PlanSpanParts<K extends PlanAxisKindLiteral = never> {
    /** The row's own runs (`Plan.run` values — their kind brands the row). */
    runs?: PlanElementsInput<PlanRunType, K>;
    /** Decision diamonds on run transitions (`Plan.decision` values). */
    decisions?: PlanElementsInput<PlanDecisionMarkType, K>;
    /** Quantity in/out glyphs (`Plan.port` values). */
    ports?: PlanElementsInput<typeof PlanPortType, K>;
}

/**
 * A span row's kind.
 *
 * @param parts - The row's runs, decisions and ports
 * @param rollup - The declared rollup — `some` on a row whose subtree rolls up into its bands
 * @returns The kind
 */
export function spanKind(
    parts: PlanSpanParts<PlanAxisKindLiteral>,
    rollup: SubtypeExprOrValue<OptionType<PlanRollupType>>,
): ExprType<PlanRowKindType> {
    refuseReadOutsideSeries(parts.runs);
    refuseReadOutsideSeries(parts.decisions);
    refuseReadOutsideSeries(parts.ports);
    return East.value(variant("span", {
        runs:      East.value((parts.runs ?? []) as SubtypeExprOrValue<ArrayType<PlanRunType>>, ArrayType(PlanRunType)),
        decisions: East.value((parts.decisions ?? []) as SubtypeExprOrValue<ArrayType<PlanDecisionMarkType>>, ArrayType(PlanDecisionMarkType)),
        ports:     East.value((parts.ports ?? []) as SubtypeExprOrValue<ArrayType<typeof PlanPortType>>, ArrayType(PlanPortType)),
        rollup,
    }), PlanRowKindType);
}

/**
 * The parts of a bucket row's kind.
 *
 * @typeParam K - The axis kind the parts' instants ride
 * @property lanes - Per-row sub-slot lanes
 * @property events - The row's tiles
 * @property markers - Cell status rings
 */
export interface PlanBucketsParts<K extends PlanAxisKindLiteral = never> {
    /** Per-row sub-slot lanes (`PlanLaneType` values — `{ key, label: some("AM") }`); omitted ⇒ unbucketed. */
    lanes?: SubtypeExprOrValue<ArrayType<PlanLaneType>>;
    /** The row's tiles (`Plan.event` values — their kind brands the row). */
    events?: PlanElementsInput<PlanBucketEventType, K>;
    /** Cell status rings (`Plan.marker` values). */
    markers?: PlanElementsInput<typeof PlanCellMarkerType, K>;
}

/**
 * A bucket row's kind.
 *
 * @param parts - The row's lanes, tiles and markers
 * @returns The kind
 */
export function bucketsKind(parts: PlanBucketsParts<PlanAxisKindLiteral>): ExprType<PlanRowKindType> {
    refuseReadOutsideSeries(parts.events);
    refuseReadOutsideSeries(parts.markers);
    return East.value(variant("buckets", {
        lanes:   East.value(parts.lanes ?? [], ArrayType(PlanLaneType)),
        events:  East.value((parts.events ?? []) as SubtypeExprOrValue<ArrayType<PlanBucketEventType>>, ArrayType(PlanBucketEventType)),
        markers: East.value((parts.markers ?? []) as SubtypeExprOrValue<ArrayType<typeof PlanCellMarkerType>>, ArrayType(PlanCellMarkerType)),
    }), PlanRowKindType);
}

/**
 * The parts of a chart row's kind.
 *
 * @property layers - The Chart layer builders, consumed as data
 * @property left - The left y-axis
 * @property right - The right y-axis
 * @property height - The height mode
 * @property expandedHeight - The height the expanded state opens to
 * @property expandable - Spark ↔ expanded toggle
 * @property grid - Whether it draws a gridline at each tick
 * @property legend - Whether a legend lists its series
 * @property tooltip - Whether hovering a bucket reads its values there
 */
export interface PlanChartParts {
    /** The Chart layer builders, consumed as data. The x accessor's static type picks the
     *  instant arm (`DateTimeType` ⇒ `time`, numeric ⇒ `number`, `StringType` ⇒ `ordinal`) and
     *  must match the canvas axis at render; `Chart.Bar` is a build-time error. */
    layers: PlanChartLayerInput | PlanChartLayerInput[];
    /** The left y-axis (ticks print inside the gutter's right edge). */
    left?: PlanChartAxisInput;
    /** The right y-axis (ticks at the plot's right edge). */
    right?: PlanChartAxisInput;
    /** Height mode — `"spark"` (32px, default) / `"expanded"` (88px) / `Plan.fixed(px)`. */
    height?: PlanChartHeightLiteral | SubtypeExprOrValue<PlanChartHeightType>;
    /** Height the EXPANDED state opens to (default 88px) — a CSS px size (`"120px"`, the shared
     *  component-height type). Pairs with `expandable` so a spark can toggle open to a custom
     *  composition height; also applies when `height: "expanded"` is declared. */
    expandedHeight?: SubtypeExprOrValue<StringType>;
    /** Spark ↔ expanded toggle (caret; default `false`). */
    expandable?: SubtypeExprOrValue<BooleanType> | boolean;
    /** Whether it draws a gridline at each tick (default `true`) — `false` leaves its numbers to read its scale by
     *  (#1753). */
    grid?: SubtypeExprOrValue<BooleanType> | boolean;
    /** Whether a legend lists its series (default `true`, #1753). */
    legend?: SubtypeExprOrValue<BooleanType> | boolean;
    /** Whether hovering a bucket reads its values there (default `true`, #1753). */
    tooltip?: SubtypeExprOrValue<BooleanType> | boolean;
}

/**
 * A chart row's kind — Chart layers consumed AS DATA.
 *
 * @param parts - The row's layers and axes ({@link PlanChartParts})
 * @returns The kind
 */
export function chartKind(parts: PlanChartParts): ExprType<PlanRowKindType> {
    const heightMode = parts.height === undefined
        ? East.value(variant("spark", null), PlanChartHeightType)
        : (typeof parts.height === "string"
            ? East.value(variant(parts.height, null), PlanChartHeightType)
            : East.value(parts.height, PlanChartHeightType));
    return East.value(variant("chart", {
        layers:     consumeLayers(parts.layers),
        left:       parts.left !== undefined ? some(buildChartAxis(parts.left, "left")) : none,
        right:      parts.right !== undefined ? some(buildChartAxis(parts.right, "right")) : none,
        height:     heightMode,
        expandedHeight: parts.expandedHeight !== undefined ? some(parts.expandedHeight) : none,
        expandable: parts.expandable ?? false,
        grid:       parts.grid ?? true,
        legend:     parts.legend ?? true,
        tooltip:    parts.tooltip ?? true,
    }), PlanRowKindType);
}

/**
 * The parts of a heat row's kind.
 *
 * @typeParam K - The axis kind the cells' instants ride
 * @property cells - The row's cells
 * @property scale - The scale a parent's derived cells paint on
 */
export interface PlanHeatParts<K extends PlanAxisKindLiteral = never> {
    /** The row's cells (`Plan.heatCells` / `Plan.weightCells` / `Plan.segmentCells` — their kind brands the row). */
    cells?: PlanHeatCellsInput<K>;
    /** The scale a parent's DERIVED cells paint on (min / max / warn threshold) — the row's own, not an
     *  empty cells arm's (#824). A row's own cells paint on their arm's scale (`Plan.heatCells(cells, { min, max })`). */
    scale?: PlanHeatScaleInput;
}

/**
 * A heat row's kind.
 *
 * @param parts - The row's cells and the scale its derived cells paint on
 * @param aggregate - The declared aggregate — how a parent with no cells of its own derives them from its children
 * @returns The kind
 */
export function heatKind(
    parts: PlanHeatParts<PlanAxisKindLiteral>,
    aggregate: SubtypeExprOrValue<OptionType<PlanAggregateType>>,
): ExprType<PlanRowKindType> {
    refuseReadOutsideSeries(parts.cells);
    const cells = parts.cells as SubtypeExprOrValue<PlanHeatCellsType> | undefined;
    return East.value(variant("heat", {
        cells: cells !== undefined ? East.value(cells, PlanHeatCellsType) : createHeatCells([]),
        aggregate,
        scale: parts.scale !== undefined
            ? East.value(some(createHeatScale(parts.scale)), OptionType(PlanHeatScaleType))
            : East.value(none, OptionType(PlanHeatScaleType)),
    }), PlanRowKindType);
}

/**
 * The parts of a table row's kind.
 *
 * @typeParam K - The axis kind the cells' instants ride
 * @property cells - The row's cells (sugar for one plain series)
 * @property series - Multi-series cells
 * @property split - Part layout when several series render
 * @property format - Numeral format for the row's values and derived subtotals
 * @property emphasis - Row emphasis
 * @property fold - How a bucket folds the `cells` sugar's cells at a coarser resolution
 */
export interface PlanTableParts<K extends PlanAxisKindLiteral = never> {
    /** The row's cells (`Plan.tableCells` result — its kind brands the row) — sugar for ONE unstyled series. */
    cells?: PlanTableCellsInput<K>;
    /** How a bucket folds the `cells` at a coarser resolution than theirs (default `"sum"`, #824) — a
     *  `series` entry declares its own (`Plan.tableSeries({ fold })`). */
    fold?: PlanFoldInput;
    /** Multi-series cells — one `Plan.tableSeries` per value position (exclusive with `cells`). */
    series?: PlanElementsInput<PlanTableSeriesType, K>;
    /** Part layout when several series render — `"horizontal"` (default) / `"vertical"` (stacked lines; the row grows). */
    split?: SubtypeExprOrValue<PlanTableSplitType> | PlanTableSplitLiteral;
    /** Numeral format for the row's values + derived subtotals — a `Format.*` spec (the shared `TickFormatType`). */
    format?: SubtypeExprOrValue<TickFormatType>;
    /** Row emphasis — `"body"` (default) / `"header"` / `"footer"` (2px top rule). */
    emphasis?: SubtypeExprOrValue<PlanTableEmphasisType> | PlanTableEmphasisLiteral;
}

/**
 * A table row's kind — its value series (`cells` wraps into one unstyled
 * series, so the renderer has a single representation).
 *
 * @param parts - The row's cells or series, split, format, emphasis and the cells' fold
 * @param aggregate - The declared subtotal mode — how a parent with no values of its own derives them from its children
 * @returns The kind
 * @throws {Error} When both `cells` and `series` are given, or `fold` with `series` (each series declares its own)
 */
export function tableKind(
    parts: PlanTableParts<PlanAxisKindLiteral>,
    aggregate: SubtypeExprOrValue<OptionType<TableAggregateType>>,
): ExprType<PlanRowKindType> {
    if (parts.cells !== undefined && parts.series !== undefined) {
        throw new Error("Plan.table: pass `cells` (sugar for one plain series) OR `series` — not both");
    }
    if (parts.fold !== undefined && parts.series !== undefined) {
        throw new Error("Plan.table: `fold` goes with `cells` — each `Plan.tableSeries` declares its own fold");
    }
    refuseReadOutsideSeries(parts.cells);
    if (Array.isArray(parts.series)) parts.series.forEach(refuseReadOutsideSeries);
    const series = parts.series !== undefined
        ? East.value(parts.series as SubtypeExprOrValue<ArrayType<PlanTableSeriesType>>, ArrayType(PlanTableSeriesType))
        : (parts.cells !== undefined
            ? East.value([East.value({
                cells:  East.value(parts.cells as SubtypeExprOrValue<ArrayType<PlanTableCellType>>, ArrayType(PlanTableCellType)),
                format: none, tone: none, strong: false, rollup: false,
                fold:   resolveFold(parts.fold, "sum"),
            }, PlanTableSeriesType)], ArrayType(PlanTableSeriesType))
            : East.value([], ArrayType(PlanTableSeriesType)));
    return East.value(variant("table", {
        series,
        split:     resolveTag(parts.split ?? "horizontal", PlanTableSplitType),
        aggregate,
        format:    parts.format !== undefined ? some(East.value(parts.format, TickFormatType)) : none,
        emphasis:  resolveTag(parts.emphasis ?? "body", PlanTableEmphasisType),
    }), PlanRowKindType);
}

/**
 * A cards row's kind.
 *
 * @param chips - The row's shift chips
 * @returns The kind
 */
export function cardsKind(chips: PlanElementsInput<PlanChipType, PlanAxisKindLiteral> | undefined): ExprType<PlanRowKindType> {
    refuseReadOutsideSeries(chips);
    return East.value(variant("cards", {
        chips: East.value((chips ?? []) as SubtypeExprOrValue<ArrayType<PlanChipType>>, ArrayType(PlanChipType)),
    }), PlanRowKindType);
}

/**
 * An event row's kind.
 *
 * @param marks - The row's marks
 * @returns The kind
 */
export function eventsKind(marks: PlanElementsInput<PlanEventMarkType, PlanAxisKindLiteral> | undefined): ExprType<PlanRowKindType> {
    refuseReadOutsideSeries(marks);
    return East.value(variant("events", {
        marks: East.value((marks ?? []) as SubtypeExprOrValue<ArrayType<PlanEventMarkType>>, ArrayType(PlanEventMarkType)),
    }), PlanRowKindType);
}

/**
 * A group strip's ONE summary declaration (#824) — explicit cells, a declared
 * aggregate, or a plain band — from the two inputs an author writes it with.
 *
 * @param cells - Explicit collapsed-strip cells, if given
 * @param aggregate - The declared strip aggregation over the members' heat cells, if given
 * @param where - Who is asking, for the message
 * @returns The summary
 * @throws {Error} When both are given — a strip shows one or the other
 */
export function groupSummary(
    cells: SubtypeExprOrValue<PlanHeatCellsType> | undefined,
    aggregate: SubtypeExprOrValue<PlanAggregateType> | PlanAggregateLiteral | undefined,
    where: string,
): ExprType<PlanGroupSummaryType> {
    if (cells !== undefined && aggregate !== undefined) {
        throw new Error(
            `${where}: give \`summary\` (explicit strip cells) OR \`summaryAggregate\` (cells derived from the ` +
            "members) — a collapsed strip shows one or the other");
    }
    refuseReadOutsideSeries(cells);
    if (cells !== undefined) return East.value(variant("cells", East.value(cells, PlanHeatCellsType)), PlanGroupSummaryType);
    if (aggregate !== undefined) return East.value(variant("aggregate", resolveTag(aggregate, PlanAggregateType)), PlanGroupSummaryType);
    return East.value(variant("none", null), PlanGroupSummaryType);
}

/**
 * A group strip's kind.
 *
 * @param summary - What the collapsed strip shows ({@link groupSummary})
 * @returns The kind
 */
export function groupKind(summary: SubtypeExprOrValue<PlanGroupSummaryType>): ExprType<PlanRowKindType> {
    return East.value(variant("group", { summary }), PlanRowKindType);
}

// ============================================================================
// Kind factories — each returns its row stream
// ============================================================================

/**
 * Input for {@link Plan.span} — a state-run row, optionally nesting child
 * rows whose runs the renderer rolls up into the parent's bands.
 *
 * @typeParam K - The axis kind inferred from the runs / decisions / ports / nested rows
 * @property runs - The row's own runs (`Plan.run` values)
 * @property decisions - Decision diamonds on run transitions
 * @property ports - Quantity in/out glyphs
 * @property rollup - Rollup mode when `rows` nest (default `"union"`; bands sum the runs' quantities per unit)
 * @property rows - Nested child streams (other kind factories' results)
 */
export interface PlanSpanInput<K extends PlanAxisKindLiteral = never> extends PlanRowBaseInput, PlanSpanParts<K> {
    /** Rollup mode when `rows` nest — `"union"` (default) / `"byStatus"` / `"sum"`, or a `PlanRollupType` expression. */
    rollup?: SubtypeExprOrValue<PlanRollupType> | PlanRollupLiteral;
    /** Nested child streams (other kind factories' results). */
    rows?: PlanRowsInput<K>;
}

/**
 * Creates a span row (the Gantt surface) — continuous state-run bars. With
 * nested `rows` it DECLARES a rollup (default `"union"`), and the renderer
 * derives the parent's union / byStatus bands from the subtree's runs (`×k`
 * peak concurrency, quantities summed unit by unit, pessimistic certainty).
 *
 * The data flagship, `planTargetState`, places a planned shutdown this way:
 * a `Plan.series.rows` entry holding one `Plan.span` whose two nested trades
 * roll up into its band.
 *
 * @typeParam K - The axis kind the row's instants ride (inferred; `never` when erased)
 * @param input - The span configuration ({@link PlanSpanInput})
 * @returns The row stream — the span row, then every nested row under it — branded with its kind
 */
export function createSpan<K extends PlanAxisKindLiteral = never>(input: PlanSpanInput<K>): PlanRowsValue<K> {
    if (input.rows === undefined) {
        const rollup = input.rollup !== undefined ? some(resolveTag(input.rollup, PlanRollupType)) : none;
        return makeRow(input, spanKind(input, rollup)) as PlanRowsValue<K>;
    }
    // Nesting declares the rollup (default union); the RENDERER derives the
    // bands from the subtree's runs — never precomputed expressions.
    return assembleNested(input, input.rows, spanKind(input, some(resolveTag(input.rollup ?? "union", PlanRollupType)))) as PlanRowsValue<K>;
}

/**
 * Input for {@link Plan.buckets} — a discrete-slot allocation row (the
 * Planner surface).
 *
 * @typeParam K - The axis kind inferred from the events / markers
 * @property lanes - Per-row sub-slot lanes (`[]` / omitted ⇒ unbucketed — one slot per column)
 * @property events - The row's tiles (`Plan.event` values)
 * @property markers - Cell status rings (`Plan.marker` values)
 */
export interface PlanBucketsInput<K extends PlanAxisKindLiteral = never> extends PlanRowBaseInput, PlanBucketsParts<K> {}

/**
 * Creates a bucket row (the Planner surface, verbatim) — allocation tiles in
 * discrete slots, optionally sub-divided into lanes (AM/PM). WEEK resolution
 * folds lanes into week cells; DAY re-splits — same data, slice-driven.
 *
 * @typeParam K - The axis kind the row's instants ride (inferred; `never` when erased)
 * @param input - The buckets configuration ({@link PlanBucketsInput})
 * @returns A one-row stream, branded with its kind
 */
export function createBuckets<K extends PlanAxisKindLiteral = never>(input: PlanBucketsInput<K>): PlanRowsValue<K> {
    return makeRow(input, bucketsKind(input)) as PlanRowsValue<K>;
}

/**
 * Input for {@link Plan.chart} — a measure row consuming Chart layer
 * builders as data.
 *
 * @property layers - `Chart.Line` / `Column` / `Area` / `Scatter` / `Band` / `ref*` builder results, bare or `Plan.layer`-wrapped
 * @property left - The left y-axis (ticks print inside the gutter's right edge)
 * @property right - The right y-axis (ticks at the plot's right edge)
 * @property height - `"spark"` (32px, default) / `"expanded"` (88px) / `Plan.fixed(px)`
 * @property expandable - Spark ↔ expanded toggle (caret)
 * @property grid - Whether it draws a gridline at each tick (default `true`)
 * @property legend - Whether a legend lists its series (default `true`)
 * @property tooltip - Whether hovering a bucket reads its values there (default `true`)
 */
export interface PlanChartInput extends Omit<PlanRowBaseInput, "height">, PlanChartParts {}

/**
 * Creates a chart row — Chart layers consumed AS DATA (reified `{t, y}`
 * points on the axis arm the x accessor's type implies), drawn by the canvas
 * itself on the shared scale. Never an embedded `<Chart>`; `Chart.Bar` is a
 * build-time error.
 *
 * @param input - The chart configuration ({@link PlanChartInput})
 * @returns A one-row stream
 */
export function createChart(input: PlanChartInput): PlanRowsValue {
    // Base-input `height` is the row-height override; the chart's own height
    // mode is the `height` field here — spelled apart deliberately.
    const kind = chartKind(input);
    const { height: _rowHeight, ...base } = input;
    return makeRow(base as PlanRowBaseInput, kind);
}

/**
 * Input for {@link Plan.heat} — a per-bucket cell row (heat depth, weight
 * bars, or segment compositions), optionally nesting child heat rows.
 *
 * @typeParam K - The axis kind inferred from the cells / nested rows
 * @property cells - The row's cells; omit with `rows` + `aggregate` to compute from children
 * @property aggregate - Parent derivation mode (`"mean"` / `"max"` / `"sum"`)
 * @property scale - Heat scale + warn threshold for computed parent cells
 * @property rows - Nested child streams
 */
export interface PlanHeatInput<K extends PlanAxisKindLiteral = never> extends PlanRowBaseInput, PlanHeatParts<K> {
    /** Parent derivation mode over children (`"mean"` / `"max"` / `"sum"`, or a `PlanAggregateType` expression). */
    aggregate?: SubtypeExprOrValue<PlanAggregateType> | PlanAggregateLiteral;
    /** Nested child streams. */
    rows?: PlanRowsInput<K>;
}

/**
 * Creates a heat row (the Matrix cell recipes on the shared axis) — colour
 * depth, weight bars or segment compositions. With `rows` and no explicit
 * `cells`, the renderer derives the parent's cells — the per-bucket
 * `aggregate` of its direct children's heat cells; the warn ring stays on
 * the breaching child.
 *
 * @typeParam K - The axis kind the row's instants ride (inferred; `never` when erased)
 * @param input - The heat configuration ({@link PlanHeatInput})
 * @returns The row stream — the heat row, then every nested row under it — branded with its kind
 */
export function createHeat<K extends PlanAxisKindLiteral = never>(input: PlanHeatInput<K>): PlanRowsValue<K> {
    if (input.rows === undefined) {
        const aggregate = input.aggregate !== undefined ? some(resolveTag(input.aggregate, PlanAggregateType)) : none;
        return makeRow(input, heatKind({ ...(input.cells !== undefined ? { cells: input.cells } : {}) }, aggregate)) as PlanRowsValue<K>;
    }
    // A nesting parent DECLARES its aggregation (default mean) and the scale
    // its derived cells paint on (#824); its cells stay empty and the
    // renderer derives the per-bucket values from the children.
    return assembleNested(input, input.rows,
        heatKind(input, some(resolveTag(input.aggregate ?? "mean", PlanAggregateType)))) as PlanRowsValue<K>;
}

/**
 * Input for {@link Plan.table} — a bucketed-numeral row, optionally nesting
 * child rows subtotalled per bucket.
 *
 * @typeParam K - The axis kind inferred from the cells / series / nested rows
 * @property cells - The row's cells (`Plan.tableCells`); omit with `rows` + `aggregate` to compute subtotals
 * @property aggregate - Subtotal mode (the Table #317 vocabulary)
 * @property format - Numeral format for the row's values and derived subtotals (a `Format.*` spec)
 * @property emphasis - Row emphasis (`"body"` / `"header"` / `"footer"`)
 * @property rows - Nested child streams
 */
export interface PlanTableInput<K extends PlanAxisKindLiteral = never> extends PlanRowBaseInput, PlanTableParts<K> {
    /** Subtotal mode over children — `"sum"` / `"mean"` / `"min"` / `"max"` / `"count"`, or a `TableAggregateType` expression. */
    aggregate?: SubtypeExprOrValue<TableAggregateType> | TableAggregateLiteral;
    /** Nested child streams. */
    rows?: PlanRowsInput<K>;
}

/**
 * Creates a table row (bucketed numerals under the shared time-bucket columns).
 * With `rows` and no explicit `cells`, the parent prints per-bucket
 * subtotals via `aggregate` — a collapsed parent reads as its subtotal line.
 *
 * @typeParam K - The axis kind the row's instants ride (inferred; `never` when erased)
 * @param input - The table configuration ({@link PlanTableInput})
 * @returns The row stream — the table row, then every nested row under it — branded with its kind
 */
export function createTable<K extends PlanAxisKindLiteral = never>(input: PlanTableInput<K>): PlanRowsValue<K> {
    if (input.rows === undefined) {
        const aggregate = input.aggregate !== undefined ? some(resolveTag(input.aggregate, TableAggregateType)) : none;
        return makeRow(input, tableKind(input, aggregate)) as PlanRowsValue<K>;
    }
    // A nesting parent DECLARES its subtotal mode + format; the renderer
    // derives the per-bucket cells from the children.
    return assembleNested(input, input.rows,
        tableKind(input, some(resolveTag(input.aggregate ?? "sum", TableAggregateType)))) as PlanRowsValue<K>;
}

/**
 * Input for {@link Plan.cards} — a Roster-chip assignment row.
 *
 * @typeParam K - The axis kind inferred from the chips
 * @property chips - The row's shift chips (`Plan.chip` values)
 */
export interface PlanCardsInput<K extends PlanAxisKindLiteral = never> extends PlanRowBaseInput {
    /** The row's shift chips (`Plan.chip` values — their kind brands the row). */
    chips?: PlanElementsInput<PlanChipType, K>;
}

/**
 * Creates a cards row (the Roster surface on the shared axis) — shift chips
 * spanning whole buckets.
 *
 * @typeParam K - The axis kind the row's instants ride (inferred; `never` when erased)
 * @param input - The cards configuration ({@link PlanCardsInput})
 * @returns A one-row stream, branded with its kind
 */
export function createCards<K extends PlanAxisKindLiteral = never>(input: PlanCardsInput<K>): PlanRowsValue<K> {
    return makeRow(input, cardsKind(input.chips)) as PlanRowsValue<K>;
}

/**
 * Input for {@link Plan.events} — an instant-mark row.
 *
 * @typeParam K - The axis kind inferred from the marks
 * @property marks - The row's marks (`Plan.mark` values)
 */
export interface PlanEventsInput<K extends PlanAxisKindLiteral = never> extends PlanRowBaseInput {
    /** The row's marks (`Plan.mark` values — their kind brands the row). */
    marks?: PlanElementsInput<PlanEventMarkType, K>;
}

/**
 * Creates an event row — ● milestone / ◇◆ decision / ▲ exception marks at
 * their instants on the shared scale (Gantt milestones live here).
 *
 * @typeParam K - The axis kind the row's instants ride (inferred; `never` when erased)
 * @param input - The events configuration ({@link PlanEventsInput})
 * @returns A one-row stream, branded with its kind
 */
export function createEvents<K extends PlanAxisKindLiteral = never>(input: PlanEventsInput<K>): PlanRowsValue<K> {
    return makeRow(input, eventsKind(input.marks)) as PlanRowsValue<K>;
}

/**
 * Input for {@link Plan.group} — the heterogeneous canvas container.
 *
 * @typeParam K - The axis kind inferred from the summary cells / member rows
 * @property summary - Explicit collapsed-strip heat cells (exclusive with `summaryAggregate`)
 * @property summaryAggregate - DECLARED strip aggregation over the members' heat rows (the renderer derives the cells)
 * @property rows - The group's member streams (any kinds)
 */
export interface PlanGroupInput<K extends PlanAxisKindLiteral = never> extends PlanRowBaseInput {
    /** Explicit collapsed-strip cells (`PlanHeatCellsType` — a `Plan.heatCells` result's kind brands the strip);
     *  exclusive with `summaryAggregate`. */
    summary?: PlanHeatCellsInput<K>;
    /** DECLARED strip aggregation over the members' heat rows — `"mean"`/`"max"`/`"sum"` or a `PlanAggregateType` expression. */
    summaryAggregate?: SubtypeExprOrValue<PlanAggregateType> | PlanAggregateLiteral;
    /** The group's member streams (any row kinds — their axis kinds union into the group's). */
    rows?: PlanRowsInput<K>;
}

/**
 * Creates a group strip — the canvas-level heterogeneous container. Collapsed
 * it rests as its summary heat strip — explicit `summary` cells, or the
 * renderer-derived `summaryAggregate` declaration (neither ⇒ a plain band);
 * expanding swaps the strip for the member rows in place.
 *
 * @typeParam K - The axis kind the group's instants ride (inferred; `never` when erased)
 * @param input - The group configuration ({@link PlanGroupInput})
 * @returns The row stream — the group strip, then every member under it — branded with its kind
 * @throws {Error} When both `summary` and `summaryAggregate` are given
 */
export function createGroup<K extends PlanAxisKindLiteral = never>(input: PlanGroupInput<K>): PlanRowsValue<K> {
    const kind = groupKind(groupSummary(
        input.summary as SubtypeExprOrValue<PlanHeatCellsType> | undefined, input.summaryAggregate, "Plan.group"));
    if (input.rows === undefined) return makeRow(input, kind) as PlanRowsValue<K>;
    return assembleNested(input, input.rows, kind) as PlanRowsValue<K>;
}
