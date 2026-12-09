/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A builder's toolbar row on the showcase's page, for the specs that hold it to
 * fitting what it shows (`toolbar-fit.spec.ts`, and `toolbar-app-items.spec.ts`
 * over the app's own items in it): the page's widths and the narrowest parent
 * a frame sits in, what is wrong with a row, whether it shows a history, and
 * giving a sized builder's box the page's width back.
 */

import type { Locator, Page } from "playwright/test";
import { settled } from "./settle";

/** The page's widths, widest first. */
export const WIDTHS = [1440, 1024, 768, 390, 360] as const;

/** The parent the narrowest frame sits in: a 360px page's frame once the showcase's chrome has its share. */
export const PARENT = 294;

/** Every builder renders in its frame. */
export const ROOT = "[data-builder-frame]";

/**
 * What is wrong with the toolbar row of an entry's builder: an item past the row's content box, the history item gone
 * from the row where it showed, or one of its controls — Undo, Redo, Discard or More in its place, and Save — that does
 * not take the pointer at its centre.
 *
 * @param entry - The example's entry
 * @param history - Whether the history item showed at the widest width: it must stay in the row at every width
 * @returns Each fault, in words; none when the row holds
 */
export function rowFaults(entry: Locator, history: boolean): Promise<string[]> {
    return entry.locator(ROOT).first().evaluate((frame, wanted) => {
        const row = frame.querySelector<HTMLElement>("[data-frame-slot='toolbar'] [data-toolbar]");
        if (row === null) return ["no toolbar row"];
        row.scrollIntoView({ block: "center", inline: "nearest" });
        const faults: string[] = [];
        /** Each of a row's items — the given children of it — past its content box. */
        const inside = (box: HTMLElement, items: Iterable<Element>, name: string) => {
            const r = box.getBoundingClientRect();
            const style = getComputedStyle(box);
            const left = r.left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
            const right = r.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
            for (const item of items) {
                const b = item.getBoundingClientRect();
                if (b.width === 0) continue;
                const key = item.getAttribute("data-toolbar-item") ?? item.getAttribute("aria-label") ?? item.tagName.toLowerCase();
                if (b.right > right + 0.5) faults.push(`${key} runs ${(b.right - right).toFixed(1)}px past the ${name}'s end`);
                if (b.left < left - 0.5) faults.push(`${key} starts ${(left - b.left).toFixed(1)}px before the ${name}'s start`);
            }
        };
        inside(row, row.querySelectorAll(":scope > [data-toolbar-item]"), "row");
        // A phone's frame: the history is the second row's, never the first's.
        const phone = frame.hasAttribute("data-phone");
        const second = frame.querySelector<HTMLElement>(":scope > [data-frame-slot='sessionRow']");
        if (phone && second !== null) inside(second, second.querySelectorAll("button"), "second row");
        if (phone && row.querySelector(":scope > [data-toolbar-item='history']") !== null) faults.push("the history item is in a phone's first row");
        const item = phone
            ? second?.querySelector<HTMLElement>("[data-slot='history'][data-history-form='phone']") ?? null
            : row.querySelector<HTMLElement>(":scope > [data-toolbar-item='history']");
        if (item === null) {
            if (wanted) faults.push(phone ? "the history left a phone's second row" : "the history item left the row");
            return faults;
        }
        const named = (name: string) => item.querySelector<HTMLElement>(`button[aria-label='${name}']`);
        const shows = (button: HTMLElement | null) => button !== null && button.getBoundingClientRect().width > 0;
        // Discard — or, in a phone's row short of it and Save's chevron, More in its place, which holds it: one of the two.
        const more = item.querySelector<HTMLElement>("button[data-history-more]");
        const short = shows(more);
        if (short && shows(named("Discard"))) faults.push("Discard and More are both in the history item");
        const controls: [string, HTMLElement | null][] = [["Undo", named("Undo")], ["Redo", named("Redo")], short ? ["More", more] : ["Discard", named("Discard")], ["Save", named("Save")]];
        for (const [name, button] of controls) {
            if (button === null) { faults.push(`no ${name} in the history item`); continue; }
            const b = button.getBoundingClientRect();
            const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
            if (hit === null || !button.contains(hit)) faults.push(`${name} does not take the pointer at its centre (${hit?.tagName.toLowerCase() ?? "nothing"} there)`);
        }
        return faults;
    }, history);
}

/** Whether an entry's builder shows a history item now: in the first row, or a phone's second. */
export function hasHistory(entry: Locator): Promise<boolean> {
    return entry.locator(ROOT).first().evaluate((frame) => frame.querySelector("[data-frame-slot='toolbar'] [data-toolbar] > [data-toolbar-item='history']") !== null
        || frame.querySelector("[data-frame-slot='sessionRow'] [data-slot='history']") !== null);
}

/** Lets the builder's box take the page's width again, after a spec sized it. */
export async function unsizeBuilder(page: Page, entry: Locator): Promise<void> {
    await entry.locator(ROOT).first().locator("xpath=..").evaluate((box) => { (box as HTMLElement).style.width = ""; });
    await settled(page);
}
