/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * UI state survives a remount (#813) — under the canvas's `storageKey`, the
 * user's collapse toggles, expanded charts and scroll anchor persist, and a
 * remount restores them; the slice's source — the Plan's dated rows on e3
 * itself (`rail.test-utils.ts`, #1376) — keeps the window (#1344). While no
 * source of the slice holds the window, the canvas's own window persists too,
 * as a range (#1740), and a remount draws it from its first frame, the period
 * its columns take worked out again as it opens. jsdom lays nothing out and
 * cannot scroll, so the bounded frame's geometry is stubbed and its `scrollTo`
 * moves `scrollTop` the way a browser does.
 */

import { useLayoutEffect } from "react";
import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { render, fireEvent, waitFor, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChakraProvider } from "@chakra-ui/react";
import { none, some, variant } from "@elaraai/east";
import { Slice } from "@elaraai/east-ui/internal";
import { system } from "@elaraai/east-ui-components";
import { Data } from "@elaraai/e3-ui/internal";
import * as records from "@elaraai/e3-ui/examples/plan/plan-records";
import { act, e3Harness } from "../e3-web-mount.test-utils.js";
import { EastChakraPlan, setPlanRootRenderProbe, type PlanRootValue } from "./index.js";
import { PLAN_COLUMN_WIDTHS, PLAN_UNLAID_PLOT } from "./geometry.js";
import type { PlanWireRow } from "./model.js";
import { blocksSource, oneBlock, rowId, rowItem, rowKey, rowSel } from "./plan.test-utils.js";
import { RAIL_MODULES, bindRail, type RailChrome } from "./rail.test-utils.js";
import { PLAN_PAGE_SIZE } from "./use-plan-paging.js";
import { keptName } from "@elaraai/east-ui-components/internal";

e3Harness(RAIL_MODULES, { measure: false });

// ── Layout stand-ins: a 400px bounded frame over a tall scroll extent ─────
const VIEWPORT = 400;
const frameHeight = (el: Element): number | undefined =>
    el.getAttribute("data-virtual-rows") === "bounded" ? VIEWPORT : undefined;
const saved = {
    offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!,
    clientHeight: Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight")!,
    scrollHeight: Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight")!,
    scrollTo: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo"),
};

beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
        configurable: true, get(this: HTMLElement) { return frameHeight(this) ?? 0; },
    });
    Object.defineProperty(Element.prototype, "clientHeight", {
        configurable: true, get(this: Element) { return frameHeight(this) ?? 0; },
    });
    Object.defineProperty(Element.prototype, "scrollHeight", {
        configurable: true, get(this: Element) { return frameHeight(this) !== undefined ? 1_000_000 : 0; },
    });
    Object.defineProperty(HTMLElement.prototype, "scrollTo", {
        configurable: true,
        writable: true,
        value(this: HTMLElement, arg: ScrollToOptions | number) {
            this.scrollTop = typeof arg === "number" ? arg : (arg.top ?? this.scrollTop);
            this.dispatchEvent(new Event("scroll"));
        },
    });
});
// The harness unmounts what a test rendered and clears the viewer's storage after it.
afterEach(() => {
    setPlanRootRenderProbe(undefined);
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", saved.offsetHeight);
    Object.defineProperty(Element.prototype, "clientHeight", saved.clientHeight);
    Object.defineProperty(Element.prototype, "scrollHeight", saved.scrollHeight);
    if (saved.scrollTo !== undefined) Object.defineProperty(HTMLElement.prototype, "scrollTo", saved.scrollTo);
    else delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo;
});

// ── Fixtures ──────────────────────────────────────────────────────────────
const W27 = new Date("2026-06-29T00:00:00Z");
const W28 = new Date("2026-07-06T00:00:00Z");
const W29 = new Date("2026-07-13T00:00:00Z");
const W39 = new Date("2026-09-21T00:00:00Z");
const W40 = new Date("2026-09-28T00:00:00Z");
const W41 = new Date("2026-10-05T00:00:00Z");
const W52 = new Date("2026-12-21T00:00:00Z");
/** How many columns a period's preset shows on a plot not laid out, as a canvas's in a DOM with no layout is (#1740). */
const PRESET = Math.floor(PLAN_UNLAID_PLOT / PLAN_COLUMN_WIDTHS.preset);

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
const span = () => variant("span", { runs: [], decisions: [], ports: [], rollup: none });
const group = (): PlanWireRow["kind"] => variant("group", { summary: variant("none", null) });
const chart = () => variant("chart", {
    layers: [], left: none, right: none,
    height: variant("spark", null), expandedHeight: none, expandable: true, grid: true, legend: true, tooltip: true,
});
const pad = (i: number, width: number) => String(i).padStart(width, "0");

/** A (declared collapsed) and B, three members each; an expandable chart;
 *  sixty plain rows. */
const rows = () => [
    planRow("A", group(), undefined, true),
    ...[1, 2, 3].map((i) => planRow(`a${i}`, span(), "A")),
    planRow("B", group()),
    ...[1, 2, 3].map((i) => planRow(`b${i}`, span(), "B")),
    planRow("chart", chart()),
    ...Array.from({ length: 60 }, (_u, i) => planRow(`r${pad(i, 2)}`, span())),
];

function planRoot(body: PlanWireRow[], opts?: { source?: unknown; slice?: unknown; resolutions?: unknown[] }): PlanRootValue {
    return {
        rows: opts?.source !== undefined ? variant("paged", blocksSource(opts.source)) : variant("inline", oneBlock(body)),
        rowsKeyType: none,
        windowEntries: BigInt(PLAN_PAGE_SIZE),
        links: [],
        axis: variant("time", {
            mode: variant("resolution", {
                window: some({ min: W27, max: W39 }), resolution: variant("week", null),
                resolutions: opts?.resolutions ?? [],
            }),
            now: none, format: none, bounds: none,
        }),
        grain: none, popover: none, hover: none, expandRender: none, pick: none,
        slice: opts?.slice ?? none, nested: none, footer: [],
        id: none, sources: [], editing: none, canDrop: none,
        onSelect: none, onElementClick: none,
        onGroupToggle: none, onGrainChange: none, ui: none,
        style: some({ height: some(`${VIEWPORT}px`), maxHeight: none, density: none, gutterWidth: none }),
    } as unknown as PlanRootValue;
}

