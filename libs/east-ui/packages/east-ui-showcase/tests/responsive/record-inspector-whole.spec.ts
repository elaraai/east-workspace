/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The Record's inspector taken to the frame's whole body (a hand test, 8 Dec 2026), measured in the page over the
 * vehicle register (`recordVehicleRegister`): nine plain columns, six column groups of different sizes — one
 * unlabelled — and a variant no column shows, whose case's fields draw under its choice. The control beside the pane's
 * collapse lays the pane across the frame's body from the Columns pane's edge, over the grid, which takes nothing while
 * it does; the Columns pane stays live beside it, open or on its rail, the pane following its edge — in a frame too
 * narrow for both panes beside the grid too, which keeps no room under the pane and, seen by no one, says of no held
 * column that it waits for a wider frame; stepped back there with the Columns
 * pane open, the pane floats at its width over the grid, open. While the pane
 * moves its body is under the cold load's bars, then shows. Its form lies on a grid of as many fields to a row as its
 * width holds, each at least 280 wide and 32 apart: a plain field a cell, a line field's label over its choices, a
 * section a band across the grid under a rule with its fields on the same columns, the case's fields a band under its
 * choice, and the facts on the same columns — every field inside the form, none over another, nothing scrolled
 * sideways — at two widths of the frame, three columns and four. Esc brings it back to its 320, one field under
 * another. Its head (the designer's Details steps card, 8 Dec 2026) is a band — the eyebrow, and the steps at its end —
 * then the title, 73 tall in all; the steps go to the row after and before, the ring going with them. The band pins at
 * the top of the pane's body as a compact bar while it has scrolled out — the title after the eyebrow, the steps where
 * they stood — over the form, moving nothing, and stands in its place again as soon as any of it is in view; a step
 * from it keeps the body where it stood and the keyboard on the step; a Tab onto it scrolls nothing; a field the
 * keyboard reaches stops clear of it; and at full width it spans the pane. The page's clock is held, as the Record's
 * specs hold it.
 */

import { expect, test, type Locator } from "playwright/test";
import { sizeBuilder } from "./builder-page";
import { RECORD_ROOT, cellOf, openRecord, recordTheme } from "./record-page";

test.use({ timezoneId: "UTC" });

/** The least a field's column is, and the room between two, px: the shared grid's (`pane-whole.ts`). */
const COLUMN_MIN = 280;
const COLUMN_GAP = 32;

/** How the open Details lay their form out, as the page draws it. */
interface Laid {
    /** The form root's `display`. */
    display: string;
    /** How many columns its grid has, and how many its width holds by the shared grid's rule. */
    columns: number;
    holds: number;
    /** Each column's left edge, px, to the half pixel. */
    tracks: number[];
    /** The fields' left edges that stand on no column of the form's. */
    astray: string[];
    /** Each section's band: whether it spans the form's width, and whether its own grid has the form's columns, each as wide to the half pixel. */
    bands: { group: string; spans: boolean; same: boolean }[];
    /** Each section's rule over it, as its top border draws it. */
    rules: string[];
    /** The line fields whose choices — or the choice printed — stand other than under the label, at its start. */
    unstacked: string[];
    /** Fields drawn over another, by key. */
    overlaps: string[];
    /** Fields reaching past the form's sides, by key. */
    outside: string[];
    /** The facts' `display`, and whether they stand on one row, on the form's columns. */
    facts: { display: string; oneRow: boolean; onTracks: boolean };
    /** A scroller in the pane wider than its box. */
    sideways: boolean;
}

/** The open Details' form, as the page lays it out. */
function laidOut(details: Locator): Promise<Laid> {
    return details.evaluate((root, rule): Laid => {
        const half = (n: number) => Math.round(n * 2) / 2;
        const form = root.querySelector<HTMLElement>("[data-field-form]")!;
        const style = getComputedStyle(form);
        const box = form.getBoundingClientRect();
        const padLeft = parseFloat(style.paddingLeft) || 0;
        const widths = style.gridTemplateColumns === "none" ? [] : style.gridTemplateColumns.split(" ").map((w) => parseFloat(w));
        const gap = parseFloat(style.columnGap) || 0;
        const tracks: number[] = [];
        widths.reduce((at, w) => { tracks.push(half(at)); return at + w + gap; }, box.left + padLeft);
        const near = (x: number) => tracks.some((t) => Math.abs(t - x) <= 1);
        // A grid's columns as the form's: as many, each as wide to the half pixel — the page spreads a fraction of a
        // pixel over them in an order of its own.
        const sameTracks = (template: string) => {
            const own = template === "none" ? [] : template.split(" ").map((w) => parseFloat(w));
            return own.length === widths.length && own.every((w, i) => Math.abs(w - widths[i]!) <= 0.5);
        };
        const fields = [...form.querySelectorAll<HTMLElement>("[data-field]")];
        const rects = fields.map((f) => ({ key: f.getAttribute("data-field") ?? "", r: f.getBoundingClientRect() }));
        const overlaps: string[] = [];
        rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => {
            const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
            const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
            if (w > 1 && h > 1) overlaps.push(`${a.key}/${b.key}`);
        }));
        // A field of a case's block stands on the block's own columns, set in along its rule: only the form's and the
        // sections' fields are held to the form's columns.
        const onForm = rects.filter(({ r }, i) => fields[i]!.closest("[data-field-block]") === null && r.width > 0);
        const astray = onForm.filter(({ r }) => !near(half(r.left))).map(({ key }) => key);
        const outside = rects.filter(({ r }) => r.left < box.left - 0.5 || r.right > box.right + 0.5).map(({ key }) => key);
        const bands = [...form.querySelectorAll<HTMLElement>("[data-field-group]")].map((group) => {
            const g = group.getBoundingClientRect();
            const inner = group.lastElementChild as HTMLElement;
            return {
                group: group.getAttribute("data-field-group") ?? "",
                spans: Math.abs(g.left - (box.left + padLeft)) <= 1 && Math.abs(g.right - (box.right - (parseFloat(style.paddingRight) || 0))) <= 1,
                same: sameTracks(getComputedStyle(inner).gridTemplateColumns),
            };
        });
        const rules = [...form.querySelectorAll<HTMLElement>("[data-field-group]")].map((group) => {
            const s = getComputedStyle(group);
            return `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`;
        });
        // A line field: its label over its choices, both at the field's start.
        const unstacked = [...form.querySelectorAll<HTMLElement>('[data-field][data-layout="line"]')].filter((field) => {
            const label = field.firstElementChild!.getBoundingClientRect();
            const choices = field.querySelector("[data-field-choice], [data-field-value]")!.getBoundingClientRect();
            return choices.top < label.bottom - 0.5 || Math.abs(choices.left - label.left) > 1;
        }).map((field) => field.getAttribute("data-field") ?? "");
        const factsBox = root.querySelector<HTMLElement>("[data-record-facts]")!;
        const facts = [...factsBox.querySelectorAll<HTMLElement>("[data-record-fact]")].map((f) => f.getBoundingClientRect());
        const pane = root.closest<HTMLElement>('[data-frame-slot="end"]')!;
        const sideways = [pane, ...pane.querySelectorAll<HTMLElement>("*")].some((el) => {
            const s = getComputedStyle(el);
            return (s.overflowX === "auto" || s.overflowX === "scroll") && el.scrollWidth > el.clientWidth + 1;
        });
        const contentWidth = box.width - padLeft - (parseFloat(style.paddingRight) || 0);
        return {
            display: style.display,
            columns: widths.length,
            holds: Math.max(1, Math.floor((contentWidth + rule.gap) / (rule.min + rule.gap))),
            tracks,
            astray,
            bands,
            rules,
            unstacked,
            overlaps,
            outside,
            facts: {
                display: getComputedStyle(factsBox).display,
                oneRow: facts.every((f) => Math.abs(f.top - facts[0]!.top) <= 0.5),
                onTracks: facts.every((f) => near(half(f.left))),
            },
            sideways,
        };
    }, { min: COLUMN_MIN, gap: COLUMN_GAP });
}

