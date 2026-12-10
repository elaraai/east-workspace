/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Variant columns in `<Record>` (`Record.column.variant`, east-workspace#1955)
 * mounted live on e3 (`recordVariant` example):
 * - Renders `Dict` `each: "shifts"` expanded columns (`shifts:mon`, `shifts:tue`,
 *   `shifts:wed`) with split variant cells (`Hrs | 8 h`, `Fixed | ☑`, `Off`,
 *   and `Not set ▾` for absent map keys).
 * - Single-clicking a `boolean` subcell (`shifts:tue` on CR-1) steps the boolean
 *   in place as one undoable gesture without opening an overlay editor.
 * - Renders `overtime` with nested `VariantType` (`OvertimeTier`) inside
 *   `StructType`, opening both the anchored popover and the Record inspector.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import * as ex from "@elaraai/e3-ui/examples/record/record-variant";
import { act, settle, sheetHarness } from "../sheet/frame/harness.test-utils.js";
import { touchFrame } from "../sheet/frame.test-utils.js";
// Register the Record extension renderer.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-variant": ex }, frame: 1600 });

const rowOf = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!;
const cellOf = (c: HTMLElement, id: string, key: string) => rowOf(c, id).querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
const triggerOf = (c: HTMLElement, id: string, key: string) => cellOf(c, id, key).querySelector<HTMLElement>('[data-slot="variantTrigger"]')!;
const valueOf = (c: HTMLElement, id: string, key: string) => cellOf(c, id, key).querySelector<HTMLElement>('[data-slot="variantValue"]');

describe("Record — variant columns with Dict `each` & nested variants (east-workspace#1955)", () => {
    test("renders Dict `each` variant columns and nested VariantType summary", async () => {
        const { container: c } = await h.mount(ex.recordVariant, { storageKey: "record-variant-render" });
        await settle();

        // CR-1: shifts:mon = hours(8), shifts:tue = fixed(true), shifts:wed = off
        expect(triggerOf(c, "CR-1", "shifts:mon").textContent).toContain("Hrs");
        expect(valueOf(c, "CR-1", "shifts:mon")?.textContent).toContain("8");
        expect(triggerOf(c, "CR-1", "shifts:tue").textContent).toContain("Fixed");
        expect(valueOf(c, "CR-1", "shifts:tue")?.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("true");
        expect(triggerOf(c, "CR-1", "shifts:wed").textContent).toContain("Off");
        expect(valueOf(c, "CR-1", "shifts:wed")).toBeNull();

        // CR-2: shifts:wed is absent -> Not set; overtime is tiered struct ("Cap 16.0h")
        expect(triggerOf(c, "CR-2", "shifts:wed").textContent).toContain("Not set");
        expect(triggerOf(c, "CR-2", "overtime").textContent).toContain("Tiered");
        expect(valueOf(c, "CR-2", "overtime")?.textContent).toContain("Cap 16.0h");
    });

    test("single-clicking a boolean subcell inside a Dict variant column toggles it in place", async () => {
        const { container: c } = await h.mount(ex.recordVariant, { storageKey: "record-variant-step" });
        await settle();

        const valEl = valueOf(c, "CR-1", "shifts:tue")!;
        expect(valEl.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("true");

        // Pressing down without releasing inside does not step yet; releasing outside cancels.
        await act(async () => {
            fireEvent.mouseDown(valEl, { button: 0 });
            fireEvent.mouseUp(window, { button: 0, clientX: 9999, clientY: 9999 });
        });
        await settle();
        expect(valueOf(c, "CR-1", "shifts:tue")?.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("true");

        await act(async () => {
            fireEvent.mouseDown(valEl, { button: 0 });
            fireEvent.mouseUp(valEl, { button: 0 });
        });
        await settle();

        expect(valueOf(c, "CR-1", "shifts:tue")?.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("false");
    });

    test("phone frame suppresses inline VariantEditor so only bottom cell editor opens", async () => {
        const restore = touchFrame(390, { builder: true });
        try {
            const { container: c } = await h.mount(ex.recordVariant, { storageKey: "record-variant-phone" });
            await settle();

            await act(async () => {
                fireEvent.mouseDown(triggerOf(c, "CR-1", "shifts:tue"), { button: 0 });
                fireEvent.mouseUp(triggerOf(c, "CR-1", "shifts:tue"), { button: 0 });
            });
            await settle();
            expect(c.querySelector('[data-variant-editor]')).toBeNull();
        } finally {
            restore();
        }
    });

    test("nested VariantType inside StructType opens FieldForm popover with nested select + fields", async () => {
        const { container: c } = await h.mount(ex.recordVariant, { storageKey: "record-variant-nested" });
        await settle();

        await act(async () => {
            fireEvent.mouseDown(valueOf(c, "CR-2", "overtime")!, { button: 0 });
        });
        await settle();

        const dialog = screen.getByRole("dialog");
        expect(dialog).toBeTruthy();
        expect(dialog.textContent).toContain("Max hours");
        expect(dialog.textContent).toContain("Rate tier");

        const applyBtn = dialog.querySelector<HTMLButtonElement>("[data-variant-apply]")!;
        await act(async () => {
            fireEvent.click(applyBtn);
        });
        await settle();
        expect(screen.queryByRole("dialog")).toBeNull();
    });

    test("a form case applied is summed up over the row's draft, in its cell and in the strip", async () => {
        const { container: c } = await h.mount(ex.recordVariant, { storageKey: "record-variant-strip" });
        await settle();

        await act(async () => {
            fireEvent.mouseDown(valueOf(c, "CR-2", "overtime")!, { button: 0 });
        });
        await settle();
        const dialog = screen.getByRole("dialog");
        // Max hours, 16, stepped up to 20 by its keys.
        const cap = dialog.querySelector<HTMLInputElement>('[data-field="cap"] input')!;
        cap.focus();
        for (let i = 0; i < 4; i++) {
            await act(async () => {
                fireEvent.keyDown(cap, { key: "ArrowUp" });
            });
        }
        await act(async () => { fireEvent.keyDown(cap, { key: "Enter" }); });
        await settle();
        expect(cap.value).toBe("20");
        await act(async () => {
            fireEvent.click(dialog.querySelector<HTMLButtonElement>("[data-variant-apply]")!);
        });
        await settle();

        expect(valueOf(c, "CR-2", "overtime")?.textContent).toContain("Cap 20.0h");
        // The ring's cell, the pointer gone: the strip says the draft's summary, never the record's projected one.
        expect(c.querySelector('[data-record-strip] [data-slot="stripText"]')?.textContent).toContain("Cap 20.0h");
    });

    test("opening VariantEditor on a boolean subcell renders the same Record checkbox slot as rest mode", async () => {
        const { container: c } = await h.mount(ex.recordVariant, { storageKey: "record-variant-bool-editor" });
        await settle();

        await act(async () => {
            fireEvent.mouseDown(triggerOf(c, "CR-1", "shifts:tue"), { button: 0 });
        });
        await settle();

        const editor = cellOf(c, "CR-1", "shifts:tue").querySelector<HTMLElement>('[data-slot="editor"]')!;
        expect(editor).toBeTruthy();
        const box = editor.querySelector<HTMLElement>('[data-slot="variantValue"] [data-slot="box"]');
        expect(box).toBeTruthy();
        expect(box?.hasAttribute("data-on")).toBe(true);
    });
});
