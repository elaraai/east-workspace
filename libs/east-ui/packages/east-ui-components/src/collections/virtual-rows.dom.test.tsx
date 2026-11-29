/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 *
 * @vitest-environment jsdom
 *
 * VirtualRows fixed-row mode (#533): a fixed-height collection opts out of
 * per-row measurement with `measureRows: false`, so rows sit at exact
 * multiples of the fixed height. Under browser zoom, measurement reports
 * device-snapped FRACTIONAL heights even for a fixed-height box, and the
 * drift between measured offsets and rendered boxes paints as stray
 * hairline rules and vertically clipped row text — these tests pin that
 * fractional measurements cannot leak into row offsets.
 */

import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { useEffect, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { render, cleanup, fireEvent, act } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { system } from "../theme/index.js";
import type { Virtualizer } from "@tanstack/react-virtual";
import { useRowsTop } from "./rows-scroll.js";
import { VirtualRows, devicePixels, observeOffsetWithin, stuckRows, type RowRuns, type RowsViewport, type StickySection } from "./virtual-rows.js";

const ROW_H = 32;
/** What zoomed measurement reports for a nominally 32px row. */
const FRACTIONAL_ROW_H = 31.594;

const originalGetRect = Element.prototype.getBoundingClientRect;
const originalOffsetH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
const originalOffsetW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");

beforeEach(() => {
    // Row wrappers measure fractional (the zoom scenario); the scroll
    // viewport is sized through offsetHeight (what the virtualizer reads),
    // which jsdom reports as zero — leaving the virtual range empty
    // without this.
    Element.prototype.getBoundingClientRect = function (this: Element) {
        const height = this.hasAttribute("data-index") ? FRACTIONAL_ROW_H : 200;
        return {
            x: 0, y: 0, top: 0, left: 0, right: 240,
            width: 240, height, bottom: height,
            toJSON: () => ({}),
        } as DOMRect;
    };
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
        configurable: true,
        get(this: HTMLElement) { return this.hasAttribute("data-index") ? ROW_H : 200; },
    });
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
        configurable: true,
        get() { return 240; },
    });
});

afterEach(() => {
    cleanup();
    Element.prototype.getBoundingClientRect = originalGetRect;
    if (originalOffsetH !== undefined) Object.defineProperty(HTMLElement.prototype, "offsetHeight", originalOffsetH);
    if (originalOffsetW !== undefined) Object.defineProperty(HTMLElement.prototype, "offsetWidth", originalOffsetW);
});

describe("VirtualRows fixed-row geometry", () => {
    test("measureRows: false stacks the window's rows in one normal-flow column", () => {
        const { container } = render(
            <ChakraProvider value={system}>
                <VirtualRows
                    height="200px"
                    maxHeight={undefined}
                    count={20}
                    estimateSize={() => ROW_H}
                    measureRows={false}
                    overscan={6}
                    renderRow={(i) => <div>row {i}</div>}
                />
            </ChakraProvider>,
        );
        const wrappers = [...container.querySelectorAll<HTMLElement>("[data-index]")];
        expect(wrappers.length).toBeGreaterThan(1);
        // Rows are plain flow siblings inside ONE translated column — no
        // per-row transforms or absolute positioning whose device-pixel
        // rounding could paint seams between rows. Fractional measurements
        // never enter: nothing is measured in fixed-row mode.
        const column = wrappers[0]!.parentElement as HTMLElement;
        for (const el of wrappers) {
            expect(el.parentElement, `row ${el.dataset["index"]} sits in the shared window column`).toBe(column);
            expect(el.style.transform, `row ${el.dataset["index"]} has no per-row transform`).toBe("");
            expect(el.style.position).not.toBe("absolute");
        }
        const match = /translateY\((-?[\d.]+)px\)/.exec(column.style.transform);
        expect(match, "the window column carries the one translateY").toBeTruthy();
        expect(Number(match![1]) % ROW_H, "the window offset is an exact row multiple").toBe(0);
    });

    test("an overlay over fixed rows is drawn in their column — their stacking context — back at the rows' top and as tall as all of them, wherever the window has scrolled to (#1258)", () => {
        const frame = (measureRows: boolean) => (
            <ChakraProvider value={system}>
                <VirtualRows height="200px" maxHeight={undefined} count={20} sizes={Array.from({ length: 20 }, () => ROW_H)}
                    measureRows={measureRows} overscan={2} overlay={<div data-over="" />}
                    renderRow={(i) => <div>row {i}</div>} />
            </ChakraProvider>
        );
        const { container, rerender } = render(frame(false));
        const read = () => {
            const column = container.querySelector("[data-index]")!.parentElement as HTMLElement;
            const box = container.querySelector<HTMLElement>("[data-virtual-overlay]");
            return {
                column: Number(/translateY\((-?[\d.]+)px\)/.exec(column.style.transform)![1]),
                inColumn: box?.parentElement === column,
                holds: box?.querySelector("[data-over]") !== null,
                top: box?.style.top,
                height: box?.style.height,
            };
        };
        expect(read()).toEqual({ column: 0, inColumn: true, holds: true, top: "0px", height: `${20 * ROW_H}px` });
        // Ten rows down, the column starts at the overscan's first row; the box goes back up by as much.
        const scrollEl = container.firstElementChild as HTMLElement;
        scrollEl.scrollTop = 10 * ROW_H;
        fireEvent.scroll(scrollEl);
        expect(read()).toEqual({ column: 8 * ROW_H, inColumn: true, holds: true, top: `${-8 * ROW_H}px`, height: `${20 * ROW_H}px` });
        // Measured rows are translated one by one: the overlay is the rows' sibling, as it always was.
        rerender(frame(true));
        expect(container.querySelector("[data-virtual-overlay]")).toBeNull();
        expect(container.querySelector("[data-over]")!.parentElement).toBe(container.querySelector("[data-virtual-extent]"));
    });
});

describe("VirtualRows measured rows — device pixels and identity (#843)", () => {
    const offsets = (container: HTMLElement): number[] =>
        [...container.querySelectorAll<HTMLElement>("[data-slot=virtualRow]")]
            .map((el) => Number(/translateY\((-?[\d.]+)px\)/.exec(el.style.transform)![1]));

    test("devicePixels rounds a CSS height to whole device pixels at the current ratio", () => {
        const dpr = window.devicePixelRatio;
        try {
            Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
            expect(devicePixels(31.594)).toBe(32);
            Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1.25 });
            // 30 CSS px = 37.5 device px → 38 device px = 30.4 CSS px.
            expect(devicePixels(30)).toBeCloseTo(30.4, 10);
            expect((devicePixels(30) * 1.25) % 1).toBeCloseTo(0, 10);
        } finally {
            Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: dpr });
        }
    });

    test("fractional measurements never put a measured row between device pixels", () => {
        const { container } = render(
            <ChakraProvider value={system}>
                <VirtualRows height="200px" maxHeight={undefined} count={20} estimateSize={() => ROW_H} overscan={6}
                    renderRow={(i) => <div>row {i}</div>} />
            </ChakraProvider>,
        );
        const ys = offsets(container);
        expect(ys.length).toBeGreaterThan(2);
        // Rows measure 31.594px (the zoom scenario); each slot rounds to 32, so offsets stay whole.
        for (const y of ys) expect(Number.isInteger(y), `offset ${y} is a whole device pixel`).toBe(true);
    });

    test("a keyed row keeps its element when a row is inserted above it", () => {
        const frame = (keys: readonly string[]) => (
            <ChakraProvider value={system}>
                <VirtualRows height="200px" maxHeight={undefined} count={keys.length} estimateSize={() => ROW_H} overscan={6}
                    getItemKey={(i) => keys[i]!} renderRow={(i) => <div data-key={keys[i]}>{keys[i]}</div>} />
            </ChakraProvider>
        );
        const { container, rerender } = render(frame(["a", "b", "c", "d"]));
        const wrapperOf = (key: string) => container.querySelector(`[data-key="${key}"]`)!.parentElement;
        const before = wrapperOf("c");
        rerender(frame(["new", "a", "b", "c", "d"]));
        expect(wrapperOf("c"), "the same wrapper element follows its row").toBe(before);
        expect(before!.dataset["index"], "…to its new index").toBe("3");
    });
});

