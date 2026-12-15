/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Virtualization and measurement (#812) — the canvas body as its virtualizer
 * sees it. jsdom lays nothing out, so the geometry the frame READS is stubbed
 * (the viewport's height, the header's height, where the rows sit against a
 * scrolling ancestor) and the geometry it WRITES is read back from the DOM:
 * the extent (`data-virtual-extent`) and the one translated column the fixed
 * rows ride in, whose offset is the virtualizer's start for its first row.
 * And a chart row folds its layers as the frame mounts it (#1798): one the
 * frame does not mount folds nothing.
 */

import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup, fireEvent, act, waitFor } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { none, some, variant } from "@elaraai/east";
import { system, UIStore, registerReactiveTracker, type ReactiveTracker } from "@elaraai/east-ui-components";
import { initializeStore } from "@elaraai/east-ui-components/internal";
import { setVirtualRowsMeasureProbe } from "@elaraai/east-ui-components/testing";
import { EastChakraPlan, type PlanRootValue } from "./index.js";
import type { PlanRowId, PlanWireRow } from "./model.js";
import { setBodyRowMountProbe } from "./rows/BodyRow.js";
import type { ChartKindValue } from "./rows/chart-geometry.js";
import { setChartFoldProbe } from "./derive.js";
import type { PlanInstantValue } from "./instant.js";
import { blocksSource, oneBlock, keySurface, rowId, rowKey, rowSel, testKeyOf } from "./plan.test-utils.js";
import { PLAN_GEOMETRY } from "./geometry.js";
import { PLAN_PAGE_SIZE } from "./use-plan-paging.js";

// Every re-measure the row frame makes is counted, through its probe: the
// frame and the TanStack it drives are east-ui-components' bundle, which no
// mock here reaches (#1177). (A re-measure is what a height change must cost
// and what a selection must not.)
const counted = { measure: 0 };

// A ResizeObserver the test can fire — "the header grew" is a resize.
const resizeObservers = new Set<{ fire(): void }>();
class ResizeObserverStub {
    private readonly cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) { this.cb = cb; }
    observe(_target?: Element) { resizeObservers.add(this); }
    unobserve() {}
    disconnect() { resizeObservers.delete(this); }
    fire() { this.cb([], this as unknown as ResizeObserver); }
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;
const fireResize = () => act(() => { for (const o of [...resizeObservers]) o.fire(); });

// ── Layout stand-ins ──────────────────────────────────────────────────────
/** The bounded frame's viewport. */
let viewport = 400;
/** The sticky header's height without the focus bar, and the bar's own. */
let headerBase = 40;
const FOCUS_BAR = 30;
/** A scrolling ancestor's viewport (the unbounded tests). */
const SCROLLER = 600;

function stubbedHeight(el: Element): number {
    if (el.getAttribute("data-virtual-rows") === "bounded") return viewport;
    if (el.hasAttribute("data-plan-header")) {
        return headerBase + (el.querySelector("[data-plan-focusbar]") !== null ? FOCUS_BAR : 0);
    }
    if (el.hasAttribute("data-test-scroller")) return SCROLLER;
    return 0;
}
const realOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!;
const realClientHeight = Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight")!;
const realRect = Element.prototype.getBoundingClientRect;

beforeEach(() => {
    initializeStore(new UIStore());
    counted.measure = 0;
    setVirtualRowsMeasureProbe(() => { counted.measure += 1; });
    viewport = 400;
    headerBase = 40;
    // TanStack sizes a scroll element by `offsetHeight`; the R2 clamp reads
    // `clientHeight` — both answer from the stand-in.
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
        configurable: true,
        get(this: HTMLElement) { return stubbedHeight(this); },
    });
    Object.defineProperty(Element.prototype, "clientHeight", {
        configurable: true,
        get(this: Element) { return stubbedHeight(this); },
    });
});
afterEach(() => {
    cleanup();
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", realOffsetHeight);
    Object.defineProperty(Element.prototype, "clientHeight", realClientHeight);
    Element.prototype.getBoundingClientRect = realRect;
    setBodyRowMountProbe(undefined);
    setVirtualRowsMeasureProbe(undefined);
});

// ── Fixtures ──────────────────────────────────────────────────────────────
const W27 = new Date("2026-06-29T00:00:00Z");
const W39 = new Date("2026-09-21T00:00:00Z");
const t = (d: Date): PlanInstantValue => variant("time", d) as PlanInstantValue;

/** One WIRE row, as the source serves it — named by its test key (#822); a
 *  `sub` line makes its gutter two lines (42px). */
function planRow(key: string, kind: unknown, opts?: { parent?: string; expand?: unknown; sub?: string }): PlanWireRow {
    return {
        id: rowId(key),
        parent: opts?.parent !== undefined ? some(rowId(opts.parent)) : none,
        gutter: {
            label: key, id: false, sub: opts?.sub !== undefined ? some(opts.sub) : none,
            value: none, meta: none, stacked: false, swatches: [],
        },
        kind,
        collapsed: false, pinned: false, height: none, status: none,
        expand: opts?.expand !== undefined ? some(opts.expand) : none,
    } as unknown as PlanWireRow;
}
const span = () => variant("span", { runs: [], decisions: [], ports: [], rollup: none });
const group = (): PlanWireRow["kind"] => variant("group", { summary: variant("none", null) });
/** A spark chart its expand control toggles to expanded (32px ↔ 88px, #1680's review). */
const chart = () => variant("chart", {
    layers: [], left: none, right: none,
    height: variant("spark", null), expandedHeight: none, expandable: true, grid: true, legend: true, tooltip: true,
});
const expandable = (px: string) => ({ height: some(px), axis: variant("keep", null) });
const pad = (i: number, width: number) => String(i).padStart(width, "0");

function planRoot(rows: PlanWireRow[], opts?: { height?: string; source?: unknown; expandRender?: boolean; links?: unknown[] }): PlanRootValue {
    return {
        rows: opts?.source !== undefined ? variant("paged", blocksSource(opts.source)) : variant("inline", oneBlock(rows)),
        windowEntries: BigInt(PLAN_PAGE_SIZE),
        links: opts?.links ?? [],
        axis: variant("time", {
            mode: variant("resolution", {
                window: some({ min: W27, max: W39 }), resolution: variant("week", null),
                resolutions: [],
            }),
            now: none, format: none, bounds: none,
        }),
        grain: none,
        popover: none, hover: none,
        expandRender: opts?.expandRender === true
            ? some((id: PlanRowId) => variant("Text", { value: `R · ${id.value.path.join("/")}`, style: none }))
            : none,
        pick: none, slice: none, nested: none, footer: [],
        id: none, sources: [], editing: none, canDrop: none,
        onSelect: none, onElementClick: none,
        onGroupToggle: none, onGrainChange: none, ui: none,
        style: opts?.height !== undefined
            ? some({ height: some(opts.height), maxHeight: none, density: none, gutterWidth: none })
            : none,
    } as unknown as PlanRootValue;
}

