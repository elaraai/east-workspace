/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A column from data's `detail` handed its member (east-workspace#1915): the
 * presses (`recordMemberDetail`) evaluate, read the presses and the inks from
 * e3 and commit to the presses; the example's functions over a press's
 * readings; each member's words read at the Record's day beside its cell,
 * over the row's entry and over its draft — a detail that takes the row
 * waiting for the draft to be whole, as a mark does; each wire column naming
 * its own detail cell, the row carrying none for the family; the forms it
 * takes over a register's members and over a struct's fields, with the row
 * and without; a `detail` of the row alone left the family's one detail, as
 * it always was; a detail that throws failing the row's read; and the
 * refusals.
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
import * as ex from "./record-member-detail.examples.js";

describeEast("Record — a column from data's detail handed its member (east-workspace#1915)", test => {
    Assert.examples(test, { recordMemberDetail: ex.recordMemberDetail });
}, { platformFns: TestImpl });

type Root = ValueTypeOf<typeof Sheet.Types.Root>;
type CellValue = ValueTypeOf<typeof Sheet.Types.Cell>;
const Cells = DictType(StringType, Sheet.Types.Cell);
const Keys = ArrayType(StringType);
const Words = OptionType(StringType);
const DetailCell = Sheet.Types.Root.fields.columns.value.fields.detailCell;
const NULL: CellValue = variant("Null", null);

/** Days as the Record's clock gives them: the calendar date, at UTC midnight. */
const MONDAY = new Date("2026-12-07T00:00:00Z");
const TUESDAY = new Date("2026-12-08T00:00:00Z");

/** A root's cells at a day. */
function cellsAtOf(root: Root): (from: ValueTypeOf<typeof SheetReadFromType>, day: Date) => ValueTypeOf<typeof Cells> {
    if (root.cellsAt.type !== "some") assert.fail("the root reads no cells at a day");
    return root.cellsAt.value;
}

/** A member's detail cell beside its own: the words its column's `detail` says of it. */
const said = (key: string, words: string): [string, CellValue] => [`$detail:${key}`, variant("String", words)];
/** A member's detail cell where its `detail` gives none: blank, and nothing said. */
const silent = (key: string): [string, CellValue] => [`$detail:${key}`, NULL];
/** The detail cell each of a root's columns names, by the column's key. */
const detailCells = (root: Root) => new Map(root.columns.map((column) => [column.key, column.detailCell] as const));

// ── The example: its page, and its functions over a press's readings ──

type PressValue = ValueTypeOf<typeof ex.Press>;
/** Press 1: serviced on the Thursday, its yellow read the day before that. */
const PRESS_1: PressValue = {
    name: "Press 1", serviced: new Date("2026-12-03T00:00:00Z"),
    densities: new Map([
        ["c", { value: 1.35, taken: new Date("2026-12-04T00:00:00Z") }],
        ["k", { value: 1.7, taken: new Date("2026-12-05T00:00:00Z") }],
        ["m", { value: 1.4, taken: new Date("2026-12-04T00:00:00Z") }],
        ["y", { value: 1.02, taken: new Date("2026-12-02T00:00:00Z") }],
    ]),
};
/** Press 2: two inks read, its black before its last service. */
const PRESS_2: PressValue = {
    name: "Press 2", serviced: new Date("2026-11-30T00:00:00Z"),
    densities: new Map([
        ["c", { value: 1.3, taken: new Date("2026-12-01T00:00:00Z") }],
        ["k", { value: 1.65, taken: new Date("2026-11-28T00:00:00Z") }],
    ]),
};
/** Press 3: nothing read off it. */
const PRESS_3: PressValue = { name: "Press 3", serviced: new Date("2026-12-06T00:00:00Z"), densities: new Map() };

