/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A column from data's `detail` handed its member (east-workspace#1915), over
 * the presses on e3 itself (`recordMemberDetail`), each test a workspace of
 * its own. Each ink's density is a column of the family, and its detail is
 * handed the ink and the press: each cell says on hover, and in the strip
 * while the ring rests on it, when its own reading was taken and whether that
 * was before the press's last service — no two inks' words the same. The
 * words follow the row as drafted: a density typed in is a reading taken on
 * the page's day, a service moved re-words every reading before it at once,
 * and while the press's service is cleared the draft is not whole and no ink
 * says anything, the words coming back as it is given again. What is typed is
 * saved, and read back with its words.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { equalFor, printFor } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/record/record-member-detail";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-member-detail": ex }, frame: 2000 });
const readingsEqual = equalFor(ex.Readings);
const printReadings = printFor(ex.Readings);

/** The day the example's page opens on, at UTC midnight. */
const MONDAY = new Date("2026-12-07T00:00:00Z");

const PRESSES = ["P-01", "P-02", "P-03"] as const;
const INKS = ["c", "m", "y", "k"] as const;

/** A press's cell, by its key and the column's. */
const cell = (c: HTMLElement, id: string, key: string) =>
    c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"] [data-slot="cell"][data-key="${key}"]`)!;
