/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The one `<Plan>`'s event kinds and read-only rows (#1191, `Plan Builder
 * Spec.md` §3.2, §3.3, §4.3, §5.2, PB8–PB11) — what is checked of them
 * without e3: the examples run; a Plan's payload is one type whatever its
 * records hold, and returns through the `Plan` carrier; every refusal at
 * build names itself; and its narrowing is one `Slice.bindRecords`, each
 * kind's templates a record of its own naming its source (#1344), refused in
 * every other form with the change to make, each source over a record keyed by
 * any type (#1696). A payload reads the print works'
 * records as it is built, so the payload itself — the canvas's rows and the
 * event kinds landing on them, its templates, links, rows over a dataset, drop
 * veto and inspector (#1197), and the refusals a Plan makes as it is evaluated
 * — is checked in e3-ui-components on e3 itself
 * (`test/plan-events-payload.spec.ts`). Where the events land is drawn there
 * too (`test/plan-event-rows.spec.ts`), and the refusals of the rows they land
 * on are `plan-event-rows`' here (#1192, #1541).
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, BooleanType, DateTimeType, DictType, East, Expr, FloatType, FunctionType, IntegerType, NullType, OptionType, PatchType,
    StringType, StructType, VariantType, decodeBeast2For, equalFor, isTypeEqual, none, some, variant, walkIR,
    type BlockBuilder, type EastType,
} from "@elaraai/east";
import e3 from "@elaraai/e3";
import { describeEast, Assert, TestImpl } from "@elaraai/east-node-std";
import { DragEventType, Slice, TimeStepType, UIComponentType } from "@elaraai/east-ui";
import { Editing, Text } from "@elaraai/east-ui/internal";
import { Data, Func, Plan, PlanPayloadType, Record, Schedule, planKeys } from "@elaraai/e3-ui/internal";
import { Allocation, Calendar, Plan as PublicPlan, Roster } from "@elaraai/e3-ui";
import * as ex from "./plan-events.examples.js";

describeEast("Plan of event kinds — the examples (#1191)", (test) => {
    Assert.examples(test, {
        planEvents: ex.planEvents,
        planWording: ex.planWording,
        planPrintWorks: ex.planPrintWorks,
        planLocks: ex.planLocks,
        planEventLinks: ex.planEventLinks,
        planConflicts: ex.planConflicts,
        planConnect: ex.planConnect,
        planPressTasks: ex.planPressTasks,
        planOnePress: ex.planOnePress,
        planPressKinds: ex.planPressKinds,
        planPressSections: ex.planPressSections,
        planTypedKeys: ex.planTypedKeys,
        planPrintWorksRecords: ex.planPrintWorksRecords,
        planNumberAxisEvents: ex.planNumberAxisEvents,
    });
}, { platformFns: TestImpl });

/** Run `build` inside a block, as `<Plan>`'s factory runs. */
function inBlock<T>(build: ($: BlockBuilder<NullType>) => T): T {
    let out: T | undefined;
    East.function([], NullType, ($) => { out = build($); });
    return out!;
}

/** What `build` throws inside a block; `""` when it builds. */
function refusal(build: ($: BlockBuilder<NullType>) => unknown): string {
    try {
        inBlock(build);
        return "";
    } catch (e) {
        return e instanceof Error ? e.message : String(e);
    }
}

const FIRST = new Date("2026-10-05T00:00:00Z");
const LAST = new Date("2026-11-02T00:00:00Z");
const WINDOW = { min: FIRST, max: LAST };

/** The jobs over the presses, bound inside a block: the event kind §3.2 declares. */
function jobsOf($: BlockBuilder<NullType>) {
    const jobs = $.let(Record.bind(ex.planPrintJobs));
    return Schedule.events(jobs, {
        name: "Print job", icon: "file-lines",
        title: "title", start: "start", end: "end",
        resource: { field: "press", of: "presses" },
    });
}

/** The jobs over the presses, bound inside a block, with more of a kind's options. */
function jobsOf2($: BlockBuilder<NullType>, more: globalThis.Record<string, unknown>) {
    const jobs = $.let(Record.bind(ex.planPrintJobs));
    return Schedule.events(jobs, {
        name: "Print job", icon: "file-lines",
        title: "title", start: "start", end: "end",
        resource: { field: "press", of: "presses" }, ...more,
    } as never);
}

/** The presses, bound inside a block: the rows the jobs land on (#1541). */
function pressRows($: BlockBuilder<NullType>) {
    return $.let(Record.bind(ex.planPrintPresses, [])).read();
}

/** The presses' resources series: it lays out the rows the jobs land on, by their `press` (#1541). */
const PRESSES = Plan.series.resources(ex.PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name });

/** A source of two entries, as a Plan's `data`, and a series over it. */
const Row = StructType({ v: FloatType });
const Rows = DictType(StringType, Row);
const ROWS = new Map([["a", { v: 1.0 }], ["b", { v: 2.0 }]]);
const MARKS = Plan.series.events(Row, { key: "marks", title: "Marks", label: (_r, k) => k, marks: () => [] });

// ============================================================================
// The payload (PB8, PB11)
// ============================================================================

describe("the payload (PB8, PB11)", () => {
    test("every Plan's payload is one type, whatever its records hold — each kind's rows closed behind functions over bytes", () => {
        inBlock(($) => {
            const stops = $.let(Record.bind(ex.planPrintStops));
            const axis = $.let(Plan.axis({ window: WINDOW, resolution: "day" }));
            const presses = pressRows($);
            const ofJobs = Plan.Payload({ axis, data: presses, series: [PRESSES], events: { job: jobsOf($) } });
            const ofStops = Plan.Payload({
                axis, data: presses, series: [PRESSES],
                events: { stop: Schedule.events(stops, { name: "Stop", icon: "screwdriver-wrench", title: "title", at: "at", resource: { field: "press", of: "presses" } }) },
            });
            for (const payload of [ofJobs, ofStops]) assert.ok(isTypeEqual(Expr.type(payload as unknown as Expr) as EastType, PlanPayloadType));
        });
    });

    test("writes each event kind's reads and its item out once: the print works are under 30,000 IR nodes, where each of a kind's parts writing them again made 37,700", () => {
        let nodes = 0;
        walkIR(ex.planPrintWorks.fn.toIR().ir, () => { nodes++; });
        assert.ok(nodes < 30_000, `the print works' program is ${nodes} IR nodes`);
    });

    test("<Plan> returns its payload through the `Plan` carrier", () => {
        const ui = East.compile(East.function([], UIComponentType, (_$) => PublicPlan({
            axis: Plan.axis({ window: WINDOW, resolution: "day" }),
            rows: [Plan.events({ key: "ms", label: "Milestones", marks: [Plan.mark({ key: "go", at: FIRST, kind: "milestone" })] })],
        })), [])();
        if (ui.type !== "Extension") assert.fail(`expected the Plan extension, got the ${ui.type} arm`);
        assert.equal(ui.value.kind, "Plan");
        const payload = decodeBeast2For(PlanPayloadType)(ui.value.payload);
        assert.deepEqual(payload.plan.rows.type === "inline" ? payload.plan.rows.value.map((b) => b.rows.length) : [], [1]);
        assert.deepEqual([payload.landings.length, payload.events.length], [0, 0]);
        assert.equal(payload.settings.autosave, false, "Autosave begins off unless its author says otherwise");
        assert.equal(payload.settings.searchRecords, true, "the toolbar holds Search Records unless its author says otherwise (#1885)");
    });

    test("`autosave` says where Autosave begins: a literal, or an expression data drives", () => {
        const begins = (autosave: unknown): boolean => {
            const ui = East.compile(East.function([], UIComponentType, (_$) => PublicPlan({
                axis: Plan.axis({ window: WINDOW, resolution: "day" }),
                rows: [Plan.events({ key: "ms", label: "Milestones", marks: [Plan.mark({ key: "go", at: FIRST, kind: "milestone" })] })],
                autosave,
            } as never)), [])();
            if (ui.type !== "Extension") assert.fail(`expected the Plan extension, got the ${ui.type} arm`);
            return decodeBeast2For(PlanPayloadType)(ui.value.payload).settings.autosave;
        };
        assert.equal(begins(true), true);
        assert.equal(begins(false), false);
        assert.equal(begins(East.value(1n).greater(0n)), true, "an expression: the app's data decides");
    });

    test("`searchRecords` says whether the toolbar holds Search Records: a literal, or an expression data drives — a Boolean, and nothing else (#1885)", () => {
        const holds = (searchRecords: unknown): boolean => {
            const ui = East.compile(East.function([], UIComponentType, (_$) => PublicPlan({
                axis: Plan.axis({ window: WINDOW, resolution: "day" }),
                rows: [Plan.events({ key: "ms", label: "Milestones", marks: [Plan.mark({ key: "go", at: FIRST, kind: "milestone" })] })],
                searchRecords,
            } as never)), [])();
            if (ui.type !== "Extension") assert.fail(`expected the Plan extension, got the ${ui.type} arm`);
            return decodeBeast2For(PlanPayloadType)(ui.value.payload).settings.searchRecords;
        };
        assert.equal(holds(true), true);
        assert.equal(holds(false), false);
        assert.equal(holds(East.value(1n).less(0n)), false, "an expression: the app's data decides");
        assert.throws(() => holds("off"));
        assert.throws(() => holds(East.value(1n)));
    });

    test("the keys a Plan keeps its viewer's state under follow its `id`", () => {
        assert.deepEqual(planKeys(undefined), { frame: "plan.frame", series: "plan.series", pick: "plan.pick", library: "plan.library", surface: "plan.surface", tools: "plan.tools" });
        assert.deepEqual(planKeys("ops"), { frame: "plan.ops.frame", series: "plan.ops.series", pick: "plan.ops.pick", library: "plan.library.ops", surface: "plan.ops.surface", tools: "plan.ops.tools" });
    });
});

