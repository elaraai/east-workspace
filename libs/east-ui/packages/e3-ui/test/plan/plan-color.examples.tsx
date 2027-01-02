/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A Plan coloured over a record read a page at a time (east-workspace#2172):
 * its jobs are read a cell at a time, those of the presses around the rows in
 * view, while what a colouring needs of every job — whom they are for, the
 * fewest and the most sheets — is read off an index of the record that starts
 * with the field, so the colouring names neither its values nor its ends.
 */

import { DateTimeType, DictType, East, IntegerType, StringType, StructType, example } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Color, Data, Plan, Record, Schedule } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A press of the print works. */
export const PlanColorPress = StructType({ name: StringType });

/** A print job: whom it is for, how many sheets it is, the press it is on and when it runs. */
export const PlanColorJob = StructType({ title: StringType, customer: StringType, sheets: IntegerType, press: StringType, start: DateTimeType, end: DateTimeType });

/** The works' presses, the Plan's rows, read a page at a time by name. */
export const planColorPresses = e3.record("plan_color_presses", DictType(StringType, PlanColorPress), {
    initial: new Map([["P-1", { name: "Press 1" }], ["P-2", { name: "Press 2" }], ["P-3", { name: "Press 3" }]]),
    indexes: (index) => ({
        plan_color_presses_by_name: index.on(["name"]),
    }),
});

/** The jobs on them, read through their indexes. */
export const planColorJobs = e3.record("plan_color_jobs", DictType(StringType, PlanColorJob), {
    initial: new Map([
        ["J-1", { title: "Brochures", customer: "City Arts", sheets: 40000n, press: "P-1", start: new Date("2026-10-05T06:00:00Z"), end: new Date("2026-10-06T12:00:00Z") }],
        ["J-2", { title: "Posters", customer: "Festival", sheets: 6000n, press: "P-1", start: new Date("2026-10-07T06:00:00Z"), end: new Date("2026-10-07T18:00:00Z") }],
        ["J-3", { title: "Catalogues", customer: "North Market", sheets: 120000n, press: "P-2", start: new Date("2026-10-05T06:00:00Z"), end: new Date("2026-10-08T18:00:00Z") }],
        ["J-4", { title: "Programmes", customer: "Festival", sheets: 18000n, press: "P-2", start: new Date("2026-10-09T06:00:00Z"), end: new Date("2026-10-10T12:00:00Z") }],
        ["J-5", { title: "Season guide", customer: "City Arts", sheets: 75000n, press: "P-3", start: new Date("2026-10-06T06:00:00Z"), end: new Date("2026-10-08T12:00:00Z") }],
    ]),
    indexes: (index) => ({
        // The jobs overlapping the window: what the rail narrows them through.
        plan_color_jobs_by_time: index.interval({ from: "start", to: "end" }),
        // The jobs by press and week, and each press's busy share by month: what the canvas reads and shades them from.
        plan_color_jobs_by_press_week: index.flatSeries({ key: "press", from: "start", to: "end", tile: "week" }),
        plan_color_jobs_by_press_month: index.summary({ key: "press", from: "start", to: "end", tile: "month" }),
        // The jobs by sheets, and by customer: what a colouring by either reads its ends and its values off.
        plan_color_jobs_by_sheets: index.on(["sheets"]),
        plan_color_jobs_by_customer: index.on(["customer"]),
    }),
    mutations: (mutation) => ({
        // The jobs' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const planColorRecords = example({
    keywords: ["Plan", "Color", "Color.range", "Color.category", "color", "colour", "colour by", "Colour by", "initialColor", "Data.bindPaged", "indexes", "index.on", "ends", "min", "max",
        "values", "Slice.bindRecords", "Schedule.events", "paged", "records", "#2172"],
    description: "Colour a Plan's events over a record too large to read whole: a print works' jobs, read a cell at a time on presses paged by name, coloured by their sheets or by customer with neither named. `Color.range` gives no `min` or `max` and `Color.category` no `values`: each is read off the index of the record that starts with its field (`index.on([\"sheets\"])`, `index.on([\"customer\"])`), which the page lists in `Data.bindPaged`'s `indexes` beside the jobs' interval, series and summary indexes. They are every job's, on screen or not, so a colour means one thing as the canvas scrolls.",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const jobs = $.let(Record.bind(planColorJobs));
            const entries = $.let(Data.bindPaged(planColorJobs));
            const slice = $.let(Slice.bindRecords("ex.planColorRecords", {
                rows: { source: Data.bindPaged(planColorPresses, { indexes: ["plan_color_presses_by_name"] }), label: "Presses", icon: { prefix: "fas", name: "print" } },
                job: {
                    // The indexes the canvas reads the jobs through, and one for each colouring.
                    source: Data.bindPaged(planColorJobs, {
                        indexes: ["plan_color_jobs_by_time", "plan_color_jobs_by_press_week", "plan_color_jobs_by_press_month", "plan_color_jobs_by_sheets", "plan_color_jobs_by_customer"],
                    }),
                    label: "Print jobs", fields: { start: { label: "Dates" } }, range: "start",
                },
            }));
            const axis = $.let(Plan.axis({
                window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-12T00:00:00Z") }, resolution: "day", now: new Date("2026-10-06T09:00:00Z"),
            }));
            return (
                <Plan
                    id="plan-color-records"
                    axis={axis}
                    slice={{ slice }}
                    vocabulary={{ rows: { one: "Press", other: "Presses" } }}
                    series={[Plan.series.resources(PlanColorPress, { key: "presses", title: "Presses", icon: "print", label: (press) => press.name })]}
                    events={{
                        job: Schedule.events(jobs, {
                            name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" }, entries,
                            color: {
                                sheets: Color.range(PlanColorJob, "sheets", { label: "Sheets" }),
                                customer: Color.category(PlanColorJob, "customer", { label: "Customer" }),
                            },
                        }),
                    }}
                    initialColor="sheets"
                    style={{ height: "420px" }}
                />
            );
        }}</Reactive>
    )),
    inputs: [],
});
