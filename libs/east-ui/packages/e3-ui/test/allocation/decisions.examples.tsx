/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */
/** The Elara eye over several decisions: the warehouse part planned, each of its panels and each pair a run of its own. */
import { East, example, some, variant } from "@elaraai/east";
import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Allocation, Data, Func, Record, Schedule } from "@elaraai/e3-ui";
import {
    warehouseAisles, warehouseBayLoad, warehouseBays, warehouseDay, warehouseDays, warehouseLineLoad, warehouseLines, warehouseShelves, warehouseStockByAisle,
} from "./warehouse.js";
import { bookBays, bookLines, chooseOpenShelves, openDeliveries, openOrders, openPulls, openRuns, openShelfFit, planDay } from "./warehouse-decisions.js";

export * from "./warehouse-decisions.js";

export const allocationPanelsDecisions = example({
    description: "The Elara eye over several decisions: `optimise` is a run by name for each — its e3.function, what it may change, and its words — so a planner optimises the whole day from the eye, or the bays, the lines or the shelves between them alone from the menu beside it. `changes` says by booking kind whether a run decides its bookings' lanes and times or their allocations; the menu names each by the panels it changes, and marks their heads. One function may take several decisions: from Allocation.Types.OptimiseDecisionRequest it is told which was picked.",
    keywords: ["Allocation", "panels", "optimise", "Elara", "decisions", "changes", "booking", "allocations", "menu", "OptimiseDecisionRequest", "OptimiseRequest", "OptimiseResult", "Func.bind", "e3.function"],
    fn: East.function([], UIComponentType, _$ => <Reactive>{$ => {
        const ins = $.let(Record.bind(openDeliveries));
        const outs = $.let(Record.bind(openRuns));
        const orders = $.let(Data.bind(openOrders));
        const pulls = $.let(Data.bind(openPulls));
        const shelves = $.let(Data.bind(warehouseShelves));
        const bays = $.let(Data.bind(warehouseBays));
        const lines = $.let(Data.bind(warehouseLines));
        const days = $.let(Record.bind(warehouseDays));
        // What the records book, whichever day: the board reads the days it shows, and offers none of these again.
        const booked = $.let(Data.bind(openDeliveries));
        const drawn = $.let(Data.bind(openRuns));
        const ordered = $.let(booked.read().toSet((_$, b) => b.order.unwrap("some", () => "")));
        const pulled = $.let(drawn.read().toSet((_$, b) => b.order.unwrap("some", () => "")));
        const fit = $.let(Func.bind(openShelfFit));
        // The app's optimiser, a run for each decision: the eye starts the whole day, and its menu each one alone. One function
        // chooses the shelves of either kind, told which was picked.
        const day = $.let(Func.bind(planDay));
        const intoBays = $.let(Func.bind(bookBays));
        const shelve = $.let(Func.bind(chooseOpenShelves));
        const intoLines = $.let(Func.bind(bookLines));
        return <Box width="100%" height="760px"><Allocation id="allocationPanelsDecisions" title="Warehouse day" inspector fit={{ deliveries: fit, runs: fit }}
            optimise={{
                day: { run: day, label: "Whole day" },
                bays: { run: intoBays, changes: { deliveries: "booking" } },
                shelves: { run: shelve, changes: { deliveries: "allocations" } },
                pulls: { run: shelve, changes: { runs: "allocations" } },
                lines: { run: intoLines, changes: { runs: "booking" } },
            }}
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
    inputs: [],
});
