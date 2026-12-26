/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The optimiser's decisions on the board, over the warehouse part planned (`decisions.examples.tsx`) on e3: the eye runs the
 * whole day and its menu one decision alone. The entry the menu is on marks the heads of the panels it is about, and the
 * channel between two, and nothing they hold; so does the run while it is out. One function serves two decisions, told which
 * was picked. A run's answer lands as one edit that one Undo takes back; one that changes what its run does not decide is
 * refused whole, naming the booking and the decision; and a panel a run is about is open before anything lands in it.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { decodeBeast2For, diffFor, encodeBeast2For, type ValueTypeOf } from "@elaraai/east";
import { editingMessages, optimiseMessages } from "@elaraai/east-ui-components";
import { Allocation } from "@elaraai/e3-ui/internal";
import * as base from "@elaraai/e3-ui/examples/allocation/allocation";
import * as ex from "@elaraai/e3-ui/examples/allocation/decisions";
import { act, e3Harness, settle, slot, width } from "../e3-web-mount.test-utils.js";
import { fitCalls } from "../shared/func/fit-calls.test-utils.js";
import "./index.js";

const Bookings = ex.openDeliveries.type;
type Rows = ValueTypeOf<typeof Bookings>;
const Answer = Allocation.Types.OptimiseResult({ deliveries: Bookings, runs: Bookings });
const h = e3Harness({ "allocation/allocation": base, "allocation/decisions": ex }, { main: "data-allocation-main" });
const calls = fitCalls(h, { request: Allocation.Types.OptimiseRequest, result: Answer }), told = fitCalls(h, { request: Allocation.Types.OptimiseDecisionRequest, result: Answer });
const DAY = "warehouse_plan_day", BAYS = "warehouse_book_bays", SHELVE = "warehouse_choose_shelves", LINES = "warehouse_book_lines";

const eye = (c: HTMLElement) => c.querySelector<HTMLButtonElement>("[data-optimise-button]");
const banner = (c: HTMLElement, kind: string) => c.querySelector<HTMLElement>(`[data-optimise-banner="${kind}"]`);
const words = (el: HTMLElement) => [el.querySelector("[data-banner-title]")!.textContent, el.querySelector("[data-banner-body]")!.textContent];
const opened = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>("[data-allocation-panel]")].map(el => el.dataset.allocationPanel);
/** The bookings a panel marks as a run's. */
const marked = (c: HTMLElement, of: string) => [...c.querySelectorAll<HTMLElement>(`[data-allocation-panel-box="${of}"] [data-allocation-card][data-op]`)].map(el => el.dataset.allocationCard).sort();
/** What says it is what a run is about: panels by their slot, `link` a channel; and whether each says the run is out. */
const aimed = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>("[data-optimise-aim]")].map(el => `${el.dataset.allocationPanelBox ?? "link"}${el.dataset.optimiseAim === "running" ? " running" : ""}`);
const choice = (key: string) => document.querySelector<HTMLElement>(`[data-optimise-choice="${key}"]`);

async function press(node: Element | null) { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(); }
/** Opens the eye's menu. */
async function open(c: HTMLElement) {
    await press(c.querySelector("[data-optimise-more]"));
    await waitFor(() => expect(choice("bays")).not.toBeNull());
    return choice("bays")!.closest<HTMLElement>("[role=menu]")!;
}
/** Picks a decision from the menu, by the keyboard. */
async function pick(c: HTMLElement, key: string) {
    const menu = await open(c), keys = [...menu.querySelectorAll<HTMLElement>("[data-optimise-choice]")].map(el => el.dataset.optimiseChoice);
    await act(async () => { fireEvent.keyDown(menu, { key: "Home" }); });
    for (let i = 0; i < keys.indexOf(key); i++) await act(async () => { fireEvent.keyDown(menu, { key: "ArrowDown" }); });
    await waitFor(() => expect(choice(key)!.hasAttribute("data-highlighted")).toBe(true));
    await act(async () => { fireEvent.keyDown(menu, { key: "Enter" }); });
    await settle();
}
/** The board with room for its three panels, once its day is read. */
async function mounted(room = 2600) {
    const { container } = await h.mount(ex.allocationPanelsDecisions);
    await width(room);
    await waitFor(() => expect(container.querySelector("[data-allocation-card]")).not.toBeNull(), { timeout: 15_000 });
    await waitFor(() => expect(eye(container)?.disabled).toBe(false), { timeout: 10_000 });
    return container;
}
/** A record's rows with some of them changed: what a function answers of it, as a patch. */
function patched(was: Rows, change: (rows: Rows) => void) {
    const now = decodeBeast2For(Bookings)(encodeBeast2For(Bookings)(was));
    change(now);
    return diffFor(Bookings)(was, now);
}

