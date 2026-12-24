/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */
/**
 * The Allocation's optimiser (#1409, east-workspace#1622): the kiln yard's day
 * in, a patch of the bookings out — `Allocation.Types.OptimiseRequest` to
 * `Allocation.Types.OptimiseResult(KilnBookings)`, an `e3.function` that reads the
 * day's bookings through their record's interval index, the board's unsaved edits
 * laid over them, and the bays, the kilns and the loads from the yard's own
 * records — bound to the board's `optimise`, which the Elara eye calls once per
 * run and whose answer lands in the session as one edit. It is a joint optimiser: one run decides
 * both where a load is booked — its bay slot — and where it goes — its kilns —
 * for the loads still waiting and for the bookings the day already holds, so an
 * answer books, links, relinks, or any mix, and a load no kiln can take is
 * booked on none.
 *
 * And the warehouse's, on a board of linked panels (#2093): one run over both
 * its kinds, its deliveries and its runs, answered as a patch of each record.
 */
import { DateTimeType, DictType, East, FloatType, OptionType, SetType, StringType, StructType, example, none, some, variant } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Box, Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Allocation, Data, Func, Record, Schedule } from "@elaraai/e3-ui";
import { KilnBooking, YardPlan, yardDay } from "./kiln-yard.js";
import { requests, kilnBookings, kilns, yardBays, yardBookingRoles, yardDays, yardFit } from "./allocation.examples.js";
import {
    warehouseAisles, warehouseBayLoad, warehouseBays, warehouseDay, warehouseDays, warehouseDeliveries, warehouseLineLoad, warehouseLines, warehouseOptimise, warehouseOrders, warehousePulls, warehouseRuns,
    warehouseShelfFit, warehouseShelves, warehouseStockByAisle,
} from "./warehouse.js";

// The warehouse's optimiser, which its board binds: the examples' package carries what an example module exports.
export { warehouseOptimise } from "./warehouse.js";

/** The bookings' record type: the yard's bookings by key. */
export const KilnBookings = DictType(StringType, KilnBooking);
/** The day's bookings by key, the yard's own rows. */
const Bookings = KilnBookings;
/** A booking's split across kilns: its quantity on each. */
const Kilns = DictType(StringType, FloatType);
/** One allocation a run places: a quantity on a kiln. */
const Part = StructType({ kiln: StringType, quantity: FloatType });

/** The day as the board reads it, from the bookings as they stand: each booking its roles and its own row. */
const dayOf = East.function([Bookings], YardPlan, ($, rows) => $.const({
    status: variant("draft", null),
    bookings: rows.toDict(($2, _booking, key) => key, ($2, booking) => ({ lane: booking.bay, at: booking.at, request: booking.load, quantity: booking.m3, kind: booking.spec, hold: booking.dryFor, allocations: booking.kilns, row: booking })),
}, YardPlan));
/** A booking's row with its kilns replaced, the yard's own fields kept. */
const withKilns = East.function([KilnBooking, Kilns], KilnBooking, (_$, booking, kilns) => ({
    bay: booking.bay, at: booking.at, load: booking.load, m3: booking.m3, spec: booking.spec, dryFor: booking.dryFor, kilns,
    specBooked: booking.specBooked, specMeasured: booking.specMeasured, gradeBooked: booking.gradeBooked, gradeMeasured: booking.gradeMeasured, instruction: booking.instruction,
}));
/** A booking's kilns with a quantity added to one of them — or taken off it, for a quantity below zero. */
const addAllocation = East.function([Kilns, StringType, FloatType], Kilns, ($, held, kiln, quantity) => {
    const kilns = $.let(new Map(), Kilns);
    $.for(held, ($2, part, key) => { $2(kilns.insert(key, part)); });
    $(kilns.insertOrUpdate(kiln, quantity, (_$2, part, more) => part.add(more)));
    return kilns;
});
/**
 * Places a quantity of a booking's on the kilns the fit ranks best — whole on the best fit; failing that, split, the kiln
 * with the most room first, until nothing has room — writing each allocation into the booking's row as it goes. The fit's rules
 * are asked about the booking itself, its own spec and drying time, as a fit's function asks them (#1624): over the bookings
 * as their roles, as they stand with the booking once more under a key of its own — a place's candidates leave the
 * subject's allocations out of the kilns' loads, and the copy puts them back, so a kiln's room is what the day leaves it,
 * the booking's allocations there included — and the kilns and the loads of the board's context.
 *
 * @returns The bookings with the allocations written, and how much of the quantity found a kiln
 */