function renderPlan(value: PlanRootValue, key: string) {
    return render(
        <ChakraProvider value={system}>
            <EastChakraPlan value={value} storageKey={key} />
        </ChakraProvider>,
    );
}

// ── Reading the frame back ────────────────────────────────────────────────
const frameOf = (c: HTMLElement) => c.querySelector('[data-virtual-rows="bounded"]') as HTMLElement;
const extentOf = (c: HTMLElement) =>
    Number(c.querySelector("[data-virtual-extent]")!.getAttribute("data-virtual-extent"));
/** The first mounted row's index and where the virtualizer placed it — the
 *  fixed rows ride ONE translated column, so its offset is that row's start. */
function columnOf(c: HTMLElement): { first: number; top: number } {
    const first = c.querySelector("[data-virtual-extent] [data-index]") as HTMLElement;
    const match = /translateY\((-?[\d.]+)px\)/.exec((first.parentElement as HTMLElement).style.transform);
    return { first: Number(first.dataset["index"]), top: Number(match![1]) };
}
const scrollFrame = (c: HTMLElement, px: number) => {
    const frame = frameOf(c);
    frame.scrollTop = px;
    fireEvent.scroll(frame);
};
/** Where row `i` must start, given every row's height. */
const startOf = (heights: readonly number[], i: number) => heights.slice(0, i).reduce((a, b) => a + b, 0);

describe("Plan heights at a constant row count (#812, #743 item 1)", () => {
    // r00 (expandable) · chart · r01…r59 — 61 rows in a 400px frame.
    const rows = () => [
        planRow("r00", span(), { expand: expandable("120px") }),
        planRow("chart", chart()),
        ...Array.from({ length: 59 }, (_u, i) => planRow(`r${pad(i + 1, 2)}`, span())),
    ];

    test("a chart toggle moves every following row by exactly the delta, and the extent follows — both ways", () => {
        const { container } = renderPlan(planRoot(rows(), { height: "400px", expandRender: true }), "plan-812-chart");
        const rest = Array.from({ length: 61 }, () => 32);
        expect(extentOf(container)).toBe(startOf(rest, 61));

        // Spark → expanded: +56px at a constant count.
        fireEvent.click(container.querySelector(`${rowSel("chart")} [data-plan-control="expand"]`)!);
        const open = rest.map((h, i) => (i === 1 ? 88 : h));
        expect(extentOf(container)).toBe(startOf(open, 61));
        // Deep in the canvas, the first mounted row sits where the NEW heights
        // put it — the old measurements kept it 56px too high, over the chart.
        scrollFrame(container, 1200);
        const deep = columnOf(container);
        expect(deep.first).toBeGreaterThan(1);
        expect(deep.top).toBe(startOf(open, deep.first));

        // Expanded → spark: back by the same delta.
        scrollFrame(container, 0);
        fireEvent.click(container.querySelector(`${rowSel("chart")} [data-plan-control="expand"]`)!);
        expect(extentOf(container)).toBe(startOf(rest, 61));
        scrollFrame(container, 1200);
        const back = columnOf(container);
        expect(back.top).toBe(startOf(rest, back.first));
    });

    test("opening and closing an expand render re-lays every row: the focal row grows, the rest strip, the extent follows", () => {
        const { container } = renderPlan(planRoot(rows(), { height: "400px", expandRender: true }), "plan-812-expand");
        fireEvent.click(container.querySelector(`${rowSel("r00")} [data-plan-control="expand"]`)!);
        // The clamp floors the render at 88px here (400 − strips − chrome < 0),
        // so r00 is 32 + 88 and every other row a 16px strip.
        const focused = Array.from({ length: 61 }, (_u, i) => (i === 0 ? 32 + 88 : 16));
        expect(extentOf(container)).toBe(startOf(focused, 61));
        scrollFrame(container, 600);
        const deep = columnOf(container);
        expect(deep.first).toBeGreaterThan(0);
        expect(deep.top).toBe(startOf(focused, deep.first));

        scrollFrame(container, 0);
        fireEvent.keyDown(keySurface(container), { key: "Escape" });
        const rest = Array.from({ length: 61 }, () => 32);
        expect(extentOf(container)).toBe(startOf(rest, 61));
        scrollFrame(container, 1200);
        const back = columnOf(container);
        expect(back.top).toBe(startOf(rest, back.first));
    });
});

describe("Plan rows are keyed (#812)", () => {
    // Three groups of five: collapsing the FIRST moves every other row up.
    const rows = () => ["A", "B", "C"].flatMap((g) => [
        planRow(g, group()),
        ...Array.from({ length: 5 }, (_u, i) => planRow(`${g.toLowerCase()}${i + 1}`, span(), { parent: g })),
    ]);
    const survivors = ["A", "B", "b1", "b2", "b3", "b4", "b5", "C", "c1", "c2", "c3", "c4", "c5"];

    for (const mode of ["bounded", "unbounded"] as const) {
        test(`${mode}: collapsing a group keeps every surviving row's component instance`, () => {
            viewport = 2_000;                                   // every row mounted, before and after
            const events: string[] = [];
            setBodyRowMountProbe((key, phase) => events.push(`${phase} ${testKeyOf(key)}`));
            const { container } = renderPlan(
                planRoot(rows(), mode === "bounded" ? { height: "2000px" } : undefined), `plan-812-keys-${mode}`);
            expect(container.querySelectorAll("[data-plan-row]")).toHaveLength(15);
            events.length = 0;

            fireEvent.click(container.querySelector(rowSel("A", "data-plan-group"))!);
            expect(container.querySelector(rowSel("a1"))).toBeNull();
            // The hidden rows went; no row that is still on screen was
            // unmounted or mounted again. Keyed by index, the instances that
            // had drawn c1…c5 unmounted while c1…c5 moved up into instances
            // that had drawn other rows.
            const moved = events.filter((e) => survivors.includes(e.split(" ")[1]!));
            expect(moved).toEqual([]);
            expect(events.filter((e) => e.startsWith("unmount")).sort())
                .toEqual(["unmount a1", "unmount a2", "unmount a3", "unmount a4", "unmount a5"]);
        });
    }
});

