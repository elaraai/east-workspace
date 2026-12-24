/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */
import { ArrayType, DateTimeType, DictType, East, FunctionType, NullType, PatchType, SetType, StringType, example, none, some, variant } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Box, Button, Field, HStack, Reactive, Select, Slice, State, Text, UIComponentType, VStack } from "@elaraai/east-ui";
import { Allocation, Data, Func, Record, Schedule } from "@elaraai/e3-ui";
import {
    Bay, Delivery, Kiln, KilnBooking, MinimalBooking, TimberLoad, YardDay, YardWeek, yardRequests, yardBayRows, yardBookingHistoryRows, yardBookingRows, yardDay, yardDayHistoryRows,
    yardDayRows, yardDeliveryRows, yardKilns, yardMinimalBookingRows, yardPublishedDay, yardSplitDay, yardWeekRows,
} from "./kiln-yard.js";
import {
    deliveryWindows, halfDayDeliveries, halfDayWindows, morningsFirst, windowDay, windowDeliveries, windowWarehouses, windowWeeks,
} from "./delivery-windows.js";
import {
    warehouseAisles, warehouseBayLoad, warehouseBays, warehouseDay, warehouseDays, warehouseDeliveries, warehouseLineLoad, warehouseLines, warehouseOrders, warehousePulls,
    warehouseRuns, warehouseShelfFit, warehouseShelves, warehouseStockByAisle,
} from "./warehouse.js";

// The warehouse's records and its fit (`warehouse.ts`), which its board of linked panels binds: the examples' package carries
// what an example module exports.
export {
    warehouseBays, warehouseDays, warehouseDeliveries, warehouseLines, warehouseOrders, warehousePulls, warehouseRuns, warehouseShelfFit, warehouseShelves,
} from "./warehouse.js";
// And the delivery windows' (`delivery-windows.ts`), by the day and by the half day.
export { deliveryWindows, halfDayDeliveries, halfDayWindows, windowDeliveries, windowWarehouses, windowWeeks } from "./delivery-windows.js";

// The kiln yard's own records (`Builder Interfaces Spec.md` §6.5): its bookings and the days of its plan, which the board
// writes, each through its patch door; and what it reads — its kilns, its loads and its bays.