const settle = East.function([DateTimeType, Allocation.Types.Context, Bookings, StringType, FloatType], StructType({ bookings: Bookings, placed: FloatType }),
    ($, day, context, held, id, quantity) => {
        const candidatesOf = $.const(Allocation.candidates());
        const rule = $.const(Allocation.fit());
        const rolesOf = $.const(yardBookingRoles);
        const rowWith = $.const(withKilns);
        const partOn = $.const(addAllocation);
        const bookings = $.let(new Map(), Bookings);
        $.for(held, ($2, booking, key) => { $2(bookings.insert(key, booking)); });
        const remaining = $.let(quantity, FloatType);
        $.while(East.greater(remaining, 0.0), ($2, loop) => {
            const rows = $2.let(new Map(), Bookings);
            $2.for(bookings, ($3, booking, key) => { $3(rows.insert(key, booking)); });
            $2(rows.insert(East.str`${id}·`, bookings.get(id)));
            const request = $2.const({ day, ask: variant("place", { subject: variant("booking", id), quantity: remaining }), scope: new Map() }, Allocation.Types.FitRequest());
            const read = $2.const({
                bookings: rows.map((_$3, booking) => rolesOf(booking)), requests: context.requests, resources: context.resources, rules: context.rules, unit: context.unit,
            }, Allocation.Types.FitContext());
            const best = $2.let(none, OptionType(StringType)), bestScore = $2.let(0.0, FloatType);
            const roomiest = $2.let(none, OptionType(StringType)), room = $2.let(0.0, FloatType);
            $2.for(candidatesOf(request, read), ($3, candidate) => {
                const kiln = $3.const(candidate.resource.key);
                $3.match(rule(candidate), {
                    fits: ($4, fit) => {
                        $4.if(best.hasTag("none").or(() => East.greater(fit.score, bestScore)), ($5) => { $5.assign(best, some(kiln)); $5.assign(bestScore, fit.score); });
                    },
                    refused: ($4, refusal) => {
                        // Refused for the quantity alone: a part of it, what the kiln has room for, would fit.
                        const spare = $4.const(candidate.resource.max.subtract(candidate.after.subtract(candidate.quantity)));
                        $4.if(East.equal(refusal.group, "Over max").and(() => East.greater(spare, room)), ($5) => { $5.assign(roomiest, some(kiln)); $5.assign(room, spare); });
                    },
                });
            });
            const chosen = $2.let(none, OptionType(Part));
            $2.match(best, {
                some: ($3, kiln) => { $3.assign(chosen, some({ kiln, quantity: remaining })); },
                none: ($3) => { $3.match(roomiest, { some: ($4, kiln) => { $4.assign(chosen, some({ kiln, quantity: room })); } }); },
            });
            $2.match(chosen, {
                none: ($3) => { $3.break(loop); },
                some: ($3, part) => {
                    const booking = $3.const(bookings.get(id));
                    $3(bookings.insertOrUpdate(id, rowWith(booking, partOn(booking.kilns, part.kiln, part.quantity)), (_$4, _was, next) => next));
                    $3.assign(remaining, remaining.subtract(part.quantity));
                },
            });
        });
        return { bookings, placed: quantity.subtract(remaining) };
    });

