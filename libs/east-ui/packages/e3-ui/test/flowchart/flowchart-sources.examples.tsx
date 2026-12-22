/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A Flowchart of states from several systems (`e3.recordComposite`,
 * east-workspace#2079): each loaded state names its source in its card's
 * corner, and transitions run between states of any source.
 */

import { DictType, East, StringType, StructType, example, variant } from "@elaraai/east";
import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Flowchart, Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A state a parcel is in: its name. */
export const SourcedState = StructType({ name: StringType });
/** One source's states, keyed by its own codes. */
const SourcedStateRows = DictType(StringType, SourcedState);

/** The states the warehouse system tracks. */
export const sourcedStatesWarehouse = e3.input("sourced_states_warehouse", SourcedStateRows, variant("value", new Map([
    ["recv", { name: "Received" }], ["sort", { name: "Sorted by destination and size" }],
])));

/** The states the courier reports. */
export const sourcedStatesCourier = e3.input("sourced_states_courier", SourcedStateRows, variant("value", new Map([
    ["out", { name: "Out for delivery" }], ["done", { name: "Delivered" }],
])));

/** The states, one record: what two systems load, read only here, beside the states the depot adds itself. */
export const sourcedStates = e3.recordComposite("sourced_states", SourcedState, {
    sources: (source) => ({
        warehouse: source.loadDiff(StringType, sourcedStatesWarehouse, East.function([SourcedStateRows], SourcedStateRows, (_$, rows) => rows)),
        courier: source.loadDiff(StringType, sourcedStatesCourier, East.function([SourcedStateRows], SourcedStateRows, (_$, rows) => rows)),
        depot: source.mutations(StringType),
    }),
    initial: { depot: new Map([["check", { name: "Damage check" }], ["hold", { name: "Held for the customer" }]]) },
    mutations: (mutation) => ({
        // The depot's own states' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

/** A move from one state to the next, each named by its source and its code there. */
export const SourcedMove = StructType({ from: sourcedStates.type.key, to: sourcedStates.type.key });

/** The moves, the depot's own. */
export const sourcedMoves = e3.record("sourced_moves", DictType(StringType, SourcedMove), {
    initial: new Map([
        ["m-1", { from: variant("warehouse", "recv"), to: variant("depot", "check") }],
        ["m-2", { from: variant("depot", "check"), to: variant("warehouse", "sort") }],
        ["m-3", { from: variant("warehouse", "sort"), to: variant("courier", "out") }],
        ["m-4", { from: variant("depot", "check"), to: variant("depot", "hold") }],
        ["m-5", { from: variant("courier", "out"), to: variant("courier", "done") }],
    ]),
    mutations: (mutation) => ({
        // The moves' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const flowchartSources = example({
    keywords: ["Flowchart", "Flowchart.states", "Flowchart.transitions", "Record.bind", "sources", "source tag", "label", "icon", "e3.recordComposite", "composite", "loaded state", "read only", "locked", "origin"],
    description: "A Flowchart over a composite record: each loaded state names the system it came from in its card's corner — a long label trimmed to fit, or an icon — and neither renames nor goes, saying why under it where that is tried; the depot's own states draw no tag, and its transitions run between states of any source",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const states = $.let(Record.bind(sourcedStates, {
                sources: { warehouse: variant("label", "Warehouse system"), courier: variant("icon", { prefix: "fas", name: "truck" }) },
            }));
            const moves = $.let(Record.bind(sourcedMoves));
            return (
                <Box height="560px">
                    <Flowchart
                        name="flowchartSources"
                        inspector
                        states={Flowchart.states(states, { label: "name" })}
                        transitions={Flowchart.transitions(moves, { from: "from", to: "to" })}
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