describe("the example", () => {
    test("reads its presses and its inks from e3, and declares the one record its Saves commit to", () => {
        const manifest = deriveManifest(ex.recordMemberDetail.fn);
        assert.deepEqual(manifest.paths.map(pathToString).sort(), [ex.recordMemberDetailPresses, ex.recordMemberDetailInks].map((record) => pathToString(record.path)).sort());
        assert.deepEqual([...new Set(manifest.records)], [ex.recordMemberDetailPresses.name]);
    });

    test("an ink's detail says the day its own reading was taken, and — reading the press off the row — whether that was before its last service; an ink with no reading says nothing", () => {
        const takenOn = East.compile(ex.takenOn, []);
        for (const [press, ink, words] of [
            [PRESS_1, "c", some("Taken Fri 4 Dec")], [PRESS_1, "k", some("Taken Sat 5 Dec")],
            [PRESS_1, "y", some("Taken Wed 2 Dec · before its last service")],
            [PRESS_2, "c", some("Taken Tue 1 Dec")], [PRESS_2, "k", some("Taken Sat 28 Nov · before its last service")],
            [PRESS_2, "m", none], [PRESS_3, "c", none],
        ] as const) {
            const given = takenOn(press.densities, ink, MONDAY, press);
            assert.ok(equalFor(Words)(given, words), `${press.name}, ${ink}: ${printFor(Words)(given)}`);
        }
        // A reading taken on the day of the service is not before it.
        const onTheDay = takenOn(PRESS_1.densities, "c", MONDAY, { ...PRESS_1, serviced: new Date("2026-12-04T00:00:00Z") });
        assert.ok(equalFor(Words)(onTheDay, some("Taken Fri 4 Dec")), printFor(Words)(onTheDay));
    });

    test("an ink's cell is the density last read off it; a density typed in is a reading taken on the Record's day, a clear takes the ink's reading out, and no other ink's changes", () => {
        const densityOf = East.compile(ex.densityOf, []);
        const Density = OptionType(FloatType);
        for (const [press, ink, density] of [[PRESS_1, "y", some(1.02)], [PRESS_2, "k", some(1.65)], [PRESS_2, "m", none], [PRESS_3, "c", none]] as const) {
            const read = densityOf(press.densities, ink, MONDAY);
            assert.ok(equalFor(Density)(read, density), `${press.name}, ${ink}: ${printFor(Density)(read)}`);
        }
        const withDensity = East.compile(ex.withDensity, []);
        const typed = withDensity(PRESS_2.densities, "m", some(1.5), MONDAY);
        assert.ok(equalFor(ex.Readings)(typed, new Map([...PRESS_2.densities, ["m", { value: 1.5, taken: MONDAY }]])), printFor(ex.Readings)(typed));
        const again = withDensity(PRESS_2.densities, "k", some(1.6), TUESDAY);
        assert.ok(equalFor(ex.Readings)(again, new Map([...PRESS_2.densities, ["k", { value: 1.6, taken: TUESDAY }]])), printFor(ex.Readings)(again));
        const cleared = withDensity(PRESS_2.densities, "k", none, MONDAY);
        assert.ok(equalFor(ex.Readings)(cleared, new Map([["c", { value: 1.3, taken: new Date("2026-12-01T00:00:00Z") }]])), printFor(ex.Readings)(cleared));
        assert.equal(PRESS_2.densities.size, 2, "the field given is left as it was");
    });
});

// ── The example's columns on the bridge: each ink's words read at the day beside its cell ──

const Inks = DictType(StringType, ex.Ink);
const INKS: ValueTypeOf<typeof Inks> = new Map([["c", { name: "Cyan" }], ["k", { name: "Black" }], ["m", { name: "Magenta" }], ["y", { name: "Yellow" }]]);
const INK_REGISTERS = {
    inks: Record.register.members(East.value(INKS, Inks), { kind: "ink", key: (_ink, code) => code, label: (ink) => ink.name }),
};

/** The presses' root as the example's Record builds it, over a window: built without reading the record. */
const PRESSES: Root = East.compile(East.function([], RecordPayloadType, () => Record.Payload({
    record: Record.bind(ex.recordMemberDetailPresses), window: Data.bindPaged(ex.recordMemberDetailPresses), registers: INK_REGISTERS, edits: { insertRows: false }, day: MONDAY,
    columns: {
        name: Record.column.title(ex.Press, { header: "Press" }),
        serviced: Record.column.date(ex.Press, { header: "Serviced" }),
        densities: Record.column.quantity(ex.Press, { each: "inks", read: ex.densityOf, write: ex.withDensity, detail: ex.takenOn }),
    },
})), refusingPlatform)().sheet;

