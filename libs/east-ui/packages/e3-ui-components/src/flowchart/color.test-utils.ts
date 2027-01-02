/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Flowchart with every way to colour its states (test use,
 * east-workspace#2172): the depot's states, moves, lanes and decisions, its
 * Cleared state locked. Each state is coloured by its lane and its flow, by its
 * place, by its chutes, which one state alone has, by conditions, and by a
 * function that fails for all but one. Its details may draw on its cards, and
 * its library hold cards dropped onto a state; or
 * its states may be read through their source, the parcels' chosen and the
 * returns' drawn as context.
 *
 * @packageDocumentation
 */

import { East, some } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Color, Data, Flowchart, Record } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/flowchart/flowchart";
import type { Example } from "../e3-web-mount.test-utils.js";

/** What a test asks of the Flowchart. */
export interface ColorFlowchartOptions {
    /** Whether its app lists the colourings; it does unless given. */
    readonly listed?: boolean | undefined;
    /** Whether its details draw on its cards: each state's parcels. */
    readonly details?: boolean | undefined;
    /** Whether its states are read through their source, the parcels' chosen and the returns' drawn as context. */
    readonly dimmed?: boolean | undefined;
    /** Whether its library holds the desks: cards dropped onto a state, each making its desk the state's flow. */
    readonly desks?: boolean | undefined;
    /** The colouring it opens with; none unless given. */
    readonly initialColor?: string | undefined;
}

/** A state's ways to be coloured. */
const STATE_COLORS = {
    lane: Color.category(ex.DepotState, "phase", { label: "Lane" }),
    flow: Color.category(ex.DepotState, "flow", { label: "Flow" }),
    place: Color.range(ex.DepotState, "seq", { label: "Place", min: 0, max: 5 }),
    chutes: Color.category(ex.DepotState, "slots", { label: "Chutes" }),
    watch: Color.when(ex.DepotState, [
        { label: "On hold", color: "danger", if: (state) => state.phase.equal("hold") },
        { label: "Returns", color: "warning", if: (state) => state.flow.equal("Returns") },
    ], { label: "Watch" }),
    counted: Color.category(ex.DepotState, (state) => state.slots.unwrap("some"), { label: "Counted", values: [14n] }),
};
/** Those of a state read through its source: none of its indexes starts with its lane, so the lanes are named. */
const PAGED_STATE_COLORS = {
    lane: Color.category(ex.DepotState, "phase", { label: "Lane", values: ["dispatch", "hold", "induct", "intake", "sort"] }),
    place: STATE_COLORS.place,
};

/**
 * The depot, its states coloured.
 *
 * @param options - Whether it lists its colourings, where it opens, how it draws and reads its states, and its library
 * @returns It, as an example the harness mounts
 */
export const colorFlowchart = ({ listed = true, details = false, dimmed = false, desks = false, initialColor }: ColorFlowchartOptions = {}): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const states = $.let(Record.bind(ex.depotStates));
        const moves = $.let(Record.bind(ex.depotTransitions));
        const lanes = $.let(Record.bind(ex.depotLanes));
        const decisions = $.let(Data.bind(ex.depotDecisions));
        const evidence = $.let(Data.bind(ex.stateEvidence));
        const owners = !desks ? undefined : $.let(Data.bind(ex.decisionOwners));
        // A page that reads a record through its source never reads it whole: the slice is bound only where it is asked for.
        const slice = !dimmed ? undefined : $.let(Slice.bindRecords("flowchart.color", {
            states: {
                source: Data.bindPaged(ex.depotStates, { indexes: ["flowchart_states_by_flow"] }),
                fields: { flow: { label: "Flow", hints: ["Parcels", "Returns"] } }, initial: { flow: ["Parcels"] },
            },
        }));
        return Flowchart({
            name: "color", inspector: true,
            states: Flowchart.states(states, {
                label: "name", lane: "phase", order: "seq", members: (state) => state.slots, locked: (_state, key) => key.equal("CLR"),
                ...(details ? { details: Flowchart.details(evidence, { details: [Flowchart.figure("parcels", { label: "Parcels" })] }) } : {}),
                ...(dimmed ? { entries: Data.bindPaged(ex.depotStates) } : {}),
                ...(listed ? { color: dimmed ? PAGED_STATE_COLORS : STATE_COLORS } : {}),
            }),
            transitions: Flowchart.transitions(moves, { from: "src", to: "dst", kind: (move) => move.kind, decision: "trigger" }),
            lanes: Flowchart.lanes(lanes, { label: "label", order: "seq" }),
            decisions: Flowchart.decisions(decisions, { label: (decision) => decision.name, owner: (decision) => some(decision.owner) }),
            ...(owners === undefined ? {} : {
                library: [Flowchart.library.tab(owners.read(), {
                    name: "Desks", icon: "user-tie", label: (owner) => owner.desk, drop: (owner) => Flowchart.patch(ex.DepotState, { flow: owner.desk }),
                })],
            }),
            ...(slice === undefined ? {} : { slice: { slice }, narrowed: "dim" }),
            ...(listed && initialColor !== undefined ? { initialColor } : {}),
        });
    }))),
});
