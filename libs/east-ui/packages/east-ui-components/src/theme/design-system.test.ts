/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The token guard: the theme follows the design system.
 *
 * The East Design System is kept in `libs/east-ui/app_design_system/` (see
 * `libs/east-ui/CLAUDE.md` › Canonical design source). Its tokens are
 * `tokens.css`, compiled from its `tokens.json`, and what that file cannot
 * hold, in `tokens/colors.css` (the heat ramp's mixed steps),
 * `tokens/layout.css` (motion, the dark focus ring) and
 * `tokens/typography.css` (the fonts' import, and no letters joined): light
 * blocks under `:root` and dark ones under `[data-theme="dark"]`. This reads
 * those files and holds every design-system token to the theme token
 * {@link TABLE} names for it — its value in light and in dark, resolved through
 * the theme's references exactly as Chakra layers them — and fails naming the
 * token on any drift. A new token in the design system fails too, until the
 * table maps it. Its text shorthands (`--text-h1` …) are held to the theme's
 * text styles ({@link TEXT}).
 *
 * It also holds every token a theme module names to existing: a reference to a
 * token that isn't there (`{easings.smooth}`, `warning.subtle.strong`) resolves
 * to nothing, and the style it carries is silently dropped.
 */

import { describe, test, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { system } from "./index.js";
import { globalCss } from "./global-css.js";

/** The design system's folder, and the files that declare its tokens. */
const DS_DIR = fileURLToPath(new URL("../../../../app_design_system/", import.meta.url));
const TOKEN_FILES = ["tokens.css", "tokens/colors.css", "tokens/typography.css", "tokens/layout.css"] as const;

type Mode = "light" | "dark";
const MODES = ["light", "dark"] as const satisfies readonly Mode[];

// ─── The design system's tokens, read from its CSS ──────────────────────────

/** One file's declarations, by block: its custom properties and the rest. */
interface Declared { light: Map<string, string>; dark: Map<string, string> }

/**
 * A token file's declarations. A block whose selectors include `:root` is a
 * light one (`:root`, or `:root, [data-theme="light"]`); one whose selectors
 * include `[data-theme="dark"]` is a dark one (alone, or with `.dark`). A
 * block under one class is a text-style class of `tokens.css` (`.h1` …
 * `.num-lg`), which declares no token and is passed over. Any other selector
 * fails — the guard must learn it before it can hold the theme to it.
 */
function declared(file: string): Declared {
    const css = readFileSync(join(DS_DIR, file), "utf8")
        .replace(/\/\*[\s\S]*?\*\//gu, "")
        .replace(/@import\s+url\([^)]*\)\s*;/gu, "");
    const out: Declared = { light: new Map(), dark: new Map() };
    for (const block of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
        const selector = block[1]!.trim().replace(/\s+/gu, " ");
        const selectors = selector.split(",").map((s) => s.trim());
        const decls = block[2]!.split(";").flatMap((decl) => {
            const colon = decl.indexOf(":");
            return colon < 0 ? [] : [[decl.slice(0, colon).trim(), decl.slice(colon + 1).trim()] as const];
        });
        const light = selectors.includes(":root");
        const dark = selectors.includes('[data-theme="dark"]');
        if (light === dark) {
            const textClass = !light && selectors.length === 1 && /^\.[a-z][\w-]*$/u.test(selector);
            if (textClass && decls.every(([name]) => !name.startsWith("--"))) continue;
            throw new Error(`${file}: a block under "${selector}", which the guard does not read`);
        }
        const into = light ? out.light : out.dark;
        for (const [name, value] of decls) into.set(name, value);
    }
    return out;
}

/** Every declaration of the design system's light and dark blocks, its tokens among them. */
const DECLARED: Declared = { light: new Map(), dark: new Map() };
for (const file of TOKEN_FILES) {
    const d = declared(file);
    for (const [k, v] of d.light) DECLARED.light.set(k, v);
    for (const [k, v] of d.dark) DECLARED.dark.set(k, v);
}

/** The tokens alone: the custom properties. */
const tokensOf = (block: Map<string, string>) => new Map([...block].filter(([name]) => name.startsWith("--")));
const DS: Declared = { light: tokensOf(DECLARED.light), dark: tokensOf(DECLARED.dark) };

/**
 * A design-system token's value in a mode, its `var()`s resolved in that mode.
 * The dark block overrides the light one; a token only `:root` declares is the
 * same in both (the raw scales, the sizes).
 */
function dsValue(name: string, mode: Mode, seen: readonly string[] = []): string {
    if (seen.includes(name)) throw new Error(`a cycle in the design system: ${[...seen, name].join(" → ")}`);
    const value = (mode === "dark" ? DS.dark.get(name) : undefined) ?? DS.light.get(name);
    if (value === undefined) throw new Error(`the design system declares no ${name}`);
    return value.replace(/var\(\s*(--[\w-]+)\s*\)/gu, (_m, ref: string) => dsValue(ref, mode, [...seen, name]));
}

// ─── The theme's tokens, resolved as Chakra layers them ─────────────────────

const THEME = system._config.theme as {
    tokens: Record<string, unknown>;
    semanticTokens: Record<string, unknown>;
    textStyles: Record<string, unknown>;
    layerStyles: Record<string, unknown>;
};

/** The node at a dotted path. A key may hold dots itself (`bg["success.subtle"]`). */
function nodeAt(tree: unknown, parts: readonly string[]): unknown {
    if (parts.length === 0) return tree;
    if (tree === null || typeof tree !== "object") return undefined;
    for (let n = parts.length; n >= 1; n--) {
        const key = parts.slice(0, n).join(".");
        if (Object.hasOwn(tree, key)) {
            const found = nodeAt((tree as Record<string, unknown>)[key], parts.slice(n));
            if (found !== undefined) return found;
        }
    }
    return undefined;
}

/** A token's own `{ value }`: the node, or the group's `DEFAULT`. */
function tokenOf(node: unknown): { value: unknown } | undefined {
    if (node === null || typeof node !== "object") return undefined;
    if ("value" in node) return node as { value: unknown };
    if ("DEFAULT" in node) return tokenOf((node as Record<string, unknown>)["DEFAULT"]);
    return undefined;
}

/** The theme token at `category.path` — the semantic token where both define
 *  one (Chakra registers it last, so it is the one a reference reads). */
function themeToken(path: string): { value: unknown } | undefined {
    const [category, ...rest] = path.split(".");
    return tokenOf(nodeAt(THEME.semanticTokens[category!], rest))
        ?? tokenOf(nodeAt(THEME.tokens[category!], rest));
}

/**
 * A token's value in a mode. Chakra writes `base` under `:where(html,
 * .chakra-theme)`, `_light` under `:root` and `_dark` under `.dark` after it,
 * so light reads `_light` over `base`, and dark — where `:root` matches too —
 * `_dark`, then `_light`, then `base`.
 */
function pick(path: string, value: unknown, mode: Mode): string {
    if (typeof value === "string" || typeof value === "number") return String(value);
    if (value === null || typeof value !== "object") throw new Error(`${path}: a value of no shape the guard reads`);
    const conditions = value as Record<string, unknown>;
    for (const key of Object.keys(conditions)) {
        if (!["base", "_light", "_dark"].includes(key)) throw new Error(`${path}: a "${key}" condition, which the guard does not read`);
    }
    const chosen = mode === "light"
        ? conditions["_light"] ?? conditions["base"]
        : conditions["_dark"] ?? conditions["_light"] ?? conditions["base"];
    if (typeof chosen !== "string" && typeof chosen !== "number") throw new Error(`${path}: no ${mode} value`);
    return String(chosen);
}

/** A theme token's value in a mode, its `{references}` resolved in that mode. */
function themeValue(path: string, mode: Mode, seen: readonly string[] = []): string {
    if (seen.includes(path)) throw new Error(`a cycle in the theme: ${[...seen, path].join(" → ")}`);
    const token = themeToken(path);
    if (token === undefined) throw new Error(`the theme has no token ${path}`);
    return pick(path, token.value, mode).replace(/\{([^}]+)\}/gu, (_m, ref: string) => {
        if (ref.includes("/")) throw new Error(`${path}: the alpha reference {${ref}} is not a design-system value`);
        return themeValue(ref.trim(), mode, [...seen, path]);
    });
}

// ─── Comparing ──────────────────────────────────────────────────────────────

/** A value in one spelling: whitespace, case and short hex evened out. */
function normal(value: string): string {
    return value.trim()
        .replace(/\s+/gu, " ")
        .replace(/\s*,\s*/gu, ", ")
        .replace(/\(\s+/gu, "(")
        .replace(/\s+\)/gu, ")")
        .replace(/#([0-9a-f])([0-9a-f])([0-9a-f])\b/giu, "#$1$1$2$2$3$3")
        .toLowerCase();
}

/**
 * A font stack, its families unquoted. The theme self-hosts each family's
 * variable face (`@fontsource-variable/*`), registered as "<Family> Variable"
 * and named first, before the family itself; that face is the family, so it is
 * dropped before the stacks are compared.
 */
function fontStack(value: string): string {
    const families = value.split(",").map((f) => f.trim().replace(/^["']|["']$/gu, "")).filter((f) => f !== "");
    return families
        .filter((f, i) => !(f.endsWith(" Variable") && families[i + 1] === f.slice(0, -" Variable".length)))
        .join(", ");
}

function comparable(ds: string, value: string): string {
    return ds.startsWith("--font-") ? fontStack(value) : normal(value);
}

// ─── The mapping table ──────────────────────────────────────────────────────

/**
 * Every design-system token and the ONE theme token that holds its value,
 * with the aliases that must hold it too. Paths are `category.path`.
 */
const TABLE: ReadonlyArray<readonly [ds: string, theme: string, aliases?: readonly string[]]> = [
    // Ink — text.
    ["--ink", "colors.fg", ["colors.fg.default"]],
    ["--ink-2", "colors.fg.strong"],
    ["--ink-3", "colors.fg.muted", ["colors.neutral.fg", "colors.series.reference", "colors.series.goal"]],
    ["--ink-4", "colors.fg.subtle", ["colors.neutral.solid"]],
    ["--ink-5", "colors.fg.faint", ["colors.series.stack.3", "colors.series.other"]],
    // Paper — surfaces.
    ["--paper", "colors.bg.surface", ["colors.bg", "colors.brand.contrast"]],
    ["--paper-2", "colors.bg.canvas", ["colors.bg.panel"]],
    ["--paper-3", "colors.bg.subtle", ["colors.bg.muted", "colors.bg.emphasized", "colors.neutral.subtle"]],
    // Rules — structure.
    ["--rule", "colors.border.subtle", ["colors.border", "colors.border.muted"]],
    ["--rule-strong", "colors.border.strong", ["colors.border.emphasized", "colors.neutral.border"]],
    // Brand.
    ["--brand", "colors.brandMark", ["colors.border.focus", "colors.brand.focusRing", "colors.series.stack.2"]],
    ["--brand-d", "colors.brand.solid", ["colors.link", "colors.border.brand", "colors.brand.border", "colors.series.brand", "colors.series.1", "colors.series.stack.1"]],
    ["--brand-dd", "colors.brandPressed", ["colors.brand.fg", "colors.brand.emphasized", "colors.link.hover"]],
    ["--brand-tint", "colors.brandTint", ["colors.bg.brand.subtle", "colors.brand.muted", "colors.brand.subtle"]],
    // Valence — the bases mark; the text steps are words.
    ["--pos", "colors.status.pos", ["colors.success.solid", "colors.border.success"]],
    ["--neg", "colors.status.neg", ["colors.danger.solid", "colors.border.error"]],
    ["--warn", "colors.status.warn", ["colors.warning.solid", "colors.border.warning"]],
    ["--info", "colors.status.info", ["colors.info.solid", "colors.border.info"]],
    ["--pos-text", "colors.fg.success", ["colors.success.fg"]],
    ["--neg-text", "colors.fg.danger", ["colors.danger.fg", "colors.fg.error"]],
    ["--warn-text", "colors.fg.warning", ["colors.warning.fg"]],
    ["--info-text", "colors.fg.info", ["colors.info.fg"]],
    // The sequential ramp.
    ["--heat-1", "colors.heat.1"],
    ["--heat-2", "colors.heat.2"],
    ["--heat-3", "colors.heat.3"],
    ["--heat-4", "colors.heat.4"],
    ["--heat-5", "colors.heat.5"],
    // Inverse — the Stamp and the Tooltip.
    ["--bg-inverse", "colors.bg.inverse", ["colors.bg.inverted"]],
    ["--fg-inverse", "colors.fg.inverse", ["colors.fg.inverted"]],
    // Chart accents, in the comparison order after series 1.
    ["--teal-500", "colors.accent.teal", ["colors.series.brandDeep", "colors.series.2"]],
    ["--purple-500", "colors.accent.purple", ["colors.series.3"]],
    ["--blue-500", "colors.accent.blue", ["colors.series.4"]],
    ["--orange-500", "colors.accent.orange", ["colors.series.5"]],
    // The item colours the charts do not use: a builder's fourth and fifth value, under Colour by.
    ["--yellow-500", "colors.accent.yellow"],
    ["--pink-500", "colors.accent.pink"],
    // The raw scales the semantic tokens are drawn from.
    ...[50, 100, 200, 300, 400, 500, 600, 700, 800, 900].flatMap((step) => [
        [`--brand-${step}`, `colors.brand.${step}`] as const,
        // The grey the values past the item colours share is the scale's 500.
        [`--gray-${step}`, `colors.gray.${step}`, step === 500 ? ["colors.accent.slate"] : []] as const,
    ]),
    // Type.
    ["--font-brand", "fonts.heading"],
    ["--font-body", "fonts.body"],
    ["--font-mono", "fonts.mono"],
    ["--fs-label-xs", "fontSizes.label.xs"],
    ["--fs-label-sm", "fontSizes.label.sm"],
    ["--fs-label-md", "fontSizes.label.md"],
    ["--fs-label-lg", "fontSizes.label.lg"],
    ["--fs-body-sm", "fontSizes.body.sm"],
    ["--fs-body", "fontSizes.body"],
    ["--fs-body-lg", "fontSizes.body.lg"],
    ["--fs-title-xs", "fontSizes.title.xs"],
    ["--fs-title-sm", "fontSizes.title.sm"],
    ["--fs-title-md", "fontSizes.title.md"],
    ["--fs-title-lg", "fontSizes.title.lg"],
    ["--fs-title-xl", "fontSizes.title.xl"],
    ["--fs-num", "fontSizes.num"],
    ["--fw-light", "fontWeights.light"],
    ["--fw-normal", "fontWeights.normal"],
    ["--fw-medium", "fontWeights.medium"],
    ["--fw-semibold", "fontWeights.semibold"],
    ["--fw-bold", "fontWeights.bold"],
    ["--fw-extra", "fontWeights.extrabold"],
    ["--lh-tight", "lineHeights.tight"],
    ["--lh-snug", "lineHeights.snug"],
    ["--lh-normal", "lineHeights.normal"],
    ["--lh-relaxed", "lineHeights.relaxed"],
    // Space — the 4px scale.
    ...(["0", "1", "2", "3", "4", "5", "6", "8", "10", "12", "16", "20"] as const)
        .map((step) => [`--sp-${step}`, `spacing.${step}`] as const),
    // Radii.
    ["--r-sm", "radii.sm"],
    ["--r-md", "radii.md"],
    ["--r-lg", "radii.lg"],
    ["--r-full", "radii.full"],
    // The one shadow: the focus ring, outside on controls, inset on cells and rows.
    ["--shadow-focus", "shadows.focus"],
    ["--shadow-focus-inset", "shadows.focusInset"],
    // Motion.
    ["--dur-fast", "durations.fast"],
    ["--dur-base", "durations.normal"],
    ["--dur-slow", "durations.slow"],
    ["--ease-out", "easings.out"],
    ["--ease-in-out", "easings.inOut"],
];

/**
 * What the design system declares and the theme has no token for, by the
 * design system's own word: the deprecated set it keeps "only so older mocks
 * resolve; never use" (its README, Tokens), and the raw hues it names for
 * neither a chart nor an item (its chart order is teal, purple, blue, orange;
 * its item order purple, orange, teal, yellow, pink, blue).
 */
const NOT_THEMED = new Set([
    "--bg-primary", "--bg-secondary", "--bg-tertiary", "--fg-primary", "--fg-secondary", "--fg-muted",
    "--border-subtle", "--border-strong", "--border-focus", "--card-bg", "--card-border",
    "--link", "--link-hover", "--brand-l",
    "--shadow-xs", "--shadow-sm", "--shadow-md", "--shadow-lg", "--shadow-xl",
    "--green-500", "--red-500",
]);

/** Each mapped name, and each alias, as a row of its own. */
const ROWS = TABLE.flatMap(([ds, theme, aliases]) => [
    { ds, theme, role: "the token" },
    ...(aliases ?? []).map((alias) => ({ ds, theme: alias, role: "an alias" })),
]);

/**
 * The design system's text shorthands — each a `font` value: a weight, a size
 * over a line height, a family — and the theme's text style that holds it
 * (`text-styles.ts`).
 */
const TEXT: ReadonlyArray<readonly [ds: string, style: string]> = [
    ["--text-h1", "h1"],
    ["--text-h2", "h2"],
    ["--text-h3", "h3"],
    ["--text-h4", "h4"],
    ["--text-h5", "h5"],
    ["--text-h6", "h6"],
    ["--text-lead", "lead"],
    ["--text-p", "body"],
    ["--text-small", "small"],
    ["--text-caption", "caption"],
    ["--text-eyebrow", "eyebrow"],
    ["--text-num-lg", "num-lg"],
];

/** A text shorthand's parts in a mode: `<weight> <size>/<line height> <family>`. */
function shorthand(name: string, mode: Mode): { weight: string; size: string; line: string; family: string } {
    const parts = /^(\d+)\s+([\d.]+px)\/([\d.]+)\s+(.+)$/u.exec(dsValue(name, mode));
    if (parts === null) throw new Error(`${name}: not a font shorthand the guard reads`);
    return { weight: parts[1]!, size: parts[2]!, line: parts[3]!, family: parts[4]! };
}

/**
 * One property of a theme text style in a mode: a `{reference}` resolved, a
 * font by its bare name, or a literal. A style that names no weight or no
 * family takes the page's: 400, in the body face (`global-css.ts`).
 */
function styleValue(style: string, prop: "fontWeight" | "fontSize" | "lineHeight" | "fontFamily", mode: Mode): string {
    const token = tokenOf(nodeAt(THEME.textStyles, style.split(".")));
    if (token === undefined || token.value === null || typeof token.value !== "object") throw new Error(`the theme has no text style ${style}`);
    const raw = (token.value as Record<string, unknown>)[prop];
    if (raw === undefined) {
        if (prop === "fontWeight") return themeValue("fontWeights.normal", mode);
        if (prop === "fontFamily") return themeValue("fonts.body", mode);
        throw new Error(`the text style ${style} names no ${prop}`);
    }
    if (typeof raw !== "string") throw new Error(`the text style ${style}: a ${prop} of no shape the guard reads`);
    const reference = /^\{([^}]+)\}$/u.exec(raw);
    if (reference !== null) return themeValue(reference[1]!.trim(), mode);
    return prop === "fontFamily" ? themeValue(`fonts.${raw}`, mode) : raw;
}

describe("the theme follows the design system (app_design_system)", () => {
    test("the design system's token files hold both blocks", () => {
        // The guard reads something: the files have their tokens and their dark overrides.
        expect(DS.light.size).toBeGreaterThan(100);
        expect(DS.dark.size).toBeGreaterThan(20);
    });

    test("the tables map every token the design system declares", () => {
        const mapped = new Set([...TABLE.map(([ds]) => ds), ...TEXT.map(([ds]) => ds)]);
        const unmapped = [...new Set([...DS.light.keys(), ...DS.dark.keys()])]
            .filter((name) => !mapped.has(name) && !NOT_THEMED.has(name));
        expect(unmapped, "design-system tokens the theme does not map").toEqual([]);
    });

    test("the tables map only tokens the design system declares", () => {
        const gone = [...TABLE.map(([ds]) => ds), ...TEXT.map(([ds]) => ds)].filter((ds) => !DS.light.has(ds) && !DS.dark.has(ds));
        expect(gone, "mapped tokens the design system no longer declares").toEqual([]);
    });

    test.each(ROWS)("$ds is $theme ($role) in both themes", ({ ds, theme }) => {
        for (const mode of MODES) {
            const want = comparable(ds, dsValue(ds, mode));
            const got = comparable(ds, themeValue(theme, mode));
            expect(got, `${ds} in ${mode}: the theme's ${theme} drifted from the design system`).toBe(want);
        }
    });

    test.each(TEXT)("%s is the text style %s in both themes", (ds, style) => {
        for (const mode of MODES) {
            const want = shorthand(ds, mode);
            const drifted = `${ds} in ${mode}: the theme's text style ${style} drifted from the design system`;
            expect(normal(styleValue(style, "fontWeight", mode)), `${drifted} (weight)`).toBe(normal(want.weight));
            expect(normal(styleValue(style, "fontSize", mode)), `${drifted} (size)`).toBe(normal(want.size));
            expect(normal(styleValue(style, "lineHeight", mode)), `${drifted} (line height)`).toBe(normal(want.line));
            expect(fontStack(styleValue(style, "fontFamily", mode)), `${drifted} (family)`).toBe(fontStack(want.family));
        }
    });

    test("no letters are joined, on the design system's own pages and on the theme's", () => {
        // `tokens/typography.css` turns the joins off at `:root`; the theme does at `html, body` (`global-css.ts`).
        const declaredJoins = DECLARED.light.get("font-variant-ligatures");
        expect(declaredJoins, "the design system's :root").toBe("no-common-ligatures");
        const page = (globalCss as unknown as Record<string, Record<string, unknown> | undefined>)["html, body"];
        expect(page?.["fontVariantLigatures"], "the theme's html, body").toBe(declaredJoins);
    });
});

// ─── The elara tokens (#1409, O6) ───────────────────────────────────────────

/**
 * The optimiser's colour, which the design system does not declare yet: the
 * Optimise design (`libs/east-ui/docs/proposals/Optimise Spec.md` §8) holds
 * each token to the brand scale's cyan end, per colour mode — `brand.400` in
 * light, `brand.300` in dark — mixed as it says. Each row is a token and its
 * value in each mode, in the design system's own terms.
 */
const ELARA: ReadonlyArray<readonly [theme: string, light: string, dark: string]> = [
    ["colors.elara", "{--brand-400}", "{--brand-300}"],
    ["colors.elara.ink", "{--brand-d}", "{--brand-300}"],
    ["colors.elara.glow", "color-mix(in oklch, {--brand-400} 75%, transparent)", "color-mix(in oklch, {--brand-300} 60%, transparent)"],
    ["colors.elara.wash", "color-mix(in oklch, {--brand-400} 32%, {--paper})", "color-mix(in oklch, {--brand-300} 24%, {--paper})"],
    ["colors.elara.edge", "color-mix(in oklch, {--brand-400} 60%, {--brand-d})", "{--brand-300}"],
    ["colors.elara.soft", "color-mix(in oklch, {--brand-400} 55%, transparent)", "color-mix(in oklch, {--brand-300} 40%, transparent)"],
];

describe("the elara tokens follow the Optimise design (#1409, O6)", () => {
    test.each(ELARA)("%s is the brand scale's cyan end, per colour mode", (theme, light, dark) => {
        for (const [mode, spec] of [["light", light], ["dark", dark]] as const) {
            const want = normal(spec.replace(/\{(--[\w-]+)\}/gu, (_m, ds: string) => dsValue(ds, mode)));
            expect(normal(themeValue(theme, mode)), `${theme} in ${mode} drifted from the Optimise design`).toBe(want);
        }
    });

    test("in light, elara is never the only sign: its ink is the brand's solid, which reads at 3:1 and better", () => {
        expect(normal(themeValue("colors.elara.ink", "light"))).toBe(normal(themeValue("colors.brand.solid", "light")));
        expect(normal(themeValue("colors.elara.ink", "dark"))).toBe(normal(themeValue("colors.elara", "dark")));
    });
});

// ─── Every token a theme module names exists ────────────────────────────────

/** The theme's own modules: every `.ts` under `theme/`, tests aside. */
function themeModules(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return themeModules(path);
        return /\.ts$/u.test(name) && !/\.test\.ts$/u.test(name) ? [path] : [];
    });
}

/** The properties whose bare value Chakra reads as a token, and the category it reads. */
const TOKEN_PROPS: Readonly<Record<string, string>> = {
    color: "colors", background: "colors", bg: "colors", backgroundColor: "colors", bgColor: "colors",
    borderColor: "colors", borderTopColor: "colors", borderBottomColor: "colors", borderLeftColor: "colors",
    borderRightColor: "colors", borderInlineStartColor: "colors", borderInlineEndColor: "colors",
    borderBlockStartColor: "colors", borderBlockEndColor: "colors", borderStartColor: "colors", borderEndColor: "colors",
    fill: "colors", stroke: "colors", outlineColor: "colors", accentColor: "colors", caretColor: "colors",
    textDecorationColor: "colors", boxShadowColor: "colors", ringColor: "colors", focusRingColor: "colors",
    fontSize: "fontSizes", fontWeight: "fontWeights", lineHeight: "lineHeights", letterSpacing: "letterSpacings",
    fontFamily: "fonts", borderRadius: "radii", rounded: "radii", boxShadow: "shadows", shadow: "shadows",
    transitionDuration: "durations", animationDuration: "durations",
    transitionTimingFunction: "easings", animationTimingFunction: "easings",
};

/** A bare value that names a token: a word, dotted on, never a number or a CSS function. */
const BARE_TOKEN = /^[a-zA-Z][\w-]*(?:\.[\w-]+)+(?:\/\d+)?$/u;

/** Whether a reference names a token the merged system has. */
function exists(path: string): boolean {
    // `colorPalette.*` are virtual tokens, one per palette role.
    if (path.startsWith("colors.colorPalette.")) return true;
    return themeToken(path.replace(/\/\d+$/u, "")) !== undefined;
}

/** Every token reference a value object holds, with where it sits. */
function references(value: unknown, where: string, out: string[]): void {
    if (typeof value === "string") return;
    if (value === null || typeof value !== "object") return;
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
        const at = `${where}.${key}`;
        if (typeof v === "string") {
            for (const m of v.matchAll(/\{([^}]+)\}/gu)) {
                if (!exists(m[1]!.trim())) out.push(`${at}: {${m[1]}}`);
            }
            const category = TOKEN_PROPS[key];
            if (category !== undefined && BARE_TOKEN.test(v) && !exists(`${category}.${v}`)) out.push(`${at}: "${v}" is no ${category} token`);
            if (key === "textStyle" && v !== "none" && nodeAt(THEME.textStyles, v.split(".")) === undefined) out.push(`${at}: no text style "${v}"`);
            if (key === "layerStyle" && v !== "none" && nodeAt(THEME.layerStyles, v.split(".")) === undefined) out.push(`${at}: no layer style "${v}"`);
        } else {
            references(v, at, out);
        }
    }
}

describe("every token the theme names exists", () => {
    const THEME_DIR = fileURLToPath(new URL("./", import.meta.url));
    const modules = themeModules(THEME_DIR);

    test("its modules are all read", () => {
        // The tokens, the styles and every recipe — not a corner of the theme.
        expect(modules.length).toBeGreaterThan(90);
    });

    test("no reference resolves to nothing", async () => {
        const missing: string[] = [];
        for (const file of modules) {
            const mod = await import(pathToFileURL(file).href) as Record<string, unknown>;
            for (const [name, value] of Object.entries(mod)) {
                // The built system holds Chakra's own config as well as ours; the
                // theme's values are read from the modules that define them.
                if (value !== null && typeof value === "object" && "$$chakra" in value) continue;
                references(value, `${relative(THEME_DIR, file)}:${name}`, missing);
            }
        }
        expect(missing).toEqual([]);
    });
});