describe("Plan re-measures on heights, never on selection (#812)", () => {
    test("selecting rows and moving the cursor re-measure nothing; a chart toggle re-measures once", () => {
        const { container } = renderPlan(planRoot([
            ...Array.from({ length: 10 }, (_u, i) => planRow(`r${i}`, span())),
            planRow("chart", chart()),
        ], { height: "400px" }), "plan-812-measure");
        expect(counted.measure).toBe(0);

        fireEvent.click(container.querySelector(rowSel("r2"))!);
        fireEvent.click(container.querySelector(rowSel("r3"))!);
        expect(container.querySelector(rowSel("r3"))!.hasAttribute("data-selected")).toBe(true);
        const plot = container.querySelector(rowSel("r1"))!.children[1] as HTMLElement;
        Object.defineProperty(plot, "getBoundingClientRect", {
            value: () => ({ left: 0, top: 0, right: 1000, bottom: 32, width: 1000, height: 32, x: 0, y: 0, toJSON: () => ({}) }),
        });
        fireEvent.pointerMove(plot, { clientX: 400 });
        fireEvent.pointerMove(plot, { clientX: 600 });
        expect(counted.measure).toBe(0);

        // The control: a height that moves IS re-measured — exactly once.
        fireEvent.click(container.querySelector(`${rowSel("chart")} [data-plan-control="expand"]`)!);
        expect(counted.measure).toBe(1);
    });
});

describe("a chart row folds as the frame mounts it (#1798)", () => {
    const DAY = 86_400_000;
    /** A line of a point a day across the window, in a layer named for its row: what its folds are told apart by. */
    const daily = (name: string) => variant("chart", {
        layers: [variant("line", {
            points: Array.from({ length: 84 }, (_u, d) => ({ t: t(new Date(W27.getTime() + d * DAY)), y: d % 7 })),
            axis: variant("left", null), breach: none, fold: variant("mean", null),
            style: { label: some(name), color: none, curve: none, width: none, dash: none, dots: false, fillOpacity: none, opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none },
        })],
        left: none, right: none, height: variant("expanded", null), expandedHeight: none, expandable: false,
        grid: true, legend: true, tooltip: true,
    });
    /** The row a fold was made for: its line's name. */
    const rowOf = (chart: ChartKindValue): string => {
        const layer = chart.layers[0];
        return layer !== undefined && layer.type === "line" && layer.value.style.label.type === "some" ? layer.value.style.label.value : "";
    };
    const mounted = (c: HTMLElement) => [...c.querySelectorAll("[data-plan-row]")].map((row) => testKeyOf(row.getAttribute("data-plan-row")!));

    test("sixty-one chart rows of daily points in a 400px frame, a week a column: the rows it mounts fold, each once, and no other — a scroll folds the rows it brings in, and back, nothing", () => {
        const folded: string[] = [];
        setChartFoldProbe((chart) => folded.push(rowOf(chart)));
        try {
            const rows = Array.from({ length: 61 }, (_u, i) => planRow(`c${pad(i, 2)}`, daily(`c${pad(i, 2)}`)));
            const { container } = renderPlan(planRoot(rows, { height: "400px" }), "plan-1798-mount");
            const first = mounted(container);
            expect(first.length).toBeGreaterThan(0);
            expect(first.length).toBeLessThan(61);
            expect([...folded].sort()).toEqual([...first].sort());
            // Deep in the frame, the rows it brings in fold, each once.
            scrollFrame(container, 40 * 88);
            const deep = mounted(container);
            expect(deep.some((key) => !first.includes(key))).toBe(true);
            expect([...folded].sort()).toEqual([...new Set([...first, ...deep])].sort());
            // Back at the top, every row it shows folded there before: nothing folds again.
            const before = folded.length;
            scrollFrame(container, 0);
            expect(mounted(container).every((key) => first.includes(key))).toBe(true);
            expect(folded).toHaveLength(before);
        } finally {
            setChartFoldProbe(undefined);
        }
    });
});

describe("Plan expand clamp reads the LIVE header (#812)", () => {
    test("the render is the body minus the strips minus the header WITH its focus bar — and follows the header when it grows", () => {
        viewport = 600;
        const { container } = renderPlan(planRoot([
            planRow("r0", span(), { expand: expandable("500px") }),
            ...Array.from({ length: 9 }, (_u, i) => planRow(`r${i + 1}`, span())),
        ], { height: "600px", expandRender: true }), "plan-812-clamp");
        fireEvent.click(container.querySelector(`${rowSel("r0")} [data-plan-control="expand"]`)!);
        expect(container.querySelector("[data-plan-focusbar]")).toBeTruthy();
        // 600 − (32 + 9 × 16 strips) − (40 + the 30px focus bar) = 354px of
        // render: r0 is 32 + 354, the strips 16 each. A header measured
        // before the focus bar mounted (40px) would have made it 384.
        const strips = 9 * 16;
        expect(extentOf(container)).toBe(32 + (600 - (32 + strips) - (40 + FOCUS_BAR)) + strips);

        // The toolbar wraps: the header grows 20px and the render gives it back.
        headerBase = 60;
        fireResize();
        expect(extentOf(container)).toBe(32 + (600 - (32 + strips) - (60 + FOCUS_BAR)) + strips);
    });
});

describe("Plan large unbounded canvases (#812)", () => {
    test("10,000 inline rows with no height mount what the scrolling ancestor shows — and scrolling it reveals more", () => {
        // The rows' top moves against the ancestor as it scrolls.
        let scrolled = 0;
        Element.prototype.getBoundingClientRect = function (this: Element) {
            if (this.hasAttribute("data-virtual-extent")) {
                return { x: 0, y: -scrolled, top: -scrolled, left: 0, right: 1000, bottom: -scrolled, width: 1000, height: 0, toJSON: () => ({}) } as DOMRect;
            }
            return realRect.call(this);
        };
        const rows = Array.from({ length: 10_000 }, (_u, i) => planRow(`r${pad(i, 5)}`, span()));
        const { container } = render(
            <ChakraProvider value={system}>
                <div data-test-scroller="" style={{ height: `${SCROLLER}px`, overflowY: "auto" }}>
                    <EastChakraPlan value={planRoot(rows)} storageKey="plan-812-large" />
                </div>
            </ChakraProvider>,
        );
        expect(container.querySelector('[data-virtual-rows="ancestor"]')).toBeTruthy();
        expect(container.querySelector(rowSel("r00000"))).toBeTruthy();
        expect(container.querySelectorAll("[data-plan-row]").length).toBeLessThan(100);
        // The frame is as tall as all of its rows — it still grows to content.
        expect(extentOf(container)).toBe(10_000 * 32);

        const scroller = container.querySelector("[data-test-scroller]") as HTMLElement;
        scrolled = 5_000 * 32;
        scroller.scrollTop = scrolled;
        fireEvent.scroll(scroller);
        expect(container.querySelector(rowSel("r05000"))).toBeTruthy();
        expect(container.querySelector(rowSel("r00000"))).toBeNull();
        expect(container.querySelectorAll("[data-plan-row]").length).toBeLessThan(100);
    });

    test("below 400 rows an unbounded inline canvas still renders every row in flow", () => {
        const rows = Array.from({ length: 399 }, (_u, i) => planRow(`r${pad(i, 3)}`, span()));
        const { container } = renderPlan(planRoot(rows), "plan-812-below");
        expect(container.querySelector("[data-virtual-rows]")).toBeNull();
        expect(container.querySelectorAll("[data-plan-row]")).toHaveLength(399);
    });
});

