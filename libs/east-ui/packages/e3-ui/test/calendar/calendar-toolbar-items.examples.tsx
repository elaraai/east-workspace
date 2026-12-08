/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * Items of the app's own in a Calendar's toolbar (east-workspace#1844,
 * `toolbarItems`): the shift the page plans chosen in the calendar's toolbar —
 * a segmented choice leading the row — and the plan published from it, a
 * button at the row's end. The page holds what they change; the line over the
 * calendar says it.
 *
 * - `calendarToolbarItems`, a print works' press runs on its presses, a
 *   record's events under one rail and saved through the record: the button
 *   before the history.
 * - `calendarToolbarItemsReadOnly`, the same runs read only, with no rail: a
 *   calendar with no history, so the button ends the row.
 */

import { DateTimeType, DictType, East, NullType, StringType, StructType, example, some } from "@elaraai/east";
import { Box, Reactive, Slice, State, Text, UIComponentType, VStack } from "@elaraai/east-ui";
import { Calendar, Data, Record, Toolbar } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A press of the print works: its name and the hall it stands in. */
export const CalendarToolbarPress = StructType({ name: StringType, hall: StringType });

/** A press run: the job it prints, when it runs and the press it runs on. */
export const CalendarToolbarRun = StructType({ job: StringType, start: DateTimeType, end: DateTimeType, press: StringType });

/** The presses, read whole: the calendar's resources. */
export const calendarToolbarPresses = e3.record("calendar_toolbar_presses", DictType(StringType, CalendarToolbarPress), {
    initial: new Map([
        ["press1", { name: "Press 1", hall: "Hall 1" }],
        ["press2", { name: "Press 2", hall: "Hall 1" }],
        ["press3", { name: "Press 3", hall: "Hall 2" }],
    ]),
});