const renderPlan = (value: PlanRootValue, key: string) => render(
    <ChakraProvider value={system}>
        <EastChakraPlan value={value} storageKey={key} />
    </ChakraProvider>,
);
const frameOf = (c: HTMLElement) => c.querySelector('[data-virtual-rows="bounded"]') as HTMLElement;
const extentOf = (c: HTMLElement) =>
    Number(c.querySelector("[data-virtual-extent]")!.getAttribute("data-virtual-extent"));
/** Scroll the frame and let the scroll SETTLE — TanStack clears its scrolling
 *  flag after 150ms without a scroll event, and only then is a rest reported. */
async function scrollAndSettle(c: HTMLElement, top: number): Promise<void> {
    const frame = frameOf(c);
    frame.scrollTop = top;
    fireEvent.scroll(frame);
    await act(async () => { await new Promise((r) => setTimeout(r, 250)); });
}
const storedAt = (key: string) => JSON.parse(localStorage.getItem(keptName(key)) ?? "null") as {
    collapse: [string, boolean][]; charts: string[]; standing?: boolean | number;
    anchor: { key: string; offset: number; index: number; ancestors?: string[] } | null;
    window?: { kind: string; min: number; max: number };
};
/** The ruler's first tick: the first bucket of the window the canvas draws. */
const firstTick = (c: HTMLElement) => c.querySelector('[data-slot="rulerTick"]')?.textContent;
/** The toolbar's date navigator. */
const navigatorOf = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-toolbar-item='time-navigation']")!;

/** What the ruler's first tick read in the canvas's first frame: its first commit, before any effect of the canvas's ran. */
function FirstFrame({ drawn }: { drawn: (string | undefined)[] }) {
    useLayoutEffect(() => {
        drawn.push(document.querySelector('[data-slot="rulerTick"]')?.textContent ?? undefined);
    }, [drawn]);
    return null;
}

/** A slice none of whose sources holds the window: the dated rows narrowed by their date, a field of the rail. */
async function ownWindowSlice(key: string): Promise<RailChrome> {
    const rail = await bindRail(() => Slice.bindRecords(key, {
        dated: { source: Data.bindPaged(records.planDatedRows, { indexes: ["plan_dated_rows_by_at"] }), fields: { at: { label: "At" } } },
    }), ["fields"]);
    return rail.chrome;
}

/** A slice for the resolution segment (WEEK / DAY): a source of it — the dated rows — holding the window W27..W39. */
async function resolutionSlice(key: string): Promise<RailChrome> {
    const rail = await bindRail(() => Slice.bindRecords(key, {
        dated: {
            source: Data.bindPaged(records.planDatedRows, { indexes: ["plan_dated_rows_by_at"] }),
            fields: { at: { label: "At" } }, range: "at", initial: { at: { from: W27, to: W39 } },
        },
    }), ["resolution"]);
    return rail.chrome;
}

