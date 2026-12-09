/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * Items of the app's own in a Roster's toolbar (east-workspace#1844,
 * `toolbarItems`): the shift the page plans chosen in the roster's toolbar —
 * a segmented choice leading the row — and the plan published from it, a
 * button at the row's end. The page holds what they change; the line over the
 * roster says it.
 *
 * - `rosterToolbarItems`, a print works' press crew over its own records,
 *   under one rail, its duties saved through their record and its weeks
 *   published: the button before the history, the Roster's own Publish after
 *   it.
 * - `rosterToolbarItemsReadOnly`, the same crew read only, with no rail and no
 *   weeks: a roster with no history and no Publish, so the button ends the row.
 */

import {
    DateTimeType, DictType, East, FloatType, IntegerType, NullType, SortedMap, StringType, StructType, VariantType, compareFor, example, variant,
    type ValueTypeOf,
} from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Box, Reactive, Slice, State, Text, UIComponentType, VStack } from "@elaraai/east-ui";
import { Data, Record, Roster, Schedule, Toolbar } from "@elaraai/e3-ui";

/** One of the press crew: a name and the hall they work in. */
export const RosterToolbarOperator = StructType({ name: StringType, hall: StringType });

/** A duty of the press crew: who, as a crew key; when, as worked; its shift and its hall. */
export const RosterToolbarDuty = StructType({ operator: StringType, start: DateTimeType, end: DateTimeType, shift: StringType, hall: StringType });

/** One of the works' shifts: a name, a code, when it starts, its hours and where it shows. */
export const RosterToolbarShiftTime = StructType({ name: StringType, code: StringType, starts: Schedule.Types.Clock, hours: FloatType, order: IntegerType });

/** One of the works' halls: a name. */
export const RosterToolbarHall = StructType({ name: StringType });

/** A week of the crew's rota: open, or issued and when. */
export const RosterToolbarWeek = StructType({ state: VariantType({ open: NullType, issued: StructType({ at: DateTimeType }) }) });

/** The crew, read whole for the roster's arithmetic, and indexed by hall and by name for its rail. */
export const rosterToolbarCrew = e3.record("roster_toolbar_crew", DictType(StringType, RosterToolbarOperator), {
    initial: new Map([
        ["op1", { name: "Ada Brook", hall: "hall1" }],
        ["op2", { name: "Tom Vale", hall: "hall1" }],
        ["op3", { name: "Mia Hart", hall: "hall2" }],
        ["op4", { name: "Sam Reed", hall: "hall2" }],
    ]),
    indexes: (index) => ({
        // The rail's fields, each on an index of its own.
        roster_toolbar_crew_by_hall: index.on(["hall"]),
        roster_toolbar_crew_by_name: index.on(["name"]),
    }),
});

