/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * ONE overlay layer (#816): a canvas mounts no overlay machine per element — a
 * popover, a hover card and a tooltip exist only while open, whatever the
 * element count. Cells join runs, events, chips and marks as subjects of the
 * root's resolvers (#743 item 5), on the canvas and in the narrow cards. Click
 * opens the popover, hover the card, focus + Enter the popover, and Esc closes
 * it — and nothing else — and hands focus back. Resolvers run lazily, once per
 * open; `none` opens nothing; selection, click payloads and group-strip toggles
 * are unchanged; a surface whose element scrolls out of view closes.
 */

import { describe, test, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChakraProvider } from "@chakra-ui/react";
import { DateTimeType, none, printFor, some, variant } from "@elaraai/east";
import { system, UIStore } from "@elaraai/east-ui-components";
import { initializeStore } from "@elaraai/east-ui-components/internal";
import { EastChakraPlan, type PlanRootValue } from "./index.js";
import type { PlanWireRow } from "./model.js";
import { instantKey, type PlanInstantValue } from "./instant.js";
import type { PlanElementRefValue } from "./context.js";
import { oneBlock, rowId, rowSel } from "./plan.test-utils.js";

class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

/** Every IntersectionObserver the canvas creates, so a test can scroll an
 *  anchor out of view by answering for the browser. */
const observers: { cb: IntersectionObserverCallback; targets: Element[] }[] = [];
class IntersectionObserverStub {
    readonly entry: { cb: IntersectionObserverCallback; targets: Element[] };
    constructor(cb: IntersectionObserverCallback) {
        this.entry = { cb, targets: [] };
        observers.push(this.entry);
    }
    observe(el: Element) { this.entry.targets.push(el); }
    unobserve() {}
    disconnect() { this.entry.targets = []; }
    takeRecords() { return []; }
}

beforeEach(() => {
    initializeStore(new UIStore());
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = IntersectionObserverStub;
});
afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
    observers.length = 0;
    delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
});

const W27 = new Date("2026-06-29T00:00:00Z");
const W39 = new Date("2026-09-21T00:00:00Z");
const week = (n: number) => new Date(W27.getTime() + n * 7 * 86_400_000);
const t = (d: Date): PlanInstantValue => variant("time", d) as PlanInstantValue;

function run(key: string, from: number, to: number) {
    return {
        key, start: t(week(from)), end: t(week(to)), label: key.toUpperCase(),
        quantity: none, state: variant("actual", null), status: none, moved: none, icon: none,
    };
}
const spanKind = (runs: unknown[], ports: unknown[] = []) =>
    variant("span", { runs, decisions: [], ports, rollup: none });
const port = (at: number, label?: string) =>
    ({ at: t(week(at)), label: label !== undefined ? some(label) : none });

/** One WIRE row, as the source serves it — named by its test key (#822). */
function planRow(key: string, kind: unknown, parent?: string, collapsed?: boolean): PlanWireRow {
    return {
        id: rowId(key),
        parent: parent !== undefined ? some(rowId(parent)) : none,
        gutter: { label: key, id: false, sub: none, value: none, meta: none, stacked: false, swatches: [] },
        kind,
        collapsed: collapsed === true,
        pinned: false, height: none, status: none, expand: none,
    } as unknown as PlanWireRow;
}

function planRoot(rows: PlanWireRow[], opts: { popover?: unknown; hover?: unknown; onElementClick?: unknown } = {}): PlanRootValue {
    return {
        rows: variant("inline", oneBlock(rows)),
        links: [],
        axis: variant("time", {
            mode: variant("resolution", {
                window: some({ min: W27, max: W39 }), resolution: variant("week", null),
                resolutions: [],
            }),
            now: none, format: none, bounds: none,
        }),
        grain: none,
        popover: opts.popover !== undefined ? some(opts.popover) : none,
        hover: opts.hover !== undefined ? some(opts.hover) : none,
        expandRender: none, expandGutter: none, pick: none,
        slice: none, nested: none, footer: [], id: none, sources: [], editing: none, canDrop: none,
        onSelect: none, onElementClick: opts.onElementClick !== undefined ? some(opts.onElementClick) : none,
        onGroupToggle: none, onGrainChange: none, ui: none, style: none,
    } as unknown as PlanRootValue;
}

