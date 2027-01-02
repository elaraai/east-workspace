/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The `Color` helpers (east-workspace#2172): every field type each takes, and
 * every one it refuses, naming the fields that fit; a function of the row by
 * what it gives; the options refused as a helper is called; and, as `tsc`
 * reads this file, every use that compiles and every mistake refused as it is
 * typed. What a builder settles of a colouring — its values, its ends, its
 * wire — is `color-resolve.spec.ts`', and what each builder carries of it
 * `color-builders.spec.ts`'.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, BlobType, BooleanType, DateTimeType, DictType, East, FloatType, IntegerType, NullType, OptionType, SetType, StringType, StructType, VariantType,
    isTypeEqual, type BlockBuilder, type EastType, type ExprType,
} from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import type { ColorSchemeType } from "@elaraai/east-ui/internal";
import { Allocation, Color, Data, Record, Schedule, type Coloring } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";
import { deriveManifest } from "@elaraai/e3-ui/internal";
import { isColoring, type ColoringBy } from "../../src/color/helpers.js";
import * as ex from "./color.examples.js";

describeEast("Color — the examples (east-workspace#2172)", (test) => {
    Assert.examples(test, { colorCategory: ex.colorCategory, colorRange: ex.colorRange, colorWhen: ex.colorWhen, colorReadOnly: ex.colorReadOnly });
}, { platformFns: TestImpl });

test("the examples page their jobs, and read none whole", () => {
    for (const { fn } of [ex.colorCategory, ex.colorRange, ex.colorWhen, ex.colorReadOnly]) {
        const { pages, paths, records } = deriveManifest(fn);
        assert.deepEqual([pages, paths, [...new Set(records)]], [[ex.colorJobs.path], [], [ex.colorJobs.name]]);
    }
});

/** What a colouring is by, as its helper made it. */
function byOf(coloring: unknown): ColoringBy {
    if (!isColoring(coloring)) assert.fail("expected a colouring a Color helper made");
    return coloring.by;
}

/** What a category's or a range's colouring is over: its type beneath an Option, and whether it is one. */
function typeOf(coloring: unknown): { type: EastType; optional: boolean } {
    const by = byOf(coloring);
    if (by.helper === "when") assert.fail("conditions are over no one type");
    return { type: by.type, optional: by.optional };
}

/** Two of a variant's cases, each holding nothing. */
const Stage = VariantType({ cutting: NullType, packing: NullType });

/** A field of every type a helper takes, and of every kind of type one refuses. */
const TAKEN = {
    text: StringType, flag: BooleanType, whole: IntegerType, number: FloatType, stage: Stage,
    optText: OptionType(StringType), optFlag: OptionType(BooleanType), optWhole: OptionType(IntegerType), optNumber: OptionType(FloatType), optStage: OptionType(Stage),
} as const;
const REFUSED = {
    day: DateTimeType, optDay: OptionType(DateTimeType), bytes: BlobType, nothing: NullType, optNothing: OptionType(NullType),
    list: ArrayType(StringType), set: SetType(StringType), dict: DictType(StringType, StringType), row: StructType({ text: StringType }),
    held: VariantType({ text: StringType, none_given: NullType }), twice: OptionType(OptionType(StringType)),
} as const;
const Every = StructType({ ...TAKEN, ...REFUSED });

/** A helper, called with a field or a function its types may refuse. */
const category = (by: unknown, options?: object): unknown => Color.category(Every, by as never, options as never);
const range = (by: unknown, options?: object): unknown => Color.range(Every, by as never, options as never);

const CATEGORY_FITS = ["text", "flag", "whole", "stage", "optText", "optFlag", "optWhole", "optStage"] as const;
const RANGE_FITS = ["whole", "number", "optWhole", "optNumber"] as const;
/** What a field holds beneath an Option, by the field. */
const INNER = { text: StringType, flag: BooleanType, whole: IntegerType, number: FloatType, stage: Stage, optText: StringType, optFlag: BooleanType,
    optWhole: IntegerType, optNumber: FloatType, optStage: Stage } as const;

