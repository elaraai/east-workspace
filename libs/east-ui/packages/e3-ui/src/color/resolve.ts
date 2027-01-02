/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The colourings an app lists, settled over the rows of one builder's kind
 * (east-workspace#2172): what goes on the wire for each ({@link ColoringType}),
 * the function that gives a row's answer to it, and every refusal the page is
 * built with, each naming what to change.
 *
 * Where a category's values and a range's ends come from:
 *
 * - what the app names wins: `values`, `min` and `max`;
 * - a field drawn from a register has its members, in their order, with their
 *   words and their tones, and so has a kind's status its cases;
 * - a variant's values are its cases, and yes and no are themselves;
 * - a field the page is scoped by, or an index the page lists starts with, is
 *   left to the slice's handle, which the renderer asks (`ends`,
 *   `firstValues`): nothing is written of it here;
 * - a field of rows read whole has what the rows hold, worked out in East over
 *   every one of them, never the window's: its first six values, as an index
 *   gives them, and whether it holds more, so a record has the same colours
 *   however it is read;
 * - anything else has the values its `colors` name, or is refused.
 *
 * So nothing past this module knows how an app wrote a colouring: a list of
 * conditions is a category whose values are its words, and a record read whole
 * is one the renderer asks nothing of.
 *
 * @packageDocumentation
 */

import {
    ArrayType, BooleanType, DictType, East, Expr, FloatType, IntegerType, OptionType, StringType, StructType, isTypeEqual,
    isValueOf, none, parseFor, printFor, some, variant,
    type EastType, type ExprType, type FunctionType, type SetType, type SubtypeExprOrValue, type VariantType,
} from "@elaraai/east";
import { LiteralValueType } from "@elaraai/east/internal";
import {
    ColorSchemeType, RecordSliceValueType, TickFormatType, recordFieldIndex, recordIndexDeclaration, recordScopedFields, resolveTag, spellOut,
} from "@elaraai/east-ui/internal";
import { fieldOf } from "../schedule/fields.js";
import type { ScheduleCopy } from "../schedule/record-window.js";
import { typeText } from "../schedule/window.js";
import { accessorGives, isColoring, type ColorInput, type ColoringBy, type ColoringDeclaration, type ColoringRead } from "./helpers.js";
import { ColoringType, ITEM_COLORS } from "./types.js";

// ============================================================================
// What a builder lists
// ============================================================================

/** What an app gives a kind's `color`: its colourings by name, as the builder holds them before it reads them. */
export type ColoringList = Readonly<Record<string, unknown>> | undefined;

/** One kind's colourings beside the builder's others: the slot an app knows the kind by, and what it lists. */
export interface ColoringSlot {
    /** The kind's slot: an event kind's, or the Allocation's requests'. */
    readonly slot: string;
    /** Its `color`. */
    readonly color: ColoringList;
}

/** A name JavaScript lists before every other, whatever order an app wrote them in: a whole number's. */
const WHOLE_NAME = /^(?:0|[1-9]\d*)$/;

/**
 * A kind's colourings, in the app's order, each checked to be one.
 *
 * @throws {Error} For a name that is a whole number, and for a value no `Color` helper made
 */
function listed(builder: string, color: ColoringList): (readonly [name: string, coloring: ColoringDeclaration])[] {
    return Object.entries(color ?? {}).filter(([, given]) => given !== undefined).map(([name, given]) => {
        if (WHOLE_NAME.test(name)) throw new Error(`${builder}: color '${name}' is named with a whole number — name it in words`);
        if (!isColoring(given)) {
            throw new Error(`${builder}: color '${name}' is made by no Color helper — give it Color.category, Color.range or Color.when`);
        }
        return [name, given] as const;
    });
}

/** What a category colours by, as a refusal says it. */
function categoryWords(type: EastType): string {
    if (type.type === "Variant") return `the cases ${Object.keys(type.cases as Record<string, EastType>).join(", ")}`;
    return isTypeEqual(type, BooleanType) ? "yes or no" : isTypeEqual(type, IntegerType) ? "whole numbers" : "text";
}

/** Two colourings that cannot be one line of a menu, each as a refusal says it; `undefined` where they can. */
function apart(a: ColoringBy, b: ColoringBy): readonly [string, string] | undefined {
    if (a.helper === "range" && b.helper === "range") {
        const words = (by: typeof a) => `a range of ${isTypeEqual(by.type, IntegerType) ? "whole numbers" : "numbers"}`;
        return isTypeEqual(a.type, b.type) ? undefined : [words(a), words(b)];
    }
    if (a.helper === "when" && b.helper === "when") return undefined;
    if (a.helper === "category" && b.helper === "category" && isTypeEqual(a.type, b.type)) return undefined;
    const words = (by: ColoringBy) => by.helper === "category" ? `a category of ${categoryWords(by.type)}` : by.helper === "range" ? "a range" : "a list of conditions";
    return [words(a), words(b)];
}

