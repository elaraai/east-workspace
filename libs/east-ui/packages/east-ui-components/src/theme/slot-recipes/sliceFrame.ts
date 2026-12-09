/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Slice frame slot recipe.
 *
 * Two surfaces share this recipe:
 *   - The focused/standalone affordance card (`root` / `header` / `eyebrow` /
 *     `meta` / `body` / `footer` / `footerLabel` / `footerAction`) — the bsys
 *     observe `.frame` pattern: 1px rule, 10px radius, paper-2 header/footer.
 *   - `Slice.Frame` (`frameEyebrow` / `frameEyebrowControls` / `frameEyebrowMeta`
 *     / `frameBody` / `frameFooter` / `frameFooterStat` / `frameFooterDelta` /
 *     `framePager`) —
 *     the container that houses a slice consumer: a fixed-height one-row eyebrow
 *     (affordances left / meta right, never wraps), an unpadded body slot, and a
 *     derived-count footer — a paged Table's with its page buttons at its end.
 *     Matches `design/slice.html#slice-frame`.
 *   - The rail's clusters (`railCluster` / `railAffordance` / `railTrigger`,
 *     #952) — one form of a cluster as the shared toolbar renders it: the live
 *     affordances, then the folded ones' trigger — and the sectioned editor
 *     that trigger opens (`railSections` / `railSection` /
 *     `railSectionCaption` / `railSectionBody`, its head's `railActiveCount`),
 *     a group's caption over its fields (`railGroupHead` / `railGroupIcon` /
 *     `railGroupLabel`, #1339) and its count at the caption's end
 *     (`railGroupCount`, #1358), and a host's chip that rides in the rail as
 *     its one line there (`railLine`, east-workspace#1844).
 *     The standalone `Slice.Rail` stacks its row (`railRow`) over its brush
 *     strip (`brushStack`) and legend in `railStack`.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { coarseHitArea } from "../../style/hit-area.js";
import { fontAwesomeSize } from "../icon-size.js";
import { oneLineBox } from "../one-line-box.js";
import { ON_TOOLBAR_LINE } from "../toolbar-row.js";

export const sliceFrameSlotRecipe = defineSlotRecipe({
    className: "elara-slice-frame",
    slots: [
        "root", "header", "eyebrow", "meta", "body", "footer", "footerLabel", "footerAction",
        "frameEyebrow", "frameEyebrowControls", "frameEyebrowMeta",
        "frameAffordanceIcon",
        "railCluster", "railAffordance", "railTrigger",
        "railAccordion", "railAccordionTrigger", "railAccordionLabel", "railAccordionState", "railAccordionContent", "railLine",
        "railGroupHead", "railGroupIcon", "railGroupLabel", "railGroupCount",
        "railSections", "railSection", "railSectionCaption", "railSectionBody", "railActiveCount",
        "railStack", "railRow", "brushStack",
        "frameBody", "frameFooter", "frameFooterStat", "frameFooterDelta", "framePager",
        "searchPill", "searchKbd", "searchClear",
        "searchCompact", "searchFull", "searchSuggestion", "searchIdentity", "searchLabel", "searchMeta",
        "legendRail", "legendItem", "legendSwatch", "legendLabel", "legendValue",
        "brushAxis", "brushWindow", "brushHandle",
    ],
    base: {
        root: {
            borderWidth: "1px",
            borderColor: "border.strong",
            borderRadius: "4px",
            background: "bg.surface",
            overflow: "hidden",
        },
        header: {
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "{spacing.3}",
            background: "bg.canvas",
            paddingX: "18px",
            paddingY: "12px",
            borderBottomWidth: "1px",
            borderBottomColor: "border.subtle",
        },
        eyebrow: {
            fontFamily: "mono",
            fontSize: "11px",
            fontWeight: "semibold",
            letterSpacing: "0.18em",
            textTransform: "uppercase",
            color: "fg",
            lineHeight: "1",
        },
        meta: {
            fontFamily: "mono",
            fontSize: "11px",
            fontWeight: "medium",
            letterSpacing: "0.12em",
            textTransform: "uppercase",
            color: "fg.muted",
            lineHeight: "1",
        },
        body: {
            paddingX: "18px",
            paddingY: "14px",
            display: "flex",
            flexDirection: "column",
            gap: "{spacing.3}",
        },
        footer: {
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "{spacing.3}",
            background: "bg.canvas",
            paddingX: "18px",
            paddingY: "10px",
            borderTopWidth: "1px",
            borderTopColor: "border.subtle",
        },
        footerLabel: {
            fontFamily: "mono",
            fontSize: "11px",
            fontWeight: "medium",
            letterSpacing: "0.12em",
            textTransform: "uppercase",
            color: "fg.muted",
            lineHeight: "1",
        },
        footerAction: {
            color: "link",
            fontWeight: "medium",
            cursor: "pointer",
            _hover: { textDecoration: "underline", textUnderlineOffset: "2px" },
        },

        // --- Slice.Frame eyebrow ---
        // One reflowing affordance bar + optional meta. One row when it fits
        // (min 44px), grows into stacked labeled rows when it doesn't.
        frameEyebrow: {
            display: "flex",
            alignItems: "flex-start",
            gap: "{spacing.3}",
            minHeight: "44px",
            paddingX: "12px",
            paddingY: "8px",
            background: "bg.surface",
            borderBottomWidth: "1px",
            borderBottomColor: "border.subtle",
        },
        frameEyebrowControls: {
            display: "flex",
            alignItems: "center",
            gap: "{spacing.2}",
            flexWrap: "nowrap",
            minWidth: "0",
            overflow: "hidden",
        },
        frameEyebrowMeta: {
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: "{spacing.2}",
            flexShrink: "0",
        },
        frameAffordanceIcon: {
            width: "14px",
            display: "inline-flex",
            justifyContent: "center",
            flexShrink: "0",
            color: "fg.subtle",
            fontSize: "10px",
        },
        // One form of a rail cluster (#952): its live affordances, each behind
        // its family icon, then the trigger the folded ones collapse into.
        railCluster: {
            display: "inline-flex",
            alignItems: "center",
            gap: "{spacing.3}",
            flex: "none",
        },
        railAffordance: {
            display: "inline-flex",
            alignItems: "center",
            gap: "{spacing.1.5}",
            flexShrink: "0",
        },
        // The folded families' trigger — their summary chips (one terminal
        // chip, or the icon alone, as the cluster folds further) and a caret;
        // on a coarse pointer a 44px tap target from its halo (#346, #1221).
        // A filter chip whose host gives its whole words for its hover
        // (`data-chip-cut`, #1673) cuts its label past 220px with an ellipsis.
        railTrigger: {
            display: "inline-flex",
            alignItems: "center",
            gap: "{spacing.1.5}",
            flexShrink: "0",
            cursor: "pointer",
            "& [data-rail-caret]": { fontSize: "8px", opacity: 0.6 },
            "&[data-chip-cut] > span:first-of-type": { maxWidth: "220px", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
            ...coarseHitArea({ position: true }),
        },
        // The sectioned editor the trigger opens: every family, flat, under its caption.
        railAccordion: { borderWidth: "0", borderRadius: "0", overflow: "visible", minWidth: "0" },
        // Keep the heading's height when its state badge appears or clears.
        railAccordionTrigger: { paddingX: "{spacing.1}", paddingY: "{spacing.2}", gap: "{spacing.2}", minHeight: { base: "{sizes.9}", _coarse: "{sizes.11}" },
            _focusVisible: { outline: "2px solid", outlineColor: "border.focus", outlineOffset: "-2px" } },
        railAccordionLabel: { textStyle: "caption.eyebrow", color: "fg.subtle", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
            "&[data-active]": { color: "brand.fg" } },
        // Applied/Selected shares the chip recipe; this slot only places it.
        railAccordionState: { marginLeft: "auto", flexShrink: "0" },
        railAccordionContent: { paddingX: "{spacing.1}", paddingTop: "{spacing.1}", paddingBottom: "{spacing.3}", minWidth: "0", animation: "none" },
        // A host's chip that rides in the rail, as its one line among the sections (east-workspace#1844, A6-11): the
        // rail's icon slot, then the chip, on a heading's height.
        railLine: { display: "flex", alignItems: "center", gap: "{spacing.1.5}", paddingX: "{spacing.1}", paddingY: "{spacing.1}",
            minHeight: { base: "{sizes.9}", _coarse: "{sizes.11}" }, minWidth: "0" },
        // A group's caption over its fields (#1339): a source of a Slice over
        // several records, then the presets over them — the small mono caps
        // under the fields' own, its icon before it. In a toolbar's row, where
        // the name stands before its group's chips with no box of its own, it
        // takes the row's own line (`toolbar-row.ts`).
        railGroupHead: { display: "flex", alignItems: "center", gap: "{spacing.1.5}", paddingX: "{spacing.1}", paddingTop: "{spacing.3}", paddingBottom: "{spacing.1}",
            color: "fg.subtle", minWidth: "0", "&:first-child": { paddingTop: "{spacing.1}" } },
        railGroupIcon: { ...fontAwesomeSize("10px"), display: "inline-flex", flexShrink: "0" },
        railGroupLabel: { textStyle: "nav.eyebrow", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
            ...ON_TOOLBAR_LINE },
        // Its count at the caption's end (#1358), as a Library tab's count is drawn after its name: lighter,
        // near-untracked tabular figures in the caption's quiet ink, kept whole while the name ellipsizes.
        railGroupCount: { textStyle: "nav.eyebrow", fontWeight: "500", letterSpacing: "0.04em", fontVariantNumeric: "tabular-nums",
            marginLeft: "auto", flexShrink: "0", whiteSpace: "nowrap" },
        railSections: {
            display: "flex",
            flexDirection: "column",
            gap: "{spacing.3}",
        },
        railSection: {
            display: "flex",
            flexDirection: "column",
            gap: "{spacing.1.5}",
        },
        railSectionCaption: {
            textStyle: "caption.eyebrow",
            color: "fg.subtle",
        },
        railSectionBody: {
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "{spacing.1.5}",
            minWidth: "0",
        },
        // The editor head's `N active` — a live count of what narrows.
        railActiveCount: {
            color: "brand.fg",
            fontWeight: "bold",
        },
        // The standalone `Slice.Rail`: its one row, over the brush strip and
        // the legend when they are listed.
        railStack: {
            display: "flex",
            flexDirection: "column",
            gap: "{spacing.1.5}",
            minWidth: "0",
        },
        railRow: {
            display: "flex",
            alignItems: "center",
            minWidth: "0",
        },
        // The rail's brush strip over its formatted scale.
        brushStack: {
            display: "flex",
            flexDirection: "column",
            gap: "2px",
            minWidth: "0",
        },
        frameBody: {
            // The consumer renders here; the frame supplies no padding so the
            // visual owns its own gutters. May wrap; never re-flows the chrome.
            background: "bg.surface",
            minWidth: "0",
        },
        frameFooter: {
            display: "flex",
            alignItems: "center",
            gap: "{spacing.2}",
            height: "38px",
            paddingX: "14px",
            background: "bg.canvas",
            borderTopWidth: "1px",
            borderTopColor: "border.subtle",
            fontFamily: "mono",
            fontSize: "10.5px",
            color: "fg.muted",
            fontVariantNumeric: "tabular-nums",
        },
        frameFooterStat: {
            color: "fg",
            fontWeight: "semibold",
        },
        frameFooterDelta: {
            color: "fg.success",
            fontWeight: "semibold",
        },
        // A paged Table's pager in its footer: the rest of the footer's line, the Pagination's page buttons at the
        // line's end — the room the Pagination reads to draw its strip or, under 360px of it, its readout (#1268).
        framePager: {
            flex: "1",
            minWidth: "0",
            display: "flex",
            justifyContent: "flex-end",
        },

        // Compact search — the closed `.search` pill in the eyebrow's right zone.
        // Magnifier glyph + placeholder + `/` kbd hint; opens the dropdown below.
        // The pill is 28px — the 16px hint in 5px of padding — and the input
        // fills it, so a tap anywhere on the pill but its hint lands in the box.
        // As the slice search's combobox control it takes that control's touch
        // floor, so a coarse pointer makes it a 44px field (#346, #1221).
        searchCompact: { flex: "1 1 240px", minWidth: "0", width: "full", maxWidth: "480px" },
        searchFull: { width: "full", minWidth: "0" },
        searchSuggestion: { display: "flex", gap: "{spacing.3}", alignItems: "baseline", width: "full", minWidth: "0" },
        searchIdentity: { textStyle: "mono.sm", fontWeight: "semibold", flexShrink: "0", minWidth: "6rem", maxWidth: "9rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
        searchLabel: { flex: "1", minWidth: "0", color: "fg", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
        searchMeta: { textStyle: "mono.sm", color: "fg.muted", flexShrink: "0", whiteSpace: "nowrap" },
        searchPill: {
            display: "flex",
            alignItems: "center",
            gap: "{spacing.1.5}",
            paddingX: "10px",
            paddingY: "0",
            minHeight: "28px",
            borderWidth: "1px",
            borderColor: "border.strong",
            borderRadius: "4px",
            background: "bg.surface",
            fontFamily: "mono",
            fontSize: "11px",
            color: "fg.muted",
            // Tasteful focus: the pill border picks up the focus colour when the
            // inner input is focused (border-colour change, no shadow ring).
            transition: "border-color 0.12s ease",
            _focusWithin: { borderColor: "border.focus" },
            cursor: "text",
            width: "100%",
            minWidth: "0",
            "& input": {
                fontFamily: "mono",
                fontSize: "11px",
                // Strip Chakra's default ~40px input box — the pill sets the
                // height, and the input stretches to fill it.
                height: "auto",
                minHeight: "0",
                alignSelf: "stretch",
                lineHeight: "1.2",
                paddingInline: "0",
                paddingBlock: "0",
                background: "transparent",
                border: "none",
                // Reset Chakra's combobox input radius (`--chakra-radii-l2`); the
                // pill container owns the 4px corner, the inner input is square.
                borderRadius: "0",
                outline: "none",
                flex: "1",
                minWidth: "0",
                color: "fg",
                _placeholder: { color: "fg.muted" },
                // Kill Chakra's combobox focus ring on the inner input — the pill
                // container owns the only border; the input stays chromeless.
                _focus: { boxShadow: "none", outline: "none", borderColor: "transparent" },
                _focusVisible: { boxShadow: "none", outline: "none" },
            },
        },
        // The `/` hint and the × clear button share one 16 px box, so the pill
        // keeps its height whether the box is empty or carries a value. The
        // hint's mark is set on the 14 px of room inside its edge, so it starts
        // a whole number of pixels under it (#1636).
        searchKbd: {
            display: "inline-flex",
            alignItems: "center",
            ...oneLineBox(16),
            boxSizing: "border-box",
            paddingX: "5px",
            background: "bg.canvas",
            borderWidth: "1px",
            borderColor: "border.subtle",
            borderRadius: "2px",
            fontSize: "9px",
            fontWeight: "semibold",
            color: "fg.muted",
        },
        // The clear (×) affordance — shown only when the search box carries a
        // value; clicking it empties the input AND the committed search. On a
        // coarse pointer a 44px tap target from its halo (#346, #1221).
        searchClear: {
            "& svg": { fontSize: "{fontSizes.label.sm}" },
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "16px",
            height: "16px",
            borderRadius: "2px",
            color: "fg.muted",
            cursor: "pointer",
            flexShrink: 0,
            transition: "color 0.12s ease, background 0.12s ease",
            _hover: { color: "fg", background: "bg.canvas" },
            ...coarseHitArea({ position: true }),
        },

        // Slice.Legend — bare inline rail beneath a chart (spec `Slice.Legend`):
        // swatch · label · value% · eye, no chip chrome. The per-series swatch
        // colour + on/off opacity are data/state-driven (set inline).
        legendRail: {
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "{spacing.4}",
            paddingX: "14px",
            paddingY: "{spacing.2}",
            fontFamily: "mono",
            fontSize: "10.5px",
            lineHeight: "1",
        },
        legendItem: {
            display: "inline-flex",
            alignItems: "center",
            gap: "{spacing.1.5}",
            background: "transparent",
            border: "none",
            padding: "0",
            cursor: "pointer",
        },
        // Formatted scale beneath the Slice.Rail brush strip (#190):
        // min · ⅓ · ⅔ · max labels, evenly spread under the track.
        brushAxis: {
            display: "flex",
            justifyContent: "space-between",
            fontFamily: "mono",
            fontSize: "9px",
            lineHeight: "1",
            color: "fg.muted",
        },
        // The applied brush window (#192) — grabbable: dragging it slides the
        // whole window, width preserved. The cursor IS the affordance; the
        // wash opacity is context-driven (set inline per surface).
        brushWindow: {
            position: "absolute",
            top: "0",
            bottom: "0",
            background: "accent.brand",
            borderRadius: "4px",
            cursor: "grab",
        },
        // Invisible edge-resize hot zones centred on each window bound (#192),
        // 2×BRUSH_HANDLE_PX wide — must stay in lockstep with brush-math's
        // hit-test geometry.
        brushHandle: {
            position: "absolute",
            top: "0",
            bottom: "0",
            width: "20px",
            transform: "translateX(-50%)",
            cursor: "ew-resize",
        },
        legendSwatch: {
            width: "14px",
            height: "3px",
            borderRadius: "1px",
        },
        legendLabel: {
            fontWeight: "semibold",
            color: "fg",
        },
        legendValue: {
            fontVariantNumeric: "tabular-nums",
            fontWeight: "medium",
            color: "fg.muted",
        },
    },
});