describe("the fields a helper takes", () => {
    test("a category: text, yes or no, a whole number, and a variant whose cases hold nothing, each in an Option or not", () => {
        for (const field of CATEGORY_FITS) {
            const { type, optional } = typeOf(category(field));
            assert.ok(isTypeEqual(type, INNER[field]), field);
            assert.equal(optional, field.startsWith("opt"), field);
        }
    });

    test("a range: a Float and a whole number, each in an Option or not", () => {
        for (const field of RANGE_FITS) {
            const { type, optional } = typeOf(range(field));
            assert.ok(isTypeEqual(type, INNER[field]), field);
            assert.equal(optional, field.startsWith("opt"), field);
        }
    });

    test("any other field is refused, naming what it holds and the fields that fit", () => {
        const fields = Object.keys(Every.fields);
        for (const field of fields.filter((name) => !(CATEGORY_FITS as readonly string[]).includes(name))) {
            assert.throws(() => category(field), (err: Error) => err.message.startsWith(`Color.category: "${field}" holds `)
                && err.message.endsWith(`, and it colours by a field holding text, yes or no, a whole number, or a variant whose cases hold nothing, or an Option of one — ${CATEGORY_FITS.join(", ")}`), field);
        }
        for (const field of fields.filter((name) => !(RANGE_FITS as readonly string[]).includes(name))) {
            assert.throws(() => range(field), (err: Error) => err.message.startsWith(`Color.range: "${field}" holds `)
                && err.message.endsWith(`, and it colours by a field holding a number, or an Option of one — ${RANGE_FITS.join(", ")}`), field);
        }
    });

    test("a field the row does not have is refused, naming the fields that fit; and one over a row with none that fit says so", () => {
        assert.throws(() => category("txt"), { message: `Color.category: "txt" is a field the row does not have — it colours by ${CATEGORY_FITS.join(", ")}` });
        assert.throws(() => range("txt"), { message: `Color.range: "txt" is a field the row does not have — it colours by ${RANGE_FITS.join(", ")}` });
        const Dated = StructType({ day: DateTimeType });
        assert.throws(() => Color.category(Dated, "txt" as never), { message: "Color.category: \"txt\" is a field the row does not have — it colours by none of its fields" });
    });
});

describe("a function of the row", () => {
    type Row = { [K in keyof typeof Every.fields]: ExprType<EastType> };

    test("a category's gives text, yes or no or a whole number, in an Option or not", () => {
        for (const field of ["text", "flag", "whole", "optText", "optFlag", "optWhole"] as const) {
            const { type, optional } = typeOf(category((row: Row) => row[field]));
            assert.ok(isTypeEqual(type, INNER[field]), field);
            assert.equal(optional, field.startsWith("opt"), field);
        }
        for (const field of ["number", "stage", "day", "list", "optNumber", "twice"] as const) {
            assert.throws(() => category((row: Row) => row[field]),
                /^Error: Color\.category: a function of the row gives text, yes or no, or a whole number, or an Option of one — and this one gives /, field);
        }
    });

    test("a range's gives a number, in an Option or not", () => {
        for (const field of RANGE_FITS) {
            const { type, optional } = typeOf(range((row: Row) => row[field]));
            assert.ok(isTypeEqual(type, INNER[field]), field);
            assert.equal(optional, field.startsWith("opt"), field);
        }
        for (const field of ["text", "flag", "stage", "day", "optText"] as const) {
            assert.throws(() => range((row: Row) => row[field]), /^Error: Color\.range: a function of the row gives a number, or an Option of one — and this one gives /, field);
        }
    });
});

describe("a helper's options refused as it is called", () => {
    test("`column` names a field the row has", () => {
        const fields = Object.keys(Every.fields).join(", ");
        assert.throws(() => range("number", { column: "nmber" }), { message: `Color.range: \`column\` names "nmber", a field the row does not have (${fields})` });
        assert.throws(() => category("text", { column: "txt" }), { message: `Color.category: \`column\` names "txt", a field the row does not have (${fields})` });
        assert.throws(() => Color.when(Every, [], { column: "txt" as never }), { message: `Color.when: \`column\` names "txt", a field the row does not have (${fields})` });
        assert.doesNotThrow(() => range("number", { column: "day" }), "any column of the row, its field or another");
    });

    test("a range's `colors` is a list of one to three", () => {
        for (const colors of [["purple"], ["orange", "blue"], ["danger", "warning", "success"]]) assert.doesNotThrow(() => range("number", { colors }));
        for (const colors of [[], ["red", "orange", "yellow", "green"], { low: "purple" }, "purple"]) {
            assert.throws(() => range("number", { colors }), { message: "Color.range: `colors` is a list of one to three colours, low to high — left out, the heat ramp" });
        }
    });

    test("a condition's `if` gives a Boolean, each refused by its place in the list", () => {
        const holds = { label: "Long", color: "danger", if: (row: { number: ExprType<FloatType> }) => row.number.greater(7.0) };
        const gives = { label: "Hours", color: "danger", if: (row: { number: ExprType<FloatType> }) => row.number };
        assert.doesNotThrow(() => Color.when(Every, [holds] as never));
        assert.throws(() => Color.when(Every, [holds, gives] as never),
            { message: "Color.when: condition 2's `if` says whether it holds for a row, a Boolean — and this one gives .Float" });
    });

    test("the row's type comes first, and it is a struct", () => {
        assert.throws(() => Color.category("text" as never, "text" as never), { message: "Color.category: takes the row's type first, a StructType — Color.category(Job, …)" });
        assert.throws(() => Color.range(FloatType as never, "number" as never), { message: "Color.range: takes the row's type first, a StructType — Color.range(Job, …)" });
        assert.throws(() => Color.when(undefined as never, []), { message: "Color.when: takes the row's type first, a StructType — Color.when(Job, …)" });
    });

    test("a colouring is known by its helper: no plain object in its place is one", () => {
        assert.ok(isColoring(Color.range(Every, "number")));
        for (const other of [{ field: "number", min: 0, max: 8 }, "number", null, undefined, ["number"], East.value("number")]) assert.ok(!isColoring(other));
    });
});

