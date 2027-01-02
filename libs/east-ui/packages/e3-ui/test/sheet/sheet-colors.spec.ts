/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Colour by on a Sheet and a Record (east-workspace#2172): what a row answers
 * to each of its colourings, stored and as it is drafted — by a field as soon
 * as the draft holds it, by a function or conditions once the row is whole, one
 * that throws costing its row that answer alone — and a grouped sheet's groups
 * and lines, each to its own; then where a colouring's values and ends come
 * from — a register's members, every row read whole, a grouped sheet's every
 * line, the slice's index — the formats its numbers print in, what the payloads
 * carry, and what is refused, as it is typed and as the page is built.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, DictType, East, FloatType, IntegerType, NullType, OptionType, SortedMap, StringType, StructType, VariantType, compareFor,
    encodeBeast2For, equalFor, none, printFor, some, variant, type BlockBuilder, type EastType, type ExprType, type ValueTypeOf,
} from "@elaraai/east";
import { Format, Slice, StatusValueType } from "@elaraai/east-ui";
import {
    Color, ColoringType, Data, Record, RecordPayloadType, Sheet, SheetPayloadType, SheetRowColorsType, createRecordPayload, createSheetPayload,
} from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import { recordHandle } from "../record-handles.js";
import { refusingPlatform } from "../refusing-platform.js";

const byText = compareFor(StringType);
const printText = printFor(StringType);

/** A payload, built and evaluated. */
const built = <T extends EastType>(type: T, build: ($: BlockBuilder<EastType>) => ExprType<T>): ValueTypeOf<T> =>
    East.compile(East.function([], type, ($) => build($ as never) as never), refusingPlatform)() as ValueTypeOf<T>;

type Payload = ValueTypeOf<typeof SheetPayloadType>;
type Root = Payload["sheet"];
type Answer = ValueTypeOf<typeof SheetRowColorsType>["row"][number];

// ============================================================================
// What a row answers
// ============================================================================

/** A job: what it is coloured by, a code that is no number in one of them, and a field no colouring reads. */
const Job = StructType({ id: StringType, customer: StringType, hours: OptionType(FloatType), code: StringType, note: StringType });
type Job = ValueTypeOf<typeof Job>;
const JOB: Job = { id: "J-1", customer: "City Arts", hours: some(2.0), code: "12", note: "" };
const JOBS: Job[] = [JOB, { ...JOB, id: "J-2", customer: "Festival", hours: some(8.0), code: "twelve" }, { ...JOB, id: "J-3", customer: "North Market", hours: none, code: "30" }];
const JobDraft = Sheet.Types.Draft(Job);

/** Four colourings, one of which throws for a job whose `code` is no number. */
const COLOR = {
    customer: Color.category(Job, "customer"),
    code: Color.range(Job, (job) => job.code.parse(FloatType), { min: 0, max: 40 }),
    hours: Color.range(Job, "hours"),
    limits: Color.when(Job, [{ label: "Over 7 hours", color: "danger", if: (job) => job.hours.match({ some: (_$, hours) => hours.greater(7.0), none: (_$) => false }) }]),
};
const COLUMNS = {
    customer: Sheet.column.text(Job, { header: "Customer" }), hours: Sheet.column.quantity(Job, { header: "Hours" }), code: Sheet.column.text(Job, { header: "Code" }),
};
/** A sheet of the jobs, read whole. */
const jobSheet = (props: object = {}): Root => built(SheetPayloadType, ($) =>
    createSheetPayload({ data: $.const(JOBS, ArrayType(Job)), id: "id", columns: COLUMNS, color: COLOR, ...props })).sheet;

const said = (text: string): Answer => some(variant("String", text));
const named = (text: string): Answer => said(printText(text));
const number = (n: number): Answer => some(variant("Float", n));
/** No value, no condition holding, or a function that threw. */
const NOTHING: Answer = some(variant("Null", null));
/** Not yet to be answered. */
const WAITS: Answer = none;
/** What each job answers, stored and drafted: the second all but the one that throws. */
const ANSWERS: readonly (readonly Answer[])[] = [
    [named("City Arts"), number(12), number(2), NOTHING],
    [named("Festival"), NOTHING, number(8), said("Over 7 hours")],
    [named("North Market"), number(30), NOTHING, NOTHING],
];

