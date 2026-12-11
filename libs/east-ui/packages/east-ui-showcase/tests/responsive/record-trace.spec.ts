/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A Record's trace cells (east-workspace#1728), measured in the page: the
 * machines' example (`recordTrace`) at each of its three densities, stepped
 * through its own control, and in a phone's frame at 390 and in a 294px
 * parent. Each trace stands inside its cell between its paddings, its steps a
 * whole number of pixels under the row's edge and as tall as the row fits —
 * Trace's compact 22 in a 36 or 32 row, its condensed 15 in a 28 — clear of
 * the row's rules, the now-line too; each step inside its track, none over the
 * next; and no step's value spills past its step: where one has no room on its
 * step none is drawn. The widest real content is among them: a planner's
 * twelve weeks in a 160px column, last year's 52 in 240px — and in a phone's
 * slot, those 52 in some 40px. A week with no reading (east-workspace#1915,
 * Drill 1's W44 and W51) is an empty step among them: at every density it
 * stands at its own week's place and size, no figure and no fill on it, its
 * edge solid in the strong rule, and the row's other steps where a row with
 * every week's stand.
 *
 * In a machine's Details each trace is a field of the form (east-workspace#1726),
 * and the form scrolls under the head's band, which pins: scrolled till a trace
 * lies under the pinned band, the band stands over it — none of its steps and
 * no now-line over the band (a hand test, 11 Dec 2026) — and the band's layer
 * is over every layer of what the pane's body holds.
 *
 * Run: `pnpm exec playwright test record-trace`.
 */

import { expect, type Locator } from "playwright/test";
import { test } from "./kept-page";
import { sizeBuilder, visitBuilder } from "./builder-page";
import { cellOf, openRecord } from "./record-page";
import { settled } from "./settle";
import { token } from "./tokens";

const ROUTE = "e3/record/record-display/recordTrace";
const ROOT = "[data-builder-frame]";

/**
 * Each density, as its control names it: its rows' height, and its traces' steps' — and how far under the row's top
 * edge they start: the row's room over its rule, less a pixel of padding, the steps centred in it (an odd 15 a pixel
 * higher, as every odd part stands).
 */
const DENSITIES = [
    { name: "COMFORTABLE", row: 36, step: 22, top: 7 },
    { name: "COMPACT", row: 32, step: 22, top: 5 },
    { name: "CONDENSED", row: 28, step: 15, top: 6 },
] as const;

/** One trace as the page draws it, in its cell and its row. */
interface TraceBox {
    /** Its row and its column, for a failure to name. */
    at: string;
    /** Its part's box, and the cell's room between its paddings. */
    part: { left: number; right: number };
    room: { left: number; right: number };
    /** Its row's top edge, and the top of the row's rule. */
    rowTop: number;
    rule: number;
    /**
     * Each step: its box, and its value's — `undefined` for a value not drawn. One with no value (east-workspace#1915)
     * says so, with what it holds, its fill and its edge as the page draws them.
     */
    steps: {
        top: number; bottom: number; left: number; right: number; value: { left: number; right: number; top: number; bottom: number } | undefined;
        empty: { children: number; background: string; image: string; edge: string } | undefined;
    }[];
    /** The now-line's top and bottom, where it has one. */
    now: { top: number; bottom: number } | undefined;
}

/**
 * Every trace the grid draws, measured: each cell's display part, its room, its steps and their values, and the
 * now-line — a value counted drawn while it stands on its step, never while it is wrapped under its step's edge, out
 * of sight, or set not to display.
 *
 * @param entry - The example's entry
 * @returns The traces
 */
function measure(entry: Locator): Promise<TraceBox[]> {
    return entry.locator("[data-record]").evaluate((root) => {
        const box = (el: Element) => el.getBoundingClientRect();
        const out: TraceBox[] = [];
        for (const row of root.querySelectorAll<HTMLElement>('[data-slot="row"]')) {
            const r = box(row);
            const rule = r.bottom - parseFloat(getComputedStyle(row).borderBottomWidth);
            for (const part of row.querySelectorAll<HTMLElement>('[data-slot="display"]')) {
                const cell = part.closest<HTMLElement>('[data-slot="cell"]')!;
                const c = box(cell);
                const s = getComputedStyle(cell);
                const p = box(part);
                const grid = part.querySelector<HTMLElement>('[style*="grid-template-columns"]')!;
                const steps = [...grid.querySelectorAll<HTMLElement>("[data-level], [data-empty]")].map((step) => {
                    const b = box(step);
                    const value = step.firstElementChild as HTMLElement | null;
                    const v = value === null ? undefined : box(value);
                    // Drawn: displayed, and standing on its step rather than wrapped under its edge.
                    const drawn = value !== null && getComputedStyle(value).display !== "none" && v !== undefined && v.top < b.bottom - parseFloat(getComputedStyle(step).borderBottomWidth) - 0.5;
                    const own = getComputedStyle(step);
                    const after = getComputedStyle(step, "::after");
                    return {
                        top: b.top, bottom: b.bottom, left: b.left, right: b.right, value: drawn ? { left: v!.left, right: v!.right, top: v!.top, bottom: v!.bottom } : undefined,
                        empty: step.hasAttribute("data-empty")
                            ? { children: step.children.length, background: own.backgroundColor, image: own.backgroundImage, edge: `${after.borderTopWidth} ${after.borderTopStyle} ${after.borderTopColor}` }
                            : undefined,
                    };
                });
                const nowLine = [...grid.children].find((child) => (child as HTMLElement).style.left !== "");
                const n = nowLine === undefined ? undefined : box(nowLine);
                out.push({
                    at: `${row.getAttribute("data-row-id")}/${cell.getAttribute("data-key")}`,
                    part: { left: p.left, right: p.right },
                    room: { left: c.left + parseFloat(s.paddingLeft), right: c.right - parseFloat(s.paddingRight) },
                    rowTop: r.top, rule,
                    steps,
                    now: n === undefined ? undefined : { top: n.top, bottom: n.bottom },
                });
            }
        }
        return out;
    });
}

/** A length to the 64th of a pixel the page lays out in. */
const px = (n: number) => Math.round(n * 64) / 64;

/**
 * Holds each trace to its cell and its row: inside the cell's paddings, each step the density's height a whole number
 * of pixels under the row's top edge and 2px or more clear of its rule — the now-line inside the row — and each value
 * drawn on its step, or none of the trace's. A step with no value is held as every step is, and to its own look: nothing
 * in it, no fill, its edge solid in the strong rule.
 *
 * @param traces - The traces measured
 * @param step - The steps' height, px
 * @param top - How far under the row's top edge they start, px; `undefined` to hold them to a whole pixel alone
 * @param where - What a failure names
 * @param strong - The strong rule's colour, as the page computes it
 */
function holds(traces: TraceBox[], step: number, top: number | undefined, where: string, strong: string): void {
    expect(traces.length, `traces drawn, ${where}`).toBeGreaterThan(0);
    for (const t of traces) {
        const at = `${t.at}, ${where}`;
        expect(t.part.left >= t.room.left - 0.5 && t.part.right <= t.room.right + 0.5, `${at}: inside its cell's paddings ${JSON.stringify([t.part, t.room])}`).toBe(true);
        for (const s of t.steps) {
            expect(px(s.bottom - s.top), `${at}: a step's height`).toBe(step);
            const under = px(s.top - t.rowTop);
            expect(Number.isInteger(under), `${at}: a step ${under}px under the row's edge, a whole pixel`).toBe(true);
            if (top !== undefined) expect(under, `${at}: a step's place in its row`).toBe(top);
            expect(t.rule - s.bottom >= 2, `${at}: a step ${px(t.rule - s.bottom)}px over the row's rule`).toBe(true);
            expect(s.left >= t.part.left - 0.5 && s.right <= t.part.right + 0.5, `${at}: a step inside its part ${JSON.stringify([{ left: s.left, right: s.right }, t.part])}`).toBe(true);
            if (s.value !== undefined) {
                expect(s.value.left >= s.left - 0.5 && s.value.right <= s.right + 0.5 && s.value.top >= s.top - 0.5 && s.value.bottom <= s.bottom + 0.5,
                    `${at}: a value on its step ${JSON.stringify([s.value, { left: s.left, right: s.right }])}`).toBe(true);
            }
        }
        // Each step clear of the next: however many share the lane, none stands wider than its track.
        t.steps.slice(1).forEach((s, i) => expect(t.steps[i]!.right <= s.left + 0.25, `${at}: step ${i} over step ${i + 1} ${JSON.stringify([t.steps[i]!.right, s.left])}`).toBe(true));
        // Every value of the trace drawn, or none: each stands as wide as the longest. A step with no value has none to draw.
        const valued = t.steps.filter((s) => s.empty === undefined);
        const drawn = valued.filter((s) => s.value !== undefined).length;
        expect(drawn === 0 || drawn === valued.length, `${at}: ${drawn} of ${valued.length} values drawn`).toBe(true);
        for (const s of t.steps) {
            if (s.empty !== undefined) expect(s.empty, `${at}: a step with no value`).toEqual({ children: 0, background: "rgba(0, 0, 0, 0)", image: "none", edge: `1px solid ${strong}` });
        }
        if (t.now !== undefined) expect(t.now.top >= t.rowTop - 0.5 && t.now.bottom <= t.rule + 0.5, `${at}: the now-line inside its row`).toBe(true);
    }
}

test("each trace at each density: inside its cell, its steps as tall as the row fits a whole number of pixels under its edge and clear of its rules, and no value past its step — 12 steps in 160px and 52 in 240px among them @desktop", async ({ page }) => {
    // Wide enough for the example's frame to draw the grid whole, every column at its own width.
    await page.setViewportSize({ width: 2160, height: 1200 });
    const entry = await visitBuilder(page, ROUTE, ROOT, "light");
    await expect(entry.locator('[data-record] [role="grid"]').first()).not.toHaveAttribute("data-phone");
    const strong = await token(page, "border-strong");
    for (const density of DENSITIES) {
        // The segment's own words, as a person presses it: its radio is the hidden input under them.
        await entry.getByText(density.name, { exact: true }).click();
        await expect(entry.getByRole("radio", { name: density.name, exact: true })).toBeChecked();
        await expect(entry.locator('[data-record] [data-slot="row"]').first()).toHaveCSS("height", `${density.row}px`);
        await settled(page);
        const traces = await measure(entry);
        holds(traces, density.step, density.top, density.name.toLowerCase(), strong);
        // The widest real content: last year's 52 weeks in 240px, and the planner's twelve in 160px — no value has room.
        const history = traces.find((t) => t.at === "M-01/history")!;
        expect(history.steps.length).toBe(52);
        expect(history.steps.every((s) => s.value === undefined), `M-01/history's values, ${density.name}`).toBe(true);
        expect(traces.find((t) => t.at === "M-02/weeks")!.steps.length).toBe(12);
        // Drill 1's two weeks with no reading (east-workspace#1915): its twelve steps still, the fourth and the eleventh
        // empty, each step where Lathe 1's, which has every week, stands — so every week after them is under its own.
        const gapped = traces.find((t) => t.at === "M-09/load")!;
        const whole = traces.find((t) => t.at === "M-01/load")!;
        expect(gapped.steps.map((s) => s.empty !== undefined), `M-09/load's empty steps, ${density.name}`)
            .toEqual([false, false, false, true, false, false, false, false, false, false, true, false]);
        expect(gapped.steps.map((s) => [px(s.left), px(s.right)]), `M-09/load's steps' places, ${density.name}`).toEqual(whole.steps.map((s) => [px(s.left), px(s.right)]));
        expect(whole.steps.every((s) => s.empty === undefined)).toBe(true);
    }
});

test("each trace in a phone's frame, at 390 and in a 294px parent: inside its cell, its steps a whole number of pixels under the row's edge and clear of its rules, and no value past its step @mobile", async ({ page }) => {
    const entry = await visitBuilder(page, ROUTE, ROOT, "light");
    await expect(entry.locator('[data-record] [role="grid"]').first()).toHaveAttribute("data-phone", "");
    const strong = await token(page, "border-strong");
    holds(await measure(entry), 22, undefined, "390", strong);
    await sizeBuilder(page, entry, ROOT, 294);
    holds(await measure(entry), 22, undefined, "294", strong);
});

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