const PressDraft = Record.Types.Draft(ex.Press);
type PressDraftValue = ValueTypeOf<typeof PressDraft>;
const encodePressDraft = encodeBeast2For(PressDraft);
const entryOf = (press: PressValue) => variant("entry", encodeBeast2For(ex.Press)(press));
const draftOf = (draft: PressDraftValue) => variant("draft", encodePressDraft(draft));
/** A press's draft as the session lifts it: every field its value. */
const lifted = (press: PressValue): PressDraftValue => ({
    name: variant("value", press.name), serviced: variant("value", press.serviced), densities: variant("value", press.densities),
});

describe("each member's detail read at the day, beside its cell", () => {
    const cellsAt = cellsAtOf(PRESSES);

    test("over its entry: the detail is asked for each ink with its code and the row, and each answer lands under that ink's own detail cell — blank where it gives none", () => {
        const one = cellsAt(entryOf(PRESS_1), MONDAY);
        assert.ok(equalFor(Cells)(one, new Map<string, CellValue>([
            said("densities:c", "Taken Fri 4 Dec"), said("densities:k", "Taken Sat 5 Dec"), said("densities:m", "Taken Fri 4 Dec"),
            said("densities:y", "Taken Wed 2 Dec · before its last service"),
            ["densities:c", variant("Float", 1.35)], ["densities:k", variant("Float", 1.7)], ["densities:m", variant("Float", 1.4)], ["densities:y", variant("Float", 1.02)],
        ])), printFor(Cells)(one));
        const two = cellsAt(entryOf(PRESS_2), MONDAY);
        assert.ok(equalFor(Cells)(two, new Map<string, CellValue>([
            said("densities:c", "Taken Tue 1 Dec"), said("densities:k", "Taken Sat 28 Nov · before its last service"), silent("densities:m"), silent("densities:y"),
            ["densities:c", variant("Float", 1.3)], ["densities:k", variant("Float", 1.65)], ["densities:m", NULL], ["densities:y", NULL],
        ])), printFor(Cells)(two));
        const three = cellsAt(entryOf(PRESS_3), MONDAY);
        assert.ok(equalFor(Cells)(three, new Map<string, CellValue>([
            silent("densities:c"), silent("densities:k"), silent("densities:m"), silent("densities:y"),
            ["densities:c", NULL], ["densities:k", NULL], ["densities:m", NULL], ["densities:y", NULL],
        ])), printFor(Cells)(three));
    });

    test("over a draft that is whole, the row is the row as drafted: a service moved later re-words every reading taken before it, at once", () => {
        const serviced = cellsAt(draftOf({ ...lifted(PRESS_1), serviced: variant("value", new Date("2026-12-05T00:00:00Z")) }), MONDAY);
        assert.ok(equalFor(Cells)(serviced, new Map<string, CellValue>([
            said("densities:c", "Taken Fri 4 Dec · before its last service"), said("densities:k", "Taken Sat 5 Dec"),
            said("densities:m", "Taken Fri 4 Dec · before its last service"), said("densities:y", "Taken Wed 2 Dec · before its last service"),
            ["densities:c", variant("Float", 1.35)], ["densities:k", variant("Float", 1.7)], ["densities:m", variant("Float", 1.4)], ["densities:y", variant("Float", 1.02)],
        ])), printFor(Cells)(serviced));
    });

    test("a density typed in is written through the column's `write`, and its cell's words follow the draft: taken on the Record's day", () => {
        const base = lifted(PRESS_2);
        const shown = cellsAt(entryOf(PRESS_2), MONDAY);
        const encodeRow = encodeBeast2For(Sheet.Types.Row);
        const typed = decodeBeast2For(PressDraft)(PRESSES.editing.decode(
            encodeRow({ id: "P-02", owned: false, locked: none, cells: new Map<string, CellValue>([...shown, ["densities:m", variant("Float", 1.5)]]), lines: [], band: none, subRows: [] }),
            some(encodePressDraft(base)), none, MONDAY));
        assert.ok(equalFor(PressDraft)(typed, {
            ...base, densities: variant("value", new Map([...PRESS_2.densities, ["m", { value: 1.5, taken: MONDAY }]])),
        }), printFor(PressDraft)(typed));
        // The detail cells a gesture carries write nothing: only the density's own cell did.
        const drafted = cellsAt(draftOf(typed), TUESDAY);
        assert.ok(equalFor(Cells)(drafted, new Map<string, CellValue>([
            said("densities:c", "Taken Tue 1 Dec"), said("densities:k", "Taken Sat 28 Nov · before its last service"), said("densities:m", "Taken Mon 7 Dec"), silent("densities:y"),
            ["densities:c", variant("Float", 1.3)], ["densities:k", variant("Float", 1.65)], ["densities:m", variant("Float", 1.5)], ["densities:y", NULL],
        ])), printFor(Cells)(drafted));
    });

    test("over a draft not whole, a detail that takes the row is not called — no ink says anything — and the cells, whose `read` takes none, are read all the same", () => {
        for (const [what, draft] of [
            ["a field holding text no column could read", { ...lifted(PRESS_1), serviced: variant("invalid", "last week") }],
            ["a field not yet set", { ...lifted(PRESS_1), name: variant("missing", null) }],
        ] as const) {
            const cells = cellsAt(draftOf(draft), MONDAY);
            assert.ok(equalFor(Cells)(cells, new Map<string, CellValue>([
                ["densities:c", variant("Float", 1.35)], ["densities:k", variant("Float", 1.7)], ["densities:m", variant("Float", 1.4)], ["densities:y", variant("Float", 1.02)],
            ])), `${what}: ${printFor(Cells)(cells)}`);
        }
    });

    test("each ink's column names its own detail cell, and no other column any", () => {
        const cells = detailCells(PRESSES);
        for (const [column, cell] of [
            ["name", none], ["serviced", none],
            ["densities:c", some("$detail:densities:c")], ["densities:k", some("$detail:densities:k")],
            ["densities:m", some("$detail:densities:m")], ["densities:y", some("$detail:densities:y")],
        ] as const) {
            const named = cells.get(column);
            if (named === undefined) assert.fail(`no column "${column}"`);
            assert.ok(equalFor(DetailCell)(named, cell), `${column}: ${printFor(DetailCell)(named)}`);
        }
    });
});

