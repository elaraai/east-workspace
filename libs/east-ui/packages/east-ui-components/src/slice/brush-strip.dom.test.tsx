/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 */

/**
 * The horizon brush (#1438) as the strip draws it: its layers — the band,
 * the baseline, the bars drawn as outside the window under it and as inside
 * it on a layer clipped to it — its states, its three stops and their keys, the hover's
 * Tooltip, and a narrow window's zones. Geometry is the brush-math's (its own
 * tests); what lands on the page is checked in a browser by the showcase's
 * `plan-geometry.spec.ts`.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { system } from "../theme/index.js";
import { brushStripSlotRecipe } from "../theme/slot-recipes/brushStrip.js";
import { declaredStyle } from "../testing/styles.js";
import { BrushStrip, type BrushBucket, type BrushStripProps } from "./brush-strip.js";

/** The track's width as the page would lay it out: 400px. */
const TRACK_PX = 400;

class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }

beforeEach(() => {
    globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
    const was = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        if (!this.hasAttribute("data-brush-track")) return was.call(this);
        return { left: 0, top: 0, right: TRACK_PX, bottom: 32, width: TRACK_PX, height: 32, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** Eight buckets of 50px, their counts given, each its hover's words. */
const eight = (counts: readonly number[]): BrushBucket[] =>
    counts.map((count, i) => ({ from: i / 8, to: (i + 1) / 8, count, label: `Bucket ${i + 1} · ${count} items` }));

function strip(props: Partial<BrushStripProps> = {}) {
    const onCommit = vi.fn();
    const onClear = vi.fn();
    const view = render(
        <ChakraProvider value={system}>
            <BrushStrip buckets={() => eight([10, 20, 0, 40, 30, 20, 10, 5])} window={{ from: 0.25, to: 0.5 }} nowFrac={0.4}
                height={32} barHeight={28} onCommit={onCommit} onClear={onClear} step={(f, n) => f + n / 8}
                valueText={(f) => `at ${f}`} {...props} />
        </ChakraProvider>,
    );
    const q = (sel: string) => view.container.querySelectorAll<HTMLElement>(sel);
    const track = q("[data-brush-track]")[0]!;
    return { view, q, track, onCommit, onClear };
}

/** Where a window's two zones lie as the strip draws them: whether it is narrow, each zone's side of its edge and its left. */
function placed(from: number, to: number) {
    const { q, track } = strip({ window: { from, to } });
    const zones = [...q("[data-brush-zone]")];
    const read = {
        narrow: track.hasAttribute("data-narrow"),
        sides: zones.map((zone) => zone.getAttribute("data-side")),
        lefts: zones.map((zone) => declaredStyle(zone, "left")),
    };
    cleanup();
    return read;
}

describe("the horizon brush's layers (#1438)", () => {
    test("the band behind the bars, the baseline under them, nothing masking outside the window", () => {
        const { q } = strip();
        expect(q("[data-brush-band]")).toHaveLength(1);
        expect([declaredStyle(q("[data-brush-band]")[0]!, "left"), declaredStyle(q("[data-brush-band]")[0]!, "width")]).toEqual(["25%", "25%"]);
        expect(q("[data-brush-baseline]")).toHaveLength(1);
        expect(q("[data-brush-mask]")).toHaveLength(0);
        expect(declaredStyle(q("[data-brush-now]")[0]!, "left")).toBe("40%");
    });

    test("each bucket counting anything a bar, its count its height, drawn as outside the window on the track's layer and again as inside it on a layer clipped to it", () => {
        const { q } = strip();
        const [all, inside] = [...q("[data-brush-bars]")];
        expect(all!.hasAttribute("data-outside")).toBe(true);
        expect(inside!.getAttribute("data-brush-bars")).toBe("in");
        expect(inside!.hasAttribute("data-outside")).toBe(false);
        expect(declaredStyle(inside!, "clip-path")).toBe("inset(0 50% 0 25%)");
        // Seven buckets count something; the third counts nothing and draws no bar.
        const bars = [...all!.querySelectorAll<HTMLElement>("[data-brush-bar]")];
        expect(bars.map((b) => b.getAttribute("data-count"))).toEqual(["10", "20", "40", "30", "20", "10", "5"]);
        expect(bars.map((b) => declaredStyle(b, "left"))).toEqual(["0px", "50px", "150px", "200px", "250px", "300px", "350px"]);
        expect(bars.map((b) => declaredStyle(b, "width"))).toEqual(Array.from({ length: 7 }, () => "48px"));
        expect(bars.map((b) => declaredStyle(b, "height"))).toEqual(["7px", "14px", "28px", "21px", "14px", "7px", "4px"]);
        expect(inside!.querySelectorAll("[data-brush-bar]")).toHaveLength(7);
    });

    test("with no window: no band, no handles, and every bar drawn as inside on one layer", () => {
        const { q } = strip({ window: undefined });
        expect(q("[data-brush-band]")).toHaveLength(0);
        expect(q("[data-brush-handle]")).toHaveLength(0);
        expect(q("[data-brush-bars]")).toHaveLength(1);
        expect(q("[data-brush-bars]")[0]!.hasAttribute("data-outside")).toBe(false);
    });

    test("while the counts are read, the baseline alone, the window and its handles live", () => {
        const { q, track } = strip({ buckets: () => "loading" });
        expect(track.getAttribute("data-state")).toBe("loading");
        expect(q("[data-brush-bar]")).toHaveLength(0);
        expect(q("[data-brush-baseline]")).toHaveLength(1);
        expect(q("[data-brush-handle]")).toHaveLength(2);
    });

    test("nothing counted, or no counts at all: the baseline alone", () => {
        expect(strip({ buckets: () => eight([0, 0, 0, 0, 0, 0, 0, 0]) }).track.getAttribute("data-state")).toBe("empty");
        cleanup();
        const { q, track } = strip({ buckets: undefined });
        expect(track.getAttribute("data-state")).toBe("empty");
        expect(q("[data-brush-bar]")).toHaveLength(0);
    });
});

describe("the horizon brush's stops and keys (#1438)", () => {
    test("three sliders in tab order — the start handle, the window, the end handle — each saying where it is", () => {
        const { q } = strip();
        const stops = [...q("[tabindex='0']")];
        expect(stops.map((s) => [s.getAttribute("role"), s.getAttribute("aria-label"), s.getAttribute("aria-valuetext")])).toEqual([
            ["slider", "Window start", "at 0.25"],
            ["slider", "Window", "at 0.25 – at 0.5"],
            ["slider", "Window end", "at 0.5"],
        ]);
    });

    test("an arrow moves a handle a period, Shift ten, Home and End go to the track's ends, and Escape clears the range", () => {
        const { q, onCommit, onClear } = strip();
        const [lo, win, hi] = [...q("[tabindex='0']")];
        fireEvent.keyDown(lo!, { key: "ArrowRight" });
        expect(onCommit).toHaveBeenLastCalledWith(0.375, 0.5);
        fireEvent.keyDown(hi!, { key: "ArrowRight", shiftKey: true });
        expect(onCommit).toHaveBeenLastCalledWith(0.25, 1);
        fireEvent.keyDown(win!, { key: "End" });
        expect(onCommit).toHaveBeenLastCalledWith(0.75, 1);
        fireEvent.keyDown(win!, { key: "ArrowLeft" });
        expect(onCommit).toHaveBeenLastCalledWith(0.125, 0.375);
        fireEvent.keyDown(lo!, { key: "Escape" });
        expect(onClear).toHaveBeenCalledTimes(1);
        // A key the brush does not take does nothing.
        onCommit.mockClear();
        fireEvent.keyDown(win!, { key: "Enter" });
        expect(onCommit).not.toHaveBeenCalled();
    });

    test("a key's window lands where the host snaps it, and one the host snaps back where it was commits nothing", () => {
        const { q, onCommit } = strip({ snapWindow: () => ({ from: 0.25, to: 0.5 }) });
        fireEvent.keyDown(q("[tabindex='0']")[0]!, { key: "ArrowRight" });
        expect(onCommit).not.toHaveBeenCalled();
    });
});

describe("the horizon brush's hover and gestures (#1438)", () => {
    test("a mouse over a bucket shows its Tooltip — its bucket, then its count — which hides while a gesture is in hand", () => {
        const { track } = strip();
        fireEvent.pointerMove(track, { clientX: 220, pointerType: "mouse" });
        expect(document.querySelector("[data-brush-tip]")?.textContent).toBe("Bucket 5 · 30 items");
        // The anchor is the bucket's slot, which the Tooltip stands above.
        const anchor = track.querySelector<HTMLElement>("[data-brush-anchor]")!;
        expect([declaredStyle(anchor, "left"), declaredStyle(anchor, "width")]).toEqual(["50%", "12.5%"]);
        fireEvent.pointerDown(track, { clientX: 220, pointerId: 1, buttons: 1 });
        fireEvent.pointerMove(track, { clientX: 260, pointerId: 1, buttons: 1, pointerType: "mouse" });
        expect(document.querySelector("[data-brush-tip]")).toBeNull();
        fireEvent.pointerUp(track, { pointerId: 1 });
        fireEvent.pointerMove(track, { clientX: 20, pointerType: "mouse" });
        expect(document.querySelector("[data-brush-tip]")?.textContent).toBe("Bucket 1 · 10 items");
        fireEvent.pointerLeave(track, { pointerType: "mouse" });
        expect(document.querySelector("[data-brush-tip]")).toBeNull();
    });

    test("where buckets share a pixel, the hover says the bucket whose bar is drawn there, its count the bar's", () => {
        // A third of a pixel a bucket on the 400px track: pixel p draws the largest of buckets 3p − 1, 3p and 3p + 1, the
        // first, which starts a third of a pixel before it — where the pointer's place on the track never falls in it.
        const thirds: BrushBucket[] = Array.from({ length: 1200 }, (_, i) => {
            const count = i % 3 === 2 ? 10 : 1;
            return { from: i / 1200, to: (i + 1) / 1200, count, label: `Bucket ${i + 1} · ${count} items` };
        });
        const { q, track } = strip({ buckets: () => thirds });
        const drawn = [...q("[data-brush-bars=''] > [data-brush-bar]")].find((b) => declaredStyle(b, "left") === "101px");
        expect([drawn?.getAttribute("data-count"), drawn !== undefined ? declaredStyle(drawn, "width") : undefined]).toEqual(["10", "1px"]);
        fireEvent.pointerMove(track, { clientX: 101, pointerType: "mouse" });
        expect(document.querySelector("[data-brush-tip]")?.textContent).toBe("Bucket 303 · 10 items");
        fireEvent.pointerMove(track, { clientX: 101.9, pointerType: "mouse" });
        expect(document.querySelector("[data-brush-tip]")?.textContent).toBe("Bucket 303 · 10 items");
    });

    test("a touch shows no Tooltip", () => {
        const { track } = strip();
        fireEvent.pointerMove(track, { clientX: 220, pointerType: "touch" });
        expect(document.querySelector("[data-brush-tip]")).toBeNull();
    });

    test("a resize presses the handle it drags, which a drag past the other edge swaps", () => {
        const { q, track } = strip();
        fireEvent.pointerDown(track, { clientX: 100, pointerId: 1, buttons: 1 });
        fireEvent.pointerMove(track, { clientX: 140, pointerId: 1, buttons: 1 });
        expect(q("[data-brush-handle][data-pressed]")[0]!.getAttribute("data-brush-handle")).toBe("lo");
        fireEvent.pointerMove(track, { clientX: 300, pointerId: 1, buttons: 1 });
        expect(q("[data-brush-handle][data-pressed]")[0]!.getAttribute("data-brush-handle")).toBe("hi");
        fireEvent.pointerUp(track, { pointerId: 1 });
        expect(q("[data-brush-handle][data-pressed]")).toHaveLength(0);
    });

    test("each handle keeps its 9px drawn tab inside a wider 20px grab zone so a press 9px from an edge resizes it (#1819)", () => {
        expect(brushStripSlotRecipe.base?.zone?.width).toBe("20px");
        expect(brushStripSlotRecipe.base?.handle?.width).toBe("9px");
        // Window is 100..200px on a 400px track: 9px outside either edge grabs the handle.
        const { q, track } = strip();
        fireEvent.pointerDown(track, { clientX: 91, pointerId: 1, buttons: 1 });
        fireEvent.pointerMove(track, { clientX: 70, pointerId: 1, buttons: 1 });
        expect(q("[data-brush-handle][data-pressed]")[0]?.getAttribute("data-brush-handle")).toBe("lo");
        fireEvent.pointerUp(track, { pointerId: 1 });
        fireEvent.pointerDown(track, { clientX: 209, pointerId: 2, buttons: 1 });
        fireEvent.pointerMove(track, { clientX: 240, pointerId: 2, buttons: 1 });
        expect(q("[data-brush-handle][data-pressed]")[0]?.getAttribute("data-brush-handle")).toBe("hi");
        fireEvent.pointerUp(track, { pointerId: 2 });
    });

    test("a drag's moves and its release, heard on the window, are heard by active listeners: each move's default is prevented, as the strip asks, never refused as a passive listener's is", () => {
        const added = vi.spyOn(window, "addEventListener");
        const { track } = strip();
        fireEvent.pointerDown(track, { clientX: 150, pointerId: 1, buttons: 1 });
        // The listeners the drag added to the window: its moves, its release and its cancel, none passive.
        const listeners = added.mock.calls.filter(([type]) => type === "pointermove" || type === "pointerup" || type === "pointercancel")
            .map(([type, , options]) => [type, typeof options === "object" ? options.passive : options]);
        expect(listeners).toEqual([["pointermove", false], ["pointerup", false], ["pointercancel", false]]);
        // A move off the track, as a drag's are: its default prevented — `fireEvent` answers false for a prevented event.
        expect(fireEvent.pointerMove(window, { clientX: 200, pointerId: 1, buttons: 1 })).toBe(false);
        fireEvent.pointerUp(window, { clientX: 200, pointerId: 1 });
    });

    test("a window narrower than its two zones marks the track narrow and sets each zone, its tab over it, beside its edge — outside it, or against the track's end just inside it, the other pushed along beside it", () => {
        // 200–218.75px of 400: each zone outside its edge.
        expect(placed(0.5, 0.546875)).toEqual({ narrow: true, sides: ["out", "out"], lefts: ["180px", "218.75px"] });
        // 388–396px of 400: no room for the end's zone outside, so the start's lies just before it.
        expect(placed(0.97, 0.99)).toEqual({ narrow: true, sides: ["out", "in"], lefts: ["356px", "376px"] });
        // The first 1px: two tabs side by side, never one over the other (#1440).
        expect(placed(0, 0.0025)).toEqual({ narrow: true, sides: ["in", "out"], lefts: ["0px", "20px"] });
        expect(placed(0.5, 0.6)).toEqual({ narrow: false, sides: [null, null], lefts: ["50%", "60%"] });
    });

    test("a wider window's edge at an end of the track sets its zone, its tab over it, just inside the edge: nothing of the strip past its track (#1680's review)", () => {
        // The whole track: each zone just inside its end.
        expect(placed(0, 1)).toEqual({ narrow: false, sides: ["in", "in"], lefts: ["0px", "380px"] });
        // 3.125px from the start: its zone centred would pass it, so it lies just inside the edge; the end's, with room, centred.
        expect(placed(1 / 128, 0.5)).toEqual({ narrow: false, sides: ["in", null], lefts: ["3.125px", "50%"] });
        // 12.5px from each end: room for each zone centred on its edge.
        expect(placed(1 / 32, 31 / 32)).toEqual({ narrow: false, sides: [null, null], lefts: ["3.125%", "96.875%"] });
    });
});
