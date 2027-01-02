/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/**
 * The warehouse of the Allocation's linked panels: its deliveries, booked into
 * bays and landing on shelves, and its production runs, booked into lines and
 * drawn from them; the orders and the pulls they book; its shelves, each last
 * counted on 1 May, its bays and its lines; the days it publishes; its fit
 * and its optimiser on e3; and what sums its panels up, by aisle. Records, data
 * and functions alone, no board: the examples, the showcase and an end-to-end
 * page read the same ones.
 *
 * May 2027 is the design's month. Tue 11, the day its boards draw, is written
 * out; every other weekday is made by one fixed sequence, the days before it
 * worked back from its opening stock and those after on from its close, so no
 * shelf is ever drawn below nothing. Every name and figure is made up.
 */
import {
    ArrayType, DateTimeType, DictType, East, FloatType, IntegerType, NullType, OptionType, SortedMap, StringType, StructType, VariantType, compareFor, none, some, variant, type ValueTypeOf,
} from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Allocation } from "@elaraai/e3-ui";

/** One booking, a delivery's or a run's: its lane, its times, what it books and how much, and how much is on each shelf. */
export const WarehouseBooking = StructType({
    lane: StringType, start: DateTimeType, end: DateTimeType,
    order: OptionType(StringType), pallets: FloatType,
    // How much on each shelf; and when it lands there, for a shelf set later than the booking.
    shelves: DictType(StringType, FloatType), lands: DictType(StringType, DateTimeType),
    note: OptionType(StringType),
});
/** The bookings, by their keys. */
export const WarehouseBookings = DictType(StringType, WarehouseBooking);
/** What a booking books: a delivery's order, or a run's pull. */
export const WarehouseOrder = StructType({ code: StringType, goods: StringType, pallets: FloatType, hours: FloatType, due: DateTimeType });
/** A shelf: the most it takes, and what it was last counted at, and when. */
export const WarehouseShelf = StructType({ name: StringType, aisle: StringType, max: FloatType, counted: FloatType, countedAt: DateTimeType });
/** A bay or a line. */
export const WarehouseLane = StructType({ name: StringType });
/** A day of the warehouse's plan: a draft, or published and when. */
export const WarehouseDay = StructType({ state: VariantType({ draft: NullType, published: StructType({ at: DateTimeType }) }) });

type Booking = ValueTypeOf<typeof WarehouseBooking>;
type Order = ValueTypeOf<typeof WarehouseOrder>;

const byString = compareFor(StringType), byDate = compareFor(DateTimeType);
const MINUTE = 60_000;

/** The day the design's boards draw: Tue 11 May 2027. */
export const warehouseDay = new Date("2027-05-11T00:00:00Z");
/** The day after it. */
export const warehouseNextDay = new Date("2027-05-12T00:00:00Z");
/** When every shelf was last counted: as the month starts. */
export const warehouseCounted = new Date("2027-05-01T00:00:00Z");

const SHELVES = ["S-A1", "S-A2", "S-A3", "S-A4", "S-B1", "S-B2", "S-B3", "S-B4", "S-C1", "S-C2", "S-C3", "S-C4"];
const BAYS = ["Bay 1", "Bay 2", "Bay 3"], LINES = ["Line 1", "Line 2", "Line 3"], GOODS = ["Ambient", "Chilled", "Frozen", "Bulk"];

