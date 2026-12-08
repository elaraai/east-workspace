/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * Items of the app's own in a Record's toolbar (east-workspace#1844,
 * `toolbarItems`): a print works' press plan, the shift it plans chosen in
 * its toolbar — a segmented choice at the row's start, after the title — and
 * the plan published from it, a button at the row's end, before the history.
 * The page holds what they change; the line over the Record says it.
 *
 * - `recordToolbarItems`, the two items every builder's example holds.
 * - `recordToolbarItemsMany`, the plan with six: two choices and a badge of
 *   the page's own at the row's start, three buttons at its end — one with no
 *   icon. They are more than a narrow frame's row holds folded, so there the
 *   choices and the buttons gather in More, the badge staying in the row.
 */

import { DictType, East, FloatType, IntegerType, NullType, StringType, StructType, example } from "@elaraai/east";
import { Badge, Box, Reactive, Slice, State, Text, UIComponentType, VStack } from "@elaraai/east-ui";
import { Data, Record, Toolbar } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A press on the plan: its name, the hall it stands in, who leads its crew and the hours it is planned to run. */
export const ShiftPress = StructType({ name: StringType, hall: StringType, lead: StringType, hours: FloatType });

/** The presses, indexed by what the rail searches and filters by. */
export const recordToolbarPresses = e3.record("record_toolbar_presses", DictType(StringType, ShiftPress), {
    initial: new Map([
        ["P-01", { name: "Press 1", hall: "Hall 1", lead: "A. Morgan", hours: 8.0 }],
        ["P-02", { name: "Press 2", hall: "Hall 1", lead: "B. Ellis", hours: 6.5 }],
        ["P-03", { name: "Press 3", hall: "Hall 1", lead: "C. Okafor", hours: 4.0 }],
        ["P-04", { name: "Press 4", hall: "Hall 2", lead: "D. Silva", hours: 0.0 }],
        ["P-05", { name: "Press 5", hall: "Hall 2", lead: "E. Novak", hours: 8.0 }],
        ["P-06", { name: "Press 6", hall: "Hall 3", lead: "F. Haddad", hours: 7.5 }],
    ]),
    indexes: (index) => ({
        // What the rail searches and filters by.
        record_toolbar_presses_by_name: index.on(["name"]),
        record_toolbar_presses_by_hall: index.on(["hall"]),
    }),
    mutations: (mutation) => ({
        // The presses' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const recordToolbarItems = example({
    keywords: ["Record", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "segmented control", "segment", "More", "More menu", "fold", "icon", "start", "end", "State", "State.bind", "onClick", "onChange", "Slice.bindRecords", "#1844"],
    description: "Items of the app's own in a Record's toolbar — `toolbarItems`, the option every builder takes: each declared with `Toolbar.button`, `Toolbar.segment` or `Toolbar.component` under a key of its own. A print works' press plan: the shift it plans is a segmented choice at the row's start, after the title and its count and before the Record's own items, and Publish plan a button at its end, after Add and Delete and before the history, which stays last. Each is drawn with the Record's own parts and nothing marks it as the app's; it folds with the Record's items, after every step of theirs — the choice to a menu chip that names the chosen shift, the button to its icon, named by its label — and where the row still does not fit, both gather in one More menu before the history, a choice as its name over its options and a button as a line with its icon, each line doing what its control does; a phone's row holds them in More, before Filters and Add. The page holds what they change — the shift in a State the choice writes and reads back, the shift last published in another the button writes — and Publish plan is off, in every form and in More, once the chosen shift's plan is published",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const presses = $.let(Record.bind(recordToolbarPresses));
            const slice = $.let(Slice.bindRecords("record.toolbarItems", {
                rows: {
                    source: Data.bindPaged(recordToolbarPresses, { indexes: ["record_toolbar_presses_by_name", "record_toolbar_presses_by_hall"] }),
                    label: "Presses",
                    fields: { name: { label: "Press" }, hall: { label: "Hall", hints: ["Hall 1", "Hall 2", "Hall 3"] } },
                    search: ["name"],
                },
            }));
            // The page's own state: the shift being planned, and the shift whose plan was last published.
            const shift = $.let(State.bind([StringType], "recordToolbarItems.shift", "late"));
            const published = $.let(State.bind([StringType], "recordToolbarItems.published", "none"));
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
                        <Record
                            slice={{ slice }}
                            record={presses}
                            title="Press plan"
                            noun={{ singular: "press", plural: "presses" }}
                            columns={{
                                name:  Record.column.title(ShiftPress, { header: "Press", width: "168px" }),
                                hall:  Record.column.text(ShiftPress, { header: "Hall", width: "112px" }),
                                lead:  Record.column.text(ShiftPress, { header: "Crew lead", width: "144px" }),
                                hours: Record.column.quantity(ShiftPress, { header: "Hours", width: "96px", unit: "h" }),
                            }}
                            toolbarItems={[
                                // At the row's start, after the title: the shift the page plans.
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
                            name="recordToolbarItems"
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const recordToolbarItemsMany = example({
    keywords: ["Record", "toolbarItems", "Toolbar", "Toolbar.button", "Toolbar.segment", "Toolbar.component", "toolbar", "toolbar items", "app items", "custom button", "toolbar button",
        "custom component", "Badge", "segmented control", "segment", "More", "More menu", "overflow", "fold", "icon", "start", "end", "State", "State.bind", "onClick", "onChange",
        "Slice.bindRecords", "#1844"],
    description: "Six items of the app's own in a Record's toolbar, one of each kind `toolbarItems` takes and more than a narrow row holds. At the row's start, after the title: the shift and the run length the page plans, each a `Toolbar.segment`, and a `Toolbar.component` — a badge of the page's own that says whether the chosen shift's plan is published, its forms given widest first. At its end, before the history: Export and Publish plan, each a `Toolbar.button` with an icon, and Print run sheet, one with none. They fold after every step of the Record's own — each choice to its menu chip, a button with an icon to its icon, the badge to its shorter form; a button with no icon keeps its words. Where the row still does not fit, the choices and the buttons leave it for one More menu before the history: the start side's choices, each its name over its options, a rule, then the end side's buttons in their order, each with its icon where it has one — every line doing what its control does, and off where its control is off. The badge is the page's own component, so it is no line of More and stays in the row in its narrowest form; a phone's row draws none of it and holds the rest in More. The page holds what the items change, each in a State of its own, and the line over the Record says it",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const presses = $.let(Record.bind(recordToolbarPresses));
            const slice = $.let(Slice.bindRecords("record.toolbarItemsMany", {
                rows: {
                    source: Data.bindPaged(recordToolbarPresses, { indexes: ["record_toolbar_presses_by_name", "record_toolbar_presses_by_hall"] }),
                    label: "Presses",
                    fields: { name: { label: "Press" }, hall: { label: "Hall", hints: ["Hall 1", "Hall 2", "Hall 3"] } },
                    search: ["name"],
                },
            }));
            // The page's own state: the shift and the run length being planned, the shift whose plan was last
            // published, and how many times the plan was exported and its run sheet printed.
            const shift = $.let(State.bind([StringType], "recordToolbarItemsMany.shift", "late"));
            const runs = $.let(State.bind([StringType], "recordToolbarItemsMany.run", "long"));
            const published = $.let(State.bind([StringType], "recordToolbarItemsMany.published", "none"));
            const exported = $.let(State.bind([IntegerType], "recordToolbarItemsMany.exported", 0n));
            const printed = $.let(State.bind([IntegerType], "recordToolbarItemsMany.printed", 0n));
            const planned = $.let(shift.read());
            const run = $.let(runs.read());
            const last = $.let(published.read());
            const exports = $.let(exported.read());
            const prints = $.let(printed.read());
            // Whether the chosen shift's plan is the one published: what the badge says, and what turns Publish plan off.
            const live = $.let(last.equals(planned));
            // What the toolbar's items do: each choice writes its own state, and each button its own.
            const setShift = $.const(East.function([StringType], NullType, ($, next) => {
                $(shift.write(next));
            }));
            const setRun = $.const(East.function([StringType], NullType, ($, next) => {
                $(runs.write(next));
            }));
            const publish = $.const(East.function([], NullType, ($) => {
                const now = $.let(shift.read());
                $(published.write(now));
            }));
            const exportPlan = $.const(East.function([], NullType, ($) => {
                const before = $.let(exported.read());
                $(exported.write(before.add(1n)));
            }));
            const printSheet = $.const(East.function([], NullType, ($) => {
                const before = $.let(printed.read());
                $(printed.write(before.add(1n)));
            }));
            return (
                <VStack gap="2" align="stretch">
                    <Text>{East.str`Planning the ${planned} shift, ${run} runs · last published: ${last} · exported ${exports} · printed ${prints}`}</Text>
                    <Box height="360px">
                        <Record
                            slice={{ slice }}
                            record={presses}
                            title="Press plan"
                            noun={{ singular: "press", plural: "presses" }}
                            columns={{
                                name:  Record.column.title(ShiftPress, { header: "Press", width: "168px" }),
                                hall:  Record.column.text(ShiftPress, { header: "Hall", width: "112px" }),
                                lead:  Record.column.text(ShiftPress, { header: "Crew lead", width: "144px" }),
                                hours: Record.column.quantity(ShiftPress, { header: "Hours", width: "96px", unit: "h" }),
                            }}
                            toolbarItems={[
                                // At the row's start, after the title, in the order given: the shift, the run length, the badge.
                                Toolbar.segment({
                                    key: "shift", label: "Shift", value: planned,
                                    options: [{ value: "early", label: "Early" }, { value: "late", label: "Late" }, { value: "night", label: "Night" }],
                                    onChange: setShift,
                                }),
                                Toolbar.segment({
                                    key: "run", label: "Run", value: run,
                                    options: [{ value: "short", label: "Short" }, { value: "long", label: "Long" }],
                                    onChange: setRun,
                                }),
                                // A component of the page's own, its forms widest first: no line of More, it stays in the row.
                                Toolbar.component({
                                    key: "state",
                                    forms: [
                                        <Badge>{live.ifElse(_$ => "Published", _$ => "Not published")}</Badge>,
                                        <Badge>{live.ifElse(_$ => "Live", _$ => "Draft")}</Badge>,
                                    ],
                                }),
                                // At the row's end, before the history, in the order given. A button with no icon keeps its words.
                                Toolbar.button({ key: "export", side: "end", label: "Export", icon: "file-export", onClick: exportPlan }),
                                Toolbar.button({ key: "print", side: "end", label: "Print run sheet", onClick: printSheet }),
                                Toolbar.button({
                                    key: "publish", side: "end", label: "Publish plan", icon: "paper-plane",
                                    tooltip: "Publish the chosen shift's plan to the floor", disabled: live, onClick: publish,
                                }),
                            ]}
                            name="recordToolbarItemsMany"
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});
