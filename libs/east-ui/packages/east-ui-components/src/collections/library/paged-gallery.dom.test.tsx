/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * A paged gallery (east-workspace#1761): a paged palette's reads drawn as the
 * Library's gallery cards in a responsive grid — as many across as fit at the
 * cards' least width between its margins, and one at least, as its root
 * measures through every narrowing and after it held no row
 * (east-workspace#1772); each line of the grid one virtual row, so a gallery
 * over ten thousand rows reads the pages its view needs and mounts a
 * screenful; a card the Library's own — its media, its name, its status, its
 * note, its facts and its foot, its press and its keys; and, with no row, its
 * host's words — a narrowing's with Clear filters. A card its host gives
 * buttons of its own (east-workspace#1891) is a group: its action a button,
 * its host's buttons after it, each its own target. What one of them opened
 * never becomes another card's as the cards move (east-workspace#2176).
 */
import { useState } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { none, some, variant, type option } from "@elaraai/east";
import { initializeStore } from "../../platform/state-runtime.js";
import { UIStore } from "../../platform/state-store.js";
import { SliceEditPopover } from "../../slice/edit/index.js";
import { system } from "../../theme/index.js";
import type { LibraryItemValue } from "./index.js";
import { PAGED_LIBRARY_PAGE, PagedGallery, type LibraryPageSource, type PagedLibraryGallery } from "./paged.js";

/** Each element observed, and the observers that hear it: a browser tells an observer of the elements it watches, while they are drawn. */
const observing = new Map<Element, Set<ResizeObserverStub>>();
class ResizeObserverStub {
    private readonly watched = new Set<Element>();
    private readonly callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) { this.callback = callback; }
    observe(el: Element) {
        this.watched.add(el);
        let heard = observing.get(el);
        if (heard === undefined) { heard = new Set(); observing.set(el, heard); }
        heard.add(this);
    }
    unobserve(el: Element) { this.watched.delete(el); observing.get(el)?.delete(this); }
    disconnect() { for (const el of this.watched) observing.get(el)?.delete(this); this.watched.clear(); }
    /** Tells it that an element it watches was resized, as a browser does: the element's boxes as they are now. */
    tell(el: Element) {
        const box = el.getBoundingClientRect();
        const size = [{ inlineSize: box.width, blockSize: box.height }];
        this.callback([{ target: el, contentRect: box, borderBoxSize: size, contentBoxSize: size, devicePixelContentBoxSize: size }] as unknown as ResizeObserverEntry[],
            this as unknown as ResizeObserver);
    }
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;
// What a popover's place follows its trigger by: jsdom has none.
(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class { observe(): void { /* noop */ } disconnect(): void { /* noop */ } };

// jsdom lays nothing out: the gallery gets a viewport, as a frame's main gives it one — 480 tall, and as wide as the test says.
let width = 1000;
/** The gallery's frame resized: each observer of an element still drawn told, as a browser tells them — and none of one let go. */
function resize(px: number) {
    width = px;
    act(() => {
        for (const [el, heard] of [...observing]) if (el.isConnected) for (const observer of [...heard]) observer.tell(el);
    });
}
const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!;
const offsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth")!;
const boundingBox = HTMLElement.prototype.getBoundingClientRect;
const inGallery = (el: HTMLElement) => el.closest("[data-library-gallery]") !== null;
beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get(this: HTMLElement) { return inGallery(this) ? 480 : offsetHeight.get!.call(this); } });
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get(this: HTMLElement) { return inGallery(this) ? width : offsetWidth.get!.call(this); } });
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
        return inGallery(this) ? new DOMRect(0, 0, width, 480) : boundingBox.call(this);
    };
});
afterAll(() => {
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeight);
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", offsetWidth);
    HTMLElement.prototype.getBoundingClientRect = boundingBox;
});
beforeEach(() => { initializeStore(new UIStore()); width = 1000; opened.length = 0; pressed.length = 0; });
afterEach(() => { cleanup(); localStorage.clear(); });

