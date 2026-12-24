/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, expect, test } from "vitest";
import { RIBBON_RISER, type RibbonEnd } from "./geometry.js";
import { LINK_HEAD_LEN } from "./look.js";
import { routeLinks, routeTrunks, type LinkToRoute } from "./route.js";
import { TRACK_CLEAR, TRACK_PITCH, trunkGroups, type Trunk, type TrunkChannel, type TrunkLink } from "./trunks.js";

/** The page: cards end at 300, rows start at 400, and a lone link's riser stands where the router puts one. */
const SOURCE = 300, ROWS = 400, RISER = ROWS - RIBBON_RISER, BOUNDS = { left: 0, right: ROWS };
/** The channel, as wide as the board's: 48px before the rows, to the base of the heads. */
const CHANNEL: TrunkChannel = { riser: RISER, left: ROWS - 48, right: ROWS - LINK_HEAD_LEN };
/** A weight a link, so a stretch's weight says how many links it carries. */
const weigh = (members: readonly number[]) => 2 * members.length;

const card = (y: number): RibbonEnd => ({ leftX: 212, rightX: SOURCE, top: y - 14, bottom: y + 14 });
const row = (y: number): RibbonEnd => ({ leftX: ROWS, rightX: ROWS, top: y - 18, bottom: y + 18 });
/** A link from a card at one height to a row at another, each element named by its height. */
const link = (from: number, to: number, label?: string): LinkToRoute => ({ from: card(from), to: row(to), fromAt: `c${from}`, toAt: `r${to}`, weight: 2, label });
const ends = (from: number, to: number): TrunkLink => ({ fromAt: `c${from}`, toAt: `r${to}`, y1: from, y2: to });

/** The points a path's numbers run through: where it starts, and where it ends. */
const tips = (stroke: string) => {
    const n = [...stroke.matchAll(/-?\d+\.\d/g)].map((m) => Number(m[0]));
    return { start: [n[0], n[1]], end: [n[n.length - 2], n[n.length - 1]] };
};

describe("links that split, and links that join (#2092)", () => {
    test("two links out of one element leave as one line, on one riser, and split at their turns", () => {
        const { links, trunks } = routeTrunks([link(80, 30), link(80, 140)], BOUNDS, { ...CHANNEL, weigh });
        // The level run carries both; each arm of the riser what turns on it.
        expect(trunks.map((t) => [t.members, t.width])).toEqual([[[0, 1], 4], [[0], 2], [[1], 2]]);
        expect(tips(trunks[0]!.stroke).start).toEqual([SOURCE, 80]);
        expect(trunks[0]!.head).toBeUndefined();
        // No port spreads them: both leave the element's centre line. Each goes on alone, from the riser to its own row's head.
        links.forEach((l, i) => {
            expect(tips(l.stroke).start).toEqual([SOURCE, 80]);
            expect(tips(l.own!)).toEqual({ start: [RISER, expect.any(Number)], end: [ROWS - LINK_HEAD_LEN, [30, 140][i]] });
        });
    });

    test("three on one side: each stretch of the riser is as heavy as what still runs on it", () => {
        const { trunks } = routeTrunks([link(20, 60), link(20, 100), link(20, 180)], BOUNDS, { ...CHANNEL, weigh });
        expect(trunks.map((t) => t.width)).toEqual([6, 6, 4, 2]);
        expect(trunks.map((t) => t.members)).toEqual([[0, 1, 2], [0, 1, 2], [1, 2], [2]]);
    });

    test("two links into one element join, and enter by one head as heavy as both", () => {
        const { links, trunks } = routeTrunks([link(30, 90), link(150, 90)], BOUNDS, { ...CHANNEL, weigh });
        const [last] = trunks;
        expect(last!.members).toEqual([0, 1]);
        expect(last!.head).toContain(`L ${ROWS.toFixed(1)} 90.0`);
        links.forEach((l, i) => { expect(tips(l.own!).start[1]).not.toBe(90); expect(tips(l.own!).end).toEqual([SOURCE, [30, 150][i]]); });
    });

    test("a lone link is routed as it always is, and shares nothing", () => {
        const lone = [link(40, 120, "24 pal")];
        const { links, trunks } = routeTrunks(lone, BOUNDS, { ...CHANNEL, weigh });
        expect(trunks).toEqual([]);
        expect(links[0]!.own).toBeUndefined();
        expect(links[0]!.stroke).toBe(routeLinks(lone, BOUNDS)[0]!.stroke);
    });
});

