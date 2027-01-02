/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the paint layer's tests read it by (test use): a 2D context that
 * records what each stroke and fill draws, a palette whose every role is its
 * own colour, and what a page shows at a point of what was drawn.
 *
 * @packageDocumentation
 */

import type { RGB, SchematicPalette } from "./paint";

/** A segment of a path as a context traced it: a move, a line, an arc with its sweep, or a close. */
export type Segment =
    | { readonly op: "moveTo" | "lineTo"; readonly x: number; readonly y: number }
    | { readonly op: "arc"; readonly x: number; readonly y: number; readonly r: number; readonly start: number; readonly end: number; readonly anticlockwise: boolean }
    | { readonly op: "closePath" };

/**
 * One stroke or fill as a context drew it: its style, its width, its dash, its alpha, the arcs and the rounded boxes its
 * path holds, and its path's segments — a rect drawn straight, `fillRect` or `strokeRect`, holding none.
 */
export interface Drawn {
    readonly op: "stroke" | "fill";
    readonly style: string;
    readonly width: number;
    readonly dash: readonly number[];
    readonly alpha: number;
    readonly arcs: readonly { readonly x: number; readonly y: number; readonly r: number }[];
    readonly pills: readonly { readonly x: number; readonly y: number; readonly w: number; readonly h: number }[];
    readonly path: readonly Segment[];
}

/** A text as a context drew it: its words, where, and its style. */
export interface Text {
    readonly text: string;
    readonly x: number;
    readonly y: number;
    readonly style: string;
}

/** A text as a context shaped it — drawn or measured — and the `textRendering` it was shaped in. */
export interface Shaped {
    readonly op: "fill" | "measure";
    readonly text: string;
    readonly rendering: string;
}

/**
 * A Canvas2D context that records each stroke and fill, and each text: what the paint layer drew, without pixels — and,
 * for each text, how many strokes and fills were drawn before it (`textsAt`), and each text drawn or measured with the
 * `textRendering` it was shaped in (`shaped`).
 */
export function recorder(): { ctx: CanvasRenderingContext2D; drawn: Drawn[]; texts: Text[]; textsAt: number[]; shaped: Shaped[] } {
    const drawn: Drawn[] = [];
    const texts: Text[] = [];
    const textsAt: number[] = [];
    const shaped: Shaped[] = [];
    let state = { strokeStyle: "", fillStyle: "", lineWidth: 1, globalAlpha: 1, dash: [] as number[], textRendering: "auto" };
    const saved: (typeof state)[] = [];
    let arcs: { x: number; y: number; r: number }[] = [];
    let pills: { x: number; y: number; w: number; h: number }[] = [];
    let path: Segment[] = [];
    // A rect drawn straight — `fillRect`, `strokeRect` — draws nothing of the path.
    const record = (op: "stroke" | "fill", traced = true) => drawn.push({
        op, style: op === "stroke" ? state.strokeStyle : state.fillStyle, width: state.lineWidth, dash: [...state.dash], alpha: state.globalAlpha,
        arcs: traced ? [...arcs] : [], pills: traced ? [...pills] : [], path: traced ? [...path] : [],
    });
    const ctx = {
        canvas: { width: 300, height: 200 },
        get strokeStyle() { return state.strokeStyle; }, set strokeStyle(v: string) { state.strokeStyle = v; },
        get fillStyle() { return state.fillStyle; }, set fillStyle(v: string) { state.fillStyle = v; },
        get lineWidth() { return state.lineWidth; }, set lineWidth(v: number) { state.lineWidth = v; },
        get globalAlpha() { return state.globalAlpha; }, set globalAlpha(v: number) { state.globalAlpha = v; },
        get textRendering() { return state.textRendering; }, set textRendering(v: string) { state.textRendering = v; },
        lineJoin: "miter", lineCap: "butt", font: "", textAlign: "start", textBaseline: "alphabetic", lineDashOffset: 0,
        save() { saved.push({ ...state, dash: [...state.dash] }); },
        restore() { state = saved.pop() ?? state; },
        setLineDash(dash: number[]) { state.dash = [...dash]; },
        setTransform() {}, clearRect() {}, clip() {},
        beginPath() { arcs = []; pills = []; path = []; },
        moveTo(x: number, y: number) { path.push({ op: "moveTo", x, y }); },
        lineTo(x: number, y: number) { path.push({ op: "lineTo", x, y }); },
        closePath() { path.push({ op: "closePath" }); },
        arcTo() {}, quadraticCurveTo() {}, rect() {},
        roundRect(x: number, y: number, w: number, h: number) { pills.push({ x, y, w, h }); },
        arc(x: number, y: number, r: number, start: number, end: number, anticlockwise = false) {
            arcs.push({ x, y, r });
            path.push({ op: "arc", x, y, r, start, end, anticlockwise });
        },
        stroke() { record("stroke"); },
        fill() { record("fill"); },
        strokeRect() { record("stroke", false); },
        fillRect() { record("fill", false); },
        fillText(text: string, x: number, y: number) {
            texts.push({ text, x, y, style: state.fillStyle });
            textsAt.push(drawn.length);
            shaped.push({ op: "fill", text, rendering: state.textRendering });
        },
        measureText(text: string) {
            shaped.push({ op: "measure", text, rendering: state.textRendering });
            return { width: text.length * 6 };
        },
    };
    return { ctx: ctx as unknown as CanvasRenderingContext2D, drawn, texts, textsAt, shaped };
}

