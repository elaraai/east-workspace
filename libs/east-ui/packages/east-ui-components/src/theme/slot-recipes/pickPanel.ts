/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * PickPanel slot recipe — the per-row half of the pick library (#590).
 *
 * The FRAME is not here: `root` / `header` / `eyebrow` come from the shared
 * `sliceFrame` recipe, because a pick panel is the same bordered, headed
 * surface a slice affordance is and the two must not drift into two borders.
 * This recipe owns only what a row is made of.
 *
 * Every measurement is lifted from the signed-off mock
 * (`docs/proposals/Plan Series Library.html`), which in turn lifted them from
 * the shipped recipes rather than eyeballing them:
 *
 * - the row is `8px 12px` with an `8px` gap and a hairline under it;
 * - the leading kind icon occupies a fixed `14×14` slot, so nothing shifts
 *   between a row that has an icon and one that does not;
 * - the label is `12.5px/600`, the sub-line mono `9.5px/500` — the gutter
 *   rhythm a Plan row already uses;
 * - the count is mono `10.5px` with tabular numerals, so counts stay aligned
 *   down the column while they change.
 *
 * The switched-off look is ONE rule on the row — `opacity: 0.5` — and never a
 * per-part recolouring. That is `Slice.Legend`'s own move
 * (`slice/legend/index.tsx`), and it matters: every child goes with it, so a
 * row can gain a part later without anyone remembering to dim it too.
 *
 * Slots:
 * - `row` — one entry (the whole clickable line).
 * - `kind` — the fixed leading icon slot.
 * - `text` — the label / sub-line stack.
 * - `label` — the series' name.
 * - `sub` — the muted role line.
 * - `count` — how many things this yields, with the `zero` / `narrowed` axes.
 * - `eye` — the on/off affordance, LAST in the row.
 * - `disclosure` — a group's row's disclosure: its chevron and its label, one
 *   button that opens and closes the group in the list.
 * - `flag` — what a row out of sight holds, after its label.
 * - `control` — a row's control before its eye: a 9px icon in a 24px target,
 *   the brand on its tint while it is pressed; hollow while what it sets
 *   waits (`data-waiting`); and, where it keeps out of the way
 *   (`data-quiet`), drawn only on the row under the pointer or holding the
 *   focus, and while it is pressed.
 *
 * The Record's Columns pane is a Pick list too (east-workspace#1844, A6): its
 * rows are no buttons — each column's eye is its switch, a group's eye its
 * checkbox and its label its disclosure — and a group's row (`data-group`)
 * stands on the canvas, its label in the eyebrow voice, so a group reads apart
 * from its columns. A group's row holds Fold before its eye (A7), a `control`,
 * pressed while its group is folded; a column's row holds Hold there
 * (east-workspace#1915), a quiet `control`, pressed while its column is held
 * at an end of the grid and hollow, `waits` before it in the `count` voice,
 * while the frame is too narrow for its hold. The search band and the empty
 * line are the shared Pick list's (`pick/panel/search.tsx`).
 */

import { defineSlotRecipe } from "@chakra-ui/react";

export const pickPanelSlotRecipe = defineSlotRecipe({
    className: "elara-pick-panel",
    slots: ["headMeta", "search", "searchPill", "searchInput", "empty", "row", "kind", "text", "label", "sub", "count", "eye", "disclosure", "flag", "control"],
    base: {
        // The header's right-hand count ("2 of 7"). `sliceFrame` has no text
        // slot at this size — its `frameEyebrowMeta` is a flex CONTAINER for
        // controls and its `meta` uppercases at 11px, which would print
        // "2 OF 7". The mock specifies lowercase mono 10.5px, so that is what
        // this is, rather than bending a shared slice slot to suit one panel.
        headMeta: {
            fontFamily: "mono",
            fontSize: "10.5px",
            fontWeight: "medium",
            fontVariantNumeric: "tabular-nums",
            color: "fg.muted",
            lineHeight: "1",
            flexShrink: 0,
        },
        // The search row. Sits on the row rhythm and under the same hairline,
        // so it reads as the head of the list rather than a floating control.
        search: {
            padding: "8px 12px",
            borderBottomWidth: "1px",
            borderBottomColor: "border.subtle",
        },
        // The pill around the box — `sliceFrame.searchPill`'s, its input
        // filling it. No combobox control holds it, as one holds the slice's
        // search, so on a coarse pointer it is a 44px field of its own (#346,
        // #1195): a tap anywhere on it but its clear button lands in the box.
        searchPill: {
            _coarse: { minHeight: "44px" },
            // Its magnifier and its clear's ×, the pill's mono size; in a phone's touch-sized pill, the size of the
            // magnifier the key search's field row draws beside the text the touch floor sets there.
            "& > svg, & > button > svg": { fontSize: "10px" },
            "[data-phone] &": { _coarse: { "& > svg, & > button > svg": { fontSize: "14px" } } },
        },
        // The bare input inside `sliceFrame.searchPill` — the pill owns the
        // border, background and type, so this only has to stop the browser
        // drawing its own chrome over it.
        searchInput: {
            all: "unset",
            flex: 1,
            minWidth: 0,
            fontFamily: "mono",
            fontSize: "11px",
            color: "fg",
            _placeholder: { color: "fg.subtle" },
        },
        // A search that matches nothing says so — an empty list under a filled
        // box reads as a broken panel.
        empty: {
            padding: "12px",
            fontFamily: "mono",
            fontSize: "10.5px",
            color: "fg.muted",
            textAlign: "center",
        },
        // One entry. The hairline fences rows from each other; the LAST row
        // drops it so the frame's own border is the only bottom edge.
        row: {
            display: "flex",
            alignItems: "center",
            gap: "8px",
            padding: "8px 12px",
            width: "100%",
            textAlign: "left",
            background: "transparent",
            borderBottomWidth: "1px",
            borderBottomColor: "border.subtle",
            cursor: "pointer",
            boxSizing: "border-box",
            _last: { borderBottomWidth: "0" },
            _hover: { background: "bg.subtle" },
            "[data-phone] &": { _coarse: { minHeight: "44px" } },
            // The switched-off row: one rule, every child follows.
            "&[data-on='false']": { opacity: 0.5 },
            // A row that is no button — the Columns pane's, whose eye and disclosure are its controls: no pointer of its
            // own, and the Pick row's 32px line (its rule within it), its controls' 24px targets standing inside it
            // rather than padded around, which would make it 41.
            "&:not(button)": { cursor: "default", paddingBlock: "0", minHeight: "32px" },
            // A group's row: on the canvas, so a group reads apart from its columns.
            "&[data-group]": { background: "bg.canvas", _hover: { background: "bg.subtle" } },
        },
        // Fixed leading slot — the kind icon. Sized even when empty so a row
        // without an icon still lines its text up with the rows that have one.
        kind: {
            position: "relative",
            width: "14px",
            height: "14px",
            flex: "none",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            color: "fg.muted",
            // 12px INSIDE the 14px slot, per the mock. Without this the glyph
            // inherits the body size and overflows the slot it is meant to sit in.
            fontSize: "12px",
            // A group's: its disclosure's chevron, 8px, as a rail chip's caret.
            "[data-group] &": { fontSize: "8px" },
        },
        text: {
            display: "flex",
            flexDirection: "column",
            gap: "1px",
            minWidth: 0,
            flex: 1,
        },
        label: {
            fontSize: "12.5px",
            fontWeight: "semibold",
            color: "fg",
            lineHeight: 1.2,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            // A group's: the eyebrow voice, as the grid's group row says it.
            "[data-group] &": { fontFamily: "mono", fontSize: "label.sm", fontWeight: "semibold", letterSpacing: "label", textTransform: "uppercase" },
        },
        sub: {
            fontFamily: "mono",
            fontSize: "9.5px",
            fontWeight: "medium",
            color: "fg.muted",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
        },
        // Tabular numerals so the column stays aligned as counts change.
        count: {
            fontFamily: "mono",
            fontSize: "10.5px",
            fontWeight: "medium",
            fontVariantNumeric: "tabular-nums",
            color: "fg.muted",
            flex: "none",
            // A series that selects NOTHING is the failure this count exists to
            // surface — switched on to no visible effect. It says so.
            "&[data-zero]": { color: "fg.danger", fontWeight: "semibold" },
            // A narrowed series shows its NARROWED count. The dot marks it as
            // filtered so the fact survives without a sentence beside it.
            "&[data-narrowed]": { color: "link", fontWeight: "semibold" },
            "&[data-narrowed]::after": {
                content: '""',
                display: "inline-block",
                width: "4px",
                height: "4px",
                borderRadius: "{radii.full}",
                background: "link",
                marginLeft: "5px",
                verticalAlign: "1.5px",
            },
        },
        // `Slice.Legend`'s eye, verbatim: 9px, LAST in the row (after the
        // count, not before), `link` when on and `fg.muted` when off.
        eye: {
            fontSize: "9px",
            color: "link",
            display: "inline-flex",
            alignItems: "center",
            flex: "none",
            "&[data-on='false']": { color: "fg.muted" },
            /* In a phone's touch-sized row, the size of an icon beside words there (the pane strip's, FR4). */
            "[data-phone] &": { _coarse: { fontSize: "14px" } },
            // An eye that is its row's control — the Columns pane's: a 24px target around the glyph, which stands where
            // the Pick panel's does.
            "&:is(button)": {
                width: "24px", height: "24px", marginInline: "-6px", padding: "0", justifyContent: "center",
                borderRadius: "sm", background: "transparent", border: "none", cursor: "pointer",
                _hover: { background: "bg.subtle" },
                _focusVisible: { outline: "none", boxShadow: "focus" },
            },
            // Off — a column hidden, a group none of whose columns shows — or mixed: a group some of whose columns are.
            "&[aria-checked=false], &[aria-checked=mixed]": { color: "fg.muted" },
            // The title's: it names the row, so it is never hidden.
            "&[aria-disabled=true]": { color: "fg.faint", cursor: "default", _hover: { background: "transparent" } },
        },
        // A group's disclosure: its chevron and its label, one button filling the row's room before its count.
        disclosure: {
            flex: 1,
            minWidth: 0,
            alignSelf: "stretch",
            display: "flex",
            alignItems: "center",
            gap: "8px",
            padding: "0",
            margin: "0",
            border: "none",
            background: "transparent",
            color: "inherit",
            font: "inherit",
            textAlign: "left",
            cursor: "pointer",
            borderRadius: "sm",
            _focusVisible: { outline: "none", boxShadow: "focusInset" },
        },
        // What a row out of sight holds: ≠ for a conflict, the triangle for an issue — after its label, in the warn's ink.
        flag: {
            flex: "none",
            display: "inline-flex",
            alignItems: "center",
            fontSize: "10px",
            color: "status.warn",
        },
        // A row's control before its eye — Fold on a group's row (east-workspace#1844, A7): a 9px icon in a 24px target, as the
        // eye's is; pressed, the brand on its tint.
        control: {
            flex: "none", width: "24px", height: "24px", marginInline: "-6px", padding: "0",
            display: "inline-flex", alignItems: "center", justifyContent: "center",
            border: "none", background: "transparent", borderRadius: "sm", fontSize: "9px", color: "fg.subtle", cursor: "pointer",
            _hover: { background: "bg.subtle", color: "fg" },
            _focusVisible: { outline: "none", boxShadow: "focus" },
            "&[aria-pressed=true]": { background: "brandTint", color: "brand.solid" },
            // Set, and not in force — a hold the frame is too narrow for (east-workspace#1915): still pressed, hollow.
            "&[aria-pressed=true][data-waiting]": {
                background: "transparent", boxShadow: "inset 0 0 0 1px {colors.border.strong}", color: "fg.muted",
                _focusVisible: { boxShadow: "focus" },
            },
            // A control that keeps out of the way — Hold on a column's row (east-workspace#1915): drawn on the row under the
            // pointer or holding the focus — its row its parent — while it is pressed and while its menu is open. It
            // keeps its place and its tab stop either way, so nothing in the row moves and the keyboard reaches it; a
            // pointer that cannot hover always has it. The row is named as whatever holds the control: a selector that
            // began with the pseudo-class would be read as the control's own (`&:hover > &`), and match no row.
            "&[data-quiet]": {
                opacity: "0", _coarse: { opacity: "1" },
                "&[aria-pressed=true], &[aria-expanded=true]": { opacity: "1" },
                "*:hover > &, *:focus-within > &": { opacity: "1" },
            },
        },
    },
    variants: {
        /**
         * Which surface the panel is sitting on.
         *
         * @remarks
         * `framed` is the standalone panel — 12px, the mock's own rhythm, read
         * against its own border. `editor` is inside a `SliceEditPopover`,
         * whose head insets 14px; matching it is what makes the rows line up
         * with the heading above them instead of sitting 2px inside it.
         */
        surface: {
            framed: {},
            editor: {
                search: { paddingX: "14px" },
                row:    { paddingX: "14px" },
                empty:  { paddingX: "14px" },
            },
        },
    },
    defaultVariants: { surface: "framed" },
});