/** The crew's duties, indexed by when they are worked: what the roster reads a week of them through. */
export const rosterToolbarDuties = e3.record("roster_toolbar_duties", DictType(StringType, RosterToolbarDuty), {
    initial: new Map([
        ["d1", { operator: "op1", start: new Date("2026-09-28T06:00:00Z"), end: new Date("2026-09-28T14:00:00Z"), shift: "early", hall: "hall1" }],
        ["d2", { operator: "op2", start: new Date("2026-09-28T14:00:00Z"), end: new Date("2026-09-28T22:00:00Z"), shift: "late", hall: "hall1" }],
        ["d3", { operator: "op3", start: new Date("2026-09-28T06:00:00Z"), end: new Date("2026-09-28T14:00:00Z"), shift: "early", hall: "hall2" }],
        ["d4", { operator: "op1", start: new Date("2026-09-29T06:00:00Z"), end: new Date("2026-09-29T14:00:00Z"), shift: "early", hall: "hall1" }],
        ["d5", { operator: "op4", start: new Date("2026-09-29T14:00:00Z"), end: new Date("2026-09-29T22:00:00Z"), shift: "late", hall: "hall2" }],
        ["d6", { operator: "op2", start: new Date("2026-09-30T22:00:00Z"), end: new Date("2026-10-01T06:00:00Z"), shift: "night", hall: "hall1" }],
    ]),
    indexes: (index) => ({
        // The duties by their times: the rail's source reads a week of them, its range the roster's navigation.
        roster_toolbar_duties_by_time: index.interval({ from: "start", to: "end" }),
    }),
    mutations: (mutation) => ({
        // The duties' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

/** The works' three shifts. */
export const rosterToolbarShiftTimes = e3.record("roster_toolbar_shift_times", DictType(StringType, RosterToolbarShiftTime), {
    initial: new Map([
        ["early", { name: "Early", code: "E", starts: { hour: 6n, minute: 0n }, hours: 8.0, order: 1n }],
        ["late", { name: "Late", code: "L", starts: { hour: 14n, minute: 0n }, hours: 8.0, order: 2n }],
        ["night", { name: "Night", code: "N", starts: { hour: 22n, minute: 0n }, hours: 8.0, order: 3n }],
    ]),
});

/** The works' two halls. */
export const rosterToolbarHalls = e3.record("roster_toolbar_halls", DictType(StringType, RosterToolbarHall), {
    initial: new Map([
        ["hall1", { name: "Hall 1" }],
        ["hall2", { name: "Hall 2" }],
    ]),
});

/** The weeks of the crew's rota, each keyed by its Monday: the week in view open, which the roster's Publish issues. */
export const rosterToolbarWeeks = e3.record("roster_toolbar_weeks", DictType(DateTimeType, RosterToolbarWeek), {
    initial: new SortedMap<Date, ValueTypeOf<typeof RosterToolbarWeek>>([
        [new Date("2026-09-28T00:00:00Z"), { state: variant("open", null) }],
    ], compareFor(DateTimeType)),
    mutations: (mutation) => ({
        // The weeks' patch door — Publish commits through it.
        patch: mutation.patch(),
    }),
});

export const rosterToolbarItems = example({
    keywords: ["Roster", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "More menu", "fold", "icon", "start", "end", "State", "State.bind", "onClick", "onChange", "Slice.bindRecords",
        "Schedule.periods", "Publish", "#1844"],
    description: "Items of the app's own in a Roster's toolbar — `toolbarItems`, the option every builder takes: each declared with `Toolbar.button`, `Toolbar.segment` or `Toolbar.component` under a key of its own. A print works' press crew, rostered across its halls and shifts: the shift the page plans is a segmented choice leading the row, before the rail and the roster's own items, and Publish plan a button at its end, after Search Records and before the history — the roster's own Publish, which issues the week, follows the history and stays last. Each is drawn with the roster's own parts and nothing marks it as the app's; it folds with the roster's items, after every step of theirs — the choice to a menu chip that names the chosen shift, the button to its icon, named by its label — and where the row still does not fit, both gather in one More menu before the history, each line doing what its control does; a phone's row holds them in More. The page holds what they change — the shift in a State the choice writes and reads back, the shift last published in another the button writes — and Publish plan is off, in every form and in More, once the chosen shift's plan is published",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // What the roster writes: the duties, and the weeks of the rota, each through its patch door. The duties are
            // paged — through their interval index for the rail, and their own entries for the kind — and so are the weeks.
            const rota = $.let(Record.bind(rosterToolbarDuties));
            const entries = $.let(Data.bindPaged(rosterToolbarDuties));
            const byTime = $.let(Data.bindPaged(rosterToolbarDuties, { indexes: ["roster_toolbar_duties_by_time"] }));
            const weeks = $.let(Record.bind(rosterToolbarWeeks));
            const weekEntries = $.let(Data.bindPaged(rosterToolbarWeeks));
            // Every operator is the calculation scope; the rail only chooses which show.
            const crew = $.let(Data.bind(rosterToolbarCrew));
            const crewIndex = $.let(Data.bindPaged(rosterToolbarCrew, { indexes: ["roster_toolbar_crew_by_hall", "roster_toolbar_crew_by_name"] }));
            const times = $.let(Data.bind(rosterToolbarShiftTimes));
            const halls = $.let(Data.bind(rosterToolbarHalls));
            // One rail: the week's duties, their range the week the navigation writes, and the crew by hall and name.
            const slice = $.let(Slice.bindRecords("roster.toolbarItems", {
                duty: { source: byTime, range: "start" },
                people: {
                    source: crewIndex,
                    icon: { prefix: "fas", name: "user" },
                    fields: { hall: { label: "Hall", hints: [{ value: "hall1", label: "Hall 1" }, { value: "hall2", label: "Hall 2" }] }, name: { label: "Name" } },
                },
            }));
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "rosterToolbarItems.shift", "late"));
            const published = $.let(State.bind([StringType], "rosterToolbarItems.published", "none"));
            const planned = $.let(shift.read());
            const last = $.let(published.read());
            // What the toolbar's items do: the choice writes the shift, the button publishes the shift chosen.
            const setShift = $.const(East.function([StringType], NullType, ($, next) => {
                $(shift.write(next));
            }));
            const publish = $.const(East.function([], NullType, ($) => {
                const now = $.let(shift.read());
                $(published.write(now));
            }));
            return (
                <VStack gap="2" align="stretch">
                    <Text>{East.str`Planning the ${planned} shift · last published: ${last}`}</Text>
                    <Box height="680px">
                        <Roster
                            id="toolbarItems"
                            slice={{ slice }}
                            view={{ date: new Date("2026-09-28T00:00:00Z") }}
                            events={{
                                duty: Schedule.events(rota, {
                                    name: "Duty", icon: "user-clock", entries,
                                    start: "start", end: "end", resource: { field: "operator", of: "people" },
                                    shift: "shift", group: "hall",
                                }),
                            }}
                            resources={{
                                people: Schedule.resources(crew.read(), { name: "Crew", icon: "user", label: row => row.name, group: row => row.hall }),
                            }}
                            // A week each, keyed by its Monday and read by key: the roster's own Publish issues the week in view.
                            periods={Schedule.periods(weeks, { every: "week", status: { field: "state", draft: "open", published: "issued" }, entries: weekEntries })}
                            shifts={Roster.shifts(times.read(), { label: row => row.name, code: row => row.code, start: row => row.starts, hours: row => row.hours, order: row => row.order })}
                            groups={Roster.groups(halls.read(), { label: row => row.name })}
                            toolbarItems={[
                                // Leading the row: the shift the page plans.
                                Toolbar.segment({
                                    key: "shift", label: "Shift", value: planned,
                                    options: [{ value: "early", label: "Early" }, { value: "late", label: "Late" }, { value: "night", label: "Night" }],
                                    onChange: setShift,
                                }),
                                // At the row's end, before the history: off once the chosen shift's plan is published.
                                Toolbar.button({
                                    key: "publish", side: "end", label: "Publish plan", icon: "paper-plane",
                                    tooltip: "Publish the chosen shift's plan to the floor", disabled: last.equals(planned), onClick: publish,
                                }),
                            ]}
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const rosterToolbarItemsReadOnly = example({
    keywords: ["Roster", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "readOnly", "read only", "State", "State.bind", "onClick", "onChange", "#1844"],
    description: "The same two items of the app's own in the toolbar of a read-only Roster with no rail and no weeks — the press crew's duties, nothing saved and nothing published, so no history and no Publish of the roster's own: the shift's segmented choice leads the row, before the roster's own items, and Publish plan ends it, after Search Records. They fold and gather in More at the row's floor, as in any builder's toolbar; the page holds what they change, each in a State of its own",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // The duties, the crew, the shifts and the halls, each read whole.
            const rota = $.let(Record.bind(rosterToolbarDuties));
            const crew = $.let(Data.bind(rosterToolbarCrew));
            const times = $.let(Data.bind(rosterToolbarShiftTimes));
            const halls = $.let(Data.bind(rosterToolbarHalls));
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "rosterToolbarItemsReadOnly.shift", "late"));
            const published = $.let(State.bind([StringType], "rosterToolbarItemsReadOnly.published", "none"));
            const planned = $.let(shift.read());
            const last = $.let(published.read());
            // What the toolbar's items do: the choice writes the shift, the button publishes the shift chosen.
            const setShift = $.const(East.function([StringType], NullType, ($, next) => {
                $(shift.write(next));
            }));
            const publish = $.const(East.function([], NullType, ($) => {
                const now = $.let(shift.read());
                $(published.write(now));
            }));
            return (
                <VStack gap="2" align="stretch">
                    <Text>{East.str`Planning the ${planned} shift · last published: ${last}`}</Text>
                    <Box height="560px">
                        <Roster
                            id="toolbarItemsReadOnly"
                            readOnly
                            view={{ date: new Date("2026-09-28T00:00:00Z") }}
                            events={{
                                duty: Schedule.events(rota, {
                                    name: "Duty", icon: "user-clock",
                                    start: "start", end: "end", resource: { field: "operator", of: "people" },
                                    shift: "shift", group: "hall",
                                }),
                            }}
                            resources={{
                                people: Schedule.resources(crew.read(), { name: "Crew", icon: "user", label: row => row.name, group: row => row.hall }),
                            }}
                            shifts={Roster.shifts(times.read(), { label: row => row.name, code: row => row.code, start: row => row.starts, hours: row => row.hours, order: row => row.order })}
                            groups={Roster.groups(halls.read(), { label: row => row.name })}
                            toolbarItems={[
                                // Leading the row: the shift the page plans.
                                Toolbar.segment({
                                    key: "shift", label: "Shift", value: planned,
                                    options: [{ value: "early", label: "Early" }, { value: "late", label: "Late" }, { value: "night", label: "Night" }],
                                    onChange: setShift,
                                }),
                                // Ending the row: off once the chosen shift's plan is published.
                                Toolbar.button({
                                    key: "publish", side: "end", label: "Publish plan", icon: "paper-plane",
                                    tooltip: "Publish the chosen shift's plan to the floor", disabled: last.equals(planned), onClick: publish,
                                }),
                            ]}
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});
