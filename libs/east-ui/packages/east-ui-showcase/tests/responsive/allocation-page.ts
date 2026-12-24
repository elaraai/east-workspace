/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE for details.
 */
/**
 * The Allocation's showcase entries, for its specs: opening one on the real
 * in-page e3, sizing its frame, one of its Library's cards, and a theme token
 * as the page resolves it.
 */
import { ArrayType, StringType, printFor } from "@elaraai/east";
import { expect, type Locator, type Page } from "playwright/test";
import { settled } from "./settle";

export { token } from "./tokens";

export const FILE = "e3/allocation/allocation";

/** What a Library's card is keyed by: its grip's parts, as the board prints them. */
const printKey = printFor(ArrayType(StringType));

/**
 * A card of an Allocation's Library: a request's, a removed booking's or a resource's, by its kind or its slot and its key.
 *
 * @param frame - The board's frame
 * @param type - What the card is of
 * @param of - The booking kind's slot, or the resources'
 * @param key - The request's, the booking's or the resource's key
 * @returns The card
 */
export const libraryCard = (frame: Locator, type: "request" | "removed" | "resource", of: string, key: string): Locator =>
    frame.locator(`[data-allocation-library] [data-library-item=${JSON.stringify(printKey([type, of, key]))}]`);

/**
 * Opens an Allocation example in a theme and waits for its board at rest.
 *
 * @param page - The page
 * @param name - The example
 * @param theme - The theme
 * @returns The example's entry
 */
export async function open(page: Page, name = "allocationKilnYard", theme: "light" | "dark" = "light"): Promise<Locator> {
    await page.goto(`/?theme=${theme}#${FILE}/${name}`);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${FILE}/${name}"]`) });
    await entry.scrollIntoViewIfNeeded();
    await expect(entry.locator("[data-allocation-frame]").first()).toBeVisible({ timeout: 30_000 });
    await settled(page);
    return entry;
}

/**
 * Sets the board's frame width and waits for it at rest.
 *
 * @param page - The page
 * @param entry - The example's entry
 * @param width - The frame's width, in px
 */
export async function size(page: Page, entry: Locator, width: number): Promise<void> {
    await entry.locator("[data-allocation-frame]").first().locator("xpath=..").evaluate((el, w) => { (el as HTMLElement).style.width = `${w}px`; }, width);
    await settled(page);
}
