/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The key search as one item of a builder's toolbar (#1193): the search box,
 * folding at its rank to its icon, which opens the same box in the edit
 * popover with the focus in its input; while a query stands the item keeps
 * its form while anything else in the row can fold, and once nothing else can
 * folds to its icon, the very box — its query and its matches — in the popover
 * its icon opens (ruled 26 Oct 2026, "Find folds"); and a search keyed afresh
 * lets it go. jsdom lays nothing out, so
 * widths are stubbed from the form each item shows: the box 200px, the icon
 * 44; a peer item 300, or 100 once folded; the gap 10px. The icon is Font
 * Awesome's magnifying glass and its caret (#1263).
 */

import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChakraProvider } from "@chakra-ui/react";
import { toEastTypeValue, StringType } from "@elaraai/east";
import type { ReactNode } from "react";
import { system } from "../../theme/index.js";
import { faIcons } from "../../testing/icons.js";
import { underLoad } from "../../testing/typing.js";
import { Toolbar, type ToolbarItem } from "../../toolbar/index.js";
import { focusKeySearch, useKeySearchToolbarItem, type KeySearchSource, type KeySearchToolbarOptions } from "./toolbar-item.js";

afterEach(cleanup);

// jsdom lacks ResizeObserver; the toolbar and Ark's positioner observe through it.
class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }

/** The stubbed layout: the toolbar row's box. */
const row = { px: 0 };

function widthOf(el: Element): number {
    if (el.hasAttribute("data-toolbar")) return row.px;
    switch (el.getAttribute("data-toolbar-item")) {
        case "seek": return el.querySelector('[data-key-search="icon"]') !== null ? 44 : 200;
        case "peer": return el.querySelector('[data-peer="short"]') !== null ? 100 : 300;
        default: return 0;
    }
}

const originalRect = Element.prototype.getBoundingClientRect;
const originalRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
beforeAll(() => {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;
    Element.prototype.getBoundingClientRect = function (this: Element) {
        const width = widthOf(this);
        return { x: 0, y: 0, left: 0, top: 0, width, height: 30, right: width, bottom: 30, toJSON() { return {}; } } as DOMRect;
    };
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element, pseudo?: string | null) => {
        const style = computed(el, pseudo);
        if (!el.hasAttribute("data-toolbar")) return style;
        return new Proxy(style, { get: (target, prop) => (prop === "columnGap" ? "10px" : Reflect.get(target, prop)) });
    });
});
afterAll(() => {
    Element.prototype.getBoundingClientRect = originalRect;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = originalRO;
    vi.restoreAllMocks();
});

/** A keyed source's search over three String keys from row 100, every call recorded. */
function search(resetKey = "r1"): KeySearchSource & { jumps: number[]; clears: number[] } {
    const jumps: number[] = [];
    const clears: number[] = [];
    return {
        resetKey,
        keyType: toEastTypeValue(StringType),
        find: async () => ({ found: true, row: 100, count: 3 }),
        listRange: async (from: number, limit: number) => Array.from({ length: Math.min(limit, 3) }, (_x, i) => `key-${from + i}`),
        jump: (r: number) => { jumps.push(r); },
        clear: () => { clears.push(1); },
        jumps,
        clears,
    };
}

/** A collection's own item, which folds first. */
const PEER: ToolbarItem = { key: "peer", forms: [<span data-peer="long" />, <span data-peer="short" />], rank: 5 };

/** The search's step folds at 20, after the peer's. */
const OPTIONS: KeySearchToolbarOptions = { rank: 20, label: "Find a job" };

function Bar({ source, options }: { source: KeySearchSource | undefined; options: KeySearchToolbarOptions }) {
    const item = useKeySearchToolbarItem(source, options);
    return <Toolbar items={[PEER, item]} />;
}

const wrap = (node: ReactNode) => <ChakraProvider value={system}>{node}</ChakraProvider>;

