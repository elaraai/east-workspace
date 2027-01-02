/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a kind's colourings come to over its rows (east-workspace#2172,
 * `coloringsOf`): each one's wire — a category's values and colours, a range's
 * ends, where each comes from — and each one's answer of a row; a colouring's
 * function that throws (`colorsEvalOf`); rows drawn from the copies a series
 * index holds; the names two kinds share and the one a builder starts with
 * (`initialColorOf`); and every refusal, in its own words. Rows read a page at
 * a time, whose values and ends are the slice's, are `color-builders.spec.ts`',
 * over a builder's own source.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, BooleanType, DictType, East, FloatType, IntegerType, NullType, OptionType, SortedMap, StringType, StructType, VariantType, compareFor, equalFor, none,
    printFor, some, variant, type EastType, type ExprType, type ValueTypeOf,
} from "@elaraai/east";
import { Format } from "@elaraai/east-ui";
import { LiteralValueType } from "@elaraai/east/internal";
import { ColorSchemeType, TickFormatType } from "@elaraai/east-ui/internal";
import { Color, ColoringType, ItemColorsType } from "@elaraai/e3-ui/internal";
import { ColoringMemberType, coloringsOf, initialColorOf, type ColoringList, type ColoringRows } from "../../src/color/resolve.js";
import { colorsEvalOf } from "../../src/utils/record-kind.js";

// ============================================================================
// The rows
// ============================================================================

const Stock = VariantType({ coated: NullType, uncoated: NullType, board: NullType });
const Job = StructType({
    customer: StringType, carrier: OptionType(StringType), priority: IntegerType, urgent: BooleanType, stock: Stock,
    hours: FloatType, sheets: IntegerType, overtime: OptionType(FloatType),
});
type Job = ValueTypeOf<typeof Job>;
const Jobs = DictType(StringType, Job);

const JOB: Job = {
    customer: "City Arts", carrier: some("Road"), priority: 2n, urgent: false, stock: variant("coated", null), hours: 4.0, sheets: 4000n, overtime: some(1.5),
};
const byText = compareFor(StringType);
const rowsOf = (rows: readonly Partial<Job>[]) => new SortedMap(rows.map((row, i) => [`J-${i + 1}`, { ...JOB, ...row }] as [string, Job]), byText);
const JOBS = rowsOf([
    { customer: "North Market", carrier: none, priority: 10n, hours: 8.0, sheets: 12000n, overtime: none },
    { customer: "City Arts", carrier: some("Road"), priority: 2n, hours: 1.0, sheets: 500n, overtime: some(-2.0) },
    { customer: "Festival", carrier: some("Rail"), priority: 2n, hours: 4.0, sheets: 4000n, overtime: some(3.5) },
    { customer: "City Arts", carrier: some("Road"), priority: 1n, hours: 2.0, sheets: 700n, overtime: some(0.0) },
]);

/** The rows a colouring is settled over: the Plan's jobs, read whole, unless told otherwise. */
const over = (rows: ReturnType<typeof rowsOf> = JOBS, others: Partial<ColoringRows> = {}): ColoringRows => ({
    builder: "Plan", rowType: Job, whole: () => East.value(rows, Jobs) as unknown as ExprType<DictType<EastType, EastType>>, ...others,
});
/** The same jobs read a page at a time, with no slice to ask. */
const PAGED = over(JOBS, { whole: undefined });

/** A kind's colourings on the wire. */
const wireOf = (color: ColoringList, rows: ColoringRows = over()) =>
    East.compile(East.function([], ArrayType(ColoringType), (_$) => coloringsOf(color, rows).colorings), [])();
/** One colouring on the wire, named `it`. */
const wire = (coloring: unknown, rows?: ColoringRows) => wireOf({ it: coloring }, rows)[0]!;

/** A row's answers to a kind's colourings. */
function answers(color: ColoringList, row: ValueTypeOf<EastType>, rows: ColoringRows = over()): ValueTypeOf<typeof ItemColorsType> {
    const type = rows.copy?.type ?? rows.rowType;
    const answer = colorsEvalOf(type, coloringsOf(color, rows).of);
    if (answer === undefined) return [];
    return East.compile(East.function([type], ItemColorsType, ($, given) => {
        const of = $.const(answer);
        return of(given as never);
    }), [])(row as never);
}
/** A job's answer to one colouring. */
const answer = (coloring: unknown, row: Partial<Job> = {}) => answers({ it: coloring }, { ...JOB, ...row })[0]!;

/** Two East values the same, each printed where they are not. */
function same<T extends EastType>(type: T, actual: ValueTypeOf<NoInfer<T>>, expected: ValueTypeOf<NoInfer<T>>, what = ""): void {
    const print = printFor(type);
    assert.ok(equalFor(type)(actual, expected), `${what}\n  is       ${print(actual)}\n  expected ${print(expected)}`);
}

const NONE = variant("Null", null);
const said = (text: string) => variant("String", text);
const number = (n: number) => variant("Float", n);