/** Tue 11's deliveries: each its order, its bay, when it starts (minutes past midnight), how many half hours it takes, its pallets and its shelf. */
const DELIVERIES: readonly (readonly [string, number, number, number, number, string])[] = [
    ["D-4459", 0, 390, 1, 12, "S-A1"], ["D-4466", 0, 570, 3, 24, "S-A2"], ["D-4480", 0, 720, 2, 18, "S-B3"], ["D-4462", 1, 420, 4, 30, "S-B1"],
    ["D-4471", 1, 600, 1, 10, "S-C2"], ["D-4483", 1, 660, 2, 16, "S-A4"], ["D-4493", 1, 810, 1, 8, "S-C4"], ["D-4477", 2, 360, 2, 20, "S-B2"],
    ["D-4487", 2, 510, 2, 14, "S-C1"], ["D-4501", 2, 630, 3, 22, "S-B4"], ["D-4503", 2, 780, 1, 6, "S-A3"],
];
/** Tue 11's runs: each its pull, its line, when it starts (minutes past midnight), how many hours it takes, its pallets and its shelf. */
const RUNS: readonly (readonly [string, number, number, number, number, string])[] = [
    ["U-7101", 0, 420, 2, 12, "S-A1"], ["U-7104", 0, 600, 3, 18, "S-A2"], ["U-7108", 0, 780, 2, 10, "S-B3"], ["U-7112", 0, 960, 2, 8, "S-B4"],
    ["U-7102", 1, 420, 2, 14, "S-B1"], ["U-7105", 1, 720, 1, 6, "S-A2"], ["U-7109", 1, 780, 3, 20, "S-B1"], ["U-7113", 1, 1020, 2, 9, "S-C2"],
    ["U-7103", 2, 360, 3, 16, "S-B2"], ["U-7106", 2, 600, 2, 12, "S-C1"], ["U-7110", 2, 780, 2, 14, "S-B4"], ["U-7114", 2, 960, 1, 5, "S-A4"],
];
/** What each shelf has as Tue 11 opens; the others nothing. */
const OPENING: Readonly<Record<string, number>> = { "S-A1": 10, "S-A2": 16, "S-B3": 20, "S-C3": 9, "S-B1": 8, "S-C2": 6 };
/** What waits to be booked: orders and pulls no booking books yet, each the day of May it is due, its pallets and its hours. */
const WAITING: readonly (readonly [string, number, number, number])[] = [
    ["D-4511", 10, 12, 1], ["D-4512", 11, 18, 1.5], ["D-4513", 11, 9, 0.5], ["D-4514", 12, 26, 2],
    ["U-7121", 10, 8, 1], ["U-7122", 11, 10, 2], ["U-7123", 12, 14, 2],
];

