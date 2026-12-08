/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * Items of the app's own in a Sheet's toolbar (east-workspace#1844,
 * `toolbarItems`): the shift the page plans chosen in the sheet's toolbar — a
 * segmented choice leading the row — and the plan published from it, a button
 * at the row's end. The page holds what they change; the line over the sheet
 * says it.
 *
 * - `sheetToolbarItems`, a print works' press runs, a record's rows under one
 *   rail and saved through the record: the button before the history.
 * - `sheetToolbarItemsReadOnly`, the day's runs as rows of the page's own,
 *   read only, a sheet with no control of its own: its toolbar is the same two
 *   items, the button ending the row.
 */

import { ArrayType, DictType, East, FloatType, NullType, StringType, StructType, example } from "@elaraai/east";
import { Box, Reactive, Slice, State, Text, UIComponentType, VStack } from "@elaraai/east-ui";
import { Data, Record, Sheet, Toolbar } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A press run: the job it prints, the press it runs on, the hall the press stands in and the hours it is planned to take. */
export const ToolbarRun = StructType({ job: StringType, press: StringType, hall: StringType, hours: FloatType });

/** The press runs, indexed by what the rail searches and filters by. */
export const sheetToolbarRuns = e3.record("sheet_toolbar_runs", DictType(StringType, ToolbarRun), {
    initial: new Map([
        ["R-01", { job: "Catalogue", press: "Press 1", hall: "Hall 1", hours: 8.0 }],
        ["R-02", { job: "Brochure", press: "Press 2", hall: "Hall 1", hours: 6.5 }],
        ["R-03", { job: "Poster", press: "Press 3", hall: "Hall 1", hours: 4.0 }],
        ["R-04", { job: "Leaflet", press: "Press 4", hall: "Hall 2", hours: 2.5 }],
        ["R-05", { job: "Carton", press: "Press 5", hall: "Hall 2", hours: 8.0 }],
        ["R-06", { job: "Label", press: "Press 6", hall: "Hall 3", hours: 7.5 }],
    ]),
    indexes: (index) => ({
        // What the rail searches and filters by.
        sheet_toolbar_runs_by_job: index.on(["job"]),
        sheet_toolbar_runs_by_hall: index.on(["hall"]),
    }),
    mutations: (mutation) => ({
        // The runs' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

/** A run as the read-only sheet holds it: a row of the page's own, identified by `id`. */
export const ToolbarRunRow = StructType({ id: StringType, job: StringType, press: StringType, hours: FloatType });

export const sheetToolbarItems = example({
    keywords: ["Sheet", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "More menu", "fold", "icon", "start", "end", "State", "State.bind", "onClick", "onChange", "Slice.bindRecords", "#1844"],
    description: "Items of the app's own in a Sheet's toolbar — `toolbarItems`, the option every builder takes: each declared with `Toolbar.button`, `Toolbar.segment` or `Toolbar.component` under a key of its own. A print works' press runs: the shift the page plans is a segmented choice leading the row, before the sheet's own items, and Publish plan a button at its end, after the rail and before the history, which stays last. Each is drawn with the sheet's own parts and nothing marks it as the app's; it folds with the sheet's items, after every step of theirs — the choice to a menu chip that names the chosen shift, the button to its icon, named by its label — and where the row still does not fit, both gather in one More menu before the history, each line doing what its control does; a phone's row holds them in More. The page holds what they change — the shift in a State the choice writes and reads back, the shift last published in another the button writes — and Publish plan is off, in every form and in More, once the chosen shift's plan is published",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // The runs' record, which the sheet is handed beside its rail and saves through.
            const runs = $.let(Record.bind(sheetToolbarRuns));
            const slice = $.let(Slice.bindRecords("sheet.toolbarItems", {
                rows: {
                    source: Data.bindPaged(sheetToolbarRuns, { indexes: ["sheet_toolbar_runs_by_job", "sheet_toolbar_runs_by_hall"] }),
                    label: "Runs",
                    fields: { job: { label: "Job" }, hall: { label: "Hall", hints: ["Hall 1", "Hall 2", "Hall 3"] } },
                    search: ["job"],
                },
            }));
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "sheetToolbarItems.shift", "late"));
            const published = $.let(State.bind([StringType], "sheetToolbarItems.published", "none"));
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
                        <Sheet
                            name="sheetToolbarItems"
                            slice={{ slice }}
                            record={runs}
                            edits={{ insertRows: false }}
                            columns={{
                                job:   Sheet.column.text(ToolbarRun, { header: "Job", width: "168px" }),
                                press: Sheet.column.text(ToolbarRun, { header: "Press", width: "112px" }),
                                hall:  Sheet.column.text(ToolbarRun, { header: "Hall", width: "112px" }),
                                hours: Sheet.column.quantity(ToolbarRun, { header: "Hours", width: "96px", unit: "h" }),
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

export const sheetToolbarItemsReadOnly = example({
    keywords: ["Sheet", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "readOnly", "read only", "data", "rows", "State", "State.bind", "onClick", "onChange", "#1844"],
    description: "The same two items of the app's own in the toolbar of a read-only Sheet over rows of the page's own — the day's press runs, no record read and none saved, no rail, no search and no history: a sheet with no control of its own, which draws its toolbar for them, the shift's segmented choice leading the row and Publish plan ending it. They fold and gather in More at the row's floor, as in any builder's toolbar; the page holds what they change, each in a State of its own",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // Rows of the page's own: the day's runs.
            const rows = $.const([
                { id: "R-01", job: "Catalogue", press: "Press 1", hours: 8.0 },
                { id: "R-02", job: "Brochure", press: "Press 2", hours: 6.5 },
                { id: "R-03", job: "Poster", press: "Press 3", hours: 4.0 },
            ], ArrayType(ToolbarRunRow));
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "sheetToolbarItemsReadOnly.shift", "late"));
            const published = $.let(State.bind([StringType], "sheetToolbarItemsReadOnly.published", "none"));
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
                        <Sheet
                            name="sheetToolbarItemsReadOnly"
                            data={rows}
                            id="id"
                            readOnly
                            columns={{
                                job:   Sheet.column.text(ToolbarRunRow, { header: "Job", width: "168px" }),
                                press: Sheet.column.text(ToolbarRunRow, { header: "Press", width: "112px" }),
                                hours: Sheet.column.quantity(ToolbarRunRow, { header: "Hours", width: "96px", unit: "h" }),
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