function mount(px: number, source: KeySearchSource | undefined, options: KeySearchToolbarOptions = OPTIONS) {
    row.px = px;
    const view = render(wrap(<Bar source={source} options={options} />));
    return {
        ...view,
        /** The search item's form, as the toolbar says it chose it. */
        form: () => view.container.querySelector('[data-toolbar-item="seek"]')?.getAttribute("data-toolbar-form") ?? null,
        /** Renders again at another row width, as a resize does. */
        resize: (to: number, next: KeySearchSource | undefined = source) => {
            row.px = to;
            view.rerender(wrap(<Bar source={next} options={options} />));
        },
    };
}

test("no search is no item", () => {
    const { result } = renderHook(() => useKeySearchToolbarItem(undefined, OPTIONS), { wrapper: ({ children }) => wrap(children) });
    expect(result.current).toBeUndefined();
});

test("the item is keyed seek, on the side it is given, its one step at its rank — the default rank and words when none are given", () => {
    const given = renderHook(() => useKeySearchToolbarItem(search(), { ...OPTIONS, side: "end" }), { wrapper: ({ children }) => wrap(children) });
    expect({ key: given.result.current?.key, side: given.result.current?.side, forms: given.result.current?.forms.length, rank: given.result.current?.rank })
        .toEqual({ key: "seek", side: "end", forms: 2, rank: 20 });
    cleanup();
    const view = mount(44, search(), {});
    expect(view.container.querySelector('[data-key-search="icon"]')?.getAttribute("aria-label")).toBe("Search Records");
    const plain = renderHook(() => useKeySearchToolbarItem(search()), { wrapper: ({ children }) => wrap(children) });
    expect(plain.result.current?.rank).toBe(100);
});

test("drawn again with the same search and words, the item is the very item: a builder drawn again as each window lands hands its toolbar the same one, which draws and measures nothing again for it (#1398, CL9)", () => {
    const source = search();
    const { result, rerender } = renderHook(({ given }) => useKeySearchToolbarItem(given, { rank: 20, label: "Find a job" }),
        { wrapper: ({ children }) => wrap(children), initialProps: { given: source } });
    const first = result.current;
    expect(first?.key).toBe("seek");
    rerender({ given: source });
    rerender({ given: source });
    expect(result.current).toBe(first);
    // A search keyed afresh is another item: its box starts empty.
    rerender({ given: search("r2") });
    expect(result.current).not.toBe(first);
});

test("the box, then its icon: the search folds at its rank, after the row's other items", () => {
    // The whole row: 300 + 200 + 10.
    const view = mount(510, search());
    expect(view.form()).toBe("0");
    expect(view.container.querySelector('[data-toolbar-item="seek"] [data-part="dataset-key-search"]')).not.toBeNull();
    // A pixel less: the peer folds first (rank 5), the box stays.
    view.resize(509);
    expect(view.container.querySelector('[data-peer="short"]')).not.toBeNull();
    expect(view.form()).toBe("0");
    // Past that (100 + 200 + 10 = 310): the icon, named in the host's words.
    view.resize(309);
    expect(view.form()).toBe("1");
    const icon = view.container.querySelector('[data-key-search="icon"]')!;
    expect(icon.getAttribute("aria-label")).toBe("Find a job");
    // Its face is Font Awesome's magnifying glass and its caret, never a written ▾ (#1263).
    expect([icon.textContent, faIcons(icon, "magnifying-glass").length, faIcons(icon, "caret-down").length]).toEqual(["", 1, 1]);
    expect(view.container.querySelector('[data-toolbar-item="seek"] [data-part="dataset-key-search"]')).toBeNull();
    // Wide again, the box is back.
    view.resize(510);
    expect(view.form()).toBe("0");
});

