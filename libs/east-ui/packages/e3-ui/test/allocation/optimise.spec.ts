/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/**
 * The Allocation's `optimise` contract (#1409, east-workspace#1622): the
 * request — the day, the run and the rail's narrowing, no row — and the
 * answer, a patch of the bookings' record; the prop's refusals where the page is
 * built, and the drafts rule over the bookings and the days the board publishes as
 * it is evaluated; the payload's
 * `optimise`; and the yard's optimiser over its own records — the day's bookings
 * read through their interval index, the board's context built from the bays,
 * the kilns and the loads (`Allocation.context`) — a joint one: the kilns'
 * overloads moved and the day's links mended, then every load not yet booked
 * booked into a free bay slot and onto the kilns the fit ranks best, whole or
 * split; a load no kiln can take booked on none; answered as a patch. And the
 * warehouse's, over both kinds of a board of linked panels (#2093): what is due
 * booked into its lanes, on shelves that take it, and nothing else changed.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    DateTimeType, DictType, East, FloatType, IntegerType, NullType, PatchType, SortedMap, StringType, StructType, VariantType, compareFor, diffFor,
    equalFor, isTypeEqual, printFor, printType, some, variant, type EastIR, type EastType, type ValueTypeOf,
} from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import e3 from "@elaraai/e3";
import { RecordSliceWhereType } from "@elaraai/east-ui/internal";
import { Allocation, Data, Schedule } from "@elaraai/e3-ui";
import {
    AllocationPayloadType, Func, FuncBindingType, Record, allocationEdits, allocationOptimiseBinding, createAllocationPayload, type AllocationProps,
} from "@elaraai/e3-ui/internal";
import { Kiln, KilnBooking, MinimalBooking, YardPlan, yardRequests, yardBayRows, yardBookingRows, yardDay, yardKilns, yardSplitDay } from "./kiln-yard.js";
import { yardContext } from "./yard-context.js";
import { indexEntries } from "../index-entries.js";
import { patchedFor } from "../patches.js";
import { refusingPlatform } from "../refusing-platform.js";
import * as base from "./allocation.examples.js";
import * as ex from "./optimise.examples.js";
import * as wh from "./warehouse.js";

describeEast("Allocation — the optimiser's example (#1409, #1622)", test => {
    Assert.examples(test, { allocationOptimise: ex.allocationOptimise, allocationPanelsOptimise: ex.allocationPanelsOptimise });
}, { platformFns: TestImpl });

type Booking = ValueTypeOf<typeof KilnBooking>;
type Props = AllocationProps<typeof KilnBooking>;
const byString = compareFor(StringType), sameKey = equalFor(StringType);
const MinimalBookings = DictType(StringType, MinimalBooking);

/** Builds a payload's East function over the kiln yard's records, the props the test gives beside the base's — refused, if it is, as it is built. */
function payload(change: Partial<Props> | Readonly<Record<string, unknown>> = {}): void {
    East.function([], AllocationPayloadType, ($) => {
        const bookings = $.let(Record.bind(base.kilnBookings));
        const loads = $.let(Data.bind(base.requests));
        const yard = $.let(Data.bind(base.kilns));
        const bays = $.let(Data.bind(base.yardBays));
        const fit = $.let(Func.bind(base.yardFit));
        return createAllocationPayload({
            fit,
            events: { booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
            }) },
            resources: {
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max }),
            },
            requests: Allocation.requests(loads.read(), { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays) }),
            ...change,
        } as Props);
    });
}

