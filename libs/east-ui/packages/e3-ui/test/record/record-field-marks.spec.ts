/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Over a struct's fields, a mark that says which field it marks
 * (east-workspace#1844): the jobs (`recordFieldMarks`) evaluate, read the jobs
 * from e3 and commit to them; the example's mark over a job's hours and each
 * field's name; a row's cells read with each column marked by its own answer,
 * over its entry and over its draft; the same with the row handed after the
 * day — read with the row its `read` was handed, or once the draft is whole
 * where its `read` takes none; a mark of `(field, day)` drawn on every column
 * of the family all the same; what a column from data says of which form its
 * mark takes; and the refusals: a second input that is neither the struct
 * field's name nor the day, and an input after the day that is not the row.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, DateTimeType, DictType, East, IntegerType, OptionType, StringType, StructType,
    decodeBeast2For, encodeBeast2For, equalFor, none, printFor, some, variant, type ValueTypeOf,
} from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { Data, Record, RecordPayloadType, Sheet, SheetReadFromType, createSheetBuild, createSheetRootWith, deriveManifest } from "@elaraai/e3-ui/internal";
import { refusingPlatform } from "../refusing-platform.js";
import * as ex from "./record-field-marks.examples.js";

describeEast("Record — over a struct's fields, a mark that says which field it marks (east-workspace#1844)", test => {
    Assert.examples(test, { recordFieldMarks: ex.recordFieldMarks });
}, { platformFns: TestImpl });

type Root = ValueTypeOf<typeof Sheet.Types.Root>;
type CellValue = ValueTypeOf<typeof Sheet.Types.Cell>;
const Cells = DictType(StringType, Sheet.Types.Cell);
const Mark = OptionType(Record.Types.Mark);
const NULL: CellValue = variant("Null", null);

/** Days as the Record's clock gives them: the calendar date, at UTC midnight. */
const MONDAY = new Date("2026-12-07T00:00:00Z");
const TUESDAY = new Date("2026-12-08T00:00:00Z");

/** A root's cells at a day. */
function cellsAtOf(root: Root): (from: ValueTypeOf<typeof SheetReadFromType>, day: Date) => ValueTypeOf<typeof Cells> {
    if (root.cellsAt.type !== "some") assert.fail("the root reads no cells at a day");
    return root.cellsAt.value;
}

/** A mark's two cells beside its own: its words, and whether it locks. */
const marked = (key: string, words: string, locks: boolean): [string, CellValue][] =>
    [[`$lock:${key}`, variant("Boolean", locks)], [`$mark:${key}`, variant("String", words)]];

// ── The example: its page, and its mark over a job's hours ──

type JobValue = ValueTypeOf<typeof ex.Job>;
/** The brochure: still to run. */
const BROCHURE: JobValue = { title: "Brochure", hours: { planned: 6.0, actual: none } };
/** The catalogue: ran over its plan. */
const CATALOGUE: JobValue = { title: "Catalogue", hours: { planned: 8.0, actual: some(9.5) } };
/** The posters: ran under theirs. */
const POSTERS: JobValue = { title: "Posters", hours: { planned: 4.0, actual: some(3.5) } };

describe("the example", () => {
    test("reads its jobs from e3, and declares the one record its Saves commit to", () => {
        const manifest = deriveManifest(ex.recordFieldMarks.fn);
        assert.deepEqual(manifest.paths.map(pathToString), [pathToString(ex.recordFieldMarksJobs.path)]);
        assert.deepEqual([...new Set(manifest.records)], [ex.recordFieldMarksJobs.name]);
    });

    test("its mark answers for the field it is handed the name of: the planned hours lock once the job has run, the hours it took say where they ran over, and neither says the other's", () => {
        const hoursMark = East.compile(ex.hoursMark, []);
        for (const [job, field, mark] of [
            [BROCHURE, "planned", none], [BROCHURE, "actual", none],
            [CATALOGUE, "planned", some(variant("lock", "Recorded"))], [CATALOGUE, "actual", some(variant("note", "Over plan"))],
            [POSTERS, "planned", some(variant("lock", "Recorded"))], [POSTERS, "actual", none],
        ] as const) {
            const given = hoursMark(job.hours, field, MONDAY);
            assert.ok(equalFor(Mark)(given, mark), `${job.title}, ${field}: ${printFor(Mark)(given)}`);
        }
    });
});

// ── The example's columns on the bridge: each column of the family marked by its own answer ──