describe("VirtualRows — the paged collection's two signals (#577)", () => {
    test("onRangeChange reports the mounted range, overscan included", () => {
        const seen: { startIndex: number; endIndex: number; isScrolling: boolean }[] = [];
        render(
            <ChakraProvider value={system}>
                <VirtualRows
                    height="200px"
                    maxHeight={undefined}
                    count={500}
                    estimateSize={() => ROW_H}
                    measureRows={false}
                    overscan={6}
                    onRangeChange={(range, isScrolling) => seen.push({ ...range, isScrolling })}
                    renderRow={(i) => <div>row {i}</div>}
                />
            </ChakraProvider>,
        );
        expect(seen.length).toBeGreaterThan(0);
        const last = seen[seen.length - 1]!;
        expect(last.startIndex).toBe(0);
        // A 200px viewport of 32px rows, plus overscan — a window, not the lot.
        expect(last.endIndex).toBeGreaterThan(0);
        expect(last.endIndex).toBeLessThan(499);
        // Idle at rest: a reader gates fetching and eviction on this.
        expect(last.isScrolling).toBe(false);
    });

    test("the range report carries the item under the viewport CENTER, resolved from the live offset (#612)", () => {
        const centers: ({ index: number; withinPx: number } | undefined)[] = [];
        const { container } = render(
            <ChakraProvider value={system}>
                <VirtualRows
                    height="200px"
                    maxHeight={undefined}
                    count={500}
                    estimateSize={() => ROW_H}
                    measureRows={false}
                    overscan={6}
                    onRangeChange={(_range, _isScrolling, center) => centers.push(center)}
                    renderRow={(i) => <div>row {i}</div>}
                />
            </ChakraProvider>,
        );
        // At rest the 200px viewport's center (100px) sits 4px into row 3.
        expect(centers[centers.length - 1]).toEqual({ index: 3, withinPx: 4 });

        // Scroll deep. The center must be read from the LIVE offset at report
        // time — a drag within one huge item never moves the mounted range,
        // so render-captured geometry would still say row 3.
        const scrollEl = container.firstElementChild as HTMLElement;
        scrollEl.scrollTop = 6400;
        fireEvent.scroll(scrollEl);
        const at = 6400 + 100;
        expect(centers[centers.length - 1]).toEqual({
            index: Math.floor(at / ROW_H),
            withinPx: at % ROW_H,
        });
    });

    test("a row reads which row shows at the top of the view itself — where a collection says a failure once (#1398, CL11); a frame in flow that watches nothing has none", () => {
        const tops = new Map<number, number | undefined>();
        function Row({ index }: { index: number }) {
            tops.set(index, useRowsTop());
            return <div>row {index}</div>;
        }
        const renderRow = (i: number) => <Row index={i} />;
        const frame = (height: string | undefined, count: number) => (
            <ChakraProvider value={system}>
                <VirtualRows height={height} maxHeight={undefined} count={count} estimateSize={() => ROW_H} measureRows={false} overscan={6}
                    renderRow={renderRow} />
            </ChakraProvider>
        );
        const { container, unmount } = render(frame("200px", 500));
        const read = () => [...new Set([...container.querySelectorAll<HTMLElement>("[data-index]")].map((el) => tops.get(Number(el.dataset["index"]))))];
        // At rest the top row is the first, and every row mounted that asks reads so.
        expect(read()).toEqual([0]);
        // Scrolled ten rows and 5px down: the eleventh row shows at the top, and every row mounted — the overscan's above
        // it among them — reads so, the rows it had mounted before as well as those it brought in.
        const scrollEl = container.firstElementChild as HTMLElement;
        act(() => {
            scrollEl.scrollTop = 10 * ROW_H + 5;
            fireEvent.scroll(scrollEl);
        });
        expect(read()).toEqual([10]);
        unmount();
        // Unbounded below scale, with no range asked for: every row in flow, and no view to place a row in.
        tops.clear();
        const inFlow = render(frame(undefined, 3));
        expect(inFlow.container.querySelectorAll("[data-index]")).toHaveLength(0);
        expect([...tops.values()]).toEqual([undefined, undefined, undefined]);
    });

    test("a scroll draws again only the rows it brings into view: a row mounted before it is drawn again only when its index or the renderer moves (#1398, CL9)", () => {
        const draws = new Map<number, number>();
        function Row({ index }: { index: number }) {
            draws.set(index, (draws.get(index) ?? 0) + 1);
            return <div>row {index}</div>;
        }
        const frame = (renderRow: (i: number) => ReactNode) => (
            <ChakraProvider value={system}>
                <VirtualRows height="200px" maxHeight={undefined} count={500} estimateSize={() => ROW_H} measureRows={false} overscan={2}
                    renderRow={renderRow} />
            </ChakraProvider>
        );
        const renderRow = (i: number) => <Row index={i} />;
        const { container, rerender } = render(frame(renderRow));
        const mounted = () => [...container.querySelectorAll<HTMLElement>("[data-index]")].map((el) => Number(el.dataset["index"]));
        const atRest = mounted();
        expect(atRest.map((i) => draws.get(i))).toEqual(atRest.map(() => 1));
        // Three rows down: every row still mounted is as it was drawn; only the rows the scroll brought in are drawn.
        const scrollEl = container.firstElementChild as HTMLElement;
        act(() => {
            scrollEl.scrollTop = 3 * ROW_H;
            fireEvent.scroll(scrollEl);
        });
        const kept = mounted().filter((i) => atRest.includes(i));
        expect(kept.length).toBeGreaterThan(0);
        expect(kept.map((i) => draws.get(i))).toEqual(kept.map(() => 1));
        expect(mounted().filter((i) => !atRest.includes(i)).map((i) => draws.get(i))).toEqual(mounted().filter((i) => !atRest.includes(i)).map(() => 1));
        // A new renderer — what the rows show moved — draws every mounted row again.
        rerender(frame((i) => <Row index={i} />));
        expect(mounted().map((i) => draws.get(i))).toEqual(mounted().map(() => 2));
    });

    test("sizeVersion busts TanStack's measurement memo when heights move at a constant count", () => {
        // The hazard, verified against virtual-core@3.13.23: `getMeasurements`
        // memoizes on [count, paddingStart, scrollMargin, getItemKey, enabled,
        // lanes] + the item-size cache — NOT on `estimateSize`. A skeleton band
        // becoming rows changes heights without changing the count, so without
        // a version bump every offset below it is stale.
        let rowHeight = ROW_H;
        const frame = (version: number) => (
            <ChakraProvider value={system}>
                <VirtualRows
                    height="200px"
                    maxHeight={undefined}
                    count={20}
                    estimateSize={() => rowHeight}
                    measureRows={false}
                    overscan={2}
                    sizeVersion={version}
                    renderRow={(i) => <div>row {i}</div>}
                />
            </ChakraProvider>
        );
        const { container, rerender } = render(frame(1));
        // How many rows the 200px viewport mounts is a direct read of the
        // measurements: taller rows ⇒ fewer of them fit.
        const mounted = (): number => container.querySelectorAll("[data-index]").length;
        const atShortRows = mounted();
        expect(atShortRows).toBeGreaterThan(2);

        // Heights double, count unchanged, version unchanged ⇒ STALE: the
        // virtualizer still believes the old geometry and mounts the same rows.
        rowHeight = ROW_H * 2;
        rerender(frame(1));
        expect(mounted()).toBe(atShortRows);

        // Bump the version ⇒ re-measured, so half as many rows now fit.
        rerender(frame(2));
        expect(mounted()).toBeLessThan(atShortRows);
    });
});

describe("VirtualRows — keys, exact sizes, a watched header (#812)", () => {
    const extentOf = (c: HTMLElement) =>
        Number(c.querySelector("[data-virtual-extent]")!.getAttribute("data-virtual-extent"));

    test("exact sizes re-measure by themselves when an entry moves at a constant count", () => {
        const frame = (sizes: readonly number[]) => (
            <ChakraProvider value={system}>
                <VirtualRows height="200px" maxHeight={undefined} count={sizes.length} sizes={sizes}
                    measureRows={false} overscan={2} renderRow={(i) => <div>row {i}</div>} />
            </ChakraProvider>
        );
        const short = Array.from({ length: 20 }, () => ROW_H);
        const { container, rerender } = render(frame(short));
        const mounted = (): number => container.querySelectorAll("[data-index]").length;
        const atShort = mounted();
        expect(extentOf(container)).toBe(20 * ROW_H);
        // A new list, the same entries: the geometry holds.
        rerender(frame([...short]));
        expect(mounted()).toBe(atShort);
        // Every row doubles at the same count — no version to bump; the frame
        // sees the entries move, so half as many rows fit and the extent follows.
        rerender(frame(short.map((h) => h * 2)));
        expect(extentOf(container)).toBe(20 * 2 * ROW_H);
        expect(mounted()).toBeLessThan(atShort);
    });

    test("getItemKey keeps a row's instance when the rows above it go", () => {
        const events: string[] = [];
        function Row({ id }: { id: string }) {
            useEffect(() => {
                events.push(`mount ${id}`);
                return () => { events.push(`unmount ${id}`); };
            }, [id]);
            return <div>{id}</div>;
        }
        const frame = (ids: readonly string[]) => (
            <ChakraProvider value={system}>
                <VirtualRows height="200px" maxHeight={undefined} count={ids.length} sizes={ids.map(() => ROW_H)}
                    getItemKey={(i) => ids[i]!} measureRows={false} overscan={10}
                    renderRow={(i) => <Row id={ids[i]!} />} />
            </ChakraProvider>
        );
        const { rerender } = render(frame(["a", "b", "c", "d"]));
        events.length = 0;
        // a and b collapse away: c and d move up two places. Keyed by index,
        // the instances at 0 and 1 would be handed c and d, and the ones that
        // drew them would go.
        rerender(frame(["c", "d"]));
        expect([...events].sort()).toEqual(["unmount a", "unmount b"]);
    });

    test("unbounded with a range listener: every row renders, and the range is the scrolling ancestor's", () => {
        const seen: { startIndex: number; endIndex: number }[] = [];
        const { container } = render(
            <ChakraProvider value={system}>
                <div style={{ overflowY: "auto", height: "200px" }}>
                    <VirtualRows height={undefined} maxHeight={undefined} count={50} estimateSize={() => ROW_H}
                        measureRows={false} overscan={2} onRangeChange={(range) => seen.push(range)}
                        renderRow={(i) => <div>row {i}</div>} />
                </div>
            </ChakraProvider>,
        );
        expect(container.querySelector('[data-virtual-rows="watched"]')).toBeTruthy();
        // Every row is in flow — none is a virtual window item...
        expect(container.querySelectorAll("[data-index]")).toHaveLength(0);
        expect(container.textContent).toContain("row 49");
        // ...and the range reported is the one the 200px ancestor shows.
        const last = seen[seen.length - 1]!;
        expect(last.startIndex).toBe(0);
        expect(last.endIndex).toBeGreaterThan(0);
        expect(last.endIndex).toBeLessThan(49);
    });

    test("unbounded at scale mounts only what the scrolling ancestor shows, at the full extent", () => {
        const { container } = render(
            <ChakraProvider value={system}>
                <div style={{ overflowY: "auto", height: "200px" }}>
                    <VirtualRows height={undefined} maxHeight={undefined} count={1_000} estimateSize={() => ROW_H}
                        measureRows={false} overscan={2} virtualizeUnboundedAt={400}
                        renderRow={(i) => <div>row {i}</div>} />
                </div>
            </ChakraProvider>,
        );
        expect(container.querySelector('[data-virtual-rows="ancestor"]')).toBeTruthy();
        const mounted = container.querySelectorAll("[data-index]").length;
        expect(mounted).toBeGreaterThan(1);
        expect(mounted).toBeLessThan(20);
        expect(extentOf(container)).toBe(1_000 * ROW_H);
    });

    test("a settled scroll reports the row resting at the top and how far into it; a restore puts it back (#813)", async () => {
        const anchors: { index: number; offset: number }[] = [];
        const frame = (restore?: { index: number; offset: number }) => (
            <ChakraProvider value={system}>
                <VirtualRows height="200px" maxHeight={undefined} count={100} sizes={Array.from({ length: 100 }, () => ROW_H)}
                    measureRows={false} overscan={2} onAnchorChange={(a) => anchors.push(a)} restoreAnchor={restore}
                    renderRow={(i) => <div>row {i}</div>} />
            </ChakraProvider>
        );
        const { container, rerender } = render(frame());
        const scrollEl = container.firstElementChild as HTMLElement;
        // The frame's first rest is no scroll the user chose — nothing reported.
        expect(anchors).toEqual([]);
        // Scroll 10px into row 20 and let it settle (TanStack clears its
        // scrolling flag 150ms after the last scroll event).
        scrollEl.scrollTop = 20 * ROW_H + 10;
        fireEvent.scroll(scrollEl);
        await act(async () => { await new Promise((r) => setTimeout(r, 250)); });
        expect(anchors[anchors.length - 1]).toEqual({ index: 20, offset: 10 });

        // A restore scrolls the frame so that row sits at the top again.
        const scrolled: number[] = [];
        Object.defineProperty(scrollEl, "scrollTo", {
            configurable: true,
            value: (arg: ScrollToOptions) => { scrolled.push(arg.top ?? -1); },
        });
        Object.defineProperty(scrollEl, "scrollHeight", { configurable: true, get: () => 100 * ROW_H });
        rerender(frame({ index: 40, offset: 6 }));
        expect(scrolled).toEqual([40 * ROW_H + 6]);
    });

    test("a header that grows moves the scroll margin — the range follows the rows down", () => {
        // A ResizeObserver the test fires, and the rows' offset below the
        // header as the frame measures it.
        const observers: (() => void)[] = [];
        const realRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
            private readonly cb: ResizeObserverCallback;
            constructor(cb: ResizeObserverCallback) { this.cb = cb; }
            observe() { observers.push(() => this.cb([], this as unknown as ResizeObserver)); }
            unobserve() {}
            disconnect() {}
        };
        let headerPx = 20;
        const realOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
        Object.defineProperty(HTMLElement.prototype, "offsetTop", {
            configurable: true,
            get(this: HTMLElement) { return this.hasAttribute("data-virtual-extent") ? headerPx : 0; },
        });
        try {
            const seen: { startIndex: number; endIndex: number }[] = [];
            render(
                <ChakraProvider value={system}>
                    <VirtualRows height="200px" maxHeight={undefined} count={100} estimateSize={() => ROW_H}
                        measureRows={false} overscan={0} header={<div>header</div>}
                        onRangeChange={(range) => seen.push(range)}
                        renderRow={(i) => <div>row {i}</div>} />
                </ChakraProvider>,
            );
            // Under a 20px header the 200px viewport shows rows 0–5.
            expect(seen[seen.length - 1]!.endIndex).toBe(5);
            // The header grows by 100px (a focus bar, a wrapped toolbar): the
            // rows start lower, so fewer of them are on screen.
            headerPx = 120;
            act(() => { for (const fire of observers) fire(); });
            expect(seen[seen.length - 1]!.endIndex).toBe(2);
        } finally {
            (globalThis as { ResizeObserver?: unknown }).ResizeObserver = realRO;
            if (realOffsetTop !== undefined) Object.defineProperty(HTMLElement.prototype, "offsetTop", realOffsetTop);
        }
    });
});