/** The bookings, every day's, each the yard's own row. */
export const kilnBookings = e3.record("kiln_bookings", DictType(StringType, KilnBooking), {
    initial: yardBookingRows,
    indexes: (index) => ({
        // The bookings by their time: what the board's slice reads a day of them through, its navigation writing the range.
        kiln_bookings_by_time: index.interval({ from: "at", to: "at" }),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});
/** The days of the yard's plan, what the board publishes: Tue 4 May issued, Tue 11 and Wed 12 drafts. */
export const yardDays = e3.record("yard_days", DictType(DateTimeType, YardDay), {
    initial: yardDayRows,
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});
/** The weeks of the yard's plan, for a board publishing a week at a time (#1550): each keyed by its Monday, the week of 3 May issued, the plan day's a draft. */
export const yardWeeks = e3.record("yard_weeks", DictType(DateTimeType, YardWeek), {
    initial: yardWeekRows,
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});
/** The same bookings, locked for the day: their door, a checked one, refuses every change, naming why — what a Save over it is answered. */
export const kilnLockedBookings = e3.record("kiln_locked_bookings", DictType(StringType, KilnBooking), {
    initial: yardBookingRows,
    indexes: (index) => ({
        kiln_locked_bookings_by_time: index.interval({ from: "at", to: "at" }),
    }),
    mutations: (mutation) => ({
        patch: mutation.reduce(East.function([DictType(StringType, KilnBooking), PatchType(DictType(StringType, KilnBooking))], DictType(StringType, KilnBooking), ($, bookings, _patch) => {
            $.error("the yard's bookings are locked for the day");
            return bookings;
        })),
    }),
});
/** The same days, locked: the site office issues them, and their door refuses every change, naming why. */
export const yardLockedDays = e3.record("yard_locked_days", DictType(DateTimeType, YardDay), {
    initial: yardDayRows,
    mutations: (mutation) => ({
        patch: mutation.reduce(East.function([DictType(DateTimeType, YardDay), PatchType(DictType(DateTimeType, YardDay))], DictType(DateTimeType, YardDay), ($, days, _patch) => {
            $.error("the site office issues the yard's days");
            return days;
        })),
    }),
});
/** Two years of the yard's bookings, for the board read a day at a time through its slice. */
export const kilnBookingHistory = e3.record("kiln_booking_history", DictType(StringType, KilnBooking), {
    initial: yardBookingHistoryRows,
    indexes: (index) => ({
        kiln_booking_history_by_time: index.interval({ from: "at", to: "at" }),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});
/** The days of those two years, read by key. */
export const yardDayHistory = e3.record("yard_day_history", DictType(DateTimeType, YardDay), {
    initial: yardDayHistoryRows,
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});
// The kilns, indexed by group for the narrowing; and by group then max, so a group and a range of max combine, and by name, for a search.
export const kilns = e3.record("kilns", DictType(StringType, Kiln), {
    initial: yardKilns,
    indexes: (index) => ({
        kilns_by_group: index.on(["group"]),
        kilns_by_group_max: index.on(["group", "max"]),
        kilns_by_name: index.on(["name"]),
    }),
    mutations: (mutation) => ({
        // The kilns' patch door: another session's edit of the yard's kilns, as the renderer's tests on e3 commit it (#1376).
        patch: mutation.patch(),
    }),
});
// Every load the day may book: booked or not, the board tells them apart by its bookings; indexed by spec for the narrowing.
export const requests = e3.record("requests", DictType(StringType, TimberLoad), {
    initial: yardRequests,
    indexes: (index) => ({
        requests_by_spec: index.on(["spec"]),
    }),
});
// The unloading bays, by key: each takes one booking an hour, at its offset past the hour; indexed by area, and by cover, for the narrowing.
export const yardBays = e3.record("yard_bays", DictType(StringType, Bay), {
    initial: yardBayRows,
    indexes: (index) => ({
        yard_bays_by_area: index.on(["area"]),
        yard_bays_by_cover: index.on(["cover"]),
    }),
});
// The smallest board's own bookings (§6.5): the board's roles alone; by their time, which its fit reads a day of them through.
export const minimalBookings = e3.record("kiln_minimal_bookings", DictType(StringType, MinimalBooking), {
    initial: yardMinimalBookingRows,
    indexes: (index) => ({
        kiln_minimal_bookings_by_time: index.interval({ from: "at", to: "at" }),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

// The readings the board's kinds declare, written once more for the yard's functions (#1624): a fit is sent no row,
// and reads the bookings, the kilns and the loads for itself. A card's own lines (`meta`, `details`) are the page's: no
// rule reads them.

/** The day's bookings by key, each its roles: what a fit reads of the plan day. */
const DayBookings = DictType(StringType, Schedule.Types.AllocationRoles);
/** A booking's roles, as the board's booking kind reads them. */
export const yardBookingRoles = East.function([KilnBooking], Schedule.Types.AllocationRoles, (_$, b) => ({
    at: b.at, lane: b.bay, request: b.load, quantity: b.m3, allocations: b.kilns, hold: b.dryFor, kind: b.spec,
}));
/** A kiln, as the board's kilns read it. */
export const yardKilnOf = East.function([Kiln, StringType], Allocation.Types.Resource, (_$, k, key) => ({
    key, label: k.name, group: some(k.group), meta: none, note: k.note, min: k.min, max: k.max, hold: variant("days", k.days), jobs: k.charges,
}));
/** A load, as the board's requests read it. */
export const yardLoadOf = East.function([TimberLoad, StringType], Allocation.Types.Request, (_$, l, key) => ({
    key, label: l.code, meta: none, quantity: l.m3, hold: variant("days", l.dryingDays), kind: some(l.spec),
    due: some(l.due), window: some({ from: l.from, to: l.to }), details: [],
}));
/**
 * What a yard's fit read (#1624): a day's bookings as their roles, and every kiln and every load — every kiln is a
 * candidate, and a look-ahead places every load, so both are read whole, as the board reads them.
 */
export const yardRead = East.function([DayBookings, DictType(StringType, Kiln), DictType(StringType, TimberLoad)], Allocation.Types.FitContext(), ($, day, kilnRows, loadRows) => {
    const kiln = $.const(yardKilnOf);
    const load = $.const(yardLoadOf);
    return { bookings: day, requests: loadRows.map((_$2, l, key) => load(l, key)), resources: kilnRows.map((_$2, k, key) => kiln(k, key)), rules: { under: true }, unit: "m³" };
});

/**
 * The yard's verdicts over a day's bookings as their roles (#1624): the built-in rules, then a greedy look-ahead over the
 * day's other loads — a fit that leaves more of the day's unbooked loads with nowhere to go ranks lower. What each of
 * the yard's fits answers, once it has read its own bookings.
 */
export const yardAnswer = East.function([DayBookings, DictType(StringType, Kiln), DictType(StringType, TimberLoad), Allocation.Types.FitRequest()], Allocation.Types.FitResult(),
    ($, day, kilnRows, loadRows, request) => {
        const read = $.const(yardRead);
        const context = $.const(read(day, kilnRows, loadRows));
        const answer = $.const(Allocation.answer());
        const rule = $.const(Allocation.fit());
        const ahead = $.const(Allocation.lookahead());
        return answer(request, context, East.function([Allocation.Types.Candidate()], Allocation.Types.Fit, (_$2, c) => ahead(context, c, rule)),
            "ranked by load, kind and spare days, and what it leaves for the day's other loads");
    });

/**
 * The yard's fit, on e3 (#1624): the yard's verdicts ({@link yardAnswer}) over the day's bookings. It is asked the day and
 * the question, and sent no row: it reads the day's bookings through their interval index, the board's unsaved bookings among
 * them.
 */
export const yardFit = e3.function("yard_fit", {
    inputs: [e3.index(kilnBookings.indexes.kiln_bookings_by_time), kilnBookings, kilns, requests],
    // The board's unsaved bookings are laid over them, and over their index
    drafts: [kilnBookings],
    args: [Allocation.Types.FitRequest()],
    output: Allocation.Types.FitResult(),
}, ($, bookingsByTime, bookings, kilnRows, loadRows, request) => {
    // The day's bookings, every one: a kiln's load is every booking's allocation on it. The index carries no row: it gives each
    // booking's key, and the record its row, both at the one drafted state.
    const roles = $.const(yardBookingRoles);
    const day = $.let(new Map(), DayBookings);
    bookingsByTime.overlapping({ from: request.day, to: request.day.addDays(1n) }).each($, ($2, _carried, key) => { $2(day.insert(key, roles(bookings.get(key)))); });
    const answer = $.const(yardAnswer);
    return answer(day, kilnRows, loadRows, request);
});

/** The yard's fit over the two years of bookings: the same rules, its day read through that record's own index. */
export const yardHistoryFit = e3.function("yard_history_fit", {
    inputs: [e3.index(kilnBookingHistory.indexes.kiln_booking_history_by_time), kilnBookingHistory, kilns, requests],
    drafts: [kilnBookingHistory],
    args: [Allocation.Types.FitRequest()],
    output: Allocation.Types.FitResult(),
}, ($, bookingsByTime, bookings, kilnRows, loadRows, request) => {
    const roles = $.const(yardBookingRoles);
    const day = $.let(new Map(), DayBookings);
    bookingsByTime.overlapping({ from: request.day, to: request.day.addDays(1n) }).each($, ($2, _carried, key) => { $2(day.insert(key, roles(bookings.get(key)))); });
    const answer = $.const(yardAnswer);
    return answer(day, kilnRows, loadRows, request);
});

/** The yard's fit over the locked bookings: the same rules, its day read through that record's own index. */
export const yardLockedFit = e3.function("yard_locked_fit", {
    inputs: [e3.index(kilnLockedBookings.indexes.kiln_locked_bookings_by_time), kilnLockedBookings, kilns, requests],
    drafts: [kilnLockedBookings],
    args: [Allocation.Types.FitRequest()],
    output: Allocation.Types.FitResult(),
}, ($, bookingsByTime, bookings, kilnRows, loadRows, request) => {
    const roles = $.const(yardBookingRoles);
    const day = $.let(new Map(), DayBookings);
    bookingsByTime.overlapping({ from: request.day, to: request.day.addDays(1n) }).each($, ($2, _carried, key) => { $2(day.insert(key, roles(bookings.get(key)))); });
    const answer = $.const(yardAnswer);
    return answer(day, kilnRows, loadRows, request);
});

/** A yard rule over the ready-made fit, on e3: a bulk kiln takes no load under 20 m³. */
export const bulkFit = e3.function("yard_bulk_fit", {
    inputs: [e3.index(kilnBookings.indexes.kiln_bookings_by_time), kilnBookings, kilns, requests],
    drafts: [kilnBookings],
    args: [Allocation.Types.FitRequest()],
    output: Allocation.Types.FitResult(),
}, ($, bookingsByTime, bookings, kilnRows, loadRows, request) => {
    const roles = $.const(yardBookingRoles);
    const day = $.let(new Map(), DayBookings);
    bookingsByTime.overlapping({ from: request.day, to: request.day.addDays(1n) }).each($, ($2, _carried, key) => { $2(day.insert(key, roles(bookings.get(key)))); });
    const read = $.const(yardRead);
    const context = $.const(read(day, kilnRows, loadRows));
    const answer = $.const(Allocation.answer());
    const rule = $.const(Allocation.fit());
    return answer(request, context, East.function([Allocation.Types.Candidate()], Allocation.Types.Fit, ($2, c) => {
        $2.if(East.equal(c.resource.group, some("Bulk")).and(() => c.reserve.not()).and(() => East.less(c.quantity, 20.0)), ($3) => {
            $3.return(variant("refused", { group: "Too small", reason: East.str`bulk kilns take 20 m³ and more`, measure: variant("none", null) }));
        });
        return rule(c);
    }), "ranked by load, kind and spare days; bulk kilns take 20 m³ and more");
});

// The smallest board's readings (§6.5): its kinds give a booking no kind, a kiln no group, note or hold of its own, and a
// load its code, its m³ and its drying time alone.

/** A booking's roles, as the smallest board's booking kind reads them. */
export const minimalBookingRoles = East.function([MinimalBooking], Schedule.Types.AllocationRoles, (_$, b) => ({
    at: b.at, lane: b.bay, request: b.load, quantity: b.m3, allocations: b.kilns, hold: b.dryFor, kind: none,
}));
/** A kiln, as the smallest board's kilns read it. */
export const minimalKilnOf = East.function([Kiln, StringType], Allocation.Types.Resource, (_$, k, key) => ({
    key, label: k.name, group: none, meta: none, note: none, min: k.min, max: k.max, hold: variant("days", 0.0), jobs: k.charges,
}));
/** A load, as the smallest board's requests read it. */
export const minimalLoadOf = East.function([TimberLoad, StringType], Allocation.Types.Request, (_$, l, key) => ({
    key, label: l.code, meta: none, quantity: l.m3, hold: variant("days", l.dryingDays), kind: none, due: none, window: none, details: [],
}));
/**
 * The smallest board's verdicts over a day's bookings as their roles (#1624): the built-in rules, over every kiln and
 * every load as that board reads them — what each of its fits answers, once it has read its own bookings.
 */
export const minimalAnswer = East.function([DayBookings, DictType(StringType, Kiln), DictType(StringType, TimberLoad), Allocation.Types.FitRequest()], Allocation.Types.FitResult(),
    ($, day, kilnRows, loadRows, request) => {
        const kiln = $.const(minimalKilnOf);
        const load = $.const(minimalLoadOf);
        const context = $.const({
            bookings: day, requests: loadRows.map((_$2, l, key) => load(l, key)), resources: kilnRows.map((_$2, k, key) => kiln(k, key)), rules: { under: true }, unit: "m³",
        }, Allocation.Types.FitContext());
        const answer = $.const(Allocation.answer());
        const rule = $.const(Allocation.fit());
        return answer(request, context, rule, "ranked by load, kind and spare days");
    });

/** The smallest board's fit, on e3 (§6.5): the built-in rules over its own bookings, read through their interval index. */
export const minimalFit = e3.function("yard_minimal_fit", {
    inputs: [e3.index(minimalBookings.indexes.kiln_minimal_bookings_by_time), minimalBookings, kilns, requests],
    drafts: [minimalBookings],
    args: [Allocation.Types.FitRequest()],
    output: Allocation.Types.FitResult(),
}, ($, bookingsByTime, bookings, kilnRows, loadRows, request) => {
    const roles = $.const(minimalBookingRoles);
    const day = $.let(new Map(), DayBookings);
    bookingsByTime.overlapping({ from: request.day, to: request.day.addDays(1n) }).each($, ($2, _carried, key) => { $2(day.insert(key, roles(bookings.get(key)))); });
    const answer = $.const(minimalAnswer);
    return answer(day, kilnRows, loadRows, request);
});

export const allocationMinimal = example({
    description: "The smallest board over the app's own records: bookings with only the board's roles — their bay, time, load, m³, split across kilns and drying time — the bays, the kilns and the day's loads, and the yard's fit on e3. No library, no inspector and no Publish; every gesture is still a draft until Save.",
    keywords: ["Allocation", "Schedule.events", "Schedule.resources", "Allocation.requests", "Record.bind", "Func.bind", "e3.function", "fit", "minimal", "BuilderFrame", "Save"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(minimalBookings));
        const loads = $.let(Data.bind(requests));
        const yard = $.let(Data.bind(kilns));
        const bays = $.let(Data.bind(yardBays));
        const fit = $.let(Func.bind(minimalFit));
        return <Box width="100%" height="760px"><Allocation id="allocationMinimal" fit={fit} view={{ date: yardDay }}
            events={{ booking: Schedule.events(bookings, {
                name: "Booking", icon: "box",
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max, jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays) })} />
        </Box>;
    }}</Reactive>),
});

export const allocationViews = example({
    description: "Which layouts an instance offers, chosen as the page runs: a multi-select wired into `views`, an expression of an array of Allocation.Types.Layout. Choose Table alone and Timeline is gone, its button and all; with one layout left no switch shows, and with none chosen, both. `views={[\"table\"]}` writes the same choice in the code.",
    keywords: ["Allocation", "views", "Allocation.Types.Layout", "layout", "hide a view", "Timeline", "Table", "Select", "multiple", "onChangeMultiple", "State", "Reactive"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(minimalBookings));
        const loads = $.let(Data.bind(requests));
        const yard = $.let(Data.bind(kilns));
        const bays = $.let(Data.bind(yardBays));
        const fit = $.let(Func.bind(minimalFit));
        // The tags the multi-select holds, and the layouts they name.
        const chosen = $.let(State.bind([ArrayType(StringType)], "ex.allocationViews.views", []));
        const tags = $.let(chosen.read());
        const onViews = $.const(East.function([ArrayType(StringType)], NullType, ($, next) => { $(chosen.write(next)); }));
        const every = $.const([variant("timeline", null), variant("table", null)], ArrayType(Allocation.Types.Layout));
        const views = $.let(every.filter(($, view) => tags.toSet().has(view.getTag())));
        return <VStack gap="3" align="stretch" width="100%">
            <HStack gap="2" align="center"><Text>Views</Text><Select value="" placeholder="Every view" multiple={true} onChangeMultiple={onViews}
                items={[Select.Item("timeline", "Timeline"), Select.Item("table", "Table")]} /></HStack>
            <Box width="100%" height="700px"><Allocation id="allocationViews" views={views} fit={fit} view={{ date: yardDay }}
                events={{ booking: Schedule.events(bookings, {
                    name: "Booking", icon: "box",
                    at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                    quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
                }) }}
                resources={{
                    bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                    kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max, jobs: k => k.charges }),
                }}
                requests={Allocation.requests(loads.read(), { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays) })} />
            </Box>
        </VStack>;
    }}</Reactive>),
});

