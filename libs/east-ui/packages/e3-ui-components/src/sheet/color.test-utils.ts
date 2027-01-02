/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Jobs, and batches of steps, whose app lists ways to colour them (test use,
 * east-workspace#2172), drawn on a Sheet and — the jobs — on a Record. What a
 * job is coloured by is one of each place a colour shows:
 *
 * - **customer**, by a field whose column holds words;
 * - **hours**, a number in five steps from 0 to 10, whose column holds it;
 * - **load**, by a function that names the hours' column;
 * - **zone**, by a field no column shows, which a job may have none of;
 * - **stage**, by a field whose column draws colours of its own;
 * - **limits**, by conditions;
 * - **code**, by a function that fails for a job whose code is one word.
 *
 * A batch's are its crew and its load, which its own row shows, and its status,
 * which it does not; a step's are its crew, under the batches' name for theirs,
 * and its hours.
 *
 * @packageDocumentation
 */

import { ArrayType, BooleanType, DateTimeType, DictType, East, FloatType, OptionType, StringType, StructType, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Format, Reactive, State, UIComponentType } from "@elaraai/east-ui/internal";
import { Color, Data, Record, Sheet } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import type { Example } from "../e3-web-mount.test-utils.js";

// ── Jobs ─────────────────────────────────────────────────────────────────────

/** A job. */
export const ColorJob = StructType({ customer: StringType, hours: OptionType(FloatType), stage: StringType, urgent: BooleanType, zone: OptionType(StringType), code: StringType });
type Job = ValueTypeOf<typeof ColorJob>;
const job = (customer: string, hours: number | undefined, stage: string, zone: string | undefined, code: string): Job =>
    ({ customer, hours: hours === undefined ? none : some(hours), stage, urgent: false, zone: zone === undefined ? none : some(zone), code });
/** Four jobs: the last with no hours, the third in no zone and with a code of one word. */
export const COLOR_JOBS: ReadonlyMap<string, Job> = new Map([
    ["J-1", job("Awl", 1.5, "planned", "North", "A 1")],
    ["J-2", job("Bolt", 7, "active", "South", "B 2")],
    ["J-3", job("Chuck", 4, "planned", undefined, "C")],
    ["J-4", job("Awl", undefined, "done", "North", "A 4")],
]);
export const colorJobs = e3.record("sheet_color_jobs", DictType(StringType, ColorJob), {
    initial: new Map(COLOR_JOBS), mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** One of the jobs, kept under its customer: a key its row builds. */
export const colorKeyedJobs = e3.record("sheet_color_keyed_jobs", DictType(StringType, ColorJob), {
    initial: new Map([["Bolt", COLOR_JOBS.get("J-2")!]]), mutations: (mutation) => ({ patch: mutation.patch() }),
});

const Stage = StructType({ key: StringType, label: StringType });
const STAGES = [{ key: "planned", label: "Planned" }, { key: "active", label: "Active" }, { key: "done", label: "Done" }];

/** The ways a job is coloured. */
export const JOB_COLOR = {
    customer: Color.category(ColorJob, "customer", { label: "Customer", values: ["Awl", "Bolt", "Chuck"] }),
    hours: Color.range(ColorJob, "hours", { label: "Hours", min: 0, max: 10 }),
    load: Color.category(ColorJob, (row) => row.hours.match({ some: (_$, hours) => hours.greater(3.0).ifElse(() => "Heavy", () => "Light"), none: () => "Light" }), { label: "Load", column: "hours", values: ["Light", "Heavy"] }),
    zone: Color.category(ColorJob, "zone", { label: "Zone", values: ["North", "South"] }),
    stage: Color.category(ColorJob, "stage", { label: "Stage" }),
    limits: Color.when(ColorJob, [
        { label: "Over 6 hours", color: "danger", if: (row) => row.hours.match({ some: (_$, hours) => hours.greater(6.0), none: () => false }) },
        { label: "Over 3 hours", color: "warning", if: (row) => row.hours.match({ some: (_$, hours) => hours.greater(3.0), none: () => false }) },
    ], { label: "Limits" }),
    code: Color.category(ColorJob, (row) => row.code.split(" ").get(1n), { label: "Code", values: ["1", "2", "4"] }),
};

/** What a test asks of a board of jobs. */
export interface ColorJobsOptions {
    /** Whether its app lists the colourings; it does unless given. */
    readonly listed?: boolean | undefined;
    /** The colourings it lists, by name, where not every one. */
    readonly only?: readonly string[] | undefined;
    /** The colouring it opens with; none unless given. */
    readonly initialColor?: string | undefined;
    /** Whether the jobs are read a page at a time. */
    readonly paged?: boolean | undefined;
    /** Whether it is read only. */
    readonly readOnly?: boolean | undefined;
    /** The column a phone pins; none unless given. */
    readonly pin?: "customer" | "hours" | "stage" | "code" | undefined;
}

/** Those of some colourings a board lists: every one, unless it says which. */
function listing<C>(colors: Readonly<Record<string, C>>, only: readonly string[] | undefined): { color: Record<string, C> } {
    const color: Record<string, C> = {};
    for (const [key, one] of Object.entries(colors)) if (only === undefined || only.includes(key)) color[key] = one;
    return { color };
}

let boards = 0;

/**
 * The jobs on a Sheet.
 *
 * @param options - Whether it lists its colourings, which it opens with, and how it reads the jobs
 * @returns It, as an example the harness mounts
 */
export function colorSheet({ listed = true, only, initialColor, paged = false, readOnly = false, pin }: ColorJobsOptions = {}): Example {
    const name = `sheet-color-${boards++}`, colors = listed ? { ...listing(JOB_COLOR, only), ...(initialColor !== undefined ? { initialColor } : {}) } : {};
    return { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(colorJobs));
        const stages = $.const(STAGES, ArrayType(Stage));
        const newRow = $.const(East.function([Sheet.Types.NewRow], Sheet.Types.Patch(ColorJob), () => Sheet.patch(ColorJob, { stage: "planned", urgent: false, code: "N 1" })));
        return Sheet({
            record: jobs, name, readOnly,
            ...(paged ? { window: Data.bindPaged(colorJobs) } : {}),
            registers: { stages: Sheet.register.members(stages, { kind: "stage", key: (row) => row.key, label: (row) => row.label }) },
            columns: {
                customer: Sheet.column.text(ColorJob, { header: "Customer" }),
                hours: Sheet.column.quantity(ColorJob, { header: "Hours", format: Format.Number({ minimumFractionDigits: 1n, maximumFractionDigits: 1n }) }),
                stage: Sheet.column.enum(ColorJob, "stages", { header: "Stage" }),
                code: Sheet.column.text(ColorJob, { header: "Code" }),
            },
            newRow,
            library: [Sheet.library.columns()],
            inspector: true,
            ...(pin === undefined ? {} : { narrow: { pin } }),
            ...colors,
        });
    }))) };
}

