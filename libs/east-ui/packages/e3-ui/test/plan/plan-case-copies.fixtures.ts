/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * One record of every kind of step, drawn from the copies a series index holds
 * of its steps (#1826): a print works' press runs, setups and crew shifts, as
 * `plan-case-kinds` has them, each step holding beside what a tile draws what
 * only the inspector reads — its operator and its notes — and a run and a
 * shift waiting with no time, in the backlog. Its steps are filed by machine
 * a week at a time three ways: as their tiles, each holding the step's
 * `kind`, whose case says which kind's it is; as labels, which leave the
 * `kind` out; and as their rows. The fixture the specs of a kind of one
 * case drawn from copies read, on no page of the showcase.
 *
 * @packageDocumentation
 */

import { DateTimeType, DictType, East, FloatType, IntegerType, NullType, OptionType, StringType, StructType, VariantType, none, some, variant } from "@elaraai/east";
import { EventStateType } from "@elaraai/east-ui";
import * as e3 from "@elaraai/e3";

/** What a machine of the works is. */
export const CopyMachineKind = VariantType({ crew: NullType, press: NullType });

/** A machine: its name, and what it is. */
export const CopyMachine = StructType({ name: StringType, what: CopyMachineKind });

/** The works' machines: two presses and two crews, read a page at a time by name. */
export const copyMachines = e3.record("plan_copy_machines", DictType(StringType, CopyMachine), {
    initial: new Map([
        ["C1", { name: "Crew 1", what: variant("crew", null) }],
        ["C2", { name: "Crew 2", what: variant("crew", null) }],
        ["P1", { name: "Press 1", what: variant("press", null) }],
        ["P2", { name: "Press 2", what: variant("press", null) }],
    ]),
    indexes: (index) => ({
        // The machines by name: the rail's order.
        plan_copy_machines_by_name: index.on(["name"]),
    }),
});

/** The machine a step is on: a press or a crew, by its case, each holding the machine's key. */
export const CopyStepOn = VariantType({ crew: StringType, press: StringType });

/** What a step is: a run of sheets, a press's setup, or a crew's shift, each case holding its own fields. */
export const CopyStepKind = VariantType({
    run: StructType({ title: StringType, sheets: FloatType }),
    setup: StructType({ plates: IntegerType }),
    shift: StructType({ people: IntegerType }),
});

/**
 * A step: its machine, its times — none for a step waiting in the backlog — the lifecycle it wears and what it is, and its
 * operator and notes, which no tile draws.
 */
export const CopyStep = StructType({
    on: CopyStepOn, start: OptionType(DateTimeType), end: OptionType(DateTimeType), state: EventStateType, kind: CopyStepKind,
    operator: OptionType(StringType), notes: StringType,
});

/** What a step's tile draws: its machine, its times, its lifecycle and what it is, whose case says which kind's it is. */
export const CopyStepTile = StructType({ on: CopyStepOn, start: OptionType(DateTimeType), end: OptionType(DateTimeType), state: EventStateType, kind: CopyStepKind });

/** A step's label: what its tile draws but what the step is, its case's name in its place. */
export const CopyStepLabel = StructType({ on: CopyStepOn, start: OptionType(DateTimeType), end: OptionType(DateTimeType), state: EventStateType, label: StringType });

/**
 * The steps of the week of Monday 5 October 2026 — each press's setups and the runs after them, and each crew's shifts —
 * and a run and a shift waiting in the backlog.
 */
export const copySteps = e3.record("plan_copy_steps", DictType(StringType, CopyStep), {
    initial: new Map([
        ["S-01", { on: variant("press", "P1"), start: some(new Date("2026-10-05T06:00:00Z")), end: some(new Date("2026-10-05T07:00:00Z")),
            state: variant("actual", null), kind: variant("setup", { plates: 4n }), operator: some("Ada"), notes: "Plates from stock" }],
        ["S-02", { on: variant("press", "P1"), start: some(new Date("2026-10-05T07:00:00Z")), end: some(new Date("2026-10-05T15:00:00Z")),
            state: variant("actual", null), kind: variant("run", { title: "Brochures", sheets: 40000 }), operator: some("Ada"), notes: "" }],
        ["S-03", { on: variant("press", "P1"), start: some(new Date("2026-10-06T06:00:00Z")), end: some(new Date("2026-10-06T06:30:00Z")),
            state: variant("confirmed", null), kind: variant("setup", { plates: 2n }), operator: none, notes: "" }],
        ["S-04", { on: variant("press", "P1"), start: some(new Date("2026-10-06T06:30:00Z")), end: some(new Date("2026-10-06T12:00:00Z")),
            state: variant("confirmed", null), kind: variant("run", { title: "Catalogues", sheets: 24000 }), operator: none, notes: "Proof first" }],
        ["S-05", { on: variant("press", "P2"), start: some(new Date("2026-10-05T08:00:00Z")), end: some(new Date("2026-10-05T09:00:00Z")),
            state: variant("actual", null), kind: variant("setup", { plates: 8n }), operator: some("Ben"), notes: "" }],
        ["S-06", { on: variant("press", "P2"), start: some(new Date("2026-10-05T09:00:00Z")), end: some(new Date("2026-10-06T03:00:00Z")),
            state: variant("in-progress", null), kind: variant("run", { title: "Posters", sheets: 60000 }), operator: some("Ben"), notes: "" }],
        ["S-07", { on: variant("crew", "C1"), start: some(new Date("2026-10-05T06:00:00Z")), end: some(new Date("2026-10-05T14:00:00Z")),
            state: variant("actual", null), kind: variant("shift", { people: 3n }), operator: none, notes: "" }],
        ["S-08", { on: variant("crew", "C1"), start: some(new Date("2026-10-06T06:00:00Z")), end: some(new Date("2026-10-06T14:00:00Z")),
            state: variant("confirmed", null), kind: variant("shift", { people: 3n }), operator: none, notes: "" }],
        ["S-09", { on: variant("crew", "C2"), start: some(new Date("2026-10-05T14:00:00Z")), end: some(new Date("2026-10-05T22:00:00Z")),
            state: variant("actual", null), kind: variant("shift", { people: 2n }), operator: none, notes: "Short a hand" }],
        // Waiting with no time: a run for Press 2, and a shift for Crew 2.
        ["S-10", { on: variant("press", "P2"), start: none, end: none,
            state: variant("estimated", null), kind: variant("run", { title: "Leaflets", sheets: 16000 }), operator: none, notes: "" }],
        ["S-11", { on: variant("crew", "C2"), start: none, end: none,
            state: variant("estimated", null), kind: variant("shift", { people: 2n }), operator: none, notes: "" }],
    ]),
    indexes: (index) => ({
        // The steps a window holds, and its count: what the rail's `step` source narrows them through.
        plan_copy_steps_by_time: index.interval({ from: "start", to: "end" }),
        // The steps' tiles by machine and week, each a copy of its step holding its `kind` — what a Plan draws every kind
        // of step from, each held to its case by its tile's own `kind`.
        plan_copy_step_tiles_by_machine_week: index.flatSeries({ key: "on", from: "start", to: "end", tile: "week" }, {
            value: East.function([StringType, CopyStep], CopyStepTile, (_$, _id, step) => ({
                on: step.on, start: step.start, end: step.end, state: step.state, kind: step.kind,
            })),
        }),
        // The steps' labels by machine and week, copies that leave their `kind` out: a kind of one case drawn from them
        // has no case to be held to, and a Plan refuses it, naming the field.
        plan_copy_step_labels_by_machine_week: index.flatSeries({ key: "on", from: "start", to: "end", tile: "week" }, {
            value: East.function([StringType, CopyStep], CopyStepLabel, (_$, _id, step) => ({
                on: step.on, start: step.start, end: step.end, state: step.state, label: step.kind.getTag(),
            })),
        }),
        // The steps by machine and week, each its row: a source listing it beside either copies' index is refused.
        plan_copy_steps_by_machine_week: index.flatSeries({ key: "on", from: "start", to: "end", tile: "week" }),
        // How busy each machine is a month: what the Plan shades from, zoomed out past what it draws.
        plan_copy_steps_by_machine_month: index.summary({ key: "on", from: "start", to: "end", tile: "month" }),
    }),
    mutations: (mutation) => ({
        // The steps' patch door: a Save of every kind commits through it, in one request.
        patch: mutation.patch(),
    }),
});
