/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Table of a board of panels (#2096) over its own records on e3 (`allocationPanels`): its figures from every booking since
 * the resources were counted, and what each edit in a row does to it and to the ledger, through the board's commands and its
 * fit as e3 answers it. What each table draws, and every control of its, is `panel-table.dom.test.tsx`'s.
 */
import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation";
import { act, allocationHarness, settle, slot } from "./harness.test-utils.js";

const h = allocationHarness();
async function press(node: Element) { await act(async () => { fireEvent.click(node); }); await settle(); }
/** The board in the Table layout. */
async function open(): Promise<HTMLElement> {
    const { container } = await h.mount(ex.allocationPanels);
    await press(within(slot(container, "toolbar")).getByRole("radio", { name: "Table" }));
    return container;
}
const table = (c: HTMLElement, of: string) => c.querySelector<HTMLElement>(`[data-allocation-panel-table="${of}"]`);
/** Opens a folded panel, by its rail. */
async function unfold(c: HTMLElement, of: string) { await press(c.querySelector(`[data-allocation-panel-box="${of}"] button`)!); }
const cells = (row: Element) => [...row.children].map(cell => cell.textContent);
const booking = (c: HTMLElement, code: string) => [...c.querySelectorAll<HTMLElement>("[data-allocation-row^='booking:']")].find(row => row.textContent!.includes(code));
const resource = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`[data-allocation-resource="${key}"]`)!;
const status = (row: HTMLElement) => row.querySelector("[data-status]")!.getAttribute("data-status");
const option = (label: string) => [...document.querySelectorAll<HTMLElement>("[data-chooser] [role=option]")].find(o => o.querySelector("span:nth-child(2) > span:first-child")!.textContent === label)!;

describe("the Table over the board's own records", () => {
    test("the day's bookings by band, each with what its resource then has, counted on from the start of the month", async () => {
        const c = await open();
        expect([...table(c, "bays")!.querySelectorAll("[data-allocation-band]")].map(band => band.textContent)).toEqual(["06:00–12:008148 pal · 8 free", "12:00–18:00332 pal · 5 free"]);
        const row = booking(c, "D-4466")!;
        expect([cells(row)[0], cells(row)[1], row.querySelector("[data-allocation-chip=resource]")!.textContent, row.querySelector("[data-allocation-landing]")!.textContent, row.querySelector("[data-allocation-figure]")!.textContent, status(row)])
            .toEqual(["09:30", "Bay 1", "S-A2", "08:00–12:00", "40 of 60 pal", "Committed"]);
    });

    test("an unlink, a booking on a free run and its resource, each from the row: the row, and the ledger, say what they leave", async () => {
        const c = await open();
        await press(within(booking(c, "D-4466")!).getByRole("button", { name: "Unlink D-4466 from S-A2" }));
        const bare = booking(c, "D-4466")!;
        expect([bare.querySelector("[data-allocation-rest]")!.textContent, bare.hasAttribute("data-draft")]).toEqual(["24 pal unallocated", true]);
        // Bay 1 is free from 07:00 to 09:30: the delivery waiting for a bay takes an hour and a half of it.
        await press(within(table(c, "bays")!).getByRole("button", { name: "Choose a delivery for Bay 1 at 07:00, or drag one here" }));
        await press(option("D-4512"));
        const booked = booking(c, "D-4512")!;
        expect([cells(booked)[0], cells(booked)[1], booked.querySelector("[data-allocation-rest]")!.textContent]).toEqual(["07:00", "Bay 1", "18 pal unallocated"]);
        await press(booked.querySelector("[data-allocation-cell-side=resource] button")!);
        // The fit's answer draws by itself as it lands.
        await waitFor(() => expect(option("S-C3").getAttribute("aria-disabled")).toBe("false"), { timeout: 15_000 });
        await press(option("S-C3"));
        // S-C3 had 9 as the day opened, and nothing else that day.
        const placed = booking(c, "D-4512")!;
        expect([placed.querySelector("[data-allocation-figure]")!.textContent, status(placed)]).toEqual(["27 of 60 pal", "Unsaved"]);
        // The panel that holds: S-A2 has the 16 it opened with, and the first run off it takes 18.
        await unfold(c, "shelves");
        expect(cells(resource(c, "S-A2")).slice(1)).toEqual(["2 short at 10:00", "2 runs", "", "−24", "−8", ""]);
        await press(within(resource(c, "S-C3")).getByRole("button", { name: "Open S-C3" }));
        expect([...table(c, "shelves")!.querySelectorAll("[data-allocation-move]")].map(row => cells(row).slice(1, 6))).toEqual([["07:00", "D-4512Bay 1 · 07:00", "+18", "", "27"]]);
    });
});
