/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * The Record's day (`<Record day>`, east-workspace#1746): the page sets the
 * day the Record's columns from data read and write their cells at, and its
 * ages in days count to — a plan made as at a day that is not the viewer's
 * today. Here a crew's planned hours, a column for each machine under its
 * line, at a day the page keeps in its own state and shows in a field over
 * the Record; and the same plan with the day picked in the Record's own
 * toolbar (`onDayChange`, east-workspace#1844), on a desktop and in a phone's
 * frame beside the rail and Add; and that plan beside a button that saves
 * another person's change to it, where an edit of yours at a day meets theirs
 * (east-workspace#1915).
 */

import { ArrayType, DateTimeType, DictType, East, FloatType, IntegerType, NullType, OptionType, StringType, StructType, example, none, some } from "@elaraai/east";
import { Box, Button, Field, HStack, Reactive, Slice, State, Text, UIComponentType, VStack } from "@elaraai/east-ui";
import { Data, Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A line of the works. */
export const Line = StructType({ name: StringType });
/** A machine, on a line by the line's code. */
export const Machine = StructType({ name: StringType, line: StringType });
/** A crew member's hours on one machine on one day. */
export const Planned = StructType({ day: DateTimeType, machine: StringType, hours: FloatType });
/** A crew member: their name, their planned hours, and when they were last briefed on safety. */
export const Crew = StructType({ name: StringType, planned: ArrayType(Planned), briefed: DateTimeType });

export const recordDayLines = e3.record("record_day_lines", DictType(StringType, Line), {
    initial: new Map([
        ["L-1", { name: "Assembly" }],
        ["L-2", { name: "Packing" }],
    ]),
});
export const recordDayMachines = e3.record("record_day_machines", DictType(StringType, Machine), {
    initial: new Map([
        ["M-10", { name: "Press A", line: "L-1" }],
        ["M-11", { name: "Press B", line: "L-1" }],
        ["M-20", { name: "Wrapper", line: "L-2" }],
        ["M-21", { name: "Labeller", line: "L-2" }],
    ]),
});
export const recordDayCrew = e3.record("record_day_crew", DictType(StringType, Crew), {
    initial: new Map([
        ["C-001", { name: "A. Morgan", briefed: new Date("2026-11-02T00:00:00Z"), planned: [
            { day: new Date("2026-11-30T00:00:00Z"), machine: "M-10", hours: 6.0 },
            { day: new Date("2026-11-30T00:00:00Z"), machine: "M-11", hours: 2.0 },
            { day: new Date("2026-12-01T00:00:00Z"), machine: "M-10", hours: 8.0 },
        ] }],
        ["C-002", { name: "B. Ellis", briefed: new Date("2026-11-20T00:00:00Z"), planned: [
            { day: new Date("2026-11-30T00:00:00Z"), machine: "M-20", hours: 7.5 },
        ] }],
        ["C-003", { name: "C. Patel", briefed: new Date("2026-10-01T00:00:00Z"), planned: [
            { day: new Date("2026-12-01T00:00:00Z"), machine: "M-21", hours: 4.0 },
        ] }],
    ]),
    indexes: (index) => ({
        // What the phone's rail searches the crew by.
        record_day_crew_by_name: index.on(["name"]),
    }),
    mutations: (mutation) => ({
        // Every Save commits through it.
        patch: mutation.patch(),
    }),
});

/** A crew member's hours on a machine on a day: the entry for the machine on that date, where their plan holds one. */
export const hoursOn = East.function([ArrayType(Planned), StringType, DateTimeType], OptionType(FloatType), ($, planned, machine, day) => {
    const date = $.const(East.DateTime.roundDownDay(day, 1n));
    const found = $.let(none, OptionType(FloatType));
    $.for(planned, ($2, entry) => {
        $2.if(entry.machine.equal(machine).and(() => East.equal(East.DateTime.roundDownDay(entry.day, 1n), date)), ($3) => {
            $3.assign(found, some(entry.hours));
        });
    });
    return found;
});

/**
 * A crew member's plan with their hours on a machine on a day set: the entry for the machine on that date given the
 * hours in its place, or one added after the rest — or, cleared, that entry taken out. No other day's entry changes, and
 * hours set back to what the plan held write the plan as it was.
 */
export const withHours = East.function([ArrayType(Planned), StringType, OptionType(FloatType), DateTimeType], ArrayType(Planned), ($, planned, machine, hours, day) => {
    const date = $.const(East.DateTime.roundDownDay(day, 1n));
    // Where the plan holds the machine's entry on that date, where it holds one.
    const at = $.let(none, OptionType(IntegerType));
    $.for(planned, ($2, entry, index) => {
        $2.if(entry.machine.equal(machine).and(() => East.equal(East.DateTime.roundDownDay(entry.day, 1n), date)), ($3) => {
            $3.assign(at, some(index));
        });
    });
    return at.match({
        none: () => hours.match({
            none: () => planned,
            some: ($2, value) => {
                const added = $2.const({ day: date, machine, hours: value }, Planned);
                return planned.concat([added]);
            },
        }),
        some: (_$2, index) => hours.match({
            none: () => planned.slice(0n, index).concat(planned.slice(index.add(1n), planned.size())),
            some: (_$3, value) => planned.map(($4, entry, i) => {
                const set = $4.const({ day: entry.day, machine: entry.machine, hours: value }, Planned);
                return i.equal(index).ifElse(() => set, () => entry);
            }),
        }),
    });
});

export const recordPlannedHours = example({
    keywords: ["Record", "day", "the Record's day", "plan as at a day", "columns from data", "each", "groups", "read", "write", "dated history", "Record.column.quantity", "Record.column.age", "State", "Field.DateTimeInput"],
    description: "The page sets the Record's day: a crew's planned hours, a column for each machine under its line, each cell the member's hours on that machine on the day the page keeps in its own state and shows in a field over the Record. The cells are read and written at that day through the solution's functions, and the days since each member's safety briefing count to it. Changing the day reads every row's cells again and keeps the drafts. A new day's cells start empty, an edit sets or adds that day's entry, and earlier days' entries stay",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const crew = $.let(Record.bind(recordDayCrew));
            const lineRows = $.let(Data.bind(recordDayLines));
            const machineRows = $.let(Data.bind(recordDayMachines));
            // The day the plan is made for: the page's own, shown in a field over the Record.
            const dayBind = $.let(State.bind([DateTimeType], "record_day_plan_day", new Date("2026-11-30T00:00:00Z")));
            const day = $.let(dayBind.read());
            const onDay = $.const(East.function([DateTimeType], NullType, ($, next) => { $(dayBind.write(next)); }));
            return (
                <VStack gap="3" align="stretch">
                    <Box width="200px">
                        <Field.DateTimeInput label="Planning for" value={day} precision="date" onChange={onDay} />
                    </Box>
                    <Box height="400px">
                        <Record
                            record={crew}
                            title="Planned hours"
                            noun={{ singular: "crew member", plural: "crew members" }}
                            day={day}
                            // The crew come from the staff list: this page plans their hours, and adds no one.
                            edits={{ insertRows: false }}
                            registers={{
                                lines: Record.register.members(lineRows.read(), { kind: "line", key: (_l, code) => code, label: (l) => l.name }),
                                machines: Record.register.members(machineRows.read(), {
                                    kind: "machine", key: (_m, code) => code, label: (m) => m.name, parent: (m) => some(m.line),
                                }),
                            }}
                            columns={{
                                name: Record.column.title(Crew, { header: "Name", width: "176px" }),
                                // A column for each machine, under its line: the member's hours on it, at the Record's day.
                                planned: Record.column.quantity(Crew, {
                                    each: "machines", groups: "lines", unit: "hrs", width: "112px",
                                    read: hoursOn,
                                    write: withHours,
                                }),
                                // The days since their safety briefing, to the Record's day: stale from four weeks.
                                since_briefing: Record.column.age(Crew, { header: "Since briefing", width: "128px", since: (c) => c.briefed, stale: 28n }),
                            }}
                            inspector
                            name="plannedHours"
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const recordDayPicker = example({
    keywords: ["Record", "day", "day picker", "onDayChange", "the Record's day", "plan as at a day", "unsaved changes at a day not shown", "Go to", "columns from data", "each", "groups", "read", "write", "State"],
    description: "The Record's toolbar picks its day: the crew's planned hours at the day the page keeps in its own state, handed to the Record as `day`, and `onDayChange` writing the day a person chooses back to it. The picker sits after the title and its count — the previous day, the day, the next day — its Days panel choosing any day and Today the viewer's own, and a day that is not today tints it. A change made at one day stays a draft as the picker moves on: while one stands at a day not shown, the picker carries a dot, its Days panel marks the day, and the footer says how many there are and at which day, its link going back to it. Save writes every day's changes",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const crew = $.let(Record.bind(recordDayCrew));
            const lineRows = $.let(Data.bind(recordDayLines));
            const machineRows = $.let(Data.bind(recordDayMachines));
            // The day the plan is made for: the page's own, which the Record's day picker shows and changes.
            const dayBind = $.let(State.bind([DateTimeType], "record_day_picker_day", new Date("2026-11-30T00:00:00Z")));
            const day = $.let(dayBind.read());
            const onDay = $.const(East.function([DateTimeType], NullType, ($, next) => { $(dayBind.write(next)); }));
            return (
                <Box height="400px">
                    <Record
                        record={crew}
                        title="Planned hours"
                        noun={{ singular: "crew member", plural: "crew members" }}
                        day={day}
                        onDayChange={onDay}
                        // The crew come from the staff list: this page plans their hours, and adds no one.
                        edits={{ insertRows: false }}
                        registers={{
                            lines: Record.register.members(lineRows.read(), { kind: "line", key: (_l, code) => code, label: (l) => l.name }),
                            machines: Record.register.members(machineRows.read(), {
                                kind: "machine", key: (_m, code) => code, label: (m) => m.name, parent: (m) => some(m.line),
                            }),
                        }}
                        columns={{
                            name: Record.column.title(Crew, { header: "Name", width: "176px" }),
                            // A column for each machine, under its line: the member's hours on it, at the day picked.
                            planned: Record.column.quantity(Crew, {
                                each: "machines", groups: "lines", unit: "hrs", width: "112px",
                                read: hoursOn,
                                write: withHours,
                            }),
                            // The days since their safety briefing, to the day picked: stale from four weeks.
                            since_briefing: Record.column.age(Crew, { header: "Since briefing", width: "128px", since: (c) => c.briefed, stale: 28n }),
                        }}
                        inspector
                        name="plannedHoursPicker"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const recordDayPickerMobile = example({
    keywords: ["Record", "day picker", "onDayChange", "mobile", "phone", "compact", "Slice", "Slice.bindRecords", "rows", "Data.bindPaged", "indexes", "index.on", "search", "newRow", "unsaved changes at a day not shown", "Go to"],
    description: "recordDayPicker in a phone-width frame, beside the rail and Add: the crew's planned hours, the crew paged and searched by name through their record's index, and a new crew member added briefed on the day shown. The toolbar's first row is the title, the rail's summary, then the day picker's icon — named with its day — Filters and Add; its popover is a view over the frame, the arrows and Today in its foot. Drafts at a day not shown are said in the band the frame lays over main's foot, its link going back to them",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const crew = $.let(Record.bind(recordDayCrew));
            const lineRows = $.let(Data.bind(recordDayLines));
            const machineRows = $.let(Data.bind(recordDayMachines));
            // The rail's `rows` source: the crew, a page at a time, searched by name through their record's index.
            const slice = $.let(Slice.bindRecords("record.day.picker.mobile", {
                rows: {
                    source: Data.bindPaged(recordDayCrew, { indexes: ["record_day_crew_by_name"] }),
                    label: "Crew",
                    fields: { name: { label: "Name" } },
                    search: ["name"],
                },
            }));
            // The day the plan is made for: the page's own, which the Record's day picker shows and changes.
            const dayBind = $.let(State.bind([DateTimeType], "record_day_picker_mobile_day", new Date("2026-11-30T00:00:00Z")));
            const day = $.let(dayBind.read());
            const onDay = $.const(East.function([DateTimeType], NullType, ($, next) => { $(dayBind.write(next)); }));
            // A new crew member as they are added: briefed on the day shown, their name and their hours left to type.
            const newRow = $.const(East.function([Record.Types.NewRow], Record.Types.Patch(Crew), (_$) => Record.patch(Crew, { briefed: day })));
            return (
                <Box width="390px" maxWidth="100%" height="760px">
                    <Record
                        slice={{ slice }}
                        record={crew}
                        title="Planned hours"
                        noun={{ singular: "crew member", plural: "crew members" }}
                        day={day}
                        onDayChange={onDay}
                        registers={{
                            lines: Record.register.members(lineRows.read(), { kind: "line", key: (_l, code) => code, label: (l) => l.name }),
                            machines: Record.register.members(machineRows.read(), {
                                kind: "machine", key: (_m, code) => code, label: (m) => m.name, parent: (m) => some(m.line),
                            }),
                        }}
                        columns={{
                            name: Record.column.title(Crew, { header: "Name", width: "176px" }),
                            // A column for each machine, under its line: the member's hours on it, at the day picked.
                            planned: Record.column.quantity(Crew, {
                                each: "machines", groups: "lines", unit: "hrs", width: "112px",
                                read: hoursOn,
                                write: withHours,
                            }),
                            // The days since their safety briefing, to the day picked: stale from four weeks.
                            since_briefing: Record.column.age(Crew, { header: "Since briefing", width: "128px", since: (c) => c.briefed, stale: 28n }),
                        }}
                        newRow={newRow}
                        inspector
                        name="plannedHoursPickerMobile"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

/**
 * Another person's save over the crew on the conflicts page: an hour more on every entry of each member's plan dated
 * Monday, 30 November — whatever its machine, and whatever time of day its date holds, as `hoursOn` reads a day — and
 * every other day's entries, their name and their briefing as they were.
 */
export const anHourMoreOnMonday = East.function([DictType(StringType, Crew)], DictType(StringType, Crew), ($, crew) => {
    const monday = $.const(new Date("2026-11-30T00:00:00Z"));
    return crew.map((_$2, member) => ({
        name: member.name,
        planned: member.planned.map((_$3, entry) => ({
            day: entry.day,
            machine: entry.machine,
            hours: East.equal(East.DateTime.roundDownDay(entry.day, 1n), monday).ifElse(() => entry.hours.add(1), () => entry.hours),
        })),
        briefed: member.briefed,
    }));
});

/** The crew the conflicts page plans, in a record of their own so no other page's edits meet them: `recordDayCrew`'s members and plans. */
export const recordDayConflictCrew = e3.record("record_day_conflict_crew", DictType(StringType, Crew), {
    initial: new Map([
        ["C-001", { name: "A. Morgan", briefed: new Date("2026-11-02T00:00:00Z"), planned: [
            { day: new Date("2026-11-30T00:00:00Z"), machine: "M-10", hours: 6.0 },
            { day: new Date("2026-11-30T00:00:00Z"), machine: "M-11", hours: 2.0 },
            { day: new Date("2026-12-01T00:00:00Z"), machine: "M-10", hours: 8.0 },
        ] }],
        ["C-002", { name: "B. Ellis", briefed: new Date("2026-11-20T00:00:00Z"), planned: [
            { day: new Date("2026-11-30T00:00:00Z"), machine: "M-20", hours: 7.5 },
        ] }],
        ["C-003", { name: "C. Patel", briefed: new Date("2026-10-01T00:00:00Z"), planned: [
            { day: new Date("2026-12-01T00:00:00Z"), machine: "M-21", hours: 4.0 },
        ] }],
    ]),
    mutations: (mutation) => ({
        // Every Save commits through it.
        patch: mutation.patch(),
        // Someone else's save: an hour more on every member's Monday, 30 November.
        elsewhere: mutation.reduce(anHourMoreOnMonday),
    }),
});

/**
 * Your edits at a day meeting someone else's save (east-workspace#1915): the crew's planned hours as `recordDayPicker`
 * plans them, beside a button that saves another person's change to the same plans — an hour more on each machine every
 * member is planned on for Monday, 30 November. Type A. Morgan's hours on Press A that day, then press Someone else
 * saves: you both changed one entry of their plan, and the cell that reads it is ringed at its day, saying why on hover,
 * while the conflicts card names the line, the machine and the day. At another day no cell is ringed: the card ends `not
 * shown`, and its Go to names the day it goes back to. An edit at another day combines with theirs, nothing to choose.
 */
export const recordDayConflicts = example({
    keywords: ["Record", "day", "day picker", "onDayChange", "conflict", "conflicts", "someone else", "columns from data", "each", "groups", "read", "write", "Go to", "not shown", "Record.bind", "mutate", "Button"],
    description: "Your edits at a day meeting someone else's save, in one window: the crew's planned hours at the day the page keeps, as recordDayPicker plans them, beside a button that saves another person's change to the same plans — every member's hours on Mon, Nov 30 an hour more on each machine. Type A. Morgan's hours on Press A that day, then press Someone else saves: the two changes meet at one entry of their plan, and the cell from data that reads it is ringed at its day, saying why on hover, the conflicts card naming the line, the machine and the day. At another day no cell is ringed: the card ends `not shown`, and its Go to names the day it goes back to. An edit at another day combines with theirs, nothing to choose",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const crew = $.let(Record.bind(recordDayConflictCrew, ["patch"]));
            // Another person's session over the same crew: the button saves their change through it.
            const others = $.let(Record.bind(recordDayConflictCrew, ["elsewhere"]));
            const theirs = $.const(East.function([], NullType, ($) => { $(others.mutate.elsewhere()); }));
            const lineRows = $.let(Data.bind(recordDayLines));
            const machineRows = $.let(Data.bind(recordDayMachines));
            // The day the plan is made for: the page's own, which the Record's day picker shows and changes.
            const dayBind = $.let(State.bind([DateTimeType], "record_day_conflicts_day", new Date("2026-11-30T00:00:00Z")));
            const day = $.let(dayBind.read());
            const onDay = $.const(East.function([DateTimeType], NullType, ($, next) => { $(dayBind.write(next)); }));
            return (
                <VStack gap="3" align="stretch">
                    <HStack gap="3" wrap="wrap">
                        <Button variant="outline" onClick={theirs} loading={others.mutate.pending()}>Someone else saves</Button>
                    </HStack>
                    <Text color="fg.muted">Someone else saves: every crew member's hours on Mon, Nov 30, an hour more on each machine.</Text>
                    <Box height="400px">
                        <Record
                            record={crew}
                            title="Planned hours"
                            noun={{ singular: "crew member", plural: "crew members" }}
                            day={day}
                            onDayChange={onDay}
                            // The crew come from the staff list: this page plans their hours, and adds no one.
                            edits={{ insertRows: false }}
                            registers={{
                                lines: Record.register.members(lineRows.read(), { kind: "line", key: (_l, code) => code, label: (l) => l.name }),
                                machines: Record.register.members(machineRows.read(), {
                                    kind: "machine", key: (_m, code) => code, label: (m) => m.name, parent: (m) => some(m.line),
                                }),
                            }}
                            columns={{
                                name: Record.column.title(Crew, { header: "Name", width: "176px" }),
                                // A column for each machine, under its line: the member's hours on it, at the day picked.
                                planned: Record.column.quantity(Crew, {
                                    each: "machines", groups: "lines", unit: "hrs", width: "112px",
                                    read: hoursOn,
                                    write: withHours,
                                }),
                                // The days since their safety briefing, to the day picked: stale from four weeks.
                                since_briefing: Record.column.age(Crew, { header: "Since briefing", width: "128px", since: (c) => c.briefed, stale: 28n }),
                            }}
                            inspector
                            name="plannedHoursConflicts"
                        />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});
