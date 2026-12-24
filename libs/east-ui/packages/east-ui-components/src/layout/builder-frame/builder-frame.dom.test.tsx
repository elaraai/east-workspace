/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `BuilderFrame` in the DOM (#1125 F1): its regions, each only when given and
 * main always; a described pane drawn as a `DockPane` — its tabs and its rail,
 * its collapsed state and open tab the host's or its own — and an element
 * pane placed as it is; an overlay pane closed by Esc, the focus back on its
 * rail; a pane opened from code — by its host, or by what it holds — and
 * closed by what it holds, and what of main the panes leave in view, as the
 * host asks; one overlay open at a time, never so wide that less than 48px of main
 * shows beside it; the scrim exactly when the rule says, and a tap on it
 * closing the pane; an overlay pane on a wide frame over a live main; an
 * open overlay pane stepping aside while a drag is under way; and a pane taken
 * to the frame's whole body (a hand test, 8 Dec 2026) — its expand control
 * beside its collapse, main inert under it — and what main holds told so — and the other pane live beside it,
 * its edge following that pane's, main keeping no room under it in a frame too
 * narrow for both panes beside main, stepped back by its collapse, Esc — once
 * the other pane floating open over it has closed — or a press on its row,
 * open where the frame then floats it, kept where it persists, and never
 * offered on a phone.
 *
 * jsdom lays nothing out: the frame's width is laid out here — its root's
 * client rect, and its ResizeObserver told — as the browser would.
 */

import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { Profiler, createRef, useContext, useEffect, useState, type ReactNode } from "react";
import { system } from "../../theme/index.js";
import { DragLayerProvider, useDragSourceItem } from "../../dnd/drag-layer";
import { pointAt } from "../../testing/drag-layer.js";
import type { ToolbarItem } from "../../toolbar/index.js";
import { BuilderFrame, FramePane, type BuilderFrameDock, type BuilderFramePanes, type BuilderFrameProps, type FramePaneHandle } from "./index.js";
import { FrameMainCovered } from "./main-covered.js";
import { LoadingLine, type LoadingLineValue } from "./loading-line.js";
import { keptName } from "../../platform/kept.js";

// ── jsdom's layout, laid out by the test ────────────────────────────────────

/** Every ResizeObserver the page made: its callback, and what it watches. */
interface Watching {
    readonly callback: ResizeObserverCallback;
    readonly watched: Set<Element>;
    readonly observer: ResizeObserver;
}
const watching: Watching[] = [];

/** A ResizeObserver that tells its callback only when the test says the layout moved. */
class ResizeObserverStub {
    private readonly entry: Watching;
    constructor(callback: ResizeObserverCallback) {
        this.entry = { callback, watched: new Set(), observer: this as unknown as ResizeObserver };
        watching.push(this.entry);
    }
    observe(el: Element) { this.entry.watched.add(el); }
    unobserve(el: Element) { this.entry.watched.delete(el); }
    disconnect() { this.entry.watched.clear(); }
}

/** An element's client rect, `width` px wide. */
function rect(width: number): DOMRect {
    return { x: 0, y: 0, left: 0, top: 0, width, height: 600, right: width, bottom: 600, toJSON: () => ({}) } as DOMRect;
}

/** Lay an element out `width` px wide. */
function layOut(el: Element, width: number): void {
    vi.spyOn(el, "getBoundingClientRect").mockReturnValue(rect(width));
}

/** Lay the frame out `width` px wide, and tell its observer — as the browser does when the frame's width moves. */
function frameAt(width: number): void {
    const root = frame();
    layOut(root, width);
    act(() => {
        for (const w of watching) if (w.watched.has(root)) w.callback([], w.observer);
    });
}

beforeEach(() => {
    watching.length = 0;
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    localStorage.clear();
});
afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

// ── The frame, and what it draws ────────────────────────────────────────────

const MAIN = <div data-testid="main">MAIN</div>;

/** A pane with tabs: the Library, 264px wide. */
const library = (more: Partial<BuilderFrameDock> = {}): BuilderFrameDock => ({
    label: "Library",
    icon: "book",
    size: "264px",
    tabs: [
        { key: "cards", label: "Cards", body: <button type="button">CARD</button> },
        { key: "pages", label: "Pages", body: <span>PAGES</span> },
    ],
    ...more,
});

/** A pane with one body: the Properties, 300px wide. */
const properties = (more: Partial<BuilderFrameDock> = {}): BuilderFrameDock => ({
    label: "Properties",
    icon: "sliders",
    size: "300px",
    body: <span>PROPS</span>,
    ...more,
});

/** Mount a frame, with a drag layer on the page. */
function mount(props: Omit<BuilderFrameProps, "storageKey" | "children"> & { children?: ReactNode }) {
    return render(
        <ChakraProvider value={system}>
            <DragLayerProvider>
                <BuilderFrame storageKey="frame-test" {...props}>{props.children ?? MAIN}</BuilderFrame>
            </DragLayerProvider>
        </ChakraProvider>,
    );
}

const frame = (): HTMLElement => document.querySelector<HTMLElement>("[data-builder-frame]")!;
/** A region of the frame, by its slot. */
const slot = (name: string): HTMLElement => frame().querySelector<HTMLElement>(`[data-frame-slot="${name}"]`)!;
/** The frame's regions, top to bottom. */
const regions = () => [...frame().children].map((el) => el.getAttribute("data-frame-slot"));
/** The panes and main, start to end. */
const across = () => [...slot("body").children].map((el) => el.getAttribute("data-frame-slot"));
/** Where a pane sits, and whether it is collapsed. */
const paneOf = (side: "start" | "end") => [slot(side).getAttribute("data-pane-mode"), slot(side).hasAttribute("data-collapsed")];
/** What holds a described pane's DockPane: in its slot, or floating over main. */
const sheet = (side: "start" | "end"): HTMLElement => slot(side).firstElementChild as HTMLElement;
/** The scrim, when it shows. */
const scrim = (): HTMLElement | null => frame().querySelector<HTMLElement>("[data-scrim]");
/** The open tab of a pane. */
const openTab = (side: "start" | "end") =>
    [...slot(side).querySelectorAll("[role=tab]")].filter((tab) => tab.getAttribute("aria-selected") === "true").map((tab) => tab.textContent);

/** Press a pane's collapse or expand control, as a pointer does: the focus on it, then its click. */
async function press(name: string): Promise<void> {
    const control = screen.getByRole("button", { name });
    await act(async () => { control.focus(); fireEvent.click(control); });
}

/** Let the microtasks a change is told through land: the pane's to the frame, and the frame's to its host. */
async function told(): Promise<void> {
    await act(async () => {
        for (let i = 0; i < 4; i++) await Promise.resolve();
    });
}

// ── F1 ───────────────────────────────────────────────────────────────────────

describe("BuilderFrame — its regions (#1125 F1)", () => {
    test("each region appears only when given, and main always; the frame draws no outer border", () => {
        mount({});
        expect([regions(), across(), slot("main").textContent]).toEqual([["body"], ["main"], "MAIN"]);
        cleanup();

        mount({
            toolbar: [{ key: "name", forms: [<span>Untitled</span>] }],
            banners: <div>CHANGED ELSEWHERE</div>,
            start: library(),
            end: properties(),
            footer: <div>STATUS</div>,
        });
        expect([regions(), across()]).toEqual([["toolbar", "banners", "body", "footer"], ["start", "main", "end"]]);
        expect(slot("toolbar").querySelector("[data-toolbar-item=name]")!.textContent).toBe("Untitled");
        expect([slot("banners").textContent, slot("main").textContent, slot("footer").textContent]).toEqual(["CHANGED ELSEWHERE", "MAIN", "STATUS"]);
        cleanup();

        // A band of nothing is no band.
        mount({ banners: false, footer: null });
        expect(regions()).toEqual(["body"]);

        const recipe = system.getSlotRecipe("builderFrame") as { base: { root: Record<string, unknown> } };
        expect(Object.keys(recipe.base.root).filter((k) => /^border/i.test(k) || /^(outline|boxShadow)$/.test(k))).toEqual([]);
    });

    test("the accessible name is the label's", () => {
        mount({ label: "Page builder" });
        expect(screen.getByRole("group", { name: "Page builder" })).toBe(frame());
    });
});

describe("BuilderFrame — its panes (#1125 F1)", () => {
    test("a described pane is a DockPane: its tab row and collapse control; collapsed, its 44px rail of icon, badge, label and detail, in the brand while active", async () => {
        mount({ start: library({ badge: "47" }), end: properties({ active: true, badge: "8/12", detail: "Revenue trend", defaultCollapsed: true }) });
        expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Cards", "Pages"]);
        expect(screen.getByRole("button", { name: "Collapse Library" }).getAttribute("aria-expanded")).toBe("true");
        expect([paneOf("start"), slot("start").style.width]).toEqual([["pinned", false], "264px"]);
        // The end pane, collapsed: its rail.
        expect([paneOf("end"), slot("end").style.width]).toEqual([["pinned", true], "44px"]);
        const rail = slot("end").querySelector<HTMLElement>("[data-dock-detail]")!.parentElement!;
        expect([rail.hasAttribute("data-active"), [...rail.children].map((el) => el.textContent)]).toEqual([true, ["", "8/12", "Properties", "Revenue trend"]]);
        expect(rail.querySelector("svg[data-icon=sliders]")).not.toBeNull();

        await press("Collapse Library");
        expect([paneOf("start"), slot("start").style.width, screen.queryAllByRole("tab")]).toEqual([["pinned", true], "44px", []]);
        await press("Expand Library");
        expect([paneOf("start"), slot("start").style.width]).toEqual([["pinned", false], "264px"]);
    });

    test("kept by the pane: its open tab and, when it persists, its collapsed state outlive a remount, under the storage key", async () => {
        const first = mount({ start: library({ persist: "local" }) });
        await act(async () => { fireEvent.click(screen.getByRole("tab", { name: "Pages" })); });
        await press("Collapse Library");
        expect(paneOf("start")).toEqual(["pinned", true]);
        first.unmount();

        mount({ start: library({ persist: "local" }) });
        expect(paneOf("start")).toEqual(["pinned", true]);
        await press("Expand Library");
        expect(openTab("start")).toEqual(["Pages"]);
    });

    test("driven by the host: the pane follows its collapsed state and open tab, and tells it each change through a microtask", async () => {
        const heard: Array<boolean | string> = [];
        function Host() {
            const [collapsed, setCollapsed] = useState(false);
            const [tab, setTab] = useState("pages");
            return (
                <BuilderFrame
                    storageKey="frame-test"
                    start={library({
                        collapsed, tab,
                        onCollapsedChange: (next) => { heard.push(next); setCollapsed(next); },
                        onTabChange: (key) => { heard.push(key); setTab(key); },
                    })}
                >
                    <button type="button" onClick={() => setCollapsed(!collapsed)}>HOST TOGGLES</button>
                    <button type="button" onClick={() => setTab("cards")}>HOST OPENS CARDS</button>
                </BuilderFrame>
            );
        }
        render(<ChakraProvider value={system}><Host /></ChakraProvider>);
        expect([paneOf("start"), openTab("start")]).toEqual([["pinned", false], ["Pages"]]);
        // The host drives it.
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "HOST OPENS CARDS" })); });
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "HOST TOGGLES" })); });
        expect([paneOf("start"), heard]).toEqual([["pinned", true], []]);
        // The pane tells it, after the click.
        fireEvent.click(screen.getByRole("button", { name: "Expand Library" }));
        expect(heard).toEqual([]);
        await told();
        expect([paneOf("start"), heard]).toEqual([["pinned", false], [false]]);
        expect(openTab("start")).toEqual(["Cards"]);
        fireEvent.click(screen.getByRole("tab", { name: "Pages" }));
        await told();
        expect([openTab("start"), heard]).toEqual([["Pages"], [false, "pages"]]);
    });

    test("an { element } pane is placed as it is, pinned at its side", () => {
        mount({ start: { element: <aside data-testid="own">OWN PANE</aside> }, end: properties() });
        const own = slot("start");
        expect([own.children.length, own.firstElementChild!.getAttribute("data-testid"), own.textContent]).toEqual([1, "own", "OWN PANE"]);
        expect([own.getAttribute("data-pane-mode"), own.style.width, own.querySelector("[data-surface]")]).toEqual(["pinned", "", null]);
    });

    test("a pane that never collapses has no collapse control and no rail, and stays pinned however narrow the frame", () => {
        mount({ start: library({ collapsible: false, defaultCollapsed: true }) });
        frameAt(400);
        expect([paneOf("start"), slot("start").style.width]).toEqual([["pinned", false], "264px"]);
        expect(screen.queryByRole("button", { name: /Library$/ })).toBeNull();
        expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Cards", "Pages"]);
    });
});