/**
 * Holds a builder's colourings together: a name two of its kinds share is one
 * line in the menu, so both are made by the one helper over the one type,
 * beneath an Option; and the one it starts with is one of them.
 *
 * @param builder - The builder, as its refusals name it (`Plan`)
 * @param slots - Each kind's colourings, in the order the app lists its kinds
 * @param initialColor - The colouring the builder starts with; `undefined` for none
 * @returns The payload's `initialColor`
 * @throws {Error} For a name that is a whole number, a value no `Color` helper made, two kinds' colourings of one name
 *   that cannot be one, and an `initialColor` naming none of them
 * @internal
 */
export function initialColorOf(builder: string, slots: readonly ColoringSlot[], initialColor: string | undefined): ExprType<OptionType<StringType>> {
    const held = new Map<string, { readonly slot: string; readonly by: ColoringBy }>();
    for (const { slot, color } of slots) {
        for (const [name, { by }] of listed(builder, color)) {
            const first = held.get(name);
            if (first === undefined) {
                held.set(name, { slot, by });
                continue;
            }
            const words = apart(first.by, by);
            if (words !== undefined) {
                throw new Error(`${builder}: color '${name}' is ${words[0]} on '${first.slot}' and ${words[1]} on '${slot}' — give one another name`);
            }
        }
    }
    if (initialColor !== undefined && !held.has(initialColor)) {
        throw new Error(`${builder}: initialColor '${initialColor}' is none of its colourings (${[...held.keys()].join(", ") || "none"})`);
    }
    return East.value(initialColor === undefined ? none : some(initialColor), OptionType(StringType));
}

// ============================================================================
// Over a kind's rows
// ============================================================================

/** How one case of a kind's status shows: its words and its tone. */
export interface ColoringStatusCase {
    /** The case. */
    readonly case: string;
    /** Its words. */
    readonly label: ExprType<StringType>;
    /** Its tone, as a colour scheme. */
    readonly tone: ExprType<ColorSchemeType>;
}

/** A register's member, as a colouring takes it. */
export const ColoringMemberType = StructType({
    /** What the field holds of it, as its `.east` text, beneath an Option. */
    value: StringType,
    /** Its words; empty where it has none of its own. */
    label: StringType,
    /** Its tone, as a colour scheme; none for a member with none, which takes the next of the six colours. */
    tone: OptionType(ColorSchemeType),
});
/** Type alias for {@link ColoringMemberType}. */
export type ColoringMemberType = typeof ColoringMemberType;

/** What a field is drawn from, one member to an item: a Sheet's register, whose members are data. */
export interface ColoringRegister {
    /** The field. */
    readonly field: string;
    /** Its members, each once, in their order. */
    readonly members: ExprType<ArrayType<ColoringMemberType>>;
}

/** The rows a kind's colourings are over, and how the page reads them. */
export interface ColoringRows {
    /** The builder, as its refusals name it (`Plan`). */
    readonly builder: string;
    /** The rows' type. */
    readonly rowType: StructType;
    /** The copy of each row a Plan draws its events from (#1725), which a colouring's function is given in the row's place; `undefined`, the row. */
    readonly copy?: Pick<ScheduleCopy, "index" | "type"> | undefined;
    /** The rows' source of the builder's slice, whose handle answers a field's values and ends; `undefined` for rows read through none. */
    readonly part?: ExprType<StructType> | undefined;
    /** Every row, where they are read whole; `undefined` for rows read a page at a time. */
    readonly whole?: (() => ExprType<DictType<EastType, EastType>>) | undefined;
    /** The field the rows' status is, and how each of its cases shows, in their order; `undefined` for rows with none. */
    readonly status?: { readonly field: string; readonly cases: readonly ColoringStatusCase[] } | undefined;
    /** The registers the rows' other fields are drawn from; none left out. */
    readonly registers?: readonly ColoringRegister[] | undefined;
    /** Whether a colour shows in a column's cells, as a Sheet's and a Record's do: a colouring by a field that names no column is then of its field's. */
    readonly columns?: boolean | undefined;
    /** The fields the builder prints with a format of their own; none left out. */
    readonly printed?: readonly { readonly field: string; readonly format: SubtypeExprOrValue<TickFormatType> }[] | undefined;
}

/** A colouring by a field, asked by that field's value alone. */
export interface ColoringOfField {
    /** The field. */
    readonly field: string;
    /** Its answer of the field's value, as the row holds it — an Option's `none` among them: what its answer of a row is, of the row's own. */
    readonly of: ExprType<FunctionType<[EastType], LiteralValueType>>;
}

/** A kind's colourings, settled: its wire, and each one's answer of a row. */
export interface ResolvedColorings {
    /** The kind's `colorings`, in the app's order. */
    readonly colorings: ExprType<ArrayType<ColoringType>>;
    /**
     * Each colouring's answer of a row, in the same order: Null for a row with no value, or none of its conditions
     * holding. Each may throw, as the app's own function may (`colorsEvalOf` in `utils/record-kind.ts` holds each to
     * itself).
     */
    readonly of: readonly ExprType<FunctionType<[EastType], LiteralValueType>>[];
    /**
     * Each colouring by a field, asked by that field alone, in the same order: what answers for a row that holds some of
     * its fields and not yet others. `undefined` for one by a function or by conditions, which reads the whole row.
     */
    readonly ofField: readonly (ColoringOfField | undefined)[];
}

