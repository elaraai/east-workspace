/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The board's reading of the app's own rows (#1371, `Builder Interfaces
 * Spec.md` §6.2–§6.4): the lanes and the resources from their kinds'
 * accessors, and the requests from theirs; a booking as the board reads it, its
 * kind's roles and its row, on the day its `at` falls in (B12); what booking a
 * request writes into a booking's own fields (B13); and a booking's own row where the
 * app's functions read it (B16) — a fit's from the bookings' record, which its
 * request carries none of (east-workspace#1624), and a check's in its context,
 * decoded. The booking kind reads and writes a row's roles on e3 (e3-ui-components'
 * `test/schedule-builders.spec.ts`); here, the roles as its `rows` and `read`
 * give them.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, BlobType, DateTimeType, DictType, East, IntegerType, NullType, OptionType, SortedMap, StringType, StructType, compareFor, decodeBeast2For,
    defaultValue, encodeBeast2For, equalFor, isTypeEqual, none, some, variant, type EastIR, type EastType, type ValueTypeOf,
} from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Allocation, Schedule } from "@elaraai/e3-ui";
import {
    Record, ScheduleAllocationRolesType, SchedulePeriodStatusType, allocationRequestsOf, allocationBookingOf, allocationInitial, allocationLanesOf,
    allocationResourcesOf,
} from "@elaraai/e3-ui/internal";
import { Bay, Kiln, KilnBooking, TimberLoad, YardBooking, YardPlan, yardRequests, yardBayRows, yardBookingRows, yardDay, yardKilns, yardPlanDay } from "./kiln-yard.js";
import { indexEntries } from "../index-entries.js";
import { yardContext as context } from "./yard-context.js";
import * as ex from "./allocation.examples.js";

type Roles = ValueTypeOf<typeof ScheduleAllocationRolesType>;
type Row = ValueTypeOf<typeof KilnBooking>;
const byString = compareFor(StringType);
const DAY = 86_400_000;

/** A booking's roles as its kind reads them from the yard's row: its time and bay, its load, its m³ and split, its drying time and spec. */
const rolesOf = (row: Row): Roles => ({
    at: row.at, lane: row.bay, request: row.load, quantity: row.m3, allocations: new SortedMap([...row.kilns], byString), hold: row.dryFor, kind: row.spec,
});

describe("the lanes, the resources and the requests: the app's rows through their accessors", () => {
    const Lanes = ArrayType(Allocation.Types.Lane);
    const Resources = ArrayType(Allocation.Types.Resource);
    const read = East.compile(East.function([DictType(StringType, Bay), DictType(StringType, Kiln)],
        StructType({ lanes: Lanes, bare: Lanes, resources: Resources, plain: Resources }), (_$, bays, kilns) => ({
            lanes: allocationLanesOf(Schedule.resources(bays, { name: "Bays", icon: "warehouse", label: b => East.str`Bay ${b.name}`, offset: b => b.offset })),
            bare: allocationLanesOf(Schedule.resources(bays, { name: "Bays", icon: "warehouse", label: b => b.name })),
            resources: allocationResourcesOf(Schedule.resources(kilns, {
                name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group, meta: k => some(East.str`${k.group} · ${East.Float.roundHalf(k.max)} m³`),
                note: k => k.note, min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges,
            })),
            plain: allocationResourcesOf(Schedule.resources(kilns, { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max })),
        })), []);
    const value = read(yardBayRows, yardKilns);

    test("a lane per row of the lanes' kind, in key order, each keyed by its row and booked at its offset; with no offset, on the slot", () => {
        assert.deepEqual(value.lanes.map(lane => [lane.key, lane.label]), [["B-1", "Bay B-1"], ["B-2", "Bay B-2"], ["B-3", "Bay B-3"]]);
        assert.deepEqual(value.lanes.map(lane => lane.offset), [variant("minutes", 15), variant("minutes", 35), variant("minutes", 55)]);
        assert.deepEqual(value.bare.map(lane => lane.offset), [variant("minutes", 0), variant("minutes", 0), variant("minutes", 0)]);
    });

    test("a resource per row of the resources' kind, in key order, each accessor's value; one the kind was not given its default", () => {
        assert.equal(value.resources.length, 33);
        assert.deepEqual(value.resources.find(r => r.key === "K-108"), {
            key: "K-108", label: "K-108", group: some("Hall A"), meta: some("Hall A · 32 m³"), note: some("the plan had this charge on Wed 12"),
            min: 16, max: 32, hold: variant("days", 7), jobs: yardKilns.get("K-108")!.charges,
        });
        assert.deepEqual(value.plain.find(r => r.key === "K-108"), {
            key: "K-108", label: "K-108", group: none, meta: none, note: none, min: 16, max: 32, hold: variant("days", 0), jobs: [],
        });
        assert.deepEqual(value.plain.map(r => r.key), [...yardKilns.keys()]);
    });

    test("a request per row, keyed by its row, each accessor's value; one not given its default", () => {
        const requestsOf = East.compile(East.function([DictType(StringType, TimberLoad)], StructType({ full: ArrayType(Allocation.Types.Request), plain: ArrayType(Allocation.Types.Request) }),
            (_$, loads) => ({
                full: allocationRequestsOf(Allocation.requests(loads, {
                    label: l => l.code, meta: l => some(East.str`${l.mill} · ${l.grade} · spec ${l.spec}`),
                    quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                    due: l => some(l.due), window: l => some({ from: l.from, to: l.to }), details: l => [{ label: "Settings", value: l.schedule }],
                })),
                plain: allocationRequestsOf(Allocation.requests(loads, { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays) })),
            })), []);
        const requests = requestsOf(yardRequests);
        assert.deepEqual(requests.full.map(a => a.key), [...yardRequests.keys()]);
        assert.deepEqual(requests.full.find(a => a.key === "LD-2231"), {
            key: "LD-2231", label: "LD-2231", meta: some("BRK · R2 · spec MC12"), quantity: 21, hold: variant("days", 8), kind: some("MC12"),
            due: some(new Date("2027-05-09T00:00:00Z")), window: some({ from: new Date("2027-05-07T00:00:00Z"), to: new Date("2027-05-10T00:00:00Z") }),
            details: [{ label: "Settings", value: "Schedule KS-2 · 55 °C dry bulb · 10 % target" }],
        });
        assert.deepEqual(requests.plain.find(a => a.key === "LD-2231"), {
            key: "LD-2231", label: "LD-2231", meta: none, quantity: 21, hold: variant("days", 8), kind: none, due: none, window: none, details: [],
        });
    });

    test("Allocation.requests refuses rows that are not a Dict keyed by String, an accessor returning another type, naming what it returns, and one it needs left out", () => {
        assert.throws(() => East.function([DictType(StringType, TimberLoad)], NullType, (_$, loads) => {
            Allocation.requests(loads, { label: l => l.code, quantity: undefined as never, hold: l => variant("days", l.dryingDays) });
        }), /Allocation\.requests: `quantity` is an accessor, \(row, key\) => …, which the board reads of every request — give it/);
        // `hold` is needed where the resources keep no stock, which the declaration alone cannot say: the board and its context refuse it.
        assert.doesNotThrow(() => East.function([DictType(StringType, TimberLoad)], NullType, (_$, loads) => { Allocation.requests(loads, { label: l => l.code, quantity: l => l.m3 }); }));
        assert.throws(() => East.function([DictType(StringType, TimberLoad), DictType(StringType, Bay), DictType(StringType, Kiln)], Allocation.Types.Context, (_$, loads, bays, kilns) => Allocation.context({
            lanes: Schedule.resources(bays, { name: "Bays", icon: "warehouse", label: b => b.name }),
            resources: Schedule.resources(kilns, { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max }),
            requests: Allocation.requests(loads, { label: l => l.code, quantity: l => l.m3 }),
        })), /Allocation\.requests: `hold` is an accessor, \(row, key\) => …, which the board reads of every request — give it/);
        assert.throws(() => East.function([DictType(StringType, TimberLoad)], NullType, (_$, loads) => {
            Allocation.requests(loads, { label: l => l.code, quantity: l => l.m3, duration: l => l.dryingDays as never });
        }), /Allocation\.requests: `duration` returns a TimeStep, how long a booking of it takes its lane — and this one returns \.Float/);
        assert.throws(() => East.function([DictType(DateTimeType, TimberLoad)], NullType, (_$, loads) => {
            Allocation.requests(loads as never, { label: () => "", quantity: () => 0, hold: () => variant("days", 0) });
        }), /Allocation\.requests: requests are a Dict keyed by String — a record's read\(\) — and these are \.Dict/);
        assert.throws(() => East.function([DictType(StringType, TimberLoad)], NullType, (_$, loads) => {
            Allocation.requests(loads, { label: l => l.code, quantity: l => l.code as never, hold: l => variant("days", l.dryingDays) });
        }), /Allocation\.requests: `quantity` returns a Float, a request's quantity — and this one returns \.String/);
        assert.throws(() => East.function([DictType(StringType, TimberLoad)], NullType, (_$, loads) => {
            Allocation.requests(loads, { label: l => l.code, quantity: l => l.m3, hold: l => l.dryingDays as never });
        }), /Allocation\.requests: `hold` returns a TimeStep, how long a resource holds a booking of it — and this one returns \.Float/);
    });
});

describe("a booking as the board reads it, on its day (B12)", () => {
    const bookingOf = East.compile(allocationBookingOf(KilnBooking), []);
    const bookingEqual = equalFor(OptionType(YardBooking));

    test("the plan day holds the bookings whose `at` falls in it, each its roles beside its own row; another day's bookings it holds none of", () => {
        let held = 0;
        for (const [id, row] of yardBookingRows) {
            const read = bookingOf(rolesOf(row), row, yardDay);
            const ours = yardPlanDay.bookings.get(id);
            if (ours === undefined) {
                assert.equal(read.type, "none", `${id} is another day's`);
            } else {
                assert.ok(bookingEqual(read, some(ours)), `${id} as the plan day holds it`);
                held++;
            }
        }
        assert.equal(held, 26);
    });

    test("a day runs from its midnight to the next: a booking at its first instant is its, and one at the next midnight the next day's", () => {
        const row = yardBookingRows.get("3101")!;
        const at = (ms: number) => ({ ...row, at: new Date(yardDay.getTime() + ms) });
        for (const [ms, held] of [[0, true], [DAY - 1, true], [DAY, false], [-1, false]] as const) {
            const moved = at(ms);
            assert.equal(bookingOf(rolesOf(moved), moved, yardDay).type, held ? "some" : "none", `${ms} ms past midnight`);
        }
    });

    test("a batch's bookings keep one minute apart: each booking's `at` as it is, every one of the batch in its slot", () => {
        const slots = East.compile(Allocation.slots(KilnBooking), []);
        const day = decodeBeast2For(YardPlan)(encodeBeast2For(YardPlan)(yardPlanDay));
        const batches = slots(yardDay, day, context).filter(slot => slot.bookings.length > 1);
        assert.deepEqual(batches.map(slot => [slot.lane, slot.at, slot.bookings.map(id => day.bookings.get(id)!.at)]), [
            ["B-3", new Date("2027-05-11T01:55:00Z"), [new Date("2027-05-11T01:55:00Z"), new Date("2027-05-11T01:56:00Z")]],
            ["B-2", new Date("2027-05-11T05:35:00Z"), [new Date("2027-05-11T05:35:00Z"), new Date("2027-05-11T05:36:00Z")]],
            ["B-2", new Date("2027-05-11T06:35:00Z"), [new Date("2027-05-11T06:35:00Z"), new Date("2027-05-11T06:36:00Z")]],
            ["B-1", new Date("2027-05-11T10:15:00Z"), [new Date("2027-05-11T10:15:00Z"), new Date("2027-05-11T10:16:00Z")]],
            ["B-3", new Date("2027-05-11T17:55:00Z"), [new Date("2027-05-11T17:55:00Z"), new Date("2027-05-11T17:56:00Z"), new Date("2027-05-11T17:57:00Z")]],
            ["B-2", new Date("2027-05-11T20:35:00Z"), [new Date("2027-05-11T20:35:00Z"), new Date("2027-05-11T20:36:00Z")]],
            ["B-3", new Date("2027-05-11T20:55:00Z"), [new Date("2027-05-11T20:55:00Z"), new Date("2027-05-11T20:56:00Z")]],
        ]);
    });
});

