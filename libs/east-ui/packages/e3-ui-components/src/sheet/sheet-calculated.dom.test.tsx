/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Calculated columns (`Sheet.column.calculated` / `Sheet.calculated`) mounted
 * live on e3 (`sheetCalculated` example):
 * - Resting cell display (`Value unit [calc-icon]`) for standalone calculated
 *   columns and `Sheet.column.variant` calculated subcells.
 * - Desktop Chakra Popover: `initial` seeding, live synchronous re-evaluation,
 *   empty/missing & invalid gating of Apply, Cancel / Escape discarding without
 *   writing, atomic Apply + single-step Undo.
 * - Row draft context (`ctx.row`), `readonly` readouts, static & conditional
 *   `note` blocks, and external reactive/Data.bind closure reads.
 * - Variant `calculated` subcell with nested `Sheet.field.reference` dropdown
 *   (outside-click guard keeps popover open while picking from portalled list).
 * - Mobile (`phoneFrame`): ZERO floating `[data-calculated-popover]`; inline
 *   bottom `SheetCellEditor` renders `[data-calculated-form]` and commits.
 * - Details Inspector: inline expandable `<CalculatedInspectorField />`.
 */

import { describe, expect, test } from "vitest";
import { fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as ex from "@elaraai/e3-ui/examples/sheet/sheet-calculated";
import { act, settle, sheetHarness } from "./frame/harness.test-utils.js";
import { touchFrame } from "./frame.test-utils.js";

const h = sheetHarness({ modules: { "sheet/sheet-calculated": ex }, frame: 1400 });

const rowOf = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-slot="row"][data-row-id="${id}"]`)!;
const cellOf = (c: HTMLElement, id: string, key: string) => rowOf(c, id).querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[role="grid"]')!;

async function setInputValue(input: HTMLInputElement, value: string): Promise<void> {
    const user = userEvent.setup();
    await user.clear(input);
    if (value !== "") {
        await user.paste(value);
    }
    await settle();
}

describe("Sheet — calculated columns (`Sheet.column.calculated`)", () => {
    test("renders resting calculated cells and variant calculated subcell alongside sibling cases", async () => {
        const { container: c } = await h.mount(ex.sheetCalculated, { storageKey: "sheet-calc-render" });
        await settle();

        expect(cellOf(c, "WO-201", "spanMeters").textContent).toContain("2.44");
        expect(cellOf(c, "WO-201", "spanMeters").textContent).toContain("m");
        expect(cellOf(c, "WO-201", "runHours").textContent).toContain("14.5");
        expect(cellOf(c, "WO-201", "runHours").textContent).toContain("h");

        // Variant column with calculated (`FX`), scalar (`USD`), struct (`Tier`), and empty (`None`) cases.
        expect(cellOf(c, "WO-201", "pricing").textContent).toContain("FX");
        expect(cellOf(c, "WO-201", "pricing").textContent).toContain("275.00");
        expect(cellOf(c, "WO-202", "pricing").textContent).toContain("USD");
        expect(cellOf(c, "WO-202", "pricing").textContent).toContain("145");
        expect(cellOf(c, "WO-203", "pricing").textContent).toContain("Tier");
        expect(cellOf(c, "WO-203", "pricing").textContent).toContain("$420.0 (-12.0%)");
        expect(cellOf(c, "WO-204", "pricing").textContent).toContain("None");
    });

    test("single-click selects calculated cell without opening popover; double-click, Enter, and F2 enter edit mode", async () => {
        const { container: c } = await h.mount(ex.sheetCalculated, { storageKey: "sheet-calc-activation" });
        await settle();

        const spanCell = cellOf(c, "WO-201", "spanMeters");
        expect(spanCell.querySelector("[data-calculated-trigger]")).toBeNull();

        // Single-click selects the cell (focus ring / aria-selected) WITHOUT opening the popover.
        await act(async () => {
            fireEvent.mouseDown(spanCell, { button: 0 });
            fireEvent.mouseUp(spanCell, { button: 0 });
        });
        await settle();
        expect(spanCell.getAttribute("aria-selected")).toBe("true");
        expect(document.querySelector("[data-calculated-popover]")).toBeNull();

        // Shift+click on a second calculated cell extends selection range cleanly without opening.
        const runCell = cellOf(c, "WO-202", "runHours");
        await act(async () => {
            fireEvent.mouseDown(runCell, { button: 0, shiftKey: true });
            fireEvent.mouseUp(runCell, { button: 0, shiftKey: true });
        });
        await settle();
        expect(document.querySelector("[data-calculated-popover]")).toBeNull();
        expect(runCell.getAttribute("aria-selected")).toBe("true");

        // Re-select WO-201 spanMeters and open via Enter.
        await act(async () => {
            fireEvent.mouseDown(spanCell, { button: 0 });
            fireEvent.mouseUp(spanCell, { button: 0 });
        });
        await settle();
        await act(async () => {
            fireEvent.keyDown(grid(c), { key: "Enter" });
        });
        await settle();
        expect(document.querySelector("[data-calculated-popover]")).toBeTruthy();

        // Close with Escape, then re-open via F2.
        await act(async () => {
            fireEvent.keyDown(document.querySelector<HTMLElement>('[data-calculated-popover] [data-field="feet"] input')!, { key: "Escape" });
        });
        await settle();
        expect(document.querySelector("[data-calculated-popover]")).toBeNull();

        await act(async () => {
            fireEvent.keyDown(grid(c), { key: "F2" });
        });
        await settle();
        expect(document.querySelector("[data-calculated-popover]")).toBeTruthy();
    });

    test("desktop popover seeds initial inputs, updates live, gates Apply on invalid/empty, applies atomically and undoes in one step", async () => {
        const { container: c } = await h.mount(ex.sheetCalculated, { storageKey: "sheet-calc-convert" });
        await settle();

        // Double-click Cut span on WO-201 (2.44 m -> initial seeds 8 ft 0.1 in).
        const spanCell = cellOf(c, "WO-201", "spanMeters");
        await act(async () => {
            fireEvent.mouseDown(spanCell, { button: 0 });
            fireEvent.mouseUp(spanCell, { button: 0 });
            fireEvent.dblClick(spanCell);
        });
        await settle();

        const popover = document.querySelector<HTMLElement>("[data-calculated-popover]")!;
        expect(popover).toBeTruthy();
        expect(popover.textContent).toContain("Convert imperial specification dimensions");
        expect(popover.textContent).toContain("Metric length");

        const feetInput = popover.querySelector<HTMLInputElement>('[data-field="feet"] input')!;
        const inchesInput = popover.querySelector<HTMLInputElement>('[data-field="inches"] input')!;
        expect(feetInput.value).toBe("8");
        expect(inchesInput.value).toBe("0.1");

        const applyBtn = popover.querySelector<HTMLButtonElement>("[data-calculated-apply]")!;
        expect(applyBtn.disabled).toBe(false);

        // Set 0 ft, 0 in -> formula returns invalid reason, Apply disabled.
        await setInputValue(feetInput, "0");
        await setInputValue(inchesInput, "0");
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.getAttribute("data-state")).toBe("invalid");
        expect(popover.textContent).toContain("Enter a length greater than zero.");
        expect(applyBtn.disabled).toBe(true);

        // Clear Feet completely -> missing inputs disable Apply immediately.
        await setInputValue(feetInput, "");
        expect(applyBtn.disabled).toBe(true);

        // Enter 10 ft, 6 in -> 126 in * 0.0254 = 3.2004 -> rounds to 3.20 m.
        await setInputValue(feetInput, "10");
        await setInputValue(inchesInput, "6");
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.getAttribute("data-state")).toBe("ok");
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("3.20");
        expect(applyBtn.disabled).toBe(false);

        // Apply commits 3.20 m into the cell and closes the popover.
        await act(async () => {
            fireEvent.click(applyBtn);
        });
        await settle();
        expect(document.querySelector("[data-calculated-popover]")).toBeNull();
        expect(cellOf(c, "WO-201", "spanMeters").textContent).toContain("3.20");

        // Single-step Undo restores 2.44 m.
        await act(async () => {
            fireEvent.keyDown(grid(c), { key: "z", metaKey: true });
        });
        await settle();
        expect(cellOf(c, "WO-201", "spanMeters").textContent).toContain("2.44");
    });

    test("Cancel and Escape discard un-applied calculator edits without mutating the cell", async () => {
        const { container: c } = await h.mount(ex.sheetCalculated, { storageKey: "sheet-calc-cancel" });
        await settle();

        const spanCell = cellOf(c, "WO-201", "spanMeters");
        await act(async () => {
            fireEvent.dblClick(spanCell);
        });
        await settle();

        const popover = document.querySelector<HTMLElement>("[data-calculated-popover]")!;
        const feetInput = popover.querySelector<HTMLInputElement>('[data-field="feet"] input')!;
        await setInputValue(feetInput, "15");
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("4.57");

        // Click Cancel -> popover closes and cell stays 2.44 m.
        const cancelBtn = popover.querySelector<HTMLButtonElement>("[data-calculated-cancel]")!;
        await act(async () => {
            fireEvent.click(cancelBtn);
        });
        await settle();
        expect(document.querySelector("[data-calculated-popover]")).toBeNull();
        expect(cellOf(c, "WO-201", "spanMeters").textContent).toContain("2.44");

        // Re-open via double-click, edit, press Escape -> cell still stays 2.44 m.
        await act(async () => {
            fireEvent.dblClick(cellOf(c, "WO-201", "spanMeters"));
        });
        await settle();
        const popover2 = document.querySelector<HTMLElement>("[data-calculated-popover]")!;
        const feet2 = popover2.querySelector<HTMLInputElement>('[data-field="feet"] input')!;
        await setInputValue(feet2, "20");
        await act(async () => {
            fireEvent.keyDown(feet2, { key: "Escape" });
        });
        await settle();
        expect(document.querySelector("[data-calculated-popover]")).toBeNull();
        expect(cellOf(c, "WO-201", "spanMeters").textContent).toContain("2.44");
    });

    test("renders readonly row draft readouts, info/warning notes, and computes live against row draft state", async () => {
        const { container: c } = await h.mount(ex.sheetCalculated, { storageKey: "sheet-calc-row-ctx" });
        await settle();

        // WO-202 has targetQty=640, efficiency=74 (<80% -> warning note shown).
        await act(async () => {
            fireEvent.dblClick(cellOf(c, "WO-202", "runHours"));
        });
        await settle();

        const popover = document.querySelector<HTMLElement>("[data-calculated-popover]")!;
        expect(popover.textContent).toContain("640 units");
        expect(popover.textContent).toContain("74.0%");
        expect(popover.textContent).toContain("Line efficiency is below 80%");

        // Without inputs filled yet, Apply is disabled and preview is in empty state.
        const applyBtn = popover.querySelector<HTMLButtonElement>("[data-calculated-apply]")!;
        expect(applyBtn.disabled).toBe(true);
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.getAttribute("data-state")).toBe("empty");

        // Fill Cycle time = 30 s/unit, Changeover = 45 min:
        // 640 * 30 / 3600 / 0.74 + 45/60 + 0.25 = 7.2072 + 0.75 + 0.25 = 8.207 -> 8.2 h
        await setInputValue(popover.querySelector<HTMLInputElement>('[data-field="cycleSec"] input')!, "30");
        await setInputValue(popover.querySelector<HTMLInputElement>('[data-field="setupMins"] input')!, "45");
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.getAttribute("data-state")).toBe("ok");
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("8.2");

        // Change cycle time to 45 s/unit -> 640 * 45 / 3600 / 0.74 + 1.0 = 11.8 h
        await setInputValue(popover.querySelector<HTMLInputElement>('[data-field="cycleSec"] input')!, "45");
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("11.8");
        await act(async () => {
            fireEvent.click(applyBtn);
        });
        await settle();
        expect(cellOf(c, "WO-202", "runHours").textContent).toContain("11.8");
    });

    test("variant calculated subcell opens popover with reference dropdown without closing on selection and commits cleanly", async () => {
        const { container: c } = await h.mount(ex.sheetCalculated, { storageKey: "sheet-calc-variant" });
        await settle();

        // Click value zone on WO-201 Pricing (`FX | 275.00 $`).
        const valZone = cellOf(c, "WO-201", "pricing").querySelector<HTMLElement>('[data-slot="variantValue"]')!;
        await act(async () => {
            fireEvent.mouseDown(valZone, { button: 0 });
        });
        await settle();

        const popover = document.querySelector<HTMLElement>("[data-calculated-popover]")!;
        expect(popover).toBeTruthy();
        expect(popover.textContent).toContain("Converted USD");
        expect(popover.textContent).toContain("EUR 1.10");

        // Pick EUR from the nested currency reference dropdown -> popover stays open!
        const refTrigger = popover.querySelector<HTMLElement>('[data-field="currency"] button, [data-field="currency"] [role="combobox"]')!;
        expect(refTrigger).toBeTruthy();
        await act(async () => {
            fireEvent.click(refTrigger);
        });
        await settle();

        const eurOpt = document.querySelector<HTMLElement>('[data-scope="select"][data-part="item"][data-value="EUR"]')!;
        expect(eurOpt).toBeTruthy();
        await act(async () => {
            fireEvent.pointerDown(eurOpt);
            fireEvent.mouseDown(eurOpt);
            fireEvent.click(eurOpt);
        });
        await settle();
        expect(document.querySelector("[data-calculated-popover]")).toBeTruthy();

        // Enter Quote amount = 500 -> 500 * 1.10 = 550.00 $.
        const amtInput = popover.querySelector<HTMLInputElement>('[data-field="amount"] input')!;
        await setInputValue(amtInput, "500");
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("550.00");

        // Toggle `includeWireFee` BooleanType checkbox -> 550 * 1.02 = 561.00 $, then uncheck back to 550.00 $.
        const feeCheckbox = popover.querySelector<HTMLInputElement>('[data-field="includeWireFee"] input[type="checkbox"]')!;
        expect(feeCheckbox).toBeTruthy();
        await act(async () => {
            fireEvent.click(feeCheckbox);
        });
        await settle();
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("561.00");
        await act(async () => {
            fireEvent.click(feeCheckbox);
        });
        await settle();
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("550.00");

        await act(async () => {
            fireEvent.click(popover.querySelector<HTMLButtonElement>("[data-calculated-apply]")!);
        });
        await settle();
        expect(cellOf(c, "WO-201", "pricing").textContent).toContain("FX");
        expect(cellOf(c, "WO-201", "pricing").textContent).toContain("550.00");

        // Re-open the variant calculated popover, then click the variant tag trigger:
        // must switch smoothly to the tag listbox without killing VariantEditor.
        const valZone2 = cellOf(c, "WO-201", "pricing").querySelector<HTMLElement>('[data-slot="variantValue"]')!;
        await act(async () => {
            fireEvent.mouseDown(valZone2, { button: 0 });
        });
        await settle();
        expect(document.querySelector("[data-calculated-popover]")).toBeTruthy();

        const tagTrigger = c.querySelector<HTMLElement>('[data-variant-editor] [data-slot="variantTrigger"]')!;
        await act(async () => {
            fireEvent.pointerDown(tagTrigger);
            fireEvent.mouseDown(tagTrigger, { button: 0 });
            fireEvent.click(tagTrigger);
        });
        await settle();
        expect(document.querySelector("[data-calculated-popover]")).toBeNull();
        expect(document.querySelector('[role="listbox"]')).toBeTruthy();
    });

    test("multi-type calculated column automatically renders DateTime, Variant radio group, Integer, Boolean checkbox, and Option<String> text inputs", async () => {
        const { container: c } = await h.mount(ex.sheetCalculated, { storageKey: "sheet-calc-multitype" });
        await settle();

        // Double-click Target ship on WO-201 (2026-06-15).
        await act(async () => {
            fireEvent.dblClick(cellOf(c, "WO-201", "targetShip"));
        });
        await settle();

        const popover = document.querySelector<HTMLElement>("[data-calculated-popover]")!;
        expect(popover).toBeTruthy();
        expect(popover.querySelector('[data-field="startDate"][data-editor="datetime"]')).toBeTruthy();
        expect(popover.querySelector('[data-field="serviceTier"][data-editor="select"]')).toBeTruthy();
        expect(popover.querySelector('[data-field="buildDays"][data-editor="number"]')).toBeTruthy();
        expect(popover.querySelector('[data-field="addInspectionDay"][data-editor="checkbox"]')).toBeTruthy();
        expect(popover.querySelector('[data-field="carrierRef"][data-editor="text"]')).toBeTruthy();

        // Initial seed: 2026-06-15 + 2 build days + 3 standard days = 20 Jun 26.
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("20 Jun 26");

        // Switch radio to Priority (+1d) -> 2026-06-15 + 2 + 1 = 18 Jun 26.
        const priorityRadio = popover.querySelector<HTMLInputElement>('[data-field="serviceTier"] input[type="radio"][value="priority"]')!;
        await act(async () => {
            fireEvent.click(priorityRadio);
        });
        await settle();
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("18 Jun 26");

        // Toggle Add inspection day checkbox (+1d) -> 19 Jun 26.
        const qaCheckbox = popover.querySelector<HTMLInputElement>('[data-field="addInspectionDay"] input[type="checkbox"]')!;
        await act(async () => {
            fireEvent.click(qaCheckbox);
        });
        await settle();
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("19 Jun 26");

        // Fill optional Carrier ref string input -> still valid and applies 19 Jun 26.
        const refInput = popover.querySelector<HTMLInputElement>('[data-field="carrierRef"] input')!;
        await setInputValue(refInput, "DHL-99");

        await act(async () => {
            fireEvent.click(popover.querySelector<HTMLButtonElement>("[data-calculated-apply]")!);
        });
        await settle();
        expect(cellOf(c, "WO-201", "targetShip").textContent).toContain("19 Jun 26");
    });

    test("optional Override input inside the output box overrides calculated/empty/invalid outputs, validates bounds, clears cleanly, and commits atomically", async () => {
        const { container: c } = await h.mount(ex.sheetCalculated, { storageKey: "sheet-calc-override" });
        await settle();

        // 1. FloatType override with min bound (0.01) on `spanMeters`.
        await act(async () => {
            fireEvent.dblClick(cellOf(c, "WO-201", "spanMeters"));
        });
        await settle();

        const popover = document.querySelector<HTMLElement>("[data-calculated-popover]")!;
        const outBox = popover.querySelector<HTMLElement>("[data-calculated-output-box]")!;
        const overrideWrap = popover.querySelector<HTMLElement>("[data-calculated-override]")!;
        const overrideInput = overrideWrap.querySelector<HTMLInputElement>('[data-field="override"] input')!;
        const applyBtn = popover.querySelector<HTMLButtonElement>("[data-calculated-apply]")!;
        expect(outBox).toBeTruthy();
        expect(overrideInput.value).toBe("");

        // Entering a valid override replaces the calculated preview and shows what it overrides.
        await setInputValue(overrideInput, "5.25");
        expect(outBox.getAttribute("data-state")).toBe("ok");
        expect(outBox.hasAttribute("data-overridden")).toBe(true);
        expect(outBox.textContent).toContain("5.25 m");
        expect(outBox.textContent).toContain("Overrides calculated");
        expect(applyBtn.disabled).toBe(false);

        // Out-of-bounds override (0 < min 0.01) disables Apply with an error and ignores Enter.
        await setInputValue(overrideInput, "0");
        expect(outBox.getAttribute("data-state")).toBe("invalid");
        expect(applyBtn.disabled).toBe(true);
        await act(async () => {
            fireEvent.keyDown(overrideInput, { key: "Enter" });
        });
        await settle();
        expect(document.querySelector("[data-calculated-popover]")).toBeTruthy();

        // Clearing override reverts immediately back to the calculated formula output.
        await setInputValue(overrideInput, "");
        expect(outBox.getAttribute("data-state")).toBe("ok");
        expect(outBox.hasAttribute("data-overridden")).toBe(false);
        expect(outBox.textContent).toContain("2.44 m");

        // Make formula inputs invalid (0 ft, 0 in) -> Apply disabled -> enter Override 6.5 -> Enter commits 6.50 m!
        await setInputValue(popover.querySelector<HTMLInputElement>('[data-field="feet"] input')!, "0");
        await setInputValue(popover.querySelector<HTMLInputElement>('[data-field="inches"] input')!, "0");
        expect(applyBtn.disabled).toBe(true);
        await setInputValue(overrideInput, "6.5");
        expect(outBox.getAttribute("data-state")).toBe("ok");
        expect(outBox.textContent).toContain("Manual override");
        expect(applyBtn.disabled).toBe(false);
        await act(async () => {
            fireEvent.keyDown(overrideInput, { key: "Enter" });
        });
        await settle();
        expect(document.querySelector("[data-calculated-popover]")).toBeNull();
        expect(cellOf(c, "WO-201", "spanMeters").textContent).toContain("6.50");

        // 2. Zero-config `override: true` on `runHours` allows overriding even with empty formula inputs.
        await act(async () => {
            fireEvent.dblClick(cellOf(c, "WO-202", "runHours"));
        });
        await settle();
        const runPop = document.querySelector<HTMLElement>("[data-calculated-popover]")!;
        const runApply = runPop.querySelector<HTMLButtonElement>("[data-calculated-apply]")!;
        expect(runApply.disabled).toBe(true);
        const runOverride = runPop.querySelector<HTMLInputElement>('[data-calculated-override] [data-field="override"] input')!;
        await setInputValue(runOverride, "9.5");
        expect(runPop.querySelector<HTMLElement>("[data-calculated-output-box]")?.textContent).toContain("9.5 h");
        expect(runPop.querySelector<HTMLElement>("[data-calculated-output-box]")?.textContent).toContain("Manual override");
        expect(runApply.disabled).toBe(false);
        await act(async () => {
            fireEvent.click(runApply);
        });
        await settle();
        expect(cellOf(c, "WO-202", "runHours").textContent).toContain("9.5");

        // 3. DateTimeType override on `targetShip` uses FieldForm Set / DateTimeInput / Clear controls.
        await act(async () => {
            fireEvent.dblClick(cellOf(c, "WO-201", "targetShip"));
        });
        await settle();
        const datePop = document.querySelector<HTMLElement>("[data-calculated-popover]")!;
        const dateOverrideWrap = datePop.querySelector<HTMLElement>("[data-calculated-override]")!;
        expect(dateOverrideWrap.querySelector('[data-field="override"][data-editor="datetime"]')).toBeTruthy();
        const setBtn = dateOverrideWrap.querySelector<HTMLButtonElement>("[data-field-set]")!;
        await act(async () => {
            fireEvent.click(setBtn);
        });
        await settle();
        expect(datePop.querySelector<HTMLElement>("[data-calculated-output-box]")?.hasAttribute("data-overridden")).toBe(true);
        expect(datePop.querySelector<HTMLElement>("[data-calculated-output-box]")?.textContent).toContain("Overrides calculated");
        const clearBtn = dateOverrideWrap.querySelector<HTMLButtonElement>("[data-field-clear]")!;
        await act(async () => {
            fireEvent.click(clearBtn);
        });
        await settle();
        expect(datePop.querySelector<HTMLElement>("[data-calculated-output-box]")?.hasAttribute("data-overridden")).toBe(false);
        await act(async () => {
            fireEvent.click(datePop.querySelector<HTMLButtonElement>("[data-calculated-cancel]")!);
        });
        await settle();
    });

    test("phone frame never opens a floating calculated popover and instead renders inline in the bottom cell editor", async () => {
        const restore = touchFrame(390, { builder: true });
        try {
            const { container: c } = await h.mount(ex.sheetCalculated, { storageKey: "sheet-calc-phone" });
            await settle();

            const cell = cellOf(c, "WO-201", "spanMeters");
            await act(async () => {
                fireEvent.mouseDown(cell, { button: 0 });
                fireEvent.mouseUp(cell, { button: 0 });
            });
            await settle();

            // Zero floating popovers allowed on mobile!
            expect(document.querySelector("[data-calculated-popover]")).toBeNull();

            // Bottom cell editor mounts the calculated form inline.
            const form = document.querySelector<HTMLElement>("[data-cell-form] [data-calculated-form]")!;
            expect(form).toBeTruthy();
            expect(form.getAttribute("data-place")).toBe("sheet");

            const feetInput = form.querySelector<HTMLInputElement>('[data-field="feet"] input')!;
            await setInputValue(feetInput, "12");
            await act(async () => {
                fireEvent.click(form.querySelector<HTMLButtonElement>("[data-calculated-apply]")!);
            });
            await settle();
            expect(cellOf(c, "WO-201", "spanMeters").textContent).toContain("3.66");
        } finally {
            restore();
        }
    });

    test("Details inspector expands inline calculator field and commits without floating popover", async () => {
        const { container: c } = await h.mount(ex.sheetCalculated, { storageKey: "sheet-calc-inspector" });
        await settle();

        // Select WO-201 row so inspector shows its fields.
        await act(async () => {
            fireEvent.mouseDown(cellOf(c, "WO-201", "code"), { button: 0 });
        });
        await settle();

        const inlineWrap = c.querySelector<HTMLElement>('[data-field="spanMeters"] [data-calculated-inline]')!;
        expect(inlineWrap).toBeTruthy();
        const toggleBtn = inlineWrap.querySelector<HTMLButtonElement>("[data-calculated-toggle]")!;
        await act(async () => {
            fireEvent.click(toggleBtn);
        });
        await settle();

        expect(document.querySelector("[data-calculated-popover]")).toBeNull();
        const form = inlineWrap.querySelector<HTMLElement>("[data-calculated-form]")!;
        expect(form).toBeTruthy();
        expect(form.getAttribute("data-place")).toBe("inline");

        await setInputValue(form.querySelector<HTMLInputElement>('[data-field="feet"] input')!, "9");
        await act(async () => {
            fireEvent.click(form.querySelector<HTMLButtonElement>("[data-calculated-apply]")!);
        });
        await settle();
        // 9 ft 0.1 in (from initial 2.44 m seed) = 108.1 in * 0.0254 = 2.75 m.
        expect(cellOf(c, "WO-201", "spanMeters").textContent).toContain("2.75");
    });
});