/** A category's values on the wire. */
type Values = ExprType<ArrayType<RecordSliceValueType>>;
/** A category's colours on the wire. */
type Colors = ExprType<DictType<StringType, ColorSchemeType>>;

const ValuesType = ArrayType(RecordSliceValueType);
const ColorsType = DictType(StringType, ColorSchemeType);
const EndsType = StructType({ min: FloatType, max: FloatType });
/** What a colouring is by, on the wire. */
const ByType = ColoringType.fields.by;

/** The values of a list that gives no words: the renderer finds a value's in the slice's hints, else says the value itself. */
const unworded = (values: readonly string[]): Values => East.value(values.map((value) => ({ value, label: "" })), ValuesType);

/** What a value written in the code is as text, by the type a category colours by: a variant's by its case's name. */
function textOf(type: EastType, value: unknown): string | undefined {
    const own = type.type === "Variant" && isValueOf(value, StringType) ? variant(value as string, null) : value;
    return isValueOf(own, type) ? printFor(type)(own) : undefined;
}

/** The text of what a category's `colors` is keyed by where it is written in the code: an object's keys, each a name. */
function textOfName(type: EastType, name: string): string | undefined {
    if (isTypeEqual(type, StringType) || type.type === "Variant") return textOf(type, name);
    const read = parseFor(type)(name);
    return read.success ? printFor(type)(read.value) : undefined;
}

/** The values a category's type alone says: a variant's cases, in their order, and yes and no; `undefined` for text and whole numbers. */
function closedValues(type: EastType): string[] | undefined {
    if (type.type === "Variant") return Object.keys((type as VariantType).cases).map((name) => textOf(type, name)!);
    return isTypeEqual(type, BooleanType) ? [true, false].map((value) => textOf(type, value)!) : undefined;
}

/** A category's `values`, or its `colors`, as the app gave it: nothing, written in the code, or read from data. */
type Given<T> = { readonly from: "nothing" } | { readonly from: "code" | "data"; readonly held: T };

/**
 * A variant's `values`, or yes and no's, as their texts: written in the code, by name.
 *
 * @throws {Error} Naming the colouring, for a value it does not colour by
 */
function closedGiven(named: string, type: EastType, given: unknown): string[] {
    return (given as readonly unknown[]).map((value) => {
        const text = textOf(type, value);
        if (text === undefined) throw new Error(`${named} lists a value it does not colour by — it colours by ${categoryWords(type)}`);
        return text;
    });
}

/**
 * The `values` of text or of whole numbers, as the wire carries them: each its text, and its words where the list gives
 * them — one form for the whole list, values, or each value and its words.
 *
 * @throws {Error} Naming the colouring, for values of another type
 */
function valuesGiven(named: string, type: EastType, given: unknown): Given<Values> {
    if (given === undefined || (Array.isArray(given) && given.length === 0)) return { from: "nothing" };
    const data = given instanceof Expr;
    const listType = data ? Expr.type(given) as EastType : undefined;
    const first: unknown = data ? undefined : (given as readonly unknown[])[0];
    const itemType = listType?.type === "Array" ? listType.value as EastType : first instanceof Expr ? Expr.type(first) as EastType : undefined;
    const worded = itemType === undefined ? typeof first === "object" && first !== null && "label" in first : itemType.type === "Struct";
    try {
        const held = worded
            ? (East.value(given as never, ArrayType(StructType({ value: type, label: StringType }))) as unknown as ExprType<ArrayType<StructType<{ value: EastType; label: StringType }>>>)
                .map((_$, item) => ({ value: East.print(item.value), label: item.label }))
            : (East.value(given as never, ArrayType(type)) as unknown as ExprType<ArrayType<EastType>>)
                .map((_$, item) => ({ value: East.print(item as ExprType<EastType>), label: "" }));
        return { from: data ? "data" : "code", held: held as unknown as Values };
    } catch (err) {
        throw new Error(`${named} colours by ${categoryWords(type)}, and its \`values\` are of another type — values, or each value and its words, { value, label }`, { cause: err });
    }
}

/** A category's `colors`, as its wire and its values are made of them. */
interface ColorsHeld {
    /** Each of the app's colours by its value's text, over its register's tones where it has one. */
    readonly over: (tones: Colors | undefined) => Colors;
    /** The values it names, in its order. */
    readonly names: () => Values;
}

/** A Dict of each value's colour, as its wire carries it: by the value's text. */
type ColorsByValue = ExprType<DictType<EastType, ColorSchemeType>>;

/**
 * A category's `colors`: written in the code by value, or a Dict of them from data.
 *
 * @throws {Error} Naming the colouring, for a value it does not colour by, and a Dict keyed by another type
 */
