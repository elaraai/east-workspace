/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a person chose under Colour by, and where it is kept.
 *
 * - **What.** The colouring, or None; the colours they gave its values, by
 *   colouring and value; and the ends they changed. Never the colours handed
 *   out. Reset drops all three.
 * - **Where.** By the same `persist` as the builder's filters, through the same
 *   code (`platform/kept.ts`): `local` and `session` for whoever is signed in,
 *   cleared at a sign-out, and `url` in the page's address. With no `persist`
 *   it is the page's until it reloads, in the UI store.
 * - **Under which name.** The builder's own storage key with `.color` after it,
 *   so two builders of a page keep their own.
 * - **What no longer fits is dropped as it is read** ({@link fitting}): a
 *   colouring the app no longer lists, or lists as the other kind, gives the
 *   app's own start, and its colours and ends go; so does a colour of a value
 *   the app names no more.
 *
 * It is plain words and numbers — a value is told by its `.east` text — so it
 * is kept as JSON, and read back only in the shape this version writes.
 *
 * @packageDocumentation
 */

import { useCallback, useMemo } from "react";
import { SortedMap, StringType, compareFor, equalFor } from "@elaraai/east";
import { keptJson, keptRead, useKeptValue, type SlicePersistMode } from "@elaraai/east-ui-components/internal";
import { forgetStoredValue, storedCodec, useStoredValue } from "../stored-value.js";
import { ITEM_COLOR_CHOICES, type ItemColorChoice } from "./colors.js";
import type { CategoryBy, JoinedColoring } from "./join.js";
import type { ChosenEnds } from "./range.js";

const sameText = equalFor(StringType);
const compareText = compareFor(StringType);

/** Whether a colouring is by values or by a number: what a kept choice is held to. */
type ColoringKind = JoinedColoring["by"]["type"];

/**
 * What a person chose, as it is kept.
 *
 * @property on - The colouring, and what it was when it was chosen; `null` for None; absent while they chose nothing
 * @property colors - The colours they gave, by colouring, then by value
 * @property ends - The ends they changed, by colouring
 */
export interface ColorChoice {
    readonly on?: readonly [key: string, kind: ColoringKind] | null | undefined;
    readonly colors: Readonly<Record<string, Readonly<Record<string, ItemColorChoice>>>>;
    readonly ends: Readonly<Record<string, ChosenEnds>>;
}

/** Nothing chosen. */
export const NO_CHOICE: ColorChoice = { colors: {}, ends: {} };

/** How a choice is written and read back. */
const codec = keptJson<ColorChoice>(keptRead.record<ColorChoice>({
    on: keptRead.optional(keptRead.nullable(keptRead.pair(keptRead.string, keptRead.oneOf<ColoringKind>("category", "range")))),
    colors: keptRead.dict(keptRead.dict(keptRead.oneOf<ItemColorChoice>(...ITEM_COLOR_CHOICES))),
    ends: keptRead.dict(keptRead.record<ChosenEnds>({ from: keptRead.optional(keptRead.number), to: keptRead.optional(keptRead.number) })),
}));

/** The same text, as the UI store holds it: the page's alone. */
const pageCodec = storedCodec(StringType);

/** Where each `persist` keeps it. */
const WHERE = { local: "browser", session: "tab", url: "url" } as const;

/**
 * What a person chose for one builder, and what changes it (see the module
 * docs).
 *
 * @param storageKey - The builder's own storage key
 * @param persist - Where its filters are kept; `undefined` for the page alone
 * @returns The choice as it is kept, and its write: {@link NO_CHOICE} forgets it
 */
export function useColorChoice(storageKey: string, persist: SlicePersistMode | undefined): readonly [ColorChoice, (next: ColorChoice) => void] {
    const key = `${storageKey}.color`;
    const [kept, keep, forget] = useKeptValue(key, codec, { where: WHERE[persist ?? "session"] });
    const [page, setPage] = useStoredValue(pageCodec, key);
    const held = useMemo(() => (persist !== undefined ? kept : page === undefined ? undefined : codec.decode(page)) ?? NO_CHOICE, [persist, kept, page]);
    const write = useCallback((next: ColorChoice) => {
        // Nothing chosen is nothing kept: no empty record in storage, nor in the page's address.
        const nothing = Object.is(next, NO_CHOICE);
        if (persist !== undefined) { if (nothing) forget(); else keep(next); }
        else if (nothing) forgetStoredValue(key);
        else setPage(codec.encode(next));
    }, [persist, keep, forget, setPage, key]);
    return [held, write];
}

