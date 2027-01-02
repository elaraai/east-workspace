/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The warehouse example's board, whose app lists ways to colour it (test use,
 * east-workspace#2172), one of each kind:
 *
 * - **goods**, a delivery's, looked up by its order, and an order's own, under
 *   one name;
 * - **bay**, a delivery's alone, by the values the record holds;
 * - **note**, a delivery's, which most have none of;
 * - **pallets**, a delivery's, a run's, an order's and a pull's, a number in
 *   five steps from 0 to 30;
 * - **size**, a delivery's and an order's, by conditions;
 * - **time**, a delivery's, before an hour the page holds or after it: a page
 *   that moves the hour answers it anew for every booking, no row changed.
 *
 * {@link colorWarehouse} draws the same board with them or with none, which is
 * what the shared check compares (`../shared/color/color-by.test-utils.ts`).
 * {@link colorWindows} is a board whose bookings have an amount a day, in rows
 * across: coloured by their warehouse, which they hold by its key, and by their tonnes.
 * Read a page at a time it names neither those values nor those ends, which its
 * record's indexes say.
 *
 * @packageDocumentation
 */

import { ArrayType, DictType, East, FloatType, IntegerType, StringType, none, some, variant } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Reactive, Slice, State, UIComponentType } from "@elaraai/east-ui/internal";
import { Allocation, Color, Data, Func, Record, Schedule } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation";
import { warehouseOptimise } from "@elaraai/e3-ui/examples/allocation/optimise";
import type { Example } from "./harness.test-utils.js";

/** What a test asks of the board. */
export interface ColorWarehouseOptions {
    /** Whether its app lists the colourings; it does unless given. */
    readonly listed?: boolean | undefined;
    readonly layout?: "timeline" | "table" | undefined;
    /** The panels it opens with: the bays' and the shelves' unless given. */
    readonly open?: readonly ("bays" | "shelves" | "lines")[] | undefined;
    /** The colouring it opens with; none unless given. */
    readonly initialColor?: string | undefined;
    /** A delivery no person may change, by its key. */
    readonly locked?: string | undefined;
    /** Whether it has the warehouse's optimiser, which books what is due and waiting: a harness deploys `allocation/optimise` for it. */
    readonly optimised?: boolean | undefined;
}

const Booking = ex.warehouseDeliveries.type.value, Order = ex.warehouseOrders.type.value;
const PALLETS = { label: "Pallets", min: 0, max: 30 };
/** Where the page holds the hour its **time** colouring is cut at: 8 until a test writes another. */
export const COLOR_HOUR_KEY = "allocation-color-hour";
/** The day the board draws, Tue 11 May 2027. */
export const COLOR_DAY = new Date("2027-05-11T00:00:00Z");

/** The summaries' stages, each in a colour of the app's. */
const AISLES = [{ key: "A", label: "Aisle A", color: "brand.solid" }, { key: "B", label: "Aisle B", color: "accent.orange" }, { key: "C", label: "Aisle C", color: "accent.purple" }];
/** What each shelf has, or takes, a column. */
const Figures = DictType(StringType, ArrayType(FloatType));
/** A bar a column: its parts the aisles', by the shelves' names. */
const aisleBars = East.function([Figures, IntegerType], ArrayType(Allocation.Types.SummaryBar), ($, figures, columns) => {
    const aisles = $.const(["A", "B", "C"]);
    return East.Array.generate(columns, Allocation.Types.SummaryBar, (_$2, i) => ({
        values: aisles.toDict((_$3, aisle) => aisle, (_$3, aisle) => figures.filter((_$4, _each, shelf) => shelf.startsWith(East.str`S-${aisle}`)).sum((_$4, each) => each.get(i))),
        max: none, label: none, tone: none,
    }));
});
/** What each bay lands in the day, by aisle. */
const bayLoad = East.function([Allocation.Types.SummaryContext({ deliveries: Booking })], Allocation.Types.Summary, ($, { columns, figures }) => {
    const bars = $.const(aisleBars);
    return { columns: bars(figures, columns.size()), note: none };
});
/** What the shelves have between them, bin by bin, by aisle. */
const shelfStock = East.function([Allocation.Types.SummaryContext({ deliveries: Booking, runs: Booking })], Allocation.Types.Summary, ($, { columns, figures }) => {
    const bars = $.const(aisleBars);
    return { columns: bars(figures, columns.size()), note: none };
});

