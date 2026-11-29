/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Where a bucket cell's tiles stand (#1735): the day's pitch cut into whole, halves or quarters by how many tiles it
 * holds — each slot's width rounded to a whole pixel before its offsets — a tile 2px inside every rule and five apart
 * from the next; from five, three tiles and a `+n` in the last quarter. Narrow days keep the floor (ruled 23 Nov
 * 2026): slots under it give way to fewer, the `+n` taking the rest; and a day with no room for one tile draws its
 * lone tile as a mark across it, or its chip alone. A chip's slot holds its count: slots that would not give way to
 * fewer, and a day with no room for the count of its every tile draws its chip across it.
 */

import { describe, expect, test } from "vitest";
import { bucketSlots, dayRoom } from "./bucket-slots.js";

/** A tile's floor and the least it draws at all, as the Plan's geometry has them. */
const FLOOR = 20;
const LEAST = 3;
/** The room a chip's count takes, as the canvas weighs it: `+n` in its words, a glyph of the tiles' face — 7 — each. */
const CHIP = (n: number) => 7 * `+${n.toLocaleString("en-US")}`.length;
/** The tiles' places, as `[index, left, width]`. */
const places = (pitch: number, count: number, kept?: number) => {
    const slots = bucketSlots(pitch, count, kept, FLOOR, LEAST, CHIP);
    if (slots.kind !== "slots") return slots;
    return { tiles: slots.tiles.map((t) => [t.index, t.left, t.width]), more: slots.more === undefined ? undefined : [slots.more.left, slots.more.width, slots.more.count] };
};