describe("VirtualRows — scroll anchoring (#878)", () => {
    // jsdom has no element `scrollTo`: the frame's writes land on scrollTop,
    // as a browser's do. Their scroll events are not sent — the virtualizer
    // already holds the offset it wrote.
    const proto = HTMLElement.prototype as unknown as { scrollTo?: (options: ScrollToOptions) => void };
    const realScrollTo = proto.scrollTo;
    beforeEach(() => {
        proto.scrollTo = function (this: HTMLElement, options: ScrollToOptions) {
            if (options.top !== undefined) this.scrollTop = options.top;
        };
    });
    afterEach(() => {
        if (realScrollTo === undefined) delete proto.scrollTo;
        else proto.scrollTo = realScrollTo;
    });

    const keysOf = (prefix: string, n: number): string[] => Array.from({ length: n }, (_u, i) => `${prefix}${i}`);
    const ROWS = keysOf("r", 100);
    /** The frame over `keys` — every row may anchor unless `anchorable` says otherwise; told to stay on its start where `startStays`. */
    const frame = (keys: readonly string[], opts: { anchorable?: ((i: number) => boolean) | null; scrollToIndex?: number; scrollNonce?: number; startStays?: boolean } = {}) => (
        <ChakraProvider value={system}>
            <VirtualRows height="200px" maxHeight={undefined} count={keys.length} estimateSize={() => ROW_H} overscan={2}
                getItemKey={(i) => keys[i]!} anchorable={opts.anchorable === null ? undefined : opts.anchorable ?? (() => true)}
                startStays={opts.startStays} scrollToIndex={opts.scrollToIndex} scrollNonce={opts.scrollNonce}
                renderRow={(i) => <div data-key={keys[i]}>{keys[i]}</div>} />
        </ChakraProvider>
    );
    /** Where a row sits in the view: its offset from the view's top. */
    const inView = (container: HTMLElement, key: string): number => {
        const wrapper = container.querySelector(`[data-key="${key}"]`)!.parentElement as HTMLElement;
        const top = Number(/translateY\((-?[\d.]+)px\)/.exec(wrapper.style.transform)![1]);
        return top - (container.firstElementChild as HTMLElement).scrollTop;
    };
    /** Scroll the frame and let the virtualizer read it. */
    const scrollTo = (container: HTMLElement, px: number) => {
        const scrollEl = container.firstElementChild as HTMLElement;
        scrollEl.scrollTop = px;
        fireEvent.scroll(scrollEl);
        return scrollEl;
    };

    test("rows inserted above the view leave the row at its top where it is", () => {
        const { container, rerender } = render(frame(ROWS));
        const scrollEl = scrollTo(container, 50 * ROW_H);
        expect(inView(container, "r50")).toBe(0);
        // Ten rows land above it — a paged window.
        rerender(frame([...keysOf("n", 10), ...ROWS]));
        expect(scrollEl.scrollTop).toBe(60 * ROW_H);
        expect(inView(container, "r50")).toBe(0);
    });

    test("a frame told to stay on its start: at the rows' very start a row landing above the first is shown, the view staying there, where keeping the anchor in place took it past the new first row", () => {
        const STAYS = { startStays: true };
        const { container, rerender } = render(frame(ROWS, STAYS));
        const scrollEl = container.firstElementChild as HTMLElement;
        expect(scrollEl.scrollTop).toBe(0);
        expect(inView(container, "r0")).toBe(0);
        // A row put back first — one removed here that comes back, one another write adds there.
        rerender(frame(["n0", ...ROWS], STAYS));
        expect(scrollEl.scrollTop).toBe(0);
        expect(inView(container, "n0")).toBe(0);
        expect(inView(container, "r0")).toBe(ROW_H);
    });

    test("a frame told to stay on its start: the first row leaving for a commit and coming back moves nothing — a pass no one saw draws the rows without it, and the frame takes its anchor there", () => {
        const STAYS = { startStays: true };
        const { container, rerender } = render(frame(ROWS, STAYS));
        const scrollEl = container.firstElementChild as HTMLElement;
        // The first row gone for one commit, then back.
        rerender(frame(ROWS.slice(1), STAYS));
        rerender(frame(ROWS, STAYS));
        expect(scrollEl.scrollTop).toBe(0);
        expect(inView(container, "r0")).toBe(0);
    });

    test("a frame told to stay on its start, a little way into the first row, is not at the start: the row at its top keeps its place as one lands above", () => {
        const STAYS = { startStays: true };
        const { container, rerender } = render(frame(ROWS, STAYS));
        // Ten px into r0: r1 is the first row starting in the view, and its anchor.
        const scrollEl = scrollTo(container, 10);
        rerender(frame(["n0", ...ROWS], STAYS));
        expect(scrollEl.scrollTop).toBe(10 + ROW_H);
        expect(inView(container, "r1")).toBe(ROW_H - 10);
    });

    test("a frame not told to stay keeps its anchor at the rows' very start too: rows shown again above the first — a Plan's hidden series — leave the view on what it showed", () => {
        const { container, rerender } = render(frame(ROWS));
        const scrollEl = container.firstElementChild as HTMLElement;
        expect(scrollEl.scrollTop).toBe(0);
        // A block of rows back above the first.
        const block = keysOf("s", 10);
        rerender(frame([...block, ...ROWS]));
        expect(scrollEl.scrollTop).toBe(block.length * ROW_H);
        expect(inView(container, "r0")).toBe(0);
    });

    test("a row above the view growing leaves the row at its top where it is — its heights re-measured after the render", () => {
        // A stable key function and exact sizes: the growth reaches the frame
        // only through its re-measure, after the render that drew the rows.
        const keyOf = (i: number) => ROWS[i]!;
        const sized = (sizes: readonly number[]) => (
            <ChakraProvider value={system}>
                <VirtualRows height="200px" maxHeight={undefined} count={sizes.length} sizes={sizes} measureRows={false} overscan={2}
                    getItemKey={keyOf} anchorable={() => true} renderRow={(i) => <div>{ROWS[i]}</div>} />
            </ChakraProvider>
        );
        const flat = ROWS.map(() => ROW_H);
        const { container, rerender } = render(sized(flat));
        const scrollEl = scrollTo(container, 50 * ROW_H);
        // Row 10, far above the view, grows by 64px — a chart opening.
        rerender(sized(flat.map((h, i) => (i === 10 ? h + 64 : h))));
        expect(scrollEl.scrollTop).toBe(50 * ROW_H + 64);
    });

    test("a scroll the frame has not seen yet wins: a programmatic one, and the user's", () => {
        const { container, rerender } = render(frame(ROWS));
        const scrollEl = scrollTo(container, 50 * ROW_H);
        Object.defineProperty(scrollEl, "scrollHeight", { configurable: true, get: () => 110 * ROW_H });
        // A request for row 80: the frame scrolls there, its event still to come…
        rerender(frame(ROWS, { scrollToIndex: 80 }));
        const requested = scrollEl.scrollTop;
        expect(requested).not.toBe(50 * ROW_H);
        // …and rows land above before it arrives: the request stands, and follows its row (#885) — row 80
        // keeps the place in the view it was given. The anchor, taken before the request, never applies.
        rerender(frame([...keysOf("n", 10), ...ROWS], { scrollToIndex: 80 }));
        expect(scrollEl.scrollTop).toBe(requested + 10 * ROW_H);

        // The user scrolls, and rows land above before the event arrives: their scroll stands.
        const { container: c2, rerender: rerender2 } = render(frame(ROWS));
        const el2 = scrollTo(c2, 50 * ROW_H);
        el2.scrollTop = 20 * ROW_H;
        rerender2(frame([...keysOf("n", 10), ...ROWS]));
        expect(el2.scrollTop).toBe(20 * ROW_H);
    });

    test("a request's scroll is the frame's offset at once: a window landing where the view was, before the scroll's event arrives, never takes the view back there — its rows measured off their estimate, as every row is on a fractional device pixel ratio — and the rows are drawn where the view went (#1398)", () => {
        const dpr = window.devicePixelRatio;
        // At 1.37 a row measured at 31.594px rounds to 43 device pixels, 31.39 CSS px: never its estimate's 32.
        Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1.37 });
        try {
            const { container, rerender } = render(frame(ROWS));
            const scrollEl = scrollTo(container, 50 * ROW_H);
            Object.defineProperty(scrollEl, "scrollHeight", { configurable: true, get: () => 100 * ROW_H });
            // Home: a request for the first row — the view goes there, its scroll's event still to come…
            rerender(frame(ROWS, { scrollToIndex: 0 }));
            expect(scrollEl.scrollTop).toBe(0);
            // …and before it arrives a window lands where the view was: rows 40 to 59 are others now, mounted and
            // measured for the first time. The view stays on the first row, and the first row is drawn there.
            const landed = ROWS.map((key, i) => (i >= 40 && i < 60 ? `w${i}` : key));
            rerender(frame(landed, { scrollToIndex: 0 }));
            expect(scrollEl.scrollTop).toBe(0);
            expect(inView(container, "r0")).toBe(0);
            expect(container.querySelector('[data-key="w50"]')).toBeNull();
        } finally {
            Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: dpr });
        }
    });

    test("a request's scroll is the frame's offset at once: a correction the virtualizer held back at the scroll's end — rows above the view measured taller than their estimate, as every row is at 110% — is never applied after the view has gone (#1398)", async () => {
        const dpr = window.devicePixelRatio;
        const measured = Element.prototype.getBoundingClientRect;
        // At 110% a row measured at 32.3px rounds to 36 device pixels, 32.73 CSS px: taller than its estimate's 32.
        Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1.1 });
        Element.prototype.getBoundingClientRect = function (this: Element) {
            const rect = measured.call(this);
            return this.hasAttribute("data-index") ? { ...rect, height: 32.3, bottom: 32.3 } : rect;
        };
        try {
            const { container, rerender } = render(frame(ROWS));
            const scrollEl = container.firstElementChild as HTMLElement;
            // The scroll goes as far as the rows the frame has drawn reach: what the browser lays out.
            const extent = () => Number(container.querySelector("[data-virtual-extent]")!.getAttribute("data-virtual-extent"));
            Object.defineProperty(scrollEl, "clientHeight", { configurable: true, get: () => 200 });
            Object.defineProperty(scrollEl, "scrollHeight", { configurable: true, get: () => extent() });
            scrollTo(container, extent() - 200);
            // At rest there (TanStack clears its scrolling flag 150ms after the last scroll event): rows are measured as
            // they mount.
            await act(async () => { await new Promise((r) => setTimeout(r, 250)); });
            // End to Home, as a window lands at the end: its rows measure taller than their estimate, and the corrections
            // for those above the view would take it past where it can go, so the virtualizer holds them back — and the
            // request scrolls to the first row, its scroll's event still to come…
            const landed = ROWS.map((key, i) => (i >= 80 ? `w${i}` : key));
            rerender(frame(landed, { scrollToIndex: 0 }));
            expect(scrollEl.scrollTop).toBe(0);
            // …and a commit before it arrives, the end's rows laid out: the view stays at the top.
            rerender(frame(landed, { scrollToIndex: 0 }));
            expect(scrollEl.scrollTop).toBe(0);
            expect(inView(container, "r0")).toBe(0);
        } finally {
            Element.prototype.getBoundingClientRect = measured;
            Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: dpr });
        }
    });

    test("a request and an anchor brought back are served in the commit that asks for them: the rows where the view went are drawn when that commit's work is done — what the page paints next — never in a render queued after it (#1398, CL10)", () => {
        type Asked = { scrollToIndex?: number; restoreAnchor?: { index: number; offset: number } };
        let ask: ((asked: Asked) => void) | undefined;
        function Asking() {
            const [asked, setAsked] = useState<Asked>({});
            ask = setAsked;
            return (
                <ChakraProvider value={system}>
                    <VirtualRows height="200px" maxHeight={undefined} count={ROWS.length} estimateSize={() => ROW_H} overscan={2}
                        getItemKey={(i) => ROWS[i]!} anchorable={() => true} scrollToIndex={asked.scrollToIndex} restoreAnchor={asked.restoreAnchor}
                        renderRow={(i) => <div data-key={ROWS[i]}>{ROWS[i]}</div>} />
                </ChakraProvider>
            );
        }
        const { container } = render(<Asking />);
        const scrollEl = container.firstElementChild as HTMLElement;
        Object.defineProperty(scrollEl, "scrollHeight", { configurable: true, get: () => 100 * ROW_H });
        /**
         * Asks in a commit of its own — a discrete update's, as a builder's landing is — and reads where the view is and
         * which rows are drawn once that commit's work is done, before anything it queued runs.
         */
        const served = (asked: Asked) => {
            let top = 0;
            let drawn: string[] = [];
            act(() => {
                flushSync(() => ask!(asked));
                top = scrollEl.scrollTop;
                drawn = [...container.querySelectorAll<HTMLElement>("[data-key]")].map((el) => el.dataset["key"]!);
            });
            return { top, drawn };
        };
        // A request for row 80: the view goes there, the row centred in it — and is drawn there.
        const request = served({ scrollToIndex: 80 });
        expect(request.top).toBe(80 * ROW_H - (200 - ROW_H) / 2);
        expect(request.drawn).toContain("r80");
        // An anchor brought back, 6px into row 20: the view goes there — and row 20 is drawn there, row 80 gone.
        const anchor = served({ restoreAnchor: { index: 20, offset: 6 } });
        expect(anchor.top).toBe(20 * ROW_H + 6);
        expect(anchor.drawn).toContain("r20");
        expect(anchor.drawn).not.toContain("r80");
    });

    test("an anchored offset past the scroll's end stops there, and the rows are drawn where the view rests (#1213)", () => {
        const { container, rerender } = render(frame(ROWS));
        const scrollEl = container.firstElementChild as HTMLElement;
        // A browser's scroll stops at its end, and a view that did not move sends no scroll event.
        const end = ROWS.length * ROW_H - 200;
        Object.defineProperty(scrollEl, "scrollTo", {
            configurable: true,
            value: (options: ScrollToOptions) => { if (options.top !== undefined) scrollEl.scrollTop = Math.max(0, Math.min(options.top, end)); },
        });
        scrollTo(container, end);
        // The view rests at the end, r94 the first row starting in it: its anchor.
        expect(inView(container, "r94")).toBe(94 * ROW_H - end);
        // The last five rows move to the top — the content no taller: r94 moves five rows down, past where the
        // view can follow it.
        const moved = [...ROWS.slice(95), ...ROWS.slice(0, 95)];
        rerender(frame(moved));
        expect(scrollEl.scrollTop).toBe(end);
        // Every row the view shows is drawn where it shows: r88 to r94, now at its foot.
        for (let i = 93; i < moved.length; i++) {
            expect(container.querySelector(`[data-key="${moved[i]}"]`), `${moved[i]} is drawn`).not.toBeNull();
            expect(inView(container, moved[i]!)).toBe(i * ROW_H - end);
        }
    });

    describe("the pinned header is no row moving (#944)", () => {
        // The rows' offset below the header, as the frame measures it, and a
        // ResizeObserver the test fires.
        let headerPx = 72;
        const observers: (() => void)[] = [];
        const realOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
        const realRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
        beforeEach(() => {
            headerPx = 72;
            observers.length = 0;
            Object.defineProperty(HTMLElement.prototype, "offsetTop", {
                configurable: true,
                get(this: HTMLElement) { return this.hasAttribute("data-virtual-extent") ? headerPx : 0; },
            });
            (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
                private readonly cb: ResizeObserverCallback;
                constructor(cb: ResizeObserverCallback) { this.cb = cb; }
                observe() { observers.push(() => this.cb([], this as unknown as ResizeObserver)); }
                unobserve() {}
                disconnect() {}
            };
        });
        afterEach(() => {
            (globalThis as { ResizeObserver?: unknown }).ResizeObserver = realRO;
            if (realOffsetTop !== undefined) Object.defineProperty(HTMLElement.prototype, "offsetTop", realOffsetTop);
        });
        const headed = (
            <ChakraProvider value={system}>
                <VirtualRows height="200px" maxHeight={undefined} count={ROWS.length} estimateSize={() => ROW_H} overscan={2}
                    getItemKey={(i) => ROWS[i]!} anchorable={() => true} header={<div>header</div>}
                    renderRow={(i) => <div data-key={ROWS[i]}>{ROWS[i]}</div>} />
            </ChakraProvider>
        );

        test("a header the frame measures after its first commit leaves it at its first row", () => {
            const { container } = render(headed);
            expect((container.firstElementChild as HTMLElement).scrollTop).toBe(0);
            expect(inView(container, "r0")).toBe(0);
        });

        test("a header that grows while the frame is scrolled scrolls nothing — the rows move down with its edge", () => {
            const { container } = render(headed);
            const scrollEl = scrollTo(container, 50 * ROW_H);
            headerPx = 172;
            act(() => { for (const fire of observers) fire(); });
            expect(scrollEl.scrollTop).toBe(50 * ROW_H);
            expect(inView(container, "r50")).toBe(0);
        });
    });

    test("a row that may not anchor never does, and a frame that names none does not anchor at all", () => {
        // Only the r-rows may anchor: with the view's top on an n-row, the
        // anchor is the first r-row starting in view — two rows down.
        const nRows = keysOf("n", 100);
        const onlyR = (keys: readonly string[]) => (i: number) => keys[i]!.startsWith("r");
        const mixed = [...nRows.slice(0, 52), "r0", ...nRows.slice(52)];
        const { container, rerender } = render(frame(mixed, { anchorable: onlyR(mixed) }));
        const scrollEl = scrollTo(container, 50 * ROW_H);
        expect(inView(container, "r0")).toBe(2 * ROW_H);
        // Two rows land between the view's top and the anchor: it keeps its
        // place, and the n-row at the top gives way.
        const grown = [...mixed.slice(0, 52), "x0", "x1", ...mixed.slice(52)];
        rerender(frame(grown, { anchorable: onlyR(grown) }));
        expect(inView(container, "r0")).toBe(2 * ROW_H);
        expect(scrollEl.scrollTop).toBe(52 * ROW_H);

        const { container: c2, rerender: rerender2 } = render(frame(ROWS, { anchorable: null }));
        const el2 = scrollTo(c2, 50 * ROW_H);
        rerender2(frame([...keysOf("n", 10), ...ROWS], { anchorable: null }));
        expect(el2.scrollTop).toBe(50 * ROW_H);
    });

    test("a window landing in a run of rows not read leaves the row at the view's top where it is — the frame anchors on the row inside the run, by the key it takes once read, and finds it on its own line or in the run that then holds it (#1424)", () => {
        // A run stands for rows r<from> to r<to>, one item at their pitch; a row read is its own line, twice as tall.
        type Line = { readonly key: string; readonly px: number; readonly from?: number; readonly to?: number };
        const run = (from: number, to: number): Line => ({ key: `run:${from}-${to}`, px: (to - from + 1) * ROW_H, from, to });
        const read = (from: number, to: number): Line[] => Array.from({ length: to - from + 1 }, (_u, i) => ({ key: `r${from + i}`, px: 2 * ROW_H }));
        const runsOf = (lines: readonly Line[]): RowRuns => ({
            rowAt: (index, offset) => {
                const line = lines[index];
                if (line?.from === undefined || line.to === undefined) return undefined;
                const k = Math.min(line.to - line.from, Math.max(0, Math.floor(offset / ROW_H)));
                return { key: `r${line.from + k}`, offset: offset - k * ROW_H };
            },
            find: (at) => {
                const n = Number(at.key.slice(1));
                const index = lines.findIndex((line) => line.from !== undefined && line.to !== undefined && line.from <= n && n <= line.to);
                const line = lines[index];
                return line?.from === undefined ? undefined : { index, offset: (n - line.from) * ROW_H + at.offset };
            },
        });
        const runs = (lines: readonly Line[]) => (
            <ChakraProvider value={system}>
                <VirtualRows height="200px" maxHeight={undefined} count={lines.length} sizes={lines.map((line) => line.px)} measureRows={false} overscan={2}
                    getItemKey={(i) => lines[i]!.key} anchorable={() => true} runs={runsOf(lines)}
                    renderRow={(i) => <div data-key={lines[i]!.key}>{lines[i]!.key}</div>} />
            </ChakraProvider>
        );
        // The view rests 5px into r60, in a run of all hundred rows. The window above it lands, its rows twice the run's
        // pitch: r60 is in the run that is left, which starts lower by as much — and the view with it.
        const { container, rerender } = render(runs([run(0, 99)]));
        const scrollEl = scrollTo(container, 60 * ROW_H + 5);
        rerender(runs([...read(0, 49), run(50, 99)]));
        expect(scrollEl.scrollTop).toBe(50 * 2 * ROW_H + 10 * ROW_H + 5);
        // The window that holds it lands: r60 is a line of its own, ten of its window's rows above it — the view on it.
        const { container: c2, rerender: rerender2 } = render(runs([run(0, 99)]));
        const el2 = scrollTo(c2, 60 * ROW_H + 5);
        rerender2(runs([run(0, 49), ...read(50, 69), run(70, 99)]));
        expect(el2.scrollTop).toBe(50 * ROW_H + 10 * 2 * ROW_H + 5);
    });

    describe("a scroll request follows its row, not its index (#885)", () => {
        /** The next animation frame — TanStack reconciles a scroll in one. */
        const nextFrame = () => new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); });
        /**
         * A paged frame, as the Plan draws one — exact sizes, keyed: a band stands for the rows not loaded above
         * the loaded ones, as tall as they are, and never anchors.
         */
        const paged = (loaded: readonly string[], above: number, scrollToIndex: number) => {
            const keys = ["band", ...loaded];
            return (
                <ChakraProvider value={system}>
                    <VirtualRows height="200px" maxHeight={undefined} count={keys.length}
                        sizes={keys.map((k) => (k === "band" ? above * ROW_H : ROW_H))} measureRows={false} overscan={2}
                        getItemKey={(i) => keys[i]!} anchorable={(i) => keys[i] !== "band"} scrollToIndex={scrollToIndex}
                        renderRow={(i) => <div data-key={keys[i]}>{keys[i]}</div>} />
                </ChakraProvider>
            );
        };

        test("a window landing above the row a request brought in, before the next frame, leaves it where the request put it", async () => {
            const { container, rerender } = render(paged(ROWS, 100, 0));
            const scrollEl = container.firstElementChild as HTMLElement;
            Object.defineProperty(scrollEl, "scrollHeight", { configurable: true, get: () => 200 * ROW_H });
            // A jump to r0, the first loaded row, under the band: the frame scrolls, and the scroll is reported.
            rerender(paged(ROWS, 100, 1));
            fireEvent.scroll(scrollEl);
            const placed = scrollEl.scrollTop;
            expect(placed).toBe(100 * ROW_H - (200 - ROW_H) / 2);
            // The ten rows above it land before the next frame: the band gives up their height, so r0 starts where
            // it did — and index 1, the request's, is now n0, ten rows up. The frames come: the view stays on r0.
            rerender(paged([...keysOf("n", 10), ...ROWS], 90, 1));
            await act(async () => { await nextFrame(); await nextFrame(); });
            expect(scrollEl.scrollTop).toBe(placed);
        });

        // A frame that does not anchor takes nothing else from TanStack between the row's measure and the
        // follow-up: it reads the commit's measurements itself.
        test.each([["an anchoring frame", () => true], ["a frame that does not anchor", null]] as const)(
            "a requested row that measures taller than its estimate is still brought wholly into view — %s",
            (_frame, anchorable) => {
                // Row 80 draws 96px tall; its estimate is a row's 32.
                const measured = Element.prototype.getBoundingClientRect;
                Element.prototype.getBoundingClientRect = function (this: Element) {
                    const rect = measured.call(this);
                    return this.querySelector('[data-key="r80"]') !== null && this.hasAttribute("data-index") ? { ...rect, height: 96, bottom: 96 } : rect;
                };
                try {
                    const { container, rerender } = render(frame(ROWS, { anchorable }));
                    const scrollEl = container.firstElementChild as HTMLElement;
                    Object.defineProperty(scrollEl, "scrollHeight", { configurable: true, get: () => 100 * ROW_H + 64 });
                    rerender(frame(ROWS, { anchorable, scrollToIndex: 80 }));
                    // A commit before the scroll is reported — a hover, say — finds row 80 where its estimate puts
                    // it, not yet mounted: the request stands.
                    rerender(frame(ROWS, { anchorable, scrollToIndex: 80 }));
                    // The scroll is reported; row 80 mounts, measures, and the frame centres it at its height.
                    fireEvent.scroll(scrollEl);
                    expect(inView(container, "r80")).toBe((200 - 96) / 2);
                } finally {
                    Element.prototype.getBoundingClientRect = measured;
                }
            },
        );

        test("the viewer's scroll ends it: rows landing above later are the anchor's, and the view is not taken back to the row", () => {
            const { container, rerender } = render(frame(ROWS));
            const scrollEl = container.firstElementChild as HTMLElement;
            Object.defineProperty(scrollEl, "scrollHeight", { configurable: true, get: () => 110 * ROW_H });
            rerender(frame(ROWS, { scrollToIndex: 80 }));
            // Before row 80 is in, the viewer scrolls to row 20.
            scrollTo(container, 20 * ROW_H);
            // Ten rows land above the view: the viewer's rows keep their place, and nothing scrolls to row 80.
            rerender(frame([...keysOf("n", 10), ...ROWS], { scrollToIndex: 80 }));
            expect(scrollEl.scrollTop).toBe(30 * ROW_H);
            expect(inView(container, "r20")).toBe(0);
        });

        test("a served request is its row's: the same row at a new index is not asked again under the same nonce — a new nonce asks again", () => {
            const { container, rerender } = render(frame(ROWS));
            const scrollEl = container.firstElementChild as HTMLElement;
            Object.defineProperty(scrollEl, "scrollHeight", { configurable: true, get: () => 120 * ROW_H });
            // Row 80 is brought in, and its scroll reported.
            rerender(frame(ROWS, { scrollToIndex: 80 }));
            fireEvent.scroll(scrollEl);
            expect(inView(container, "r80")).toBe((200 - ROW_H) / 2);
            // The reader scrolls on to row 20. Ten rows land above: the collection names row 80 at its new index.
            scrollTo(container, 20 * ROW_H);
            rerender(frame([...keysOf("n", 10), ...ROWS], { scrollToIndex: 90 }));
            // It is the request already served — the reader's rows keep their place.
            expect(inView(container, "r20")).toBe(0);
            // The same row asked for again — a new nonce — is brought in again.
            rerender(frame([...keysOf("n", 10), ...ROWS], { scrollToIndex: 90, scrollNonce: 1 }));
            fireEvent.scroll(scrollEl);
            expect(inView(container, "r80")).toBe((200 - ROW_H) / 2);
        });

        test("a request is followed for five seconds at most, TanStack's own cap", () => {
            // A frame that does not anchor: only the request's follow could move the view.
            const { container, rerender } = render(frame(ROWS, { anchorable: null }));
            const scrollEl = container.firstElementChild as HTMLElement;
            Object.defineProperty(scrollEl, "scrollHeight", { configurable: true, get: () => 120 * ROW_H });
            rerender(frame(ROWS, { anchorable: null, scrollToIndex: 80 }));
            const requested = scrollEl.scrollTop;
            // Six seconds on, with its scroll's event still to come, rows land above row 80: the request has lapsed.
            const start = performance.now();
            const clock = vi.spyOn(performance, "now").mockReturnValue(start + 6_000);
            try {
                rerender(frame([...keysOf("n", 10), ...ROWS], { anchorable: null, scrollToIndex: 80 }));
            } finally {
                clock.mockRestore();
            }
            expect(scrollEl.scrollTop).toBe(requested);
        });

        test("a request whose row leaves the frame is dropped: nothing scrolls after it, least of all to the row that took its index", () => {
            const { container, rerender } = render(paged(ROWS, 100, 0));
            const scrollEl = container.firstElementChild as HTMLElement;
            Object.defineProperty(scrollEl, "scrollHeight", { configurable: true, get: () => 200 * ROW_H });
            rerender(paged(ROWS, 100, 1));
            const requested = scrollEl.scrollTop;
            // Before its scroll is reported, r0 leaves as the ten rows above it land: index 1 is n0, ten rows up.
            rerender(paged([...keysOf("n", 10), ...ROWS.slice(1)], 90, 1));
            expect(scrollEl.scrollTop).toBe(requested);
        });
    });
});

