/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/**
 * The warehouse part way through planning Tue 11 May: some deliveries wait for a bay, some are booked on no shelf yet,
 * and the runs stand the same way. Its optimiser is a function for each decision, one of them for two, and one for them
 * all, over records of its own, which end with the day.
 */
import { DateTimeType, DictType, East, FloatType, OptionType, SortedMap, StringType, StructType, compareFor, none, some } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Allocation } from "@elaraai/e3-ui";
import {
    DRAWN, Kind, LANDS, Moves, WarehouseBooking, WarehouseBookings, WarehouseLane, WarehouseOptimised, WarehouseOrder, WarehouseShelf, warehouseBays, warehouseBook, warehouseDeliveryRows,
    warehouseLines, warehouseMoves, warehouseNextDay, warehouseOrderRows, warehousePullRows, warehouseRunRows, warehouseShelves,
} from "./warehouse.js";

const byString = compareFor(StringType), byDate = compareFor(DateTimeType);
/** Booked for Tue 11, and on no shelf yet. */
const UNPLACED = ["D-4483", "D-4493", "D-4503", "U-7108", "U-7114"];
/** The bookings up to the day, those not placed yet on no shelf. */
const upToTheDay = (rows: typeof warehouseDeliveryRows): typeof warehouseDeliveryRows => new SortedMap([...rows].flatMap(([key, row]) => {
    if (byDate(row.start, warehouseNextDay) >= 0) return [];
    const unplaced = row.order.type === "some" && UNPLACED.includes(row.order.value);
    return [[key, unplaced ? { ...row, shelves: new SortedMap<string, number>([], byString) } : row] as const];
}), byString);
/** What they book, and what waits to be booked: nothing a later day's booking books. */
const upToTheDayOrders = (orders: typeof warehouseOrderRows, rows: typeof warehouseDeliveryRows): typeof warehouseOrderRows => {
    const later = new Set([...rows.values()].flatMap(({ start, order }) => byDate(start, warehouseNextDay) >= 0 && order.type === "some" ? [order.value] : []));
    return new SortedMap([...orders].filter(([code]) => !later.has(code)), byString);
};

/** The rows the four records start with. */
export const openDeliveryRows: typeof warehouseDeliveryRows = upToTheDay(warehouseDeliveryRows), openRunRows: typeof warehouseRunRows = upToTheDay(warehouseRunRows);
export const openOrderRows: typeof warehouseOrderRows = upToTheDayOrders(warehouseOrderRows, warehouseDeliveryRows);
export const openPullRows: typeof warehousePullRows = upToTheDayOrders(warehousePullRows, warehouseRunRows);

