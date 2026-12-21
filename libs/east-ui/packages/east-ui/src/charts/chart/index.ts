/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `Chart` — the high-level, declarative chart authoring API. A chart is a
 * container of layers (`Chart.Root([...])`); each layer is a mark
 * (`Chart.Line` / `Column` / `Bar` / `Area` / `Scatter` / `Band`) over a
 * typed-accessor encoding, plus annotation layers (`Chart.refLine` /
 * `refBand` / `refDot`).
 *
 * @remarks
 * The builders compile down to the visx-primitive `Chart.Spec` tree (the
 * `VisxChart` arm of `UIComponentType`) — the same core the slice-bound
 * `Chart.Series` layer uses. Encodings bind data by typed accessor closures
 * (`r => r.field`); the coordinate kind (and therefore the x scale) is
 * inferred from the accessor's East type. The renderer derives domains and
 * range-appropriate ticks, so dates are never pre-formatted. Orientation is
 * per-builder (#249): `Chart.Column` draws vertical columns (categorical /
 * continuous x, numeric y) and `Chart.Bar` horizontal bars (numeric x,
 * categorical y banded top-to-bottom) — a `Bar` layer flips the whole frame
 * horizontal (band y-axis, linear x-axis).
 *
 * @packageDocumentation
 */

import {
    type ExprType,
    type SubtypeExprOrValue,
    type EastType,
    East,
    Expr,
    ArrayType,
    OptionType,
    StringType,
    IntegerType,
    FloatType,
    DateTimeType,
    BooleanType,
    DictType,
    variant,
    some,
    none,
} from "@elaraai/east";

import { UIComponentType } from "../../component.js";
import { reifyAccessor } from "../../shared/reify.js";
import { localSliceHandle, SliceBindType, SliceChromeType } from "../../platform/slice/index.js";
import { SliceAffordanceType, type SliceAffordanceLiteral } from "../../contracts/slice-affordances.js";
import {
    ChartSpecType,
    ChartXType,
    ChartDomainType,
    ChartTickFormatType,
    ChartCurveType,
    type ChartCurveLiteral,
    ChartSeriesArrayType,
    ChartBandSeriesArrayType,
    chartFrame,
    chartSeries,
    chartBandArea,
    chartAxisBottom,
    chartAxisLeft,
    chartAxisRight,
    chartGridRows,
    chartGridColumns,
    chartReferenceDot,
    chartReferenceArea,
    chartPie,
    ChartSliceArrayType,
    ChartSpec,
    type ChartSpecValue,
    type ChartSeriesOptions,
    type ChartAxisTextStyle,
    type ChartPieOptions,
} from "../spec/index.js";
import { SLICE_SERIES_PALETTE } from "../../platform/slice/impl.js";

const PALETTE = SLICE_SERIES_PALETTE;

/** The i-th palette colour (wraps). */
function paletteColor(i: number): string {
    return PALETTE[i % PALETTE.length]!;
}

/** Drop `undefined`-valued keys so option objects satisfy `exactOptionalPropertyTypes`. */
function compact<T extends object>(o: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
    const r: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) if (v !== undefined) r[k] = v;
    return r as { [K in keyof T]?: Exclude<T[K], undefined> };
}

// ============================================================================
// Types
// ============================================================================

/** Scale kind a coordinate implies; derived from the encoding's x accessor. */
type ScaleKind = "band" | "linear" | "time";

/**
 * Reads an x-coordinate field off a typed row (e.g. `r => r.month`). The field's
 * East type chooses the scale: `String` → band, `Integer`/`Float` → linear,
 * `DateTime` → time.
 */
type XAccessor<Row extends EastType> = (row: ExprType<Row>) => SubtypeExprOrValue<StringType | IntegerType | FloatType | DateTimeType>;

/** Reads a numeric value field off a typed row (e.g. `r => r.sessions`). */
type ValueAccessor<Row extends EastType> = (row: ExprType<Row>) => SubtypeExprOrValue<IntegerType | FloatType>;

/** Reads a category field off a typed row, used to split into series (e.g. `r => r.platform`). */
type CategoryAccessor<Row extends EastType> = (row: ExprType<Row>) => SubtypeExprOrValue<StringType | IntegerType | BooleanType | DateTimeType>;

/**
 * Reads the categorical field a horizontal bar layer bands on y (e.g.
 * `r => r.site`). Strings band as-is; `Boolean` / `DateTime` categories are
 * stringified. Numeric fields are deliberately excluded — a numeric `y` always
 * reads as the vertical measure, so `Integer` categories cannot flip a layer.
 */
type BandAccessor<Row extends EastType> = (row: ExprType<Row>) => SubtypeExprOrValue<StringType | BooleanType | DateTimeType>;

/** The scalar East types a chart coordinate can take. */
type CoordScalar = StringType | IntegerType | FloatType | DateTimeType;

/**
 * An encoding's accessor as a pivot holds it, the type of its row erased: a
 * row of any type in, a coordinate or a measure out. Each builder's signature
 * holds its encoding's accessors to its rows; {@link erased} hands one on.
 */
type AnyAccessor = (row: ExprType<EastType>) => SubtypeExprOrValue<CoordScalar>;

/** The rows as a pivot holds them: an array whose row type is known only as the layer is built. */
type ErasedRows = ExprType<ArrayType<EastType>>;

/** Colours by key, as a pivot looks one up. */
type ColorDict = ExprType<DictType<StringType, StringType>>;

/**
 * An encoding's accessor with the type of its row erased.
 *
 * @param accessor - The accessor, over the builder's row type
 * @returns The same accessor, over a row of any type
 */
function erased<Row extends EastType>(accessor: (row: ExprType<Row>) => SubtypeExprOrValue<ScalarType>): AnyAccessor {
    return accessor as unknown as AnyAccessor;
}

/**
 * A layer's rows as an expression, and their row type as the expression has it.
 *
 * @param rows - The rows a builder is given
 * @returns The rows, their row type erased, and that row type
 */
function erasedRows<Row extends EastType>(rows: ChartRows<Row>): { arr: ErasedRows; rowType: EastType } {
    const arr = East.value(rows as SubtypeExprOrValue<ArrayType<EastType>>) as ErasedRows;
    return { arr, rowType: Expr.type(arr).value };
}

/**
 * Per-mark styling applied across a whole layer.
 *
 * @property key         - Series key (legend label) for a single-series layer
 * @property color       - Series colour (theme token); defaults to the palette
 * @property curve       - Line/area interpolation
 * @property width       - Stroke width (line marks)
 * @property dash        - SVG dash pattern (line marks)
 * @property dots        - Draw point markers on line marks
 * @property fillOpacity - Fill opacity (area / bar marks)
 * @property opacity     - Stroke opacity (line / area / scatter marks; distinct from fillOpacity)
 * @property legend      - Include this layer's series in the legend
 * @property tooltip     - Include this layer's series in the tooltip
 * @property stack       - Stack group id; layers sharing one stack accumulate
 * @property axis        - Which y-axis the layer scales against
 * @property order       - Draw order among sibling layers (higher draws later)
 *
 * @remarks
 * Scatter marks take {@link ScatterStyle} instead, which adds marker sizing.
 */