describe("Plan narrow paged demand (#812)", () => {
    /** A phone-width body (the adaptive contract reads its rect). */
    const phoneWidth = () => {
        Element.prototype.getBoundingClientRect = function () {
            return { left: 0, top: 0, right: 360, bottom: 600, width: 360, height: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
        };
    };
    /** 2,000 elements, one row each — ten windows. Records the windows asked; a window in `held` stays in flight while it is. */
    function source2k(held: ReadonlySet<number> = new Set()) {
        const asked: number[] = [];
        const value = {
            id: "dom-812-narrow",
            page: (offset: bigint) => {
                const from = Number(offset);
                asked.push(from / 200);
                if (held.has(from / 200)) return none;
                return some(Array.from({ length: Math.max(0, Math.min(200, 2_000 - from)) }, (_u, i) =>
                    planRow(`u${pad(from + i, 4)}`, span())));
            },
            total: () => some(2_000n),
            seek: none,
            revision: () => none,
            refresh: () => null,
        };
        return { value, asked };
    }
    const realIO = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
    afterEach(() => { (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = realIO; });

    test("a narrow paged canvas over 2,000 rows reaches its last window by scrolling", async () => {
        phoneWidth();
        // An IntersectionObserver the test drives: "scrolling" is cards coming
        // into view.
        const io: { callback: IntersectionObserverCallback | undefined } = { callback: undefined };
        (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
            constructor(cb: IntersectionObserverCallback) { io.callback = cb; }
            observe() {}
            unobserve() {}
            disconnect() {}
            takeRecords() { return []; }
        };
        const inView = (els: Element[]) => act(() => {
            io.callback!(els.map((target) => ({ target, isIntersecting: true }) as IntersectionObserverEntry),
                {} as IntersectionObserver);
        });

        const { value: source, asked } = source2k();
        const { container } = renderPlan(planRoot([], { source }), "plan-812-narrow");
        await vi.waitFor(() => expect(container.querySelector(rowSel("u0000", "data-plan-card"))).toBeTruthy());
        expect(container.querySelector("[data-plan-narrow]")).toBeTruthy();
        // At rest the demand is the opening ring — windows 0–2, no further.
        expect(Math.max(...asked)).toBe(2);

        const last = () => container.querySelector(rowSel("u1999", "data-plan-card"));
        let tailShown = false;
        // Scroll: the list's last card comes into view, then its "N more
        // rows" is tapped. Only loaded rows are ever revealed — the demand
        // comes from the cards on screen, and it stays AHEAD of the reader:
        // the list never runs out and asks for the next window itself.
        for (let step = 0; step < 400 && last() === null; step++) {
            const cards = container.querySelectorAll("[data-plan-card]");
            inView([cards[cards.length - 1]!]);
            tailShown ||= container.querySelector('[data-plan-more="source"]') !== null;
            const more = container.querySelector('[data-plan-more="rows"]');
            if (more !== null) fireEvent.click(more);
            await act(async () => {});
        }
        // The source's last row is a card of the list.
        expect(last()).toBeTruthy();
        expect(tailShown).toBe(false);
        // Window by window, each asked once — it followed the list.
        expect(asked.filter((w) => w === 9)).toHaveLength(1);
        // A scale test's deadline, as the Sheet's and the record cache's have: two thousand cards revealed a few at a
        // time take 28 s on a hosted runner at its usual speed, 41 s on a slower one, and ran past the package's 60 s on
        // one at half speed (10 Nov 2026) with nothing wrong in what it drew.
    }, 120_000);

    test("with no IntersectionObserver the list's tail still asks for the next window once every row is shown — placeholder cards, saying nothing, busy while it is read", async () => {
        phoneWidth();
        delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
        // Window 3, past the opening ring, stays in flight: the tail stands while it is read.
        const { value: source, asked } = source2k(new Set([3]));
        const { container } = renderPlan(planRoot([], { source }), "plan-812-narrow-tap");
        await vi.waitFor(() => expect(container.querySelector(rowSel("u0000", "data-plan-card"))).toBeTruthy());
        expect(Math.max(...asked)).toBe(2);
        // Nothing reports the viewport, so the resident rows run out: reveal
        // them all, and the list ends in the tail band in list form —
        // placeholder cards at a row card's height, saying nothing (#1398, CL2, CL3).
        for (let step = 0; step < 200 && container.querySelector('[data-plan-more="rows"]') !== null; step++) {
            fireEvent.click(container.querySelector('[data-plan-more="rows"]')!);
        }
        const tail = container.querySelector('[data-plan-more="source"]')!;
        expect(tail.querySelectorAll("[data-placeholder-card]").length).toBeGreaterThan(0);
        expect(tail.textContent).toBe("");
        // With no observer to say it came into view, its showing asked for the window past the run, which is on its way.
        expect(asked).toContain(3);
        expect(tail.getAttribute("aria-busy")).toBe("true");
    });
});

// ── Paged canvases page by parents (#823) ───────────────────────────────────
/** Where a mounted body item starts: its column's top, plus every mounted item
 *  above it — a row's `data-plan-h`, a band's `data-plan-px`. */
function topOf(c: HTMLElement, el: Element): number {
    let at = columnOf(c).top;
    for (const wrapper of c.querySelectorAll<HTMLElement>("[data-virtual-extent] [data-index]")) {
        if (wrapper.contains(el)) return at;
        const sized = wrapper.querySelector("[data-plan-h], [data-plan-px]")!;
        at += Number(sized.getAttribute("data-plan-h") ?? sized.getAttribute("data-plan-px"));
    }
    throw new Error("the item is not mounted");
}
/** The frame scrolls through `scrollTo`, which jsdom lacks: a write lands on
 *  scrollTop — and, when `notify`, sends its scroll event, as a browser's does. */
function stubScrollTo(notify: boolean): () => void {
    const proto = HTMLElement.prototype as unknown as { scrollTo?: (options: ScrollToOptions) => void };
    const real = proto.scrollTo;
    proto.scrollTo = function (this: HTMLElement, options: ScrollToOptions) {
        if (options.top === undefined) return;
        this.scrollTop = options.top;
        if (notify) this.dispatchEvent(new Event("scroll"));
    };
    return () => {
        if (real === undefined) delete proto.scrollTo;
        else proto.scrollTo = real;
    };
}

describe("the sticky parent (#823)", () => {
    // Hall 1 holds a cell of forty presses — a parent inside a parent — and
    // hall 2 ten. A band is 26px, a press 32px.
    const rows = () => [
        planRow("H1", group()),
        planRow("H1a", group(), { parent: "H1" }),
        ...Array.from({ length: 40 }, (_u, i) => planRow(`H1a-p${pad(i, 2)}`, span(), { parent: "H1a" })),
        planRow("H2", group()),
        ...Array.from({ length: 10 }, (_u, i) => planRow(`H2-p${pad(i, 2)}`, span(), { parent: "H2" })),
    ];
    const INSIDE_H1A = 2 * 26 + 10 * 32 + 5;
    const H2_TOP = 2 * 26 + 40 * 32;
    // A scroll it asks for is clamped to the frame's scroll height, which
    // jsdom reports as 0: the frame scrolls as far as it is asked.
    const realScrollHeight = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight")!;
    let restore: () => void = () => {};
    beforeEach(() => {
        restore = stubScrollTo(true);
        Object.defineProperty(Element.prototype, "scrollHeight", {
            configurable: true,
            get(this: Element) { return this.getAttribute("data-virtual-rows") === "bounded" ? 1_000_000 : 0; },
        });
    });
    afterEach(() => {
        restore();
        Object.defineProperty(Element.prototype, "scrollHeight", realScrollHeight);
    });
    const sticky = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-plan-sticky]");

    for (const arm of ["inline", "paged"] as const) {
        test(`${arm}: scrolled inside a parent whose band has gone, the band pins with its ancestors — and a click goes to it`, async () => {
            const all = rows();
            // Paged, both halls are entries of one window.
            const source = {
                id: "dom-823-sticky", page: (offset: bigint) => (offset === 0n ? some(all) : some([])),
                total: () => some(2n), seek: none, revision: () => none, refresh: () => null,
            };
            const { container } = renderPlan(
                planRoot(all, { height: "400px", ...(arm === "paged" ? { source } : {}) }), `plan-823-sticky-${arm}`);
            await waitFor(() => expect(container.querySelector(rowSel("H1", "data-plan-group"))).toBeTruthy());
            // At the top, the first row is hall 1's own band: nothing to pin.
            expect(sticky(container)).toBeNull();
            // Ten presses into the cell: its band and hall 1's have scrolled
            // off. The strip names the cell after the path down to it, and keeps
            // the band's meta count (#1818).
            scrollFrame(container, INSIDE_H1A);
            const strip = sticky(container)!;
            expect(strip.getAttribute("data-plan-sticky")).toBe(rowKey("H1a"));
            expect([...strip.querySelectorAll("[data-plan-sticky-path]")].map((x) => x.textContent)).toEqual(["H1"]);
            expect(strip.querySelector("[data-plan-gutter='label']")?.textContent).toBe("H1a");
            expect(strip.querySelector("[data-plan-gutter='meta']")?.textContent).toBe("40 rows");
            expect(strip.getAttribute("aria-hidden")).toBe("true");
            // Hall 2's own band at the top: nothing to pin; inside it, hall 2 with its count.
            scrollFrame(container, H2_TOP);
            expect(sticky(container)).toBeNull();
            scrollFrame(container, H2_TOP + 26 + 3 * 32);
            expect(sticky(container)!.getAttribute("data-plan-sticky")).toBe(rowKey("H2"));
            expect(sticky(container)!.querySelector("[data-plan-gutter='meta']")?.textContent).toBe("10 rows");
            // A click on the strip goes to its parent's row: the cell's band is
            // at the top of the view — and hall 1, off the top above it, pins.
            scrollFrame(container, INSIDE_H1A);
            fireEvent.click(sticky(container)!);
            await waitFor(() => expect(frameOf(container).scrollTop).toBe(26));
            expect(sticky(container)!.getAttribute("data-plan-sticky")).toBe(rowKey("H1"));
            expect(sticky(container)!.querySelectorAll("[data-plan-sticky-path]")).toHaveLength(0);
            expect(sticky(container)!.querySelector("[data-plan-gutter='label']")?.textContent).toBe("H1");
            expect(sticky(container)!.querySelector("[data-plan-gutter='meta']")?.textContent).toBe("1 row");
        });
    }
});

describe("a paged window drawing otherwise than its estimate (#823, #878)", () => {
    // Window 0's rows draw 32px and every later window's 42px (a two-line
    // gutter), so an unvisited window is described at 32px an element and
    // lands 200 × 10px taller than its band.
    const EST = 200 * 32;
    const TALL = 200 * 42;
    /** The windows asked for, each as its read is: the source answers at once, so an asked window has landed. */
    const asked: number[] = [];
    const source = {
        id: "dom-823-varied",
        page: (offset: bigint) => {
            const w = Number(offset) / 200;
            asked.push(w);
            return some(Array.from({ length: 200 }, (_u, i) =>
                planRow(`w${pad(w, 4)}r${pad(i, 3)}`, span(), w === 0 ? undefined : { sub: "two lines" })));
        },
        total: () => some(2_000n), seek: none, revision: () => none, refresh: () => null,
    };
    // The frame anchors through `scrollTo`: its writes land on scrollTop.
    let restore: () => void = () => {};
    beforeEach(() => { asked.length = 0; restore = stubScrollTo(false); });
    afterEach(() => { restore(); });

    test("lands above the rows in view and leaves them where they are — the view follows its rows, not the estimate", async () => {
        const { container } = renderPlan(planRoot([], { height: "400px", source }), "plan-823-anchor");
        // Windows 1 and 2 landed at their own height; the rest are estimates.
        await waitFor(() => expect(extentOf(container)).toBe(EST + 2 * TALL + 7 * EST));
        expect(asked).toEqual(expect.arrayContaining([0, 1, 2]));
        // Far down, over the tail band, where the estimate puts element 1,500:
        // the run rebases to window 7 and grows to [6, 9], each landing at its own height.
        scrollFrame(container, EST + 2 * TALL + 4 * EST + 100 * 32);
        await waitFor(() => expect(extentOf(container)).toBe(EST + 2 * TALL + 3 * EST + 4 * TALL), { timeout: 10_000 });
        expect(asked).toEqual(expect.arrayContaining([6, 7, 8, 9]));
        // Windows 0–5 are the head band: 0–2 as they drew, 3–5 estimates.
        const head = EST + 2 * TALL + 3 * EST;
        // Up to window 6's first row, 10px into it. Once the scroll settles,
        // the two windows above it, the way the view travels (#1398, CL6), are
        // asked for — 5 and 4 — and each lands 2,000px taller than its estimate.
        scrollFrame(container, head + 10);
        const first = () => container.querySelector(rowSel("w0006r000"))!;
        expect(frameOf(container).scrollTop - topOf(container, first())).toBe(10);
        await waitFor(() => expect(extentOf(container)).toBe(EST + 2 * TALL + EST + 6 * TALL), { timeout: 10_000 });
        expect(asked).toEqual(expect.arrayContaining([4, 5]));
        // The rows in view kept their places: the view moved with them, by
        // exactly what windows 5 and 4 drew beyond their estimates.
        expect(frameOf(container).scrollTop).toBe(head + 10 + 2 * (TALL - EST));
        expect(frameOf(container).scrollTop - topOf(container, first())).toBe(10);
    });
});

describe("a link into an evicted window (#823, #818)", () => {
    // Ten windows of twenty rows, each row with one run: every window draws 640px.
    const W = 20 * 32;
    const bar = variant("span", {
        runs: [{
            key: "x", start: t(W27), end: t(new Date("2026-07-13T00:00:00Z")), label: "X",
            quantity: none, state: variant("actual", null), status: none, moved: none, icon: none,
        }],
        decisions: [], ports: [], rollup: none,
    });
    /** The windows asked for, each as its read is: the source answers at once, so an asked window has landed. */
    const asked: number[] = [];
    const source = {
        id: "dom-823-links",
        page: (offset: bigint) => {
            const w = Number(offset) / 200;
            asked.push(w);
            return some(Array.from({ length: 20 }, (_u, i) => planRow(`w${pad(w, 4)}r${pad(i, 3)}`, bar)));
        },
        total: () => some(2_000n), seek: none, revision: () => none, refresh: () => null,
    };
    // A row of window 7 feeds a row of window 1.
    const links = [{
        key: "w7>w1", from: { row: rowId("w0007r000"), run: "x" }, to: { row: rowId("w0001r000"), run: "x" },
        quantity: some({ value: 5, unit: some("k sheets"), format: none, text: none }),
    }];
    /** A triangle's tip — its second vertex. */
    const tipOf = (d: string): [number, number] => {
        const nums = d.trim().split(/[\sMLZ]+/).filter((x) => x !== "").map(Number);
        return [nums[2]!, nums[3]!];
    };
    // The ribbons need the plot's width: the layer is the 240px gutter and a 1000px plot.
    const realClientWidth = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth")!;
    beforeEach(() => {
        asked.length = 0;
        Object.defineProperty(Element.prototype, "clientWidth", {
            configurable: true,
            get(this: Element) { return this.hasAttribute("data-plan-ribbons") ? 1240 : 0; },
        });
    });
    afterEach(() => { Object.defineProperty(Element.prototype, "clientWidth", realClientWidth); });

    test("its row counts with its role, and its end sits at the band the focus folds its other rows into — opened, at its window's offset in its block's band; and it clamps and stubs like any row out of view (#1680's review)", async () => {
        const G = PLAN_GEOMETRY.default;
        const { container } = renderPlan(planRoot([], { height: "400px", source, links }), "plan-823-links");
        await waitFor(() => expect(asked).toEqual(expect.arrayContaining([0, 1, 2])));
        await waitFor(() => expect(container.querySelector(rowSel("w0000r000"))).toBeTruthy());
        // Far down, to window 7: the run rebases to [6, 9] and windows 0–2 are
        // evicted — w0001r000 with them.
        scrollFrame(container, 7 * W + 10);
        await waitFor(() => {
            expect(asked).toEqual(expect.arrayContaining([6, 7, 8, 9]));
            expect(container.querySelector(rowSel("w0007r000"))).toBeTruthy();
        }, { timeout: 10_000 });
        expect(container.querySelector(rowSel("w0001r000"))).toBeNull();
        fireEvent.click(container.querySelector(`${rowSel("w0007r000")} [data-plan-control="links"]`)!);
        // The body is the focus's: Upstream with none, Focused over w0007r000, Downstream counting the row the canvas
        // does not hold, and the band every other row folds into — folded. (The scroll is read before it settles.)
        scrollFrame(container, 0);
        expect(container.querySelector('[data-plan-focusband="downstream"] [data-plan-gutter="meta"]')!.textContent).toBe("1");
        const othersTop = 3 * G.group + G.row;
        const link = () => container.querySelector('[data-plan-link="0"]')!;
        const head = () => link().querySelector("[data-plan-ribbon-head]")!;
        // Its far end is at that band, a bar centred in its plot cell: the run starts at the window's start, so the link
        // drops onto its top edge — never through the gutter (#1258).
        expect(head().hasAttribute("data-plan-stub")).toBe(false);
        expect(tipOf(head().getAttribute("d")!)[1]).toBe(othersTop + (G.group - G.rule - G.bar) / 2);

        // Opened, the band holds the canvas as it draws with no focus — the head band first, standing for windows 0–5.
        fireEvent.click(container.querySelector('[data-plan-focusband="others"]')!);
        // Over the head band, 40px above window 1's place in it: the far end is drawn AT its window's offset, unclamped;
        // the near end, above the view, stubs toward its row.
        const window1 = othersTop + G.group + W;
        scrollFrame(container, window1 - 40);
        expect(head().hasAttribute("data-plan-stub")).toBe(false);
        expect(tipOf(head().getAttribute("d")!)[1]).toBe(window1);
        expect(link().querySelector('[data-plan-stub="above"]')).toBeTruthy();
        // Up at the focused row, the far end is below the view — the bounded frame's 400px less the header's 40 and the
        // focus bar's 30: it clamps to the view's bottom and stubs down toward its window.
        scrollFrame(container, 0);
        expect(head().getAttribute("data-plan-stub")).toBe("below");
        expect(tipOf(head().getAttribute("d")!)[1]).toBe(400 - 40 - FOCUS_BAR);
    });
});

describe("Plan in a host-bounded container does not lay out every row on open (#1805)", () => {
    const DAY = 86_400_000;
    const dailyChart = (name: string) => variant("chart", {
        layers: [variant("line", {
            points: Array.from({ length: 84 }, (_u, d) => ({ t: t(new Date(W27.getTime() + d * DAY)), y: d % 7 })),
            axis: variant("left", null), breach: none, fold: variant("mean", null),
            style: { label: some(name), color: none, curve: none, width: none, dash: none, dots: false, fillOpacity: none, opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none },
        })],
        left: none, right: none, height: variant("expanded", null), expandedHeight: none, expandable: false,
        grid: true, legend: true, tooltip: true,
    });
    const chartName = (chart: ChartKindValue): string => {
        const layer = chart.layers[0];
        return layer !== undefined && layer.type === "line" && layer.value.style.label.type === "some" ? layer.value.style.label.value : "";
    };

    /** Computes a Plan body's natural height from its header + rows box extent (minHeight / data-virtual-extent / mounted rows). */
    function bodyHeightOf(body: Element | null): number {
        if (body === null) return 0;
        const rowsBox = body.querySelector<HTMLElement>("[role='treegrid']");
        if (rowsBox !== null) {
            const minH = Number.parseFloat(rowsBox.style.minHeight);
            if (Number.isFinite(minH) && minH > 0) return 60 + minH;
            const ext = rowsBox.getAttribute("data-virtual-extent");
            if (ext !== null && Number(ext) > 0) return 60 + Number(ext);
        }
        const sum = [...body.querySelectorAll<HTMLElement>("[data-plan-h]")]
            .reduce((acc, el) => acc + Number(el.getAttribute("data-plan-h") ?? "0"), 0);
        return 60 + sum;
    }

    /** Stubs host layout where `main` has height `mainHeight(bodyHeight)` and bounded frame has `viewportPx`. */
    function stubHost(mainHeight: (bodyH: number) => number, viewportPx = 820) {
        viewport = viewportPx;
        Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
            configurable: true,
            get(this: HTMLElement) {
                if (this.hasAttribute("data-plan-body")) return bodyHeightOf(this);
                return stubbedHeight(this);
            },
        });
        Object.defineProperty(Element.prototype, "clientHeight", {
            configurable: true,
            get(this: Element) {
                if (this.getAttribute("data-frame-slot") === "main") {
                    return mainHeight(bodyHeightOf(this.querySelector("[data-plan-body]")));
                }
                return stubbedHeight(this);
            },
        });
    }

    test("150 inline chart rows in a bounded 820px host become bounded before paint and never mount or fold all 150", () => {
        stubHost(() => 820);
        const mountedEver = new Set<string>();
        const folded: string[] = [];
        setBodyRowMountProbe((key, phase) => { if (phase === "mount") mountedEver.add(testKeyOf(key)); });
        setChartFoldProbe((c) => folded.push(chartName(c)));
        try {
            const rows = Array.from({ length: 150 }, (_u, i) => planRow(`c${pad(i, 3)}`, dailyChart(`c${pad(i, 3)}`)));
            const { container } = renderPlan(planRoot(rows), "plan-1805-inline-150");
            expect(container.querySelector("[data-plan-body]")!.hasAttribute("data-plan-bounded")).toBe(true);
            expect(container.querySelector('[data-virtual-rows="bounded"]')).not.toBeNull();
            expect(mountedEver.size).toBeGreaterThan(0);
            expect(mountedEver.size).toBeLessThan(30);
            expect(folded).toHaveLength(mountedEver.size);
        } finally {
            setChartFoldProbe(undefined);
        }
    });

    test("400 paged chart rows (50/window) landing into a cold-loaded bounded 820px host become bounded in the same commit without waiting on ResizeObserver", () => {
        stubHost(() => 820);
        const subs = new Map<string, Set<() => void>>();
        let recording: string[] | null = null;
        const tracker: ReactiveTracker = {
            id: "plan-1805-paged",
            enableTracking() { recording = []; },
            disableTracking() { const r = recording ?? []; recording = null; return new Map(r.map((k) => [k, 0])); },
            getStore: () => ({
                subscribe(key, cb) {
                    const set = subs.get(key) ?? new Set<() => void>();
                    set.add(cb);
                    subs.set(key, set);
                    return () => { set.delete(cb); };
                },
                getKeyVersion: () => 0,
            }),
        };
        const unregister = registerReactiveTracker(tracker);
        const state = { landed: false };
        const PAGE = 50;
        const source = {
            id: "plan-1805-400",
            page: (offset: bigint) => {
                const w = Number(offset) / PAGE;
                recording?.push(`w${w}`);
                if (!state.landed || w > 2) return none;
                return some(Array.from({ length: PAGE }, (_u, i) =>
                    planRow(`p${pad(w * PAGE + i, 3)}`, dailyChart(`p${pad(w * PAGE + i, 3)}`))));
            },
            total: () => {
                recording?.push("total");
                return state.landed ? some(400n) : none;
            },
            seek: none,
            revision: () => none,
            refresh: () => null,
        };
        const mountedEver = new Set<string>();
        const folded: string[] = [];
        setBodyRowMountProbe((key, phase) => { if (phase === "mount") mountedEver.add(testKeyOf(key)); });
        setChartFoldProbe((c) => folded.push(chartName(c)));
        try {
            const root = { ...planRoot([], { source }), windowEntries: BigInt(PAGE) } as unknown as PlanRootValue;
            const { container } = renderPlan(root, "plan-1805-paged-400");
            // Cold load: body (60) < main (820) — still undecided, nothing mounted.
            expect(container.querySelector("[data-plan-body]")!.hasAttribute("data-plan-bounded")).toBe(false);
            expect(mountedEver.size).toBe(0);
            expect(folded).toHaveLength(0);

            // Opening windows 0..2 land (150 chart rows = 13,200px): becomes bounded before paint, never mounting 150.
            act(() => {
                state.landed = true;
                for (const key of ["total", "w0", "w1", "w2"]) {
                    for (const cb of [...(subs.get(key) ?? [])]) cb();
                }
            });
            expect(container.querySelector("[data-plan-body]")!.hasAttribute("data-plan-bounded")).toBe(true);
            expect(container.querySelector('[data-virtual-rows="bounded"]')).not.toBeNull();
            expect(mountedEver.size).toBeGreaterThan(0);
            expect(mountedEver.size).toBeLessThan(30);
            expect(folded).toHaveLength(mountedEver.size);
        } finally {
            setChartFoldProbe(undefined);
            unregister();
        }
    });

    test("a min-height host grows with landing rows and stays unbounded", () => {
        // min-height: main is at least 820px, and grows to body's height once rows exceed it.
        stubHost((bodyH) => Math.max(820, bodyH));
        const { container, rerender } = renderPlan(planRoot([]), "plan-1805-minh");
        expect(container.querySelector("[data-plan-body]")!.hasAttribute("data-plan-bounded")).toBe(false);

        const five = Array.from({ length: 5 }, (_u, i) => planRow(`s${i}`, span()));
        rerender(
            <ChakraProvider value={system}>
                <EastChakraPlan value={planRoot(five)} storageKey="plan-1805-minh" />
            </ChakraProvider>,
        );
        expect(container.querySelector("[data-plan-body]")!.hasAttribute("data-plan-bounded")).toBe(false);
        expect(container.querySelectorAll("[data-plan-row]")).toHaveLength(5);

        const many = Array.from({ length: 150 }, (_u, i) => planRow(`m${pad(i, 3)}`, span()));
        rerender(
            <ChakraProvider value={system}>
                <EastChakraPlan value={planRoot(many)} storageKey="plan-1805-minh" />
            </ChakraProvider>,
        );
        expect(container.querySelector("[data-plan-body]")!.hasAttribute("data-plan-bounded")).toBe(false);
        expect(container.querySelectorAll("[data-plan-row]")).toHaveLength(150);
    });
});

