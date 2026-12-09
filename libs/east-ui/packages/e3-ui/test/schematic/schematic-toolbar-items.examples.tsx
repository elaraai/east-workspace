/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * Items of the app's own in a Schematic's toolbar (east-workspace#1844,
 * `toolbarItems`): the shift the page plans chosen in the floor's toolbar — a
 * segmented choice leading the row — and the plan published from it, a button
 * at the row's end. The page holds what they change; the line over the floor
 * says it. Both floors are over the data centre's records, which
 * `schematic.examples.tsx` declares.
 *
 * - `schematicToolbarItems`, the floor's racks under one rail, saved through
 *   their record: the button before the history, which stays last.
 * - `schematicToolbarItemsReadOnly`, one hall's racks read only, with no rail
 *   and no pane: a floor with no history, so the button ends the row.
 */

import { East, NullType, StringType, example } from "@elaraai/east";
import { Box, Reactive, Slice, State, Text, UIComponentType, VStack } from "@elaraai/east-ui";
import { Data, Record, Schematic, Toolbar } from "@elaraai/e3-ui";
import { schematicFloorRacks, schematicRacks } from "./schematic.examples.js";

export const schematicToolbarItems = example({
    keywords: ["Schematic", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "More menu", "fold", "icon", "start", "end", "State", "State.bind", "onClick", "onChange", "Slice.bindRecords",
        "Record.bind", "Data.bindPaged", "Save", "#1844"],
    description: "Items of the app's own in a Schematic's toolbar — `toolbarItems`, the option every builder takes: each declared with `Toolbar.button`, `Toolbar.segment` or `Toolbar.component` under a key of its own. A data centre floor's racks over their own record, under one rail: the shift the page plans is a segmented choice leading the row, before the rail and the Schematic's own items, and Publish plan a button at its end, after the Schematic's own items and before the history, which stays last. Each is drawn with the Schematic's own parts and nothing marks it as the app's; it folds with the Schematic's items, after every step of theirs — the choice to a menu chip that names the chosen shift, the button to its icon, named by its label — and where the row still does not fit, both gather in one More menu before the history, each line doing what its control does; a phone's row holds them in More. The page holds what they change — the shift in a State the choice writes and reads back, the shift last published in another the button writes — and Publish plan is off, in every form and in More, once the chosen shift's plan is published",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // What the floor writes: its racks, through their patch door, read through their source of the rail.
            const racks = $.let(Record.bind(schematicRacks));
            const rackEntries = $.let(Data.bindPaged(schematicRacks));
            // One rail: the racks by name, hall and owner.
            const slice = $.let(Slice.bindRecords("ex.schematicToolbarItems", {
                racks: {
                    source: Data.bindPaged(schematicRacks, { indexes: ["schematic_racks_by_name", "schematic_racks_by_hall", "schematic_racks_by_owner"] }),
                    icon: { prefix: "fas", name: "server" }, search: ["name", "owner"],
                    fields: {
                        name: { label: "Rack" }, hall: { label: "Hall", hints: ["Cage A"] },
                        owner: { label: "Owner", hints: ["Harbour Labs", "Northwind Media", "Elmway College"] },
                    },
                },
            }));
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "schematicToolbarItems.shift", "late"));
            const published = $.let(State.bind([StringType], "schematicToolbarItems.published", "none"));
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
                        <Schematic
                            id="schematicToolbarItems"
                            inspector
                            extent={{ width: 28, height: 14 }}
                            scaleUnit="m"
                            slice={{ slice }}
                            items={{
                                racks: Schematic.items(racks, {
                                    name: "Rack", icon: "server", x: "x", y: "y", width: "w", height: "h", label: "name", entries: rackEntries,
                                    sublabel: (r) => r.model,
                                }),
                            }}
                            library={[Schematic.library.backlog()]}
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

export const schematicToolbarItemsReadOnly = example({
    keywords: ["Schematic", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "read only", "Data.bind", "State", "State.bind", "onClick", "onChange", "#1844"],
    description: "The same two items of the app's own in the toolbar of a read-only Schematic with no rail and no pane — one hall's racks bound with Data.bind, nothing saved, so no history: the shift's segmented choice leads the row, before the Schematic's own items, and Publish plan ends it. They fold and gather in More at the row's floor, as in any builder's toolbar; the page holds what they change, each in a State of its own",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // One hall's racks, read whole and read only.
            const racks = $.let(Data.bind(schematicFloorRacks));
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "schematicToolbarItemsReadOnly.shift", "late"));
            const published = $.let(State.bind([StringType], "schematicToolbarItemsReadOnly.published", "none"));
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
                    <Box width="100%" height="440px">
                        <Schematic
                            id="schematicToolbarItemsReadOnly"
                            extent={{ width: 18, height: 12 }}
                            scaleUnit="m"
                            items={{
                                racks: Schematic.items(racks, {
                                    name: "Rack", icon: "server", x: "x", y: "y", width: "w", height: "h", label: "name",
                                    sublabel: (r) => r.model,
                                    meter: (r) => ({ value: r.kw, max: r.capacity }),
                                }),
                            }}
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
