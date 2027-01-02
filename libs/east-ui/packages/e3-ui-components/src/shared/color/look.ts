/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What an item is drawn with while a colouring is on: worked out of its
 * `colors`, its kind and what is chosen, as a small value its renderer spreads
 * on the element that draws it.
 *
 * - A value: its colour's light fill, and a swatch before its name.
 * - A number: its step's fill, and no swatch.
 * - No value: drawn as with no colouring on, marked `unset` for the builders
 *   whose items the app colours some other way.
 * - An item a state fills — unsaved, selected, refused, removed — keeps that
 *   fill, and its swatch alone shows the colour, a number's step's too.
 *
 * Each look is one object for the items that share it, until what is chosen or
 * read moves, so a memoised item draws again only then.
 *
 * @packageDocumentation
 */

import type { CSSProperties } from "react";
import { FloatType, printFor, type ValueTypeOf } from "@elaraai/east";
import type { ItemColorsType } from "@elaraai/e3-ui/internal";
import type { ItemColorProps, ItemSwatchProps } from "@elaraai/east-ui-components/internal";
import { OTHERS_TOKEN, hueCss, paintCss, type ResolveToken } from "./colors.js";
import type { JoinedColoring } from "./join.js";
import { stepAt, type StepPaint } from "./range.js";
import { ENTRY, UNSET_WORDS, type ColorEntry, type ColorScale } from "./scale.js";

const printNumber = printFor(FloatType);

/** An item's answers to its kind's colourings, as its payload carries them. */
export type ItemColors = ValueTypeOf<ItemColorsType>;

/**
 * An item's look: spread `props` on the element that draws it, under the
 * `itemColor` recipe's part for what it is, and draw its swatch before its
 * name where it has one.
 */
export interface ItemLook {
    /** What the item's element is marked by: its attributes, and its colours as custom properties. */
    readonly props: ItemColorProps;
    /** What its swatch is marked by; `undefined` where it draws none. */
    readonly swatch: ItemSwatchProps | undefined;
    /** The colour in words, for its tooltip's last line: `Customer · Adze Works`, `Customer · Unset`; `undefined` where its kind has no such colouring, or none of its conditions holds. */
    readonly said: string | undefined;
    /** The legend's entry it belongs to, for a canvas that dims its own marks; `undefined` for none. */
    readonly entry: string | undefined;
    /** Its colours as CSS, for a canvas that paints them; `undefined` with no value. */
    readonly paint: { readonly color: string; readonly fill: string; readonly ink: string } | undefined;
}

/** What is asked of a look. */
export interface LookOptions {
    /** Whether a state of the item fills it: it keeps that fill, and its swatch alone shows the colour. */
    readonly filled?: boolean | undefined;
}

/** What looks are made of: what is on, its scale, and the theme. */
export interface LookInput {
    readonly coloring: JoinedColoring;
    /** Its scale, where it is known. */
    readonly scale: ColorScale;
    /** What a token is on the page. */
    readonly resolve: ResolveToken;
}

/** An item's look, by its kind and its answers. */
export type LookOf = (kind: string, colors: ItemColors, options?: LookOptions) => ItemLook;

/** How strongly an item of an entry shows while the legend holds one up: the strip sets both (`legend.tsx`). */
const dimOf = (entry: ColorEntry | undefined): string => (entry === undefined ? "var(--color-dim, 1)" : `var(${entry.dim}, var(--color-dim, 1))`);

/** The custom properties an element sets, as its style. */
const vars = (given: Readonly<Record<`--${string}`, string>>): CSSProperties => given as CSSProperties;

const SWATCH: ItemSwatchProps = { "data-item-swatch": "", "aria-hidden": "true" };
const STEP_SWATCH: ItemSwatchProps = { ...SWATCH, "data-step": "" };

/** What marks an item that is one of Others: the legend names Others while one is drawn (`said.ts`). */
const OTHERS_MARK: Pick<ItemColorProps, "data-item-others"> = { "data-item-others": "" };

