/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * Optimise on the board (#1409, #2093) on e3: the example's own records of what lands and what is drawn, and an
 * optimiser of the file's own, an `e3.function` that reads both, called by name once a run. One call over the plan day, and
 * while it is out no panel takes a gesture and the history is locked; its answer over both kinds lands as one edit, each
 * booking's mark and ghost in its own kind's panel, the links it changed outlined and the resources they land on lit; one
 * Undo takes it all back, Redo lays it again, and Save commits it a patch a record. In the Table the marks are on both
 * kinds' rows and on the ledger's. An answer that changes one booking of a published day is refused whole, over a week as
 * over a day, and nothing of the rest of it stands.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { East, decodeBeast2For, diffFor, encodeBeast2For, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { editingMessages, optimiseMessages } from "@elaraai/east-ui-components";
import { Allocation, Data, Func, Record, Schedule } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation";
import { act, e3Harness, settle, slot, width, type Example } from "../e3-web-mount.test-utils.js";
import { fitCalls } from "../shared/func/fit-calls.test-utils.js";
import "./index.js";

/** Both kinds' record type: their bookings by key. */
const Bookings = ex.warehouseDeliveries.type;
type Rows = ValueTypeOf<typeof Bookings>;
const Answer = Allocation.Types.OptimiseResult({ ins: Bookings, outs: Bookings });
/** The plan day, Tue 11 May 2027. */
const TUE = new Date("2027-05-11T00:00:00Z"), at = (hour: number, minute = 0, day = 11) => new Date(Date.UTC(2027, 4, day, hour, minute));
/** What the optimiser changes: 3102, moved to an earlier free place in its lane; 5106, put on another resource; 5112, taken off the plan; and D-4512, still waiting, booked. */
const MOVED = "3102", RELINKED = "5106", DROPPED = "5112", ADDED = "elara-1-D-4512";

/** The file's optimiser: it reads both records, the board's unsaved edits laid over them, and answers a patch of each. */
const panelsOptimise = e3.function("panels_test_optimise", {
    inputs: [ex.warehouseDeliveries, ex.warehouseRuns], drafts: [ex.warehouseDeliveries, ex.warehouseRuns],
    args: [Allocation.Types.OptimiseRequest], output: Answer, runner: { runtime: "east-c" },
}, ($, landing, drawing, request) => {
    const ins = $.let(landing.copy()), outs = $.let(drawing.copy());
    const moved = $.const(ins.get(MOVED)), relinked = $.const(outs.get(RELINKED));
    const start = $.const(request.day.addHours(8n)), next = $.const(request.day.addHours(11n));
    $(ins.update(MOVED, { lane: moved.lane, start, end: start.addMinutes(90n), order: moved.order, pallets: moved.pallets, shelves: moved.shelves, lands: moved.lands, note: moved.note }));
    $(ins.insert(East.str`elara-${request.run}-D-4512`, { lane: moved.lane, start: next, end: next.addMinutes(60n), order: some("D-4512"), pallets: 18.0, shelves: new Map([["S-C3", 18.0]]), lands: new Map(), note: none }));
    $(outs.update(RELINKED, { lane: relinked.lane, start: relinked.start, end: relinked.end, order: relinked.order, pallets: relinked.pallets, shelves: new Map([["S-A1", relinked.pallets]]), lands: relinked.lands, note: relinked.note }));
    $(outs.delete(DROPPED));
    return { events: { ins: East.diff(landing, ins), outs: East.diff(drawing, outs) } };
});

const h = e3Harness({ "allocation/allocation": ex, "allocation/optimise-panels": { panelsOptimise } }, { main: "data-allocation-main" });
const calls = fitCalls(h, { request: Allocation.Types.OptimiseRequest, result: Answer });
const NAME = "panels_test_optimise";
/** A summary of what each column has, a part a resource, and the most any of them comes to; over the kinds named. */
const moved = (...kinds: ("ins" | "outs")[]) => East.function([Allocation.Types.SummaryContext(Object.fromEntries(kinds.map(kind => [kind, Bookings.value])))], Allocation.Types.Summary, ($, { columns, figures }) => {
    const totals = $.const(columns.map((_$2, _column, i) => figures.sum((_$3, each) => each.get(i))));
    return {
        columns: columns.map((_$2, _column, i) => East.value({ values: figures.map((_$3, each) => each.get(i)), max: none, label: none, tone: none }, Allocation.Types.SummaryBar)),
        note: some({ text: East.str`Most ${East.Float.roundHalf(totals.maximum())}`, tone: none }),
    };
});
/** The example's board, with the file's optimiser, every panel open. */
const board: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const ins = $.let(Record.bind(ex.warehouseDeliveries, ["patch"])), outs = $.let(Record.bind(ex.warehouseRuns, ["patch"])), days = $.let(Record.bind(ex.warehouseDays, ["patch"]));
    const orders = $.let(Data.bind(ex.warehouseOrders)), pulls = $.let(Data.bind(ex.warehousePulls)), holding = $.let(Data.bind(ex.warehouseShelves));
    const west = $.let(Data.bind(ex.warehouseBays)), east = $.let(Data.bind(ex.warehouseLines));
    const fit = $.let(Func.bind(ex.warehouseShelfFit)), optimise = $.let(Func.bind(panelsOptimise));
    return Allocation({
        id: "optimisePanels", title: "Panels", inspector: true, optimise,
        panels: [
            { of: "west", every: variant("minutes", 30), hours: { from: 6, to: 15 }, summary: { title: "In", of: moved("ins") } },
            { of: "middle", every: { day: variant("hours", 4) }, summary: { title: "Held", of: moved("ins", "outs") } },
            { of: "east", every: variant("hours", 1), hours: { from: 6, to: 22 }, summary: { title: "Out", of: moved("outs") } },
        ],
        view: { layout: "timeline", date: TUE },
        events: {
            ins: Schedule.events(ins, { name: "Arrival", icon: "box", start: "start", end: "end", resource: { field: "lane", of: "west" }, request: { field: "order", of: "orders" },
                quantity: { field: "pallets", unit: "pal" }, allocations: { field: "shelves", of: "middle", lands: "lands" } }),
            outs: Schedule.events(outs, { name: "Draw", icon: "play", start: "start", end: "end", resource: { field: "lane", of: "east" }, request: { field: "order", of: "pulls" },
                quantity: { field: "pallets", unit: "pal" }, allocations: { field: "shelves", of: "middle", flow: "out" } }),
        },
        resources: {
            west: Schedule.resources(west.read(), { name: "West", icon: "box", label: l => l.name }), east: Schedule.resources(east.read(), { name: "East", icon: "box", label: l => l.name }),
            middle: Schedule.resources(holding.read(), { name: "Middle", icon: "box", label: s => s.name, min: _s => 0.0, max: s => s.max, stock: s => ({ at: s.countedAt, quantity: s.counted }) }),
        },
        requests: {
            orders: Allocation.requests(orders.read(), { label: o => o.code, quantity: o => o.pallets, duration: o => variant("hours", o.hours) }),
            pulls: Allocation.requests(pulls.read(), { label: o => o.code, quantity: o => o.pallets, duration: o => variant("hours", o.hours) }),
        },
        fit: { ins: fit, outs: fit },
        periods: Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "published" } }),
        library: [Allocation.library.requests("orders"), Allocation.library.requests("pulls")],
    });
}))) };

