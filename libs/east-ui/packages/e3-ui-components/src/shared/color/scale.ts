/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the colouring that is on is drawn by — its values, each with a colour,
 * or its five steps — worked out of what the app lists, what the slice
 * answered and what the person chose; and the legend's entries over it.
 *
 * @packageDocumentation
 */

import { ArrayType, OptionType, StringType, equalFor, none, some, type ValueTypeOf } from "@elaraai/east";
import { tickFormatOf, type Formatters, type TickFormatOpt } from "@elaraai/east-ui-components";
import { RecordSliceFieldType, type RecordSliceBindType } from "@elaraai/east-ui/internal";
import { categoryScale, type CategoryScale } from "./category.js";
import { OTHERS_TOKEN, type ItemColorChoice } from "./colors.js";
import type { JoinedColoring, NamedValue, RangeBy } from "./join.js";
import { chosenEnds, joinedEnds, stepPaints, stepScale, type ChosenEnds, type Ends, type StepPaint, type StepScale } from "./range.js";
import { rangeWords, type RangeWords } from "./words.js";

const sameText = equalFor(StringType);

/** A source of a builder's slice: its handle. */
export type SliceHandle = ValueTypeOf<RecordSliceBindType>;
/** A builder's slice's source of a kind's rows; `undefined` for rows read through none. */
export type SliceOf = (kind: string) => SliceHandle | undefined;

/** A range's steps, as they are drawn and said. */
export interface RangeScale {
    readonly type: "range";
    /** Its ends, the person's over the record's. */
    readonly ends: Ends;
    readonly scale: StepScale;
    readonly paints: readonly StepPaint[];
    readonly words: RangeWords;
}

/** What the colouring that is on is drawn by: its values or its steps; `undefined` where no row holds a number. */
export type ColorScale = CategoryScale | RangeScale | undefined;

/** What the slice answered of each part of a colouring, in the parts' order; `undefined` for a part that asks nothing. */
export type ColorAnswers =
    | { readonly type: "category"; readonly found: readonly (readonly NamedValue[] | undefined)[] }
    | { readonly type: "range"; readonly found: readonly (Ends | undefined)[] };

/** How the filters offer each part's field of a colouring, in the parts' order; none for one they do not. */
export const ColoringFieldsType = ArrayType(OptionType(RecordSliceFieldType));
/** A colouring's fields, as the filters offer them. */
export type ColoringFields = ValueTypeOf<typeof ColoringFieldsType>;

/**
 * How the filters offer the fields a colouring is by: where its values' hints
 * and its numbers' format are.
 *
 * @param coloring - The colouring
 * @param sliceOf - Each kind's source of the slice
 * @returns Each part's field
 */
export const fieldsOf = ({ by }: JoinedColoring, sliceOf: SliceOf): ColoringFields => by.parts.map(({ kind, field }) => {
    const offered = field === undefined ? undefined : sliceOf(kind)?.config.fields.find((one) => sameText(one.fieldId, field));
    return offered === undefined ? none : some(offered);
});

/**
 * The slice's words for a value of the field a category is by: its `hints`,
 * of the first kind whose source has one for it.
 *
 * @param fields - Each part's field, as the filters offer it
 * @returns The words of a value, by its text; `undefined` for one no source has words for
 */
export function hintsOf(fields: ColoringFields): (value: string) => string | undefined {
    const offered = fields.flatMap((field) => (field.type === "some" ? [field.value] : []));
    return (value) => {
        for (const { optional, values } of offered) {
            // An optional field's hints are named by what its key holds: some of the value.
            const text = optional ? `.some ${value}` : value;
            const label = values.find((one) => sameText(one.value, text))?.label;
            if (label !== undefined && label !== "") return label;
        }
        return undefined;
    };
}

/** How a range's numbers print: as the app says, else as its field does in the filters, else plainly. */
function formatOf(by: RangeBy, fields: ColoringFields): TickFormatOpt {
    if (by.format !== undefined) return by.format;
    for (const field of fields) if (field.type === "some" && field.value.format.type === "some") return tickFormatOf(field.value.format.value);
    return undefined;
}

