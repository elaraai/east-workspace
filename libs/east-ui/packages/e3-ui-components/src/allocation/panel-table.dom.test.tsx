/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A panel's table (#2096), over a small board made by hand (`panels-chrome.test-utils.tsx`): the bookings that land and those
 * that draw, their lines and what each says of its rack; the ledger, closed and opened, and with no stock; what a press selects
 * and lights; each cell's Chooser, a drag and a pick; a day not read; and nothing left to show. The board's drags and its stock
 * are its own: its commands are a test's to read, and its fit a test's to answer.
 */
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { useSlotRecipe } from "@chakra-ui/react";
import { none, some, variant } from "@elaraai/east";
import { DragLayerProvider } from "@elaraai/east-ui-components";
import { pointAt } from "@elaraai/east-ui-components/testing";
import { act } from "../e3-web-mount.test-utils.js";
import type { AllocationStyles, Fit } from "./model.js";
import type { Placement } from "./panel-fit.js";
import { PanelTable, tableLeast } from "./panel-table.js";
import { requestAsk, requestSections } from "./panel-table-choices.js";
import { HELD, PLAN, PanelsHost, booking, on, payloadOf, testBoard, themed, type BoardOptions, type TestBoard } from "./panels-chrome.test-utils.js";
import { holderScale, type HolderBoard, type KindBoard, type PanelsBoard } from "./panels-board.js";
import { usePanelsDrag } from "./panels-drag.js";
import { linkedOf, type PanelSelection } from "./panels-model.js";
import { movesByResource, movesOf, stockViews } from "./stock.js";
import { bookingCode } from "./inspector-model.js";

class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

// The rows' virtualiser reads its viewport, which jsdom does not lay out.
beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return this.matches("[data-virtual-rows]") ? 900 : 0; });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) { return this.matches("[data-virtual-rows]") ? 900 : 0; });
});
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

const COMMANDS = ["book", "remove", "unlink", "link", "land", "move", "replace", "fillWith", "fill", "restore", "restoreInto"] as const;
type Spies = Record<(typeof COMMANDS)[number], ReturnType<typeof vi.fn>>;
const spies = (): Spies => Object.fromEntries(COMMANDS.map(name => [name, vi.fn(() => true)])) as unknown as Spies;

/** What a test makes its table of, over the board's own options. */
interface TableOptions extends BoardOptions {
    readonly read?: PanelsBoard["read"];
    /** Why a booking is locked, by its key. */
    readonly locked?: Readonly<Record<string, string>>;
    readonly fit?: (placement: Placement) => Fit | undefined;
    /** Clears the narrowing. */
    readonly clear?: () => void;
    readonly bands?: PanelsBoard["payload"]["table"]["bands"];
}
const FITS = (placement: Placement): Fit => variant("fits", { score: 1, why: `room for ${placement.quantity} t`, warn: none });