describe("BuilderFrame — auto, overlay and the scrim (#1125 F1)", () => {
    test("auto: pinned while main keeps 480px beside the panes; an auto pane that starts to overlay closes, and opens again once pinned — unless opened or closed meanwhile", async () => {
        mount({ start: library(), end: properties() });
        frameAt(1440);
        expect([paneOf("start"), paneOf("end")]).toEqual([["pinned", false], ["pinned", false]]);
        // Room for the start pane only.
        frameAt(900);
        expect([paneOf("start"), paneOf("end"), slot("end").style.width]).toEqual([["pinned", false], ["overlay", true], "44px"]);
        frameAt(1440);
        expect(paneOf("end")).toEqual(["pinned", false]);
        // Room for neither, then for both: both close, then both open.
        frameAt(700);
        expect([paneOf("start"), paneOf("end")]).toEqual([["overlay", true], ["overlay", true]]);
        frameAt(1440);
        expect([paneOf("start"), paneOf("end")]).toEqual([["pinned", false], ["pinned", false]]);
        // Opened as an overlay, then closed: it stays closed once pinned.
        frameAt(900);
        await press("Expand Properties");
        await press("Collapse Properties");
        frameAt(1440);
        expect(paneOf("end")).toEqual(["pinned", true]);
    });

    test("a persisted pane keeps only what the viewer chose: closed for lack of room, it is open on a wide frame after a remount (#1184)", async () => {
        const narrow = mount({ start: library({ persist: "local" }), end: properties({ persist: "local" }) });
        frameAt(700);
        expect([paneOf("start"), paneOf("end")]).toEqual([["overlay", true], ["overlay", true]]);
        // The frame closed them: nothing is written.
        expect([localStorage.getItem(keptName("frame-test.start.dock.collapsed")), localStorage.getItem(keptName("frame-test.end.dock.collapsed"))]).toEqual([null, null]);
        narrow.unmount();

        mount({ start: library({ persist: "local" }), end: properties({ persist: "local" }) });
        frameAt(1440);
        expect([paneOf("start"), paneOf("end")]).toEqual([["pinned", false], ["pinned", false]]);
        // The viewer's own collapse is kept.
        await press("Collapse Properties");
        expect(localStorage.getItem(keptName("frame-test.end.dock.collapsed"))).toBe("true");
    });

    test("defaultCollapsedBelow opens a pane closed below its width without persisting; widening past the threshold reopens it unless touched, a viewer who opens it keeps it open across a reload, and above the threshold it opens expanded (#1820)", async () => {
        const key = keptName("frame-test.end.dock.collapsed");
        // Below 1100px with no persisted choice: opens collapsed, writes nothing to storage.
        const tablet = mount({ start: library({ defaultCollapsed: true }), end: properties({ defaultCollapsedBelow: 1100, persist: "local" }) });
        frameAt(900);
        expect(paneOf("end")).toEqual(["pinned", true]);
        expect(localStorage.getItem(key)).toBeNull();
        // Still below threshold: stays collapsed; widening at/above 1100px reopens it because the viewer has not touched it.
        frameAt(1050);
        expect(paneOf("end")).toEqual(["pinned", true]);
        frameAt(1200);
        expect(paneOf("end")).toEqual(["pinned", false]);
        expect(localStorage.getItem(key)).toBeNull();
        tablet.unmount();

        // Viewer opens it below the threshold: stays open, and their choice persists.
        const opened = mount({ start: library({ defaultCollapsed: true }), end: properties({ defaultCollapsedBelow: 1100, persist: "local" }) });
        frameAt(900);
        expect(paneOf("end")).toEqual(["pinned", true]);
        await press("Expand Properties");
        expect(paneOf("end")).toEqual(["pinned", false]);
        expect(localStorage.getItem(key)).toBe("false");
        opened.unmount();

        // Reload at 900px: the persisted choice wins over defaultCollapsedBelow.
        const reloaded = mount({ start: library({ defaultCollapsed: true }), end: properties({ defaultCollapsedBelow: 1100, persist: "local" }) });
        frameAt(900);
        expect(paneOf("end")).toEqual(["pinned", false]);
        reloaded.unmount();

        // Fresh open at 1200px (at/above 1100px): opens expanded.
        localStorage.clear();
        const wide = mount({ start: library({ defaultCollapsed: true }), end: properties({ defaultCollapsedBelow: 1100, persist: "local" }) });
        frameAt(1200);
        expect(paneOf("end")).toEqual(["pinned", false]);
        // Viewer closes it at 1200px: persisted collapse wins on reload at 1200px.
        await press("Collapse Properties");
        expect(localStorage.getItem(key)).toBe("true");
        wide.unmount();

        mount({ start: library({ defaultCollapsed: true }), end: properties({ defaultCollapsedBelow: 1100, persist: "local" }) });
        frameAt(1200);
        expect(paneOf("end")).toEqual(["pinned", true]);
    });

    test("a pane's width that is not a plain px length is measured as the browser lays it out", () => {
        mount({ start: library({ size: "min(480px, 52%)" }) });
        // Beside the sheet, an unseen box at the pane's width; a px width needs none.
        expect(slot("start").children).toHaveLength(2);
        const probe = slot("start").lastElementChild!;
        expect([probe.getAttribute("aria-hidden"), probe.childElementCount]).toEqual(["true", 0]);
        layOut(probe, 480);
        frameAt(1240);
        expect(paneOf("start")).toEqual(["pinned", false]);
        layOut(probe, 416);
        frameAt(800);
        expect(paneOf("start")).toEqual(["overlay", true]);
    });

    test("an overlay pane: its rail stays in the flow; open, it floats over main from its edge, as wide as the pane", async () => {
        mount({ start: library({ mode: "overlay", defaultCollapsed: true }), end: properties({ mode: "overlay", defaultCollapsed: true }) });
        frameAt(1200);
        expect([paneOf("start"), slot("start").style.width, sheet("start").style.width]).toEqual([["overlay", true], "44px", ""]);
        await press("Expand Library");
        expect([paneOf("start"), slot("start").style.width, sheet("start").style.width]).toEqual([["overlay", false], "44px", "264px"]);
        await press("Expand Properties");
        expect([slot("end").style.width, sheet("end").style.width]).toEqual(["44px", "300px"]);
    });

    test("an overlay pane on a narrow frame is never wider than the frame less the other side's rail, less a 48px strip of main; an overlay narrower than that, and a pinned pane, keep their widths", async () => {
        mount({ start: library({ size: "560px" }), end: properties({ size: "540px" }) });
        // A 600px frame: both panes overlay, each on its rail.
        frameAt(600);
        expect([paneOf("start"), paneOf("end")]).toEqual([["overlay", true], ["overlay", true]]);
        // The 540px Properties take the frame less the Library's 44px rail, less the 48px strip.
        await press("Expand Properties");
        expect([paneOf("end"), slot("end").style.width, sheet("end").style.width]).toEqual([["overlay", false], "44px", "508px"]);
        // So do the 560px Library, beside the Properties' rail.
        await press("Expand Library");
        expect([paneOf("start"), slot("start").style.width, sheet("start").style.width]).toEqual([["overlay", false], "44px", "508px"]);
        // On a wider frame the Library has the room: its own width.
        frameAt(700);
        expect([paneOf("start"), sheet("start").style.width]).toEqual([["overlay", false], "560px"]);
        // Pinned, a pane is its own width in the flow.
        frameAt(1800);
        expect([paneOf("start"), slot("start").style.width, sheet("start").style.width]).toEqual([["pinned", false], "560px", ""]);
    });

    test("Esc closes the open overlay pane before anything else hears it — from the pane or from main — and returns the focus to its rail", async () => {
        const heard: string[] = [];
        mount({ start: library({ mode: "overlay" }), onKeyDown: (event) => { heard.push(event.key); }, children: <button type="button">IN MAIN</button> });
        expect(paneOf("start")).toEqual(["overlay", false]);
        const card = screen.getByRole("button", { name: "CARD" });
        card.focus();
        fireEvent.keyDown(card, { key: "Escape" });
        expect(paneOf("start")).toEqual(["overlay", true]);
        expect(document.activeElement).toBe(screen.getByRole("button", { name: "Expand Library" }));
        expect(heard).toEqual([]);

        await press("Expand Library");
        fireEvent.keyDown(screen.getByRole("button", { name: "IN MAIN" }), { key: "Escape" });
        expect(paneOf("start")).toEqual(["overlay", true]);
        expect(document.activeElement).toBe(screen.getByRole("button", { name: "Expand Library" }));
        // With no overlay pane open, the keys — Esc too — are the host's, from main and from a pane.
        fireEvent.keyDown(screen.getByRole("button", { name: "IN MAIN" }), { key: "Escape" });
        await press("Expand Library");
        await press("Collapse Library");
        fireEvent.keyDown(screen.getByRole("button", { name: "Expand Library" }), { key: "z", ctrlKey: true });
        expect(heard).toEqual(["Escape", "z"]);
    });

    test("an overlay pane opened from its rail takes the focus — its open tab, or its first control — so Esc, pressed next, closes it and lifts the scrim (#1584)", async () => {
        mount({ start: library(), end: properties({ mode: "overlay", defaultCollapsed: true }) });
        frameAt(700);
        await press("Expand Library");
        expect([paneOf("start"), document.activeElement]).toEqual([["overlay", false], screen.getByRole("tab", { name: "Cards" })]);
        fireEvent.keyDown(document.activeElement!, { key: "Escape" });
        expect([paneOf("start"), scrim(), document.activeElement]).toEqual([["overlay", true], null, screen.getByRole("button", { name: "Expand Library" })]);
        // A pane of one body: its first control.
        await press("Expand Properties");
        expect([paneOf("end"), document.activeElement]).toEqual([["overlay", false], screen.getByRole("button", { name: "Collapse Properties" })]);
    });

    test("an overlay pane closed by its own collapse gives the focus back to its rail, as Esc's close does — floating over a live main or over the scrim (#1584)", async () => {
        mount({ start: library({ mode: "overlay" }), end: properties() });
        frameAt(1200);
        expect(paneOf("start")).toEqual(["overlay", false]);
        await press("Collapse Library");
        expect([paneOf("start"), document.activeElement]).toEqual([["overlay", true], screen.getByRole("button", { name: "Expand Library" })]);
        // An auto pane overlaying for lack of room, its scrim over main.
        frameAt(700);
        await press("Expand Properties");
        await press("Collapse Properties");
        expect([paneOf("end"), scrim(), document.activeElement]).toEqual([["overlay", true], null, screen.getByRole("button", { name: "Expand Properties" })]);
    });

    test("an overlay pane opened by a press on its rail's tile — no control, and taking no focus of its own — takes the focus, so Esc reaches it (#1584)", async () => {
        mount({ start: library(), end: properties({ mode: "overlay", defaultCollapsed: true }), children: <button type="button">IN MAIN</button> });
        frameAt(1200);
        act(() => { screen.getByRole("button", { name: "IN MAIN" }).focus(); });
        await act(async () => { fireEvent.click(slot("end").querySelector<HTMLElement>('[data-surface] > [title="Properties"]')!); });
        await told();
        expect([paneOf("end"), document.activeElement]).toEqual([["overlay", false], screen.getByRole("button", { name: "Collapse Properties" })]);
    });

    test("a pane its host opens from code (`panesRef`) — the Inspector a selection in main reveals, the Issues the issues chip asks for — opens as its rail opens it, kept where it persists, and leaves the focus where the viewer has it (#1584, #1585)", async () => {
        const panes = createRef<BuilderFramePanes>();
        mount({
            start: library({ defaultCollapsed: true }), end: properties({ mode: "overlay", defaultCollapsed: true, persist: "local" }),
            panesRef: panes, children: <button type="button">IN MAIN</button>,
        });
        frameAt(1200);
        const inMain = screen.getByRole("button", { name: "IN MAIN" });
        act(() => { inMain.focus(); });
        await act(async () => { panes.current!.reveal("end"); });
        await told();
        expect([paneOf("end"), document.activeElement, localStorage.getItem(keptName("frame-test.end.dock.collapsed"))]).toEqual([["overlay", false], inMain, "false"]);
        // A pinned pane, asked for.
        await act(async () => { panes.current!.open("start"); });
        await told();
        expect([paneOf("start"), document.activeElement]).toEqual([["pinned", false], inMain]);
    });

    test("a pane its host closes from code (`panesRef`) — the Library and the Inspector folded for the panels a run is about — closes as its own collapse does, kept where it persists: the focus goes to its rail where it was in the pane, and stays where it is anywhere else; one closed already is left", async () => {
        const panes = createRef<BuilderFramePanes>();
        mount({ start: library({ persist: "local" }), end: properties(), panesRef: panes, children: <button type="button">IN MAIN</button> });
        frameAt(1440);
        const inMain = screen.getByRole("button", { name: "IN MAIN" });
        act(() => { inMain.focus(); });
        await act(async () => { panes.current!.close("start"); });
        await told();
        expect([paneOf("start"), paneOf("end"), document.activeElement, localStorage.getItem(keptName("frame-test.start.dock.collapsed"))]).toEqual([["pinned", true], ["pinned", false], inMain, "true"]);
        await act(async () => { panes.current!.close("start"); });
        await told();
        expect([paneOf("start"), document.activeElement]).toEqual([["pinned", true], inMain]);
        // The focus in the pane it closes.
        act(() => { screen.getByRole("button", { name: "Collapse Properties" }).focus(); });
        await act(async () => { panes.current!.close("end"); });
        await told();
        expect([paneOf("end"), document.activeElement]).toEqual([["pinned", true], screen.getByRole("button", { name: "Expand Properties" })]);
        // Closed from code, it opens from its rail as ever.
        await press("Expand Library");
        expect(paneOf("start")).toEqual(["pinned", false]);
    });

    test("what of main the panes leave in view, as their host asks (`panesRef`): main's box, less the overlay pane open over it at either side — a closed one takes nothing (#1585)", async () => {
        const panes = createRef<BuilderFramePanes>();
        mount({ start: library({ mode: "overlay", defaultCollapsed: true }), end: properties({ mode: "overlay", defaultCollapsed: true }), panesRef: panes });
        frameAt(1200);
        /** A box laid out across the page from `left` to `right`, the frame's height. */
        const span = (left: number, right: number) => ({ ...rect(right - left), x: left, left, right }) as DOMRect;
        // Main between the two rails; each pane's sheet over main from its edge — what the sheet covers once it is open.
        vi.spyOn(slot("main"), "getBoundingClientRect").mockReturnValue(span(44, 1156));
        vi.spyOn(sheet("start"), "getBoundingClientRect").mockReturnValue(span(44, 308));
        vi.spyOn(sheet("end"), "getBoundingClientRect").mockReturnValue(span(856, 1156));
        expect(panes.current!.mainShown()).toEqual({ left: 44, top: 0, right: 1156, bottom: 600 });
        await act(async () => { panes.current!.open("start"); });
        await told();
        expect([paneOf("start"), panes.current!.mainShown()]).toEqual([["overlay", false], { left: 308, top: 0, right: 1156, bottom: 600 }]);
        // The other opened, the first closes — one overlay pane is open at a time — and main shows up to the other's edge.
        await act(async () => { panes.current!.reveal("end"); });
        await told();
        expect([paneOf("start"), paneOf("end"), panes.current!.mainShown()]).toEqual([["overlay", true], ["overlay", false], { left: 44, top: 0, right: 856, bottom: 600 }]);
    });

    test("an overlay pane whose body takes the focus as it opens keeps it there — a field an issue gone to names: the pane takes it only where nothing in it has (#1585)", async () => {
        mount({ start: library(), end: properties({ mode: "overlay", defaultCollapsed: true, body: <input aria-label="COST CENTRE" /> }) });
        frameAt(700);
        // The pane shows its body as it is pressed, and tells the frame a microtask later: the field a form gives the
        // keyboard as it shows — the one an issue gone to names — takes it in between.
        const expand = screen.getByRole("button", { name: "Expand Properties" });
        const field = screen.getByRole("textbox", { name: "COST CENTRE", hidden: true });
        await act(async () => { expand.focus(); fireEvent.click(expand); field.focus(); });
        await told();
        expect([paneOf("end"), document.activeElement]).toEqual([["overlay", false], field]);
    });

    test("Esc in a layer laid in the open overlay pane that takes Esc itself (`data-escape-layer`) is the layer's; anywhere else in the pane it closes the pane", () => {
        const closed: string[] = [];
        const layer = (
            <div data-escape-layer="">
                <input aria-label="FIND" onKeyDown={(event) => { if (event.key === "Escape") { closed.push("FIND"); event.preventDefault(); event.stopPropagation(); } }} />
            </div>
        );
        mount({ start: library({ mode: "overlay", tabs: [{ key: "cards", label: "Cards", body: <>{layer}<button type="button">CARD</button></> }] }) });
        expect(paneOf("start")).toEqual(["overlay", false]);
        fireEvent.keyDown(screen.getByRole("textbox", { name: "FIND" }), { key: "Escape" });
        expect([paneOf("start"), closed]).toEqual([["overlay", false], ["FIND"]]);
        fireEvent.keyDown(screen.getByRole("button", { name: "CARD" }), { key: "Escape" });
        expect([paneOf("start"), closed]).toEqual([["overlay", true], ["FIND"]]);
    });

    test("one overlay pane is open at a time: opening one closes the other; both open at first, the start pane stays", async () => {
        mount({ start: library({ mode: "overlay" }), end: properties({ mode: "overlay", defaultCollapsed: true }) });
        expect([paneOf("start"), paneOf("end")]).toEqual([["overlay", false], ["overlay", true]]);
        await press("Expand Properties");
        expect([paneOf("start"), paneOf("end")]).toEqual([["overlay", true], ["overlay", false]]);
        await press("Expand Library");
        expect([paneOf("start"), paneOf("end")]).toEqual([["overlay", false], ["overlay", true]]);
        cleanup();

        mount({ start: library({ mode: "overlay" }), end: properties({ mode: "overlay" }) });
        expect([paneOf("start"), paneOf("end")]).toEqual([["overlay", false], ["overlay", true]]);
    });

    test("the scrim covers main while an auto pane overlays it open; a tap on it closes the pane; no scrim for a pinned pane or a closed one", async () => {
        mount({ start: library({ size: "300px" }) });
        frameAt(1200);
        expect([paneOf("start"), scrim()]).toEqual([["pinned", false], null]);
        frameAt(700);
        expect([paneOf("start"), scrim()]).toEqual([["overlay", true], null]);
        await press("Expand Library");
        expect(scrim()!.parentElement).toBe(slot("main"));
        await act(async () => { fireEvent.click(scrim()!); });
        expect([paneOf("start"), scrim()]).toEqual([["overlay", true], null]);
    });

    test("an overlay pane open at 560px and narrower is a phone's view over the whole builder, needing no scrim — and on a wider frame no scrim at all", () => {
        mount({ start: library({ mode: "overlay" }) });
        frameAt(561);
        expect([paneOf("start"), scrim()]).toEqual([["overlay", false], null]);
        frameAt(560);
        expect([scrim(), drawerOf("start").hasAttribute("data-open")]).toEqual([null, true]);
        frameAt(390);
        expect([scrim(), drawerOf("start").hasAttribute("data-open")]).toEqual([null, true]);
        frameAt(900);
        expect(scrim()).toBeNull();
    });

    test("a tap on the scrim with the focus in the pane puts the focus on its rail", async () => {
        mount({ start: library() });
        frameAt(700);
        await press("Expand Library");
        screen.getByRole("button", { name: "CARD" }).focus();
        await act(async () => { fireEvent.click(scrim()!); });
        expect([paneOf("start"), document.activeElement]).toEqual([["overlay", true], screen.getByRole("button", { name: "Expand Library" })]);
    });

    test("an overlay pane on a wide frame floats over a live main: no scrim, a click in main is main's, and the pane stays open", () => {
        let clicks = 0;
        mount({ start: library({ mode: "overlay" }), children: <button type="button" onClick={() => { clicks += 1; }}>IN MAIN</button> });
        frameAt(1200);
        expect([paneOf("start"), sheet("start").style.width, scrim()]).toEqual([["overlay", false], "264px", null]);
        fireEvent.click(screen.getByRole("button", { name: "IN MAIN" }));
        fireEvent.click(screen.getByRole("button", { name: "IN MAIN" }));
        expect([clicks, paneOf("start")]).toEqual([2, ["overlay", false]]);
    });
});

