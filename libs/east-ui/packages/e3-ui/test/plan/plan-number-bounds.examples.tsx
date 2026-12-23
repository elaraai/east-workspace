/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

import {
    DateTimeType,
    DictType,
    East,
    FloatType,
    StringType,
    StructType,
    example,
    some,
    variant,
} from "@elaraai/east";
import { Box, EventStateType, Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** One production line on the bounded 24-hour numeric shift axis. */
export const ShiftLine = StructType({
    name: StringType,
    area: StringType,
});

/** One scheduled shift run spanning hours within `[0, 24]`. */
export const ShiftRun = StructType({
    title: StringType,
    line: StringType,
    start: FloatType,
    end: FloatType,
    state: EventStateType,
});

/** One hourly inspection mark on the bounded 24-hour numeric shift axis. */
export const ShiftCheck = StructType({
    title: StringType,
    line: StringType,
    hour: FloatType,
});

/** Lines displayed on the bounded 0..24 numeric axis example. */
export const planBoundedShiftLines = e3.record("plan_bounded_shift_lines", DictType(StringType, ShiftLine), {
    initial: new Map([
        ["L1", { name: "Line 1 — Mixing", area: "North" }],
        ["L2", { name: "Line 2 — Forming", area: "North" }],
        ["L3", { name: "Line 3 — Packing", area: "South" }],
    ]),
    indexes: (index) => ({
        plan_bounded_shift_lines_by_area: index.on(["area"]),
    }),
});

/** Scheduled shift runs across hours 0..23; draggable/resizable inside `[0, 24]`. */
export const planBoundedShiftRuns = e3.record("plan_bounded_shift_runs", DictType(StringType, ShiftRun), {
    initial: new Map([
        ["R1", { title: "Batch 101", line: "L1", start: 1, end: 5, state: variant("confirmed", null) }],
        ["R2", { title: "Batch 102", line: "L1", start: 6, end: 11, state: variant("in-progress", null) }],
        ["R3", { title: "Batch 103", line: "L1", start: 14, end: 20, state: variant("estimated", null) }],
        ["R4", { title: "Lot 204", line: "L2", start: 2, end: 8, state: variant("confirmed", null) }],
        ["R5", { title: "Lot 205", line: "L2", start: 10, end: 16, state: variant("estimated", null) }],
        ["R6", { title: "Lot 206", line: "L2", start: 18, end: 23, state: variant("estimated", null) }],
        ["R7", { title: "Order 308", line: "L3", start: 0, end: 4, state: variant("actual", null) }],
        ["R8", { title: "Order 309", line: "L3", start: 8, end: 14, state: variant("confirmed", null) }],
        ["R9", { title: "Order 310", line: "L3", start: 16, end: 22, state: variant("estimated", null) }],
    ]),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

/** Hourly checks indexed by numeric `hour` (1..22) to exercise the slice rail range chip, horizon brush, and mark dragging within `[0, 24]`. */
export const planBoundedShiftChecks = e3.record("plan_bounded_shift_checks", DictType(StringType, ShiftCheck), {
    initial: new Map([
        ["c1", { title: "Startup check", line: "L1", hour: 1 }],
        ["c2", { title: "Viscosity sample", line: "L2", hour: 4 }],
        ["c3", { title: "Seal check", line: "L3", hour: 8 }],
        ["c4", { title: "Mid-shift audit", line: "L1", hour: 12 }],
        ["c5", { title: "Weight sample", line: "L2", hour: 16 }],
        ["c6", { title: "Handover sign-off", line: "L3", hour: 23 }],
    ]),
    indexes: (index) => ({
        plan_bounded_shift_checks_by_hour: index.on(["hour"]),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

/**
 * Bounded numeric axis (`Plan.axis.number` with `bounds: { min: 0, max: 24 }`,
 * #1985): constrains the visible window, horizon brush track, slice rail range
 * inputs, keyboard panning, jump-to-now, and event dragging within hours `[0, 24]`.
 */
export const planBoundedNumberAxis = example({
    keywords: ["Plan", "axis", "number", "bounds", "horizon", "brush", "clamp", "numeric"],
    description: "Plan on a bounded 0..24 hour numeric axis constraining window, horizon brush, range inputs, panning and drag bounds",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{($) => {
            const lines = $.let(Data.bind(planBoundedShiftLines));
            const runs = $.let(Record.bind(planBoundedShiftRuns));
            const checks = $.let(Record.bind(planBoundedShiftChecks));
            const checkEntries = $.let(Data.bindPaged(planBoundedShiftChecks));
            const slice = $.let(Slice.bindRecords("plan.bounded.number", {
                check: {
                    source: Data.bindPaged(planBoundedShiftChecks, { indexes: ["plan_bounded_shift_checks_by_hour"] }),
                    label: "Checks",
                    range: "hour",
                    fields: { hour: { label: "Hour" } },
                },
            }));
            const axis = $.let(Plan.axis.number({
                window: { min: 0, max: 12 },
                step: 1,
                now: 6,
                bounds: { min: 0, max: 24 },
            }));
            return (
                <Box width="100%" height="480px">
                    <Plan
                        id="plan-bounded-number"
                        axis={axis}
                        data={lines}
                        slice={{ slice, affordances: ["fields", "brush", "summary"] }}
                        series={[Plan.series.resources(ShiftLine, {
                            key: "lines",
                            title: "Production lines",
                            label: (line) => line.name,
                            sub: (line) => some(line.area),
                        })]}
                        events={{
                            run: Schedule.events(runs, {
                                name: "Run",
                                icon: "bars",
                                title: "title",
                                start: "start",
                                end: "end",
                                state: "state",
                                resource: { field: "line", of: "lines" },
                            }),
                            check: Schedule.events(checks, {
                                name: "Check",
                                icon: "clock",
                                title: "title",
                                at: "hour",
                                resource: { field: "line", of: "lines" },
                                entries: checkEntries,
                            }),
                        }}
                        style={{ height: "fill" }}
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

/** One scheduled run on the bounded July 2026 calendar axis. */
export const CalendarRun = StructType({
    title: StringType,
    line: StringType,
    start: DateTimeType,
    end: DateTimeType,
    state: EventStateType,
});

/** One inspection mark on the bounded July 2026 calendar axis. */
export const CalendarCheck = StructType({
    title: StringType,
    line: StringType,
    at: DateTimeType,
});

const utcDay = (day: number): Date => new Date(Date.UTC(2026, 6, day));

/** Scheduled runs across July 2026; draggable/resizable inside `[2026-07-01, 2026-08-01)`. */
export const planBoundedTimeRuns = e3.record("plan_bounded_time_runs", DictType(StringType, CalendarRun), {
    initial: new Map([
        ["TR1", { title: "Batch 401", line: "L1", start: utcDay(2), end: utcDay(7), state: variant("actual", null) }],
        ["TR2", { title: "Batch 402", line: "L1", start: utcDay(9), end: utcDay(15), state: variant("in-progress", null) }],
        ["TR3", { title: "Batch 403", line: "L1", start: utcDay(19), end: utcDay(26), state: variant("estimated", null) }],
        ["TR4", { title: "Lot 504", line: "L2", start: utcDay(4), end: utcDay(11), state: variant("confirmed", null) }],
        ["TR5", { title: "Lot 505", line: "L2", start: utcDay(14), end: utcDay(21), state: variant("confirmed", null) }],
        ["TR6", { title: "Lot 506", line: "L2", start: utcDay(24), end: utcDay(30), state: variant("estimated", null) }],
        ["TR7", { title: "Order 608", line: "L3", start: utcDay(1), end: utcDay(6), state: variant("actual", null) }],
        ["TR8", { title: "Order 609", line: "L3", start: utcDay(11), end: utcDay(18), state: variant("confirmed", null) }],
        ["TR9", { title: "Order 610", line: "L3", start: utcDay(22), end: utcDay(29), state: variant("estimated", null) }],
    ]),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

/** Dated checks indexed by `at` across July 2026 to exercise the Date Navigator, Range panel, and horizon brush within `[2026-07-01, 2026-08-01)`. */
export const planBoundedTimeChecks = e3.record("plan_bounded_time_checks", DictType(StringType, CalendarCheck), {
    initial: new Map([
        ["tc1", { title: "Opening check", line: "L1", at: utcDay(2) }],
        ["tc2", { title: "Calibration audit", line: "L2", at: utcDay(8) }],
        ["tc3", { title: "Mid-month review", line: "L1", at: utcDay(13) }],
        ["tc4", { title: "Line sign-off", line: "L3", at: utcDay(18) }],
        ["tc5", { title: "Quality sample", line: "L2", at: utcDay(24) }],
        ["tc6", { title: "Month-end check", line: "L3", at: utcDay(30) }],
    ]),
    indexes: (index) => ({
        plan_bounded_time_checks_by_time: index.interval({ from: "at", to: "at" }),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

/**
 * Bounded calendar axis (`Plan.axis.time` with `bounds: { min: Jul 1, max: Aug 1 }`,
 * #1985): constrains the visible window, horizon brush track, Date Navigator
 * arrows/calendar/Range panel, resolution presets, keyboard panning, and dragging
 * within July 2026.
 */
export const planBoundedTimeAxis = example({
    keywords: ["Plan", "axis", "time", "datetime", "bounds", "horizon", "brush", "clamp"],
    description: "Plan on a bounded July 2026 datetime axis constraining window, horizon brush, date navigator, range inputs, panning and drag bounds",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{($) => {
            const lines = $.let(Data.bind(planBoundedShiftLines));
            const runs = $.let(Record.bind(planBoundedTimeRuns));
            const checks = $.let(Record.bind(planBoundedTimeChecks));
            const checkEntries = $.let(Data.bindPaged(planBoundedTimeChecks));
            const slice = $.let(Slice.bindRecords("plan.bounded.time", {
                check: {
                    source: Data.bindPaged(planBoundedTimeChecks, { indexes: ["plan_bounded_time_checks_by_time"] }),
                    label: "Checks",
                    range: "at",
                    fields: { at: { label: "Date" } },
                },
            }));
            const axis = $.let(Plan.axis.time({
                window: { min: utcDay(6), max: utcDay(20) },
                resolution: "day",
                resolutions: ["day", "week"],
                now: utcDay(13),
                bounds: { min: new Date("2026-07-01T00:00:00Z"), max: new Date("2026-08-01T00:00:00Z") },
            }));
            return (
                <Box width="100%" height="480px">
                    <Plan
                        id="plan-bounded-time"
                        axis={axis}
                        data={lines}
                        slice={{ slice, affordances: ["fields", "range", "brush", "summary"] }}
                        series={[Plan.series.resources(ShiftLine, {
                            key: "lines",
                            title: "Production lines",
                            label: (line) => line.name,
                            sub: (line) => some(line.area),
                        })]}
                        events={{
                            run: Schedule.events(runs, {
                                name: "Run",
                                icon: "bars",
                                title: "title",
                                start: "start",
                                end: "end",
                                state: "state",
                                resource: { field: "line", of: "lines" },
                            }),
                            check: Schedule.events(checks, {
                                name: "Check",
                                icon: "clock",
                                title: "title",
                                at: "at",
                                resource: { field: "line", of: "lines" },
                                entries: checkEntries,
                            }),
                        }}
                        style={{ height: "fill" }}
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

/**
 * Period-locked calendar axis (`Plan.axis.period` with `period: "week"`,
 * `periods: ["day", "week", "month"]`): displays one whole calendar span at a
 * time with no HorizonBrush — Day (24 hourly columns), Week (7 daily columns,
 * Mon–Sun), or Month (28–31 daily columns) — stepped one exact period at a time
 * with Calendar-style date labels and pickers.
 */
export const planPeriodAxis = example({
    keywords: ["Plan", "axis", "period", "day", "week", "month", "calendar", "range"],
    description: "Plan on a period-locked Day / Week / Month calendar axis showing one exact period at a time with no brush and single-period stepping",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{($) => {
            const lines = $.let(Data.bind(planBoundedShiftLines));
            const runs = $.let(Record.bind(planBoundedTimeRuns));
            const checks = $.let(Record.bind(planBoundedTimeChecks));
            const checkEntries = $.let(Data.bindPaged(planBoundedTimeChecks));
            const slice = $.let(Slice.bindRecords("plan.period.axis", {
                check: {
                    source: Data.bindPaged(planBoundedTimeChecks, { indexes: ["plan_bounded_time_checks_by_time"] }),
                    label: "Checks",
                    range: "at",
                    fields: { at: { label: "Date" } },
                },
            }));
            const axis = $.let(Plan.axis.period({
                period: "week",
                periods: ["day", "week", "month"],
                date: utcDay(8),
                now: utcDay(9),
            }));
            return (
                <Box width="100%" height="480px">
                    <Plan
                        id="plan-period-axis"
                        axis={axis}
                        data={lines}
                        slice={{ slice }}
                        series={[Plan.series.resources(ShiftLine, {
                            key: "lines",
                            title: "Production lines",
                            label: (line) => line.name,
                            sub: (line) => some(line.area),
                        })]}
                        events={{
                            run: Schedule.events(runs, {
                                name: "Run",
                                icon: "bars",
                                title: "title",
                                start: "start",
                                end: "end",
                                state: "state",
                                resource: { field: "line", of: "lines" },
                            }),
                            check: Schedule.events(checks, {
                                name: "Check",
                                icon: "clock",
                                title: "title",
                                at: "at",
                                resource: { field: "line", of: "lines" },
                                entries: checkEntries,
                            }),
                        }}
                        style={{ height: "fill" }}
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