describe("VirtualRows — a row out of the layout keeps its size (#1389)", () => {
    // jsdom lays nothing out and has no `checkVisibility`: here a row is out of the layout while an ancestor is
    // `hidden`, and measured there at nothing, as a browser measures it; each ResizeObserver hears its rows' boxes
    // change when the test says the page laid them out again; and the frame's writes land on scrollTop, as a browser's do.
    const proto = HTMLElement.prototype as unknown as { scrollTo?: (options: ScrollToOptions) => void };
    const realScrollTo = proto.scrollTo;
    const realRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    const observers: { cb: ResizeObserverCallback; targets: Set<Element>; self: ResizeObserver }[] = [];
    beforeEach(() => {
        observers.length = 0;
        proto.scrollTo = function (this: HTMLElement, options: ScrollToOptions) {
            if (options.top !== undefined) this.scrollTop = options.top;
        };
        Element.prototype.checkVisibility = function (this: Element) { return this.closest("[hidden]") === null; };
        Element.prototype.getBoundingClientRect = function (this: Element) {
            const height = this.closest("[hidden]") !== null ? 0 : this.hasAttribute("data-index") ? 44 : 200;
            return { x: 0, y: 0, top: 0, left: 0, right: 240, width: 240, height, bottom: height, toJSON: () => ({}) } as DOMRect;
        };
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
            private readonly entry: { cb: ResizeObserverCallback; targets: Set<Element>; self: ResizeObserver };
            constructor(cb: ResizeObserverCallback) {
                this.entry = { cb, targets: new Set(), self: this as unknown as ResizeObserver };
                observers.push(this.entry);
            }
            observe(target: Element) { this.entry.targets.add(target); }
            unobserve(target: Element) { this.entry.targets.delete(target); }
            disconnect() { this.entry.targets.clear(); }
        };
    });
    afterEach(() => {
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = realRO;
        delete (Element.prototype as { checkVisibility?: unknown }).checkVisibility;
        if (realScrollTo === undefined) delete proto.scrollTo;
        else proto.scrollTo = realScrollTo;
    });
    /** The page lays the rows out again: each observer of a row hears its box. */
    const laidOut = () => act(() => {
        for (const { cb, targets, self } of observers) {
            const rows = [...targets].filter((target) => target.isConnected && target.hasAttribute("data-index"));
            if (rows.length > 0) cb(rows.map((target) => ({ target }) as unknown as ResizeObserverEntry), self);
        }
    });

    test("hidden by its tab, a row keeps its size; shown again, the rows and the scroll are where they were — not run to the list's end", () => {
        // A list with nothing above its first row, as the Schematic's Index is: no padding, no header.
        const frame = (hidden: boolean) => (
            <ChakraProvider value={system}>
                <div {...(hidden ? { hidden: true } : {})}>
                    <VirtualRows height="200px" maxHeight={undefined} count={20} estimateSize={() => 36} overscan={2}
                        getItemKey={(i) => `r${i}`} renderRow={(i) => <div>r{i}</div>} />
                </div>
            </ChakraProvider>
        );
        const { container, rerender } = render(frame(false));
        laidOut();
        const scrollEl = container.querySelector<HTMLElement>("[data-virtual-rows]")!;
        const offsets = () => [...container.querySelectorAll<HTMLElement>("[data-slot=virtualRow]")].slice(0, 3)
            .map((el) => Number(/translateY\((-?[\d.]+)px\)/.exec(el.style.transform)![1]));
        expect(offsets()).toEqual([0, 44, 88]);
        // Its tab closed: the rows are out of the layout, the page measuring them at nothing.
        rerender(frame(true));
        laidOut();
        // Open again: each row grows back from the size it kept — never from nothing at the scroll's offset.
        rerender(frame(false));
        laidOut();
        expect(scrollEl.scrollTop).toBe(0);
        expect(offsets()).toEqual([0, 44, 88]);
    });
});

