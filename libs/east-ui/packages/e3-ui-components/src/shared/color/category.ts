/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The colours a category's values take.
 *
 * - A value the app gave a colour keeps it, and one a person gave a colour
 *   keeps that.
 * - The six colours go to the rest in turn, in the values' order, skipping any
 *   the app or the person used; once they are used up, the rest are Others.
 * - Of values a slice's index gave, the first six alone take a colour. Past
 *   them a value is Others, unless the app or the person gave it a colour.
 * - A value a person gave a colour keeps it for as long as the record may hold
 *   the value: one past those read, as a new value pushes it there, is shown
 *   after the app's own. Once every value is read and it is none of them, it is
 *   gone, and its colour is free again.
 * - A value neither named nor found — a new one, typed into a draft — is
 *   Others until it is saved.
 *
 * A value is told apart by its `.east` text, whoever gave it; its words are the
 * app's for it, else the slice's hint for the field, else its own.
 *
 * @packageDocumentation
 */

import { SortedMap, SortedSet, StringType, compareFor, parseFor } from "@elaraai/east";
import { spellOut } from "@elaraai/east-ui/internal";
import { ITEM_COLORS } from "@elaraai/e3-ui/internal";
import {
    OTHERS, OTHERS_TOKEN, choiceToken, schemeToken, type ItemColor, type ItemColorChoice,
} from "./colors.js";
import type { CategoryBy, NamedValue } from "./join.js";
import { colorWords } from "./messages.js";

const compareText = compareFor(StringType);
const readText = parseFor(StringType);

/** How many of an index's first values are asked for: six to colour, and one that says there are Others. */
export const FIRST_VALUES = ITEM_COLORS.length + 1;

/** A value of a category, and the colour it has. */
export interface CategoryValue {
    /** The value, as its `.east` text. */
    readonly value: string;
    /** Its words. */
    readonly words: string;
    /** Its colour's token. */
    readonly token: string;
    /** Whether it is one of Others. */
    readonly others: boolean;
    /** The colour the menu shows as its own; `undefined` for one of the app's that is none of the six. */
    readonly choice: ItemColorChoice | undefined;
}

/** A category's values, each with its colour. */
export interface CategoryScale {
    readonly type: "category";
    /** The values a person is shown, in order: those named or found, those the app's `colors` alone names, then those a person alone gave a colour. */
    readonly values: readonly CategoryValue[];
    /** Each of them, by its text. */
    readonly byValue: ReadonlyMap<string, CategoryValue>;
    /** Whether the record is known to hold a value past the ones shown, which is then one of Others. */
    readonly more: boolean;
    /** The words of a value that is none of them: the slice's hint, else its own. */
    readonly wordsOf: (value: string) => string;
}

/** What a category's values are worked out of. */
export interface CategoryInput {
    /** The colouring. */
    readonly by: CategoryBy;
    /** What each part that asks was answered, in the parts' order; `undefined` for one that asks nothing. */
    readonly found: readonly (readonly NamedValue[] | undefined)[];
    /** The colours a person gave its values, by text. */
    readonly chosen: ReadonlyMap<string, ItemColorChoice>;
    /** The slice's words for a value of the field, by text; `undefined` where it has none. */
    readonly hint: (value: string) => string | undefined;
}

/**
 * A value's own words, from its `.east` text, where nothing else names it: a
 * text as it is, or Empty for one with nothing to read, a case by its name
 * spelled out, yes or no, and any other as East prints it.
 *
 * @param value - The value's `.east` text
 * @returns Its words
 */
export function ownWords(value: string): string {
    const text = readText(value);
    if (text.success) return text.value.trim() === "" ? colorWords.empty : text.value;
    if (value === "true") return "Yes";
    if (value === "false") return "No";
    const name = /^\.(?:`(.*)`|(\w+))$/.exec(value);
    return name === null ? value : spellOut((name[1] ?? name[2])!.replace(/\\(.)/g, "$1"));
}

/**
 * A category's values, each with its colour (see the module docs).
 *
 * @param input - The colouring, what its slices answered, and what a person chose
 * @returns The values
 */
