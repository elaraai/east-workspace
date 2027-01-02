/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Where a loaded state's and lane's source tag stands (east-workspace#2079):
 * on the first of a card's lines whose own words leave it room, and nowhere
 * where none does, so no word of the card's is cut for it.
 */

import { describe, expect, test } from "vitest";
import { laneTagRoom, tagLineOf, titleHoldsTag, type TaggedCard } from "./tag-fit.js";

const card = (key: string, over: Partial<TaggedCard> = {}): TaggedCard => ({ key, label: undefined, members: undefined, inPlace: undefined, swatch: false, ...over });

describe("a state's card of 116", () => {
    test("holds its tag on its key's line, else on its label's, else nowhere", () => {
        // A composite record's key as its card prints it, inside its source: whatever its label's length.
        expect(tagLineOf(card("done", { label: "Delivered" }))).toBe("key");
        expect(tagLineOf(card("sort", { label: "Sorted by destination and size" }))).toBe("key");
        // The key fills its line, or is cut short on it: the label's, while that is short.
        for (const key of ["dispatched", "dispatched-from-the-north-yard"]) {
            expect(tagLineOf(card(key, { label: "Dispatch" }))).toBe("label");
            expect(tagLineOf(card(key, { label: "Ready for dispatch" }))).toBeUndefined();
            expect(tagLineOf(card(key))).toBeUndefined();
        }
    });

    test("gives way to its ×n and its ↻ n, as it does to its key", () => {
        expect(tagLineOf(card("SCN"))).toBe("key");
        expect(tagLineOf(card("SCN", { members: "4" }))).toBe("key");
        expect(tagLineOf(card("SCN", { members: "4", inPlace: "2", label: "Scan" }))).toBe("label");
    });

    test("gives way to its colour's swatch on its key's line alone", () => {
        expect([tagLineOf(card("sort-7")), tagLineOf(card("sort-7", { swatch: true })), tagLineOf(card("sort-7", { swatch: true, label: "Sorted" }))]).toEqual(["key", undefined, "label"]);
        expect(tagLineOf(card("SCN", { swatch: true }))).toBe("key");
    });
});

test("a card with details holds its tag beside its name while the name leaves it room", () => {
    expect(titleHoldsTag(card("K", { label: "Loaded step" }))).toBe(true);
    expect(titleHoldsTag(card("K", { label: "Loaded step", members: "1,204", inPlace: "12" }))).toBe(true);
    expect(titleHoldsTag(card("K", { label: "Waiting on the carrier's collection" }))).toBe(false);
    // Its colour's swatch stands before the name.
    expect([false, true].map((swatch) => titleHoldsTag(card("K", { label: "Held at the northern platform", swatch })))).toEqual([true, false]);
    // With no label, its name is its key.
    expect(titleHoldsTag(card("a-very-long-key-of-a-state-loaded"))).toBe(false);
});

test("a lane's tag runs from its header to short of its band's end, 72 at most, and is none past it", () => {
    expect([laneTagRoom(100, 400), laneTagRoom(100, 150), laneTagRoom(100, 130)]).toEqual([72, 42, undefined]);
});