/**
 * The jobs on a Record, at a day its page would let a person choose, were any of it read at one.
 *
 * @param options - Whether it lists its colourings, which it opens with, and how it reads the jobs
 * @returns It, as an example the harness mounts
 */
export function colorRecord({ listed = true, only, initialColor, paged = false, readOnly = false }: ColorJobsOptions = {}): Example {
    const name = `record-color-${boards++}`, dayKey = `${name}.day`, colors = listed ? { ...listing(RECORD_COLOR, only), ...(initialColor !== undefined ? { initialColor } : {}) } : {};
    return { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(colorJobs));
        const stages = $.const(STAGES, ArrayType(Stage));
        const day = $.let(State.bind([DateTimeType], dayKey, new Date("2026-10-05T00:00:00Z")));
        return Record({
            record: jobs, name, readOnly, title: "Jobs", day: day.read(), onDayChange: day.write,
            ...(paged ? { window: Data.bindPaged(colorJobs) } : {}),
            registers: { stages: Record.register.members(stages, { kind: "stage", key: (row) => row.key, label: (row) => row.label }) },
            columns: {
                code: Record.column.title(ColorJob, { header: "Code" }),
                customer: Record.column.text(ColorJob, { header: "Customer" }),
                hours: Record.column.quantity(ColorJob, { header: "Hours", format: Format.Number({ minimumFractionDigits: 1n, maximumFractionDigits: 1n }) }),
                stage: Record.column.cycle(ColorJob, "stages", { header: "Stage" }),
                urgent: Record.column.boolean(ColorJob, { header: "Urgent" }),
            },
            edits: { insertRows: false },
            inspector: true,
            ...colors,
        });
    }))) };
}

/** The ways a job is coloured on a Record: a Sheet's, and whether it is urgent, by a column of checkboxes. */
export const RECORD_COLOR = { ...JOB_COLOR, urgent: Color.category(ColorJob, "urgent", { label: "Urgent" }) };

// ── Batches of steps ─────────────────────────────────────────────────────────