export const allocationKilnYard = example({
    description: "The kiln yard's board over its own records. It gives no `panels`, so the board makes them from what the bookings join: the bays, their day down by the hour, beside the kilns, their days across. Its bookings, each with the yard's spec and grade beside the board's roles, read a day at a time through the slice; the days it publishes; a check over the bookings' own fields; a new booking's own fields from its load's `values`, a reservation's from the booking kind's; the rail over the bays, the kilns and the loads — each source with its icon, and each narrowing every place its rows appear, the Library's tabs included; the yard's fields as columns; the Requests and Resources library; the inspector; and the yard's greedy fit on e3.",
    keywords: ["Allocation", "Schedule.events", "Schedule.resources", "Schedule.periods", "Allocation.requests", "Slice.bindRecords", "Data.bindPaged", "Func.bind", "fit", "check", "values", "reservation", "Allocation.Types.NewBooking", "columns", "links", "Publish", "Library", "narrowing"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        // What the board writes: the bookings and the days of the plan, each through its patch door.
        const bookings = $.let(Record.bind(kilnBookings));
        const entries = $.let(Data.bindPaged(kilnBookings));
        const byTime = $.let(Data.bindPaged(kilnBookings, { indexes: ["kiln_bookings_by_time"] }));
        const days = $.let(Record.bind(yardDays));
        // Every bay, kiln and load is the calculation scope; the narrowing only chooses which show.
        const yard = $.let(Data.bind(kilns));
        const loads = $.let(Data.bind(requests));
        const bays = $.let(Data.bind(yardBays));
        const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area", "yard_bays_by_cover"] }));
        const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group_max", "kilns_by_name"] }));
        const loadIndex = $.let(Data.bindPaged(requests, { indexes: ["requests_by_spec"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationKilnYard", {
            // The day's bookings: the board's navigation writes the range; no chip picks the day.
            booking: { source: byTime, range: "at" },
            bays: { source: bayIndex, icon: { prefix: "fas", name: "warehouse" },
                fields: { area: { label: "Area", hints: ["North", "South"] }, cover: { label: "Cover", hints: ["Covered", "Open"] } } },
            // A max narrows within a group (one index on group, then max); a name is searched by its start.
            kilns: { source: kilnIndex, icon: { prefix: "fas", name: "fire" },
                fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] }, max: { label: "Max m³" }, name: { label: "Name" } } },
            requests: { source: loadIndex, icon: { prefix: "fas", name: "truck" }, fields: { spec: { label: "Spec", hints: ["MC08", "MC10", "MC12", "MC14", "MC16", "MC18", "MC20", "MC22"] } } },
        }, {
            presets: [
                { id: "halls", name: "Halls", where: { kilns: { group: ["Hall A", "Hall B"] } } },
                { id: "small", name: "Compact and standard", where: { kilns: { group: ["Compact", "Standard"] } } },
                { id: "large", name: "Large and bulk", where: { kilns: { group: ["Large", "Bulk"] } } },
                { id: "north", name: "North bays, halls", where: { bays: { area: ["North"] }, kilns: { group: ["Hall A", "Hall B"] } } },
            ],
        }));
        const fit = $.let(Func.bind(yardFit));
        // The yard's check reads its own fields: a booking measured off its booked spec is flagged, never refused.
        const check = $.const(East.function([Allocation.Types.CheckContext(KilnBooking)], ArrayType(Allocation.Types.Issue), ($2, cx) => {
            const issues = $2.let([], ArrayType(Allocation.Types.Issue));
            $2.for(cx.plan.bookings, ($3, booking, id) => {
                $3.match(booking.request, { some: ($4, code) => {
                    $4.if(East.notEqual(booking.row.specBooked, booking.row.specMeasured), ($5) => {
                        $5(issues.pushLast({ kind: variant("custom", "Spec mismatch"), tone: variant("neutral", null),
                            title: East.str`${code} · booking ${id}`,
                            detail: East.str`Spec booked ${booking.row.specBooked} · measured ${booking.row.specMeasured} · ${booking.lane} ${booking.at.printFormatted("HH:mm")}`,
                            booking: some(id), resource: none, flag: some("≠ spec"), fix: none }));
                    });
                } });
            });
            return issues;
        }));
        return <Box width="100%" height="900px"><Allocation id="allocationKilnYard" title="Kiln loading" fit={fit} check={check} slice={{ slice }} inspector
            library={[Allocation.library.requests(), Allocation.library.resources()]} view={{ layout: "timeline", date: yardDay }}
            events={{ booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                fields: { specMeasured: Schedule.field.text({ label: "Spec measured" }), instruction: Schedule.field.text({ label: "Loading instruction" }) },
                // A reservation's own fields, the yard's: its kind's spec, booked and measured alike — empty, as a reservation holds
                // no kind until a load comes — no grade yet, and its instruction. A booking booked from a load takes the load's `values` below.
                values: r => ({
                    specBooked: r.kind.unwrap("some", () => ""), specMeasured: r.kind.unwrap("some", () => ""),
                    gradeBooked: "", gradeMeasured: "", instruction: some("Hold for the next load"),
                }),
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                    meta: k => some(East.str`${k.group} · ${East.Float.roundHalf(k.max)} m³`), note: k => k.note,
                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), {
                label: l => l.code, meta: l => some(East.str`${l.mill} · ${l.grade} · spec ${l.spec}`),
                quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                due: l => some(l.due), window: l => some({ from: l.from, to: l.to }),
                details: l => [{ label: "Settings", value: l.schedule }],
                // A new booking's own fields: the ones no role maps.
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            })}
            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" } })}
            columns={[
                { key: "spec", label: "Spec", text: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => b.specMeasured, () => East.str`booked ${b.specBooked} · measured ${b.specMeasured}`),
                    tone: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => none, () => some(variant("warning", null))) },
                { key: "grade", label: "Grade", text: b => b.gradeMeasured.startsWith(b.gradeBooked).ifElse(() => b.gradeMeasured, () => East.str`booked ${b.gradeBooked} · measured ${b.gradeMeasured}`), table: false },
            ]} />
        </Box>;
    }}</Reactive>),
});

export const allocationTable = example({
    description: "The kiln yard as a Table: the bays' bookings, a row each, with a line for each kiln one is on and one for what is on none, and a row for each run of free hours, in four foldable time bands. The kilns' own table, what each holds that day, folds to a rail beside it where there is no room for both. Narrowed by the bays' area or cover, the kilns' group, max or name, and the loads' spec; the same drafts, library and inspector as the Timeline.",
    keywords: ["Allocation", "Table", "Schedule.events", "Schedule.resources", "Schedule.periods", "Allocation.requests", "Func.bind", "columns", "Chooser", "Slice.bindRecords"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(kilnBookings));
        const entries = $.let(Data.bindPaged(kilnBookings));
        const byTime = $.let(Data.bindPaged(kilnBookings, { indexes: ["kiln_bookings_by_time"] }));
        const days = $.let(Record.bind(yardDays));
        // Every bay, kiln and load is the calculation scope; the narrowing only chooses which show.
        const yard = $.let(Data.bind(kilns));
        const loads = $.let(Data.bind(requests));
        const bays = $.let(Data.bind(yardBays));
        const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area", "yard_bays_by_cover"] }));
        const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group_max", "kilns_by_name"] }));
        const loadIndex = $.let(Data.bindPaged(requests, { indexes: ["requests_by_spec"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationTable", {
            booking: { source: byTime, range: "at" },
            bays: { source: bayIndex, icon: { prefix: "fas", name: "warehouse" },
                fields: { area: { label: "Area", hints: ["North", "South"] }, cover: { label: "Cover", hints: ["Covered", "Open"] } } },
            // A max narrows within a group (one index on group, then max); a name is searched by its start.
            kilns: { source: kilnIndex, icon: { prefix: "fas", name: "fire" },
                fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] }, max: { label: "Max m³" }, name: { label: "Name" } } },
            requests: { source: loadIndex, icon: { prefix: "fas", name: "truck" }, fields: { spec: { label: "Spec", hints: ["MC08", "MC10", "MC12", "MC14", "MC16", "MC18", "MC20", "MC22"] } } },
        }, {
            presets: [
                { id: "halls", name: "Halls", where: { kilns: { group: ["Hall A", "Hall B"] } } },
                { id: "small", name: "Compact and standard", where: { kilns: { group: ["Compact", "Standard"] } } },
                { id: "large", name: "Large and bulk", where: { kilns: { group: ["Large", "Bulk"] } } },
                { id: "north", name: "North bays, halls", where: { bays: { area: ["North"] }, kilns: { group: ["Hall A", "Hall B"] } } },
            ],
        }));
        const fit = $.let(Func.bind(yardFit));
        return <Box width="100%" height="900px"><Allocation id="allocationTable" title="Kiln loading" fit={fit} slice={{ slice }} inspector
            library={[Allocation.library.requests(), Allocation.library.resources()]} view={{ layout: "table", date: yardDay }}
            events={{ booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                fields: { specMeasured: Schedule.field.text({ label: "Spec measured" }), instruction: Schedule.field.text({ label: "Loading instruction" }) },
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                    meta: k => some(East.str`${k.group} · ${East.Float.roundHalf(k.max)} m³`), note: k => k.note,
                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), {
                label: l => l.code, meta: l => some(East.str`${l.mill} · ${l.grade} · spec ${l.spec}`),
                quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                due: l => some(l.due), window: l => some({ from: l.from, to: l.to }),
                details: l => [{ label: "Settings", value: l.schedule }],
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            })}
            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" } })}
            columns={[
                { key: "spec", label: "Spec", text: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => b.specMeasured, () => East.str`booked ${b.specBooked} · measured ${b.specMeasured}`),
                    tone: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => none, () => some(variant("warning", null))) },
                { key: "grade", label: "Grade", text: b => b.gradeMeasured.startsWith(b.gradeBooked).ifElse(() => b.gradeMeasured, () => East.str`booked ${b.gradeBooked} · measured ${b.gradeMeasured}`), table: false },
            ]} />
        </Box>;
    }}</Reactive>),
});

export const allocationLabels = example({
    description: "The kiln yard in its own words: labels={{ lane: \"Bay\", request: { one: \"Delivery\", other: \"Deliveries\" }, resource: \"Kiln\", quantity: \"Vol\" }} names the board's lanes, requests, resources and quantity everywhere it writes them — the Table's heads, the Chooser, the placeholders, the drag captions, the banners and the narrowing's summary — and table={{ bands }} sets the Table's time bands to the yard's shifts.",
    keywords: ["Allocation", "labels", "nouns", "request", "Table", "bands", "Schedule.events", "Allocation.requests", "Func.bind"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(kilnBookings));
        const entries = $.let(Data.bindPaged(kilnBookings));
        const byTime = $.let(Data.bindPaged(kilnBookings, { indexes: ["kiln_bookings_by_time"] }));
        const days = $.let(Record.bind(yardDays));
        // Every bay and kiln is the calculation scope; the narrowing only chooses which show.
        const yard = $.let(Data.bind(kilns));
        const loads = $.let(Data.bind(requests));
        const bays = $.let(Data.bind(yardBays));
        const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area"] }));
        const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationLabels", {
            booking: { source: byTime, range: "at" },
            bays: { source: bayIndex, fields: { area: { label: "Area", hints: ["North", "South"] } } },
            kilns: { source: kilnIndex, fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] } } },
        }, {
            presets: [
                { id: "halls", name: "Halls", where: { kilns: { group: ["Hall A", "Hall B"] } } },
                { id: "small", name: "Compact and standard", where: { kilns: { group: ["Compact", "Standard"] } } },
                { id: "large", name: "Large and bulk", where: { kilns: { group: ["Large", "Bulk"] } } },
                { id: "north", name: "North bays, halls", where: { bays: { area: ["North"] }, kilns: { group: ["Hall A", "Hall B"] } } },
            ],
        }));
        const fit = $.let(Func.bind(yardFit));
        return <Box width="100%" height="900px"><Allocation id="allocationLabels" title="Kiln loading" fit={fit} slice={{ slice }} inspector
            library={[Allocation.library.requests(), Allocation.library.resources()]} view={{ layout: "table", date: yardDay }}
            labels={{ lane: "Bay", request: { one: "Delivery", other: "Deliveries" }, resource: "Kiln", quantity: "Vol" }}
            table={{ bands: [{ from: 0, label: "Night" }, { from: 6, label: "Day shift" }, { from: 18, label: "Evening" }] }}
            events={{ booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                fields: { specMeasured: Schedule.field.text({ label: "Spec measured" }), instruction: Schedule.field.text({ label: "Loading instruction" }) },
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                    meta: k => some(East.str`${k.group} · ${East.Float.roundHalf(k.max)} m³`), note: k => k.note,
                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), {
                label: l => l.code, meta: l => some(East.str`${l.mill} · ${l.grade} · spec ${l.spec}`),
                quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                due: l => some(l.due), window: l => some({ from: l.from, to: l.to }),
                details: l => [{ label: "Settings", value: l.schedule }],
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            })}
            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" } })}
            columns={[
                { key: "spec", label: "Spec", text: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => b.specMeasured, () => East.str`booked ${b.specBooked} · measured ${b.specMeasured}`),
                    tone: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => none, () => some(variant("warning", null))) },
                { key: "grade", label: "Grade", text: b => b.gradeMeasured.startsWith(b.gradeBooked).ifElse(() => b.gradeMeasured, () => East.str`booked ${b.gradeBooked} · measured ${b.gradeMeasured}`), table: false },
            ]} />
        </Box>;
    }}</Reactive>),
});