/** A record with no entry that holds nothing. */
const filled = <T extends object>(held: Readonly<Record<string, T>>): Record<string, T> =>
    Object.fromEntries(Object.entries(held).filter(([, value]) => Object.keys(value).length > 0));

/** Whether every value a category may have is one it carries: none is asked of a slice, and its rows hold no more. */
const whole = ({ parts }: CategoryBy): boolean => !parts.some((part) => part.asks || part.more);

/**
 * What of a kept choice still fits what the app lists (see the module docs). A
 * colour given to a value of a record whose every value is not listed stays:
 * what its index answers says whether the value is still there (`category.ts`).
 *
 * @param choice - The choice as it is kept
 * @param colorings - The builder's colourings
 * @returns The choice that fits
 */
export function fitting(choice: ColorChoice, colorings: readonly JoinedColoring[]): ColorChoice {
    const listed = (key: string, kind: ColoringKind) => colorings.find((one) => sameText(one.key, key) && one.by.type === kind);
    const colors = Object.fromEntries(Object.entries(choice.colors).flatMap(([key, given]) => {
        const coloring = listed(key, "category");
        if (coloring === undefined || coloring.by.type !== "category") return [];
        const by = coloring.by, all = whole(by);
        const has = (value: string) => by.colors.has(value) || by.parts.some((part) => part.values.some((one) => sameText(one.value, value)));
        return [[key, Object.fromEntries(Object.entries(given).filter(([value]) => !all || has(value)))]];
    }));
    const ends = Object.fromEntries(Object.entries(choice.ends).filter(([key]) => listed(key, "range") !== undefined));
    const { on } = choice;
    const stands = on === null || (on !== undefined && listed(on[0], on[1]) !== undefined);
    return { ...(stands ? { on } : {}), colors: filled(colors), ends: filled(ends) };
}

/**
 * The colouring that is on: what the person chose, else the app's own start.
 *
 * @param choice - What fits of their choice
 * @param colorings - The builder's colourings
 * @param initial - The one the app starts with; `undefined` for none
 * @returns The colouring; `undefined` for None
 */
export function coloringOn(choice: ColorChoice, colorings: readonly JoinedColoring[], initial: string | undefined): JoinedColoring | undefined {
    const key = choice.on === undefined ? initial : choice.on?.[0];
    return key === undefined ? undefined : colorings.find((one) => sameText(one.key, key));
}

/** Whether there is anything to reset: another colouring than the app's start, a colour or an end changed. */
export function isChanged(choice: ColorChoice, colorings: readonly JoinedColoring[], initial: string | undefined): boolean {
    const on = coloringOn(choice, colorings, initial), start = coloringOn(NO_CHOICE, colorings, initial);
    return !Object.is(on, start) || Object.keys(choice.colors).length > 0 || Object.keys(choice.ends).length > 0;
}

/** The choice with another colouring on; `undefined` for None. */
export const withColoring = (choice: ColorChoice, coloring: JoinedColoring | undefined): ColorChoice =>
    ({ ...choice, on: coloring === undefined ? null : [coloring.key, coloring.by.type] });

/** The colours given to a colouring's values, by value. */
export const colorsGiven = (choice: ColorChoice, coloring: JoinedColoring): ReadonlyMap<string, ItemColorChoice> =>
    new SortedMap(Object.entries(choice.colors[coloring.key] ?? {}), compareText);

/**
 * The choice with a value given a colour. One of the six is one value's at a
 * time: another the person had given it to goes back to what it is handed.
 *
 * @param choice - The choice
 * @param coloring - The colouring
 * @param value - The value, by its text
 * @param color - Its colour
 * @returns The choice with it
 */
export function withColor(choice: ColorChoice, coloring: JoinedColoring, value: string, color: ItemColorChoice): ColorChoice {
    const others = Object.entries(choice.colors[coloring.key] ?? {}).filter(([, held]) => color === "others" || held !== color);
    return { ...choice, colors: { ...choice.colors, [coloring.key]: { ...Object.fromEntries(others), [value]: color } } };
}

/** The choice with one of a range's ends changed. */
export const withEnd = (choice: ColorChoice, coloring: JoinedColoring, end: keyof ChosenEnds, value: number): ColorChoice =>
    ({ ...choice, ends: { ...choice.ends, [coloring.key]: { ...choice.ends[coloring.key], [end]: value } } });
