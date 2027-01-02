/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * What remembering the rows as they are drawn (`drawn-drafts.ts`,
 * east-workspace#2172) costs a Sheet's gestures: nothing where it lists no
 * colourings, which calls none of it; and where it lists some, no second work
 * of the app's or the sheet's — each write decoded once, and `newRow` asked
 * once, over a row drafted already as over one just read.
 */

import { beforeEach, expect, test, vi } from "vitest";
import { act as actHook, fireEvent, renderHook, waitFor, within } from "@testing-library/react";
import { ArrayType, East, IntegerType, StringType, StructType, some, variant } from "@elaraai/east";
import { State } from "@elaraai/east-ui/internal";
import { StateImpl, UIStore, editingMessages } from "@elaraai/east-ui-components";
import { initializeStore } from "@elaraai/east-ui-components/internal";
import { Sheet } from "@elaraai/e3-ui/internal";
import { colorJobs, colorSheet } from "./color.test-utils.js";
import * as remembering from "./drawn-drafts.js";
import { act, settle, sheetHarness, slot } from "./frame/harness.test-utils.js";
import { useSheetEditing } from "./use-editing.js";
import type { SheetEditValue, SheetRowValue } from "./values.js";

/** Every function that remembers, counted. */
vi.mock("./drawn-drafts.js", async (original) => Object.fromEntries(Object.entries(await original<object>()).map(([name, made]) => [name, vi.fn(made as () => unknown)])));
const calls = () => Object.values(remembering).reduce((n, one) => n + vi.mocked(one).mock.calls.length, 0);
beforeEach(() => { vi.clearAllMocks(); });

const h = sheetHarness({ modules: { "sheet/color": { colorJobs } }, frame: 2000 });

test.each([["lists none", false], ["lists some", true]] as const)("a Sheet that %s: typed in, typed in again, undone, redone and saved", async (_which, listed) => {
    const { container: c } = await h.mount(colorSheet({ listed }), { storageKey: `drawn-rows-${listed}` });
    await settle();
    const hours = () => c.querySelector<HTMLElement>('[data-slot="row"][data-row-id="J-2"] [data-slot="cell"][data-key="hours"]')!;
    const press = async (name: string) => {
        await act(async () => { fireEvent.click(within(slot(c, "toolbar")!).getByRole("button", { name })); });
        await settle();
    };
    for (const text of ["5", "soon", "6"]) {
        await act(async () => { fireEvent.doubleClick(hours()); });
        const input = await waitFor(() => {
            const found = c.querySelector<HTMLInputElement>('[data-slot="editorInput"]');
            expect(found).not.toBeNull();
            return found!;
        });
        fireEvent.input(input, { target: { value: text } });
        await settle();
        fireEvent.keyDown(input, { key: "Enter" });
        await settle();
    }
    expect(hours().textContent).toBe("6.0");
    await press(editingMessages.undo());
    expect(hours().hasAttribute("data-invalid")).toBe(true);
    await press(editingMessages.redo());
    await press(editingMessages.apply());
    await waitFor(async () => expect((await h.read(colorJobs)).get("J-2")!.hours).toEqual(some(6)), { timeout: 8_000 });
    if (listed) expect(calls()).toBeGreaterThan(0);
    else expect(calls()).toBe(0);
});

const Step = StructType({ crew: StringType, hours: IntegerType });
const Batch = StructType({ id: StringType, name: StringType, steps: ArrayType(Step) });
const batches = East.function([], Sheet.Types.Root, ($) => {
    const data = $.const(State.bind([ArrayType(Batch)], "drawn-rows", [{ id: "B-1", name: "Benches", steps: [{ crew: "Red", hours: 1n }, { crew: "Blue", hours: 2n }] }]));
    return Sheet.Root(data, { crew: Sheet.column.text(Step), hours: Sheet.column.integer(Step) }, {
        id: "id", onUpdate: data.write, group: Sheet.group(Batch, "steps", { title: "name" }),
        newRow: East.function([Sheet.Types.NewRow], Sheet.Types.Patch(Step), () => Sheet.patch(Step, { crew: "Green", hours: 0n })),
    });
});

test.each([["none", false], ["some", true]] as const)("with %s listed, each write to a batch is decoded once, and its new step asked for once, drafted already or not", (_which, colored) => {
    initializeStore(new UIStore());
    const root = batches.toIR().compile(StateImpl)();
    if (root.rows.type !== "inline" || root.editing.newRow.type !== "some") throw new Error("Expected a sheet's own rows, and its new row");
    const rows = root.rows.value;
    const decode = vi.fn(root.editing.decode), newRow = vi.fn(root.editing.newRow.value);
    const editing = { ...root.editing, decode, newRow: some(newRow) };
    const at = rows.map((_row, i) => i);
    const hook = renderHook(() => useSheetEditing(editing, undefined, rows, at, `drawn-rows-${colored}`, undefined, undefined, false, false, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, false, colored));
    let batch: SheetRowValue = rows[0]!;
    /** One gesture that writes a cell of each step, a write at a time: how often a write was decoded, and a new step asked for. */
    const fill = (hours: bigint) => {
        const events = batch.lines.map((_line, i): SheetEditValue => {
            batch = { ...batch, lines: batch.lines.map((line, j) => (i === j ? { ...line, cells: new Map([...line.cells, ["hours", variant("Integer", hours)]]) } : line)) };
            return variant("commit", { rowId: batch.id, offset: 0n, key: "hours", row: batch, source: variant("pasted", null) });
        });
        return laid(events);
    };
    const laid = (events: readonly SheetEditValue[]) => {
        decode.mockClear();
        newRow.mockClear();
        actHook(() => { expect(hook.result.current.record(events)).toBe(true); });
        return [decode.mock.calls.length, newRow.mock.calls.length];
    };
    const add = (key: string) => {
        batch = { ...batch, lines: [...batch.lines, { key, cells: new Map(), subRows: [] }] };
        return laid([variant("commit", { rowId: batch.id, offset: 0n, key: "hours", row: batch, source: variant("typed", null) })]);
    };
    expect([fill(5n), fill(6n), fill(7n)]).toEqual([[2, 0], [2, 0], [2, 0]]);
    expect([add("new-1"), add("new-2")]).toEqual([[1, 1], [1, 1]]);
    expect(hook.result.current.session.entries.get("B-1")!.wire!.lines).toHaveLength(4);
});
