/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Inspector of the board (#2095), over the small board made by hand (`allocations.test-utils.tsx`): what each
 * selection shows, and what every control of it does — through the board's own commands, its rows read back — with what is
 * refused, and why; `Divide…` and `Split…`; a picked card's fits; the Issues tab; and a board that takes no edit.
 */
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { none, some } from "@elaraai/east";
import { DragLayerProvider } from "@elaraai/east-ui-components";
import { act } from "../e3-web-mount.test-utils.js";
import { InspectorHost, booking, fits, inspectorPayload, inspectorProbe, landing, on, refuses, type InspectorOptions, type InspectorProbe, type Rows } from "./allocations.test-utils.js";
import { ResourceChooser } from "./allocations.js";
import type { Placement } from "./panel-fit.js";
import type { PanelsBoard } from "./panels-board.js";
import { themed } from "./panels-chrome.test-utils.js";

beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(320);
});
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

/** Lets what a press began land: the number field and the popover each wait for a frame. */
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
const open = async (options: InspectorOptions, beside?: (board: PanelsBoard) => ReactNode): Promise<{ readonly root: HTMLElement; readonly probe: InspectorProbe }> => {
    const probe = inspectorProbe(), { container } = render(themed(<DragLayerProvider><InspectorHost options={options} probe={probe} {...(beside === undefined ? {} : { beside })} /></DragLayerProvider>));
    await settle();
    return { root: container, probe };
};
const press = async (node: Element | null | undefined) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(); };
const q = (root: ParentNode, selector: string) => root.querySelector<HTMLElement>(selector);
const all = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)];
const text = (root: ParentNode, selector: string) => q(root, selector)?.textContent ?? undefined;
const button = (root: HTMLElement, name: string | RegExp) => within(root).getByRole("button", { name });
const buttons = (root: ParentNode | null) => root === null ? [] : all(root, "button").map(b => b.textContent);
const head = (root: ParentNode) => ["kind", "title", "when", "status"].map(part => text(root, `[data-inspector-${part}]`));
/** An allocation's card, by its resource, or by the booking it is of. */
const card = (root: ParentNode, resource: string, of?: string) => q(root, `[data-allocation-part="${resource}"]${of === undefined ? "" : `[data-allocation-of="${of}"]`}`)!;
/** What a card says: its lead, its amount, its second row's two ends, and whether it is a draft. */
const says = (at: HTMLElement) => [at.querySelector("button")!.textContent, q(at, "input") === null ? text(at, "[data-allocation-amount]") : (q(at, "input") as HTMLInputElement).value,
    text(at, "[data-allocation-lands]") ?? text(at, "[data-allocation-figure=there]"), text(at, "[data-allocation-figure=left]"), at.hasAttribute("data-draft")];
/** The Chooser open now: its popover's label, and its options, each its label, its line and whether it can be chosen. */
const chooser = () => {
    const list = document.querySelector<HTMLElement>("[data-chooser]");
    return list === null ? undefined : { label: document.querySelector("[data-slice-edit-label]")?.textContent, options: all(list, "[role=option]").map(o => [text(o, "[data-option-label]"), text(o, "[data-option-line]"), !(o as HTMLButtonElement).disabled] as const) };
};
const choose = (label: string) => press(all(document, "[data-chooser] [role=option]").find(o => text(o, "[data-option-label]") === label));
/** Types an amount in a card, a key at a time — the number field draws each in a frame of its own — and leaves the field. */
const type = async (at: HTMLElement, value: string, leave = "{Enter}") => {
    const user = userEvent.setup(), input = q(at, "input")!;
    await act(async () => { await user.clear(input); });
    await settle();
    for (const key of [...value, leave]) { await act(async () => { await user.type(input, key); }); await settle(); }
};