export interface MarkStyle {
    /** Series key (legend label) for a single-series layer. */
    key?: SubtypeExprOrValue<StringType>;
    /** Series colour (theme token); defaults to the palette. */
    color?: SubtypeExprOrValue<StringType>;
    /** Line/area interpolation. */
    curve?: SubtypeExprOrValue<ChartCurveType> | ChartCurveLiteral;
    /** Stroke width (line marks). */
    width?: SubtypeExprOrValue<FloatType>;
    /** SVG dash pattern (line marks). */
    dash?: SubtypeExprOrValue<StringType>;
    /** Draw point markers on line marks. */
    dots?: SubtypeExprOrValue<BooleanType>;
    /** Fill opacity (area / bar marks). */
    fillOpacity?: SubtypeExprOrValue<FloatType>;
    /** Stroke opacity 0–1 for line / area / scatter marks (the stroke, distinct from {@link MarkStyle.fillOpacity}). Default 1. */
    opacity?: SubtypeExprOrValue<FloatType>;
    /** Include this layer's series in the legend. Default true; set `false` to keep a
     *  `by`-split layer's per-series keys (for colour / tooltip) out of the legend. */
    legend?: SubtypeExprOrValue<BooleanType>;
    /** Include this layer's series in the tooltip. Default true; set `false` to keep a
     *  `by`-split layer's per-series rows (decorative fans, dense small-multiples) out of
     *  the tooltip. Independent of {@link MarkStyle.legend} and of the chart-global tooltip. */
    tooltip?: SubtypeExprOrValue<BooleanType>;
    /** Stack group id; layers sharing one stack accumulate together. */
    stack?: SubtypeExprOrValue<StringType>;
    /** Which y-axis the layer scales against (structural — picks the axis node). */
    axis?: "left" | "right";
    /** Draw order among sibling layers (higher draws later; a build-time sort key). */
    order?: number;
}

/**
 * Scatter styling — {@link MarkStyle} plus a uniform marker radius. Bubble sizing
 * (per-point) comes from the encoding's `size` accessor and overrides this.
 *
 * @property size - Uniform marker radius in px; omit to use the default radius
 */
export interface ScatterStyle extends MarkStyle {
    /** Uniform marker radius in px; a per-point `size` accessor in the encoding overrides it. */
    size?: SubtypeExprOrValue<FloatType>;
}

/**
 * Encoding producing a single series — one point per row.
 *
 * @typeParam Row - The row struct; accessors are checked against its fields
 * @property x - Field placed on the x-axis (its East type chooses the scale)
 * @property y - Numeric field summed into each point's value
 * @property colors - Optional per-x-category colours (theme tokens or CSS),
 *                    keyed by the x value; fills one bar per category in data
 *                    order without splitting into grouped `by` series
 */
export interface PointEncoding<Row extends EastType> {
    /** Field placed on the x-axis (its East type chooses the scale). */
    x: XAccessor<Row>;
    /** Numeric field summed into each point's value. */
    y: ValueAccessor<Row>;
    /** Optional per-x-category colours (theme tokens or CSS), keyed by the x value;
     *  fills one bar per category in data order without a grouped `by` split. */
    colors?: Record<string, string>;
}

/**
 * Encoding splitting rows into one series per distinct `by` value (the slice pivot).
 *
 * @typeParam Row - The row struct; accessors are checked against its fields
 * @property x      - Field placed on the x-axis
 * @property y      - Numeric field aggregated per point
 * @property by     - Category field; one coloured series per distinct value
 * @property colors - Explicit per-value colours (theme tokens); palette by order otherwise
 */
export interface SplitEncoding<Row extends EastType> {
    /** Field placed on the x-axis. */
    x: XAccessor<Row>;
    /** Numeric field aggregated per point. */
    y: ValueAccessor<Row>;
    /** Category field; one coloured series per distinct value. */
    by: CategoryAccessor<Row>;
    /** Explicit per-value colours (theme tokens); palette by order otherwise. */
    colors?: Record<string, string>;
}

/**
 * Encoding fanning wide rows into one series per named value column.
 *
 * @typeParam Row - The row struct; accessors are checked against its fields
 * @property x       - Field placed on the x-axis
 * @property columns - Named value columns; each becomes a coloured series keyed by its name
 */
export interface ColumnsEncoding<Row extends EastType> {
    /** Field placed on the x-axis. */
    x: XAccessor<Row>;
    /** Named value columns; each becomes a coloured series keyed by its name. */
    columns: Record<string, ValueAccessor<Row>>;
}

/**
 * Encoding for a band (area-range) layer — a low/high pair per row.
 *
 * @typeParam Row - The row struct; accessors are checked against its fields
 * @property x    - Field placed on the x-axis
 * @property low  - Lower-bound numeric field
 * @property high - Upper-bound numeric field
 */
export interface BandEncoding<Row extends EastType> {
    /** Field placed on the x-axis. */
    x: XAccessor<Row>;
    /** Lower-bound numeric field. */
    low: ValueAccessor<Row>;
    /** Upper-bound numeric field. */
    high: ValueAccessor<Row>;
}

/** Any cartesian-mark encoding (line / bar / area / scatter) over a row struct. */
export type MarkEncoding<Row extends EastType> = PointEncoding<Row> | SplitEncoding<Row> | ColumnsEncoding<Row>;

/**
 * Single-series horizontal bar encoding — numeric x, categorical y (#249).
 *
 * @remarks
 * The horizontal mirror of {@link PointEncoding}, with screen-truthful
 * channels: the categorical `y` carries the band domain (drawn top-to-bottom
 * in data order) and the numeric `x` the measure, so
 * `Chart.Bar(rows, { x: r => r.throughput, y: r => r.site })` renders one bar
 * per site growing rightward. `Boolean` / `DateTime` categories are
 * stringified. For vertical columns use `Chart.Column` instead.
 *
 * @typeParam Row - The row struct; accessors are checked against its fields
 * @property x      - Numeric field measured along the x-axis (linear scale)
 * @property y      - Categorical field banded on the y-axis
 * @property colors - Optional per-y-category colours (theme tokens or CSS),
 *                    keyed by the category; fills one bar per category in data
 *                    order without splitting into grouped `by` series
 */
export interface BarPointEncoding<Row extends EastType> {
    /** Numeric field measured along the x-axis (linear scale). */
    x: ValueAccessor<Row>;
    /** Categorical field banded on the y-axis. */
    y: BandAccessor<Row>;
    /** Optional per-y-category colours (theme tokens or CSS), keyed by the category;
     *  fills one bar per category in data order without a grouped `by` split. */
    colors?: Record<string, string>;
}

/**
 * Split horizontal bar encoding — one series per distinct `by` value (#249).
 *
 * @remarks
 * The horizontal mirror of {@link SplitEncoding}: the categorical `y` bands
 * the axis, the numeric `x` is aggregated per point, and `by` splits the rows
 * into coloured series (grouped side-by-side within each band, or stacked
 * along x when the layer sets a `stack` id).
 *
 * @typeParam Row - The row struct; accessors are checked against its fields
 * @property x      - Numeric field aggregated per point (linear x scale)
 * @property y      - Categorical field banded on the y-axis
 * @property by     - Category field; one coloured series per distinct value
 * @property colors - Explicit per-value colours (theme tokens); palette by order otherwise
 */