/** The month, made once: the deliveries, the runs, what they book, and what each shelf had as it started. */
const month = (() => {
    const deliveries = new SortedMap<string, Booking>([], byString), runs = new SortedMap<string, Booking>([], byString);
    const orders = new SortedMap<string, Order>([], byString), pulls = new SortedMap<string, Order>([], byString);
    // The sequence every other day is made by.
    let seed = 7;
    const pick = (n: number) => { seed = (seed * 48_271) % 2_147_483_647; return Math.floor((seed / 2_147_483_647) * n); };
    const dayOf = (d: number) => warehouseCounted.getTime() + (d - 1) * 1_440 * MINUTE;
    // The bookings' keys count on from 3101 and 5101, in the order they are made.
    let made = 0;
    const add = (lands: boolean, code: string, d: number, lane: number, at: number, n: number, pallets: number, shelf: string) => {
        const start = new Date(dayOf(d) + at * MINUTE), minutes = n * (lands ? 30 : 60), rows = lands ? deliveries : runs;
        rows.set(String((lands ? 3101 : 5101) + rows.size), {
            lane: (lands ? BAYS : LINES)[lane]!, start, end: new Date(start.getTime() + minutes * MINUTE), order: some(code), pallets,
            shelves: new SortedMap([[shelf, pallets]], byString), lands: new SortedMap<string, Date>([], byString), note: none,
        });
        (lands ? orders : pulls).set(code, { code, goods: GOODS[made++ % GOODS.length]!, pallets, hours: minutes / 60, due: new Date(dayOf(d)) });
    };
    for (const [code, lane, at, n, pallets, shelf] of DELIVERIES) add(true, code, 11, lane, at, n, pallets, shelf);
    for (const [code, lane, at, n, pallets, shelf] of RUNS) add(false, code, 11, lane, at, n, pallets, shelf);

    // When each bay and each line is taken on a day, by time, what lands first.
    const taken = () => {
        const slots: { lands: boolean; lane: number; at: number; n: number }[] = [];
        for (let lane = 0; lane < BAYS.length; lane++) {
            for (let bin = pick(3); bin < 17;) {
                const n = 1 + pick(4);
                if (bin + n > 18) break;
                slots.push({ lands: true, lane, at: 360 + bin * 30, n });
                bin += n + 1 + pick(4);
            }
        }
        for (let lane = 0; lane < LINES.length; lane++) {
            for (let hour = 6 + pick(2); hour < 20;) {
                const n = 1 + pick(3);
                slots.push({ lands: false, lane, at: hour * 60, n });
                hour += n + pick(3);
            }
        }
        return slots.sort((a, b) => a.at - b.at || (a.lands ? -1 : 1));
    };
    // 1 May is a Saturday.
    const working = (d: number) => (d + 5) % 7 !== 0 && (d + 5) % 7 !== 6;
    const now = new Map(SHELVES.map((shelf) => [shelf, OPENING[shelf] ?? 0]));
    // One of the four shelves with the most, or with the least.
    const choose = (most: boolean) => SHELVES.slice().sort((a, b) => (now.get(a)! - now.get(b)!) * (most ? -1 : 1) || byString(a, b))[pick(4)]!;
    // Back from Tue 11's opening stock: a run puts back what it took, and a delivery takes back what it brought.
    let delivery = 4210, run = 6901;
    for (let d = 10; d >= 1; d--) {
        if (!working(d)) continue;
        for (const { lands, lane, at, n } of taken().reverse()) {
            const shelf = choose(lands), has = now.get(shelf)!;
            const pallets = lands ? Math.min(has, n * 6 + pick(5)) : Math.min(40 - has, n * 5 + pick(4));
            if (pallets < 4) continue;
            now.set(shelf, has + (lands ? -pallets : pallets));
            add(lands, lands ? `D-${delivery++}` : `U-${run++}`, d, lane, at, n, pallets, shelf);
        }
    }
    const counted = new Map(now);
    // On from Tue 11's close.
    for (const shelf of SHELVES) now.set(shelf, OPENING[shelf] ?? 0);
    for (const [, , , , pallets, shelf] of DELIVERIES) now.set(shelf, now.get(shelf)! + pallets);
    for (const [, , , , pallets, shelf] of RUNS) now.set(shelf, now.get(shelf)! - pallets);
    delivery = 4601;
    run = 7301;
    for (let d = 12; d <= 31; d++) {
        if (!working(d)) continue;
        for (const { lands, lane, at, n } of taken()) {
            const shelf = choose(!lands), has = now.get(shelf)!;
            const pallets = lands ? Math.min(n * 6 + pick(5), 50 - has) : Math.min(has, n * 5 + pick(4));
            if (pallets < 4) continue;
            now.set(shelf, has + (lands ? pallets : -pallets));
            add(lands, lands ? `D-${delivery++}` : `U-${run++}`, d, lane, at, n, pallets, shelf);
        }
    }
    for (const [i, [code, d, pallets, hours]] of WAITING.entries()) {
        (code.startsWith("D") ? orders : pulls).set(code, { code, goods: GOODS[i % GOODS.length]!, pallets, hours, due: new Date(dayOf(d)) });
    }
    return { deliveries, runs, orders, pulls, counted };
})();

/** The deliveries by key: D-4466 is 3102. */
export const warehouseDeliveryRows: SortedMap<string, Booking> = month.deliveries;
/** The runs by key: U-7101 is 5101. */
export const warehouseRunRows: SortedMap<string, Booking> = month.runs;
/** What the deliveries book, by code. */
export const warehouseOrderRows: SortedMap<string, Order> = month.orders;
/** What the runs book, by code. */
export const warehousePullRows: SortedMap<string, Order> = month.pulls;
/** Every shelf, holding at most 60 pallets, and what it had as the month started. */
export const warehouseShelfRows: SortedMap<string, ValueTypeOf<typeof WarehouseShelf>> = new SortedMap(SHELVES.map((name) =>
    [name, { name, aisle: `Aisle ${name[2]} · bay ${name[3]}`, max: 60, counted: month.counted.get(name)!, countedAt: warehouseCounted }] as const), byString);