const D1 = booking("d1", on(0, 9, 30), 90, "D-1", [["t2", 24]]);
const HELD = {
    ins: [["a", D1], ["b", booking("d2", on(0, 11), 60, "D-3", [["t1", 8]], 12)]],
    outs: [["x", booking("g1", on(0, 12), 120, "P-1", [["t2", 12]])]],
} as const satisfies Rows;
const A = { type: "booking", kind: "ins", id: "a" } as const, B = { type: "booking", kind: "ins", id: "b" } as const, X = { type: "booking", kind: "outs", id: "x" } as const;
const RACK = { type: "resource", slot: "racks", key: "t2" } as const;
const roomFor = ({ resource, quantity }: Placement) => resource === "t3" && quantity > 5 ? refuses(`over max by ${quantity - 5} t`) : fits(resource === "t1" ? 9 : 4, `room on ${resource}`);

describe("nothing selected", () => {
    test("the board, its size, each kind's bookings, the resources in use and what is not saved", async () => {
        const { root } = await open({ held: HELD });
        expect(head(root)).toEqual(["Plan · Tue 11 May", "Yard", "2 docks · 3 racks · 1 gate", undefined]);
        expect(all(root, "[data-allocation-stat]").map(stat => [...stat.children].map(line => line.textContent))).toEqual([["Loads", "2", "36 t"], ["Pulls", "1", "12 t"], ["Racks", "2 of 3", "in use today"], ["Changes", "0", "all saved"]]);
        expect(all(root, "[data-allocation-hints] li")[1]!.textContent).toBe("Select a rack to see its stock, and all that moves it.");
    });
    test("a board with no Inspector has no pane", async () => {
        const { root } = await open({ held: HELD, payload: { ...inspectorPayload(), inspector: false } });
        expect(q(root, "[data-test-dock=none]")).not.toBeNull();
    });
});

