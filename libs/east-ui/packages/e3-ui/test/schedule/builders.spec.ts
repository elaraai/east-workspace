/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Schedule's declarations for the builders that write the app's own records
 * (#1367, `Builder Interfaces Spec.md` §4) — what is checked of them without
 * e3. A kind and a builder's periods are built over their record, which they
 * read as they build, so the Roster's and the Allocation's roles read and
 * written through `buildRoster` and `buildAllocation`, a title-less kind's
 * events, what a builder publishes, and reads bounded to a period (B14) run
 * in e3-ui-components on e3 itself (`test/schedule-builders.spec.ts`), over
 * Schedule's records (`schedule.examples.tsx`). Here: every role refused at
 * build (B2), the Calendar's and the Plan's refusal of a kind with no title
 * (B3), the builders' accessors on `Schedule.resources`, the periods'
 * refusals, and what fails to compile.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, BlobType, DateTimeType, DictType, East, FloatType, IntegerType, NullType, OptionType, SetType, SortedMap, SortedSet, StringType, StructType,
    VariantType, compareFor, decodeBeast2For, encodeBeast2For, equalFor, isTypeEqual, none, printType, some, variant, type EastType, type ExprType,
} from "@elaraai/east";
import { TimeStepType } from "@elaraai/east-ui";
import { CalendarPayloadType, Plan, PlanPayloadType, Record, Schedule, ScheduleTemplateType, createCalendarPayload, templateValues } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import * as sx from "./schedule.examples.js";

/** An instant as its author writes it: UTC, with its zone. */
const at = (text: string): Date => new Date(text);

const byString = compareFor(StringType);
const BookingType = sx.ScheduleBooking;
const PlainDutyType = sx.SchedulePlainDuty;
const RotaWeekType = sx.ScheduleWeek;
const dutiesRecord = sx.scheduleDuties;
const plainDutiesRecord = sx.schedulePlainDuties;
const bookingsRecord = sx.scheduleBookings;
const weeksRecord = sx.scheduleWeeks;

// ============================================================================
// The roles refused at build (B2)
// ============================================================================

