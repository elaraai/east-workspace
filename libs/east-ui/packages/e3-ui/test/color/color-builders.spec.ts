/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Colour by, as each planning builder carries it (east-workspace#2172): over a
 * record held by hand (`record-handles.ts`), every event of a Calendar, a Plan,
 * a Roster and an Allocation answers each colouring its kind lists, the same
 * stored and as a draft, a function that throws costing its one row its one
 * answer; an Allocation's requests answer theirs, by key; a Plan's elements
 * carry their events' answers, however each draws, and a kind drawn from the
 * copies a series index holds gives what its rows would. Then the kinds cut
 * from one record, the names two kinds share, the payloads' `initialColor`,
 * and a record read a page at a time: what is left to the slice, and the index
 * asked for where none answers.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, DateTimeType, DictType, East, FloatType, IntegerType, NullType, OptionType, SortedMap, StringType, StructType, VariantType, compareFor,
    encodeBeast2For, equalFor, none, printFor, some, variant, type BlockBuilder, type EastType, type ExprType, type ValueTypeOf,
} from "@elaraai/east";
import { Slice, TimeStepType } from "@elaraai/east-ui";
import { Editing } from "@elaraai/east-ui/internal";
import {
    Allocation, AllocationPayloadType, Calendar, CalendarPayloadType, Color, ColoringType, Data, Func, ItemColorsType, Plan,
    PlanPayloadType, Record, Roster, RosterPayloadType, Schedule, ScheduleAllocationBookingKindType, ScheduleKindType,
    ScheduleRosterKindType, createAllocationPayload, createCalendarPayload, createRosterPayload, scheduleCellRows,
} from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import * as yard from "../allocation/allocation.examples.js";
import * as copies from "../plan/plan-case-copies.fixtures.js";
import * as windows from "../plan/plan-windows.examples.js";
import { PrintJob } from "../plan/plan-events.examples.js";
import { recordHandle } from "../record-handles.js";
import { refusingPlatform } from "../refusing-platform.js";

const byText = compareFor(StringType);
const printText = printFor(StringType);
/** Texts as a category's values print. */
const printed = (...texts: string[]) => texts.map((text) => printText(text));

// ============================================================================
// Three rows every builder takes
// ============================================================================

/** A job every builder takes: its times and its place, a shift and a team, what it books and where that goes, and what it is coloured by. */
const Work = StructType({
    title: StringType, start: DateTimeType, end: DateTimeType, place: StringType, shift: StringType, team: StringType,
    request: OptionType(StringType), quantity: FloatType, split: DictType(StringType, FloatType), hold: TimeStepType,
    customer: StringType, hours: FloatType, code: StringType,
});
type Work = ValueTypeOf<typeof Work>;
const Works = DictType(StringType, Work);

const day = (hour: number) => new Date(Date.UTC(2026, 9, 1, hour));
const FROM = variant("time", day(0)), TO = variant("time", new Date("2026-10-02T00:00:00Z"));
const WORK: Work = {
    title: "Brochures", start: day(8), end: day(10), place: "P-1", shift: "early", team: "north", request: none, quantity: 1.0, split: new SortedMap<string, number>([], byText),
    hold: variant("days", 1.0), customer: "City Arts", hours: 2.0, code: "12",
};
/** Three jobs, the second's `code` no number. */
const WORKS = new SortedMap<string, Work>([
    ["W-1", WORK],
    ["W-2", { ...WORK, customer: "Festival", hours: 8.0, code: "twelve" }],
    ["W-3", { ...WORK, customer: "North Market", hours: 4.0, code: "30" }],
], byText);
const works = recordHandle(Works, WORKS, "spec_color_works");

/** Four colourings, one of which throws for a job whose `code` is no number. */
const COLOR = () => ({
    customer: Color.category(Work, "customer"),
    code: Color.range(Work, (work) => work.code.parse(FloatType), { min: 0, max: 40 }),
    hours: Color.range(Work, "hours"),
    limits: Color.when(Work, [{ label: "Over 7 hours", color: "danger", if: (work) => work.hours.greater(7.0) }]),
});
const said = (text: string) => variant("String", text);
const named = (text: string) => said(printFor(StringType)(text));
const number = (n: number) => variant("Float", n);
const NOTHING = variant("Null", null);
type Colors = ValueTypeOf<typeof ItemColorsType>;
/** What each job answers, stored and drafted: the second all but the one that throws. */
const ANSWERS = new SortedMap<string, Colors>([
    ["W-1", [named("City Arts"), number(12), number(2), NOTHING]],
    ["W-2", [named("Festival"), NOTHING, number(8), said("Over 7 hours")]],
    ["W-3", [named("North Market"), number(30), number(4), NOTHING]],
], byText);

const Answers = DictType(StringType, ItemColorsType);
/** Every row's answers, by its key, the same as expected. */
function same(actual: Iterable<readonly [string, Colors]>, expected: ValueTypeOf<typeof Answers> = ANSWERS, what = ""): void {
    const held = new SortedMap<string, Colors>([...actual] as [string, Colors][], byText);
    assert.ok(equalFor(Answers)(held, expected), `${what}\n  is       ${printFor(Answers)(held)}\n  expected ${printFor(Answers)(expected)}`);
}