/** A category's wire, its values as `[value, its words]`, and whether the rows hold more. */
const categoryOf = (coloring: ValueTypeOf<typeof ColoringType>) => {
    if (coloring.by.type !== "category") assert.fail("expected a category");
    const { values, more, colors, unset } = coloring.by.value;
    return { values: values.map(({ value, label }) => [value, label]), more, colors: [...colors].map(([value, color]) => [value, color.type]), unset };
};
/** A range's wire, its ends and its middle as numbers. */
const rangeOf = (coloring: ValueTypeOf<typeof ColoringType>) => {
    if (coloring.by.type !== "range") assert.fail("expected a range");
    const { min, max, middle, colors, unset, whole } = coloring.by.value;
    const given = (end: ValueTypeOf<OptionType<FloatType>>) => end.type === "some" ? end.value : undefined;
    return { min: given(min), max: given(max), middle: given(middle), colors: colors.map((color) => color.type), unset, whole };
};
/** The field on the wire. */
const fieldOn = (coloring: ValueTypeOf<typeof ColoringType>) => coloring.field.type === "some" ? coloring.field.value : undefined;
/** Values with no words of their own. */
const unworded = (...values: string[]) => values.map((value) => [value, ""]);

// ============================================================================
// The wire
// ============================================================================

describe("a kind's colourings on the wire", () => {
    test("in the app's order, each under its name: its words as given, or its name spelled out; its column where it names one; a kind that lists none has none", () => {
        const colorings = wireOf({
            unit_hours: Color.range(Job, "hours"),
            customer: Color.category(Job, "customer", { label: "For" }),
            rate: Color.range(Job, (job) => job.hours.multiply(2.0), { min: 0, max: 8, column: "hours" }),
        });
        assert.deepEqual(colorings.map(({ key, label }) => [key, label]), [["unit_hours", "Unit hours"], ["customer", "For"], ["rate", "Rate"]]);
        assert.deepEqual(colorings.map(({ column }) => column.type === "some" ? column.value : undefined), [undefined, undefined, "hours"]);
        assert.deepEqual(colorings.map(fieldOn), ["hours", "customer", undefined], "a function of the row is by no field");
        assert.deepEqual(wireOf(undefined), []);
        assert.deepEqual(wireOf({}), []);
        assert.deepEqual(answers(undefined, JOB), []);
    });
});