/** What a scale is worked out of. */
export interface ScaleInput {
    readonly coloring: JoinedColoring;
    readonly answers: ColorAnswers;
    /** Each part's field, as the filters offer it. */
    readonly fields: ColoringFields;
    /** The colours the person gave its values. */
    readonly colors: ReadonlyMap<string, ItemColorChoice>;
    /** The ends the person changed. */
    readonly ends: ChosenEnds | undefined;
    readonly formatters: Formatters;
}

/**
 * What a colouring is drawn by, once what it asks has been answered.
 *
 * @param input - The colouring, what was answered, and what the person chose
 * @returns Its values or its steps; `undefined` for a number no row holds
 */
export function colorScale({ coloring: { by }, answers, fields, colors, ends: changed, formatters }: ScaleInput): ColorScale {
    if (by.type === "category") {
        return categoryScale({ by, found: answers.type === "category" ? answers.found : [], chosen: colors, hint: hintsOf(fields) });
    }
    const held = joinedEnds(by, answers.type === "range" ? answers.found : []);
    if (held === undefined) return undefined;
    const ends = chosenEnds(held, by.middle, changed), scale = stepScale(ends, by.middle);
    return { type: "range", ends, scale, paints: stepPaints(by), words: rangeWords({ scale, ends, whole: by.whole, format: formatOf(by, fields), formatters }) };
}

/** A legend's entry, as an item says it belongs to one: what the highlight names it by, and the custom property its items' strength is read from. */
export interface ColorEntry {
    readonly key: string;
    readonly dim: `--color-dim-${string}`;
}

/** Every entry a colouring's legend may have. A value's is named by its text, which holds as others come and go before it. */
export const ENTRY = {
    /** A value's, and its place among the scale's. */
    value: (value: string, place: number): ColorEntry => ({ key: `=${value}`, dim: `--color-dim-v${place}` }),
    /** A step's. */
    step: (step: number): ColorEntry => ({ key: `step ${step}`, dim: `--color-dim-s${step}` }),
    others: { key: "others", dim: "--color-dim-others" },
    unset: { key: "unset", dim: "--color-dim-unset" },
} as const satisfies Record<string, ColorEntry | ((...given: never[]) => ColorEntry)>;

/** An entry of the legend, as it is drawn. */
export interface ColorLegendEntry extends ColorEntry {
    readonly words: string;
    /** Its swatch: a theme token, a step's paint, or `undefined` for no value's hollow one. */
    readonly swatch: string | StepPaint | undefined;
}

/** The one grey's name, and the slice's own word for no value. */
export const OTHERS_WORDS = "Others", UNSET_WORDS = "Unset";

/**
 * Whether what a colouring is drawn by has one of Others in it: a value shown
 * in its grey, or one the record is known to hold past those.
 *
 * @param scale - What it is drawn by
 * @returns Whether it has
 */
export const holdsOthers = (scale: ColorScale): boolean => scale?.type === "category" && (scale.more || scale.values.some(({ others }) => others));

/**
 * A colouring's legend: the values that have a colour, or a range's steps that
 * hold a number; Others, where a value shares its grey, the record is known to
 * hold one more, or an item drawn is one; and Unset, where an item may have no
 * value.
 *
 * @param coloring - The colouring
 * @param scale - What it is drawn by
 * @param othersDrawn - Whether an item drawn is one of Others
 * @returns Its entries; none where it has nothing to name
 */
export function legendEntries(coloring: JoinedColoring, scale: ColorScale, othersDrawn: boolean): ColorLegendEntry[] {
    const entries: ColorLegendEntry[] = scale === undefined ? [] : scale.type === "range"
        ? scale.words.entries.map(({ step, words }) => ({ ...ENTRY.step(step), words, swatch: scale.paints[step]! }))
        : scale.values.flatMap(({ value, words, token, others }, place) => (others ? [] : [{ ...ENTRY.value(value, place), words, swatch: token }]));
    if (othersDrawn || holdsOthers(scale)) entries.push({ ...ENTRY.others, words: OTHERS_WORDS, swatch: OTHERS_TOKEN });
    return entries.length === 0 || !coloring.by.unset ? entries : [...entries, { ...ENTRY.unset, words: UNSET_WORDS, swatch: undefined }];
}
