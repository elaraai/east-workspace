/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Optimise slot recipe (#1409; `Optimise Spec.md` §8) — the Elara eye and
 * what a run of the app's optimiser leaves on a builder: the eye button in
 * its toolbar, the banner that says what the run changed, the legend's
 * `Elara change`, and the landing and highlight on the builder's own entries
 * (`src/optimise/`). Every style is here, over the `elara` tokens; the parts
 * set data attributes and geometry only.
 *
 *   - eye: the Elara mark — the ring and the iris as two paths, each its own
 *     colour; the iris's echo, unseen until a run.
 *   - button: an icon-only Default button, 32 × 32 with a 16px mark (`md`),
 *     24 × 24 with 14 (`sm`), or 32 × 28 with 14 in a builder's toolbar row,
 *     whose every control stands 28px (`toolbar`, ruled 23 Oct 2026), or
 *     44 × 44 with 16 in a phone's second row (`row`). Rest:
 *     ring and iris `--ink-2`. Hover: `--paper-2`, the iris
 *     `elara.ink`. Focus: the focus ring. Running (`data-running`): edge and
 *     ring `elara.ink`, iris `elara`, the echo and the halo on the live-pulse
 *     cycle; hovered, the eye hides and Stop shows on `--paper`. No changes
 *     (`data-blink`): one blink, 560ms. Disabled: `--rule` edge, `--ink-5`
 *     mark. Under reduced motion the running state is its colours alone.
 *   - stop: the 11px stop glyph a running eye shows on hover.
 *   - split / splitMore: the eye beside its menu, where the optimiser takes
 *     one decision at a time — one box of two parts, the chevron 16px wide,
 *     28 in a phone's second row.
 *   - choiceTitle / choice / choiceIcons / choiceLabel / choiceDetail: the
 *     menu's head and its entries — the icons of what a run decides in one
 *     52px column, an arrow between two, or the eye; its words; what of it
 *     changes, in the subtle mono at the row's end. The entry it is on has its
 *     icons in the Elara ink. On a phone the menu is a view of its own, headed
 *     by the view.
 *   - entry / entryReason: the eye as an entry of its builder's View, where
 *     the row's floor folds it (ruled 27 Oct 2026, "Into the View menu") —
 *     the View's own `xs` ghost button, the 14px mark before its words: the
 *     iris `elara.ink` under the pointer; running (`data-running`), the mark
 *     `elara.ink` and the iris `elara`, as the eye's are, under the pointer
 *     too; and, while it is off, why — `Read-only` — after its words, in the
 *     subtle mono.
 *   - banner / bannerBox: the result's banner in the frame's banners slot —
 *     the shared banner as every other tone draws it, flush with the frame's
 *     other banners, in the Elara tone (`banner.elara`), fading in over
 *     `--dur-base` and collapsing over it (`data-leaving`: height and
 *     opacity). The mock's inset card and brand-face title are the mock's:
 *     one banner style in a frame (ruled 26 Oct 2026).
 *   - legendItem: the legend's `Elara change` item laid out as the design's
 *     legend item is — its swatch, then its words 8px on — whatever the
 *     builder's footer gives it; a builder's own legend item style goes over it.
 *   - legendSwatch: the legend's `Elara change` — a 14 × 8 swatch of the dirty
 *     fill with the steady ring and glow.
 *   - landing: the builder's main — or, for a builder with no root of its
 *     own around its frame, the frame's root (the Sheet's, through
 *     `BuilderFrame`'s `rootCss`) — over the attributes its entries carry —
 *     `data-op="add|chg|del|from"`, `data-fill="own|cell"`, `data-opn` on a
 *     total — and the run's state on main itself: `data-optimise-landing`
 *     while the result lands (each entry's flare, 1400ms from its cascade
 *     delay, `--optimise-delay`, or the one its builder stages it at),
 *     `data-optimise-coming` before a landing a builder stages, which that
 *     builder's own recipe draws, `data-optimise-lit` for the highlight (the
 *     steady glow, the ghosts), the dirty fill as long as the entries carry
 *     an operation. At the highlight's end the glow fades over 600ms and the
 *     ghosts go. Under reduced motion nothing cascades: the steady highlight
 *     shows at once.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { coarseHitArea } from "../../style/hit-area.js";
import { CONFLICT_RING, CONFLICT_RING_INSET } from "../conflict-ring.js";
import { ELARA_RING, ELARA_RING_INSET } from "../elara-ring.js";