describe("the risers' tracks", () => {
    test("two groups stand a pitch apart, about the lone link's riser, in the order that crosses least", () => {
        // 20→100 left of 50→120 crosses twice; right of it, never.
        const groups = trunkGroups([ends(20, 100), ends(50, 120)], CHANNEL);
        expect(groups.map((g) => g.riser)).toEqual([RISER + TRACK_PITCH / 2, RISER - TRACK_PITCH / 2]);
    });

    test("a level link has no riser, and takes no track", () => {
        const groups = trunkGroups([ends(60, 60), ends(20, 100)], CHANNEL);
        expect(groups.map((g) => g.riser)).toEqual([RISER, RISER]);
    });

    /** So many groups, of which none runs level, which would take no track: 20i and 410 − 30i never meet. */
    const many = (n: number) => Array.from({ length: n }, (_, i) => [20 * i, 410 - 30 * i] as const);
    test.each([2, 3, 4, 5, 6, 8, 12])("%i groups keep risers of their own inside the channel, a pitch apart while it has room for that, and evenly over all of it once it has not", (n) => {
        const risers = trunkGroups(many(n).map(([a, b]) => ends(a, b)), CHANNEL).map((g) => g.riser).sort((a, b) => a - b);
        const room = CHANNEL.right - CHANNEL.left - 2 * TRACK_CLEAR, pitch = Math.min(TRACK_PITCH, room / (n - 1));
        for (let i = 1; i < n; i++) expect(risers[i]! - risers[i - 1]!).toBeCloseTo(pitch, 6);
        expect(risers[0]!).toBeGreaterThanOrEqual(CHANNEL.left + TRACK_CLEAR - 1e-9);
        expect(risers[n - 1]!).toBeLessThanOrEqual(CHANNEL.right - TRACK_CLEAR + 1e-9);
        // Up to three stand about the lone link's riser, as they always have.
        if (n <= 3) expect((risers[0]! + risers[n - 1]!) / 2).toBeCloseTo(RISER, 6);
    });

    test.each([2, 4, 6, 8])("with %i of them no line is heavier than is clear between two risers, and every corner fits its side of the channel", (n) => {
        const heavy = { ...CHANNEL, weigh: () => 6 };
        const { links } = routeTrunks(many(n).map(([a, b]) => ({ ...link(a, b), weight: 6 })), BOUNDS, heavy), pitch = Math.min(TRACK_PITCH, 30 / (n - 1));
        for (const l of links) {
            expect(l.width).toBeCloseTo(Math.min(6, pitch - 2), 6);
            // Left to right, and never back: no corner is past where the head starts.
            const xs = [...l.stroke.matchAll(/(?:[ML]|A \S+ \S+ 0 0 [01]) (-?[\d.]+) /g)].map((m) => Number(m[1]));
            expect(xs).toEqual([...xs].sort((a, b) => a - b));
        }
    });
});