/** A batch's step. */
export const ColorStep = StructType({ id: StringType, step: StringType, crew: StringType, hours: OptionType(FloatType) });
type Step = ValueTypeOf<typeof ColorStep>;
/** A batch of steps. */
export const ColorBatch = StructType({ id: StringType, name: StringType, crew: StringType, load: FloatType, status: StringType, steps: ArrayType(ColorStep) });
type Batch = ValueTypeOf<typeof ColorBatch>;
const step = (name: string, crew: string, hours: number | undefined): Step => ({ id: name.toLowerCase(), step: name, crew, hours: hours === undefined ? none : some(hours) });
const batch = (name: string, crew: string, load: number, status: string, steps: Step[]): Batch => ({ id: name.toLowerCase(), name, crew, load, status, steps });
const BATCH_1 = batch("Benches", "Red", 4, "Open", [step("Cut", "Red", 1), step("Drill", "Blue", 3)]);
const BATCH_2 = batch("Shelves", "Blue", 9, "Held", [step("Sand", "Blue", 5)]);
/** Two batches: the first's crew is one of its steps' alone. */
export const COLOR_BATCHES: ReadonlyMap<string, Batch> = new Map([["B-1", BATCH_1], ["B-2", BATCH_2]]);
export const colorBatches = e3.record("sheet_color_batches", DictType(StringType, ColorBatch), {
    initial: new Map(COLOR_BATCHES), mutations: (mutation) => ({ patch: mutation.patch() }),
});
/** A batch, or a step in none. */
const ColorEntry = Sheet.Types.Entry(ColorBatch, "steps");
/** A week's work: a step in no batch before the two batches, and one after them. */
const ColorWork = StructType({ entries: ArrayType(ColorEntry) });
export const colorWork = e3.record("sheet_color_work", DictType(StringType, ColorWork), {
    initial: new Map([["W-1", { entries: [
        variant("row", step("Check", "Blue", 2)), variant("group", BATCH_1), variant("group", BATCH_2), variant("row", step("Sweep", "Red", undefined)),
    ] }]]),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** The ways a batch is coloured. */
export const BATCH_COLOR = {
    crew: Color.category(ColorBatch, "crew", { label: "Crew", values: ["Red", "Blue"] }),
    load: Color.range(ColorBatch, "load", { label: "Load", min: 0, max: 10 }),
    status: Color.category(ColorBatch, "status", { label: "Status", values: ["Open", "Held"] }),
    size: Color.category(ColorBatch, (row) => row.steps.size(), { label: "Steps", values: [1n, 2n, 3n] }),
};
/** The ways a step is coloured. */
export const STEP_COLOR = {
    crew: Color.category(ColorStep, "crew", { label: "Crew", values: ["Red", "Blue"] }),
    hours: Color.range(ColorStep, "hours", { label: "Hours", min: 0, max: 5 }),
    first: Color.category(ColorStep, (row) => row.step.substring(0n, 1n), { label: "Initial", values: ["C", "D", "S"] }),
};

const STEP_COLUMNS = {
    step: Sheet.column.text(ColorStep, { header: "Step" }),
    crew: Sheet.column.text(ColorStep, { header: "Crew" }),
    hours: Sheet.column.quantity(ColorStep, { header: "Hours", format: Format.Number({ minimumFractionDigits: 1n, maximumFractionDigits: 1n }) }),
};
const batchGroup = (listed: boolean, only: readonly string[] | undefined) => Sheet.group(ColorBatch, "steps", {
    title: "name", noun: { singular: "batch", plural: "batches" },
    cells: { crew: Sheet.group.cell.text(ColorBatch, "crew"), hours: Sheet.group.cell.quantity(ColorBatch, "load") },
    ...(listed ? listing(BATCH_COLOR, only) : {}),
});

/** What a test asks of a board of batches. */
export interface ColorBatchesOptions extends ColorJobsOptions {
    /** Whether steps in no batch stand between the batches: a week's work, one entry's rows. */
    readonly loose?: boolean | undefined;
}

/**
 * The batches on a grouped Sheet.
 *
 * @param options - Whether it lists its colourings, which it opens with, and how it reads the batches
 * @returns It, as an example the harness mounts
 */
export function colorBatchSheet({ listed = true, only, initialColor, paged = false, loose = false }: ColorBatchesOptions = {}): Example {
    const name = `sheet-color-batches-${boards++}`;
    const colors = listed ? { ...listing(STEP_COLOR, only), ...(initialColor !== undefined ? { initialColor } : {}) } : {};
    const group = batchGroup(listed, only);
    // A step of a week's work has an id of its own, minted for a new one; a batch's steps and a record's batches need none.
    const id = loose ? {} : { id: "" };
    return { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const newRow = $.const(East.function([Sheet.Types.NewRow], Sheet.Types.Patch(ColorStep), () => Sheet.patch(ColorStep, id)));
        const newGroup = $.const(East.function([Sheet.Types.NewGroup], Sheet.Types.Patch(ColorBatch), () => Sheet.patch(ColorBatch, { ...id, crew: "Red", load: 0, status: "Open", steps: [] })));
        if (loose) {
            const work = $.let(Record.bind(colorWork));
            return Sheet({ record: work, entry: { key: "W-1", rows: "entries", id: "id" }, name, columns: STEP_COLUMNS, group, inspector: true, newRow, newGroup, ...colors });
        }
        const batches = $.let(Record.bind(colorBatches));
        return Sheet({ record: batches, ...(paged ? { window: Data.bindPaged(colorBatches) } : {}), name, columns: STEP_COLUMNS, group, inspector: true, newRow, newGroup, ...colors });
    }))) };
}
