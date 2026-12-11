/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 *
 * @vitest-environment jsdom
 *
 * Renderer tests for the per-layer chart knobs added in issues #108 and #117:
 *   - `opacity` — a line / scatter layer's stroke opacity reaches the SVG
 *     `LinePath` as `stroke-opacity`, so a faint sample-fan reads lighter than a
 *     full-opacity median on the same axis;
 *   - `legend: false` — a `by`-split layer still draws every series path but
 *     contributes no legend row, while sibling keyed layers legend normally;
 *   - `tooltip: false` (#117) — a `by`-split layer still draws its paths but its
 *     per-series rows are excluded from the hover tooltip; independent of `legend`;
 *   - a band's `axis` and `legend` (#1873) — a band bound to the right axis is
 *     placed by the right scale and widens only it, and `legend: false` keeps
 *     its series out of the legend, as a series layer's do.
 *
 * The renderer consumes decoded East values, so the frame trees here are built
 * directly with `variant` / `some` / `none` (the same way the slice DOM tests
 * feed their renderers). An explicit frame `width` avoids `ParentSize`'s
 * zero-width measurement under jsdom.
 *
 * The frames' builders are `chart.test-utils.tsx`'s; a pie's tests are
 * `pie.dom.test.tsx`'s, and what a chart's host marks `marking.dom.test.tsx`'s.
 */

import { describe, test, expect, afterEach, beforeEach, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { ArrayType, East, FloatType, StringType, StructType, equalFor, variant, some, none } from "@elaraai/east";
import { Chart, UIComponentType } from "@elaraai/east-ui/internal";
import type { ChartMark } from "./context.js";
import { EastVisxChart } from "./index.js";
import { BuilderFrame } from "../../layout/builder-frame/index.js";
import { axisNode, barNode, frame, gridNode, hframe, lineNode, pt, ruleNode, series, textStyle, ui, type Point } from "./chart.test-utils.js";

describe("Chart renderer — per-line opacity (issue #108)", () => {
    test("a layer's opacity reaches the LinePath as stroke-opacity; a sibling stays full", () => {
        const node = frame([
            lineNode([series("Faint", "teal.solid", [pt("Jan", 10), pt("Feb", 20)])], { opacity: 0.2 }),
            lineNode([series("Median", "blue.solid", [pt("Jan", 12), pt("Feb", 18)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);

        expect(container.querySelectorAll('path[stroke-opacity="0.2"]').length).toBe(1);
        expect(container.querySelectorAll('path[stroke-opacity="1"]').length).toBe(1);
    });
});

describe("Chart renderer — per-layer legend opt-out (issue #108)", () => {
    test("a legend:false by-split layer draws its paths but adds no legend row; siblings legend normally", () => {
        const node = frame([
            // 2-series faint fan, suppressed from the legend …
            lineNode([
                series("s0", "red.solid", [pt("Jan", 1), pt("Feb", 2)]),
                series("s1", "green.solid", [pt("Jan", 3), pt("Feb", 4)]),
            ], { opacity: 0.2, legend: false }),
            // … and a bold median that legends normally.
            lineNode([series("Median", "blue.solid", [pt("Jan", 2), pt("Feb", 3)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ], { legend: true });
        const { container } = ui(<EastVisxChart value={node as never} />);

        // Median legends; the fan's per-series keys do not.
        expect(screen.getByText("Median")).toBeTruthy();
        expect(screen.queryByText("s0")).toBeNull();
        expect(screen.queryByText("s1")).toBeNull();

        // All three line series still render (every line-series LinePath carries
        // a stroke-opacity attribute; axes/grid do not).
        expect(container.querySelectorAll("path[stroke-opacity]").length).toBe(3);
    });
});

describe("Chart renderer — per-layer tooltip opt-out (issue #117)", () => {
    test("a tooltip:false by-split layer draws its paths but is excluded from the hover overlay; a sibling restores it", () => {
        // Chart-global tooltip ON. A 2-series fan opts out of the tooltip, a bold
        // median stays in. `collectSeries` skips the fan, so the median alone backs
        // the hover overlay rect (`series.length > 0`); the fan's paths still draw.
        const node = frame([
            lineNode([
                series("s0", "red.solid", [pt("Jan", 1), pt("Feb", 2)]),
                series("s1", "green.solid", [pt("Jan", 3), pt("Feb", 4)]),
            ], { opacity: 0.2, tooltip: false }),
            lineNode([series("Median", "blue.solid", [pt("Jan", 2), pt("Feb", 3)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ], { tooltip: true });
        const { container } = ui(<EastVisxChart value={node as never} />);

        // The fan's two paths plus the median all render (paths are independent of
        // the tooltip flag).
        expect(container.querySelectorAll("path[stroke-opacity]").length).toBe(3);
        // The hover overlay rect is present because the median is tooltip-eligible.
        expect(container.querySelectorAll('rect[fill="transparent"]').length).toBe(1);
    });

    test("when every layer opts out of the tooltip, no hover overlay is attached", () => {
        // Chart-global tooltip ON, but the only layer is tooltip:false ⇒ `collectSeries`
        // yields nothing ⇒ `series.length > 0` is false ⇒ no overlay rect at all.
        const node = frame([
            lineNode([
                series("s0", "red.solid", [pt("Jan", 1), pt("Feb", 2)]),
                series("s1", "green.solid", [pt("Jan", 3), pt("Feb", 4)]),
            ], { tooltip: false }),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ], { tooltip: true });
        const { container } = ui(<EastVisxChart value={node as never} />);

        expect(container.querySelectorAll("path[stroke-opacity]").length).toBe(2); // fan still drawn
        expect(container.querySelectorAll('rect[fill="transparent"]').length).toBe(0); // no hover overlay
    });

    test("hovering shows the kept series row but not the tooltip:false fan's per-series rows", () => {
        const node = frame([
            lineNode([
                series("s0", "red.solid", [pt("Jan", 1), pt("Feb", 2)]),
                series("s1", "green.solid", [pt("Jan", 3), pt("Feb", 4)]),
            ], { opacity: 0.2, tooltip: false }),
            lineNode([series("Median", "blue.solid", [pt("Jan", 2), pt("Feb", 3)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ], { tooltip: true });
        const { container } = ui(<EastVisxChart value={node as never} />);

        // Hover the transparent overlay near the middle of the inner plot (jsdom
        // reports a zero-origin rect, so clientX is the local x).
        const overlay = container.querySelector('rect[fill="transparent"]');
        expect(overlay).not.toBeNull();
        fireEvent.pointerMove(overlay!, { clientX: 176, clientY: 100, pointerType: "mouse" });

        // The tooltip enumerates the kept median, but not the suppressed fan series.
        expect(screen.getByText("Median")).toBeTruthy();
        expect(screen.queryByText("s0")).toBeNull();
        expect(screen.queryByText("s1")).toBeNull();
    });

    test("the hover tooltip carries a z-index on its own positioned content (a sticky sibling header can't paint over it)", () => {
        // visx's useTooltipInPortal sets the zIndex on the portal's `position:static`
        // wrapper, where it is IGNORED. Without a zIndex on the tooltip's OWN
        // positioned content it renders at z-auto (0) and a sibling `position:sticky`
        // Table header (zIndex 2) paints over it. Guard: some ancestor of the tooltip
        // text carries a positive zIndex well above any collection's sticky chrome.
        const node = frame([
            lineNode([series("Median", "blue.solid", [pt("Jan", 2), pt("Feb", 3)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ], { tooltip: true });
        const { container } = ui(<EastVisxChart value={node as never} />);
        const overlay = container.querySelector('rect[fill="transparent"]');
        expect(overlay).not.toBeNull();
        fireEvent.pointerMove(overlay!, { clientX: 176, clientY: 100, pointerType: "mouse" });

        let el: HTMLElement | null = screen.getByText("Median");
        let z = 0;
        while (el !== null) {
            const zi = Number(el.style.zIndex);
            if (!Number.isNaN(zi) && zi > 0) { z = zi; break; }
            el = el.parentElement;
        }
        // Above every collection sticky header (Table = 2, Matrix = 2, …).
        expect(z).toBeGreaterThan(100);
    });

    test("a layer with legend:false but no tooltip flag still appears in the tooltip (independent flags)", () => {
        // legend:false on the fan keeps it out of the legend, but with no tooltip
        // flag its series remain tooltip-eligible — proving the two flags are independent.
        const node = frame([
            lineNode([series("s0", "red.solid", [pt("Jan", 1), pt("Feb", 2)])], { legend: false }),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ], { legend: true, tooltip: true });
        const { container } = ui(<EastVisxChart value={node as never} />);

        // No legend row for s0 (legend:false) …
        expect(screen.queryByText("s0")).toBeNull();
        // … but the series is still tooltip-eligible, so the hover overlay is attached.
        expect(container.querySelectorAll('rect[fill="transparent"]').length).toBe(1);
        // Hovering surfaces the series row in the tooltip.
        const overlay = container.querySelector('rect[fill="transparent"]')!;
        fireEvent.pointerMove(overlay, { clientX: 176, clientY: 100, pointerType: "mouse" });
        expect(screen.getByText("s0")).toBeTruthy();
    });

    test("the decoration case: one layer with legend:false AND tooltip:false is absent from BOTH the legend and the hover tooltip", () => {
        // The headline case: a faint fan opts out of both surfaces, a
        // bold median stays in both. Proves criterion (i) on a single both-flags
        // layer (not just as a composition of the two independent tests).
        const node = frame([
            lineNode([
                series("s0", "red.solid", [pt("Jan", 1), pt("Feb", 2)]),
                series("s1", "green.solid", [pt("Jan", 3), pt("Feb", 4)]),
            ], { opacity: 0.2, legend: false, tooltip: false }),
            lineNode([series("Median", "blue.solid", [pt("Jan", 2), pt("Feb", 3)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ], { legend: true, tooltip: true });
        const { container } = ui(<EastVisxChart value={node as never} />);

        // Before hover: the fan contributes no legend row; the median legends.
        expect(screen.queryByText("s0")).toBeNull();
        expect(screen.getAllByText("Median").length).toBeGreaterThanOrEqual(1);

        // Hover: the median sibling makes the overlay eligible, but the fan stays
        // out of the tooltip too, so its per-series rows never appear.
        const overlay = container.querySelector('rect[fill="transparent"]')!;
        fireEvent.pointerMove(overlay, { clientX: 176, clientY: 100, pointerType: "mouse" });
        expect(screen.queryByText("s0")).toBeNull();
        expect(screen.queryByText("s1")).toBeNull();
    });

    test("global tooltip OFF still suppresses everything: a tooltip-eligible layer attaches no overlay and no tooltip", () => {
        // The chart-global gate (`f.tooltip` present) wins: with no frame-level
        // tooltip, a default (tooltip-eligible) layer produces no hover overlay and
        // no tooltip rows. The per-layer flag only refines the ON case.
        const node = frame([
            lineNode([series("Median", "blue.solid", [pt("Jan", 2), pt("Feb", 3)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ]); // no { tooltip: true } — global tooltip off
        const { container } = ui(<EastVisxChart value={node as never} />);

        expect(container.querySelectorAll("path[stroke-opacity]").length).toBe(1); // line still drawn
        expect(container.querySelectorAll('rect[fill="transparent"]').length).toBe(0); // no hover overlay
        expect(screen.queryByText("Median")).toBeNull(); // no legend (off) and no tooltip ⇒ nothing
    });
});

describe("Chart renderer — skeleton until measured (#125)", () => {
    // ResizeObserver is stubbed at the top of this file, so visx ParentSize
    // never reports a width — an auto-width chart stays unmeasured (width 0),
    // exactly the pre-first-paint state where the old code painted at 320px.
    const autoWidthFrame = (height: number) =>
        variant("frame", {
            height,
            width: none,                          // responsive → must be measured first
            margin: some({ top: 8, right: 8, bottom: 24, left: 40 }),
            xScale: variant("band", null),
            yScale: variant("linear", null),
            yScale2: none,
            tooltip: none,
            legend: none,
            slice: none,
            children: [
                lineNode([series("A", "blue.solid", [pt("Jan", 1), pt("Feb", 2)])]),
                axisNode("axisBottom"),
                axisNode("axisLeft"),
            ],
        });

    test("an unmeasured auto-width chart shows a skeleton, not a wrong-width SVG", () => {
        const { container } = ui(<EastVisxChart value={autoWidthFrame(240) as never} />);
        // The 320px fallback paint never reaches the DOM — no chart SVG yet …
        expect(container.querySelector("svg")).toBeNull();
        // … but a placeholder is rendered in its place (no blank gap).
        expect(container.firstElementChild).not.toBeNull();
    });

    test("an explicit-width chart paints immediately with no skeleton round-trip", () => {
        // `frame` sets width: some(400) ⇒ render() is called directly, bypassing
        // ParentSize, so the SVG is present on first paint.
        const { container } = ui(<EastVisxChart value={frame([
            lineNode([series("A", "blue.solid", [pt("Jan", 1), pt("Feb", 2)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ]) as never} />);
        expect(container.querySelector("svg")).not.toBeNull();
    });
});

describe("Chart renderer — tooltip portal + stacking tier", () => {
    test("the hover tooltip renders in a body-level portal raised to the tooltip z-index tier", () => {
        // Regression guard: the tooltip must escape the chart's local stacking context
        // (so a sibling collection's sticky header can't paint over it) and sit at
        // the design system's `zIndex.tooltip` tier — above sticky chrome, drawers,
        // dialogs and popovers.
        const node = frame([
            lineNode([series("Median", "blue.solid", [pt("Jan", 2), pt("Feb", 3)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ], { tooltip: true });
        const { container } = ui(<EastVisxChart value={node as never} />);

        const overlay = container.querySelector('rect[fill="transparent"]')!;
        fireEvent.pointerMove(overlay, { clientX: 176, clientY: 100, pointerType: "mouse" });
        const tip = screen.getByText("Median");

        // Portaled OUT of the chart's own container (escapes the local stacking context).
        expect(container.contains(tip)).toBe(false);

        // The portal node is a direct child of <body> carrying the tooltip z-index.
        let portalRoot: HTMLElement | null = tip;
        while (portalRoot && portalRoot.parentElement !== document.body) portalRoot = portalRoot.parentElement;
        expect(portalRoot).not.toBeNull();
        expect(portalRoot!.style.zIndex).toBe("1800"); // Chakra zIndex.tooltip
    });

    test("inside a BuilderFrame's main, the chart tooltip portals into main's layer rather than document.body (never over an overlay drawer)", () => {
        const node = frame([
            lineNode([series("Median", "blue.solid", [pt("Jan", 2), pt("Feb", 3)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ], { tooltip: true });
        const { container } = ui(
            <BuilderFrame storageKey="chart-tip-layer" end={{ label: "Inspector", mode: "overlay", body: <span>INSPECTOR</span> }}>
                <EastVisxChart value={node as never} />
            </BuilderFrame>,
        );

        const overlay = container.querySelector('rect[fill="transparent"]')!;
        fireEvent.pointerMove(overlay, { clientX: 176, clientY: 100, pointerType: "mouse" });
        const tip = screen.getByText("Median");

        const main = container.querySelector<HTMLElement>('[data-frame-slot="main"]')!;
        const mainLayer = container.querySelector<HTMLElement>("[data-frame-main-layer]")!;
        expect(main.contains(mainLayer)).toBe(true);
        expect(mainLayer.contains(tip)).toBe(true);
        // Not portaled as a direct child of <body> outside BuilderFrame's stacking context.
        expect(container.contains(tip)).toBe(true);
    });

    test("a touch-tapped tooltip survives lift-off and dismisses on outside pointerdown, Escape, scroll, or repeat tap", () => {
        const node = frame([
            lineNode([series("Median", "blue.solid", [pt("Jan", 2), pt("Feb", 3)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ], { tooltip: true });
        const { container } = ui(
            <div>
                <EastVisxChart value={node as never} />
                <button type="button">Outside</button>
            </div>,
        );
        const overlay = container.querySelector('rect[fill="transparent"]')!;

        // Touch tap opens and survives pointer leave.
        fireEvent.pointerDown(overlay, { clientX: 80, clientY: 100, pointerType: "touch" });
        fireEvent.pointerLeave(overlay, { clientX: 80, clientY: 100, pointerType: "touch" });
        expect(screen.getByText("Median")).toBeTruthy();

        // Tapping outside dismisses.
        fireEvent.pointerDown(screen.getByRole("button", { name: "Outside" }), { pointerType: "touch" });
        expect(screen.queryByText("Median")).toBeNull();

        // Touch tap again, then Escape dismisses.
        fireEvent.pointerDown(overlay, { clientX: 80, clientY: 100, pointerType: "touch" });
        expect(screen.getByText("Median")).toBeTruthy();
        fireEvent.keyDown(document, { key: "Escape" });
        expect(screen.queryByText("Median")).toBeNull();

        // Touch tap again, then scroll dismisses.
        fireEvent.pointerDown(overlay, { clientX: 80, clientY: 100, pointerType: "touch" });
        expect(screen.getByText("Median")).toBeTruthy();
        fireEvent.scroll(container);
        expect(screen.queryByText("Median")).toBeNull();

        // Touch tap opens; repeat tap on the same band toggles it off.
        fireEvent.pointerDown(overlay, { clientX: 80, clientY: 100, pointerType: "touch" });
        expect(screen.getByText("Median")).toBeTruthy();
        fireEvent.pointerDown(overlay, { clientX: 80, clientY: 100, pointerType: "touch" });
        expect(screen.queryByText("Median")).toBeNull();
    });
});

// ── horizontal bars (#249): band y + linear x ────────────────────────────────

describe("Chart renderer — horizontal bars (#249)", () => {
    // Frame geometry: the left margin holds "Alpha" (five 7px glyphs and the
    // label's room, 15: 50) and the right half of the measure's last label,
    // "20", past the plot's end (9), so innerW = 400−50−9 = 341, innerH =
    // 240−8−24 = 208. Measure domain [0, 20] (niced) → x(10) = 170.5, x(20) = 341.

    test("bars grow along x from the plot's left edge; the y band carries the category", () => {
        const node = hframe([
            barNode([series("Tonnes", "teal.solid", [pt("Alpha", 10), pt("Beta", 20)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);

        const bars = [...container.querySelectorAll("rect.visx-bar")];
        expect(bars.length).toBe(2);
        // Anchored at the measure origin (plot left)…
        for (const b of bars) expect(Number(b.getAttribute("x"))).toBe(0);
        // …lengths track the values along x (20 is twice 10, out to the domain edge)…
        const widths = bars.map(b => Number(b.getAttribute("width"))).sort((a, b) => a - b);
        expect(widths[1]).toBeCloseTo(2 * widths[0]!, 3);
        expect(widths[1]).toBeCloseTo(341, 3);
        // …and each is the chart rules' 12px thick, whatever room its band has, at distinct band rows.
        const heights = bars.map(b => Number(b.getAttribute("height")));
        expect(heights).toEqual([12, 12]);
        const ys = bars.map(b => Number(b.getAttribute("y")));
        expect(Math.abs(ys[0]! - ys[1]!)).toBeGreaterThan(1);
        // The categories label the LEFT axis. (getAllByText: visx keeps a
        // hidden text-measurement singleton that duplicates the last label.)
        expect(screen.getAllByText("Alpha").length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText("Beta").length).toBeGreaterThanOrEqual(1);
    });

    test("stacked segments accumulate along x within one y band", () => {
        const node = hframe([
            barNode([
                series("Day", "teal.solid", [pt("Alpha", 10)]),
                series("Night", "purple.solid", [pt("Alpha", 30)]),
            ], { stackId: "s" }),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ], { legend: true });
        const { container } = ui(<EastVisxChart value={node as never} />);

        const bars = [...container.querySelectorAll("rect.visx-bar")];
        expect(bars.length).toBe(2);
        const byX = bars.map(b => ({ x: Number(b.getAttribute("x")), w: Number(b.getAttribute("width")), y: Number(b.getAttribute("y")) }))
            .sort((a, b) => a.x - b.x);
        // Second segment starts where the first ends; together they span the total.
        expect(byX[0]!.x).toBeCloseTo(0, 3);
        expect(byX[1]!.x).toBeCloseTo(byX[0]!.w, 3);
        expect(byX[0]!.w + byX[1]!.w).toBeCloseTo(341, 3);
        // Same band row for both segments.
        expect(byX[0]!.y).toBeCloseTo(byX[1]!.y, 3);
        // The colour-matched legend rows render as normal.
        expect(screen.getByText("Day")).toBeTruthy();
        expect(screen.getByText("Night")).toBeTruthy();
    });

    test("the hover tooltip matches on the y band (mouse y picks the category)", () => {
        const node = hframe([
            barNode([series("Tonnes", "teal.solid", [pt("Alpha", 10), pt("Beta", 20)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ], { tooltip: true });
        const { container } = ui(<EastVisxChart value={node as never} />);

        // Hover low in the plot — inside Beta's band row (centre ≈ 151 of 208).
        const overlay = container.querySelector('rect[fill="transparent"]');
        expect(overlay).not.toBeNull();
        fireEvent.pointerMove(overlay!, { clientX: 100, clientY: 151, pointerType: "mouse" });

        // The tooltip (a body-level portal) surfaces the series row keyed by
        // the mouse's Y band: header "Beta" with its value, and no "Alpha".
        const keyEl = screen.getByText("Tonnes");
        let portalRoot: HTMLElement | null = keyEl;
        while (portalRoot && portalRoot.parentElement !== document.body) portalRoot = portalRoot.parentElement;
        expect(portalRoot).not.toBeNull();
        expect(portalRoot!.textContent).toContain("Beta");
        expect(portalRoot!.textContent).toContain("20");
        expect(portalRoot!.textContent).not.toContain("Alpha");
    });

    test("grid draws vertical lines at the measure (x) ticks and one row per category band", () => {
        const node = hframe([
            gridNode("gridRows"),
            gridNode("gridColumns"),
            barNode([series("Tonnes", "teal.solid", [pt("Alpha", 10), pt("Beta", 20)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);

        // Columns follow the linear measure — several full-height vertical lines.
        const cols = [...container.querySelectorAll(".visx-columns line")];
        expect(cols.length).toBeGreaterThanOrEqual(4);
        for (const l of cols) expect(Number(l.getAttribute("x1"))).toBeCloseTo(Number(l.getAttribute("x2")), 3);
        // Rows follow the band — exactly one centred line per category.
        const rows = [...container.querySelectorAll(".visx-rows line")];
        expect(rows.length).toBe(2);
        for (const l of rows) expect(Number(l.getAttribute("y1"))).toBeCloseTo(Number(l.getAttribute("y2")), 3);
    });

    test("a measure refLine (axis y) renders as a vertical rule against the swapped frame", () => {
        const node = hframe([
            barNode([series("Tonnes", "teal.solid", [pt("Alpha", 10), pt("Beta", 20)])]),
            ruleNode("y", "15"),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);

        // The only free-standing line (grid off; axis baselines carry
        // .visx-axis-line) is the rule — vertical at x(15) = 255.75, full height.
        const rules = [...container.querySelectorAll("line.visx-line:not(.visx-axis-line)")];
        expect(rules.length).toBe(1);
        const rule = rules[0]!;
        expect(Number(rule.getAttribute("x1"))).toBeCloseTo(255.75, 3);
        expect(Number(rule.getAttribute("x1"))).toBeCloseTo(Number(rule.getAttribute("x2")), 3);
        expect(Math.abs(Number(rule.getAttribute("y2")) - Number(rule.getAttribute("y1")))).toBeCloseTo(208, 3);
    });

    test("the left margin holds the widest category, so a parent that clips never cuts a label", () => {
        const node = hframe([
            barNode([series("Tonnes", "teal.solid", [pt("Alpha", 10), pt("A much longer category", 20)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);

        // Twenty-two mono glyphs at the tick size, the label's offset from the
        // axis, and its inset from the frame's edge.
        expect(container.querySelector("svg > g")!.getAttribute("transform")).toBe("translate(169, 8)");
        // The plot keeps the rest: the longest bar reaches 400−169−9.
        const widths = [...container.querySelectorAll("rect.visx-bar")].map(b => Number(b.getAttribute("width")));
        expect(Math.max(...widths)).toBeCloseTo(222, 3);
    });
});

describe("Chart renderer — a rule lands on its coordinate: x keys are spelled as East prints them", () => {
    /** A `rule` exactly as the Chart factory builds it — `Chart.refLine`'s
     *  node, evaluated, so its `at` is the factory's own spelling. */
    const factoryRule = (x: number | Date): unknown =>
        East.compile(East.function([], Chart.Spec.Types.Spec, () => Chart.refLine({ x }).node), [])();

    /** A bar point at a typed x coordinate. */
    const at = (x: Point["x"], value: number): Point => ({ x, value, size: none, color: none });

    /** A frame over an x scale of the given kind. */
    const xFrame = (xScale: "band" | "time", children: unknown[]) =>
        variant("frame", {
            height: 240,
            width: some(400),
            margin: some({ top: 8, right: 8, bottom: 24, left: 40 }),
            xScale: variant(xScale, null),
            yScale: variant("linear", null),
            yScale2: none,
            tooltip: none,
            legend: none,
            slice: none,
            children,
        });

    /** The free-standing rule's x, and each bar's centre x. */
    const geometry = (container: HTMLElement) => {
        const rules = [...container.querySelectorAll("line.visx-line:not(.visx-axis-line)")];
        expect(rules.length).toBe(1);
        const centres = [...container.querySelectorAll("rect.visx-bar")]
            .map(b => Number(b.getAttribute("x")) + Number(b.getAttribute("width")) / 2)
            .sort((a, b) => a - b);
        return { ruleX: Number(rules[0]!.getAttribute("x1")), centres };
    };

    test("a refLine at a number on a band of numbers sits on that band", () => {
        const node = xFrame("band", [
            barNode([series("Qty", "teal.solid", [at(variant("number", 10), 1), at(variant("number", 42), 2)])]),
            factoryRule(42),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);
        const { ruleX, centres } = geometry(container);
        expect(ruleX).toBeCloseTo(centres[1]!, 3);
    });

    describe("in a timezone west of UTC", () => {
        beforeEach(() => { vi.stubEnv("TZ", "America/Los_Angeles"); });
        afterEach(() => { vi.unstubAllEnvs(); });

        test("the process really is in Los Angeles (JavaScript reads a Z-less instant as local time)", () => {
            expect(new Date("2026-01-02T00:00:00.000").getUTCHours()).toBe(8);
        });

        test("a refLine at an instant on a time axis sits at that UTC instant", () => {
            const jan1 = new Date(Date.UTC(2026, 0, 1));
            const jan3 = new Date(Date.UTC(2026, 0, 3));
            const node = xFrame("time", [
                barNode([series("Qty", "teal.solid", [at(variant("time", jan1), 1), at(variant("time", jan3), 2)])]),
                factoryRule(new Date(Date.UTC(2026, 0, 2))),
                axisNode("axisBottom"),
                axisNode("axisLeft"),
            ]);
            const { container } = ui(<EastVisxChart value={node as never} />);
            const { ruleX, centres } = geometry(container);
            // 2 January is midway between the two bars — read as local time it
            // would sit eight hours later.
            expect(ruleX).toBeCloseTo((centres[0]! + centres[1]!) / 2, 3);
        });
    });
});

describe("Chart renderer — series clipped to the plot rect (#152)", () => {
    test("only the series is wrapped in a clipPath-bound group; the axes are not clipped", () => {
        const node = frame([
            lineNode([series("A", "teal.solid", [pt("Jan", 10), pt("Feb", 20)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);

        // A clipPath is defined for the plot rect, and exactly one group is bound to
        // it — the series. The two axes (and any grid/reference marks) live OUTSIDE
        // the clip, in the margin, so they are never sheared.
        const clip = container.querySelector("clipPath");
        expect(clip).not.toBeNull();
        expect(clip!.id).toBeTruthy();

        const clipped = container.querySelectorAll(`g[clip-path="url(#${clip!.id})"]`);
        expect(clipped.length).toBe(1);
        expect(clipped[0]!.querySelector("path")).not.toBeNull(); // the line path is inside
    });

    test("the clip is EXACTLY the plot rect — an edge marker is halved at the gutter, not bled past it", () => {
        const node = frame([
            lineNode([series("A", "teal.solid", [pt("Jan", 10), pt("Feb", 20)])]),
            axisNode("axisBottom"),
            axisNode("axisLeft"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);

        const rect = container.querySelector("clipPath rect")!;
        expect(rect).not.toBeNull();
        // The rect is the plot rect, NOT padded outward: a point sitting on the
        // domain edge is cleanly clipped at the boundary so a gutter-aligned
        // chart stays aligned to [left, W−right]. innerW = 400 − 40 − 8.
        expect(Number(rect.getAttribute("x"))).toBe(0);
        expect(Number(rect.getAttribute("y"))).toBe(0);
        expect(Number(rect.getAttribute("width"))).toBe(352);
    });
});

describe("Chart renderer — a click tells the host the mark it falls on (#1671, CHT-8)", () => {
    // The frame: innerW 352, innerH 208. Jan's band runs 32–160: its two
    // columns, 18 wide, sit side by side about its centre, 96 — s0's 76.5–94.5,
    // s1's 96–114; Feb's about 256. The measure domain is [0, 20]: y(10) = 104.
    const sameX = equalFor(Chart.Spec.Types.XCoord);
    const twoBars = () => barNode([
        series("s0", "series.1", [pt("Jan", 10), pt("Feb", 15)]),
        series("s1", "series.2", [pt("Jan", 20), pt("Feb", 5)]),
    ]);

    test("a grouped bar: its series and its x, the plot taking clicks with the tooltip off", () => {
        const onMark = vi.fn();
        const { container } = ui(<EastVisxChart value={frame([twoBars(), axisNode("axisBottom"), axisNode("axisLeft")]) as never} onMark={onMark} />);
        const overlay = container.querySelector('rect[fill="transparent"]');
        expect(overlay).not.toBeNull();
        fireEvent.click(overlay!, { clientX: 85, clientY: 180 });
        fireEvent.click(overlay!, { clientX: 105, clientY: 180 });
        // Above s0's column at Feb (236.5–254.5, its top at 52): Feb, every series.
        fireEvent.click(overlay!, { clientX: 245, clientY: 20 });
        const marks = onMark.mock.calls.map(([mark]) => mark as ChartMark);
        expect(marks.map((m) => m.series)).toEqual(["s0", "s1", undefined]);
        expect(sameX(marks[0]!.x!, variant("category", "Jan"))).toBe(true);
        expect(sameX(marks[2]!.x!, variant("category", "Feb"))).toBe(true);
        expect(marks.every((m) => !m.other)).toBe(true);
    });

    test("a legend row: its series, and no x", () => {
        const onMark = vi.fn();
        ui(<EastVisxChart value={frame([twoBars(), axisNode("axisBottom"), axisNode("axisLeft")], { legend: true }) as never} onMark={onMark} />);
        fireEvent.click(screen.getByText("s1").closest("button")!);
        expect(onMark).toHaveBeenCalledWith({ series: "s1", x: undefined, other: false });
    });

    test("without a host to tell, a chart takes no clicks: its legend rows are no buttons", () => {
        const { container } = ui(<EastVisxChart value={frame([twoBars(), axisNode("axisBottom"), axisNode("axisLeft")], { legend: true }) as never} />);
        expect(container.querySelectorAll("button")).toHaveLength(0);
        expect(container.querySelectorAll('rect[fill="transparent"]')).toHaveLength(0);
    });

    // A series with no points beside one with points (#1959).
    const oneEmpty = () => barNode([
        series("drawn", "series.1", [pt("Jan", 10), pt("Feb", 15)]),
        series("empty", "series.2", []),
    ]);
    const entry = (container: HTMLElement, key: string) => container.querySelector<HTMLElement>(`[data-chart-legend-entry="${key}"]`)!;
    /** The token a swatch's background is: `series-1`, `fg-faint` — the muted mark. */
    const swatchTone = (row: HTMLElement) => /--chakra-colors-([\w-]+)/.exec(getComputedStyle(row.querySelector("span")!).background)?.[1];

    test("given what a row with no points says, such a row says it on hover, is no button, takes no click and its swatch is the muted mark (#1959)", () => {
        const onMark = vi.fn();
        const { container } = ui(<EastVisxChart value={frame([oneEmpty(), axisNode("axisBottom"), axisNode("axisLeft")], { legend: true }) as never} onMark={onMark} noValues="No values" />);
        const empty = entry(container, "empty");
        expect([empty.hasAttribute("data-no-values"), empty.getAttribute("title"), empty.tagName, swatchTone(empty)]).toEqual([true, "No values", "DIV", "fg-faint"]);
        fireEvent.click(empty);
        expect(onMark).not.toHaveBeenCalled();
        const drawn = entry(container, "drawn");
        expect([drawn.hasAttribute("data-no-values"), drawn.tagName, swatchTone(drawn)]).toEqual([false, "BUTTON", "series-1"]);
        fireEvent.click(drawn);
        expect(onMark).toHaveBeenCalledWith({ series: "drawn", x: undefined, other: false });
    });

    test("without what such a row says, a row with no points is as any other: a button that tells its series (#1959)", () => {
        const onMark = vi.fn();
        const { container } = ui(<EastVisxChart value={frame([oneEmpty(), axisNode("axisBottom"), axisNode("axisLeft")], { legend: true }) as never} onMark={onMark} />);
        const empty = entry(container, "empty");
        expect([empty.hasAttribute("data-no-values"), empty.tagName]).toEqual([false, "BUTTON"]);
        fireEvent.click(empty);
        expect(onMark).toHaveBeenCalledWith({ series: "empty", x: undefined, other: false });
    });

    test("one key and colour over a series with no points and one with points is one row, which has points (#1959)", () => {
        const node = frame([
            barNode([series("same", "series.1", [])]),
            lineNode([series("same", "series.1", [pt("Jan", 10), pt("Feb", 15)])]),
            axisNode("axisBottom"), axisNode("axisLeft"),
        ], { legend: true });
        const { container } = ui(<EastVisxChart value={node as never} onMark={vi.fn()} noValues="No values" />);
        const rows = [...container.querySelectorAll("[data-chart-legend-entry]")];
        expect(rows.map((row) => [row.getAttribute("data-chart-legend-entry"), row.hasAttribute("data-no-values")])).toEqual([["same", false]]);
    });
});

describe("Chart renderer — axis tickStyle / titleStyle (#315)", () => {
    test("tickStyle overrides land on the tick labels; titleStyle on the caption; unstyled axes keep the 11px chrome", () => {
        const node = frame([
            lineNode([series("A", "teal.solid", [pt("Jan", 10), pt("Feb", 20)])]),
            axisNode("axisBottom", { tickStyle: textStyle({ fontSize: "13px", fontWeight: "semibold", letterSpacing: "0.08em" }) }),
            axisNode("axisLeft", { label: "kL", titleStyle: textStyle({ fontSize: "14px" }) }),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);

        const texts = Array.from(container.querySelectorAll("text"));
        // Bottom tick labels ("Jan" / "Feb") carry the override.
        const jan = texts.find((t) => t.textContent === "Jan")!;
        expect(jan).toBeTruthy();
        expect(jan.style.fontSize).toBe("13px");
        expect(jan.style.fontWeight).toBe("600");
        expect(jan.style.letterSpacing).toBe("0.08em");
        // The y caption carries its own fontSize override; the weight keeps the
        // #327 title default — a real medium (500), not the faux-bold 600 that
        // read faint on the mono chrome.
        const caption = texts.find((t) => t.textContent === "kL")!;
        expect(caption).toBeTruthy();
        expect(caption.style.fontSize).toBe("14px");
        expect(caption.style.fontWeight).toBe("500");
        // The unstyled left tick labels keep the legibility-floor chrome (11px),
        // at the chart rules' weight for an axis label, 500.
        const leftTick = texts.find((t) => t.textContent !== "Jan" && t.textContent !== "Feb" && t.textContent !== "kL")!;
        expect(leftTick).toBeTruthy();
        expect(leftTick.style.fontSize).toBe("11px");
        expect(leftTick.style.fontWeight).toBe("500");
    });
});

describe("Chart renderer — the chart rules (guidelines/charts.md; #1671)", () => {
    /** A frame given no margin, as a renderer meets one a host built by hand: the chart rules' margins. */
    const ruled = (children: unknown[], opts: { legend?: "top" | "bottom"; width?: number } = {}) =>
        variant("frame", {
            height: 240,
            width: some(opts.width ?? 400),
            margin: none,
            xScale: variant("band", null),
            yScale: variant("linear", null),
            yScale2: none,
            tooltip: none,
            legend: opts.legend !== undefined ? some({ orientation: none, position: opts.legend === "bottom" ? some(variant("bottom", null)) : none }) : none,
            slice: none,
            children,
        });
    /** Where the plot starts in its svg, and its size. */
    const plotOf = (container: HTMLElement) => {
        const [left, top] = /translate\(([-\d.]+),\s*([-\d.]+)\)/.exec(container.querySelector("svg > g")!.getAttribute("transform")!)!.slice(1).map(Number);
        const rect = container.querySelector("clipPath rect")!;
        return { left, top, width: Number(rect.getAttribute("width")), height: Number(rect.getAttribute("height")) };
    };

    test("a frame's margins are the chart rules': 24 above, 28 below, 24 after and 44 before", () => {
        const { container } = ui(<EastVisxChart value={ruled([barNode([series("Qty", "series.1", [pt("Jan", 10), pt("Feb", 20)])]), axisNode("axisBottom"), axisNode("axisLeft")]) as never} />);
        // 400 − 44 − 24 across, 240 − 24 − 28 down.
        expect(plotOf(container)).toEqual({ left: 44, top: 24, width: 332, height: 188 });
    });

    test("the margin before the plot grows to hold its widest value label, so a parent that clips never cuts one", () => {
        // A domain to 2,000,000: its widest label, "2,000,000", is nine mono glyphs at 11px (7px each: 63) and the label's room (15).
        const { container } = ui(<EastVisxChart value={ruled([barNode([series("Qty", "series.1", [pt("Jan", 1_000_000), pt("Feb", 2_000_000)])]), axisNode("axisBottom"), axisNode("axisLeft")]) as never} />);
        const labels = [...container.querySelectorAll(".visx-axis-left .visx-axis-tick text")].map((t) => t.textContent);
        expect(labels).toContain("2,000,000");
        expect(plotOf(container).left).toBe(78);
        expect(plotOf(container).width).toBe(400 - 78 - 24);
    });

    test("labels under the plot never overlap: as many as fit keep theirs, the first and the last among them", () => {
        const months = ["January 2026", "February 2026", "March 2026", "April 2026", "May 2026", "June 2026", "July 2026", "August 2026", "September 2026"];
        const node = ruled([barNode([series("Qty", "series.1", months.map((month, i) => pt(month, i + 1)))]), axisNode("axisBottom"), axisNode("axisLeft")]);
        const { container } = ui(<EastVisxChart value={node as never} />);
        const labels = [...container.querySelectorAll(".visx-axis-bottom .visx-axis-tick text")].map((t) => t.textContent);
        // Nine bands share 332px, 36.1 apart, and the last label, which would cross the chart's edge, is drawn up to its
        // tick: the most that clear one another by 8, evenly spread, are the first, the middle and the last.
        expect(labels).toEqual(["January 2026", "May 2026", "September 2026"]);
        expect([...container.querySelectorAll(".visx-axis-bottom .visx-axis-tick text")].map((t) => t.getAttribute("text-anchor"))).toEqual(["middle", "middle", "end"]);
        // Wide enough for every one, each keeps its label.
        const wide = ui(<EastVisxChart value={ruled([barNode([series("Qty", "series.1", months.map((month, i) => pt(month, i + 1)))]), axisNode("axisBottom"), axisNode("axisLeft")], { width: 1000 }) as never} />);
        expect(wide.container.querySelectorAll(".visx-axis-bottom .visx-axis-tick text").length).toBe(months.length);
    });

    test("a column is at most 18px wide, and square; side by side they sit about their x's centre", () => {
        const node = ruled([barNode([series("a", "series.1", [pt("Jan", 10)]), series("b", "series.2", [pt("Jan", 20)])]), axisNode("axisBottom"), axisNode("axisLeft")]);
        const { container } = ui(<EastVisxChart value={node as never} />);
        const bars = [...container.querySelectorAll("rect.visx-bar")];
        expect(bars.map((b) => Number(b.getAttribute("width")))).toEqual([18, 18]);
        expect(bars.map((b) => b.getAttribute("rx"))).toEqual([null, null]);
        // The one band's centre is the plot's, 166: the two columns and the hairline between them, about it.
        const xs = bars.map((b) => Number(b.getAttribute("x")));
        expect(xs).toEqual([166 - 19.5, 166]);
    });

    test("the legend sits over the plot — before it in the chart — and under it only when its position says bottom", () => {
        const lines = () => [lineNode([series("Actual", "series.1", [pt("Jan", 10), pt("Feb", 20)]), series("Plan", "series.2", [pt("Jan", 12), pt("Feb", 18)])]), axisNode("axisBottom"), axisNode("axisLeft")];
        const over = ui(<EastVisxChart value={ruled(lines(), { legend: "top" }) as never} />).container;
        const legend = over.querySelector("[data-chart-legend]")!;
        expect([...legend.querySelectorAll("[data-chart-legend-entry]")].map((e) => e.getAttribute("data-chart-legend-entry"))).toEqual(["Actual", "Plan"]);
        expect(legend.compareDocumentPosition(over.querySelector("svg")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(legend.hasAttribute("data-below")).toBe(false);
        // The plot gives the legend its 25px: 240 − 25 for the svg.
        expect(over.querySelector("svg")!.getAttribute("height")).toBe("215");
        const under = ui(<EastVisxChart value={ruled(lines(), { legend: "bottom" }) as never} />).container;
        const below = under.querySelector("[data-chart-legend]")!;
        expect(below.hasAttribute("data-below")).toBe(true);
        expect(below.compareDocumentPosition(under.querySelector("svg")!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    });
});

describe("Chart renderer — what a tile asks of it: a host's numbers, lines on labelled ticks, labels on rules and bar ends (#1671)", () => {
    /** An axis with its own tick values, domain and format. */
    const axis = (tag: "axisBottom" | "axisLeft", opts: { ticks?: number[]; domain?: [number, number]; span?: [Date, Date]; format?: unknown } = {}) =>
        variant(tag, {
            label: none, numTicks: none,
            tickValues: opts.ticks !== undefined ? some(variant("number", opts.ticks)) : none,
            hideTicks: none, hideLine: none,
            domain: opts.domain !== undefined ? some(variant("number", { min: opts.domain[0], max: opts.domain[1] }))
                : opts.span !== undefined ? some(variant("time", { min: opts.span[0], max: opts.span[1] })) : none,
            tickFormat: opts.format !== undefined ? some(opts.format) : none,
            tickStyle: none, titleStyle: none, titleGap: none,
        });
    const leftLabels = (container: HTMLElement) => [...container.querySelectorAll(".visx-axis-left .visx-axis-tick text")].map((t) => t.textContent);

    // The vertical frame: innerH = 240 − 8 − 24 = 208, so over [0, 500] y(250) = 104.
    test("the grid's rows are drawn at the left axis's own tick values: a line a labelled tick", () => {
        const node = frame([
            gridNode("gridRows"),
            barNode([series("Qty", "series.1", [pt("Jan", 120), pt("Feb", 470)])]),
            axisNode("axisBottom"),
            axis("axisLeft", { ticks: [0, 250, 500], domain: [0, 500] }),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);
        expect([...container.querySelectorAll(".visx-rows line")].map((line) => Number(line.getAttribute("y1")))).toEqual([208, 104, 0]);
        expect(leftLabels(container)).toEqual(["0", "250", "500"]);
    });

    test("a host's printer prints a measure's ticks, given the axis's format and its domain's end; a category is never its", () => {
        const numberText = vi.fn((n: number, format: unknown, of: number) => `${n / 1000}k of ${of / 1000}k${format === undefined ? "" : " fmt"}`);
        const node = frame([
            barNode([series("Qty", "series.1", [pt("Jan", 120_000), pt("Feb", 470_000)])]),
            axisNode("axisBottom"),
            axis("axisLeft", { ticks: [0, 250_000, 500_000], domain: [0, 500_000] }),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} numberText={numberText} />);
        expect(leftLabels(container)).toEqual(["0k of 500k", "250k of 500k", "500k of 500k"]);
        expect([...container.querySelectorAll(".visx-axis-bottom .visx-axis-tick text")].map((t) => t.textContent)).toEqual(["Jan", "Feb"]);
        // The margin before the plot holds the labels as the host prints them: twelve 7px glyphs and the label's room.
        expect(container.querySelector("svg > g")!.getAttribute("transform")).toBe(`translate(${12 * 7 + 15}, 8)`);
    });

    test("a rule's label stands inside the plot at its start, over its line, in its colour; a rule with none draws none", () => {
        const labelled = variant("rule", { axis: variant("y", null), at: "250.0", stroke: "fg.muted", dashArray: some("4 3"), label: some("goal 250") });
        const node = frame([
            barNode([series("Qty", "series.1", [pt("Jan", 120), pt("Feb", 470)])]),
            labelled, ruleNode("y", "400.0"),
            axisNode("axisBottom"),
            axis("axisLeft", { ticks: [0, 250, 500], domain: [0, 500] }),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);
        const labels = [...container.querySelectorAll("text[data-chart-rule-label]")] as SVGTextElement[];
        expect(labels.map((l) => l.textContent)).toEqual(["goal 250"]);
        const label = labels[0]!;
        // 4 in from the plot's start, 4 over the line at y(250) = 104.
        expect([Number(label.getAttribute("x")), Number(label.getAttribute("y")), label.getAttribute("text-anchor")]).toEqual([4, 100, "start"]);
        expect([label.style.fontSize, label.style.fontWeight, label.style.fontVariantNumeric]).toEqual(["10px", "600", "tabular-nums"]);
        // In the rule's own colour: the line's stroke.
        const line = [...container.querySelectorAll("line.visx-line")].find((l) => l.getAttribute("stroke-dasharray") === "4 3")!;
        expect(label.style.fill).toBe(line.getAttribute("stroke"));
    });

    test("in a horizontal frame a text at a bar's end stands 6 after the bar at its band's middle, and the margin after the plot holds it", () => {
        const end = (x: string, value: number, text: string) => variant("text", { point: pt(x, value), text, anchor: none, fill: none, fontSize: some(10), fontWeight: none });
        const node = hframe([
            barNode([series("Qty", "series.1", [pt("Alpha", 10), pt("Beta", 20)])]),
            end("Alpha", 10, "10k"), end("Beta", 20, "1210k"),
            axisNode("axisLeft"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);
        const bars = [...container.querySelectorAll("rect.visx-bar")];
        const texts = [...container.querySelectorAll("svg > g > text")] as SVGTextElement[];
        expect(texts.map((t) => t.textContent)).toEqual(["10k", "1210k"]);
        for (const [i, text] of texts.entries()) {
            const bar = bars[i]!;
            // After the bar's end, clear of it by 6; at the middle of the bar's 12px.
            expect(Number(text.getAttribute("x"))).toBeCloseTo(Number(bar.getAttribute("x")) + Number(bar.getAttribute("width")) + 6, 6);
            expect(Number(text.getAttribute("y"))).toBeCloseTo(Number(bar.getAttribute("y")) + 6, 6);
            expect([text.getAttribute("text-anchor"), text.getAttribute("dominant-baseline"), text.style.fontVariantNumeric]).toEqual(["start", "central", "tabular-nums"]);
        }
        // The plot ends where the widest label still fits after it: five 6px glyphs (a 10px face), 6 clear and 2 spare, of
        // the 400 less the 50 before the plot.
        expect(Number(container.querySelector("clipPath rect")!.getAttribute("width"))).toBe(400 - 50 - (5 * 6 + 6 + 2));
    });

    test("on a time axis that runs edge to edge, the first date is drawn from its tick on and the last up to its tick", () => {
        const at = (month: number) => new Date(Date.UTC(2026, month, 1));
        const points = [0, 1, 2].map((month, i) => ({ x: variant("time", at(month)), value: 10 * (i + 1), size: none, color: none }));
        const node = variant("frame", {
            height: 240, width: some(400), margin: none,
            xScale: variant("time", null), yScale: variant("linear", null), yScale2: none,
            tooltip: none, legend: none, slice: none,
            children: [
                lineNode([{ key: "Sales", color: "series.1", points }]),
                axis("axisBottom", { span: [at(0), at(2)], format: variant("date", "MMM DD") }),
                axisNode("axisLeft"),
            ],
        });
        const { container } = ui(<EastVisxChart value={node as never} />);
        const ticks = [...container.querySelectorAll(".visx-axis-bottom .visx-axis-tick text")];
        expect(ticks.map((t) => [t.textContent, t.getAttribute("text-anchor")])).toEqual([["Jan 01", "start"], ["Feb 01", "middle"], ["Mar 01", "end"]]);
        // The line runs the plot's whole width: from its start to its end.
        const d = container.querySelector("path.visx-linepath")!.getAttribute("d")!;
        const xs = [...d.matchAll(/[ML]?(-?[\d.]+),(-?[\d.]+)/g)].map((m) => Number(m[1]));
        expect([Math.min(...xs), Math.max(...xs)]).toEqual([0, 400 - 44 - 24]);
    });
});

describe("Chart renderer — a band reads against its own axis, and keeps out of the legend when asked (#1873)", () => {
    /** A band point `{ x, low, high }` at a category. */
    const bpt = (x: string, low: number, high: number) => ({ x: variant("category", x), low, high });
    /** A `bandArea` node, bound to an axis and opted out of the legend as asked. */
    const bandNode = (key: string, points: ReturnType<typeof bpt>[], opts: { axis?: "left" | "right"; legend?: boolean } = {}) =>
        variant("bandArea", {
            data: [{ key, color: "series.2", points }],
            curve: some(variant("linear", null)),
            fillOpacity: none,
            axis: opts.axis !== undefined ? some(variant(opts.axis, null)) : none,
            legend: opts.legend !== undefined ? some(opts.legend) : none,
        });
    /** An axis, its domain pinned when given. */
    const axis = (tag: "axisBottom" | "axisLeft" | "axisRight", domain?: [number, number]) =>
        variant(tag, {
            label: none, numTicks: none, tickValues: none, hideTicks: none, hideLine: none,
            domain: domain !== undefined ? some(variant("number", { min: domain[0], max: domain[1] })) : none,
            tickFormat: none, tickStyle: none, titleStyle: none, titleGap: none,
        });
    /** A band-x frame with a secondary (right) y-scale. */
    const dualFrame = (children: unknown[], opts: { legend?: boolean } = {}) =>
        variant("frame", {
            height: 240, width: some(400), margin: some({ top: 8, right: 8, bottom: 24, left: 40 }),
            xScale: variant("band", null), yScale: variant("linear", null), yScale2: some(variant("linear", null)),
            tooltip: none, legend: opts.legend ? some({ orientation: none, position: none }) : none, slice: none,
            children,
        });
    const labelsOf = (container: HTMLElement, side: "left" | "right") =>
        [...container.querySelectorAll(`.visx-axis-${side} .visx-axis-tick text`)].map((t) => t.textContent);
    /** The plot's inner height, from the box the frame says it drew the plot in. */
    const innerHOf = (container: HTMLElement) => Number(container.querySelector("svg")!.getAttribute("data-chart-plot")!.split(" ")[3]);
    /** Every y coordinate the band's area path passes through. */
    const bandYs = (container: HTMLElement) => {
        const d = container.querySelector("path.visx-area")!.getAttribute("d")!;
        return [...d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => Number(m[2]));
    };

    test("a band bound to the right axis is placed by the right scale, and widens only the right axis", () => {
        const node = dualFrame([
            lineNode([series("Units", "series.1", [pt("Jan", 5), pt("Feb", 10)])]),
            bandNode("Range", [bpt("Jan", 200, 600), bpt("Feb", 400, 1000)], { axis: "right" }),
            axis("axisBottom"),
            axis("axisLeft", [0, 20]),
            axis("axisRight"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);
        // The right axis spans the band: its derived domain is [0, 1000] …
        expect(labelsOf(container, "right")).toContain("1,000");
        // … and the band's edges sit on it — its high 1000 at the plot's top, its lowest low 200 at 80% down — not on
        // the left axis's [0, 20], where 1000 would be fifty plots above the top.
        const innerH = innerHOf(container);
        const ys = bandYs(container);
        expect(Math.min(...ys)).toBeCloseTo(0, 3);
        expect(Math.max(...ys)).toBeCloseTo(innerH * (1 - 200 / 1000), 3);
        expect(labelsOf(container, "left")).not.toContain("1,000");
    });

    test("a chart whose only right-axis layer is a band draws a right axis spanning it; the left axis keeps the line's extent", () => {
        const Row = StructType({ month: StringType, units: FloatType, lo: FloatType, hi: FloatType });
        const value = East.compile(East.function([], UIComponentType, ($) => {
            const rows = $.const([
                { month: "Jan", units: 5, lo: 200, hi: 600 },
                { month: "Feb", units: 10, lo: 400, hi: 1000 },
            ], ArrayType(Row));
            return Chart.Root([
                Chart.Line(rows, { x: (r) => r.month, y: (r) => r.units }, { key: "Units" }),
                Chart.Band(rows, { x: (r) => r.month, low: (r) => r.lo, high: (r) => r.hi }, { key: "Range", axis: "right" }),
            ], { width: 400 });
        }), [])();
        expect(value.type).toBe("VisxChart");
        const { container } = ui(<EastVisxChart value={value.value as never} />);
        expect(container.querySelector(".visx-axis-right")).not.toBeNull();
        expect(labelsOf(container, "right")).toContain("1,000");
        expect(labelsOf(container, "left")).toContain("10");
        expect(labelsOf(container, "left")).not.toContain("1,000");
    });

    test("a band with legend false is absent from the legend; a band without the flag is in it", () => {
        const node = frame([
            lineNode([series("Units", "series.1", [pt("Jan", 5), pt("Feb", 10)])]),
            bandNode("Hidden", [bpt("Jan", 2, 6), bpt("Feb", 4, 8)], { legend: false }),
            bandNode("Shown", [bpt("Jan", 3, 7), bpt("Feb", 5, 9)]),
            axis("axisBottom"),
            axis("axisLeft"),
        ], { legend: true });
        const { container } = ui(<EastVisxChart value={node as never} />);
        const entries = [...container.querySelectorAll("[data-chart-legend-entry]")].map((e) => e.getAttribute("data-chart-legend-entry"));
        expect(entries).toEqual(["Units", "Shown"]);
        // Both bands still draw.
        expect(container.querySelectorAll("path.visx-area").length).toBe(2);
    });
});

describe("Chart renderer — negative unstacked bars & duplicate series keys", () => {
    const plotBox = (container: HTMLElement) => {
        const [, , w, h] = container.querySelector("svg")!.getAttribute("data-chart-plot")!.split(" ").map(Number);
        return { innerW: w!, innerH: h! };
    };
    const barRects = (container: HTMLElement) => [...container.querySelectorAll("rect.visx-bar")].map((b) => ({
        x: Number(b.getAttribute("x")),
        y: Number(b.getAttribute("y")),
        width: Number(b.getAttribute("width")),
        height: Number(b.getAttribute("height")),
    }));
    const axis = (side: "axisBottom" | "axisLeft", domain?: [number, number]) =>
        variant(side, {
            label: none, numTicks: none, tickValues: none, hideTicks: none, hideLine: none,
            domain: domain === undefined ? none : some(variant("number", { min: domain[0], max: domain[1] })),
            tickFormat: none, tickStyle: none, titleStyle: none, titleGap: none,
        });

    test("unstacked vertical bars anchor positive and negative values to the zero baseline", () => {
        const node = frame([
            barNode([series("Delta", "series.1", [pt("A", 50), pt("B", -50)])]),
            axis("axisBottom"),
            axis("axisLeft", [-50, 50]),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);
        const { innerH } = plotBox(container);
        const zeroY = innerH / 2;
        const [pos, neg] = barRects(container);
        // Positive bar runs from top (0) down to zeroY; negative bar runs from zeroY down to innerH.
        expect(pos!.y).toBeCloseTo(0, 3);
        expect(pos!.height).toBeCloseTo(zeroY, 3);
        expect(neg!.y).toBeCloseTo(zeroY, 3);
        expect(neg!.height).toBeCloseTo(zeroY, 3);
    });

    test("all-negative unstacked vertical bars include zero in their auto-derived domain so every bar draws downward from zero", () => {
        const node = frame([
            barNode([series("Loss", "series.1", [pt("A", -40), pt("B", -10)])]),
            axis("axisBottom"),
            axis("axisLeft"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);
        const [a, b] = barRects(container);
        // Both bars hang down from y = 0, with -40 four times taller than -10.
        expect(a!.y).toBeCloseTo(0, 3);
        expect(b!.y).toBeCloseTo(0, 3);
        expect(a!.height).toBeCloseTo(b!.height * 4, 2);
        expect(b!.height).toBeGreaterThan(0);
    });

    test("unstacked horizontal bars anchor positive and negative values to the zero baseline", () => {
        const node = hframe([
            barNode([series("Delta", "series.1", [pt("A", 50), pt("B", -50)])]),
            axis("axisBottom", [-50, 50]),
            axis("axisLeft"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);
        const { innerW } = plotBox(container);
        const zeroX = innerW / 2;
        const [pos, neg] = barRects(container);
        // Positive bar runs right from zeroX to innerW; negative bar runs left from zeroX to 0.
        expect(pos!.x).toBeCloseTo(zeroX, 3);
        expect(pos!.width).toBeCloseTo(zeroX, 3);
        expect(neg!.x).toBeCloseTo(0, 3);
        expect(neg!.width).toBeCloseTo(zeroX, 3);
    });

    test("primitive BarsMark anchors negative values to zero on both vertical and horizontal frames", () => {
        const rawBars = variant("bars", { points: [pt("A", 50), pt("B", -50)], fill: "series.1", fillOpacity: none });
        const vNode = frame([rawBars, axis("axisBottom"), axis("axisLeft", [-50, 50])]);
        const v = ui(<EastVisxChart value={vNode as never} />);
        const vZero = plotBox(v.container).innerH / 2;
        const [vPos, vNeg] = barRects(v.container);
        expect(vPos!.y).toBeCloseTo(0, 3);
        expect(vPos!.height).toBeCloseTo(vZero, 3);
        expect(vNeg!.y).toBeCloseTo(vZero, 3);
        expect(vNeg!.height).toBeCloseTo(vZero, 3);

        const hNode = hframe([rawBars, axis("axisBottom", [-50, 50]), axis("axisLeft")]);
        const h = ui(<EastVisxChart value={hNode as never} />);
        const hZero = plotBox(h.container).innerW / 2;
        const [hPos, hNeg] = barRects(h.container);
        expect(hPos!.x).toBeCloseTo(hZero, 3);
        expect(hPos!.width).toBeCloseTo(hZero, 3);
        expect(hNeg!.x).toBeCloseTo(0, 3);
        expect(hNeg!.width).toBeCloseTo(hZero, 3);
    });

    test("two series sharing a label with distinct colours render without React key warnings and keep both legend entries; identical (key, colour) across layers still deduplicates", () => {
        const errors: string[] = [];
        const spy = vi.spyOn(console, "error").mockImplementation((...args) => { errors.push(args.map(String).join(" ")); });
        try {
            const node = frame([
                barNode([
                    series("Revenue", "series.1", [pt("Jan", 10), pt("Feb", 20)]),
                    series("Revenue", "series.2", [pt("Jan", 15), pt("Feb", 25)]),
                ]),
                lineNode([
                    series("Revenue", "series.1", [pt("Jan", 10), pt("Feb", 20)]),
                ]),
                axis("axisBottom"),
                axis("axisLeft"),
            ], { legend: true });
            const { container } = ui(<EastVisxChart value={node as never} />);
            expect(errors.filter((msg) => msg.includes("same key"))).toEqual([]);
            expect(barRects(container)).toHaveLength(4);
            const entries = [...container.querySelectorAll("[data-chart-legend-entry]")].map((e) => e.getAttribute("data-chart-legend-entry"));
            // series.1 (deduplicated across bar + line) and series.2 (distinct colour) both appear.
            expect(entries).toEqual(["Revenue", "Revenue"]);
        } finally {
            spy.mockRestore();
        }
    });

    test("all-negative small values widen the left axis margin to fit their formatted tick labels", () => {
        const node = variant("frame", {
            height: 240, width: some(400), margin: none,
            xScale: variant("band", null), yScale: variant("linear", null), yScale2: none,
            tooltip: none, legend: none, slice: none,
            children: [
                barNode([series("Delta", "series.1", [pt("A", -0.0005), pt("B", -0.0001)])]),
                axis("axisBottom"),
                axis("axisLeft"),
            ],
        });
        const { container } = ui(<EastVisxChart value={node as never} />);
        const [left] = container.querySelector("svg")!.getAttribute("data-chart-plot")!.split(" ").map(Number);
        // "-0.0005" is 7 glyphs wide at 11px mono (~49px) + 15px label room = 64px (> default 44px floor).
        expect(left).toBeGreaterThan(55);
    });

    test("explicit off-zero domains clamp out-of-domain bars to zero size instead of drawing outside the plot", () => {
        const nodePos = frame([
            barNode([series("High", "series.1", [pt("Out", 50), pt("In", 150)])]),
            axis("axisBottom"),
            axis("axisLeft", [100, 200]),
        ]);
        const pos = ui(<EastVisxChart value={nodePos as never} />);
        const { innerH } = plotBox(pos.container);
        const [outBar, inBar] = barRects(pos.container);
        expect(outBar!.height).toBe(0);
        expect(inBar!.y).toBeCloseTo(innerH / 2, 3);
        expect(inBar!.height).toBeCloseTo(innerH / 2, 3);

        const nodeNeg = frame([
            barNode([series("Low", "series.1", [pt("Out", -50), pt("In", -150)])]),
            axis("axisBottom"),
            axis("axisLeft", [-200, -100]),
        ]);
        const neg = ui(<EastVisxChart value={nodeNeg as never} />);
        const negH = plotBox(neg.container).innerH;
        const [negOut, negIn] = barRects(neg.container);
        expect(negOut!.height).toBe(0);
        expect(negIn!.y).toBeCloseTo(0, 3);
        expect(negIn!.height).toBeCloseTo(negH / 2, 3);
    });

    test("mixed-sign stacked bars diverge above and below zero without overlapping, including 100% expand stacks", () => {
        const stacked = (expand: boolean) => variant("series", {
            data: [series("Pos", "series.1", [pt("A", 60)]), series("Neg", "series.2", [pt("A", -40)])],
            mark: variant("bar", null), curve: none,
            stackId: some("s"), stackOffset: expand ? some(variant("expand", null)) : none,
            axis: none, strokeWidth: none, dashArray: none, dots: none, fillOpacity: none, radius: none, opacity: none, legend: none, tooltip: none,
        });
        const regular = ui(<EastVisxChart value={frame([stacked(false), axis("axisBottom"), axis("axisLeft")]) as never} />);
        const [posR, negR] = barRects(regular.container);
        // Positive bar sits strictly above negative bar (touching at zero, never overlapping).
        expect(posR!.height).toBeGreaterThan(0);
        expect(negR!.height).toBeGreaterThan(0);
        expect(posR!.y + posR!.height).toBeCloseTo(negR!.y, 3);

        const expanded = ui(<EastVisxChart value={frame([stacked(true), axis("axisBottom"), axis("axisLeft")]) as never} />);
        const { innerH } = plotBox(expanded.container);
        const [posE, negE] = barRects(expanded.container);
        // Domain [-1, 1] puts zero at innerH / 2; +0.6 spans 30% of innerH above zero, -0.4 spans 20% below zero.
        expect(posE!.y + posE!.height).toBeCloseTo(innerH / 2, 2);
        expect(negE!.y).toBeCloseTo(innerH / 2, 2);
        expect(posE!.height).toBeCloseTo(innerH * 0.3, 2);
        expect(negE!.height).toBeCloseTo(innerH * 0.2, 2);
    });

    test("negative horizontal bar end labels anchor to the left of the bar tip and stay clear of the left category axis", () => {
        const end = (x: string, value: number, text: string) => variant("text", { point: pt(x, value), text, anchor: none, fill: none, fontSize: some(10), fontWeight: none });
        const node = hframe([
            barNode([series("Delta", "series.1", [pt("Gain", 50), pt("Loss", -50)])]),
            end("Gain", 50, "50k"),
            end("Loss", -50, "-50k"),
            axis("axisLeft"),
            axis("axisBottom", [-50, 50]),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);
        const [gainBar, lossBar] = barRects(container);
        const texts = [...container.querySelectorAll("svg > g > text")] as SVGTextElement[];
        const gainText = texts.find((t) => t.textContent === "50k")!;
        const lossText = texts.find((t) => t.textContent === "-50k")!;
        expect(gainText.getAttribute("text-anchor")).toBe("start");
        expect(Number(gainText.getAttribute("x"))).toBeCloseTo(gainBar!.x + gainBar!.width + 6, 3);
        expect(lossText.getAttribute("text-anchor")).toBe("end");
        // Sits 6px to the left of the negative bar's left edge, and inset inside the plot so it clears axisLeft (x <= 0).
        expect(Number(lossText.getAttribute("x"))).toBeCloseTo(lossBar!.x - 6, 3);
        expect(lossBar!.x).toBeGreaterThan(20);
    });

    test("legend deduplicates equivalent colour token spellings and bandArea with duplicate keys renders without React key warnings", () => {
        const errors: string[] = [];
        const spy = vi.spyOn(console, "error").mockImplementation((...args) => { errors.push(args.map(String).join(" ")); });
        try {
            const band = variant("bandArea", {
                data: [
                    { key: "Range", color: "series.1", points: [{ x: variant("category", "Jan"), low: 10, high: 20 }] },
                    { key: "Range", color: "{colors.series.1}", points: [{ x: variant("category", "Jan"), low: 12, high: 18 }] },
                ],
                curve: none, fillOpacity: none, axis: none, legend: none,
            });
            const { container } = ui(<EastVisxChart value={frame([band, axis("axisBottom"), axis("axisLeft")], { legend: true }) as never} />);
            expect(errors.filter((msg) => msg.includes("same key"))).toEqual([]);
            const entries = [...container.querySelectorAll("[data-chart-legend-entry]")].map((e) => e.getAttribute("data-chart-legend-entry"));
            expect(entries).toEqual(["Range"]);
        } finally {
            spy.mockRestore();
        }
    });
});

describe("Chart renderer — explicit category domain on a band axis (#1925)", () => {
    const bandAxis = (tag: "axisBottom" | "axisLeft", categories: readonly string[]) =>
        variant(tag, {
            label: none, numTicks: none, tickValues: none, hideTicks: none, hideLine: none,
            domain: some(variant("category", [...categories])),
            tickFormat: none, tickStyle: none, titleStyle: none, titleGap: none,
        });

    test("an explicit category domain on axisBottom fixes band order even when the first layer omits the first category", () => {
        const node = frame([
            lineNode([series("A", "series.1", [pt("2", 20), pt("3", 30)])]),
            lineNode([series("B", "series.2", [pt("1", 10), pt("2", 25), pt("3", 35), pt("4", 40)])]),
            bandAxis("axisBottom", ["1", "2", "3", "4"]),
            axisNode("axisLeft"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);
        const ticks = [...container.querySelectorAll(".visx-axis-bottom .visx-axis-tick text")].map((t) => t.textContent);
        expect(ticks).toEqual(["1", "2", "3", "4"]);
        // Both line paths move strictly left-to-right (no backward curve from "1" to "2").
        const paths = [...container.querySelectorAll<SVGPathElement>("path.visx-linepath")];
        expect(paths).toHaveLength(2);
        for (const path of paths) {
            const xs = [...(path.getAttribute("d") ?? "").matchAll(/[ML]?(-?[\d.]+),(-?[\d.]+)/g)].map((m) => Number(m[1]));
            expect(xs.length).toBeGreaterThanOrEqual(2);
            for (let i = 1; i < xs.length; i++) {
                expect(xs[i]!).toBeGreaterThan(xs[i - 1]!);
            }
        }
    });

    test("an explicit category domain on axisLeft fixes horizontal band order, and unlisted drawn categories trail after it", () => {
        const node = hframe([
            barNode([series("A", "series.1", [pt("Beta", 20), pt("Delta", 40)])]),
            barNode([series("B", "series.2", [pt("Alpha", 10), pt("Beta", 15)])]),
            bandAxis("axisLeft", ["Alpha", "Beta"]),
            axisNode("axisBottom"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} />);
        const ticks = [...container.querySelectorAll(".visx-axis-left .visx-axis-tick text")].map((t) => t.textContent);
        expect(ticks).toEqual(["Alpha", "Beta", "Delta"]);
    });

    test("clicking an unpopulated category in an explicit category domain emits a valid category ChartMark instead of x: undefined", () => {
        const marks: unknown[] = [];
        const node = frame([
            barNode([series("A", "series.1", [pt("Q1", 10), pt("Q2", 20)])]),
            bandAxis("axisBottom", ["Q1", "Q2", "Q3", "Q4"]),
            axisNode("axisLeft"),
        ]);
        const { container } = ui(<EastVisxChart value={node as never} onMark={(m) => marks.push(m)} />);
        const overlay = container.querySelector<SVGRectElement>("rect[fill='transparent']")!;
        vi.spyOn(overlay, "getBoundingClientRect").mockReturnValue({
            left: 0, top: 0, width: 352, height: 208, right: 352, bottom: 208, x: 0, y: 0, toJSON: () => ({}),
        });
        // Click inside Q4's band (far right of the 352px plot) where no series drew a bar.
        overlay.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 320, clientY: 100 }));
        expect(marks).toEqual([{ series: undefined, x: variant("category", "Q4"), other: false }]);
    });
});