describe("a booking", () => {
    test("its head and its actions, its own section, and a card an allocation", async () => {
        const { root } = await open({ held: HELD, selection: A });
        expect(head(root)).toEqual(["Booking a", "D-1 · 24 t", "Bulk · 1.5 h · Dock 1 to Rack B", "Committed"]);
        expect(buttons(q(root, "[data-allocation-booking-actions]"))).toEqual(["Unlink", "Divide…", "Back to Loads"]);
        const section = q(root, "[data-allocation-booking-section]")!;
        expect(all(section, "[data-allocation-time]").map(value => value.textContent)).toEqual(["09:30", "3"]);
        for (const words of ["From", "± 30 min · 06:00–20:30 on Tue 11", "Bins", "1.5 h · 30 min a bin"]) expect(section.textContent).toContain(words);
        expect(text(root, "[data-allocation-assigned] [data-allocation-cards]")).toBeDefined();
        expect(says(card(root, "t2"))).toEqual(["Rack B", "24", "Lands 06:00–10:00", "34 of 60 t", false]);
        expect(q(card(root, "t2"), "[data-allocation-meter]")!.getAttribute("aria-label")).toBe("Rack B then has 34 t, 24 of them from D-1, and takes up to 60");
        expect(q(root, "[data-allocation-rest]")).toBeNull();
        // The field is the row's first box, as its recipe lays it out: what opens its Chooser wraps it in none.
        expect(card(root, "t2").firstElementChild!.firstElementChild).toBe(q(card(root, "t2"), "[data-allocation-resource-field]"));
    });
    test("one that draws: what it draws from, what is there then, and what it leaves; its length in hours", async () => {
        const { root } = await open({ held: HELD, selection: X });
        expect(head(root)).toEqual(["Transfer x", "P-1 · 12 t", "Bulk · 2 h · Rack B to Gate 1", "Committed"]);
        expect(q(root, "[data-allocation-assigned]")!.textContent).toMatch(/^Drawn from/);
        expect(says(card(root, "t2"))).toEqual(["Rack B", "12", "34 t there at 12:00", "leaves 22 t", false]);
        expect(q(root, "[data-allocation-booking-section]")!.textContent).toContain("Hours");
    });
    test("a draw that finds too little says so on its card, and its status is Check", async () => {
        const { root } = await open({ held: { outs: [["x", booking("g1", on(0, 12), 60, "P-1", [["t2", 12]])]] }, selection: X });
        expect([says(card(root, "t2"))[2], says(card(root, "t2"))[3], head(root)[3]]).toEqual(["Only 10 t there at 12:00", "2 t short", "Check"]);
        expect(q(card(root, "t2"), "[data-allocation-figure=there]")!.getAttribute("data-tone")).toBe("danger");
    });
    test("a resource chosen in its Chooser takes the allocation: the fits asked as it opens, one that does not fit off", async () => {
        const { root, probe } = await open({ held: HELD, selection: A, judge: roomFor });
        expect(chooser()).toBeUndefined();
        await press(q(card(root, "t2"), "[data-allocation-resource-field]"));
        expect(probe.board.chooser).toEqual({ kind: "ins", id: "a" });
        expect(chooser()).toEqual({ label: "Rack · D-1 · 24 t", options: [["Rack B", "current", true], ["Rack A", "room on t1", true], ["Rack C", "over max by 19 t", false]] });
        await choose("Rack A");
        expect([probe.steps, probe.board.chooser, chooser()]).toEqual([["Link"], undefined, undefined]);
        expect(says(card(root, "t1"))).toEqual(["Rack A", "24", "Lands 06:00–10:00", "24 of 40 t", true]);
        expect([head(root)[3], text(root, "[data-allocation-was]")]).toEqual(["Allocated · unsaved", "was Rack B · Dock 1 09:30"]);
        await press(button(q(root, "[data-allocation-booking-actions]")!, "Revert"));
        expect(says(card(root, "t2"))[4]).toBe(false);
    });
    test("what is unallocated has a row of its own, whose Chooser places it; opened from elsewhere, it is that one", async () => {
        const { root, probe } = await open({ held: HELD, selection: B, judge: roomFor });
        expect(q(root, "[data-allocation-rest]")!.textContent).toBe("+ Choose a rack4 t unallocated");
        await act(async () => { probe.board.choose({ kind: "ins", id: "b" }); });
        await settle();
        expect(chooser()).toEqual({ label: "Rack · D-3 · 4 t unallocated", options: [["Rack B", "room on t2", true], ["Rack C", "room on t3", true]] });
        await choose("Rack C");
        expect([says(card(root, "t3")).slice(0, 2), says(card(root, "t1")).slice(0, 2), q(root, "[data-allocation-rest]")]).toEqual([["Rack C", "4"], ["Rack A", "8"], null]);
    });
    test("an amount typed is taken; one past its most is refused in words, and what is held shows again; nothing unlinks it", async () => {
        const { root, probe } = await open({ held: HELD, selection: B });
        await type(card(root, "t1"), "13");
        expect(text(root, "[data-allocation-amount-refusal]")).toBe("At most 12 t: the 8 here and 4 unallocated.");
        expect([says(card(root, "t1"))[1], q(card(root, "t1"), "[data-allocation-amount]")!.hasAttribute("data-refused"), probe.steps]).toEqual(["8", true, []]);
        await type(card(root, "t1"), "10");
        expect([says(card(root, "t1"))[1], q(root, "[data-allocation-amount-refusal]"), text(root, "[data-allocation-rest]"), probe.steps]).toEqual(["10", null, "+ Choose a rack2 t unallocated", ["Edit booking"]]);
        await type(card(root, "t1"), "0");
        expect([card(root, "t1"), text(root, "[data-allocation-rest]")]).toEqual([null, "+ Choose a rack12 t unallocated"]);
    });
    test("an amount typed and left by Esc, or emptied, is what is held; a step is taken at once", async () => {
        const { root, probe } = await open({ held: HELD, selection: B });
        await type(card(root, "t1"), "3", "{Escape}");
        expect([says(card(root, "t1"))[1], probe.steps]).toEqual(["8", []]);
        await act(async () => { const input = q(card(root, "t1"), "input")!; await userEvent.setup().clear(input); fireEvent.blur(input); });
        await settle();
        expect([says(card(root, "t1"))[1], probe.steps]).toEqual(["8", []]);
        await act(async () => { await userEvent.setup().click(q(card(root, "t1"), "[data-part=increment-trigger]")!); });
        await settle();
        expect([says(card(root, "t1"))[1], probe.steps]).toEqual(["9", ["Edit booking"]]);
    });
    test("an amount that leaves a draw short is taken, and flagged", async () => {
        const { root } = await open({ held: { ins: [["a", booking("d1", on(0, 9), 30, "D-1", [["t1", 24]])]], outs: [["x", booking("g1", on(0, 12), 60, "P-1", [["t1", 20]])]] }, selection: A });
        await type(card(root, "t1"), "10");
        expect(says(card(root, "t1"))[1]).toBe("10");
        expect(text(root, "[data-test-tab=issues]")).toBe("Issues 2");
    });
    test("when it lands is chosen, a bin that leaves a draw short off, saying whose; its × unlinks it", async () => {
        const held = { ins: [["a", booking("d1", on(0, 9, 30), 90, "D-1", [["t1", 24]])]], outs: [["x", booking("g1", on(0, 15), 60, "P-1", [["t1", 12]])]] } as const;
        const { root, probe } = await open({ held, selection: A });
        await press(q(card(root, "t1"), "[data-allocation-lands] button"));
        expect(chooser()).toEqual({ label: "Lands · D-1 on Rack A", options: [["06:00–10:00", "it arrives 09:30", true], ["10:00–14:00", "4 h later", true], ["14:00–18:00", "8 h later", true], ["18:00–22:00", "P-1 needs it at 15:00", false]] });
        await choose("10:00–14:00");
        expect([says(card(root, "t1")), probe.steps]).toEqual([["Rack A", "24", "Lands 10:00–14:00", "24 of 40 t", true], ["Land"]]);
        await press(q(card(root, "t1"), "[data-allocation-unlink]"));
        expect([card(root, "t1"), probe.steps]).toEqual([null, ["Land", "Unlink"]]);
    });
    test("its resource opens from its card", async () => {
        const { root, probe } = await open({ held: HELD, selection: A });
        await press(q(card(root, "t2"), "[data-allocation-open]"));
        expect(probe.board.selection).toEqual(RACK);
        expect(head(root).slice(0, 2)).toEqual(["Rack", "Rack B"]);
    });
    test("its start, its lane and its length step a bin at a time; where its lane is taken, the board says by what", async () => {
        const { root, probe } = await open({ held: { ins: [["a", booking("d1", on(0, 9, 30), 60, "D-1", [["t2", 24]])], ["b", booking("d1", on(0, 11), 30, "D-3", [["t1", 12]])], ["c", booking("d2", on(0, 9), 60, "D-4", [["t1", 9]])]] }, selection: A });
        const times = () => all(root, "[data-allocation-booking-section] [data-allocation-time]").map(value => value.textContent);
        await press(button(root, "One bin later"));
        expect(times()).toEqual(["10:00", "2"]);
        await press(button(root, "One bin later"));
        expect([times(), probe.said]).toEqual([["10:00", "2"], ["D-1 can’t go in Dock 1 10:30: D-3 is there until 11:30."]]);
        await press(button(root, "One more"));
        expect([times(), probe.said[1]]).toEqual([["10:00", "2"], "D-3 is there until 11:30"]);
        await press(button(root, "One fewer"));
        expect(times()).toEqual(["10:00", "1"]);
        await press(within(root).getByRole("radio", { name: "Dock 2" }));
        expect([probe.board.kinds[0]!.plan.bookings.get("a")!.lane, times()]).toEqual(["d2", ["10:00", "1"]]);
        expect(probe.steps).toEqual(["Move", "Edit booking", "Move"]);
    });
    test("Unlink and Back to its requests are its commands", async () => {
        const { root, probe } = await open({ held: HELD, selection: A });
        await press(button(q(root, "[data-allocation-booking-actions]")!, "Unlink"));
        expect([card(root, "t2"), text(root, "[data-allocation-rest]"), head(root)[3]]).toEqual([null, "+ Choose a rack24 t unallocated", "Not linked · unsaved"]);
        await press(button(q(root, "[data-allocation-booking-actions]")!, "Back to Loads"));
        expect(probe.board.kinds[0]!.plan.bookings.has("a")).toBe(false);
    });
});