// ── The forms a member's detail takes: over a register and over a struct's fields, with the row and without ──

/** A job's run: the sheets ordered, and the spoilage allowed where any is. */
const Run = StructType({ sheets: IntegerType, spoilage: OptionType(IntegerType) });
/** A job: the kind of press it runs on, the hours quoted on each finish, and its run. */
const Job = StructType({ id: StringType, kind: StringType, hours: DictType(StringType, FloatType), run: Run });
type JobValue = ValueTypeOf<typeof Job>;
const Quoted = Job.fields.hours;
const JOB: JobValue = { id: "J-1", kind: "litho", hours: new Map([["foil", 3.0]]), run: { sheets: 5000n, spoilage: some(150n) } };
const JOBS = East.value([JOB], ArrayType(Job));
const FinishRow = StructType({ key: StringType, name: StringType });
const JOB_OPTIONS = {
    id: "id" as const,
    registers: {
        finishes: Record.register.members(East.value([{ key: "foil", name: "Foil" }, { key: "varnish", name: "Varnish" }], ArrayType(FinishRow)), { kind: "finish", key: (f) => f.key, label: (f) => f.name }),
    },
};
const JobDraft = Record.Types.Draft(Job);
type JobDraftValue = ValueTypeOf<typeof JobDraft>;
const JOB_DRAFT: JobDraftValue = { id: variant("value", JOB.id), kind: variant("value", JOB.kind), hours: variant("value", JOB.hours), run: variant("value", JOB.run) };
const jobEntry = variant("entry", encodeBeast2For(Job)(JOB));
const jobDraft = (draft: JobDraftValue) => variant("draft", encodeBeast2For(JobDraft)(draft));
/** The job with a field holding text no column could read: a draft that is not whole. */
const UNREAD: JobDraftValue = { ...JOB_DRAFT, kind: variant("invalid", "gravure") };
const HOURS: [string, CellValue][] = [["hours:foil", variant("Float", 3.0)], ["hours:varnish", NULL]];
const RUN: [string, CellValue][] = [["run:sheets", variant("Integer", 5000n)], ["run:spoilage", variant("Integer", 150n)]];

