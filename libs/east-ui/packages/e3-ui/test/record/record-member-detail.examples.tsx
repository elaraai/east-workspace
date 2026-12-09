/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * A column from data's `detail` handed its member (east-workspace#1915): a
 * print works' presses, each with the density read off each of its four inks,
 * every reading taken on a day of its own. The column's `detail` is an East
 * function over the readings, the ink and the Record's day — and the press,
 * after the day — so each cell says on hover, and in the strip, when its own
 * reading was taken, and whether that was before the press was last serviced.
 */

import { DateTimeType, DictType, East, FloatType, NullType, OptionType, StringType, StructType, example, none, some } from "@elaraai/east";
import { Box, Field, Reactive, State, UIComponentType, VStack } from "@elaraai/east-ui";
import { Data, Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** An ink a press runs. */
export const Ink = StructType({ name: StringType });

/** One reading: the density read, and the day it was taken. */
export const Reading = StructType({ value: FloatType, taken: DateTimeType });

/** A press's readings, by the ink's code. */
export const Readings = DictType(StringType, Reading);

/** A press: its name, the day it was last serviced, and the density last read off each ink. */
export const Press = StructType({ name: StringType, serviced: DateTimeType, densities: Readings });

/** The inks, by code. */
export const recordMemberDetailInks = e3.record("record_member_detail_inks", DictType(StringType, Ink), {
    initial: new Map([["c", { name: "Cyan" }], ["m", { name: "Magenta" }], ["y", { name: "Yellow" }], ["k", { name: "Black" }]]),
});

/**
 * The presses. Press 1's yellow was read before its last service, and Press 2's black before its own; Press 3 has
 * been serviced since anything was read off it.
 */
export const recordMemberDetailPresses = e3.record("record_member_detail_presses", DictType(StringType, Press), {
    initial: new Map([
        ["P-01", {
            name: "Press 1", serviced: new Date("2026-12-03T00:00:00Z"),
            densities: new Map([
                ["c", { value: 1.35, taken: new Date("2026-12-04T00:00:00Z") }],
                ["m", { value: 1.4, taken: new Date("2026-12-04T00:00:00Z") }],
                ["y", { value: 1.02, taken: new Date("2026-12-02T00:00:00Z") }],
                ["k", { value: 1.7, taken: new Date("2026-12-05T00:00:00Z") }],
            ]),
        }],
        ["P-02", {
            name: "Press 2", serviced: new Date("2026-11-30T00:00:00Z"),
            densities: new Map([
                ["c", { value: 1.3, taken: new Date("2026-12-01T00:00:00Z") }],
                ["k", { value: 1.65, taken: new Date("2026-11-28T00:00:00Z") }],
            ]),
        }],
        ["P-03", { name: "Press 3", serviced: new Date("2026-12-06T00:00:00Z"), densities: new Map() }],
    ]),
    mutations: (mutation) => ({
        // The presses' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

/** An ink's cell: the density last read off it, where one was. */
export const densityOf = East.function([Readings, StringType, DateTimeType], OptionType(FloatType), ($, readings, ink, _day) => {
    $.match(readings.tryGet(ink), { some: ($2, reading) => { $2.return(some(reading.value)); } });
    return none;
});

/** A density typed in is a reading taken on the Record's day; cleared, the ink has none. */
export const withDensity = East.function([Readings, StringType, OptionType(FloatType), DateTimeType], Readings, ($, readings, ink, value, day) => {
    const next = $.let(readings.copy());
    $.match(value, {
        some: ($2, density) => { $2(next.insertOrUpdate(ink, { value: density, taken: day })); },
        none: ($2) => { $2(next.tryDelete(ink)); },
    });
    return next;
});

/**
 * An ink's detail, handed the ink and — after the day — the press: the day its own reading was taken, and whether
 * that was before the press was last serviced. An ink with no reading says nothing.
 */
export const takenOn = East.function([Readings, StringType, DateTimeType, Press], OptionType(StringType), ($, readings, ink, _day, press) => {
    $.match(readings.tryGet(ink), {
        some: ($2, reading) => {
            const taken = $2.const(East.str`Taken ${reading.taken.printFormatted("ddd D MMM")}`);
            $2.if(East.less(reading.taken, press.serviced), ($3) => { $3.return(some(East.str`${taken} · before its last service`)); });
            $2.return(some(taken));
        },
    });
    return none;
});

export const recordMemberDetail = example({
    keywords: ["Record", "columns from data", "each", "detail", "member", "per member", "hover", "strip", "handed its member", "handed the row",
        "when it was taken", "read", "write", "day", "the Record's day", "Record.column.quantity", "#1915"],
    description: "A column from data's `detail` handed its member: an East function over the field, the member's key and the Record's day — `(field, member, day)`, as the column's `read` is handed them — to the words that member's cell says beyond its value, a String or an Option of one; with one more input after the day, of the row's type, it is handed the row too. A print works' presses, each with the density read off each of its four inks (a Dict keyed by the ink's code, a column an ink), every reading taken on a day of its own. Each cell says on hover, and in the strip while the ring rests on it, when its own reading was taken, and — reading the press's serviced date off the row — whether that was before its last service. The words follow the row as drafted: a density typed in is a reading taken on the Record's day, and a new serviced date re-words every reading of the press at once. Over a struct's fields the second input is the struct field's name; a `detail` of the row alone, `(row) => words`, is one detail for every column of the family",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const presses = $.let(Record.bind(recordMemberDetailPresses));
            const inkRows = $.let(Data.bind(recordMemberDetailInks));
            // The day the readings are entered for: the page's own, shown in a field over the Record.
            const dayBind = $.let(State.bind([DateTimeType], "record_member_detail_day", new Date("2026-12-07T00:00:00Z")));
            const day = $.let(dayBind.read());
            const onDay = $.const(East.function([DateTimeType], NullType, ($, next) => { $(dayBind.write(next)); }));
            return (
                <VStack gap="3" align="stretch">
                    <Box width="200px">
                        <Field.DateTimeInput label="Readings for" value={day} precision="date" onChange={onDay} />
                    </Box>
                    <Box height="320px">
                        <Record
                            record={presses}
                            title="Presses"
                            noun={{ singular: "press", plural: "presses" }}
                            day={day}
                            // The presses come from the works' register: this page reads their inks, and adds none.
                            edits={{ insertRows: false }}
                            registers={{
                                inks: Record.register.members(inkRows.read(), { kind: "ink", key: (_ink, code) => code, label: (ink) => ink.name }),
                            }}
                            columns={{
                                name:      Record.column.title(Press, { header: "Press", width: "144px" }),
                                serviced:  Record.column.date(Press, { header: "Serviced", width: "128px" }),
                                // A column an ink. Its detail takes the ink, second, and the press, fourth: each cell's own words.
                                densities: Record.column.quantity(Press, { each: "inks", width: "104px", read: densityOf, write: withDensity, detail: takenOn }),
                            }}
                            name="recordMemberDetail"
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});
