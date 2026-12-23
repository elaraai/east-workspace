/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Search Records over a board of panels (#2094), over a small board made by hand
 * (`panels-chrome.test-utils.tsx`), with no record to seek: which slots hide a
 * booking in each layout, in the slice's order and in whose noun, and when a
 * booking a pick went to is drawn, and so selected.
 */
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { some } from "@elaraai/east";
import type { AllocationPayload } from "./model.js";
import { PLAN, PanelsHost, payloadOf, testBoard, themed, type BoardOptions } from "./panels-chrome.test-utils.js";
import { bookingDrawn, bookingWords, usePanelsFind } from "./panels-find.js";
import { hideable, hidingSlots, usePanelsHidden, type PanelsHidden } from "./panels-hidden.js";
import { one, other } from "./nouns.js";
import type { PanelsBoard, SlotShown } from "./panels-board.js";

afterEach(() => { cleanup(); localStorage.clear(); });

/** A board as its options make it, and what a hook says of it. */
function boardOf(options: BoardOptions = {}, change: (board: PanelsBoard) => PanelsBoard = board => board) {
    const made = testBoard(), said: { hidden?: PanelsHidden; search?: ReturnType<typeof usePanelsFind> } = {};
    function Ask({ board }: { readonly board: PanelsBoard }) { said.hidden = usePanelsHidden(board); said.search = usePanelsFind(board); return null; }
    render(themed(<PanelsHost options={options} payload={payloadOf(options)} made={made}>{board => <Ask board={change(board)} />}</PanelsHost>));
    return { board: change(made.board), said };
}
const DELAYED = hideable(PLAN.ins[2][1]);

describe("which slots hide a booking", () => {
    const names = (options: BoardOptions, layout: "timeline" | "table") => { const { board } = boardOf(options); return hidingSlots(board, board.kinds[0]!, DELAYED, layout).map(({ slot, id }) => [slot.slot, id]); };
    test("the lanes' and its request's; its resources' in the Table alone, only where every one of them is left out, by its largest allocation", () => {
        const shows = { docks: ["d2"], loads: ["D-1"], racks: ["t2"] };
        expect(names({ shows }, "timeline")).toEqual([["docks", "d1"], ["loads", "D-3"]]);
        expect(names({ shows }, "table")).toEqual([["docks", "d1"], ["racks", "t3"], ["loads", "D-3"]]);
        expect(names({ shows: { racks: ["t1"] } }, "table")).toEqual([]);
        expect(names({ shows: { docks: ["d1"], loads: ["D-3"] } }, "table")).toEqual([]);
        // Another kind's lanes and requests hide none of this one's.
        expect(names({ shows: { gates: [], pulls: [] } }, "table")).toEqual([]);
    });
    test("in the order the slice lists its sources, each said in its slot's noun", () => {
        const slice = some({ slice: { parts: ["loads", "docks"].map(source => ({ source })) } }) as unknown as AllocationPayload["slice"];
        const part = {} as SlotShown["hidden"]["part"];
        const { board, said } = boardOf({ shows: { docks: ["d2"], loads: ["D-1"] } }, made => ({ ...made, payload: { ...made.payload, slice, settings: { ...made.payload.settings, searchRecords: false } },
            slots: new Map([...made.slots].map(([slot, shown]) => [slot, { ...shown, hidden: { ...shown.hidden, part } }])) }));
        expect(hidingSlots(board, board.kinds[0]!, DELAYED, "timeline").map(({ slot }) => slot.slot)).toEqual(["loads", "docks"]);
        expect(said.hidden!.hidingsOf("ins", DELAYED).map(({ id, what }) => [id, what])).toEqual([["D-3", "load"], ["d1", "dock"]]);
        expect(said.hidden!.hidingsOf("gone", DELAYED)).toEqual([]);
    });
});

describe("when a booking a pick went to is drawn", () => {
    const target = { kind: "ins", id: "i3" };
    test("on the plan day, read, with nothing hiding it: never one of another day, nor one gone", () => {
        const { board } = boardOf();
        expect([bookingDrawn(board, target), bookingDrawn(board, { kind: "outs", id: "o1" })]).toEqual([true, true]);
        expect([bookingDrawn(board, { kind: "ins", id: "i2" }), bookingDrawn(board, { kind: "ins", id: "i9" }), bookingDrawn(board, { kind: "gone", id: "i3" })]).toEqual([false, false, false]);
        expect(bookingDrawn({ ...board, current: false }, target)).toBe(false);
    });
    test("not while the rail hides it, nor while what the rail shows is read again", () => {
        expect(bookingDrawn(boardOf({ shows: { loads: ["D-1"] } }).board, target)).toBe(false);
        // A filter on the panel that holds hides its rows, never a card; in the Table it hides the row.
        expect(bookingDrawn(boardOf({ shows: { racks: ["t2"] } }).board, target)).toBe(true);
        expect(bookingDrawn(boardOf({ shows: { racks: ["t2"] }, layout: "table" }).board, target)).toBe(false);
        const { board } = boardOf();
        const loading = new Map([...board.slots].map(([slot, shown]) => [slot, { ...shown, shown: { ...shown.shown, loading: slot === "pulls" } }]));
        expect(bookingDrawn({ ...board, slots: loading }, target)).toBe(false);
    });
});

test("what it searches, in the kinds' nouns, each once; no search with no source of the slice to seek", () => {
    const { board, said } = boardOf();
    expect([bookingWords(board.kinds, "or", one), bookingWords(board.kinds, "and", other)]).toEqual(["booking or transfer", "bookings and transfers"]);
    expect(bookingWords([board.kinds[0]!, board.kinds[0]!], "or", one)).toBe("booking");
    expect(said.search).toBeUndefined();
});
