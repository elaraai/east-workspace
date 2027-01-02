/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * The `Color` helpers (east-workspace#2172): the ways a builder's events may be
 * coloured, listed by name in an event kind's `color` — one example for each
 * helper, over a print works' jobs on a Calendar.
 *
 * - `colorCategory`, by values: whom a job is for, in the values the record
 *   holds, and its stage, a variant, in colours of the app's own.
 * - `colorRange`, by a number in five steps: a job's hours between the
 *   record's own lowest and highest, and a function of the job, the days it
 *   has to spare, between ends the app names.
 * - `colorWhen`, by conditions: the first that holds for a job.
 * - `colorReadOnly`, colours that are the app's alone: a person picks what to
 *   colour by, and changes none of them.
 */

import { BooleanType, DateTimeType, DictType, East, FloatType, NullType, StringType, StructType, VariantType, example, variant } from "@elaraai/east";
import { Box, Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Calendar, Color, Data, Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A print job: whom it is for, the stage it is at, how long it takes, whether it is urgent, when it runs and when it is due. */
export const ColorJob = StructType({
    title: StringType, customer: StringType, stage: VariantType({ cutting: NullType, printing: NullType, packing: NullType }),
    hours: FloatType, urgent: BooleanType, start: DateTimeType, end: DateTimeType, due: DateTimeType,
});

/** Two days of the works' jobs, read through their indexes. */
export const colorJobs = e3.record("color_jobs", DictType(StringType, ColorJob), {
    initial: new Map([
        ["J-1", { title: "Brochures", customer: "City Arts", stage: variant("printing", null), hours: 2.0, urgent: false,
            start: new Date("2026-10-01T08:00:00Z"), end: new Date("2026-10-01T10:00:00Z"), due: new Date("2026-10-02T10:00:00Z") }],
        ["J-2", { title: "Posters", customer: "Festival", stage: variant("cutting", null), hours: 4.0, urgent: true,
            start: new Date("2026-10-01T10:00:00Z"), end: new Date("2026-10-01T14:00:00Z"), due: new Date("2026-10-01T18:00:00Z") }],
        ["J-3", { title: "Catalogues", customer: "North Market", stage: variant("printing", null), hours: 8.0, urgent: false,
            start: new Date("2026-10-02T08:00:00Z"), end: new Date("2026-10-02T16:00:00Z"), due: new Date("2026-10-06T16:00:00Z") }],
        ["J-4", { title: "Programmes", customer: "City Arts", stage: variant("packing", null), hours: 1.0, urgent: true,
            start: new Date("2026-10-02T09:00:00Z"), end: new Date("2026-10-02T10:00:00Z"), due: new Date("2026-10-03T10:00:00Z") }],
    ]),
    indexes: (index) => ({
        // The jobs overlapping the dates in view: what the Calendar reads a week of them through.
        color_jobs_by_time: index.interval({ from: "start", to: "end" }),
        // The jobs by customer, and by hours: what a colouring by either reads its values and its ends off.
        color_jobs_by_customer: index.on(["customer"]),
        color_jobs_by_hours: index.on(["hours"]),
    }),
    mutations: (mutation) => ({
        // The jobs' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const colorCategory = example({
    keywords: ["Color", "Color.category", "color", "colour", "colour by", "Colour by", "initialColor", "category", "values", "colors", "legend", "variant", "Calendar", "Calendar.events", "#2172"],
    description: "Colour a builder's events by values with `Color.category`, listed by name in the event kind's `color`: a print works' jobs by customer — a String field, its values the ones the record holds, read off its index (`index.on([\"customer\"])`), each given the next of the six colours — and by stage, a variant, its values its cases and two of them in colours of the app's own (`colors`, keyed by case). A person picks between them from the Calendar's Colour by control; `initialColor` names the one it starts with.",
    fn: East.function([], UIComponentType, (_$) => <Reactive>{$ => {
        const jobs = $.let(Record.bind(colorJobs));
        const entries = $.let(Data.bindPaged(colorJobs));
        const slice = $.let(Slice.bindRecords("ex.colorCategory", {
            job: { source: Data.bindPaged(colorJobs, { indexes: ["color_jobs_by_time", "color_jobs_by_customer"] }), fields: { start: { label: "Dates" } }, range: "start" },
        }));
        return (
            <Box height="560px">
                <Calendar
                    id="colorCategory"
                    view={{ period: "week", date: new Date("2026-10-01T00:00:00Z") }}
                    now={new Date("2026-10-01T09:30:00Z")}
                    slice={{ slice }}
                    events={{
                        job: Calendar.events(jobs, {
                            name: "Print job", icon: "print", title: "title", start: "start", end: "end", entries,
                            color: {
                                // The values the record's index holds, in order, each with the next of the six colours.
                                customer: Color.category(ColorJob, "customer"),
                                // A variant's cases, two of them in colours of their own.
                                stage: Color.category(ColorJob, "stage", { label: "Stage", colors: { cutting: "purple", packing: "teal" } }),
                            },
                        }),
                    }}
                    initialColor="customer"
                />
            </Box>
        );
    }}</Reactive>),
    inputs: [],
});

export const colorRange = example({
    keywords: ["Color", "Color.range", "color", "colour", "colour by", "Colour by", "initialColor", "range", "scale", "heat", "min", "max", "middle", "number", "function of the row", "Calendar", "Calendar.events", "#2172"],
    description: "Colour a builder's events by a number with `Color.range`, in five equal steps from its lowest to its highest: a print works' jobs by their hours, a Float field, between the lowest and the highest the record holds of it, the first and the last of its index (`index.on([\"hours\"])`) — no ends named — and by the days each has to spare before it is due, a function of the job, which needs its `min` and its `max`, in three colours from low to high.",
    fn: East.function([], UIComponentType, (_$) => <Reactive>{$ => {
        const jobs = $.let(Record.bind(colorJobs));
        const entries = $.let(Data.bindPaged(colorJobs));
        const slice = $.let(Slice.bindRecords("ex.colorRange", {
            job: { source: Data.bindPaged(colorJobs, { indexes: ["color_jobs_by_time", "color_jobs_by_hours"] }), fields: { start: { label: "Dates" } }, range: "start" },
        }));
        return (
            <Box height="560px">
                <Calendar
                    id="colorRange"
                    view={{ period: "week", date: new Date("2026-10-01T00:00:00Z") }}
                    now={new Date("2026-10-01T09:30:00Z")}
                    slice={{ slice }}
                    events={{
                        job: Calendar.events(jobs, {
                            name: "Print job", icon: "print", title: "title", start: "start", end: "end", entries,
                            color: {
                                // The record's own lowest and highest: the first and the last of its index.
                                hours: Color.range(ColorJob, "hours"),
                                // A function of the job names both ends; its colours run low, middle, high.
                                spare: Color.range(ColorJob, (job) => job.end.durationDays(job.due),
                                    { label: "Days to spare", min: 0, max: 4, colors: ["danger", "warning", "success"] }),
                            },
                        }),
                    }}
                    initialColor="spare"
                />
            </Box>
        );
    }}</Reactive>),
    inputs: [],
});

export const colorWhen = example({
    keywords: ["Color", "Color.when", "color", "colour", "colour by", "Colour by", "initialColor", "conditions", "rule", "if", "first that holds", "warning", "Calendar", "Calendar.events", "#2172"],
    description: "Colour a builder's events by conditions with `Color.when`, in order, the first that holds for an event giving it its colour and its words: a print works' jobs over 7 hours in danger, and the urgent ones over 3 hours in warning. A job neither holds for is drawn as it is with no colouring on. Conditions read the job alone, so they ask no index.",
    fn: East.function([], UIComponentType, (_$) => <Reactive>{$ => {
        const jobs = $.let(Record.bind(colorJobs));
        const entries = $.let(Data.bindPaged(colorJobs));
        const slice = $.let(Slice.bindRecords("ex.colorWhen", {
            job: { source: Data.bindPaged(colorJobs, { indexes: ["color_jobs_by_time"] }), fields: { start: { label: "Dates" } }, range: "start" },
        }));
        return (
            <Box height="560px">
                <Calendar
                    id="colorWhen"
                    view={{ period: "week", date: new Date("2026-10-01T00:00:00Z") }}
                    now={new Date("2026-10-01T09:30:00Z")}
                    slice={{ slice }}
                    events={{
                        job: Calendar.events(jobs, {
                            name: "Print job", icon: "print", title: "title", start: "start", end: "end", entries,
                            color: {
                                limits: Color.when(ColorJob, [
                                    { label: "Over 7 hours", color: "danger", if: (job) => job.hours.greater(7.0) },
                                    { label: "Urgent, over 3 hours", color: "warning", if: (job) => job.urgent.and(() => job.hours.greater(3.0)) },
                                ], { label: "Hours, limits" }),
                            },
                        }),
                    }}
                    initialColor="limits"
                />
            </Box>
        );
    }}</Reactive>),
    inputs: [],
});

export const colorReadOnly = example({
    keywords: ["colorReadOnly", "read only", "lock", "fixed colours", "Color", "Color.category", "color", "colour", "colour by", "Colour by", "initialColor", "Calendar", "Calendar.events", "#2172"],
    description: "Colours that are the app's alone: with `colorReadOnly` a person still picks what the events are coloured by, and changes no colour and no end of a range — the Colour by menu lists the colourings and opens nothing under them. For colours everyone must read alike: a print works' jobs by stage, in the colours its boards on the wall use. Every builder that takes `color` takes it; left out, each person may change the colours for themselves.",
    fn: East.function([], UIComponentType, (_$) => <Reactive>{$ => {
        const jobs = $.let(Record.bind(colorJobs));
        const entries = $.let(Data.bindPaged(colorJobs));
        const slice = $.let(Slice.bindRecords("ex.colorReadOnly", {
            job: { source: Data.bindPaged(colorJobs, { indexes: ["color_jobs_by_time", "color_jobs_by_customer"] }), fields: { start: { label: "Dates" } }, range: "start" },
        }));
        return (
            <Box height="560px">
                <Calendar
                    id="colorReadOnly"
                    view={{ period: "week", date: new Date("2026-10-01T00:00:00Z") }}
                    now={new Date("2026-10-01T09:30:00Z")}
                    slice={{ slice }}
                    events={{
                        job: Calendar.events(jobs, {
                            name: "Print job", icon: "print", title: "title", start: "start", end: "end", entries,
                            color: {
                                stage: Color.category(ColorJob, "stage", { label: "Stage", colors: { cutting: "purple", printing: "blue", packing: "teal" } }),
                                customer: Color.category(ColorJob, "customer"),
                            },
                        }),
                    }}
                    initialColor="stage"
                    colorReadOnly={true}
                />
            </Box>
        );
    }}</Reactive>),
    inputs: [],
});
