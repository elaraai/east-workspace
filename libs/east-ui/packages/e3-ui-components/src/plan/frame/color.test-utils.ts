/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A print works' two weeks on a Plan whose app lists ways to colour its events
 * (test use, east-workspace#2172): every way an event draws, in every state,
 * beside everything a Plan draws that takes no colour.
 *
 * - **Jobs**, bars on the presses: one of each state, two that overlap, one
 *   with no customer, one under way that the app's rule locks, two in the
 *   Backlog, and a template to make one from. Coloured by `customer`; by
 *   `sheets`, a number in five steps of the heat ramp; by `target`, the same
 *   number in the app's own colours around a middle; and by `long`, a list of
 *   conditions.
 * - **Proofs**, tiles in the studio; **shifts**, chips on the crew; **stops**,
 *   marks on the presses, one of them an exception. Coloured by `customer`,
 *   under the jobs' name for theirs.
 * - **Services**, bars of a kind that lists no colouring.
 * - **Rows from `series`**: runs with a decision, in a band over them; marks;
 *   a heat row; a chart; stacked bars with a legend; and a link between two jobs.
 *
 * {@link colorPlan} draws the same Plan with the colourings or with none,
 * which is what the shared check compares
 * (`../../shared/color/color-by.test-utils.ts`).
 *
 * @packageDocumentation
 */

import { ArrayType, DateTimeType, DictType, East, FloatType, NullType, OptionType, StringType, StructType, VariantType, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { EventStateType } from "@elaraai/east-ui";
import { Chart, Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Color, Data, Func, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import type { Example } from "../../e3-web-mount.test-utils.js";

// ── The records ──────────────────────────────────────────────────────────────

/** A row of the works: a press, its crew, or the studio its proofs are made in. */
const ColorRow = StructType({ name: StringType, what: VariantType({ press: NullType, crew: NullType, studio: NullType }) });
/** The works' rows. */
export const colorRows = e3.record("color_rows", DictType(StringType, ColorRow), {
    initial: new Map([
        ["p1", { name: "Press 1", what: variant("press", null) }],
        ["p2", { name: "Press 2", what: variant("press", null) }],
        ["p3", { name: "Press 3", what: variant("press", null) }],
        ["crew", { name: "Crew", what: variant("crew", null) }],
        ["studio", { name: "Studio", what: variant("studio", null) }],
    ]),
});

/** A print job. */
export const ColorJob = StructType({
    title: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType), press: OptionType(StringType),
    state: EventStateType, sheets: FloatType, customer: OptionType(StringType), note: StringType,
});
type Job = ValueTypeOf<typeof ColorJob>;
/** A day and an hour of October 2026, in UTC: Monday is the 5th. */
export const october = (day: number, hour = 0): Date => new Date(Date.UTC(2026, 9, day, hour));
const job = (title: string, press: string, from: Date, to: Date, state: Job["state"], sheets: number, customer: Job["customer"]): Job =>
    ({ title, start: some(from), end: some(to), press: some(press), state, sheets, customer, note: "" });
const waiting = (title: string, sheets: number, customer: Job["customer"]): Job =>
    ({ title, start: none, end: none, press: none, state: variant("estimated", null), sheets, customer, note: "" });

/** The print jobs, by their keys: each named for what it shows. */
export const colorJobs = e3.record("color_jobs", DictType(StringType, ColorJob), {
    initial: new Map([
        ["actual", job("Brochures", "p1", october(5, 6), october(7), variant("actual", null), 12000, some("Awl Arts"))],
        ["proposed", job("Posters", "p1", october(8), october(10), variant("proposed", variant("added", null)), 6000, some("Bolt Books"))],
        ["progress", job("Catalogue", "p1", october(13), october(15, 12), variant("in-progress", null), 45000, some("Chuck Cafe"))],
        ["confirmed", job("Season guide", "p1", october(16), october(18), variant("confirmed", null), 24000, some("Awl Arts"))],
        ["estimated", job("Menus", "p2", october(5), october(7), variant("estimated", null), 30000, some("Bolt Books"))],
        ["rejected", job("Flyers", "p2", october(8), october(9, 12), variant("rejected", null), 18000, some("Chuck Cafe"))],
        ["removed", job("Gift tags", "p2", october(10), october(11, 12), variant("proposed", variant("removed", null)), 9000, some("Awl Arts"))],
        ["nobody", job("Test sheets", "p2", october(12), october(14), variant("confirmed", null), 36000, none)],
        ["unsaved", job("Programmes", "p2", october(15), october(17), variant("confirmed", null), 15000, some("Bolt Books"))],
        ["early", job("Calendars", "p3", october(5), october(7, 12), variant("confirmed", null), 8000, some("Chuck Cafe"))],
        ["late", job("Diaries", "p3", october(6), october(9), variant("confirmed", null), 21000, some("Awl Arts"))],
        ["clash", job("Labels", "p3", october(12), october(14), variant("confirmed", null), 50000, some("Chuck Cafe"))],
        ["wait1", waiting("Tickets", 16000, some("Bolt Books"))],
        ["wait2", waiting("Stickers", 32000, none)],
    ]),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** What a new job is made from, which the rail narrows. */
const ColorTemplate = StructType({
    name: StringType, group: StringType, values: StructType({ title: StringType, state: EventStateType, sheets: FloatType, customer: OptionType(StringType), note: StringType }),
});
export const colorTemplates = e3.record("color_templates", DictType(StringType, ColorTemplate), {
    initial: new Map([["reprint", { name: "Reprint", group: "Jobs", values: { title: "Reprint", state: variant("proposed", variant("added", null)), sheets: 5000, customer: some("Awl Arts"), note: "" } }]]),
    indexes: (index) => ({ color_templates_by_group: index.on(["group"]) }),
});

/** A service on a press, of a kind that lists no colouring. */
const ColorService = StructType({ title: StringType, start: DateTimeType, end: DateTimeType, press: StringType, state: EventStateType });
export const colorServices = e3.record("color_services", DictType(StringType, ColorService), {
    initial: new Map([["service", { title: "Roller service", start: october(16), end: october(17, 12), press: "p3", state: variant("confirmed", null) }]]),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** A stop on a press, at one instant: one that is late is an exception. */
const ColorStop = StructType({ title: StringType, at: DateTimeType, press: StringType, status: VariantType({ fine: NullType, late: NullType }), customer: OptionType(StringType) });
export const colorStops = e3.record("color_stops", DictType(StringType, ColorStop), {
    initial: new Map([
        ["plates", { title: "Plates ready", at: october(10, 12), press: "p1", status: variant("fine", null), customer: some("Awl Arts") }],
        ["ink", { title: "Ink change", at: october(12, 6), press: "p1", status: variant("fine", null), customer: none }],
        ["late", { title: "Plates late", at: october(14, 18), press: "p2", status: variant("late", null), customer: some("Chuck Cafe") }],
    ]),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** A crew's shift, a chip over its days. */
const ColorShift = StructType({ title: StringType, start: DateTimeType, end: DateTimeType, crew: StringType, state: EventStateType, customer: OptionType(StringType) });
export const colorShifts = e3.record("color_shifts", DictType(StringType, ColorShift), {
    initial: new Map([
        ["worked", { title: "Early", start: october(5), end: october(7), crew: "crew", state: variant("actual", null), customer: some("Awl Arts") }],
        ["booked", { title: "Late", start: october(7), end: october(9), crew: "crew", state: variant("confirmed", null), customer: some("Bolt Books") }],
        ["asked", { title: "Night", start: october(9), end: october(11), crew: "crew", state: variant("proposed", variant("recommended", null)), customer: some("Chuck Cafe") }],
        ["nobody", { title: "Training", start: october(12), end: october(14), crew: "crew", state: variant("confirmed", null), customer: none }],
        ["dropped", { title: "Overtime", start: october(15), end: october(17), crew: "crew", state: variant("rejected", null), customer: some("Awl Arts") }],
    ]),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** A proof, a tile on its day. */
const ColorProof = StructType({ title: StringType, at: DateTimeType, studio: StringType, state: EventStateType, customer: OptionType(StringType) });
type Proof = ValueTypeOf<typeof ColorProof>;
const proof = (title: string, at: Date, state: Proof["state"], customer: Proof["customer"]): Proof => ({ title, at, studio: "studio", state, customer });
/** The proofs: one of each state, and eight on one day, which fold into a `+n`. */
export const colorProofs = e3.record("color_proofs", DictType(StringType, ColorProof), {
    initial: new Map([
        ["done", proof("Cover", october(5, 9), variant("actual", null), some("Awl Arts"))],
        ["doing", proof("Insert", october(6, 9), variant("in-progress", null), some("Bolt Books"))],
        ["booked", proof("Poster", october(7, 9), variant("confirmed", null), some("Chuck Cafe"))],
        ["asked", proof("Menu", october(8, 9), variant("proposed", variant("added", null)), some("Awl Arts"))],
        ["nobody", proof("Test", october(9, 9), variant("confirmed", null), none)],
        ["dropped", proof("Tag", october(10, 9), variant("rejected", null), some("Bolt Books"))],
        ...Array.from({ length: 8 }, (_x, i): [string, Proof] => [`many${i}`, proof(`Sheet ${i + 1}`, october(13, 8 + i), variant("confirmed", null), some("Awl Arts"))]),
    ]),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** The paper in hand, by its kind, each day of the first week. */
const ColorStock = StructType({ name: StringType, stock: DictType(DateTimeType, DictType(StringType, FloatType)) });
export const colorStock = e3.record("color_stock", DictType(StringType, ColorStock), {
    initial: new Map([["paper", {
        name: "Paper in hand",
        stock: new Map(Array.from({ length: 14 }, (_x, day): [Date, Map<string, number>] => [october(5 + day), new Map([["board", 18 + day], ["coated", 40 - day], ["uncoated", 22]])])),
    }]]),
});
/** The sheets printed in a day. */
const PrintedDay = StructType({ day: DateTimeType, sheets: FloatType });
/** The kinds of paper, as the app colours them. */
const PAPERS = [
    { key: "coated", label: "Coated", color: "brand.solid" },
    { key: "uncoated", label: "Uncoated", color: "accent.teal" },
    { key: "board", label: "Board", color: "accent.orange" },
] as const;

const ColorJobs = colorJobs.type;
/** What the optimiser answers: a patch of every kind the Plan edits. */
const ColorAnswer = Plan.Types.OptimiseResult({ job: ColorJobs, proof: colorProofs.type, service: colorServices.type, shift: colorShifts.type, stop: colorStops.type });
/** The works' optimiser: it puts every job in the Backlog on the third press, from the window's sixth day. */
export const colorOptimise = e3.function("color_optimise", {
    inputs: [colorJobs], drafts: [colorJobs], args: [Plan.Types.OptimiseRequest], output: ColorAnswer,
}, ($, jobs, request) => {
    const before = $.let(new Map(), ColorJobs), after = $.let(new Map(), ColorJobs);
    $.for(jobs, ($2, row, key) => {
        $2.if(row.start.hasTag("none"), ($3) => {
            $3(before.insert(key, row));
            $3(after.insert(key, {
                title: row.title, start: some(request.from.addDays(5n)), end: some(request.from.addDays(7n)), press: some("p3"),
                state: row.state, sheets: row.sheets, customer: row.customer, note: row.note,
            }));
        });
    });
    // The other kinds as they are.
    const proofs = $.const(new Map(), colorProofs.type), services = $.const(new Map(), colorServices.type);
    const shifts = $.const(new Map(), colorShifts.type), stops = $.const(new Map(), colorStops.type);
    return { events: {
        job: East.diff(before, after), proof: East.diff(proofs, proofs), service: East.diff(services, services), shift: East.diff(shifts, shifts), stop: East.diff(stops, stops),
    } };
});

/** What the board's package holds, for the harness and for a page. */
export const COLOR_RECORDS = { colorRows, colorJobs, colorTemplates, colorServices, colorStops, colorShifts, colorProofs, colorStock, colorOptimise };

// ── The Plan ─────────────────────────────────────────────────────────────────

/** A job's ways to be coloured. */
const JOB_COLORS = {
    customer: Color.category(ColorJob, "customer", { label: "Customer" }),
    sheets: Color.range(ColorJob, "sheets", { label: "Sheets", min: 0, max: 50000 }),
    target: Color.range(ColorJob, "sheets", { label: "Against target", min: 0, max: 50000, middle: 25000, colors: ["green", "yellow", "red"] }),
    long: Color.when(ColorJob, [
        { label: "Over 40,000 sheets", color: "danger", if: (row) => row.sheets.greater(40000.0) },
        { label: "Over 20,000 sheets", color: "warning", if: (row) => row.sheets.greater(20000.0) },
    ], { label: "Long runs" }),
};

/** What a test asks of the Plan. */
export interface ColorPlanOptions {
    /** Whether its app lists the colourings; it does unless given. */
    readonly listed?: boolean | undefined;
    /** The colouring it opens with; none unless given. */
    readonly initialColor?: string | undefined;
    /** Its columns: days unless given. */
    readonly resolution?: "day" | "week" | undefined;
}

/**
 * The works' Plan over the fortnight of Monday 5 October 2026 (see the module docs).
 *
 * @param options - Whether it lists its colourings, the one it opens with, and its columns
 * @returns It, as an example the harness mounts
 */
export const colorPlan = ({ listed = true, initialColor, resolution = "day" }: ColorPlanOptions = {}): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const rows = $.let(Data.bind(colorRows));
        const stock = $.let(Data.bind(colorStock));
        const jobs = $.let(Record.bind(colorJobs)), services = $.let(Record.bind(colorServices)), stops = $.let(Record.bind(colorStops));
        const shifts = $.let(Record.bind(colorShifts)), proofs = $.let(Record.bind(colorProofs));
        const printed = $.const([{ day: october(6), sheets: 12 }, { day: october(7), sheets: 20 }], ArrayType(PrintedDay));
        const templates = $.let(Data.bind(colorTemplates));
        const slice = $.let(Slice.bindRecords("plan-color", {
            jobTemplates: { source: Data.bindPaged(colorTemplates, { indexes: ["color_templates_by_group"] }), fields: { group: { label: "Template" } } },
        }));
        return Plan({
            id: "color", slice: { slice }, inspector: true, library: [Plan.library.backlog(), Plan.library.events()], optimise: Func.bind(colorOptimise),
            axis: Plan.axis({ window: { min: october(5), max: october(19) }, resolution, resolutions: ["day", "week"], now: october(14, 9) }),
            data: rows.read(),
            series: [Plan.series.kinds(ColorRow, "what", {
                press: { key: "presses", title: "Presses", icon: "print", label: (row) => row.name },
                crew: { key: "crews", title: "Crews", icon: "user-group", label: (row) => row.name },
                studio: { key: "studios", title: "Studio", icon: "image", label: (row) => row.name },
            })],
            events: {
                job: Schedule.events(jobs, {
                    name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" }, state: "state",
                    quantity: { field: "sheets", unit: "sheets" }, locked: (row) => row.state.hasTag("in-progress"),
                    backlog: { duration: (row) => variant("hours", row.sheets.divide(1000.0)) },
                    templates: Schedule.templates(templates.read(), {
                        name: (row) => row.name, group: (row) => some(row.group), duration: () => variant("hours", 24.0), values: (row) => row.values, source: "jobTemplates",
                    }),
                    fields: { customer: Schedule.field.text({ label: "Customer" }), note: Schedule.field.text({ label: "Note" }) },
                    ...(listed ? { color: JOB_COLORS } : {}),
                }),
                service: Schedule.events(services, { name: "Service", icon: "wrench", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" }, state: "state" }),
                stop: Schedule.events(stops, {
                    name: "Stop", icon: "flag", draw: "marks", title: "title", at: "at", resource: { field: "press", of: "presses" },
                    status: { field: "status", cases: { fine: { label: "On time", tone: variant("success", null), ring: false }, late: { label: "Late", tone: variant("warning", null), ring: true } } },
                    ...(listed ? { color: { customer: Color.category(ColorStop, "customer", { label: "Customer" }) } } : {}),
                }),
                shift: Schedule.events(shifts, {
                    name: "Shift", icon: "user-clock", draw: "cards", title: "title", start: "start", end: "end", resource: { field: "crew", of: "crews" }, state: "state",
                    ...(listed ? { color: { customer: Color.category(ColorShift, "customer", { label: "Customer" }) } } : {}),
                }),
                proof: Schedule.events(proofs, {
                    name: "Proof", icon: "image", draw: "buckets", title: "title", at: "at", resource: { field: "studio", of: "studios" }, state: "state",
                    ...(listed ? { color: { customer: Color.category(ColorProof, "customer", { label: "Customer" }) } } : {}),
                }),
            },
            rows: [
                Plan.span({ key: "works", label: "Building works", rollup: "union", rows: [
                    Plan.span({
                        key: "wiring", label: "Wiring",
                        runs: [Plan.run({ key: "isolate", start: october(5), end: october(8), label: "Isolate", state: "actual" }), Plan.run({ key: "rewire", start: october(8), end: october(11), label: "Rewire", state: "confirmed" })],
                        decisions: [Plan.decision({ key: "go", at: october(8), applied: false })],
                    }),
                ] }),
                Plan.events({ key: "dates", label: "Dates", marks: [
                    Plan.mark({ key: "open", at: october(9), kind: "milestone", label: "Open day" }), Plan.mark({ key: "audit", at: october(13), kind: "exception", label: "Audit" }),
                ] }),
                Plan.heat({ key: "busy", label: "Busy", cells: Plan.heatCells(
                    East.value([{ at: Plan.at.time(october(6)), value: some(40), label: none }, { at: Plan.at.time(october(7)), value: some(96), label: none }], ArrayType(Plan.Types.HeatCell)),
                    { min: 0, max: 100, warnAt: 95 }) }),
                Plan.chart({ key: "output", label: "Sheets a day", height: "spark", layers: [Chart.Column(printed, { x: (row) => row.day, y: (row) => row.sheets })] }),
                Plan.over(stock.read(), [Plan.series.heat(ColorStock, {
                    key: "stock", title: "Stock", label: (row) => row.name,
                    cells: (row) => Plan.barCells(row.stock.toArray((_$2, values, at) => East.value({ at: Plan.at.time(at), values, label: none }, Plan.Types.BarCell)),
                        { stages: PAPERS, max: 100.0, outline: true, fold: "mean", legendTitle: "Paper in hand" }),
                })]),
            ],
            links: [Plan.link({ key: "cover", from: Plan.eventRef("job", "actual"), to: Plan.eventRef("job", "confirmed") })],
            ...(listed && initialColor !== undefined ? { initialColor } : {}),
        });
    }))),
});