function colorsGiven(named: string, type: EastType, given: unknown): Given<ColorsHeld> {
    if (given === undefined) return { from: "nothing" };
    if (!(given instanceof Expr) && !(given instanceof Map)) {
        const entries = Object.entries(given as Readonly<Record<string, ColorInput | undefined>>).filter((entry): entry is [string, ColorInput] => entry[1] !== undefined)
            .map(([name, color]) => {
                const text = textOfName(type, name);
                if (text === undefined) throw new Error(`${named} gives '${name}' a colour, and colours by ${categoryWords(type)}`);
                return [text, resolveTag(color, ColorSchemeType)] as const;
            });
        if (entries.length === 0) return { from: "nothing" };
        return { from: "code", held: {
            over: (tones) => tones === undefined ? East.value(new Map(entries), ColorsType) : Expr.block(($) => {
                const out = $.let(tones, ColorsType);
                for (const [text, color] of entries) $(out.insertOrUpdate(text, color));
                return out;
            }) as unknown as Colors,
            names: () => unworded(entries.map(([text]) => text)),
        } };
    }
    if (given instanceof Map && given.size === 0) return { from: "nothing" };
    // A variant's cases, and yes and no, are named by text in a Dict; text and whole numbers are themselves.
    const closed = closedValues(type);
    const keyType = closed === undefined ? type : StringType;
    let byValue: ColorsByValue;
    try {
        byValue = East.value(given as never, DictType(keyType, ColorSchemeType)) as unknown as ColorsByValue;
    } catch (err) {
        throw new Error(`${named} colours by ${typeText(type)}, and its \`colors\` from data are a Dict of ${typeText(keyType)} to a colour scheme`, { cause: err });
    }
    // Each value the Dict colours, by its text. A name that is no case of the variant's colours nothing.
    const cases = closed === undefined ? undefined
        : type.type === "Variant" ? Object.keys((type as VariantType).cases).map((name) => [name, textOf(type, name)!] as const) : closed.map((text) => [text, text] as const);
    return { from: "data", held: {
        over: (tones) => Expr.block(($) => {
            const all = $.const(byValue);
            const out = $.let(tones ?? new Map(), ColorsType);
            if (cases === undefined) {
                $.for(all, ($2, color, value) => { $2(out.insertOrUpdate(East.print(value as ExprType<EastType>), color)); });
            } else {
                for (const [name, text] of cases) {
                    $.match(all.tryGet(name as never), { some: ($2, color) => { $2(out.insertOrUpdate(text, color as ExprType<ColorSchemeType>)); } });
                }
            }
            return out;
        }) as unknown as Colors,
        names: () => byValue.toArray((_$, _color, value) => ({ value: East.print(value as ExprType<EastType>), label: "" })) as unknown as Values,
    } };
}

/** What a field is drawn from: a status's cases in the variant's own order, each with its look, else the register the builder names; `undefined` for neither. */
function registerOf(rows: ColoringRows, field: string | undefined, type: EastType): ColoringRegister | undefined {
    const { status } = rows;
    if (field === undefined) return undefined;
    if (status?.field !== field) return rows.registers?.find((register) => register.field === field);
    const shown = new Map(status.cases.map((one) => [textOf(type, one.case), one] as const));
    return { field, members: East.value((closedValues(type) ?? []).map((text) => {
        const look = shown.get(text);
        return { value: text, label: look?.label ?? "", tone: look === undefined ? none : some(look.tone) };
    }), ArrayType(ColoringMemberType)) };
}

/** What a category by a field drawn from a register shows. */
const RegisterReadType = StructType({ values: ValuesType, tones: ColorsType });

/**
 * What a register says of a category: its members in their order, or the app's own values where it gives some, one with
 * no words taking its member's; and each one's tone.
 */
const registerRead = East.function([ArrayType(ColoringMemberType), OptionType(ValuesType)], RegisterReadType, ($, members, named) => {
    const words = $.const(members.toDict((_$, member) => member.value, (_$, member) => member.label, (_$, first) => first));
    const values = $.const(named.match({
        none: (_$) => members.map((_$2, member) => ({ value: member.value, label: member.label })),
        some: (_$, own) => own.map((_$2, { value, label }) => ({ value, label: label.equal("").ifElse((_$3) => words.get(value, (_$4) => ""), (_$3) => label) })),
    }), ValuesType);
    const shown = $.const(values.toSet((_$, { value }) => value));
    const tones = $.let(new Map(), ColorsType);
    $.for(members, ($2, { value, tone }) => {
        $2.match(tone, { some: ($3, color) => { $3.if(shown.has(value), ($4) => { $4(tones.insertOrUpdate(value, color)); }); } });
    });
    return { values, tones };
});

/** How many of a record's values have a colour each, and go on the wire: the rest are Others. */
const COLORED = BigInt(ITEM_COLORS.length);

/**
 * The first values a field of some rows holds, each once, in its own order: as many as there are colours, and one past
 * them, which says that there are more. What an Option field holds, its `none` passed over.
 */
