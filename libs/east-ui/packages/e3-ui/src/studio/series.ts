/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A combo chart's series, as its menu edits it (#1873): which style fields
 * each mark reads ({@link seriesStyleFields}), the form choices a series'
 * style and a split value's own style edit ({@link seriesStyleForm},
 * {@link editedSeriesStyle}), a band's high value from its low and a picked
 * field ({@link bandHighValue}), and updating a series' split and per-value
 * styles ({@link withSeriesSplit}, {@link withSplitValueStyle}).
 *
 * Plain TypeScript over decoded values, through which the inspector's renderer
 * edits — the sibling of `format.ts`.
 *
 * @packageDocumentation
 */

import {
    FloatType, NullType, OptionType, SortedMap, StringType, StructType, VariantType, compareFor, equalFor, isVariant, none, some, variant,
    type ValueTypeOf, type option,
} from "@elaraai/east";
import {
    StudioSeriesStyleType,
    type StudioSeries, type StudioSeriesMarkLiteral, type StudioSeriesSplitType, type StudioSeriesStyle, type StudioValue,
} from "./content.js";
import { isOf } from "./kind.js";

const compareStyleKeys = compareFor(StringType);
const sameSeriesStyle = equalFor(StudioSeriesStyleType);

/** The five chart-rules series colour tokens offered as swatches in the series menu. */
export const SERIES_COLOR_TOKENS = ["series.1", "series.2", "series.3", "series.4", "series.5"] as const;

/** A series style with every field unset (`none`): the mark's own look, or a split value inheriting its series. */
export const EMPTY_SERIES_STYLE: StudioSeriesStyle = {
    color: none, opacity: none, width: none, dash: none, curve: none, size: none, fill: none,
};

/** One field of {@link StudioSeriesStyle}. */
export type StudioStyleField = keyof StudioSeriesStyle;

/**
 * The style fields a mark reads, in the order the series menu offers them.
 *
 * @param mark - The series' mark
 * @returns The fields that mark draws
 */
export function seriesStyleFields(mark: StudioSeriesMarkLiteral): readonly StudioStyleField[] {
    switch (mark) {
        case "column": return ["color"];
        case "line": case "line_points": return ["color", "dash", "width", "curve", "opacity"];
        case "points": return ["color", "size", "opacity"];
        case "area": return ["color", "fill", "width", "curve", "opacity"];
        case "band": return ["color", "fill", "curve"];
    }
}

/**
 * Whether a style sets no field of its own — every field `none`.
 *
 * @param style - The style
 * @returns Whether every field is `none`
 */
export function isEmptySeriesStyle(style: StudioSeriesStyle): boolean {
    return sameSeriesStyle(style, EMPTY_SERIES_STYLE);
}

/**
 * A series' colour, as its menu's swatch strip offers it: automatic (or "As the
 * series" on a split value), one of the five chart-rules series tokens, or a
 * custom colour carried from a seed.
 */
export const StudioColorChoiceType = VariantType({
    auto: NullType,
    s1: NullType,
    s2: NullType,
    s3: NullType,
    s4: NullType,
    s5: NullType,
    custom: StringType,
});

/** Type representing a series' colour choice. */
export type StudioColorChoiceType = typeof StudioColorChoiceType;

/** A series' colour choice, decoded. */
export type StudioColorChoice = ValueTypeOf<StudioColorChoiceType>;

/**
 * A line's dash, as its menu offers it: `inherit` ("As the series", offered on
 * a split value only), solid, dashed or dotted.
 */
export const StudioDashChoiceType = VariantType({
    inherit: NullType,
    solid: NullType,
    dashed: NullType,
    dotted: NullType,
});

/** Type representing a line's dash choice. */
export type StudioDashChoiceType = typeof StudioDashChoiceType;

/** A line's dash choice, decoded. */
export type StudioDashChoice = ValueTypeOf<StudioDashChoiceType>;

/**
 * A curve's shape, as its menu offers it: `inherit` ("As the series", offered
 * on a split value only), smooth, straight, step before or step after.
 */
export const StudioCurveChoiceType = VariantType({
    inherit: NullType,
    smooth: NullType,
    straight: NullType,
    step_before: NullType,
    step_after: NullType,
});

/** Type representing a curve choice. */
export type StudioCurveChoiceType = typeof StudioCurveChoiceType;

/** A curve choice, decoded. */
export type StudioCurveChoice = ValueTypeOf<StudioCurveChoiceType>;