describe("BuilderFrame — drawn again by its host (#1398, CL9)", () => {
    test("drawn again — as a builder's frame is at every window landing — it works out none of its recipe's styles again, nor its toolbar's, and the toolbar handed the same items draws and measures nothing again; new items it measures", () => {
        // Each slot recipe's styles worked out from here on, by the recipe's class name: each call of a recipe `sva` made.
        const worked: string[] = [];
        const sva = system.sva.bind(system);
        vi.spyOn(system, "sva").mockImplementation((config) => {
            const styles = sva(config);
            return Object.assign((props?: Parameters<typeof styles>[0]) => {
                worked.push(String(config.className));
                return styles(props);
            }, styles);
        });
        // Each element the toolbar measures.
        const measured: Element[] = [];
        const rectOf = Element.prototype.getBoundingClientRect;
        vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
            if (this.closest("[data-toolbar]") !== null) measured.push(this);
            return rectOf.call(this);
        });
        const items: ToolbarItem[] = [
            { key: "name", forms: [<span>Untitled</span>] },
            { key: "save", side: "end", forms: [<button type="button">Save</button>] },
        ];
        let toolbar = items;
        let draw = (): void => undefined;
        function Host() {
            const [, setDrawn] = useState(0);
            draw = () => setDrawn((n) => n + 1);
            return <BuilderFrame storageKey="frame-test" toolbar={toolbar} start={library()}>{MAIN}</BuilderFrame>;
        }
        render(<ChakraProvider value={system}><Host /></ChakraProvider>);
        expect(slot("toolbar").querySelector("[data-toolbar-item=name]")!.textContent).toBe("Untitled");
        const ofFrame = () => worked.filter((name) => name === "elara-builder-frame" || name === "elara-toolbar");
        worked.length = 0;
        measured.length = 0;
        // Drawn again twice, its items the same.
        act(() => { draw(); });
        act(() => { draw(); });
        expect(ofFrame()).toEqual([]);
        expect(measured).toEqual([]);
        // Items made anew may have moved: the toolbar measures them.
        toolbar = [...items];
        act(() => { draw(); });
        expect(measured.length).toBeGreaterThan(0);
        expect(ofFrame()).toEqual([]);
    });
});