export const allocationWording = example({
    description: "The kiln yard in all its own words (#1516): beside the nouns, `labels` takes what the board books (`booking`), a slot held with nothing booked in it (`reservation`, `reserved`), the legend's jobs, the hold and the Library's groups, each kept in its place and its look whatever it is called.",
    keywords: ["Allocation", "labels", "vocabulary", "booking", "reservation", "reserved", "hold", "groups", "Library", "Schedule.events", "Allocation.requests"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(kilnBookings));
        const entries = $.let(Data.bindPaged(kilnBookings));
        const byTime = $.let(Data.bindPaged(kilnBookings, { indexes: ["kiln_bookings_by_time"] }));
        const days = $.let(Record.bind(yardDays));
        // Every bay and kiln is the calculation scope; the narrowing only chooses which show.
        const yard = $.let(Data.bind(kilns));
        const loads = $.let(Data.bind(requests));
        const bays = $.let(Data.bind(yardBays));
        const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area"] }));
        const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationWording", {
            booking: { source: byTime, range: "at" },
            bays: { source: bayIndex, fields: { area: { label: "Area", hints: ["North", "South"] } } },
            kilns: { source: kilnIndex, fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] } } },
        }, {
            presets: [
                { id: "halls", name: "Halls", where: { kilns: { group: ["Hall A", "Hall B"] } } },
                { id: "small", name: "Compact and standard", where: { kilns: { group: ["Compact", "Standard"] } } },
                { id: "large", name: "Large and bulk", where: { kilns: { group: ["Large", "Bulk"] } } },
                { id: "north", name: "North bays, halls", where: { bays: { area: ["North"] }, kilns: { group: ["Hall A", "Hall B"] } } },
            ],
        }));
        const fit = $.let(Func.bind(yardFit));
        return <Box width="100%" height="900px"><Allocation id="allocationWording" title="Kiln loading" fit={fit} slice={{ slice }} inspector
            library={[Allocation.library.requests(), Allocation.library.resources()]} view={{ layout: "timeline", date: yardDay }}
            labels={{
                lane: "Bay", request: { one: "Delivery", other: "Deliveries" }, resource: "Kiln", quantity: "Vol",
                booking: { one: "Charge", other: "Charges" }, reservation: "Booking", reserved: "Booked", priorJob: "Last firing", nextJob: "Next firing", hold: "Dwell",
                groups: { overdue: "Late", ready: "Due soon", removed: "Taken off", allocated: "Charged", free: "Idle", loading: "Filling", busy: "Firing" },
            }}
            table={{ bands: [{ from: 0, label: "Night" }, { from: 6, label: "Day shift" }, { from: 18, label: "Evening" }] }}
            events={{ booking: Schedule.events(bookings, {
                name: "Charge", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                fields: { specMeasured: Schedule.field.text({ label: "Spec measured" }), instruction: Schedule.field.text({ label: "Loading instruction" }) },
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                    meta: k => some(East.str`${k.group} · ${East.Float.roundHalf(k.max)} m³`), note: k => k.note,
                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), {
                label: l => l.code, meta: l => some(East.str`${l.mill} · ${l.grade} · spec ${l.spec}`),
                quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                due: l => some(l.due), window: l => some({ from: l.from, to: l.to }),
                details: l => [{ label: "Settings", value: l.schedule }],
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            })}
            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" } })}
            columns={[
                { key: "spec", label: "Spec", text: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => b.specMeasured, () => East.str`booked ${b.specBooked} · measured ${b.specMeasured}`),
                    tone: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => none, () => some(variant("warning", null))) },
                { key: "grade", label: "Grade", text: b => b.gradeMeasured.startsWith(b.gradeBooked).ifElse(() => b.gradeMeasured, () => East.str`booked ${b.gradeBooked} · measured ${b.gradeMeasured}`), table: false },
            ]} />
        </Box>;
    }}</Reactive>),
});

export const allocationPublished = example({
    description: "A published day, Tue 4 May, its status the yard's own day issued: read-only under its banner; navigation, the narrowing, the focus, links and the inspector still work.",
    keywords: ["Allocation", "Schedule.periods", "Publish", "published", "readOnly", "Record.bind"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(kilnBookings));
        const entries = $.let(Data.bindPaged(kilnBookings));
        const byTime = $.let(Data.bindPaged(kilnBookings, { indexes: ["kiln_bookings_by_time"] }));
        const days = $.let(Record.bind(yardDays));
        // Every bay and kiln is the calculation scope; the narrowing only chooses which show.
        const yard = $.let(Data.bind(kilns));
        const loads = $.let(Data.bind(requests));
        const bays = $.let(Data.bind(yardBays));
        const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area"] }));
        const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationPublished", {
            booking: { source: byTime, range: "at" },
            bays: { source: bayIndex, fields: { area: { label: "Area", hints: ["North", "South"] } } },
            kilns: { source: kilnIndex, fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] } } },
        }, {
            presets: [
                { id: "halls", name: "Halls", where: { kilns: { group: ["Hall A", "Hall B"] } } },
                { id: "small", name: "Compact and standard", where: { kilns: { group: ["Compact", "Standard"] } } },
                { id: "large", name: "Large and bulk", where: { kilns: { group: ["Large", "Bulk"] } } },
                { id: "north", name: "North bays, halls", where: { bays: { area: ["North"] }, kilns: { group: ["Hall A", "Hall B"] } } },
            ],
        }));
        const fit = $.let(Func.bind(yardFit));
        return <Box width="100%" height="900px"><Allocation id="allocationPublished" title="Kiln loading" fit={fit} slice={{ slice }} inspector
            library={[Allocation.library.requests(), Allocation.library.resources()]} view={{ layout: "timeline", date: yardPublishedDay }}
            events={{ booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                fields: { specMeasured: Schedule.field.text({ label: "Spec measured" }), instruction: Schedule.field.text({ label: "Loading instruction" }) },
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                    meta: k => some(East.str`${k.group} · ${East.Float.roundHalf(k.max)} m³`), note: k => k.note,
                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), {
                label: l => l.code, meta: l => some(East.str`${l.mill} · ${l.grade} · spec ${l.spec}`),
                quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                due: l => some(l.due), window: l => some({ from: l.from, to: l.to }),
                details: l => [{ label: "Settings", value: l.schedule }],
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            })}
            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" } })}
            columns={[
                { key: "spec", label: "Spec", text: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => b.specMeasured, () => East.str`booked ${b.specBooked} · measured ${b.specMeasured}`),
                    tone: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => none, () => some(variant("warning", null))) },
                { key: "grade", label: "Grade", text: b => b.gradeMeasured.startsWith(b.gradeBooked).ifElse(() => b.gradeMeasured, () => East.str`booked ${b.gradeBooked} · measured ${b.gradeMeasured}`), table: false },
            ]} />
        </Box>;
    }}</Reactive>),
});

export const allocationWeekly = example({
    description: "The kiln yard publishing a week at a time (#1550): `periods` over the yard's weeks, `Schedule.periods(weeks, { every: \"week\", status })`, each row keyed by the first day of its week, which `week={{ start }}` names — Monday here, as by default. Publish writes the week holding the day in view, after Save; every day of a published week is read-only under its banner, and the picker marks each day with its week's status. The week of Mon 3 May is issued, the plan day's week a draft.",
    keywords: ["Allocation", "Schedule.periods", "every", "week", "week.start", "Publish", "published", "readOnly", "Record.bind"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(kilnBookings));
        const entries = $.let(Data.bindPaged(kilnBookings));
        const byTime = $.let(Data.bindPaged(kilnBookings, { indexes: ["kiln_bookings_by_time"] }));
        // What the board publishes: the yard's weeks, each through the record's patch door.
        const weeks = $.let(Record.bind(yardWeeks));
        // Every bay and kiln is the calculation scope; the narrowing only chooses which show.
        const yard = $.let(Data.bind(kilns));
        const loads = $.let(Data.bind(requests));
        const bays = $.let(Data.bind(yardBays));
        const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area"] }));
        const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationWeekly", {
            booking: { source: byTime, range: "at" },
            bays: { source: bayIndex, fields: { area: { label: "Area", hints: ["North", "South"] } } },
            kilns: { source: kilnIndex, fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] } } },
        }));
        const fit = $.let(Func.bind(yardFit));
        return <Box width="100%" height="900px"><Allocation id="allocationWeekly" title="Kiln loading" fit={fit} slice={{ slice }} inspector
            library={[Allocation.library.requests(), Allocation.library.resources()]} view={{ layout: "timeline", date: yardDay }} week={{ start: "monday" }}
            events={{ booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                fields: { specMeasured: Schedule.field.text({ label: "Spec measured" }), instruction: Schedule.field.text({ label: "Loading instruction" }) },
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                    meta: k => some(East.str`${k.group} · ${East.Float.roundHalf(k.max)} m³`), note: k => k.note,
                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), {
                label: l => l.code, meta: l => some(East.str`${l.mill} · ${l.grade} · spec ${l.spec}`),
                quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                due: l => some(l.due), window: l => some({ from: l.from, to: l.to }),
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            })}
            periods={Schedule.periods(weeks, { every: "week", status: { field: "state", draft: "draft", published: "issued" } })} />
        </Box>;
    }}</Reactive>),
});