const printAnswers = printFor(SheetRowColorsType);
const sameAnswers = equalFor(SheetRowColorsType);
/** A row's answers, the same as expected. */
function answers(actual: ValueTypeOf<typeof SheetRowColorsType>, row: readonly Answer[], lines: readonly (readonly Answer[])[] = [], what = ""): void {
    const expected = { row: [...row], lines: lines.map((line) => [...line]) };
    assert.ok(sameAnswers(actual, expected), `${what}\n  is       ${printAnswers(actual)}\n  expected ${printAnswers(expected)}`);
}
/** What a sheet's rows are asked by. */
function colorsOf(root: Root): (from: { entry: Uint8Array } | { draft: Uint8Array }) => ValueTypeOf<typeof SheetRowColorsType> {
    if (root.colorsOf.type !== "some") assert.fail("expected the sheet's rows to answer its colourings");
    const ask = root.colorsOf.value;
    return (from) => ask("entry" in from ? variant("entry", from.entry) : variant("draft", from.draft));
}
const value = <T>(held: T) => variant("value", held);
const MISSING = variant("missing", null);
const entryOf = (job: Job) => ({ entry: encodeBeast2For(Job)(job) });
/** A job's draft, every field as it stands but those given. */
const draftOf = (job: Job, over: Partial<Record<keyof Job, unknown>> = {}) => ({ draft: encodeBeast2For(JobDraft)({
    id: value(job.id), customer: value(job.customer), hours: value(job.hours), code: value(job.code), note: value(job.note), ...over,
} as never) });

describe("what a row answers to each of its colourings", () => {
    test("the same stored and as a draft, one that throws costing its one row that answer alone", () => {
        const ask = colorsOf(jobSheet());
        JOBS.forEach((job, i) => {
            answers(ask(entryOf(job)), ANSWERS[i]!, [], `${job.id}, stored`);
            answers(ask(draftOf(job)), ANSWERS[i]!, [], `${job.id}, drafted`);
        });
    });

    test("one by a field counts as soon as the draft holds the field, while the rest of the row is still being typed", () => {
        const ask = colorsOf(jobSheet());
        const typed = ask(draftOf(JOB, { customer: value("Festival"), note: MISSING }));
        answers(typed, [named("Festival"), WAITS, number(2), WAITS], [], "a function and the conditions wait for the whole row");
        answers(ask(draftOf(JOB, { customer: MISSING, note: MISSING })), [NOTHING, WAITS, number(2), WAITS], [], "a field missing is no value");
        answers(ask(draftOf(JOB, { hours: variant("invalid", "two") })), [named("City Arts"), WAITS, NOTHING, WAITS], [], "text no column could read is no value");
    });

    test("an Option field left missing leaves the row whole, so a function of it answers", () => {
        answers(colorsOf(jobSheet())(draftOf(JOB, { hours: MISSING })), [named("City Arts"), number(12), NOTHING, NOTHING]);
    });

    test("a sheet that lists none has none, and no function a row is asked by", () => {
        const root = jobSheet({ color: undefined });
        assert.deepEqual([root.colorings, root.colorsOf.type], [[], "none"]);
    });

    test("its answers are no cells: a row read from its source, or at the day, holds none of them", () => {
        const plain = jobSheet({ color: undefined }), colored = jobSheet();
        const rows = equalFor(Sheet.Types.Rows);
        if (plain.rows.type !== "inline" || colored.rows.type !== "inline") assert.fail("expected the rows read whole");
        assert.ok(rows(plain.rows.value, colored.rows.value));
        assert.equal(colored.cellsAt.type, "none");
    });
});

// ============================================================================
// A grouped sheet
// ============================================================================