/** The links' look, each part a colour of its own (#1403). */
export const LINKS: SchematicPalette["links"] = {
    casing: "link-paper", ink: "link-ink", strong: "link-strong", ring: "link-ring", ringWidth: 1, knockout: "link-knockout", outline: "link-outline",
    caption: "link-caption", captionFont: "500 10px mono", preview: "link-preview", previewWidth: 3, was: "link-was", wasWidth: 1.5,
};

/** A palette whose every role is its own colour: the brand's line `rgb(10,20,30)`, its wash `rgb(40,50,60)`; the links' look each part's own. */
export const PALETTE: SchematicPalette = (() => {
    const roles = ["brandMark", "brandSolid", "brandTint", "fg", "fgStrong", "fgMuted", "fgSubtle", "fgFaint", "bgSurface", "bgCanvas",
        "borderSubtle", "borderStrong", "statusPos", "statusNeg", "statusWarn", "statusInfo", "heat1", "heat2", "heat3", "heat4", "heat5", "bgSubtle"] as const;
    const palette = Object.fromEntries(roles.map((role, i): [string, RGB] => [role, [i, i, i]])) as unknown as SchematicPalette;
    return { ...palette, brandSolid: [10, 20, 30], brandTint: [40, 50, 60], labelFont: "10px mono", eyebrowFont: "9px mono", links: LINKS };
})();

/**
 * What is seen at a point of what was drawn: the last stroke or fill of a circle or a rounded box that covers it.
 *
 * @param drawn - What was drawn, in order
 * @param x - The point, across
 * @param y - The point, down
 * @returns Its colour, as its words; `undefined` where nothing covers it
 */
export function seenAt(drawn: readonly Drawn[], x: number, y: number): string | undefined {
    let seen: string | undefined;
    for (const d of drawn) {
        const arcs = d.arcs.some((arc) => {
            const from = Math.hypot(x - arc.x, y - arc.y);
            return d.op === "fill" ? from <= arc.r : Math.abs(from - arc.r) <= d.width / 2;
        });
        const pills = d.op === "fill" && d.pills.some((pill) => x >= pill.x && x <= pill.x + pill.w && y >= pill.y && y <= pill.y + pill.h);
        if (arcs || pills) seen = d.style;
    }
    return seen;
}