const renderPlan = (value: PlanRootValue, key: string) => render(
    <ChakraProvider value={system}>
        <EastChakraPlan value={value} storageKey={key} />
    </ChakraProvider>,
);

const printTime = printFor(DateTimeType);
/** The element refs a resolver was called with, as `kind:row/key` — the row
 *  named by its id's path (#822), a time cell by its instant's day. */
const refText = (ref: PlanElementRefValue): string => {
    switch (ref.type) {
        case "run": return `run:${ref.value.row.value.path.join("/")}/${ref.value.run}`;
        case "cell": {
            const at = ref.value.at;
            return `cell:${ref.value.row.value.path.join("/")}@${at.type === "time" ? printTime(at.value).slice(0, 10) : instantKey(at)}`;
        }
        default: return ref.type;
    }
};
/** A resolver that records its calls and opens a body named after the ref. */
function recording(label: string) {
    const calls: string[] = [];
    const fn = (ref: PlanElementRefValue) => {
        calls.push(refText(ref));
        return some(variant("Text", { value: `${label} · ${refText(ref)}`, style: none }));
    };
    return { calls, fn };
}

/** Any Zag overlay part a canvas has mounted — the fingerprint of a machine. */
const overlayParts = () => document.querySelectorAll('[data-scope="popover"],[data-scope="hover-card"],[data-scope="tooltip"]');

/**
 * Waits, each call, for the open popover to arm its dismissal. Zag arms it on
 * the document after the popover opens — the Escape listener a frame later,
 * the outside-press listener (a capture `pointerdown`) a frame and a task after
 * that, which is what this counts. A user's next input always comes later; a
 * test's can come first, and then exercises nothing.
 */
function watchPopoverArming(): () => Promise<void> {
    let armings = 0;
    let waited = 0;
    const add = EventTarget.prototype.addEventListener;
    vi.spyOn(document, "addEventListener").mockImplementation(function (
        this: Document, ...args: Parameters<EventTarget["addEventListener"]>
    ) {
        const [type, , options] = args;
        if (type === "pointerdown" && options === true
            && document.querySelector('[data-plan-overlay="popover"]') !== null) armings += 1;
        add.apply(this, args);
    } as typeof document.addEventListener);
    return async () => {
        await waitFor(() => expect(armings).toBeGreaterThan(waited));
        waited = armings;
    };
}