/** The frame's regions as the page lays them out: the pane's sheet against the body it lies over. */
function regions(entry: Locator) {
    return entry.locator("[data-builder-frame]").first().evaluate((frame) => {
        const slot = (name: string) => frame.querySelector<HTMLElement>(`[data-frame-slot="${name}"]`);
        const end = slot("end")!;
        const sheet = end.firstElementChild!.getBoundingClientRect();
        const start = slot("start")?.getBoundingClientRect();
        const main = slot("main")!.getBoundingClientRect();
        // Where the pane begins: the Columns pane's edge, open or on its rail.
        const from = start === undefined ? main.left : start.right;
        const bodyRight = end.getBoundingClientRect().right;
        return {
            whole: end.hasAttribute("data-pane-whole"),
            spans: Math.abs(sheet.left - from) <= 1 && Math.abs(sheet.right - bodyRight) <= 1,
            sheetWidth: Math.round(sheet.width),
            startWidth: Math.round(start?.width ?? 0),
            mainInert: slot("main")!.hasAttribute("inert"),
            startInert: slot("start")?.hasAttribute("inert") ?? false,
        };
    });
}

test("the inspector taken to the frame's whole body from the Columns pane's edge, the Columns pane live beside it, lays the vehicle's fields on a grid — plain fields cell by cell, a line field's label over its choices, each group a band under a rule on the same columns, the case's fields under its choice, the facts on the grid — at two widths, its body under the cold load's bars while it moves, and Esc brings it back to its 320 (a hand test, 8 Dec 2026) @desktop", async ({ page }) => {
    const entry = await openRecord(page, "recordVehicleRegister", "light", 1920, "record-inspector-whole");
    const t = await recordTheme(page);
    // A frame the inspector pins in beside the grid only while the Columns pane is on its rail: opened, the Columns
    // pane's 272 and the inspector's 320 would leave the grid less than its 480 (a showcase spec, 8 Dec 2026).
    await sizeBuilder(page, entry, RECORD_ROOT, 978);
    const pane = entry.locator('[data-frame-slot="end"]');
    await expect(pane).toHaveAttribute("data-pane-mode", "pinned");
    await cellOf(entry, "V-101", "status").click();
    const details = pane.locator('[role="tabpanel"]:not([hidden]) [data-record-details="row"]');
    await expect(details).toHaveAttribute("data-record-entry", "V-101");

    // Beside the grid, at its 320: one field under another, the form a column.
    const beside = await laidOut(details);
    expect([beside.display, beside.overlaps, beside.outside, beside.sideways]).toEqual(["flex", [], [], false]);

    // The control beside the collapse: the pane across the body from the Columns pane's rail, over the grid, which takes
    // nothing — its body under the cold load's bars while it moves, then shown.
    await pane.evaluate((el) => {
        const seen = { bars: false, bodyWaits: false };
        (window as unknown as { settleSeen: typeof seen }).settleSeen = seen;
        new MutationObserver(() => {
            if (el.querySelector("[data-pane-settle]") === null) return;
            seen.bars = true;
            if (el.querySelector("[data-dock-body][data-dock-settling]") !== null) seen.bodyWaits = true;
        }).observe(el, { childList: true, subtree: true, attributes: true });
    });
    await pane.getByRole("button", { name: "Expand Inspector to full width" }).click();
    await expect(pane).toHaveAttribute("data-pane-whole", "");
    await expect(pane.getByRole("button", { name: "Restore Inspector width" })).toBeFocused();
    await expect(pane.locator("[data-pane-settle]")).toHaveCount(0);
    await expect(details).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { settleSeen: unknown }).settleSeen)).toEqual({ bars: true, bodyWaits: true });
    await expect.poll(async () => (await regions(entry)).spans).toBe(true);
    expect(await regions(entry)).toEqual(expect.objectContaining({ whole: true, spans: true, mainInert: true, startInert: false }));
    // The Columns pane, live beside it: opened, the pane begins at its edge; on its rail again, at the rail's.
    const columns = entry.locator('[data-frame-slot="start"]');
    await columns.getByRole("button", { name: "Expand Columns" }).click();
    await expect.poll(async () => (await regions(entry)).startWidth).toBeGreaterThan(200);
    await expect.poll(async () => (await regions(entry)).spans).toBe(true);
    await expect(pane).toHaveAttribute("data-pane-whole", "");
    // The grid under the pane is squeezed by the Columns pane and seen by no one: its holds stand as they last stood,
    // and the Columns pane says of none that it waits for a wider frame.
    await expect(columns.locator("[data-record-columns-list]")).toBeVisible();
    expect(await columns.evaluate((el) => [el.querySelectorAll("[data-record-columns-waits]").length, /wait/.test(el.textContent ?? "")])).toEqual([0, false]);
    // Stepped back with the Columns pane open: at its 320 the frame floats it over the grid, open; taken there again, it
    // lies from the Columns pane's edge.
    await page.keyboard.press("Escape");
    await expect(pane).not.toHaveAttribute("data-pane-whole", "");
    await expect(pane).toHaveAttribute("data-pane-mode", "overlay");
    await expect(pane).not.toHaveAttribute("data-collapsed", "");
    await expect.poll(async () => (await regions(entry)).sheetWidth).toBe(320);
    await pane.getByRole("button", { name: "Expand Inspector to full width" }).click();
    await expect(pane).toHaveAttribute("data-pane-whole", "");
    await expect.poll(async () => (await regions(entry)).spans).toBe(true);
    await columns.getByRole("button", { name: "Collapse Columns" }).click();
    await expect.poll(async () => (await regions(entry)).startWidth).toBe(44);
    await expect.poll(async () => (await regions(entry)).spans).toBe(true);

    for (const [width, columns] of [[1100, 3], [1440, 4]] as const) {
        await sizeBuilder(page, entry, RECORD_ROOT, width);
        await expect(pane).toHaveAttribute("data-pane-whole", "");
        const laid = await laidOut(details);
        // As many columns as the form's width holds, each field on one of them, none over another or past the form's
        // sides, nothing scrolled sideways.
        expect(laid.display, `${width}`).toBe("grid");
        expect([laid.columns, laid.holds], `${width}: columns`).toEqual([columns, columns]);
        expect([laid.astray, laid.overlaps, laid.outside, laid.sideways], `${width}`).toEqual([[], [], [], false]);
        // Each section a band across the form under a rule, its fields on the form's own columns; each line field's label
        // over its choices.
        expect(laid.bands, `${width}`).toEqual(["Service", "Fuel", "Tyres", "Compliance", "Telematics", "Other"].map((group) => ({ group, spans: true, same: true })));
        expect(laid.rules, `${width}`).toEqual(laid.bands.map(() => `1px solid ${t.c["border-subtle"]}`));
        expect(laid.unstacked, `${width}`).toEqual([]);
        // The facts on the grid too: the age and the last change side by side, on its columns.
        expect(laid.facts, `${width}`).toEqual({ display: "grid", oneRow: true, onTracks: true });
    }

    // A leased vehicle's case, at the narrower: its fields in a band under its choice, on a grid of their own, beside one
    // another.
    await sizeBuilder(page, entry, RECORD_ROOT, 1100);
    await expect(pane).toHaveAttribute("data-pane-whole", "");
    const lease = await details.evaluate((root) => {
        const block = root.querySelector<HTMLElement>('[data-field-block="ownership"]');
        if (block === null) return null;
        const choice = root.querySelector<HTMLElement>('[data-field="ownership"]')!.getBoundingClientRect();
        const fields = [...block.querySelectorAll<HTMLElement>("[data-field]")].map((f) => f.getBoundingClientRect());
        return { display: getComputedStyle(block).display, under: block.getBoundingClientRect().top >= choice.bottom - 0.5, oneRow: fields.every((f) => Math.abs(f.top - fields[0]!.top) <= 0.5), n: fields.length };
    });
    expect(lease).toEqual({ display: "grid", under: true, oneRow: true, n: 3 });

    // Esc: back beside the grid at its 320, the form a column again, the grid taking the pointer.
    await page.keyboard.press("Escape");
    await expect(pane).not.toHaveAttribute("data-pane-whole", "");
    const back = await regions(entry);
    expect([back.whole, back.sheetWidth, back.mainInert]).toEqual([false, 320, false]);
    expect((await laidOut(details)).display).toBe("flex");
});