export interface BarSplitEncoding<Row extends EastType> {
    /** Numeric field aggregated per point (linear x scale). */
    x: ValueAccessor<Row>;
    /** Categorical field banded on the y-axis. */
    y: BandAccessor<Row>;
    /** Category field; one coloured series per distinct value. */
    by: CategoryAccessor<Row>;
    /** Explicit per-value colours (theme tokens); palette by order otherwise. */
    colors?: Record<string, string>;
}

/**
 * Wide-row horizontal bar encoding — one series per named value column (#249).
 *
 * @remarks
 * The horizontal mirror of {@link ColumnsEncoding}: there is no `x` channel —
 * the categorical `y` bands the axis and each named column becomes a coloured
 * series measured along x.
 *
 * @typeParam Row - The row struct; accessors are checked against its fields
 * @property y       - Categorical field banded on the y-axis
 * @property columns - Named numeric columns; each becomes a coloured series keyed by its name
 */
export interface BarColumnsEncoding<Row extends EastType> {
    /** Categorical field banded on the y-axis. */
    y: BandAccessor<Row>;
    /** Named numeric columns; each becomes a coloured series keyed by its name. */
    columns: Record<string, ValueAccessor<Row>>;
}

/**
 * Any `Chart.Bar` (horizontal) encoding over a row struct (#249) — the
 * screen-truthful mirror of {@link MarkEncoding}: numeric `x` measure,
 * categorical `y` band, with the same `by` / `columns` splits.
 */
export type BarEncoding<Row extends EastType> =
    | BarPointEncoding<Row>
    | BarSplitEncoding<Row>
    | BarColumnsEncoding<Row>;

/**
 * A scatter encoding — any cartesian-mark encoding plus an optional per-point
 * `size` accessor that drives bubble sizing (area-proportional). Only
 * `Chart.Scatter` accepts this; other marks never expose `size`.
 *
 * @typeParam Row - The row struct; accessors are checked against its fields
 */
export type ScatterEncoding<Row extends EastType> = MarkEncoding<Row> & {
    /** Numeric field mapped to each marker's area (bubble sizing); uniform when omitted. */
    size?: ValueAccessor<Row>;
};

/**
 * Encoding of a pie layer — one slice per row.
 *
 * @typeParam Row - The row struct; accessors are checked against its fields
 * @property label - What a slice stands for: text as it is, any other value as East prints it
 * @property value - The slice's value; its share is its value over the total
 */
export interface PieEncoding<Row extends EastType> {
    /** What a slice stands for: text as it is, any other value as East prints it. */
    label: CategoryAccessor<Row>;
    /** The slice's value; its share is its value over the total. */
    value: ValueAccessor<Row>;
}

/**
 * How a pie draws: {@link ChartPieOptions}, and a slice's colour by its label.
 *
 * @property colors - Colours by slice label (theme tokens or CSS); a slice not named takes the chart rules' series order by its rank, largest first
 */
export interface PieStyle extends ChartPieOptions {
    /** Colours by slice label (theme tokens or CSS); a slice not named takes the chart rules' series order by its rank. */
    colors?: Record<string, string>;
}

/** Rows feeding a mark — an East array of row structs of type `Row`. */
export type ChartRows<Row extends EastType> = SubtypeExprOrValue<ArrayType<Row>>;

type MarkKind = "line" | "bar" | "area" | "scatter";

/** Layer orientation, inferred from the encoding (#249): a categorical `y`
 *  (with numeric `x`) makes a bar layer `horizontal`; everything else is
 *  `vertical`. */
type Orientation = "vertical" | "horizontal";

/** A deferred chart layer; `Chart.Root` finalizes it into `Chart.Spec` nodes. */
interface SeriesLayer {
    kind: "series";
    mark: MarkKind;
    data: ExprType<ChartSeriesArrayType>;
    xScale: ScaleKind;
    /** Inferred orientation; a horizontal bar layer flips the whole frame. */
    orientation: Orientation;
    style: MarkStyle;
    /** Uniform scatter marker radius (scatter layers only). */
    radius?: SubtypeExprOrValue<FloatType>;
    /** A `by` split's explicit colours by value — consumption metadata for hosts that ingest layers as data (the Plan
     *  canvas, #1753), which tells a colour its author chose from one the palette gave; `Chart.Root` ignores it. */
    byColors?: Record<string, string>;
}
interface BandLayer {
    kind: "band";
    data: ExprType<ChartBandSeriesArrayType>;
    xScale: ScaleKind;
    style: MarkStyle;
}
interface RefLayer {
    kind: "ref";
    node: ChartSpecValue;
    /** Which annotation builder produced this layer — consumption metadata for
     *  hosts that ingest layers as data (the Plan canvas); `Chart.Root` ignores it. */
    refKind: "line" | "band" | "dot";
    /** The builder's original options, kept lossless for data consumers
     *  (`rule` nodes stringify coordinates and drop labels). */
    refOptions: RefLineOptions | RefBandOptions | RefDotOptions;
}
/** A pie layer: one `pie` node, which a chart draws alone. */
interface PieLayer {
    kind: "pie";
    node: ChartSpecValue;
}
/** A layer accepted by {@link createChartRoot}. */
export type ChartLayer = SeriesLayer | BandLayer | RefLayer | PieLayer;

// ============================================================================
// Coordinate + value coercion
// ============================================================================

/** Any scalar East type read at build time (coordinates + boolean breakdown keys). */
type ScalarType = CoordScalar | BooleanType;

/** Read the runtime type tag of an East expression (`"Integer"` / `"DateTime"` / …). */
function typeTag(e: SubtypeExprOrValue<ScalarType>): string {
    return (Expr.type(e as Expr) as unknown as { type: string }).type;
}

/** The scale a coordinate of the given type tag implies. */
function scaleFor(tag: string): ScaleKind {
    return tag === "DateTime" ? "time" : tag === "Integer" || tag === "Float" ? "linear" : "band";
}

/** Wrap an accessor result into the matching {@link ChartXType} coordinate arm. */
function xCoord(e: SubtypeExprOrValue<CoordScalar>): ExprType<ChartXType> {
    const tag = typeTag(e);
    const arm = tag === "DateTime"
        ? variant("time", e as never)
        : tag === "Integer"
            ? variant("number", (e as unknown as { toFloat(): SubtypeExprOrValue<FloatType> }).toFloat())
            : tag === "Float"
                ? variant("number", e as never)
                : variant("category", e as never);
    return East.value(arm, ChartXType);
}

/** Coerce a numeric accessor result — an expression, as {@link typeTag} reads it — to `Float` (Integer → toFloat, Float as-is). */
function toFloatExpr(e: SubtypeExprOrValue<CoordScalar>): ExprType<FloatType> {
    return typeTag(e) === "Integer" ? (e as ExprType<IntegerType>).toFloat() : (e as ExprType<FloatType>);
}

// ============================================================================
// Pivot — encoding → ChartSeriesArray (the same shape slice.series produces)
// ============================================================================

/** Build a single point `{ x, value, size }` and record the x scale via `onScale`.
 * `dom` is the coordinate channel and `val` the numeric measure channel — the
 * encoding's `x`/`y` for a vertical layer, `y`/`x` for a horizontal bar layer
 * (#249; the coordinate rides the point's `x` field either way — the frame's
 * band `yScale` tells the renderer to place it on the y axis). `size` carries a
 * per-point magnitude (scatter bubbles) when a size accessor is given;
 * otherwise it is `none`. */