/** The jobs' root as the example's Record builds it, over a window: built without reading the record. */
const JOBS: Root = East.compile(East.function([], RecordPayloadType, () => Record.Payload({
    record: Record.bind(ex.recordFieldMarksJobs), window: Data.bindPaged(ex.recordFieldMarksJobs), day: MONDAY,
    columns: {
        title: Record.column.title(ex.Job, { header: "Job" }),
        hours: Record.column.quantity(ex.Job, { each: { planned: "Planned", actual: "Actual" }, unit: "hrs", mark: ex.hoursMark }),
    },
})), refusingPlatform)().sheet;

const JobDraft = Record.Types.Draft(ex.Job);
type JobDraftValue = ValueTypeOf<typeof JobDraft>;
const entryOf = (job: JobValue) => variant("entry", encodeBeast2For(ex.Job)(job));
const draftOf = (draft: JobDraftValue) => variant("draft", encodeBeast2For(JobDraft)(draft));
/** A job's draft as the session lifts it: every field its value. */
const lifted = (job: JobValue): JobDraftValue => ({ title: variant("value", job.title), hours: variant("value", job.hours) });

describe("a struct's fields marked each by its own answer", () => {
    const cellsAt = cellsAtOf(JOBS);

    test("over its entry: the mark is asked for each column with its struct field's name, and each answer lands on that column alone", () => {
        const brochure = cellsAt(entryOf(BROCHURE), MONDAY);
        assert.ok(equalFor(Cells)(brochure, new Map<string, CellValue>([
            ["hours:actual", NULL], ["hours:planned", variant("Float", 6.0)],
        ])), printFor(Cells)(brochure));
        // Ran over its plan: the planned hours locked, the hours it took noted — a note locks nothing.
        const catalogue = cellsAt(entryOf(CATALOGUE), MONDAY);
        assert.ok(equalFor(Cells)(catalogue, new Map<string, CellValue>([
            ...marked("hours:actual", "Over plan", false), ...marked("hours:planned", "Recorded", true),
            ["hours:actual", variant("Float", 9.5)], ["hours:planned", variant("Float", 8.0)],
        ])), printFor(Cells)(catalogue));
        // Ran under its plan: the planned hours locked, and nothing said of the hours it took.
        const posters = cellsAt(entryOf(POSTERS), MONDAY);
        assert.ok(equalFor(Cells)(posters, new Map<string, CellValue>([
            ...marked("hours:planned", "Recorded", true),
            ["hours:actual", variant("Float", 3.5)], ["hours:planned", variant("Float", 4.0)],
        ])), printFor(Cells)(posters));
    });

    test("over its draft, each column's mark follows the field as drafted — and, taking no row, is read whether or not the draft is whole", () => {
        // The brochure's hours typed in, over its plan: its planned hours lock and its hours note at once.
        const ran = cellsAt(draftOf({ ...lifted(BROCHURE), hours: variant("value", { planned: 6.0, actual: some(7.0) }) }), MONDAY);
        assert.ok(equalFor(Cells)(ran, new Map<string, CellValue>([
            ...marked("hours:actual", "Over plan", false), ...marked("hours:planned", "Recorded", true),
            ["hours:actual", variant("Float", 7.0)], ["hours:planned", variant("Float", 6.0)],
        ])), printFor(Cells)(ran));
        // The catalogue's hours cleared: nothing marked.
        const cleared = cellsAt(draftOf({ ...lifted(CATALOGUE), hours: variant("value", { planned: 8.0, actual: none }) }), MONDAY);
        assert.ok(equalFor(Cells)(cleared, new Map<string, CellValue>([
            ["hours:actual", NULL], ["hours:planned", variant("Float", 8.0)],
        ])), printFor(Cells)(cleared));
        // Its title unread: the hours' mark takes no row, and marks all the same.
        const unread = cellsAt(draftOf({ ...lifted(POSTERS), title: variant("invalid", "") }), MONDAY);
        assert.ok(equalFor(Cells)(unread, new Map<string, CellValue>([
            ...marked("hours:planned", "Recorded", true),
            ["hours:actual", variant("Float", 3.5)], ["hours:planned", variant("Float", 4.0)],
        ])), printFor(Cells)(unread));
        // Its hours not yet set: no cell of the family, and no mark.
        const unset = cellsAt(draftOf({ ...lifted(POSTERS), hours: variant("missing", null) }), MONDAY);
        assert.ok(equalFor(Cells)(unset, new Map()), printFor(Cells)(unset));
    });

    test("an edit of one column is written through the struct, the mark standing by: the hours a job took typed in, and cleared", () => {
        const encodeRow = encodeBeast2For(Sheet.Types.Row);
        const decode = (id: string, cells: ValueTypeOf<typeof Cells>, base: JobDraftValue): JobDraftValue => decodeBeast2For(JobDraft)(
            JOBS.editing.decode(encodeRow({ id, owned: false, locked: none, cells, lines: [], band: none, subRows: [] }), some(encodeBeast2For(JobDraft)(base)), none, MONDAY));
        const typed = decode("J-101", new Map<string, CellValue>([...cellsAt(entryOf(BROCHURE), MONDAY), ["hours:actual", variant("Float", 7.0)]]), lifted(BROCHURE));
        assert.ok(equalFor(JobDraft)(typed, { ...lifted(BROCHURE), hours: variant("value", { planned: 6.0, actual: some(7.0) }) }), printFor(JobDraft)(typed));
        const cleared = decode("J-102", new Map<string, CellValue>([...cellsAt(entryOf(CATALOGUE), MONDAY), ["hours:actual", NULL]]), lifted(CATALOGUE));
        assert.ok(equalFor(JobDraft)(cleared, { ...lifted(CATALOGUE), hours: variant("value", { planned: 8.0, actual: none }) }), printFor(JobDraft)(cleared));
    });
});