/** A card of a library: a drag source, by the pointer. */
function Card() {
    const drag = useDragSourceItem({ library: "cards", key: "orders", label: "Orders" }, <span>Orders</span>);
    return <div data-testid="card" {...drag}>ORDERS</div>;
}

describe("BuilderFrame — a drag (#1125 F1)", () => {
    test("while a drag is under way an open overlay pane slides off main and its scrim lifts; both come back when it ends", async () => {
        mount({ start: library({ tabs: [{ key: "cards", label: "Cards", body: <Card /> }] }) });
        frameAt(700);
        await press("Expand Library");
        expect([sheet("start").style.transform, scrim() !== null]).toEqual(["", true]);

        // A card picked up in the pane, past the layer's 4px: the drag is under way.
        await act(async () => {
            fireEvent.pointerDown(screen.getByTestId("card"), { clientX: 0, clientY: 0 });
            pointAt(null);
            fireEvent.pointerMove(document, { clientX: 10, clientY: 10 });
        });
        expect([sheet("start").style.transform, scrim(), paneOf("start")]).toEqual(["translateX(-100%)", null, ["overlay", false]]);

        await act(async () => { fireEvent.pointerUp(document, { clientX: 10, clientY: 10 }); });
        expect([sheet("start").style.transform, scrim() !== null, paneOf("start")]).toEqual(["", true, ["overlay", false]]);
    });

    test("an end pane slides off toward its own edge; a pinned pane never moves", async () => {
        mount({ start: library({ tabs: [{ key: "cards", label: "Cards", body: <Card /> }] }), end: properties({ mode: "overlay" }) });
        frameAt(1440);
        expect([paneOf("start"), paneOf("end")]).toEqual([["pinned", false], ["overlay", false]]);
        await act(async () => {
            fireEvent.pointerDown(screen.getByTestId("card"), { clientX: 0, clientY: 0 });
            pointAt(null);
            fireEvent.pointerMove(document, { clientX: 10, clientY: 10 });
        });
        expect([sheet("start").style.transform, sheet("end").style.transform]).toEqual(["", "translateX(100%)"]);
        await act(async () => { fireEvent.pointerUp(document, { clientX: 10, clientY: 10 }); });
        expect(sheet("end").style.transform).toBe("");
    });

    test("a frame with no overlay pane open draws nothing as a drag starts or ends: only an open overlay moves for it (#1594)", async () => {
        const commits: string[] = [];
        render(
            <ChakraProvider value={system}>
                <DragLayerProvider>
                    <Card />
                    <Profiler id="frame" onRender={(_id, phase) => { commits.push(phase); }}>
                        <BuilderFrame storageKey="frame-test" start={library()}>{MAIN}</BuilderFrame>
                    </Profiler>
                </DragLayerProvider>
            </ChakraProvider>,
        );
        frameAt(1440);
        expect(paneOf("start")).toEqual(["pinned", false]);
        await act(async () => { await Promise.resolve(); });
        commits.length = 0;
        await act(async () => {
            fireEvent.pointerDown(screen.getByTestId("card"), { clientX: 0, clientY: 0 });
            pointAt(null);
            fireEvent.pointerMove(document, { clientX: 10, clientY: 10 });
        });
        expect(commits, "the frame's commits as the drag starts").toEqual([]);
        await act(async () => { fireEvent.pointerUp(document, { clientX: 10, clientY: 10 }); });
        expect(commits, "the frame's commits as it ends").toEqual([]);
    });

    test("a pane a phone draws as a drawer steps aside while a drag is under way, whatever its mode: a pinned one too", async () => {
        mount({ start: library({ mode: "pinned", tabs: [{ key: "cards", label: "Cards", body: <Card /> }] }) });
        frameAt(390);
        // A pinned pane opens expanded: on a phone it is a drawer, open over main.
        expect([drawerOf("start").hasAttribute("data-open"), drawerOf("start").hasAttribute("data-aside")]).toEqual([true, false]);
        await act(async () => {
            fireEvent.pointerDown(screen.getByTestId("card"), { clientX: 0, clientY: 0 });
            pointAt(null);
            fireEvent.pointerMove(document, { clientX: 10, clientY: 10 });
        });
        expect(drawerOf("start").hasAttribute("data-aside"), "while the drag is under way").toBe(true);
        await act(async () => { fireEvent.pointerUp(document, { clientX: 10, clientY: 10 }); });
        expect(drawerOf("start").hasAttribute("data-aside"), "once it has ended").toBe(false);
    });
});