describe("a booking's row: its roles, its `values` and the defaults (B13)", () => {
    /** The booking kind over the yard's bookings, every one of the Allocation's roles mapped, as the examples declare it. */
    let values: StructType | undefined;
    let bare: StructType | undefined;
    East.function([], NullType, ($) => {
        const bookings = $.let(Record.bind(ex.kilnBookings));
        values = Schedule.events(bookings, {
            name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, request: "load",
            quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
        }).allocationValues;
        const minimal = $.let(Record.bind(ex.minimalBookings));
        bare = Schedule.events(minimal, {
            name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, request: "load", quantity: { field: "m3" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
        }).allocationValues;
    });
    const Values = StructType({ specBooked: StringType, specMeasured: StringType, gradeBooked: StringType, gradeMeasured: StringType, instruction: OptionType(StringType) });
    /** A request's starting fields, as bytes at the booking kind's own fields: the yard's `values`, or none without it. */
    const initialOf = (given: boolean) => East.compile(East.function([DictType(StringType, TimberLoad), StringType], OptionType(BlobType), ($, loads, key) => {
        const requests = given
            ? Allocation.requests(loads, { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }) })
            : Allocation.requests(loads, { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec) });
        const initial = $.const(allocationInitial(requests, values!));
        return initial(key);
    }), []);

    test("the booking kind's own fields are the ones no role maps: what a request's `values` gives a new booking", () => {
        assert.ok(values !== undefined && isTypeEqual(values, Values));
        assert.ok(bare !== undefined && isTypeEqual(bare, StructType({})), "a kind whose every field is a role has none of its own");
    });

    test("its roles come from its request: its key, and the quantity, kind and hold its accessors give", () => {
        const request = context.requests.get("LD-2231")!;
        assert.deepEqual([request.key, request.quantity, request.kind, request.hold], ["LD-2231", 21, some("MC12"), variant("days", 8)]);
    });

    test("its own fields are its request's `values`, as bytes at the booking kind's: LD-2231's spec booked and measured, its grade by its letter, its instruction", () => {
        const decode = decodeBeast2For(Values);
        const initial = initialOf(true)(yardRequests, "LD-2231");
        if (initial.type !== "some") assert.fail("expected LD-2231's starting fields");
        assert.ok(equalFor(Values)(decode(initial.value), {
            specBooked: "MC12", specMeasured: "MC12", gradeBooked: "R", gradeMeasured: "R2", instruction: some("Sticker every 600 mm before loading"),
        }));
        assert.equal(initialOf(true)(yardRequests, "LD-9999").type, "none", "no request, no fields");
    });

    test("without `values`, and for a reservation, a booking's own fields are their type's default", () => {
        assert.equal(initialOf(false)(yardRequests, "LD-2231").type, "none", "the booking kind's create gives each its type's default");
        assert.ok(equalFor(Values)(defaultValue(Values) as never, { specBooked: "", specMeasured: "", gradeBooked: "", gradeMeasured: "", instruction: none }));
    });
});