/** The look of an item of no value. */
const unsetLook = (said: string | undefined, entry: ColorEntry | undefined): ItemLook => ({
    props: { "data-item-color": "unset", style: vars({ "--item-dim": dimOf(entry) }) },
    swatch: undefined, said, entry: entry?.key, paint: undefined,
});

/**
 * An item's look where its builder opens with a colouring on, until the values are known: drawn plain, so one the app
 * colours some other way does not show that first. One object for every item.
 */
export const WAITING_LOOK: ItemLook = unsetLook(undefined, undefined);

/**
 * Makes the looks of a builder's items for what is on (see the module docs).
 *
 * @param input - The colouring, its scale and the theme
 * @returns An item's look, by its kind and its answers
 */
export function looksOf({ coloring, scale, resolve }: LookInput): LookOf {
    const { label, at, by } = coloring;
    const say = (words: string) => `${label} · ${words}`;
    // No value is said where the legend has it, and of a number always; never of conditions, none of which holds.
    const unset = unsetLook(by.unset || by.type === "range" ? say(UNSET_WORDS) : undefined, by.unset ? ENTRY.unset : undefined);
    const none = unsetLook(undefined, undefined);
    const fg = resolve("fg");
    // Each look made once, apart for an item its state fills.
    const plain = new Map<string, ItemLook>(), held = new Map<string, ItemLook>();
    const once = (filled: boolean, key: string, make: () => ItemLook): ItemLook => {
        const made = filled ? held : plain;
        let look = made.get(key);
        if (look === undefined) { look = make(); made.set(key, look); }
        return look;
    };

    /** An item with a value's colour. */
    const valueLook = (token: string, words: string, entry: ColorEntry, filled: boolean): ItemLook => {
        const color = resolve(token);
        return {
            props: {
                "data-item-color": filled ? "held" : "value", "data-item-line": "own", ...(Object.is(entry, ENTRY.others) ? OTHERS_MARK : {}),
                style: vars({ "--item-hue": color, "--item-line": color, "--item-dim": dimOf(entry) }),
            },
            swatch: SWATCH, said: say(words), entry: entry.key, paint: { color, fill: color, ink: fg },
        };
    };

    /** An item with a number's step. */
    const stepLook = (paint: StepPaint, words: string, entry: ColorEntry, filled: boolean): ItemLook => {
        const fill = paintCss(paint, resolve), ink = resolve(paint.ink), color = hueCss(paint.hue, resolve);
        const line = paint.line === undefined ? resolve("brandPressed") : hueCss(paint.line, resolve);
        return {
            props: {
                "data-item-color": filled ? "held" : "step", "data-item-line": paint.line === undefined ? "brand" : "own",
                style: vars({ "--item-hue": color, "--item-fill": fill, "--item-ink": ink, "--item-line": line, "--item-dim": dimOf(entry) }),
            },
            swatch: filled ? STEP_SWATCH : undefined, said: say(words), entry: entry.key, paint: { color, fill, ink },
        };
    };

    return (kind, colors, options) => {
        const place = at.get(kind);
        const answer = place === undefined ? undefined : colors[place];
        if (answer === undefined) return none;
        const filled = options?.filled === true;
        if (answer.type === "String" && scale?.type === "category") {
            const text = answer.value;
            const value = scale.byValue.get(text);
            return once(filled, text, () => {
                if (value === undefined) return valueLook(OTHERS_TOKEN, scale.wordsOf(text), ENTRY.others, filled);
                return valueLook(value.token, value.words, value.others ? ENTRY.others : ENTRY.value(value.value, scale.values.indexOf(value)), filled);
            });
        }
        if (answer.type === "Float" && Number.isFinite(answer.value)) {
            const number = answer.value;
            // A draft's number over rows that hold none: no step to put it in, and not unset.
            if (scale?.type !== "range") return none;
            return once(filled, printNumber(number), () => {
                const step = stepAt(scale.scale, number);
                return stepLook(scale.paints[step]!, scale.words.say(number), ENTRY.step(step), filled);
            });
        }
        return unset;
    };
}
