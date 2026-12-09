/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A column from data's functions handed the row (east-workspace#1844): the
 * presses (`recordRowHanded`) evaluate, read the presses and the finishes from
 * e3 and commit to the presses; the example's functions over a press; what a
 * column from data says of which of its functions take the row; a row's cells
 * read with the row, over its entry and over its draft once whole — nothing a
 * function that takes the row gives read until then, a function that takes
 * none read all the same; a gesture's writes handed the row as the gesture
 * leaves it, what a cell showed told by the row before it, and nothing
 * written through such a function while the row is not whole; and the
 * refusals: an input after the day that is not the row's type, or more than
 * one.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, DateTimeType, DictType, East, FloatType, IntegerType, OptionType, StringType, StructType,
    decodeBeast2For, encodeBeast2For, equalFor, none, printFor, some, variant, type ValueTypeOf,
} from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { Data, Record, RecordPayloadType, Sheet, SheetReadFromType, createSheetBuild, createSheetRootWith, deriveManifest } from "@elaraai/e3-ui/internal";
import { refusingPlatform } from "../refusing-platform.js";
import * as ex from "./record-row.examples.js";

describeEast("Record — a column from data's functions handed the row (east-workspace#1844)", test => {
    Assert.examples(test, { recordRowHanded: ex.recordRowHanded });
}, { platformFns: TestImpl });

type Root = ValueTypeOf<typeof Sheet.Types.Root>;
type CellValue = ValueTypeOf<typeof Sheet.Types.Cell>;
const Cells = DictType(StringType, Sheet.Types.Cell);
const Mark = OptionType(Record.Types.Mark);
const encodeRow = encodeBeast2For(Sheet.Types.Row);
const NULL: CellValue = variant("Null", null);

/** Days as the Record's clock gives them: the calendar date, at UTC midnight. */
const SUNDAY = new Date("2026-12-06T00:00:00Z");
const MONDAY = new Date("2026-12-07T00:00:00Z");
const TUESDAY = new Date("2026-12-08T00:00:00Z");

/** A root's cells at a day. */
function cellsAtOf(root: Root): (from: ValueTypeOf<typeof SheetReadFromType>, day: Date) => ValueTypeOf<typeof Cells> {
    if (root.cellsAt.type !== "some") assert.fail("the root reads no cells at a day");
    return root.cellsAt.value;
}

/** A gesture's wire row: the cells it holds, under the row's id. */
function wireRow(id: string, cells: ValueTypeOf<typeof Cells>): Uint8Array {
    return encodeRow({ id, owned: false, locked: none, cells, lines: [], band: none, subRows: [] });
}

// ── The example: its page, and its functions over a press ──

type PressValue = ValueTypeOf<typeof ex.Press>;
/** Press 1: a litho press with no foil unit, commissioned a fortnight before the Monday. */
const PRESS_1: PressValue = {
    name: "Press 1", kind: "litho", commissioned: new Date("2026-11-23T00:00:00Z"), finishing: new Map([["varnish", 6.0]]), tests: new Map([[14n, 120n]]),
};
/** Press 2: with a foil unit, commissioned six days before the Monday. */
const PRESS_2: PressValue = {
    name: "Press 2", kind: "litho-foil", commissioned: new Date("2026-12-01T00:00:00Z"), finishing: new Map([["foil", 4.5], ["varnish", 2.0]]), tests: new Map([[6n, 40n], [7n, 25n]]),
};
/** Press 3: commissioned on the Monday itself. */
const PRESS_3: PressValue = {
    name: "Press 3", kind: "litho", commissioned: MONDAY, finishing: new Map(), tests: new Map([[0n, 300n]]),
};

