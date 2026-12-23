/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, expect, test } from "vitest";
import { RIBBON_RISER, type RibbonEnd } from "./geometry.js";
import { LINK_HEAD_LEN } from "./look.js";
import { routeLinks, routeTrunks, type LinkToRoute } from "./route.js";
import { TRACK_PITCH, trunkGroups, type TrunkLink } from "./trunks.js";

/** The page: cards end at 300, rows start at 400, and a lone link's riser stands where the router puts one. */
const SOURCE = 300, ROWS = 400, RISER = ROWS - RIBBON_RISER, BOUNDS = { left: 0, right: ROWS };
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
        const { links, trunks } = routeTrunks([link(80, 30), link(80, 140)], BOUNDS, { riser: RISER, weigh });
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
        const { trunks } = routeTrunks([link(20, 60), link(20, 100), link(20, 180)], BOUNDS, { riser: RISER, weigh });
        expect(trunks.map((t) => t.width)).toEqual([6, 6, 4, 2]);
        expect(trunks.map((t) => t.members)).toEqual([[0, 1, 2], [0, 1, 2], [1, 2], [2]]);
    });

    test("two links into one element join, and enter by one head as heavy as both", () => {
        const { links, trunks } = routeTrunks([link(30, 90), link(150, 90)], BOUNDS, { riser: RISER, weigh });
        const [last] = trunks;
        expect(last!.members).toEqual([0, 1]);
        expect(last!.head).toContain(`L ${ROWS.toFixed(1)} 90.0`);
        links.forEach((l, i) => { expect(tips(l.own!).start[1]).not.toBe(90); expect(tips(l.own!).end).toEqual([SOURCE, [30, 150][i]]); });
    });

    test("a lone link is routed as it always is, and shares nothing", () => {
        const lone = [link(40, 120, "24 pal")];
        const { links, trunks } = routeTrunks(lone, BOUNDS, { riser: RISER, weigh });
        expect(trunks).toEqual([]);
        expect(links[0]!.own).toBeUndefined();
        expect(links[0]!.stroke).toBe(routeLinks(lone, BOUNDS)[0]!.stroke);
    });
});

describe("the risers' tracks", () => {
    test("two groups stand a pitch apart, about the lone link's riser, in the order that crosses least", () => {
        // 20→100 left of 50→120 crosses twice; right of it, never.
        const groups = trunkGroups([ends(20, 100), ends(50, 120)], RISER);
        expect(groups.map((g) => g.riser)).toEqual([RISER + TRACK_PITCH / 2, RISER - TRACK_PITCH / 2]);
    });

    test("a level link has no riser, and takes no track", () => {
        const groups = trunkGroups([ends(60, 60), ends(20, 100)], RISER);
        expect(groups.map((g) => g.riser)).toEqual([RISER, RISER]);
    });

    test.each([2, 3, 4, 5, 6, 8, 12])("%i groups keep risers of their own, within 10px of the lone link's", (n) => {
        // No link of these runs level, which would take no track: 20i and 410 − 30i never meet.
        const groups = trunkGroups(Array.from({ length: n }, (_, i) => ends(20 * i, 410 - 30 * i)), RISER);
        const risers = groups.map((g) => g.riser);
        expect(new Set(risers.map((x) => x.toFixed(3))).size).toBe(n);
        for (const x of risers) expect(Math.abs(x - RISER)).toBeLessThanOrEqual(10 + 1e-9);
    });
});

describe("every link, however it is grouped", () => {
    // Every pairing of three cards and three rows, each set of them: 512 families.
    const pairs = [20, 90, 200].flatMap((from) => [30, 90, 160].map((to) => [from, to] as const));
    test("is in one group, and its whole line runs from its element to its row's head, whatever it shares", () => {
        for (let set = 1; set < 1 << pairs.length; set++) {
            const chosen = pairs.filter((_, i) => (set >> i) & 1);
            const { links, trunks } = routeTrunks(chosen.map(([from, to]) => link(from, to)), BOUNDS, { riser: RISER, weigh });
            const groups = trunkGroups(chosen.map(([from, to]) => ends(from, to)), RISER);
            expect(groups.flatMap((g) => g.members).sort((a, b) => a - b)).toEqual(chosen.map((_, i) => i));
            links.forEach((l, i) => {
                // What the pointer hits is the whole line, not the part past the stretches it shares.
                expect(tips(l.stroke)).toEqual({ start: [SOURCE, chosen[i]![0]], end: [ROWS - LINK_HEAD_LEN, chosen[i]![1]] });
            });
            for (const t of trunks) expect(t.width).toBe(weigh(t.members));
        }
    });

    test("has its caption beside the riser, on the side nothing runs: outside a split, inside a join", () => {
        const split = routeTrunks([link(80, 30, "16"), link(80, 140, "8")], BOUNDS, { riser: RISER, weigh }).links;
        expect(split.map((l) => [l.beside, l.lx < RISER])).toEqual([["left", true], ["left", true]]);
        const join = routeTrunks([link(30, 90, "16"), link(150, 90, "8")], BOUNDS, { riser: RISER, weigh }).links;
        expect(join.map((l) => [l.beside, l.lx > RISER])).toEqual([["right", true], ["right", true]]);
        expect(routeTrunks([link(30, 90, "16 pal")], BOUNDS, { riser: RISER, weigh }).links[0]!.beside).toBeUndefined();
    });

    test("one whose row is out of view has no line of its own past the riser", () => {
        const below: RibbonEnd = { ...row(300), top: 260, bottom: 260, off: "below" };
        const { links } = routeTrunks([link(80, 30), { ...link(80, 300), to: below }], BOUNDS, { riser: RISER, weigh });
        expect([links[0]!.own === "", links[1]!.own]).toEqual([false, ""]);
    });
});
