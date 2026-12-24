/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The link router's case table (#818, #1258) — `Plan links.html`'s, number
 * for number. Each case draws one link of weight 4 (40 t of a 96 t family)
 * between 20px bars centred on rows at 16, 49 and 81 of a 96px view, and
 * checks its stroke, its head and where its caption's text is centred
 * against the spec's figure. Then the weights' heads, and the corners that
 * clamp to the drop.
 */

import { describe, test, expect } from "vitest";
import { routeRibbon, type RibbonBounds, type RibbonEnd, type RibbonPath, type RibbonRoute } from "./geometry.js";

/** One path command and its numbers. */
interface Cmd {
    c: string;
    n: number[];
}

/** Parse path data — this router's or the spec's — into its commands. */
function parse(d: string): Cmd[] {
    return [...d.matchAll(/([MLHVAZ])([^MLHVAZ]*)/g)].map((m) => ({
        c: m[1]!,
        n: m[2]!.trim() === "" ? [] : m[2]!.trim().split(/[\s,]+/).map(Number),
    }));
}

/** Whether two paths draw the same commands, each number within a twentieth of a pixel. */
function samePath(got: string, want: string): boolean {
    const a = parse(got);
    const b = parse(want);
    return a.length === b.length && a.every((cmd, i) => cmd.c === b[i]!.c
        && cmd.n.length === b[i]!.n.length && cmd.n.every((v, j) => Math.abs(v - b[i]!.n[j]!) <= 0.05));
}

/** Expect a routed link to draw the spec's figure, and to name it. */
function expectFigure(r: RibbonPath, want: { route: RibbonRoute; stroke: string; head: string; tail?: string; caption: [number, number] }) {
    expect(r.route).toBe(want.route);
    expect(samePath(r.stroke, want.stroke), `stroke ${r.stroke} ≠ ${want.stroke}`).toBe(true);
    expect(samePath(r.head, want.head), `head ${r.head} ≠ ${want.head}`).toBe(true);
    if (want.tail === undefined) expect(r.tail).toBe("");
    else expect(samePath(r.tail, want.tail), `tail ${r.tail} ≠ ${want.tail}`).toBe(true);
    expect([r.lx, r.ly]).toEqual(want.caption);
    expect(r.anchor).toBe("middle");
}

/** A 20px bar spanning [x0, x1], centred on y. */
const bar = (x0: number, x1: number, y: number): RibbonEnd => ({ leftX: x0, rightX: x1, top: y - 10, bottom: y + 10 });
/** An end past an edge of the 96px view: on its top edge, or on its bottom edge. */
const above = (x0: number, x1: number): RibbonEnd => ({ leftX: x0, rightX: x1, top: 0, bottom: 20, off: "above" });
const below = (x0: number, x1: number): RibbonEnd => ({ leftX: x0, rightX: x1, top: 76, bottom: 96, off: "below" });
/** The spec's rows' centres. */
const R0 = 16;
const R1 = 49;
const R2 = 81;
/** Every case's weight: 40 t of a 96 t family. */
const W = 4;

