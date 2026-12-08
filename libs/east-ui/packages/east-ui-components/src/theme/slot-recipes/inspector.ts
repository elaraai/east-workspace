/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The inspector's shared parts (#1188, #1197, #1250) — what the Sheet's
 * inspector (`sheetInspector`), the Plan's (`planInspector`) and the
 * Flowchart's (`flowchartInspector`) lay out alike: the
 * body's sections, padded 16px and ruled off one from the next, as Studio's
 * inspector's are; the head of what is selected, its eyebrow, its name and
 * its marks — the view's home, where the keyboard lands as the control it was
 * on goes with the view (#1398), its ring the inset focus ring; a draft's
 * chip; a head drawn as a band that pins (`PinnedBand`, the designer's Details
 * steps card, 8 Dec 2026) — the eyebrow, its marks and, where a view offers
 * them, the steps to the row before and after at its end, then the title under
 * it — and the root that grows with what it holds where it holds one, so the
 * band pins down the whole of it; a section's head;
 * the fields; the gestures; the summary of several;
 * the counts and the hints of nothing selected; an empty state; a view, or an
 * empty state, ringed as its own home where it has no head; and the
 * region around a view that keeps the keyboard, no box of its own. Each
 * recipe spreads them under its own slots, beside its own parts.
 *
 * Only the layout is the inspector's own: its words take the theme's text
 * styles, its controls are the shared `button` and `iconButton`, and its form
 * is `fieldForm`'s. The pane — its tab row, its collapse control and its rail
 * — is the Dock's.
 *
 * @packageDocumentation
 */

import type { SystemStyleObject } from "@chakra-ui/react";

// `satisfies`, not an annotation: the recipes spread these into their base
// objects, and a `SystemStyleObject`-typed value would carry that whole type
// into each slot's inferred type — too large for declaration emit.

/** One of the body's sections, ruled off from the next. */
export const INSPECTOR_SECTION = {
    display: "flex",
    flexDirection: "column",
    padding: "{spacing.4}",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "border.subtle",
    minWidth: 0,
} as const satisfies SystemStyleObject;

/** A draft's chip's height: its line — the caption tier's size at the normal line height — its padding and its rule. */
const CHIP_HEIGHT = "calc({fontSizes.label.sm} * {lineHeights.normal} + 4px)";

/** The slots the shared parts style. */
export const inspectorSlots = [
    "root", "home", "head", "eyebrow", "bandMarks", "steps", "headTitle", "name", "marks", "chip", "sectionHead", "fields", "actions", "bulk", "summary",
    "stats", "stat", "statValue", "statLabel", "hints", "hint", "empty", "emptyTitle", "emptyHint",
] as const;

/** Their base styles. */
export const inspectorBase = {
    /* A view — the view's home where it has no head (the Plan's Nothing selected, #1398), focused by script and ringed
     * inside its box. */
    root: {
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        background: "bg.surface",
        _focusVisible: { outline: "none", boxShadow: "{shadows.focusInset}" },
        /* Holding a head's band that pins: as tall as what it holds, so the band, which pins within it, pins down the whole
         * of it — not only the body's first screen. */
        "&:has(> [data-pinned-band])": { flex: "1 0 auto" },
    },
    /* The region around a view that keeps the keyboard as the control it is on goes: no box of its own, its view laid out
     * as though it were not there. */
    home: { display: "contents" },
    /* What is selected: its name, and its marks — the view's home, focused by script, ringed inside its rules. */
    head: { ...INSPECTOR_SECTION, gap: "5px", _focusVisible: { outline: "none", boxShadow: "{shadows.focusInset}" } },
    /* The eyebrow — the field label's type, mono 11/600 in `--ink-4` — which a head's band draws on one line, cut at a whole
     * word where the band is short of room. */
    eyebrow: { textStyle: "caption.eyebrow", minWidth: 0 },
    /* A head's band's marks, after its eyebrow — a draft's chip, a lock, what the host adds: on the band, which keeps their
     * row at its own height, so a chip arriving with its first edit moves nothing (#1584). */
    bandMarks: {
        display: "flex",
        alignItems: "center",
        flex: "none",
        gap: "6px",
        "&:empty": { display: "none" },
    },
    /* The steps to the row before and after (the designer's Details steps card, 8 Dec 2026): two of the shared small ghost
     * icon buttons (24, their chevrons 14), 4 apart at the band's end, the last one's edge on its padding; off where no row
     * stands that way (`aria-disabled`, so the keyboard stays on it) — in `--ink-5`, with no hover. */
    steps: {
        display: "flex",
        alignItems: "center",
        flex: "none",
        gap: "{spacing.1}",
        marginInlineStart: "auto",
        "& > button[aria-disabled=true]": { color: "fg.faint", opacity: 1, cursor: "default", _hover: { background: "transparent", color: "fg.faint" } },
    },
    /* The title under a head's band: DM Sans 18/600 on a 24 line — the design system's h3 — padded 0 16, 12 under it, then
     * the rule: the band's 36 and its 37, 73 in all. Named apart from a builder's own `title`: the Roster and the Calendar
     * draw their inspectors with these parts spread over their own styles, and theirs is a line's label. */
    headTitle: {
        textStyle: "h3",
        lineHeight: "24px",
        flexShrink: 0,
        minWidth: 0,
        paddingX: "{spacing.4}",
        paddingBottom: "{spacing.3}",
        borderBottomWidth: "1px",
        borderBottomStyle: "solid",
        borderBottomColor: "border.subtle",
        overflowWrap: "anywhere",
    },
    name: { textStyle: "title.card.md", color: "fg", overflowWrap: "anywhere" },
    /* Its marks — a draft's chip, a lock — gone while it holds none; but a view that takes edits (`data-writes`) keeps
     * their row, a chip tall (#1584): a chip arriving with its first edit moves nothing under it, never the control just
     * pressed, and a view no edit reaches has no empty row. */
    marks: {
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: "6px",
        "&:empty:not([data-writes])": { display: "none" },
        "&[data-writes]": { minHeight: CHIP_HEIGHT },
    },
    /* A draft's chip: Pending (changed since the record held it), New (never applied) — its line set, so its row is kept
     * at its height. */
    chip: {
        textStyle: "mono.xs",
        lineHeight: "{lineHeights.normal}",
        display: "inline-flex",
        alignItems: "center",
        paddingX: "6px",
        paddingY: "1px",
        borderRadius: "{radii.sm}",
        borderWidth: "1px",
        borderStyle: "solid",
        letterSpacing: "0.06em",
        textTransform: "uppercase",
        "&[data-state=pending]": { background: "brandTint", borderColor: "brandTint", color: "brand.solid" },
        "&[data-state=new]": { background: "bg.subtle", borderColor: "border.strong", color: "fg.strong" },
    },
    sectionHead: { textStyle: "caption.eyebrow" },
    /* Its fields: the form. */
    fields: { ...INSPECTOR_SECTION, gap: "{spacing.3}" },
    /* Its gestures. */
    actions: {
        display: "flex",
        flexWrap: "wrap",
        gap: "{spacing.2}",
        padding: "{spacing.4}",
        /* A disabled gesture wrapped in a span for its tooltip (#1815): the span takes the hover, the disabled button lets it through. */
        "& > [data-inspector-disabled]": { display: "inline-flex", cursor: "not-allowed" },
        "& > [data-inspector-disabled] > button:disabled": { pointerEvents: "none" },
        /* In a card of the phone's Roster, which pads its own: on the line of the card's words. */
        "[data-roster-proposal] > &": { padding: "0" },
    },
    /* Several selected: how many, and an edit across them. */
    bulk: { ...INSPECTOR_SECTION, gap: "{spacing.3}" },
    summary: { textStyle: "title.card.md", color: "fg" },
    /* Nothing selected: the counts, and what to do. */
    stats: {
        ...INSPECTOR_SECTION,
        display: "grid",
        gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
        gap: "{spacing.3}",
    },
    stat: { display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 },
    statValue: { textStyle: "num", color: "fg" },
    statLabel: { textStyle: "caption.eyebrow" },
    hints: {
        display: "flex",
        flexDirection: "column",
        gap: "{spacing.2}",
        margin: "0",
        padding: "{spacing.4}",
    },
    hint: { textStyle: "body.sm", color: "fg.muted", textWrap: "pretty" },
    /* An empty state — the view's home where it has no head (the Calendar's Nothing selected, #1398), focused by script and
     * ringed inside its box. */
    empty: {
        flex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "{spacing.2}",
        padding: "{spacing.6}",
        textAlign: "center",
        _focusVisible: { outline: "none", boxShadow: "{shadows.focusInset}" },
    },
    emptyTitle: { textStyle: "caption.eyebrow" },
    emptyHint: { textStyle: "body.sm", maxWidth: "220px", color: "fg.muted", textWrap: "pretty" },
} satisfies Record<(typeof inspectorSlots)[number], SystemStyleObject>;

/** A schedule status badge shared by Plan and Calendar inspectors. */
export const INSPECTOR_STATUS = {
    ...inspectorBase.chip,
    fontWeight: "semibold",
    borderColor: "transparent",
    whiteSpace: "nowrap",
    "&[data-tone=success]": { background: "bg.success.subtle", color: "fg.success" },
    "&[data-tone=warning]": { background: "bg.warning.subtle", color: "fg.warning" },
    "&[data-tone=danger]": { background: "bg.danger.subtle", color: "fg.danger" },
    "&[data-tone=info]": { background: "bg.brand.subtle", color: "brand.fg" },
    "&[data-tone=neutral]": { background: "bg.subtle", color: "fg.muted" },
    "&[data-ring]": { background: "transparent", boxShadow: "inset 0 0 0 1px currentColor" },
} as const satisfies SystemStyleObject;
