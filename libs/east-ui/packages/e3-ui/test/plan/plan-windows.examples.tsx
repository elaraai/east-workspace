/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

import {
    DateTimeType,
    DictType,
    East,
    IntegerType,
    OptionType,
    SetType,
    SortedMap,
    StringType,
    StructType,
    compareFor,
    example,
    none,
    some,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";
import { PrintJob, PrintJobKey, PrintKeyedJobs, PrintPress } from "./plan-events.examples.js";

// A Plan over records too large to read whole (#1199, `Plan Builder Spec.md`
// §9.11, PB54–PB55, #1541): a print works of 2,000 presses and the jobs on them,
// read a window at a time. The presses are generated where data is made — a
// task of the dataflow, from their count — and are the canvas's rows, paged
// 200 to a window as it scrolls (`data`, a paged read of them, laid out by a
// `Plan.series.resources`); the key search seeks a press by its key, and a job
// lands on the press its `press` field names. The jobs are a record narrowed through the Plan's one rail
// (#1344): its `job` source lists their interval index, their series index and
// their summary (#1039), so the canvas reads the jobs a cell at a time — those
// of the presses around the rows in view, over the weeks the window touches —
// and shades each press's months from the summary zoomed out; the window, its
// count and the jobs with no start, the backlog, are the interval index's. An
// event kind on rows read a page at a time is read so, or the Plan refuses it. One job is
// read by its key through the record's own entries (`entries`), and every edit
// is a draft of a session over the record's revision. The day index and the
// backlog index a kind reads without a slice (`Schedule.events`' `window` and
// `backlogWindow`) are declared beside them: a Calendar with no rail reads the
// record through them. In `planSeriesByHall` (#1344) the presses are a record
// of their own, the rail's `rows` source, which it narrows by hall through an
// index of it, the canvas paging the narrowing's presses.

// ============================================================================
// The presses — generated where data is made
// ============================================================================

/** How many presses the works runs: a small authored constant, the presses themselves generated when the dataflow runs. */
export const planWindowPressCount = e3.input("plan_window_press_count", IntegerType, variant("value", 2_000n));

/** A press's key: `P-` and its number plus 1,000 — fixed width, so key order is number order. */
const pressKey = East.function([IntegerType], StringType, (_$, n) => East.str`P-${n.add(1_001n)}`);

/**
 * The presses, generated from their count, by key: each named by its number,
 * in one of eight halls, printing 6,000 to 15,000 sheets an hour.
 */
export const generateWindowPresses = East.function([IntegerType], DictType(StringType, PrintPress), (_$, count) =>
    East.Array.range(0n, count).toDict(
        (_$2, n) => pressKey(n),
        (_$2, n) => ({
            name: East.str`Press ${n.add(1_001n)}`,
            hall: East.str`Hall ${n.remainder(8n).add(1n)}`,
            sheets_per_hour: n.remainder(10n).multiply(1_000n).add(6_000n).toFloat(),
        }),
    ));

/** The task that generates the presses. */
export const planWindowPresses = e3.task("plan_window_presses", [planWindowPressCount], generateWindowPresses);

/**
 * The works' 2,000 presses as a record of their own (#1344): the presses
 * `generateWindowPresses` makes, stored, so the rail narrows them — the rail's
 * `rows` source is an index of the record its rows are read from.
 */
export const planSeriesPresses = e3.record("plan_series_presses", DictType(StringType, PrintPress), {
    initial: () => East.compile(generateWindowPresses, [])(2_000n),
    indexes: (index) => ({
        // The presses by hall (#1344): each hall's presses, in their key order — what
        // the rail's `presses` source narrows them through, and the order a Plan pages
        // the presses of the halls chosen in.
        plan_series_presses_by_hall: index.on(["hall"]),
    }),
});


// ============================================================================
// The jobs — a record read through its indexes
// ============================================================================

/**
 * The print jobs on the presses, from Monday 5 October 2026: a night run into
 * the next day, a run over three days, jobs on presses in each window of 200,
 * jobs in the weeks after the first two, and four waiting in the backlog.
 *
 * @returns The jobs, by their keys
 */
function windowJobs(): ValueTypeOf<DictType<StringType, typeof PrintJob>> {
    return new Map([
        ["W-0001", { title: "Brochure run", start: some(new Date("2026-10-05T06:00:00Z")), end: some(new Date("2026-10-05T14:00:00Z")), press: some("P-1001"), state: variant("actual", null), sheets: 40000.0, customer: "Alder & Finch", stock: variant("coated", null), due: some(new Date("2026-10-07T00:00:00Z")) }],
        ["W-0002", { title: "Night catalogue", start: some(new Date("2026-10-05T22:00:00Z")), end: some(new Date("2026-10-06T06:00:00Z")), press: some("P-1001"), state: variant("actual", null), sheets: 96000.0, customer: "Larkspur Home", stock: variant("coated", null), due: some(new Date("2026-10-08T00:00:00Z")) }],
        ["W-0003", { title: "Museum guide", start: some(new Date("2026-10-06T06:00:00Z")), end: some(new Date("2026-10-06T12:00:00Z")), press: some("P-1002"), state: variant("actual", null), sheets: 72000.0, customer: "Driftwood Museum", stock: variant("coated", null), due: some(new Date("2026-10-09T00:00:00Z")) }],
        ["W-0004", { title: "Course handbooks", start: some(new Date("2026-10-07T06:00:00Z")), end: some(new Date("2026-10-09T18:00:00Z")), press: some("P-1003"), state: variant("confirmed", null), sheets: 144000.0, customer: "Elmway College", stock: variant("uncoated", null), due: some(new Date("2026-10-12T00:00:00Z")) }],
        ["W-0005", { title: "Event posters", start: some(new Date("2026-10-12T07:00:00Z")), end: some(new Date("2026-10-12T12:00:00Z")), press: some("P-1004"), state: variant("confirmed", null), sheets: 60000.0, customer: "Granite Hall", stock: variant("uncoated", null), due: some(new Date("2026-10-13T00:00:00Z")) }],
        ["W-0006", { title: "Menu cards", start: some(new Date("2026-10-14T06:00:00Z")), end: some(new Date("2026-10-14T08:00:00Z")), press: some("P-1010"), state: variant("in-progress", null), sheets: 24000.0, customer: "Copperleaf Cafe", stock: variant("board", null), due: some(new Date("2026-10-15T00:00:00Z")) }],
        ["W-0007", { title: "Seed catalogue", start: some(new Date("2026-10-15T06:00:00Z")), end: some(new Date("2026-10-15T16:00:00Z")), press: some("P-1150"), state: variant("proposed", variant("added", null)), sheets: 100000.0, customer: "Foxglove Gardens", stock: variant("coated", null), due: some(new Date("2026-10-17T00:00:00Z")) }],
        ["W-0008", { title: "Tour brochure", start: some(new Date("2026-10-16T06:00:00Z")), end: some(new Date("2026-10-16T14:00:00Z")), press: some("P-1200"), state: variant("proposed", variant("recommended", null)), sheets: 80000.0, customer: "Bluewater Tours", stock: variant("coated", null), due: some(new Date("2026-10-19T00:00:00Z")) }],
        ["W-0009", { title: "Timetables", start: some(new Date("2026-10-08T06:00:00Z")), end: some(new Date("2026-10-08T10:00:00Z")), press: some("P-1201"), state: variant("actual", null), sheets: 48000.0, customer: "Bluewater Tours", stock: variant("uncoated", null), due: some(new Date("2026-10-09T00:00:00Z")) }],
        ["W-0010", { title: "Annual report", start: some(new Date("2026-10-13T06:00:00Z")), end: some(new Date("2026-10-13T12:00:00Z")), press: some("P-1250"), state: variant("confirmed", null), sheets: 60000.0, customer: "Harbour Arts Society", stock: variant("coated", null), due: some(new Date("2026-10-16T00:00:00Z")) }],
        ["W-0011", { title: "Gift boxes", start: some(new Date("2026-10-09T06:00:00Z")), end: some(new Date("2026-10-09T12:00:00Z")), press: some("P-1333"), state: variant("confirmed", null), sheets: 48000.0, customer: "Juniper Toys", stock: variant("board", null), due: some(new Date("2026-10-12T00:00:00Z")) }],
        ["W-0012", { title: "Store flyers", start: some(new Date("2026-10-14T06:00:00Z")), end: some(new Date("2026-10-14T16:00:00Z")), press: some("P-1401"), state: variant("in-progress", null), sheets: 150000.0, customer: "Northwind Outfitters", stock: variant("uncoated", null), due: some(new Date("2026-10-16T00:00:00Z")) }],
        ["W-0013", { title: "Magazine run", start: some(new Date("2026-10-15T06:00:00Z")), end: some(new Date("2026-10-16T18:00:00Z")), press: some("P-1460"), state: variant("proposed", variant("added", null)), sheets: 180000.0, customer: "Meridian Monthly", stock: variant("coated", null), due: some(new Date("2026-10-19T00:00:00Z")) }],
        ["W-0014", { title: "Ticket books", start: some(new Date("2026-10-22T06:00:00Z")), end: some(new Date("2026-10-22T08:00:00Z")), press: some("P-1001"), state: variant("estimated", null), sheets: 24000.0, customer: "Heathfield Theatre", stock: variant("uncoated", null), due: some(new Date("2026-10-26T00:00:00Z")) }],
        ["W-0015", { title: "Wall calendars", start: some(new Date("2026-10-26T06:00:00Z")), end: some(new Date("2026-10-26T18:00:00Z")), press: some("P-1002"), state: variant("estimated", null), sheets: 50000.0, customer: "Foxglove Gardens", stock: variant("coated", null), due: some(new Date("2026-10-30T00:00:00Z")) }],
        ["W-0016", { title: "Exhibition book", start: some(new Date("2026-10-28T06:00:00Z")), end: some(new Date("2026-10-28T12:00:00Z")), press: some("P-1470"), state: variant("estimated", null), sheets: 54000.0, customer: "Driftwood Museum", stock: variant("coated", null), due: some(new Date("2026-11-02T00:00:00Z")) }],
        ["W-0017", { title: "Order forms", start: none, end: none, press: none, state: variant("estimated", null), sheets: 40000.0, customer: "Larkspur Home", stock: variant("uncoated", null), due: some(new Date("2026-10-16T00:00:00Z")) }],
        ["W-0018", { title: "Winter brochure", start: none, end: none, press: none, state: variant("estimated", null), sheets: 64000.0, customer: "Bluewater Tours", stock: variant("coated", null), due: some(new Date("2026-10-21T00:00:00Z")) }],
        ["W-0019", { title: "Prospectus", start: none, end: none, press: none, state: variant("estimated", null), sheets: 100000.0, customer: "Elmway College", stock: variant("coated", null), due: some(new Date("2026-10-30T00:00:00Z")) }],
        ["W-0020", { title: "Proof sheets", start: none, end: none, press: none, state: variant("estimated", null), sheets: 2000.0, customer: "Alder & Finch", stock: variant("uncoated", null), due: none }],
    ]);
}

/**
 * What a print job's tile draws (#1725): a label worked out from its title and its customer, which no job holds, its
 * press, when it runs and its state — the copy of each job a series index carries in its row's place.
 */
export const PrintJobTile = StructType({
    label: StringType, press: OptionType(StringType), start: OptionType(DateTimeType), end: OptionType(DateTimeType), state: PrintJob.fields.state,
});

/** The print jobs on the presses ({@link windowJobs}), read through their indexes. */
export const planWindowJobs = e3.record("plan_window_jobs", DictType(StringType, PrintJob), {
    initial: windowJobs(),
    indexes: (index) => ({
        // The jobs over their interval index (#1344): a job is filed by the interval
        // it runs over, so a window reads each job overlapping it once, however many
        // days it runs, and a job in the backlog under its Unset start — what the
        // rail's `job` source narrows them through.
        plan_window_jobs_by_time: index.interval({ from: "start", to: "end" }),
        // The jobs by the press each is on and by time (#1039): a job is filed once,
        // at the level its length fits from the week up, carrying its row (#1433), so
        // a press's jobs at a level over any span are one contiguous range of the
        // index — fifty presses' ranges a cell — and `planWindows` reads only the
        // cells around the rows in view.
        plan_window_jobs_by_press_week: index.flatSeries({
            key: "press", from: "start", to: "end", tile: "week",
        }),
        // How busy each press is, a month at a time (#1039): under each press and
        // month, how many jobs touch it and the milliseconds of it they cover — what
        // `planWindows` shades where the jobs in view are too many to draw.
        plan_window_jobs_by_press_month: index.summary({
            key: "press", from: "start", to: "end", tile: "month",
        }),
        // The jobs' monthly summary declared again (#1039): no example lists it — a
        // Plan refuses two summaries of one tile over the same fields, naming both,
        // and the series spec lists it beside `planWindowJobsByPressMonth` to see it
        // refused.
        plan_window_jobs_by_press_month_again: index.summary({
            key: "press", from: "start", to: "end", tile: "month",
        }),
        // The jobs' totals a day, a week, a month, a quarter and a year (#1732): how many of them touch each, under no press — what the
        // horizon's bars read at the period that fits the strip, never counting jobs.
        plan_window_jobs_day_totals: index.totals({ from: "start", to: "end", tile: "day" }),
        plan_window_jobs_week_totals: index.totals({ from: "start", to: "end", tile: "week" }),
        plan_window_jobs_month_totals: index.totals({ from: "start", to: "end", tile: "month" }),
        plan_window_jobs_quarter_totals: index.totals({ from: "start", to: "end", tile: "quarter" }),
        plan_window_jobs_year_totals: index.totals({ from: "start", to: "end", tile: "year" }),
        // The jobs' tiles by press and week, each entry a copy of its job — what its
        // tile draws, its label worked out — in its row's place (#1725): no example
        // lists it. A Plan draws a kind's events from the copies, and the series spec
        // lists it to see them drawn, and a Calendar, which draws rows, refuse it.
        plan_window_job_tiles_by_press_week: index.flatSeries({
            key: "press", from: "start", to: "end", tile: "week",
        }, {
            value: East.function([StringType, PrintJob], PrintJobTile, (_$, _id, job) => ({
                label: East.str`${job.title} · ${job.customer}`, press: job.press, start: job.start, end: job.end, state: job.state,
            })),
        }),
        // The jobs by the days each touches (`Schedule.days`): a scheduled job is
        // filed under every day it runs into, and a job in the backlog under none —
        // the index a kind with no rail reads the days in view through (`window`), on
        // a Calendar's resources read whole: over paged rows, a Plan refuses it.
        plan_window_jobs_by_day: index.keys(East.function([StringType, PrintJob], SetType(DateTimeType), ($, _id, job) => {
            const days = $.const(Schedule.days);
            const filed = $.let(new Set<Date>(), SetType(DateTimeType));
            $.match(job.start, {
                some: ($2, start) => {
                    $2.match(job.end, { some: ($3, end) => { $3.assign(filed, days(start, end)); } });
                },
            });
            return filed;
        })),
        // The jobs with no start, by when they are due (`Schedule.unscheduled`): the
        // index a kind with no rail reads its backlog through (`backlogWindow`), and
        // nothing scheduled in it.
        plan_window_jobs_unscheduled: index.keys(East.function([StringType, PrintJob], SetType(OptionType(DateTimeType)), ($, _id, job) => {
            const unscheduled = $.const(Schedule.unscheduled);
            return unscheduled(job.start, job.due);
        })),
    }),
    mutations: (mutation) => ({
        // The jobs' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

/**
 * The same jobs ({@link windowJobs}) by their stock, then the press each is on
 * and the weeks each touches, and their monthly totals by their stock (#1432):
 * a series and a summary index led by a field, which a narrowing choosing the
 * stock reads exactly — its cells hold that stock's jobs alone, so the stock is
 * asked of none of them, and its totals shade zoomed out. The interval index
 * led by the stock is what the rail narrows them through, the window beside
 * the stock. A record of their own: every write maintains every index its
 * record declares, and the jobs' others need none of these.
 */
export const planStockJobs = e3.record("plan_stock_jobs", DictType(StringType, PrintJob), {
    initial: windowJobs(),
    indexes: (index) => ({
        plan_stock_jobs_by_stock_time: index.interval({ on: ["stock"], from: "start", to: "end" }),
        plan_stock_jobs_by_stock_press_week: index.flatSeries({
            on: ["stock"], key: "press", from: "start", to: "end", tile: "week",
        }),
        plan_stock_jobs_by_stock_press_month: index.summary({
            on: ["stock"], key: "press", from: "start", to: "end", tile: "month",
        }),
    }),
    mutations: (mutation) => ({
        // Its patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});









// ============================================================================
// The series benchmark's jobs (#1039)
// ============================================================================

/**
 * The jobs of the series benchmark (#1039), filed as the jobs are: empty here,
 * so neither the showcase nor a test deploys them — e3-ui-components' series
 * benchmark (`E3_UI_PERF=1`) fills them through their patch door, twenty a
 * week on each of the first two hundred of 50,000 presses over a quarter, and
 * reads them a cell at a time.
 */
export const planBenchJobs = e3.record("plan_bench_jobs", DictType(StringType, PrintJob), {
    initial: new Map(),
    indexes: (index) => ({
        // The benchmark jobs over their interval index: the rail's window and its exact count.
        plan_bench_jobs_by_time: index.interval({ from: "start", to: "end" }),
        // The benchmark jobs by the press each is on and the weeks each touches: its cells.
        plan_bench_jobs_by_press_week: index.flatSeries({
            key: "press", from: "start", to: "end", tile: "week",
        }),
        // How busy each press is, a month at a time: the benchmark's shading.
        plan_bench_jobs_by_press_month: index.summary({
            key: "press", from: "start", to: "end", tile: "month",
        }),
    }),
    mutations: (mutation) => ({
        // The benchmark jobs' patch door: what the benchmark fills them through.
        patch: mutation.patch(),
    }),
});





// ============================================================================
// Print runs of the windows spec's own: a day that fills a page
// ============================================================================

/**
 * Print runs on a press, filed as the jobs are: the windows spec commits a
 * day of runs that fills a whole page of their day index, and one on the next
 * day, so a window of the first day reads the page after it to find where the
 * day ends. Empty until the spec commits them.
 */
export const planWindowRuns = e3.record("plan_window_runs", DictType(StringType, PrintJob), {
    initial: new Map(),
    indexes: (index) => ({
        // The runs by the days each touches (`Schedule.days`), as the jobs are.
        plan_window_runs_by_day: index.keys(East.function([StringType, PrintJob], SetType(DateTimeType), ($, _id, job) => {
            const days = $.const(Schedule.days);
            const filed = $.let(new Set<Date>(), SetType(DateTimeType));
            $.match(job.start, {
                some: ($2, start) => {
                    $2.match(job.end, { some: ($3, end) => { $3.assign(filed, days(start, end)); } });
                },
            });
            return filed;
        })),
        // The runs with no start, by when they are due (`Schedule.unscheduled`), as the jobs are.
        plan_window_runs_unscheduled: index.keys(East.function([StringType, PrintJob], SetType(OptionType(DateTimeType)), ($, _id, job) => {
            const unscheduled = $.const(Schedule.unscheduled);
            return unscheduled(job.start, job.due);
        })),
    }),
    mutations: (mutation) => ({
        // The runs' patch door: the spec's commit goes through it.
        patch: mutation.patch(),
    }),
});




// ============================================================================
// planWindows — a Plan read a window at a time (§9.11), its jobs a cell at a time (#1039)
// ============================================================================

/**
 * A Plan read a window at a time (`Plan Builder Spec.md` §9.11, PB54–PB55,
 * #1039, #1541): 2,000 presses, its rows, paged 200 to a window as the canvas
 * scrolls, the key search seeking a press by its key; and the jobs on them read a cell at a
 * time through the Plan's one rail (#1344) — its `job` source lists the jobs'
 * interval index, their series index and their summary, and the Plan reads the
 * rest itself: the jobs of the fifty presses around the rows in view over the
 * weeks the window touches, two requests however many cells — their searches,
 * then their entries — so a pan within the weeks it holds reads nothing, and a
 * scroll into the next fifty presses reads theirs. Its toolbar zooms from a day
 * to a quarter, and zoomed out past what it draws, it shades each press's
 * months from the summary instead: the share of each month the press is
 * booked. The source's range is the window — the toolbar's dates, a pan and
 * the horizon brush write it — its exact count the interval index's, and the
 * backlog, which the library's Backlog tab lists, its Unset start's. The
 * horizon's bars are the jobs' totals a day, a week, a month, a quarter and a year, which the
 * source lists in its binding's `totals` (#1732). One job —
 * the inspector's, a draft's — is read by its key through the record's own
 * entries. Neither the presses nor the jobs are ever read whole, and Save
 * commits through the jobs' patch door, its drafts checked against the
 * revision they were drafted at. An event kind on rows read a page at a time is
 * read so, or refused: a source listing the interval index alone is, naming
 * both indexes.
 */
export const planWindows = example({
    keywords: [
        "Plan", "Schedule", "Plan.series.resources", "Schedule.events", "Slice", "Slice.bindRecords", "source", "range", "window",
        "interval", "interval index", "series", "series index", "summary", "summary index", "index.on", "index.flatSeries",
        "index.summary", "tile", "cell", "paged", "page", "Data.bindPaged", "backlog", "large record", "key search", "seek",
        "scroll", "pan", "zoom", "resolutions", "shading", "brush", "presses", "jobs", "e3.task", "Record.bind", "e3.record", "entries",
        "by key", "revision", "editing", "Save", "horizon", "totals", "summary with no key", "#1199", "#1344", "#1039", "#1732",
    ],
    description: "A Plan read a window at a time — 2,000 presses, its rows, paged 200 to a window as the canvas scrolls (`data` a `Data.bindPaged` of them laid out by a `Plan.series.resources`, the key search seeking a press), and the jobs on them read a cell at a time through one Slice.bindRecords rail: its `job` source lists the interval index, a series index (`index.flatSeries`, the jobs by press and week) and a summary index (`index.summary`, each press's busy share by month), and the Plan reads only the cells around the rows in view, two requests a change, shading from the summary when zoomed out past what it draws — the window, its count and the backlog the interval index's, one job by its key through the record's own entries, and its editing a session over the record's revision, never the record whole; the horizon's bars are the jobs' totals a day, a week, a month, a quarter and a year (index.summary with no key), which the source lists in its binding's `totals`",
    fn: East.function([], UIComponentType, (_$) => {
        return (<Reactive>{$ => {
            const presses = $.let(Data.bindPaged(planWindowPresses));
            const jobs = $.let(Record.bind(planWindowJobs));
            const jobEntries = $.let(Data.bindPaged(planWindowJobs));
            // One rail: its `job` source lists the series and the summary beside the interval index, its range the window
            // in view — the Plan reads the jobs' cells through them — and the jobs' totals a day, a week, a month, a quarter and a year,
            // which the horizon's bars read (#1732).
            const slice = $.let(Slice.bindRecords("ex.plan.windows", {
                job: {
                    source: Data.bindPaged(planWindowJobs, {
                        indexes: ["plan_window_jobs_by_time", "plan_window_jobs_by_press_week", "plan_window_jobs_by_press_month"],
                        totals: ["plan_window_jobs_day_totals", "plan_window_jobs_week_totals", "plan_window_jobs_month_totals", "plan_window_jobs_quarter_totals", "plan_window_jobs_year_totals"],
                    }),
                    label: "Print jobs", fields: { start: { label: "Dates" } }, range: "start",
                },
            }));
            const axis = $.let(Plan.axis({
                window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-19T00:00:00Z") },
                resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: new Date("2026-10-14T09:00:00Z"),
            }));
            return (
                <Plan
                    // Named: a page holding it beside another Plan keeps each one's panes, hidden series and library its own.
                    id="windows"
                    axis={axis}
                    slice={{ slice }}
                    // The presses are the rows, a page at a time: each a landing row its jobs land on, by `press`.
                    data={presses}
                    series={[Plan.series.resources(PrintPress, {
                        key: "presses", title: "Presses", icon: "print", label: p => p.name,
                        sub: (p, key) => some(East.str`${key} · ${p.hall}`),
                    })]}
                    events={{
                        job: Schedule.events(jobs, {
                            name: "Print job", icon: "file-lines",
                            title: "title", start: "start", end: "end",
                            resource: { field: "press", of: "presses" },
                            state: "state", quantity: { field: "sheets", unit: "sheets" },
                            backlog: { duration: j => variant("hours", j.sheets.divide(8000.0)), due: j => j.due },
                            entries: jobEntries,
                        }),
                    }}
                    library={[Plan.library.backlog()]}
                    style={{ height: "480px" }}
                />
            );
        }}</Reactive>);
    }),
    inputs: [],
});

/**
 * The Plan of `planWindows` with Search Records left out of its toolbar
 * (#1885): `searchRecords={false}`. Its rows are paged straight from `data`,
 * not through the rail's `rows` source, and the toolbar holds no key search
 * over them either: no box at any width, a phone's included, and nothing of
 * one asked of e3. The seeks the canvas makes itself stay — Go to issue, a
 * row revealed, a card's press read by its key — and the rows, the jobs' cells and
 * every other item of the toolbar are as `planWindows`' are. Left out,
 * `searchRecords` is on; an expression the app's data drives may say it.
 */
export const planWindowsNoSearchRecords = example({
    keywords: [
        "Plan", "searchRecords", "Search Records", "key search", "seek", "toolbar", "leave out", "hide", "Data.bindPaged", "paged",
        "data", "window", "presses", "jobs",
    ],
    description: "The Plan of planWindows with Search Records left out of its toolbar — searchRecords={false} — its 2,000 presses paged straight from `data`, not through the rail's `rows` source, and no key search over them either: no box at any width, a phone's included, and nothing of one asked of e3, while the seeks the canvas makes itself stay (Go to issue, a row revealed, a card's press read by its key); the rows, the jobs read a cell at a time and every other item of the toolbar as planWindows' are; left out, searchRecords is on, and an expression the app's data drives may say it",
    fn: East.function([], UIComponentType, (_$) => {
        return (<Reactive>{$ => {
            const presses = $.let(Data.bindPaged(planWindowPresses));
            const jobs = $.let(Record.bind(planWindowJobs));
            const jobEntries = $.let(Data.bindPaged(planWindowJobs));
            // The rail of planWindows: its `job` source reads the jobs a cell at a time, its range the window in view.
            const slice = $.let(Slice.bindRecords("ex.plan.windowsNoSearchRecords", {
                job: {
                    source: Data.bindPaged(planWindowJobs, {
                        indexes: ["plan_window_jobs_by_time", "plan_window_jobs_by_press_week", "plan_window_jobs_by_press_month"],
                        totals: ["plan_window_jobs_day_totals", "plan_window_jobs_week_totals", "plan_window_jobs_month_totals", "plan_window_jobs_quarter_totals", "plan_window_jobs_year_totals"],
                    }),
                    label: "Print jobs", fields: { start: { label: "Dates" } }, range: "start",
                },
            }));
            const axis = $.let(Plan.axis({
                window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-19T00:00:00Z") },
                resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: new Date("2026-10-14T09:00:00Z"),
            }));
            return (
                <Plan
                    id="windowsNoSearchRecords"
                    axis={axis}
                    slice={{ slice }}
                    // No key search in the toolbar: the presses are scrolled to, never sought by key.
                    searchRecords={false}
                    data={presses}
                    series={[Plan.series.resources(PrintPress, {
                        key: "presses", title: "Presses", icon: "print", label: p => p.name,
                        sub: (p, key) => some(East.str`${key} · ${p.hall}`),
                    })]}
                    events={{
                        job: Schedule.events(jobs, {
                            name: "Print job", icon: "file-lines",
                            title: "title", start: "start", end: "end",
                            resource: { field: "press", of: "presses" },
                            state: "state", quantity: { field: "sheets", unit: "sheets" },
                            backlog: { duration: j => variant("hours", j.sheets.divide(8000.0)), due: j => j.due },
                            entries: jobEntries,
                        }),
                    }}
                    library={[Plan.library.backlog()]}
                    style={{ height: "480px" }}
                />
            );
        }}</Reactive>);
    }),
    inputs: [],
});

// ============================================================================
// planSeriesByHall — the presses narrowed by hall through the rail (#1344)
// ============================================================================

/**
 * The Plan of `planWindows`, its presses narrowed by hall (#1344, #1541): the
 * presses are a record of their own, the rows, and the rail's `rows` source
 * narrows them through their hall index — counted as presses, the Plan's word
 * for its rows (`vocabulary`). The canvas pages the narrowing's presses
 * themselves, in the index's order, 200 to a window: a hall chosen reads its
 * presses alone, its count is the hall's — `500 of 2,000 presses` — and the
 * jobs' cells are read for the presses of the hall in view
 * alone — so a works of a million presses, each with a year of jobs, reads what
 * is on screen. A choice keeps the view the last one drew until its own presses
 * land, and the press at the top of the view where the hall holds it. Every
 * edit is a draft of the jobs' session whatever the halls chosen, and Save
 * commits it through their patch door.
 */
export const planSeriesByHall = example({
    keywords: [
        "Plan", "Schedule", "Plan.series.resources", "Schedule.events", "Slice", "Slice.bindRecords", "source", "rail", "narrow",
        "narrowing", "filter", "rows source", "hall", "index.on", "index", "paged", "Data.bindPaged", "series index",
        "summary index", "cell", "large record", "million rows", "presses", "jobs", "#1344", "#1039",
    ],
    description: "The Plan of planWindows, its 2,000 presses a record narrowed by hall through the rail — its `rows` source, `Data.bindPaged(record, { indexes })` over the presses' hall index, laid out by a `Plan.series.resources` — the canvas paging the narrowing's presses themselves in the index's order, counting the hall's, and reading the jobs' cells for the presses of the hall in view alone; a choice keeps the last view standing until its presses land, and drafts Save whatever the halls chosen",
    fn: East.function([], UIComponentType, (_$) => {
        return (<Reactive>{$ => {
            const jobs = $.let(Record.bind(planWindowJobs));
            const jobEntries = $.let(Data.bindPaged(planWindowJobs));
            // The `rows` source narrows the presses by hall, through their hall index: the canvas pages the narrowing's
            // presses. The `job` source reads the jobs a cell at a time, as in planWindows.
            const slice = $.let(Slice.bindRecords("ex.plan.series.halls", {
                rows: { source: Data.bindPaged(planSeriesPresses, { indexes: ["plan_series_presses_by_hall"] }), label: "Presses",
                    icon: { prefix: "fas", name: "print" },
                    fields: { hall: { label: "Hall", hints: ["Hall 1", "Hall 2", "Hall 3", "Hall 4", "Hall 5", "Hall 6", "Hall 7", "Hall 8"] } } },
                job: {
                    source: Data.bindPaged(planWindowJobs, {
                        indexes: ["plan_window_jobs_by_time", "plan_window_jobs_by_press_week", "plan_window_jobs_by_press_month"],
                        totals: ["plan_window_jobs_day_totals", "plan_window_jobs_week_totals", "plan_window_jobs_month_totals", "plan_window_jobs_quarter_totals", "plan_window_jobs_year_totals"],
                    }),
                    label: "Print jobs", fields: { start: { label: "Dates" } }, range: "start",
                },
            }));
            const axis = $.let(Plan.axis({
                window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-19T00:00:00Z") },
                resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: new Date("2026-10-14T09:00:00Z"),
            }));
            return (
                <Plan
                    id="series-halls"
                    axis={axis}
                    slice={{ slice }}
                    // Its rows are presses: the rail counts them so, and the footer's line names them so.
                    vocabulary={{ rows: { one: "Press", other: "Presses" } }}
                    series={[Plan.series.resources(PrintPress, {
                        key: "presses", title: "Presses", icon: "print", label: p => p.name,
                        sub: (p, key) => some(East.str`${key} · ${p.hall}`),
                    })]}
                    events={{
                        job: Schedule.events(jobs, {
                            name: "Print job", icon: "file-lines",
                            title: "title", start: "start", end: "end",
                            resource: { field: "press", of: "presses" },
                            state: "state", quantity: { field: "sheets", unit: "sheets" },
                            backlog: { duration: j => variant("hours", j.sheets.divide(8000.0)), due: j => j.due },
                            entries: jobEntries,
                        }),
                    }}
                    library={[Plan.library.backlog()]}
                    style={{ height: "480px" }}
                />
            );
        }}</Reactive>);
    }),
    inputs: [],
});

// ============================================================================
// planTypedKeysPaged — planTypedKeys' jobs on presses read a page at a time (#1696)
// ============================================================================

/**
 * The jobs of `planTypedKeys` again — each keyed by which it is, an order by its number or a sample by its own, as a
 * composite record keys its rows by the source each came from — on the first presses of `planSeriesByHall`'s 2,000,
 * filed as the windows' jobs are: by their times, by press and week, and each press's busy share by month.
 */
export const planKeyedWindowJobs = e3.record("plan_keyed_window_jobs", PrintKeyedJobs, {
    initial: new SortedMap<ValueTypeOf<typeof PrintJobKey>, ValueTypeOf<typeof PrintJob>>([
        [variant("order", "J-8001"), { title: "Trade catalogue", start: some(new Date("2026-10-06T06:00:00Z")), end: some(new Date("2026-10-06T18:00:00Z")), press: some("P-1001"), state: variant("confirmed", null), sheets: 96000.0, customer: "", stock: variant("coated", null), due: none }],
        [variant("order", "J-8002"), { title: "Trade price list", start: some(new Date("2026-10-07T06:00:00Z")), end: some(new Date("2026-10-07T14:00:00Z")), press: some("P-1002"), state: variant("confirmed", null), sheets: 24000.0, customer: "", stock: variant("coated", null), due: none }],
        [variant("sample", 1n), { title: "Catalogue proof", start: some(new Date("2026-10-05T09:00:00Z")), end: some(new Date("2026-10-05T11:00:00Z")), press: some("P-1001"), state: variant("confirmed", null), sheets: 200.0, customer: "", stock: variant("coated", null), due: none }],
        [variant("sample", 2n), { title: "Price list proof", start: some(new Date("2026-10-06T13:00:00Z")), end: some(new Date("2026-10-06T15:00:00Z")), press: some("P-1002"), state: variant("confirmed", null), sheets: 100.0, customer: "", stock: variant("coated", null), due: none }],
    ], compareFor(PrintJobKey)),
    indexes: (index) => ({
        // What the rail's `job` source narrows them through: the window, its count, and the backlog.
        plan_keyed_window_jobs_by_time: index.interval({ from: "start", to: "end" }),
        // The cells the canvas reads them by: the presses around the rows in view, over the weeks the window touches.
        plan_keyed_window_jobs_by_press_week: index.flatSeries({
            key: "press", from: "start", to: "end", tile: "week",
        }),
        // What the canvas shades zoomed out past what it draws.
        plan_keyed_window_jobs_by_press_month: index.summary({
            key: "press", from: "start", to: "end", tile: "month",
        }),
        // Their totals a day, a week, a month, a quarter and a year (#1732): what the horizon's bars read.
        plan_keyed_window_jobs_day_totals: index.totals({ from: "start", to: "end", tile: "day" }),
        plan_keyed_window_jobs_week_totals: index.totals({ from: "start", to: "end", tile: "week" }),
        plan_keyed_window_jobs_month_totals: index.totals({ from: "start", to: "end", tile: "month" }),
        plan_keyed_window_jobs_quarter_totals: index.totals({ from: "start", to: "end", tile: "quarter" }),
        plan_keyed_window_jobs_year_totals: index.totals({ from: "start", to: "end", tile: "year" }),
    }),
    mutations: (mutation) => ({
        // Their patch door: every Save commits through it, each job by its typed key.
        patch: mutation.patch(),
    }),
});

/**
 * `planTypedKeys` over rows read a page at a time (#1696): its jobs, keyed by a variant, on the 2,000 presses of
 * `planSeriesByHall` — the rail's `rows` source paging them by hall — and read a cell at a time through their own source
 * of the rail, its series and its summary beside its interval index. A record keyed by any type a Dict takes is a source
 * of the rail in every builder: a composite record's key is a variant, and its rows page through the rail as these do.
 * Each job is drawn, selected, dragged and saved under its own key: the canvas holds a key as its text, and reads it
 * back at its own type.
 */
export const planTypedKeysPaged = example({
    keywords: [
        "Plan", "keyType", "variant key", "typed key", "composite", "Slice", "Slice.bindRecords", "rows source", "source",
        "interval index", "series index", "summary index", "paged", "Data.bindPaged", "Schedule.events", "entries", "#1696",
    ],
    description: "planTypedKeys over rows read a page at a time: its jobs keyed by a variant — an order's number or a sample's, as a composite record keys its rows by their source — on the 2,000 presses of planSeriesByHall, the rail's `rows` source paging them by hall, and the jobs read a cell at a time through their own source of the rail (interval, series and summary indexes): a record keyed by any type a Dict takes is a source of the rail in every builder, and each job is drawn, selected, dragged and saved under its own typed key",
    fn: East.function([], UIComponentType, (_$) => {
        return (<Reactive>{$ => {
            const jobs = $.let(Record.bind(planKeyedWindowJobs));
            const jobEntries = $.let(Data.bindPaged(planKeyedWindowJobs));
            // The presses paged by hall through the `rows` source; the jobs, keyed by a variant, a cell at a time through theirs.
            const slice = $.let(Slice.bindRecords("ex.plan.typedKeysPaged", {
                rows: { source: Data.bindPaged(planSeriesPresses, { indexes: ["plan_series_presses_by_hall"] }), label: "Presses",
                    icon: { prefix: "fas", name: "print" },
                    fields: { hall: { label: "Hall", hints: ["Hall 1", "Hall 2", "Hall 3", "Hall 4", "Hall 5", "Hall 6", "Hall 7", "Hall 8"] } } },
                job: {
                    source: Data.bindPaged(planKeyedWindowJobs, {
                        indexes: ["plan_keyed_window_jobs_by_time", "plan_keyed_window_jobs_by_press_week", "plan_keyed_window_jobs_by_press_month"],
                        totals: ["plan_keyed_window_jobs_day_totals", "plan_keyed_window_jobs_week_totals", "plan_keyed_window_jobs_month_totals", "plan_keyed_window_jobs_quarter_totals", "plan_keyed_window_jobs_year_totals"],
                    }),
                    label: "Print jobs", fields: { start: { label: "Dates" } }, range: "start",
                },
            }));
            const axis = $.let(Plan.axis({
                window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-19T00:00:00Z") },
                resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: new Date("2026-10-14T09:00:00Z"),
            }));
            return (
                <Plan
                    id="typed-keys-paged"
                    axis={axis}
                    slice={{ slice }}
                    vocabulary={{ rows: { one: "Press", other: "Presses" } }}
                    series={[Plan.series.resources(PrintPress, {
                        key: "presses", title: "Presses", icon: "print", label: p => p.name,
                        sub: (p, key) => some(East.str`${key} · ${p.hall}`),
                    })]}
                    events={{
                        job: Schedule.events(jobs, {
                            name: "Print job", icon: "file-lines",
                            title: "title", start: "start", end: "end",
                            resource: { field: "press", of: "presses" },
                            state: "state", quantity: { field: "sheets", unit: "sheets" },
                            entries: jobEntries,
                        }),
                    }}
                    inspector
                    style={{ height: "480px" }}
                />
            );
        }}</Reactive>);
    }),
    inputs: [],
});