function valuesHeld(rows: ExprType<DictType<EastType, EastType>>, field: string, optional: boolean): Values {
    const held = optional
        ? (rows.filterMap((_$, row) => fieldOf(row, field)) as unknown as ExprType<DictType<EastType, EastType>>).toSet((_$, value) => value)
        : rows.toSet((_$, row) => fieldOf(row, field));
    const first = (held as unknown as ExprType<SetType<EastType>>).toArray((_$, value) => value).slice(0n, COLORED + 1n);
    return first.map((_$, value) => ({ value: East.print(value as ExprType<EastType>), label: "" })) as unknown as Values;
}

/** The lowest and the highest number a field of some rows holds: unset, NaN and the infinite passed over; none where no row holds one. */
function endsHeld(rows: ExprType<DictType<EastType, EastType>>, number: ExprType<FunctionType<[EastType], OptionType<FloatType>>>): ExprType<OptionType<typeof EndsType>> {
    return Expr.block(($) => {
        const numberOf = $.const(number);
        const ends = $.let(none, OptionType(EndsType));
        $.for(rows, ($2, row) => {
            $2.match(numberOf(row as never), {
                some: ($3, n) => {
                    $3.assign(ends, East.value(some(ends.match({
                        none: (_$4) => East.value({ min: n, max: n }, EndsType),
                        some: (_$4, held) => East.value({ min: East.min(held.min, n), max: East.max(held.max, n) }, EndsType),
                    })), OptionType(EndsType)));
                },
            });
        });
        return ends;
    }) as unknown as ExprType<OptionType<typeof EndsType>>;
}

/** A value as a literal of one kind: what an item carries of a colouring. */
const literal = (kind: "String" | "Float", value: ExprType<StringType> | ExprType<FloatType>): ExprType<LiteralValueType> =>
    East.value(variant(kind, value) as never, LiteralValueType);

/** What an item carries of a colouring it has no value of. */
const nothing = (): ExprType<LiteralValueType> => East.value(variant("Null", null), LiteralValueType);

/** One colouring as it is settled: its words in a refusal, what it is, and its rows. */
interface Settling<H extends ColoringBy["helper"]> {
    /** The colouring, as a refusal starts (`Plan: color 'stage'`). */
    readonly named: string;
    /** What it is by. */
    readonly by: Extract<ColoringBy, { readonly helper: H }>;
    /** Its rows. */
    readonly rows: ColoringRows;
    /** Its wire, given what it is by and its field. */
    readonly wire: (by: ExprType<typeof ByType>, field: ExprType<OptionType<StringType>>) => ExprType<ColoringType>;
}

/** One colouring's answers: of a row, and, where it is by a field, of that field's value alone. */
interface Answers {
    readonly of: ExprType<FunctionType<[EastType], LiteralValueType>>;
    readonly ofField: ColoringOfField | undefined;
}

/** One colouring, settled: its wire, and its answers. */
interface Settled extends Answers {
    readonly wire: ExprType<ColoringType>;
}

/** The field a colouring is by, and who says its values and its ends: the slice's handle, or its rows, read whole. */
interface FieldRead {
    /** The field; `undefined` for a function of the row. */
    readonly field: string | undefined;
    /** Whether the slice's handle says them: the page's scope holds the field, or a listed index starts with it. */
    readonly asked: boolean;
    /** Every row, and the field, where the rows are read whole; `undefined` otherwise. */
    readonly whole: { readonly field: string; readonly rows: () => ExprType<DictType<EastType, EastType>> } | undefined;
    /**
     * The refusal of a colouring whose values or ends nothing says: an index to list, where the page's slice could read
     * one, or the app's own word.
     */
    readonly missing: (what: string, give: string) => Error;
    /**
     * The field on the wire. Given whether what was worked out of it came to nothing, none where it did, as there is
     * nothing to show then: but where the slice's handle says it, which is asked. `own` is for a list nothing else may
     * answer for, a register's members.
     */
    readonly wire: (empty?: ExprType<BooleanType>, own?: boolean) => ExprType<OptionType<StringType>>;
}

/** How a colouring's field is read over its rows. */
function fieldRead(named: string, read: ColoringRead, rows: ColoringRows): FieldRead {
    const { part, whole } = rows;
    const field = "field" in read ? read.field : undefined;
    const handle = part === undefined ? undefined : Expr.type(part as unknown as Expr) as StructType;
    const scoped = handle === undefined ? [] : recordScopedFields(handle);
    const asked = field !== undefined && handle !== undefined && (scoped.includes(field) || recordFieldIndex(handle, field) !== undefined);
    const given = East.value(field === undefined ? none : some(field), OptionType(StringType)) as ExprType<OptionType<StringType>>;
    return {
        field, asked,
        whole: field === undefined || whole === undefined ? undefined : { field, rows: whole },
        missing: (what, give) => new Error(
            field === undefined || handle === undefined ? `${named} has no ${what} — give it ${give}`
                : scoped.length === 0 ? `${named} has no ${what} — list an index that starts with '${field}' in Data.bindPaged's indexes, or give it ${give}`
                    : `${named} has no ${what} — beside the scope (${scoped.map((held) => `'${held}'`).join(", ")}) it needs one index led by the scope's fields, ` +
                        `then '${field}' — ${recordIndexDeclaration([...scoped, field])}, or give it ${give}`),
        wire: (empty, own = false) => (asked && !own) || empty === undefined ? given
            : empty.ifElse((_$) => East.value(none, OptionType(StringType)), (_$) => given) as ExprType<OptionType<StringType>>,
    };
}

