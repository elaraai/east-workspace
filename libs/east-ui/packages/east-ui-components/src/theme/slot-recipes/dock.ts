/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Dock slot recipe — the design system's docked pane, as the Studio spec
 * draws its palette and inspector. Expanded, the pane has one row: its tab
 * row, the mono caps labels — each with any count after it, in the quiet ink
 * — with the open tab underlined in ink, and the collapse control where the
 * rail's stands (`data-dock-control` on a pane that collapses), so it never
 * moves as the pane collapses or expands: at the row's start on a sidebar
 * pinned to the start, else at its end, at the middle of the rail's width
 * (`--dock-rail`, the renderer's geometry) — 8px in from the pane's outer edge
 * at the design system's 44px rail, and on its own panel a pixel less inside
 * its border — open or on the rail. A press on the row's own room collapses
 * the pane, as a press anywhere on the rail expands it, so both show they take
 * one (`data-toggles` on the row); a pane that never collapses, and a phone's
 * drawer's head, take none, and a name on such a row is no control. A row its tabs don't fit folds them (#1210): its counts leave
 * the row (`data-fold` on the tab list), then its trailing tabs go into the
 * `+n` menu's trigger (`tabMore`), drawn as a tab is; a lone open tab that
 * still doesn't fit (`data-squeezed`) shrinks, its name cut short with an
 * ellipsis. Collapsed, the rail: a bar holding the expand control, then the
 * icon tile, the count, any mark, the label and the detail, read down the rail — the
 * tile and the count in the brand while the pane is active, as the
 * inspector's are while a tile is selected — and under them what the pane's
 * host lists there (`railBody`, #2092): the rest of the rail, scrolling with
 * no scrollbar, which would take a third of it. While its host's placeholder
 * stands in for its bodies (`data-dock-settling`, a hand test, 8 Dec 2026)
 * the open body has no height and is laid out not at all
 * (`content-visibility: hidden`): what it holds keeps its layout, and hears
 * no width move until it shows again. A body that holds a head's band that
 * pins (`PinnedBand`) keeps what comes into view clear of it, by a scroll
 * padding of the band's cover. The recipe carries the static chrome;
 * the size along the collapse axis and the animated transition are
 * data-driven and set inline by the renderer.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { coarseHitArea } from "../../style/hit-area.js";
import { oneLineBox } from "../one-line-box.js";
import { PINNED_BAND_COVER } from "./pinnedBand.js";

/** The control: a 28px square. */
const CONTROL = "28px";

/**
 * How far a sidebar's control stands in from the edge its pane pins to — half of what its rail leaves beside it, so it
 * stands at the rail's middle, on the rail's bar and on the open row alike: 8px at the design system's 44px rail. The
 * rail's width is the renderer's geometry (`--dock-rail`).
 */
export const CONTROL_INSET = `calc((var(--dock-rail, 44px) - ${CONTROL}) / 2)`;

/** The same on a pane's own panel, whose 1px border stands outside it. */
export const CONTROL_INSET_CARD = `calc((var(--dock-rail, 44px) - ${CONTROL}) / 2 - 1px)`;

/** The mono caps voice of a pane's tabs and its rail label. */
const CAPS = {
    fontFamily: "mono",
    fontSize: "10.5px",
    fontWeight: "600",
    letterSpacing: "0.14em",
    lineHeight: "normal",
    textTransform: "uppercase",
} as const;

export const dockSlotRecipe = defineSlotRecipe({
    className: "elara-dock",
    slots: ["root", "header", "tabs", "tabList", "tab", "tabLabel", "tabCount", "tabMore", "toggle", "body", "railBar", "rail", "iconTile", "badge", "railMark", "railLabel", "railDetail", "railBody"],
    base: {
        root: {
            display: "flex",
            flexDirection: "column",
            borderWidth: "1px",
            borderColor: "border.subtle",
            borderRadius: "{radii.md}",
            background: "bg.surface",
            overflow: "hidden",
            minWidth: 0,
            minHeight: 0,
            /* A pane inside a host's frame keeps only the rule toward the
             * content it serves. */
            "&[data-surface=shell]": { borderWidth: "0", borderRadius: "0" },
            "&[data-surface=shell][data-orientation=horizontal][data-side=start]": { borderRightWidth: "1px" },
            "&[data-surface=shell][data-orientation=horizontal][data-side=end]": { borderLeftWidth: "1px" },
            "&[data-surface=shell][data-orientation=vertical][data-side=start]": { borderBottomWidth: "1px" },
            "&[data-surface=shell][data-orientation=vertical][data-side=end]": { borderTopWidth: "1px" },
            /* A collapsed tray lays its rail along the row. */
            "&[data-collapsed][data-orientation=vertical]": { flexDirection: "row" },
        },
        /* The pane's one row: its tabs, and the collapse control at the end — or, on a sidebar pinned to the start, at its
         * start. As tall as the rail's bar, with tabs or none: the control stands at one height open or collapsed. */
        header: {
            display: "flex",
            alignItems: "stretch",
            gap: "20px",
            minHeight: "44px",
            paddingLeft: "{spacing.4}",
            paddingRight: "{spacing.2}",
            borderBottomWidth: "1px",
            borderBottomColor: "border.subtle",
            flexShrink: 0,
            /* A row that takes no press says so: its name is no control. */
            cursor: "default",
            "&[data-toggles]": { cursor: "pointer" },
            "[data-dock-control=start] > &": { paddingLeft: CONTROL_INSET, paddingRight: "{spacing.4}" },
            "[data-orientation=horizontal][data-dock-control=end] > &": { paddingRight: CONTROL_INSET },
            /* On its own panel, in from the panel's outer edge as far as on the rail: a pixel less inside its border. */
            "[data-surface=card][data-dock-control=start] > &": { paddingLeft: CONTROL_INSET_CARD },
            "[data-surface=card][data-orientation=horizontal][data-dock-control=end] > &": { paddingRight: CONTROL_INSET_CARD },
            /* A phone's drawer's head: padded 0 4 0 20, the designer's. */
            "[data-frame-drawer] &": { paddingLeft: "20px", paddingRight: "{spacing.1}" },
        },
        /* The tabs and the `+n` menu: the room the row leaves beside the
         * collapse control, whatever the tabs take — what the fold measures. */
        tabs: {
            display: "flex",
            alignItems: "stretch",
            gap: "20px",
            flex: "1 1 0",
            minWidth: 0,
        },
        tabList: {
            display: "flex",
            gap: "20px",
            minWidth: 0,
        },
        tab: {
            ...CAPS,
            display: "flex",
            alignItems: "center",
            gap: "7px",
            flexShrink: 0,
            height: "43px",
            padding: "0",
            background: "transparent",
            border: "none",
            borderBottomWidth: "2px",
            borderBottomStyle: "solid",
            borderBottomColor: "transparent",
            color: "fg.subtle",
            whiteSpace: "nowrap",
            cursor: "pointer",
            _hover: { color: "fg" },
            _focusVisible: { outline: "none", boxShadow: "focus" },
            "&[data-selected]": { color: "fg", borderBottomColor: "fg" },
            /* The open tab alone beside the menu, and still too wide: it shrinks. */
            "&[data-squeezed]": { flexShrink: 1, minWidth: 0 },
            /* The label as the pane's only tab is a name, not a control: pressed, it is the row's. */
            "span&": { cursor: "inherit" },
        },
        tabLabel: {
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
        },
        /* What a tab holds, counted after its label: lighter, near-untracked
         * tabular figures in the quiet ink, open or not. A folded row keeps
         * it in the tab's name, off the row. */
        tabCount: {
            fontWeight: "500",
            letterSpacing: "0.04em",
            fontVariantNumeric: "tabular-nums",
            color: "fg.subtle",
            "[data-fold] &": {
                position: "absolute",
                width: "1px",
                height: "1px",
                margin: "-1px",
                padding: "0",
                overflow: "hidden",
                clip: "rect(0, 0, 0, 0)",
                whiteSpace: "nowrap",
                borderWidth: "0",
            },
        },
        /* The `+n` menu's trigger: the folded tabs' count, drawn as a tab is. */
        tabMore: {
            ...CAPS,
            display: "flex",
            alignItems: "center",
            gap: "5px",
            flexShrink: 0,
            height: "43px",
            padding: "0",
            background: "transparent",
            border: "none",
            borderBottomWidth: "2px",
            borderBottomStyle: "solid",
            borderBottomColor: "transparent",
            color: "fg.subtle",
            whiteSpace: "nowrap",
            cursor: "pointer",
            _hover: { color: "fg" },
            _focusVisible: { outline: "none", boxShadow: "focus" },
            "& svg": { fontSize: "8px", opacity: 0.7 },
        },
        toggle: {
            flexShrink: 0,
            alignSelf: "center",
            display: "grid",
            placeItems: "center",
            width: CONTROL,
            height: CONTROL,
            padding: "0",
            background: "transparent",
            border: "none",
            borderRadius: "{radii.md}",
            color: "fg.subtle",
            fontSize: "11px",
            cursor: "pointer",
            transitionProperty: "background, color",
            transitionDuration: "{durations.fast}",
            transitionTimingFunction: "{easings.out}",
            _hover: { background: "bg.subtle", color: "fg" },
            _focusVisible: { outline: "none", boxShadow: "focus" },
            /* Ending its open row, it stands at the row's end whatever the row holds before it. */
            "[data-dock-control=end] > [data-dock-row] > &": { marginLeft: "auto" },
            /* Beside the step to the whole body (`data-dock-widen`, a hand test, 8 Dec 2026): 4px from it, the row's gap less 16. */
            "[data-dock-row] > & + &": { marginLeft: "-16px" },
            "[data-dock-control=end] > [data-dock-row] > & + &": { marginLeft: "-16px" },
            /* Touch hit target (#350). */
            ...coarseHitArea({ position: true }),
            /* A phone's drawer (`BuilderFrame`): its collapse a 44px square, as the strip's tabs are. */
            "[data-frame-drawer] &": { width: "44px", height: "43px", fontSize: "14px" },
        },
        body: {
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            overflow: "auto",
            display: "flex",
            flexDirection: "column",
            "&[hidden]": { display: "none" },
            /* Holding a head's band that pins (`PinnedBand`): what comes into view — a field Tab or a form brings there —
             * stops clear of it, its cover the body's scroll padding; and what the body holds is a stacking context of its
             * own, so the band stands over the form and under nothing outside the body. */
            "&:has([data-pinned-band])": { scrollPaddingTop: PINNED_BAND_COVER, isolation: "isolate" },
            /* Under its host's placeholder while the pane's geometry moves: no height, and not laid out at all — what it
             * holds hears no width move until it shows. */
            "&[data-dock-settling]": { contentVisibility: "hidden", flex: "none", height: "0", overflow: "hidden" },
        },
        /* The rail's head: the expand control, alone on its bar, where the open row's collapse control stands — atop a
         * sidebar's rail, at the middle of the rail's width (a pixel less inside a panel's border); at the end of a tray's
         * collapsed row, 8px from it, on a bar as tall as the tray's rail — its rule the rail's whole height — which holds
         * the control in the open row's 44px at its top. */
        railBar: {
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-start",
            height: "44px",
            paddingLeft: CONTROL_INSET,
            flexShrink: 0,
            cursor: "pointer",
            borderBottomWidth: "1px",
            borderBottomColor: "border.subtle",
            "[data-surface=card][data-orientation=horizontal] > &": { paddingLeft: CONTROL_INSET_CARD },
            "[data-orientation=horizontal][data-side=end] > &": { justifyContent: "flex-end", paddingLeft: "0", paddingRight: CONTROL_INSET },
            "[data-surface=card][data-orientation=horizontal][data-side=end] > &": { paddingLeft: "0", paddingRight: CONTROL_INSET_CARD },
            "[data-orientation=vertical] > &": {
                alignSelf: "stretch",
                alignItems: "flex-start",
                width: "44px",
                height: "auto",
                justifyContent: "flex-end",
                paddingTop: `calc((44px - ${CONTROL}) / 2)`,
                paddingLeft: "0",
                paddingRight: "{spacing.2}",
                borderBottomColor: "transparent",
                borderLeftWidth: "1px",
                borderLeftColor: "border.subtle",
            },
        },
        /* The rest of the rail — the whole of it expands the pane. */
        rail: {
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "{spacing.3}",
            paddingY: "14px",
            color: "fg.muted",
            cursor: "pointer",
            transitionProperty: "background",
            transitionDuration: "{durations.fast}",
            transitionTimingFunction: "{easings.out}",
            _hover: { background: "bg.panel" },
            "[data-orientation=vertical] > &": { flexDirection: "row", paddingY: "0", paddingX: "14px" },
        },
        iconTile: {
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            width: "30px",
            height: "30px",
            borderRadius: "{radii.sm}",
            background: "bg.subtle",
            color: "fg.muted",
            fontSize: "12px",
            "[data-active] > &": { background: "bg.brand.subtle", color: "brand.solid" },
        },
        /* The count: a one-line box (#1638), 18px in its edge with its figures
         * on the 16px of room inside. The theme's line of 1.5 is 15px, which the
         * box centred half a pixel under its edge. */
        badge: {
            display: "block",
            maxWidth: "calc(100% - 4px)",
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            flexShrink: 0,
            ...oneLineBox(18),
            paddingX: "5px",
            borderWidth: "1px",
            borderColor: "border.strong",
            borderRadius: "{radii.sm}",
            fontFamily: "mono",
            fontSize: "10px",
            fontWeight: "600",
            fontVariantNumeric: "tabular-nums",
            color: "fg.muted",
            "[data-active] > &": { borderColor: "brand.solid", background: "bg.brand.subtle", color: "brand.fg" },
        },
        /* A mark after the badge — what the collapsed pane holds that needs a look — in its tone's ink. */
        railMark: {
            display: "inline-flex",
            flexShrink: 0,
            fontSize: "14px",
            "&[data-tone=warning]": { color: "status.warn" },
            "&[data-tone=danger]": { color: "status.neg" },
        },
        railLabel: {
            ...CAPS,
            writingMode: "vertical-rl",
            /* Strong secondary ink, `--ink-2`. */
            color: "fg.strong",
            whiteSpace: "nowrap",
            "[data-orientation=vertical] &": { writingMode: "horizontal-tb" },
        },
        /* What the pane shows now — the inspector's selected tile — muted
         * until the pane is active. */
        railDetail: {
            writingMode: "vertical-rl",
            maxHeight: "340px",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            fontSize: "12px",
            fontWeight: "600",
            lineHeight: "normal",
            color: "fg.subtle",
            "[data-active] > &": { color: "fg" },
            "[data-orientation=vertical] &": { writingMode: "horizontal-tb", maxHeight: "none", maxWidth: "340px" },
        },
        /* What a pane lists on its rail: the room under the label, from edge to edge, to the rail's foot. */
        railBody: {
            flex: "1 1 0",
            minHeight: 0,
            minWidth: 0,
            width: "100%",
            marginBottom: "-14px",
            overflowY: "auto",
            overflowX: "hidden",
            scrollbarWidth: "none",
            "&::-webkit-scrollbar": { display: "none" },
            "[data-orientation=vertical] &": { width: "auto", height: "100%", marginBottom: "0", marginRight: "-14px", overflowX: "auto", overflowY: "hidden" },
        },
    },
});
