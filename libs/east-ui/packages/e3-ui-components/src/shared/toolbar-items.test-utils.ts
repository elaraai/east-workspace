/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The checks every builder runs of the app's own items in its toolbar
 * (`toolbarItems`, east-workspace#1844), on e3 itself (test use).
 *
 * Each builder gives one of its examples whose toolbar holds the app's two
 * items, the same two in every builder's: a segmented choice at the row's
 * start — `shift`, named Shift, of Early, Late and Night, Late chosen — and a
 * button at its end — `publish`, Publish plan under a paper plane, off once
 * the chosen shift's plan is published — over a line of the page's own that
 * says what they changed (`Planning the late shift · last published: none`).
 *
 * - {@link itemsPlaced}: the choice follows the builder's title, or leads a
 *   row with none; the button and More follow the builder's own items, before
 *   the Elara eye and the history — and whatever of the builder's own follows
 *   the history, as the Roster's Publish does, still ends the row; each is
 *   drawn with the builders' own parts; their steps stand in the ladder where
 *   the builder says, and their last, into More, ends the row's floor.
 * - {@link itemsAct}: a pick writes the page's shift and a press publishes
 *   it, the button off once it has.
 * - {@link itemsFold}: a row short of room folds the choice to its chip,
 *   named by what it chooses, and the button to its icon, named by its label,
 *   each still doing what it does; at the row's floor both leave for More,
 *   whose lines do what the controls do, off where they are off; and with
 *   room again they are back, More gone.
 * - {@link itemsOnPhone}: a phone's row holds More in their place — after the
 *   builder's own controls that keep their place there, before its others, the
 *   whole row as the builder says it — its lines in a view over the frame.
 *
 * The parts the checks are made of — the layouts, More, a menu's lines and a
 * pick of one — are exported for a builder's test of items the shared two do
 * not cover (the Record's six, one of each kind).
 *
 * A builder given no item keeps its own row: east-ui-components'
 * `toolbar/app-items.dom.test.tsx` holds that, with where each item is placed
 * and how More folds, over the toolbar alone.
 *
 * jsdom lays nothing out: the widths are stand-ins, one model through every
 * layout — the toolbar keeps each form's width as it measured it — in which
 * the app's two items in their widest forms are wider than a folded row, and
 * every other item is 60px in whatever form it shows
 * (`toolbar-layout.test-utils.ts`).
 *
 * @packageDocumentation
 */

import { expect } from "vitest";
import { fireEvent, waitFor, type RenderResult } from "@testing-library/react";
import { faIcons } from "@elaraai/east-ui-components/testing";
import { act, settle, slot } from "../e3-web-mount.test-utils.js";
import { DESKTOP, DESKTOP_FRAME, ITEM, atPhone, box, layOut, phone, rowOf, shownOf } from "./toolbar-layout.test-utils.js";

/** What a builder gives the checks. */
export interface ToolbarItemsExample {
    /** Mounts the builder's example whose toolbar holds the app's two items. */
    readonly mount: () => Promise<RenderResult>;
    /** The key of the builder's title item, where its row has one: the app's start items follow it. None, they lead the row. */
    readonly title?: string | undefined;
    /**
     * The row's ladder from the app's first step on, as the toolbar names a step (`history>1`: the history's step to its
     * form 1): the app's two, and what folds after them.
     */
    readonly ladderEnd: readonly string[];
    /**
     * The builder's own controls a phone's row draws before More, by their items' keys, in the row's order: those that
     * keep their place there. None, More leads the row.
     */
    readonly phoneBefore: readonly string[];
    /** The builder's own controls a phone's row draws after More, by their items' keys, in the row's order. */
    readonly phoneAfter: readonly string[];
    /**
     * The builder's own items that follow the history, by their keys, in the row's order — the Roster's Publish: they
     * end the row still, after the app's button, More, the eye and the history. None, the history ends the row.
     */
    readonly after?: readonly string[] | undefined;
}

/** What the button's tooltip says, and its line's in More. */
const TOOLTIP = "Publish the chosen shift's plan to the floor";

/** The keys of the items the app's end items stand before: the Elara eye's and the history's. */
const LAST = new Set(["optimise", "history"]);

/** The app's two items in their widest forms: wider than a folded row. */
const WIDE = 5000;
/** A row with room for every item in its widest form. */
const ROOMY_ROW = 50_000;
/** A row a pixel short of either of the app's items in its widest form: the ladder folds both, and stops there. */
const FOLDED_ROW = WIDE - 1;
/**
 * A row with room for one item alone: the app's two never fit it folded, however few items the builder's own row holds —
 * a Plan of rows of its own has no rail and no history — so the whole ladder and every rung of the floor apply.
 */
const FLOOR_ROW = ITEM;

/** Whether a toolbar item shows one of the app's two in its widest form: the choice's strip, or the button with its words. */
const widest = (item: Element) => item.querySelector("[data-app-seg], [data-app-button]:not([aria-label])") !== null;

/** A desktop's frame over a row of a width: each of the app's items 5,000px in its widest form, every other item 60px. */
const laid = (row: number) => layOut((el) => (
    el.hasAttribute("data-builder-frame") ? box(DESKTOP_FRAME) : el.hasAttribute("data-toolbar") ? box(row)
        : el.hasAttribute("data-toolbar-item") ? box(widest(el) ? WIDE : ITEM) : undefined
), DESKTOP);

/** Room for everything. */
export const atRoomy = () => laid(ROOMY_ROW);
/** Short of the app's items whole: the ladder applies up to their steps — and an item with no narrower form, a button with no icon, takes the app's items to the floor with room to spare. */
export const atFolded = () => laid(FOLDED_ROW);
/** The row at its floor: the whole ladder and every rung of the floor apply. */
export const atFloor = () => laid(FLOOR_ROW);

/** The page's line, as it reads: the shift it plans, and the shift whose plan was last published. */
function page(container: HTMLElement): [planned: string, published: string] {
    const said = /Planning the (early|late|night) shift · last published: (none|early|late|night)/.exec(container.textContent ?? "");
    if (said === null) throw new Error("the page's line says no shift");
    return [said[1]!, said[2]!];
}

/** Waits for the page's line to read a shift planned and a shift published. */
const pageReads = (container: HTMLElement, planned: string, published: string) =>
    waitFor(() => expect(page(container), "the page's line").toEqual([planned, published]));

/** The builder's toolbar. */
export const bar = (container: HTMLElement) => slot(container, "toolbar");

/** The choice's strip in the row. */
const strip = (container: HTMLElement) => bar(container).querySelector<HTMLElement>('[data-app-seg="shift"]');
/** The strip's options, as they read, and which is chosen. */
const stripReads = (container: HTMLElement) =>
    [...(strip(container)?.querySelectorAll('[role="radio"]') ?? [])].map((radio) => `${radio.getAttribute("aria-checked") === "true" ? "●" : "○"} ${radio.textContent}`);
/** An option of the strip, by its words. */
function option(container: HTMLElement, name: string): HTMLElement {
    const found = [...(strip(container)?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])].find((radio) => radio.textContent === name);
    if (found === undefined) throw new Error(`the strip offers no ${name}`);
    return found;
}
/** The choice's chip in the row. */
const chip = (container: HTMLElement) => bar(container).querySelector<HTMLElement>('[data-app-segmenu="shift"]');
/** The button in the row, in either form. */
const button = (container: HTMLElement) => bar(container).querySelector<HTMLButtonElement>('[data-app-button="publish"]');
/** More in the row. */
export const more = (container: HTMLElement) => bar(container).querySelector<HTMLElement>("[data-toolbar-more]");

/** The button as it reads: its words, its name where it has one, its paper planes, and whether it is off. */
const buttonReads = (container: HTMLElement) => {
    const found = button(container);
    return found === null ? null : { words: found.textContent, name: found.getAttribute("aria-label"), planes: faIcons(found, "paper-plane").length, off: found.disabled };
};

/** Presses a control as a pointer does, and lets what it starts settle. */
async function press(el: Element): Promise<void> {
    await act(async () => { fireEvent.mouseDown(el, { button: 0 }); fireEvent.click(el); });
    await settle();
}

/** The menu open now. */
const openMenu = () => document.querySelector<HTMLElement>('[role="menu"][data-state="open"]');

/** Opens a menu from its trigger, once its lines show. */
export async function open(trigger: HTMLElement): Promise<void> {
    await act(async () => { fireEvent.click(trigger); });
    await waitFor(() => expect(openMenu()?.querySelectorAll('[role="menuitem"], [role="menuitemradio"]').length ?? 0, "the menu's lines").toBeGreaterThan(0));
}

/**
 * The open menu, a line each as it reads: a choice's name, each of its options (the chosen one filled), the rule between
 * the row's two ends, a button's words; `(off)` after a line that is off.
 */
export function lines(): string[] {
    const menu = openMenu();
    if (menu === null) return [];
    return [...menu.querySelectorAll('[data-part="item-group-label"], [role="menuitemradio"], [role="separator"], [role="menuitem"]')].map((el) => {
        if (el.getAttribute("role") === "separator") return "—";
        if (el.getAttribute("data-part") === "item-group-label") return `${el.textContent}:`;
        const off = el.hasAttribute("data-disabled") ? " (off)" : "";
        if (el.getAttribute("role") === "menuitemradio") return `${el.getAttribute("aria-checked") === "true" ? "●" : "○"} ${el.textContent}${off}`;
        return `${el.textContent}${off}`;
    });
}

/** A line of the open menu, by its words. */
export function line(name: string): HTMLElement {
    const found = [...(openMenu()?.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]') ?? [])].find((el) => el.textContent === name);
    if (found === undefined) throw new Error(`the open menu lists no ${name}`);
    return found;
}

/** Chooses a line of the open menu as a pointer does — pressed on it, then its click — and lets what it starts settle. */
async function choose(name: string): Promise<void> {
    const item = line(name);
    await act(async () => { fireEvent.pointerDown(item); });
    await act(async () => { fireEvent.click(item); });
    await settle();
}

/** Chooses a line that is on, and waits for its menu to go: the next open waits for this close. */
export async function pick(name: string): Promise<void> {
    await choose(name);
    await waitFor(() => expect(openMenu(), "the menu closed").toBeNull());
}

/**
 * The app's items stand in their places and are drawn with the builders' own parts: the choice after the builder's
 * title — leading a row with none — the button and More after the builder's own items, before the Elara eye and the
 * history — which end the row, with what of the builder's own follows them; their steps in the ladder where the builder
 * says, and their last, into More, the end of the row's floor.
 *
 * @param given - The builder's example, its title's key, its ladder's end and its own items that follow the history
 */
export async function itemsPlaced(given: ToolbarItemsExample): Promise<void> {
    const { container } = await given.mount();
    await atRoomy();
    const row = rowOf(container);
    expect(row.items.filter((key) => key.startsWith("app.")), "the app's items, More the last").toEqual(["app.item.shift", "app.item.publish", "app.more"]);
    expect(row.items.indexOf("app.item.shift"), "the choice after the title, or leading the row").toBe(given.title === undefined ? 0 : row.items.indexOf(given.title) + 1);
    expect(given.title === undefined || row.items.includes(given.title), "the row holds the title the builder names").toBe(true);
    expect(row.items.slice(row.items.indexOf("app.item.publish")), "the button and More before the eye and the history, which end the row with what of the builder's own follows them")
        .toEqual(["app.item.publish", "app.more", ...row.items.filter((key) => LAST.has(key)), ...(given.after ?? [])]);
    // With room, each is drawn whole and More is not drawn.
    expect(shownOf(container).filter((key) => key.startsWith("app.")), "drawn with room").toEqual(["app.item.shift", "app.item.publish"]);
    expect([strip(container)?.getAttribute("role"), strip(container)?.getAttribute("aria-label"), stripReads(container)], "the choice's strip")
        .toEqual(["radiogroup", "Shift", ["○ Early", "● Late", "○ Night"]]);
    expect(buttonReads(container), "the button with its words").toEqual({ words: "Publish plan", name: null, planes: 1, off: false });
    expect([chip(container), more(container)], "no chip and no More with room").toEqual([null, null]);
    // The ladder: nothing of the app's before its first step, then what the builder says; the floor ends with More's rung.
    const first = row.ladder.findIndex((step) => step.startsWith("app."));
    expect(row.ladder.slice(first), "the ladder from the app's first step").toEqual(given.ladderEnd);
    expect(row.floor.slice(-3), "the floor's last rung").toEqual(["app.item.shift>2", "app.item.publish>2", "app.more>1"]);
}

/**
 * The app's items do what the page gives them: a pick writes the page's shift, a press publishes the shift chosen, and
 * the button is off once it has, on again at another shift.
 *
 * @param given - The builder's example
 */
export async function itemsAct(given: ToolbarItemsExample): Promise<void> {
    const { container } = await given.mount();
    await atRoomy();
    expect(page(container), "the page as it opens").toEqual(["late", "none"]);
    await press(option(container, "Night"));
    await pageReads(container, "night", "none");
    expect(stripReads(container), "the strip after the pick").toEqual(["○ Early", "○ Late", "● Night"]);
    await press(button(container)!);
    await pageReads(container, "night", "night");
    await waitFor(() => expect(button(container)?.disabled, "the button off once the chosen shift is published").toBe(true));
    // Off, a press does nothing.
    await press(button(container)!);
    expect(page(container), "the page after a press of the button off").toEqual(["night", "night"]);
    await press(option(container, "Early"));
    await pageReads(container, "early", "night");
    await waitFor(() => expect(button(container)?.disabled, "the button on at another shift").toBe(false));
}

/**
 * A row short of room folds the app's items with the builder's own — the choice to its chip, named by what it chooses,
 * the button to its icon, named by its label — each still doing what it does; at the row's floor both leave for More,
 * before the eye and the history, whose lines do what the controls do, off where they are off; and with room again they
 * are back in the row, More gone.
 *
 * @param given - The builder's example
 */
export async function itemsFold(given: ToolbarItemsExample): Promise<void> {
    const { container } = await given.mount();
    await atFolded();
    expect(shownOf(container).filter((key) => key.startsWith("app.")), "folded, both in the row and no More").toEqual(["app.item.shift", "app.item.publish"]);
    expect([strip(container), more(container)], "no strip and no More folded").toEqual([null, null]);
    expect([chip(container)?.getAttribute("aria-label"), chip(container)?.textContent], "the chip, named by what it chooses").toEqual(["Shift: Late", "Late"]);
    expect(buttonReads(container), "the button as its icon, named by its label").toEqual({ words: "", name: "Publish plan", planes: 1, off: false });
    // The chip's menu picks, and the icon presses.
    await open(chip(container)!);
    expect(lines(), "the chip's menu").toEqual(["Early", "Late", "Night"]);
    await pick("Night");
    await pageReads(container, "night", "none");
    await waitFor(() => expect(chip(container)?.getAttribute("aria-label"), "the chip after the pick").toBe("Shift: Night"));
    await press(button(container)!);
    await pageReads(container, "night", "night");
    await waitFor(() => expect(buttonReads(container), "the icon off once the chosen shift is published").toEqual({ words: "", name: "Publish plan", planes: 1, off: true }));

    // The floor: both leave for More, which stands before the eye and the history.
    await atFloor();
    const shown = shownOf(container);
    expect(shown.filter((key) => key.startsWith("app.")), "at the floor, More alone").toEqual(["app.more"]);
    expect(shown.slice(shown.indexOf("app.more") + 1).filter((key) => !LAST.has(key)), "nothing after More but the eye and the history").toEqual([]);
    expect([chip(container), button(container)], "no chip and no button at the floor").toEqual([null, null]);
    const trigger = more(container)!;
    expect([trigger.getAttribute("aria-label"), trigger.textContent, faIcons(trigger, "ellipsis").length], "More, an ellipsis named More").toEqual(["More", "", 1]);
    await open(trigger);
    expect(lines(), "More's lines, the button off as in the row").toEqual(["Shift:", "○ Early", "○ Late", "● Night", "—", "Publish plan (off)"]);
    expect([faIcons(line("Publish plan"), "paper-plane").length, line("Publish plan").getAttribute("title")], "the button's line: its icon and its tooltip").toEqual([1, TOOLTIP]);
    // Off, its line does nothing and More stays open; an option picks, and the button's line is on again.
    await choose("Publish plan");
    expect([page(container), openMenu() === null], "after the line that is off").toEqual([["night", "night"], false]);
    await pick("Early");
    await pageReads(container, "early", "night");
    await open(more(container)!);
    expect(lines(), "More's lines after the pick").toEqual(["Shift:", "● Early", "○ Late", "○ Night", "—", "Publish plan"]);
    await pick("Publish plan");
    await pageReads(container, "early", "early");

    // Room again: both back in the row as the page has them, and More gone.
    await atRoomy();
    expect(shownOf(container).filter((key) => key.startsWith("app.")), "with room again").toEqual(["app.item.shift", "app.item.publish"]);
    expect(stripReads(container), "the strip, back").toEqual(["● Early", "○ Late", "○ Night"]);
    expect(buttonReads(container), "the button, back").toEqual({ words: "Publish plan", name: null, planes: 1, off: true });
    expect(more(container), "no More with room").toBeNull();
}

/**
 * A phone's row holds More in the app's items' place — after the builder's own controls that keep their place there,
 * before its others, and nothing else in the row; its lines are a view over the frame, headed More, and do what the
 * controls do; a desktop's frame again has them back in the row.
 *
 * @param given - The builder's example, and its own controls a phone's row draws before More and after it
 */
export async function itemsOnPhone(given: ToolbarItemsExample): Promise<void> {
    const { container } = await given.mount();
    await atPhone();
    expect(phone(container), "a phone's frame").toBe(true);
    expect(bar(container).querySelector("[data-app-seg], [data-app-segmenu], [data-app-button]"), "none of the app's items in a phone's row").toBeNull();
    expect(shownOf(container), "a phone's row: the builder's controls that keep their place, More, then its others")
        .toEqual([...given.phoneBefore, "app.more", ...given.phoneAfter]);
    const trigger = more(container)!;
    expect([trigger.getAttribute("aria-label"), faIcons(trigger, "ellipsis").length], "More, an ellipsis named More").toEqual(["More", 1]);
    // Its lines are a view over the frame.
    await open(trigger);
    const view = () => slot(container, "overlay").querySelector<HTMLElement>("[data-frame-layer]");
    expect(view()?.querySelector("[data-frame-layer-head]")?.textContent, "the view's head").toBe("More");
    expect(view()?.contains(openMenu()), "the lines in the frame's view").toBe(true);
    expect(lines(), "More's lines").toEqual(["Shift:", "○ Early", "● Late", "○ Night", "—", "Publish plan"]);
    await pick("Night");
    await pageReads(container, "night", "none");
    expect(view(), "the view gone after a pick").toBeNull();
    await open(more(container)!);
    await pick("Publish plan");
    await pageReads(container, "night", "night");
    // Open once more: the button's line is off; Back closes the view.
    await open(more(container)!);
    expect(lines(), "More's lines once published").toEqual(["Shift:", "○ Early", "○ Late", "● Night", "—", "Publish plan (off)"]);
    await press(view()!.querySelector<HTMLElement>("[data-frame-view-back]")!);
    await waitFor(() => expect(view(), "the view gone after Back").toBeNull());

    // A desktop's frame again: both back in the row.
    await atRoomy();
    expect(phone(container), "a desktop's frame again").toBe(false);
    expect(stripReads(container), "the strip, back").toEqual(["○ Early", "○ Late", "● Night"]);
    expect(buttonReads(container), "the button, back").toEqual({ words: "Publish plan", name: null, planes: 1, off: true });
    expect(more(container), "no More in a desktop's row with room").toBeNull();
}