/**
 * The yard's optimiser, on e3, in three passes over the day as drafted, every booking it held kept in its slot. First the
 * kilns: one over its maximum gives the excess of its latest booking — the check's own fix, Move — to the kilns the fit ranks
 * best. Then the bookings: one not linked, or partly allocated, gets what its allocations leave of it placed the same way. Then the
 * loads: every one not yet booked, in the loads' order, is booked into the day's first free bay slot — its m³, its spec
 * and its drying time the load's, its spec booked as measured, under a key of the run's own — and placed on the kilns
 * the fit ranks best. A quantity goes whole onto the best fit (`Allocation.fit()`: never a busy kiln, never one whose next
 * job its hold runs into, never over a maximum); when no kiln takes it whole it is split, the kiln with the most room
 * first; what no kiln has room for stays unallocated, for the planner. It reads the day's bookings through their interval
 * index and each by its key, the board's unsaved edits laid over them, and the bays, the kilns and the loads from the
 * yard's own records, the board's context built from them as the board builds it (`Allocation.context`). The answer is
 * the day's change; a run that finds nothing to do changes nothing.
 */
export const yardOptimise = e3.function("yard_optimise", {
    inputs: [e3.index(kilnBookings.indexes.kiln_bookings_by_time), kilnBookings, requests, kilns, yardBays],
    // The board's unsaved edits of the bookings are laid over them, and over their index
    drafts: [kilnBookings],
    args: [Allocation.Types.OptimiseRequest],
    output: Allocation.Types.OptimiseResult(KilnBookings),
}, ($, bookingsByTime, rows, loads, yard, bays, request) => {
    const loadsOf = $.const(Allocation.loads(KilnBooking));
    const checkOf = $.const(Allocation.check(KilnBooking));
    const slotsOf = $.const(Allocation.slots(KilnBooking));
    const planOf = $.const(dayOf);
    const rowWith = $.const(withKilns);
    const partOn = $.const(addAllocation);
    const place = $.const(settle);
    const day = $.const(request.day);
    // The board's context, from the yard's own bays, kilns and loads, read as the board reads them.
    const context = $.const(Allocation.context({
        lanes: Schedule.resources(bays, { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
        resources: Schedule.resources(yard, { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group, note: k => k.note,
            min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
        requests: Allocation.requests(loads, { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
            due: l => some(l.due), window: l => some({ from: l.from, to: l.to }) }),
        unit: "m³",
    }));
    // The day's bookings, as drafted, through the bookings' interval index.
    const held = $.let(new Map(), Bookings);
    bookingsByTime.overlapping({ from: day, to: day.addDays(1n) }).each($, ($2, _carried, key) => { $2(held.insert(key, rows.get(key))); });
    const bookings = $.let(held.copy());
    // The kilns: one over its maximum gives the excess of its latest booking — the check's fix, Move — to the kilns the fit
    // ranks best; its allocation there shrinks by what found room, and what found none stays, over, for the planner.
    $.for(checkOf(day, planOf(bookings), context), ($2, issue) => {
        $2.match(issue.kind, { over: ($3) => {
            $3.match(issue.resource, { some: ($4, kiln) => {
                $4.match(issue.fix, { some: ($5, fix) => {
                    $5.match(fix, { move: ($6, id) => {
                        const booking = $6.const(bookings.get(id));
                        const over = $6.const(loadsOf(day, planOf(bookings), context).get(kiln).fill.subtract(context.resources.get(kiln).max));
                        const excess = $6.const(East.min(over, booking.kilns.get(kiln, () => 0.0)));
                        $6.if(East.greater(excess, 0.0), ($7) => {
                            const settled = $7.const(place(day, context, bookings, id, excess));
                            $7.assign(bookings, settled.bookings);
                            const moved = $7.const(bookings.get(id));
                            const kilns = $7.let(partOn(moved.kilns, kiln, settled.placed.negate()));
                            $7.if(East.lessEqual(kilns.get(kiln), 0.0), ($8) => { $8(kilns.delete(kiln)); });
                            $7(bookings.insertOrUpdate(id, rowWith(moved, kilns), (_$8, _was, next) => next));
                        });
                    } });
                } });
            } });
        } });
    });
    // The bookings: one not linked, or partly allocated, gets what its allocations leave of it placed; a reservation holds nothing.
    $.for(held, ($2, _held, id) => {
        const booking = $2.const(bookings.get(id));
        const allocated = $2.let(0.0, FloatType);
        $2.for(booking.kilns, ($3, part) => { $3.assign(allocated, allocated.add(part)); });
        const left = $2.const(booking.m3.subtract(allocated));
        $2.if(East.greater(left, 0.0), ($3) => { $3.assign(bookings, place(day, context, bookings, id, left).bookings); });
    });
    // The loads: every one not yet booked, in the loads' order, into the day's first free bay slot — its m³, its spec and
    // its drying time the load's, its spec booked as measured, under a key of the run's own — and onto the kilns.
    const booked = $.let(new Set<string>(), SetType(StringType));
    $.for(bookings, ($2, booking) => {
        // A load may have two bookings, a batch's: once in the set.
        $2.match(booking.load, { some: ($3, load) => { $3(booked.tryInsert(load)); } });
    });
    const free = $.const(slotsOf(day, planOf(bookings), context).filter(($2, slot) => slot.status.hasTag("free")));
    const waiting = $.const(context.requests.toArray(($2, load) => load).filter(($2, load) => booked.has(load.key).not()));
    $.for(waiting, ($2, load, i) => {
        $2.if(i.less(free.size()), ($3) => {
            const slot = $3.const(free.get(i));
            const spec = $3.const(load.kind.unwrap("some", () => ""));
            const id = $3.const(East.str`elara-${request.run}-${load.key}`);
            $3(bookings.insert(id, {
                bay: slot.lane, at: slot.at, load: some(load.key), m3: load.quantity, spec: load.kind, dryFor: load.hold, kilns: new Map(),
                specBooked: spec, specMeasured: spec, gradeBooked: "", gradeMeasured: "", instruction: none,
            }));
            $3.assign(bookings, place(day, context, bookings, id, load.quantity).bookings);
        });
    });
    return { bookings: East.diff(held, bookings) };
});

export const allocationOptimise = example({
    description: "The kiln yard's board with the Elara eye (#1409, #1622): `optimise` is Func.bind of the yard's optimiser on e3 — Allocation.Types.OptimiseRequest in, the day in view, the run number and the rail's narrowing and no row; Allocation.Types.OptimiseResult(KilnBookings) out, a patch of the bookings' record. The function reads the day's bookings through their interval index, the board's unsaved edits laid over them (drafts: [kilnBookings]), and the bays, the kilns and the loads from the yard's own records, building the board's context from them (Allocation.context). A joint optimiser: a kiln over its maximum gives the excess to the kilns the fit ranks best, a booking not linked or partly allocated is linked, and every load not yet booked is booked into the day's free bay slots and onto the kilns the fit ranks best — whole on the best fit, split when no one kiln takes it. A click on the eye runs it once over the day; the result lands in the session as one edit — bookings added, bookings relinked — which one Undo reverts and Save commits with everything else.",
    keywords: ["Allocation", "optimise", "Optimise", "Elara", "OptimiseRequest", "OptimiseResult", "Func.bind", "e3.function", "e3.index", "drafts", "East.diff", "patch", "Allocation.context", "joint", "links", "one edit", "Undo", "Schedule.events", "Schedule.resources", "Schedule.periods", "Allocation.requests", "Allocation.slots", "Allocation.candidates", "Allocation.fit", "Allocation.check", "fit"], inputs: [],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const bookings = $.let(Record.bind(kilnBookings));
        const entries = $.let(Data.bindPaged(kilnBookings));
        const byTime = $.let(Data.bindPaged(kilnBookings, { indexes: ["kiln_bookings_by_time"] }));
        const days = $.let(Record.bind(yardDays));
        // Every bay, kiln and load is the calculation scope — and the optimiser's: the narrowing only chooses which show.
        const yard = $.let(Data.bind(kilns));
        const loads = $.let(Data.bind(requests));
        const bays = $.let(Data.bind(yardBays));
        const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area"] }));
        const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group"] }));
        const loadIndex = $.let(Data.bindPaged(requests, { indexes: ["requests_by_spec"] }));
        const slice = $.let(Slice.bindRecords("ex.allocationOptimise", {
            booking: { source: byTime, range: "at" },
            bays: { source: bayIndex, fields: { area: { label: "Area", hints: ["North", "South"] } } },
            kilns: { source: kilnIndex, fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] } } },
            requests: { source: loadIndex, fields: { spec: { label: "Spec", hints: ["MC08", "MC10", "MC12", "MC14", "MC16", "MC18", "MC20", "MC22"] } } },
        }));
        const fit = $.let(Func.bind(yardFit));
        // The app's optimiser: the eye calls it once per run over the day in view, with the bookings' unsaved edits as drafts.
        const optimise = $.let(Func.bind(yardOptimise));
        return <Box width="100%" height="900px"><Allocation id="allocationOptimise" title="Kiln loading" fit={fit} optimise={optimise} slice={{ slice }} inspector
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
            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" } })} />
        </Box>;
    }}</Reactive>),
});