function pointOf(dom: AnyAccessor, val: AnyAccessor, row: ExprType<EastType>, onScale: (s: ScaleKind) => void, horizontal: boolean, size?: AnyAccessor, colorDict?: ColorDict) {
    const de = dom(row);
    const dTag = typeTag(de);
    const ve = val(row);
    const vTag = typeTag(ve);
    // Teaching guards for JS callers that dodge the encoding types: each error
    // names the builder that DOES support the shape. The categorical-y check
    // runs first so a vertical encoding fed to Chart.Bar (the migration
    // mistake) points at Chart.Column.
    if (horizontal && (dTag === "Integer" || dTag === "Float")) {
        throw new Error("Chart.Bar bands categories on the y axis — its `y` accessor must be categorical (String/Boolean/DateTime); for a numeric y use Chart.Column (vertical)");
    }
    if (vTag !== "Integer" && vTag !== "Float") {
        throw new Error(horizontal
            ? `Chart.Bar measures along the x axis — its \`x\` accessor must be numeric (Integer/Float), got ${vTag}`
            : `a mark layer's \`y\` accessor must be numeric (Integer/Float), got ${vTag} — for categorical-y horizontal bars use Chart.Bar`);
    }
    onScale(horizontal ? "linear" : scaleFor(dTag));
    // `size` / `color` must carry the full `Option(...)` type — a bare `some(...)` /
    // `none` infers a partial variant and the mapped points array fails to coerce.
    const domKey = dTag === "String" ? (de as SubtypeExprOrValue<StringType>) : East.print(de as Expr);
    return {
        // Horizontal: the category is stringified into the `category` arm (like a
        // `by` key), so the y band domain is the categories in data order.
        x: horizontal ? East.value(variant("category", domKey), ChartXType) : xCoord(de),
        value: toFloatExpr(ve),
        size: East.value(size !== undefined ? some(toFloatExpr(size(row))) : none, OptionType(FloatType)),
        // Per-point colour from the encoding's `colors` map (band coordinate →
        // category fill); `none` otherwise.
        color: East.value(colorDict !== undefined ? colorDict.tryGet(domKey) : none, OptionType(StringType)),
    };
}

/** Pivot rows + a cartesian-mark encoding into a coloured `ChartSeriesArray`.
 * `horizontal` selects the channel roles (#249): a vertical layer's coordinate
 * is `encoding.x` and its measure `encoding.y`; a horizontal bar layer swaps
 * them (`encoding.y` bands, `encoding.x` measures). */
function buildSeries<Row extends EastType>(rows: ChartRows<Row>, encoding: MarkEncoding<Row> | BarEncoding<Row>, style: MarkStyle, horizontal: boolean): { data: ExprType<ChartSeriesArrayType>; xScale: ScaleKind } {
    // The rows' type is known only as the layer is built: they are held as an
    // array over `EastType`, and each series is held to `ChartSeriesArrayType`
    // where it is handed back.
    const { arr, rowType } = erasedRows(rows);
    // Reify every accessor lambda into a real East function over the row
    // element type, then CALL it inside the maps below — same eager pivot,
    // function semantics for expansion/captures (#205).
    const reify = (acc: AnyAccessor): AnyAccessor => reifyAccessor([rowType], acc) as unknown as AnyAccessor;
    let xScale: ScaleKind = "band";
    const setScale = (s: ScaleKind) => { xScale = s; };
    // Per-point size accessor only rides on the scatter encoding; none otherwise.
    const rawSizeAcc = (encoding as { size?: ValueAccessor<Row> }).size;
    const sizeAcc = rawSizeAcc !== undefined ? reify(erased(rawSizeAcc)) : undefined;

    if ("by" in encoding) {
        const { colors } = encoding;
        const dom = reify(erased(horizontal ? encoding.y : encoding.x));
        const val = reify(erased(horizontal ? encoding.x : encoding.y));
        const by = reify(erased(encoding.by));
        // A series' key: text as it is, any other value as East prints it.
        const byKey = (row: ExprType<EastType>) => typeTag(by(row)) === "String" ? (by(row) as ExprType<StringType>) : East.print(by(row) as Expr);
        const groups = arr.groupToArrays((_b, r) => byKey(r));
        const keysArr = groups.keys().toArray();
        const valsArr = groups.toArray();
        const paletteArr = East.value([...PALETTE], ArrayType(StringType));
        const colorDict: ColorDict | undefined = colors !== undefined
            ? East.value(new Map<string, string>(Object.entries(colors)), DictType(StringType, StringType))
            : undefined;
        const data = valsArr.map((_b, catRows, i) => {
            const key = keysArr.get(i);
            const pc = paletteArr.get(i.remainder(BigInt(PALETTE.length)));
            const color = colorDict !== undefined ? colorDict.get(key, () => pc) : pc;
            const points = catRows.map((_b2, r) => pointOf(dom, val, r, setScale, horizontal, sizeAcc));
            return { key, color, points };
        });
        return { data, xScale };
    }

    if ("columns" in encoding) {
        const { columns } = encoding;
        // A horizontal columns encoding has no `x` channel — the categorical `y`
        // is the coordinate and each named column a measure series.
        const dom = reify(erased(horizontal ? (encoding as BarColumnsEncoding<Row>).y : (encoding as ColumnsEncoding<Row>).x));
        const seriesList = Object.entries(columns).map(([label, acc], i) => {
            const accFn = reify(erased(acc));
            return {
                key: label,
                color: style.color ?? paletteColor(i),
                points: arr.map((_b, r) => pointOf(dom, accFn, r, setScale, horizontal, sizeAcc)),
            };
        });
        return { data: East.value(seriesList, ChartSeriesArrayType), xScale };
    }

    const dom = reify(erased(horizontal ? encoding.y : encoding.x));
    const val = reify(erased(horizontal ? encoding.x : encoding.y));
    // Optional per-category colour map → per-point fills (one bar per category).
    const ptColors = (encoding as PointEncoding<Row> | BarPointEncoding<Row>).colors;
    const colorDict: ColorDict | undefined = ptColors !== undefined
        ? East.value(new Map<string, string>(Object.entries(ptColors)), DictType(StringType, StringType))
        : undefined;
    const series = {
        key: style.key ?? "",
        color: style.color ?? paletteColor(0),
        points: arr.map((_b, r) => pointOf(dom, val, r, setScale, horizontal, sizeAcc, colorDict)),
    };
    return { data: East.value([series], ChartSeriesArrayType), xScale };
}

/** Pivot rows + a band encoding into a coloured `ChartBandSeriesArray`. */
function buildBand<Row extends EastType>(rows: ChartRows<Row>, encoding: BandEncoding<Row>, style: MarkStyle): { data: ExprType<ChartBandSeriesArrayType>; xScale: ScaleKind } {
    const { arr, rowType } = erasedRows(rows);
    const xFn = reifyAccessor([rowType], erased(encoding.x)) as unknown as AnyAccessor;
    const lowFn = reifyAccessor([rowType], erased(encoding.low)) as unknown as AnyAccessor;
    const highFn = reifyAccessor([rowType], erased(encoding.high)) as unknown as AnyAccessor;
    let xScale: ScaleKind = "band";
    const points = arr.map((_b, r) => {
        const xe = xFn(r);
        xScale = scaleFor(typeTag(xe));
        return { x: xCoord(xe), low: toFloatExpr(lowFn(r)), high: toFloatExpr(highFn(r)) };
    });
    const series = { key: style.key ?? "", color: style.color ?? paletteColor(0), points };
    return { data: East.value([series], ChartBandSeriesArrayType), xScale };
}

