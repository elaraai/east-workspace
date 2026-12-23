/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Library of a board of panels (#2094, #2095), over a small board made by
 * hand (`panels-chrome.test-utils.tsx`): its cards, pure — each kind's groups and words, where a
 * request is booked, whichever way it goes and whatever its day, what a rack
 * has and how it came to it — and its tabs, each card's key its grip's, what a
 * press picks and selects, what the foot books, and the resources that fit.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { none, some, variant } from "@elaraai/east";
import type { Fit } from "./model.js";
import { panelRequestCards, panelResourceCards } from "./panel-library-cards.js";
import { usePanelsLibrary } from "./panel-library.js";
import type { PanelsBoard } from "./panels-board.js";
import { DAY, PanelsHost, booking, layOut, on, payloadOf, testBoard, themed, type BoardOptions } from "./panels-chrome.test-utils.js";
import { panelGripKey } from "./panels-drag.js";

beforeEach(layOut);
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

function Dock({ board, narrow }: { readonly board: Parameters<typeof usePanelsLibrary>[0]; readonly narrow: boolean }) {
    const dock = usePanelsLibrary(board, { narrow });
    return dock === undefined ? <div data-none="" /> : <div data-badge={dock.badge} data-mark={dock.mark?.label} data-tab={dock.tab}>
        {dock.tabs!.map(tab => <section key={tab.key} data-tab-key={tab.key} data-count={tab.count} data-flash={tab.flash === true ? "" : undefined}><button type="button" onClick={() => dock.onTabChange!(tab.key)}>{tab.label}</button>{tab.body}</section>)}
    </div>;
}

/** Presses something: a card tells its host after the press itself. */
const press = (node: Element) => act(async () => { fireEvent.click(node); await Promise.resolve(); });

/** The Library of a board, every tab's pane drawn. */
function mount(options: BoardOptions = {}, narrow = false, run: Partial<Pick<PanelsBoard, "optimised" | "lit">> = {}) {
    const made = testBoard(), payload = payloadOf(options);
    const { container } = render(themed(<PanelsHost options={options} payload={payload} made={made}>{board => <Dock board={{ ...board, ...run }} narrow={narrow} />}</PanelsHost>));
    const pane = (slot: string) => container.querySelector<HTMLElement>(`[data-allocation-library="${slot}"]`)!;
    const cards = (slot: string) => [...pane(slot).querySelectorAll<HTMLElement>("[data-library-item]")];
    const card = (slot: string, name: string) => cards(slot).find(el => el.textContent!.includes(name))!;
    const foot = (slot: string) => pane(slot).querySelector<HTMLElement>("[data-allocation-library-action]");
    return { container, made, pane, cards, card, foot, hint: (slot: string) => pane(slot).querySelector("[data-allocation-library-hint]")!.textContent };
}

/** A board's kinds and its racks, for the pure cards. */
function boardOf(options: BoardOptions = {}) {
    const made = testBoard();
    render(themed(<PanelsHost options={options} payload={payloadOf(options)} made={made}>{() => null}</PanelsHost>));
    return made.board;
}

describe("a kind's requests", () => {
    test("in the kind's own groups, a request booked on another day of what was read allocated after the plan day's, its day said, and a draft first", () => {
        const [ins, outs] = boardOf().kinds;
        expect(panelRequestCards(ins!, DAY, "timeline").map(c => [c.group, c.label, c.figure, c.sub, c.ready?.text])).toEqual([
            ["Overdue", "D-4", "9 t", "Bulk · 1 h", "was due Mon 10 · overdue"],
            ["Ready around now", "D-5", "18 t", "Bulk · 1.5 h", "due Tue 11"],
            ["Removed from plan", "D-9", "5 t", "Bulk · 30 min", "was Dock 2 11:00 on Rack C"],
            ["Allocated", "D-3", "12 t", "Bulk · 30 min", "in Dock 1 13:00 on Rack C + 1"],
            ["Allocated", "D-1", "24 t", "Bulk · 1.5 h", "in Dock 1 09:30 on Rack B"],
            ["Allocated", "D-2", "6 t", "Bulk · 1 h", "in Dock 2 Wed 12 08:00 on Rack A"],
        ]);
        expect(panelRequestCards(outs!, DAY, "timeline").map(c => [c.group, c.label, c.sub, c.ready?.text])).toEqual([
            ["Due today", "P-2", "Bulk · 2 h", "due Tue 11"], ["Allocated", "P-1", "Bulk · 2 h", "on Gate 1 12:00 from Rack B"],
        ]);
    });
    test("each card's key is what its drag carries: a request to book, or a booking removed; one allocated carries none", () => {
        const cards = panelRequestCards(boardOf().kinds[0]!, DAY, "timeline"), of = (label: string) => cards.find(c => c.label === label)!;
        expect(of("D-4").grip).toEqual({ type: "request", kind: "ins", request: "D-4" });
        expect(of("D-9").grip).toEqual({ type: "removed", kind: "ins", booking: "i9" });
        expect(of("D-1").grip).toBeUndefined();
        expect(cards.every(c => c.grip === undefined || c.key === panelGripKey(c.grip))).toBe(true);
        expect(new Set(cards.map(c => c.key)).size).toBe(cards.length);
    });
    test("several bookings of one request are one card, how long they take together; where the resources keep no stock, what each is held for", () => {
        const twice = { ins: [["i1", booking("d1", on(0, 9), 60, "D-1", [["t2", 14]])], ["i4", booking("d2", on(0, 11), 30, "D-1", [], 10)]], outs: [] } as const;
        const allocated = (options: BoardOptions) => panelRequestCards(boardOf({ plan: twice, ...options }).kinds[0]!, DAY, "timeline").find(c => c.label === "D-1")!;
        expect([allocated({}).figure, allocated({}).sub, allocated({}).ready]).toEqual(["24 t", "Bulk · 1.5 h", { text: "2 bookings · Dock 1 09:00 on Rack B · Dock 2 11:00 · not linked", tone: "warning" }]);
        expect(allocated({ stocked: false }).sub).toBe("Bulk · 1 d");
    });
});

describe("a slot's resources", () => {
    const lines = (options: BoardOptions = {}) => { const board = boardOf(options); return panelResourceCards(board.holders[0]!, { day: DAY, layout: board.window.view.layout, stock: board.payload.stock }); };
    test("over stock, in their own order and groups: what each has at the day's end of its most, and how it came to it, each part that is nothing left out", () => {
        expect(lines().map(c => [c.key, c.group, c.figure, c.line.text])).toEqual([
            ["t1", "North", "4 of 40 t", "On hand 0 · lands 4"], ["t2", "North", "22 of 60 t", "On hand 10 · lands 24 · drawn 12"], ["t3", "South", "23 of 20 t", "over max by 3 t"],
        ]);
        expect(lines()[2]!.line.tone).toBe("danger");
    });
    test("a draw that finds too little says so in place of its parts", () => {
        const short = lines({ plan: { ins: [], outs: [["o1", booking("g1", on(0, 7), 60, "P-1", [["t2", 12]])]] } }).find(c => c.key === "t2")!;
        expect(short.line).toEqual({ text: "2 short at 07:00", tone: "danger" });
        expect(short.figure).toBe("−2 of 60 t");
    });
    test("what one is dropped on: a booking of either kind, or its cell of a row; with no stock, its load and today's groups", () => {
        expect(lines()[0]!.tip).toBe("Click to highlight its bookings and transfers · drag Rack A onto a booking or a transfer");
        expect(lines({ layout: "table" })[0]!.tip).toContain("onto a row’s rack cell");
        expect(lines({ stocked: false }).map(c => c.group)).toEqual(expect.arrayContaining(["Loading today"]));
        expect(lines({ stocked: false }).find(c => c.key === "t2")!.line.text).toContain("24 t today");
    });
});

describe("the tabs", () => {
    test("one for each slot the app lists, in its order, each in its own noun and count; the overdue mark of the tab open; none for an app that lists none", () => {
        const { container } = mount();
        expect([...container.querySelectorAll("[data-tab-key]")].map(el => [el.getAttribute("data-tab-key"), el.querySelector("button")!.textContent, el.getAttribute("data-count")]))
            .toEqual([["loads", "Loads", "6"], ["pulls", "Pulls", "2"], ["racks", "Racks", "3"]]);
        expect(container.querySelector("[data-tab]")!.getAttribute("data-mark")).toBe("Overdue load");
        fireEvent.click(container.querySelector('[data-tab-key="pulls"] button')!);
        const dock = container.querySelector("[data-tab]")!;
        expect([dock.getAttribute("data-tab"), dock.getAttribute("data-badge"), dock.getAttribute("data-mark")]).toEqual(["pulls", "2", null]);
        cleanup();
        expect(mount({ library: [] }).container.querySelector("[data-none]")).not.toBeNull();
    });
    test("a run of the app's optimiser that booked a request, or returned one, flashes the count of its own kind's tab, while its highlight is on (#1409)", () => {
        const left = (requestsChanged: boolean) => ({ ops: new Map(), ghosts: [], lanes: new Set<string>(), requestsChanged, links: new Map(), resources: new Set<string>() });
        const flashing = (lit: boolean) => {
            const { container } = mount({}, false, { lit, optimised: new Map([["ins", left(false)], ["outs", left(true)]]) }), keys = [...container.querySelectorAll("[data-tab-key][data-flash]")].map(el => el.getAttribute("data-tab-key"));
            cleanup();
            return keys;
        };
        expect([flashing(true), flashing(false)]).toEqual([["pulls"], []]);
    });
    test("each card stands under its grip's key, in its group; what the rail narrows out is not listed, and the tab counts it", () => {
        const { cards, pane, container } = mount({ shows: { loads: ["D-1", "D-4"], racks: ["t2"] } });
        expect(cards("loads").map(el => el.getAttribute("data-library-item"))).toEqual([panelGripKey({ type: "request", kind: "ins", request: "D-4" }), panelGripKey({ type: "request", kind: "ins", request: "D-1" })]);
        expect(cards("racks").map(el => el.getAttribute("data-library-item"))).toEqual([panelGripKey({ type: "resource", slot: "racks", resource: "t2" })]);
        expect(pane("loads").textContent).toContain("Overdue");
        expect(container.querySelector('[data-tab-key="loads"]')!.getAttribute("data-count")).toBe("2 of 6");
    });
    test("what each is dragged onto, in each layout's words and in a narrow frame's", () => {
        const timeline = mount();
        expect(["loads", "pulls", "racks"].map(timeline.hint)).toEqual(["Drag onto a dock or a rack", "Drag onto a gate or a rack", "Drag onto a booking or a transfer"]);
        cleanup();
        const table = mount({ layout: "table" });
        expect(["loads", "pulls", "racks"].map(table.hint)).toEqual(["Drag onto a row’s load cell", "Drag onto a row’s pull cell", "Drag onto a row’s rack cell"]);
        cleanup();
        expect(mount({}, true).hint("loads")).toBe("Select a load, then Book");
    });
    test("a draft's card returns its request to the list; a committed one has no such button, nor any on a board that takes no edit", async () => {
        const { card, made } = mount();
        await press(card("loads", "D-3").querySelector('[aria-label="Return D-3 to the list"]')!);
        expect(made.commands.ins!.unbook).toHaveBeenCalledWith("D-3");
        expect(card("loads", "D-1").querySelector('[aria-label^="Return"]')).toBeNull();
        cleanup();
        expect(mount({ editable: false }).container.querySelector('[aria-label^="Return"]')).toBeNull();
    });
});

describe("a press on a card", () => {
    test("picks a request, or a booking removed; pressed again lets it go", async () => {
        const { card, made } = mount();
        await press(card("loads", "D-4"));
        expect(made.board.pick).toEqual({ type: "request", kind: "ins", request: "D-4" });
        await press(card("loads", "D-9"));
        expect(made.board.pick).toEqual({ type: "removed", kind: "ins", booking: "i9" });
        await press(card("loads", "D-9"));
        expect(made.board.pick).toBeUndefined();
    });
    test("selects the booking of a request allocated, and a resource; pressed again lets it go", async () => {
        const { card, made } = mount();
        await press(card("pulls", "P-1"));
        expect(made.board.selection).toEqual({ type: "booking", kind: "outs", id: "o1" });
        await press(card("pulls", "P-1"));
        expect(made.board.selection).toBeUndefined();
        await press(card("racks", "Rack B"));
        expect(made.board.selection).toEqual({ type: "resource", slot: "racks", key: "t2" });
    });
    test("with a free place of its kind selected, its foot books it there; another kind's place it lets go", async () => {
        const { card, foot, made } = mount();
        act(() => made.board.select({ type: "slot", kind: "ins", lane: "d1", at: on(0, 15, 30) }));
        await press(card("loads", "D-4"));
        expect(made.board.selection).toEqual({ type: "slot", kind: "ins", lane: "d1", at: on(0, 15, 30) });
        const button = foot("loads")!.querySelector("button")!;
        expect([button.textContent, foot("loads")!.textContent]).toEqual(["Book into Dock 1 15:30", expect.stringContaining("D-4 · 9 t")]);
        fireEvent.click(button);
        expect(made.drop).toHaveBeenCalledWith({ type: "request", kind: "ins", request: "D-4" }, { type: "lane", kind: "ins", lane: "d1", at: on(0, 15, 30) });
        await press(card("pulls", "P-2"));
        expect(made.board.selection).toBeUndefined();
        expect([foot("loads"), foot("pulls")!.textContent, foot("pulls")!.querySelector("button")]).toEqual([null, "Click a free place in a gate, or a ranked rack, to book P-2 · 7 t there.", null]);
    });
    test("a place it does not go says why, its button off", async () => {
        const { card, foot, made } = mount({ verdict: () => ({ allowed: false, caption: "taken", warn: false, refusal: { word: "Taken", text: "" }, reason: "Dock 1 is taken until 11:00", pending: false, run: undefined }) });
        act(() => made.board.select({ type: "slot", kind: "ins", lane: "d1", at: on(0, 9, 30) }));
        await press(card("loads", "D-4"));
        expect(foot("loads")!.textContent).toContain("Can’t: Dock 1 is taken until 11:00");
        expect(foot("loads")!.querySelector("button")!.disabled).toBe(true);
    });
});

describe("the resources that fit what is picked", () => {
    const fits = new Map<string, Fit>([
        ["t2", variant("fits", { score: 0.4, why: "Room for 50 t", warn: none })], ["t1", variant("fits", { score: 0.9, why: "Nearest", warn: some("Mixed") })], ["t3", variant("refused", { reason: "Full" })],
    ] as unknown as readonly (readonly [string, Fit])[]);
    test("alone, best first, each with the fit's reason, a press on one booking it there, under a chip that lets the pick go", async () => {
        const { card, cards, pane, container, made } = mount({ fits });
        expect(cards("racks")).toHaveLength(3);
        await press(card("loads", "D-4"));
        // Grouped still: the best fit's group leads.
        expect(cards("racks").map(el => el.getAttribute("data-library-item"))).toEqual([panelGripKey({ type: "resource", slot: "racks", resource: "t1" }), panelGripKey({ type: "resource", slot: "racks", resource: "t2" })]);
        expect(card("racks", "Rack A").textContent).toContain("Nearest");
        expect(container.querySelector('[data-tab-key="racks"]')!.getAttribute("data-count")).toBe("2 of 3");
        expect(pane("racks").querySelector("[data-allocation-find]")!.textContent).toContain("Fits · D-4 · 9 t");
        await press(card("racks", "Rack B"));
        expect(made.drop).toHaveBeenCalledWith({ type: "request", kind: "ins", request: "D-4" }, { type: "resource", slot: "racks", resource: "t2" });
        await press(pane("racks").querySelector('[data-allocation-find] [aria-label="Clear pick · D-4 · 9 t"]')!);
        expect(made.board.pick).toBeUndefined();
        expect(cards("racks")).toHaveLength(3);
    });
    test("while the answer is on its way, every one, the pane busy; with none that fit, it says so", async () => {
        const waiting = mount({ pending: true });
        await press(waiting.card("loads", "D-4"));
        expect([waiting.cards("racks").length, waiting.pane("racks").getAttribute("aria-busy")]).toEqual([3, "true"]);
        cleanup();
        const none = mount({ fits: new Map([["t1", fits.get("t3")!]]) });
        await press(none.card("loads", "D-4"));
        expect(none.cards("racks")).toHaveLength(0);
        expect(none.pane("racks").textContent).toContain("No rack fits");
    });
    test("a drag's have no chip, and a resource's own drag asks nothing", () => {
        const linking = mount({ fits, grip: { type: "link", kind: "ins", booking: "i1", resource: "t2" } });
        expect([linking.cards("racks").length, linking.pane("racks").querySelector("[data-allocation-find]")]).toEqual([2, null]);
        cleanup();
        expect(mount({ fits, grip: { type: "resource", slot: "racks", resource: "t1" } }).cards("racks")).toHaveLength(3);
    });
});

test("a card about to be dragged arms its grip, by a pointer or by its pick-up key; none on a board that takes no drag", () => {
    const { card, made } = mount();
    fireEvent.pointerDown(card("loads", "D-4"));
    expect(made.arm).toHaveBeenCalledWith({ type: "request", kind: "ins", request: "D-4" });
    fireEvent.keyDown(card("racks", "Rack A"), { key: " " });
    expect(made.arm).toHaveBeenLastCalledWith({ type: "resource", slot: "racks", resource: "t1" });
    cleanup();
    const readOnly = mount({ editable: false });
    fireEvent.pointerDown(readOnly.card("loads", "D-4"));
    expect(readOnly.made.arm).not.toHaveBeenCalled();
});
