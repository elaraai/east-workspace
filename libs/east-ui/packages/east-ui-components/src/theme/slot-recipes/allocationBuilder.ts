/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's own slots (`Allocation Spec.md` §8), built from the shared
 * builder parts — the footer rail, the inspector's status chip, the time
 * ruler's band and the now line — and the theme's tokens. The frame, the
 * toolbar, the panes and the session are the shared parts' and keep their own
 * recipes; this recipe owns only what is the board's.
 *
 * Sizes are the mock's, as it draws them (its labels the design system's
 * `label.*` sizes); the renderer passes only the indices its data gives —
 * a card's lane and grid row, a band's rows — as CSS variables.
 *
 * Slots:
 * - `root` — the board, filling its parent, no border.
 * - `main` — the main region's box.
 * - `status` — the day's status chip (`data-tone`).
 * - `pickerDot` — a day's mark in the date picker (`data-state`: `published`, `draft`, `empty`).
 * - `controls` — the controls the narrowest toolbar folds into one popover.
 * - `legendSwatch` — a legend item's swatch, by its kind (`data-kind`), before its words on every builder's footer rail
 *   (`builderFooter`, east-workspace#1748).
 * - `error`, `empty` — a refused action's words, and an empty main; `narrowedEmpty` — the shared empty state where the
 *   narrowing leaves nothing to show (#1336).
 * - The Timeline (A14–A21): the panes' one head row, `head`, `headCaption`; the lane pane, `lanePane`,
 *   `laneContent`, `laneHead`, `laneHeadCell`, `laneName`, `laneOffset`, `laneMeta`, `laneGrid`, `laneBand`, `laneHour`,
 *   `laneCell`; a booking's card, `card`, `cardTop`, `cardCode`, `cardQty`, `cardLine`, `cardTo` with what a split booking's allocations
 *   leave, `cardLeft` (A70), `cardMark`, the source a loaded one came from at its second line's end, `cardSource`
 *   (east-workspace#2079), and its connector, `connector`, `connectorMark`; the head over the link channel, `channelHead`; the resource pane,
 *   `resourcePane`, `resourceHead`, `ruler` and the shared ruler's `rulerRow`, `rulerTick`,
 *   `rulerLabel`; a resource row, `resourceRow`, `resourceLabel`, `resourceText`, `resourceName`, `resourceLine`, and
 *   its plot, `plot`, `shade`, `weekRule`, `span`, `bar`, `barLabel`, `overlap`; the now line's `nowLine`, `nowDot`,
 *   `nowChip`; the toolbar's focus chip's ×, `focusClear`; the focus's links over the panes, `links` (A65–A68: Plan's
 *   look, a draft's in the brand, the selected one in the ink, its captions taking the pointer; during a drag, the drag's
 *   families, a link into the target ink-2 where the drop fits and warn where it refuses, and nothing of them taking the
 *   pointer, A65, A69; for a run of the optimiser's highlight, the links it added or changed outlined in the Elara tone,
 *   #1409), each link's line and caption a grip (`data-allocation-grip`); and what follows the pointer during
 *   a drag, `linkLines` (a link drag's new line over the cards, A69).
 * - The drags (A24–A35, #1328): a free lane hour's target during a body's drag, `lanePlaceholder`; a ranked fit's
 *   badge, `rank`; a row's reason, `reason`; a refusing run's label, `runLabel`, `runMeta`; the fits marker,
 *   `fitsMarker`; and the shared move ghost's `moveGhost`, `moveGhostLabel`, `moveGhostSpan`. The board draws its
 *   own drop stages, as the mock does: the shared frames and washes are off on its targets.
 * - The Table (A41–A49, #1329): `table`, its scroll pane `tablePane`, its column heads `tableHead`; a band, the shared
 *   group band's `group`, `groupContent`, `groupLabel`, `groupMeta`, with its row count `bandCount`; a row,
 *   `tableRow`, its `tableTime`, `tableLane`, `tableCell` (a placeholder spanning the request's columns `tableSpan`, or
 *   the resource's and its load's `tableResourceSpan`), `tableUnits`, `tableValue`, `tableLoad`, `tableStatus` and its
 *   `tableStatusDot`; a chip, `tableChip`, `tableChipIcon`, `tableChipCode`, `tableChipMeta`, `tableChipButton`, and in the
 *   place of a loaded booking's buttons, or at the end of a loaded reservation's placeholder, its source, `tableSource`; and a
 *   dashed placeholder, `tablePlaceholder`, `tablePlaceholderText`; during a drag or a pick a cell says what a drop does
 *   (`data-verdict`: `fits`, `refused`, `pick`, A45), a resource card's drag on its resource cells too (A32). A booking
 *   on several resources has a line for each, its chip holding its quantity too, `tableChipQty`, then the dashed placeholder
 *   for what is left (A71).
 * - The Library (A50–A54, #1330): the shared pane part's `pane`, `paneFoot`, `paneHint` and `paneAction`; its cards are the
 *   shared Library's. A picked request marks the Timeline's free lane hours (`data-allocation-pick`, A11); a resource card's drag
 *   marks the bookings that refuse it (`data-refuses`) and, when it would not take a reservation, the free lane hours (A32).
 * - A day's read (#1398): the toolbar's held slots, `heldSlot` (the shared part, CL1); what the first row in view says once
 *   across the Timeline's lane cells — a failure, or a started day's emptiness — `readLine` (CL11, CL13), and across a Table
 *   row's columns, `tableReadLine`; a Table placeholder row's cells, `tableUnreadCell`. A day not read yet washes its lane-hour
 *   cells, its lane heads' figures (`laneMeta`, `data-pending`) and today's loads (`bar`, `data-kind=pending`) placeholders,
 *   each unseen until the frame's reveal says so (`data-unrevealed`). While a narrowing is
 *   read, the day it filters stands in, retained (`data-allocation-stale` on main, CL5): the lane cells' and the bands'
 *   rules dashed, the Table's rows the shared retained row, the bookings' words in the third ink.
 * - A board of panels (#2093 – #2096): the panels side by side, `panels`, each the shared Dock's pane, `panel`; the channel
 *   their links cross, `panelChannel`, `panelChannelHead`; a folded one's boxes, `railBoxes`, `railBox`, `railBoxCode`,
 *   `railBoxAmount`, `railBoxWhen`. The panel that books draws the lane pane's own parts, its lanes as wide as the panel gives
 *   them (`--allocation-lane`), its hours at its end where it is mirrored (`data-mirrored`), a card as tall as its bins
 *   (`--card-bins`), ticked at each (`binTick`), and at a cut the lane shows through (`cut`, `cutAmount`). The panel that holds draws the
 *   resource pane's, a bar over its bins with a figure in each (`binValue`), the bins a landing moves to (`landingBin`), an open row's caret, stem, sub rows and their
 *   tree (`rowCaret`, `rowStem`, `subRow`, `subRowLabel`), and the plan day's column (`span`). A panel that books across draws the
 *   resource pane's too: a lane's row, `acrossRow`, as tall as the bookings that overlap in it (`--row-stacks`), ruled at each bin
 *   (`rowBins`), a bin over the lane's most washed (`overBin`); a booking over its bins, `rowCard`, with how much is in each, `rowAmounts`,
 *   `rowAmount`, a grip at either end, `rowEdge`, where it is about to be cut, `rowCut`, what each part then says, `rowCutPart`, and, over it, the field an amount is typed in and
 *   its bar, `rowTyping`; and the reach of a lane whose booking is being stretched, `rowReach`. What stands over the links is in
 *   `overLinks`. In the Table each panel is a table of its own, `panelTable`, its tracks by what its bookings do
 *   (`data-panel-table`: `in`, `out`, or `holds`); a ledger's sub rows, `ledgerRow`, `ledgerName`, `ledgerTree`, its
 *   `ledgerMeter`, and a cell that says when an allocation lands, `tableLands`. What shares the selection's allocation wears a
 *   ring (`data-linked`): 2px a link away, 1px through a resource.
 * - A panel's summary (#2113): the band its rows scroll under, `summary`, as tall as the panel gives it (`--allocation-summary`):
 *   its title at the head of the row labels or of the times (`data-beside`), `summaryHead`, the button that folds it, `summaryTitle`,
 *   its caret, `summaryCaret`, and its words, `summaryText`, `summaryName`, `summaryNote`; and `summaryPlot`, whose bars are the
 *   shared stacked bars (`stackedBars`). In the Table, one line, `summaryLine`.
 * - Colour by (east-workspace#2172), over a booking's `card`, `rowCard` and `tableChip`, whose fill is the `itemColor` recipe's: its
 *   swatch 4px before its code, its bins' ticks over the fill; what a gesture marks it with keeps its own ground, and its words an ink that holds there.
 *   Its amount gives way before its code: on a lane to the end of its second line, where that has room (`cardFlow`), and across its bins altogether. A
 *   booking's `railBox` has its swatch alone, before its code, or over it where the rail has no room for both. Outside the selection's
 *   focus a card on a number's step says its code and its amount in the regular weight, its fill and its ink as they were.
 * - A run of the optimiser landing on the panels (#2098), under `panel` and `links`: what it added is unseen while each panel
 *   scrolls to its changes (`data-optimise-coming` on the root); then a booking drops into its place, one changed flares where it
 *   stands, and what a resource holds fills from its start — in the board's own order, by each one's `--optimise-delay`.
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { wholeOrNone } from "../../style/whole-or-none.js";
import { fontAwesomeSize } from "../icon-size.js";
import { centredLine, oneLineBox } from "../one-line-box.js";
import { CONFLICT_RING } from "../conflict-ring.js";
import { ELARA_RING } from "../elara-ring.js";
import { ITEM_SHARE } from "../item-color.js";
import { INSPECTOR_STATUS } from "./inspector.js";
import { heldToolbarSlot, retainedColumn, retainedRow, widestToolbarSlot } from "./loading.js";
import { linkRibbons, linkSelectedInk } from "./links/ribbons.js";
import { refusedEdit } from "../refused-mark.js";
import { planElementConflict, planElementFocus, planRowFocus } from "./plan/focus.js";
import { sourceTagBox } from "./rosterBuilder.js";
import { SUB_ROW_LAST, SUB_ROW_WELL, SUB_ROW_WELL_HOVER, subRowBranch, subRowStem } from "./subRows.js";
import { moveGhostBase, moveGhostSlots } from "./time/move-ghost.js";
import { nowBase, nowSlots } from "./time/now.js";
import { scheduleGroupBase, scheduleGroupSlots } from "./schedule-group.js";
import { schedulePaneBase, schedulePaneSlots } from "./schedule-pane.js";
import { schedulePickerBase, schedulePickerSlots } from "./schedule-picker.js";
import { timeRulerBase } from "./time/axis.js";
import { timeResizeEdge } from "./time/resize.js";

/** A head's caption (`LANE`, `HOUR`, `WEEK`, `RESOURCE`, a week): mono 10 / 600, tracked 0.16em, uppercase, `--ink-4`. */
const headLabel = {
    fontFamily: "mono", fontSize: "label.sm", fontWeight: "semibold", letterSpacing: "wider2", textTransform: "uppercase",
    fontVariantNumeric: "tabular-nums", color: "fg.subtle", whiteSpace: "nowrap",
} as const;
/** A head block's two rows: 24px over its rule, then 23px. */
const headUpper = { height: "24px", flexShrink: 0, display: "flex", alignItems: "center", boxSizing: "border-box", borderBottomWidth: "1px", borderColor: "border.subtle" } as const;
const headLower = { height: "23px", flexShrink: 0, display: "flex", alignItems: "center" } as const;
/** A mark's icon, at the line's size. */
const markIcon = fontAwesomeSize("9.5px");
/** The shared drop stages' frames, washes and ⊘ badge, off on a target: the board draws its own (A29, A32), as the mock does. */
const ownStages = {
    "&[data-drag-cell][data-drop-valid]::before": { content: "none" },
    "&[data-drag-cell][data-drop-active]::before": { content: "none" },
    "&[data-drag-cell][data-drop-invalid]::before": { content: "none" },
    "&[data-drag-cell][data-drop-invalid]::after": { content: "none" },
    "&[data-drag-cell][data-drop-invalid]": { cursor: "no-drop" },
} as const;
/** A refusal's wash: warn at 6% on the paper, opaque so a sticky label over it hides what scrolls under it (A29). */
const warnWash = "color-mix(in oklch, {colors.status.warn} 6%, {colors.bg.surface})";
/** A lane's width, as its panel gives it; 96px on a board without panels. The hours' column before them: none where the panel is mirrored. */
const LANE = "var(--allocation-lane, 96px)", LANES = `var(--allocation-lanes) * ${LANE}`, HOURS = "var(--allocation-hours, 48px)";
/** A resource's label column. */
const LABELS = "152px";
/** What is pinned over a panel's rows: its head, and its summary, as tall as the panel gives it. */
const PINNED = "calc(48px + var(--allocation-summary, 0px))";
/** The ring of what shares the selection's allocation (#2094): 2px of ink a link away, 1px through a resource. */
const linked = {
    "&[data-linked=direct]": { outline: "2px solid", outlineColor: "fg", outlineOffset: "1px" },
    "&[data-linked=through]": { outline: "1px solid", outlineColor: "fg.strong", outlineOffset: "1px" },
} as const;
/** Where a sub row's tree stands, under its row's caret, and how far its elbow runs: on the panel that holds, and in its ledger. */
const TREE = { left: "10px", reach: "18px" } as const, LEDGER_TREE = { left: "26px", reach: "18px" } as const;
/** An amount that is typed over takes the pointer, but under a drag: the text cursor says so before the double click does. */
const typedOver = {
    "&[data-typed]": { pointerEvents: "auto", cursor: "text", "&:hover": { textDecoration: "underline dotted", textUnderlineOffset: "2px" } },
    "[data-allocation-drag] &": { pointerEvents: "none" },
} as const;
/** A row that refuses the drag recedes, unless the pointer is on it (A27). */
const receded = "[data-refused]:not([data-drop-invalid]) &";
/** One of the app's columns in a table, in px. */
const COLUMN = 72;
/**
 * A panel's table's tracks (#2096), by what its bookings do — `in` where they land, `out` where they draw, `across` where each
 * has an amount for each of its bins — or `holds` for its ledger: as narrow as its words let it be, and wider from 860px of its own.
 */
const PANEL_TRACKS = {
    in: { narrow: ["62px 60px minmax(144px, 1.4fr) 60px", "minmax(150px, 1fr) 104px 92px 32px", 704], wide: ["76px 72px minmax(190px, 1.4fr) 72px", "minmax(168px, 1fr) 124px 108px 124px", 856] },
    out: { narrow: ["62px 60px minmax(144px, 1.4fr) 60px", "minmax(150px, 1fr) 60px 64px 32px", 632], wide: ["76px 72px minmax(190px, 1.4fr) 72px", "minmax(168px, 1fr) 80px 80px 124px", 800] },
    across: { narrow: ["72px 92px minmax(156px, 1.4fr) 60px", "minmax(112px, 1fr) 72px 96px 32px", 692], wide: ["84px 112px minmax(176px, 1.4fr) 64px", "minmax(116px, 1fr) 80px 104px 120px", 856] },
    holds: { narrow: ["92px 120px minmax(168px, 1fr) 56px 56px 60px", "minmax(96px, .5fr)", 648], wide: ["112px 136px minmax(200px, 1fr) 72px 72px 72px", "minmax(140px, .6fr)", 804] },
} as const;
/** A panel's table's own width from which its tracks and its cells' padding are the wider ones. */
const PANEL_WIDE = "@container allocation-table (min-width: 860px)";
/** A chip's own width from which its request's second words show: with less there is room for no more than a letter of them. */
const CHIP_WIDE = "@container allocation-chip (min-width: 190px)";
/** One table's tracks and least width, the app's columns — 72px each, after the quantity — in both. */
const panelTracks = ([before, after, least]: readonly [string, string, number]) => ({
    "--allocation-tracks": `${before} repeat(var(--allocation-columns), ${COLUMN}px) ${after}`,
    "--allocation-table-least": `calc(${least}px + var(--allocation-columns, 0) * ${COLUMN}px)`,
    "&[data-columns=none]": { "--allocation-tracks": `${before} ${after}` },
});
/** A row or the head of a panel's table: its tracks, and its cells 8px in, the first 16; 12 and 20 where it is wide. */
const panelColumns = {
    display: "grid", gridTemplateColumns: "var(--allocation-tracks)",
    "[data-panel-table] &": {
        "& > *": { paddingInline: "8px" }, "& > :first-of-type": { paddingInlineStart: "16px" },
        [PANEL_WIDE]: { "& > *": { paddingInline: "12px" }, "& > :first-of-type": { paddingInlineStart: "20px" } },
    },
} as const;
/** A panel's table under 860px says a row's status by its dot alone, its word in the title. */
const statusWordFold = { "[data-panel-table] & [data-status-word]": { display: "none", [PANEL_WIDE]: { display: "inline" } } } as const;
/** A Table cell's text: mono, one line, cut with an ellipsis. */
const tableText = { fontFamily: "mono", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 } as const;
/**
 * The line of a Table chip's words and of a dashed placeholder's (#1638): a whole 16px, centred in the 26px inside the
 * chip's edge. A chip holds words at three faces — its code's 11px, its quantity's 10.5px, its meta's 10px — and the
 * theme's line of 1.5 gave each its own, 16.5px, 15.75px and 15px, two of them at a fraction of a pixel under the edge.
 */
const CHIP_LINE = centredLine(26, 16);
/** A row's status word (A43): mono 10.5px 600 uppercase, tracked, ink-3. */
const statusWord = { fontSize: "label.md", fontWeight: "semibold", letterSpacing: "caps", textTransform: "uppercase", color: "fg.muted" } as const;

/** A booking's swatch on the line of its code: at the line's middle, whatever its words' baseline. */
const leadingSwatch = { "& > [data-item-swatch]": { alignSelf: "center" } } as const;

/** A line of a coloured booking's words, its amount beside it where it has room. */
const flowLine = { float: "left", clear: "left", maxWidth: "100%", marginRight: "4px", textAlign: "left" } as const;

/** An amount shown whole or not at all, on its line of 12px. */
const WHOLE_AMOUNT = wholeOrNone("12px");

/** A bin's tick on a number's step: a share of the step's ink, as the rule it is on paper is one of the steps itself. */
const STEP_TICK = `color-mix(in oklch, currentColor ${ITEM_SHARE.cell}%, transparent)`;

/**
 * A card's word on a number's step, outside the focus: its fill is its number and its ink the only one that holds there, so it stands
 * back by its weight, unless the pointer is on it. Its type is mono, so no word moves.
 */
const stepBack = { "[data-item-color=step][data-dim]:not(:hover) &": { fontWeight: "normal" } } as const;

/** A booking's card, whichever way its panel runs: its edge and its fill, by what it is and what is done with it (A13–A37). */
const cardFace = {
    boxSizing: "border-box", display: "flex", flexDirection: "column", justifyContent: "center",
    padding: "0 8px", borderWidth: "1px", borderStyle: "solid", borderColor: "border.strong", borderRadius: "sm",
    background: "bg.surface", cursor: "pointer", textAlign: "left", outlineOffset: "4px",
    "&[data-draggable]": { cursor: "grab", touchAction: "none" },
    "&:hover": { background: "bg.canvas" },
    "&[data-reserved]": { borderStyle: "dashed", borderColor: "fg.subtle" },
    "&[data-draft]": { borderStyle: "dashed", borderColor: "brand.solid", background: "brandTint" },
    "&[data-selected]": { borderStyle: "solid", borderColor: "fg", background: "bg.subtle" },
    "&[data-selected][data-draft]": { borderStyle: "dashed" },
    // Of two bins or more (#2093), its lines stay at its top, where a card of one has them.
    "&[data-bins]": { justifyContent: "flex-start", paddingTop: "1px" },
    // Outside the focus: the rule border and ink-4 words, unless the pointer is on it (A13); filled by its colour, it stays so.
    "&[data-dim]:not(:hover)": { borderColor: "border.subtle" },
    "&[data-dim]:not(:hover, [data-item-color=value], [data-item-color=step])": { background: "bg.surface" },
    ...linked,
    // A conflict not yet chosen, or a number outside its bounds: the warn ring at the booking's edge, over the bookings beside it.
    ...planElementConflict,
    // Hovered or selected, it rises over the link layer with its connector (A21).
    "&:hover, &[data-selected], &:focus-within": { zIndex: 6 },
    // A lit link's halo round its booking (A67): 1px of the strong ink, 4 outside it.
    "&[data-link-lit]": { outline: "1px solid", outlineColor: "fg.strong", outlineOffset: "4px" },
    ...planElementFocus,
    ...ownStages,
    // Its body dragged, the card it leaves is a dashed brand hole (A24).
    "&[data-dragging]": { borderStyle: "dashed", borderColor: "brand.solid", background: "transparent" },
    // A body's drop on it: its slot, or the reservation it fills (A37, A38).
    "&[data-drag-cell][data-drop-active]": { borderStyle: "dashed", borderColor: "brand.solid", background: "brandTint" },
    "&[data-drag-cell][data-drop-invalid]": { borderColor: "status.warn", background: warnWash },
    // Its resource's row under a connector's or a link's drag: ink-3 when the drop fits, warn when it refuses (A29) —
    // over the focus's dimming too.
    "&[data-drop-target=fits]": { borderColor: "fg.muted" },
    "&[data-drop-target=refused]": { borderStyle: "solid", borderColor: "status.warn", background: warnWash },
    "&[data-dim][data-drop-target=fits]": { borderColor: "fg.muted" },
    "&[data-dim][data-drop-target=refused]": { borderColor: "status.warn", background: warnWash },
    // A resource card's drag: every booking that refuses it in warn on the warn wash (A32); the one under the pointer as a drop's.
    "&[data-refuses]": { borderStyle: "solid", borderColor: "status.warn", background: warnWash },
    "&[data-dim][data-refuses]": { borderColor: "status.warn", background: warnWash },
    // Coloured, each ground a gesture gives it stands over the colour, its words in the ink that holds there: the drag layer marks
    // it as the pointer moves, and draws nothing again.
    "&[data-item-color][data-dragging]": { background: "transparent" },
    "&[data-item-color][data-drop-target=refused]": { background: warnWash },
    "&[data-item-color=step]:is([data-dragging], [data-drag-cell][data-drop-active], [data-drag-cell][data-drop-invalid], [data-drop-target=refused])": { color: "fg" },
    // Refused an edit, while its reason stands beside it (east-workspace#2079).
    ...refusedEdit,
    // Retained while a narrowing is read (#1398, CL5): its words in the third ink, its own edge kept.
    "[data-allocation-stale] &": { color: "fg.muted", "& *": { color: "inherit" } },
} as const;

/** The mark a panel's head wears while a run is about it: the Elara ring and its halo; pulsing while the run is out. */
const AIM_MARK = { boxShadow: ELARA_RING, transitionProperty: "box-shadow, color", transitionDuration: "{durations.fast}", transitionTimingFunction: "{easings.out}" } as const;
const AIM_PULSE = { animation: "optimise-aim calc({durations.slow} * 4) {easings.inOut} infinite", _motionReduce: { animation: "none" } } as const;
/** What the mark is drawn round: an open panel's head row, or a folded one's rail. */
const AIM_HEAD = ":is([data-dock-row], [data-collapsed])";
/**
 * The panels a run of the optimiser is about, said on their own heads while the eye's menu is on it and while it is out: an open
 * one's head row, a folded one's rail, each ringed whole, so the menu open over a part of it never hides it, its name in the
 * Elara ink. Never on what a panel holds: an item that glows is one a run changed.
 */
const AIMED = {
    [`&[data-optimise-aim] ${AIM_HEAD}`]: {
        position: "relative",
        "&::after": { content: '""', position: "absolute", inset: "4px", borderRadius: "md", pointerEvents: "none", ...AIM_MARK },
    },
    "&[data-optimise-aim] :is([role=tab], [role=tab] [data-tab-count], [data-dock-rail-icon], [data-dock-rail-label])": { color: "elara.ink" },
    [`&[data-optimise-aim=running] ${AIM_HEAD}::after`]: AIM_PULSE,
} as const;

/**
 * How a run of the optimiser lands on a panel (#2098), over the `optimise` recipe's own flares, which give each its time: a
 * booking is a card, or a Table's chip; what a resource holds is what its plot draws that is no booking and no ghost.
 */
const BOOKING = ":is([data-allocation-card], [data-allocation-chip])";
const HELD = "[data-allocation-plot] [data-op]:not([data-allocation-card], [data-allocation-ghost])";
const RUN_LANDS = {
    // About to: what it added, and what its resources come to hold, unseen until each comes in. A bar that was there fades out; what
    // is new was never seen, so it has no fade.
    [`[data-optimise-coming] & :is(${BOOKING}[data-op=add], ${HELD})`]: { opacity: 0 },
    [`[data-optimise-coming] & ${HELD}[data-op=chg]`]: { transitionProperty: "opacity", transitionDuration: "{durations.normal}" },
    [`[data-optimise-landing] & ${BOOKING}[data-op=add][data-fill=own]`]: { animationName: "allocation-land-add" },
    [`[data-optimise-landing] & ${BOOKING}[data-op=chg][data-fill=own]`]: { animationName: "allocation-land-change" },
    [`[data-optimise-landing] & ${HELD}[data-fill=own]`]: { animationName: "allocation-land-held" },
    "[data-optimise-landing] & [data-allocation-summary] [data-op][data-fill=own]": { animationName: "allocation-land-change" },
} as const;

export const allocationBuilderSlotRecipe = defineSlotRecipe({
    className: "east-allocation-builder",
    slots: [
        "root", "main", "status", ...schedulePickerSlots, "controls", "legendSwatch", "error", "empty", "narrowedEmpty",
        "head", "headCaption", "lanePane", "laneContent", "laneHead", "laneHeadCell", "laneName", "laneOffset", "laneMeta",
        "laneGrid", "laneBand", "laneHour", "laneCell", "card", "cardFlow", "cardTop", "cardCode", "cardQty", "cardLine", "cardTo", "cardLeft", "cardMark", "cardSource",
        "connector", "connectorMark", "channelHead", "resourcePane", "resourceHead", "ruler",
        "rulerRow", "rulerTick", "rulerLabel", "resourceRow", "resourceLabel", "resourceText", "resourceName", "resourceLine",
        "plot", "shade", "weekRule", "span", "bar", "barLabel", "overlap", "focusClear", "links", "linkLines", ...nowSlots,
        "lanePlaceholder", "rank", "reason", "runLabel", "runMeta", "fitsMarker", ...moveGhostSlots,
        ...scheduleGroupSlots, ...schedulePaneSlots, "bandCount", "table", "tablePane", "tableHead", "tableRow", "tableTime", "tableLane", "tableCell", "tableSpan",
        "tableResourceSpan", "tableUnits", "tableValue", "tableLoad", "tableStatus", "tableStatusDot", "tableChip", "tableChipIcon", "tableChipCode",
        "tableChipMeta", "tableChipButton", "tableSource", "tablePlaceholder", "tablePlaceholderText", "tableChipQty",
        "heldSlot", "widestSlot", "readLine", "tableReadLine", "tableUnreadCell",
        "panels", "panelSwitch", "panel", "panelChannel", "panelChannelHead", "railBoxes", "railBox", "railBoxCode", "railBoxAmount", "railBoxWhen",
        "binValue", "landingBin", "rowCaret", "rowStem", "subRow", "subRowLabel", "binTick", "cut", "cutAmount", "overLinks",
        "acrossRow", "rowBins", "overBin", "rowCard", "rowAmounts", "rowAmount", "rowCut", "rowCutPart", "rowEdge", "rowTyping", "rowReach",
        "panelTable", "ledgerRow", "ledgerName", "ledgerCaret", "ledgerTree", "ledgerMeter", "tableLands",
        "summary", "summaryHead", "summaryTitle", "summaryCaret", "summaryText", "summaryName", "summaryNote", "summaryPlot", "summaryLine",
    ],
    base: {
        ...nowBase,
        ...moveGhostBase,
        ...scheduleGroupBase,
        ...schedulePaneBase,
        ...schedulePickerBase,
        root: { height: "100%", minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column", background: "bg.surface", color: "fg" },
        main: { flex: 1, minHeight: 0, minWidth: 0, overflow: "hidden", display: "flex", flexDirection: "column" },
        status: INSPECTOR_STATUS,
        controls: { display: "flex", flexDirection: "column", gap: "8px", minWidth: 0 },
        // The mock's swatches, 16 × 10 (a link a 16 × 4 bar, a slot's status an 8px dot).
        legendSwatch: {
            width: "16px", height: "10px", flexShrink: 0, borderRadius: "sm", boxSizing: "border-box",
            "&[data-kind=booking]": { borderWidth: "1px", borderColor: "border.strong", background: "bg.surface" },
            "&[data-kind=draft]": { borderWidth: "1px", borderStyle: "dashed", borderColor: "brand.solid", background: "brandTint" },
            "&[data-kind=load]": { background: "brand.solid" },
            "&[data-kind=prior]": { borderWidth: "1px", borderColor: "border.strong", background: "bg.subtle" },
            "&[data-kind=next]": { borderWidth: "1px", borderStyle: "dashed", borderColor: "fg.subtle" },
            "&[data-kind=overlap]": { borderRadius: 0, borderLeftWidth: "1px", borderRightWidth: "1px", borderColor: "status.warn", background: "status.warnSubtle" },
            "&[data-kind=link]": { height: "4px", borderRadius: 0, background: "fg.muted" },
            "&[data-kind=draftLink]": { height: "4px", borderRadius: 0, background: "brand.solid" },
            "&[data-kind=empty]": { borderWidth: "1px", borderStyle: "dashed", borderColor: "border.strong" },
            "&[data-kind=reserved]": { width: "8px", height: "8px", borderRadius: "full", background: "brandMark" },
            "&[data-kind=free]": { width: "8px", height: "8px", borderRadius: "full", background: "fg.faint" },
        },
        error: { textStyle: "body.sm", color: "fg.danger", overflowWrap: "anywhere" },
        empty: { padding: "16px", textStyle: "body.sm", color: "fg.muted" },
        // The narrowing left nothing to show: the shared empty state, at the top of the area it empties.
        narrowedEmpty: { flex: 1, minHeight: 0, minWidth: 0, display: "flex", alignItems: "flex-start", justifyContent: "center", overflow: "auto", paddingTop: "24px", background: "bg.surface" },

        // ── The Timeline ── the panels' heads and panes.
        // Each pane's head: one 48px row across the board, over its 1px rule; every block in it 47px, 24 + 23. Over a card risen
        // over the links (6) as a scroll takes it under the head.
        head: {
            position: "sticky", top: 0, zIndex: 7, display: "flex", height: "48px", boxSizing: "border-box",
            borderBottomWidth: "1px", borderColor: "border.subtle", background: "bg.surface",
        },
        headCaption: {
            display: "flex", flexDirection: "column", flexShrink: 0,
            "& > span": headLabel, "& > span:first-of-type": headUpper, "& > span:last-of-type": headLower,
        },
        lanePane: {
            position: "relative", flex: "none", height: "100%", overflowY: "auto", overflowX: "hidden", overscrollBehavior: "contain",
            // Its scrollbar on the left, so the cards' right edge meets the link channel.
            direction: "rtl", scrollbarGutter: "stable", scrollSnapType: "y mandatory",
            // Rows snap under the pane's sticky head and its summary, never behind them.
            scrollPaddingTop: PINNED,
            borderRightWidth: "1px", borderColor: "border.subtle",
            // To the right of the panel its allocations are on (#2093), the mirror of one to its left: its hours and its scrollbar at its
            // right, and the channel at its left. In a panel its rule is the panel's own.
            "&[data-mirrored]": { direction: "ltr" },
            // Where one panel shows at a time its lanes may be wider than it: they scroll across under their heads.
            "&[data-in-panel]": { borderRightWidth: 0, flex: 1, minWidth: 0, minHeight: 0, "[data-allocation-narrow] &": { overflowX: "auto", direction: "ltr" } },
        },
        laneContent: { position: "relative", direction: "ltr", width: `calc(48px + ${LANES})`, "[data-mirrored] &": { "--allocation-hours": "0px" } },
        laneHead: {
            display: "grid", gridTemplateColumns: `48px repeat(var(--allocation-lanes), ${LANE})`, gridTemplateRows: "47px",
            "& > [data-head-caption] > span": { justifyContent: "flex-end", paddingRight: "12px" },
            "[data-mirrored] &": {
                gridTemplateColumns: `repeat(var(--allocation-lanes), ${LANE}) 48px`,
                "& > [data-head-caption]": { borderLeftWidth: "1px", borderColor: "border.subtle", "& > span": { justifyContent: "flex-start", paddingRight: 0, paddingLeft: "8px" } },
            },
        },
        laneHeadCell: {
            display: "flex", flexDirection: "column", minWidth: 0, borderLeftWidth: "1px", borderColor: "border.subtle",
        },
        laneName: {
            ...headUpper, gap: "8px", padding: "0 8px", whiteSpace: "nowrap",
            fontFamily: "mono", fontSize: "label.sm", fontWeight: "semibold", letterSpacing: "widest", fontVariantNumeric: "tabular-nums", color: "fg",
        },
        laneOffset: { fontWeight: "medium", letterSpacing: "normal", color: "fg.subtle" },
        laneMeta: {
            ...headLower, display: "block", minWidth: 0, padding: "0 4px", lineHeight: "23px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
            fontFamily: "mono", fontSize: "label.xs", fontWeight: "medium", fontVariantNumeric: "tabular-nums", color: "fg.subtle",
            // A day not read yet: its figures' placeholder, an 8 bar on the line's middle (#1398).
            "&[data-pending]": { display: "flex", alignItems: "center" },
        },
        laneGrid: { position: "relative", height: "calc(var(--allocation-rows) * 36px)" },
        // A slot index's band across the lanes: 36px a booking of its largest batch, its hour at the left.
        laneBand: {
            position: "absolute", left: 0, right: 0, top: "calc(var(--band-row) * 36px)", height: "calc(var(--band-span) * 36px)",
            boxSizing: "border-box", borderBottomWidth: "1px", borderColor: "border.subtle", pointerEvents: "none", scrollSnapAlign: "start",
            // Retained while a narrowing is read (#1398, CL5): its rule dashed.
            "[data-allocation-stale] &": { borderBottomStyle: "dashed", borderBottomColor: "border.strong" },
        },
        laneHour: {
            position: "absolute", left: 0, top: "12px", width: "48px", boxSizing: "border-box", paddingRight: "12px", textAlign: "right", lineHeight: "12px",
            fontFamily: "mono", fontSize: "label.sm", fontWeight: "medium", fontVariantNumeric: "tabular-nums", color: "fg.subtle",
            "[data-mirrored] &": { left: "auto", right: 0, paddingRight: 0, paddingLeft: "8px", textAlign: "left" },
        },
        laneCell: {
            position: "absolute", left: `calc(${HOURS} + var(--cell-lane) * ${LANE})`, top: "calc(var(--cell-row) * 36px)", width: LANE,
            height: "calc(var(--cell-span) * 36px)", boxSizing: "border-box", borderLeftWidth: "1px", borderColor: "border.subtle",
            ...ownStages, "&[data-drag-cell][data-drop-active]": { background: "transparent" },
            // Retained while a narrowing is read (#1398, CL5): the shared retained column's rules.
            "[data-allocation-stale] &": retainedColumn,
        },
        // During a body's, a Library card's or a resource card's drag every free lane hour is a dashed target, 4px in; the one under the
        // pointer brand-tint (A24, A32); a picked request's in the brand (A11); a resource that would not take a reservation's in warn (A32).
        lanePlaceholder: {
            display: "none", position: "absolute", inset: "4px", boxSizing: "border-box", borderWidth: "1px", borderStyle: "dashed",
            borderColor: "border.strong", borderRadius: "sm", pointerEvents: "none",
            "[data-allocation-drag=body] &, [data-allocation-drag=request] &, [data-allocation-drag=removed] &, [data-allocation-drag=resource] &": { display: "block" },
            "[data-allocation-pick] &": { display: "block", borderColor: "brand.solid" },
            "[data-allocation-drag=resource][data-reserve=refused] &": { borderColor: "status.warn", background: warnWash },
            "[data-drop-active] > &": { borderColor: "brand.solid", background: "brandTint" },
        },
        // A booking's card, 88 × 28 at its lane and grid row (A16).
        card: {
            position: "absolute", zIndex: 2, left: `calc(${HOURS} + 4px + var(--card-lane) * ${LANE})`, top: "calc(4px + var(--card-row) * 36px)",
            width: `calc(${LANE} - 8px)`, height: "calc(var(--card-bins, 1) * 36px - 8px)", ...cardFace,
            // Its words 8px in, and 4 on a phone's lanes, narrower than 96px, where a mark or its source stands beside its resource.
            paddingInline: `clamp(4px, calc(${LANE} - 88px), 8px)`,
            // With a swatch, 4 from 104px down: its amount may stand beside its resource, which takes more of its line than a code.
            "[data-allocation-narrow] &": { "&:has(> [data-allocation-flow])": { paddingInline: `clamp(4px, calc(${LANE} - 100px), 8px)` } },
        },
        // A coloured booking's words on a lane (east-workspace#2172): its swatch takes of its first line, so its amount stands, whole, at the
        // end of the first of its two lines with room for it, and is not there where neither has. Each line is a float, which the amount goes
        // beside and never moves; below them both, it is past this box's end.
        cardFlow: { height: "24px", overflow: "hidden", textAlign: "right", fontFamily: "mono", fontSize: "label.md", lineHeight: "12px" },
        // On a lane, its code whole, and its quantity after it whole or not there: short of room for both, the quantity wraps
        // under the line's 12px, a row's gap clear of it.
        cardTop: {
            display: "flex", alignItems: "baseline", gap: "4px", minWidth: 0, lineHeight: "12px",
            "[data-allocation-lanes] &": { flexWrap: "wrap", height: "12px", overflow: "hidden" },
            "[data-allocation-flow] > &": flowLine,
            ...leadingSwatch,
        },
        cardCode: {
            flex: 1, "[data-allocation-lanes] &": { flex: "1 0 auto", maxWidth: "100%" }, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
            fontFamily: "mono", fontSize: "label.md", fontWeight: "semibold", color: "fg",
            // After a swatch, 9px and the gap, it starts from its own width, and gives way before it wraps out of sight.
            "[data-item-swatch] + &": { flexBasis: "auto" },
            "[data-allocation-lanes] [data-item-swatch] + &": { maxWidth: "calc(100% - 13px)" },
            "[data-reserved] &": { color: "fg.muted" },
            "[data-draft] &": { color: "brandPressed" },
            "[data-dim]:not(:hover) &": { color: "fg.subtle" },
            ...stepBack,
        },
        cardQty: {
            flex: "none", whiteSpace: "nowrap", fontFamily: "mono", fontSize: "label.md", fontWeight: "medium", fontVariantNumeric: "tabular-nums",
            color: "fg.strong", "[data-dim]:not(:hover) &": { color: "fg.subtle" }, ...stepBack,
            // Across its bins, after a swatch, it shows whole or not at all, and gives way before its source or its code does: each bin says its own.
            "[data-item-swatch] ~ &": { ...WHOLE_AMOUNT, flex: "0 1e12 auto", alignSelf: "flex-start", marginInlineStart: "-4px", "&::before": { ...WHOLE_AMOUNT["&::before"], width: "4px" } },
            "[data-allocation-flow] > &": { display: "inline-block", verticalAlign: "top" },
        },
        // A loaded booking's ends in its source: where it is starts from its own width, so the tag gives way before it does.
        cardLine: { display: "flex", alignItems: "center", gap: "4px", minWidth: 0, lineHeight: "12px",
            "&:has(> [data-allocation-source]) > [data-allocation-to]": { flexBasis: "auto" },
            // Its source takes a share of the card's width, not of its own words'.
            "[data-allocation-flow] > &": { ...flowLine, "&:has(> [data-allocation-source])": { width: "100%" } } },
        // A card 88 wide has 26px left beside a five-letter resource. A `bare` tag has 4px less edge and padding than the
        // others, so its first letters and an ellipsis take 24px, not 28; and it stands 2px off the words, its own fill round it.
        cardSource: { ...sourceTagBox("11px", "4px", "50%"),
            "& > [data-slot=sourceTag]": { maxWidth: "calc(100% - 2px)", marginInlineStart: "2px", "&:not([data-icon])": { minWidth: "24px" } } },
        cardTo: {
            flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
            fontFamily: "mono", fontSize: "label.xs", fontVariantNumeric: "tabular-nums", color: "fg.subtle",
            "& > svg, & > [data-icon]": { ...markIcon, display: "inline-block", verticalAlign: "-1px", marginRight: "4px" },
            "& [data-unlinked]": { fontStyle: "italic", fontWeight: "normal" },
        },
        // What a split booking's allocations leave (A70): `4 m³ unallocated` in warn-text 600 after where it is, a warning a dimmed card keeps, as its flags do.
        cardLeft: { color: "fg.warning", fontWeight: "semibold" },
        // A card's marks (A16): the app's flags, ⚠ overlap, ● over max, ↓ under min.
        cardMark: {
            ...markIcon, flex: "none", display: "inline-flex", alignItems: "center", justifyContent: "center",
            "&[data-mark=overlap], &[data-mark=under]": { color: "status.warn" },
            "&[data-mark=over]": { color: "status.neg" },
            "&[data-mark=flag]": { width: "auto", height: "auto", fontFamily: "mono", fontSize: "label.xs", fontWeight: "semibold", lineHeight: "12px", color: "fg.warning", whiteSpace: "nowrap" },
        },
        // The connector: a 22px target on the card's right edge, centred where the link leaves; shown hovered or selected (A21).
        connector: {
            position: "absolute", right: "-12px", top: "calc(50% - 11px)", zIndex: 3, width: "22px", height: "22px", display: "none", placeItems: "center",
            padding: 0, cursor: "crosshair", touchAction: "none", background: "transparent",
            "[data-mirrored] &": { right: "auto", left: "-12px" },
            "[data-allocation-card]:hover > &": { display: "grid" },
            "[data-allocation-card][data-selected] > &": { display: "grid" },
            "&:focus-visible": { display: "grid" },
            ...planElementFocus,
        },
        // Inside it a 10px square in a 1.5px paper ring: filled linked, hollow not linked.
        connectorMark: {
            width: "10px", height: "10px", boxSizing: "border-box", borderWidth: "1.5px", borderStyle: "solid", borderRadius: 0,
            borderColor: "fg.muted", background: "fg.muted", boxShadow: "0 0 0 1.5px {colors.bg.surface}",
            "&[data-state=unlinked]": { borderColor: "status.warn", background: "bg.surface" },
            "&[data-state=draft]": { borderColor: "brand.solid", background: "brand.solid" },
            "[data-dim]:not(:hover) &": { borderColor: "fg.faint", background: "fg.faint", "&[data-state=unlinked]": { background: "bg.surface" } },
        },
        channelHead: {
            flexShrink: 0, height: "48px", boxSizing: "border-box", display: "flex", flexDirection: "column",
            borderBottomWidth: "1px", borderColor: "border.subtle",
            "& > span:first-of-type": headUpper,
            "& > span:last-of-type": { ...headLower, justifyContent: "center", color: "fg.subtle", "& svg": fontAwesomeSize("10px") },
            // A run about the links between the two panels beside it.
            "[data-optimise-aim] > &": { "& svg": { color: "elara.ink", borderRadius: "sm", padding: "3px", boxSizing: "content-box", ...AIM_MARK } },
            "[data-optimise-aim=running] > &": { "& svg": AIM_PULSE },
        },
        resourcePane: {
            position: "relative", flex: 1, minWidth: 0, height: "100%", overflow: "auto", overscrollBehavior: "contain", scrollSnapType: "y mandatory", scrollPaddingTop: PINNED,
            // A scroll the board makes to a row lands on it before the rows there are mounted: no snap until they are.
            "&[data-snap-suspended]": { scrollSnapType: "none" },
        },
        resourceHead: {
            "& > [data-head-caption]": {
                position: "sticky", left: 0, zIndex: 2, width: LABELS, boxSizing: "border-box", background: "bg.surface",
                borderRightWidth: "1px", borderColor: "border.subtle", "& > span": { padding: "0 12px 0 20px" },
            },
        },
        // The ruler over the plot: the weeks over the days, on the plot's own scale.
        ruler: { position: "relative", flex: 1, minWidth: 0, display: "flex", flexDirection: "column", "&[data-allocation-days]": { cursor: "pointer" } },
        rulerRow: {
            ...timeRulerBase.rulerRow,
            "&[data-time-ruler=units]": { height: "24px", boxSizing: "border-box", borderBottomWidth: "1px" },
            "&[data-time-ruler=ticks]": { height: "23px", borderBottomWidth: 0 },
        },
        rulerTick: {
            ...timeRulerBase.rulerTick, fontWeight: "medium", textTransform: "none", color: "fg.subtle", borderLeftWidth: 0,
            "[data-time-ruler=units] > &": {
                ...headLabel, justifyContent: "flex-start", padding: "0 12px", overflow: "hidden", borderLeftWidth: "1px", borderColor: "border.subtle",
            },
            // The focus's hold, in ink (A13).
            "&[data-marked]": { color: "fg", fontWeight: "semibold" },
            // The plan day: its tick on a 16px brand badge.
            "&[data-now] > [data-tick-label]": {
                height: "16px", display: "inline-flex", alignItems: "center", padding: "0 4px", borderRadius: "sm",
                background: "brand.solid", color: "bg.surface", fontWeight: "semibold", lineHeight: 1,
            },
        },
        rulerLabel: { ...timeRulerBase.rulerLabel, padding: 0, background: "transparent" },
        // A resource row, 36px (A18–A20).
        resourceRow: {
            position: "relative", display: "flex", height: "36px", boxSizing: "border-box", borderBottomWidth: "1px", borderColor: "border.subtle",
            cursor: "pointer", scrollSnapAlign: "start", background: "bg.surface",
            "&:hover": { background: "bg.canvas" },
            "&[data-selected]": { background: "bg.subtle" },
            ...planRowFocus,
            ...ownStages,
            // Under the pointer during a drag: brand-tint when it fits, warn 6% when it refuses (A29).
            "&[data-drag-cell][data-drop-active]": { background: "brandTint" },
            "&[data-drag-cell][data-drop-invalid]": { background: warnWash },
        },
        resourceLabel: {
            position: "sticky", left: 0, zIndex: 3, flex: "none", width: LABELS, boxSizing: "border-box", display: "flex", alignItems: "center",
            gap: "8px", padding: "0 12px 0 20px", background: "inherit", borderRightWidth: "1px", borderColor: "border.subtle",
        },
        resourceText: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "2px" },
        resourceName: {
            fontFamily: "mono", fontSize: "label.lg", fontWeight: "semibold", lineHeight: "14px", color: "fg",
            whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            [receded]: { color: "fg.subtle" },
            ...linked,
        },
        // Its line: ink-4; neg-text over max, warn-text overlapping or under min, both 600 (A19).
        resourceLine: {
            fontFamily: "mono", fontSize: "label.xs", fontWeight: "medium", lineHeight: "12px", fontVariantNumeric: "tabular-nums", color: "fg.subtle",
            whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            "&[data-tone=danger]": { color: "fg.danger", fontWeight: "semibold" },
            "&[data-tone=warning]": { color: "fg.warning", fontWeight: "semibold" },
        },
        // A stacking context of its own: what it draws over itself — the now line, a preview's bar — stays under the sticky resource
        // column as the pane scrolls right, and under the head as it scrolls down, never over them.
        plot: { position: "relative", flex: 1, minWidth: 0, isolation: "isolate" },
        shade: { position: "absolute", top: 0, bottom: 0, background: "bg.canvas", pointerEvents: "none" },
        weekRule: { position: "absolute", top: 0, bottom: 0, width: "1px", background: "border.subtle", pointerEvents: "none" },
        // The focus's hold, banded across the plot (A13).
        span: { position: "absolute", top: 0, bottom: 0, background: "brandTint", opacity: 0.7, pointerEvents: "none" },
        // A row's bars, top 8px, 20px tall (A20).
        bar: {
            position: "absolute", top: "8px", height: "20px", boxSizing: "border-box", display: "flex", alignItems: "center", overflow: "hidden",
            borderRadius: "sm", pointerEvents: "none",
            "&[data-kind=prior]": { zIndex: 1, background: "bg.subtle", borderWidth: "1px", borderStyle: "solid", borderColor: "border.strong" },
            "&[data-kind=next]": { zIndex: 1, borderWidth: "1px", borderStyle: "dashed", borderColor: "fg.subtle" },
            "&[data-kind=load]": { zIndex: 2, background: "brand.solid" },
            "&[data-kind=load][data-draft]": { background: "brandTint", borderWidth: "1px", borderStyle: "dashed", borderColor: "brand.solid" },
            "&[data-kind=load][data-over]": { borderWidth: "1px", borderStyle: "solid", borderColor: "status.neg" },
            "&[data-kind=load][data-focus]": { outline: "2px solid", outlineColor: "fg", outlineOffset: "1px" },
            ...linked,
            // A move's own bar on an open row (#2095) takes the pointer where it is a grip, or its booking's actions stand on it.
            "&[data-allocation-landing]": { pointerEvents: "auto", overflow: "visible", "&[data-draggable]": { cursor: "grab", touchAction: "none" } },
            // Moved, it lets the pointer through to the bins it may land in, which are under it, until the drop is done.
            "[data-allocation-drag=land] &&": { pointerEvents: "none" },
            // A conflict not yet chosen: the warn ring at the load's edge — its focus its own outline just outside it.
            "&[data-kind=load][data-conflict]": { boxShadow: CONFLICT_RING, zIndex: 3 },
            // A lit link's halo round its resource's load (A67).
            "&[data-kind=load][data-link-lit]": { outline: "1px solid", outlineColor: "fg.strong", outlineOffset: "4px" },
            // A ranked fit's preview of the hold: brand-tint, dashed (A28).
            "&[data-kind=preview]": { zIndex: 3, background: "brandTint", borderWidth: "1px", borderStyle: "dashed", borderColor: "brand.solid" },
            // Today's load, a day not read yet: the placeholder's fill, where the load starts, unseen at its footprint until
            // the frame's reveal says so (#1398, CL4).
            "&[data-kind=pending]": { zIndex: 2, background: "bg.subtle", "&[data-unrevealed]": { visibility: "hidden" } },
            // Receded (A27): the load on paper-3, the jobs on paper-2 and the rules.
            [receded]: {
                "&[data-kind=load]": { background: "bg.subtle", borderWidth: "1px", borderStyle: "solid", borderColor: "border.strong" },
                "&[data-kind=load][data-over]": { borderColor: "status.neg" },
                "&[data-kind=prior]": { background: "bg.canvas", borderColor: "border.subtle" },
                "&[data-kind=next]": { borderColor: "border.strong" },
            },
            // What a refusal is about — the load over max, the job in the way — outlined in warn (A27).
            "&[data-refusal]": { outline: "1px solid", outlineColor: "status.warn", outlineOffset: "2px" },
        },
        barLabel: {
            padding: "0 8px", fontFamily: "mono", fontSize: "label.sm", fontWeight: "semibold", lineHeight: "18px", fontVariantNumeric: "tabular-nums",
            whiteSpace: "nowrap", color: "fg.muted",
            "[data-kind=next] > &": { color: "fg.subtle" },
            "[data-kind=load] > &": { color: "bg.surface" },
            "[data-kind=load][data-draft] > &": { color: "brandPressed" },
            "[data-kind=preview] > &": { color: "brandPressed" },
            // Receded, the load's figure in ink-4 and the jobs' names gone (A27). The figure's says its row first: nested
            // under it, the load would be looked for outside the row, and its figure stay the solid bar's.
            "[data-refused]:not([data-drop-invalid]) [data-kind=load] > &": { color: "fg.subtle" },
            [receded]: {
                "[data-kind=prior] > &": { visibility: "hidden" },
                "[data-kind=next] > &": { visibility: "hidden" },
            },
        },
        // A hold running into the next job: the warn wash, its sides ruled, the full row high.
        overlap: {
            position: "absolute", top: 0, bottom: 0, zIndex: 0, boxSizing: "border-box", background: "status.warnSubtle",
            borderLeftWidth: "1px", borderRightWidth: "1px", borderColor: "status.warn", pointerEvents: "none",
        },
        // The focus's links (§11), from the cards through the channel to each row's leading edge, over the panes' rows.
        links: {
            // As wide as the board: the links keep to their bounds, and a selected caption's × may overhang the resource rows' edge, as the mock's does.
            ...linkRibbons, position: "absolute", left: 0, right: 0, top: "48px", zIndex: 5, overflow: "hidden", pointerEvents: "none",
            // On a board of panels, under each panel's own row and its head.
            "[data-allocation-panels] > &": { top: "92px" },
            // A draft link is the brand's; a lit one the brand's darker step.
            "& [data-tone=draft] [data-plan-ribbon-band]": { stroke: "brand.solid" },
            "& [data-tone=draft] [data-plan-ribbon-head]": { fill: "brand.solid" },
            "& [data-tone=draft][data-lit] [data-plan-ribbon-band]": { stroke: "brandPressed" },
            "& [data-tone=draft][data-lit] [data-plan-ribbon-head]": { fill: "brandPressed" },
            // During a drag, a link into the resource the drag rests on: ink-2 where the drop fits, warn where it refuses (A65).
            "& [data-tone=fits] [data-plan-ribbon-band]": { stroke: "fg.strong" },
            "& [data-tone=fits] [data-plan-ribbon-head]": { fill: "fg.strong" },
            "& [data-tone=refused] [data-plan-ribbon-band]": { stroke: "status.warn" },
            "& [data-tone=refused] [data-plan-ribbon-head]": { fill: "status.warn" },
            // The links a run of the optimiser added or changed, for the highlight (#1409): outlined, never filled — the casing in the
            // Elara edge, the band and the heads the Elara wash, a soft glow round them, the caption in the Elara ink — so a result's
            // many links stay readable; hovered, the Elara colour itself. They fade in as the result lands.
            // The stretch links share between two panels (#2094) is drawn as they are. The glow is round a line's casings together,
            // under its ink, so no piece of it glows over another where it splits; a lit link has its own.
            "& :is([data-plan-ribbon-casing], [data-plan-trunk-casing])[data-tone=elara] [data-plan-casing=band]": { stroke: "elara.edge" },
            "& :is([data-plan-ribbon-casing], [data-plan-trunk-casing])[data-tone=elara] [data-plan-casing=head]": { fill: "elara.edge", stroke: "elara.edge" },
            "& :is([data-plan-casings], [data-plan-link][data-lit])[data-tone=elara]": { filter: "drop-shadow(0 0 3px {colors.elara.soft})" },
            "& :is([data-plan-link], [data-plan-link-trunk])[data-tone=elara] [data-plan-ribbon-band]": { stroke: "elara.wash" },
            "& :is([data-plan-link], [data-plan-link-trunk])[data-tone=elara] [data-plan-ribbon-head]": { fill: "elara.wash" },
            "& [data-plan-link][data-tone=elara][data-lit] [data-plan-ribbon-band]": { stroke: "elara" },
            "& [data-plan-link][data-tone=elara][data-lit] [data-plan-ribbon-head]": { fill: "elara" },
            "& [data-plan-ribbon-label][data-tone=elara] [data-plan-ribbon-caption]": { fill: "elara.ink" },
            "[data-optimise-landing] &": {
                "& :is([data-plan-link], [data-plan-link-trunk], [data-plan-ribbon-casing], [data-plan-trunk-casing], [data-plan-ribbon-label])[data-tone=elara]": {
                    animation: "optimise-fade-in 600ms {easings.out} both",
                },
            },
            // A run about to land has its links drawn with its bookings, never before them (#2098).
            "[data-optimise-coming] &": { "& [data-tone=elara]": { opacity: 0 } },
            _motionReduce: { "& [data-tone=elara]": { animation: "none" } },
            // While a run's links show, the layer runs behind the cards (#1409, ruled 26 Oct 2026): a result's many links pass under the
            // cards they cross — surfacing in the gaps between the lanes and in the channel — never over their words; a drag brings it back up.
            "&[data-under]": { zIndex: 1 },
            // The selected link, in the ink, at rest (A68); during a drag its caption keeps its outline alone.
            "[data-allocation-timeline]:not([data-allocation-drag]) > &": linkSelectedInk,
            // A caption takes the pointer as its line does, in the strong ink while lit; a grip, a hand to pick it up (A69).
            "& [data-plan-ribbon-label]": { pointerEvents: "auto", cursor: "pointer" },
            "& [data-plan-ribbon-label][data-allocation-grip]": { cursor: "grab", touchAction: "none" },
            "& [data-plan-ribbon-label][data-lit] [data-plan-ribbon-caption]": { fill: "fg.strong" },
            "& [data-link]": { ...linkRibbons["& [data-link]"], pointerEvents: "stroke" },
            "& [data-link][data-allocation-grip]": { touchAction: "none" },
            // Keyboard focus: a caption's knockout ringed in the focus ink; a reservation's line, which has no caption, in it.
            "& [data-plan-ribbon-label]:focus-visible, & [data-link]:focus-visible": { outline: "none" },
            "& [data-plan-ribbon-label]:focus-visible [data-plan-ribbon-knockout]": { stroke: "border.focus", strokeWidth: "2px" },
            "& [data-plan-link]:has(> [data-link]:focus-visible) [data-plan-ribbon-band]": { stroke: "border.focus" },
            // During a drag nothing of a link takes the pointer: what lies under it is the drop's target (A26).
            "[data-allocation-drag] > &": { "& [data-link], & [data-plan-ribbon-label]": { pointerEvents: "none" } },
        },
        // What follows the pointer during a drag (A69), over the links: a link's or a connector's new line, over the cards too, as
        // the mock's own layer does.
        linkLines: {
            ...linkRibbons, position: "absolute", left: 0, right: 0, top: "48px", zIndex: 5, overflow: "hidden", pointerEvents: "none",
            "[data-allocation-panels] > &": { top: "92px" },
            "[data-allocation-drag=link] > &, [data-allocation-drag=port] > &": { zIndex: 7 },
        },
        // A ranked fit's badge, #1 #2 #3 before its name (A28): a one-line box, its figure on a line its own 16px.
        rank: {
            display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "none", minWidth: "16px", ...oneLineBox(16, 0), boxSizing: "border-box",
            padding: "0 4px", borderRadius: "sm", background: "brand.solid",
            fontFamily: "mono", fontSize: "label.sm", fontWeight: "semibold", fontVariantNumeric: "tabular-nums", color: "bg.surface",
        },
        // A row's reason at the plot's right: a ranked fit's always, any row's under the pointer (A29).
        // In a panel that scrolls across it stands at the end of what shows (`--reason-end`).
        reason: {
            display: "none", position: "absolute", right: "var(--reason-end, 22px)", top: "10px", zIndex: 5, padding: "0 4px", borderRadius: "sm", background: "bg.surface",
            fontFamily: "mono", fontSize: "label.xs", fontWeight: "semibold", lineHeight: "16px", fontVariantNumeric: "tabular-nums", color: "fg.strong",
            whiteSpace: "nowrap", pointerEvents: "none",
            "&[data-refused]": { color: "fg.warning" },
            "& svg": fontAwesomeSize("9.5px"),
            "[data-ranked] &": { display: "block" },
            "[data-drop-active] &": { display: "block" },
            "[data-drop-invalid] &": { display: "block" },
        },
        // A refusing run's label, over its rows at the plot's right; it steps aside while the pointer is in the run (A27).
        runLabel: {
            position: "absolute", right: "var(--reason-end, 22px)", zIndex: 5, ...oneLineBox(20), display: "inline-flex", alignItems: "center", gap: "8px", padding: "0 8px",
            boxSizing: "border-box", borderWidth: "1px", borderStyle: "solid", borderColor: "status.warn", borderRadius: "sm", background: "bg.surface",
            fontFamily: "mono", fontSize: "label.sm", fontWeight: "semibold", fontVariantNumeric: "tabular-nums", color: "fg.warning",
            whiteSpace: "nowrap", pointerEvents: "none",
            "& svg": fontAwesomeSize("10px"),
            "&[data-pointer]": { visibility: "hidden" },
        },
        runMeta: { fontWeight: "medium", color: "fg.muted" },
        // The fits marker at the pane's edge, 12px in from the plot's start: a drop on it goes to the #1 (A31).
        fitsMarker: {
            position: "absolute", left: `calc(${LABELS} + 12px)`, zIndex: 8, ...oneLineBox(28), display: "inline-flex", alignItems: "center", gap: "8px",
            padding: "0 12px", boxSizing: "border-box", borderWidth: "1px", borderStyle: "dashed", borderColor: "brand.solid", borderRadius: "md",
            background: "bg.surface", fontFamily: "mono", fontSize: "label.md", fontWeight: "semibold", fontVariantNumeric: "tabular-nums",
            color: "brandPressed", whiteSpace: "nowrap", pointerEvents: "auto",
            "& svg": fontAwesomeSize("10.5px"),
            ...ownStages,
            "&[data-drag-cell][data-drop-active]": { background: "brandTint" },
            "&[data-drag-cell][data-drop-invalid]": { borderColor: "status.warn", background: warnWash },
        },
        // ── The Table ── at least as wide as its tracks need (`--allocation-table-least`), scrolling inside its panel; the bands
        // are the shared group band's.
        table: {
            position: "relative", flex: 1, minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column", overflow: "hidden", background: "bg.surface",
        },
        tablePane: { flex: 1, minHeight: 0, minWidth: 0, overflow: "auto", overscrollBehavior: "contain" },
        // A band's row count: a one-line box with no edge (#1638), its figure on a line its own 16px.
        bandCount: {
            display: "inline-flex", alignItems: "center", ...oneLineBox(16, 0), padding: "0 4px", borderRadius: "sm", background: "bg.subtle",
            fontFamily: "mono", fontSize: "label.sm", fontWeight: "semibold", fontVariantNumeric: "tabular-nums", color: "fg.strong",
        },
        // The column heads: 36px, mono 10px 600 uppercase, tracked, ink-4, over a rule.
        tableHead: {
            alignItems: "center", height: "36px", boxSizing: "border-box", borderBottomWidth: "1px", borderColor: "border.subtle", background: "bg.surface",
            fontFamily: "mono", fontSize: "label.sm", fontWeight: "semibold", letterSpacing: "label", textTransform: "uppercase", color: "fg.subtle",
            // A heading longer than its column — the app's own words (#1338) — ends in an ellipsis, its title the whole.
            "& > span": { padding: "0 12px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
            "& > span:first-of-type": { paddingLeft: "20px" },
            "& > span:last-of-type": { paddingRight: "20px" },
            "& > [data-align=end]": { textAlign: "right" },
            ...panelColumns, ...statusWordFold,
        },
        // A row, 36px over its rule: paper-2 under the pointer, paper-3 selected (A44).
        tableRow: {
            alignItems: "center", height: "36px", boxSizing: "border-box", borderBottomWidth: "1px", borderColor: "border.subtle",
            background: "bg.surface", cursor: "default",
            "&:hover": { background: "bg.canvas" },
            "&[data-selected]": { background: "bg.subtle" },
            // A conflict not yet chosen, or a number outside its bounds: the warn ring, inside the row's edge — it runs the
            // table's width.
            "&:is([data-conflict], [data-bounds])": { outline: "1px solid {colors.status.warn}", outlineOffset: "-1px" },
            // Refused an edit, while its reason stands beside it (east-workspace#2079).
            ...refusedEdit,
            // Retained while a narrowing is read (#1398, CL5): the shared retained row.
            "[data-allocation-stale] &": retainedRow,
            ...panelColumns,
            // In a panel's table (#2096) a booking on several resources is one row, a 36px line an allocation: each cell on its own line.
            "&[data-lines]": { height: "calc(var(--row-lines) * 36px)", gridTemplateRows: "repeat(var(--row-lines), 36px)", "& > *": { gridRow: "var(--cell-line, 1)" } },
        },
        tableTime: { ...tableText, padding: "0 12px 0 20px", fontSize: "label.lg", fontWeight: "medium", color: "fg.muted", "&[data-holds]": { color: "fg" } },
        tableLane: { ...tableText, padding: "0 12px", fontSize: "label.md", fontWeight: "medium", color: "fg.muted" },
        tableCell: { minWidth: 0, height: "28px", padding: "0 12px", display: "flex", alignItems: "center", ...ownStages,
            "&[data-drag-cell][data-drop-active]": { background: "transparent" }, "&[data-drag-cell][data-drop-invalid]": { background: "transparent" } },
        tableSpan: { gridColumn: "span var(--allocation-request-span)" },
        tableResourceSpan: { gridColumn: "span 2" },
        tableUnits: { ...tableText, padding: "0 12px", textAlign: "right", fontSize: "label.lg", fontWeight: "medium", color: "fg", "&[data-tone=danger]": { color: "fg.danger", fontWeight: "semibold" } },
        // The app's column: its tone in warn-text 600 (A43).
        tableValue: { ...tableText, padding: "0 12px", fontSize: "label.lg", fontWeight: "medium", color: "fg", "&[data-tone=warning]": { color: "fg.warning", fontWeight: "semibold" } },
        // The load line, ink-2 500; neg-text over max, warn-text overlapping or under min, both 600 (A43, A19).
        tableLoad: {
            ...tableText, padding: "0 12px", display: "flex", alignItems: "center", gap: "4px", fontSize: "label.md", fontWeight: "medium", color: "fg.strong",
            "& > span:first-of-type": { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" },
            "&[data-tone=danger]": { color: "fg.danger", fontWeight: "semibold" },
            "&[data-tone=warning]": { color: "fg.warning", fontWeight: "semibold" },
            // What a ledger says of no move: what was there before, or a figure that is not in view (#2096).
            "&[data-quiet]": { fontStyle: "italic", fontWeight: "normal", color: "fg.muted" },
        },
        // The status: an 8px dot and the word, mono 10.5px 600 uppercase, ink-3.
        tableStatus: { ...tableText, padding: "0 20px 0 12px", display: "flex", alignItems: "center", gap: "8px", ...statusWord, ...statusWordFold },
        tableStatusDot: {
            flex: "none", width: "8px", height: "8px", borderRadius: "full", background: "fg.faint",
            "[data-status='Not linked'] > &": { background: "status.warn" },
            "[data-status=Check] > &": { background: "status.warn" },
            "[data-status=Unsaved] > &": { background: "fg.subtle" },
            "[data-status=Reserved] > &": { background: "brandMark" },
            "[data-status=Committed] > &": { background: "status.pos" },
        },
        // A chip, 28px on the rule-strong border: a draft dashed in the brand on brand-tint; dragged, a dashed hole (A16).
        tableChip: {
            flex: 1, minWidth: 0, height: "28px", lineHeight: CHIP_LINE, boxSizing: "border-box", display: "flex", alignItems: "center", gap: "8px", padding: "0 4px 0 8px",
            borderWidth: "1px", borderStyle: "solid", borderColor: "border.strong", borderRadius: "sm", background: "bg.surface",
            "&[data-draggable]": { cursor: "grab", touchAction: "none" },
            "&[data-draft]": { borderStyle: "dashed", borderColor: "brand.solid", background: "brandTint" },
            "&[data-dragging]": { borderStyle: "dashed", borderColor: "brand.solid", background: "transparent" },
            // A resource card's drag over a row's resource (A32): dashed in the brand when it takes it, warn when it refuses it.
            "&[data-verdict=fits]": { borderStyle: "dashed", borderColor: "brand.solid" },
            "&[data-verdict=refused]": { borderColor: "status.warn", background: warnWash },
            // Coloured, what a gesture makes of it stands over the colour, in the ink that holds there, as a card's does.
            "[data-drop-active] > &": {
                borderStyle: "dashed", borderColor: "brand.solid", background: "brandTint",
                "&[data-item-color]": { background: "brandTint" }, "&[data-item-color=step]": { color: "fg" },
            },
            "&[data-item-color][data-dragging]": { background: "transparent" },
            "&[data-item-color=step][data-dragging]": { color: "fg" },
            // A loaded booking's ends in its source, in the place of its buttons: the words before it start from their own width.
            "& > :has(+ [data-allocation-source])": { flex: "1 1 auto", marginInlineEnd: "auto" },
            // In a panel's table a resource's chip holds its amount too, in the narrower column; under 860px a request's is as close.
            "&:is([data-allocation-chip=resource], [data-allocation-chip=part])": { "[data-panel-table] &": { gap: "4px" } },
            "&[data-allocation-chip=request]": { containerType: "inline-size", containerName: "allocation-chip", "[data-panel-table] &": { gap: "4px", [PANEL_WIDE]: { gap: "8px" } },
                // Its swatch is 4px before its code at either gap.
                "& > [data-item-swatch]": { [PANEL_WIDE]: { marginInlineEnd: "-4px" } } },
            ...linked,
            ...planElementFocus,
        },
        tableSource: sourceTagBox("15px", "8px", "50%"),
        tableChipIcon: {
            ...fontAwesomeSize("9.5px"), flex: "none", display: "inline-flex", alignItems: "center", justifyContent: "center", color: "fg.subtle",
            "&[data-icon-role=chevron]": { ...fontAwesomeSize("10px"), width: "20px", color: "fg.muted" },
            "[data-allocation-placeholder] > &": { ...fontAwesomeSize("10px"), "&[data-icon-role=refused]": { display: "none" } },
            "[data-allocation-cell-side][data-drop-invalid] > [data-allocation-placeholder] > &, [data-allocation-placeholder][data-verdict=refused] > &": {
                "&[data-icon-role=idle]": { display: "none" }, "&[data-icon-role=refused]": { display: "inline-flex", color: "fg.warning" },
            },
        },
        tableChipCode: {
            ...tableText, flex: "none", maxWidth: "60%", fontSize: "label.lg", fontWeight: "semibold", color: "fg", "[data-draft] > &": { color: "brandPressed" },
            // An allocation's resource gives way before its chip leaves the cell, cut with an ellipsis (A71); a draft allocation's in the brand.
            "[data-allocation-chip=part] &": { flex: "0 1 auto", maxWidth: "none" },
            "[data-allocation-chip=part][data-draft] &": { color: "brandPressed" },
        },
        // A request's second words, whole or cut with an ellipsis, and none where there is room for a letter alone: its title has them.
        tableChipMeta: { ...tableText, flex: 1, fontSize: "label.sm", fontWeight: "normal", color: "fg.subtle", display: "none", [CHIP_WIDE]: { display: "block" } },
        // An allocation's quantity (A71): mono 10.5 / 500 in ink-2, a draft's in the brand's darker step, as a card's quantity is.
        tableChipQty: { ...tableText, flex: "none", fontSize: "label.md", fontWeight: "medium", color: "fg.strong", "[data-allocation-chip=part][data-draft] &": { color: "brandPressed" } },
        // A chip's chevron and ×: 20px targets, ink-3.
        tableChipButton: {
            flex: "none", width: "20px", height: "20px", display: "grid", placeItems: "center", padding: 0, marginLeft: "auto", borderRadius: "sm",
            background: "transparent", color: "fg.muted", cursor: "pointer",
            "& + &": { marginLeft: 0 },
            "& svg": fontAwesomeSize("10px"),
            "&[data-allocation-chip-remove] svg": fontAwesomeSize("11px"),
            "&:hover": { background: "bg.canvas" },
            // On a number's step it is in the step's ink, so what is under the pointer is a tint of that, never paper.
            "[data-item-color=step] &": { "&:hover": { background: `color-mix(in oklch, currentColor ${ITEM_SHARE.light}%, transparent)` } },
            ...planElementFocus,
        },
        // A dashed placeholder (A45): `no request`, `no resource`, italic ink-4; during a body's drag a free row's says what a drop does.
        tablePlaceholder: {
            flex: 1, minWidth: 0, height: "28px", lineHeight: CHIP_LINE, boxSizing: "border-box", display: "flex", alignItems: "center", gap: "8px", padding: "0 4px 0 8px",
            borderWidth: "1px", borderStyle: "dashed", borderColor: "border.strong", borderRadius: "sm", background: "transparent", textAlign: "left",
            fontFamily: "mono", fontSize: "label.md", fontWeight: "normal", fontStyle: "italic", color: "fg.subtle",
            "&:is(button)": { cursor: "pointer" },
            "&[data-open]": { borderColor: "brand.solid" },
            // A loaded reservation's ends in its source, as a loaded booking's chip does.
            "&:has(> [data-allocation-source]) > [data-say]": { flexBasis: "auto" },
            ...planElementFocus,
            // During a drag or a pick (A45): the brand where a drop or a click takes it, warn where it refuses; under the pointer, its words.
            "&[data-verdict=fits], &[data-verdict=pick]": { borderColor: "brand.solid" },
            "&[data-verdict=pick]": { color: "brandPressed", fontStyle: "normal" },
            "&[data-verdict=refused]": { borderColor: "status.warn", background: warnWash, color: "fg.warning", fontStyle: "normal" },
            "[data-allocation-cell-side][data-drop-valid] > &": { borderColor: "brand.solid" },
            "[data-allocation-cell-side][data-drop-active] > &": { background: "brandTint", color: "brandPressed", fontStyle: "normal" },
            "[data-allocation-cell-side][data-drop-invalid] > &": { borderColor: "status.warn", background: warnWash, color: "fg.warning", fontStyle: "normal" },
        },
        // Its words: idle; during a drag or a pick what a drop does, `doesn't fit`, or a pick's `click to book … here`; under the pointer
        // a drop's words, or a refusal's reason itself (A45).
        tablePlaceholderText: {
            flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            "&[data-say=drop], &[data-say=refused], &[data-say=reason], &[data-say=pick]": { display: "none" },
            "[data-verdict=refused] > &": { "&[data-say=idle]": { display: "none" }, "&[data-say=refused]": { display: "block" } },
            "[data-verdict=pick] > &": { "&[data-say=idle]": { display: "none" }, "&[data-say=pick]": { display: "block" } },
            "[data-allocation-cell-side][data-drop-active] > * > &": { "&[data-say=idle], &[data-say=pick]": { display: "none" }, "&[data-say=drop]": { display: "block" } },
            "[data-allocation-cell-side][data-drop-invalid] > * > &": { "&[data-say=idle], &[data-say=pick]": { display: "none" }, "&[data-say=refused]": { display: "block" } },
            "[data-allocation-cell-side][data-drop-invalid] > *:has([data-say=reason]) > &": { "&[data-say=refused]": { display: "none" }, "&[data-say=reason]": { display: "block" } },
        },
        // The focus chip's ×, a 16px target (A81).
        focusClear: {
            width: "16px", height: "16px", display: "grid", placeItems: "center", padding: 0, borderRadius: "sm", color: "inherit", cursor: "pointer",
            "&:hover": { background: "bg.surface" }, "& svg": fontAwesomeSize("10px"), ...planElementFocus,
        },
        // ── A day's read (#1398) ── the toolbar's status, issues and Publish held from cold load (CL1).
        heldSlot: heldToolbarSlot,
        // The status's and the issues' slots, each the widest of what it may say, so the toolbar holds still as they change (#1595).
        widestSlot: widestToolbarSlot,
        // Said once across the lane cells of the first row in view (CL11, CL13): from the hour column's rule over every lane,
        // a row high but its rule; the paper over the lanes' rules, so they never cross its words. It takes no pointer but its
        // Retry, and steps aside while a drag or a pick marks the cells under it.
        readLine: {
            position: "absolute", zIndex: 1, left: HOURS, top: "calc(var(--band-row) * 36px)", width: `calc(${LANES})`, height: "35px",
            boxSizing: "border-box", display: "flex", alignItems: "center", minWidth: 0, padding: "0 12px", overflow: "hidden",
            borderLeftWidth: "1px", borderColor: "border.subtle", background: "bg.surface", pointerEvents: "none",
            "& button": { pointerEvents: "auto" },
            "[data-allocation-drag] &, [data-allocation-pick] &": { visibility: "hidden" },
            // In a panel that runs across it starts where the plot does, and is as wide as its words: the bins go on beside it.
            "&[data-across]": { left: LABELS, width: "auto" },
        },
        // A Table row's line, said once across its columns (CL11).
        tableReadLine: { gridColumn: "1 / -1", display: "flex", alignItems: "center", minWidth: 0, padding: "0 20px", overflow: "hidden" },
        // A Table placeholder row's cell: its column's shape, at the real cells' insets (CL2).
        tableUnreadCell: {
            display: "flex", alignItems: "center", minWidth: 0, height: "100%", padding: "0 12px", overflow: "hidden",
            "&:first-of-type": { paddingLeft: "20px" }, "&:last-of-type": { paddingRight: "20px" }, "&[data-align=end]": { justifyContent: "flex-end" },
        },
        // ── A board of panels (#2093) ── the panels side by side, a rule between each and the next; the links over them all.
        panels: { position: "relative", flex: 1, minHeight: 0, minWidth: 0, display: "flex", overflow: "hidden", isolation: "isolate", background: "bg.surface",
            "&[data-narrow]": { flexDirection: "column" } },
        // Its row's range is words where a tab's count is a number: they keep their own case.
        panel: { flex: "none", minWidth: 0, minHeight: 0, height: "100%", display: "flex", "&[data-fill]": { flex: "1 1 0" }, "& [data-tab-count]": { textTransform: "none" }, ...RUN_LANDS, ...AIMED },
        // Under 480px one panel shows at a time (#2097), the strip that switches them over it: under a finger its names are 44px
        // tall by their boxes, the one way from a panel to the next.
        panelSwitch: { flex: "none", padding: "8px", borderBottomWidth: "1px", borderColor: "border.subtle", background: "bg.surface", _coarse: { "& [role=radio]": { minHeight: "44px" } } },
        // The channel two open neighbours' links cross, 48px of paper-2 from under the panels' rows to the bottom; over it, as tall as they are.
        panelChannel: { flex: "none", display: "flex", flexDirection: "column", width: "48px", height: "100%", background: "bg.canvas" },
        panelChannelHead: { flex: "none", height: "44px", boxSizing: "border-box", borderBottomWidth: "1px", borderColor: "border.subtle" },
        // ── A folded panel's rail ── what it has that shares the selection's allocation: rows across the rail between hairlines, as
        // the panel beside it draws its own, never boxes in it. Everything listed is joined to the selection, so none wears a ring for it.
        railBoxes: { display: "flex", flexDirection: "column", width: "100%", borderTopWidth: "1px", borderColor: "border.subtle" },
        railBox: {
            flex: "none", boxSizing: "border-box", width: "100%", padding: "6px 0", display: "flex", flexDirection: "column", alignItems: "center",
            borderBottomWidth: "1px", borderColor: "border.subtle", background: "transparent", color: "fg", overflow: "hidden", cursor: "pointer",
            fontFamily: "mono", fontVariantNumeric: "tabular-nums", letterSpacing: "-0.03em", whiteSpace: "nowrap",
            "&:hover": { background: "bg.canvas" },
            // The selection's own: its fill, as the row selected beside it has.
            "&[data-selected]": { background: "bg.subtle" },
            ...planRowFocus,
        },
        railBoxCode: {
            fontSize: "label.lg", fontWeight: "semibold", lineHeight: "14px",
            // A booking's swatch before it, or, where the rail has no room for both, over it: neither is ever cut.
            "&:has(> [data-item-swatch])": { display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: "2px 4px" },
        },
        // The amount, then its unit: one that does not fit wraps out of sight, whole, never cut.
        // On a resource it is in the brand, its bar's own colour.
        railBoxAmount: {
            display: "flex", flexWrap: "wrap", justifyContent: "center", columnGap: "0.25em", width: "100%", height: "14px", overflow: "hidden",
            fontSize: "label.md", fontWeight: "medium", lineHeight: "14px", color: "fg.strong", "[data-look=load] > &": { color: "brandPressed" },
        },
        railBoxWhen: { fontSize: "label.xs", fontWeight: "medium", lineHeight: "12px", color: "fg.subtle" },
        // ── The panel that holds (#2094) ── a figure in each bin of a bar, a hair of its ink between two.
        binValue: {
            flex: "1 1 0", minWidth: 0, display: "flex", alignItems: "center", justifyContent: "center", fontVariantNumeric: "tabular-nums",
            "&:not(:first-of-type)": { boxShadow: "inset 1px 0 0 color-mix(in srgb, currentColor 30%, transparent)" },
            ...typedOver,
        },
        // A bin a landing may be moved to (#2095), under its bar: the brand's tint where a drop there is taken, warn where it is not.
        landingBin: {
            position: "absolute", top: 0, bottom: 0, ...ownStages,
            "&[data-drag-cell][data-drop-active]": { background: "brandTint" }, "&[data-drag-cell][data-drop-invalid]": { background: warnWash },
        },
        rowCaret: {
            position: "absolute", left: "3px", top: "50%", transform: "translateY(-50%)", width: "14px", height: "20px", display: "grid", placeItems: "center",
            padding: 0, borderRadius: "sm", background: "transparent", color: "fg.muted", cursor: "pointer", "& svg": fontAwesomeSize("9px"),
            "&:hover": { color: "fg" }, ...planElementFocus,
        },
        // An open row's tree, the shared one: its stem under the caret, down through its sub rows on the well, the last one's to its middle.
        rowStem: subRowStem(TREE.left),
        // One whose amount is being typed stands over the rows beside it, as what the field refuses is said under it.
        subRow: { background: SUB_ROW_WELL, "&:hover": { background: SUB_ROW_WELL_HOVER }, "&:has([data-cell-field])": { zIndex: 4 } },
        subRowLabel: { paddingLeft: "34px", paddingRight: "8px", ...subRowBranch(TREE.left, TREE.reach), "&[data-last]": SUB_ROW_LAST },
        // ── The panel that books ── a card's bins, a 6px tick at each on both its edges.
        binTick: {
            position: "absolute", left: 0, top: "calc(var(--tick-bin) * 36px - 5px)", width: "6px", height: "1px", background: "border.strong", pointerEvents: "none",
            "&[data-edge=end]": { left: "auto", right: 0 },
            "[data-draft] > &": { background: "brand.solid" },
            "[data-item-color=step] > &": { background: STEP_TICK },
        },
        // A card about to be cut (#2095) is still one card: its lane shows through at the cut, between two dashed brand edges.
        cut: {
            position: "absolute", left: "-1px", right: "-1px", top: "calc(var(--cut-bin) * 36px - 10px)", height: "10px", boxSizing: "border-box", background: "bg.surface", pointerEvents: "none",
            borderTopWidth: "1px", borderBottomWidth: "1px", borderStyle: "dashed", borderColor: "brand.solid",
        },
        // What the part after the cut takes, at its top, as the card says its own at its.
        cutAmount: {
            position: "absolute", right: "8px", top: "calc(var(--cut-bin) * 36px + 2px)", fontFamily: "mono", fontSize: "label.md", fontWeight: "medium", lineHeight: "12px",
            fontVariantNumeric: "tabular-nums", color: "fg.strong", whiteSpace: "nowrap", pointerEvents: "none",
        },
        // ── The panel that books across ── a lane's row, as tall as the bookings that overlap in it. Its label is what is pressed; its
        // plot is ruled at each bin. A row whose card has its bar, or a field, over it stands over the rows beside it.
        acrossRow: {
            height: "calc(var(--row-stacks, 1) * 36px)", cursor: "default", "&:hover": { background: "bg.surface" }, "&[data-selected]:hover": { background: "bg.subtle" },
            "&:has([data-cell-field]), &:has([data-allocation-selected-bar])": { zIndex: 4 },
            "&[data-stretched]": { zIndex: 5 },
            // Every lane takes a drop, so none is outlined to say so: the one under the pointer is washed, and what would land is drawn on its bins.
            "& > [data-allocation-plot]": { ...ownStages, "&[data-drag-cell][data-drop-active]": { background: "bg.canvas" }, "&[data-drag-cell][data-drop-invalid]": { background: warnWash },
                // With a card picked, a press on a bin books it there.
                "[data-allocation-pick] &": { cursor: "pointer" } },
            "& > [role=button]": { cursor: "pointer", alignItems: "flex-start", paddingTop: "4px", "&:hover": { background: "bg.canvas" }, ...planElementFocus, outlineOffset: "-2px" },
        },
        rowBins: {
            position: "absolute", inset: 0, pointerEvents: "none", backgroundImage: "linear-gradient(to right, {colors.border.subtle} 1px, transparent 1px)", backgroundSize: "calc(100% / var(--row-bins)) 100%",
        },
        // A bin with more in it than its lane takes: flagged where it is, whatever stands there.
        overBin: { position: "absolute", top: 0, bottom: 0, background: "color-mix(in srgb, {colors.status.neg} 10%, transparent)", boxShadow: "inset 0 -2px 0 {colors.status.neg}" },
        // A booking over its bins, 4px in from its first's edge and its last's, 28px tall in its own 36px. One that goes on past the period
        // runs to the panel's edge, open there. During a drag it lets the pointer through to the lane under it, but for a lane's own card's.
        rowCard: {
            position: "absolute", zIndex: 2, left: "calc(var(--card-from) * 100% + 4px)", top: "calc(4px + var(--card-stack) * 36px)", width: "calc(var(--card-wide) * 100% - 8px)", height: "28px",
            ...cardFace, justifyContent: "flex-start", paddingTop: "1px", outlineOffset: "1px",
            "&[data-before]": { left: "calc(var(--card-from) * 100% - 1px)", width: "calc(var(--card-wide) * 100% - 3px)", borderInlineStartStyle: "dotted", borderStartStartRadius: 0, borderEndStartRadius: 0 },
            "&[data-after]": { width: "calc(var(--card-wide) * 100% - 4px)", borderInlineEndStyle: "dotted", borderStartEndRadius: 0, borderEndEndRadius: 0 },
            "&[data-before][data-after]": { width: "100%" },
            "[data-allocation-drag]:not([data-allocation-drag=resource]) &": { pointerEvents: "none" },
            // Stretched, it is drawn where it would be; it is still there to come back to.
            "&[data-stretching]": { opacity: 0, "--item-rest": "0" },
            "&[data-allocation-landing-card]": { zIndex: 7, pointerEvents: "none" },
            "&[data-allocation-ghost]": { zIndex: 1, pointerEvents: "none" },
        },
        // How much is in each of its bins, centred on the bin itself: over the card and the 4px and the edge either side of it.
        rowAmounts: {
            position: "absolute", left: "-5px", right: "-5px", bottom: 0, height: "14px", display: "flex", pointerEvents: "none",
            "[data-before] > &": { left: "0" }, "[data-after] > &": { right: "0" },
        },
        rowAmount: {
            position: "relative", flex: "1 1 0", minWidth: 0, textAlign: "center", fontFamily: "mono", fontSize: "label.md", fontWeight: "medium", lineHeight: "13px", fontVariantNumeric: "tabular-nums", color: "fg.strong",
            // A tick at the bin's edge, in the card's lower half.
            "&:not(:first-of-type)::before": { content: "''", position: "absolute", left: 0, bottom: 0, width: "1px", height: "8px", background: "border.strong" },
            "[data-draft] > * > &": { color: "brandPressed", "&:not(:first-of-type)::before": { background: "brand.solid" } },
            "[data-item-color=step] > * > &": { "&:not(:first-of-type)::before": { background: STEP_TICK } },
            "&[data-empty]": { color: "fg.subtle" },
            "&[data-over]": { color: "fg.danger", fontWeight: "semibold" },
            ...typedOver,
        },
        // Where it is about to be cut: its lane shows through, between two dashed brand edges, as an upright card's does.
        rowCut: {
            position: "absolute", top: "-1px", bottom: "-1px", left: "calc(-5px + (100% + 10px) * var(--cut-bin) / var(--card-bins) - 5px)", width: "10px", boxSizing: "border-box", background: "bg.surface", pointerEvents: "none",
            borderLeftWidth: "1px", borderRightWidth: "1px", borderStyle: "dashed", borderColor: "brand.solid",
        },
        // What a part of it says while it is about to be cut: its code and its own total, over its own bins.
        rowCutPart: {
            position: "absolute", top: "1px", left: "calc(-5px + (100% + 10px) * var(--part-from) / var(--card-bins))", width: "calc((100% + 10px) * var(--part-bins) / var(--card-bins))", boxSizing: "border-box", padding: "0 13px",
            display: "flex", alignItems: "baseline", gap: "4px", lineHeight: "12px", pointerEvents: "none",
            ...leadingSwatch,
        },
        rowEdge: { ...timeResizeEdge("x", "data-edge"), padding: 0, background: "transparent", color: "fg.muted", touchAction: "none", "[data-allocation-drag] &": { pointerEvents: "none" } },
        // Over a card, the selected one's height above the rest included, as wide as its bins: the field an amount of it is typed in, and its bar.
        rowTyping: {
            position: "absolute", zIndex: 7, left: "calc(var(--card-from) * 100%)", top: "calc(4px + var(--card-stack) * 36px)", width: "calc(var(--card-wide) * 100%)", height: "28px", pointerEvents: "none",
            "& > *": { pointerEvents: "auto" },
        },
        // While a booking's end is dragged its lane takes the pointer wherever it strays.
        rowReach: { position: "absolute", left: 0, right: 0, top: "-200vh", bottom: "-200vh" },
        // What stands over the links: the selected card's bar, and a selected bar's.
        overLinks: { position: "absolute", inset: 0, zIndex: 8, pointerEvents: "none", "& > *": { position: "absolute" }, "& > * > *": { pointerEvents: "auto" } },
        // ── The Table of a board of panels (#2096) ── each open panel a table with its own scroll, its tracks its own width's.
        panelTable: {
            containerType: "inline-size", containerName: "allocation-table", flex: 1, height: "100%", minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column",
            "& > [data-panel-table]": {
                "&[data-panel-table=in]": { ...panelTracks(PANEL_TRACKS.in.narrow), [PANEL_WIDE]: panelTracks(PANEL_TRACKS.in.wide) },
                "&[data-panel-table=out]": { ...panelTracks(PANEL_TRACKS.out.narrow), [PANEL_WIDE]: panelTracks(PANEL_TRACKS.out.wide) },
                "&[data-panel-table=across]": { ...panelTracks(PANEL_TRACKS.across.narrow), [PANEL_WIDE]: panelTracks(PANEL_TRACKS.across.wide) },
                "&[data-panel-table=holds]": { ...panelTracks(PANEL_TRACKS.holds.narrow), [PANEL_WIDE]: panelTracks(PANEL_TRACKS.holds.wide) },
            },
        },
        // ── A panel's summary (#2113) ── the band under its head, which its rows scroll under, over a card risen over the links as the
        // head is; its title's column, or the times' at either side, then the bars, a column each.
        summary: {
            position: "sticky", top: "48px", zIndex: 7, display: "flex", height: "var(--allocation-summary)", boxSizing: "border-box",
            borderBottomWidth: "1px", borderColor: "border.strong", background: "bg.surface",
            "&[data-beside=timesAfter]": { flexDirection: "row-reverse" },
        },
        // It stays as the panel scrolls across, over its bars, as the row labels do.
        summaryHead: {
            position: "sticky", left: 0, zIndex: 3, flex: "none", width: LABELS, boxSizing: "border-box", background: "bg.surface", borderRightWidth: "1px", borderColor: "border.subtle",
            "[data-beside=times] > &": { position: "relative", width: "48px", borderRightWidth: 0 },
            "[data-beside=timesAfter] > &": { position: "relative", width: "48px", borderRightWidth: 0, borderLeftWidth: "1px" },
        },
        // Its words are a row's: as tall as one, its name and its line where a row's are, whatever the band's own height. Folded, the
        // one line is at the band's middle. Beside times, at the times' own edge.
        summaryTitle: {
            position: "relative", display: "flex", alignItems: "center", width: "100%", height: "35px", boxSizing: "border-box", padding: "0 12px 0 20px",
            background: "transparent", textAlign: "left", cursor: "pointer",
            "[data-allocation-summary]:not([data-open]) &": { height: "27px" },
            "[data-beside=times] &": { padding: "0 12px 0 0", textAlign: "right" },
            "[data-beside=timesAfter] &": { padding: "0 0 0 8px" },
            ...planElementFocus,
        },
        // On its name's line, where a row's caret is; beside times, on their outer side.
        summaryCaret: {
            position: "absolute", left: "3px", top: "3.5px", width: "14px", height: "14px", display: "grid", placeItems: "center", color: "fg.muted", "& svg": fontAwesomeSize("9px"),
            "[data-allocation-summary]:not([data-open]) &": { top: "6.5px" },
            "[data-beside=times] &": { left: "-2px" }, "[data-beside=timesAfter] &": { left: "auto", right: "2px" },
            "button:hover > &": { color: "fg" },
        },
        // Beside times it has a name alone, on a row's first line. Folded beside labels, its name and its words are on one line, and
        // short of room for both the words stand alone: the name wraps under the line, out of sight.
        summaryText: {
            flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "2px", minHeight: "28px",
            "[data-allocation-summary]:not([data-open]) &": {
                flexFlow: "row-reverse wrap", justifyContent: "flex-end", alignItems: "baseline", gap: "14px 6px", minHeight: 0, height: "14px", overflow: "hidden",
            },
        },
        summaryName: {
            maxWidth: "100%",
            "[data-beside=times] &, [data-beside=timesAfter] &": { fontSize: "label.xs" },
            "[data-beside=times]:not([data-open]) &": { flex: "1 1 100%" },
        },
        summaryNote: { maxWidth: "100%", "[data-allocation-summary]:not([data-open]) &": { order: -1 } },
        // The bars' column is a stacking context: a bar stays under the title as the panel scrolls across.
        summaryPlot: { position: "relative", flex: 1, minWidth: 0, isolation: "isolate" },
        // In the Table its title and its words are one line over the heads, from the first head's own edge.
        summaryLine: {
            flex: "none", display: "flex", alignItems: "baseline", gap: "8px", height: "28px", boxSizing: "border-box", padding: "7px 16px 0", minWidth: 0, overflow: "hidden",
            borderBottomWidth: "1px", borderColor: "border.subtle", background: "bg.surface", "& > :first-of-type": { flex: "none" },
        },
        // A ledger's sub row, on the well: what was there, then each move; the selected booking's own on the selected fill.
        ledgerRow: { background: SUB_ROW_WELL, "&:hover": { background: SUB_ROW_WELL_HOVER }, "&[data-selected]": { background: "bg.subtle" } },
        ledgerName: { position: "relative", display: "flex", alignItems: "center", gap: "4px", "[data-panel-table] &&": { paddingLeft: "8px" } },
        // Its caret stands in the flow before the name.
        ledgerCaret: {
            flex: "none", width: "20px", height: "20px", display: "grid", placeItems: "center", padding: 0, borderRadius: "sm", background: "transparent", color: "fg.muted",
            cursor: "pointer", "& svg": fontAwesomeSize("9px"), "&:hover": { color: "fg" }, ...planElementFocus,
        },
        ledgerTree: { position: "relative", alignSelf: "stretch", ...subRowBranch(LEDGER_TREE.left, LEDGER_TREE.reach), "&[data-last]": SUB_ROW_LAST },
        ledgerMeter: { display: "flex", alignItems: "center", minWidth: 0, "& > *": { flex: "1 1 0" } },
        // When an allocation lands, a button that moves it: its words underlined under the pointer.
        tableLands: {
            display: "inline-flex", alignItems: "center", gap: "4px", cursor: "pointer", "& svg": { ...fontAwesomeSize("9px"), color: "fg.muted" },
            "&:hover > span": { textDecoration: "underline", textUnderlineOffset: "3px" }, ...planElementFocus,
        },
    },
});