/** Translate a {@link MarkStyle} (and chart-level stack offset + scatter radius) into {@link ChartSeriesOptions}. */
function seriesOptions(style: MarkStyle, stackOffset?: "none" | "expand", radius?: SubtypeExprOrValue<FloatType>): ChartSeriesOptions {
    return compact({
        curve: style.curve,
        stackId: style.stack,
        axis: style.axis,
        strokeWidth: style.width,
        dashArray: style.dash,
        dots: style.dots,
        fillOpacity: style.fillOpacity,
        opacity: style.opacity,
        legend: style.legend,
        tooltip: style.tooltip,
        radius,
        stackOffset: style.stack !== undefined ? stackOffset ?? "none" : undefined,
    }) as ChartSeriesOptions;
}

/** {@link chartBandArea}-node options from a {@link MarkStyle}: the band's edges, its fill, the y-axis it scales against and whether it joins the legend. */
function bandOptions(style: MarkStyle): NonNullable<Parameters<typeof chartBandArea>[1]> {
    return compact({
        curve: style.curve,
        fillOpacity: style.fillOpacity,
        axis: style.axis,
        legend: style.legend,
    });
}

// ============================================================================
// Mark builders — return deferred layers; Chart.Root finalizes them
// ============================================================================

function createMark<Row extends EastType>(mark: MarkKind, rows: ChartRows<Row>, encoding: MarkEncoding<Row>, style?: MarkStyle): SeriesLayer {
    const s = style ?? {};
    const { data, xScale } = buildSeries(rows, encoding, s, false);
    return {
        kind: "series", mark, data, xScale, orientation: "vertical", style: s,
        ...("by" in encoding && encoding.colors !== undefined ? { byColors: encoding.colors } : {}),
    };
}

/** Build the horizontal bar layer (#249): the encoding's categorical `y` bands
 * the y axis, its numeric `x` measures along a linear x axis, and the layer
 * flips the whole frame horizontal. The mark stays the `bar` arm — orientation
 * is carried by the frame's scale kinds, not the mark. */
function createBar<Row extends EastType>(rows: ChartRows<Row>, encoding: BarEncoding<Row>, style?: MarkStyle): SeriesLayer {
    const s = style ?? {};
    const { data, xScale } = buildSeries(rows, encoding, s, true);
    return { kind: "series", mark: "bar", data, xScale, orientation: "horizontal", style: s };
}

function createBand<Row extends EastType>(rows: ChartRows<Row>, encoding: BandEncoding<Row>, style?: MarkStyle): BandLayer {
    const s = style ?? {};
    const { data, xScale } = buildBand(rows, encoding, s);
    return { kind: "band", data, xScale, style: s };
}

/** Build a pie layer: a slice per row, its label printed as the legend says it, its colour the style's for that label. */
function createPie<Row extends EastType>(rows: ChartRows<Row>, encoding: PieEncoding<Row>, style?: PieStyle): PieLayer {
    const { arr, rowType } = erasedRows(rows);
    const label = reifyAccessor([rowType], erased(encoding.label)) as unknown as AnyAccessor;
    const value = reifyAccessor([rowType], erased(encoding.value)) as unknown as AnyAccessor;
    const colorDict: ColorDict | undefined = style?.colors !== undefined
        ? East.value(new Map<string, string>(Object.entries(style.colors)), DictType(StringType, StringType))
        : undefined;
    const data = arr.map((_b, r) => {
        const l = label(r);
        const v = value(r);
        const vTag = typeTag(v);
        if (vTag !== "Integer" && vTag !== "Float") throw new Error(`Chart.Pie's \`value\` accessor must be numeric (Integer/Float), got ${vTag}`);
        const key = typeTag(l) === "String" ? (l as SubtypeExprOrValue<StringType>) : East.print(l as Expr);
        return {
            key,
            value: toFloatExpr(v),
            color: East.value(colorDict !== undefined ? colorDict.tryGet(key) : none, OptionType(StringType)),
        };
    });
    const { colors: _colors, ...options } = style ?? {};
    return { kind: "pie", node: chartPie(data as ExprType<ChartSliceArrayType>, compact(options)) };
}

function createScatter<Row extends EastType>(rows: ChartRows<Row>, encoding: ScatterEncoding<Row>, style?: ScatterStyle): SeriesLayer {
    const s = style ?? {};
    const { data, xScale } = buildSeries(rows, encoding, s, false);
    return {
        kind: "series", mark: "scatter", data, xScale, orientation: "vertical", style: s,
        ...(s.size !== undefined ? { radius: s.size } : {}),
        ...("by" in encoding && encoding.colors !== undefined ? { byColors: encoding.colors } : {}),
    };
}

// ============================================================================
// Reference annotation builders
// ============================================================================

/**
 * An x position for a reference annotation — a literal (`string` category /
 * `number` / `Date`) or an East expression. The coordinate arm is inferred from
 * the literal's JS type, or from the expression's East type (see {@link xCoord}).
 */
type CoordValue = string | number | Date | SubtypeExprOrValue<EastType>;

/** Wrap a literal-or-expression reference x into the matching {@link ChartXType} coordinate. */
function coordValue(v: CoordValue): ExprType<ChartXType> {
    if (typeof v === "number") return East.value(variant("number", v), ChartXType);
    if (typeof v === "string") return East.value(variant("category", v), ChartXType);
    if (v instanceof Date) return East.value(variant("time", v), ChartXType);
    return xCoord(v);
}

/** Stringify a coordinate value (literal or expression) for a `rule` node's `at`. */
function stringifyCoord(v: CoordValue): SubtypeExprOrValue<StringType> {
    if (typeof v === "string") return v;
    if (typeof v === "number") return East.print(East.value(v, FloatType));
    if (v instanceof Date) return East.print(East.value(v, DateTimeType));
    return East.print(v as Expr);
}

/** Options for {@link createRefLine}. */
export interface RefLineOptions {
    /** Horizontal line at this y value (literal or expression). */
    y?: SubtypeExprOrValue<FloatType>;
    /** Vertical line at this x position (literal or expression). */
    x?: CoordValue;
    /** Its caption, drawn inside the plot at the line's start, over it, in the line's colour — `target 2.00M`. */
    label?: SubtypeExprOrValue<StringType>;
    /** SVG dash pattern; solid when omitted. */
    dash?: SubtypeExprOrValue<StringType>;
}

/** A reference line's colour: the chart rules' `--ink-3`. */
const REF_STROKE = "fg.muted";

/** Build a reference-line layer (a `rule` node). */
function createRefLine(options: RefLineOptions): RefLayer {
    const onY = options.y !== undefined;
    const node = East.value(variant("rule", {
        axis: onY ? variant("y", null) : variant("x", null),
        at: onY ? stringifyCoord(options.y!) : stringifyCoord(options.x ?? ""),
        stroke: REF_STROKE,
        dashArray: options.dash !== undefined ? some(options.dash) : none,
        label: options.label !== undefined ? some(options.label) : none,
    }), ChartSpecType);
    return { kind: "ref", node, refKind: "line", refOptions: options };
}

