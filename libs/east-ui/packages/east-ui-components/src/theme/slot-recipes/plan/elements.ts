/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Plan recipe's MARKS drawn at an instant — span bars and rollup bands,
 * ports and decision diamonds, the chart rows' ticks, labels and crosshair
 * readout, and the event rows' marks.
 *
 * One part of the Plan slot recipe (`../plan.ts`, #817), over semantic tokens
 * and the canvas's geometry variables (e3-ui-components' `plan/geometry.ts`).
 *
 * @packageDocumentation
 */

import type { SystemStyleObject } from "@chakra-ui/react";
import { fontAwesomeSize } from "../../icon-size.js";
import { centredLine } from "../../one-line-box.js";
import { moveGhostBase } from "../time/move-ghost.js";
import { timeResizeEdge } from "../time/resize.js";
import { CONFLICT_RING } from "../../conflict-ring.js";
import { ITEM_DIM } from "../../item-color.js";
import { refusedEdit } from "../../refused-mark.js";
import { PLAN_NO_SWATCH, PLAN_SWATCH_ROOM, planElementColor, planElementColorRings, planHeldSwatch } from "./color.js";
import { STATE_EDGE, lifecycleStates } from "./states.js";
import {
    PLAN_STATUS_COLOR, PLAN_STATUS_OPEN_RING, PLAN_STATUS_RING, planElementConflicts, planElementOverlap, planElementStatus, planStatusTones,
} from "./status.js";
import { PLAN_DRAFT_HALO, PLAN_OVERLAP_RING, planElementConflict, planElementDrafted, planElementFocus, planElementSelected } from "./focus.js";
import { GUTTER_SLOT_W, PLAN_ROW_CONTROLS_SHOWN } from "./rows.js";

/** The slots this part styles. */
export const elementsSlots = [
    "bar", "barLabel", "barQty", "rollBand", "rollBandLabel", "port", "diamond", "chartPlot", "chartMarks", "chartRefBand", "plotTicks", "chartTickLeft", "chartTickRight",
    "chartTickGutter", "chartTickRail", "refLabel", "chartLegend", "chartLegendCard", "chartLegendItem", "chartLegendSwatch", "chartLegendName", "chartLegendAxis",
    "chartReadout", "chartReadoutValue", "chartTooltip", "chartTooltipTitle", "chartTooltipValue",
    "markGroup", "milestoneDot", "exceptionTri", "markIcon", "markLabel", "markLabelText",
    "moveEdge", "moveGhost", "moveGhostLabel", "moveGhostSpan",
] as const;

/** An element that moves (#825) is picked up where it sits. */
const grab = { "&[data-draggable]": { cursor: "grab" } } satisfies SystemStyleObject;

/** A mark is a click target — it selects its event or its row — under the pointer's hand; one that moves, the grab ({@link grab}). */
const clickable = { cursor: "pointer" } satisfies SystemStyleObject;

/** Hide text below one whole mono glyph plus an ellipsis. Quantities follow
 * the label: removing only the label promotes a clipped quantity into its line. */
const hideShortText = { "@container (width < 2ch)": { display: "none" } } satisfies SystemStyleObject;

/** The inset ring a confirmed bar draws: 1.5px of the brand, which every ring round it keeps inside. */
const BAR_CONFIRMED = "inset 0 0 0 1.5px {colors.brand.solid}";

/** A diamond's edge, in the custom property its status's tone sets: the brand, with none. The recipe's own property,
 *  so not a `--plan-…` name, which is the canvas's geometry. */
const DIAMOND_EDGE = "inset 0 0 0 1.5px var(--diamond-edge)";

/**
 * A chart row's axis tick's line (#1638): an even 14px. A tick stands with its middle on the whole pixel its value is
 * drawn at, so half its line is above that pixel: half of the theme's 14.25px is a fraction, and the page painted the
 * figure a row higher or lower by where it stood the row.
 */
const TICK_LINE = "14px";

/**
 * A chart's series colours (#949, #1753), by a mark's place among the series (`data-series`): the brand first, as the
 * chart rule has it, then the chart accents in their fixed order. Each sets the custom property a mark draws in, and a
 * legend's stroke and a readout's beside it (#1750), so they never disagree.
 */
const CHART_SERIES_INKS = {
    "& [data-series='0']": { "--mark-ink": "{colors.brand.solid}" },
    "& [data-series='1']": { "--mark-ink": "{colors.accent.teal}" },
    "& [data-series='2']": { "--mark-ink": "{colors.accent.purple}" },
    "& [data-series='3']": { "--mark-ink": "{colors.accent.blue}" },
    "& [data-series='4']": { "--mark-ink": "{colors.accent.orange}" },
} satisfies SystemStyleObject;

/** The room of a legend's line (#1750), and the even line its words stand on in it, so they start on a whole pixel (#1638). */
const LEGEND_ROOM = "24px";
const LEGEND_LINE = "14px";

/** A legend's words, wherever they stand — a readout's too — on one line. */
const legendWords = {
    fontFamily: "mono",
    fontSize: "10px",
    lineHeight: LEGEND_LINE,
    whiteSpace: "nowrap",
} satisfies SystemStyleObject;