describe("one overlay layer (#816)", () => {
    test("50 rows × 20 elements mount NO overlay machine at rest, and exactly one surface when opened", async () => {
        const rows = Array.from({ length: 50 }, (_u, r) => planRow(`r${String(r).padStart(2, "0")}`,
            spanKind(
                Array.from({ length: 16 }, (_v, i) => run(`x${i}`, i % 10, (i % 10) + 1)),
                // Four labelled ports make twenty elements a row.
                [port(1, "in"), port(3, "out"), port(5, "in"), port(7, "out")],
            )));
        const pop = recording("POP");
        const hov = recording("HOV");
        const { container } = renderPlan(planRoot(rows, { popover: pop.fn, hover: hov.fn }), "plan-816-scale");
        expect(container.querySelectorAll("[data-run]")).toHaveLength(50 * 16);
        expect(container.querySelectorAll("[data-port][aria-label]")).toHaveLength(50 * 4);
        // The per-element design mounted a popover + hover card machine on
        // every run and a tooltip on every port — 1,800 of them. Now: none.
        expect(overlayParts()).toHaveLength(0);
        expect(pop.calls).toEqual([]);

        await userEvent.setup().click(container.querySelector(`${rowSel("r07")} [data-run="x3"]`)!);
        expect(await screen.findByText("POP · run:r07/x3")).toBeTruthy();
        // One popover, however many elements: every popover part sits in the
        // one open surface.
        expect(document.querySelectorAll('[data-scope="popover"][data-part="content"]')).toHaveLength(1);
        expect(document.querySelectorAll('[data-scope][data-part="trigger"]')).toHaveLength(0);
    });

    test("heat, table, weight and segment cells open the root's popover and hover card — each with its cell ref", async () => {
        const heat = planRow("heat", variant("heat", {
            cells: variant("heat", {
                cells: [{ at: t(week(1)), value: some(40), label: some("40") }],
                scale: { min: some(0), max: some(100), warnAt: none }, fold: variant("mean", null), format: none,
            }),
            aggregate: none, scale: none,
        }));
        const weight = planRow("weight", variant("heat", {
            cells: variant("weight", {
                cells: [{ at: t(week(2)), fraction: 0.5, planned: false }], fold: variant("mean", null), format: none,
            }),
            aggregate: none, scale: none,
        }));
        const segments = planRow("seg", variant("heat", {
            cells: variant("segments", {
                cells: [{
                    at: t(week(3)),
                    segments: [{ fill: variant("brand", null), weight: 1, label: some("all") }],
                }],
                fold: variant("sum", null), format: none,
            }),
            aggregate: none, scale: none,
        }));
        const table = planRow("tbl", variant("table", {
            series: [{
                cells: [{ at: t(week(4)), value: some(12), text: none, tone: none }],
                format: none, tone: none, strong: false, rollup: false, fold: variant("sum", null),
            }],
            split: variant("horizontal", null), aggregate: none, format: none, emphasis: variant("body", null),
        }));
        const pop = recording("POP");
        const hov = recording("HOV");
        const { container } = renderPlan(planRoot([heat, weight, segments, table], { popover: pop.fn, hover: hov.fn }), "plan-816-cells");
        const user = userEvent.setup();
        const cell = (row: string) => container.querySelector<HTMLElement>(`${rowSel(row)} [data-cell]`)!;

        await user.click(cell("heat"));
        expect(await screen.findByText("POP · cell:heat@2026-07-06")).toBeTruthy();
        await user.click(cell("weight"));
        expect(await screen.findByText("POP · cell:weight@2026-07-13")).toBeTruthy();
        await user.click(cell("seg"));
        expect(await screen.findByText("POP · cell:seg@2026-07-20")).toBeTruthy();
        await user.click(cell("tbl"));
        expect(await screen.findByText("POP · cell:tbl@2026-07-27")).toBeTruthy();
        expect(pop.calls).toEqual([
            "cell:heat@2026-07-06", "cell:weight@2026-07-13", "cell:seg@2026-07-20", "cell:tbl@2026-07-27",
        ]);

        // Hover opens the card on a cell too.
        await user.keyboard("{Escape}");
        await user.hover(cell("heat"));
        expect(await screen.findByText("HOV · cell:heat@2026-07-06")).toBeTruthy();
    });

    test("in the narrow cards, a cell opens the same popover", async () => {
        const realRect = Element.prototype.getBoundingClientRect;
        Element.prototype.getBoundingClientRect = function () {
            return { left: 0, top: 0, right: 360, bottom: 600, width: 360, height: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
        };
        try {
            const heat = planRow("heat", variant("heat", {
                cells: variant("heat", {
                    cells: [{ at: t(week(1)), value: some(40), label: some("40") }],
                    scale: { min: some(0), max: some(100), warnAt: none }, fold: variant("mean", null), format: none,
                }),
                aggregate: none, scale: none,
            }));
            const pop = recording("POP");
            const { container } = renderPlan(planRoot([heat], { popover: pop.fn }), "plan-816-narrow");
            await waitFor(() => expect(container.querySelector("[data-plan-narrow]")).toBeTruthy());
            await userEvent.setup().click(container.querySelector(`${rowSel("heat", "data-plan-card")} [data-cell]`)!);
            expect(await screen.findByText("POP · cell:heat@2026-07-06")).toBeTruthy();
        } finally {
            Element.prototype.getBoundingClientRect = realRect;
        }
    });

    /** A one-run canvas with its row selected (the gutter), so the canvas's own
     *  esc rung has something to spend, and the run's bar focused. */
    function selectedBar(key: string, popover: unknown) {
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([run("j4642", 1, 4)]))], { popover }), key);
        const row = container.querySelector<HTMLElement>(rowSel("m1"))!;
        fireEvent.click(row.children[0]!);
        expect(row.hasAttribute("data-selected")).toBe(true);
        const bar = container.querySelector<HTMLElement>('[data-run="j4642"]')!;
        act(() => bar.focus());
        expect(document.activeElement).toBe(bar);
        return { row, bar };
    }

    test("focus + Enter opens the popover; Esc closes it, and nothing else", async () => {
        const armed = watchPopoverArming();
        const pop = recording("POP");
        const { row, bar } = selectedBar("plan-816-keys", pop.fn);
        fireEvent.keyDown(bar, { key: "Enter" });
        expect(await screen.findByText("POP · run:m1/j4642")).toBeTruthy();
        // Enter again while it is open: the same open, not a second resolve.
        fireEvent.keyDown(bar, { key: "Enter" });
        expect(pop.calls).toEqual(["run:m1/j4642"]);
        await armed();
        const user = userEvent.setup();
        await user.keyboard("{Escape}");
        await waitFor(() => expect(screen.queryByText("POP · run:m1/j4642")).toBeNull());
        expect(document.activeElement).toBe(bar);
        // The popover's layer took that Esc — the selection stands.
        expect(row.hasAttribute("data-selected")).toBe(true);
        // The next one, with nothing open, returns from the element to its
        // row (#819) — one rung; the selection still stands.
        await user.keyboard("{Escape}");
        expect(document.activeElement).toBe(row);
        expect(row.hasAttribute("data-selected")).toBe(true);
        // The one after is the canvas's: it deselects.
        await user.keyboard("{Escape}");
        expect(row.hasAttribute("data-selected")).toBe(false);
        expect(pop.calls).toEqual(["run:m1/j4642"]);
    });

    test("Esc inside the open popover closes it and hands focus back to the element", async () => {
        const armed = watchPopoverArming();
        const pop = recording("POP");
        const { row, bar } = selectedBar("plan-816-return", pop.fn);
        fireEvent.keyDown(bar, { key: "Enter" });
        expect(await screen.findByText("POP · run:m1/j4642")).toBeTruthy();
        await armed();
        // Into the popover, as a reader of its body goes.
        const content = document.querySelector<HTMLElement>('[data-plan-overlay="popover"]')!;
        act(() => content.focus());
        expect(document.activeElement).toBe(content);
        await userEvent.setup().keyboard("{Escape}");
        await waitFor(() => expect(screen.queryByText("POP · run:m1/j4642")).toBeNull());
        expect(document.activeElement).toBe(bar);
        expect(row.hasAttribute("data-selected")).toBe(true);
    });

    test("an Esc inside the popover's first frame, before its layer listens, still closes only the popover", () => {
        const pop = recording("POP");
        const { row, bar } = selectedBar("plan-816-first-frame", pop.fn);
        // Synchronous from here on: no frame passes, so no layer is listening
        // and the Escape reaches the canvas — whose top rung is the popover.
        fireEvent.keyDown(bar, { key: "Enter" });
        expect(screen.getByText("POP · run:m1/j4642")).toBeTruthy();
        fireEvent.keyDown(bar, { key: "Escape" });
        expect(screen.queryByText("POP · run:m1/j4642")).toBeNull();
        expect(document.activeElement).toBe(bar);
        expect(row.hasAttribute("data-selected")).toBe(true);
    });

    test("an Escape a layer already took is not the canvas's — as a browser delivers the popover's", () => {
        // In a browser the popover's layer shuts it within the Escape's own
        // dispatch: its document listener prevents the key, and its close runs
        // at the microtask checkpoint that follows that listener. The canvas
        // meets the key with the popover already gone. jsdom holds microtasks
        // until the whole dispatch ends, so here a listener stands in for the
        // layer.
        const { row, bar } = selectedBar("plan-816-prevented", undefined);
        const layer = (e: KeyboardEvent) => { if (e.key === "Escape") e.preventDefault(); };
        document.addEventListener("keydown", layer, true);
        try {
            fireEvent.keyDown(bar, { key: "Escape" });
            expect(row.hasAttribute("data-selected")).toBe(true);
            // Not even the element's own rung ran: focus stayed on it.
            expect(document.activeElement).toBe(bar);
        } finally {
            document.removeEventListener("keydown", layer, true);
        }
        // The same key, taken by nothing nearer, is the canvas's: from the
        // element it returns to the row (#819), and from the row it deselects.
        fireEvent.keyDown(bar, { key: "Escape" });
        expect(document.activeElement).toBe(row);
        expect(row.hasAttribute("data-selected")).toBe(true);
        fireEvent.keyDown(row, { key: "Escape" });
        expect(row.hasAttribute("data-selected")).toBe(false);
    });

    test("resolvers run lazily — only on open, once per open — and `none` opens nothing", async () => {
        const hov = recording("HOV");
        const popCalls: string[] = [];
        const popover = (ref: PlanElementRefValue) => { popCalls.push(refText(ref)); return none; };
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([run("j4642", 1, 4), run("c1", 5, 6)]))],
            { popover, hover: hov.fn }), "plan-816-lazy");
        expect(hov.calls).toEqual([]);
        const bar = container.querySelector<HTMLElement>('[data-run="j4642"]')!;
        const user = userEvent.setup();
        await user.hover(bar);
        expect(await screen.findByText("HOV · run:m1/j4642")).toBeTruthy();
        // Moving about INSIDE the element is not a new open.
        fireEvent.pointerOver(bar.querySelector("span")!);
        fireEvent.pointerOver(bar);
        await act(async () => { await new Promise((r) => setTimeout(r, 250)); });
        expect(hov.calls).toEqual(["run:m1/j4642"]);
        // Leaving the element closes the card.
        await user.unhover(bar);
        await waitFor(() => expect(screen.queryByText("HOV · run:m1/j4642")).toBeNull());
        // A popover resolver answering `none` opens nothing — no empty surface.
        await user.click(container.querySelector('[data-run="c1"]')!);
        expect(popCalls).toEqual(["run:m1/c1"]);
        expect(document.querySelector('[data-scope="popover"][data-part="content"]')).toBeNull();
    });

    test("a click still selects the row and reports its element; a group strip still toggles and opens nothing", async () => {
        const clicks: unknown[] = [];
        const pop = recording("POP");
        const group = planRow("hall", variant("group", {
            summary: variant("cells", variant("heat", {
                cells: [{ at: t(week(0)), value: some(80), label: some("80") }],
                scale: { min: some(0), max: some(100), warnAt: none }, fold: variant("mean", null), format: none,
            })),
        }), undefined, true);
        const { container } = renderPlan(planRoot([
            group,
            planRow("m1", spanKind([run("j4642", 1, 4)]), "hall"),
            planRow("m2", spanKind([run("c7", 1, 4)])),
        ], { popover: pop.fn, onElementClick: (e: unknown) => { clicks.push(e); } }), "plan-816-semantics");
        const user = userEvent.setup();
        await user.click(container.querySelector('[data-run="c7"]')!);
        expect(await screen.findByText("POP · run:m2/c7")).toBeTruthy();
        expect(container.querySelector(rowSel("m2"))!.hasAttribute("data-selected")).toBe(true);
        await waitFor(() => expect(clicks).toHaveLength(1));
        expect(clicks[0]).toEqual(variant("run", { row: rowId("m2"), run: "c7" }));
        // The strip's cell is the band's toggle, not an element.
        expect(container.querySelector(`${rowSel("hall", "data-plan-group")} [data-cell]`)).toBeNull();
        await user.click(screen.getByText("80"));
        expect(container.querySelector(rowSel("m1"))).toBeTruthy();
        expect(pop.calls).toEqual(["run:m2/c7"]);
    });

    test("a second click on the same element closes its popover", async () => {
        const armed = watchPopoverArming();
        const pop = recording("POP");
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([run("j4642", 1, 4)]))], { popover: pop.fn }), "plan-816-toggle");
        const bar = container.querySelector<HTMLElement>('[data-run="j4642"]')!;
        const user = userEvent.setup();
        await user.click(bar);
        expect(await screen.findByText("POP · run:m1/j4642")).toBeTruthy();
        await armed();
        // A real click outlasts a frame, and the popover judges a press outside
        // it a frame after the press — its own element's press must not count,
        // or the click would close it and then open it again.
        await user.pointer({ keys: "[MouseLeft>]", target: bar });
        await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
        await user.pointer({ keys: "[/MouseLeft]", target: bar });
        await waitFor(() => expect(screen.queryByText("POP · run:m1/j4642")).toBeNull());
        expect(pop.calls).toEqual(["run:m1/j4642"]);
    });

    test("a surface closes once its element scrolls out of view", async () => {
        const pop = recording("POP");
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([run("j4642", 1, 4)]))], { popover: pop.fn }), "plan-816-scroll");
        const bar = container.querySelector<HTMLElement>('[data-run="j4642"]')!;
        await userEvent.setup().click(bar);
        expect(await screen.findByText("POP · run:m1/j4642")).toBeTruthy();
        const watcher = observers.find((o) => o.targets.includes(bar))!;
        expect(watcher).toBeDefined();
        act(() => watcher.cb([{ target: bar, isIntersecting: false } as unknown as IntersectionObserverEntry], {} as IntersectionObserver));
        await waitFor(() => expect(screen.queryByText("POP · run:m1/j4642")).toBeNull());
    });

    test("a labelled port shows its label as the tooltip, and hides it when the pointer leaves", async () => {
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([run("j4642", 1, 4)], [port(2, "IN · 40 k sheets")]))]), "plan-816-tip");
        const p = container.querySelector<HTMLElement>("[data-port]")!;
        const user = userEvent.setup();
        await user.hover(p);
        expect(await screen.findByText("IN · 40 k sheets")).toBeTruthy();
        await user.unhover(p);
        await waitFor(() => expect(screen.queryByText("IN · 40 k sheets")).toBeNull());
    });
});

