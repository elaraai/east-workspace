/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * A head's band that pins (`PinnedBand`, the designer's Details steps card, 8 Dec 2026): read against the element that
 * scrolls it, it pins while its place has scrolled wholly out above, its title after its lead, and stands in its place as
 * soon as any of its place is in view again; a place that leaves the body by a fraction of a pixel pins as one a screen
 * past does, the observer speaking once as it leaves; a body not laid out says nothing of it; drawn over a body scrolled past it
 * already, it pins before any observer speaks; what it holds is the same elements pinned or not, the keyboard kept on
 * the one it is on; a head's own bar takes no room and shows nothing while any of the head is in view, and pinned shows
 * the head's eyebrow and its title, a copy a screen reader passes over — none in a phone's drawer; and the recipes hold
 * the rest — pinned, a band stands at its body's top over what scrolls, the rule under it taking no height, and a bar
 * stands over its anchor across the body; the body keeps what comes into view clear of either; and an inspector's root
 * that holds one grows with what it holds, so it pins down the whole of it.
 */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { system } from "../../theme/index.js";
import { FrameDrawer } from "../builder-frame/drawer-context.js";
import { PinnedBand, PinnedBar } from "./index.js";

/** An observer the band made, as a browser makes one: its root, what it watches, its callback, and whether it still watches. */
interface Watch {
    root: Element | Document | null | undefined;
    targets: Element[];
    callback: IntersectionObserverCallback;
    live: boolean;
}

const scope = globalThis as { IntersectionObserver?: unknown };
const realObserver = scope.IntersectionObserver;
let watches: Watch[] = [];

beforeEach(() => {
    watches = [];
    scope.IntersectionObserver = class {
        private readonly watch: Watch;
        constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
            this.watch = { root: options?.root, targets: [], callback, live: true };
            watches.push(this.watch);
        }
        observe(target: Element) { this.watch.targets.push(target); }
        unobserve() {}
        disconnect() { this.watch.live = false; }
        takeRecords() { return []; }
    };
});
afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    if (realObserver === undefined) delete scope.IntersectionObserver;
    else scope.IntersectionObserver = realObserver;
});

/** Where the band's place ends, against a root laid out from 100 to 500: out above it, by 40px or by half a pixel; out below it; or in view. */
const ENDS = { above: 60, justAbove: 99.5, below: 520, inView: 120, notLaidOut: 120 } as const;

/** What the live observer says of the band's place: scrolled out above its root's top, out below its bottom, in view, or its root not laid out. */
function scrolled(place: keyof typeof ENDS): void {
    const watch = watches.filter((w) => w.live).at(-1)!;
    const rootBounds = place === "notLaidOut" ? { top: 0, height: 0 } : { top: 100, height: 400 };
    const entry = { target: watch.targets[0]!, isIntersecting: place === "inView", boundingClientRect: { top: ENDS[place] }, rootBounds };
    act(() => watch.callback([entry as unknown as IntersectionObserverEntry], {} as IntersectionObserver));
}

/** A band in a body that scrolls it, a control at its end, and a form under it. */
const page = (
    <ChakraProvider value={system}>
        <div data-testid="body" style={{ overflowY: "auto" }}>
            <PinnedBand lead={<span data-lead="">ROW 3</span>} title="Tray ute 1">
                <button type="button">Row after</button>
            </PinnedBand>
            <div>FORM</div>
        </div>
    </ChakraProvider>
);

/** The band's parts in order: its words — its lead, and its title while pinned, in the one box that shares their room — and what it holds. */
const parts = (band: HTMLElement) => [...band.children].flatMap((el) => (el.hasAttribute("data-pinned-words") ? ["words:", ...el.children] : [el]))
    .map((el) => (typeof el === "string" ? el : el.hasAttribute("data-lead") ? "lead" : el.hasAttribute("data-pinned-title") ? "title" : el.tagName));

