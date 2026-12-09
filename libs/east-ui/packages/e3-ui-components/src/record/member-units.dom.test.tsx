/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A quantity column from data printing a unit per member (east-workspace#1844), over a print works' jobs on e3
 * itself (`recordMemberUnits`), each test a workspace of its own. What each job used of each material is a column a
 * material, each printing the unit its material carries — the ink kg, the paper sheets, the foil m — and the plates,
 * which carry none, no unit; its run's make-ready, running time and waste are a column a field, each with a unit of
 * its own: h, h and sheets. The unit stands beside each value in its cell, beside the number the strip reads while
 * one is typed, and in Details, where each member is a line of its own; what is typed is saved into its member, and
 * read back in its unit.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { DictType, FloatType, StringType, equalFor, printFor } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/record/record-member-units";
import { settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-member-units": ex }, frame: 2000 });
const Used = DictType(StringType, FloatType);
const usedEqual = equalFor(Used);
const printUsed = printFor(Used);

const JOBS = ["J-101", "J-102", "J-103"] as const;
const MATERIALS = ["M-01", "M-02", "M-03", "M-04"] as const;
const RUN = ["makeready", "running", "waste"] as const;

/** A job's cell, by its key and the column's. */
const cell = (c: HTMLElement, id: string, key: string) =>
    c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"] [data-slot="cell"][data-key="${key}"]`)!;
/**
 * What a job's cell shows: its number, and the unit beside it — the span after the number, which a column's mark or lock
 * (each a slot of its own) never is — `undefined` for either it does not show.
 */
const shown = (c: HTMLElement, id: string, key: string) => {
    const at = cell(c, id, key);
    return [at.querySelector("[data-num]")?.textContent ?? undefined, at.querySelector("[data-num] + span:not([data-slot])")?.textContent ?? undefined];
};
/** The strip's chips, as it says them. */
const stripChips = (c: HTMLElement) => [...c.querySelectorAll('[data-slot="strip"] [data-slot="stripChip"]')].map((chip) => chip.textContent);
/** The grid: what takes the keys. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** The inspector pane. */
const pane = (c: HTMLElement) => slot(c, "end")!;
/** What a line of Details says under its field — its help, where a number names its unit — or `undefined` where it says nothing. */
const helpOf = (c: HTMLElement, key: string) =>
    pane(c).querySelector(`[data-field="${key}"] [data-scope=field][data-part=helper-text]`)?.textContent ?? undefined;
/** Whether a job's row holds a draft. */
const drafted = (c: HTMLElement, id: string) => c.querySelector(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!.hasAttribute("data-draft");
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(slot(c, "toolbar")!).getByRole<HTMLButtonElement>("button", { name });

/** A click on a job's cell, and what it leads to settled: the ring on it. */
async function click(c: HTMLElement, id: string, key: string) {
    fireEvent.mouseDown(cell(c, id, key), { button: 0 });
    fireEvent.click(cell(c, id, key));
    await settle();
}

/** A key on the grid, and what it leads to settled. */
async function press(c: HTMLElement, key: string) {
    fireEvent.keyDown(grid(c), { key });
    await settle();
}

/** Text typed into a job's cell — the ring on it first — and left open: its editor's input. */
async function typing(c: HTMLElement, id: string, key: string, text: string): Promise<HTMLInputElement> {
    await click(c, id, key);
    await press(c, text[0]!);
    const input = await waitFor(() => {
        const open = cell(c, id, key).querySelector<HTMLInputElement>('[data-slot="editorInput"]');
        expect(open).not.toBeNull();
        return open!;
    });
    fireEvent.input(input, { target: { value: text } });
    await settle();
    return input;
}

/** An open editor's text committed with ⇥, and what it leads to settled. */
async function commit(input: HTMLInputElement) {
    fireEvent.keyDown(input, { key: "Tab" });
    await settle();
}

/** Save pressed, and waited for: no row left drafted. */
async function save(c: HTMLElement) {
    fireEvent.click(history(c, editingMessages.apply()));
    await waitFor(() => expect(JOBS.map((id) => drafted(c, id))).toEqual([false, false, false]));
}

describe("a quantity column from data printing a unit per member (east-workspace#1844)", () => {
    test("each material's column prints the unit its material carries beside each value, the plates none, and each field of the run its own; a value not there prints neither", async () => {
        const { container } = await h.mount(ex.recordMemberUnits, { storageKey: "record-member-units-cells" });
        expect(MATERIALS.map((m) => shown(container, "J-102", `used:${m}`))).toEqual([["3.2", "kg"], ["4,000", "sheets"], ["120", "m"], ["4", undefined]]);
        expect(RUN.map((f) => shown(container, "J-101", `run:${f}`))).toEqual([["0.75", "h"], ["6.5", "h"], ["380", "sheets"]]);
        // The catalogue used no foil, and the business cards' running time and waste are not known yet.
        expect(shown(container, "J-101", "used:M-03")).toEqual([undefined, undefined]);
        expect(RUN.map((f) => shown(container, "J-103", `run:${f}`))).toEqual([["0.5", "h"], [undefined, undefined], [undefined, undefined]]);
    });

    test("while a value is typed, the strip reads it in the unit of its column's member — the foil's m, the run's waste in sheets — and the plates' with none", async () => {
        const { container } = await h.mount(ex.recordMemberUnits, { storageKey: "record-member-units-strip" });
        const foil = await typing(container, "J-101", "used:M-03", "42.5");
        expect(stripChips(container)).toEqual(["42.5 m"]);
        await commit(foil);
        const plates = await typing(container, "J-101", "used:M-04", "9");
        expect(stripChips(container)).toEqual(["9"]);
        await commit(plates);
        const waste = await typing(container, "J-103", "run:waste", "60");
        expect(stripChips(container)).toEqual(["60 sheets"]);
        await commit(waste);
        // Committed, each cell prints its value in its unit.
        expect([shown(container, "J-101", "used:M-03"), shown(container, "J-101", "used:M-04"), shown(container, "J-103", "run:waste")])
            .toEqual([["42.5", "m"], ["9", undefined], ["60", "sheets"]]);
    });

    test("Details gives each material's use a line of its own, naming the unit its material carries — the plates' none — and each field of the run its own", async () => {
        const { container } = await h.mount(ex.recordMemberUnits, { storageKey: "record-member-units-details" });
        await click(container, "J-102", "name");
        await waitFor(() => expect(pane(container).querySelector('[data-field="used:M-01"]')).not.toBeNull());
        expect(MATERIALS.map((m) => helpOf(container, `used:${m}`))).toEqual(["in kg", "in sheets", "in m", undefined]);
        expect(RUN.map((f) => helpOf(container, `run:${f}`))).toEqual(["in h", "in h", "in sheets"]);
    });

    test("a use typed is saved into its material, and the Record mounted again prints it in the material's unit", async () => {
        const first = await h.mount(ex.recordMemberUnits, { storageKey: "record-member-units-saves" });
        await commit(await typing(first.container, "J-103", "used:M-03", "40"));
        await save(first.container);
        const saved = (await h.read(ex.recordMemberUnitsJobs)).get("J-103")!.used;
        expect(usedEqual(saved, new Map([["M-01", 0.4], ["M-02", 1500.0], ["M-03", 40.0], ["M-04", 2.0]])), printUsed(saved)).toBe(true);
        first.unmount();
        const { container } = await h.mount(ex.recordMemberUnits, { storageKey: "record-member-units-saves" });
        expect(shown(container, "J-103", "used:M-03")).toEqual(["40", "m"]);
    });
});