describe("the example", () => {
    test("reads its presses and its finishes from e3, and declares the one record its Saves commit to", () => {
        const manifest = deriveManifest(ex.recordRowHanded.fn);
        assert.deepEqual(manifest.paths.map(pathToString).sort(), [ex.recordRowPresses, ex.recordRowFinishes].map((record) => pathToString(record.path)).sort());
        assert.deepEqual([...new Set(manifest.records)], [ex.recordRowPresses.name]);
    });

    test("the days from a press's commissioning to a day count dates, whatever time of day either holds: 0 on the day itself, and less before it", () => {
        const daysIn = East.compile(ex.daysIn, []);
        const days = [
            daysIn(PRESS_1.commissioned, MONDAY), daysIn(PRESS_2.commissioned, MONDAY), daysIn(MONDAY, MONDAY),
            daysIn(MONDAY, new Date("2026-12-07T18:45:00Z")), daysIn(new Date("2026-12-07T09:00:00Z"), TUESDAY), daysIn(MONDAY, SUNDAY),
        ];
        assert.ok(equalFor(ArrayType(IntegerType))(days, [14n, 6n, 0n, 0n, 1n, -1n]), printFor(ArrayType(IntegerType))(days));
    });

    test("a finish's mark locks the foil cell on a press whose kind has no foil unit, and no other", () => {
        const finishMark = East.compile(ex.finishMark, []);
        const locked = some(variant("lock", "No foil unit"));
        for (const [press, finish, mark] of [
            [PRESS_1, "foil", locked], [PRESS_1, "varnish", none], [PRESS_2, "foil", none], [PRESS_3, "foil", locked], [PRESS_3, "laminate", none],
        ] as const) {
            const given = finishMark(press.finishing, finish, MONDAY, press);
            assert.ok(equalFor(Mark)(given, mark), `${press.name}, ${finish}: ${printFor(Mark)(given)}`);
        }
    });

    test("a press's test sheets on a day are the entry for the days since it was commissioned; an edit sets that entry, a clear takes it out, and no other day's changes", () => {
        const testsOn = East.compile(ex.testsOn, []);
        const withTests = East.compile(ex.withTests, []);
        for (const [press, day, sheets] of [
            [PRESS_1, MONDAY, some(120n)], [PRESS_1, TUESDAY, none], [PRESS_2, MONDAY, some(40n)], [PRESS_2, TUESDAY, some(25n)], [PRESS_3, MONDAY, some(300n)], [PRESS_3, SUNDAY, none],
        ] as const) {
            const read = testsOn(press.tests, day, press);
            assert.ok(equalFor(ex.Tested)(read, { sheets }), `${press.name}: ${printFor(ex.Tested)(read)}`);
        }
        const set = withTests(PRESS_2.tests, { sheets: some(55n) }, MONDAY, PRESS_2);
        assert.ok(equalFor(ex.Tests)(set, new Map([[6n, 55n], [7n, 25n]])), printFor(ex.Tests)(set));
        const added = withTests(PRESS_1.tests, { sheets: some(90n) }, TUESDAY, PRESS_1);
        assert.ok(equalFor(ex.Tests)(added, new Map([[14n, 120n], [15n, 90n]])), printFor(ex.Tests)(added));
        const cleared = withTests(PRESS_2.tests, { sheets: none }, TUESDAY, PRESS_2);
        assert.ok(equalFor(ex.Tests)(cleared, new Map([[6n, 40n]])), printFor(ex.Tests)(cleared));
        assert.ok(equalFor(ex.Tests)(PRESS_2.tests, new Map([[6n, 40n], [7n, 25n]])), "the field given is left as it was");
    });

    test("the test sheets' mark locks the cell on a day before the press was commissioned", () => {
        const testsMark = East.compile(ex.testsMark, []);
        const before = testsMark(PRESS_3.tests, SUNDAY, PRESS_3);
        assert.ok(equalFor(Mark)(before, some(variant("lock", "Not commissioned yet"))), printFor(Mark)(before));
        const on = testsMark(PRESS_3.tests, MONDAY, PRESS_3);
        assert.ok(equalFor(Mark)(on, none), printFor(Mark)(on));
    });
});

// ── The example's columns on the bridge: the presses read and written with the row ──

const Finishes = DictType(StringType, ex.Finish);
const FINISHES: ValueTypeOf<typeof Finishes> = new Map([["foil", { name: "Foil" }], ["laminate", { name: "Laminate" }], ["varnish", { name: "Varnish" }]]);
const KindRow = StructType({ key: StringType, name: StringType });
const REGISTERS = {
    kinds: Record.register.members(East.value([{ key: "litho", name: "Litho" }, { key: "litho-foil", name: "Litho + foil" }], ArrayType(KindRow)), { kind: "kind", key: (k) => k.key, label: (k) => k.name }),
    finishes: Record.register.members(East.value(FINISHES, Finishes), { kind: "finish", key: (_finish, code) => code, label: (finish) => finish.name }),
};