const Step = StructType({ id: StringType, name: StringType, hours: FloatType, code: StringType });
const Batch = StructType({ id: StringType, name: StringType, status: StringType, steps: ArrayType(Step) });
type Step = ValueTypeOf<typeof Step>;
type Batch = ValueTypeOf<typeof Batch>;
const step = (name: string, hours: number, code = "1"): Step => ({ id: name, name, hours, code });
const BATCHES: Batch[] = [
    { id: "B-1", name: "Panels", status: "Done", steps: [step("Cut", 2), step("Sand", 6, "one"), step("Seal", 4)] },
    { id: "B-2", name: "Frames", status: "Active", steps: [step("Cut", 9)] },
];
const STEP_COLUMNS = { name: Sheet.column.text(Step, { header: "Step" }), hours: Sheet.column.quantity(Step, { header: "Hours" }) };
const LINES = { hours: Color.range(Step, "hours"), code: Color.range(Step, (held) => held.code.parse(FloatType), { min: 0, max: 9 }) };
const GROUPS = {
    status: Color.category(Batch, "status"),
    load: Color.range(Batch, (batch) => batch.steps.sum((_$, held) => held.hours), { min: 0, max: 24 }),
    long: Color.when(Batch, [{ label: "Three steps", color: "info", if: (batch) => batch.steps.size().greaterEqual(3n) }]),
};
const batchGroup = (color: object | undefined = GROUPS) => Sheet.group(Batch, "steps", { title: "name", ...(color === undefined ? {} : { color }) } as never);
const batchSheet = (props: object = {}): Root => built(SheetPayloadType, ($) =>
    createSheetPayload({ data: $.const(BATCHES, ArrayType(Batch)), id: "id", group: batchGroup(), columns: STEP_COLUMNS, color: LINES, ...props })).sheet;

const BatchDraft = Sheet.Types.DraftGroup(Batch, "steps");
const stepDraft = (held: Step, over: Partial<Record<keyof Step, unknown>> = {}) =>
    ({ id: value(held.id), name: value(held.name), hours: value(held.hours), code: value(held.code), ...over });
const batchDraft = (batch: Batch, over: { status?: unknown; steps?: readonly unknown[] } = {}) => ({
    id: value(batch.id), name: value(batch.name), status: value(batch.status), steps: batch.steps.map((held) => stepDraft(held)), ...over,
});
const batchEntry = (batch: Batch) => ({ entry: encodeBeast2For(Batch)(batch) });
const drafted = (draft: object) => ({ draft: encodeBeast2For(BatchDraft)(draft as never) });
/** What the first batch answers, and each of its steps. */
const PANELS = [named("Done"), number(12), said("Three steps")];
const PANEL_STEPS = [[number(2), number(1)], [number(6), NOTHING], [number(4), number(1)]];

