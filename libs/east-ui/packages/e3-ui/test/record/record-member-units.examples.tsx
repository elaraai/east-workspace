/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * A quantity column from data printing a unit per member (east-workspace#1844):
 * a print works' jobs, with what each used of each material — ink weighed in
 * kg, paper counted in sheets, foil measured in m, and plates counted with no
 * unit at all — a column a material, each printing the unit its material
 * carries; and its run's make-ready, running time and waste, a column a field
 * of a struct, each with a unit of its own.
 */

import { DictType, East, FloatType, OptionType, StringType, StructType, example, none, some } from "@elaraai/east";
import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Data, Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A material the works buys in: its name, and the unit it is measured in, where it is measured in one. */
export const Material = StructType({ name: StringType, unit: OptionType(StringType) });

/** A job's run: the hours its make-ready and its running took, and the sheets it spoiled — each once it is known. */
export const Run = StructType({ makeready: OptionType(FloatType), running: OptionType(FloatType), waste: OptionType(FloatType) });

/** A job: its name, what it used of each material by the material's code, and its run. */
export const Job = StructType({ name: StringType, used: DictType(StringType, FloatType), run: Run });

/** The materials, by code. Plates are counted, and carry no unit. */
export const recordMemberUnitsMaterials = e3.record("record_member_units_materials", DictType(StringType, Material), {
    initial: new Map([
        ["M-01", { name: "Cyan ink", unit: some("kg") }],
        ["M-02", { name: "Paper 130gsm", unit: some("sheets") }],
        ["M-03", { name: "Gold foil", unit: some("m") }],
        ["M-04", { name: "Plates", unit: none }],
    ]),
});

/** The jobs. The business cards are still on the press: their running time and waste are not known yet. */
export const recordMemberUnitsJobs = e3.record("record_member_units_jobs", DictType(StringType, Job), {
    initial: new Map([
        ["J-101", {
            name: "Autumn catalogue",
            used: new Map([["M-01", 12.5], ["M-02", 24000.0], ["M-04", 8.0]]),
            run: { makeready: some(0.75), running: some(6.5), waste: some(380.0) },
        }],
        ["J-102", {
            name: "Gift box sleeves",
            used: new Map([["M-01", 3.2], ["M-02", 4000.0], ["M-03", 120.0], ["M-04", 4.0]]),
            run: { makeready: some(1.5), running: some(2.25), waste: some(150.0) },
        }],
        ["J-103", {
            name: "Business cards",
            used: new Map([["M-01", 0.4], ["M-02", 1500.0], ["M-04", 2.0]]),
            run: { makeready: some(0.5), running: none, waste: none },
        }],
    ]),
    mutations: (mutation) => ({
        // The jobs' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const recordMemberUnits = example({
    keywords: ["Record", "columns from data", "each", "unit", "units", "unit per member", "unit per field", "measured", "kg", "sheets",
        "Record.register.members", "Record.column.quantity", "quantity", "#1844"],
    description: "A quantity column from data printing a unit per member: over a register, the unit each member carries — `unit` on `Record.register.members`, an accessor over the member's row returning an Option of one — and over a struct's fields, `unit` a record keyed as `each` is, a unit for each field. A print works' jobs: what each used of each material, a column a material, ink printing kg, paper sheets and foil m, and plates — which carry no unit — printing none; and its run's make-ready and running hours and its waste in sheets, a column a field. Each value's unit stands beside it in the cell, in the strip while it is edited, and in Details. A field the record leaves out prints none; one String `unit` is every column's, and over a register stands over every member's own",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const jobs = $.let(Record.bind(recordMemberUnitsJobs));
            const materialRows = $.let(Data.bind(recordMemberUnitsMaterials));
            return (
                <Box height="300px">
                    <Record
                        record={jobs}
                        title="Jobs"
                        noun={{ singular: "job", plural: "jobs" }}
                        // The jobs come from the works' schedule: this page records what they used, and adds none.
                        edits={{ insertRows: false }}
                        // Details: the selected job, each material's use a line of its own, in its unit.
                        inspector
                        registers={{
                            // Each material carries the unit it is measured in.
                            materials: Record.register.members(materialRows.read(), {
                                kind: "material", key: (_material, code) => code, label: (material) => material.name, unit: (material) => material.unit,
                            }),
                        }}
                        columns={{
                            name: Record.column.title(Job, { header: "Job", width: "176px" }),
                            // A column a material, each printing the unit its material carries.
                            used: Record.column.quantity(Job, { each: "materials", width: "120px" }),
                            // A column a field of the run, each with a unit of its own.
                            run: Record.column.quantity(Job, {
                                each: { makeready: "Make-ready", running: "Running", waste: "Waste" },
                                unit: { makeready: "h", running: "h", waste: "sheets" },
                                width: "120px",
                            }),
                        }}
                        name="recordMemberUnits"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