/** The live-pulse cycle the eye's echo and halo run on (§8): 1440ms. */
const PULSE = "calc({durations.slow} * 4)";

/** The steady highlight on an entry a run added or changed, kept for the highlight: the theme's Elara ring. */
const STEADY = ELARA_RING;

/** The same, inset, on a Sheet cell. */
const STEADY_INSET = ELARA_RING_INSET;

/** A ghost — an entry a run removed, or moved from — for the highlight: dashed, the dirty fill, its words `--ink-4`. */
const GHOST = {
    borderStyle: "dashed",
    borderColor: "elara.edge",
    background: "brandTint",
    color: "fg.subtle",
} satisfies SystemStyleObject;

/**
 * The landing and the highlight on a builder's entries (§8, R13–R18): what the `landing` slot draws on a builder's
 * own root, or on its frame's.
 */
const LANDING = {
    // The dirty fill, as long as an entry carries an operation (R16): an entry with its own fill keeps it.
    "& [data-op=add]:not([data-fill=own]), & [data-op=chg]:not([data-fill=own])": { backgroundColor: "brandTint" },
    // The glow fades over 600ms at the highlight's end.
    "& [data-op=add], & [data-op=chg]": { transitionProperty: "box-shadow", transitionDuration: "600ms", transitionTimingFunction: "{easings.out}" },
    "& [data-opn]": { borderRadius: "sm" },
    // The landing: each entry's flare from its cascade delay, by its operation and its fill (§8).
    "&[data-optimise-landing] [data-op]": {
        animationDuration: "1400ms",
        animationTimingFunction: "{easings.out}",
        animationDelay: "var(--optimise-delay, 0ms)",
        animationFillMode: "both",
    },
    "&[data-optimise-landing] [data-op=add]": { animationName: "optimise-land-add" },
    "&[data-optimise-landing] [data-op=chg]": { animationName: "optimise-land-change" },
    "&[data-optimise-landing] [data-op=add][data-fill=own]": { animationName: "optimise-land-add-own" },
    "&[data-optimise-landing] [data-op=chg][data-fill=own]": { animationName: "optimise-land-change-own" },
    "&[data-optimise-landing] [data-op=add][data-fill=cell], &[data-optimise-landing] [data-op=chg][data-fill=cell]": { animationName: "optimise-land-cell" },
    "&[data-optimise-landing] [data-fill=cell] [data-op-value]": { animation: "optimise-value-in 160ms linear var(--optimise-delay, 0ms) both" },
    "&[data-optimise-landing] [data-op=del], &[data-optimise-landing] [data-op=from]": { animationName: "optimise-ghost-out", animationFillMode: "forwards" },
    // A total the result changed flashes the wash once, after the cascade, on its own fill before and after.
    "&[data-optimise-landing] [data-opn]": {
        animationName: "optimise-flash",
        animationDuration: "1400ms",
        animationTimingFunction: "{easings.out}",
        animationDelay: "var(--optimise-delay, 0ms)",
    },
    // The highlight: the steady glow on every add and change, and the ghosts, for 8s (R16).
    "&[data-optimise-lit] [data-op=add], &[data-optimise-lit] [data-op=chg]": { boxShadow: STEADY },
    "&[data-optimise-lit] [data-fill=cell][data-op=add], &[data-optimise-lit] [data-fill=cell][data-op=chg]": { boxShadow: STEADY_INSET },
    // A part holding a conflict keeps its ring over the highlight: the conflict's drawn first, on top.
    "&[data-optimise-lit] [data-op=add][data-conflict], &[data-optimise-lit] [data-op=chg][data-conflict]": { boxShadow: `${CONFLICT_RING}, ${STEADY}` },
    "&[data-optimise-lit] [data-fill=cell][data-op=add][data-conflict], &[data-optimise-lit] [data-fill=cell][data-op=chg][data-conflict]": { boxShadow: `${CONFLICT_RING_INSET}, ${STEADY_INSET}` },
    "&[data-optimise-lit] [data-op=del]": { ...GHOST, textDecoration: "line-through" },
    "&[data-optimise-lit] [data-op=from]": GHOST,
    "&[data-optimise-lit] [data-op=del] *, &[data-optimise-lit] [data-op=from] *": { color: "inherit" },
    // A ghost lives for the highlight alone (R15).
    "&:not([data-optimise-lit]) [data-op=del], &:not([data-optimise-lit]) [data-op=from]": { display: "none" },
    // Reduced motion (R18): no cascade, the steady highlight at once.
    _motionReduce: {
        "&[data-optimise-landing] [data-op], &[data-optimise-landing] [data-opn], &[data-optimise-landing] [data-op-value]": { animation: "none" },
        "& [data-op=add], & [data-op=chg]": { transition: "none" },
    },
} satisfies SystemStyleObject;

