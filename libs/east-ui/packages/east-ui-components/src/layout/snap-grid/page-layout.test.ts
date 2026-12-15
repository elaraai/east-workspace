/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * The width a page is laid out at in a room it may scroll in (#1967): the
 * width its scrollbar leaves, and a scrollbar that would come and go for ever
 * held to the lesser width.
 */

import { expect, test } from "vitest";
import { content, fill, fixed, share, type LayoutNode } from "./layout.js";
import { contentMeasured, roomSettled, roomWidth, type RoomWidth } from "./page-layout.js";

const PAGE: LayoutNode = { key: "a", w: share(), h: fixed(240), least: { w: 200, h: 140 } };
/** A scrollbar's width, in px. */
const BAR = 15;

/** The widths a room 640 px wide is read at, one read after another, as its page is drawn with a scrollbar or without. */
function reads(bars: readonly boolean[], start?: RoomWidth, page: LayoutNode = PAGE, h = 600): RoomWidth[] {
    const out: RoomWidth[] = [];
    let was = start;
    for (const bar of bars) {
        was = roomWidth(was, 640, bar ? 640 - BAR : 640, h, page);
        out.push(was);
    }
    return out;
}

test("room 1. a page that fits is laid out in the room's whole width, read after read", () => {
    expect(reads([false, false, false]).map((at) => at.w)).toEqual([640, 640, 640]);
});

test("room 2. a page that scrolls is laid out in the width its scrollbar leaves, and stays there while it scrolls", () => {
    expect(reads([false, true, true, true]).map((at) => at.w)).toEqual([640, 625, 625, 625]);
});

test("room 3. a page that comes to fit goes back to the whole width, and stays there while it fits", () => {
    expect(reads([true, true, false, false, false]).map((at) => at.w)).toEqual([625, 625, 640, 640, 640]);
});

test("room 4. a page that fits only in the lesser width — its scrollbar going as it is laid out narrower, and coming as it is laid out wider — is tried in the whole width once, then keeps the lesser", () => {
    // Laid out wide it scrolls; laid out narrow it fits: each read's answer makes the next read's scrollbar.
    const out: RoomWidth[] = [];
    let was: RoomWidth | undefined;
    let bar = true;
    for (let read = 0; read < 8; read++) {
        was = roomWidth(was, 640, bar ? 640 - BAR : 640, 600, PAGE);
        out.push(was);
        bar = was.w === 640;
    }
    expect(out.map((at) => at.w)).toEqual([625, 640, 625, 625, 625, 625, 625, 625]);
    expect(out[out.length - 1]).toMatchObject({ kept: true, left: 625 });
});

test("room 5. the lesser width is kept only for that room and that page: a room of another height, or another page, is laid out in its whole width again", () => {
    const kept = reads([true, false, true, false]).at(-1)!;
    expect([kept.w, kept.kept]).toEqual([625, true]);
    expect(reads([false], kept).map((at) => at.w), "the same room and page").toEqual([625]);
    expect(reads([false], kept, PAGE, 700).map((at) => at.w), "a taller room").toEqual([640]);
    expect(reads([false], kept, { ...PAGE }).map((at) => at.w), "the page edited").toEqual([640]);
    expect(roomWidth(kept, 800, 800, 600, PAGE).w, "a wider room").toBe(800);
});

test("room 7. a scrollbar that comes again after the page held still in its whole width is the first again: a page that scrolls, fits, scrolls and fits, as what it holds grows and shrinks, is never kept at the lesser width", () => {
    let was: RoomWidth | undefined;
    const read = (bar: boolean): number => {
        const at = roomWidth(was, 640, bar ? 640 - BAR : 640, 600, PAGE);
        // Laid out at that width, the next read is the same: the page holds still.
        const still = roomWidth(at, 640, bar ? 640 - BAR : 640, 600, PAGE);
        expect(still.w, "laid out at the width returned, the page holds still").toBe(at.w);
        was = roomSettled(still);
        return at.w;
    };
    expect([true, false, true, false, true, false].map(read)).toEqual([625, 640, 625, 640, 625, 640]);
    expect(was).toMatchObject({ kept: false, back: false });
    // Without holding still in the whole width — its scrollbar back at once — the lesser width is kept (room 4), and holding still there keeps it.
    const kept = roomSettled(reads([true, false, true, false]).at(-1)!);
    expect([kept.w, kept.kept]).toEqual([625, true]);
    expect(roomWidth(kept, 640, 640, 600, PAGE).w).toBe(625);
});

test("room 6. a room that is wider with its page drawn than without — a box sized by what it holds — is read as it is without", () => {
    expect(roomWidth(undefined, 0, 480, 0, PAGE).w).toBe(0);
    expect(roomWidth(undefined, 600, 640, 0, PAGE).w).toBe(600);
});

test("contentMeasured (#1986): skips fixed-height tiles and share children of fixed-height groups, while including content-sized tiles and flex children across content groups", () => {
    const tree: LayoutNode = {
        key: "",
        dir: "down",
        w: share(100),
        h: content(),
        least: { w: 200, h: 40 },
        children: [
            {
                key: "fixed-row",
                dir: "across",
                w: share(100),
                h: fixed(240),
                least: { w: 200, h: 40 },
                children: [
                    { key: "rev", w: share(50), h: share(100), least: { w: 100, h: 40 } },
                    { key: "orders", w: share(50), h: fill(), least: { w: 100, h: 40 } },
                ],
            },
            { key: "records", w: share(100), h: fixed(320), least: { w: 200, h: 40 } },
            {
                key: "auto-row",
                dir: "across",
                w: share(100),
                h: content(),
                least: { w: 200, h: 40 },
                children: [
                    { key: "summary", w: share(60), h: share(100), least: { w: 100, h: 40 } },
                    { key: "fixed-beside", w: share(40), h: fixed(180), least: { w: 100, h: 40 } },
                ],
            },
            { key: "notes", w: content(), h: content(), least: { w: 100, h: 40 } },
        ],
    };
    const need = contentMeasured(tree);
    expect([...need.h].sort()).toEqual(["notes", "summary"]);
    expect([...need.w].sort()).toEqual(["notes"]);
    expect(contentMeasured(null)).toEqual({ h: new Set(), w: new Set() });
});