/** The hand-made board with what its Table reads: its bins and its stock over the period, its own drags, what it follows and its open rows. */
function useTableBoard(base: PanelsBoard, options: TableOptions, commands: Record<string, Spies>): PanelsBoard {
    const styles = useSlotRecipe({ key: "allocationBuilder" })({}) as unknown as AllocationStyles;
    const [opened, setOpened] = useState<ReadonlySet<string>>(new Set()), [follow, setFollow] = useState<PanelsBoard["follow"]>({ nonce: 0, soft: false });
    const { payload, range, period, selection, bookings } = base, id = (slot: string, key: string) => `${slot}|${key}`;
    const kinds = base.kinds.map((kind): KindBoard => ({
        ...kind,
        value: options.clear === undefined ? kind.value : { ...kind.value, slice: some({ slice: { clearAll: options.clear, parts: [] } }) } as unknown as KindBoard["value"],
        commands: { canEdit: () => base.editable, bookingLocked: (key: string) => options.locked?.[key], bookingSays: (key: string) => options.locked?.[key], bookingOrigin: () => undefined, ...commands[kind.slot] } as unknown as KindBoard["commands"],
        fit: { ask: () => {}, reply: (placements: readonly Placement[]) => ({ state: "judged", verdicts: placements.map(options.fit ?? FITS), basis: "ranked by room" }), error: undefined, retry: () => {} } as unknown as KindBoard["fit"],
    }));
    const moves = movesByResource(kinds.flatMap(kind => movesOf(kind.value.booking, kind.plan.bookings, b => bookingCode(kind.context, b, kind.value.labels))));
    const holders = base.holders.map((holder): HolderBoard => {
        const { scale, bins } = holderScale(holder.panel, period, range, undefined), stocks = payload.holders.get(holder.slot)!.stocks;
        const over = stocks.type === "some" ? stockViews(holder.resources, stocks.value, moves, bins, undefined) : undefined;
        return { ...holder, kinds, scale, bins, stock: key => over?.get(key)?.view };
    });
    const inspect = (next: PanelSelection | undefined) => { base.inspect(next); if (next !== undefined) setFollow(was => ({ nonce: was.nonce + 1, soft: false })); };
    const board: Omit<PanelsBoard, "drag"> = {
        ...base, styles, kinds, holders, follow, inspect, select: inspect, read: options.read ?? { state: "held" }, linked: (kind, key) => linkedOf(kind, key, selection, bookings),
        payload: options.bands === undefined ? payload : { ...payload, table: { bands: options.bands } },
        kindOf: slot => kinds.find(kind => kind.slot === slot), holderOf: slot => holders.find(holder => holder.slot === slot),
        isOpen: (slot, key) => opened.has(id(slot, key)), toggleRow: (slot, key) => setOpened(was => { const next = new Set(was); if (!next.delete(id(slot, key))) next.add(id(slot, key)); return next; }),
        reveal: (slot, key) => setFollow(was => ({ nonce: was.nonce + 1, soft: false, thing: { slot, key } })),
    };
    const drag = usePanelsDrag(board, { enabled: board.editable, pick: board.pick, onRefuse: () => {} });
    return { ...board, drag };
}

/** The board's table of a slot, live. */
function Host({ base, options, slot, commands, made }: { base: PanelsBoard; options: TableOptions; slot: string; commands: Record<string, Spies>; made: TestBoard }) {
    const board = useTableBoard(base, options, commands);
    made.board = board;
    return <PanelTable board={board} slot={slot} />;
}

/** One panel's table, and what a test reads of it. */
function mount(slot: string, options: TableOptions = {}, around: (table: ReactNode) => ReactNode = table => table) {
    const made = testBoard(), commands: Record<string, Spies> = { ins: spies(), outs: spies() }, payload = payloadOf({ layout: "table", ...options });
    const draw = (now: TableOptions) => themed(<DragLayerProvider>{around(<PanelsHost options={now} payload={payload} made={testBoard()}>{base => <Host base={base} options={now} slot={slot} commands={commands} made={made} />}</PanelsHost>)}</DragLayerProvider>);
    const view = render(draw(options)), c = view.container;
    const one = (selector: string) => c.querySelector<HTMLElement>(selector)!, all = (selector: string) => [...c.querySelectorAll<HTMLElement>(selector)];
    return {
        c, made, commands, one, all, redraw: (now: TableOptions) => view.rerender(draw(now)),
        heads: () => [...one("[data-allocation-table-head]").children].map(cell => cell.textContent),
        bands: () => all("[data-allocation-band]").map(band => band.textContent),
        rows: () => all("[data-allocation-row]").map(row => row.getAttribute("data-kind") === "free" ? `${cells(row)[0]} ${cells(row)[1]} ${idle(row)}` : `${cells(row)[0]} ${cells(row)[1]} ${code(row)}`),
        booking: (id: string) => one(`[data-allocation-row="booking:${id}"]`), free: (lane: string, time: string) => all("[data-kind=free]").find(row => cells(row)[0] === time && cells(row)[1] === lane)!,
        resource: (key: string) => one(`[data-allocation-resource="${key}"]`),
        select: async (next: PanelSelection | undefined) => { await act(async () => { made.board.inspect(next); }); },
    };
}
const cells = (row: HTMLElement) => [...row.children].map(cell => cell.textContent);
const idle = (row: HTMLElement) => row.querySelector("[data-say=idle]")!.textContent;
const code = (row: HTMLElement) => row.querySelector("[data-allocation-chip=request] > span:not([data-icon-role])")!.textContent;
const press = async (el: Element) => { await act(async () => { fireEvent.click(el); }); };
const button = (el: HTMLElement, name: string) => within(el).getByRole("button", { name });
/** The Chooser open: its sections, and a choice of one of its options. */
const chooser = () => {
    const list = document.querySelector<HTMLElement>("[data-chooser]")!, label = (option: Element) => option.querySelector("span:nth-child(2) > span:first-child")!.textContent;
    const options = [...list.querySelectorAll<HTMLElement>("[role=option]")];
    return {
        sections: [...list.querySelectorAll("[role=group]")].map(group => [group.getAttribute("aria-label"), [...group.querySelectorAll("[role=option]")].map(label)]),
        option: (name: string) => options.find(option => label(option) === name)!,
    };
};
/** Picks something up and rests it over a target, past the 5px a drag waits for. */
async function hover(from: Element, into: Element) {
    await act(async () => { pointAt(from); fireEvent.pointerDown(from, { pointerId: 1, pointerType: "mouse", button: 0, clientX: 0, clientY: 0 }); pointAt(into); fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: 10, clientY: 10 }); });
    await act(async () => { fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: 12, clientY: 12 }); });
}
const release = async () => { await act(async () => { fireEvent.pointerUp(document, { pointerId: 1, pointerType: "mouse", clientX: 12, clientY: 12 }); }); };
/** The plan with one more, or another, booking that lands. */
const withIn = (id: string, made: ReturnType<typeof booking>): NonNullable<BoardOptions["plan"]> => ({ ins: [...PLAN.ins.filter(([key]) => key !== id), [id, made]], outs: PLAN.outs });

