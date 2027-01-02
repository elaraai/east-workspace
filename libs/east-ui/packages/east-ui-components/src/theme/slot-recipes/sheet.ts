/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Sheet slot recipe — the planning spreadsheet's visual vocabulary
 * (`Sheet Spec.md` §7, B§11), every value a semantic token so the dark theme
 * comes for free.
 *
 *   - Root and card: the sheet fills its frame's main region, and the card
 *     the room the strip leaves, its rows scrolling there (#1216).
 *     `bg.surface`, no border of its own (the host frames a component, as
 *     with Plan); 120 px bottom pad. One rule per seam: the header
 *     `border.strong` below, the strip and the footer `border.subtle` above.
 *   - Header: sticky, two lines — label mono 10/600/.16em uppercase
 *     `fg.subtle`; sub mono 9 `fg.subtle` ellipsised; 1 px `border.subtle`
 *     column dividers; `border.strong` bottom.
 *   - Gutter: 128 px = rail 28 ·
 *     number 36 · actions 64, the gutter edge `border.strong`. The number
 *     column grows to the widest number the sheet shows, measured in the
 *     number's own face (`--sheet-number`, the renderer's geometry), and
 *     every width built on the gutter grows with it — the rows, the header,
 *     the sub rows, the seam lines, the bands and the fold. Rail: a 14 px
 *     r-3 checkbox (1 px ink-5, hover ink-3, checked `brand.solid`, mixed
 *     ink-4) on a 1 px ink-5 connector that turns brand through picked rows.
 *     Number: mono 11/500 right-aligned, ink-4 (ink 600 when picked); a
 *     line's number keeps 18 px clear of its sub rows' chevron. Actions:
 *     24 px ghost buttons, Font Awesome 13 px ink-4, colour only on hover as an
 *     8 % wash (check pos · xmark neg · arrow-right brand). Inserts are not
 *     gutter content: a seam in the gutter is only a hit strip; the hovered
 *     seam's two 24 px outlined chips (plus · layer-group) sit in the sheet's
 *     one insertion layer, over the rows and under the pinned header, threaded
 *     on a 2 px brand insertion line. States:
 *     hover `bg.panel` · picked `brandTint` · group band `bg.panel` · dirty 8 %
 *     warn. A group's identity is its band and the connector — no per-group colour.
 *     A row, or a band, a gesture was refused on — its key another row's —
 *     flashes the danger ring and wash once (`refused-mark.ts`).
 *     One an edit was refused on, a cell or a whole row, wears the danger edge
 *     and wash while the reason beside it stands (east-workspace#2079): the
 *     cell's ring, its range wash and the grid's selection give way to it, and
 *     a row's edge lies over its gutter.
 *   - A loaded row's source (east-workspace#2079): its tag, the `sourceTag`
 *     recipe's, at the end of its first cell in a room of its own (`tagRoom`),
 *     8 after the cell's words; on a band 2 clear of the title's ring, and on
 *     none of the band's lines. The words keep their width until the tag is at
 *     its least, 36, and end in their own ellipsis only then, never under 48;
 *     where the two have no room the tag goes.
 *   - Colour by (east-workspace#2172): a row's colour shows in one cell, or as
 *     a swatch before its number, and nowhere else of it — no tint of the row,
 *     no edge. The swatch is the `itemColor` recipe's, 8 before the words or
 *     the number it stands beside (`colorSwatch`), at its cell's end with a
 *     number that stands there; a cell the colour fills wears that recipe's
 *     `cell`, which the cell's own hover leaves as it is. A band's cell is
 *     mixed on the band's paper, `bg.panel`.
 *   - Rows: density height including the 1 px bottom rule. Cells leave room
 *     for that rule, with padding 6/10 and a 1 px `border.subtle` right edge;
 *     text 13 `fg`; mono values 12; ghosts `fg.subtle`; unit mono 9.5.
 *   - Selection: 2 px brand ring inside the cell; range wash brandTint at
 *     .55; the editor overlays at inset −1 with a 2 px ring (z 10); a parse
 *     error ring in the neg hue (z 11). The ring IS the field chrome: the
 *     common fields it holds (the date field's segments, the number field
 *     and its stepper column, the text input) drop their own border and
 *     focus ring inside it.
 *   - Strip: `bg.panel` band as tall as a row (`density.row`), 4/20 padding;
 *     label mono 10/600/.13em uppercase brand; chips mono 13 (armed: 600 on
 *     brandTint + inset ring); the chips page rather than
 *     scroll or clip: `‹ 1/3 ›` ghost chevrons at the row's end, the count
 *     mono 10.5 tabular; meta mono 10.5 (ellipsis past a third of the band);
 *     each run of words with its capitals at the middle of the band under its
 *     rule (east-workspace#1748).
 *   - Footer: every builder's rail (`builderFooter`, east-workspace#1748) —
 *     its 28 px, 12 px side padding (ruled 23 Oct 2026, #1398), so the loading
 *     line, coming and going, never moves it: the counts in its count voice,
 *     the key hint in its hint voice, each of its hints whole — a rail too
 *     narrow ends them at a whole hint, then "…" — and the message at its
 *     end, in the danger ink while it says a gesture was refused, the shared
 *     loading line after it.
 *   - Tabs: 28 px — as tall as every control in the toolbar's row
 *     (`toolbar-row.ts`, ruled 23 Oct 2026) — mono 10.5/600/.12em uppercase;
 *     active `inset 0 -2px 0` ink; counts `fg.subtle`; dirty dot 5 px brand;
 *     × 14 px → neg; `+ TAB` 28 px r-sm 1 px `border.strong` mono 9.5/600. Each
 *     is a one-line box of the row (`toolbarControlBox`, #1636): its words on
 *     a line the room's height, so they start a whole number of pixels under
 *     its top edge. A
 *     tab, `+n` and `+ TAB` reached by the keyboard take a 2 px brand ring
 *     inside themselves — the strip clips its overflow sideways (#860).
 *     Folded into one chip (#1221), the strip is the open view's tab with a
 *     caret.
 *   - A row that could not be drawn is one row of `fg.danger` mono on the
 *     invalid row's wash.
 *   - Runs (#1398, CL2): rows not drawn yet — a paged source's unloaded run,
 *     a stretch the lens is reading, a window whose read failed — are the
 *     shared `UnloadedRun` on the rows' own geometry: rows at the density's
 *     pitch on the surface, each with its 1 px rule (`runRow`); the gutter
 *     as a row's — rail · number · actions, sticky, the gutter edge
 *     `border.strong`, the real row number in the number column
 *     (`runGutter`); each column's cell with its right rule and the cells'
 *     padding (`runCell`); a grouped run's band on the band's panel, past the
 *     gutter as a group band's chevron is (`runBand`). A failed run's line
 *     stays beside the gutter as the columns scroll sideways.
 *   - A group's band (#740, G1): 40 px `bg.panel`, no extra top rule,
 *     `border.subtle` below (`border.strong` when folded); Font Awesome's
 *     chevron-right in a 10 px square (#1263), ink-3; count mono 10; title
 *     body 13/600 `fg` over the eyebrow mono 9.5 uppercase .08em
 *     `fg.subtle`; band cells mono 11 `fg.muted`. Membership is shown by
 *     markers and rails in the gutter.
 *   - A line's SUB ROWS (#844): the same 10 px
 *     chevron before the line's number, ink-3, down when open. Open, the
 *     tree's stem (1 px `border.strong`) starts just under the chevron and
 *     runs down through the sub rows, an elbow of 10 px into each, the last
 *     one's stem stopping at its middle. A sub row is at least 30 px with a
 *     `border.subtle` rule below; it shares none of the line's columns: its
 *     gutter stays on the surface (the group's rail through it, the tree, the
 *     index `{line}.{n}` mono 11 ink-4 tabular), then ONE grey well spans the
 *     rest — `bg.panel` (a step up from the surface in the dark, where the
 *     panel is the surface), a step darker on hover, padding 5/12/5/14; its
 *     content stays beside the gutter as the columns scroll sideways. The
 *     well is a flex row, gap 20: the LEAD, 220 px — a code mono
 *     11/600/.04em ink (an operation's code, or a word for what the row is:
 *     `LABOUR` · `EQUIPMENT`) then its name 12.5 ink-2, which runs on past the 220 px when no detail
 *     sits beside it; the DETAIL, which wraps (gap 6/18) and grows the row,
 *     never truncated — chips (mono 11 ink-2, `border.strong` r-sm on the
 *     surface), then facets (label mono 9.5/600 uppercase ink-4, value 12.5
 *     ink-2); and the ID pinned right, mono 11 ink-4. Every line box in the
 *     well is whole pixels (a chip 19, a line of text 18), so a sub row, one
 *     line or wrapped, is whole pixels tall and the rows under it stay on the
 *     pixel grid. While
 *     an open line's sub rows scroll under the group's band, a copy of the line
 *     sticks under the band, `border.strong` below like the band's own copy,
 *     and its last sub row pushes it up as it leaves.
 *   - Layering: the sheet isolates its stacking, and so does every row, so a
 *     row's layers (the ring, the editor, the sticky gutter) never reach past
 *     it and nothing inside the sheet reaches past the sheet — a drawer or a
 *     dialog that hosts it layers as it always does. Popups (the enum menu)
 *     portal out through Chakra's own layering. The grid's selection
 *     (east-workspace#1915, the shared `gridSelection` recipe) lies on the
 *     gridlines, the rules among them: each item draws what lies on its own
 *     rule — the top of a box beginning on the row under it, and the header
 *     that over the body's first row, so the header is its layer's box — and
 *     a sticky gutter, the header's corner among them, covers its stretch of
 *     its item's rule while the columns scroll under it, in the rule's own
 *     colour and style, so what lies there passes under it as the cells do.
 *     A proposal's dashed top is the rule of the item over it.
 *   - Motion, only after a gesture that folds or opens: the
 *     chevron turns (180 ms), the rows slide to their new places (240 ms, the
 *     root's `data-moving`), and the rows it brings into view drop in 6 px
 *     and fade up in a short cascade (`useArrival`, 220 ms, 16 ms apart). The
 *     lens, a view switch and a scroll move nothing; reduced motion turns it
 *     all off.
 *   - A date read at a level (#844) prints its resolution as a tag at the
 *     cell's right edge; once its actual is known the tag says `actual`
 *     ink-5 in capitals like the resolution tags; a delta (`+1d` · `−3h`)
 *     keeps its lowercase, late warn, early info.
 *   - A phone's frame (`data-phone` on the card, 560px or narrower;
 *     `Mobile Sheet Spec.md`, the designer's `WorkOrdersPhone`): no gutter —
 *     its cells and the header's corner drawn nowhere — the column the
 *     sheet's `narrow.pin` names, where it names one (`data-pin` on the
 *     card), pinned first at the left, 150 wide, padded 0 8 0 16, behind a
 *     `border.strong` rule (SH4), and with none every column paged, the
 *     first padded 0 8 0 16 (ruled 3 Nov 2026); the other columns each a slot
 *     of the window, padded 0 8, snapping to their start past any pinned
 *     column (SH1.3); the header 32
 *     tall, one line (SH3); numbers mono 13/500 in ink (SH5); a band 44
 *     tall, its content across the view whatever the scroll — a touch-sized
 *     chevron, the name, its id, and at its end its status as a chip (SH6):
 *     the name and the status keep their room, the id whole or not at all;
 *     the selected cell's head tinted `bg.subtle` (SH3); and with the jump
 *     menu's `Row number` (`data-row-numbers`) the gutter's cells back as the
 *     Row column, a slot of the window holding the number alone (SH2).
 *   - A phone (the adaptive contract, #346): the grid scrolls sideways under
 *     a gutter that stays put (`position: sticky`), the frame's toolbar keeps
 *     its one row through its ladder — on a coarse pointer its controls (the
 *     tabs, `+n`, `+ TAB`, the active tab's ×) keep their size and take a
 *     44 px tap target from their halos (#1221) — and in the grid the small
 *     controls grow (gutter buttons, ✓ take, the strip's chips), and the
 *     editor's type goes to 16 px so a phone never zooms into it.
 *   - Drag and drop (#1187): a grip leads the actions column — a
 *     14 px `grip-vertical` in the faintest ink, shown on the row's hover
 *     and always where nothing hovers, a 32 px halo on a coarse pointer; the
 *     row it lifts takes a 1 px brand inset ring, and its ghost is the
 *     library card's (13/600 on the paper in a brand ring). No row lights as
 *     a candidate: where a template or a moved row would land, the 2 px
 *     brand insertion line runs along the seam (`data-drop-seam`); the row
 *     an author's card lands on takes the brand wash and the layer's 2 px
 *     frame; a row that refuses the drop, the invalid wash and the layer's
 *     red frame. The row a drag rests on takes no hover — not its cells,
 *     its gutter, its checkbox or its grip — so what it says is the drop's.
 *   - A folded gutter (#1215): on a coarse pointer, a frame too narrow for
 *     the touch gutter beside a cell folds it to rail 28 · number · one
 *     44 px row-actions button (`data-gutter="folded"` on the card) — a
 *     `ellipsis-vertical` ghost, brand on the copilot's anchor and while its
 *     menu is open, and the row's grip at once: it takes no scroll gesture.
 *     The seam lines start at the gutter's edge wherever it is
 *     (`--sheet-gutter`, the renderer's geometry).
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { CONFLICT_RING_INSIDE_FOCUS, conflictRingInset } from "../conflict-ring.js";
import { coarseHitArea } from "../../style/hit-area.js";
import { capitalsBox, centredCapitals } from "../face-capitals.js";
import { wholeOrNone } from "../../style/whole-or-none.js";
import { fieldInRingedControl } from "../field-chrome.js";
import { centredLine, oneLineBox } from "../one-line-box.js";
import { refusedEdit, refusedRow } from "../refused-mark.js";
import { TOOLBAR_WORDS_LINE, toolbarControlBox } from "../toolbar-row.js";
import { ACTION_LINE, ACTION_LINE_EVEN } from "./sheetAction.js";
import { SUB_ROW_LAST, SUB_ROW_WELL, SUB_ROW_WELL_HOVER, subRowBranch, subRowStem } from "./subRows.js";
import { schedulePaneBase } from "./schedule-pane.js";

/**
 * The line of a cell's words, and of a row's number (#1638): a whole line of its room's parity. A cell centres its
 * words in its row's height less the row's 1px rule and its own padding, and a row's number in the same height less
 * the rule. That room is odd in a row an even number of pixels tall — 36px and 42px by the density, and a phone's 44px
 * and 32px — where an odd 19px leaves a whole number of pixels over the words; it is even in the smallest density's
 * 27px row and in the 45px row a coarse pointer has in a frame wider than a phone's, where the line is an even 20px.
 * The body's line of 1.5 is 19.5px at a text's 13px face and 18px at a mono value's 12px, the one a quarter and the
 * other half a pixel off, and the page painted the words a row higher or lower in the row by where it stood the sheet.
 */
const CELL_LINE = "19px";
const CELL_LINE_EVEN = "20px";
/**
 * A row's words by its room: odd, but on a coarse pointer's 45px row — and odd again in a phone's frame, whatever the
 * pointer. An action column's cell, which fills the cell, takes the line of the same parity (`--sheet-action-line`).
 */
const CELL_LINES = {
    lineHeight: CELL_LINE,
    "--sheet-action-line": ACTION_LINE,
    _coarse: { lineHeight: CELL_LINE_EVEN, "--sheet-action-line": ACTION_LINE_EVEN },
    "[data-sheet-card][data-phone] &": { lineHeight: CELL_LINE, "--sheet-action-line": ACTION_LINE },
} as const;

/**
 * The rooms the strip's words stand in (east-workspace#1748): the band under its 1px rule at each density, 35 at the
 * middle one and 41 at the largest, and 31 at the smallest, where its 23px chips stand it 32 tall; and 37 on a touch
 * screen, whose chips stand 29. Each part sets its words with their capitals at the room's middle (`centredCapitals`):
 * its label stood a row high, 13 rows under the rule and 15 over the foot, and its chips' mono 12, whose capitals take an
 * even 8 rows, half a row off it.
 */
const STRIP_ROOMS = [31, 35, 37, 41];

/**
 * A phone's Row column (`Mobile Sheet Spec.md` SH2, R5): the gutter's cell as a column of the window, its number alone,
 * padded 0 8, snapping as the others do and scrolling with them.
 */
const PHONE_ROW_COLUMN = {
    display: "flex", alignItems: "center", justifyContent: "flex-end", paddingX: "8px",
    position: "static", scrollSnapAlign: "start", borderRightColor: "border.subtle",
} as const;

/**
 * A sticky gutter's stretch of its item's rule (east-workspace#1915). The rule under an item — a row's, a band's, a sub
 * row's, a run's row's, the header's — lies past the gutter's own box, where what scrolls draws on it: a selection's
 * edge, the fill handle's square. While the columns scroll under the gutter (`data-scrolled-under` on the frame), the
 * gutter draws its stretch of that rule over them, its right edge's pixel included, in the rule's own colour and style
 * — a dashed rule's gaps on the gutter's paper — so what lies on the rule passes under the gutter as the cells do. In a
 * phone's frame nothing draws on the rules, and its Row column is no sticky part.
 */
const GUTTER_RULE = {
    borderBottomWidth: "0",
    borderBottomStyle: "inherit",
    borderBottomColor: "inherit",
    "[data-scrolled-under~=start] &::after": {
        content: '""', position: "absolute", left: "0", right: "-1px", bottom: "-1px", height: "0",
        borderBottomWidth: "1px", borderBottomStyle: "inherit", borderBottomColor: "inherit", backgroundColor: "inherit",
        pointerEvents: "none",
    },
    "[data-sheet-card][data-phone] &::after": { content: "none" },
} as const;

/** The room's own padding: the 8px a tag stands clear of the words before it. */
const TAG_GAP = "8px";
/** The room a cell's words keep before a tag, enough to read them by: with less, the tag goes. */
const WORDS_LEAST = "48px";

/**
 * The room a loaded row's source's tag stands in (east-workspace#2079), at the end of the row's first cell — a Sheet's
 * and a Record's. The tag beside the cell's words, measured by nothing but the layout:
 *
 * - it takes what the words leave, up to half the cell (the tag's own rule), as wide as what it says and no wider;
 * - it never asks for more than its least — 36px and the gap before it — so the words keep their width until then, and
 *   only then end in their ellipsis ({@link GIVES_TO_TAG});
 * - beside words that have shortened to the least they are read by ({@link WORDS_LEAST}), or that never shorten — a date,
 *   a number, a mark's lock's — it gives way instead, and under its least room the tag drops to a line the room does not
 *   show (`wholeOrNone`): whole or not at all, never over the words.
 *
 * It adds no height of its own to its cell, whose padding it stands in.
 */
export const TAG_ROOM_SLOTS = {
    tagRoom: {
        ...wholeOrNone("20px"), position: "relative", zIndex: "1", justifyContent: "flex-end", boxSizing: "border-box",
        /* Its least room is a pixel over its least width and its gap: what the words' shrink rounds off never drops it. */
        flex: "1 1 45px", minWidth: "0", maxWidth: `calc(50% + ${TAG_GAP})`, marginBlock: "-6px", marginInlineStart: "auto", paddingInlineStart: TAG_GAP,
        "& > [data-slot=sourceTag]:not([data-icon])": { flex: "1 1 36px", maxWidth: "max-content" },
        /* An icon is as wide as it is. */
        "&:has(> [data-icon])": { flexBasis: "40px" },
        /* After a value that stands at its cell's end — a number, a date's level's tag — it takes no more than the tag, so the value stays beside it. */
        "[data-num] ~ &, [data-slot=whenRes] ~ &, [data-align=end] > &": { flexGrow: "0", flexBasis: "auto" },
        /* Beside a mark's lock it is the first to give way: the two stand together only where both have room. */
        "[data-slot=lock] ~ &": { flexShrink: "1000000" },
    },
} as const;

/** A cell's words before a loaded row's tag: their own width, and the first to shorten once the tag is at its least — to what they are read by. */
export const GIVES_TO_TAG = { "&:has(~ [data-slot=tagRoom])": { flex: "0 1000 auto", width: "auto", minWidth: WORDS_LEAST } } as const;

/**
 * A row an edit was refused on, whole (east-workspace#2079): its danger edge and its wash (`refused-mark.ts`), the edge
 * drawn over what sticks in the row, whose paper covers the row's own, and over the row's rule, as an outline is.
 */
export const REFUSED_ROW = {
    ...refusedEdit,
    "&[data-edit-refused]::before": {
        content: '""', position: "absolute", inset: "0 0 -1px", zIndex: "7", borderWidth: "2px", borderStyle: "solid", borderColor: "status.neg", pointerEvents: "none",
    },
} as const;

/** …and the wash again on a part that sticks in it, over that part's paper. */
export const REFUSED_STUCK = { boxShadow: refusedEdit["&[data-edit-refused][data-edit-refused]"].boxShadow } as const;

export const VARIANT_CELL_SLOTS = {
    variantCell: {
        display: "flex", alignItems: "center", width: "100%", minWidth: "0", gap: "{spacing.2}",
        ...GIVES_TO_TAG,
        "[data-phone] &": { gap: "{spacing.1}" },
    },
    variantTrigger: {
        display: "inline-flex", alignItems: "center", justifyContent: "space-between", gap: "{spacing.1}", flex: "none",
        width: "var(--variant-tag-w, auto)", maxWidth: "100%",
        ...oneLineBox(22), paddingInline: "{spacing.1}", boxSizing: "border-box",
        borderWidth: "1px", borderStyle: "solid", borderColor: "transparent", borderRadius: "{radii.sm}",
        background: "transparent", color: "fg", fontFamily: "mono", fontSize: "label.sm", fontWeight: "600",
        whiteSpace: "nowrap", cursor: "pointer", userSelect: "none",
        "[data-phone] &": { width: "auto", maxWidth: "62%", flex: "0 1 auto", minWidth: "0", paddingInline: "{spacing.1}", gap: "{spacing.1}" },
        _hover: { background: "bg.subtle", borderColor: "border.strong" },
        _focusVisible: { outline: "none", borderColor: "brand.solid", background: "bg.subtle", boxShadow: "{shadows.focus}" },
        "&[data-open]": { background: "bg.subtle", borderColor: "brand.solid" },
        "&[data-unset]": { width: "auto", maxWidth: "100%", justifyContent: "flex-start", color: "fg.subtle", fontWeight: "400" },
        "&[data-disabled]": { cursor: "default", _hover: { background: "transparent", borderColor: "transparent" } },
        "&[data-tone=success]": { color: "fg.success" },
        "&[data-tone=warning]": { color: "fg.warning" },
        "&[data-tone=danger]": { color: "fg.danger" },
        "&[data-tone=info]": { color: "fg.info" },
    },
    variantTriggerLabel: {
        display: "inline-flex", alignItems: "center", gap: "{spacing.1}", minWidth: "0", flex: "1 1 auto", overflow: "hidden",
        "& > span:last-child": { minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    },
    variantDot: {
        width: "6px", height: "6px", borderRadius: "{radii.full}", flex: "none", background: "fg.subtle",
        "&[data-tone=success]": { background: "status.pos" },
        "&[data-tone=warning]": { background: "status.warn" },
        "&[data-tone=danger]": { background: "status.neg" },
        "&[data-tone=info]": { background: "status.info" },
        "&[data-tone=neutral]": { background: "fg.subtle" },
    },
    variantCaret: {
        display: "inline-flex", alignItems: "center", fontSize: "label.xs", color: "fg.subtle", flex: "none",
    },
    variantSep: {
        width: "1px", height: "14px", background: "border.strong", flex: "none", opacity: "0.7",
    },
    variantValue: {
        flex: "1 1 auto", minWidth: "0", display: "flex", alignItems: "center", gap: "{spacing.1}", overflow: "hidden",
        padding: "0", border: "none", background: "transparent", textAlign: "left",
        fontFamily: "body", fontSize: "body", lineHeight: "inherit", color: "fg", whiteSpace: "nowrap",
        "&[data-form]": { justifyContent: "space-between", cursor: "pointer", fontFamily: "mono", fontSize: "body.sm", color: "fg.muted" },
        "&[data-step]": { cursor: "pointer" },
        "&[data-empty]": { color: "fg.subtle" },
        "&[data-invalid]": { color: "fg.danger" },
        "& > span:first-of-type": { minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    },
    variantEditIcon: {
        display: "inline-flex", alignItems: "center", fontSize: "label.sm", color: "fg.subtle", flex: "none",
    },
} as const;

export const CALCULATED_CELL_SLOTS = {
    calculatedCell: {
        display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", minWidth: "0", gap: "{spacing.2}",
        position: "relative", zIndex: "1",
        ...GIVES_TO_TAG,
        // A number beside its row's swatch stands at the cell's end with it (east-workspace#2172).
        "[data-item-swatch] + &": { "&:has(> [data-numeric])": { flex: "0 1 auto", width: "auto" } },
    },
    calculatedValue: {
        flex: "1 1 auto", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
        fontFamily: "body", fontSize: "body", color: "fg",
        "&[data-mono]": { fontFamily: "mono", fontSize: "12px", fontFeatureSettings: '"tnum" 1', color: "fg" },
        "&[data-numeric]": { fontFamily: "mono", fontSize: "12px", fontFeatureSettings: '"tnum" 1', color: "fg", textAlign: "right" },
        "[data-sheet-card][data-phone] &[data-numeric]": { fontSize: "body", fontWeight: "500" },
        "&[data-empty]": { fontFamily: "body", fontSize: "body.sm", color: "fg.subtle" },
        "&[data-invalid]": { color: "fg.danger" },
    },
    calculatedUnit: {
        fontFamily: "mono", fontSize: "9.5px", color: "fg.subtle", marginInlineStart: "4px",
    },
    calculatedEditIcon: {
        display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "none",
        fontSize: "label.sm", color: "fg.subtle",
        transitionDuration: "{durations.fast}", transitionTimingFunction: "{easings.out}", transitionProperty: "color",
        "[data-slot=calculatedCell][data-editable]:hover &, [data-slot=cell]:hover [data-slot=calculatedCell][data-editable] &, [data-slot=calculatedCell][data-open] &": {
            color: "brand.solid",
        },
    },
} as const;

export const sheetSlotRecipe = defineSlotRecipe({
    className: "elara-sheet",
    slots: [
        "root", "frame", "card", "body",
        "insertPoint", "insertLayer", "insertChips", "insertButton", "insertStrip", "insertChoice",
        "pane", "toolbarCount", "toolbarBadge",
        "tabs", "tabList", "tab", "tabLabel", "tabCount", "tabDot", "tabClose", "tabAdd", "tabMore", "tabMenu", "tabRename",
        "searchViews", "searchViewsActions",
        "headerHost", "header", "headerGutter", "headerNumber", "headerCell", "headerLabel", "headerSub",
        "row", "rowBlank", "gutter", "rail", "connector", "checkbox", "gutterNumber", "numberMeasure", "gutterButton", "gutterBar", "rowGrip", "rowActions", "dragGhost",
        "cell", "cellIssue", "cellText", "cellMono", "cellWord", "cellNum", "cellUnit", "cellRes", "cellGhost", "cellDot",
        "ring", "rangeWash", "hatch", "nextTarget", "takeButton", "tagRoom", "colorSwatch", "stickyCopy",
        "editor", "editorField", "editorMirror", "editorGhost", "editorInput", "editorMeta", "editorResolve", "editorBadge", "editorError",
        "editorNumber", "editorNumberInput", "editorStepper", "editorDate",
        "editorCombobox", "editorMenu", "editorOption", "editorOptionMeta",
        "editorTime",
        "linkGrid", "half", "halfLabel", "chip", "chipDashed", "chipPicked", "chipMeta", "chipLine", "chipMore", "chipText", "chipRemove", "lockTag", "lockWarn", "arrow",
        "variantCell", "variantTrigger", "variantTriggerLabel", "variantDot", "variantCaret", "variantSep", "variantValue", "variantEditIcon", "variantMenu", "variantOption", "variantEditor", "variantEditorSub",
        "calculatedCell", "calculatedValue", "calculatedUnit", "calculatedEditIcon",
        "calculatedForm", "calculatedHeadMeta", "calculatedItems", "calculatedOutputBox", "calculatedOverride", "calculatedActions",
        "calculatedInline", "calculatedInlineBar", "calculatedInlineValue",
        "retry", "rowError",
        "run", "runRow", "runGutter", "runCell", "runActionCell", "runBand",
        "gutterAction", "groupSummary",
        "groupRow", "groupChevron", "groupCount", "groupTitle", "groupTitleText", "groupSub", "groupCell",
        "strip", "stripLabel", "stripChips", "stripChip", "stripChipOn", "stripChipFlat", "stripMeta", "stripKeys",
        "stripPager", "stripPage", "stripPageCount", "stripMeasure",
        "diagnostic",
        "subRow", "subRowGutter", "subRowIndex", "subRowStem", "subRowWell", "subRowContent", "subRowLead", "subRowCode", "subRowName",
        "subRowDetail", "subRowChip", "subRowFacet", "subRowFacetLabel", "subRowFacetValue", "subRowId", "subRowChevron",
        "phoneList", "phoneHint", "phoneRow", "phoneRowMain", "phoneRowLabel", "phoneRowMeta", "phoneRowMark", "phoneRowEye",
        "pager", "pagerReadout", "pagerCaret", "pagerStep", "pagerMenu", "pagerMenuHead", "pagerMenuItem", "pagerMenuCheck", "pagerMenuLabel", "pagerMenuKind",
    ],
    base: {
        // The sheet fills its frame's main region (#1216).
        root: {
            display: "flex",
            flexDirection: "column",
            height: "100%",
            minWidth: "0",
            fontFamily: "body",
            color: "fg",
            fontFeatureSettings: '"tnum" 1',
            // Every z-index inside the sheet stays inside it, wherever it is mounted.
            isolation: "isolate",
            // the insertion line: 2 px brand on the row boundary, always from the gutter edge (`--sheet-gutter`, 128 by default) to the right edge — it never enters the gutter, whichever side the chips take.
            "& [data-row][data-insert-preview]::after": { content: '""', position: "absolute", left: "var(--sheet-gutter, 128px)", right: "0", top: "-1px", height: "2px", background: "brand.solid", pointerEvents: "none", zIndex: "8" },
            // A picked row is one `brandTint` surface — the cells' own range wash would double it.
            "& [data-row][data-picked] [data-slot=rangeWash]": { display: "none" },
            "& [data-row][data-draft] > [data-slot=cell][data-blank][data-editable]": {
                background: "color-mix(in srgb, var(--chakra-colors-status-warn) 17%, var(--chakra-colors-bg-surface))",
            },
            // A number outside its field's bounds (#1585), whatever row holds it — a stored one nobody changed among them:
            // the wash a field still missing wears.
            "& [data-row] > [data-slot=cell][data-bounds], & [data-band-row] [data-slot=cell][data-bounds]": {
                background: "color-mix(in srgb, var(--chakra-colors-status-warn) 17%, var(--chakra-colors-bg-surface))",
            },
            "& [data-row][data-invalid] > [data-slot=cell][data-invalid]": {
                background: "color-mix(in srgb, var(--chakra-colors-status-neg) 17%, var(--chakra-colors-bg-surface))",
            },
            // for a moment after a gesture that folds or opens, the rows slide to their new places rather than jump; never where the viewer asks for less motion.
            "&[data-moving] [data-slot=virtualRow]": {
                transition: "transform 240ms cubic-bezier(0.2, 0, 0, 1)",
                "@media (prefers-reduced-motion: reduce)": { transition: "none" },
            },
            // A drag over the rows (#1187): none lights as a candidate — the
            // seam line, or the row a card lands on, says where.
            "& [data-row][data-drop-valid]:not([data-drop-active]):not([data-drop-invalid])::before": { content: "none" },
            "& [data-row][data-drop-active][data-drop-at=seam]::before": { content: "none" },
            // Where a template or a moved row would land: the insertion line along the seam the drop marks, while a row takes the drag.
            "&:has([data-drop-active]) [data-row][data-drop-seam]::after": {
                content: '""', position: "absolute", left: "var(--sheet-gutter, 128px)", right: "0", height: "2px", background: "brand.solid", pointerEvents: "none", zIndex: "8",
            },
            "&:has([data-drop-active]) [data-row][data-drop-seam=top]::after": { top: "-1px" },
            "&:has([data-drop-active]) [data-row][data-drop-seam=bottom]::after": { bottom: "-1px" },
        },
        // The seam: a 16 px hit strip centred on the row boundary across the
        // gutter. It draws nothing; hovering it shows the chips in the layer.
        insertPoint: {
            position: "absolute", left: "0", right: "0", top: "-8px", height: "16px", zIndex: "6",
        },
        // The insertion layer: one per sheet, over the rows (each an isolated
        // stacking context, so z 1 clears them all) and under the pinned
        // header (z 6). Its top is the seam and its left the chips' start —
        // 8 px into the gutter's actions column, or, when an action button holds
        // that column on either row of the seam, the gutter edge; there the
        // box starts at the edge (12 px of padding before the chips) so the
        // pointer never leaves the seam on the way to them.
        insertLayer: {
            position: "absolute", zIndex: "1", height: "24px", marginTop: "-12px",
            "&[data-side=body]": { paddingLeft: "12px" },
        },
        insertChips: {
            height: "24px", display: "flex", alignItems: "center", gap: "4px",
        },
        insertButton: {
            display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: "0",
            width: "24px", height: "24px", boxSizing: "border-box", padding: "0",
            borderWidth: "1px", borderStyle: "solid", borderColor: "brand.solid", borderRadius: "{radii.sm}",
            background: "bg.surface", color: "brand.solid", fontSize: "13px", cursor: "pointer",
            _hover: { background: "brand.solid", color: "brand.contrast" },
            _focusVisible: { outline: "2px solid", outlineColor: "brand.solid", outlineOffset: "1px" },
        },
        // the strip is a flex item under the scrolling rows: without
        // `flex: none` the rows' `flex: 1 1 auto` squeezes it below its content
        // height and the button text overflows its 10 px box. Same idiom as the
        // docked strip and the footer (`flexShrink: 0`).
        insertStrip: { display: "flex", alignItems: "center", gap: "2", paddingX: "5", paddingY: "2", flex: "none", background: "bg.panel", borderTopWidth: "1px", borderColor: "border.subtle", overflowX: "auto" },
        // A choice is a one-line box (#1636): 22 px in its 1 px edge, its words on the 20 px of room inside.
        insertChoice: { display: "inline-flex", alignItems: "center", ...oneLineBox(22), borderWidth: "1px", borderColor: "border.strong", borderRadius: "sm", paddingX: "2", color: "fg.muted", background: "bg.surface", fontFamily: "mono", fontSize: "10.5px", letterSpacing: "0.04em", whiteSpace: "nowrap", cursor: "pointer", _hover: { borderColor: "brand.solid", color: "brand.solid" }, _coarse: { minWidth: "44px", minHeight: "44px" } },
        // The history controls in the toolbar's rail group are the shared
        // editing session's bar — the `editHistory` recipe (#879).
        frame: {
            display: "flex",
            flexDirection: "column",
            minHeight: "0",
        },
        // The card takes the room the strip leaves, and its rows scroll there.
        card: {
            display: "flex",
            flexDirection: "column",
            flex: "1 1 auto",
            background: "bg.surface",
            overflow: "hidden",
            outline: "none",
            position: "relative",
            minHeight: "0",
            // While an edit is refused at a cell or a row, its edge is the one drawn (east-workspace#2079): the selection's,
            // which lies over the rows, waits for it to go.
            "&:has([data-edit-refused]) [data-slot=gridSelection]": { display: "none" },
        },
        body: {
            paddingBottom: "120px",
        },
        // A library tab's body over a source of the rail (#1345): it fills the
        // tab, and takes no gesture while its source resolves — the shared
        // Library pane's part.
        pane: schedulePaneBase.pane,
        // The lens's count line: words with no control around them, drawn in the toolbar's row alone (a phone's row has
        // none), on the row's own line (`toolbar-row.ts`, #1775), so they start a whole number of pixels under its top.
        toolbarCount: {
            fontFamily: "mono",
            fontSize: "10.5px",
            lineHeight: TOOLBAR_WORDS_LINE,
            color: "fg.subtle",
            whiteSpace: "nowrap",
            flex: "none",
        },
        toolbarBadge: {
            fontFamily: "mono",
            fontSize: "9px",
            fontWeight: "600",
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            color: "fg.subtle",
            background: "bg.muted",
            borderRadius: "{radii.sm}",
            paddingX: "6px",
            ...oneLineBox(20, 0),
            display: "inline-flex",
            alignItems: "center",
            whiteSpace: "nowrap",
        },
        // The strip never scrolls: the toolbar folds its trailing tabs into a
        // `+n` menu, then closes it up (`data-strip`, #952). It clips sideways
        // alone, so its controls' touch halos reach above and below it (#1221).
        tabs: {
            display: "flex",
            alignItems: "stretch",
            gap: "16px",
            minWidth: "0",
            flex: "0 1 auto",
            overflowX: "clip",
            // The toolbar's last rung: the strip closes up and its counts go.
            "&[data-strip='closed']": { gap: "10px" },
        },
        // The tabs themselves — the tablist (#860), apart from `+n` and `+ TAB`,
        // which are buttons beside it — spaced as the strip spaces them.
        tabList: {
            display: "flex",
            alignItems: "stretch",
            gap: "16px",
            flex: "none",
            "[data-strip='closed'] &": { gap: "10px" },
        },
        tab: {
            display: "inline-flex",
            alignItems: "center",
            gap: "7px",
            ...toolbarControlBox(0),
            ...coarseHitArea({ position: true }),
            paddingX: "2px",
            flex: "none",
            color: "fg.subtle",
            fontFamily: "mono",
            fontSize: "10.5px",
            fontWeight: "600",
            letterSpacing: "0.12em",
            textTransform: "uppercase",
            whiteSpace: "nowrap",
            cursor: "pointer",
            userSelect: "none",
            _hover: { color: "fg.muted" },
            "&[data-active]": { boxShadow: "inset 0 -2px 0 var(--chakra-colors-fg)", color: "fg", cursor: "default" },
            // A tab of the tablist (#860), reached by the keyboard. The strip clips
            // its overflow sideways, so the ring is drawn inside the tab.
            _focusVisible: { outline: "2px solid", outlineColor: "brand.solid", outlineOffset: "-2px" },
        },
        // The name ellipsises past 200px, and past 72px once the toolbar's
        // ladder caps it — the count, the dot and the × always show whole.
        tabLabel: {
            minWidth: "0",
            maxWidth: "200px",
            overflow: "hidden",
            textOverflow: "ellipsis",
            "[data-strip='capped'] &, [data-strip='closed'] &, [data-strip='menu'] &": { maxWidth: "72px" },
        },
        tabCount: {
            color: "fg.subtle",
            fontWeight: "500",
            // The whole-sheet tab's count is the first thing a tight toolbar drops from the strip; at the last rung every count goes.
            "[data-strip='compact'] [data-tab='all'] &, [data-strip='capped'] [data-tab='all'] &, [data-strip='closed'] &": { display: "none" },
        },
        tabDot: {
            width: "5px",
            height: "5px",
            flex: "none",
            borderRadius: "{radii.full}",
            background: "brand.solid",
        },
        // The × keeps its 14px box. On a coarse pointer it is the active or
        // the focused tab's alone, so its 44px halo never takes a tap that
        // switches to a tab (#1221).
        tabClose: {
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "14px",
            height: "14px",
            color: "fg.subtle",
            cursor: "pointer",
            fontSize: "9px",
            _hover: { color: "fg.danger" },
            ...coarseHitArea({ position: true }),
            "[data-slot=tab]:not([data-active], :focus-visible) > &": { _coarse: { visibility: "hidden" } },
        },
        tabAdd: {
            flex: "none",
            display: "inline-flex",
            alignItems: "center",
            gap: "4px",
            alignSelf: "center",
            ...toolbarControlBox(),
            paddingX: "7px",
            paddingY: "0",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "border.strong",
            borderRadius: "{radii.sm}",
            background: "transparent",
            color: "fg.subtle",
            fontFamily: "mono",
            fontSize: "9.5px",
            fontWeight: "600",
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            cursor: "pointer",
            whiteSpace: "nowrap",
            userSelect: "none",
            _hover: { borderColor: "brand.solid", color: "brand.solid" },
            _focusVisible: { outline: "2px solid", outlineColor: "brand.solid", outlineOffset: "-2px" },
            ...coarseHitArea({ position: true }),
            // Icon-only once the strip closes up at all; the title still says what it does.
            "[data-strip] &": { gap: "0", paddingX: "5px", "& > [data-slot=tabAddLabel]": { display: "none" } },
        },
        tabMore: {
            display: "inline-flex",
            alignItems: "center",
            gap: "5px",
            ...toolbarControlBox(0),
            ...coarseHitArea({ position: true }),
            paddingX: "2px",
            paddingY: "0",
            flex: "none",
            border: "none",
            background: "transparent",
            color: "fg.subtle",
            fontFamily: "mono",
            fontSize: "10.5px",
            fontWeight: "600",
            letterSpacing: "0.12em",
            whiteSpace: "nowrap",
            cursor: "pointer",
            userSelect: "none",
            _hover: { color: "fg.muted" },
            _focusVisible: { outline: "2px solid", outlineColor: "brand.solid", outlineOffset: "-2px" },
        },
        // The strip folded into one chip, the toolbar's last rung for it
        // (#1221): the open view's tab — its name capped, the active tab's
        // ink and underline — and a caret, opening a menu of every view and
        // `+ TAB`.
        tabMenu: {
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            ...toolbarControlBox(0),
            ...coarseHitArea({ position: true }),
            paddingX: "2px",
            paddingY: "0",
            flex: "none",
            border: "none",
            background: "transparent",
            boxShadow: "inset 0 -2px 0 var(--chakra-colors-fg)",
            color: "fg",
            fontFamily: "mono",
            fontSize: "10.5px",
            fontWeight: "600",
            letterSpacing: "0.12em",
            textTransform: "uppercase",
            whiteSpace: "nowrap",
            cursor: "pointer",
            userSelect: "none",
            "& [data-slot=tabMenuCaret]": { fontSize: "8px", opacity: "0.7" },
            _focusVisible: { outline: "2px solid", outlineColor: "brand.solid", outlineOffset: "-2px" },
        },
        tabRename: {
            width: "120px",
            border: "none",
            outline: "none",
            borderBottomWidth: "2px",
            borderBottomColor: "fg",
            background: "transparent",
            fontFamily: "mono",
            fontSize: "10.5px",
            fontWeight: "600",
            letterSpacing: "0.12em",
            textTransform: "uppercase",
            color: "fg",
            padding: "0",
            // A phone zooms into type under 16 px.
            _coarse: { fontSize: "16px" },
        },
        // The views, folded with the key search into its popover — the strip's
        // last rung where the sheet has a key search (#1345): every view a
        // choice over the search box, as the Flowchart's orientation sits over
        // find state's; then `+ TAB` and the open view's close.
        searchViews: {
            display: "flex",
            flexDirection: "column",
            gap: "2",
            marginBottom: "3",
        },
        searchViewsActions: {
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "1",
        },
        // What holds the header — the Sheet's or a host's — and, on a grouped sheet, the sticky copies of a band and an
        // open line laid under it: they are placed against it.
        headerHost: { position: "relative" },
        // Under such a copy while the legend dims it (east-workspace#2172): paper, so the rows it lies over don't show through.
        stickyCopy: { "[data-color-lit] &": { background: "bg.surface" } },
        // the header band: 48 px `bg.panel`, `border.strong` below. The box of the grid's selection layer it lays over
        // itself, which draws on that rule (east-workspace#1915).
        header: {
            display: "grid",
            position: "relative",
            background: "bg.panel",
            borderBottomWidth: "1px",
            borderBottomColor: "border.strong",
        },
        // The gutter's corner — rail · number · actions like every row; the gutters stay put while the grid scrolls sideways,
        // over the header's selection layer (z 4) as a row's gutter stands over its own (east-workspace#1915).
        headerGutter: {
            // A phone's frame has no gutter (R5).
            "[data-sheet-card][data-phone] &": { display: "none" },
            // …but as the Row column, past a pinned column where there is one (SH2).
            "[data-sheet-card][data-phone][data-row-numbers] &": { ...PHONE_ROW_COLUMN, "& > :not([data-slot=headerNumber])": { display: "none" } },
            "[data-sheet-card][data-phone][data-row-numbers][data-pin] &": { gridColumn: "2", gridRow: "1" },
            display: "grid", gridTemplateColumns: "28px var(--sheet-number, 36px) 1fr", alignItems: "stretch",
            background: "bg.panel",
            borderRightWidth: "1px",
            borderRightColor: "border.strong",
            position: "sticky",
            left: "0",
            zIndex: "5",
            ...GUTTER_RULE,
            "& [data-slot=checkbox]": { cursor: "default", background: "bg.panel" },
        },
        headerNumber: {
            display: "flex", alignItems: "center", justifyContent: "flex-end", paddingRight: "10px",
            fontFamily: "mono", fontSize: "10px", fontWeight: "600", letterSpacing: "0.16em", color: "fg.subtle",
            "[data-sheet-card][data-phone][data-row-numbers] &": { paddingRight: "0", textTransform: "uppercase" },
        },
        headerCell: {
            height: "48px",
            paddingX: "12px",
            paddingY: "0",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            gap: "3px",
            overflow: "hidden",
            minWidth: "0",
            borderRightWidth: "1px",
            borderRightColor: "border.subtle",
            // A phone's (SH3): one 32px line, padded 0 8, each a snap point of the window; a number's to the right.
            "[data-sheet-card][data-phone] &": {
                // 32 with the header's rule below it (the designer's box).
                height: "31px", paddingX: "8px", gap: "0", scrollSnapAlign: "start",
                "&[data-kind=integer], &[data-kind=quantity]": { alignItems: "flex-end" },
                // The selected cell's column (SH3): its head tinted `--paper-3`, its label `--ink-2` (the label's own rule).
                "&[data-col-selected]": { background: "bg.subtle" },
            },
            // A phone's first column's head: 16 in from the frame's edge.
            "[data-sheet-card][data-phone] [data-slot=headerGutter] + &": { paddingLeft: "16px" },
            // A phone's pinned column's head (SH4): at the left, past the window's snap, behind a strong rule.
            "[data-sheet-card][data-phone][data-pin] [data-slot=headerGutter] + &": {
                position: "sticky", left: "0", zIndex: "2", background: "bg.panel", scrollSnapAlign: "none",
                paddingRight: "8px", borderRightColor: "border.strong",
                "&[data-col-selected]": { background: "bg.subtle" },
            },
            // Under the Row column, the pinned column's head keeps the first track.
            "[data-sheet-card][data-phone][data-row-numbers][data-pin] [data-slot=headerGutter] + &": { gridColumn: "1", gridRow: "1" },
        },
        headerLabel: {
            "[data-sheet-card][data-phone] [data-col-selected] &": { color: "fg.strong" },
            fontFamily: "mono",
            fontSize: "10px",
            lineHeight: "1.3",
            fontWeight: "600",
            letterSpacing: "0.16em",
            textTransform: "uppercase",
            color: "fg.subtle",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
        },
        headerSub: {
            "[data-sheet-card][data-phone] &": { display: "none" },
            fontFamily: "mono",
            fontSize: "10.5px",
            fontWeight: "500",
            lineHeight: "1.3",
            color: "fg.faint",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
        },
        // row states per the design: hover `bg.panel`, picked `brandTint`, dirty an 8 % warn wash.
        row: {
            display: "grid",
            position: "relative",
            // The row's layers (ring, editor, sticky gutter) stay inside it.
            isolation: "isolate",
            background: "bg.surface",
            borderBottomWidth: "1px",
            borderBottomColor: "border.subtle",
            // The pointer's hover — but the row a drag rests on says what the drop does instead (#1187).
            "&:is(:hover, [data-hover]):not([data-drop-active], [data-drop-invalid])": { background: "bg.panel" },
            "&[data-draft]": { background: "color-mix(in oklch, var(--chakra-colors-status-warn) 8%, var(--chakra-colors-bg-surface))" },
            "&[data-invalid]": { background: "color-mix(in oklch, var(--chakra-colors-status-neg) 8%, var(--chakra-colors-bg-surface))" },
            "&[data-picked]": { background: "brandTint" },
            // A row a gesture was refused on: it flashes, and holds what it held.
            ...refusedRow,
            // A row that is a conflict itself (both added it, or one side removed it) wears the warn ring inside its edge.
            "&[data-conflict]": { outline: "1px solid {colors.status.warn}", outlineOffset: "-1px" },
            // The row an author's card lands on (#1187); a row that refuses the drag.
            "&[data-drop-active][data-drop-at=row]": { background: "brandTint" },
            "&[data-drop-invalid]": { background: "color-mix(in oklch, var(--chakra-colors-status-neg) 8%, var(--chakra-colors-bg-surface))" },
            // The row a grip lifts — or a folded gutter's row-actions button (#1215): a 1 px brand inset ring, as the design system's dragged row.
            "&:has([data-slot=rowGrip][data-dragging], [data-slot=rowActions][data-dragging])": { boxShadow: "inset 0 0 0 1px var(--chakra-colors-brand-solid)" },
            // an open line's copy under the group's band while its sub rows scroll under it: the band copy's `border.strong` edge, where the sticking stops.
            "&[data-slot=stickyLine]": { borderBottomColor: "border.strong" },
            // A proposal's dashed top (B§5.2) is the rule of the row over it, a proposal's too: under what the grid's
            // selection draws on that rule (east-workspace#1915), as every rule is.
            "&[data-above-proposal]": { borderBottomStyle: "dashed", borderBottomColor: "border.strong" },
            ...REFUSED_ROW,
        },
        rowBlank: {},
        // the gutter: three columns, three jobs — the number column as wide as
        // the widest number the sheet shows (`--sheet-number`). It is sticky,
        // so it paints its row's own surface (rest · hover · picked · band ·
        // dirty), and its right edge is the gutter edge, `border.strong`.
        gutter: {
            "[data-sheet-card][data-phone] &": { display: "none" },
            // …but as the Row column, past a pinned column on a row where there is one; a band's title spans what is left (SH2).
            "[data-sheet-card][data-phone][data-row-numbers] &": { ...PHONE_ROW_COLUMN, "& > :not([data-slot=gutterNumber])": { display: "none" } },
            "[data-sheet-card][data-phone][data-row-numbers][data-pin] [data-row]:not([data-band-row]) > &": { gridColumn: "2", gridRow: "1" },
            display: "grid",
            gridTemplateColumns: "28px var(--sheet-number, 36px) 1fr",
            alignItems: "stretch",
            position: "sticky",
            left: "0",
            zIndex: "5",
            background: "bg.surface",
            borderRightWidth: "1px",
            borderRightColor: "border.strong",
            ...GUTTER_RULE,
            cursor: "pointer",
            userSelect: "none",
            "[data-row]:hover:not([data-drop-active], [data-drop-invalid]) > &": { background: "bg.panel" },
            "[data-band-row] > &": { background: "bg.panel" },
            "[data-band-row]:hover:not([data-drop-active], [data-drop-invalid]) > &": { background: "bg.muted" },
            "[data-row][data-draft] > &": { background: "color-mix(in oklch, var(--chakra-colors-status-warn) 8%, var(--chakra-colors-bg-surface))" },
            "[data-row][data-invalid] > &": { background: "color-mix(in oklch, var(--chakra-colors-status-neg) 8%, var(--chakra-colors-bg-surface))" },
            "[data-row][data-picked] > &": { background: "brandTint" },
            // The row an author's card lands on, and one that refuses the drag (#1187): the gutter is sticky, so it washes too.
            "[data-row][data-drop-active][data-drop-at=row] > &": { background: "brandTint" },
            "[data-row][data-drop-invalid] > &": { background: "color-mix(in oklch, var(--chakra-colors-status-neg) 8%, var(--chakra-colors-bg-surface))" },
            "[data-edit-refused] > &": REFUSED_STUCK,
        },
        // The rail: the connector runs behind the checkbox, centred in the 28 px column.
        rail: {
            position: "relative",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
        },
        connector: {
            position: "absolute",
            left: "calc(50% - 0.5px)",
            width: "1px",
            top: "50%",
            bottom: "50%",
            background: "fg.faint",
            zIndex: "1",
            pointerEvents: "none",
            "&[data-above]": { top: "0" },
            "&[data-below]": { bottom: "-1px" },
            "[data-row][data-picked] &": { background: "brand.solid" },
        },
        // The checkbox: 14 × 14, r-3, 1 px ink-5; its fill is the row's surface so it covers the connector.
        checkbox: {
            position: "relative",
            zIndex: "2",
            width: "14px",
            ...oneLineBox(14),
            boxSizing: "border-box",
            padding: "0",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "fg.faint",
            borderRadius: "{radii.xs}",
            background: "bg.surface",
            color: "fg.subtle",
            fontSize: "9px",
            cursor: "pointer",
            "[data-row]:hover:not([data-drop-active], [data-drop-invalid]) &": { borderColor: "fg.muted", background: "bg.panel" },
            "[data-band-row] &": { background: "bg.panel" },
            "[data-band-row]:hover:not([data-drop-active], [data-drop-invalid]) &": { background: "bg.muted" },
            "[data-row][data-picked] &": { background: "brandTint" },
            // On the row a card lands on, and one that refuses the drag, the fill is their wash (#1187).
            "[data-row][data-drop-active][data-drop-at=row] &": { background: "brandTint" },
            "[data-row][data-drop-invalid] &": { background: "color-mix(in oklch, var(--chakra-colors-status-neg) 8%, var(--chakra-colors-bg-surface))" },
            "&[data-mixed], [data-row]:hover &[data-mixed]": { borderColor: "fg.subtle" },
            "&[aria-pressed=true], [data-row]:hover &[aria-pressed=true]": { background: "brand.solid", borderColor: "brand.solid", color: "brand.contrast" },
            _focusVisible: { outline: "2px solid", outlineColor: "brand.solid", outlineOffset: "1px" },
        },
        gutterNumber: {
            // relative: a line's sub-row chevron sits at its left edge.
            position: "relative",
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            paddingRight: "10px",
            fontFamily: "mono",
            fontSize: "11px",
            ...CELL_LINES,
            fontWeight: "500",
            fontFeatureSettings: '"tnum" 1',
            color: "fg.subtle",
            "&[data-blank]": { color: "fg.faint" },
            "&[data-hit]": { color: "brand.solid", fontWeight: "600" },
            "[data-row][data-picked] &": { color: "fg", fontWeight: "600" },
            // A line's number beside its sub rows' chevron (16 px at the column's start) keeps clear of it.
            "&[data-chevron]": { paddingLeft: "18px" },
            // The Row column's (SH2, SH5): mono 13/500 in ink.
            "[data-sheet-card][data-phone][data-row-numbers] &": { paddingRight: "0", fontSize: "13px", color: "fg" },
        },
        // What the number column is measured by: the widest numbers, each laid
        // out at its natural width as a row draws it — never shown, never hit.
        numberMeasure: {
            position: "absolute",
            left: "0",
            top: "0",
            height: "0",
            overflow: "hidden",
            visibility: "hidden",
            pointerEvents: "none",
            display: "flex",
            alignItems: "flex-start",
            width: "max-content",
        },
        // Decisions: one style for all four — a 24 px ghost, Font Awesome 13 px, ink-4; colour only on hover as an 8 % wash.
        gutterButton: {
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "24px",
            height: "24px",
            flex: "none",
            padding: "0",
            border: "none",
            borderRadius: "{radii.sm}",
            color: "fg.subtle",
            background: "transparent",
            cursor: "pointer",
            fontSize: "13px",
            "&[data-kind=accept]:hover": { color: "status.pos", background: "color-mix(in oklch, var(--chakra-colors-status-pos) 8%, transparent)" },
            "&[data-kind=reject]:hover, &[data-kind=discard]:hover": { color: "status.neg", background: "color-mix(in oklch, var(--chakra-colors-status-neg) 8%, transparent)" },
            "&[data-kind=apply]:hover": { color: "brand.solid", background: "brandTint" },
            // the header's fold-all: a disclosure, not a decision — the chevrons' ink-3, ink on hover, no hue. Its double chevron — Font Awesome's angles-right in the chevrons' 10 px square (#1263) — turns like theirs: right while every group is folded, down otherwise.
            "&[data-kind=fold]": {
                color: "fg.muted",
                fontSize: "10px",
                "--fa-width": "1em",
                "& svg": { transition: "transform 180ms cubic-bezier(0.2, 0, 0, 1)", "@media (prefers-reduced-motion: reduce)": { transition: "none" } },
                "&[aria-expanded=true] svg": { transform: "rotate(90deg)" },
            },
            "&[data-kind=fold]:hover": { color: "fg", background: "bg.muted" },
            _focusVisible: { outline: "2px solid", outlineColor: "brand.solid", outlineOffset: "-1px" },
        },
        gutterBar: {
            position: "absolute",
            left: "0",
            top: "0",
            bottom: "0",
            width: "3px",
            background: "brand.solid",
            pointerEvents: "none",
            zIndex: "4",
        },
        // A row's grip (#1187): the faintest ink, shown on the row's hover —
        // always where nothing hovers — and the drag's touch handle at once,
        // no hold (`data-drag-grip`), with a 32 px halo on a coarse pointer.
        // On the copilot's anchor row its fill and discard take the column.
        rowGrip: {
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flex: "none",
            width: "14px",
            height: "24px",
            color: "fg.faint",
            fontSize: "10px",
            cursor: "grab",
            touchAction: "none",
            opacity: "0",
            ...coarseHitArea({ position: true, size: 32 }),
            _hover: { color: "fg.muted" },
            "&[data-dragging], &:focus-visible, [data-row]:hover:not([data-drop-active], [data-drop-invalid]) &": { opacity: "1" },
            _hoverNone: { opacity: "1" },
            "[data-row][data-anchor] &": { display: "none" },
        },
        // A folded gutter's one control (#1215): the row's actions in a 44 px
        // ghost — its menu on a tap, its grip on a drag (`data-drag-grip="tap"`
        // waits for travel), so it takes no scroll gesture. Brand while its
        // menu is open, and on the copilot's anchor, whose fill waits in it.
        rowActions: {
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flex: "none",
            width: "44px",
            height: "44px",
            padding: "0",
            borderRadius: "{radii.sm}",
            color: "fg.subtle",
            background: "transparent",
            fontSize: "14px",
            cursor: "pointer",
            touchAction: "none",
            userSelect: "none",
            _hover: { color: "fg", background: "bg.muted" },
            "[data-row][data-anchor] &": { color: "brand.solid" },
            "&[data-state=open]": { color: "brand.solid", background: "brandTint" },
            "&[data-dragging]": { cursor: "grabbing" },
        },
        // What a grip carries (#1187): the row's name, as the library's card ghost draws a card.
        dragGhost: {
            width: "max-content",
            fontSize: "{fontSizes.body}",
            fontWeight: "600",
            color: "fg",
            background: "bg.surface",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "brand.solid",
            borderRadius: "{radii.md}",
            paddingX: "{spacing.3}",
            paddingY: "{spacing.1}",
            whiteSpace: "nowrap",
        },
        cell: {
            position: "relative",
            // The virtual row height includes its bottom rule. Adding that
            // pixel twice overlaps the next row and hides the selection edge.
            minHeight: "calc({sizes.density.row.md} - 1px)",
            paddingX: "10px",
            paddingY: "6px",
            ...CELL_LINES,
            display: "flex",
            alignItems: "center",
            overflow: "visible",
            cursor: "default",
            borderRightWidth: "1px",
            borderRightColor: "border.subtle",
            minWidth: "0",
            // A phone's (SH5): padded 0 8, as tall as its row (44 coarse, 32 fine), whatever the density — an odd room over its
            // rule, its line the phone's of `CELL_LINES`, which this key would otherwise replace whole.
            "[data-sheet-card][data-phone] &": { ...CELL_LINES["[data-sheet-card][data-phone] &"], paddingX: "8px", paddingY: "0", minHeight: "0" },
            // A phone's first column: 16 in from the frame's edge.
            "[data-sheet-card][data-phone] [data-slot=gutter] + &": { paddingLeft: "16px" },
            // A phone's pinned column (SH4): at the left on its row's own surface — whatever wash the row wears — above a
            // ring a cell scrolled under it draws (z 4), padded 0 8 0 16, behind a strong rule.
            "[data-sheet-card][data-phone][data-pin] [data-slot=gutter] + &": {
                position: "sticky", left: "0", zIndex: "5",
                paddingRight: "8px", borderRightColor: "border.strong",
                // …and on its row's colour where that fills it (east-workspace#2172): at no more weight than without one, so
                // the wash of a field still missing stands over it.
                "&:where(:not([data-item-color]))": { backgroundColor: "inherit" },
            },
            // Under the Row column, the pinned column keeps the first track (SH2).
            "[data-sheet-card][data-phone][data-row-numbers][data-pin] [data-slot=gutter] + &": { gridColumn: "1", gridRow: "1" },
            // A cell's hover, but not on the row a drag rests on: the row's wash shows through (#1187). One its row's colour
            // fills keeps it (east-workspace#2172).
            "&:is(:hover, [data-hover]):not([data-drop-active] > *, [data-drop-invalid] > *, [data-item-color])": { background: "bg.panel" },
            // A conflict not yet chosen: the warn ring inside the cell, as the optimiser's highlight draws its own; selected,
            // just inside the selection's 2px of brand.
            ...conflictRingInset,
            "&[data-conflict][data-selected]": { boxShadow: CONFLICT_RING_INSIDE_FOCUS },
            "&[data-invalid]": { background: "color-mix(in srgb, var(--chakra-colors-status-neg) 17%, var(--chakra-colors-bg-surface))", "& [data-slot=cellText]": { color: "fg.danger" } },
            // Keep an open cell editor isolated below the sticky gutter and phone pinned column (z 5) while still above sibling cells (z 1).
            "&:has(> [data-slot=editor])": { isolation: "isolate", zIndex: "4" },
            // An edit refused on it, while the reason beside it stands (east-workspace#2079).
            ...refusedEdit,
        },
        // A loaded row's source's tag, at the end of its first cell (east-workspace#2079); on a band, after the title: as
        // wide as the tag, clear of the title's ring, and the title the one to shorten.
        tagRoom: {
            ...TAG_ROOM_SLOTS.tagRoom,
            "[data-slot=groupSummary] > &": {
                flexShrink: "0", maxWidth: "max-content", marginBlock: "0", marginInlineStart: "-8px", paddingInlineStart: "0",
                "[data-sheet-card][data-phone] &": { marginInlineStart: "-4px" },
            },
        },
        // A row's swatch (east-workspace#2172), before its number or a cell's words; before a number at its cell's end it goes there with it.
        colorSwatch: {
            position: "relative", zIndex: "1", marginInlineEnd: "8px",
            "&:has(+ [data-num], + [data-slot=calculatedCell] > [data-numeric])": { marginInlineStart: "auto" },
        },
        cellIssue: {
            position: "absolute",
            width: "1px",
            height: "1px",
            padding: "0",
            margin: "-1px",
            overflow: "hidden",
            clipPath: "inset(50%)",
            whiteSpace: "nowrap",
            borderWidth: "0",
        },
        cellText: {
            fontSize: "13px",
            color: "fg",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            position: "relative",
            zIndex: "1",
            ...GIVES_TO_TAG,
        },
        cellMono: {
            fontFamily: "mono",
            fontSize: "12px",
            color: "fg.muted",
            whiteSpace: "nowrap",
            position: "relative",
            zIndex: "1",
        },
        cellWord: {
            fontFamily: "mono",
            fontSize: "10px",
            fontWeight: "600",
            letterSpacing: "0.08em",
            color: "fg.muted",
            textTransform: "uppercase",
            whiteSpace: "nowrap",
            position: "relative",
            zIndex: "1",
        },
        cellNum: {
            // A phone's (SH5): mono 13/500 in ink.
            "[data-sheet-card][data-phone] &": { fontSize: "13px", fontWeight: "500", color: "fg" },
            marginLeft: "auto",
            "[data-item-swatch] + &": { marginLeft: "0" },
            fontFamily: "mono",
            fontSize: "12px",
            color: "fg.muted",
            whiteSpace: "nowrap",
            position: "relative",
            zIndex: "1",
        },
        cellUnit: {
            fontFamily: "mono",
            fontSize: "9.5px",
            color: "fg.subtle",
            marginLeft: "4px",
            position: "relative",
            zIndex: "1",
        },
        // a date's resolution tag (`wk` · `day` · `range` · `time`), hugging the cell's right edge so the tags read as a column.
        cellRes: {
            marginLeft: "auto",
            paddingLeft: "6px",
            flex: "none",
            fontFamily: "mono",
            fontSize: "9px",
            fontWeight: "600",
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            color: "fg.faint",
            whiteSpace: "nowrap",
            position: "relative",
            zIndex: "1",
            // a date's actual tag: how the actual stands against the wanted date. A delta is a measure (`+3h`, `−1d`), so it keeps its case.
            "&[data-actual=late], &[data-actual=early]": { textTransform: "none", letterSpacing: "0.02em" },
            "&[data-actual=late]": { color: "status.warn" },
            "&[data-actual=early]": { color: "status.info" },
        },
        cellGhost: {
            fontSize: "12.5px",
            color: "fg.subtle",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            position: "relative",
            zIndex: "1",
            "&[data-mono]": { fontFamily: "mono", fontSize: "12px" },
            "&[data-num]": { fontFamily: "mono", fontSize: "12px", marginLeft: "auto" },
            "[data-item-swatch] + &": { "&[data-num]": { marginLeft: "0" } },
            ...GIVES_TO_TAG,
        },
        cellDot: {
            width: "6px",
            height: "6px",
            borderRadius: "{radii.full}",
            marginRight: "6px",
            flex: "none",
            position: "relative",
            zIndex: "1",
            background: "fg.subtle",
            "&[data-tone=success]": { background: "status.pos" },
            "&[data-tone=danger]": { background: "status.neg" },
            "&[data-tone=warning]": { background: "status.warn" },
            "&[data-tone=info]": { background: "status.info" },
        },
        ring: {
            position: "absolute",
            // Stay inside every cell edge: adjacent isolated rows and the
            // sticky header/gutter must never cover part of the 2 px ring.
            inset: "0",
            boxShadow: "inset 0 0 0 2px var(--chakra-colors-brand-solid)",
            pointerEvents: "none",
            zIndex: "4",
            // A refused cell's edge stands where its ring does (east-workspace#2079).
            "[data-edit-refused] > &": { display: "none" },
        },
        rangeWash: {
            position: "absolute",
            inset: "0",
            background: "brandTint",
            opacity: "0.55",
            pointerEvents: "none",
            "[data-edit-refused] > &": { display: "none" },
        },
        // a proposal's hatch in ink, not brand (brand is selection and insertion only).
        hatch: {
            position: "absolute",
            inset: "0",
            pointerEvents: "none",
            backgroundImage: "repeating-linear-gradient(135deg, transparent 0 5px, color-mix(in oklch, var(--chakra-colors-fg-subtle) 28%, transparent) 5px 6px)",
        },
        nextTarget: {
            position: "absolute",
            left: "9px",
            right: "9px",
            bottom: "3px",
            borderBottomWidth: "1.5px",
            borderBottomStyle: "dotted",
            borderBottomColor: "brand.solid",
            pointerEvents: "none",
            zIndex: "2",
        },
        takeButton: {
            position: "absolute",
            right: "4px",
            top: "50%",
            transform: "translateY(-50%)",
            zIndex: "5",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "18px",
            height: "18px",
            borderWidth: "1px",
            borderColor: "brand.solid",
            borderRadius: "{radii.sm}",
            background: "bg.surface",
            color: "brand.solid",
            cursor: "pointer",
            fontSize: "9px",
            _coarse: { width: "26px", height: "26px", fontSize: "12px" },
            _hover: { background: "brand.solid", color: "brand.contrast" },
        },
        editor: {
            position: "absolute",
            left: "-1px",
            right: "-1px",
            top: "-1px",
            minHeight: "calc(100% + 2px)",
            // The first row's has no rule over it to lie on: from the cell's top, and a pixel under what it holds for the
            // rule under the row, so its words stand in the cell's own height, where the cell's stood (#1638) — as under
            // every other row, whose editor lies a pixel past the cell at both ends. Without it they stood half a pixel lower.
            "[data-first] &": { top: "0", minHeight: "calc(100% + 1px)", paddingBottom: "1px" },
            "[data-slot=gutter] + [data-slot=cell] > &": { left: "0" },
            zIndex: "10",
            background: "bg.surface",
            boxShadow: "inset 0 0 0 2px var(--chakra-colors-brand-solid)",
            display: "flex",
            alignItems: "center",
            gap: "4px",
            paddingX: "10px",
            "&[data-kind=date], &[data-kind=quantity], &[data-kind=integer]": { paddingX: "4px" },
            "&[data-variant-editor][data-sub-kind=date], &[data-variant-editor][data-sub-kind=quantity], &[data-variant-editor][data-sub-kind=integer]": { paddingInlineEnd: "4px" },
            // A date editor with a time box grows past its cell rather than clipping it (it sits above the row at z 10).
            "&[data-kind=date]:has([data-slot=editorDate][data-level=time])": { right: "auto", minWidth: "calc(100% + 2px)", width: "max-content", paddingRight: "8px" },
            overflow: "hidden",
        },
        editorField: {
            position: "relative",
            flex: "1",
            minWidth: "36px",
            height: "100%",
            display: "flex",
            alignItems: "center",
            // A half's buffer (#1741): a line of its input's face, and never narrower than what it holds — the characters
            // typed and ghosted (`--editor-typed`, the renderer's geometry) and the caret's room — so a half crowded with
            // chips scrolls rather than hide the words under the caret.
            "[data-half] > &": {
                flex: "1 1 0%",
                height: "22px",
                fontFamily: "mono",
                fontSize: "12.5px",
                _coarse: { fontSize: "16px" },
                minWidth: "calc(var(--editor-typed, 0) * 1ch + 24px)",
            },
        },
        editorMirror: {
            position: "absolute",
            inset: "0",
            display: "flex",
            alignItems: "center",
            pointerEvents: "none",
            whiteSpace: "pre",
            overflow: "hidden",
            fontFamily: "mono",
            fontSize: "12.5px",
            _coarse: { fontSize: "16px" },
        },
        editorGhost: {
            color: "fg.subtle",
        },
        // The text a cell edits — a text's, a choice's, a reference's, a set's and a band title's: the ring is its chrome,
        // so it casts neither the page's focus ring nor Chakra's.
        editorInput: {
            ...fieldInRingedControl,
            width: "100%",
            border: "none",
            outline: "none",
            background: "transparent",
            fontFamily: "mono",
            fontSize: "12.5px",
            color: "fg",
            padding: "0",
            minWidth: "0",
            // A phone zooms into type under 16 px; the mirror follows, so the ghost keeps its place.
            _coarse: { fontSize: "16px" },
        },
        // The common number field inside the ring: no border, no focus ring
        // of its own, the stepper column kept on its right edge.
        editorNumber: {
            flex: "1",
            minWidth: "0",
            alignSelf: "center",
            borderWidth: "0",
            borderRadius: "0",
            boxShadow: "none",
            background: "transparent",
            _focusWithin: { boxShadow: "none", borderColor: "transparent" },
            _hover: { borderColor: "transparent" },
        },
        editorNumberInput: {
            fontFamily: "mono",
            fontWeight: "400",
            color: "fg",
            paddingInline: "0",
        },
        editorStepper: {
            marginLeft: "6px",
        },
        // The common date field inside the ring: the segments in the sheet's mono. The ring is its chrome: a segment draws
        // no box and no focus ring of its own, and the one being typed into is tinted.
        editorDate: {
            flex: "1",
            minWidth: "0",
            display: "flex",
            alignItems: "center",
            gap: "6px",
            fontFamily: "mono",
            color: "fg",
            "& [role=spinbutton]": { ...fieldInRingedControl, borderColor: "transparent" },
            "& [role=spinbutton]:focus:not([data-readonly])": { background: "brandTint", color: "fg", borderColor: "transparent" },
            // Its segments on the cell's line, of the editor's room's parity, as a cell's words are (#1638): the field's
            // own even 16px stood them half a pixel off in a row's odd room (#1646's review, found by its editor's check).
            "& :has(> [role=spinbutton])": { lineHeight: "inherit" },
        },
        // the common combobox inside the ring: the root and the
        // control are chromeless (the ring is the chrome), the list is the
        // combobox recipe's own popup in the sheet's mono.
        editorCombobox: {
            flex: "1",
            minWidth: "0",
            width: "auto",
            height: "100%",
            display: "flex",
            alignItems: "center",
        },
        editorMenu: {
            zIndex: "1400",
            fontFamily: "mono",
            "& [data-part=content]": { minWidth: "220px", paddingY: "4px" },
        },
        editorOption: {
            gap: "8px",
            paddingX: "10px",
            paddingY: "5px",
            fontFamily: "mono",
            fontSize: "11px",
            letterSpacing: "0.04em",
            color: "fg",
            "& [data-part=item-text]": { fontWeight: "600" },
        },
        editorOptionMeta: {
            marginLeft: "auto",
            paddingLeft: "12px",
            fontFamily: "mono",
            fontSize: "9.5px",
            color: "fg.subtle",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            maxWidth: "260px",
        },
        // What a register's field says after the buffer: the replacement it would resolve to, then `k/n` over its
        // candidates, 8 apart and 8 clear of the buffer, never giving way to it.
        editorMeta: {
            display: "flex",
            alignItems: "center",
            gap: "8px",
            paddingLeft: "8px",
            flex: "none",
        },
        editorResolve: {
            display: "inline-flex",
            alignItems: "center",
            gap: "5px",
            fontFamily: "mono",
            fontSize: "11px",
            color: "fg.subtle",
            whiteSpace: "nowrap",
        },
        editorBadge: {
            fontFamily: "mono",
            fontSize: "9px",
            letterSpacing: "0.05em",
            color: "fg.subtle",
            whiteSpace: "nowrap",
        },
        editorError: {
            position: "absolute",
            inset: "-1px",
            boxShadow: "inset 0 0 0 2px var(--chakra-colors-status-neg)",
            pointerEvents: "none",
            zIndex: "11",
            "[data-first] &": { top: "0" },
            "[data-slot=gutter] + [data-slot=cell] > &": { left: "0" },
        },
        linkGrid: {
            flex: "1",
            minWidth: "0",
            display: "grid",
            gridTemplateColumns: "minmax(0,1fr) 16px minmax(0,1fr)",
            alignItems: "stretch",
            position: "relative",
            zIndex: "1",
        },
        // A half on one line (#1741): never a second line past its row. At rest its chips fit their line (`chipLine`); in the
        // open editor they scroll sideways under what is typed, which stays in view — the active half underlined 1.5px in
        // brand, 4px over its foot, by its background, which stays where it is as the half scrolls under it. A link's halves
        // are tracks of its grid; a set's one half is its cell's own flex item, and fills the cell's room whatever it
        // holds, so the width its line is fitted to — and fitted again by, as it changes — is the cell's, never its chips'.
        half: {
            flex: "1 1 0%",
            minWidth: "0",
            display: "flex",
            flexWrap: "nowrap",
            gap: "4px",
            alignItems: "flex-start",
            alignContent: "flex-start",
            minHeight: "20px",
            "&[data-half=from]": { paddingRight: "3px", justifyContent: "flex-end" },
            "&[data-half=to]": { paddingLeft: "3px" },
            "[data-slot=editor] &": {
                position: "relative",
                minHeight: "34px",
                alignItems: "center",
                justifyContent: "flex-start",
                paddingY: "7px",
                overflowX: "auto", scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" },
                // A chip keeps its width, and on a touch screen lets its × out over and under it (`chipRemove`): its words
                // shorten in their own box, never by the chip's clip.
                "& > [data-slot=chip]": { flexShrink: "0", _coarse: { overflow: "visible" } },
                "&[data-half=from]": { paddingLeft: "0", paddingRight: "3px", justifyContent: "flex-start" },
                "&[data-half=to]": { paddingLeft: "3px", paddingRight: "0" },
                "&[data-active]": {
                    backgroundImage: "linear-gradient({colors.brand.solid}, {colors.brand.solid})",
                    backgroundRepeat: "no-repeat",
                    backgroundSize: "calc(100% - 3px) 1.5px",
                    backgroundPosition: "left bottom 4px",
                },
                "&[data-active][data-half=to]": { backgroundPosition: "right bottom 4px" },
            },
        },
        // A half's label, where it holds no chip: as tall as a chip, its words on its cell's own line (#1638), centred
        // in it. A half stands its 20px at the middle of the cell's room, half a pixel down where that room is an odd
        // number of pixels tall — and there the cell's line is odd too, so the label's words, centred in its 20px, start
        // where a cell's words do: a whole number of pixels under the row's edge. On a line of its own 20px they stood
        // at the half pixel, with no edge of their own to stand in.
        halfLabel: {
            display: "inline-flex",
            alignItems: "center",
            height: "20px",
            lineHeight: "inherit",
            fontFamily: "mono",
            fontSize: "8.5px",
            fontWeight: "600",
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            color: "fg.subtle",
        },
        // a chip never leaves its half: it caps at the half's
        // width and clips, and its meta line (the register's description,
        // shown when the half holds one chip) gives way first — ellipsised
        // before the key is touched. A long meta used to run under the
        // neighbouring cell.
        chip: {
            display: "inline-flex",
            alignItems: "center",
            lineHeight: "14px",
            gap: "4px",
            fontFamily: "mono",
            fontSize: "10.5px",
            color: "fg.muted",
            background: "bg.muted",
            borderWidth: "1px",
            borderColor: "border.subtle",
            borderRadius: "{radii.sm}",
            paddingX: "4px",
            paddingY: "1px",
            whiteSpace: "nowrap",
            maxWidth: "100%",
            minWidth: "0",
            overflow: "hidden",
        },
        chipDashed: {
            display: "inline-flex",
            alignItems: "center",
            lineHeight: "14px",
            gap: "4px",
            fontFamily: "mono",
            fontSize: "10.5px",
            color: "fg.subtle",
            background: "transparent",
            borderWidth: "1px",
            borderStyle: "dashed",
            borderColor: "fg.subtle",
            borderRadius: "{radii.sm}",
            paddingX: "4px",
            paddingY: "1px",
            whiteSpace: "nowrap",
            opacity: "0.85",
            maxWidth: "100%",
            minWidth: "0",
            overflow: "hidden",
        },
        chipPicked: {
            display: "inline-flex",
            alignItems: "center",
            lineHeight: "14px",
            gap: "4px",
            fontFamily: "mono",
            fontSize: "10.5px",
            fontWeight: "600",
            color: "brand.contrast",
            background: "brand.solid",
            borderWidth: "1px",
            borderColor: "brand.solid",
            borderRadius: "{radii.sm}",
            paddingX: "4px",
            paddingY: "1px",
            whiteSpace: "nowrap",
            maxWidth: "100%",
            minWidth: "0",
            overflow: "hidden",
        },
        // A chip's meta gives way before its words do: it takes nearly all a narrow chip's shrink.
        chipMeta: {
            color: "fg.subtle",
            fontSize: "9px",
            letterSpacing: "0.03em",
            flex: "0 1000 auto",
            minWidth: "0",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
        },
        // A cell's members on one line (#1741): the chips that fit whole, then `+n` for the rest — never a second line past
        // the row, nor a chip cut mid-word. A chip of a line keeps its natural width, so the fit measures what it needs,
        // not the line's width a cap would hand it; the first chip, too wide on its own, is the one capped at the line,
        // and shortens with "…" (`data-alone`). A from-half's chips run to its end. Details' line wraps instead
        // (`data-wrap`): every member on as many lines as they take, 4px apart, each chip capped at the line.
        chipLine: {
            flex: "1 1 0%",
            minWidth: "0",
            display: "flex",
            alignItems: "center",
            gap: "4px",
            overflow: "hidden",
            "& > [data-slot=chip], & > [data-slot=chipMore]": { flexShrink: "0" },
            "& > [data-slot=chip]": { maxWidth: "none" },
            "&[data-alone] > [data-slot=chip]:first-of-type": { flexShrink: "1", minWidth: "0", maxWidth: "100%" },
            "&[data-end]": { justifyContent: "flex-end" },
            "&[data-wrap]": { flexWrap: "wrap", "& > [data-slot=chip]": { flexShrink: "1", minWidth: "0", maxWidth: "100%" } },
        },
        // The count of the members past a line's room: a chip's box, in the subtler ink on no fill.
        chipMore: {
            display: "inline-flex",
            alignItems: "center",
            lineHeight: "14px",
            fontFamily: "mono",
            fontSize: "10.5px",
            color: "fg.subtle",
            background: "transparent",
            borderWidth: "1px",
            borderColor: "border.subtle",
            borderRadius: "{radii.sm}",
            paddingX: "4px",
            paddingY: "1px",
            whiteSpace: "nowrap",
        },
        // A chip's × in the open editor (east-workspace#1741): its member out of the cell, whole. Font Awesome's xmark in
        // the chip's subtler ink, the danger ink on hover — and a picked chip's contrast. On a touch screen it is a
        // target of its own, never a halo: a halo centred on it lay over the chip's words, which a touch near their end
        // then removed. The design system's touch chip's 34px square at the chip's very end — over its padding and its
        // edge, and the half's whole height over and under the chip, which keeps its own — begins where the words' gap ends.
        chipRemove: {
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flex: "none",
            width: "10px",
            height: "10px",
            padding: "0",
            border: "none",
            background: "transparent",
            color: "fg.subtle",
            fontSize: "8px",
            cursor: "pointer",
            _coarse: { width: "34px", height: "34px", marginBlock: "-10px", marginInlineEnd: "-5px" },
            _hover: { color: "fg.danger" },
            "[data-slot=chip][data-picked] &": { color: "brand.contrast" },
            _focusVisible: { outline: "2px solid", outlineColor: "brand.solid", outlineOffset: "1px" },
        },
        // A chip's words: shortened with "…" where its chip is narrower than they are.
        chipText: {
            minWidth: "0",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
        },
        lockTag: {
            display: "inline-flex",
            alignItems: "center",
            ...oneLineBox(20, 0),
            fontFamily: "mono",
            fontSize: "8.5px",
            fontWeight: "600",
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            color: "fg.subtle",
            background: "bg.muted",
            borderRadius: "{radii.sm}",
            paddingX: "6px",
            whiteSpace: "nowrap",
        },
        lockWarn: {
            display: "inline-flex",
            alignItems: "center",
            ...oneLineBox(20, 0),
            fontFamily: "mono",
            fontSize: "8.5px",
            fontWeight: "600",
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            color: "status.warn",
            background: "bg.warning.subtle",
            borderRadius: "{radii.sm}",
            paddingX: "6px",
            whiteSpace: "nowrap",
        },
        arrow: {
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            height: "20px",
            color: "fg.subtle",
            fontSize: "10px",
        },
        // The whole-sheet message's Retry (#853): brand, a button.
        retry: {
            display: "inline-flex",
            alignItems: "center",
            paddingX: "4px",
            border: "none",
            background: "transparent",
            borderRadius: "{radii.sm}",
            fontFamily: "mono",
            fontSize: "inherit",
            letterSpacing: "0.06em",
            color: "brand.solid",
            fontWeight: "600",
            cursor: "pointer",
            _hover: { background: "brandTint" },
            _focusVisible: { outline: "2px solid", outlineColor: "brand.solid", outlineOffset: "1px" },
            _coarse: { paddingX: "8px", paddingY: "4px" },
        },
        // A row that could not be drawn (#853): one row, where it would be, the reason in the danger ink on the invalid row's wash.
        rowError: {
            display: "flex",
            alignItems: "center",
            // Past the fine gutter — rail 28 · number · actions 64 — and 10 px: 138 beside the least number column.
            paddingLeft: "calc(var(--sheet-number, 36px) + 102px)",
            fontFamily: "mono",
            fontSize: "10px",
            letterSpacing: "0.06em",
            color: "fg.danger",
            background: "color-mix(in oklch, var(--chakra-colors-status-neg) 8%, var(--chakra-colors-bg-surface))",
            borderBottomWidth: "1px",
            borderBottomColor: "border.subtle",
        },
        // ── A run of rows not drawn yet (#1398, CL2): the shared `UnloadedRun`, its rows the sheet's own ──
        // The run's box, the virtual row it is. The grid's selection layer over it ends at its last row's rule, which
        // that row holds, as a row's layer ends at its own (east-workspace#1915).
        run: {
            position: "relative",
            "& > [data-slot=gridSelection]": { bottom: "1px" },
        },
        // A run's row: a row's surface and its 1 px rule — the pitch includes it, as a row's does — and a grouped run's
        // band on the band's panel.
        runRow: {
            background: "bg.surface",
            borderBottomWidth: "1px",
            borderBottomStyle: "solid",
            borderBottomColor: "border.subtle",
            "&[data-run-band]": { background: "bg.panel" },
            // A failed read's line, or an empty region's, on the line a cell's words take: its room is a row's (#1638).
            "& :is([data-loading-failed-message], [data-loading-empty-message])": CELL_LINES,
        },
        // Its gutter, as a row's: rail · number · actions, sticky while the columns scroll sideways, the gutter edge;
        // the number in the number column, right-aligned.
        runGutter: {
            "[data-sheet-card][data-phone] &": { display: "none" },
            // …but under the Row column (SH2).
            "[data-sheet-card][data-phone][data-row-numbers] &": { ...PHONE_ROW_COLUMN, "& > [data-shape]": { marginRight: "0" } },
            display: "grid",
            gridTemplateColumns: "28px var(--sheet-number, 36px) 1fr",
            alignItems: "center",
            gap: "0",
            position: "sticky",
            left: "0",
            zIndex: "5",
            background: "bg.surface",
            borderRightWidth: "1px",
            borderRightStyle: "solid",
            borderRightColor: "border.strong",
            ...GUTTER_RULE,
            "& > [data-shape]": { gridColumn: "2", justifySelf: "end", marginRight: "10px" },
            // A row number set as the gutter sets it.
            "& > [data-shape=rowNumber]": { fontSize: "11px" },
        },
        // A column's cell: the cells' padding and their right rule. A failed run's line stays beside the gutter as the
        // columns scroll sideways: its cell lets it out, and it sticks there.
        runCell: {
            paddingX: "10px",
            borderRightWidth: "1px",
            borderRightStyle: "solid",
            borderRightColor: "border.subtle",
            "&[data-run-failed]": { overflow: "visible", borderRightWidth: "0" },
            "&[data-run-failed] > [data-loading-failed]": { position: "sticky", left: "calc(var(--sheet-gutter, 128px) + 10px)" },
        },
        // A run's cell under an action column: last in its row on a phone's frame, as the column's track is (#1479).
        runActionCell: {
            paddingX: "10px",
            borderRightWidth: "1px",
            borderRightStyle: "solid",
            borderRightColor: "border.subtle",
        },
        // A grouped run's band: its chevron past the gutter, where a group band's sits.
        runBand: {
            paddingLeft: "calc(var(--sheet-gutter, 128px) + 12px)",
        },
        // The actions column: the row's decisions, 24 px each, 4 px apart.
        gutterAction: {
            display: "flex", alignItems: "center", gap: "4px", paddingX: "4px", minWidth: "0",
        },
        groupSummary: {
            display: "flex", alignItems: "center", gap: "10px", paddingX: "12px", minWidth: "0", whiteSpace: "nowrap", overflow: "hidden",
            // A phone's band (SH6): its content across the view whatever the scroll, the chevron at its start, 12 clear of its end.
            "[data-sheet-card][data-phone] &": { position: "sticky", left: "0", width: "var(--sheet-view)", gap: "8px", paddingLeft: "0", paddingRight: "12px" },
        },
        // One summary spans the row columns; membership is the connector in the gutter.
        // A group's band (#740): one grid row on the line columns' template — `bg.panel`, `bg.muted` on hover.
        groupRow: {
            display: "grid",
            position: "relative",
            isolation: "isolate",
            background: "bg.panel",
            borderBottomWidth: "1px",
            borderBottomColor: "border.subtle",
            "&:is(:hover, [data-hover]):not([data-drop-active], [data-drop-invalid])": { background: "bg.muted" },
            "&[data-picked]": { background: "brandTint" },
            "&[data-draft]": { background: "color-mix(in oklch, var(--chakra-colors-status-warn) 8%, var(--chakra-colors-bg-panel))" },
            "&[data-invalid]": { background: "color-mix(in oklch, var(--chakra-colors-status-neg) 8%, var(--chakra-colors-bg-panel))" },
            // A band whose group a gesture was refused on: it flashes, as a row does.
            ...refusedRow,
            "&[data-folded]": { borderBottomColor: "border.strong" },
            // The copy under the header while the group's lines scroll (G1).
            "&[data-slot=stickyBand]": { borderBottomColor: "border.strong" },
            // The band an author's group card lands on; a band that refuses the drag; the band a grip lifts (#1187).
            "&[data-drop-active][data-drop-at=row]": { background: "brandTint" },
            "&[data-drop-invalid]": { background: "color-mix(in oklch, var(--chakra-colors-status-neg) 8%, var(--chakra-colors-bg-panel))" },
            "&:has([data-slot=rowGrip][data-dragging], [data-slot=rowActions][data-dragging])": { boxShadow: "inset 0 0 0 1px var(--chakra-colors-brand-solid)" },
            ...REFUSED_ROW,
        },
        groupChevron: {
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "24px",
            height: "24px",
            flex: "none",
            padding: "0",
            border: "none",
            background: "transparent",
            borderRadius: "{radii.sm}",
            // the chevron: Font Awesome's chevron-right in a 10 px square (#1263), ink-3; it turns down as the group opens.
            color: "fg.muted",
            fontSize: "10px",
            "--fa-width": "1em",
            cursor: "pointer",
            _hover: { color: "fg" },
            "& svg": { transition: "transform 180ms cubic-bezier(0.2, 0, 0, 1)", "@media (prefers-reduced-motion: reduce)": { transition: "none" } },
            "&[aria-expanded=true] svg": { transform: "rotate(90deg)" },
            // A phone's (SH6): a touch target the band's height, its chevron a touch icon alone (#1547).
            "[data-sheet-card][data-phone] &": { width: "44px", height: "43px", fontSize: "16px", borderRadius: "0", marginRight: "-8px" },
        },
        groupCount: {
            fontFamily: "mono",
            fontSize: "11px",
            fontWeight: "500",
            fontFeatureSettings: '"tnum" 1',
            color: "fg.subtle",
            whiteSpace: "nowrap",
            marginLeft: "6px",
            "&[data-quiet]": { opacity: "0.6" },
            "[data-sheet-card][data-phone] &": { display: "none" },
        },
        // A band's title and its cells are inset as a line's cells are (10 px), so the ring clears their text and the
        // title's editor opens over it where it stands (the hand retest of #1475).
        groupTitle: {
            // A phone's: its words where they stand, the ring 6 clear of them.
            "[data-sheet-card][data-phone] &": { paddingX: "6px", marginInlineStart: "-6px", flex: "0 1 auto" },
            position: "relative", display: "flex", alignItems: "center", minWidth: "0", paddingX: "10px",
            minHeight: "28px", cursor: "text", overflow: "visible",
            '&:has([data-slot=editorInput])': { width: "240px", flex: "0 0 240px" },
            ...refusedEdit,
        },
        // The title: body 13/600 in ink, as the band's spec has it.
        groupTitleText: {
            fontFamily: "body",
            fontSize: "13px",
            fontWeight: "600",
            color: "fg",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            position: "relative",
            zIndex: "1",
        },
        groupSub: {
            fontFamily: "mono",
            fontSize: "11px",
            fontWeight: "500",
            color: "fg.subtle",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            position: "relative",
            zIndex: "1",
            // A phone's band: only the room the name and the status leave, whole or not at all.
            "[data-sheet-card][data-phone] &": { ...wholeOrNone("24px"), flex: "1 1 0", minWidth: "0" },
        },
        groupCell: {
            position: "relative", display: "flex", alignItems: "center", minWidth: "0", minHeight: "28px", paddingX: "10px",
            cursor: "default", overflow: "visible",
            // What its group's colour is mixed on, where it fills the cell (east-workspace#2172).
            "--item-paper": "{colors.bg.panel}",
            // A conflict not yet chosen: the warn ring inside the cell; selected, just inside the selection's 2px of brand.
            ...conflictRingInset,
            "&[data-conflict][data-selected]": { boxShadow: CONFLICT_RING_INSIDE_FOCUS },
            '& > span': { fontSize: "10px", fontFamily: "mono", color: "fg.muted" },
            '&[data-editable]': { cursor: "text" },
            '&:last-child': { marginLeft: "auto" },
            // A phone's band's status (SH6): a 22 tall chip at the band's end — an 8 dot and the word mono 10.5/600 caps —
            // on `brandTint` while the band is a draft.
            "[data-sheet-card][data-phone] &": {
                minHeight: "22px", ...oneLineBox(22, 0), paddingX: "4px", gap: "8px", borderRadius: "sm", flexShrink: 0,
                // The dot (it carries its tone), then the word after it.
                "& [data-tone]": { width: "8px", height: "8px", marginRight: "0" },
                "& [data-tone] + span": { fontSize: "label.md", fontWeight: "600", letterSpacing: "0.1em" },
                "[data-band-row][data-draft] &": { background: "brandTint" },
            },
            ...refusedEdit,
        },
        // the strip stands as tall as a row and reads at the cells' size; its chips page (see `stripPager`), never scroll or clip.
        // Its words stand on whole lines (#1638), centred in the 23px inside its rule and its padding: its label, its
        // meta, its keys and its page count on 15px, and a chip on 17px between its 3px of padding — the room's 23px.
        strip: {
            position: "relative",
            display: "flex",
            alignItems: "center",
            gap: "10px",
            paddingX: "20px",
            paddingY: "4px",
            lineHeight: centredLine(23, 15),
            minHeight: "{sizes.density.row.md}",
            background: "bg.panel",
            borderTopWidth: "1px",
            borderTopColor: "border.subtle",
            overflow: "hidden",
            minWidth: "0",
        },
        stripLabel: {
            flex: "none",
            ...centredCapitals("mono", "label.sm", STRIP_ROOMS),
            fontWeight: "600",
            letterSpacing: "0.13em",
            textTransform: "uppercase",
            color: "brand.solid",
            whiteSpace: "nowrap",
        },
        // The row takes exactly what the label, the meta and the keys leave (basis 0): its width never depends on how many chips it shows, so the page cut is stable.
        stripChips: {
            flex: "1 1 0%",
            display: "flex",
            alignItems: "center",
            gap: "4px",
            overflow: "hidden",
            minWidth: "0",
        },
        stripChip: {
            flex: "0 1 auto",
            minWidth: "0",
            // Its words at the middle of its 23px, 29 on a touch screen (east-workspace#1748): mono's 13px, whose capitals take an
            // odd 9 rows, as the odd rooms the chip stands in are; the 12px's 8 stood half a row off them.
            ...capitalsBox("mono", "body", 23),
            _coarse: { ...capitalsBox("mono", "body", 29) },
            color: "fg.subtle",
            paddingX: "8px",
            borderRadius: "{radii.sm}",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            cursor: "pointer",
            _hover: { background: "bg.muted", color: "fg.muted" },
        },
        stripChipOn: {
            flex: "0 1 auto",
            minWidth: "0",
            // Its words at the middle of its 23px, 29 on a touch screen (east-workspace#1748): mono's 13px, whose capitals take an
            // odd 9 rows, as the odd rooms the chip stands in are; the 12px's 8 stood half a row off them.
            ...capitalsBox("mono", "body", 23),
            _coarse: { ...capitalsBox("mono", "body", 29) },
            fontWeight: "600",
            color: "brand.fg",
            background: "brandTint",
            borderRadius: "{radii.sm}",
            paddingX: "8px",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            cursor: "pointer",
            boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--chakra-colors-brand-solid) 40%, transparent)",
            _hover: { boxShadow: "inset 0 0 0 1px var(--chakra-colors-brand-solid)" },
            "&[data-pending]": {
                background: "transparent",
                fontWeight: "400",
                color: "fg.subtle",
                boxShadow: "none",
                borderWidth: "1px",
                borderStyle: "dashed",
                borderColor: "border.strong",
            },
        },
        stripChipFlat: {
            flex: "0 1 auto",
            minWidth: "0",
            ...capitalsBox("mono", "body", 23),
            color: "fg.muted",
            paddingX: "8px",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
        },
        stripMeta: {
            flex: "none",
            minWidth: "0",
            maxWidth: "30%",
            ...centredCapitals("mono", "label.md", STRIP_ROOMS),
            color: "fg.muted",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
        },
        stripKeys: {
            flex: "none",
            ...centredCapitals("mono", "label.md", STRIP_ROOMS),
            color: "fg.subtle",
            whiteSpace: "nowrap",
        },
        // the pager at the chips' end: two 22 px ghost chevrons that colour on hover, the page count between them.
        stripPager: {
            flex: "none",
            marginLeft: "auto",
            display: "inline-flex",
            alignItems: "center",
            gap: "2px",
            paddingLeft: "6px",
        },
        stripPage: {
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "22px",
            height: "22px",
            borderRadius: "{radii.sm}",
            color: "fg.subtle",
            fontSize: "11px",
            cursor: "pointer",
            background: "transparent",
            _hover: { color: "fg", background: "bg.muted" },
            _disabled: { opacity: "0.3", cursor: "default", _hover: { color: "fg.subtle", background: "transparent" } },
            _coarse: { width: "28px", height: "28px" },
        },
        stripPageCount: {
            ...centredCapitals("mono", "label.md", STRIP_ROOMS),
            fontVariantNumeric: "tabular-nums",
            color: "fg.subtle",
            whiteSpace: "nowrap",
            minWidth: "28px",
            textAlign: "center",
        },
        // The unseen copy of every chip the page cut measures — laid out at its natural width, never shown, never hit.
        stripMeasure: {
            position: "absolute",
            left: "0",
            top: "0",
            height: "0",
            overflow: "hidden",
            visibility: "hidden",
            pointerEvents: "none",
            display: "flex",
            gap: "4px",
            whiteSpace: "nowrap",
            width: "max-content",
        },
        diagnostic: {
            padding: "20px",
            fontFamily: "mono",
            fontSize: "10px",
            letterSpacing: "0.06em",
            color: "fg.danger",
        },
        // ── the sub rows under a line (#844) ────
        // A sub row: its gutter on the surface, then one grey well; at least 30 px, a rule below every one.
        subRow: {
            display: "flex",
            alignItems: "stretch",
            position: "relative",
            isolation: "isolate",
            background: "bg.surface",
            borderBottomWidth: "1px",
            borderBottomColor: "border.subtle",
            // A proposal's dashed top (B§5.2), where one stands under it: as a row's (east-workspace#1915).
            "&[data-above-proposal]": { borderBottomStyle: "dashed", borderBottomColor: "border.strong" },
        },
        // Its gutter: sticky like a line's, on the surface so the tree reads on white — the group's rail through the rail track, the tree and the index in the rest, the gutter edge on its right.
        subRowGutter: {
            "[data-sheet-card][data-phone] &": { display: "none" },
            display: "grid",
            gridTemplateColumns: "28px 1fr",
            alignItems: "stretch",
            flex: "none",
            position: "sticky",
            left: "0",
            zIndex: "5",
            background: "bg.surface",
            borderRightWidth: "1px",
            borderRightColor: "border.strong",
            ...GUTTER_RULE,
            cursor: "default",
            userSelect: "none",
        },
        // The index `{line}.{n}`, clear of the elbow; the tree in `border.strong` under the line's chevron — the stem through every sub row (the last one's stopping at its middle), an elbow into each.
        subRowIndex: {
            position: "relative",
            display: "flex",
            alignItems: "center",
            paddingLeft: "24px",
            fontFamily: "mono",
            fontSize: "11px",
            fontFeatureSettings: '"tnum" 1',
            color: "fg.subtle",
            whiteSpace: "nowrap",
            ...subRowBranch("8px", "10px"),
            "[data-sub-row][data-last] &": SUB_ROW_LAST,
        },
        // The stem's start on an open line: just under its chevron, down to the line's foot.
        subRowStem: subRowStem("8px"),
        // The well: one content cell from the gutter edge to the sheet's right edge. `bg.panel`, and a step up from the surface in the dark (where the panel IS the surface); a step darker on hover, no lift.
        subRowWell: {
            flex: "1",
            minWidth: "0",
            display: "flex",
            alignItems: "stretch",
            background: SUB_ROW_WELL,
            "[data-sub-row]:hover > &": { background: SUB_ROW_WELL_HOVER },
        },
        // Its content — lead · detail · id — beside the gutter while the columns scroll sideways.
        subRowContent: {
            position: "sticky",
            display: "flex",
            alignItems: "center",
            gap: "20px",
            width: "100%",
            minWidth: "0",
            boxSizing: "border-box",
            paddingTop: "5px",
            paddingBottom: "5px",
            paddingLeft: "14px",
            paddingRight: "12px",
        },
        // The lead: 220 px — a code and a name. With no detail beside it there is nothing to align with, so the name runs on (wrapping only once the row is full) rather than wrap inside the 220.
        subRowLead: {
            flex: "none",
            width: "220px",
            display: "flex",
            alignItems: "baseline",
            gap: "8px",
            minWidth: "0",
            "[data-sub-row]:not([data-detail]) &": { flex: "0 1 auto", width: "auto", minWidth: "220px" },
        },
        // Every line box in the well is a whole number of pixels — chips 19 (a 15 px line), text lines 18, the small mono beside them shorter so a baseline shift stays inside the 18 — so a sub row, one line or wrapped, is a whole number of pixels tall and never puts the rows below it between pixels.
        subRowCode: {
            flex: "none",
            fontFamily: "mono",
            fontSize: "11px",
            lineHeight: "14px",
            fontWeight: "600",
            letterSpacing: "0.04em",
            color: "fg",
            whiteSpace: "nowrap",
        },
        subRowName: {
            minWidth: "0",
            fontSize: "12.5px",
            lineHeight: "18px",
            color: "fg.strong",
        },
        // The detail: chips, then facets; it wraps and grows the row, never truncated.
        subRowDetail: {
            flex: "1",
            minWidth: "0",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            rowGap: "6px",
            columnGap: "18px",
        },
        subRowChip: {
            fontFamily: "mono",
            fontSize: "11px",
            lineHeight: "15px",
            color: "fg.strong",
            background: "bg.surface",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "border.strong",
            borderRadius: "{radii.sm}",
            paddingX: "6px",
            paddingY: "1px",
            whiteSpace: "nowrap",
        },
        subRowFacet: {
            display: "inline-flex",
            alignItems: "baseline",
            gap: "6px",
        },
        subRowFacetLabel: {
            fontFamily: "mono",
            fontSize: "9.5px",
            lineHeight: "14px",
            fontWeight: "600",
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            color: "fg.subtle",
        },
        subRowFacetValue: {
            fontSize: "12.5px",
            lineHeight: "18px",
            color: "fg.strong",
        },
        // The id, pinned right so ids align down the sheet whatever the detail's length.
        subRowId: {
            flex: "none",
            marginLeft: "auto",
            fontFamily: "mono",
            fontSize: "11px",
            lineHeight: "16px",
            fontFeatureSettings: '"tnum" 1',
            color: "fg.subtle",
            whiteSpace: "nowrap",
        },
        // The chevron before a line's number (Font Awesome's chevron-right in a 10 px square, #1263; ink-3): a disclosure — ink on hover, no hue.
        subRowChevron: {
            position: "absolute",
            left: "0",
            top: "50%",
            transform: "translateY(-50%)",
            width: "16px",
            height: "20px",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "0",
            border: "none",
            borderRadius: "{radii.sm}",
            background: "transparent",
            color: "fg.muted",
            cursor: "pointer",
            zIndex: "2",
            fontSize: "10px",
            "--fa-width": "1em",
            _hover: { color: "fg", background: "bg.muted" },
            _focusVisible: { outline: "2px solid", outlineColor: "brand.solid", outlineOffset: "-1px" },
            // It turns down as the line opens.
            "& svg": { transition: "transform 180ms cubic-bezier(0.2, 0, 0, 1)", "@media (prefers-reduced-motion: reduce)": { transition: "none" } },
            "&[data-open] svg": { transform: "rotate(90deg)" },
        },
        // ── A phone's Library (`Mobile Sheet Spec.md` SH11): its hint, then a 44px row a card or a column ──
        // A group of columns heads its own (the Record's Columns pane, east-workspace#1844, A6-15): a 36px row on the
        // canvas, its label mono 10/600 at 0.14em in capitals, its count after it, and its eye — no tap of its own.
        phoneList: { flex: "1", minHeight: "0", overflowY: "auto", display: "flex", flexDirection: "column" },
        phoneHint: { flex: "none", paddingX: "{spacing.4}", paddingY: "{spacing.3}", fontSize: "body", lineHeight: "1.4", color: "fg.muted", borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: "border.subtle" },
        phoneRow: {
            flex: "none", minHeight: "44px", display: "flex", alignItems: "stretch", borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: "border.subtle",
            "&[data-off]": { opacity: "0.6" },
            "&[data-group]": { minHeight: "36px", background: "bg.canvas" },
        },
        phoneRowMain: {
            flex: "1", minWidth: "0", display: "flex", alignItems: "center", gap: "{spacing.2}", paddingX: "{spacing.4}", border: "none", background: "transparent", textAlign: "left", cursor: "pointer", color: "fg",
            _hover: { background: "bg.subtle" },
            _focusVisible: { outline: "none", boxShadow: "focusInset" },
            "&[aria-disabled=true]": { color: "fg.subtle", cursor: "default", _hover: { background: "transparent" } },
            "& > svg": { flex: "none", fontSize: "12px", color: "fg.subtle" },
            // A group's head, which no tap goes to: no pointer, no hover.
            "&:not(button)": { cursor: "default", _hover: { background: "transparent" } },
        },
        phoneRowLabel: {
            flex: "1", minWidth: "0", fontSize: "body", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
            "[data-group] &": { fontFamily: "mono", fontSize: "label.sm", fontWeight: "600", letterSpacing: "label", textTransform: "uppercase", color: "fg.subtle" },
        },
        phoneRowMeta: { flex: "none", maxWidth: "50%", fontFamily: "mono", fontSize: "label.md", color: "fg.subtle", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
        phoneRowMark: { flex: "none", fontFamily: "mono", fontSize: "label.md", fontWeight: "600", color: "brand.solid" },
        phoneRowEye: {
            flex: "none", width: "44px", display: "inline-flex", alignItems: "center", justifyContent: "center", border: "none", background: "transparent", color: "fg.subtle", cursor: "pointer",
            _hover: { background: "bg.subtle", color: "fg" },
            _focusVisible: { outline: "none", boxShadow: "focusInset" },
            "&[aria-disabled=true]": { color: "fg.faint", cursor: "default", _hover: { background: "transparent", color: "fg.faint" } },
        },
        // ── A phone's column pager (`Mobile Sheet Spec.md` SH1, SH2; the designer's `WorkOrdersPhone`) ──
        // A 44px band over the grid on the paper, a `--rule` below, padded 0 4 0 16, its parts 4 apart.
        pager: {
            flex: "none", height: "44px", display: "flex", alignItems: "center", gap: "{spacing.1}", boxSizing: "border-box",
            paddingInlineStart: "{spacing.4}", paddingInlineEnd: "{spacing.1}",
            background: "bg.surface", borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: "border.subtle",
        },
        // The readout: mono 10.5 tabular in `--ink-3`, the range 600 in ink, a caret 8 in `--ink-4` — it opens the jump menu.
        pagerReadout: {
            flex: "1", minWidth: "0", height: "44px", display: "flex", alignItems: "center", gap: "{spacing.2}",
            border: "none", padding: "0", background: "transparent", textAlign: "left", cursor: "pointer",
            fontFamily: "mono", fontSize: "label.md", fontVariantNumeric: "tabular-nums", color: "fg.muted", whiteSpace: "nowrap",
            "& b": { fontWeight: "600", color: "fg" },
            _focusVisible: { outline: "none", boxShadow: "focusInset" },
        },
        pagerCaret: { display: "inline-flex", fontSize: "8px", color: "fg.subtle" },
        // ‹ and ›: 44px ghosts on `--r-md`, their chevrons 16 in `--ink-2`; at the ends `--ink-5` and inert.
        pagerStep: {
            flex: "none", width: "44px", height: "44px", display: "inline-flex", alignItems: "center", justifyContent: "center",
            border: "none", padding: "0", borderRadius: "md", background: "transparent", color: "fg.strong", cursor: "pointer",
            "& svg": { fontSize: "16px" },
            _hover: { background: "bg.subtle", color: "fg" },
            _focusVisible: { outline: "none", boxShadow: "focus" },
            "&[aria-disabled=true]": { color: "fg.faint", cursor: "default", _hover: { background: "transparent", color: "fg.faint" } },
        },
        // The jump menu (SH2): 240 wide, its eyebrow, then a 44px item a column — a check on those in view, the header, the kind.
        pagerMenu: { minWidth: "240px", width: "240px" },
        pagerMenuHead: {
            fontFamily: "mono", fontSize: "label.sm", fontWeight: "600", letterSpacing: "0.14em", textTransform: "uppercase", color: "fg.subtle",
        },
        pagerMenuItem: { minHeight: "44px", gap: "{spacing.2}" },
        pagerMenuCheck: { flex: "none", width: "14px", display: "inline-flex", justifyContent: "center", color: "brand.solid", "& svg": { fontSize: "12px" } },
        pagerMenuLabel: { flex: "1", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
        pagerMenuKind: { fontFamily: "mono", fontSize: "label.md", color: "fg.subtle" },
        // ── Variant split cell (east-workspace#1955): [● Tag ▾] | Value ──
        // Its list of cases is its own (`variantMenu`); a struct case's form and a calculated case's calculator open in
        // the edit popover (`sliceEdit`), which draws its own box.
        ...VARIANT_CELL_SLOTS,
        variantMenu: {
            minWidth: "152px", maxWidth: "min(260px, calc(100vw - 16px))", maxHeight: "calc(100vh - 16px)", overflowY: "auto", padding: "{spacing.1}",
            background: "bg.surface", borderWidth: "1px", borderStyle: "solid", borderColor: "border.strong",
            borderRadius: "{radii.md}", zIndex: "popover", outline: "none",
            display: "flex", flexDirection: "column", gap: "1px",
        },
        variantOption: {
            display: "flex", alignItems: "center", gap: "{spacing.2}", width: "100%",
            paddingInline: "{spacing.2}", paddingBlock: "{spacing.1}", boxSizing: "border-box",
            border: "none", borderRadius: "{radii.sm}", background: "transparent", color: "fg",
            fontFamily: "body", fontSize: "body.sm", lineHeight: "1.3", textAlign: "left",
            cursor: "pointer", whiteSpace: "nowrap",
            _hover: { background: "bg.subtle" },
            "&[data-highlighted]": { background: "bg.subtle" },
            "&[data-selected]": { background: "brandTint", fontWeight: "600" },
            "&[data-unset]": { color: "fg.subtle" },
        },
        variantEditor: {
            display: "flex", alignItems: "center", width: "100%", height: "100%", minWidth: "0", gap: "{spacing.2}", paddingInline: "0",
            boxSizing: "border-box",
        },
        variantEditorSub: {
            flex: "1 1 auto", minWidth: "0", height: "100%", display: "flex", alignItems: "center", position: "relative",
        },
        // ── Calculated cell & inline form wrappers (desktop popover reuses SliceEditPopover, inputs reuse FieldForm, notices/output reuse BannerView) ──
        ...CALCULATED_CELL_SLOTS,
        calculatedForm: {
            display: "flex", flexDirection: "column", minWidth: "0", gap: "{spacing.3}",
            "&[data-place=inline]": {
                padding: "{spacing.3}",
                background: "bg.canvas", borderWidth: "1px", borderStyle: "solid", borderColor: "border.subtle", borderRadius: "{radii.md}",
            },
        },
        calculatedHeadMeta: {
            fontWeight: "400", color: "fg.muted", marginInlineStart: "{spacing.2}", fontFeatureSettings: '"tnum" 1',
        },
        calculatedItems: {
            display: "flex", flexDirection: "column", gap: "{spacing.3}", minWidth: "0",
            "& > *": { flexShrink: "0" },
            "[data-place=sheet] &": { maxHeight: "42vh", overflowY: "auto", overscrollBehavior: "contain" },
        },
        calculatedOutputBox: {
            display: "flex", flexDirection: "column", flexShrink: "0", minWidth: "0",
            borderWidth: "1px", borderStyle: "solid", borderColor: "border.strong",
            borderRadius: "{radii.md}", overflow: "hidden", background: "bg.surface",
            "&[data-tone=change]": { borderColor: "border.brand" },
            "&[data-tone=error]": { borderColor: "status.neg" },
            "&[data-tone=partial]": { borderStyle: "dashed", borderColor: "border.strong" },
            "& [data-banner-tone]": { borderWidth: "0", borderRadius: "0" },
        },
        calculatedOverride: {
            paddingX: "12px", paddingY: "{spacing.2.5}",
            borderTopWidth: "1px", borderTopStyle: "solid", borderTopColor: "border.subtle",
            background: "bg.surface",
            "[data-calculated-output-box][data-tone=partial] &": { borderTopStyle: "dashed" },
        },
        calculatedActions: {
            display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "{spacing.2}",
            "[data-place=sheet] &": { "& > button": { minHeight: "44px", flex: "1 1 0%" } },
        },
        calculatedInline: {
            display: "flex", flexDirection: "column", gap: "{spacing.2}", width: "100%", minWidth: "0",
        },
        calculatedInlineBar: {
            display: "flex", alignItems: "center", justifyContent: "space-between", gap: "{spacing.2}", width: "100%", minWidth: "0",
            minHeight: "32px", paddingInline: "{spacing.3}", paddingBlock: "{spacing.1}", boxSizing: "border-box",
            borderWidth: "1px", borderStyle: "solid", borderColor: "border.subtle", borderRadius: "{radii.sm}", background: "bg.canvas",
            "&[data-touch]": { minHeight: "44px" },
        },
        calculatedInlineValue: {
            flex: "1 1 auto", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
            fontFamily: "mono", fontSize: "body", fontWeight: "500", fontFeatureSettings: '"tnum" 1', color: "fg",
            "&[data-empty]": { fontFamily: "body", fontWeight: "400", color: "fg.subtle" },
        },
    },
    variants: {
        size: {
            sm: { cell: { minHeight: "calc({sizes.density.row.sm} - 1px)", paddingY: "3px", paddingX: "8px", lineHeight: CELL_LINE_EVEN, "--sheet-action-line": ACTION_LINE_EVEN }, variantTrigger: { ...oneLineBox(18), paddingInline: "4px" }, gutterNumber: { lineHeight: CELL_LINE_EVEN }, runRow: { "& :is([data-loading-failed-message], [data-loading-empty-message])": { lineHeight: CELL_LINE_EVEN } }, runCell: { paddingX: "8px" }, headerCell: { paddingY: "4px", paddingX: "8px" }, strip: { minHeight: "{sizes.density.row.sm}" } },
            md: {},
            lg: { cell: { minHeight: "calc({sizes.density.row.lg} - 1px)", paddingY: "9px", paddingX: "12px" }, runCell: { paddingX: "12px" }, headerCell: { paddingY: "9px", paddingX: "12px" }, strip: { minHeight: "{sizes.density.row.lg}" } },
        },
    },
    defaultVariants: { size: "md" },
});
