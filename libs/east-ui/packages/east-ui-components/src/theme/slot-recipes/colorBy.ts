/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Colour by slot recipe — a builder's control that says what its items are
 * coloured by, and its menu (`component-rules.md` §1).
 *
 *   - key: what leads the control and ends a colouring's row in the menu, in
 *     an icon's place. Up to three of a category's colours, each 9px at radius
 *     2, 2px apart; a number's five steps (`data-steps`), 6 by 9 with no gap,
 *     in one 1px `border.strong` edge at radius 2; with nothing on
 *     (`data-off`), three swatches in `border.strong`.
 *   - name: the colouring's, in `fg`, in the rail's own chip; with nothing on,
 *     `Colour by` in `fg.muted` (`word`).
 *   - phone: the toolbar's 44px button (`toolbarPhone`), the key in the room
 *     an icon's sides had.
 *   - choices: the menu's list, one of which is on — rows 28px at least, 8px
 *     in, at radius 4, 2px apart; the one that is on `brandTint` with
 *     `brandPressed` words.
 *   - section: what is on, under a rule: its caption and its unit, then each
 *     value (`value`) beside its 24px swatch button, 8px apart, the colours to
 *     choose among under it (`picks`); or a number's steps (`steps`), 12px
 *     high, and its two ends (`ends`), each 28px.
 *   - list: a phone's whole menu, edge to edge in its view: rows of the
 *     Filters view's (`sliceFiltersView`), a value's colours under its row
 *     (`rowPicks`) and a number's two ends under its steps (`rowEnds`). Over
 *     them, what the legend's strip would say in their place (`rowSaid`): in
 *     the danger ink where the read failed, its Retry a 44px button beside it.
 *     Unset's swatch is hollow (`data-hollow`), as the strip's is.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { fieldChrome } from "../field-chrome.js";
import { oneLineBox } from "../one-line-box.js";

/** A caption in the label voice: mono 10/600 in capitals. */
const CAPTION = {
    fontFamily: "mono", fontSize: "label.sm", fontWeight: "semibold", lineHeight: "12px", letterSpacing: "caps", textTransform: "uppercase", color: "fg.subtle",
} as const;

