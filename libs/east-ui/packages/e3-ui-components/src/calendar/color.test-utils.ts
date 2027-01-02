/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The operations examples' jobs and maintenance on a Calendar whose app lists
 * ways to colour them (test use, east-workspace#2172), one of each kind:
 *
 * - **customer**, a job's alone, by the values the record holds;
 * - **machine**, a job's and a service's under one name, a job in the Backlog
 *   on none of them;
 * - **hours**, a job's, a number in five steps from 0 to 5;
 * - **limits**, a job's, by conditions;
 * - **dueDay**, a job's, by a function that fails for a job with no due date.
 *
 * {@link colorCalendar} draws the same Calendar with them or with none, which
 * is what the shared check compares (`../shared/color/color-by.test-utils.ts`).
 *
 * @packageDocumentation
 */

import { East, some, variant } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Calendar, Color, Data, Func, Record } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/calendar/calendar";
import { scheduleBacklog } from "@elaraai/e3-ui/examples/calendar/optimise";
import type { Example } from "../e3-web-mount.test-utils.js";

/** What a test asks of the Calendar beside its two kinds. */
export interface ColorCalendarOptions {
    /** Whether its app lists the colourings; it does unless given. */
    readonly listed?: boolean | undefined;
    /** The layout and the period it opens at: the time grid's week unless given. */
    readonly view?: { readonly layout?: "calendar" | "resources" | "timeline"; readonly period?: "day" | "week" | "month" } | undefined;
    /** The colouring it opens with; none unless given. */
    readonly initialColor?: string | undefined;
    /** Whether the jobs are narrowed through their interval index, their Backlog read a page at a time. */
    readonly paged?: boolean | undefined;
    /** Whether it has the shop's optimiser, which schedules the jobs in the Backlog, and the jobs alone, which it answers. */
    readonly optimised?: boolean | undefined;
}

/** The shop's three customers, in the order of their names, as the first three jobs hold them. */
export const CUSTOMERS = ["job1", "job2", "job3"].map((key) => ex.calendarJobs.default!.get(key)!.customer) as [string, string, string];

/** A job's ways to be coloured. */
const JOB_COLORS = {
    customer: Color.category(ex.CalendarJob, "customer", { label: "Customer" }),
    machine: Color.category(ex.CalendarJob, "machine", { label: "Machine" }),
    hours: Color.range(ex.CalendarJob, "hours", { label: "Hours", min: 0, max: 5 }),
    limits: Color.when(ex.CalendarJob, [
        { label: "Over 4 hours", color: "danger", if: (job) => job.hours.greater(4.0) },
        { label: "Over 2 hours", color: "warning", if: (job) => job.hours.greater(2.0) },
    ], { label: "Hours, limits" }),
    dueDay: Color.category(ex.CalendarJob, (job) => job.due.unwrap("some").getDayOfMonth(), { label: "Due on", values: [2n, 6n, 20n] }),
};
/** Those of a job read a page at a time: none of the jobs' indexes says the customers, so they are named. */
const PAGED_JOB_COLORS = {
    customer: Color.category(ex.CalendarJob, "customer", { label: "Customer", values: CUSTOMERS }),
    hours: JOB_COLORS.hours,
};
/** A service's: its machine, under the jobs' name for theirs. */
const SERVICE_COLORS = { machine: Color.category(ex.CalendarService, "machine", { label: "Machine" }) };

/**
 * The jobs and the services on their machines, in the week of Thursday 1 October 2026.
 *
 * @param options - Whether it lists its colourings, where it opens, and how it reads its Backlog
 * @returns It, as an example the harness mounts
 */
export const colorCalendar = ({ listed = true, view = {}, initialColor, paged = false, optimised = false }: ColorCalendarOptions = {}): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const machines = $.let(Data.bind(ex.calendarMachines));
        const templates = $.let(Data.bind(ex.calendarJobTemplates));
        const jobs = $.let(Record.bind(ex.calendarJobs));
        const services = $.let(Record.bind(ex.calendarServices));
        const sources = {
            machines: { source: Data.bindPaged(ex.calendarMachines, { indexes: ["calendar_machines_by_area"] }), fields: { area: { label: "Area" } } },
            jobTemplates: { source: Data.bindPaged(ex.calendarJobTemplates, { indexes: ["calendar_job_templates_by_group"] }), fields: { group: { label: "Job template" } } },
        };
        const slice = $.let(!paged ? Slice.bindRecords("calendar-color", sources) : Slice.bindRecords("calendar-color-paged", {
            ...sources,
            job: {
                source: Data.bindPaged(ex.calendarJobs, { indexes: ["calendar_jobs_by_time", "calendar_jobs_by_status_time", "calendar_jobs_by_machine_time"] }),
                fields: { start: { label: "Dates" } }, range: "start",
            },
        }));
        return Calendar({
            id: "color", inspector: true, slice: { slice }, view: { period: "week", ...view, date: new Date("2026-10-01T00:00:00Z") }, now: new Date("2026-10-01T10:15:00Z"),
            resources: { machines: Calendar.resources(machines.read(), { name: "Machines", icon: "gears", label: (row) => row.name }) },
            events: {
                job: Calendar.events(jobs, {
                    name: "Production", icon: "industry", title: "title", start: "start", end: "end", resource: { field: "machine", of: "machines" },
                    status: { field: "status", cases: {
                        planned: { label: "Planned", tone: variant("neutral", null), ring: true }, active: { label: "Active", tone: variant("info", null), ring: false },
                        done: { label: "Done", tone: variant("success", null), ring: false },
                    } },
                    backlog: { duration: (row) => variant("hours", row.hours), due: (row) => row.due },
                    templates: Calendar.templates(templates.read(), { source: "jobTemplates", name: (row) => row.name, group: (row) => some(row.group), duration: (row) => variant("hours", row.hours), values: (row) => row.values }),
                    ...(paged ? { entries: Data.bindPaged(ex.calendarJobs) } : {}),
                    ...(listed ? { color: paged ? PAGED_JOB_COLORS : JOB_COLORS } : {}),
                }),
                ...(optimised ? {} : { service: Calendar.events(services, {
                    name: "Maintenance", icon: "screwdriver-wrench", title: "title", start: "start", end: "end", resource: { field: "machine", of: "machines" },
                    ...(listed ? { color: SERVICE_COLORS } : {}),
                }) }),
            },
            library: [Calendar.library.backlog(), Calendar.library.templates()],
            ...(optimised ? { optimise: Func.bind(scheduleBacklog) } : {}),
            ...(listed && initialColor !== undefined ? { initialColor } : {}),
        });
    }))),
});