/** Options for {@link createRefBand}. */
export interface RefBandOptions {
    /** Horizontal band between `[low, high]` y values (literals or expressions). */
    y?: [SubtypeExprOrValue<FloatType>, SubtypeExprOrValue<FloatType>];
    /** Vertical band between `[low, high]` x positions (literals or expressions). */
    x?: [CoordValue, CoordValue];
    /** Optional caption. */
    label?: SubtypeExprOrValue<StringType>;
}

/** Build a reference-band layer (a `referenceArea` node). */
function createRefBand(options: RefBandOptions): RefLayer {
    const node = chartReferenceArea(compact({
        y1: options.y !== undefined ? options.y[0] : undefined,
        y2: options.y !== undefined ? options.y[1] : undefined,
        x1: options.x !== undefined ? coordValue(options.x[0]) : undefined,
        x2: options.x !== undefined ? coordValue(options.x[1]) : undefined,
        label: options.label,
    }));
    return { kind: "ref", node, refKind: "band", refOptions: options };
}

/** Options for {@link createRefDot}. */
export interface RefDotOptions {
    /** Marker x position (literal or expression). */
    x: CoordValue;
    /** Marker y value (literal or expression). */
    y: SubtypeExprOrValue<FloatType>;
    /** Optional caption. */
    label?: SubtypeExprOrValue<StringType>;
}

/** Build a reference-dot layer (a `referenceDot` node). */
function createRefDot(options: RefDotOptions): RefLayer {
    const node = chartReferenceDot({
        x: coordValue(options.x),
        y: options.y,
        ...(options.label !== undefined ? { label: options.label } : {}),
    });
    return { kind: "ref", node, refKind: "dot", refOptions: options };
}

// ============================================================================
// Chart.Root — assemble layers into the VisxChart value
// ============================================================================

/**
 * Explicit `[min, max]` extent for a chart axis — either numeric or temporal.
 * Each bound accepts a plain host value (`number` / `Date`) **or** an East
 * expression ({@link SubtypeExprOrValue}), so an axis extent can be fixed at
 * author time or driven at runtime (e.g. ending on a data-derived day such as
 * `decision_day + p95 + buffer`). Host `[0, 6]` / `[Date, Date]` literals stay
 * valid, so this is backward-compatible.
 */
export type AxisDomain =
    | [SubtypeExprOrValue<FloatType>, SubtypeExprOrValue<FloatType>]
    | [SubtypeExprOrValue<DateTimeType>, SubtypeExprOrValue<DateTimeType>];

/** Axis configuration for one of `Chart.Root`'s axes. */
export interface AxisOptions {
    /** Axis caption. */
    label?: SubtypeExprOrValue<StringType>;
    /** Tick-label format (see {@link Chart.format}). */
    format?: SubtypeExprOrValue<ChartTickFormatType>;
    /**
     * Explicit `[min, max]` extent for a linear/time axis (numbers or dates,
     * each a plain value or a runtime expression — see {@link AxisDomain}).
     * Omit to derive from the data; not meaningful for a `band` scale.
     */
    domain?: AxisDomain;
    /** Force the x-scale kind instead of inferring it from the data. */
    scale?: ScaleKind;
    /** Suggested tick count (the renderer may round to nice values). A hint. */
    numTicks?: SubtypeExprOrValue<FloatType>;
    /**
     * Explicit tick positions, overriding `numTicks`'s auto-"nice" ticks —
     * floats on a linear axis (axis-domain values, not pixels; e.g. integer
     * day ticks `[0, 1, 2, …]`), or
     * `Date` instants on a `time` axis (#318) — e.g. a `Plan` window's
     * day-column instants. Date ticks render through
     * the date `tickFormat`; on `y`/`y2` (always numeric) they are a
     * build-time error.
     */
    tickValues?: SubtypeExprOrValue<ArrayType<FloatType>> | SubtypeExprOrValue<ArrayType<DateTimeType>>;
    /** Hide the small tick marks (labels stay). */
    hideTicks?: SubtypeExprOrValue<BooleanType>;
    /** Hide the axis baseline rule. */
    hideLine?: SubtypeExprOrValue<BooleanType>;
    /** Typography override for the tick labels (#315) — font size / family /
     *  weight / colour / letter spacing; omitted fields keep the spec chrome. */
    tickStyle?: ChartAxisTextStyle;
    /** Typography override for the axis caption (#315). */
    titleStyle?: ChartAxisTextStyle;
    /** Extra px between the tick labels and the axis caption (#327). Widens this
     *  axis's own margin band, never the shared plot gutter — so it cannot shift
     *  a gutter-aligned plot lane. */
    titleGap?: SubtypeExprOrValue<FloatType>;
}

/** Options for {@link createChartRoot}. */
export interface ChartOptions {
    /** Plot height in px, or `"fill"` to take the parent's height — a sized
     *  `Box`, a Story stage, a Grid cell, a SnapGrid tile given a height — and
     *  never less than the chart's natural height, which is what a parent with
     *  no height of its own (a tile sized by its content) shows it at.
     *  Default 240. */
    height?: SubtypeExprOrValue<FloatType> | "fill";
    /** Plot width in px; omit for responsive. */
    width?: SubtypeExprOrValue<FloatType>;
    /** X-axis configuration. Axis options follow their axis's data kind, so on
     *  a horizontal `Chart.Bar` chart this is the numeric measure axis — put
     *  numeric formats (e.g. `Chart.format.currency`) and `domain` here. */
    x?: AxisOptions;
    /** Primary (left) y-axis configuration. On a horizontal `Chart.Bar` chart
     *  this is the categorical band axis (`format` / `domain` don't apply). */
    y?: AxisOptions;
    /** Secondary (right) y-axis configuration; presence enables a dual axis.
     *  Not supported with horizontal `Chart.Bar` layers. */
    y2?: AxisOptions;
    /** Show the measure's gridlines — rows, or columns on a horizontal
     *  `Chart.Bar` chart. Default `true`. */
    grid?: boolean;
    /** Show the colour-matched legend. */
    legend?: boolean;
    /** Show the hover tooltip. */
    tooltip?: boolean;
    /** Stacking offset for stacked layers (`expand` = percent stacking). */
    stackOffset?: "none" | "expand";
    /**
     * Slice chrome — pass the bound handle and the chart renders its own
     * header rail mounting the `affordances` (default
     * `["breakdown", "range"]`). With `"brush"` listed (and a continuous x)
     * dragging the plot writes the slice's range; with a breakdown active the
     * colour-matched legend renders below the plot. Chrome only: layer data
     * is fed explicitly (`Slice.rows` / `Chart.Series`).
     */
    slice?: SubtypeExprOrValue<SliceBindType>;
    /** Rail affordances when `slice` is set. Default `["breakdown", "range"]`. */
    affordances?: SliceAffordanceLiteral[];
}

/** Whether a domain bound is temporal — a host `Date` or a `DateTime` expression (vs a numeric bound). */
function isTemporalBound(bound: SubtypeExprOrValue<FloatType> | SubtypeExprOrValue<DateTimeType>): boolean {
    if (bound instanceof Date) return true;
    if (typeof bound === "number") return false;
    return typeTag(bound as SubtypeExprOrValue<ScalarType>) === "DateTime";
}

