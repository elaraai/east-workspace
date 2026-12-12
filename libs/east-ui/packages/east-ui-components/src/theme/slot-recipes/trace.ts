/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Trace slot recipe — spec `.trace`.
 *
 * Each density publishes a `--t-*` step-sizing set on the root. The step
 * height and font size deliberately track the `chipRail` chip at the same
 * density (15 / 22 / 34 px), so a Trace cell and a ChipRail cell line up when
 * they share a table row. The dynamic parts — the grid's column count, the
 * now-line position, and an author's own hue — are set inline by the
 * renderer; everything density- or theme-derived lives here, every scale's
 * fills among it.
 *
 * A step's value stands on a whole line at every density (#1638): a line of 1
 * is 9px and 10px at the two smaller faces, and 12.5px at the comfortable
 * one, which the step centred at a fraction of a pixel under its edge. There
 * the line is 12px, in the 32px inside the step's edge.
 *
 * Every value stands as wide as the longest (`--t-value-ch`, its figures in
 * characters, which the renderer sets): a step with no room for it wraps it
 * under its edge, out of sight, so where the steps are too narrow — many in a
 * narrow plot gutter, a Record's cell (east-workspace#1728) — none shows, and
 * none spills over its neighbours. A step's edge is drawn over it, never in its
 * layout, so a step stands as narrow as its track however many share the lane.
 *
 * A step with no value (east-workspace#1915) keeps that edge and nothing else:
 * no fill, the edge solid in the strong rule, at the step's own size and place.
 *
 * Its layers are its own (a hand test, 11 Dec 2026): a zone under its steps, a
 * value on its step, the now-line over them. Its root is a stacking context,
 * so none of them stands over what its host draws over the trace — a head
 * pinned over the form it is a field of, a table's held header.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { centredLine } from "../one-line-box.js";

export const traceSlotRecipe = defineSlotRecipe({
    className: "elara-trace",
    slots: ["root", "stub", "grid", "step", "value", "now", "zone", "axis", "axisCell"],
    base: {
        root: {
            position: "relative",
            display: "inline-block",
            // Its zone, its steps' values and its now-line are layered among themselves alone.
            isolation: "isolate",
            fontFamily: "mono",
            // The diverging scale's warm pole, above each track's midpoint: the warning hue, and its text step, on which
            // the paper's ink reads in both themes — where on the hue itself no one ink reads in both.
            "--t-warm": "{colors.status.warn}",
            "--t-warm-deep": "{colors.fg.warning}",
            /* NO overflow/max-width here: `overflow-x` would couple the
             * vertical axis to `auto` (a stray scrollbar on every trace) and
             * the width clamp breaks the plot-gutter contract (#147).
             * Narrow hosts pan a wide trace via their own scroll container
             * (the showcase example frames do — #356). */
        },
        stub: {
            display: "flex",
            alignItems: "center",
            fontWeight: "semibold",
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            color: "fg.muted",
            paddingRight: "6px",
            // Clip to the gutter width with an ellipsis; the renderer's `title`
            // surfaces the full label on hover (#137).
            minWidth: 0,
            overflow: "hidden",
            whiteSpace: "nowrap",
            textOverflow: "ellipsis",
            fontSize: "var(--t-stub-fs)",
        },
        grid: {
            position: "relative",
            zIndex: 1,
            display: "grid",
            gap: "var(--t-gap)",
        },
        step: {
            position: "relative",
            height: "var(--t-step-h)",
            borderRadius: "var(--t-radius)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: "var(--t-fs)",
            fontWeight: "medium",
            lineHeight: "1",
            color: "fg",
            // A value with no room on the step goes to a second line, under the step's edge, which clips it: the first holds
            // only this step-tall strut, so the value it fits beside stands at the step's middle.
            flexWrap: "wrap",
            overflow: "hidden",
            "&::before": { content: '""', height: "100%" },
            // Its edge: over the step, inside its box, where a border's 2px would keep it from standing narrower.
            "&::after": {
                content: '""', position: "absolute", inset: "0", borderRadius: "inherit", pointerEvents: "none",
                borderWidth: "1px", borderStyle: "solid", borderColor: "transparent",
            },
            "--t-edge": "{colors.brandPressed}",
            // A step on the design system's heat ramp (`data-level`, 0 to 4), its value in the ink the design system
            // pairs with that step, which reads on it in both themes (charts.md › Sequential ramp).
            "&[data-level]": { background: "var(--t-fill)" },
            "&[data-level='0']": { "--t-fill": "{colors.heat.1}" },
            "&[data-level='1']": { "--t-fill": "{colors.heat.2}" },
            "&[data-level='2']": { "--t-fill": "{colors.heat.3}" },
            "&[data-level='3']": { "--t-fill": "{colors.heat.4}", color: "bg.surface" },
            "&[data-level='4']": { "--t-fill": "{colors.heat.5}", color: "bg.surface" },
            // A categorical track past the first (`data-series`, its place in the design system's series order, the
            // first being the brand's own ramp), or a step in an author's own hue (`data-hue`, the hue the renderer
            // sets on the root): its hue's five steps built as the heat ramp is — into the paper on the first three,
            // toward the ink on the last two, where the hue at full strength holds neither ink at 4.5:1 — so the same
            // inks read on them in both themes. Mixed in oklab, which dilutes a hue without turning it toward the
            // paper's or the ink's own faint hue. The hue's lightness is first held between 0.48 and 0.71, where those
            // inks read on every step whatever the hue, the series' hues lying within it; a browser without relative
            // colours takes the hue as it is. Its edge is its last step, as the brand's is.
            "&[data-series], &[data-hue]": {
                "--t-tone": "var(--t-hue)",
                "@supports (color: oklch(from red clamp(0.48, l, 0.71) c h / 1))": {
                    "--t-tone": "oklch(from var(--t-hue) clamp(0.48, l, 0.71) c h / 1)",
                },
                "--t-edge": "color-mix(in oklab, var(--t-tone) 40%, {colors.fg})",
                "&[data-level='0']": { "--t-fill": "color-mix(in oklab, var(--t-tone) 12%, {colors.bg.surface})" },
                "&[data-level='1']": { "--t-fill": "color-mix(in oklab, var(--t-tone) 32%, {colors.bg.surface})" },
                "&[data-level='2']": { "--t-fill": "color-mix(in oklab, var(--t-tone) 56%, {colors.bg.surface})" },
                "&[data-level='3']": { "--t-fill": "color-mix(in oklab, var(--t-tone) 60%, {colors.fg})" },
                "&[data-level='4']": { "--t-fill": "color-mix(in oklab, var(--t-tone) 40%, {colors.fg})" },
            },
            // A diverging step (`data-side`, below or above its track's midpoint) takes its ramp's first, second or
            // fourth step by its distance from it (`data-level` 0, 1 or 3): below, the heat ramp's or an author's hue's;
            // above, the warm pole mixed into the paper as the ramp is, and its text step, which takes the paper's ink
            // as a fourth step does. Above, a predicted step's edge is the warm text step.
            "&[data-side='above']": {
                "--t-edge": "var(--t-warm-deep)",
                "&[data-level='0']": { "--t-fill": "color-mix(in oklab, var(--t-warm) 12%, {colors.bg.surface})" },
                "&[data-level='1']": { "--t-fill": "color-mix(in oklab, var(--t-warm) 32%, {colors.bg.surface})" },
                "&[data-level='3']": { "--t-fill": "var(--t-warm-deep)" },
            },
            "&[data-series='1']": { "--t-hue": "{colors.accent.teal}" },
            "&[data-series='2']": { "--t-hue": "{colors.accent.purple}" },
            "&[data-series='3']": { "--t-hue": "{colors.accent.blue}" },
            "&[data-series='4']": { "--t-hue": "{colors.accent.orange}" },
            // A predicted step stands on its ramp's lighter three, where the ink is the same; its edge is its ramp's
            // last step, which holds its line against each of the three and the paper in both themes, where the step's
            // own hue on a paler mix of itself did not.
            "&[data-predicted]": {
                fontStyle: "italic",
                "[data-future=ghost] &": { "&::after": { borderStyle: "dashed", borderColor: "var(--t-edge)" } },
                "[data-future=hatch] &": {
                    "&::after": { borderStyle: "dashed", borderColor: "var(--t-edge)" },
                    backgroundImage: "repeating-linear-gradient(-45deg, transparent 0 5px, color-mix(in srgb, var(--t-edge) 12%, transparent) 5px 6px)",
                },
                // Faded, the fill alone pales: the value keeps its ink, where an opacity over the whole step took it
                // under 4.5:1.
                "[data-future=fade] &": { background: "color-mix(in oklch, var(--t-fill) 70%, transparent)" },
            },
            // A step with no value (`data-empty`, east-workspace#1915): the paper — or a Record's row's own — inside the
            // step's own edge, solid, in the strong rule; no fill and no figure. It carries no level and no predicted
            // state, and stands after their rules, so no scale fills it and no `future` dashes, hatches or fades it.
            "&[data-empty]": {
                background: "transparent",
                backgroundImage: "none",
                "&::after": { borderStyle: "solid", borderColor: "border.strong" },
            },
        },
        value: {
            position: "relative",
            zIndex: 1,
            // As wide as the longest value: where it has no room, no value on any step has.
            minWidth: "calc(var(--t-value-ch, 0) * 1ch)",
            textAlign: "center",
        },
        now: {
            position: "absolute",
            top: "-1px",
            bottom: "-1px",
            width: "2px",
            marginLeft: "-1px",
            background: "var(--t-now-color)",
            boxShadow: "0 0 0 1px {colors.bg.canvas}",
            zIndex: 2,
            pointerEvents: "none",
        },
        zone: {
            position: "absolute",
            top: "0",
            bottom: "0",
            zIndex: 0,
            background: "bg.muted",
            borderRadius: "var(--t-radius)",
        },
        axis: {
            display: "grid",
            gap: "var(--t-gap)",
            marginBottom: "5px",
        },
        axisCell: {
            textAlign: "center",
            fontSize: "8.5px",
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            color: "fg.subtle",
        },
    },
    variants: {
        density: {
            condensed: {
                root: {
                    "--t-step-w": "15px",
                    "--t-step-h": "15px",
                    "--t-gap": "1px",
                    "--t-stub-w": "26px",
                    "--t-stub-fs": "8px",
                    "--t-fs": "9px",
                    "--t-radius": "2px",
                    "--t-now-color": "{colors.brandPressed}",
                },
                value: { display: "none" },
            },
            compact: {
                root: {
                    "--t-step-w": "30px",
                    "--t-step-h": "22px",
                    "--t-gap": "2px",
                    "--t-stub-w": "34px",
                    "--t-stub-fs": "9px",
                    "--t-fs": "10px",
                    "--t-radius": "2px",
                    "--t-now-color": "{colors.brandPressed}",
                },
            },
            comfortable: {
                root: {
                    "--t-step-w": "46px",
                    "--t-step-h": "34px",
                    "--t-gap": "3px",
                    "--t-stub-w": "46px",
                    "--t-stub-fs": "10px",
                    "--t-fs": "12.5px",
                    "--t-radius": "3px",
                    "--t-now-color": "{colors.brandPressed}",
                },
                step: { lineHeight: centredLine(32, 12) },
            },
        },
    },
    defaultVariants: { density: "comfortable" },
});
