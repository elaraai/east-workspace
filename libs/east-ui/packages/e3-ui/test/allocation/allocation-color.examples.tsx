/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * An Allocation coloured by what its record's indexes say (east-workspace#2172),
 * under `test/allocation/` so the showcase's Allocation area deploys it with
 * the delivery windows it is of (`delivery-windows.ts`).
 */

import { DictType, East, StringType, example, some, variant } from "@elaraai/east";
import { Box, Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Allocation, Color, Data, Record, Schedule } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";
import { DeliveryWindow, WindowDelivery, deliveryWindows, windowDay, windowDeliveries, windowWarehouses } from "./delivery-windows.js";

/** The week's sixteen delivery windows, read through their indexes. The three deliveries of the week after wait for theirs. */
export const allocationColorWindows = e3.record("allocation_color_windows", DictType(StringType, DeliveryWindow), {
    initial: new Map([...deliveryWindows.default!].slice(0, 16)),
    indexes: (index) => ({
        // The windows overlapping the week in view: what the board reads a week of them through.
        allocation_color_windows_by_time: index.interval({ from: "start", to: "end" }),
        // The windows by warehouse, and by tonnes: what a colouring by either reads its values and its ends off.
        allocation_color_windows_by_warehouse: index.on(["warehouse"]),
        allocation_color_windows_by_tonnes: index.on(["tonnes"]),
    }),
    mutations: (mutation) => ({
        // The windows' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const allocationColorRecords = example({
    keywords: ["Allocation", "Color", "Color.range", "Color.category", "color", "colour", "colour by", "Colour by", "initialColor", "Data.bindPaged", "indexes", "index.on", "ends", "min", "max",
        "values", "hints", "Slice.bindRecords", "Allocation.requests", "panels", "amounts", "delivery windows", "paged", "records", "#2172"],
    description: "Colour an Allocation's bookings over a record too large to read whole: a week of delivery windows, paged through their interval index, coloured by their tonnes or by their warehouse with neither named. `Color.range` gives no `min` or `max` and `Color.category` no `values`: each is read off the index of the record that starts with its field (`index.on([\"tonnes\"])`, `index.on([\"warehouse\"])`), which the page lists in `Data.bindPaged`'s `indexes`. Ten warehouses are more than the six colours, so the first six its index holds have one each and the rest are Others; the rail's `hints` are their words. By goods, the deliveries still waiting in the library take the same colours as the windows that book them: a name both list is one choice and one legend, a window's goods looked up by its delivery.",
    fn: East.function([], UIComponentType, (_$) => <Reactive>{$ => {
        const windows = $.let(Record.bind(allocationColorWindows));
        const entries = $.let(Data.bindPaged(allocationColorWindows));
        const deliveries = $.let(Data.bind(windowDeliveries));
        const warehouses = $.let(Data.bind(windowWarehouses));
        // What each delivery is of, by its code: what a window's goods are looked up in.
        const goods = $.const(deliveries.read().map((_$2, delivery) => delivery.goods));
        // The rail's one source: the interval index the week in view is read through, and an index for each colouring.
        const slice = $.let(Slice.bindRecords("ex.allocationColorRecords", {
            windows: {
                source: Data.bindPaged(allocationColorWindows, {
                    indexes: ["allocation_color_windows_by_time", "allocation_color_windows_by_warehouse", "allocation_color_windows_by_tonnes"],
                }),
                icon: { prefix: "fas", name: "box" }, range: "start",
                fields: {
                    start: { label: "Dates" }, tonnes: { label: "Tonnes" },
                    warehouse: { label: "Warehouse", hints: [
                        { value: "W00", label: "North DC" }, { value: "W01", label: "South DC" }, { value: "W02", label: "West DC" }, { value: "W03", label: "Port DC" }, { value: "W04", label: "Central DC" },
                        { value: "W05", label: "East DC" }, { value: "W06", label: "Airport DC" }, { value: "W07", label: "Rail DC" }, { value: "W08", label: "Harbour DC" }, { value: "W09", label: "Valley DC" },
                    ] },
                },
            },
        }));
        return (
            <Box width="100%" height="760px">
                <Allocation
                    id="allocationColorRecords"
                    title="Delivery windows"
                    inspector
                    slice={{ slice }}
                    panels={[{ of: "warehouses", every: variant("days", 1) }]}
                    view={{ layout: "timeline", date: windowDay, period: "week" }}
                    events={{
                        windows: Schedule.events(windows, {
                            name: "Window", icon: "box", start: "start", end: "end", entries,
                            resource: { field: "warehouse", of: "warehouses" }, request: "delivery",
                            quantity: { field: "tonnes", unit: "t" }, amounts: { field: "comes" },
                            color: {
                                tonnes: Color.range(DeliveryWindow, "tonnes", { label: "Tonnes" }),
                                warehouse: Color.category(DeliveryWindow, "warehouse", { label: "Warehouse" }),
                                // A function of the window has no index to ask, so its values are named. A window of no delivery has none.
                                goods: Color.category(DeliveryWindow, (window) => goods.tryGet(window.delivery.unwrap("some", () => "")),
                                    { label: "Goods", values: ["Ambient", "Chilled", "Frozen", "Bulk"] }),
                            },
                        }),
                    }}
                    resources={{
                        warehouses: Schedule.resources(warehouses.read(), { name: "Warehouses", icon: "warehouse", label: (one) => one.name, min: (_one) => 0.0, max: (one) => one.max }),
                    }}
                    requests={Allocation.requests(deliveries.read(), {
                        label: (one) => one.code, quantity: (one) => one.tonnes, duration: (one) => variant("days", one.days), meta: (one) => some(one.goods), due: (one) => some(one.due),
                        window: (one) => some({ from: one.from, to: one.to }),
                        color: {
                            tonnes: Color.range(WindowDelivery, "tonnes", { label: "Tonnes" }),
                            goods: Color.category(WindowDelivery, "goods", { label: "Goods" }),
                        },
                    })}
                    library={[Allocation.library.requests(), Allocation.library.resources()]}
                    labels={{ lane: "Warehouse", resource: "Warehouse", request: { one: "Delivery", other: "Deliveries" }, booking: "Window" }}
                    initialColor="goods"
                />
            </Box>
        );
    }}</Reactive>),
    inputs: [],
});