describe("Plan rows read plot width from the canvas, zero per-row layout reads on mount and scroll (#1806)", () => {
    const W = 960;
    const buckets2Lane = (key: string) => planRow(key, variant("buckets", {
        lanes: [{ key: "am", label: some("AM") }, { key: "pm", label: some("PM") }],
        markers: [],
        events: [{
            key: `${key}-e`, at: t(W27), lane: some("am"), label: some("T1"), icon: none,
            state: variant("confirmed", null), status: none, color: none, colorPalette: none, stretch: none, content: none, animation: none,
        }],
    }));
    const tableRow = (key: string, emphasis: "body" | "footer") => planRow(key, variant("table", {
        series: [{
            cells: [{ at: t(W27), value: some(1234), text: none, tone: none }],
            format: none, tone: none, strong: false, rollup: true, fold: variant("sum", null),
        }],
        split: variant("horizontal", null),
        aggregate: none,
        format: none,
        emphasis: variant(emphasis, null),
    }));
    const collapsedGroup = (key: string): PlanWireRow => ({
        ...planRow(key, variant("group", {
            summary: variant("cells", variant("heat", {
                cells: [{ at: t(W27), value: some(80), label: some("80") }],
                scale: { min: some(0), max: some(100), warnAt: none }, fold: variant("mean", null), format: none,
            })),
        })),
        collapsed: true,
    } as unknown as PlanWireRow);

    test("mounting and scrolling through span, buckets, table and group rows performs zero per-row getBoundingClientRect or ResizeObserver registrations", () => {
        const rectTargets: Element[] = [];
        const observedTargets: Element[] = [];
        const origObserve = ResizeObserverStub.prototype.observe;
        ResizeObserverStub.prototype.observe = function (this: ResizeObserverStub, target?: Element) {
            if (target !== undefined) observedTargets.push(target);
            origObserve.call(this, target);
        };
        Element.prototype.getBoundingClientRect = function (this: Element) {
            rectTargets.push(this);
            if (this.hasAttribute("data-plan-ruler-track")) {
                return { x: 0, y: 0, left: 0, top: 0, right: W, bottom: 28, width: W, height: 28, toJSON: () => ({}) } as DOMRect;
            }
            return realRect.call(this);
        };
        const isRowElement = (el: Element) => el.closest("[data-plan-row], [data-plan-group], [data-plan-gridsep], [data-plan-plot]") !== null;
        try {
            const rows: PlanWireRow[] = [
                collapsedGroup("g00"),
                planRow("s00", span()),
                buckets2Lane("b00"),
                tableRow("t00", "body"),
                tableRow("f00", "footer"),
                ...Array.from({ length: 75 }, (_u, i) =>
                    i % 3 === 0 ? buckets2Lane(`b${pad(i + 1, 2)}`)
                        : i % 3 === 1 ? tableRow(`t${pad(i + 1, 2)}`, "body")
                            : planRow(`s${pad(i + 1, 2)}`, span())),
            ];
            const { container } = renderPlan(planRoot(rows, { height: "400px" }), "plan-1806-scroll");

            // Mount: zero per-row layout reads and zero per-row ResizeObservers.
            expect(rectTargets.filter(isRowElement)).toEqual([]);
            expect(observedTargets.filter(isRowElement)).toEqual([]);
            expect(observedTargets.some((el) => el.hasAttribute("data-plan-ruler-track"))).toBe(true);

            // Exact SVG dimensions from canvas width + geometry height for every row kind.
            const svgSize = (sel: string) => {
                const svg = container.querySelector(`${sel} [data-plan-gridsep] svg`)!;
                return [Number(svg.getAttribute("width")), Number(svg.getAttribute("height"))];
            };
            expect(svgSize(rowSel("g00", "data-plan-group"))).toEqual([W, PLAN_GEOMETRY.default.groupStrip - PLAN_GEOMETRY.default.rule]);
            expect(svgSize(rowSel("s00"))).toEqual([W, PLAN_GEOMETRY.default.row - PLAN_GEOMETRY.default.rule]);
            expect(svgSize(rowSel("b00"))).toEqual([W, 50 - PLAN_GEOMETRY.default.rule]);
            expect(svgSize(rowSel("t00"))).toEqual([W, PLAN_GEOMETRY.default.row - PLAN_GEOMETRY.default.rule]);
            expect(svgSize(rowSel("f00"))).toEqual([W, PLAN_GEOMETRY.default.row - PLAN_GEOMETRY.default.rule - 2]);

            // 20 wheel steps down: mount fresh rows of every kind with zero layout reads and zero ResizeObserver calls.
            rectTargets.length = 0;
            observedTargets.length = 0;
            for (let step = 1; step <= 20; step++) {
                scrollFrame(container, step * 120);
            }
            expect(rectTargets.filter(isRowElement)).toEqual([]);
            expect(observedTargets.filter(isRowElement)).toEqual([]);
            // Rows mounted deep in the scroll immediately rendered SVGs at width 960 on their first render.
            const deepSvgs = [...container.querySelectorAll("[data-plan-row] [data-plan-gridsep] svg")];
            expect(deepSvgs.length).toBeGreaterThan(0);
            expect(deepSvgs.every((svg) => Number(svg.getAttribute("width")) === W)).toBe(true);
        } finally {
            ResizeObserverStub.prototype.observe = origObserve;
        }
    });
});