// ── The row after the day, and the day itself: a run marked field by field ──

/** A job's run: the sheets ordered, and the spoilage allowed where any is. */
const Run = StructType({ sheets: IntegerType, spoilage: OptionType(IntegerType) });
/** A job: the kind of press it runs on, and its run. */
const RunJob = StructType({ id: StringType, kind: StringType, run: Run });
type RunJobValue = ValueTypeOf<typeof RunJob>;
const RUN_JOB: RunJobValue = { id: "J-1", kind: "litho", run: { sheets: 5000n, spoilage: some(150n) } };
const RUN_JOBS = East.value([RUN_JOB], ArrayType(RunJob));
const RUN_OPTIONS = { id: "id" as const };
const RunDraft = Record.Types.Draft(RunJob);
type RunDraftValue = ValueTypeOf<typeof RunDraft>;
const RUN_DRAFT: RunDraftValue = { id: variant("value", RUN_JOB.id), kind: variant("value", RUN_JOB.kind), run: variant("value", RUN_JOB.run) };
const runEntry = variant("entry", encodeBeast2For(RunJob)(RUN_JOB));
const runDraft = (draft: RunDraftValue) => variant("draft", encodeBeast2For(RunDraft)(draft));
const RUN: [string, CellValue][] = [["run:sheets", variant("Integer", 5000n)], ["run:spoilage", variant("Integer", 150n)]];

/** The day the sheets are due: a mark that reads the day it is handed. */
const dueDay = East.value(MONDAY, DateTimeType);
/** Each field of a run by its name and the day: the sheets noted on the day they are due, the spoilage locked once any is allowed. */
const eachMark = East.function([Run, StringType, DateTimeType], Mark, ($, run, field, day) => {
    $.if(field.equal("sheets").and(() => East.equal(day, dueDay)), ($2) => { $2.return(some(variant("note", "Due today"))); });
    $.if(field.equal("spoilage").and(() => run.spoilage.hasTag("some")), ($2) => { $2.return(some(variant("lock", "Agreed"))); });
    return none;
});
/** The same handed the row after the day: the spoilage locked on a job no foil press runs, the sheets noted on the day they are due. */
const eachRowMark = East.function([Run, StringType, DateTimeType, RunJob], Mark, ($, _run, field, day, job) => {
    $.if(field.equal("sheets").and(() => East.equal(day, dueDay)), ($2) => { $2.return(some(variant("note", "Due today"))); });
    $.if(field.equal("spoilage").and(() => job.kind.notEqual("litho-foil")), ($2) => { $2.return(some(variant("lock", "Foil presses only"))); });
    return none;
});
/** One answer for the whole field, as a mark of `(field, day)` always was. */
const wholeMark = East.function([Run, DateTimeType], Mark, ($, run, _day) => {
    $.if(run.spoilage.hasTag("some"), ($2) => { $2.return(some(variant("lock", "Agreed"))); });
    return none;
});
/** A run read with the row, and written with it. */
const readRun = East.function([Run, DateTimeType, RunJob], Run, (_$, run) => run);
const writeRun = East.function([Run, Run, DateTimeType, RunJob], Run, (_$, _run, next) => next);