describe("a grouped sheet's groups answer their own colourings, and each line its own", () => {
    test("the same stored and as a draft", () => {
        const ask = colorsOf(batchSheet());
        answers(ask(batchEntry(BATCHES[0]!)), PANELS, PANEL_STEPS, "stored");
        answers(ask(drafted(batchDraft(BATCHES[0]!))), PANELS, PANEL_STEPS, "drafted");
    });

    test("the group's own field counts while one of its lines is still being typed; what reads the whole group waits", () => {
        const steps = [stepDraft(BATCHES[0]!.steps[0]!), stepDraft(BATCHES[0]!.steps[1]!, { name: MISSING }), stepDraft(BATCHES[0]!.steps[2]!)];
        answers(colorsOf(batchSheet())(drafted(batchDraft(BATCHES[0]!, { status: value("Active"), steps }))),
            [named("Active"), WAITS, WAITS], [PANEL_STEPS[0]!, [number(6), WAITS], PANEL_STEPS[2]!]);
    });

    test("a line answers by its place among the draft's lines: one added, one moved, one removed", () => {
        const ask = colorsOf(batchSheet());
        const [cut, sand, seal] = BATCHES[0]!.steps.map((held) => stepDraft(held));
        const empty = { id: value("new"), name: MISSING, hours: MISSING, code: MISSING };
        const lines = (steps: readonly unknown[]) => ask(drafted(batchDraft(BATCHES[0]!, { steps }))).lines;
        const same = equalFor(SheetRowColorsType.fields.lines);
        assert.ok(same(lines([cut, empty, sand, seal]), [PANEL_STEPS[0]!, [NOTHING, WAITS], PANEL_STEPS[1]!, PANEL_STEPS[2]!]), "added");
        assert.ok(same(lines([seal, cut, sand]), [PANEL_STEPS[2]!, PANEL_STEPS[0]!, PANEL_STEPS[1]!]), "moved");
        assert.ok(same(lines([cut, seal]), [PANEL_STEPS[0]!, PANEL_STEPS[2]!]), "removed");
    });

    test("where one kind of row lists none, it answers none", () => {
        answers(colorsOf(batchSheet({ group: batchGroup({}) }))(batchEntry(BATCHES[0]!)), [], PANEL_STEPS, "the lines alone");
        answers(colorsOf(batchSheet({ color: undefined }))(batchEntry(BATCHES[0]!)), PANELS, [], "the groups alone");
        const neither = batchSheet({ group: batchGroup({}), color: undefined });
        assert.equal(neither.colorsOf.type, "none");
    });

    test("a loose row is one of the lines' kind, and answers as they do", () => {
        const Entry = Sheet.Types.Entry(Batch, "steps");
        const EntryDraft = Sheet.Types.DraftEntry(Entry, "steps");
        const loose = step("Sweep", 3, "x");
        const root = built(SheetPayloadType, ($) => createSheetPayload({
            data: $.const([variant("group", BATCHES[0]!), variant("row", loose)], ArrayType(Entry)), id: "id", group: batchGroup(), columns: STEP_COLUMNS, color: LINES,
        })).sheet;
        const ask = colorsOf(root);
        const entry = encodeBeast2For(Entry), draft = encodeBeast2For(EntryDraft);
        answers(ask({ entry: entry(variant("group", BATCHES[0]!)) }), PANELS, PANEL_STEPS, "a group, stored");
        answers(ask({ draft: draft(variant("group", batchDraft(BATCHES[0]!)) as never) }), PANELS, PANEL_STEPS, "a group, drafted");
        answers(ask({ entry: entry(variant("row", loose)) }), [number(3), NOTHING], [], "a loose row, stored");
        answers(ask({ draft: draft(variant("row", stepDraft(loose)) as never) }), [number(3), NOTHING], [], "a loose row, drafted");
        // Its number is among the lines' ends, and no group's.
        const [hours] = root.colorings;
        assert.deepEqual(hours!.by.type === "range" ? [hours!.by.value.min, hours!.by.value.max] : [], [some(2), some(6)]);
    });
});

// ============================================================================
// Where values and ends come from
// ============================================================================

type Coloring = ValueTypeOf<typeof ColoringType>;
/** A category's values and their words, each with the colour given it. */
function valuesOf(coloring: Coloring): (readonly [value: string, label: string, color: string | undefined])[] {
    if (coloring.by.type !== "category") assert.fail("expected a category");
    const { values, colors } = coloring.by.value;
    return values.map((held) => [held.value, held.label, colors.get(held.value)?.type]);
}
const endsOf = (coloring: Coloring) => coloring.by.type === "range" ? [coloring.by.value.min, coloring.by.value.max] : assert.fail("expected a range");
const text = (given: string) => printText(given);

