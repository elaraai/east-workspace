/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * Items of the app's own in a Flowchart's toolbar (east-workspace#1844,
 * `toolbarItems`): the shift the page plans chosen in the flowchart's toolbar —
 * a segmented choice leading the row — and the plan published from it, a
 * button at the row's end. The page holds what they change; the line over the
 * flowchart says it. Both flowcharts are over records `flowchart.examples.tsx`
 * declares.
 *
 * - `flowchartToolbarItems`, the depot's states and transitions under one
 *   rail, saved through their records: the button before the history, which
 *   stays last.
 * - `flowchartToolbarItemsReadOnly`, a support desk's states, transitions and
 *   stages read only, with no rail and no pane: a flowchart with no history,
 *   so the button ends the row.
 */

import { East, NullType, StringType, example } from "@elaraai/east";
import { Box, Reactive, Slice, State, Text, UIComponentType, VStack } from "@elaraai/east-ui";
import { Data, Flowchart, Record, Toolbar } from "@elaraai/e3-ui";
import { depotLanes, depotStates, depotTransitions, deskStages, deskStates, deskTransitions } from "./flowchart.examples.js";

export const flowchartToolbarItems = example({
    keywords: ["Flowchart", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "More menu", "fold", "icon", "start", "end", "State", "State.bind", "onClick", "onChange", "Slice.bindRecords",
        "Record.bind", "Data.bindPaged", "Save", "#1844"],
    description: "Items of the app's own in a Flowchart's toolbar — `toolbarItems`, the option every builder takes: each declared with `Toolbar.button`, `Toolbar.segment` or `Toolbar.component` under a key of its own. A parcel depot's states and transitions over their own records, under one rail: the shift the page plans is a segmented choice leading the row, before Find state and the Flowchart's own items, and Publish plan a button at its end, after the Flowchart's own items and the rail and before the history, which stays last. Each is drawn with the Flowchart's own parts and nothing marks it as the app's; it folds with the Flowchart's items, after every step of theirs — the choice to a menu chip that names the chosen shift, the button to its icon, named by its label — and where the row still does not fit, both gather in one More menu before the history, each line doing what its control does; a phone's row holds them in More. The page holds what they change — the shift in a State the choice writes and reads back, the shift last published in another the button writes — and Publish plan is off, in every form and in More, once the chosen shift's plan is published",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // What the flowchart writes: its states and its transitions, through their patch doors, each read through its
            // source of the rail. Its lanes are a small record, read whole.
            const states = $.let(Record.bind(depotStates));
            const stateEntries = $.let(Data.bindPaged(depotStates));
            const transitions = $.let(Record.bind(depotTransitions));
            const transitionEntries = $.let(Data.bindPaged(depotTransitions));
            const lanes = $.let(Data.bind(depotLanes));
            // One rail: the states and the transitions by their flow, the states by their lane too.
            const slice = $.let(Slice.bindRecords("flowchart.toolbarItems", {
                states: {
                    source: Data.bindPaged(depotStates, { indexes: ["flowchart_states_by_flow", "flowchart_states_by_lane"] }),
                    icon: { prefix: "fas", name: "circle-nodes" },
                    fields: { flow: { label: "Flow", hints: ["Parcels", "Returns"] }, phase: { label: "Lane" } },
                    initial: { flow: ["Parcels"] },
                },
                transitions: {
                    source: Data.bindPaged(depotTransitions, { indexes: ["flowchart_transitions_by_flow"] }),
                    icon: { prefix: "fas", name: "arrow-right-long" },
                    fields: { flow: { label: "Flow", hints: ["Parcels", "Returns"] } },
                    initial: { flow: ["Parcels"] },
                },
            }));
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "flowchartToolbarItems.shift", "late"));
            const published = $.let(State.bind([StringType], "flowchartToolbarItems.published", "none"));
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
                        <Flowchart
                            slice={{ slice }}
                            states={Flowchart.states(states, {
                                name: "State", icon: "circle-nodes", entries: stateEntries,
                                label: "name", lane: "phase", order: "seq", members: (s) => s.slots,
                            })}
                            transitions={Flowchart.transitions(transitions, {
                                name: "Transition", icon: "arrow-right-long", entries: transitionEntries,
                                from: "src", to: "dst", kind: (t) => t.kind,
                            })}
                            lanes={Flowchart.lanes(lanes, { label: "label", order: "seq" })}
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
                            name="toolbarItems"
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const flowchartToolbarItemsReadOnly = example({
    keywords: ["Flowchart", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "read only", "Data.bind", "inspector={false}", "no pane", "State", "State.bind", "onClick", "onChange", "#1844"],
    description: "The same two items of the app's own in the toolbar of a read-only Flowchart with no rail and no pane — a support desk's states, transitions and stages bound with Data.bind, nothing saved, so no history: the shift's segmented choice leads the row, before Find state and the Flowchart's own items, and Publish plan ends it. They fold and gather in More at the row's floor, as in any builder's toolbar; the page holds what they change, each in a State of its own",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // The desk's states, transitions and stages: three inputs read whole, read only.
            const states = $.let(Data.bind(deskStates));
            const transitions = $.let(Data.bind(deskTransitions));
            const stages = $.let(Data.bind(deskStages));
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "flowchartToolbarItemsReadOnly.shift", "late"));
            const published = $.let(State.bind([StringType], "flowchartToolbarItemsReadOnly.published", "none"));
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
                        <Flowchart
                            states={Flowchart.states(states, { label: "name", lane: "stage" })}
                            transitions={Flowchart.transitions(transitions, { from: "from", to: "to" })}
                            lanes={Flowchart.lanes(stages, { label: "label", order: "seq" })}
                            inspector={false}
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
                            name="toolbarItemsReadOnly"
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});
