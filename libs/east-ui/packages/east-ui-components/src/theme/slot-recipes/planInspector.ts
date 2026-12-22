/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Plan inspector slot recipe — the layout of the Plan's inspector pane
 * (#1197, `Plan Builder Spec.md` §8, §9.8, PB38–PB41): what is selected on
 * the canvas, in sections padded 16px and ruled off one from the next, as the
 * Sheet's and Studio's inspectors' are.
 *
 * One event: its head — its kind's icon tile beside its kind, its title, when
 * it runs and its status — then its facts (where it is, when, its lane, its
 * state and its quantity), its fields or its kind's own UI, and its gestures.
 * Several: how many, each kind's count, the list, and the bulk edit. A row:
 * its resource's name and line, its events in the window, and its measures at
 * the bucket a click on it named. Nothing: the window's counts and three
 * hints. The edit controls sit in one fieldset, disabled while the event kinds
 * take no edit (#1194). Under one event's head, and a row's, the overlaps
 * banner (#1198): the shared `Banner` in its guard tone, a line per event the
 * event overlaps — or per pair on the row — each a button that selects it.
 * Under it, an event's refusals holding Save (#1525): the `Banner` in its
 * warning tone; and that it is locked (#1541, U9): the `Banner` in its neutral
 * tone, a row a load wrote saying so too (east-workspace#2079).
 *
 * The parts it lays out as the Sheet's inspector does are the inspector's
 * shared parts (`inspector.ts`); this adds the Plan's own. Its words take the
 * theme's text styles, its controls are the shared `button`, its form is
 * `fieldForm`'s. The pane — its collapse control and its rail — is the Dock's.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { INSPECTOR_SECTION, INSPECTOR_STATUS, inspectorBase, inspectorSlots } from "./inspector.js";

export const planInspectorSlotRecipe = defineSlotRecipe({
    className: "elara-plan-inspector",
    slots: [
        ...inspectorSlots,
        "headRow", "kindTile", "headText", "when", "status",
        "facts", "factLabel", "factValue",
        "list", "listItem", "listText", "listTitle", "listWhen",
        "shift", "edits", "custom", "measures",
        "overlaps", "overlapList", "overlapLine", "overlapItem", "overlapWhen", "overlapTitle", "refusals", "locked", "notice",
    ],
    base: {
        ...inspectorBase,
        /* Nothing selected: the window's counts, two to a line. */
        stats: { ...inspectorBase.stats, gridTemplateColumns: "repeat(2, minmax(0, 1fr))" },
        /* One event's head: its kind's tile beside its kind, its title, when it runs and its status. */
        headRow: { display: "flex", alignItems: "flex-start", gap: "{spacing.3}", minWidth: 0 },
        kindTile: {
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: "0",
            width: "30px",
            height: "30px",
            borderRadius: "{radii.sm}",
            background: "bg.subtle",
            color: "fg.muted",
            fontSize: "12px",
        },
        headText: { flex: "1", minWidth: 0, display: "flex", flexDirection: "column", gap: "3px" },
        /* When an event runs: its lines balanced, so a line too narrow for it breaks after its day, its times
         * (`06:00–14:00`) whole on the next — never after their dash. Each place a time is said does so. */
        when: { textStyle: "mono.xs", color: "fg.muted", overflowWrap: "anywhere", textWrap: "balance" },
        /* An event's status, in its tone — open, as a tentative status draws, when it is a ring. */
        status: INSPECTOR_STATUS,
        /* Its facts: each its label beside its value. */
        facts: {
            ...INSPECTOR_SECTION,
            display: "grid",
            gridTemplateColumns: "max-content minmax(0, 1fr)",
            alignItems: "baseline",
            columnGap: "{spacing.3}",
            rowGap: "{spacing.2}",
            margin: "0",
        },
        factLabel: { textStyle: "caption.eyebrow" },
        /* A value an issue gone to gives the keyboard — a field a role reads, which no control edits here — ringed as an
         * overlap's line is. */
        factValue: {
            textStyle: "body.sm", color: "fg", margin: "0", minWidth: 0, overflowWrap: "anywhere",
            _focusVisible: { outline: "2px solid", outlineColor: "border.focus", outlineOffset: "2px" },
        },
        /* Several events: each its kind's icon, its title and when it runs, and a loaded one's source's tag at its end
         * (east-workspace#2079). */
        list: { ...INSPECTOR_SECTION, gap: "{spacing.2}", margin: "0", listStyle: "none" },
        listItem: { display: "flex", alignItems: "flex-start", gap: "{spacing.2}", minWidth: 0, "& > svg": { marginTop: "3px", fontSize: "11px", color: "fg.muted" },
            "& > [data-slot=sourceTag]": { marginTop: "2px", maxWidth: "40%" } },
        listText: { flex: "1", minWidth: 0, display: "flex", flexDirection: "column", gap: "1px" },
        listTitle: { textStyle: "body.sm", color: "fg", overflowWrap: "anywhere" },
        listWhen: { textStyle: "mono.xs", color: "fg.muted", textWrap: "balance" },
        /* The bulk edit's shift in time: its four steps. */
        shift: { display: "flex", flexWrap: "wrap", gap: "{spacing.1}" },
        /* The edit controls' fieldset: no frame of its own. */
        edits: { border: "0", padding: "0", margin: "0", minWidth: 0, display: "flex", flexDirection: "column" },
        /* The kind's own inspector, in place of its form. */
        custom: { display: "flex", flexDirection: "column", gap: "{spacing.2}", minWidth: 0 },
        /* A row's measures at the bucket a click named. */
        measures: { ...INSPECTOR_SECTION, gap: "{spacing.2}" },
        /* The overlaps banner (#1198, the Calendar's §8): its section padded 12px 16px. */
        overlaps: { ...INSPECTOR_SECTION, paddingY: "{spacing.3}" },
        /* Its lines, under the banner's title. */
        overlapList: { display: "flex", flexDirection: "column", gap: "{spacing.1}", margin: "0", padding: "0", paddingTop: "{spacing.1}", listStyle: "none" },
        overlapLine: { display: "flex", minWidth: 0 },
        /* A line: when, and what under it, each the line's width — the pane has
         * no room for both side by side, where the names stood a letter to a
         * line beside the time — a button that selects it. On a coarse pointer
         * each is a 44px row, as the lines stack (#346). */
        overlapItem: {
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-start",
            gap: "2px",
            minWidth: 0,
            padding: "0",
            border: "0",
            background: "transparent",
            textAlign: "start",
            cursor: "pointer",
            textStyle: "body.sm",
            color: "fg.strong",
            _hover: { color: "fg" },
            _focusVisible: { outline: "2px solid", outlineColor: "border.focus", outlineOffset: "2px" },
            _coarse: { minHeight: "44px", justifyContent: "center" },
        },
        overlapWhen: { textStyle: "mono.xs", color: "fg.muted", textWrap: "balance" },
        /* Its names wrap between words; a word wider than the whole line breaks. */
        overlapTitle: {
            maxWidth: "100%",
            overflowWrap: "anywhere",
            textDecoration: "underline",
            textDecorationColor: "border.strong",
            textUnderlineOffset: "2px",
        },
        /* An event's refusals holding Save (#1525): their banner's section, padded as the overlaps banner's. */
        refusals: { ...INSPECTOR_SECTION, paddingY: "{spacing.3}" },
        /* That an event or a row is locked (#1541, U9), or how many of several are: its banner's section, padded the same. */
        locked: { ...INSPECTOR_SECTION, paddingY: "{spacing.3}" },
        /* The inspector's "not counted" notice (#1039, #1818): its section padded 12px 16px, ruled off from the next. */
        notice: { ...INSPECTOR_SECTION, paddingY: "{spacing.3}", textStyle: "body.sm", color: "fg.muted", textWrap: "pretty" },
    },
});
