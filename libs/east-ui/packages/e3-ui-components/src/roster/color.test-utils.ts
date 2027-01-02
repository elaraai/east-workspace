/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The warehouse's Roster whose app lists ways to colour its duties (test use,
 * east-workspace#2172), one of each kind:
 *
 * - **task**, by the values the record holds, which the slice is asked for:
 *   a duty with no activity has none;
 * - **activity**, the same field, its first values named;
 * - **team**, by a field a request's row holds too, its first values named;
 * - **begins**, a number in five steps, from midnight to midnight;
 * - **flags**, by conditions;
 * - **strict**, by a function that fails for a duty with no activity;
 * - **half**, before an hour the page holds or after it: a page that moves the
 *   hour answers it anew for every duty, no row changed.
 *
 * {@link colorRoster} draws the same Roster with them or with none, which is
 * what the shared check compares (`../shared/color/color-by.test-utils.ts`).
 * Its dispatch duties are locked by the app's own rule.
 *
 * @packageDocumentation
 */

import { DictType, East, IntegerType, StringType } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Reactive, Slice, State, UIComponentType } from "@elaraai/east-ui/internal";
import { Color, Data, Record, Roster, Schedule } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/roster/roster";
import type { Example } from "../e3-web-mount.test-utils.js";

/** The warehouse's duties, indexed by their activities too: what a colouring that names no values reads them off. */
export const colorDuties = e3.record("roster_color_duties", DictType(StringType, ex.WarehouseDuty), {
    initial: ex.rosterDuties.default!,
    indexes: (index) => ({
        roster_color_duties_by_time: index.interval({ from: "start", to: "end" }),
        roster_color_duties_by_task: index.on(["task"]),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** Where the page holds the hour its **half** colouring is cut at: 12 until a test writes another. */
export const COLOR_HOUR_KEY = "roster-color-hour";

/** What a test asks of the Roster beside its duties. */
export interface ColorRosterOptions {
    /** Whether its app lists the colourings; it does unless given. */
    readonly listed?: boolean | undefined;
    /** The layout and the period it opens at: Shifts by day, on Thursday, unless given. */
    readonly view?: { readonly layout: "shifts" | "people"; readonly period: "day" | "week" | "month" } | undefined;
    /** The colouring it opens with; none unless given. */
    readonly initialColor?: string | undefined;
}

/** A duty's ways to be coloured. */
const DUTY_COLORS = {
    task: Color.category(ex.WarehouseDuty, "task", { label: "Task" }),
    activity: Color.category(ex.WarehouseDuty, "task", {
        label: "Activity", values: [{ value: "unload", label: "Unloading" }, { value: "putaway", label: "Put-away" }, { value: "reach", label: "Reach truck" }],
    }),
    team: Color.category(ex.WarehouseDuty, "team", { label: "Group", values: [{ value: "inbound", label: "Inbound" }, { value: "picking", label: "Picking" }] }),
    begins: Color.range(ex.WarehouseDuty, (duty) => duty.start.getHour(), { label: "Starts at", min: 0, max: 25 }),
    flags: Color.when(ex.WarehouseDuty, [
        { label: "Leads", color: "teal", if: (duty) => duty.role.equal("lead") },
        { label: "Nights", color: "purple", if: (duty) => duty.shift.equal("night") },
    ], { label: "Flags" }),
    strict: Color.category(ex.WarehouseDuty, (duty) => duty.task.unwrap("some"), { label: "Activity, strict", values: ["unload", "putaway"] }),
};

/**
 * The warehouse's Roster, in the week of Thursday 9 March 2028.
 *
 * @param options - Whether it lists its colourings, which is on, and the view it opens at
 * @returns It, as an example the harness mounts
 */
export function colorRoster({ listed = true, view = { layout: "shifts", period: "day" }, initialColor }: ColorRosterOptions = {}): Example {
    return { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const duties = $.let(Record.bind(colorDuties));
        const entries = $.let(Data.bindPaged(colorDuties));
        const slice = $.let(Slice.bindRecords("roster-color", {
            duty: { source: Data.bindPaged(colorDuties, { indexes: ["roster_color_duties_by_time", "roster_color_duties_by_task"] }), range: "start" },
        }));
        const weeks = $.let(Record.bind(ex.rosterWeeks));
        const cover = $.let(Record.bind(ex.rosterCover));
        const people = $.let(Data.bind(ex.rosterStaff));
        const firms = $.let(Data.bind(ex.rosterAgencies));
        const times = $.let(Data.bind(ex.rosterShiftTimes));
        const teams = $.let(Data.bind(ex.rosterTeams));
        const roles = $.let(Data.bind(ex.rosterPositions));
        const acts = $.let(Data.bind(ex.rosterActivities));
        const ideas = $.let(Data.bind(ex.rosterSuggestions));
        const patterns = $.let(Data.bind(ex.rosterPatterns));
        const hour = $.let(State.bind([IntegerType], COLOR_HOUR_KEY, 12n));
        return Roster({
            id: "color", slice: { slice }, inspector: true, week: { start: "sunday" }, view: { ...view, date: new Date("2028-03-09T00:00:00Z") }, rules: { rest: 10.0 },
            events: { duty: Schedule.events(duties, {
                name: "Duty", icon: "user-clock", entries, start: "start", end: "end", resource: { field: "who", of: { staff: "people", agency: "agencies" } },
                shift: "shift", group: "team", position: "role", activity: "task", locked: (row) => row.team.equal("dispatch"),
                ...(listed ? { color: {
                    ...DUTY_COLORS,
                    half: Color.category(ex.WarehouseDuty, (duty) => duty.start.getHour().less(hour.read()).ifElse(() => "Before", () => "After"), { label: "Half", values: ["Before", "After"] }),
                } } : {}),
            }) },
            resources: {
                people: Schedule.resources(people.read(), { name: "People", icon: "user", label: (p) => p.name, group: (p) => p.team,
                    position: (p) => p.position, skills: (p) => p.skills, contract: (p) => p.contract, agency: (p) => p.agency,
                    trainer: (p) => p.trainer, trainee: (p) => p.trainee, usual: (p) => p.usual }),
                agencies: Schedule.resources(firms.read(), { name: "Agencies", icon: "building", label: (a) => a.name }),
            },
            periods: Schedule.periods(weeks, { every: "week", status: { field: "state", draft: "open", published: "issued" }, dismissed: "dismissed" }),
            targets: Roster.targets(cover, { day: "day", group: "team", shift: "shift", positions: "heads", hours: "hours" }),
            shifts: Roster.shifts(times.read(), { label: (s) => s.label, code: (s) => s.code, start: (s) => s.start, hours: (s) => s.hours, order: (s) => s.order, color: (s) => s.colour }),
            groups: Roster.groups(teams.read(), { label: (t) => t.label, order: (t) => t.order }),
            positions: Roster.positions(roles.read(), { label: (p) => p.label, code: (p) => p.code, lead: (p) => p.lead, order: (p) => p.order }),
            activities: Roster.activities(acts.read(), { label: (a) => a.label, code: (a) => a.code, group: (a) => a.group, order: (a) => a.order }),
            proposals: Roster.proposals(ideas.read(), { person: (s) => s.person, day: (s) => s.day, group: (s) => s.team, shift: (s) => s.shift, reason: (s) => s.why }),
            patterns: Roster.patterns(patterns.read(), { name: "Patterns", icon: "calendar-week", label: (p) => p.label, days: (p) => p.days, order: (p) => p.order }),
            library: [Roster.library.people(), Roster.library.activities(), Roster.library.patterns()],
            ...(listed && initialColor !== undefined ? { initialColor } : {}),
        });
    }))) };
}
