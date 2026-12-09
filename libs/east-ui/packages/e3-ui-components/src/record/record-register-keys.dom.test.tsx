/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Registers keyed by number (east-workspace#1747), over the machines on their
 * lines on e3 itself (`recordMachinesByLine`), each test a workspace of its
 * own: a machine's line, its operator and its shift each show their member's
 * name and keep the member's number. The line's dropdown offers the lines'
 * names in the register's order; a pick, a pasted name and a pasted number each
 * write the line's number, and Save's patch carries the Integer, which the
 * Record mounted again reads back. A copied cell pastes back to the same line.
 * A person picked by name writes their badge number, cleared none; a click
 * steps the shift to the next one's number. A number no line has — the
 * sander's line 4 — shows as East prints it. Where a column's options rule
 * narrows the lines a row is offered — a machine on the night shift, the
 * finishing line alone — ⌘D writes a row no line it is not offered
 * (east-workspace#1915): the row keeps its line, and the status line says so.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { ArrayType, East, IntegerType, OptionType, equalFor, none, printFor, some } from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { editingMessages } from "@elaraai/east-ui-components";
import { Data, Record, Sheet } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/record/record-register-keys";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-register-keys": ex }, frame: 2000 });
const machineEqual = equalFor(ex.Machine);
const printMachine = printFor(ex.Machine);
const Numbers = ArrayType(IntegerType);

/** A machine's cell, by its key and the column's. */
const cell = (c: HTMLElement, id: string, key: string) =>
    c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"] [data-slot="cell"][data-key="${key}"]`)!;
/** What a machine's row shows: its line's words, its operator's and its shift's. */
const shown = (c: HTMLElement, id: string) => [
    cell(c, id, "line").textContent,
    cell(c, id, "operator").querySelector('[data-slot="personLabel"]')?.textContent,
    cell(c, id, "shift").querySelector('[data-slot="chip"]')?.textContent,
];
/** The grid: what takes the keys, the copies and the pastes. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** Whether a machine's row holds a draft. */
const drafted = (c: HTMLElement, id: string) => c.querySelector(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!.hasAttribute("data-draft");
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(slot(c, "toolbar")!).getByRole<HTMLButtonElement>("button", { name });
/** The strip's chips: the choices a cell being edited offers, in order. */
const offered = (c: HTMLElement) => [...c.querySelectorAll('[data-record] [data-slot="strip"] [data-slot="stripChip"]')].map((chip) => chip.textContent);

/** The ring on a machine's cell. */
async function ring(c: HTMLElement, id: string, key: string) {
    fireEvent.mouseDown(cell(c, id, key), { button: 0 });
    await settle();
}

/** A click on a machine's cell's value, let go there, which steps a cycle (east-workspace#1915). */
async function step(c: HTMLElement, id: string, key: string) {
    const value = () => cell(c, id, key).querySelector<HTMLElement>("[data-step-value]")!;
    fireEvent.mouseDown(value(), { button: 0 });
    fireEvent.mouseUp(value(), { button: 0 });
    fireEvent.click(value());
    await settle();
}

/** Text pasted into a machine's cell, the ring on it first. */
async function paste(c: HTMLElement, id: string, key: string, text: string) {
    await ring(c, id, key);
    await act(async () => { fireEvent.paste(grid(c), { clipboardData: { getData: () => text } }); });
    await settle();
}

/** What a copy of a machine's cell puts on the clipboard, the ring on it first. */
async function copy(c: HTMLElement, id: string, key: string): Promise<string | undefined> {
    await ring(c, id, key);
    const set = new Map<string, string>();
    fireEvent.copy(grid(c), { clipboardData: { setData: (k: string, v: string) => set.set(k, v), getData: () => "" } });
    await settle();
    return set.get("text/plain");
}

/** The editor opened on a machine's cell by typing `first`, its buffer then set to `text`. */
async function typeInto(c: HTMLElement, id: string, key: string, first: string, text: string): Promise<HTMLInputElement> {
    await ring(c, id, key);
    fireEvent.keyDown(grid(c), { key: first });
    await settle();
    const input = await waitFor(() => {
        const open = cell(c, id, key).querySelector<HTMLInputElement>('[data-slot="editorInput"]');
        expect(open).not.toBeNull();
        return open!;
    });
    fireEvent.input(input, { target: { value: text } });
    await settle();
    return input;
}

/** Save, and the record as e3 then holds it. */
async function save(c: HTMLElement, id: string) {
    fireEvent.click(history(c, editingMessages.apply()));
    await waitFor(async () => expect(drafted(c, id)).toBe(false));
    return h.read(ex.recordMachines);
}

/** The status line's words. */
const status = (c: HTMLElement) => slot(c, "toolbar")!.querySelector('[data-slot="status"]')?.textContent;

/** A range of one column: the ring on a machine's cell, then a ⇧-press on another's, which grows the range to it. */
async function range(c: HTMLElement, from: string, to: string, key: string) {
    fireEvent.mouseDown(cell(c, from, key), { button: 0 });
    fireEvent.click(cell(c, from, key));
    await settle();
    fireEvent.mouseDown(cell(c, to, key), { button: 0, shiftKey: true });
    fireEvent.click(cell(c, to, key), { shiftKey: true });
    await settle();
}

/** ⌘D on the grid, and what it leads to settled. */
async function fillDown(c: HTMLElement) {
    await act(async () => { fireEvent.keyDown(grid(c), { key: "d", metaKey: true }); });
    await settle();
}

/** The machines, the lines a row is offered narrowed by its shift: a machine on the night shift runs on the finishing line alone. */
const machinesOffered = East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const machines = $.let(Record.bind(ex.recordMachines));
    const lines = $.let(Data.bind(ex.recordLines));
    const shifts = $.let(Data.bind(ex.recordShifts));
    const offerLines = $.const(East.function([Sheet.Types.DraftContext(ex.Machine)], OptionType(ArrayType(IntegerType)), ($, ctx) => {
        const whole = $.const(none, OptionType(ArrayType(IntegerType)));
        const finishing = $.const(some([3n]), OptionType(ArrayType(IntegerType)));
        return ctx.row.shift.match({ value: (_$2, shift) => shift.equal(3n).ifElse(() => finishing, () => whole) }, () => whole);
    }));
    return Record({
        record: machines,
        title: "Machines",
        noun: { singular: "machine", plural: "machines" },
        registers: {
            lines: Record.register.members(lines.read(), { kind: "line", key: (_line, number) => number, label: (line) => line.name }),
            shifts: Record.register.members(shifts.read(), { kind: "shift", key: (_shift, number) => number, label: (shift) => shift.name }),
        },
        columns: {
            name: Record.column.title(ex.Machine, { header: "Machine" }),
            line: Record.column.enum(ex.Machine, "lines", { header: "Line", options: offerLines }),
            shift: Record.column.cycle(ex.Machine, "shifts", { header: "Shift" }),
        },
        edits: { insertRows: false },
        name: "machinesOffered",
    });
})));

