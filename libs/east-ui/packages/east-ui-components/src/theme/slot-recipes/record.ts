/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Record slot recipe — the e3-ui table for a system of records (`Record -
 * DX Proposal.md`), in the Table's anatomy: the design system's Row card,
 * its rows 36, 32 or 28 tall and their cells padded 0 12, the first and the
 * last 20 — but a centred cell 4 at both sides wherever it stands, its content
 * at its cell's middle — under a column-group row and a header row that stick
 * together.
 *
 *   - Toolbar: the title, mono 10/600 at 0.14em in ink, and the count after
 *     it on `bg.subtle`, inset on a phone's row as its pager is; the status
 *     line, the toolbar's words in `fg.muted`, right-aligned and one line — in
 *     the danger ink while it says a gesture was refused; Add and Delete,
 *     the outline buttons, Delete off in `fg.faint` until rows are ticked.
 *     Where the page picks the day (east-workspace#1844), the shared date
 *     navigator after the count, its own recipe's: a day that holds drafts
 *     the Record does not show is marked in its Days panel by the brand's 4px
 *     dot, 4px over the day's foot, and the same dot leads its legend's words,
 *     6px before them.
 *   - Header: the group row 24 tall, each group's label mono 9.5/600 at 0.14em
 *     over a `border.strong` rule inset 6 at each end, centred over the part
 *     of its group in view and clear of the held columns, and not drawn where
 *     that part is narrower than it is — never cut (east-workspace#1915); the
 *     header row as tall as a row, its labels mono 10/600 at 0.1em, one line.
 *     The head is the box of the grid's selection layer laid over it, which
 *     draws on the rule under it (east-workspace#1915).
 *   - A folded column group (east-workspace#1844, A7): one column, its
 *     stand-in, `FOLD_WIDTH` wide under its group's label, on `bg.canvas`
 *     between two `border.subtle` rules through the header and every row.
 *     Its header one button that unfolds — the fold icon 9, 4, then how many
 *     columns are folded, in the header's voice; its cells `<filled> of
 *     <total>` in the mono face at the body's small size, 400, tabular,
 *     `fg.muted`, centred, each wearing what a cell wears. A group's label a
 *     button that folds and unfolds it — folded, a 7 chevron 6 after its words
 *     — `bg.canvas` at radius 4 under the pointer, its words `fg.strong`; on
 *     a coarse pointer its target the 44 from the group row's top.
 *   - Select column: 46 wide, a 14 checkbox at radius 3, `brand.solid` once
 *     ticked; the pointer over the whole cell, which ticks. The box last
 *     pressed wears the focus ring outside it (`data-focus`,
 *     east-workspace#1915 B5-11) — the grid's one tab stop keeps the
 *     keyboard, so the ring is the box's own — until the grid's next press
 *     elsewhere or key; a ⇧-click's run has no look of its own, its rows
 *     ticked as any row is.
 *   - Held columns (east-workspace#1915): on a frame wider than a phone's, a
 *     Record wider than its frame holds its title beside the select column,
 *     and the columns its page or its viewer names, at the grid's two ends —
 *     their cells, their header cells and their segments of the group row
 *     sticky at their offsets (`--record-held`) over the cells that scroll,
 *     each cell on its row's own paper, the head's on `bg.surface`. The last
 *     column held at the left and the first held at the right draw a
 *     `border.strong` rule on their inner side, through the group row, the
 *     header and every row, only while a column is scrolled under that side.
 *     While the columns scroll under a side, each part that sticks there — a
 *     held column's cells and header cell, the select column's, a run's
 *     gutter — stands over its stretch of the rule under its row, a row's
 *     cells over the rule over it too, and draws them itself (`STUCK_RULE`,
 *     `STUCK_RULES`), so what lies on a rule, a range's ring or the fill
 *     handle's square, passes under it as it passes under the cells; each
 *     rule runs on across the edge (`STUCK_EDGE`).
 *     The columns that scroll keep `HELD_MIN_SCROLL`.
 *   - Rows: `bg.surface`, `bg.canvas` under the pointer, `bg.subtle` selected
 *     or ticked; a draft row the warn wash at 8%, unchanged on hover. A cell
 *     that steps (a cycle, a toggle, a boolean) `bg.subtle` under the pointer,
 *     its value the pointer's hand — a press there steps it, one beside it
 *     selects the cell (east-workspace#1915) — and in a phone's frame, where
 *     the whole cell is its value, the whole cell;
 *     a drafted cell `brandTint`; the active cell `bg.subtle` and the inset
 *     focus ring; every other cell of a range the Sheet's range wash, the
 *     brand tint at 55%, over its paper — a drafted cell's tint included —
 *     and under its words (east-workspace#1915), and the range ringed once
 *     around the whole of it by the grid's selection layer, in its table look
 *     (`gridSelection.ts`), the active cell's own ring giving way to it — the
 *     row the layer's box, its fill handle on the range's corner, a drag's
 *     dashed extent and coming values over the rows it fills; a new row's empty editable
 *     cell the warn wash at 17%, and so any row's number outside its field's
 *     bounds. A
 *     conflict not yet chosen: the warn ring inside its cell — active, inside
 *     the brand's 2px at its edge — and a row that is one itself its warn edge.
 *     A row a gesture was refused on — its key another row's — flashes the
 *     danger ring and wash once (`refused-mark.ts`). A cell or a whole row an
 *     edit was refused on wears the danger edge and wash while the reason
 *     beside it stands (east-workspace#2079), as the Sheet's do.
 *   - Cells: the title 13/500 with neutral initials before it; the chips of a
 *     cycle or a toggle 22 tall (15 compact and condensed), each look a scale
 *     step of the heat ramp or a valence's 6% wash, edge and text step; the
 *     mark look's pips and dots; an age mono 13/500, warn past its threshold
 *     with a dot; an audit's date mono 13/500 and its who in `fg.muted`, or
 *     PENDING in `brandPressed`; a trace's steps across the cell between its
 *     paddings (east-workspace#1728), a sparkline's line in `brand.solid`
 *     across the cell's room less 6 at its top and its foot, which holds its 3:1
 *     on every row's wash in both themes (east-workspace#1729), and a meter's
 *     bar and its percent on a 20px line across the cell, the bar alone in a
 *     cell under 56px (east-workspace#1730). A button cell's control
 *     (east-workspace#1915, B4): over the shared ghost button or ghost icon
 *     button at `xs`, in `link`, its label on the column's text edge, an
 *     11 icon before it, 14 alone; `bg.subtle` and `link.hover` under the
 *     pointer, `bg.emphasized` pressed; no focus ring of its own; off, `fg.faint`
 *     with no fill, no hover and no press; an icon alone 44 × 44 on a phone
 *     under a coarse pointer. A mark's note after the value at `body.sm`
 *     in `fg.muted`, or in an empty cell in the absent face in its place; a
 *     lock the design system's Tag — 20 tall, padded 0 8, `bg.subtle` behind
 *     the subtle rule at radius `sm`, mono 10/500 in `fg.muted`, the paper on
 *     a selected row — after the value or alone, cut with an ellipsis.
 *     Colour by (east-workspace#2172): a cell its row's colour fills wears the
 *     `itemColor` recipe's `cell`, whatever the pointer does, and a colour that
 *     fills none is that recipe's swatch, in the Sheet's `colorSwatch`, 8
 *     before a cell's words, its number or its checkbox.
 *     A loaded row's source's tag at the end of its first cell, 8 after the
 *     value, in the Sheet's room for it (`TAG_ROOM_SLOTS`,
 *     east-workspace#2079) — and none beside a mark's lock where the cell has
 *     no room for both.
 *   - Strip: 32 tall on `bg.canvas`, its label mono 10/600 at 0.14em in
 *     `brand.solid`, its text 12.5 in `fg.strong`, its keys mono 10.5 at its
 *     end — in the room the text leaves, whole or not at all, so the text keeps
 *     its own (east-workspace#1743) — each with its capitals at the middle of
 *     the 31 under its rule (east-workspace#1748). Over a Sheet kind the
 *     Sheet's strip draws its chips in this frame.
 *   - Footer: every builder's rail (`builderFooter`, east-workspace#1748):
 *     the rows shown and the stale note in its count voice, the legend's
 *     members in its item voice, each one's 15-tall chip before its name —
 *     the Record's own mark, the rail's odd mark (`RAIL_ODD_MARK`) — cut whole
 *     where the rail is short of room, and the shared loading line at its end;
 *     on a phone, the status line's words beside the line, in the band the
 *     frame lays over main's foot — and on a wider frame, where the toolbar's
 *     row cuts those words, the words whole at the footer's end, in the
 *     danger ink while they say a gesture was refused.
 *   - A phone (the Sheet's phone grid): no select column; the title held at
 *     the left on its row's own paper, behind a `border.strong` rule, and the
 *     header's other cells the window's snap points; the pinned column's
 *     segment of the group row on the paper behind the same rule, and each
 *     group's label held over its columns in view, clear of the pinned column,
 *     and not drawn where they are narrower than it is.
 *   - Inspector facts: an audit's and an age's, ruled off as the inspector's
 *     sections are, each value read only on the canvas behind the subtle
 *     rule, at the Input's height, in the mono face at tabular figures; an
 *     age's warns once stale — in a pane taken to the frame's whole body, on
 *     the grid its fields lie on (`pane-whole.ts`). With no row, the counts at
 *     the body's size.
 *   - The Columns pane (east-workspace#1844, A6): its search band, its rows
 *     and its foot down the pane's whole height, the rows scrolling between
 *     the band and the foot. The band, the rows and the empty line are the
 *     shared Pick list's (`pickPanel`), the foot the shared pane foot's
 *     (`paneFoot`); on a phone, the Sheet's phone list.
 *
 * Every value is a semantic token, so the dark theme comes for free; the
 * renderer sets data attributes and geometry alone.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { CONFLICT_RING_INSET, CONFLICT_RING_INSIDE_FOCUS } from "../conflict-ring.js";
import { centredCapitals } from "../face-capitals.js";
import { fieldHeights } from "../field-chrome.js";
import { fontAwesomeSize } from "../icon-size.js";
import { IN_WHOLE_PANE, WHOLE_PANE_GRID } from "../pane-whole.js";
import { centredLine, oneLineBox } from "../one-line-box.js";
import { refusedEdit, refusedRow, refusedTone } from "../refused-mark.js";
import { factTag } from "./sourceTag.js";
import { TOOLBAR_ACTION, TOOLBAR_WORDS, TOOLBAR_WORDS_LINE } from "../toolbar-row.js";
import { wholeOrNone } from "../../style/whole-or-none.js";
import { RAIL_ODD_MARK } from "./builder-footer.js";
import { INSPECTOR_SECTION } from "./inspector.js";
import { CALCULATED_CELL_SLOTS, GIVES_TO_TAG, REFUSED_ROW, REFUSED_STUCK, TAG_ROOM_SLOTS, VARIANT_CELL_SLOTS } from "./sheet.js";

/** A chip's or a legend chip's look: the first member, a scale step, a toggle's on, or a valence's wash, edge and text step. */
const LOOKS = {
    "&[data-look=none]": { background: "bg.surface", color: "fg.subtle", borderColor: "border.strong" },
    "&[data-look=heat-1]": { background: "heat.1", color: "fg", borderColor: "heat.1" },
    "&[data-look=heat-2]": { background: "heat.2", color: "fg", borderColor: "heat.2" },
    "&[data-look=heat-3]": { background: "heat.3", color: "fg", borderColor: "heat.3" },
    "&[data-look=heat-4]": { background: "heat.4", color: "bg.surface", borderColor: "heat.4" },
    "&[data-look=heat-5]": { background: "heat.5", color: "bg.surface", borderColor: "heat.5" },
    "&[data-look=success]": { background: "status.posSubtle", color: "fg.success", borderColor: "status.pos" },
    "&[data-look=danger]": { background: "status.negSubtle", color: "fg.danger", borderColor: "status.neg" },
    "&[data-look=warning]": { background: "status.warnSubtle", color: "fg.warning", borderColor: "status.warn" },
    "&[data-look=info]": { background: "status.infoSubtle", color: "fg.info", borderColor: "status.info" },
} as const;

/** A row's, a cell's or a chip's change of state: the design system's hover motion. */
const SETTLE = { transitionDuration: "{durations.fast}", transitionTimingFunction: "{easings.out}" } as const;

/** A mark's dot and word: a valence's tone, or a 1px ring when neutral. */
const MARK_TONES = {
    "&[data-tone=neutral]": { "--record-mark": "transparent", "--record-mark-edge": "{colors.fg.subtle}", "--record-mark-ink": "{colors.fg.muted}" },
    "&[data-tone=success]": { "--record-mark": "{colors.status.pos}", "--record-mark-edge": "{colors.status.pos}", "--record-mark-ink": "{colors.fg.success}" },
    "&[data-tone=danger]": { "--record-mark": "{colors.status.neg}", "--record-mark-edge": "{colors.status.neg}", "--record-mark-ink": "{colors.fg.danger}" },
    "&[data-tone=warning]": { "--record-mark": "{colors.status.warn}", "--record-mark-edge": "{colors.status.warn}", "--record-mark-ink": "{colors.fg.warning}" },
    "&[data-tone=info]": { "--record-mark": "{colors.status.info}", "--record-mark-edge": "{colors.status.info}", "--record-mark-ink": "{colors.fg.info}" },
} as const;

/** The 14 checkbox the select column and a boolean cell draw: `brand.solid` once ticked, its 9 tick in the paper. */
const BOX = {
    width: "14px", ...oneLineBox(14), boxSizing: "border-box", flex: "none", display: "inline-flex", alignItems: "center", justifyContent: "center",
    borderWidth: "1px", borderStyle: "solid", borderColor: "border.strong", borderRadius: "xs", background: "bg.surface",
    color: "bg.surface",
    "& > svg": fontAwesomeSize("9px"),
    "&[data-on]": { background: "brand.solid", borderColor: "brand.solid" },
} as const;

/**
 * A cell's or a header cell's padding: 0 12, the first and the last 20, a centred cell's 4 — at both sides wherever it
 * stands, the row's first and last too: its content is at its cell's middle, where the cell's ring and its wash show it,
 * never 8 to one side of it for the frame's gutter.
 */
const CELL_PAD = {
    paddingInline: "12px",
    "&[data-align=center]": { justifyContent: "center", paddingInline: "4px" },
    "&[data-align=end]": { justifyContent: "flex-end" },
    "&[data-first]:not([data-align=center])": { paddingInlineStart: "20px" },
    "&[data-last]:not([data-align=center])": { paddingInlineEnd: "20px" },
} as const;

/** A row that holds drafts, or is new: the warn wash at 8% over the paper. */
const DRAFT_WASH = "color-mix(in oklch, {colors.status.warn} 8%, {colors.bg.surface})";

/** A new row's empty editable cell: the warn wash at 17%. */
const REQUIRED_WASH = "color-mix(in srgb, {colors.status.warn} 17%, {colors.bg.surface})";

/** A phone's pinned column's edge, down the group row, the header and the rows: the strong rule the window pages under. */
const PINNED_EDGE = { borderInlineEndWidth: "1px", borderInlineEndStyle: "solid", borderInlineEndColor: "border.strong" } as const;

/** A held column's edge at the start side (east-workspace#1915): a phone's pinned title's, now on every frame. */
const HELD_EDGE_START = PINNED_EDGE;

/** …and at the end side. */
const HELD_EDGE_END = { borderInlineStartWidth: "1px", borderInlineStartStyle: "solid", borderInlineStartColor: "border.strong" } as const;

/** The least width the columns that scroll keep, px (east-workspace#1915): holds wait before they have less. */
export const HELD_MIN_SCROLL = 240;

/**
 * A held column's place (east-workspace#1915), on its cell, its header cell and its segment of the group row alike. On
 * each the renderer sets `data-held` (`start` or `end`) and its offset (`--record-held`: the widths held before it on
 * its side, the select column's with them at the start), and on the last column held at the start and the first held at
 * the end `data-held-edge`; the frame the grid scrolls in carries `data-under-start` and `data-under-end` while a
 * column is scrolled under that side, and the edge is drawn only then. A hold that waits sets none of them. A held cell
 * is above the cells that scroll and a ring one scrolled under it draws, as the select column's is, on its row's own
 * paper: hover, selection and the draft wash run through it, its own states over that.
 */
const HELD = {
    "&[data-held=start]": { position: "sticky", left: "var(--record-held)", zIndex: "5", background: "inherit" },
    "&[data-held=end]": { position: "sticky", right: "var(--record-held)", zIndex: "5", background: "inherit" },
    "[data-under-start] &[data-held-edge=start]": HELD_EDGE_START,
    "[data-under-end] &[data-held-edge=end]": HELD_EDGE_END,
} as const;

/** …in the head, on the paper: its header cell's, and its segment's of the group row. */
const HELD_HEAD = { ...HELD, "&[data-held]": { background: "bg.surface" } } as const;

/**
 * A sticky part's stretch of the rule under its row (east-workspace#1915): the Sheet's sticky gutter's (`sheet.ts`'
 * `GUTTER_RULE`), in a part that clips what it holds, where a mark drawn past its box would be cut. The rule under a row
 * — a row's, a run's row's, the head's — lies past the box of a part that sticks over the row, and what scrolls draws on
 * it there: a range's ring, the fill handle's square. While the columns scroll under the part's side
 * (`data-scrolled-under` on the frame), the part stands over its stretch of that rule and draws it itself, in the
 * rule's colour, its room as it was: what lies on the rule passes under it as under the cells.
 */
const STUCK_RULE = { marginBottom: "-1px", borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: "border.subtle" } as const;

/**
 * …and a row's over the rule over its row as well. Each row is drawn after the row before it, so what a row draws on
 * its own top edge is drawn over that row's parts, those that stick included: a ring's edge, which the ring's clip puts
 * at a fraction of a device pixel, shades the whole row of pixels it meets, the last of the rule's. Only the row's own
 * part can cover what the row draws there, so each rule between two rows is drawn by both, in the one colour.
 */
const STUCK_RULES = { ...STUCK_RULE, marginTop: "-1px", borderTopWidth: "1px", borderTopStyle: "solid", borderTopColor: "border.subtle" } as const;

/**
 * Where those rules meet a held column's edge, each runs on across the edge, as the rules under the rows do beside it.
 * Two borders of other colours share the corner where they meet along its diagonal, so the edge's part draws its
 * borders from one image instead: the rule's colour over the corners, the edge's between them — the same at either
 * side, and in either direction of the text.
 */
const STUCK_EDGE = {
    borderImage: "linear-gradient({colors.border.subtle} 1px, {colors.border.strong} 1px, {colors.border.strong} calc(100% - 1px), {colors.border.subtle} calc(100% - 1px)) 1",
} as const;

/** …a row's cells that stick: the select column's, and a held column's at its side. */
const STUCK_CELL = {
    "[data-scrolled-under~=start] &[data-pick]": STUCK_RULES,
    "[data-scrolled-under~=start] &[data-held=start]": STUCK_RULES,
    "[data-scrolled-under~=end] &[data-held=end]": STUCK_RULES,
    "[data-scrolled-under~=start] &[data-held-edge=start]": STUCK_EDGE,
    "[data-scrolled-under~=end] &[data-held-edge=end]": STUCK_EDGE,
} as const;

/** …and the header row's: the select column's box, and a held column's head. */
const STUCK_HEADER = {
    "[data-scrolled-under~=start] &[data-tick]": STUCK_RULE,
    "[data-scrolled-under~=start] &[data-held=start]": STUCK_RULE,
    "[data-scrolled-under~=end] &[data-held=end]": STUCK_RULE,
    "[data-scrolled-under~=start] &[data-held-edge=start]": STUCK_EDGE,
    "[data-scrolled-under~=end] &[data-held-edge=end]": STUCK_EDGE,
} as const;

/**
 * What draws a cell's ring: a layer over the cell's content, under the fill handle on its corner and the parts that stick
 * over it (z 4 and 5). Never the cell's own shadow, which lies under what the cell holds: a control with a fill of its
 * own there, an action's held open, covered the ring's whole end.
 */
const CELL_RING = { content: '""', position: "absolute", inset: "0", pointerEvents: "none", zIndex: "3" } as const;

/** A column group's inset at each end: its label's and its rule's. */
const GROUP_INSET = "6px";

/** A folded group's stand-in (east-workspace#1844, A7): one column, this wide, px. */
export const FOLD_WIDTH = 140;

/** The rule at each side of a folded group's stand-in, through the header and every row. */
const FOLD_EDGES = { borderInlineWidth: "1px", borderInlineStyle: "solid", borderInlineColor: "border.subtle" } as const;

/**
 * A cell's room, and the line of its words (#1638). A cell centres what it holds in an even number of pixels: its row's
 * height with the row's 1px rule under it balanced by a pixel of padding over it — 34, 30 or 26px by the density — and,
 * on a coarse pointer, the 44px over the rule of a 45px row, which needs none. Its words' line is a whole, even 20px,
 * and its parts stand an even number of pixels tall — a chip's 22, the initials' 24 or 20, a box's 14, a dot's 8, a
 * lock's 20 — so each starts a whole number of pixels under the row's edge: the words 8, 6 or 4px by the density, as they
 * did, and a chip 7px where it stood 6.5. Centred in the odd room over the rule, every even part stood at half a pixel,
 * and the page painted it a row higher or lower in its row than the words beside it by where it stood the grid. The
 * body's line of 1.5 is 19.5px at a value's 13px face and 18.75px at a note's 12.5px, each centred at a fraction too.
 */
const CELL_ROOM = { paddingTop: "1px", _coarse: { paddingTop: "0" } } as const;
const CELL_LINE = centredLine(34, 20);

/** A part an odd number of pixels tall in a cell's even room, a compact chip's 15: a pixel under it, so it too starts on a whole one. */
const ODD_PART = { marginBottom: "1px" } as const;

/** The strip's line (#1638): a whole 15px, centred in the 31px under its rule, for any words of its own. */
const STRIP_LINE = centredLine(31, 15);

/**
 * The room the strip's words stand in (east-workspace#1748): the 31px under its rule. Each part sets its words with their
 * capitals at its middle (`centredCapitals`): a whole line centred in it left the mono label's capitals a row high, 11
 * rows under the rule and 13 over the foot, beside the words' 11 and 11.
 */
const STRIP_ROOM = 31;

/**
 * The shared button recipe's key for a button that is off (`recipes/button.ts`), word for word: a button cell's control
 * names the same key, so its own paint for the off state comes later under the same weight and replaces the recipe's.
 */
const BUTTON_OFF = "&:is(:disabled, [disabled], [data-disabled], [aria-disabled=true]):not([data-loading])";

/**
 * A button cell's control while it is off (east-workspace#1915, B4-7): the faint ink and nothing else — not the shared
 * recipes' grey block or 50% fade, which in a cell read as a faded value — no fill, no shadow, and under the pointer and
 * pressed the same: no fill, no change of ink, no scale.
 */
const PRESS_OFF = {
    background: "transparent", color: "fg.faint", opacity: 1, cursor: "default", boxShadow: "none",
    _hover: { background: "transparent", color: "fg.faint" },
    _active: { background: "transparent", color: "fg.faint", transform: "none" },
} as const;

export const recordSlotRecipe = defineSlotRecipe({
    className: "elara-record",
    slots: [
        "root", "grid",
        "title", "titleText", "titleCount", "status", "actions", "action",
        "head", "groupRow", "groupSeg", "groupLabel", "groupRule", "headerRow", "headerCell", "headerLabel", "foldButton",
        "row", "cell", "rangeWash", "tick", "run", "runRow", "runGutter", "runCell", "runActionCell",
        "titleCell", "avatar", "nobody", "personLabel", "text",
        "chip", "pips", "pip", "mark", "markDot", "markWord", "box",
        "variantCell", "variantTrigger", "variantTriggerLabel", "variantDot", "variantCaret", "variantSep", "variantValue", "variantEditIcon",
        "calculatedCell", "calculatedValue", "calculatedUnit", "calculatedEditIcon",
        "age", "staleDot", "absent", "auditDate", "auditMeta", "pending", "pendingDot", "pendingMeta", "note", "lock", "tagRoom", "display", "press",
        "empty", "emptyMark", "emptyTitle", "emptyClear", "emptyBox", "emptyLink",
        "strip", "stripLabel", "stripText", "stripKeys",
        "legendChip", "dayDraft",
        "facts", "factValue", "statValue",
        "columnsPane", "columnsList",
    ],
    base: {
        /* Main: the grid, then the strip, then the footer. */
        root: {
            display: "flex", flexDirection: "column", flex: "1 1 auto", height: "100%", minWidth: "0", minHeight: "0",
            fontFamily: "body", color: "fg", background: "bg.surface", isolation: "isolate",
        },
        /* The grid's own room: the Sheet's card scrolls its rows in it. */
        grid: { display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: "0", minWidth: "0" },

        /* The toolbar's lead: the title, then the count — on a phone's row, which pads none of its items, inset as the pager is. */
        title: { flex: "none", display: "flex", alignItems: "center", gap: "8px", "[data-builder-frame][data-phone] &": { paddingInlineStart: "16px" } },
        /* Its words stand in the row with no box of their own: on the row's own line (`toolbar-row.ts`), level with the
           count's after them. */
        titleText: {
            fontFamily: "mono", fontSize: "label.sm", fontWeight: 600, letterSpacing: "label", textTransform: "uppercase",
            lineHeight: TOOLBAR_WORDS_LINE, color: "fg", whiteSpace: "nowrap",
        },
        titleCount: {
            ...oneLineBox(16, 0), boxSizing: "border-box", display: "inline-flex", alignItems: "center", paddingInline: "4px",
            borderRadius: "sm", background: "bg.subtle", fontFamily: "mono", fontSize: "label.sm", fontWeight: 600,
            fontFeatureSettings: '"tnum" 1', color: "fg.strong",
        },
        /* The last gesture's words, one line, at the right of the slack: the toolbar's words (`toolbar-row.ts`), on the
           baseline of the rail's chips. */
        status: {
            display: "block", width: "100%", minWidth: "0", textAlign: "right", ...TOOLBAR_WORDS,
            color: "fg.muted", overflow: "hidden", textOverflow: "ellipsis",
            ...refusedTone,
        },
        actions: { flex: "none", display: "flex", alignItems: "center", gap: "8px" },
        /* Add and Delete: the outline buttons, each icon the label's size; Delete off in `fg.faint` on the paper, no hover — the
           dress every outline button that acts in a toolbar's row wears (`toolbar-row.ts`), a button of the app's too. */
        action: TOOLBAR_ACTION,

        /* The sticky head: the group row and the header row, with one rule under them — and the box the grid's selection
           layer is laid over (east-workspace#1915, `gridSelection.ts`), its last child, inside its rule. */
        head: { position: "relative", background: "bg.surface", borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: "border.subtle" },
        groupRow: { display: "grid", height: "24px" },
        groupSeg: {
            minWidth: "0", display: "flex", flexDirection: "column", justifyContent: "flex-end", paddingInline: GROUP_INSET,
            /* A phone's pinned column's: at the left on the paper, behind its strong rule, as the columns page under it. */
            "&[data-pinned]": { ...PINNED_EDGE, position: "sticky", left: "0", zIndex: "2", background: "bg.surface" },
            /* A held column's part of its group (east-workspace#1915): a segment of its own, held with it under the group's
               label and over its rule; the select column's with the first, where that has no label. */
            ...HELD_HEAD,
        },
        /* A group's label (east-workspace#1915): its words whole in a part of their own (its one child), which the renderer
           measures — centred over the part of its group in view and clear of the held columns (`--record-group-shift`,
           the renderer's geometry, from its segment's middle to that part's), and not drawn (`data-dropped`) where that part,
           less the group's inset at each end, is narrower than the words. Its box is that part less the inset at each end
           (`--record-group-part`, the renderer's width of the part; unset, its whole segment's): never wider, never
           elsewhere, so its hover, its title and its press stay over its own group's columns in view. Never cut: no
           ellipsis on any frame. */
        groupLabel: {
            position: "relative", alignSelf: "center", width: `calc(var(--record-group-part, 100% + ${GROUP_INSET} * 2) - ${GROUP_INSET} * 2)`,
            textAlign: "center", fontFamily: "mono", fontSize: "label.xs", fontWeight: 600, letterSpacing: "label", textTransform: "uppercase",
            lineHeight: "18px", color: "fg.subtle", whiteSpace: "nowrap", transform: "translateX(var(--record-group-shift, 0px))",
            "& > span": { display: "inline-block" },
            "&[data-dropped]": { visibility: "hidden" },
            /* On a phone, centred over its group while it is all in view, and held over the part of it in view as the window pages:
               past the pinned column (`--record-pin`, the renderer's geometry) and the group's own inset, never wider than
               that part (`--record-group-shown`, the width of the group's columns in view) less the inset at each end. */
            "[data-phone] &": {
                alignSelf: "center", width: "auto", maxWidth: `min(100%, calc(var(--record-group-shown, 100% + ${GROUP_INSET} * 2) - ${GROUP_INSET} * 2))`,
                overflow: "hidden", transform: "none",
                position: "sticky", left: `calc(var(--record-pin, 0px) + ${GROUP_INSET})`, right: GROUP_INSET,
            },
            /* A label that folds and unfolds its group (east-workspace#1844, A7): a button — its words and, once folded, a 7px
               chevron 6 after them, together the part measured. On a coarse pointer its target hangs 44 down from the group
               row's top, over the header row under it: a halo centred on it would pass the head's top, where the rows' frame
               clips it. */
            "&[data-fold-toggle]": {
                display: "flex", alignItems: "center", justifyContent: "center", padding: "0", border: "none", background: "transparent",
                overflow: "visible", cursor: "pointer", borderRadius: "sm",
                _hover: { background: "bg.canvas", color: "fg.strong" },
                _focusVisible: { outline: "none", boxShadow: "{shadows.focusInset}" },
                "& > span": { flex: "none", display: "inline-flex", alignItems: "center", gap: "6px" },
                "& svg": { ...fontAwesomeSize("7px"), flex: "none" },
                _coarse: {
                    _before: { content: '""', position: "absolute", top: "-5px", left: "50%", transform: "translateX(-50%)", width: "max(100%, 44px)", height: "44px" },
                },
            },
        },
        groupRule: { height: "1px", background: "border.strong", "&[data-unlabelled]": { background: "transparent" } },
        headerRow: { display: "grid" },
        headerCell: {
            minWidth: "0", display: "flex", alignItems: "center", justifyContent: "flex-start", color: "fg.subtle", cursor: "default",
            ...CELL_PAD,
            /* The select column's box stays at the left as the columns scroll sideways under it — above what the head's
               selection layer draws there (z 4), as the rows' select cell is (east-workspace#1915); the whole cell ticks
               while it draws its box, the pointer over it only then. */
            "&[data-tick]": {
                paddingInlineEnd: "12px", position: "sticky", left: "0", zIndex: "5", background: "bg.surface",
                "&:has(> [role=checkbox])": { cursor: "pointer" },
            },
            /* On a phone each column's start is a place the window comes to rest — past the pinned column, which stays at the left. */
            "[data-phone] &": { scrollSnapAlign: "start" },
            "&[data-pinned]": { ...PINNED_EDGE, position: "sticky", left: "0", zIndex: "2", background: "bg.surface", scrollSnapAlign: "none" },
            /* A held column's (east-workspace#1915): at its offset over the header cells that scroll, on the paper. */
            ...HELD_HEAD,
            /* …and, as the columns scroll under it, over its stretch of the head's rule, the select column's box's too. */
            ...STUCK_HEADER,
            /* A folded group's stand-in's (east-workspace#1844, A7): on the canvas between its rules, its button filling it. */
            "&[data-fold]": { ...FOLD_EDGES, paddingInline: "0", background: "bg.canvas" },
        },
        /* The stand-in's header's button, which unfolds its group: the fold icon 9px, 4, then how many columns are folded, in
           the header's voice (`headerLabel`). It fills its cell, so on a coarse pointer the header row's 44 is its target. */
        foldButton: {
            flex: "1 1 auto", alignSelf: "stretch", minWidth: "0", display: "flex", alignItems: "center", justifyContent: "center", gap: "4px",
            padding: "0", border: "none", background: "transparent", color: "inherit", font: "inherit", cursor: "pointer",
            "& > svg": { ...fontAwesomeSize("9px"), flex: "none" },
            _hover: { color: "fg.strong" },
            _focusVisible: { outline: "none", boxShadow: "{shadows.focusInset}" },
        },
        /* Its line whole in the header row's height (#1638), which is a row's: an even 14px in 36, 32 or 28, and an odd 15px in a
           coarse pointer's 45. */
        headerLabel: {
            minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "mono", fontSize: "label.sm",
            fontWeight: 600, letterSpacing: "caps", textTransform: "uppercase", lineHeight: centredLine([36, 32, 28], 14), _coarse: { lineHeight: centredLine(45, 15) },
        },

        /* A row: the DS Row card, its rule included in its height — and the box its share of the grid's selection is laid
           over (east-workspace#1915, `gridSelection.ts`), its last child, inside its rule. */
        row: {
            position: "relative",
            display: "grid", boxSizing: "border-box", height: "100%", borderBottomWidth: "1px", borderBottomStyle: "solid",
            borderBottomColor: "border.subtle", background: "bg.surface", transitionProperty: "background-color", ...SETTLE,
            _hover: { background: "bg.canvas" },
            "&[data-selected]": { background: "bg.subtle", _hover: { background: "bg.subtle" } },
            "&[data-draft]": { background: DRAFT_WASH, _hover: { background: DRAFT_WASH } },
            "&[data-still]:not([data-selected]):not([data-draft])": { _hover: { background: "bg.surface" } },
            /* A row a gesture was refused on: it flashes, and holds what it held. */
            ...refusedRow,
            /* A row that is a conflict itself — both added it, or one side removed it — its warn edge inside, as the Sheet's. */
            "&[data-conflict]": { outline: "1px solid {colors.status.warn}", outlineOffset: "-1px" },
            ...REFUSED_ROW,
        },
        cell: {
            position: "relative", minWidth: "0", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "flex-start",
            ...CELL_ROOM, lineHeight: CELL_LINE, userSelect: "none", cursor: "default", outline: "none", transitionProperty: "background-color", ...SETTLE,
            ...CELL_PAD,
            /* A folded group's stand-in's cell (east-workspace#1844, A7), written before a cell's states, which it wears as any
               cell does: on the canvas between its rules, how many of the row's cells behind it hold a value. */
            "&[data-fold]": {
                ...FOLD_EDGES, background: "bg.canvas", fontFamily: "mono", fontFeatureSettings: '"tnum" 1', fontSize: "body.sm", fontWeight: 400,
                color: "fg.muted", whiteSpace: "nowrap", cursor: "pointer",
            },
            /* The select column's cell: the whole cell ticks, takes no hover of its own, and stays at the left on the row's paper as the
               columns scroll sideways — above the cells' content and a ring scrolled under it (z 4), as the Sheet's gutter is. */
            "&[data-pick]": { cursor: "pointer", position: "sticky", left: "0", zIndex: "5", background: "inherit", _hover: { background: "inherit" } },
            /* A phone's pinned title: at the left on its row's paper, whatever wash the row wears — its own states over it — above a ring
               a cell scrolled under it draws, behind its strong rule. */
            "&[data-pinned]": { ...PINNED_EDGE, position: "sticky", left: "0", zIndex: "5", background: "inherit" },
            /* A held column's (east-workspace#1915), written before a cell's states, which it wears over its row's paper. */
            ...HELD,
            /* …and, as the columns scroll under it, over its stretch of the row's rule, the select column's cell's too. */
            ...STUCK_CELL,
            /* …its row's colour kept where that fills it (east-workspace#2172), as a still cell's is below. */
            "&[data-steps]:where(:not([data-item-color]))": { _hover: { background: "bg.subtle" } },
            /* …its value takes the pointer's hand — a press there steps it, one beside it selects (east-workspace#1915) — and
               in a phone's frame, where the whole cell is its value, the whole cell; a still one's, none. */
            "&[data-steps]:not([data-still]) [data-step-value]": { cursor: "pointer" },
            "[data-phone] &": { "&[data-steps]:not([data-still])": { cursor: "pointer" } },
            "&[data-dirty]": { background: "brandTint", _hover: { background: "brandTint" } },
            "&[data-active]": { background: "bg.subtle", _hover: { background: "bg.subtle" } },
            /* …and a number its field's bounds don't hold, whatever row holds it (#1585). */
            "&[data-required], &[data-bounds]": { background: REQUIRED_WASH, _hover: { background: REQUIRED_WASH } },
            "&[data-still]": { cursor: "default" },
            "&[data-still]:where(:not([data-item-color]))": { _hover: { background: "transparent" } },
            /* …but a still pinned cell keeps its row's paper under the pointer: the columns scroll under it. */
            "&[data-pinned][data-still]:where(:not([data-item-color]))": { _hover: { background: "inherit" } },
            /* …and so does a still held one (east-workspace#1915). */
            "&[data-held][data-still]:where(:not([data-item-color]))": { _hover: { background: "inherit" } },
            "&[data-still][data-dirty]": { _hover: { background: "brandTint" } },
            "&[data-still][data-active]": { _hover: { background: "bg.subtle" } },
            /* A cell's ring, over what the cell holds — a control held open, one under the pointer, a fill of its own — as the
               Sheet's is: the active cell's focus ring; a conflict's not yet chosen, the warn ring; and where it is both, the
               brand's 2px at its edge with the warn just inside, as a Plan cell's focus draws them. Drawn only where there is
               one. An edit refused on the cell draws its own edge in its place. */
            "&:is([data-active], [data-conflict]):not([data-edit-refused])": { _after: CELL_RING },
            "&[data-active]:not([data-edit-refused])": { _after: { boxShadow: "{shadows.focusInset}" } },
            "&[data-conflict]:not([data-edit-refused])": { _after: { boxShadow: CONFLICT_RING_INSET } },
            "&[data-conflict][data-active]:not([data-edit-refused])": { _after: { boxShadow: `inset 0 0 0 2px {colors.brand.solid}, ${CONFLICT_RING_INSIDE_FOCUS}` } },
            /* The ring's cell inside a range of more than one cell (east-workspace#1915): the grid's selection layer rings the
               range once, around the whole of it, so the cell's own ring gives way — its paper still the active cell's, and a
               conflict's warn ring inside it as on the range's other cells. */
            "&[data-active][data-in-range]:not([data-edit-refused])": { _after: { boxShadow: "none" } },
            "&[data-active][data-in-range][data-conflict]:not([data-edit-refused])": { _after: { boxShadow: CONFLICT_RING_INSET } },
            /* A cell of a range (east-workspace#1915): a stacking context of its own, so its wash stands over its paper and
               under its words. */
            "&[data-in-range]": { isolation: "isolate" },
            /* …and so is a cell with an editor open (east-workspace#1915): the editor is over the cell's own content, and under
               the select column's cell and a held one where the grid has scrolled it under them. */
            "&:has(> [data-slot=editor])": { isolation: "isolate" },
            /* A button cell (east-workspace#1915, B4): nothing to step and nothing to edit — the pointer's own over the cell,
               its control the button recipe's; an icon alone's column is centred, as any centred cell is. */
            "&[data-kind=button]": { cursor: "default" },
            /* The editor of a Sheet kind lies over the cell, the cell's own box: never past it, as over the Sheet's seams, for
               the cell clips what reaches past it and its ring would lose its foot. Named with the cell's slot, so it outweighs
               the Sheet's own rules for its first cell. It centres what it holds in the cell's own room, so the words a
               person types stand where the cell's stood. */
            "&[data-slot=cell] > [data-slot=editor]": { position: "absolute", inset: "0", minHeight: "0", zIndex: "10", ...CELL_ROOM, paddingBottom: "0" },
            "&[data-slot=cell][data-kind=variant] > [data-slot=editor]": {
                paddingInline: "{spacing.3}",
                "&[data-sub-kind=date], &[data-sub-kind=quantity], &[data-sub-kind=integer]": { paddingInlineEnd: "{spacing.1}" },
            },
            "&[data-slot=cell][data-kind=calculated] > [data-slot=editor]": {
                paddingInline: "{spacing.3}",
            },
            /* An edit refused on it, while the reason beside it stands (east-workspace#2079): its own ring gives way. In a row
               refused whole, the cells that stick wear the row's wash over their paper. */
            ...refusedEdit,
            "[data-edit-refused] > &": { "&:is([data-pick], [data-held], [data-pinned])": REFUSED_STUCK },
        },
        /* A range's cells but its anchor (east-workspace#1915): the Sheet's range wash, value for value (`sheet.ts`' `rangeWash`)
           — but under the cell's words, so a value keeps its contrast: the renderer draws it as each such cell's first child. */
        rangeWash: { position: "absolute", inset: "0", zIndex: "-1", background: "brandTint", opacity: "0.55", pointerEvents: "none" },
        /* The select column's box, 20 in; in the header, a pixel above the middle of its row (#1638): 2px under it lift it one
           in a row an even number of pixels tall, and 1px in a coarse pointer's 45, where the one stood it at half a pixel. The
           box last pressed keeps the focus ring outside it (east-workspace#1915, B5-11): set by the renderer, never by the
           browser's focus, which stays on the grid. */
        tick: {
            ...BOX, cursor: "pointer", "&[data-mixed]": { color: "fg.subtle" }, "&[data-focus]": { boxShadow: "{shadows.focus}" },
            "[data-tick] > &": { marginBottom: "2px", _coarse: { marginBottom: "1px" } },
        },
        /* A run of rows not read yet: the shared run's rows at the row's paper and rule, the select column's box in its place, each cell padded as a cell is.
           The grid's selection layer over it ends at its last row's rule, which that row holds, as a row's ends at its own
           (east-workspace#1915). */
        run: { position: "relative", "& > [data-slot=gridSelection]": { bottom: "1px" } },
        runRow: {
            background: "bg.surface", borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: "border.subtle",
            /* A failed read's line, or an empty region's: a coarse pointer's 45px row leaves it an even room, and it an even line (#1638). */
            "& :is([data-loading-failed-message], [data-loading-empty-message])": { _coarse: { lineHeight: CELL_LINE } },
        },
        runGutter: {
            paddingInlineStart: "20px", paddingInlineEnd: "12px", position: "sticky", left: "0", zIndex: "5", background: "bg.surface",
            "[data-scrolled-under~=start] &": STUCK_RULE,
        },
        runCell: { paddingInline: "12px", "&:first-child": { paddingInlineStart: "20px" }, "&:last-child": { paddingInlineEnd: "20px" } },
        runActionCell: { paddingInline: "12px", "&:last-child": { paddingInlineEnd: "20px" } },
        titleCell: {
            flex: "1", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "body", fontWeight: 500, color: "fg",
            ...GIVES_TO_TAG,
        },
        /* Neutral initials: never a colour per person. Their one line the room inside the ring, so they start on a whole pixel under its edge. */
        avatar: {
            width: "24px", ...oneLineBox(24), boxSizing: "border-box", flex: "none", display: "inline-flex", alignItems: "center", justifyContent: "center",
            marginInlineEnd: "8px", borderWidth: "1px", borderStyle: "solid", borderColor: "border.strong", borderRadius: "full", background: "bg.subtle",
            fontFamily: "mono", fontSize: "label.sm", fontWeight: 600, letterSpacing: "0.04em", textTransform: "uppercase", color: "fg.strong",
        },
        /* No one: a dashed ring. */
        nobody: {
            width: "24px", height: "24px", boxSizing: "border-box", flex: "none", marginInlineEnd: "8px", borderWidth: "1px", borderStyle: "dashed",
            borderColor: "border.strong", borderRadius: "full",
        },
        personLabel: {
            flex: "1", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "body", color: "fg",
            "&[data-nobody]": { color: "fg.subtle" },
            ...GIVES_TO_TAG,
        },
        text: { flex: "1", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "body", color: "fg", ...GIVES_TO_TAG },
        /* A cycle's or a toggle's chip: one width per column — its widest label, in characters, with its padding and edge, and no
           narrower than a digit's chip — so the states line up. Its one line the room inside its edge: its words start a whole
           number of pixels under the edge, and stand on the same row of the chip wherever a page puts the grid (#1636). */
        chip: {
            ...oneLineBox(22), minWidth: "max(28px, calc(var(--record-chip-ch, 0) * 1ch + 14px))", boxSizing: "border-box", paddingInline: "6px", display: "inline-flex",
            alignItems: "center", justifyContent: "center", borderWidth: "1px", borderStyle: "solid", borderRadius: "sm",
            fontFamily: "mono", fontFeatureSettings: '"tnum" 1', fontSize: "label.md", fontWeight: 600, whiteSpace: "nowrap",
            transitionProperty: "background-color, color", ...SETTLE,
            ...LOOKS,
        },
        /* The mark look of a scale: one pip per member after the first. */
        pips: { display: "inline-flex", alignItems: "center", gap: "4px" },
        pip: {
            width: "8px", height: "8px", boxSizing: "border-box", borderRadius: "full", borderWidth: "1px", borderStyle: "solid",
            borderColor: "fg.faint", background: "transparent",
            "&[data-on]": { borderColor: "brand.solid", background: "brand.solid" },
        },
        /* The mark look of a valence: the Status idiom, quieter. */
        mark: { display: "inline-flex", alignItems: "center", gap: "8px", whiteSpace: "nowrap", ...MARK_TONES },
        markDot: {
            width: "8px", height: "8px", boxSizing: "border-box", flex: "none", borderRadius: "full", borderWidth: "1px", borderStyle: "solid",
            borderColor: "var(--record-mark-edge)", background: "var(--record-mark)",
        },
        markWord: {
            fontFamily: "mono", fontSize: "label.md", fontWeight: 600, letterSpacing: "caps", textTransform: "uppercase", color: "var(--record-mark-ink)",
        },
        box: BOX,
        /* Time since: mono, right-aligned, warn at its threshold. */
        age: {
            fontFamily: "mono", fontFeatureSettings: '"tnum" 1', fontSize: "body", fontWeight: 500, color: "fg", whiteSpace: "nowrap",
            "&[data-stale]": { color: "fg.warning" },
        },
        staleDot: { width: "8px", height: "8px", flex: "none", marginInlineEnd: "8px", borderRadius: "full", background: "status.warn" },
        /* An absent value, one line: in a narrow column its words end in an ellipsis, never cut off at the start of an age's end-aligned cell. */
        absent: { minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", textStyle: "absent", fontSize: "body", whiteSpace: "nowrap", ...GIVES_TO_TAG },
        auditDate: {
            flex: "none", marginInlineEnd: "8px", fontFamily: "mono", fontFeatureSettings: '"tnum" 1', fontSize: "body", fontWeight: 500,
            color: "fg", whiteSpace: "nowrap",
        },
        auditMeta: { minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "body.sm", color: "fg.muted", ...GIVES_TO_TAG },
        pending: {
            flex: "none", display: "inline-flex", alignItems: "center", gap: "8px", marginInlineEnd: "8px", fontFamily: "mono",
            fontSize: "label.md", fontWeight: 600, letterSpacing: "caps", textTransform: "uppercase", color: "brandPressed", whiteSpace: "nowrap",
        },
        pendingDot: { width: "8px", height: "8px", flex: "none", borderRadius: "full", background: "brandMark" },
        pendingMeta: { minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "body.sm", color: "brandPressed" },
        /* A display cell's part (east-workspace#1726) — a trace's steps, a sparkline's line, a meter's bar — across the cell
           between its paddings, starting a whole number of pixels under the row's edge: a compact trace's 22 in the 34 or 30 of
           a 36 or 32 row, a condensed one's 15 in a 28 row's 26 a pixel under it, as any odd part stands (`data-density`, the
           trace's); a sparkline the room's height less 6 at its top and its foot — 22, 18 or 14 — its line in the brand, the
           Sparkline's own colour (`currentColor`), its stroke whole where the line runs along its box's top or foot, the
           inset its room (east-workspace#1734's review); a meter's bar and its percent on an even 20px line, in Details as in a row,
           the size container its Meter reads: under 56px wide, the bar alone. In Details, across its field's line, the
           Input's height. */
        display: {
            flex: "1 1 auto", minWidth: "0", display: "flex", alignItems: "center",
            "&[data-density=condensed]": ODD_PART,
            "&[data-kind=sparkline]": { alignSelf: "stretch", paddingBlock: "6px", color: "brand.solid", "& svg": { overflow: "visible" } },
            "&[data-kind=meter]": { containerType: "inline-size", lineHeight: "20px" },
            "&[data-place=details]": { height: fieldHeights.md, boxSizing: "border-box" },
        },
        /* A mark's note after the cell's value, one line, the value keeping its room. */
        note: {
            flex: "0 1 auto", minWidth: "0", marginInlineStart: "8px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
            fontSize: "body.sm", color: "fg.muted",
        },
        /* A lock: the design system's Tag, a named fact read only — after the value, or alone in an empty cell; on a selected
           row its fill the paper. One line, ending in an ellipsis where the column is narrow. */
        lock: {
            ...factTag, flex: "0 1 auto", marginInlineStart: "8px",
            "&[data-alone]": { marginInlineStart: "0" },
        },
        /* A loaded row's source's tag, at the end of its first cell (shared with sheet.ts). */
        ...TAG_ROOM_SLOTS,
        /* A button cell's control (east-workspace#1915, B4-4): the design system's ghost button at `xs` in the link's ink,
           composed in the renderer over it — the ghost button at `xs`, 26 tall, 8 at each side, 11.5 / 500, radius md, 8
           to its icon; or, for an icon alone, the ghost icon button at `xs`, 26 × 26, radius sm — this slot over either. */
        press: {
            color: "link",
            /* Its label starts where its column's header does: the button's own 8px of padding taken back, and no edge before
               it. The ghost button keeps Chakra's base 1px border, transparent in every state it has — at rest, hover,
               pressed, open and off (its focus is a shadow, which this slot drops) — so it draws nothing and only moves
               the words a pixel; an icon alone keeps its box, centred in its column. 8 between its icon and its label: Chakra's
               own `xs` size sets the button's `gap` to 4, under ours. */
            "&:not([data-icon-only])": { marginInlineStart: "-8px", borderWidth: "0", gap: "8px" },
            "& > svg": fontAwesomeSize("11px"),
            "&[data-icon-only] > svg": fontAwesomeSize("14px"),
            _hover: { background: "bg.subtle", color: "link.hover" },
            /* The recipe adds its own scale(0.98) as it is pressed. */
            _active: { background: "bg.emphasized", color: "link.hover" },
            /* The ring is the Record's, on the cell: the control draws no focus ring of its own. */
            _focusVisible: { boxShadow: "none" },
            /* Off: under each shared recipe's own key for a control that is off, so it replaces that rule's paint — the
               button's (its exact selector, of higher weight than a plain `:is`), and the icon button's `_disabled`. */
            [BUTTON_OFF]: PRESS_OFF,
            _disabled: PRESS_OFF,
            /* A phone's main: with a label it is 44px tall by the button recipe's own rule there. An icon alone is 44 × 44 by
               its box: the icon button's halo would be cut by the rows above and below it, which are 45. */
            "&[data-icon-only]": { "[data-phone] &": { _coarse: { minWidth: "44px", minHeight: "44px" } } },
        },

        /* Nothing shown: the search, or the filters, match no row. */
        empty: { display: "grid", justifyItems: "center", gap: "8px", textAlign: "center", paddingBlock: "32px", paddingInline: "20px" },
        emptyMark: { fontFamily: "mono", fontSize: "num", lineHeight: "1", color: "border.strong" },
        emptyTitle: { fontFamily: "heading", fontSize: "title.xs", fontWeight: 700, letterSpacing: "snug", color: "fg" },
        emptyClear: {
            display: "flex", alignItems: "baseline", gap: "8px", padding: "0", border: "none", background: "transparent", cursor: "pointer",
            borderRadius: "sm", _focusVisible: { outline: "none", boxShadow: "{shadows.focus}" },
        },
        emptyBox: { fontFamily: "mono", fontSize: "body", color: "fg.subtle" },
        emptyLink: { fontSize: "body.sm", fontWeight: 500, color: "brand.solid" },

        /* The strip under the grid: its label, its words and its keys. */
        strip: {
            height: "32px", lineHeight: STRIP_LINE, boxSizing: "border-box", flex: "none", display: "flex", alignItems: "center", gap: "12px", paddingInline: "16px",
            background: "bg.canvas", borderTopWidth: "1px", borderTopStyle: "solid", borderTopColor: "border.subtle", position: "relative", overflow: "hidden",
        },
        stripLabel: {
            flex: "none", ...centredCapitals("mono", "label.sm", STRIP_ROOM), fontWeight: 600, letterSpacing: "label", textTransform: "uppercase",
            color: "brand.solid", whiteSpace: "nowrap",
        },
        /* The words keep their own width, cut with an ellipsis only where the strip is narrower than they are. */
        stripText: { flex: "0 1 auto", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", ...centredCapitals("body", "body.sm", STRIP_ROOM), color: "fg.strong" },
        /* The keys take what the label and the words leave, at the strip's end, whole or not at all (east-workspace#1743). */
        stripKeys: { ...wholeOrNone("100%"), flex: "1 1 0%", minWidth: "0", justifyContent: "flex-end", ...centredCapitals("mono", "label.md", STRIP_ROOM), color: "fg.subtle", whiteSpace: "nowrap" },

        /* A legend member's chip, before its name on the footer's rail (every builder's, `builderFooter`): as wide as a cell's
           chip is, at its own face and in its own words — whatever the rail's item around it says — its one line the room
           inside its edge as a cell's chip's is. It is an odd 15 tall: the rail's odd mark, so it and its name both stand at
           the rail's middle. */
        legendChip: {
            ...oneLineBox(15), minWidth: "max(20px, calc(var(--record-chip-ch, 0) * 1ch + 10px))", boxSizing: "border-box", paddingInline: "4px", display: "inline-flex",
            alignItems: "center", justifyContent: "center", borderWidth: "1px", borderStyle: "solid", borderRadius: "sm",
            fontFamily: "mono", fontSize: "label.xs", fontWeight: 600, letterSpacing: "normal", textTransform: "none",
            ...RAIL_ODD_MARK,
            ...LOOKS,
        },

        /* The mark under a day that holds drafts the Record does not show, in the date navigator's Days panel (its `dayMarker`,
           which the navigator places 4px over the day's foot), and before the words of its legend, 6px before them
           (east-workspace#1844): the brand's 4px dot. */
        dayDraft: {
            display: "inline-block", width: "4px", height: "4px", flex: "none", borderRadius: "full", background: "brand.solid",
            verticalAlign: "middle", marginInlineEnd: "6px",
            "[data-time-daymark] > &": { marginInlineEnd: "0" },
        },

        /* The inspector's facts (IN6): each the shared Field, its label and its key, over its value read only — in a pane
           taken to the frame's whole body, on the grid its fields lie on. */
        facts: { ...INSPECTOR_SECTION, gap: "{spacing.4}", [IN_WHOLE_PANE]: WHOLE_PANE_GRID },
        factValue: {
            display: "block", width: "100%", minWidth: "0", height: fieldHeights.md, boxSizing: "border-box", paddingInline: "{spacing.3}",
            borderWidth: "1px", borderStyle: "solid", borderColor: "border.subtle", borderRadius: "0", background: "bg.canvas",
            fontFamily: "mono", fontFeatureSettings: '"tnum" 1', fontSize: "body", fontWeight: 500, color: "fg",
            overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", outline: "none",
            _focusVisible: { boxShadow: "{shadows.focus}" },
            "&[data-stale]": { color: "fg.warning" },
        },
        /* The inspector's counts with no row (IN8): its stat values, at the body's size. */
        statValue: { fontSize: "body" },

        /* The Columns pane (east-workspace#1844, A6): the pane's whole height, its search band and its foot each their own
           height, and the rows between them taking what they leave and scrolling there. */
        columnsPane: { display: "flex", flexDirection: "column", flex: "1 1 auto", height: "100%", minWidth: "0", minHeight: "0" },
        columnsList: { flex: "1 1 0%", minHeight: "0", overflowY: "auto", overscrollBehavior: "contain" },

        /* Variant split cell (east-workspace#1955): [● Tag ▾] | Value (shared with sheet.ts). */
        ...VARIANT_CELL_SLOTS,
        /* Calculated cell: formatted value + calculator edit cue (shared with sheet.ts). */
        ...CALCULATED_CELL_SLOTS,
    },
    variants: {
        /* Rows 36 · 32 · 28: at compact and condensed the chips stand 15 tall and the initials 20, each one's line the room inside its edge still. */
        density: {
            comfortable: {},
            compact: {
                chip: { ...oneLineBox(15), ...ODD_PART, fontSize: "label.xs" },
                avatar: { width: "20px", ...oneLineBox(20), fontSize: "label.xs" },
                nobody: { width: "20px", height: "20px" },
                variantTrigger: { ...oneLineBox(18), paddingInline: "4px" },
            },
            condensed: {
                chip: { ...oneLineBox(15), ...ODD_PART, fontSize: "label.xs" },
                avatar: { width: "20px", ...oneLineBox(20), fontSize: "label.xs" },
                nobody: { width: "20px", height: "20px" },
                variantTrigger: { ...oneLineBox(18), paddingInline: "4px" },
            },
        },
    },
    defaultVariants: { density: "comfortable" },
});
