/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { fontAwesomeSize } from "../icon-size.js";
import { IN_PHONE_FRAME, PHONE_ICON_ALONE } from "../toolbar-row.js";
import { planRowFocus } from "./plan/focus.js";

/** Shared Calendar/Roster navigation; buttons, segments and popover retain their own recipes. */
export const timeNavigatorSlotRecipe = defineSlotRecipe({
    className: "east-time-navigator",
    slots: ["root", "trigger", "label", "pending", "body", "header", "heading", "weeks", "week", "days", "weekday", "day", "dayMark", "choices", "choice", "legend", "controls", "footer"],
    base: {
        root: { display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0, whiteSpace: "nowrap" },
        /* On a coarse pointer at least 44 wide: its icon alone, a phone's View, is a 44 target, the row's height its halo's.
         * Its words are dates, in the design system's mono face as the picker's weeks and days are: the button's own face,
         * so its date reads in its button's type. At a chip's 11.5px, as the toolbar's chips beside it: mono runs wider than
         * the body face at the same size, and the date at the button's own size would fold a toolbar a step sooner.
         * Its caret beside its date is 10px; its icon alone (`data-time-icon`) is its `sm` button's 14, and in a phone's
         * first row the 16 Search's and the View's are (#1680's review).
         * Away from the viewer's today, where its host asks (`marksAway`, `data-away`, east-workspace#1844), it wears what a
         * set filter wears in the rail: the brand's tint, its edge an inset shadow and no border, so the arrows beside it
         * never move. Its pending dot beside its icon alone stands out of its flow (the `pending` slot), placed from it. */
        trigger: { gap: "6px", fontFamily: "mono", fontSize: "11.5px", fontVariantNumeric: "tabular-nums", "& svg": fontAwesomeSize("10px"),
            "& svg[data-time-icon]": { ...fontAwesomeSize("14px"), [IN_PHONE_FRAME]: PHONE_ICON_ALONE }, _coarse: { minWidth: "44px" },
            "&[data-away]": {
                background: "brandTint",
                color: "fg.strong",
                boxShadow: "inset 0 0 0 1px {colors.brand.solid}",
                _hover: { background: "brandTint" },
                _expanded: { background: "brandTint" },
            },
            "&:has(> svg[data-time-icon] ~ [data-time-pending])": { position: "relative" } },
        /* Drafts at dates its host is not showing (`pending`, east-workspace#1844): the pending dot after the label, before
         * the caret. Beside the icon alone it is out of the flow at the icon's top end — from the trigger's middle, 13 up
         * and 5 along, so on a phone's 44 trigger it stands 9 in from the top and from the end. */
        pending: { width: "8px", height: "8px", flex: "none", borderRadius: "full", background: "brandMark",
            "svg[data-time-icon] ~ &": { position: "absolute", top: "calc(50% - 13px)", insetInlineStart: "calc(50% + 5px)" } },
        /* Centered in a stable width reserved by an invisible 0-height ::after sizer (data-time-sizer) so the Next arrow
         * never shifts sideways when stepping across single/two-digit days or month boundaries within a year. Omitted on
         * coarse/touch pointers where 44px touch targets make horizontal toolbar space tight and pointer hover is absent. */
        label: {
            display: "inline-flex",
            flexDirection: "column",
            alignItems: "center",
            whiteSpace: "nowrap",
            "&[data-time-sizer]::after": {
                content: "attr(data-time-sizer)",
                height: 0,
                visibility: "hidden",
                overflow: "hidden",
                pointerEvents: "none",
                userSelect: "none",
                _coarse: { display: "none" },
            },
        },
        body: { display: "flex", flexDirection: "column", gap: "12px", minWidth: 0 },
        header: { display: "flex", alignItems: "center", gap: "4px" },
        /* The picker's month: a date, in the mono face as the trigger's. */
        heading: { flex: 1, minWidth: 0, fontFamily: "mono", fontVariantNumeric: "tabular-nums" },
        weeks: { display: "flex", flexDirection: "column", gap: "4px", minWidth: 0 },
        week: { display: "flex", alignItems: "center", gap: "10px", padding: "8px", minHeight: "36px", textAlign: "left", textStyle: "mono.sm", borderRadius: "sm", cursor: "pointer",
            "&:hover:not([data-selected])": { background: "bg.subtle" }, "&[data-selected]": { background: "brand.subtle" }, ...planRowFocus, _coarse: { minHeight: "44px" } },
        days: { display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: "2px", minWidth: 0 },
        weekday: { textStyle: "caption.eyebrow", color: "fg.subtle", textAlign: "center", paddingBlock: "4px" },
        day: { position: "relative", minWidth: 0, minHeight: "36px", textStyle: "mono.sm", textAlign: "center", borderRadius: "sm", cursor: "pointer",
            "&[data-outside]": { color: "fg.subtle" }, "&:hover:not([data-selected])": { background: "bg.subtle" }, "&[data-selected]": { background: "brand.subtle", color: "fg" },
            "&[aria-current]": { color: "brand.fg", fontWeight: "semibold" }, ...planRowFocus, _coarse: { minHeight: "44px" } },
        // A host's mark in a day (`dayMarker`): under its number, out of its flow, so a day reads the same with or without one.
        dayMark: { position: "absolute", left: "50%", bottom: "4px", transform: "translateX(-50%)", display: "flex", pointerEvents: "none" },
        choices: { display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "4px" },
        choice: { minWidth: 0, minHeight: "36px", padding: "8px", textStyle: "mono.sm", borderRadius: "sm", cursor: "pointer",
            "&:hover:not([data-selected])": { background: "bg.subtle" }, "&[data-selected]": { background: "brand.subtle" }, ...planRowFocus, _coarse: { minHeight: "44px" } },
        legend: { textStyle: "mono.xs", color: "fg.muted" },
        controls: { paddingTop: "12px", borderTopWidth: "1px", borderColor: "border.subtle" },
        footer: { display: "flex", alignItems: "center", gap: "8px" },
    },
});
