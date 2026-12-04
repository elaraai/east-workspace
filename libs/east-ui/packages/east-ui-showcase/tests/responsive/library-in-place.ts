/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A library that shows what a card opens in its own frame
 * (east-workspace#1890), as the responsive specs open and measure it: the
 * page library's and the query library's in-place examples. Opening an
 * example's frame at rest, at a width; a card's own buttons; what the frame
 * shows, and the library waiting under it; and the row of what it shows.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { settled } from "./settle";

/**
 * Opens an example whose surface is a library in place, and returns its frame — the library, and what it shows — at
 * rest, as wide as `width` where one is given.
 *
 * @param page - The page
 * @param hash - The example's route (`e3/studio/studio/studioLibraryInPlace`)
 * @param width - The frame's width, px; its column's where none is given
 * @returns The frame
 */
export async function openInPlace(page: Page, hash: string, width?: number): Promise<Locator> {
    await page.goto(`/?theme=light#${hash}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${hash}"]`) });
    await entry.scrollIntoViewIfNeeded();
    const frame = entry.locator("[data-library-frame]").first();
    // A page kept from an earlier visit shows what it showed: the library is asked for.
    await expect(frame.locator("[data-library-stage]")).toBeAttached({ timeout: 20_000 });
    if (await frame.locator("[data-library-shown]").count() > 0) await frame.locator("[data-library-shown] [data-library-back]").first().click();
    await expect(frame.locator("[data-library-stage] [data-library-gallery] [data-library-card]").first()).toBeVisible({ timeout: 20_000 });
    if (width !== undefined) await frame.evaluate((root, px) => { (root as HTMLElement).style.width = `${px}px`; }, width);
    await settled(page);
    return frame;
}

/** A card of the library, by its name. */
export function card(frame: Locator, name: string): Locator {
    return frame.locator("[data-library-stage] [data-library-card]").filter({ has: frame.page().locator("[data-library-title]", { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) });
}

/** A card's own buttons, as they are laid out. */
export interface CardButtons {
    /** The card's role: a group, its buttons its own. */
    readonly role: string | null;
    /** Its primary's words, and its accessible name. */
    readonly primary: readonly [string | null, string | null];
    /** Whether a press on the card's media lands on its primary: its target covers the card. */
    readonly covers: boolean;
    /** Its quieter buttons at the foot's end: each one's name, its size, and whether a press on it lands on it. */
    readonly icons: ReadonlyArray<readonly [string | null, number, number, boolean]>;
    /** Whether the foot's parts stand on one line, inside the card. */
    readonly oneLine: boolean;
}

/**
 * A card's own buttons, as they are laid out ({@link CardButtons}).
 *
 * @param one - The card
 * @returns Its buttons
 */
export async function cardButtons(one: Locator): Promise<CardButtons> {
    // A press is hit-tested where the card stands: a card on a line below the fold is brought into view first.
    await one.scrollIntoViewIfNeeded();
    return one.evaluate((el) => {
        const primary = el.querySelector<HTMLElement>("[data-library-primary]");
        const at = (target: Element) => {
            const r = target.getBoundingClientRect();
            return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        };
        const media = el.querySelector("[data-library-media]")!;
        const foot = el.querySelector("[data-library-foot]")!.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const icons = [...el.querySelectorAll<HTMLElement>("[data-library-icons] button")];
        const tops = [primary, ...icons].filter((b): b is HTMLElement => b !== null).map((b) => { const r = b.getBoundingClientRect(); return r.top + r.height / 2; });
        return {
            role: el.getAttribute("role"),
            primary: [primary?.textContent ?? null, primary?.getAttribute("aria-label") ?? null] as const,
            covers: primary !== null && at(media) === primary,
            icons: icons.map((button) => {
                const r = button.getBoundingClientRect();
                const hit = at(button);
                return [button.getAttribute("aria-label"), Math.round(r.width), Math.round(r.height), hit === button || button.contains(hit)] as const;
            }),
            oneLine: tops.every((y) => Math.abs(y - tops[0]!) < 1.5) && foot.bottom <= box.bottom + 0.5 && foot.right <= box.right + 0.5,
        };
    });
}

/** What the frame shows in the library's place, and the library under it. */
export interface Shown {
    /** The frame's toolbar: its height, and its items' keys in their order along the row. */
    readonly toolbar: readonly [number, readonly (string | null)[]];
    /** Whether Back to library is the row's first button, and its words. */
    readonly back: readonly [boolean, string | null];
    /** The library under it: out of sight, taking no pointer, inert, and as large as the frame. */
    readonly library: { readonly hidden: boolean; readonly inert: boolean; readonly sized: boolean };
    /** Whether anything scrolls the page sideways. */
    readonly sideways: boolean;
}

/**
 * What the frame shows, and the library waiting under it ({@link Shown}).
 *
 * @param frame - The library's frame
 * @returns The row of what shows, and the library's state
 */
export function shownOf(frame: Locator): Promise<Shown | null> {
    return frame.evaluate((root) => {
        const shown = root.querySelector("[data-library-shown]");
        const stage = root.querySelector<HTMLElement>("[data-library-stage]")!;
        if (shown === null) return null;
        const toolbar = shown.querySelector('[data-frame-slot="toolbar"]')!;
        const first = toolbar.querySelector("button");
        const style = getComputedStyle(stage);
        const f = root.getBoundingClientRect();
        const s = stage.getBoundingClientRect();
        return {
            toolbar: [Math.round(toolbar.getBoundingClientRect().height), [...toolbar.querySelectorAll("[data-toolbar-item]")].map((item) => item.getAttribute("data-toolbar-item"))] as const,
            back: [first !== null && first.hasAttribute("data-library-back"), first?.getAttribute("aria-label") ?? first?.textContent ?? null] as const,
            library: {
                hidden: style.visibility === "hidden" && style.pointerEvents === "none",
                inert: stage.hasAttribute("inert"),
                sized: Math.abs(s.width - f.width) < 1 && Math.abs(s.height - f.height) < 1,
            },
            sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        };
    });
}