/** The presses' root as the example's Record builds it, over a window: built without reading the record. */
const PRESSES: Root = East.compile(East.function([], RecordPayloadType, () => Record.Payload({
    record: Record.bind(ex.recordRowPresses), window: Data.bindPaged(ex.recordRowPresses), registers: REGISTERS, edits: { insertRows: false }, day: MONDAY,
    columns: {
        name: Record.column.title(ex.Press, { header: "Press" }),
        kind: Record.column.cycle(ex.Press, "kinds", { header: "Kind" }),
        commissioned: Record.column.date(ex.Press, { header: "Commissioned" }),
        finishing: Record.column.quantity(ex.Press, { each: "finishes", unit: "hrs", mark: ex.finishMark }),
        tests: Record.column.integer(ex.Press, { each: { sheets: "Test sheets" }, read: ex.testsOn, write: ex.withTests, mark: ex.testsMark }),
    },
})), refusingPlatform)().sheet;

const PressDraft = Record.Types.Draft(ex.Press);
type PressDraftValue = ValueTypeOf<typeof PressDraft>;
const encodePressDraft = encodeBeast2For(PressDraft);
const entryOf = (press: PressValue) => variant("entry", encodeBeast2For(ex.Press)(press));
const draftOf = (draft: PressDraftValue) => variant("draft", encodePressDraft(draft));
/** A press's draft as the session lifts it: every field its value. */
const lifted = (press: PressValue): PressDraftValue => ({
    name: variant("value", press.name), kind: variant("value", press.kind), commissioned: variant("value", press.commissioned),
    finishing: variant("value", press.finishing), tests: variant("value", press.tests),
});

describe("a row's cells read with the row", () => {
    const cellsAt = cellsAtOf(PRESSES);

    test("over its entry: a `read` and a `mark` that take the row are handed it — the test sheets by the days since the press's commissioning, the foil cell locked by its kind", () => {
        const one = cellsAt(entryOf(PRESS_1), MONDAY);
        assert.ok(equalFor(Cells)(one, new Map<string, CellValue>([
            ["$lock:finishing:foil", variant("Boolean", true)], ["$mark:finishing:foil", variant("String", "No foil unit")],
            ["finishing:foil", NULL], ["finishing:laminate", NULL], ["finishing:varnish", variant("Float", 6.0)],
            ["tests:sheets", variant("Integer", 120n)],
        ])), printFor(Cells)(one));
        // A press with a foil unit: no cell locked, and its own sixth day's sheets.
        const two = cellsAt(entryOf(PRESS_2), MONDAY);
        assert.ok(equalFor(Cells)(two, new Map<string, CellValue>([
            ["finishing:foil", variant("Float", 4.5)], ["finishing:laminate", NULL], ["finishing:varnish", variant("Float", 2.0)],
            ["tests:sheets", variant("Integer", 40n)],
        ])), printFor(Cells)(two));
        // The day before a press is commissioned: nothing run, and its test sheets locked.
        const three = cellsAt(entryOf(PRESS_3), SUNDAY);
        assert.ok(equalFor(Cells)(three, new Map<string, CellValue>([
            ["$lock:finishing:foil", variant("Boolean", true)], ["$lock:tests:sheets", variant("Boolean", true)],
            ["$mark:finishing:foil", variant("String", "No foil unit")], ["$mark:tests:sheets", variant("String", "Not commissioned yet")],
            ["finishing:foil", NULL], ["finishing:laminate", NULL], ["finishing:varnish", NULL],
            ["tests:sheets", NULL],
        ])), printFor(Cells)(three));
    });

    test("over a draft that is whole, the row is the row as drafted: a kind stepped to one with a foil unit unlocks the foil cell, a commissioning moved reads another day's sheets", () => {
        const stepped = cellsAt(draftOf({ ...lifted(PRESS_1), kind: variant("value", "litho-foil") }), MONDAY);
        assert.ok(equalFor(Cells)(stepped, new Map<string, CellValue>([
            ["finishing:foil", NULL], ["finishing:laminate", NULL], ["finishing:varnish", variant("Float", 6.0)],
            ["tests:sheets", variant("Integer", 120n)],
        ])), printFor(Cells)(stepped));
        const moved = cellsAt(draftOf({ ...lifted(PRESS_2), commissioned: variant("value", new Date("2026-11-30T00:00:00Z")) }), MONDAY);
        assert.ok(equalFor(Sheet.Types.Cell)(moved.get("tests:sheets") ?? variant("Invalid", "absent"), variant("Integer", 25n)), printFor(Cells)(moved));
    });

    test("over a draft not whole, a function that takes the row is not called — its cells and its marks are not read — and one that takes none reads all the same", () => {
        for (const [what, draft] of [
            ["a field holding text no column could read", { ...lifted(PRESS_1), commissioned: variant("invalid", "next week") }],
            ["a field not yet set", { ...lifted(PRESS_1), kind: variant("missing", null) }],
        ] as const) {
            const cells = cellsAt(draftOf(draft), MONDAY);
            // The finishes read their Dict by the default, which takes no row; their mark takes it, and waits.
            assert.ok(equalFor(Cells)(cells, new Map<string, CellValue>([
                ["finishing:foil", NULL], ["finishing:laminate", NULL], ["finishing:varnish", variant("Float", 6.0)],
            ])), `${what}: ${printFor(Cells)(cells)}`);
        }
    });
});