// ============================================================================
// What compiles: never called — `tsc` checks what each line says.
// ============================================================================

/** A print job. */
const Job = StructType({
    customer: StringType, carrier: StringType, job: StringType, priority: IntegerType, sheets: FloatType, pallets: FloatType, quantity: FloatType,
    hours: FloatType, overtime: FloatType, urgent: BooleanType, start: DateTimeType, end: DateTimeType, due: DateTimeType,
    stock: VariantType({ coated: NullType, uncoated: NullType, board: NullType }), status: VariantType({ planned: NullType, late: NullType, failed: NullType }),
});
/** A press's service: rows of another type. */
const Service = StructType({ hours: FloatType });
const Key = StructType({ site: StringType, job: StringType });
const jobs = e3.record("color_spec_jobs", DictType(StringType, Job), { initial: new Map(), mutations: (mutation) => ({ patch: mutation.patch() }) });
const sited = e3.record("color_spec_sited", DictType(Key, Job), { initial: new Map(), mutations: (mutation) => ({ patch: mutation.patch() }) });

const daysToSpare = East.function([DateTimeType, DateTimeType], FloatType, (_$, end, due) => end.durationHours(due).divide(24.0));
const piecesAnHour = East.function([FloatType, FloatType], FloatType, (_$, quantity, hours) => quantity.divide(hours));