/** A gallery's row: a tree, by its name — felled, it can't be opened. */
interface Tree { readonly name: string; readonly felled?: boolean }
const trees = (n: number): Tree[] => Array.from({ length: n }, (_, i) => ({ name: `tree-${i}` }));

/** A source holding these rows, which says each page it is asked. */
function source(rows: readonly Tree[], asked: bigint[] = []): LibraryPageSource<Tree> {
    return {
        id: `trees.${rows.length}`, total: () => some(BigInt(rows.length)), revision: () => some("r1"),
        page: (offset, limit): option<Tree[]> => { asked.push(offset); return some(rows.slice(Number(offset), Number(offset + limit))); },
    };
}
/** A tree's card: its name, where it grows, its kinds as chips, and Climb — the second tree the one its host marks. */
const card = (tree: Tree): LibraryItemValue => ({
    key: tree.name, label: tree.name, sublabel: tree.felled === true ? none : some("By the river"), icon: none,
    status: tree.name === "tree-1" ? some({ label: "Marked", tone: variant("info", null), ring: false }) : none,
    trailing: tree.felled === true ? some({ icon: "triangle-exclamation", label: "Felled", tone: some(variant("warning", null)) }) : none,
    draggable: false, filtered: false, placed: tree.name === "tree-1", media: none, avatar: none,
    byline: some("planted long ago"), action: tree.felled === true ? none : some("Climb →"),
    search: none, groups: new Map(), facets: new Map(), dims: new Map([["kinds", variant("chips", ["tall", "old"])]]),
});
/** What the gallery was told to open, newest last: each card's key, where the row it was told is that card's tree. */
const opened: string[] = [];
/** A gallery whose cards stand 300 wide at least and 200 tall: each tree its card, its media its name's initial, a felled one taking no press and saying why. */
const GALLERY: PagedLibraryGallery<Tree> = {
    least: 300, cardPx: 200, dims: ["kinds"],
    item: card,
    media: (tree) => <span data-tree-media="">{tree.name.slice(-1)}</span>,
    extras: (tree) => (tree.felled === true ? { title: "Felled last winter", note: { text: "Felled last winter", tone: "warning" } } : undefined),
    clicks: (tree) => tree.felled !== true,
    onOpen: (key, tree) => { opened.push(key === tree.name ? key : `${key}, told ${tree.name}`); },
};
/** What a card's own buttons were pressed for, newest last. */
const pressed: string[] = [];
/**
 * The same gallery, each card with buttons of its own: its action, Climb, named for its tree, and Prune and More at its
 * foot's end — a felled tree's too, which takes no press.
 */
const WITH_BUTTONS: PagedLibraryGallery<Tree> = {
    ...GALLERY,
    item: (tree) => ({ ...card(tree), action: tree.felled === true ? none : some("Climb") }),
    extras: (tree) => ({
        ...(tree.felled === true ? { title: "Felled last winter", note: { text: "Felled last winter", tone: "warning" as const } } : {}),
        actions: {
            name: `Climb ${tree.name}`,
            end: (
                <>
                    <button type="button" aria-label={`Prune ${tree.name}`} onClick={() => { pressed.push(`prune ${tree.name}`); }} />
                    <button type="button" aria-label={`More for ${tree.name}`} onClick={() => { pressed.push(`more ${tree.name}`); }} />
                </>
            ),
        },
    }),
};
const view = (rows: LibraryPageSource<Tree>, props: Partial<Parameters<typeof PagedGallery<Tree>>[0]> = {}) => (
    <ChakraProvider value={system}><PagedGallery source={rows} id="trees" gallery={GALLERY} {...props} /></ChakraProvider>
);
/** The grid's lines: each line's cards, by name, in order. */
const lines = () => [...document.querySelectorAll<HTMLElement>("[data-library-gallery] [data-library-across]")]
    .map((line) => [...line.querySelectorAll<HTMLElement>("[data-library-card]")].map((drawn) => drawn.getAttribute("data-library-card")));