describe("Plan UI state survives a remount (#813)", () => {
    test("collapse, expanded charts, resolution and the scroll anchor come back with the same storageKey", async () => {
        const slice = await resolutionSlice("plan-813-slice");
        const value = () => planRoot(rows(), {
            slice: some(slice),
            resolutions: [variant("week", null), variant("day", null)],
        });
        const first = renderPlan(value(), "plan-813");
        // A was declared collapsed: open it. Collapse B. Expand the chart.
        fireEvent.click(first.container.querySelector(rowSel("A", "data-plan-group"))!);
        fireEvent.click(first.container.querySelector(rowSel("B", "data-plan-group"))!);
        fireEvent.click(first.container.querySelector(`${rowSel("chart")} [data-plan-control="expand"]`)!);
        fireEvent.click(screen.getByText("DAY"));
        // Rest the scroll 10px into r30: A 26 + a1–a3 96 + B 26 + chart 88
        // + thirty rows of 32 = 1,196px.
        await scrollAndSettle(first.container, 1_196 + 10);
        expect(storedAt("plan-813").anchor).toMatchObject({ key: rowItem("r30"), offset: 10 });
        // Selection is never persisted.
        fireEvent.click(first.container.querySelector(rowSel("r31"))!);
        expect(first.container.querySelector(rowSel("r31"))!.hasAttribute("data-selected")).toBe(true);
        first.unmount();

        const second = renderPlan(value(), "plan-813");
        const c = second.container;
        // The scroll is back 10px into r30 — and nothing is selected there.
        await waitFor(() => expect(frameOf(c).scrollTop).toBe(1_196 + 10));
        expect(c.querySelector(rowSel("r30"))).toBeTruthy();
        expect(c.querySelector(rowSel("r31"))!.hasAttribute("data-selected")).toBe(false);
        // The body is the one the user left: A open (its three members), B
        // collapsed, the chart expanded to 88px.
        expect(extentOf(c)).toBe(26 + 3 * 32 + 26 + 88 + 60 * 32);
        // The window is the slice's, and the slice kept it: the day's preset, which draws as days.
        expect(c.querySelector('[data-slot="rulerTick"]')!.textContent).toBe("MON");
        // Back at the top, the groups read as the user left them.
        await scrollAndSettle(c, 0);
        expect(c.querySelector(rowSel("a1"))).toBeTruthy();
        expect(c.querySelector(rowSel("b1"))).toBeNull();
    });

    test("the place a scroll rests at is kept without the canvas drawn again for it: what it keeps it reads as it mounts, and writes after (east-workspace#1776)", async () => {
        const { container } = renderPlan(planRoot(rows()), "plan-1776-rest");
        let roots = 0;
        setPlanRootRenderProbe(() => { roots += 1; });
        // A wheel step and its rest, then another: each rest's place is kept.
        await scrollAndSettle(container, 20 * 32);
        const first = storedAt("plan-1776-rest").anchor;
        expect(first).not.toBeNull();
        await scrollAndSettle(container, 40 * 32);
        const second = storedAt("plan-1776-rest").anchor;
        expect(second).not.toBeNull();
        expect(second!.key).not.toBe(first!.key);
        // Kept as state the canvas read, each rest drew the canvas again — its header, its toolbar, its footer, and
        // every row's renderer — a wheel step after it had come to rest.
        expect(roots).toBe(0);
    });

    test("a persisted key that no longer exists is ignored; an anchor whose row is gone lands on its clamped index", async () => {
        localStorage.setItem(keptName("plan-813-stale"), JSON.stringify({
            collapse: [["gone", true], [rowKey("B"), true]],
            charts: ["gone-chart"],
            anchor: { key: "r:vanished", offset: 12, index: 40, window: null },
        }));
        const { container } = renderPlan(planRoot(rows()), "plan-813-stale");
        // B's toggle applies; A, never touched, takes its declaration.
        expect(container.querySelector(rowSel("b1"))).toBeNull();
        expect(container.querySelector(rowSel("a1"))).toBeNull();
        // The anchor's row is gone: index 40 is r37 (A, B and the chart first),
        // at 26 + 26 + 32 + 37 × 32 = 1,268px — offset dropped with the row.
        await waitFor(() => expect(frameOf(container).scrollTop).toBe(1_268));
        // What no longer exists stops being carried.
        await waitFor(() => expect(storedAt("plan-813-stale").collapse).toEqual([[rowKey("B"), true]]));
        expect(storedAt("plan-813-stale").charts).toEqual([]);
    });

    test("storage in a shape this version did not write is ignored, never trusted", () => {
        localStorage.setItem(keptName("plan-813-bad"), JSON.stringify({
            collapse: "B", charts: [1, 2], anchor: { key: 5 },
        }));
        const { container } = renderPlan(planRoot(rows()), "plan-813-bad");
        expect(container.querySelector(rowSel("b1"))).toBeTruthy();
        expect(container.querySelector(rowSel("a1"))).toBeNull();
        expect(frameOf(container).scrollTop).toBe(0);
    });

    test("two canvases with different storageKeys share nothing", () => {
        const one = renderPlan(planRoot(rows()), "plan-813-one");
        fireEvent.click(one.container.querySelector(rowSel("B", "data-plan-group"))!);
        expect(one.container.querySelector(rowSel("b1"))).toBeNull();
        one.unmount();

        const two = renderPlan(planRoot(rows()), "plan-813-two");
        expect(two.container.querySelector(rowSel("b1"))).toBeTruthy();
        two.unmount();

        const again = renderPlan(planRoot(rows()), "plan-813-one");
        expect(again.container.querySelector(rowSel("b1"))).toBeNull();
    });

    test("the gutter's width, where the viewer moved its rule, comes back with the same storageKey (#1680's review); at its narrowest a row's line is the line it is at every width, the canvas marking nothing for it (#1749)", () => {
        const handle = () => screen.getByRole("separator", { name: "Width of the row names" });
        const widthOf = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-plan-body]")!.style.getPropertyValue("--plan-gutter-w");
        /** What the canvas says of its gutter, for its rows to draw by: its width, and nothing else. */
        const marks = (c: HTMLElement) => [...c.querySelector("[data-plan-body]")!.attributes].map((a) => a.name).filter((name) => name.includes("gutter"));
        const first = renderPlan(planRoot(rows()), "plan-gutter");
        expect([handle().getAttribute("aria-valuenow"), widthOf(first.container)]).toEqual(["240", "240px"]);
        fireEvent.keyDown(handle(), { key: "End" });
        expect([handle().getAttribute("aria-valuenow"), widthOf(first.container)]).toEqual(["360", "360px"]);
        first.unmount();
        const second = renderPlan(planRoot(rows()), "plan-gutter");
        expect([handle().getAttribute("aria-valuenow"), widthOf(second.container)]).toEqual(["360", "360px"]);
        expect(marks(second.container)).toEqual([]);
        fireEvent.keyDown(handle(), { key: "Home" });
        expect([handle().getAttribute("aria-valuenow"), widthOf(second.container)]).toEqual(["168", "168px"]);
        expect(marks(second.container)).toEqual([]);
        second.unmount();
        // Drawn at its narrowest from its first frame, as it was left.
        const third = renderPlan(planRoot(rows()), "plan-gutter");
        expect([handle().getAttribute("aria-valuenow"), widthOf(third.container)]).toEqual(["168", "168px"]);
        expect(marks(third.container)).toEqual([]);
        third.unmount();
        // Another canvas's gutter is its own.
        renderPlan(planRoot(rows()), "plan-gutter-other");
        expect(handle().getAttribute("aria-valuenow")).toBe("240");
    });

    test("a paged canvas looks for the anchor's row in its window — a jump, not a walk", async () => {
        const asked: number[] = [];
        const source = {
            id: "dom-813-paged",
            page: (offset: bigint) => {
                const from = Number(offset);
                asked.push(from / 200);
                return some(Array.from({ length: Math.max(0, Math.min(200, 2_000 - from)) }, (_u, i) =>
                    planRow(`u${pad(from + i, 4)}`, span())));
            },
            total: () => some(2_000n),
            seek: none,
            revision: () => none,
            refresh: () => null,
        };
        // The last session rested on u1300, which came from window 6 — and
        // left toggles on rows the opening ring does not hold.
        localStorage.setItem(keptName("plan-813-paged"), JSON.stringify({
            collapse: [[rowKey("u1900"), true]], charts: [rowKey("u1999")],
            anchor: { key: rowItem("u1300"), offset: 0, index: 500, window: 6 },
        }));
        const { container } = renderPlan(planRoot([], { source }), "plan-813-paged");
        // The opening ring does not hold it, so the canvas jumps to its window
        // and scrolls to the row once it lands.
        await waitFor(() => expect(container.querySelector(rowSel("u1300"))).toBeTruthy(), { timeout: 5_000 });
        expect(frameOf(container).scrollTop).toBeGreaterThan(0);
        // Windows 3 and 4 lie between the opening ring and the anchor's
        // ring — never asked.
        expect(asked).not.toContain(3);
        expect(asked).not.toContain(4);
        // A paged source's resident rows are not all its rows: the toggles on
        // rows that have not landed are kept for when they do.
        expect(storedAt("plan-813-paged").collapse).toEqual([[rowKey("u1900"), true]]);
        expect(storedAt("plan-813-paged").charts).toEqual([rowKey("u1999")]);
    });

    test("a place saved while a window held another number of entries opens the window its row is in now, never the window of that number (#1714)", async () => {
        const asked: number[] = [];
        const source = {
            id: "dom-1714-resized",
            page: (offset: bigint) => {
                const from = Number(offset);
                asked.push(from / 200);
                return some(Array.from({ length: Math.max(0, Math.min(200, 2_000 - from)) }, (_u, i) =>
                    planRow(`u${pad(from + i, 4)}`, span())));
            },
            total: () => some(2_000n),
            seek: none,
            revision: () => none,
            refresh: () => null,
        };
        // The last session rested on u1300 while a window held fifty entries: its twenty-seventh window, 26. At two
        // hundred a window that number is entry 5,200, past the end of the two thousand; the row is in window 6.
        localStorage.setItem(keptName("plan-1714-resized"), JSON.stringify({
            collapse: [], charts: [],
            anchor: { key: rowItem("u1300"), offset: 0, index: 500, window: 26, entries: 50 },
        }));
        const { container } = renderPlan(planRoot([], { source }), "plan-1714-resized");
        await waitFor(() => expect(container.querySelector(rowSel("u1300"))).toBeTruthy(), { timeout: 5_000 });
        expect(frameOf(container).scrollTop).toBeGreaterThan(0);
        // Its own window and those beside it: never the last, where a window number read at the size now would land.
        expect(asked).toContain(6);
        expect(asked).not.toContain(9);
        // The place kept from here says the size its window is counted in.
        await scrollAndSettle(container, 1_310 * 32);
        expect(storedAt("plan-1714-resized").anchor).toMatchObject({ key: rowItem("u1310"), window: 6, entries: 200 });
    });

    test("a paged canvas whose source has shrunk past the anchor's window opens its last window and settles there — the row gone, its clamped index — and keeps the view's place again (#1398)", async () => {
        // A thousand rows now: five windows, the last u0800–u0999.
        const source = {
            id: "dom-1398-shrunk",
            page: (offset: bigint) => {
                const from = Number(offset);
                return some(Array.from({ length: Math.max(0, Math.min(200, 1_000 - from)) }, (_u, i) =>
                    planRow(`u${pad(from + i, 4)}`, span())));
            },
            total: () => some(1_000n),
            seek: none,
            revision: () => none,
            refresh: () => null,
        };
        // The last session rested on u1850, from window 9, while the source held two thousand rows.
        localStorage.setItem(keptName("plan-1398-shrunk"), JSON.stringify({
            collapse: [], charts: [],
            anchor: { key: rowItem("u1850"), offset: 0, index: 1_850, window: 9 },
        }));
        const { container } = renderPlan(planRoot([], { source }), "plan-1398-shrunk");
        // Window 9 is past the end: the canvas opens the last window, and the place settles on the clamped index —
        // the last row, at the top of the view.
        await waitFor(() => expect(frameOf(container).scrollTop).toBe(999 * 32), { timeout: 5_000 });
        expect(container.querySelector(rowSel("u0999"))).toBeTruthy();
        // Settled, the place the view rests at is kept again.
        await scrollAndSettle(container, 900 * 32);
        expect(storedAt("plan-1398-shrunk").anchor).toMatchObject({ key: rowItem("u0900"), offset: 0 });
    });

    describe("a view resting over rows not read is kept by the element under its top (#1398)", () => {
        /**
         * Two thousand rows of 32px, two hundred a window: those in `held` stay on their way, and those in `failing`
         * fail, until the test lets them go.
         */
        function unreadSource(id: string) {
            const held = new Set<number>();
            const failing = new Set<number>();
            const source = {
                id,
                page: (offset: bigint) => {
                    const from = Number(offset);
                    const w = from / 200;
                    if (failing.has(w)) throw new Error("gateway timeout");
                    if (held.has(w)) return none;
                    return some(Array.from({ length: Math.max(0, Math.min(200, 2_000 - from)) }, (_u, i) => planRow(`u${pad(from + i, 4)}`, span())));
                },
                total: () => some(2_000n),
                seek: none,
                revision: () => none,
                refresh: () => null,
            };
            return { source, held, failing };
        }
        /** The canvas, its rows read down to u1599, the view a row of them: the run past them stands for u1600 on. */
        async function readTo1600(source: unknown, key: string) {
            const first = renderPlan(planRoot([], { source }), key);
            await waitFor(() => expect(first.container.querySelector(rowSel("u0000"))).toBeTruthy());
            await scrollAndSettle(first.container, 1_000 * 32);
            await waitFor(() => expect(first.container.querySelector(rowSel("u1000"))).toBeTruthy());
            return first;
        }

        test("over a run: a remount opens the window of the element under the view's top and puts the view back on it — never as many px into the run on that side of the rows it opens on", async () => {
            const { source, held } = unreadSource("dom-1398-run");
            const first = await readTo1600(source, "plan-1398-run");
            // On to u1850, its windows on their way: the view rests over the run, two hundred and fifty rows into it.
            held.add(8);
            held.add(9);
            await scrollAndSettle(first.container, 1_850 * 32);
            expect(first.container.querySelector(rowSel("u1850"))).toBeNull();
            expect(storedAt("plan-1398-run").anchor?.key).toBe("b:0:tail");
            first.unmount();
            // Every window there to be had again: the remount opens at u1850's window, and the view is on u1850 — not
            // two hundred and fifty rows into the run that stands, as it opens, for u0600 on.
            held.clear();
            const second = renderPlan(planRoot([], { source }), "plan-1398-run");
            await waitFor(() => expect(second.container.querySelector(rowSel("u1850"))).toBeTruthy(), { timeout: 5_000 });
            await waitFor(() => expect(frameOf(second.container).scrollTop).toBe(1_850 * 32));
            expect(second.container.querySelector(rowSel("u0850"))).toBeNull();
        });

        test("over a run whose windows land as the view comes to rest there: the place is the run's as drawn, never the run the windows landing move on to", async () => {
            const { source } = unreadSource("dom-1398-landing");
            const first = await readTo1600(source, "plan-1398-landing");
            // On to u1850: the view rests over the run, and its rest reads the windows there, which land at once.
            await scrollAndSettle(first.container, 1_850 * 32);
            expect(storedAt("plan-1398-landing").anchor?.key).toBe("b:0:tail");
            await waitFor(() => expect(first.container.querySelector(rowSel("u1850"))).toBeTruthy());
            first.unmount();
            const second = renderPlan(planRoot([], { source }), "plan-1398-landing");
            await waitFor(() => expect(second.container.querySelector(rowSel("u1850"))).toBeTruthy(), { timeout: 5_000 });
            await waitFor(() => expect(frameOf(second.container).scrollTop).toBe(1_850 * 32));
        });

        test("over a window whose read failed: a remount reads that window and puts the view back the same px into its rows", async () => {
            const logged = vi.spyOn(console, "error").mockImplementation(() => {});
            try {
                const { source, failing } = unreadSource("dom-1398-failed");
                failing.add(9);
                const first = await readTo1600(source, "plan-1398-failed");
                // On to u1650: its window lands, and the one read ahead past it fails — its band where its rows would be.
                await scrollAndSettle(first.container, 1_650 * 32);
                // Down onto that band: the view rests over it, fifty rows into it.
                await scrollAndSettle(first.container, 1_850 * 32);
                await waitFor(() => expect(first.container.querySelector('[data-plan-failed="9"]')).toBeTruthy());
                expect(storedAt("plan-1398-failed").anchor?.key).toBe("f:0:9");
                first.unmount();
                // The window reads again: the view is on u1850.
                failing.clear();
                const second = renderPlan(planRoot([], { source }), "plan-1398-failed");
                await waitFor(() => expect(second.container.querySelector(rowSel("u1850"))).toBeTruthy(), { timeout: 5_000 });
                await waitFor(() => expect(frameOf(second.container).scrollTop).toBe(1_850 * 32));
            } finally {
                logged.mockRestore();
            }
        });
    });
});