describe("a category's values", () => {
    test("text and whole numbers of rows read whole: the values the rows hold, once each, in their own order, with no words", () => {
        const customer = wire(Color.category(Job, "customer"));
        assert.deepEqual(categoryOf(customer), { values: unworded(printed("City Arts"), printed("Festival"), printed("North Market")), more: false, colors: [], unset: false });
        assert.equal(fieldOn(customer), "customer");
        assert.deepEqual(categoryOf(wire(Color.category(Job, "priority"))).values, unworded("1", "2", "10"), "a number's order, never its text's");
    });

    test("past six, the first six alone, as an index gives them: one the app colours is among them still, and its `values` are every one it names", () => {
        const many = over(rowsOf([8n, 3n, 7n, 1n, 5n, 2n, 6n, 4n, 3n].map((priority) => ({ priority, customer: `Customer ${priority}`, carrier: priority === 1n ? none : some(`Carrier ${priority}`) }))));
        assert.deepEqual(categoryOf(wire(Color.category(Job, "priority"), many)).values, unworded("1", "2", "3", "4", "5", "6"));
        assert.deepEqual(categoryOf(wire(Color.category(Job, "customer"), many)).values, unworded(...[1, 2, 3, 4, 5, 6].map((n) => printed(`Customer ${n}`))));
        assert.deepEqual(categoryOf(wire(Color.category(Job, "carrier"), many)).values, unworded(...[2, 3, 4, 5, 6, 7].map((n) => printed(`Carrier ${n}`))), "unset is none of them");
        assert.deepEqual(categoryOf(wire(Color.category(Job, "priority", { colors: { 2: "red", 8: "danger" } }), many)),
            { values: unworded("1", "2", "3", "4", "5", "6"), more: true, colors: [["2", "red"], ["8", "danger"]], unset: false });
        const named = [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n];
        assert.deepEqual(categoryOf(wire(Color.category(Job, "priority", { values: named }), many)),
            { values: unworded(...named.map((n) => printFor(IntegerType)(n))), more: false, colors: [], unset: false }, "named, they are all there are");
    });

    test("says whether the rows hold more than it sends: from the seventh value on, an unset one never counted, and only of what rows read whole hold", () => {
        const carriers = (held: number, ...others: Partial<Job>[]) => over(rowsOf([...Array.from({ length: held }, (_, i) => ({ carrier: some(`Carrier ${i}`), priority: BigInt(i) })), ...others]));
        const sends = (coloring: unknown, rows: ColoringRows) => { const { values, more } = categoryOf(wire(coloring, rows)); return [values.length, more]; };
        for (const field of ["carrier", "priority"] as const) {
            assert.deepEqual([0, 1, 6, 7, 9].map((held) => sends(Color.category(Job, field), carriers(held))), [[0, false], [1, false], [6, false], [6, true], [6, true]], field);
        }
        assert.deepEqual(sends(Color.category(Job, "carrier"), carriers(6, { carrier: none }, { carrier: some("Carrier 0") })), [6, false], "no seventh value: one unset, one again");
        const seven = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`Carrier ${i}`, "teal"] as const));
        assert.deepEqual(sends(Color.category(Job, "carrier", { colors: seven }), PAGED), [7, false], "the values its colours name");
    });

    test("an Option's: what its `some`s hold, and it may be unset", () => {
        assert.deepEqual(categoryOf(wire(Color.category(Job, "carrier"))), { values: unworded(printed("Rail"), printed("Road")), more: false, colors: [], unset: true });
    });

    test("a variant's are its cases as East orders them, by name, and yes and no are yes first, whatever the rows hold", () => {
        assert.deepEqual(categoryOf(wire(Color.category(Job, "stock"))).values, unworded(".board", ".coated", ".uncoated"));
        assert.deepEqual(categoryOf(wire(Color.category(Job, "urgent"))).values, unworded("true", "false"));
        for (const field of ["stock", "urgent"] as const) {
            assert.deepEqual(categoryOf(wire(Color.category(Job, field), PAGED)), categoryOf(wire(Color.category(Job, field))), "asking nothing of the rows");
        }
    });

    test("`values` stand over the rows', in the order given: bare, or each with its words, written in the code or from data", () => {
        const bare = printedAll("Festival", "City Arts");
        assert.deepEqual(categoryOf(wire(Color.category(Job, "customer", { values: ["Festival", "City Arts"] }))).values, unworded(...bare));
        assert.deepEqual(categoryOf(wire(Color.category(Job, "customer", { values: [{ value: "Festival", label: "The Festival" }] }))).values, [[printed("Festival"), "The Festival"]]);
        assert.deepEqual(categoryOf(wire(Color.category(Job, "customer", { values: East.value(["Festival", "City Arts"], ArrayType(StringType)) }))).values, unworded(...bare));
        assert.deepEqual(categoryOf(wire(Color.category(Job, "priority", { values: [3n, 1n] }))).values, unworded("3", "1"));
        assert.deepEqual(categoryOf(wire(Color.category(Job, "stock", { values: ["board", "coated"] }))).values, unworded(".board", ".coated"));
        assert.deepEqual(categoryOf(wire(Color.category(Job, "urgent", { values: [false] }))).values, unworded("false"));
        assert.deepEqual(categoryOf(wire(Color.category(Job, "customer", { values: [] }))).values, categoryOf(wire(Color.category(Job, "customer"))).values,
            "a list written empty is none given");
    });

    test("with no rows to say them, those its `colors` name; and a function's, so or by its `values`", () => {
        const colors = { Festival: "teal", "City Arts": "purple" } as const;
        assert.deepEqual(categoryOf(wire(Color.category(Job, "customer", { colors }), PAGED)).values, unworded(...printedAll("Festival", "City Arts")));
        assert.deepEqual(categoryOf(wire(Color.category(Job, (job) => job.customer, { colors }))).values, unworded(...printedAll("Festival", "City Arts")));
        assert.deepEqual(categoryOf(wire(Color.category(Job, (job) => job.customer, { values: ["Festival"] }))).values, unworded(printed("Festival")));
        assert.deepEqual(categoryOf(wire(Color.category(Job, (job) => job.hours.greater(7.0)))).values, unworded("true", "false"), "yes and no are themselves");
    });

    test("where there is nothing to show and no index to ask, the field is left off: rows holding none, and a list from data that is empty", () => {
        const empty = over(rowsOf([]));
        assert.equal(fieldOn(wire(Color.category(Job, "customer"), empty)), undefined);
        assert.equal(fieldOn(wire(Color.category(Job, "carrier"), over(rowsOf([{ carrier: none }])))), undefined);
        assert.equal(fieldOn(wire(Color.category(Job, "customer", { values: East.value([], ArrayType(StringType)) }))), undefined);
        assert.equal(fieldOn(wire(Color.category(Job, "stock"), empty)), "stock", "a variant has its cases");
    });
});

