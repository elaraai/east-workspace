/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A Roster of duties from several systems (`e3.recordComposite`,
 * east-workspace#2079): each loaded duty names its source where one's own has
 * its remove button.
 */

import { DateTimeType, DictType, East, StringType, StructType, example, variant } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Data, Record, Roster, Schedule } from "@elaraai/e3-ui";
import { minimalShiftTimes, minimalTeams } from "./roster.examples.js";

/** A duty: who, when, its shift and its team. */
export const SourcedDuty = StructType({ person: StringType, start: DateTimeType, end: DateTimeType, shift: StringType, team: StringType });
/** One source's duties, keyed by its own codes. */
const SourcedDutyRows = DictType(StringType, SourcedDuty);

/** One of the staff: a name and a team. */
export const SourcedWorker = StructType({ name: StringType, team: StringType });

/** The staff. */
export const sourcedWorkers = e3.record("sourced_workers", DictType(StringType, SourcedWorker), {
    initial: new Map([
        ["w-01", { name: "Ada Brook", team: "inbound" }], ["w-02", { name: "Tom Vale", team: "inbound" }], ["w-03", { name: "Priya Lane", team: "inbound" }],
        ["w-04", { name: "Christopher Wetherington", team: "dispatch" }], ["w-05", { name: "Noor Hill", team: "dispatch" }],
    ]),
});

/** The duties the payroll system holds: leave cover it has already agreed. */
export const sourcedDutiesPayroll = e3.input("sourced_duties_payroll", SourcedDutyRows, variant("value", new Map([
    ["1", { person: "w-01", start: new Date("2028-03-06T06:00:00Z"), end: new Date("2028-03-06T14:00:00Z"), shift: "early", team: "inbound" }],
    ["2", { person: "w-04", start: new Date("2028-03-07T14:00:00Z"), end: new Date("2028-03-07T22:00:00Z"), shift: "late", team: "dispatch" }],
])));

/** The duties a staffing agency fills. */
export const sourcedDutiesAgency = e3.input("sourced_duties_agency", SourcedDutyRows, variant("value", new Map([
    ["A-7", { person: "w-04", start: new Date("2028-03-06T14:00:00Z"), end: new Date("2028-03-06T22:00:00Z"), shift: "late", team: "dispatch" }],
])));

/** The duties of the site's first aiders, which a safety system sets. */
export const sourcedDutiesSafety = e3.input("sourced_duties_safety", SourcedDutyRows, variant("value", new Map([
    ["F", { person: "w-03", start: new Date("2028-03-06T06:00:00Z"), end: new Date("2028-03-06T14:00:00Z"), shift: "early", team: "inbound" }],
])));

/** The duties, one record: what three systems load, read only here, beside the duties the site plans itself. */
export const sourcedDuties = e3.recordComposite("sourced_duties", SourcedDuty, {
    sources: (source) => ({
        payroll: source.loadDiff(StringType, sourcedDutiesPayroll, East.function([SourcedDutyRows], SourcedDutyRows, (_$, rows) => rows)),
        agency: source.loadDiff(StringType, sourcedDutiesAgency, East.function([SourcedDutyRows], SourcedDutyRows, (_$, rows) => rows)),
        safety: source.loadDiff(StringType, sourcedDutiesSafety, East.function([SourcedDutyRows], SourcedDutyRows, (_$, rows) => rows)),
        site: source.mutations(StringType),
    }),
    initial: {
        site: new Map([
            ["d-1", { person: "w-02", start: new Date("2028-03-06T06:00:00Z"), end: new Date("2028-03-06T14:00:00Z"), shift: "early", team: "inbound" }],
            ["d-2", { person: "w-05", start: new Date("2028-03-06T14:00:00Z"), end: new Date("2028-03-06T22:00:00Z"), shift: "late", team: "dispatch" }],
        ]),
    },
    mutations: (mutation) => ({
        // The site's own duties' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const rosterSources = example({
    keywords: ["Roster", "Schedule.events", "Record.bind", "sources", "source tag", "label", "icon", "e3.recordComposite", "composite", "loaded duty", "read only", "locked", "origin"],
    description: "A Roster over a composite record: each loaded duty names the system it came from — a label, a longer one trimmed to fit, an icon — where a duty of the site's own has its remove button, in Shifts and in People, and neither moves nor goes, saying why under it where that is tried",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const rota = $.let(Record.bind(sourcedDuties, {
                sources: {
                    payroll: variant("label", "Payroll"),
                    agency: variant("label", "Northgate Staffing"),
                    safety: variant("icon", { prefix: "fas", name: "kit-medical" }),
                },
            }));
            const staff = $.let(Data.bind(sourcedWorkers));
            const times = $.let(Data.bind(minimalShiftTimes));
            const groups = $.let(Data.bind(minimalTeams));
            return (
                <Box height="720px" width="100%">
                    <Roster
                        id="rosterSources"
                        inspector
                        view={{ date: new Date("2028-03-06T00:00:00Z") }}
                        events={{ duty: Schedule.events(rota, {
                            name: "Duty", icon: "user-clock", start: "start", end: "end",
                            resource: { field: "person", of: "people" }, shift: "shift", group: "team",
                        }) }}
                        resources={{ people: Schedule.resources(staff.read(), { name: "People", icon: "user", label: w => w.name, group: w => w.team }) }}
                        shifts={Roster.shifts(times.read(), { label: s => s.name, code: s => s.code, start: s => s.starts, hours: s => s.hours, order: s => s.order })}
                        groups={Roster.groups(groups.read(), { label: t => t.name })}
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