/** What a pane holds that opens and closes it from inside (`FramePane`): its handle, handed out, and a press sending the viewer to main. */
function PaneParts({ onHandle }: { onHandle: (pane: FramePaneHandle | undefined) => void }) {
    const pane = useContext(FramePane);
    useEffect(() => { onHandle(pane); }, [onHandle, pane]);
    return <button type="button" onClick={() => pane?.close()}>TO MAIN</button>;
}

/** A part of main that says whether main is covered by a pane taken to the whole body (`FrameMainCovered`). */
function MainCovered() {
    const covered = useContext(FrameMainCovered);
    return <span data-testid="main-covered">{covered ? "covered" : "seen"}</span>;
}

// ── A phone's frame (Mobile Builder Frame Spec.md, ruled 3 Nov 2026) ──────────

/** A pane's drawer on a phone. */
const drawerOf = (side: "start" | "end"): HTMLElement => frame().querySelector<HTMLElement>(`[data-frame-drawer][data-frame-slot="${side}"]`)!;
/** Which drawers are open. */
const drawersOpen = () => (["start", "end"] as const).map((side) => drawerOf(side).hasAttribute("data-open"));
/** A pane's tab on the strip. */
const stripTab = (side: "start" | "end"): HTMLElement => frame().querySelector<HTMLElement>(`[data-pane-tab="${side}"]`)!;