/** What an axis's number stands in from the plot's edge, on the paper that keeps a mark from showing through it (#1750). */
const TICK_INSET = "3px";

/** A chart row's axis tick, wherever it stands: mono in the label ink, one line, its middle on its value's pixel. */
const chartTick = {
    position: "absolute",
    fontFamily: "mono",
    fontSize: "9.5px",
    lineHeight: TICK_LINE,
    color: "fg.subtle",
    whiteSpace: "nowrap",
    transform: "translateY(-50%)",
    pointerEvents: "none",
} satisfies SystemStyleObject;

/** Their base styles. */
export const elementsBase = {
    // ── Span bars — base geometry; `data-state` drives the truth table ──
    // The label holds the bar (#1258): the quantity shows beside it only when
    // both fit whole. The bar is a wrapping row whose one line fills the box
    // inside its border, so a quantity that does not fit wraps to a second
    // line the bar clips, and the label, alone on the first, ellipsizes when
    // it alone does not fit. A loaded run's source's tag stands at its end, in
    // what those leave on that line (`sourceRoom`, east-workspace#2079). Its
    // height is the canvas's bar, a parent's folded
    // or open: what a parent rolls up is its bands (`rollBand`). It is a size
    // container, so its
    // text's line is exactly the height inside its border as the page draws
    // it (`100cqh`) — a lifecycle look's 1.5px dash is drawn 1px at 1×.
    // A run too short for its padding draws the canvas's narrowest bar from
    // its start, and a link leaves it where it ends as drawn (#1258).
    bar: {
        position: "absolute",
        top: "50%",
        transform: "translateY(-50%)",
        height: "var(--plan-bar-h)",
        minWidth: "var(--plan-bar-min-w)",
        containerType: "size",
        borderRadius: "2px",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        alignContent: "flex-start",
        columnGap: "4px",
        "--source-gap": "4px",
        rowGap: 0,
        // Full padding (`--plan-bar-pad-w`, 7px) where the bar is wide enough; below twice that, padding gives way to
        // half the drawn bar width so short runs draw at their real width down to `--plan-bar-min-w` (#1816). The
        // state's border (`--state-edge`) stands in the padding (`states.ts`).
        paddingBlock: 0,
        paddingInline: `max(0px, calc(min(var(--plan-bar-pad-w), max(var(--plan-bar-min-w), var(--bar-w, 100%)) / 2) - ${STATE_EDGE}))`,
        fontFamily: "mono",
        fontSize: "11px",
        fontWeight: "semibold",
        whiteSpace: "nowrap",
        overflow: "hidden",
        boxSizing: "border-box",
        zIndex: 2,
        // The lifecycle axis (§4.3), shared (`states.ts`). A bar's resting
        // looks: observed / executing is the ONE committed fill (#949,
        // production's brand-700) with paper text, confirmed a paper fill in
        // a 1.5px solid brand ring. Its proposal sits on the brand tint and
        // its removal on nothing.
        ...lifecycleStates({
            obs: { background: "brand.emphasized", color: "bg.surface" },
            appr: { background: "bg.surface", color: "fg.default", boxShadow: BAR_CONFIRMED },
            prop: { background: "{colors.brandTint}" },
            propRemoved: { background: "transparent", color: "fg.muted" },
        }),
        // Its colour while Colour by is on (east-workspace#2172): its fill and its line, as sure as its state; a swatch before
        // the label of one its state fills.
        ...planElementColor("1.5px"),
        ...planHeldSwatch({ marginBlock: "calc((100cqh - 9px) / 2)", ...PLAN_NO_SWATCH }),
        // An event its drafts changed (#1196): the tint in a brand border, in its state's place.
        ...planElementDrafted,
        // Its status (#1541, U8): its tone's ring, which rides any state — a warning's is the over-dwell ring — and
        // the open ring a tentative one draws as. A confirmed bar keeps its inset brand ring inside it.
        ...planElementStatus(BAR_CONFIRMED),
        // An event in an overlap pair (#1198) — the warn ring, in its status's place.
        ...planElementOverlap(BAR_CONFIRMED),
        // runs past the window — mask-fade right, never a fabricated end.
        "&[data-runoff]": {
            maskImage: "linear-gradient(to right, black 84%, transparent 99%)",
            // Its source's tag beside its words, clear of the fade.
            "--source-at": "flex-start",
        },
        ...grab,
        // Locked (#1541, U9, #1815): a default cursor so it reads as immovable.
        "&[data-locked]": { cursor: "default" },
        // Narrow run (`< 2 × barPadWidth`, #1816): drops its text and its tag cleanly while expanding a
        // transparent pointer hit halo into free space beside it (clamped by the row to half the gap to any neighbour)
        // without inflating the bar's visual width.
        "&[data-narrow]": {
            overflow: "visible",
            "&::before": {
                content: '""',
                position: "absolute",
                top: "50%",
                transform: "translateY(-50%)",
                height: "max(100%, calc(var(--plan-row-h) - var(--plan-rule-h)))",
                left: "calc(-1 * var(--bar-hit-l, 0px))",
                right: "calc(-1 * var(--bar-hit-r, 0px))",
            },
        },
        // ── R1 GEOMETRY SHRINKS (#591) ──
        // The mark already owns a position and a width on the axis, so it
        // keeps both and drops to 7px. Ink goes `transparent` rather than
        // `display: none` — the box, and therefore the geometry, is
        // unchanged, and it takes any FA icon inside with it for free
        // (FA paints with `fill: currentColor`).
        "&[data-ctx]": {
            height: "var(--plan-strip-mark-h)",
            color: "transparent",
            padding: "0 2px",
            gap: 0,
            transition: "height 380ms cubic-bezier(0.16, 1, 0.3, 1), padding 380ms cubic-bezier(0.16, 1, 0.3, 1)",
            "@media (prefers-reduced-motion: reduce)": { transition: "none" },
            "&::before": { display: "none" },
        },
        ...planElementSelected,
        ...planElementFocus,
        // A conflict's ring, last: a confirmed bar keeps its inset brand ring inside the warn, an open one its own.
        ...planElementConflicts(BAR_CONFIRMED),
        // A confirmed one's line in its colour, inside each of those rings.
        ...planElementColorRings,
        // Refused a drag or a Delete, while its reason stands under it (east-workspace#2079).
        ...refusedEdit,
    },
    // A span's label — whole, or ellipsized when it alone does not fit, its
    // line the bar's inside height (#1258). Below a letter and the ellipsis
    // it is not drawn at all, never a sliver of a glyph (#1264): in the bar's
    // mono face every glyph, the ellipsis too, is one `ch` wide, and a
    // container query reads `ch` in the bar's own font. Its hover then says
    // it, in the canvas's tooltip.
    barLabel: {
        flex: "0 1 auto",
        minWidth: 0,
        lineHeight: "100cqh",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        ...hideShortText,
        // After a swatch (`planHeldSwatch`) it keeps to the bar's line in what the swatch leaves, where it would wrap off it.
        "[data-item-color=held] > &": {
            maxWidth: `calc(100% - ${PLAN_SWATCH_ROOM})`,
            [`@container (width < calc(${PLAN_SWATCH_ROOM} + 2ch))`]: { display: "none" },
        },
    },
    // A span's quantity — the label's own weight (#949: one weight per span).
    // It never shrinks: when it does not fit beside the label it wraps out of
    // the bar's line, whole (#1258). On a colour it is at full strength, as the
    // strongest of them hold 4.5:1 under no fainter ink (east-workspace#2172).
    barQty: {
        ...hideShortText,
        opacity: 0.72,
        "[data-item-color=value] > &, [data-item-color=step] > &": { opacity: 1 },
        fontWeight: "semibold",
        flexShrink: 0,
        lineHeight: "100cqh",
        whiteSpace: "nowrap",
    },
    // Parent rollup band — 12px, centred `×k · qty` caption (`rollBandLabel`).
    // A size container, as a bar is: its caption reads the width inside it,
    // and its line is the height inside its border (`100cqh`), so the 9.5px
    // caption's line box never stands taller than the 12px band (#1264).
    rollBand: {
        position: "absolute",
        top: "50%",
        transform: "translateY(-50%)",
        height: "var(--plan-roll-bar-h)",
        containerType: "size",
        borderRadius: "2px",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: "mono",
        fontSize: "9.5px",
        fontWeight: "semibold",
        whiteSpace: "nowrap",
        overflow: "hidden",
        zIndex: 2,
        background: "color-mix(in srgb, {colors.brand.emphasized} 82%, transparent)",
        color: "bg.surface",
        "&[data-state='prop'], &[data-state='estimated']": {
            background: "{colors.brandTint}",
            color: "brand.fg",
            borderWidth: "1px",
            borderStyle: "dashed",
            borderColor: "{colors.brand.solid}",
        },
        "&[data-state='appr']": {
            background: "bg.surface",
            color: "fg.default",
            boxShadow: "inset 0 0 0 1px {colors.brand.solid}",
        },
        "&[data-state='rejected']": {
            background: "transparent",
            color: "fg.subtle",
            borderWidth: "1px",
            borderStyle: "dashed",
            borderColor: "border.strong",
        },
    },
    // A rollup band's caption — centred while it fits; a band too narrow for it
    // shows it from its start, ellipsized, and one too narrow for a letter and
    // the ellipsis draws none (#1264), its hover saying it in the canvas's
    // tooltip.
    rollBandLabel: {
        minWidth: 0,
        lineHeight: "100cqh",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        ...hideShortText,
    },
    // Quantity in/out port glyph on a span row.
    port: {
        position: "absolute",
        width: "7px",
        height: "7px",
        borderRadius: "full",
        background: "bg.surface",
        boxShadow: "inset 0 0 0 1.5px {colors.brand.solid}",
        zIndex: 4,
        transform: "translate(-50%, -50%)",
        top: "50%",
    },
    // Decision diamond — 9px rotate-45, 1.5px brand, paper ring; applied fills.
    diamond: {
        position: "absolute",
        width: "9px",
        height: "9px",
        transform: "translate(-50%, -50%) rotate(45deg)",
        top: "50%",
        borderRadius: "1px",
        background: "bg.surface",
        ...clickable,
        // Its edge and an applied one's fill are one colour: the brand, or its status's tone (#1541).
        "--diamond-edge": "{colors.brand.solid}",
        boxShadow: `${DIAMOND_EDGE}, 0 0 0 2px {colors.bg.surface}`,
        zIndex: 4,
        "&[data-applied]": { background: "var(--diamond-edge)" },
        // An EVENT-ROW decision mark (K7 — the diamond carries `data-mark`)
        // is the canvas's mark diamond, the §8 sheet's "◇/◆ 11px rotate-45
        // r1" — a link meets its corners (#1258); a span row's decision
        // diamond on a run transition stays the 9px above.
        "&[data-mark]": { width: "var(--plan-mark-diamond-w)", height: "var(--plan-mark-diamond-w)" },
        // Its status (#1541, U8): the diamond's edge, and an applied one's fill, in the tone's colour, under every ring
        // round it; a tentative one draws open, applied or not.
        ...planStatusTones,
        "&[data-tone]": { "--diamond-edge": PLAN_STATUS_COLOR },
        "&[data-tone][data-ring]": { background: "bg.surface" },
        // ── R3 SHAPE KEEPS ITS SILHOUETTE, LOSES ITS SIZE (#591) ──
        // Milestone / decision / exception are told apart BY OUTLINE, so
        // the outline is the payload: shrink it, never make it
        // transparent — that would erase the row's whole meaning.
        "&[data-ctx]": { width: "6px", height: "6px", borderRadius: 0},
        // An event's decision mark its drafts changed (#1196): the tint's ring round its own.
        "&[data-draft]": { boxShadow: `${DIAMOND_EDGE}, ${PLAN_DRAFT_HALO}` },
        ...grab,
        "&[data-locked]": { cursor: "default" },
        ...planElementSelected,
        ...planElementFocus,
        // A conflict not yet chosen, or a number outside its field's bounds: the warn ring round its own brand edge, which
        // is its outline; over the bar it sits on still, as the other marks' rings are over theirs.
        "&:is([data-conflict], [data-bounds])": { boxShadow: `${DIAMOND_EDGE}, ${CONFLICT_RING}` },
        ...refusedEdit,
    },
    // ── Chart rows — the marks, axis ticks + ref labels ──
    // A chart row's plot: the plot cell whole, which its marks, its bands, its
    // labels and its readout stand in.
    chartPlot: {
        position: "absolute",
        inset: 0,
    },
    // A chart row's marks (#949): the svg fills the plot, and every mark's
    // fill, stroke and dash is this slot's, selected by the mark's own
    // attributes — a breach in warn, a forecast in a lighter mix of its own
    // hue — in its layer's ink (#1753): a named series' by its place, the
    // first `brand.solid` (--brand-d, the chart rule) and the later ones the
    // chart accents in their fixed order (teal → purple → blue → orange); a
    // colour its author chose, which the renderer sets in the same property;
    // or, neither, its mark's own. Its layer's width, dash, strength and fill
    // stand in custom properties of the recipe's own, which the renderer sets
    // where the layer gives them. Under them all, a gridline a tick (#1750):
    // the rule's ink mixed half into the paper, on one whole pixel.
    chartMarks: {
        position: "absolute",
        inset: 0,
        zIndex: 3,
        display: "block",
        overflow: "visible",
        "& [data-plan-gridline]": {
            fill: "none",
            stroke: "color-mix(in oklch, {colors.border.subtle} 50%, {colors.bg.surface})",
            strokeWidth: "1px",
            shapeRendering: "crispEdges",
        },
        ...CHART_SERIES_INKS,
        "& [data-plan-mark='column']": { fill: "var(--mark-ink, {colors.brand.solid})", fillOpacity: "var(--mark-fill, 1)" },
        "& [data-plan-mark='column'][data-planned]": { fill: "color-mix(in srgb, var(--mark-ink, {colors.brand.solid}) 40%, {colors.bg.surface})" },
        "& [data-plan-mark='column'][data-warn]": { fill: "{colors.status.warn}" },
        "& [data-plan-mark='line'], & [data-plan-mark='line-planned'], & [data-plan-mark='area-line']": {
            fill: "none",
            stroke: "var(--mark-ink, {colors.brand.solid})",
            strokeWidth: "var(--mark-width, 1.5px)",
            strokeOpacity: "var(--mark-opacity, 1)",
            strokeDasharray: "var(--mark-dash, none)",
        },
        // A line's planned part (the now-split) is dashed — or, where the line
        // has a dash of its own (`data-dash`), keeps it and draws fainter.
        "& [data-plan-mark='line-planned']:not([data-dash])": { strokeDasharray: "4 3" },
        "& [data-plan-mark='line-planned'][data-dash]": { strokeOpacity: "calc(var(--mark-opacity, 1) * 0.5)" },
        "& [data-plan-mark='band'], & [data-plan-mark='area']": {
            fill: "var(--mark-ink, {colors.brand.solid})",
            fillOpacity: "var(--mark-fill, 0.14)",
            stroke: "none",
        },
        // A line's or an area's dot: the paper, ringed in its layer's ink.
        "& [data-plan-mark='dot']": {
            fill: "{colors.bg.surface}",
            stroke: "var(--mark-ink, {colors.brand.solid})",
            strokeWidth: "1.5px",
            opacity: "var(--mark-opacity, 1)",
        },
        "& [data-plan-mark='breach']": { fill: "{colors.status.warn}", stroke: "none" },
        "& [data-plan-mark='breach-rect']": {
            fill: "none",
            stroke: "{colors.status.warn}",
            strokeWidth: "1.5px",
            strokeDasharray: "3 2",
        },
        // A reference line: dotted in the label ink, unless it gives its own colour or dash (#1753).
        "& [data-plan-mark='refline']": {
            stroke: "var(--mark-ink, {colors.fg.subtle})",
            strokeWidth: "1px",
            strokeDasharray: "var(--mark-dash, 2 3)",
        },
        "& [data-plan-mark='scatter']": { fill: "var(--mark-ink, {colors.accent.purple})", fillOpacity: "var(--mark-opacity, 1)", stroke: "none" },
        "& [data-plan-mark='refdot']": { fill: "bg.surface", stroke: "brand.solid", strokeWidth: "1.5px" },
    },
    // A reference band — the paper wash under every mark, across its span of
    // instants, its range of values or both (#1753): the renderer places it, the
    // plot's height where it gives no range. One in its author's colour is that
    // colour mixed into the paper, as a chart draws a reference area.
    chartRefBand: {
        position: "absolute",
        top: 0,
        bottom: 0,
        zIndex: 1,
        pointerEvents: "none",
        background: "color-mix(in srgb, {colors.fg} 4%, transparent)",
        "&[data-ink]": { background: "color-mix(in srgb, var(--mark-ink) 12%, transparent)" },
    },
    // A narrow card has no gutter, so its chart's left-axis ticks stand inside
    // the plot's left edge, as a chart's right-axis ticks stand inside its
    // right edge. This box is the card's plot, and each tick starts a little
    // in from its left edge (`chartTickLeft`), mirroring a right tick's from
    // its right: a tick of any width lies inside the plot.
    plotTicks: {
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        zIndex: 5,
    },
    // Over the marks, a number stands on the paper, as a reference line's caption does (#1750): a column under it does
    // not show through. Its padding is the inset it stood at, so its words keep their place.
    chartTickLeft: { ...chartTick, left: 0, padding: `0 ${TICK_INSET}`, background: "bg.surface" },
    chartTickRight: {
        ...chartTick,
        right: TICK_INSET,
        zIndex: 4,
        // On a phone card, which has no rail, its numbers stand on the paper too.
        "[data-plan-cardbody] &": { right: 0, padding: `0 ${TICK_INSET}`, background: "bg.surface" },
    },
    // A canvas row's left-axis tick, in the gutter's value slot (#1750): at the
    // slot's end, beside the plot it scales, in the slot's own tabular figures
    // a weight up. One that stands where the row's controls show
    // (`data-under-controls`) gives way while they do, on the rule that shows
    // them.
    chartTickGutter: {
        ...chartTick,
        right: 0,
        fontSize: "10px",
        fontWeight: "medium",
        fontVariantNumeric: "tabular-nums",
        [PLAN_ROW_CONTROLS_SHOWN]: { "&[data-under-controls]": { visibility: "hidden" } },
    },
    // A canvas row's right-axis tick, in the rail after its plot where the Plan declares one (#1750): at the rail's
    // start, beside the plot it scales, in the gutter's numbers' face — as the left axis's stand at the value slot's end,
    // the gap between them the gutter line's.
    chartTickRail: {
        ...chartTick,
        left: "6px",
        fontSize: "10px",
        fontWeight: "medium",
        fontVariantNumeric: "tabular-nums",
    },
    // A chart row's legend (#1750), down its gutter under the row's lines, which the renderer places it beneath: a line a
    // named series, in the spec's room each, from the name's x — the gutter's own indent, which it takes from the cell,
    // then past the caret's cell and its gap on a row that folds — to the value slot and its gap, which the left axis's
    // numbers keep. It takes no pointer.
    chartLegend: {
        position: "absolute",
        left: 0,
        right: `calc(12px + ${GUTTER_SLOT_W} + 6px)`,
        paddingLeft: "inherit",
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
        pointerEvents: "none",
        ...CHART_SERIES_INKS,
        "& > [data-plan-legend-item]": { height: LEGEND_ROOM, paddingLeft: "20px" },
        "&[data-leaf] > [data-plan-legend-item]": { paddingLeft: 0 },
    },
    // A phone card's legend (#1750): one line under its title, wrapping where it must, each series' stroke and name.
    chartLegendCard: {
        display: "flex",
        flexWrap: "wrap",
        columnGap: "12px",
        rowGap: "2px",
        padding: "0 12px 6px",
        minWidth: 0,
        ...CHART_SERIES_INKS,
    },
    // One series: its stroke, its name and unit, and — on a chart that draws on both axes — its axis.
    chartLegendItem: {
        display: "flex",
        alignItems: "center",
        gap: "6px",
        minWidth: 0,
    },
    // A series' stroke in its colour: the series colour its name takes, or the colour its author chose — a readout's
    // layer that has neither, its mark's own ink (#1753).
    chartLegendSwatch: {
        flex: "none",
        width: "12px",
        height: "2px",
        background: "var(--mark-ink, {colors.brand.solid})",
        "&[data-kind='scatter']": { background: "var(--mark-ink, {colors.accent.purple})" },
    },
    // Its name and unit — the part of the line that gives way.
    chartLegendName: {
        ...legendWords,
        fontWeight: "medium",
        color: "fg.muted",
        minWidth: 0,
        overflow: "hidden",
        textOverflow: "ellipsis",
    },
    // Its axis, a step quieter than its name: it qualifies the name, never competes with it.
    chartLegendAxis: {
        ...legendWords,
        flex: "none",
        fontWeight: "normal",
        color: "fg.subtle",
    },
    // A reference layer's caption, on a paper knockout — a coloured line's in its colour (#1753).
    refLabel: {
        position: "absolute",
        fontFamily: "mono",
        fontSize: "9.5px",
        fontWeight: "semibold",
        letterSpacing: "0.08em",
        color: "fg.subtle",
        background: "bg.surface",
        padding: "0 3px",
        zIndex: 4,
        pointerEvents: "none",
        "&[data-ink]": { color: "var(--mark-ink)" },
        // A band's caption stands at the band's start (`--caption-at`). On a phone card, whose left numbers stand
        // inside its plot (#1750), it never stands under them: it starts past the widest of them (`--left-glyphs`, in
        // glyphs — a caption and a number share the mono face at one size, so a glyph of one is a glyph of the other)
        // and the paper either side of it. Both are the recipe's own properties, so not `--plan-…` names, which are the
        // canvas's geometry.
        "&[data-plan-band-caption]": {
            left: "var(--caption-at)",
            "[data-plan-cardbody] [data-left-ticks] &": { left: `max(var(--caption-at), calc(var(--left-glyphs) * 1ch + 2 * ${TICK_INSET}))` },
        },
        // A reference line's caption stands at the plot's right edge, at the caption's own weight.
        "&:where([data-plan-line-caption])": { right: "4px" },
    },
    // The crosshair readout (#743) of every chart row but the one under the
    // pointer, whose readout is the full one (`chartTooltip`, #1753): each
    // series' value at the hovered bucket, beside that bucket, in the
    // ref-label vocabulary. The cursor channel fills, places and opens it
    // (`data-open`), so a hover renders nothing; above the now line so it
    // stays legible.
    chartReadout: {
        position: "absolute",
        top: "2px",
        display: "none",
        alignItems: "center",
        gap: "6px",
        fontFamily: "mono",
        fontSize: "9.5px",
        fontWeight: "semibold",
        letterSpacing: "0.02em",
        color: "fg.default",
        background: "bg.surface",
        borderRadius: "2px",
        padding: "0 4px",
        boxShadow: "0 0 0 1px {colors.border.subtle}",
        whiteSpace: "nowrap",
        pointerEvents: "none",
        zIndex: 8,
        "&[data-open]": { display: "flex" },
    },
    // One series' value, in the ink of its first layer's mark, so each value
    // is told to its mark at a glance.
    chartReadoutValue: {
        "&[data-kind='line'], &[data-kind='area'], &[data-kind='band']": { color: "brand.fg" },
        "&[data-kind='scatter']": { color: "accent.purple" },
    },
    // The full readout of the row under the pointer (#1753): over the canvas, fixed to the page where the renderer
    // writes it, beside the hovered column, so no row's edge cuts it; the readout's paper and ring. The column's name
    // over a line a series — its stroke, its name, and what it reads at the line's end. The cursor channel fills,
    // places and opens it (`data-open`), so a hover renders nothing; it takes no pointer.
    chartTooltip: {
        position: "fixed",
        top: 0,
        left: 0,
        display: "none",
        gridTemplateColumns: "auto minmax(0, 1fr) auto",
        alignItems: "center",
        columnGap: "6px",
        rowGap: "4px",
        padding: "6px 8px",
        maxWidth: "320px",
        background: "bg.surface",
        borderRadius: "4px",
        boxShadow: "0 0 0 1px {colors.border.subtle}",
        pointerEvents: "none",
        zIndex: "tooltip",
        ...CHART_SERIES_INKS,
        "&[data-open]": { display: "grid" },
    },
    // The column's name, across the box.
    chartTooltipTitle: { ...legendWords, gridColumn: "1 / -1", fontWeight: "semibold", color: "fg.default" },
    // What a series reads, at its line's end — its figures one width, so the values line up down the box.
    chartTooltipValue: { ...legendWords, fontWeight: "semibold", color: "fg.default", fontVariantNumeric: "tabular-nums", textAlign: "right" },
    // ── Event marks (K7) — ● milestone · ◇◆ decision (diamond slot) · ▲ exception ──
    // Each glyph's size is the canvas's (`--plan-mark-…`), so a link meets a
    // mark at the glyph's edges (#1258).
    //
    // A mark and its label, held as one: the group draws no box of
    // its own, so each stands in the plot as it would alone.
    markGroup: {
        display: "contents",
    },
    milestoneDot: {
        position: "absolute",
        width: "var(--plan-mark-dot-w)",
        height: "var(--plan-mark-dot-w)",
        borderRadius: "full",
        background: "{colors.brand.solid}",
        transform: "translate(-50%, -50%)",
        top: "50%",
        zIndex: 3,
        ...clickable,
        // ── R3 SHAPE KEEPS ITS SILHOUETTE, LOSES ITS SIZE (#591) ──
        // Milestone / decision / exception are told apart BY OUTLINE, so
        // the outline is the payload: shrink it, never make it
        // transparent — that would erase the row's whole meaning.
        "&[data-ctx]": { width: "5px", height: "5px"},
        // Its colour while Colour by is on (east-workspace#2172): the dot in it, a number's step edged as the legend's swatch
        // is, so the palest shows.
        "&[data-item-color=value]": { background: "var(--item-hue)" },
        "&[data-item-color=step]": { background: "var(--item-fill)", boxShadow: "inset 0 0 0 1px {colors.border.strong}" },
        ...ITEM_DIM,
        // An event its drafts changed (#1196): the tint's ring, round the dot.
        "&[data-draft]": { boxShadow: PLAN_DRAFT_HALO },
        // An event in an overlap pair (#1198): the warn ring, round the dot.
        "&[data-overlap]": { boxShadow: PLAN_OVERLAP_RING },
        // Its status (#1541, U8): the dot in the tone's colour; a tentative one an open dot, its ring inside its
        // edge, which the drafted halo and the overlap ring draw round.
        ...planStatusTones,
        "&[data-tone]": { background: PLAN_STATUS_COLOR },
        "&[data-tone][data-ring]": { background: "transparent", boxShadow: PLAN_STATUS_OPEN_RING },
        "&[data-tone][data-ring][data-draft]": { boxShadow: `${PLAN_STATUS_OPEN_RING}, ${PLAN_DRAFT_HALO}` },
        "&[data-tone][data-ring][data-overlap]": { boxShadow: `${PLAN_STATUS_OPEN_RING}, ${PLAN_OVERLAP_RING}` },
        ...grab,
        "&[data-locked]": { cursor: "default" },
        ...planElementSelected,
        ...planElementFocus,
        ...planElementConflict,
        // An open dot keeps its ring inside the warn.
        "&[data-tone][data-ring]:is([data-conflict], [data-bounds])": { boxShadow: `${PLAN_STATUS_OPEN_RING}, ${CONFLICT_RING}` },
        ...refusedEdit,
    },
    // An exception's triangle draws no overlap ring: it is the warn mark
    // already, and a ring round a border-drawn triangle is its square box —
    // nor a drafted one's (#1196), for the same box.
    exceptionTri: {
        position: "absolute",
        width: 0,
        height: 0,
        // The borders ARE the triangle: half its base either side, its height below.
        borderLeftWidth: "calc(var(--plan-mark-triangle-w) / 2)",
        borderLeftStyle: "solid",
        borderLeftColor: "transparent",
        borderRightWidth: "calc(var(--plan-mark-triangle-w) / 2)",
        borderRightStyle: "solid",
        borderRightColor: "transparent",
        borderBottomWidth: "var(--plan-mark-triangle-h)",
        borderBottomStyle: "solid",
        borderBottomColor: "{colors.status.warn}",
        transform: "translate(-50%, -50%)",
        top: "50%",
        zIndex: 3,
        ...clickable,
        // ── R3, the border-triangle case — a CSS triangle has no width or
        // height to shrink, so the borders that ARE its size are halved.
        "&[data-ctx]": {
            borderLeftWidth: "3.5px",
            borderRightWidth: "3.5px",
            borderBottomWidth: "6px",
        },
        // Its status (#1541, U8): the triangle in the tone's colour. A border-drawn triangle has no inside to open,
        // so a tentative one draws as any other.
        ...planStatusTones,
        "&[data-tone]": { borderBottomColor: PLAN_STATUS_COLOR },
        ...grab,
        "&[data-locked]": { cursor: "default" },
        ...planElementSelected,
        ...planElementFocus,
        ...planElementConflict,
        ...refusedEdit,
    },
    // K7 icon swap — hosts choose the glyph, never the geometry: the icon
    // fits the canvas's square icon box (`--plan-mark-icon-w`), whatever its
    // own proportions, so a link meets the box's edges (#1258);
    // kind-coloured: brand default, warn for exceptions. Font Awesome's own
    // rule sizes its svg — 1em tall, `--fa-width` wide — and outranks a
    // recipe's, so the box's font is its size and the width 1em: the glyph
    // fits the square whole (#1269; it drew 18×16 in 12px).
    markIcon: {
        position: "absolute",
        top: "50%",
        transform: "translate(-50%, -50%)",
        ...fontAwesomeSize("var(--plan-mark-icon-w)"),
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "{colors.brand.solid}",
        zIndex: 3,
        ...clickable,
        "&[data-kind='exception']": { color: "{colors.status.warn}" },
        // Its colour while Colour by is on (east-workspace#2172), as the dot's: a step's glyph edged, 1px of its 12.
        "&[data-item-color=value]": { color: "var(--item-hue)" },
        "&[data-item-color=step]": { color: "var(--item-fill)", "& path": { stroke: "border.strong", strokeWidth: "1px", vectorEffect: "non-scaling-stroke" } },
        ...ITEM_DIM,
        // Its status (#1541, U8): the icon in the tone's colour, in its kind's place; a tentative one in the tone's
        // ring, round its box — a solid glyph has no open form — which a drafted halo, an overlap's ring and a
        // conflict's, each after it and as strong, take the place of.
        ...planStatusTones,
        "&[data-tone]": { color: PLAN_STATUS_COLOR },
        "&[data-ring]:where([data-tone])": { borderRadius: "full", boxShadow: PLAN_STATUS_RING },
        // ── R4 ICONS (#591) ──
        // A K7 override swaps a mark's default geometry for the host's own
        // 12px FA icon. At strip size a detailed glyph is an unreadable
        // blob, so the RENDERER falls back to the kind's default geometry
        // (see `EventsRow`) and this element never mounts collapsed. The
        // rule stays as a backstop for any path that does mount one.
        "&[data-ctx]": { display: "none" },
        // An event's mark wears its kind's icon (#1192): its drafts changed
        // (#1196), the tint's ring round it; in an overlap pair (#1198), the
        // warn ring.
        "&[data-draft]": { boxShadow: PLAN_DRAFT_HALO },
        "&[data-overlap]": { boxShadow: PLAN_OVERLAP_RING },
        ...grab,
        "&[data-locked]": { cursor: "default" },
        ...planElementSelected,
        ...planElementFocus,
        ...planElementConflict,
        ...refusedEdit,
    },
    // A mark's label, its middle on the middle of its row's plot (#1638): the plot is the row less its rule, an odd
    // height — 31px in a 32px row — so an odd 15px line starts a whole number of pixels under the row's edge. Its box
    // is the room its mark leaves it, as wide as the renderer sets it (K7, #1680's review): a container, so its text
    // reads that room in the label's own font. A loaded mark's source's tag stands after its words, in what they leave
    // of it (`sourceRoom`, east-workspace#2079).
    markLabel: {
        "--source-gap": "4px",
        "--source-at": "flex-start",
        position: "absolute",
        top: "50%",
        transform: "translateY(-50%)",
        containerType: "inline-size",
        display: "flex",
        alignItems: "center",
        gap: "4px",
        fontFamily: "mono",
        fontSize: "9.5px",
        lineHeight: centredLine(31, 15),
        fontWeight: "semibold",
        letterSpacing: "0.06em",
        color: "fg.muted",
        whiteSpace: "nowrap",
        zIndex: 3,
        pointerEvents: "none",
        "&[data-ctx]": { display: "none" },
        // Dimmed with its glyph while the legend holds another colour up (east-workspace#2172).
        ...ITEM_DIM,
    },
    // Its words — whole, or ellipsized when the room is short of them; below a letter and the ellipsis not drawn at
    // all, never a sliver of a glyph, as a bar's label (#1264).
    markLabelText: {
        flex: "0 1 auto",
        minWidth: 0,
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        ...hideShortText,
    },
    // ── Moves (#825) ──
    // A run's or a chip's end handle — the element's first / last 6px, where
    // a press drags that end. A hairline grip shows on the element's hover;
    // a touch gets a wider target.
    moveEdge: {
        ...timeResizeEdge("x", "data-plan-edge"),
        // On a narrow bar (`data-narrow`, #1816), shift the resize edges outward so they stay usable without covering
        // the bar's centre (which keeps clicks and move drags). `[data-narrow]` sets `overflow: visible`, so the
        // handles stay in the bar's subtree while sitting beside its ends.
        "[data-narrow] > &": {
            width: "5px",
            "@media (hover: none)": { width: "8px" },
            "&[data-plan-edge='start']": {
                left: "-4px",
                "&::after": { left: "auto", right: 0 },
                "@media (hover: none)": { left: "-6px" },
            },
            "&[data-plan-edge='end']": {
                right: "-4px",
                "&::after": { left: 0 },
                "@media (hover: none)": { right: "-6px" },
            },
        },
    },
    ...moveGhostBase,
} satisfies Record<(typeof elementsSlots)[number], SystemStyleObject>;