export const optimiseSlotRecipe = defineSlotRecipe({
    className: "elara-optimise",
    slots: ["eye", "button", "stop", "split", "splitMore", "choiceTitle", "choice", "choiceIcons", "choiceLabel", "choiceDetail", "entry", "entryReason", "banner", "bannerBox", "legendItem", "legendSwatch", "landing"],
    base: {
        eye: {
            display: "block",
            flex: "none",
            overflow: "visible",
            fill: "currentColor",
            "&[data-eye-size='16']": { width: "16px", height: "16px" },
            "&[data-eye-size='14']": { width: "14px", height: "14px" },
            "& [data-eye-iris], & [data-eye-echo]": { transformBox: "fill-box", transformOrigin: "center" },
            "& [data-eye-echo]": { opacity: 0 },
        },
        button: {
            position: "relative",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flex: "none",
            boxSizing: "border-box",
            padding: "0",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "border.strong",
            borderRadius: "md",
            background: "bg.surface",
            color: "fg.strong",
            cursor: "pointer",
            userSelect: "none",
            ...coarseHitArea(),
            // The mock's: the fill and the edge ease; the mark's colour, the focus ring and the halo change at once.
            transitionProperty: "background, border-color",
            transitionDuration: "{durations.fast}",
            transitionTimingFunction: "{easings.out}",
            _hover: {
                background: "bg.canvas",
                "& [data-eye-iris]": { fill: "elara.ink" },
            },
            _focusVisible: { outline: "none", boxShadow: "{shadows.focus}" },
            "&[data-running]": {
                borderColor: "elara.ink",
                color: "elara.ink",
                animation: `optimise-halo ${PULSE} {easings.out} infinite`,
                "& [data-eye-iris]": { fill: "elara" },
                "& [data-eye-echo]": { fill: "elara", animation: `optimise-echo ${PULSE} {easings.out} infinite` },
                _hover: {
                    background: "bg.surface",
                    "& [data-eye]": { opacity: 0 },
                    "& [data-eye-stop]": { opacity: 1 },
                },
            },
            "&[data-blink] [data-eye-ring], &[data-blink] [data-eye-iris]": {
                transformBox: "view-box",
                transformOrigin: "center",
                animation: "optimise-blink 560ms {easings.inOut} 1",
            },
            _disabled: {
                borderColor: "border.subtle",
                background: "bg.surface",
                color: "fg.faint",
                cursor: "default",
                "& [data-eye-iris]": { fill: "fg.faint" },
                _hover: { background: "bg.surface", "& [data-eye-iris]": { fill: "fg.faint" } },
            },
            // Reduced motion: no echo, no halo — the running state is the colour change alone (R18).
            _motionReduce: {
                "&[data-running]": { animation: "none", "& [data-eye-echo]": { animation: "none", opacity: 0 } },
            },
        },
        stop: {
            position: "absolute",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: "11px",
            lineHeight: 1,
            opacity: 0,
            pointerEvents: "none",
            "& svg": { width: "1em", height: "1em" },
        },
        // The eye beside its menu, one box of two parts, as Save and its chevron are.
        split: {
            display: "inline-flex", alignItems: "stretch", flex: "none", borderRadius: "md",
            "& [data-optimise-button]": { borderTopRightRadius: "0", borderBottomRightRadius: "0" },
            // The focus stands over the edge between them, never under it.
            "& [data-optimise-button]:focus-visible": { position: "relative", zIndex: 1 },
        },
        splitMore: {
            display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "none", boxSizing: "border-box", width: "16px", height: "auto", alignSelf: "stretch", padding: "0",
            borderWidth: "1px", borderLeftWidth: "0", borderStyle: "solid", borderColor: "border.strong", borderTopRightRadius: "md", borderBottomRightRadius: "md",
            background: "bg.surface", color: "fg.muted", cursor: "pointer", transitionProperty: "background, border-color", transitionDuration: "{durations.fast}",
            "& svg": { fontSize: "8px", transform: "translateY(-0.0625em)" },
            _hover: { background: "bg.canvas", color: "fg.strong" },
            "&[data-state=open], &[aria-expanded=true]": { background: "bg.subtle", color: "fg.strong" },
            _focusVisible: { outline: "none", boxShadow: "{shadows.focus}", position: "relative", zIndex: 2 },
            _disabled: { color: "fg.faint", cursor: "default", _hover: { background: "bg.surface", color: "fg.faint" } },
            "[data-running] > &": { borderColor: "elara.ink" },
        },
        // A run in the menu: its icons in a column of one width, its words, and what of it changes at the row's end.
        choice: { gap: "{spacing.3}", minWidth: "300px", "[data-frame-layer-content] &": { minWidth: "0" }, "&[data-highlighted] [data-eye-iris]": { fill: "elara" }, "&[data-highlighted] [data-eye]": { color: "elara.ink" } },
        choiceIcons: {
            display: "inline-flex", alignItems: "center", justifyContent: "flex-start", gap: "5px", flex: "none", width: "52px", color: "fg.muted",
            "& svg:not([data-eye])": { width: "14px", height: "12px" }, "& [data-choice-arrow]": { width: "8px", height: "8px", color: "fg.subtle" },
            "[data-highlighted] > &": { color: "elara.ink" },
        },
        choiceLabel: { flex: "1 1 auto", whiteSpace: "nowrap" },
        choiceDetail: {
            flex: "none", textStyle: "mono.xs", color: "fg.subtle", whiteSpace: "nowrap",
            "[data-frame-layer-content] &": { flex: "0 1 auto", minWidth: "0", whiteSpace: "normal", textAlign: "end" },
        },
        // On a phone the menu is a view of its own, headed with the same words.
        choiceTitle: { "[data-frame-layer-content] &": { display: "none" } },
        // On the View's own button (`xs`, ghost), which lays it out and draws its states: the mark's own colours here — a run
        // out keeps its running colours under the pointer, as its words say Stop.
        entry: {
            gap: "6px",
            "&:hover:not(:disabled):not([data-running]) [data-eye-iris]": { fill: "elara.ink" },
            "&[data-running] [data-eye]": { color: "elara.ink" },
            "&[data-running] [data-eye-iris]": { fill: "elara" },
        },
        entryReason: {
            textStyle: "mono.xs",
            fontWeight: "normal",
            color: "fg.subtle",
        },
        banner: {
            display: "grid",
            gridTemplateRows: "1fr",
            minWidth: "0",
            animation: "optimise-fade-in {durations.normal} {easings.out} both",
            transitionProperty: "grid-template-rows, opacity",
            transitionDuration: "{durations.normal}",
            transitionTimingFunction: "{easings.out}",
            "&[data-leaving]": { gridTemplateRows: "0fr", opacity: 0 },
            // The eye's iris takes `elara`; everything else is the shared banner's own.
            "& [data-banner-mark] [data-eye-iris]": { fill: "elara" },
            _motionReduce: { animation: "none" },
        },
        bannerBox: {
            minHeight: "0",
            minWidth: "0",
            overflow: "hidden",
        },
        legendItem: {
            display: "inline-flex",
            alignItems: "center",
            gap: "{spacing.2}",
            flex: "none",
            whiteSpace: "nowrap",
        },
        legendSwatch: {
            display: "inline-block",
            flex: "none",
            width: "14px",
            height: "8px",
            boxSizing: "border-box",
            borderRadius: "2px",
            background: "brandTint",
            boxShadow: "0 0 0 1px {colors.elara.edge}, 0 0 4px 1px {colors.elara.soft}",
        },
        // On a builder's own root, or on its frame's root for a builder with none around the frame (the Sheet's): never
        // on a wrapper of its own around the frame — a host sizes and measures a builder through the frame's parent,
        // and a wrapper there is either no box at all (`display: contents`) or a box of its own that lays the builder
        // out unlike its peers (the Sheet's grip drag lost its seam to that, #1442).
        landing: LANDING,
    },
    variants: {
        size: {
            md: { button: { width: "32px", height: "32px" } },
            sm: { button: { width: "24px", height: "24px" } },
            toolbar: { button: { width: "32px", height: "28px" } },
            // A phone's second row: the history's 44px squares beside it (`Mobile Builder Frame Spec.md` FR6).
            row: { button: { width: "44px", height: "44px" }, splitMore: { width: "28px", "& svg": { fontSize: "12px" } } },
        },
    },
    defaultVariants: { size: "md" },
});
