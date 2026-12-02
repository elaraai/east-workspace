/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The checks every builder runs of its author leaving Search Records out of
 * its toolbar (`searchRecords={false}`, #1885), on e3 itself (test use).
 *
 * Each builder gives two of its examples, alike but for the prop: one that
 * leaves it as it is, one that turns it off. The checks look at the toolbar
 * at three widths — a desktop's (the frame 1200px, every row room for what
 * it holds), the row at its floor (each row 200px and each item 60px, as
 * `toolbarAtFloor` lays it, so every step of the ladder and every rung of the
 * floor apply) and a phone's frame (390px, the frame's phone form, where
 * Search Records is a button that opens a view of its own) — and search as a
 * person does: ⌘F in the builder's frame, the key a builder that takes one
 * hands to its search, else the shared route a host's key goes by
 * (`focusKeySearch`), then a key typed wherever the keyboard landed in a
 * search box.
 *
 * - {@link searchShown}: left as it is, the box is in the row, its icon at the
 *   floor and its button in a phone's row, and a key typed is sought through
 *   e3 — a key search for what was typed, or, where the builder seeks among
 *   rows it holds whole, a read of the rows it lists — which is what the last
 *   check looks for, so it would find one.
 * - {@link searchLeftOut}: turned off, no form of it is drawn at any width —
 *   no item, no box, no icon, no phone button or view — and every other item
 *   of the row stands where it stands with nothing to search: the row's items
 *   in their order, and the ladder and the floor each step in its order, as
 *   the example's with the prop left as it is lists them, less Search
 *   Records' own steps and those that fold into its View.
 * - {@link searchAsksNothing}: turned off, a search made at each width finds
 *   no box to type into and opens none, and nothing typed is sought through
 *   e3.
 *
 * jsdom lays nothing out: the widths are stand-ins over what the harness
 * measures, or over jsdom's own measures where it measures nothing (the
 * Plan's, the Flowchart's), and go with the test, as every measure does.
 *
 * @packageDocumentation
 */

import { expect, vi } from "vitest";
import { fireEvent, waitFor, type RenderResult } from "@testing-library/react";
import { focusKeySearch } from "@elaraai/east-ui-components";
import { rowKeysOf, type E3Request } from "../e3-web.test-utils.js";
import { act, settle, slot, width, type E3Harness } from "../e3-web-mount.test-utils.js";

/** What a builder gives the checks. */
export interface SearchRecordsExamples {
    /** The file's harness: what the checks read the builder's requests from. */
    readonly h: E3Harness;
    /** Mounts the builder's example that leaves `searchRecords` as it is. */
    readonly shown: () => Promise<RenderResult>;
    /** Mounts the same example with `searchRecords={false}`. */
    readonly leftOut: () => Promise<RenderResult>;
    /** What a person types into the box: the start of a key the builder's records hold. */
    readonly typed: string;
    /**
     * The steps of other items that fold into Search Records' View, as the toolbar names a step (`zoom>1`: the zoom's
     * step to its form 1) — steps a row with nothing to search has not, there being no View. None unless given.
     */
    readonly intoView?: readonly string[] | undefined;
}

/** A desktop's main, as the harness lays it before each test. */
const DESKTOP = 900;
/** A desktop's frame: what a frame measured at a phone's width is measured at again, a frame keeping what it last measured. */
const DESKTOP_FRAME = 1200;
/** A phone's frame: the builder's frame, and its main, at a phone's width. */
const PHONE = 390;
/** Each toolbar item, in whatever form it shows, as the row's floor lays it and a desktop's does. */
const ITEM = 60;
/** The row at its floor: narrower than its items in any form. */
const FLOOR_ROW = 200;
/** A desktop's row: room for every item in its widest form. */
const ROOMY_ROW = 4000;

/** A box of a width, 28px tall, at the page's corner. */
const box = (px: number): DOMRect => ({ x: 0, y: 0, top: 0, left: 0, right: px, bottom: 28, width: px, height: 28, toJSON() {} }) as DOMRect;

/** An element's box, as it is measured. */
type Measure = (this: Element) => DOMRect;

/** What each test's measures were before a layout here was laid over them, by the measure's spy: the harness's own, or jsdom's. */
const measuredBefore = new WeakMap<object, Measure>();

/**
 * Lays the page out with what `over` says of an element in place of what the harness measures — or of jsdom's own
 * measures, where the harness measures nothing — tells the page's watchers of it as a resize does, main `main` px wide,
 * and settles. Each layout replaces the last: it lies over the measures as they were before the first.
 *
 * @param over - An element's box, where the layout says one; `undefined` for any other
 * @param main - Main's width, in px
 */
