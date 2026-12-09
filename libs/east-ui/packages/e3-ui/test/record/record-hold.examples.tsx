/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * Columns held as a Record scrolls sideways (east-workspace#1915): a print
 * works' press plan, wider than its frame — where each press stands, who
 * leads its crew and its status, the process inks loaded, each shift's
 * hours, a note, and the day's plan, an action. The press's name stays at
 * the left beside the select column, as every Record's title does; the page
 * holds the status there with it, and the day's plan at the right, so a
 * planner filling in the night shift's hours still reads which press a row
 * is and closes its day without scrolling back.
 */

import { DictType, East, FloatType, NullType, OptionType, StringType, StructType, VariantType, ArrayType, example, none, some, variant } from "@elaraai/east";
import { Box, Reactive, StatusValueType, UIComponentType } from "@elaraai/east-ui";
import { Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** The process inks a press has loaded, in kg, each where it is weighed. */
export const Inks = StructType({ cyan: OptionType(FloatType), magenta: OptionType(FloatType), yellow: OptionType(FloatType), black: OptionType(FloatType) });

/** The hours a press runs in each shift, each where it is planned. */
export const Shifts = StructType({ day: OptionType(FloatType), night: OptionType(FloatType) });

/** Where a press's day stands: planned, or closed. */
export const DayPlan = VariantType({ planned: NullType, closed: NullType });

/** A press on the plan: its name, the hall it stands in, who leads its crew, its status, its inks, its shifts' hours, a note and its day. */
export const PlannedPress = StructType({
    name: StringType, hall: StringType, lead: StringType, status: StringType,
    inks: Inks, shifts: Shifts, notes: StringType, plan: OptionType(DayPlan),
});

/** The presses. Press 4 is set up, with no shift planned yet; Press 6's day is closed. */
export const recordHoldPresses = e3.record("record_hold_presses", DictType(StringType, PlannedPress), {
    initial: new Map([
        ["P-01", { name: "Press 1", hall: "Hall 1", lead: "A. Morgan", status: "running",
            inks: { cyan: some(18.5), magenta: some(16.0), yellow: some(21.2), black: some(30.4) },
            shifts: { day: some(8.0), night: some(6.0) }, notes: "Relined in December", plan: some(variant("planned", null)) }],
        ["P-02", { name: "Press 2", hall: "Hall 1", lead: "B. Ellis", status: "running",
            inks: { cyan: some(12.0), magenta: some(11.4), yellow: some(9.8), black: some(22.0) },
            shifts: { day: some(8.0), night: none }, notes: "", plan: some(variant("planned", null)) }],
        ["P-03", { name: "Press 3", hall: "Hall 1", lead: "C. Okafor", status: "setup",
            inks: { cyan: some(6.5), magenta: none, yellow: some(7.1), black: some(14.6) },
            shifts: { day: some(4.0), night: some(8.0) }, notes: "", plan: some(variant("planned", null)) }],
        ["P-04", { name: "Press 4", hall: "Hall 2", lead: "D. Silva", status: "setup",
            inks: { cyan: none, magenta: none, yellow: none, black: some(8.0) },
            shifts: { day: none, night: none }, notes: "Plates due at ten", plan: none }],
        ["P-05", { name: "Press 5", hall: "Hall 2", lead: "E. Novak", status: "running",
            inks: { cyan: some(20.0), magenta: some(19.5), yellow: some(18.0), black: some(27.3) },
            shifts: { day: some(8.0), night: some(8.0) }, notes: "", plan: some(variant("planned", null)) }],
        ["P-06", { name: "Press 6", hall: "Hall 2", lead: "F. Haddad", status: "idle",
            inks: { cyan: some(2.4), magenta: some(3.0), yellow: some(1.9), black: some(5.5) },
            shifts: { day: some(6.0), night: none }, notes: "", plan: some(variant("closed", null)) }],
        ["P-07", { name: "Press 7", hall: "Hall 3", lead: "G. Lindqvist", status: "running",
            inks: { cyan: some(15.2), magenta: some(14.8), yellow: some(16.6), black: some(24.9) },
            shifts: { day: some(8.0), night: some(4.0) }, notes: "", plan: some(variant("planned", null)) }],
        ["P-08", { name: "Press 8", hall: "Hall 3", lead: "H. Tanaka", status: "held",
            inks: { cyan: some(9.0), magenta: some(9.0), yellow: none, black: some(12.0) },
            shifts: { day: none, night: some(8.0) }, notes: "Waiting on an ink delivery", plan: some(variant("planned", null)) }],
    ]),
    mutations: (mutation) => ({
        // The presses' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const recordHold = example({
    keywords: ["Record", "hold", "held columns", "hold columns", "freeze columns", "frozen columns", "pin columns", "sticky columns", "scroll sideways",
        "wide table", "hold.start", "hold.end", "title", "action", "Record.column.action", "column groups", "columnGroups", "Columns pane", "#1915"],
    description: "Columns held as a Record scrolls sideways: a Record wider than its frame holds its title at the left beside the select column, and `hold` names the others — `start` those held at the left with the title, `end` those held at the right. Held columns keep the grid's order and stand together at their end, the rest scrolling between them under a rule drawn at each side's inner edge while a column is under it, and a held column takes its group's label with it. A print works' press plan: where each press stands, its crew's lead and its status under one group, the process inks loaded and each shift's hours, a column a field under a group each, a note, and the day's plan, an action. The page holds Status at the left beside the press's name, and Day plan at the right, so a planner filling in the night shift's hours reads which press a row is and closes its day where they are. A viewer holds any column at either end, or lets one go, from its row in the Columns pane, kept in their browser with what they hide. Where the frame is too narrow to leave the scrolling columns 240px, holds wait — the right side's first, the title last — and the pane says which; a Record that fits its frame holds nothing, and a phone's frame pins its title alone",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const presses = $.let(Record.bind(recordHoldPresses));
            const StatusType = StructType({ key: StringType, label: StringType, tone: StatusValueType });
            const statuses = $.let([
                { key: "running", label: "Running", tone: variant("success", null) },
                { key: "setup",   label: "Setup",   tone: variant("info", null) },
                { key: "held",    label: "On hold", tone: variant("warning", null) },
                { key: "idle",    label: "Idle",    tone: variant("neutral", null) },
            ], ArrayType(StatusType));
            return (
                <Box height="440px">
                    <Record
                        record={presses}
                        title="Press plan"
                        noun={{ singular: "press", plural: "presses" }}
                        // The presses come from the works' register: this page plans them, and adds none.
                        edits={{ insertRows: false }}
                        registers={{
                            statuses: Record.register.members(statuses, { kind: "status", key: s => s.key, label: s => s.label, tone: s => some(s.tone) }),
                        }}
                        columns={{
                            name:   Record.column.title(PlannedPress, { header: "Press", width: "168px" }),
                            hall:   Record.column.text(PlannedPress, { header: "Hall", width: "112px" }),
                            lead:   Record.column.text(PlannedPress, { header: "Crew lead", width: "144px" }),
                            status: Record.column.enum(PlannedPress, "statuses", { header: "Status", width: "132px" }),
                            // A column an ink, and a column a shift: each a field of a struct.
                            inks:   Record.column.quantity(PlannedPress, { each: { cyan: "Cyan", magenta: "Magenta", yellow: "Yellow", black: "Black" }, width: "104px" }),
                            shifts: Record.column.quantity(PlannedPress, { each: { day: "Day", night: "Night" }, width: "96px" }),
                            notes:  Record.column.text(PlannedPress, { header: "Notes", width: "240px" }),
                            plan:   Record.column.action(PlannedPress, DayPlan, {
                                header: "Day plan", width: "296px",
                                // How its strip and Menu name the press.
                                name: (press) => press.name,
                                start: ["planned"],
                                cases: {
                                    planned: { label: "Plan", state: "Planned", tone: "info", icon: "calendar-check", next: ["closed"] },
                                    closed: { label: "Close day", state: "Closed", tone: "success", icon: "lock", next: ["planned"] },
                                },
                            }),
                        }}
                        columnGroups={[
                            { label: "Setup", columnKeys: ["hall", "lead", "status"] },
                            { label: "Process inks · kg", columnKeys: ["inks"] },
                            { label: "Shifts · h", columnKeys: ["shifts"] },
                        ]}
                        // The title is held at the left as it is on every Record; Status is held there with it, and the day's plan at the right.
                        hold={{ start: ["status"], end: ["plan"] }}
                        name="recordHold"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