/** What the bookings and the requests are coloured by. */
const ORDER_COLORS = {
    goods: Color.category(Order, "goods", { label: "Goods", values: ["Ambient", "Chilled", "Frozen", "Bulk"] }),
    pallets: Color.range(Order, "pallets", PALLETS),
    size: Color.when(Order, [
        { label: "Over 20", color: "danger", if: (order) => order.pallets.greater(20.0) },
        { label: "Over 12", color: "warning", if: (order) => order.pallets.greater(12.0) },
    ], { label: "Size" }),
};
const DELIVERY_COLORS = {
    bay: Color.category(Booking, "lane", { label: "Bay" }),
    note: Color.category(Booking, "note", { label: "Note" }),
    pallets: Color.range(Booking, "pallets", PALLETS),
    size: Color.when(Booking, [
        { label: "Over 20", color: "danger", if: (booking) => booking.pallets.greater(20.0) },
        { label: "Over 12", color: "warning", if: (booking) => booking.pallets.greater(12.0) },
    ], { label: "Size" }),
};
const PULL_COLORS = { pallets: ORDER_COLORS.pallets }, RUN_COLORS = { pallets: DELIVERY_COLORS.pallets };

/**
 * The warehouse's day, Tue 11 May 2027: its bays, its shelves and its lines.
 *
 * @param options - Whether it lists its colourings, how it opens, which delivery is locked, and whether it has its optimiser
 * @returns It, as an example the harness mounts
 */
