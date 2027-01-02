/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A Roster coloured by what its record's indexes say (east-workspace#2172),
 * under `test/roster/` so the showcase's Roster area deploys it with the
 * warehouse's staff, shifts and teams (`roster.examples.tsx`).
 */

import { DictType, East, StringType, example } from "@elaraai/east";
import { Box, Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Color, Data, Record, Roster, Schedule } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";
import { WarehouseDuty, rosterActivities, rosterAgencies, rosterCover, rosterDuties, rosterPositions, rosterShiftTimes, rosterStaff, rosterTeams, rosterWeeks } from "./roster.examples.js";

/** The warehouse's duties, read through their indexes. */
export const rosterColorDuties = e3.record("roster_color_duties", DictType(StringType, WarehouseDuty), {
    initial: rosterDuties.default!,
    indexes: (index) => ({
        // The duties by their times: what the Roster reads a week of them through.
        roster_color_duties_by_time: index.interval({ from: "start", to: "end" }),
        // The duties by position, and by group: what a colouring by either reads its values off.
        roster_color_duties_by_role: index.on(["role"]),
        roster_color_duties_by_team: index.on(["team"]),
    }),
    mutations: (mutation) => ({
        // The duties' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const rosterColorRecords = example({
    keywords: ["Roster", "Color", "Color.category", "Color.range", "Color.when", "color", "colour", "colour by", "Colour by", "initialColor", "Data.bindPaged", "indexes", "index.on", "values", "hints",
        "middle", "function of the row", "conditions", "Slice.bindRecords", "people", "week", "paged", "records", "#2172"],
    description: "Colour a Roster's duties over a record too large to read whole: a warehouse's week, paged through its interval index. By position and by group no values are named: each is read off the index of the record that starts with its field (`index.on([\"role\"])`, `index.on([\"team\"])`), which the page lists in `Data.bindPaged`'s `indexes`, and the rail's `hints` are their words. There are seventeen activities and six colours, so the app names the six that matter in `values` and the rest are Others. By length, a function of the duty, which names its ends, in two colours around eight hours; and by conditions, the first that holds. With None a tile is in its shift's own colour; while a colouring is on, in the colouring's.",
    fn: East.function([], UIComponentType, (_$) => <Reactive>{$ => {
        const duties = $.let(Record.bind(rosterColorDuties));
        const entries = $.let(Data.bindPaged(rosterColorDuties));
        const weeks = $.let(Record.bind(rosterWeeks));
        const cover = $.let(Record.bind(rosterCover));
        const staff = $.let(Data.bind(rosterStaff));
        const firms = $.let(Data.bind(rosterAgencies));
        const times = $.let(Data.bind(rosterShiftTimes));
        const teams = $.let(Data.bind(rosterTeams));
        const roles = $.let(Data.bind(rosterPositions));
        const acts = $.let(Data.bind(rosterActivities));
        // The rail's one source: the interval index the week in view is read through, and an index for each colouring that names no values.
        const slice = $.let(Slice.bindRecords("ex.rosterColorRecords", {
            duty: {
                source: Data.bindPaged(rosterColorDuties, {
                    indexes: ["roster_color_duties_by_time", "roster_color_duties_by_role", "roster_color_duties_by_team"],
                }),
                icon: { prefix: "fas", name: "user-clock" }, range: "start",
                fields: {
                    start: { label: "Dates" },
                    role: { label: "Position", hints: [{ value: "lead", label: "Lead" }, { value: "deputy", label: "Deputy" }, { value: "acting", label: "Acting" }, { value: "crew", label: "Crew" }] },
                    team: { label: "Group", hints: [{ value: "inbound", label: "Inbound" }, { value: "picking", label: "Picking" }, { value: "dispatch", label: "Dispatch" }] },
                },
            },
        }));
        return (
            <Box width="100%" height="760px">
                <Roster
                    id="rosterColorRecords"
                    week={{ start: "sunday" }}
                    slice={{ slice }}
                    inspector
                    view={{ layout: "people", period: "week", date: new Date("2028-03-09T00:00:00Z") }}
                    tileTimes="different"
                    events={{
                        duty: Schedule.events(duties, {
                            name: "Duty", icon: "user-clock", entries,
                            start: "start", end: "end", resource: { field: "who", of: { staff: "people", agency: "agencies" } },
                            shift: "shift", group: "team", position: "role", activity: "task",
                            color: {
                                // More activities than colours: the six that matter, by name, so no index is asked.
                                task: Color.category(WarehouseDuty, "task", { label: "Activity", values: [
                                    { value: "unload", label: "Unloading" }, { value: "putaway", label: "Put-away" }, { value: "reach", label: "Reach truck" },
                                    { value: "xdock", label: "Cross-dock" }, { value: "rcvqa", label: "Receiving QA" }, { value: "yard", label: "Yard" },
                                ] }),
                                // Every position and every group the record holds, read off its indexes.
                                role: Color.category(WarehouseDuty, "role", { label: "Position" }),
                                team: Color.category(WarehouseDuty, "team", { label: "Group" }),
                                // A function of the duty has no index to ask, so it names its ends.
                                length: Color.range(WarehouseDuty, (duty) => duty.start.durationHours(duty.end), { label: "Length", min: 4, max: 12, middle: 8, colors: ["orange", "blue"] }),
                                flags: Color.when(WarehouseDuty, [
                                    { label: "Past eight hours", color: "danger", if: (duty) => duty.start.durationHours(duty.end).greater(8.0) },
                                    { label: "Night", color: "purple", if: (duty) => duty.shift.equal("night") },
                                ], { label: "Watch" }),
                            },
                        }),
                    }}
                    resources={{
                        people: Schedule.resources(staff.read(), { name: "People", icon: "user", label: (p) => p.name, group: (p) => p.team,
                            position: (p) => p.position, skills: (p) => p.skills, contract: (p) => p.contract, agency: (p) => p.agency,
                            trainer: (p) => p.trainer, trainee: (p) => p.trainee, usual: (p) => p.usual }),
                        agencies: Schedule.resources(firms.read(), { name: "Agencies", icon: "building", label: (a) => a.name }),
                    }}
                    periods={Schedule.periods(weeks, { every: "week", status: { field: "state", draft: "open", published: "issued" }, dismissed: "dismissed" })}
                    targets={Roster.targets(cover, { day: "day", group: "team", shift: "shift", positions: "heads", hours: "hours" })}
                    // Each shift's own colour, which its tiles take while no colouring is on.
                    shifts={Roster.shifts(times.read(), { label: (s) => s.label, code: (s) => s.code, start: (s) => s.start, hours: (s) => s.hours, order: (s) => s.order, color: (s) => s.colour })}
                    groups={Roster.groups(teams.read(), { label: (t) => t.label, order: (t) => t.order })}
                    positions={Roster.positions(roles.read(), { label: (p) => p.label, code: (p) => p.code, lead: (p) => p.lead, order: (p) => p.order })}
                    activities={Roster.activities(acts.read(), { label: (a) => a.label, code: (a) => a.code, group: (a) => a.group, order: (a) => a.order })}
                    rules={{ rest: 10.0 }}
                    library={[Roster.library.people(), Roster.library.activities()]}
                    initialColor="task"
                />
            </Box>
        );
    }}</Reactive>),
    inputs: [],
});
