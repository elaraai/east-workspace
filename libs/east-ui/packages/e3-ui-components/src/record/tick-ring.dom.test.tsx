/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A row's box pressed that ticks its row puts the ring on it, at the ring's column (a hand test, ruled 8 Dec 2026, over
 * the DX proposal's P5): the ring, the row's look and Details name one row. A box that unticks its row, and the header's
 * box, leave the ring where it is. Over the shift preferences on e3 itself (`recordShiftPreferences`: A. Morgan, C. Patel
 * and D. Novak, in that order).
 */

import { expect, test } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import * as ex from "@elaraai/e3-ui/examples/record/record";
import { settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record": ex }, frame: 2000 });

/** A row of the grid, by its key. */
const rowOf = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!;
/** A row's box in the select column: its first box. */
const boxOf = (c: HTMLElement, id: string) => rowOf(c, id).querySelector<HTMLElement>('[role="checkbox"]')!;
/** A row's cell under a column. */
const cellOf = (c: HTMLElement, id: string, key: string) => rowOf(c, id).querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
/** The header's box, which ticks every row shown. */
const allOf = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [data-tick] [role="checkbox"]')!;
/** The grid: what takes the keys. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** The cell that holds the ring; `null` while none does. */
const active = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-record] [data-active]");
/** The row the ring is on, by its key; `undefined` while no ring is placed. */
const ringRow = (c: HTMLElement) => active(c)?.closest('[data-slot="row"]')?.getAttribute("data-row-id") ?? undefined;
/** The rows ticked, by their keys, in the grid's order. */
const ticked = (c: HTMLElement) => [...c.querySelectorAll('[data-record] [data-slot="row"][data-ticked]')].map((row) => row.getAttribute("data-row-id"));
/** Details as the inspector's open tab draws them: a row's, or nothing's. */
const details = (c: HTMLElement) => slot(c, "end")!.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden]) [data-record-details]');
/** The row Details show, by its key; `undefined` while they show no row. */
const inspected = (c: HTMLElement) => details(c)?.getAttribute("data-record-entry") ?? undefined;

/** A press on an element, the primary button, let go there, and what it leads to settled. */
async function press(el: Element) {
    fireEvent.mouseDown(el, { button: 0 });
    fireEvent.mouseUp(el, { button: 0 });
    fireEvent.click(el);
    await settle();
}

test("a box pressed that ticks its row puts the ring on it, at the ring's column, and Details are its row's; one that unticks it, and the header's box, leave the ring where it is (a hand test, ruled 8 Dec 2026)", async () => {
    const { container: c } = await h.mount(ex.recordShiftPreferences, { storageKey: "record-tick-ring" });
    await waitFor(() => expect(details(c)?.getAttribute("data-record-details")).toBe("none"));
    // C. Patel's box, no ring placed yet: ticked, the ring on her row, her Details, and the keyboard on the grid.
    await press(boxOf(c, "P-0415"));
    expect([ticked(c), ringRow(c)]).toEqual([["P-0415"], "P-0415"]);
    await waitFor(() => expect(inspected(c)).toBe("P-0415"));
    expect(document.activeElement).toBe(grid(c));
    // A. Morgan's role pressed: the ring and Details hers, C. Patel still ticked.
    await press(cellOf(c, "P-0401", "role"));
    await waitFor(() => expect(inspected(c)).toBe("P-0401"));
    expect(ticked(c)).toEqual(["P-0415"]);
    // D. Novak's box: the ring to her role — the column it was in — and her Details.
    await press(boxOf(c, "P-0422"));
    expect([ticked(c), active(c)]).toEqual([["P-0415", "P-0422"], cellOf(c, "P-0422", "role")]);
    await waitFor(() => expect(inspected(c)).toBe("P-0422"));
    // ↑: the ring to C. Patel's role, and Details follow it.
    fireEvent.keyDown(grid(c), { key: "ArrowUp" });
    await settle();
    expect(active(c)).toBe(cellOf(c, "P-0415", "role"));
    await waitFor(() => expect(inspected(c)).toBe("P-0415"));
    // D. Novak's box again, unticking her: the ring stays on C. Patel's role, and Details are hers.
    await press(boxOf(c, "P-0422"));
    expect([ticked(c), active(c), inspected(c)]).toEqual([["P-0415"], cellOf(c, "P-0415", "role"), "P-0415"]);
    // The header's box ticks every row shown, and moves no ring.
    await press(allOf(c));
    expect([ticked(c), active(c), inspected(c)]).toEqual([["P-0401", "P-0415", "P-0422"], cellOf(c, "P-0415", "role"), "P-0415"]);
});
