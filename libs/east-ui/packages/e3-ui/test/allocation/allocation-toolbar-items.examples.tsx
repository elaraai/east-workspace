/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * Items of the app's own in an Allocation's toolbar (east-workspace#1844,
 * `toolbarItems`): the shift the page plans chosen in the board's toolbar — a
 * segmented choice leading the row — and the plan published from it, a button
 * at the row's end. The page holds what they change; the line over the board
 * says it. Both boards are over the kiln yard's records, which
 * `allocation.examples.tsx` declares.
 *
 * - `allocationToolbarItems`, the yard's board under one rail, its bookings saved
 *   through their record and its days published: the button before the
 *   history, the board's own Publish after it.
 * - `allocationToolbarItemsReadOnly`, the smallest board read only, with no
 *   rail and no days: a board with no history and no Publish, so the button
 *   ends the row.
 */

import { East, NullType, StringType, example, some, variant } from "@elaraai/east";
import { Box, Reactive, Slice, State, Text, UIComponentType, VStack } from "@elaraai/east-ui";
import { Allocation, Data, Func, Record, Schedule, Toolbar } from "@elaraai/e3-ui";
import { yardDay } from "./kiln-yard.js";
import { requests, kilnBookings, kilns, minimalBookings, minimalFit, yardBays, yardDays, yardFit } from "./allocation.examples.js";