describe("routeRibbon — Plan links.html's case table (#818, #1258)", () => {
    test("1 · forward, down: the metro-S — straight out of the end, one riser late, straight into the start; the caption on the riser", () => {
        expectFigure(routeRibbon(bar(16, 110, R0), bar(224, 300, R2), W), {
            route: "s",
            stroke: "M110 16L189 16A8 8 0 0 1 197 24L197 73A8 8 0 0 0 205 81L216 81",
            head: "M216 77L224 81L216 85Z",
            caption: [197, 51.5],
        });
    });

    test("2 · forward, up: the same S, climbing", () => {
        expectFigure(routeRibbon(bar(16, 110, R2), bar(224, 300, R0), W), {
            route: "s",
            stroke: "M110 81L189 81A8 8 0 0 0 197 73L197 24A8 8 0 0 1 205 16L216 16",
            head: "M216 12L224 16L216 20Z",
            caption: [197, 51.5],
        });
    });

    test("3 · backward: the loopback — out past the end, a U-turn onto the lane halfway between the bars, back left, a U-turn into the start; the caption on the lane", () => {
        expectFigure(routeRibbon(bar(60, 250, R0), bar(90, 200, R2), W), {
            route: "loop",
            stroke: "M250 16L261 16A8 8 0 0 1 269 24L269 40.5A8 8 0 0 1 261 48.5L71 48.5A8 8 0 0 0 63 56.5L63 73A8 8 0 0 0 71 81L82 81",
            head: "M82 77L90 81L82 85Z",
            caption: [166, 51.5],
        });
    });

    test("4 · one row, forward: a straight feed between the runs; the caption 6 above the source bar", () => {
        expectFigure(routeRibbon(bar(16, 110, R1), bar(180, 290, R1), W), {
            route: "feed",
            stroke: "M110 49L172 49",
            head: "M172 45L180 49L172 53Z",
            caption: [141, 33],
        });
    });

    test("5 · one row, overlapping: the runoff — an exit stub out of the end and a separate arrival into the start, never through the bars", () => {
        expectFigure(routeRibbon(bar(16, 190, R1), bar(150, 290, R1), W), {
            route: "runoff",
            stroke: "M190 49L201 49M131 49L142 49",
            head: "M142 45L150 49L142 53Z",
            caption: [170, 33],
        });
    });

    test("6 · adjacent rows: each U-turn drops 16.5, so its corners are 8 with no straight between them", () => {
        expectFigure(routeRibbon(bar(60, 250, R0), bar(90, 200, R1), W), {
            route: "loop",
            stroke: "M250 16L261 16A8 8 0 0 1 269 24A8 8 0 0 1 261 32.5L71 32.5A8 8 0 0 0 63 40.5A8 8 0 0 0 71 49L82 49",
            head: "M82 45L90 49L82 53Z",
            caption: [166, 35.5],
        });
    });

    test("7 · destination below the view, forward: it turns where its riser will stand and meets the edge in a stub, tip on the edge; the caption at the run's mid-height", () => {
        expectFigure(routeRibbon(bar(16, 110, R0), below(224, 300), W), {
            route: "stub",
            stroke: "M110 16L189 16A8 8 0 0 1 197 24L197 88",
            head: "M193 88L197 96L201 88Z",
            caption: [197, 59],
        });
    });

    test("8 · destination below the view, backward: it turns where the loopback's first turn stands", () => {
        expectFigure(routeRibbon(bar(60, 250, R0), below(90, 200), W), {
            route: "stub",
            stroke: "M250 16L261 16A8 8 0 0 1 269 24L269 88",
            head: "M265 88L269 96L273 88Z",
            caption: [269, 59],
        });
    });

    test("9 · destination above the view: the stub points up, its tip on the top edge", () => {
        expectFigure(routeRibbon(bar(16, 110, R2), above(224, 300), W), {
            route: "stub",
            stroke: "M110 81L189 81A8 8 0 0 0 197 73L197 8",
            head: "M193 8L197 0L201 8Z",
            caption: [197, 43.5],
        });
    });

    test("10 · source above the view: the link enters down the destination's riser; a stub at the edge points back toward the source", () => {
        expectFigure(routeRibbon(above(16, 110), bar(224, 300, R2), W), {
            route: "stub",
            stroke: "M197 8L197 73A8 8 0 0 0 205 81L216 81",
            head: "M216 77L224 81L216 85Z",
            tail: "M193 8L197 0L201 8Z",
            caption: [197, 43.5],
        });
    });

    test("11 · both out of view, opposite edges: one vertical band where the riser stands, a stub at each edge", () => {
        expectFigure(routeRibbon(above(16, 110), below(224, 300), W), {
            route: "band",
            stroke: "M197 8L197 88",
            head: "M193 88L197 96L201 88Z",
            tail: "M193 8L197 0L201 8Z",
            caption: [197, 51],
        });
    });

    test("on the riser its host stands it on, a link stays on it however little room its corners have: in view, or out of it at either end", () => {
        const on = { riser: 200, corners: { exit: 5, entry: 6 } }, from = bar(16, 110, R0), to = bar(224, 300, R2);
        expect(samePath(routeRibbon(from, to, W, undefined, on).stroke, "M110 16L195 16A5 5 0 0 1 200 21L200 75A6 6 0 0 0 206 81L216 81")).toBe(true);
        // A drop too short for a full corner before the stub, below the view and above it: the riser stands where it does.
        const near = bar(16, 110, 80);
        for (const [a, b] of [[near, below(224, 300)], [from, below(224, 300)]] as const) expect(routeRibbon(a, b, W, undefined, on).head.startsWith("M 196.0 88.0 L 200.0 96.0")).toBe(true);
        expect(routeRibbon(above(16, 110), bar(224, 300, 18), W, undefined, on).tail.startsWith("M 196.0 8.0 L 200.0 0.0")).toBe(true);
    });

    test("12 · the tightest forward gap, out of view: 34 after the end, the least an S takes; the corner shrinks to 2 so the exit keeps its full run-out of 11", () => {
        expectFigure(routeRibbon(bar(16, 110, R0), below(144, 220), W), {
            route: "stub",
            stroke: "M110 16L121 16A2 2 0 0 1 123 18L123 88",
            head: "M119 88L123 96L127 88Z",
            caption: [123, 56],
        });
        // One px tighter is no S: it turns where the loopback's first turn
        // stands, clear of the approach (124 + 2) and a corner past it.
        const tighter = routeRibbon(bar(16, 110, R0), below(143, 220), W);
        expect(tighter.route).toBe("stub");
        expect(parse(tighter.stroke)[1]!.n).toEqual([126, 16]);
        expect(samePath(tighter.head, "M130 88L134 96L138 88Z")).toBe(true);
    });

    test("13 · bar sizes: the weight is the quantity's, not the bar's — each end centres on its own bar", () => {
        const S = {
            route: "s" as const,
            stroke: "M110 16L145 16A8 8 0 0 1 153 24L153 41A8 8 0 0 0 161 49L172 49",
            head: "M172 45L180 49L172 53Z",
            caption: [153, 35.5] as [number, number],
        };
        // Default: a 20px bar.
        const plain = routeRibbon(bar(16, 110, R0), bar(180, 290, R1), W);
        expectFigure(plain, S);
        expect(plain.width).toBe(W);
        // Compact: 16px bars on 24px rows.
        const compact = routeRibbon({ leftX: 16, rightX: 110, top: 4, bottom: 20 }, { leftX: 180, rightX: 290, top: 29, bottom: 45 }, W);
        expectFigure(compact, {
            route: "s",
            stroke: "M110 12L145 12A8 8 0 0 1 153 20L153 29A8 8 0 0 0 161 37L172 37",
            head: "M172 33L180 37L172 41Z",
            caption: [153, 27.5],
        });
        expect(compact.width).toBe(W);
        // A 12px rollup bar, centred where the 20px bar was.
        const rollup = routeRibbon({ leftX: 16, rightX: 110, top: 10, bottom: 22 }, bar(180, 290, R1), W);
        expectFigure(rollup, S);
        expect(rollup.width).toBe(W);
    });

    test("14 · off the window: an end past it lands on the plot's edge — the S into the right edge, and out of the left", () => {
        // The middle row's run starting after the window: its end is the plot's right edge.
        expectFigure(routeRibbon(bar(30, 130, R0), { leftX: 315, rightX: 315, top: 39, bottom: 59 }, W), {
            route: "s",
            stroke: "M130 16L280 16A8 8 0 0 1 288 24L288 41A8 8 0 0 0 296 49L307 49",
            head: "M307 45L315 49L307 53Z",
            caption: [288, 35.5],
        });
        // Its run ending before the window: its start is the plot's left edge.
        expectFigure(routeRibbon({ leftX: 0, rightX: 0, top: 39, bottom: 59 }, bar(150, 250, R2), W), {
            route: "s",
            stroke: "M0 49L115 49A8 8 0 0 1 123 57L123 73A8 8 0 0 0 131 81L142 81",
            head: "M142 77L150 81L142 85Z",
            caption: [123, 68],
        });
    });
});

