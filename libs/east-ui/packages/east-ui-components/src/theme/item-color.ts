/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * How an item of a builder wears the colour Colour by gives it: the fragments
 * the `itemColor` recipe is made of, and a builder's own recipe spreads where
 * its item is none of that recipe's parts — a Plan's bar, whose fill says how
 * sure its job is.
 *
 * The renderer sets what each item's colour is (e3-ui-components'
 * `shared/color/look.ts`), and nothing else of it:
 *
 * | Set on the item | What it says |
 * |---|---|
 * | `data-item-color="value"` | It has a value's colour: a fill mixed from `--item-hue`. |
 * | `data-item-color="step"` | It has a number's step: filled with `--item-fill`, its words in `--item-ink`. |
 * | `data-item-color="held"` | Its state fills it: no fill of its own, and its swatch alone shows the colour. |
 * | `data-item-color="unset"` | It has no value: drawn as with no colouring on, but where a builder says otherwise. |
 * | `data-item-line="own"` | Its line is in the colour itself: a value's, or an app's own range's. |
 * | `data-item-line="brand"` | Its line is `brandPressed`, a strip of paper inside it: the heat ramp's, and orange and blue's around a middle. |
 * | `--item-hue` | The colour, whole: a value's, or a step's. |
 * | `--item-fill` | A step's fill. |
 * | `--item-ink` | The ink of the words on a step's fill. |
 * | `--item-line` | The colour of its line. |
 * | `--item-dim` | How strongly it shows while the legend holds a colour up: 1 for that colour's items, else 0.22. |
 *
 * And the builder's recipe sets, where the item needs it:
 *
 * | Set by the builder's recipe | What it says |
 * |---|---|
 * | `--item-paper` | The paper the item stands on, which its fill is mixed into: `bg.surface` unless set. |
 * | `--item-rest` | How strongly it shows at rest, where that is not 1, which dimming is taken of. |
 * | `data-item-ground` on a part in it | The part has a ground of its own — a badge, a knockout — and keeps its own ink. It hides what is under it: a status tint does not, so its recipe spreads {@link itemGroundOf}. |
 *
 * Every builder's state outranks its colour: an outline, a dash, a ring, a
 * glow and a strike are untouched, and an item a state fills is `held`.
 *
 * @packageDocumentation
 */

import type { SystemStyleObject } from "@chakra-ui/react";

// `satisfies`, not an annotation: a builder's recipe spreads these into its own, and a `SystemStyleObject`-typed value
// would carry that whole type into each part's inferred one (`slot-recipes/plan/focus.ts`).

/** How much of a value's colour an item's fill holds, in percent: under a swatch, in a number's cell, and the most any fill does. */
export const ITEM_SHARE = { light: 12, cell: 32, strong: 48 } as const;

/** A share of a value's colour in the item's paper: what its builder's recipe says it stands on, else `bg.surface`. */
const inPaper = (share: number) => `color-mix(in oklch, var(--item-hue) ${share}%, var(--item-paper, {colors.bg.surface}))`;

/** Every word in an item, but in a part with a ground of its own. */
const WORDS = "& *:not([data-item-ground], [data-item-ground] *)";

/** A colour that says something is printed as it is seen, where a browser leaves fills out of a print: its words' ink is chosen for its fill. */
const AS_SEEN = { printColorAdjust: "exact" } as const;

/**
 * The light fill, for an item marked `data-item-color="value"`: 12% of its
 * colour in its paper. Its quietest ink steps up to the muted one, and a
 * warning's, a danger's and a note's towards `fg`, so each holds 4.5:1 on any
 * colour's fill in `bg.surface` and in `bg.panel`, in both themes.
 */
export const ITEM_LIGHT_FILL = {
    "&[data-item-color=value]": {
        backgroundColor: inPaper(ITEM_SHARE.light),
        ...AS_SEEN,
        "--chakra-colors-fg-subtle": "var(--chakra-colors-fg-muted)",
        "--chakra-colors-fg-warning": "color-mix(in srgb, {colors.status.warn} 68%, {colors.fg})",
        "--chakra-colors-fg-danger": "color-mix(in srgb, {colors.status.neg} 82%, {colors.fg})",
        "--chakra-colors-fg-info": "color-mix(in srgb, {colors.status.info} 88%, {colors.fg})",
    },
} satisfies SystemStyleObject;

/**
 * A stronger fill, for an item marked `data-item-color="value"`: a share of its
 * colour in its paper, every word on it `fg`.
 *
 * @param share - How much of the colour it holds, in percent: 48, {@link ITEM_SHARE}'s `strong`, at most
 * @returns The styles
 */
export function itemStrongFill(share: number) {
    return {
        "&[data-item-color=value]": { backgroundColor: inPaper(share), ...AS_SEEN, color: "fg", [WORDS]: { color: "inherit !important" } },
    } satisfies SystemStyleObject;
}

/** A number's step, for an item marked `data-item-color="step"`: its fill, and every word in the ink that holds on it. */
export const ITEM_STEP_FILL = {
    "&[data-item-color=step]": { backgroundColor: "var(--item-fill)", ...AS_SEEN, color: "var(--item-ink)", [WORDS]: { color: "inherit !important" } },
} satisfies SystemStyleObject;

/**
 * The ground of a part marked `data-item-ground` whose own is a status tint (`bg.warning.subtle` and its kin). Those
 * are see-through, so on a coloured item its ink would stand on the item's colour: the tint is laid on paper here, and
 * reads as it does on an item with no colour. Spread beside the tint itself, which a part not marked keeps.
 *
 * @param tint - The tint's token
 * @returns The styles
 */
export function itemGroundOf(tint: `bg.${"success" | "warning" | "danger" | "info"}.subtle`) {
    return { "&[data-item-ground]": { background: `linear-gradient({colors.${tint}}, {colors.${tint}}), {colors.bg.surface}` } } satisfies SystemStyleObject;
}

/**
 * An item while the legend holds a colour up: as strong as it is at rest where
 * the colour is its own, else at 0.22 of that. The strip marks the builder's
 * frame (`data-color-lit`), so a pointer on the legend draws no item again.
 */
export const ITEM_DIM = {
    "[data-color-lit] &": { opacity: "calc(var(--item-rest, 1) * var(--item-dim, 1))" },
} satisfies SystemStyleObject;
