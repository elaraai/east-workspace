/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * Colour by on a flat Sheet (east-workspace#2172), over a record on e3 itself:
 * the shared check every builder runs (`../shared/color/color-by.test-utils.ts`)
 * over its rows — saved, unsaved, picked, and as one is typed — each coloured
 * where its colouring's column says: a value as a swatch before a cell's words,
 * a number's step or a value as the fill of a number's cell, and a swatch beside
 * the row's number where no cell shows it. And what is the Sheet's own: the
 * room the gutter makes for its swatches; a cell a state fills; what a cell
 * with an issue says; a row's colour as it is typed, and the last one it had
 * while it can't be worked out — the colour of the words it shows, through
 * another session's change, a gesture, Undo and Redo, another key and a reload;
 * the toolbar's item, the legend, a phone's first words; and that a colour
 * draws again the rows it changes and no other.
 */

import { afterEach, describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { East, some } from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { editingMessages } from "@elaraai/east-ui-components";
import { Color, Func, Record, Sheet } from "@elaraai/e3-ui/internal";
import * as opt from "@elaraai/e3-ui/examples/sheet/optimise";
import { reloadPage } from "../e3-web-mount.test-utils.js";
import { checkColorBy, colorControl, colorEntries, colorLegend, descriptionOf, turnOn, type ColoredItem } from "../shared/color/color-by.test-utils.js";
import { LOADED_REASON, LOCK_JOB_KEY, LOCK_JOB_TITLE, LockJob, lockFeed, lockJobs, refusedAt } from "../shared/lock.test-utils.js";
import { PHONE, phone, shownOf } from "../shared/toolbar-layout.test-utils.js";
import { COLOR_JOBS, ColorJob, JOB_COLOR, colorJobs, colorKeyedJobs, colorSheet, type ColorJobsOptions } from "./color.test-utils.js";
import { frameScrolls, touchFrame } from "./frame.test-utils.js";
import { act, settle, sheetHarness, slot } from "./frame/harness.test-utils.js";
import { setSheetRowRenderProbe } from "./Rows.js";

const h = sheetHarness({ modules: { "sheet/color": { colorJobs, colorKeyedJobs }, "sheet/optimise": opt, "shared/lock": { lockFeed, lockJobs } }, frame: 2000 });
afterEach(() => { setSheetRowRenderProbe(undefined); });

// ── The board ────────────────────────────────────────────────────────────────

let boards = 0;
/** The jobs' Sheet mounted, its choices and its drafts its own unless a test names where they are kept. */
async function open(options: ColorJobsOptions = {}, storageKey = `sheet-color-${boards++}`): Promise<HTMLElement> {
    const { container } = await h.mount(colorSheet(options), { storageKey });
    await settle();
    return container;
}
const rowOf = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-slot="row"][data-row-id=${JSON.stringify(id)}]`);
const cellOf = (row: HTMLElement | null, key: string) => row!.querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
const gutterOf = (row: HTMLElement | null) => row!.querySelector<HTMLElement>('[data-slot="gutter"]')!;
/** The blank row under the jobs. */
const blank = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-slot="row"][data-blank]')!;
const linesOf = (el: HTMLElement) => el.title.split("\n");
/** What a row is coloured: its mark, its colour and what shows it — the cells filled, and where a swatch stands. */
function wears(row: HTMLElement | null) {
    const swatch = row!.querySelector("[data-item-swatch]");
    const at = swatch?.closest<HTMLElement>('[data-slot="cell"], [data-slot="gutter"]');
    return {
        mark: row!.getAttribute("data-item-color"), hue: row!.style.getPropertyValue("--item-hue"),
        filled: [...row!.querySelectorAll<HTMLElement>('[data-slot="cell"][data-item-color]')].map((cell) => cell.dataset.key),
        swatch: at == null ? undefined : at.dataset.key ?? "number",
    };
}

/** Types into a cell, and takes it. */
async function type(cell: HTMLElement, value: string): Promise<void> {
    const card = cell.closest<HTMLElement>("[data-sheet-card]")!;
    await act(async () => { fireEvent.doubleClick(cell); });
    const input = await waitFor(() => {
        const found = card.querySelector<HTMLInputElement>('[data-slot="editorInput"]');
        expect(found).not.toBeNull();
        return found!;
    });
    fireEvent.input(input, { target: { value } });
    // The number field hands its value on a turn after the input.
    await settle();
    fireEvent.keyDown(input, { key: "Enter" });
    await settle();
}
/** Saves what is drafted. */
async function save(c: HTMLElement): Promise<void> {
    await act(async () => { fireEvent.click(within(slot(c, "toolbar")!).getByRole("button", { name: editingMessages.apply() })); });
}
/** One of each of a row's states: the second's hours unsaved, the third picked. */
async function inEveryState(c: HTMLElement): Promise<void> {
    await type(cellOf(rowOf(c, "J-2"), "hours"), "8");
    await act(async () => { fireEvent.mouseDown(gutterOf(rowOf(c, "J-3")), { button: 0 }); });
    await settle();
    expect([rowOf(c, "J-2")!.hasAttribute("data-draft"), rowOf(c, "J-3")!.hasAttribute("data-picked")]).toEqual([true, true]);
}

const JOBS = ["J-1", "J-2", "J-3", "J-4"];
/** A colouring's check over the four jobs: its legend, each job's entry, and where a screen reader hears it. */
const coloring = (key: string, legend: readonly string[], entries: readonly (string | undefined)[], spoken: (row: HTMLElement) => HTMLElement,
    { filled = [], bare = false }: { filled?: readonly string[]; bare?: boolean } = {}) => ({
    key, legend, items: JOBS.map((id, i): ColoredItem => ({ name: id, at: (c) => rowOf(c, id), entry: entries[i], filled: filled.includes(id), bare: bare && !filled.includes(id), spoken })),
});
const inCell = (key: string) => (row: HTMLElement) => cellOf(row, key);

describe("the rows take their colours", () => {
    /** What the states of {@link inEveryState} fill, where a cell of the row shows the colour. */
    const FILLED = ["J-2", "J-3"];
    const COLORINGS = [
        coloring("customer", ["Awl", "Bolt", "Chuck"], ["Awl", "Bolt", "Chuck", "Awl"], inCell("customer"), { filled: FILLED }),
        coloring("hours", ["< 2.0", "2.0–4.0", "4.0–6.0", "6.0–8.0", "≥ 8.0", "Unset"], ["< 2.0", "≥ 8.0", "4.0–6.0", "Unset"], inCell("hours"), { filled: FILLED }),
        coloring("load", ["Light", "Heavy"], ["Light", "Heavy", "Heavy", "Light"], inCell("hours"), { filled: FILLED, bare: true }),
        coloring("zone", ["North", "South", "Unset"], ["North", "South", "Unset", "North"], gutterOf),
        coloring("stage", ["Planned", "Active", "Done"], ["Planned", "Active", "Planned", "Done"], gutterOf),
        coloring("limits", ["Over 6 hours", "Over 3 hours"], [undefined, "Over 6 hours", "Over 3 hours", undefined], gutterOf),
        coloring("code", ["1", "2", "4"], ["1", "2", undefined, "4"], gutterOf),
    ];

    test("by values, by a number, by functions — one that fails for a row — and by conditions, in every state", () => checkColorBy({
        draw: async (listed) => { const c = await open({ listed }); await inEveryState(c); return c; }, colorings: COLORINGS,
    }));

    test("read a page at a time, and read only, they take the same", async () => {
        for (const readOnly of [false, true]) {
            const c = await open({ paged: true, readOnly });
            await waitFor(() => expect(rowOf(c, "J-4")).not.toBeNull());
            await checkColorBy({
                draw: async (listed) => { const board = listed ? c : await open({ paged: true, readOnly, listed }); await waitFor(() => expect(rowOf(board, "J-4")).not.toBeNull()); return board; },
                colorings: COLORINGS.map((one) => ({ ...one, items: one.items.map((item, i) => ({ ...item, filled: false, bare: one.key === "load", entry: one.key === "hours" && i === 1 ? "6.0–8.0" : item.entry })) })),
            });
        }
    }, 60_000);
});

describe("where a row shows its colour", () => {
    test("in its colouring's column, and beside its number where no cell shows it: the gutter as much wider", async () => {
        const c = await open();
        const number = () => c.querySelector<HTMLElement>("[data-sheet-card]")!.style.getPropertyValue("--sheet-number");
        const first = () => wears(rowOf(c, "J-1"));
        expect([number(), first()]).toEqual(["36px", { mark: null, hue: "", filled: [], swatch: undefined }]);
        for (const [key, shows, gutter] of [
            ["customer", { mark: "value", filled: [], swatch: "customer" }, "36px"],
            ["hours", { mark: "step", filled: ["hours"], swatch: undefined }, "36px"],
            ["load", { mark: "value", filled: ["hours"], swatch: undefined }, "36px"],
            ["stage", { mark: "value", filled: [], swatch: "number" }, "53px"],
            ["zone", { mark: "value", filled: [], swatch: "number" }, "53px"],
        ] as const) {
            await turnOn(c, key);
            await waitFor(() => expect(first(), key).toMatchObject(shows));
            expect(number(), key).toBe(gutter);
        }
        expect(wears(rowOf(c, "J-3")), "in no zone").toMatchObject({ mark: "unset", swatch: undefined });
        await turnOn(c, undefined);
        expect([number(), first().swatch]).toEqual(["36px", undefined]);
    });

    test("its column hidden, a number's step is the swatch beside the row's number", async () => {
        const c = await open({ initialColor: "hours" });
        // Its card in the Columns tab: a press hides the column.
        fireEvent.click([...slot(c, "start")!.querySelectorAll<HTMLElement>("[data-library-item]")].find((one) => one.textContent!.startsWith("Hours"))!);
        await settle();
        expect(rowOf(c, "J-2")!.querySelector('[data-key="hours"]')).toBeNull();
        const swatch = gutterOf(rowOf(c, "J-2")).querySelector("[data-item-swatch]")!;
        expect([wears(rowOf(c, "J-2")), swatch.hasAttribute("data-step"), linesOf(gutterOf(rowOf(c, "J-2"))).at(-1)])
            .toMatchObject([{ mark: "held", filled: [], swatch: "number" }, true, "Hours · 7.0"]);
    });

    test("on a phone, before the row's first words, with no strip and its control in the toolbar", async () => {
        const restore = touchFrame(PHONE, { builder: true });
        try {
            const c = await open({ initialColor: "zone" });
            expect([phone(c), colorLegend(c), colorControl(c) !== null]).toEqual([true, null, true]);
            expect(wears(rowOf(c, "J-1"))).toMatchObject({ mark: "value", swatch: "customer" });
            expect(linesOf(cellOf(rowOf(c, "J-1"), "customer")).at(-1)).toBe("Zone · North");
            await turnOn(c, "hours");
            expect(wears(rowOf(c, "J-1"))).toMatchObject({ mark: "step", filled: ["hours"], swatch: undefined });
        } finally {
            restore();
        }
    });
});

describe("on a phone, whose columns page two at a time", () => {
    /** A phone's frame, which scrolls as it is asked to, for as long as a test runs. */
    async function onPhone(run: () => Promise<void>): Promise<void> {
        const restores = [touchFrame(PHONE, { builder: true }), frameScrolls()];
        try { await run(); } finally { for (const restore of restores.reverse()) restore(); }
    }
    const readout = (c: HTMLElement) => c.querySelector('[data-slot="pagerReadout"] b')!.textContent;
    /** Steps the window a column. */
    async function page(c: HTMLElement, to: "pagerNext" | "pagerPrevious"): Promise<void> {
        await act(async () => { fireEvent.click(c.querySelector<HTMLElement>(`[data-slot="${to}"]`)!); });
        await settle();
    }

    test("a row's colour is in its column while that is in view, else before the first words in view, which say it", () => onPhone(async () => {
        const c = await open({ initialColor: "customer" });
        const shows = () => { const { mark, filled, swatch } = wears(rowOf(c, "J-1")); return [readout(c), mark, filled, swatch]; };
        const said = (key: string) => linesOf(cellOf(rowOf(c, "J-1"), key)).at(-1);
        expect([shows(), said("customer")]).toEqual([["1–2", "value", [], "customer"], "Customer · Awl"]);
        await page(c, "pagerNext");
        expect([shows(), said("hours"), said("customer")]).toEqual([["2–3", "value", [], "hours"], "Customer · Awl", ""]);
        expect(descriptionOf(cellOf(rowOf(c, "J-1"), "hours"))).toBe("Customer · Awl");
        await page(c, "pagerNext");
        expect([shows(), said("stage")]).toEqual([["3–4", "value", [], "stage"], "Customer · Awl"]);
        // A number's step out of view is its square's; a colour no column shows goes with the window too.
        await turnOn(c, "hours");
        expect(shows()).toEqual(["3–4", "held", [], "stage"]);
        expect(rowOf(c, "J-1")!.querySelector("[data-item-swatch]")!.hasAttribute("data-step")).toBe(true);
        await turnOn(c, "zone");
        expect([shows(), said("stage")]).toEqual([["3–4", "value", [], "stage"], "Zone · North"]);
        await page(c, "pagerPrevious");
        expect(shows()).toEqual(["2–3", "value", [], "hours"]);
        await turnOn(c, "hours");
        expect(shows()).toEqual(["2–3", "step", ["hours"], undefined]);
        await turnOn(c, undefined);
        expect(shows()).toEqual(["2–3", null, [], undefined]);
    }));

    test("a pinned column, always in view, holds it while its own is not", () => onPhone(async () => {
        const c = await open({ initialColor: "hours", pin: "stage" });
        const shows = () => { const { filled, swatch } = wears(rowOf(c, "J-1")); return [readout(c), filled, swatch]; };
        expect([...rowOf(c, "J-1")!.querySelectorAll<HTMLElement>('[data-slot="cell"]')].map((cell) => cell.dataset.key)).toEqual(["stage", "customer", "hours", "code"]);
        expect(shows()).toEqual(["1–2", ["hours"], undefined]);
        await turnOn(c, "customer");
        expect(shows()).toEqual(["1–2", [], "customer"]);
        await page(c, "pagerNext");
        expect(shows()).toEqual(["2–3", [], "stage"]);
        await turnOn(c, "zone");
        expect(shows()).toEqual(["2–3", [], "stage"]);
    }));

    test("beside its row numbers shown as a column, before the first words after them", () => onPhone(async () => {
        const c = await open({ initialColor: "zone" });
        await act(async () => { fireEvent.click(c.querySelector<HTMLElement>('[data-slot="pagerReadout"]')!); });
        await act(async () => { fireEvent.click(await waitFor(() => { const item = document.querySelector<HTMLElement>('[data-slot="pagerRowNumber"]'); expect(item).not.toBeNull(); return item!; })); });
        await settle();
        expect([readout(c), wears(rowOf(c, "J-1")).swatch]).toEqual(["1–2", "customer"]);
        await page(c, "pagerNext");
        expect([readout(c), wears(rowOf(c, "J-1")).swatch]).toEqual(["2–3", "customer"]);
        await page(c, "pagerNext");
        expect([readout(c), wears(rowOf(c, "J-1")).swatch]).toEqual(["3–4", "hours"]);
    }));

    test("the window moving draws no row again while the colour stays where it was, nor with none on", () => onPhone(async () => {
        const c = await open({ initialColor: "hours" });
        let drawn = 0;
        setSheetRowRenderProbe(() => { drawn += 1; });
        const draws = async (to: "pagerNext" | "pagerPrevious") => { drawn = 0; await page(c, to); return drawn; };
        expect([await draws("pagerNext"), await draws("pagerPrevious"), await draws("pagerNext")]).toEqual([0, 0, 0]);
        // Hours leaves the window: each row once, its square before the stage.
        expect(await draws("pagerNext")).toBeGreaterThan(0);
        await turnOn(c, undefined);
        expect([await draws("pagerPrevious"), await draws("pagerPrevious")]).toEqual([0, 0]);
    }));
});

describe("what a row says of its colour", () => {
    test("the last line of the hover text of what shows it", async () => {
        const c = await open({ initialColor: "customer" });
        expect(linesOf(cellOf(rowOf(c, "J-1"), "customer"))).toEqual(["Customer · Awl"]);
        await turnOn(c, "limits");
        expect(linesOf(gutterOf(rowOf(c, "J-2"))).at(-1)).toBe("Limits · Over 6 hours");
        expect(linesOf(gutterOf(rowOf(c, "J-1"))), "of no condition it says nothing").toHaveLength(1);
    });

    test("after the issue of a cell that has one", async () => {
        const c = await open({ initialColor: "hours" });
        await type(cellOf(rowOf(c, "J-2"), "hours"), "soon");
        const cell = cellOf(rowOf(c, "J-2"), "hours");
        expect(cell.hasAttribute("data-invalid")).toBe(true);
        const issue = cell.querySelector('[id$="-1"]')!.textContent!;
        expect([cell.title, descriptionOf(cell)]).toEqual([`${issue}\nHours · Unset`, `${issue} Hours · Unset`]);
    });
});

describe("a row's colour as it is typed", () => {
    test("is its field's as soon as it is there; a function's once the row is whole", async () => {
        const c = await open({ initialColor: "hours" });
        await type(cellOf(blank(c), "hours"), "9");
        const added = () => c.querySelector<HTMLElement>('[data-slot="row"][data-draft]')!;
        // Its customer is still to come.
        expect(added().hasAttribute("data-incomplete")).toBe(true);
        expect([wears(added()).mark, linesOf(cellOf(added(), "hours")).at(-1)]).toEqual(["held", "Hours · 9.0"]);
        await turnOn(c, "load");
        expect(wears(added()).mark).toBe("unset");
        await type(cellOf(added(), "customer"), "Bolt");
        expect([wears(added()).mark, linesOf(cellOf(added(), "hours")).at(-1)]).toEqual(["held", "Load · Heavy"]);
        await turnOn(c, "customer");
        expect(wears(added()).hue).toBe(wears(rowOf(c, "J-2")).hue);
    });

    test("is the last one it had while the row is not whole, where a function says it", async () => {
        const c = await open({ initialColor: "load" });
        const before = wears(rowOf(c, "J-2")).hue;
        await type(cellOf(rowOf(c, "J-2"), "hours"), "soon");
        expect(wears(rowOf(c, "J-2"))).toMatchObject({ mark: "held", hue: before });
        await type(cellOf(rowOf(c, "J-2"), "hours"), "1");
        expect(wears(rowOf(c, "J-2")).hue).toBe(wears(rowOf(c, "J-1")).hue);
    });

    test("fails for a draft alone as for a stored row", async () => {
        const c = await open({ initialColor: "code" });
        await type(cellOf(rowOf(c, "J-1"), "code"), "A");
        expect(JOBS.map((id) => wears(rowOf(c, id)).mark)).toEqual(["unset", "value", "unset", "value"]);
        await type(cellOf(rowOf(c, "J-1"), "code"), "A 2");
        expect(wears(rowOf(c, "J-1"))).toMatchObject({ mark: "value", hue: wears(rowOf(c, "J-2")).hue });
    });

    test("is a saved row's, before its Save and after", async () => {
        const c = await open({ initialColor: "customer" });
        await type(cellOf(rowOf(c, "J-3"), "customer"), "Awl");
        const awl = wears(rowOf(c, "J-1")).hue;
        expect(wears(rowOf(c, "J-3"))).toMatchObject({ mark: "held", hue: awl });
        await save(c);
        await waitFor(() => expect(rowOf(c, "J-3")!.hasAttribute("data-draft")).toBe(false), { timeout: 8_000 });
        expect([wears(rowOf(c, "J-3")), (await h.read(colorJobs)).get("J-3")!.customer]).toMatchObject([{ mark: "value", hue: awl, swatch: "customer" }, "Awl"]);
    });

    test("carried over to another session's change and not whole, is the one of the words it still shows; what the person then types is coloured at once", async () => {
        const c = await open({ initialColor: "customer" });
        const [awl, bolt] = [wears(rowOf(c, "J-1")).hue, wears(rowOf(c, "J-2")).hue];
        await type(cellOf(rowOf(c, "J-2"), "hours"), "soon");
        await h.patch(colorJobs, new Map([...COLOR_JOBS, ["J-2", { ...COLOR_JOBS.get("J-2")!, customer: "Chuck", zone: some("North") }]]));
        await settle();
        const second = () => rowOf(c, "J-2");
        // The row keeps its words until it is whole, and so its colour.
        expect([cellOf(second(), "customer").textContent, wears(second())]).toMatchObject(["Bolt", { mark: "held", hue: bolt }]);
        await turnOn(c, "zone");
        expect(linesOf(gutterOf(second())).at(-1)).toBe("Zone · South");
        await turnOn(c, "customer");
        await type(cellOf(second(), "customer"), "Awl");
        expect(wears(second())).toMatchObject({ mark: "held", hue: awl });
        await turnOn(c, "zone");
        expect(linesOf(gutterOf(second())).at(-1), "what it did not type is as it was").toBe("Zone · South");
        // Saved, it is the record's row, its changes over the other session's: its words and its colours are both that row's.
        await type(cellOf(second(), "hours"), "3");
        await save(c);
        await waitFor(() => expect(second()!.hasAttribute("data-draft")).toBe(false), { timeout: 8_000 });
        expect((await h.read(colorJobs)).get("J-2")).toMatchObject({ customer: "Awl", zone: some("North") });
        await waitFor(() => expect([linesOf(gutterOf(second())).at(-1), cellOf(second(), "customer").textContent]).toEqual(["Zone · North", "Awl"]));
        // So is the next change to it.
        await type(cellOf(second(), "code"), "B 9");
        expect([second()!.hasAttribute("data-draft"), linesOf(gutterOf(second())).at(-1)]).toEqual([true, "Zone · North"]);
    });
});

describe("a row not whole, its colouring chosen only then", () => {
    const second = (c: HTMLElement) => rowOf(c, "J-2")!;
    /** What a row says of its colour, in the cell its colouring is shown in, or beside its number; `undefined` for nothing. */
    const says = (row: HTMLElement): string | undefined =>
        [gutterOf(row), ...row.querySelectorAll<HTMLElement>('[data-slot="cell"]')].flatMap(linesOf).find((line) => /^(Customer|Load|Zone|Code) · /.test(line));
    /** What the second job says by each colouring, turned on in turn. */
    async function saysBy(c: HTMLElement, ...keys: readonly string[]): Promise<(string | undefined)[]> {
        const all: (string | undefined)[] = [];
        for (const key of keys) {
            await turnOn(c, key);
            all.push(says(second(c)));
        }
        await turnOn(c, undefined);
        return all;
    }
    const words = (row: HTMLElement) => [cellOf(row, "customer").textContent, cellOf(row, "code").textContent];
    async function press(c: HTMLElement, name: string): Promise<void> {
        await act(async () => { fireEvent.click(within(slot(c, "toolbar")!).getByRole("button", { name })); });
        await settle();
    }
    /** A board of the jobs, mounted as often as its page loads. */
    function page(options: ColorJobsOptions = {}, board = colorSheet(options)): () => Promise<HTMLElement> {
        const storageKey = `sheet-color-page-${boards++}`;
        return async () => {
            const { container } = await h.mount(board, { storageKey });
            await settle();
            await waitFor(() => expect(rowOf(container, "J-4")).not.toBeNull());
            return container;
        };
    }
    /** Another session's change of the second job: every field but its hours. */
    const changeSecond = async () => {
        await h.patch(colorJobs, new Map([...COLOR_JOBS, ["J-2", { ...COLOR_JOBS.get("J-2")!, customer: "Chuck", zone: some("North"), code: "B 4" }]]));
        await settle();
    };

    test("takes the colour of the words it shows, not of those another session saved since, read whole and a page at a time", async () => {
        for (const paged of [false, true]) {
            const c = await page({ paged })();
            await type(cellOf(second(c), "hours"), "soon");
            await changeSecond();
            expect(words(second(c)), `paged: ${paged}`).toEqual(["Bolt", "B 2"]);
            expect(await saysBy(c, "code", "load", "customer", "zone"), `paged: ${paged}`).toEqual(["Code · 2", "Load · Heavy", "Customer · Bolt", "Zone · South"]);
            await h.patch(colorJobs, new Map(COLOR_JOBS));
        }
    });

    test("so it is through a gesture over it, its Undo and its Redo, and an edit of a field no column shows", async () => {
        const c = await page()();
        await type(cellOf(second(c), "hours"), "soon");
        await changeSecond();
        await type(cellOf(second(c), "customer"), "Awl");
        expect([words(second(c)), await saysBy(c, "code", "customer", "zone")]).toEqual([["Awl", "B 2"], ["Code · 2", "Customer · Awl", "Zone · South"]]);
        await press(c, editingMessages.undo());
        expect([words(second(c)), await saysBy(c, "code", "customer")]).toEqual([["Bolt", "B 2"], ["Code · 2", "Customer · Bolt"]]);
        await press(c, editingMessages.redo());
        expect([words(second(c)), await saysBy(c, "code", "customer")]).toEqual([["Awl", "B 2"], ["Code · 2", "Customer · Awl"]]);
        await act(async () => { fireEvent.mouseDown(gutterOf(second(c)), { button: 0 }); });
        await settle();
        const zone = () => within(slot(c, "end")!.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden]) [data-field="zone"]')!).getByRole("textbox");
        const user = userEvent.setup();
        await user.clear(zone());
        await user.type(zone(), "West{Enter}");
        await settle();
        expect(await saysBy(c, "code", "customer", "zone")).toEqual(["Code · 2", "Customer · Awl", "Zone · West"]);
    });

    test("takes the colour of what was typed in it while it was whole", async () => {
        const c = await page()();
        await type(cellOf(second(c), "code"), "B 1");
        await type(cellOf(second(c), "hours"), "soon");
        expect(await saysBy(c, "code")).toEqual(["Code · 1"]);
    });

    test("loaded again with its page, has the colour it had while its words are its record's, and none a word of it may contradict", async () => {
        const load = page();
        let c = await load();
        await type(cellOf(second(c), "hours"), "soon");
        reloadPage();
        c = await load();
        expect(await saysBy(c, "code", "load", "customer")).toEqual(["Code · 2", "Load · Heavy", "Customer · Bolt"]);
        // Changed by another session while the page stood, then loaded again: and again, as the change is the draft's now.
        await changeSecond();
        expect(await saysBy(c, "code", "customer")).toEqual(["Code · 2", "Customer · Bolt"]);
        for (const again of ["once", "twice"]) {
            reloadPage();
            c = await load();
            expect([words(second(c)), await saysBy(c, "code", "customer")], again).toEqual([["Bolt", "B 2"], [undefined, "Customer · Bolt"]]);
        }
        // So is one of its own typed beside it.
        await type(cellOf(second(c), "customer"), "Awl");
        expect(await saysBy(c, "code", "customer")).toEqual([undefined, "Customer · Awl"]);
        reloadPage();
        c = await load();
        expect(await saysBy(c, "code", "customer")).toEqual([undefined, "Customer · Awl"]);
        // Whole, it is coloured by what it holds.
        await type(cellOf(second(c), "hours"), "3");
        expect([words(second(c)), await saysBy(c, "code", "customer")]).toEqual([["Awl", "B 2"], ["Code · 2", "Customer · Awl"]]);
    });

    test("changed by another session while its page loads again, it is coloured by the words it shows", async () => {
        const load = page();
        await type(cellOf(second(await load()), "hours"), "soon");
        reloadPage();
        await h.patch(colorJobs, new Map([...COLOR_JOBS, ["J-2", { ...COLOR_JOBS.get("J-2")!, customer: "Chuck", code: "B 4" }]]));
        const c = await load();
        expect(words(second(c))).toEqual(["Bolt", "B 2"]);
        const [code, customer] = await saysBy(c, "code", "customer");
        expect([undefined, "Code · 2"]).toContain(code);
        expect(customer).toBe("Customer · Bolt");
    });

    test("loaded again with its page, has no colour beside a word the sheet only reads that another session has changed since, typed whole or not and loaded again, until it is saved", async () => {
        const load = page({}, { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const record = $.let(Record.bind(colorJobs));
            return Sheet({
                record, name: "sheet-color-read-only", edits: { insertRows: false },
                columns: {
                    customer: Sheet.column.text(ColorJob, { header: "Customer", editable: false }), hours: Sheet.column.quantity(ColorJob, { header: "Hours" }), code: Sheet.column.text(ColorJob, { header: "Code" }),
                },
                color: { customer: JOB_COLOR.customer, code: JOB_COLOR.code },
            });
        }))) });
        let c = await load();
        await type(cellOf(second(c), "hours"), "soon");
        reloadPage();
        c = await load();
        await changeSecond();
        const unknown = async (when: string) => expect([words(second(c)), await saysBy(c, "customer", "code")], when).toEqual([["Bolt", "B 2"], [undefined, undefined]]);
        await unknown("not whole");
        for (const hours of ["3", "5"]) {
            await type(cellOf(second(c), "hours"), hours);
            await unknown(`typed ${hours}`);
        }
        reloadPage();
        c = await load();
        await unknown("loaded again, whole");
        await save(c);
        await waitFor(() => expect(second(c).hasAttribute("data-draft")).toBe(false), { timeout: 8_000 });
        await waitFor(() => expect(words(second(c))).toEqual(["Chuck", "B 2"]));
        expect(await saysBy(c, "customer", "code")).toEqual(["Customer · Chuck", "Code · 2"]);
        // A whole row of its own changes, loaded again, keeps its colours.
        await type(cellOf(second(c), "code"), "B 1");
        reloadPage();
        c = await load();
        expect([words(second(c)), await saysBy(c, "customer", "code")]).toEqual([["Chuck", "B 1"], ["Customer · Chuck", "Code · 1"]]);
    });

    test("moved under another key, keeps its colour, whether the colouring was on as it moved or chosen after; and so through Undo and Redo", async () => {
        const board = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const record = $.let(Record.bind(colorKeyedJobs));
            return Sheet({
                record, name: "sheet-color-keyed", rowKey: (row) => row.customer, edits: { insertRows: false },
                columns: {
                    customer: Sheet.column.text(ColorJob, { header: "Customer" }), hours: Sheet.column.quantity(ColorJob, { header: "Hours" }), code: Sheet.column.text(ColorJob, { header: "Code" }),
                },
                color: { load: JOB_COLOR.load, code: JOB_COLOR.code }, initialColor: "load",
            });
        }))) };
        const { container: c } = await h.mount(board, { storageKey: "sheet-color-keyed" });
        await settle();
        const at = (id: string) => rowOf(c, id)!;
        await type(cellOf(at("Bolt"), "hours"), "soon");
        expect([cellOf(at("Bolt"), "hours").hasAttribute("data-invalid"), says(at("Bolt"))]).toEqual([true, "Load · Heavy"]);
        for (const [from, to] of [["Bolt", "Chuck"], ["Chuck", "Easel"]] as const) {
            await type(cellOf(at(from), "customer"), to);
            expect([rowOf(c, from), says(at(to))], to).toEqual([null, "Load · Heavy"]);
        }
        await turnOn(c, "code");
        expect(says(at("Easel"))).toBe("Code · 2");
        await press(c, editingMessages.undo());
        expect(says(at("Chuck"))).toBe("Code · 2");
        await press(c, editingMessages.redo());
        expect(says(at("Easel"))).toBe("Code · 2");
    });

    test("whatever is done to the rows, each is coloured by the words it shows", async () => {
        const load = page();
        let c = await load();
        // The same steps every run.
        let seed = 3;
        const pick = <T,>(from: readonly T[]): T => { seed = (seed * 16_807) % 2_147_483_647; return from[seed % from.length]!; };
        let on: string | undefined, reloaded = false;
        const button = (name: string) => within(slot(c, "toolbar")!).getByRole("button", { name });
        const ready = (el: HTMLElement) => !(el as HTMLButtonElement).disabled && el.getAttribute("aria-disabled") !== "true";
        const whole = (row: HTMLElement) => !cellOf(row, "hours").hasAttribute("data-invalid");
        const steps: { readonly [name: string]: (row: HTMLElement) => Promise<unknown> } = {
            customer: (row) => type(cellOf(row, "customer"), pick(["Awl", "Bolt", "Chuck"])),
            // Typed only in a whole row: one that isn't keeps the last colour it had, by design.
            code: async (row) => (whole(row) ? type(cellOf(row, "code"), pick(["B 1", "B 2", "B 4"])) : undefined),
            unread: (row) => type(cellOf(row, "hours"), "soon"),
            read: (row) => type(cellOf(row, "hours"), pick(["2", "5"])),
            undo: async () => (ready(button(editingMessages.undo())) ? press(c, editingMessages.undo()) : undefined),
            redo: async () => (ready(button(editingMessages.redo())) ? press(c, editingMessages.redo()) : undefined),
            save: async () => (ready(button(editingMessages.apply())) ? press(c, editingMessages.apply()) : undefined),
            another: async (row) => {
                const jobs = await h.read(colorJobs), id = row.dataset.rowId!;
                await h.patch(colorJobs, new Map([...jobs, [id, { ...jobs.get(id)!, customer: pick(["Awl", "Bolt", "Chuck"]), code: pick(["A 1", "A 2", "A 4"]) }]]));
                await settle();
            },
            reload: async () => { reloadPage(); c = await load(); await turnOn(c, on); reloaded = true; },
            choose: async () => { on = pick([undefined, "code", "customer"]); await turnOn(c, on); },
        };
        const done: string[] = [];
        for (let i = 0; i < 30; i++) {
            const name = pick(["customer", "code", "unread", "unread", "read", "undo", "redo", "save", "another", "another", "choose", "choose", "reload"]), id = pick(JOBS);
            await steps[name]!(rowOf(c, id)!);
            done.push(`${name} ${id}`);
            if (on === undefined) continue;
            for (const row of JOBS.map((job) => rowOf(c, job)!)) {
                const [customer, code] = words(row), value = code!.split(" ")[1];
                const wanted = on === "customer" ? `Customer · ${customer}` : value === undefined ? undefined : `Code · ${value}`;
                const may = on === "code" && reloaded && !whole(row) ? [wanted, undefined] : [wanted];
                expect(may, `${row.dataset.rowId} by ${on}, after ${done.join(", ")}`).toContain(says(row));
            }
        }
    });
});

describe("over a record with no rows, whose app names no values and no ends", () => {
    /** The jobs, coloured by what the record holds. */
    const jobs = (initialColor: "customer" | "hours", name = `sheet-color-empty-${initialColor}`) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const record = $.let(Record.bind(colorJobs));
        const newRow = $.const(East.function([Sheet.Types.NewRow], Sheet.Types.Patch(ColorJob), () => Sheet.patch(ColorJob, { stage: "planned", urgent: false, code: "N 1" })));
        return Sheet({
            record, name, newRow, initialColor,
            columns: { customer: Sheet.column.text(ColorJob, { header: "Customer" }), hours: Sheet.column.quantity(ColorJob, { header: "Hours" }) },
            color: { customer: Color.category(ColorJob, "customer", { label: "Customer" }), hours: Color.range(ColorJob, "hours", { label: "Hours" }) },
        });
    }))) });
    /** It, with every job gone. */
    async function empty(initialColor: "customer" | "hours"): Promise<HTMLElement> {
        const { container: c } = await h.mount(jobs(initialColor), { storageKey: `sheet-color-empty-${initialColor}` });
        await settle();
        await h.patch(colorJobs, new Map());
        await waitFor(() => expect(rowOf(c, "J-1")).toBeNull());
        await settle();
        return c;
    }
    const added = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-slot="row"][data-draft]')!;

    test("the first row's value, one of Others until it is saved, shows in its column", async () => {
        const c = await empty("customer");
        expect(colorLegend(c)!.textContent).toContain("No values");
        await type(cellOf(blank(c), "customer"), "Awl");
        expect(wears(added(c))).toMatchObject({ mark: "held", swatch: "customer" });
        expect([linesOf(cellOf(added(c), "customer")).at(-1), colorEntries(c).map((entry) => entry.textContent)]).toEqual(["Customer · Awl", ["Others"]]);
        await save(c);
        await waitFor(() => expect(colorEntries(c).map((entry) => entry.textContent)).toEqual(["Awl"]), { timeout: 8_000 });
        expect(wears(c.querySelector('[data-slot="row"][data-row-id]:not([data-blank])'))).toMatchObject({ mark: "value", swatch: "customer" });
    });

    test("its number, with no ends to place it between, has no colour and is not called unset; saved, it is the one step", async () => {
        const c = await empty("hours");
        await type(cellOf(blank(c), "customer"), "Awl");
        await type(cellOf(added(c), "hours"), "5");
        expect([wears(added(c)).swatch, added(c).outerHTML.includes("Unset")]).toEqual([undefined, false]);
        await save(c);
        await waitFor(() => expect(wears(c.querySelector('[data-slot="row"][data-row-id]:not([data-blank])'))).toMatchObject({ mark: "step", filled: ["hours"] }), { timeout: 8_000 });
        expect(colorEntries(c).map((entry) => entry.textContent)).toEqual(["5", "Unset"]);
    });
});

describe("what a run of the optimiser lands", () => {
    /** The shop's work orders and its optimiser, which gives each Ready one with no due date one, and sets it Scheduled. */
    const orders = (listed: boolean, name = `sheet-color-optimise-${listed}`) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const record = $.let(Record.bind(opt.optimiseWorkOrders));
        const optimise = $.let(Func.bind(opt.setDueDates));
        return Sheet({
            record, name, optimise, edits: { insertRows: false },
            columns: {
                job: Sheet.column.text(opt.OptimiseWorkOrder, { header: "Job" }), status: Sheet.column.text(opt.OptimiseWorkOrder, { header: "Status" }),
                due: Sheet.column.date(opt.OptimiseWorkOrder, { header: "Due" }), quantity: Sheet.column.integer(opt.OptimiseWorkOrder, { header: "Quantity" }),
            },
            ...(listed ? { color: { job: Color.category(opt.OptimiseWorkOrder, "job", { label: "Job" }), status: Color.category(opt.OptimiseWorkOrder, "status", { label: "Status" }) }, initialColor: "status" } : {}),
        });
    }))) });

    test("is marked as it is with no colourings: the rows the run changed, in the colour it gave them, and no other for its colour", async () => {
        /** Each row's cells the run changed. */
        const changed = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-slot="row"][data-row-id]')].map((row) => [row.dataset.rowId, [...row.querySelectorAll<HTMLElement>('[data-slot="cell"][data-op]')].map((cell) => cell.dataset.key)]);
        const run = async (listed: boolean) => {
            const { container: c } = await h.mount(orders(listed), { storageKey: `sheet-color-optimise-${listed}` });
            await settle();
            const ready = listed ? wears(rowOf(c, "WO-1005")).hue : "";
            await act(async () => { fireEvent.click(c.querySelector("[data-optimise-button]")!); });
            await waitFor(() => expect(c.querySelectorAll('[data-slot="cell"][data-op]').length).toBeGreaterThan(0), { timeout: 10_000 });
            await settle();
            return { c, ready };
        };
        const plain = changed((await run(false)).c), { c, ready } = await run(true);
        expect(changed(c)).toEqual(plain);
        expect(plain.filter(([, cells]) => cells!.length > 0)).toEqual(["WO-1005", "WO-1007", "WO-1008"].map((id) => [id, ["status", "due"]]));
        const scheduled = wears(rowOf(c, "WO-1001")).hue;
        expect(wears(rowOf(c, "WO-1005"))).toMatchObject({ mark: "held", hue: scheduled, swatch: "status" });
        expect(scheduled).not.toBe(ready);
    });
});

describe("a row a load writes", () => {
    /** The jobs of two sources, one of them loads', coloured by their titles, and by how long those are: a step over a cell of words. */
    const jobs = (listed: boolean, name = `sheet-color-lock-${listed}`) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const record = $.let(Record.bind(lockJobs));
        return Sheet({
            record, name, edits: { insertRows: false }, columns: { title: Sheet.column.text(LockJob, { header: "Title" }), press: Sheet.column.text(LockJob, { header: "Press" }) },
            ...(listed ? { color: {
                title: Color.category(LockJob, "title", { label: "Title" }),
                length: Color.range(LockJob, (row) => row.title.length(), { label: "Length", column: "title", min: 0, max: 10 }),
            } } : {}),
        });
    }))) });

    test("takes its colour beside its source's tag, which keeps its own ground over a cell the colour fills; an edit refused on it says why there still", async () => {
        const at = (key: "loaded" | "own") => (c: HTMLElement) => rowOf(c, LOCK_JOB_KEY[key]);
        const spoken = inCell("title");
        let board!: HTMLElement;
        await checkColorBy({
            draw: async (listed) => {
                ({ container: board } = await h.mount(jobs(listed), { storageKey: `sheet-color-lock-${listed}` }));
                await settle();
                expect([at("loaded")(board)!.hasAttribute("data-locked"), at("own")(board)!.hasAttribute("data-locked")]).toEqual([true, false]);
                return board;
            },
            colorings: [
                { key: "title", legend: [LOCK_JOB_TITLE.loaded, LOCK_JOB_TITLE.own], items: [
                    { name: "loaded", at: at("loaded"), entry: LOCK_JOB_TITLE.loaded, spoken }, { name: "own", at: at("own"), entry: LOCK_JOB_TITLE.own, spoken },
                ] },
                { key: "length", legend: ["≤ 1", "2–3", "4–5", "6–7", "≥ 8"], items: [
                    { name: "loaded", at: at("loaded"), entry: "≥ 8", spoken }, { name: "own", at: at("own"), entry: "6–7", spoken },
                ] },
            ],
        });
        const room = () => at("loaded")(board)!.querySelector<HTMLElement>('[data-slot="tagRoom"]')!;
        await turnOn(board, "title");
        expect([wears(at("loaded")(board)), room().hasAttribute("data-item-ground")]).toMatchObject([{ filled: [], swatch: "title" }, false]);
        await turnOn(board, "length");
        expect([wears(at("loaded")(board)), room().hasAttribute("data-item-ground")]).toMatchObject([{ filled: ["title"], swatch: undefined }, true]);
        const title = cellOf(at("loaded")(board), "title");
        await act(async () => { fireEvent.mouseDown(title, { button: 0 }); });
        await act(async () => { fireEvent.doubleClick(title); });
        await settle();
        expect([refusedAt(at("loaded")(board)), at("loaded")(board)!.getAttribute("data-item-color") === null]).toEqual([LOADED_REASON, false]);
    });
});

describe("the toolbar, the legend and what is drawn", () => {
    test("its control stands after the key search, before the history; the strip over the footer", async () => {
        const c = await open({ initialColor: "customer" });
        const items = shownOf(c);
        expect(items.indexOf("color-by"), items.join(" ")).toBe(items.indexOf("history") - 1);
        expect([...slot(c, "footer")!.children].map((one) => one.matches("[data-color-legend]") || one.querySelector("[data-color-legend]") !== null)).toEqual([true, false]);
    });

    /** The rows drawn again while something is done. */
    async function drawnOver(does: () => Promise<unknown>): Promise<number[]> {
        const drawn: number[] = [];
        setSheetRowRenderProbe((r) => { drawn.push(r); });
        try { await does(); await settle(); } finally { setSheetRowRenderProbe(undefined); }
        return drawn;
    }

    test("pointing at an entry, and holding it, draws no row again; an edit and another session's change, the rows they do with none on; another colouring, each row once", async () => {
        const c = await open();
        /** The rows drawn again as the last job's customer is typed, and as another session changes the third's. */
        const changes = async (customer: string) => [
            await drawnOver(() => type(cellOf(rowOf(c, "J-4"), "customer"), customer)),
            await drawnOver(() => h.patch(colorJobs, new Map([...COLOR_JOBS, ["J-3", { ...COLOR_JOBS.get("J-3")!, customer }]]))),
        ].map((drawn) => [...new Set(drawn)].sort((a, b) => a - b));
        const without = await changes("Bolt");
        await turnOn(c, "customer");
        const bolt = wears(rowOf(c, "J-2")).hue;
        expect([wears(rowOf(c, "J-3")).hue, wears(rowOf(c, "J-4")).hue]).toEqual([bolt, bolt]);
        expect(await changes("Awl")).toEqual(without);
        expect([wears(rowOf(c, "J-3")).hue, wears(rowOf(c, "J-4")).hue]).toEqual([wears(rowOf(c, "J-1")).hue, wears(rowOf(c, "J-1")).hue]);
        expect(await drawnOver(async () => {
            const [entry] = colorEntries(c);
            fireEvent.pointerEnter(entry!);
            fireEvent.click(entry!);
            fireEvent.click(entry!);
            fireEvent.pointerLeave(entry!);
        })).toEqual([]);
        const turned = await drawnOver(() => turnOn(c, "load"));
        expect(turned.filter((r) => r < 4).sort(), `without: ${JSON.stringify(without)}`).toEqual([0, 1, 2, 3]);
    });

    test("a choice kept that the app no longer lists is none of its own: the sheet starts as it would", async () => {
        const c = await open({}, "sheet-color-kept");
        await turnOn(c, "zone");
        const again = await open({ only: ["customer", "hours"], initialColor: "customer" }, "sheet-color-kept");
        expect([wears(rowOf(again, "J-1")), colorEntries(again).map((entry) => entry.textContent)]).toMatchObject([{ swatch: "customer" }, ["Awl", "Bolt", "Chuck"]]);
    });
});