describe("the least width of a panel's table", () => {
    test("its columns', the app's in the Table among them, and its scrollbar's: never under the 12px a virtual pane keeps", () => {
        const kind = (flow: "in" | "out", columns: boolean[] = []) => ({ flow, value: { columns: columns.map(table => ({ table })) } }) as unknown as KindBoard;
        expect([tableLeast(kind("in"), 12), tableLeast(kind("out"), 0), tableLeast(undefined, 8), tableLeast(undefined, 15)]).toEqual([716, 644, 660, 663]);
        expect(tableLeast(kind("in", [true, false, true]), 12)).toBe(716 + 2 * 72);
    });
});

describe("a panel whose bookings land", () => {
    test("its heads in the board's words; its bands, each what it holds and how many runs are free; its rows by time, a run of free bins cut at each band", () => {
        const t = mount("docks");
        expect(t.heads()).toEqual(["Time", "Dock", "Load", "QTY", "Rack", "Lands", "Stock", "Status"]);
        expect(t.bands()).toEqual(["06:00–12:00124 t · 3 free", "12:00–18:00112 t · 3 free", "18:00–24:0000 t · 2 free"]);
        expect(t.rows()).toEqual([
            "06:00 Dock 1 free for 3.5 h", "06:00 Dock 2 free for 6 h", "09:30 Dock 1 D-1", "11:00 Dock 1 free for 1 h",
            "12:00 Dock 1 free for 1 h", "12:00 Dock 2 free for 6 h", "13:00 Dock 1 D-3", "13:30 Dock 1 free for 4.5 h", "18:00 Dock 1 free for 4 h", "18:00 Dock 2 free for 4 h",
        ]);
    });
    test("a booking on one resource is one line: when it lands, by its bin, and what is there with it, of the most", () => {
        const row = mount("docks").booking("i1");
        expect(cells(row)).toEqual(["09:30", "Dock 1", "D-1Bulk", "24 t", "Rack B", "06:00–10:00", "34 of 60 t", "Committed"]);
        expect([row.getAttribute("data-lines"), row.hasAttribute("data-draft"), row.querySelector("[data-allocation-chip=resource]")!.getAttribute("title")]).toEqual([null, false, "Rack B"]);
    });
    test("one on two is a line each, the largest first, each with how much; over its most says by how much, and the row says Check and why", () => {
        const t = mount("docks"), row = t.booking("i3");
        expect(row.getAttribute("data-lines")).toBe("2");
        expect([...row.querySelectorAll<HTMLElement>("[data-allocation-chip=part]")].map(part => part.textContent)).toEqual(["Rack C8 t", "Rack A4 t"]);
        expect([...row.querySelectorAll<HTMLElement>("[data-allocation-figure]")].map(f => [f.textContent, f.getAttribute("data-tone")])).toEqual([["3 t over", "danger"], ["4 of 40 t", null]]);
        const status = row.querySelector<HTMLElement>("[data-status]")!;
        expect([status.getAttribute("data-status"), status.title, status.querySelector("[data-status-word]")!.textContent]).toEqual(["Check", "Check · Rack C: over max by 3 t", "Check"]);
        expect(row.hasAttribute("data-draft")).toBe(true);
        // The second line's cells stand in their own columns, on their own line.
        const second = row.querySelectorAll<HTMLElement>("[data-allocation-figure]")[1]!;
        expect([second.style.getPropertyValue("--cell-line"), second.style.gridColumnStart]).toEqual(["2", "7"]);
    });
    test("what is unallocated is a line of its own, and on nothing, the row's one line; neither is where its status is wrong", () => {
        const part = mount("docks", { plan: withIn("i1", booking("d1", on(0, 9, 30), 90, "D-1", [["t2", 16]], 24)) }).booking("i1");
        expect([part.getAttribute("data-lines"), part.querySelector("[data-allocation-placeholder=remainder]")!.textContent, part.querySelector("[data-allocation-rest]")!.textContent]).toEqual(["2", "rack", "8 t unallocated"]);
        expect(part.querySelector("[data-status]")!.getAttribute("data-status")).toBe("Unsaved");
        cleanup();
        const bare = mount("docks", { plan: withIn("i1", booking("d1", on(0, 9, 30), 90, "D-1", [], 24)) }).booking("i1");
        expect([bare.getAttribute("data-lines"), idle(bare), bare.querySelector("[data-allocation-rest]")!.textContent]).toEqual([null, "no rack", "24 t unallocated"]);
    });
    test("a band folds, and says so", async () => {
        const t = mount("docks");
        await press(t.all("[data-allocation-band]")[0]!);
        expect(t.bands()[0]).toBe("06:00–12:00124 t · 3 free · collapsed");
        expect(t.rows()[0]).toBe("12:00 Dock 1 free for 1 h");
    });
    test("resources that keep no stock: the day's load, and what each takes, in place of it", () => {
        const t = mount("docks", { stocked: false });
        expect(t.heads()[6]).toBe("Load");
        expect(t.booking("i1").querySelector("[data-allocation-figure]")!.textContent).toBe("24 t · takes 0–60");
    });
});