test("the inspector's head is a band — the eyebrow, the steps at its end — then the title, 73 tall in all; the steps go to the row after and before, the ring with them and the keyboard on the step pressed, off at the ends (the designer's Details steps card, 8 Dec 2026) @desktop", async ({ page }) => {
    const entry = await openRecord(page, "recordVehicleRegister", "light", 1600, "record-inspector-whole");
    const t = await recordTheme(page);
    const pane = entry.locator('[data-frame-slot="end"]');
    await cellOf(entry, "V-101", "depot").click();
    const details = pane.locator('[role="tabpanel"]:not([hidden]) [data-record-details="row"]');
    await expect(details).toHaveAttribute("data-record-entry", "V-101");
    const previous = details.getByRole("button", { name: "Row before" });
    await expect(previous).toHaveAttribute("aria-disabled", "true");
    // The head as the page lays it out: the band 36 tall and padded 0 16, the eyebrow centred on it and the steps at its
    // end — 24 squares 4 apart, the last one's edge 16 in, each chevron 14, in `--ink-3`, the one that is off in `--ink-5`
    // — then the title, DM Sans 18/600 on a 24 line, 12 under it, then the rule: 36 and 37, 73 in all.
    const head = await details.evaluate((root) => {
        const band = root.querySelector<HTMLElement>("[data-pinned-band]")!;
        const title = root.querySelector<HTMLElement>("[data-inspector-id]")!;
        const steps = [...band.querySelectorAll<HTMLElement>("[data-inspector-step]")];
        const b = band.getBoundingClientRect(), named = title.getBoundingClientRect();
        const middle = (r: DOMRect) => Math.round(r.top + r.height / 2 - (b.top + b.height / 2));
        const s = getComputedStyle(title);
        return {
            band: [b.height, getComputedStyle(band).paddingLeft, getComputedStyle(band).paddingRight],
            eyebrow: middle(band.querySelector("[data-inspector-what]")!.getBoundingClientRect()),
            steps: steps.map((step) => {
                const r = step.getBoundingClientRect();
                return [r.width, r.height, middle(r), step.querySelector("svg")!.getBoundingClientRect().height, getComputedStyle(step).color];
            }),
            gap: Math.round(steps[1]!.getBoundingClientRect().left - steps[0]!.getBoundingClientRect().right),
            edge: Math.round(b.right - steps[1]!.getBoundingClientRect().right),
            title: [Math.round(named.top - b.bottom), named.height, s.fontSize, s.fontWeight, s.lineHeight, s.paddingBottom, `${s.borderBottomWidth} ${s.borderBottomStyle} ${s.borderBottomColor}`],
            total: Math.round(named.bottom - b.top),
        };
    });
    expect(head).toEqual({
        band: [36, "16px", "16px"],
        eyebrow: 0,
        steps: [[24, 24, 0, 14, t.c["fg-faint"]], [24, 24, 0, 14, t.c["fg-muted"]]],
        gap: 4,
        edge: 16,
        title: [0, 37, "18px", "600", "24px", "12px", `1px solid ${t.c["border-subtle"]}`],
        total: 73,
    });
    await details.getByRole("button", { name: "Row after" }).click();
    await expect(details).toHaveAttribute("data-record-entry", "V-102");
    await expect(cellOf(entry, "V-102", "depot")).toHaveAttribute("data-active", "");
    await expect(details.getByRole("button", { name: "Row after" })).toBeFocused();
    await details.getByRole("button", { name: "Row before" }).click();
    await expect(details).toHaveAttribute("data-record-entry", "V-101");
    await expect(cellOf(entry, "V-101", "depot")).toHaveAttribute("data-active", "");
});

