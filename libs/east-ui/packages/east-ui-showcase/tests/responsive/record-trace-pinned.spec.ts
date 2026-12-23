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

import { expect, test, type Locator, type Page } from "playwright/test";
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
 * 36 of the head's band, once it has pinned — and reads, at five points across the control on the band's middle
 * line, what the page draws topmost: the band's own parts, or what stands over it.
 *
 * @remarks
 * The band goes off the top with what it heads, and pins once an observer has seen it go, a drawn frame or two after
 * the scroll. Two animation frames were not those: under the page's held clock they are timers, which run with no frame
 * drawn, and a busy runner's read found the first field scrolled and the band not yet pinned (23 Dec 2026).
 *
 * @param body - The pane's body, the row's Details drawn in it
 * @returns Each field, in the form's order
 */
async function underBand(body: Locator): Promise<UnderBand[]> {
    const out: UnderBand[] = [];
    const names = await body.locator("[data-inspector-fields] [data-field]").evaluateAll((fields) => fields.map((field) => field.getAttribute("data-field")!));
    for (const [at, name] of names.entries()) {
        const field = body.locator("[data-inspector-fields] [data-field]").nth(at);
        await field.evaluate((el) => {
            const pane = el.closest<HTMLElement>('[role="tabpanel"]')!;
            const control = el.querySelector<HTMLElement>("[data-field-line]") ?? el;
            pane.scrollTop += control.getBoundingClientRect().top - (pane.getBoundingClientRect().top + pane.clientTop) - 4;
        });
        await expect(body.locator("[data-pinned-band]"), `the head pins over ${name}`).toHaveAttribute("data-pinned", "");
        out.push(await field.evaluate((el, name) => {
            const band = el.closest('[role="tabpanel"]')!.querySelector<HTMLElement>("[data-pinned-band]")!;
            const control = el.querySelector<HTMLElement>("[data-field-line]") ?? el;
            const b = band.getBoundingClientRect(), c = control.getBoundingClientRect();
            const y = b.top + b.height / 2;
            const hits = [0.1, 0.3, 0.5, 0.7, 0.9].map((share) => document.elementFromPoint(c.left + c.width * share, y));
            return {
                field: name,
                pinned: band.hasAttribute("data-pinned"),
                under: c.top < b.bottom && c.bottom > b.top,
                over: hits.filter((hit) => hit === null || !band.contains(hit)).map((hit) => hit === null ? "nothing" : hit.outerHTML.slice(0, 96)),
            };
        }, name));
    }
    return out;
}

/**
 * Opens a machine's Details from its title's cell, and scrolls them as a person does: a turn of the wheel over the
 * head's band.
 *
 * @remarks
 * A click on a row's title gives its Details' title field the keyboard, and a form keeps the field that holds it in
 * view while its width changes — a pane sliding open — until the person scrolls. Scrolled by a script alone, the
 * Details were still the form's to move: a width that changed as this spec scrolled them (a scrollbar's coming as
 * the traces laid out) took them back to their start, the head unpinned and the first field out from under it (main,
 * 21 Dec 2026). The wheel is the person's scroll; each field's exact place is then set under it.
 *
 * @param page - The page
 * @param row - The machine's key
 * @returns The pane's body, the machine's Details drawn in it and settled
 */
async function detailsScrolledByHand(page: Page, row: string): Promise<Locator> {
    const entry = await openRecord(page, "recordTrace", "light", 1600, "record-display");
    const pane = entry.locator('[data-frame-slot="end"]');
    await cellOf(entry, row, "name").click();
    // Beside a grid too narrow to pin it, the inspector is a rail until it is opened.
    const expand = pane.getByRole("button", { name: "Expand Inspector", exact: true });
    if (await expand.isVisible()) await expand.click();
    const body = pane.locator('[role="tabpanel"]:not([hidden])');
    await expect(body.locator('[data-record-details="row"]')).toHaveAttribute("data-record-entry", row);
    await settled(page);
    await body.locator("[data-pinned-band]").hover({ position: { x: 2, y: 2 } });
    await page.mouse.wheel(0, 1);
    return body;
}

test("a machine's Details scrolled till each trace lies under the pinned head: the head stands over it, no step and no now-line over the band — and the band is layered over every part the body holds (a hand test, 11 Dec 2026) @desktop", async ({ page }) => {
    const body = await detailsScrolledByHand(page, "M-03");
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

test("a machine's Details scrolled by the wheel, the keyboard still in their title: a width the form takes after it moves them nowhere (a hand probe, 21 Dec 2026) @desktop", async ({ page }) => {
    const body = await detailsScrolledByHand(page, "M-03");
    await page.mouse.wheel(0, 120);
    await expect.poll(() => body.evaluate((el) => el.scrollTop), { message: "the wheel scrolls the Details" }).toBeGreaterThan(60);
    const read = await body.evaluate(async (el) => {
        // A frame the browser has drawn, and told its observers of: the form hears its new width in one, and in no
        // animation frame of a page whose clock is held (`settle.ts`).
        const drawn = () => new Promise<void>((resolve) => {
            const observer = new IntersectionObserver(() => {
                observer.disconnect();
                resolve();
            });
            observer.observe(document.documentElement);
        });
        const form = el.querySelector<HTMLElement>("[data-field-form]")!;
        const title = el.querySelector<HTMLElement>('[data-inspector-fields] [data-field="name"]')!;
        const before = { top: el.scrollTop, width: form.getBoundingClientRect().width, inTitle: title.contains(document.activeElement) };
        // The form at a new width, as a scrollbar's coming or the pane dragged makes it.
        el.style.paddingRight = "6px";
        await drawn();
        await drawn();
        return { before, after: { top: el.scrollTop, width: form.getBoundingClientRect().width, inTitle: title.contains(document.activeElement) } };
    });
    expect(read.before.inTitle, "the keyboard is in the title's field").toBe(true);
    expect(read.before.width - read.after.width, "the form took a new width").toBeGreaterThan(1);
    expect(read.after, "the Details stay where the wheel left them, the keyboard where it was").toMatchObject({ top: read.before.top, inTitle: true });
});