async function press(node: Element | null) { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(); }
const eye = (c: HTMLElement) => c.querySelector<HTMLButtonElement>("[data-optimise-button]");
const toolbar = (c: HTMLElement) => within(slot(c, "toolbar"));
const history = (c: HTMLElement, name: string) => toolbar(c).getByRole("button", { name });
const banner = (c: HTMLElement, kind: string) => c.querySelector<HTMLElement>(`[data-optimise-banner="${kind}"]`);
const words = (el: HTMLElement) => [el.querySelector("[data-banner-title]")!.textContent, el.querySelector("[data-banner-body]")!.textContent];
const lit = (c: HTMLElement) => c.querySelector("[data-allocation-frame]")!.hasAttribute("data-optimise-lit");
const panel = (c: HTMLElement, of: string) => c.querySelector<HTMLElement>(`[data-allocation-panel-box="${of}"]`)!;
/** A panel's marks: each marked booking's key and operation. */
const marks = (c: HTMLElement, of: string) => [...panel(c, of).querySelectorAll("[data-allocation-card][data-op]")].map(el => [el.getAttribute("data-allocation-card"), el.getAttribute("data-op")]).sort();
const ghosts = (c: HTMLElement, of: string) => [...panel(c, of).querySelectorAll("[data-allocation-ghost]")].map(el => [el.getAttribute("data-allocation-ghost"), el.getAttribute("data-op")]);
/** Waits for a run's answer to land. */
const landed = (c: HTMLElement) => waitFor(() => expect(c.querySelector(`[data-allocation-card="${ADDED}"][data-op="add"]`)).not.toBeNull(), { timeout: 15_000 });
const commits = async () => [(await h.history(ex.warehouseDeliveries)).commits.length, (await h.history(ex.warehouseRuns)).commits.length];
/** The board, its three panels open side by side, once its day is read. */
async function mounted() {
    const { container } = await h.mount(board);
    // Room for the three of them in the Table too.
    await width(2600);
    await waitFor(() => expect(container.querySelector(`[data-allocation-card="${MOVED}"]`)).not.toBeNull(), { timeout: 15_000 });
    await waitFor(() => expect(eye(container)?.disabled).toBe(false), { timeout: 10_000 });
    expect(container.querySelectorAll("[data-allocation-panel]")).toHaveLength(3);
    return container;
}
/** A record's rows with some of them changed: what a function answers of it, as a patch. */
function patched(was: Rows, change: (rows: Rows) => void) {
    const now = decodeBeast2For(Bookings)(encodeBeast2For(Bookings)(was));
    change(now);
    return diffFor(Bookings)(was, now);
}