/** A category, settled over its rows. */
function settleCategory({ named, by, rows, wire }: Settling<"category">): Settled {
    const { type } = by;
    const on = fieldRead(named, by.read, rows);
    const colors = colorsGiven(named, type, by.colors);
    const register = registerOf(rows, on.field, type);
    const closed = closedValues(type), own = closed === undefined || by.values === undefined ? [] : closedGiven(named, type, by.values);
    const given: Given<Values> = closed === undefined ? valuesGiven(named, type, by.values) : own.length === 0 ? { from: "nothing" } : { from: "code", held: unworded(own) };
    // `undefined` for the register's own members, which are read where they are held.
    let values: Values | undefined;
    // Whether they may come to none as the page runs: a list from data, or what the rows hold; and whether they are the rows' first, and one past them.
    let open = false, first = false;
    if (given.from !== "nothing") {
        values = given.held;
        open = given.from === "data";
    } else if (register !== undefined) {
        values = undefined;
        open = true;
    } else if (closed !== undefined) {
        values = unworded(closed);
    } else if (on.asked) {
        values = unworded([]);
    } else if (on.whole !== undefined) {
        values = valuesHeld(on.whole.rows(), on.whole.field, by.optional);
        open = true;
        first = true;
    } else if (colors.from !== "nothing") {
        values = colors.held.names();
        open = colors.from === "data";
    } else {
        throw on.missing("values", "values");
    }
    const wireOf = (held: Values, tones: Colors | undefined) => wire(East.value(variant("category", {
        values: first ? held.slice(0n, COLORED) : held, more: first ? held.size().greater(COLORED) : false,
        colors: colors.from === "nothing" ? tones ?? East.value(new Map(), ColorsType) : colors.held.over(tones), unset: by.optional,
    }) as never, ByType), on.wire(open ? held.size().equal(0n) : undefined, values === undefined));
    return {
        // What they are is worked out once: the values, whether there are any and their colours are read from it.
        wire: (register === undefined ? Expr.block(($) => {
            const held = $.const(values!, ValuesType);
            return wireOf(held, undefined);
        }) : Expr.block(($) => {
            const read = $.const(registerRead(register.members, values === undefined ? none : some(values)), RegisterReadType);
            return wireOf(read.values, read.tones);
        })) as unknown as ExprType<ColoringType>,
        ...answersOf(named, by.read, type, by.optional, rows, (value) => literal("String", East.print(value))),
    };
}

/** A range, settled over its rows. */
function settleRange({ named, by, rows, wire }: Settling<"range">): Settled {
    checkScale(named, by);
    const { type } = by;
    const on = fieldRead(named, by.read, rows);
    const number = finiteOf(type);
    const both = by.min !== undefined && by.max !== undefined;
    if (!both && !on.asked && on.whole === undefined) throw on.missing("ends", "min and max");
    // What the rows hold, where they are read whole and an end is theirs to give.
    const rowsEnds = both || on.asked || on.whole === undefined ? undefined
        : endsHeld(on.whole.rows(), numberOf(rows.rowType, on.whole.field, by.optional, number));
    const end = (given: unknown, held: ExprType<OptionType<typeof EndsType>> | undefined, of: (ends: ExprType<typeof EndsType>) => ExprType<FloatType>) =>
        given !== undefined ? East.value(some(given as SubtypeExprOrValue<FloatType>), OptionType(FloatType))
            : held === undefined ? East.value(none, OptionType(FloatType))
                : held.match({ some: (_$, ends) => East.value(some(of(ends)), OptionType(FloatType)), none: (_$) => East.value(none, OptionType(FloatType)) });
    const format = by.format ?? (on.field === undefined ? undefined : rows.printed?.find(({ field }) => field === on.field)?.format);
    const wireOf = (held: ExprType<OptionType<typeof EndsType>> | undefined) => wire(East.value(variant("range", {
        min: end(by.min, held, (ends) => ends.min), max: end(by.max, held, (ends) => ends.max),
        middle: by.middle === undefined ? none : some(by.middle),
        colors: by.colors.map((given) => resolveTag(given as ColorInput, ColorSchemeType)),
        format: format === undefined ? none : some(format),
        unset: by.optional, whole: isTypeEqual(type, IntegerType),
    }) as never, ByType), on.wire(held?.hasTag("none")));
    return {
        // What the rows hold is worked out once: both ends and the field are read from it.
        wire: rowsEnds === undefined ? wireOf(undefined) : Expr.block(($) => {
            const held = $.const(rowsEnds);
            return wireOf(held);
        }) as unknown as ExprType<ColoringType>,
        ...answersOf(named, by.read, type, by.optional, rows, (value) => number(value).match({
            some: (_$, n) => literal("Float", n), none: (_$) => nothing(),
        }) as ExprType<LiteralValueType>),
    };
}

