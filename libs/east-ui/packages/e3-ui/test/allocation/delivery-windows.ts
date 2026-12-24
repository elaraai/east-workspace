/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/**
 * The delivery windows of the Allocation's board of one panel: each window
 * takes a warehouse for one or more days, with how much of its delivery comes
 * on each; the same warehouses by the half day; the deliveries they book, each
 * with the days it may come on; and the weeks the plan is published by.
 * Records and data alone, no board.
 *
 * The week of 10 May 2027 is the design's, written out; the week after it has
 * a few windows more, one running on into the next. Every name and figure is
 * made up.
 */
import {
    ArrayType, DateTimeType, DictType, East, FloatType, NullType, OptionType, SortedMap, StringType, StructType, VariantType, compareFor, some, variant, type ValueTypeOf,
} from "@elaraai/east";
import e3 from "@elaraai/e3";

/** One window: its warehouse, when it opens and closes, the delivery it books, and how much of it comes in each bin of it, by when the bin starts. */
export const DeliveryWindow = StructType({
    warehouse: StringType, start: DateTimeType, end: DateTimeType,
    delivery: OptionType(StringType), tonnes: FloatType, comes: DictType(DateTimeType, FloatType),
});
/** The windows, by their keys. */
export const DeliveryWindows = DictType(StringType, DeliveryWindow);
/** What a window books: a delivery, how many days it takes, when it is due and the days it may come on. */
export const WindowDelivery = StructType({ code: StringType, goods: StringType, tonnes: FloatType, days: FloatType, due: DateTimeType, from: DateTimeType, to: DateTimeType });
/** A warehouse, and the most it takes in a day. */
export const WindowWarehouse = StructType({ name: StringType, max: FloatType });
/** A week of the plan: a draft, or published and when. */
export const WindowWeek = StructType({ state: VariantType({ draft: NullType, published: StructType({ at: DateTimeType }) }) });

type Window = ValueTypeOf<typeof DeliveryWindow>;
type Delivery = ValueTypeOf<typeof WindowDelivery>;

const byString = compareFor(StringType), byDate = compareFor(DateTimeType);
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** The day the design's boards draw: Tue 11 May 2027. */
export const windowDay = new Date("2027-05-11T00:00:00Z");
/** A day of May 2027. */
const may = (day: number) => new Date(Date.UTC(2027, 4, day));

const WAREHOUSES: readonly (readonly [string, number])[] = [
    ["North DC", 120], ["South DC", 90], ["West DC", 100], ["Port DC", 160], ["Central DC", 80], ["East DC", 100], ["Airport DC", 60], ["Rail DC", 140], ["Harbour DC", 120], ["Valley DC", 70],
];
const GOODS = ["Ambient", "Chilled", "Frozen", "Bulk"];