describe("a gesture's writes handed the row", () => {
    const cellsAt = cellsAtOf(PRESSES);
    const decode = (id: string, cells: ValueTypeOf<typeof Cells>, base: PressDraftValue, day: Date): PressDraftValue =>
        decodeBeast2For(PressDraft)(PRESSES.editing.decode(wireRow(id, cells), some(encodePressDraft(base)), none, day));

    test("a `write` that takes the row is handed it: an edit sets the entry for the days since the press's commissioning, and a clear takes it out", () => {
        const base = lifted(PRESS_1);
        const shown = cellsAt(entryOf(PRESS_1), MONDAY);
        const typed = decode("P-01", new Map<string, CellValue>([...shown, ["tests:sheets", variant("Integer", 150n)]]), base, MONDAY);
        assert.ok(equalFor(PressDraft)(typed, { ...base, tests: variant("value", new Map([[14n, 150n]])) }), printFor(PressDraft)(typed));
        const cleared = decode("P-01", new Map<string, CellValue>([...shown, ["tests:sheets", NULL]]), base, MONDAY);
        assert.ok(equalFor(PressDraft)(cleared, { ...base, tests: variant("value", new Map()) }), printFor(PressDraft)(cleared));
        // At another day, another entry: Tuesday's is the fifteenth day's, and Monday's stands.
        const tuesday = decode("P-01", new Map<string, CellValue>([...cellsAt(entryOf(PRESS_1), TUESDAY), ["tests:sheets", variant("Integer", 90n)]]), base, TUESDAY);
        assert.ok(equalFor(PressDraft)(tuesday, { ...base, tests: variant("value", new Map([[14n, 120n], [15n, 90n]])) }), printFor(PressDraft)(tuesday));
        const untouched = decode("P-01", shown, base, MONDAY);
        assert.ok(equalFor(PressDraft)(untouched, base), printFor(PressDraft)(untouched));
    });

    test("the row a `write` is handed is the row as the gesture's other cells leave it, and what a cell showed is told by the row before the gesture", () => {
        const base = lifted(PRESS_1);
        const shown = cellsAt(entryOf(PRESS_1), MONDAY);
        const december = new Date("2026-12-01T00:00:00Z");
        // One gesture moves the commissioning and types the sheets: they are written for the day the new date makes the Monday.
        const both = decode("P-01", new Map<string, CellValue>([...shown, ["commissioned", variant("DateTime", december)], ["tests:sheets", variant("Integer", 80n)]]), base, MONDAY);
        assert.ok(equalFor(PressDraft)(both, {
            ...base, commissioned: variant("value", december), tests: variant("value", new Map([[6n, 80n], [14n, 120n]])),
        }), printFor(PressDraft)(both));
        // The commissioning moved alone: the sheets' cell still holds what it showed — the fourteenth day's — and writes nothing.
        const alone = decode("P-01", new Map<string, CellValue>([...shown, ["commissioned", variant("DateTime", december)]]), base, MONDAY);
        assert.ok(equalFor(PressDraft)(alone, { ...base, commissioned: variant("value", december) }), printFor(PressDraft)(alone));
    });

    test("while the row is not whole, nothing is written through a function that takes it — and once the gesture makes it whole, it is", () => {
        const base: PressDraftValue = { ...lifted(PRESS_1), commissioned: variant("invalid", "next week") };
        const shown = cellsAt(draftOf(base), MONDAY);
        const typed = decode("P-01", new Map<string, CellValue>([...shown, ["tests:sheets", variant("Integer", 80n)]]), base, MONDAY);
        assert.ok(equalFor(PressDraft)(typed, base), printFor(PressDraft)(typed));
        // The same cell typed in the gesture that gives the commissioning a date: written over the row it leaves whole.
        const december = new Date("2026-12-01T00:00:00Z");
        const whole = decode("P-01", new Map<string, CellValue>([...shown, ["commissioned", variant("DateTime", december)], ["tests:sheets", variant("Integer", 80n)]]), base, MONDAY);
        assert.ok(equalFor(PressDraft)(whole, {
            ...base, commissioned: variant("value", december), tests: variant("value", new Map([[6n, 80n], [14n, 120n]])),
        }), printFor(PressDraft)(whole));
        // A column whose functions take no row is written all the same.
        const hours = decode("P-01", new Map<string, CellValue>([...shown, ["finishing:laminate", variant("Float", 1.5)]]), base, MONDAY);
        assert.ok(equalFor(PressDraft)(hours, { ...base, finishing: variant("value", new Map([["laminate", 1.5], ["varnish", 6.0]])) }), printFor(PressDraft)(hours));
    });
});

