/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Stacked bars slot recipe — a bar a column, its parts stacked up from its
 * foot against what the column is held to, its whole height: the Plan's
 * `Plan.barCells` (#1983) and the Allocation's summary (#2113). A bar draws
 * its capacity as an outline where its host asks for one (`data-outline`), and
 * is ringed where it is near it (`data-warn`) or over it (`data-over`). Its
 * label stands on a knockout at its middle, whole or not at all.
 *
 * Beside them their legend, a strip on the builder's footer: a caption, then a
 * swatch and a name a part. Under the pointer a name stands out, and dims
 * every other part's slices; a click holds it so (`data-held`). Colour by's
 * legend is the same strip, first where a builder has both, the bars' after a
 * rule (`legendNext`): a number's steps' swatches, and the bars' own while
 * they are drawn in one hue, edged 1px in `border.strong` (`data-edged`), so
 * the palest shows, and Unset's a hollow one (`data-hollow`). It is three
 * lines high at most, and scrolls past them, so a long list never takes its
 * builder's room. Where it has no entry to name it says why in an entry's
 * voice (`legendSaid`), and where its values could not be read, in the danger
 * ink, with a Retry that stands in the strip's own height.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { centredCapitals } from "../face-capitals.js";
import { planElementFocus } from "./plan/focus.js";
import { wholeOrNone } from "./plan/whole-or-none.js";

/** A name's line in the legend: its words' capitals at the middle of the strip. */
const LEGEND_NAME = centredCapitals("mono", "label.md", 27);
const nameHeight = [LEGEND_NAME.paddingTop, LEGEND_NAME.lineHeight, LEGEND_NAME.paddingBottom].reduce((sum, px) => sum + Number.parseFloat(px), 0);
/** The most the legend's strip takes: three lines of names, 6px apart, in its 7px of padding under its rule. */
const LEGEND_MAX_HEIGHT = `${1 + 7 + 3 * nameHeight + 2 * 6 + 7}px`;

export const stackedBarsSlotRecipe = defineSlotRecipe({
    className: "elara-stacked-bars",
    slots: ["cell", "stack", "slice", "labelBox", "label", "legend", "legendPart", "legendTitle", "legendItems", "legendItem", "legendSwatch", "legendNext", "legendSaid", "legendRetry"],
    base: {
        // A bar in its column: its whole height is what it is held to, its slices up from its foot.
        cell: {
            position: "absolute",
            top: "2px",
            bottom: "2px",
            borderRadius: "2px",
            overflow: "hidden",
            boxSizing: "border-box",
            zIndex: 2,
            "&[data-outline]": {
                background: "bg.subtle",
            },
            "&[data-outline]::after": {
                content: '""',
                position: "absolute",
                inset: 0,
                borderRadius: "inherit",
                boxShadow: "inset 0 0 0 1px {colors.border.subtle}",
                pointerEvents: "none",
                zIndex: 2,
            },
            "&[data-warn]::after": {
                content: '""',
                position: "absolute",
                inset: 0,
                borderRadius: "inherit",
                boxShadow: "inset 0 0 0 1.5px {colors.status.warn}",
                pointerEvents: "none",
                zIndex: 2,
            },
            "&[data-over]::after": {
                content: '""',
                position: "absolute",
                inset: 0,
                borderRadius: "inherit",
                boxShadow: "inset 0 0 0 1.5px {colors.status.neg}",
                pointerEvents: "none",
                zIndex: 2,
            },
            "&[data-ctx]": {
                top: "50%",
                bottom: "auto",
                transform: "translateY(-50%)",
                height: "var(--plan-strip-mark-h)",
                borderRadius: "1px",
                "&::after": { display: "none" },
                transition: "height {durations.slow} {easings.out}",
                "@media (prefers-reduced-motion: reduce)": { transition: "none" },
            },
            ...planElementFocus,
        },
        stack: {
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column-reverse",
            justifyContent: "flex-start",
            alignItems: "stretch",
            pointerEvents: "none",
        },
        slice: {
            width: "100%",
            flex: "none",
            minHeight: "1px",
            background: "var(--bar-slice-bg)",
            transition: "opacity {durations.fast} {easings.out}",
            "@media (prefers-reduced-motion: reduce)": { transition: "none" },
            "&[data-dim]": { opacity: 0.22 },
        },
        labelBox: {
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            overflow: "hidden",
            pointerEvents: "none",
            zIndex: 1,
            ...wholeOrNone,
            "&[data-ctx]": { display: "none" },
        },
        label: {
            flex: "none",
            paddingInline: "3px",
            borderRadius: "2px",
            background: "color-mix(in srgb, {colors.bg.surface} 86%, transparent)",
            fontFamily: "mono",
            fontSize: "label.xs",
            lineHeight: "13px",
            fontWeight: "semibold",
            fontVariantNumeric: "tabular-nums",
            whiteSpace: "nowrap",
            color: "fg",
        },
        // The legend, on the builder's footer: its rail's 28px height (27px of room under the 1px rule) and
        // `centredCapitals`' vertical metrics, so the caption, the 9px swatches and the labels share one centre line.
        legend: {
            flex: "none",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            columnGap: "43px",
            rowGap: "6px",
            minHeight: "28px",
            maxHeight: LEGEND_MAX_HEIGHT,
            overflowY: "auto",
            paddingInline: "12px",
            paddingBlock: "7px",
            boxSizing: "border-box",
            background: "bg.panel",
            borderTopWidth: "1px",
            borderTopStyle: "solid",
            borderTopColor: "border.subtle",
        },
        // One legend of the strip, its caption and its entries: it goes to the next line whole, and entries of more than a line
        // stand beside their caption, which stays on their first.
        legendPart: {
            display: "flex",
            alignItems: "center",
            columnGap: "14px",
            minWidth: 0,
        },
        legendTitle: {
            ...centredCapitals("mono", "label.sm", 27),
            flex: "none",
            alignSelf: "flex-start",
            fontWeight: "semibold",
            letterSpacing: "caps",
            textTransform: "uppercase",
            color: "fg.subtle",
            whiteSpace: "nowrap",
        },
        legendItems: {
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            columnGap: "14px",
            rowGap: "6px",
            minWidth: 0,
        },
        legendItem: {
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            paddingInline: "4px",
            marginInline: "-4px",
            border: "none",
            borderRadius: "2px",
            background: "transparent",
            ...LEGEND_NAME,
            fontWeight: "medium",
            color: "fg.muted",
            whiteSpace: "nowrap",
            cursor: "pointer",
            transition: "opacity {durations.fast} {easings.out}, color {durations.fast} {easings.out}",
            "@media (prefers-reduced-motion: reduce)": { transition: "none" },
            "&:not(button)": { cursor: "default" },
            "&:is(button:hover), &:focus-visible": { color: "fg" },
            "&:is([data-active], [data-held])": { color: "fg", fontWeight: "semibold" },
            "&[data-dim]": { opacity: 0.4 },
            ...planElementFocus,
        },
        legendSwatch: {
            width: "9px",
            height: "9px",
            borderRadius: "2px",
            flex: "none",
            background: "var(--bar-swatch-bg)",
            printColorAdjust: "exact",
            "&[data-edged]": { boxShadow: "inset 0 0 0 1px {colors.border.strong}" },
            "&[data-hollow]": { background: "transparent", boxShadow: "inset 0 0 0 1px {colors.border.strong}" },
        },
        // The first thing of the strip's second legend: a rule before it, in the gap between the two, 28px after the first
        // legend's last entry and 14 before its caption. On a line of its own the rule falls outside the strip, unseen.
        legendNext: {
            position: "relative",
            _before: {
                content: '""',
                position: "absolute",
                insetBlock: 0,
                insetInlineStart: "-15px",
                width: "1px",
                background: "border.strong",
            },
        },
        legendSaid: {
            ...LEGEND_NAME,
            fontWeight: "medium",
            color: "fg.muted",
            whiteSpace: "nowrap",
            "&[data-failed]": { color: "fg.danger" },
        },
        // A 26px button in a strip of 28: it takes none of the strip's padding for its own.
        legendRetry: { marginBlock: "-7px" },
    },
});