describe("a panel whose bookings draw", () => {
    test("what is there as each does, and what it leaves; short, by how much", () => {
        const t = mount("gates");
        expect(t.heads()).toEqual(["Time", "Gate", "Pull", "QTY", "Rack", "There", "Leaves", "Status"]);
        expect(cells(t.booking("o1"))).toEqual(["12:00", "Gate 1", "P-1Bulk", "12 t", "Rack B", "34 t", "22 t", "Committed"]);
        cleanup();
        const early = mount("gates", { plan: { ins: PLAN.ins, outs: [["o1", booking("g1", on(0, 7), 120, "P-1", [["t2", 12]])]] } }).booking("o1");
        expect(cells(early).slice(5)).toEqual(["10 t", "2 t short", "Check"]);
        expect(early.querySelector<HTMLElement>("[data-status]")!.title).toBe("Check · Rack B: 2 short at 07:00");
    });
});

describe("a panel that holds: the ledger", () => {
    test("closed, a row a resource: its trouble, what is booked on it by kind, what lands, what is drawn, what it ends with, and its meter", () => {
        const t = mount("racks");
        expect(t.heads()).toEqual(["Rack", "When", "Booked", "In", "Out", "Stock", "Of max"]);
        expect(t.all("[data-allocation-resource]").map(cells)).toEqual([
            ["Rack A", "", "1 load", "+4", "", "4", ""], ["Rack B", "", "1 load · 1 pull", "+24", "−12", "22", ""], ["Rack C", "over max by 3 t", "1 load", "+8", "", "23", ""],
        ]);
        expect(t.all("[data-allocation-meter]").map(meter => [meter.title, meter.querySelector<HTMLElement>("[style*=width]")!.style.width])).toEqual([
            ["Rack A at the day’s end: 4 of 40 t", "10%"], [`Rack B at the day’s end: 22 of 60 t`, `${22 / 60 * 100}%`], ["Rack C at the day’s end: 23 of 20 t", "100%"],
        ]);
    });
    test("opened by its caret, what was there, then each move: its time, its booking, how much, and what is there after", async () => {
        const t = mount("racks"), caret = button(t.resource("t2"), "Open Rack B");
        await press(caret);
        expect(cells(t.one("[data-allocation-before=t2]"))).toEqual(["", "06:00", "On hand", "", "", "10", ""]);
        expect(t.all("[data-allocation-move]").map(cells)).toEqual([["", "09:30", "D-1Dock 1 · 09:30", "+24", "", "34", ""], ["", "12:00", "P-1Gate 1 · 12:00", "", "−12", "22", ""]]);
        expect(t.all("[data-allocation-move]").map(row => row.firstElementChild!.hasAttribute("data-last"))).toEqual([false, true]);
        expect(button(t.resource("t2"), "Close Rack B").getAttribute("aria-expanded")).toBe("true");
        // The caret opens the row, and selects nothing.
        expect(t.made.board.selection).toBeUndefined();
        await press(button(t.resource("t2"), "Close Rack B"));
        expect(t.all("[data-allocation-move]")).toEqual([]);
    });
    test("over a week, its moves by their day, another day's among them", async () => {
        const t = mount("racks", { period: "week" });
        await press(button(t.resource("t1"), "Open Rack A"));
        expect(t.all("[data-allocation-move]").map(row => cells(row).slice(1, 4))).toEqual([["Tue 11", "D-3Dock 1 · 13:00", "+4"], ["Wed 12", "D-2Dock 2 · 08:00", "+6"]]);
        expect(cells(t.resource("t1")).slice(2)).toEqual(["2 loads", "+10", "", "10", ""]);
    });
    test("with nothing booked it has no caret, and says so; with no stock kept, the day's load alone", () => {
        const none_ = mount("racks", { plan: { ins: [], outs: [] } });
        expect(cells(none_.resource("t2")).slice(1, 6)).toEqual(["", "nothing booked", "", "", "10"]);
        expect(none_.all("[data-allocation-caret]")).toEqual([]);
        cleanup();
        const loads = mount("racks", { stocked: false });
        expect(loads.heads()[5]).toBe("Load");
        expect(loads.all("[data-allocation-caret]")).toEqual([]);
        expect(cells(loads.resource("t2")).slice(3, 6)).toEqual(["", "", "24"]);
    });
});

