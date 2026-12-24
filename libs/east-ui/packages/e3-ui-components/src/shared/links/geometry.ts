/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Pure links-ribbon routing (R1) — no DOM, no React, so every geometric
 * permutation is testable offline (`geometry.test.ts` holds the case table)
 * and the rendered cases can be reviewed as a contact sheet. Shared by Plan's
 * links and the Allocation's (#1321): each lays its ends out from its own
 * model and routes them here.
 *
 * The grammar is `Plan links.html`'s (#1258), its case table this module's
 * test table. The routing rule is SEMANTIC, not geometric: a link always
 * EXITS the source run's END (right edge, heading right) and ENTERS the
 * destination run's BEGINNING (left edge, heading right) — flow direction is
 * the same in every case, whatever the interval arrangement. Paths are built
 * from straight lines and circular arcs ONLY, stroked at the link's WEIGHT —
 * the quantity's, never the bar's, each end centred on its own bar — with a
 * plain triangle head 8 long and max(8, 2 × weight) wide:
 *
 * - Destination starts at least head + 2 run-outs + 4 (34px) after the
 *   source ends (causal, a real gap): the metro-S — straight, corner, riser,
 *   corner.
 * - Anything else (abutting, overlapping, containing, backward): the
 *   LOOPBACK — exit right, turn toward the destination row, travel back
 *   left along the lane halfway between the bars, turn into the
 *   destination's start.
 * - NOTHING of a link leaves the plot (ruled by the user over the spec's
 *   gutter turn): not into the gutter, the canvas's first column, nor past the
 *   plot's end. A destination too near the plot's start for a level approach
 *   is entered from above or below at its start — the head DROPS onto its
 *   edge — and a source too near the plot's end for a level exit LIFTS off its
 *   edge at its end; a lane between them runs between the facing edges.
 * - Same-row links never loop: a forward feed is a straight centered band;
 *   an overlapping/backward one renders as an exit stub out of A's end plus
 *   a separate arrival into B's start (the runoff grammar — the connection is
 *   implied, never drawn through the bars).
 * - A link may cross a bar on its way. It is drawn over it, cased in the
 *   paper (the renderer draws the casing).
 * - An endpoint OUT OF VIEW (#818) sits at the viewport edge its row lies
 *   beyond, and the ribbon meets that edge vertically with a STUB — an
 *   arrowhead pointing out of view, toward the row. A destination out of view
 *   turns off the source toward it where the riser would stand (the metro-S's
 *   riser for a forward link, the loopback's first turn otherwise), so the
 *   ribbon does not jump sideways as the row scrolls into view; a source out
 *   of view enters down (or up) the destination's riser. Both out of view, on
 *   opposite sides, is one vertical band across the view with a stub at each
 *   end. Both out of view on the SAME side draws nothing — the caller never
 *   routes it. A stub is a whole head whatever the room: an end nearer the
 *   view's edge than a head has its stub stand back over the run's end.
 *
 * Direction changes turn at a small FIXED corner radius (8, clamped to half
 * the drop); straight segments carry the remaining distance —
 * rounded-orthogonal routing, so far-apart rows get straight risers with
 * tight corners rather than giant sweeping lobes. Both ends keep a
 * HORIZONTAL RUN-OUT of 11, longer than the head: the link always leaves A
 * straight before its first turn, and every head arrives along a straight
 * approach — never directly off a corner.
 *
 * Its caption sits on the riser at mid-height (an S, an out-of-view stub, the
 * band across the view), on the lane (a loopback), or 6 above the source bar
 * (one row).
 *
 * Three refinements a host gives where it knows more (#1680's review, ruled
 * 17 Nov 2026):
 *
 * - **Ports.** An end meets its element at its `port`, where links share the
 *   end (`ports.ts`), rather than on its centre line.
 * - **A lane on a rule.** An end that knows its `row` has its loopback's lane
 *   on the rule on the destination row's source-facing side — never the
 *   midpoint of the two bars' centres, which, between rows that are not
 *   adjacent, runs across the bars of a row between them.
 * - **A planned lane and caption** ({@link RibbonRouteOptions}): a host that
 *   opens a rule into a band of lane tracks (`lanes.ts`) gives a loopback its
 *   track, and a one-row link or an S the track or band its caption takes.
 */

import { LINK_CAPTION_DROP, LINK_CORNER, LINK_HEAD_LEN } from "./look.js";

/** The viewport edge an out-of-view endpoint lies beyond. */
export type RibbonOff = "above" | "below";

/** Width of the dashed slot an end past the window lands in (px). */
export const RIBBON_SLOT_W = 40;

/** The dashed slot at a window edge an off-window end lands in — as tall as
 *  its element draws, {@link RIBBON_SLOT_W} wide, open toward the edge. */
export interface RibbonEdgeSlot {
    /** The plot edge it opens onto. */
    x: number;
    y: number;
    h: number;
    side: "left" | "right";
}

/** One ribbon endpoint — the run bar's rect, in the rows' own px. */
export interface RibbonEnd {
    leftX: number;
    rightX: number;
    top: number;
    bottom: number;
    /**
     * Set when the endpoint's row is out of view: the rect sits at that
     * viewport edge (its `top` ON the top edge, or its `bottom` ON the bottom
     * edge) and the ribbon meets the edge with a stub pointing toward the row.
     */
    off?: RibbonOff | undefined;
    /** Where the link meets the element, down the page: its port where links share the end (`ports.ts`); its centre line when left out. */
    port?: number | undefined;
    /**
     * The row the element is on, from its top to its bottom, its rule
     * included: where a loopback into it runs its lane — on the rule on its
     * source-facing side. Left out, the lane runs halfway between the bars.
     */
    row?: { readonly top: number; readonly bottom: number } | undefined;
}

/** What a host that lays bands out for its links gives a route (`lanes.ts`). */
export interface RibbonRouteOptions {
    /** A loopback's lane, down the page: its track's centre in the band its rule opens into. */
    readonly lane?: number | undefined;
    /** Where a one-row link's caption, or an S's, is centred down the page: its track's centre, or the band its riser crosses. */
    readonly caption?: number | undefined;
    /** Where a forward link's riser stands across the page: its group's track in the channel (`trunks.ts`). Left out, before its destination's start. */
    readonly riser?: number | undefined;
    /** The most its two corners may be on that riser, out of the source's run and into the destination's: what the channel leaves either side of it. Left out, the full corner. */
    readonly corners?: { readonly exit: number; readonly entry: number } | undefined;
}

/**
 * Which of the grammar's figures a link draws: the metro-`s`, the `loop`back,
 * a one-row `feed` or `runoff`, a `stub` toward an end out of view, or the
 * `band` across the view between two.
 */
export type RibbonRoute = "s" | "loop" | "feed" | "runoff" | "stub" | "band";

/** A routed link: centerline `stroke` (stroked at `width`, its weight), the
 *  arrowheads, where its caption's text is centred, and the figure it draws. */
export interface RibbonPath {
    route: RibbonRoute;
    stroke: string;
    /** The arrowhead at the ribbon's end: into the destination's start, or —
     *  the destination out of view — the stub pointing toward it. */
    head: string;
    /** The stub where the ribbon enters the view — an arrowhead pointing
     *  toward the out-of-view source; empty while the source is in view. */
    tail: string;
    width: number;
    lx: number;
    ly: number;
    anchor: "start" | "middle" | "end";
}

/** A head's length along the flow (px): the links' look's (`look.ts`). */
const HEAD_LEN = LINK_HEAD_LEN;
/** The straight every link keeps out of its source's end and into its
 *  destination's start (px). */
const RUN_OUT = 11;
/** Corner radius at every direction change (clamped to the available drop): the links' look's. */
const CORNER_R = LINK_CORNER;
/** The corner every link turns at, before its clamp (px): what a line a host draws beside the links turns at too. */
export const RIBBON_CORNER = CORNER_R;
/**
 * How far before its destination's start a forward link's riser stands with a
 * full corner: the head, the run-out into it and the corner (27px, `Allocation
 * Spec.md` §11) — where a line a host draws toward the same rows rises too.
 */
export const RIBBON_RISER = HEAD_LEN + RUN_OUT + CORNER_R;
/** Below this gap past the head and two run-outs the metro-S degenerates —
 *  route the loopback. */
const MIN_S_GAP = 4;
/** A caption's text sits this far below the point it is centred on (px) — a
 *  10px label's middle, the links' look's. */
const CAPTION_DROP = LINK_CAPTION_DROP;
/** The paper a link's casing lays either side of its ink, and the half px a
 *  stroke is drawn on — what keeps a line or a head at the plot's edge inside
 *  it (px). */
const EDGE_CLEAR = 1.5;

/** The plot's two edges, which nothing of a link crosses — not into the
 *  gutter, the canvas's first column, nor past the plot's end. */
export interface RibbonBounds {
    left: number;
    right: number;
}

/** No edges: a route as the grammar draws it, wherever that reaches. */
const UNBOUNDED: RibbonBounds = { left: -Infinity, right: Infinity };

const f = (n: number) => n.toFixed(1);

/**
 * A rounded orthogonal polyline as path data: straight runs between the
 * points, each corner turned at radius `r`, clamped to half of either run
 * beside it. Consecutive points share an x or a y; a point that turns
 * nothing is passed straight through.
 *
 * @param points - The polyline's points, in order
 * @param r - The corner radius, before its clamp
 * @returns The path data
 */
export function rounded(points: readonly (readonly [number, number])[], r: number): string {
    const [x0, y0] = points[0]!;
    let d = `M ${f(x0)} ${f(y0)}`;
    for (let i = 1; i < points.length - 1; i++) {
        const [px, py] = points[i - 1]!;
        const [x, y] = points[i]!;
        const [nx, ny] = points[i + 1]!;
        const [ix, iy] = [Math.sign(x - px), Math.sign(y - py)];
        const [ox, oy] = [Math.sign(nx - x), Math.sign(ny - y)];
        const turn = ix * oy - iy * ox;
        if (turn === 0) {
            d += ` L ${f(x)} ${f(y)}`;
            continue;
        }
        const rad = Math.min(r, (Math.abs(x - px) + Math.abs(y - py)) / 2, (Math.abs(nx - x) + Math.abs(ny - y)) / 2);
        // A turn clockwise on the page sweeps positive.
        d += ` L ${f(x - ix * rad)} ${f(y - iy * rad)} A ${f(rad)} ${f(rad)} 0 0 ${turn > 0 ? 1 : 0} ${f(x + ox * rad)} ${f(y + oy * rad)}`;
    }
    const [lx, ly] = points[points.length - 1]!;
    return `${d} L ${f(lx)} ${f(ly)}`;
}

/** A triangle arrowhead: its base centred on `(bx, by)` across the flow, its
 *  tip at `(tx, ty)`, `half` px either side of the flow line. */
function arrow(bx: number, by: number, tx: number, ty: number, half: number): string {
    // The base runs perpendicular to the flow — vertical flow, a horizontal base.
    return bx === tx
        ? `M ${f(bx - half)} ${f(by)} L ${f(tx)} ${f(ty)} L ${f(bx + half)} ${f(by)} Z`
        : `M ${f(bx)} ${f(by - half)} L ${f(tx)} ${f(ty)} L ${f(bx)} ${f(by + half)} Z`;
}

/**
 * Route one link from the source run's END to the destination run's
 * BEGINNING — see the module doc for the case grammar.
 *
 * @param from - The source run's rect (out of view: at the edge it lies beyond)
 * @param to - The destination run's rect (the same)
 * @param weight - The link's weight: its stroke's width (`ribbonWeight`)
 * @param bounds - The plot's edges, which nothing of the link crosses; left out, none
 * @param options - Its planned lane and caption, where its host lays bands out for them; left out, the route's own
 * @returns The link's paths and caption anchor
 */
export function routeRibbon(from: RibbonEnd, to: RibbonEnd, weight: number, bounds: RibbonBounds = UNBOUNDED, options: RibbonRouteOptions = {}): RibbonPath {
    // The weight is the quantity's, never the bar's: the same link draws as
    // wide out of a 20px bar, a compact 16px one and a 12px rollup.
    const width = weight;
    // The head is 8 long and max(8, 2 × weight) wide.
    const halfH = Math.max(HEAD_LEN, 2 * weight) / 2;
    const headLen = HEAD_LEN;
    // Both ends keep a horizontal run-out LONGER than the head: the exit
    // straight out of A, and the approach straight into the head.
    const runOut = RUN_OUT;
    // Each end meets its element at its port: its centre line, unless links share the end.
    const ySrc = from.port ?? (from.top + from.bottom) / 2;
    const y2 = to.port ?? (to.top + to.bottom) / 2;
    const x1 = from.rightX;
    const x2 = to.leftX;
    const neckX = x2 - headLen;
    // Corners must complete left of the approach — the head never sits
    // directly on a turn.
    const approachX = options.riser !== undefined ? options.riser + CORNER_R : neckX - runOut;
    const forward = options.riser !== undefined || approachX - x1 >= runOut + MIN_S_GAP;
    const arrival = arrow(neckX, y2, x2, y2, halfH);
    // ── The plot's edges ──
    // A drop lands in from the destination's start by the head's half width
    // and the casing, never past the element's middle — while keeping the head
    // inside `bounds.left` even on a narrow bar (#1816). A lift leaves in from
    // the source's end by the line's, keeping its stroke and casing inside `bounds.right`.
    const startX = Math.max(to.leftX, bounds.left);
    const dropX = Math.max(
        bounds.left + halfH,
        Math.min(startX + halfH + EDGE_CLEAR, Math.max(startX, (startX + Math.min(to.rightX, bounds.right)) / 2)),
    );
    const endX = Math.min(from.rightX, bounds.right);
    const liftX = Math.min(
        bounds.right - width / 2 - 1,
        Math.max(endX - width / 2 - EDGE_CLEAR, Math.min(endX, (Math.max(from.leftX, bounds.left) + endX) / 2)),
    );
    const edges = { bounds, dropX, liftX };

    if (from.off !== undefined || to.off !== undefined) {
        return routeOutOfView(from, to, { width, halfH, headLen, runOut, ySrc, y2, x1, neckX, approachX, forward, arrival, edges, riser: options.riser, corners: options.corners });
    }

    // One row by the two elements' centre lines: two ports on one row stand apart, and the link is still one row's.
    const sameRowLink = Math.abs((from.top + from.bottom) / 2 - (to.top + to.bottom) / 2) < 0.5;
    const dy = y2 - ySrc;
    const head = arrival;
    // A one-row link's caption, and an S's: its planned place, else the route's own.
    const plannedCaption = options.caption === undefined ? undefined : options.caption + CAPTION_DROP;

    if (sameRowLink) {
        // ── Same-row: never a loop ──
        if (x2 - x1 >= headLen + 2) {
            // A straight centered feed — the run's output flows directly
            // into the next run. Out of one port into another at a different
            // height, it steps across before its approach into the head.
            const stepX = Math.min(neckX - 1, Math.max(x1 + 1, neckX - runOut));
            return {
                route: "feed",
                stroke: Math.abs(ySrc - y2) < 0.5
                    ? `M ${f(x1)} ${f(ySrc)} L ${f(neckX)} ${f(y2)}`
                    : rounded([[x1, ySrc], [stepX, ySrc], [stepX, y2], [neckX, y2]], CORNER_R),
                head, tail: "", width,
                lx: (x1 + neckX) / 2, ly: plannedCaption ?? from.top - 6, anchor: "middle",
            };
        }
        // Overlapping/backward on one row: the runoff grammar — a squared
        // stub exits A's end; the arrival (approach + head) marks B's start.
        // The connection is implied, never drawn through the bars; the stubs
        // are cased where they sit on one. At the plot's end the exit stub
        // lifts off A's top at its end; at its start the arrival drops onto
        // B's top at its start.
        const lift = x1 + runOut > bounds.right;
        const drop = x2 - headLen - runOut < bounds.left;
        return {
            route: "runoff",
            stroke: (lift
                ? `M ${f(liftX)} ${f(from.top)} L ${f(liftX)} ${f(from.top - runOut)}`
                : `M ${f(x1)} ${f(ySrc)} L ${f(x1 + runOut)} ${f(ySrc)}`)
                + (drop
                    ? ` M ${f(dropX)} ${f(to.top - headLen - runOut)} L ${f(dropX)} ${f(to.top - headLen)}`
                    : ` M ${f(x2 - headLen - runOut)} ${f(y2)} L ${f(neckX)} ${f(y2)}`),
            head: drop ? arrow(dropX, to.top - headLen, dropX, to.top, halfH) : head,
            tail: "", width,
            lx: (x1 + x2) / 2, ly: plannedCaption ?? from.top - 6, anchor: "middle",
        };
    }

    if (forward) {
        // ── The metro-S (causal, destination starts after the source ends) ──
        const rad = Math.min(CORNER_R, options.riser !== undefined ? CORNER_R : (approachX - x1 - runOut) / 2, Math.abs(dy) / 2);
        const r1 = Math.min(rad, options.corners?.exit ?? rad), r2 = Math.min(rad, options.corners?.entry ?? rad);
        const sgn = dy > 0 ? 1 : -1;
        const xV = options.riser ?? approachX - rad;
        const sweep1 = sgn === 1 ? 1 : 0;
        return {
            route: "s",
            stroke: `M ${f(x1)} ${f(ySrc)}`
                + ` L ${f(xV - r1)} ${f(ySrc)}`
                + ` A ${f(r1)} ${f(r1)} 0 0 ${sweep1} ${f(xV)} ${f(ySrc + sgn * r1)}`
                + (Math.abs(dy) - r1 - r2 > 0.5 ? ` L ${f(xV)} ${f(y2 - sgn * r2)}` : "")
                + ` A ${f(r2)} ${f(r2)} 0 0 ${1 - sweep1} ${f(xV + r2)} ${f(y2)}`
                + ` L ${f(neckX)} ${f(y2)}`,
            head, tail: "", width,
            // The caption on the riser: at mid-height, or where it crosses the band planned for it.
            lx: xV, ly: plannedCaption ?? (ySrc + y2) / 2 + CAPTION_DROP, anchor: "middle",
        };
    }

    // ── The loopback (abutting / overlapping / containing / backward) ──
    // Exit right, turn toward the destination row, travel LEFT along the
    // lane, turn into the destination's start. Each U-turn is corner →
    // vertical straight → corner at CORNER_R, degenerating to a semicircle
    // when the rows are adjacent. The lane is the track planned for it; else
    // the rule on the destination row's source-facing side, where the row is
    // known — never across a bar of a row between; else halfway between.
    const yLane = options.lane ?? (to.row !== undefined ? (y2 > ySrc ? to.row.top : to.row.bottom) : (ySrc + y2) / 2);
    // The exit-side turn (toward the lane) and the entry-side turn (lane
    // into B) — each clamps its corner to half its own drop.
    const sgnA = yLane > ySrc ? 1 : -1;
    const sgnB = y2 >= yLane ? 1 : -1;
    const dropA = Math.abs(yLane - ySrc);
    const dropB = Math.abs(y2 - yLane);
    const rA = Math.min(CORNER_R, dropA / 2);
    const rB = Math.min(CORNER_R, dropB / 2);
    const xC = approachX;
    const xR = exitTurnX(x1, runOut, approachX);
    // At the plot's edges: an exit with no room to turn before the plot's end
    // lifts off the source's edge at its end; an entry with no room to turn
    // after the plot's start drops onto the destination's edge at its start.
    // The lane then runs between the two facing edges — the head's base where
    // it drops.
    const lift = xR + CORNER_R + width / 2 + EDGE_CLEAR > bounds.right;
    const drop = xC - CORNER_R - width / 2 - EDGE_CLEAR < bounds.left;
    if (lift || drop) {
        const sgn = y2 > ySrc ? 1 : -1;
        const srcFacing = sgn > 0 ? from.bottom : from.top;
        const dstFacing = sgn > 0 ? to.top : to.bottom;
        const headBase = dstFacing - sgn * headLen;
        // The lane's last turn ends at the head's base where it drops, else at the destination's facing edge: a planned
        // lane between the source's facing edge and there is taken, any other is not.
        const stop = drop ? headBase : dstFacing;
        const planned = options.lane !== undefined && sgn * (options.lane - srcFacing) > 0 && sgn * (stop - options.lane) > 0 ? options.lane : undefined;
        const lane = planned ?? (srcFacing + stop) / 2;
        const exitR = Math.min(CORNER_R, Math.abs(lane - ySrc) / 2);
        const entryR = Math.min(CORNER_R, Math.abs(y2 - lane) / 2);
        const laneFrom = lift ? liftX : xR + exitR;
        const laneTo = drop ? dropX : xC - entryR;
        const points: (readonly [number, number])[] = [
            ...(lift ? [[liftX, srcFacing], [liftX, lane]] as const : [[x1, ySrc], [xR + exitR, ySrc], [xR + exitR, lane]] as const),
            ...(drop ? [[dropX, lane], [dropX, headBase]] as const : [[xC - entryR, lane], [xC - entryR, y2], [neckX, y2]] as const),
        ];
        return {
            route: "loop",
            stroke: rounded(points, CORNER_R),
            head: drop ? arrow(dropX, headBase, dropX, dstFacing, halfH) : head,
            tail: "", width,
            // The caption on the lane, at its middle.
            lx: (laneFrom + laneTo) / 2, ly: lane + CAPTION_DROP, anchor: "middle",
        };
    }
    const s1 = sgnA > 0 ? 1 : 0;
    const s2 = sgnB > 0 ? 0 : 1;
    return {
        route: "loop",
        stroke: `M ${f(x1)} ${f(ySrc)}`
            + ` L ${f(xR)} ${f(ySrc)}`
            + ` A ${f(rA)} ${f(rA)} 0 0 ${s1} ${f(xR + rA)} ${f(ySrc + sgnA * rA)}`
            + (dropA - 2 * rA > 0.5 ? ` L ${f(xR + rA)} ${f(yLane - sgnA * rA)}` : "")
            + ` A ${f(rA)} ${f(rA)} 0 0 ${s1} ${f(xR)} ${f(yLane)}`
            + ` L ${f(xC)} ${f(yLane)}`
            + ` A ${f(rB)} ${f(rB)} 0 0 ${s2} ${f(xC - rB)} ${f(yLane + sgnB * rB)}`
            + (dropB - 2 * rB > 0.5 ? ` L ${f(xC - rB)} ${f(y2 - sgnB * rB)}` : "")
            + ` A ${f(rB)} ${f(rB)} 0 0 ${s2} ${f(xC)} ${f(y2)}`
            + ` L ${f(neckX)} ${f(y2)}`,
        head, tail: "", width,
        // The caption on the lane, at its middle — on its paper knockout.
        lx: (xR + xC) / 2,
        ly: yLane + CAPTION_DROP,
        anchor: "middle",
    };
}

/** Where the loopback's exit-side turn begins — past the run-out, and clear
 *  of the approach it runs back to. */
function exitTurnX(x1: number, runOut: number, approachX: number): number {
    return Math.max(x1 + runOut, approachX + 2);
}

/**
 * Whether a link between two rows draws the metro-S: its destination starts
 * far enough past its source's end for a head, two run-outs and the least gap
 * (34px). Else it is a loopback. What a host that plans its links' lanes asks
 * before it routes them (`lanes.ts`).
 *
 * @param sourceEnd - The source's end, across the page
 * @param destinationStart - The destination's start, across the page
 * @returns Whether it is an S
 */
export function ribbonForward(sourceEnd: number, destinationStart: number): boolean {
    const approachX = destinationStart - HEAD_LEN - RUN_OUT;
    return approachX - sourceEnd >= RUN_OUT + MIN_S_GAP;
}

/**
 * Where a loopback's two risers stand across the page, at their full corner:
 * its exit's, past the source's end, and its entry's, before the destination's
 * start. Its lane runs between them — what a band's tracks are ordered by, so
 * no riser crosses another link's lane (`lanes.ts`).
 *
 * @param sourceEnd - The source's end, across the page
 * @param destinationStart - The destination's start, across the page
 * @returns The two risers' x
 */
export function loopRisers(sourceEnd: number, destinationStart: number): { exit: number; entry: number } {
    const approachX = destinationStart - HEAD_LEN - RUN_OUT;
    return { exit: exitTurnX(sourceEnd, RUN_OUT, approachX) + CORNER_R, entry: approachX - CORNER_R };
}

/** The shared measures {@link routeRibbon} hands its out-of-view cases. */
interface RouteMeasures {
    width: number;
    halfH: number;
    headLen: number;
    runOut: number;
    ySrc: number;
    y2: number;
    x1: number;
    neckX: number;
    approachX: number;
    forward: boolean;
    arrival: string;
    /** The plot's edges, and where a drop lands and a lift leaves. */
    edges: { bounds: RibbonBounds; dropX: number; liftX: number };
    /** The riser its host stands it on, and the corners it leaves ({@link RibbonRouteOptions}). */
    riser: number | undefined;
    corners: RibbonRouteOptions["corners"];
}

/** The out-of-view cases — see the module doc. */
function routeOutOfView(from: RibbonEnd, to: RibbonEnd, m: RouteMeasures): RibbonPath {
    const { width, halfH, headLen, runOut, ySrc, y2, x1, neckX, approachX, forward, arrival, edges, riser, corners } = m;
    const { bounds, dropX, liftX } = edges;
    // A vertical with a head on it keeps the head inside the plot.
    const inside = (x: number) => Math.max(bounds.left + halfH + EDGE_CLEAR, Math.min(bounds.right - halfH - EDGE_CLEAR, x));
    // The edge an out-of-view end sits on, and which way is "toward its row".
    const edgeOf = (end: RibbonEnd): number => (end.off === "above" ? end.top : end.bottom);
    const outward = (end: RibbonEnd): number => (end.off === "above" ? -1 : 1);

    if (from.off !== undefined && to.off !== undefined) {
        // ── Both out of view, on opposite sides: ONE vertical band across the
        // view, a stub at each edge. It stands where the destination's riser
        // would (forward) or the loopback's first turn would (otherwise),
        // inside the plot.
        const xV = inside(forward ? approachX - CORNER_R : exitTurnX(x1, runOut, approachX) + CORNER_R);
        const yA = edgeOf(from);
        const yB = edgeOf(to);
        const sgn = yB > yA ? 1 : -1;
        const yStart = yA + sgn * headLen;
        const yEnd = yB - sgn * headLen;
        return {
            route: "band",
            stroke: `M ${f(xV)} ${f(yStart)} L ${f(xV)} ${f(yEnd)}`,
            head: arrow(xV, yEnd, xV, yB, halfH),
            tail: arrow(xV, yStart, xV, yA, halfH),
            width,
            // The caption on the band, at mid-height.
            lx: xV, ly: (yStart + yEnd) / 2 + CAPTION_DROP, anchor: "middle",
        };
    }

    if (to.off !== undefined) {
        // ── The destination out of view: exit the source's end, turn toward
        // the edge where the riser would stand, and run out of view.
        const sgn = outward(to);
        const edge = edgeOf(to);
        const drop = Math.abs(edge - ySrc);
        // A forward turn must still leave the source its full run-out (the
        // metro-S's own clamp); every turn fits the drop before the stub.
        // On its host's riser, what the channel leaves it.
        const room = riser !== undefined ? corners?.exit ?? CORNER_R : forward ? (approachX - x1 - runOut) / 2 : CORNER_R;
        const rad = Math.min(CORNER_R, room, Math.max(0, (drop - headLen) / 2));
        const xV = riser ?? (forward ? approachX - rad : exitTurnX(x1, runOut, approachX) + rad);
        if (xV + halfH + EDGE_CLEAR > bounds.right) {
            // No room to turn before the plot's end: lift straight off the
            // source's edge at its end, out of view. The head is a whole head
            // whatever the room (#1680's review): nearer the view's edge than
            // one, it stands back over the source's edge.
            const lifted = Math.min(liftX, bounds.right - halfH - EDGE_CLEAR);
            const facing = sgn > 0 ? from.bottom : from.top;
            const base = edge - sgn * headLen;
            const neck = sgn * (base - facing) > 0 ? base : facing;
            return {
                route: "stub",
                stroke: `M ${f(lifted)} ${f(facing)} L ${f(lifted)} ${f(neck)}`,
                head: arrow(lifted, base, lifted, edge, halfH),
                tail: "",
                width,
                lx: lifted, ly: (facing + neck) / 2 + CAPTION_DROP, anchor: "middle",
            };
        }
        // The vertical run stops where the stub's base begins — never past
        // the source's own port, however close the row is to the edge. The
        // head is a whole head whatever the room (#1680's review): a port
        // nearer the view's edge than one — the lower of two that spread at
        // one end — has its head stand back over its run's end.
        const base = edge - sgn * headLen;
        const yNeck = sgn * (base - ySrc) > rad ? base : ySrc + sgn * rad;
        return {
            route: "stub",
            stroke: `M ${f(x1)} ${f(ySrc)}`
                + ` L ${f(xV - rad)} ${f(ySrc)}`
                + ` A ${f(rad)} ${f(rad)} 0 0 ${sgn === 1 ? 1 : 0} ${f(xV)} ${f(ySrc + sgn * rad)}`
                + ` L ${f(xV)} ${f(yNeck)}`,
            head: arrow(xV, base, xV, edge, halfH),
            tail: "",
            width,
            // The caption on the stub's riser, at mid-height.
            lx: xV, ly: (ySrc + sgn * rad + yNeck) / 2 + CAPTION_DROP, anchor: "middle",
        };
    }

    // ── The source out of view: enter from its edge down (or up) the
    // destination's riser, turn into the approach, and arrive as usual.
    const sgnIn = -outward(from);
    const edge = edgeOf(from);
    const drop = Math.abs(y2 - edge);
    const rad = Math.min(CORNER_R, corners?.entry ?? CORNER_R, Math.max(0, (drop - headLen) / 2));
    const xV = riser ?? approachX - rad;
    if (xV - halfH - EDGE_CLEAR < bounds.left) {
        // No room to turn after the plot's start: come straight down (or up)
        // onto the destination's edge at its start.
        const dropped = Math.max(dropX, bounds.left + halfH + EDGE_CLEAR);
        const facing = sgnIn > 0 ? to.top : to.bottom;
        const base = facing - sgnIn * headLen;
        // Each stub a whole head whatever the room (#1680's review): the run between them, where there is one.
        const tailBase = edge + sgnIn * headLen;
        const start = sgnIn * (base - tailBase) >= 0 ? tailBase : base;
        return {
            route: "stub",
            stroke: `M ${f(dropped)} ${f(start)} L ${f(dropped)} ${f(base)}`,
            head: arrow(dropped, base, dropped, facing, halfH),
            tail: arrow(dropped, tailBase, dropped, edge, halfH),
            width,
            lx: dropped, ly: (start + base) / 2 + CAPTION_DROP, anchor: "middle",
        };
    }
    // The stub a whole head whatever the room (#1680's review): nearer the port than one, it stands over the riser.
    const tailBase = edge + sgnIn * headLen;
    const yStart = sgnIn * (y2 - sgnIn * rad - tailBase) >= 0 ? tailBase : y2 - sgnIn * rad;
    return {
        route: "stub",
        stroke: `M ${f(xV)} ${f(yStart)}`
            + ` L ${f(xV)} ${f(y2 - sgnIn * rad)}`
            + ` A ${f(rad)} ${f(rad)} 0 0 ${sgnIn === 1 ? 0 : 1} ${f(xV + rad)} ${f(y2)}`
            + ` L ${f(neckX)} ${f(y2)}`,
        head: arrival,
        tail: arrow(xV, tailBase, xV, edge, halfH),
        width,
        // The caption on the riser it enters down, at mid-height.
        lx: xV, ly: (yStart + y2 - sgnIn * rad) / 2 + CAPTION_DROP, anchor: "middle",
    };
}
