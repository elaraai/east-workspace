/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's linked panels: the boards an app may declare, each built
 * and evaluated over its own records (`reading-platform.ts`) — a warehouse's
 * bays, shelves and lines; a hospital's theatres, wards and desks; two kinds
 * landing on one resource from both sides; resources on the left that one kind
 * draws from; and the kiln yard with panels and no stock — what each refuses
 * at build, in its words; what fails to compile; and a booking read and
 * written back.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, BlobType, DateTimeType, DictType, East, FloatType, IntegerType, NullType, OptionType, SortedMap, StringType, StructType, compareFor, decodeBeast2For,
    encodeBeast2For, equalFor, none, printType, some, variant, type EastType, type ValueTypeOf, type ExprType,
} from "@elaraai/east";
import { Slice, TimeStepType } from "@elaraai/east-ui";
import e3 from "@elaraai/e3";
import { Allocation, Data, Func, Record, Schedule, type AllocationKinds, type AllocationKindsProps } from "@elaraai/e3-ui";
import {
    AllocationPayloadType, FuncBindingType, ScheduleAllocationBookingType, allocationOptimiseBinding, createAllocationPayload,
} from "@elaraai/e3-ui/internal";
import { refusingPlatform } from "../refusing-platform.js";
import * as yard from "./allocation.examples.js";
import { KilnBooking, yardBayRows, yardBookingRows, yardDay, yardKilns, yardRequests } from "./kiln-yard.js";
import { readingPlatform } from "./reading-platform.js";
import * as windows from "./delivery-windows.js";
import * as wh from "./warehouse.js";

type Payload = ValueTypeOf<typeof AllocationPayloadType>;
type Step = ValueTypeOf<typeof TimeStepType>;
type Roles = ValueTypeOf<typeof ScheduleAllocationBookingType>;

const byString = compareFor(StringType);
const sameRoles = equalFor(ScheduleAllocationBookingType);
const sameStep = equalFor(TimeStepType);
const sameBytes = equalFor(BlobType);
const DAY = 86_400_000;
const nextDay = new Date(wh.warehouseDay.getTime() + DAY);
/** A bin the same in every period. */
const same = (step: Step) => ({ day: step, week: step, month: step });
/** What an evaluated payload names, without its functions: its kinds, its holders, its panels and its first view. */
const shape = (payload: Payload) => ({
    kinds: payload.kinds.map((kind) => [kind.booking.kind.key, kind.booking.lanes, kind.booking.allocations, kind.source]),
    flows: payload.kinds.map((kind) => [kind.booking.flow.type, kind.booking.span, kind.booking.landing]),
    holders: [...payload.holders].map(([slot, holder]) => [slot, holder.resources.length, holder.stocks.type]),
    panels: payload.panels.map((panel) => [panel.slot, panel.axis.type]),
    period: payload.settings.period.type, open: payload.settings.open,
});
/** A kind's stored bookings of a stretch of time. */
const stored = (payload: Payload, kind: number, from: Date, to: Date) => {
    const rows = payload.kinds[kind]!.booking.rows(from, to);
    if (rows.type !== "some") assert.fail("the record is read whole: its rows are at hand");
    return rows.value;
};

// ============================================================================
// The warehouse: bays, shelves and lines
// ============================================================================

/** The warehouse's records, as they are read. */
const warehouse = readingPlatform({
    warehouse_deliveries: wh.warehouseDeliveryRows, warehouse_runs: wh.warehouseRunRows, warehouse_shelves: wh.warehouseShelfRows,
    warehouse_orders: new SortedMap([["D-4466", { code: "D-4466", goods: "Chilled", pallets: 24, hours: 1.5, due: wh.warehouseDay }]], byString),
    warehouse_pulls: new SortedMap([["U-7101", { code: "U-7101", goods: "Bulk", pallets: 12, hours: 2, due: wh.warehouseDay }]], byString),
    warehouse_bays: new SortedMap(["Bay 1", "Bay 2", "Bay 3"].map((name) => [name, { name }] as const), byString),
    warehouse_lines: new SortedMap(["Line 1", "Line 2", "Line 3"].map((name) => [name, { name }] as const), byString),
});

/** What the warehouse's board is given before a test changes it, and the records it is bound over. */
interface Base { readonly props: Props; readonly deliveries: unknown; readonly runs: unknown; readonly shelves: { read(): never } }
type Props = Readonly<Record<"panels" | "events" | "resources" | "requests" | "fit", never>>;

/** The deliveries' options and the runs', as the board declares them. */
const DELIVERIES = {
    name: "Delivery", icon: "box", start: "start", end: "end", resource: { field: "lane", of: "bays" }, request: { field: "order", of: "orders" },
    quantity: { field: "pallets", unit: "pal" }, allocations: { field: "shelves", of: "shelves", lands: "lands" },
};
const RUNS = {
    name: "Run", icon: "play", start: "start", end: "end", resource: { field: "lane", of: "lines" }, request: { field: "order", of: "pulls" },
    quantity: { field: "pallets", unit: "pal" }, allocations: { field: "shelves", of: "shelves", flow: "out" },
};
/** A shelf's accessors; `stock` left out for shelves that keep none. */
const SHELVES = { name: "Shelves", icon: "boxes-stacked", label: (s: { name: unknown }) => s.name, min: () => 0.0, max: (s: { max: unknown }) => s.max };
const STOCK = { stock: (s: { countedAt: unknown; counted: unknown }) => ({ at: s.countedAt, quantity: s.counted }) };

/** The warehouse's payload program, the props a test gives beside or in place of the board's own: refused, if it is, as it is built. */
function board(change: (base: Base) => object = () => ({})) {
    return East.function([], AllocationPayloadType, ($) => {
        const deliveries = $.let(Record.bind(wh.warehouseDeliveries)), runs = $.let(Record.bind(wh.warehouseRuns));
        const orders = $.let(Data.bind(wh.warehouseOrders)), pulls = $.let(Data.bind(wh.warehousePulls));
        const shelves = $.let(Data.bind(wh.warehouseShelves)), bays = $.let(Data.bind(wh.warehouseBays)), lines = $.let(Data.bind(wh.warehouseLines));
        const fit = $.let(Func.bind(wh.warehouseShelfFit));
        const waiting = (rows: unknown, values: object = {}) => Allocation.requests(rows as never, {
            label: (o: { code: unknown }) => o.code, quantity: (o: { pallets: unknown }) => o.pallets, duration: (o: { hours: never }) => variant("hours", o.hours), ...values,
        } as never);
        const lane = (rows: unknown, name: string, icon: string) => Schedule.resources(rows as never, { name, icon, label: (l: { name: unknown }) => l.name } as never);
        const props = {
            panels: [
                { of: "bays", every: variant("minutes", 30), hours: { from: 6, to: 15 } }, { of: "shelves", every: { day: variant("hours", 4) } },
                { of: "lines", every: variant("hours", 1), hours: { from: 6, to: 22 } },
            ],
            events: { deliveries: Schedule.events(deliveries as never, DELIVERIES as never), runs: Schedule.events(runs as never, RUNS as never) },
            resources: {
                bays: lane(bays.read(), "Bays", "truck-ramp-box"), shelves: Schedule.resources(shelves.read() as never, { ...SHELVES, ...STOCK } as never),
                lines: lane(lines.read(), "Lines", "industry"),
            },
            requests: { orders: waiting(orders.read(), { values: () => ({ note: some("booked") }) }), pulls: waiting(pulls.read()) },
            fit: { deliveries: fit, runs: fit },
        } as unknown as Props;
        return createAllocationPayload({ ...props, ...change({ props, deliveries, runs, shelves: shelves as never }) } as never);
    });
}
/** The warehouse's payload, evaluated over its records. */
const evaluated = (change?: (base: Base) => object): Payload => East.compile(board(change), warehouse)();
/** Holds a board to being refused as it is built, in these words. */
const refused = (change: (base: Base) => object, message: string): void => { assert.throws(() => board(change), { message }); };
/** The board's props with a change to one of its slots. */
const within = (props: Props, prop: keyof Props, change: object): object => ({ [prop]: { ...(props[prop] as object), ...change } });