describe("VirtualRows — a horizontal scrollbar is no view", () => {
    // The frame's scrollport is a bar shorter than its 200px box — the classic bar Chromium draws at its foot wherever
    // the rows run wider than the view. The frame's writes land on scrollTop, and it scrolls as far as its rows reach,
    // as a browser's does; each ResizeObserver hears a box change when the test says the page laid it out again.
    const BAR = 12;
    let view = 200 - BAR;
    const proto = HTMLElement.prototype as unknown as { scrollTo?: (options: ScrollToOptions) => void };
    const realScrollTo = proto.scrollTo;
    const realClientHeight = Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight")!;
    const realScrollHeight = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight")!;
    const realRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    const observers: { cb: ResizeObserverCallback; targets: Set<Element>; self: ResizeObserver }[] = [];
    beforeEach(() => {
        view = 200 - BAR;
        observers.length = 0;
        proto.scrollTo = function (this: HTMLElement, options: ScrollToOptions) {
            if (options.top !== undefined) this.scrollTop = options.top;
        };
        Object.defineProperty(Element.prototype, "clientHeight", {
            configurable: true,
            get(this: Element) { return this.hasAttribute("data-virtual-rows") ? view : realClientHeight.get!.call(this) as number; },
        });
        Object.defineProperty(Element.prototype, "scrollHeight", {
            configurable: true,
            get(this: Element) { return Number(this.querySelector("[data-virtual-extent]")?.getAttribute("data-virtual-extent") ?? 0); },
        });
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
            private readonly entry: { cb: ResizeObserverCallback; targets: Set<Element>; self: ResizeObserver };
            constructor(cb: ResizeObserverCallback) {
                this.entry = { cb, targets: new Set(), self: this as unknown as ResizeObserver };
                observers.push(this.entry);
            }
            observe(target: Element) { this.entry.targets.add(target); }
            unobserve(target: Element) { this.entry.targets.delete(target); }
            disconnect() { this.entry.targets.clear(); }
        };
    });
    afterEach(() => {
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = realRO;
        Object.defineProperty(Element.prototype, "clientHeight", realClientHeight);
        Object.defineProperty(Element.prototype, "scrollHeight", realScrollHeight);
        if (realScrollTo === undefined) delete proto.scrollTo;
        else proto.scrollTo = realScrollTo;
    });

    const ROWS = Array.from({ length: 20 }, (_u, i) => `r${i}`);
    const frame = (asked: { scrollToIndex?: number; scrollAlign?: "auto" | "end" } = {}) => (
        <ChakraProvider value={system}>
            <VirtualRows height="200px" maxHeight={undefined} count={ROWS.length} sizes={ROWS.map(() => ROW_H)} measureRows={false}
                overscan={2} getItemKey={(i) => ROWS[i]!} scrollToIndex={asked.scrollToIndex} scrollAlign={asked.scrollAlign}
                renderRow={(i) => <div data-key={ROWS[i]}>{ROWS[i]}</div>} />
        </ChakraProvider>
    );
    /** Scroll the frame and let the virtualizer read it. */
    const scrollTo = (container: HTMLElement, px: number) => {
        const scrollEl = container.querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!;
        scrollEl.scrollTop = px;
        fireEvent.scroll(scrollEl);
        return scrollEl;
    };

    test.each([
        // The last row ends 6px under the bar: its box counted as view, it was in view, and nothing scrolled.
        ["auto", 19, 446],
        // Row 6 brought to the view's foot: its box counted as view, it stopped under the bar.
        ["end", 6, 0],
    ] as const)("a request aligned %s brings its row wholly above the bar, however little of it the bar covers", (align, index, from) => {
        const { container, rerender } = render(frame());
        const scrollEl = scrollTo(container, from);
        rerender(frame({ scrollToIndex: index, scrollAlign: align }));
        const bottom = (index + 1) * ROW_H;
        expect(scrollEl.scrollTop).toBe(bottom - view);
        expect(bottom - scrollEl.scrollTop).toBeLessThanOrEqual(view);
    });

    test("the bar coming as the rows widen — the rows' box laid out again, the frame's own box as it was — is no view either", () => {
        view = 200;
        const { container, rerender } = render(frame());
        const scrollEl = scrollTo(container, 446);
        // The rows run wider than the view: the bar comes, and the page lays out the rows' box, not the frame's.
        view = 200 - BAR;
        const rows = container.querySelector("[data-virtual-extent]")!;
        act(() => {
            for (const { cb, targets, self } of observers) {
                if (targets.has(rows)) cb([{ target: rows } as unknown as ResizeObserverEntry], self);
            }
        });
        rerender(frame({ scrollToIndex: 19, scrollAlign: "auto" }));
        expect(scrollEl.scrollTop).toBe(20 * ROW_H - view);
    });
});

