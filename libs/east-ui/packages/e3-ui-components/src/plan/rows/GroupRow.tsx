/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Group strips (`Plan Spec.md` §5) — the canvas-level heterogeneous
 * container's band: caret + mono uppercase name + meta counts in the gutter;
 * collapsed with a `summary`, the plot renders the factory-computed heat
 * strip (delegating the cell painting to {@link HeatCells}); expanded (or
 * summary-less) the plot stays a plain band. A band drawn from an entry a load
 * wrote names its source after its caption and its meta (`element-source.tsx`,
 * east-workspace#2079).
 *
 * A band with no `summary` of its own, over rows read a page at a time,
 * counts the events landing beneath it instead (#1716, `root/band-counts.ts`),
 * open or collapsed: a cell a column with events, its number on the heat
 * ramp against the largest of its level's bands, inside the band's own
 * height, so nothing moves as the counts land. Its words — the column, each
 * record's share, what is not counted — are its hover's and a reader's. It
 * draws only the counts read at the period its columns take: after a zoom it
 * keeps the cells it drew, hidden and as they were, until the new period's
 * land and replace them — so a zoom neither lays them out again on the new
 * columns nor takes them off the band.
 *
 * A treegrid row (#819) at its level, expanded or not, its name the
 * `rowheader`. Every part is a plain element of its slot's class, made once a
 * theme (`useSlotClass`, #1780): a band mounting works no style out.
 */

import { memo, useState, type ReactNode } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCaretDown } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor, type ValueTypeOf } from "@elaraai/east";
import { Plan } from "@elaraai/e3-ui/internal";
import { LoadingRowBar, PlaceholderShape, useSlotClass } from "@elaraai/east-ui-components/internal";
import { NowLine } from "../../shared/time/now-line.js";
import { usePlanDispatch, usePlanGeometry, usePlanScale } from "../context.js";
import { timeInstant } from "../instant.js";
import type { PlanScale } from "../scale.js";
import { usePlanBandCounts, type PlanBandCounts } from "../root/band-counts.js";
import { HeatCells, heatLevel } from "./HeatRow.js";
import { PlanSourceTag, usePlanRowOrigin } from "./element-source.js";
import { GridSeparators, INDENT_PX } from "./RowShell.js";
import { PlanPartBoundary } from "./PartBoundary.js";
import { RowDiagnostic } from "./RowDiagnostic.js";
import { PlanStatusIcon } from "./StatusIcon.js";
import { usePlanWords, type PlanWords } from "../words.js";
import { rowItemKey, type PlanRowDiagnostic, type PlanRowValue } from "../model.js";
import type { PlanGridRow } from "../root/grid.js";

const stringEqual = equalFor(StringType);

type HeatCellsValue = ValueTypeOf<typeof Plan.Types.HeatCells>;
type Styles = Record<string, Record<string, unknown>>;
type GroupKindValue = Extract<ValueTypeOf<typeof Plan.Types.Row>["kind"], { type: "group" }>["value"];

/**
 * The strip a group band draws collapsed (#824) — its derived strip (the
 * declared aggregate over its members' drawn heat cells, on the scale they
 * share, or its declared cells folded to the period), else its declared cells
 * as they are. `undefined` for a plain band, and for an aggregate with no
 * member cells to show. Shared with the narrow layout's group cards, so both
 * strips read the same way.
 *
 * @param kind - The group's kind
 * @param derived - Its derived strip (`PlanDerived.groupStrips`), if any
 * @returns The heat arm to draw, if any
 */
export function groupStrip(kind: GroupKindValue, derived: HeatCellsValue | undefined): HeatCellsValue | undefined {
    const arm = derived ?? (kind.summary.type === "cells" ? kind.summary.value : undefined);
    if (arm === undefined) return undefined;
    if (kind.summary.type === "aggregate" && arm.type === "heat" && arm.value.cells.length === 0) return undefined;
    return arm;
}

/**
 * A band's plot cell: what the band draws over the plot, then the now line
 * across it. A group's band and a links focus's band (#1680's review) draw
 * their plots through it. A band whose strip is still to land lies a skeleton
 * bar across the plot under what it holds, on the canvas's reveal clock, and
 * the plot is busy (#1764) — as a row's plot is while its cells are on their
 * way (`RowShell`), never an empty band.
 *
 * @param props.styles - The Plan's slot styles
 * @param props.unread - Whether what the band draws in its plot is still to land
 * @param props.children - What the band draws in its plot, if anything
 */
export function BandPlot({ styles, unread, children }: { styles: Styles; unread?: boolean | undefined; children?: ReactNode }) {
    const scale = usePlanScale();
    const slot = useSlotClass();
    return (
        <div className={slot(styles.plot)} role="gridcell" data-plan-band-plot
            aria-busy={unread === true ? true : undefined} data-plan-unread={unread === true ? "" : undefined}>
            {/* Under everything the plot draws after it — the rules, the strip, the now line (#1764). */}
            {unread === true && <LoadingRowBar />}
            {children}
            {scale.nowFrac !== undefined && <NowLine styles={styles} at={scale.nowFrac} data-plan-now />}
        </div>
    );
}

/**
 * A band's counts of the events beneath it (#1716): a cell a column with events, its number on the heat ramp against
 * the largest of its level's bands. Each cell's words — the column, its events, each record's share, the hidden kinds
 * among them and the records not counted — are its name, which the canvas's one tooltip says on a hover. The cells are
 * part of the band: a click on one toggles it, as on the rest of it. They are drawn on the columns given — those their
 * counts were read for — and drawn again only as the counts or those columns move: a zoom draws none of them again.
 * Each is a plain element of the heat cell's class, its number the heat value's, made once a theme (#1780): a screen of
 * folded groups mounts a thousand of them, and none works a style out as it mounts (#1792).
 *
 * @param props.counts - The band's counts
 * @param props.scale - The columns they were read for
 * @param props.styles - The Plan's slot styles
 */
/**
 * A group band's meta text (#820, #1398): its declared meta when given, else
 * its derived direct-member count (or a placeholder while a paged top-level
 * section is still loading). Shared between {@link GroupRow} and
 * {@link PlanStickyParent} (#1818).
 */
export function groupMetaOf(
    row: PlanRowValue,
    memberCount: number | undefined,
    partial: boolean | undefined,
    words: PlanWords,
): ReactNode {
    if (row.gutter.meta.type === "some") return row.gutter.meta.value;
    if (memberCount === undefined || memberCount <= 0) return undefined;
    return partial === true
        ? <PlaceholderShape kind="aggregate" index={memberCount} />
        : words.m.groupMeta({ n: memberCount, count: words.number(memberCount) });
}

/**
 * The band counts a group band draws (#1716, #1818): reads directly from the
 * canvas's shared band-counts store (zero extra queries or layout reads) and
 * retains the last-drawn cells hidden during a zoom until the new period lands.
 */
export function useGroupBandCounts(key: string, active: boolean): {
    readonly drawn: { readonly counts: PlanBandCounts; readonly scale: PlanScale } | undefined;
    readonly fresh: boolean;
} {
    const counts = usePlanBandCounts(key);
    const scale = usePlanScale();
    const counting = active && counts !== undefined && counts.columns.length > 0 ? counts : undefined;
    const fresh = counting !== undefined && counting.period === scale.resolution;
    const [drawn, setDrawn] = useState<{ readonly key: string; readonly counts: PlanBandCounts; readonly scale: PlanScale } | undefined>(undefined);
    const current = drawn !== undefined && stringEqual(drawn.key, key) ? drawn : undefined;
    if (counting === undefined ? drawn !== undefined
        : fresh && (current === undefined || current.counts !== counting || current.scale !== scale)) {
        setDrawn(counting === undefined ? undefined : { key, counts: counting, scale });
    }
    return { drawn: current, fresh };
}

export const BandCounts = memo(function BandCounts({ counts, scale, styles }: { counts: PlanBandCounts; scale: PlanScale; styles: Styles }) {
    const words = usePlanWords();
    const slot = useSlotClass();
    const notCounted = counts.uncounted.map((one) => words.m.bandNotCounted({ names: one.names, why: one.why, fields: one.fields }));
    return (
        <>
            {counts.columns.map((column, i) => {
                const box = scale.renderBucketOf(timeInstant(column.at));
                if (box === undefined) return null;
                const level = heatLevel(counts.top > 0 ? column.total / counts.top : 0);
                const said = words.m.bandCount({
                    bucket: scale.bucketText(box), n: column.total, count: words.number(column.total),
                    shares: column.shares.map((share) => ({ names: share.names, count: words.number(share.count) })), hidden: counts.hidden,
                });
                return (
                    <div key={column.at.getTime()} className={slot(styles.heatCell)} data-plan-bucket={box.index} data-plan-band-count={i} data-level={level}
                        role="img" aria-label={[said, ...notCounted].join(". ")}
                        style={{ left: `calc(${box.x0 * 100}% + 1.5px)`, width: `calc(${(box.x1 - box.x0) * 100}% - 3px)` }}>
                        <span className={slot(styles.heatLabel)} data-level={level} data-plan-label="" aria-hidden="true">{words.number(column.total)}</span>
                    </div>
                );
            })}
        </>
    );
});

export interface GroupRowProps {
    row: PlanRowValue;
    kind: GroupKindValue;
    styles: Styles;
    gridTemplate: string;
    height: number;
    depth: number;
    collapsed: boolean;
    /** The renderer-derived strip (`PlanDerived.groupStrips`) — see {@link groupStrip}. */
    strip?: HeatCellsValue | undefined;
    /** Renderer-derived direct-member count — printed as the `"8 rows"` meta
     *  (the `groupMeta` message, #820) when the IR declares none (#568: the
     *  count is an aggregate like any other, so it is derived here rather than
     *  baked into the row). */
    memberCount?: number | undefined;
    /** Whether the derived numbers cover only the windows that have landed —
     *  a top-level section band on a paged canvas still loading, the one
     *  parent whose members span windows (`spansWindows`, #822). The count is
     *  a short bar until its members land (#1398, CL13) and the band carries
     *  `data-plan-partial` (#567 D9). The author's own `meta` is never
     *  rewritten: it is their text, not a derivation. */
    partial?: boolean | undefined;
    /** Set when the band's own declared strip rides another arm than the axis
     *  (#811): the band keeps its toggle and its members, and its plot says
     *  why it shows no strip. */
    diagnostic?: PlanRowDiagnostic | undefined;
    /** The band's grid plumbing (#819) — `usePlanGridRow`. */
    grid: PlanGridRow;
    /** The band is the last visible member of the open group around it — it
     *  carries that group's closing rule (#949). */
    groupEnd?: boolean | undefined;
    /** Its strip's cells are unread (#1398, CL2; #1764): they have not landed, or are read again. A band that draws a
     *  strip — folded, over a summary of its own — lies a skeleton bar across its plot meanwhile, as a row does; an
     *  open band, or one with no summary, draws no strip and so waits on none. */
    unread?: boolean | undefined;
}

/** One group band — full-width strip on the shared template. */
export function GroupRow({ row, kind, styles, gridTemplate, height, depth, collapsed, strip, memberCount, partial, diagnostic, grid, groupEnd, unread }: GroupRowProps) {
    const dispatch = usePlanDispatch();
    const geometry = usePlanGeometry();
    const words = usePlanWords();
    const slot = useSlotClass();
    // A declared meta line wins; otherwise the derived member count stands in — a short bar while it covers only the
    // windows that have landed, never a count the read has not finished (#1398, CL13).
    const meta = groupMetaOf(row, memberCount, partial, words);
    const value = row.gutter.value.type === "some" ? row.gutter.value.value : undefined;
    const statusTone = row.status.type === "some" ? row.status.value.type : undefined;
    const summary = collapsed && diagnostic === undefined ? groupStrip(kind, strip) : undefined;
    // Its strip on its way (#1764): only where the band draws one — folded, over a summary of its own.
    const waits = unread === true && collapsed && diagnostic === undefined && kind.summary.type !== "none";
    // The events beneath it, counted where it declares no summary of its own (#1716), open or collapsed — those read at the
    // period its columns take.
    const { drawn, fresh } = useGroupBandCounts(row.key, kind.summary.type === "none" && diagnostic === undefined);
    const origin = usePlanRowOrigin(row);
    const metaCell = meta !== undefined && <span className={slot(styles.groupMeta)} data-plan-gutter="meta">{meta}</span>;

    return (
        <div
            ref={grid.ref}
            className={slot(styles.groupBand)}
            style={{ gridTemplateColumns: gridTemplate, height: `${height}px` }}
            role="row"
            aria-level={depth + 1}
            aria-expanded={!collapsed}
            tabIndex={grid.tabIndex}
            onFocus={grid.onFocus}
            data-plan-item={rowItemKey(row.key)}
            data-plan-group={row.key}
            // The height the model laid the band out at (#817).
            data-plan-h={height}
            data-collapsed={collapsed ? "" : undefined}
            data-group-end={groupEnd === true ? "" : undefined}
            data-plan-partial={partial === true ? "" : undefined}
            onClick={() => dispatch({ t: "group.toggle", key: row.key })}
        >
            {/* The band's name is the rows' gutter grid, open or collapsed (#1749): its caret, its caption and meta in the
                name's cell, its status and value in the value slot — where a row's stand at its level. */}
            <div className={slot(styles.groupName)} role="rowheader" style={{ paddingLeft: `${12 + depth * INDENT_PX}px` }}>
                <span className={slot(styles.caret)} data-collapsed={collapsed ? "" : undefined}>
                    <FontAwesomeIcon icon={faCaretDown} />
                </span>
                <span data-plan-gutter="title" data-from={origin !== undefined ? "" : undefined}>
                    <span className={slot(styles.gutterLabel)} data-plan-gutter="label">{row.gutter.label}</span>
                    {origin === undefined ? metaCell : <span className={slot(styles.gutterFrom)}>{metaCell}<PlanSourceTag origin={origin} styles={styles} /></span>}
                </span>
                <span className={slot(styles.gutterSlot)} data-plan-gutter="slot">
                    <PlanStatusIcon tone={statusTone} styles={styles} />
                    {value !== undefined && <span className={slot(styles.gutterValue)} data-plan-gutter="value">{value}</span>}
                </span>
            </div>
            <BandPlot styles={styles} unread={waits}>
                {diagnostic !== undefined && <RowDiagnostic diagnostic={diagnostic} styles={styles} />}
                {summary !== undefined && (
                    <PlanPartBoundary part={{ kind: "group", label: row.gutter.label }} resetKey={summary} styles={styles}>
                        <GridSeparators styles={styles} height={height - geometry.rule} />
                        {/* The strip's cells are part of the BAND: clicking
                            them toggles the group like the rest of it, rather
                            than selecting a group key nothing displays (#615). */}
                        <HeatCells rowKey={row.key} cells={summary} styles={styles}
                            onCellClick={() => dispatch({ t: "group.toggle", key: row.key })} />
                    </PlanPartBoundary>
                )}
                {drawn !== undefined && (
                    <PlanPartBoundary part={{ kind: "group", label: row.gutter.label }} resetKey={drawn.counts} styles={styles}>
                        <GridSeparators styles={styles} height={height - geometry.rule} />
                        {/* Hidden while they are another period's than the columns take: no hover and no reader hears them. */}
                        <div hidden={!fresh} data-plan-band-counts="">
                            <BandCounts counts={drawn.counts} scale={drawn.scale} styles={styles} />
                        </div>
                    </PlanPartBoundary>
                )}
            </BandPlot>
        </div>
    );
}