describe("the warehouse: bays, shelves and lines, a kind booking into each side and one stock between", () => {
    const payload = evaluated((base) => ({
        view: { period: "day", open: ["bays"] }, library: [Allocation.library.requests("orders"), Allocation.library.requests("pulls"), Allocation.library.resources()],
        columns: { deliveries: [{ key: "note", label: "Note", text: (b: { note: { unwrap(tag: "some", otherwise: () => string): unknown } }) => b.note.unwrap("some", () => "") }] },
        labels: { resource: { one: "Shelf", other: "Shelves" }, stock: { name: "Held" }, kinds: {
            deliveries: { lane: "Bay", request: { one: "Delivery", other: "Deliveries" } }, runs: { lane: "Line", request: "Run", booking: "Run", groups: { ready: "Due today" } },
        } }, ...within(base.props, "events", {}),
    }));

    test("each kind joins two panels, its requests under their own slot; the shelves keep stock, and the board opens as it says", () => {
        assert.deepEqual(shape(payload), {
            kinds: [["deliveries", "bays", "shelves", "orders"], ["runs", "lines", "shelves", "pulls"]],
            flows: [["in", true, true], ["out", true, false]],
            holders: [["shelves", 12, "some"]],
            panels: [["bays", "vertical"], ["shelves", "horizontal"], ["lines", "vertical"]],
            period: "day", open: ["bays"],
        });
        assert.deepEqual(payload.kinds.map((kind) => kind.lanes.map((lane) => lane.key)), [["Bay 1", "Bay 2", "Bay 3"], ["Line 1", "Line 2", "Line 3"]]);
        const stocks = payload.holders.get("shelves")!.stocks;
        if (stocks.type !== "some") assert.fail("the shelves keep stock");
        assert.deepEqual([...stocks.value].map(([key, stock]) => [key, stock.at, stock.quantity]),
            [...wh.warehouseShelfRows].map(([key, shelf]) => [key, shelf.countedAt, shelf.counted]));
    });

    test("each panel's bin is resolved for every period, and its hours; a kind's slots are its lanes' panel's bin", () => {
        const [bays, shelves, lines] = payload.panels;
        assert.deepEqual([bays!.name, bays!.icon, shelves!.name, lines!.name], ["Bays", "truck-ramp-box", "Shelves", "Lines"]);
        assert.deepEqual([bays!.every, shelves!.every, lines!.every],
            [same(variant("minutes", 30)), { day: variant("hours", 4), week: variant("days", 1), month: variant("days", 1) }, same(variant("hours", 1))]);
        assert.deepEqual([bays!.hours, shelves!.hours, lines!.hours], [{ from: 6, to: 15 }, { from: 0, to: 24 }, { from: 6, to: 22 }]);
        assert.ok(sameStep(payload.kinds[0]!.every, variant("minutes", 30)) && sameStep(payload.kinds[1]!.every, variant("hours", 1)));
    });

    test("a kind's own: its fit, its columns, its durations, its nouns over the board's, and the library's tab of its requests", () => {
        assert.deepEqual(payload.kinds.map((kind) => kind.fit.type === "some" ? kind.fit.value.name : ""), ["warehouse_shelf_fit", "warehouse_shelf_fit"]);
        assert.deepEqual(payload.kinds.map((kind) => kind.columns.map((column) => column.key)), [["note"], []]);
        assert.ok(sameStep(payload.kinds[0]!.durations.get("D-4466")!, variant("hours", 1.5)));
        const [deliveries, runs] = payload.kinds.map((kind) => kind.labels);
        assert.deepEqual([deliveries!.lane.one, deliveries!.request.other, deliveries!.resource.other, deliveries!.booking.one, deliveries!.groups.ready],
            ["Bay", "Deliveries", "Shelves", "Booking", "Ready around now"]);
        assert.deepEqual([runs!.lane.one, runs!.request.other, runs!.resource.other, runs!.booking.one, runs!.groups.ready], ["Line", "Runs", "Shelves", "Run", "Due today"]);
        assert.deepEqual(payload.stock, { name: "Held", before: "On hand", in: "Lands", out: "Drawn", left: "Left" });
        assert.deepEqual(payload.library, [variant("requests", "orders"), variant("requests", "pulls"), variant("resources", null)]);
    });

    test("Tue 11's bookings are the design's: eleven deliveries and twelve runs, D-4466 as 3102 on S-A2 from 09:30 to 11:00", () => {
        const deliveries = stored(payload, 0, wh.warehouseDay, nextDay);
        assert.deepEqual([deliveries.size, stored(payload, 1, wh.warehouseDay, nextDay).size], [11, 12]);
        assert.ok(sameRoles(deliveries.get("3102")!.roles, {
            at: new Date("2027-05-11T09:30:00Z"), end: some(new Date("2027-05-11T11:00:00Z")), lane: "Bay 1", request: some("D-4466"), quantity: 24,
            allocations: new SortedMap([["S-A2", 24]], byString), lands: new SortedMap<string, Date>([], byString), amounts: new SortedMap<Date, number>([], compareFor(DateTimeType)), hold: variant("days", 1), kind: none,
        }));
    });

    const bytesOf = encodeBeast2For(wh.WarehouseBooking), rowOf = decodeBeast2For(wh.WarehouseBooking);
    /** A delivery on two shelves, one of them set to land at 14:00. */
    const split: ValueTypeOf<typeof wh.WarehouseBooking> = {
        lane: "Bay 1", start: new Date("2027-05-11T09:30:00Z"), end: new Date("2027-05-11T11:00:00Z"), order: some("D-4466"), pallets: 24,
        shelves: new SortedMap([["S-A1", 10], ["S-A2", 14]], byString), lands: new SortedMap([["S-A2", new Date("2027-05-11T14:00:00Z")]], byString), note: some("two lorries"),
    };

    test("a booking read and written back is the same bytes, every one of the month's and one with a landing of its own", () => {
        const { read, write } = payload.kinds[0]!.booking;
        for (const row of [split, ...wh.warehouseDeliveryRows.values()]) {
            const bytes = bytesOf(row);
            assert.ok(sameBytes(write(bytes, read(bytes)), bytes));
        }
        const runs = payload.kinds[1]!.booking;
        for (const row of wh.warehouseRunRows.values()) {
            const bytes = bytesOf(row);
            assert.ok(sameBytes(runs.write(bytes, runs.read(bytes)), bytes));
        }
    });

    test("`lands` stays sparse: only the allocation that lands later is there, read and written, whatever else a write changes", () => {
        const { read, write } = payload.kinds[0]!.booking;
        const roles = read(bytesOf(split));
        assert.deepEqual([...roles.lands], [["S-A2", new Date("2027-05-11T14:00:00Z")]]);
        const moved: Roles = { ...roles, at: new Date("2027-05-11T08:00:00Z"), end: some(new Date("2027-05-11T09:30:00Z")), lane: "Bay 2" };
        const row = rowOf(write(bytesOf(split), moved));
        assert.deepEqual([[...row.lands], [...row.shelves], row.lane, row.start, row.end, row.note],
            [[["S-A2", new Date("2027-05-11T14:00:00Z")]], [["S-A1", 10], ["S-A2", 14]], "Bay 2", moved.at, new Date("2027-05-11T09:30:00Z"), some("two lorries")]);
    });

    test("a kind that names no `lands` reads none, and leaves the row's own field as it was", () => {
        const { read, write } = payload.kinds[1]!.booking;
        const bytes = bytesOf(split);
        assert.equal(read(bytes).lands.size, 0);
        assert.equal(rowOf(write(bytes, { ...read(bytes), quantity: 20 })).lands.size, 1);
    });

    test("a new booking is its roles and its request's `values`", () => {
        const [deliveries] = payload.kinds;
        const row = rowOf(deliveries!.booking.create({ ...deliveries!.booking.read(bytesOf(split)), lands: new SortedMap<string, Date>([], byString) }, deliveries!.initial("D-4466")));
        assert.deepEqual([row.lane, row.end, row.note, row.lands.size], ["Bay 1", split.end, some("booked"), 0]);
    });
});

// ============================================================================
// Four more boards
// ============================================================================

/** A stock fit that answers nothing, over bookings of a key type: what the boards below hold their `fit` to. */
const quietFit = (name: string, key: EastType) => e3.function(name, East.function([Allocation.Types.StockFitRequest({ key })], Allocation.Types.StockFitResult,
    (_$, request) => ({ ask: (request as unknown as { ask: never }).ask, fits: new Map(), basis: "" })));