test("the Chooser a cell of another part opens is its own: it opens none in the Inspector, and is its trigger alone with nothing to place", async () => {
    const cell = (id: string) => (board: PanelsBoard) => <ResourceChooser board={board} kind={board.kinds[0]!} id={id} from={undefined} trigger={open => <button type="button" data-test-cell={open ? "open" : "closed"}>cell</button>} />;
    const { root, probe } = await open({ held: HELD, judge: roomFor }, cell("b"));
    await press(q(root, "[data-test-cell]"));
    expect([q(root, "[data-test-cell]")!.getAttribute("data-test-cell"), probe.board.chooser, chooser()?.options.map(([label]) => label)]).toEqual(["open", undefined, ["Rack B", "Rack C"]]);
    await choose("Rack B");
    expect([probe.steps, probe.board.kinds[0]!.plan.bookings.get("b")!.allocations.get("t2"), chooser()]).toEqual([["Link"], 4, undefined]);
    await press(q(root, "[data-test-cell]"));
    expect([q(root, "[data-test-cell]")!.getAttribute("data-test-cell"), chooser()]).toEqual(["closed", undefined]);
});

describe("Split… and Divide…", () => {
    test("Split… puts half of the largest allocation elsewhere, landing as the booking starts; none while some is unallocated", async () => {
        const { root, probe } = await open({ held: { ins: [["a", landing(D1, [["t2", on(0, 14)]])]] }, selection: A, judge: roomFor });
        await press(q(root, "[data-allocation-split-open]"));
        expect(chooser()).toEqual({ label: "Split D-1 · 24 t on Rack B", options: [["Rack A", "room on t1", true], ["Rack C", "over max by 7 t", false]] });
        await choose("Rack A");
        expect([says(card(root, "t2")).slice(1, 3), says(card(root, "t1")).slice(1, 3), probe.steps]).toEqual([["12", "Lands 14:00–18:00"], ["12", "Lands 06:00–10:00"], ["Split"]]);
        cleanup();
        expect(q((await open({ held: HELD, selection: B })).root, "[data-allocation-split-open]")).toBeNull();
    });
    test("Divide… shows its cut on the board while it is open, moves it a bin at a time, and cuts the booking in two", async () => {
        const { root, probe } = await open({ held: HELD, selection: A });
        await press(q(root, "[data-allocation-divide-open]"));
        const form = () => q(document, "[data-allocation-divide]")!;
        expect([text(document, "[data-slice-edit-label]"), probe.board.cut]).toEqual(["Divide D-1 · 24 t", { kind: "ins", id: "a", at: on(0, 10, 30), quantity: 8 }]);
        expect([text(form(), "[data-allocation-time]"), text(form(), "[data-allocation-divide-rest]")]).toEqual(["10:30", "Leaves 16 t · 09:30–10:30 in this booking"]);
        expect((button(form(), "One bin later") as HTMLButtonElement).disabled).toBe(true);
        await press(button(form(), "One bin earlier"));
        expect([probe.board.cut, text(form(), "[data-allocation-divide-rest]")]).toEqual([{ kind: "ins", id: "a", at: on(0, 10), quantity: 16 }, "Leaves 8 t · 09:30–10:00 in this booking"]);
        await type(form(), "20");
        expect(probe.board.cut?.quantity).toBe(20);
        await press(q(document, "[data-allocation-divide-run]"));
        const bookings = probe.board.kinds[0]!.plan.bookings, made = bookings.get("ins-new-1")!, kept = bookings.get("a")!;
        expect([probe.steps, probe.board.cut, q(document, "[data-allocation-divide]")]).toEqual([["Divide"], undefined, null]);
        expect([kept.end, kept.quantity, kept.allocations.get("t2"), made.at, made.end, made.quantity, made.allocations.get("t2")]).toEqual([some(on(0, 10)), 4, 4, on(0, 10), some(on(0, 11)), 20, 20]);
    });
    test("Cancel lets the cut go, and so does the board: the form closes with it, and nothing is cut", async () => {
        const { root, probe } = await open({ held: HELD, selection: A });
        await press(q(root, "[data-allocation-divide-open]"));
        await press(q(document, "[data-allocation-divide-cancel]"));
        expect([probe.board.cut, q(document, "[data-allocation-divide]")]).toEqual([undefined, null]);
        await press(q(root, "[data-allocation-divide-open]"));
        await act(async () => { probe.board.setCut(undefined); });
        await settle();
        expect([q(document, "[data-allocation-divide]"), probe.steps]).toEqual([null, []]);
    });
    test("one bin long, a booking has no Divide…", async () => {
        const { root } = await open({ held: { ins: [["a", booking("d1", on(0, 9), 30, "D-1", [["t2", 24]])]] }, selection: A });
        expect(buttons(q(root, "[data-allocation-booking-actions]"))).toEqual(["Unlink", "Back to Loads"]);
    });
});