test("the head's band pins at the top of the pane's body as a compact bar while it has scrolled out — the title after the eyebrow, the steps where they stood — over the form, moving nothing; a step from it keeps the body where it stood and the keyboard on the step; a Tab onto it scrolls nothing; a field the keyboard reaches stops clear of it; and at full width it spans the pane (the designer's Details steps card, 8 Dec 2026) @desktop", async ({ page }) => {
    const entry = await openRecord(page, "recordVehicleRegister", "light", 1600, "record-inspector-whole");
    const t = await recordTheme(page);
    const pane = entry.locator('[data-frame-slot="end"]');
    await cellOf(entry, "V-103", "depot").click();
    const details = pane.locator('[role="tabpanel"]:not([hidden]) [data-record-details="row"]');
    await expect(details).toHaveAttribute("data-record-entry", "V-103");
    const body = pane.locator('[role="tabpanel"]:not([hidden])');
    const scrollTo = (top: number) => body.evaluate((el, y) => { el.scrollTop = y; }, top);
    /** How the band stands in the body: pinned or in its place, where, its pinned title, its steps' ends, and its look. */
    const standing = () => body.evaluate((el) => {
        const band = el.querySelector<HTMLElement>("[data-pinned-band]")!;
        const box = el.getBoundingClientRect(), b = band.getBoundingClientRect(), s = getComputedStyle(band);
        // Where the form's first field stands in what the body scrolls: pinning moves nothing under the band.
        const field = el.querySelector<HTMLElement>("[data-field]")!.getBoundingClientRect().top - box.top + el.scrollTop;
        return {
            entry: el.querySelector("[data-record-details]")!.getAttribute("data-record-entry"),
            scrolled: Math.round(el.scrollTop), pinned: band.hasAttribute("data-pinned"), top: Math.round(b.top - box.top),
            title: band.querySelector("[data-pinned-title]")?.textContent ?? null, named: el.querySelector("[data-inspector-id]")!.textContent,
            steps: [...band.querySelectorAll("[data-inspector-step]")].map((step) => Math.round(box.right - step.getBoundingClientRect().right)),
            width: Math.round(b.width), room: el.clientWidth, field: Math.round(field),
            look: [s.position, s.backgroundColor, s.boxShadow],
            focus: document.activeElement?.getAttribute("aria-label") ?? null,
        };
    });
    const rest = await standing();
    expect([rest.pinned, rest.top, rest.title, rest.look[0]]).toEqual([false, 0, null, "static"]);
    // Scrolled under the tabs a little: the band in its place, partly out.
    await scrollTo(20);
    await expect.poll(async () => (await standing()).top).toBe(-20);
    expect((await standing()).pinned).toBe(false);
    // Wholly out: the bar at the body's top, on the paper with the rule under it, the title after the eyebrow, the steps
    // where they stood — and the form where it was.
    await scrollTo(200);
    await expect.poll(async () => (await standing()).pinned).toBe(true);
    const pinned = await standing();
    expect([pinned.top, pinned.title, pinned.steps, pinned.field, pinned.look]).toEqual([
        0, pinned.named, rest.steps, rest.field, ["sticky", t.c["bg-surface"], `${t.c["border-subtle"]} 0px 1px 0px 0px`],
    ]);
    // A step from the bar, pressed where it stands — a locator's click would first scroll it into view, as a person's
    // press never does: the next row, the body where it stood, the bar pinned and naming the row, the keyboard on the step.
    const after = await details.getByRole("button", { name: "Row after" }).boundingBox();
    await page.mouse.click(after!.x + after!.width / 2, after!.y + after!.height / 2);
    await expect(details).toHaveAttribute("data-record-entry", "V-104");
    const stepped = await standing();
    expect([stepped.scrolled, stepped.pinned, stepped.top, stepped.title === stepped.named, stepped.focus]).toEqual([200, true, 0, true, "Row after"]);
    // …and ⏎ on it again: the row after that, the same.
    await page.keyboard.press("Enter");
    await expect(details).toHaveAttribute("data-record-entry", "V-105");
    expect(await standing()).toEqual(expect.objectContaining({ scrolled: 200, pinned: true, top: 0, focus: "Row after" }));
    // Any of its place in view again: the band in its place.
    await scrollTo(20);
    await expect.poll(async () => (await standing()).pinned).toBe(false);

    // A Tab onto the pinned bar, from the tabs: the body where it stood.
    await scrollTo(300);
    await expect.poll(async () => (await standing()).pinned).toBe(true);
    await pane.getByRole("tab", { name: "Details" }).focus();
    for (let i = 0; i < 4 && (await standing()).focus !== "Row before"; i++) await page.keyboard.press("Tab");
    expect(await standing()).toEqual(expect.objectContaining({ focus: "Row before", scrolled: 300, pinned: true }));

    // A field under the bar, the keyboard going back to it from the one after it: what takes the keyboard — the field's
    // control, or one of a field between — is brought into view clear of the bar, never left under it.
    const under = await body.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const firsts = [...el.querySelectorAll<HTMLElement>("[data-field]")]
            .map((field) => ({ field, control: field.querySelector<HTMLElement>("input:not([type=hidden]):not([disabled])") }))
            .filter((f): f is { field: HTMLElement; control: HTMLElement } => f.control !== null);
        const [target, next] = [firsts[4]!, firsts[5]!];
        el.scrollTop += target.control.getBoundingClientRect().top - box.top - 10;
        next.control.focus({ preventScroll: true });
        return { field: target.field.getAttribute("data-field"), top: Math.round(target.control.getBoundingClientRect().top - box.top) };
    });
    expect(under.top).toBe(10);
    await page.keyboard.press("Shift+Tab");
    const reached = await body.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const band = el.querySelector<HTMLElement>("[data-pinned-band]")!;
        const focus = (document.activeElement as HTMLElement).getBoundingClientRect();
        return {
            field: document.activeElement?.closest("[data-field]")?.getAttribute("data-field") ?? null, pinned: band.hasAttribute("data-pinned"),
            clear: focus.top >= band.getBoundingClientRect().bottom - 0.5, inside: focus.bottom <= box.bottom + 0.5,
        };
    });
    expect(reached).toEqual({ field: expect.any(String), pinned: true, clear: true, inside: true });

    // At full width: the bar across the pane, its steps at its end, 16 in.
    await pane.getByRole("button", { name: "Expand Inspector to full width" }).click();
    await expect(pane).toHaveAttribute("data-pane-whole", "");
    await expect(pane.locator("[data-pane-settle]")).toHaveCount(0);
    await scrollTo(300);
    await expect.poll(async () => (await standing()).pinned).toBe(true);
    const whole = await standing();
    expect([whole.top, whole.width, whole.title === whole.named]).toEqual([0, whole.room, true]);
    expect(whole.steps[1]! - (await body.evaluate((el) => el.getBoundingClientRect().width - el.clientWidth))).toBe(16);
});