describe("Schedule.events — the builders' roles refused at build (B2)", () => {
    /** Declare a duty kind over `options` inside a bound block, built for the Roster unless `build` says otherwise. */
    function duties(options: object, build: "roster" | "allocation" | "none" = "roster"): void {
        East.function([], NullType, ($) => {
            const bound = $.let(Record.bind(dutiesRecord, ["patch"]));
            const kind = Schedule.events(bound as never, { name: "Duty", icon: "i", start: "start", end: "end", ...options } as never);
            if (build === "roster") kind.buildRoster("duty");
            if (build === "allocation") kind.buildAllocation("duty");
        });
    }
    /** Declare a booking kind over `options` inside a bound block, built for the Allocation: over resources that keep stock when `stocked`. */
    function bookings(options: object, record: unknown = bookingsRecord, stocked = false): void {
        East.function([], NullType, ($) => {
            const def = record as typeof bookingsRecord;
            const bound = $.let(Record.bind(def, ["patch"]));
            Schedule.events(bound as never, {
                name: "Booking", icon: "i", at: "at", resource: { field: "bay", of: "bays" }, request: "load", quantity: { field: "m3" },
                allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", ...options,
            } as never).buildAllocation("booking", undefined, stocked);
        });
    }
    /** Bookings that run from a start to an end, some of each landing later: a record of their own, its times as given. */
    const spans = (name: string, time: EastType) => e3.record(name, DictType(StringType, StructType({
        bay: StringType, start: time, end: time, load: OptionType(StringType), m3: FloatType,
        kilns: DictType(StringType, FloatType), later: DictType(StringType, DateTimeType), dryFor: TimeStepType, note: StringType,
    })), { initial: new Map(), mutations: (mutation) => ({ patch: mutation.patch() }) });
    const span = { at: undefined, start: "start", end: "end" };

    test("a Roster role naming a field of another type", () => {
        assert.throws(() => duties({ shift: "unpaidBreak", group: "team" }), /`shift` names a String field — "unpaidBreak" holds \.Float/);
        assert.throws(() => duties({ shift: "shift", group: "team", activity: "note" }), /`activity` names an Option of a String field — "note" holds \.String/);
        assert.throws(() => duties({ shift: "shift", group: "team", position: "task" }), /`position` names a String field — "task" holds an Option of \.String/);
        assert.throws(() => duties({ shift: "shift", group: "nope" }), /`group` names "nope", a field the row does not have/);
    });

    test("a Roster's group names a String field, or an Option of one (#1548): any other is refused, naming both", () => {
        assert.throws(() => duties({ shift: "shift", group: "unpaidBreak" }), /`group` names a String field, or an Option of a String field — "unpaidBreak" holds \.Float/);
        const resource = { field: "who", of: { staff: "people", agency: "agencies" } };
        assert.doesNotThrow(() => duties({ shift: "shift", group: "team", resource }), "a String field");
        assert.doesNotThrow(() => duties({ shift: "shift", group: "task", resource }), "an Option of one, a duty in no group yet when it is none");
    });

    test("an Allocation role naming a field of another type", () => {
        assert.throws(() => bookings({ request: "bay" }), /`request` names an Option of a String field — "bay" holds \.String/);
        assert.throws(() => bookings({ allocations: { field: "m3", of: "kilns" } }), /`allocations\.field` names a Dict of String to Float field — "m3" holds \.Float/);
        assert.throws(() => bookings({ allocations: { field: "kilns", of: "" } }), /`allocations\.of` names the resource slot its keys are of/);
        assert.throws(() => bookings({ hold: "m3" }), /`hold` names a TimeStep field — "m3" holds \.Float/);
        assert.throws(() => bookings({ kind: "bay" }), /`kind` names an Option of a String field — "bay" holds \.String/);
    });

    test("a booking's `request` beside the `requests` slot it is of, its landings and which way its allocations go: each held to its form", () => {
        const spanned = spans("builders_spec_spans", DateTimeType);
        const lands = (field: string) => ({ ...span, allocations: { field: "kilns", of: "kilns", lands: field } });
        assert.doesNotThrow(() => bookings({ request: { field: "load", of: "loads" } }));
        assert.throws(() => bookings({ request: { field: "bay", of: "loads" } }), /`request\.field` names an Option of a String field — "bay" holds \.String/);
        assert.throws(() => bookings({ request: { field: "load" } }), /`request\.of` names the `requests` slot its requests are of — request: \{ field, of \}/);
        assert.doesNotThrow(() => bookings(lands("later"), spanned));
        assert.throws(() => bookings(lands("kilns"), spanned), /`allocations\.lands` names a Dict of String to DateTime field — "kilns" holds \.Dict/);
        assert.throws(() => bookings(lands("nope"), spanned), /`allocations\.lands` names "nope", a field the row does not have/);
        assert.doesNotThrow(() => bookings({ allocations: { field: "kilns", of: "kilns", flow: "out" } }));
        assert.throws(() => bookings({ allocations: { field: "kilns", of: "kilns", flow: "both" } }),
            /`allocations\.flow` is "in", an allocation landing on its resource, or "out", one drawn from it — and it is "both"/);
    });

    test("the Allocation's options under their old names, `arrival` and `parts`, each naming what replaces it", () => {
        assert.throws(() => bookings({ request: undefined, arrival: "load" }), {
            message: "Schedule.events: \"Booking\": `arrival` is `request` now — the field naming the request a booking books, a key of the Allocation's `requests`",
        });
        assert.throws(() => bookings({ allocations: undefined, parts: { field: "kilns", of: "kilns" } }), {
            message: "Schedule.events: \"Booking\": `parts` is `allocations` now — allocations: { field, of }, a booking's quantity on each resource and the slot of those resources",
        });
    });

    test("an hours accessor returning another type than a Float", () => {
        assert.throws(() => duties({ shift: "shift", group: "team", hours: (d: { note: unknown }) => d.note }, "none"),
            /`hours` returns a Float, the hours a duty counts — and this one returns \.String/);
    });

    test("a `locked` answering another type than Option<String> or Boolean", () => {
        assert.throws(() => duties({ shift: "shift", group: "team", locked: (d: { note: unknown }) => d.note }, "none"),
            /`locked` answers whether the row is locked, an Option<String> or Boolean — and this one returns \.String/);
    });

    test("roles of both the Roster and the Allocation on one kind", () => {
        assert.throws(() => duties({ shift: "shift", group: "team", request: "task" }, "none"),
            /holds roles of both the Roster \(shift, group\) and the Allocation \(request\)/);
    });

    test("two of a builder's roles naming one field", () => {
        assert.throws(() => duties({ shift: "shift", group: "shift", resource: { field: "who", of: { staff: "people", agency: "agencies" } } }),
            /`shift` and `group` both name "shift" — the Roster writes each of its roles into a field of its own/);
        assert.throws(() => bookings({ kind: "load" }), /`request` and `kind` both name "load" — the Allocation writes each of its roles into a field of its own/);
    });

    test("the Roster refuses a kind with no shift or group, an instant kind, and Option times", () => {
        assert.throws(() => duties({ group: "team" }), /the Roster places a duty by its `shift` and its `group` — give both/);
        assert.throws(() => East.function([], NullType, ($) => {
            const bound = $.let(Record.bind(dutiesRecord, ["patch"]));
            Schedule.events(bound as never, { name: "Duty", icon: "i", at: "start", shift: "shift", group: "team" } as never).buildRoster("duty");
        }), /the Roster reads a duty's `start` and `end`; this kind is one instant \(`at`\)/);
        const optional = e3.record("builders_spec_optional", DictType(StringType, StructType({ start: OptionType(DateTimeType), end: OptionType(DateTimeType), shift: StringType, team: StringType })), {
            initial: new Map(),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
        });
        assert.throws(() => East.function([], NullType, ($) => {
            const bound = $.let(Record.bind(optional));
            Schedule.events(bound as never, { name: "Duty", icon: "i", start: "start", end: "end", shift: "shift", group: "team" } as never).buildRoster("duty");
        }), /a duty has its times — `start` and `end` are DateTime fields, not Options/);
        assert.throws(() => duties({ shift: "shift", group: "team" }), /the Roster rosters each duty to a person or an agency, its `resource` — give it/);
    });

    test("the Allocation takes a kind with a start and an end — a board with no `panels` refuses one itself (`allocation.spec.ts`) — and refuses Option times, and `values` given the Roster's duty", () => {
        const spanned = spans("builders_spec_spans_built", DateTimeType);
        assert.doesNotThrow(() => bookings(span, spanned));
        assert.throws(() => bookings(span, spans("builders_spec_spans_optional", OptionType(DateTimeType))), /a booking has its times — `start` and `end` are DateTime fields, not Options/);
        assert.throws(() => bookings({ ...span, values: () => ({ note: "", later: new Map() }) }, spanned),
            /`values` on a kind with `start` and `end` gives the Roster's new duty its own fields — leave it out/);
        // What an allocation lands at is one of its roles: a field of its own, which no form shows.
        assert.throws(() => bookings({ ...span, allocations: { field: "kilns", of: "kilns", lands: "later" }, kind: "later" }, spanned), /`kind` names an Option of a String field — "later" holds \.Dict/);
        East.function([], NullType, ($) => {
            const bound = $.let(Record.bind(spanned as unknown as typeof bookingsRecord, ["patch"]));
            const kind = (allocations: object) => Schedule.events(bound as never, {
                name: "Booking", icon: "i", ...span, resource: { field: "bay", of: "bays" }, request: "load", quantity: { field: "m3" }, allocations, hold: "dryFor",
            } as never);
            const landing = kind({ field: "kilns", of: "kilns", lands: "later" }), plain = kind({ field: "kilns", of: "kilns" });
            assert.ok(isTypeEqual(landing.allocationValues, StructType({ note: StringType })), "the landings are no field of the app's own");
            assert.ok(isTypeEqual(plain.allocationValues, StructType({ later: DictType(StringType, DateTimeType), note: StringType })));
            assert.deepEqual([landing.landing, landing.flow, landing.requestsOf], [true, "in", undefined]);
            assert.equal(plain.landing, false);
        });
    });

    test("the Allocation refuses a missing role, a `hold` left out where the resources keep no stock among them, and a lane that is no String key", () => {
        assert.doesNotThrow(() => bookings({ hold: undefined }, bookingsRecord, true), "resources that keep stock hold a booking for no time");
        assert.throws(() => bookings({ request: undefined }), /the Allocation books a booking's `request` — give it/);
        assert.throws(() => bookings({ allocations: undefined }), /the Allocation allocates a booking's `allocations` — give it, or `amounts`, how much of it is in each bin/);
        assert.throws(() => bookings({ hold: undefined }), /the Allocation holds a booking for its `hold` — give it/);
        assert.throws(() => bookings({ quantity: undefined }), /the Allocation reads a booking's `quantity` — give it/);
        assert.throws(() => bookings({ resource: undefined }), /the Allocation books a booking into a lane, its `resource` — give it/);
        const VariantLaneType = StructType({ ...BookingType.fields, bay: VariantType({ bay: StringType, dock: StringType }) });
        const variantLane = e3.record("builders_spec_bookings_variant_lane", DictType(StringType, VariantLaneType), { initial: new Map(), mutations: (mutation) => ({ patch: mutation.patch() }) });
        const OptionLaneType = StructType({ ...BookingType.fields, bay: OptionType(StringType) });
        const optionLane = e3.record("builders_spec_bookings_option_lane", DictType(StringType, OptionLaneType), { initial: new Map(), mutations: (mutation) => ({ patch: mutation.patch() }) });
        const bookingsOver = (record: unknown, of: unknown) => East.function([], NullType, ($) => {
            const def = record as typeof bookingsRecord;
            const bound = $.let(Record.bind(def, ["patch"]));
            Schedule.events(bound as never, {
                name: "Booking", icon: "i", at: "at", resource: { field: "bay", of }, request: "load", quantity: { field: "m3" },
                allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
            } as never).buildAllocation("booking");
        });
        assert.throws(() => bookingsOver(variantLane, { bay: "bays", dock: "docks" }),
            /the Allocation books each booking into one lane — `resource` names a String field, a key of the lanes' kind, and "bay" holds \.Variant/);
        assert.throws(() => bookingsOver(optionLane, "bays"),
            /the Allocation books each booking into one lane — `resource` names a String field, a key of the lanes' kind, and "bay" holds an Option of \.String/);
    });

    test("ruling 10 — the Roster's duties and the Allocation's bookings take a record keyed by any type: a String or an Integer key the builder makes, any other the app's `rowKey` or `newKey` does, and without either the page is refused, saying which to give", () => {
        const roster = (record: unknown, options: object = {}) => East.function([], NullType, ($) => {
            const bound = $.let(Record.bind(record as typeof plainDutiesRecord, ["patch"]));
            Schedule.events(bound as never, {
                name: "Duty", icon: "i", start: "start", end: "end", shift: "shift", group: "team", resource: { field: "person", of: "people" }, ...options,
            } as never).buildRoster("duty");
        });
        const allocation = (record: unknown, options: object = {}) => East.function([], NullType, ($) => {
            const bound = $.let(Record.bind(record as typeof bookingsRecord, ["patch"]));
            Schedule.events(bound as never, {
                name: "Booking", icon: "i", at: "at", resource: { field: "bay", of: "bays" }, request: "load", quantity: { field: "m3" },
                allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", ...options,
            } as never).buildAllocation("booking");
        });
        // Keyed by number: the builder counts a new row's key on, one past the largest.
        const numberedDuties = e3.record("builders_spec_numbered", DictType(IntegerType, PlainDutyType), { initial: new Map(), mutations: (mutation) => ({ patch: mutation.patch() }) });
        const numberedBookings = e3.record("builders_spec_bookings_numbered", DictType(IntegerType, BookingType), { initial: new Map(), mutations: (mutation) => ({ patch: mutation.patch() }) });
        assert.doesNotThrow(() => roster(numberedDuties), "duties keyed by Integer");
        assert.doesNotThrow(() => allocation(numberedBookings), "bookings keyed by Integer");
        // The app's `hours` hears each duty's key at the record's key type: a number, never its text.
        assert.doesNotThrow(() => roster(numberedDuties, { hours: (_duty: unknown, key: ExprType<IntegerType>) => key.toFloat() }), "an `hours` of the duty's number");
        // Keyed by a date, which no builder makes: the app's rule makes one, or the page is refused, naming both.
        const datedDuties = e3.record("builders_spec_dated", DictType(DateTimeType, PlainDutyType), { initial: new Map(), mutations: (mutation) => ({ patch: mutation.patch() }) });
        const datedBookings = e3.record("builders_spec_bookings_dated", DictType(DateTimeType, BookingType), { initial: new Map(), mutations: (mutation) => ({ patch: mutation.patch() }) });
        assert.throws(() => roster(datedDuties), {
            message: "Schedule.events: \"Duty\": the duties are keyed by .DateTime, and the Roster makes one with no key typed — give `rowKey`, building one's key from its row, " +
                "or `newKey`, making one from the keys taken, or key them by String or Integer",
        });
        assert.throws(() => allocation(datedBookings), {
            message: "Schedule.events: \"Booking\": the bookings are keyed by .DateTime, and the Allocation makes one with no key typed — give `rowKey`, building one's key from its row, " +
                "or `newKey`, making one from the keys taken, or key them by String or Integer",
        });
        assert.doesNotThrow(() => roster(datedDuties, { rowKey: (duty: { start: unknown }) => duty.start }), "a duty keyed by its start, as its `rowKey` builds it");
        assert.doesNotThrow(() => allocation(datedBookings, { newKey: East.function([SetType(DateTimeType)], DateTimeType, (_$, _taken) => at("2027-05-11T00:00:00Z")) }),
            "a booking keyed by the app's own rule");
    });

    test("a Calendar and a Plan refuse, as the page is built, a kind whose templates make events under a key neither they nor the app make — and any over a composite record with two sources of its own; one that only moves a plain record's events takes it keyed by any type (east-workspace#2063)", () => {
        const Job = StructType({ title: StringType, start: DateTimeType, end: DateTimeType });
        const Jobs = DictType(StringType, Job);
        const feed = e3.input("builders_spec_jobs_feed", Jobs, variant("value", new Map()));
        const dated = e3.record("builders_spec_jobs_dated", DictType(DateTimeType, Job), { initial: new Map(), mutations: (mutation) => ({ patch: mutation.patch() }) });
        // One source of its own beside the one loads write: a new job is that source's, under a key made at its key type.
        const one = e3.recordComposite("builders_spec_jobs_one", Job, {
            sources: (source) => ({ erp: source.loadDiff(StringType, feed, East.function([Jobs], Jobs, (_$, rows) => rows)), own: source.mutations(IntegerType) }),
            initial: { own: new Map() }, mutations: (mutation) => ({ patch: mutation.patch() }),
        });
        // Two of its own: whose a new job would be, only the app says.
        const two = e3.recordComposite("builders_spec_jobs_two", Job, {
            sources: (source) => ({ day: source.mutations(StringType), night: source.mutations(StringType) }),
            initial: { day: new Map(), night: new Map() }, mutations: (mutation) => ({ patch: mutation.patch() }),
        });
        const kindOf = (record: unknown, build: "build" | "buildPlan", options: object = {}) => East.function([], NullType, ($) => {
            const bound = $.let(Record.bind(record as typeof dated, ["patch"]));
            Schedule.events(bound as never, { name: "Job", icon: "i", title: "title", start: "start", end: "end", ...options } as never)[build]("job");
        });
        const templates = [{ key: "proof", name: "Proof", duration: variant("hours", 2), values: { title: "Proof" } }];
        for (const [build, builder] of [["build", "Calendar"], ["buildPlan", "Plan"]] as const) {
            for (const [record, key, options] of [[dated, DateTimeType, { templates }], [two, two.type.key, {}], [two, two.type.key, { templates }]] as const) {
                assert.throws(() => kindOf(record, build, options), {
                    message: `Schedule.events: "Job": the events are keyed by ${printType(key)}, and the ${builder} makes one with no key typed — give \`rowKey\`, building one's key from its row, ` +
                        "or `newKey`, making one from the keys taken, or key them by String or Integer",
                });
            }
            assert.doesNotThrow(() => kindOf(dated, build), "jobs keyed by a date, moved and never made");
            assert.doesNotThrow(() => kindOf(one, build, { templates }), "one source of its own, keyed by Integer");
            assert.doesNotThrow(() => kindOf(dated, build, { templates, rowKey: (job: { start: unknown }) => job.start }), "a job keyed by its start, as its `rowKey` builds it");
            const byDay = East.function([SetType(two.type.key)], two.type.key, (_$, _taken) => variant("day", "J-1"));
            assert.doesNotThrow(() => kindOf(two, build, { templates, newKey: byDay }), "a job of the app's own rule's source");
        }
    });
});

// ============================================================================
// The Calendar and Plan require a title (B3); a kind's own is optional
// ============================================================================

describe("Schedule.events — the Calendar and Plan require a `title` (B3)", () => {
    test("the Calendar and Plan refuse a kind with no title, naming its slot", () => {
        assert.throws(() => East.function([], CalendarPayloadType, ($) => {
            const duties = $.let(Record.bind(plainDutiesRecord, ["patch"]));
            return createCalendarPayload({ events: { duty: Schedule.events(duties, { name: "Duty", icon: "i", start: "start", end: "end" }) } });
        }), /Calendar: events\.duty has no title — the Calendar draws each event's title: give the kind a `title`/);
        assert.throws(() => East.function([], PlanPayloadType, ($) => {
            const duties = $.let(Record.bind(plainDutiesRecord, ["patch"]));
            const axis = $.let(Plan.axis({ window: { min: at("2027-03-01T00:00:00Z"), max: at("2027-04-01T00:00:00Z") }, resolution: "day" }));
            return Plan.Payload({ axis, events: { duty: Schedule.events(duties, { name: "Duty", icon: "i", start: "start", end: "end" }) } });
        }), /Plan: events\.duty has no title — the Plan draws each event's title: give the kind a `title`/);
    });
});

// ============================================================================
// The builders' accessors on Schedule.resources
// ============================================================================

describe("Schedule.resources — the builders' accessors", () => {
    const PersonType = StructType({ name: StringType, team: StringType, position: StringType, skills: SetType(StringType), contract: FloatType });
    const KilnType = StructType({ name: StringType, group: StringType, min: FloatType, max: FloatType, days: FloatType });
    const PEOPLE = new SortedMap([["w-01", { name: "Ada Brook", team: "inbound", position: "lead", skills: new SortedSet(["unloading"], byString), contract: 38 }]], byString);
    const KILNS = new SortedMap([["K-109", { name: "K-109", group: "Hall A", min: 12, max: 24, days: 9 }]], byString);

    test("reifies each accessor once, each callable over a row and its key", () => {
        const read = East.compile(East.function([], StructType({ group: StringType, skills: SetType(StringType), contract: FloatType, max: FloatType, hold: TimeStepType }), ($) => {
            const people = Schedule.resources($.const(PEOPLE, DictType(StringType, PersonType)), {
                name: "People", icon: "user", label: (p) => p.name, group: (p) => p.team, position: (p) => p.position, skills: (p) => p.skills, contract: (p) => p.contract,
            });
            const kilns = Schedule.resources($.const(KILNS, DictType(StringType, KilnType)), {
                name: "Kilns", icon: "fire", label: (k) => k.name, min: (k) => k.min, max: (k) => k.max, hold: (k) => variant("days", k.days),
            });
            const person = $.const(PEOPLE.get("w-01")!, PersonType);
            const kiln = $.const(KILNS.get("K-109")!, KilnType);
            const group = $.const(people.accessors.group!);
            const skills = $.const(people.accessors.skills!);
            const contract = $.const(people.accessors.contract!);
            const max = $.const(kilns.accessors.max!);
            const hold = $.const(kilns.accessors.hold!);
            return {
                group: group(person as never, "w-01" as never), skills: skills(person as never, "w-01" as never), contract: contract(person as never, "w-01" as never),
                max: max(kiln as never, "K-109" as never), hold: hold(kiln as never, "K-109" as never),
            };
        }), [])();
        assert.equal(read.group, "inbound");
        assert.ok(equalFor(SetType(StringType))(read.skills, new SortedSet(["unloading"], byString)));
        assert.deepEqual([read.contract, read.max], [38, 24]);
        assert.ok(equalFor(TimeStepType)(read.hold, variant("days", 9)));
    });

    test("refuses an accessor returning another type, naming what it returns", () => {
        assert.throws(() => East.function([], NullType, ($) => {
            Schedule.resources($.const(PEOPLE, DictType(StringType, PersonType)) as never, {
                name: "People", icon: "user", label: (p: never) => (p as { name: unknown }).name, contract: (p: never) => (p as { name: unknown }).name,
            } as never);
        }), /Schedule\.resources: "People": `contract` returns a Float/);
    });
});

// ============================================================================
// Schedule.periods
// ============================================================================

describe("Schedule.periods — refused at build", () => {
    test("refuses a record not keyed by DateTime, a status that is no variant or an Option, cases it lacks, a published case holding more, and dismissals of another type", () => {
        const refused = (record: unknown, config: object) => East.function([], NullType, ($) => {
            const def = record as typeof weeksRecord;
            const bound = $.let(Record.bind(def, ["patch"]));
            Schedule.periods(bound as never, config as never);
        });
        const status = { field: "state", draft: "open", published: "issued" };
        const byString_ = e3.record("builders_spec_weeks_by_string", DictType(StringType, RotaWeekType), { initial: new Map(), mutations: (mutation) => ({ patch: mutation.patch() }) });
        assert.throws(() => refused(byString_, { every: "week", status }), /a period's row is keyed by its start — a Dict keyed by DateTime/);
        assert.throws(() => refused(weeksRecord, { every: "month", status }), /`every` is "week" or "day"/);
        assert.throws(() => refused(weeksRecord, { every: "week", status: { ...status, field: "approver" } }),
            /`status\.field` names a variant field, not an Option — "approver" holds an Option of \.String/);
        assert.throws(() => refused(weeksRecord, { every: "week", status: { ...status, field: "dismissed" } }), /`status\.field` names a variant field/);
        assert.throws(() => refused(weeksRecord, { every: "week", status: { ...status, published: "sent" } }),
            /`status\.published` names a case of "state" \(cancelled, issued, open\) — and it names "sent"/);
        const Holding = e3.record("builders_spec_weeks_holding", DictType(DateTimeType, StructType({ state: VariantType({ open: NullType, issued: StructType({ at: DateTimeType, by: StringType }) }) })), { initial: new Map(), mutations: (mutation) => ({ patch: mutation.patch() }) });
        assert.throws(() => refused(Holding, { every: "week", status }), /the published case "issued" holds Null or \{ at: DateTime \}/);
        assert.throws(() => refused(weeksRecord, { every: "week", status, dismissed: "approver" }), /`dismissed` names a Set of String field — "approver" holds an Option of \.String/);
    });
});

// ============================================================================
// What fails to compile: a role named against the record's row type
// ============================================================================

/** Never run: each line below must fail to compile, or the build fails on the unused directive. */
export function builderTypeChecks(): void {
    const duties = Record.bind(dutiesRecord, ["patch"]);
    const bookings = Record.bind(bookingsRecord, ["patch"]);
    // @ts-expect-error — `shift` is a String field, and "unpaidBreak" is a Float one
    Schedule.events(duties, { name: "Duty", icon: "i", start: "start", end: "end", shift: "unpaidBreak" });
    // @ts-expect-error — `activity` is an Option of a String field, and "note" is a String one
    Schedule.events(duties, { name: "Duty", icon: "i", start: "start", end: "end", activity: "note" });
    // @ts-expect-error — `hold` is a TimeStep field, and "m3" is a Float one
    Schedule.events(bookings, { name: "Booking", icon: "i", at: "at", hold: "m3" });
    // @ts-expect-error — `allocations.field` is a Dict of String to Float field, and "m3" is a Float one
    Schedule.events(bookings, { name: "Booking", icon: "i", at: "at", allocations: { field: "m3", of: "kilns" } });
    // @ts-expect-error — `request` is an Option of a String field, and "bay" is a String one
    Schedule.events(bookings, { name: "Booking", icon: "i", at: "at", request: "bay" });
    // @ts-expect-error — `request.field` is an Option of a String field, and "bay" is a String one
    Schedule.events(bookings, { name: "Booking", icon: "i", at: "at", request: { field: "bay", of: "loads" } });
    // @ts-expect-error — `allocations.lands` is a Dict of String to DateTime field, and "kilns" is a Dict of String to Float one
    Schedule.events(bookings, { name: "Booking", icon: "i", at: "at", allocations: { field: "kilns", of: "kilns", lands: "kilns" } });
    // @ts-expect-error — `allocations.flow` is "in" or "out"
    Schedule.events(bookings, { name: "Booking", icon: "i", at: "at", allocations: { field: "kilns", of: "kilns", flow: "both" } });
    // A `title` naming a field compiles whatever it holds: it may name a field only a copy of each event holds (#1725),
    // which the row's type cannot say. The build refuses one of another type (`schedule.spec.ts`).
    // @ts-expect-error — a `title` function returns a String, and this one a Float
    Schedule.events(duties, { name: "Duty", icon: "i", start: "start", end: "end", title: (duty) => duty.unpaidBreak });
    // @ts-expect-error — `status.published` names a case of the status field, and "sent" is none of them
    Schedule.periods(Record.bind(weeksRecord, ["patch"]), { every: "week", status: { field: "state", draft: "open", published: "sent" } });
}

describe("a new row's values, where a template may give them: what every kind's `create` starts its row from", () => {
    const Values = StructType({ sheets: FloatType, carrier: StringType });
    const valuesEqual = equalFor(Values);
    const own = { sheets: 250.0, carrier: "Trolley" };
    const valuesOf = East.compile(East.function([OptionType(BlobType)], Values, (_$, values) =>
        templateValues(values, Values, (_$2) => East.value(own, Values) as never) as never), []);

    test("a template's values are decoded at the values' type", () => {
        const given = { sheets: 5000.0, carrier: "Pallet" };
        assert.ok(valuesEqual(valuesOf(some(encodeBeast2For(Values)(given))), given));
    });

    test("a row made from no template takes what its kind gives", () => {
        assert.ok(valuesEqual(valuesOf(none), own));
    });
});

describe("Schedule.templates over one record of every kind's presets: `case` names the kind's case of a variant field (#1544)", () => {
    const JobValues = StructType({ title: StringType, sheets: FloatType });
    const StopValues = StructType({ title: StringType, kind: VariantType({ plate_change: NullType, service: NullType }) });
    /** A preset: its name, how long its event runs where it runs any time, and what it gives — a case for each kind. */
    const Preset = StructType({ name: StringType, hours: FloatType, values: VariantType({ job: JobValues, stop: StopValues }) });
    const Presets = DictType(StringType, Preset);
    const presets = new SortedMap([
        ["brochure", { name: "Brochure run", hours: 6.0, values: variant("job", { title: "Brochure", sheets: 48000.0 }) }],
        ["plates", { name: "Plate change", hours: 0.0, values: variant("stop", { title: "Plates", kind: variant("plate_change", null) }) }],
        ["poster", { name: "Poster run", hours: 2.0, values: variant("job", { title: "Poster", sheets: 9000.0 }) }],
    ], byString);
    /** A kind's templates as they are listed: each one's key, name and duration, and its values decoded at their type. */
    const listed = <V extends StructType>(templates: ReturnType<typeof Schedule.templates<StringType, typeof Preset, V>>) => {
        const items = East.compile(East.function([], ArrayType(ScheduleTemplateType), () => templates.items), [])();
        const decode = decodeBeast2For(templates.valuesType);
        return items.map((item) => ({ key: item.key, name: item.name, duration: item.duration, values: decode(item.values) }));
    };

    test("a kind's templates are the rows holding its case, each accessor handed the case's value after the row and its key", () => {
        const jobs = Schedule.templates(East.value(presets, Presets), {
            case: ["values", "job"],
            name: (preset, _key, job) => East.str`${preset.name}: ${job.title}`,
            duration: (preset) => variant("hours", preset.hours),
            values: (_preset, _key, job) => job,
        });
        assert.ok(isTypeEqual(jobs.valuesType, JobValues), `its values are the case's: ${printType(jobs.valuesType)}`);
        assert.equal(jobs.timed, true);
        const made = listed(jobs);
        assert.deepEqual(made.map((t) => [t.key, t.name]), [["brochure", "Brochure run: Brochure"], ["poster", "Poster run: Poster"]]);
        assert.ok(equalFor(JobValues)(made[0]!.values, { title: "Brochure", sheets: 48000.0 }));
        assert.ok(equalFor(JobValues)(made[1]!.values, { title: "Poster", sheets: 9000.0 }));
    });

    test("another kind reads its own case of the same record, and none of the first's rows", () => {
        const stops = Schedule.templates(East.value(presets, Presets), {
            case: ["values", "stop"], name: (preset) => preset.name, values: (_preset, _key, stop) => stop,
        });
        assert.ok(isTypeEqual(stops.valuesType, StopValues));
        assert.equal(stops.timed, false);
        const made = listed(stops);
        assert.deepEqual(made.map((t) => [t.key, t.name]), [["plates", "Plate change"]]);
        assert.ok(equalFor(StopValues)(made[0]!.values, { title: "Plates", kind: variant("plate_change", null) }));
    });

    test("refuses a field that holds no variant, and a tag that is no case of it, naming the field and its cases", () => {
        const rows = East.value(presets, Presets);
        assert.throws(() => Schedule.templates(rows, { case: ["name", "job"] as never, name: (preset) => preset.name, values: () => East.value({ title: "", sheets: 0.0 }, JobValues) }),
            /^Error: Schedule\.templates: `case` names "name", which is no variant field of the rows — one record holds every kind's templates in a variant field, a case for each kind: case: \["values", "job"\]$/);
        assert.throws(() => Schedule.templates(rows, { case: ["values", "shift"] as never, name: (preset) => preset.name, values: () => East.value({ title: "", sheets: 0.0 }, JobValues) }),
            /^Error: Schedule\.templates: "shift" is no case of "values" \(job, stop\)$/);
    });
});

/** Compile-only: what `case` types. */
export function templateCaseTypes(): void {
    const Preset = StructType({ name: StringType, values: VariantType({ job: StructType({ title: StringType }), stop: StructType({ code: StringType }) }) });
    const rows = East.value(new Map(), DictType(StringType, Preset));
    // The case's value is typed by the case named.
    Schedule.templates(rows, { case: ["values", "job"], name: (_preset, _key, job) => job.title, values: (_preset, _key, job) => job });
    // @ts-expect-error — `code` is a field of the stop's case, and the job's has none
    Schedule.templates(rows, { case: ["values", "job"], name: (_preset, _key, job) => job.code, values: (_preset, _key, job) => job });
}