// ── A register's members read and written with the row, and a struct's mark over a read that takes none ──

/** A job's run: the sheets ordered, and the spoilage allowed where any is. */
const Run = StructType({ sheets: IntegerType, spoilage: OptionType(IntegerType) });
/** A job: the kind of press it runs on, the hours quoted on each finish — kept by the kind and the finish — and its run. */
const Job = StructType({ id: StringType, kind: StringType, hours: DictType(StringType, FloatType), run: Run });
type JobValue = ValueTypeOf<typeof Job>;
const Quoted = Job.fields.hours;
const JOB: JobValue = { id: "J-1", kind: "litho", hours: new Map([["litho-foil/foil", 3.0], ["litho/varnish", 2.0]]), run: { sheets: 5000n, spoilage: some(150n) } };
const JOBS = East.value([JOB], ArrayType(Job));
const JOB_OPTIONS = { id: "id" as const, registers: REGISTERS };
const JobDraft = Record.Types.Draft(Job);
type JobDraftValue = ValueTypeOf<typeof JobDraft>;
const JOB_DRAFT: JobDraftValue = { id: variant("value", JOB.id), kind: variant("value", JOB.kind), hours: variant("value", JOB.hours), run: variant("value", JOB.run) };

/** A finish's hours on the job's kind of press: the row says which kind. */
const quotedOn = East.function([Quoted, StringType, DateTimeType, Job], OptionType(FloatType), (_$, hours, finish, _day, job) => hours.tryGet(East.str`${job.kind}/${finish}`));
/** The hours with a finish's set on the job's kind of press, or — cleared — taken out. */
const withQuoted = East.function([Quoted, StringType, OptionType(FloatType), DateTimeType, Job], Quoted, ($, hours, finish, quoted, _day, job) => {
    const key = $.const(East.str`${job.kind}/${finish}`);
    const next = $.let(hours.copy());
    $.match(quoted, {
        some: ($2, value) => { $2(next.insertOrUpdate(key, value)); },
        none: ($2) => { $2(next.tryDelete(key)); },
    });
    return next;
});
/** A run's cells, locked on a job no foil press runs. */
const runMark = East.function([Run, DateTimeType, Job], Mark, ($, _run, _day, job) => {
    $.if(job.kind.notEqual("litho-foil"), ($2) => { $2.return(some(variant("lock", "Quoted for foil presses"))); });
    return none;
});

