/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Plan recipe's NARROW layout (§10 / #570) — below 480px of container width
 * the canvas is a review tool: tabs, the shared ruler and the card list. Its
 * chips are the frame's toolbar's items (#1193).
 *
 * One part of the Plan slot recipe (`../plan.ts`, #817), over semantic tokens
 * and the canvas's geometry variables (e3-ui-components' `plan/geometry.ts`).
 *
 * @packageDocumentation
 */

import type { SystemStyleObject } from "@chakra-ui/react";
import { timeRulerBase } from "../time/axis.js";
import { RULER_BANDS } from "./shell.js";

/** The slots this part styles. */
export const narrowSlots = [
    "narrowRoot", "narrowTabs", "narrowTabCount", "narrowRuler", "narrowRulerTrack",
    "narrowRulerTick", "narrowSection", "narrowSectionTitle", "narrowSectionGo", "narrowScope",
    "narrowScopeTitle", "narrowScopeMeta", "narrowBack", "narrowList", "narrowCard",
    "narrowCardHead", "narrowCardTitle", "narrowCardEnd", "narrowCardSub", "narrowCardBody",
    "narrowRender", "narrowMore", "narrowPending", "narrowEmpty",
] as const;

/** Their base styles. */
export const narrowBase = {
    // ── The narrow layout (§10 / #570) ──────────────────────────────
    // Below 480px of CONTAINER width the Plan is a review tool, not a
    // canvas: grouped cards on the paper-2 page, 52pt rows, 40pt targets,
    // a tab strip at the top of the frame. A row's gutter identity is the
    // card head; its plot (the same kind renderer) is the card body. The
    // list has NO left gutter column, so the shared ruler and every card
    // body share one inset — 12px list padding + 1px card border + 12px
    // body margin — and the bucket columns line up down the page.
    narrowRoot: {
        display: "flex",
        flexDirection: "column",
        // The root is the tab strip's own (`<Tabs.Root asChild>`), whose
        // recipe makes a horizontal root a block, in a rule of its own after
        // this one's — and a block holds no column: in a bounded frame the
        // list ran past it instead of scrolling (#1193). The narrow root's
        // own attribute outranks it.
        "&[data-plan-narrow][data-orientation]": { display: "flex" },
        minWidth: 0,
        background: "bg.panel",
        // A bounded frame: the header (tabs · ruler) stays put
        // and the LIST scrolls inside the frame (see `narrowList`); an
        // unbounded one grows with its list.
        "&[data-plan-fill]": { flex: 1, minHeight: 0 },
    },
    // The tab strip: the column's first item, which keeps its height while
    // the list under it takes what is left and scrolls.
    narrowTabs: { flexShrink: 0 },
    // The plain mono numeral beside a tab label (the spec's "counts":
    // never a tinted pill). It inherits the trigger's ink — active reads
    // ink, inactive muted — and drops the label's tracking.
    narrowTabCount: {
        fontSize: "10px",
        fontWeight: "medium",
        letterSpacing: "0.02em",
        textTransform: "none",
    },
    // The shared ruler — the LIST's sticky first row, in the desktop
    // ruler's vocabulary: the panel surface, a separator per bucket (the
    // same rhythm as the card grids beneath it), a strong bottom rule.
    // Full-bleed across the list's padding, so the rule spans the page
    // while the tick track keeps the card bodies' inset.
    narrowRuler: {
        position: "relative",
        zIndex: 3,
        // The canvas ruler's bands: one of a number's or an ordinal's the ruler's height less its rule (#1638).
        ...RULER_BANDS,
        flexShrink: 0,
        marginX: "-12px",
        background: "bg.panel",
        borderBottomWidth: "1px",
        borderBottomColor: "border.strong",
        overflow: "clip",
        // Sticky ONLY where the list is its own scroll container (a
        // bounded frame) — the desktop ruler's rule too. On an unbounded
        // page the scroll is the host's, and `top: 0` against it slides
        // the axis under whatever app bar the host pins there.
        "[data-plan-fill] &": { position: "sticky", top: 0 },
    },
    // The tick track — inset to the card bodies' inset so the bucket
    // columns line up down the page; each band shares the desktop ruler.
    narrowRulerTrack: {
        position: "absolute",
        top: 0,
        bottom: 0,
        left: "25px",
        right: "25px",
        // The now line behind the labels: each label's paper keeps its words whole, and the line shows on either side.
        "& > [data-ruler-now]": { zIndex: 0 },
    },
    // One bucket: its separator on the right edge (every bucket has one,
    // labelled or not), its label centred over it, whole, on the ruler's
    // paper (`rulerLabel`, the desktop ruler's) — wider than the cell at day
    // resolution, so it may run into the neighbours beside it, which draw
    // none: where the columns are narrower than their labels the ruler draws
    // every k-th (#1269, `data-thinned` on the rest), and the first and the
    // last sit against the track's ends (`data-align`).
    narrowRulerTick: {
        ...timeRulerBase.rulerTick,
        // Each label clear of the rules beside it, on its paper.
        "& > [data-tick-label]": { paddingInline: "4px" },
        // Highlight the now bucket without a chip obscuring neighbouring labels.
        "&[data-now]": { color: "brand.fg", fontWeight: "semibold" },
    },
    // A group's section header on the unscoped Rows tab — the group's
    // band vocabulary (mono uppercase name + meta), a tap scopes to it.
    narrowSection: {
        "--source-gap": "8px",
        "--source-at": "flex-start",
        containerType: "inline-size",
        display: "flex",
        alignItems: "center",
        gap: "8px",
        padding: "8px 4px 0",
        minWidth: 0,
        cursor: "pointer",
        "&:first-of-type": { paddingTop: "2px" },
    },
    narrowSectionTitle: {
        fontFamily: "mono",
        fontSize: "11px",
        fontWeight: "semibold",
        letterSpacing: "0.12em",
        textTransform: "uppercase",
        color: "fg.muted",
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
        minWidth: 0,
    },
    // The section's go mark: Font Awesome's chevron (#1263), the size the
    // text `›` it replaced drew at, and its own width, not Font Awesome's
    // fixed 1.25em.
    narrowSectionGo: {
        "--fa-width": "auto",
        display: "inline-flex",
        fontSize: "10px",
        lineHeight: 1,
        color: "fg.subtle",
    },
    // The Rows tab's scope line — which group's rows these are, and the
    // way back to the group list.
    narrowScope: {
        "--source-gap": "10px",
        "--source-at": "flex-start",
        containerType: "inline-size",
        display: "flex",
        alignItems: "baseline",
        gap: "10px",
        padding: "12px 12px 2px",
        minWidth: 0,
    },
    narrowScopeTitle: {
        fontSize: "15px",
        fontWeight: "semibold",
        color: "fg.default",
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
        minWidth: 0,
    },
    narrowScopeMeta: {
        fontFamily: "mono",
        fontSize: "9.5px",
        fontWeight: "medium",
        letterSpacing: "0.08em",
        textTransform: "uppercase",
        color: "fg.subtle",
        marginLeft: "auto",
        whiteSpace: "nowrap",
        flexShrink: 0,
    },
    narrowBack: {
        fontFamily: "mono",
        fontSize: "10px",
        fontWeight: "semibold",
        letterSpacing: "0.12em",
        textTransform: "uppercase",
        color: "brand.fg",
        background: "transparent",
        border: "none",
        padding: "2px 4px",
        marginLeft: "-4px",
        cursor: "pointer",
        whiteSpace: "nowrap",
        flexShrink: 0,
        _coarse: { minHeight: "40px" },
    },
    narrowList: {
        display: "flex",
        flexDirection: "column",
        gap: "10px",
        // No top padding: the ruler is the first child and sits FLUSH
        // under the tab baseline, its separators meeting the rule the way
        // the desktop ruler meets the toolbar's (a 10px strip of bare page
        // between the rule and the top of the axis lines read as a
        // misalignment, not as breathing room). The list gap then puts
        // 10px between the ruler and the first card.
        padding: "0 12px 14px",
        minWidth: 0,
        // Vertical scroll is the page's; horizontal is the two-finger
        // window pan (§10) — leave it to the pointer handlers.
        touchAction: "pan-y",
        // In a bounded frame the list is what scrolls — the header above
        // it stays put (it used to be the whole root that scrolled, and a
        // flex column with a scrolling root shrank the ruler to 0px). Its
        // insets above and below — the 16px the tab panel draws over the
        // ruler, the 14px under the last card — ride inside what it
        // scrolls, as its first and last children's margins: as padding
        // they floored its height, and a frame short of room (a phone's
        // footer on two lines) ran the list past main (#1194).
        "[data-plan-fill] &": {
            flex: 1, minHeight: 0, overflowY: "auto",
            paddingTop: 0, paddingBottom: 0,
            "& > :first-child": { marginTop: "16px" },
            "& > :last-child": { marginBottom: "14px" },
        },
        // A scrolling flex column must not SHRINK its cards to fit (an
        // `overflow: hidden` card has no content floor, so it collapsed
        // to a sliver instead of overflowing) — they keep their size and
        // the list scrolls.
        "& > *": { flexShrink: 0 },
    },
    // One card — a row's identity over its plot. Selection is the one
    // brand tint; a drilled card wears the brand rule.
    narrowCard: {
        background: "bg.surface",
        borderWidth: "1px",
        borderColor: "border.subtle",
        borderRadius: "8px",
        overflow: "hidden",
        position: "relative",
        cursor: "pointer",
        // A drafted row's card (#880) — the canvas row's marks: the warn wash
        // while a draft of its entry changed it, danger while a check refuses
        // the entry. Before the selection tint, which wins over both.
        "&[data-draft]": { background: "color-mix(in oklch, {colors.status.warn} 8%, {colors.bg.surface})" },
        "&[data-invalid]": { background: "color-mix(in oklch, {colors.status.neg} 8%, {colors.bg.surface})" },
        "&[data-selected]": { background: "{colors.brandTint}", borderColor: "color-mix(in srgb, {colors.brand.solid} 40%, {colors.border.subtle})" },
        "&[data-expanded]": { borderColor: "brand.solid" },
        // A drilled card's gutter body: under its head, inset as the head's words are.
        "& > [data-plan-expandgutter]": { marginX: "12px", marginBottom: "8px" },
    },
    // A loaded row's source's tag stands beside its title and its meta, in what they leave (`sourceRoom`,
    // east-workspace#2079), up to half the head.
    narrowCardHead: {
        "--source-gap": "8px",
        "--source-at": "flex-start",
        containerType: "inline-size",
        display: "flex",
        alignItems: "center",
        gap: "8px",
        padding: "10px 12px 6px",
        minHeight: "40px",
        minWidth: 0,
    },
    narrowCardTitle: {
        fontSize: "13px",
        fontWeight: "semibold",
        color: "fg.default",
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
        minWidth: 0,
        // Mono row-id treatment (`.nm.id`), and the group strip's name.
        "&[data-id]": { fontFamily: "mono", fontSize: "12px", letterSpacing: "0.02em" },
        "&[data-group]": { fontFamily: "mono", fontSize: "11px", letterSpacing: "0.12em", textTransform: "uppercase", color: "fg.muted" },
    },
    // A card head's end — and a section header's: its status and its value, at the end of the line, never giving way.
    narrowCardEnd: {
        display: "flex",
        alignItems: "center",
        gap: "6px",
        marginLeft: "auto",
        flexShrink: 0,
    },
    narrowCardSub: {
        fontFamily: "mono",
        fontSize: "9.5px",
        fontWeight: "medium",
        color: "fg.subtle",
        padding: "0 12px 6px",
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
    },
    // The plot cell of a card — the row's kind renderer positions its
    // marks absolutely inside, exactly as in the desktop plot cell.
    narrowCardBody: {
        position: "relative",
        margin: "0 12px 10px",
        overflow: "hidden",
        minWidth: 0,
    },
    // A drilled card's render region (§10: ~148pt in place).
    narrowRender: {
        position: "relative",
        margin: "0 12px 10px",
        overflow: "hidden",
        animation: "plan-settle-in 0.22s ease-out 0.3s backwards",
        "@media (prefers-reduced-motion: reduce)": { animation: "none" },
    },
    // `9 MORE GROUPS · 378 ROWS` — the load-more card.
    narrowMore: {
        fontFamily: "mono",
        fontSize: "10px",
        fontWeight: "semibold",
        letterSpacing: "0.1em",
        textTransform: "uppercase",
        color: "fg.muted",
        background: "bg.surface",
        borderWidth: "1px",
        borderStyle: "dashed",
        borderColor: "border.strong",
        borderRadius: "8px",
        padding: "14px 12px",
        textAlign: "center",
        cursor: "pointer",
        width: "100%",
        _coarse: { minHeight: "44px" },
        "&:hover": { color: "fg.default" },
    },
    // A paged source's tail in list form (#1398, CL2): placeholder cards at a
    // row card's height, spaced as the list spaces its cards — what scrolling
    // into view demands the next window with. Its failed window's card holds
    // the failed line in its head.
    narrowPending: {
        display: "flex",
        flexDirection: "column",
        gap: "10px",
        minWidth: 0,
    },
    narrowEmpty: {
        fontFamily: "mono",
        fontSize: "10px",
        letterSpacing: "0.08em",
        textTransform: "uppercase",
        color: "fg.subtle",
        padding: "24px 12px",
        textAlign: "center",
    },
} satisfies Record<(typeof narrowSlots)[number], SystemStyleObject>;
