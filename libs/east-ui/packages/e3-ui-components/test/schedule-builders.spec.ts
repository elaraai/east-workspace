/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Schedule's declarations for the builders that write the app's own records
 * (#1367, `Builder Interfaces Spec.md` §4) over Schedule's example records on
 * e3 itself (#1379): the Roster's and the Allocation's roles on
 * `Schedule.events`, read and written through a kind's `buildRoster` and
 * `buildAllocation`; an optional `title`; `Schedule.periods`, what a builder
 * publishes; a new row's own fields from the app's `values` (#1526), held
 * at build to the fields no role maps; and a row's answers to the ways its
 * kind lists to colour it, beside its roles (#2172). Each is built against the platform a UI task's preview
 * gives it, so the record it reads is e3's and an Apply commits through its
 * patch door; a record read a period at a time is paged by e3, its searches
 * and pages counted from the harness's request log, and never read whole
 * (B14).
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { ArrayType, DateTimeType, East, OptionType, SetType, SortedMap, SortedSet, StringType, StructType, compareFor, decodeBeast2For, encodeBeast2For, equalFor, fromEastTypeValue, isTypeEqual, none, printFor, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Editing } from "@elaraai/east-ui/internal";
import { Color, Data, ItemColorsType, Record, Schedule } from "@elaraai/e3-ui/internal";
import { datasetGetStatus } from "@elaraai/e3-api-client";
import * as sx from "@elaraai/e3-ui/examples/schedule/schedule";
import type { E3Request } from "../src/e3-web.test-utils.js";
import { asTimeInstant } from "../src/shared/schedule/instant.js";
import { e3Spec } from "./fixtures/e3.js";

const h = e3Spec({ "schedule/schedule": sx });

/** An instant as its author writes it: UTC, with its zone. */
const at = (text: string): Date => new Date(text);
const byString = compareFor(StringType), byDate = compareFor(DateTimeType);

type RosterKind = ValueTypeOf<typeof Schedule.Types.RosterKind>;
type AllocationKind = ValueTypeOf<typeof Schedule.Types.AllocationKind>;
type Periods = ValueTypeOf<typeof Schedule.Types.PeriodsKind>;
type Kind = ValueTypeOf<typeof Schedule.Types.Kind>;

const encodeDuty = encodeBeast2For(sx.ScheduleDuty);
const decodeDuty = decodeBeast2For(sx.ScheduleDuty);
const dutyEqual = equalFor(sx.ScheduleDuty);
const encodeBooking = encodeBeast2For(sx.ScheduleBooking);
const decodeBooking = decodeBeast2For(sx.ScheduleBooking);
const bookingEqual = equalFor(sx.ScheduleBooking);
const encodeWeek = encodeBeast2For(sx.ScheduleWeek);
const decodeWeek = decodeBeast2For(sx.ScheduleWeek);
const weekEqual = equalFor(sx.ScheduleWeek);
const rosterRolesEqual = equalFor(Schedule.Types.RosterRoles);
const allocationRolesEqual = equalFor(Schedule.Types.AllocationRoles);
/** The roles the yard maps no field to: its bookings have no end, and each allocation starts as its booking does. */
const ENDLESS = { end: none, lands: new SortedMap<string, Date>([], byString), amounts: new SortedMap<Date, number>([], byDate) };
const statusEqual = equalFor(Schedule.Types.PeriodStatus);
const colorsEqual = equalFor(ItemColorsType);
/** What a row answers a colouring by one of its text fields: the field's `.east` text, or none. */
const named = (text: string) => variant("String", printFor(StringType)(text));

/** The warehouse's duty kind, every one of the Roster's roles mapped, its hours less the unpaid break. */
const dutyProgram = East.function([], Schedule.Types.RosterKind, ($) => {
    const duties = $.let(Record.bind(sx.scheduleDuties, ["patch"]));
    return Schedule.events(duties, {
        name: "Duty", icon: "user-clock",
        start: "start", end: "end", resource: { field: "who", of: { staff: "people", agency: "agencies" } },
        shift: "shift", group: "team", position: "role", activity: "task",
        hours: (d) => d.start.durationMinutes(d.end).subtract(d.unpaidBreak).divide(60.0),
    }).buildRoster("duty");
});

/** The warehouse's duty kind with the app's `values`: a new duty's break by its hours, its cost centre by its team, and the pattern that made it. */
const valuesProgram = East.function([], Schedule.Types.RosterKind, ($) => {
    const duties = $.let(Record.bind(sx.scheduleDuties, ["patch"]));
    return Schedule.events(duties, {
        name: "Duty", icon: "user-clock",
        start: "start", end: "end", resource: { field: "who", of: { staff: "people", agency: "agencies" } },
        shift: "shift", group: "team", position: "role", activity: "task",
        values: (d) => ({
            unpaidBreak: d.hours.greaterThan(6.0).ifElse(() => 30.0, () => 0.0),
            costCentre: d.group.match({ some: (_$, team) => East.str`CC-${team}`, none: () => "" }),
            note: d.pattern.match({ some: (_$, key) => East.str`pattern ${key}`, none: () => "" }),
        }),
    }).buildRoster("duty");
});

/**
 * A duty kind whose group is an Option field (#1548), its `none` a duty in no group yet: the duty's task here, which no
 * other role maps, the team left to the row.
 */
const looseProgram = East.function([], Schedule.Types.RosterKind, ($) => {
    const duties = $.let(Record.bind(sx.scheduleDuties, ["patch"]));
    return Schedule.events(duties, {
        name: "Duty", icon: "user-clock",
        start: "start", end: "end", resource: { field: "who", of: { staff: "people", agency: "agencies" } },
        shift: "shift", group: "task",
    }).buildRoster("duty");
});

/** A duty kind its app colours by its team, by its task, which a duty may lack, and by its unpaid break. */
const colorDutyProgram = East.function([], Schedule.Types.RosterKind, ($) => {
    const duties = $.let(Record.bind(sx.scheduleDuties, ["patch"]));
    return Schedule.events(duties, {
        name: "Duty", icon: "user-clock", start: "start", end: "end", resource: { field: "who", of: { staff: "people", agency: "agencies" } }, shift: "shift", group: "team",
        color: {
            team: Color.category(sx.ScheduleDuty, "team"), task: Color.category(sx.ScheduleDuty, "task"),
            rest: Color.range(sx.ScheduleDuty, "unpaidBreak", { min: 0, max: 60 }),
        },
    }).buildRoster("duty");
});

/** A duty kind with only the Roster's required roles: no title, no position, no activity, no hours accessor. */
const plainProgram = East.function([], Schedule.Types.RosterKind, ($) => {
    const duties = $.let(Record.bind(sx.schedulePlainDuties, ["patch"]));
    return Schedule.events(duties, {
        name: "Duty", icon: "user-clock", start: "start", end: "end", resource: { field: "person", of: "people" }, shift: "shift", group: "team",
    }).buildRoster("duty");
});

/** The yard's booking kind, every one of the Allocation's roles mapped. */
const bookingProgram = East.function([], Schedule.Types.AllocationKind, ($) => {
    const bookings = $.let(Record.bind(sx.scheduleBookings, ["patch"]));
    return Schedule.events(bookings, {
        name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, request: "load",
        quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
    }).buildAllocation("booking");
});

/** A booking kind its app colours by its bay, by its kind, which a booking may lack, and by its quantity. */
const colorBookingProgram = East.function([], Schedule.Types.AllocationKind, ($) => {
    const bookings = $.let(Record.bind(sx.scheduleBookings, ["patch"]));
    return Schedule.events(bookings, {
        name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, request: "load",
        quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
        color: {
            bay: Color.category(sx.ScheduleBooking, "bay"), spec: Color.category(sx.ScheduleBooking, "spec"),
            quantity: Color.range(sx.ScheduleBooking, "m3", { min: 0, max: 50 }),
        },
    }).buildAllocation("booking");
});

/** The warehouse's weeks: its status mapped, and the proposals each dismissed. */
const weekProgram = East.function([], Schedule.Types.PeriodsKind, ($) => {
    const weeks = $.let(Record.bind(sx.scheduleWeeks, ["patch"]));
    return Schedule.periods(weeks, { every: "week", status: { field: "state", draft: "open", published: "issued" }, dismissed: "dismissed" }).build();
});

/** The yard's days: a published case holding nothing, and no dismissals. */
const dayProgram = East.function([], Schedule.Types.PeriodsKind, ($) => {
    const days = $.let(Record.bind(sx.scheduleDays, ["patch"]));
    return Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" } }).build();
});

/** A Roster's duty kind built over e3, as a UI task's preview builds it. */
async function builtRoster(program: typeof dutyProgram): Promise<RosterKind> {
    const { platform } = await h.platform(program);
    return East.compile(program, platform)();
}
/** An Allocation's booking kind built over e3. */
async function builtAllocation(program: typeof bookingProgram): Promise<AllocationKind> {
    const { platform } = await h.platform(program);
    return East.compile(program, platform)();
}
/** A builder's periods built over e3. */
async function builtPeriods(program: typeof weekProgram): Promise<Periods> {
    const { platform } = await h.platform(program);
    return East.compile(program, platform)();
}
/** A duty as e3 holds it. */
const duty = async (key: string) => (await h.read(sx.scheduleDuties)).get(key)!;
/** A week as e3 holds it, by its start. */
const week = async (start: string) => (await h.read(sx.scheduleWeeks)).get(at(start))!;

// ============================================================================
// The Roster's roles
// ============================================================================

describe("Schedule.events — the Roster's roles (buildRoster)", () => {
    test("reads a duty's roles: its times, its person or agency, its shift and group, its position, its activity and its hours", async () => {
        const dutyKind = await builtRoster(dutyProgram);
        const [D1, D2] = [await duty("d1"), await duty("d2")];
        assert.ok(rosterRolesEqual(dutyKind.read(encodeDuty(D1), "d1").roles, {
            start: D1.start, end: D1.end, resource: some({ kind: "people", key: "w-01" }),
            shift: "early", group: some("inbound"), position: some("lead"), activity: some("unloading"), hours: 9.5,
        }));
        const agency = dutyKind.read(encodeDuty(D2), "d2").roles;
        assert.ok(equalFor(OptionType(Schedule.Types.ResourceRef))(agency.resource, some({ kind: "agencies", key: "a-1" })), "an agency's request, by the variant's case");
        assert.equal(agency.hours, 8, "the hours accessor reads the row");
        assert.deepEqual([dutyKind.roles.position, dutyKind.roles.activity], [some("role"), some("task")]);
    });

    test("writes a duty's roles, and every other field of the row reads back as it was (B1)", async () => {
        const dutyKind = await builtRoster(dutyProgram);
        const D1 = await duty("d1");
        const moved = dutyKind.write(encodeDuty(D1), {
            start: at("2027-03-08T14:00:00Z"), end: at("2027-03-08T22:00:00Z"), resource: some({ kind: "agencies", key: "a-2" }),
            shift: "late", group: some("picking"), position: some("crew"), activity: none, hours: 0,
        });
        if (moved.type !== "some") assert.fail("expected the duty written");
        assert.ok(dutyEqual(decodeDuty(moved.value), {
            ...D1, who: variant("agency", "a-2"), start: at("2027-03-08T14:00:00Z"), end: at("2027-03-08T22:00:00Z"),
            shift: "late", team: "picking", role: "crew", task: none,
        }), "the unpaid break, the cost centre and the note are the row's own");
        assert.equal(dutyKind.write(encodeDuty(D1), { ...dutyKind.read(encodeDuty(D1), "d1").roles, resource: some({ kind: "machines", key: "m1" }) }).type, "none",
            "a resource of a kind the duty kind does not take is refused");
    });

    test("a group of an Option field (#1548): `some` for a duty in a group and `none` for one in no group yet, each written as the field holds it; a String group refuses `none`", async () => {
        const looseKind = await builtRoster(looseProgram);
        assert.equal(looseKind.roles.noGroup, true);
        const D1 = await duty("d1");
        const { roles } = looseKind.read(encodeDuty(D1), "d1");
        assert.ok(equalFor(OptionType(StringType))(roles.group, D1.task), "the field as the row holds it");
        const unplaced = looseKind.write(encodeDuty(D1), { ...roles, group: none });
        if (unplaced.type !== "some") assert.fail("expected the duty written in no group");
        assert.ok(dutyEqual(decodeDuty(unplaced.value), { ...D1, task: none }), "in no group: none, every other field the row's own");
        const placed = looseKind.write(unplaced.value, { ...looseKind.read(unplaced.value, "d1").roles, group: some("picking") });
        if (placed.type !== "some") assert.fail("expected the duty placed");
        assert.ok(dutyEqual(decodeDuty(placed.value), { ...D1, task: some("picking") }), "placed in a group");
        const created = looseKind.create({ ...roles, group: none, pattern: none });
        if (created.type !== "some") assert.fail("expected a duty created in no group");
        assert.ok(equalFor(OptionType(StringType))(decodeDuty(created.value).task, none));
        // A kind whose group is a String field holds every duty in a group: a write or a new duty in none is refused.
        const dutyKind = await builtRoster(dutyProgram);
        assert.equal(dutyKind.roles.noGroup, false);
        const held = dutyKind.read(encodeDuty(D1), "d1").roles;
        assert.equal(dutyKind.write(encodeDuty(D1), { ...held, group: none }).type, "none");
        assert.equal(dutyKind.create({ ...held, group: none, pattern: none }).type, "none");
    });

    test("creates a new duty from its roles: every other field its type's default", async () => {
        const created = (await builtRoster(dutyProgram)).create({
            start: at("2027-03-10T06:00:00Z"), end: at("2027-03-10T14:00:00Z"), resource: some({ kind: "people", key: "w-03" }),
            shift: "early", group: some("inbound"), position: some("crew"), activity: none, hours: 0, pattern: none,
        });
        if (created.type !== "some") assert.fail("expected the duty created");
        assert.ok(dutyEqual(decodeDuty(created.value), {
            who: variant("staff", "w-03"), start: at("2027-03-10T06:00:00Z"), end: at("2027-03-10T14:00:00Z"),
            shift: "early", team: "inbound", role: "crew", task: none, unpaidBreak: 0, costCentre: "", note: "",
        }));
    });

    test("a new duty's own fields are the kind's `values` of it: its roles and the pattern whose day made it, its roles written over them (#1526)", async () => {
        const dutyKind = await builtRoster(valuesProgram);
        const created = dutyKind.create({
            start: at("2027-03-10T06:00:00Z"), end: at("2027-03-10T14:00:00Z"), resource: some({ kind: "people", key: "w-03" }),
            shift: "early", group: some("inbound"), position: some("crew"), activity: none, hours: 8, pattern: none,
        });
        if (created.type !== "some") assert.fail("expected the duty created");
        assert.ok(dutyEqual(decodeDuty(created.value), {
            who: variant("staff", "w-03"), start: at("2027-03-10T06:00:00Z"), end: at("2027-03-10T14:00:00Z"),
            shift: "early", team: "inbound", role: "crew", task: none, unpaidBreak: 30, costCentre: "CC-inbound", note: "",
        }), "an eight-hour duty's break, and its team's cost centre");
        const patterned = dutyKind.create({
            start: at("2027-03-11T14:00:00Z"), end: at("2027-03-11T18:00:00Z"), resource: some({ kind: "people", key: "w-03" }),
            shift: "late", group: some("dispatch"), position: none, activity: none, hours: 4, pattern: some("late-4"),
        });
        if (patterned.type !== "some") assert.fail("expected the duty created");
        assert.ok(dutyEqual(decodeDuty(patterned.value), {
            who: variant("staff", "w-03"), start: at("2027-03-11T14:00:00Z"), end: at("2027-03-11T18:00:00Z"),
            shift: "late", team: "dispatch", role: "", task: none, unpaidBreak: 0, costCentre: "CC-dispatch", note: "pattern late-4",
        }), "a pattern's four-hour duty: no break, and the pattern named; a duty holding no position keeps the field's default");
        // A stored duty is written by its roles alone: its own fields are its own, whatever `values` gives a new one.
        const D1 = await duty("d1");
        const moved = dutyKind.write(encodeDuty(D1), { ...dutyKind.read(encodeDuty(D1), "d1").roles, shift: "late" });
        if (moved.type !== "some") assert.fail("expected the duty written");
        assert.ok(dutyEqual(decodeDuty(moved.value), { ...D1, shift: "late" }));
    });

    test("refuses at build a `values` giving other fields than the ones no role maps, or one of another type, naming it (#1526)", () => {
        const refused = (values: unknown) => East.function([], Schedule.Types.RosterKind, ($) => {
            const duties = $.let(Record.bind(sx.scheduleDuties, ["patch"]));
            return Schedule.events(duties, {
                name: "Duty", icon: "user-clock", start: "start", end: "end", resource: { field: "who", of: { staff: "people", agency: "agencies" } },
                shift: "shift", group: "team", position: "role", activity: "task", values: values as never,
            }).buildRoster("duty");
        });
        assert.throws(() => refused(() => ({ unpaidBreak: 0.0, costCentre: "" })),
            /Schedule\.events: "Duty": `values` gives every one of a new row's own fields \(unpaidBreak, costCentre, note\) — and it leaves out "note"/);
        assert.throws(() => refused(() => ({ unpaidBreak: 0.0, costCentre: "", note: "", shift: "late" })),
            /`values` gives "shift", which the builder writes itself — it gives a new row's own fields \(unpaidBreak, costCentre, note\)/);
        assert.throws(() => refused(() => ({ unpaidBreak: 0.0, costCentre: "", note: "", agreed: true })), /`values` gives "agreed", a field the row does not have/);
        assert.throws(() => refused(() => ({ unpaidBreak: 0.0, costCentre: "", note: 1.0 })), /`values` gives "note" \.Float — and the row's "note" holds \.String/);
        assert.throws(() => refused("CC-10"), /`values` is a function giving a new row's own fields \(unpaidBreak, costCentre, note\)/);
        // Written in any order, the fields are the row's.
        assert.doesNotThrow(() => refused(() => ({ note: "", costCentre: "", unpaidBreak: 0.0 })));
    });

    test("a kind without the optional roles reads none for them, and counts a duty's length in hours", async () => {
        const plainKind = await builtRoster(plainProgram);
        const rows = plainKind.rows(at("2027-03-07T00:00:00Z"), at("2027-03-14T00:00:00Z"));
        if (rows.type !== "some") assert.fail("expected the rows");
        const roles = rows.value.get("p1")!.roles;
        assert.deepEqual([roles.position.type, roles.activity.type, roles.hours], ["none", "none", 8]);
        assert.deepEqual([plainKind.roles.position, plainKind.roles.activity], [none, none]);
    });

    test("reads the rows overlapping [from, to) by key, each its roles beside its row, from a record no source narrows", async () => {
        const dutyKind = await builtRoster(dutyProgram);
        const D1 = await duty("d1");
        const rows = dutyKind.rows(at("2027-03-07T00:00:00Z"), at("2027-03-14T00:00:00Z"));
        if (rows.type !== "some") assert.fail("expected the rows");
        assert.deepEqual([...rows.value.keys()], ["d1", "d2"], "d3 is a later week's");
        const d1 = rows.value.get("d1")!;
        assert.ok(dutyEqual(decodeDuty(d1.row), D1));
        assert.ok(rosterRolesEqual(d1.roles, dutyKind.read(encodeDuty(D1), "d1").roles), "the pass that reads the row reads its roles as `read` does");
        assert.ok(isTypeEqual(fromEastTypeValue(dutyKind.rowType), sx.ScheduleDuty));
    });

    test("answers each way its kind lists to colour a duty, in order, beside its roles: a drafted row as the stored one, and none for a kind that lists none (#2172)", async () => {
        const colored = await builtRoster(colorDutyProgram);
        assert.deepEqual(colored.kind.colorings.map(({ key }) => key), ["team", "task", "rest"]);
        const answers = (row: ValueTypeOf<typeof sx.ScheduleDuty>) =>
            [named(row.team), row.task.type === "some" ? named(row.task.value) : variant("Null", null), variant("Float", row.unpaidBreak)];
        const rows = colored.rows(at("2027-03-07T00:00:00Z"), at("2027-03-14T00:00:00Z"));
        if (rows.type !== "some") assert.fail("expected the rows");
        for (const key of ["d1", "d2"]) assert.ok(colorsEqual(rows.value.get(key)!.colors, answers(await duty(key))), key);
        const draft = { ...await duty("d1"), team: "picking", task: none, unpaidBreak: 45 };
        assert.ok(colorsEqual(colored.read(encodeDuty(draft), "d1").colors, answers(draft)), "a duty as it is drafted");
        const plain = await builtRoster(dutyProgram);
        const plainRows = plain.rows(at("2027-03-07T00:00:00Z"), at("2027-03-14T00:00:00Z"));
        if (plainRows.type !== "some") assert.fail("expected the rows");
        assert.deepEqual([plain.kind.colorings, plain.read(encodeDuty(draft), "d1").colors, plainRows.value.get("d1")!.colors], [[], [], []]);
    });

    test("carries the kind's session over the record: its patch door, and its form over the fields no role writes", async () => {
        const dutyKind = await builtRoster(dutyProgram);
        assert.equal(dutyKind.kind.editing.sourceId, "schedule_duties");
        assert.deepEqual(dutyKind.kind.fields.map((f) => f.path.join(".")), ["unpaidBreak", "costCentre", "note"]);
    });
});

// ============================================================================
// The Allocation's roles
// ============================================================================

describe("Schedule.events — the Allocation's roles (buildAllocation)", () => {
    const booking = async () => (await h.read(sx.scheduleBookings)).get("3103")!;

    test("reads a booking's roles: its time, lane, request, quantity, allocations, hold and kind", async () => {
        const bookingKind = await builtAllocation(bookingProgram);
        const B1 = await booking();
        assert.ok(allocationRolesEqual(bookingKind.read(encodeBooking(B1)).roles, {
            at: B1.at, lane: "B-1", request: some("LD-2203"), quantity: 24, allocations: new SortedMap([["K-109", 24]], byString),
            hold: variant("days", 9), kind: some("MC14"), ...ENDLESS,
        }));
        assert.deepEqual([bookingKind.lanes, bookingKind.allocations, bookingKind.kinded], ["bays", "kilns", true]);
        assert.ok(equalFor(OptionType(StringType))(bookingKind.unit, some("m³")), "the quantity's unit, its role's");
    });

    test("writes a booking's roles, and the yard's own fields read back as they were (B1)", async () => {
        const bookingKind = await builtAllocation(bookingProgram);
        const B1 = await booking();
        const moved = bookingKind.write(encodeBooking(B1), {
            at: at("2027-05-11T06:35:00Z"), lane: "B-2", request: some("LD-2203"), quantity: 24,
            allocations: new SortedMap([["K-109", 12], ["K-110", 12]], byString), hold: variant("days", 9), kind: some("MC14"), ...ENDLESS,
        });
        assert.ok(bookingEqual(decodeBooking(moved), { ...B1, bay: "B-2", at: at("2027-05-11T06:35:00Z"), kilns: new SortedMap([["K-109", 12], ["K-110", 12]], byString) }));
    });

    test("a reservation's own fields are the kind's `values` of it; a booking's own are its request's, or their defaults (#1526)", async () => {
        const program = East.function([], Schedule.Types.AllocationKind, ($) => {
            const bookings = $.let(Record.bind(sx.scheduleBookings, ["patch"]));
            return Schedule.events(bookings, {
                name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                values: (b) => ({ specMeasured: "unmeasured", instruction: some(East.str`Reserved in ${b.lane}`) }),
            }).buildAllocation("booking");
        });
        const bookingKind = await builtAllocation(program);
        const roles = { at: at("2027-05-11T00:15:00Z"), lane: "B-1", request: none, quantity: 0,
            allocations: new SortedMap([["K-109", 0]], byString), hold: variant("days", 0), kind: none, ...ENDLESS };
        assert.ok(bookingEqual(decodeBooking(bookingKind.create(roles, none)), {
            bay: "B-1", at: roles.at, load: none, m3: 0, kilns: roles.allocations, dryFor: variant("days", 0), spec: none,
            specMeasured: "unmeasured", instruction: some("Reserved in B-1"),
        }), "a reservation: the kind's values of it, its roles written over them");
        assert.ok(bookingEqual(decodeBooking(bookingKind.create({ ...roles, request: some("LD-2235"), quantity: 8 }, none)), {
            bay: "B-1", at: roles.at, load: some("LD-2235"), m3: 8, kilns: roles.allocations, dryFor: variant("days", 0), spec: none, specMeasured: "", instruction: none,
        }), "a booking booked from a request with no values: their defaults, never a reservation's");
        assert.throws(() => East.function([], Schedule.Types.AllocationKind, ($) => {
            const bookings = $.let(Record.bind(sx.scheduleBookings, ["patch"]));
            return Schedule.events(bookings, {
                name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                values: () => ({ specMeasured: "" }),
            }).buildAllocation("booking");
        }), /Schedule\.events: "Booking": `values` gives every one of a new row's own fields \(specMeasured, instruction\) — and it leaves out "instruction"/);
    });

    test("books a new booking from its roles and a request's values; a reservation's own fields are their type's default (B13)", async () => {
        const bookingKind = await builtAllocation(bookingProgram);
        const roles = { at: at("2027-05-11T00:15:00Z"), lane: "B-1", request: some("LD-2235"), quantity: 8,
            allocations: new SortedMap<string, number>([], byString), hold: variant("days", 9), kind: some("MC10"), ...ENDLESS };
        const Values = StructType({ specMeasured: StringType, instruction: OptionType(StringType) });
        const booked = bookingKind.create(roles, some(encodeBeast2For(Values)({ specMeasured: "MC10", instruction: some("Sticker every 600 mm") })));
        assert.ok(bookingEqual(decodeBooking(booked), {
            bay: "B-1", at: roles.at, load: some("LD-2235"), m3: 8, kilns: roles.allocations, dryFor: variant("days", 9), spec: some("MC10"),
            specMeasured: "MC10", instruction: some("Sticker every 600 mm"),
        }));
        const reserved = bookingKind.create({ ...roles, request: none, quantity: 0, kind: none }, none);
        assert.ok(bookingEqual(decodeBooking(reserved), {
            bay: "B-1", at: roles.at, load: none, m3: 0, kilns: roles.allocations, dryFor: variant("days", 9), spec: none, specMeasured: "", instruction: none,
        }));
    });

    test("names the fields no role maps: what a request's values give a new booking", async () => {
        const bookingKind = await builtAllocation(bookingProgram);
        assert.ok(isTypeEqual(fromEastTypeValue(bookingKind.values), StructType({ specMeasured: StringType, instruction: OptionType(StringType) })));
    });

    test("reads the bookings of [from, to) by their time, each its roles beside its row", async () => {
        const bookingKind = await builtAllocation(bookingProgram);
        const B1 = await booking();
        const rows = bookingKind.rows(at("2027-05-11T00:00:00Z"), at("2027-05-12T00:00:00Z"));
        if (rows.type !== "some") assert.fail("expected the rows");
        assert.deepEqual([...rows.value.keys()], ["3103"]);
        const read = rows.value.get("3103")!;
        assert.ok(bookingEqual(decodeBooking(read.row), B1));
        assert.ok(allocationRolesEqual(read.roles, bookingKind.read(encodeBooking(B1)).roles));
        const none_ = bookingKind.rows(at("2027-05-12T00:00:00Z"), at("2027-05-13T00:00:00Z"));
        if (none_.type !== "some") assert.fail("expected the rows");
        assert.equal(none_.value.size, 0);
    });

    test("answers each way its kind lists to colour a booking, in order, beside its roles: a drafted row as the stored one, and none for a kind that lists none (#2172)", async () => {
        const colored = await builtAllocation(colorBookingProgram);
        assert.deepEqual(colored.kind.colorings.map(({ key }) => key), ["bay", "spec", "quantity"]);
        const answers = (row: ValueTypeOf<typeof sx.ScheduleBooking>) =>
            [named(row.bay), row.spec.type === "some" ? named(row.spec.value) : variant("Null", null), variant("Float", row.m3)];
        const day = [at("2027-05-11T00:00:00Z"), at("2027-05-12T00:00:00Z")] as const;
        const rows = colored.rows(...day);
        if (rows.type !== "some") assert.fail("expected the rows");
        const B1 = await booking();
        assert.ok(colorsEqual(rows.value.get("3103")!.colors, answers(B1)));
        const draft = { ...B1, bay: "B-2", spec: none, m3: 12 };
        assert.ok(colorsEqual(colored.read(encodeBooking(draft)).colors, answers(draft)), "a booking as it is drafted");
        const plain = await builtAllocation(bookingProgram);
        const plainRows = plain.rows(...day);
        if (plainRows.type !== "some") assert.fail("expected the rows");
        assert.deepEqual([plain.kind.colorings, plain.read(encodeBooking(draft)).colors, plainRows.value.get("3103")!.colors], [[], [], []]);
    });
});

// ============================================================================
// An event's title: optional (B3), a field or a function of its row (#1588)
// ============================================================================

describe("Schedule.events — `title`, optional (B3), a field of the row or a function of it (#1588)", () => {
    /** A kind with no title. */
    const untitled = East.function([], Schedule.Types.Kind, ($) => {
        const duties = $.let(Record.bind(sx.schedulePlainDuties, ["patch"]));
        return Schedule.events(duties, { name: "Duty", icon: "i", start: "start", end: "end" }).build("duty");
    });
    /** A kind built over e3, as a UI task's preview builds it. */
    async function built(program: typeof untitled): Promise<Kind> {
        const { platform } = await h.platform(program);
        return East.compile(program, platform)();
    }
    /** Each event of a kind overlapping [from, to), by its key and its title, as every view reads it. */
    async function titles(program: typeof untitled, from: string, to: string): Promise<(readonly [string, string])[]> {
        // No reader of the kind's cells names it: it reads its window (#1771).
        const items = (await built(program)).items(asTimeInstant(at(from)), asTimeInstant(at(to)), new SortedMap([], byString), variant("window", null));
        if (items.type !== "some") assert.fail("expected the items");
        return items.value.map((i) => [i.key, i.title] as const);
    }
    const MARCH_8 = ["2027-03-08T00:00:00Z", "2027-03-09T00:00:00Z"] as const;

    test("a kind with no title builds, its events titled with nothing", async () => {
        assert.deepEqual(await titles(untitled, ...MARCH_8), [["p1", ""]]);
    });

    test("a title from a variant's case: a function of the row, worked out for each event", async () => {
        const program = East.function([], Schedule.Types.Kind, ($) => {
            const shifts = $.let(Record.bind(sx.scheduleShifts, ["patch"]));
            return Schedule.events(shifts, {
                name: "Shift", icon: "i", start: "start", end: "end",
                title: (shift) => shift.status.match({ tentative: () => "To confirm", confirmed: () => "Confirmed", in_progress: () => "Running", done: () => "Finished" }),
            }).build("shift");
        });
        assert.deepEqual(await titles(program, "2026-10-01T00:00:00Z", "2026-10-02T00:00:00Z"), [["s1", "Confirmed"], ["s2", "To confirm"]]);
    });

    test("a title from two fields, the row's key beside them", async () => {
        const program = East.function([], Schedule.Types.Kind, ($) => {
            const duties = $.let(Record.bind(sx.schedulePlainDuties, ["patch"]));
            return Schedule.events(duties, { name: "Duty", icon: "i", start: "start", end: "end", title: (duty, key) => East.str`${key}: ${duty.team} · ${duty.shift}` }).build("duty");
        });
        assert.deepEqual(await titles(program, ...MARCH_8), [["p1", "p1: inbound · early"]]);
    });

    test("a function names no field: every field it reads stays in the form, and the inspector holds none as the title's", async () => {
        const program = East.function([], Schedule.Types.Kind, ($) => {
            const duties = $.let(Record.bind(sx.schedulePlainDuties, ["patch"]));
            return Schedule.events(duties, { name: "Duty", icon: "i", start: "start", end: "end", title: (duty) => duty.shift }).build("duty");
        });
        const kind = await built(program);
        assert.deepEqual(kind.fields.map((f) => f.path.join(".")), ["person", "shift", "team"]);
        assert.equal(kind.schedule.title, "");
        // A field is the form's no longer, and the inspector's title.
        const named = East.function([], Schedule.Types.Kind, ($) => {
            const duties = $.let(Record.bind(sx.schedulePlainDuties, ["patch"]));
            return Schedule.events(duties, { name: "Duty", icon: "i", start: "start", end: "end", title: "shift" }).build("duty");
        });
        const fielded = await built(named);
        assert.deepEqual(fielded.fields.map((f) => f.path.join(".")), ["person", "team"]);
        assert.equal(fielded.schedule.title, "shift");
    });

    test("a function returning another type is refused at build, naming what it returns", () => {
        assert.throws(() => East.function([], Schedule.Types.Kind, ($) => {
            const duties = $.let(Record.bind(sx.schedulePlainDuties, ["patch"]));
            return Schedule.events(duties, { name: "Duty", icon: "i", start: "start", end: "end", title: ((duty: { start: unknown }) => duty.start) as never }).build("duty");
        }), /Schedule\.events: "Duty": `title` returns a String, the event's title — and this one returns \.DateTime/);
    });
});

// ============================================================================
// Schedule.periods
// ============================================================================

describe("Schedule.periods — what a builder publishes", () => {
    const ISSUED = at("2027-03-12T08:30:00Z");

    test("reads each period's status: its draft case, its published case and when, or another case by its name", async () => {
        const [weekPeriods, dayPeriods] = [await builtPeriods(weekProgram), await builtPeriods(dayProgram)];
        assert.ok(statusEqual(weekPeriods.status(encodeWeek(await week("2027-03-14T00:00:00Z"))), variant("draft", null)));
        assert.ok(statusEqual(weekPeriods.status(encodeWeek(await week("2027-03-07T00:00:00Z"))), variant("published", { at: some(at("2027-03-05T09:00:00Z")) })));
        assert.ok(statusEqual(dayPeriods.status(encodeBeast2For(sx.ScheduleDay)({ state: variant("issued", null), notes: "" })), variant("published", { at: none })),
            "a published case holding nothing says no time");
        assert.ok(statusEqual(weekPeriods.status(encodeWeek(await week("2027-03-21T00:00:00Z"))), variant("other", "cancelled")));
        assert.equal(weekPeriods.every.type, "week");
        assert.equal(dayPeriods.every.type, "day");
    });

    test("publishes a period: its status the published case at the time given, its own fields as they were", async () => {
        const [weekPeriods, dayPeriods] = [await builtPeriods(weekProgram), await builtPeriods(dayProgram)];
        const draft = await week("2027-03-14T00:00:00Z");
        assert.ok(weekEqual(decodeWeek(weekPeriods.publish(at("2027-03-14T00:00:00Z"), some(encodeWeek({ ...draft, approver: some("Ops") })), ISSUED)),
            { ...draft, approver: some("Ops"), state: variant("issued", { at: ISSUED }) }));
        const days = decodeBeast2For(sx.ScheduleDay);
        assert.ok(equalFor(sx.ScheduleDay)(days(dayPeriods.publish(at("2027-05-11T00:00:00Z"),
            some(encodeBeast2For(sx.ScheduleDay)({ state: variant("draft", null), notes: "wet" })), ISSUED)),
            { state: variant("issued", null), notes: "wet" }), "a published case holding nothing");
    });

    test("creates a period's row when it has none: the published or the draft case, every other field its type's default", async () => {
        const weekPeriods = await builtPeriods(weekProgram);
        assert.ok(weekEqual(decodeWeek(weekPeriods.publish(at("2027-03-28T00:00:00Z"), none, ISSUED)),
            { state: variant("issued", { at: ISSUED }), dismissed: new SortedSet([], byString), approver: none }));
        assert.ok(weekEqual(decodeWeek(weekPeriods.dismiss(at("2027-03-28T00:00:00Z"), none, new SortedSet(["pr-7"], byString))),
            { state: variant("open", null), dismissed: new SortedSet(["pr-7"], byString), approver: none }));
    });

    test("a period's new row takes the periods' `values` of its start in every field but its status and its dismissals (#1526)", async () => {
        const program = East.function([], Schedule.Types.PeriodsKind, ($) => {
            const weeks = $.let(Record.bind(sx.scheduleWeeks, ["patch"]));
            return Schedule.periods(weeks, {
                every: "week", status: { field: "state", draft: "open", published: "issued" }, dismissed: "dismissed",
                values: (p) => ({ approver: some(East.str`Ops · ${East.print(p.start)}`) }),
            }).build();
        });
        const weekPeriods = await builtPeriods(program);
        const start = at("2027-03-28T00:00:00Z");
        const approver = some(`Ops · ${printFor(DateTimeType)(start)}`);
        assert.ok(weekEqual(decodeWeek(weekPeriods.publish(start, none, ISSUED)), { state: variant("issued", { at: ISSUED }), dismissed: new SortedSet([], byString), approver }));
        assert.ok(weekEqual(decodeWeek(weekPeriods.dismiss(start, none, new SortedSet(["pr-7"], byString))),
            { state: variant("open", null), dismissed: new SortedSet(["pr-7"], byString), approver }), "its status the draft case, its dismissals the set");
        const draft = await week("2027-03-14T00:00:00Z");
        assert.ok(weekEqual(decodeWeek(weekPeriods.publish(at("2027-03-14T00:00:00Z"), some(encodeWeek(draft)), ISSUED)), { ...draft, state: variant("issued", { at: ISSUED }) }),
            "a period with a row keeps its own fields");
        assert.throws(() => East.function([], Schedule.Types.PeriodsKind, ($) => {
            const weeks = $.let(Record.bind(sx.scheduleWeeks, ["patch"]));
            return Schedule.periods(weeks, {
                every: "week", status: { field: "state", draft: "open", published: "issued" }, dismissed: "dismissed",
                values: () => ({ approver: none, dismissed: East.value(new Set<string>(), SetType(StringType)) }) as never,
            }).build();
        }), /Schedule\.periods: `values` gives "dismissed", which the builder writes itself — it gives a new row's own fields \(approver\)/);
    });

    test("reads and writes the proposals a week dismissed; a builder with no `dismissed` has none to read", async () => {
        const [weekPeriods, dayPeriods] = [await builtPeriods(weekProgram), await builtPeriods(dayProgram)];
        const issued = await week("2027-03-07T00:00:00Z");
        assert.equal(weekPeriods.dismissible, true);
        assert.ok(equalFor(SetType(StringType))(weekPeriods.dismissed(encodeWeek(issued)), new SortedSet(["pr-1"], byString)));
        assert.ok(weekEqual(decodeWeek(weekPeriods.dismiss(at("2027-03-07T00:00:00Z"), some(encodeWeek(issued)), new SortedSet(["pr-1", "pr-2"], byString))),
            { ...issued, dismissed: new SortedSet(["pr-1", "pr-2"], byString) }));
        assert.equal(dayPeriods.dismissible, false);
        assert.equal(dayPeriods.dismissed(encodeBeast2For(sx.ScheduleDay)({ state: variant("draft", null), notes: "" })).size, 0);
    });

    test("reads the periods starting in [from, to) by their start, the record read whole", async () => {
        const weekPeriods = await builtPeriods(weekProgram);
        const rows = weekPeriods.rows(at("2027-03-07T00:00:00Z"), at("2027-03-21T00:00:00Z"));
        if (rows.type !== "some") assert.fail("expected the periods");
        assert.ok(equalFor(ArrayType(DateTimeType))([...rows.value.keys()], [at("2027-03-07T00:00:00Z"), at("2027-03-14T00:00:00Z")]),
            "the week of the 21st starts at the span's end");
        assert.ok(weekEqual(decodeWeek(rows.value.get(at("2027-03-07T00:00:00Z"))!), await week("2027-03-07T00:00:00Z")));
    });

    test("keeps a session over the record: whole entries by their start, Saved through its patch door at the state it writes", async () => {
        const editing = (await builtPeriods(weekProgram)).editing;
        const weeks = await h.read(sx.scheduleWeeks);
        assert.equal(editing.sourceId, "schedule_weeks");
        if (editing.snapshot.type !== "some") assert.fail("expected the record as the snapshot");
        assert.ok(equalFor(sx.scheduleWeeks.type)(decodeBeast2For(sx.scheduleWeeks.type)(editing.snapshot.value), weeks), "the snapshot is what e3 holds");
        const apply = editing.onApply;
        if (apply.type !== "some" || apply.value.type !== "async") assert.fail("expected an async Apply");
        // A period is named by its start's text, as East prints it.
        const open = weeks.get(at("2027-03-14T00:00:00Z"))!;
        const batch = encodeBeast2For(Editing.Types.ChangeSet(sx.ScheduleWeek, DateTimeType))({
            requestId: "publish-w11", base: variant("revision", "state-0"), label: "Publish week",
            changes: [{ id: printFor(DateTimeType)(at("2027-03-14T00:00:00Z")), patch: variant("replace", { before: some(open),
                after: some({ ...open, state: variant("issued", { at: ISSUED }) }) }), place: none }],
        } as never);
        const result = await apply.value.value(batch);
        const status = await datasetGetStatus(h.e3.apiUrl, h.e3.repo, h.workspace, sx.scheduleWeeks.path, h.e3.direct);
        assert.equal(status.hash.type, "some");
        assert.ok(equalFor(Editing.Types.ApplyResult)(result, variant("applied", { revision: some(status.hash.value!) })), "applied at the state e3 holds now");
        assert.ok(weekEqual((await h.read(sx.scheduleWeeks)).get(at("2027-03-14T00:00:00Z"))!, { ...open, state: variant("issued", { at: ISSUED }) }), "the commit is e3's");
    });
});

// ============================================================================
// Reads bounded to the period, never the record whole (B14)
// ============================================================================

describe("reads bounded to the period, the record never read whole (B14)", () => {
    const printAt = printFor(DateTimeType);
    /** Whether a request searches, or pages, a record — through one of its indexes, or its own entries when none is named. */
    const finds = (record: string, index?: string) => (request: E3Request) =>
        request.kind === "find" && request.dataset === `records.${record}` && (request.query.get("index") ?? undefined) === index;
    const pages = (record: string, index?: string) => (request: E3Request) =>
        request.kind === "page" && request.dataset === `records.${record}` && (request.query.get("index") ?? undefined) === index;

    test("a duty kind read by its day index: its period's rows from the days in view alone, `none` in flight, the record never read whole", async () => {
        const program = East.function([], Schedule.Types.RosterKind, ($) => {
            const duties = $.let(Record.bind(sx.scheduleDuties, ["patch"]));
            const days = $.let(Data.bindPaged(sx.scheduleDuties, { index: "schedule_duties_by_day", join: true }));
            const entries = $.let(Data.bindPaged(sx.scheduleDuties));
            return Schedule.events(duties, {
                name: "Duty", icon: "user-clock", start: "start", end: "end", resource: { field: "who", of: { staff: "people", agency: "agencies" } },
                shift: "shift", group: "team", window: days, entries,
            }).buildRoster("duty");
        });
        const kind: RosterKind = East.compile(program, (await h.platform(program)).platform)();
        const read = (from: string, to: string) => h.ready(() => kind.rows(at(from), at(to)));
        const rows = await read("2027-03-07T00:00:00Z", "2027-03-14T00:00:00Z");
        assert.deepEqual([...rows.keys()], ["d1", "d2"], "d3 is filed under a later day");
        // The week's days sought, from its first midnight to its end, and one page from the start of the page they start in:
        // the entry past the week ends the read.
        const byDay = "schedule_duties_by_day";
        assert.deepEqual(h.requests().filter(finds("schedule_duties", byDay)).map((request) => [request.query.getAll("from"), request.query.getAll("to")]),
            [[[printAt(at("2027-03-07T00:00:00Z"))], [printAt(at("2027-03-14T00:00:00Z"))]]]);
        assert.deepEqual(h.requests().filter(pages("schedule_duties", byDay)).map((request) => [request.query.get("offset"), request.query.get("limit")]), [["0", "256"]]);
        assert.equal(h.requests("read", "records.schedule_duties").length, 0, "the record is never read whole");
        // Its session is over the record's revision, with no snapshot of the record.
        assert.equal(kind.kind.editing.snapshot.type, "none");
        // A period whose search is held on its way to e3 is in flight, and its rows land once it goes on.
        const held = h.e3.hold(finds("schedule_duties", byDay));
        assert.equal((await h.inFlight(() => kind.rows(at("2027-03-14T00:00:00Z"), at("2027-03-21T00:00:00Z")), held)).type, "none", "in flight");
        held.release();
        assert.deepEqual([...(await read("2027-03-14T00:00:00Z", "2027-03-21T00:00:00Z")).keys()], ["d3"]);
    });

    test("the periods read by key through `entries`: one key search and one page a span, `none` in flight, the record never read whole", async () => {
        const program = East.function([], Schedule.Types.PeriodsKind, ($) => {
            const weeks = $.let(Record.bind(sx.scheduleWeeks, ["patch"]));
            const entries = $.let(Data.bindPaged(sx.scheduleWeeks));
            return Schedule.periods(weeks, { every: "week", status: { field: "state", draft: "open", published: "issued" }, dismissed: "dismissed", entries }).build();
        });
        const periods: Periods = East.compile(program, (await h.platform(program)).platform)();
        const read = (from: string, to: string) => h.ready(() => periods.rows(at(from), at(to)));
        const rows = await read("2027-03-07T00:00:00Z", "2027-03-21T00:00:00Z");
        assert.ok(equalFor(ArrayType(DateTimeType))([...rows.keys()], [at("2027-03-07T00:00:00Z"), at("2027-03-14T00:00:00Z")]));
        assert.ok(weekEqual(decodeWeek(rows.get(at("2027-03-07T00:00:00Z"))!), await week("2027-03-07T00:00:00Z")));
        assert.deepEqual(h.requests().filter(finds("schedule_weeks")).map((request) => [request.query.getAll("from"), request.query.getAll("to")]),
            [[[printAt(at("2027-03-07T00:00:00Z"))], [printAt(at("2027-03-21T00:00:00Z"))]]]);
        assert.deepEqual(h.requests().filter(pages("schedule_weeks")).map((request) => [request.query.get("offset"), request.query.get("limit")]), [["0", "2"]],
            "the span's two periods, one page");
        assert.equal(h.requests("read", "records.schedule_weeks").length, 0, "the record is never read whole");
        assert.equal(periods.editing.snapshot.type, "none");
        assert.equal(periods.entries.type, "some");
        // A span holding no period: none read, and no page.
        const paged = h.requests().filter(pages("schedule_weeks")).length;
        const empty = await read("2027-04-04T00:00:00Z", "2027-04-11T00:00:00Z");
        assert.equal(empty.size, 0);
        assert.equal(h.requests().filter(pages("schedule_weeks")).length, paged, "no page of a span holding none");
        // A span whose search is held on its way to e3 is in flight, and its periods land once it goes on.
        const held = h.e3.hold(finds("schedule_weeks"));
        assert.equal((await h.inFlight(() => periods.rows(at("2027-03-14T00:00:00Z"), at("2027-03-28T00:00:00Z")), held)).type, "none", "in flight");
        held.release();
        assert.ok(equalFor(ArrayType(DateTimeType))([...(await read("2027-03-14T00:00:00Z", "2027-03-28T00:00:00Z")).keys()],
            [at("2027-03-14T00:00:00Z"), at("2027-03-21T00:00:00Z")]));
    });
});