const JOBS_ROOT: Root = East.compile(East.function([], Sheet.Types.Root, () => createSheetRootWith(JOBS, {
    kind: Record.column.cycle(Job, "kinds", { header: "Kind" }),
    hours: Record.column.quantity(Job, { each: "finishes", read: quotedOn, write: withQuoted }),
    // Read and written by the defaults — the struct itself — its mark alone taking the row.
    run: Record.column.integer(Job, { each: { sheets: "Sheets", spoilage: "Spoilage" }, mark: runMark }),
}, JOB_OPTIONS, { recordKinds: true })), [])();

describe("a register's members read and written with the row", () => {
    const cellsAt = cellsAtOf(JOBS_ROOT);
    const decode = (cells: ValueTypeOf<typeof Cells>, base: JobDraftValue): JobDraftValue =>
        decodeBeast2For(JobDraft)(JOBS_ROOT.editing.decode(wireRow("J-1", cells), some(encodeBeast2For(JobDraft)(base)), none, MONDAY));
    const LOCKS: [string, CellValue][] = [
        ["$lock:run:sheets", variant("Boolean", true)], ["$lock:run:spoilage", variant("Boolean", true)],
        ["$mark:run:sheets", variant("String", "Quoted for foil presses")], ["$mark:run:spoilage", variant("String", "Quoted for foil presses")],
    ];
    const RUN: [string, CellValue][] = [["run:sheets", variant("Integer", 5000n)], ["run:spoilage", variant("Integer", 150n)]];

    test("each member's `read` is handed the row, over the entry and over the draft; a struct's mark that takes the row marks each of its columns, over a `read` that takes none", () => {
        const litho = cellsAt(variant("entry", encodeBeast2For(Job)(JOB)), MONDAY);
        assert.ok(equalFor(Cells)(litho, new Map<string, CellValue>([
            ...LOCKS, ["hours:foil", NULL], ["hours:laminate", NULL], ["hours:varnish", variant("Float", 2.0)], ...RUN,
        ])), printFor(Cells)(litho));
        // Drafted onto a foil press: the hours quoted for that kind, and the run unlocked.
        const foil = cellsAt(variant("draft", encodeBeast2For(JobDraft)({ ...JOB_DRAFT, kind: variant("value", "litho-foil") })), MONDAY);
        assert.ok(equalFor(Cells)(foil, new Map<string, CellValue>([
            ["hours:foil", variant("Float", 3.0)], ["hours:laminate", NULL], ["hours:varnish", NULL], ...RUN,
        ])), printFor(Cells)(foil));
        // Its kind unread: no member's cell is read, nor the run's mark — and the run, whose read takes no row, is.
        const unread = cellsAt(variant("draft", encodeBeast2For(JobDraft)({ ...JOB_DRAFT, kind: variant("invalid", "gravure") })), MONDAY);
        assert.ok(equalFor(Cells)(unread, new Map<string, CellValue>(RUN)), printFor(Cells)(unread));
    });

    test("each member's `write` is handed the row as the gesture leaves it; a cell left as it showed before the gesture writes nothing; and none is written while the row is not whole", () => {
        const shown = cellsAt(variant("entry", encodeBeast2For(Job)(JOB)), MONDAY);
        const typed = decode(new Map<string, CellValue>([...shown, ["hours:laminate", variant("Float", 1.5)], ["hours:varnish", NULL]]), JOB_DRAFT);
        assert.ok(equalFor(JobDraft)(typed, { ...JOB_DRAFT, hours: variant("value", new Map([["litho-foil/foil", 3.0], ["litho/laminate", 1.5]])) }), printFor(JobDraft)(typed));
        // The kind stepped and a finish typed in one gesture: written under the new kind. The varnish cell still shows the
        // old kind's hours, as it did before the gesture, and writes nothing under the new one.
        const stepped = decode(new Map<string, CellValue>([...shown, ["kind", variant("String", "litho-foil")], ["hours:laminate", variant("Float", 4.0)]]), JOB_DRAFT);
        assert.ok(equalFor(JobDraft)(stepped, {
            ...JOB_DRAFT, kind: variant("value", "litho-foil"),
            hours: variant("value", new Map([["litho-foil/foil", 3.0], ["litho-foil/laminate", 4.0], ["litho/varnish", 2.0]])),
        }), printFor(JobDraft)(stepped));
        // Two members written in one gesture: the second is handed the row with the field as the first left it.
        const two = decode(new Map<string, CellValue>([...shown, ["hours:foil", variant("Float", 0.5)], ["hours:laminate", variant("Float", 1.0)]]), JOB_DRAFT);
        assert.ok(equalFor(JobDraft)(two, {
            ...JOB_DRAFT, hours: variant("value", new Map([["litho-foil/foil", 3.0], ["litho/foil", 0.5], ["litho/laminate", 1.0], ["litho/varnish", 2.0]])),
        }), printFor(JobDraft)(two));
        const unread: JobDraftValue = { ...JOB_DRAFT, kind: variant("invalid", "gravure") };
        const refused = decode(new Map<string, CellValue>([...cellsAt(variant("draft", encodeBeast2For(JobDraft)(unread)), MONDAY), ["hours:laminate", variant("Float", 1.5)]]), unread);
        assert.ok(equalFor(JobDraft)(refused, unread), printFor(JobDraft)(refused));
        // The run's write takes no row, and is written whatever the row holds.
        const run = decode(new Map<string, CellValue>([...cellsAt(variant("draft", encodeBeast2For(JobDraft)(unread)), MONDAY), ["run:spoilage", NULL]]), unread);
        assert.ok(equalFor(JobDraft)(run, { ...unread, run: variant("value", { sheets: 5000n, spoilage: none }) }), printFor(JobDraft)(run));
    });
});

