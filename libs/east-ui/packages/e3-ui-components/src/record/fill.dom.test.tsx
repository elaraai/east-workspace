/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A fill (east-workspace#1915), over the presses on e3 itself
 * (`recordActionDay`, its page's day the Monday it opens at, which Press 3
 * has closed), each test a workspace of its own. One value pasted over a
 * range fills every cell of it, and one row pasted over a range of rows fills
 * each row, each value under its own column; a block of any other size lands
 * from the ring's cell, as it always has. ⌘D copies the range's first row
 * into each row under it, and on one row copies the row above into it. A
 * cell that takes no edit — Press 3's counts, locked on a day it has closed,
 * and an action cell — keeps its value and its lock, and the status line says
 * how many were left and why the first was, naming the row ⌘D copies by its
 * title. Each fill is one step of the history; the range stays, washed at
 * every cell but its anchor, which keeps the ring; Save writes the fill, and
 * the Record mounted again reads it back. With no ring placed, or on the first
 * row, ⌘D is the browser's. A paste that writes nothing leaves the selection
 * as it was, so the value pasted next lands on the ring's cell alone.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { equalFor, printFor, type ValueTypeOf } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/record/record-action-day";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-action-day": ex }, frame: 2000 });
const pressEqual = equalFor(ex.Press);
const printPress = printFor(ex.Press);

/** The Monday the example's page opens on, at UTC midnight. */
const MONDAY = new Date("2026-11-16T00:00:00Z");

const PRESSES = ["P-01", "P-02", "P-03"] as const;

/** A press's row. */
const row = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!;
/** A press's cell, by its key and the column's. */
const cell = (c: HTMLElement, id: string, key: string) => row(c, id).querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
/** The grid: what takes the keys and the pastes. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** What a cell shows of its value: its text, less its lock's words. */
const value = (c: HTMLElement, id: string, key: string) => {
    const copy = cell(c, id, key).cloneNode(true) as HTMLElement;
    for (const said of copy.querySelectorAll('[data-slot="lock"], [data-slot="note"]')) said.remove();
    return copy.textContent;
};
/** Each press's counts on the page's day, as its cells show them: its good sheets, then its waste. */
const counts = (c: HTMLElement) => PRESSES.map((id) => [value(c, id, "good:sheets"), value(c, id, "waste:sheets")]);
/** Each press's counts' locks, as their Tags say them; `undefined` on a cell no mark locks. */
const locks = (c: HTMLElement) => PRESSES.map((id) => ["good:sheets", "waste:sheets"].map((key) =>
    cell(c, id, key).hasAttribute("data-locked") ? cell(c, id, key).querySelector('[data-slot="lock"]')?.textContent : undefined));
/** Which of each press's counts hold a draft. */
const dirty = (c: HTMLElement) => PRESSES.map((id) => ["good:sheets", "waste:sheets"].map((key) => cell(c, id, key).hasAttribute("data-dirty")));
/** Which presses' rows hold a draft. */
const drafted = (c: HTMLElement) => PRESSES.map((id) => row(c, id).hasAttribute("data-draft"));
/** The status line's words. */
const status = (c: HTMLElement) => slot(c, "toolbar")!.querySelector('[data-slot="status"]')?.textContent;
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(slot(c, "toolbar")!).getByRole<HTMLButtonElement>("button", { name });
/**
 * The range as it is drawn: the ring's cell, by its row's key and its column's; how many cells stand in the range;
 * and how many of them wear its wash.
 */
const rangeOf = (c: HTMLElement) => {
    const active = c.querySelector<HTMLElement>("[data-record] [data-active]");
    return {
        ring: active === null ? undefined : [active.closest('[data-slot="row"]')?.getAttribute("data-row-id"), active.getAttribute("data-key")],
        cells: c.querySelectorAll('[data-record] [data-slot="cell"][data-in-range]').length,
        washed: c.querySelectorAll('[data-record] [data-slot="cell"] > [data-slot="rangeWash"]').length,
    };
};

/** A press on a press's cell — a ⇧-press, given so, which grows the range from the ring — and what it leads to settled. */
async function click(c: HTMLElement, id: string, key: string, init: { shiftKey?: boolean } = {}) {
    fireEvent.mouseDown(cell(c, id, key), { button: 0, ...init });
    fireEvent.click(cell(c, id, key), init);
    await settle();
}

/** Text pasted on the grid, as the browser's paste hands it over, and what it leads to settled. */
async function paste(c: HTMLElement, text: string) {
    await act(async () => { fireEvent.paste(grid(c), { clipboardData: { getData: () => text } }); });
    await settle();
}

/**
 * ⌘D on the grid — Ctrl+D, given so — and what it leads to settled.
 *
 * @returns Whether the grid took the key: `false` where it left it to the browser
 */
async function fillDown(c: HTMLElement, init: { metaKey?: boolean; ctrlKey?: boolean } = { metaKey: true }): Promise<boolean> {
    let taken = false;
    await act(async () => { taken = !fireEvent.keyDown(grid(c), { key: "d", ...init }); });
    await settle();
    return taken;
}

/** A step of the history pressed, and what it leads to settled. */
async function step(c: HTMLElement, name: string) {
    await act(async () => { fireEvent.click(history(c, name)); });
    await settle();
}

/** Save pressed, and waited for: no row left drafted. */
async function save(c: HTMLElement) {
    fireEvent.click(history(c, editingMessages.apply()));
    await waitFor(() => expect(drafted(c)).toEqual([false, false, false]));
}

describe("a fill (east-workspace#1915)", () => {
    test("one value pasted over a range fills every cell of it but those that take no edit — Press 3's counts, locked on the day it has closed — which keep their value and their lock; the range stays, washed but at its anchor; one Undo takes it all back", async () => {
        const { container: c } = await h.mount(ex.recordActionDay, { storageKey: "record-fill-paste" });
        const before = counts(c);
        await click(c, "P-01", "good:sheets");
        await click(c, "P-03", "waste:sheets", { shiftKey: true });
        // Three rows by two columns, the ring on its anchor; every cell of it but the anchor washed.
        expect(rangeOf(c)).toEqual({ ring: ["P-01", "good:sheets"], cells: 6, washed: 5 });
        await paste(c, "500");
        expect(status(c)).toBe("Filled 3×2 from clipboard · 2 skipped — locked: Day closed");
        expect(counts(c)).toEqual([["500", "500"], ["500", "500"], before[2]]);
        expect([locks(c), dirty(c), drafted(c)]).toEqual([
            [[undefined, undefined], [undefined, undefined], ["Day closed", "Day closed"]],
            [[true, true], [true, true], [false, false]],
            [true, true, false],
        ]);
        expect(rangeOf(c)).toEqual({ ring: ["P-01", "good:sheets"], cells: 6, washed: 5 });
        await step(c, editingMessages.undo());
        expect([counts(c), drafted(c)]).toEqual([before, [false, false, false]]);
    });

    test("one row pasted over a range of rows fills each row, each value under its own column; a row as wide as no range, and a block of more than one row, land from the ring's cell as a paste always has", async () => {
        const { container: c } = await h.mount(ex.recordActionDay, { storageKey: "record-fill-row" });
        const before = counts(c);
        await click(c, "P-01", "good:sheets");
        await click(c, "P-02", "waste:sheets", { shiftKey: true });
        await paste(c, "700\t70");
        expect(status(c)).toBe("Filled 2×2 from clipboard");
        expect(counts(c)).toEqual([["700", "70"], ["700", "70"], before[2]]);
        await step(c, editingMessages.undo());
        // Over three columns, a row of two lands from the ring's cell.
        await click(c, "P-01", "good:sheets");
        await click(c, "P-02", "closed", { shiftKey: true });
        await paste(c, "800\t80");
        expect(status(c)).toBe("Pasted 1×2 from clipboard");
        expect(counts(c)).toEqual([["800", "80"], before[1], before[2]]);
        await step(c, editingMessages.undo());
        // Two rows: from the ring's cell, row by row.
        await click(c, "P-01", "good:sheets");
        await click(c, "P-02", "waste:sheets", { shiftKey: true });
        await paste(c, "1\t2\n3\t4");
        expect(status(c)).toBe("Pasted 2×2 from clipboard");
        expect(counts(c)).toEqual([["1", "2"], ["3", "4"], before[2]]);
    });

    test("a paste that writes nothing — a row of two over Press 3's counts, locked on the day it has closed — leaves the selection as it was, so the value pasted next lands on the ring's cell alone, never filling the block nothing was pasted into", async () => {
        const { container: c } = await h.mount(ex.recordActionDay, { storageKey: "record-fill-refused" });
        const before = counts(c);
        await click(c, "P-03", "good:sheets");
        const lone = rangeOf(c);
        await paste(c, "500\t50");
        expect([status(c), counts(c), rangeOf(c)]).toEqual(["Nothing pasted — locked: Day closed", before, lone]);
        // One value: from the ring's cell, a paste as it always was — over the block, it would be a fill.
        await paste(c, "600");
        expect([status(c), counts(c), rangeOf(c)]).toEqual(["Nothing pasted — locked: Day closed", before, lone]);
    });

    test("⌘D copies the range's first row into each row under it — Press 1's counts into Press 2's; Press 3's, locked, kept — and the status line names Press 1 by its title; one step of the history, Undo and Redo each the whole of it; Save writes it, and the Record mounted again reads it back", async () => {
        const stored = await h.read(ex.recordActionDayPresses);
        const first = await h.mount(ex.recordActionDay, { storageKey: "record-fill-down" });
        const c = first.container;
        const before = counts(c);
        await click(c, "P-01", "good:sheets");
        await click(c, "P-03", "waste:sheets", { shiftKey: true });
        expect(await fillDown(c)).toBe(true);
        // The range less its first row: two rows by two columns, Press 3's two left as they were.
        expect(status(c)).toBe("Filled down 2×2 from Press 1 · 2 skipped — locked: Day closed");
        expect([counts(c), locks(c)[2], dirty(c), drafted(c)]).toEqual([
            [before[0], before[0], before[2]],
            ["Day closed", "Day closed"],
            [[false, false], [true, true], [false, false]],
            [false, true, false],
        ]);
        expect(rangeOf(c)).toEqual({ ring: ["P-01", "good:sheets"], cells: 6, washed: 5 });
        await step(c, editingMessages.undo());
        expect([counts(c), drafted(c)]).toEqual([before, [false, false, false]]);
        await step(c, editingMessages.redo());
        expect([counts(c), drafted(c)]).toEqual([[before[0], before[0], before[2]], [false, true, false]]);
        await save(c);
        const saved = await h.read(ex.recordActionDayPresses);
        // Press 2's counts on the Monday are Press 1's; nothing else moved.
        const p2: ValueTypeOf<typeof ex.Press> = { ...stored.get("P-02")!, good: [{ day: MONDAY, sheets: 3900n }], waste: [{ day: MONDAY, sheets: 150n }] };
        for (const [id, held] of [["P-01", stored.get("P-01")!], ["P-02", p2], ["P-03", stored.get("P-03")!]] as const) {
            const press = saved.get(id)!;
            expect(pressEqual(press, held), `${id}: ${printPress(press)}`).toBe(true);
        }
        first.unmount();
        const { container } = await h.mount(ex.recordActionDay, { storageKey: "record-fill-down" });
        expect(counts(container)).toEqual([before[0], before[0], before[2]]);
    });

    test("⌘D over an action cell leaves it as it was, saying it changes only through its actions, and copies the rest of the row", async () => {
        const { container: c } = await h.mount(ex.recordActionDay, { storageKey: "record-fill-action" });
        const closingOf = (id: string) => cell(c, id, "closing").querySelector('[data-slot="actionState"]')?.getAttribute("data-case") ?? undefined;
        expect([value(c, "P-02", "closed"), closingOf("P-01"), closingOf("P-02")]).toEqual(["", "day", undefined]);
        await click(c, "P-01", "closed");
        await click(c, "P-02", "closing", { shiftKey: true });
        expect(await fillDown(c, { ctrlKey: true })).toBe(true);
        expect(status(c)).toBe("Filled down 1×2 from Press 1 · 1 skipped — Day changes only through its actions");
        expect([value(c, "P-02", "closed"), closingOf("P-02"), drafted(c)]).toEqual(["13 Nov 26", undefined, [false, true, false]]);
    });

    test("⌘D on one row — a cell, or a range one row tall — copies the row above into it, naming that row by its title; on the first row, with none above it, and with no ring placed, the key is the browser's", async () => {
        const { container: c } = await h.mount(ex.recordActionDay, { storageKey: "record-fill-one-row" });
        const before = counts(c);
        const said = status(c);
        // No ring yet: nothing to fill, and nothing said.
        expect(rangeOf(c).ring).toBeUndefined();
        expect(await fillDown(c)).toBe(false);
        expect([status(c), rangeOf(c).ring]).toEqual([said, undefined]);
        // The first row: no row above it to copy.
        await click(c, "P-01", "good:sheets");
        const placed = status(c);
        expect(await fillDown(c)).toBe(false);
        expect([status(c), counts(c), drafted(c)]).toEqual([placed, before, [false, false, false]]);
        // Press 2's good sheets take Press 1's; the selection stays as it was.
        await click(c, "P-02", "good:sheets");
        const lone = rangeOf(c);
        expect(await fillDown(c)).toBe(true);
        expect([status(c), counts(c), drafted(c), rangeOf(c)]).toEqual([
            "Filled down 1×1 from Press 1", [before[0], [before[0]![0], before[1]![1]], before[2]], [false, true, false], lone,
        ]);
        await step(c, editingMessages.undo());
        expect([counts(c), drafted(c)]).toEqual([before, [false, false, false]]);
        // A range one row tall: each of its cells takes Press 1's.
        await click(c, "P-02", "good:sheets");
        await click(c, "P-02", "closed", { shiftKey: true });
        expect(rangeOf(c)).toEqual({ ring: ["P-02", "good:sheets"], cells: 3, washed: 2 });
        expect(await fillDown(c, { ctrlKey: true })).toBe(true);
        expect([status(c), counts(c), value(c, "P-02", "closed"), drafted(c)]).toEqual([
            "Filled down 1×3 from Press 1", [before[0], before[0], before[2]], "13 Nov 26", [false, true, false],
        ]);
    });
});