// ============================================================================
// Refused at build, each naming itself (PB8–PB10)
// ============================================================================

describe("the Plan's refusals (PB8)", () => {
    const axis = Plan.axis({ window: WINDOW, resolution: "day" });

    test("a Plan with no rows from any source, naming the three — and a canvas's root with neither `data` nor rows", () => {
        assert.match(refusal(() => Plan.Payload({ axis })),
            /^Plan: needs its rows — `data` and its `series`, `slice`'s `rows` source, or read-only `rows`$/);
        assert.match(refusal(() => Plan.Root({ axis } as never)), /^Plan: `data` is required — a canvas is its data plus the series over it$/);
    });

    test("no event kind, and kinds a Schedule factory did not build — where they land is plan-event-rows' (#1541)", () => {
        assert.match(refusal(($) => Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: {} })), /^Plan: `events` declares at least one event kind/);
        assert.match(refusal(($) => Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: { job: {} as never } })),
            /^Plan: events\.job is an event kind — Schedule\.events\(record, \{ … \}\)$/);
    });

    test("`series` with no `data` to read, and the canvas's own session with none", () => {
        const rows = [Plan.events({ key: "ms", label: "Milestones" })];
        assert.match(refusal(() => Plan.Payload({ axis, rows, series: [MARKS] })), /^Plan: `series` reads `data`'s entries — pass `data` with it, or place read-only rows with `rows`$/);
        assert.match(refusal(() => Plan.Root({ axis, editing: {} } as never)), /^Plan: `data` is required — a canvas is its data plus the series over it$/);
    });

    test("a `rows` item that is neither a hand-built row nor Plan.over's", () => {
        assert.match(refusal(() => Plan.Payload({ axis, rows: [East.value("a row") as never] })),
            /^Plan: rows\[0\] is a row a kind factory builds \(Plan\.chart, Plan\.span, …\) or Plan\.over\(data, \[series…\]\) — and this one is \.String$/);
    });

    test("a `canDrop` that is no check of Plan.Types.Candidate: either of the two it replaces is refused naming what it is rewritten against (#1541, U7)", () => {
        const over = (canDrop: unknown) => refusal(($) => Plan.Payload({ axis, data: $.const(ROWS, Rows), series: [MARKS], canDrop: canDrop as never }));
        const IS = "Plan: `canDrop` is Fn(Plan.Types.Candidate) → Option<String>, the one check of every drop, its message on the ghost, and this one is ";
        const neither = over(East.function([StringType], BooleanType, () => true));
        assert.ok(neither.startsWith(IS) && !neither.includes("rewritten"), neither);
        // A drag's check, over `data`'s rows, as it was.
        const drag = over(East.function([DragEventType], BooleanType, () => true));
        assert.ok(drag.startsWith(IS) && drag.endsWith(
            " — a check over a drag (Fn(DragEvent) → Boolean) is rewritten against it: its row is `row`, its card `from`, and it answers some(message) to refuse"), drag);
        // An event kind's check, over the schedule family's candidate, as it was.
        const family = over(East.function([Schedule.Types.Candidate], OptionType(StringType), () => none));
        assert.ok(family.startsWith(IS) && family.endsWith(
            " — a check over Schedule.Types.Candidate is rewritten against it: its kind is `into`, its resource the `row`, its times `start` and `end`"), family);
        // The one check builds, with or without event kinds.
        assert.equal(over(East.function([Plan.Types.Candidate], OptionType(StringType), () => none)), "");
    });

    test("a `canDrop` written as a function of the candidate builds as the check it is, as the prop's type lets it be written (#1541, U7)", () => {
        const over = (canDrop: unknown) => refusal(($) => Plan.Payload({ axis, data: $.const(ROWS, Rows), series: [MARKS], canDrop: canDrop as never }));
        // What `<Plan canDrop={($, candidate) => …}>` hands over: a function East has not typed yet.
        assert.equal(over((_$: unknown, candidate: { into: { hasTag(tag: string): { ifElse(a: () => unknown, b: () => unknown): unknown } } }) =>
            candidate.into.hasTag("kind").ifElse(() => some("No event lands here"), () => none)), "");
        // One that answers no refusal's words is refused as East refuses any function of the wrong return, never built.
        assert.notEqual(over(() => true), "");
    });
});