/** Items as a builder lists them: a name, the Elara eye and the history, each of the last two drawing a second row's form. */
const phoneItems: ToolbarItem[] = [
    { key: "name", forms: [<span>Untitled</span>] },
    { key: "optimise", side: "end", forms: [<button type="button">EYE</button>], secondRow: <button type="button">EYE ROW</button> },
    { key: "history", side: "end", forms: [<button type="button">SAVE</button>], secondRow: <span>HISTORY ROW</span> },
];

describe("BuilderFrame — a phone's frame (Mobile Builder Frame Spec.md FR1, FR4–FR6)", () => {
    test("at 560px and narrower the frame stacks: the toolbar, its second row, main the whole width, the pane strip — the items that draw a second row leave the first for it, in item order", () => {
        mount({ toolbar: phoneItems, start: library(), end: properties(), footer: <div>STATUS</div> });
        frameAt(1440);
        expect([regions(), across()]).toEqual([["toolbar", "body", "footer"], ["start", "main", "end"]]);
        expect([...slot("toolbar").querySelectorAll("[data-toolbar-item]")].map((el) => el.getAttribute("data-toolbar-item"))).toEqual(["name", "optimise", "history"]);
        frameAt(560);
        expect(frame().hasAttribute("data-phone")).toBe(true);
        // The footer keeps its place: a phone's lays only what speaks over main's foot (its CSS). Each pane is a view over
        // the whole builder, at the frame's root, and the overlay slot over every region.
        expect([regions(), across()]).toEqual([["toolbar", "sessionRow", "sessionBand", "body", "bottomPanel", "paneStrip", "footer", "start", "end", "overlay"], ["main"]]);
        expect([...slot("toolbar").querySelectorAll("[data-toolbar-item]")].map((el) => el.getAttribute("data-toolbar-item"))).toEqual(["name"]);
        expect(slot("sessionRow").textContent).toBe("EYE ROWHISTORY ROW");
        frameAt(561);
        expect([regions(), frame().hasAttribute("data-phone")]).toEqual([["toolbar", "body", "footer"], false]);
    });

    test("the footer's loading line stays the footer's on a phone, in the form its fit gives it, and the second row holds the items' own alone (ruled 7 Nov 2026)", () => {
        const line: LoadingLineValue = { kind: "failed", text: "Couldn't read rows 1–40", short: "Couldn't read", onRetry: () => undefined };
        mount({ toolbar: phoneItems, start: library(), footer: <div><span>LEGEND</span><LoadingLine value={line} shown form="full" /></div> });
        frameAt(1440);
        expect(slot("footer").querySelector("[data-footer-line]")?.getAttribute("data-form")).toBe("full");
        frameAt(390);
        expect([slot("footer").querySelector("[data-footer-line]")?.getAttribute("data-form"), slot("sessionRow").querySelector("[data-footer-line]"), slot("sessionRow").textContent])
            .toEqual(["full", null, "EYE ROWHISTORY ROW"]);
        frameAt(1440);
        expect([slot("footer").querySelector("[data-footer-line]") !== null, regions()]).toEqual([true, ["toolbar", "body", "footer"]]);
    });

    test("a builder with no item of the second row's draws no second row on a phone: a read never adds one over main, its line the footer's", () => {
        const line: LoadingLineValue = { kind: "loading", text: "Loading rows 41–80", short: "Loading…" };
        mount({ footer: <div><LoadingLine value={line} shown form="full" /></div> });
        frameAt(390);
        expect([regions(), slot("footer").querySelector("[data-footer-line]")?.textContent]).toEqual([["body", "bottomPanel", "footer", "overlay"], expect.stringContaining("Loading rows 41–80")]);
    });

    test("a phone's footer that speaks is laid over main's foot, with no height of its own in the flow, so main never resizes for it; one with a pane's view open says over the view only what a gesture there was refused for", () => {
        // jsdom lays nothing out: the recipe says it, and the showcase's phone specs measure it.
        const footer = (system.getSlotRecipe("builderFrame") as { base: { footer: Record<string, Record<string, Record<string, unknown>>> } }).base.footer;
        const speaks = footer["[data-phone] > &"]!["&:has([data-footer-line], [data-footer-live])"]!;
        expect([speaks.height, speaks.justifyContent, speaks.position]).toEqual(["0", "flex-end", "relative"]);
        const overView = footer["[data-phone]:has(> [data-frame-drawer][data-open]) > &"]!["&:has([data-footer-live]:not([data-footer-ambient]))"]!;
        expect([overView.position, overView["& [data-footer-line], & [data-footer-ambient]"]]).toEqual(["absolute", { display: "none" }]);
    });

    test("each described pane is a tab of the strip — its icon, its label and its detail or badge — and opens as a drawer from it; again, it closes, the focus back on the tab", async () => {
        mount({ start: library({ badge: 3 }), end: properties({ detail: "WO-1042", active: true }) });
        frameAt(390);
        expect(slot("paneStrip").getAttribute("role")).toBe("tablist");
        expect([stripTab("start").textContent, stripTab("end").textContent]).toEqual(["Library 3", "Properties WO-1042"]);
        expect([stripTab("start").querySelector("svg[data-icon=book]") !== null, stripTab("end").hasAttribute("data-active")]).toEqual([true, true]);
        // Both closed at first: an auto pane overlaying closes.
        expect([drawersOpen(), stripTab("start").getAttribute("aria-selected"), drawerOf("start").getAttribute("aria-hidden")]).toEqual([[false, false], "false", "true"]);
        await act(async () => { fireEvent.click(stripTab("start")); });
        expect([drawersOpen(), stripTab("start").getAttribute("aria-selected"), drawerOf("start").getAttribute("role"), drawerOf("start").getAttribute("aria-label")])
            .toEqual([[true, false], "true", "region", "Library"]);
        // The focus moves in, onto its open tab; the view covers the builder, no scrim (ruled 3 Nov 2026).
        expect([document.activeElement, scrim()]).toEqual([screen.getByRole("tab", { name: "Cards" }), null]);
        await act(async () => { fireEvent.click(stripTab("start")); });
        expect([drawersOpen(), document.activeElement]).toEqual([[false, false], stripTab("start")]);
    });

    test("one drawer is open at a time; Esc and its collapse each close it, the focus back on its tab", async () => {
        mount({ start: library(), end: properties() });
        frameAt(390);
        await act(async () => { fireEvent.click(stripTab("start")); });
        await act(async () => { fireEvent.click(stripTab("end")); });
        expect(drawersOpen()).toEqual([false, true]);
        await told();
        expect(drawersOpen()).toEqual([false, true]);

        fireEvent.keyDown(document.activeElement!, { key: "Escape" });
        expect([drawersOpen(), document.activeElement]).toEqual([[false, false], stripTab("end")]);

        await act(async () => { fireEvent.click(stripTab("start")); });
        // Its collapse, at its head, points down toward the strip.
        const collapse = screen.getByRole("button", { name: "Collapse Library" });
        expect(collapse.querySelector("svg[data-icon=angles-down]")).not.toBeNull();
        await act(async () => { fireEvent.click(collapse); });
        await told();
        expect([drawersOpen(), document.activeElement]).toEqual([[false, false], stripTab("start")]);
    });

    test("a pane its host opens from code (`panesRef`) opens its view as its strip tab does, the focus moved in; one only revealed — the Inspector a selection in main reveals — stays closed, main in view (#1585)", async () => {
        const panes = createRef<BuilderFramePanes>();
        mount({ start: library(), end: properties(), panesRef: panes, children: <button type="button">IN MAIN</button> });
        frameAt(390);
        const inMain = screen.getByRole("button", { name: "IN MAIN" });
        act(() => { inMain.focus(); });
        await act(async () => { panes.current!.reveal("end"); });
        await told();
        expect([drawersOpen(), document.activeElement]).toEqual([[false, false], inMain]);
        await act(async () => { panes.current!.open("start"); });
        await told();
        expect([drawersOpen(), stripTab("start").getAttribute("aria-selected"), document.activeElement]).toEqual([[true, false], "true", screen.getByRole("tab", { name: "Cards" })]);
    });

    test("a phone's pane open — a view over the whole builder, not a pane beside main — takes nothing of what of main its host asks after (`panesRef`) (#1585)", async () => {
        const panes = createRef<BuilderFramePanes>();
        mount({ start: library(), end: properties(), panesRef: panes });
        frameAt(390);
        vi.spyOn(slot("main"), "getBoundingClientRect").mockReturnValue(rect(390));
        await act(async () => { panes.current!.open("end"); });
        await told();
        vi.spyOn(drawerOf("end"), "getBoundingClientRect").mockReturnValue(rect(390));
        expect([drawersOpen(), panes.current!.mainShown()]).toEqual([[false, true], { left: 0, top: 0, right: 390, bottom: 600 }]);
    });

    test("what a pane holds opens it from inside (`FramePane`) — a form an issue gone to asks a field of — as its strip tab does, the focus moved in, and closes it — a list sending the viewer to main — the focus back on its tab; on a wider frame, back on its rail (#1585)", async () => {
        let handle: FramePaneHandle | undefined;
        mount({ start: library({ tabs: [{ key: "cards", label: "Cards", body: <PaneParts onHandle={(pane) => { handle = pane; }} /> }] }), children: <button type="button">IN MAIN</button> });
        frameAt(390);
        const inMain = screen.getByRole("button", { name: "IN MAIN" });
        act(() => { inMain.focus(); });
        await act(async () => { handle!.open(); });
        await told();
        expect([drawerOf("start").hasAttribute("data-open"), document.activeElement]).toEqual([true, screen.getByRole("tab", { name: "Cards" })]);
        const toMain = () => screen.getByRole("button", { name: "TO MAIN" });
        await act(async () => { toMain().focus(); fireEvent.click(toMain()); });
        await told();
        expect([drawerOf("start").hasAttribute("data-open"), document.activeElement]).toEqual([false, stripTab("start")]);
        // On a wider frame the pane is pinned: opened from inside, the focus stays where the viewer has it; closed from
        // inside, it goes back to its rail.
        frameAt(1440);
        act(() => { inMain.focus(); });
        await act(async () => { handle!.open(); });
        await told();
        expect([paneOf("start"), document.activeElement]).toEqual([["pinned", false], inMain]);
        await act(async () => { toMain().focus(); fireEvent.click(toMain()); });
        await told();
        expect([paneOf("start"), document.activeElement]).toEqual([["pinned", true], screen.getByRole("button", { name: "Expand Library" })]);
    });

    test("a drawer keeps the pane's open tab across the width, under the same storage key", async () => {
        mount({ start: library() });
        frameAt(1440);
        await act(async () => { fireEvent.click(screen.getByRole("tab", { name: "Pages" })); });
        frameAt(390);
        await act(async () => { fireEvent.click(stripTab("start")); });
        expect(openTab("start")).toEqual(["Pages"]);
        expect(drawerOf("start").textContent).toContain("PAGES");
    });

    test("an item takes the second row only from its `secondRowFrom` up: the eye below a 312px frame stays in the first row, folding there (ruled 3 Nov 2026)", () => {
        const items: ToolbarItem[] = [
            phoneItems[0]!,
            { ...phoneItems[1]!, secondRowFrom: 312 },
            phoneItems[2]!,
        ];
        mount({ toolbar: items });
        const firstRow = () => [...slot("toolbar").querySelectorAll("[data-toolbar-item]")].map((el) => el.getAttribute("data-toolbar-item"));
        frameAt(390);
        expect([firstRow(), slot("sessionRow").textContent]).toEqual([["name"], "EYE ROWHISTORY ROW"]);
        frameAt(311);
        expect([firstRow(), slot("sessionRow").textContent]).toEqual([["name", "optimise"], "HISTORY ROW"]);
        frameAt(312);
        expect(firstRow()).toEqual(["name"]);
    });

    test("The rail's button and Search Records, placed by their phone order, stand at the first row's end, the slack before them — unless view tabs take it, or the builder's own items end the row (FR2)", () => {
        const turn: ToolbarItem = { key: "turn", forms: [<button type="button">LR</button>] };
        const rail: ToolbarItem = { key: "rail", forms: [<span>CHIPS</span>], phone: { form: <button type="button">RAIL</button>, order: 1 } };
        const count: ToolbarItem = { key: "count", side: "end", forms: [<span>3 ROWS</span>], phone: { form: <span>3 ROWS</span>, shrink: true } };
        const search: ToolbarItem = { key: "search", forms: [<input aria-label="FIND" />], phone: { form: <button type="button">SEARCH</button>, order: 2 } };
        /** The first row's items, by key, the one the row's slack stands before (`data-toolbar-end`) marked. */
        const firstRow = () => [...slot("toolbar").querySelectorAll("[data-toolbar-item]")]
            .map((el) => `${el.hasAttribute("data-toolbar-end") ? "| " : ""}${el.getAttribute("data-toolbar-item")}`);
        // No rail: Search Records at the row's end, after the builder's own item; on a wider frame, the row as listed.
        mount({ toolbar: [search, turn] });
        frameAt(390);
        expect(firstRow()).toEqual(["turn", "| search"]);
        frameAt(1440);
        expect(firstRow()).toEqual(["search", "turn"]);
        cleanup();
        // The count gives way before the rail's button, which leads the row's end, Search Records after it.
        mount({ toolbar: [turn, rail, count, search] });
        frameAt(390);
        expect(firstRow()).toEqual(["turn", "count", "| rail", "search"]);
        cleanup();
        // View tabs that grow take the slack; an end item of the builder's own keeps the row's end.
        mount({ toolbar: [{ key: "tabs", forms: [<span>TABS</span>], phone: { form: <span>TABS</span>, grow: true } }, turn, search] });
        frameAt(390);
        expect(firstRow()).toEqual(["tabs", "turn", "search"]);
        cleanup();
        mount({ toolbar: [turn, search, { key: "publish", side: "end", forms: [<button type="button">PUBLISH</button>] }] });
        frameAt(390);
        expect(firstRow()).toEqual(["turn", "search", "| publish"]);
    });

    test("a pane that never collapses and an { element } pane stay pinned at their sides on a phone, with no strip tab", () => {
        mount({ start: library({ collapsible: false }), end: { element: <aside>OWN PANE</aside> } });
        frameAt(390);
        expect([across(), slot("paneStrip")]).toEqual([["start", "main", "end"], null]);
    });
});

