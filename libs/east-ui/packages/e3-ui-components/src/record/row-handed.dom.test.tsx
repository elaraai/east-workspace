/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A column from data's functions handed the row (east-workspace#1844), over
 * the presses on e3 itself (`recordRowHanded`), each test a workspace of its
 * own. The finishes' mark is handed the press and reads its kind: the foil
 * cell is locked on a press with no foil unit, and the lock follows the kind
 * as drafted. The test sheets' `read` and `write` are handed the press and
 * count the days from its commissioning to the page's day: each press's cell
 * reads its own day's entry, and an edit is saved under it, one typed at
 * another day under that day's. While a field of the row is empty, the cells
 * a function that takes the row gives are empty and take no edit, their locks
 * standing as last read, and a column whose functions take no row reads and
 * writes on; the field given again, they read as they did, nothing written.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { DateTimeType, encodeBeast2For, equalFor, printFor } from "@elaraai/east";
import { StateRuntime, editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/record/record-row";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-row": ex }, frame: 2000 });
const pressEqual = equalFor(ex.Press);
const printPress = printFor(ex.Press);
const encodeDay = encodeBeast2For(DateTimeType);

/** The days about the Monday the example's page opens on, each at UTC midnight. */
const SUNDAY = new Date("2026-12-06T00:00:00Z");
const TUESDAY = new Date("2026-12-08T00:00:00Z");

const PRESSES = ["P-01", "P-02", "P-03"] as const;

/** A press's cell, by its key and the column's. */
const cell = (c: HTMLElement, id: string, key: string) =>
    c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"] [data-slot="cell"][data-key="${key}"]`)!;
/** A cell's lock, as its Tag says it; `undefined` on a cell no mark locks. */
const lock = (c: HTMLElement, id: string, key: string) =>
    cell(c, id, key).hasAttribute("data-locked") ? cell(c, id, key).querySelector('[data-slot="lock"]')?.textContent : undefined;