describe("VirtualRows — what moves its rows (#856)", () => {
    test("bounded, its scroll element both ways; unbounded at scale, its root and the ancestor it watches; below scale, its root alone; each change once, and null once unmounted", () => {
        const seen: (RowsViewport | null)[] = [];
        const onViewport = (viewport: RowsViewport | null) => { seen.push(viewport); };
        const frame = (height: string | undefined, count: number) => (
            <ChakraProvider value={system}>
                <div data-testid="scroller" style={{ overflowY: "auto", height: "200px" }}>
                    <VirtualRows height={height} maxHeight={undefined} count={count} estimateSize={() => ROW_H}
                        measureRows={false} overscan={2} virtualizeUnboundedAt={400} onViewport={onViewport}
                        renderRow={(i) => <div>row {i}</div>} />
                </div>
            </ChakraProvider>
        );
        const { container, getByTestId, rerender, unmount } = render(frame("200px", 1_000));
        const bounded = container.querySelector('[data-virtual-rows="bounded"]');
        expect(seen).toHaveLength(1);
        expect(seen[0]?.frame).toBe(bounded);
        expect(seen[0]?.scroller).toBe(bounded);
        // Unbounded at scale: the rows scroll sideways in the root, and the page scrolls them —
        // reported once, when the ancestor is known.
        rerender(frame(undefined, 1_000));
        expect(seen).toHaveLength(2);
        expect(seen[1]?.frame).toBe(container.querySelector('[data-virtual-rows="ancestor"]'));
        expect(seen[1]?.scroller).toBe(getByTestId("scroller"));
        // Below scale, with nothing to watch, every row in flow: the root, and no scroller.
        rerender(frame(undefined, 10));
        expect(container.querySelector("[data-virtual-rows]")).toBeNull();
        expect(seen).toHaveLength(3);
        expect(seen[2]?.frame).toBe(getByTestId("scroller").firstElementChild);
        expect(seen[2]?.scroller).toBeNull();
        // Nothing changed, nothing reported; null once the frame unmounts.
        rerender(frame(undefined, 11));
        expect(seen).toHaveLength(3);
        unmount();
        expect(seen).toHaveLength(4);
        expect(seen[3]).toBeNull();
    });
});