async function layOut(over: (el: Element) => DOMRect | undefined, main: number): Promise<void> {
    const rect = Element.prototype.getBoundingClientRect;
    const spy = vi.isMockFunction(rect) ? vi.mocked(rect) : vi.spyOn(Element.prototype, "getBoundingClientRect");
    const base = measuredBefore.get(spy) ?? spy.getMockImplementation() ?? rect;
    measuredBefore.set(spy, base);
    spy.mockImplementation(function (this: Element) { return over(this) ?? base.call(this); });
    await width(main);
}

/**
 * A desktop's width: the builder's frame 1200px wide and every toolbar row room for what it holds — a frame or a row
 * not laid out keeps what it last measured, a phone's or the floor's too — and main 900px.
 */
const atDesktop = () => layOut((el) => (
    el.hasAttribute("data-builder-frame") ? box(DESKTOP_FRAME) : el.hasAttribute("data-toolbar") ? box(ROOMY_ROW) : el.hasAttribute("data-toolbar-item") ? box(ITEM) : undefined
), DESKTOP);

/** The row at its floor, at a desktop's width: every toolbar row 200px wide and each of its items 60px, as `toolbarAtFloor` lays them. */
const atFloor = () => layOut((el) => (el.hasAttribute("data-toolbar") ? box(FLOOR_ROW) : el.hasAttribute("data-toolbar-item") ? box(ITEM) : undefined), DESKTOP);

/** A phone's frame: the builder's frame 390px wide, and its main. */
const atPhone = () => layOut((el) => (el.hasAttribute("data-builder-frame") ? box(PHONE) : undefined), PHONE);

/** The widths the checks look at, by name. */
const WIDTHS: ReadonlyArray<readonly [string, () => Promise<void>]> = [["a desktop's", atDesktop], ["the floor's", atFloor], ["a phone's", atPhone]];

/** The search box the keyboard is in: its input, wherever the box stands — the row, its icon's popover, a phone's view. */
function searchInput(): HTMLInputElement | undefined {
    const active = document.activeElement;
    return active instanceof HTMLInputElement && active.closest("[data-part='dataset-key-search']") !== null ? active : undefined;
}

/**
 * Searches as a person does: ⌘F in the builder's frame — the key a builder that takes one hands to its search — else
 * the shared route a host's key goes by (`focusKeySearch`: the box focused, or its icon's popover opened); then, where
 * the keyboard landed in a search box, the text typed into it.
 *
 * @param container - What the builder rendered into
 * @param typed - What is typed
 * @returns Whether a search box took the text
 */
async function search(container: HTMLElement, typed: string): Promise<boolean> {
    const frame = container.querySelector<HTMLElement>("[data-builder-frame]")!;
    await act(async () => { fireEvent.keyDown(frame, { key: "f", metaKey: true }); });
    await settle();
    if (searchInput() === undefined) {
        await act(async () => { focusKeySearch(slot(container, "toolbar")); });
        await settle();
    }
    const input = searchInput();
    if (input === undefined) return false;
    await act(async () => { fireEvent.input(input, { target: { value: typed } }); });
    await settle();
    return true;
}

/**
 * The requests that sought what was typed through e3, or read what a search of it lists: a key search, alone or one of
 * a batch's, for a key or a prefix whose text starts with it, or a read of rows by key — the rows a list shows, read for
 * what hides them, where the builder holds its source's rows whole and seeks among them (the Roster's people) — of a
 * key that does; each as it was typed, or as East prints a String. A range is a window's, or a narrowing's, whatever its
 * bounds' digits: never a search's for what was typed here.
 *
 * @param h - The file's harness
 * @param typed - What was typed
 * @returns Each such request, in order
 */
function sought(h: E3Harness, typed: string): E3Request[] {
    const starts = (text: string) => text.startsWith(typed) || text.startsWith(`"${typed}`);
    return h.requests().filter((request) => rowKeysOf(request).some(starts) || (request.kind === "find" && request.searches.some((search) => (
        ("key" in search && starts(search.key)) || ("prefix" in search && search.prefix !== undefined && starts(search.prefix))
    ))));
}

/** Search Records' item in the toolbar's row, in whatever form it takes. */
const seekItem = (container: HTMLElement) => slot(container, "toolbar").querySelector<HTMLElement>("[data-toolbar-item='seek']");

