/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A combo chart's series pill menu (#1873): {@link ValueMenu} for its measure
 * and value settings, with the series' own controls before and after its form:
 *
 * - **Draw as**: iconic segment strip of the six marks (`line`, `line_points`,
 *   `points`, `area`, `column`, `band`) with a hint naming the chosen mark.
 * - **High** (bands only): number-field picker setting the band's upper value
 *   via e3-ui's `bandHighValue`.
 * - **Axis**: Left or Right.
 * - **In legend**: switch.
 * - **Style**: `FieldForm` over `StudioSeriesStyleFormType` filtered to the
 *   fields the chosen mark reads (`seriesStyleFields`), with a swatch strip
 *   for Colour (`Auto` + the five series tokens + any seeded custom colour)
 *   and `editedSeriesStyle` enforcing bounds.
 * - **Split by**: text-field picker (or None) via `withSeriesSplit`, and when
 *   split, a per-value style picker drawing its choices from closed-set cases
 *   in the row type or lazily from the source summary's top values, plus any
 *   already-styled values, editing with "As the series" first (`withSplitValueStyle`).
 *
 * Every edit hands the updated series whole to its well, which writes the
 * visual's view as one gesture of the canvas.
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
    bandHighValue, editedSeriesStyle, pillFields, seriesStyleFields, seriesStyleForm, withSeriesSplit, withSplitValueStyle,
    type StudioColorChoice, type StudioSeries, type StudioSeriesMarkLiteral, type StudioSeriesSplitType, type StudioSeriesStyle,
} from "@elaraai/e3-ui/internal";
import { FieldForm } from "@elaraai/east-ui-components";
import { useSlotStyles, type ChooserSection } from "@elaraai/east-ui-components/internal";

import { useQueryCall, useQuerySummaries } from "../query/hooks.js";
import { summaryAt, summaryHashes, type Summary } from "../query/model/summaries.js";
import { optionPayload } from "../query/steps/shape.js";
import { useVisualRoot } from "../query/visual/answers.js";
import { fieldOf, fieldType, isCaseNames } from "../query/visual/print-jq.js";
import { printSourceOf } from "../query/visual/source.js";
import { useStudioMessages } from "./messages.js";
import { PickBox } from "./pick-box.js";
import { ValueMenu, type PillValue } from "./pill-menus.js";
import { SegStrip, Tip, segControls, type SegOption } from "./seg.js";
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

/** Props of {@link SeriesMenu}. */
export interface SeriesMenuProps {
    /** The combo series. */
    readonly series: PillSeries;
    /** The source its fields are of. */
    readonly source: VisualSource;
    /** Told the series as an edit leaves it. */
    readonly onChange: (series: PillSeries) => void;
}

/**
 * A combo chart's series pill menu — see the module docs.
 *
 * @param props - The series, its source, and where an edit goes
 * @returns The menu's body
 */
export function SeriesMenu({ series, source, onChange }: SeriesMenuProps) {
    const styles = useSlotStyles("studioInspector");
    const m = useStudioMessages();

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

    const before = (
        <>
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
        </>
    );

    const after = (
        <>
            <Box css={styles.menuRule} role="separator" />
            <Box css={styles.fld} data-series-section="style" role="group" aria-label={m.seriesStyle()}>
                <Box as="span" css={styles.lbl}>{m.seriesStyle()}</Box>
                <StyleForm mark={series.mark.type} style={series.style} inherited={false}
                    onChange={(style) => onChange({ ...series, style })} />
            </Box>
            <Box css={styles.menuRule} role="separator" />
            <Box css={styles.fld} data-series-field="split" role="group" aria-label={m.seriesSplitBy()}>
                <Box as="span" css={styles.fldLabel} aria-hidden>{m.seriesSplitBy()}</Box>
                <PickBox label={m.seriesSplitBy()} said={splitField === undefined ? m.seriesSplitNone() : fieldLabel(source, splitField)}
                    sections={splitSections} placeholder={m.findField()} data={{ "data-series-split": splitField ?? "" }}
                    onChoose={(key) => onChange(withSeriesSplit(series, stringEqual(key, SPLIT_NONE) ? undefined : key))} />
            </Box>
            {series.split.type === "some" && (
                <SplitValueStyles key={series.split.value.field} series={series} split={series.split.value} source={source} onChange={onChange} />
            )}
        </>
    );

    return (
        <ValueMenu value={series.value} source={source} before={before} after={after}
            onChange={(value: PillValue) => onChange({
                ...series,
                value,
                ...(series.high.type === "some" && highField !== undefined ? { high: some(bandHighValue(value, highField)) } : {}),
            })} />
    );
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

/** Per-value style picker and inherited style form for a split series. */
function SplitValueStyles({ series, split, source, onChange }: {
    series: PillSeries;
    split: SeriesSplit;
    source: VisualSource;
    onChange: (series: PillSeries) => void;
}) {
    const styles = useSlotStyles("studioInspector");
    const m = useStudioMessages();
    const [picked, setPicked] = useState<string | undefined>(undefined);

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

    const sections = useMemo((): ChooserSection[] => {
        const styledKeys = [...split.styles.keys()].sort(stringCompare);
        const styledSet = new SortedSet(styledKeys, stringCompare);
        const candidates = (closedCases ?? summaryValues).filter((value) => !styledSet.has(value));
        return [
            {
                label: m.seriesSplitStyled(),
                options: styledKeys.map((key) => ({
                    key, label: key, state: picked !== undefined && stringEqual(picked, key) ? "current" as const : "enabled" as const,
                })),
            },
            {
                label: m.seriesSplitValues(),
                options: candidates.map((key) => ({
                    key, label: key, state: picked !== undefined && stringEqual(picked, key) ? "current" as const : "enabled" as const,
                })),
            },
        ].filter((section) => section.options.length > 0);
    }, [split.styles, closedCases, summaryValues, picked, m]);

    const pickedStyle = picked === undefined ? undefined : split.styles.get(picked) ?? EMPTY_SERIES_STYLE;

    return (
        <Box css={styles.fld} data-series-field="split-style" role="group" aria-label={m.seriesSplitValueStyle()}>
            <Box as="span" css={styles.fldLabel} aria-hidden>{m.seriesSplitValueStyle()}</Box>
            <PickBox label={m.seriesSplitValueStyle()} said={picked ?? m.seriesSplitPickValue()}
                sections={sections} placeholder={m.seriesSplitFindValue()} data={{ "data-series-split-value": picked ?? "" }}
                onChoose={(key) => setPicked(key)} />
            {sections.length === 0 && (
                <Box as="span" css={styles.fldHint} data-series-split-empty="">{m.seriesSplitNoValues()}</Box>
            )}
            {picked !== undefined && pickedStyle !== undefined && (
                <StyleForm key={picked} mark={series.mark.type} style={pickedStyle} inherited
                    onChange={(nextStyle) => onChange({ ...series, split: some(withSplitValueStyle(split, picked, nextStyle)) })} />
            )}
        </Box>
    );
}