/**
 * A series' style as its menu's `FieldForm` edits it: colour, dash and curve
 * as choice variants, and numeric fields as optional floats (cleared = `none`).
 */
export const StudioSeriesStyleFormType = StructType({
    color: StudioColorChoiceType,
    dash: StudioDashChoiceType,
    width: OptionType(FloatType),
    curve: StudioCurveChoiceType,
    opacity: OptionType(FloatType),
    size: OptionType(FloatType),
    fill: OptionType(FloatType),
});

/** Type representing a series' style form struct. */
export type StudioSeriesStyleFormType = typeof StudioSeriesStyleFormType;

/** A series' style form value, decoded. */
export type StudioSeriesStyleForm = ValueTypeOf<StudioSeriesStyleFormType>;

/**
 * The swatch choice a stored colour is.
 *
 * @param color - The stored colour
 * @returns The colour choice
 */
export function colorChoice(color: option<string>): StudioColorChoice {
    if (color.type === "none") return variant("auto", null);
    switch (color.value) {
        case "series.1": return variant("s1", null);
        case "series.2": return variant("s2", null);
        case "series.3": return variant("s3", null);
        case "series.4": return variant("s4", null);
        case "series.5": return variant("s5", null);
        default: return variant("custom", color.value);
    }
}

/**
 * The colour a swatch choice stores.
 *
 * @param choice - The colour choice
 * @returns The stored colour (`none` for `auto`)
 */
export function choiceColor(choice: StudioColorChoice): option<string> {
    switch (choice.type) {
        case "auto": return none;
        case "s1": return some("series.1");
        case "s2": return some("series.2");
        case "s3": return some("series.3");
        case "s4": return some("series.4");
        case "s5": return some("series.5");
        case "custom": return some(choice.value);
    }
}

/**
 * The dash choice a stored dash is.
 *
 * @param dash - The stored dash
 * @param inherited - Whether this style is a split value's (where `none` means "As the series" rather than solid)
 * @returns The dash choice
 */
export function dashChoice(dash: StudioSeriesStyle["dash"], inherited = false): StudioDashChoice {
    if (dash.type === "none") return variant(inherited ? "inherit" : "solid", null);
    return variant(dash.value.type, null);
}

/**
 * The stored dash a dash choice writes.
 *
 * @param choice - The dash choice
 * @param inherited - Whether this style is a split value's (where `solid` explicitly overrides a series' dash)
 * @returns The stored dash
 */
export function choiceDash(choice: StudioDashChoice, inherited = false): StudioSeriesStyle["dash"] {
    switch (choice.type) {
        case "inherit": return none;
        case "solid": return inherited ? some(variant("solid", null)) : none;
        case "dashed": return some(variant("dashed", null));
        case "dotted": return some(variant("dotted", null));
    }
}

/**
 * The curve choice a stored east-ui curve is.
 *
 * @param curve - The stored curve
 * @param inherited - Whether this style is a split value's (where `none` means "As the series" rather than smooth)
 * @returns The curve choice
 */
export function curveChoice(curve: StudioSeriesStyle["curve"], inherited = false): StudioCurveChoice {
    if (curve.type === "none") return variant(inherited ? "inherit" : "smooth", null);
    switch (curve.value.type) {
        case "monotoneX": case "natural": return variant("smooth", null);
        case "linear": return variant("straight", null);
        case "stepBefore": return variant("step_before", null);
        case "stepAfter": case "step": return variant("step_after", null);
    }
}

/**
 * The stored east-ui curve a curve choice writes.
 *
 * @param choice - The curve choice
 * @param inherited - Whether this style is a split value's (where `smooth` explicitly stores `monotoneX` to override a series' curve)
 * @returns The stored curve
 */
export function choiceCurve(choice: StudioCurveChoice, inherited = false): StudioSeriesStyle["curve"] {
    switch (choice.type) {
        case "inherit": return none;
        case "smooth": return inherited ? some(variant("monotoneX", null)) : none;
        case "straight": return some(variant("linear", null));
        case "step_before": return some(variant("stepBefore", null));
        case "step_after": return some(variant("stepAfter", null));
    }
}

/**
 * A stored series style mapped into its menu's form struct ({@link StudioSeriesStyleFormType}).
 *
 * @param style - The stored style
 * @param inherited - Whether this style is a split value's (inheriting unset fields from its series)
 * @returns The form value
 */