export function categoryScale({ by, found, chosen, hint }: CategoryInput): CategoryScale {
    // Each value once, where it is first named or found, with the app's words for it: empty for none.
    const listed = new SortedMap<string, string>([], compareText);
    const order: string[] = [];
    const list = (value: string, words: string) => {
        if (!listed.has(value)) order.push(value);
        if (!listed.get(value)) listed.set(value, words);
    };
    // The values read past an index's six; and whether every value the record holds is in hand.
    const past = new SortedSet<string>([], compareText);
    let indexed = 0, whole = true;
    by.parts.forEach((part, i) => {
        for (const { value, label } of part.values) list(value, label);
        const answer = found[i] ?? [];
        for (const { value } of answer) {
            if (listed.has(value)) continue;
            if (indexed === ITEM_COLORS.length) { past.add(value); continue; }
            list(value, "");
            indexed++;
        }
        // As many as were asked for: the record may hold more, and nothing says which.
        if (part.more || answer.length >= FIRST_VALUES) whole = false;
    });
    const carried = order.length;
    for (const value of by.colors.keys()) list(value, "");
    for (const value of chosen.keys()) if (!whole || past.has(value)) list(value, "");
    // A part that says only that there are more does not say which: one shown past those it carries may be it.
    const more = [...past].some((value) => !listed.has(value)) || (order.length === carried && by.parts.some((part) => part.more));
    const used = new SortedSet<string>([], compareText);
    for (const scheme of by.colors.values()) used.add(scheme);
    for (const value of order) {
        const choice = chosen.get(value);
        if (choice !== undefined) used.add(choice);
    }
    const free = ITEM_COLORS.filter((color) => !used.has(color));
    const wordsOf = (value: string) => hint(value) ?? ownWords(value);
    const values = order.map((value): CategoryValue => {
        const words = listed.get(value) || wordsOf(value);
        const choice = chosen.get(value);
        if (choice !== undefined) return { value, words, token: choiceToken(choice), others: choice === OTHERS, choice };
        const scheme = by.colors.get(value);
        if (scheme !== undefined) return { value, words, token: schemeToken(scheme), others: false, choice: ITEM_COLORS.find((color) => color === scheme) };
        const next: ItemColor | undefined = free.shift();
        return next === undefined ? { value, words, token: OTHERS_TOKEN, others: true, choice: OTHERS }
            : { value, words, token: choiceToken(next), others: false, choice: next };
    });
    return { type: "category", values, byValue: new SortedMap(values.map((one) => [one.value, one] as [string, CategoryValue]), compareText), more, wordsOf };
}

/** Some colours, each once, in order. */
const distinct = (tokens: readonly string[]): string[] => {
    const seen = new SortedSet<string>([], compareText);
    return tokens.filter((token) => !seen.has(token) && seen.add(token));
};

/**
 * The colours a category's key shows once its values are known: the first of
 * those its values have, each once, and never Others.
 *
 * @param scale - The category's values
 * @param count - How many at most
 * @returns The colours' tokens
 */
export const shownColors = (scale: CategoryScale, count: number): string[] =>
    distinct(scale.values.filter(({ others }) => !others).map(({ token }) => token)).slice(0, count);

/**
 * The colours a category starts with, before anything of it is read: what the
 * menu shows of one that is not on. Where the app names its values, they are
 * those it has when it is on, in the values' order; where the slice is asked
 * for them, the app's own, each once, then those of the six it did not use.
 *
 * @param by - The colouring
 * @param count - How many at most: the key's three
 * @returns The colours' tokens
 */
export function startingColors(by: CategoryBy, count: number): string[] {
    if (!by.parts.some((part) => part.asks)) {
        return shownColors(categoryScale({ by, found: by.parts.map(() => undefined), chosen: new SortedMap<string, ItemColorChoice>([], compareText), hint: () => undefined }), count);
    }
    const given = new SortedSet<string>(by.colors.values(), compareText);
    const rest = ITEM_COLORS.filter((color) => !given.has(color));
    return distinct([...[...by.colors.values()].map(schemeToken), ...rest.map(choiceToken)]).slice(0, count);
}
