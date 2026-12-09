/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A pane whose geometry moves waits under the frame's placeholder until its motion has played and a frame is drawn, then
 * shows its bodies (a hand test, 8 Dec 2026). Here the page can tell a motion has played — an animation API with nothing
 * moving, and a frame clock — as a browser can and jsdom cannot. The placeholder shows as a pane opens and goes once the
 * pane has come to rest; and a pane the frame floats open for an instant and closes as its width narrows, opened again
 * from its rail, comes to rest too: the wait for where it stood that instant, overtaken by the close, never holds it
 * under the placeholder (the Sheet's Library at 600, the showcase's `sheet-frame.spec.ts`).
 *
 * jsdom lays nothing out: the frame's width is laid out here — its root's client rect, and its ResizeObserver told — as
 * the browser would.
 */

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { system } from "../../theme/index.js";
import { BuilderFrame, type BuilderFrameDock } from "./index.js";

/** Every ResizeObserver the page made: its callback, and what it watches. */
const watching: { callback: ResizeObserverCallback; watched: Set<Element>; observer: ResizeObserver }[] = [];

/** A ResizeObserver that tells its callback only when the test says the layout moved. */
class ResizeObserverStub {
    private readonly entry: (typeof watching)[number];
    constructor(callback: ResizeObserverCallback) {
        this.entry = { callback, watched: new Set(), observer: this as unknown as ResizeObserver };
        watching.push(this.entry);
    }
    observe(el: Element) { this.entry.watched.add(el); }
    unobserve(el: Element) { this.entry.watched.delete(el); }
    disconnect() { this.entry.watched.clear(); }
}

const frame = (): HTMLElement => document.querySelector<HTMLElement>("[data-builder-frame]")!;
const slot = (name: string): HTMLElement => frame().querySelector<HTMLElement>(`[data-frame-slot="${name}"]`)!;

/** Lay the frame out `width` px wide, and tell its observer — as the browser does when the frame's width moves. */
function frameAt(width: number): void {
    const root = frame();
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width, height: 600, right: width, bottom: 600, toJSON: () => ({}) } as DOMRect);
    act(() => {
        for (const w of watching) if (w.watched.has(root)) w.callback([], w.observer);
    });
}

/** The page come to rest: every motion played — there are none — and the frames after it drawn. */
async function rested(): Promise<void> {
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
}

/** The Library's rail pressed, and the frame told of it — a microtask on, as the pane tells it — before any frame is drawn. */
async function open(): Promise<void> {
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Expand Library" })); });
}

/** Where the Library sits, whether it is open, and whether it waits under the placeholder, its open body laid out not at all. */
const library = () => [slot("start").getAttribute("data-pane-mode"), !slot("start").hasAttribute("data-collapsed"),
    slot("start").querySelector("[data-pane-settle]") !== null, slot("start").querySelector("[data-dock-body][data-dock-settling]") !== null];

/** The Library, 264px wide, open unless the test says. */
const pane = (more: Partial<BuilderFrameDock> = {}): BuilderFrameDock => ({
    label: "Library", icon: "book", size: "264px", body: <button type="button">CARD</button>, ...more,
});

beforeEach(() => {
    watching.length = 0;
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    // A page that can tell when a motion has played, with nothing moving, and a frame drawn a turn later.
    Object.defineProperty(Element.prototype, "getAnimations", { configurable: true, value: () => [] });
    vi.stubGlobal("requestAnimationFrame", (draw: FrameRequestCallback) => setTimeout(() => draw(performance.now()), 0) as unknown as number);
    localStorage.clear();
});
afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
});

test("opened, a pane waits under the placeholder, its body laid out not at all, and shows it once its motion has played and a frame is drawn", async () => {
    render(<ChakraProvider value={system}><BuilderFrame storageKey="settle" start={pane({ defaultCollapsed: true })}><div>MAIN</div></BuilderFrame></ChakraProvider>);
    frameAt(1440);
    await rested();
    expect(library()).toEqual(["pinned", false, false, false]);
    await open();
    expect(library()).toEqual(["pinned", true, true, true]);
    await rested();
    expect(library()).toEqual(["pinned", true, false, false]);
});

test("a pane the frame floats open for an instant and closes as its width narrows, opened again from its rail, comes to rest: never left under the placeholder (the Sheet's Library at 600)", async () => {
    render(<ChakraProvider value={system}><BuilderFrame storageKey="settle-narrowed" start={pane()}><div>MAIN</div></BuilderFrame></ChakraProvider>);
    frameAt(1440);
    await rested();
    expect(library()).toEqual(["pinned", true, false, false]);
    // Narrowed past what main and the pane need beside each other: floated, then closed for lack of room.
    frameAt(600);
    await rested();
    expect(library()).toEqual(["overlay", false, false, false]);
    // Opened from its rail, over main: under the placeholder as it lands, then its body.
    await open();
    expect(library()).toEqual(["overlay", true, true, true]);
    await rested();
    expect(library()).toEqual(["overlay", true, false, false]);
    expect(screen.getByRole("button", { name: "CARD" })).toBeTruthy();
});
