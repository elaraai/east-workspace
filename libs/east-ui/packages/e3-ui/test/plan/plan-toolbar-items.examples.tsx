/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * Items of the app's own in a Plan's toolbar (east-workspace#1844,
 * `toolbarItems`): the shift the page plans chosen in the Plan's toolbar — a
 * segmented choice leading the row — and the plan published from it, a button
 * at the row's end. The page holds what they change; the line over the Plan
 * says it.
 *
 * - `planToolbarItems`, a print works' week of jobs on its presses, an event
 *   kind over a record of its own: the button before the history.
 * - `planToolbarItemsRows`, the week's milestones as rows of the page's own,
 *   which reads and saves nothing: the same two items, the button ending the
 *   row.
 *
 * @packageDocumentation
 */

import { DateTimeType, DictType, East, NullType, OptionType, StringType, StructType, example, some, variant } from "@elaraai/east";
import { Box, EventStateType, Reactive, Slice, State, Text, UIComponentType, VStack } from "@elaraai/east-ui";
import { Data, Plan, Record, Schedule, Toolbar } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A press: its name and the hall it stands in. */
export const ToolbarPress = StructType({ name: StringType, hall: StringType });

/** A print job: what it prints, when it runs and on which press, the stock it prints on and the state it is in. */
export const ToolbarJob = StructType({
    title: StringType,
    start: OptionType(DateTimeType),
    end: OptionType(DateTimeType),
    press: OptionType(StringType),
    stock: StringType,
    state: EventStateType,
});

/** The presses, two in each hall: the Plan's rows, read whole. A Plan given no `record` writes none of them. */
export const planToolbarPresses = e3.record("plan_toolbar_presses", DictType(StringType, ToolbarPress), {
    initial: new Map([
        ["p1", { name: "Press 1", hall: "Hall 1" }],
        ["p2", { name: "Press 2", hall: "Hall 1" }],
        ["p3", { name: "Press 3", hall: "Hall 2" }],
        ["p4", { name: "Press 4", hall: "Hall 2" }],
    ]),
    mutations: (mutation) => ({
        // The presses' patch door: the works edits its presses elsewhere, and a Plan reads them live.
        patch: mutation.patch(),
    }),
});

/** The week's jobs, a record of their own: six on the presses over the week of Monday 5 October 2026. */
export const planToolbarJobs = e3.record("plan_toolbar_jobs", DictType(StringType, ToolbarJob), {
    initial: new Map([
        ["J-01", { title: "Catalogue", start: some(new Date("2026-10-05T06:00:00Z")), end: some(new Date("2026-10-05T14:00:00Z")), press: some("p1"), stock: "Coated", state: variant("actual", null) }],
        ["J-02", { title: "Handbook", start: some(new Date("2026-10-07T06:00:00Z")), end: some(new Date("2026-10-07T18:00:00Z")), press: some("p1"), stock: "Uncoated", state: variant("confirmed", null) }],
        ["J-03", { title: "Flyers", start: some(new Date("2026-10-06T06:00:00Z")), end: some(new Date("2026-10-06T12:00:00Z")), press: some("p2"), stock: "Uncoated", state: variant("confirmed", null) }],
        ["J-04", { title: "Posters", start: some(new Date("2026-10-08T06:00:00Z")), end: some(new Date("2026-10-08T16:00:00Z")), press: some("p3"), stock: "Coated", state: variant("confirmed", null) }],
        ["J-05", { title: "Gift boxes", start: some(new Date("2026-10-06T08:00:00Z")), end: some(new Date("2026-10-06T20:00:00Z")), press: some("p4"), stock: "Board", state: variant("proposed", variant("added", null)) }],
        ["J-06", { title: "Loyalty cards", start: some(new Date("2026-10-09T06:00:00Z")), end: some(new Date("2026-10-09T10:00:00Z")), press: some("p4"), stock: "Board", state: variant("confirmed", null) }],
    ]),
    indexes: (index) => ({
        // The jobs over the interval each runs, alone and after its stock: what the rail narrows them through.
        plan_toolbar_jobs_by_time: index.interval({ from: "start", to: "end" }),
        plan_toolbar_jobs_by_stock_time: index.interval({ on: ["stock"], from: "start", to: "end" }),
    }),
    mutations: (mutation) => ({
        // The jobs' patch door: Save commits a moved job through it.
        patch: mutation.patch(),
    }),
});

