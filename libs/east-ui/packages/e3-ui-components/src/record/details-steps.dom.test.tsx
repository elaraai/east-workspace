/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Record's inspector, from a hand test (8 Dec 2026), over the shift preferences on e3 itself
 * (`recordShiftPreferences`: A. Morgan, C. Patel and D. Novak, in that order). Its head is a band — the eyebrow, its
 * marks and the steps at its end — then the title under it (the designer's Details steps card). The head steps to the
 * row before and after: each step moves the ring a row at its column, as ↑ and ↓ do, the keyboard staying on the step
 * pressed as the next row's Details are drawn — on the first row or the last, on the step that has just gone off; a
 * step with no row that way is off and does nothing; and a box pressed puts the ring on the row it ticks, a step going
 * from there, its tick kept. And the inspector is taken to the frame's whole body by the control beside its collapse,
 * Esc bringing it back. (The band pinning as the pane's body scrolls is the page's layout: the showcase's
 * `record-inspector-whole.spec.ts` measures it, and `PinnedBand`'s own test holds its rule.)
 */

import { expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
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
/** The cell that holds the ring; `null` while none does. */
const active = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-record] [data-active]");
/** Details as the inspector's open tab draws them: a row's, or nothing's. */
const details = (c: HTMLElement) => slot(c, "end")!.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden]) [data-record-details]');
/** The row Details show, by its key; `undefined` while they show no row. */
const inspected = (c: HTMLElement) => details(c)?.getAttribute("data-record-entry") ?? undefined;
/** A step of the head of the Details shown. */
const stepOf = (c: HTMLElement, by: "previous" | "next") => details(c)!.querySelector<HTMLButtonElement>(`[data-inspector-step="${by}"]`)!;

/** A press on an element, the primary button, let go there, and what it leads to settled. */
async function press(el: Element) {
    fireEvent.mouseDown(el, { button: 0 });
    fireEvent.mouseUp(el, { button: 0 });
    fireEvent.click(el);
    await settle();
}

test("the head steps to the row before and after, the ring moved a row at its column and the keyboard kept on the step; a step with no row that way is off; a box pressed puts the ring on its row, and a step goes from there, its tick kept (a hand test, 8 Dec 2026)", async () => {
    const { container: c } = await h.mount(ex.recordShiftPreferences, { storageKey: "record-details-steps" });
    await waitFor(() => expect(details(c)?.getAttribute("data-record-details")).toBe("none"));
    // A. Morgan's role: her Details, the first row — the steps named as the eyebrow names the row, no step before her.
    await press(cellOf(c, "P-0401", "role"));
    await waitFor(() => expect(inspected(c)).toBe("P-0401"));
    expect([stepOf(c, "previous").getAttribute("aria-label"), stepOf(c, "next").getAttribute("aria-label")]).toEqual(["Row before", "Row after"]);
    expect([stepOf(c, "previous").getAttribute("aria-disabled"), stepOf(c, "next").getAttribute("aria-disabled")]).toEqual(["true", null]);
    // Its head: the band — its words, the eyebrow alone while it stands in its place; its marks; the steps at its end —
    // the mark where the band's place ends, then the title.
    const band = details(c)!.querySelector<HTMLElement>("[data-pinned-band]")!;
    const wordsOf = (box: Element) => [...box.children].map((word) => (word.hasAttribute("data-inspector-what") ? "eyebrow" : word.tagName)).join(",");
    expect([...band.children].map((el) => (el.hasAttribute("data-pinned-words") ? `words:${wordsOf(el)}` : el.hasAttribute("data-inspector-marks") ? "marks"
        : el.hasAttribute("data-inspector-steps") ? "steps" : el.tagName))).toEqual(["words:eyebrow", "marks", "steps"]);
    expect([band.querySelector("[data-inspector-what]")!.textContent, band.nextElementSibling!.hasAttribute("data-pinned-band-end"),
        band.nextElementSibling!.nextElementSibling!.hasAttribute("data-inspector-id"), band.nextElementSibling!.nextElementSibling!.textContent])
        .toEqual(["row 1", true, true, "A. Morgan"]);
    // Next: C. Patel's Details, the ring on her role, and the keyboard on the step drawn in her head.
    await press(stepOf(c, "next"));
    await waitFor(() => expect(inspected(c)).toBe("P-0415"));
    expect(active(c)).toBe(cellOf(c, "P-0415", "role"));
    expect(document.activeElement).toBe(stepOf(c, "next"));
    // Next again: D. Novak's, the last — no step after her, the keyboard on the step that has just gone off (off by
    // `aria-disabled`, never `disabled`, which would drop it), and pressed it does nothing.
    await press(stepOf(c, "next"));
    await waitFor(() => expect(inspected(c)).toBe("P-0422"));
    expect([stepOf(c, "previous").getAttribute("aria-disabled"), stepOf(c, "next").getAttribute("aria-disabled")]).toEqual([null, "true"]);
    expect([document.activeElement, stepOf(c, "next").disabled]).toEqual([stepOf(c, "next"), false]);
    await press(stepOf(c, "next"));
    expect([inspected(c), active(c)]).toEqual(["P-0422", cellOf(c, "P-0422", "role")]);
    // Previous twice: back to A. Morgan, the first, the keyboard on Previous, which has just gone off.
    await press(stepOf(c, "previous"));
    await waitFor(() => expect(inspected(c)).toBe("P-0415"));
    await press(stepOf(c, "previous"));
    await waitFor(() => expect(inspected(c)).toBe("P-0401"));
    expect([active(c), document.activeElement]).toEqual([cellOf(c, "P-0401", "role"), stepOf(c, "previous")]);
    // D. Novak's box: the ring on her role, and her Details (ruled 8 Dec 2026). Previous goes from her row — to C.
    // Patel's — her tick kept.
    await press(boxOf(c, "P-0422"));
    await waitFor(() => expect(inspected(c)).toBe("P-0422"));
    expect(active(c)).toBe(cellOf(c, "P-0422", "role"));
    await press(stepOf(c, "previous"));
    await waitFor(() => expect(inspected(c)).toBe("P-0415"));
    expect([active(c), rowOf(c, "P-0422").hasAttribute("data-ticked")]).toEqual([cellOf(c, "P-0415", "role"), true]);
});

test("the inspector is taken to the frame's whole body by the control beside its collapse, and Esc brings it back to its width (a hand test, 8 Dec 2026)", async () => {
    const { container: c } = await h.mount(ex.recordShiftPreferences, { storageKey: "record-details-whole" });
    await press(cellOf(c, "P-0415", "role"));
    await waitFor(() => expect(inspected(c)).toBe("P-0415"));
    const end = slot(c, "end")!;
    expect(end.hasAttribute("data-pane-whole")).toBe(false);
    await press(within(end).getByRole("button", { name: "Expand Inspector to full width" }));
    expect([end.hasAttribute("data-pane-whole"), inspected(c)]).toEqual([true, "P-0415"]);
    // Its column groups' sections, as the grid lays them across it (jsdom lays nothing out: the showcase measures it).
    expect([...details(c)!.querySelectorAll("[data-field-group]")].map((group) => group.getAttribute("data-field-group"))).toEqual(["Shifts", "Weekends", "Other"]);
    fireEvent.keyDown(within(end).getByRole("button", { name: "Restore Inspector width" }), { key: "Escape" });
    await settle();
    expect([end.hasAttribute("data-pane-whole"), inspected(c)]).toEqual([false, "P-0415"]);
});
