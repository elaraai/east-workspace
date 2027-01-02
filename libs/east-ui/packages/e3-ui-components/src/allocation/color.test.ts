/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the board's modules load east-ui-components' entry, which needs one as it loads.
 *
 * What the board gives Colour by (east-workspace#2172): its booking kinds, in its own order, then its requests, each slot of
 * them once and never taken for a booking kind of the same name; and how an item asks for its look by them.
 */
import { describe, expect, test, vi } from "vitest";
import { category, range } from "../shared/color/color-slice.test-utils.js";
import type { ItemColors, ItemLook } from "../shared/color/look.js";
import type { AllocationPayload } from "./model.js";
import { NO_COLORS, bookingLook, colorKinds, colorTitle, requestLook } from "./panels-board.js";
import { payloadOf } from "./panels-chrome.test-utils.js";

const GOODS = category("goods"), TONNES = range("tonnes", { min: 0, max: 10 }), DUE = category("due");
type Part = AllocationPayload["kinds"][number];
/** The hand-made board's two booking kinds, each listing `goods`, their requests from the slots given, listing `tonnes` and `due`. */
const kindsFrom = (...sources: readonly [ins: string, outs: string]): Pick<AllocationPayload, "kinds"> => ({
    kinds: payloadOf().kinds.map((part, i): Part => ({
        ...part, source: sources[i]!, requestColorings: [TONNES, DUE], booking: { ...part.booking, kind: { ...part.booking.kind, colorings: [GOODS] } },
    })),
});
const LOOK = {} as ItemLook;

describe("colorKinds", () => {
    test("the booking kinds in the board's order, then each slot's requests, whose rows come through the slot's own source", () => {
        const [ins, outs, loads, pulls, ...more] = colorKinds(kindsFrom("loads", "pulls"));
        expect(more).toEqual([]);
        expect([ins, outs]).toEqual([{ key: "ins", colorings: [GOODS] }, { key: "outs", colorings: [GOODS] }]);
        expect([loads, pulls].map(({ source, colorings } = { key: "", colorings: [] }) => [source, colorings])).toEqual([["loads", [TONNES, DUE]], ["pulls", [TONNES, DUE]]]);
    });
    test("two kinds that book from one slot give its requests once", () => {
        expect(colorKinds(kindsFrom("loads", "loads")).map(({ key, source }) => source ?? key)).toEqual(["ins", "outs", "loads"]);
    });
    test("a requests' slot named as a booking kind is another kind, with colourings of its own", () => {
        const kinds = colorKinds(kindsFrom("ins", "outs"));
        expect(new Set(kinds.map(({ key }) => key)).size).toBe(4);
        expect(kinds.map(({ key, source }) => source ?? key)).toEqual(["ins", "outs", "ins", "outs"]);
    });
});

describe("an item's look", () => {
    const COLORS = [{}] as unknown as ItemColors, OTHER = [{}] as unknown as ItemColors;
    test("a booking's is its kind's, by its own answers", () => {
        const look = vi.fn(() => LOOK), colorsOf = vi.fn(() => COLORS);
        expect(bookingLook({ color: { look } } as never, { slot: "ins", colorsOf }, "i1", true)).toBe(LOOK);
        expect([colorsOf.mock.calls, look.mock.calls]).toEqual([[["i1"]], [["ins", COLORS, { filled: true }]]]);
    });
    test("a request's is its slot's, under the key its slot was given by, and by no answers where the app no longer lists it", () => {
        const look = vi.fn(() => LOOK), [, , loads] = colorKinds(kindsFrom("loads", "pulls"));
        const value = { source: "loads", requestColors: new Map([["D-1", OTHER]]) } as unknown as Parameters<typeof requestLook>[1];
        requestLook({ look }, value, "D-1", false);
        requestLook({ look }, value, "D-gone", true);
        expect(look.mock.calls).toEqual([[loads!.key, OTHER, { filled: false }], [loads!.key, NO_COLORS, { filled: true }]]);
    });
    test("its colour in words is the last line of its title; with none on, or none to say, the title is as it was", () => {
        expect([colorTitle("D-1 · 12 t", { said: "Goods · Frozen" }), colorTitle("D-1 · 12 t", { said: undefined }), colorTitle("D-1 · 12 t", undefined)]).toEqual(["D-1 · 12 t\nGoods · Frozen", "D-1 · 12 t", "D-1 · 12 t"]);
    });
});