describe("registers keyed by number (#1747)", () => {
    test("each cell shows its member's name and keeps its number; no one on an Option is its column's words; a number no line has shows as East prints it", async () => {
        const { container } = await h.mount(ex.recordMachinesByLine, { storageKey: "register-keys-shown" });
        expect([shown(container, "M-10"), shown(container, "M-11"), shown(container, "M-20"), shown(container, "M-30")]).toEqual([
            ["Assembly", "A. Morgan", "Early"],
            ["Assembly", "No one", "Late"],
            ["Packing", "B. Ellis", "Early"],
            ["4", "C. Patel", "Night"],
        ]);
        // A member's key is what a cell holds and copies: the line's number, as East prints it.
        expect([await copy(container, "M-20", "line"), await copy(container, "M-30", "line")]).toEqual(["2", "4"]);
    });

    test("the line's dropdown offers the lines' names in the register's order; a pick writes the line's number, Save's patch carries the Integer, and the Record mounted again reads it back", async () => {
        const first = await h.mount(ex.recordMachinesByLine, { storageKey: "register-keys-pick" });
        const input = await typeInto(first.container, "M-11", "line", "P", "");
        expect(offered(first.container)).toEqual(["Assembly", "Packing", "Finishing"]);
        fireEvent.input(input, { target: { value: "Fin" } });
        await settle();
        fireEvent.keyDown(input, { key: "Enter" });
        await settle();
        expect([shown(first.container, "M-11")[0], drafted(first.container, "M-11")]).toEqual(["Finishing", true]);
        const saved = (await save(first.container, "M-11")).get("M-11")!;
        expect(machineEqual(saved, { name: "Press B", line: 3n, operator: none, shift: 2n }), printMachine(saved)).toBe(true);
        first.unmount();
        const { container } = await h.mount(ex.recordMachinesByLine, { storageKey: "register-keys-pick" });
        expect(shown(container, "M-11")[0]).toBe("Finishing");
    });

    test("a pasted name and a pasted number each pick their line, and a copied cell pastes back to the same line", async () => {
        const { container } = await h.mount(ex.recordMachinesByLine, { storageKey: "register-keys-paste" });
        await paste(container, "M-10", "line", "Finishing");
        await paste(container, "M-11", "line", "2");
        const copied = await copy(container, "M-10", "line");
        expect(copied).toBe("3");
        await paste(container, "M-20", "line", copied!);
        expect([shown(container, "M-10")[0], shown(container, "M-11")[0], shown(container, "M-20")[0]]).toEqual(["Finishing", "Packing", "Finishing"]);
        const saved = await save(container, "M-20");
        const lines = ["M-10", "M-11", "M-20"].map((id) => saved.get(id)!.line);
        expect(equalFor(Numbers)(lines, [3n, 2n, 3n]), printFor(Numbers)(lines)).toBe(true);
    });

    test("a person picked by name writes their badge number, and cleared, none; a click steps the shift to the next one's number", async () => {
        const { container } = await h.mount(ex.recordMachinesByLine, { storageKey: "register-keys-person" });
        await paste(container, "M-11", "operator", "C. Patel");
        await ring(container, "M-10", "operator");
        await act(async () => { fireEvent.keyDown(grid(container), { key: "Backspace" }); });
        await settle();
        await step(container, "M-20", "shift");
        expect([shown(container, "M-10"), shown(container, "M-11"), shown(container, "M-20")]).toEqual([
            ["Assembly", "No one", "Early"],
            ["Assembly", "C. Patel", "Late"],
            ["Packing", "B. Ellis", "Late"],
        ]);
        const saved = await save(container, "M-20");
        for (const [id, machine] of [
            ["M-10", { name: "Press A", line: 1n, operator: none, shift: 1n }],
            ["M-11", { name: "Press B", line: 1n, operator: some(121n), shift: 2n }],
            ["M-20", { name: "Wrapper", line: 2n, operator: some(117n), shift: 2n }],
        ] as const) {
            const held = saved.get(id)!;
            expect(machineEqual(held, machine), `${id}: ${printMachine(held)}`).toBe(true);
        }
    });

    test("⌘D writes a row no line its column's options rule does not offer it — the sander, on nights, is offered the finishing line alone: it keeps its line, the rows offered every line take the one copied, and the status line says which line the row is not offered; a line it is offered, it takes (east-workspace#1915)", async () => {
        const { container: c } = await h.mount({ fn: machinesOffered }, { storageKey: "register-keys-fill-offered" });
        const lines = () => ["M-10", "M-11", "M-20", "M-30"].map((id) => cell(c, id, "line").textContent);
        const drafts = () => ["M-10", "M-11", "M-20", "M-30"].map((id) => drafted(c, id));
        expect(lines()).toEqual(["Assembly", "Assembly", "Packing", "4"]);
        // The wrapper's line into the sander's alone: nothing is written.
        await range(c, "M-20", "M-30", "line");
        await fillDown(c);
        expect([status(c), lines(), drafts()]).toEqual([
            "Nothing filled — Line doesn't offer Packing on that row",
            ["Assembly", "Assembly", "Packing", "4"],
            [false, false, false, false],
        ]);
        // Press B's line into the wrapper's and the sander's: the wrapper, offered every line, takes it.
        await range(c, "M-11", "M-30", "line");
        await fillDown(c);
        expect([status(c), lines(), drafts()]).toEqual([
            "Filled down 2×1 from Press B · 1 skipped — Line doesn't offer Assembly on that row",
            ["Assembly", "Assembly", "Assembly", "4"],
            [false, false, true, false],
        ]);
        // The finishing line, which the sander is offered, it takes.
        await paste(c, "M-20", "line", "Finishing");
        await range(c, "M-20", "M-30", "line");
        await fillDown(c);
        expect([status(c), lines(), drafts()]).toEqual([
            "Filled down 1×1 from Wrapper",
            ["Assembly", "Assembly", "Finishing", "Finishing"],
            [false, false, true, true],
        ]);
        const saved = await save(c, "M-30");
        const held = ["M-10", "M-11", "M-20", "M-30"].map((id) => saved.get(id)!.line);
        expect(equalFor(Numbers)(held, [1n, 1n, 3n, 3n]), printFor(Numbers)(held)).toBe(true);
    });
});
