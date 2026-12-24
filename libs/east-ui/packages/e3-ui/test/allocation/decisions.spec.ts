/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/**
 * The Allocation's `optimise` as a run for each decision: what the payload carries of each — its function, whether that is
 * told which decision was picked, what it may change and its words — and the prop's refusals; and the warehouse's own runs
 * over its records, part planned: each changes what it decides and nothing else, one function taking two of them, and the
 * whole day leaves nothing waiting that a lane and a shelf have room for.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, DateTimeType, DictType, East, FloatType, IntegerType, SortedMap, StringType, StructType, compareFor, equalFor, isTypeEqual, printType, type EastIR, type EastType,
    type ValueTypeOf,
} from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import e3 from "@elaraai/e3";
import { RecordSliceWhereType } from "@elaraai/east-ui/internal";
import { Allocation } from "@elaraai/e3-ui";
import { AllocationOptimiseRunType, Func, allocationOptimiseBinding, allocationOptimiseRuns } from "@elaraai/e3-ui/internal";
import { patchedFor } from "../patches.js";
import { refusingPlatform } from "../refusing-platform.js";
import * as ex from "./decisions.examples.js";
import * as wh from "./warehouse.js";

describeEast("Allocation — the example of a run for each decision", test => {
    Assert.examples(test, { allocationPanelsDecisions: ex.allocationPanelsDecisions });
}, { platformFns: TestImpl });

const byString = compareFor(StringType);
const RECORDS = { deliveries: wh.WarehouseBookings, runs: wh.WarehouseBookings };
/** The board's booking kinds; and one that holds an amount in each bin. */
const KINDS = [{ slot: "deliveries", amounts: false }, { slot: "runs", amounts: false }], WINDOWS = [{ slot: "windows", amounts: true }];

/** The runs the payload carries for an `optimise`, evaluated as a page is. */
function runsOf(given: unknown, kinds: readonly { slot: string; amounts: boolean }[] = KINDS): ValueTypeOf<typeof AllocationOptimiseRunType>[] {
    const edits = [East.value("warehouse_open_deliveries"), East.value("warehouse_open_runs")];
    return East.compile(East.function([], ArrayType(AllocationOptimiseRunType), () =>
        East.value(allocationOptimiseRuns(given, kinds, (run, name, told) => allocationOptimiseBinding(run, RECORDS as never, edits, name, told)), ArrayType(AllocationOptimiseRunType))), refusingPlatform)();
}
/** A function of the test's own, from a request to the board's answer. */
const answering = (name: string, request: EastType) => e3.function(name, { inputs: [], args: [request], output: wh.WarehouseOptimised }, ($) => {
    const held = $.const(new Map(), wh.WarehouseBookings);
    return { events: { deliveries: East.diff(held, held), runs: East.diff(held, held) } };
});