export function seriesStyleForm(style: StudioSeriesStyle, inherited = false): StudioSeriesStyleForm {
    return {
        color: colorChoice(style.color),
        dash: dashChoice(style.dash, inherited),
        width: style.width,
        curve: curveChoice(style.curve, inherited),
        opacity: style.opacity,
        size: style.size,
        fill: style.fill,
    };
}

/** Bounds for numeric style fields, matching what the menu's number inputs accept. */
const STYLE_BOUNDS: Readonly<Record<"width" | "opacity" | "size" | "fill", readonly [min: number, max: number]>> = {
    width: [0.5, 12],
    opacity: [0, 1],
    size: [1, 24],
    fill: [0, 1],
};

/**
 * A series style with one form edit applied: a swatch, dash or curve picked,
 * or a numeric field set or cleared (`none`).
 *
 * @param style - The style as it stands
 * @param field - Which style field changed
 * @param next - The form's new value for that field
 * @param inherited - Whether this style is a split value's
 * @returns The updated style, or why the edit is refused (`value` for wrong type, `range` for out of bounds)
 */
export function editedSeriesStyle(
    style: StudioSeriesStyle, field: StudioStyleField, next: unknown, inherited = false,
): { readonly style: StudioSeriesStyle } | { readonly refused: "value" | "range" } {
    switch (field) {
        case "color": {
            if (!isVariant(next) || !isOf(next, StudioColorChoiceType)) return { refused: "value" };
            return { style: { ...style, color: choiceColor(next) } };
        }
        case "dash": {
            if (!isVariant(next) || !isOf(next, StudioDashChoiceType)) return { refused: "value" };
            return { style: { ...style, dash: choiceDash(next, inherited) } };
        }
        case "curve": {
            if (!isVariant(next) || !isOf(next, StudioCurveChoiceType)) return { refused: "value" };
            return { style: { ...style, curve: choiceCurve(next, inherited) } };
        }
        case "width": case "opacity": case "size": case "fill": {
            if (!isOf(next, OptionType(FloatType))) return { refused: "value" };
            if (next.type === "some") {
                const [min, max] = STYLE_BOUNDS[field];
                if (!Number.isFinite(next.value) || next.value < min || next.value > max) return { refused: "range" };
            }
            return { style: { ...style, [field]: next } };
        }
    }
}

/**
 * A band's high value built from its low value and a chosen field (#1873):
 * keeps the low's measure (`sum`, `mean`, `min`, `max`) on the chosen field —
 * falling back to `sum` for `count`, `distinct` or `ratio` — and inherits its
 * period, direction and format.
 *
 * @param low - The band's low value
 * @param field - The field chosen for the band's high
 * @returns The high value
 */
export function bandHighValue(low: StudioValue, field: string): StudioValue {
    const m = low.measure;
    const measure: StudioValue["measure"] = m.type === "sum" || m.type === "mean" || m.type === "min" || m.type === "max"
        ? variant(m.type, field)
        : variant("sum", field);
    return {
        measure,
        label: none,
        period: low.period,
        goal: none,
        better: low.better,
        format: low.format,
    };
}

/**
 * A series with its split field set or cleared: clears to `none` when `field`
 * is `undefined`, keeps existing per-value styles when unchanged, and starts
 * with an empty style map when switching to a new field.
 *
 * @param series - The series
 * @param field - The split field id, or `undefined` to unsplit
 * @returns The updated series
 */
export function withSeriesSplit(series: StudioSeries, field: string | undefined): StudioSeries {
    if (field === undefined) return series.split.type === "none" ? series : { ...series, split: none };
    if (series.split.type === "some" && series.split.value.field === field) return series;
    return { ...series, split: some({ field, styles: new SortedMap<string, StudioSeriesStyle>([], compareStyleKeys) }) };
}

/**
 * A split with one value's style updated: removes the value's entry when its
 * style is completely unset ({@link isEmptySeriesStyle}), without mutating the
 * existing map.
 *
 * @param split - The series' split
 * @param key - The split value's text key (or closed-set case name)
 * @param style - The value's style
 * @returns The updated split
 */
export function withSplitValueStyle(
    split: ValueTypeOf<StudioSeriesSplitType>, key: string, style: StudioSeriesStyle,
): ValueTypeOf<StudioSeriesSplitType> {
    const styles = new SortedMap<string, StudioSeriesStyle>(split.styles, compareStyleKeys);
    if (isEmptySeriesStyle(style)) styles.delete(key);
    else styles.set(key, style);
    return { ...split, styles };
}
