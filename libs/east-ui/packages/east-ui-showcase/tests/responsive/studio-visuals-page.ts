/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The showcase's page of every form a Studio visual draws (#1671), opened for
 * the specs that measure it: its KPIs, its seven charts, its list and its
 * three tables, each answered by e3 in the page. A spec writes a page of its
 * own over it as another session's publish would — tiles in the
 * configurations it reads, or the page's own with two tiles after them that
 * cannot draw: a chart with no value yet, and a KPI of a field its source
 * lacks. The showcase's page holds neither.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { PatchType, SortedMap, compareFor, diffFor, encodeBeast2For, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Studio } from "@elaraai/e3-ui";
import * as studio from "@elaraai/e3-ui/examples/studio/studio";
import { installE3Faults, mutateE3 } from "./e3-faults";
import { settled } from "./settle";

/** A theme the page is read in. */
export type Mode = "light" | "dark";
/** Both themes. */
export const MODES = ["light", "dark"] as const satisfies readonly Mode[];

/** The showcase's page of visuals. */
export const HASH = "e3/studio/studio/studioVisuals";

type Key = ValueTypeOf<typeof Studio.Types.Key>;
type Entry = ValueTypeOf<typeof Studio.Types.Entry>;
/** A Studio page: its title, its placements and its starting filters. */
export type StudioPage = ValueTypeOf<typeof Studio.Types.Page>;
/** A page's placements. */
export type Cells = StudioPage["cells"];

/** How many forms the page draws: two KPIs, seven charts, a list and three tables. */
const FORMS = 13;

/** What a drawn form is: a chart, a KPI, a list, a summary, a pivot, or records answered. */
const DRAWN = "[data-studio-chart], [data-studio-kpi], [data-studio-list], [data-studio-summary], [data-studio-pivot], [data-studio-records='']";

const vis = Studio.visual;

/** Two tiles that cannot draw: a chart with no value yet, and a KPI of a field its source lacks. */
const UNDRAWABLE = [
    { key: "v-empty", width: variant("share", 50.0), height: variant("share", 100.0), title: none, content: vis.of("orders", vis.column({ x: vis.group("region"), values: [] })) },
    { key: "v-missing", width: variant("share", 50.0), height: variant("share", 100.0), title: none, content: vis.of("orders", vis.kpi({ value: vis.sum("net_revenue") })) },
];
/** The two, side by side in a row of their own after the page's placements, as tall as the taller one's content (#1962). */
const CANNOT_DRAW: Cells = Studio.across(UNDRAWABLE, { height: variant("content", null) });

/** What each of them says in its place: the wells it needs, and the field its source lacks. */
const SAID = "[data-studio-visual=empty], [data-studio-visual=missing]";

/**
 * Writes a page over the page of visuals, as another session's publish would:
 * its draft and its live version, through its pages record's patch. The page's
 * e3 hook is installed before it loads (`installE3Faults`).
 *
 * @param page - The browser's page
 * @param write - The page written, from the page of visuals as it is seeded
 */
export async function writeVisuals(page: Page, write: (seeded: StudioPage) => StudioPage): Promise<void> {
    const { type, name, default: seeded } = studio.studioVisualPages;
    if (seeded === undefined) throw new Error("the visuals' pages are seeded");
    const before = new SortedMap<Key, Entry>(seeded, compareFor(Studio.Types.Key));
    const after = new SortedMap<Key, Entry>([...before].map(([key, entry]): [Key, Entry] => {
        if (entry.kind.type !== "page") return [key, entry];
        const written = write(entry.draft);
        // An entry's title is its layout's.
        return [key, { ...entry, title: written.title, draft: written, live: some({ version: 2n, page: written }) }];
    }), compareFor(Studio.Types.Key));
    await mutateE3(page, "studio", name, "patch", [encodeBeast2For(PatchType(type))(diffFor(type)(before, after))]);
}

/**
 * Waits for e3 in the page to have answered the page of visuals: every form drawn, on the page or on the canvas of a
 * builder over it. Until then a tile's body is its loading blocks, which its answer replaces — a press on them that is
 * let go once they have gone clicks nothing, so nothing is selected by it.
 *
 * @param scope - What draws the forms: the page's grid, or the builder's entry
 */