describe("routeRibbon — ports, a lane on a rule, and planned places (#1680's review)", () => {
    /** Three 32px rows, their bars 20px, centred at 16, 48 and 80. */
    const ROWS = [{ top: 0, bottom: 32 }, { top: 32, bottom: 64 }, { top: 64, bottom: 96 }] as const;
    const onRow = (x0: number, x1: number, row: 0 | 1 | 2): RibbonEnd => ({ ...bar(x0, x1, 16 + 32 * row), row: ROWS[row] });

    test("l5 · a loopback between rows that are not adjacent runs its lane on the rule above its destination, never across the middle row's bar", () => {
        expectFigure(routeRibbon(onRow(60, 250, 0), onRow(90, 200, 2), W), {
            route: "loop",
            stroke: "M250 16L261 16A8 8 0 0 1 269 24L269 56A8 8 0 0 1 261 64L71 64A8 8 0 0 0 63 72A8 8 0 0 0 71 80L82 80",
            head: "M82 76L90 80L82 84Z",
            caption: [166, 67],
        });
        // Not knowing the row, the lane is halfway between the bars: 48, the middle row's bar's centre.
        expect(parse(routeRibbon(bar(60, 250, 16), bar(90, 200, 80), W).stroke).filter((c) => c.c === "L").map((c) => c.n[1])).toContain(48);
    });

    test("a loopback up into a row runs its lane on the rule below it", () => {
        const up = routeRibbon(onRow(60, 250, 2), onRow(90, 200, 0), W);
        expect(up.route).toBe("loop");
        expect(parse(up.stroke).filter((c) => c.c === "L").map((c) => c.n[1])).toContain(32);
        expect(up.ly).toBe(35);
    });

    test("a planned lane, a track in a band, is taken over the rule", () => {
        const planned = routeRibbon(onRow(60, 250, 0), onRow(90, 200, 2), W, undefined, { lane: 70 });
        expect(parse(planned.stroke).filter((c) => c.c === "L").map((c) => c.n[1])).toContain(70);
        expect(planned.ly).toBe(73);
    });

    test("ports: each end meets its element at its port, the head on the destination's, and a link between two ports on one row is still that row's feed", () => {
        const s = routeRibbon({ ...bar(16, 110, 16), port: 12 }, { ...bar(224, 300, 80), port: 84 }, W);
        expect(s.route).toBe("s");
        expect(parse(s.stroke)[0]!.n).toEqual([110, 12]);
        expect(samePath(s.head, "M216 80L224 84L216 88Z")).toBe(true);
        const feed = routeRibbon({ ...bar(16, 110, 48), port: 45 }, { ...bar(180, 290, 48), port: 51 }, W);
        // Never a diagonal: level out of its port, a step across before the approach (161 = the neck 172 less the run-out), level into the head.
        expectFigure(feed, {
            route: "feed",
            stroke: "M110 45L158 45A3 3 0 0 1 161 48L161 48A3 3 0 0 0 164 51L172 51",
            head: "M172 47L180 51L172 55Z",
            caption: [141, 32],
        });
    });

    test("a one-row link's caption, and an S's, sit where the plan centres them: 3 below the centre, as on a lane", () => {
        expect(routeRibbon(bar(16, 110, 48), bar(180, 290, 48), W, undefined, { caption: 26 }).ly).toBe(29);
        expect(routeRibbon(bar(16, 190, 48), bar(150, 290, 48), W, undefined, { caption: 26 }).ly).toBe(29);
        expect(routeRibbon(bar(16, 110, 16), bar(224, 300, 80), W, undefined, { caption: 60 }).ly).toBe(63);
        // Unplanned, as before: 6 above the source bar, and on the riser at mid-height.
        expect(routeRibbon(bar(16, 110, 48), bar(180, 290, 48), W).ly).toBe(32);
        expect(routeRibbon(bar(16, 110, 16), bar(224, 300, 80), W).ly).toBe(51);
    });

    test("at the plot's edge a planned lane between the facing edges is taken; one past the head's base is not", () => {
        const PLOT: RibbonBounds = { left: 0, right: 315 };
        const taken = routeRibbon(bar(0, 120, 16), bar(0, 160, 80), 2, PLOT, { lane: 50 });
        expect(parse(taken.stroke).filter((c) => c.c === "L").map((c) => c.n[1])).toContain(50);
        // The head's base, dropping onto the destination's top at 70, is at 62: a lane at 66 would turn the head upside down.
        const refused = routeRibbon(bar(0, 120, 16), bar(0, 160, 80), 2, PLOT, { lane: 66 });
        expect(parse(refused.stroke).filter((c) => c.c === "L").map((c) => c.n[1])).not.toContain(66);
    });
});

