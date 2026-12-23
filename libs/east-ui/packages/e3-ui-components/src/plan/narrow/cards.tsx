/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * One data row as a narrow card — the gutter identity as its head, the kind
 * plot as its body (split out of `narrow/index.tsx`, #815). The head of a row a
 * load wrote names its source beside its title, as the canvas row's does
 * (`rows/element-source.tsx`, east-workspace#2079). Its parts are
 * plain elements of their slots' classes, made once a theme (`useSlotClass`,
 * #1780), as a canvas row's are.
 *
 * @packageDocumentation
 */

import { memo, useMemo, type ComponentProps } from "react";
import { EastChakraComponent } from "@elaraai/east-ui-components";
import { LoadingRowBar, useSlotClass } from "@elaraai/east-ui-components/internal";
import { NowLine } from "../../shared/time/now-line.js";
import { usePlanDispatch, usePlanScale } from "../context.js";
import { PlanSourceTag, usePlanRowOrigin } from "../rows/element-source.js";
import { GridSeparators } from "../rows/RowShell.js";
import { KindPlot } from "../rows/KindPlot.js";
import { ChartCardLegend, ChartLeftTicks } from "../rows/ChartRow.js";
import { CHART_TALL_PX, chartLegend } from "../rows/chart-geometry.js";
import { PlanPartBoundary } from "../rows/PartBoundary.js";
import { RowDiagnostic } from "../rows/RowDiagnostic.js";
import { statusText } from "../a11y.js";
import { usePlanWords } from "../words.js";
import { pxOf, type PlanDerived, type PlanRowValue } from "../model.js";
import type { PlanDraftMark } from "../use-plan-editing.js";

type Styles = Record<string, Record<string, unknown>>;
type UIValue = ComponentProps<typeof EastChakraComponent>["value"];

/** §10: a drilled row expands to ~148pt in place, unless it declares a height. */
const NARROW_RENDER_PX = 148;

export interface NarrowRowCardProps {
    row: PlanRowValue;
    /** The card body's height — the row's kind height (Measures force a
     *  chart's expanded branch). */
    h: number;
    /** A chart row draws at expanded density. */
    chartExpanded: boolean;
    selected: boolean;
    /** Whether a second tap drills the row (it declares `expand` and the root
     *  can render it). */
    canDrill: boolean;
    /** The drilled row's developer render and gutter body — on the drilled
     *  card only. */
    drill: { body: UIValue; gutter: UIValue | null } | undefined;
    /** Whether the row nests children: a table parent's positions drawing their subtotals take no typed number. */
    hasChildren: boolean;
    styles: Styles;
    derived: PlanDerived;
    storageKey: string;
    /** Enrols the card in the list's viewport observer (a paged canvas, #812). */
    watch: ((el: HTMLElement | null) => (() => void) | undefined) | undefined;
    /** The row's draft mark (#880) — the canvas row's, where the draft was made. */
    draft: PlanDraftMark | undefined;
    /** Its cells are unread (#1398, #1438): one skeleton bar lies across the body under what it holds, as across the
     *  canvas's row's plot (#1764). */
    unread: boolean;
}

/**
 * Whether a card's facts are unchanged. The derivations are rebuilt whole on
 * every data change and every paged window landing, but a card reads only
 * its own row's entries from them — the ones `KindPlot` draws (bands, the
 * heat arm and the table series it draws, #824; a chart row's chart, which
 * the period's one fold makes as the card draws, #1798) and the diagnostic
 * that replaces it. So a
 * reveal that adds cards below, or a window landing elsewhere, re-renders none
 * of the cards already shown (#812): a tap costs the cards it adds.
 */
function sameCard(a: NarrowRowCardProps, b: NarrowRowCardProps): boolean {
    const keys = Object.keys(a) as (keyof NarrowRowCardProps)[];
    if (keys.length !== Object.keys(b).length) return false;
    for (const key of keys) {
        if (key !== "derived" && a[key] !== b[key]) return false;
    }
    // By identity: the canvas keeps an entry's object while its content holds.
    const k = a.row.key;
    return Object.is(a.derived.bands.get(k), b.derived.bands.get(k))
        && Object.is(a.derived.heatArms.get(k), b.derived.heatArms.get(k))
        && Object.is(a.derived.tableSeries.get(k), b.derived.tableSeries.get(k))
        // A chart row's chart is the period's fold of the chart its row declares: the same while the fold is.
        && (a.row.kind.type !== "chart" || Object.is(a.derived.chart, b.derived.chart))
        && Object.is(a.derived.diagnostics.get(k), b.derived.diagnostics.get(k));
}

/** One data row as a card: head = the gutter identity, body = the plot. */
export const NarrowRowCard = memo(function NarrowRowCard({
    row, h, chartExpanded, selected, canDrill, drill, hasChildren,
    styles, derived, storageKey, watch, draft, unread,
}: NarrowRowCardProps) {
    const scale = usePlanScale();
    const dispatch = usePlanDispatch();
    const words = usePlanWords();
    const slot = useSlotClass();
    const v = useMemo(() => ({ row, depth: 0, collapsed: false }), [row]);
    const isChart = row.kind.type === "chart";
    const declaredPx = row.expand.type === "some" && row.expand.value.height.type === "some"
        ? pxOf(row.expand.value.height.value)
        : undefined;
    const renderPx = declaredPx ?? NARROW_RENDER_PX;
    const gutter = row.gutter;
    const isId = gutter.id;
    const sub = gutter.sub.type === "some" ? gutter.sub.value : undefined;
    const value = gutter.value.type === "some" ? gutter.value.value : undefined;
    const statusTone = row.status.type === "some" ? row.status.value.type : undefined;
    // A row that cannot be placed shows its diagnostic in the card body
    // (#811) — no marks, and no value ticks for marks that are not there.
    const diagnostic = derived.diagnostics.get(row.key);
    // A chart taller than a row's own lines names its series under the card's lines (#1750), in place of its meta,
    // which stood in for them; a spark, as the canvas's row, names none. What its plot draws, folded as the card draws
    // (#1798) — a diagnostic card draws none, and folds none.
    const chart = row.kind.type !== "chart" ? undefined : diagnostic === undefined ? derived.chart(row.kind.value) : row.kind.value;
    const legend = useMemo(() => (chart === undefined ? undefined : chartLegend(chart)), [chart]);
    const drawsLegend = legend !== undefined && legend.entries.length > 0 && diagnostic === undefined && h >= CHART_TALL_PX;
    const meta = gutter.meta.type === "some" && !drawsLegend ? gutter.meta.value : undefined;
    const origin = usePlanRowOrigin(row);
    return (
        <div ref={watch} className={slot(styles.narrowCard)} data-plan-card={row.key}
            data-selected={selected ? "" : undefined}
            data-expanded={drill !== undefined ? "" : undefined}
            // A drafted row (#880) — the canvas row's marks.
            data-draft={draft !== undefined ? "" : undefined}
            data-incomplete={draft === "incomplete" ? "" : undefined}
            data-invalid={draft === "invalid" ? "" : undefined}
            // Tap selects; a second tap on a selected row that declares
            // `expand` drills it in place (and again returns) — §10.
            onClick={() => dispatch(selected && canDrill
                ? { t: "focus.expand", key: row.key }
                : { t: "row.select", key: row.key })}
        >
            <div className={slot(styles.narrowCardHead)}>
                <div className={slot(styles.narrowCardTitle)} data-id={isId ? "" : undefined}>{gutter.label}</div>
                {meta !== undefined && <span className={slot(styles.gutterMeta)}>{meta}</span>}
                <PlanSourceTag origin={origin} styles={styles} />
                <div className={slot(styles.narrowCardEnd)}>
                    {value !== undefined && <span className={slot(styles.gutterValue)}>{value}</span>}
                    {/* The dot's colour IS the status — its name says it, as the canvas row's does (#819). */}
                    {statusTone !== undefined && <span className={slot(styles.statusDot)} data-tone={statusTone}
                        role="img" aria-label={statusText(statusTone, words)} />}
                </div>
            </div>
            {sub !== undefined && <div className={slot(styles.narrowCardSub)}>{sub}</div>}
            {drawsLegend && <ChartCardLegend legend={legend} styles={styles} />}
            {drill !== undefined && drill.gutter !== null && (
                // Inset under the head by the card (`narrowCard`).
                <div className={slot(styles.expandGutterBody)} data-plan-expandgutter>
                    <PlanPartBoundary part={{ kind: "expandGutter" }} resetKey={drill.gutter} styles={styles}>
                        <EastChakraComponent value={drill.gutter} storageKey={`${storageKey}.${row.key}.expandgutter`} />
                    </PlanPartBoundary>
                </div>
            )}
            <div className={slot(styles.narrowCardBody)} style={{ height: `${h}px` }} data-plan-cardbody={row.kind.type}
                aria-busy={unread ? true : undefined} data-plan-unread={unread ? "" : undefined}>
                {/* Under everything the body draws after it, as in the canvas's row's plot (#1398, CL2; #1764). */}
                {unread && <LoadingRowBar />}
                {!isChart && <GridSeparators styles={styles} height={h} />}
                {diagnostic !== undefined ? (
                    <RowDiagnostic diagnostic={diagnostic} styles={styles} />
                ) : (
                    <PlanPartBoundary part={{ kind: "row", key: row.key, label: row.gutter.label }} resetKey={row} styles={styles}>
                        <KindPlot v={v} styles={styles} derived={derived}
                            hasChildren={hasChildren}
                            ctx={false} plotHeight={h} chartExpanded={chartExpanded} />
                        {chart !== undefined && <ChartLeftTicks kind={chart} styles={styles} height={h} />}
                    </PlanPartBoundary>
                )}
                {scale.nowFrac !== undefined && <NowLine styles={styles} at={scale.nowFrac} data-plan-axisline />}
            </div>
            {drill !== undefined && (
                <div className={slot(styles.narrowRender)} data-plan-expandrender style={{ height: `${renderPx}px` }}>
                    <PlanPartBoundary part={{ kind: "expandRender" }} resetKey={drill.body} styles={styles}>
                        <EastChakraComponent value={drill.body} storageKey={`${storageKey}.${row.key}.expand`} />
                    </PlanPartBoundary>
                </div>
            )}
        </div>
    );
}, sameCard);