/**
 * A label drawn cut is one hover away (#1264, #1266). jsdom computes no layout
 * and no container query, so each test draws the label's state itself: hidden
 * — the recipe's `display: none` below a letter and the ellipsis, or, in a
 * tile, the label moved off the tile's line below it — or ellipsized, its text
 * wider than its box.
 */
describe("a cut label says itself in the tooltip (#1264, #1266)", () => {
    const tooltip = () => document.querySelector('[data-plan-overlay="tooltip"]');
    /** Draws a label hidden, as the recipe's container query does below a letter and the ellipsis. */
    const hide = (label: HTMLElement) => { label.style.display = "none"; };
    /** Draws a label ellipsized: its text wider than its box. */
    const ellipsize = (label: HTMLElement) => {
        Object.defineProperty(label, "scrollWidth", { configurable: true, get: () => 120 });
        Object.defineProperty(label, "clientWidth", { configurable: true, get: () => 20 });
    };
    /** Draws a proposal's label moved off its 18px line, below it — as the recipe moves a label with no room there: the
     *  next line starts at the inside of the tile's border, the 1px of its dashed ring above the tile's bottom. */
    const offLine = (tile: HTMLElement) => {
        const rect = (top: number, height: number) =>
            ({ left: 0, right: 20, width: 20, top, bottom: top + height, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
        tile.style.borderBottom = "1px dashed";
        vi.spyOn(tile, "getBoundingClientRect").mockReturnValue(rect(0, 18));
        vi.spyOn(tile.querySelector<HTMLElement>("[data-plan-label]")!, "getBoundingClientRect").mockReturnValue(rect(17, 11));
    };
    /** Long enough for both delays (150ms) to pass, and the layer to render. */
    const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 250)); });

    test("a run bar's tooltip says its title, its machine, and its start and end date and time — whether its label is cut or whole (#1818)", async () => {
        const at = (iso: string) => t(new Date(iso));
        const timedRun = (key: string, label: string, start: string, end: string) => ({
            key, start: at(start), end: at(end), label,
            quantity: none, state: variant("actual", null), status: none, moved: none, icon: none,
        });
        const row = {
            ...planRow("p100", spanKind([
                timedRun("j4642", "Brochure run", "2026-07-06T06:15:00Z", "2026-07-06T14:30:00Z"),
                timedRun("c7", "Catalogue", "2026-07-06T22:00:00Z", "2026-07-08T06:00:00Z"),
                timedRun("w1", "Whole bar", "2026-07-13T08:00:00Z", "2026-07-13T16:00:00Z"),
            ])),
            gutter: { label: "Press 100", id: false, sub: none, value: none, meta: none, stacked: false, swatches: [] },
        } as unknown as PlanWireRow;
        const { container } = renderPlan(planRoot([row]), "plan-1818-run-tip");
        const label = (key: string) => container.querySelector<HTMLElement>(`[data-run="${key}"] [data-plan-label]`)!;
        hide(label("j4642"));
        ellipsize(label("c7"));
        const user = userEvent.setup();
        const cases = [
            ["j4642", "Brochure run · Press 100 · Jul 6, 2026 · 06:15–14:30"],
            ["c7", "Catalogue · Press 100 · Jul 6, 2026, 22:00 – Jul 8, 2026, 06:00"],
            // Drawn whole: a run still says when and where on hover.
            ["w1", "Whole bar · Press 100 · Jul 13, 2026 · 08:00–16:00"],
        ] as const;
        for (const [key, text] of cases) {
            const bar = container.querySelector<HTMLElement>(`[data-run="${key}"]`)!;
            await user.hover(bar);
            await waitFor(() => expect(tooltip()?.textContent, key).toBe(text));
            await user.unhover(bar);
            await waitFor(() => expect(tooltip(), key).toBeNull());
        }
    });

    test("a hover card open on the element says more: the tooltip gives way — and where the resolver opens none, the tooltip says the run's details", async () => {
        const hov = recording("HOV");
        const hover = (ref: PlanElementRefValue) => (ref.type === "run" && ref.value.run === "j4642" ? hov.fn(ref) : none);
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([run("j4642", 1, 4), run("c7", 5, 6)]))], { hover }), "plan-1264-card");
        for (const key of ["j4642", "c7"]) hide(container.querySelector<HTMLElement>(`[data-run="${key}"] [data-plan-label]`)!);
        const user = userEvent.setup();
        await user.hover(container.querySelector<HTMLElement>('[data-run="j4642"]')!);
        expect(await screen.findByText("HOV · run:m1/j4642")).toBeTruthy();
        await settle();
        expect(tooltip()).toBeNull();
        await user.unhover(container.querySelector<HTMLElement>('[data-run="j4642"]')!);
        await waitFor(() => expect(screen.queryByText("HOV · run:m1/j4642")).toBeNull());
        await user.hover(container.querySelector<HTMLElement>('[data-run="c7"]')!);
        await waitFor(() => expect(tooltip()?.textContent).toBe("C7 · m1 · Aug 3, 2026, 00:00 – Aug 10, 2026, 00:00"));
    });

    test("a popover open on the element takes the space over it: its tooltip gives way — one open as the click comes, and one asked for after it — and says itself again once the popover closes", async () => {
        const armed = watchPopoverArming();
        const pop = recording("POP");
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([run("j4642", 1, 4), run("c7", 5, 6)]))], { popover: pop.fn }), "plan-popover-tip");
        const bar = container.querySelector<HTMLElement>('[data-run="j4642"]')!;
        const other = container.querySelector<HTMLElement>('[data-run="c7"]')!;
        const own = "J4642 · m1 · Jul 6, 2026, 00:00 – Jul 27, 2026, 00:00";
        const user = userEvent.setup();

        // The pointer rests on the bar: its tooltip. The click: its popover, and no tooltip lying on it.
        await user.hover(bar);
        await waitFor(() => expect(tooltip()?.textContent).toBe(own));
        await user.click(bar);
        expect(await screen.findByText("POP · run:m1/j4642")).toBeTruthy();
        expect(tooltip()).toBeNull();

        // Off the bar and onto it again, the popover still open: the tooltip asked for now is not drawn either.
        await user.unhover(bar);
        await user.hover(bar);
        await settle();
        expect(tooltip()).toBeNull();
        expect(screen.getByText("POP · run:m1/j4642")).toBeTruthy();

        // Another bar's tooltip is its own: the popover is not over it.
        await user.hover(other);
        await waitFor(() => expect(tooltip()?.textContent).toBe("C7 · m1 · Aug 3, 2026, 00:00 – Aug 10, 2026, 00:00"));

        // Back on the bar, and its popover closed: what hovering it says is said again.
        await user.hover(bar);
        await settle();
        expect(tooltip()).toBeNull();
        await armed();
        await user.keyboard("{Escape}");
        await waitFor(() => expect(screen.queryByText("POP · run:m1/j4642")).toBeNull());
        await waitFor(() => expect(tooltip()?.textContent).toBe(own));
    });

    test("a chip's label and a rollup band's caption say themselves the same way", async () => {
        const chip = (key: string, from: number, to: number) => ({
            key, from: t(week(from)), to: t(week(to)), label: `Shift ${key}`, state: variant("confirmed", null), status: none, icon: none,
        });
        const parent = planRow("hall", variant("span", { runs: [], decisions: [], ports: [], rollup: some(variant("union", null)) }));
        const { container } = renderPlan(planRoot([
            planRow("crew", variant("cards", { chips: [chip("s1", 1, 2)] })),
            parent,
            // Two runs over one interval: one band, its caption their count.
            planRow("m1", spanKind([run("j4642", 1, 4), run("j4643", 2, 5)]), "hall"),
        ]), "plan-1264-chip-band");
        const user = userEvent.setup();
        hide(container.querySelector<HTMLElement>('[data-chip="s1"] [data-plan-label]')!);
        await user.hover(container.querySelector<HTMLElement>('[data-chip="s1"]')!);
        await waitFor(() => expect(tooltip()?.textContent).toBe("Shift s1"));
        await user.unhover(container.querySelector<HTMLElement>('[data-chip="s1"]')!);
        await waitFor(() => expect(tooltip()).toBeNull());
        const band = container.querySelector<HTMLElement>(`${rowSel("hall")} [data-plan-band]`)!;
        const caption = band.querySelector<HTMLElement>("[data-plan-label]")!;
        expect(caption.textContent).not.toBe("");
        ellipsize(caption);
        await user.hover(band);
        await waitFor(() => expect(tooltip()?.textContent).toBe(caption.textContent));
    });

    test("a tile's label says itself the same way (#1266) — a labelled tile's ellipsized, a proposal's `plan` moved off its line; a label whole on its line says nothing", async () => {
        const tile = (key: string, at: number, label: string | undefined, state: unknown) => ({
            key, at: t(week(at)), lane: none, label: label !== undefined ? some(label) : none, icon: none, state,
            status: none, color: none, colorPalette: none, stretch: none, content: none, animation: none,
        });
        const { container } = renderPlan(planRoot([planRow("van", variant("buckets", {
            lanes: [], markers: [],
            events: [
                tile("e1", 1, "PROOF", variant("estimated", null)),
                tile("e2", 3, undefined, variant("proposed", variant("recommended", null))),
                tile("e3", 5, "S-A", variant("confirmed", null)),
            ],
        }))]), "plan-1266-tile");
        const tileOf = (key: string) => container.querySelector<HTMLElement>(`[data-event="${key}"]`)!;
        ellipsize(tileOf("e1").querySelector<HTMLElement>("[data-plan-label]")!);
        offLine(tileOf("e2"));
        const user = userEvent.setup();
        for (const [key, text] of [["e1", "PROOF"], ["e2", "plan"]] as const) {
            await user.hover(tileOf(key));
            await waitFor(() => expect(tooltip()?.textContent, key).toBe(text));
            await user.unhover(tileOf(key));
            await waitFor(() => expect(tooltip(), key).toBeNull());
        }
        // Whole on its line: its hover says nothing.
        await user.hover(tileOf("e3"));
        await settle();
        expect(tooltip()).toBeNull();
    });
});
