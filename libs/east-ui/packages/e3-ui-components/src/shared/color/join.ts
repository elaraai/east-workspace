/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A builder's colourings: its kinds' own, joined by name into one list, in the
 * order the kinds list them.
 *
 * A name two kinds share is one line of the menu, one choice and one legend.
 * The first kind that lists it says its label, its column, its middle, its
 * format and a range's colours; its values come first, and a colour it gives a
 * value stands. What the kinds hold is joined: their values, and the lower of
 * their lows and the higher of their highs. The page's factory has refused two
 * that cannot be one.
 *
 * What a kind's colouring leaves out is asked of that kind's source of the
 * builder's slice ({@link ColoringPart.asks}), and only then: a category with
 * no values, or a range with an end missing, by a field. With no field there is
 * nothing to ask, and it has none.
 *
 * @packageDocumentation
 */

import { SortedMap, StringType, compareFor, equalFor, type ValueTypeOf } from "@elaraai/east";
import type { RecordSliceValueType, TickFormatType } from "@elaraai/east-ui/internal";
import type { ColoringType } from "@elaraai/e3-ui/internal";
import type { ColorSchemeName } from "./colors.js";

/** A colouring as the payload carries it. */
export type ColoringValue = ValueTypeOf<ColoringType>;
/** A value of a category: its text, and the words the app gave it, empty for none. */
export type NamedValue = ValueTypeOf<RecordSliceValueType>;

const sameText = equalFor(StringType);
const compareText = compareFor(StringType);

/** A kind of a builder's items, and the ways the app lists to colour them. */
export interface KindColorings {
    /** What its items name it by: an event kind's key; a builder with one kind of item, any word. */
    readonly key: string;
    /** Its `colorings`, as the payload carries them. */
    readonly colorings: readonly ColoringValue[];
}

/** One kind's part of a colouring. */
export interface ColoringPart {
    /** The kind. */
    readonly kind: string;
    /** The field it is by; `undefined` for a function of the row, or conditions. */
    readonly field: string | undefined;
    /** Whether the kind's source of the slice says what this part leaves out. */
    readonly asks: boolean;
}

/** One kind's part of a category: the values it names. */
export interface CategoryPart extends ColoringPart {
    readonly values: readonly NamedValue[];
    /** Whether its rows hold values past those it carries, which are then their first. */
    readonly more: boolean;
}

/** One kind's part of a range: the ends it gives. */
export interface RangePart extends ColoringPart {
    readonly min: number | undefined;
    readonly max: number | undefined;
}

/** What a colouring by values is. */
export interface CategoryBy {
    readonly type: "category";
    readonly parts: readonly CategoryPart[];
    /** The colours the app gives, by a value's text. */
    readonly colors: ReadonlyMap<string, ColorSchemeName>;
    /** Whether an item may have no value. */
    readonly unset: boolean;
}

/** What a colouring by a number is. */
export interface RangeBy {
    readonly type: "range";
    readonly parts: readonly RangePart[];
    /** What its steps are centred on. */
    readonly middle: number | undefined;
    /** The app's colours, low to high: none, or one to three. */
    readonly colors: readonly ColorSchemeName[];
    /** How its numbers print, where the app says. */
    readonly format: ValueTypeOf<TickFormatType> | undefined;
    readonly unset: boolean;
    /** Whether its numbers are whole. */
    readonly whole: boolean;
}

/** One way to colour a builder's items: one line of its menu. */
export interface JoinedColoring {
    /** Its name. */
    readonly key: string;
    /** Its words. */
    readonly label: string;
    /** The column whose cells take it: a Sheet's and a Record's. */
    readonly column: string | undefined;
    /** Where each kind that lists it holds its items' answers to it: the place in an item's `colors`. */
    readonly at: ReadonlyMap<string, number>;
    readonly by: CategoryBy | RangeBy;
}