describe("routeRibbon — weight (#1258)", () => {
    test("the stroke is the weight, and the head 8 long and max(8, 2 × weight) wide", () => {
        for (const [weight, half] of [[1.5, 4], [2, 4], [4, 4], [8, 8]] as const) {
            const r = routeRibbon(bar(16, 110, R0), bar(224, 300, R2), weight);
            expect(r.width).toBe(weight);
            const [m, tip, end] = parse(r.head).filter((c) => c.c !== "Z").map((c) => c.n);
            expect(tip).toEqual([224, 81]);
            expect([m, end]).toEqual([[216, 81 - half], [216, 81 + half]]);
        }
    });

    test("the route is the weight's own: a heavier link takes the same path", () => {
        const light = routeRibbon(bar(60, 250, R0), bar(90, 200, R2), 2);
        const heavy = routeRibbon(bar(60, 250, R0), bar(90, 200, R2), 8);
        expect(heavy.stroke).toBe(light.stroke);
        expect([heavy.lx, heavy.ly]).toEqual([light.lx, light.ly]);
    });

    test("with no plot given, a destination at its start would be entered from left of it — what the plot's edges forbid (below)", () => {
        const r = routeRibbon(bar(0, 120, R0), bar(0, 160, R1), 2);
        expect(r.route).toBe("loop");
        expect(samePath(r.stroke, "M120 16L131 16A8 8 0 0 1 139 24A8 8 0 0 1 131 32.5L-19 32.5A8 8 0 0 0 -27 40.5A8 8 0 0 0 -19 49L-8 49")).toBe(true);
    });

    test("a stub is a whole head whatever the room: an end nearer the view's edge than a head — the lower of two ports spread at one end — has its stub stand back over its run, its tip on the edge (#1680's review)", () => {
        // A port 5.5 above the bottom edge its destination lies past: no room to turn, so its run ends level at the
        // riser, and its stub stands 8 tall over the run's end.
        const near = routeRibbon({ ...bar(100, 200, 86), port: 90.5 }, below(400, 500), W);
        expectFigure(near, {
            route: "stub",
            stroke: "M200 90.5L381 90.5A0 0 0 0 1 381 90.5L381 90.5",
            head: "M377 88L381 96L385 88Z",
            caption: [381, 93.5],
        });
        // A source at the plot's end, its bottom 5 above the edge: it lifts off nothing, and its stub stands over it.
        const lifted = routeRibbon(bar(250, 315, R2), below(200, 300), W, { left: 0, right: 315 });
        expect(lifted.route).toBe("stub");
        expect(samePath(lifted.stroke, "M309.5 91L309.5 91")).toBe(true);
        expect(samePath(lifted.head, "M305.5 88L309.5 96L313.5 88Z")).toBe(true);
        // A destination 5 under the top edge its source lies past: the stub at the edge points back up, 8 tall.
        const entered = routeRibbon(above(16, 110), { leftX: 224, rightX: 300, top: -5, bottom: 15 }, W);
        expect(entered.route).toBe("stub");
        expect(samePath(entered.tail, "M201 8L205 0L209 8Z")).toBe(true);
        expect(samePath(entered.head, "M216 1L224 5L216 9Z")).toBe(true);
    });

    test("a row at the very edge still routes: every number is finite", () => {
        // The source's centre sits 3px above the bottom edge its destination
        // lies past — less than a head's length.
        for (const r of [
            routeRibbon(bar(100, 200, 197), { leftX: 400, rightX: 500, top: 180, bottom: 200, off: "below" }, W),
            routeRibbon({ leftX: 100, rightX: 200, top: 0, bottom: 20, off: "above" }, bar(400, 500, 3), W),
        ]) {
            for (const d of [r.stroke, r.head, r.tail]) {
                for (const cmd of parse(d)) expect(cmd.n.every(Number.isFinite)).toBe(true);
            }
        }
    });
});

