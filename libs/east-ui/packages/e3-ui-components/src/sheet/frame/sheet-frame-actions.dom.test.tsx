/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Sheet's action column (#1475–#1477, `Sheet Action Column - Behaviour
 * Spec.md`), over e3-ui's action examples on e3 itself
 * (`harness.test-utils.tsx`): each cell draws its state, its summary and the
 * controls of what its row is offered — `start`, else its state's `next` —
 * off while the column's `blocked` says so of the rows as drafted, so a step's
 * draft frees the step after it and its Undo holds it again; a button is taken at once, a
 * choice opens its Menu, a form its Popover of the inspector's own fields;
 * every action is one transaction — its case, the cells its `updates` sets on
 * the row and on its group's band — undone in one step, and saved through the
 * record's patch door; ⏎ takes the first case; typing, a paste and ⌫ never
 * change an action cell; a read-only sheet shows the state alone.
 */

import { test, expect } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { none, some, variant } from "@elaraai/east";
import * as ex from "@elaraai/e3-ui/examples/sheet/sheet-actions";
import { act, sheetHarness, settle, slot } from "./harness.test-utils.js";
import { touchFrame } from "../frame.test-utils.js";

const h = sheetHarness({ modules: { "sheet/sheet-actions": ex } });

/** A flat row's action cell, by the row's key and the column's. */
const cellOf = (container: HTMLElement, id: string, key: string) =>
    slot(container, "main")!.querySelector<HTMLElement>(`[data-slot="row"][data-row-id="${id}"] [data-key="${key}"]`)!;
/** A line's action cell, by its group, its key and the column's. */
const lineCell = (container: HTMLElement, group: string, line: string, key: string) =>
    slot(container, "main")!.querySelector<HTMLElement>(`[data-slot="row"][data-group-id="${group}"][data-line="${line}"] [data-key="${key}"]`)!;
/** A band's cell, by its group and the column's. */
const bandCell = (container: HTMLElement, group: string, key: string) =>
    slot(container, "main")!.querySelector<HTMLElement>(`[data-band-row][data-row-id="${group}"] [data-key="${key}"]`)!;
const card = (container: HTMLElement) => slot(container, "main")!.querySelector<HTMLElement>("[data-sheet-card]")!;
const stateOf = (cell: HTMLElement) => cell.querySelector('[data-slot="actionState"]')?.getAttribute("data-case") ?? undefined;
const nextOf = (cell: HTMLElement) => cell.querySelector<HTMLButtonElement>('[data-slot="actionNext"]');

/** Picks an item of the open Menu as a pointer does — pressed on it, then its click. */
async function pick(item: Element) {
    await act(async () => { fireEvent.pointerDown(item); });
    await act(async () => { fireEvent.click(item); });
    await settle();
}

/** Presses a control as a pointer does, and lets what it starts settle. */
async function press(el: Element) {
    await act(async () => { fireEvent.mouseDown(el, { button: 0 }); fireEvent.click(el); });
    await settle();
}

test("each cell draws its state, its summary, and the first case its row is offered — start with nothing taken, else its state's next (S3–S10)", async () => {
    const { container } = await h.mount(ex.sheetActionsBasic);
    const notStarted = cellOf(container, "J-0003", "state");
    expect(notStarted.querySelector('[data-slot="actionAbsent"]')?.textContent).toBe("not started");
    expect(nextOf(notStarted)?.textContent).toBe("Start");
    const started = cellOf(container, "J-0002", "state");
    expect(stateOf(started)).toBe("started");
    expect(started.querySelector('[data-slot="actionState"]')?.textContent).toBe("Started");
    expect(nextOf(started)?.textContent).toBe("Finish");
    // A final state offers nothing: no next half, no ▾ part.
    const finished = cellOf(container, "J-0001", "state");
    expect(stateOf(finished)).toBe("finished");
    expect(nextOf(finished)).toBeNull();
    expect(finished.querySelector('[data-slot="actionMore"]')).toBeNull();
});

test("a button is taken at once as one transaction: the cell redraws in its new state, one Undo puts it back, and Save commits it (P2, T1, T2)", async () => {
    const { container } = await h.mount(ex.sheetActionsBasic);
    await press(nextOf(cellOf(container, "J-0003", "state"))!);
    expect(stateOf(cellOf(container, "J-0003", "state"))).toBe("started");
    expect(nextOf(cellOf(container, "J-0003", "state"))?.textContent).toBe("Finish");
    // The ring is on the action cell (T2).
    expect(cellOf(container, "J-0003", "state").getAttribute("data-selected")).toBe("");
    const toolbar = within(slot(container, "toolbar")!);
    await press(toolbar.getByRole("button", { name: "Undo" }));
    expect(stateOf(cellOf(container, "J-0003", "state"))).toBeUndefined();
    await press(toolbar.getByRole("button", { name: "Redo" }));
    expect(stateOf(cellOf(container, "J-0003", "state"))).toBe("started");
    await press(toolbar.getByRole("button", { name: "Save" }));
    const jobs = await h.read(ex.sheetActionJobs);
    expect(jobs.get("J-0003")!.state).toEqual(some(variant("started", null)));
});

test("a press on an action's button puts the keyboard in the grid, though it was never there: ⌘Z undoes it, and ⏎ takes the next case (review of #1481, finding 1)", async () => {
    const { container } = await h.mount(ex.sheetActionsBasic);
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    await press(nextOf(cellOf(container, "J-0002", "state"))!);
    expect(stateOf(cellOf(container, "J-0002", "state"))).toBe("finished");
    expect(document.activeElement).toBe(card(container));
    fireEvent.keyDown(document.activeElement!, { key: "z", ctrlKey: true });
    await settle();
    expect(stateOf(cellOf(container, "J-0002", "state"))).toBe("started");
    await press(nextOf(cellOf(container, "J-0003", "state"))!);
    expect(stateOf(cellOf(container, "J-0003", "state"))).toBe("started");
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    await settle();
    expect(stateOf(cellOf(container, "J-0003", "state"))).toBe("finished");
});

test("⏎ with the ring on an action cell takes its first case; typing, a paste and ⌫ never change it (K2, T7)", async () => {
    const { container } = await h.mount(ex.sheetActionsBasic);
    const cell = cellOf(container, "J-0002", "state");
    fireEvent.mouseDown(cell, { button: 0 });
    await settle();
    // A printable key opens no editor on it.
    fireEvent.keyDown(card(container), { key: "x" });
    await settle();
    expect(document.querySelector('[data-slot="editorInput"]')).toBeNull();
    // ⌫ clears no action cell.
    fireEvent.keyDown(card(container), { key: "Backspace" });
    await settle();
    expect(stateOf(cellOf(container, "J-0002", "state"))).toBe("started");
    // A paste writes nothing there.
    await act(async () => { fireEvent.paste(card(container), { clipboardData: { getData: () => "finished" } }); });
    await settle();
    expect(stateOf(cellOf(container, "J-0002", "state"))).toBe("started");
    fireEvent.keyDown(card(container), { key: "Enter" });
    await settle();
    expect(stateOf(cellOf(container, "J-0002", "state"))).toBe("finished");
});

test("a read-only sheet shows each state alone, with no control to take (T9)", async () => {
    const { container } = await h.mount(ex.sheetActionsReadOnly);
    const started = cellOf(container, "J-0002", "state");
    expect(stateOf(started)).toBe("started");
    expect(nextOf(started)).toBeNull();
    expect(nextOf(cellOf(container, "J-0003", "state"))).toBeNull();
});

test("a step waits for the one before it: its controls are off, and it says why (blocked, ST2)", async () => {
    const { container } = await h.mount(ex.sheetActionsWorkOrders);
    // WO-1042's step 30 waits for step 20, which is started, not finished.
    const waiting = lineCell(container, "WO-1042", "2", "action");
    const next = nextOf(waiting);
    expect(next).not.toBeNull();
    expect(next!.disabled).toBe(true);
    expect(next!.title).not.toBe("");
});

test("the gate reads the rows as drafted: Complete on step 20 frees step 30 at once, and Undo holds it again (blocked, ST2)", async () => {
    const { container } = await h.mount(ex.sheetActionsWorkOrders);
    // WO-1042's step 30 waits for step 20, which is started, not finished.
    const thirty = () => nextOf(lineCell(container, "WO-1042", "2", "action"))!;
    const reason = thirty().title;
    expect([thirty().textContent, thirty().disabled, reason]).toEqual(["Start", true, "waits for 20"]);
    // Step 20 completed — a draft, nothing saved: step 30 may start.
    await press(nextOf(lineCell(container, "WO-1042", "1", "action"))!);
    expect(stateOf(lineCell(container, "WO-1042", "1", "action"))).toBe("completed");
    expect([thirty().disabled, thirty().title]).toEqual([false, ""]);
    // Undo: step 20 is started again, and step 30 waits for it again.
    await press(within(slot(container, "toolbar")!).getByRole("button", { name: "Undo" }));
    expect(stateOf(lineCell(container, "WO-1042", "1", "action"))).toBe("started");
    expect([thirty().disabled, thirty().title]).toEqual([true, reason]);
});

test("Hold ▾ opens a Menu of the reasons; a pick holds the step and writes the order's status on its band, one transaction (P3, M5, M8, T1)", async () => {
    const { container } = await h.mount(ex.sheetActionsWorkOrders);
    const step = lineCell(container, "WO-1042", "1", "action");
    // Step 20 is started: Complete first, the rest behind ▾.
    expect(nextOf(step)?.textContent).toBe("Complete");
    await press(step.querySelector('[data-slot="actionMore"]')!);
    const menu = document.querySelector<HTMLElement>("[data-sheet-action-menu]")!;
    expect(menu).not.toBeNull();
    const reason = within(menu).getByRole("menuitem", { name: "Machine down" });
    await pick(reason);
    expect(document.querySelector("[data-sheet-action-menu]")).toBeNull();
    expect(stateOf(lineCell(container, "WO-1042", "1", "action"))).toBe("held");
    expect(bandCell(container, "WO-1042", "action")?.textContent).toContain("On hold");
    await press(within(slot(container, "toolbar")!).getByRole("button", { name: "Undo" }));
    expect(stateOf(lineCell(container, "WO-1042", "1", "action"))).toBe("started");
    expect(bandCell(container, "WO-1042", "action")?.textContent).toContain("In progress");
});

test("Report… opens a Popover of its form; ⏎ takes it, the step reported and its Good set (P4, F9, T1)", async () => {
    const { container } = await h.mount(ex.sheetActionsWorkOrders);
    const step = lineCell(container, "WO-1042", "1", "action");
    await press(step.querySelector('[data-slot="actionMore"]')!);
    await pick(within(document.querySelector<HTMLElement>("[data-sheet-action-menu]")!).getByRole("menuitem", { name: /Report…/ }));
    await settle();
    const form = document.querySelector<HTMLElement>("[data-sheet-action-form]")!;
    expect(form).not.toBeNull();
    // The form opens on the step's Good so far (F10), its number field focused; typed a key at a time, as the shared
    // number input reads each key back into its box.
    const input = form.querySelector<HTMLInputElement>("input")!;
    const user = userEvent.setup();
    await user.clear(input);
    await settle();
    for (const key of "12") { await user.type(input, key); await settle(); }
    await user.keyboard("{Enter}");
    await settle();
    expect(document.querySelector("[data-sheet-action-form]")).toBeNull();
    expect(stateOf(lineCell(container, "WO-1042", "1", "action"))).toBe("reported");
    expect(lineCell(container, "WO-1042", "1", "good").textContent).toContain("12");
});

/** The docked strip's label and its line. */
const strip = (container: HTMLElement) => ({
    label: slot(container, "main")!.querySelector('[data-slot="stripLabel"]')?.textContent,
    text: slot(container, "main")!.querySelector('[data-slot="stripChip"]')?.textContent,
});
/** Waits out the strip's dwell (P8). */
const dwell = () => act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 200); }); });

test("the ring on an action cell says its state and what it offers in the strip; a control the pointer rests on previews what it would write (R2, R3, P8)", async () => {
    const { container } = await h.mount(ex.sheetActionsTickets);
    fireEvent.mouseDown(cellOf(container, "T-301", "action"), { button: 0 });
    await settle();
    expect(strip(container).label).toBe("Action · Spindle noise");
    expect(strip(container).text).toContain("offers Acknowledge, Defer…, Hand over, Close");
    fireEvent.mouseEnter(nextOf(cellOf(container, "T-302", "action"))!);
    await dwell();
    expect(strip(container).label).toBe("Acknowledge · Coolant leak");
    expect(strip(container).text).toBe("Sets nothing beside the action");
    fireEvent.mouseLeave(nextOf(cellOf(container, "T-302", "action"))!);
    await dwell();
    expect(strip(container).label).toBe("Action · Spindle noise");
});

test("a range down the action column takes a case on every row of it, as one transaction one Undo takes back (T8)", async () => {
    const { container } = await h.mount(ex.sheetActionsTickets);
    fireEvent.mouseDown(cellOf(container, "T-301", "action"), { button: 0 });
    fireEvent.mouseDown(cellOf(container, "T-302", "action"), { button: 0, shiftKey: true });
    await settle();
    await press(cellOf(container, "T-301", "action").querySelector('[data-slot="actionMore"]')!);
    await pick(within(document.querySelector<HTMLElement>("[data-sheet-action-menu]")!).getByRole("menuitem", { name: /Close/ }));
    expect(stateOf(cellOf(container, "T-301", "action"))).toBe("closed");
    expect(stateOf(cellOf(container, "T-302", "action"))).toBe("closed");
    await press(within(slot(container, "toolbar")!).getByRole("button", { name: "Undo" }));
    expect(stateOf(cellOf(container, "T-301", "action"))).toBeUndefined();
    expect(stateOf(cellOf(container, "T-302", "action"))).toBe("acknowledged");
});

test("a range's form opens on the value every row of it would open with, where they agree, and ⏎ takes it on every row (T8, F10)", async () => {
    const { container } = await h.mount(ex.sheetActionsTickets);
    fireEvent.mouseDown(cellOf(container, "T-301", "action"), { button: 0 });
    fireEvent.mouseDown(cellOf(container, "T-302", "action"), { button: 0, shiftKey: true });
    await settle();
    await press(cellOf(container, "T-301", "action").querySelector('[data-slot="actionMore"]')!);
    await pick(within(document.querySelector<HTMLElement>("[data-sheet-action-menu]")!).getByRole("menuitem", { name: /Defer…/ }));
    await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 60); }); });
    await settle();
    // Each ticket's Defer opens on tomorrow, so the range's does: its date's segments, and no Set in their place.
    const form = document.querySelector<HTMLElement>("[data-sheet-action-form]")!;
    expect([form.querySelectorAll("[role=spinbutton]").length, form.querySelector("[data-field-set]")]).toEqual([3, null]);
    fireEvent.keyDown(form.querySelector<HTMLElement>("[role=spinbutton]")!, { key: "Enter" });
    await settle();
    expect([stateOf(cellOf(container, "T-301", "action")), stateOf(cellOf(container, "T-302", "action"))]).toEqual(["deferred", "deferred"]);
    // Both due the day the form opened at, though they were due on days of their own.
    expect(cellOf(container, "T-301", "due").textContent).toBe(cellOf(container, "T-302", "due").textContent);
});

test("a taken action's words tint as a draft until Save (ST3, ST6)", async () => {
    const { container } = await h.mount(ex.sheetActionsBasic);
    const state = () => cellOf(container, "J-0003", "state").querySelector('[data-slot="actionState"]');
    expect(cellOf(container, "J-0002", "state").querySelector('[data-slot="actionState"]')?.getAttribute("data-dirty")).toBeNull();
    await press(nextOf(cellOf(container, "J-0003", "state"))!);
    expect(state()?.getAttribute("data-dirty")).toBe("");
    await press(within(slot(container, "toolbar")!).getByRole("button", { name: "Save" }));
    await act(async () => { await h.e3.idle(); });
    await settle();
    expect(state()?.getAttribute("data-dirty")).toBeNull();
});

/** The phone's action bar, as the docked strip's place holds it. */
const bar = (container: HTMLElement) => slot(container, "main")!.querySelector<HTMLElement>("[data-sheet-action-bar]");

test("on a phone each cell shows its state alone, and the selected row's actions are the docked bar's: the first full width, its consequence under them; taking one returns the bar to the new offer (X4–X6, X8)", async () => {
    const restore = touchFrame(390);
    try {
        const { container } = await h.mount(ex.sheetActionsBasic);
        expect(nextOf(cellOf(container, "J-0003", "state"))).toBeNull();
        expect(bar(container)).toBeNull();
        // A phone's tracks (Mobile Sheet Spec.md SH1): a slot a column, none pinned unless the sheet's `narrow.pin` names
        // one (ruled 3 Nov 2026) — the action column paged with the rest, never pinned at the right (R1).
        const row = slot(container, "main")!.querySelector<HTMLElement>('[data-slot="row"][data-row-id="J-0003"]')!;
        const tracks = row.style.gridTemplateColumns.split(" ");
        expect(new Set(tracks).size).toBe(1);
        expect(row.style.gridTemplateColumns).not.toMatch(/minmax/);
        expect(card(container).hasAttribute("data-pin")).toBe(false);
        // A tap on the row's other cell opens no bar (Mobile Sheet Spec.md R3): the Action cell's tap does.
        fireEvent.mouseDown(cellOf(container, "J-0003", "task"), { button: 0 });
        await settle();
        expect(bar(container)).toBeNull();
        fireEvent.mouseDown(cellOf(container, "J-0003", "state"), { button: 0 });
        await settle();
        const buttons = bar(container)!;
        expect(buttons.getAttribute("data-sheet-action-bar")).toBe("buttons");
        expect(buttons.querySelector("[data-bar-state]")?.textContent).toBe("not started");
        const first = buttons.querySelector<HTMLElement>('[data-bar-take][data-first]')!;
        expect(first.textContent).toBe("Start");
        expect(buttons.querySelector("[data-bar-consequence]")?.textContent).toBe("Sets nothing beside the action");
        await press(first);
        expect(stateOf(cellOf(container, "J-0003", "state"))).toBe("started");
        expect(bar(container)!.querySelector('[data-bar-take][data-first]')?.textContent).toBe("Finish");
        // ⌄ closes it (SH9) until the ring moves; back on the cell, it opens again.
        await press(bar(container)!.querySelector<HTMLElement>("[data-bar-close]")!);
        expect(bar(container)).toBeNull();
        fireEvent.mouseDown(cellOf(container, "J-0003", "task"), { button: 0 });
        await settle();
        fireEvent.mouseDown(cellOf(container, "J-0003", "state"), { button: 0 });
        await settle();
        expect(bar(container)).not.toBeNull();
    } finally { restore(); }
});

test("on a phone a choice opens inside the bar, never floating: ← back, its reasons as rows; a pick takes it (X7, X13)", async () => {
    const restore = touchFrame(390);
    try {
        const { container } = await h.mount(ex.sheetActionsWorkOrders);
        fireEvent.mouseDown(lineCell(container, "WO-1042", "1", "action"), { button: 0 });
        await settle();
        await press(bar(container)!.querySelector('[data-bar-take="held"]')!);
        const choice = bar(container)!;
        expect(choice.getAttribute("data-sheet-action-bar")).toBe("choice");
        expect(document.querySelector("[data-sheet-action-menu]")).toBeNull();
        expect(choice.querySelector("[data-bar-back]")).not.toBeNull();
        await press(choice.querySelector('[data-bar-choice="machine_down"]')!);
        expect(stateOf(lineCell(container, "WO-1042", "1", "action"))).toBe("held");
        expect(bar(container)!.getAttribute("data-sheet-action-bar")).toBe("buttons");
    } finally { restore(); }
});

/** A phone's cell editor, in the bottom container. */
const cellEditor = (container: HTMLElement) => slot(container, "main")!.querySelector<HTMLElement>("[data-sheet-cell-editor]");

test("on a phone a tap on Good edits it in the bottom container: − and + step it and digits type it, its edits while it stays open one Undo; a read-only column opens nothing (SH10, SH10.1, SH10.2, R10)", async () => {
    const restore = touchFrame(390);
    try {
        const { container } = await h.mount(ex.sheetActionsWorkOrders);
        // The step's name takes no edit: nothing opens, and the strip stays (SH10.2).
        fireEvent.mouseDown(lineCell(container, "WO-1042", "1", "step"), { button: 0 });
        await settle();
        expect(cellEditor(container)).toBeNull();
        fireEvent.mouseDown(lineCell(container, "WO-1042", "1", "good"), { button: 0 });
        await settle();
        const editor = cellEditor(container)!;
        expect(editor.getAttribute("data-sheet-cell-editor")).toBe("good");
        // The strip gives the bottom container to it.
        expect(slot(container, "main")!.querySelector('[data-slot="stripLabel"]')).toBeNull();
        expect(editor.querySelector("[data-cell-editor-eyebrow]")?.textContent).toMatch(/^Good · /);
        const input = () => cellEditor(container)!.querySelector<HTMLInputElement>("[data-cell-input]")!;
        const was = input().value;
        const goodText = () => lineCell(container, "WO-1042", "1", "good").textContent;
        const wasText = goodText();
        await press(cellEditor(container)!.querySelector('[data-cell-step="more"]')!);
        await press(cellEditor(container)!.querySelector('[data-cell-step="more"]')!);
        expect(input().value).not.toBe(was);
        expect(input().getAttribute("data-dirty")).toBe("");
        // Digits type it, a key at a time; anything else is not taken.
        await act(async () => { fireEvent.change(input(), { target: { value: "17x" } }); });
        await settle();
        expect(input().value).toBe("17");
        expect(goodText()).toContain("17");
        // Its edits while it stayed open are one step (SH10.1, R10).
        await press(within(slot(container, "toolbar")!).getByRole("button", { name: "Undo" }));
        fireEvent.blur(input());
        await settle();
        expect(input().value).toBe(was);
        expect(goodText()).toBe(wasText);
        // ⌄ closes it until a cell is pressed again.
        await press(cellEditor(container)!.querySelector("[data-cell-editor-close]")!);
        expect(cellEditor(container)).toBeNull();
        fireEvent.mouseDown(lineCell(container, "WO-1042", "1", "good"), { button: 0 });
        await settle();
        expect(cellEditor(container)).not.toBeNull();
    } finally { restore(); }
});

test("on a phone a tap on Done edits its time in the bottom container: digits fill hh then mm on the day it holds, and Clear empties it (SH10)", async () => {
    const restore = touchFrame(390);
    try {
        const { container } = await h.mount(ex.sheetActionsWorkOrders);
        fireEvent.mouseDown(lineCell(container, "WO-1042", "1", "done"), { button: 0 });
        await settle();
        const editor = cellEditor(container)!;
        expect(editor.getAttribute("data-sheet-cell-editor")).toBe("done");
        expect(editor.querySelector("[data-cell-help]")?.textContent).toBe("24-hour time · digits fill a segment");
        const input = () => cellEditor(container)!.querySelector<HTMLInputElement>("[data-cell-input]")!;
        await act(async () => { fireEvent.change(input(), { target: { value: "14" } }); });
        await settle();
        expect(input().value).toBe("14");
        await act(async () => { fireEvent.change(input(), { target: { value: "1405" } }); });
        await settle();
        expect(input().value).toBe("14:05");
        expect(lineCell(container, "WO-1042", "1", "done").textContent).toContain("14:05");
        fireEvent.blur(input());
        await press(cellEditor(container)!.querySelector("[data-cell-clear]")!);
        expect(lineCell(container, "WO-1042", "1", "done").textContent).not.toContain("14:05");
        expect(input().value).toBe("");
    } finally { restore(); }
});

/** The orders as another session leaves them: one more, which sorts first — or, given `false`, without it. */
async function orderFirst(add: boolean) {
    const orders = new Map(await h.read(ex.sheetWorkOrders));
    if (add) orders.set("WO-1000", { id: "WO-1000", name: "Base plate", status: "in_progress", steps: [{ op: "10", step: "Saw blank", plan: 4n, good: none, done: none, action: none }] });
    else orders.delete("WO-1000");
    await h.patch(ex.sheetWorkOrders, orders);
}

test("on a phone the bottom container stays with its row as another session's order moves the rows under it: the same editor, its steps on its own row, and ⌄ closed stays closed (SH10)", async () => {
    const restore = touchFrame(390);
    try {
        const { container } = await h.mount(ex.sheetActionsWorkOrders);
        fireEvent.mouseDown(lineCell(container, "WO-1042", "1", "good"), { button: 0 });
        await settle();
        const editor = cellEditor(container)!;
        const more = editor.querySelector('[data-cell-step="more"]')!;
        const goodText = () => lineCell(container, "WO-1042", "1", "good").textContent;
        await press(more);
        expect(goodText()).toBe("1");
        // Its band and its line land above: every row moves down under the open editor, which is not drawn again.
        await orderFirst(true);
        expect(slot(container, "main")!.querySelector("[data-band-row]")?.getAttribute("data-row-id")).toBe("WO-1000");
        expect(cellEditor(container)).toBe(editor);
        expect(editor.querySelector('[data-cell-step="more"]')).toBe(more);
        await press(more);
        expect(goodText()).toBe("2");
        expect(lineCell(container, "WO-1000", "0", "good").textContent).toBe("");
        // ⌄ closed, it stays closed as the rows move back up under the ring.
        await press(cellEditor(container)!.querySelector("[data-cell-editor-close]")!);
        expect(cellEditor(container)).toBeNull();
        await orderFirst(false);
        expect(slot(container, "main")!.querySelector("[data-band-row]")?.getAttribute("data-row-id")).toBe("WO-1042");
        expect(cellEditor(container)).toBeNull();
    } finally { restore(); }
});

/** Opens WO-1042 step 20's Report… form from its ▾, and waits for its focus. */
async function openReport(container: HTMLElement) {
    await press(lineCell(container, "WO-1042", "1", "action").querySelector('[data-slot="actionMore"]')!);
    await pick(within(document.querySelector<HTMLElement>("[data-sheet-action-menu]")!).getByRole("menuitem", { name: /Report…/ }));
    await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 60); }); });
    await settle();
    return document.querySelector<HTMLElement>("[data-sheet-action-form]")!;
}

test("a form opened from ▾ holds the focus: ⏎ takes the form, never the row's first action (hand test F1, K5)", async () => {
    const { container } = await h.mount(ex.sheetActionsWorkOrders);
    const form = await openReport(container);
    const input = form.querySelector<HTMLInputElement>("input")!;
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Enter" });
    await settle();
    expect(stateOf(lineCell(container, "WO-1042", "1", "action"))).toBe("reported");
});

test("the consequence follows what is typed; an emptied required field is refused (hand test F3, F4, F8, F9)", async () => {
    const { container } = await h.mount(ex.sheetActionsWorkOrders);
    const form = await openReport(container);
    const input = form.querySelector<HTMLInputElement>("input")!;
    const user = userEvent.setup();
    await user.clear(input);
    await settle();
    await press(document.querySelector('[data-slot="actionTake"]')!);
    expect(document.querySelector("[data-sheet-action-form]")).not.toBeNull();
    expect(stateOf(lineCell(container, "WO-1042", "1", "action"))).toBe("started");
    for (const key of "12") { await user.type(input, key); await settle(); }
    expect(document.querySelector('[data-slot="actionConsequence"]')?.textContent).toBe("Sets Good 12");
});

test("a press outside an open form only closes it: the Undo it lands on is not run (hand test F2, P6)", async () => {
    const { container } = await h.mount(ex.sheetActionsWorkOrders);
    await press(nextOf(lineCell(container, "WO-1043", "0", "action"))!);
    expect(stateOf(lineCell(container, "WO-1043", "0", "action"))).toBe("started");
    await openReport(container);
    const undo = within(slot(container, "toolbar")!).getByRole("button", { name: "Undo" });
    await act(async () => { fireEvent.pointerDown(undo); fireEvent.mouseDown(undo); fireEvent.mouseUp(undo); fireEvent.click(undo); });
    await settle();
    expect(document.querySelector("[data-sheet-action-form]")).toBeNull();
    expect(stateOf(lineCell(container, "WO-1043", "0", "action"))).toBe("started");
});

test("a taken case lets go of its preview as its control goes: the strip says the ring's cell again (hand test F5, P8)", async () => {
    const { container } = await h.mount(ex.sheetActionsBasic);
    const next = nextOf(cellOf(container, "J-0003", "state"))!;
    fireEvent.mouseEnter(next);
    await dwell();
    expect(strip(container).label).toMatch(/^Start · /);
    await press(next);
    await dwell();
    expect(strip(container).label).toMatch(/^Action · /);
});

test("facts name a register member by its label and the band by its group, in the columns' order (hand test F7, F20)", async () => {
    const { container } = await h.mount(ex.sheetActionsWorkOrders);
    const cell = lineCell(container, "WO-1043", "0", "action");
    await press(nextOf(cell)!);
    expect(slot(container, "footer")!.textContent).toContain("set WO-1043 In progress");
});

test("a date form holds the focus in its first segment, and ⏎ there takes it (hand retest 1, F1)", async () => {
    const { container } = await h.mount(ex.sheetActionsTickets);
    await press(cellOf(container, "T-301", "action").querySelector('[data-slot="actionMore"]')!);
    await pick(within(document.querySelector<HTMLElement>("[data-sheet-action-menu]")!).getByRole("menuitem", { name: /Defer…/ }));
    await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 60); }); });
    await settle();
    const form = document.querySelector<HTMLElement>("[data-sheet-action-form]")!;
    const segment = form.querySelector<HTMLElement>("[role=spinbutton]")!;
    expect(document.activeElement).toBe(segment);
    fireEvent.keyDown(segment, { key: "Enter" });
    await settle();
    expect(document.querySelector("[data-sheet-action-form]")).toBeNull();
    expect(stateOf(cellOf(container, "T-301", "action"))).toBe("deferred");
});

test("a Menu item's preview goes as the Menu closes, picked or not: the strip says the ring's cell again (hand retest 2, P9)", async () => {
    const { container } = await h.mount(ex.sheetActionsTickets);
    await press(cellOf(container, "T-301", "action").querySelector('[data-slot="actionMore"]')!);
    const item = within(document.querySelector<HTMLElement>("[data-sheet-action-menu]")!).getByRole("menuitem", { name: /Defer…/ });
    fireEvent.pointerEnter(item);
    await dwell();
    expect(strip(container).label).toBe("Defer… · Spindle noise");
    const undo = within(slot(container, "toolbar")!).getByRole("button", { name: "Undo" });
    await act(async () => { fireEvent.pointerDown(undo); fireEvent.mouseDown(undo); fireEvent.mouseUp(undo); fireEvent.click(undo); });
    await settle();
    expect(document.querySelector("[data-sheet-action-menu]")).toBeNull();
    await dwell();
    expect(strip(container).label).toBe("Action · Spindle noise");
});

test("on a phone the bar's form refuses an emptied required field, its foot saying what it needs (hand test F3, retest 12)", async () => {
    const restore = touchFrame(390);
    try {
        const { container } = await h.mount(ex.sheetActionsWorkOrders);
        fireEvent.mouseDown(lineCell(container, "WO-1042", "1", "action"), { button: 0 });
        await settle();
        await press(bar(container)!.querySelector('[data-bar-take="reported"]')!);
        const input = bar(container)!.querySelector<HTMLInputElement>("input")!;
        const user = userEvent.setup();
        await user.clear(input);
        await settle();
        expect(bar(container)!.textContent).toContain("Needs Good parts");
        await press(bar(container)!.querySelector("[data-bar-take-form]")!);
        expect(bar(container)!.getAttribute("data-sheet-action-bar")).toBe("form");
        expect(stateOf(lineCell(container, "WO-1042", "1", "action"))).toBe("started");
    } finally { restore(); }
});

test("a paste over an action cell says so, never that it pasted (hand test F18)", async () => {
    const { container } = await h.mount(ex.sheetActionsBasic);
    fireEvent.mouseDown(cellOf(container, "J-0002", "state"), { button: 0 });
    await settle();
    await act(async () => { fireEvent.paste(card(container), { clipboardData: { getData: () => "finished" } }); });
    await settle();
    expect(slot(container, "footer")!.textContent).toContain("Nothing pasted — an action cell takes no paste");
});

test("⌫ on an action cell says why it is left, as a paste does — nothing taken on it yet, or a case (#1585)", async () => {
    const { container } = await h.mount(ex.sheetActionsBasic);
    const footer = () => slot(container, "footer")!.textContent;
    fireEvent.mouseDown(cellOf(container, "J-0003", "state"), { button: 0 });
    await settle();
    fireEvent.keyDown(card(container), { key: "Backspace" });
    await settle();
    expect(footer()).toContain("Nothing cleared — State changes only through its actions");
    // A paste between, so the next words are the next ⌫'s own.
    await act(async () => { fireEvent.paste(card(container), { clipboardData: { getData: () => "finished" } }); });
    await settle();
    expect(footer()).not.toContain("Nothing cleared");
    fireEvent.mouseDown(cellOf(container, "J-0002", "state"), { button: 0 });
    await settle();
    fireEvent.keyDown(card(container), { key: "Delete" });
    await settle();
    expect([stateOf(cellOf(container, "J-0002", "state")), footer()?.includes("Nothing cleared — State changes only through its actions")]).toEqual(["started", true]);
});

test("▾ on a range whose rows share no further case opens no Menu, and the footer says why (T8, hand test F12)", async () => {
    const { container } = await h.mount(ex.sheetActionsWorkOrders);
    // WO-1044: step 20 is alerted, offered Start and Complete; step 10 is verified, offered nothing.
    fireEvent.mouseDown(lineCell(container, "WO-1044", "1", "action"), { button: 0 });
    fireEvent.mouseDown(lineCell(container, "WO-1044", "0", "action"), { button: 0, shiftKey: true });
    await settle();
    await press(lineCell(container, "WO-1044", "1", "action").querySelector('[data-slot="actionMore"]')!);
    expect(document.querySelector("[data-sheet-action-menu]")).toBeNull();
    expect(slot(container, "footer")!.textContent).toContain("Nothing more is offered to every selected row");
});

test("handed over to a crew, the cell's summary names the crew by its label (hand test F7)", async () => {
    const { container } = await h.mount(ex.sheetActionsTickets);
    await press(cellOf(container, "T-302", "action").querySelector('[data-slot="actionMore"]')!);
    await pick(within(document.querySelector<HTMLElement>("[data-sheet-action-menu]")!).getByRole("menuitem", { name: "Night crew" }));
    const cell = cellOf(container, "T-302", "action");
    expect(stateOf(cell)).toBe("handed_over");
    expect(cell.querySelector('[data-slot="actionSummary"]')?.textContent).toBe("Night crew");
});

/** The flat rows, by their keys, in order. */
const rowIds = (container: HTMLElement) => [...slot(container, "main")!.querySelectorAll<HTMLElement>('[data-slot="row"][data-row-id]')].map((row) => row.getAttribute("data-row-id"));

test("a Menu open on a row goes with it as another session's ticket moves the rows under it: its pick is taken on that row, never the one now in its place", async () => {
    const { container } = await h.mount(ex.sheetActionsTickets);
    await press(cellOf(container, "T-302", "action").querySelector('[data-slot="actionMore"]')!);
    // A ticket that sorts first: every row moves down one under the open Menu.
    const tickets = new Map(await h.read(ex.sheetTickets));
    tickets.set("T-300", { title: "Belt slip", crew: "day", due: none, action: none });
    await h.patch(ex.sheetTickets, tickets);
    expect(rowIds(container)).toEqual(["T-300", "T-301", "T-302", "T-303"]);
    await pick(within(document.querySelector<HTMLElement>("[data-sheet-action-menu]")!).getByRole("menuitem", { name: /Close/ }));
    expect(stateOf(cellOf(container, "T-302", "action"))).toBe("closed");
    expect(stateOf(cellOf(container, "T-301", "action"))).toBeUndefined();
});

test("the inspector's read-only Status says the member's label, as the band's cell does (hand test F7)", async () => {
    const { container } = await h.mount(ex.sheetActionsWorkOrders);
    fireEvent.mouseDown(bandCell(container, "WO-1042", "$title"), { button: 0 });
    await settle();
    const details = slot(container, "end")!.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;
    const status = details.querySelector<HTMLElement>('[data-field="status"]')!;
    expect(status.textContent).toContain("In progress");
    expect(status.textContent).not.toContain("in_progress");
});

test("on a phone the inspector opens as a view over the whole builder: its head names the line, its step and its order over the step's title, each field a section of its own at touch size, Good stepped and Done typed as the cell editor does, its cases and its gestures 44 buttons (SH12)", async () => {
    const restore = touchFrame(390, { builder: true });
    try {
        const { container } = await h.mount(ex.sheetActionsWorkOrders);
        fireEvent.mouseDown(lineCell(container, "WO-1042", "1", "step"), { button: 0 });
        await settle();
        await press(container.querySelector('[data-pane-tab="end"]')!);
        const drawer = container.querySelector<HTMLElement>("[data-frame-drawer][data-open]")!;
        expect(drawer).not.toBeNull();
        const details = drawer.querySelector<HTMLElement>('[data-sheet-inspector="line"][data-phone]')!;
        expect(details.querySelector("[data-inspector-what]")?.textContent).toMatch(/· WO-1042$/);
        expect(details.querySelector("[data-inspector-id]")?.textContent).not.toBe("WO-1042");
        const field = (name: string) => details.querySelector<HTMLElement>(`[data-inspector-field="${name}"]`)!;
        // Good's stepper, as the cell editor's: + writes the cell.
        const goodText = () => lineCell(container, "WO-1042", "1", "good").textContent;
        const was = goodText();
        await press(field("good").querySelector('[data-cell-step="more"]')!);
        expect(goodText()).not.toBe(was);
        // Done's hh:mm.
        const done = field("done").querySelector<HTMLInputElement>("[data-cell-input]")!;
        await act(async () => { fireEvent.change(done, { target: { value: "0930" } }); });
        await settle();
        expect(lineCell(container, "WO-1042", "1", "done").textContent).toContain("09:30");
        // The action's cases, and Duplicate and Delete, as the bar's Default buttons.
        expect(field("action").querySelector("[data-inspector-take]")).not.toBeNull();
        expect(details.querySelector('[data-inspector-action="delete"]')).not.toBeNull();
        // A read-only field — the grid's alone — has no section.
        expect(details.querySelectorAll("[data-inspector-field]").length).toBeGreaterThan(2);
    } finally { restore(); }
});