/** A list of conditions, settled over its rows: a category of their words, each with its colour, and the first that holds of a row. */
function settleConditions({ named, by, rows, wire }: Settling<"when">): Settled {
    if (by.conditions.length === 0) throw new Error(`${named} has no conditions`);
    const said = new Set<string>();
    for (const { label } of by.conditions) {
        if (!isValueOf(label, StringType)) continue;
        if (said.has(label as string)) throw new Error(`${named} has two conditions with the words '${label as string}' — give each its own`);
        said.add(label as string);
    }
    const words = by.conditions.map(({ label }) => East.value(label, StringType) as ExprType<StringType>);
    return {
        wire: wire(East.value(variant("category", {
            values: words.map((text) => ({ value: text, label: text })), more: false,
            // The last first: words from data may be one another's, and a key set again takes the later, so the first condition's colour stands.
            colors: new Map(by.conditions.map(({ color }, i) => [words[i]!, resolveTag(color, ColorSchemeType)] as const).reverse()),
            unset: false,
        }) as never, ByType), East.value(none, OptionType(StringType))),
        // Each asked only where none before it holds.
        of: overCopy(named, rows, () => East.function([rows.copy?.type ?? rows.rowType], LiteralValueType, (_$, row) =>
            by.conditions.reduceRight<() => ExprType<LiteralValueType>>((otherwise, condition, i) =>
                () => (East.value(condition.if(row as never), BooleanType) as ExprType<BooleanType>).ifElse((_$2) => literal("String", words[i]!), (_$2) => otherwise()) as
                    ExprType<LiteralValueType>,
            nothing)()) as unknown as ExprType<FunctionType<[EastType], LiteralValueType>>),
        ofField: undefined,
    };
}

/**
 * The colourings of one kind, settled over its rows (see the module docs).
 *
 * @param color - The kind's `color`: its colourings by name, in the app's order
 * @param rows - The rows they are over, and how the page reads them
 * @returns Their wire, each one's answer of a row, and of its field's value where it is by one; all empty for a kind listing none
 * @throws {Error} Naming the builder and the colouring: a name that is a whole number, and a value no `Color` helper
 *   made; a colouring over rows of another type; a category with no values and a range with no ends, where nothing the
 *   page reads says them, naming the index to list; ends, or a middle, written in the code that draw no scale; a list
 *   of conditions that is empty, or says one thing twice; and a field the copies a Plan draws from do not hold
 * @internal
 */
export function coloringsOf(color: ColoringList, rows: ColoringRows): ResolvedColorings {
    const settled = listed(rows.builder, color).map(([name, { rowType, label, column, by }]): Settled => {
        const named = `${rows.builder}: color '${name}'`;
        if (!isTypeEqual(rowType, rows.rowType)) {
            throw new Error(`${named} is over rows of ${typeText(rowType)}, and the kind's are of ${typeText(rows.rowType)} — give the helper the kind's row type`);
        }
        // Said apart from `field`, which goes where there is nothing to ask: an empty record's column is there still.
        const shown = column ?? (rows.columns === true && by.helper !== "when" && "field" in by.read ? by.read.field : undefined);
        const wire = (held: ExprType<typeof ByType>, field: ExprType<OptionType<StringType>>) => East.value({
            key: name, label: label ?? spellOut(name), field, column: shown === undefined ? none : some(shown), by: held,
        } as never, ColoringType) as ExprType<ColoringType>;
        switch (by.helper) {
            case "category": return settleCategory({ named, by, rows, wire });
            case "range": return settleRange({ named, by, rows, wire });
            case "when": return settleConditions({ named, by, rows, wire });
        }
    });
    return {
        colorings: East.value(settled.map(({ wire }) => wire), ArrayType(ColoringType)),
        of: settled.map(({ of }) => of),
        ofField: settled.map(({ ofField }) => ofField),
    };
}

/** A number as an item carries it, by its type: a whole number's as a Float; none for NaN and the infinite, which are Unset. */
function finiteOf(type: EastType): (value: ExprType<EastType>) => ExprType<OptionType<FloatType>> {
    if (isTypeEqual(type, IntegerType)) return (value) => East.value(some((value as unknown as ExprType<IntegerType>).toFloat()), OptionType(FloatType));
    return (value) => {
        const n = value as unknown as ExprType<FloatType>;
        // East orders NaN past every number, so NaN and both infinities are outside these two.
        return n.greater(-Infinity).and((_$) => n.less(Infinity)).ifElse(
            (_$) => East.value(some(n), OptionType(FloatType)), (_$) => East.value(none, OptionType(FloatType))) as ExprType<OptionType<FloatType>>;
    };
}

