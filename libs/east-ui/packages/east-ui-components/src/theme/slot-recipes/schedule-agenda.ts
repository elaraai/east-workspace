/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/**
 * The Calendar's, the Roster's and the Allocation's narrow layout (#1333): a
 * phone's main as a list of explicit-action cards, each its head — its title
 * over its lines, one button — and its actions. Each builder names these parts
 * in its own recipe, as the footer's rail is named (the Allocation's `card` is
 * its Timeline's booking).
 */
import { planElementConflict, planElementDrafted, planElementFocus, planElementSelected } from "./plan/focus.js";
import { timeHeaderText } from "./time/axis.js";

/** The list: 12px in, its groups 16px apart, on the panel. */
export const scheduleAgenda = { minWidth: 0, padding: "12px", background: "bg.panel", display: "flex", flexDirection: "column", gap: "16px" } as const;
/** A group of cards — a day's, a band's — 8px apart. */
export const scheduleAgendaGroup = { display: "flex", flexDirection: "column", gap: "8px", minWidth: 0 } as const;
/** A group's heading: the time header's caption. */
export const scheduleAgendaHead = { ...timeHeaderText } as const;
/** A card: 12px in on the surface, in the subtle rule, its parts 8px apart; drafted, selected, focused and holding a conflict as every builder's marks are. */
export const scheduleCard = {
    ...planElementDrafted, ...planElementSelected, ...planElementFocus, ...planElementConflict, minWidth: 0, padding: "12px", borderWidth: "1px", borderColor: "border.subtle",
    borderRadius: "sm", background: "bg.surface", display: "flex", flexDirection: "column", gap: "8px",
} as const;
/** A card's head: its title over its lines, 4px apart, one button that selects what the card is. Its source's tag stands as wide as its words. */
export const scheduleCardHead = { "& > [data-slot=sourceTag]": { alignSelf: "flex-start", maxWidth: "100%" }, minWidth: 0, display: "flex", flexDirection: "column", gap: "4px", textAlign: "left", justifyContent: "center", "[data-phone] &": { _coarse: { minHeight: "44px" } } } as const;
/** A card's title, the row's title, wrapping where it must. */
export const scheduleCardTitle = { textStyle: "title.row", overflowWrap: "anywhere", minWidth: 0 } as const;
/** A card's title led by its colour's swatch (east-workspace#2172), 8px before it: on the middle of the title's first line, wherever it wraps. */
export const scheduleCardTitleRow = {
    textStyle: "title.row", display: "flex", alignItems: "flex-start", gap: "8px", minWidth: 0, "& > [data-item-swatch]": { marginTop: "calc((1lh - 9px) / 2)" },
} as const;
/** A card's actions, 8px apart, wrapping onto a second row on a narrow card. */
export const scheduleCardActions = { display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" } as const;
