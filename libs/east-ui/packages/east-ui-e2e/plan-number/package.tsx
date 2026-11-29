/** @jsxImportSource @elaraai/e3-ui */
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The plan-number lab's package: event kinds on a `Plan.axis.number` scale over
 * days 0..16 (step 1, now 7.44), with lab batches A and B, instant Float samples
 * (`at: "day"`) on A at 1.5, 2.25 and 8.0, a Float treatment span (`start`..`end`)
 * on B from 3.0 to 5.5, and numeric-duration Treatment templates in the Events
 * library tab.
 *
 * @packageDocumentation
 */

import { DictType, East, FloatType, OptionType, StringType, StructType, none, some } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Data, Plan, Record, Schedule, ui } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A batch: a resource row on the numeric day axis. */
const Batch = StructType({ name: StringType });

/** A sample drawn from a batch at a fractional day number. */
const Sample = StructType({
    batch: StringType,
    day: FloatType,
    title: StringType,
    reading: OptionType(FloatType),
    note: StringType,
});

/** A treatment spanning a batch from `start` to `end` in days. */
const Treatment = StructType({
    batch: StringType,
    start: FloatType,
    end: FloatType,
    title: StringType,
    rate: OptionType(FloatType),
});

/** A treatment preset in the library: its name, duration in axis units, and own fields. */
const TreatmentTemplate = StructType({
    name: StringType,
    days: FloatType,
    values: StructType({ title: StringType, rate: OptionType(FloatType) }),
});

/** The batches: Batch A and Batch B. */
const batches = e3.record("lab_batches", DictType(StringType, Batch), {
    initial: new Map([
        ["A", { name: "Batch A" }],
        ["B", { name: "Batch B" }],
    ]),
});

/** The samples on Batch A: 1.5, 2.25 (Day 2), and 8.0 (past now = 7.44). */
const samples = e3.record("lab_samples", DictType(StringType, Sample), {
    initial: new Map([
        ["S-1", { batch: "A", day: 1.5, title: "Baseline", reading: some(11.4), note: "Initial pull" }],
        ["S-2", { batch: "A", day: 2.25, title: "Day 2 assay", reading: some(14.2), note: "Mid-cycle check" }],
        ["S-3", { batch: "A", day: 8.0, title: "Post-now check", reading: none, note: "Scheduled follow-up" }],
    ]),
    indexes: (index) => ({
        lab_samples_by_day: index.on(["day"]),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

/** The treatments on Batch B: one spanning day 3.0 to 5.5. */
const treatments = e3.record("lab_treatments", DictType(StringType, Treatment), {
    initial: new Map([
        ["T-1", { batch: "B", start: 3.0, end: 5.5, title: "Nutrient feed", rate: some(2.5) }],
    ]),
    indexes: (index) => ({
        lab_treatments_by_start: index.on(["start"]),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

/** The treatment presets for the library's Events tab. */
const treatmentTemplates = e3.record("lab_treatment_templates", DictType(StringType, TreatmentTemplate), {
    initial: new Map([
        ["feed", { name: "Nutrient feed", days: 2.5, values: { title: "Nutrient feed", rate: some(2.5) } }],
        ["wash", { name: "Buffer wash", days: 1.5, values: { title: "Buffer wash", rate: some(1.0) } }],
    ]),
    indexes: (index) => ({
        lab_treatment_templates_by_name: index.on(["name"]),
    }),
});

/** The Plan over the numeric day axis [0, 16), step 1, now 7.44. */
const planLab = ui("plan_lab", [], East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const batchesBound = $.let(Record.bind(batches, []));
        const samplesBound = $.let(Record.bind(samples));
        const treatmentsBound = $.let(Record.bind(treatments));
        const templatesBound = $.let(Data.bind(treatmentTemplates));
        const slice = $.let(Slice.bindRecords("lab.number", {
            treatmentTemplates: { source: Data.bindPaged(treatmentTemplates, { indexes: ["lab_treatment_templates_by_name"] }) },
        }));
        return (
            <Plan
                id="days"
                inspector
                slice={{ slice }}
                axis={Plan.axis.number({ window: { min: 0, max: 16 }, step: 1, now: 7.44 })}
                data={batchesBound.read()}
                series={[Plan.series.resources(Batch, { key: "batches", title: "Batches", label: (b) => b.name })]}
                events={{
                    sample: Schedule.events(samplesBound, {
                        name: "Sample", icon: "flask",
                        title: "title", at: "day",
                        resource: { field: "batch", of: "batches" },
                        fields: {
                            reading: Schedule.field.number({ label: "Reading" }),
                            note: Schedule.field.text({ label: "Note" }),
                        },
                    }),
                    treatment: Schedule.events(treatmentsBound, {
                        name: "Treatment", icon: "droplet",
                        title: "title", start: "start", end: "end",
                        resource: { field: "batch", of: "batches" },
                        fields: {
                            rate: Schedule.field.number({ label: "Rate" }),
                        },
                        templates: Schedule.templates(templatesBound.read(), {
                            name: (t) => t.name,
                            duration: (t) => t.days,
                            values: (t) => t.values,
                            source: "treatmentTemplates",
                        }),
                    }),
                }}
                library={[Plan.library.events()]}
                style={{ height: "calc(100vh - 48px)" }}
            />
        );
    }}</Reactive>
)));

export default e3.package("plan_number_lab", "1.0.0", planLab, batches, samples, treatments, treatmentTemplates);