test("its icon opens the box in the edit popover, the focus in its input, headed in the host's words; a match picked there jumps the host", async () => {
    const source = search();
    const view = mount(154, source);
    expect(view.form()).toBe("1");
    const icon = view.container.querySelector<HTMLElement>('[data-key-search="icon"]')!;
    await act(async () => { fireEvent.click(icon); });
    const popover = await waitFor(() => {
        const el = document.querySelector('[data-key-search="popover"]');
        if (el === null) throw new Error("no popover");
        return el;
    });
    expect(icon.getAttribute("data-state")).toBe("open");
    expect(screen.getByText("Find a job")).toBeTruthy();
    const input = popover.querySelector<HTMLInputElement>("input")!;
    await waitFor(() => expect(document.activeElement).toBe(input));
    await userEvent.type(input, "key");
    await waitFor(() => expect(screen.getByText("key-100")).toBeTruthy());
    fireEvent.click(screen.getByText("key-100"));
    await waitFor(() => expect(source.jumps).toEqual([100]));
});

test("while a query stands the item keeps its form while anything else in the row can fold; once nothing else can, the box folds to its icon — the focus it held with it — unfolding no more while the query stands, and the icon's popover holds the very box, its query and its matches; cleared, it folds with the rest (ruled 26 Oct 2026, \"Find folds\")", async () => {
    const source = search();
    const view = mount(510, source);
    const input = screen.getByPlaceholderText("Find a job") as HTMLInputElement;
    await userEvent.type(input, "key");
    await waitFor(() => expect(screen.getByText("3 matches")).toBeTruthy());
    // The suggestions closed — an open list holds the item whatever the width — the query stands, as it does while its
    // matches are stepped through.
    await act(async () => { fireEvent.keyDown(input, { key: "Escape" }); });
    await waitFor(() => expect(view.container.querySelector('[data-toolbar-item="seek"] [data-part="trigger"][data-state="open"], [data-toolbar-item="seek"] [aria-expanded="true"]')).toBeNull());
    expect(screen.getByText("3 matches")).toBeTruthy();
    // The box and the folded peer, just: the peer folds, the box stays (100 + 200 + 10 = 310).
    view.resize(310);
    expect(view.container.querySelector('[data-peer="short"]')).not.toBeNull();
    expect(view.form()).toBe("0");
    expect(input.value).toBe("key");
    // A pixel less, and nothing else can fold: the box folds to its icon, which takes the focus the box held.
    view.resize(309);
    await waitFor(() => expect(view.form()).toBe("1"));
    const icon = view.container.querySelector<HTMLElement>('[data-key-search="icon"]')!;
    await waitFor(() => expect(document.activeElement).toBe(icon));
    // Room again: while the query stands, the icon it stays.
    view.resize(510);
    expect(view.form()).toBe("1");
    // Its popover holds the very box: its input the one typed into, the query in it, its matches counted.
    await act(async () => { fireEvent.click(icon); });
    const popover = await waitFor(() => {
        const el = document.querySelector<HTMLElement>('[data-key-search="popover"]');
        if (el === null) throw new Error("no popover");
        return el;
    });
    expect(popover.querySelector("input")).toBe(input);
    expect(input.value).toBe("key");
    expect(within(popover).getByText("3 matches")).toBeTruthy();
    // Cleared there, the query holds it no more: the popover closed, the row has room for the box, in it again — empty.
    await act(async () => { fireEvent.click(within(popover).getByLabelText("Clear search")); });
    expect(source.clears).toEqual([1]);
    await act(async () => { fireEvent.click(icon); });
    await waitFor(() => expect(view.form()).toBe("0"));
    expect((view.container.querySelector<HTMLInputElement>('[data-toolbar-item="seek"] input'))?.value).toBe("");
});

test("a search keyed afresh starts empty, and the query typed into the one before no longer holds the item", async () => {
    const view = mount(510, search("r1"));
    await userEvent.type(screen.getByPlaceholderText("Find a job"), "key");
    await waitFor(() => expect(screen.getByText("3 matches")).toBeTruthy());
    view.resize(154);
    expect(view.form()).toBe("0");
    // The source moved to another revision: a new box, empty, and the item folds.
    view.resize(154, search("r2"));
    await waitFor(() => expect(view.form()).toBe("1"));
    view.resize(510, search("r2"));
    expect((screen.getByPlaceholderText("Find a job") as HTMLInputElement).value).toBe("");
});