/** A row's draft, as a kind's reads take it; and every job's, each as it is stored. */
const draftOf = (row: Work) => encodeBeast2For(Editing.Types.DraftField(Work))(variant("value", row));
const NO_DRAFTS = new SortedMap<string, Uint8Array>([], byText);
const AS_DRAFTS = new SortedMap<string, Uint8Array>([...WORKS].map(([key, row]) => [key, draftOf(row)]), byText);
const WINDOW = variant("window", null);

/** A kind over the jobs, as a builder declares it. */
const kindOf = ($: BlockBuilder<EastType>, options: object, record = works) =>
    Schedule.events($.let(record()) as never, { name: "Job", icon: "print", title: "title", start: "start", end: "end", color: COLOR(), ...options } as never);
/** A builder's build of it, evaluated. */
const built = <T extends EastType>(type: T, build: ($: BlockBuilder<EastType>) => ExprType<EastType>): ValueTypeOf<T> =>
    East.compile(East.function([], type, ($) => build($ as never) as never), refusingPlatform)() as ValueTypeOf<T>;

const ROSTER = { shift: "shift", group: "team", resource: { field: "place", of: "people" } };
const ALLOCATION = { resource: { field: "place", of: "bays" }, request: "request", quantity: { field: "quantity" }, allocations: { field: "split", of: "kilns" }, hold: "hold" };

/** The items a read gives, by key. */
function colorsIn(read: { type: string; value: unknown }): [string, Colors][] {
    if (read.type !== "some") assert.fail("expected the kind's events read");
    return (read.value as readonly { key: string; colors: Colors }[]).map((item) => [item.key, item.colors]);
}

describe("every event answers its kind's colourings, stored and as a draft, one that throws costing its row that answer alone", () => {
    test("a Calendar's, in every view and under the inspector", () => {
        const kind = built(ScheduleKindType, ($) => kindOf($, {}).build("job") as never);
        assert.deepEqual(kind.colorings.map(({ key }) => key), ["customer", "code", "hours", "limits"]);
        same(colorsIn(kind.items(FROM, TO, NO_DRAFTS, WINDOW)), ANSWERS, "stored");
        same(colorsIn(kind.items(FROM, TO, AS_DRAFTS, WINDOW)), ANSWERS, "drafted");
        for (const drafts of [NO_DRAFTS, AS_DRAFTS]) {
            const read = kind.event("W-2", drafts, FROM, TO, none);
            if (read.type !== "some") assert.fail("expected the event read");
            same([["W-2", read.value.item.colors]], new SortedMap([["W-2", ANSWERS.get("W-2")!]], byText));
        }
        // A draft answers for what it holds, and one never stored as any other.
        const changed = new SortedMap([["W-1", draftOf({ ...WORK, customer: "Festival" })], ["W-9", draftOf({ ...WORK, hours: 9.0 })]], byText);
        const read = new Map(colorsIn(kind.items(FROM, TO, changed, WINDOW)));
        same([["W-1", read.get("W-1")!], ["W-9", read.get("W-9")!]], new SortedMap<string, Colors>([
            ["W-1", [named("Festival"), number(12), number(2), NOTHING]], ["W-9", [named("City Arts"), number(12), number(9), said("Over 7 hours")]],
        ], byText));
    });

    test("a Calendar's backlog, an unscheduled job as any other", () => {
        const Loose = StructType({ ...Work.fields, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });
        const loose = recordHandle(DictType(StringType, Loose), new SortedMap([...WORKS].map(([key, row]) => [key, { ...row, start: none, end: none }] as const) as never, byText),
            "spec_color_loose");
        const kind = built(ScheduleKindType, ($) => Schedule.events($.let(loose()) as never, {
            name: "Job", icon: "print", title: "title", start: "start", end: "end", backlog: { duration: () => variant("hours", 2.0) },
            color: { customer: Color.category(Loose, "customer"), code: Color.range(Loose, (work) => work.code.parse(FloatType), { min: 0, max: 40 }) },
        } as never).build("job") as never);
        same(colorsIn(kind.unscheduled(FROM, TO, NO_DRAFTS, WINDOW)), new SortedMap<string, Colors>([...ANSWERS].map(([key, colors]) => [key, colors.slice(0, 2)]), byText));
    });

    test("a Roster's duties, and a drafted one read from its bytes with its roles", () => {
        const kind = built(ScheduleRosterKindType, ($) => kindOf($, ROSTER).buildRoster("duty") as never);
        const rows = kind.rows(day(0), day(23));
        if (rows.type !== "some") assert.fail("expected the duties read");
        same([...rows.value].map(([key, row]) => [key, row.colors] as const), ANSWERS, "stored");
        same([...WORKS].map(([key, row]) => [key, kind.read(encodeBeast2For(Work)(row), key).colors] as const), ANSWERS, "drafted");
        const read = kind.read(encodeBeast2For(Work)(WORK), "W-1");
        assert.equal(read.roles.shift, "early");
    });

    test("an Allocation's bookings, and a drafted one read from its bytes with its roles", () => {
        const kind = built(ScheduleAllocationBookingKindType, ($) => kindOf($, ALLOCATION).buildAllocation("booking") as never);
        const rows = kind.rows(day(0), day(23));
        if (rows.type !== "some") assert.fail("expected the bookings read");
        same([...rows.value].map(([key, row]) => [key, row.colors] as const), ANSWERS, "stored");
        same([...WORKS].map(([key, row]) => [key, kind.read(encodeBeast2For(Work)(row)).colors] as const), ANSWERS, "drafted");
        assert.equal(kind.read(encodeBeast2For(Work)(WORK)).roles.lane, "P-1");
    });

    test("a kind that lists none has none, and its events carry none", () => {
        const kind = built(ScheduleKindType, ($) => kindOf($, { color: undefined }).build("job") as never);
        assert.deepEqual(kind.colorings, []);
        same(colorsIn(kind.items(FROM, TO, NO_DRAFTS, WINDOW)), new SortedMap([...WORKS.keys()].map((key) => [key, []] as [string, Colors]), byText));
    });

    test("the kind's own status and its quantity's format are its colouring's own", () => {
        const Stated = StructType({ ...Work.fields, state: VariantType({ open: NullType, held: NullType }) });
        const stated = recordHandle(DictType(StringType, Stated), new SortedMap([["W-1", { ...WORK, state: variant("held", null) }]] as never, byText), "spec_color_stated");
        const kind = built(ScheduleKindType, ($) => Schedule.events($.let(stated()) as never, {
            name: "Job", icon: "print", title: "title", start: "start", end: "end",
            status: { field: "state", cases: { open: { label: "Open", tone: variant("info", null), ring: false }, held: { label: "On hold", tone: variant("warning", null), ring: false } } },
            color: { state: Color.category(Stated, "state") },
        } as never).build("job") as never);
        const { by } = kind.colorings[0]!;
        if (by.type !== "category") assert.fail("expected a category");
        assert.deepEqual(by.value.values.map(({ value, label }) => [value, label]), [[".held", "On hold"], [".open", "Open"]], "the cases as East orders them, by name");
        assert.deepEqual([...by.value.colors].map(([value, color]) => [value, color.type]).sort(), [[".held", "warning"], [".open", "info"]]);
    });
});