/** Whether explicit tick positions are temporal (`Date[]` / `DateTime` array expression) — see #318. */
function isTemporalTickValues(tv: SubtypeExprOrValue<ArrayType<FloatType>> | SubtypeExprOrValue<ArrayType<DateTimeType>> | undefined): boolean {
    if (tv === undefined) return false;
    const expr = East.value(tv as unknown as SubtypeExprOrValue<ArrayType<FloatType>>) as ExprType<ArrayType<FloatType>>;
    return (Expr.type(expr) as unknown as ArrayType).value.type === "DateTime";
}

/** Translate an {@link AxisOptions} domain into a {@link ChartDomainType} expr. */
function domainExpr(domain: AxisDomain | undefined): ExprType<ChartDomainType> | undefined {
    if (domain === undefined) return undefined;
    const [lo, hi] = domain;
    const arm = isTemporalBound(lo)
        ? variant("time", { min: lo as SubtypeExprOrValue<DateTimeType>, max: hi as SubtypeExprOrValue<DateTimeType> })
        : variant("number", { min: lo as SubtypeExprOrValue<FloatType>, max: hi as SubtypeExprOrValue<FloatType> });
    return East.value(arm, ChartDomainType);
}

function createChartRoot(layers: ChartLayer | ChartLayer[], options?: ChartOptions): ExprType<UIComponentType> {
    const all = Array.isArray(layers) ? layers : [layers];
    const opts = options ?? {};

    // A pie is a chart of its own: no axes, no gridlines, and no other layer —
    // its frame holds the pie alone, which draws its own legend.
    const pie = all.find((l): l is PieLayer => l.kind === "pie");
    if (pie !== undefined) {
        if (all.length > 1) {
            throw new Error("<Chart>: Chart.Pie is a chart of its own — it takes no other layer beside it (no marks, bands or reference layers)");
        }
        const axisOptions = (["x", "y", "y2", "slice", "stackOffset"] as const).filter(name => opts[name] !== undefined);
        if (axisOptions.length > 0) {
            throw new Error(`<Chart>: Chart.Pie draws no axes — drop ${axisOptions.join(", ")}`);
        }
        const frame = chartFrame([pie.node], {
            height: opts.height === "fill" ? 0 : (opts.height ?? 240),
            ...(opts.width !== undefined ? { width: opts.width } : {}),
        });
        return East.value(variant("VisxChart", frame), UIComponentType);
    }
    const list = all.filter((l): l is SeriesLayer | BandLayer | RefLayer => l.kind !== "pie");

    // Date tick positions only make sense on the (potentially time-scaled)
    // x axis — the value axes are always numeric (#318).
    if (isTemporalTickValues(opts.y?.tickValues) || isTemporalTickValues(opts.y2?.tickValues)) {
        throw new Error("Date tickValues are only valid on the x axis (a time scale) — y/y2 are numeric value axes; pass float tick positions.");
    }

    const dataLayers = list.filter((l): l is SeriesLayer | BandLayer => l.kind !== "ref");

    // #249 — a horizontal bar layer (categorical y) flips the whole frame: the
    // measure runs along a linear x and the band domain along y. One
    // categorical axis per chart, so mixing orientations is a build-time
    // error, and the right axis has no horizontal counterpart in v1.
    const horizontal = dataLayers.some(l => l.kind === "series" && l.orientation === "horizontal");
    if (horizontal) {
        if (dataLayers.some(l => l.kind === "band" || l.orientation === "vertical")) {
            throw new Error("<Chart>: cannot compose Chart.Bar (horizontal) with vertical mark layers (Column/Line/Area/Scatter/Band) in one chart — one categorical axis per chart");
        }
        if (opts.y2 !== undefined || dataLayers.some(l => l.style.axis === "right")) {
            throw new Error("<Chart>: y2 (the right axis) is not supported with Chart.Bar (horizontal) — use Chart.Column for a dual-axis chart");
        }
    }

    // x scale: horizontal bars fix it to the linear measure; otherwise the
    // explicit override, else the first data layer's inferred scale.
    const xScale: ScaleKind = horizontal ? "linear" : (opts.x?.scale ?? dataLayers[0]?.xScale ?? "band");
    const dualAxis = opts.y2 !== undefined || dataLayers.some(l => l.style.axis === "right");

    // Mark/band nodes in draw order (stable sort by `style.order`, refs last-ish
    // keep their position).
    const ordered = [...list].sort((a, b) => {
        const oa = a.kind === "ref" ? 0 : a.style.order ?? 0;
        const ob = b.kind === "ref" ? 0 : b.style.order ?? 0;
        return oa - ob;
    });
    const markNodes: ChartSpecValue[] = ordered.map(layer => {
        if (layer.kind === "ref") return layer.node;
        if (layer.kind === "band") return chartBandArea(layer.data, bandOptions(layer.style));
        return chartSeries(layer.data, layer.mark, seriesOptions(layer.style, opts.stackOffset, layer.radius));
    });

    // Gridlines follow the measure alone — rows on a vertical chart, columns on
    // a horizontal bar chart; the category axis draws none.
    const grid = opts.grid !== false;
    const children: ChartSpecValue[] = [
        // The chart rules: gridlines are solid — a dash is for what is not yet so.
        ...(grid ? [horizontal ? chartGridColumns() : chartGridRows()] : []),
        ...markNodes,
        chartAxisBottom(compact({ label: opts.x?.label, numTicks: opts.x?.numTicks, tickValues: opts.x?.tickValues, hideTicks: opts.x?.hideTicks, hideLine: opts.x?.hideLine, domain: domainExpr(opts.x?.domain), tickFormat: opts.x?.format, tickStyle: opts.x?.tickStyle, titleStyle: opts.x?.titleStyle, titleGap: opts.x?.titleGap })),
        chartAxisLeft(compact({ label: opts.y?.label, numTicks: opts.y?.numTicks, tickValues: opts.y?.tickValues, hideTicks: opts.y?.hideTicks, hideLine: opts.y?.hideLine, domain: domainExpr(opts.y?.domain), tickFormat: opts.y?.format, tickStyle: opts.y?.tickStyle, titleStyle: opts.y?.titleStyle, titleGap: opts.y?.titleGap })),
        ...(dualAxis ? [chartAxisRight(compact({ label: opts.y2?.label, numTicks: opts.y2?.numTicks, tickValues: opts.y2?.tickValues, hideTicks: opts.y2?.hideTicks, hideLine: opts.y2?.hideLine, domain: domainExpr(opts.y2?.domain), tickFormat: opts.y2?.format, tickStyle: opts.y2?.tickStyle, titleStyle: opts.y2?.titleStyle, titleGap: opts.y2?.titleGap }))] : []),
    ];

    const sliceChrome = opts.slice !== undefined
        ? East.value({
            slice: localSliceHandle(opts.slice),
            affordances: East.value(
                (opts.affordances ?? ["breakdown", "range"]).map(a => variant(a, null)),
                ArrayType(SliceAffordanceType),
            ),
        }, SliceChromeType)
        : undefined;

    const spec = chartFrame(children, {
        height: opts.height === "fill" ? 0 : (opts.height ?? 240),
        ...(opts.width !== undefined ? { width: opts.width } : {}),
        xScale,
        // A band yScale is the renderer's horizontal-frame signal (#249).
        yScale: horizontal ? "band" : "linear",
        ...(dualAxis ? { yScale2: "linear" as const } : {}),
        tooltip: opts.tooltip === true,
        legend: opts.legend === true,
        ...(sliceChrome !== undefined ? { slice: sliceChrome } : {}),
    });
    return East.value(variant("VisxChart", spec), UIComponentType);
}