/** Any form of Search Records the page draws: its item, its box, its icon or button, its popover or a phone's view. */
const anySearch = () => document.querySelector("[data-toolbar-item='seek'], [data-key-search], [data-part='dataset-key-search']");

/** Whether the builder's frame is in its phone's form. */
const phone = (container: HTMLElement) => container.querySelector("[data-builder-frame][data-phone]") !== null;

/** The toolbar's row as it lists itself: its items in order, by key — those it hides too — and its ladder's and its floor's steps, in order. */
function rowOf(container: HTMLElement): { items: string[]; ladder: string[]; floor: string[] } {
    const row = slot(container, "toolbar").querySelector("[data-toolbar]");
    if (row === null) throw new Error("the builder's toolbar draws no row");
    const steps = (name: string) => (row.getAttribute(name) ?? "").split(" ").filter((step) => step !== "");
    return {
        items: (row.getAttribute("data-toolbar-state") ?? "").split(";").map((item) => item.split("=")[0]!),
        ladder: steps("data-toolbar-ladder"),
        floor: steps("data-toolbar-floor"),
    };
}

/**
 * Left as it is, Search Records is in the toolbar at every width — its box in the row, its icon at the row's floor and
 * its button in a phone's row — and a key typed into it is sought through e3, or what it lists read there, as
 * {@link searchAsksNothing} looks for it.
 *
 * @param given - The builder's examples, and what a person types
 */
export async function searchShown(given: SearchRecordsExamples): Promise<void> {
    const { container } = await given.shown();
    await settle();
    expect(seekItem(container)?.querySelector("[data-key-search='box'] [data-part='dataset-key-search']"), "the box in a desktop's row").not.toBeNull();
    await atFloor();
    expect(seekItem(container)?.querySelector("[data-key-search='icon']"), "the icon at the row's floor").not.toBeNull();
    await atPhone();
    expect(phone(container), "a phone's frame").toBe(true);
    expect(seekItem(container)?.querySelector("[data-key-search='icon']"), "the button in a phone's row").not.toBeNull();
    await atDesktop();
    expect(phone(container), "a desktop's frame again").toBe(false);
    expect(sought(given.h, given.typed), "nothing typed is sought before a search").toEqual([]);
    expect(await search(container, given.typed), "a search box takes what is typed").toBe(true);
    await waitFor(() => expect(sought(given.h, given.typed).length, "what is typed is sought through e3").toBeGreaterThan(0), { timeout: 10_000 });
}

/**
 * Turned off, Search Records is drawn at no width — no item, box, icon, phone button or view — and every other item of
 * the toolbar stands where it stands with nothing to search: the row's items in their order, and the ladder and the
 * floor each step in its order, as the example left as it is lists them, less Search Records' own steps and those that
 * fold into its View.
 *
 * @param given - The builder's examples, and the steps that fold into Search Records' View
 */
export async function searchLeftOut(given: SearchRecordsExamples): Promise<void> {
    const shown = await given.shown();
    await settle();
    const withSearch = rowOf(shown.container);
    expect(withSearch.items, "the example left as it is holds Search Records").toContain("seek");
    shown.unmount();
    const { container } = await given.leftOut();
    await settle();
    const intoView = new Set(given.intoView ?? []);
    const without = (steps: readonly string[]) => steps.filter((step) => !step.startsWith("seek>") && !intoView.has(step));
    expect(rowOf(container), "every other item where it stands with nothing to search").toEqual({
        items: withSearch.items.filter((item) => item !== "seek"),
        ladder: without(withSearch.ladder),
        floor: without(withSearch.floor),
    });
    for (const [name, at] of WIDTHS) {
        await at();
        expect(anySearch(), `no Search Records at ${name} width`).toBeNull();
    }
    expect(phone(container), "a phone's frame").toBe(true);
}

/**
 * Turned off, a search made at each width — a desktop's, the row's floor, a phone's — finds no search box to type into,
 * opens none, and nothing typed is sought through e3, from the mount on.
 *
 * @param given - The builder's examples, and what a person types
 */
export async function searchAsksNothing(given: SearchRecordsExamples): Promise<void> {
    const { container } = await given.leftOut();
    await settle();
    for (const [name, at] of WIDTHS) {
        await at();
        expect(await search(container, given.typed), `no search box takes what is typed at ${name} width`).toBe(false);
        await settle();
        expect(anySearch(), `no Search Records opened at ${name} width`).toBeNull();
        expect(sought(given.h, given.typed), `nothing sought through e3 at ${name} width`).toEqual([]);
    }
    expect(phone(container), "a phone's frame").toBe(true);
}