const patched = { mutations: (mutation: { patch(): unknown }) => ({ patch: mutation.patch() }) } as never;
const Named = StructType({ name: StringType });
const Kept = StructType({ name: StringType, most: FloatType, had: FloatType, on: DateTimeType });
const Asked = StructType({ code: StringType, many: FloatType });
const named = e3.record("panels_spec_named", DictType(StringType, Named), { initial: new Map() });
const kept = e3.record("panels_spec_kept", DictType(StringType, Kept), { initial: new Map() });
const asked = e3.record("panels_spec_asked", DictType(StringType, Asked), { initial: new Map() });
const small = {
    panels_spec_named: new SortedMap([["1", { name: "One" }]], byString), panels_spec_asked: new SortedMap([["A-1", { code: "A-1", many: 3 }]], byString),
    panels_spec_kept: new SortedMap([["W-1", { name: "West", most: 30, had: 21, on: wh.warehouseDay }]], byString),
};
/** The records the boards below are bound over, read: their lanes, what they keep and what they book. */
const lanes = (rows: unknown, name: string) => Schedule.resources(rows as never, { name, icon: "i", label: (l: { name: unknown }) => l.name } as never);
const keeps = (rows: unknown, name: string) => Schedule.resources(rows as never, {
    name, icon: "i", label: (k: { name: unknown }) => k.name, min: () => 0.0, max: (k: { most: unknown }) => k.most, stock: (k: { on: unknown; had: unknown }) => ({ at: k.on, quantity: k.had }),
} as never);
const asks = (rows: unknown) => Allocation.requests(rows as never, { label: (a: { code: unknown }) => a.code, quantity: (a: { many: unknown }) => a.many } as never);

describe("the same component, other boards", () => {
    test("a hospital: theatre lists put patients on wards and discharges take them off — keyed by number, half-day bins, an instant kind, its own words", () => {
        const List = StructType({ theatre: StringType, from: DateTimeType, until: DateTimeType, referral: OptionType(StringType), patients: FloatType, wards: DictType(StringType, FloatType) });
        const Discharge = StructType({ desk: StringType, at: DateTimeType, referral: OptionType(StringType), patients: FloatType, wards: DictType(StringType, FloatType) });
        const lists = e3.record("panels_spec_lists", DictType(IntegerType, List), { initial: new Map(), ...patched as object });
        const discharges = e3.record("panels_spec_discharges", DictType(IntegerType, Discharge), { initial: new Map(), ...patched as object });
        const fit = quietFit("panels_spec_ward_fit", IntegerType);
        const payload = East.compile(East.function([], AllocationPayloadType, ($) => {
            const listed = $.let(Record.bind(lists as never)), left = $.let(Record.bind(discharges as never));
            const names = $.let(Data.bind(named)), wards = $.let(Data.bind(kept)), referrals = $.let(Data.bind(asked)), judged = $.let(Func.bind(fit));
            return createAllocationPayload({
                panels: [{ of: "theatres", every: variant("minutes", 15), hours: { from: 7, to: 19 } }, { of: "wards", every: { week: variant("hours", 12) } }, { of: "desks" }],
                view: { period: "week" }, viewPeriods: ["day", "week"],
                events: {
                    lists: Schedule.events(listed as never, { name: "List", icon: "i", start: "from", end: "until", resource: { field: "theatre", of: "theatres" }, request: { field: "referral", of: "referrals" },
                        quantity: { field: "patients" }, allocations: { field: "wards", of: "wards" } } as never),
                    discharges: Schedule.events(left as never, { name: "Discharge", icon: "i", at: "at", resource: { field: "desk", of: "desks" }, request: { field: "referral", of: "referrals" },
                        quantity: { field: "patients" }, allocations: { field: "wards", of: "wards", flow: "out" } } as never),
                },
                resources: { theatres: lanes(names.read(), "Theatres"), wards: keeps(wards.read(), "Wards"), desks: lanes(names.read(), "Desks") },
                requests: { referrals: asks(referrals.read()) }, fit: { lists: judged, discharges: judged },
                labels: { resource: "Ward", request: "Referral", stock: { name: "Occupied", before: "Already in", in: "Admitted", out: "Discharged", left: "Occupied" },
                    kinds: { lists: { lane: "Theatre", booking: "List" }, discharges: { lane: "Desk", booking: "Discharge" } } },
            } as never);
        }), readingPlatform({ ...small,
            panels_spec_lists: new SortedMap([[12n, { theatre: "1", from: wh.warehouseDay, until: new Date("2027-05-11T04:00:00Z"), referral: some("A-1"), patients: 3, wards: new SortedMap([["W-1", 3]], byString) }]], compareFor(IntegerType)),
            panels_spec_discharges: new SortedMap([[7n, { desk: "1", at: new Date("2027-05-11T10:00:00Z"), referral: none, patients: 2, wards: new SortedMap([["W-1", 2]], byString) }]], compareFor(IntegerType)) }))();
        assert.deepEqual(shape(payload), {
            kinds: [["lists", "theatres", "wards", "referrals"], ["discharges", "desks", "wards", "referrals"]], flows: [["in", true, false], ["out", false, false]],
            holders: [["wards", 1, "some"]], panels: [["theatres", "vertical"], ["wards", "horizontal"], ["desks", "vertical"]], period: "week", open: ["theatres", "wards", "desks"],
        });
        assert.deepEqual(payload.settings.viewPeriods, [variant("day", null), variant("week", null)]);
        // The defaults: an hour down, 4 hours of a day and a day of a month across.
        assert.deepEqual(payload.panels.map((panel) => panel.every),
            [same(variant("minutes", 15)), { day: variant("hours", 4), week: variant("hours", 12), month: variant("days", 1) }, same(variant("hours", 1))]);
        assert.deepEqual(payload.kinds.map((kind) => [kind.labels.lane.one, kind.labels.booking.other, kind.labels.request.one]), [["Theatre", "Lists", "Referral"], ["Desk", "Discharges", "Referral"]]);
        const [list] = [...stored(payload, 0, wh.warehouseDay, nextDay)], [discharge] = [...stored(payload, 1, wh.warehouseDay, nextDay)];
        assert.deepEqual([list![0], list![1].roles.end], ["12", some(new Date("2027-05-11T04:00:00Z"))]);
        assert.deepEqual([discharge![0], discharge![1].roles.end], ["7", none], "an instant kind's booking is one bin long");
    });

    /** A two-kind or one-kind board over plain bookings: `kinds`' slots, each with its lanes, what its allocations are on and its flow. */
    const Plain = StructType({ on: StringType, at: DateTimeType, of: OptionType(StringType), many: FloatType, split: DictType(StringType, FloatType) });
    const plain = (name: string) => e3.record(name, DictType(StringType, Plain), { initial: new Map(), ...patched as object });
    const north = plain("panels_spec_north"), south = plain("panels_spec_south");
    const plainFit = quietFit("panels_spec_plain_fit", StringType);
    const over = (props: (bound: { north: never; south: never; lanes: (name: string) => unknown; keeps: (name: string) => unknown; requests: unknown; fit: unknown }) => object) =>
        East.compile(East.function([], AllocationPayloadType, ($) => {
            const a = $.let(Record.bind(north as never)), b = $.let(Record.bind(south as never));
            const names = $.let(Data.bind(named)), rows = $.let(Data.bind(kept)), codes = $.let(Data.bind(asked)), fit = $.let(Func.bind(plainFit));
            return createAllocationPayload(props({
                north: a as never, south: b as never, lanes: (name) => lanes(names.read(), name), keeps: (name) => keeps(rows.read(), name), requests: asks(codes.read()), fit,
            }) as never);
        }), readingPlatform({ ...small, panels_spec_north: new SortedMap([], byString), panels_spec_south: new SortedMap([], byString) }))();
    const booking = (record: never, name: string, of: string, allocations: object, request: unknown) =>
        Schedule.events(record, { name, icon: "i", at: "at", resource: { field: "on", of }, request, quantity: { field: "many" }, allocations: { field: "split", ...allocations } } as never);

    test("two kinds landing on one resource from both sides", () => {
        const payload = over((bound) => ({
            panels: [{ of: "docksNorth" }, { of: "floor" }, { of: "docksSouth" }],
            events: {
                north: booking(bound.north, "North", "docksNorth", { of: "floor" }, { field: "of", of: "loads" }),
                south: booking(bound.south, "South", "docksSouth", { of: "floor" }, { field: "of", of: "loads" }),
            },
            resources: { docksNorth: bound.lanes("North"), floor: bound.keeps("Floor"), docksSouth: bound.lanes("South") }, requests: { loads: bound.requests }, fit: { north: bound.fit, south: bound.fit },
        }));
        assert.deepEqual(shape(payload), {
            kinds: [["north", "docksNorth", "floor", "loads"], ["south", "docksSouth", "floor", "loads"]], flows: [["in", false, false], ["in", false, false]],
            holders: [["floor", 1, "some"]], panels: [["docksNorth", "vertical"], ["floor", "horizontal"], ["docksSouth", "vertical"]], period: "day", open: ["docksNorth", "floor", "docksSouth"],
        });
    });

    test("resources on the left, and one kind drawing from them: what is one kind's own is given bare", () => {
        const payload = over((bound) => ({
            panels: [{ of: "racks" }, { of: "packers" }], view: { open: ["packers", "racks"] },
            events: { fills: booking(bound.north, "Fill", "packers", { of: "racks", flow: "out" }, "of") },
            resources: { racks: bound.keeps("Racks"), packers: bound.lanes("Packers") }, requests: bound.requests, fit: bound.fit,
            library: [Allocation.library.requests()],
        }));
        assert.deepEqual(shape(payload), {
            kinds: [["fills", "packers", "racks", "requests"]], flows: [["out", false, false]], holders: [["racks", 1, "some"]],
            panels: [["racks", "horizontal"], ["packers", "vertical"]], period: "day", open: ["racks", "packers"],
        }, "the open panels in the board's order");
        assert.deepEqual(payload.library, [variant("requests", "requests")]);
        assert.equal(payload.kinds[0]!.durations.size, 0);
    });

    /** The kiln yard's board, with what a test gives beside its own props. */
    const kilns = (change: object): Payload => East.compile(East.function([], AllocationPayloadType, ($) => {
        const bookings = $.let(Record.bind(yard.kilnBookings));
        const loads = $.let(Data.bind(yard.requests)), rows = $.let(Data.bind(yard.kilns)), bays = $.let(Data.bind(yard.yardBays)), fit = $.let(Func.bind(yard.yardFit));
        return createAllocationPayload({
            fit, ...change,
            events: { booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
            }) },
            resources: {
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: (b) => b.name, offset: (b) => b.offset }),
                kilns: Schedule.resources(rows.read(), { name: "Kilns", icon: "fire", label: (k) => k.name, min: (k) => k.min, max: (k) => k.max }),
            },
            requests: Allocation.requests(loads.read(), { label: (l) => l.code, quantity: (l) => l.m3, hold: (l) => variant("days", l.dryingDays) }),
        } as never);
    }), readingPlatform({ kiln_bookings: yardBookingRows, kilns: yardKilns, requests: yardRequests, yard_bays: yardBayRows }))();

    test("the kiln yard on its own records with `panels` and no stock: its kilns hold a day's loads, as they do without", () => {
        const payload = kilns({ panels: [{ of: "bays" }, { of: "kilns" }] });
        assert.deepEqual(shape(payload), {
            kinds: [["booking", "bays", "kilns", "requests"]], flows: [["in", false, false]], holders: [["kilns", 33, "none"]],
            panels: [["bays", "vertical"], ["kilns", "horizontal"]], period: "day", open: ["bays", "kilns"],
        });
        const day = stored(payload, 0, yardDay, new Date(yardDay.getTime() + DAY));
        assert.equal(day.size, 26);
        const row = yardBookingRows.get("3101")!, roles = day.get("3101")!.roles;
        assert.ok(sameStep(roles.hold, row.dryFor) && roles.end.type === "none" && roles.lands.size === 0);
        const bytes = encodeBeast2For(KilnBooking)(row), { read, write } = payload.kinds[0]!.booking;
        assert.ok(sameBytes(write(bytes, read(bytes)), bytes));
    });

    test("with no `panels` its lanes and its resources are a panel each: the lanes' bins `every`'s, the kilns' whole days, as many around the plan day as `horizon` says", () => {
        const payload = kilns({ every: variant("minutes", 30), horizon: { before: variant("days", 1) }, view: { open: ["kilns"] }, labels: { kinds: { booking: { lane: "Bay" } } } });
        assert.deepEqual(shape(payload), {
            kinds: [["booking", "bays", "kilns", "requests"]], flows: [["in", false, false]], holders: [["kilns", 33, "none"]],
            panels: [["bays", "vertical"], ["kilns", "horizontal"]], period: "day", open: ["kilns"],
        });
        assert.deepEqual(payload.panels.map((panel) => panel.every), [same(variant("minutes", 30)), same(variant("days", 1))]);
        assert.ok(sameStep(payload.kinds[0]!.every, variant("minutes", 30)));
        assert.ok(sameStep(payload.settings.horizon.before, variant("days", 1)) && sameStep(payload.settings.horizon.after, variant("days", 10)));
        assert.equal(payload.kinds[0]!.labels.lane.one, "Bay");
        assert.ok(sameStep(kilns({}).kinds[0]!.every, variant("hours", 1)));
    });

    test("no panel of it draws a period: it offers a day alone, and is told so where it is asked for another", () => {
        assert.deepEqual(kilns({}).settings.viewPeriods, [variant("day", null)]);
        const neither = (prop: string) => ({ message: `Allocation: \`${prop}\` is how much time the panels of resources that keep stock, or of a kind with \`amounts\`, show, and this board has neither — ` +
            "leave it out, or give resources.kilns a `stock`" });
        assert.throws(() => kilns({ view: { period: "week" } }), neither("view.period"));
        assert.throws(() => kilns({ viewPeriods: ["day", "week"] }), neither("viewPeriods"));
    });
});