/** A number field of a row, as an item carries it ({@link finiteOf}); none where an Option holds none. */
function numberOf(rowType: EastType, field: string, optional: boolean, number: (value: ExprType<EastType>) => ExprType<OptionType<FloatType>>) {
    return East.function([rowType], OptionType(FloatType), (_$, row) => {
        if (!optional) return number(fieldOf(row, field));
        return (fieldOf(row, field) as unknown as ExprType<OptionType<EastType>>).match({
            some: (_$2, held) => number(held as ExprType<EastType>), none: (_$2) => East.value(none, OptionType(FloatType)),
        }) as ExprType<OptionType<FloatType>>;
    }) as unknown as ExprType<FunctionType<[EastType], OptionType<FloatType>>>;
}

/**
 * Holds a range's ends and its middle to a scale, where they are written in the code. From data they are taken as they
 * are: with equal ends every item takes the middle step, and round a middle outside them the steps reach the further end.
 *
 * @throws {Error} For a lowest that is not below its highest, either not finite, or a middle outside them
 */
function checkScale(named: string, by: Extract<ColoringBy, { readonly helper: "range" }>): void {
    const written = (given: unknown): number | undefined => isValueOf(given, FloatType) ? given as number : undefined;
    const [min, max, middle] = [written(by.min), written(by.max), written(by.middle)];
    const runs = `${named} runs from ${min ?? "its lowest"} to ${max ?? "its highest"}`;
    if ([min, max].some((n) => n !== undefined && !Number.isFinite(n)) || (min !== undefined && max !== undefined && min >= max)) {
        throw new Error(`${runs} — min is below max, both finite`);
    }
    if (middle !== undefined && (!Number.isFinite(middle) || (min !== undefined && middle < min) || (max !== undefined && middle > max))) {
        throw new Error(`${runs}, and its middle is ${middle} — middle is between min and max`);
    }
}

/**
 * Something built over each row's copy, where a Plan draws its events from them (#1725): what fails over the copy and
 * not over the row reads a field the copy lacks.
 *
 * @throws {Error} Naming the colouring and the fields the copy holds
 */
function overCopy<T>(named: string, rows: ColoringRows, build: () => T): T {
    const { copy } = rows;
    if (copy === undefined) return build();
    try {
        return build();
    } catch (err) {
        throw new Error(`${named} reads a field the copy does not hold — it is given each event's copy, what the series index "${copy.index}" holds of it ` +
            `(${Object.keys(copy.type.fields).join(", ")}), and reading it failed — read only the fields the copy holds: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
}

/**
 * A colouring's answers: what it reads of the row — or of its copy (#1725) — as an item carries it, and Null for an
 * Option holding none. One by a field answers for the field's value, and for a row by reading its own.
 *
 * @throws {Error} For a field the copy lacks, or holds as another type, and a function reading one
 */
function answersOf(named: string, read: ColoringRead, type: EastType, optional: boolean, rows: ColoringRows,
    answer: (value: ExprType<EastType>) => ExprType<LiteralValueType>): Answers {
    const over = rows.copy?.type ?? rows.rowType;
    const reads = optional ? OptionType(type) : type;
    const held = (value: unknown) => optional
        ? (value as ExprType<OptionType<EastType>>).match({ some: (_$, of) => answer(of as ExprType<EastType>), none: (_$) => nothing() }) as ExprType<LiteralValueType>
        : answer(value as ExprType<EastType>);
    if ("field" in read) {
        if (rows.copy !== undefined) checkCopyField(named, read.field, reads, rows.copy);
        return {
            of: East.function([over], LiteralValueType, (_$, row) => held(fieldOf(row, read.field))) as unknown as ExprType<FunctionType<[EastType], LiteralValueType>>,
            ofField: {
                field: read.field,
                of: East.function([reads], LiteralValueType, (_$, value) => held(value)) as unknown as ExprType<FunctionType<[EastType], LiteralValueType>>,
            },
        };
    }
    const of = overCopy(named, rows, () => {
        if (rows.copy !== undefined) {
            const gives = accessorGives(over, read.accessor);
            if (!isTypeEqual(gives, reads)) throw new Error(`it gives ${typeText(gives)} of the copy, and ${typeText(reads)} of the row`);
        }
        // What the app's function gives is held once: the answer reads it more than once.
        return East.function([over], LiteralValueType, ($, row) => {
            const given = $.const(read.accessor(row as ExprType<EastType>) as never, reads);
            return held(given);
        }) as unknown as ExprType<FunctionType<[EastType], LiteralValueType>>;
    });
    return { of, ofField: undefined };
}

/** Refuses a colouring by a field the copies a Plan draws from lack, or hold as another type, as a kind's `title` is. */
function checkCopyField(named: string, field: string, wanted: EastType, copy: Pick<ScheduleCopy, "index" | "type">): void {
    const held = (copy.type.fields as Record<string, EastType>)[field];
    const holds = `the copy the series index "${copy.index}" holds of each event (${Object.keys(copy.type.fields).join(", ")})`;
    if (held === undefined) {
        throw new Error(`${named} reads a field the copy does not hold — ${holds} has no "${field}": give it "${field}" in the index's \`value\`, as the row holds it`);
    }
    if (!isTypeEqual(held, wanted)) {
        throw new Error(`${named} reads "${field}", which the row holds as ${typeText(wanted)}, and ${holds} holds it as ${typeText(held)}`);
    }
}