test("a host's key for its search reaches it in either form: the box, its text selected; folded, the box in its popover, opened — or focused there when open; a toolbar with none, false", async () => {
    // The box: focused, its text selected.
    const wide = mount(510, search());
    const input = screen.getByPlaceholderText("Find a job") as HTMLInputElement;
    await userEvent.type(input, "key");
    input.blur();
    expect(focusKeySearch(wide.container.querySelector<HTMLElement>("[data-toolbar]"))).toBe(true);
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 3]);
    cleanup();
    // Folded: its popover opens, the focus in its box.
    const narrow = mount(154, search());
    const bar = narrow.container.querySelector<HTMLElement>("[data-toolbar]");
    const icon = narrow.container.querySelector<HTMLElement>('[data-key-search="icon"]')!;
    await act(async () => { expect(focusKeySearch(bar)).toBe(true); });
    const box = await waitFor(() => {
        const el = document.querySelector<HTMLInputElement>('[data-key-search="popover"] input');
        if (el === null) throw new Error("no popover");
        return el;
    });
    await waitFor(() => expect(document.activeElement).toBe(box));
    // Open already: the focus goes back to its box, and the popover stays open.
    icon.focus();
    await act(async () => { expect(focusKeySearch(bar)).toBe(true); });
    expect(document.activeElement).toBe(box);
    expect(icon.getAttribute("data-state")).toBe("open");
    cleanup();
    // No key search in the toolbar, or no toolbar: nothing to reach.
    expect(focusKeySearch(null)).toBe(false);
    const bare = render(wrap(<Toolbar items={[PEER]} />));
    expect(focusKeySearch(bare.container.querySelector<HTMLElement>("[data-toolbar]"))).toBe(false);
});

test("a query typed faster than React's later work — a loaded machine — is the box's whole: the host's key selects all of it (east-workspace#1779)", async () => {
    const wide = mount(510, search());
    const input = screen.getByPlaceholderText("Find a job") as HTMLInputElement;
    await underLoad(input, () => userEvent.type(input, "keys"));
    input.blur();
    expect(focusKeySearch(wide.container.querySelector<HTMLElement>("[data-toolbar]"))).toBe(true);
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(["keys", 0, 4]);
});


test("the final form shares the search popover with host controls and preserves its input label", async () => {
    const view = mount(120, search(), { ...OPTIONS, compact: { label: "View", controls: <button type="button">Orientation</button> } });
    expect(view.form()).toBe("2");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "View" })); });
    await waitFor(() => expect(screen.getByRole("button", { name: "Orientation" })).toBeTruthy());
    const input = screen.getByPlaceholderText("Find a job");
    await waitFor(() => expect(document.activeElement).toBe(input));
});