const EACH = { sheets: "Sheets", spoilage: "Spoilage" };
const runRoot = (config: object): Root => East.compile(East.function([], Sheet.Types.Root, () => createSheetRootWith(RUN_JOBS, {
    run: Record.column.integer(RunJob, { each: EACH, ...config } as never),
}, RUN_OPTIONS, { recordKinds: true })), [])();

describe("a mark handed the struct field's name, the day and the row", () => {
    test("the name comes second and the day third: each column's answer is its own, at the day the Record holds", () => {
        const cellsAt = cellsAtOf(runRoot({ mark: eachMark }));
        const monday = cellsAt(runEntry, MONDAY);
        assert.ok(equalFor(Cells)(monday, new Map<string, CellValue>([
            ...marked("run:sheets", "Due today", false), ...marked("run:spoilage", "Agreed", true), ...RUN,
        ])), printFor(Cells)(monday));
        const tuesday = cellsAt(runEntry, TUESDAY);
        assert.ok(equalFor(Cells)(tuesday, new Map<string, CellValue>([...marked("run:spoilage", "Agreed", true), ...RUN])), printFor(Cells)(tuesday));
    });

    test("with the row after the day, over a `read` that takes none: each column is marked once the draft is whole, the row as drafted — and until then its cells are read and no mark is", () => {
        const cellsAt = cellsAtOf(runRoot({ mark: eachRowMark }));
        const litho = cellsAt(runEntry, MONDAY);
        assert.ok(equalFor(Cells)(litho, new Map<string, CellValue>([
            ...marked("run:sheets", "Due today", false), ...marked("run:spoilage", "Foil presses only", true), ...RUN,
        ])), printFor(Cells)(litho));
        // Drafted onto a foil press: the spoilage unlocked, the sheets' note standing.
        const foil = cellsAt(runDraft({ ...RUN_DRAFT, kind: variant("value", "litho-foil") }), MONDAY);
        assert.ok(equalFor(Cells)(foil, new Map<string, CellValue>([...marked("run:sheets", "Due today", false), ...RUN])), printFor(Cells)(foil));
        const unread = cellsAt(runDraft({ ...RUN_DRAFT, kind: variant("invalid", "gravure") }), MONDAY);
        assert.ok(equalFor(Cells)(unread, new Map<string, CellValue>(RUN)), printFor(Cells)(unread));
    });

    test("with the row after the day, over a `read` that takes it too: marked with the row the `read` was handed, and neither read while the draft is not whole", () => {
        const cellsAt = cellsAtOf(runRoot({ read: readRun, write: writeRun, mark: eachRowMark }));
        const litho = cellsAt(runEntry, TUESDAY);
        assert.ok(equalFor(Cells)(litho, new Map<string, CellValue>([...marked("run:spoilage", "Foil presses only", true), ...RUN])), printFor(Cells)(litho));
        const foil = cellsAt(runDraft({ ...RUN_DRAFT, kind: variant("value", "litho-foil") }), TUESDAY);
        assert.ok(equalFor(Cells)(foil, new Map<string, CellValue>(RUN)), printFor(Cells)(foil));
        const unread = cellsAt(runDraft({ ...RUN_DRAFT, kind: variant("invalid", "gravure") }), TUESDAY);
        assert.ok(equalFor(Cells)(unread, new Map()), printFor(Cells)(unread));
    });

    test("a mark that takes no row, over a `read` that takes it, marks each column where the `read` reads", () => {
        const cellsAt = cellsAtOf(runRoot({ read: readRun, write: writeRun, mark: eachMark }));
        const whole = cellsAt(runEntry, MONDAY);
        assert.ok(equalFor(Cells)(whole, new Map<string, CellValue>([
            ...marked("run:sheets", "Due today", false), ...marked("run:spoilage", "Agreed", true), ...RUN,
        ])), printFor(Cells)(whole));
        const unread = cellsAt(runDraft({ ...RUN_DRAFT, kind: variant("invalid", "gravure") }), MONDAY);
        assert.ok(equalFor(Cells)(unread, new Map()), printFor(Cells)(unread));
    });

    test("a mark of `(field, day)` is one answer, drawn on every column of the family, as it always was", () => {
        const cellsAt = cellsAtOf(runRoot({ mark: wholeMark }));
        const agreed = cellsAt(runEntry, MONDAY);
        assert.ok(equalFor(Cells)(agreed, new Map<string, CellValue>([
            ...marked("run:sheets", "Agreed", true), ...marked("run:spoilage", "Agreed", true), ...RUN,
        ])), printFor(Cells)(agreed));
        const open = cellsAt(runDraft({ ...RUN_DRAFT, run: variant("value", { sheets: 5000n, spoilage: none }) }), MONDAY);
        assert.ok(equalFor(Cells)(open, new Map<string, CellValue>([["run:sheets", variant("Integer", 5000n)], ["run:spoilage", NULL]])), printFor(Cells)(open));
    });
});