// ============================================================================
// What the build refuses
// ============================================================================

describe("a board of panels, refused as it is built, in its words", () => {
    const [bays, shelves, lines] = [{ of: "bays" }, { of: "shelves" }, { of: "lines" }];
    const slots = "\"bays\", \"shelves\", \"lines\"";
    /** The deliveries' kind and the runs', their options changed; and the shelves', with no `stock` unless given. */
    const deliveries = (base: Base, change: object) => within(base.props, "events", { deliveries: Schedule.events(base.deliveries as never, { ...DELIVERIES, ...change } as never) });
    const runs = (base: Base, change: object) => within(base.props, "events", { runs: Schedule.events(base.runs as never, { ...RUNS, ...change } as never) });
    const unstocked = (base: Base) => within(base.props, "resources", { shelves: Schedule.resources(base.shelves.read(), SHELVES as never) });

    test("`panels` missing a slot, or naming another, or one twice", () => {
        const list = (listed: string) => `Allocation: \`panels\` lists each slot the events book into or have allocations on, once each — ${slots} — and it lists ${listed}`;
        refused(() => ({ panels: [bays, shelves] }), list("\"bays\", \"shelves\""));
        refused(() => ({ panels: [bays, shelves, { of: "docks" }] }), list("\"bays\", \"shelves\", \"docks\""));
        refused(() => ({ panels: [bays, shelves, shelves] }), list("\"bays\", \"shelves\", \"shelves\""));
        refused(() => ({ panels: [] }), list("none"));
    });

    test("a kind whose two panels are not neighbours", () => {
        refused(() => ({ panels: [lines, bays, shelves] }),
            "Allocation: events.runs books into \"lines\" and has its allocations on \"shelves\", and those panels are not beside each other — a link joins two neighbours");
    });

    test("a landing set later, a draw, and two kinds on resources that give no `stock`", () => {
        const needs = (why: string) => `Allocation: resources.shelves gives no \`stock\` — ${why}, which needs what each was last counted at: stock: row => ({ at, quantity })`;
        refused(unstocked, needs("events.deliveries lands on it later than it starts"));
        const plain = { allocations: { field: "shelves", of: "shelves" } };
        refused((base) => ({ ...unstocked(base), ...deliveries(base, plain) }), needs("events.runs is drawn from it"));
        refused((base) => ({ ...unstocked(base), events: {
            deliveries: Schedule.events(base.deliveries as never, { ...DELIVERIES, ...plain } as never), runs: Schedule.events(base.runs as never, { ...RUNS, ...plain } as never),
        } }), needs("events.deliveries and events.runs both have allocations on it"));
    });

    test("`every` beside `panels`, and a `horizon` where every resource keeps stock", () => {
        refused(() => ({ every: variant("hours", 1) }), "Allocation: `every` moves to `panels` — each panel has its own `every`");
        refused(() => ({ horizon: { before: variant("days", 1) } }),
            "Allocation: `horizon` is how far around the plan day the resources that keep no stock reach, and this board has none — its panels show the period, `view.period`");
    });

    test("`view.open` naming no panel, and `view.period` left out of `viewPeriods`", () => {
        const open = `Allocation: \`view.open\` names panels, at least one — ${slots}`;
        refused(() => ({ view: { open: ["docks"] } }), open);
        refused(() => ({ view: { open: [] } }), open);
        refused(() => ({ view: { period: "month" }, viewPeriods: ["day", "week"] }),
            "Allocation: `view.period` is \"month\", and `viewPeriods` leaves it out — list it, or open on one of \"day\", \"week\"");
    });

    test("a bare `fit`, `check` or `columns` with several kinds, and one naming no kind", () => {
        const each = (prop: string) => `Allocation: \`${prop}\` is each kind's own on a board of 2 — ${prop}={{ deliveries: …, runs: … }}`;
        refused((base) => ({ fit: (base.props.fit as { runs: unknown }).runs }), each("fit"));
        refused(() => ({ check: East.function([Allocation.Types.StockCheckContext(wh.WarehouseBooking)], ArrayType(Allocation.Types.Issue), () => []) }), each("check"));
        refused(() => ({ columns: [{ key: "note", label: "Note", text: () => "" }] }), each("columns"));
        refused(() => ({ columns: { loads: [] } }), "Allocation: `columns` is each kind's own, by its `events` slot — \"deliveries\", \"runs\" — and it names \"loads\"");
        assert.throws(() => board((base) => ({ fit: { deliveries: (base.props.fit as { deliveries: unknown }).deliveries } })),
            /^Error: Allocation: `fit\.runs` is Func\.bind of the app's e3\.function from Allocation\.Types\.StockFitRequest\(\) to Allocation\.Types\.StockFitResult — /);
    });

    test("`request.of` naming no slot, or none; requests with no slot for several kinds; and a slot no kind books from", () => {
        const from = (named: string) => `Allocation: events.deliveries books from a \`requests\` slot — request: { field, of }, of one of "orders", "pulls", and it names ${named}`;
        refused((base) => deliveries(base, { request: { field: "order", of: "loads" } }), from("\"loads\""));
        refused((base) => deliveries(base, { request: "order" }), from("none"));
        assert.throws(() => board((base) => ({ requests: (base.props.requests as { orders: unknown }).orders })),
            /^Error: Allocation: `requests` is by slot on a board of 2 kinds, each under the slot its kind's `request\.of` names — requests=\{\{ <requests>: Allocation\.requests\(/);
        refused((base) => deliveries(base, { request: { field: "order", of: "pulls" } }),
            "Allocation: `requests` holds \"orders\", which no `events` kind books from — name it in one's request: { field, of: \"orders\" }, or leave it out");
    });

    test("`labels.kinds` or a library tab naming no slot, each naming the slots there are", () => {
        refused(() => ({ labels: { kinds: { loads: { lane: "Bay" } } } }), "Allocation: `labels.kinds` names a kind's `events` slot — \"deliveries\", \"runs\" — and it names \"loads\"");
        const tab = (named: string) => "Allocation: a Requests tab lists one of the board's `requests` slots — Allocation.library.requests(slot), " +
            `slot one of "orders", "pulls" — and this one names ${named}`;
        refused(() => ({ library: [Allocation.library.requests("loads")] }), tab("\"loads\""));
        refused(() => ({ library: [Allocation.library.requests()] }), tab("none"));
        refused(() => ({ library: [Allocation.library.requests("pulls"), Allocation.library.requests("pulls")] }), "Allocation: duplicate library tab requests \"pulls\"");
    });

    test("a `requests` slot named as a `resources` slot is, or an `events` one: the slice names a source after each, and the rail would take one for the other", () => {
        const twice = (slot: string, one: string) => `Allocation: the slice names a source after each slot of \`events\`, \`resources\` and \`requests\`, and "${slot}" is one of \`${one}\` and of \`requests\` — ` +
            "give each a name of its own";
        for (const [slot, one] of [["bays", "resources"], ["runs", "events"]] as const) {
            refused((base) => ({ ...deliveries(base, { request: { field: "order", of: slot } }), requests: { [slot]: (base.props.requests as { orders: unknown }).orders, pulls: (base.props.requests as { pulls: unknown }).pulls } }), twice(slot, one));
        }
    });

    test("the arrangements that are not drawn yet", () => {
        const notYet = (what: string) => `Allocation: ${what} is not drawn yet`;
        refused(() => ({ panels: [{ of: "bays", axis: "horizontal" }, shelves, lines] }), notYet("a horizontal panel that books (\"bays\")"));
        refused(() => ({ panels: [bays, { of: "shelves", axis: "vertical" }, lines] }), notYet("a vertical panel that holds (\"shelves\")"));
        // One kind alone, whose allocations are on its own lanes, or on nothing: a board of one panel.
        const alone = (allocations: object | undefined) => (base: Base) => ({
            panels: [bays], events: { deliveries: Schedule.events(base.deliveries as never, { ...DELIVERIES, allocations } as never) },
            resources: { bays: (base.props.resources as { bays: unknown }).bays }, requests: { orders: (base.props.requests as { orders: unknown }).orders },
        });
        refused(alone({ field: "shelves", of: "bays" }), notYet("a board of one panel (\"bays\")"));
        refused(alone(undefined), notYet("a board of one panel (\"bays\")"));
        refused((base) => ({ panels: [bays, shelves], ...runs(base, { resource: { field: "lane", of: "bays" } }),
            resources: { bays: (base.props.resources as { bays: unknown }).bays, shelves: (base.props.resources as { shelves: unknown }).shelves } }),
        notYet("two kinds booking into one panel (\"bays\")"));
        refused((base) => ({ panels: [bays, shelves], ...runs(base, { resource: { field: "lane", of: "shelves" }, allocations: { field: "shelves", of: "bays" } }),
            resources: { bays: (base.props.resources as { bays: unknown }).bays, shelves: (base.props.resources as { shelves: unknown }).shelves } }),
        notYet("a panel that both books and holds (\"bays\")"));
        refused((base) => ({ panels: [bays, shelves, lines, { of: "racks" }], ...runs(base, { allocations: { field: "shelves", of: "racks", flow: "out" } }),
            resources: { ...(base.props.resources as object), racks: (base.props.resources as { shelves: unknown }).shelves } }),
        notYet("a board of 4 panels (\"bays\", \"shelves\", \"lines\", \"racks\")"));
    });

    test("a panel's axis, bin or hours of another form", () => {
        refused(() => ({ panels: [{ of: "bays", axis: "diagonal" }, shelves, lines] }), "Allocation: `panels`' \"bays\" runs \"vertical\" or \"horizontal\" — and its `axis` is \"diagonal\"");
        refused(() => ({ panels: [bays, { of: "shelves", every: { year: variant("days", 7) } }, lines] }),
            "Allocation: `panels`' \"shelves\" gives its `every` for \"year\" — a panel's bin is one step, or one for each of \"day\", \"week\", \"month\"");
        refused(() => ({ panels: [{ of: "bays", every: { week: variant("hours", 2) } }, shelves, lines] }), "Allocation: `panels`' \"bays\" draws the plan day in every period — give its `every` as one step");
        for (const [from, to] of [[15, 6], [6, 6], [-1, 6], [6, 25]] as const) {
            refused(() => ({ panels: [{ of: "bays", hours: { from, to } }, shelves, lines] }),
                `Allocation: \`panels\`' "bays" draws its \`hours\` from ${from} to ${to} — hours are within a day, 0 to 24, from before to`);
        }
    });

    test("a check of loads over resources that keep stock, a fit of loads, and the slice's `reference` source, whose rows no stock check is given", () => {
        assert.throws(() => board(() => ({ check: { runs: East.function([Allocation.Types.CheckContext(wh.WarehouseBooking)], ArrayType(Allocation.Types.Issue), () => []) } })),
            /^Error: Allocation: `check\.runs` is an East function from Allocation\.Types\.StockCheckContext\(\.Struct \[.*\]\) to Array<Allocation\.Types\.Issue>$/);
        assert.doesNotThrow(() => board(() => ({ check: { runs: East.function([Allocation.Types.StockCheckContext(wh.WarehouseBooking)], ArrayType(Allocation.Types.Issue), () => []) } })));
        const loads = e3.function("panels_spec_loads_fit", East.function([Allocation.Types.FitRequest()], Allocation.Types.FitResult(),
            (_$, request) => ({ ask: request.ask, resources: new Map(), bookings: new Map(), requests: new Map(), reserve: none, basis: "" })));
        assert.throws(() => board((base) => within(base.props, "fit", { runs: Func.bind(loads) })), {
            message: `Allocation: \`fit.runs\` asks ${printType(Allocation.Types.FitRequest())}, not Allocation.Types.StockFitRequest() — ` +
                "a request carries the placements asked about and the page's scope, and no row: the function reads what it needs from the workspace",
        });
        refused(() => ({ slice: { slice: Slice.bindRecords("spec.panels", { reference: {
            source: Data.bindPaged(wh.warehouseRuns, { indexes: ["warehouse_runs_by_time"] }), range: "start",
        } }) } }), "Allocation: the slice's `reference` source is read for a check of a day's loads, and resources.shelves keeps stock, whose check is from " +
            "Allocation.Types.StockCheckContext(R) — leave the source out");
    });

    test("one fit for two kinds serves where their records are of one key type: over bookings keyed otherwise it is refused, naming the kind and the key type", () => {
        const numbered = e3.record("panels_spec_numbered_runs", DictType(IntegerType, wh.WarehouseBooking), { initial: new Map(), ...patched as object });
        assert.throws(() => board((base) => within(base.props, "events", { runs: Schedule.events(Record.bind(numbered as never), RUNS as never) })),
            /^Error: Allocation: `fit\.runs` asks .*, not Allocation\.Types\.StockFitRequest\(\{ key: K \}\), K the bookings' key type \.Integer — /);
    });
});

// ============================================================================
// A panel's summary (#2113)
// ============================================================================

describe("a panel's summary: a bar for each of its columns, worked out by the app", () => {
    const [bays, shelves, lines] = [{ of: "bays" }, { of: "shelves" }, { of: "lines" }];
    const load = { title: "Load", of: wh.warehouseBayLoad, stages: wh.warehouseAisles, legend: "By aisle" }, stock = { title: "Stock by aisle", of: wh.warehouseStockByAisle, open: false };
    /** A summary the board carries, by its panel's place. */
    const summaryOf = (payload: Payload, i: number) => {
        const { summary } = payload.panels[i]!;
        if (summary.type !== "some") assert.fail("the panel has a summary");
        return summary.value;
    };
    const Both = Allocation.Types.SummaryContext({ deliveries: wh.WarehouseBooking, runs: wh.WarehouseBooking }), Ins = Allocation.Types.SummaryContext({ deliveries: wh.WarehouseBooking });
    const shelf = (key: string, max: number): [string, ValueTypeOf<typeof Allocation.Types.Resource>] =>
        [key, { key, label: key, group: none, meta: none, note: none, min: 0, max, hold: variant("days", 0), jobs: [] }];
    const resources = new SortedMap([shelf("S-A1", 60), shelf("S-A2", 60), shelf("S-B1", 60)], byString), courses = new SortedMap<string, ValueTypeOf<typeof Allocation.Types.StockCourse>>([], byString);
    const hour = (h: number) => new Date(wh.warehouseDay.getTime() + h * 3_600_000);
    const none2 = new SortedMap<string, never>([], byString);

    test("it is carried with its title, its stages, its legend's caption and whether it opens; a panel with none carries none", () => {
        const payload = evaluated(() => ({ panels: [{ ...bays, summary: load }, { ...shelves, summary: stock }, lines] }));
        const [first, second] = [summaryOf(payload, 0), summaryOf(payload, 1)];
        assert.deepEqual([first.title, first.legend, first.open, first.stages.map(({ key, label, color }) => [key, label, color])],
            ["Load", some("By aisle"), true, wh.warehouseAisles.map(({ key, label, color }) => [key, some(label), some(color)])]);
        assert.deepEqual([second.title, second.legend, second.open, second.stages], ["Stock by aisle", none, false, []]);
        assert.equal(payload.panels[2]!.summary.type, "none");
    });

    test("of a panel that runs across it is given its bins: the stock by aisle against all the shelves take, and a bin over where any one shelf is", () => {
        const { of } = summaryOf(evaluated(() => ({ panels: [bays, { ...shelves, summary: stock }, lines] })), 1);
        const { columns, note } = of(encodeBeast2For(Both)({
            day: wh.warehouseDay, columns: [{ lane: none, from: hour(0), to: hour(4) }, { lane: none, from: hour(4), to: hour(8) }], bookings: { deliveries: none2, runs: none2 }, resources, courses, unit: "pal",
            figures: new SortedMap([["S-A1", [10, 74]], ["S-A2", [16, 0]], ["S-B1", [8, 20]]], byString),
        }));
        assert.deepEqual(columns.map(({ values, max, label, tone }) => [[...values], max, label, tone]), [
            [[["A", 26], ["B", 8]], some(180), none, none],
            [[["A", 74], ["B", 20]], some(180), none, some(variant("danger", null))],
        ], "S-A1 is over its 60 with 94 of 180 on the shelves together");
        assert.deepEqual(note, some({ text: "1 over · peak 52%", tone: some(variant("danger", null)) }));
    });

    test("of a panel that runs down it is given its lanes: what each one's bookings put on each shelf", () => {
        const { of } = summaryOf(evaluated(() => ({ panels: [{ ...bays, summary: load }, shelves, lines] })), 0);
        const { columns, note } = of(encodeBeast2For(Ins)({
            day: wh.warehouseDay, columns: ["Bay 1", "Bay 2"].map((lane) => ({ lane: some(lane), from: hour(6), to: hour(15) })), bookings: { deliveries: none2 }, resources, courses, unit: "pal",
            figures: new SortedMap([["S-A1", [12, 0]], ["S-A2", [24, 0]], ["S-B1", [18, 30]]], byString),
        }));
        assert.deepEqual([columns.map(({ values, max }) => [[...values], max]), note], [[[[["A", 36], ["B", 18]], some(80)], [[["A", 0], ["B", 30]], some(80)]], none]);
    });

    test("how a bin is rolled up is the app's: one that counts what is left as each bin closes reads each move, not the board's figure", () => {
        const closing = East.function([Both], Allocation.Types.Summary, ($, { columns, courses: each }) => ({
            columns: columns.map((_$2, column) => {
                const left = each.map((_$3, course) => course.steps.filter((_$4, step) => East.less(step.move.at, column.to)).reduce((_$4, _was, step) => step.after, course.opening));
                return East.value({ values: left, max: none, label: none, tone: none }, Allocation.Types.SummaryBar);
            }),
            note: none,
        }));
        const { of } = summaryOf(evaluated(() => ({ panels: [bays, { ...shelves, summary: { title: "Left", of: closing } }, lines] })), 1);
        const step = (at: number, flow: "in" | "out", quantity: number, before: number, after: number) =>
            ({ move: { resource: "S-A1", at: hour(at), quantity, flow: variant(flow, null), kind: "runs", booking: "1", label: "U-1" }, before, after });
        const { columns } = of(encodeBeast2For(Both)({
            day: wh.warehouseDay, columns: [{ lane: none, from: hour(0), to: hour(4) }, { lane: none, from: hour(4), to: hour(8) }], bookings: { deliveries: none2, runs: none2 }, resources, unit: "pal",
            figures: new SortedMap([["S-A1", [34, 30]]], byString),
            courses: new SortedMap([["S-A1", { opening: 10, steps: [step(1, "in", 24, 10, 34), step(3, "out", 4, 34, 30), step(6, "out", 18, 30, 12)] }]], byString),
        }));
        assert.deepEqual(columns.map(({ values }) => [...values]), [[["S-A1", 30]], [["S-A1", 12]]], "30 and 12 left, where the most in each bin is 34 and 30");
    });

    test("one with no title, and one whose function is over other kinds than its panel's, are refused in its words", () => {
        refused(() => ({ panels: [{ ...bays, summary: { ...load, title: " " } }, shelves, lines] }), "Allocation: `panels`' \"bays\" gives its `summary` no `title` — name what its bars count: \"Stock by aisle\"");
        const row = printType(wh.WarehouseBooking), of = (slot: string, kinds: string) =>
            `Allocation: \`panels\`' "${slot}" works its \`summary\` out by \`of\`, an East function from Allocation.Types.SummaryContext({ ${kinds} }) to Allocation.Types.Summary — each booking kind on the panel, by its \`events\` slot`;
        refused(() => ({ panels: [bays, { ...shelves, summary: load }, lines] }), of("shelves", `deliveries: ${row}, runs: ${row}`));
        refused(() => ({ panels: [bays, shelves, { ...lines, summary: load }] }), of("lines", `runs: ${row}`));
        const answers = East.function([Ins], ArrayType(FloatType), () => []);
        refused(() => ({ panels: [{ ...bays, summary: { title: "Load", of: answers } }, shelves, lines] }), of("bays", `deliveries: ${row}`));
    });

    test("its context is over the kinds it is given, each a row type, at least one", () => {
        assert.throws(() => Allocation.Types.SummaryContext({}), { message: "Allocation.Types.SummaryContext takes each booking kind on the panel, its row type by its `events` slot — { deliveries: Delivery }" });
        assert.throws(() => Allocation.Types.SummaryContext({ runs: "Run" as never }), /— and "runs" is given no East type$/);
    });
});

// ============================================================================
// The narrowing, the drafts rule and the optimiser over several kinds
// ============================================================================

describe("a board of several kinds: its slice, its fits' drafts and its optimiser", () => {
    test("the slice narrows each kind's bookings, its lanes, its resources and its requests, each by its own slot", () => {
        const slice = (names: readonly string[]) => () => ({ slice: { slice: Slice.bindRecords("spec.panels.named", Object.fromEntries(names.map((name) =>
            [name, { source: Data.bindPaged(wh.warehouseRuns, { indexes: ["warehouse_runs_by_time"] }) }])) as never) } });
        assert.throws(() => board(slice(["requests"])),
            /^Error: Allocation: `slice` narrows its bookings \(deliveries, runs\), its lanes \(bays, lines\), its resources \(shelves\), its requests \(orders, pulls\) and the reference record its check reads — its source 'requests' is none of them/);
    });

    test("a kind's fit that reads another kind's record lists it in `drafts` too: every kind's bookings are the board's to edit", () => {
        const undrafted = e3.function("panels_spec_undrafted_fit", {
            inputs: [wh.warehouseDeliveries, wh.warehouseRuns], drafts: [wh.warehouseDeliveries], args: [Allocation.Types.StockFitRequest()], output: Allocation.Types.StockFitResult,
        }, (_$, _ins, _outs, request) => ({ ask: request.ask, fits: new Map(), basis: "" }));
        assert.throws(() => evaluated((base) => within(base.props, "fit", { deliveries: Func.bind(undrafted) })), (error: Error) => error.message.includes(
            "Allocation: `fit.deliveries` is the function 'panels_spec_undrafted_fit', which reads the record 'warehouse_runs' that the Allocation edits and does not list it in `drafts`"));
    });

    test("`optimise` answers a patch of each kind's record by its slot, Allocation.Types.OptimiseResult({ … }); one kind's, a patch of its own, is refused", () => {
        const Several = Allocation.Types.OptimiseResult({ deliveries: wh.WarehouseBookings, runs: wh.WarehouseBookings });
        const optimiser = (name: string, output: EastType, answer: (held: never) => object) => e3.function(name, { inputs: [], args: [Allocation.Types.OptimiseRequest], output }, ($) => {
            const held = $.const(new Map(), wh.WarehouseBookings);
            return answer(held as never) as never;
        });
        const several = optimiser("panels_spec_optimise", Several, (held) => ({ events: { deliveries: East.diff(held, held), runs: East.diff(held, held) } }));
        const one = optimiser("panels_spec_optimise_one", Allocation.Types.OptimiseResult(wh.WarehouseBookings), (held) => ({ bookings: East.diff(held, held) }));
        const payload = evaluated(() => ({ optimise: Func.bind(several as never) }));
        assert.equal(payload.optimise.type === "some" && payload.optimise.value.name, "panels_spec_optimise");
        assert.throws(() => board(() => ({ optimise: Func.bind(one as never) })), (error: Error) =>
            error.message.includes("not Allocation.Types.OptimiseResult({ deliveries: ") && error.message.endsWith(" — a patch of each record the Allocation edits"));
        assert.throws(() => East.compile(East.function([], FuncBindingType, () => allocationOptimiseBinding(undefined, { runs: wh.WarehouseBookings }, [])), refusingPlatform),
            /`optimise` is Func\.bind of the app's e3\.function from Allocation\.Types\.OptimiseRequest to Allocation\.Types\.OptimiseResult\(D\), D the bookings' record type of each kind, by its slot — here \{ runs: /);
        assert.throws(() => Allocation.Types.OptimiseResult({ runs: wh.WarehouseBooking as never }), /OptimiseResult: `runs` is given \.Struct/);
    });
});

// ============================================================================
// One panel across, an amount in each bin: delivery windows
// ============================================================================

/** What the delivery windows' board is given before a test changes it. */
interface WindowsBase { readonly props: Readonly<Record<"events" | "resources", object>>; readonly record: unknown; readonly warehouses: { read(): never }; readonly deliveries: { read(): never } }
/** The windows' options, as the board declares them. */
const WINDOWS = {
    name: "Window", icon: "box", start: "start", end: "end", resource: { field: "warehouse", of: "warehouses" }, request: "delivery",
    quantity: { field: "tonnes", unit: "t" }, amounts: { field: "comes" },
};
/** A warehouse's accessors. */
const WAREHOUSES = { name: "Warehouses", icon: "warehouse", label: (w: { name: unknown }) => w.name, min: () => 0.0, max: (w: { max: unknown }) => w.max };

/** The delivery windows' payload program, the props a test gives beside or in place of the board's own. */
function windowsBoard(change: (base: WindowsBase) => object = () => ({})) {
    return East.function([], AllocationPayloadType, ($) => {
        const record = $.let(Record.bind(windows.deliveryWindows)), warehouses = $.let(Data.bind(windows.windowWarehouses)), deliveries = $.let(Data.bind(windows.windowDeliveries));
        const props = {
            panels: [{ of: "warehouses" }],
            events: { windows: Schedule.events(record as never, WINDOWS as never) },
            resources: { warehouses: Schedule.resources(warehouses.read() as never, WAREHOUSES as never) },
            requests: Allocation.requests(deliveries.read() as never, {
                label: (d: { code: unknown }) => d.code, quantity: (d: { tonnes: unknown }) => d.tonnes, duration: (d: { days: never }) => variant("days", d.days),
            } as never),
        };
        return createAllocationPayload({ ...props, ...change({ props, record, warehouses: warehouses as never, deliveries: deliveries as never }) } as never);
    });
}

describe("the delivery windows: one panel across, an amount in each bin of a booking", () => {
    /** The windows' records, as they are read: each warehouse by its key. */
    const reading = readingPlatform({
        delivery_windows: new SortedMap([["3107", windows.deliveryWindowRows.get("3107")!]], byString), window_deliveries: windows.windowDeliveryRows, window_warehouses: windows.windowWarehouseRows,
    });
    const payloadOf = (change?: (base: WindowsBase) => object): Payload => East.compile(windowsBoard(change), reading)();
    const refusedWindows = (change: (base: WindowsBase) => object, message: string): void => { assert.throws(() => windowsBoard(change), { message }); };
    /** The windows' options with a test's own. */
    const events = (options: object) => (base: WindowsBase) => ({ events: { windows: Schedule.events(base.record as never, { ...WINDOWS, ...options } as never) } });
    const payload = payloadOf();
    const byDate = compareFor(DateTimeType);
    const may = (day: number) => new Date(Date.UTC(2027, 4, day));

    test("the kind is on its lanes alone, drawn across in days in every period, and asks no fit", () => {
        assert.deepEqual(shape(payload), {
            kinds: [["windows", "warehouses", "warehouses", "requests"]], flows: [["in", true, false]],
            holders: [["warehouses", 10, "none"]], panels: [["warehouses", "horizontal"]], period: "day", open: ["warehouses"],
        });
        const [kind] = payload.kinds, [panel] = payload.panels;
        assert.deepEqual([kind!.fit.type, kind!.booking.amounts, kind!.booking.split.type], ["none", true, "none"]);
        assert.deepEqual(panel!.every, same(variant("days", 1)));
        assert.ok(sameStep(kind!.every, variant("days", 1)));
    });

    test("a booking's roles hold its amounts, and what they come to on its warehouse; an amount written is its row's own field", () => {
        const { read, write } = payload.kinds[0]!.booking, rowType = windows.DeliveryWindow;
        const encode = encodeBeast2For(rowType), decode = decodeBeast2For(rowType);
        const bytes = encode(windows.deliveryWindowRows.get("3107")!), roles = read(bytes);
        assert.deepEqual([...roles.amounts], [[may(10), 140], [may(11), 80], [may(12), 60]]);
        assert.deepEqual([[...roles.allocations], roles.quantity, roles.lane], [[["Port DC", 280]], 300, "Port DC"], "280 of 300 are in its days: the rest is unallocated");
        assert.ok(sameBytes(write(bytes, roles), bytes));
        const amounts = new SortedMap([[may(10), 160], [may(11), 80], [may(12), 60]], byDate);
        const written = decode(write(bytes, { ...roles, amounts, allocations: new SortedMap([["elsewhere", 1]], byString) }));
        assert.deepEqual([[...written.comes], written.tonnes, written.warehouse], [[...amounts], 300, "Port DC"], "the allocations are worked out from the amounts, never written");
    });

    test("one with nothing in any bin is still on its warehouse: unallocated, never unlinked", () => {
        const { read } = payload.kinds[0]!.booking;
        const roles = read(encodeBeast2For(windows.DeliveryWindow)({ ...windows.deliveryWindowRows.get("3107")!, comes: new SortedMap<Date, number>([], byDate) }));
        assert.deepEqual([[...roles.allocations], roles.amounts.size], [[["Port DC", 0]], 0]);
    });

    test("its bins are a day, or a step a day divides into, the same in every period", () => {
        const every = (step: unknown) => () => ({ panels: [{ of: "warehouses", every: step }] });
        assert.deepEqual(payloadOf(every(variant("hours", 12))).panels[0]!.every, same(variant("hours", 12)));
        const parts = "Allocation: `panels`' \"warehouses\" draws an amount in each bin, and its bins are days or parts of one — give its `every` as a day, or as a step a day divides into: variant(\"hours\", 12)";
        for (const step of [variant("hours", 5), variant("days", 2), variant("weeks", 1), variant("hours", 0)]) refusedWindows(every(step), parts);
        refusedWindows(every({ week: variant("days", 1) }), "Allocation: `panels`' \"warehouses\" draws an amount in each bin, the same bins in every period — give its `every` as one step");
    });

    test("the app's own split is carried, and shares a quantity as it says; another function is refused", () => {
        const kind = payloadOf(events({ amounts: { field: "comes", split: windows.morningsFirst } })).kinds[0]!;
        if (kind.booking.split.type !== "some") assert.fail("the kind carries its split");
        const bins = [0, 12, 24, 36].map((hour) => new Date(may(10).getTime() + hour * 3_600_000));
        assert.deepEqual([...kind.booking.split.value(100, bins)].map(([, amount]) => amount), [40, 10, 30, 10].map((n, i) => i === 0 ? n + 10 : n));
        assert.throws(() => windowsBoard(events({ amounts: { field: "comes", split: East.function([FloatType], FloatType, (_$, n) => n) } })),
            /`amounts\.split` is an East function from a quantity and each bin's start to how much is in each — /);
    });

    test("the requests the app says are booked are carried by their keys, whatever the board reads; none where it does not say", () => {
        const requests = (booked: unknown) => (base: WindowsBase) => ({ requests: Allocation.requests(base.deliveries.read(), {
            label: (d: { code: unknown }) => d.code, quantity: (d: { tonnes: unknown }) => d.tonnes, booked,
        } as never) });
        assert.equal(payload.kinds[0]!.booked.size, 0);
        const { booked } = payloadOf(requests((d: { tonnes: ExprType<typeof FloatType> }, key: ExprType<typeof StringType>) => East.greater(d.tonnes, 239.0).or(() => East.equal(key, "D-4521")))).kinds[0]!;
        assert.deepEqual([...booked], ["D-4466", "D-4477", "D-4521", "D-4547"]);
        assert.throws(() => windowsBoard(requests((d: { tonnes: ExprType<typeof FloatType> }) => d.tonnes)), /Allocation\.requests: `booked` returns a Boolean, whether a request is booked already — and this one returns \.Float/);
    });

    test("what an amount in each bin does not go with", () => {
        assert.throws(() => windowsBoard(events({ allocations: { field: "tonnes", of: "warehouses" } })), /./);
        assert.throws(() => windowsBoard(events({ amounts: { field: "tonnes" } })), /`amounts\.field` names a Dict of DateTime to Float field/);
        assert.throws(() => windowsBoard(events({ start: undefined, end: undefined, at: "start" })), /`amounts` holds an amount for each bin from a booking's `start` to its `end`/);
        refusedWindows(() => ({ panels: [{ of: "warehouses", axis: "vertical" }] }),
            "Allocation: `panels`' \"warehouses\" draws an amount in each bin of a booking, along its row — its `axis` is \"horizontal\", its own by default");
        refusedWindows((base) => ({ resources: { warehouses: Schedule.resources(base.warehouses.read(), { ...WAREHOUSES, stock: () => ({ at: may(1), quantity: 0.0 }) } as never) } }),
            "Allocation: resources.warehouses gives its `stock`, and events.windows holds an amount in each bin of it, up to its `max` — leave `stock` out");
        refusedWindows(() => ({ panels: [{ of: "warehouses", hours: { from: 6, to: 18 } }] }),
            "Allocation: `panels`' \"warehouses\" draws an amount in each bin, and its bins are days or parts of one, whole — leave `hours` out");
        assert.throws(() => windowsBoard(() => ({ fit: Func.bind(wh.warehouseShelfFit) })), /judges what a booking is allocated to, and events\.windows holds an amount in each bin of its own lane/);
    });

    test("with no `panels` it is the same one panel, its bins a day, or as `every` says", () => {
        const [byDay, byHalf] = [payloadOf(() => ({ panels: undefined })), payloadOf(() => ({ panels: undefined, every: variant("hours", 12) }))];
        assert.deepEqual([byDay, byHalf].map(({ panels }) => panels.map(({ slot, axis, every }) => [slot, axis.type, every])),
            [variant("days", 1), variant("hours", 12)].map((step) => [["warehouses", "horizontal", same(step as never)]]));
    });
});

// ============================================================================
// What fails to compile
// ============================================================================

/** Never run: each line marked below must fail to compile, or the build fails on the unused directive. */
export function panelsTypeChecks(): void {
    /** The props of a board of several kinds, alone: an error is on the prop that is wrong. */
    const props = <E extends AllocationKinds>(given: AllocationKindsProps<E>) => given;
    East.function([], NullType, ($) => {
        const bound = $.let(Record.bind(wh.warehouseDeliveries)), out = $.let(Record.bind(wh.warehouseRuns));
        const orders = $.let(Data.bind(wh.warehouseOrders)), rows = $.let(Data.bind(wh.warehouseShelves)), bays = $.let(Data.bind(wh.warehouseBays));
        const fit = $.let(Func.bind(wh.warehouseShelfFit));
        const common = { name: "Delivery", icon: "box", start: "start", end: "end", resource: { field: "lane", of: "bays" }, quantity: { field: "pallets" } } as const;
        const request = { field: "order", of: "orders" } as const, allocations = { field: "shelves", of: "shelves" } as const;
        const deliveries = Schedule.events(bound, { ...common, request, allocations: { ...allocations, lands: "lands" } });
        const runs = Schedule.events(out, { ...common, request, allocations: { ...allocations, flow: "out" } });
        // @ts-expect-error — `lands` is a Dict of String to DateTime field, and "shelves" is a Dict of String to Float one
        Schedule.events(bound, { ...common, request, allocations: { ...allocations, lands: "shelves" } });
        // @ts-expect-error — `request.field` is an Option of a String field, and "lane" is a String one
        Schedule.events(bound, { ...common, request: { field: "lane", of: "orders" }, allocations });
        const shelves = Schedule.resources(rows.read(), {
            name: "Shelves", icon: "i", label: (s) => s.name, min: () => 0.0, max: (s) => s.max, stock: (s) => ({ at: s.countedAt, quantity: s.counted }),
        });
        // @ts-expect-error — `stock` returns an Allocation.Types.Stock, what a resource was counted at and when
        Schedule.resources(rows.read(), { name: "Shelves", icon: "i", label: (s) => s.name, min: () => 0.0, max: (s) => s.max, stock: (s) => s.counted });
        const board = {
            panels: [{ of: "bays" }, { of: "shelves" }], events: { deliveries, runs }, requests: { orders: Allocation.requests(orders.read(), { label: (o) => o.code, quantity: (o) => o.pallets }) },
            resources: { bays: Schedule.resources(bays.read(), { name: "Bays", icon: "i", label: (b) => b.name }), shelves },
        };
        props({ ...board, fit: { deliveries: fit, runs: fit }, columns: { deliveries: [{ key: "note", label: "Note", text: (b) => b.note.unwrap("some", () => "") }] } });
        // @ts-expect-error — a column reads its own kind's row, which has no field "carrier"
        props({ ...board, fit: { deliveries: fit, runs: fit }, columns: { deliveries: [{ key: "carrier", label: "Carrier", text: (b) => b.carrier }] } });
        // @ts-expect-error — a fit for each kind, and the runs have none
        props({ ...board, fit: { deliveries: fit } });
        // @ts-expect-error — a period is a day, a week or a month
        props({ ...board, fit: { deliveries: fit, runs: fit }, view: { period: "year" } });
        // @ts-expect-error — an axis is vertical or horizontal
        props({ ...board, fit: { deliveries: fit, runs: fit }, panels: [{ of: "bays", axis: "diagonal" }, { of: "shelves" }] });
        // The tag takes the board of several kinds, and the board of one.
        Allocation({ ...board, fit: { deliveries: fit, runs: fit } });
        Allocation({ ...board, events: { deliveries }, requests: Allocation.requests(orders.read(), { label: (o) => o.code, quantity: (o) => o.pallets }), fit });
        // @ts-expect-error — nor does either form of the tag take a fit for one kind of two
        Allocation({ ...board, fit: { deliveries: fit } });
        return null;
    });
}
