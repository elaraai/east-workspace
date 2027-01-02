/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * Which of an event block's parts fit its box, of an event a load wrote
 * (east-workspace#2079): its title keeps its room, its time goes before its
 * source's tag, and the tag before the title. And of one whose colour is a
 * swatch (east-workspace#2172): what stands beside the swatch has its room less.
 */

import { describe, expect, test } from "vitest";
import { UNMEASURED, fitsIn } from "./fits.js";

/** A time, a title and a resource as wide as the views print them. */
const LINES = { time: 66, title: 80, resource: 60 };
/** The views' one-row events: a short event of a column, a bar of the timeline and a month's chip, each as tall as its room. */
const ROWS = { short: [25, false, "y"], bar: [26, false, "x"], chip: [19, true, "y"] } as const;

describe("an event block's fits, of an event a load wrote", () => {
    for (const [name, [height, chip, along]] of Object.entries(ROWS)) test(`one row — ${name}: as it narrows its time goes first, then its tag, then its title`, () => {
        const shown = (width: number, tagged = true) => {
            const { time, tag, title } = fitsIn(width, height, chip, along, tagged, LINES);
            return [time && "time", tag && "tag", title && "title"].filter(Boolean).join(" ");
        };
        const order = [...new Set(Array.from({ length: 300 }, (_, i) => shown(300 - i)))];
        expect(order).toEqual(["time tag title", "tag title", "title", ""]);
        // One of one's own keeps its time where a loaded one's gives way to the tag.
        expect([shown(190, false), shown(190)]).toEqual(["time title", "tag title"]);
    });

    test("one row: the tag leaves the title 48px beside both icons, whatever its words", () => {
        const narrowest = Array.from({ length: 300 }, (_, width) => width).find((width) => fitsIn(width, 26, false, "x", true, UNMEASURED).tag)!;
        expect(narrowest - 28 - 33).toBe(48);
    });

    test("an event that shows no title shows no tag", () => {
        for (const [height, chip, along] of [...Object.values(ROWS), [16, false, "y"], [21, false, "y"], [38, false, "y"], [60, false, "y"]] as const) {
            for (let width = 0; width < 300; width++) {
                const fits = fitsIn(width, height, chip, along, true, LINES);
                expect(!fits.tag || fits.title, `${width} × ${height}`).toBe(true);
            }
        }
    });

    test("a tall event: the tag has its first letters' room beside both icons, and its line's height over the title; the time stands beside it only with room for both", () => {
        const tall = (width: number, height: number) => fitsIn(width, height, false, "y", true, LINES);
        expect([tall(55, 60).tag, tall(56, 60).tag]).toEqual([false, true]);
        expect([tall(126, 60).time, tall(127, 60).time]).toEqual([false, true]);
        // Under 41px the tag's line and the title's do not both stand: one row, as a shorter event is.
        expect([tall(150, 40).compact, tall(150, 41).compact, fitsIn(150, 40, false, "y", false, LINES).compact]).toEqual([true, false, false]);
    });

    test("a bar's guess, made before its words are measured, draws the tag its measure draws", () => {
        for (let width = 0; width < 400; width++) for (const height of [20, 26, 34]) {
            for (const title of [10, 80, 240]) {
                expect(fitsIn(width, height, false, "x", true, UNMEASURED).tag, `${width} × ${height}`).toBe(fitsIn(width, height, false, "x", true, { ...LINES, title }).tag);
            }
        }
    });
});

describe("an event block's fits, its colour a swatch of 9px and the 5px after it", () => {
    test("one row: each part fits where it would with 14px less", () => {
        for (const [name, [height, chip, along]] of Object.entries(ROWS)) for (const tagged of [false, true]) for (let width = 0; width < 300; width++) {
            expect(fitsIn(width + 14, height, chip, along, tagged, LINES, true), `${name}, ${width}px`).toEqual(fitsIn(width, height, chip, along, tagged, LINES));
        }
    });

    test("a tall event: its first line's parts — its icon, its time and its tag — fit where they would with 14px less, and its title and its resource keep their width", () => {
        for (const height of [41, 60, 90]) for (const tagged of [false, true]) for (let width = 0; width < 300; width++) {
            const swatched = fitsIn(width, height, false, "y", tagged, LINES, true), plain = fitsIn(width, height, false, "y", tagged, LINES), less = fitsIn(width - 14, height, false, "y", tagged, LINES);
            expect([swatched.title, swatched.resource, swatched.wrap, swatched.compact], `${width} × ${height}`).toEqual([plain.title, plain.resource, plain.wrap, plain.compact]);
            expect([swatched.icon, swatched.tag], `${width} × ${height}`).toEqual([less.icon, plain.title && less.tag]);
            if (swatched.tag === plain.tag) expect(swatched.time, `${width} × ${height}`).toBe(LINES.time <= width - 14 - 28 - (swatched.tag ? 33 : 0));
        }
    });
});
