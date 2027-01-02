/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Span rows (`Plan Spec.md` §4·K1) — continuous `[start, end)` state-run bars
 * on the shared scale, plus factory-computed rollup bands, decision diamonds
 * and quantity ports. The §4.3 run-state truth table maps `EventStateType` to
 * the recipe `bar` slot's `data-state` axis; `status: warning` adds the
 * status's ring (#1541: `data-tone`, and `data-ring` for an open one); a run ending past the window keeps its true geometry and
 * mask-fades (`data-runoff`) — never a fabricated end. Popovers and hover cards
 * resolve through the root's generalized resolvers: the canvas's one overlay
 * layer opens them from a bar's `data-run` or a diamond's `data-mark` (#816),
 * and a labelled port's tooltip is its `aria-label`. Decision diamonds ride
 * the `mark` arm of the element ref.
 *
 * Every bar and diamond is a button whose name says what its look encodes —
 * label, span and state (`a11y.ts`, #819); a labelled port is an image named
 * by its label.
 *
 * On a row whose series declares a move's fields (#825) a bar moves: the
 * pointer drags it, or one of its two end handles — drawn while it is in hand,
 * the pointer over it, focused or selected (#1780) — and Space picks it up for
 * the keyboard (`edit/`). An event kind's bar moves and resizes its event
 * (#1196), and wears the brand tint in a brand border while its drafts change
 * it (`data-draft`). A locked bar (#1541, U9) takes no move: no handle, no end
 * handles, nothing for Space to pick up, and a drag of it is refused at it. A
 * bar a load wrote names its source at its end (`element-source.tsx`,
 * east-workspace#2079). While a colouring is on, an event's bar takes its
 * event's colour, its look still saying how sure its job is
 * (`element-color.tsx`, east-workspace#2172).
 *
 * Every part is a plain element of its slot's class, made once a theme
 * (`useSlotClass`, #1780): a bar mounting works no style out.
 */

import { useMemo, type CSSProperties } from "react";
import { variant, type ValueTypeOf } from "@elaraai/east";
import { Plan } from "@elaraai/e3-ui/internal";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import { useSlotClass } from "@elaraai/east-ui-components/internal";
import { usePlanDispatch, usePlanGeometry, usePlanResolvers, usePlanScale, type PlanElementRefValue } from "../context.js";
import { usePlanPlotWidth } from "../root/plot-width.js";
import { decisionName, lockedTipFor, runName } from "../a11y.js";
import { useItemDescription } from "../../shared/color/describe.js";
import { statusAttributes } from "../../shared/status.js";
import { quantityText } from "../quantity.js";
import { usePlanWords } from "../words.js";
import { PlanMoveEdges, usePlanMovable } from "../edit/movable.js";
import type { PlanMovable } from "../edit/store.js";
import type { DerivedBand, PlanRowId } from "../model.js";
import { usePlanElementSelect } from "./element-select.js";
import { usePlanElementOverlap } from "./element-overlap.js";
import { PlanItemSwatch, usePlanElementColor } from "./element-color.js";
import { usePlanElementBounded, usePlanElementConflicted, usePlanElementDrafted } from "./element-draft.js";
import { usePlanElementOp } from "./element-optimise.js";
import { PlanSourceTag, usePlanElementOrigin } from "./element-source.js";

type Styles = Record<string, Record<string, unknown>>;
type SpanKindValue = Extract<ValueTypeOf<typeof Plan.Types.Row>["kind"], { type: "span" }>["value"];
type RunValue = ValueTypeOf<typeof Plan.Types.Run>;
/** How a row's elements move (#825) — its `edits.move`. */
export type PlanRowMove = { items: string; resize: boolean };

/** EventState → the recipe `data-state` key (the §4.3 truth table). */
export function runStateKey(state: RunValue["state"]): "obs" | "appr" | "prop" | "propRemoved" | "estimated" | "rejected" {
    switch (state.type) {
        case "actual":
        case "in-progress": return "obs";
        case "confirmed": return "appr";
        case "proposed": return state.value.type === "removed" ? "propRemoved" : "prop";
        case "estimated": return "estimated";
        case "rejected": return "rejected";
    }
}



export interface SpanRowProps {
    /** R2 context strip (#591) — render this row's marks at strip size. */
    ctx?: boolean | undefined;

    rowKey: string;
    /** The row's id — what an element click names the row by (#822). */
    rowId: PlanRowId;
    kind: SpanKindValue;
    /** Renderer-derived rollup bands (the IR carries only the declaration). */
    bands: readonly DerivedBand[];
    styles: Styles;
    /** How its runs move (#825) — `undefined` when they do not. */
    move?: PlanRowMove | undefined;
}

/** Horizontal hit-halo expansion for one bar on a span row (#1816). */
export interface RunBarHitZone {
    readonly narrow: boolean;
    readonly hitL: number;
    readonly hitR: number;
}

/**
 * Compute narrow-bar hit-halo expansion from the laid-out plot width (#1816).
 *
 * A run narrower than `hitMinWidth` (`2 * barPadWidth`) sets `narrow: true` and expands a
 * transparent pointer hit area into free space on either side, clamped to half the gap to
 * its nearest drawn neighbour and to the plot edges `[0, plotWidth]` so adjacent or
 * overlapping runs never steal each other's pointer hits.
 *
 * @param bars - Runs on the row, with window-fraction `left` and `width`
 * @param plotWidth - Laid-out plot width from the single ruler-track observer (`undefined` while unmeasured)
 * @param barMinWidth - Minimum drawn bar width in px (`geometry.barMinWidth`)
 * @param hitMinWidth - Target minimum horizontal pointer hit width in px (`2 * geometry.barPadWidth`)
 * @returns One hit zone per bar, in the input order
 */
export function runBarHitZones(
    bars: readonly { readonly left: number; readonly width: number }[],
    plotWidth: number | undefined,
    barMinWidth: number,
    hitMinWidth: number,
): readonly RunBarHitZone[] {
    if (plotWidth === undefined || plotWidth <= 0 || bars.length === 0) {
        return bars.map(() => ({ narrow: false, hitL: 0, hitR: 0 }));
    }
    const boxes = bars.map((b, i) => {
        const x0 = b.left * plotWidth;
        const vis = Math.max(barMinWidth, b.width * plotWidth);
        return { i, x0, x1: x0 + vis, vis };
    });
    const order = [...boxes].sort((a, b) => a.x0 - b.x0 || a.x1 - b.x1);
    const maxRightBefore = new Array<number>(order.length);
    let maxRight = -Infinity;
    for (let k = 0; k < order.length; k++) {
        maxRightBefore[k] = maxRight;
        if (order[k]!.x1 > maxRight) maxRight = order[k]!.x1;
    }
    const out = new Array<RunBarHitZone>(bars.length);
    for (let k = 0; k < order.length; k++) {
        const cur = order[k]!;
        if (cur.vis >= hitMinWidth) {
            out[cur.i] = { narrow: false, hitL: 0, hitR: 0 };
            continue;
        }
        const want = (hitMinWidth - cur.vis) / 2;
        const prevRight = maxRightBefore[k]!;
        const gapL = cur.x0 - prevRight;
        const nextX0 = k + 1 < order.length ? order[k + 1]!.x0 : Infinity;
        const gapR = nextX0 - cur.x1;
        const coveredRight = prevRight > cur.x1;
        // Clamp to half the gap to any neighbour and keep inside the plot's `[0, plotWidth]` bounds.
        const maxLeft = Math.min(cur.x0, gapL / 2);
        const maxRightRoom = coveredRight ? 0 : Math.min(plotWidth - cur.x1, gapR / 2);
        const hitL = Math.max(0, Math.min(want, maxLeft));
        const hitR = Math.max(0, Math.min(want, maxRightRoom));
        out[cur.i] = { narrow: true, hitL: Math.round(hitL * 100) / 100, hitR: Math.round(hitR * 100) / 100 };
    }
    return out;
}

/** One run bar — a button that moves, with its end handles, where its row takes moves (#825). */
function RunBar({ run, left, width, runoff, hit, rowKey, rowId, styles, ctx, move }: {
    run: RunValue; left: number; width: number; runoff: boolean; hit: RunBarHitZone;
    rowKey: string; rowId: PlanRowId; styles: Styles; ctx: boolean | undefined;
    move: PlanRowMove | undefined;
}) {
    const scale = usePlanScale();
    const words = usePlanWords();
    const slot = useSlotClass();
    const isLocked = run.locked?.type === "some";
    // A locked run takes no move (#1541, U9).
    const movable = useMemo<PlanMovable | undefined>(() => (move !== undefined && !isLocked
        ? { rowKey, key: run.key, label: run.label, kind: "run", span: { start: run.start, end: run.end }, items: move.items, resize: move.resize }
        : undefined), [move, rowKey, run, isLocked]);
    const ref = variant("run", { row: rowId, run: run.key }) as PlanElementRefValue;
    // An event's bar selects its event (#1197); any other bar, its row.
    const select = usePlanElementSelect(rowKey, run.key, ref);
    // Its end handles while it is in hand — selected, a touch screen's way to them, among the rest.
    const locked = lockedTipFor(run.locked, words);
    const { handle, ends, refused, carried } = usePlanMovable(movable, select.selected, move !== undefined ? locked : undefined);
    const origin = usePlanElementOrigin(run.key, ctx);
    // Their class, made as the bar is drawn: never as a hover first draws them (#1594).
    const edgeClass = slot(styles.moveEdge);
    const stateKey = runStateKey(run.state);
    // ONE quantity (#824): its caption is its text, else its value
    // through its format, then its unit.
    const qty = run.quantity.type === "some" ? quantityText(run.quantity.value, words) : undefined;
    const moved = run.moved.type === "some" ? Number(run.moved.value) : undefined;
    // An event in an overlap pair wears the warn ring (#1198).
    const overlap = usePlanElementOverlap(run.key);
    // An event its drafts changed wears the brand tint in a brand border (#1196).
    const drafted = usePlanElementDrafted(run.key);
    const conflict = usePlanElementConflicted(run.key);
    // An event whose row breaks its kind's bounds wears the warn ring too, stored or changed (#1585).
    const bounds = usePlanElementBounded(run.key);
    // What a run of the optimiser did to its event (#1409, R17), while it is still the run's draft: the bar keeps
    // its own fill and takes the ring and glow, and says so on hover.
    const op = usePlanElementOp(run.key);
    const optimised = drafted ? op : undefined;
    // Its event's colour while a colouring is on (east-workspace#2172): a draft, a removal and a rejection keep their fill.
    const color = usePlanElementColor(run.key, run.colors, drafted || stateKey === "propRemoved" || stateKey === "rejected");
    const described = useItemDescription(color.marks["data-item-said"], handle, optimised?.provenance);
    return (
        <div
            className={slot(styles.bar)}
            data-ctx={ctx === true ? "" : undefined}
            data-state={stateKey}
            // Its status (#1541): its tone's ring, and the open ring a tentative one draws as.
            {...statusAttributes(getSomeorUndefined(run.status))}
            data-overlap={overlap ? "" : undefined}
            data-draft={drafted ? "" : undefined}
            data-conflict={conflict ? "" : undefined}
            data-bounds={bounds ? "" : undefined}
            data-op={optimised?.op}
            data-fill={optimised !== undefined ? "own" : undefined}
            title={optimised?.provenance}
            data-runoff={runoff ? "" : undefined}
            data-locked={isLocked ? "" : undefined}
            data-narrow={hit.narrow ? "" : undefined}
            {...color.marks}
            data-plan-note={locked}
            data-run={run.key}
            data-plan-frac={left.toFixed(4)}
            // Focusable: Enter opens its popover (#816), and the
            // row's Tab walk reaches it (#819).
            tabIndex={-1}
            role="button"
            aria-label={runName(run, scale, words)}
            style={{
                left: `${left * 100}%`,
                width: `${width * 100}%`,
                "--bar-w": `${width * 100}%`,
                ...(hit.hitL > 0 ? { "--bar-hit-l": `${hit.hitL}px` } : {}),
                ...(hit.hitR > 0 ? { "--bar-hit-r": `${hit.hitR}px` } : {}),
                ...color.style,
            } as CSSProperties}
            {...handle}
            {...refused}
            aria-describedby={described.describedBy}
            // Carried by the keyboard (#825) — dimmed as a dragged origin is.
            data-dragging={carried ? "" : undefined}
            data-selected={select.selected ? "" : undefined}
            aria-pressed={select.selectable ? select.selected : undefined}
            onClick={select.onClick}
        >
            <PlanItemSwatch color={color} />
            {/* Its label (`data-plan-label`): hidden below a letter and the ellipsis, its hover saying it (#1264). */}
            <span className={slot(styles.barLabel)} data-plan-label="">{run.label}</span>
            {qty !== undefined && <span className={slot(styles.barQty)}>{qty}</span>}
            {moved !== undefined && moved > 0 && (
                <span className={slot(styles.barQty)}>{words.m.moved({ n: moved, count: words.number(moved) })}</span>
            )}
            <PlanSourceTag origin={origin} styles={styles} />
            {ends !== undefined && <PlanMoveEdges ends={ends} className={edgeClass} />}
            {described.words}
        </div>
    );
}

/** The span-row plot content — bars, rollup bands, diamonds, ports. */
export function SpanRow({ rowKey, rowId, kind, bands: rollBands, styles, ctx, move }: SpanRowProps) {
    const ctxAttr = ctx === true ? "" : undefined;
    const scale = usePlanScale();
    const geometry = usePlanGeometry();
    const plotWidth = usePlanPlotWidth(ctx !== true);
    const dispatch = usePlanDispatch();
    const words = usePlanWords();
    const slot = useSlotClass();
    const { onElementClick } = usePlanResolvers();

    const bars = useMemo(() => kind.runs.map((run) => {
        const f0 = scale.fracOf(run.start);
        // An interval END: half-open on a time / number axis, the far edge
        // of the named bucket on an ordinal one (#631).
        const f1 = scale.endFracOf(run.end);
        // Cull against the RENDER bounds (#619 — the schematic's
        // viewport-cull discipline, one axis): a run WHOLLY outside the
        // window but inside the overscan mounts at its true geometry,
        // clipped at rest, so a brush-slide pan reveals it. A run TOUCHING
        // the window keeps its window-clamped form — its label pins to the
        // window edge and the runoff mask's proportions ride the clamp, so
        // the at-rest render is bit-identical to before.
        if (f1 <= scale.renderMin || f0 >= scale.renderMax) return null;
        const outside = f1 <= 0 || f0 >= 1;
        const left = outside ? f0 : Math.max(0, f0);
        const right = outside ? f1 : Math.min(1, f1);
        if (!Number.isFinite(f0) || !Number.isFinite(f1)) return null;
        return { run, left, width: Math.max(0, right - left), runoff: !outside && f1 > 1 };
    }).filter((b): b is NonNullable<typeof b> => b !== null), [kind.runs, scale]);
    const hits = useMemo(
        () => runBarHitZones(bars, plotWidth, geometry.barMinWidth, 2 * geometry.barPadWidth),
        [bars, plotWidth, geometry.barMinWidth, geometry.barPadWidth],
    );

    return (
        <>
            {bars.map(({ run, left, width, runoff }, i) => (
                <RunBar key={run.key} run={run} left={left} width={width} runoff={runoff} hit={hits[i]!}
                    rowKey={rowKey} rowId={rowId} styles={styles} ctx={ctx} move={move} />
            ))}
            {rollBands.map((band, i) => {
                const f0 = scale.fracOf(band.from);
                const f1 = scale.endFracOf(band.to);
                if (f1 <= 0 || f0 >= 1) return null;
                const left = Math.max(0, f0);
                const width = Math.max(0, Math.min(1, f1) - left);
                // The band rolls up this row's own subtree, which rides whole
                // in one entry — exact on a paged canvas too (#822).
                const caption = words.m.rollupCaption({
                    count: band.count > 1 ? words.number(band.count) : undefined,
                    quantity: band.quantity,
                });
                return (
                    <div key={`band-${i}`} className={slot(styles.rollBand)} data-state={runStateKey(band.state)} data-ctx={ctxAttr}
                        data-plan-band="" style={{ left: `${left * 100}%`, width: `${width * 100}%` }}>
                        {/* Ellipsized, or hidden below a letter and the ellipsis, its hover saying it (#1264). */}
                        <span className={slot(styles.rollBandLabel)} data-plan-label="">{caption}</span>
                    </div>
                );
            })}
            {kind.ports.map((port, i) => {
                const x = scale.fracOf(port.at);
                // Point marks cull to the render bounds (#619) — overscan
                // ports sit clipped at rest and slide in on a brush pan.
                if (x <= scale.renderMin || x >= scale.renderMax) return null;
                const label = port.label.type === "some" ? port.label.value : undefined;
                if (label === undefined) return <div key={`port-${i}`} className={slot(styles.port)} style={{ left: `${x * 100}%` }} />;
                // The label is the port's accessible name, and the canvas's
                // one tooltip shows it on hover (#816) — the design-system
                // tooltip, never the native `title=` (#617).
                return <div key={`port-${i}`} className={slot(styles.port)} style={{ left: `${x * 100}%` }} data-port={i}
                    role="img" aria-label={label} />;
            })}
            {kind.decisions.map((dec) => {
                const x = scale.fracOf(dec.at);
                if (x <= scale.renderMin || x >= scale.renderMax) return null;
                const ref = variant("mark", { row: rowId, mark: dec.key }) as PlanElementRefValue;
                return (
                    <div key={dec.key} className={slot(styles.diamond)} data-applied={dec.applied ? "" : undefined} data-ctx={ctxAttr}
                        data-mark={dec.key} data-plan-frac={x.toFixed(4)} style={{ left: `${x * 100}%` }} tabIndex={-1}
                        role="button" aria-label={decisionName(dec, scale, words)}
                        // Selects its row like every other element — Enter on
                        // it does the same (#819).
                        onClick={(e) => {
                            e.stopPropagation();
                            dispatch({ t: "row.select", key: rowKey });
                            onElementClick?.(ref);
                        }} />
                );
            })}
        </>
    );
}