export const colorWarehouse = ({ listed = true, layout = "timeline", open = ["bays", "shelves"], initialColor, locked, optimised = false }: ColorWarehouseOptions = {}): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const ins = $.let(Record.bind(ex.warehouseDeliveries)), outs = $.let(Record.bind(ex.warehouseRuns)), days = $.let(Record.bind(ex.warehouseDays));
        const orders = $.let(Data.bind(ex.warehouseOrders)), pulls = $.let(Data.bind(ex.warehousePulls)), shelves = $.let(Data.bind(ex.warehouseShelves));
        const bays = $.let(Data.bind(ex.warehouseBays)), lines = $.let(Data.bind(ex.warehouseLines));
        // What the records book, whichever day: the board reads the days it shows, and offers none of these again.
        const ordered = $.let(Data.bind(ex.warehouseDeliveries).read().toSet((_$, booking) => booking.order.unwrap("some", () => "")));
        const pulled = $.let(Data.bind(ex.warehouseRuns).read().toSet((_$, booking) => booking.order.unwrap("some", () => "")));
        const fit = $.let(Func.bind(ex.warehouseShelfFit)), hour = $.let(State.bind([IntegerType], COLOR_HOUR_KEY, 8n));
        return Allocation({
            id: "color", title: "Warehouse day", inspector: true, fit: { deliveries: fit, runs: fit },
            panels: [
                { of: "bays", every: variant("minutes", 30), hours: { from: 6, to: 15 }, summary: { title: "Load", of: bayLoad, stages: AISLES, legend: "By aisle" } },
                { of: "shelves", every: { day: variant("hours", 4) }, summary: { title: "Stock by aisle", of: shelfStock, stages: AISLES, legend: "By aisle" } },
                { of: "lines", every: variant("hours", 1), hours: { from: 6, to: 22 } },
            ],
            view: { layout, date: COLOR_DAY, period: "day", open: [...open] },
            events: {
                deliveries: Schedule.events(ins, {
                    name: "Delivery", icon: "box", start: "start", end: "end", resource: { field: "lane", of: "bays" }, request: { field: "order", of: "orders" },
                    quantity: { field: "pallets", unit: "pal" }, allocations: { field: "shelves", of: "shelves", lands: "lands" },
                    ...(locked === undefined ? {} : { locked: (_booking, key) => key.equal(locked) }),
                    ...(listed ? { color: {
                        goods: Color.category(Booking, (booking) => orders.read().get(booking.order.unwrap("some")).goods, { label: "Goods", values: ["Ambient", "Chilled", "Frozen", "Bulk"] }),
                        ...DELIVERY_COLORS,
                        time: Color.category(Booking, (booking) => booking.start.getHour().less(hour.read()).ifElse(() => "Early", () => "Late"), { label: "Time", values: ["Early", "Late"] }),
                    } } : {}),
                }),
                runs: Schedule.events(outs, {
                    name: "Run", icon: "play", start: "start", end: "end", resource: { field: "lane", of: "lines" }, request: { field: "order", of: "pulls" },
                    quantity: { field: "pallets", unit: "pal" }, allocations: { field: "shelves", of: "shelves", flow: "out" },
                    ...(listed ? { color: RUN_COLORS } : {}),
                }),
            },
            resources: {
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "truck-ramp-box", label: (bay) => bay.name }),
                shelves: Schedule.resources(shelves.read(), {
                    name: "Shelves", icon: "boxes-stacked", label: (shelf) => shelf.name, min: (_shelf) => 0.0, max: (shelf) => shelf.max, stock: (shelf) => ({ at: shelf.countedAt, quantity: shelf.counted }),
                }),
                lines: Schedule.resources(lines.read(), { name: "Lines", icon: "industry", label: (line) => line.name }),
            },
            requests: {
                orders: Allocation.requests(orders.read(), {
                    label: (order) => order.code, quantity: (order) => order.pallets, duration: (order) => variant("hours", order.hours), due: (order) => some(order.due),
                    booked: (_order, code) => ordered.has(code), values: (_order) => ({ note: none }), ...(listed ? { color: ORDER_COLORS } : {}),
                }),
                pulls: Allocation.requests(pulls.read(), {
                    label: (order) => order.code, quantity: (order) => order.pallets, duration: (order) => variant("hours", order.hours), due: (order) => some(order.due),
                    booked: (_order, code) => pulled.has(code), ...(listed ? { color: PULL_COLORS } : {}),
                }),
            },
            periods: Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "published" } }),
            library: [Allocation.library.requests("orders"), Allocation.library.requests("pulls"), Allocation.library.resources()],
            labels: { resource: { one: "Shelf", other: "Shelves" }, kinds: {
                deliveries: { lane: "Bay", request: { one: "Delivery", other: "Deliveries" } }, runs: { lane: "Line", request: "Run", booking: "Run" },
            } },
            ...(optimised ? { optimise: Func.bind(warehouseOptimise) } : {}),
            ...(listed && initialColor !== undefined ? { initialColor } : {}),
        });
    }))),
});

const Window = ex.deliveryWindows.type.value;

/** A window's ways to be coloured. */
const WINDOW_COLORS = {
    warehouse: Color.category(Window, "warehouse", { label: "Warehouse", values: [{ value: "W00", label: "North DC" }, { value: "W01", label: "South DC" }, { value: "W03", label: "Port DC" }] }),
    tonnes: Color.range(Window, "tonnes", { label: "Tonnes", min: 0, max: 250 }),
};