export const allocationNoPublish = example({
    description: "The kiln yard with no `periods`: no status chip and no Publish; Save writes the day's bookings as drafts.",
    keywords: ["Allocation", "periods", "publish", "Save", "Schedule.events", "Record.bind"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(kilnBookings));
        const entries = $.let(Data.bindPaged(kilnBookings));
        const byTime = $.let(Data.bindPaged(kilnBookings, { indexes: ["kiln_bookings_by_time"] }));
        // Every bay and kiln is the calculation scope; the narrowing only chooses which show.
        const yard = $.let(Data.bind(kilns));
        const loads = $.let(Data.bind(requests));
        const bays = $.let(Data.bind(yardBays));
        const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area"] }));
        const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationNoPublish", {
            booking: { source: byTime, range: "at" },
            bays: { source: bayIndex, fields: { area: { label: "Area", hints: ["North", "South"] } } },
            kilns: { source: kilnIndex, fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] } } },
        }, {
            presets: [
                { id: "halls", name: "Halls", where: { kilns: { group: ["Hall A", "Hall B"] } } },
                { id: "small", name: "Compact and standard", where: { kilns: { group: ["Compact", "Standard"] } } },
                { id: "large", name: "Large and bulk", where: { kilns: { group: ["Large", "Bulk"] } } },
                { id: "north", name: "North bays, halls", where: { bays: { area: ["North"] }, kilns: { group: ["Hall A", "Hall B"] } } },
            ],
        }));
        const fit = $.let(Func.bind(yardFit));
        return <Box width="100%" height="900px"><Allocation id="allocationNoPublish" title="Kiln loading" fit={fit} slice={{ slice }} inspector
            library={[Allocation.library.requests(), Allocation.library.resources()]} view={{ layout: "timeline", date: yardDay }}
            events={{ booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                fields: { specMeasured: Schedule.field.text({ label: "Spec measured" }), instruction: Schedule.field.text({ label: "Loading instruction" }) },
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                    meta: k => some(East.str`${k.group} · ${East.Float.roundHalf(k.max)} m³`), note: k => k.note,
                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), {
                label: l => l.code, meta: l => some(East.str`${l.mill} · ${l.grade} · spec ${l.spec}`),
                quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                due: l => some(l.due), window: l => some({ from: l.from, to: l.to }),
                details: l => [{ label: "Settings", value: l.schedule }],
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            })}
            columns={[
                { key: "spec", label: "Spec", text: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => b.specMeasured, () => East.str`booked ${b.specBooked} · measured ${b.specMeasured}`),
                    tone: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => none, () => some(variant("warning", null))) },
                { key: "grade", label: "Grade", text: b => b.gradeMeasured.startsWith(b.gradeBooked).ifElse(() => b.gradeMeasured, () => East.str`booked ${b.gradeBooked} · measured ${b.gradeMeasured}`), table: false },
            ]} />
        </Box>;
    }}</Reactive>),
});

export const allocationSplit = example({
    description: "Loads split across kilns on Wed 12 May: each booking's allocations on their kilns, one load with 4 m³ unallocated and its Partly allocated issue, and a link to each allocation.",
    keywords: ["Allocation", "split", "allocations", "unallocated", "Find a fit", "links", "Schedule.events"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(kilnBookings));
        const entries = $.let(Data.bindPaged(kilnBookings));
        const byTime = $.let(Data.bindPaged(kilnBookings, { indexes: ["kiln_bookings_by_time"] }));
        const days = $.let(Record.bind(yardDays));
        // Every bay and kiln is the calculation scope; the narrowing only chooses which show.
        const yard = $.let(Data.bind(kilns));
        const loads = $.let(Data.bind(requests));
        const bays = $.let(Data.bind(yardBays));
        const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area"] }));
        const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationSplit", {
            booking: { source: byTime, range: "at" },
            bays: { source: bayIndex, fields: { area: { label: "Area", hints: ["North", "South"] } } },
            kilns: { source: kilnIndex, fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] } } },
        }, {
            presets: [
                { id: "halls", name: "Halls", where: { kilns: { group: ["Hall A", "Hall B"] } } },
                { id: "small", name: "Compact and standard", where: { kilns: { group: ["Compact", "Standard"] } } },
                { id: "large", name: "Large and bulk", where: { kilns: { group: ["Large", "Bulk"] } } },
                { id: "north", name: "North bays, halls", where: { bays: { area: ["North"] }, kilns: { group: ["Hall A", "Hall B"] } } },
            ],
        }));
        const fit = $.let(Func.bind(yardFit));
        return <Box width="100%" height="900px"><Allocation id="allocationSplit" title="Kiln loading" fit={fit} slice={{ slice }} inspector
            library={[Allocation.library.requests(), Allocation.library.resources()]} view={{ layout: "timeline", date: yardSplitDay }}
            events={{ booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                fields: { specMeasured: Schedule.field.text({ label: "Spec measured" }), instruction: Schedule.field.text({ label: "Loading instruction" }) },
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                    meta: k => some(East.str`${k.group} · ${East.Float.roundHalf(k.max)} m³`), note: k => k.note,
                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), {
                label: l => l.code, meta: l => some(East.str`${l.mill} · ${l.grade} · spec ${l.spec}`),
                quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                due: l => some(l.due), window: l => some({ from: l.from, to: l.to }),
                details: l => [{ label: "Settings", value: l.schedule }],
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            })}
            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" } })}
            columns={[
                { key: "spec", label: "Spec", text: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => b.specMeasured, () => East.str`booked ${b.specBooked} · measured ${b.specMeasured}`),
                    tone: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => none, () => some(variant("warning", null))) },
                { key: "grade", label: "Grade", text: b => b.gradeMeasured.startsWith(b.gradeBooked).ifElse(() => b.gradeMeasured, () => East.str`booked ${b.gradeBooked} · measured ${b.gradeMeasured}`), table: false },
            ]} />
        </Box>;
    }}</Reactive>),
});

export const allocationWindowed = example({
    description: "Two years of bookings read a day at a time through the slice's booking source — an interval index over their times, its range the board's own navigation — and the plan's days by key: only the active day and the open picker's month are requested, never a record whole.",
    keywords: ["Allocation", "Schedule.events", "Schedule.periods", "Slice.bindRecords", "Data.bindPaged", "indexes", "interval", "history", "entries", "BuilderFrame", "Save", "Publish"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(kilnBookingHistory));
        const entries = $.let(Data.bindPaged(kilnBookingHistory));
        const byTime = $.let(Data.bindPaged(kilnBookingHistory, { indexes: ["kiln_booking_history_by_time"] }));
        // The days of the plan read by key: the day, and the open picker's month.
        const days = $.let(Record.bind(yardDayHistory));
        const dayEntries = $.let(Data.bindPaged(yardDayHistory));
        // Every bay and kiln is the calculation scope; the narrowing only chooses which show.
        const yard = $.let(Data.bind(kilns));
        const loads = $.let(Data.bind(requests));
        const bays = $.let(Data.bind(yardBays));
        const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area"] }));
        const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationWindowed", {
            // The day's bookings: the board's navigation writes the range.
            booking: { source: byTime, range: "at" },
            bays: { source: bayIndex, fields: { area: { label: "Area", hints: ["North", "South"] } } },
            kilns: { source: kilnIndex, fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] } } },
        }, {
            presets: [
                { id: "halls", name: "Halls", where: { kilns: { group: ["Hall A", "Hall B"] } } },
                { id: "small", name: "Compact and standard", where: { kilns: { group: ["Compact", "Standard"] } } },
                { id: "large", name: "Large and bulk", where: { kilns: { group: ["Large", "Bulk"] } } },
                { id: "north", name: "North bays, halls", where: { bays: { area: ["North"] }, kilns: { group: ["Hall A", "Hall B"] } } },
            ],
        }));
        const fit = $.let(Func.bind(yardHistoryFit));
        return <Box width="100%" height="900px"><Allocation id="allocationWindowed" title="Kiln loading" fit={fit} slice={{ slice }} inspector
            library={[Allocation.library.requests(), Allocation.library.resources()]} view={{ layout: "timeline", date: yardDay }}
            events={{ booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                fields: { specMeasured: Schedule.field.text({ label: "Spec measured" }), instruction: Schedule.field.text({ label: "Loading instruction" }) },
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                    meta: k => some(East.str`${k.group} · ${East.Float.roundHalf(k.max)} m³`), note: k => k.note,
                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), {
                label: l => l.code, meta: l => some(East.str`${l.mill} · ${l.grade} · spec ${l.spec}`),
                quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                due: l => some(l.due), window: l => some({ from: l.from, to: l.to }),
                details: l => [{ label: "Settings", value: l.schedule }],
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            })}
            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" }, entries: dayEntries })}
            columns={[
                { key: "spec", label: "Spec", text: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => b.specMeasured, () => East.str`booked ${b.specBooked} · measured ${b.specMeasured}`),
                    tone: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => none, () => some(variant("warning", null))) },
                { key: "grade", label: "Grade", text: b => b.gradeMeasured.startsWith(b.gradeBooked).ifElse(() => b.gradeMeasured, () => East.str`booked ${b.gradeBooked} · measured ${b.gradeMeasured}`), table: false },
            ]} />
        </Box>;
    }}</Reactive>),
});

export const allocationMobile = example({
    description: "The kiln yard in a 390px container: one panel at a time, the bays or the kilns, under a strip that names both. Nothing is dragged: a load picked in the Library is booked by a press on a free hour, and a booking's Details put it on a kiln, split it, unlink it or send it back to the requests.",
    keywords: ["Allocation", "mobile", "narrow", "phone", "one panel at a time", "Schedule.events", "Record.bind"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(kilnBookings));
        const entries = $.let(Data.bindPaged(kilnBookings));
        const byTime = $.let(Data.bindPaged(kilnBookings, { indexes: ["kiln_bookings_by_time"] }));
        const days = $.let(Record.bind(yardDays));
        // Every bay and kiln is the calculation scope; the narrowing only chooses which show.
        const yard = $.let(Data.bind(kilns));
        const loads = $.let(Data.bind(requests));
        const bays = $.let(Data.bind(yardBays));
        const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area"] }));
        const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationMobile", {
            booking: { source: byTime, range: "at" },
            bays: { source: bayIndex, fields: { area: { label: "Area", hints: ["North", "South"] } } },
            kilns: { source: kilnIndex, fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] } } },
        }, {
            presets: [
                { id: "halls", name: "Halls", where: { kilns: { group: ["Hall A", "Hall B"] } } },
                { id: "small", name: "Compact and standard", where: { kilns: { group: ["Compact", "Standard"] } } },
                { id: "large", name: "Large and bulk", where: { kilns: { group: ["Large", "Bulk"] } } },
                { id: "north", name: "North bays, halls", where: { bays: { area: ["North"] }, kilns: { group: ["Hall A", "Hall B"] } } },
            ],
        }));
        const fit = $.let(Func.bind(yardFit));
        return <Box width="100%" maxWidth="390px" height="760px"><Allocation id="allocationMobile" title="Kiln loading" fit={fit} slice={{ slice }} inspector
            library={[Allocation.library.requests(), Allocation.library.resources()]} view={{ layout: "timeline", date: yardDay }}
            events={{ booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                fields: { specMeasured: Schedule.field.text({ label: "Spec measured" }), instruction: Schedule.field.text({ label: "Loading instruction" }) },
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                    meta: k => some(East.str`${k.group} · ${East.Float.roundHalf(k.max)} m³`), note: k => k.note,
                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), {
                label: l => l.code, meta: l => some(East.str`${l.mill} · ${l.grade} · spec ${l.spec}`),
                quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                due: l => some(l.due), window: l => some({ from: l.from, to: l.to }),
                details: l => [{ label: "Settings", value: l.schedule }],
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            })}
            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" } })}
            columns={[
                { key: "spec", label: "Spec", text: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => b.specMeasured, () => East.str`booked ${b.specBooked} · measured ${b.specMeasured}`),
                    tone: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => none, () => some(variant("warning", null))) },
                { key: "grade", label: "Grade", text: b => b.gradeMeasured.startsWith(b.gradeBooked).ifElse(() => b.gradeMeasured, () => East.str`booked ${b.gradeBooked} · measured ${b.gradeMeasured}`), table: false },
            ]} />
        </Box>;
    }}</Reactive>),
});