describe("a category's colours", () => {
    test("by value: a variant's by case, yes and no by name, a whole number's and text's by the value itself", () => {
        assert.deepEqual(categoryOf(wire(Color.category(Job, "stock", { colors: { board: "teal" } }))).colors, [[".board", "teal"]]);
        assert.deepEqual(categoryOf(wire(Color.category(Job, "urgent", { colors: { true: "danger" } }))).colors, [["true", "danger"]]);
        assert.deepEqual(categoryOf(wire(Color.category(Job, "priority", { colors: { 1: "danger", 2: "warning" } }))).colors, [["1", "danger"], ["2", "warning"]]);
        assert.deepEqual(categoryOf(wire(Color.category(Job, "customer", { colors: { Festival: "pink" } }))).colors, [[printed("Festival"), "pink"]]);
    });

    test("from data, a Dict of value to colour: text, whole numbers, and a variant's cases by name, a name that is no case colouring nothing", () => {
        const Colors = DictType(StringType, ColorSchemeType);
        const customers = East.value(new Map([["Festival", variant("pink", null)]]), Colors);
        assert.deepEqual(categoryOf(wire(Color.category(Job, "customer", { colors: customers }))), {
            values: unworded(...printedAll("City Arts", "Festival", "North Market")), more: false, colors: [[printed("Festival"), "pink"]], unset: false,
        });
        assert.deepEqual(categoryOf(wire(Color.category(Job, "customer", { colors: customers }), PAGED)).values, unworded(printed("Festival")));
        const priorities = East.value(new Map([[2n, variant("warning", null)]]), DictType(IntegerType, ColorSchemeType));
        assert.deepEqual(categoryOf(wire(Color.category(Job, "priority", { colors: priorities }))).colors, [["2", "warning"]]);
        const stocks = East.value(new Map<string, ValueTypeOf<typeof ColorSchemeType>>([["board", variant("teal", null)], ["linen", variant("pink", null)]]), Colors);
        assert.deepEqual(categoryOf(wire(Color.category(Job, "stock", { colors: stocks }))).colors, [[".board", "teal"]]);
    });

    test("the kind's status: its cases' words and tones, the app's own colours over them", () => {
        const status = over(JOBS, { status: { field: "stock", cases: [
            { case: "coated", label: East.value("Coated stock"), tone: East.value(variant("success", null), ColorSchemeType) },
            { case: "uncoated", label: East.value("Uncoated stock"), tone: East.value(variant("warning", null), ColorSchemeType) },
            { case: "board", label: East.value("Board"), tone: East.value(variant("neutral", null), ColorSchemeType) },
        ] } });
        const shown = categoryOf(wire(Color.category(Job, "stock", { colors: { board: "teal" } }), status));
        assert.deepEqual(shown.values, [[".board", "Board"], [".coated", "Coated stock"], [".uncoated", "Uncoated stock"]]);
        assert.deepEqual(new Map(shown.colors as [string, string][]), new Map([[".coated", "success"], [".uncoated", "warning"], [".board", "teal"]]));
        assert.deepEqual(categoryOf(wire(Color.category(Job, "urgent"), status)).colors, [], "another field takes none of them");
        // The app's own list leaves the other cases out, tones and all: they are Others.
        assert.deepEqual(categoryOf(wire(Color.category(Job, "stock", { values: ["uncoated"] }), status)), {
            values: [[".uncoated", "Uncoated stock"]], more: false, colors: [[".uncoated", "warning"]], unset: false,
        });
    });
});

describe("a category by a field drawn from a register", () => {
    type Member = ValueTypeOf<typeof ColoringMemberType>;
    const member = (value: string, label: string, tone?: "success" | "danger"): Member => ({ value, label, tone: tone === undefined ? none : some(variant(tone, null)) });
    const from = (field: string, members: readonly Member[], others: Partial<ColoringRows> = {}) =>
        over(JOBS, { registers: [{ field: "priority", members: East.value([], ArrayType(ColoringMemberType)) }, { field, members: East.value([...members], ArrayType(ColoringMemberType)) }].reverse(), ...others });
    const CARRIERS = [member(printed("Sea"), "By sea"), member(printed("Road"), "By road", "success"), member(printed("Rail"), "")];

    test("has its members, in their order, with their words, and none the rows hold: read whole and a page at a time", () => {
        for (const others of [{}, { whole: undefined }]) {
            const carrier = wire(Color.category(Job, "carrier"), from("carrier", CARRIERS, others));
            assert.deepEqual(categoryOf(carrier), {
                values: [[printed("Sea"), "By sea"], [printed("Road"), "By road"], [printed("Rail"), ""]], more: false, colors: [[printed("Road"), "success"]], unset: true,
            });
            assert.equal(fieldOn(carrier), "carrier");
        }
    });

    test("of any type a category takes: whole numbers, and a variant, whose cases no member is are Others", () => {
        assert.deepEqual(categoryOf(wire(Color.category(Job, "sheets"), from("sheets", [member("4000", "A run", "danger")]))).values, [["4000", "A run"]]);
        assert.deepEqual(categoryOf(wire(Color.category(Job, "stock"), from("stock", [member(".uncoated", "Uncoated", "danger"), member(".board", "Board")]))), {
            values: [[".uncoated", "Uncoated"], [".board", "Board"]], more: false, colors: [[".uncoated", "danger"]], unset: false,
        });
    });

    test("the app's own colours stand over its tones, written in the code and from data", () => {
        const colors = (given: unknown) => new Map(categoryOf(wire(Color.category(Job, "carrier", { colors: given } as never), from("carrier", CARRIERS))).colors as [string, string][]);
        assert.deepEqual(colors({ Road: "pink", Rail: "teal" }), new Map([[printed("Rail"), "teal"], [printed("Road"), "pink"]]));
        const data = East.value(new Map([["Rail", variant("teal", null)]]), DictType(StringType, ColorSchemeType));
        assert.deepEqual(colors(data), new Map([[printed("Rail"), "teal"], [printed("Road"), "success"]]));
    });

    test("the app's own values stand in its place: one with no words takes its member's, and a member left out is Others", () => {
        const shown = categoryOf(wire(Color.category(Job, "carrier", { values: ["Air", "Road"] }), from("carrier", CARRIERS)));
        assert.deepEqual(shown, { values: [[printed("Air"), ""], [printed("Road"), "By road"]], more: false, colors: [[printed("Road"), "success"]], unset: true });
        const worded = categoryOf(wire(Color.category(Job, "carrier", { values: [{ value: "Road", label: "Lorry" }, { value: "Sea", label: "" }] }), from("carrier", CARRIERS)));
        assert.deepEqual(worded.values, [[printed("Road"), "Lorry"], [printed("Sea"), "By sea"]]);
        assert.deepEqual(worded.colors, [[printed("Road"), "success"]]);
    });

    test("one with no members has no values, and is by no field: nothing is asked for it, and its rows say nothing", () => {
        for (const others of [{}, { whole: undefined }]) {
            const carrier = wire(Color.category(Job, "carrier"), from("carrier", [], others));
            assert.deepEqual([categoryOf(carrier).values, fieldOn(carrier)], [[], undefined]);
        }
    });

    test("a field of no register has the rows' own", () => {
        assert.deepEqual(categoryOf(wire(Color.category(Job, "customer"), from("carrier", CARRIERS))).values, unworded(...printedAll("City Arts", "Festival", "North Market")));
    });
});

