/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a colouring is on the wire: what an app lists for a builder's Colour by
 * control (east-workspace#2172), and what each item answers of it.
 *
 * @packageDocumentation
 */

import { ArrayType, BooleanType, DictType, FloatType, OptionType, StringType, StructType, VariantType } from "@elaraai/east";
import { LiteralValueType } from "@elaraai/east/internal";
import { ColorSchemeType, RecordSliceValueType, TickFormatType } from "@elaraai/east-ui/internal";

/**
 * The six colours a category's values take in turn, in the order they are handed out: what a person chooses among too. Past
 * them the values of a record share one grey, Others, so no more than this many of its values are ever read to be coloured.
 */
export const ITEM_COLORS = ["purple", "orange", "teal", "yellow", "pink", "blue"] as const;

/**
 * A colouring by values, each with a colour: a field's, a function's, or a
 * list of conditions, whose values are their words.
 *
 * @property values - The values the app names, or the first six a record read whole holds ({@link ITEM_COLORS}), in order; empty where the slice's index is asked. A value's label is the words the app or a
 *   status gives it, and empty where neither gives any: the renderer then says the slice's hint for the field, else the value itself.
 * @property more - Whether a record read whole holds values past these, its first: one a person gave a colour may be among them, and is not taken for gone. Never of
 *   values the app names, nor where the slice's index is asked, whose answer says so itself.
 * @property colors - The colours the app gives, by a value's `.east` text.
 * @property unset - Whether an item may have no value; never a list of conditions, whose unmet ones are not in the legend.
 */
export const ColoringCategoryType = StructType({
    values: ArrayType(RecordSliceValueType),
    more: BooleanType,
    colors: DictType(StringType, ColorSchemeType),
    unset: BooleanType,
});
/** Type representing {@link ColoringCategoryType}. */
export type ColoringCategoryType = typeof ColoringCategoryType;

/**
 * A colouring by a number, in five equal steps between its ends.
 *
 * @property min - Its lowest; none where the slice's index is asked.
 * @property max - Its highest; none where the slice's index is asked.
 * @property middle - What its steps are centred on, where the app gives one.
 * @property colors - One to three colours, low to high; empty for the heat ramp, or orange and blue around a `middle`.
 * @property format - How its numbers print, where the app says; else the field's own format.
 * @property unset - Whether an item may have no number.
 * @property whole - Whether its numbers are whole, which its legend's words follow.
 */
export const ColoringRangeType = StructType({
    min: OptionType(FloatType),
    max: OptionType(FloatType),
    middle: OptionType(FloatType),
    colors: ArrayType(ColorSchemeType),
    format: OptionType(TickFormatType),
    unset: BooleanType,
    whole: BooleanType,
});
/** Type representing {@link ColoringRangeType}. */
export type ColoringRangeType = typeof ColoringRangeType;

/**
 * One colouring, as the app listed it.
 *
 * @property key - Its name among the builder's colourings: what `initialColor` and a person's choice name it by.
 * @property label - Its words in the control, the menu and the legend.
 * @property field - The field it is by; none for a function or conditions, and where there is nothing to show and no index to ask, as a record read whole that holds no
 *   value. Where it is given, the slice's index is asked for what `by` leaves out, and for nothing else.
 * @property column - The column whose cells take it, a Sheet's and a Record's: the one the app names, else its field's; none for a function or conditions that name none,
 *   and for another builder's that names none.
 * @property by - By values, or by a number.
 */
export const ColoringType = StructType({
    key: StringType,
    label: StringType,
    field: OptionType(StringType),
    column: OptionType(StringType),
    by: VariantType({ category: ColoringCategoryType, range: ColoringRangeType }),
});
/** Type representing {@link ColoringType}. */
export type ColoringType = typeof ColoringType;

/**
 * An item's answer to each colouring its kind lists, in their order: Null is
 * unset, no condition holding, or a function that threw; a String a category's
 * value, as the `.east` text its {@link ColoringCategoryType} names it by, or a
 * condition's words; a Float a range's number.
 */
export const ItemColorsType = ArrayType(LiteralValueType);
/** Type representing {@link ItemColorsType}. */
export type ItemColorsType = typeof ItemColorsType;
