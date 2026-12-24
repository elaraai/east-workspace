/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The panels' summaries (#2113) over the warehouse's own records on e3 (`allocationPanels`): a bar a column on each open
 * panel, its figures the ones the panel's own heads and rows show; an unsaved edit moving them; the one fold for them all,
 * kept for the viewer; one legend at the builder's foot; the words a folded panel's rail and the Table say; and a function that fails,
 * which leaves its own panel's bars empty and says so once. What a summary is asked and drawn as is `summary.test.ts`'s,
 * and where its bars stand the showcase's.
 */
import { describe, expect, test, vi } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { East, none, some, variant } from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Allocation, Data, Func, Record, Schedule } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation";
import { TUE, act, allocationHarness, settle, slot, type Example } from "./harness.test-utils.js";

const h = allocationHarness();
async function press(node: Element | null | undefined) { await act(async () => { fireEvent.click(node!); }); await settle(); }
const layout = (c: HTMLElement, name: "Table" | "Timeline") => press(within(slot(c, "toolbar")).getByRole("radio", { name }));
const band = (c: HTMLElement, of: string) => c.querySelector<HTMLElement>(`[data-allocation-summary="${of}"]`);
/** Opens a folded panel by its rail, or folds an open one. */
const panel = (c: HTMLElement, of: string) => press(c.querySelector(`[data-allocation-panel-box="${of}"] button`));
/** What each of a panel's bars says: its column, its share, what it comes to of what, and its parts. */
const says = (c: HTMLElement, of: string) => [...band(c, of)!.querySelectorAll("[data-allocation-summary-bar]")].map(bar => bar.getAttribute("aria-label")!);
/** What each comes to: the figure before its capacity's. */
const totals = (c: HTMLElement, of: string) => says(c, of).map(text => Number(/· (\d+) of \d+/u.exec(text)?.[1]));
const legend = (c: HTMLElement) => [...c.querySelectorAll("[data-plan-bar-stage]")].map(item => item.textContent);