describe("routeRibbon — nothing leaves the plot (ruled by the user)", () => {
    /** The plot: from the gutter's edge at 0 to its end at 315. */
    const PLOT: RibbonBounds = { left: 0, right: 315 };

    /** Every point a path's commands move to, draw to or arc to. */
    const points = (d: string): [number, number][] => parse(d).flatMap((cmd) =>
        cmd.c === "M" || cmd.c === "L" ? [[cmd.n[0]!, cmd.n[1]!] as [number, number]]
            : cmd.c === "A" ? [[cmd.n[5]!, cmd.n[6]!] as [number, number]] : []);
    /** What of a routed link lies outside the plot: a point past an edge, or a vertical whose line and casing reach over one. */
    const outside = (r: RibbonPath, bounds: RibbonBounds): string[] => {
        const out: string[] = [];
        for (const [what, d] of [["stroke", r.stroke], ["head", r.head], ["tail", r.tail]] as const) {
            const pts = points(d);
            for (const [x] of pts) {
                if (x < bounds.left - 0.06 || x > bounds.right + 0.06) out.push(`${what}: a point at ${x}`);
            }
            if (what !== "stroke") continue;
            // A vertical run keeps its ink and its casing inside: half the weight and 1 either side.
            pts.forEach(([x, y], i) => {
                const prev = pts[i - 1];
                if (prev === undefined || prev[0] !== x || prev[1] === y) return;
                if (x - r.width / 2 - 1 < bounds.left - 0.06 || x + r.width / 2 + 1 > bounds.right + 0.06) out.push(`stroke: a vertical at ${x}`);
            });
        }
        return out;
    };

    test("a destination at the plot's start is entered from above at its start: the head drops onto its top, the lane running between the facing edges", () => {
        const r = routeRibbon(bar(0, 120, R0), bar(0, 160, R1), 2, PLOT);
        expectFigure(r, {
            route: "loop",
            // Out of the source's end, down to the lane halfway between its bottom (26) and the head's base (31), back
            // along it, and down onto the destination's top 5.5 in from its start.
            stroke: "M120 16L131 16A6.3 6.3 0 0 1 137.3 22.3L137.3 22.3A6.3 6.3 0 0 1 131 28.5L6.8 28.5A1.3 1.3 0 0 0 5.5 29.8L5.5 31",
            head: "M1.5 31L5.5 39L9.5 31Z",
            caption: [71.375, 31.5],
        });
        expect(outside(r, PLOT)).toEqual([]);
        // From below, it rises onto the destination's bottom.
        const up = routeRibbon(bar(0, 120, R2), bar(0, 160, R1), 2, PLOT);
        const tip = parse(up.head).filter((c) => c.c !== "Z").map((c) => c.n)[1];
        expect(tip).toEqual([5.5, 59]);
        expect(outside(up, PLOT)).toEqual([]);
    });

    test("a heavy link's drop stands in from the start by its head's half width and the casing, never past the element's middle", () => {
        const heavy = routeRibbon(bar(0, 120, R0), bar(0, 160, R1), 8, PLOT);
        expect(parse(heavy.head).filter((c) => c.c !== "Z").map((c) => c.n)[1]).toEqual([9.5, 39]);
        expect(outside(heavy, PLOT)).toEqual([]);
        // An 18px bar at the plot's start: 9 in, its middle.
        const narrow = routeRibbon(bar(0, 120, R0), bar(0, 18, R1), 8, PLOT);
        expect(parse(narrow.head).filter((c) => c.c !== "Z").map((c) => c.n)[1]).toEqual([9, 39]);
    });

    test("a source at the plot's end lifts off its bottom at its end, the lane running between the facing edges, and arrives level", () => {
        const r = routeRibbon(bar(250, 315, R0), bar(200, 300, R1), 2, PLOT);
        expectFigure(r, {
            route: "loop",
            stroke: "M312.5 26L312.5 29.3A3.3 3.3 0 0 1 309.3 32.5L181 32.5A8 8 0 0 0 173 40.5L173 41A8 8 0 0 0 181 49L192 49",
            head: "M192 45L200 49L192 53Z",
            caption: [242.75, 35.5],
        });
        expect(outside(r, PLOT)).toEqual([]);
    });

    test("one row at the plot's edges: the runoff's exit stub lifts off the source's top, and its arrival drops onto the destination's top", () => {
        const r = routeRibbon(bar(260, 315, R1), bar(0, 120, R1), 2, PLOT);
        expect(r.route).toBe("runoff");
        expect(samePath(r.stroke, "M312.5 39L312.5 28M5.5 20L5.5 31")).toBe(true);
        expect(samePath(r.head, "M1.5 31L5.5 39L9.5 31Z")).toBe(true);
        expect(outside(r, PLOT)).toEqual([]);
    });

    test("out of view: a source at the plot's end lifts straight toward the edge its destination lies past, and a destination at the plot's start is met coming straight down from the edge its source lies past", () => {
        const lifted = routeRibbon(bar(250, 315, R0), below(200, 300), 2, PLOT);
        expect(lifted.route).toBe("stub");
        // In from the end by the head's half width and the casing: the stub's head stays inside.
        expect(samePath(lifted.stroke, "M309.5 26L309.5 88")).toBe(true);
        expect(samePath(lifted.head, "M305.5 88L309.5 96L313.5 88Z")).toBe(true);
        expect(outside(lifted, PLOT)).toEqual([]);
        const dropped = routeRibbon(above(100, 200), bar(0, 160, R2), 2, PLOT);
        expect(dropped.route).toBe("stub");
        expect(samePath(dropped.stroke, "M5.5 8L5.5 63")).toBe(true);
        expect(samePath(dropped.head, "M1.5 63L5.5 71L9.5 63Z")).toBe(true);
        expect(samePath(dropped.tail, "M1.5 8L5.5 0L9.5 8Z")).toBe(true);
        expect(outside(dropped, PLOT)).toEqual([]);
    });

    test("no route leaves the plot, whatever its ends and weight: every point, and every vertical's ink and casing, inside it", () => {
        const failures: string[] = [];
        const starts = [0, 3, 10, 40, 150, 250, 282, 297];
        const lengths = [4, 18, 60];
        const rows = [R0, R1, R2];
        const ends = (x0: number, length: number, y: number): RibbonEnd[] => [
            bar(x0, Math.min(PLOT.right, x0 + length), y),
            { ...above(x0, Math.min(PLOT.right, x0 + length)) },
            { ...below(x0, Math.min(PLOT.right, x0 + length)) },
        ];
        for (const a of starts) for (const la of lengths) for (const ya of rows) {
            for (const b of starts) for (const lb of lengths) for (const yb of rows) {
                for (const from of ends(a, la, ya)) for (const to of ends(b, lb, yb)) {
                    if (from.off !== undefined && from.off === to.off) continue;
                    for (const w of [1.5, 2, 4, 8]) {
                        const r = routeRibbon(from, to, w, PLOT);
                        for (const why of outside(r, PLOT)) failures.push(`${JSON.stringify([from, to, w])}: ${why}`);
                    }
                }
            }
        }
        expect(failures.slice(0, 5)).toEqual([]);
    });
});