describe("a range's ends", () => {
    test("of rows read whole: the lowest and the highest they hold, a whole number's as one", () => {
        const hours = wire(Color.range(Job, "hours"));
        assert.deepEqual(rangeOf(hours), { min: 1, max: 8, middle: undefined, colors: [], unset: false, whole: false });
        assert.equal(fieldOn(hours), "hours");
        assert.deepEqual(rangeOf(wire(Color.range(Job, "sheets"))), { min: 500, max: 12000, middle: undefined, colors: [], unset: false, whole: true });
        assert.deepEqual(rangeOf(wire(Color.range(Job, "overtime"))), { min: -2, max: 3.5, middle: undefined, colors: [], unset: true, whole: false });
    });

    test("pass over what is no number of a scale: unset, NaN and the infinite; and where that leaves none, the ends and the field are left off", () => {
        const odd = over(rowsOf([{ hours: NaN }, { hours: 3.0 }, { hours: Infinity }, { hours: -Infinity }, { hours: 5.0 }]));
        assert.deepEqual([rangeOf(wire(Color.range(Job, "hours"), odd)).min, rangeOf(wire(Color.range(Job, "hours"), odd)).max], [3, 5]);
        for (const rows of [rowsOf([]), rowsOf([{ hours: NaN }, { hours: Infinity }])]) {
            const hours = wire(Color.range(Job, "hours"), over(rows));
            assert.deepEqual([rangeOf(hours).min, rangeOf(hours).max, fieldOn(hours)], [undefined, undefined, undefined]);
        }
        const unset = wire(Color.range(Job, "overtime"), over(rowsOf([{ overtime: none }])));
        assert.deepEqual([rangeOf(unset).min, fieldOn(unset)], [undefined, undefined]);
    });

    test("those the app names stand over the rows', one or both; a function's are its own", () => {
        assert.deepEqual([rangeOf(wire(Color.range(Job, "hours", { min: 0 }))).min, rangeOf(wire(Color.range(Job, "hours", { min: 0 }))).max], [0, 8]);
        assert.deepEqual([rangeOf(wire(Color.range(Job, "hours", { max: 24 }))).min, rangeOf(wire(Color.range(Job, "hours", { max: 24 }))).max], [1, 24]);
        const both = wire(Color.range(Job, "hours", { min: 0, max: 24 }), PAGED);
        assert.deepEqual([rangeOf(both).min, rangeOf(both).max, fieldOn(both)], [0, 24, "hours"]);
        const spare = wire(Color.range(Job, (job) => job.hours.negate(), { min: -8, max: 0, middle: -4, colors: ["orange", "blue"] }), PAGED);
        assert.deepEqual(rangeOf(spare), { min: -8, max: 0, middle: -4, colors: ["orange", "blue"], unset: false, whole: false });
    });

    test("how its numbers print: its own `format`, else the builder's own of that field", () => {
        const FormatType = OptionType(TickFormatType);
        const own = East.compile(East.function([], TickFormatType, (_$) => Format.Number({ maximumFractionDigits: 1n })), [])();
        const of = (coloring: unknown, rows?: ColoringRows) => {
            const { by } = wire(coloring, rows);
            return by.type === "range" ? by.value.format : assert.fail("expected a range");
        };
        const printed = over(JOBS, { printed: [{ field: "sheets", format: Format.Number({ maximumFractionDigits: 0n }) }, { field: "hours", format: East.value(own, TickFormatType) }] });
        same(FormatType, of(Color.range(Job, "hours"), printed), some(own), "the field the builder prints");
        same(FormatType, of(Color.range(Job, "overtime"), printed), none, "another field");
        same(FormatType, of(Color.range(Job, "hours")), none);
    });
});

describe("a list of conditions on the wire", () => {
    test("is a category of their words, each its own colour, never unset and by no field", () => {
        const limits = wire(LIMITS());
        assert.deepEqual(categoryOf(limits), {
            values: [["Over 7 hours", "Over 7 hours"], ["Urgent", "Urgent"]], more: false, colors: [["Over 7 hours", "danger"], ["Urgent", "warning"]], unset: false,
        });
        assert.equal(fieldOn(limits), undefined);
    });
});

// ============================================================================
// A row's answers
// ============================================================================