describe("a resource", () => {
    test("its day's stock, what lands on it and what is drawn from it; a booking opens from its card", async () => {
        const { root, probe } = await open({ held: HELD, selection: RACK });
        expect(head(root)).toEqual(["Rack", "Rack B", "North · max 60 t · Tue 11", undefined]);
        expect(all(root, "[data-allocation-stat]").map(stat => [...stat.children].map(line => line.textContent))).toEqual([
            ["On hand", "10 t", "at the day’s start"], ["Lands", "24 t", "1 load"], ["Drawn", "12 t", "1 pull"], ["Left", "22 t", "at the day’s end"]]);
        expect(all(root, "[data-allocation-flow]").map(section => section.textContent!.slice(0, 15))).toEqual([expect.stringMatching(/^Lands here/), expect.stringMatching(/^Drawn from here/)]);
        expect([says(card(root, "t2", "a")), says(card(root, "t2", "x"))]).toEqual([["D-1", "24", "Lands 06:00–10:00", "34 of 60 t", false], ["P-1", "12", undefined, "leaves 22 t", false]]);
        expect(card(root, "t2", "x").textContent).toContain("Gate 1 · 12:00");
        await press(q(card(root, "t2", "x"), "[data-allocation-open]"));
        expect(probe.board.selection).toEqual(X);
    });
    test("+ its request puts one of the day's bookings on it, and × takes one off; it stays the one inspected", async () => {
        const { root, probe } = await open({ held: HELD, selection: RACK });
        await press(q(root, "[data-allocation-add=ins]"));
        expect(chooser()).toEqual({ label: "Load · to Rack B", options: [["D-3", "4 t unallocated", true]] });
        await choose("D-3");
        expect([says(card(root, "t2", "b")).slice(0, 2), probe.board.selection]).toEqual([["D-3", "4"], RACK]);
        await press(q(card(root, "t2", "a"), "[data-allocation-unlink]"));
        expect([card(root, "t2", "a"), probe.board.selection, probe.steps]).toEqual([null, RACK, ["Link", "Unlink"]]);
    });
    test("with nothing on it that day it says so; short, it says whose", async () => {
        const { root } = await open({ held: { outs: [["x", booking("g1", on(0, 12), 60, "P-1", [["t1", 12]])]] }, selection: { ...RACK, key: "t1" } });
        expect([text(root, "[data-allocation-flow=in] [data-allocation-none]"), head(root)[3]]).toEqual(["No load today", "Check"]);
        expect(text(root, "[data-allocation-banner]")).toContain("P-1 finds 0 t of its 12 at 12:00");
    });
    test("one that keeps no stock: its day's load, and its bookings", async () => {
        const { root, probe } = await open({ held: HELD, stocked: false, selection: RACK });
        expect([q(root, "[data-allocation-stats]"), text(root, "[data-allocation-fill]")]).toEqual([null, "24 t · takes 0–60"]);
        await press(q(root, "[data-allocation-bookings=ins] [data-allocation-mate=a]"));
        expect(probe.board.selection).toEqual(A);
    });
});