/** A tree's card, as it is drawn. */
const drawn = (name: string) => document.querySelector<HTMLElement>(`[data-library-gallery] [data-library-card="${name}"]`)!;
/** How many cards a line holds, as the grid lays it out. */
const across = () => document.querySelector<HTMLElement>("[data-library-gallery] [data-library-across]")?.dataset["libraryAcross"];

describe("a paged gallery (east-workspace#1761)", () => {
    test("its rows' cards in a grid, as many across as fit at their least width between its margins — three in 1000px, in order, a line the grid's row", async () => {
        render(view(source(trees(7))));
        await waitFor(() => expect(lines().flat()).toHaveLength(7));
        // 1000 wide, 20 in from each side and 12 between: 300 + 12 + 300 + 12 + 300 fits, a fourth does not.
        expect(across()).toBe("3");
        expect(lines()).toEqual([["tree-0", "tree-1", "tree-2"], ["tree-3", "tree-4", "tree-5"], ["tree-6"]]);
        const line = document.querySelector<HTMLElement>("[data-library-gallery] [data-library-across]")!;
        expect([line.style.gridTemplateColumns, line.style.height]).toEqual(["repeat(3, minmax(0, 1fr))", "212px"]);
    });

    test("a narrower gallery holds fewer across, and one at least: a card is never squeezed out", async () => {
        width = 700;
        const first = render(view(source(trees(4))));
        await waitFor(() => expect(lines().flat()).toHaveLength(4));
        expect([across(), lines()]).toEqual(["2", [["tree-0", "tree-1"], ["tree-2", "tree-3"]]]);
        first.unmount();
        // Narrower than one card's least width with its margins: one across still.
        width = 280;
        render(view(source(trees(3))));
        await waitFor(() => expect(lines().flat()).toHaveLength(3));
        expect([across(), lines()]).toEqual(["1", [["tree-0"], ["tree-1"], ["tree-2"]]]);
    });

    test("its columns follow its frame through a new narrowing — its lines drawn again under it — as they did before (east-workspace#1772)", async () => {
        const rows = trees(7);
        const narrowed = (query: string): LibraryPageSource<Tree> => ({ ...source(rows), query: () => query });
        const { rerender } = render(view(narrowed("all")));
        await waitFor(() => expect(lines().flat()).toHaveLength(7));
        const before = document.querySelector("[data-library-gallery] [data-virtual-extent]");
        rerender(view(narrowed("tall")));
        await waitFor(() => expect(document.querySelector("[data-library-gallery] [data-virtual-extent]")).not.toBe(before));
        expect(across()).toBe("3");
        resize(700);
        expect([across(), lines()]).toEqual(["2", [["tree-0", "tree-1"], ["tree-2", "tree-3"], ["tree-4", "tree-5"], ["tree-6"]]]);
        resize(1400);
        expect(across()).toBe("4");
    });

    test("its columns follow its frame once its first rows come after it held none (east-workspace#1772)", async () => {
        const { rerender } = render(view(source([])));
        expect(document.querySelector("[data-library-empty]")).not.toBeNull();
        rerender(view(source(trees(4))));
        await waitFor(() => expect(lines().flat()).toHaveLength(4));
        expect(across()).toBe("3");
        resize(700);
        expect([across(), lines()]).toEqual(["2", [["tree-0", "tree-1"], ["tree-2", "tree-3"]]]);
    });

    test("over ten thousand rows it reads the pages its view needs, and mounts a screenful", async () => {
        const asked: bigint[] = [];
        render(view(source(trees(10_000), asked)));
        await waitFor(() => expect(lines().flat().length).toBeGreaterThan(0));
        // The first windows alone: never a page far down the rows, and never every row.
        expect(Math.max(...asked.map(Number))).toBeLessThanOrEqual(2 * PAGED_LIBRARY_PAGE);
        expect(document.querySelectorAll("[data-library-gallery] [data-library-card]").length).toBeLessThan(60);
        expect(lines()[0]).toEqual(["tree-0", "tree-1", "tree-2"]);
    });

    test("a card is the Library's gallery card: its host's media over its name, its meta line, its facts as chips, and its byline beside its action; the one its host marks is the placed one, with its status", async () => {
        render(view(source(trees(3))));
        await waitFor(() => expect(lines().flat()).toHaveLength(3));
        // The media sits over the face: the gallery's cards are the Library's with their media at the top.
        expect(document.querySelector("[data-library-gallery]")!.getAttribute("data-media")).toBe("top");
        const first = drawn("tree-0");
        const part = (name: string) => first.querySelector(`[data-library-${name}]`)?.textContent;
        expect([part("media"), part("title"), part("sublabel"), part("byline"), part("action"), part("note"), part("status")])
            .toEqual(["0", "tree-0", "By the river", "planted long ago", "Climb →", undefined, undefined]);
        expect([...first.querySelectorAll('[data-library-dim="kinds"] > *')].map((chip) => chip.textContent)).toEqual(["tall", "old"]);
        expect([...document.querySelectorAll("[data-library-card][data-placed]")].map((marked) => marked.getAttribute("data-library-card"))).toEqual(["tree-1"]);
        expect(drawn("tree-1").querySelector("[data-library-status]")!.textContent).toBe("Marked");
    });

    test("a press on a card, and ⏎ or Space with the keyboard on it, tell its host the card's key and its row; a chord is left as it came, for the builder the gallery is in", async () => {
        render(view(source(trees(3))));
        await waitFor(() => expect(lines().flat()).toHaveLength(3));
        const first = drawn("tree-0");
        expect([first.getAttribute("role"), first.tabIndex, first.hasAttribute("data-clickable")]).toEqual(["button", 0, true]);
        fireEvent.click(first);
        fireEvent.keyDown(drawn("tree-1"), { key: "Enter" });
        fireEvent.keyDown(drawn("tree-2"), { key: " " });
        expect(opened).toEqual(["tree-0", "tree-1", "tree-2"]);
        // ⌘ ⏎ and Ctrl ⏎ are a builder's shortcut: the card takes neither, and lets the key go on.
        const chord = (init: KeyboardEventInit) => fireEvent.keyDown(first, { key: "Enter", ...init });
        expect([chord({ metaKey: true }), chord({ ctrlKey: true })]).toEqual([true, true]);
        expect(opened).toEqual(["tree-0", "tree-1", "tree-2"]);
    });

    test("a card its host says takes no press is no button: it says why as its note, in the warning tone, with its glyph, and a press on it tells nothing", async () => {
        render(view(source([{ name: "fir" }, { name: "elm", felled: true }])));
        await waitFor(() => expect(lines().flat()).toHaveLength(2));
        const felled = drawn("elm");
        expect([felled.getAttribute("role"), felled.hasAttribute("tabindex"), felled.hasAttribute("data-clickable"), felled.getAttribute("title")]).toEqual([null, false, false, "Felled last winter"]);
        const note = felled.querySelector<HTMLElement>("[data-library-note]")!;
        expect([note.textContent, note.getAttribute("data-tone"), felled.querySelector("[data-library-action]")]).toEqual(["Felled last winter", "warning", null]);
        const glyph = within(felled).getByRole("img", { name: "Felled" });
        expect(glyph.getAttribute("data-tone")).toBe("warning");
        fireEvent.click(felled);
        fireEvent.keyDown(felled, { key: "Enter" });
        expect(opened).toEqual([]);
    });

    test("with no row it says its host's words; while a narrowing pages it, the narrowing's, with Clear filters", () => {
        const first = render(view(source([]), { empty: { title: "No trees yet", description: "Plant one." } }));
        const said = () => document.querySelector<HTMLElement>("[data-library-empty]")!;
        expect(said().textContent).toContain("No trees yet");
        expect(within(said()).queryByRole("button")).toBeNull();
        first.unmount();
        const onClear = vi.fn();
        render(view(source([]), { narrowing: { empty: { title: "No trees match the filters" }, onClear } }));
        expect(said().textContent).toContain("No trees match the filters");
        within(said()).getByRole("button", { name: /Clear filters/ }).click();
        expect(onClear).toHaveBeenCalledTimes(1);
    });
});