// ============================================================================
// A Plan's elements
// ============================================================================

const Press = StructType({ name: StringType });
const PRESSES = new SortedMap([["P-1", { name: "Press 1" }]], byText);

describe("a Plan's events carry their answers onto what each draws as", () => {
    test("a bar, a tile, a chip and a mark, each its event's, stored and as a draft", () => {
        const draws = { bar: "span", tile: "buckets", chip: "cards", mark: "marks" } as const;
        const payload = built(PlanPayloadType, ($) => Plan.Payload({
            axis: Plan.axis({ window: { min: day(0), max: new Date("2026-10-02T00:00:00Z") }, resolution: "day" }),
            data: $.const(PRESSES, DictType(StringType, Press)),
            series: [Plan.series.resources(Press, { key: "presses", title: "Presses", label: (press) => press.name })],
            events: Object.fromEntries(Object.entries(draws).map(([slot, draw]) => [slot, kindOf($, { draw, resource: { field: "place", of: "presses" } })])),
            initialColor: "hours",
        } as never) as never);
        assert.ok(equalFor(OptionType(StringType))(payload.initialColor, some("hours")));
        if (payload.seam.type !== "some" || payload.plan.rows.type !== "inline") assert.fail("expected the kinds' seam, and the rows read whole");
        const none_of = new SortedMap<string, never>([], byText);
        for (const drafts of [NO_DRAFTS, AS_DRAFTS]) {
            const placed = payload.seam.value.placed(FROM, TO, new SortedMap(Object.keys(draws).map((slot) => [slot, drafts] as const) as never, byText), [], none_of);
            if (placed.type !== "some") assert.fail("expected every kind's events read");
            const rows = payload.seam.value.place(payload.plan.rows.value, placed.value, none_of, [], true).flatMap((block) => block.rows);
            const elements = { bar: [] as unknown[], tile: [] as unknown[], chip: [] as unknown[], mark: [] as unknown[] };
            for (const { kind } of rows) {
                if (kind.type === "span") elements.bar.push(...kind.value.runs);
                if (kind.type === "buckets") elements.tile.push(...kind.value.events);
                if (kind.type === "cards") elements.chip.push(...kind.value.chips);
                if (kind.type === "events") elements.mark.push(...kind.value.marks);
            }
            for (const [slot, held] of Object.entries(elements)) {
                const colored = (held as readonly { key: string; colors: Colors }[]);
                assert.equal(colored.length, WORKS.size, slot);
                // An element's key names its event, which ends it.
                same([...WORKS.keys()].map((key) => [key, colored.find((element) => element.key.includes(key))!.colors] as const), ANSWERS, slot);
            }
        }
    });

    test("one of the Plan's own `series` carries none", () => {
        const at = new Date("2026-10-01T00:00:00Z");
        const own = East.compile(East.function([], StructType({
            run: Plan.Types.Run, tile: Plan.Types.BucketEvent, chip: Plan.Types.Chip, mark: Plan.Types.EventMark,
        }), (_$) => ({
            run: Plan.run({ key: "r", start: at, end: at, label: "Run", state: "confirmed" }) as never, tile: Plan.event({ key: "e", at, state: "confirmed" }) as never,
            chip: Plan.chip({ key: "c", from: at, to: at, label: "Chip", state: "confirmed" }) as never, mark: Plan.mark({ key: "m", at, kind: "milestone" }) as never,
        })), [])();
        assert.deepEqual([own.run.colors, own.tile.colors, own.chip.colors, own.mark.colors], [[], [], [], []]);
    });
});