describe("BuilderFrame — a pane taken to the whole body (a hand test, 8 Dec 2026)", () => {
    test("open, a pane that offers it keeps its expand control beside its collapse; pressed, the pane lies over main from its edge to the other pane's, main inert and the other pane live, its edge following that pane's; the keyboard on its collapse, which steps it back to its width", async () => {
        mount({ start: library(), end: properties({ whole: true }), children: <button type="button">IN MAIN</button> });
        frameAt(1440);
        expect([paneOf("end"), slot("end").hasAttribute("data-pane-whole")]).toEqual([["pinned", false], false]);
        // The expand control, then the collapse at the row's end; the pane that offers no such step has none.
        const controls = () => [...slot("end").querySelectorAll("[data-dock-row] > button")].map((button) => button.getAttribute("aria-label"));
        expect(controls()).toEqual(["Expand Properties to full width", "Collapse Properties"]);
        expect(screen.queryByRole("button", { name: "Expand Library to full width" })).toBeNull();
        await press("Expand Properties to full width");
        // Over main: its slot keeps its place in the flow, so main never moves under it; main is inert, the Library live.
        expect([paneOf("end"), slot("end").hasAttribute("data-pane-whole"), slot("end").style.width, sheet("end").style.width]).toEqual([["pinned", false], true, "300px", ""]);
        expect([slot("main").hasAttribute("inert"), slot("start").hasAttribute("inert"), slot("end").hasAttribute("inert")]).toEqual([true, false, false]);
        expect([controls(), document.activeElement]).toEqual([["Restore Properties width"], screen.getByRole("button", { name: "Restore Properties width" })]);
        // From the Library's edge — its 264, open and pinned — to the frame's end; its edge follows the Library's rail as it
        // collapses, and its width as it opens again, the pane taken there all the while.
        const edges = () => [slot("end").style.getPropertyValue("--pane-whole-start"), slot("end").style.getPropertyValue("--pane-whole-end")];
        expect(edges()).toEqual(["264px", "0px"]);
        await press("Collapse Library");
        expect([paneOf("start"), edges(), slot("end").hasAttribute("data-pane-whole")]).toEqual([["pinned", true], ["44px", "0px"], true]);
        await press("Expand Library");
        expect([paneOf("start"), edges(), slot("end").hasAttribute("data-pane-whole")]).toEqual([["pinned", false], ["264px", "0px"], true]);
        await press("Restore Properties width");
        expect([paneOf("end"), slot("end").hasAttribute("data-pane-whole"), slot("main").hasAttribute("inert"), slot("start").hasAttribute("inert")]).toEqual([["pinned", false], false, false, false]);
        expect(controls()).toEqual(["Expand Properties to full width", "Collapse Properties"]);
        // …and its collapse collapses it, as ever.
        await press("Collapse Properties");
        expect(paneOf("end")).toEqual(["pinned", true]);
        // The recipe lays the sheet over main, from the pane's edge to the other pane's: jsdom lays nothing out, so the
        // recipe says it (the showcase measures it).
        const sheetCss = (system.getSlotRecipe("builderFrame") as { base: { sheet: Record<string, Record<string, unknown>> } }).base.sheet;
        expect(sheetCss["[data-pane-whole] > &"]).toMatchObject({
            position: "absolute", top: "0", bottom: "0",
            insetInlineStart: "var(--pane-whole-start, 0px)", insetInlineEnd: "var(--pane-whole-end, 0px)", transitionProperty: "inset-inline-start, inset-inline-end",
        });
        // Nothing of it is held up where no motion can be told to have played: jsdom has no animations, so no placeholder.
        expect(frame().querySelector("[data-pane-settle]")).toBeNull();
    });

    test("in a frame too narrow for both panes open beside main, a pane taken to the whole body stays there as the other opens beside it, from that pane's edge — main, under it, keeps no room; stepped back to its width, it floats there open over main rather than closing, the other kept open (a showcase spec, 8 Dec 2026)", async () => {
        mount({ start: library({ defaultCollapsed: true }), end: properties({ whole: true }) });
        // At 900 the Properties pin beside main only while the Library is on its rail: open, it would leave main 336.
        frameAt(900);
        expect([paneOf("start"), paneOf("end")]).toEqual([["pinned", true], ["pinned", false]]);
        const edges = () => [slot("end").style.getPropertyValue("--pane-whole-start"), slot("end").style.getPropertyValue("--pane-whole-end")];
        await press("Expand Properties to full width");
        expect([slot("end").hasAttribute("data-pane-whole"), edges()]).toEqual([true, ["44px", "0px"]]);
        // The Library opened: pinned beside it, the pane taken there still, from the Library's edge.
        await press("Expand Library");
        expect([paneOf("start"), paneOf("end"), slot("end").hasAttribute("data-pane-whole"), edges(), slot("main").hasAttribute("inert")])
            .toEqual([["pinned", false], ["pinned", false], true, ["264px", "0px"], true]);
        // Stepped back: at its width the frame floats it over main, open, the scrim under it; the Library stays open.
        await press("Restore Properties width");
        expect([paneOf("start"), paneOf("end"), slot("end").hasAttribute("data-pane-whole"), scrim() !== null, slot("main").hasAttribute("inert")])
            .toEqual([["pinned", false], ["overlay", false], false, true, false]);
        // The Library on its rail again: room beside main, and the Properties pin, open.
        await press("Collapse Library");
        expect([paneOf("start"), paneOf("end"), scrim()]).toEqual([["pinned", true], ["pinned", false], null]);
        // Taken there and back where it stays pinned, the step back is spent: the Library opened later closes it for lack
        // of room, as ever.
        await press("Expand Properties to full width");
        await press("Restore Properties width");
        expect([paneOf("end"), slot("end").hasAttribute("data-pane-whole")]).toEqual([["pinned", false], false]);
        await press("Expand Library");
        expect([paneOf("start"), paneOf("end")]).toEqual([["pinned", false], ["overlay", true]]);
    });

    test("taken to the whole body, a pane leaves the other floating open over it beside it — one overlay pane at a time but for it — and Esc closes that one first, then steps the pane back to its width", async () => {
        mount({ start: library({ mode: "overlay", defaultCollapsed: true }), end: properties({ mode: "overlay", whole: true }) });
        frameAt(1200);
        await press("Expand Properties to full width");
        expect([paneOf("end"), slot("end").hasAttribute("data-pane-whole"), slot("end").style.getPropertyValue("--pane-whole-start")]).toEqual([["overlay", false], true, "44px"]);
        // The Library opened from its rail: open over it, the pane taken whole still open.
        await press("Expand Library");
        expect([paneOf("start"), paneOf("end"), slot("end").hasAttribute("data-pane-whole")]).toEqual([["overlay", false], ["overlay", false], true]);
        fireEvent.keyDown(screen.getByRole("tab", { name: "Cards" }), { key: "Escape" });
        expect([paneOf("start"), paneOf("end"), slot("end").hasAttribute("data-pane-whole")]).toEqual([["overlay", true], ["overlay", false], true]);
        fireEvent.keyDown(screen.getByRole("button", { name: "Restore Properties width" }), { key: "Escape" });
        expect([paneOf("end"), slot("end").hasAttribute("data-pane-whole")]).toEqual([["overlay", false], false]);
    });

    test("Esc steps a pane taken to the whole body back to its width before anything else hears it, and so does a press on its row's own room", async () => {
        const heard: string[] = [];
        mount({ end: properties({ whole: true }), onKeyDown: (event) => { heard.push(event.key); }, children: <button type="button">IN MAIN</button> });
        frameAt(1440);
        await press("Expand Properties to full width");
        fireEvent.keyDown(screen.getByRole("button", { name: "Restore Properties width" }), { key: "Escape" });
        expect([slot("end").hasAttribute("data-pane-whole"), paneOf("end"), heard]).toEqual([false, ["pinned", false], []]);
        await press("Expand Properties to full width");
        await act(async () => { fireEvent.click(slot("end").querySelector<HTMLElement>("[data-dock-row]")!); });
        await told();
        expect([slot("end").hasAttribute("data-pane-whole"), paneOf("end")]).toEqual([false, ["pinned", false]]);
    });

    test("what main holds is told whether a pane taken to the whole body covers main (`FrameMainCovered`): not at first, then while the pane is there, and not once it steps back — by its restore control or by Esc", async () => {
        mount({ start: library(), end: properties({ whole: true }), children: <MainCovered /> });
        frameAt(1440);
        const says = () => screen.getByTestId("main-covered").textContent;
        expect(says()).toBe("seen");
        await press("Expand Properties to full width");
        expect([slot("main").hasAttribute("inert"), says()]).toEqual([true, "covered"]);
        await press("Restore Properties width");
        expect([slot("main").hasAttribute("inert"), says()]).toEqual([false, "seen"]);
        await press("Expand Properties to full width");
        expect(says()).toBe("covered");
        fireEvent.keyDown(screen.getByRole("button", { name: "Restore Properties width" }), { key: "Escape" });
        expect([slot("end").hasAttribute("data-pane-whole"), says()]).toEqual([false, "seen"]);
    });

    test("taken to the whole body, a pane that persists is so after a remount; a phone's frame, whose pane is a view over the builder, offers no such step", async () => {
        const first = mount({ end: properties({ whole: true, persist: "local" }) });
        frameAt(1440);
        await press("Expand Properties to full width");
        expect(localStorage.getItem(keptName("frame-test.end.dock.whole"))).toBe("true");
        first.unmount();
        mount({ end: properties({ whole: true, persist: "local" }) });
        frameAt(1440);
        expect(slot("end").hasAttribute("data-pane-whole")).toBe(true);
        frameAt(390);
        await act(async () => { fireEvent.click(stripTab("end")); });
        expect([drawerOf("end").hasAttribute("data-open"), drawerOf("end").hasAttribute("data-pane-whole"),
            screen.queryByRole("button", { name: "Expand Properties to full width" }), screen.queryByRole("button", { name: "Restore Properties width" })])
            .toEqual([true, false, null, null]);
    });
});