describe("a bucket cell's slots (#1735)", () => {
    test("at B 132, one tile takes the day — 2px in from the rule before it, 127 wide, 2px short of its own", () => {
        expect(places(132, 1)).toEqual({ tiles: [[0, 2, 127]], more: undefined });
    });

    test("two take halves, 61 wide and 5 apart, as across a rule", () => {
        expect(places(132, 2)).toEqual({ tiles: [[0, 2, 61], [1, 68, 61]], more: undefined });
    });

    test("three or four take quarters, 28 wide: three leave the last quarter empty", () => {
        expect(places(132, 3)).toEqual({ tiles: [[0, 2, 28], [1, 35, 28], [2, 68, 28]], more: undefined });
        expect(places(132, 4)).toEqual({ tiles: [[0, 2, 28], [1, 35, 28], [2, 68, 28], [3, 101, 28]], more: undefined });
    });

    test("five or more: three tiles and a +n in the last quarter, counting the rest", () => {
        expect(places(132, 5)).toEqual({ tiles: [[0, 2, 28], [1, 35, 28], [2, 68, 28]], more: [101, 28, 2] });
        expect(places(132, 9)).toEqual({ tiles: [[0, 2, 28], [1, 35, 28], [2, 68, 28]], more: [101, 28, 6] });
    });

    test("a day's B/k floors to a whole pixel and distributes remainder across inner gaps so outer tiles always stand 2px inside both rules", () => {
        // At B 142.857 (whole 142, room 141): halves of 71 (rem 0) and quarters of 35 (rem 2 → gaps 6, 5, 6), last edge at 139 (2px inset).
        expect(places(142.857, 2)).toEqual({ tiles: [[0, 2, 66], [1, 73, 66]], more: undefined });
        expect(places(142.857, 4)).toEqual({ tiles: [[0, 2, 30], [1, 38, 30], [2, 73, 30], [3, 109, 30]], more: undefined });
        // Odd pitch B 75 (room 74): halves of 37 (rem 1 → gap 6), tiles [2..34] and [40..72] — 2px inset on both sides.
        expect(places(75, 2)).toEqual({ tiles: [[0, 2, 32], [1, 40, 32]], more: undefined });
    });

    test("every integer pitch keeps equal tile widths, >=5px inner gaps, and exact 2px left/right insets inside the cell's room", () => {
        for (let pitch = 8; pitch <= 260; pitch++) {
            const room = pitch - 1;
            for (const count of [1, 2, 3, 4, 5]) {
                const slots = bucketSlots(pitch, count, undefined, FLOOR, LEAST, CHIP);
                // Slots, but on a day whose one slot is narrower than the count of its several tiles: its chip across it.
                const held = count === 1 || pitch - 5 >= CHIP(count);
                expect(slots.kind, `${count} at ${pitch}`).toBe(held ? "slots" : "count");
                if (slots.kind !== "slots") continue;
                const drawn = [...slots.tiles, ...(slots.more === undefined ? [] : [slots.more])];
                expect(drawn[0]!.left).toBe(2);
                const w = drawn[0]!.width;
                for (let i = 0; i < drawn.length; i++) {
                    expect(drawn[i]!.width).toBe(w);
                    if (i > 0) {
                        const gap = drawn[i]!.left - (drawn[i - 1]!.left + drawn[i - 1]!.width);
                        expect(gap).toBeGreaterThanOrEqual(5);
                        expect(gap).toBeLessThanOrEqual(6);
                    }
                }
                const last = drawn[drawn.length - 1]!;
                // Full row (not 3 of 4 quarters with an empty last quarter) sits an exact 2px inside the right rule;
                // every drawn slot sits at least 2px inside it so the 2px selection/focus ring never clips.
                expect(room - (last.left + last.width)).toBeGreaterThanOrEqual(2);
                if (last.slot === slots.k - 1) expect(room - (last.left + last.width)).toBe(2);
            }
        }
    });

    test("the tile the cell keeps takes its slot first, the run from the first filling the rest in order", () => {
        expect(places(132, 7, 5)).toEqual({ tiles: [[0, 2, 28], [1, 35, 28], [5, 68, 28]], more: [101, 28, 4] });
        // Kept among the first three, it changes nothing.
        expect(places(132, 7, 1)).toEqual(places(132, 7));
    });

    test("narrow days keep the floor: quarters under 20 give way to halves, halves to the whole day, the +n taking the rest", () => {
        // At B 90 a quarter is 23 less 5, under the floor: halves of 45, one tile and a +2.
        expect(places(90, 3)).toEqual({ tiles: [[0, 2, 40]], more: [47, 40, 2] });
        expect(places(90, 3, 2)).toEqual({ tiles: [[2, 2, 40]], more: [47, 40, 2] });
        expect(places(90, 2)).toEqual({ tiles: [[0, 2, 40], [1, 47, 40]], more: undefined });
        // At B 40 a half is 15: the whole day, the +2 alone — kept or not, the chip stays drawn so the other event is never hidden (#1814).
        expect(places(40, 2)).toEqual({ tiles: [], more: [2, 35, 2] });
        expect(places(40, 2, 1)).toEqual({ tiles: [], more: [2, 35, 2] });
        // At the floor exactly, quarters stand: B 100's quarter is 25, a tile 20.
        expect(places(100, 4)).toEqual({ tiles: [[0, 2, 20], [1, 27, 20], [2, 52, 20], [3, 77, 20]], more: undefined });
    });

    test("a lone tile shrinks to its day, down to the least it draws; with no room for that, a mark across the day — several, their chip alone across it", () => {
        expect(places(12, 1)).toEqual({ tiles: [[0, 2, 7]], more: undefined });
        expect(places(8, 1)).toEqual({ tiles: [[0, 2, 3]], more: undefined });
        expect(bucketSlots(7, 1, undefined, FLOOR, LEAST, CHIP)).toEqual({ kind: "mark" });
        expect(bucketSlots(7, 3, undefined, FLOOR, LEAST, CHIP)).toEqual({ kind: "count", count: 3 });
        expect(bucketSlots(7, 3, 2, FLOOR, LEAST, CHIP)).toEqual({ kind: "count", count: 3 });
    });

    test("a chip's slot holds its count: a half at the floor holds +9, so ten tiles draw one and +9 — and not +10, so eleven draw their chip alone in the day's one slot", () => {
        // At B 50 a half's tile is 20, the floor: two glyphs of 7 in it, never three.
        expect(places(50, 10)).toEqual({ tiles: [[0, 2, 20]], more: [27, 20, 9] });
        expect(places(50, 11)).toEqual({ tiles: [], more: [2, 45, 11] });
        // Kept or not, a day of one slot keeps its chip drawn (#1814).
        expect(places(50, 11, 4)).toEqual({ tiles: [], more: [2, 45, 11] });
    });

    test("quarters hold the count they leave their chip, or give way to halves: at B 132 a quarter holds +100, and not +1,000", () => {
        // A quarter is 28: four glyphs. 103 tiles leave the chip a hundred; 1,003 a thousand, six glyphs, which a half holds.
        expect(places(132, 103)).toEqual({ tiles: [[0, 2, 28], [1, 35, 28], [2, 68, 28]], more: [101, 28, 100] });
        expect(places(132, 1003)).toEqual({ tiles: [[0, 2, 61]], more: [68, 61, 1002] });
        // The count the halves leave is weighed, not the quarters': at B 100 a quarter is 20, which holds +9 and not the
        // +10 thirteen tiles leave it; a half is 45, which holds the +12 they leave it.
        expect(places(100, 12)).toEqual({ tiles: [[0, 2, 20], [1, 27, 20], [2, 52, 20]], more: [77, 20, 9] });
        expect(places(100, 13)).toEqual({ tiles: [[0, 2, 45]], more: [52, 45, 12] });
    });

    test("a day whose one slot is narrower than the count of its every tile draws its chip across it, as a day with no room for a tile does — never a chip with nothing on it", () => {
        // At B 25 the day's one slot is 20: +9 stands in it, +12 does not.
        expect(places(25, 9)).toEqual({ tiles: [], more: [2, 20, 9] });
        expect(bucketSlots(25, 12, undefined, FLOOR, LEAST, CHIP)).toEqual({ kind: "count", count: 12 });
        // Two tiles on a day of 8: a slot of 3, no room for +2.
        expect(bucketSlots(8, 2, undefined, FLOOR, LEAST, CHIP)).toEqual({ kind: "count", count: 2 });
        // Kept or not, a day of one slot keeps its chip drawn (#1814).
        expect(bucketSlots(25, 12, 3, FLOOR, LEAST, CHIP)).toEqual({ kind: "count", count: 12 });
    });

    test("a cell with no tiles has no slots", () => {
        expect(places(132, 0)).toEqual({ tiles: [], more: undefined });
    });
});