describe("a Plan's kinds drawn from the copies a series index holds (#1725)", () => {
    const { CopyStep } = copies;
    const COPIES = ["plan_copy_steps_by_time", "plan_copy_step_tiles_by_machine_week", "plan_copy_steps_by_machine_month"];
    const color = () => ({
        on: Color.category(CopyStep, (step) => step.on.getTag(), { values: ["press", "crew"] }),
        sort: Color.category(CopyStep, (step) => step.kind.getTag(), { values: ["run", "setup", "shift"] }),
        begins: Color.range(CopyStep, (step) => step.start.match({
            some: (_$, start) => East.value(some(start.getHour()), OptionType(IntegerType)), none: (_$) => East.value(none, OptionType(IntegerType)),
        }), { min: 0, max: 24 }),
        running: Color.when(CopyStep, [{ label: "A run", color: "info", if: (step) => step.kind.hasTag("run") }]),
    });
    /** The Plan over the works' steps, a kind per case, each read from the copies through their one source. */
    const planOf = (colors: object) => built(PlanPayloadType, ($) => {
        const machines = $.let(Data.bindPaged(copies.copyMachines));
        const steps = $.let(Record.bind(copies.copySteps, ["patch"]));
        const entries = $.let(Data.bindPaged(copies.copySteps));
        const slice = $.let(Slice.bindRecords("spec.color.copies", { step: { source: Data.bindPaged(copies.copySteps, { indexes: COPIES as never }), range: "start" } } as never));
        return Plan.Payload({
            axis: Plan.axis({ window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-12T00:00:00Z") }, resolution: "day" }),
            slice: { slice: slice as never }, data: machines,
            series: [Plan.series.kinds(copies.CopyMachine, "what", { press: { title: "Presses", label: (press) => press.name }, crew: { title: "Crews", label: (crew) => crew.name } })],
            events: stepKinds(steps, { entries, source: "step", color: colors }),
        } as never) as never;
    });
    const stepKinds = (steps: unknown, shared: object) => Schedule.events.kinds(steps as never, "kind", {
        run: { name: "Print run", icon: "print", title: (_step: never, _key: never, run: { title: unknown }) => run.title, start: "start", end: "end", resource: { field: "on", of: { press: "press" } },
            backlog: { duration: () => variant("hours", 2.0) } },
        setup: { name: "Setup", icon: "wrench", draw: "marks", title: () => "Setup", start: "start", end: "end", resource: { field: "on", of: { press: "press" } } },
        shift: { name: "Crew shift", icon: "users", draw: "cards", title: () => "Shift", start: "start", end: "end", resource: { field: "on", of: { crew: "crew" } } },
    } as never, { state: "state", ...shared } as never);

    const rows = copies.copySteps;
    const held = (rows as unknown as { default: ReadonlyMap<string, ValueTypeOf<typeof CopyStep>> }).default;
    const scheduled = [...held].filter(([, step]) => step.start.type === "some");
    const week = [variant("time", new Date("2026-10-05T00:00:00Z")), variant("time", new Date("2026-10-12T00:00:00Z"))] as const;

    test("each event answers as its row would, a drafted one's through its copy", () => {
        // What a reader read of the copies, answered as the page answers a kind's read of its cells.
        const tiles = scheduled.map(([key, step]) => ({ key, row: { on: step.on, start: step.start, end: step.end, state: step.state, kind: step.kind } }));
        const platform = [...refusingPlatform, scheduleCellRows.implement(() => () => tiles)];
        const program = East.function([], PlanPayloadType, ($) => {
            const machines = $.let(Data.bindPaged(copies.copyMachines));
            const steps = $.let(Record.bind(copies.copySteps, ["patch"]));
            const entries = $.let(Data.bindPaged(copies.copySteps));
            const slice = $.let(Slice.bindRecords("spec.color.copies", { step: { source: Data.bindPaged(copies.copySteps, { indexes: COPIES as never }), range: "start" } } as never));
            return Plan.Payload({
                axis: Plan.axis({ window: { min: week[0].value, max: week[1].value }, resolution: "day" }),
                slice: { slice: slice as never }, data: machines,
                series: [Plan.series.kinds(copies.CopyMachine, "what", { press: { title: "Presses", label: (press) => press.name }, crew: { title: "Crews", label: (crew) => crew.name } })],
                events: stepKinds(steps, { entries, source: "step", color: color() }),
            } as never);
        });
        const fromCopies = East.compile(program, platform)().events;
        const handle = recordHandle(DictType(StringType, CopyStep), new SortedMap([...held], byText) as never, "plan_copy_steps");
        const whole = ["run", "setup", "shift"].map((slot) => built(ArrayType(ColoringType), ($) => {
            const kinds = stepKinds($.let(handle()), { color: color() }) as unknown as Record<string, { buildPlan(slot: string): { colorings: ExprType<ArrayType<typeof ColoringType>> } }>;
            return kinds[slot]!.buildPlan(slot).colorings as never;
        }));
        assert.deepEqual(fromCopies.map(({ key }) => key), ["run", "setup", "shift"]);
        const drafts = new SortedMap(scheduled.map(([key, step]) => [key, encodeBeast2For(Editing.Types.DraftField(CopyStep))(variant("value", step))] as const) as never, byText);
        fromCopies.forEach((kind, i) => {
            assert.ok(equalFor(ArrayType(ColoringType))(kind.colorings, whole[i]!), kind.key);
            const own = new SortedMap<string, Colors>(scheduled.filter(([, step]) => step.kind.type === kind.key).map(([key, step]) => [key, [
                named(step.on.type), named(step.kind.type), number(step.start.type === "some" ? step.start.value.getUTCHours() : NaN),
                step.kind.type === "run" ? said("A run") : NOTHING,
            ]]), byText);
            assert.ok(own.size > 0, kind.key);
            for (const given of [new SortedMap<string, Uint8Array>([], byText), drafts]) {
                same(colorsIn(kind.planItems(...week, given as never, variant("rows", "tiles"))), own, kind.key);
            }
        });
    });

    test("a colouring by a field the copies leave out is refused in the Plan's name", () => {
        assert.throws(() => planOf({ operator: Color.category(CopyStep, "operator", { values: ["Ada"] }) }), {
            message: "Plan: color 'operator' reads a field the copy does not hold — the copy the series index \"plan_copy_step_tiles_by_machine_week\" holds of each event " +
                "(on, start, end, state, kind) has no \"operator\": give it \"operator\" in the index's `value`, as the row holds it",
        });
    });
});

// ============================================================================
// Kinds together
// ============================================================================

describe("kinds cut from one record (#1769)", () => {
    const Step = StructType({ title: StringType, start: DateTimeType, end: DateTimeType, customer: StringType, hours: FloatType, sort: VariantType({ run: NullType, setup: NullType }) });
    const step = (customer: string, hours: number, sort: "run" | "setup"): ValueTypeOf<typeof Step> => ({ title: "", start: day(8), end: day(9), customer, hours, sort: variant(sort, null) });
    const steps = recordHandle(DictType(StringType, Step), new SortedMap([
        ["S-1", step("Festival", 2.0, "run")], ["S-2", step("City Arts", 8.0, "setup")], ["S-3", step("North Market", 5.0, "run")],
    ], byText), "spec_color_steps");
    const kinds = (shared: object, setup: object = {}) => ["run", "setup"].map((slot) => built(ArrayType(ColoringType), ($) => {
        const kind = { icon: "print", title: "title", start: "start", end: "end" };
        const cut = Schedule.events.kinds($.let(steps()) as never, "sort", { run: { ...kind, name: "Run" }, setup: { ...kind, name: "Setup", ...setup } } as never, shared as never) as unknown as
            Record<string, { buildPlan(slot: string): { colorings: ExprType<ArrayType<typeof ColoringType>> } }>;
        return cut[slot]!.buildPlan(slot).colorings as never;
    }));

    test("each has every case's values and ends, so one customer has one colour across them", () => {
        const [run, setup] = kinds({ color: { customer: Color.category(Step, "customer"), hours: Color.range(Step, "hours") } });
        assert.ok(equalFor(ArrayType(ColoringType))(run!, setup!));
        const [customer, hours] = run!;
        assert.deepEqual(customer!.by.type === "category" ? customer!.by.value.values.map(({ value }) => value) : [], printed("City Arts", "Festival", "North Market"));
        assert.deepEqual(hours!.by.type === "range" ? [hours!.by.value.min, hours!.by.value.max] : [], [some(2), some(8)]);
    });

    test("a case's own list stands over the shared one", () => {
        const [run, setup] = kinds({ color: { customer: Color.category(Step, "customer") } }, { color: { hours: Color.range(Step, "hours") } });
        assert.deepEqual([run!.map(({ key }) => key), setup!.map(({ key }) => key)], [["customer"], ["hours"]]);
    });
});

/** A Calendar of the jobs, its kinds by slot. */
const calendarOf = (kinds: Record<string, object>, initialColor?: string) => built(CalendarPayloadType, ($) => createCalendarPayload({
    events: Object.fromEntries(Object.entries(kinds).map(([slot, color]) => [slot, kindOf($, { color })])), ...(initialColor === undefined ? {} : { initialColor }),
} as never) as never);

describe("a builder's `initialColor`, and a name two of its kinds share", () => {
    test("a Calendar carries the one it starts with, and none where it names none", () => {
        assert.ok(equalFor(OptionType(StringType))(calendarOf({ job: COLOR() }, "hours").initialColor, some("hours")));
        assert.equal(calendarOf({ job: COLOR() }).initialColor.type, "none");
    });

    test("one name over two kinds is carried by both, each with its own values, where the one helper made them over one type", () => {
        const payload = calendarOf({ job: { by: Color.category(Work, "customer") }, service: { by: Color.category(Work, "place") } }, "by");
        assert.deepEqual(payload.events.map((kind) => kind.colorings.map(({ key, field }) => [key, field.type === "some" ? field.value : undefined])), [[["by", "customer"]], [["by", "place"]]]);
    });

    test("else, and for a name none of its kinds lists, each builder is refused in its own name", () => {
        assert.throws(() => calendarOf({ job: { by: Color.category(Work, "customer") }, service: { by: Color.range(Work, "hours") } }),
            { message: "Calendar: color 'by' is a category of text on 'job' and a range on 'service' — give one another name" });
        assert.throws(() => calendarOf({ job: COLOR() }, "hour"), { message: "Calendar: initialColor 'hour' is none of its colourings (customer, code, hours, limits)" });
        assert.throws(() => calendarOf({ job: {} }, "hour"), { message: "Calendar: initialColor 'hour' is none of its colourings (none)" });
        const plan = (initialColor: string) => built(PlanPayloadType, ($) => Plan.Payload({
            axis: Plan.axis({ window: { min: day(0), max: day(23) }, resolution: "day" }), data: $.const(PRESSES, DictType(StringType, Press)),
            series: [Plan.series.resources(Press, { key: "presses", title: "Presses", label: (press) => press.name })],
            events: { job: kindOf($, { resource: { field: "place", of: "presses" } }) }, initialColor,
        } as never) as never);
        assert.throws(() => plan("hour"), { message: "Plan: initialColor 'hour' is none of its colourings (customer, code, hours, limits)" });
        assert.throws(() => rosterOf("hour"), { message: "Roster: initialColor 'hour' is none of its colourings (customer, code, hours, limits)" });
        assert.throws(() => boardOf({ initialColor: "hour" }), { message: "Allocation: initialColor 'hour' is none of its colourings (customer, code, hours, limits, spec)" });
    });

    test("and whether its colours are the app's alone: not, unless it says so, and as data says it", () => {
        const locked = (colorReadOnly?: unknown) => built(CalendarPayloadType, ($) => createCalendarPayload({
            events: { job: kindOf($, { color: COLOR() }) }, ...(colorReadOnly === undefined ? {} : { colorReadOnly: typeof colorReadOnly === "function" ? colorReadOnly($) : colorReadOnly }),
        } as never) as never).colorReadOnly;
        assert.deepEqual([locked(), locked(true), locked(($: BlockBuilder<EastType>) => $.const(2n, IntegerType).greater(1n))], [false, true, true]);
    });

    test("a Roster and an Allocation carry theirs", () => {
        assert.ok(equalFor(OptionType(StringType))(rosterOf("customer").initialColor, some("customer")));
        assert.ok(equalFor(OptionType(StringType))(boardOf({ initialColor: "limits" }).initialColor, some("limits")));
    });
});

/** A Roster of the jobs as duties. */
function rosterOf(initialColor: string): ValueTypeOf<typeof RosterPayloadType> {
    const Named = StructType({ name: StringType });
    return built(RosterPayloadType, ($) => {
        const people = $.const(new SortedMap([["P-1", { name: "Ada" }]], byText), DictType(StringType, Named));
        const teams = $.const(new SortedMap([["north", { name: "North" }]], byText), DictType(StringType, Named));
        const shifts = $.const(new SortedMap([["early", { name: "Early" }]], byText), DictType(StringType, Named));
        return createRosterPayload({
            events: { duty: kindOf($, ROSTER) },
            resources: { people: Schedule.resources(people, { name: "People", icon: "user", label: (row) => row.name, group: () => "north" }) },
            shifts: Roster.shifts(shifts, { label: (row) => row.name, code: () => "E", start: () => ({ hour: 6n, minute: 0n }), hours: () => 8.0 }),
            groups: Roster.groups(teams, { label: (row) => row.name }), initialColor,
        } as never) as never;
    });
}

// ============================================================================
// An Allocation's requests
// ============================================================================

const Load = StructType({ code: StringType, spec: StringType, m3: FloatType, weight: StringType });
const LOADS = new SortedMap<string, ValueTypeOf<typeof Load>>([
    ["L-1", { code: "LD-1", spec: "R2", m3: 12.0, weight: "4" }], ["L-2", { code: "LD-2", spec: "MC12", m3: 20.0, weight: "heavy" }],
], byText);

/** A board of the jobs as bookings, over two loads. Its fit, one that reads no record the board edits, is asked of nothing. */
function boardOf(options: { initialColor?: string; color?: object }): ValueTypeOf<typeof AllocationPayloadType> {
    const Bay = StructType({ name: StringType });
    const handle = recordHandle(Works, WORKS, yard.minimalBookings.name);
    return built(AllocationPayloadType, ($) => {
        const bays = $.const(new SortedMap([["P-1", { name: "Bay 1" }]], byText), DictType(StringType, Bay));
        const loads = $.const(LOADS, DictType(StringType, Load));
        return createAllocationPayload({
            fit: $.let(Func.bind(yard.minimalFit)), events: { booking: kindOf($, ALLOCATION, handle) },
            resources: {
                bays: Schedule.resources(bays, { name: "Bays", icon: "warehouse", label: (row) => row.name }),
                kilns: Schedule.resources(bays, { name: "Kilns", icon: "fire", label: (row) => row.name, min: () => 0.0, max: () => 40.0 }),
            },
            requests: Allocation.requests(loads, {
                label: (load) => load.code, quantity: (load) => load.m3, hold: () => variant("days", 1.0),
                color: (options.color ?? { spec: Color.category(Load, "spec") }) as never,
            }),
            ...(options.initialColor === undefined ? {} : { initialColor: options.initialColor }),
        } as never) as never;
    });
}

describe("an Allocation's requests", () => {
    test("answer their own colourings by key, one that throws costing its request that answer alone, beside the requests and never in them", () => {
        const [kind] = boardOf({ color: {
            spec: Color.category(Load, "spec"), m3: Color.range(Load, "m3"), weight: Color.range(Load, (load) => load.weight.parse(FloatType), { min: 0, max: 10 }),
        } }).kinds;
        assert.deepEqual(kind!.requestColorings.map(({ key }) => key), ["spec", "m3", "weight"]);
        same(kind!.requestColors, new SortedMap<string, Colors>([
            ["L-1", [named("R2"), number(12), number(4)]], ["L-2", [named("MC12"), number(20), NOTHING]],
        ], byText));
        const [spec, m3] = kind!.requestColorings;
        assert.deepEqual(spec!.by.type === "category" ? spec!.by.value.values.map(({ value }) => value) : [], printed("MC12", "R2"), "the values every load holds");
        assert.deepEqual(m3!.by.type === "range" ? [m3!.by.value.min, m3!.by.value.max] : [], [some(12), some(20)]);
        assert.ok(kind!.requests.every((request) => !("colors" in request)));
        assert.deepEqual(kind!.booking.kind.colorings.map(({ key }) => key), ["customer", "code", "hours", "limits"], "the bookings' are their kind's");
    });

    test("with none listed, carry none", () => {
        const [kind] = boardOf({ color: {} }).kinds;
        assert.deepEqual([kind!.requestColorings.length, kind!.requestColors.size], [0, 0]);
    });

    test("share a name with the bookings as two kinds do, last", () => {
        assert.doesNotThrow(() => boardOf({ color: { customer: Color.category(Load, "spec") } }));
        assert.throws(() => boardOf({ color: { customer: Color.range(Load, "m3") } }),
            { message: "Allocation: color 'customer' is a category of text on 'booking' and a range on 'requests' — give one another name" });
    });
});

// ============================================================================
// A record read a page at a time
// ============================================================================

const paged = e3.record("color_builders_paged", DictType(StringType, StructType({
    title: StringType, press: StringType, start: DateTimeType, end: DateTimeType, customer: StringType, hours: FloatType, sheets: IntegerType,
})), {
    initial: new Map(),
    indexes: (index) => ({
        color_paged_by_time: index.interval({ from: "start", to: "end" }),
        color_paged_by_press_time: index.interval({ on: ["press"], from: "start", to: "end" }),
        color_paged_by_press: index.on(["press"]),
        color_paged_by_press_sheets_time: index.interval({ on: ["press", "sheets"], from: "start", to: "end" }),
        color_paged_by_press_sheets: index.on(["press", "sheets"]),
        color_paged_by_customer: index.on(["customer"]),
        color_paged_by_hours: index.on(["hours"]),
        color_paged_by_press_hours: index.on(["press", "hours"]),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
const Paged = paged.type.value;

/** The colourings of a Calendar over the paged record, its source listing `indexes`, scoped as the page is. */
const pagedOf = (color: object, indexes: readonly string[], scope?: object) => built(CalendarPayloadType, ($) => {
    const jobs = $.let(Record.bind(paged));
    const entries = $.let(Data.bindPaged(paged));
    const slice = Slice.bindRecords("spec.color.paged", { job: { source: Data.bindPaged(paged, { indexes: indexes as never }), range: "start", ...(scope === undefined ? {} : { scope }) } } as never);
    return createCalendarPayload({
        slice: { slice }, events: { job: Calendar.events(jobs, { name: "Job", icon: "print", title: "title", start: "start", end: "end", entries, color } as never) },
    } as never) as never;
}).events[0]!.colorings;

describe("a record read a page at a time", () => {
    test("a field a listed index starts with is left to the slice: the wire names it, and holds no values and no ends", () => {
        const [customer, hours] = pagedOf({ customer: Color.category(Paged, "customer"), hours: Color.range(Paged, "hours") },
            ["color_paged_by_time", "color_paged_by_customer", "color_paged_by_hours"]);
        assert.ok(equalFor(ColoringType)(customer!, {
            key: "customer", label: "Customer", field: some("customer"), column: none,
            by: variant("category", { values: [], more: false, colors: new SortedMap([], byText) as never, unset: false }),
        }));
        assert.ok(equalFor(ColoringType)(hours!, {
            key: "hours", label: "Hours", field: some("hours"), column: none,
            by: variant("range", { min: none, max: none, middle: none, colors: [], format: none, unset: false, whole: false }),
        }));
    });

    test("what the app names is on the wire beside it, and the slice is asked for the rest alone", () => {
        const [hours] = pagedOf({ hours: Color.range(Paged, "hours", { min: 0 }) }, ["color_paged_by_time", "color_paged_by_hours"]);
        assert.deepEqual(hours!.by.type === "range" ? [hours!.by.value.min, hours!.by.value.max.type] : [], [some(0), "none"]);
    });

    test("with no such index it is refused, naming the one to list, or what to give", () => {
        assert.throws(() => pagedOf({ customer: Color.category(Paged, "customer") }, ["color_paged_by_time"]),
            { message: "Calendar: color 'customer' has no values — list an index that starts with 'customer' in Data.bindPaged's indexes, or give it values" });
        assert.throws(() => pagedOf({ hours: Color.range(Paged, "hours") }, ["color_paged_by_time", "color_paged_by_press_hours"]),
            { message: "Calendar: color 'hours' has no ends — list an index that starts with 'hours' in Data.bindPaged's indexes, or give it min and max" }, "one that only holds it does not start with it");
        assert.throws(() => pagedOf({ hours: Color.range(Paged, "hours", { max: 8 }) }, ["color_paged_by_time"]), /^Error: Calendar: color 'hours' has no ends — /);
        assert.throws(() => pagedOf({ twice: Color.range(Paged, (job) => job.hours.multiply(2.0)) }, ["color_paged_by_time", "color_paged_by_hours"]),
            { message: "Calendar: color 'twice' has no ends — give it min and max" }, "a function, whatever is listed");
        assert.doesNotThrow(() => pagedOf({ customer: Color.category(Paged, "customer", { colors: { Festival: "pink" } }), sheets: Color.range(Paged, "sheets", { min: 0, max: 10 }) }, ["color_paged_by_time"]));
    });

    test("on a scoped page the index starts with the scope's fields, and a field of the scope is the scope's own", () => {
        const scope = { press: ["P-1"] };
        const scoped = ["color_paged_by_press_time", "color_paged_by_press"];
        const [hours, press] = pagedOf({ hours: Color.range(Paged, "hours"), press: Color.category(Paged, "press") }, [...scoped, "color_paged_by_press_hours"], scope);
        assert.deepEqual([hours!.field, press!.field], [some("hours"), some("press")]);
        assert.throws(() => pagedOf({ hours: Color.range(Paged, "hours") }, scoped, scope), {
            message: "Calendar: color 'hours' has no ends — beside the scope ('press') it needs one index led by the scope's fields, then 'hours' — " +
                "by_press_hours: index.on([\"press\", \"hours\"]) among the record's indexes, listed in Data.bindPaged's indexes, or give it min and max",
        });
    });

    test("a field the page is scoped by needs no index: its values and its ends are the scope's, which the slice is asked for", () => {
        const needed = ["color_paged_by_press_time", "color_paged_by_press"];
        for (const press of [Color.category(Paged, "press"), Color.category(Paged, "press", { colors: { "P-1": "teal" } })]) {
            const [held] = pagedOf({ press }, needed, { press: ["P-1", "P-2"] });
            assert.deepEqual([held!.field, held!.by.type === "category" ? held!.by.value.values : undefined], [some("press"), []]);
        }
        // By two fields, a whole number among them: a range by it is the scope's too, whichever field is first.
        const scope = { press: ["P-1"], sheets: [500n, 4000n] };
        const [sheets, press] = pagedOf({ sheets: Color.range(Paged, "sheets"), press: Color.category(Paged, "press") }, ["color_paged_by_press_sheets_time", "color_paged_by_press_sheets"], scope);
        assert.deepEqual([sheets!.field, press!.field], [some("sheets"), some("press")]);
        assert.deepEqual(sheets!.by.type === "range" ? [sheets!.by.value.min.type, sheets!.by.value.max.type] : [], ["none", "none"]);
    });

    test("a kind read by day has no slice to ask: it is asked for the app's own alone", () => {
        const byDay = (color: object) => built(CalendarPayloadType, ($) => {
            const jobs = $.let(Record.bind(windows.planWindowJobs));
            return createCalendarPayload({ events: { job: Calendar.events(jobs, {
                name: "Print job", icon: "print", title: "title", start: "start", end: "end", entries: $.let(Data.bindPaged(windows.planWindowJobs)),
                window: $.let(Data.bindPaged(windows.planWindowJobs, { index: "plan_window_jobs_by_day", join: true })),
                backlogWindow: $.let(Data.bindPaged(windows.planWindowJobs, { index: "plan_window_jobs_unscheduled", join: true })), color,
            } as never) } } as never) as never;
        });
        assert.throws(() => byDay({ sheets: Color.range(PrintJob, "sheets") }), { message: "Calendar: color 'sheets' has no ends — give it min and max" });
        assert.throws(() => byDay({ customer: Color.category(PrintJob, "customer") }), { message: "Calendar: color 'customer' has no values — give it values" });
        assert.doesNotThrow(() => byDay({ sheets: Color.range(PrintJob, "sheets", { min: 0, max: 200000 }), stock: Color.category(PrintJob, "stock") }));
    });
});
