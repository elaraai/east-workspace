/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A group's own row showing its members' total utilisation: a print works'
 * paper stores, each store's bays holding so many pallets, with so many in
 * them each day. Folded, a store's row is how full its bays are together, a
 * column at a time — the pallets in them over the pallets they hold — which
 * the group's own `summary` works out from its members: a big bay weighs more
 * than a small one, as the mean of their fills (`summaryAggregate: "mean"`)
 * would not have it. Open, each bay shows its own fill.
 *
 * The stores are read whole: a function of a row may map its collections —
 * a store's bays — only over rows read whole, since a page of rows carries
 * each without them. Over stores read a page at a time, each store keeps its
 * own totals beside its bays — the pallets they hold together, and the pallets
 * in them together each day — and its row reads them a cell at a time, as its
 * bays read theirs (`planPagedUtilisation`).
 *
 * A resource's own row takes a summary as a group's does (#1827): a press's
 * row its utilisation a day, its steps beneath it the rows its jobs land on
 * (`planPressUtilisation`).
 *
 * @packageDocumentation
 */

import { DateTimeType, DictType, East, FloatType, IntegerType, SortedMap, StringType, StructType, compareFor, example, none, some, variant } from "@elaraai/east";
import { Box, EventStateType, Format, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

// ============================================================================
// The paper stores — each store its bays, each bay the pallets it holds and the pallets in it each day
// ============================================================================

/** A bay of a paper store: its name, the pallets it holds, and the pallets in it at the start of each day. */
export const StoreBay = StructType({ name: StringType, capacity: IntegerType, stock: DictType(DateTimeType, IntegerType) });
/** A paper store: its name, and its bays by key. */
export const PaperStore = StructType({ name: StringType, bays: DictType(StringType, StoreBay) });
/** The paper stores, by key. */
export const PaperStores = DictType(StringType, PaperStore);

/**
 * How a bay is stocked, which the stores' seed works each day out from: its
 * name, the pallets it holds, the pallets in it as it is first restocked, the
 * pallets more each week after (fewer, below nought), the pallets a day takes
 * out, and the weekday it is restocked, Monday nought.
 */
export const BayStocking = StructType({
    name: StringType, capacity: IntegerType, restocked: IntegerType, weekly: IntegerType, daily: IntegerType, weekday: IntegerType,
});
/** A store's name, and how each of its bays is stocked, by key. */
export const StoreStocking = StructType({ name: StringType, bays: DictType(StringType, BayStocking) });

/**
 * The three stores: the reels the web presses run, a big bay running low beside
 * two small ones nearly full; the sheets the sheet-fed presses run, four bays of
 * two sizes; and the board, a big bay nearly full beside a small one running low.
 */
const STORE_STOCKING = new Map([
    ["S-1", { name: "Reel store", bays: new Map([
        ["R1", { name: "R1", capacity: 240n, restocked: 120n, weekly: 3n, daily: 10n, weekday: 0n }],
        ["R2", { name: "R2", capacity: 60n, restocked: 58n, weekly: 0n, daily: 2n, weekday: 2n }],
        ["R3", { name: "R3", capacity: 60n, restocked: 57n, weekly: -1n, daily: 3n, weekday: 4n }],
    ]) }],
    ["S-2", { name: "Sheet store", bays: new Map([
        ["S1", { name: "S1", capacity: 120n, restocked: 110n, weekly: -2n, daily: 6n, weekday: 1n }],
        ["S2", { name: "S2", capacity: 120n, restocked: 96n, weekly: 2n, daily: 5n, weekday: 3n }],
        ["S3", { name: "S3", capacity: 40n, restocked: 38n, weekly: 0n, daily: 1n, weekday: 0n }],
        ["S4", { name: "S4", capacity: 40n, restocked: 20n, weekly: 1n, daily: 2n, weekday: 2n }],
    ]) }],
    ["S-3", { name: "Board store", bays: new Map([
        ["B1", { name: "B1", capacity: 200n, restocked: 190n, weekly: -3n, daily: 8n, weekday: 0n }],
        ["B2", { name: "B2", capacity: 50n, restocked: 18n, weekly: 1n, daily: 2n, weekday: 3n }],
    ]) }],
]);

/** Monday 5 October 2026: the stores' first day. */
const STOCK_START = new Date("2026-10-05T00:00:00Z");
/** How many days the stock runs over: thirteen weeks, to Sunday 3 January 2027. */
const STOCK_DAYS = 91n;

/**
 * The paper stores over a number of days from Monday 5 October 2026: each bay
 * restocked once a week on its weekday and drawn down a day at a time between,
 * a little fuller or emptier each week. A function of the days alone.
 */
export const generatePaperStores = East.function([IntegerType], PaperStores, ($, days) => {
    const start = $.const(STOCK_START);
    const stores = $.const(STORE_STOCKING, DictType(StringType, StoreStocking));
    return stores.map((_$2, store) => ({
        name: store.name,
        bays: store.bays.map((_$3, bay) => ({
            name: bay.name,
            capacity: bay.capacity,
            stock: East.Array.range(0n, days).toDict(
                (_$4, d) => start.addDays(d),
                // As it was restocked, more or fewer each week, less what each day since its restocking took out.
                (_$4, d) => bay.restocked.add(bay.weekly.multiply(d.divide(7n))).subtract(bay.daily.multiply(d.add(7n).subtract(bay.weekday).remainder(7n))),
            ),
        })),
    }));
});

/** The stores, three of them with nine bays, read whole. */
export const planPaperStores = e3.record("plan_paper_stores", PaperStores, {
    initial: () => East.compile(generatePaperStores, [])(STOCK_DAYS),
});

// ============================================================================
// planGroupUtilisation — each store's own row its bays' total fill
// ============================================================================

/**
 * A group's own row showing its members' total utilisation. Each paper store
 * is a group (`Plan.series.group`), folded to start, its bays its members, each
 * a heat row of its own fill (`Plan.series.heat`). A store's row declares its
 * own `summary`: a function of the store, over its bays, giving a cell a day —
 * the pallets in all its bays over the pallets they hold. So a big bay weighs
 * more than a small one: the reel store's first week is 53% full, 190 of its
 * 360 pallets on average, where the mean of its bays' fills
 * (`summaryAggregate: "mean"`) would say 68%. Every cell prints a percent
 * through `Format.Percent`, a cell 85% full or more is ringed, and a week's
 * column is its days' mean. Each bay's gutter names the pallets it holds on
 * its second line. A group's summary draws while it is folded; open, its bays
 * show their own.
 *
 * The stores are read whole (`Data.bind`), as a summary mapping a store's bays
 * needs: a page of rows carries each without its collections.
 */
export const planGroupUtilisation = example({
    keywords: [
        "Plan", "Plan.series.group", "summary", "group summary", "a group's own row", "group total", "utilisation", "utilization",
        "total utilisation", "capacity", "fill", "how full", "occupancy", "weighted", "weighted average", "not the mean",
        "summaryAggregate", "folded", "collapsed", "Plan.series.heat", "Plan.heatCells", "Plan.children", "heat", "Format.Percent",
        "percent", "warnAt", "flattenToDict", "paper stores", "stores", "bays", "pallets", "stock", "Data.bind", "rows read whole",
        "e3.record",
    ],
    description: "A group's own row showing its members' total utilisation — a print works' paper stores, read whole, each bay the pallets it holds and the pallets in it each day: folded, a store's row is how full its bays are together a column at a time, the pallets in them over the pallets they hold (Plan.series.group's summary, a function of the store over its bays), so a big bay weighs more than a small one — not the mean of their fills (summaryAggregate: \"mean\"); open, each bay its own fill (Plan.series.heat), the pallets it holds on its gutter's second line; each a percent through Format.Percent, ringed at 85% full, a week's column its days' mean",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // The stores read whole: a store's summary maps its bays, which a page of rows would carry without.
            const stores = $.let(Data.bind(planPaperStores));
            return <Box width="100%" height="440px"><Plan id="planGroupUtilisation" data={stores}
                axis={Plan.axis({
                    window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-11-02T00:00:00Z") },
                    resolution: "week", now: new Date("2026-10-19T09:00:00Z"),
                })}
                series={[
                    // Each store a group, folded to start: its own row is its bays' total fill.
                    Plan.series.group(PaperStore, {
                        key: "stores", title: "Paper stores", label: (store) => store.name, collapsed: true,
                        // Each day, the pallets in all its bays over the pallets they hold: a big bay weighs more than a small
                        // one, as the mean of their fills would not have it.
                        summary: (store) => Plan.heatCells(
                            store.bays
                                .flattenToDict(
                                    (_$2, bay) => bay.stock.map((_$3, pallets) => ({ pallets, capacity: bay.capacity })),
                                    (_$2, held, more) => ({ pallets: held.pallets.add(more.pallets), capacity: held.capacity.add(more.capacity) }),
                                )
                                .toArray((_$2, held, at) => East.value({
                                    at: Plan.at.time(at), value: some(held.pallets.toFloat().divide(held.capacity.toFloat())), label: none,
                                }, Plan.Types.HeatCell)),
                            { min: 0, max: 1, warnAt: 0.85, format: Format.Percent({ maximumFractionDigits: 0n }) },
                        ),
                        children: Plan.children("bays", [Plan.series.heat(StoreBay, {
                            key: "bays", title: "Bays", label: (bay) => bay.name, id: true,
                            // The pallets it holds, on the gutter's second line.
                            stacked: true, sub: (bay) => some(East.str`${bay.capacity} pallets`),
                            // Each bay's own fill a day: the pallets in it over the pallets it holds.
                            cells: (bay) => Plan.heatCells(
                                bay.stock.toArray((_$2, pallets, at) => East.value({
                                    at: Plan.at.time(at), value: some(pallets.toFloat().divide(bay.capacity.toFloat())), label: none,
                                }, Plan.Types.HeatCell)),
                                { min: 0, max: 1, warnAt: 0.85, format: Format.Percent({ maximumFractionDigits: 0n }) },
                            ),
                        })]),
                    }),
                ]}
                style={{ height: "fill" }} />
            </Box>;
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// The paper stores read a page at a time — each store keeping its own totals beside its bays
// ============================================================================

/**
 * A paper store that keeps its own totals beside its bays: its name, the
 * pallets its bays hold together, the pallets in them together at the start
 * of each day, and its bays by key.
 */
export const PaperStoreWithTotals = StructType({
    name: StringType, capacity: IntegerType, stock: DictType(DateTimeType, IntegerType), bays: DictType(StringType, StoreBay),
});
/** The paper stores keeping their own totals, by key. */
export const PaperStoresWithTotals = DictType(StringType, PaperStoreWithTotals);

/**
 * The paper stores over a number of days, as {@link generatePaperStores}
 * makes them, each keeping its own totals beside its bays: the pallets they
 * hold together, and the pallets in them together each day.
 */
export const generatePaperStoresWithTotals = East.function([IntegerType], PaperStoresWithTotals, ($, days) => {
    const stores = $.let(generatePaperStores(days));
    return stores.map((_$2, store) => ({
        name: store.name,
        capacity: store.bays.reduce((_$3, held, bay) => held.add(bay.capacity), 0n),
        stock: store.bays.flattenToDict((_$3, bay) => bay.stock, (_$3, held, more) => held.add(more)),
        bays: store.bays,
    }));
});

/**
 * The stores, read a page at a time: each store's totals worked out from its
 * bays as e3 seeds the record, and every store's pallets a day and each bay's
 * read a day at a time through the rows' nested series index.
 */
export const planPaperStoresWithTotals = e3.record("plan_paper_stores_with_totals", PaperStoresWithTotals, {
    initial: () => East.compile(generatePaperStoresWithTotals, [])(STOCK_DAYS),
    indexes: (index) => ({
        // The order a page of the stores is read in.
        plan_paper_stores_with_totals_by_name: index.on(["name"]),
        // A store's own pallets a day, and each of its bays', kept a day at a time, and a week and a month at a time
        // for a row shading past what a view draws.
        plan_paper_stores_with_totals_in_time: index.nestedSeries({
            collections: {
                stock: index.nestedSeries.values(),
                bays: index.nestedSeries.rows({ stock: index.nestedSeries.values() }),
            },
            tile: "day",
            summary: ["week", "month"],
        }),
    }),
});

// ============================================================================
// planPagedUtilisation — each store's own row its bays' total fill, over stores read a page at a time
// ============================================================================

/**
 * A group's own row showing its members' total utilisation over rows read a
 * page at a time. A page carries each store without its collections, so no
 * function of the store may map its bays' stock: each store keeps its own
 * totals in the data instead, worked out from its bays as e3 seeds the record
 * — the pallets they hold together, and the pallets in them together each day.
 * A store's row, folded, is its own `summary` read a cell at a time through
 * the rows' nested series index (`Plan.values`): each day its pallets over the
 * pallets it holds, a big bay weighing more than a small one — the same
 * figures as {@link planGroupUtilisation}, the reel store's first week 53%
 * full. Open, each bay reads its own pallets a day the same way, over the
 * pallets it holds. Every cell prints a percent through `Format.Percent`, a
 * cell 85% full or more is ringed, and a week's column is its days' mean.
 *
 * A store's totals are the data's to keep: whatever writes a store's bays
 * writes its totals with them.
 */
export const planPagedUtilisation = example({
    keywords: [
        "Plan", "Plan.series.group", "summary", "group summary", "a group's own row", "group total", "group totals", "utilisation",
        "utilization", "total utilisation", "capacity", "fill", "how full", "occupancy", "weighted", "not the mean", "paged",
        "a page at a time", "rows read a page at a time", "Data.bindPaged", "index.nestedSeries", "nested series index",
        "index.nestedSeries.values", "index.nestedSeries.rows", "Plan.values", "a cell at a time", "totals kept in the data",
        "folded", "collapsed", "Plan.series.heat", "Plan.heatCells", "Plan.children", "heat", "Format.Percent", "percent", "warnAt",
        "paper stores", "stores", "bays", "pallets", "stock", "e3.record",
    ],
    description: "A group's own row showing its members' total utilisation over rows read a page at a time — a print works' paper stores, each keeping its own totals beside its bays (the pallets they hold together, and the pallets in them together each day, worked out from its bays as e3 seeds the record), since a page carries each store without its collections: folded, a store's row is its own pallets a day over the pallets it holds, read a cell at a time through the rows' nested series index (Plan.series.group's summary as Plan.heatCells(Plan.values(...))), so a big bay weighs more than a small one; open, each bay its own fill read the same way (Plan.series.heat), the pallets it holds on its gutter's second line; each a percent through Format.Percent, ringed at 85% full, a week's column its days' mean",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // The stores a page at a time, by name, beside their nested series index: each read without its collections,
            // a store's own pallets and its bays' a day at a time.
            const stores = $.let(Data.bindPaged(planPaperStoresWithTotals, {
                indexes: ["plan_paper_stores_with_totals_by_name", "plan_paper_stores_with_totals_in_time"],
            }));
            return <Box width="100%" height="440px"><Plan id="planPagedUtilisation" data={stores}
                axis={Plan.axis({
                    window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-11-02T00:00:00Z") },
                    resolution: "week", now: new Date("2026-10-19T09:00:00Z"),
                })}
                series={[
                    // Each store a group, folded to start: its own row is its bays' total fill, from the totals it keeps.
                    Plan.series.group(PaperStoreWithTotals, {
                        key: "stores", title: "Paper stores", label: (store) => store.name, collapsed: true,
                        // Each day, the pallets in all its bays over the pallets they hold, from the store's own totals.
                        summary: Plan.heatCells(
                            Plan.values("stock", (pallets, _at, store) => ({ value: some(pallets.toFloat().divide(store.capacity.toFloat())) })),
                            { min: 0, max: 1, warnAt: 0.85, format: Format.Percent({ maximumFractionDigits: 0n }) },
                        ),
                        children: Plan.children("bays", [Plan.series.heat(StoreBay, {
                            key: "bays", title: "Bays", label: (bay) => bay.name, id: true,
                            // The pallets it holds, on the gutter's second line.
                            stacked: true, sub: (bay) => some(East.str`${bay.capacity} pallets`),
                            // Each bay's own fill a day: the pallets in it over the pallets it holds.
                            cells: Plan.heatCells(
                                Plan.values("stock", (pallets, _at, bay) => ({ value: some(pallets.toFloat().divide(bay.capacity.toFloat())) })),
                                { min: 0, max: 1, warnAt: 0.85, format: Format.Percent({ maximumFractionDigits: 0n }) },
                            ),
                        })]),
                    }),
                ]}
                style={{ height: "fill" }} />
            </Box>;
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// The presses — each its utilisation a day, its steps, and the jobs on them
// ============================================================================

/** A step of a press's work — make-ready, printing, wash-up: a row its jobs land on. */
export const PressStep = StructType({ name: StringType });
/** A press: its name, the share of its hours it is busy each day, and its steps by key. */
export const UtilisedPress = StructType({ name: StringType, utilisation: DictType(DateTimeType, FloatType), steps: DictType(StringType, PressStep) });
/** The presses, by key. */
export const UtilisedPresses = DictType(StringType, UtilisedPress);
/** A job on one of a press's steps: when it runs, its press and its step, and its lifecycle. */
export const PressStepJob = StructType({
    title: StringType, start: DateTimeType, end: DateTimeType, press: StringType, step: StringType, state: EventStateType,
});

/** Every press's steps, in their keys' order. */
const PRESS_STEPS = new Map([["make-ready", { name: "Make-ready" }], ["printing", { name: "Printing" }], ["wash-up", { name: "Wash-up" }]]);

/** Two presses, read whole: each busy a share of its hours each day of the week from Monday 5 October 2026. */
export const planUtilisedPresses = e3.record("plan_utilised_presses", UtilisedPresses, {
    initial: new Map([
        ["P1", { name: "Press A1", steps: PRESS_STEPS, utilisation: new SortedMap([
            [new Date("2026-10-05T00:00:00Z"), 0.62], [new Date("2026-10-06T00:00:00Z"), 0.95], [new Date("2026-10-07T00:00:00Z"), 0.88],
            [new Date("2026-10-08T00:00:00Z"), 0.71], [new Date("2026-10-09T00:00:00Z"), 0.54], [new Date("2026-10-10T00:00:00Z"), 0.0],
            [new Date("2026-10-11T00:00:00Z"), 0.0],
        ], compareFor(DateTimeType)) }],
        ["P2", { name: "Press A2", steps: PRESS_STEPS, utilisation: new SortedMap([
            [new Date("2026-10-05T00:00:00Z"), 0.4], [new Date("2026-10-06T00:00:00Z"), 0.45], [new Date("2026-10-07T00:00:00Z"), 0.92],
            [new Date("2026-10-08T00:00:00Z"), 0.97], [new Date("2026-10-09T00:00:00Z"), 0.66], [new Date("2026-10-10T00:00:00Z"), 0.1],
            [new Date("2026-10-11T00:00:00Z"), 0.0],
        ], compareFor(DateTimeType)) }],
    ]),
});

/** The presses' jobs, a record of their own: each on its press's step. */
export const planPressStepJobs = e3.record("plan_press_step_jobs", DictType(StringType, PressStepJob), {
    initial: new Map([
        ["J-1", { title: "Market flyers", start: new Date("2026-10-05T06:00:00Z"), end: new Date("2026-10-05T08:00:00Z"), press: "P1", step: "make-ready", state: variant("actual", null) }],
        ["J-2", { title: "Market flyers", start: new Date("2026-10-05T08:00:00Z"), end: new Date("2026-10-05T14:00:00Z"), press: "P1", step: "printing", state: variant("actual", null) }],
        ["J-3", { title: "Market flyers", start: new Date("2026-10-05T14:00:00Z"), end: new Date("2026-10-05T15:00:00Z"), press: "P1", step: "wash-up", state: variant("actual", null) }],
        ["J-4", { title: "Season programme", start: new Date("2026-10-06T06:00:00Z"), end: new Date("2026-10-06T18:00:00Z"), press: "P1", step: "printing", state: variant("confirmed", null) }],
        ["J-5", { title: "Trail maps", start: new Date("2026-10-07T06:00:00Z"), end: new Date("2026-10-07T08:00:00Z"), press: "P2", step: "make-ready", state: variant("confirmed", null) }],
        ["J-6", { title: "Trail maps", start: new Date("2026-10-07T08:00:00Z"), end: new Date("2026-10-08T12:00:00Z"), press: "P2", step: "printing", state: variant("confirmed", null) }],
    ]),
    mutations: (mutation) => ({
        // The jobs' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

// ============================================================================
// planPressUtilisation — a press's own row its utilisation, its steps beneath it
// ============================================================================

/**
 * A resource's own row showing its utilisation (#1827): each press a
 * resource (`Plan.series.resources`), folded to start, its own row its
 * `summary` — the share of its hours it is busy each day, as a group's strip
 * is — and beneath it a row for each of its steps, where its jobs land: each
 * job on its press (`resource`), then on its step's row (`child`). The press's
 * row is a group's row: its name, how many rows it holds, its strip while it
 * is folded. No job lands on the press's own row, and none may: a row with a
 * summary takes no event.
 *
 * No group wraps the press, and no one-entry collection of it hangs beneath one
 * to give its jobs a resource to land beneath. A heat row in the press's
 * `series` would be a row of its own beneath the press's, folding away with
 * its steps.
 */
export const planPressUtilisation = example({
    keywords: [
        "Plan", "Plan.series.resources", "summary", "a resource's own row", "resource summary", "group's row", "utilisation",
        "utilization", "how busy", "folded", "collapsed", "Plan.heatCells", "Plan.values", "Plan.children", "child", "child rows",
        "rows beneath a resource", "steps", "presses", "jobs", "Schedule.events", "Format.Percent", "warnAt", "Data.bind",
        "Record.bind", "e3.record", "#1827",
    ],
    description: "A resource's own row showing its utilisation — each press a resource (Plan.series.resources) whose own row takes a summary as a group's does (summary: Plan.heatCells(Plan.values(\"utilisation\", draw))), folded to start: its name, how many rows it holds, and its utilisation a day as a percent, ringed at 90%; beneath it a row for each of its steps, where its print jobs land, each on its press and then its step's row (child: { field, of }) — no group around the press, and no job on its own row",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // The presses read whole, and their jobs, a record of their own bound with its patch door.
            const presses = $.let(Data.bind(planUtilisedPresses));
            const jobs = $.let(Record.bind(planPressStepJobs));
            return <Box width="100%" height="440px"><Plan id="planPressUtilisation" data={presses}
                axis={Plan.axis({
                    window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-12T00:00:00Z") },
                    resolution: "day", now: new Date("2026-10-07T09:00:00Z"),
                })}
                series={[
                    // Each press a resource, folded to start: its own row its utilisation a day, a group's strip.
                    Plan.series.resources(UtilisedPress, {
                        key: "presses", title: "Presses", icon: "print", label: (press) => press.name, collapsed: true,
                        summary: Plan.heatCells(
                            Plan.values("utilisation", (share) => ({ value: some(share) })),
                            { min: 0, max: 1, warnAt: 0.9, format: Format.Percent({ maximumFractionDigits: 0n }) },
                        ),
                        // Beneath each press, a row for each of its steps: the rows its jobs land on.
                        children: Plan.children("steps", [Plan.series.resources(PressStep, {
                            key: "press_steps", title: "Steps", label: (step) => step.name,
                        })]),
                    }),
                ]}
                // Each job on its press, then on its step's row beneath it: never on the press's own row.
                events={{
                    job: Schedule.events(jobs, {
                        name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end", state: "state",
                        resource: { field: "press", of: "presses" },
                        child: { field: "step", of: "press_steps" },
                    }),
                }}
                style={{ height: "fill" }} />
            </Box>;
        }}</Reactive>
    )),
    inputs: [],
});