/** Options for {@link Chart.Series} — the slice-parameterized layer. */
export interface ChartSliceSeriesOptions {
    /** Field id whose value positions each point on the x-axis. */
    x: string;
    /** Numeric field id summed into each series point. */
    value: string;
    /** The mark drawn per series. Default `"line"`. */
    mark?: "line" | "bar" | "area" | "scatter";
}

/**
 * The slice-parameterized layer: pivots the narrowed rows by the slice's
 * active breakdown into one coloured series per dimension value (colours
 * assigned by the slice, matching the legend) and draws them as `mark`.
 * Compose it with ordinary layers in the same `Chart`:
 *
 * ```tsx
 * <Chart layers={[Chart.Series(slice, { x: "month", value: "sessions" })]} slice={slice} />
 * ```
 */
function createSliceSeries(
    slice: SubtypeExprOrValue<SliceBindType>,
    options: ChartSliceSeriesOptions,
): SeriesLayer {
    const handle = localSliceHandle(slice);
    return {
        kind: "series",
        mark: options.mark ?? "line",
        data: handle.series(options.x, options.value),
        xScale: "band",
        orientation: "vertical",
        style: {},
    };
}

// ============================================================================
// Format builders
// ============================================================================

const format = {
    /** Plain number tick formatting. */
    number: (): ExprType<ChartTickFormatType> => East.value(variant("number", null), ChartTickFormatType),
    /** Currency tick formatting. */
    currency: (opts?: { code?: SubtypeExprOrValue<StringType>; compact?: SubtypeExprOrValue<BooleanType> }): ExprType<ChartTickFormatType> =>
        East.value(variant("currency", { code: opts?.code ?? "USD", compact: opts?.compact ?? false }), ChartTickFormatType),
    /** Percentage tick formatting. */
    percent: (): ExprType<ChartTickFormatType> => East.value(variant("percent", null), ChartTickFormatType),
    /** Compact magnitude tick formatting (e.g. `1.2k`). */
    compact: (): ExprType<ChartTickFormatType> => East.value(variant("compact", null), ChartTickFormatType),
    /** Date tick formatting with a pattern (e.g. `"MMM YYYY"`). */
    date: (pattern: SubtypeExprOrValue<StringType>): ExprType<ChartTickFormatType> => East.value(variant("date", pattern), ChartTickFormatType),
    /** Time tick formatting with a pattern. */
    time: (pattern: SubtypeExprOrValue<StringType>): ExprType<ChartTickFormatType> => East.value(variant("time", pattern), ChartTickFormatType),
    /** Datetime tick formatting with a pattern. */
    datetime: (pattern: SubtypeExprOrValue<StringType>): ExprType<ChartTickFormatType> => East.value(variant("datetime", pattern), ChartTickFormatType),
} as const;

// ============================================================================
// Namespace
// ============================================================================

/** `Chart` — declarative chart authoring (see the module overview). */
export const Chart = {
    /** Assembles layers into a chart value (the `VisxChart` arm). */
    Root: createChartRoot,
    /** Line-mark layer over a cartesian-mark encoding. */
    Line: <Row extends EastType>(rows: ChartRows<Row>, encoding: MarkEncoding<Row>, style?: MarkStyle): SeriesLayer => createMark("line", rows, encoding, style),
    /** Vertical column layer over a cartesian-mark encoding (categorical /
     *  continuous x, numeric y) — the vertical counterpart of {@link Chart.Bar}.
     *  Formerly named `Chart.Bar` (#249). */
    Column: <Row extends EastType>(rows: ChartRows<Row>, encoding: MarkEncoding<Row>, style?: MarkStyle): SeriesLayer => createMark("bar", rows, encoding, style),
    /** Horizontal bar layer (#249) — numeric `x` measure, categorical `y`
     *  banded top-to-bottom (see {@link BarEncoding}); flips the whole frame
     *  horizontal. For vertical columns use {@link Chart.Column}. */
    Bar: <Row extends EastType>(rows: ChartRows<Row>, encoding: BarEncoding<Row>, style?: MarkStyle): SeriesLayer => createBar(rows, encoding, style),
    /** Area-mark layer over a cartesian-mark encoding. */
    Area: <Row extends EastType>(rows: ChartRows<Row>, encoding: MarkEncoding<Row>, style?: MarkStyle): SeriesLayer => createMark("area", rows, encoding, style),
    /** Scatter-mark layer; the encoding may add a per-point `size` for bubbles. */
    Scatter: <Row extends EastType>(rows: ChartRows<Row>, encoding: ScatterEncoding<Row>, style?: ScatterStyle): SeriesLayer => createScatter(rows, encoding, style),
    /** Band (area-range) layer over a `{ x, low, high }` encoding. */
    Band: <Row extends EastType>(rows: ChartRows<Row>, encoding: BandEncoding<Row>, style?: MarkStyle): BandLayer => createBand(rows, encoding, style),
    /**
     * Pie layer — shares of one total, a slice per row, drawn as a chart of its own.
     *
     * @remarks
     * The slices are drawn largest first from twelve o'clock: the first `top`
     * (4 by default), then one Other slice for the rest, in `--ink-5`, with a
     * 1.5 px gap of the surface between slices. Slices carry no labels: the
     * legend carries each slice's value and share, and a `note` under its
     * rows — or, as `legend` says, each slice's name alone (`"names"`) or
     * nothing (`"hidden"`), a slice then saying its name, value and share
     * where the pointer rests. A donut is a 26 px ring with the total in its
     * centre, over its `caption`. Colours follow the chart rules' series
     * order by rank — `--brand-d`, then teal, purple, blue, orange — unless
     * `colors` names a slice's. `total` is the whole the slices are shares
     * of when they are not all of it; Other holds what is past their sum.
     * A pie takes no other layer, and no axis options.
     *
     * @example
     * ```tsx
     * <Chart layers={[Chart.Pie(regions, { label: r => r.region, value: r => r.revenue }, { donut: true })]} height={220} />
     * ```
     */
    Pie: <Row extends EastType>(rows: ChartRows<Row>, encoding: PieEncoding<Row>, style?: PieStyle): PieLayer => createPie(rows, encoding, style),
    /** Slice-parameterized layer — one coloured series per active-breakdown value (see {@link createSliceSeries}). */
    Series: createSliceSeries,
    /** Reference-line annotation layer: a rule across the plot in `--ink-3`, its `label` inside the plot at its start, over it. */
    refLine: createRefLine,
    /** Reference-band annotation layer. */
    refBand: createRefBand,
    /** Reference-dot annotation layer. */
    refDot: createRefDot,
    /** Axis tick-format builders. */
    format,
    /**
     * The low-level visx-primitive escape hatch (`Chart.Spec.{frame,series,…}`
     * + `Chart.Spec.Types.*`); the high-level builders compile down to it.
     */
    Spec: ChartSpec,
} as const;