/** Every use the design shows: one colouring given to two kinds, and to a record keyed by more than text. */
export function colorUses($: BlockBuilder<NullType>, byCustomer: ExprType<DictType<StringType, ColorSchemeType>>): void {
    const bound = $.let(Record.bind(jobs));
    const keyed = $.let(Record.bind(sited));
    const stock = Color.category(Job, "stock", { label: "Stock", colors: { coated: "purple", uncoated: "orange", board: "teal" } });
    Schedule.events(bound, {
        name: "Print job", icon: "print", title: "job", start: "start", end: "end",
        color: {
            stock,
            customer: Color.category(Job, "customer", { label: "Customer" }),
            spare: Color.range(Job, (j) => daysToSpare(j.end, j.due), { label: "Days to spare", min: 0, max: 4, colors: ["danger", "warning", "success"] }),
        },
    });
    Schedule.events(keyed, { name: "Print job", icon: "print", title: "job", start: "start", end: "end", color: { stock } });
    Schedule.events(bound, {
        name: "Print job", icon: "print", title: "job", at: "start",
        color: {
            // On a variant the keys are its own cases.
            stock: Color.category(Job, "stock", { label: "Stock", colors: { coated: "purple", uncoated: "orange", board: "teal" } }),
            // Only the ones that mean something: the rest are handed out.
            status: Color.category(Job, "status", { label: "Status", colors: { late: "warning", failed: "danger" } }),
            // From data, so a person can maintain them: a Dict of value to colour.
            customer: Color.category(Job, "customer", { label: "Customer", colors: byCustomer }),
            // Not at all.
            carrier: Color.category(Job, "carrier", { label: "Carrier" }),
            // A whole number whose values stand for things.
            priority: Color.category(Job, "priority", { label: "Priority", colors: { 1: "danger", 2: "warning" }, values: [1n, 2n, 3n] }),
            // A range: the heat ramp, one colour, two around a middle, and three.
            sheets: Color.range(Job, "sheets", { label: "Sheets", min: 0, max: 150000 }),
            pallets: Color.range(Job, "pallets", { label: "Pallets", min: 0, max: 30, colors: ["purple"] }),
            overtime: Color.range(Job, "overtime", { label: "Overtime", min: -10, max: 10, middle: 0, colors: ["orange", "blue"] }),
            hours: Color.range(Job, "hours"),
        },
    });
    // What a Sheet's and a Record's will list: three colourings of one column.
    const ofHours: readonly Coloring<typeof Job>[] = [
        Color.range(Job, "hours", { label: "Hours", min: 0, max: 8 }),
        Color.range(Job, (j) => piecesAnHour(j.quantity, j.hours), { label: "Pieces an hour", column: "hours", min: 0, max: 400, middle: 200 }),
        Color.when(Job, [
            { label: "Over 7 hours", color: "danger", if: (j) => j.hours.greater(7.0) },
            { label: "Urgent, over 3 hours", color: "warning", if: (j) => j.urgent.and(() => j.hours.greater(3.0)) },
        ], { label: "Hours, limits", column: "hours" }),
    ];
    void ofHours;
    // A list's words, one form for the whole list, and yes and no by their names.
    Color.category(Job, "customer", { values: [{ value: "city-arts", label: "City Arts" }, { value: "festival", label: "Festival" }] });
    Color.category(Job, "stock", { values: ["board", "coated"] });
    Color.category(Job, "urgent", { colors: { true: "danger" }, values: [true, false] });
    // A function's values are of the type it gives.
    Color.category(Job, (j) => j.customer.upperCase(), { values: ["CITY ARTS"], colors: { "CITY ARTS": "teal" } });
    Color.category(Job, (j) => j.priority.add(1n), { values: [1n, 2n] });
    Color.category(Job, (j) => j.hours.greater(7.0), { label: "Long", colors: { true: "warning" } });
    // The requests a board books from, each colouring over their own rows.
    const requested = $.let(Data.bind(jobs));
    Allocation.requests(requested.read(), {
        label: (j) => j.job, quantity: (j) => j.sheets, color: { stock, hours: Color.range(Job, "hours") },
    });
}

/** Every mistake refused as it is typed, one a line. */
export function colorMistakes($: BlockBuilder<NullType>): void {
    const bound = $.let(Record.bind(jobs));
    const kind = { name: "Print job", icon: "print", title: "job", start: "start", end: "end" } as const;
    // @ts-expect-error — a field the row does not have
    Color.category(Job, "custmer");
    // @ts-expect-error — a colour for a case the variant does not have
    Color.category(Job, "stock", { colors: { coatd: "purple" } });
    // @ts-expect-error — a map of colours on a range
    Color.range(Job, "hours", { colors: { low: "purple" } });
    // @ts-expect-error — a column the row does not have
    Color.range(Job, (j) => j.hours, { column: "hourz" });
    // @ts-expect-error — a function reading a field the row does not have
    Color.range(Job, (j) => j.hourz);
    // @ts-expect-error — a condition that is no Boolean
    Color.when(Job, [{ label: "x", color: "danger", if: (j) => j.hours }]);
    // @ts-expect-error — a colour that is no colour scheme
    Color.category(Job, "stock", { colors: { coated: "#f00" } });
    // @ts-expect-error — a range by a variant
    Color.range(Job, "stock");
    // @ts-expect-error — `min` on a category
    Color.category(Job, "customer", { min: 0 });
    // @ts-expect-error — a category by a date
    Color.category(Job, "end");
    // @ts-expect-error — an end that is no number
    Color.range(Job, "hours", { max: "x" });
    // @ts-expect-error — a category by a function giving a Float
    Color.category(Job, (j) => j.hours);
    // @ts-expect-error — a category by a Float
    Color.category(Job, "hours");
    // @ts-expect-error — a whole number's colour under a name that is none
    Color.category(Job, "priority", { colors: { high: "danger" } });
    // @ts-expect-error — a list of values, and of a value with its words
    Color.category(Job, "customer", { values: ["a", { value: "b", label: "B" }] });
    // @ts-expect-error — a colouring over rows of another type
    Schedule.events(bound, { ...kind, color: { hours: Color.range(Service, "hours") } });
    // @ts-expect-error — a plain object in a helper's place
    Schedule.events(bound, { ...kind, color: { hours: { field: "hours", min: 0, max: 8 } } });
}
