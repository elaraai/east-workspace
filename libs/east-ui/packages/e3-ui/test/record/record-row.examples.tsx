/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * A column from data's functions handed the row (east-workspace#1844): a
 * print works' presses, each with its kind, the day it was commissioned, the
 * hours planned on each finish and its test sheets. A function that declares
 * one more input after the day, of the row's type, is handed the row as
 * drafted. So a cell follows another field of its row: the foil cell of a
 * press's finishing is locked where the press's kind has no foil unit, and a
 * press's test sheets, kept by the days since it was commissioned, are read
 * and written for the Record's day.
 */

import { ArrayType, DateTimeType, DictType, East, FloatType, IntegerType, NullType, OptionType, StringType, StructType, example, none, some, variant } from "@elaraai/east";
import { Box, Field, Reactive, State, UIComponentType, VStack } from "@elaraai/east-ui";
import { Data, Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A finish a press may run. */
export const Finish = StructType({ name: StringType });

/** The hours planned on each finish, by the finish's code. */
export const Finishing = DictType(StringType, FloatType);

/** A press's test sheets, by the days since it was commissioned: 0 on the day itself. */
export const Tests = DictType(IntegerType, IntegerType);

/**
 * A press: its kind, which says whether it has a foil unit; the day it was commissioned; the hours planned on each
 * finish; and its test sheets, by the days since it was commissioned.
 */
export const Press = StructType({ name: StringType, kind: StringType, commissioned: DateTimeType, finishing: Finishing, tests: Tests });

/** What the test sheets' column reads for one day: the sheets run that day, where any were. */
export const Tested = StructType({ sheets: OptionType(IntegerType) });

/** The finishes, by code. */
export const recordRowFinishes = e3.record("record_row_finishes", DictType(StringType, Finish), {
    initial: new Map([["foil", { name: "Foil" }], ["laminate", { name: "Laminate" }], ["varnish", { name: "Varnish" }]]),
});

/** The presses. Press 2 alone has a foil unit, and Press 3 is commissioned on the day the page opens at. */
export const recordRowPresses = e3.record("record_row_presses", DictType(StringType, Press), {
    initial: new Map([
        ["P-01", {
            name: "Press 1", kind: "litho", commissioned: new Date("2026-11-23T00:00:00Z"),
            finishing: new Map([["varnish", 6.0]]), tests: new Map([[14n, 120n]]),
        }],
        ["P-02", {
            name: "Press 2", kind: "litho-foil", commissioned: new Date("2026-12-01T00:00:00Z"),
            finishing: new Map([["foil", 4.5], ["varnish", 2.0]]), tests: new Map([[6n, 40n], [7n, 25n]]),
        }],
        ["P-03", {
            name: "Press 3", kind: "litho", commissioned: new Date("2026-12-07T00:00:00Z"),
            finishing: new Map(), tests: new Map([[0n, 300n]]),
        }],
    ]),
    mutations: (mutation) => ({
        // The presses' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

/** The days from a press's commissioning to a day, by their dates: 0 on the day itself, and less before it. */
export const daysIn = East.function([DateTimeType, DateTimeType], IntegerType, (_$, commissioned, day) =>
    East.Float.roundFloor(East.DateTime.roundDownDay(commissioned, 1n).durationDays(East.DateTime.roundDownDay(day, 1n))));

/** A finish's cell, handed its press: the foil cell is locked on a press whose kind has no foil unit. */
export const finishMark = East.function([Finishing, StringType, DateTimeType, Press], OptionType(Record.Types.Mark), ($, _hours, finish, _day, press) => {
    $.if(finish.equal("foil").and(() => press.kind.notEqual("litho-foil")), ($2) => { $2.return(some(variant("lock", "No foil unit"))); });
    return none;
});

/** A press's test sheets on a day, handed the press: the entry for the days since it was commissioned. */
export const testsOn = East.function([Tests, DateTimeType, Press], Tested, ($, tests, day, press) => {
    const at = $.const(daysIn(press.commissioned, day));
    return { sheets: tests.tryGet(at) };
});

/** A press's test sheets with a day's set, handed the press: the entry for the days since it was commissioned set, or — cleared — taken out. */
export const withTests = East.function([Tests, Tested, DateTimeType, Press], Tests, ($, tests, tested, day, press) => {
    const at = $.const(daysIn(press.commissioned, day));
    const next = $.let(tests.copy());
    $.match(tested.sheets, {
        some: ($2, sheets) => { $2(next.insertOrUpdate(at, sheets)); },
        none: ($2) => { $2(next.tryDelete(at)); },
    });
    return next;
});

/** The test sheets' cell, handed the press: locked on a day before the press was commissioned. */
export const testsMark = East.function([Tests, DateTimeType, Press], OptionType(Record.Types.Mark), ($, _tests, day, press) => {
    $.if(daysIn(press.commissioned, day).less(0n), ($2) => { $2.return(some(variant("lock", "Not commissioned yet"))); });
    return none;
});

export const recordRowHanded = example({
    keywords: ["Record", "columns from data", "each", "read", "write", "mark", "row", "handed the row", "another field", "lock", "Record.Types.Mark",
        "day", "the Record's day", "Record.column.quantity", "Record.column.integer", "Record.column.cycle", "Record.column.date", "#1844"],
    description: "A column from data's `read`, `write` and `mark` handed the row: each declares one more input after the day, of the row's type, and is handed the row as drafted. A print works' presses, each with its kind, the day it was commissioned, the hours planned on each finish (a Dict keyed by the finish's code, a column a finish) and its test sheets (a Dict keyed by the days since it was commissioned, one column read at the Record's day). The finishes' `mark` reads the press's kind and locks the foil cell on a press with no foil unit, so stepping a press's kind to Litho + foil unlocks it at once. The test sheets' `read` and `write` count the days from the press's commissioned date to the Record's day, and their `mark` locks the cell on a day before it. A function that declares no such input is called as it always was: the finishes read and write their Dict by the defaults",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const presses = $.let(Record.bind(recordRowPresses));
            const finishRows = $.let(Data.bind(recordRowFinishes));
            const KindType = StructType({ key: StringType, name: StringType });
            const kinds = $.let([
                { key: "litho", name: "Litho" },
                { key: "litho-foil", name: "Litho + foil" },
            ], ArrayType(KindType));
            // The day the plan is made for: the page's own, shown in a field over the Record.
            const dayBind = $.let(State.bind([DateTimeType], "record_row_day", new Date("2026-12-07T00:00:00Z")));
            const day = $.let(dayBind.read());
            const onDay = $.const(East.function([DateTimeType], NullType, ($, next) => { $(dayBind.write(next)); }));
            return (
                <VStack gap="3" align="stretch">
                    <Box width="200px">
                        <Field.DateTimeInput label="Planning for" value={day} precision="date" onChange={onDay} />
                    </Box>
                    <Box height="320px">
                        <Record
                            record={presses}
                            title="Presses"
                            noun={{ singular: "press", plural: "presses" }}
                            day={day}
                            // The presses come from the works' register: this page plans them, and adds none.
                            edits={{ insertRows: false }}
                            registers={{
                                kinds: Record.register.members(kinds, { kind: "kind", key: k => k.key, label: k => k.name }),
                                finishes: Record.register.members(finishRows.read(), { kind: "finish", key: (_finish, code) => code, label: (finish) => finish.name }),
                            }}
                            columns={{
                                name:         Record.column.title(Press, { header: "Press", width: "144px" }),
                                kind:         Record.column.cycle(Press, "kinds", { header: "Kind", width: "128px" }),
                                commissioned: Record.column.date(Press, { header: "Commissioned", width: "128px" }),
                                // A column a finish, read and written by the defaults; its mark takes the press, fourth, and reads its kind.
                                finishing:    Record.column.quantity(Press, { each: "finishes", unit: "hrs", width: "136px", mark: finishMark }),
                                // One column at the Record's day; each function takes the press after the day, and counts from its commissioning.
                                tests:        Record.column.integer(Press, { each: { sheets: "Test sheets" }, width: "184px", read: testsOn, write: withTests, mark: testsMark }),
                            }}
                            name="recordRowHanded"
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});
