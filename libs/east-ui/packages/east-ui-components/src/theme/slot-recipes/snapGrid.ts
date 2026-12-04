/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * SnapGrid slot recipe — the 12-column snap grid of tiles (#989), and the
 * builder's canvas over it (#990).
 *
 * The root is the SnapGrid's frame: it never grows past its host, and a grid
 * wider than it — one at a design width — scrolls within it. The grid stacks
 * the rows with a row gap, and each row is a 12-column grid whose cells take
 * their spans (`--snap-grid-span`), continuing on a line below when their spans
 * pass 12. The grid's width picks the spans a tile takes — CSS container
 * queries, so the renderer measures nothing: under 480px every tile takes the
 * full width, from 480px a span under 6 takes 6 and any other 12
 * (`--snap-grid-span-medium`), and from 960px the span declared. A framed tile is
 * paper with a strong rule and its content clipped, with no header strip; a
 * bare tile draws nothing around its content. The SnapGrid draws no outer
 * border — the host draws the panel around it.
 *
 * A wireframe is the page's miniature, so its cells keep their declared spans
 * at any width: each is an outline, exactly as tall as its declared height,
 * and an auto-height cell — with no content drawn to size it — as tall as the
 * wireframe's row. It draws no frame of its own: its host frames it, as a
 * Library gallery card's media does, and it fills its host's height. A
 * wireframe of no cells is the blank page — a band over the body, each dashed,
 * an empty slot.
 *
 * The canvas (#990) is the builder's: every tile at its declared span on the
 * sunken panel, the column ruler above the rows and the column bands behind
 * them, a gap cell above each row (a drop there makes a new row), each tile an
 * outer placement box holding its frame, its handles and the insertion lines a
 * drag beside it draws, and the end zone under the last row. Its values are
 * the mock's builder markup, in theme tokens. A drag's indicators show only on
 * the cell the drag layer marks active, so they are drawn and hidden by CSS
 * alone; the shared candidate and active frames give way to them, and the
 * shared ⊘ refusal stays.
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
 * reading order, as the grid lays a page out under 480px.
 *
 * A tile that reaches down the grid (#1868) joins the rows it reaches into a
 * run (`run`): one grid of the 12 columns and its lines, each of its cells at
 * the place the renderer's layout gives it, through the variables
 * `--snap-grid-column`, `--snap-grid-columns`, `--snap-grid-line` and
 * `--snap-grid-lines` (`runCell`, a page's; `runTile`, the canvas's). A cell
 * that reaches (`data-snap-grid-reach`) stretches down its lines and takes no
 * part in how tall they are. Under 960px a page's run lays its cells out as
 * its rows would be — each row's first cell starting its line
 * (`data-snap-grid-first`), at the medium spans or the full width — and a cell
 * that reached stands at its own height there (`--snap-grid-height`,
 * `--snap-grid-least`). On the canvas each row of a run is the drop cell its
 * tiles stand over (`runFrame`), the gap above it in the run's row gap
 * (`runGap`), and while a drag is under way the run's tiles take no pointer.
 * A row no reach joins is drawn as it always was: every slot here is merged
 * into a run's elements alone, so no other element's styles change.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { CONFLICT_RING } from "../conflict-ring.js";
import { centredLine, oneLineBox } from "../one-line-box.js";
import { TOOLBAR_WORDS_LINE } from "../toolbar-row.js";

/** The shared drag stages the canvas's own indicators replace — the candidate and active frames and the active wash. */
const OWN_INDICATORS = {
    "&[data-drag-cell][data-drop-valid]:not([data-drop-active]):not([data-drop-invalid])::before": { borderStyle: "none" },
    "&[data-drag-cell][data-drop-active]:not([data-drop-invalid])::before": { borderStyle: "none" },
    "&[data-drag-cell][data-drop-active]:not([data-drop-invalid])": { background: "transparent" },
} as const;

/** A brand line with the "+" badge on it — beside a tile, between rows. */
const INDICATOR = {
    position: "absolute",
    display: "none",
    alignItems: "center",
    gap: "{spacing.2}",
    pointerEvents: "none",
    zIndex: 2,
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
    // Held to a least height — a stretched tile's (`natural.ts`): its content has no height of its own, so the tile adds
    // its least height to its row's, never what it holds, and its content fills whatever height the row leaves it.
    "&[data-least-height] > *": { flexBasis: "0" },
} as const;

/** The toolbar's mono micro-labels — the grid chip and the saved time. */
const MICRO_LABEL = {
    fontFamily: "mono",
    fontSize: "9.5px",
    fontWeight: "600",
    letterSpacing: "0.12em",
    textTransform: "uppercase",
    whiteSpace: "nowrap",
} as const;

/** Track templates where every line before the last takes its own height and the last takes any height left. */
function fillTrackRules(attr: string, max = 16): Record<string, { gridTemplateRows: string }> {
    const out: Record<string, { gridTemplateRows: string }> = {};
    for (let n = 1; n <= max; n++) {
        out[`&[${attr}='${n}']`] = {
            gridTemplateRows: n === 1 ? "minmax(auto, 1fr)" : `repeat(${n - 1}, auto) minmax(auto, 1fr)`,
        };
    }
    return out;
}

/**
 * The last row or run of a filling grid: takes any vertical room left in its
 * frame, keeping every line before its last at its own height so only the last
 * line grows — one rule per responsive tier on a page, and one on the canvas.
 */
const FILL_LAST_TRACKS = {
    "&[data-snap-grid-last]": {
        flex: "1 0 auto",
        ...fillTrackRules("data-snap-grid-lines"),
        "@container (min-width: 960px)": fillTrackRules("data-snap-grid-lines-wide"),
        "@container (min-width: 480px) and (max-width: 959.98px)": fillTrackRules("data-snap-grid-lines-medium"),
        "@container (max-width: 479.98px)": fillTrackRules("data-snap-grid-lines-narrow"),
    },
} as const;

export const snapGridSlotRecipe = defineSlotRecipe({
    className: "elara-snap-grid",
    slots: [
        "root", "grid", "row", "cell", "blankBand", "blankBody",
        "editor", "column",
        "selectionBar", "selectionIcon", "selectionName", "selectionMeta", "selectionEmpty", "selectionHint", "pageHead",
        "chip", "saved", "readout", "divider",
        "viewport", "canvas", "ruler", "rulerMark", "bands", "band", "rows", "gap", "gapLine",
        "tile", "frame", "handle", "tileBadge", "tileBar", "tileAction", "insertBefore", "insertAfter", "rule", "badge", "edgeBefore", "edgeAfter", "stackLine", "guide",
        "endZone", "endZoneBox", "endZoneRest", "endZoneDragging", "endZoneTarget", "ghost",
        "run", "runCell", "runTile", "runFrame", "runGap", "runInsertBefore", "runInsertAfter",
    ],
    base: {
        root: {
            maxWidth: "100%",
            minWidth: 0,
            overflowX: "auto",
            "&[data-fill-last-row]": {
                flex: "1 0 auto",
                display: "flex",
                flexDirection: "column",
            },
        },
        grid: {
            containerType: "inline-size",
            display: "flex",
            flexDirection: "column",
            gap: "{spacing.3}",
            "[data-fill-last-row] > &": { flex: "1 0 auto" },
        },
        row: {
            position: "relative",
            display: "grid",
            gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
            columnGap: "{spacing.3}",
            rowGap: "{spacing.3}",
            ...OWN_INDICATORS,
            ...FILL_LAST_TRACKS,
        },
        cell: {
            gridColumn: "span var(--snap-grid-span)",
            minWidth: 0,
            alignSelf: "start",
            display: "flex",
            flexDirection: "column",
            "&[data-align='center']": { alignSelf: "center" },
            "&[data-align='stretch']": { alignSelf: "stretch" },
            ...TILE_BODY,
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
            "&[data-fill-last-row]": { display: "flex", flexDirection: "column" },
        },
        canvas: {
            position: "relative",
            display: "flex",
            flexDirection: "column",
            gap: "10px",
            paddingX: "{spacing.4}",
            paddingBottom: "{spacing.4}",
            bg: "bg.panel",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "border.strong",
            borderRadius: "10px",
            "[data-fill-last-row] > &": { flex: "1 0 auto", width: "100%", boxSizing: "border-box" },
        },
        ruler: {
            flex: "none",
            display: "grid",
            gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
            columnGap: "{spacing.3}",
            height: "{spacing.6}",
        },
        // A column's number, on a whole line of 14px centred in the 22px under its mark's 2px rule (#1638): 1.5 of its
        // 9.5px face is 14.25px, which started it at a fraction of a pixel under the rule.
        rulerMark: {
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderTopWidth: "2px",
            borderTopStyle: "solid",
            borderTopColor: "border.strong",
            fontFamily: "mono",
            fontSize: "9.5px",
            lineHeight: centredLine(22, 14),
            fontWeight: "400",
            color: "fg.subtle",
            "&[data-on]": { borderTopColor: "brand.solid", color: "brand.fg", fontWeight: "600" },
        },
        // Behind the rows and the end zone: below the ruler and its gap, down to the panel's foot.
        bands: {
            position: "absolute",
            left: "{spacing.4}",
            right: "{spacing.4}",
            top: "34px",
            bottom: "0",
            display: "grid",
            gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
            columnGap: "{spacing.3}",
            pointerEvents: "none",
        },
        band: {
            bg: "bg.subtle",
        },
        rows: {
            position: "relative",
            display: "flex",
            flexDirection: "column",
            userSelect: "none",
            "[data-fill-last-row] > [data-snap-grid-canvas] > &": { flex: "1 0 auto" },
        },
        // The gap between rows, and the narrower one above the first — each a place a drop makes a new row.
        gap: {
            flex: "none",
            position: "relative",
            height: "{spacing.3}",
            "&[data-first]": { height: "6px" },
            ...OWN_INDICATORS,
        },
        gapLine: {
            ...INDICATOR,
            left: "0",
            right: "0",
            top: "50%",
            height: "{spacing.5}",
            marginTop: "-10px",
            "[data-first] > &": { top: "0" },
            [`${TAKEN}:not([data-snap-grid-drop='none']) > &`]: { display: "flex" },
        },
        tile: {
            position: "relative",
            gridColumn: "span var(--snap-grid-span)",
            minWidth: 0,
            alignSelf: "start",
            cursor: "grab",
            touchAction: "none",
            outline: "none",
            transitionProperty: "opacity",
            transitionDuration: "fast",
            transitionTimingFunction: "out",
            "&[data-align='center']": { alignSelf: "center" },
            "&[data-align='stretch']": { alignSelf: "stretch" },
            // The drag layer dims a moved tile's origin.
            "&[data-dragging]": { cursor: "grabbing" },
            // Selected: a 1px `--ink` outline, 4px out (#1672, BLD-3).
            "&[data-selected]": { outlineWidth: "1px", outlineStyle: "solid", outlineColor: "fg", outlineOffset: "4px" },
            // On a stacked canvas, as a phone shows the page: the full width, and nothing to drag.
            "[data-stacked] &": { gridColumn: "1 / -1", cursor: "default" },
        },
        frame: {
            height: "100%",
            display: "flex",
            flexDirection: "column",
            ...TILE_BODY,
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
            "&[data-handle='top-left']": { left: "-9px", top: "-9px" },
            "&[data-handle='top-right']": { right: "-9px", top: "-9px" },
            "&[data-handle='bottom-left']": { left: "-9px", bottom: "-9px" },
            "&[data-handle='both']": { right: "-9px", bottom: "-9px", cursor: "nwse-resize" },
            "&[data-handle='span']": {
                right: "-9px", top: "50%", transform: "translateY(-50%)", width: "8px", height: "30px", borderRadius: "sm", cursor: "ew-resize",
            },
            "&[data-handle='height']": {
                left: "50%", bottom: "-9px", transform: "translateX(-50%)", width: "30px", height: "8px", borderRadius: "sm", cursor: "ns-resize",
            },
        },
        // The selected tile's name and span — `Revenue by month · 8/12` — on `--ink`, 8 over its top edge from the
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
        // A drop in a row's top or bottom band makes a new row above or below it.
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
        // A drop under a tile beside adjacent spanning visual(s) (#1868): sits directly below the target tile(s) across the
        // columns the new sub-row will occupy.
        stackLine: {
            ...INDICATOR,
            left: "var(--snap-grid-stack-left, 0px)",
            width: "var(--snap-grid-stack-width, 100%)",
            top: "var(--snap-grid-stack-top, 100%)",
            marginTop: "-4px",
            height: "{spacing.5}",
            [`${TAKEN}[data-snap-grid-drop='stack'] > &`]: { display: "flex" },
        },
        guide: {
            position: "absolute",
            left: "-8px",
            right: "-8px",
            marginTop: "-1px",
            borderTopWidth: "1px",
            borderTopStyle: "dashed",
            borderTopColor: "brand.solid",
            pointerEvents: "none",
            zIndex: 2,
        },
        endZone: {
            flex: "none",
            position: "relative",
            paddingTop: "{spacing.3}",
            "&[data-snap-grid-fill]": { flex: "1 0 auto" },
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
            [`[data-snap-grid-drop='end']${TAKEN} ~ [data-snap-grid-end] > &`]: {
                borderColor: "brand.solid", bg: "bg.brand.subtle", color: "brand.fg",
            },
            [`[data-snap-grid-run]:has(> [data-snap-grid-drop='end']${TAKEN}) ~ [data-snap-grid-end] > &`]: {
                borderColor: "brand.solid", bg: "bg.brand.subtle", color: "brand.fg",
            },
        },
        // The end zone's words: at rest, while a drag can land, and while a
        // drop there — or under the last row — would make a new row. The two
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
            [`[data-snap-grid-drop='end']${TAKEN} ~ [data-snap-grid-end] > * > &`]: { display: "none" },
            [`[data-snap-grid-run]:has(> [data-snap-grid-drop='end']${TAKEN}) ~ [data-snap-grid-end] > * > &`]: { display: "none" },
        },
        endZoneTarget: {
            "--fa-width": "auto",
            display: "none",
            alignItems: "center",
            gap: "{spacing.1.5}",
            [`${TAKEN}:not([data-snap-grid-drop='none']) > * > &`]: { display: "inline-flex" },
            [`[data-snap-grid-drop='end']${TAKEN} ~ [data-snap-grid-end] > * > &`]: { display: "inline-flex" },
            [`[data-snap-grid-run]:has(> [data-snap-grid-drop='end']${TAKEN}) ~ [data-snap-grid-end] > * > &`]: { display: "inline-flex" },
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

        // ── Rows a reach joins (#1868) ──────────────────────────────────
        // A run: one grid of the 12 columns and its lines, its gaps a row's own.
        run: {
            position: "relative",
            display: "grid",
            gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
            columnGap: "{spacing.3}",
            rowGap: "{spacing.3}",
            ...FILL_LAST_TRACKS,
        },
        // A page's cell in a run, merged over `cell`: at its place; one that reaches stretches down its lines and takes no
        // part in how tall they are, its own height and alignment given way.
        runCell: {
            gridColumn: "var(--snap-grid-column) / span var(--snap-grid-columns)",
            gridRow: "var(--snap-grid-line) / span var(--snap-grid-lines)",
            "&[data-snap-grid-reach]": { alignSelf: "stretch", contain: "size" },
        },
        // A tile of the canvas in a run, merged over `tile`: as a page's cell is. While a drag is under way it takes no
        // pointer, so a drag rests on the frame of its row under it.
        runTile: {
            gridColumn: "var(--snap-grid-column) / span var(--snap-grid-columns)",
            gridRow: "var(--snap-grid-line) / span var(--snap-grid-lines)",
            "&[data-snap-grid-reach]": { alignSelf: "stretch", contain: "size" },
            "[data-snap-grid-run][data-snap-grid-dragging] > &": { pointerEvents: "none" },
        },
        // A row of a run on the canvas, merged over `row`: the drop cell its tiles stand over, across the 12 columns and
        // down the row's lines, drawn before them.
        runFrame: {
            gridColumn: "1 / -1",
            gridRow: "var(--snap-grid-line) / span var(--snap-grid-lines)",
        },
        // The gap above a row of a run, merged over `gap`: the run's row gap over the row's frame, where a drop makes a new
        // row as between two rows.
        runGap: {
            position: "absolute",
            left: "0",
            right: "0",
            bottom: "100%",
        },
        // A tile's insertion lines in a run, merged over `insertBefore` and `insertAfter`: shown while its row's frame —
        // beside it, not around it — takes the drag.
        runInsertBefore: {
            [`[data-snap-grid-run]:has(> [data-snap-grid-frame]${TAKEN}) > [data-snap-grid-insert='before'] > &`]: { display: "flex" },
        },
        runInsertAfter: {
            [`[data-snap-grid-run]:has(> [data-snap-grid-frame]${TAKEN}) > [data-snap-grid-insert='after'] > &`]: { display: "flex" },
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
                    "@container (max-width: 479.98px)": { gridColumn: "1 / -1" },
                    "@container (min-width: 480px) and (max-width: 959.98px)": { gridColumn: "span var(--snap-grid-span-medium)" },
                },
                // Under 960px a run lays its cells out as its rows would be, each row's first starting its line; a cell
                // that reached stands in its own row's place, at its own height, aligned as it says.
                runCell: {
                    "@container (max-width: 479.98px)": { gridColumn: "1 / -1", gridRow: "auto" },
                    "@container (min-width: 480px) and (max-width: 959.98px)": {
                        gridColumn: "span var(--snap-grid-span-medium)",
                        gridRow: "auto",
                        "&[data-snap-grid-first]": { gridColumn: "1 / span var(--snap-grid-span-medium)" },
                    },
                    "@container (max-width: 959.98px)": {
                        "&[data-snap-grid-reach]": {
                            contain: "none",
                            alignSelf: "start",
                            height: "var(--snap-grid-height, auto)",
                            minHeight: "var(--snap-grid-least, auto)",
                        },
                        "&[data-snap-grid-reach][data-align='center']": { alignSelf: "center" },
                        "&[data-snap-grid-reach][data-align='stretch']": { alignSelf: "stretch" },
                    },
                },
            },
            // The page library's thumbnail: outlined boxes, closer together
            // than a page's tiles, filling the host that frames them; the
            // blank page's empty slots dashed.
            wireframe: {
                root: { flex: "1", display: "flex", flexDirection: "column" },
                grid: { flex: "1", gap: "5px" },
                row: { columnGap: "3px", rowGap: "5px" },
                cell: {
                    "&[data-auto-height]": { minHeight: "{spacing.6}" },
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
                // A run in miniature, at a page's gaps in it; a cell that reaches is as tall as its lines, whatever it is.
                run: { columnGap: "3px", rowGap: "5px" },
                runCell: { "&[data-snap-grid-reach]": { minHeight: "0" } },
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