describe("where a colouring's values and its ends come from", () => {
    test("a flat sheet's rows read whole: what they hold, in order", () => {
        const [customer, , hours] = jobSheet().colorings;
        assert.deepEqual(valuesOf(customer!).map(([held]) => held), [text("City Arts"), text("Festival"), text("North Market")]);
        assert.deepEqual(endsOf(hours!), [some(2), some(8)]);
        assert.deepEqual([customer!.field, hours!.field], [some("customer"), some("hours")]);
    });

    test("each by a field is of that field's column, unless it names one — over no rows too, where there is nothing to ask", () => {
        const empty = jobSheet({ data: East.value([], ArrayType(Job)), color: { ...COLOR, rate: Color.category(Job, "customer", { column: "code" }) } }).colorings;
        assert.deepEqual(empty.map(({ key, field, column }) => [key, field, column]), [
            ["customer", none, some("customer")], ["code", none, none], ["hours", none, some("hours")], ["limits", none, none], ["rate", none, some("code")],
        ]);
        assert.deepEqual(jobSheet().colorings.map(({ column }) => column), [some("customer"), none, some("hours"), none]);
        const batches = batchSheet();
        if (batches.group.type !== "some") assert.fail("expected the group's declaration");
        assert.deepEqual(batches.group.value.colorings.map(({ column }) => column), [some("status"), none, none]);
    });

    test("a grouped sheet's lines: every group's, and the groups' own are the groups'", () => {
        const root = batchSheet();
        assert.deepEqual(endsOf(root.colorings[0]!), [some(2), some(9)]);
        if (root.group.type !== "some") assert.fail("expected the group's declaration");
        assert.deepEqual(root.group.value.colorings.map(({ key }) => key), ["status", "load", "long"]);
        assert.deepEqual(valuesOf(root.group.value.colorings[0]!).map(([held]) => held), [text("Active"), text("Done")]);
    });

    test("a column drawn from a register: its members, in their order, with their words and their tones", () => {
        const Stage = StructType({ key: StringType, name: StringType, tone: OptionType(StatusValueType) });
        const Line = StructType({ id: StringType, stage: OptionType(StringType), line: IntegerType, tags: StringType });
        const stages = [
            { key: "wait", name: "Waiting", tone: some(variant("warning", null)) }, { key: "cut", name: "Cutting", tone: none }, { key: "wait", name: "Again", tone: none },
        ];
        const Number = StructType({ name: StringType });
        const root = built(SheetPayloadType, ($) => {
            const register = Sheet.register.members($.const(stages as never, ArrayType(Stage)), { kind: "stage", key: (stage) => stage.key, label: (stage) => stage.name, tone: (stage) => stage.tone });
            const numbers = $.const(new SortedMap([[2n, { name: "Line two" }], [1n, { name: "Line one" }]], compareFor(IntegerType)), DictType(IntegerType, Number));
            return createSheetPayload({
                data: $.const([{ id: "L-1", stage: none, line: 1n, tags: "cut, wait" }], ArrayType(Line)), id: "id",
                registers: { stages: register, lines: Sheet.register.members(numbers, { kind: "line", key: (_line, number) => number, label: (line) => line.name }) },
                columns: {
                    stage: Sheet.column.reference(Line, "stages", { header: "Stage" }), line: Sheet.column.reference(Line, "lines", { header: "Line" }),
                    tags: Sheet.column.set(Line, "stages", { header: "Tags", kinds: [{ kind: "stage" }] } as never),
                },
                color: { stage: Color.category(Line, "stage", { colors: { cut: "pink" } }), line: Color.category(Line, "line"), tags: Color.category(Line, "tags") },
            } as never);
        }).sheet;
        const [stage, line, tags] = root.colorings;
        assert.deepEqual(valuesOf(stage!), [[text("wait"), "Waiting", "warning"], [text("cut"), "Cutting", "pink"]], "each member once, the app's colour over its tone");
        assert.deepEqual(valuesOf(line!), [["1", "Line one", undefined], ["2", "Line two", undefined]], "a register keyed by a number, each value as the field holds it");
        assert.deepEqual(valuesOf(tags!), [[text("cut, wait"), "", undefined]], "a set's field is text like any other");
    });

    test("a group's cell drawn from a register has its members too, and no index is asked", () => {
        const root = built(SheetPayloadType, ($) => {
            const States = ArrayType(StringType);
            const states = Sheet.register.members($.const(["Done", "Active", "Held"], States), { kind: "status", key: (name) => name, label: (name) => name.upperCase() });
            return createSheetPayload({
                data: $.const(BATCHES, ArrayType(Batch)), id: "id", columns: STEP_COLUMNS, registers: { states },
                group: Sheet.group(Batch, "steps", {
                    title: "name", cells: { name: Sheet.group.cell.reference(Batch, "states", "status") }, color: { status: Color.category(Batch, "status") },
                }),
            });
        }).sheet;
        if (root.group.type !== "some") assert.fail("expected the group's declaration");
        assert.deepEqual(valuesOf(root.group.value.colorings[0]!), [[text("Done"), "DONE", undefined], [text("Active"), "ACTIVE", undefined], [text("Held"), "HELD", undefined]]);
    });

    test("a Record's cycle over a variant's steps: the steps, each as the case it is", () => {
        const State = VariantType({ open: NullType, held: NullType });
        const Cert = StructType({ name: StringType, state: State });
        const certs = recordHandle(DictType(StringType, Cert), new SortedMap([["C-1", { name: "Forklift", state: variant("held", null) }]], byText), "spec_sheet_colors_certs");
        const payload = built(RecordPayloadType, ($) => createRecordPayload({
            record: $.let(certs()),
            columns: {
                name: Record.column.title(Cert, { header: "Name" }),
                state: Record.column.cycle(Cert, State, { header: "State", steps: [{ case: "open", label: "Open" }, { case: "held", label: "On hold", tone: "warning" }] }),
            },
            color: { state: Color.category(Cert, "state") }, initialColor: "state",
        }));
        assert.deepEqual(valuesOf(payload.sheet.colorings[0]!), [[".open", "Open", undefined], [".held", "On hold", "warning"]]);
        assert.ok(equalFor(OptionType(StringType))(payload.initialColor, some("state")));
        const ask = colorsOf(payload.sheet);
        answers(ask({ entry: encodeBeast2For(Cert)({ name: "Forklift", state: variant("held", null) }) }), [said(".held")]);
    });

    test("a quantity column's format is its colouring's, each column its own, unless the colouring gives one", () => {
        const Mix = StructType({ id: StringType, kg: FloatType, share: FloatType, plain: FloatType });
        const root = built(SheetPayloadType, ($) => createSheetPayload({
            data: $.const([{ id: "M", kg: 1.0, share: 0.5, plain: 2.0 }], ArrayType(Mix)), id: "id",
            columns: {
                kg: Sheet.column.quantity(Mix, { format: Format.Unit({ unit: "kilogram" }) }), share: Sheet.column.quantity(Mix, { format: Format.Percent({}) }),
                plain: Sheet.column.quantity(Mix, {}),
            },
            color: {
                kg: Color.range(Mix, "kg"), share: Color.range(Mix, "share"), plain: Color.range(Mix, "plain"),
                own: Color.range(Mix, "kg", { format: Format.Compact() }),
            },
        })).sheet;
        assert.deepEqual(root.colorings.map(({ by }) => by.type === "range" && by.value.format.type === "some" ? by.value.format.value.type : undefined), ["unit", "percent", undefined, "compact"]);
    });
});

