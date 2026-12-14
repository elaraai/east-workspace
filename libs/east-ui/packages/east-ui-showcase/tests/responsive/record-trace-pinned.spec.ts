/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A Record's trace as a field of a machine's Details (east-workspace#1726),
 * measured in the page on the machines' example (`recordTrace`): the form
 * scrolls under the head's band, which pins. Scrolled till a trace lies under
 * the pinned band, the band stands over it — none of its steps and no now-line
 * over the band (a hand test, 11 Dec 2026) — and the band's layer is over
 * every layer of what the pane's body holds.
 *
 * The page's clock is held at the example's day (`openRecord`), so the
 * now-line stands in the weeks its traces draw. A held clock is its browser
 * context's, and outlasts the page: this spec keeps Playwright's own `test`,
 * a context made for each test alone, and never the page a file's tests share
 * (`kept-page.ts`), whose context every later spec of its worker opens in.
 *
 * Run: `pnpm exec playwright test record-trace-pinned`.
 */

import { expect, test, type Locator } from "playwright/test";
import { cellOf, openRecord } from "./record-page";
import { settled } from "./settle";

/** What a pane's body shows of one field of the Details, scrolled under the head's band. */
interface UnderBand {
    /** The field. */
    readonly field: string;
    /** Whether the band is pinned, and whether the field's control lies under it. */
    readonly pinned: boolean;
    readonly under: boolean;
    /** What the page draws topmost across the band over the control that is not the band's own: none, where it stands over it. */
    readonly over: readonly string[];
}

/**
 * Scrolls a pane's body till each field of a row's Details in turn has its control 4px under the body's top — inside the
 * 36 of the head's band, which is pinned by then — and reads, at five points across the control on the band's middle
 * line, what the page draws topmost: the band's own parts, or what stands over it.
 *
 * @param body - The pane's body, the row's Details drawn in it
 * @returns Each field, in the form's order
 */
function underBand(body: Locator): Promise<UnderBand[]> {
    return body.evaluate(async (el) => {
        const band = el.querySelector<HTMLElement>("[data-pinned-band]")!;
        // The two frames the page's observer speaks in.
        const frames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const out: UnderBand[] = [];
        for (const field of el.querySelectorAll<HTMLElement>("[data-inspector-fields] [data-field]")) {
            const control = field.querySelector<HTMLElement>("[data-field-line]") ?? field;
            el.scrollTop += control.getBoundingClientRect().top - (el.getBoundingClientRect().top + el.clientTop) - 4;
            await frames();
            const b = band.getBoundingClientRect(), c = control.getBoundingClientRect();
            const y = b.top + b.height / 2;
            const hits = [0.1, 0.3, 0.5, 0.7, 0.9].map((share) => document.elementFromPoint(c.left + c.width * share, y));
            out.push({
                field: field.getAttribute("data-field")!,
                pinned: band.hasAttribute("data-pinned"),
                under: c.top < b.bottom && c.bottom > b.top,
                over: hits.filter((hit) => hit === null || !band.contains(hit)).map((hit) => hit === null ? "nothing" : hit.outerHTML.slice(0, 96)),
            });
        }
        return out;
    });
}

test("a machine's Details scrolled till each trace lies under the pinned head: the head stands over it, no step and no now-line over the band — and the band is layered over every part the body holds (a hand test, 11 Dec 2026) @desktop", async ({ page }) => {
    const entry = await openRecord(page, "recordTrace", "light", 1600, "record-display");
    const pane = entry.locator('[data-frame-slot="end"]');
    await cellOf(entry, "M-03", "name").click();
    // Beside a grid too narrow to pin it, the inspector is a rail until it is opened.
    const expand = pane.getByRole("button", { name: "Expand Inspector", exact: true });
    if (await expand.isVisible()) await expand.click();
    const body = pane.locator('[role="tabpanel"]:not([hidden])');
    await expect(body.locator('[data-record-details="row"]')).toHaveAttribute("data-record-entry", "M-03");
    await settled(page);
    const fields = await underBand(body);
    // Its three traces are fields of the form: Load, the first, scrolls under the band, the band pinned.
    expect(fields.map((f) => f.field).slice(0, 4)).toEqual(["name", "load", "weeks", "history"]);
    expect(fields.find((f) => f.field === "load"), "Load's steps lie under the pinned band").toMatchObject({ pinned: true, under: true });
    // Across every field's control, the band's own parts are what the page draws on the band.
    expect(fields.filter((f) => f.over.length > 0), "what stands over the band").toEqual([]);
    // The band's layer is over every layer of what the body holds, a trace's zone, steps and now-line among them.
    const layers = await body.evaluate((el) => {
        const band = el.querySelector<HTMLElement>("[data-pinned-band]")!;
        const held = [...el.querySelectorAll<HTMLElement>("*")].filter((part) => !band.contains(part))
            .map((part) => getComputedStyle(part)).filter((s) => s.position !== "static" && s.zIndex !== "auto").map((s) => Number(s.zIndex));
        return { band: Number(getComputedStyle(band).zIndex), held: Math.max(...held), n: held.length };
    });
    expect(layers.n, "the body holds layered parts: the traces'").toBeGreaterThan(0);
    expect(layers.band, `the band's layer over the ${layers.held} of what it holds`).toBeGreaterThan(layers.held);
});