test("read against what scrolls it, the band pins while its place has scrolled wholly out above, its title after its lead, and stands in its place once any of it is in view", () => {
    const { container } = render(page);
    const band = container.querySelector<HTMLElement>("[data-pinned-band]")!;
    const end = container.querySelector<HTMLElement>("[data-pinned-band-end]")!;
    // One observer, rooted on the body that scrolls the band, watching where its place ends — the mark right after it.
    expect(watches.map((w) => [w.root === screen.getByTestId("body"), w.targets.length, w.targets[0] === end])).toEqual([[true, 1, true]]);
    expect([band.nextElementSibling === end, end.getAttribute("aria-hidden"), band.hasAttribute("data-pinned"), parts(band)]).toEqual([true, "true", false, ["words:", "lead", "BUTTON"]]);
    scrolled("above");
    const title = band.querySelector<HTMLElement>("[data-pinned-title]")!;
    expect([band.hasAttribute("data-pinned"), parts(band), title.textContent, title.getAttribute("aria-hidden"), title.hasAttribute("data-words-line")])
        .toEqual([true, ["words:", "lead", "title", "BUTTON"], "Tray ute 1", "true", true]);
    scrolled("inView");
    expect([band.hasAttribute("data-pinned"), parts(band)]).toEqual([false, ["words:", "lead", "BUTTON"]]);
    // A body not laid out — another tab's, a pane's while it moves — says nothing: the band stands as it last stood.
    scrolled("above");
    scrolled("notLaidOut");
    expect(band.hasAttribute("data-pinned")).toBe(true);
});

test("a place that leaves the body by half a pixel is out above it and pins — the observer speaks once as it leaves, and no later scroll says so again; one out below the body does not", () => {
    // A head 100.5 tall, its body scrolled to 101: the one word the observer has of it, however far the scroll goes on.
    const { container } = render(page);
    const band = container.querySelector<HTMLElement>("[data-pinned-band]")!;
    scrolled("justAbove");
    expect(band.hasAttribute("data-pinned")).toBe(true);
    scrolled("inView");
    expect(band.hasAttribute("data-pinned")).toBe(false);
    scrolled("below");
    expect(band.hasAttribute("data-pinned")).toBe(false);
});

test("what the band holds is the same elements pinned or not: the keyboard stays on the control it is on", () => {
    render(page);
    const control = screen.getByRole("button", { name: "Row after" });
    act(() => { control.focus(); });
    scrolled("above");
    expect([screen.getByRole("button", { name: "Row after" }) === control, document.activeElement === control]).toEqual([true, true]);
    scrolled("inView");
    expect([screen.getByRole("button", { name: "Row after" }) === control, document.activeElement === control]).toEqual([true, true]);
});

test("drawn over a body scrolled past its place already — the next row's Details — it pins as it is drawn, before any observer speaks", () => {
    // The page's geometry: the body laid out from 100 down; the band's place ended above it, at 40.
    vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) { return this.hasAttribute("data-testid") ? 400 : 0; });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        const top = this.hasAttribute("data-testid") ? 100 : this.hasAttribute("data-pinned-band-end") ? 40 : 0;
        return { left: 0, top, right: 0, bottom: top, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
    const { container } = render(page);
    expect(container.querySelector("[data-pinned-band]")!.hasAttribute("data-pinned")).toBe(true);
});

/** A head drawn as its host draws it, its bar after it, and a form under them — in a pane at a side, or in a phone's drawer. */
const headPage = (inDrawer: boolean) => (
    <ChakraProvider value={system}>
        <FrameDrawer.Provider value={inDrawer}>
            <div data-testid="body" style={{ overflowY: "auto" }}>
                <div data-head="">TASK Fit the doors</div>
                <PinnedBar lead="Task" title="Fit the doors" />
                <div>FORM</div>
            </div>
        </FrameDrawer.Provider>
    </ChakraProvider>
);