describe("a row's answer to a colouring", () => {
    test("a category's is its value's text, as its wire names it; unset, Null", () => {
        same(ItemColorsType, answers({
            customer: Color.category(Job, "customer"), priority: Color.category(Job, "priority"), stock: Color.category(Job, "stock"), urgent: Color.category(Job, "urgent"),
            carrier: Color.category(Job, "carrier"), shouted: Color.category(Job, (job) => job.customer.upperCase(), { values: ["CITY ARTS"] }),
        }, JOB), [said(printed("City Arts")), said("2"), said(".coated"), said("false"), said(printed("Road")), said(printed("CITY ARTS"))]);
        same(ItemColorsType, [answer(Color.category(Job, "carrier"), { carrier: none })], [NONE]);
    });

    test("a range's is its number, a whole number's as a Float; unset, NaN and the infinite, Null", () => {
        same(ItemColorsType, [answer(Color.range(Job, "hours")), answer(Color.range(Job, "sheets")), answer(Color.range(Job, "overtime"))], [number(4), number(4000), number(1.5)]);
        for (const hours of [NaN, Infinity, -Infinity]) same(ItemColorsType, [answer(Color.range(Job, "hours"), { hours })], [NONE], String(hours));
        same(ItemColorsType, [answer(Color.range(Job, "overtime"), { overtime: none }), answer(Color.range(Job, "overtime"), { overtime: some(NaN) })], [NONE, NONE]);
        same(ItemColorsType, [answer(Color.range(Job, (job) => job.hours.divide(0.0), { min: 0, max: 1 }))], [NONE]);
    });

    test("a list of conditions' is the words of the first that holds; none holding, Null", () => {
        same(ItemColorsType, [answer(LIMITS(), { hours: 8.0, urgent: true }), answer(LIMITS(), { urgent: true }), answer(LIMITS())], [said("Over 7 hours"), said("Urgent"), NONE]);
    });

    test("a function that throws costs the row that one answer, and leaves the rest of its own and every other row's", () => {
        const color = {
            customer: Color.category(Job, "customer"),
            number: Color.range(Job, (job) => job.customer.parse(FloatType), { min: 0, max: 10 }),
            limits: Color.when(Job, [{ label: "Late", color: "danger", if: (job) => job.customer.parse(FloatType).greater(5.0) }]),
            hours: Color.range(Job, "hours"),
        };
        same(ItemColorsType, answers(color, { ...JOB, customer: "7" }), [said(printed("7")), number(7), said("Late"), number(4)]);
        same(ItemColorsType, answers(color, JOB), [said(printed("City Arts")), NONE, NONE, number(4)]);
    });
});

describe("a colouring by a field, asked by that field's value alone", () => {
    /** What a colouring by a field answers of a value of it, and the field's name. */
    const ofValue = (coloring: unknown, value: unknown, rows: ColoringRows = over()) => {
        const [by] = coloringsOf({ it: coloring }, rows).ofField;
        if (by === undefined) assert.fail("expected a colouring by a field");
        const type = Job.fields[by.field as keyof typeof Job.fields] as EastType;
        const answered = East.compile(East.function([type], LiteralValueType, ($, given) => {
            const of = $.const(by.of);
            return of(given as never);
        }), [])(value as never);
        return [by.field, answered] as const;
    };

    test("each type of field a helper takes answers of its value as of the row that holds it, unset among them", () => {
        const category = (field: "customer" | "priority" | "urgent" | "stock" | "carrier") => Color.category(Job, field);
        const range = (field: "hours" | "sheets" | "overtime") => Color.range(Job, field);
        const cases: readonly (readonly [coloring: unknown, field: keyof Job, value: unknown, expected: ValueTypeOf<typeof LiteralValueType>])[] = [
            [category("customer"), "customer", "Festival", said(printed("Festival"))], [category("priority"), "priority", 3n, said("3")],
            [category("urgent"), "urgent", true, said("true")], [category("stock"), "stock", variant("board", null), said(".board")],
            [category("carrier"), "carrier", some("Rail"), said(printed("Rail"))], [category("carrier"), "carrier", none, NONE],
            [range("hours"), "hours", 2.5, number(2.5)], [range("hours"), "hours", NaN, NONE], [range("sheets"), "sheets", 700n, number(700)],
            [range("overtime"), "overtime", some(-2.0), number(-2)], [range("overtime"), "overtime", none, NONE],
        ];
        for (const [coloring, field, value, expected] of cases) {
            const [by, answered] = ofValue(coloring, value);
            assert.equal(by, field);
            same(LiteralValueType, answered, expected, field);
            same(LiteralValueType, answer(coloring, { [field]: value } as Partial<Job>), expected, `${field}, of its row`);
        }
    });

    test("one by a function and a list of conditions have none: they read the whole row; each stands in the kind's order", () => {
        const { of, ofField } = coloringsOf({
            limits: LIMITS(), customer: Color.category(Job, "customer"), twice: Color.range(Job, (job) => job.hours.multiply(2.0), { min: 0, max: 8 }), hours: Color.range(Job, "hours"),
        }, over());
        assert.equal(of.length, 4);
        assert.deepEqual(ofField.map((by) => by?.field), [undefined, "customer", undefined, "hours"]);
        assert.deepEqual(coloringsOf(undefined, over()).ofField, []);
    });
});