describe("the selection", () => {
    test("a press on a row selects its booking, or the free run from its start; on a resource, the resource; on a move, its booking", async () => {
        const t = mount("docks");
        await press(t.booking("i1"));
        expect(t.made.board.selection).toEqual({ type: "booking", kind: "ins", id: "i1" });
        expect(t.all("[data-allocation-row][data-selected]").map(row => row.getAttribute("data-allocation-row"))).toEqual(["booking:i1"]);
        expect(t.booking("i1").querySelector("[data-allocation-chip=resource]")!.getAttribute("data-linked")).toBe("direct");
        await press(t.free("Dock 2", "06:00"));
        expect(t.made.board.selection).toEqual({ type: "slot", kind: "ins", lane: "d2", at: on(0, 6) });
        expect(t.free("Dock 2", "06:00").hasAttribute("data-selected")).toBe(true);
        // A place inside a run, as the Timeline selects one, is the run's row.
        await t.select({ type: "slot", kind: "ins", lane: "d2", at: on(0, 8) });
        expect(t.all("[data-allocation-row][data-selected]")).toEqual([t.free("Dock 2", "06:00")]);
        cleanup();
        const ledger = mount("racks");
        await press(ledger.resource("t2"));
        expect(ledger.made.board.selection).toEqual({ type: "resource", slot: "racks", key: "t2" });
        await press(button(ledger.resource("t2"), "Open Rack B"));
        await press(ledger.all("[data-allocation-move]")[1]!);
        expect(ledger.made.board.selection).toEqual({ type: "booking", kind: "outs", id: "o1" });
    });
    test("lights what shares its allocation: a booking of the other kind through it, a selected resource's bookings directly", async () => {
        const t = mount("gates"), linked = () => t.booking("o1").querySelector("[data-allocation-chip=request]")!.getAttribute("data-linked");
        expect(linked()).toBeNull();
        await t.select({ type: "booking", kind: "ins", id: "i1" });
        expect(linked()).toBe("through");
        await t.select({ type: "resource", slot: "racks", key: "t2" });
        expect(linked()).toBe("direct");
        await t.select({ type: "resource", slot: "racks", key: "t1" });
        expect(linked()).toBeNull();
    });
    test("a booking's resources take the selected fill in the ledger; the ring is on the name while it is closed, and on its move once open", async () => {
        const t = mount("racks"), filled = () => t.all("[data-allocation-resource][data-selected]").map(row => row.getAttribute("data-allocation-resource")), name = (key: string) => t.resource(key).querySelector("[title][data-linked]");
        await t.select({ type: "booking", kind: "ins", id: "i3" });
        expect(filled()).toEqual(["t1", "t3"]);
        expect([name("t1") !== null, name("t2") !== null]).toEqual([true, false]);
        await press(button(t.resource("t1"), "Open Rack A"));
        expect(name("t1")).toBeNull();
        const move = t.one("[data-allocation-move]");
        expect([move.hasAttribute("data-selected"), move.querySelector("[data-allocation-chip]")!.getAttribute("data-linked")]).toEqual([true, "direct"]);
    });
    test("is brought into view: its band opens for it, and the pane scrolls only where it is out of sight", async () => {
        const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(220), t = mount("docks"), pane = () => t.one("[data-virtual-rows]");
        await press(t.all("[data-allocation-band]")[1]!);
        expect(t.booking("i3")).toBeNull();
        await act(async () => { t.made.board.reveal("docks", "i3"); });
        expect(t.booking("i3")).not.toBeNull();
        // Its row starts under a head of 38, four rows of 36, a head and two rows more: a third of the view is left over it.
        const y = 38 + 4 * 36 + 38 + 2 * 36;
        expect(pane().scrollTop).toBe(Math.round((y - (220 - 36) / 3) / 36) * 36);
        const rested = pane().scrollTop;
        await t.select({ type: "booking", kind: "ins", id: "i3" });
        expect(pane().scrollTop).toBe(rested);
        // Another panel's thing moves nothing here.
        await act(async () => { t.made.board.reveal("racks", "t1"); });
        expect(pane().scrollTop).toBe(rested);
        height.mockRestore();
    });
});

