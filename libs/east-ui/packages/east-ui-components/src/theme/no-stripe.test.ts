/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * No part says a tone by a stripe down one side: a dot says it, or the whole
 * edge and a faint wash, as the Banner's do (`component-rules.md` §3). Held
 * over every recipe the theme registers, and over what both renderer packages
 * write on an element: no start edge 2px wide or more, as a border, an inset
 * shadow or a bar laid over it, in any colour but a rule's own neutral or none.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { system } from "./index.js";

type Styles = Readonly<Record<string, unknown>>;

/** A border's side that leads the line: its shorthand, and the properties that give its width and its colour. */
const SIDES = [["borderLeft", "borderLeftWidth", "borderLeftColor"], ["borderInlineStart", "borderInlineStartWidth", "borderInlineStartColor"], ["borderStart", "borderStartWidth", "borderStartColor"]] as const;
/** What a style inherits of where it stands: each side's width and colour. */
type Under = readonly (readonly [width: unknown, color: unknown])[];

/** The neutral a rule is drawn in, and none: a triangle's side. */
const isNeutral = (color: unknown): boolean => typeof color === "string" && /^\{?(colors\.)?(transparent|border\.(subtle|strong|muted|emphasized))\b/.test(color);
const px = (length: unknown): number => (typeof length === "number" ? length : typeof length === "string" ? Number.parseFloat(length) : Number.NaN);
const isStyles = (value: unknown): value is Styles => typeof value === "object" && value !== null;
/** An inset shadow that shows at the start alone: 2px or more in from it, none down, no blur, no spread. */
const INSET = /inset\s+(?:[2-9]|\d{2,})(?:\.\d+)?px\s+0(?:px)?\s+0(?:px)?\s+(?:0(?:px)?\s+)?(?=[^\d\s-])/;

/** Whether a style lays a thin bar down its box's start, top to bottom. */
function isBar(style: Styles): boolean {
    const zero = (name: string): boolean => px(style[name]) === 0;
    const start = ["left", "insetInlineStart", "insetStart"].some(zero), width = px(style["width"]);
    const tall = (zero("top") && zero("bottom")) || zero("insetY") || zero("insetBlock") || style["height"] === "100%";
    return style["position"] === "absolute" && start && tall && width >= 2 && width <= 6 && style["background"] !== undefined && !isNeutral(style["background"]);
}

/** Every stripe in a style, by its path in what it is of; `under` is the side where the style stands, which a state of it keeps what it doesn't change of. */
function stripesIn(styles: unknown, path: readonly string[] = [], under: Under = []): string[] {
    if (!isStyles(styles)) return [];
    const at = (name: string): string => `${path.join(" › ")} › ${name}`;
    const found: string[] = [];
    const sides = SIDES.map(([side, width, color], i): readonly [unknown, unknown] => {
        const [, wide, , tone] = /^([\d.]+(?:px)?)\s+(\w+)\s*(.*)$/.exec(String(styles[side] ?? "")) ?? [];
        const own = [styles[width] ?? wide, styles[color] ?? tone ?? styles["borderColor"]] as const;
        const all = [own[0] ?? under[i]?.[0], own[1] ?? under[i]?.[1]] as const;
        // Said once, where it comes to be one: by its width, its colour or both.
        if ((own[0] !== undefined || own[1] !== undefined) && px(all[0]) >= 2 && !isNeutral(all[1])) found.push(at(side));
        return all;
    });
    if (typeof styles["boxShadow"] === "string" && INSET.test(styles["boxShadow"])) found.push(at("boxShadow"));
    if (isBar(styles)) found.push(at("bar"));
    return [...found, ...Object.entries(styles).flatMap(([name, held]) => stripesIn(held, [...path, name], sides))];
}

/** Each side of a style as it stands, for what is laid over it. */
const sidesOf = (styles: unknown): Under => (isStyles(styles) ? SIDES.map(([, width, color]) => [styles[width], styles[color] ?? styles["borderColor"]] as const) : []);

/** Every stripe of a recipe: its base's, and each variant's over the base it is laid on, slot by slot where it has them. */
function stripesOf(name: string, recipe: Styles): string[] {
    const { base, variants, compoundVariants } = recipe, slots = recipe["slots"] !== undefined;
    const over = (styles: unknown, path: readonly string[]): string[] => (slots && isStyles(styles)
        ? Object.entries(styles).flatMap(([slot, held]) => stripesIn(held, [...path, slot], sidesOf(isStyles(base) ? base[slot] : undefined)))
        : stripesIn(styles, path, sidesOf(base)));
    return [
        ...stripesIn(base, [name, "base"]),
        ...Object.entries(isStyles(variants) ? variants : {}).flatMap(([variant, values]) => Object.entries(isStyles(values) ? values : {}).flatMap(([value, styles]) => over(styles, [name, variant, value]))),
        ...(Array.isArray(compoundVariants) ? compoundVariants as readonly Styles[] : []).flatMap((one, i) => over(one["css"], [name, `compound ${i}`])),
    ];
}

const { recipes = {}, slotRecipes = {} } = system._config.theme ?? {};
const REGISTERED = Object.entries({ ...recipes, ...slotRecipes }) as unknown as readonly (readonly [string, Styles])[];
/** Chakra's own, in the theme beside this one's and drawn by no part here: its Blockquote, and a code block's marked lines. */
const UNDRAWN = /^(blockquote|codeBlock › base › codeText) › /;

/** Where both renderer packages sit, and each one's `src/`. */
const PACKAGES = fileURLToPath(new URL("../../../", import.meta.url));
const SOURCES = ["east-ui-components/src", "e3-ui-components/src"].map((dir) => join(PACKAGES, dir));

/** Every component's file under `dir`, tests and their helpers excepted. */
function components(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return components(path);
        return name.endsWith(".tsx") && !/\.test\.|test-utils/.test(name) ? [path] : [];
    });
}