describe("the canvas's own window survives a remount (#1344)", () => {
    test("moved by a pan and by the date navigator, it comes back with the same storageKey — drawn there from the first frame, never at the axis's window first", async () => {
        const slice = await ownWindowSlice("plan-own-slice");
        const value = () => planRoot(rows(), { slice: some(slice) });
        const first = renderPlan(value(), "plan-own");
        expect(firstTick(first.container)).toBe("W27");
        // A pan: a week on.
        fireEvent.keyDown(first.container.querySelector("[data-plan-body]")!, { key: "]" });
        expect(firstTick(first.container)).toBe("W28");
        // Kept as a range: nothing of the period its columns take.
        await waitFor(() => expect(storedAt("plan-own").window).toStrictEqual({ kind: "time", min: W28.getTime(), max: W40.getTime() }));
        // A step of the date navigator: the window's own twelve weeks on.
        fireEvent.click(within(navigatorOf(first.container)).getByRole("button", { name: "Next 12 weeks" }));
        expect(firstTick(first.container)).toBe("W40");
        await waitFor(() => expect(storedAt("plan-own").window).toStrictEqual({ kind: "time", min: W40.getTime(), max: W52.getTime() }));
        first.unmount();

        const drawn: (string | undefined)[] = [];
        const second = render(
            <ChakraProvider value={system}>
                <FirstFrame drawn={drawn} />
                <EastChakraPlan value={value()} storageKey="plan-own" />
            </ChakraProvider>,
        );
        // Its first frame drew the window the viewer left — never the axis's W27 — and it stays there.
        expect(drawn).toEqual(["W40"]);
        expect(firstTick(second.container)).toBe("W40");
    });

    test("it is kept as a range, and the period its columns take is worked out again as it opens (#1740): a year's preset comes back in years over a slice of its own — a page's store gone with the page; a decade comes back where years draw it whole, and on an axis of weeks alone, more of them than a canvas draws, it is not taken back", async () => {
        const zooms = [variant("week", null), variant("month", null), variant("quarter", null), variant("year", null)];
        const value = (slice: RailChrome) => planRoot(rows(), { slice: some(slice), resolutions: zooms });
        const ticks = (c: HTMLElement) => c.querySelectorAll('[data-slot="rulerTick"]');
        const first = renderPlan(value(await ownWindowSlice("plan-own-zoom-first")), "plan-own-zoom");
        fireEvent.click(screen.getByText("YEAR"));
        // The year's preset, whole years from the one holding the window's start (ruled 29 Nov 2026): the range alone is kept.
        const years = { kind: "time", min: Date.UTC(2026, 0, 1), max: Date.UTC(2026 + PRESET, 0, 1) };
        await waitFor(() => expect(storedAt("plan-own-zoom").window).toStrictEqual(years));
        expect(ticks(first.container)).toHaveLength(PRESET);
        const year = firstTick(first.container);
        first.unmount();
        // A slice of its own: what a page whose store did not outlive the last one binds.
        const second = renderPlan(value(await ownWindowSlice("plan-own-zoom-second")), "plan-own-zoom");
        expect(firstTick(second.container)).toBe(year);
        expect(ticks(second.container)).toHaveLength(PRESET);
        expect(storedAt("plan-own-zoom").window).toStrictEqual(years);
        second.unmount();
        // A decade, 27 December 2021 to 5 January 2032: the twelve years it touches draw it whole.
        const decade = JSON.stringify({ collapse: [], charts: [], anchor: null, window: { kind: "time", min: Date.UTC(2021, 11, 27), max: Date.UTC(2032, 0, 5) } });
        localStorage.setItem(keptName("plan-own-decade"), decade);
        const back = renderPlan(value(await ownWindowSlice("plan-own-zoom-third")), "plan-own-decade");
        expect(ticks(back.container)).toHaveLength(12);
        back.unmount();
        // On an axis of weeks alone it is 523 of them, more than a canvas draws: the axis's window stands.
        localStorage.setItem(keptName("plan-own-decade-weeks"), decade);
        const weeks = renderPlan(planRoot(rows(), { slice: some(await ownWindowSlice("plan-own-zoom-fourth")) }), "plan-own-decade-weeks");
        expect(firstTick(weeks.container)).toBe("W27");
        expect(ticks(weeks.container)).toHaveLength(12);
    });

    test("a kept window the axis no longer allows is not taken back — one of another arm, or one ending before it starts: the axis's window stands", async () => {
        const slice = await ownWindowSlice("plan-own-stale-slice");
        // Kept while the axis was a number axis.
        localStorage.setItem(keptName("plan-own-number"), JSON.stringify({ collapse: [], charts: [], anchor: null, window: { kind: "number", min: 3, max: 9 } }));
        const number = renderPlan(planRoot(rows(), { slice: some(slice) }), "plan-own-number");
        expect(firstTick(number.container)).toBe("W27");
        number.unmount();
        localStorage.setItem(keptName("plan-own-inverted"), JSON.stringify({
            collapse: [], charts: [], anchor: null, window: { kind: "time", min: W39.getTime(), max: W27.getTime() },
        }));
        const inverted = renderPlan(planRoot(rows(), { slice: some(slice) }), "plan-own-inverted");
        expect(firstTick(inverted.container)).toBe("W27");
    });

    test("beside a source holding the window, a kept window is not taken back, and a pan keeps none: the window is the source's", async () => {
        const slice = await resolutionSlice("plan-own-held-slice");
        const kept = { kind: "time", min: W29.getTime(), max: W41.getTime() };
        localStorage.setItem(keptName("plan-own-held"), JSON.stringify({ collapse: [], charts: [], anchor: null, window: kept }));
        const { container } = renderPlan(planRoot(rows(), { slice: some(slice) }), "plan-own-held");
        // The source's window, W27 to W39 — never the kept one.
        expect(firstTick(container)).toBe("W27");
        fireEvent.keyDown(container.querySelector("[data-plan-body]")!, { key: "]" });
        expect(firstTick(container)).toBe("W28");
        // The pan moved the source's window, which its own state keeps: storage holds what it held.
        expect(storedAt("plan-own-held").window).toEqual(kept);
    });
});