export const colorBySlotRecipe = defineSlotRecipe({
    className: "elara-color-by",
    slots: [
        "trigger", "key", "keyColor", "word", "name", "phone", "title",
        "choices", "choice", "choiceLabel",
        "section", "caption", "unit", "values", "value", "valueLabel", "picks", "steps", "ends", "end", "endInput", "refusal",
        "list", "row", "rowLabel", "rowTick", "rowColor", "rowPicks", "rowEnds", "rowSaid", "rowWords", "rowRetry",
    ],
    base: {
        trigger: { cursor: "pointer" },
        key: {
            position: "relative",
            display: "inline-flex",
            flex: "none",
            gap: "2px",
            /* 9 in the chip's 26px line: the odd pixel over it, so it stands on the words' middle. */
            "[data-color-by-trigger] > &": { marginTop: "1px" },
            "&[data-steps]": { gap: "0", borderRadius: "2px", overflow: "hidden" },
            "&[data-steps]::after": { content: '""', position: "absolute", inset: "0", borderRadius: "2px", boxShadow: "inset 0 0 0 1px {colors.border.strong}" },
        },
        keyColor: {
            display: "block", width: "9px", height: "9px", borderRadius: "2px", background: "var(--key-color)",
            "[data-steps] > &": { width: "6px", borderRadius: "0" },
            "[data-off] > &": { background: "border.strong" },
        },
        word: { color: "fg.muted" },
        name: { color: "fg" },
        phone: { paddingInline: "5px" },
        /* The colouring that is on, after the phone view's title, as the Filters view says how many are. */
        title: { marginInlineStart: "8px", fontFamily: "mono", fontSize: "label.md", fontWeight: "normal", letterSpacing: "0", color: "fg.subtle" },

        choices: { display: "flex", flexDirection: "column", gap: "2px", minWidth: "0" },
        choice: {
            display: "flex", alignItems: "center", gap: "{spacing.2}", width: "100%", minWidth: "0", minHeight: "28px", boxSizing: "border-box",
            paddingX: "{spacing.2}", paddingY: "{spacing.1}", border: "none", borderRadius: "{radii.sm}", background: "transparent",
            fontFamily: "body", fontSize: "body", lineHeight: "19.5px", color: "fg", textAlign: "start", cursor: "pointer",
            _hover: { background: "bg.subtle" },
            "&[aria-checked=true]": { background: "brandTint", color: "brandPressed" },
            _focusVisible: { outline: "2px solid", outlineColor: "border.focus", outlineOffset: "1px" },
            _coarse: { minHeight: "44px" },
        },
        choiceLabel: { flex: "1", minWidth: "0", overflowWrap: "anywhere" },

        section: {
            display: "flex", flexDirection: "column", gap: "6px", minWidth: "0", paddingTop: "10px",
            borderTopWidth: "1px", borderTopStyle: "solid", borderTopColor: "border.subtle",
        },
        caption: { ...CAPTION, display: "flex", alignItems: "center", justifyContent: "space-between", gap: "{spacing.2}" },
        unit: { flex: "none", fontSize: "label.md", fontWeight: "medium", letterSpacing: "0", textTransform: "none" },
        values: { display: "flex", flexDirection: "column", gap: "6px", minWidth: "0" },
        value: { display: "flex", alignItems: "center", gap: "{spacing.2}", minWidth: "0", minHeight: "28px", fontSize: "body", lineHeight: "19.5px", color: "fg" },
        valueLabel: { flex: "1", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
        /* Under the value's words: its button's 24px and the 8 after it. */
        picks: { paddingTop: "2px", paddingBottom: "6px", paddingInlineStart: "32px" },
        steps: {
            display: "grid", gridTemplateColumns: "repeat(5, 1fr)", height: "12px", boxShadow: "inset 0 0 0 1px {colors.border.subtle}",
            "& > *": { background: "var(--key-color)" },
        },
        ends: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "{spacing.2}" },
        end: { ...CAPTION, display: "flex", flexDirection: "column", gap: "{spacing.1}", minWidth: "0" },
        endInput: {
            ...fieldChrome,
            ...oneLineBox(28, 1),
            boxSizing: "border-box", width: "100%", minWidth: "0", paddingBlock: "0", paddingInline: "{spacing.2}", borderRadius: "{radii.md}",
            fontFamily: "mono", fontSize: "12px", fontWeight: "medium", letterSpacing: "0",
        },
        refusal: { fontFamily: "mono", fontSize: "label.sm", color: "fg.danger" },

        /* A phone's view pads its body 12 by 16: the rows run over that, edge to edge. */
        list: { display: "flex", flexDirection: "column", marginX: "-16px", marginY: "-12px" },
        row: { flex: "none", minHeight: "44px", "&:not(button)": { cursor: "default" } },
        rowLabel: { flex: "1", maxWidth: "none" },
        rowTick: { width: "16px" },
        rowColor: {
            flex: "none", width: "12px", height: "12px", borderRadius: "2px", background: "var(--key-color)",
            "&:is([data-steps], [data-hollow])": { boxShadow: "inset 0 0 0 1px {colors.border.strong}" },
            "&[data-hollow]": { background: "transparent" },
        },
        rowPicks: {
            padding: "4px 16px", background: "bg.canvas", borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: "border.subtle",
        },
        rowEnds: { display: "flex", flexDirection: "column", gap: "6px", padding: "12px 16px" },
        rowSaid: {
            display: "flex", alignItems: "center", gap: "{spacing.2}", minHeight: "44px", boxSizing: "border-box", paddingX: "16px", paddingY: "4px",
            borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: "border.subtle",
        },
        rowWords: { flex: "1", minWidth: "0", fontSize: "body", lineHeight: "19.5px", color: "fg.muted", "&[data-failed]": { color: "fg.danger" } },
        rowRetry: { flex: "none", paddingX: "16px" },
    },
});
