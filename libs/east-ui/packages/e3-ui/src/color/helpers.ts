/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The `Color` helpers (east-workspace#2172): what an app lists, by name, for a
 * builder's Colour by control — `Color.category`, `Color.range` and
 * `Color.when`. Each takes the row type, then what it colours by, then its
 * options, and is checked against that row type as it is typed, and again as
 * it is made.
 *
 * A helper knows nothing of the builder it is given to. What only the builder
 * knows — how its rows are read, a kind's status, the copies a Plan draws
 * from — is settled where the builder is built (`resolve.ts`).
 *
 * @packageDocumentation
 */

import {
    BooleanType, East, Expr, FloatType, IntegerType, StringType, isTypeEqual,
    type ArrayType, type DictType, type EastType, type ExprType, type FunctionType, type NeverType, type NullType, type OptionType, type StructType, type SubtypeExprOrValue,
    type TypeOf, type VariantType,
} from "@elaraai/east";
import type { ColorSchemeLiteral, ColorSchemeType, TickFormatType } from "@elaraai/east-ui/internal";
import { optionOf, typeText } from "../schedule/window.js";

// ============================================================================
// What an app writes
// ============================================================================

/** Brands a colouring, so a builder knows one from any other value. @internal */
export const COLORING: unique symbol = Symbol("Color");

/** A colour, as a Tag takes one: a scheme's name, or a value or an expression of `ColorSchemeType`. */
export type ColorInput = SubtypeExprOrValue<ColorSchemeType> | ColorSchemeLiteral;

/**
 * A function of the row, as a Sheet column's `value` is.
 *
 * @typeParam R - The row type
 * @typeParam T - What it gives
 */
export type ColorAccessor<R extends EastType, T extends EastType> = (row: ExprType<R>) => SubtypeExprOrValue<T>;

/**
 * A colouring over rows of one type: what `Color.category`, `Color.range` and
 * `Color.when` make, and a builder's `color` lists by name.
 *
 * @typeParam R - The row type
 */
export interface Coloring<R extends EastType> {
    /** The rows it is over: a function of their type, so a colouring over any other rows is refused as it is typed. */
    readonly [COLORING]: (row: R) => R;
}

/** What an Option holds; any other type itself. */
type Inner<T> = T extends VariantType<infer C> ? (C extends { some: infer S; none: NullType } ? S : T) : T;
/** The cases of a variant whose cases hold nothing; `never` for any other type. */
type Cases<T> = T extends VariantType<infer C> ? ([C[keyof C]] extends [NullType] ? Extract<keyof C, string> : never) : never;
/** The names of a row's fields. */
type FieldOf<R extends StructType> = Extract<keyof R["fields"], string>;
/** A type, or an Option of it. */
type Maybe<T extends EastType> = T | OptionType<T>;

/** What a category's colours are keyed by, by the type it colours by. */
type KeyOf<T> = Inner<T> extends BooleanType ? "true" | "false"
    : Inner<T> extends StringType ? string : Inner<T> extends IntegerType ? number : Cases<Inner<T>>;
/** What a category's `values` hold, by the type it colours by. */
type ValueOf<T> = Inner<T> extends BooleanType ? boolean
    : Inner<T> extends StringType ? string : Inner<T> extends IntegerType ? bigint : Cases<Inner<T>>;
/** The type a category is by: its field's, or what its function gives. */
type TypeBy<R extends StructType, F> = F extends FieldOf<R> ? R["fields"][F] : F extends (...args: never[]) => infer O ? TypeOf<O> : never;
/**
 * Whether what a category is by is not known yet. `tsc` settles a call's options once before it reads a function written
 * in place, when the function may still be any the helper takes, and refuses the call if they do not fit: so they are
 * held to nothing then, and to the function's own type once it is read.
 */
type Unread<T> = [NeverType] extends [T] ? true : false;
/** What a category's colours are keyed by: where a function's type is not one that says, text or a whole number. */
type KeysBy<R extends StructType, F> = Unread<TypeBy<R, F>> extends true ? string | number
    : [KeyOf<TypeBy<R, F>>] extends [never] ? string | number : KeyOf<TypeBy<R, F>>;
/** What a category's `values` hold: where a function's type is not one that says, text; `unknown` while it is unread. */
type ValuesBy<R extends StructType, F> = Unread<TypeBy<R, F>> extends true ? unknown
    : [ValueOf<TypeBy<R, F>>] extends [never] ? string : ValueOf<TypeBy<R, F>>;

/** A list of values of one type, or of each value and its words: one form for the whole list. */
type ListOf<T extends StringType | IntegerType> =
    SubtypeExprOrValue<ArrayType<T>> | SubtypeExprOrValue<ArrayType<StructType<{ value: T; label: StringType }>>>;
/** A category's `values`: a list at its own type, or its cases' names. */
type Listed<V> = unknown extends V ? unknown : string extends V ? ListOf<StringType> : [V] extends [bigint] ? ListOf<IntegerType> : readonly V[];
/** What a Dict of a category's colours is keyed by: a whole number's by itself, any other value's by its text or its name. */
type DictKey<V> = unknown extends V ? StringType | IntegerType : [V] extends [bigint] ? IntegerType : StringType;
/** A category's colours from data: a Dict of each value's. */
type ColorsFrom<K> = K extends StringType | IntegerType ? SubtypeExprOrValue<DictType<K, ColorSchemeType>> : never;

/**
 * What every colouring takes.
 *
 * @typeParam R - The row type
 * @property label - Its words in the control, the menu and the legend
 * @property column - The column whose cells take the colour
 */
export interface ColorOptions<R extends StructType> {
    /** Its words in the control, the menu and the legend. Left out, its name spelled out: `unit_cost` reads Unit cost. */
    label?: SubtypeExprOrValue<StringType>;
    /** A Sheet's or a Record's column whose cells take the colour. Left out, the column of the field it colours by. */
    column?: FieldOf<R>;
}

/**
 * What `Color.category` takes.
 *
 * @typeParam R - The row type
 * @typeParam K - What its colours are keyed by
 * @typeParam V - What its `values` hold
 * @property colors - A colour by value
 * @property values - Its values, in order
 */
export interface ColorCategoryOptions<R extends StructType, K extends string | number, V> extends ColorOptions<R> {
    /**
     * A colour by value, for the values that need one of their own: a variant's by its case, yes and no by `true` and
     * `false` — or a Dict from data. A value with none takes the next of the six colours.
     */
    colors?: { readonly [X in K]?: ColorInput } | ColorsFrom<DictKey<V>>;
    /**
     * Its values, in the order they take their colours: values, or each value and its words (`{ value, label }`) — one
     * form for the whole list. A variant's are its cases' names. Left out, they are a variant's cases, yes and no, or
     * the values the record holds.
     */
    values?: Listed<V>;
}

/**
 * What `Color.range` takes.
 *
 * @typeParam R - The row type
 * @property min - Its lowest
 * @property max - Its highest
 * @property middle - What its steps are centred on
 * @property format - How its numbers print
 * @property colors - One to three colours, low to high
 */
export interface ColorRangeOptions<R extends StructType> extends ColorOptions<R> {
    /** Its lowest: a number below it takes the first step. Left out, the lowest the record holds of the field. */
    min?: SubtypeExprOrValue<FloatType>;
    /** Its highest: a number past it takes the last step. Left out, the highest the record holds of the field. */
    max?: SubtypeExprOrValue<FloatType>;
    /** What its steps are centred on, as far to each side as the further end. */
    middle?: SubtypeExprOrValue<FloatType>;
    /** How its numbers print in the legend (`Format.*`). Left out, as the field prints. */
    format?: SubtypeExprOrValue<TickFormatType>;
    /** One colour, faint to strong; two, meeting in the middle; or three, low, middle and high. Left out, the heat ramp, or orange and blue around a `middle`. */
    colors?: readonly [ColorInput] | readonly [ColorInput, ColorInput] | readonly [ColorInput, ColorInput, ColorInput];
}

/**
 * One condition of `Color.when`.
 *
 * @typeParam R - The row type
 * @property label - Its words
 * @property color - Its colour
 * @property if - Whether it holds for a row
 */
export interface ColorCondition<R extends StructType> {
    /** Its words, in the legend and wherever an item says what its colour means: one condition's alone. */
    label: SubtypeExprOrValue<StringType>;
    /** Its colour. */
    color: ColorInput;
    /** Whether it holds for a row. The first that does gives the row its colour. */
    if: ColorAccessor<R, BooleanType>;
}

// ============================================================================
// What a helper makes
// ============================================================================

/** What a colouring reads of a row: one of its fields, or a function of it. @internal */
export type ColoringRead =
    | { readonly field: string }
    | { readonly accessor: (row: ExprType<EastType>) => unknown };

/** What a colouring is by, as its helper was given it: the options erased, and read where the builder is built. @internal */
export type ColoringBy =
    | {
        readonly helper: "category"; readonly read: ColoringRead; readonly colors: unknown; readonly values: unknown;
        /** The type it colours by, beneath an Option, and whether it is one. */
        readonly type: EastType; readonly optional: boolean;
    }
    | {
        readonly helper: "range"; readonly read: ColoringRead; readonly min: unknown; readonly max: unknown; readonly middle: unknown;
        readonly format: unknown; readonly colors: readonly unknown[];
        /** The type it colours by, beneath an Option, and whether it is one. */
        readonly type: EastType; readonly optional: boolean;
    }
    | { readonly helper: "when"; readonly conditions: readonly ColorCondition<StructType>[] };

/** A colouring, as its builder reads it: its row type, its options and what it is by. @internal */
export interface ColoringDeclaration extends Coloring<StructType> {
    readonly rowType: StructType;
    readonly label: SubtypeExprOrValue<StringType> | undefined;
    readonly column: string | undefined;
    readonly by: ColoringBy;
}

/**
 * Whether a value is a colouring a `Color` helper made.
 *
 * @param value - What an app listed
 * @returns Whether it is one
 * @internal
 */
export function isColoring(value: unknown): value is ColoringDeclaration {
    return typeof value === "object" && value !== null && !(value instanceof Expr) && COLORING in value;
}

/** Whether a type is a variant whose cases hold nothing. */
function isCases(type: EastType): type is VariantType {
    return type.type === "Variant" && Object.values(type.cases as Record<string, EastType>).every((held) => held.type === "Null");
}

/** What each helper colours by: the types it takes beneath an Option, and how its refusals say them. */
interface Takes {
    /** Whether a field of a type, its Option taken off, is one it takes. */
    readonly field: (type: EastType) => boolean;
    /** Whether a function may give a type, its Option taken off. */
    readonly given: (type: EastType) => boolean;
    /** What a field it takes holds. */
    readonly fields: string;
    /** What a function of the row gives it. */
    readonly gives: string;
}

const isText = (type: EastType): boolean => isTypeEqual(type, StringType) || isTypeEqual(type, BooleanType) || isTypeEqual(type, IntegerType);
const isNumber = (type: EastType): boolean => isTypeEqual(type, FloatType) || isTypeEqual(type, IntegerType);

const CATEGORY: Takes = {
    field: (type) => isText(type) || isCases(type), given: isText,
    fields: "text, yes or no, a whole number, or a variant whose cases hold nothing", gives: "text, yes or no, or a whole number",
};
const RANGE: Takes = { field: isNumber, given: isNumber, fields: "a number", gives: "a number" };

/**
 * What a function of the row gives, as East infers it from the function's own body.
 *
 * @param rowType - The type it is given: the row's, or a copy's (#1725)
 * @param accessor - The function
 * @returns The type
 * @internal
 */
export function accessorGives(rowType: EastType, accessor: (row: ExprType<EastType>) => unknown): EastType {
    const inferred = East.function([rowType], undefined, (_$, row) => accessor(row) as ExprType<EastType>);
    return (Expr.type(inferred as unknown as Expr) as FunctionType).output as EastType;
}

/** What a colouring is by, checked against its row type. */
function readBy(where: string, rowType: StructType, by: unknown, takes: Takes): { read: ColoringRead; type: EastType; optional: boolean } {
    const fields = rowType.fields as Record<string, EastType>;
    if (typeof by === "function") {
        const accessor = by as (row: ExprType<EastType>) => unknown;
        const type = accessorGives(rowType, accessor);
        const inner = optionOf(type);
        if (!takes.given(inner ?? type)) {
            throw new Error(`${where}: a function of the row gives ${takes.gives}, or an Option of one — and this one gives ${typeText(type)}`);
        }
        return { read: { accessor }, type: inner ?? type, optional: inner !== undefined };
    }
    const field = by as string;
    const fits = Object.keys(fields).filter((name) => takes.field(optionOf(fields[name]!) ?? fields[name]!));
    const type = fields[field];
    if (type === undefined) throw new Error(`${where}: "${field}" is a field the row does not have — it colours by ${fits.join(", ") || "none of its fields"}`);
    const inner = optionOf(type);
    if (!fits.includes(field)) {
        throw new Error(`${where}: "${field}" holds ${typeText(type)}, and it colours by a field holding ${takes.fields}, or an Option of one — ` +
            `${fits.join(", ") || "none of the row's"}`);
    }
    return { read: { field }, type: inner ?? type, optional: inner !== undefined };
}

/** A colouring, made: its row type and its options checked, what it is by as its helper settled it. */
function coloring<R extends StructType>(where: string, rowType: R, options: ColorOptions<R> | undefined, by: (row: StructType) => ColoringBy): Coloring<R> {
    if ((rowType as EastType | undefined)?.type !== "Struct") {
        throw new Error(`${where}: takes the row's type first, a StructType — ${where}(Job, …)`);
    }
    const column = options?.column;
    if (column !== undefined && !Object.hasOwn(rowType.fields, column)) {
        throw new Error(`${where}: \`column\` names "${column}", a field the row does not have (${Object.keys(rowType.fields).join(", ")})`);
    }
    const made: Omit<ColoringDeclaration, typeof COLORING> & Coloring<R> = {
        [COLORING]: (row) => row, rowType, label: options?.label, column, by: by(rowType),
    };
    return made;
}

/**
 * Colours by values, each with its own colour: a field holding text, yes or
 * no, a whole number or a variant whose cases hold nothing, or a function of
 * the row giving text, yes or no or a whole number — any of them in an
 * Option, whose `none` is Unset.
 *
 * Six colours are handed out in the values' order, skipping those the app
 * gave; any past them share one grey, Others. Name the values that matter in
 * `values` where there are more than six.
 *
 * @typeParam R - The row type
 * @typeParam F - The field, or the function of the row
 * @param row - The row type
 * @param by - The field, or the function of the row
 * @param options - Its words, its colours by value, and its values in order
 * @returns The colouring, for a builder's `color`
 * @throws {Error} When `by` names a field the row lacks or one holding another type, or is a function giving another
 *   type, naming the fields that fit; and when `column` names a field the row lacks
 * @example
 * ```tsx
 * import { NullType, StringType, StructType, VariantType } from "@elaraai/east";
 * import { Color } from "@elaraai/e3-ui";
 *
 * const Job = StructType({ customer: StringType, stage: VariantType({ cutting: NullType, packing: NullType }) });
 *
 * const color = {
 *     customer: Color.category(Job, "customer"),
 *     stage: Color.category(Job, "stage", { label: "Stage", colors: { cutting: "purple", packing: "teal" } }),
 * };
 * ```
 */
function category<
    R extends StructType,
    // The fields are spelled out in place, not behind a name, so an error lists them.
    const F extends { [X in FieldOf<R>]: [KeyOf<R["fields"][X]>] extends [never] ? never : X }[FieldOf<R>]
        | ColorAccessor<R, Maybe<StringType> | Maybe<IntegerType> | Maybe<BooleanType>>,
>(row: R, by: F, options?: ColorCategoryOptions<R, KeysBy<R, F>, ValuesBy<R, F>>): Coloring<R> {
    const where = "Color.category";
    return coloring(where, row, options, (rowType) => ({ helper: "category", ...readBy(where, rowType, by, CATEGORY), colors: options?.colors, values: options?.values }));
}

/**
 * Colours by a number, in five equal steps from its lowest to its highest: a
 * number field, or a function of the row giving a number — either in an
 * Option, whose `none` is Unset, as NaN and the infinite are.
 *
 * Left out, `min` and `max` are the record's own, whatever the filters: read
 * off an index that starts with the field where the record is read a page at a
 * time. A function of the row needs both.
 *
 * @typeParam R - The row type
 * @param row - The row type
 * @param by - The field, or the function of the row
 * @param options - Its words, its ends, its middle, its format and its colours
 * @returns The colouring, for a builder's `color`
 * @throws {Error} When `by` names a field the row lacks or one holding no number, or is a function giving none, naming
 *   the fields that fit; when `colors` is not one to three; and when `column` names a field the row lacks
 * @example
 * ```tsx
 * import { DateTimeType, FloatType, StructType } from "@elaraai/east";
 * import { Color } from "@elaraai/e3-ui";
 *
 * const Job = StructType({ hours: FloatType, end: DateTimeType, due: DateTimeType });
 *
 * const color = {
 *     hours: Color.range(Job, "hours"),
 *     spare: Color.range(Job, (job) => job.end.durationDays(job.due), { label: "Days to spare", min: 0, max: 4, colors: ["danger", "warning", "success"] }),
 * };
 * ```
 */
function range<R extends StructType>(
    row: R,
    by: { [X in FieldOf<R>]: Inner<R["fields"][X]> extends IntegerType | FloatType ? X : never }[FieldOf<R>] | ColorAccessor<R, Maybe<FloatType> | Maybe<IntegerType>>,
    options?: ColorRangeOptions<R>,
): Coloring<R> {
    const where = "Color.range";
    const colors: unknown = options?.colors ?? [];
    if (!Array.isArray(colors) || colors.length > 3 || (options?.colors !== undefined && colors.length === 0)) {
        throw new Error(`${where}: \`colors\` is a list of one to three colours, low to high — left out, the heat ramp`);
    }
    return coloring(where, row, options, (rowType) => ({
        helper: "range", ...readBy(where, rowType, by, RANGE), min: options?.min, max: options?.max, middle: options?.middle, format: options?.format, colors,
    }));
}

/**
 * Colours by conditions, in order: the first that holds for a row gives it its
 * colour, and its words say what the colour means. A row none holds for is
 * drawn as it is with no colouring on.
 *
 * @typeParam R - The row type
 * @param row - The row type
 * @param conditions - Each condition: its words, its colour, and whether it holds for a row
 * @param options - The colouring's words, and the column whose cells take it
 * @returns The colouring, for a builder's `color`
 * @throws {Error} When a condition's `if` gives no Boolean, or `column` names a field the row lacks
 * @example
 * ```tsx
 * import { BooleanType, FloatType, StructType } from "@elaraai/east";
 * import { Color } from "@elaraai/e3-ui";
 *
 * const Job = StructType({ hours: FloatType, urgent: BooleanType });
 *
 * const color = {
 *     limits: Color.when(Job, [
 *         { label: "Over 7 hours", color: "danger", if: (job) => job.hours.greater(7.0) },
 *         { label: "Urgent, over 3 hours", color: "warning", if: (job) => job.urgent.and(() => job.hours.greater(3.0)) },
 *     ], { label: "Hours, limits" }),
 * };
 * ```
 */
function when<R extends StructType>(row: R, conditions: readonly ColorCondition<R>[], options?: ColorOptions<R>): Coloring<R> {
    const where = "Color.when";
    return coloring(where, row, options, (rowType) => {
        conditions.forEach((condition, i) => {
            const gives = accessorGives(rowType, condition.if as unknown as (row: ExprType<EastType>) => unknown);
            if (!isTypeEqual(gives, BooleanType)) {
                throw new Error(`${where}: condition ${i + 1}'s \`if\` says whether it holds for a row, a Boolean — and this one gives ${typeText(gives)}`);
            }
        });
        return { helper: "when", conditions: conditions as unknown as readonly ColorCondition<StructType>[] };
    });
}

/** The `Color` namespace's type. */
export interface ColorNamespace {
    /** Colours by values, each with its own colour. See {@link Color.category}. */
    readonly category: typeof category;
    /** Colours by a number, in five equal steps. See {@link Color.range}. */
    readonly range: typeof range;
    /** Colours by conditions, the first that holds. See {@link Color.when}. */
    readonly when: typeof when;
}

/**
 * The ways a builder colours its items, listed by name in a `color`: on each
 * kind in `events` for the Plan, the Calendar, the Roster and the Allocation,
 * and on `Allocation.requests`; on the Sheet and on `Sheet.group`; on the
 * Record; on each kind in the Schematic's `items`; and on the Flowchart's
 * states. A person picks one of them from the builder's Colour by control, and
 * `initialColor` names the one it starts with.
 *
 * @remarks
 * A colouring may be made once and given to two builders over rows of one
 * type. A name two kinds of one builder share is one line in the menu.
 */
export const Color: ColorNamespace = { category, range, when };
