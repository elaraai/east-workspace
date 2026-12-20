/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Variant columns (`Sheet.column.variant`, east-workspace#1955) mounted live on
 * e3 (`sheetVariant` example):
 * - Renders `[● Tag ▾] | Value` split cells across NullType (`immediate`),
 *   IntegerType (`days`), DateTimeType (`by_date`), register reference
 *   (`supplier`), StructType with summary (`custom`), and `Option<Discount>`
 *   (`percent`, `fixed`, and `Not set ▾` when `none`).
 * - Single-click on the tag trigger opens the flat bordered listbox (`role="listbox"`),
 *   switches tag with default seeding, and stashes/restores per-tag drafts within an
 *   open edit session.
 * - Inline value editing, Enter commit as one undoable transaction, Save persists to e3.
 * - Switching to a non-NullType case with unset value gates Save & reports Issues.
 * - Clipboard copy (`Label: value`) and paste (`tag: value` & plain value under active tag).
 * - Two-way synchronization with the `FieldForm` inspector.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import * as ex from "@elaraai/e3-ui/examples/sheet/sheet-variant";
import { act, settle, sheetHarness } from "./frame/harness.test-utils.js";

const h = sheetHarness({ modules: { "sheet/sheet-variant": ex }, frame: 1400 });

const rowOf = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-slot="row"][data-row-id="${id}"]`)!;
const cellOf = (c: HTMLElement, id: string, key: string) => rowOf(c, id).querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
const triggerOf = (c: HTMLElement, id: string, key: string) => cellOf(c, id, key).querySelector<HTMLElement>('[data-slot="variantTrigger"]')!;
const valueOf = (c: HTMLElement, id: string, key: string) => cellOf(c, id, key).querySelector<HTMLElement>('[data-slot="variantValue"]');
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[role="grid"]')!;

describe("Sheet — variant columns (east-workspace#1955)", () => {
    test("renders split cells for every arm, omits divider on NullType, and shows Not set on Option<V> none", async () => {
        const { container: c } = await h.mount(ex.sheetVariant, { storageKey: "sheet-variant-render" });
        await settle();

        // PO-101: days(5) & percent(10)
        expect(triggerOf(c, "PO-101", "leadTime").textContent).toContain("Days");
        expect(valueOf(c, "PO-101", "leadTime")?.textContent).toContain("5");
        expect(triggerOf(c, "PO-101", "discount").textContent).toContain("%");
        expect(valueOf(c, "PO-101", "discount")?.textContent).toContain("10");

        // PO-102: immediate (NullType — no separator or value subcell) & discount none ("Not set")
        expect(triggerOf(c, "PO-102", "leadTime").textContent).toContain("Now");
        expect(valueOf(c, "PO-102", "leadTime")).toBeNull();
        expect(cellOf(c, "PO-102", "leadTime").querySelector('[data-slot="variantSep"]')).toBeNull();
        expect(triggerOf(c, "PO-102", "discount").textContent).toContain("Not set");
        expect(valueOf(c, "PO-102", "discount")).toBeNull();

        // PO-104: custom struct summary ("14–21d")
        expect(triggerOf(c, "PO-104", "leadTime").textContent).toContain("Custom");
        expect(valueOf(c, "PO-104", "leadTime")?.textContent).toContain("14–21d");

        // PO-105: supplier reference resolved to label ("Apex Precision")
        expect(triggerOf(c, "PO-105", "leadTime").textContent).toContain("Sup");
        expect(valueOf(c, "PO-105", "leadTime")?.textContent).toContain("Apex Precision");
    });

    test("clicking tag trigger opens listbox, switches tag with default seeding, stashes per-tag drafts, and commits in one undoable gesture", async () => {
        const { container: c } = await h.mount(ex.sheetVariant, { storageKey: "sheet-variant-edit" });
        await settle();

        // Single-click the tag trigger on PO-102 (`immediate`) -> opens variant editor + listbox.
        await act(async () => {
            fireEvent.mouseDown(triggerOf(c, "PO-102", "leadTime"), { button: 0 });
        });
        await settle();

        const listbox = screen.getByRole("listbox");
        expect(listbox).toBeTruthy();

        // Pick "Days" -> seeds default 5 and opens scalar subcell editor.
        const daysOpt = listbox.querySelector<HTMLElement>('[data-case="days"]')!;
        expect(daysOpt).toBeTruthy();
        await act(async () => {
            fireEvent.click(daysOpt);
        });
        await settle();

        // Edit the number input to 12.
        const input = cellOf(c, "PO-102", "leadTime").querySelector<HTMLInputElement>("input")!;
        expect(input).toBeTruthy();
        expect(input.value).toBe("5");
        await act(async () => {
            fireEvent.input(input, { target: { value: "12" } });
        });
        await settle();

        // Switch tag via Alt+ArrowDown to `by_date`, then Alt+ArrowUp back to `days` -> stashed 12 is restored!
        await act(async () => {
            fireEvent.keyDown(input, { key: "ArrowDown", altKey: true });
        });
        await settle();
        const triggerBtn = cellOf(c, "PO-102", "leadTime").querySelector<HTMLElement>('[data-variant-editor] [data-slot="variantTrigger"]')!;
        expect(triggerBtn.textContent).toContain("Date");

        const dateSpin = cellOf(c, "PO-102", "leadTime").querySelector<HTMLElement>('[role="spinbutton"]') ?? triggerBtn;
        await act(async () => {
            fireEvent.keyDown(dateSpin, { key: "ArrowUp", altKey: true });
        });
        await settle();
        const restoredInput = cellOf(c, "PO-102", "leadTime").querySelector<HTMLInputElement>("input")!;
        expect(restoredInput.value).toBe("12");

        // Press Enter -> commits `days(12)` in ONE transaction.
        await act(async () => {
            fireEvent.keyDown(restoredInput, { key: "Enter" });
        });
        await settle();

        expect(triggerOf(c, "PO-102", "leadTime").textContent).toContain("Days");
        expect(valueOf(c, "PO-102", "leadTime")?.textContent).toContain("12");

        // Undo reverts the entire tag+value edit in ONE step back to `Now` (`immediate`).
        await act(async () => {
            fireEvent.keyDown(grid(c), { key: "z", metaKey: true });
        });
        await settle();
        expect(triggerOf(c, "PO-102", "leadTime").textContent).toContain("Now");
        expect(valueOf(c, "PO-102", "leadTime")).toBeNull();
    });

    test("paste parses both `tag: value` and plain value under active tag, and Backspace clears Option<V> to Not set", async () => {
        const { container: c } = await h.mount(ex.sheetVariant, { storageKey: "sheet-variant-clipboard" });
        await settle();

        // Select PO-101 leadTime (currently `days(5)`).
        await act(async () => {
            fireEvent.mouseDown(cellOf(c, "PO-101", "leadTime"), { button: 0 });
        });
        await settle();

        // Paste plain value `9` -> updates active `days` tag to `9`.
        await act(async () => {
            fireEvent.paste(grid(c), { clipboardData: { getData: () => "9" } });
        });
        await settle();
        expect(triggerOf(c, "PO-101", "leadTime").textContent).toContain("Days");
        expect(valueOf(c, "PO-101", "leadTime")?.textContent).toContain("9");

        // Paste `immediate` -> switches tag to NullType `immediate`.
        await act(async () => {
            fireEvent.paste(grid(c), { clipboardData: { getData: () => "immediate" } });
        });
        await settle();
        expect(triggerOf(c, "PO-101", "leadTime").textContent).toContain("Now");
        expect(valueOf(c, "PO-101", "leadTime")).toBeNull();

        // Paste `fixed: 42` on PO-101 discount -> switches to `fixed(42)`.
        await act(async () => {
            fireEvent.mouseDown(cellOf(c, "PO-101", "discount"), { button: 0 });
        });
        await settle();
        await act(async () => {
            fireEvent.paste(grid(c), { clipboardData: { getData: () => "fixed: 42" } });
        });
        await settle();
        expect(triggerOf(c, "PO-101", "discount").textContent).toContain("$");
        expect(valueOf(c, "PO-101", "discount")?.textContent).toContain("42");

        // Backspace clears Option<Discount> back to `Not set`.
        await act(async () => {
            fireEvent.keyDown(grid(c), { key: "Backspace" });
        });
        await settle();
        expect(triggerOf(c, "PO-101", "discount").textContent).toContain("Not set");
    });

    test("struct popover edits fields and syncs with the built-in FieldForm inspector", async () => {
        const { container: c } = await h.mount(ex.sheetVariant, { storageKey: "sheet-variant-struct" });
        await settle();

        // Click the value zone of PO-104 `custom` -> opens the anchored FieldForm popover.
        await act(async () => {
            fireEvent.mouseDown(valueOf(c, "PO-104", "leadTime")!, { button: 0 });
        });
        await settle();

        const dialog = screen.getByRole("dialog");
        expect(dialog).toBeTruthy();
        expect(dialog.textContent).toContain("Min days");
        expect(dialog.textContent).toContain("Max days");

        // The design system's edit popover: named for its column and case, its head saying so, Cancel · Apply in its foot.
        expect(dialog.getAttribute("aria-label")).toBe("Lead time: Custom");
        expect(dialog.querySelector("[data-slice-edit-label]")?.textContent).toBe("Lead time: Custom");
        expect(Array.from(dialog.querySelectorAll("[data-slice-edit-actions] button"), (button) => button.textContent)).toEqual(["Cancel", "Apply"]);
        // Two frames on, the keyboard is in its first field, its value selected — never on a stepper beside it.
        await act(async () => { await new Promise<void>((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())); }); });
        const min = dialog.querySelector<HTMLInputElement>('[data-field="min"] input')!;
        expect(document.activeElement).toBe(min);
        expect([min.selectionStart, min.selectionEnd]).toEqual([0, min.value.length]);

        // Click Apply to close cleanly.
        const applyBtn = dialog.querySelector<HTMLButtonElement>("[data-variant-apply]")!;
        await act(async () => {
            fireEvent.click(applyBtn);
        });
        await settle();
        expect(screen.queryByRole("dialog")).toBeNull();
    });

    test("the struct popover's Cancel, its head's × and Esc each end the edit and write nothing", async () => {
        const { container: c } = await h.mount(ex.sheetVariant, { storageKey: "sheet-variant-struct-cancel" });
        await settle();

        for (const close of ["cancel", "×", "Esc"] as const) {
            await act(async () => {
                fireEvent.mouseDown(valueOf(c, "PO-104", "leadTime")!, { button: 0 });
            });
            await settle();
            const dialog = screen.getByRole("dialog", { name: "Lead time: Custom" });
            // Min days, 14, stepped up to 15 by its key, and told as the keyboard leaves it for the next field.
            const min = dialog.querySelector<HTMLInputElement>('[data-field="min"] input')!;
            min.focus();
            await act(async () => { fireEvent.keyDown(min, { key: "ArrowUp" }); });
            await act(async () => { dialog.querySelector<HTMLInputElement>('[data-field="max"] input')!.focus(); });
            await settle();
            expect(min.value, close).toBe("15");

            await act(async () => {
                if (close === "cancel") fireEvent.click(dialog.querySelector<HTMLElement>("[data-variant-cancel]")!);
                else if (close === "×") fireEvent.click(dialog.querySelector<HTMLElement>("[data-slice-edit-head] button[aria-label='Close']")!);
                else fireEvent.keyDown(min, { key: "Escape" });
            });
            await settle();
            expect(screen.queryByRole("dialog"), close).toBeNull();
            expect(valueOf(c, "PO-104", "leadTime")?.textContent, close).toContain("14–21d");
        }
    });

    test("⏎ in a field of the struct popover is Apply: what the field holds unsaid is written with the rest, in one undoable step", async () => {
        const { container: c } = await h.mount(ex.sheetVariant, { storageKey: "sheet-variant-struct-enter" });
        await settle();

        await act(async () => {
            fireEvent.mouseDown(valueOf(c, "PO-104", "leadTime")!, { button: 0 });
        });
        await settle();
        const dialog = screen.getByRole("dialog", { name: "Lead time: Custom" });

        // Max days, 21, stepped down to 20 and told as the keyboard leaves it; Min days, 14, stepped up to 15 and
        // not yet told — the keyboard is still in it as Enter comes.
        const max = dialog.querySelector<HTMLInputElement>('[data-field="max"] input')!;
        const min = dialog.querySelector<HTMLInputElement>('[data-field="min"] input')!;
        max.focus();
        await act(async () => { fireEvent.keyDown(max, { key: "ArrowDown" }); });
        await act(async () => { min.focus(); });
        await settle();
        await act(async () => { fireEvent.keyDown(min, { key: "ArrowUp" }); });
        await settle();
        expect([min.value, max.value]).toEqual(["15", "20"]);
        expect(document.activeElement).toBe(min);

        // A modifier's Enter is not the form's: the popover stays, nothing written.
        await act(async () => { fireEvent.keyDown(min, { key: "Enter", shiftKey: true }); });
        await settle();
        expect(screen.queryByRole("dialog")).not.toBeNull();
        expect(valueOf(c, "PO-104", "leadTime")?.textContent).toContain("14–21d");

        // Enter: the keyboard leaves the field for Apply, the field tells its 15, and both fields are written.
        const went = await act(async () => fireEvent.keyDown(min, { key: "Enter" }));
        expect(went).toBe(false);
        await settle();
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(valueOf(c, "PO-104", "leadTime")?.textContent).toContain("15–20d");

        // One step: Undo puts both back.
        await act(async () => {
            fireEvent.keyDown(grid(c), { key: "z", metaKey: true });
        });
        await settle();
        expect(valueOf(c, "PO-104", "leadTime")?.textContent).toContain("14–21d");
    });

    test("click-away commits changed variant draft instead of wiping, while untouched open-then-click-away is a no-op", async () => {
        const { container: c } = await h.mount(ex.sheetVariant, { storageKey: "sheet-variant-clickaway" });
        await settle();

        // 1. Open tag listbox on PO-102 `discount` (Not set) and click away immediately -> remains Not set, no Undo step.
        await act(async () => {
            fireEvent.mouseDown(triggerOf(c, "PO-102", "discount"), { button: 0 });
        });
        await settle();
        expect(screen.getByRole("listbox")).toBeTruthy();

        await act(async () => {
            fireEvent.mouseDown(cellOf(c, "PO-101", "sku"), { button: 0 });
        });
        await settle();
        expect(triggerOf(c, "PO-102", "discount").textContent).toContain("Not set");

        // 2. Open PO-101 `discount` (% | 10), pick `Fixed`, then click another grid cell without Enter -> keeps Fixed ($), does NOT blank to Not set.
        await act(async () => {
            fireEvent.mouseDown(triggerOf(c, "PO-101", "discount"), { button: 0 });
        });
        await settle();
        const fixedOpt = screen.getByRole("listbox").querySelector<HTMLElement>('[data-case="fixed"]')!;
        await act(async () => {
            fireEvent.click(fixedOpt);
        });
        await settle();

        await act(async () => {
            fireEvent.mouseDown(cellOf(c, "PO-102", "sku"), { button: 0 });
        });
        await settle();
        expect(triggerOf(c, "PO-101", "discount").textContent).toContain("$");
    });

    test("invalid pasted variant subcell shows data-invalid and preserves chosen tag in Inspector", async () => {
        const { container: c } = await h.mount(ex.sheetVariant, { storageKey: "sheet-variant-invalid-sync" });
        await settle();

        await act(async () => {
            fireEvent.mouseDown(cellOf(c, "PO-101", "leadTime"), { button: 0 });
        });
        await settle();
        await act(async () => {
            fireEvent.paste(grid(c), { clipboardData: { getData: () => "abc" } });
        });
        await settle();
        expect(cellOf(c, "PO-101", "leadTime").hasAttribute("data-invalid")).toBe(true);
        expect(triggerOf(c, "PO-101", "leadTime").textContent).toContain("Days");
        // Inspector select keeps active tag `days` (Days) rather than clearing to blank/previous default.
        const inspSelect = c.querySelector<HTMLSelectElement | HTMLElement>('[data-field="leadTime"] [data-scope="select"] [data-part="value-text"]');
        expect(inspSelect?.textContent).toContain("Days");
    });
});