/** What a cell says on hover; `undefined` where it says nothing. */
const said = (c: HTMLElement, id: string, key: string) => cell(c, id, key).getAttribute("title") ?? undefined;
/** What each of a press's inks says on hover, cyan to black. */
const inks = (c: HTMLElement, id: string) => INKS.map((ink) => said(c, id, `densities:${ink}`));
/** What a cell shows of its value. */
const value = (c: HTMLElement, id: string, key: string) => cell(c, id, key).textContent;
/** The strip's chips, as it says them. */
const stripChips = (c: HTMLElement) => [...c.querySelectorAll('[data-slot="strip"] [data-slot="stripChip"]')].map((chip) => chip.textContent);
/** The strip's label. */
const stripLabel = (c: HTMLElement) => c.querySelector('[data-slot="strip"] [data-slot="stripLabel"]')?.textContent;
/** The grid: what takes the keys. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** Whether a press's row holds a draft. */
const drafted = (c: HTMLElement, id: string) => c.querySelector(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!.hasAttribute("data-draft");
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(slot(c, "toolbar")!).getByRole<HTMLButtonElement>("button", { name });

/** A click on a press's cell, and what it leads to settled: the ring on it. */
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

/**
 * A date typed into a press's date cell — the ring on it first — as its field takes one: the key that opens it lands in
 * the day's segment, the digits fill the segments, and ⇥ on the last commits.
 */
async function typeDate(c: HTMLElement, id: string, key: string, [day, month, year]: readonly [string, string, string]) {
    await click(c, id, key);
    await press(c, "0");
    const segments = () => [...cell(c, id, key).querySelectorAll<HTMLElement>('[data-slot="editorDate"] [role="spinbutton"]')];
    await waitFor(() => expect(segments()).toHaveLength(3));
    const typeInto = (segment: HTMLElement, digits: string) => act(() => {
        for (const ch of digits) segment.dispatchEvent(new InputEvent("beforeinput", { data: ch, inputType: "insertText", bubbles: true, cancelable: true }));
    });
    typeInto(segments()[0]!, day);
    typeInto(segments()[1]!, month);
    typeInto(segments()[2]!, year);
    fireEvent.keyDown(segments()[2]!, { key: "Tab" });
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
    await waitFor(() => expect(PRESSES.map((id) => drafted(c, id))).toEqual([false, false, false]));
}

const PRESS_1 = ["Taken Fri 4 Dec", "Taken Fri 4 Dec", "Taken Wed 2 Dec · before its last service", "Taken Sat 5 Dec"];
const PRESS_2 = ["Taken Tue 1 Dec", undefined, undefined, "Taken Sat 28 Nov · before its last service"];

describe("a column from data's detail handed its member (east-workspace#1915)", () => {
    test("each ink's cell says on hover when its own reading was taken, and whether before the press's last service; an ink with no reading says nothing; the strip says the cell's words while the ring rests on it", async () => {
        const { container } = await h.mount(ex.recordMemberDetail, { storageKey: "record-member-detail-reads" });
        expect(PRESSES.map((id) => inks(container, id))).toEqual([PRESS_1, PRESS_2, [undefined, undefined, undefined, undefined]]);
        expect([value(container, "P-01", "densities:y"), value(container, "P-02", "densities:m")]).toEqual(["1.02", ""]);
        // The ring on Press 1's yellow: the strip says its words, a chip a part.
        await click(container, "P-01", "densities:y");
        expect([stripLabel(container), stripChips(container)]).toEqual(["YELLOW", ["Taken Wed 2 Dec", "before its last service"]]);
        // On its black, the black's own.
        await click(container, "P-01", "densities:k");
        expect([stripLabel(container), stripChips(container)]).toEqual(["BLACK", ["Taken Sat 5 Dec"]]);
    });

    test("the words follow the row as drafted: a density typed in is a reading of the page's day, and a service moved re-words every reading before it at once; Undo puts them back", async () => {
        const { container } = await h.mount(ex.recordMemberDetail, { storageKey: "record-member-detail-drafts" });
        await type(container, "P-02", "densities:m", "1.5");
        expect([value(container, "P-02", "densities:m"), inks(container, "P-02"), drafted(container, "P-02")])
            .toEqual(["1.5", ["Taken Tue 1 Dec", "Taken Mon 7 Dec", undefined, "Taken Sat 28 Nov · before its last service"], true]);
        // Press 1 serviced on the Saturday instead: its cyan, magenta and yellow were read before it, its black on the day.
        await typeDate(container, "P-01", "serviced", ["5", "12", "2026"]);
        expect(value(container, "P-01", "serviced")).toBe("5 Dec 26");
        expect(inks(container, "P-01")).toEqual([
            "Taken Fri 4 Dec · before its last service", "Taken Fri 4 Dec · before its last service",
            "Taken Wed 2 Dec · before its last service", "Taken Sat 5 Dec",
        ]);
        await undo(container);
        expect(inks(container, "P-01")).toEqual(PRESS_1);
        // The other press's words stand as drafted.
        expect(inks(container, "P-02")[1]).toBe("Taken Mon 7 Dec");
    });

    test("while the press's service is cleared its draft is not whole: no ink says anything, its densities read on; given again, every ink's words come back", async () => {
        const { container } = await h.mount(ex.recordMemberDetail, { storageKey: "record-member-detail-partial" });
        await click(container, "P-01", "serviced");
        await press(container, "Backspace");
        expect([value(container, "P-01", "serviced"), drafted(container, "P-01")]).toEqual(["Required", true]);
        expect([inks(container, "P-01"), value(container, "P-01", "densities:c")]).toEqual([[undefined, undefined, undefined, undefined], "1.35"]);
        // The other presses say theirs all the same.
        expect(inks(container, "P-02")).toEqual(PRESS_2);
        await undo(container);
        expect([drafted(container, "P-01"), inks(container, "P-01")]).toEqual([false, PRESS_1]);
    });

    test("a density typed is saved through the column's write as a reading of the page's day, and the Record mounted again reads it back with its words", async () => {
        const first = await h.mount(ex.recordMemberDetail, { storageKey: "record-member-detail-saves" });
        await type(first.container, "P-03", "densities:k", "1.8");
        // Press 3 was serviced on the Sunday: a reading of the Monday is after it.
        expect(inks(first.container, "P-03")).toEqual([undefined, undefined, undefined, "Taken Mon 7 Dec"]);
        await save(first.container);
        const saved = (await h.read(ex.recordMemberDetailPresses)).get("P-03")!.densities;
        expect(readingsEqual(saved, new Map([["k", { value: 1.8, taken: MONDAY }]])), printReadings(saved)).toBe(true);
        first.unmount();
        const { container } = await h.mount(ex.recordMemberDetail, { storageKey: "record-member-detail-saves" });
        expect([value(container, "P-03", "densities:k"), inks(container, "P-03")])
            .toEqual(["1.8", [undefined, undefined, undefined, "Taken Mon 7 Dec"]]);
    });
});
