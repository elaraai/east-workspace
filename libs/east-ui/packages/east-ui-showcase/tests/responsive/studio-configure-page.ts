/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The showcase's Studio builder over a page of content (#1669), opened on its
 * first visual's Configure tab (#1672) for the specs that measure the tab and
 * what its options draw.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { settled } from "./settle";

/** The showcase's builder over a page whose first visual is revenue by region, stacked by channel. */
const HASH = "e3/studio/studio/studioContent";

/**
 * The builder with a visual selected.
 *
 * @property tile - The selected visual's tile on the canvas
 * @property tab - The inspector's Configure tab
 */
export interface Configure {
    /** The selected visual's tile on the canvas. */
    readonly tile: Locator;
    /** The inspector's Configure tab. */
    readonly tab: Locator;
}

/**
 * Selects a visual's tile on a builder's canvas, and opens the inspector on its Configure tab.
 *
 * @remarks
 * The canvas is at rest first, every visual in it answered: as an answer lands the canvas lays its tiles out again, and
 * a press on a tile that is moving goes to what has come under the pointer. Nothing was selected then, and the
 * inspector opened saying so for as long as the spec waited; so the tile is seen to be selected before it is opened.
 *
 * @param page - The browser's page
 * @param entry - The showcase's entry, which holds the builder
 * @param tile - The visual's tile, in sight
 * @param position - Where in the tile it is pressed, clear of what its visual answers a press with
 * @returns The inspector's Configure tab
 */
export async function inspectTile(page: Page, entry: Locator, tile: Locator, position: { readonly x: number; readonly y: number } = { x: 30, y: 60 }): Promise<Locator> {
    await expect(entry.locator('[data-studio-visual="waiting"]')).toHaveCount(0, { timeout: 60_000 });
    await settled(page);
    await tile.click({ position });
    await expect(tile).toHaveAttribute("data-selected", "");
    // The inspector's pane is a rail at this width: open it.
    const expand = entry.getByRole("button", { name: "Expand Inspector" });
    if (await expand.count() > 0) await expand.click();
    return entry.locator("[data-studio-configure]");
}

/**
 * Opens the builder, selects its first visual and opens the inspector on its Configure tab.
 *
 * @param page - The browser's page
 * @param theme - The colour mode (`"light"` by default)
 * @returns The visual's tile and the tab
 */
export async function openConfigure(page: Page, theme: "light" | "dark" = "light"): Promise<Configure> {
    await page.goto(`/?theme=${theme}#${HASH}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${HASH}"]`) });
    await entry.scrollIntoViewIfNeeded();
    const tile = entry.locator("[data-snap-grid-tile]", { has: page.locator("[data-studio-visual-tile]") }).first();
    // Its chart drawn before it is pressed: a press on its loading blocks, let go once its answer has replaced them, clicks
    // nothing, and nothing is selected.
    await expect(tile.locator("[data-studio-chart]")).toBeVisible({ timeout: 30_000 });
    const tab = await inspectTile(page, entry, tile);
    await expect(tab.locator("[data-configure=fields] [data-field-row]").first()).toBeVisible({ timeout: 20_000 });
    await settled(page);
    return { tile, tab };
}
