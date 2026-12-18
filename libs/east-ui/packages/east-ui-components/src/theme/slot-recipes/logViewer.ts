/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * LogViewer slot recipe — a task's log as e3-ui-components' log view draws it:
 * a dark band holding the stdout/stderr tabs, the search with its match count
 * and chevrons, and Copy, over the log's dark surface, its lines numbered in
 * a mono face and the search's matches marked, the current one strongest. The
 * band and the surface make one card, inset in the view.
 *
 * The card is dark in both colour modes, and it is the dark theme that makes
 * it so: the view's root is Chakra's `Theme` with `appearance="dark"`, so
 * every colour named here, and every control in the band (the tabs, the
 * search box, the buttons), reads its dark value whatever the page's mode.
 * So the colours are the dark theme's paper and ink: the band on `bg.canvas`,
 * the log on `surface.log.dark` (the gray the dark theme's `bg.surface` is),
 * its text `fg`, its labels `fg.subtle`. Never `bg.inverse` / `fg.inverse`:
 * they are the Stamp's and the Tooltip's, and turn light in a dark page.
 *
 * `data-bare` (on the root and the surface) is a view whose host draws its
 * controls (#1209): no band, and the surface fills the view edge to edge,
 * with no inset, corners or border, for the host's frame to hold.
 */

import { defineSlotRecipe } from "@chakra-ui/react";

export const logViewerSlotRecipe = defineSlotRecipe({
    className: "elara-log-viewer",
    slots: [
        "root", "band", "tabList", "trigger", "search", "searchInput", "count",
        "bandButton", "body", "surface", "line", "gutter", "text", "match",
        "newLogs", "newLogsBadge",
    ],
    base: {
        root: {
            height: "100%",
            display: "flex",
            flexDirection: "column",
            padding: "{spacing.4}",
            "&[data-bare]": { padding: "0" },
        },
        /* The card's top: the tabs at the start, the search and Copy at the end. */
        band: {
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "{spacing.2}",
            flexShrink: 0,
            paddingX: "{spacing.3}",
            paddingY: "{spacing.2}",
            background: "bg.canvas",
            borderTopRadius: "{radii.md}",
        },
        tabList: {
            borderBottom: "none",
        },
        trigger: {
            color: "fg.subtle",
            _selected: { color: "fg" },
        },
        search: {
            display: "flex",
            alignItems: "center",
            gap: "{spacing.1}",
        },
        /* A well in the band: the log's own paper. */
        searchInput: {
            background: "bg.surface",
            border: "none",
            color: "fg",
            width: "min(150px, 40vw)",
            _placeholder: { color: "fg.subtle" },
        },
        /* "3/17" beside the search. */
        count: {
            fontSize: "{fontSizes.body.sm}",
            color: "fg.subtle",
            minWidth: "50px",
            textAlign: "center",
        },
        bandButton: {
            color: "fg.subtle",
            _hover: { color: "fg" },
        },
        body: {
            position: "relative",
            flex: "1",
            minHeight: 0,
        },
        /* The scrolling log, the card's bottom. */
        surface: {
            layerStyle: "surface.log.dark",
            height: "100%",
            overflow: "auto",
            borderBottomRadius: "{radii.md}",
            borderTopWidth: "0",
            fontFamily: "mono",
            fontSize: "{fontSizes.body.lg}",
            color: "fg",
            "&[data-bare]": { borderRadius: "0", borderWidth: "0" },
        },
        /* Hover steps one paper on, as a row's does. */
        line: {
            display: "flex",
            paddingX: "{spacing.3}",
            paddingY: "2px",
            _hover: { background: "bg.canvas" },
        },
        /* The line's number, outside a selection of the text. */
        gutter: {
            color: "fg.subtle",
            minWidth: "50px",
            textAlign: "right",
            marginRight: "{spacing.3}",
            userSelect: "none",
            flexShrink: 0,
        },
        text: {
            whiteSpace: "pre",
            wordBreak: "break-all",
            flex: "1",
        },
        /* A search match: the warn base mixed into the log's paper, strong
         * enough to find on a dark surface, its text the log's own.
         * `data-current`, the one the chevrons are on, is the base itself with
         * the paper as its text. */
        match: {
            background: "color-mix(in oklch, {colors.status.warn} 30%, transparent)",
            color: "fg",
            borderRadius: "2px",
            "&[data-current]": {
                background: "status.warn",
                color: "bg.surface",
                outline: "2px solid",
                outlineColor: "status.warn",
            },
        },
        /* "New logs", over the log's foot while the view is scrolled up. */
        newLogs: {
            position: "absolute",
            bottom: "{spacing.3}",
            right: "{spacing.3}",
            cursor: "pointer",
        },
        newLogsBadge: {
            display: "flex",
            alignItems: "center",
            gap: "{spacing.2}",
            paddingX: "{spacing.3}",
            paddingY: "{spacing.1}",
            borderRadius: "{radii.full}",
            boxShadow: "md",
        },
    },
});