/** The days of the plan: Mon 10 May published as it closed, the day the boards draw a draft. */
export const warehouseDayRows: SortedMap<Date, ValueTypeOf<typeof WarehouseDay>> = new SortedMap<Date, ValueTypeOf<typeof WarehouseDay>>([
    [new Date("2027-05-10T00:00:00Z"), { state: variant("published", { at: new Date("2027-05-10T18:00:00Z") }) }],
    [warehouseDay, { state: variant("draft", null) }],
], byDate);

/** The deliveries, which the board writes. */
export const warehouseDeliveries = e3.record("warehouse_deliveries", WarehouseBookings, {
    initial: warehouseDeliveryRows,
    indexes: (index) => ({
        warehouse_deliveries_by_time: index.interval({ from: "start", to: "end" }),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});
/** The runs, which the board writes. */
export const warehouseRuns = e3.record("warehouse_runs", WarehouseBookings, {
    initial: warehouseRunRows,
    indexes: (index) => ({
        warehouse_runs_by_time: index.interval({ from: "start", to: "end" }),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});
/** The days, which the board publishes. */
export const warehouseDays = e3.record("warehouse_days", DictType(DateTimeType, WarehouseDay), {
    initial: warehouseDayRows,
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});
/** What a delivery books: every one's order, and those waiting for a bay. */
export const warehouseOrders = e3.record("warehouse_orders", DictType(StringType, WarehouseOrder), { initial: warehouseOrderRows });
/** What a run books: every one's pull, and those waiting for a line. */
export const warehousePulls = e3.record("warehouse_pulls", DictType(StringType, WarehouseOrder), { initial: warehousePullRows });
/** The shelves, each last counted as the month started. */
export const warehouseShelves = e3.record("warehouse_shelves", DictType(StringType, WarehouseShelf), { initial: warehouseShelfRows });
/** The bays deliveries are booked into. */
export const warehouseBays = e3.record("warehouse_bays", DictType(StringType, WarehouseLane), { initial: new Map(BAYS.map((name) => [name, { name }])) });
/** The lines runs are booked into. */
export const warehouseLines = e3.record("warehouse_lines", DictType(StringType, WarehouseLane), { initial: new Map(LINES.map((name) => [name, { name }])) });

/** Bookings as stock moving. */
export const Moves = ArrayType(Allocation.Types.StockMove);
/** Which of the board's kinds bookings are of: their slot, and whether they land on a shelf or are drawn from it. */
export const Kind = StructType({ slot: StringType, flow: Allocation.Types.Flow });
/** What lands: the deliveries. */
export const LANDS: ValueTypeOf<typeof Kind> = { slot: "deliveries", flow: variant("in", null) };
/** What is drawn: the runs. */
export const DRAWN: ValueTypeOf<typeof Kind> = { slot: "runs", flow: variant("out", null) };
/** One booking as stock moving, by its kind, its key and its row: a move for each allocation, which lands when `lands` says, and never before the booking's start. */
export const warehouseMoves = East.function([Kind, StringType, WarehouseBooking], Moves, (_$, kind, key, booking) =>
    booking.shelves.toArray((_$2, quantity, shelf) => ({
        resource: shelf, at: East.max(booking.start, booking.lands.get(shelf, () => booking.start)), quantity, flow: kind.flow, kind: kind.slot,
        booking: key, label: booking.order.unwrap("some", () => key),
    })));

/**
 * The warehouse's fit, on e3: the board's placements judged by what each shelf has and is left with. It is sent no row:
 * it reads the bookings through their time indexes, the board's unsaved edits among them, from each shelf's count to the
 * days asked about.
 */
export const warehouseShelfFit = e3.function("warehouse_shelf_fit", {
    inputs: [
        e3.index(warehouseDeliveries.indexes.warehouse_deliveries_by_time), warehouseDeliveries,
        e3.index(warehouseRuns.indexes.warehouse_runs_by_time), warehouseRuns, warehouseShelves,
    ],
    // The board's unsaved edits are laid over them, and over their indexes.
    drafts: [warehouseDeliveries, warehouseRuns],
    args: [Allocation.Types.StockFitRequest()],
    output: Allocation.Types.StockFitResult,
    runner: { runtime: "east-c" },
}, ($, insByTime, ins, outsByTime, outs, shelfRows, request) => {
    // Every booking between the counts and the days asked about, and those up to 6 days earlier with an allocation still to land.
    const from = $.let(request.day);
    const to = $.let(request.day.addDays(7n));
    $.for(shelfRows, ($2, shelf) => {
        $2.if(East.less(shelf.countedAt, from), ($3) => { $3.assign(from, shelf.countedAt); });
        $2.if(East.greater(shelf.countedAt, to), ($3) => { $3.assign(to, shelf.countedAt); });
    });
    const window = { from: from.addDays(-6n), to };
    const movesOf = $.const(warehouseMoves);
    const moves = $.let([], Moves);
    insByTime.overlapping(window).each($, ($2, _carried, key) => { $2(moves.append(movesOf(LANDS, key, ins.get(key)))); });
    outsByTime.overlapping(window).each($, ($2, _carried, key) => { $2(moves.append(movesOf(DRAWN, key, outs.get(key)))); });
    const context = $.const({
        stocks: shelfRows.map((_$2, shelf) => ({ at: shelf.countedAt, quantity: shelf.counted })), most: shelfRows.map((_$2, shelf) => shelf.max), moves, unit: "pal",
    }, Allocation.Types.StockFitContext);
    const answer = $.const(Allocation.stock.answer());
    const rule = $.const(Allocation.stock.rule);
    return answer(request, context, rule, "ranked by the room or the stock it leaves");
});

/** The answer over both kinds: a patch of each one's record, by its slot on the board. */
export const WarehouseOptimised = Allocation.Types.OptimiseResult({ deliveries: WarehouseBookings, runs: WarehouseBookings });
/** What booking the waiting orders comes to: the bookings with them, and the stock they move. */
const Booked = StructType({ bookings: WarehouseBookings, moves: Moves });
/**
 * Books the orders waiting for one kind's lanes: each, in order, into the lane free first between the hours it is open, and
 * on the shelf the fit's own rule ranks best at that time. One no lane has time for, or no shelf fits, waits on.
 */
export const warehouseBook = East.function(
    [Kind, Allocation.Types.OptimiseRequest, WarehouseBookings, DictType(StringType, WarehouseOrder), DictType(StringType, WarehouseLane), FloatType, FloatType, Allocation.Types.StockFitContext], Booked,
    ($, kind, request, held, orders, lanes, opens, closes, context) => {
        const day = $.const(request.day);
        const bookings = $.let(held.copy());
        const moves = $.let(context.moves.copy());
        const movesOf = $.const(warehouseMoves);
        const answer = $.const(Allocation.stock.answer());
        const rule = $.const(Allocation.stock.rule);
        const taken = $.const(held.toSet((_$2, booking) => booking.order.unwrap("some", () => "")));
        // Due by the plan day, and booked on no day.
        const waiting = $.const(orders.filter((_$2, order, code) => taken.has(code).not().and(() => East.lessEqual(order.due, day))));
        $.for(waiting, ($2, order, code) => {
            const lane = $2.let("");
            const start = $2.let(day.addHours(closes));
            $2.for(lanes, ($3, _lane, key) => {
                const free = $3.let(day.addHours(opens));
                $3.for(bookings, ($4, booking) => {
                    $4.if(East.equal(booking.lane, key).and(() => East.less(booking.start, day.addDays(1n))).and(() => East.greater(booking.end, free)), ($5) => { $5.assign(free, booking.end); });
                });
                $3.if(East.less(free, start), ($4) => { $4.assign(lane, key); $4.assign(start, free); });
            });
            const end = $2.const(start.addMinutes(order.hours.multiply(60.0)));
            $2.if(East.lessEqual(end, day.addHours(closes)), ($3) => {
                const shelves = $3.const(context.stocks.toArray((_$4, _stock, shelf) => shelf));
                const candidates = $3.const(shelves.map((_$4, shelf) => East.value(
                    { booking: none, request: some(code), label: order.code, resource: shelf, quantity: order.pallets, at: start, from: none }, Allocation.Types.StockCandidate())));
                const judged = $3.const(answer({ ask: code, day, kind: kind.slot, flow: kind.flow, scope: request.slice, candidates }, { stocks: context.stocks, most: context.most, moves, unit: context.unit }, rule, ""));
                const best = $3.let("");
                const score = $3.let(-1.0);
                $3.for(judged.fits, ($4, fit, index) => {
                    $4.match(fit, { fits: ($5, found) => {
                        $5.if(East.greater(found.score, score), ($6) => { $6.assign(best, shelves.get(index)); $6.assign(score, found.score); });
                    } });
                });
                $3.if(East.notEqual(best, ""), ($4) => {
                    const id = $4.const(East.str`elara-${request.run}-${code}`);
                    const booking = $4.const({
                        lane, start, end, order: some(code), pallets: order.pallets, shelves: new Map([[best, order.pallets]]), lands: new Map(), note: none,
                    }, WarehouseBooking);
                    $4(bookings.insert(id, booking));
                    $4(moves.append(movesOf(kind, id, booking)));
                });
            });
        });
        return { bookings, moves };
    });
/**
 * The warehouse's optimiser, on e3: every delivery due and not yet booked into the bay free first, then every run due into
 * the line free first, each on the shelf with the most room or the most stock — the runs after the deliveries, so what a
 * delivery lands can be drawn. One run answers a patch of both records, which the board lands as one edit. It is sent no
 * row: it reads both records, the board's unsaved edits laid over them.
 */
export const warehouseOptimise = e3.function("warehouse_optimise", {
    inputs: [warehouseDeliveries, warehouseRuns, warehouseOrders, warehousePulls, warehouseBays, warehouseLines, warehouseShelves],
    drafts: [warehouseDeliveries, warehouseRuns],
    args: [Allocation.Types.OptimiseRequest],
    output: WarehouseOptimised,
    runner: { runtime: "east-c" },
}, ($, deliveries, runs, orders, pulls, bays, lines, shelfRows, request) => {
    const movesOf = $.const(warehouseMoves);
    const book = $.const(warehouseBook);
    // The shelves were counted as the month started: every booking since moves them.
    const moves = $.let([], Moves);
    $.for(deliveries, ($2, booking, key) => { $2(moves.append(movesOf(LANDS, key, booking))); });
    $.for(runs, ($2, booking, key) => { $2(moves.append(movesOf(DRAWN, key, booking))); });
    const stocks = $.const(shelfRows.map((_$2, shelf) => ({ at: shelf.countedAt, quantity: shelf.counted })));
    const most = $.const(shelfRows.map((_$2, shelf) => shelf.max));
    const landed = $.const(book(LANDS, request, deliveries, orders, bays, 6.0, 15.0, { stocks, most, moves, unit: "pal" }));
    const drawn = $.const(book(DRAWN, request, runs, pulls, lines, 6.0, 22.0, { stocks, most, moves: landed.moves, unit: "pal" }));
    return { events: { deliveries: East.diff(deliveries, landed.bookings), runs: East.diff(runs, drawn.bookings) } };
});

/** A figure for each of a panel's columns, by shelf, as a summary is given them. */
const Figures = DictType(StringType, ArrayType(FloatType));
/** One column's figures by aisle: a shelf's is the letter after its `S-`. */
const warehouseByAisle = East.function([Figures, IntegerType], DictType(StringType, FloatType), (_$, figures, column) =>
    figures.groupSum((_$2, _each, shelf) => shelf.substring(2n, 3n), (_$2, each) => each.get(column)));
/** What the warehouse's bars are split by: its aisles, bottom to top, each in its colour, none near a warning's or an over bin's. */
export const warehouseAisles = [
    { key: "A", label: "Aisle A", color: "brand.solid" }, { key: "B", label: "Aisle B", color: "accent.teal" }, { key: "C", label: "Aisle C", color: "accent.blue" },
];
/**
 * What the shelves have between them, bin by bin, by aisle, against all they take. A bin is over where any one shelf is,
 * whatever room the others have: a pallet with no place on its shelf is not helped by a free place on another.
 */
export const warehouseStockByAisle = East.function(
    [Allocation.Types.SummaryContext({ deliveries: WarehouseBooking, runs: WarehouseBooking })], Allocation.Types.Summary, ($, { columns, resources, figures, unit }) => {
        const byAisle = $.const(warehouseByAisle);
        const room = $.const(resources.sum((_$2, shelf) => shelf.max));
        const over = $.const(columns.map((_$2, _column, i) => figures.some((_$3, each, shelf) => East.greater(each.get(i), resources.get(shelf).max))));
        const total = $.const(columns.map((_$2, _column, i) => figures.sum((_$3, each) => each.get(i))));
        const peak = $.const(East.Float.roundHalf(total.maximum()));
        const times = $.const(over.filter((_$2, is) => is).size());
        // What is wrong comes first: beside the shelves' names there is room for some twenty letters.
        const share = $.const(East.Float.roundHalf(peak.toFloat().divide(room).multiply(100.0)));
        return {
            columns: columns.map((_$2, _column, i) => East.value({
                values: byAisle(figures, i), max: some(room), label: none,
                tone: over.get(i).ifElse(() => some(variant("danger", null)), () => none),
            }, Allocation.Types.SummaryBar)),
            note: some({
                text: East.equal(times, 0n).ifElse(() => East.str`Peak ${peak} of ${East.Float.roundHalf(room)} ${unit}`, () => East.str`${times} over · peak ${share}%`),
                tone: East.equal(times, 0n).ifElse(() => none, () => some(variant("danger", null))),
            }),
        };
    });
/** The most a bay or a line moves in a day (pal). */
const LANE_ROOM = 80.0;
/** What one lane's column shows: the pallets it moves in the day, by the aisle they go to or come from, against what it has time for. */
const warehouseLaneBars = East.function([Figures, IntegerType], ArrayType(Allocation.Types.SummaryBar), ($, figures, lanes) => {
    const byAisle = $.const(warehouseByAisle);
    return East.Array.generate(lanes, Allocation.Types.SummaryBar, (_$2, i) => ({ values: byAisle(figures, i), max: some(LANE_ROOM), label: none, tone: none }));
});
/** What each bay takes in the day, by the aisle it goes to. */
export const warehouseBayLoad = East.function([Allocation.Types.SummaryContext({ deliveries: WarehouseBooking })], Allocation.Types.Summary, ($, { columns, figures }) => {
    const bars = $.const(warehouseLaneBars);
    return { columns: bars(figures, columns.size()), note: none };
});
/** What each line draws in the day, by the aisle it comes from. */
export const warehouseLineLoad = East.function([Allocation.Types.SummaryContext({ runs: WarehouseBooking })], Allocation.Types.Summary, ($, { columns, figures }) => {
    const bars = $.const(warehouseLaneBars);
    return { columns: bars(figures, columns.size()), note: none };
});