describe("editing in a row", () => {
    test("the chips' × take the booking off the plan, or one allocation off it, and select nothing", async () => {
        const t = mount("docks");
        await press(button(t.booking("i1"), "Remove D-1 from the plan · it moves to Loads"));
        expect(t.commands.ins!.remove).toHaveBeenCalledWith("i1");
        await press(button(t.booking("i3"), "Return D-3 to Loads"));
        await press(button(t.booking("i3"), "Unlink D-3 from Rack A"));
        expect(t.commands.ins!.unlink).toHaveBeenCalledWith("i3", "t1");
        expect(t.made.board.selection).toBeUndefined();
        cleanup();
        const ledger = mount("racks");
        await press(button(ledger.resource("t2"), "Open Rack B"));
        await press(button(ledger.all("[data-allocation-move]")[1]!, "Unlink P-1 from Rack B"));
        expect(ledger.commands.outs!.unlink).toHaveBeenCalledWith("o1", "t2");
    });
    test("a free run's Chooser books at its start; one whose length has no room there is refused, saying who is in the way", async () => {
        const t = mount("docks");
        await press(button(t.free("Dock 1", "11:00"), "Choose a load for Dock 1 at 11:00, or drag one here"));
        // D-5 takes 1.5 h: its row is cut at the band's edge, and the lane is free past it until 13:00.
        expect(chooser().option("D-5").textContent).not.toContain("is there until");
        // Opening it selects its row, as a press on the row does; a choice in it, drawn outside the row, is no press on the row.
        expect(t.made.board.selection).toEqual({ type: "slot", kind: "ins", lane: "d1", at: on(0, 11) });
        await t.select(undefined);
        await press(chooser().option("D-4"));
        expect(t.commands.ins!.book).toHaveBeenCalledWith("D-4", "d1", on(0, 11), undefined);
        expect(t.made.board.selection).toBeUndefined();
        await press(button(t.free("Dock 1", "12:00"), "Choose a load for Dock 1 at 12:00, or drag one here"));
        const late = chooser().option("D-5");
        expect([late.getAttribute("aria-disabled"), late.textContent]).toEqual(["true", expect.stringContaining("D-3 is there until 13:30")]);
    });
    test("a booking's request is replaced by another that fits its resource", async () => {
        const t = mount("docks", { fit: ({ request, quantity }) => request === "D-9" ? variant("refused", { group: "Other", reason: "too light", measure: variant("none", null) }) : variant("fits", { score: 1, why: `room for ${quantity} t`, warn: none }) });
        await press(button(t.booking("i1"), "Replace D-1 with another load"));
        const { sections, option } = chooser();
        expect(sections[0]).toEqual(["Current", ["D-1"]]);
        expect(option("D-9").textContent).toContain("too light");
        await press(option("D-5"));
        expect(t.commands.ins!.replace).toHaveBeenCalledWith("i1", "D-5");
    });
    test("an allocation's resource and when it lands each have their Chooser; one that draws lands at no time of its own", async () => {
        const t = mount("docks");
        await press(button(t.booking("i1"), "Change the rack"));
        await press(chooser().option("Rack A"));
        expect(t.commands.ins!.link).toHaveBeenCalledWith("i1", "t1", "t2");
        await press(t.booking("i1").querySelector("[data-allocation-lands]")!);
        expect(document.querySelectorAll("[data-chooser] [role=option]").length).toBeGreaterThan(1);
        cleanup();
        const ledger = mount("racks");
        await press(button(ledger.resource("t2"), "Open Rack B"));
        expect(ledger.all("[data-allocation-move]").map(row => row.querySelector("[data-allocation-lands]") !== null)).toEqual([true, false]);
    });
    test("a board that takes no edit has the same rows and no control in them; a locked booking says why, alone", () => {
        const t = mount("docks", { editable: false });
        expect(t.rows()).toHaveLength(10);
        expect(t.all("[data-allocation-row] button")).toEqual([]);
        cleanup();
        const locked = mount("docks", { locked: { i1: "Loaded from the yard system" } });
        expect([locked.booking("i1").hasAttribute("data-locked"), locked.booking("i1").querySelectorAll("button").length]).toEqual([true, 0]);
        expect(locked.booking("i1").querySelector<HTMLElement>("[data-allocation-chip=request]")!.title).toContain("Loaded from the yard system");
        expect(locked.booking("i3").querySelectorAll("button").length).toBeGreaterThan(0);
    });
});