describe("a gallery card with buttons of its own (east-workspace#1891)", () => {
    /** The names of a card's buttons, in the order the keyboard reaches them. */
    const buttons = (within_: HTMLElement) => within(within_).getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent);

    test("it is a group named by its title, and no button itself: its action is a button named for its card, an arrow after its words, then its host's buttons — none inside another", async () => {
        render(view(source(trees(3)), { gallery: WITH_BUTTONS }));
        await waitFor(() => expect(lines().flat()).toHaveLength(3));
        const first = drawn("tree-0");
        expect([first.getAttribute("role"), first.getAttribute("aria-label"), first.hasAttribute("tabindex"), first.hasAttribute("data-actions")])
            .toEqual(["group", "tree-0", false, true]);
        const action = within(first).getByRole("button", { name: "Climb tree-0" });
        expect([action.tagName, action.textContent, action.hasAttribute("data-library-primary"), action.querySelector("svg") !== null]).toEqual(["BUTTON", "Climb", true, true]);
        // Tab reaches the action, then its host's buttons, in the foot's order.
        expect(buttons(first)).toEqual(["Climb tree-0", "Prune tree-0", "More for tree-0"]);
        expect(first.querySelector("button button, [role=button] button")).toBeNull();
        // Its face is as any card's: the title, the meta line, the byline and the facts.
        const part = (name: string) => first.querySelector(`[data-library-${name}]`)?.textContent;
        expect([part("title"), part("sublabel"), part("byline")]).toEqual(["tree-0", "By the river", "planted long ago"]);
    });

    test("a press on its action tells its host the card's key and its row; a press, a pointer and a key on one of its host's buttons are that button's alone", async () => {
        const heard: string[] = [];
        render(
            <div onKeyDown={(event) => { heard.push(`key ${event.key}`); }} onPointerDown={() => { heard.push("pointer"); }} onClick={() => { heard.push("click"); }}>
                {view(source(trees(3)), { gallery: WITH_BUTTONS })}
            </div>,
        );
        await waitFor(() => expect(lines().flat()).toHaveLength(3));
        const first = drawn("tree-0");
        fireEvent.click(within(first).getByRole("button", { name: "Climb tree-0" }));
        expect([opened, pressed]).toEqual([["tree-0"], []]);
        heard.length = 0;
        const prune = within(first).getByRole("button", { name: "Prune tree-0" });
        fireEvent.pointerDown(prune);
        fireEvent.keyDown(prune, { key: "Enter" });
        fireEvent.click(prune);
        fireEvent.click(within(drawn("tree-1")).getByRole("button", { name: "More for tree-1" }));
        expect([opened, pressed, heard]).toEqual([["tree-0"], ["prune tree-0", "more tree-1"], []]);
        // The card itself takes no key: ⏎ and Space are its buttons'.
        fireEvent.keyDown(first, { key: "Enter" });
        fireEvent.keyDown(first, { key: " " });
        expect(opened).toEqual(["tree-0"]);
    });

    test("a chord on its action is left as it came, for the builder the gallery is in: ⌘ ⏎ and Ctrl ⏎ make no press", async () => {
        const heard: string[] = [];
        render(<div onKeyDown={(event) => { heard.push(event.key); }}>{view(source(trees(2)), { gallery: WITH_BUTTONS })}</div>);
        await waitFor(() => expect(lines().flat()).toHaveLength(2));
        const action = within(drawn("tree-0")).getByRole("button", { name: "Climb tree-0" });
        // The button's own click on ⏎ is not made, and the key goes on to the builder.
        expect([fireEvent.keyDown(action, { key: "Enter", metaKey: true }), fireEvent.keyDown(action, { key: "Enter", ctrlKey: true })]).toEqual([false, false]);
        expect([heard, opened]).toEqual([["Enter", "Enter"], []]);
        // A plain ⏎ is the button's own.
        expect(fireEvent.keyDown(action, { key: "Enter" })).toBe(true);
    });

    test("a card that takes no press has no action's button, and keeps its note, its glyph and its host's buttons", async () => {
        render(view(source([{ name: "fir" }, { name: "elm", felled: true }]), { gallery: WITH_BUTTONS }));
        await waitFor(() => expect(lines().flat()).toHaveLength(2));
        const felled = drawn("elm");
        expect([felled.getAttribute("role"), felled.hasAttribute("data-clickable"), felled.querySelector("[data-library-primary]")]).toEqual(["group", false, null]);
        expect(felled.querySelector("[data-library-note]")!.textContent).toBe("Felled last winter");
        expect(within(felled).getByRole("img", { name: "Felled" }).getAttribute("data-tone")).toBe("warning");
        expect(buttons(felled)).toEqual(["Prune elm", "More for elm"]);
        fireEvent.click(felled);
        expect(opened).toEqual([]);
    });
});