test("the folded icon is highlighted while an unpicked query stands, drops to neutral once a pick has landed and the popover is closed, and still keeps foldsLast (#1812)", async () => {
    const source = search();
    const view = mount(154, source);
    expect(view.form()).toBe("1");
    const icon = () => view.container.querySelector<HTMLElement>('[data-key-search="icon"]')!;
    const neutralClass = icon().className;
    expect(icon().hasAttribute("data-active")).toBe(false);

    // Open popover and type without picking, then close: an unpicked query stands, so the icon lights up (brand tone).
    await act(async () => { fireEvent.click(icon()); });
    const popover = () => document.querySelector<HTMLElement>('[data-key-search="popover"]')!;
    await waitFor(() => expect(popover()).not.toBeNull());
    const input = popover().querySelector<HTMLInputElement>("input")!;
    await userEvent.type(input, "key");
    await waitFor(() => expect(screen.getByText("key-100")).toBeTruthy());
    // Close the popover without picking.
    await act(async () => { fireEvent.click(icon()); });
    await waitFor(() => expect(icon().getAttribute("data-state")).toBe("closed"));
    expect(icon().className).not.toBe(neutralClass);
    expect(icon().hasAttribute("data-active")).toBe(true);

    // Re-open, pick a match, then close: once a pick has landed and the popover is closed, the icon returns to neutral.
    await act(async () => { fireEvent.click(icon()); });
    await waitFor(() => expect(icon().getAttribute("data-state")).toBe("open"));
    await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
    await waitFor(() => expect(source.jumps).toEqual([100]));
    await act(async () => { fireEvent.click(icon()); });
    await waitFor(() => expect(icon().getAttribute("data-state")).toBe("closed"));
    expect(icon().className).toBe(neutralClass);
    expect(icon().hasAttribute("data-active")).toBe(false);

    // foldsLast still holds while the picked match stands: widening the row keeps it folded to its icon (26 Oct 2026 rule).
    view.resize(510);
    expect(view.form()).toBe("1");

    // Re-opening and typing a new query without picking lights the icon again once closed.
    await act(async () => { fireEvent.click(icon()); });
    await waitFor(() => expect(icon().getAttribute("data-state")).toBe("open"));
    await userEvent.clear(input);
    await userEvent.type(input, "other");
    await waitFor(() => expect(within(popover()).getByText("3 matches")).toBeTruthy());
    await act(async () => { fireEvent.click(icon()); });
    await waitFor(() => expect(icon().getAttribute("data-state")).toBe("closed"));
    expect(icon().className).not.toBe(neutralClass);
    expect(icon().hasAttribute("data-active")).toBe(true);
});

test("a pick landed in the wide box folds to a neutral icon when narrowed while keeping foldsLast (#1812)", async () => {
    const source = search();
    const view = mount(510, source);
    expect(view.form()).toBe("0");
    const input = screen.getByPlaceholderText("Find a job") as HTMLInputElement;
    await userEvent.type(input, "key");
    await waitFor(() => expect(screen.getByText("key-100")).toBeTruthy());
    fireEvent.click(screen.getByText("key-100"));
    await waitFor(() => expect(source.jumps).toEqual([100]));
    // Close the suggestions list and narrow past the folded-peer width: the box folds to its icon.
    await act(async () => { fireEvent.keyDown(input, { key: "Escape" }); });
    view.resize(309);
    await waitFor(() => expect(view.form()).toBe("1"));
    const icon = view.container.querySelector<HTMLElement>('[data-key-search="icon"]')!;
    expect(icon.hasAttribute("data-active")).toBe(false);
    // Widening back keeps it folded (foldsLast still active until cleared).
    view.resize(510);
    expect(view.form()).toBe("1");
});

test("picking before the match text resolves asynchronously still leaves the closed folded icon neutral (#1812)", async () => {
    let resolveList!: (labels: string[]) => void;
    const delayed = {
        ...search(),
        listRange: () => new Promise<string[]>((resolve) => { resolveList = resolve; }),
    };
    const view = mount(154, delayed);
    const icon = () => view.container.querySelector<HTMLElement>('[data-key-search="icon"]')!;
    const neutralClass = icon().className;

    await act(async () => { fireEvent.click(icon()); });
    const input = await waitFor(() => {
        const el = document.querySelector<HTMLInputElement>('[data-key-search="popover"] input');
        if (el === null) throw new Error("no popover");
        return el;
    });
    await userEvent.type(input, "key");
    await waitFor(() => expect(screen.getByText("3 matches")).toBeTruthy());
    // Press Enter while listRange is still in flight: jump fires now, showMatch resolves later.
    await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
    await waitFor(() => expect(delayed.jumps).toEqual([100]));
    await act(async () => { fireEvent.click(icon()); });
    await waitFor(() => expect(icon().getAttribute("data-state")).toBe("closed"));
    // Resolve showMatch's async listRange read after the popover closed: icon must stay neutral.
    await act(async () => { resolveList(["key-100"]); });
    await waitFor(() => expect(input.value).toBe("key-100"));
    expect(icon().className).toBe(neutralClass);
    expect(icon().hasAttribute("data-active")).toBe(false);
});