/** A kind's part of a colouring, as the payload carries it. */
function partOf(kind: string, coloring: ColoringValue): CategoryPart | RangePart {
    const field = coloring.field.type === "some" ? coloring.field.value : undefined;
    if (coloring.by.type === "category") {
        const { values, more } = coloring.by.value;
        return { kind, field, asks: field !== undefined && values.length === 0, values, more };
    }
    const min = coloring.by.value.min.type === "some" ? coloring.by.value.min.value : undefined;
    const max = coloring.by.value.max.type === "some" ? coloring.by.value.max.value : undefined;
    return { kind, field, asks: field !== undefined && (min === undefined || max === undefined), min, max };
}

/** The app's colours of a category, by its values' texts. */
const colorsOf = (by: Extract<ColoringValue["by"], { type: "category" }>["value"]): SortedMap<string, ColorSchemeName> =>
    new SortedMap([...by.colors].map(([value, scheme]) => [value, scheme.type] as [string, ColorSchemeName]), compareText);

/** A colouring as the first kind that lists it gives it. */
function firstOf(kind: string, at: number, coloring: ColoringValue): JoinedColoring {
    const part = partOf(kind, coloring);
    const by: CategoryBy | RangeBy = coloring.by.type === "category"
        ? { type: "category", parts: [part as CategoryPart], colors: colorsOf(coloring.by.value), unset: coloring.by.value.unset }
        : {
            type: "range", parts: [part as RangePart], unset: coloring.by.value.unset, whole: coloring.by.value.whole,
            middle: coloring.by.value.middle.type === "some" ? coloring.by.value.middle.value : undefined,
            colors: coloring.by.value.colors.map((scheme) => scheme.type),
            format: coloring.by.value.format.type === "some" ? coloring.by.value.format.value : undefined,
        };
    return {
        key: coloring.key, label: coloring.label, column: coloring.column.type === "some" ? coloring.column.value : undefined,
        at: new Map([[kind, at]]), by,
    };
}

/** A colouring with a later kind's of the same name joined to it. */
function joined(first: JoinedColoring, kind: string, at: number, coloring: ColoringValue): JoinedColoring {
    const places = new Map([...first.at, [kind, at] as const]);
    if (first.by.type === "category" && coloring.by.type === "category") {
        // The first kind's colour stands: a later kind's is a value's the first gives none.
        const colors = colorsOf(coloring.by.value);
        for (const [value, scheme] of first.by.colors) colors.set(value, scheme);
        return { ...first, at: places, by: {
            ...first.by, parts: [...first.by.parts, partOf(kind, coloring) as CategoryPart], colors, unset: first.by.unset || coloring.by.value.unset,
        } };
    }
    if (first.by.type === "range" && coloring.by.type === "range") {
        return { ...first, at: places, by: {
            ...first.by, parts: [...first.by.parts, partOf(kind, coloring) as RangePart], unset: first.by.unset || coloring.by.value.unset,
        } };
    }
    throw new Error(`color '${first.key}' is a ${first.by.type} on '${first.by.parts[0]!.kind}' and a ${coloring.by.type} on '${kind}'`);
}

/**
 * A builder's colourings: its kinds' own, joined by name (see the module docs).
 *
 * @param kinds - Its kinds, in the order the payload lists them: an Allocation's requests after its booking kinds
 * @returns The colourings, each once, in the order the kinds list them
 * @throws {Error} For one name that is a category on one kind and a range on another, which the page's factory refuses
 */
export function joinColorings(kinds: readonly KindColorings[]): JoinedColoring[] {
    const out: JoinedColoring[] = [];
    for (const { key: kind, colorings } of kinds) {
        colorings.forEach((coloring, at) => {
            const held = out.findIndex((one) => sameText(one.key, coloring.key));
            if (held < 0) out.push(firstOf(kind, at, coloring));
            else out[held] = joined(out[held]!, kind, at, coloring);
        });
    }
    return out;
}