describe("a free place, and a reservation", () => {
    test("the requests not booked, each its line or what is in its way; one chosen is booked there; no Reserve", async () => {
        const { root, probe } = await open({ held: { ins: [["a", D1], ["b", booking("d1", on(0, 12), 30, "D-3", [])]] }, selection: { type: "slot", kind: "ins", lane: "d1", at: on(0, 11) } });
        expect(head(root)).toEqual(["Dock", "Dock 1 · 11:00", "Tue 11 · no load", "Free"]);
        expect(root.textContent).not.toContain("Reserve");
        await press(q(root, "[data-allocation-book-open]"));
        const { label, options } = chooser()!;
        // An hour and a half has no room before the next one: an hour has.
        expect([label, options.find(([code]) => code === "D-5"), options.find(([code]) => code === "D-4")]).toEqual(["Load · Dock 1 11:00", ["D-5", "D-3 is there until 12:30", false], ["D-4", "Bulk · overdue", true]]);
        expect(options.map(([code]) => code)).not.toContain("D-1");
        await choose("D-4");
        const made = probe.board.kinds[0]!.plan.bookings.get("ins-new-1")!;
        expect([made.lane, made.at, made.end, made.request, made.quantity, probe.board.selection]).toEqual(["d1", on(0, 11), some(on(0, 12)), some("D-4"), 9, { ...A, id: "ins-new-1" }]);
        expect(head(root).slice(0, 2)).toEqual(["New booking", "D-4 · 9 t"]);
    });
    test("a stored reservation is filled by a request, or removed", async () => {
        const held = { ins: [["r", { ...booking("d2", on(0, 9), 60, undefined, [["t1", 0]]), request: none }]] } as const;
        const { root, probe } = await open({ held, selection: { type: "booking", kind: "ins", id: "r" } });
        expect(head(root)).toEqual(["Reservation r", "Dock 2 · 09:00", "Tue 11 · no load yet", "Reserved"]);
        await press(q(root, "[data-allocation-book-open]"));
        await choose("D-4");
        expect([[...probe.board.kinds[0]!.plan.bookings.keys()], probe.board.kinds[0]!.plan.bookings.get("ins-new-1")!.allocations.get("t1")]).toEqual([["ins-new-1"], 9]);
    });
});