export const allocationCustomBooking = example({
    description: "The booking kind's own inspector: the yard's typed booking form — its m³ and its loading instruction, each change the booking written back whole — in place of the built-in quantity field and the row's other fields.",
    keywords: ["Allocation", "Schedule.events", "inspector", "booking", "Field", "typed form"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(kilnBookings));
        const entries = $.let(Data.bindPaged(kilnBookings));
        const byTime = $.let(Data.bindPaged(kilnBookings, { indexes: ["kiln_bookings_by_time"] }));
        const days = $.let(Record.bind(yardDays));
        // Every bay and kiln is the calculation scope; the narrowing only chooses which show.
        const yard = $.let(Data.bind(kilns));
        const loads = $.let(Data.bind(requests));
        const bays = $.let(Data.bind(yardBays));
        const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area"] }));
        const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationCustomBooking", {
            booking: { source: byTime, range: "at" },
            bays: { source: bayIndex, fields: { area: { label: "Area", hints: ["North", "South"] } } },
            kilns: { source: kilnIndex, fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] } } },
        }, {
            presets: [
                { id: "halls", name: "Halls", where: { kilns: { group: ["Hall A", "Hall B"] } } },
                { id: "small", name: "Compact and standard", where: { kilns: { group: ["Compact", "Standard"] } } },
                { id: "large", name: "Large and bulk", where: { kilns: { group: ["Large", "Bulk"] } } },
                { id: "north", name: "North bays, halls", where: { bays: { area: ["North"] }, kilns: { group: ["Hall A", "Hall B"] } } },
            ],
        }));
        const fit = $.let(Func.bind(yardFit));
        // The booking's own form: its m³ and its loading instruction, each change the booking written back whole.
        const bookingForm = $.const(East.function([KilnBooking, FunctionType([KilnBooking], NullType)], UIComponentType, (_$2, row, update) =>
            <VStack>
                <Field.FloatInput label="Quantity" value={row.m3} min={0} step={1} onChange={(_$3, m3) => update({ bay: row.bay, at: row.at, load: row.load,
                    m3, spec: row.spec, dryFor: row.dryFor, kilns: row.kilns, specBooked: row.specBooked, specMeasured: row.specMeasured,
                    gradeBooked: row.gradeBooked, gradeMeasured: row.gradeMeasured, instruction: row.instruction })} />
                <Field.StringInput label="Loading instruction" value={row.instruction.unwrap("some", () => "")} onChange={(_$3, text) => update({ bay: row.bay,
                    at: row.at, load: row.load, m3: row.m3, spec: row.spec, dryFor: row.dryFor, kilns: row.kilns, specBooked: row.specBooked,
                    specMeasured: row.specMeasured, gradeBooked: row.gradeBooked, gradeMeasured: row.gradeMeasured,
                    instruction: East.equal(text, "").ifElse(() => none, () => some(text)) })} />
            </VStack>));
        return <Box width="100%" height="900px"><Allocation id="allocationCustomBooking" title="Kiln loading" fit={fit} slice={{ slice }} inspector
            library={[Allocation.library.requests(), Allocation.library.resources()]} view={{ layout: "timeline", date: yardDay }}
            events={{ booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                inspector: bookingForm,
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                    meta: k => some(East.str`${k.group} · ${East.Float.roundHalf(k.max)} m³`), note: k => k.note,
                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), {
                label: l => l.code, meta: l => some(East.str`${l.mill} · ${l.grade} · spec ${l.spec}`),
                quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                due: l => some(l.due), window: l => some({ from: l.from, to: l.to }),
                details: l => [{ label: "Settings", value: l.schedule }],
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            })}
            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" } })}
            columns={[
                { key: "spec", label: "Spec", text: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => b.specMeasured, () => East.str`booked ${b.specBooked} · measured ${b.specMeasured}`),
                    tone: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => none, () => some(variant("warning", null))) },
                { key: "grade", label: "Grade", text: b => b.gradeMeasured.startsWith(b.gradeBooked).ifElse(() => b.gradeMeasured, () => East.str`booked ${b.gradeBooked} · measured ${b.gradeMeasured}`), table: false },
            ]} />
        </Box>;
    }}</Reactive>),
});

export const allocationFitRule = example({
    description: "The ready-made fit with one yard rule over it, as an e3.function (#1624): a bulk kiln takes no load under 20 m³, so LD-2235 (8 m³) fits K-305 alone. The function is asked the day and the question — Allocation.Types.FitRequest(), no row — and reads the day's bookings through their interval index, the board's unsaved bookings laid over them (drafts: [kilnBookings]), and the kilns and the loads from the yard's own records, making of them an Allocation.Types.FitContext() for Allocation.answer().",
    keywords: ["Allocation", "fit", "e3.function", "e3.index", "drafts", "Func.bind", "Allocation.fit", "Allocation.answer", "Allocation.Types.FitRequest", "Allocation.Types.FitContext", "rule"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(kilnBookings));
        const entries = $.let(Data.bindPaged(kilnBookings));
        const byTime = $.let(Data.bindPaged(kilnBookings, { indexes: ["kiln_bookings_by_time"] }));
        const days = $.let(Record.bind(yardDays));
        // Every bay and kiln is the calculation scope; the narrowing only chooses which show.
        const yard = $.let(Data.bind(kilns));
        const loads = $.let(Data.bind(requests));
        const bays = $.let(Data.bind(yardBays));
        const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area"] }));
        const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationFitRule", {
            booking: { source: byTime, range: "at" },
            bays: { source: bayIndex, fields: { area: { label: "Area", hints: ["North", "South"] } } },
            kilns: { source: kilnIndex, fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] } } },
        }, {
            presets: [
                { id: "halls", name: "Halls", where: { kilns: { group: ["Hall A", "Hall B"] } } },
                { id: "small", name: "Compact and standard", where: { kilns: { group: ["Compact", "Standard"] } } },
                { id: "large", name: "Large and bulk", where: { kilns: { group: ["Large", "Bulk"] } } },
                { id: "north", name: "North bays, halls", where: { bays: { area: ["North"] }, kilns: { group: ["Hall A", "Hall B"] } } },
            ],
        }));
        const fit = $.let(Func.bind(bulkFit));
        return <Box width="100%" height="900px"><Allocation id="allocationFitRule" title="Kiln loading" fit={fit} slice={{ slice }} inspector
            library={[Allocation.library.requests(), Allocation.library.resources()]} view={{ layout: "timeline", date: yardDay }}
            events={{ booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                fields: { specMeasured: Schedule.field.text({ label: "Spec measured" }), instruction: Schedule.field.text({ label: "Loading instruction" }) },
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                    meta: k => some(East.str`${k.group} · ${East.Float.roundHalf(k.max)} m³`), note: k => k.note,
                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), {
                label: l => l.code, meta: l => some(East.str`${l.mill} · ${l.grade} · spec ${l.spec}`),
                quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                due: l => some(l.due), window: l => some({ from: l.from, to: l.to }),
                details: l => [{ label: "Settings", value: l.schedule }],
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            })}
            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" } })}
            columns={[
                { key: "spec", label: "Spec", text: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => b.specMeasured, () => East.str`booked ${b.specBooked} · measured ${b.specMeasured}`),
                    tone: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => none, () => some(variant("warning", null))) },
                { key: "grade", label: "Grade", text: b => b.gradeMeasured.startsWith(b.gradeBooked).ifElse(() => b.gradeMeasured, () => East.str`booked ${b.gradeBooked} · measured ${b.gradeMeasured}`), table: false },
            ]} />
        </Box>;
    }}</Reactive>),
});

/** The bookings the conflicts example edits, in a record of their own, so no other example's edits meet them. */
export const conflictBookings = e3.record("kiln_conflict_bookings", DictType(StringType, MinimalBooking), {
    initial: yardMinimalBookingRows,
    indexes: (index) => ({
        kiln_conflict_bookings_by_time: index.interval({ from: "at", to: "at" }),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
        // Someone else's save: every booking a quarter hour later, and 1 m³ more on each of its kilns, its m³ with them.
        elsewhere: mutation.reduce(East.function([DictType(StringType, MinimalBooking)], DictType(StringType, MinimalBooking), (_$, bookings) =>
            bookings.map((_$2, booking) => ({
                bay: booking.bay, at: booking.at.addMinutes(15n), load: booking.load,
                m3: booking.m3.add(booking.kilns.size().toFloat()),
                kilns: booking.kilns.map((_$3, share) => share.add(1.0)),
                dryFor: booking.dryFor,
            })))),
    }),
});
/** Their fit: the smallest board's rules over these bookings, read through their own index. */
export const conflictFit = e3.function("yard_conflict_fit", {
    inputs: [e3.index(conflictBookings.indexes.kiln_conflict_bookings_by_time), conflictBookings, kilns, requests],
    drafts: [conflictBookings],
    args: [Allocation.Types.FitRequest()],
    output: Allocation.Types.FitResult(),
}, ($, bookingsByTime, bookings, kilnRows, loadRows, request) => {
    const roles = $.const(minimalBookingRoles);
    const day = $.let(new Map(), DayBookings);
    bookingsByTime.overlapping({ from: request.day, to: request.day.addDays(1n) }).each($, ($2, _carried, key) => { $2(day.insert(key, roles(bookings.get(key)))); });
    const answer = $.const(minimalAnswer);
    return answer(day, kilnRows, loadRows, request);
});

/**
 * Your edits meeting someone else's save, in one window: edit, then press
 * Someone else saves, which saves another person's change to the same bookings —
 * every booking a quarter hour later, and 1 m³ more on each of its kilns. A booking you
 * moved is a conflict on its time; a booking's m³ you changed is one card, its
 * split across kilns going with it. Each press saves their change again.
 */
export const allocationConflicts = example({
    description: "Your edits meeting someone else's save, in one window — move a booking or change its m³ in the panel, then press Someone else saves, which saves another person's change to the same bookings (every booking a quarter hour later, 1 m³ more on each of its kilns), so yours conflict and wait to be chosen, an m³ and its split across kilns one card",
    keywords: ["Allocation", "conflict", "conflicts", "someone else", "Choose", "quantity", "split", "Schedule.events", "Record.bind", "mutate", "Button", "inspector", "Save"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(conflictBookings, ["patch"]));
        const others = $.let(Record.bind(conflictBookings, ["elsewhere"]));
        const theirs = $.const(East.function([], NullType, ($) => { $(others.mutate.elsewhere()); }));
        const loads = $.let(Data.bind(requests));
        const yard = $.let(Data.bind(kilns));
        const bays = $.let(Data.bind(yardBays));
        const fit = $.let(Func.bind(conflictFit));
        return <VStack gap="3" align="stretch">
            <HStack gap="3">
                <Button variant="outline" onClick={theirs} loading={others.mutate.pending()}>Someone else saves</Button>
                <Text color="fg.muted">Their change: every booking a quarter hour later, 1 m³ more on each of its kilns</Text>
            </HStack>
            <Box width="100%" height="760px"><Allocation id="allocationConflicts" fit={fit} inspector view={{ date: yardDay }}
                events={{ booking: Schedule.events(bookings, {
                    name: "Booking", icon: "box",
                    at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                    quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
                }) }}
                resources={{
                    bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                    kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max, jobs: k => k.charges }),
                }}
                requests={Allocation.requests(loads.read(), { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays) })} />
            </Box>
        </VStack>;
    }}</Reactive>),
});