describe("the runs of `optimise`", () => {
    test("OptimiseDecisionRequest is an OptimiseRequest, and the decision picked", () => {
        assert.ok(isTypeEqual(Allocation.Types.OptimiseDecisionRequest,
            StructType({ day: DateTimeType, run: IntegerType, slice: DictType(StringType, RecordSliceWhereType), decision: StringType })));
    });

    test("one function is one run that may change everything, told nothing; no prop is no run", () => {
        assert.deepEqual(runsOf(undefined), []);
        const [run, ...others] = runsOf(Func.bind(ex.planDay));
        assert.deepEqual([others.length, run!.run.name, run!.told, run!.label.type, run!.changes.type], [0, "warehouse_plan_day", false, "none", "none"]);
    });

    test("a run a name: each in the order given, with its function, its words and what it may change; one function under two is told which was picked", () => {
        const runs = runsOf({
            day: { run: Func.bind(ex.planDay), label: "Whole day" }, shelves: { run: Func.bind(ex.chooseOpenShelves), changes: { deliveries: "allocations" } },
            pulls: { run: Func.bind(ex.chooseOpenShelves), changes: { runs: "allocations" } }, both: { run: Func.bind(ex.bookBays), changes: { deliveries: "booking", runs: "booking" } },
        });
        assert.deepEqual(runs.map(({ key, run, told, label }) => [key, run.name, told, label.type === "some" ? label.value : undefined]), [
            ["day", "warehouse_plan_day", false, "Whole day"], ["shelves", "warehouse_choose_shelves", true, undefined], ["pulls", "warehouse_choose_shelves", true, undefined],
            ["both", "warehouse_book_bays", false, undefined],
        ]);
        assert.deepEqual(runs.map(({ changes }) => changes.type === "some" ? [...changes.value].map(([slot, part]) => `${slot} ${part.type}`) : "everything"),
            ["everything", ["deliveries allocations"], ["runs allocations"], ["deliveries booking", "runs booking"]]);
    });

    test("one that asks for the decision is refused where there is none to tell it: alone", () => {
        assert.throws(() => runsOf(Func.bind(ex.chooseOpenShelves)), {
            message: `Allocation: \`optimise\` asks ${printType(Allocation.Types.OptimiseDecisionRequest)}, not Allocation.Types.OptimiseRequest — ` +
                "a request carries the period in view, the run's number and the page's narrowing, and no row: the function reads what it needs from the workspace",
        });
    });

    test("a run's function is held to the board's request and answer, a refusal naming the run", () => {
        const Asks = StructType({ day: DateTimeType, hours: FloatType }), AsksDecision = StructType({ day: DateTimeType, decision: StringType });
        assert.throws(() => runsOf({ bays: { run: Func.bind(answering("decisions_spec_asks", Asks)) } }), {
            message: `Allocation: \`optimise.bays.run\` asks ${printType(Asks)}, not Allocation.Types.OptimiseRequest — ` +
                "a request carries the day in view, the run's number and the page's narrowing, and no row: the function reads what it needs from the workspace",
        });
        assert.throws(() => runsOf({ bays: { run: Func.bind(answering("decisions_spec_asks_decision", AsksDecision)) } }), {
            message: `Allocation: \`optimise.bays.run\` asks ${printType(AsksDecision)}, not Allocation.Types.OptimiseDecisionRequest — ` +
                "a request carries the day in view, the run's number and the page's narrowing, and the decision picked, and no row: the function reads what it needs from the workspace",
        });
        assert.throws(() => runsOf({ bays: { run: East.value("book_bays") } }), /^Error: Allocation: `optimise\.bays\.run` is Func\.bind of the app's e3\.function from Allocation\.Types\.OptimiseRequest to /);
    });

    test("a run that reads a record the board edits and does not list it fails as the page is evaluated, naming the run", () => {
        const undrafted = e3.function("decisions_spec_undrafted", { inputs: [ex.openRuns], args: [Allocation.Types.OptimiseRequest], output: wh.WarehouseOptimised }, ($, runs) => {
            const held = $.const(new Map(), wh.WarehouseBookings);
            return { events: { deliveries: East.diff(held, held), runs: East.diff(runs, runs) } };
        });
        assert.throws(() => runsOf({ bays: { run: Func.bind(undrafted) } }), (error: Error) => error.message.includes(
            "Allocation: `optimise.bays.run` is the function 'decisions_spec_undrafted', which reads the record 'warehouse_open_runs' that the Allocation edits and does not list it in `drafts`"));
    });

    test("what is no run, holds none, or changes nothing there is, is refused with the change to make", () => {
        const run = Func.bind(ex.bookBays);
        const refused: readonly (readonly [unknown, string, typeof KINDS?])[] = [
            [{}, "`optimise` holds a run for each decision — optimise={{ day: { run }, … }} — and this one holds none"],
            [{ bays: run }, "optimise.bays is a run, its function under `run` — bays: { run: Func.bind(fn), changes: { deliveries: \"booking\" } } — with no `changes`, one that may change everything"],
            [{ run }, "optimise.run is a run, its function under `run` — run: { run: Func.bind(fn), changes: { deliveries: \"booking\" } } — with no `changes`, one that may change everything"],
            [{ bays: { label: "Bays" } }, "optimise.bays is a run, its function under `run` — bays: { run: Func.bind(fn), changes: { deliveries: \"booking\" } } — with no `changes`, one that may change everything"],
            [{ bays: { run, changes: {} } }, "optimise.bays's `changes` names nothing, so its run could change nothing — leave it out for a run that may change everything"],
            [{ bays: { run, changes: { delivery: "booking" } } }, "optimise.bays's `changes` names a kind's `events` slot — \"deliveries\", \"runs\" — and it names \"delivery\""],
            [{ bays: { run, changes: { deliveries: "lanes" } } }, "optimise.bays changes a kind's \"booking\" or its \"allocations\", and changes.deliveries is lanes"],
            [{ plan: { run, changes: { windows: "allocations" } } },
                "optimise.plan changes events.windows's \"allocations\", and it holds an amount in each bin of its own lane, on no other resource — its bookings are \"booking\"", WINDOWS],
        ];
        for (const [given, message, kinds] of refused) assert.throws(() => runsOf(given, kinds), { message: `Allocation: ${message}` });
        assert.equal(runsOf({ plan: { run, changes: { windows: "booking" } } }, WINDOWS).length, 1);
    });
});

describe("the warehouse part planned: a run for each decision", () => {
    type Booking = ValueTypeOf<typeof wh.WarehouseBooking>;
    type Rows = ReadonlyMap<string, Booking>;
    const patched = patchedFor(wh.WarehouseBookings), sameRow = equalFor(wh.WarehouseBooking), lanes = (names: readonly string[]) => new SortedMap(names.map((name) => [name, { name }] as const), byString);
    const bays = lanes(["Bay 1", "Bay 2", "Bay 3"]), lines = lanes(["Line 1", "Line 2", "Line 3"]);
    const request = { day: wh.warehouseDay, run: 1n, slice: new Map() };
    /** What a run leaves of each record, given what it reads after the two. */
    const run = (def: { body: unknown }, reads: readonly unknown[], asked: object = request, ins: Rows = ex.openDeliveryRows, outs: Rows = ex.openRunRows) => {
        const { events } = (def.body as EastIR<EastType[], EastType>).compile([])(...[ins, outs, ...reads, asked] as never[]) as unknown as { events: { deliveries: unknown; runs: unknown } };
        return { ins: patched(ins, events.deliveries) as Rows, outs: patched(outs, events.runs) as Rows };
    };
    const changed = (was: Rows, now: Rows) => [...now].filter(([id, row]) => was.has(id) && !sameRow(was.get(id)!, row)), added = (was: Rows, now: Rows) => [...now].filter(([id]) => !was.has(id));
    const onDay = (rows: Rows) => [...rows.values()].filter(({ start }) => start >= wh.warehouseDay && start < wh.warehouseNextDay);
    const placed = ({ shelves, pallets }: Booking) => [...shelves.values()].reduce((sum, n) => sum + n, 0) === pallets;
    const codes = (rows: readonly (readonly [string, Booking])[]) => rows.map(([, { order }]) => order.type === "some" ? order.value : "").sort(byString);

    test("the bays' books what waits, on no shelf, and changes no booking there was, nor any run", () => {
        const { ins, outs } = run(ex.bookBays, [ex.openOrderRows, bays]), more = added(ex.openDeliveryRows, ins);
        assert.deepEqual(codes(more), ["D-4511", "D-4512", "D-4513"]);
        assert.ok(more.every(([, { shelves }]) => shelves.size === 0));
        assert.deepEqual([changed(ex.openDeliveryRows, ins), changed(ex.openRunRows, outs), added(ex.openRunRows, outs)], [[], [], []]);
    });

    test("the lines' books the runs that wait, on no shelf, and leaves the deliveries", () => {
        const { ins, outs } = run(ex.bookLines, [ex.openPullRows, lines]), more = added(ex.openRunRows, outs);
        assert.ok(more.length > 0 && more.every(([, { shelves }]) => shelves.size === 0));
        assert.deepEqual([changed(ex.openRunRows, outs), changed(ex.openDeliveryRows, ins), added(ex.openDeliveryRows, ins)], [[], [], []]);
    });

    test("one function chooses the shelves of the kind it is told, and moves, adds and removes nothing", () => {
        const shelve = (decision: string) => run(ex.chooseOpenShelves, [wh.warehouseShelfRows], { ...request, decision }), landed = shelve("shelves"), drawn = shelve("pulls");
        assert.deepEqual([codes(changed(ex.openDeliveryRows, landed.ins)), changed(ex.openRunRows, landed.outs)], [["D-4483", "D-4493", "D-4503"], []]);
        assert.deepEqual([changed(ex.openDeliveryRows, drawn.ins), codes(changed(ex.openRunRows, drawn.outs))], [[], ["U-7108", "U-7114"]]);
        for (const [was, now] of [[ex.openDeliveryRows, landed.ins], [ex.openRunRows, drawn.outs]] as const) {
            assert.equal(now.size, was.size);
            for (const [id, row] of changed(was, now)) assert.ok(placed(row) && sameRow({ ...row, shelves: was.get(id)!.shelves }, was.get(id)!), `${id} keeps all but its shelves`);
        }
    });

    test("the whole day books and places everything due, and a second run over it changes nothing", () => {
        const reads = [ex.openOrderRows, ex.openPullRows, bays, lines, wh.warehouseShelfRows], { ins, outs } = run(ex.planDay, reads);
        assert.deepEqual(codes(added(ex.openDeliveryRows, ins)), ["D-4511", "D-4512", "D-4513"]);
        assert.ok([...onDay(ins), ...onDay(outs)].every(placed), "every booking of the day is whole on its shelves");
        const again = run(ex.planDay, reads, { ...request, run: 2n }, ins, outs);
        assert.deepEqual([changed(ins, again.ins), added(ins, again.ins), changed(outs, again.outs), added(outs, again.outs)], [[], [], [], []]);
    });
});
