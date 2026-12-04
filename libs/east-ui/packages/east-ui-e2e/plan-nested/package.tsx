/** @jsxImportSource @elaraai/e3-ui */
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The plan-nested lab's package: one Plan over a print works' rows nested three deep — halls, the lines in a hall, the
 * presses on a line — every level drawing a share a day on its own row (a hall's and a line's: the share of their
 * presses holding work; a press's: the share of what it holds that it held), read through the rows' nested series
 * index; beneath each press the one row its jobs land on, not drawn, and beneath that a row for each kind of step. The
 * jobs are one record of about 600,000 over six years, three kinds of them by the kind of row they land on, read a
 * cell at a time through a series index in the rows' order. Both records are seeded from the generator's files.
 *
 * Built to measure what a page of this shape costs at scale: a fold, an unfold, a change of range or period, and
 * "Expand all", at six months a week a column.
 *
 * @packageDocumentation
 */

import { East, SetType, StringType, some } from "@elaraai/east";
import { Box, Format, Reactive, Slice, UIComponentType, VStack } from "@elaraai/east-ui";
import { Data, Plan, Record, Schedule, ui } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";
import { NestHall, NestHallKey, NestJobs, NestLanding, NestLine, NestLineKey, NestPress, NestRows, NestStep, NestStepRow, NEST_NOW, NEST_WORK } from "./types.ts";
import { hallFolded, hallLines, hallName, hallPresses, lineFolded, lineName, pressName, stepName } from "./parts.ts";

/** The rows: unassigned until `e3 seed` commits the generator's file. */
const rows = e3.record("nest_rows", NestRows, {
    indexes: (index) => ({
        nest_rows_by_name: index.on(["name"]),
        nest_rows_by_line: index.keys(hallLines),
        nest_rows_by_press: index.keys(hallPresses),
        nest_rows_in_time: index.nestedSeries({
            collections: {
                holding: index.nestedSeries.values(),
                occupancy: index.nestedSeries.values(),
                lines: index.nestedSeries.rows({
                    holding: index.nestedSeries.values(),
                    occupancy: index.nestedSeries.values(),
                    rows: index.nestedSeries.rows({
                        load: index.nestedSeries.values(),
                        utilisation: index.nestedSeries.values(),
                        landing: index.nestedSeries.rows({ steps: index.nestedSeries.rows({}) }),
                    }),
                }),
            },
            tile: "day",
            summary: ["week", "month"],
        }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** The jobs: unassigned until `e3 seed` commits the generator's file; read only. */
const jobs = e3.record("nest_jobs", NestJobs, {
    indexes: (index) => ({
        nest_jobs_by_time: index.interval({ from: "start", to: "end" }),
        nest_jobs_by_state: index.interval({ on: ["state"], from: "start", to: "end" }),
        nest_jobs_by_team: index.interval({ on: ["team"], from: "start", to: "end" }),
        nest_jobs_by_capability: index.interval({ on: ["capability"], from: "start", to: "end" }),
        nest_jobs_by_worktype: index.interval({ on: ["worktype"], from: "start", to: "end" }),
        nest_jobs_by_holder_week: index.flatSeries({
            on: ["hall", "line", "holder"], key: "on", from: "start", to: "end", tile: "week", order: "time",
        }),
        nest_jobs_by_row_month: index.summary({ key: "on", from: "start", to: "end", tile: "month" }),
        // Each step row's own jobs counted, a week and a month: what a step row shades by where its jobs are too many
        // to draw, or the columns coarser than the week its jobs are filed by. A summary of the presses alone counts
        // every step row beneath a press alike, and shades none of them.
        nest_jobs_by_step_week: index.summary({ on: ["step"], key: "on", from: "start", to: "end", tile: "week" }),
        nest_jobs_by_step_month: index.summary({ on: ["step"], key: "on", from: "start", to: "end", tile: "month" }),
        nest_jobs_day_totals: index.totals({ from: "start", to: "end", tile: "day" }),
        nest_jobs_week_totals: index.totals({ from: "start", to: "end", tile: "week" }),
        nest_jobs_state_week_totals: index.totals({ on: ["state"], from: "start", to: "end", tile: "week" }),
        nest_jobs_team_week_totals: index.totals({ on: ["team"], from: "start", to: "end", tile: "week" }),
        nest_jobs_capability_week_totals: index.totals({ on: ["capability"], from: "start", to: "end", tile: "week" }),
        nest_jobs_worktype_week_totals: index.totals({ on: ["worktype"], from: "start", to: "end", tile: "week" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** The Plan: the halls nested three deep, every job on its step row; a fortnight at a day a column to start. */
const planNested = ui("plan_nested", [], East.function([], UIComponentType, (_$) => (
    <Reactive>{($) => {
        const events = $.let(Record.bind(jobs));
        const entries = $.let(Data.bindPaged(jobs));
        const slice = $.let(Slice.bindRecords("lab.nested", {
            rows: {
                source: Data.bindPaged(rows, {
                    indexes: ["nest_rows_by_name", "nest_rows_by_line", "nest_rows_by_press", "nest_rows_in_time"],
                }),
                label: "Halls",
                fields: { name: { label: "Hall" }, line: { label: "Line" }, code: { label: "Press" } },
                search: ["name", "line", "code"],
            },
            event: {
                source: Data.bindPaged(jobs, {
                    indexes: ["nest_jobs_by_time", "nest_jobs_by_state", "nest_jobs_by_team", "nest_jobs_by_capability",
                        "nest_jobs_by_worktype", "nest_jobs_by_holder_week", "nest_jobs_by_row_month",
                        "nest_jobs_by_step_week", "nest_jobs_by_step_month"],
                    totals: [
                        "nest_jobs_day_totals", "nest_jobs_week_totals", "nest_jobs_state_week_totals",
                        "nest_jobs_team_week_totals", "nest_jobs_capability_week_totals", "nest_jobs_worktype_week_totals",
                    ],
                }),
                label: "Jobs", range: "start",
                fields: {
                    start: { label: "Dates" }, state: { label: "State" }, team: { label: "Team" },
                    capability: { label: "Capability" }, worktype: { label: "Work type", hints: NEST_WORK },
                },
                search: ["team", "capability"],
            },
        }));
        // Read the rail's Line and Press choices in the page's block (#1830) so nested lines and presses prune
        // alongside the top-level hall query while keeping lazy row paging intact.
        const noKeys = $.const(new Set<string>(), SetType(StringType));
        const where = $.const(slice.sources.rows.read().where);
        const lines = $.const(where.tryGet("line").match({
            none: () => noKeys,
            some: (_$2, choice) => choice.match({
                values: (_$3, keys) => keys.toSet((_$4, key) => key.parse(StringType)), range: () => noKeys, prefix: () => noKeys,
            }),
        }));
        const presses = $.const(where.tryGet("code").match({
            none: () => noKeys,
            some: (_$2, choice) => choice.match({
                values: (_$3, keys) => keys.toSet((_$4, key) => key.parse(StringType)), range: () => noKeys, prefix: () => noKeys,
            }),
        }));
        const axis = $.let(Plan.axis({
            window: { min: new Date("2026-11-18T00:00:00Z"), max: new Date("2026-12-02T00:00:00Z") },
            resolution: "day", resolutions: ["day", "week", "month"], now: NEST_NOW,
        }));
        const share = { min: 0, max: 100, warnAt: 90, format: Format.Number({ maximumFractionDigits: 0n }) } as const;
        const tile = { draw: "buckets", title: "title", start: "start", end: "end", overlaps: "allow" } as const;
        return (
            <VStack width="100%" height="calc(100vh - 48px)" align="stretch" gap="0">
                <Box fill width="100%">
                    <Plan
                        id="nested-lab"
                        axis={axis}
                        slice={{ slice }}
                        paging={{ entries: 12 }}
                        vocabulary={{ rows: { one: "row", other: "rows" }, groups: { one: "group", other: "groups" } }}
                        series={[Plan.series.group(NestHall, {
                            key: "halls", keyType: NestHallKey, title: "Halls",
                            label: (hall, key) => hallName(key, hall),
                            collapsed: (hall, key) => hallFolded(key, hall),
                            summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), share),
                            children: Plan.children("lines", [Plan.series.group(NestLine, {
                                key: "lines", keyType: NestLineKey, title: "Lines",
                                label: (line, key) => lineName(key, line),
                                collapsed: (line, key) => lineFolded(key, line),
                                match: (line, _key) => lines.size().equal(0n)
                                    .or(() => line.name.match({ some: (_$2, name) => lines.has(name), none: () => false }))
                                    .and(() => presses.size().equal(0n).or(() => line.rows.keys().isDisjointFrom(presses).not())),
                                summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), share),
                                children: Plan.children("rows", [Plan.series.group(NestPress, {
                                    key: "rows", title: "Presses", label: (press, code) => pressName(code, press), collapsed: true,
                                    match: (_press, code) => presses.size().equal(0n).or(() => presses.has(code)),
                                    summary: Plan.heatCells(Plan.values("utilisation", (u) => ({ value: some(u) })), share),
                                    children: Plan.children("landing", [Plan.series.kinds(NestLanding, "what", {
                                        press: {
                                            title: "Press", row: false,
                                            children: Plan.children("steps", [Plan.series.resources(NestStepRow, {
                                                key: "press_steps", title: "Steps", icon: "wrench", keyType: NestStep,
                                                label: (_step, key) => stepName(key),
                                            })]),
                                        },
                                        shared: {
                                            title: "Shared store", row: false,
                                            children: Plan.children("steps", [Plan.series.resources(NestStepRow, {
                                                key: "shared_steps", title: "Store steps", icon: "warehouse", keyType: NestStep,
                                                label: (_step, key) => stepName(key),
                                            })]),
                                        },
                                        machine: {
                                            title: "Machines", row: false,
                                            children: Plan.children("steps", [Plan.series.resources(NestStepRow, {
                                                key: "machine_steps", title: "Intake and output", icon: "truck", keyType: NestStep,
                                                label: (_step, key) => stepName(key),
                                            })]),
                                        },
                                    })]),
                                })]),
                            })]),
                        })]}
                        events={Schedule.events.kinds(events, "on", {
                            press: {
                                name: "Work", icon: "wrench", ...tile,
                                resource: { field: "on", of: { press: "press" } },
                                child: { field: "step", of: "press_steps" },
                            },
                            shared: {
                                name: "Store work", icon: "warehouse", ...tile,
                                resource: { field: "on", of: { shared: "shared" } },
                                child: { field: "step", of: "shared_steps" },
                            },
                            machine: {
                                name: "Intake and output", icon: "truck", ...tile,
                                resource: { field: "on", of: { machine: "machine" } },
                                child: { field: "step", of: "machine_steps" },
                            },
                        }, {
                            state: "lifecycle", entries, source: "event",
                            locked: (_job) => true,
                            fields: {
                                capability: Schedule.field.readonly({ label: "Capability" }),
                                team: Schedule.field.readonly({ label: "Team" }),
                            },
                        })}
                        inspector
                        style={{ height: "fill", gutterWidth: "360px" }}
                    />
                </Box>
            </VStack>
        );
    }}</Reactive>
)));

export default e3.package("plan_nested_lab", "1.0.0", planNested, rows, jobs);