describe("a run for each decision", () => {
    test("the menu names each by the panels it changes; the entry it is on marks their heads and the channel between two, never what they hold, and nothing is marked as it closes", async () => {
        const c = await mounted(), menu = await open(c);
        expect([...menu.querySelectorAll("[data-optimise-choice]")].map(el => el.textContent)).toEqual([
            "Whole dayEverything at once", "BaysBay and time", "Bays → ShelvesShelf for each delivery", "Shelves → LinesShelf for each run", "LinesLine and time",
        ]);
        const down = () => act(async () => { fireEvent.keyDown(menu, { key: "ArrowDown" }); });
        await act(async () => { fireEvent.keyDown(menu, { key: "Home" }); });
        await waitFor(() => expect(aimed(c)).toEqual(["bays", "shelves", "lines"]));
        for (const about of [["bays"], ["bays", "link", "shelves"], ["shelves", "link", "lines"], ["lines"]]) { await down(); await waitFor(() => expect(aimed(c)).toEqual(about)); }
        expect(c.querySelector("[data-op]")).toBeNull();
        await act(async () => { fireEvent.keyDown(menu, { key: "Escape" }); });
        await waitFor(() => expect(aimed(c)).toEqual([]));
        expect([calls.calls(DAY), calls.calls(BAYS), calls.calls(SHELVE)]).toEqual([0, 0, 0]);
    });

    test("one function for two decisions is told which was picked; its heads are marked as running while it is out; its answer is one edit, named by its decision, and one Undo takes it back", async () => {
        const c = await mounted(), hold = calls.hold(SHELVE);
        await pick(c, "shelves");
        await hold.holding;
        expect(aimed(c)).toEqual(["bays running", "link running", "shelves running"]);
        expect(eye(c)!.getAttribute("aria-label")).toBe("Stop optimising");
        hold.release();
        await waitFor(() => expect(banner(c, "done")).not.toBeNull(), { timeout: 15_000 });
        expect(words(banner(c, "done")!)[0]).toMatch(/^Elara optimised Bays → Shelves · /);
        // Three deliveries stood on no shelf: they are marked, and no run is, whose shelves are another decision.
        await waitFor(() => expect([marked(c, "bays").length, marked(c, "lines")]).toEqual([3, []]));
        expect(aimed(c)).toEqual([]);
        await press(within(slot(c, "toolbar")).getByRole("button", { name: editingMessages.undo() }));
        expect(c.querySelector("[data-op]")).toBeNull();
        await pick(c, "pulls");
        await waitFor(() => expect([marked(c, "bays"), marked(c, "lines").length]).toEqual([[], 2]), { timeout: 15_000 });
        expect(told.requests(SHELVE).map(({ decision, run }) => [decision, run])).toEqual([["shelves", 1n], ["pulls", 2n]]);
    });

    test("the eye itself runs what may change everything, told nothing of a decision", async () => {
        const c = await mounted();
        await press(eye(c));
        await waitFor(() => expect(banner(c, "done")).not.toBeNull(), { timeout: 15_000 });
        await waitFor(() => expect(marked(c, "bays").length).toBeGreaterThan(3));
        expect([calls.calls(DAY), calls.calls(BAYS), calls.calls(SHELVE), Object.keys(calls.requests(DAY)[0]!).sort()]).toEqual([1, 0, 0, ["day", "run", "slice"]]);
        expect(words(banner(c, "done")!)[0]).not.toContain("→");
    });

    test("an answer that changes what its run does not decide is refused whole, naming the booking and the decision: another kind's, and its own kind's other part", async () => {
        const c = await mounted();
        const NOTHING = patched(ex.openDeliveryRows, () => {}), on = (rows: Rows, code: string) => [...rows].find(([, { order }]) => order.type === "some" && order.value === code)!;
        const [run, runRow] = on(ex.openRunRows as Rows, "U-7108"), [placed, placedRow] = on(ex.openDeliveryRows as Rows, "D-4480");
        for (const [events, row] of [
            [{ deliveries: NOTHING, runs: patched(ex.openRunRows as Rows, rows => { rows.set(run, { ...runRow, lane: "Line 3" }); }) }, "U-7108"],
            [{ deliveries: patched(ex.openDeliveryRows as Rows, rows => { rows.set(placed, { ...placedRow, shelves: new Map([["S-C3", placedRow.pallets]]) } as typeof placedRow); }), runs: NOTHING }, "D-4480"],
        ] as const) {
            const stop = calls.answer({ events } as never, BAYS);
            await pick(c, "bays");
            await waitFor(() => expect(words(banner(c, "fail")!)[1]).toBe(optimiseMessages.refusedDetail({ reason: optimiseMessages.refusedOutside({ row, period: "Bays" }) })), { timeout: 15_000 });
            expect(c.querySelector("[data-op]")).toBeNull();
            stop();
        }
    });

    test("a panel a run is about is open before its answer lands in it: with room for one, the lines open for the lines' run, and what was open folds", async () => {
        const c = await mounted(900), hold = calls.hold(LINES);
        await waitFor(() => expect(opened(c)).not.toContain("lines"));
        await pick(c, "lines");
        // The answer is held while the panel is looked for: a pick waits for every call that is not.
        await hold.holding;
        await waitFor(() => expect(opened(c)).toContain("lines"));
        expect(c.querySelector("[data-op]")).toBeNull();
        hold.release();
        await waitFor(() => expect(marked(c, "lines").length).toBeGreaterThan(0), { timeout: 15_000 });
    });
});