/** The day the job is due: a detail that reads the day it is handed. */
const dueDay = East.value(MONDAY, DateTimeType);
/** A finish's words by its key and the day — a String, `""` saying nothing. */
const dueOn = East.function([Quoted, StringType, DateTimeType], StringType, ($, _hours, finish, day) => {
    $.if(East.equal(day, dueDay), ($2) => { $2.return(East.str`${finish} due today`); });
    return "";
});
/** The same handed the row after the day: the kind of press the finish is quoted on. */
const onKind = East.function([Quoted, StringType, DateTimeType, Job], StringType, (_$, _hours, finish, _day, job) => East.str`${finish} on ${job.kind}`);
/** A finish's hours read with the row, and written with it. */
const quotedOn = East.function([Quoted, StringType, DateTimeType, Job], OptionType(FloatType), (_$, hours, finish) => hours.tryGet(finish));
const withQuoted = East.function([Quoted, StringType, OptionType(FloatType), DateTimeType, Job], Quoted, (_$, hours) => hours);
/** Each field of a run by its name: the sheets ordered, the spoilage where any is allowed. */
const fieldSays = East.function([Run, StringType, DateTimeType], Words, ($, run, field, _day) => {
    $.if(field.equal("sheets"), ($2) => { $2.return(some("Ordered")); });
    $.if(field.equal("spoilage").and(() => run.spoilage.hasTag("some")), ($2) => { $2.return(some("Allowed")); });
    return none;
});
/** The same handed the row after the day. */
const fieldOnKind = East.function([Run, StringType, DateTimeType, Job], StringType, (_$, _run, field, _day, job) => East.str`${field} on ${job.kind}`);
/** A run read with the row, and written with it. */
const readRun = East.function([Run, DateTimeType, Job], Run, (_$, run) => run);
const writeRun = East.function([Run, Run, DateTimeType, Job], Run, (_$, _run, next) => next);

const EACH = { sheets: "Sheets", spoilage: "Spoilage" };
const hoursColumn = (config: object) => ({ hours: Record.column.quantity(Job, { each: "finishes", ...config } as never) });
const runColumn = (config: object) => ({ run: Record.column.integer(Job, { each: EACH, ...config } as never) });
const jobRoot = (columns: object): Root => East.compile(East.function([], Sheet.Types.Root, () => createSheetRootWith(JOBS, columns as never, JOB_OPTIONS, { recordKinds: true })), [])();
/** A built column from data's description. */
const dataOf = (columns: object) => {
    const data = createSheetBuild(JOBS, columns as never, JOB_OPTIONS, { recordKinds: true }).data[0]?.data;
    if (data === undefined) assert.fail("no column from data");
    return data;
};

describe("a register's members' detail: the member's key second, the day third, the row after it where it takes it", () => {
    test("handed the member's key and the day: each column's words are its own, at the day the Record holds — and, taking no row, read whether or not the draft is whole", () => {
        const cellsAt = cellsAtOf(jobRoot(hoursColumn({ detail: dueOn })));
        const monday = cellsAt(jobEntry, MONDAY);
        assert.ok(equalFor(Cells)(monday, new Map<string, CellValue>([said("hours:foil", "foil due today"), said("hours:varnish", "varnish due today"), ...HOURS])), printFor(Cells)(monday));
        const tuesday = cellsAt(jobEntry, TUESDAY);
        assert.ok(equalFor(Cells)(tuesday, new Map<string, CellValue>([said("hours:foil", ""), said("hours:varnish", ""), ...HOURS])), printFor(Cells)(tuesday));
        const unread = cellsAt(jobDraft(UNREAD), MONDAY);
        assert.ok(equalFor(Cells)(unread, new Map<string, CellValue>([said("hours:foil", "foil due today"), said("hours:varnish", "varnish due today"), ...HOURS])), printFor(Cells)(unread));
    });

    test("with the row after the day, over a `read` that takes none: each column says its words once the draft is whole, of the row as drafted — and until then its cells are read and nothing said", () => {
        const cellsAt = cellsAtOf(jobRoot(hoursColumn({ detail: onKind })));
        const litho = cellsAt(jobEntry, MONDAY);
        assert.ok(equalFor(Cells)(litho, new Map<string, CellValue>([said("hours:foil", "foil on litho"), said("hours:varnish", "varnish on litho"), ...HOURS])), printFor(Cells)(litho));
        const foil = cellsAt(jobDraft({ ...JOB_DRAFT, kind: variant("value", "litho-foil") }), MONDAY);
        assert.ok(equalFor(Cells)(foil, new Map<string, CellValue>([said("hours:foil", "foil on litho-foil"), said("hours:varnish", "varnish on litho-foil"), ...HOURS])), printFor(Cells)(foil));
        const unread = cellsAt(jobDraft(UNREAD), MONDAY);
        assert.ok(equalFor(Cells)(unread, new Map<string, CellValue>(HOURS)), printFor(Cells)(unread));
    });

    test("over a `read` that takes the row, the detail is read where the `read` reads — handed the same row where it takes it — and neither while the draft is not whole", () => {
        for (const [what, detail, words] of [["taking the row", onKind, "on litho"], ["taking none", dueOn, "due today"]] as const) {
            const cellsAt = cellsAtOf(jobRoot(hoursColumn({ read: quotedOn, write: withQuoted, detail })));
            const whole = cellsAt(jobEntry, MONDAY);
            assert.ok(equalFor(Cells)(whole, new Map<string, CellValue>([said("hours:foil", `foil ${words}`), said("hours:varnish", `varnish ${words}`), ...HOURS])), `${what}: ${printFor(Cells)(whole)}`);
            const unread = cellsAt(jobDraft(UNREAD), MONDAY);
            assert.ok(equalFor(Cells)(unread, new Map()), `${what}: ${printFor(Cells)(unread)}`);
        }
    });

    test("it stands beside a mark: each cell's lock and its words are read apart", () => {
        const mark = East.function([Quoted, StringType, DateTimeType], OptionType(Record.Types.Mark), ($, _hours, finish) => {
            $.if(finish.equal("varnish"), ($2) => { $2.return(some(variant("lock", "No varnish unit"))); });
            return none;
        });
        const cells = cellsAtOf(jobRoot(hoursColumn({ mark, detail: onKind })))(jobEntry, MONDAY);
        assert.ok(equalFor(Cells)(cells, new Map<string, CellValue>([
            said("hours:foil", "foil on litho"), said("hours:varnish", "varnish on litho"),
            ["$lock:hours:varnish", variant("Boolean", true)], ["$mark:hours:varnish", variant("String", "No varnish unit")], ...HOURS,
        ])), printFor(Cells)(cells));
    });
});