/** The smallest board's bookings again, read a day at a time through the slice, for the board over its mills' delivery schedule (#1551). */
export const kilnScheduledBookings = e3.record("kiln_scheduled_bookings", DictType(StringType, MinimalBooking), {
    initial: yardMinimalBookingRows,
    indexes: (index) => ({
        kiln_scheduled_bookings_by_time: index.interval({ from: "at", to: "at" }),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});
/** Their fit: the smallest board's rules over these bookings, read through their own index. */
export const scheduledFit = e3.function("yard_scheduled_fit", {
    inputs: [e3.index(kilnScheduledBookings.indexes.kiln_scheduled_bookings_by_time), kilnScheduledBookings, kilns, requests],
    drafts: [kilnScheduledBookings],
    args: [Allocation.Types.FitRequest()],
    output: Allocation.Types.FitResult(),
}, ($, bookingsByTime, bookings, kilnRows, loadRows, request) => {
    const roles = $.const(minimalBookingRoles);
    const day = $.let(new Map(), DayBookings);
    bookingsByTime.overlapping({ from: request.day, to: request.day.addDays(1n) }).each($, ($2, _carried, key) => { $2(day.insert(key, roles(bookings.get(key)))); });
    const answer = $.const(minimalAnswer);
    return answer(day, kilnRows, loadRows, request);
});
/** The mills' delivery schedule (#1551): each load's bay and hour, by load, read through an interval index over the hour — what the board's check reads beside its bookings. */
export const yardDeliveries = e3.record("yard_deliveries", DictType(StringType, Delivery), {
    initial: yardDeliveryRows,
    indexes: (index) => ({
        yard_deliveries_by_time: index.interval({ from: "from", to: "to" }),
    }),
    mutations: (mutation) => ({
        // The schedule's patch door: the mills' change, as the renderer's tests on e3 commit it.
        patch: mutation.patch(),
    }),
});

export const allocationDeliveries = example({
    description: "A board over its mills' delivery schedule (#1551): a second record of the yard's, bound as the slice's `reference` source — a paged read through an interval index over each delivery's hour, `range: \"from\"` — which nothing draws and the rail offers no field of. The board writes its day into it as into the bookings' source, and the check, from Allocation.Types.CheckContext(MinimalBooking, Delivery), is given that day's deliveries by load as `reference`: it flags a booking booked off its load's bay or hour, a booking whose load the day's schedule delivers none of, and a delivery the day has no booking of. Step to Wed 12 May and LD-2214, moved there, is the delivery to book.",
    keywords: ["Allocation", "check", "reference", "Allocation.Types.CheckContext", "Allocation.Types.Issue", "delivery schedule", "two records", "Slice.bindRecords", "Data.bindPaged", "interval", "indexes", "Schedule.events", "Allocation.requests"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(kilnScheduledBookings));
        const entries = $.let(Data.bindPaged(kilnScheduledBookings));
        const byTime = $.let(Data.bindPaged(kilnScheduledBookings, { indexes: ["kiln_scheduled_bookings_by_time"] }));
        // The mills' schedule, read a day at a time through its interval index: the check's reference, never the record whole.
        const schedule = $.let(Data.bindPaged(yardDeliveries, { indexes: ["yard_deliveries_by_time"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationDeliveries", {
            booking: { source: byTime, range: "at" },
            reference: { source: schedule, range: "from" },
        }));
        const loads = $.let(Data.bind(requests));
        const yard = $.let(Data.bind(kilns));
        const bays = $.let(Data.bind(yardBays));
        const fit = $.let(Func.bind(scheduledFit));
        // The yard's check over its bookings and the day's deliveries: each flagged, never refused.
        const check = $.const(East.function([Allocation.Types.CheckContext(MinimalBooking, Delivery)], ArrayType(Allocation.Types.Issue), ($2, cx) => {
            const issues = $2.let([], ArrayType(Allocation.Types.Issue));
            const booked = $2.let(new Set([]), SetType(StringType));
            $2.for(cx.plan.bookings, ($3, booking, id) => {
                $3.match(booking.request, { some: ($4, code) => {
                    $4(booked.tryInsert(code));
                    $4.if(cx.reference.has(code).not(), ($5) => {
                        $5(issues.pushLast({ kind: variant("custom", "No delivery on the day"), tone: variant("warning", null),
                            title: East.str`${code} · booking ${id}`, detail: East.str`The mills' schedule delivers ${code} on another day`,
                            booking: some(id), resource: none, flag: some("no delivery"), fix: none }));
                    }).else(($5) => {
                        const delivery = $5.const(cx.reference.get(code));
                        $5.if(East.notEqual(delivery.bay, booking.lane).or(() => East.less(booking.at, delivery.from)).or(() => East.greaterEqual(booking.at, delivery.to)), ($6) => {
                            $6(issues.pushLast({ kind: variant("custom", "Delivery moved"), tone: variant("warning", null),
                                title: East.str`${code} · booking ${id}`,
                                detail: East.str`Delivered to ${delivery.bay} at ${delivery.from.printFormatted("HH:mm")} now · booked ${booking.lane} ${booking.at.printFormatted("HH:mm")}`,
                                booking: some(id), resource: none, flag: some("≠ delivery"), fix: none }));
                        });
                    });
                } });
            });
            // The day's deliveries with no booking: the reference holds the rows overlapping the day, so a delivery starting the day before is left to it.
            const next = $2.const(cx.day.addDays(1n));
            $2.for(cx.reference, ($3, delivery, code) => {
                $3.if(booked.has(code).not().and(() => East.greaterEqual(delivery.from, cx.day)).and(() => East.less(delivery.from, next)), ($4) => {
                    $4(issues.pushLast({ kind: variant("custom", "Delivery not booked"), tone: variant("warning", null),
                        title: code, detail: East.str`Delivered to ${delivery.bay} at ${delivery.from.printFormatted("HH:mm")}`,
                        booking: none, resource: none, flag: none, fix: none }));
                });
            });
            return issues;
        }));
        return <Box width="100%" height="760px"><Allocation id="allocationDeliveries" fit={fit} check={check} slice={{ slice }} inspector view={{ date: yardDay }}
            events={{ booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max, jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays) })} />
        </Box>;
    }}</Reactive>),
});

export const allocationNoSearchRecords = example({
    description: "The kiln yard's Table with Search Records left out of its toolbar (#1885): `searchRecords={false}`, so the yard's bookings are found through the rail alone — the bays' area or cover, the kilns' group, max or name, the loads' spec. The box is gone at every width, a phone's included, nothing of it is asked of e3, and every other item of the toolbar stands where it stands when the bookings cannot be searched. Left out, `searchRecords` is on; an expression the app's data drives may say it.",
    keywords: ["Allocation", "searchRecords", "Search Records", "key search", "search bookings by key", "toolbar", "leave out", "hide", "Slice.bindRecords", "rail", "Table"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(kilnBookings));
        const entries = $.let(Data.bindPaged(kilnBookings));
        const byTime = $.let(Data.bindPaged(kilnBookings, { indexes: ["kiln_bookings_by_time"] }));
        const days = $.let(Record.bind(yardDays));
        // Every bay, kiln and load is the calculation scope; the narrowing only chooses which show.
        const yard = $.let(Data.bind(kilns));
        const loads = $.let(Data.bind(requests));
        const bays = $.let(Data.bind(yardBays));
        const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area", "yard_bays_by_cover"] }));
        const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group_max", "kilns_by_name"] }));
        const loadIndex = $.let(Data.bindPaged(requests, { indexes: ["requests_by_spec"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationNoSearchRecords", {
            booking: { source: byTime, range: "at" },
            bays: { source: bayIndex, icon: { prefix: "fas", name: "warehouse" },
                fields: { area: { label: "Area", hints: ["North", "South"] }, cover: { label: "Cover", hints: ["Covered", "Open"] } } },
            kilns: { source: kilnIndex, icon: { prefix: "fas", name: "fire" },
                fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] }, max: { label: "Max m³" }, name: { label: "Name" } } },
            requests: { source: loadIndex, icon: { prefix: "fas", name: "truck" }, fields: { spec: { label: "Spec", hints: ["MC08", "MC10", "MC12", "MC14", "MC16", "MC18", "MC20", "MC22"] } } },
        }, {
            presets: [
                { id: "halls", name: "Halls", where: { kilns: { group: ["Hall A", "Hall B"] } } },
                { id: "small", name: "Compact and standard", where: { kilns: { group: ["Compact", "Standard"] } } },
                { id: "large", name: "Large and bulk", where: { kilns: { group: ["Large", "Bulk"] } } },
                { id: "north", name: "North bays, halls", where: { bays: { area: ["North"] }, kilns: { group: ["Hall A", "Hall B"] } } },
            ],
        }));
        const fit = $.let(Func.bind(yardFit));
        return <Box width="100%" height="900px"><Allocation id="allocationNoSearchRecords" title="Kiln loading" fit={fit} slice={{ slice }} inspector
            // No Search Records in the toolbar: the rail alone finds the yard's bookings.
            searchRecords={false}
            library={[Allocation.library.requests(), Allocation.library.resources()]} view={{ layout: "table", date: yardDay }}
            events={{ booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                fields: { specMeasured: Schedule.field.text({ label: "Spec measured" }), instruction: Schedule.field.text({ label: "Loading instruction" }) },
            }) }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                    meta: k => some(East.str`${k.group} · ${East.Float.roundHalf(k.max)} m³`), note: k => k.note,
                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
            }}
            requests={Allocation.requests(loads.read(), {
                label: l => l.code, meta: l => some(East.str`${l.mill} · ${l.grade} · spec ${l.spec}`),
                quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                due: l => some(l.due), window: l => some({ from: l.from, to: l.to }),
                details: l => [{ label: "Settings", value: l.schedule }],
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            })}
            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" } })}
            columns={[
                { key: "spec", label: "Spec", text: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => b.specMeasured, () => East.str`booked ${b.specBooked} · measured ${b.specMeasured}`),
                    tone: b => East.equal(b.specBooked, b.specMeasured).ifElse(() => none, () => some(variant("warning", null))) },
                { key: "grade", label: "Grade", text: b => b.gradeMeasured.startsWith(b.gradeBooked).ifElse(() => b.gradeMeasured, () => East.str`booked ${b.gradeBooked} · measured ${b.gradeMeasured}`), table: false },
            ]} />
        </Box>;
    }}</Reactive>),
});