// ============================================================================
// Read a page at a time
// ============================================================================

const pagedJobs = e3.record("spec_sheet_colors_jobs", DictType(StringType, Job), {
    initial: new Map([["J-1", JOB]]),
    indexes: (index) => ({ spec_sheet_colors_by_customer: index.on(["customer"]), spec_sheet_colors_by_hours: index.on(["hours"]) }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
const pagedBatches = e3.record("spec_sheet_colors_batches", DictType(StringType, Batch), {
    initial: new Map([["B-1", BATCHES[0]!]]),
    indexes: (index) => ({ spec_sheet_colors_by_status: index.on(["status"]) }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
const ROWS = { customer: COLUMNS.customer, hours: COLUMNS.hours };

describe("read a page at a time", () => {
    const jobsPaged = (color: object, indexes: readonly string[]) => built(SheetPayloadType, ($) => createSheetPayload({
        slice: { slice: Slice.bindRecords("spec.sheet.colors", { rows: { source: Data.bindPaged(pagedJobs, { indexes: indexes as never }) } }) },
        record: $.let(Record.bind(pagedJobs)), edits: { insertRows: false }, columns: ROWS, color,
    } as never)).sheet.colorings;
    const batchesPaged = (group: object, color: object, indexes: readonly string[] = ["spec_sheet_colors_by_status"]) => built(SheetPayloadType, ($) => createSheetPayload({
        slice: { slice: Slice.bindRecords("spec.sheet.colors.batches", { rows: { source: Data.bindPaged(pagedBatches, { indexes: indexes as never }) } }) },
        record: $.let(Record.bind(pagedBatches)), edits: { insertRows: false, insertGroups: false }, group: batchGroup(group), columns: STEP_COLUMNS, color,
    } as never)).sheet;

    test("a flat sheet's field an index starts with is left to the slice", () => {
        const [customer, hours] = jobsPaged({ customer: COLOR.customer, hours: COLOR.hours }, ["spec_sheet_colors_by_customer", "spec_sheet_colors_by_hours"]);
        assert.deepEqual([customer!.field, valuesOf(customer!)], [some("customer"), []]);
        assert.deepEqual([hours!.field, endsOf(hours!).map((end) => end.type)], [some("hours"), ["none", "none"]]);
    });

    test("with no such index it is refused, naming the one to list, or what to give", () => {
        assert.throws(() => jobsPaged({ hours: COLOR.hours }, ["spec_sheet_colors_by_customer"]),
            { message: "Sheet: color 'hours' has no ends — list an index that starts with 'hours' in Data.bindPaged's indexes, or give it min and max" });
        assert.throws(() => jobsPaged({ customer: COLOR.customer }, ["spec_sheet_colors_by_hours"]),
            { message: "Sheet: color 'customer' has no values — list an index that starts with 'customer' in Data.bindPaged's indexes, or give it values" });
    });

    test("a grouped sheet's groups are the record's own, and its index answers for them; its lines are in none, and are the app's to give", () => {
        const root = batchesPaged({ status: GROUPS.status }, { hours: Color.range(Step, "hours", { min: 0.5, max: 5.0 }) });
        if (root.group.type !== "some") assert.fail("expected the group's declaration");
        assert.deepEqual([root.group.value.colorings[0]!.field, valuesOf(root.group.value.colorings[0]!)], [some("status"), []]);
        assert.deepEqual(endsOf(root.colorings[0]!), [some(0.5), some(5)]);
        assert.throws(() => batchesPaged({}, { hours: LINES.hours }), { message: "Sheet: color 'hours' has no ends — give it min and max" });
        assert.throws(() => batchesPaged({}, { name: Color.category(Step, "name") }), { message: "Sheet: color 'name' has no values — give it values" });
    });
});

// ============================================================================
// Refused, and what it starts with
// ============================================================================

describe("the names of a sheet's colourings", () => {
    const names = (group: object | undefined, color: object | undefined, initialColor?: string) => built(SheetPayloadType, ($) => createSheetPayload({
        data: $.const(BATCHES, ArrayType(Batch)), id: "id", group: batchGroup(group), columns: STEP_COLUMNS, color, initialColor,
    })).initialColor;
    const startsWith = equalFor(OptionType(StringType));

    test("it starts with one of its groups' or its lines', and with none where it names none", () => {
        assert.ok(startsWith(names(GROUPS, LINES, "status"), some("status")));
        assert.ok(startsWith(names(GROUPS, LINES, "hours"), some("hours")));
        assert.ok(startsWith(names(GROUPS, LINES), none));
    });

    test("one it lists nowhere is refused, naming them, the groups' first", () => {
        assert.throws(() => names(GROUPS, LINES, "hour"), { message: "Sheet: initialColor 'hour' is none of its colourings (status, load, long, hours, code)" });
    });

    test("a name both list is made by the one helper over the one type, or is refused", () => {
        assert.doesNotThrow(() => names({ name: Color.category(Batch, "name") }, { name: Color.category(Step, "name") }, "name"));
        assert.throws(() => names({ by: Color.category(Batch, "name") }, { by: Color.range(Step, "hours") }),
            { message: "Sheet: color 'by' is a category of text on 'Sheet.group' and a range on 'Sheet' — give one another name" });
    });

    test("a colouring over another row type, and a value no helper made, are refused", () => {
        assert.throws(() => names({}, { status: GROUPS.status }), /^Error: Sheet: color 'status' is over rows of .*, and the kind's are of .* — give the helper the kind's row type$/);
        assert.throws(() => names({}, { hours: { label: "Hours" } }), { message: "Sheet: color 'hours' is made by no Color helper — give it Color.category, Color.range or Color.when" });
        assert.throws(() => names({}, { 1: LINES.hours }), { message: "Sheet: color '1' is named with a whole number — name it in words" });
        assert.throws(() => names({}, { limits: Color.when(Step, []) }), { message: "Sheet: color 'limits' has no conditions" });
    });

    test("a Record's refusals are in its own name", () => {
        const jobs = recordHandle(DictType(StringType, Job), new SortedMap([["J-1", JOB]], byText), "spec_sheet_colors_record");
        const record = (props: object) => built(RecordPayloadType, ($) => createRecordPayload({
            record: $.let(jobs()), columns: { customer: Record.column.title(Job, { header: "Customer" }) }, edits: { insertRows: false }, ...props,
        }));
        assert.throws(() => record({ color: COLOR, initialColor: "stage" }), { message: "Record: initialColor 'stage' is none of its colourings (customer, code, hours, limits)" });
        assert.throws(() => record({ color: { twice: Color.range(Job, (job) => job.code.parse(FloatType)) } }), { message: "Record: color 'twice' has no ends — give it min and max" });
        const held = record({ color: COLOR });
        assert.equal(held.initialColor.type, "none");
        JOBS.forEach((job, i) => answers(colorsOf(held.sheet)(entryOf(job)), ANSWERS[i]!, [], job.id));
    });

    test("as it is typed: a name that is none of them, a colouring over another row type, and a plain object", () => {
        const jobs = recordHandle(DictType(StringType, Job), new SortedMap([["J-1", JOB]], byText), "spec_sheet_colors_typed");
        const rows = East.value(JOBS, ArrayType(Job)), batches = East.value(BATCHES, ArrayType(Batch));
        /** Never run: what is checked is that each line marked does not type-check, and that the others do. */
        const typed = (): unknown[] => [
            Sheet({ data: rows, id: "id", columns: COLUMNS, color: COLOR, initialColor: "customer" }),
            // @ts-expect-error - `stage` is none of its colourings
            Sheet({ data: rows, id: "id", columns: COLUMNS, color: COLOR, initialColor: "stage" }),
            // @ts-expect-error - a sheet that lists none starts with none
            Sheet({ data: rows, id: "id", columns: COLUMNS, initialColor: "customer" }),
            // @ts-expect-error - a colouring over the batches' rows
            Sheet({ data: rows, id: "id", columns: COLUMNS, color: { status: Color.category(Batch, "status") } }),
            // @ts-expect-error - a plain object in a helper's place
            Sheet({ data: rows, id: "id", columns: COLUMNS, color: { hours: { label: "Hours" } } }),
            Sheet({ data: batches, id: "id", group: Sheet.group(Batch, "steps", { title: "name", color: GROUPS }), columns: STEP_COLUMNS, color: LINES, initialColor: "status" }),
            Sheet({ data: batches, id: "id", group: Sheet.group(Batch, "steps", { title: "name", color: GROUPS }), columns: STEP_COLUMNS, color: LINES, initialColor: "hours" }),
            // @ts-expect-error - none of its groups' colourings, nor its lines'
            Sheet({ data: batches, id: "id", group: Sheet.group(Batch, "steps", { title: "name", color: GROUPS }), columns: STEP_COLUMNS, color: LINES, initialColor: "customer" }),
            // @ts-expect-error - a colouring over the steps' rows, on the groups
            Sheet.group(Batch, "steps", { title: "name", color: { hours: LINES.hours } }),
            Record({ record: jobs(), columns: { customer: Record.column.title(Job, { header: "Customer" }) }, color: COLOR, initialColor: "limits" }),
            // @ts-expect-error - `stage` is none of its colourings
            Record({ record: jobs(), columns: { customer: Record.column.title(Job, { header: "Customer" }) }, color: COLOR, initialColor: "stage" }),
        ];
        assert.equal(typeof typed, "function");
    });
});