describe("a struct's fields' detail: the struct field's name second", () => {
    test("handed each field's name, as `each` names it: each column's words are its own — an Option's none the blank cell", () => {
        const cellsAt = cellsAtOf(jobRoot(runColumn({ detail: fieldSays })));
        const entry = cellsAt(jobEntry, MONDAY);
        assert.ok(equalFor(Cells)(entry, new Map<string, CellValue>([said("run:sheets", "Ordered"), said("run:spoilage", "Allowed"), ...RUN])), printFor(Cells)(entry));
        const none_ = cellsAt(jobDraft({ ...JOB_DRAFT, run: variant("value", { sheets: 5000n, spoilage: none }) }), MONDAY);
        assert.ok(equalFor(Cells)(none_, new Map<string, CellValue>([
            said("run:sheets", "Ordered"), silent("run:spoilage"), ["run:sheets", variant("Integer", 5000n)], ["run:spoilage", NULL],
        ])), printFor(Cells)(none_));
        // Taking no row, it is read whether or not the draft is whole.
        const unread = cellsAt(jobDraft(UNREAD), MONDAY);
        assert.ok(equalFor(Cells)(unread, new Map<string, CellValue>([said("run:sheets", "Ordered"), said("run:spoilage", "Allowed"), ...RUN])), printFor(Cells)(unread));
    });

    test("with the row after the day, over a `read` that takes none: said once the draft is whole, the cells read until then; over a `read` that takes it too, neither is", () => {
        const defaults = cellsAtOf(jobRoot(runColumn({ detail: fieldOnKind })));
        const whole = new Map<string, CellValue>([said("run:sheets", "sheets on litho"), said("run:spoilage", "spoilage on litho"), ...RUN]);
        const entry = defaults(jobEntry, MONDAY);
        assert.ok(equalFor(Cells)(entry, whole), printFor(Cells)(entry));
        const foil = defaults(jobDraft({ ...JOB_DRAFT, kind: variant("value", "litho-foil") }), MONDAY);
        assert.ok(equalFor(Cells)(foil, new Map<string, CellValue>([said("run:sheets", "sheets on litho-foil"), said("run:spoilage", "spoilage on litho-foil"), ...RUN])), printFor(Cells)(foil));
        const waiting = defaults(jobDraft(UNREAD), MONDAY);
        assert.ok(equalFor(Cells)(waiting, new Map<string, CellValue>(RUN)), printFor(Cells)(waiting));
        const rowed = cellsAtOf(jobRoot(runColumn({ read: readRun, write: writeRun, detail: fieldOnKind })));
        const both = rowed(jobEntry, MONDAY);
        assert.ok(equalFor(Cells)(both, whole), printFor(Cells)(both));
        const neither = rowed(jobDraft(UNREAD), MONDAY);
        assert.ok(equalFor(Cells)(neither, new Map()), printFor(Cells)(neither));
    });
});