export const allocationPanels = example({
    description: "A board of linked panels over a warehouse's own records: its bays, its shelves and its lines side by side, joined by links. Deliveries are booked into bays and land on shelves, runs are booked into lines and drawn from them, each kind with its own requests, fit, columns and nouns by its slot; and each shelf shows its stock over time, worked out from what it was last counted at. A bay's panel runs down in half hours, the shelves' across in 4 hour bins, or days in a week or a month. The fit, on e3, judges a placement by what the shelf has and is left with (Allocation.stock.answer). Over each panel's rows is a summary of the app's own (panels[].summary), an East function from Allocation.Types.SummaryContext to Allocation.Types.Summary: a stacked bar by aisle for each bin of the shelves' panel, against all the shelves take, ringed where any one shelf is over; and for each bay and line, what it moves in the day. It folds to one thin row with the peak in words. Its days are published one at a time. It opens on the bays; the other panels fold to rails.",
    keywords: ["Allocation", "panels", "linked panels", "stock", "Allocation.stock", "Allocation.Types.StockFitRequest", "lands", "flow", "period", "viewPeriods", "open", "request.of", "several kinds", "summary", "stacked bars", "capacity", "legend", "stages", "Allocation.Types.SummaryContext", "Allocation.Types.Summary", "labels.kinds", "Schedule.events", "Schedule.resources", "Allocation.requests", "duration", "start", "end", "Func.bind", "e3.function", "drafts", "Schedule.periods", "Publish"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const ins = $.let(Record.bind(warehouseDeliveries));
        const outs = $.let(Record.bind(warehouseRuns));
        const orders = $.let(Data.bind(warehouseOrders));
        const pulls = $.let(Data.bind(warehousePulls));
        const shelves = $.let(Data.bind(warehouseShelves));
        const bays = $.let(Data.bind(warehouseBays));
        const lines = $.let(Data.bind(warehouseLines));
        const days = $.let(Record.bind(warehouseDays));
        // What the records book, whichever day: the board reads the days it shows, and offers none of these again.
        const booked = $.let(Data.bind(warehouseDeliveries));
        const drawn = $.let(Data.bind(warehouseRuns));
        const ordered = $.let(booked.read().toSet((_$, b) => b.order.unwrap("some", () => "")));
        const pulled = $.let(drawn.read().toSet((_$, b) => b.order.unwrap("some", () => "")));
        // One function judges both kinds: it is told which it is asked about.
        const fit = $.let(Func.bind(warehouseShelfFit));
        return <Box width="100%" height="760px"><Allocation id="allocationPanels" title="Warehouse day" inspector
            panels={[
                { of: "bays", every: variant("minutes", 30), hours: { from: 6, to: 15 }, summary: { title: "Load", of: warehouseBayLoad, stages: warehouseAisles, legend: "By aisle" } },
                { of: "shelves", every: { day: variant("hours", 4) }, summary: { title: "Stock by aisle", of: warehouseStockByAisle, stages: warehouseAisles, legend: "By aisle" } },
                { of: "lines", every: variant("hours", 1), hours: { from: 6, to: 22 }, summary: { title: "Load", of: warehouseLineLoad, stages: warehouseAisles, legend: "By aisle" } },
            ]}
            view={{ layout: "timeline", date: warehouseDay, period: "day", open: ["bays"] }}
            events={{
                deliveries: Schedule.events(ins, {
                    name: "Delivery", icon: "box", start: "start", end: "end",
                    resource: { field: "lane", of: "bays" }, request: { field: "order", of: "orders" },
                    quantity: { field: "pallets", unit: "pal" }, allocations: { field: "shelves", of: "shelves", lands: "lands" },
                }),
                runs: Schedule.events(outs, {
                    name: "Run", icon: "play", start: "start", end: "end",
                    resource: { field: "lane", of: "lines" }, request: { field: "order", of: "pulls" },
                    quantity: { field: "pallets", unit: "pal" }, allocations: { field: "shelves", of: "shelves", flow: "out" },
                }),
            }}
            resources={{
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "truck-ramp-box", label: b => b.name }),
                shelves: Schedule.resources(shelves.read(), {
                    name: "Shelves", icon: "boxes-stacked", label: s => s.name, meta: s => some(s.aisle),
                    min: _s => 0.0, max: s => s.max, stock: s => ({ at: s.countedAt, quantity: s.counted }),
                }),
                lines: Schedule.resources(lines.read(), { name: "Lines", icon: "industry", label: l => l.name }),
            }}
            requests={{
                orders: Allocation.requests(orders.read(), {
                    label: o => o.code, quantity: o => o.pallets, duration: o => variant("hours", o.hours), meta: o => some(o.goods), due: o => some(o.due),
                    booked: (_o, code) => ordered.has(code), values: _o => ({ note: none }),
                }),
                pulls: Allocation.requests(pulls.read(), {
                    label: o => o.code, quantity: o => o.pallets, duration: o => variant("hours", o.hours), meta: o => some(o.goods), due: o => some(o.due), booked: (_o, code) => pulled.has(code),
                }),
            }}
            fit={{ deliveries: fit, runs: fit }}
            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "published" } })}
            columns={{ deliveries: [{ key: "note", label: "Note", table: false, text: b => b.note.unwrap("some", () => "") }] }}
            library={[Allocation.library.requests("orders"), Allocation.library.requests("pulls")]}
            labels={{ resource: { one: "Shelf", other: "Shelves" }, kinds: {
                deliveries: { lane: "Bay", request: { one: "Delivery", other: "Deliveries" } },
                runs: { lane: "Line", request: "Run", booking: "Run" },
            } }} />
        </Box>;
    }}</Reactive>),
});

export const allocationWindows = example({
    description: "A board of one panel over delivery windows: each window takes a warehouse for one or more days of the week in view, with an amount for each day (amounts, in place of allocations). The warehouses are the rows, the days the bins. An amount is typed in its bar, or in the Inspector, and together they are never more than the delivery; what is left over is said on the bar. A window moves, or is stretched by either end, a whole day at a time: stretched, its delivery is shared over the new days, evenly in the field's steps of 10 with the rest on the first. A warehouse takes up to its max a day, and a day over it is an issue. No fit is given. Its weeks are published one at a time.",
    keywords: ["Allocation", "panels", "amounts", "amount a day", "delivery windows", "one panel", "horizontal", "resize", "stretch", "typed amounts", "max a day", "period", "week", "Schedule.events", "Schedule.field.number", "step", "Schedule.resources", "Allocation.requests", "duration", "window", "Schedule.periods", "Publish"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const windows = $.let(Record.bind(deliveryWindows));
        const deliveries = $.let(Data.bind(windowDeliveries));
        const warehouses = $.let(Data.bind(windowWarehouses));
        const weeks = $.let(Record.bind(windowWeeks));
        // What the windows book, whichever week: the board reads the week it shows, and offers none of these again.
        const booked = $.let(Data.bind(deliveryWindows));
        const taken = $.let(booked.read().toSet((_$, w) => w.delivery.unwrap("some", () => "")));
        return <Box width="100%" height="760px"><Allocation id="allocationWindows" title="Delivery windows" inspector
            panels={[{ of: "warehouses", every: variant("days", 1) }]}
            view={{ layout: "timeline", date: windowDay, period: "week" }}
            events={{ windows: Schedule.events(windows, {
                name: "Window", icon: "box", start: "start", end: "end",
                resource: { field: "warehouse", of: "warehouses" }, request: "delivery",
                quantity: { field: "tonnes", unit: "t" }, amounts: { field: "comes" },
                fields: { tonnes: Schedule.field.number({ label: "QTY", min: 0, step: 10 }) },
            }) }}
            resources={{ warehouses: Schedule.resources(warehouses.read(), { name: "Warehouses", icon: "warehouse", label: w => w.name, min: _w => 0.0, max: w => w.max }) }}
            requests={Allocation.requests(deliveries.read(), {
                label: d => d.code, quantity: d => d.tonnes, duration: d => variant("days", d.days), meta: d => some(d.goods), due: d => some(d.due), window: d => some({ from: d.from, to: d.to }), booked: (_d, code) => taken.has(code),
            })}
            periods={Schedule.periods(weeks, { every: "week", status: { field: "state", draft: "draft", published: "published" } })}
            library={[Allocation.library.requests(), Allocation.library.resources()]}
            labels={{ lane: "Warehouse", resource: "Warehouse", request: { one: "Delivery", other: "Deliveries" }, booking: "Window", groups: { ready: "Due this week" } }} />
        </Box>;
    }}</Reactive>),
});

export const allocationHalfDays = example({
    description: "Delivery windows by the half day: one setting on the panel, every variant(\"hours\", 12), and the week is 14 bins. A window moves and stretches by the half day and holds an amount for each, a warehouse's max is for a half day, and the panel scrolls sideways under its labels where its bins are narrower than 96px. Its own split (amounts.split) shares a delivery over a window's half days, twice as much in a morning as in an afternoon.",
    keywords: ["Allocation", "panels", "amounts", "split", "half day", "bin", "every", "hours", "12 hours", "one panel", "horizontal", "resize", "stretch", "Schedule.events", "Schedule.resources", "Allocation.requests"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const windows = $.let(Record.bind(halfDayWindows));
        const deliveries = $.let(Data.bind(halfDayDeliveries));
        const warehouses = $.let(Data.bind(windowWarehouses));
        const booked = $.let(Data.bind(halfDayWindows));
        const taken = $.let(booked.read().toSet((_$, w) => w.delivery.unwrap("some", () => "")));
        const split = $.const(morningsFirst);
        return <Box width="100%" height="760px"><Allocation id="allocationHalfDays" title="Delivery windows" inspector
            panels={[{ of: "warehouses", every: variant("hours", 12) }]}
            view={{ layout: "timeline", date: windowDay, period: "week" }}
            events={{ windows: Schedule.events(windows, {
                name: "Window", icon: "box", start: "start", end: "end",
                resource: { field: "warehouse", of: "warehouses" }, request: "delivery",
                quantity: { field: "tonnes", unit: "t" }, amounts: { field: "comes", split },
                fields: { tonnes: Schedule.field.number({ label: "QTY", min: 0, step: 10 }) },
            }) }}
            resources={{ warehouses: Schedule.resources(warehouses.read(), { name: "Warehouses", icon: "warehouse", label: w => w.name, min: _w => 0.0, max: w => w.max.divide(2.0) }) }}
            requests={Allocation.requests(deliveries.read(), {
                label: d => d.code, quantity: d => d.tonnes, duration: d => variant("days", d.days), meta: d => some(d.goods), due: d => some(d.due), window: d => some({ from: d.from, to: d.to }), booked: (_d, code) => taken.has(code),
            })}
            library={[Allocation.library.requests()]}
            labels={{ lane: "Warehouse", resource: "Warehouse", request: { one: "Delivery", other: "Deliveries" }, booking: "Window", groups: { ready: "Due this week" } }} />
        </Box>;
    }}</Reactive>),
});
