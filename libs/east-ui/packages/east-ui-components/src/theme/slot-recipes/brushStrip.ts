/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Brush strip recipe — the horizon brush (#1438), shared by the standalone
 * `Slice.Rail` brush and the Plan canvas's horizon band. One vocabulary at
 * every density (the host sets the strip's height), every layer a semantic
 * token, so the dark theme needs nothing of its own. Bottom to top:
 *
 * - **track** — `bg.surface` edge to edge; nothing masks outside the window.
 *   Its own stacking context, so the zones' rise over the window stays in it.
 * - **band** — the window, `brandTint` at 0.7, the track's full height,
 *   behind the bars.
 * - **baseline** — 1px of `border.subtle` along the track's bottom, under the
 *   bars: it shows in their gaps and under an empty bucket.
 * - **bars** — one layer of the histogram, each **bar** its count by its
 *   height, top corners 1: the horizon brush card's two hues, the brand inside
 *   the window and the ink outside it (`data-outside`, the layer under a
 *   window), the same bars again in the brand on a layer clipped to the window.
 *   Each is solid: the card's translucent mixes, as the heat ramp's low steps
 *   before them, left a bar under 3:1 on the paper or the band in either theme.
 *   Each layer clips its bars to the track.
 * - **now** — 1px of `brand.solid`, the track's full height, over the bars,
 *   under the handles.
 * - **window** — the window's own stop between the handles: it carries the
 *   move cursor and its focus ring, `focusInset`, and draws nothing else.
 * - **zone** — an edge's invisible resize zone, 20 wide (24 on a coarse
 *   pointer), centred on its edge, in lockstep with `brush-math`'s
 *   `BRUSH_HANDLE_PX` (#1819); a narrow window's sits beside its edge (`data-side`,
 *   `brushZones`, placed where it lies): outside it, or against the track's
 *   end just inside, the other edge's pushed along beside it; a wider
 *   window's edge at an end of the track has its zone just inside it
 *   (`brushEndZones`), so nothing of the strip lies past its track. Over the
 *   window, as the hit test has it: a press on a tab, its cursor and its
 *   hover are its edge's.
 * - **handle** — an outlined tab, 9 wide, 2 in from the track's top and
 *   bottom, centred on its edge — beside a narrow window's, or at an end of
 *   the track, over its zone against the edge: `bg.surface` fill, a 1px `brand.solid` border and two
 *   1px × 10 **grip**s in the same ink, a 1px `bg.surface` outline, so it
 *   reads on any bar. Hover `bg.canvas` with `brandPressed`
 *   ink; pressed `brandTint` with `brandPressed`; focus its ring, `focus`.
 * - **anchor** — the hovered bucket's slot, which the Tooltip stands 8 above.
 *
 * Editing the window here is editing the slice's Range — the gesture machine
 * (draw / slide / resize, and the keys) lives in `slice/brush-math.ts`.
 */

import { defineSlotRecipe } from "@chakra-ui/react";

export const brushStripSlotRecipe = defineSlotRecipe({
    className: "elara-brush-strip",
    slots: ["track", "band", "baseline", "bars", "bar", "now", "window", "zone", "handle", "grip", "anchor"],
    base: {
        track: {
            position: "relative",
            // Its own stacking context: the zones over the window stay in the strip.
            isolation: "isolate",
            minWidth: "0",
            background: "bg.surface",
            touchAction: "none",
            userSelect: "none",
            // A gesture in hand shows its own cursor everywhere on the track.
            "&[data-dragging] *": { cursor: "inherit" },
        },
        band: {
            position: "absolute",
            top: "0",
            bottom: "0",
            background: "brandTint",
            opacity: "0.7",
            pointerEvents: "none",
        },
        baseline: {
            position: "absolute",
            left: "0",
            right: "0",
            bottom: "0",
            height: "1px",
            background: "border.subtle",
            pointerEvents: "none",
        },
        bars: {
            position: "absolute",
            inset: "0",
            // The bars are placed on the track's width to the whole pixel: one drawn flush to its end may stand up to half
            // a pixel past the track's own, which the layer clips.
            overflow: "hidden",
            pointerEvents: "none",
        },
        bar: {
            position: "absolute",
            bottom: "0",
            borderRadius: "1px 1px 0 0",
            background: "brand.solid",
            // The lightest ink that reads as more than a muted mark: it holds 3:1 on the paper in both themes, and
            // stands apart from the window's bars by its hue as well as by the band behind them.
            "[data-outside] > &": { background: "fg.subtle" },
        },
        now: {
            position: "absolute",
            top: "0",
            bottom: "0",
            width: "1px",
            transform: "translateX(-50%)",
            background: "brand.solid",
            pointerEvents: "none",
        },
        window: {
            position: "absolute",
            top: "0",
            bottom: "0",
            cursor: "grab",
            outline: "none",
            _focusVisible: { boxShadow: "focusInset" },
        },
        zone: {
            position: "absolute",
            top: "0",
            bottom: "0",
            width: "20px",
            transform: "translateX(-50%)",
            cursor: "ew-resize",
            // Over the window, which the start's zone comes before: a press on a tab, its cursor and its hover are its
            // edge's, as the hit test has it.
            zIndex: 1,
            _coarse: { width: "24px" },
            // Beside a narrow window's edge, or just inside an end of the track, where its zone lies (`brushZones`,
            // `brushEndZones`): placed whole, not about the edge.
            "&[data-side]": { transform: "none" },
        },
        handle: {
            position: "absolute",
            top: "2px",
            bottom: "2px",
            left: "50%",
            width: "9px",
            transform: "translateX(-50%)",
            boxSizing: "border-box",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "1px",
            color: "brand.solid",
            background: "bg.surface",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "currentColor",
            borderRadius: "2px",
            outlineWidth: "1px",
            outlineStyle: "solid",
            outlineColor: "bg.surface",
            // Beside a narrow window's edge, or at an end of the track, drawn over its zone against the edge: what is drawn
            // is what is grabbed.
            "[data-side='out'][data-edge='lo'] > &": { left: "100%", transform: "translateX(-100%)" },
            "[data-side='in'][data-edge='hi'] > &": { left: "100%", transform: "translateX(-100%)" },
            "[data-side='out'][data-edge='hi'] > &": { left: "0", transform: "none" },
            "[data-side='in'][data-edge='lo'] > &": { left: "0", transform: "none" },
            "[data-brush-zone]:hover > &": { color: "brandPressed", background: "bg.canvas" },
            "&[data-pressed]": { color: "brandPressed", background: "brandTint" },
            _focusVisible: { boxShadow: "focus" },
        },
        grip: {
            width: "1px",
            height: "10px",
            background: "currentColor",
            flex: "none",
        },
        anchor: {
            position: "absolute",
            top: "0",
            bottom: "0",
            pointerEvents: "none",
        },
    },
});