describe("a run on the board", () => {
    test("one call over the plan day; while it is out nothing on any panel drags, connects or edits, and the history is locked", async () => {
        const c = await mounted();
        expect(c.querySelectorAll("[data-allocation-card][data-draggable]").length).toBeGreaterThan(0);
        const hold = calls.hold(NAME);
        await press(eye(c));
        await hold.holding;
        expect(eye(c)!.getAttribute("aria-label")).toBe("Stop optimising");
        expect([c.querySelector("[data-draggable]"), c.querySelector("[data-allocation-connector]")]).toEqual([null, null]);
        for (const name of [editingMessages.undo(), editingMessages.redo(), editingMessages.discard(), editingMessages.apply()]) expect(history(c, name).getAttribute("aria-disabled")).toBe("true");
        const [asked, ...others] = calls.requests(NAME);
        expect([others, Object.keys(asked!).sort(), asked!.run, asked!.day]).toEqual([[], ["day", "run", "slice"], 1n, TUE]);
        hold.release();
        await landed(c);
        expect(c.querySelector("[data-draggable]")).not.toBeNull();
    });

    test("its answer over both kinds lands as one edit, each mark and ghost in its own kind's panel; one Undo takes it all back, Redo lays it again, and Save commits a patch a record", async () => {
        const c = await mounted(), before = await commits();
        await press(eye(c));
        await landed(c);
        const period = "Tue, May 11, 2027";
        expect(words(banner(c, "done")!)).toEqual([`Elara optimised ${period}`, "4 changes: 1 added, 2 changed, 1 removed. Undo or apply them like any edit."]);
        const all = { west: [[MOVED, "chg"], [ADDED, "add"]], east: [[RELINKED, "chg"]] };
        expect([marks(c, "west"), marks(c, "east")]).toEqual([all.west, all.east]);
        // The one moved left a ghost in the panel it books into, the one taken off the plan in the other.
        await waitFor(() => expect(lit(c)).toBe(true));
        expect([ghosts(c, "west"), ghosts(c, "middle"), ghosts(c, "east")]).toEqual([[[MOVED, "from"]], [], [[DROPPED, "del"]]]);
        expect(panel(c, "west").querySelector(`[data-allocation-card="${MOVED}"]`)!.getAttribute("title")).toMatch(/^Was Bay 1 09:30 on S-A2 · Elara run #1 · /);
        // The resources its links land on, and no other, light with the cards; each head whose bookings changed flashes.
        expect([...c.querySelectorAll("[data-allocation-resource]:has([data-op])")].map(el => el.getAttribute("data-allocation-resource")).sort()).toEqual(["S-A1", "S-C3"]);
        expect([...c.querySelectorAll("[data-allocation-lane]:has([data-opn])")].map(el => el.getAttribute("data-allocation-lane")).sort()).toEqual(["Bay 1", "Line 2", "Line 3"]);
        expect(c.querySelector("[data-allocation-footer] [data-optimise-legend]")?.textContent).toBe("Elara change");
        // It booked a request of one kind and returned one of the other: both tabs' counts flash.
        expect(slot(c, "start").querySelectorAll("[data-tab-count][data-opn]")).toHaveLength(2);
        await press(history(c, editingMessages.undo()));
        expect([marks(c, "west"), marks(c, "east"), ghosts(c, "west"), ghosts(c, "east"), lit(c)]).toEqual([[], [], [], [], false]);
        expect([c.querySelector(`[data-allocation-card="${ADDED}"]`), c.querySelector(`[data-allocation-card="${DROPPED}"]`) !== null, (history(c, editingMessages.undo()) as HTMLButtonElement).disabled]).toEqual([null, true, true]);
        await press(history(c, editingMessages.redo()));
        await landed(c);
        expect([marks(c, "west"), marks(c, "east")]).toEqual([all.west, all.east]);
        await press(history(c, editingMessages.apply()));
        await waitFor(async () => expect(await commits()).toEqual(before.map(n => n + 1)), { timeout: 15_000 });
        await waitFor(() => expect(c.querySelectorAll("[data-op]")).toHaveLength(0));
        const [ins, outs] = [await h.read(ex.warehouseDeliveries), await h.read(ex.warehouseRuns)];
        expect([ins.get(MOVED)!.start, ins.get(ADDED)!.shelves.get("S-C3"), [...outs.get(RELINKED)!.shelves.keys()], outs.has(DROPPED)]).toEqual([at(8), 18, ["S-A1"], false]);
    });

    test("the summaries' bars it changed are lit with the cards, in every panel, and no other; Undo leaves none lit, Redo lights them again, and Save lets them go (#2113)", async () => {
        const c = await mounted(), bars = (of: string) => [...panel(c, of).querySelectorAll("[data-allocation-summary-bar]")];
        const says = (of: string) => bars(of).map(bar => bar.getAttribute("aria-label")!), lights = (of: string) => bars(of).map(bar => bar.getAttribute("data-op"));
        const all = ["west", "middle", "east"], before = all.map(says);
        expect(all.map(of => lights(of).every(op => op === null))).toEqual([true, true, true]);
        await press(eye(c));
        await landed(c);
        await waitFor(() => expect(lit(c)).toBe(true));
        const after = all.map(says);
        // Bay 1 has one booked and one moved: the one moved is as much as it was, the one booked is more. Its own fill stays.
        expect(lights("west")).toEqual(["chg", null, null]);
        expect(bars("west")[0]!.getAttribute("data-fill")).toBe("own");
        // A bar is lit where it says otherwise than it did, and nowhere else.
        expect(all.map(lights)).toEqual(before.map((was, i) => was.map((said, at) => said === after[i]![at] ? null : "chg")));
        expect(all.map(of => lights(of).includes("chg"))).toEqual([true, true, true]);
        // What sums it up flashes where its words are others.
        expect(panel(c, "west").querySelector("[data-allocation-summary]")!.querySelector("[data-allocation-summary-title]")).not.toBeNull();
        expect(panel(c, "middle").querySelector("[data-allocation-summary-note]")!.hasAttribute("data-opn")).toBe(true);
        await press(history(c, editingMessages.undo()));
        expect([all.map(says), all.map(of => lights(of).every(op => op === null))]).toEqual([before, [true, true, true]]);
        await press(history(c, editingMessages.redo()));
        await landed(c);
        expect([all.map(says), lights("west")]).toEqual([after, ["chg", null, null]]);
        await press(history(c, editingMessages.apply()));
        await waitFor(() => expect(c.querySelectorAll("[data-op]")).toHaveLength(0), { timeout: 15_000 });
        expect(all.map(says)).toEqual(after);
    });

    test("in the Table each changed booking's row is marked in its own kind's table, and its move in the ledger; the bands and the figures it changed flash", async () => {
        const c = await mounted();
        await press(toolbar(c).getByRole("radio", { name: "Table" }));
        await press(eye(c));
        const table = (of: string) => c.querySelector<HTMLElement>(`[data-allocation-panel-table="${of}"]`)!, row = (of: string, id: string) => table(of).querySelector(`[data-allocation-row="booking:${id}"] [data-allocation-chip="request"]`);
        await waitFor(() => expect(row("west", ADDED)?.getAttribute("data-op")).toBe("add"), { timeout: 15_000 });
        expect([row("west", MOVED)!.getAttribute("data-op"), row("east", RELINKED)!.getAttribute("data-op"), table("west").querySelectorAll("[data-op]").length, table("east").querySelectorAll("[data-op]").length]).toEqual(["chg", "chg", 2, 1]);
        expect(row("west", ADDED)!.getAttribute("title")).toMatch(/^Added by Elara · run #1 · D-4512/);
        await waitFor(() => expect(lit(c)).toBe(true));
        expect([table("west").querySelector("[data-allocation-band-count][data-opn]") !== null, [...table("middle").querySelectorAll("[data-allocation-resource]:has([data-opn])")].map(el => el.getAttribute("data-allocation-resource"))]).toEqual([true, ["S-A1", "S-C3"]]);
        await press(within(table("middle").querySelector<HTMLElement>('[data-allocation-resource="S-C3"]')!).getByRole("button", { name: "Open S-C3" }));
        expect([...table("middle").querySelectorAll("[data-allocation-move] [data-op]")].map(el => [el.textContent!.startsWith("D-4512"), el.getAttribute("data-op")])).toEqual([[true, "add"]]);
    });

    test("each booking is held to its own day: an answer that also changes one of a published day is refused whole, naming it, over a week as over the day; one of an open day of the week is taken", async () => {
        const c = await mounted(), [ins, outs] = [await h.read(ex.warehouseDeliveries), await h.read(ex.warehouseRuns)];
        const on = (rows: Rows, day: number) => [...rows].find(([, b]) => b.start.getTime() >= at(0, 0, day).getTime() && b.start.getTime() < at(24, 0, day).getTime())!;
        // Mon 10 is published. The other kind's change is of the plan day, which is open.
        const [monday, was] = on(outs, 10), [wednesday] = on(outs, 12), named = was.order.type === "some" ? was.order.value : "";
        const noted = (id: string) => ({ events: { ins: patched(ins, rows => { rows.set(MOVED, { ...rows.get(MOVED)!, note: some("Fragile") }); }), outs: patched(outs, rows => { rows.set(id, { ...rows.get(id)!, note: some("Fragile") }); }) } });
        let stop = calls.answer(noted(monday) as never, NAME);
        const fails = async (reason: string) => {
            await press(eye(c));
            await waitFor(() => expect(words(banner(c, "fail")!)[1]).toBe(optimiseMessages.refusedDetail({ reason })), { timeout: 15_000 });
            expect([c.querySelectorAll("[data-op]").length, (history(c, editingMessages.undo()) as HTMLButtonElement).disabled]).toEqual([0, true]);
        };
        await fails(`Elara's answer changes ${named}, outside Tue, May 11, 2027.`);
        await press(toolbar(c).getByRole("radio", { name: "Week" }));
        await waitFor(() => expect(eye(c)?.disabled).toBe(false));
        await fails(`Elara's answer changes ${named}, on a day not available to edit.`);
        stop();
        stop = calls.answer(noted(wednesday) as never, NAME);
        await press(eye(c));
        await waitFor(() => expect(marks(c, "west")).toEqual([[MOVED, "chg"]]), { timeout: 15_000 });
        // Wednesday's own is on no panel of Tuesday's lanes; it is in the count, and in the Save.
        expect([marks(c, "east"), words(banner(c, "done")!)[1]!.startsWith("2 changes")]).toEqual([[], true]);
        stop();
    });
});
