/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A status of tone info is drawn in the design system's own blue, never the
 * brand's teal, which says selected and unsaved. Held over every recipe the
 * theme registers: no style under a tone, a status or a look of info — a
 * `[data-…=info]` selector, or an `info` variant — names a brand token.
 */

import { describe, expect, test } from "vitest";
import { system } from "./index.js";

/** Whether a selector is of an element, or one in it, that says info: never one that says it is not. */
const saysInfo = (selector: string): boolean => /\[data-[\w-]+=(["']?)info\1\]/.test(selector.replace(/:not\([^()]*\)/g, ""));

/** Every style under info that names a brand token, by its path in what it is of. */
function brandUnderInfo(styles: unknown, path: readonly string[] = [], info = false): string[] {
    if (typeof styles === "string") return info && /brand/i.test(styles) ? [`${path.join(" › ")}: ${styles}`] : [];
    if (typeof styles !== "object" || styles === null) return [];
    return Object.entries(styles).flatMap(([name, held]) => brandUnderInfo(held, [...path, name], info || saysInfo(name)));
}

/** What of a recipe is walked: its base, each variant, and the compounds of them. */
interface Recipe {
    readonly base?: unknown;
    readonly variants?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    readonly compoundVariants?: readonly (Readonly<Record<string, unknown>> & { readonly css?: unknown })[];
}

/** Every brand token a recipe names under info, by the recipe and its path. */
function foundIn(name: string, { base, variants = {}, compoundVariants = [] }: Recipe): string[] {
    return [
        ...brandUnderInfo(base, [name, "base"]),
        ...Object.entries(variants).flatMap(([variant, values]) => Object.entries(values).flatMap(([value, styles]) => brandUnderInfo(styles, [name, variant, value], value === "info"))),
        ...compoundVariants.flatMap(({ css, ...when }) => brandUnderInfo(css, [name, Object.entries(when).map(([variant, value]) => `${variant}=${[value].flat().join("|")}`).join(" ")],
            Object.values(when).flat().includes("info"))),
    ];
}

const { recipes = {}, slotRecipes = {} } = system._config.theme ?? {};
const REGISTERED = Object.entries({ ...recipes, ...slotRecipes }) as unknown as readonly (readonly [string, Recipe])[];

describe("a status of tone info", () => {
    test("is never drawn in the brand's colour, in any recipe the theme registers", () => {
        expect(REGISTERED.length).toBeGreaterThan(100);
        expect(REGISTERED.flatMap(([name, recipe]) => foundIn(name, recipe))).toEqual([]);
    });

    test("is found wherever a recipe may say it: a selector, however quoted or nested, a variant, and a compound of one", () => {
        expect(foundIn("part", {
            base: {
                dot: { "&[data-tone=info]": { background: "brand.solid", color: "fg.info" }, "&[data-tone=warning]": { background: "brand.solid" }, color: "brand.fg" },
                pill: { "&[data-status='info']": { _hover: { borderColor: "{colors.brandTint}" } }, '[data-look="info"] > &': { "--edge": "var(--chakra-colors-brand-pressed)" } },
                mark: { "&:is([data-tone=info], [data-tone=neutral])": { color: "brand.fg" }, "&:not([data-tone=info])": { color: "brand.fg" } },
            },
            variants: { tone: { info: { dot: { color: "brand.fg" } }, success: { dot: { color: "brand.fg" } } } },
            compoundVariants: [{ tone: "info", size: "sm", css: { dot: { color: "bg.brand.subtle" } } }, { tone: "danger", css: { dot: { color: "brand.fg" } } }],
        })).toEqual([
            "part › base › dot › &[data-tone=info] › background: brand.solid",
            "part › base › pill › &[data-status='info'] › _hover › borderColor: {colors.brandTint}",
            'part › base › pill › [data-look="info"] > & › --edge: var(--chakra-colors-brand-pressed)',
            "part › base › mark › &:is([data-tone=info], [data-tone=neutral]) › color: brand.fg",
            "part › tone › info › dot › color: brand.fg",
            "part › tone=info size=sm › dot › color: bg.brand.subtle",
        ]);
    });
});