describe("a bus an element", () => {
    const on = (from: number, to: number, fromAt = `c${from}`): LinkToRoute => ({ ...link(from, to), fromAt, bus: true });
    const lay = (links: LinkToRoute[]) => routeTrunks(links, BOUNDS, { ...CHANNEL, weigh });
    const leaves = (l: { stroke: string }) => tips(l.stroke).start[1]!, enters = (l: { stroke: string }) => tips(l.stroke).end[1]!;
    test("what leaves one element is one line that splits; another element's is a line of its own, on its own riser, even into the same row", () => {
        const { links, trunks } = lay([on(20, 140), on(20, 200), on(60, 140), on(100, 30)]);
        expect(links.map((l) => l.line)).toEqual([0, 0, 1, 2]);
        expect(new Set(trunks.map((t) => t.line))).toEqual(new Set([0]));
        // Off a bus, the two into one row would join.
        expect(trunkGroups([ends(20, 140), ends(60, 140)], CHANNEL).map((g) => g.shared)).toEqual(["entry"]);
        expect(trunkGroups([{ ...ends(20, 140), bus: true }, { ...ends(60, 140), bus: true }], CHANNEL).map((g) => g.shared)).toEqual(["none", "none"]);
    });

    test("two into one row enter it apart, inside the row; one alone enters on its centre line", () => {
        const { links } = lay([on(20, 140), on(60, 140), on(100, 30)]), at = links.map(enters);
        expect(Math.abs(at[0]! - at[1]!)).toBeGreaterThanOrEqual(2 + 2 + 2);
        expect([(at[0]! + at[1]!) / 2, at[2]]).toEqual([140, 30]);
    });

    test("out of two cards side by side in one row the lines leave apart, the one that turns last outermost: neither is taken for the other's", () => {
        const { links } = lay([on(80, 200, "behind"), on(80, 300, "before")]), at = links.map(leaves), risers = links.map((l) => l.lx);
        expect(Math.abs(at[0]! - at[1]!)).toBeGreaterThanOrEqual(2 + 2 + 2);
        expect(at[0]! < at[1]!).toBe(risers[0]! > risers[1]!);
        expect((at[0]! + at[1]!) / 2).toBe(80);
        // Off a bus, each leaves on its card's centre line, as it always has.
        expect(routeTrunks([{ ...link(80, 200), fromAt: "behind" }, { ...link(80, 300), fromAt: "before" }], BOUNDS, { ...CHANNEL, weigh }).links.map(leaves)).toEqual([80, 80]);
    });

    test("one with a level link keeps its centre line, and the others stand off it on the side they turn to; however many, each leaves inside its card", () => {
        const [level, down, up] = lay([on(80, 80, "level"), on(80, 200, "down"), on(80, 20, "up")]).links;
        expect([leaves(level!), level!.route, leaves(down!) > 80, leaves(up!) < 80]).toEqual([80, "feed", true, true]);
        const many = lay(Array.from({ length: 6 }, (_, i) => on(80, 200 + 40 * i, `c${i}`))).links.map(leaves);
        expect(new Set(many).size).toBe(6);
        for (const y of many) expect(Math.abs(y - 80)).toBeLessThanOrEqual(9);
    });

    test("more of them than every order is tried of still stand in one no two beside each other would cross less in", () => {
        // Each turns down past the ones under it: the last to leave must turn first.
        const groups = trunkGroups(Array.from({ length: 9 }, (_, i) => ({ ...ends(20 * i, 400 + 20 * i), bus: true })), CHANNEL);
        const order = groups.map((g, i) => ({ i, riser: g.riser })).sort((a, b) => a.riser - b.riser).map(({ i }) => i);
        expect(order).toEqual([8, 7, 6, 5, 4, 3, 2, 1, 0]);
    });
});

