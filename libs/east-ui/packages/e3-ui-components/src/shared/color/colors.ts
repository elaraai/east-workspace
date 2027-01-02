/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The colours Colour by gives a builder's items (`component-rules.md` §1): the
 * six a category's values take, in their order, and Others; what a colour an
 * app names is in the theme; and a paint — a colour, whole or mixed into the
 * item's paper, and the ink that holds on it — kept as data until it is drawn.
 *
 * @packageDocumentation
 */

import type { ValueTypeOf } from "@elaraai/east";
import type { ColorSchemeType } from "@elaraai/east-ui/internal";
import { ITEM_COLORS } from "@elaraai/e3-ui/internal";

/** One of the six. */
export type ItemColor = typeof ITEM_COLORS[number];

/** The one grey the values past the six share, as it is kept and chosen: Others. */
export const OTHERS = "others";
/** What a person may give a value: one of the six, or Others. */
export type ItemColorChoice = ItemColor | typeof OTHERS;
/** Every one a person may give a value, as the menu offers them. */
export const ITEM_COLOR_CHOICES: readonly ItemColorChoice[] = [...ITEM_COLORS, OTHERS];

/** Others' grey in the theme. */
export const OTHERS_TOKEN = "accent.slate";

/** A colour scheme's name. */
export type ColorSchemeName = ValueTypeOf<ColorSchemeType>["type"];

/** Each colour scheme an app may name, as the theme colour an item is drawn in. */
const SCHEME_TOKENS: Readonly<Record<ColorSchemeName, string>> = {
    purple: "accent.purple",
    orange: "accent.orange",
    teal: "accent.teal",
    yellow: "accent.yellow",
    pink: "accent.pink",
    blue: "accent.blue",
    gray: OTHERS_TOKEN,
    red: "red.500",
    green: "green.500",
    cyan: "cyan.500",
    brand: "brand.solid",
    success: "status.pos",
    warning: "status.warn",
    danger: "status.neg",
    info: "status.info",
    neutral: "neutral.solid",
};

/**
 * The theme colour a colour scheme is on an item.
 *
 * @param scheme - The scheme's name
 * @returns The colour's token
 */
export const schemeToken = (scheme: ColorSchemeName): string => SCHEME_TOKENS[scheme];

/**
 * The theme colour of what a person gave a value.
 *
 * @param choice - One of the six, or Others
 * @returns The colour's token
 */
export const choiceToken = (choice: ItemColorChoice): string => (choice === OTHERS ? OTHERS_TOKEN : SCHEME_TOKENS[choice]);

/** A colour: a theme token, or the halfway mix of two — the step between two of an app's colours. */
export type Hue = string | { readonly between: readonly [string, string] };

/**
 * What a step fills an item with.
 *
 * @property hue - Its colour
 * @property share - How much of it is mixed into the item's paper, in percent; whole without one
 * @property ink - The ink that holds on it: `fg`, or `bg.surface`, the paper, on the heat ramp's two darkest
 */
export interface Paint {
    readonly hue: Hue;
    readonly share?: number | undefined;
    readonly ink: "fg" | "bg.surface";
}

/** What a theme token is on the page: its CSS variable (`resolveColor`). */
export type ResolveToken = (token: string) => string;

/**
 * A colour as CSS.
 *
 * @param hue - The colour
 * @param resolve - What a token is on the page
 * @returns The CSS colour
 */
export const hueCss = (hue: Hue, resolve: ResolveToken): string =>
    typeof hue === "string" ? resolve(hue) : `color-mix(in oklab, ${resolve(hue.between[0])}, ${resolve(hue.between[1])})`;

/**
 * A step's fill as CSS: mixed into the paper of the item it is drawn on
 * (`--item-paper`, which the builder's recipe says), and into `bg.surface`
 * where nothing says — in the legend, the menu and the control's key.
 *
 * @param paint - The step's paint
 * @param resolve - What a token is on the page
 * @returns The CSS colour
 */
export const paintCss = (paint: Paint, resolve: ResolveToken): string => paint.share === undefined ? hueCss(paint.hue, resolve)
    : `color-mix(in oklch, ${hueCss(paint.hue, resolve)} ${paint.share}%, var(--item-paper, ${resolve("bg.surface")}))`;