/** The windows, indexed by their warehouses and their tonnes too: what a colouring that names neither its values nor its ends reads them off. */
export const colorIndexedWindows = e3.record("allocation_color_windows", DictType(StringType, Window), {
    initial: ex.deliveryWindows.default!,
    indexes: (index) => ({
        allocation_color_windows_by_time: index.interval({ from: "start", to: "end" }),
        allocation_color_windows_by_warehouse: index.on(["warehouse"]),
        allocation_color_windows_by_tonnes: index.on(["tonnes"]),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
/** A window's ways to be coloured, what each is by said by the record's indexes. */
const INDEXED_WINDOW_COLORS = { warehouse: Color.category(Window, "warehouse", { label: "Warehouse" }), tonnes: Color.range(Window, "tonnes", { label: "Tonnes" }) };

/**
 * The indexed windows of that week, read a page at a time.
 *
 * @returns It, as an example the harness mounts
 */
export const colorPagedWindows: Example = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const windows = $.let(Record.bind(colorIndexedWindows)), entries = $.let(Data.bindPaged(colorIndexedWindows));
        const deliveries = $.let(Data.bind(ex.windowDeliveries)), warehouses = $.let(Data.bind(ex.windowWarehouses));
        const slice = $.let(Slice.bindRecords("allocation-color-windows", { windows: {
            source: Data.bindPaged(colorIndexedWindows, { indexes: ["allocation_color_windows_by_time", "allocation_color_windows_by_warehouse", "allocation_color_windows_by_tonnes"] }), range: "start",
        } }));
        return Allocation({
            id: "colorPagedWindows", title: "Delivery windows", slice: { slice }, panels: [{ of: "warehouses", every: variant("days", 1) }], view: { layout: "timeline", date: COLOR_DAY, period: "week" },
            events: { windows: Schedule.events(windows, {
                name: "Window", icon: "box", entries, start: "start", end: "end", resource: { field: "warehouse", of: "warehouses" }, request: "delivery",
                quantity: { field: "tonnes", unit: "t" }, amounts: { field: "comes" }, color: INDEXED_WINDOW_COLORS,
            }) },
            resources: { warehouses: Schedule.resources(warehouses.read(), { name: "Warehouses", icon: "warehouse", label: (one) => one.name, min: (_one) => 0.0, max: (one) => one.max }) },
            requests: Allocation.requests(deliveries.read(), { label: (one) => one.code, quantity: (one) => one.tonnes, duration: (one) => variant("days", one.days) }),
            library: [Allocation.library.requests(), Allocation.library.resources()], initialColor: "tonnes",
        });
    }))),
};

/**
 * The delivery windows in the week of Tue 11 May 2027, in rows across, with how much comes each day.
 *
 * @param options - Whether it lists its colourings, and the one it opens with
 * @returns It, as an example the harness mounts
 */
export const colorWindows = ({ listed = true, initialColor }: Pick<ColorWarehouseOptions, "listed" | "initialColor"> = {}): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const windows = $.let(Record.bind(ex.deliveryWindows)), deliveries = $.let(Data.bind(ex.windowDeliveries)), warehouses = $.let(Data.bind(ex.windowWarehouses));
        return Allocation({
            id: "colorWindows", title: "Delivery windows", inspector: true, panels: [{ of: "warehouses", every: variant("days", 1) }], view: { layout: "timeline", date: COLOR_DAY, period: "week" },
            events: { windows: Schedule.events(windows, {
                name: "Window", icon: "box", start: "start", end: "end", resource: { field: "warehouse", of: "warehouses" }, request: "delivery",
                quantity: { field: "tonnes", unit: "t" }, amounts: { field: "comes" }, ...(listed ? { color: WINDOW_COLORS } : {}),
            }) },
            resources: { warehouses: Schedule.resources(warehouses.read(), { name: "Warehouses", icon: "warehouse", label: (one) => one.name, min: (_one) => 0.0, max: (one) => one.max }) },
            requests: Allocation.requests(deliveries.read(), { label: (one) => one.code, quantity: (one) => one.tonnes, duration: (one) => variant("days", one.days) }),
            library: [Allocation.library.requests(), Allocation.library.resources()], ...(listed && initialColor !== undefined ? { initialColor } : {}),
        });
    }))),
});