test("a refused drop's reason is at the top until it is dismissed", async () => {
    const { root } = await open({ held: HELD, selection: A, refusal: { word: "Not allocated", text: "D-1 can’t go into Rack C: over max by 19 t." } });
    expect(text(root, "[data-allocation-refusal]")).toContain("D-1 can’t go into Rack C: over max by 19 t.");
    await press(within(q(root, "[data-allocation-refusal]")!).getByRole("button"));
    expect(q(root, "[data-allocation-refusal]")).toBeNull();
});

test("a picked request's fits, best first, each a Book onto it in the day's first free bin", async () => {
    const { root, probe } = await open({ held: HELD, pick: { type: "request", kind: "ins", request: "D-5" }, judge: roomFor });
    expect(text(root, "[data-allocation-drop-head]")).toBe("Racks that fitD-5 · 18 t");
    expect(all(root, "[data-allocation-drop-row]").map(row => row.textContent)).toEqual(["1Rack ABookroom on t1", "2Rack BBookroom on t2"]);
    expect(text(root, "[data-allocation-drop-hint]")).toBe("Book puts it in the day’s first free dock bin (Dock 1 06:00). Or click a free one, or a ranked rack, or drag it there. Esc clears.");
    await press(button(q(root, "[data-allocation-drop-row=t1]")!, "Book"));
    const made = probe.board.kinds[0]!.plan.bookings.get("ins-new-1")!;
    expect([made.at, made.end, made.allocations.get("t1"), probe.board.pick]).toEqual([on(0, 6), some(on(0, 7, 30)), 18, undefined]);
});