describe("a detail of the row alone is the family's one detail, as it always was", () => {
    test("an accessor, or an East function over the row and nothing else: one cell the row carries, which every column of the family names — and none read at the day", () => {
        for (const [what, detail] of [
            ["an accessor", (job: { kind: unknown }) => job.kind],
            ["an East function of the row", East.function([Job], StringType, (_$, job) => job.kind)],
        ] as const) {
            const columns = hoursColumn({ detail });
            const root = jobRoot(columns);
            if (root.rows.type !== "inline") assert.fail(`expected inline rows, got ${root.rows.type}`);
            const carried = root.rows.value[0]!.cells;
            assert.ok(equalFor(Sheet.Types.Cell)(carried.get("$detail:hours") ?? NULL, variant("String", "litho")), `${what}: ${printFor(Cells)(carried)}`);
            for (const column of ["hours:foil", "hours:varnish"]) {
                const named = detailCells(root).get(column);
                if (named === undefined) assert.fail(`no column "${column}"`);
                assert.ok(equalFor(DetailCell)(named, some("$detail:hours")), `${what}, ${column}: ${printFor(DetailCell)(named)}`);
            }
            const read = cellsAtOf(root)(jobEntry, MONDAY);
            assert.ok(equalFor(Cells)(read, new Map<string, CellValue>(HOURS)), `${what}: ${printFor(Cells)(read)}`);
            const data = dataOf(columns);
            assert.deepEqual([data.detail === undefined, data.row.detail], [true, false], what);
        }
    });

    test("a member's detail is no cell of the row's: the row carries none for the family, and each column names its own", () => {
        for (const [columns, family, named] of [
            [hoursColumn({ detail: dueOn }), "$detail:hours", ["hours:foil", "hours:varnish"]],
            [runColumn({ detail: fieldSays }), "$detail:run", ["run:sheets", "run:spoilage"]],
        ] as const) {
            const root = jobRoot(columns);
            if (root.rows.type !== "inline") assert.fail(`expected inline rows, got ${root.rows.type}`);
            const carried = [...root.rows.value[0]!.cells.keys()];
            assert.ok(!carried.includes(family) && carried.every((key) => !key.startsWith("$detail:")), printFor(Keys)(carried));
            for (const column of named) {
                const cell = detailCells(root).get(column);
                if (cell === undefined) assert.fail(`no column "${column}"`);
                assert.ok(equalFor(DetailCell)(cell, some(`$detail:${column}`)), `${column}: ${printFor(DetailCell)(cell)}`);
            }
        }
    });
});

describe("what a column from data says of its detail", () => {
    test("its metadata holds a member's detail, and says whether it takes the row — none of either with no detail", () => {
        const of = (columns: object) => { const data = dataOf(columns); return { members: data.detail !== undefined, row: data.row.detail }; };
        assert.deepEqual(of(hoursColumn({})), { members: false, row: false });
        assert.deepEqual(of(hoursColumn({ detail: dueOn })), { members: true, row: false });
        assert.deepEqual(of(hoursColumn({ detail: onKind })), { members: true, row: true });
        assert.deepEqual(of(runColumn({})), { members: false, row: false });
        assert.deepEqual(of(runColumn({ detail: fieldSays })), { members: true, row: false });
        assert.deepEqual(of(runColumn({ detail: fieldOnKind })), { members: true, row: true });
        // The other functions' row-taking is told apart from the detail's.
        assert.deepEqual(dataOf(hoursColumn({ read: quotedOn, write: withQuoted, detail: dueOn })).row, { read: true, write: true, mark: false, detail: false });
        assert.deepEqual(dataOf(hoursColumn({ detail: onKind })).row, { read: false, write: false, mark: false, detail: true });
    });

    test("a detail that throws over a row fails the row's read, and says why under the row's unread cell", () => {
        const Notes = DictType(StringType, StringType);
        const notes = East.value(new Map([["foil", "Cold foil"]]), Notes);
        // The varnish has no note, and the read of it throws.
        const detail = East.function([Quoted, StringType, DateTimeType], StringType, (_$, _hours, finish) => notes.get(finish));
        const cells = cellsAtOf(jobRoot(hoursColumn({ detail })))(jobEntry, MONDAY);
        assert.ok(equalFor(Sheet.Types.Cell)(cells.get("$unread") ?? NULL, variant("String", 'Dict does not contain key "varnish"')), printFor(Cells)(cells));
    });
});