export const allocationPanelsOptimise = example({
    description: "The Elara eye on a board of linked panels (#2093): `optimise` is Func.bind of one e3.function over both booking kinds — Allocation.Types.OptimiseRequest in; Allocation.Types.OptimiseResult({ deliveries: WarehouseBookings, runs: WarehouseBookings }) out, a patch of each kind's record by its slot in `events`, both records listed in `drafts`. The warehouse's books every delivery due and waiting into the bay free first, then every run due into the line free first, each on the shelf its fit's own rule ranks best (Allocation.stock.answer, Allocation.stock.rule), the runs after the deliveries so that what lands can be drawn. The answer lands as one edit over both records: each booking's mark in its own panel, one Undo for all of it, and Save a commit a record. Each panel's summary is worked out over the drafts, so its bars are the run's at once, those it changed lit with the bookings.",
    keywords: ["Allocation", "panels", "linked panels", "summary", "optimise", "Optimise", "Elara", "OptimiseRequest", "OptimiseResult", "several kinds", "Func.bind", "e3.function", "drafts", "East.diff", "patch", "Allocation.stock", "Allocation.stock.answer", "Allocation.stock.rule", "StockCandidate", "one edit", "Undo"], inputs: [],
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
        const fit = $.let(Func.bind(warehouseShelfFit));
        // The app's optimiser: the eye calls it once per run, with both records' unsaved edits as drafts.
        const optimise = $.let(Func.bind(warehouseOptimise));
        return <Box width="100%" height="760px"><Allocation id="allocationPanelsOptimise" title="Warehouse day" inspector fit={{ deliveries: fit, runs: fit }} optimise={optimise}
            panels={[
                { of: "bays", every: variant("minutes", 30), hours: { from: 6, to: 15 }, summary: { title: "Load", of: warehouseBayLoad, stages: warehouseAisles, legend: "By aisle" } },
                { of: "shelves", every: { day: variant("hours", 4) }, summary: { title: "Stock by aisle", of: warehouseStockByAisle, stages: warehouseAisles, legend: "By aisle" } },
                { of: "lines", every: variant("hours", 1), hours: { from: 6, to: 22 }, summary: { title: "Load", of: warehouseLineLoad, stages: warehouseAisles, legend: "By aisle" } },
            ]}
            view={{ layout: "timeline", date: warehouseDay, period: "day" }}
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
                    label: o => o.code, quantity: o => o.pallets, duration: o => variant("hours", o.hours), meta: o => some(o.goods), due: o => some(o.due), booked: (_o, code) => ordered.has(code),
                }),
                pulls: Allocation.requests(pulls.read(), {
                    label: o => o.code, quantity: o => o.pallets, duration: o => variant("hours", o.hours), meta: o => some(o.goods), due: o => some(o.due), booked: (_o, code) => pulled.has(code),
                }),
            }}
            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "published" } })}
            library={[Allocation.library.requests("orders"), Allocation.library.requests("pulls")]}
            labels={{ resource: { one: "Shelf", other: "Shelves" }, kinds: {
                deliveries: { lane: "Bay", request: { one: "Delivery", other: "Deliveries" } },
                runs: { lane: "Line", request: "Run", booking: "Run" },
            } }} />
        </Box>;
    }}</Reactive>),
});
