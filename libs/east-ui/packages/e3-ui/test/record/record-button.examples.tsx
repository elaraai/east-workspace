/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * A button cell (east-workspace#1915): a Record column of its own, beside the
 * action column, that draws one control in each row — its label, its icon or
 * both — and calls the app with the row's key when it is pressed. It edits
 * nothing. A print works' press plan, the presses of `recordHold`: each
 * press's page opens from a Page column held at the right after its day's
 * plan, an idle press has none, and a press with nothing planned yet has its
 * control off, saying why; a second button, Reorder, scrolls among the
 * columns. The app keeps which press was pressed in the page's state, which a
 * line over the Record reads: over it, never beside it, where the Record's
 * width would follow the line's words.
 */

import { ArrayType, East, NullType, OptionType, StringType, StructType, example, none, some, variant } from "@elaraai/east";
import { Box, Reactive, State, StatusValueType, Text, UIComponentType, VStack } from "@elaraai/east-ui";
import { Record } from "@elaraai/e3-ui";
import { DayPlan, PlannedPress, recordHoldPresses } from "./record-hold.examples.js";

// ============================================================================
// Example 1 — a Page button held at the right, and a Reorder button that scrolls
// ============================================================================

export const recordButton = example({
    keywords: ["Record", "Record.column.button", "button", "button cell", "button column", "onPress", "press", "open page", "link", "navigate",
        "label", "icon", "shows", "tip", "when", "disabled", "key", "State", "State.bind", "hold", "hold.end", "action", "Record.column.action", "#1915"],
    description: "A button column: one control in each row — its `label`, its `icon` or both (`shows`, both where an icon is given) — whose press calls `onPress` with the row's key, at the record's key type, and edits nothing: no draft, no step of the history. `tip` says what it does for a row, `when` leaves a row without one and `disabled` turns a row's control off, saying why, each over the row. A print works' press plan: Page opens a press's page, held at the right after the day's plan, an action column, so one Record shows an action column and two button columns; an idle press has no page, and one with nothing planned has its control off. Reorder, a label alone, scrolls among the columns. Each press writes which press it was into the page's state, which a line over the Record reads",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const presses = $.let(Record.bind(recordHoldPresses));
            const pressed = $.let(State.bind([OptionType(StringType)], "record_button_pressed", none));
            const said = $.let(pressed.read());
            const StatusType = StructType({ key: StringType, label: StringType, tone: StatusValueType });
            const statuses = $.let([
                { key: "running", label: "Running", tone: variant("success", null) },
                { key: "setup",   label: "Setup",   tone: variant("info", null) },
                { key: "held",    label: "On hold", tone: variant("warning", null) },
                { key: "idle",    label: "Idle",    tone: variant("neutral", null) },
            ], ArrayType(StatusType));
            // The press opened, by its key as the record holds it.
            const open = $.const(East.function([StringType], NullType, ($2, key) => {
                $2(pressed.write(some(East.str`Opened the page of ${key}`)));
            }));
            // The press whose inks are reordered, by its key.
            const reorder = $.const(East.function([StringType], NullType, ($2, key) => {
                $2(pressed.write(some(East.str`Reordered the inks of ${key}`)));
            }));
            return (
                <VStack gap="3" align="stretch">
                    <Text>{said.match({ some: (_$2, words) => words, none: (_$2) => "Press Open or Reorder on a press" })}</Text>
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
                                name:    Record.column.title(PlannedPress, { header: "Press", width: "168px" }),
                                hall:    Record.column.text(PlannedPress, { header: "Hall", width: "112px" }),
                                status:  Record.column.enum(PlannedPress, "statuses", { header: "Status", width: "132px" }),
                                // A label alone, among the columns that scroll.
                                reorder: Record.column.button(PlannedPress, {
                                    header: "Inks", width: "112px",
                                    label: "Reorder",
                                    tip: (press) => East.str`Reorders the inks of ${press.name}`,
                                    onPress: reorder,
                                }),
                                inks:    Record.column.quantity(PlannedPress, { each: { cyan: "Cyan", magenta: "Magenta", yellow: "Yellow", black: "Black" }, width: "104px" }),
                                notes:   Record.column.text(PlannedPress, { header: "Notes", width: "240px" }),
                                plan:    Record.column.action(PlannedPress, DayPlan, {
                                    header: "Day plan", width: "296px",
                                    name: (press) => press.name,
                                    start: ["planned"],
                                    cases: {
                                        planned: { label: "Plan", state: "Planned", tone: "info", icon: "calendar-check", next: ["closed"] },
                                        closed: { label: "Close day", state: "Closed", tone: "success", icon: "lock", next: ["planned"] },
                                    },
                                }),
                                // The icon, then the label: an idle press has no page, and one with nothing planned has none yet.
                                page:    Record.column.button(PlannedPress, {
                                    header: "Page", width: "112px",
                                    label: "Open", icon: "arrow-up-right-from-square", shows: "both",
                                    tip: (press) => East.str`Opens ${press.name}'s page`,
                                    when: (press) => East.notEqual(press.status, "idle"),
                                    disabled: (press) => press.plan.hasTag("none").ifElse(
                                        () => East.value(some(East.str`${press.name} has no page yet`), OptionType(StringType)),
                                        () => East.value(none, OptionType(StringType)),
                                    ),
                                    onPress: open,
                                }),
                            }}
                            columnGroups={[
                                { label: "Setup", columnKeys: ["hall", "status"] },
                                { label: "Process inks · kg", columnKeys: ["inks"] },
                            ]}
                            // The day's plan and the press's page are held at the right, Page at the frame's end.
                            hold={{ end: ["plan", "page"] }}
                            name="recordButton"
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// Example 2 — read only, the Page button an icon alone
// ============================================================================

export const recordButtonIcon = example({
    keywords: ["Record", "Record.column.button", "button", "icon button", "icon", "shows", "icon alone", "readOnly", "read only", "onPress", "tip", "State", "#1915"],
    description: "recordButton's presses read only — no Add, no Delete, no edit — and its Page column an icon alone (`shows: \"icon\"`): the column is 44px wide, its header draws no words, and the label names the control and is its tooltip. A button edits nothing, so a read-only Record's still presses, writing which press was opened into the page's state",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const presses = $.let(Record.bind(recordHoldPresses));
            const pressed = $.let(State.bind([OptionType(StringType)], "record_button_icon_pressed", none));
            const said = $.let(pressed.read());
            // The press opened, by its key as the record holds it.
            const open = $.const(East.function([StringType], NullType, ($2, key) => {
                $2(pressed.write(some(East.str`Opened the page of ${key}`)));
            }));
            return (
                <VStack gap="3" align="stretch">
                    <Text>{said.match({ some: (_$2, words) => words, none: (_$2) => "Press a press's page icon" })}</Text>
                    <Box height="420px">
                        <Record
                            record={presses}
                            title="Presses"
                            noun={{ singular: "press", plural: "presses" }}
                            readOnly
                            columns={{
                                name:  Record.column.title(PlannedPress, { header: "Press", width: "168px" }),
                                hall:  Record.column.text(PlannedPress, { header: "Hall", width: "112px" }),
                                lead:  Record.column.text(PlannedPress, { header: "Crew lead", width: "144px" }),
                                notes: Record.column.text(PlannedPress, { header: "Notes", width: "240px" }),
                                // An icon alone: the column is 44px wide, and "Open" names the control.
                                page:  Record.column.button(PlannedPress, {
                                    header: "Page",
                                    label: "Open", icon: "arrow-up-right-from-square", shows: "icon",
                                    tip: (press) => East.str`Opens ${press.name}'s page`,
                                    onPress: open,
                                }),
                            }}
                            name="recordButtonIcon"
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});