describe("a booking's own row where the app's functions read it: a fit from the bookings' record, a check in its context (B16)", () => {
    const Request = Allocation.Types.FitRequest();
    const Result = Allocation.Types.FitResult();
    const Context = Allocation.Types.CheckContext(KilnBooking);
    const fresh = () => decodeBeast2For(YardPlan)(encodeBeast2For(YardPlan)(yardPlanDay));

    test("an app's fit reads the subject booking's own row from the bookings' record (#1624): it refuses every kiln for a booking measured off its booked spec", () => {
        // The yard's own rule over the built-in ones: the request carries no row, so the function reads the subject's from the record.
        const offSpec = e3.function("allocation_spec_off_spec_fit", {
            inputs: [e3.index(ex.kilnBookings.indexes.kiln_bookings_by_time), ex.kilnBookings, ex.kilns, ex.requests],
            drafts: [ex.kilnBookings],
            args: [Request],
            output: Result,
        }, ($, bookingsByTime, bookings, kilnRows, loadRows, request) => {
            const roles = $.const(ex.yardBookingRoles);
            const day = $.let(new Map(), DictType(StringType, Schedule.Types.AllocationRoles));
            bookingsByTime.overlapping({ from: request.day, to: request.day.addDays(1n) }).each($, ($2, _carried, key) => { $2(day.insert(key, roles(bookings.get(key)))); });
            const read = $.const(ex.yardRead);
            const answer = $.const(Allocation.answer());
            const rule = $.const(Allocation.fit());
            return answer(request, read(day, kilnRows, loadRows), East.function([Allocation.Types.Candidate()], Allocation.Types.Fit, ($2, c) => {
                $2.match(c.booking, { some: ($3, id) => {
                    const row = $3.const(bookings.get(id));
                    $3.if(East.notEqual(row.specBooked, row.specMeasured), ($4) => {
                        $4.return(variant("refused", { group: "Off spec", reason: East.str`measured ${row.specMeasured} · booked ${row.specBooked}`, measure: variant("none", null) }));
                    });
                } });
                return rule(c);
            }), "ranked by load, kind and spare days; a booking off its spec goes nowhere");
        });
        const fit = (offSpec.body as EastIR<EastType[], EastType>).compile([]) as unknown as (...inputs: unknown[]) => ValueTypeOf<typeof Result>;
        // As the renderer sends it: encoded at the request type, and decoded where the fit runs.
        const ask = (booking: string, quantity: number) => decodeBeast2For(Request)(encodeBeast2For(Request)({
            day: yardDay, ask: variant("place", { subject: variant("booking", booking), quantity }), scope: new SortedMap([], byString),
        }));
        const answer = (booking: string, quantity: number) =>
            fit(indexEntries(ex.kilnBookings, ex.kilnBookings.indexes.kiln_bookings_by_time, yardBookingRows).entries, yardBookingRows, yardKilns, yardRequests, ask(booking, quantity));
        const off = answer("3113", 32);
        assert.ok([...off.resources.values()].every(f => f.type === "refused" && f.value.reason === "measured MC22 · booked MC08"));
        const on = answer("3101", 35);
        assert.ok([...on.resources.values()].some(f => f.type === "fits"), "a booking on its spec fits where the rules say");
    });

    test("an app's check reads each booking's own row: the plan day's bookings measured off their booked spec, flagged by key", () => {
        const check = East.compile(East.function([Context], ArrayType(Allocation.Types.Issue), ($, cx) => {
            const issues = $.let([], ArrayType(Allocation.Types.Issue));
            $.for(cx.plan.bookings, ($2, booking, id) => {
                $2.if(East.notEqual(booking.row.specBooked, booking.row.specMeasured), ($3) => {
                    $3(issues.pushLast({ kind: variant("custom", "Spec mismatch"), tone: variant("neutral", null), title: East.str`Booking ${id}`,
                        detail: East.str`Spec booked ${booking.row.specBooked} · measured ${booking.row.specMeasured}`, booking: some(id), resource: none, flag: some("≠ spec"), fix: none }));
                });
            });
            return issues;
        }), []);
        const loads = East.compile(Allocation.loads(KilnBooking), []);
        const plan = fresh();
        const cx = decodeBeast2For(Context)(encodeBeast2For(Context)({ day: yardDay, plan, context, loads: loads(yardDay, plan, context) }));
        assert.deepEqual(check(cx).map(i => i.booking), ["3102", "3105", "3106", "3108", "3112", "3113", "3115", "3116", "3117", "3119", "3121"].map(id => some(id)));
        assert.equal(check(cx).find(i => equalFor(OptionType(StringType))(i.booking, some("3113")))?.detail, "Spec booked MC08 · measured MC22");
    });

    test("each type over a day is a constructor of the row type: the same row the same type, another row another; a booking carries its row", () => {
        const makers: readonly ((row: EastType) => EastType)[] = [Allocation.Types.Booking, Allocation.Types.Day, Allocation.Types.CheckContext];
        for (const make of makers) {
            assert.ok(isTypeEqual(make(KilnBooking), make(KilnBooking)), make.name);
            assert.ok(!isTypeEqual(make(KilnBooking), make(IntegerType)), make.name);
        }
        // Over a reference record (#1551), the check's context holds its rows by key: a constructor of both row types.
        const over = Allocation.Types.CheckContext(KilnBooking, TimberLoad);
        assert.ok(isTypeEqual(over, Allocation.Types.CheckContext(KilnBooking, TimberLoad)));
        assert.ok(!isTypeEqual(over, Allocation.Types.CheckContext(KilnBooking, IntegerType)), "another reference row, another type");
        assert.ok(!isTypeEqual(over, Allocation.Types.CheckContext(KilnBooking)), "the bookings' rows alone, another type");
        assert.ok(isTypeEqual(over.fields.reference, DictType(StringType, TimberLoad)));
        assert.ok(isTypeEqual(over.fields.plan, Allocation.Types.CheckContext(KilnBooking).fields.plan), "beside the bookings' context as it is");
        assert.ok(isTypeEqual(Allocation.Types.Booking(IntegerType).fields.row, IntegerType));
        assert.ok(isTypeEqual(Allocation.Types.Status, SchedulePeriodStatusType), "a day's status is Schedule's period status");
        assert.ok(isTypeEqual(Allocation.Types.Day(IntegerType).fields.status, Allocation.Types.Status));
    });
});
