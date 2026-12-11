/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A combo chart's series settings (#1873), opened in place under its pill in
 * the pane (#1961), in this order:
 *
 * - **Aggregate**: the value's aggregates ({@link ValueAggregates}); Per
 *   another field swaps them for its chooser in place.
 * - **Draw as**: iconic segment strip of the six marks (`line`, `line_points`,
 *   `points`, `area`, `column`, `band`) with a hint naming the chosen mark.
 * - **High** (bands only): number-field picker setting the band's upper value
 *   via e3-ui's `bandHighValue`, kept in step as the aggregate changes.
 * - **Axis**: Left or Right.
 * - **In legend**: switch.
 * - **Split by**: text-field picker (or None) via `withSeriesSplit`; when
 *   split, its values are rows under it ({@link SplitValueRows}) — styled ones
 *   first, then the others its field's closed set or its source's summary
 *   holds, six of them, a Find a value picker offering the rest. A row says
 *   its value and its style (`predicted · dashed`); opened, its style form,
 *   "As the series" first (`withSplitValueStyle`). One row is open at a time.
 * - **Style**, a heading that folds ({@link Fold}): `FieldForm` over
 *   `StudioSeriesStyleFormType` filtered to the fields the chosen mark reads
 *   (`seriesStyleFields`), with a swatch strip for Colour (`Auto` + the five
 *   series tokens + any seeded custom colour) and `editedSeriesStyle`
 *   enforcing bounds. Closed, it says what is set ({@link styleWords}).
 * - **Goal and format**, a heading that folds: the value's period, goal,
 *   better, format and label ({@link ValueFields}); closed, what is set
 *   ({@link valueWords}).
 *
 * The headings are closed each time the settings open; an edit leaves them as
 * they are. Every edit hands the updated series whole to its well, which
 * writes the visual's view as one gesture of the canvas.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Box, chakra } from "@chakra-ui/react";
import {
    BooleanType, SortedSet, StringType, StructType, compareFor, equalFor, isValueOf, some, variant,
    type EastType, type ValueTypeOf,
} from "@elaraai/east";
import { Fields, type FieldSpecValue } from "@elaraai/east-ui/internal";
import {
    EMPTY_SERIES_STYLE, SERIES_COLOR_TOKENS, StudioSeriesStyleFormType,
    bandHighValue, colorChoice, curveChoice, dashChoice, editedSeriesStyle, formatChoice, pillFields, seriesStyleFields, seriesStyleForm, withSeriesSplit,
    withSplitValueStyle,
    type StudioColorChoice, type StudioSeries, type StudioSeriesMarkLiteral, type StudioSeriesSplitType, type StudioSeriesStyle,
} from "@elaraai/e3-ui/internal";
import { FieldForm, useFormatters, type Formatters } from "@elaraai/east-ui-components";
import { useSlotStyles, type ChooserSection } from "@elaraai/east-ui-components/internal";

import { useQueryCall, useQuerySummaries } from "../query/hooks.js";
import { summaryAt, summaryHashes, type Summary } from "../query/model/summaries.js";
import { optionPayload } from "../query/steps/shape.js";
import { useVisualRoot } from "../query/visual/answers.js";
import { fieldOf, fieldType, isCaseNames } from "../query/visual/print-jq.js";
import { printSourceOf } from "../query/visual/source.js";
import { useStudioMessages, type StudioMessages } from "./messages.js";
import { PickBox } from "./pick-box.js";
import { ValueAggregates, ValueFields, type PillValue } from "./pill-menus.js";
import { Fold, SegStrip, Tip, segControls, type SegOption } from "./seg.js";
import { fieldLabel, type VisualSource } from "./visual/values.js";

/** A combo chart's series, decoded. */
export type PillSeries = StudioSeries;
/** A series' split, decoded. */
type SeriesSplit = ValueTypeOf<StudioSeriesSplitType>;

const stringEqual = equalFor(StringType);
const stringCompare = compareFor(StringType);

/** Whether an East value is a Boolean — `isValueOf`, which TypeScript then narrows by. */
function isBoolean(value: unknown): value is boolean {
    return isValueOf(value, BooleanType);
}

/** The six marks offered in Draw as, in order, each with its Font Awesome solid icon. */
const MARKS: readonly { readonly key: StudioSeriesMarkLiteral; readonly icon: string }[] = [
    { key: "line", icon: "chart-line" },
    { key: "line_points", icon: "bezier-curve" },
    { key: "points", icon: "braille" },
    { key: "area", icon: "chart-area" },
    { key: "column", icon: "chart-column" },
    { key: "band", icon: "layer-group" },
];

/** The five colour swatch variant cases, in order of `SERIES_COLOR_TOKENS`. */
const COLOR_CASES = ["s1", "s2", "s3", "s4", "s5"] as const;

/** A single-field struct for the In legend switch, drawn through `FieldForm`. */
const LegendFormType = StructType({ legend: BooleanType });

/** Sentinel key for choosing no split field in Split by. */
const SPLIT_NONE = "\u0000none";

/** Props of {@link SeriesSettings}. */
export interface SeriesSettingsProps {
    /** The combo series. */
    readonly series: PillSeries;
    /** The source its fields are of. */
    readonly source: VisualSource;
    /** Told the series as an edit leaves it. */
    readonly onChange: (series: PillSeries) => void;
}

/**
 * A combo series' settings — see the module docs. Its host draws the area
 * they stand in, under the series' pill.
 *
 * @param props - The series, its source, and where an edit goes
 * @returns The settings
 */
export function SeriesSettings({ series, source, onChange }: SeriesSettingsProps) {
    const styles = useSlotStyles("studioInspector");
    const m = useStudioMessages();
    const f = useFormatters();
    // Asking for the field a ratio is per; the two headings, closed as the settings open.
    const [asking, setAsking] = useState(false);
    const [styleOpen, setStyleOpen] = useState(false);
    const [valueOpen, setValueOpen] = useState(false);

    const markOptions = useMemo((): SegOption[] => MARKS.map((entry) => ({
        key: entry.key, label: m.seriesMark({ mark: entry.key }), icon: entry.icon,
    })), [m]);

    const axisOptions = useMemo((): SegOption[] => [
        { key: "left", label: m.axisSide({ right: false }) },
        { key: "right", label: m.axisSide({ right: true }) },
    ], [m]);

    const legendSpecs = useMemo(
        () => Fields.specs(LegendFormType).map((spec) => ({ ...spec, label: m.seriesInLegend() })),
        [m],
    );
    const legendValue = useMemo(() => ({ legend: series.legend }), [series.legend]);
    const onLegend = useCallback((_path: readonly string[], next: unknown) => {
        if (!isBoolean(next)) return m.cannotSet({ label: m.seriesInLegend() });
        onChange({ ...series, legend: next });
        return undefined;
    }, [series, onChange, m]);

    // A band's upper value field: number fields from the source.
    const highField = series.high.type === "some" ? pillFields(variant("value", series.high.value))[0] : undefined;
    const highSections = useMemo((): ChooserSection[] => [{
        label: m.fieldGroup({ numbers: true }),
        options: source.fields.filter((f) => f.kind.type === "number").map((f) => ({
            key: f.id, label: f.label, state: highField !== undefined && stringEqual(highField, f.id) ? "current" as const : "enabled" as const,
        })),
    }].filter((section) => section.options.length > 0), [source.fields, highField, m]);

    // Split by: None, then text fields (including closed-set variants, whose kind is text).
    const splitField = series.split.type === "some" ? series.split.value.field : undefined;
    const splitSections = useMemo((): ChooserSection[] => [
        {
            label: m.seriesSplitBy(),
            options: [{ key: SPLIT_NONE, label: m.seriesSplitNone(), state: splitField === undefined ? "current" as const : "enabled" as const }],
        },
        {
            label: m.fieldGroup({ numbers: false }),
            options: source.fields.filter((f) => f.kind.type === "text").map((f) => ({
                key: f.id, label: f.label, state: splitField !== undefined && stringEqual(splitField, f.id) ? "current" as const : "enabled" as const,
            })),
        },
    ].filter((section) => section.options.length > 0), [source.fields, splitField, m]);

    // The value changed: a band's High keeps its field, at the value's aggregate.
    const onValue = (value: PillValue) => onChange({
        ...series,
        value,
        ...(series.high.type === "some" && highField !== undefined ? { high: some(bandHighValue(value, highField)) } : {}),
    });

    return (
        <>
            <ValueAggregates value={series.value} source={source} asking={asking} onAsking={setAsking} onChange={onValue} />
            <Box css={styles.menuRule} role="separator" />
            <Box css={styles.menuForm}>
                <Box css={styles.fld} data-series-field="mark" role="group" aria-label={m.seriesDrawAs()}>
                    <Box as="span" css={styles.fldLabel} aria-hidden>{m.seriesDrawAs()}</Box>
                    <SegStrip label={m.seriesDrawAs()} name="mark" options={markOptions} current={series.mark.type} onPick={(key) => {
                        const picked = MARKS.find((entry) => stringEqual(entry.key, key));
                        if (picked !== undefined) onChange({ ...series, mark: variant(picked.key, null) });
                    }} />
                    <Box as="span" css={styles.fldHint} data-series-mark-hint="">{m.seriesMarkHint({ mark: series.mark.type })}</Box>
                </Box>
                {series.mark.type === "band" && (
                    <Box css={styles.fld} data-series-field="high" role="group" aria-label={m.seriesHigh()}>
                        <Box as="span" css={styles.fldLabel} aria-hidden>{m.seriesHigh()}</Box>
                        <PickBox label={m.seriesHigh()} said={highField === undefined ? m.seriesHighPick() : fieldLabel(source, highField)}
                            sections={highSections} placeholder={m.findField()} data={{ "data-series-high": highField ?? "" }}
                            onChoose={(id) => onChange({ ...series, high: some(bandHighValue(series.value, id)) })} />
                        {series.high.type === "none" && <Box as="span" css={styles.fldHint} data-series-high-hint="">{m.seriesHighHint()}</Box>}
                    </Box>
                )}
                <Box css={styles.fld} data-series-field="axis" role="group" aria-label={m.axis()}>
                    <Box as="span" css={styles.fldLabel} aria-hidden>{m.axis()}</Box>
                    <SegStrip label={m.axis()} name="axis" options={axisOptions} current={series.right ? "right" : "left"}
                        onPick={(key) => onChange({ ...series, right: stringEqual(key, "right") })} />
                </Box>
                <Box data-series-field="legend">
                    <FieldForm specs={legendSpecs} value={legendValue} renderControl={segControls(legendValue)} onChange={onLegend} />
                </Box>
                <Box css={styles.fld} data-series-field="split" role="group" aria-label={m.seriesSplitBy()}>
                    <Box as="span" css={styles.fldLabel} aria-hidden>{m.seriesSplitBy()}</Box>
                    <PickBox label={m.seriesSplitBy()} said={splitField === undefined ? m.seriesSplitNone() : fieldLabel(source, splitField)}
                        sections={splitSections} placeholder={m.findField()} data={{ "data-series-split": splitField ?? "" }}
                        onChoose={(key) => onChange(withSeriesSplit(series, stringEqual(key, SPLIT_NONE) ? undefined : key))} />
                </Box>
                {series.split.type === "some" && (
                    <SplitValueRows key={series.split.value.field} series={series} split={series.split.value} source={source} onChange={onChange} />
                )}
            </Box>
            <Box css={styles.menuRule} role="separator" />
            <Fold label={m.seriesStyle()} said={styleWords(series.style, series.mark.type, false, m, f)} open={styleOpen} onOpen={setStyleOpen}
                data-series-section="style">
                <StyleForm mark={series.mark.type} style={series.style} inherited={false} onChange={(style) => onChange({ ...series, style })} />
            </Fold>
            <Fold label={m.seriesGoalFormat()} said={valueWords(series.value, m, f)} open={valueOpen} onOpen={setValueOpen} data-series-section="value">
                <ValueFields value={series.value} source={source} onChange={onValue} />
            </Fold>
        </>
    );
}

/**
 * What a closed Style heading says (#1961): each field the mark reads that a
 * style sets, in the mark's order, mid-sentence — `series 3` or a custom
 * colour's text, `dashed` (a series' solid unsaid, a split value's said, as
 * it overrides its series'), `2 px`, `step before` (a series' smooth unsaid),
 * `opacity 0.75`, `size 6`, `fill 0.3`. A style that sets none says nothing.
 *
 * @param style - The style
 * @param mark - The series' mark: the fields it reads
 * @param inherited - Whether it is a split value's, which inherits what it does not set
 * @param m - The Studio's words
 * @param f - The locale's formatters
 * @returns The words, in order
 */
export function styleWords(style: StudioSeriesStyle, mark: StudioSeriesMarkLiteral, inherited: boolean, m: StudioMessages, f: Formatters): string[] {
    return seriesStyleFields(mark).flatMap((field): string[] => {
        switch (field) {
            case "color": {
                if (style.color.type === "none") return [];
                const choice = colorChoice(style.color);
                if (choice.type === "custom") return [choice.value];
                const index = COLOR_CASES.findIndex((key) => stringEqual(key, choice.type));
                return index < 0 ? [] : [m.styleSwatch({ index: index + 1 })];
            }
            case "dash": {
                const choice = dashChoice(style.dash, inherited);
                if (choice.type === "inherit" || (choice.type === "solid" && (!inherited || style.dash.type === "none"))) return [];
                return [m.styleDash({ dash: choice.type })];
            }
            case "width": return style.width.type === "some" ? [m.px({ px: f.number(style.width.value) })] : [];
            case "curve": {
                if (style.curve.type === "none") return [];
                const choice = curveChoice(style.curve, inherited);
                if (choice.type === "inherit" || (choice.type === "smooth" && !inherited)) return [];
                return [m.styleCurve({ curve: choice.type })];
            }
            case "opacity": return style.opacity.type === "some" ? [m.styleOpacity({ value: f.number(style.opacity.value) })] : [];
            case "size": return style.size.type === "some" ? [m.styleSize({ value: f.number(style.size.value) })] : [];
            case "fill": return style.fill.type === "some" ? [m.styleFill({ value: f.number(style.fill.value) })] : [];
        }
    });
}

/**
 * What a closed Goal and format heading says (#1961): each of a value's
 * fields set otherwise than a value starts, mid-sentence — `goal 450k`,
 * `previous` or `year ago`, `lower is better`, `number`, `percent` or `money`,
 * `label Units`.
 *
 * @param value - The value
 * @param m - The Studio's words
 * @param f - The locale's formatters
 * @returns The words, in order
 */
export function valueWords(value: PillValue, m: StudioMessages, f: Formatters): string[] {
    const format = formatChoice(value.format);
    return [
        ...(value.goal.type === "some" ? [m.pillGoal({ goal: f.compact(value.goal.value) })] : []),
        ...(value.period.type === "current" ? [] : [m.pillPeriod({ period: value.period.type })]),
        ...(value.better.type === "lower" ? [m.lowerBetter()] : []),
        ...(format.type === "auto" ? [] : [m.pillFormat({ format: format.type })]),
        ...(value.label.type === "some" ? [m.pillLabel({ label: value.label.value })] : []),
    ];
}

/** Props of {@link StyleForm}. */
interface StyleFormProps {
    readonly mark: StudioSeriesMarkLiteral;
    readonly style: StudioSeriesStyle;
    readonly inherited: boolean;
    readonly onChange: (style: StudioSeriesStyle) => void;
}

/**
 * A style form over {@link StudioSeriesStyleFormType}, filtered to the fields
 * `mark` reads: colour as a swatch strip, dash as segments on a series or a
 * select with "As the series" first on a split value, curve as a select, and
 * numeric fields as optional floats validated by `editedSeriesStyle`.
 */
function StyleForm({ mark, style, inherited, onChange }: StyleFormProps) {
    const m = useStudioMessages();
    const allowed = useMemo(() => seriesStyleFields(mark), [mark]);
    const form = useMemo(() => seriesStyleForm(style, inherited), [style, inherited]);

    const specs = useMemo(() => {
        const raw = Fields.specs(StudioSeriesStyleFormType, {
            color: Fields.select({ label: m.seriesColor() }),
            dash: Fields.select({
                label: m.seriesDash(),
                labels: {
                    inherit: m.seriesDashName({ dash: "inherit" }),
                    solid: m.seriesDashName({ dash: "solid" }),
                    dashed: m.seriesDashName({ dash: "dashed" }),
                    dotted: m.seriesDashName({ dash: "dotted" }),
                },
            }),
            width: Fields.number({ label: m.seriesWidth(), min: 0.5, max: 12, step: 0.5 }),
            curve: Fields.select({
                label: m.seriesCurve(),
                labels: {
                    inherit: m.seriesCurveName({ curve: "inherit" }),
                    smooth: m.seriesCurveName({ curve: "smooth" }),
                    straight: m.seriesCurveName({ curve: "straight" }),
                    step_before: m.seriesCurveName({ curve: "step_before" }),
                    step_after: m.seriesCurveName({ curve: "step_after" }),
                },
            }),
            opacity: Fields.number({ label: m.seriesOpacity(), min: 0, max: 1, step: 0.1 }),
            size: Fields.number({ label: m.seriesSize(), min: 1, max: 24, step: 1 }),
            fill: Fields.number({ label: m.seriesFill(), min: 0, max: 1, step: 0.05 }),
        });
        // Keep only the top-level fields this mark reads, in order, and drop "inherit" on a series' own style.
        return allowed.flatMap((field) => raw.filter((spec) => spec.path.length === 1 && stringEqual(spec.path[0] ?? "", field))).map((spec) => {
            const name = spec.path[0] ?? "";
            if (!inherited && (stringEqual(name, "dash") || stringEqual(name, "curve")) && spec.editor.type === "select") {
                return { ...spec, editor: variant("select", spec.editor.value.filter((option) => !stringEqual(option.case, "inherit"))) };
            }
            return spec;
        });
    }, [allowed, inherited, m]);

    const renderControl = useCallback((spec: FieldSpecValue, change: (value: unknown) => void) => {
        if (spec.path.length === 1 && stringEqual(spec.path[0] ?? "", "color")) {
            return <ColorSwatches choice={form.color} inherited={inherited} onPick={change} />;
        }
        return segControls(form)(spec, change);
    }, [form, inherited]);

    const onForm = useCallback((path: readonly string[], next: unknown) => {
        const name = path[0] === undefined ? undefined : allowed.find((field) => stringEqual(field, path[0]!));
        if (name === undefined) return undefined;
        const result = editedSeriesStyle(style, name, next, inherited);
        if ("refused" in result) {
            if (result.refused === "range" && (name === "width" || name === "opacity" || name === "size" || name === "fill")) {
                return m.seriesRangeRefused({ field: name });
            }
            return m.cannotSet({ label: name });
        }
        onChange(result.style);
        return undefined;
    }, [allowed, style, inherited, onChange, m]);

    return (
        <Box data-series-style-form={inherited ? "value" : "series"}>
            <FieldForm specs={specs} value={form} renderControl={renderControl} onChange={onForm} />
        </Box>
    );
}

/** Colour swatch strip: Auto / As the series, the five series tokens, and any seeded custom colour. */
function ColorSwatches({ choice, inherited, onPick }: { choice: StudioColorChoice; inherited: boolean; onPick: (choice: StudioColorChoice) => void }) {
    const styles = useSlotStyles("studioInspector");
    const m = useStudioMessages();
    const autoOn = choice.type === "auto";
    return (
        <Box css={styles.swatches} role="group" aria-label={m.seriesColor()} data-series-swatches="">
            <chakra.button type="button" css={styles.swatch} data-swatch="auto" data-state={autoOn ? "on" : "off"} aria-pressed={autoOn}
                onClick={() => { if (!autoOn) onPick(variant("auto", null)); }}>
                {m.seriesColorAuto({ inherited })}
            </chakra.button>
            {SERIES_COLOR_TOKENS.map((token, i) => {
                const key = COLOR_CASES[i]!;
                const on = stringEqual(choice.type, key);
                const label = m.seriesColorSwatch({ index: i + 1 });
                return (
                    <Tip key={token} tip={label}>
                        <chakra.button type="button" css={styles.swatch} data-swatch={token} data-state={on ? "on" : "off"}
                            aria-pressed={on} aria-label={label}
                            onClick={() => { if (!on) onPick(variant(key, null)); }}>
                            <Box as="span" css={styles.swatchDot} data-token={token} />
                        </chakra.button>
                    </Tip>
                );
            })}
            {choice.type === "custom" && (
                <chakra.button type="button" css={styles.swatch} data-swatch="custom" data-state="on" aria-pressed={true}>
                    <Box as="span" css={styles.swatchDot} data-token="custom" />
                    {m.seriesColorCustom({ color: choice.value })}
                </chakra.button>
            )}
        </Box>
    );
}

/** How many values a split series lists unstyled before Find a value offers the rest (#1961). */
const UNSTYLED_ROWS = 6;

/**
 * A split series' values, as rows under Split by (#1961): the styled ones
 * first, then the others its field's closed set or its source's summary holds
 * — six of them, Find a value offering the rest and opening the one picked.
 * A row says its value and, styled, its style (`predicted · dashed`); opened,
 * its style form under it, "As the series" first. One row is open at a time.
 */
function SplitValueRows({ series, split, source, onChange }: {
    series: PillSeries;
    split: SeriesSplit;
    source: VisualSource;
    onChange: (series: PillSeries) => void;
}) {
    const styles = useSlotStyles("studioInspector");
    const m = useStudioMessages();
    const f = useFormatters();
    // The open row, and a value Find a value picked past the six, listed after them.
    const [open, setOpen] = useState<string | undefined>(undefined);
    const [found, setFound] = useState<string | undefined>(undefined);

    // Closed-set variant cases come straight from the row type without querying data.
    const closedCases = useMemo(() => {
        const read = printSourceOf(source);
        const type = read === undefined ? undefined : fieldType(read.row, split.field);
        if (type === undefined || !isCaseNames(type)) return undefined;
        const inner = optionPayload(type) ?? type;
        return inner.type === "Variant" ? Object.keys(inner.cases as Record<string, EastType>) : undefined;
    }, [source, split.field]);

    // Any other text field lazily reads top values from the source's summary.
    const root = useVisualRoot();
    const call = useQueryCall();
    const { cache, hashes } = useQuerySummaries(root ?? "", call);
    const request = useMemo(
        () => (closedCases !== undefined || root === undefined ? undefined : summaryAt({ source: source.binding.name, steps: [] }, 0, root.type)),
        [closedCases, root, source.binding.name],
    );
    const [fetched, setFetched] = useState<{ readonly request: typeof request; readonly summary: Summary } | undefined>(undefined);
    const cached = request === undefined ? undefined : cache.get(request, summaryHashes(request, hashes));
    const summary = cached ?? (fetched !== undefined && Object.is(fetched.request, request) ? fetched.summary : undefined);
    useEffect(() => {
        if (request === undefined || cached !== undefined) return undefined;
        const controller = new AbortController();
        void cache.ensure(request, summaryHashes(request, hashes), controller.signal).then(
            (result) => {
                if (!controller.signal.aborted && result !== undefined) setFetched({ request, summary: result });
            },
            () => {},
        );
        return () => controller.abort();
    }, [request, cached, cache, hashes]);

    const summaryValues = useMemo(() => {
        if (summary === undefined) return [];
        const leaf = summary.leaves.get(fieldOf(split.field)) ?? summary.leaves.get(`.${split.field}`);
        return leaf !== undefined && leaf.values.type === "some" ? leaf.values.value.map((entry) => entry.value) : [];
    }, [summary, split.field]);

    const styledKeys = useMemo(() => [...split.styles.keys()].sort(stringCompare), [split.styles]);
    const rows = useMemo(() => {
        const styled = new SortedSet(styledKeys, stringCompare);
        const others = (closedCases ?? summaryValues).filter((value) => !styled.has(value));
        const listed = others.slice(0, UNSTYLED_ROWS);
        const picked = found !== undefined && !styled.has(found) && !listed.some((value) => stringEqual(value, found)) ? [found] : [];
        const rest = others.slice(UNSTYLED_ROWS).filter((value) => found === undefined || !stringEqual(value, found));
        return { shown: [...styledKeys, ...listed, ...picked], rest };
    }, [styledKeys, closedCases, summaryValues, found]);
    const sections = useMemo((): ChooserSection[] => [{
        label: m.seriesSplitValues(),
        options: rows.rest.map((key) => ({ key, label: key, state: "enabled" as const })),
    }], [rows.rest, m]);

    return (
        <Box css={styles.form} data-series-field="split-values" role="group" aria-label={m.seriesSplitValues()}>
            {rows.shown.map((value) => {
                const style = split.styles.get(value) ?? EMPTY_SERIES_STYLE;
                const on = open !== undefined && stringEqual(open, value);
                return (
                    <Fold key={value} row label={value} said={styleWords(style, series.mark.type, true, m, f)} open={on}
                        onOpen={(next) => setOpen(next ? value : undefined)} data-series-split-row={value}>
                        <StyleForm mark={series.mark.type} style={style} inherited
                            onChange={(nextStyle) => onChange({ ...series, split: some(withSplitValueStyle(split, value, nextStyle)) })} />
                    </Fold>
                );
            })}
            {rows.rest.length > 0 && (
                <PickBox label={m.seriesSplitFindValue()} said={m.seriesSplitFindValue()} sections={sections} placeholder={m.seriesSplitFindValue()}
                    data={{ "data-series-split-more": "" }} onChoose={(key) => { setFound(key); setOpen(key); }} />
            )}
            {rows.shown.length === 0 && (
                <Box as="span" css={styles.fldHint} data-series-split-empty="">{m.seriesSplitNoValues()}</Box>
            )}
        </Box>
    );
}