/** The windows by the day: each its delivery, its goods, its warehouse, the day of May it opens, its tonnes and how much comes each day. */
const BY_DAY: readonly (readonly [string, string, string, number, number, readonly number[]])[] = [
    ["D-4459", "Ambient", "North DC", 10, 40, [20, 20]], ["D-4471", "Chilled", "North DC", 11, 120, [40, 40, 40]], ["D-4480", "Frozen", "North DC", 14, 90, [90]],
    ["D-4462", "Bulk", "South DC", 12, 120, [60, 60]], ["D-4487", "Ambient", "South DC", 15, 45, [45]], ["D-4477", "Chilled", "West DC", 11, 240, [60, 60, 60, 60]],
    ["D-4466", "Frozen", "Port DC", 10, 300, [140, 80, 60]], ["D-4483", "Bulk", "Port DC", 13, 80, [40, 40]], ["D-4493", "Ambient", "Central DC", 13, 70, [40, 30]],
    ["D-4501", "Bulk", "East DC", 10, 150, [50, 50, 50]], ["D-4503", "Chilled", "East DC", 14, 60, [30, 30]], ["D-4506", "Frozen", "Airport DC", 11, 90, [50, 40]],
    ["D-4511", "Ambient", "Rail DC", 10, 50, [50]], ["D-4509", "Bulk", "Rail DC", 12, 200, [50, 50, 50, 50]], ["D-4514", "Chilled", "Harbour DC", 13, 180, [60, 60, 60]],
    ["D-4517", "Ambient", "Valley DC", 15, 60, [30, 30]],
    // The week after: the last runs on into the week after that.
    ["D-4540", "Bulk", "North DC", 17, 110, [60, 50]], ["D-4543", "Frozen", "Port DC", 18, 150, [80, 70]], ["D-4547", "Chilled", "Rail DC", 22, 240, [60, 60, 60, 60]],
];
/** The design's windows by the half day: each its delivery, its warehouse, the hour after Mon 10 it opens, its tonnes and how much comes each half day. */
const BY_HALF_DAY: readonly (readonly [string, string, number, number, readonly number[]])[] = [
    ["D-4459", "North DC", 0, 40, [20, 10, 10]], ["D-4471", "North DC", 24, 120, [20, 20, 20, 20, 20, 20]], ["D-4480", "North DC", 96, 90, [30, 30, 30]],
    ["D-4462", "South DC", 48, 120, [30, 30, 30, 30]], ["D-4487", "South DC", 120, 45, [25, 20]], ["D-4477", "West DC", 24, 240, [30, 30, 30, 30, 30, 30, 30, 30]],
    ["D-4466", "Port DC", 12, 150, [70, 50, 30]], ["D-4483", "Port DC", 72, 80, [20, 20, 20, 20]], ["D-4493", "Central DC", 72, 70, [30, 20, 20]],
    ["D-4501", "East DC", 0, 150, [50, 20, 20, 20, 20, 20]], ["D-4503", "East DC", 96, 60, [30, 10, 10, 10]], ["D-4506", "Airport DC", 24, 90, [30, 20, 20, 20]],
    ["D-4511", "Rail DC", 0, 50, [30, 20]], ["D-4509", "Rail DC", 48, 200, [60, 20, 20, 20, 20, 20, 20, 20]], ["D-4514", "Harbour DC", 72, 180, [30, 30, 30, 30, 30, 30]],
    ["D-4517", "Valley DC", 120, 60, [30, 10, 10, 10]],
];
/** The deliveries no window books yet: each its goods, its tonnes, its days, the day of May it is due, and the days it may come on. */
const WAITING: readonly (readonly [string, string, number, number, number, number, number])[] = [
    ["D-4521", "Chilled", 60, 2, 9, 10, 13], ["D-4524", "Ambient", 90, 3, 11, 10, 13], ["D-4526", "Frozen", 40, 1, 12, 11, 14],
    ["D-4529", "Bulk", 120, 4, 12, 11, 13], ["D-4531", "Chilled", 30, 1, 11, 10, 12], ["D-4534", "Ambient", 75, 2, 13, 12, 15],
];

/** A window from when it opens, over so many bins of a length, with how much comes in each. */
const windowOf = (delivery: string, warehouse: string, start: Date, bin: number, tonnes: number, comes: readonly number[]): Window => ({
    warehouse, start, end: new Date(start.getTime() + comes.length * bin), delivery: some(delivery), tonnes,
    comes: new SortedMap(comes.map((amount, i) => [new Date(start.getTime() + i * bin), amount] as const), byDate),
});

/** The windows by the day, by key: D-4466 is 3107. */
export const deliveryWindowRows: SortedMap<string, Window> = new SortedMap(BY_DAY.map(([code, , warehouse, day, tonnes, comes], i) =>
    [String(3101 + i), windowOf(code, warehouse, may(day), DAY, tonnes, comes)] as const), byString);
/** The windows by the half day, by key: D-4466 is 3107. */
export const halfDayWindowRows: SortedMap<string, Window> = new SortedMap(BY_HALF_DAY.map(([code, warehouse, hour, tonnes, comes], i) =>
    [String(3101 + i), windowOf(code, warehouse, new Date(may(10).getTime() + hour * HOUR), 12 * HOUR, tonnes, comes)] as const), byString);