describe("what a request's Chooser offers", () => {
    const at = (booked: string | undefined, lane = "d1", when = on(0, 9, 30)) => ({ lane, at: when, booking: booked });
    const said = (sections: ReturnType<typeof requestSections>) => sections.map(({ label, options }) => [label, options.map(option => [option.key, option.state])]);
    const ins = () => mount("docks").made.board.kinds[0]!;
    test("in place of a booking: each request still to book, asked on the resource the booking is on, what it has there left out; none booked on another day", () => {
        const kind = ins(), ask = requestAsk(kind, "i1")!;
        expect(ask.placements).toEqual([["D-4", 9], ["D-5", 18], ["D-9", 5]].map(([request, quantity]) => ({ booking: "i1", request, label: request, resource: "t2", quantity, at: on(0, 9, 30), from: "t2" })));
        const verdicts: (Fit | undefined)[] = [variant("fits", { score: 1, why: "room", warn: none }), variant("fits", { score: 2, why: "room", warn: none }), variant("refused", { group: "Other", reason: "too light", measure: variant("none", null) })];
        const sections = said(requestSections(kind, at("i1"), on(0), ask, { state: "judged", verdicts, basis: "ranked by room" }));
        const states = new Map(sections.flatMap(([, options]) => options as [string, string][]));
        expect([sections[0], states.get("D-4"), states.get("D-5"), states.get("D-9"), states.has("D-2")]).toEqual([["Current", [["D-1", "current"]]], "enabled", "enabled", "refused", false]);
    });
    test("on a free run no fit is asked: nothing is on a resource yet; the ones with no room there stand under Doesn’t fit, before those on the plan", () => {
        const kind = ins();
        expect(requestAsk(kind, undefined)).toBeUndefined();
        const sections = requestSections(kind, at(undefined, "d1", on(0, 12)), on(0), undefined, undefined), labels = sections.map(({ label }) => label);
        const refused = sections.find(({ label }) => label === "Doesn’t fit")!;
        expect(refused.options.map(({ key, line }) => [key, line])).toEqual([["D-5", "D-3 is there until 13:30"]]);
        expect(labels.indexOf("Doesn’t fit")).toBeLessThan(labels.indexOf(kind.value.labels.groups.allocated));
    });
    test("while the fit is asked, or cannot answer, no request is offered as one that fits", () => {
        const kind = ins(), ask = requestAsk(kind, "i1")!;
        for (const reply of [{ state: "pending" }, { state: "unavailable", why: "the fit is down" }] as const) {
            const states = new Map(requestSections(kind, at("i1"), on(0), ask, reply).flatMap(({ options }) => options.map(option => [option.key, option.state] as const)));
            expect([states.get("D-4"), states.get("D-5")], reply.state).not.toContain("enabled");
        }
    });
});

