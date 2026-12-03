/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Studio publish slot recipe — the in-place preview stage (inside the shared
 * `BuilderFrame`, whose toolbar holds `Desktop · Tablet · Mobile` via the
 * shared `seg` recipe, `Exit preview` and `Publish…` via `button`), and the
 * `Publish…` popover's body (inside the shared `SliceEditPopover` /
 * `sliceEdit` slot recipe): where the page stands and its versions, its change
 * list, its environment / audience / rollout summary, and any write refusal.
 *
 * All surrounding chrome (toolbar, segmented device switcher, popover frame,
 * buttons) reuses the shared `builderFrame`, `seg`, `sliceEdit`, and `button`
 * recipes rather than restyling them here.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";

/** Mono caps — the page's eyebrow and the publish facts' labels. */
const CAPS = {
    fontFamily: "mono",
    fontWeight: "600",
    textTransform: "uppercase",
} as const;

export const studioPublishSlotRecipe = defineSlotRecipe({
    className: "elara-studio-publish",
    slots: [
        "main", "room", "head", "eyebrow", "title", "frame",
        "popover", "state", "stateTitle", "stateSub", "stateVersion",
        "count", "list", "change", "sign", "changeText", "changeLine", "changeName", "changeDetail",
        "facts", "fact", "factLabel", "factValue", "refusal",
    ],
    base: {
        /* The preview stage inside BuilderFrame's main: its scrollbar's room is
           kept whether it scrolls or not so scaling a wider device width never
           oscillates as a scrollbar appears or disappears. */
        main: {
            flex: "1",
            display: "flex",
            flexDirection: "column",
            height: "100%",
            minWidth: "0",
            minHeight: "0",
            overflowY: "auto",
            scrollbarGutter: "stable",
            paddingX: "28px",
            paddingY: "{spacing.6}",
            background: "bg.panel",
        },
        /* Measures the room the page has, and stretches with it so a short page fills the frame's height. */
        room: {
            flex: "1 0 auto",
            display: "flex",
            flexDirection: "column",
            minWidth: "0",
        },
        head: { flex: "none", display: "flex", flexDirection: "column", gap: "{spacing.1}" },
        eyebrow: { ...CAPS, fontSize: "{fontSizes.label.sm}", letterSpacing: "{letterSpacings.wider2}", color: "link" },
        title: {
            fontFamily: "heading",
            fontSize: "{fontSizes.title.xl}",
            fontWeight: "700",
            letterSpacing: "{letterSpacings.tight}",
            lineHeight: "1.1",
            color: "fg",
        },
        /* The page's head and the page, together the device's width, centred in a wider panel. */
        frame: { flex: "1 0 auto", display: "flex", flexDirection: "column", gap: "{spacing.4}", marginInline: "auto" },

        /* --- Publish popover body (inside SliceEditPopover) --- */
        popover: {
            display: "flex",
            flexDirection: "column",
            gap: "{spacing.3}",
            minWidth: "0",
        },
        /* Where the page stands, over the version it replaces and the one it becomes. */
        state: { display: "flex", flexDirection: "column", gap: "{spacing.1}", minWidth: "0" },
        stateTitle: {
            fontFamily: "heading",
            fontSize: "{fontSizes.title.sm}",
            fontWeight: "700",
            letterSpacing: "{letterSpacings.snug}",
            lineHeight: "{lineHeights.tight}",
            color: "fg",
        },
        stateSub: { fontFamily: "mono", fontSize: "{fontSizes.label.lg}", color: "fg.subtle" },
        stateVersion: { fontWeight: "600", color: "link" },
        /* How many changes since the live version (or first version / none). */
        count: {
            ...CAPS,
            fontSize: "{fontSizes.label.sm}",
            letterSpacing: "{letterSpacings.label}",
            color: "fg.muted",
        },
        /* The change list inside the popover body. */
        list: {
            display: "flex",
            flexDirection: "column",
            gap: "{spacing.2}",
            margin: "0",
            padding: "0",
            listStyle: "none",
        },
        /* One change: its sign, its words, its detail. */
        change: {
            display: "grid",
            gridTemplateColumns: "16px minmax(0, 1fr)",
            gap: "{spacing.2}",
            minWidth: "0",
        },
        /* The sign: Font Awesome's plus, minus or plus-minus (#1263), in its tone's ink. */
        sign: {
            "--fa-width": "auto",
            fontSize: "{fontSizes.body}",
            lineHeight: "{lineHeights.snug}",
            color: "link",
            "&[data-sign=added]": { color: "fg.success" },
            "&[data-sign=removed]": { color: "fg.danger" },
        },
        changeText: { display: "flex", flexDirection: "column", gap: "2px", minWidth: "0" },
        changeLine: { fontSize: "{fontSizes.body}", lineHeight: "{lineHeights.snug}", color: "fg.strong", overflowWrap: "anywhere" },
        changeName: { fontWeight: "600", color: "fg" },
        changeDetail: { fontFamily: "mono", fontSize: "{fontSizes.label.md}", color: "fg.subtle", overflowWrap: "anywhere" },
        /* Env, audience, and rollout — a compact key-value block under a hairline. */
        facts: {
            display: "flex",
            flexDirection: "column",
            gap: "{spacing.1}",
            paddingTop: "{spacing.2}",
            borderTopWidth: "1px",
            borderTopColor: "border.subtle",
            minWidth: "0",
        },
        fact: {
            display: "grid",
            gridTemplateColumns: "80px minmax(0, 1fr)",
            columnGap: "{spacing.2}",
            alignItems: "baseline",
            minWidth: "0",
        },
        factLabel: { ...CAPS, fontSize: "{fontSizes.label.sm}", letterSpacing: "{letterSpacings.label}", color: "fg.subtle" },
        factValue: { fontFamily: "mono", fontSize: "{fontSizes.label.lg}", color: "fg", overflowWrap: "anywhere" },
        /* What refused the drafts' apply, or the publish. */
        refusal: { fontFamily: "mono", fontSize: "{fontSizes.label.lg}", lineHeight: "{lineHeights.snug}", color: "fg.danger" },
    },
});