describe("which form a struct's fields' mark takes", () => {
    const formOf = (config: object) => {
        const data = createSheetBuild(RUN_JOBS, { run: Record.column.integer(RunJob, { each: EACH, ...config } as never) }, RUN_OPTIONS, { recordKinds: true }).data[0]?.data;
        if (data === undefined || data.from !== "fields") assert.fail("no column from a struct's fields");
        return { each: data.markEach, row: data.row.mark };
    };

    test("its metadata says whether the mark is asked for each field by name, and whether it takes the row — none of either with no mark", () => {
        assert.deepEqual(formOf({}), { each: false, row: false });
        assert.deepEqual(formOf({ mark: wholeMark }), { each: false, row: false });
        assert.deepEqual(formOf({ mark: East.function([Run, DateTimeType, RunJob], Mark, () => none) }), { each: false, row: true });
        assert.deepEqual(formOf({ mark: eachMark }), { each: true, row: false });
        assert.deepEqual(formOf({ mark: eachRowMark }), { each: true, row: true });
    });

    test("refused: a second input that is neither the struct field's name nor the day, an input after the day that is not the row, or an answer that is no mark", () => {
        const build = (mark: unknown) => () => createSheetRootWith(RUN_JOBS, { run: Record.column.integer(RunJob, { each: EACH, mark } as never) }, RUN_OPTIONS, { recordKinds: true });
        const over = /it marks a cell over its field "run" \(\{ sheets: Integer, spoilage: Option<Integer> \}\), the struct field's name \(String\) where it marks each field apart, and the day \(DateTime\), then the row \(RowType\) where it takes it, returning Option<Record\.Types\.Mark>$/;
        // A field's name is its name as `each` gives it, a String: no other type names one.
        assert.throws(build(East.function([Run, IntegerType, DateTimeType], Mark, () => none)),
            /^Error: Sheet: column "run" has a `mark` over \(\{ sheets: Integer, spoilage: Option<Integer> \}, Integer, DateTime\) returning Option<Variant> — it marks a cell over its field "run"/);
        assert.throws(build(East.function([Run, IntegerType, DateTimeType], Mark, () => none)), over);
        // The name after the day is not the name before it.
        assert.throws(build(East.function([Run, DateTimeType, StringType], Mark, () => none)), over);
        assert.throws(build(East.function([Run, StringType, DateTimeType, StringType], Mark, () => none)), over);
        assert.throws(build(East.function([Run, StringType, DateTimeType, RunJob, RunJob], Mark, () => none)), over);
        assert.throws(build(East.function([Run, StringType], Mark, () => none)), over);
        assert.throws(build(East.function([Run, StringType, DateTimeType], StringType, () => "")),
            /^Error: Sheet: column "run" has a `mark` over \(.*, String, DateTime\) returning String — it marks a cell over its field "run"/);
    });

    test("over a register's members a mark's second input is the member's key, as it was: one keyed by String is no struct field's name", () => {
        const Hours = DictType(StringType, IntegerType);
        const Shift = StructType({ id: StringType, hours: Hours });
        const rows = East.value([{ id: "S-1", hours: new Map([["foil", 2n]]) }], ArrayType(Shift));
        const FinishRow = StructType({ key: StringType, name: StringType });
        const registers = { finishes: Record.register.members(East.value([{ key: "foil", name: "Foil" }], ArrayType(FinishRow)), { kind: "finish", key: (f) => f.key, label: (f) => f.name }) };
        const mark = East.function([Hours, StringType, DateTimeType], Mark, ($, _hours, finish) => {
            $.if(finish.equal("foil"), ($2) => { $2.return(some(variant("lock", "No foil unit"))); });
            return none;
        });
        const data = createSheetBuild(rows, { hours: Record.column.integer(Shift, { each: "finishes", mark }) }, { id: "id", registers }, { recordKinds: true }).data[0]?.data;
        assert.equal(data?.from, "register");
        assert.deepEqual(data?.row, { read: false, write: false, mark: false, detail: false });
    });
});