describe("bulk folds keep saved state small and anchor returns by every route (#1901)", () => {
    /** Three-level tree (H0..H2 -> L -> P -> S) plus spacer rows so every target can rest at the top of the 400px view. */
    function deepRows(opts?: { declaredCollapsed?: boolean }) {
        const out: PlanWireRow[] = [];
        for (let h = 0; h < 3; h++) {
            out.push(planRow(`H${h}`, group(), undefined, opts?.declaredCollapsed === true && h < 2));
            out.push(planRow(`L${h}`, group(), `H${h}`));
            out.push(planRow(`P${h}`, group(), `L${h}`));
            for (let s = 0; s < 4; s++) out.push(planRow(`S${h}-${s}`, span(), `P${h}`));
        }
        // Enough rows beneath so scrolling any nested row to the top of the 400px viewport stays within extent.
        for (let i = 0; i < 30; i++) out.push(planRow(`tail${pad(i, 2)}`, span()));
        return out;
    }

    function deepRoot(body: PlanWireRow[], links: unknown[] = []): PlanRootValue {
        return {
            ...planRoot(body),
            links,
        } as unknown as PlanRootValue;
    }

    /** Click the level stepper's Fold a level (`in`) or Open a level (`out`) button `times` times. */
    function stepLevels(c: HTMLElement, dir: "in" | "out", times: number): void {
        const btn = c.querySelector<HTMLButtonElement>(`[data-plan-fold-level="${dir}"]`)!;
        for (let i = 0; i < times; i++) fireEvent.click(btn);
    }

    test("legacy saved state with per-row collapse toggles beside standing reads cleanly and shrinks on the next bulk fold", async () => {
        const body = deepRows();
        const legacy = {
            collapse: [
                [rowKey("H0"), false], [rowKey("L0"), false], [rowKey("P0"), true],
                [rowKey("H1"), false], [rowKey("L1"), false], [rowKey("P1"), true],
                [rowKey("H2"), false], [rowKey("L2"), false], [rowKey("P2"), true],
            ],
            charts: [],
            standing: 2,
            anchor: { key: rowItem("L1"), offset: 0, index: 4, window: null },
        };
        localStorage.setItem(keptName("plan-1901-legacy"), JSON.stringify(legacy));
        const { container } = renderPlan(deepRoot(body), "plan-1901-legacy");
        // Restored under standing=2: H/L open, P folded; scroll restored to L1.
        await waitFor(() => expect(container.querySelector(rowSel("L1", "data-plan-group"))).toBeTruthy());
        expect(container.querySelector(rowSel("S1-0"))).toBeNull();
        // Stepping down to 0 open levels (Collapse all) replaces all legacy per-row toggles with standing=true and collapse=[].
        stepLevels(container, "in", 2);
        await waitFor(() => expect(storedAt("plan-1901-legacy").collapse).toEqual([]));
        expect(storedAt("plan-1901-legacy").standing).toBe(true);
        expect(localStorage.getItem(keptName("plan-1901-legacy"))!.length).toBeLessThan(260);
    });

    test("route 1 (level step / Expand all): anchor returns to the exact nested row after remount with empty toggles", async () => {
        const body = deepRows({ declaredCollapsed: true });
        const first = renderPlan(deepRoot(body), "plan-1901-route-bulk");
        // Step down to 2 levels open (H and L open, P folded): saves standing=2 and collapse=[].
        stepLevels(first.container, "in", 1);
        await waitFor(() => expect(storedAt("plan-1901-route-bulk").standing).toBe(2));
        expect(storedAt("plan-1901-route-bulk").collapse).toEqual([]);
        // Now step back up to all 3 levels open (Expand all): saves standing=false and collapse=[].
        stepLevels(first.container, "out", 1);
        await waitFor(() => expect(first.container.querySelector(rowSel("S1-2"))).toBeTruthy());
        expect(storedAt("plan-1901-route-bulk").collapse).toEqual([]);
        expect(storedAt("plan-1901-route-bulk").standing).toBe(false);
        // S1-2 sits after H0(26)+L0(26)+P0(26)+4*32 + H1(26)+L1(26)+P1(26)+2*32 = 206 + 142 = 348px.
        await scrollAndSettle(first.container, 348 + 6);
        expect(storedAt("plan-1901-route-bulk").anchor).toMatchObject({
            key: rowItem("S1-2"),
            offset: 6,
            ancestors: [rowKey("H1"), rowKey("L1"), rowKey("P1")],
        });
        first.unmount();

        const second = renderPlan(deepRoot(body), "plan-1901-route-bulk");
        await waitFor(() => expect(frameOf(second.container).scrollTop).toBe(348 + 6));
        expect(second.container.querySelector(rowSel("S1-2"))).toBeTruthy();
        expect(storedAt("plan-1901-route-bulk").collapse).toEqual([]);
    });

    test("route 2 (hand toggle after Collapse all): anchor returns with only the viewer's hand toggles persisted", async () => {
        const body = deepRows();
        const first = renderPlan(deepRoot(body), "plan-1901-route-hand");
        // Fold all 3 levels -> Collapse all (standing=true, collapse=[]).
        stepLevels(first.container, "in", 3);
        await waitFor(() => expect(storedAt("plan-1901-route-hand").standing).toBe(true));
        expect(storedAt("plan-1901-route-hand").collapse).toEqual([]);
        // Open H1 -> L1 -> P1 by hand.
        fireEvent.click(first.container.querySelector(rowSel("H1", "data-plan-group"))!);
        fireEvent.click(first.container.querySelector(rowSel("L1", "data-plan-group"))!);
        fireEvent.click(first.container.querySelector(rowSel("P1", "data-plan-group"))!);
        await waitFor(() => expect(first.container.querySelector(rowSel("S1-1"))).toBeTruthy());
        expect(storedAt("plan-1901-route-hand").collapse).toEqual([
            [rowKey("H1"), false], [rowKey("L1"), false], [rowKey("P1"), false],
        ]);
        // H0(26) + H1(26) + L1(26) + P1(26) + S1-0(32) = 136px to S1-1.
        await scrollAndSettle(first.container, 136 + 5);
        expect(storedAt("plan-1901-route-hand").anchor?.key).toBe(rowItem("S1-1"));
        first.unmount();

        const second = renderPlan(deepRoot(body), "plan-1901-route-hand");
        await waitFor(() => expect(frameOf(second.container).scrollTop).toBe(136 + 5));
        expect(second.container.querySelector(rowSel("S1-1"))).toBeTruthy();
        expect(second.container.querySelector(rowSel("S0-0"))).toBeNull();
    });

    test("route 3 (declared collapsed, nothing pressed): anchor under a declared-open parent returns on remount with no toggles saved", async () => {
        const body = deepRows({ declaredCollapsed: true });
        // H0 & H1 declared collapsed; H2 declared open.
        const first = renderPlan(deepRoot(body), "plan-1901-route-declared");
        expect(first.container.querySelector(rowSel("S2-1"))).toBeTruthy();
        // H0(26) + H1(26) + H2(26) + L2(26) + P2(26) + S2-0(32) = 162px to S2-1.
        await scrollAndSettle(first.container, 162 + 4);
        expect(storedAt("plan-1901-route-declared").collapse).toEqual([]);
        expect(storedAt("plan-1901-route-declared").anchor?.key).toBe(rowItem("S2-1"));
        first.unmount();

        const second = renderPlan(deepRoot(body), "plan-1901-route-declared");
        await waitFor(() => expect(frameOf(second.container).scrollTop).toBe(162 + 4));
        expect(second.container.querySelector(rowSel("S2-1"))).toBeTruthy();
        expect(second.container.querySelector(rowSel("S0-0"))).toBeNull();
    });

    test("route 4 (Search Records reveal): picking a row under folded ancestors opens them, persists only those toggles, and returns on remount", async () => {
        // Keys sorted lexicographically so `firstAtOrAfter` binary-searches them cleanly as a real e3 source serves them.
        const sortedBody: PlanWireRow[] = [
            planRow("00-H0", group()),
            planRow("01-L0", group(), "00-H0"),
            planRow("02-P0", group(), "01-L0"),
            planRow("03-S0-0", span(), "02-P0"),
            planRow("10-H1", group()),
            planRow("11-L1", group(), "10-H1"),
            planRow("12-P1", group(), "11-L1"),
            planRow("13-S1-0", span(), "12-P1"),
            planRow("14-S1-1", span(), "12-P1"),
            planRow("15-S1-2", span(), "12-P1"),
            ...Array.from({ length: 30 }, (_u, i) => planRow(`90-tail${pad(i, 2)}`, span())),
        ];
        const pagedSeek = {
            id: "dom-1901-seek",
            page: (offset: bigint, limit: bigint) => some(sortedBody.slice(Number(offset), Number(offset + limit))),
            total: () => some(BigInt(sortedBody.length)),
            seek: some((q: { type: string; value: unknown }) => {
                const raw = typeof q.value === "string" ? q.value : "";
                const key = raw.startsWith("\"") && raw.endsWith("\"") ? raw.slice(1, -1) : raw;
                const idx = sortedBody.findIndex((r) => r.gutter.label.startsWith(key));
                return some(idx >= 0 ? { found: true, row: BigInt(idx), count: 1n } : { found: false, row: 0n, count: 0n });
            }),
            revision: () => none,
            refresh: () => null,
        };
        const first = renderPlan(planRoot([], { source: pagedSeek }), "plan-1901-route-reveal");
        await waitFor(() => expect(first.container.querySelector(rowSel("00-H0", "data-plan-group"))).toBeTruthy());
        // Fold all levels -> standing=true, collapse=[].
        stepLevels(first.container, "in", 3);
        await waitFor(() => expect(storedAt("plan-1901-route-reveal").standing).toBe(true));
        expect(first.container.querySelector(rowSel("15-S1-2"))).toBeNull();
        // Search Records for 15-S1-2: reveals 10-H1 -> 11-L1 -> 12-P1 and scrolls to 15-S1-2.
        const input = first.container.querySelector<HTMLInputElement>('[data-part="dataset-key-search"] input')!;
        await userEvent.type(input, "15-S1-2");
        await waitFor(() => expect(document.querySelector('[role="option"]')?.textContent).toContain("15-S1-2"), { timeout: 5_000 });
        fireEvent.click(document.querySelector('[role="option"]')!);
        await waitFor(() => expect(first.container.querySelector(rowSel("15-S1-2"))).toBeTruthy(), { timeout: 5_000 });
        // 00-H0(26) + 10-H1(26) + 11-L1(26) + 12-P1(26) + 2*32 = 168px to 15-S1-2.
        await scrollAndSettle(first.container, 168 + 3);
        expect(storedAt("plan-1901-route-reveal").collapse).toEqual([
            [rowKey("12-P1"), false], [rowKey("11-L1"), false], [rowKey("10-H1"), false],
        ]);
        expect(storedAt("plan-1901-route-reveal").anchor?.key).toBe(rowItem("15-S1-2"));
        first.unmount();

        const second = renderPlan(planRoot([], { source: pagedSeek }), "plan-1901-route-reveal");
        await waitFor(() => expect(frameOf(second.container).scrollTop).toBe(168 + 3));
        expect(second.container.querySelector(rowSel("15-S1-2"))).toBeTruthy();
        expect(second.container.querySelector(rowSel("03-S0-0"))).toBeNull();
    });

    test("route 5 (stepped through without opening anything — links focus under Collapse all): remount opens ancestors and restores the row at the top", async () => {
        const body = deepRows();
        const links = [{
            key: "e0>e1",
            from: { row: rowId("tail00"), run: "e0" },
            to: { row: rowId("S1-2"), run: "e1" },
            quantity: none,
        }];
        const first = renderPlan(deepRoot(body, links), "plan-1901-route-through");
        // Fold all 3 levels -> Collapse all (standing=true, collapse=[]), every hall folded.
        stepLevels(first.container, "in", 3);
        await waitFor(() => expect(storedAt("plan-1901-route-through").standing).toBe(true));
        expect(storedAt("plan-1901-route-through").collapse).toEqual([]);
        // Enter links focus on tail00: S1-2 is gathered into the body even though H1/L1/P1 stay folded (0 toggles saved!).
        fireEvent.click(first.container.querySelector(`${rowSel("tail00")} [data-plan-control="links"]`)!);
        await waitFor(() => expect(first.container.querySelector(rowSel("S1-2"))).toBeTruthy());
        expect(storedAt("plan-1901-route-through").collapse).toEqual([]);
        // Scroll so S1-2 rests at the top of the view under the links focus:
        // sum the explicit heights of the virtual items preceding S1-2, then scroll 7px into it.
        const focusedItems = [...first.container.querySelectorAll<HTMLElement>("[data-plan-body] [data-plan-item]")];
        const s12Idx = focusedItems.findIndex((el) => el.getAttribute("data-plan-item") === rowItem("S1-2"));
        expect(s12Idx).toBeGreaterThan(0);
        const s12Top = focusedItems.slice(0, s12Idx).reduce(
            (sum, el) => sum + parseFloat((el.style.height || el.parentElement?.style.height) || "0"), 0);
        expect(s12Top).toBeGreaterThan(0);
        await scrollAndSettle(first.container, s12Top + 7);
        const saved = storedAt("plan-1901-route-through");
        expect(saved.collapse).toEqual([]);
        expect(saved.standing).toBe(true);
        expect(saved.anchor).toMatchObject({
            key: rowItem("S1-2"),
            offset: 7,
            ancestors: [rowKey("H1"), rowKey("L1"), rowKey("P1")],
        });
        first.unmount();

        // Remount: links focus is ephemeral (gone), standing=true, collapse=[], yet anchor opens H1/L1/P1 and places S1-2 at the top!
        const second = renderPlan(deepRoot(body, links), "plan-1901-route-through");
        // H0(26) + H1(26) + L1(26) + P1(26) + 2*32 = 168px to S1-2.
        await waitFor(() => expect(frameOf(second.container).scrollTop).toBe(168 + 7));
        expect(second.container.querySelector(rowSel("S1-2"))).toBeTruthy();
        expect(second.container.querySelector(rowSel("S0-0"))).toBeNull();
    });

    test("multi-window paged remount onto a far window with folded ancestors holds viewport reports until placed and never evicts the target window (#1901)", async () => {
        const asked: number[] = [];
        const source = {
            id: "dom-1901-far-window",
            page: (offset: bigint) => {
                const from = Number(offset);
                asked.push(from / 200);
                const count = Math.max(0, Math.min(200, 2_000 - from));
                const out: PlanWireRow[] = [];
                for (let i = 0; i < count; i++) {
                    const id = pad(from + i, 4);
                    out.push(planRow(`H${id}`, group()));
                    out.push(planRow(`L${id}`, group(), `H${id}`));
                    out.push(planRow(`S${id}`, span(), `L${id}`));
                }
                return some(out);
            },
            total: () => some(2_000n),
            seek: none,
            revision: () => none,
            refresh: () => null,
        };
        // Anchor on deep row S1300 in window 6 under standing=true with 0 toggles (e.g. saved under links focus / through).
        localStorage.setItem(keptName("plan-1901-far-window"), JSON.stringify({
            collapse: [],
            charts: [],
            standing: true,
            anchor: {
                key: rowItem("S1300"), offset: 5, index: 1_302, window: 6, block: 0, entries: 200,
                ancestors: [rowKey("H1300"), rowKey("L1300")],
            },
        }));
        const { container } = renderPlan(planRoot([], { source }), "plan-1901-far-window");
        // Must jump to window 6, reveal H1300/L1300, and scroll to S1300 without RangeReporter rebasing back to window 0!
        await waitFor(() => expect(container.querySelector(rowSel("S1300"))).toBeTruthy(), { timeout: 5_000 });
        expect(frameOf(container).scrollTop).toBeGreaterThan(10_000);
        // Windows 3 and 4 in the middle were never walked.
        expect(asked).not.toContain(3);
        expect(asked).not.toContain(4);
        // Only H1300 and L1300 were opened to show S1300; sibling H1301 stays folded.
        expect(container.querySelector(rowSel("S1301"))).toBeNull();
    });

    test("scrolling to a nested row, clicking Collapse all, and immediately unmounting does not undo Collapse all on remount (#1901)", async () => {
        const body = deepRows();
        const first = renderPlan(deepRoot(body), "plan-1901-fold-immediate");
        // Rest scroll on deep nested row S1-2: H0(26)+L0(26)+P0(26)+4*32 + H1(26)+L1(26)+P1(26)+2*32 = 348px.
        await scrollAndSettle(first.container, 348 + 6);
        expect(storedAt("plan-1901-fold-immediate").anchor).toMatchObject({
            key: rowItem("S1-2"),
            ancestors: [rowKey("H1"), rowKey("L1"), rowKey("P1")],
        });
        // Click Collapse all (3 steps in) and IMMEDIATELY unmount without waiting for any scroll settle!
        stepLevels(first.container, "in", 3);
        expect(storedAt("plan-1901-fold-immediate").standing).toBe(true);
        expect(storedAt("plan-1901-fold-immediate").collapse).toEqual([]);
        expect(storedAt("plan-1901-fold-immediate").anchor?.key).toBe(rowItem("H1"));
        first.unmount();

        // Remount: Collapse all stays in effect (H1 folded, S1-2 hidden, collapse=[]), view lands on H1!
        const second = renderPlan(deepRoot(body), "plan-1901-fold-immediate");
        await waitFor(() => expect(frameOf(second.container).scrollTop).toBe(26)); // H0(26) -> H1 at 26px
        expect(second.container.querySelector(rowSel("S1-2"))).toBeNull();
        expect(storedAt("plan-1901-fold-immediate").collapse).toEqual([]);
        expect(storedAt("plan-1901-fold-immediate").standing).toBe(true);
    });
});
