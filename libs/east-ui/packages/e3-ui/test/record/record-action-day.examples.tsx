/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * An action's functions handed the Record's day (east-workspace#1915): a
 * print works' presses, each with the good sheets and the waste counted on
 * each day, and the last day its counts were closed. The page sets the day,
 * and an action cell closes it: Close writes the day as the press's closed
 * date, Close through… opens its form at the day, and the action is off,
 * saying why, on a day the press has closed. One function, given to both
 * counts' `mark`, reads the date the action wrote and locks the press's
 * counts on every day up to it — nothing new for locking.
 */

import { ArrayType, BooleanType, DateTimeType, DictType, East, IntegerType, NullType, OptionType, StringType, StructType, VariantType, example, none, some, variant } from "@elaraai/east";
import { Box, Field, Reactive, State, UIComponentType, VStack } from "@elaraai/east-ui";
import { Record, Sheet } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** The sheets a press ran on one day. */
export const Count = StructType({ day: DateTimeType, sheets: IntegerType });

/** What a count's column reads for one day: the sheets that day, where any were counted. */
export const Counted = StructType({ sheets: OptionType(IntegerType) });

/** How a press's counts were last closed: a day at a time, or through a date entered. */
export const Closing = VariantType({ day: NullType, through: DateTimeType });

/** A press: the good sheets and the waste counted on each day it ran, the last day its counts were closed, and how. */
export const Press = StructType({ name: StringType, good: ArrayType(Count), waste: ArrayType(Count), closed: OptionType(DateTimeType), closing: OptionType(Closing) });

/** The presses. Press 1 is closed through the Friday before the Monday the page opens at, Press 2 never, and Press 3 through the Monday itself. */
export const recordActionDayPresses = e3.record("record_action_day_presses", DictType(StringType, Press), {
    initial: new Map([
        ["P-01", {
            name: "Press 1",
            good: [{ day: new Date("2026-11-13T00:00:00Z"), sheets: 4200n }, { day: new Date("2026-11-16T00:00:00Z"), sheets: 3900n }],
            waste: [{ day: new Date("2026-11-13T00:00:00Z"), sheets: 180n }, { day: new Date("2026-11-16T00:00:00Z"), sheets: 150n }],
            closed: some(new Date("2026-11-13T00:00:00Z")), closing: some(variant("day", null)),
        }],
        ["P-02", {
            name: "Press 2",
            good: [{ day: new Date("2026-11-16T00:00:00Z"), sheets: 2600n }],
            waste: [{ day: new Date("2026-11-16T00:00:00Z"), sheets: 240n }],
            closed: none, closing: none,
        }],
        ["P-03", {
            name: "Press 3",
            good: [{ day: new Date("2026-11-13T00:00:00Z"), sheets: 5000n }, { day: new Date("2026-11-16T00:00:00Z"), sheets: 5100n }],
            waste: [{ day: new Date("2026-11-13T00:00:00Z"), sheets: 60n }, { day: new Date("2026-11-16T00:00:00Z"), sheets: 90n }],
            closed: some(new Date("2026-11-16T00:00:00Z")), closing: some(variant("through", new Date("2026-11-16T00:00:00Z"))),
        }],
    ]),
    mutations: (mutation) => ({
        // The presses' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

/** A press's count on a day: the entry on that date, whatever time of day the day holds. */
export const sheetsOn = East.function([ArrayType(Count), DateTimeType], Counted, ($, counts, day) => {
    const date = $.const(East.DateTime.roundDownDay(day, 1n));
    const found = $.let(none, OptionType(IntegerType));
    $.for(counts, ($2, count) => {
        $2.if(East.equal(East.DateTime.roundDownDay(count.day, 1n), date), ($3) => {
            $3.assign(found, some(count.sheets));
        });
    });
    return { sheets: found };
});

/**
 * A press's counts with a day's set: the entry on that date given the sheets in its place, or one added after the rest
 * — or, cleared, that entry taken out. No other day's entry changes.
 */
export const withSheets = East.function([ArrayType(Count), Counted, DateTimeType], ArrayType(Count), ($, counts, counted, day) => {
    const date = $.const(East.DateTime.roundDownDay(day, 1n));
    // Where the counts hold the entry on that date, where they hold one.
    const at = $.let(none, OptionType(IntegerType));
    $.for(counts, ($2, count, index) => {
        $2.if(East.equal(East.DateTime.roundDownDay(count.day, 1n), date), ($3) => {
            $3.assign(at, some(index));
        });
    });
    return at.match({
        none: () => counted.sheets.match({
            none: () => counts,
            some: ($2, sheets) => {
                const added = $2.const({ day: date, sheets }, Count);
                return counts.concat([added]);
            },
        }),
        some: (_$2, index) => counted.sheets.match({
            none: () => counts.slice(0n, index).concat(counts.slice(index.add(1n), counts.size())),
            some: (_$3, sheets) => counts.map(($4, count, i) => {
                const set = $4.const({ day: count.day, sheets }, Count);
                return i.equal(index).ifElse(() => set, () => count);
            }),
        }),
    });
});

/** Whether a press has closed a day: the day's date is on or before the last day its counts were closed. */
export const closedOn = East.function([Press, DateTimeType], BooleanType, (_$, press, day) =>
    press.closed.match({ some: (_$2, through) => East.lessEqual(East.DateTime.roundDownDay(day, 1n), through) }, () => false));

/** A count's cell, handed the press: locked on a day the press has closed. One function, given to both counts' `mark`. */
export const closedMark = East.function([ArrayType(Count), DateTimeType, Press], OptionType(Record.Types.Mark), ($, _counts, day, press) => {
    $.if(closedOn(press, day), ($2) => { $2.return(some(variant("lock", "Day closed"))); });
    return none;
});

export const recordActionDay = example({
    keywords: ["Record", "action", "day", "the Record's day", "Record.column.action", "blocked", "updates", "initial", "ctx.day", "close the day",
        "mark", "lock", "Record.Types.Mark", "columns from data", "handed the row", "State", "Field.DateTimeInput", "#1915"],
    description: "An action's functions handed the Record's day: its `blocked`, each case's `updates` and a form's `initial` read `ctx.day`, the day the page sets — not today. A print works' presses, each with the good sheets and the waste counted on each day (a column each, read and written at the Record's day) and the last day its counts were closed. Close writes the day as the press's closed date; Close through… opens its form at the day and writes the date entered; and the action is off, saying why, on a day the press has closed. One function, given to both counts' `mark` and handed the press, reads the date the action wrote and locks the press's counts on every day up to it, so stepping the page's day past it opens them again — nothing new for locking",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const presses = $.let(Record.bind(recordActionDayPresses));
            // The day the counts are for: the page's own, shown in a field over the Record.
            const dayBind = $.let(State.bind([DateTimeType], "record_action_day", new Date("2026-11-16T00:00:00Z")));
            const day = $.let(dayBind.read());
            const onDay = $.const(East.function([DateTimeType], NullType, ($, next) => { $(dayBind.write(next)); }));
            return (
                <VStack gap="3" align="stretch">
                    <Box width="200px">
                        <Field.DateTimeInput label="Counts for" value={day} precision="date" onChange={onDay} />
                    </Box>
                    <Box height="400px">
                        <Record
                            record={presses}
                            title="Press counts"
                            noun={{ singular: "press", plural: "presses" }}
                            day={day}
                            // The presses come from the works' register: this page counts their sheets, and adds or removes none.
                            edits={{ insertRows: false, removeRows: false }}
                            columns={{
                                name:    Record.column.title(Press, { header: "Press", width: "120px" }),
                                // The day's counts, read and written at the Record's day; one mark, handed the press, locks both on a day it has closed.
                                good:    Record.column.integer(Press, { each: { sheets: "Good sheets" }, width: "176px", read: sheetsOn, write: withSheets, mark: closedMark }),
                                waste:   Record.column.integer(Press, { each: { sheets: "Waste" }, width: "152px", read: sheetsOn, write: withSheets, mark: closedMark }),
                                closed:  Record.column.date(Press, { header: "Closed through", width: "136px" }),
                                // Each function of the action is handed the Record's day as `ctx.day`.
                                closing: Record.column.action(Press, Closing, {
                                    header: "Day", width: "240px",
                                    // How its strip, Menu and form name the press.
                                    name: (press) => press.name,
                                    start: ["day", "through"],
                                    // Off on a day the press has closed.
                                    blocked: (ctx) => closedOn(ctx.row, ctx.day).ifElse(
                                        () => East.value(some("the day is closed"), OptionType(StringType)),
                                        () => East.value(none, OptionType(StringType))),
                                    cases: {
                                        day: {
                                            label: "Close", state: "Closed", tone: "success", icon: "lock", next: ["day", "through"],
                                            // The Record's day, written as the press's closed date.
                                            updates: (_closed, ctx) => ({ row: Record.patch(Press, { closed: some(East.DateTime.roundDownDay(ctx.day, 1n)) }) }),
                                        },
                                        through: {
                                            label: "Close through", state: "Closed", tone: "success", icon: "calendar-check", next: ["day", "through"],
                                            // Its form opens at the Record's day; the date entered is written.
                                            take: Sheet.action.form({ fields: Sheet.field.date({ label: "Through", precision: "date" }), initial: (ctx) => ctx.day }),
                                            updates: (through) => ({ row: Record.patch(Press, { closed: some(East.DateTime.roundDownDay(through, 1n)) }) }),
                                        },
                                    },
                                }),
                            }}
                            name="recordActionDay"
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});