describe("the panels' summaries over the board's own records", () => {
    test("each open panel's bars are its own figures by aisle; an unsaved edit moves them, in every panel it moves; the Table and a folded panel's rail say its words", async () => {
        const { container: c } = await h.mount(ex.allocationPanels);
        // Bay by bay, what the bay's own head says it moves in the day.
        await waitFor(() => expect(says(c, "bays")).toEqual([
            "Bay 1: 68% · 54 of 80 · Aisle A 36, Aisle B 18", "Bay 2: 80% · 64 of 80 · Aisle A 16, Aisle B 30, Aisle C 18", "Bay 3: 78% · 62 of 80 · Aisle A 6, Aisle B 42, Aisle C 14",
        ]));
        expect(band(c, "bays")!.querySelector("[data-allocation-summary-title]")!.textContent).toBe("Load");
        // A folded panel draws none, and its rail says what its summary comes to.
        expect([band(c, "shelves"), c.querySelector('[data-allocation-panel-box="shelves"]')!.textContent!.includes("Peak 177 of 720 pal")]).toEqual([null, true]);
        await panel(c, "shelves");
        // A bar a bin: what its shelves have in it, by the figures on their own rows.
        const rowed = Array.from({ length: 6 }, (_, bin) => [...c.querySelectorAll(`[data-allocation-resource] [data-allocation-bin="${bin}"]`)].reduce((sum, figure) => sum + Number(figure.textContent), 0));
        expect(c.querySelectorAll("[data-allocation-resource]")).toHaveLength(12);
        expect([totals(c, "shelves"), Math.max(...rowed)]).toEqual([rowed, 177]);
        expect(band(c, "shelves")!.querySelector("[data-allocation-summary-note]")!.textContent).toBe("Peak 177 of 720 pal");
        // One legend for both, each aisle once.
        expect(legend(c)).toEqual(["Aisle A", "Aisle B", "Aisle C"]);

        // Unlinked from its shelf, D-4466's 24 pallets are in no aisle and on no shelf.
        await layout(c, "Table");
        const line = (of: string) => c.querySelector(`[data-allocation-summary-line="${of}"]`);
        expect([band(c, "shelves"), legend(c), line("shelves")!.textContent]).toEqual([null, [], "Stock by aislePeak 177 of 720 pal"]);
        // The Table has room for one of them here, each opened by its rail.
        await panel(c, "bays");
        expect(line("bays")).toBeNull();
        await press(within(c).getByRole("button", { name: "Unlink D-4466 from S-A2" }));
        await panel(c, "shelves");
        expect(line("shelves")!.textContent).toBe("Stock by aislePeak 153 of 720 pal");
        await layout(c, "Timeline");
        if (band(c, "bays") === null) await panel(c, "bays");
        expect(says(c, "bays")[0]).toBe("Bay 1: 38% · 30 of 80 · Aisle A 12, Aisle B 18");
        expect(says(c, "bays").slice(1).map(text => text.slice(0, 10))).toEqual(["Bay 2: 80%", "Bay 3: 78%"]);
    });

    test("a press on any one's title folds them all, each to one thin row that still has its bars and its words, and they stay so for the viewer; a press on another's opens them all", async () => {
        const first = await h.mount(ex.allocationPanels);
        await waitFor(() => expect(says(first.container, "bays")).toHaveLength(3));
        await panel(first.container, "shelves");
        const open = says(first.container, "shelves"), bays = says(first.container, "bays"), box = first.container.querySelector<HTMLElement>('[data-allocation-panel-box="shelves"]')!;
        const tall = () => first.container.querySelector<HTMLElement>("[style*='--allocation-summary: 28px']") !== null;
        const title = within(box).getByRole("button", { name: "Stock by aisle · Peak 177 of 720 pal" });
        expect([title.getAttribute("aria-expanded"), tall()]).toEqual(["true", false]);
        await press(title);
        const folded = (c: HTMLElement) => {
            for (const of of ["bays", "shelves"]) {
                expect(band(c, of)!.hasAttribute("data-open")).toBe(false);
                expect(within(band(c, of)!).getByRole("button").getAttribute("aria-expanded")).toBe("false");
                expect([...band(c, of)!.querySelectorAll("[data-plan-label]")]).toEqual([]);
            }
            // The same bars, saying the same, with nothing printed on them.
            expect([says(c, "bays"), says(c, "shelves")]).toEqual([bays, open]);
        };
        folded(first.container);
        expect(tall()).toBe(true);
        first.unmount();
        const { container: c } = await h.mount(ex.allocationPanels);
        await waitFor(() => expect(says(c, "shelves")).toEqual(open));
        folded(c);
        // A panel folded to its rail as they open has its own open with the rest.
        await panel(c, "shelves");
        await press(within(band(c, "bays")!).getByRole("button"));
        await panel(c, "shelves");
        expect(["bays", "shelves"].map(of => band(c, of)!.hasAttribute("data-open"))).toEqual([true, true]);
    });

    test("a function that fails leaves its own panel's columns empty and says so once, naming it; the others, and the plan, are as they were", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const failing: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const deliveries = $.let(Record.bind(ex.warehouseDeliveries));
            const orders = $.let(Data.bind(ex.warehouseOrders));
            const shelves = $.let(Data.bind(ex.warehouseShelves));
            const bays = $.let(Data.bind(ex.warehouseBays));
            const fit = $.let(Func.bind(ex.warehouseShelfFit));
            const Context = Allocation.Types.SummaryContext({ deliveries: ex.warehouseDeliveries.type.value });
            return Allocation({
                id: "failingSummary", view: { layout: "timeline", date: TUE, open: ["bays", "shelves"] }, fit: { deliveries: fit },
                panels: [
                    { of: "bays", every: variant("minutes", 30), hours: { from: 6, to: 15 }, summary: { title: "Load", of: East.function([Context], Allocation.Types.Summary, (_$2, { columns, resources }) => ({
                        columns: columns.map((_$3) => East.value({ values: new Map(), max: some(resources.get("no such shelf").max), label: none, tone: none }, Allocation.Types.SummaryBar)), note: none,
                    })) } },
                    { of: "shelves", every: variant("hours", 4), summary: { title: "Stock", of: East.function([Context], Allocation.Types.Summary, (_$2, { columns, figures }) => ({
                        columns: columns.map((_$3, _column, i) => East.value({ values: figures.map((_$4, each) => each.get(i)), max: none, label: none, tone: none }, Allocation.Types.SummaryBar)), note: none,
                    })) } },
                ],
                events: { deliveries: Schedule.events(deliveries, {
                    name: "Delivery", icon: "box", start: "start", end: "end", resource: { field: "lane", of: "bays" }, request: { field: "order", of: "orders" },
                    quantity: { field: "pallets", unit: "pal" }, allocations: { field: "shelves", of: "shelves", lands: "lands" },
                }) },
                resources: {
                    bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name }),
                    shelves: Schedule.resources(shelves.read(), { name: "Shelves", icon: "box", label: s => s.name, min: _s => 0.0, max: s => s.max, stock: s => ({ at: s.countedAt, quantity: s.counted }) }),
                },
                requests: { orders: Allocation.requests(orders.read(), { label: o => o.code, quantity: o => o.pallets, duration: o => variant("hours", o.hours), values: _o => ({ note: none }) }) },
            });
        }))) };
        const { container: c } = await h.mount(failing);
        await waitFor(() => expect(c.textContent).toContain("Summary unavailable"));
        expect(c.textContent!.split("Summary unavailable")).toHaveLength(2);
        expect(c.textContent).toContain("“Load” could not be worked out");
        // Its columns are named, and hold nothing; the other's are drawn, a part a shelf.
        expect(says(c, "bays")).toEqual(["Bay 1", "Bay 2", "Bay 3"]);
        expect(band(c, "bays")!.querySelectorAll("[data-bar-stage]")).toHaveLength(0);
        expect(says(c, "shelves")).toHaveLength(6);
        expect(band(c, "shelves")!.querySelectorAll("[data-bar-stage]").length).toBeGreaterThan(0);
        expect(c.querySelectorAll("[data-allocation-card]").length).toBeGreaterThan(0);
        expect(warn.mock.calls.filter(([said]) => String(said).includes('the summary "Load" could not be worked out')).length).toBeGreaterThan(0);
        warn.mockRestore();
    });
});
