/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * SnapGrid slot recipe — a page of tiles laid out as rows and columns that nest,
 * on a px grid (#989, #1962), and the builder's canvas over it (#990).
 *
 * The root is the SnapGrid's frame: it never grows past its host, and a page
 * wider than it — one at a design width — scrolls within it. The renderer lays
 * the page out (`layout.ts`) and sets each box's size, which this recipe reads:
 * `--snap-grid-w` and `--snap-grid-h`, a node's box — its visible size and the
 * gap — and on the canvas `--snap-grid-x` and `--snap-grid-y`, where it stands
 * in the page; `--snap-grid-gap`, the gap; and `--snap-grid-ox` and
 * `--snap-grid-oy`, the page's margin in its room. A group (`row`) is a box
 * laying its children out across or down (`data-direction`); a tile (`cell`) is
 * its box less the gap, half the gap each side, so its edges, its outline, its
 * handles and its lines stand where its tile is seen. One column (`data-stacked`,
 * L8) stacks the tiles in reading order, each the full width, its height its
 * content's. A framed tile is paper with a strong rule and its content
 * clipped, with no header strip; a bare tile draws nothing around its content.
 * The SnapGrid draws no outer border — the host draws the panel around it.
 *
 * A wireframe is the page's miniature: each tile an outline at its box, its
 * width a part of its group's and its height the renderer's, scaled. It draws
 * no frame of its own: its host frames it, as a Library gallery card's media
 * does, and it fills its host's height. A wireframe of no cells is the blank
 * page — a band over the body, each dashed, an empty slot.
 *
 * The canvas (#990) is the builder's: the page on the sunken panel, the grid's
 * cells behind it (`bands`) — its lines half a gap inside the page's box and a
 * cell apart from there, so every tile's visible edge lies on one (L3) — each
 * node at its place in the page's box (`rows`,
 * the one cell a drag rests on), each tile a placement box holding its frame,
 * its handles and the insertion lines a drag beside it draws, and over the room
 * of a page of no tiles the end zone. Its values are the mock's builder markup, in theme
 * tokens. A drag's indicators show only on the cell the drag layer marks
 * active, so they are drawn and hidden by CSS alone; the shared candidate and
 * active frames give way to them, and the shared ⊘ refusal stays. A drop's mark
 * — its line and its "+" — stands over everything in the page: every tile, and
 * the selected tile's outline, handles, badge and bar; a tile's content keeps
 * its own stacking inside its frame.
 *
 * The canvas is the builder's frame (#995), laid out by the shared
 * `builderFrame` recipe's frame (#1125) — the toolbar row, the panes and main
 * are its. This recipe draws the canvas's own: its bordered panel around the
 * frame (the `card` surface), and in main the sunken column that holds the
 * selection bar over the grid panel, and between them a band of what the host
 * draws over the grid (`pageHead`, #1673) — the selection bar's height and
 * rule. The toolbar's own items — the grid chip,
 * the saved time and the width readout — are the mock's toolbar markup; its
 * zoom is the shared `stepper` and its design widths the shared `seg` strip
 * (#996), each icon the strip's (`data-seg-icon`). At a phone's design width
 * the canvas stands stacked (`data-stacked`): every tile the full width, in
 * reading order, as a page lays out under 480px.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { CONFLICT_RING } from "../conflict-ring.js";
import { oneLineBox } from "../one-line-box.js";
import { TOOLBAR_WORDS_LINE } from "../toolbar-row.js";

/** The shared drag stages the canvas's own indicators replace — the candidate and active frames and the active wash. */
const OWN_INDICATORS = {
    "&[data-drag-cell][data-drop-valid]:not([data-drop-active]):not([data-drop-invalid])::before": { borderStyle: "none" },
    "&[data-drag-cell][data-drop-active]:not([data-drop-invalid])::before": { borderStyle: "none" },
    "&[data-drag-cell][data-drop-active]:not([data-drop-invalid])": { background: "transparent" },
} as const;

/**
 * A brand line with the "+" badge on it — beside a tile, between rows. Over everything in the page: the tiles and their
 * content, the selected node's handles, badge and bar (3), and the drag layer's own stage overlay (4) and ⊘ badge (5).
 */
const INDICATOR = {
    position: "absolute",
    display: "none",
    alignItems: "center",
    gap: "{spacing.2}",
    pointerEvents: "none",
    zIndex: 6,
} as const;

/** Where a drop is taken, and not refused — the stage every indicator shows on. */
const TAKEN = "[data-drop-active]:not([data-drop-invalid])";

/**
 * A tile's content takes the tile's height: its own when the tile has none,
 * and the tile's — taller or shorter — when it has one. So a plot that fills a
 * sized box draws at that box's height in an auto tile, and grows and shrinks
 * with a height drag, as the mock's tile body does.
 */
const TILE_BODY = {
    "& > *": { flex: "1 1 auto", minHeight: "0" },
} as const;

/**
 * Bound scrollable component tiles (tables, decks, virtual lists) whose height
 * is their content's (`data-auto-height`) at 400 px so large developer
 * component tables scroll inside their tile instead of stretching the page
 * unboundedly, matching scrollable Studio visuals (#1963).
 */
const AUTO_SCROLL_CAP = {
    "&[data-auto-height]:has([data-table-scroll], [data-deck-cards], [data-virtual-rows])": {
        maxHeight: "400px",
    },
} as const;

/** A tile's visible size and place in its box (L3): the box less the gap, half the gap each side. */
const TILE_BOX = {
    flex: "none",
    boxSizing: "border-box",
    width: "calc(var(--snap-grid-w) - var(--snap-grid-gap))",
    height: "calc(var(--snap-grid-h) - var(--snap-grid-gap))",
    margin: "calc(var(--snap-grid-gap) / 2)",
} as const;

/** The selected tile's — or group's — outline: a 1px `--ink` outline, 4px out (#1672, BLD-3). */
const SELECTED = { outlineWidth: "1px", outlineStyle: "solid", outlineColor: "fg", outlineOffset: "4px" } as const;

/** The toolbar's mono micro-labels — the grid chip and the saved time. */
const MICRO_LABEL = {
    fontFamily: "mono",
    fontSize: "9.5px",
    fontWeight: "600",
    letterSpacing: "0.12em",
    textTransform: "uppercase",
    whiteSpace: "nowrap",
} as const;

export const snapGridSlotRecipe = defineSlotRecipe({
    className: "elara-snap-grid",
    slots: [
        "root", "grid", "row", "cell", "blankBand", "blankBody",
        "editor", "column",
        "selectionBar", "selectionIcon", "selectionName", "selectionMeta", "selectionEmpty", "selectionHint", "selectionStacked", "pageHead",
        "chip", "saved", "readout", "divider",
        "viewport", "canvas", "bands", "rows",
        "tile", "frame", "handle", "tileBadge", "tileBar", "tileAction", "insertBefore", "insertAfter", "rule", "badge", "edgeBefore", "edgeAfter", "stackLine",
        "endZone", "endZoneBox", "endZoneRest", "endZoneDragging", "endZoneTarget", "ghost",
    ],
    base: {
        // The frame takes the room its host gives it, which the page is laid out to (L9).
        // A responsive page lays out inside its room without spawning a horizontal scrollbar;
        // a page pinned to an explicit design width (`data-fixed-width`) scrolls within it.
        root: {
            maxWidth: "100%",
            minWidth: 0,
            overflowX: "hidden",
            "&[data-fixed-width]": { overflowX: "auto" },
            flex: "1 0 auto",
            display: "flex",
            flexDirection: "column",
        },
        // The page in its room, at its margin.
        grid: {
            flex: "1 0 auto",
            display: "flex",
            flexDirection: "column",
            paddingInlineStart: "var(--snap-grid-ox, 0px)",
            paddingTop: "var(--snap-grid-oy, 0px)",
        },
        // A group: its box, its children across or down in it.
        row: {
            position: "relative",
            flex: "none",
            display: "flex",
            flexDirection: "row",
            alignItems: "flex-start",
            boxSizing: "border-box",
            minWidth: 0,
            width: "var(--snap-grid-w)",
            height: "var(--snap-grid-h)",
            "&[data-direction='down']": { flexDirection: "column" },
            // On the canvas each node stands at its place in the page's box, a group at its children's visible extent, as
            // a tile is: so a selected group's outline, handles and lines stand where its tiles are seen.
            "[data-snap-grid-rows] > &": {
                ...TILE_BOX,
                position: "absolute",
                left: "var(--snap-grid-x)",
                top: "var(--snap-grid-y)",
            },
            "&[data-selected]": SELECTED,
        },
        // A tile of a page: its box less the gap; in one column, the full width, its height its content's.
        cell: {
            ...TILE_BOX,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            ...TILE_BODY,
            ...AUTO_SCROLL_CAP,
        },

        // ── The builder's canvas (#990) and its frame (#995) ────────────
        // What holds the builder frame (#1125): the panel the `card` surface borders.
        editor: {
            display: "flex",
            flexDirection: "column",
            minWidth: 0,
            minHeight: 0,
        },
        // The sunken column in the frame's main: the selection bar over the grid panel.
        column: {
            flex: "1",
            display: "flex",
            flexDirection: "column",
            minWidth: 0,
            minHeight: 0,
            bg: "bg.subtle",
        },
        // The selection bar: the selected tile's icon, name and meta.
        selectionBar: {
            flex: "none",
            display: "flex",
            alignItems: "center",
            gap: "10px",
            height: "44px",
            paddingInlineStart: "{spacing.4}",
            paddingInlineEnd: "{spacing.2}",
            borderBottomWidth: "1px",
            borderBottomStyle: "solid",
            borderBottomColor: "border.subtle",
            bg: "bg.panel",
        },
        selectionIcon: {
            flex: "none",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "{spacing.6}",
            height: "{spacing.6}",
            borderRadius: "sm",
            bg: "bg.brand.subtle",
            color: "brand.solid",
            fontSize: "10.5px",
        },
        selectionName: {
            flex: "none",
            fontSize: "13px",
            fontWeight: "600",
            color: "fg",
            whiteSpace: "nowrap",
        },
        selectionMeta: {
            minWidth: 0,
            fontFamily: "mono",
            fontSize: "10.5px",
            color: "fg.subtle",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
        },
        selectionEmpty: {
            ...MICRO_LABEL,
            flex: "none",
            letterSpacing: "0.14em",
            color: "fg.subtle",
        },
        selectionHint: {
            fontSize: "12.5px",
            color: "fg.subtle",
            whiteSpace: "nowrap",
        },
        selectionStacked: {
            marginInlineStart: "auto",
            flex: "none",
            fontFamily: "mono",
            fontSize: "10.5px",
            color: "fg.subtle",
            whiteSpace: "nowrap",
        },
        // What the host draws over the grid (#1673): a band under the selection bar, its height and rule, the content
        // at its middle — a toolbar row's 28px in its 44.
        pageHead: {
            flex: "none",
            display: "flex",
            alignItems: "center",
            minWidth: 0,
            minHeight: "44px",
            paddingInline: "{spacing.4}",
            paddingBlock: "{spacing.2}",
            borderBottomWidth: "1px",
            borderBottomStyle: "solid",
            borderBottomColor: "border.subtle",
            bg: "bg.panel",
        },
        // The toolbar's own items: the grid chip, the saved time, the width
        // readout and the rule before the history.
        // The grid chip: a one-line box (#1638), 20 tall in its edge, its words on the 18px of room inside.
        chip: {
            ...MICRO_LABEL,
            display: "inline-flex",
            alignItems: "center",
            ...oneLineBox(20),
            paddingX: "7px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "border.subtle",
            borderRadius: "sm",
            color: "fg.muted",
        },
        // The saved time and the readout stand in the row with no box of their own: each on the row's line, so the time
        // stands as the grid chip's words do and the readout as the zoom's figure beside it does.
        saved: {
            ...MICRO_LABEL,
            lineHeight: TOOLBAR_WORDS_LINE,
            color: "fg.success",
        },
        readout: {
            fontFamily: "mono",
            fontSize: "11px",
            lineHeight: TOOLBAR_WORDS_LINE,
            color: "fg.subtle",
            whiteSpace: "nowrap",
        },
        divider: {
            flex: "none",
            width: "1px",
            height: "18px",
            bg: "border.strong",
        },
        viewport: {
            flex: "1",
            minWidth: 0,
            minHeight: 0,
            overflow: "auto",
            padding: "{spacing.4}",
            outline: "none",
            display: "flex",
            flexDirection: "column",
        },
        // The panel the page is laid out in: the viewport's room, which the page fills (L9), and the grid's gap.
        canvas: {
            "--snap-grid-gap": "20px",
            position: "relative",
            flex: "1 0 auto",
            width: "100%",
            boxSizing: "border-box",
            display: "flex",
            flexDirection: "column",
            bg: "bg.panel",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "border.strong",
            borderRadius: "10px",
        },
        // Behind the page's nodes, over the page's box (so at its margin in its room): the grid's cells, its first line
        // half a gap inside the box's edge on each axis and a cell apart from there. A node's box is a whole number of
        // cells from the page's corner and its tile half a gap inside it, so every tile's visible edge is a line (L3).
        bands: {
            position: "absolute",
            inset: "0",
            pointerEvents: "none",
            backgroundImage: "linear-gradient(to right, {colors.bg.subtle} 1px, transparent 1px), linear-gradient(to bottom, {colors.bg.subtle} 1px, transparent 1px)",
            backgroundSize: "20px 20px",
            backgroundPosition: "calc(var(--snap-grid-gap) / 2) calc(var(--snap-grid-gap) / 2)",
        },
        // The page's box, at its margin in the panel: the one cell a drag rests on, every node at its place in it. In
        // one column, the tiles in reading order, each half a gap inside the page's width, as a page draws them (L3, L8).
        rows: {
            position: "relative",
            flex: "none",
            boxSizing: "border-box",
            width: "var(--snap-grid-w)",
            height: "var(--snap-grid-h)",
            marginInlineStart: "var(--snap-grid-ox, 0px)",
            marginTop: "var(--snap-grid-oy, 0px)",
            userSelect: "none",
            "&[data-stacked]": {
                display: "flex",
                flexDirection: "column",
                width: "auto",
                height: "auto",
                margin: "0",
            },
            ...OWN_INDICATORS,
        },
        // A tile of the canvas: at its place in the page's box, its box less the gap.
        tile: {
            ...TILE_BOX,
            position: "absolute",
            left: "var(--snap-grid-x)",
            top: "var(--snap-grid-y)",
            minWidth: 0,
            cursor: "grab",
            touchAction: "none",
            outline: "none",
            transitionProperty: "opacity",
            transitionDuration: "fast",
            transitionTimingFunction: "out",
            // The drag layer dims a moved tile's origin.
            "&[data-dragging]": { cursor: "grabbing" },
            // Selected: a 1px `--ink` outline, 4px out (#1672, BLD-3).
            "&[data-selected]": SELECTED,
            // On a stacked canvas, as a phone shows the page: in reading order, the full width, and nothing to drag.
            "[data-stacked] &": { position: "relative", left: "auto", top: "auto", width: "auto", height: "auto", cursor: "default" },
        },
        // Its content's own stacking stays inside it, under a drop's mark (INDICATOR).
        frame: {
            height: "100%",
            display: "flex",
            flexDirection: "column",
            isolation: "isolate",
            ...TILE_BODY,
            ...AUTO_SCROLL_CAP,
            borderRadius: "10px",
            transitionProperty: "border-color, box-shadow",
            transitionDuration: "normal",
            transitionTimingFunction: "out",
            "&[data-frame]": {
                bg: "bg.surface",
                borderWidth: "1px",
                borderStyle: "solid",
                borderColor: "border.strong",
                overflow: "hidden",
            },
            // A draft a check refuses — the Sheet's and the Plan's marks: an
            // edge takes the valence base, never its text step.
            "[data-incomplete] > &": { borderColor: "status.warn" },
            "[data-invalid] > &": { borderColor: "status.neg" },
            // A tile holding a conflict not yet chosen: the warn ring at its frame's edge, under the selection's outline.
            "[data-conflict] > &": { boxShadow: CONFLICT_RING },
        },
        // A resize handle, on the selection's outline (#1672, BLD-3): the surface inside 1px of `--ink`, as the outline is.
        // Its span's is an 8 × 30 pill at the middle of the tile's end, a pixel past its frame; its height's the same
        // pill along its foot; a corner's a 9px square on the outline's corner.
        handle: {
            position: "absolute",
            zIndex: 3,
            width: "9px",
            height: "9px",
            boxSizing: "border-box",
            bg: "bg.surface",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "fg",
            borderRadius: "2px",
            "&[data-handle='top-left']": { display: "none", pointerEvents: "none" },
            "&[data-handle='top-right']": { display: "none", pointerEvents: "none" },
            "&[data-handle='bottom-left']": { display: "none", pointerEvents: "none" },
            "&[data-handle='both']": { right: "-9px", bottom: "-9px", cursor: "nwse-resize" },
            "&[data-handle='span']": {
                right: "-9px", top: "50%", transform: "translateY(-50%)", width: "8px", height: "30px", borderRadius: "sm", cursor: "ew-resize",
            },
            "&[data-handle='height']": {
                left: "50%", bottom: "-9px", transform: "translateX(-50%)", width: "30px", height: "8px", borderRadius: "sm", cursor: "ns-resize",
            },
        },
        // The selected tile's name and sizes — `Revenue by month · 66% × 320 px` — on `--ink`, 8 over its top edge from the
        // outline's start (#1672, BLD-3): an 18px one-line box with no edge, mono 10 / 600, padded 0 6.
        tileBadge: {
            position: "absolute",
            bottom: "calc(100% + 8px)",
            left: "-4px",
            zIndex: 3,
            display: "inline-block",
            maxWidth: "calc(100% - 96px)",
            ...oneLineBox(18, 0),
            paddingInline: "6px",
            borderRadius: "sm",
            bg: "bg.inverse",
            color: "fg.inverse",
            fontFamily: "mono",
            fontSize: "label.sm",
            fontWeight: "600",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            pointerEvents: "none",
        },
        // Its toolbar at the other end of that edge: Edit, Duplicate and Remove.
        tileBar: {
            position: "absolute",
            bottom: "calc(100% + 8px)",
            right: "-4px",
            zIndex: 3,
            display: "flex",
            gap: "{spacing.1}",
        },
        tileAction: {
            width: "22px",
            height: "22px",
            display: "grid",
            placeItems: "center",
            padding: "0",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "border.strong",
            borderRadius: "sm",
            bg: "bg.surface",
            color: "fg.muted",
            // An even mark in the even 20px inside its edge.
            fontSize: "10px",
            cursor: "pointer",
            _hover: { bg: "bg.subtle", color: "fg" },
            "&[data-danger]": { _hover: { color: "fg.danger" } },
        },
        insertBefore: {
            ...INDICATOR,
            top: "0",
            bottom: "0",
            left: "-16px",
            width: "{spacing.5}",
            flexDirection: "column",
            [`${TAKEN} > [data-snap-grid-insert='before'] > &`]: { display: "flex" },
        },
        insertAfter: {
            ...INDICATOR,
            top: "0",
            bottom: "0",
            right: "-16px",
            width: "{spacing.5}",
            flexDirection: "column",
            [`${TAKEN} > [data-snap-grid-insert='after'] > &`]: { display: "flex" },
        },
        rule: {
            flex: "1",
            borderColor: "brand.solid",
            borderStyle: "solid",
            borderWidth: "0",
            "[data-snap-grid-insert-line] > &": { borderLeftWidth: "1px" },
            "[data-snap-grid-gap-line] > &": { borderTopWidth: "1px" },
        },
        badge: {
            flex: "none",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "{spacing.5}",
            height: "{spacing.5}",
            borderRadius: "sm",
            bg: "brand.solid",
            color: "bg.surface",
            fontSize: "9px",
        },
        // A drop at the page's top or foot: a row across the page above or below it (L11).
        edgeBefore: {
            ...INDICATOR,
            left: "0",
            right: "0",
            top: "-16px",
            height: "{spacing.5}",
            [`${TAKEN}[data-snap-grid-drop='before'] > &`]: { display: "flex" },
        },
        edgeAfter: {
            ...INDICATOR,
            left: "0",
            right: "0",
            bottom: "-16px",
            height: "{spacing.5}",
            [`${TAKEN}[data-snap-grid-drop='after'] > &`]: { display: "flex" },
        },
        // A drop above or below a node (L11): across it, at the middle of the gap on that side.
        stackLine: {
            ...INDICATOR,
            left: "var(--snap-grid-stack-left, 0px)",
            width: "var(--snap-grid-stack-width, 100%)",
            top: "var(--snap-grid-stack-top, 100%)",
            marginTop: "-10px",
            height: "{spacing.5}",
            [`${TAKEN}[data-snap-grid-drop='stack'] > &`]: { display: "flex" },
        },
        // Over the room of a page of no tiles, inside the panel's edges: what to do there, a drop target as the room is.
        endZone: {
            flex: "none",
            position: "relative",
            paddingTop: "{spacing.3}",
            paddingX: "{spacing.4}",
            paddingBottom: "{spacing.4}",
            ...OWN_INDICATORS,
        },
        endZoneBox: {
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            height: "{spacing.16}",
            borderWidth: "1px",
            borderStyle: "dashed",
            borderColor: "border.strong",
            borderRadius: "10px",
            fontFamily: "mono",
            fontSize: "10.5px",
            fontWeight: "600",
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            color: "fg.subtle",
            transitionProperty: "background, border-color",
            transitionDuration: "fast",
            transitionTimingFunction: "out",
            "[data-drop-valid] > &": { borderColor: "brand.solid", color: "brand.solid" },
            [`${TAKEN}:not([data-snap-grid-drop='none']) > &`]: { borderColor: "brand.solid", bg: "bg.brand.subtle", color: "brand.fg" },
        },
        // The end zone's words: at rest, while a drag can land, and while a
        // drop there would land the page's first tile. The two
        // under a drag lead with Font Awesome's caret, in their words' ink and
        // size, its own width, not Font Awesome's fixed 1.25em (#1263).
        endZoneRest: {
            "[data-drop-valid] > * > &": { display: "none" },
        },
        endZoneDragging: {
            "--fa-width": "auto",
            display: "none",
            alignItems: "center",
            gap: "{spacing.1.5}",
            "[data-drop-valid] > * > &": { display: "inline-flex" },
            [`${TAKEN}:not([data-snap-grid-drop='none']) > * > &`]: { display: "none" },
        },
        endZoneTarget: {
            "--fa-width": "auto",
            display: "none",
            alignItems: "center",
            gap: "{spacing.1.5}",
            [`${TAKEN}:not([data-snap-grid-drop='none']) > * > &`]: { display: "inline-flex" },
        },
        // What follows the pointer: a one-line box (#1638), 32 tall in its edge, its name on the 30px of room inside.
        ghost: {
            display: "inline-flex",
            alignItems: "center",
            paddingInline: "{spacing.3}",
            ...oneLineBox(32),
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "brand.solid",
            borderRadius: "md",
            bg: "bg.surface",
            fontSize: "body",
            fontWeight: "600",
            color: "fg",
            whiteSpace: "nowrap",
        },

    },
    variants: {
        variant: {
            tiles: {
                cell: {
                    "&[data-frame]": {
                        bg: "bg.surface",
                        borderWidth: "1px",
                        borderStyle: "solid",
                        borderColor: "border.strong",
                        borderRadius: "10px",
                        overflow: "hidden",
                    },
                    // One column (L8): the full width, its height its content's — a fixed one the renderer's.
                    "[data-stacked] > &": { width: "auto", height: "auto" },
                },
            },
            // The page library's thumbnail: outlined boxes, closer together
            // than a page's tiles, filling the host that frames them; the
            // blank page's empty slots dashed.
            wireframe: {
                root: { flex: "1", display: "flex", flexDirection: "column" },
                grid: { flex: "1", gap: "5px" },
                cell: {
                    bg: "bg.surface",
                    borderWidth: "1px",
                    borderStyle: "solid",
                    borderColor: "border.strong",
                    borderRadius: "2px",
                },
                blankBand: {
                    flexShrink: "0",
                    height: "12px",
                    bg: "bg.surface",
                    borderWidth: "1px",
                    borderStyle: "dashed",
                    borderColor: "border.strong",
                    borderRadius: "2px",
                },
                blankBody: {
                    flex: "1",
                    minHeight: "{spacing.6}",
                    bg: "bg.surface",
                    borderWidth: "1px",
                    borderStyle: "dashed",
                    borderColor: "border.strong",
                    borderRadius: "2px",
                },
            },
        },
        // The editing canvas's frame (#995): its own bordered panel, or none
        // inside a host's.
        surface: {
            card: {
                editor: {
                    borderWidth: "1px",
                    borderStyle: "solid",
                    borderColor: "border.strong",
                    borderRadius: "10px",
                    overflow: "hidden",
                },
            },
            shell: {},
        },
    },
    defaultVariants: { variant: "tiles", surface: "card" },
});
