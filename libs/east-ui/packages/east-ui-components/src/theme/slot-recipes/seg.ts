/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Segment strip recipe — spec `.seg` (the slice-chrome bucket-unit /
 * grain segment: `WEEK · DAY`, `GROUP · RESOURCE`).
 *
 * A bordered strip of mono uppercase segments: paper surface, 1 px
 * `border.strong` outline, 6 px radius, segments divided by 1 px
 * `border.subtle` rules. The active segment (`data-state="on"`) takes the
 * brand-tint fill with default ink; inactive segments take the subtle ink.
 * Measured against `Plan Spec v2.html` §1 (#632): a 23 px segment (a 13 px
 * line inside 5 px padding) in a 25 px strip, the inactive ink its `--ink-4`.
 * Distinct from the form-control `SegmentGroup` — this is the compact chrome
 * strip the Slice toolbar and the Plan toolbar mount.
 *
 * On a coarse pointer a segment is at least 44px wide and takes a 44px-tall
 * tap target from its halo, its height alone, so it never takes a tap meant
 * for the segment beside it (#346, #1221; review of #1481, finding 8: LR · TD
 * were 35 wide). A full-width strip's segments share its width, whatever it. The strip clips nothing, which would
 * clip the halos: its end segments round their own corners inside its border.
 *
 * In a toolbar's row the strip stands as tall as every control there, 28px
 * (`toolbar-row.ts`, ruled 23 Oct 2026), its segments filling it, each label
 * on a line as tall as the 26px of room inside the strip's edge, so it starts
 * a whole number of pixels under it (#1636); in a popover or an inspector it
 * keeps the spec's 25px — a segment holding its icon alone as tall as one
 * holding words.
 *
 * A segment centres what it holds, as an icon button does, and its icon — the
 * Allocation's Table · Timeline, the Studio's design widths — stands at its
 * middle on whole pixels: an odd 11px glyph on the odd 13px line, an even
 * 10px one in the even 26px of a toolbar's row, as many rows above it as
 * below (`centredLine`'s rule). On the text's baseline it stood a pixel or two
 * high, at a fraction.
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { coarseHitArea } from "../../style/hit-area.js";
import { centredLine } from "../one-line-box.js";
import { IN_TOOLBAR_ROW, TOOLBAR_CONTROL_HEIGHT, toolbarControlBox } from "../toolbar-row.js";

/** A segment's line outside a toolbar's row, and its padding above and below: the spec's 23px segment. */
const LINE = 13;
const PAD = 5;
/** A segment's line in a toolbar's row: the room inside the strip's edge. */
const ROW_LINE = parseFloat(toolbarControlBox().lineHeight);

/** A segment's tap halo, its height alone; on a coarse pointer the segment is at least 44 wide beside it. */
const HALO = coarseHitArea({ position: true, axis: "block" }) as { position: string; _coarse: Record<string, unknown> };

export const segSlotRecipe = defineSlotRecipe({
    className: "elara-seg",
    slots: ["root", "item"],
    base: {
        root: {
            display: "flex",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "border.strong",
            borderRadius: "6px",
            background: "bg.surface",
            flex: "none",
            [IN_TOOLBAR_ROW]: { height: TOOLBAR_CONTROL_HEIGHT },
            /* In a phone frame's 44px toolbar, keep the bordered strip at comfortable touch size alongside 44px controls (#1963). */
            "[data-builder-frame][data-phone] > [data-frame-slot=toolbar] &": { alignSelf: "center", height: "38px" },
        },
        item: {
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            fontFamily: "mono",
            fontSize: "10px",
            fontWeight: "semibold",
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            paddingInline: "11px",
            paddingBlock: `${PAD}px`,
            lineHeight: `${LINE}px`,
            // Holding its icon alone, as tall as a segment holding words.
            minHeight: `${LINE + 2 * PAD}px`,
            color: "fg.subtle",
            background: "transparent",
            borderLeftWidth: "1px",
            borderLeftStyle: "solid",
            borderLeftColor: "border.subtle",
            cursor: "pointer",
            whiteSpace: "nowrap",
            // A segment's icon, at its middle on whole pixels: an odd glyph on the odd line.
            "& svg": { flex: "none", fontSize: centredLine(LINE, 11) },
            // Before its label.
            "& [data-seg-icon]": { marginInlineEnd: "6px" },
            // A count after its label (east-workspace#1891) — Edit's unsaved changes: a space, then a pane tab's count,
            // in the quiet ink whether its segment is checked or not.
            "& [data-seg-count]": { marginInlineStart: "1ch", fontWeight: "500", letterSpacing: "0.04em", fontVariantNumeric: "tabular-nums", color: "fg.subtle" },
            // In a row, the strip's height its own: the segment fills it, its label on a line the room's height, and its
            // icon an even glyph in that even room.
            [IN_TOOLBAR_ROW]: { paddingBlock: "0", lineHeight: toolbarControlBox().lineHeight, "& svg": { fontSize: centredLine(ROW_LINE, 10) } },
            ...HALO,
            _coarse: { ...HALO._coarse, minWidth: "44px" },
            "[data-builder-frame][data-phone] > [data-frame-slot=toolbar] &": { minWidth: "40px", lineHeight: "36px" },
            // The strip's 6px corner, less its border, on the end segments.
            "&:first-of-type": {
                borderLeftWidth: "0",
                borderTopLeftRadius: "5px",
                borderBottomLeftRadius: "5px",
            },
            "&:last-of-type": {
                borderTopRightRadius: "5px",
                borderBottomRightRadius: "5px",
            },
            '&[data-state="on"]': {
                background: "bg.brand.subtle",
                color: "fg",
            },
            // A segment that can do nothing now — the Schematic's Zoom out at Fit, its Zoom in at the zoom's limit — in
            // the faint ink, taking no press.
            _disabled: { color: "fg.faint", cursor: "not-allowed" },
            // A segment is a radio of its strip (#632), reached by the
            // keyboard. The segments sit edge to edge inside the strip's
            // border, so the ring is drawn INSIDE the segment, where it
            // covers neither.
            "&:focus-visible": {
                outlineWidth: "2px",
                outlineStyle: "solid",
                outlineColor: "border.focus",
                outlineOffset: "-2px",
            },
        },
    },
    variants: {
        fullWidth: {
            true: {
                root: { width: "100%", minWidth: 0, display: "grid", gridAutoFlow: "column", gridAutoColumns: "minmax(0, 1fr)" },
                item: { minWidth: 0, paddingInline: 0, _coarse: { minWidth: 0 } },
            },
        },
    },
});