describe("rows drawn from the copies a series index holds (#1725)", () => {
    const Tile = StructType({ customer: StringType, stock: Stock, hours: FloatType, label: StringType });
    const copies = over(JOBS, { copy: { index: "jobs_by_week", type: Tile } });
    const LIKE = "the series index \"jobs_by_week\" holds of";

    test("a copy gives what its row would", () => {
        const color = {
            customer: Color.category(Job, "customer"), stock: Color.category(Job, "stock"), hours: Color.range(Job, "hours"),
            half: Color.range(Job, (job) => job.hours.divide(2.0), { min: 0, max: 4 }),
            long: Color.when(Job, [{ label: "Long", color: "danger", if: (job) => job.hours.greater(3.0) }]),
        };
        same(ItemColorsType, answers(color, { customer: JOB.customer, stock: JOB.stock, hours: JOB.hours, label: "City Arts, 4 h" }, copies), answers(color, JOB));
        same(ArrayType(ColoringType), wireOf(color, copies), wireOf(color), "and the wire is the rows'");
    });

    test("a field the copy leaves out, or holds as another type, is refused, naming what it holds", () => {
        assert.throws(() => coloringsOf({ rush: Color.category(Job, "urgent") }, copies), {
            message: `Plan: color 'rush' reads a field the copy does not hold — the copy ${LIKE} each event (customer, stock, hours, label) has no "urgent": ` +
                "give it \"urgent\" in the index's `value`, as the row holds it",
        });
        const other = over(JOBS, { copy: { index: "jobs_by_week", type: StructType({ hours: StringType }) } });
        assert.throws(() => coloringsOf({ hours: Color.range(Job, "hours") }, other),
            { message: `Plan: color 'hours' reads "hours", which the row holds as .Float, and the copy ${LIKE} each event (hours) holds it as .String` });
    });

    test("a function, and a condition, reading a field the copy leaves out is refused in the same words", () => {
        const refused = /^Error: Plan: color 'rush' reads a field the copy does not hold — it is given each event's copy, what the series index "jobs_by_week" holds of it \(customer, stock, hours, label\), and reading it failed — read only the fields the copy holds: /;
        assert.throws(() => coloringsOf({ rush: Color.category(Job, (job) => job.urgent) }, copies), refused);
        assert.throws(() => coloringsOf({ rush: Color.when(Job, [{ label: "Urgent", color: "danger", if: (job) => job.urgent }]) }, copies), refused);
    });
});

// ============================================================================
// The refusals
// ============================================================================

describe("what the page is refused for, each naming what to change", () => {
    /** What settling one colouring, named `it`, throws. */
    const refused = (coloring: unknown, message: string, rows: ColoringRows = over()) =>
        assert.throws(() => coloringsOf({ it: coloring }, rows), { message });

    test("a category with no values, and a range with no ends, where nothing read says them: asked for the app's own alone, with no slice to ask", () => {
        refused(Color.category(Job, "customer"), "Plan: color 'it' has no values — give it values", PAGED);
        refused(Color.category(Job, "priority"), "Plan: color 'it' has no values — give it values", PAGED);
        refused(Color.category(Job, (job) => job.customer), "Plan: color 'it' has no values — give it values");
        refused(Color.range(Job, "hours"), "Plan: color 'it' has no ends — give it min and max", PAGED);
        refused(Color.range(Job, "hours", { min: 0 }), "Plan: color 'it' has no ends — give it min and max", PAGED);
        refused(Color.range(Job, (job) => job.hours), "Plan: color 'it' has no ends — give it min and max");
        refused(Color.range(Job, (job) => job.hours, { max: 8 }), "Plan: color 'it' has no ends — give it min and max");
    });

    test("ends that draw no scale, and a middle outside them, where they are written in the code; from data they are taken", () => {
        refused(Color.range(Job, "hours", { min: 4, max: 0 }), "Plan: color 'it' runs from 4 to 0 — min is below max, both finite");
        refused(Color.range(Job, "hours", { min: 4, max: 4 }), "Plan: color 'it' runs from 4 to 4 — min is below max, both finite");
        refused(Color.range(Job, "hours", { min: 0, max: Infinity }), "Plan: color 'it' runs from 0 to Infinity — min is below max, both finite");
        refused(Color.range(Job, "hours", { min: NaN }), "Plan: color 'it' runs from NaN to its highest — min is below max, both finite");
        refused(Color.range(Job, "hours", { min: 0, max: 8, middle: 9 }), "Plan: color 'it' runs from 0 to 8, and its middle is 9 — middle is between min and max");
        refused(Color.range(Job, "hours", { min: 0, middle: -1 }), "Plan: color 'it' runs from 0 to its highest, and its middle is -1 — middle is between min and max");
        assert.deepEqual([rangeOf(wire(Color.range(Job, "hours", { min: East.value(4.0), max: East.value(0.0) }))).min], [4]);
    });

    test("two conditions whose words are one another's only in the data: the first's colour stands, as the first that holds does", () => {
        const long = (label: unknown, color: string, over: number) => ({ label, color, if: (job: ExprType<typeof Job>) => job.hours.greater(over) });
        for (const words of [[East.value("Long"), East.value("Long")], ["Long", East.value("Long")], [East.value("Long"), "Long"]]) {
            const limits = Color.when(Job, [long(words[0], "danger", 4.0), long(words[1], "warning", 2.0)] as never);
            assert.deepEqual(categoryOf(wire(limits)).colors, [["Long", "danger"]]);
            same(LiteralValueType, answer(limits, { hours: 3.0 }), said("Long"), "the second holds, in the same words");
        }
    });

    test("a list of conditions that is empty, or says one thing twice", () => {
        refused(Color.when(Job, []), "Plan: color 'it' has no conditions");
        const urgent = { label: "Urgent", color: "danger", if: (job: ExprType<typeof Job>) => job.urgent } as const;
        refused(Color.when(Job, [urgent, { ...urgent, color: "warning" }]), "Plan: color 'it' has two conditions with the words 'Urgent' — give each its own");
    });

    test("a name that is a whole number, a value no Color helper made, and a colouring over rows of another type", () => {
        assert.throws(() => coloringsOf({ 1: Color.range(Job, "hours") }, over()), { message: "Plan: color '1' is named with a whole number — name it in words" });
        refused({ field: "hours", min: 0, max: 8 }, "Plan: color 'it' is made by no Color helper — give it Color.category, Color.range or Color.when");
        const Service = StructType({ hours: FloatType });
        assert.throws(() => coloringsOf({ hours: Color.range(Service, "hours") }, over()), (err: Error) =>
            err.message.startsWith("Plan: color 'hours' is over rows of .Struct [(name=\"hours\", type=.Float)], and the kind's are of .Struct ")
                && err.message.endsWith(" — give the helper the kind's row type"));
    });

    test("values and colours of another type than the one it colours by, past what `tsc` holds them to", () => {
        refused(Color.category(Job, "stock", { values: ["linen"] } as never), "Plan: color 'it' lists a value it does not colour by — it colours by the cases board, coated, uncoated");
        refused(Color.category(Job, "stock", { colors: { linen: "pink" } } as never), "Plan: color 'it' gives 'linen' a colour, and colours by the cases board, coated, uncoated");
        refused(Color.category(Job, "priority", { colors: { high: "danger" } } as never), "Plan: color 'it' gives 'high' a colour, and colours by whole numbers");
        refused(Color.category(Job, "customer", { values: [1n] } as never),
            "Plan: color 'it' colours by text, and its `values` are of another type — values, or each value and its words, { value, label }");
        const byNumber = East.value(new Map([[1n, variant("danger", null)]]), DictType(IntegerType, ColorSchemeType));
        refused(Color.category(Job, "customer", { colors: byNumber } as never),
            "Plan: color 'it' colours by .String, and its `colors` from data are a Dict of .String to a colour scheme");
    });
});

