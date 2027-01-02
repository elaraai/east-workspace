/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What an item wears of Colour by's colour (`item-color.ts`): a part marked as
 * a ground of its own whose ground is a status tint, which is see-through, has
 * it laid on paper, so its ink never stands on the item's colour. And what a
 * recipe draws on every item but a coloured one, it draws at the weight it had
 * before there were any: held over every recipe the theme registers.
 */

import { describe, expect, test } from "vitest";
import { system } from "./index.js";
import { itemGroundOf } from "./item-color.js";
import { librarySlotRecipe } from "./slot-recipes/library.js";

/** The styles of a recipe's slot, by selector. */
type Styles = Readonly<{ [selector: string]: Readonly<{ [name: string]: unknown }> }>;

describe("a part with a ground of its own, on a coloured item", () => {
    test("a status tint is laid on paper, for a part marked so alone", () => {
        expect(itemGroundOf("bg.warning.subtle")).toEqual({ "&[data-item-ground]": { background: "linear-gradient({colors.bg.warning.subtle}, {colors.bg.warning.subtle}), {colors.bg.surface}" } });
    });
    test("each of a library card's status pills that is tinted has its tint on paper; one whose ground hides what is under it needs none", () => {
        const pill = librarySlotRecipe.base!.statusPill as unknown as Styles;
        const tones = Object.keys(pill).filter((selector) => selector.startsWith("&[data-tone="));
        expect(tones.map((tone) => [tone, pill[tone]!["background"], "&[data-item-ground]" in pill[tone]!])).toEqual([
            ["&[data-tone=success]", "bg.success.subtle", true], ["&[data-tone=warning]", "bg.warning.subtle", true], ["&[data-tone=danger]", "bg.danger.subtle", true],
            ["&[data-tone=info]", "bg.brand.subtle", false], ["&[data-tone=neutral]", "bg.subtle", false],
        ]);
    });
});

/** Each selector of a recipe's styles that leaves coloured items out with a weight of its own: a lone `:not`, in no `:where`. */
const weighted = (styles: unknown): string[] => (typeof styles !== "object" || styles === null ? [] : Object.entries(styles)
    .flatMap(([name, held]) => [...(/(?<!:where\():not\(\[data-item-color[^,()]*\]\)/.test(name) ? [name] : []), ...weighted(held)]));

describe("a rule that leaves coloured items out", () => {
    test("weighs what it did without them, in any recipe: a Sheet's pinned cell, still missing its value, keeps that wash over its row's", () => {
        const { recipes = {}, slotRecipes = {} } = system._config.theme ?? {};
        expect(Object.entries({ ...recipes, ...slotRecipes }).flatMap(([name, recipe]) => weighted(recipe).map((selector) => `${name}: ${selector}`))).toEqual([]);
    });
    test("is found wherever it stands, and not where it adds none", () => {
        expect(weighted({ base: { cell: {
            "[data-pin] &": { "&:not([data-item-color])": {} }, "&[data-still]:not([data-item-color=step]) > *": {},
            "&:where(:not([data-item-color]))": {}, "&:not(:hover, [data-item-color=value])": {}, "&[data-item-color]": {},
        } } })).toEqual(["&:not([data-item-color])", "&[data-still]:not([data-item-color=step]) > *"]);
    });
});
