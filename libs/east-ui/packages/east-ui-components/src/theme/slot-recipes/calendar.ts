/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Calendar geometry uses the builders' text, state, time and inspector styles. A period's read (#1398): a period not
 * read yet washes its regions (`monthWash` below a month cell's date) and its counts are placeholders (`unreadMeta`); a
 * failed one says so in its timeline's first row (`readLine`), its agenda's other cards blank (`data-blank`); and a newer read of the period shown keeps its events,
 * retained (`data-calendar-stale` on main, CL5): its columns', rows' and cells' rules dashed, its events' and cards' words
 * in the third ink — the shared retained parts — and its events and their edges the default cursor, taking no gesture
 * (CL8). A resource's shading past the cap (#1424): the Plan's booked-vs-free bar
 * along each period (`shadeBar`) and its no-data hatch (`shadeHatch`). A paged resource kind's columns in the Resources
 * view (#1424): each drawn at its own offset in a content box as wide as all of them, only those around the view drawn
 * (`data-paged`); its places not read on the timeline, the shared unloaded run's rows in the timeline's own (`runRow`,
 * `runHead`, `runPlot`). An event's colour while Colour by is on (east-workspace#2172) is the `itemColor` recipe's, mixed
 * into the paper it stands on (`--item-paper`): a block's, a chip's and a bar's the panel's, a card's the surface.
 */
import { defineSlotRecipe } from "@chakra-ui/react";
import { fontAwesomeSize } from "../icon-size.js";
import { oneLineBox } from "../one-line-box.js";
import { refusedEdit } from "../refused-mark.js";
import { RAIL_ODD_MARK } from "./builder-footer.js";
import { INSPECTOR_STATUS } from "./inspector.js";
import { BOOKED_FILL, NO_DATA_HATCH } from "./plan/cells.js";
import { PLAN_OVERLAP_RING, planElementConflict, planElementDrafted, planElementFocus, planElementSelected } from "./plan/focus.js";
import { retainedColumn, retainedRow } from "./loading.js";
import { moveGhostSlots, moveGhostBase } from "./time/move-ghost.js";
import { scheduleAgenda, scheduleAgendaGroup, scheduleAgendaHead, scheduleCard, scheduleCardActions, scheduleCardHead, scheduleCardTitle, scheduleCardTitleRow } from "./schedule-agenda.js";
import { scheduleGroupBase, scheduleGroupSlots } from "./schedule-group.js";
import { schedulePaneBase, schedulePaneSlots } from "./schedule-pane.js";
import { rowsBase } from "./plan/rows.js";
import { shellBase } from "./plan/shell.js";
import { nowSlots, nowBase } from "./time/now.js";
import { timeAxisText, timeHeaderText, timeRulerBase } from "./time/axis.js";
import { timeResizeEdge } from "./time/resize.js";
import { CONFLICT_RING } from "../conflict-ring.js";
import { TOOLBAR_TEXT, TOOLBAR_WORDS_LINE } from "../toolbar-row.js";

/**
 * A column of the Resources view over a paged resource kind (#1424), at its own offset: past the hour column, its place
 * (`--calendar-column-at`) of the columns' share of the content box, which is as wide as every column at a resource
 * column's least (`timeGridContent`'s minimum) — so a column drawn sits where it would with every column drawn, and no
 * grid holds a track a column (a browser lays out so many tracks no further: Firefox stops at 10,000 lines).
 */
const PAGED_COLUMN = {
    position: "absolute",
    top: 0,
    left: "calc(56px + var(--calendar-column-at) * (100% - 56px) / var(--calendar-columns))",
    width: "calc((100% - 56px) / var(--calendar-columns))",
} as const;

/**
 * An event's lines, each a whole number of pixels (#1638): its title's, its detail's and its resource's. A tall event
 * stacks them 2px apart under 4px of padding, so each starts a whole number of pixels under the event's edge. A compact
 * one — one row: on the timeline 28px or 24px in its edge, in a day's column as tall as its duration, 27px for 45
 * minutes at the compact density — is a size container, and sets each on its room's own height (`IN_ROW`), which has
 * nothing to centre whatever height the duration gives; centred in its room, a line of either parity started half a
 * pixel off in a room of the other. The theme's tight line of 1.25 is 15.625px, 12.5px and 13.75px at the three faces,
 * which put them at a fraction.
 */
const EVENT_TITLE_LINE = "16px";
const EVENT_DETAIL_LINE = "12px";
const EVENT_RESOURCE_LINE = "14px";
/** A part of a compact event's one row — but a month's chip's, which stands on the chip's line (`IN_CHIP`) — on the room's own height. */
const IN_ROW = { "[data-compact]:not([data-chip]) &": { lineHeight: "100cqh" } } as const;

/**
 * A chip's one row (#1638) — an event in a month's day, 21px in its edge: each of its parts on a line the 19px inside
 * the edge, a one-line box. The lines an event's parts take elsewhere are even, and centred in that odd room at a fraction.
 */
const EVENT_CHIP = oneLineBox(21);
const IN_CHIP = { "[data-chip] &": { lineHeight: EVENT_CHIP.lineHeight } } as const;

/** The timeline's resource column, sticky as the plot scrolls by: a row's, and a run's of places not read (#1424). */
const TIMELINE_HEAD = {
    ...rowsBase.gutterCell, position: "sticky", left: 0, width: "184px", flexShrink: 0, padding: "4px 12px", zIndex: 4, background: "bg.surface",
    borderRightWidth: "1px", borderColor: "border.subtle", overflowWrap: "anywhere",
} as const;

export const calendarSlotRecipe = defineSlotRecipe({
    className: "east-calendar",
    slots: [
        ...moveGhostSlots,
        "root", "main", "scroll", "head", "headerCaption", "columnHead", "columnMeta", "resourceHeading", "rowTitle", "dayHeading", "weekday", "dayDate",
        "timeGridContent", "timeGutter", "timeLabel", "columns", "column", "hour", "shade", "event", "ghost", "eventTitle",
        "eventTop", "eventIcon", "eventWarning", "eventDetail", "eventResource", ...scheduleGroupSlots, "title", "detail",
        "ruler", "rulerRow", "rulerTick", "rulerLabel", "resize", "month", "monthDay", "dayNumber", "more", "timeline",
        "timelineRow", "rowHead", "rowPlot", "agenda", "agendaGroup", "agendaHead", "card", "cardHead", "cardTitle", "cardTitleRow",
        "actions", ...schedulePaneSlots, "section", "status", "toolbarRange", "rangeTitle", "toolbarText",
        "form", "error", "empty", ...nowSlots, "unreadMeta", "monthWash", "readLine", "shadeBar", "shadeHatch", "runRow", "runHead", "runPlot",
    ],
    base: {
        ...moveGhostBase,
        ...nowBase,
        ...scheduleGroupBase,
        ...schedulePaneBase,
        root: { ...shellBase.root, height: "100%", minHeight: 0 },
        main: { position: "relative", display: "flex", flexDirection: "column", flex: 1, minHeight: 0, minWidth: 0, overflow: "hidden" },
        scroll: { flex: 1, minHeight: 0, minWidth: 0, overflow: "auto", overscrollBehavior: "contain", "&[data-calendar-month-grid]": { display: "flex", flexDirection: "column", "--calendar-month-min-width": "calc(var(--calendar-month-columns) * 104px)" },
            // A card's placeholders keep their place where a failure blanks them (#1398); unread, each is unseen until the
            // frame's reveal says so by itself (`data-unrevealed`).
            "& [data-blank] [data-shape]": { visibility: "hidden" } },
        head: { display: "flex", position: "sticky", top: 0, zIndex: 5, height: "28px", flexShrink: 0, background: "bg.surface", borderBottomWidth: "1px", borderColor: "border.subtle", "&[data-resources]": { height: "44px" }, "&[data-timeline]": { height: "auto" }, "&[data-month]": { minWidth: "var(--calendar-month-min-width)" } },
        headerCaption: { ...shellBase.brushCaption, position: "sticky", left: 0, width: "184px", flexShrink: 0, zIndex: 4, background: "bg.surface" },
        columnHead: {
            flex: 1, minWidth: 0, display: "flex", flexDirection: "row", alignItems: "center", justifyContent: "flex-start", gap: "8px",
            "[data-resources] &": { flexDirection: "column", alignItems: "stretch", justifyContent: "center", gap: "2px" },
            padding: "0 10px", borderLeftWidth: "1px", borderColor: "border.subtle", textAlign: "left",
            "& svg": { ...fontAwesomeSize("10px"), color: "fg.subtle" },
            "&[data-today]": { color: "brand.fg", background: "brand.subtle" },
            // A paged resource kind's column's head (#1424): at its own offset, the head's height.
            "[data-paged] > &": { ...PAGED_COLUMN, bottom: 0 },
        },
        dayHeading: { display: "flex", alignItems: "baseline", gap: "6px", minWidth: 0, flexShrink: 0 },
        weekday: { ...timeHeaderText, "[data-today] &": { color: "brand.fg" } },
        dayDate: { ...timeHeaderText, "[data-today] &": { color: "brand.fg" } },
        columnMeta: { ...rowsBase.gutterSub, minWidth: 0, marginTop: 0 },
        resourceHeading: { ...timeHeaderText, overflow: "hidden", textOverflow: "ellipsis" },
        rowTitle: { ...rowsBase.gutterName },
        timeGridContent: { minWidth: "calc(56px + var(--calendar-columns) * 112px)", "&[data-resources]": { minWidth: "calc(56px + var(--calendar-columns) * 104px)" }, "&[data-single]": { minWidth: "296px" } },
        timeGutter: { ...timeAxisText, width: "56px", flexShrink: 0, position: "sticky", left: 0, zIndex: 4, background: "bg.surface", color: "fg.subtle" },
        timeLabel: { position: "absolute", right: "8px", transform: "translateY(-50%)" },
        columns: { display: "flex", flex: 1, minWidth: 0, position: "relative" },
        // A stacking context of its own: what a day column draws over itself — the now line, a drop's ghost, a dragged event —
        // stays under the sticky head as the grid scrolls down, and under the hour column as it scrolls sideways.
        column: { position: "relative", flex: 1, minWidth: 0, borderLeftWidth: "1px", borderColor: "border.subtle", touchAction: "pan-y", isolation: "isolate",
            // A paged resource kind's column (#1424): at its own offset among the columns, the hour column beside them in flow.
            "[data-paged] > &": PAGED_COLUMN,
            // Retained while a newer read of its period is in flight (#1398, CL5): the shared retained column.
            "[data-calendar-stale] &": retainedColumn },
        hour: { position: "absolute", left: 0, right: 0, borderTopWidth: "1px", borderColor: "border.subtle", pointerEvents: "none", "&[data-half]": { opacity: 0.45 } },
        shade: { position: "absolute", background: "bg.muted", opacity: 0.45, pointerEvents: "none", "&[data-along=y]": { left: 0, right: 0 }, "&[data-along=x]": { top: 0, bottom: 0 } },
        event: {
            ...planElementDrafted, ...planElementSelected, ...planElementFocus, ...planElementConflict,
            position: "absolute", display: "flex", flexDirection: "column", gap: "2px", padding: "4px 6px",
            borderWidth: "1px", borderColor: "border.strong", borderRadius: "sm", background: "bg.panel", "--item-paper": "{colors.bg.panel}", color: "fg",
            textAlign: "left", cursor: "pointer", minHeight: "16px", minWidth: "4px", overflow: "hidden",
            "&[data-draggable]": { cursor: "grab" },
            "&[data-compact]": { flexDirection: "row", alignItems: "center", paddingY: 0, gap: "5px" },
            // Its parts' lines its room's height (`IN_ROW`): as tall as its duration, or its timeline lane's bar.
            "&[data-compact]:not([data-chip])": { containerType: "size" },
            "&[data-chip]": { height: EVENT_CHIP.height, flexShrink: 0 },
            "&[data-overlap]": { boxShadow: PLAN_OVERLAP_RING },
            // An event in an overlap holding a conflict, or a number outside its bounds: the conflict's ring in the overlap's place.
            "&[data-overlap]:is([data-conflict], [data-bounds])": { boxShadow: CONFLICT_RING },
            "&[data-dragging]": { zIndex: 10 },
            ...refusedEdit,
            // Retained while a newer read of its period is in flight (#1398, CL5, CL8): its words in the third ink, its own edge
            // kept, and inert to the pointer — the default cursor over it and its edges, which take no gesture meanwhile.
            "[data-calendar-stale] &": { color: "fg.muted", "& *": { color: "inherit" }, "&, &[data-draggable], & [data-edge]": { cursor: "default" } },
        },
        ghost: {
            textStyle: "mono.xs", position: "absolute", borderWidth: "1.5px", borderStyle: "dashed", borderColor: "brand.solid",
            background: "brand.subtle", color: "brand.fg", pointerEvents: "none", zIndex: 6, overflow: "hidden",
            "&[data-whole-day]": { inset: 0 }, "&[data-along=x]:not([data-whole-day])": { top: 0, bottom: 0 }, "&[data-along=y]:not([data-whole-day])": { left: 0, right: 0 },
            "&[data-calendar-landing]": { display: "none" }, "&[data-calendar-landing]:where([data-drop-active] > *)": { display: "block" },
        },
        // A source's tag stands at the end of the time's line, before the overlap's mark, in what the time leaves it: 15 tall on
        // a line of 12, whose height it leaves as it is, so a loaded event's title starts where any other's does. On an event of
        // one row it stands after the title, up to half the row. A colour's swatch (`itemColor`, 9px) leads the line; an event
        // with less room inside its padding than that — half an hour on a week's timeline — has it in its middle, whole.
        eventTop: { display: "flex", alignItems: "center", gap: "5px", minWidth: 0, flexShrink: 0, "[data-compact] &": { display: "contents" },
            "& > [data-item-swatch]": { marginInlineStart: "min(0px, 50% - 4.5px)" },
            "& > [data-slot=sourceTag]": { order: 3, marginInlineStart: "auto", marginBlock: "-2px -1px", maxWidth: "100%", "[data-compact] &": { marginBlock: "0", maxWidth: "50%" } } },
        // A kind's icon, an event's and its legend item's on the footer's rail (`builderFooter`), where its odd 9px is the
        // rail's odd mark: it stands at the rail's middle beside the kind's name.
        eventIcon: { ...fontAwesomeSize("9px"), display: "inline-flex", alignItems: "center", flexShrink: 0, color: "fg.muted", "[data-calendar-footer] &": RAIL_ODD_MARK },
        eventWarning: { ...fontAwesomeSize("9px"), display: "inline-flex", color: "fg.warning", flexShrink: 0, order: 4 },
        eventTitle: {
            textStyle: "body.sm", fontWeight: "semibold", lineHeight: EVENT_TITLE_LINE, minWidth: 0, whiteSpace: "nowrap",
            overflow: "hidden", textOverflow: "ellipsis", flexShrink: 0, order: 2,
            "[data-compact] &": { flex: "1 1 auto" }, "&[data-wrap]": { whiteSpace: "normal", lineClamp: 2 },
            "&[data-measure]": { position: "absolute", visibility: "hidden", pointerEvents: "none" },
            ...IN_ROW,
            ...IN_CHIP,
        },
        eventDetail: { textStyle: "mono.xs", color: "fg.muted", lineHeight: EVENT_DETAIL_LINE, whiteSpace: "nowrap", width: "max-content", flexShrink: 0, order: 1, "&[data-measure]": { position: "absolute", visibility: "hidden", pointerEvents: "none" }, ...IN_ROW, ...IN_CHIP },
        eventResource: { textStyle: "mono.sm", color: "fg.muted", lineHeight: EVENT_RESOURCE_LINE, whiteSpace: "nowrap", width: "max-content", flexShrink: 0, order: 3, "&[data-measure]": { position: "absolute", visibility: "hidden", pointerEvents: "none" }, ...IN_ROW, ...IN_CHIP },

        ruler: { flex: 1, minWidth: 0 },
        rulerRow: timeRulerBase.rulerRow,
        rulerTick: { ...timeRulerBase.rulerTick, justifyContent: "flex-start", padding: "0 4px", overflow: "clip", textOverflow: "ellipsis", borderLeftWidth: "1px", borderColor: "border.subtle" },
        // A caption stands where its column starts; the caption of the period the timeline's view starts in, and its
        // neighbours (`data-sticks`), stick inside their columns beside the resource column (#1398, CL9). A sticky caption
        // is a layer of the compositor's own: never one a period.
        rulerLabel: { ...timeRulerBase.rulerLabel, background: "bg.surface", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis",
            "&[data-sticks]": { position: "sticky", left: "188px" } },
        title: { textStyle: "body.sm", fontWeight: "semibold", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 },
        detail: { textStyle: "mono.xs", color: "fg.muted", overflowWrap: "anywhere" },
        resize: {
            ...timeResizeEdge("y", "data-edge"),
            "&[data-along=x]": {
                ...timeResizeEdge("x", "data-edge"), left: "auto", right: "auto", height: "auto",
                "&::after": { ...timeResizeEdge("x", "data-edge")["&::after"], right: "auto", height: "auto" },
            },
        },
        // Its own stacking context too: a drop's ghost and a dragged chip stay under the sticky weekdays as a drag scrolls it.
        month: { isolation: "isolate", display: "grid", flex: 1, minHeight: 0, minWidth: "var(--calendar-month-min-width)", gridTemplateColumns: "repeat(var(--calendar-month-columns), minmax(104px, 1fr))", gridTemplateRows: "repeat(var(--calendar-month-rows), minmax(128px, 1fr))" },
        monthDay: { position: "relative", minWidth: 0, minHeight: "128px", padding: "6px", borderRightWidth: "1px", borderBottomWidth: "1px", borderColor: "border.subtle", display: "flex", flexDirection: "column", gap: "4px", "&[data-outside]": { background: "bg.muted" }, "& [data-calendar-event]": { position: "relative", width: "100%" },
            // Retained while a newer read of its period is in flight (#1398, CL5): its rules dashed.
            "[data-calendar-stale] &": { borderStyle: "dashed", borderColor: "border.strong" } },
        dayNumber: { ...timeHeaderText, textAlign: "left", minHeight: "24px", "&[data-today]": { color: "brand.fg" } },
        more: { textStyle: "mono.xs", color: "brand.fg", textAlign: "left", minHeight: "28px" },
        timeline: { minWidth: 0 },
        timelineRow: { display: "flex", borderBottomWidth: "1px", borderColor: "border.subtle",
            // Retained while a newer read of its period is in flight (#1398, CL5): the shared retained row.
            "[data-calendar-stale] &": retainedRow },
        rowHead: TIMELINE_HEAD,
        // A stacking context of its own: its now line, a drop's ghost and a dragged event stay under the sticky resource column
        // as the timeline scrolls right, and under the head as it scrolls down.
        rowPlot: { position: "relative", flex: 1, isolation: "isolate" },
        // ── A paged resource kind's places not read yet on the timeline (#1424): the shared unloaded run's rows at their
        // pitch, each a resource's row — its rule, retained as a row is, its sticky resource column and its plot, washed. A
        // window whose read failed says so once across its first row in view's plot, at the plot's start in view as a
        // failed period's line is (`readLine`). ──
        runRow: { borderBottomWidth: "1px", borderColor: "border.subtle", "[data-calendar-stale] &": retainedRow },
        // Its name's placeholder where a row's name starts, as the run's cell would centre it across the column.
        runHead: { ...TIMELINE_HEAD, alignItems: "flex-start" },
        runPlot: {
            position: "relative",
            "&[data-run-failed]": {
                overflow: "visible",
                "& > [data-loading-failed]": { position: "sticky", left: "184px", zIndex: 3, height: "100%", width: "max-content", padding: "0 12px", background: "bg.surface" },
            },
        },
        // The narrow agenda: the shared part the Roster and the Allocation take too, a card in an overlap pair ringed in warn.
        agenda: scheduleAgenda, agendaHead: scheduleAgendaHead,
        // A day with no card: its words on the line of its heading, not inset as a card's.
        agendaGroup: { ...scheduleAgendaGroup, "& > :not([data-calendar-card]):not(:first-child)": { paddingInline: "0" } },
        // Its select action lined up with the card's words and its other actions, not centred across it. A Delete it refuses is
        // said over every other ring, as an event's is.
        // On a number's step that action has no ground to hover: its words are in the step's ink.
        card: { ...scheduleCard, "& > button + button": { alignSelf: "flex-start", paddingInline: "0" }, "&[data-item-color=step] > button + button": { _hover: { background: "transparent" } }, "&[data-overlap]": { boxShadow: PLAN_OVERLAP_RING }, "&[data-overlap]:is([data-conflict], [data-bounds])": { boxShadow: CONFLICT_RING }, ...refusedEdit, "[data-calendar-stale] &": { color: "fg.muted", "& *": { color: "inherit" } } },
        cardHead: scheduleCardHead, cardTitle: scheduleCardTitle, cardTitleRow: scheduleCardTitleRow, actions: scheduleCardActions,
        section: { display: "flex", flexDirection: "column", gap: "12px", padding: "16px", borderBottomWidth: "1px", borderColor: "border.subtle", minWidth: 0 },
        status: INSPECTOR_STATUS,
        toolbarRange: { display: "flex", alignItems: "baseline", gap: "8px", whiteSpace: "nowrap" },
        rangeTitle: { textStyle: "h5", whiteSpace: "nowrap" },
        // The toolbar's count and what its window holds: the row's small caps, with no box of their own in the row, on the
        // row's own line (`toolbar-row.ts`).
        toolbarText: { ...TOOLBAR_TEXT, lineHeight: TOOLBAR_WORDS_LINE },
        form: { display: "flex", flexDirection: "column", gap: "12px", minWidth: 0 },
        error: { textStyle: "body.sm", color: "fg.danger", overflowWrap: "anywhere" },
        empty: { textStyle: "body.sm", padding: "16px", color: "fg.muted" },
        // ── A period's read (#1398) ── what a head knows without the read — a resource's meta — then the figure's placeholder.
        unreadMeta: { display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0, maxWidth: "100%" },
        // A month cell not read yet: washed below its date, its padding and its date's line (CL2).
        monthWash: { position: "absolute", top: "30px", left: 0, right: 0, bottom: 0, pointerEvents: "none" },
        // A failed period said once in the timeline's first row in view (CL11): at the plot's start in view, beside the sticky
        // resource column, its row's height.
        readLine: {
            position: "sticky", left: "184px", zIndex: 3, display: "flex", alignItems: "center", width: "max-content", height: "100%",
            padding: "0 12px", background: "bg.surface",
        },
        // ── A resource's shading past the cap (#1424) ── each period's share booked, a bar along it from its start, as an
        // event's block is in a column, or on the timeline a lane's bars' height (`--calendar-bar`, its row's) in the middle
        // of its row, as its events' are; and the no-data hatch across a period no summary shades.
        shadeBar: { position: "absolute", borderRadius: "2px", background: BOOKED_FILL, zIndex: 1,
            "&[data-along=x]": { top: "calc(50% - var(--calendar-bar) / 2)", height: "var(--calendar-bar)" }, "&[data-along=y]": { left: "2px", right: "2px" } },
        shadeHatch: { position: "absolute", pointerEvents: "none", backgroundImage: NO_DATA_HATCH,
            "&[data-along=x]": { top: 0, bottom: 0 }, "&[data-along=y]": { left: 0, right: 0 } },
    },
});