/** The deliveries, part planned. */
export const openDeliveries = e3.record("warehouse_open_deliveries", WarehouseBookings, {
    initial: openDeliveryRows,
    indexes: (index) => ({ warehouse_open_deliveries_by_time: index.interval({ from: "start", to: "end" }) }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
/** The runs, part planned. */
export const openRuns = e3.record("warehouse_open_runs", WarehouseBookings, {
    initial: openRunRows,
    indexes: (index) => ({ warehouse_open_runs_by_time: index.interval({ from: "start", to: "end" }) }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
/** What the deliveries book, and the orders that wait. */
export const openOrders = e3.record("warehouse_open_orders", DictType(StringType, WarehouseOrder), { initial: openOrderRows });
/** What the runs book, and the pulls that wait. */
export const openPulls = e3.record("warehouse_open_pulls", DictType(StringType, WarehouseOrder), { initial: openPullRows });

/** What the shelves were counted at, and every booking since as stock moving: what a placement is judged by. */
const stockOf = East.function([WarehouseBookings, WarehouseBookings, DictType(StringType, WarehouseShelf)], Allocation.Types.StockFitContext, ($, ins, outs, shelfRows) => {
    const movesOf = $.const(warehouseMoves);
    const moves = $.let([], Moves);
    $.for(ins, ($2, booking, key) => { $2(moves.append(movesOf(LANDS, key, booking))); });
    $.for(outs, ($2, booking, key) => { $2(moves.append(movesOf(DRAWN, key, booking))); });
    return { stocks: shelfRows.map((_$2, shelf) => ({ at: shelf.countedAt, quantity: shelf.counted })), most: shelfRows.map((_$2, shelf) => shelf.max), moves, unit: "pal" };
});

/** The fit, over these records: the board's placements judged by what each shelf has and is left with. */
export const openShelfFit = e3.function("warehouse_open_shelf_fit", {
    inputs: [openDeliveries, openRuns, warehouseShelves],
    drafts: [openDeliveries, openRuns],
    args: [Allocation.Types.StockFitRequest()],
    output: Allocation.Types.StockFitResult,
    runner: { runtime: "east-c" },
}, ($, ins, outs, shelfRows, request) => {
    const stock = $.const(stockOf);
    const answer = $.const(Allocation.stock.answer());
    const rule = $.const(Allocation.stock.rule);
    return answer(request, stock(ins, outs, shelfRows), rule, "ranked by the room or the stock it leaves");
});

/** Bookings, and the stock they move. */
const Booked = StructType({ bookings: WarehouseBookings, moves: Moves });
/**
 * One decision: where and when. Books each order that waits into the lane free first between the hours it is open, on no
 * shelf: which shelf is another decision.
 */
const bookLanes = East.function(
    [Allocation.Types.OptimiseRequest, WarehouseBookings, DictType(StringType, WarehouseOrder), DictType(StringType, WarehouseLane), FloatType, FloatType], WarehouseBookings,
    ($, request, held, orders, lanes, opens, closes) => {
        const day = $.const(request.day);
        const bookings = $.let(held.copy());
        const taken = $.const(held.toSet((_$2, booking) => booking.order.unwrap("some", () => "")));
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
                $3(bookings.insert(East.str`elara-${request.run}-${code}`, {
                    lane, start, end, order: some(code), pallets: order.pallets, shelves: new Map(), lands: new Map(), note: none,
                }));
            });
        });
        return bookings;
    });
/** A booking on other shelves, the rest of it as it stands. */
const withShelves = East.function([WarehouseBooking, DictType(StringType, FloatType)], WarehouseBooking, (_$, booking, shelves) => ({
    lane: booking.lane, start: booking.start, end: booking.end, order: booking.order, pallets: booking.pallets, shelves, lands: booking.lands, note: booking.note,
}));
/**
 * The other: which shelf. What of each of the day's bookings is on no shelf goes on the one the fit's own rule ranks best
 * at that time, wherever and whenever the booking stands. One no shelf fits stays as it is.
 */
const chooseShelves = East.function([Kind, Allocation.Types.OptimiseRequest, WarehouseBookings, Allocation.Types.StockFitContext], Booked, ($, kind, request, held, context) => {
    const day = $.const(request.day);
    const bookings = $.let(held.copy());
    const moves = $.let(context.moves.copy());
    const movesOf = $.const(warehouseMoves);
    const answer = $.const(Allocation.stock.answer());
    const rule = $.const(Allocation.stock.rule);
    const shelves = $.const(context.stocks.toArray((_$2, _stock, shelf) => shelf));
    $.for(held, ($2, booking, id) => {
        const left = $2.const(booking.pallets.subtract(booking.shelves.sum()));
        const today = $2.const(East.greaterEqual(booking.start, day).and(() => East.less(booking.start, day.addDays(1n))));
        $2.if(today.and(() => East.greater(left, 0.0)), ($3) => {
            const label = $3.const(booking.order.unwrap("some", () => id));
            const candidates = $3.const(shelves.map((_$4, shelf) => East.value(
                { booking: none, request: booking.order, label, resource: shelf, quantity: left, at: booking.start, from: none }, Allocation.Types.StockCandidate())));
            const judged = $3.const(answer({ ask: id, day, kind: kind.slot, flow: kind.flow, scope: request.slice, candidates }, { stocks: context.stocks, most: context.most, moves, unit: context.unit }, rule, ""));
            const best = $3.let(none, OptionType(StringType));
            const score = $3.let(-1.0);
            $3.for(judged.fits, ($4, fit, index) => {
                $4.match(fit, { fits: ($5, found) => {
                    $5.if(East.greater(found.score, score), ($6) => { $6.assign(best, some(shelves.get(index))); $6.assign(score, found.score); });
                } });
            });
            $3.match(best, { some: ($4, shelf) => {
                const on = $4.const(withShelves);
                const shelfOf = $4.let(booking.shelves.copy());
                $4(shelfOf.insertOrUpdate(shelf, left, (_$5, was, more) => was.add(more)));
                $4(bookings.update(id, on(booking, shelfOf)));
                $4(moves.append(movesOf(kind, id, on(booking, new Map([[shelf, left]])))));
            } });
        });
    });
    return { bookings, moves };
});

/** Books each delivery that waits into a bay: where and when, and no shelf. */
export const bookBays = e3.function("warehouse_book_bays", {
    inputs: [openDeliveries, openRuns, openOrders, warehouseBays], drafts: [openDeliveries, openRuns],
    args: [Allocation.Types.OptimiseRequest], output: WarehouseOptimised, runner: { runtime: "east-c" },
}, ($, deliveries, runs, orders, bays, request) => {
    const book = $.const(bookLanes);
    return { events: { deliveries: East.diff(deliveries, book(request, deliveries, orders, bays, 6.0, 15.0)), runs: East.diff(runs, runs) } };
});
/**
 * Chooses a shelf for each booking of a kind on none, where and when it stands: the deliveries' or the runs', as it is told
 * which was picked. One function, two of the board's decisions.
 */
export const chooseOpenShelves = e3.function("warehouse_choose_shelves", {
    inputs: [openDeliveries, openRuns, warehouseShelves], drafts: [openDeliveries, openRuns],
    args: [Allocation.Types.OptimiseDecisionRequest], output: WarehouseOptimised, runner: { runtime: "east-c" },
}, ($, deliveries, runs, shelfRows, request) => {
    const stock = $.const(stockOf);
    const place = $.const(chooseShelves);
    const context = $.const(stock(deliveries, runs, shelfRows));
    const asked = $.const({ day: request.day, run: request.run, slice: request.slice }, Allocation.Types.OptimiseRequest);
    const landing = $.const(East.equal(request.decision, "shelves"));
    return { events: {
        deliveries: East.diff(deliveries, landing.ifElse(() => place(LANDS, asked, deliveries, context).bookings, () => deliveries)),
        runs: East.diff(runs, landing.ifElse(() => runs, () => place(DRAWN, asked, runs, context).bookings)),
    } };
});
/** Books each run that waits into a line: where and when, and no shelf. */
export const bookLines = e3.function("warehouse_book_lines", {
    inputs: [openDeliveries, openRuns, openPulls, warehouseLines], drafts: [openDeliveries, openRuns],
    args: [Allocation.Types.OptimiseRequest], output: WarehouseOptimised, runner: { runtime: "east-c" },
}, ($, deliveries, runs, pulls, lines, request) => {
    const book = $.const(bookLanes);
    return { events: { deliveries: East.diff(deliveries, deliveries), runs: East.diff(runs, book(request, runs, pulls, lines, 6.0, 22.0)) } };
});
/**
 * The whole day at once: what stands on no shelf is placed, and what waits is booked where and when a shelf has room for
 * it — each a time and a shelf chosen together — the deliveries first, so the runs can draw what they land.
 */
export const planDay = e3.function("warehouse_plan_day", {
    inputs: [openDeliveries, openRuns, openOrders, openPulls, warehouseBays, warehouseLines, warehouseShelves], drafts: [openDeliveries, openRuns],
    args: [Allocation.Types.OptimiseRequest], output: WarehouseOptimised, runner: { runtime: "east-c" },
}, ($, deliveries, runs, orders, pulls, bays, lines, shelfRows, request) => {
    const stock = $.const(stockOf);
    const place = $.const(chooseShelves);
    const book = $.const(warehouseBook);
    const context = $.const(stock(deliveries, runs, shelfRows));
    const landing = $.const(place(LANDS, request, deliveries, context));
    const landed = $.const(book(LANDS, request, landing.bookings, orders, bays, 6.0, 15.0, { stocks: context.stocks, most: context.most, moves: landing.moves, unit: context.unit }));
    const drawing = $.const(place(DRAWN, request, runs, { stocks: context.stocks, most: context.most, moves: landed.moves, unit: context.unit }));
    const drawn = $.const(book(DRAWN, request, drawing.bookings, pulls, lines, 6.0, 22.0, { stocks: context.stocks, most: context.most, moves: drawing.moves, unit: context.unit }));
    return { events: { deliveries: East.diff(deliveries, landed.bookings), runs: East.diff(runs, drawn.bookings) } };
});