export async function everyFormDrawn(scope: Locator): Promise<void> {
    await expect.poll(() => scope.evaluate((root, drawn) => root.querySelectorAll(drawn).length, DRAWN), { timeout: 60_000 }).toBe(FORMS);
}

/**
 * The width a desktop's specs give a Studio page: a half of it 680 wide, a third 440 or more.
 *
 * At the showcase's 686px the 12 columns a page was laid out in fell to their
 * middle width's two a row, so the specs read a tile of 6 columns the page's
 * whole 686 and one of 4 columns 337. A page laid out as nested rows and
 * columns keeps its shares at every width over 480 (#1962 L8), so at 686 a
 * half of it stands 320 and a third 200: the specs give it the width at which
 * a half stands as wide as they read it, and a third no narrower.
 */
export const DESKTOP_PAGE = 1440;

/** The width at which a third of a Studio page stands 340, as the specs read a tile of 4 of the 12 columns. */
export const THIRDS_PAGE = 1120;

/**
 * Gives a Studio page a width of its own on a desktop: its box that wide —
 * past the showcase's entry, which stands 978 at the most — every box around
 * it widened to hold it, so none scrolls it sideways, and the screen widened
 * until the page's end is on it, so every part of it can be pointed at. The
 * page is laid out to its own box's width. A phone's page keeps the screen's
 * width: one column (L8).
 *
 * @param page - The browser's page
 * @param grid - The page's grid
 * @param width - The px the page is to stand
 */
export async function pageWidth(page: Page, grid: Locator, width: number): Promise<void> {
    if ((page.viewportSize()?.width ?? 0) < 1000) return;
    await grid.evaluate((root, px) => {
        const el = root as HTMLElement;
        el.style.width = `${px}px`;
        el.style.maxWidth = `${px}px`;
        // Each box around it, from the nearest out, as wide as what it holds.
        for (let box = el.parentElement; box !== null && box !== document.body; box = box.parentElement) {
            const over = box.scrollWidth - box.clientWidth;
            if (over <= 0) continue;
            box.style.maxWidth = "none";
            box.style.minWidth = `${Math.ceil(box.getBoundingClientRect().width + over)}px`;
        }
    }, width);
    // The screen widened past the page's end, and again while widening it moves the page.
    for (let tries = 0; tries < 4; tries++) {
        const end = await grid.evaluate((root) => root.getBoundingClientRect().right + window.scrollX);
        const screen = page.viewportSize()!;
        if (end + 40 <= screen.width) break;
        await page.setViewportSize({ width: Math.ceil(end + 40), height: screen.height });
    }
    await expect.poll(() => grid.evaluate((root) => root.getBoundingClientRect().width)).toBe(width);
    await grid.scrollIntoViewIfNeeded();
}

/**
 * Opens the page of visuals in a theme, every form drawn, at rest — and, where
 * a spec asks, the two tiles that cannot draw after its own, each saying why.
 *
 * @param page - The browser's page
 * @param mode - The theme
 * @param options - `cannotDraw`: the two tiles that cannot draw written after the page's own; `width`: the px the page
 *   stands on a desktop ({@link pageWidth}), or the showcase's entry's width
 * @returns The page's grid
 */
export async function openVisuals(page: Page, mode: Mode, { cannotDraw = false, width }: { cannotDraw?: boolean; width?: number } = {}): Promise<Locator> {
    if (cannotDraw) await installE3Faults(page);
    await page.goto(`/?theme=${mode}#${HASH}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${HASH}"]`) });
    await entry.scrollIntoViewIfNeeded();
    const grid = entry.locator("[data-snap-grid]").first();
    await expect(grid).toBeVisible({ timeout: 20_000 });
    if (width !== undefined) await pageWidth(page, grid, width);
    if (cannotDraw) {
        await writeVisuals(page, (seeded) => ({ ...seeded, cells: [...seeded.cells, ...CANNOT_DRAW] }));
        await expect.poll(() => grid.evaluate((root, said) => root.querySelectorAll(said).length, SAID), { timeout: 60_000 }).toBe(UNDRAWABLE.length);
    }
    // e3 in the page answers each visual's programs: every form drawn.
    await everyFormDrawn(grid);
    await settled(page);
    expect(await page.evaluate(() => document.documentElement.classList.contains("dark")), `the page is in ${mode}`).toBe(mode === "dark");
    return grid;
}
