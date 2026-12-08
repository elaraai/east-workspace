/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Over a struct's fields, a mark that says which field it marks
 * (east-workspace#1844), over the jobs on e3 itself (`recordFieldMarks`), each
 * test a workspace of its own. A job's hours are one struct field drawn as two
 * columns, and their mark is handed each column's struct field's name: the
 * planned hours are locked once the hours the job took are in, the hours it
 * took are noted where they ran over the plan, and neither mark is drawn on
 * the other's cell. Each follows the field as drafted — hours typed in lock
 * the plan beside them at once, hours cleared free it — a note locks nothing,
 * and what is typed is saved through the struct and read back.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { equalFor, none, printFor, some } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/record/record-field-marks";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-field-marks": ex }, frame: 2000 });
const jobEqual = equalFor(ex.Job);
const printJob = printFor(ex.Job);

/** The brochure, still to run; the catalogue, run over its plan; the posters, run under theirs. */
const JOBS = ["J-101", "J-102", "J-103"] as const;

/** A job's cell, by its key and the column's. */
const cell = (c: HTMLElement, id: string, key: string) =>
    c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"] [data-slot="cell"][data-key="${key}"]`)!;
/** A cell's lock, as its Tag says it; `undefined` on a cell no mark locks. */
const lock = (c: HTMLElement, id: string, key: string) =>
    cell(c, id, key).hasAttribute("data-locked") ? cell(c, id, key).querySelector('[data-slot="lock"]')?.textContent : undefined;
/** A cell's note, as it says it; `undefined` on a cell no mark notes. */
const note = (c: HTMLElement, id: string, key: string) => cell(c, id, key).querySelector('[data-slot="note"]')?.textContent ?? undefined;
/** What a cell shows of its value: its text, less its mark's words. */
const value = (c: HTMLElement, id: string, key: string) => {
    const copy = cell(c, id, key).cloneNode(true) as HTMLElement;
    for (const said of copy.querySelectorAll('[data-slot="lock"], [data-slot="note"]')) said.remove();
    return copy.textContent;
};
/** Every job's marks: the lock and the note on its planned hours, then on the hours it took. */
const marks = (c: HTMLElement) => JOBS.map((id) => [lock(c, id, "hours:planned"), note(c, id, "hours:planned"), lock(c, id, "hours:actual"), note(c, id, "hours:actual")]);
/** The grid: what takes the keys. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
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

/** Text typed into a job's cell — the ring on it first — and committed with ⇥. */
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

/** A step of the history taken back, and what it leads to settled. */
async function undo(c: HTMLElement) {
    await act(async () => { fireEvent.click(history(c, editingMessages.undo())); });
    await settle();
}

/** Save pressed, and waited for: no row left drafted. */
async function save(c: HTMLElement) {
    fireEvent.click(history(c, editingMessages.apply()));
    await waitFor(() => expect(JOBS.map((id) => drafted(c, id))).toEqual([false, false, false]));
}

const NO_MARKS = [undefined, undefined, undefined, undefined];

describe("over a struct's fields, a mark that says which field it marks (east-workspace#1844)", () => {
    test("each column of the family is marked by its own answer: the planned hours locked once a job has run, the hours it took noted where they ran over, and neither on the other's cell", async () => {
        const { container } = await h.mount(ex.recordFieldMarks, { storageKey: "record-field-marks-reads" });
        expect(JOBS.map((id) => [value(container, id, "hours:planned"), value(container, id, "hours:actual")])).toEqual([["6hrs", ""], ["8hrs", "9.5hrs"], ["4hrs", "3.5hrs"]]);
        expect(marks(container)).toEqual([
            NO_MARKS,
            ["Recorded", undefined, undefined, "Over plan"],
            ["Recorded", undefined, undefined, undefined],
        ]);
        // The lock is on its own cell alone: the catalogue's planned hours take no key, and the hours it took, noted, do.
        await click(container, "J-102", "hours:planned");
        await press(container, "5");
        expect([cell(container, "J-102", "hours:planned").querySelector('[data-slot="editorInput"]'), drafted(container, "J-102")]).toEqual([null, false]);
        await type(container, "J-102", "hours:actual", "7.5");
        expect([value(container, "J-102", "hours:actual"), drafted(container, "J-102")]).toEqual(["7.5hrs", true]);
        // Under its plan now: the note goes, and the plan stays locked.
        expect(marks(container)[1]).toEqual(["Recorded", undefined, undefined, undefined]);
    });

    test("each mark follows the field as drafted: hours typed in on a job still to run lock its plan at once and note where they run over; Undo frees it; and what is typed is saved through the struct and read back", async () => {
        const first = await h.mount(ex.recordFieldMarks, { storageKey: "record-field-marks-drafts" });
        // Still to run, the brochure's plan takes an edit.
        await type(first.container, "J-101", "hours:planned", "5");
        expect([value(first.container, "J-101", "hours:planned"), marks(first.container)[0]]).toEqual(["5hrs", NO_MARKS]);
        // Its hours typed in, over the plan: the plan locks, the hours note it — each on its own cell.
        await type(first.container, "J-101", "hours:actual", "7");
        expect(marks(first.container)[0]).toEqual(["Recorded", undefined, undefined, "Over plan"]);
        await click(first.container, "J-101", "hours:planned");
        await press(first.container, "9");
        expect([cell(first.container, "J-101", "hours:planned").querySelector('[data-slot="editorInput"]'), value(first.container, "J-101", "hours:planned")]).toEqual([null, "5hrs"]);
        await undo(first.container);
        expect([value(first.container, "J-101", "hours:actual"), marks(first.container)[0]]).toEqual(["", NO_MARKS]);
        // Typed again, under the plan: locked, and nothing noted.
        await type(first.container, "J-101", "hours:actual", "4.5");
        expect(marks(first.container)[0]).toEqual(["Recorded", undefined, undefined, undefined]);
        await save(first.container);
        const saved = (await h.read(ex.recordFieldMarksJobs)).get("J-101")!;
        expect(jobEqual(saved, { title: "Brochure", hours: { planned: 5.0, actual: some(4.5) } }), printJob(saved)).toBe(true);
        // Mounted again: the hours read back from e3, and the plan locked by them.
        first.unmount();
        const { container } = await h.mount(ex.recordFieldMarks, { storageKey: "record-field-marks-drafts" });
        expect([value(container, "J-101", "hours:planned"), value(container, "J-101", "hours:actual"), marks(container)[0]])
            .toEqual(["5hrs", "4.5hrs", ["Recorded", undefined, undefined, undefined]]);
    });

    test("the hours a job took cleared, its plan is free again and takes an edit; the other jobs' marks stand", async () => {
        const { container } = await h.mount(ex.recordFieldMarks, { storageKey: "record-field-marks-clears" });
        await click(container, "J-102", "hours:actual");
        await press(container, "Backspace");
        expect([value(container, "J-102", "hours:actual"), marks(container)]).toEqual(["", [NO_MARKS, NO_MARKS, ["Recorded", undefined, undefined, undefined]]]);
        await type(container, "J-102", "hours:planned", "9");
        expect(value(container, "J-102", "hours:planned")).toBe("9hrs");
        await save(container);
        const saved = await h.read(ex.recordFieldMarksJobs);
        expect(jobEqual(saved.get("J-102")!, { title: "Catalogue", hours: { planned: 9.0, actual: none } }), printJob(saved.get("J-102")!)).toBe(true);
        expect(jobEqual(saved.get("J-103")!, { title: "Posters", hours: { planned: 4.0, actual: some(3.5) } }), printJob(saved.get("J-103")!)).toBe(true);
    });
});