/** A stripe as it is written on an element: a side's width or its shorthand, as a prop or in a style, or an inset shadow. */
const WRITTEN = [
    /\b(?:borderLeft|borderInlineStart|borderStart)(?:Width)?\s*(?:=|:)\s*\{?\s*["'`]?(?:[2-9]|\d{2,})(?:\.\d+)?(?:px)?\b/,
    /\b(?:borderLeft|borderInlineStart|borderStart)Width\s*=\s*\{(?!\s*["'`]?[01](?:px)?["'`]?\s*\})/,
    INSET,
];
const isWritten = (line: string): boolean => WRITTEN.some((one) => one.test(line));

describe("a stripe down one side", () => {
    test("is drawn by no recipe the theme registers", () => {
        expect(REGISTERED.length).toBeGreaterThan(100);
        expect(REGISTERED.flatMap(([name, recipe]) => stripesOf(name, recipe)).filter((found) => !UNDRAWN.test(found))).toEqual([]);
    });

    test("is written on no element of either renderer package", () => {
        const files = SOURCES.flatMap(components);
        expect(files.length).toBeGreaterThan(200);
        expect(files.flatMap((file) => readFileSync(file, "utf8").split("\n").flatMap((line, i) => (isWritten(line) ? [`${relative(PACKAGES, file)}:${i + 1}: ${line.trim()}`] : [])))).toEqual([]);
    });

    test("is found in a recipe however it is written: a side, a shorthand, a number, an inset shadow, a bar, and a neutral one a state or a variant colours", () => {
        expect(stripesOf("part", {
            slots: ["note"],
            base: {
                note: { borderLeftWidth: "3px", borderLeftColor: "brand.solid" },
                short: { borderInlineStart: "3px solid {colors.brand.solid}" },
                number: { borderLeftWidth: 3, borderColor: "status.neg" },
                unsaid: { borderLeftWidth: "4px" },
                held: { "&[data-on]": { borderInlineStartWidth: "2px", borderInlineStartColor: "elara.edge" } },
                tinted: { borderLeftColor: "brand.solid", "&[data-on]": { borderLeftWidth: "2px" } },
                lit: { borderLeftWidth: "3px", borderLeftColor: "border.subtle", "&[data-on]": { borderLeftColor: "brand.solid" } },
                row: { boxShadow: "inset 2px 0 0 var(--chakra-colors-accent-brand)" },
                spread: { boxShadow: "inset 3px 0 0 0 {colors.brand.solid}" },
                bar: { _before: { position: "absolute", left: "0", top: "0", bottom: "0", width: "3px", background: "brand.solid" } },
                kind: { borderLeftWidth: "3px", borderLeftColor: "border.muted" },
            },
            variants: { tone: { brand: { kind: { borderLeftColor: "brand.solid" } }, muted: { kind: { borderLeftColor: "border.muted" } } } },
            compoundVariants: [{ tone: "brand", css: { kind: { borderLeftColor: "status.warn" } } }],
        })).toEqual([
            "part › base › note › borderLeft", "part › base › short › borderInlineStart", "part › base › number › borderLeft", "part › base › unsaid › borderLeft",
            "part › base › held › &[data-on] › borderInlineStart", "part › base › tinted › &[data-on] › borderLeft", "part › base › lit › &[data-on] › borderLeft",
            "part › base › row › boxShadow", "part › base › spread › boxShadow", "part › base › bar › _before › bar",
            "part › tone › brand › kind › borderLeft", "part › compound 0 › kind › borderLeft",
        ]);
    });

    test("is no hairline, neutral rule, triangle, ring or seam", () => {
        expect(stripesOf("part", { base: {
            line: { borderLeftWidth: "1px", borderLeftColor: "brand.solid" },
            nest: { borderInlineStartWidth: "2px", borderInlineStartColor: "border.subtle", "&[data-open]": { paddingLeft: "6px" } },
            triangle: { borderLeftWidth: "3.5px", borderLeftColor: "transparent", "&[data-small]": { borderLeftWidth: "3px" } },
            ring: { boxShadow: "inset 0 0 0 2px {colors.brand.solid}" },
            seam: { boxShadow: "inset 1px 0 0 color-mix(in srgb, currentColor 30%, transparent)" },
            rule: { position: "absolute", left: "0", top: "0", bottom: "0", width: "2px", background: "border.subtle" },
        } })).toEqual([]);
    });

    test("is found on an element as it was written on each part that lost one, and a hairline is not", () => {
        expect([
            'borderLeftWidth="3px"', "{...(accentColor !== undefined ? { borderLeftWidth: \"3px\", borderLeftColor: accentColor } : {})}", "borderLeftWidth={borderWidth}",
            "{...(o.recommended ? { boxShadow: 'inset 2px 0 0 var(--chakra-colors-accent-brand)' } : {})}", 'borderLeft="3px solid"', "borderInlineStartWidth={2}",
        ].map(isWritten)).toEqual([true, true, true, true, true, true]);
        expect(['borderLeftWidth="1px"', 'borderLeft="1px solid"', "borderLeftWidth={1}", "- px(computed.borderLeftWidth) - px(computed.borderRightWidth)", "`inset 0 0 0 2px ${color}`"].map(isWritten))
            .toEqual([false, false, false, false, false]);
    });
});