describe("the rows' save door: `record`, with `onPatch` and `ready` as props (#1541, U4)", () => {
    const axis = Plan.axis({ window: WINDOW, resolution: "day" });
    const Job = ex.PrintJob;
    const series = [Plan.series.span(Job, { key: "jobs", title: "Jobs", label: (j) => j.title,
        runs: (j, k) => [Plan.run({ key: k, start: j.start.unwrap("some"), end: j.end.unwrap("some"), label: j.title, state: "confirmed" })] })];
    const onPatch = East.function([Plan.Types.PatchEvent(Job)], NullType, () => null);
    const ready = East.function([Job, StringType], Editing.Types.Readiness, () => variant("ready", null));
    const jobIndex = () => Data.bindPaged(ex.planPrintJobs, { indexes: ["plan_print_jobs_by_time"] });

    test("a Plan saves its rows through `record`, the record they are read from — paged whole, read whole, or the slice's `rows` source — and takes `onPatch` and `ready` beside it", () => {
        for (const rows of ["paged", "whole", "slice"] as const) {
            assert.equal(refusal(($) => {
                const record = $.let(Record.bind(ex.planPrintJobs));
                const payload = Plan.Payload({
                    axis, series, record, onPatch, ready,
                    ...(rows === "paged" ? { data: $.let(Data.bindPaged(ex.planPrintJobs)) } : rows === "whole" ? { data: record }
                        : { slice: { slice: Slice.bindRecords(`spec.record.${rows}`, { rows: { source: jobIndex(), fields: { start: { label: "Dates" } } } }) } }),
                });
                assert.ok(isTypeEqual(Expr.type(payload as unknown as Expr) as EastType, PlanPayloadType));
            }), "", rows);
        }
    });

    test("`editing` is refused by name, naming the prop that replaces each of its parts", () => {
        const refused = /^Plan: `editing` is removed \(#1541\) — the rows save through `record`, the record they are read from, bound with its patch mutation: record=\{Record\.bind\(record\)\} in place of `editing\.onApply` \(Record\.onApply\(record, \{ keyed: true \}\)\); `editing\.onPatch` is the prop `onPatch`, and `editing\.ready` the prop `ready`; `editing\.onUpdate` has none — a Plan over data that is no record does not edit$/;
        assert.match(refusal(($) => Plan.Payload({ axis, data: $.const(ROWS, Rows), series: [MARKS], editing: {} } as never)), refused);
        assert.match(refusal(($) => {
            const record = $.let(Record.bind(ex.planPrintJobs));
            return Plan.Payload({ axis, data: record, series, editing: { onApply: Record.onApply(record, { keyed: true }), onPatch, ready } } as never);
        }), refused);
    });

    test("the canvas's own session takes no `onUpdate`: a Plan over data that is no record does not edit", () => {
        assert.match(refusal(($) => Plan.Root({ axis, data: $.const(ROWS, Rows), series: [MARKS], editing: { onUpdate: East.function([Rows], NullType, () => null) } as never })),
            /^Plan: `editing\.onUpdate` is removed \(#1541\) — a Plan saves through a record's patch door alone, so one over data that is no record does not edit: bind the record the rows are read from and give it as `record` \(Record\.bind\(record\), its record declaring patch: mutation\.patch\(\)\)$/);
    });

    test("the canvas's own session takes `record` or `onApply`, the commit itself — not both", () => {
        const onApply = East.function([Editing.Types.ChangeSet(Job, StringType)], Editing.Types.ApplyResult, () => variant("applied", { revision: none }));
        assert.match(refusal(($) => {
            const record = $.let(Record.bind(ex.planPrintJobs));
            return Plan.Root({ axis, data: record, series, editing: { record, onApply } });
        }), /^Plan: editing takes `record`, whose patch door commits each batch, or `onApply`, the commit itself — not both$/);
    });

    test("`onPatch` and `ready` observe and check the drafts `record` saves: without it each is refused, naming it", () => {
        const data = ($: BlockBuilder<NullType>) => $.let(Data.bindPaged(ex.planPrintJobs));
        assert.match(refusal(($) => Plan.Payload({ axis, data: data($), series, onPatch })),
            /^Plan: `onPatch` observes the drafts `record` saves, and this Plan has no `record` — give it the record the rows are read from, bound with its patch mutation: record=\{Record\.bind\(record\)\}$/);
        assert.match(refusal(($) => Plan.Payload({ axis, data: data($), series, ready })),
            /^Plan: `ready` checks the drafts `record` saves, and this Plan has no `record` — give it the record the rows are read from, bound with its patch mutation: record=\{Record\.bind\(record\)\}$/);
    });

    test("`record` with no rows to save — a Plan of event kinds or `rows` alone — is refused, naming how the rows are read", () => {
        assert.match(refusal(($) => Plan.Payload({ axis, rows: [Plan.events({ key: "ms", label: "Milestones" })], record: $.let(Record.bind(ex.planPrintJobs)) })),
            /^Plan: `record` saves the rows `data` or the slice's `rows` source reads, and this Plan has neither — pass the rows with it: data=\{Data\.bindPaged\(record\)\}, or slice=\{\{ slice: Slice\.bindRecords\(key, \{ rows: \{ source: Data\.bindPaged\(record, \{ indexes \}\) \} \}\) \}\}$/);
    });

    test("`record` is the record the rows are read from: one holding other entries, one that is no bound record, and one not bound with its patch mutation are each refused", () => {
        assert.match(refusal(($) => Plan.Payload({ axis, data: $.const(ROWS, Rows), series: [MARKS], record: $.let(Record.bind(ex.planPrintJobs)) })),
            /^Plan: `record` saves the rows by key, so it is the record they are read from — and this record holds \.Dict .+ where the rows are \.Dict .+$/);
        const bound = "Plan: `record` is the record the rows are read from, bound with its patch mutation — Record.bind(record), its record declaring patch: mutation.patch()";
        assert.equal(refusal(($) => Plan.Payload({ axis, data: $.const(ROWS, Rows), series: [MARKS], record: {} as never })), `${bound} — and this one is no bound record`);
        assert.equal(refusal(($) => Plan.Payload({ axis, data: $.const(ROWS, Rows), series: [MARKS], record: $.const(ROWS, Rows) as never })),
            `${bound} — and this one is .Dict (key=.String, value=.Struct [(name="v", type=.Float)])`);
        // The jobs read through Data.bind, whose handle has the record's `read` and writes nothing — though the record
        // declares its patch mutation: refused naming `record` and Record.bind, never the commit's door.
        assert.equal(refusal(($) => {
            const jobs = $.let(Data.bindPaged(ex.planPrintJobs));
            return Plan.Payload({ axis, data: jobs, series, record: $.let(Data.bind(ex.planPrintJobs)) });
        }), `${bound} — and this one is bound to be read alone, as Data.bind binds a record, which writes nothing`);
        // The presses' record declares no patch mutation: its handle has no patch door.
        assert.match(refusal(($) => {
            const presses = $.let(Record.bind(ex.planPrintPresses, []));
            const rows = [Plan.series.events(ex.PrintPress, { key: "presses", title: "Presses", label: (p) => p.name, marks: () => [] })];
            return Plan.Payload({ axis, data: presses, series: rows, record: presses as never });
        }), /^Record\.onApply: "patch" is not bound as this record's patch door — bind the record with patch: mutation\.patch\(\) among the mutations it declares$/);
    });
});

describe("its narrowing (#1344): one Slice.bindRecords, each source named after what it narrows", () => {
    const axis = Plan.axis({ window: WINDOW, resolution: "day" });
    const jobIndex = () => Data.bindPaged(ex.planPrintJobs, { indexes: ["plan_print_jobs_by_time", "plan_print_jobs_by_stock_time"] });
    // The presses through their hall index: the canvas's rows, paged from the narrowing.
    const pressIndex = () => Data.bindPaged(ex.planPrintPresses, { indexes: ["plan_print_presses_by_hall"] });
    const jobEntries = ($: BlockBuilder<NullType>) => $.let(Data.bindPaged(ex.planPrintJobs));
    /** The jobs, narrowed through the slice's `job` source when `entries` is given. */
    const narrowedJobs = ($: BlockBuilder<NullType>, more: globalThis.Record<string, unknown> = {}) => {
        const jobs = $.let(Record.bind(ex.planPrintJobs));
        return Schedule.events(jobs, {
            name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" },
            entries: jobEntries($), ...more,
        } as never);
    };
    const jobSlice = (key = "spec.jobs") => Slice.bindRecords(key, {
        job: { source: jobIndex(), fields: { stock: { label: "Stock" }, start: { label: "Dates" } }, range: "start" },
    });
    const jobTemplates = ($: BlockBuilder<NullType>, source?: string) => Schedule.templates($.let(Data.bind(ex.planPrintJobTemplates)).read(), {
        name: (t) => t.name, duration: (t) => variant("hours", t.hours), values: (t) => t.values, ...(source === undefined ? {} : { source }),
    });
    const templatesIndex = () => Data.bindPaged(ex.planPrintJobTemplates, { indexes: ["plan_print_job_templates_by_group"] });

    test("an event kind's source, a templates list's and a tab's: the Plan takes each, and builds — the rows' own, `rows`, is the windows spec's (#1541)", () => {
        assert.equal(refusal(($) => {
            const customers = $.let(Data.bind(ex.planPrintCustomers));
            const slice = Slice.bindRecords("spec.all", {
                job: { source: jobIndex(), fields: { stock: { label: "Stock" }, start: { label: "Dates" } }, range: "start" },
                jobTemplates: { source: templatesIndex() },
                customers: { source: Data.bindPaged(ex.planPrintCustomers, { indexes: ["plan_print_customers_by_district"] }), fields: { district: { label: "District", hints: ["Old Town"] } } },
            });
            const payload = Plan.Payload({
                axis, slice: { slice }, data: pressRows($), series: [PRESSES],
                events: { job: narrowedJobs($, { templates: jobTemplates($, "jobTemplates") }) },
                library: [Plan.library.events(), Plan.library.tab(customers.read(), { name: "Customers", label: (c) => c.name, source: "customers" })],
            });
            assert.ok(isTypeEqual(Expr.type(payload as unknown as Expr) as EastType, PlanPayloadType));
        }), "");
    });

    test("#1696 — an event kind's source over a record keyed by a struct, or by a variant — a composite's key — builds as one keyed by String does; and so does the `rows` source over a record keyed by a variant", () => {
        const placed = e3.record("plan_events_placed_jobs", DictType(StructType({ press: StringType, seq: IntegerType }), ex.PrintJob), {
            initial: new Map(),
            indexes: (index) => ({ plan_events_placed_jobs_by_time: index.interval({ from: "start", to: "end" }) }),
            mutations: (mutation) => ({ patch: mutation.patch() }),
        });
        const sourced = e3.record("plan_events_sourced_jobs", DictType(VariantType({ erp: StringType, own: StringType }), ex.PrintJob), {
            initial: new Map(),
            indexes: (index) => ({ plan_events_sourced_jobs_by_time: index.interval({ from: "start", to: "end" }) }),
            mutations: (mutation) => ({ patch: mutation.patch() }),
        });
        assert.equal(refusal(($) => {
            const jobs = $.let(Record.bind(placed));
            const entries = $.let(Data.bindPaged(placed));
            return Plan.Payload({
                axis, data: pressRows($), series: [PRESSES],
                slice: { slice: Slice.bindRecords("spec.placed", {
                    job: { source: Data.bindPaged(placed, { indexes: ["plan_events_placed_jobs_by_time"] }), fields: { start: { label: "Dates" } }, range: "start" },
                }) },
                events: { job: Schedule.events(jobs, { name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" }, entries }) },
            });
        }), "");
        assert.equal(refusal(($) => {
            const jobs = $.let(Record.bind(sourced));
            const entries = $.let(Data.bindPaged(sourced));
            return Plan.Payload({
                axis, data: pressRows($), series: [PRESSES],
                slice: { slice: Slice.bindRecords("spec.sourced", {
                    job: { source: Data.bindPaged(sourced, { indexes: ["plan_events_sourced_jobs_by_time"] }), fields: { start: { label: "Dates" } }, range: "start" },
                }) },
                events: { job: Schedule.events(jobs, { name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" }, entries }) },
            });
        }), "");
        // The canvas's rows keyed by a variant, paged from the `rows` source and laid out by a series over their entries.
        const series = [Plan.series.span(ex.PrintJob, { key: "jobs", title: "Jobs", label: (j) => j.title,
            runs: (j) => [Plan.run({ key: j.title, start: j.start.unwrap("some"), end: j.end.unwrap("some"), label: j.title, state: "confirmed" })] })];
        assert.equal(refusal(() => Plan.Payload({ axis, series, slice: { slice: Slice.bindRecords("spec.sourced.rows", {
            rows: { source: Data.bindPaged(sourced, { indexes: ["plan_events_sourced_jobs_by_time"] }), fields: { start: { label: "Dates" } } },
        }) } })), "");
    });

    test("the `rows` source is the canvas's data, paged from it, laid out by `series`: `data` beside it is refused, naming the change", () => {
        const Job = ex.PrintJob;
        const series = [Plan.series.span(Job, { key: "jobs", title: "Jobs", label: (j) => j.title,
            runs: (j, k) => [Plan.run({ key: k, start: j.start.unwrap("some"), end: j.end.unwrap("some"), label: j.title, state: "confirmed" })] })];
        // The rows' dates are a field of the rail: the canvas's rows never follow the dates on screen (#1344).
        const rowsSlice = () => Slice.bindRecords("spec.rows", { rows: { source: jobIndex(), fields: { start: { label: "Dates" } } } });
        assert.equal(refusal(() => {
            const payload = Plan.Payload({ axis, slice: { slice: rowsSlice() }, series });
            assert.ok(isTypeEqual(Expr.type(payload as unknown as Expr) as EastType, PlanPayloadType));
        }), "");
        assert.match(refusal(($) => Plan.Payload({ axis, slice: { slice: rowsSlice() }, series, data: $.let(Record.bind(ex.planPrintJobs)) })),
            /^Plan: `slice`'s `rows` source gives the canvas its rows, paged from it — leave `data` out: data=\{Slice\.rows\(slice\)\} is gone, and the Plan reads its rows from the slice: slice=\{\{ slice \}\}$/);
    });

    test("an axis with no window of its own takes it from a source holding a range: a slice of the canvas's rows' sources alone holds none, and is refused, naming the change (#1344)", () => {
        const Job = ex.PrintJob;
        const series = [Plan.series.span(Job, { key: "jobs", title: "Jobs", label: (j) => j.title,
            runs: (j, k) => [Plan.run({ key: k, start: j.start.unwrap("some"), end: j.end.unwrap("some"), label: j.title, state: "confirmed" })] })];
        const windowless = () => Plan.axis({ resolution: "day" });
        const refused = /^Plan: the axis states no `window`, and no source of the slice holds one — the canvas's rows never follow the dates on screen, so the `rows` source holds no window: declare it, Plan\.axis\(\{ window: \{ min, max \}, … \}\), or name a range on an event kind's source or a tab's$/;
        // The rows' source alone…
        assert.match(refusal(() => Plan.Payload({ axis: windowless(), series,
            slice: { slice: Slice.bindRecords("spec.rows.only", { rows: { source: jobIndex(), fields: { start: { label: "Dates" } } } }) } })), refused);
        // …and the presses', the rows the jobs land on.
        assert.match(refusal(($) => Plan.Payload({ axis: windowless(), series: [PRESSES], events: { job: jobsOf($) },
            slice: { slice: Slice.bindRecords("spec.presses.only", { rows: { source: pressIndex(), fields: { hall: { label: "Hall", hints: ["Hall A"] } } } }) } })), refused);
        // An event kind's source holds the window: a windowless axis takes it.
        assert.equal(refusal(($) => Plan.Payload({ axis: windowless(), data: pressRows($), series: [PRESSES], events: { job: narrowedJobs($) }, slice: { slice: jobSlice() } })), "");
    });

    test("the bare handle, Slice.bind and a single Slice.bindRecord are refused, naming Slice.bindRecords and the Plan's sources", () => {
        assert.match(refusal(($) => Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: { job: narrowedJobs($) }, slice: $.let(jobSlice()) as never })),
            /^Plan: `slice` takes \{ slice \} — slice=\{\{ slice: Slice\.bindRecords\(key, \{ rows, … \}\) \}\}: the bare handle is not taken$/);
        const named = /^Plan: `slice` is Slice\.bindRecords\(key, \{ rows, job \}\) — name each source after what it narrows; Slice\.bind and Slice\.bindRecord are not taken$/;
        assert.match(refusal(($) => Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: { job: narrowedJobs($) },
            slice: { slice: Slice.bindRecord("spec.single", jobIndex()) as never } })), named);
        assert.match(refusal(($) => Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: { job: narrowedJobs($) },
            slice: { slice: Slice.bind("spec.local", [{ day: FIRST }], { fields: { day: { label: "Day" } }, range: "day" }) as never } })), named);
    });

    test("a source nothing names is refused, naming the sources the Plan takes", () => {
        assert.match(refusal(($) => Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: { job: narrowedJobs($) },
            slice: { slice: Slice.bindRecords("spec.stray", { jobs: { source: jobIndex(), fields: { start: { label: "Dates" } }, range: "start" } }) } })),
            /^Plan: `slice` narrows its rows, its event kinds, and the templates lists and tabs that name a source — its source 'jobs' is none of them; name the sources `rows` and `job`$/);
    });

    test("an event kind's source over another record than the kind's is refused, naming the change", () => {
        assert.match(refusal(($) => Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: { job: narrowedJobs($) },
            slice: { slice: Slice.bindRecords("spec.other", { job: { source: Data.bindPaged(ex.planPrintCustomers, { indexes: ["plan_print_customers_by_district"] }), fields: { district: { label: "District", hints: ["Old Town"] } } } }) } })),
            /^Schedule\.events: "Print job": the builder's source "job" narrows another record — name it after this kind's slot over the kind's own record, Data\.bindPaged\(record, \{ indexes \}\), its rows joined$/);
    });

    test("a kind narrowed through its source needs its `entries`, and takes no `window` or `backlogWindow` beside it", () => {
        assert.match(refusal(($) => {
            const jobs = $.let(Record.bind(ex.planPrintJobs));
            return Plan.Payload({ axis, data: pressRows($), series: [PRESSES], slice: { slice: jobSlice() },
                events: { job: Schedule.events(jobs, { name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" } }) } });
        }), /^Schedule\.events: "Print job": the builder's source "job" reads only its narrowing — and one event, the inspector's or its editing's, is read by its key: give `entries` beside it/);
    });

    test("templates are records: a list written in the code, or one naming no source of the slice, is refused with the change to make", () => {
        const change = /^Plan: templates are records now — bind them in Slice\.bindRecords and name the source, Schedule\.templates\(rows, \{ …, source: "jobTemplates" \}\)/;
        const coded = [{ key: "run", name: "Run", duration: variant("hours", 1.0), values: { title: "Run", state: variant("confirmed", null), sheets: 1.0, customer: "", stock: variant("coated", null), due: none } }];
        // Written in the code, with no slice and with one.
        assert.match(refusal(($) => Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: { job: jobsOf2($, { templates: coded }) } })), new RegExp(`${change.source} \\(it has no slice\\)$`));
        assert.match(refusal(($) => Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: { job: narrowedJobs($, { templates: coded }) }, slice: { slice: jobSlice() } })),
            new RegExp(`${change.source} \\(the slice's sources: job\\)$`));
        // A record's list naming no source, one the slice lacks, or with no slice at all.
        assert.match(refusal(($) => Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: { job: narrowedJobs($, { templates: jobTemplates($) }) }, slice: { slice: jobSlice() } })), change);
        assert.match(refusal(($) => Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: { job: narrowedJobs($, { templates: jobTemplates($, "jobTemplates") }) }, slice: { slice: jobSlice() } })),
            /\(the slice's sources: job — 'jobTemplates' is not one of them\)$/);
        assert.match(refusal(($) => Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: { job: jobsOf2($, { templates: jobTemplates($, "jobTemplates") }) } })),
            /\(it has no slice — 'jobTemplates' is not one of them\)$/);
    });

    test("a templates record's templates give each event's duration on a span kind, and none on an instant kind", () => {
        assert.match(refusal(($) => jobsOf2($, { templates: Schedule.templates($.let(Data.bind(ex.planPrintJobTemplates)).read(), { name: (t) => t.name, values: (t) => t.values, source: "jobTemplates" }) })),
            /^Schedule\.events: "Print job": its templates give each event's `duration` — Schedule\.templates\(rows, \{ …, duration: \(row\) => variant\("hours", …\) \}\), how long the event a template creates runs$/);
        assert.match(refusal(($) => {
            const stops = $.let(Record.bind(ex.planPrintStops));
            return Schedule.events(stops, { name: "Stop", icon: "screwdriver-wrench", title: "title", at: "at", resource: { field: "press", of: "presses" },
                templates: Schedule.templates($.let(Data.bind(ex.planPrintStopTemplates)).read(), { name: (t) => t.name, duration: () => variant("hours", 1.0), values: (t) => t.values, source: "stopTemplates" }) });
        }), /^Schedule\.events: "Stop": an instant kind's events are one time, and its templates give a `duration` — leave it out of Schedule\.templates$/);
    });

    test("a tab naming a source the slice lacks is refused, naming the slice's sources", () => {
        assert.match(refusal(($) => {
            const customers = $.let(Data.bind(ex.planPrintCustomers));
            return Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: { job: narrowedJobs($) }, slice: { slice: jobSlice() },
                library: [Plan.library.tab(customers.read(), { name: "Customers", label: (c) => c.name, source: "customers" })] });
        }), /^Plan: the Customers tab's source 'customers' is not one of the slice's sources \(job\)$/);
    });
});

describe("the inspector (#1197, #1541 U5)", () => {
    const axis = Plan.axis({ window: WINDOW, resolution: "day" });

    test("an `inspector` that is not a boolean is refused, naming the kind's own", () => {
        const own = East.function([ex.PrintJob, FunctionType([ex.PrintJob], NullType)], UIComponentType, (_$2, job) => Text.Root(job.title));
        assert.match(refusal(($) => Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: { job: jobsOf($) }, inspector: own as never })),
            /^Plan: `inspector` is `true` for the inspector pane, or `false` or left out for none, and this one is no boolean — a kind's own inspector for one event is Schedule\.events' `inspector`$/);
    });

    test("a Plan with no event kinds has its pane when given `inspector`: a selected row shows its own fields, with or without event kinds", () => {
        const pane = (inspector: boolean | undefined): boolean => {
            const ui = East.compile(East.function([], UIComponentType, ($) => PublicPlan({
                axis, data: $.const(ROWS, Rows), series: [MARKS], ...(inspector === undefined ? {} : { inspector }),
            })), [])();
            if (ui.type !== "Extension") assert.fail(`expected the Plan extension, got the ${ui.type} arm`);
            const payload = decodeBeast2For(PlanPayloadType)(ui.value.payload);
            assert.equal(payload.events.length, 0);
            return payload.inspector;
        };
        assert.deepEqual([pane(true), pane(false), pane(undefined)], [true, false, false]);
    });
});