describe("a drag, and a pick", () => {
    const requestCell = (row: HTMLElement) => row.querySelector<HTMLElement>("[data-allocation-cell-side=request]")!;
    test("a booking's chip moves to a free run's start, which says so; one with no room there is refused in the words of who is in the way", async () => {
        const t = mount("docks"), chip = t.booking("i1").querySelector("[data-allocation-chip=request]")!;
        await hover(chip, requestCell(t.free("Dock 2", "12:00")));
        expect(t.free("Dock 2", "12:00").querySelector("[data-allocation-placeholder]")!.getAttribute("data-verdict")).toBe("fits");
        await release();
        expect(t.commands.ins!.move).toHaveBeenCalledWith("i1", "d2", on(0, 12));
        await hover(t.booking("i1").querySelector("[data-allocation-chip=request]")!, requestCell(t.free("Dock 1", "12:00")));
        const taken = t.free("Dock 1", "12:00").querySelector<HTMLElement>("[data-allocation-placeholder]")!;
        expect([taken.getAttribute("data-verdict"), taken.title]).toEqual(["refused", "D-3 is there until 13:30"]);
        await release();
        expect(t.commands.ins!.move).toHaveBeenCalledTimes(1);
    });
    test("with a card picked, a free run says a click books it, and the click does", async () => {
        const t = mount("docks");
        await act(async () => { t.made.board.setPick({ type: "request", kind: "ins", request: "D-4" }); });
        const place = button(t.free("Dock 2", "06:00"), "click to book D-4 here");
        await press(place);
        expect(t.commands.ins!.book).toHaveBeenCalledWith("D-4", "d2", on(0, 6), undefined);
        // Another kind's card books nothing here.
        await act(async () => { t.made.board.setPick({ type: "request", kind: "outs", request: "P-2" }); });
        expect(t.free("Dock 2", "06:00").querySelector("[data-allocation-placeholder]")!.hasAttribute("data-verdict")).toBe(false);
    });
});

describe("a day not read, and nothing to show", () => {
    test("each table keeps its heads and draws placeholders; the ledger its resources' names", () => {
        const t = mount("docks", { read: { state: "pending" } });
        expect(t.heads()).toHaveLength(8);
        expect([t.all("[data-allocation-row]").length, t.all("[data-shape]").length > 0]).toEqual([0, true]);
        cleanup();
        const ledger = mount("racks", { read: { state: "pending" } });
        expect(ledger.all("[data-allocation-resource]").map(row => row.textContent)).toEqual(["Rack A", "Rack B", "Rack C"]);
        expect(ledger.resource("t1").querySelectorAll("[data-shape]").length).toBe(6);
    });
    test("a read that failed says so once, and is asked again", async () => {
        for (const slot of ["docks", "racks"]) {
            const retry = vi.fn(), t = mount(slot, { read: { state: "failed", message: "Couldn't read Tue 11 May", retry } });
            const said = t.all("[data-allocation-read-line=failed]");
            expect(said).toHaveLength(1);
            await press(within(said[0]!).getByRole("button"));
            expect(retry).toHaveBeenCalledTimes(1);
            cleanup();
        }
    });
    test("narrowed to nothing, each says so under its heads, and clears the narrowing", async () => {
        for (const [slot, shows] of [["docks", { docks: [] }], ["racks", { racks: [] }]] as const) {
            const clear = vi.fn(), t = mount(slot, { shows, clear });
            expect(t.heads().length).toBeGreaterThan(0);
            await press(within(t.one("[data-allocation-narrowed-empty]")).getByRole("button", { name: "Clear filters" }));
            expect(clear).toHaveBeenCalledTimes(1);
            cleanup();
        }
    });
});

test("what was removed is not on the table: only what is planned is", () => {
    expect(HELD.ins.map(([id]) => id)).toContain("i9");
    expect(mount("docks").booking("i9")).toBeNull();
});