/** The press runs, indexed by when they run: on their own, and after their press, which the rail narrows them by. */
export const calendarToolbarRuns = e3.record("calendar_toolbar_runs", DictType(StringType, CalendarToolbarRun), {
    initial: new Map([
        ["run1", { job: "Catalogue", start: new Date("2026-10-01T06:00:00Z"), end: new Date("2026-10-01T10:00:00Z"), press: "press1" }],
        ["run2", { job: "Brochure", start: new Date("2026-10-01T08:00:00Z"), end: new Date("2026-10-01T13:00:00Z"), press: "press2" }],
        ["run3", { job: "Poster", start: new Date("2026-10-01T11:00:00Z"), end: new Date("2026-10-01T12:30:00Z"), press: "press3" }],
        ["run4", { job: "Leaflet", start: new Date("2026-10-02T09:00:00Z"), end: new Date("2026-10-02T12:00:00Z"), press: "press1" }],
        ["run5", { job: "Carton", start: new Date("2026-10-02T13:00:00Z"), end: new Date("2026-10-02T17:00:00Z"), press: "press2" }],
        ["run6", { job: "Label", start: new Date("2026-09-30T08:00:00Z"), end: new Date("2026-09-30T10:00:00Z"), press: "press3" }],
    ]),
    indexes: (index) => ({
        // The rail reads the runs through their interval indexes: a narrowing keeps every run overlapping the window once.
        calendar_toolbar_runs_by_time: index.interval({ from: "start", to: "end" }),
        calendar_toolbar_runs_by_press_time: index.interval({ on: ["press"], from: "start", to: "end" }),
    }),
    mutations: (mutation) => ({
        // The runs' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const calendarToolbarItems = example({
    keywords: ["Calendar", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "More menu", "fold", "icon", "start", "end", "State", "State.bind", "onClick", "onChange", "Slice.bindRecords", "#1844"],
    description: "Items of the app's own in a Calendar's toolbar — `toolbarItems`, the option every builder takes: each declared with `Toolbar.button`, `Toolbar.segment` or `Toolbar.component` under a key of its own. A print works' press runs on its presses: the shift the page plans is a segmented choice leading the row, before the rail and the calendar's own items, and Publish plan a button at its end, after Search Records and before the history, which stays last. Each is drawn with the calendar's own parts and nothing marks it as the app's; it folds with the calendar's items, after every step of theirs — the choice to a menu chip that names the chosen shift, the button to its icon, named by its label — and where the row still does not fit, both gather in one More menu before the history, each line doing what its control does; a phone's row holds them in More. The page holds what they change — the shift in a State the choice writes and reads back, the shift last published in another the button writes — and Publish plan is off, in every form and in More, once the chosen shift's plan is published",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // The presses, read whole beside the runs' pages; the runs' record, which the calendar saves through; and the
            // runs paged — through their interval indexes for the rail, and their own entries for the kind.
            const presses = $.let(Data.bind(calendarToolbarPresses));
            const runs = $.let(Record.bind(calendarToolbarRuns));
            const runIndex = $.let(Data.bindPaged(calendarToolbarRuns, { indexes: ["calendar_toolbar_runs_by_time", "calendar_toolbar_runs_by_press_time"] }));
            const runEntries = $.let(Data.bindPaged(calendarToolbarRuns));
            // One rail, a source named after the event kind's slot: its range the window the navigation writes.
            const slice = $.let(Slice.bindRecords("calendar.toolbarItems", {
                run: {
                    source: runIndex,
                    icon: { prefix: "fas", name: "print" },
                    fields: { press: { label: "Press", hints: ["press1", "press2", "press3"] }, start: { label: "Dates" } },
                    range: "start",
                },
            }));
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "calendarToolbarItems.shift", "late"));
            const published = $.let(State.bind([StringType], "calendarToolbarItems.published", "none"));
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
                        <Calendar
                            id="toolbarItems"
                            view={{ date: new Date("2026-10-01T00:00:00Z") }}
                            now={new Date("2026-10-01T10:15:00Z")}
                            slice={{ slice }}
                            resources={{
                                presses: Calendar.resources(presses.read(), { name: "Presses", icon: "print", label: row => row.name, meta: row => some(row.hall) }),
                            }}
                            events={{
                                run: Calendar.events(runs, {
                                    name: "Press runs", icon: "print", title: "job", start: "start", end: "end",
                                    resource: { field: "press", of: "presses" }, entries: runEntries,
                                }),
                            }}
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

export const calendarToolbarItemsReadOnly = example({
    keywords: ["Calendar", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "readOnly", "read only", "State", "State.bind", "onClick", "onChange", "#1844"],
    description: "The same two items of the app's own in the toolbar of a read-only Calendar with no rail — the day's press runs on their presses, nothing saved, so no history: the shift's segmented choice leads the row, before the calendar's own items, and Publish plan ends it, after Search Records. They fold and gather in More at the row's floor, as in any builder's toolbar; the page holds what they change, each in a State of its own",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // The presses and the runs, each read whole.
            const presses = $.let(Data.bind(calendarToolbarPresses));
            const runs = $.let(Record.bind(calendarToolbarRuns));
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "calendarToolbarItemsReadOnly.shift", "late"));
            const published = $.let(State.bind([StringType], "calendarToolbarItemsReadOnly.published", "none"));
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
                        <Calendar
                            id="toolbarItemsReadOnly"
                            readOnly
                            view={{ period: "day", date: new Date("2026-10-01T00:00:00Z") }}
                            now={new Date("2026-10-01T10:15:00Z")}
                            resources={{
                                presses: Calendar.resources(presses.read(), { name: "Presses", icon: "print", label: row => row.name, meta: row => some(row.hall) }),
                            }}
                            events={{
                                run: Calendar.events(runs, {
                                    name: "Press runs", icon: "print", title: "job", start: "start", end: "end",
                                    resource: { field: "press", of: "presses" },
                                }),
                            }}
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