test("a head's own bar takes no room and shows nothing while any of the head is in view; pinned, it shows the head's eyebrow and its title, which a screen reader passes over; in a phone's drawer there is none", () => {
    const { container, unmount } = render(headPage(false));
    const end = container.querySelector<HTMLElement>("[data-pinned-band-end]")!;
    const anchor = container.querySelector<HTMLElement>("[data-pinned-bar]")!;
    // Read where the head ends — the mark right after it — against the body that scrolls it; the bar's anchor after the mark.
    expect(watches.map((w) => [w.root === screen.getByTestId("body"), w.targets.length, w.targets[0] === end])).toEqual([[true, 1, true]]);
    expect([end.previousElementSibling!.hasAttribute("data-head"), end.nextElementSibling === anchor, anchor.getAttribute("aria-hidden"),
        anchor.hasAttribute("data-pinned-band"), anchor.hasAttribute("data-pinned"), anchor.childElementCount]).toEqual([true, true, "true", true, false, 0]);
    scrolled("above");
    // The bar, its words in the one box that shares their room.
    const words = anchor.firstElementChild!.firstElementChild!;
    const shown = [...words.children].map((el) => [el.hasAttribute("data-pinned-lead") ? "lead" : el.hasAttribute("data-pinned-title") ? "title" : el.tagName, el.textContent]);
    expect([anchor.hasAttribute("data-pinned"), anchor.firstElementChild!.childElementCount, words.hasAttribute("data-pinned-words"), shown, end.nextElementSibling === anchor])
        .toEqual([true, 1, true, [["lead", "Task"], ["title", "Fit the doors"]], true]);
    scrolled("inView");
    expect([anchor.hasAttribute("data-pinned"), anchor.childElementCount]).toEqual([false, 0]);
    unmount();
    // In a phone's drawer: no bar, no mark, nothing watched.
    const drawer = render(headPage(true));
    expect([drawer.container.querySelector("[data-pinned-band-end]"), drawer.container.querySelector("[data-pinned-band]"), watches.filter((w) => w.live).length])
        .toEqual([null, null, 0]);
});

test("the recipes: pinned, it stands at its body's top over what scrolls, its rule taking no height; the body keeps what comes into view clear of it; an inspector's root holding one grows with what it holds", () => {
    const base = (key: string) => (system.getSlotRecipe(key) as { base: Record<string, Record<string, unknown>> }).base;
    const band = base("pinnedBand").band!;
    // Its own controls, under its cover, scroll the body nowhere as they take the keyboard (the showcase's spec Tabs to one).
    expect([band.height, band.paddingX, band.gap, band["&[data-pinned]"]]).toEqual(["36px", "{spacing.4}", "{spacing.2}",
        { position: "sticky", top: "0", zIndex: "sticky", background: "bg.surface", boxShadow: "0 1px 0 0 {colors.border.subtle}", "& *": { scrollMarginTop: "-37px" } }]);
    // On the theme's `sticky` layer, over every layer a part of what scrolls under it has of its own — and a part with
    // layers, a trace, keeps them to itself: its steps stood over a pinned band (a hand test, 11 Dec 2026; the showcase's
    // spec reads it in the page).
    expect([system.token("zIndex.sticky"), base("trace").root!.isolation]).toEqual([1100, "isolate"]);
    // Its words share the room the rest of the line leaves: a column each, no wider than its words, the room dealt evenly
    // and a column that needs less than its share leaving the rest to the other — neither held to a half, which cut a
    // long lead beside a short title with room to spare (8 Dec 2026; the showcase's spec reads it laid out).
    expect([base("pinnedBand").words, base("pinnedBand").title]).toEqual([
        { display: "grid", gridAutoFlow: "column", gridAutoColumns: "minmax(0, auto)", justifyContent: "start", alignItems: "center", columnGap: "{spacing.2}",
            flex: "0 1 auto", minWidth: 0 },
        { textStyle: "h5", minWidth: 0 },
    ]);
    // A head's bar: its anchor no height, at the body's top while pinned; the bar over it, the band's line on the same
    // paper across the body, no room of its own; its lead the eyebrow's type.
    expect([base("pinnedBand").anchor, base("pinnedBand").bar, base("pinnedBand").lead]).toEqual([
        { flex: "none", height: "0", "&[data-pinned]": { position: "sticky", top: "0", zIndex: "sticky" } },
        { display: "flex", alignItems: "center", gap: "{spacing.2}", minWidth: 0, boxSizing: "border-box", height: "36px", paddingX: "{spacing.4}",
            position: "absolute", top: "0", insetInline: "0", background: "bg.surface", boxShadow: "0 1px 0 0 {colors.border.subtle}" },
        { textStyle: "caption.eyebrow", minWidth: 0 },
    ]);
    expect(base("dock").body!["&:has([data-pinned-band])"]).toEqual({ scrollPaddingTop: "37px", isolation: "isolate" });
    expect(base("sheetInspector").root!["&:has(> [data-pinned-band])"]).toEqual({ flex: "1 0 auto" });
});