describe("which of a column from data's functions take the row", () => {
    const rows = East.value([JOB], ArrayType(Job));
    const read = East.function([Quoted, StringType, DateTimeType], OptionType(FloatType), (_$, hours, finish) => hours.tryGet(finish));
    const write = East.function([Quoted, StringType, OptionType(FloatType), DateTimeType], Quoted, (_$, hours) => hours);
    const mark = East.function([Quoted, StringType, DateTimeType], Mark, () => none);
    const markRow = East.function([Quoted, StringType, DateTimeType, Job], Mark, () => none);
    const rowOf = (column: unknown) => {
        const data = createSheetBuild(rows, { hours: column } as never, JOB_OPTIONS, { recordKinds: true }).data[0]?.data;
        if (data === undefined) assert.fail("no column from data");
        return data.row;
    };

    test("its metadata says which — each on its own, a function that declares no input for the row taking none, and the defaults none", () => {
        assert.deepEqual(rowOf(Record.column.quantity(Job, { each: "finishes" })), { read: false, write: false, mark: false, detail: false });
        assert.deepEqual(rowOf(Record.column.quantity(Job, { each: "finishes", read, write, mark })), { read: false, write: false, mark: false, detail: false });
        assert.deepEqual(rowOf(Record.column.quantity(Job, { each: "finishes", read: quotedOn, write })), { read: true, write: false, mark: false, detail: false });
        assert.deepEqual(rowOf(Record.column.quantity(Job, { each: "finishes", read, write: withQuoted })), { read: false, write: true, mark: false, detail: false });
        assert.deepEqual(rowOf(Record.column.quantity(Job, { each: "finishes", mark: markRow })), { read: false, write: false, mark: true, detail: false });
        assert.deepEqual(rowOf(Record.column.quantity(Job, { each: "finishes", read: quotedOn, write: withQuoted, mark: markRow })), { read: true, write: true, mark: true, detail: false });
        const fields = createSheetBuild(rows, { run: Record.column.integer(Job, { each: { sheets: "Sheets" }, mark: runMark }) }, JOB_OPTIONS, { recordKinds: true }).data[0]?.data;
        assert.deepEqual(fields?.row, { read: false, write: false, mark: true, detail: false });
    });

    test("refused: an input after the day that is not the row's type, or more than one — over a register's members", () => {
        const build = (config: object) => () => createSheetRootWith(rows, { hours: Record.column.quantity(Job, { each: "finishes", ...config } as never) }, JOB_OPTIONS, { recordKinds: true });
        assert.throws(build({ write, read: East.function([Quoted, StringType, DateTimeType, StringType], OptionType(FloatType), () => none) }),
            /^Error: Sheet: column "hours" has a `read` over \(Dict, String, DateTime, String\) — it reads its field "hours" \(Dict\), the member's key \(String\) and the day \(DateTime\), then the row \(RowType\) where it takes it$/);
        // A struct that is not the row's.
        assert.throws(build({ write, read: East.function([Quoted, StringType, DateTimeType, Run], OptionType(FloatType), () => none) }),
            /^Error: Sheet: column "hours" has a `read` over \(Dict, String, DateTime, \{ sheets: Integer, spoilage: Option<Integer> \}\) — it reads its field "hours"/);
        assert.throws(build({ write, read: East.function([Quoted, StringType, DateTimeType, Job, Job], OptionType(FloatType), () => none) }),
            /^Error: Sheet: column "hours" has a `read` over \(.*\) — it reads its field "hours" \(Dict\), the member's key \(String\) and the day \(DateTime\), then the row \(RowType\) where it takes it$/);
        // The row before the day is not the row after it.
        assert.throws(build({ write, read: East.function([Job, Quoted, StringType, DateTimeType], OptionType(FloatType), () => none) }),
            /^Error: Sheet: column "hours" has a `read` over \(.*\) — it reads its field "hours"/);
        assert.throws(build({ read, write: East.function([Quoted, StringType, OptionType(FloatType), DateTimeType, StringType], Quoted, (_$, hours) => hours) }),
            /^Error: Sheet: column "hours" has a `write` over \(Dict, String, Option<Float>, DateTime, String\) — it writes its field "hours" \(Dict\) given the member's key \(String\), the value its `read` gives \(Float, or an Option of it\) and the day \(DateTime\), then the row \(RowType\) where it takes it$/);
        assert.throws(build({ mark: East.function([Quoted, StringType, DateTimeType, StringType], Mark, () => none) }),
            /^Error: Sheet: column "hours" has a `mark` over \(Dict, String, DateTime, String\) returning Option<Variant> — it marks a cell over its field "hours" \(Dict\), the member's key \(String\) and the day \(DateTime\), then the row \(RowType\) where it takes it, returning Option<Record\.Types\.Mark>$/);
        // A mark that takes the row and returns no mark is refused as any mark is.
        assert.throws(build({ mark: East.function([Quoted, StringType, DateTimeType, Job], StringType, () => "") }),
            /^Error: Sheet: column "hours" has a `mark` over \(.*\) returning String — it marks a cell over its field "hours"/);
    });

    test("refused: the same over a struct's fields", () => {
        const build = (config: object) => () => createSheetRootWith(rows, { run: Record.column.integer(Job, { each: { sheets: "Sheets" }, ...config } as never) }, JOB_OPTIONS, { recordKinds: true });
        const readRun = East.function([Run, DateTimeType], Run, (_$, run) => run);
        assert.throws(build({ read: East.function([Run, DateTimeType, StringType], Run, (_$, run) => run), write: East.function([Run, Run, DateTimeType], Run, (_$, run) => run) }),
            /^Error: Sheet: column "run" has a `read` over \(.*, DateTime, String\) — over a struct's fields it reads its field "run" \(\{ sheets: Integer, spoilage: Option<Integer> \}\) and the day \(DateTime\), then the row \(RowType\) where it takes it, giving the struct$/);
        assert.throws(build({ read: readRun, write: East.function([Run, Run, DateTimeType, StringType], Run, (_$, run) => run) }),
            /^Error: Sheet: column "run" has a `write` over \(.*, DateTime, String\) — over a struct's fields it writes its field "run" \(.*\) given the struct its `read` gives \(.*\) and the day \(DateTime\), then the row \(RowType\) where it takes it$/);
        assert.throws(build({ mark: East.function([Run, DateTimeType, StringType], Mark, () => none) }),
            /^Error: Sheet: column "run" has a `mark` over \(.*, DateTime, String\) returning Option<Variant> — it marks a cell over its field "run" \(.*\), the struct field's name \(String\) where it marks each field apart, and the day \(DateTime\), then the row \(RowType\) where it takes it, returning Option<Record\.Types\.Mark>$/);
        assert.doesNotThrow(build({
            read: East.function([Run, DateTimeType, Job], Run, (_$, run) => run),
            write: East.function([Run, Run, DateTimeType, Job], Run, (_$, _run, next) => next),
            mark: runMark,
        }));
    });
});
