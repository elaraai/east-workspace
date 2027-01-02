/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The toolbar of the board (#2093, #2094), over a small board made by
 * hand (`panels-chrome.test-utils.tsx`): its period item — which periods it
 * offers, what a pick changes, where it folds and what it folds into — the
 * navigator's words and its steps, the focus and the issues in both layouts,
 * and what the rail counts each source in.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { none, some, variant } from "@elaraai/east";
import { OPTIMISE_RANK, type ToolbarItem } from "@elaraai/east-ui-components";
import { HOST_RANK } from "@elaraai/east-ui-components/internal";
import type { Issue } from "./model.js";
import { PanelsHost, layOut, payloadOf, testBoard, themed, type BoardOptions } from "./panels-chrome.test-utils.js";
import { railCounts, usePanelsToolbar, type PanelsToolbarArgs } from "./panels-toolbar.js";

beforeEach(layOut);
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

type Items = readonly ToolbarItem[];

function Row({ board, args, items }: { readonly board: Parameters<typeof usePanelsToolbar>[0]; readonly args: PanelsToolbarArgs; readonly items: { now: Items } }) {
    const row = usePanelsToolbar(board, args).filter((item): item is ToolbarItem => item !== false && item !== undefined);
    items.now = row;
    // Each item's every form, as the row's ladder would draw it: `item.key>form`.
    return <>{row.map(item => <div key={item.key} data-item={item.key}>{item.forms.map((form, i) => <div key={i} data-form={i}>{form}</div>)}</div>)}</>;
}

/** The toolbar of a board, every form of each item drawn, and what its items were as it last rendered; `run`, what a run of the optimiser gives it. */
function mount(options: BoardOptions = {}, run: Partial<PanelsToolbarArgs> = {}) {
    const made = testBoard(), payload = payloadOf(options), items: { now: Items } = { now: [] };
    const args = {
        setLayout: vi.fn((layout: "timeline" | "table") => made.board.window.change(was => ({ ...was, layout }))), publishing: false, onPublish: vi.fn(), status: "Draft", published: false, picker: new Map() as never,
        onPickerWeeks: vi.fn(), onIssues: vi.fn(), onAction: vi.fn(), onIssue: vi.fn(), onConflict: vi.fn(), where: () => "", onClearFocus: vi.fn(),
        optimise: undefined, optimiseEntry: undefined, locked: false, issuesFlash: false, ...run,
    } satisfies PanelsToolbarArgs;
    const { container } = render(themed(<PanelsHost options={options} payload={payload} made={made}>{board => <Row board={board} args={args} items={items} />}</PanelsHost>));
    const form = (key: string, i = 0) => container.querySelector<HTMLElement>(`[data-item="${key}"] > [data-form="${i}"]`);
    const item = (key: string) => items.now.find(held => held.key === key);
    const radio = (key: string, name: string) => [...form(key)!.querySelectorAll<HTMLElement>('[role="radio"]')].find(el => el.textContent === name)!;
    return { container, made, args, form, item, radio };
}

describe("the period", () => {
    test("Day, Week and Month, the one in view checked; a pick shows it and leaves the day and the layout as they are", () => {
        const { form, radio, made } = mount();
        expect([...form("allocation.period")!.querySelectorAll('[role="radio"]')].map(el => [el.textContent, el.getAttribute("aria-checked")])).toEqual([["Day", "true"], ["Week", "false"], ["Month", "false"]]);
        const { date, layout } = made.board.window.view;
        fireEvent.click(radio("allocation.period", "Week"));
        expect(made.board.window.view).toMatchObject({ period: "week", date, layout });
        expect(radio("allocation.period", "Week").getAttribute("aria-checked")).toBe("true");
    });
    test("stands beside the layouts and folds with them into the View, whose menu offers the same periods", async () => {
        const { item, form, made } = mount();
        const layout = item("allocation.layout")!, period = item("allocation.period")!;
        expect([period.side, period.rank, period.bundle, period.forms.length]).toEqual([layout.side, layout.rank, layout.bundle, 2]);
        expect([period.rank, period.bundle, period.forms[1]]).toEqual([HOST_RANK + 1, "allocation.view", null]);
        const user = userEvent.setup();
        await user.click(form("allocation.view", 1)!.querySelector("button")!);
        expect((await screen.findAllByRole("menuitem")).map(el => el.textContent)).toEqual(["Table", "Timeline", "Day", "Week", "Month", "Previous day", "Next day"]);
        await user.click(screen.getByRole("menuitem", { name: "Month" }));
        expect(made.board.window.view.period).toBe("month");
    });
    test("only those the app offers; none where there is one, the View then the layouts' alone; no View at all with one of each", () => {
        const two = mount({ settings: { viewPeriods: [variant("day", null), variant("week", null)] } });
        expect([...two.form("allocation.period")!.querySelectorAll('[role="radio"]')].map(el => el.textContent)).toEqual(["Day", "Week"]);
        cleanup();
        const one = mount({ settings: { viewPeriods: [variant("day", null)] } });
        expect([one.item("allocation.period"), one.item("allocation.view") === undefined]).toEqual([undefined, false]);
        cleanup();
        const none = mount({ settings: { viewPeriods: [variant("day", null)], views: [variant("timeline", null)] } });
        expect([none.item("allocation.layout"), none.item("allocation.period"), none.item("allocation.view")]).toEqual([undefined, undefined, undefined]);
        cleanup();
        // Periods to pick and one layout: the View is the periods'.
        expect(mount({ settings: { views: [variant("timeline", null)] } }).item("allocation.view")).toBeDefined();
    });
});

describe("the navigator", () => {
    const words = (options: BoardOptions) => mount(options).form("allocation.navigation")!.textContent;
    test("names the period in view", () => {
        expect(words({ period: "day" })).toContain("May 11");
        cleanup();
        expect(words({ period: "week" })).toContain("May 10");
        cleanup();
        expect(words({ period: "month" })).toContain("May 2027");
    });
    test("short of room it says its date short, its steps beside it, and drops them last, before the View takes it", () => {
        const { item, form } = mount({ period: "day" });
        const said = (i: number) => { const at = form("allocation.navigation", i)!; return [at.querySelector("[data-time-label]")!.textContent, at.querySelectorAll('[aria-label="Previous day"], [aria-label="Next day"]').length]; };
        expect([0, 1, 2].map(said)).toEqual([["Tue, May 11, 2027", 2], ["May 11", 2], ["May 11", 0]]);
        expect(item("allocation.navigation")!.rank).toEqual([HOST_RANK + 4, HOST_RANK + 5, HOST_RANK + 6, OPTIMISE_RANK]);
    });
    test("steps a whole period", () => {
        for (const [period, to] of [["day", "2027-05-12"], ["week", "2027-05-18"], ["month", "2027-06-11"]] as const) {
            const { form, made } = mount({ period });
            fireEvent.click(form("allocation.navigation")!.querySelector('[aria-label^="Next"]')!);
            expect(made.board.window.view).toMatchObject({ date: new Date(`${to}T00:00:00Z`).getTime(), period });
            cleanup();
        }
    });
});

describe("the layouts, the focus and the issues", () => {
    test("a pick of a layout is the board's to make: its panels change with it", () => {
        const { radio, args } = mount();
        fireEvent.click(radio("allocation.layout", "Table"));
        expect(args.setLayout).toHaveBeenCalledWith("table");
    });
    test("the focus is what the selection's resources take that day, each kind in its noun, in the Table too; its × clears it, and there is none with nothing selected", () => {
        for (const layout of ["timeline", "table"] as const) {
            const { item, form, made, args } = mount({ layout });
            expect(item("allocation.focus")).toBeUndefined();
            act(() => made.board.select({ type: "resource", slot: "racks", key: "t2" }));
            expect(form("allocation.focus")!.querySelector("[data-allocation-focus]")!.getAttribute("aria-label")).toBe("Focus Rack B, 1 booking · 1 transfer");
            fireEvent.click(form("allocation.focus")!.querySelector('[aria-label="Show all"]')!);
            expect(args.onClearFocus).toHaveBeenCalledTimes(1);
            cleanup();
        }
    });
    test("a resource drawn below nothing counts among the issues, in its own word", () => {
        const short = { kind: variant("short", null), tone: variant("danger", null), title: "Rack B", detail: "2 short at 07:00", booking: some("o1"), resource: some("t2"), flag: none, fix: none } as unknown as Issue;
        const { form, args } = mount({ issues: [short] }), chip = form("allocation.issues")!.querySelector<HTMLElement>("button")!;
        expect([chip.textContent, chip.title.includes("1 short")]).toEqual(["1 issue", true]);
        fireEvent.click(chip);
        expect(args.onIssues).toHaveBeenCalled();
    });
});

describe("a run of the app's optimiser (#1409)", () => {
    const eye: ToolbarItem = { key: "optimise", side: "end", rank: 1, forms: [<button key="eye" type="button">Optimise Tue 11</button>, null] };
    const issue = { kind: variant("short", null), tone: variant("danger", null), title: "Rack B", detail: "2 short at 07:00", booking: some("o1"), resource: some("t2"), flag: none, fix: none } as unknown as Issue;
    test("its eye is on the row, and its entry in the View the row's floor folds it into; a board with no optimiser has neither", async () => {
        const { item, form } = mount({}, { optimise: eye, optimiseEntry: <span data-entry="">Optimise Tue 11</span> });
        expect([item("optimise") !== undefined, item("allocation.navigation")!.forms.length]).toEqual([true, 5]);
        await userEvent.setup().click(form("allocation.navigation", 4)!.querySelector('button[aria-label="View"]')!);
        await waitFor(() => expect(document.querySelector("[data-entry]")?.textContent).toBe("Optimise Tue 11"));
        cleanup();
        const plain = mount();
        expect([plain.item("optimise"), plain.item("allocation.navigation")!.forms.length]).toEqual([undefined, 4]);
    });
    test("the issues chip flashes while its highlight is on", () => {
        const flashes = (issuesFlash: boolean) => { const { form } = mount({ issues: [issue] }, { issuesFlash }), on = form("allocation.issues")!.querySelector("[data-allocation-issues]")!.hasAttribute("data-opn"); cleanup(); return on; };
        expect([flashes(true), flashes(false)]).toEqual([true, false]);
    });
});

describe("what the rail counts", () => {
    const counts = (options: BoardOptions = {}) => { const { made } = mount(options); return railCounts(made.board); };
    test("each kind's bookings and each slot's rows, each in its own noun; the kinds' ranges are the navigator's", () => {
        expect(counts()).toEqual({ kinds: ["ins", "outs"], nouns: { ins: "bookings", outs: "transfers", docks: "docks", gates: "gates", loads: "loads", pulls: "pulls", racks: "racks" } });
    });
    test("two kinds that call what they book the same are told apart by their names", () => {
        const { nouns } = counts({ labels: { outs: { booking: { one: "Booking", other: "Bookings", article: "a" } } } });
        expect([nouns.ins, nouns.outs]).toEqual(["arrival bookings", "transfer bookings"]);
    });
});
