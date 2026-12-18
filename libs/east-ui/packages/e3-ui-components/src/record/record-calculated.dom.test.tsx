/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Calculated columns in `<Record>` (`Record.column.calculated` / `Record.calculated`)
 * mounted live on e3 (`recordCalculated` example):
 * - Standalone `loadLimitKg` calculated cell with popover calculation, apply & undo.
 * - `Dict` `each: "shifts"` expanded calculated columns (`shiftBudgets:day`,
 *   `shiftBudgets:night`) reading live `ratedPowerKw` from the row draft.
 * - `Record.column.variant` containing a `calculated` case (`derived`) beside
 *   scalar (`manual`), struct (`banded`), and empty (`standard`) cases.
 * - Mobile (`phoneFrame`): zero floating `[data-calculated-popover]`, bottom
 *   editor renders inline calculated form.
 */

import { describe, expect, test } from "vitest";
import { fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as ex from "@elaraai/e3-ui/examples/record/record-calculated";
import { act, settle, sheetHarness } from "../sheet/frame/harness.test-utils.js";
import { touchFrame } from "../sheet/frame.test-utils.js";
// Register the Record extension renderer.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-calculated": ex }, frame: 1600 });

const rowOf = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!;
const cellOf = (c: HTMLElement, id: string, key: string) => rowOf(c, id).querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;

async function setInputValue(input: HTMLInputElement, value: string): Promise<void> {
    const user = userEvent.setup();
    await user.clear(input);
    if (value !== "") {
        await user.paste(value);
    }
    await settle();
}

describe("Record — calculated columns (`Record.column.calculated`)", () => {
    test("renders standalone, Dict each, and variant calculated cells", async () => {
        const { container: c } = await h.mount(ex.recordCalculated, { storageKey: "record-calc-render" });
        await settle();

        expect(cellOf(c, "EQ-01", "loadLimitKg").textContent).toContain("907.2");
        expect(cellOf(c, "EQ-01", "loadLimitKg").textContent).toContain("kg");
        expect(cellOf(c, "EQ-01", "shiftBudgets:day").textContent).toContain("288.0");
        expect(cellOf(c, "EQ-01", "shiftBudgets:night").textContent).toContain("216.0");
        expect(cellOf(c, "EQ-01", "calibration").textContent).toContain("Calc");
        expect(cellOf(c, "EQ-01", "calibration").textContent).toContain("1.25");
        expect(cellOf(c, "EQ-03", "calibration").textContent).toContain("Band");
        expect(cellOf(c, "EQ-04", "calibration").textContent).toContain("Std");
    });

    test("single-click selects Record calculated cells without opening; double-click opens standalone & Dict `each` calculators with optional override", async () => {
        const { container: c } = await h.mount(ex.recordCalculated, { storageKey: "record-calc-edit" });
        await settle();

        // Single-click selects loadLimitKg WITHOUT opening a popover.
        const loadCell = cellOf(c, "EQ-01", "loadLimitKg");
        await act(async () => {
            fireEvent.mouseDown(loadCell, { button: 0 });
            fireEvent.mouseUp(loadCell, { button: 0 });
        });
        await settle();
        expect(loadCell.getAttribute("aria-selected")).toBe("true");
        expect(document.querySelector("[data-calculated-popover]")).toBeNull();

        // 1. Double-click standalone loadLimitKg on EQ-01: 5000 lb / 2 = 1134.0 kg.
        await act(async () => {
            fireEvent.dblClick(loadCell);
        });
        await settle();

        const popover = document.querySelector<HTMLElement>("[data-calculated-popover]")!;
        expect(popover).toBeTruthy();
        expect(popover.querySelector("[data-calculated-override]")).toBeTruthy();
        await setInputValue(popover.querySelector<HTMLInputElement>('[data-field="grossLbs"] input')!, "5000");
        await setInputValue(popover.querySelector<HTMLInputElement>('[data-field="safetyFactor"] input')!, "2");
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("1,134.0");

        await act(async () => {
            fireEvent.click(popover.querySelector<HTMLButtonElement>("[data-calculated-apply]")!);
        });
        await settle();
        expect(cellOf(c, "EQ-01", "loadLimitKg").textContent).toContain("1,134.0");

        // 2. Dict `each` shiftBudgets:night on EQ-02 (empty initially, ratedPowerKw=62): single-click selects, double-click opens; override commits directly without filling formula inputs.
        const nightCell = cellOf(c, "EQ-02", "shiftBudgets:night");
        await act(async () => {
            fireEvent.mouseDown(nightCell, { button: 0 });
            fireEvent.mouseUp(nightCell, { button: 0 });
        });
        await settle();
        expect(document.querySelector("[data-calculated-popover]")).toBeNull();

        await act(async () => {
            fireEvent.dblClick(nightCell);
        });
        await settle();

        const pop2 = document.querySelector<HTMLElement>("[data-calculated-popover]")!;
        expect(pop2.textContent).toContain("62.0 kW");
        await setInputValue(pop2.querySelector<HTMLInputElement>('[data-field="hours"] input')!, "6");
        await setInputValue(pop2.querySelector<HTMLInputElement>('[data-field="loadPct"] input')!, "80");
        expect(pop2.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("297.6");

        // Override the calculated 297.6 kWh with 350.0 kWh.
        await setInputValue(pop2.querySelector<HTMLInputElement>('[data-calculated-override] [data-field="override"] input')!, "350");
        expect(pop2.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("350.0");
        expect(pop2.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("Overrides calculated");

        await act(async () => {
            fireEvent.click(pop2.querySelector<HTMLButtonElement>("[data-calculated-apply]")!);
        });
        await settle();
        expect(cellOf(c, "EQ-02", "shiftBudgets:night").textContent).toContain("350.0");
    });

    test("variant derived calculated subcell validates negative output and applies valid offset", async () => {
        const { container: c } = await h.mount(ex.recordCalculated, { storageKey: "record-calc-variant" });
        await settle();

        const valZone = cellOf(c, "EQ-01", "calibration").querySelector<HTMLElement>('[data-slot="variantValue"]')!;
        await act(async () => {
            fireEvent.mouseDown(valZone, { button: 0 });
        });
        await settle();

        const popover = document.querySelector<HTMLElement>("[data-calculated-popover]")!;
        // Calibration derived subcell has no `override` configured -> renders single banner without override box.
        expect(popover.querySelector("[data-calculated-override]")).toBeNull();
        const applyBtn = popover.querySelector<HTMLButtonElement>("[data-calculated-apply]")!;

        // Negative resulting offset -> invalid & disabled Apply.
        await setInputValue(popover.querySelector<HTMLInputElement>('[data-field="measuredMm"] input')!, "0.1");
        await setInputValue(popover.querySelector<HTMLInputElement>('[data-field="tempDeltaC"] input')!, "-20");
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.getAttribute("data-state")).toBe("invalid");
        expect(applyBtn.disabled).toBe(true);

        // Positive offset: 1.50 + (10 * 0.015) = 1.65 mm.
        await setInputValue(popover.querySelector<HTMLInputElement>('[data-field="measuredMm"] input')!, "1.5");
        await setInputValue(popover.querySelector<HTMLInputElement>('[data-field="tempDeltaC"] input')!, "10");
        expect(popover.querySelector<HTMLElement>("[data-calculated-output]")?.textContent).toContain("1.65");
        expect(applyBtn.disabled).toBe(false);

        await act(async () => {
            fireEvent.click(applyBtn);
        });
        await settle();
        expect(cellOf(c, "EQ-01", "calibration").textContent).toContain("1.65");
    });

    test("phone frame suppresses floating calculated popover and edits inside bottom panel", async () => {
        const restore = touchFrame(390, { builder: true });
        try {
            const { container: c } = await h.mount(ex.recordCalculated, { storageKey: "record-calc-phone" });
            await settle();

            const cell = cellOf(c, "EQ-01", "loadLimitKg");
            await act(async () => {
                fireEvent.mouseDown(cell, { button: 0 });
                fireEvent.mouseUp(cell, { button: 0 });
            });
            await settle();

            expect(document.querySelector("[data-calculated-popover]")).toBeNull();
            const form = document.querySelector<HTMLElement>("[data-cell-form] [data-calculated-form]")!;
            expect(form).toBeTruthy();
        } finally {
            restore();
        }
    });
});