describe("a day's room across the plot (#1735)", () => {
    test("from its start's whole pixel to the pixel before its rule, every edge rounded on its own: five days of 132 are 131 each", () => {
        expect([0, 1, 2, 3, 4].map((d) => dayRoom(d / 5, (d + 1) / 5, 660))).toEqual([
            { left: 0, width: 131 }, { left: 132, width: 131 }, { left: 264, width: 131 }, { left: 396, width: 131 }, { left: 528, width: 131 },
        ]);
    });

    test("a pitch that is no whole pixel gives each day its rounded edges: twelve weeks over 1000 are 83 or 84 apart", () => {
        const rooms = Array.from({ length: 12 }, (_, w) => dayRoom(w / 12, (w + 1) / 12, 1000));
        expect(rooms.slice(0, 3)).toEqual([{ left: 0, width: 82 }, { left: 83, width: 83 }, { left: 167, width: 82 }]);
        // Each room ends on the pixel before the next starts: that pixel is its rule.
        rooms.slice(0, -1).forEach((room, w) => expect(room.left + room.width + 1).toBe(rooms[w + 1]!.left));
    });

    test("a day narrower than its rule has no room", () => {
        expect(dayRoom(0, 0.0004, 1000)).toEqual({ left: 0, width: 0 });
    });
});