describe("VirtualRows — sections whose heads stick (#1568)", () => {
    /** A section's rows at the row pitch, from the frame's top: each row's height and place. */
    const size = () => ROW_H;
    const place = (i: number) => i * ROW_H;
    /** For every stuck row: where its rail ends, less where it sticks — the same for each, so they are pushed out together. */
    const pushedAt = (rows: ReadonlyMap<number, { top: number; rail: number }>) => [...new Set([...rows].map(([i, at]) => place(i) + at.rail - at.top - size()))];

    test("every head row sticks while the head fits in half the view, each under the ones above it, in a rail ending where the next section's start pushes them all out at once", () => {
        const { rows, height } = stuckRows({ start: 0, end: 10, head: 3 }, size, place, 10 * ROW_H, 100);
        expect(height).toBe(3 * ROW_H);
        expect([...rows]).toEqual([
            [0, { top: 0, rail: 10 * ROW_H - 3 * ROW_H + ROW_H }],
            [1, { top: ROW_H, rail: 10 * ROW_H - 3 * ROW_H + ROW_H }],
            [2, { top: 2 * ROW_H, rail: 10 * ROW_H - 3 * ROW_H + ROW_H }],
        ]);
        expect(pushedAt(rows)).toEqual([10 * ROW_H - height]);
    });

    test("past half the view a row that yields scrolls with the section, and the rows after it stick under the ones above them; past that, the head's rows stick while they fit", () => {
        const yielding: StickySection = { start: 0, end: 10, head: 4, yields: (i) => i === 2 };
        const past = stuckRows(yielding, size, place, 10 * ROW_H, 100);
        expect(past.height).toBe(3 * ROW_H);
        expect([...past.rows.keys()]).toEqual([0, 1, 3]);
        expect(past.rows.get(3)!.top).toBe(2 * ROW_H);
        expect(pushedAt(past.rows)).toEqual([10 * ROW_H - past.height]);
        // The whole head fitting, the row that yields sticks too.
        expect([...stuckRows(yielding, size, place, 10 * ROW_H, 4 * ROW_H).rows.keys()]).toEqual([0, 1, 2, 3]);
        // Five rows that never yield, three fitting in half the view: the three stick, the last two scroll.
        const tall = stuckRows({ start: 0, end: 10, head: 5 }, size, place, 10 * ROW_H, 100);
        expect([...tall.rows.keys()]).toEqual([0, 1, 2]);
        expect(tall.height).toBe(3 * ROW_H);
    });

    describe("in a bounded frame", () => {
        // jsdom has no element `scrollTo`: the frame's writes land on scrollTop, as a browser's do.
        const proto = HTMLElement.prototype as unknown as { scrollTo?: (options: ScrollToOptions) => void };
        const realScrollTo = proto.scrollTo;
        // The rows sit under a 36px header, as the frame measures it.
        const realOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
        beforeEach(() => {
            proto.scrollTo = function (this: HTMLElement, options: ScrollToOptions) {
                if (options.top !== undefined) this.scrollTop = options.top;
            };
            Object.defineProperty(HTMLElement.prototype, "offsetTop", {
                configurable: true,
                get(this: HTMLElement) { return this.hasAttribute("data-virtual-extent") ? 36 : 0; },
            });
        });
        afterEach(() => {
            if (realScrollTo === undefined) delete proto.scrollTo;
            else proto.scrollTo = realScrollTo;
            if (realOffsetTop !== undefined) Object.defineProperty(HTMLElement.prototype, "offsetTop", realOffsetTop);
        });
        const KEYS = Array.from({ length: 100 }, (_u, i) => `r${i}`);
        const SECTIONS: readonly StickySection[] = [{ start: 0, end: 40, head: 3 }, { start: 40, end: 100, head: 2 }];
        const frame = (opts: { sections?: readonly StickySection[]; scrollToIndex?: number; keys?: readonly string[] } = {}) => {
            const keys = opts.keys ?? KEYS;
            return (
                <ChakraProvider value={system}>
                    <VirtualRows height="200px" maxHeight={undefined} count={keys.length} estimateSize={() => ROW_H} overscan={2}
                        getItemKey={(i) => keys[i]!} anchorable={() => true} header={<div>header</div>} sections={opts.sections ?? SECTIONS}
                        scrollToIndex={opts.scrollToIndex} scrollAlign="auto"
                        renderRow={(i) => <button type="button" data-key={keys[i]}>{keys[i]}</button>} />
                </ChakraProvider>
            );
        };
        const scrollTo = (container: HTMLElement, px: number) => {
            const scrollEl = container.firstElementChild as HTMLElement;
            act(() => {
                scrollEl.scrollTop = px;
                fireEvent.scroll(scrollEl);
            });
            return scrollEl;
        };
        /** Each mounted row, by its index: whether its place is a rail, the rail's height, and where the row sticks. */
        const placed = (container: HTMLElement) => new Map([...container.querySelectorAll<HTMLElement>("[data-index]")].map((row) => {
            const place = row.parentElement!;
            return [Number(row.dataset["index"]), { stuck: place.hasAttribute("data-virtual-stuck"), rail: place.style.height, top: row.style.top }] as const;
        }));

        test("scrolled deep into a section, its head stays mounted, each row sticking under the header and the rows above it in its rail; past the section, the next one's", () => {
            const { container } = render(frame());
            scrollTo(container, 20 * ROW_H);
            const deep = placed(container);
            const rail = `${40 * ROW_H - 3 * ROW_H + ROW_H}px`;
            expect([0, 1, 2].map((i) => deep.get(i))).toEqual([
                { stuck: true, rail, top: "36px" },
                { stuck: true, rail, top: `${36 + ROW_H}px` },
                { stuck: true, rail, top: `${36 + 2 * ROW_H}px` },
            ]);
            // The section's other rows are drawn as the window's, in places of their own.
            expect(deep.get(20)).toEqual({ stuck: false, rail: "", top: "" });
            expect(deep.has(10)).toBe(false);
            // Into the next section: its head sticks, and the first section's is gone.
            scrollTo(container, 60 * ROW_H);
            const next = placed(container);
            expect([0, 1, 2].some((i) => next.has(i))).toBe(false);
            expect([40, 41].map((i) => next.get(i)?.stuck)).toEqual([true, true]);
        });

        test("a row brought into view at its start, going up or already in view behind the head, lands under the stuck head; one in view below it stays where it is", () => {
            const { container, rerender } = render(frame());
            const scrollEl = scrollTo(container, 50 * ROW_H);
            Object.defineProperty(scrollEl, "scrollHeight", { configurable: true, get: () => 100 * ROW_H + 36 });
            // Row 45, above the view, in a section whose two-row head sticks.
            rerender(frame({ scrollToIndex: 45 }));
            expect(scrollEl.scrollTop).toBe(45 * ROW_H - 2 * ROW_H);
            // Row 44, in view at the top, behind the head.
            rerender(frame({ scrollToIndex: 44 }));
            expect(scrollEl.scrollTop).toBe(44 * ROW_H - 2 * ROW_H);
            // Row 46, in view under the head: nothing moves.
            rerender(frame({ scrollToIndex: 46 }));
            expect(scrollEl.scrollTop).toBe(44 * ROW_H - 2 * ROW_H);
        });

        // A first section whose head is past half the view (100px): rows 0, 1 and 7 do not yield and stick, three rows
        // deep; rows 2 to 6 yield and scroll with the section.
        const YIELDING: readonly StickySection[] = [{ start: 0, end: 40, head: 8, yields: (i) => i >= 2 && i <= 6 }, { start: 40, end: 100, head: 2 }];

        test("each row's place names what covers it, which its elements scroll into view clear of: the header and the stuck head over a row past the head or one that yields, the header and the rows stuck above a stuck row", () => {
            const { container } = render(frame({ sections: YIELDING }));
            const cover = (i: number) => container.querySelector(`[data-key="r${i}"]`)!.closest<HTMLElement>("[data-slot=virtualRow]")!.style.getPropertyValue("--virtual-cover");
            expect([0, 1, 7].map(cover)).toEqual(["36px", `${36 + ROW_H}px`, `${36 + 2 * ROW_H}px`]);
            expect(cover(6)).toBe(`${36 + 3 * ROW_H}px`);
            const scrollEl = scrollTo(container, 20 * ROW_H);
            expect(cover(20)).toBe(`${36 + 3 * ROW_H}px`);
            expect(cover(7)).toBe(`${36 + 2 * ROW_H}px`);
            // Into the next section: its rows are covered by its own head.
            scrollTo(container, 60 * ROW_H);
            expect(cover(60)).toBe(`${36 + 2 * ROW_H}px`);
            expect(scrollEl.scrollTop).toBe(60 * ROW_H);
        });

        test("a head row that yields, brought into view at its start, lands under the rows that stick, as a row past the head does", () => {
            const { container, rerender } = render(frame({ sections: YIELDING }));
            const scrollEl = scrollTo(container, 20 * ROW_H);
            Object.defineProperty(scrollEl, "scrollHeight", { configurable: true, get: () => 100 * ROW_H + 36 });
            rerender(frame({ sections: YIELDING, scrollToIndex: 6 }));
            expect(scrollEl.scrollTop).toBe(6 * ROW_H - 3 * ROW_H);
        });

        test("a row that comes to head a section keeps its element, and the row's own box is the one measured", () => {
            const { container, rerender } = render(frame({ sections: [] }));
            const row = container.querySelector('[data-key="r1"]')!.parentElement!;
            expect(row.dataset["index"]).toBe("1");
            expect(row.parentElement!.dataset["slot"]).toBe("virtualRow");
            rerender(frame({ sections: [{ start: 0, end: 10, head: 2 }] }));
            expect(container.querySelector('[data-key="r1"]')!.parentElement).toBe(row);
            expect(row.parentElement!.hasAttribute("data-virtual-stuck")).toBe(true);
        });

        test("a section's rows folding away under the view, its stuck first row — heading no section now — stays where it showed, its element and the focus kept", () => {
            const { container, rerender } = render(frame());
            const scrollEl = scrollTo(container, 20 * ROW_H);
            const band = container.querySelector<HTMLElement>('[data-key="r0"]')!;
            expect(band.closest("[data-slot=virtualRow]")!.hasAttribute("data-virtual-stuck")).toBe(true);
            act(() => { band.focus(); });
            // Rows 1–39 fold away under row 0, which starts no section now: the next one starts under it.
            const folded = [KEYS[0]!, ...KEYS.slice(40)];
            rerender(frame({ keys: folded, sections: [{ start: 1, end: folded.length, head: 2 }] }));
            // It showed at the view's top: it stays there, its place the view's top now.
            expect(scrollEl.scrollTop).toBe(0);
            expect(container.querySelector('[data-key="r0"]')).toBe(band);
            expect(document.activeElement).toBe(band);
            expect(band.closest("[data-slot=virtualRow]")!.hasAttribute("data-virtual-stuck")).toBe(false);
        });

        test("rows joining a section's head while the view is deep in it, one measured taller than its estimate, leave the row the view rests on where it is: the anchored offset keeps the virtualizer's correction", async () => {
            const measured = Element.prototype.getBoundingClientRect;
            Element.prototype.getBoundingClientRect = function (this: Element) {
                const rect = measured.call(this);
                return this.hasAttribute("data-index") && this.querySelector('[data-key="x1"]') !== null ? { ...rect, height: 48, bottom: 48 } : rect;
            };
            try {
                const { container, rerender } = render(frame());
                const scrollEl = scrollTo(container, 20 * ROW_H);
                // At rest: TanStack measures a row as it mounts once its scroll has settled, 150ms on.
                await act(async () => { await new Promise((r) => setTimeout(r, 250)); });
                // Two rows join the first section's head under its third row, mounted with it far above the view: x1
                // measures 48px, its estimate 32.
                const joined = [...KEYS.slice(0, 3), "x1", "x2", ...KEYS.slice(3)];
                rerender(frame({ keys: joined, sections: [{ start: 0, end: 42, head: 5 }, { start: 42, end: joined.length, head: 2 }] }));
                expect(container.querySelector('[data-key="x1"]')).not.toBeNull();
                // The view moved on by both, x1 as it measured: r20 is still at its top.
                expect(scrollEl.scrollTop).toBe(20 * ROW_H + 48 + ROW_H);
            } finally {
                Element.prototype.getBoundingClientRect = measured;
            }
        });

        test("the row the view rests on staying, a stuck head's rows leaving keep it where it is, not the head's first row", () => {
            const { container, rerender } = render(frame());
            const scrollEl = scrollTo(container, 20 * ROW_H);
            // The head's rows after the first leave — rows 1 and 2 — and the section keeps no head but its first row.
            const left = KEYS.filter((_k, i) => i !== 1 && i !== 2);
            rerender(frame({ keys: left, sections: [{ start: 0, end: 38, head: 1 }, { start: 38, end: left.length, head: 2 }] }));
            // Rows above the view went: the view moved up by as much, so the row it rested on stays where it was.
            expect(scrollEl.scrollTop).toBe(18 * ROW_H);
            expect(placed(container).get(0)?.stuck).toBe(true);
        });
    });
});

