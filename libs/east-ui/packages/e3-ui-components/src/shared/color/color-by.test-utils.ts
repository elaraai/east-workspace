/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The check every builder runs of Colour by (test use, east-workspace#2172):
 * that its items take the colours the shared layer gives them, and nothing
 * else of them moves.
 *
 * A builder draws one of its boards twice — once as its app lists the
 * colourings, once with none — and says which element each item is, and what
 * it is coloured by. {@link checkColorBy} then holds it to this:
 *
 * - **With no colourings** there is no control and no legend, no item is
 *   marked, and each is, to the letter, what it is with colourings and None
 *   on.
 * - **With one on**, the legend names its entries; each item has its colour,
 *   and says so, to a screen reader too — after whatever else describes it, as
 *   how it is picked up, none of which moves; one of Others is marked so; one
 *   a state fills keeps that fill, with the swatch alone; one with no value has
 *   neither; and every mark of an item's state stands as it stood.
 * - **Pointing at an entry** leaves its items at full strength and dims every
 *   other, and leaving it puts them back; a click holds it.
 * - **None again** puts every item back as it was.
 *
 * What the colours are, how they are handed out and what the legend says of
 * them are the shared layer's own tests'. Whether an item's words hold on its
 * colour is a browser's to measure.
 *
 * ```ts
 * test("its events take their colours", () => checkColorBy({
 *     draw: (listed) => mountBoard({ colorings: listed ? COLORINGS : [] }),
 *     colorings: [{ key: "customer", legend: ["Awl", "Bolt", "Unset"], items: [
 *         { name: "saved", at: (board) => eventAt(board, "j1"), entry: "Awl" },
 *         { name: "unsaved", at: (board) => eventAt(board, "j2"), entry: "Bolt", filled: true },
 *         { name: "no customer", at: (board) => eventAt(board, "j3"), entry: "Unset" },
 *     ] }],
 * }));
 * ```
 *
 * @packageDocumentation
 */

import { expect } from "vitest";
import { fireEvent, getRoles, queryAllByRole, waitFor } from "@testing-library/react";
import { COLOR_BY_ITEM } from "./item.js";
import { OTHERS_WORDS, UNSET_WORDS } from "./scale.js";

/** An item a builder draws. */
export interface ColoredItem {
    /** What a failure calls it. */
    readonly name: string;
    /** Its element: the one its look's `props` are on. */
    readonly at: (board: HTMLElement) => HTMLElement | null;
    /** The legend's entry it belongs to, in its words: `Unset` for one with no value; `undefined` for one of a kind that lists no such colouring, or none of whose conditions holds. */
    readonly entry: string | undefined;
    /** Whether a state of it fills it: it keeps that fill, and its swatch alone shows the colour. */
    readonly filled?: boolean | undefined;
    /** What in it a screen reader stops at, where that is not the element itself: a phone card's head. */
    readonly spoken?: ((item: HTMLElement) => HTMLElement) | undefined;
    /** What says its colour in its hover text alone: a day's mark in a Roster's month, seven of which are one button. */
    readonly unsaid?: boolean | undefined;
    /** What draws no swatch though its colour has one: a Roster's tile. */
    readonly bare?: boolean | undefined;
}

/** What a builder gives the check. */
export interface ColorByCheck {
    /** Mounts the board, with its app's colourings or with none, and nothing else changed. */
    readonly draw: (listed: boolean) => HTMLElement | Promise<HTMLElement>;
    /** Each colouring to turn on, by its name; what its legend says, in order; and the items it colours. */
    readonly colorings: readonly { readonly key: string; readonly legend: readonly string[]; readonly items: readonly ColoredItem[] }[];
}

/** The control on a board; `null` where it has none. */
export const colorControl = (board: HTMLElement): HTMLElement | null => board.querySelector(`[data-toolbar-item="${COLOR_BY_ITEM}"] [data-color-by-trigger]`);
/** The colours' legend on a board; `null` where it has none. */
export const colorLegend = (board: HTMLElement): HTMLElement | null => board.querySelector("[data-color-legend]");
/** Each entry of the colours' legend, in order. */
export const colorEntries = (board: HTMLElement): HTMLElement[] => [...board.querySelectorAll<HTMLElement>("[data-color-legend] [data-color-entry]")];

/**
 * Turns a colouring on through the control's menu, and closes it.
 *
 * @param board - The builder
 * @param key - The colouring's name; `undefined` for None
 */
export async function turnOn(board: HTMLElement, key: string | undefined): Promise<void> {
    fireEvent.click(colorControl(board)!);
    const choice = await waitFor(() => {
        const found = [...document.querySelectorAll<HTMLElement>("[data-color-choice]")].find((one) => one.getAttribute("data-color-choice") === (key ?? "") && one.closest("[hidden]") === null);
        if (found === undefined) throw new Error(`the menu offers no '${key ?? "None"}'`);
        return found;
    });
    fireEvent.click(choice);
    await waitFor(() => expect(colorControl(board)!.getAttribute("aria-label")).toBe(key === undefined ? "Colour by: none" : `Colour by: ${choice.textContent}`));
    fireEvent.click(colorControl(board)!);
    await waitFor(() => expect(colorControl(board)!.getAttribute("aria-expanded")).toBe("false"));
}

/** What a page makes anew for each element it draws, and says nothing of how it looks. */
const MADE = ["id", "for", "aria-controls", "aria-labelledby", "aria-describedby", "data-ownedby"];

/** An item as it is drawn, whichever board it is on. */
function drawnAs(item: HTMLElement): string {
    const copy = item.cloneNode(true) as HTMLElement;
    for (const el of [copy, ...copy.querySelectorAll("*")]) {
        for (const name of MADE) el.removeAttribute(name);
        // The attribute React leaves, empty, on an element whose last style it took off: no style, as with none written.
        if (el.getAttribute("style") === "") el.removeAttribute("style");
    }
    return copy.outerHTML;
}

/** What an item's element says of its state: every mark on it but its colour's, its styles and its words. */
const stateOf = (item: HTMLElement): string[] => [...item.attributes]
    .filter(({ name }) => (name.startsWith("data-") && !name.startsWith("data-item-") && !MADE.includes(name)) || ["aria-selected", "aria-pressed", "aria-disabled", "disabled"].includes(name))
    .map(({ name, value }) => `${name}=${value}`).sort();

/** How strongly an item shows while an entry is lit: what its dimming is read from, as the page would work it out. */
export function strengthOf(item: HTMLElement): string {
    const own = /^var\((--color-dim[\w-]*), var\(--color-dim, 1\)\)$/.exec(item.style.getPropertyValue("--item-dim"));
    const frame = item.closest<HTMLElement>("[data-color-lit]");
    if (frame === null) return "1";
    return (own === null ? "" : frame.style.getPropertyValue(own[1]!)) || frame.style.getPropertyValue("--color-dim") || "1";
}

/**
 * What a screen reader says of an item after its name: its description, worked
 * out as a browser does — of what its `aria-describedby` names, and of its
 * title only where that says nothing. A plain box has none, whatever its title
 * says: a screen reader reads its text, which is what this gives of one.
 *
 * @param item - The item's element
 * @returns The description, or a plain box's text; empty for none
 */
export function descriptionOf(item: HTMLElement): string {
    // Its role is read of a copy on its own: a role is its element's alone, and a board has too many to read each time.
    const copy = item.cloneNode(false) as HTMLElement, alone = document.createElement("div");
    alone.append(copy);
    const role = Object.entries(getRoles(alone)).find(([, of]) => of.includes(copy))?.[0];
    if (role === undefined) throw new Error(`no screen reader reads ${copy.outerHTML}`);
    if (role === "generic") return textRead(item);
    let description = "";
    queryAllByRole(item.parentElement!, role, { hidden: true, description: (text, of) => { if (Object.is(of, item)) description = text; return true; } });
    return description;
}

/** The text of a plain box as a screen reader reads it: nothing hidden from it. */
function textRead(box: HTMLElement): string {
    const copy = box.cloneNode(true) as HTMLElement;
    for (const hidden of copy.querySelectorAll('[hidden], [aria-hidden="true"]')) hidden.remove();
    return copy.textContent ?? "";
}

/** The item, which a board always draws. */
function itemAt(board: HTMLElement, { name, at }: ColoredItem): HTMLElement {
    const item = at(board);
    if (item === null) throw new Error(`the board draws no '${name}'`);
    return item;
}

/** What a screen reader says of an item after its name, at what it stops at. */
function spokenOf(board: HTMLElement, item: ColoredItem): string {
    const at = itemAt(board, item);
    return descriptionOf(item.spoken?.(at) ?? at);
}

/**
 * Holds a builder to the colours it is given (see the module docs).
 *
 * @param check - Its board, and what each colouring does to its items
 */
export async function checkColorBy({ draw, colorings }: ColorByCheck): Promise<void> {
    const items = colorings.flatMap((one) => one.items);

    const bare = await draw(false);
    expect([colorControl(bare), colorLegend(bare)], "no colourings, and a control or a legend").toEqual([null, null]);
    expect([...bare.querySelectorAll("[data-item-color], [data-item-swatch]")], "no colourings, and a marked item").toEqual([]);
    const plain = items.map((item) => drawnAs(itemAt(bare, item)));

    const board = await draw(true);
    await turnOn(board, undefined);
    expect(colorLegend(board), "None on, and a legend").toBeNull();
    const unchanged = (when: string) => items.forEach((item, i) => expect(drawnAs(itemAt(board, item)), `${item.name}, ${when}`).toBe(plain[i]));
    unchanged("None on, beside a board with no colourings");
    const describes = () => colorings.map((one) => one.items.map((item) => spokenOf(board, item))), described = describes();

    for (const [turn, { key, legend, items: colored }] of colorings.entries()) {
        const states = colored.map((item) => stateOf(itemAt(board, item)));
        await turnOn(board, key);
        await waitFor(() => expect(colorEntries(board).map((entry) => entry.textContent), `${key}'s legend`).toEqual(legend));
        colored.forEach((item, i) => {
            const at = itemAt(board, item), named = `${item.name}, by ${key}`;
            const valued = item.entry !== undefined && item.entry !== UNSET_WORDS;
            const mark = at.getAttribute("data-item-color"), swatch = at.querySelector("[data-item-swatch]");
            // What the legend names Others by.
            expect(at.hasAttribute("data-item-others"), `${named}: marked as one of Others`).toBe(item.entry === OTHERS_WORDS);
            if (!valued) expect([mark, swatch], named).toEqual(["unset", null]);
            else if (item.filled === true) expect([mark, swatch !== null], named).toEqual(["held", item.bare !== true]);
            else {
                expect(["value", "step"], named).toContain(mark);
                expect(swatch !== null, `${named}: its swatch`).toBe(mark === "value" && item.bare !== true);
            }
            expect(stateOf(at), `${named}: the marks of its state`).toEqual(states[i]);
        });
        // What is said of each beside what was: its colour in words, under the colouring's name.
        const label = colorControl(board)!.getAttribute("aria-label")!.replace("Colour by: ", ""), unset = `${label} · ${UNSET_WORDS}`;
        expect(colored.map((item, i) => {
            if (item.unsaid === true) return [item.name, itemAt(board, item).title.split("\n").filter((line) => line.startsWith(`${label} · `)).join("\n")];
            const says = spokenOf(board, item), before = described[turn]![i]!;
            return [item.name, says.startsWith(before) ? says.slice(before.length).trim() : says];
        }), `by ${key}, what a screen reader adds of each item`).toEqual(colored.map(({ name, entry }) => [name,
            entry === undefined ? expect.toBeOneOf(["", unset]) : entry === UNSET_WORDS ? unset : expect.stringContaining(`${label} · `)]));
        for (const entry of colorEntries(board)) {
            fireEvent.pointerEnter(entry);
            for (const item of colored) {
                expect(strengthOf(itemAt(board, item)), `${item.name}, by ${key}, '${entry.textContent}' lit`).toBe(item.entry === entry.textContent ? "1" : "0.22");
            }
            fireEvent.pointerLeave(entry);
            for (const item of colored) expect(strengthOf(itemAt(board, item)), `${item.name}, by ${key}, nothing lit`).toBe("1");
        }
        const [first] = colorEntries(board);
        if (first !== undefined) {
            fireEvent.click(first);
            expect(first.getAttribute("aria-pressed")).toBe("true");
            for (const item of colored) expect(strengthOf(itemAt(board, item)), `${item.name}, '${first.textContent}' held`).toBe(item.entry === first.textContent ? "1" : "0.22");
            fireEvent.click(first);
        }
    }

    await turnOn(board, undefined);
    unchanged("None on again");
    expect(describes(), "None on again, what a screen reader says of each item").toEqual(described);
}

export { OTHERS_WORDS, UNSET_WORDS };