/** The points a path runs through, a line at a time: where a corner ends stands for the corner. */
const points = (path: string) => [...path.matchAll(/(?:[ML]|A \S+ \S+ 0 0 [01]) (-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
/** Whether two pieces meet: an end of one on the other, but for the lap one starts back by. */
const meet = (a: string, b: string): boolean => {
    const on = ([x, y]: readonly [number, number], path: string) => points(path).some(([x2, y2], i, all) => {
        const [x1, y1] = all[Math.max(0, i - 1)]!;
        return x >= Math.min(x1, x2) - 1.2 && x <= Math.max(x1, x2) + 1.2 && y >= Math.min(y1, y2) - 1.2 && y <= Math.max(y1, y2) + 1.2;
    });
    const ends = (path: string) => { const all = points(path); return [all[0]!, all[all.length - 1]!]; };
    return ends(a).some((p) => on(p, b)) || ends(b).some((p) => on(p, a));
};

describe("what is drawn of a link joins its two ends (#2098)", () => {
    // A view 260 high, with a card and a row past each edge of it: every pairing in view, or out of it at one end or at both.
    const HEIGHT = 260, off = (y: number, end: RibbonEnd): RibbonEnd => y < 0 ? { ...end, top: 0, bottom: 0, off: "above" } : y > HEIGHT ? { ...end, top: HEIGHT, bottom: HEIGHT, off: "below" } : end;
    const pairs = [-40, 90, 200].flatMap((from) => [30, 90, 300].map((to) => [from, to] as const));
    test.each([["grouped by the ends they share", undefined], ["a bus an element", true]])("%s, whichever ends are out of view: its stretches and its own line are one piece, from its card, or the view's edge, to its row's head, or the edge", (_, bus) => {
        for (let set = 1; set < 1 << pairs.length; set++) {
            const chosen = pairs.filter((_, i) => (set >> i) & 1);
            const { links, trunks } = routeTrunks(chosen.map(([from, to]) => { const l = link(from, to); return { ...l, bus, from: off(from, l.from), to: off(to, l.to) }; }), BOUNDS, { ...CHANNEL, weigh });
            links.forEach((l, i) => {
                const said = `${chosen.map((p) => p.join("→")).join(", ")}: ${chosen[i]!.join("→")}`;
                const pieces = [...trunks.filter((t: Trunk) => t.members.includes(i)).map((t) => t.stroke), l.own ?? l.stroke].filter((d) => d !== "");
                const joined = new Set([0]);
                for (let grew = true; grew;) { grew = false; pieces.forEach((d, k) => { if (!joined.has(k) && [...joined].some((j) => meet(pieces[j]!, d))) { joined.add(k); grew = true; } }); }
                expect(joined.size, said).toBe(pieces.length);
                // Its whole line's two ends — a card or a head's base — are on what is drawn of it.
                for (const p of [points(l.stroke)[0]!, points(l.stroke).at(-1)!]) expect(pieces.some((d) => meet(`M ${p.join(" ")} L ${p.join(" ")}`, d)), said).toBe(true);
            });
            // A row out of view has no head into it: only the stub on the riser, at the view's edge.
            for (const t of trunks) if (t.head !== undefined) expect(points(t.head)[1]![1]).toBeLessThan(HEIGHT);
        }
    });
});

describe("every link, however it is grouped", () => {
    // Every pairing of three cards and three rows, each set of them: 512 families.
    const pairs = [20, 90, 200].flatMap((from) => [30, 90, 160].map((to) => [from, to] as const));
    test("is in one group, and its whole line runs from its element to its row's head, whatever it shares", () => {
        for (let set = 1; set < 1 << pairs.length; set++) {
            const chosen = pairs.filter((_, i) => (set >> i) & 1);
            const { links, trunks } = routeTrunks(chosen.map(([from, to]) => link(from, to)), BOUNDS, { ...CHANNEL, weigh });
            const groups = trunkGroups(chosen.map(([from, to]) => ends(from, to)), CHANNEL);
            expect(groups.flatMap((g) => g.members).sort((a, b) => a - b)).toEqual(chosen.map((_, i) => i));
            links.forEach((l, i) => {
                // What the pointer hits is the whole line, not the part past the stretches it shares.
                expect(tips(l.stroke)).toEqual({ start: [SOURCE, chosen[i]![0]], end: [ROWS - LINK_HEAD_LEN, chosen[i]![1]] });
            });
            for (const t of trunks) expect(t.width).toBe(weigh(t.members));
        }
    });

    test("has its caption beside the riser, on the side nothing runs: outside a split, inside a join", () => {
        const split = routeTrunks([link(80, 30, "16"), link(80, 140, "8")], BOUNDS, { ...CHANNEL, weigh }).links;
        expect(split.map((l) => [l.beside, l.lx < RISER])).toEqual([["left", true], ["left", true]]);
        const join = routeTrunks([link(30, 90, "16"), link(150, 90, "8")], BOUNDS, { ...CHANNEL, weigh }).links;
        expect(join.map((l) => [l.beside, l.lx > RISER])).toEqual([["right", true], ["right", true]]);
        expect(routeTrunks([link(30, 90, "16 pal")], BOUNDS, { ...CHANNEL, weigh }).links[0]!.beside).toBeUndefined();
    });

    test("one whose row is out of view has no line of its own past the riser", () => {
        const below: RibbonEnd = { ...row(300), top: 260, bottom: 260, off: "below" };
        const { links } = routeTrunks([link(80, 30), { ...link(80, 300), to: below }], BOUNDS, { ...CHANNEL, weigh });
        expect([links[0]!.own === "", links[1]!.own]).toEqual([false, ""]);
    });
});