describe("VirtualRows — the unbounded frame's offset observer", () => {
    test("a scroll settles while the observer is subscribed; a settle still to come when it unsubscribes is dropped, so nothing reaches a frame that has gone", async () => {
        const ancestor = document.createElement("div");
        const rows = document.createElement("div");
        ancestor.append(rows);
        document.body.append(ancestor);
        try {
            // TanStack settles a scroll this long after its last event.
            const instance = { scrollElement: ancestor, targetWindow: window, options: { isScrollingResetDelay: 10 } } as unknown as Virtualizer<HTMLElement, Element>;
            const observe = observeOffsetWithin<HTMLElement>({ current: rows }, { current: null });
            const reports: [number, boolean][] = [];
            const report = (offset: number, isScrolling: boolean) => { reports.push([offset, isScrolling]); };
            // A timer set after the settle's, and longer: it fires after the settle would have.
            const past = () => new Promise<void>((resolve) => { setTimeout(resolve, 50); });

            const subscribed = observe(instance, report)!;
            fireEvent.scroll(ancestor);
            await act(past);
            expect(reports).toEqual([[0, true], [0, false]]);
            subscribed();

            reports.length = 0;
            const gone = observe(instance, report)!;
            fireEvent.scroll(ancestor);
            gone();
            await act(past);
            expect(reports).toEqual([[0, true]]);
        } finally {
            ancestor.remove();
        }
    });
});

describe("VirtualRows — mountHeight while host bound is undecided (#1805)", () => {
    const sizes150 = Array.from({ length: 150 }, () => 88);

    test("unbounded below scale with mountHeight={0} mounts no rows while keeping every row's extent", () => {
        const mounted: number[] = [];
        const frame = (mountHeight: number | undefined, watching: boolean) => (
            <ChakraProvider value={system}>
                <VirtualRows
                    height={undefined}
                    maxHeight={undefined}
                    count={sizes150.length}
                    sizes={sizes150}
                    measureRows={false}
                    virtualizeUnboundedAt={400}
                    mountHeight={mountHeight}
                    onRangeChange={watching ? () => undefined : undefined}
                    renderRow={(i) => { mounted.push(i); return <div data-row={i}>row {i}</div>; }}
                />
            </ChakraProvider>
        );
        // Inline (not watching): 0 rows mounted, full extent preserved on box.
        const { container, rerender, unmount } = render(frame(0, false));
        expect(mounted).toEqual([]);
        expect(container.querySelectorAll("[data-row]")).toHaveLength(0);
        const box = container.querySelector<HTMLElement>("[data-virtual-extent]")!;
        expect(Number(box.getAttribute("data-virtual-extent"))).toBe(150 * 88);
        expect(box.style.minHeight).toBe(`${150 * 88}px`);

        // mountHeight={200}: mounts only the rows from the top filling 200px (ceil(200 / 88) = 3).
        rerender(frame(200, false));
        expect(container.querySelectorAll("[data-row]")).toHaveLength(3);
        expect(Number(box.getAttribute("data-virtual-extent"))).toBe(150 * 88);

        // Cleared once unbounded is confirmed: all 150 rows mount in flow.
        rerender(frame(undefined, false));
        expect(container.querySelectorAll("[data-row]")).toHaveLength(150);
        unmount();

        // Watching (paged below scale): mountHeight={0} mounts 0 rows and keeps full extent.
        mounted.length = 0;
        const watched = render(frame(0, true));
        expect(mounted).toEqual([]);
        expect(watched.container.querySelectorAll("[data-row]")).toHaveLength(0);
        const watchedBox = watched.container.querySelector<HTMLElement>("[data-virtual-extent]")!;
        expect(Number(watchedBox.getAttribute("data-virtual-extent"))).toBe(150 * 88);
        expect(watchedBox.style.minHeight).toBe(`${150 * 88}px`);
    });

    test("mountHeight is ignored when bounded or at scale", () => {
        const bounded = render(
            <ChakraProvider value={system}>
                <VirtualRows
                    height="200px"
                    maxHeight={undefined}
                    count={50}
                    sizes={Array.from({ length: 50 }, () => ROW_H)}
                    measureRows={false}
                    mountHeight={0}
                    renderRow={(i) => <div data-row={i}>row {i}</div>}
                />
            </ChakraProvider>,
        );
        expect(bounded.container.querySelectorAll("[data-row]").length).toBeGreaterThan(0);
        bounded.unmount();

        const atScale = render(
            <ChakraProvider value={system}>
                <div style={{ overflowY: "auto", height: "200px" }}>
                    <VirtualRows
                        height={undefined}
                        maxHeight={undefined}
                        count={500}
                        sizes={Array.from({ length: 500 }, () => ROW_H)}
                        measureRows={false}
                        virtualizeUnboundedAt={400}
                        mountHeight={0}
                        renderRow={(i) => <div data-row={i}>row {i}</div>}
                    />
                </div>
            </ChakraProvider>,
        );
        expect(atScale.container.querySelector('[data-virtual-rows="ancestor"]')).toBeTruthy();
        expect(atScale.container.querySelectorAll("[data-row]").length).toBeGreaterThan(0);
    });
});