/** What a cell shows of its value: its text, less its lock's words. */
const value = (c: HTMLElement, id: string, key: string) => {
    const copy = cell(c, id, key).cloneNode(true) as HTMLElement;
    for (const said of copy.querySelectorAll('[data-slot="lock"], [data-slot="note"]')) said.remove();
    return copy.textContent;
};
/** Each press's test sheets at the page's day. */
const sheets = (c: HTMLElement) => PRESSES.map((id) => value(c, id, "tests:sheets"));
/** Each press's foil cell's lock. */
const foilLocks = (c: HTMLElement) => PRESSES.map((id) => lock(c, id, "finishing:foil"));
/** The grid: what takes the keys. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** Whether a press's row holds a draft. */
const drafted = (c: HTMLElement, id: string) => c.querySelector(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!.hasAttribute("data-draft");
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(slot(c, "toolbar")!).getByRole<HTMLButtonElement>("button", { name });

/** The day the example's page keeps, written as its field writes it, and what that leads to settled. */
async function planFor(day: Date) {
    await act(async () => { StateRuntime.getStore().write("record_row_day", encodeDay(day)); });
    await settle();
}

/**
 * A click on a press's cell — on its value where it holds one, which a click there steps (east-workspace#1915) — let go
 * where it was pressed, and what it leads to settled: the ring on it, and a cycle's step.
 */
async function click(c: HTMLElement, id: string, key: string) {
    const at = () => cell(c, id, key).querySelector<HTMLElement>("[data-step-value]") ?? cell(c, id, key);
    fireEvent.mouseDown(at(), { button: 0 });
    fireEvent.mouseUp(at(), { button: 0 });
    fireEvent.click(at());
    await settle();
}

/** A key on the grid, and what it leads to settled. */
async function press(c: HTMLElement, key: string) {
    fireEvent.keyDown(grid(c), { key });
    await settle();
}

/** Text typed into a press's cell — the ring on it first — and committed with ⇥. */
async function type(c: HTMLElement, id: string, key: string, text: string) {
    await click(c, id, key);
    await press(c, text[0]!);
    const input = await waitFor(() => {
        const open = cell(c, id, key).querySelector<HTMLInputElement>('[data-slot="editorInput"]');
        expect(open).not.toBeNull();
        return open!;
    });
    fireEvent.input(input, { target: { value: text } });
    await settle();
    fireEvent.keyDown(input, { key: "Tab" });
    await settle();
}

/** Save pressed, and waited for: no row left drafted. */
async function save(c: HTMLElement) {
    fireEvent.click(history(c, editingMessages.apply()));
    await waitFor(() => expect(PRESSES.map((id) => drafted(c, id))).toEqual([false, false, false]));
}

describe("a column from data's functions handed the row (east-workspace#1844)", () => {
    test("a `read` and a `mark` are handed the row: each press's test sheets are its own day's since its commissioning, and its foil cell is locked by its kind", async () => {
        const { container } = await h.mount(ex.recordRowHanded, { storageKey: "record-row-reads" });
        // Monday: Press 1's fourteenth day, Press 2's sixth, and the day Press 3 is commissioned.
        expect(sheets(container)).toEqual(["120", "40", "300"]);
        expect(foilLocks(container)).toEqual(["No foil unit", undefined, "No foil unit"]);
        expect(PRESSES.map((id) => lock(container, id, "tests:sheets"))).toEqual([undefined, undefined, undefined]);
        // A press's finishes read by the default, as ever.
        expect([value(container, "P-02", "finishing:foil"), value(container, "P-02", "finishing:varnish"), value(container, "P-01", "finishing:varnish")]).toEqual(["4.5hrs", "2hrs", "6hrs"]);
        await planFor(TUESDAY);
        expect(sheets(container)).toEqual(["", "25", ""]);
        // The day before Press 3 is commissioned: its test sheets locked, the others' their own days' — none run.
        await planFor(SUNDAY);
        expect(sheets(container)).toEqual(["", "", ""]);
        expect(PRESSES.map((id) => lock(container, id, "tests:sheets"))).toEqual([undefined, undefined, "Not commissioned yet"]);
    });

    test("the row is the row as drafted: a press's kind stepped to one with a foil unit unlocks its foil cell at once, which then takes an edit; Undo locks it again", async () => {
        const first = await h.mount(ex.recordRowHanded, { storageKey: "record-row-lock" });
        // Locked, the foil cell takes no key.
        await click(first.container, "P-01", "finishing:foil");
        await press(first.container, "3");
        expect([cell(first.container, "P-01", "finishing:foil").querySelector('[data-slot="editorInput"]'), drafted(first.container, "P-01")]).toEqual([null, false]);
        // Litho → Litho + foil.
        await click(first.container, "P-01", "kind");
        expect([value(first.container, "P-01", "kind"), foilLocks(first.container), drafted(first.container, "P-01")])
            .toEqual(["Litho + foil", [undefined, undefined, "No foil unit"], true]);
        await act(async () => { fireEvent.click(history(first.container, editingMessages.undo())); });
        await settle();
        expect([value(first.container, "P-01", "kind"), foilLocks(first.container)]).toEqual(["Litho", ["No foil unit", undefined, "No foil unit"]]);
        await act(async () => { fireEvent.click(history(first.container, editingMessages.redo())); });
        await settle();
        expect(foilLocks(first.container)).toEqual([undefined, undefined, "No foil unit"]);
        await type(first.container, "P-01", "finishing:foil", "3");
        expect(value(first.container, "P-01", "finishing:foil")).toBe("3hrs");
        await save(first.container);
        const saved = (await h.read(ex.recordRowPresses)).get("P-01")!;
        expect(pressEqual(saved, {
            name: "Press 1", kind: "litho-foil", commissioned: new Date("2026-11-23T00:00:00Z"),
            finishing: new Map([["foil", 3.0], ["varnish", 6.0]]), tests: new Map([[14n, 120n]]),
        }), printPress(saved)).toBe(true);
        // Mounted again: the kind read back from e3, and the cell unlocked by it.
        first.unmount();
        const { container } = await h.mount(ex.recordRowHanded, { storageKey: "record-row-lock" });
        expect([foilLocks(container), value(container, "P-01", "finishing:foil")]).toEqual([[undefined, undefined, "No foil unit"], "3hrs"]);
    });

    test("a `write` is handed the row: test sheets typed are saved under the days since the press's commissioning at the page's day, and the Record mounted again reads them back", async () => {
        const first = await h.mount(ex.recordRowHanded, { storageKey: "record-row-writes" });
        await type(first.container, "P-01", "tests:sheets", "150");
        expect([sheets(first.container), drafted(first.container, "P-01")]).toEqual([["150", "40", "300"], true]);
        // Tuesday: Press 2's seventh day, typed over; Press 3's second, new; Press 1's Monday stands.
        await planFor(TUESDAY);
        await type(first.container, "P-02", "tests:sheets", "90");
        await type(first.container, "P-03", "tests:sheets", "45");
        expect(sheets(first.container)).toEqual(["", "90", "45"]);
        await save(first.container);
        const saved = await h.read(ex.recordRowPresses);
        const tests = PRESSES.map((id) => printFor(ex.Tests)(saved.get(id)!.tests));
        expect(tests).toEqual([
            printFor(ex.Tests)(new Map([[14n, 150n]])),
            printFor(ex.Tests)(new Map([[6n, 40n], [7n, 90n]])),
            printFor(ex.Tests)(new Map([[0n, 300n], [1n, 45n]])),
        ]);
        first.unmount();
        const { container } = await h.mount(ex.recordRowHanded, { storageKey: "record-row-writes" });
        expect(sheets(container)).toEqual(["", "90", "45"]);
    });

    test("while a field of the row is empty, the cells a function that takes the row gives are empty and take no edit, their locks standing, and a column that takes none reads and writes on; given again, they read as they did, nothing written", async () => {
        const { container } = await h.mount(ex.recordRowHanded, { storageKey: "record-row-partial" });
        await type(container, "P-01", "finishing:laminate", "2");
        // Press 1's commissioning cleared: a press must have one, so its draft is not whole.
        await click(container, "P-01", "commissioned");
        await press(container, "Backspace");
        expect([value(container, "P-01", "commissioned"), cell(container, "P-01", "commissioned").getAttribute("aria-invalid"), drafted(container, "P-01")]).toEqual(["Required", "true", true]);
        // Its test sheets, whose read takes the row, are not read; its foil lock, whose mark takes it, stands as last read;
        // its finishes, read by the default, read on.
        expect([sheets(container), foilLocks(container), value(container, "P-01", "finishing:laminate"), value(container, "P-01", "finishing:varnish")])
            .toEqual([["", "40", "300"], ["No foil unit", undefined, "No foil unit"], "2hrs", "6hrs"]);
        // Sheets typed meanwhile are written nowhere: the cell reads empty still.
        await type(container, "P-01", "tests:sheets", "80");
        expect(sheets(container)).toEqual(["", "40", "300"]);
        // A column whose functions take no row takes its edit all the same.
        await type(container, "P-01", "finishing:varnish", "7");
        expect(value(container, "P-01", "finishing:varnish")).toBe("7hrs");
        // Undo back past the clear: the commissioning given again, the row is whole, and its sheets read as they did.
        for (let i = 0; i < 4 && value(container, "P-01", "commissioned") === "Required"; i++) {
            await act(async () => { fireEvent.click(history(container, editingMessages.undo())); });
            await settle();
        }
        expect([value(container, "P-01", "commissioned"), sheets(container), foilLocks(container), value(container, "P-01", "finishing:laminate"), value(container, "P-01", "finishing:varnish")])
            .toEqual(["23 Nov 26", ["120", "40", "300"], ["No foil unit", undefined, "No foil unit"], "2hrs", "6hrs"]);
        await save(container);
        const saved = (await h.read(ex.recordRowPresses)).get("P-01")!;
        expect(pressEqual(saved, {
            name: "Press 1", kind: "litho", commissioned: new Date("2026-11-23T00:00:00Z"),
            finishing: new Map([["laminate", 2.0], ["varnish", 6.0]]), tests: new Map([[14n, 120n]]),
        }), printPress(saved)).toBe(true);
    });
});
