/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A cycle whose value is optional (east-workspace#1844), over the presses on
 * e3 itself (`recordCycleOptional`), each test a workspace of its own. A
 * press's crew is an Option of a crew's key: empty is one of its states, so a
 * click steps it past its last crew onto empty and round again, a ⇧-click
 * back before its first, Space and ⏎ as a click does, and ⌫ empties it. What
 * each check found is a Dict's entry, a column a check: empty there too, and
 * emptied, the entry is removed. Its stock, which is no Option, goes round
 * its members and ⌫ sets its first, as every cycle did. The strip says where
 * a step lands — the Record's word for no value where that is empty — and
 * that ⌫ clears; Save writes `none` and the entries removed, which the Record
 * mounted again reads back.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { equalFor, none, printFor, some } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/record/record-cycle";
import { settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
import { stripSays } from "./strip.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-cycle": ex }, frame: 2000 });
const pressEqual = equalFor(ex.Press);
const printPress = printFor(ex.Press);

/** A press's cell, by its key and the column's. */
const cell = (c: HTMLElement, id: string, key: string) =>
    c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"] [data-slot="cell"][data-key="${key}"]`)!;
/** What a press's cell shows: its member's label, or the Record's word for no value. */
const shown = (c: HTMLElement, id: string, key: string) => cell(c, id, key).textContent;
/** The grid: what takes the keys. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** The ring's cell: its row's key and its column's. */
const ring = (c: HTMLElement) => {
    const active = c.querySelector<HTMLElement>("[data-record] [data-active]");
    return active === null ? undefined : [active.closest('[data-slot="row"]')?.getAttribute("data-row-id"), active.getAttribute("data-key")];
};
/** The rows' keys, in the order drawn. */
const rowIds = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="row"]')].map((row) => row.getAttribute("data-row-id"));
/** The columns' keys, in the order drawn. */
const columnKeys = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="headerCell"]')].map((head) => head.getAttribute("data-key"));
/** Whether a press's row holds a draft. */
const drafted = (c: HTMLElement, id: string) => c.querySelector(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!.hasAttribute("data-draft");
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(slot(c, "toolbar")!).getByRole<HTMLButtonElement>("button", { name });

/** A press's cell's value: what a click steps (east-workspace#1915). */
const valueOf = (c: HTMLElement, id: string, key: string) => cell(c, id, key).querySelector<HTMLElement>("[data-step-value]")!;

/** A click on a press's cell's value — a ⇧-click, given so — let go there, which steps it (east-workspace#1915), and what it leads to settled. */
async function click(c: HTMLElement, id: string, key: string, init: { shiftKey?: boolean } = {}) {
    fireEvent.mouseDown(valueOf(c, id, key), { button: 0, ...init });
    fireEvent.mouseUp(valueOf(c, id, key), { button: 0, ...init });
    fireEvent.click(valueOf(c, id, key), init);
    await settle();
}

/** A key on the grid, and what it leads to settled. */
async function press(c: HTMLElement, key: string, init: { shiftKey?: boolean } = {}) {
    fireEvent.keyDown(grid(c), { key, ...init });
    await settle();
}

/** The ring walked onto a press's cell by the arrow keys alone, from wherever it is, so nothing is stepped on the way. */
async function ringOn(c: HTMLElement, id: string, key: string) {
    // With no ring yet, the first move lands on the first row.
    if (ring(c) === undefined) await press(c, "ArrowDown");
    for (let i = 0; i < 12; i++) {
        const rows = rowIds(c);
        const down = rows.indexOf(id) - rows.indexOf(ring(c)?.[0] ?? null);
        if (down === 0) break;
        await press(c, down > 0 ? "ArrowDown" : "ArrowUp");
    }
    for (let i = 0; i < 12; i++) {
        const keys = columnKeys(c);
        const right = keys.indexOf(key) - keys.indexOf(ring(c)?.[1] ?? null);
        if (right === 0) break;
        await press(c, right > 0 ? "ArrowRight" : "ArrowLeft");
    }
    expect(ring(c)).toEqual([id, key]);
}

/** The pointer come to rest on a press's cell, which the strip then speaks of. */
async function hover(c: HTMLElement, id: string, key: string) {
    fireEvent.mouseEnter(cell(c, id, key));
    await settle();
}

/** Save, and the presses as e3 then holds them. */
async function save(c: HTMLElement, ids: string[]) {
    fireEvent.click(history(c, editingMessages.apply()));
    await waitFor(() => expect(ids.map((id) => drafted(c, id))).toEqual(ids.map(() => false)));
    return h.read(ex.recordCyclePresses);
}

describe("a cycle whose value is optional (east-workspace#1844)", () => {
    test("a click steps the crew past its last onto empty and round again, a ⇧-click back before its first; from empty, the first, or the last going back", async () => {
        const { container } = await h.mount(ex.recordCycleOptional, { storageKey: "cycle-empties-click" });
        const crew = (id: string) => shown(container, id, "crew");
        expect([crew("P-01"), crew("P-02"), crew("P-03")]).toEqual(["Amber", "—", "Green"]);
        const seen: (string | null)[] = [];
        for (let i = 0; i < 5; i++) {
            await click(container, "P-01", "crew");
            seen.push(crew("P-01"));
        }
        expect(seen).toEqual(["Blue", "Green", "—", "Amber", "Blue"]);
        const back: (string | null)[] = [];
        for (let i = 0; i < 4; i++) {
            await click(container, "P-01", "crew", { shiftKey: true });
            back.push(crew("P-01"));
        }
        expect(back).toEqual(["Amber", "—", "Green", "Blue"]);
        // Press 2 has no crew: a ⇧-click takes it to the last, and from there a click to empty again.
        await click(container, "P-02", "crew", { shiftKey: true });
        expect(crew("P-02")).toBe("Green");
        await click(container, "P-02", "crew");
        expect(crew("P-02")).toBe("—");
    });

    test("Space and ⏎ step as a click does, ⇧ back; ⌫ empties the crew, from a crew and from empty", async () => {
        const { container } = await h.mount(ex.recordCycleOptional, { storageKey: "cycle-empties-keys" });
        const crew = (id: string) => shown(container, id, "crew");
        await ringOn(container, "P-03", "crew");
        await press(container, " ");
        expect(crew("P-03")).toBe("—");
        await press(container, "Enter");
        expect(crew("P-03")).toBe("Amber");
        await press(container, " ", { shiftKey: true });
        expect(crew("P-03")).toBe("—");
        await press(container, " ", { shiftKey: true });
        expect(crew("P-03")).toBe("Green");
        await ringOn(container, "P-03", "crew");
        await press(container, "Backspace");
        expect(crew("P-03")).toBe("—");
        // ⌫ on an empty cell leaves it empty.
        await press(container, "Backspace");
        expect(crew("P-03")).toBe("—");
        await press(container, "Delete");
        expect(crew("P-03")).toBe("—");
    });

    test("a cycle over a field that is no Option goes round its members, never onto empty, and ⌫ sets its first", async () => {
        const { container } = await h.mount(ex.recordCycleOptional, { storageKey: "cycle-empties-stock" });
        const stock = (id: string) => shown(container, id, "stock");
        expect([stock("P-01"), stock("P-02"), stock("P-03")]).toEqual(["coated", "uncoated", "board"]);
        const seen: (string | null)[] = [];
        for (let i = 0; i < 4; i++) {
            await click(container, "P-03", "stock");
            seen.push(stock("P-03"));
        }
        expect(seen).toEqual(["coated", "uncoated", "board", "coated"]);
        await click(container, "P-03", "stock", { shiftKey: true });
        expect(stock("P-03")).toBe("board");
        await ringOn(container, "P-03", "stock");
        await press(container, "Backspace");
        expect(stock("P-03")).toBe("coated");
    });

    test("the strip says where a step lands — the Record's word for no value past the last crew — and that ⌫ clears; a cycle that is no Option says its first", async () => {
        const { container } = await h.mount(ex.recordCycleOptional, { storageKey: "cycle-empties-strip" });
        await hover(container, "P-03", "crew");
        expect(stripSays(container)).toEqual(["Crew · Green", "Press 3 · click → — · ⇧-click → Blue", "space next · ⌫ clears"]);
        await hover(container, "P-01", "crew");
        expect(stripSays(container)).toEqual(["Crew · Amber", "Press 1 · click → Blue · ⇧-click → —", "space next · ⌫ clears"]);
        await hover(container, "P-02", "crew");
        expect(stripSays(container)).toEqual(["Crew · —", "Press 2 · click → Amber · ⇧-click → Green", "space next · ⌫ clears"]);
        await hover(container, "P-03", "stock");
        expect(stripSays(container)).toEqual(["Stock · board", "Press 3 · click → coated · ⇧-click → uncoated", "space next · ⌫ coated"]);
        // A check's column, from data: a Dict's entry, which a clear removes.
        await hover(container, "P-02", "checks:rollers");
        expect(stripSays(container)).toEqual(["Rollers · Stop", "Press 2 · click → — · ⇧-click → Minor", "space next · ⌫ clears"]);
    });

    test("Save writes none for an emptied crew and removes an emptied check's entry, a check stepped from empty setting one; the Record mounted again reads them back", async () => {
        const first = await h.mount(ex.recordCycleOptional, { storageKey: "cycle-empties-save" });
        const c = first.container;
        const checks = (id: string) => ["blanket", "ink", "rollers"].map((check) => shown(c, id, `checks:${check}`));
        expect([checks("P-01"), checks("P-02"), checks("P-03")]).toEqual([["Clear", "Minor", "—"], ["—", "—", "Stop"], ["—", "—", "—"]]);
        // Press 3's crew stepped past its last; Press 1's blanket check emptied by ⌫, its ink stepped on; Press 2's rollers
        // stepped past the last finding; Press 3's blanket stepped from empty.
        await click(c, "P-03", "crew");
        await click(c, "P-01", "checks:ink");
        await click(c, "P-02", "checks:rollers");
        await click(c, "P-03", "checks:blanket");
        await ringOn(c, "P-01", "checks:blanket");
        await press(c, "Backspace");
        expect([shown(c, "P-03", "crew"), checks("P-01"), checks("P-02"), checks("P-03")]).toEqual(["—", ["—", "Stop", "—"], ["—", "—", "—"], ["Clear", "—", "—"]]);
        const saved = await save(c, ["P-01", "P-02", "P-03"]);
        for (const [id, held] of [
            ["P-01", { name: "Press 1", crew: some("amber"), stock: "coated", checks: new Map([["ink", "stop"]]) }],
            ["P-02", { name: "Press 2", crew: none, stock: "uncoated", checks: new Map<string, string>() }],
            ["P-03", { name: "Press 3", crew: none, stock: "board", checks: new Map([["blanket", "clear"]]) }],
        ] as const) {
            const row = saved.get(id)!;
            expect(pressEqual(row, held), `${id}: ${printPress(row)}`).toBe(true);
        }
        first.unmount();
        const { container } = await h.mount(ex.recordCycleOptional, { storageKey: "cycle-empties-save" });
        expect([
            shown(container, "P-03", "crew"),
            ["blanket", "ink", "rollers"].map((check) => shown(container, "P-01", `checks:${check}`)),
            ["blanket", "ink", "rollers"].map((check) => shown(container, "P-02", `checks:${check}`)),
            ["blanket", "ink", "rollers"].map((check) => shown(container, "P-03", `checks:${check}`)),
        ]).toEqual(["—", ["—", "Stop", "—"], ["—", "—", "—"], ["Clear", "—", "—"]]);
    });
});