export const allocationToolbarItems = example({
    keywords: ["Allocation", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "More menu", "fold", "icon", "start", "end", "State", "State.bind", "onClick", "onChange", "Slice.bindRecords",
        "Schedule.periods", "Publish", "#1844"],
    description: "Items of the app's own in an Allocation's toolbar — `toolbarItems`, the option every builder takes: each declared with `Toolbar.button`, `Toolbar.segment` or `Toolbar.component` under a key of its own. The kiln yard's board over its own records, under one rail: the shift the page plans is a segmented choice leading the row, before the rail and the board's own items, and Publish plan a button at its end, after the board's own items and before the history — the board's own Publish, which issues the day, follows the history and stays last. Each is drawn with the board's own parts and nothing marks it as the app's; it folds with the board's items, after every step of theirs — the choice to a menu chip that names the chosen shift, the button to its icon, named by its label — and where the row still does not fit, both gather in one More menu before the history, each line doing what its control does; a phone's row holds them in More. The page holds what they change — the shift in a State the choice writes and reads back, the shift last published in another the button writes — and Publish plan is off, in every form and in More, once the chosen shift's plan is published",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // What the board writes: the bookings and the days of the plan, each through its patch door. The bookings are paged —
            // through their interval index for the rail, and their own entries for the kind.
            const bookings = $.let(Record.bind(kilnBookings));
            const entries = $.let(Data.bindPaged(kilnBookings));
            const byTime = $.let(Data.bindPaged(kilnBookings, { indexes: ["kiln_bookings_by_time"] }));
            const days = $.let(Record.bind(yardDays));
            // Every bay, kiln and load is the calculation scope; the rail only chooses which show.
            const yard = $.let(Data.bind(kilns));
            const loads = $.let(Data.bind(requests));
            const bays = $.let(Data.bind(yardBays));
            const bayIndex = $.let(Data.bindPaged(yardBays, { indexes: ["yard_bays_by_area"] }));
            const kilnIndex = $.let(Data.bindPaged(kilns, { indexes: ["kilns_by_group"] }));
            // One rail: the day's bookings, their range the day the navigation writes, the bays by area and the kilns by group.
            const slice = $.let(Slice.bindRecords("ex.allocationToolbarItems", {
                booking: { source: byTime, range: "at" },
                bays: { source: bayIndex, fields: { area: { label: "Area", hints: ["North", "South"] } } },
                kilns: { source: kilnIndex, fields: { group: { label: "Kiln group", hints: ["Hall A", "Hall B", "Compact", "Standard", "Large", "Bulk"] } } },
            }));
            const fit = $.let(Func.bind(yardFit));
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "allocationToolbarItems.shift", "late"));
            const published = $.let(State.bind([StringType], "allocationToolbarItems.published", "none"));
            const planned = $.let(shift.read());
            const last = $.let(published.read());
            // What the toolbar's items do: the choice writes the shift, the button publishes the shift chosen.
            const setShift = $.const(East.function([StringType], NullType, ($, next) => {
                $(shift.write(next));
            }));
            const publish = $.const(East.function([], NullType, ($) => {
                const now = $.let(shift.read());
                $(published.write(now));
            }));
            return (
                <VStack gap="2" align="stretch">
                    <Text>{East.str`Planning the ${planned} shift · last published: ${last}`}</Text>
                    <Box width="100%" height="760px">
                        <Allocation
                            id="allocationToolbarItems"
                            title="Kiln loading"
                            fit={fit}
                            slice={{ slice }}
                            inspector
                            library={[Allocation.library.requests(), Allocation.library.resources()]}
                            view={{ layout: "timeline", date: yardDay }}
                            events={{
                                booking: Schedule.events(bookings, {
                                    name: "Booking", icon: "box", entries,
                                    at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                                    quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                                }),
                            }}
                            resources={{
                                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                                kilns: Schedule.resources(yard.read(), {
                                    name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges,
                                }),
                            }}
                            requests={Allocation.requests(loads.read(), {
                                label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                                // A new booking's own fields: the ones no role maps.
                                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
                            })}
                            // A day each: the board's own Publish issues the day in view.
                            periods={Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" } })}
                            toolbarItems={[
                                // Leading the row: the shift the page plans.
                                Toolbar.segment({
                                    key: "shift", label: "Shift", value: planned,
                                    options: [{ value: "early", label: "Early" }, { value: "late", label: "Late" }, { value: "night", label: "Night" }],
                                    onChange: setShift,
                                }),
                                // At the row's end, before the history: off once the chosen shift's plan is published.
                                Toolbar.button({
                                    key: "publish", side: "end", label: "Publish plan", icon: "paper-plane",
                                    tooltip: "Publish the chosen shift's plan to the floor", disabled: last.equals(planned), onClick: publish,
                                }),
                            ]}
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const allocationToolbarItemsReadOnly = example({
    keywords: ["Allocation", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "readOnly", "read only", "State", "State.bind", "onClick", "onChange", "#1844"],
    description: "The same two items of the app's own in the toolbar of a read-only Allocation with no rail and no days — the smallest board over the kiln yard's bookings, nothing saved and nothing published, so no history and no Publish of the board's own: the shift's segmented choice leads the row, before the board's own items, and Publish plan ends it. They fold and gather in More at the row's floor, as in any builder's toolbar; the page holds what they change, each in a State of its own",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // The bookings, the bays, the kilns and the loads, each read whole, and the yard's fit.
            const bookings = $.let(Record.bind(minimalBookings));
            const loads = $.let(Data.bind(requests));
            const yard = $.let(Data.bind(kilns));
            const bays = $.let(Data.bind(yardBays));
            const fit = $.let(Func.bind(minimalFit));
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "allocationToolbarItemsReadOnly.shift", "late"));
            const published = $.let(State.bind([StringType], "allocationToolbarItemsReadOnly.published", "none"));
            const planned = $.let(shift.read());
            const last = $.let(published.read());
            // What the toolbar's items do: the choice writes the shift, the button publishes the shift chosen.
            const setShift = $.const(East.function([StringType], NullType, ($, next) => {
                $(shift.write(next));
            }));
            const publish = $.const(East.function([], NullType, ($) => {
                const now = $.let(shift.read());
                $(published.write(now));
            }));
            return (
                <VStack gap="2" align="stretch">
                    <Text>{East.str`Planning the ${planned} shift · last published: ${last}`}</Text>
                    <Box width="100%" height="640px">
                        <Allocation
                            id="allocationToolbarItemsReadOnly"
                            readOnly
                            fit={fit}
                            view={{ date: yardDay }}
                            events={{
                                booking: Schedule.events(bookings, {
                                    name: "Booking", icon: "box",
                                    at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                                    quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
                                }),
                            }}
                            resources={{
                                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max, jobs: k => k.charges }),
                            }}
                            requests={Allocation.requests(loads.read(), { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays) })}
                            toolbarItems={[
                                // Leading the row: the shift the page plans.
                                Toolbar.segment({
                                    key: "shift", label: "Shift", value: planned,
                                    options: [{ value: "early", label: "Early" }, { value: "late", label: "Late" }, { value: "night", label: "Night" }],
                                    onChange: setShift,
                                }),
                                // Ending the row: off once the chosen shift's plan is published.
                                Toolbar.button({
                                    key: "publish", side: "end", label: "Publish plan", icon: "paper-plane",
                                    tooltip: "Publish the chosen shift's plan to the floor", disabled: last.equals(planned), onClick: publish,
                                }),
                            ]}
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});
