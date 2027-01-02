/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The canvas's dots (#1393, ruled 26 Oct 2026, "Legible dots"): what each is
 * made of, and how thousands draw as a few paths — every dot drawn alike in
 * one, whatever the number of them.
 *
 * With nothing colouring them a dot is its tone in a ring of paper, and a
 * tentative one an open ring. While Colour by is on (east-workspace#2172) a
 * dot takes its item's colour, and says by its edge what its tone did:
 *
 * | | At rest | Warm or hot |
 * |---|---|---|
 * | A value | The colour, in its ring of paper | The colour, edged in the alarm's tone |
 * | A number | Its step, edged in `border.strong` | Its step, edged in the alarm's tone |
 * | No value | Hollow, edged in `border.strong` | Hollow, edged in the alarm's tone |
 * | Tentative | Its ring in the colour, that edge outside it | The same |
 *
 * A named pin's dot is the same, at a pin's size, but on a number's step,
 * which is the pin's own fill: there a dot says an alarm or a tentative one,
 * and nothing else has one.
 *
 * Pure, and free of React, Chakra and the DOM. Unit-tested in `item-colors.test.ts`.
 *
 * @packageDocumentation
 */

import type { ItemPaint } from "./item-paints";
import { MARKER_DOT_RADIUS } from "./markers";
import { PIN_DOT_W } from "./model";

/** A circle about a dot's centre, in px: filled, or stroked along its radius at its width. */
export interface DotShape {
    readonly radius: number;
    /** Its line's width; `0` for a filled one. */
    readonly width: number;
}

/** The width of a filled dot's ring of paper, and of an alarm's edge, in px. */
const EDGE_PX = 1.5;
/** The width of an open dot's ring — a status drawn as a ring — in px. */
const RING_PX = 2;
/** How far a colour reaches under the edge drawn beside it, in px: half the edge's rule, so nothing shows between the two. */
const UNDER_PX = 0.5;

/** A filled dot's ring of paper: from half of it inside its edge to half outside. */
export const DOT_PAPER: DotShape = { radius: MARKER_DOT_RADIUS, width: EDGE_PX };
/**
 * A filled dot's colour: what its ring of paper leaves of it, so a dot drawn on its own is its colour within its ring as it
 * ever was, whichever is drawn first.
 */
export const DOT_COLOR: DotShape = { radius: MARKER_DOT_RADIUS - EDGE_PX / 2, width: 0 };
/** An open dot's ring. */
export const DOT_RING: DotShape = { radius: MARKER_DOT_RADIUS, width: RING_PX };
/** An open dot's inside. */
export const DOT_INSIDE: DotShape = { radius: MARKER_DOT_RADIUS, width: 0 };

/** A dot's whole size, which its tone's severity is drawn as on its own: what a dot no batch holds is filled at. */
const ROUND = MARKER_DOT_RADIUS;
/** A coloured dot's colour under a 1px edge, or under an alarm's. */
const EDGED_COLOR: DotShape = { radius: ROUND - UNDER_PX, width: 0 };
/** A 1px edge drawn under the colour it stands about, which covers its inner half a px. */
const LINE_UNDER: DotShape = { radius: ROUND - UNDER_PX / 2, width: 1 + UNDER_PX };
/** A hollow dot's 1px edge. */
const HOLLOW: DotShape = { radius: ROUND, width: 1 };
/** An alarm's edge: where a filled dot's ring of paper stands. */
const ALARM = DOT_PAPER;
/** Where an open dot's ring ends. */
const RING_OUT = ROUND + RING_PX / 2;
/** The edges outside an open dot's ring: its paper, and a number's 1px, each drawn under the ring; and an alarm's. */
const RING_PAPER: DotShape = { radius: RING_OUT + (EDGE_PX - UNDER_PX) / 2, width: EDGE_PX + UNDER_PX };
const RING_LINE: DotShape = { radius: RING_OUT + (1 - UNDER_PX) / 2, width: 1 + UNDER_PX };
const RING_ALARM: DotShape = { radius: RING_OUT + EDGE_PX / 2, width: EDGE_PX };

/** A named pin's dot, in px: its colour, its open ring, its hollow's 1px edge, and the edge outside any of them. */
const PIN_ROUND = PIN_DOT_W / 2;
const PIN_COLOR: DotShape = { radius: PIN_ROUND, width: 0 };
const PIN_RING: DotShape = { radius: PIN_ROUND - EDGE_PX / 2, width: EDGE_PX };
const PIN_HOLLOW: DotShape = { radius: PIN_ROUND - 1 / 2, width: 1 };
const PIN_EDGE: DotShape = { radius: PIN_ROUND + EDGE_PX / 2, width: EDGE_PX };
/** The paper a pin's dot stands on, its edge of it among it. */
const PIN_PAPER: DotShape = { radius: PIN_ROUND + EDGE_PX, width: 0 };

/**
 * Where a part of a dot draws among the dots about it, bottom to top: what a
 * neighbour's colour may cover — an open dot's inside, a ring of paper — then,
 * in its severity's layer, an edge under its colour, its colour, its ring, and
 * an alarm's edge, which no colour of its layer covers.
 */
export type DotPlace = "inside" | "paper" | "under" | "color" | "ring" | "edge";

/** One part of a dot: where it draws, its circle and its colour, as its words. */
export interface DotPart {
    readonly place: DotPlace;
    readonly shape: DotShape;
    readonly style: string;
}

/** What a coloured dot is drawn in beside its item's colour, each as its words. */
export interface DotInks {
    /** The paper: `bg.surface`. */
    readonly paper: string;
    /** A number's and a hollow dot's edge: `border.strong`. */
    readonly line: string;
}

/**
 * A coloured item's dot (see the module docs), its parts bottom to top.
 *
 * @param paint - The item's colour
 * @param ring - Whether it is an open ring, as a tentative one is
 * @param alarm - Its alarm's tone, as its words: warm's or hot's; `undefined` for neither
 * @param inks - The paper and the edge's rule
 * @returns Its parts
 */
export function coloredDot(paint: ItemPaint, ring: boolean, alarm: string | undefined, inks: DotInks): readonly DotPart[] {
    const color = paint.form === "unset" ? inks.line : paint.color;
    if (ring) {
        const edge: DotPart[] = alarm !== undefined ? [{ place: "edge", shape: RING_ALARM, style: alarm }]
            : paint.form === "value" ? [{ place: "paper", shape: RING_PAPER, style: inks.paper }]
                // A hollow one's ring is its edge.
                : paint.form === "step" ? [{ place: "under", shape: RING_LINE, style: inks.line }] : [];
        return inOrder([{ place: "inside", shape: DOT_INSIDE, style: inks.paper }, { place: "ring", shape: DOT_RING, style: color }, ...edge]);
    }
    if (paint.form === "unset") {
        return [{ place: "inside", shape: DOT_INSIDE, style: inks.paper }, { place: "ring", ...(alarm === undefined ? { shape: HOLLOW, style: inks.line } : { shape: ALARM, style: alarm }) }];
    }
    if (alarm !== undefined) return [{ place: "color", shape: EDGED_COLOR, style: color }, { place: "edge", shape: ALARM, style: alarm }];
    return paint.form === "value" ? [{ place: "paper", shape: DOT_PAPER, style: inks.paper }, { place: "color", shape: DOT_COLOR, style: color }]
        : [{ place: "under", shape: LINE_UNDER, style: inks.line }, { place: "color", shape: EDGED_COLOR, style: color }];
}

/**
 * A coloured item's named pin's dot (see the module docs), its parts bottom to
 * top.
 *
 * @param paint - The item's colour
 * @param ring - Whether it is an open ring, as a tentative one is
 * @param alarm - Its alarm's tone, as its words; `undefined` for neither warm nor hot
 * @param inks - The paper and the edge's rule
 * @returns Its parts; none for a number's that is neither warm, hot nor tentative
 */
export function coloredPinDot(paint: ItemPaint, ring: boolean, alarm: string | undefined, inks: DotInks): readonly DotPart[] {
    const paper: DotPart = { place: "inside", shape: PIN_PAPER, style: inks.paper };
    if (paint.form === "step") {
        // On a step the alarm is the dot itself, its tone in an edge of paper; a tentative one's ring is in the words' ink.
        if (alarm !== undefined) return [paper, ring ? { place: "ring", shape: PIN_RING, style: alarm } : { place: "color", shape: PIN_COLOR, style: alarm }];
        return ring ? [{ place: "ring", shape: PIN_RING, style: paint.ink }] : [];
    }
    const color = paint.form === "unset" ? inks.line : paint.color;
    const dot: DotPart = ring ? { place: "ring", shape: PIN_RING, style: color }
        : paint.form === "unset" ? { place: "ring", shape: PIN_HOLLOW, style: color } : { place: "color", shape: PIN_COLOR, style: color };
    if (alarm === undefined) return [paper, dot];
    // A hollow one that is no ring is edged by its alarm alone.
    const edge: DotPart = { place: "edge", shape: PIN_EDGE, style: alarm };
    return paint.form === "unset" && !ring ? [paper, edge] : [paper, dot, edge];
}

const PLACES: readonly DotPlace[] = ["inside", "paper", "under", "color", "ring", "edge"];

/** A dot's parts, bottom to top. */
const inOrder = (parts: readonly DotPart[]): readonly DotPart[] => [...parts].sort((a, b) => PLACES.indexOf(a.place) - PLACES.indexOf(b.place));

/**
 * How far a dot's parts reach from its centre, in px (invariant 9): what a tap
 * lands on it by, where dots overlap.
 *
 * @param parts - Its parts
 * @returns Its reach
 */
export function dotReach(parts: readonly DotPart[]): number {
    return Math.max(...parts.map(({ shape }) => shape.radius + shape.width / 2));
}

/** One look's dots: their centres in screen px, as `x, y, x, y, …`, and their items' ids, in the order they came. */
interface DotRun {
    readonly centres: number[];
    readonly ids: string[];
}

/** Dots drawn alike: by their colour's words, then their circle, then their alpha, each look's in the order they came. */
export type DotBatch = Map<string, Map<DotShape, Map<number, DotRun>>>;

/**
 * Adds a dot to the look it draws in.
 *
 * @param batch - The looks so far
 * @param style - Its colour, as its words
 * @param shape - Its circle: one of this module's, the same object for every dot drawn alike
 * @param alpha - Its alpha
 * @param x - Its centre, across
 * @param y - Its centre, down
 * @param id - Its item's id
 */
export function batchDot(batch: DotBatch, style: string, shape: DotShape, alpha: number, x: number, y: number, id: string): void {
    let shapes = batch.get(style);
    if (shapes === undefined) batch.set(style, shapes = new Map());
    let alphas = shapes.get(shape);
    if (alphas === undefined) shapes.set(shape, alphas = new Map());
    const run = alphas.get(alpha);
    if (run === undefined) alphas.set(alpha, { centres: [x, y], ids: [id] });
    else { run.centres.push(x, y); run.ids.push(id); }
}

/**
 * Draws each look's dots as one path, whatever the number of them. The caller
 * saves and restores the context about it.
 *
 * @param ctx - The context
 * @param batch - The looks
 */
export function paintDots(ctx: CanvasRenderingContext2D, batch: DotBatch): void {
    for (const [style, shapes] of batch) {
        for (const [{ radius, width }, alphas] of shapes) {
            for (const [alpha, { centres }] of alphas) {
                ctx.globalAlpha = alpha;
                if (width === 0) ctx.fillStyle = style;
                else { ctx.strokeStyle = style; ctx.lineWidth = width; }
                ctx.beginPath();
                for (let i = 0; i < centres.length; i += 2) {
                    const x = centres[i]!, y = centres[i + 1]!;
                    ctx.moveTo(x + radius, y);
                    ctx.arc(x, y, radius, 0, Math.PI * 2);
                }
                if (width === 0) ctx.fill();
                else ctx.stroke();
            }
        }
    }
}

/**
 * Draws one dot's parts about its centre, bottom to top, in the context's
 * alpha.
 *
 * @param ctx - The context
 * @param parts - Its parts
 * @param x - Its centre, across
 * @param y - Its centre, down
 */
export function paintDot(ctx: CanvasRenderingContext2D, parts: readonly DotPart[], x: number, y: number): void {
    for (const { shape: { radius, width }, style } of parts) {
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        if (width === 0) { ctx.fillStyle = style; ctx.fill(); }
        else { ctx.strokeStyle = style; ctx.lineWidth = width; ctx.stroke(); }
    }
}

/**
 * Whether one of some dots is the last a batch draws.
 *
 * @param batch - The looks, in the order they draw
 * @param ids - The dots, by their items' ids
 * @returns The last of them it draws; `undefined` for none
 */
export function lastDrawn(batch: DotBatch, ids: ReadonlySet<string>): string | undefined {
    let last: string | undefined;
    for (const shapes of batch.values()) {
        for (const alphas of shapes.values()) {
            for (const run of alphas.values()) for (const id of run.ids) if (ids.has(id)) last = id;
        }
    }
    return last;
}