describe("a member's detail refused", () => {
    test("over a register's members: a second input that is not the member's key, no day, an input after the day that is not the row, or an answer that is no words", () => {
        const build = (detail: unknown) => () => jobRoot(hoursColumn({ detail }));
        const over = /it says a cell's detail over its field "hours" \(Dict\), the member's key \(String\) and the day \(DateTime\), then the row \(RowType\) where it takes it, returning String or Option<String>; one detail for every column is a function of the row alone$/;
        assert.throws(build(East.function([Quoted, IntegerType, DateTimeType], StringType, () => "")),
            /^Error: Sheet: column "hours" has a `detail` over \(Dict, Integer, DateTime\) returning String — it says a cell's detail over its field "hours"/);
        assert.throws(build(East.function([Quoted, IntegerType, DateTimeType], StringType, () => "")), over);
        assert.throws(build(East.function([Quoted, StringType], StringType, () => "")), over);
        // The row before the day is not the row after it, and a row with more beside it is no row alone.
        assert.throws(build(East.function([Job, StringType, DateTimeType], StringType, () => "")), over);
        assert.throws(build(East.function([Job, DateTimeType], StringType, () => "")), over);
        assert.throws(build(East.function([Quoted, StringType, DateTimeType, StringType], StringType, () => "")), over);
        // A struct that is not the row's.
        assert.throws(build(East.function([Quoted, StringType, DateTimeType, Run], StringType, () => "")), over);
        assert.throws(build(East.function([Quoted, StringType, DateTimeType, Job, Job], StringType, () => "")), over);
        assert.throws(build(East.function([Quoted, StringType, DateTimeType], IntegerType, () => 0n)),
            /^Error: Sheet: column "hours" has a `detail` over \(Dict, String, DateTime\) returning Integer — it says a cell's detail over its field "hours"/);
        assert.throws(build(East.function([Quoted, StringType, DateTimeType], OptionType(IntegerType), () => none)), over);
    });

    test("over a struct's fields: a second input that is not the struct field's name, or an input after the day that is not the row", () => {
        const build = (detail: unknown) => () => jobRoot(runColumn({ detail }));
        const over = /it says a cell's detail over its field "run" \(\{ sheets: Integer, spoilage: Option<Integer> \}\), the struct field's name \(String\) and the day \(DateTime\), then the row \(RowType\) where it takes it, returning String or Option<String>; one detail for every column is a function of the row alone$/;
        assert.throws(build(East.function([Run, IntegerType, DateTimeType], StringType, () => "")),
            /^Error: Sheet: column "run" has a `detail` over \(\{ sheets: Integer, spoilage: Option<Integer> \}, Integer, DateTime\) returning String — it says a cell's detail over its field "run"/);
        assert.throws(build(East.function([Run, IntegerType, DateTimeType], StringType, () => "")), over);
        // The field and the day alone name no field: a detail of every column is a function of the row.
        assert.throws(build(East.function([Run, DateTimeType], StringType, () => "")), over);
        assert.throws(build(East.function([Run, StringType, DateTimeType, StringType], StringType, () => "")), over);
        assert.throws(build(East.function([Run, StringType, DateTimeType], Run, (_$, run) => run)), over);
    });

    test("a detail that is no East function of a cell: an East value that is no function, or an East.asyncFunction", () => {
        const build = (detail: unknown) => () => jobRoot(hoursColumn({ detail }));
        assert.throws(build(East.value("Quoted hours", StringType)), /^Error: Sheet: column "hours" has a `detail` that is a String — give it an East\.function$/);
        assert.throws(build(East.asyncFunction([Quoted, StringType, DateTimeType], StringType, () => "")),
            /^Error: Sheet: column "hours" has a `detail` that is an East\.asyncFunction, and a cell is read and written as it is drawn and edited — give it an East\.function$/);
    });
});