/** The days a test's board publishes: a record of the test's own, each day keyed by its UTC midnight, open or issued. */
const specDays = e3.record("allocation_optimise_spec_days", DictType(DateTimeType, StructType({ state: VariantType({ open: NullType, issued: NullType }) })), {
    initial: new Map(),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/**
 * The board's optimiser over the bookings — and the days it publishes, where `withDays` — evaluated as the page is: the check
 * its tag makes (`allocationOptimiseBinding`, over `allocationEdits`), alone — the payload around it reads the kilns as it
 * is evaluated, which a spec reads from no e3.
 */
function evaluated(def: unknown, withDays = false): ValueTypeOf<typeof FuncBindingType> {
    return East.compile(East.function([], FuncBindingType, ($) => {
        const bookings = $.let(Record.bind(base.kilnBookings));
        const days = $.let(Record.bind(specDays));
        const optimise = $.let(Func.bind(def as never));
        const kind = Schedule.events(bookings, {
            name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, request: "load",
            quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
        });
        const periods = withDays ? Schedule.periods(days, { every: "day", status: { field: "state", draft: "open", published: "issued" } }) : undefined;
        return allocationOptimiseBinding(optimise, ex.KilnBookings, allocationEdits(kind as never, periods));
    }), refusingPlatform)();
}

describe("the types (#1622)", () => {
    test("OptimiseRequest is the day, the run and each rail source's narrowing, and no row; OptimiseResult(D) a patch of the bookings' record", () => {
        assert.ok(isTypeEqual(Allocation.Types.OptimiseRequest, StructType({ day: DateTimeType, run: IntegerType, slice: DictType(StringType, RecordSliceWhereType) })));
        assert.ok(isTypeEqual(Allocation.Types.OptimiseResult(ex.KilnBookings), StructType({ bookings: PatchType(ex.KilnBookings) })));
        assert.equal(isTypeEqual(Allocation.Types.OptimiseResult(MinimalBookings), Allocation.Types.OptimiseResult(ex.KilnBookings)), false);
        assert.throws(() => Allocation.Types.OptimiseResult(KilnBooking as unknown as DictType<EastType, EastType>), {
            message: `Allocation.Types.OptimiseResult: is given ${printType(KilnBooking)} — it takes the bookings' record type, a Dict of bookings by their key: DictType(StringType, Booking), or DictType(IntegerType, Booking) for bookings keyed by number`,
        });
    });

    test("the payload carries the optimiser's runs, each its binding, or none", () => {
        assert.ok(isTypeEqual(AllocationPayloadType.fields.optimise.value.fields.run, FuncBindingType));
    });
});

describe("`optimise`: Func.bind of an e3.function from OptimiseRequest to OptimiseResult(D), the bookings' record listed in its drafts where it reads it", () => {
    test("the yard's optimiser is taken, its binding naming the bookings it lists and the records it reads; without the prop the board builds as before", () => {
        assert.doesNotThrow(() => payload({ optimise: Func.bind(ex.yardOptimise) }));
        assert.doesNotThrow(() => payload());
        const binding = evaluated(ex.yardOptimise);
        assert.ok(equalFor(FuncBindingType)(binding, { name: "yard_optimise", drafts: ["kiln_bookings"], reads: ["kiln_bookings", "kilns", "requests", "yard_bays"] }),
            printFor(FuncBindingType)(binding));
    });

    test("one that reads the bookings and does not list them in `drafts` fails the page as it is evaluated, naming the record", () => {
        const undrafted = e3.function("allocation_optimise_spec_undrafted", {
            inputs: [e3.index(base.kilnBookings.indexes.kiln_bookings_by_time)], args: [Allocation.Types.OptimiseRequest], output: Allocation.Types.OptimiseResult(ex.KilnBookings),
        }, ($) => {
            const held = $.const(new Map(), ex.KilnBookings);
            return { bookings: East.diff(held, held) };
        });
        assert.doesNotThrow(() => payload({ optimise: Func.bind(undrafted) }), "built, it stands: the record is named by a value");
        assert.throws(() => evaluated(undrafted), (error: Error) => error.message.includes(
            "Allocation: `optimise` is the function 'allocation_optimise_spec_undrafted', which reads the record 'kiln_bookings' that the Allocation edits " +
            "and does not list it in `drafts` — it would plan around edits it cannot see: list it, drafts: [kiln_bookings], beside the function's inputs"));
    });

    test("one that reads the days the board publishes and does not list them fails the page as it is evaluated, naming the days' record: their unsaved status is the board's; a board that publishes none edits none", () => {
        const undrafted = e3.function("allocation_optimise_spec_days_undrafted", {
            inputs: [specDays], args: [Allocation.Types.OptimiseRequest], output: Allocation.Types.OptimiseResult(ex.KilnBookings),
        }, ($) => {
            const held = $.const(new Map(), ex.KilnBookings);
            return { bookings: East.diff(held, held) };
        });
        assert.throws(() => evaluated(undrafted, true), (error: Error) => error.message.includes(
            "Allocation: `optimise` is the function 'allocation_optimise_spec_days_undrafted', which reads the record 'allocation_optimise_spec_days' that the " +
            "Allocation edits and does not list it in `drafts` — it would plan around edits it cannot see: list it, drafts: [allocation_optimise_spec_days], beside the function's inputs"));
        assert.doesNotThrow(() => evaluated(undrafted, false));
    });

    test("one answering a patch of another record, or asking the rows themselves, is refused naming what it answers or asks; a value that is no Func.bind handle naming the signature", () => {
        const otherRows = e3.function("allocation_optimise_spec_other_rows", { inputs: [], args: [Allocation.Types.OptimiseRequest], output: Allocation.Types.OptimiseResult(MinimalBookings) }, ($) => {
            const held = $.const(new Map(), MinimalBookings);
            return { bookings: East.diff(held, held) };
        });
        assert.throws(() => payload({ optimise: Func.bind(otherRows) as never }), {
            message: `Allocation: \`optimise\` answers ${printType(Allocation.Types.OptimiseResult(MinimalBookings))}, not Allocation.Types.OptimiseResult(${printType(ex.KilnBookings)}) — ` +
                "a patch of each record the Allocation edits",
        });
        const AsksRows = StructType({ day: DateTimeType, run: IntegerType, bookings: ex.KilnBookings });
        const asksRows = e3.function("allocation_optimise_spec_asks_rows", { inputs: [], args: [AsksRows], output: Allocation.Types.OptimiseResult(ex.KilnBookings) }, ($) => {
            const held = $.const(new Map(), ex.KilnBookings);
            return { bookings: East.diff(held, held) };
        });
        assert.throws(() => payload({ optimise: Func.bind(asksRows) as never }), {
            message: `Allocation: \`optimise\` asks ${printType(AsksRows)}, not Allocation.Types.OptimiseRequest — ` +
                "a request carries the period in view, the run's number and the page's narrowing, and no row: the function reads what it needs from the workspace",
        });
        assert.throws(() => payload({ optimise: East.value("yard_optimise") as never }), {
            message: "Allocation: `optimise` is Func.bind of the app's e3.function from Allocation.Types.OptimiseRequest to Allocation.Types.OptimiseResult(D), " +
                `D the bookings' record type — here ${printType(ex.KilnBookings)} — the period in view and the page's narrowing in, a patch of each record the Allocation edits out`,
        });
    });
});

describe("the yard's optimiser over its own records: a joint one — the day's links mended, then every waiting load booked and linked", () => {
    type Loads = typeof yardRequests;
    type Kilns = typeof yardKilns;
    const optimise = (ex.yardOptimise.body as EastIR<EastType[], EastType>).compile([]) as unknown as (...inputs: unknown[]) => { bookings: unknown };
    const patched = patchedFor(ex.KilnBookings);
    /** The bookings a run over a day leaves, over the yard's bookings as they stand, its loads and its kilns; and its answer. */
    const run = (day: Date, given: { bookings?: ReadonlyMap<string, Booking>; loads?: Loads; kilns?: Kilns; run?: bigint } = {}) => {
        const rows = given.bookings ?? yardBookingRows;
        const answer = optimise(indexEntries(base.kilnBookings, base.kilnBookings.indexes.kiln_bookings_by_time, rows).entries, rows,
            given.loads ?? yardRequests, given.kilns ?? yardKilns, yardBayRows, { day, run: given.run ?? 1n, slice: new Map() }).bookings;
        return { answer, after: patched(rows, answer) };
    };
    /** A day's bookings, the yard's rows by key. */
    const bookingsOf = (day: Date, rows: ReadonlyMap<string, Omit<Booking, "kilns"> & { kilns: ReadonlyMap<string, number> }> = yardBookingRows) =>
        new SortedMap<string, Booking>([...rows].filter(([, booking]) => booking.at >= day && booking.at.getTime() < day.getTime() + 86_400_000)
            .map(([id, row]) => [id, { ...row, kilns: new SortedMap([...row.kilns], byString) }] as const), byString);
    const sameBooking = equalFor(KilnBooking), sameKilns = equalFor(DictType(StringType, FloatType));
    /** The day as the board reads it, from the yard's rows: what the loads and the check read. */
    const planOf = (bookings: SortedMap<string, Booking>): ValueTypeOf<typeof YardPlan> => ({
        status: variant("draft", null),
        bookings: new SortedMap([...bookings].map(([id, row]) => [id, {
            lane: row.bay, at: row.at, request: row.load, quantity: row.m3, kind: row.spec, hold: row.dryFor, allocations: new SortedMap([...row.kilns], byString), row,
        }] as const), byString),
    });
    const loads = East.compile(Allocation.loads(KilnBooking), []);
    const check = East.compile(Allocation.check(KilnBooking), []);
    /** The kinds of the built-in checks' issues over a day's bookings. */
    const issuesOf = (day: Date, bookings: SortedMap<string, Booking>) => check(day, planOf(bookings), yardContext).map((issue) => issue.kind.type);
    const sum = (kilns: ReadonlyMap<string, number>) => [...kilns.values()].reduce((total, part) => total + part, 0);
    const bookings = bookingsOf(yardDay);
    /** The loads the day has not booked, in the loads' order. */
    const bookedBefore = new Set([...bookings.values()].flatMap((booking) => booking.load.type === "some" ? [booking.load.value] : []));
    const waiting = [...yardContext.requests.keys()].filter((code) => !bookedBefore.has(code));

    test("every booking the day held keeps its slot and its load; the one kiln over its maximum, K-207, gives the 4 m³ over of its latest booking to a kiln with room for it, and no kiln is over after", () => {
        assert.deepEqual(issuesOf(yardDay, bookings).filter((kind) => kind === "over"), ["over"]);
        const { after: rows } = run(yardDay);
        const result = bookingsOf(yardDay, rows);
        for (const [key, booking] of bookings) {
            const after = result.get(key)!;
            assert.ok(sameBooking({ ...after, kilns: booking.kilns }, booking), `${key} keeps its slot, its load and its own fields`);
            if (key !== "3109") assert.ok(sameKilns(after.kilns, booking.kilns), `${key} keeps its kilns`);
        }
        const moved = result.get("3109")!;
        assert.deepEqual([moved.kilns.get("K-207"), moved.kilns.size, sum(moved.kilns)], [40, 2, 44]);
        const after = loads(yardDay, planOf(result), yardContext);
        assert.ok([...after].every(([kiln, load]) => load.fill <= yardContext.resources.get(kiln)!.max), "no kiln over its maximum");
        assert.deepEqual(issuesOf(yardDay, result).filter((kind) => kind === "over"), []);
        // The other days' bookings, which the run read none of, are as they were
        for (const [key, booking] of yardBookingRows) if (!bookings.has(key) && !key.startsWith("elara-")) assert.ok(sameBooking(bookingsOf(booking.at, rows).get(key)!, bookingsOf(booking.at).get(key)!), key);
    });

    test("every load not yet booked is booked into a free slot, in the loads' order, under a key of the run's own — and onto kilns with room for it, whole on the best fit or split", () => {
        const result = bookingsOf(yardDay, run(yardDay).after);
        const added = [...result].filter(([key]) => !bookings.has(key));
        assert.deepEqual(waiting, ["LD-2231", "LD-2232", "LD-2233", "LD-2234", "LD-2235", "LD-2236"]);
        assert.deepEqual(added.map(([key, booking]) => [key, booking.load]), waiting.map((code) => [`elara-1-${code}`, some(code)]));
        // Each new booking's slot is free: no other booking, held or new, in that bay at that time; the slots in time then lane order, the earliest first.
        const slotOf = (booking: Booking): string => `${booking.at.getTime()} ${booking.bay}`;
        const held = new Set([...bookings.values()].map(slotOf));
        const slots = added.map(([, booking]) => slotOf(booking));
        assert.equal(new Set(slots).size, slots.length, "each new booking its own slot");
        assert.ok(slots.every((slot) => !held.has(slot)), "no new booking in a held slot");
        const order = added.map(([, booking]) => [booking.at.getTime(), booking.bay] as const);
        assert.ok(order.every((slot, i) => i === 0 || order[i - 1]![0] < slot[0] || (order[i - 1]![0] === slot[0] && order[i - 1]![1] < slot[1])), "the day's free slots, first to last");
        assert.deepEqual([added[0]![1].bay, added[0]![1].at], ["B-1", new Date("2027-05-11T00:15:00Z")], "the day's first free slot: B-1 at 00:15");
        // Each on kilns, whole: four take one kiln each, two no one kiln had room for are split.
        assert.ok(added.every(([, booking]) => booking.kilns.size > 0), "every load linked");
        assert.deepEqual(added.map(([, booking]) => sum(booking.kilns)), added.map(([, booking]) => booking.m3));
        assert.deepEqual(added.map(([, booking]) => booking.kilns.size > 1), [false, false, false, true, true, false]);
        // The fit's rules held: no kiln over its maximum, none busy, and no hold run into a next job the day did not run into before.
        const after = issuesOf(yardDay, result);
        assert.deepEqual(after.filter((kind) => kind === "unlinked" || kind === "unallocated" || kind === "over"), []);
        assert.equal(after.filter((kind) => kind === "overlap").length, issuesOf(yardDay, bookings).filter((kind) => kind === "overlap").length);
    });

    test("a new booking carries its load's m³, spec and drying time, its spec booked as measured, on the kiln the fit ranks best for it", () => {
        const booking = bookingsOf(yardDay, run(yardDay).after).get("elara-1-LD-2231")!;
        const load = yardContext.requests.get("LD-2231")!;
        assert.deepEqual([booking.m3, booking.spec, booking.dryFor, booking.specBooked, booking.specMeasured, booking.gradeBooked, booking.gradeMeasured, booking.instruction.type],
            [load.quantity, load.kind, load.hold, "MC12", "MC12", "", "", "none"]);
        // The Hall A kiln with room for its 21 m³ and a gap for its 8-day hold.
        assert.deepEqual([...booking.kilns], [["K-107", 21]]);
    });

    test("links alone: a day with no load waiting and a booking partly allocated — Wed 12's LD-2232, 4 m³ of its 30 on no kiln — has the 4 m³ placed, and nothing booked", () => {
        const wed = bookingsOf(yardSplitDay);
        assert.deepEqual(issuesOf(yardSplitDay, wed).filter((kind) => kind === "unallocated"), ["unallocated"]);
        const result = bookingsOf(yardSplitDay, run(yardSplitDay, { loads: new SortedMap([], byString) }).after);
        assert.deepEqual([...result.keys()], [...wed.keys()]);
        const booking = result.get("3201")!;
        assert.deepEqual([booking.kilns.get("K-208"), booking.kilns.get("K-601"), booking.kilns.size, sum(booking.kilns)], [6, 20, 3, 30]);
        for (const key of ["3202", "3203"]) assert.ok(sameBooking(result.get(key)!, wed.get(key)!), `${key} as it was`);
        assert.deepEqual(issuesOf(yardSplitDay, result).filter((kind) => kind === "unallocated"), []);
    });

    test("links may be empty: with every kiln busy, the loads are booked into their slots on no kiln, and the kiln over its maximum stays so, for the planner", () => {
        const busy = new SortedMap<string, ValueTypeOf<typeof Kiln>>([...yardKilns].map(([key, kiln]): [string, ValueTypeOf<typeof Kiln>] => [key, {
            ...kiln, charges: [{ label: "charge", start: new Date(yardDay.getTime() - 86_400_000), end: new Date(yardDay.getTime() + 86_400_000) }],
        }]), byString);
        const result = bookingsOf(yardDay, run(yardDay, { kilns: busy }).after);
        const added = [...result].filter(([key]) => !bookings.has(key));
        assert.deepEqual(added.map(([, booking]) => [booking.load.type, booking.kilns.size]), waiting.map(() => ["some", 0]));
        assert.ok(sameBooking(result.get("3109")!, bookings.get("3109")!), "the overloaded kiln's booking as it was");
        assert.equal(issuesOf(yardDay, result).filter((kind) => kind === "over" || kind === "unlinked").length, 7);
    });

    test("a day with nothing left to do is answered with a patch that changes nothing", () => {
        const { after } = run(yardDay);
        const { answer } = run(yardDay, { bookings: after, run: 2n });
        const unchanged = diffFor(ex.KilnBookings)(new SortedMap([], byString), new SortedMap([], byString));
        assert.ok(equalFor(PatchType(ex.KilnBookings))(answer as never, unchanged), printFor(PatchType(ex.KilnBookings))(answer as never));
    });
});

describe("the warehouse's optimiser over both its kinds (#2093): what is due booked into its lanes, on shelves that take it", () => {
    type Rows = ReadonlyMap<string, ValueTypeOf<typeof wh.WarehouseBooking>>;
    const optimise = (wh.warehouseOptimise.body as EastIR<EastType[], EastType>).compile([]) as unknown as (...inputs: unknown[]) => { events: { deliveries: unknown; runs: unknown } };
    const patched = patchedFor(wh.WarehouseBookings), sameRow = equalFor(wh.WarehouseBooking);
    const lanes = (names: readonly string[]) => new SortedMap(names.map((name) => [name, { name }] as const), byString);
    const orders = wh.warehouseOrderRows, pulls = wh.warehousePullRows;
    /** What a run over Tue 11 leaves of each record, over the bookings given. */
    const run = (ins: Rows = wh.warehouseDeliveryRows, outs: Rows = wh.warehouseRunRows, number = 1n) => {
        const { events } = optimise(ins, outs, orders, pulls, lanes(["Bay 1", "Bay 2", "Bay 3"]), lanes(["Line 1", "Line 2", "Line 3"]), wh.warehouseShelfRows, { day: wh.warehouseDay, run: number, slice: new Map() });
        return { ins: patched(ins, events.deliveries) as Rows, outs: patched(outs, events.runs) as Rows };
    };
    const after = run(), added = (was: Rows, now: Rows) => [...now].filter(([id]) => !was.has(id));
    const clock = (at: Date) => at.toISOString().slice(8, 16).replace("T", " ");

    test("every order due by the day is booked, under a key of the run's own, and one due later waits; no booking there was is changed", () => {
        assert.deepEqual(added(wh.warehouseDeliveryRows, after.ins).map(([id]) => id), ["elara-1-D-4511", "elara-1-D-4512", "elara-1-D-4513"]);
        assert.deepEqual(added(wh.warehouseRunRows, after.outs).map(([id]) => id), ["elara-1-U-7121", "elara-1-U-7122"]);
        for (const [was, now] of [[wh.warehouseDeliveryRows, after.ins], [wh.warehouseRunRows, after.outs]] as const) for (const [id, row] of was) assert.ok(sameRow(now.get(id)!, row), id);
    });

    test("each is in a lane free for all of it, as long as its order says, between the hours the panel draws", () => {
        for (const [was, now, book, opens, closes] of [[wh.warehouseDeliveryRows, after.ins, orders, 6, 15], [wh.warehouseRunRows, after.outs, pulls, 6, 22]] as const) {
            for (const [id, row] of added(was, now)) {
                const order = book.get(row.order.type === "some" ? row.order.value : "")!;
                assert.equal(row.end.getTime() - row.start.getTime(), order.hours * 3_600_000, id);
                assert.ok(row.start.getTime() >= wh.warehouseDay.getTime() + opens * 3_600_000 && row.end.getTime() <= wh.warehouseDay.getTime() + closes * 3_600_000, `${id} ${clock(row.start)} to ${clock(row.end)}`);
                const over = [...now].filter(([other, b]) => !sameKey(other, id) && sameKey(b.lane, row.lane) && b.start < row.end && b.end > row.start);
                assert.deepEqual(over.map(([other]) => other), []);
            }
        }
    });

    test("each is whole on one shelf, and no shelf is drawn below nothing nor filled past its most to the end of its day, which is as far as the fit's rule reads", () => {
        for (const row of [...added(wh.warehouseDeliveryRows, after.ins), ...added(wh.warehouseRunRows, after.outs)].map(([, b]) => b)) assert.deepEqual([...row.shelves.values()], [row.pallets]);
        const movesOf = East.compile(wh.warehouseMoves, []);
        const moves = [...[...after.ins].flatMap(([id, b]) => movesOf(wh.LANDS, id, b)), ...[...after.outs].flatMap(([id, b]) => movesOf(wh.DRAWN, id, b))];
        const ends = wh.warehouseNextDay.getTime();
        // At one instant what lands is there before what is drawn.
        moves.sort((a, b) => a.at.getTime() - b.at.getTime() || (a.flow.type === "in" ? 0 : 1) - (b.flow.type === "in" ? 0 : 1));
        for (const [shelf, { counted, max }] of wh.warehouseShelfRows) {
            let has = counted;
            for (const move of moves.filter(({ resource, at }) => sameKey(resource, shelf) && at.getTime() < ends)) {
                has += move.flow.type === "in" ? move.quantity : -move.quantity;
                assert.ok(has >= 0 && has <= max, `${shelf} has ${has} at ${clock(move.at)}`);
            }
        }
    });

    test("a run over what it left books nothing again", () => {
        const again = run(after.ins, after.outs, 2n);
        assert.deepEqual([added(after.ins, again.ins), added(after.outs, again.outs)], [[], []]);
    });
});