describe("what a card's own buttons opened, as the cards move (east-workspace#2176)", () => {
    /** A card's question, as a host hangs one at its end: open or not, and what was typed in it, its own state. */
    function Ask({ name }: { name: string }) {
        const [open, setOpen] = useState(false);
        return (
            <SliceEditPopover open={open} onOpenChange={setOpen} label={`Fell ${name}?`} ariaLabel={`Fell ${name}?`} trigger={<button type="button">{`Fell ${name}…`}</button>}>
                <input aria-label="Why" />
            </SliceEditPopover>
        );
    }
    const ASKING: PagedLibraryGallery<Tree> = { ...GALLERY, extras: (tree) => ({ actions: { name: `Climb ${tree.name}`, end: <Ask name={tree.name} /> } }) };
    /** The same source at another revision, as another person's write leaves it: its rows read again. */
    const at = (revision: string, rows: readonly Tree[]): LibraryPageSource<Tree> => ({ ...source(rows), id: "trees", revision: () => some(revision) });
    const treesOf = (names: readonly number[]): Tree[] => names.map((n) => ({ name: `tree-${n}` }));
    const question = () => document.querySelector<HTMLElement>('[role="dialog"]');

    /** Asks of one tree, and types a reason. */
    async function asked(name: string) {
        fireEvent.click(within(drawn(name)).getByRole("button", { name: `Fell ${name}…` }));
        await waitFor(() => expect(question()).not.toBeNull());
        fireEvent.change(within(question()!).getByRole("textbox", { name: "Why" }), { target: { value: `why ${name}` } });
    }
    const says = () => (question() === null ? undefined : [question()!.getAttribute("aria-label"), within(question()!).getByRole<HTMLInputElement>("textbox", { name: "Why" }).value]);

    test("a question is never another card's: a tree gone, or come, after its own leaves it as it was; before its own, it is its own still or closed; its own gone, it is closed", async () => {
        const all = [0, 1, 2, 3, 4];
        for (const of of all) for (const other of all) for (const comes of [false, true]) {
            const left = all.filter((n) => n !== other);
            const [before, after] = comes ? [left, all] : [all, left];
            if (!before.includes(of)) continue;
            const { rerender, unmount } = render(view(at("r1", treesOf(before)), { gallery: ASKING }));
            await waitFor(() => expect(lines().flat()).toHaveLength(before.length));
            await asked(`tree-${of}`);
            rerender(view(at("r2", treesOf(after)), { gallery: ASKING }));
            await waitFor(() => expect(lines().flat()).toEqual(after.map((n) => `tree-${n}`)));
            const own = [`Fell tree-${of}?`, `why tree-${of}`];
            expect(of < other ? [own] : of > other ? [own, undefined] : [undefined], `tree-${of} asked of, tree-${other} ${comes ? "come" : "gone"}`).toContainEqual(says());
            unmount();
        }
    });
});