describe("the colourings of a builder's kinds together", () => {
    const starts = (slots: Record<string, ColoringList>, initialColor?: string) => East.compile(East.function([], OptionType(StringType), (_$) =>
        initialColorOf("Plan", Object.entries(slots).map(([slot, color]) => ({ slot, color })), initialColor)), [])();
    const Service = StructType({ hours: FloatType, sheets: IntegerType, customer: OptionType(StringType), stock: VariantType({ coated: NullType, board: NullType }) });

    test("the one it starts with is any kind's; none given, none", () => {
        const slots = { job: { customer: Color.category(Job, "customer") }, service: { hours: Color.range(Service, "hours") } };
        assert.equal(starts(slots).type, "none");
        same(OptionType(StringType), starts(slots, "hours"), some("hours"));
        assert.throws(() => starts(slots, "stge"), { message: "Plan: initialColor 'stge' is none of its colourings (customer, hours)" });
        assert.throws(() => starts({ job: undefined }, "hours"), { message: "Plan: initialColor 'hours' is none of its colourings (none)" });
    });

    test("a name two kinds share is one: the one helper over the one type, beneath an Option, whatever rows each is over", () => {
        assert.doesNotThrow(() => starts({ job: { by: Color.category(Job, "customer") }, service: { by: Color.category(Service, "customer") } }, "by"));
        assert.doesNotThrow(() => starts({ job: { by: Color.range(Job, "hours") }, service: { by: Color.range(Service, "hours") } }));
        assert.doesNotThrow(() => starts({ job: { by: LIMITS() }, service: { by: Color.when(Service, [{ label: "Long", color: "danger", if: (row) => row.hours.greater(1.0) }]) } }));
    });

    test("else it is refused, each said as it is", () => {
        const both = (job: unknown, service: unknown, words: readonly [string, string]) => assert.throws(() => starts({ job: { status: job }, service: { status: service } }),
            { message: `Plan: color 'status' is ${words[0]} on 'job' and ${words[1]} on 'service' — give one another name` });
        both(Color.category(Job, "customer"), Color.range(Service, "hours"), ["a category of text", "a range"]);
        both(LIMITS(), Color.category(Service, "customer"), ["a list of conditions", "a category of text"]);
        both(Color.category(Job, "urgent"), Color.category(Service, "sheets"), ["a category of yes or no", "a category of whole numbers"]);
        both(Color.category(Job, "stock"), Color.category(Service, "stock"), ["a category of the cases board, coated, uncoated", "a category of the cases board, coated"]);
        both(Color.range(Job, "hours"), Color.range(Service, "sheets"), ["a range of numbers", "a range of whole numbers"]);
    });
});

/** A text as the wire carries it: its `.east` text. */
function printed(text: string): string {
    return printFor(StringType)(text);
}
/** Each of some texts as the wire carries it. */
function printedAll(...texts: string[]): string[] {
    return texts.map(printed);
}
/** A job's limits, as conditions. */
function LIMITS() {
    return Color.when(Job, [
        { label: "Over 7 hours", color: "danger", if: (job) => job.hours.greater(7.0) },
        { label: "Urgent", color: "warning", if: (job) => job.urgent },
    ]);
}
