/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Plan recipe's CHROME — the frame, the horizon brush, the ruler, the
 * focus bar, the diagnostics, the runs of rows not drawn yet, and the
 * canvas-wide overlays (the cursor hairline and chip, the element overlay
 * body). The toolbar band is the Plan's `BuilderFrame`'s (#1193); its items
 * wear the shared parts' recipes — the record rail's summary its own (#1344).
 * Its footer is every builder's (`builderFooter`, east-workspace#1748).
 * The library's tabs over a source of the rail take the shared Library
 * pane's body (`libraryPane`). The now line and its chip are the shared time part's
 * (`../time/now.ts`, #1148), merged into the recipe beside this one.
 *
 * One part of the Plan slot recipe (`../plan.ts`, #817), over semantic tokens
 * and the canvas's geometry variables (e3-ui-components' `plan/geometry.ts`).
 *
 * @packageDocumentation
 */

import { timeRulerBase, timeHeaderText } from "../time/axis.js";
import { schedulePaneBase } from "../schedule-pane.js";
import type { SystemStyleObject } from "@chakra-ui/react";
import { centredCapitals } from "../../face-capitals.js";
import { centredLine } from "../../one-line-box.js";
import { planElementFocus, planRowFocus } from "./focus.js";

/**
 * A ruler's height and its bands' (#1638): for a time scale two bands, the ruler twice as tall and a pixel; for a
 * number's or an ordinal's one band, the ruler's own height less its rule — a band the ruler's whole height ran a
 * pixel under the rule, and centred the caption and the ticks half a pixel low. The canvas's ruler and a phone's
 * (`narrowRuler`) both stand at it.
 */
export const RULER_BANDS = {
    height: "var(--plan-ruler-h)",
    "&[data-time]": { height: "calc(2 * var(--plan-ruler-h) + 1px)" },
    "--time-ruler-row-h": "var(--plan-ruler-h)",
    "&:not([data-time])": { "--time-ruler-row-h": "calc(var(--plan-ruler-h) - 1px)" },
} satisfies SystemStyleObject;

/** The slots this part styles. */
export const shellSlots = [
    "root", "frame", "body", "header", "brushTrack", "brushRow",
    "brushCaption", "brushMeta", "brushPending", "horizonLens", "ruler", "rulerTrack", "rulerRow", "rulerTick", "rulerLabel", "focusBar",
    "focusBack", "focusCaption", "diagnostic", "rowDiagnostic", "partError", "diagnostics",
    "diagnosticChip", "chipIcon", "runBand", "runRow", "runGutter", "runPlot", "windowRetry",
    "cursorLine", "cursorChip", "elementOverlay", "elementOverlayBody", "foldLevels", "libraryPane", "libraryPending",
    "barLegend", "barLegendTitle", "barLegendItems", "barLegendItem", "barLegendSwatch",
] as const;

/** Their base styles. */
export const shellBase = {
    root: {
        display: "flex",
        flexDirection: "column",
        background: "bg.surface",
        width: "100%",
        minWidth: 0,
        fontVariantNumeric: "tabular-nums",
    },
    body: {
        outline: "none", position: "relative", width: "100%", minWidth: 0, flex: "none",
        "&[data-plan-bounded]": { display: "flex", flexDirection: "column", flex: "1", minHeight: 0 },
    },
    header: { background: "bg.surface" },
    brushTrack: { minWidth: 0 },
    // ── The Plan's frame (#1193): what wraps its `BuilderFrame`, carrying
    // the canvas's geometry variables, which the canvas, the toolbar's
    // items and the footer all read. A Plan that declares no bound adds no
    // box of its own; one that does is that box, at the declared height,
    // and the frame fills it ──
    frame: {
        display: "contents",
        "&[data-plan-bound]": { display: "flex", flexDirection: "column", width: "100%", minWidth: 0, minHeight: 0 },
    },
    // ── Horizon brush band (32px): caption in the gutter, strip in the plot ──
    brushRow: {
        display: "grid",
        alignItems: "stretch",
        height: "var(--plan-brush-h)",
        background: "bg.surface",
        borderBottomWidth: "1px",
        borderBottomColor: "border.subtle",
    },
    // The gutter caption of a header band — the ruler's, the horizon's — in
    // the header row's one style (#949): mono 10 / 600, uppercase, label ink.
    // The horizon's meta line sits 4 below it (#1438).
    brushCaption: {
        ...timeHeaderText,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "flex-start",
        gap: "4px",
        padding: "0 12px",
        borderRightWidth: "1px",
        borderRightColor: "border.subtle",
        whiteSpace: "nowrap",
        overflow: "hidden",
    },
    // The horizon's meta line (#1438): its largest bucket and the period its
    // bars count by, `max 1,559 items / mo` — mono 10 / 500 in the subtle ink —
    // or, with nothing in the horizon, `no data` in italic 400.
    brushMeta: {
        fontFamily: "mono",
        fontSize: "10px",
        fontWeight: "medium",
        letterSpacing: "normal",
        textTransform: "none",
        lineHeight: "1",
        color: "fg.subtle",
        "&[data-empty]": { fontStyle: "italic", fontWeight: "normal" },
    },
    // The horizon's track while its sources' span is read (#1398, CL1): the
    // Skeleton's static fill in the strip's place, inset as the strip's bars
    // are — the row holds its height, so nothing below moves as the span lands.
    brushPending: {
        alignSelf: "center",
        height: "18px",
        marginInline: "12px",
        background: "bg.subtle",
    },
    // The horizon's lens (#949): two hairlines from the window the strip has
    // selected, on the strip's own scale, down to the plot's edges — the grid
    // below is that window, magnified, so the two scales never read as one.
    horizonLens: {
        display: "block",
        width: "100%",
        height: "var(--plan-lens-h)",
        overflow: "visible",
        pointerEvents: "none",
        "& line": { stroke: "border.strong", strokeWidth: "1px" },
    },
    // ── Ruler (28px): tick band under the brush, sticky with the header ──
    ruler: {
        display: "grid",
        alignItems: "stretch",
        ...RULER_BANDS,
        background: "bg.panel",
        borderBottomWidth: "1px",
        borderBottomColor: "border.strong",
        // The cursor readout and the NOW chip are absolutely positioned on
        // the track and centred on their instant, so against the last
        // column half a chip hangs past the track's right edge — and an
        // absolutely-positioned child still counts toward an ancestor's
        // scrollable width. That half-chip flashed a horizontal scrollbar
        // across the whole canvas as the pointer crossed the final column.
        // The band is fixed-height chrome and nothing in it is ever meant
        // to escape, so clip it. `clip` rather than `hidden`: this must not
        // become a scroll container of its own. (The row plot already
        // clips for the same reason — see `plot`.)
        overflow: "clip",
    },
    rulerTrack: { position: "relative", minWidth: 0, overflow: "clip" },
    ...timeRulerBase,
    // Two-band time ruler (#1818): keep period names at the top of the upper band and day/tick headers
    // (MON, WED) at the bottom of the lower band so chips centred on the seam never cover either row.
    rulerTick: {
        ...timeRulerBase.rulerTick,
        boxSizing: "border-box",
        "[data-slot='ruler'][data-time] [data-plan-ruler='units'] > &": {
            alignItems: "flex-start",
            paddingTop: "3px",
        },
        "[data-slot='ruler'][data-time] [data-plan-ruler='ticks'] > &": {
            alignItems: "flex-end",
            paddingBottom: "3px",
        },
    },
    rulerLabel: {
        ...timeRulerBase.rulerLabel,
        "[data-slot='ruler'][data-time] &": { lineHeight: "12px" },
    },
    // The focus band (`Plan links.html`, #1258) — a band between the header
    // and the body, 32 tall on the band paper: `← All rows` as a link at its
    // start, the focus's caption at its end. The ruler NEVER moves for it.
    focusBar: {
        height: "32px",
        boxSizing: "border-box",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "8px",
        padding: "0 20px",
        background: "bg.canvas",
        borderBottomWidth: "1px",
        borderBottomColor: "border.subtle",
    },
    // `← All rows` — a link button: the body face at 12.5 / 500, in the link ink, on a whole line of 19px centred
    // in the band's 31px over its rule (#1638).
    focusBack: {
        height: "20px",
        display: "inline-flex",
        alignItems: "center",
        gap: "8px",
        padding: 0,
        border: "none",
        borderRadius: "sm",
        background: "none",
        fontFamily: "body",
        fontSize: "body.sm",
        lineHeight: centredLine(31, 19),
        fontWeight: "medium",
        color: "link",
        whiteSpace: "nowrap",
        cursor: "pointer",
        flexShrink: 0,
        "&:hover": { color: "link.hover" },
        ...planElementFocus,
    },
    // The caption — mono 10 / 600, the label tracking, uppercase, the label ink.
    focusCaption: {
        minWidth: 0,
        fontFamily: "mono",
        fontSize: "label.sm",
        fontWeight: "semibold",
        letterSpacing: "label",
        textTransform: "uppercase",
        color: "fg.subtle",
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
    },
    // A canvas that cannot draw says WHY, in the body's own frame — the one
    // case left is a window it cannot resolve. Everything a ROW or a
    // WINDOW can get wrong stays with that row or window (#811).
    diagnostic: {
        padding: "20px",
        fontFamily: "mono",
        fontSize: "10px",
        color: "fg.subtle",
    },
    // A row whose instants ride another arm than the axis (#811) — it
    // keeps its gutter and its place, and its plot says why it draws
    // nothing, over the 45° hatch the canvas already speaks for "no data
    // here" (warn-tinted: this is the data's fault, not an absence).
    rowDiagnostic: {
        position: "absolute",
        inset: 0,
        display: "flex",
        alignItems: "center",
        padding: "0 10px",
        minWidth: 0,
        overflow: "hidden",
        fontFamily: "mono",
        fontSize: "10px",
        fontWeight: "medium",
        color: "{colors.status.warn}",
        whiteSpace: "nowrap",
        textOverflow: "ellipsis",
        backgroundImage:
            "repeating-linear-gradient(45deg, transparent 0 3px, color-mix(in srgb, {colors.status.warn} 12%, transparent) 3px 4px)",
        // A 16px strip keeps the hatch — the message would not fit.
        "&[data-ctx]": { color: "transparent" },
    },
    // A part that could not render (#811) — one line naming it, where the
    // part would have been. In a row's plot (or a card body) it fills the
    // cell the marks would have filled; in an overlay it is the body.
    partError: {
        display: "flex",
        alignItems: "center",
        padding: "6px 10px",
        minWidth: 0,
        overflow: "hidden",
        fontFamily: "mono",
        fontSize: "10px",
        fontWeight: "medium",
        color: "{colors.status.neg}",
        whiteSpace: "nowrap",
        textOverflow: "ellipsis",
        "[data-plan-row] &, [data-plan-group] &, [data-plan-card] &": { position: "absolute", inset: 0, padding: "0 10px" },
    },
    // The diagnostics cluster (#811), one item of the frame's toolbar: one
    // line, as every item is (PB21) — a long reason truncates in its chip.
    diagnostics: {
        display: "inline-flex",
        alignItems: "center",
        flexWrap: "nowrap",
        gap: "6px",
        minWidth: 0,
        flexShrink: 1,
    },
    // A toolbar diagnostics chip (#811), layered over the shared `chip`
    // recipe: a reason can be a whole sentence, so it truncates rather
    // than pushing the toolbar's other clusters off the edge. Only the
    // rows-skipped chip is a button (it seeks); the rest just state.
    diagnosticChip: {
        maxWidth: "360px",
        minWidth: 0,
        flexShrink: 1,
        cursor: "default",
        "&:is(button)": { cursor: "pointer" },
        "& > span": { overflow: "hidden", textOverflow: "ellipsis" },
    },
    // The glyph on a toolbar diagnostics chip (#811) — the chip itself is
    // the shared `chip` recipe; the status rides the glyph, never a
    // saturated fill (the chip vocabulary's rule).
    chipIcon: {
        fontSize: "10px",
        color: "{colors.status.warn}",
        "&[data-tone='danger']": { color: "{colors.status.neg}" },
    },
    // ── A run of rows not drawn yet (#1398, CL2): the shared `UnloadedRun`,
    // its rows the canvas's own — an unloaded run of a paged block (#577), or
    // a window whose read failed (#811). Sized by the ledger, so replacing it
    // with rows — or putting it back — moves nothing below it. ──
    // The run: one row of the grid, which the keyboard lands on (#819).
    runBand: {
        position: "relative",
        ...planRowFocus,
    },
    // A run's row, as a body row: the surface and the rule inside its height.
    runRow: {
        background: "bg.surface",
        borderBottomWidth: "var(--plan-rule-h)",
        borderBottomStyle: "solid",
        borderBottomColor: "border.subtle",
    },
    // Its gutter cell, as a row's: its padding and its rule; a label bar, and a sub line's under it on two-line rows.
    runGutter: {
        padding: "4px 12px",
        borderRightWidth: "1px",
        borderRightStyle: "solid",
        borderRightColor: "border.subtle",
    },
    // Its plot, as a row's: the wash under the bucket grid and the now line, each placed in it; a failed run's
    // line across it, inset as a row's diagnostic is.
    runPlot: {
        padding: "0",
        "&[data-run-failed]": { paddingInline: "12px" },
    },
    // The horizon brush's Retry (#1344) — a mono pill beside its reason.
    windowRetry: {
        fontFamily: "mono",
        fontSize: "9.5px",
        fontWeight: "semibold",
        letterSpacing: "0.08em",
        textTransform: "uppercase",
        color: "brand.fg",
        background: "bg.surface",
        borderWidth: "1px",
        borderStyle: "solid",
        borderColor: "border.strong",
        borderRadius: "3px",
        padding: "2px 8px",
        cursor: "pointer",
        flexShrink: 0,
        "&:hover": { background: "bg.panel" },
        ...planElementFocus,
    },
    // ── Overlays ──
    cursorLine: {
        position: "absolute",
        top: 0,
        bottom: 0,
        width: 0,
        borderLeftWidth: "1px",
        borderLeftColor: "fg.muted",
        pointerEvents: "none",
        zIndex: 6,
        // Shown only while the pointer is over a plot (#609), by the canvas
        // body's ONE attribute. Its place is the cursor's to write, on the
        // line itself: a variable on the body for every line to read would
        // leave every element of the canvas to be styled again on each move.
        display: "none",
        "[data-plan-cursor] &": { display: "block" },
    },
    cursorChip: {
        position: "absolute",
        top: "50%",
        transform: "translate(-50%, -50%)",
        fontFamily: "mono",
        fontSize: "9.5px",
        lineHeight: "11px",
        fontWeight: "semibold",
        color: "bg.surface",
        background: "fg.default",
        borderRadius: "2px",
        padding: "1px 6px",
        whiteSpace: "nowrap",
        zIndex: 6,
        pointerEvents: "none",
    },
    // The element popover / hover card body (the canvas's one overlay
    // layer, e3-ui-components' `plan/root/overlays.tsx`) — one content geometry
    // for both surfaces, so an element's click surface and its hover
    // surface read as the same family.
    elementOverlay: {
        padding: "14px 16px",
        minWidth: "240px",
        maxWidth: "360px",
        fontSize: "13px",
    },
    // The popover's body inside it: the overlay's own padding is the one
    // padding, so the popover's body adds none.
    elementOverlayBody: { padding: 0 },
    // The toolbar's level stepper: Fold a level, the levels' menu and Open a
    // level, in one line, a step of the scale apart.
    foldLevels: { display: "flex", flexDirection: "row", alignItems: "center", gap: "1" },
    // A library tab's body over a source of the rail (#1344): it fills the
    // tab, and takes no gesture while its source resolves — the shared
    // Library pane's part, as the Calendar's and the Sheet's tabs take it.
    libraryPane: schedulePaneBase.pane,
    // A library tab whose read has not landed (#1398, CL13): placeholder cards
    // at a card's height, as the tab's cards stack — never its empty state.
    libraryPending: {
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        padding: "12px",
    },
    // ── Docked bottom legend strip for Plan.barCells (#1983) ──
    // Shares the builder footer rail's 28px height (27px room under the 1px top
    // border) and `centredCapitals` vertical metrics so the uppercase caption,
    // 9px swatches, and stage labels sit on the exact same horizontal centreline.
    barLegend: {
        flex: "none",
        position: "relative",
        zIndex: 7,
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: "14px",
        rowGap: "6px",
        minHeight: "28px",
        paddingInline: "12px",
        paddingBlock: "7px",
        boxSizing: "border-box",
        background: "bg.panel",
        borderTopWidth: "1px",
        borderTopStyle: "solid",
        borderTopColor: "border.subtle",
    },
    barLegendTitle: {
        ...centredCapitals("mono", "label.sm", 27),
        fontWeight: "semibold",
        letterSpacing: "caps",
        textTransform: "uppercase",
        color: "fg.subtle",
        whiteSpace: "nowrap",
    },
    barLegendItems: {
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: "14px",
        rowGap: "6px",
        minWidth: 0,
    },
    barLegendItem: {
        display: "inline-flex",
        alignItems: "center",
        gap: "6px",
        paddingInline: "4px",
        marginInline: "-4px",
        border: "none",
        borderRadius: "2px",
        background: "transparent",
        ...centredCapitals("mono", "label.md", 27),
        fontWeight: "medium",
        color: "fg.muted",
        whiteSpace: "nowrap",
        cursor: "default",
        transition: "opacity {durations.fast} {easings.out}, color {durations.fast} {easings.out}",
        "@media (prefers-reduced-motion: reduce)": { transition: "none" },
        "&:hover, &:focus-visible": { color: "fg" },
        "&[data-active]": { color: "fg", fontWeight: "semibold" },
        "&[data-dim]": { opacity: 0.4 },
        ...planElementFocus,
    },
    barLegendSwatch: {
        width: "9px",
        height: "9px",
        borderRadius: "2px",
        flex: "none",
        background: "var(--bar-swatch-bg)",
    },
} satisfies Record<(typeof shellSlots)[number], SystemStyleObject>;