/** Every delivery, booked and waiting, by its code. */
export const windowDeliveryRows: SortedMap<string, Delivery> = new SortedMap<string, Delivery>([
    ...BY_DAY.map(([code, goods, , day, tonnes, comes]): [string, Delivery] => [code, { code, goods, tonnes, days: comes.length, due: may(day), from: may(day), to: may(day + comes.length) }]),
    ...WAITING.map(([code, goods, tonnes, days, due, from, to]): [string, Delivery] => [code, { code, goods, tonnes, days, due: may(due), from: may(from), to: may(to + 1) }]),
], byString);
/** The deliveries of the board by the half day: a booked one as many tonnes as its window has there. */
export const halfDayDeliveryRows: SortedMap<string, Delivery> = new SortedMap<string, Delivery>([
    ...[...windowDeliveryRows].filter(([code]) => WAITING.some(([waiting]) => waiting === code)),
    ...BY_HALF_DAY.map(([code, , , tonnes, comes], i): [string, Delivery] => [code, { ...windowDeliveryRows.get(code)!, goods: GOODS[i % GOODS.length]!, tonnes, days: comes.length / 2 }]),
], byString);
/** The warehouses in the board's order, each with the most it takes in a day. */
export const windowWarehouseRows: SortedMap<string, ValueTypeOf<typeof WindowWarehouse>> = new SortedMap(WAREHOUSES.map(([name, max], i) =>
    [`W${String(i).padStart(2, "0")}`, { name, max }] as const), byString);
/** The weeks of the plan, by their Mondays: the one the boards draw a draft. */
export const windowWeekRows: SortedMap<Date, ValueTypeOf<typeof WindowWeek>> = new SortedMap<Date, ValueTypeOf<typeof WindowWeek>>([
    [may(3), { state: variant("published", { at: new Date("2027-05-03T07:00:00Z") }) }], [may(10), { state: variant("draft", null) }],
], byDate);

/** A warehouse's key, by its name. */
const keyOf = new Map([...windowWarehouseRows].map(([key, { name }]) => [name, key] as const));
/** The windows with their warehouse by its key, as the records hold them. */
const stored = (rows: SortedMap<string, Window>): SortedMap<string, Window> =>
    new SortedMap([...rows].map(([key, row]) => [key, { ...row, warehouse: keyOf.get(row.warehouse)! }] as const), byString);

/** The windows by the day, which the board writes. */
export const deliveryWindows = e3.record("delivery_windows", DeliveryWindows, {
    initial: stored(deliveryWindowRows),
    indexes: (index) => ({
        delivery_windows_by_time: index.interval({ from: "start", to: "end" }),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});
/** The windows by the half day, which the board writes. */
export const halfDayWindows = e3.record("half_day_windows", DeliveryWindows, {
    initial: stored(halfDayWindowRows),
    indexes: (index) => ({
        half_day_windows_by_time: index.interval({ from: "start", to: "end" }),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});
/** What the windows book: every delivery, and those waiting for a window. */
export const windowDeliveries = e3.record("window_deliveries", DictType(StringType, WindowDelivery), { initial: windowDeliveryRows });
/** What the windows by the half day book. */
export const halfDayDeliveries = e3.record("half_day_deliveries", DictType(StringType, WindowDelivery), { initial: halfDayDeliveryRows });
/** The warehouses. */
export const windowWarehouses = e3.record("window_warehouses", DictType(StringType, WindowWarehouse), { initial: windowWarehouseRows });
/** The weeks, which the board publishes. */
export const windowWeeks = e3.record("window_weeks", DictType(DateTimeType, WindowWeek), {
    initial: windowWeekRows,
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

/**
 * How the yard shares a delivery over a window's half days: a morning takes twice what an afternoon does, in whole tens,
 * and what is left over comes with the first.
 */
export const morningsFirst = East.function([FloatType, ArrayType(DateTimeType)], DictType(DateTimeType, FloatType), ($, tonnes, bins) => {
    const weights = $.const(bins.map((_$2, at) => East.less(at.getHour(), 12n).ifElse(() => 2.0, () => 1.0)));
    const parts = $.const(weights.sum());
    const shares = $.const(bins.toDict((_$2, at) => at, (_$2, _at, i) => East.Float.roundFloor(tonnes.multiply(weights.get(i)).divide(parts).divide(10.0)).toFloat().multiply(10.0)));
    const first = $.const(bins.get(0n));
    const left = $.const(tonnes.subtract(shares.sum()));
    return shares.map((_$2, share, at) => East.equal(at, first).ifElse(() => share.add(left), () => share));
});