export const planToolbarItems = example({
    keywords: ["Plan", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "More menu", "fold", "icon", "start", "end", "State", "State.bind", "onClick", "onChange", "Slice.bindRecords",
        "Plan.series.resources", "Schedule.events", "#1844"],
    description: "Items of the app's own in a Plan's toolbar — `toolbarItems`, the option every builder takes: each declared with `Toolbar.button`, `Toolbar.segment` or `Toolbar.component` under a key of its own. A print works' week of jobs on its presses: the shift the page plans is a segmented choice leading the row, before the Plan's own items — its rail, its dates and its zoom — and Publish plan a button at its end, before the history, which stays last. Each is drawn with the Plan's own parts and nothing marks it as the app's; it folds with the Plan's items, after every step of theirs — the choice to a menu chip that names the chosen shift, the button to its icon, named by its label — and where the row still does not fit, both gather in one More menu before the history, a choice as its name over its options and a button as a line with its icon, each line doing what its control does; a phone's row holds them in More. The page holds what they change — the shift in a State the choice writes and reads back, the shift last published in another the button writes — and Publish plan is off, in every form and in More, once the chosen shift's plan is published",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // The presses, read whole, and the jobs' record, which Save commits a moved job to.
            const presses = $.let(Record.bind(planToolbarPresses, []));
            const jobs = $.let(Record.bind(planToolbarJobs));
            // One rail over the jobs: their stock, and their dates the window the toolbar's dates write.
            const slice = $.let(Slice.bindRecords("plan.toolbarItems", {
                job: {
                    source: Data.bindPaged(planToolbarJobs, { indexes: ["plan_toolbar_jobs_by_time", "plan_toolbar_jobs_by_stock_time"] }),
                    label: "Print jobs", icon: { prefix: "fas", name: "file-lines" },
                    fields: { stock: { label: "Stock", hints: ["Coated", "Uncoated", "Board"] }, start: { label: "Dates" } }, range: "start",
                },
            }));
            // A kind narrowed through its source reads one job by its key through the record's own entries.
            const jobEntries = $.let(Data.bindPaged(planToolbarJobs));
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "planToolbarItems.shift", "late"));
            const published = $.let(State.bind([StringType], "planToolbarItems.published", "none"));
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
                    <Box height="360px">
                        <Plan
                            id="planToolbarItems"
                            axis={Plan.axis({
                                window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-10T00:00:00Z") },
                                resolution: "day", resolutions: ["day", "week"],
                            })}
                            slice={{ slice }}
                            // The presses are its rows: each a landing row its jobs land on, by `press`.
                            data={presses.read()}
                            series={[Plan.series.resources(ToolbarPress, {
                                key: "presses", title: "Presses", icon: "print", label: (press) => press.name, sub: (press) => some(press.hall),
                            })]}
                            events={{
                                job: Schedule.events(jobs, {
                                    name: "Print job", icon: "file-lines",
                                    title: "title", start: "start", end: "end",
                                    resource: { field: "press", of: "presses" },
                                    state: "state",
                                    // Narrowed through its source of the slice (`job`): one job is read by its key here.
                                    entries: jobEntries,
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

export const planToolbarItemsRows = example({
    keywords: ["Plan", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "rows", "Plan.events", "Plan.mark", "milestones", "read-only", "State", "State.bind", "onClick", "onChange", "#1844"],
    description: "The same two items of the app's own in the toolbar of a Plan of rows of its own — a week's milestones, no record read and none saved, so no rail and no history: the shift's segmented choice leads the row, before the Plan's dates and its zoom, and Publish plan ends it. They fold after every step of the Plan's own and gather in More at the row's floor, as in any builder's toolbar; the page holds what they change, each in a State of its own",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "planToolbarItemsRows.shift", "late"));
            const published = $.let(State.bind([StringType], "planToolbarItemsRows.published", "none"));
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
                    <Box height="240px">
                        <Plan
                            id="planToolbarItemsRows"
                            axis={Plan.axis({
                                window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-10T00:00:00Z") },
                                resolution: "day", resolutions: ["day", "week"],
                            })}
                            // Rows of the page's own: the week's milestones.
                            rows={[
                                Plan.events({ key: "proofs", label: "Proofs", marks: [Plan.mark({ key: "sign-off", at: new Date("2026-10-07T00:00:00Z"), kind: "milestone" })] }),
                                Plan.events({ key: "dispatch", label: "Dispatch", marks: [Plan.mark({ key: "collection", at: new Date("2026-10-09T00:00:00Z"), kind: "milestone" })] }),
                            ]}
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
