/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A Flowchart coloured over states read through their source of the rail
 * (east-workspace#2172): what the colouring needs of every state — the crews
 * that work them, the shortest and the longest of their times — is read off an
 * index of the record that starts with the field, whatever the rail has
 * chosen, so the colouring names neither its values nor its ends.
 */

import { DictType, East, FloatType, StringType, StructType, example } from "@elaraai/east";
import { Box, Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Color, Data, Flowchart, Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A step a parcel passes through: its stage, the crew that works it and the minutes it takes. */
export const FlowchartColorStep = StructType({ name: StringType, stage: StringType, place: FloatType, crew: StringType, minutes: FloatType });
/** A stage of the depot, a lane of the flowchart. */
export const FlowchartColorStage = StructType({ name: StringType, place: FloatType });
/** A move from one step to the next, each named by its key. */
export const FlowchartColorMove = StructType({ from: StringType, to: StringType });

/** The depot's steps, read through their indexes. */
export const flowchartColorSteps = e3.record("flowchart_color_steps", DictType(StringType, FlowchartColorStep), {
    initial: new Map([
        ["ARR", { name: "Arrived", stage: "intake", place: 1, crew: "Dock", minutes: 4.0 }],
        ["SCN", { name: "Scanned", stage: "intake", place: 2, crew: "Dock", minutes: 2.5 }],
        ["SRT", { name: "Sorted", stage: "sort", place: 1, crew: "Belts", minutes: 9.0 }],
        ["RLB", { name: "Relabelled", stage: "sort", place: 2, crew: "Repairs", minutes: 12.0 }],
        ["HLD", { name: "Held for checks", stage: "sort", place: 3, crew: "Checks", minutes: 45.0 }],
        ["LDD", { name: "Loaded", stage: "dispatch", place: 1, crew: "Dock", minutes: 15.0 }],
        ["DSP", { name: "Dispatched", stage: "dispatch", place: 2, crew: "Drivers", minutes: 3.0 }],
    ]),
    indexes: (index) => ({
        // The steps by crew, and by minutes: what the rail narrows them by, and what a colouring by either reads its
        // values and its ends off.
        flowchart_color_steps_by_crew: index.on(["crew"]),
        flowchart_color_steps_by_minutes: index.on(["minutes"]),
    }),
    mutations: (mutation) => ({
        // The steps' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

/** The depot's stages. */
export const flowchartColorStages = e3.record("flowchart_color_stages", DictType(StringType, FlowchartColorStage), {
    initial: new Map([["intake", { name: "Intake", place: 1 }], ["sort", { name: "Sort", place: 2 }], ["dispatch", { name: "Dispatch", place: 3 }]]),
});

/** The moves between the steps. */
export const flowchartColorMoves = e3.record("flowchart_color_moves", DictType(StringType, FlowchartColorMove), {
    initial: new Map([
        ["m-1", { from: "ARR", to: "SCN" }], ["m-2", { from: "SCN", to: "SRT" }], ["m-3", { from: "SRT", to: "RLB" }],
        ["m-4", { from: "SRT", to: "HLD" }], ["m-5", { from: "SRT", to: "LDD" }], ["m-6", { from: "HLD", to: "LDD" }], ["m-7", { from: "LDD", to: "DSP" }],
    ]),
    mutations: (mutation) => ({
        // The moves' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const flowchartColorRecords = example({
    keywords: ["Flowchart", "Flowchart.states", "Color", "Color.category", "Color.range", "color", "colour", "colour by", "Colour by", "initialColor", "Data.bindPaged", "indexes", "index.on",
        "values", "ends", "Slice.bindRecords", "entries", "paged", "records", "#2172"],
    description: "Colour a Flowchart's states over a record read through its source of the rail: a parcel depot's steps, coloured by the crew that works each, or by the minutes each takes, with neither's values named. `Color.category` gives no `values` and `Color.range` no `min` or `max`: each is read off the index of the record that starts with its field (`index.on([\"crew\"])`, `index.on([\"minutes\"])`), which the page lists in `Data.bindPaged`'s `indexes`. They are every step's, whatever the rail has chosen, so a colour means one thing while the filters move. The moves, the stages and an end with no step keep their look.",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const steps = $.let(Record.bind(flowchartColorSteps));
            const entries = $.let(Data.bindPaged(flowchartColorSteps));
            const moves = $.let(Record.bind(flowchartColorMoves));
            const stages = $.let(Data.bind(flowchartColorStages));
            // The rail's one source, read through the steps' two indexes: an index for each colouring.
            const slice = $.let(Slice.bindRecords("ex.flowchartColorRecords", {
                states: {
                    source: Data.bindPaged(flowchartColorSteps, { indexes: ["flowchart_color_steps_by_crew", "flowchart_color_steps_by_minutes"] }),
                    icon: { prefix: "fas", name: "circle-nodes" }, fields: { crew: { label: "Crew" }, minutes: { label: "Minutes" } },
                },
            }));
            return (
                <Box height="560px">
                    <Flowchart
                        name="flowchartColorRecords"
                        slice={{ slice }}
                        states={Flowchart.states(steps, {
                            name: "Step", label: "name", lane: "stage", order: "place", entries,
                            color: {
                                crew: Color.category(FlowchartColorStep, "crew", { label: "Crew" }),
                                minutes: Color.range(FlowchartColorStep, "minutes", { label: "Minutes" }),
                            },
                        })}
                        transitions={Flowchart.transitions(moves, { from: "from", to: "to" })}
                        lanes={Flowchart.lanes(stages, { label: "name", order: "place" })}
                        initialColor="crew"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