describe("the library: a tab's `create` makes an event of a kind, as a template does (#1541, U1)", () => {
    /** A customer's job: every field of a print job but its start, its end and its press. */
    const jobFor = (c: { name: unknown }) => ({
        title: c.name, state: variant("proposed", variant("added", null)), sheets: 8000.0, customer: c.name, stock: variant("coated", null), due: none,
    });
    /** A Plan of the jobs and the stops on the presses, with a Customers tab whose cards make what `create` says. */
    const withTab = ($: BlockBuilder<NullType>, create: unknown) => {
        const customers = $.let(Data.bind(ex.planPrintCustomers));
        const stops = $.let(Record.bind(ex.planPrintStops));
        return Plan.Payload({
            axis: Plan.axis({ window: WINDOW, resolution: "day" }), data: pressRows($), series: [PRESSES],
            events: {
                job: jobsOf($),
                stop: Schedule.events(stops, { name: "Stop", icon: "screwdriver-wrench", title: "title", at: "at", resource: { field: "press", of: "presses" } }),
            },
            library: [Plan.library.tab(customers.read(), { name: "Customers", label: (c) => c.name, group: (c) => c.district, create: create as never })],
        });
    };

    test("a tab's cards make events of a span kind for their `duration`, and of an instant kind with none: each builds, beside a `drop` or alone", () => {
        assert.equal(refusal(($) => {
            const made = withTab($, { kind: "job", duration: () => variant("hours", 2.0), values: jobFor });
            assert.ok(isTypeEqual(Expr.type(made as unknown as Expr) as EastType, PlanPayloadType));
        }), "");
        assert.equal(refusal(($) => withTab($, { kind: "stop", values: (c: { name: unknown }) => ({ title: c.name, kind: variant("plate_change", null) }) })), "");
        assert.equal(refusal(($) => {
            const customers = $.let(Data.bind(ex.planPrintCustomers));
            return Plan.Payload({
                axis: Plan.axis({ window: WINDOW, resolution: "day" }), data: pressRows($), series: [PRESSES], events: { job: jobsOf($) },
                library: [Plan.library.tab(customers.read(), {
                    name: "Customers", label: (c) => c.name,
                    drop: (c) => Schedule.patch(ex.PrintJob, { customer: c.name }),
                    create: { kind: "job", duration: () => variant("hours", 2.0), values: jobFor },
                })],
            });
        }), "");
    });

    test("`create` names an event kind of the Plan's by its slot", () => {
        assert.match(refusal(($) => withTab($, { kind: "shift", duration: () => variant("hours", 2.0), values: jobFor })),
            /the "Customers" tab's `create` makes events of "shift", and this Plan has no such event kind — `kind` names one of `events` by its slot \(job, stop\)/);
    });

    test("a span kind's cards say how long their event runs, and an instant kind's give no `duration`: as a template of each does", () => {
        assert.match(refusal(($) => withTab($, { kind: "job", values: jobFor })),
            /the "Customers" tab's `create` gives how long the event a card makes runs — create: \{ kind: "job", duration: \(row\) => variant\("hours", …\), values \}/);
        assert.match(refusal(($) => withTab($, { kind: "stop", duration: () => variant("hours", 1.0), values: (c: { name: unknown }) => ({ title: c.name, kind: variant("plate_change", null) }) })),
            /the "Customers" tab's `create` gives a `duration`, and "stop" is an instant kind, whose events are one time — leave it out/);
    });

    test("`values` are the new event's own fields: every field of the kind's row but its start, its end and its resource", () => {
        // No `due`, which a print job has.
        const short = (c: { name: unknown }) => ({ title: c.name, state: variant("proposed", variant("added", null)), sheets: 8000.0, customer: c.name, stock: variant("coated", null) });
        assert.match(refusal(($) => withTab($, { kind: "job", duration: () => variant("hours", 2.0), values: short })),
            /the "Customers" tab's `create.values` gives the new event's own fields — every field of its kind's row but its start, its end and its resource, .*due.* — and these are not/);
    });
});

describe("links between events (PB10)", () => {
    const axis = Plan.axis({ window: WINDOW, resolution: "day" });

    test("a link naming an event kind the Plan has not is refused at build, naming the kinds it has", () => {
        const link = () => Plan.link({ key: "x", from: Plan.eventRef("stop", "S-01"), to: Plan.eventRef("job", "J-1001") });
        assert.match(refusal(($) => Plan.Payload({ axis, data: pressRows($), series: [PRESSES], events: { job: jobsOf($) }, links: [link()] })),
            /^Plan: links\[0\] names the event kind "stop", and `events` has no kind of that name \(job\)$/);
        assert.match(refusal(($) => Plan.Payload({ axis, data: $.const(ROWS, Rows), series: [MARKS], links: [link()] })),
            /^Plan: links\[0\] names the event kind "stop", and `events` has no kind of that name \(none\)$/);
    });

    test("an event names its own run, and a row's id needs one", () => {
        assert.throws(() => Plan.link({ key: "x", from: Plan.eventRef("job", "J-1001"), fromRun: "r", to: Plan.eventRef("job", "J-1002") }),
            /^Error: Plan\.link: `from` is an event, which names its own run — leave out `fromRun`$/);
        assert.throws(() => Plan.link({ key: "x", from: Plan.ref("presses", "a1"), to: Plan.eventRef("job", "J-1002") }),
            /^Error: Plan\.link: `from` is a row's id — name the run on it with `fromRun`, or name an event with Plan\.eventRef\(kind, key\)$/);
        assert.throws(() => Plan.link({ key: "x", from: Plan.eventRef("job", "J-1001"), to: Plan.ref("presses", "a1") }),
            /^Error: Plan\.link: `to` is a row's id — name the run on it with `toRun`/);
    });

    test("an event ref is a run ref whose row is the kind's, at no path — a row no series makes", () => {
        inBlock(($) => {
            const ref = $.let(Plan.eventRef("job", "J-1001"));
            assert.ok(isTypeEqual(Expr.type(ref as unknown as Expr) as EastType, Plan.Types.RunRef));
        });
        const ref = East.compile(East.function([], Plan.Types.RunRef, (_$) => Plan.eventRef("job", "J-1001")), [])();
        assert.ok(equalFor(Plan.Types.RunRef)(ref, { row: variant("entry", { series: "job", path: [] }), run: "J-1001" }));
    });
});

describe("rows over a dataset (PB9)", () => {
    const StockRow = StructType({ name: StringType, marks: DictType(StringType, StructType({ at: DateTimeType })) });
    const STOCK = new Map([["board", { name: "Board", marks: new Map() }]]);
    const table = () => Plan.series.table(StockRow, { key: "stock", title: "Paper stock", label: (s) => s.name });

    test("a `data` that is no keyed collection, and no series", () => {
        assert.match(refusal(($) => Plan.over($.const([1n], ArrayType(IntegerType)) as never, [table()])),
            /^Plan\.over: `data` is a keyed collection — a Dict, or a bind handle over one \(Data\.bind\) — and this one is \.Array/);
        assert.match(refusal(($) => Plan.over($.const(STOCK, DictType(StringType, StockRow)), [])),
            /^Plan\.over: lays series over the dataset — give at least one `Plan\.series\.\*`$/);
    });

    test("a series that writes — an `edit` — is refused, naming Schedule.events", () => {
        const data = ($: BlockBuilder<NullType>) => $.const(STOCK, DictType(StringType, StockRow));
        assert.match(refusal(($) => Plan.over(data($), [table(), Plan.series.events(StockRow, {
            key: "marks", title: "Marks", label: (s) => s.name,
            marks: Plan.items("marks", { at: "at" }, () => ({ kind: "milestone" })),
            edit: { create: (drop) => ({ at: drop.at.unwrap("time") }) },
        })])), /^Plan\.over: series\[1\], events "Marks", declares `edit` — a Plan's rows over a dataset are read only, and its edits go through its event kinds \(Schedule\.events\)$/);
    });

    test("a series held in a variable, over another entry type, or repeating another's key", () => {
        assert.match(refusal(($) => Plan.over($.const(STOCK, DictType(StringType, StockRow)), [$.let(table()) as never])),
            /^Plan\.over: series\[0\] is a Plan\.series\.\* value written in place — a series bound or stored elsewhere cannot be checked to be read only$/);
        assert.match(refusal(($) => Plan.over($.const(ROWS, Rows), [table()])),
            /the series is built over one entry type and applied to entries of another/);
        assert.match(refusal(($) => Plan.over($.const(STOCK, DictType(StringType, StockRow)), [table(), table()])),
            /two series share the key "stock"/);
    });
});

// ============================================================================
// Event kinds on a number axis
// ============================================================================

describe("event kinds on a number axis", () => {
    const numAxis = Plan.axis.number({ window: { min: 0, max: 16 }, step: 1, now: 7.44 });
    const timeAxis = Plan.axis({ window: WINDOW, resolution: "day" });
    const ordAxis = Plan.axis.ordinal({ values: ["D0", "D1"] });
    const BATCHES = Plan.series.resources(ex.LabBatch, { key: "batches", title: "Batches", label: (b) => b.name });
    const batchRows = ($: BlockBuilder<NullType>) => $.let(Record.bind(ex.planLabBatches, [])).read();

    const DatedSample = StructType({ batch: StringType, day: DateTimeType, title: StringType });
    const datedSamples = e3.record("plan_spec_dated_samples", DictType(StringType, DatedSample), {
        initial: new Map(),
        mutations: (mutation) => ({ patch: mutation.patch() }),
    });

    const BacklogTreatment = StructType({
        batch: OptionType(StringType), start: OptionType(FloatType), end: OptionType(FloatType), title: StringType, days: FloatType,
    });
    const backlogTreatments = e3.record("plan_spec_backlog_treatments", DictType(StringType, BacklogTreatment), {
        initial: new Map(),
        mutations: (mutation) => ({ patch: mutation.patch() }),
    });

    const NumberStep = StructType({
        batch: StringType, start: FloatType, end: FloatType, title: StringType,
        what: VariantType({ sample: StructType({ reading: FloatType }), treatment: StructType({ rate: FloatType }) }),
    });
    const numberSteps = e3.record("plan_spec_number_steps", DictType(StringType, NumberStep), {
        initial: new Map(),
        mutations: (mutation) => ({ patch: mutation.patch() }),
    });

    const MixedCaseStep = StructType({
        batch: StringType, day: FloatType, at: DateTimeType, title: StringType,
        what: VariantType({ num: NullType, time: NullType }),
    });
    const mixedCaseSteps = e3.record("plan_spec_mixed_case_steps", DictType(StringType, MixedCaseStep), {
        initial: new Map(),
        mutations: (mutation) => ({ patch: mutation.patch() }),
    });

    const sampleKind = ($: BlockBuilder<NullType>) => Schedule.events($.let(Record.bind(ex.planLabSamples)), {
        name: "Sample", icon: "flask", title: "title", at: "day", resource: { field: "batch", of: "batches" },
    });

    const treatmentKind = ($: BlockBuilder<NullType>) => Schedule.events($.let(Record.bind(ex.planLabTreatments)), {
        name: "Treatment", icon: "droplet", title: "title", start: "start", end: "end", resource: { field: "batch", of: "batches" },
    });

    test("builds with instant Float (`at`), span Float (`start`/`end`), optional Float backlog, Schedule.events.kinds, numeric templates, and paged numeric Slice.bindRecords", () => {
        // Whole records + templates over a numeric axis.
        assert.equal(refusal(($) => {
            const templates = $.let(Data.bind(ex.planLabTreatmentTemplates));
            const slice = $.let(Slice.bindRecords("spec.num.whole", {
                treatmentTemplates: { source: Data.bindPaged(ex.planLabTreatmentTemplates, { indexes: ["plan_lab_treatment_templates_by_name"] }) },
            }));
            const payload = Plan.Payload({
                axis: numAxis, slice: { slice }, data: batchRows($), series: [BATCHES],
                events: {
                    sample: sampleKind($),
                    treatment: Schedule.events($.let(Record.bind(ex.planLabTreatments)), {
                        name: "Treatment", icon: "droplet", title: "title", start: "start", end: "end",
                        resource: { field: "batch", of: "batches" },
                        templates: Schedule.templates(templates.read(), { name: (t) => t.name, duration: (t) => t.days, values: (t) => t.values, source: "treatmentTemplates" }),
                    }),
                },
                library: [Plan.library.events()],
                inspector: true,
            });
            assert.ok(isTypeEqual(Expr.type(payload as unknown as Expr) as EastType, PlanPayloadType));
        }), "");

        // Optional Float backlog with Float or variant("units", ...) duration.
        assert.equal(refusal(($) => {
            const rec = $.let(Record.bind(backlogTreatments));
            return Plan.Payload({
                axis: numAxis, data: batchRows($), series: [BATCHES],
                events: {
                    treatment: Schedule.events(rec, {
                        name: "Treatment", icon: "droplet", title: "title", start: "start", end: "end",
                        resource: { field: "batch", of: "batches" },
                        backlog: { duration: (t) => t.days },
                    }),
                },
                library: [Plan.library.backlog()],
            });
        }), "");

        // Schedule.events.kinds on a number axis.
        assert.equal(refusal(($) => {
            const steps = $.let(Record.bind(numberSteps));
            return Plan.Payload({
                axis: numAxis, data: batchRows($), series: [BATCHES],
                events: Schedule.events.kinds(steps, "what", {
                    sample: { name: "Sample", icon: "flask", title: "title", at: "start", resource: { field: "batch", of: "batches" } },
                    treatment: { name: "Treatment", icon: "droplet", title: "title", start: "start", end: "end", resource: { field: "batch", of: "batches" } },
                }),
            });
        }), "");

        // Paged numeric Slice.bindRecords sources over plain index.on(["day"]) / index.on(["start"]).
        assert.equal(refusal(($) => {
            const samples = $.let(Record.bind(ex.planLabSamples));
            const treatments = $.let(Record.bind(ex.planLabTreatments));
            const sampleEntries = $.let(Data.bindPaged(ex.planLabSamples));
            const treatmentEntries = $.let(Data.bindPaged(ex.planLabTreatments));
            const slice = $.let(Slice.bindRecords("spec.num.paged", {
                sample: { source: Data.bindPaged(ex.planLabSamples, { indexes: ["plan_lab_samples_by_day"] }), fields: { day: { label: "Day" } }, range: "day" },
                treatment: { source: Data.bindPaged(ex.planLabTreatments, { indexes: ["plan_lab_treatments_by_start"] }), fields: { start: { label: "Start" } }, range: "start" },
            }));
            return Plan.Payload({
                axis: numAxis, slice: { slice }, data: batchRows($), series: [BATCHES],
                events: {
                    sample: Schedule.events(samples, {
                        name: "Sample", icon: "flask", title: "title", at: "day",
                        resource: { field: "batch", of: "batches" }, entries: sampleEntries,
                    }),
                    treatment: Schedule.events(treatments, {
                        name: "Treatment", icon: "droplet", title: "title", start: "start", end: "end",
                        resource: { field: "batch", of: "batches" }, entries: treatmentEntries,
                    }),
                },
            });
        }), "");
    });

    test("refuses a DateTime event kind on a number axis, naming the field", () => {
        const msg = refusal(($) => {
            const dated = $.let(Record.bind(datedSamples));
            return Plan.Payload({
                axis: numAxis, data: batchRows($), series: [BATCHES],
                events: {
                    sample: Schedule.events(dated, {
                        name: "Sample", icon: "flask", title: "title", at: "day",
                        resource: { field: "batch", of: "batches" },
                    }),
                },
            });
        });
        assert.match(msg, /sample \(at: "day"\)/);
        assert.match(msg, /DateTime fields, and this is a number axis/);
    });

    test("refuses a Float event kind on a time axis, naming the field", () => {
        const msg = refusal(($) => Plan.Payload({
            axis: timeAxis, data: batchRows($), series: [BATCHES],
            events: { sample: sampleKind($) },
        }));
        assert.match(msg, /sample \(at: "day"\)/);
        assert.match(msg, /Float fields, and this is a time axis/);
    });

    test("refuses mixed DateTime and Float event kinds on one Plan, and mixed cases in Schedule.events.kinds", () => {
        const planMsg = refusal(($) => {
            const dated = $.let(Record.bind(datedSamples));
            return Plan.Payload({
                axis: numAxis, data: batchRows($), series: [BATCHES],
                events: {
                    dated: Schedule.events(dated, { name: "Dated", icon: "flask", title: "title", at: "day", resource: { field: "batch", of: "batches" } }),
                    treatment: treatmentKind($),
                },
            });
        });
        assert.match(planMsg, /dated \(at: "day"\)/);
        assert.match(planMsg, /treatment \(start: "start", end: "end"\)/);
        assert.match(planMsg, /mix DateTime .* and Float/);

        const kindsMsg = refusal(($) => {
            const mixed = $.let(Record.bind(mixedCaseSteps));
            return Schedule.events.kinds(mixed, "what", {
                num: { name: "Num", icon: "flask", title: "title", at: "day", resource: { field: "batch", of: "batches" } },
                time: { name: "Time", icon: "clock", title: "title", at: "at", resource: { field: "batch", of: "batches" } },
            });
        });
        assert.match(kindsMsg, /"day", Float/);
        assert.match(kindsMsg, /"at", DateTime/);
        assert.match(kindsMsg, /mix time and number fields/);
    });

    test("refuses numeric event kinds on an ordinal axis, naming the field", () => {
        const msg = refusal(($) => Plan.Payload({
            axis: ordAxis, data: batchRows($), series: [BATCHES],
            events: { treatment: treatmentKind($) },
        }));
        assert.match(msg, /treatment \(start: "start", end: "end"\)/);
        assert.match(msg, /cannot sit on an ordinal axis/);
    });

    test("refuses `optimise` on a number axis", () => {
        const noop = e3.function("plan_spec_num_optimise", {
            inputs: [],
            args: [Plan.Types.OptimiseRequest],
            output: Plan.Types.OptimiseResult({ treatment: DictType(StringType, ex.LabTreatment) }),
        }, () => ({ events: { treatment: East.value(variant("unchanged", null), PatchType(DictType(StringType, ex.LabTreatment))) } }));
        assert.match(refusal(($) => Plan.Payload({
            axis: numAxis, data: batchRows($), series: [BATCHES],
            events: { treatment: treatmentKind($) },
            optimise: Func.bind(noop) as never,
        })), /Plan: `optimise` schedules over a DateTime window \(Plan\.Types\.OptimiseRequest\) and cannot run on a number axis/);
    });

    test("refuses numeric event kinds in Calendar, Roster, and Allocation, naming the field", () => {
        assert.match(refusal(($) => Calendar({
            events: { sample: sampleKind($) },
            resources: { batches: Schedule.resources(batchRows($), { name: "Batches", icon: "flask", label: (b) => b.name }) },
        })), /`at` \("day"\) holds Float — the Calendar schedules events in time \(DateTime\)/);

        const NumericDuty = StructType({
            title: StringType, start: FloatType, end: FloatType, person: StringType, shift: StringType, group: StringType,
        });
        const numericDuties = e3.record("plan_spec_num_duties", DictType(StringType, NumericDuty), {
            initial: new Map(), mutations: (m) => ({ patch: m.patch() }),
        });
        const Person = StructType({ name: StringType });
        const people = e3.record("plan_spec_num_people", DictType(StringType, Person), { initial: new Map() });
        const ShiftTime = StructType({ name: StringType, code: StringType, starts: Schedule.Types.Clock, hours: FloatType, order: IntegerType });
        assert.match(refusal(($) => {
            const staff = $.let(Record.bind(people, []));
            return Roster({
                events: {
                    duty: Schedule.events($.let(Record.bind(numericDuties)), {
                        name: "Duty", icon: "user", title: "title", start: "start", end: "end",
                        resource: { field: "person", of: "people" }, shift: "shift", group: "group",
                    }),
                },
                resources: { people: Schedule.resources(staff.read(), { name: "People", icon: "user", label: (p) => p.name, group: (p) => p.name }) },
                shifts: Roster.shifts(East.value(new Map(), DictType(StringType, ShiftTime)), {
                    label: (s) => s.name, code: (s) => s.code, start: (s) => s.starts, hours: (s) => s.hours, order: (s) => s.order,
                }),
                groups: Roster.groups(East.value(new Map(), DictType(StringType, Person)), { label: (g) => g.name }),
            });
        }), /`start` \("start"\) and `end` \("end"\) holds Float — the Roster schedules events in time \(DateTime\)/);

        const NumericBooking = StructType({
            title: StringType, day: FloatType, lane: StringType, request: OptionType(StringType), quantity: FloatType,
            allocations: DictType(StringType, FloatType), hold: TimeStepType,
        });
        const numericBookings = e3.record("plan_spec_num_bookings", DictType(StringType, NumericBooking), {
            initial: new Map(), mutations: (m) => ({ patch: m.patch() }),
        });
        assert.match(refusal(($) => {
            const staff = $.let(Record.bind(people, []));
            return Allocation({
                events: {
                    booking: Schedule.events($.let(Record.bind(numericBookings)), {
                        name: "Booking", icon: "box", title: "title", at: "day",
                        resource: { field: "lane", of: "lanes" }, request: "request", quantity: { field: "quantity", unit: "m3" },
                        allocations: { field: "allocations", of: "resources" }, hold: "hold",
                    }),
                },
                resources: {
                    lanes: Schedule.resources(staff.read(), { name: "Lanes", icon: "bars", label: (p) => p.name }),
                    resources: Schedule.resources(staff.read(), { name: "Resources", icon: "cube", label: (p) => p.name }),
                },
            } as never);
        }), /`at` \("day"\) holds Float — the Allocation schedules events in time \(DateTime\)/);
    });

    test("refuses mismatched duration units on number-axis vs time-axis templates and backlogs", () => {
        // Time duration on a number-axis template
        assert.match(refusal(($) => {
            const templates = $.let(Data.bind(ex.planLabTreatmentTemplates));
            return Schedule.events($.let(Record.bind(ex.planLabTreatments)), {
                name: "Treatment", icon: "droplet", title: "title", start: "start", end: "end",
                resource: { field: "batch", of: "batches" },
                templates: Schedule.templates(templates.read(), {
                    name: (t) => t.name, duration: (t) => variant("hours", t.days), values: (t) => t.values, source: "treatmentTemplates",
                }),
            });
        }), /number-axis.*units|Float/);

        // Numeric duration on a time-axis template
        assert.match(refusal(($) => {
            const templates = $.let(Data.bind(ex.planPrintJobTemplates));
            return Schedule.events($.let(Record.bind(ex.planPrintJobs)), {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" },
                templates: Schedule.templates(templates.read(), {
                    name: (t) => t.name, duration: (t) => t.hours, values: (t) => t.values, source: "jobTemplates",
                }),
            });
        }), /time-axis.*hours/);

        // Time duration on a number-axis backlog
        assert.match(refusal(($) => Schedule.events($.let(Record.bind(backlogTreatments)), {
            name: "Treatment", icon: "droplet", title: "title", start: "start", end: "end",
            resource: { field: "batch", of: "batches" },
            backlog: { duration: (t) => variant("hours", t.days) },
        })), /number-axis.*units|Float/);
    });
});

// ============================================================================
// What fails to compile (PB8): every row on the axis's arm
// ============================================================================

/** Never run: each line marked below must fail to compile, or the build fails on the unused directive. */
export function planEventsTypeChecks(): void {
    inBlock(($) => {
        const When = StructType({ when: DateTimeType });
        const data = $.const(new Map([["a", { when: FIRST }]]), DictType(StringType, When));
        const number = Plan.axis.number({ window: { min: 1, max: 9 }, step: 1 });
        // @ts-expect-error — a hand-built row whose instants are times cannot sit on a number axis
        PublicPlan({ axis: number, rows: [Plan.cards({ key: "crew", label: "Crew", chips: [Plan.chip({ key: "s", from: FIRST, to: LAST, label: "Early", state: "confirmed" })] })] });
        // @ts-expect-error — nor can rows over a dataset whose runs are times
        PublicPlan({ axis: number, rows: [Plan.over(data, [Plan.series.span(When, { key: "s", title: "S", label: (_r, k) => k, runs: (r, k) => [Plan.run({ key: k, start: r.when, end: r.when, label: k, state: "confirmed" })] })])] });
        // A row on the axis's arm fits.
        PublicPlan({ axis: number, rows: [Plan.heat({ key: "load", label: "Load", cells: Plan.heatCells([{ at: Plan.at.number(3), value: some(40.0), label: none }]) })] });
    });
}