describe("Issues", () => {
    const held = { ins: [["b", HELD.ins[1][1]]], outs: [["x", booking("g1", on(0, 12), 60, "P-1", [["t2", 12]])]] } as const satisfies Rows;
    test("the refusals holding Save first, then each group; an issue goes to its booking, a fix to its Chooser", async () => {
        const refusal = { kind: "ins", issue: { entry: "b", field: some("quantity"), message: "Weigh it first" } } as unknown as NonNullable<InspectorOptions["refusals"]>[number];
        const { root, probe } = await open({ held, tab: "issues", refusals: [refusal] });
        expect(all(root, "[data-allocation-issue-group]").map(group => group.getAttribute("data-allocation-issue-group"))).toEqual(["refusals", "unallocated", "short"]);
        expect([q(root, "[data-test-dock]")!.getAttribute("data-badge"), text(root, "[data-allocation-issue=refusal]"), text(root, "[data-allocation-issue=short]")])
            .toEqual(["3", "D-3ShowQuantity: Weigh it first", expect.stringContaining("P-1 finds 10 t of its 12 at 12:00")]);
        await press(button(q(root, "[data-allocation-issue=refusal]")!, "Show"));
        expect(probe.gone).toEqual([refusal]);
        await press(button(q(root, "[data-allocation-issue=short]")!, "Choose a rack"));
        expect([probe.board.selection, probe.board.chooser, q(root, "[data-test-dock]")!.getAttribute("data-test-dock"), chooser()?.label]).toEqual([X, { kind: "outs", id: "x" }, "details", "Rack · P-1 · 12 t"]);
    });
    test("none: it says so", async () => {
        const { root } = await open({ held: { ins: [["a", D1]] }, tab: "issues" });
        expect(text(root, "[data-allocation-issues-empty]")).toContain("No issues");
    });
});

describe("a board that takes no edit", () => {
    test("a locked booking says why, and prints what it holds: no control but the way to its resource", async () => {
        const { root } = await open({ held: HELD, selection: B, locked: { b: "Weighed in" } });
        expect(text(root, "[data-allocation-banner]")).toContain("Weighed in");
        expect([q(root, "[data-allocation-booking-actions]"), q(root, "[data-allocation-stepper]"), all(root, "input").length, q(root, "[data-allocation-unlink]"), text(root, "[data-allocation-rest]")]).toEqual([null, null, 0, null, "4 t unallocated"]);
        expect(says(card(root, "t1")).slice(0, 4)).toEqual(["Rack A", "8 t", "Lands 10:00–14:00", "8 of 40 t"]);
        expect((q(root, "[data-allocation-resource-field]") as HTMLButtonElement).disabled).toBe(true);
        expect((q(root, "[data-allocation-open]") as HTMLButtonElement).disabled).toBe(false);
    });
    test("a closed day: a resource's bookings are printed, with none to add; a free place books nothing", async () => {
        const { root } = await open({ held: HELD, selection: RACK, closed: true });
        expect([all(root, "[data-allocation-add]").length, all(root, "input").length, all(root, "[data-allocation-part]").length]).toEqual([0, 0, 2]);
        cleanup();
        const slot = await open({ held: HELD, selection: { type: "slot", kind: "ins", lane: "d1", at: on(0, 15) }, closed: true });
        expect([q(slot.root, "[data-allocation-book-open]"), text(slot.root, "[data-allocation-book]")]).toEqual([null, expect.stringContaining("this day takes no edit")]);
    });
    test("while what shows is retained, every control stands, and is off", async () => {
        const { root } = await open({ held: HELD, selection: B, retained: true });
        expect(buttons(q(root, "[data-allocation-booking-actions]"))).toEqual(["Unlink", "Divide…", "Back to Loads"]);
        const on = [...all(q(root, "[data-allocation-booking-actions]")!, "button"), ...all(q(root, "[data-allocation-assigned]")!, "button:not([data-allocation-open]), input")].filter(node => !(node as HTMLButtonElement).disabled);
        expect(on.map(node => node.outerHTML)).toEqual([]);
        expect((q(root, "[data-allocation-booking-section]") as HTMLFieldSetElement).disabled).toBe(true);
    });
});
