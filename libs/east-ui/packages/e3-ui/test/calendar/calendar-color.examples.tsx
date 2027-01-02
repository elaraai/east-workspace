/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A Calendar coloured over a record read a page at a time
 * (east-workspace#2172): what the colouring needs of every event — whom they
 * are for, the lowest and the highest of their hours — is read off an index
 * of the record that starts with the field, whatever the rail has chosen, so
 * the colouring names neither its values nor its ends.
 */

import { DateTimeType, DictType, East, FloatType, StringType, StructType, example } from "@elaraai/east";
import { Box, Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Calendar, Color, Data, Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A service visit: whom it is to, how long it is planned to take and when it runs. */
export const CalendarColorVisit = StructType({ title: StringType, customer: StringType, hours: FloatType, start: DateTimeType, end: DateTimeType });

/** A week of visits, read through their indexes. */
export const calendarColorVisits = e3.record("calendar_color_visits", DictType(StringType, CalendarColorVisit), {
    initial: new Map([
        ["V-1", { title: "Boiler service", customer: "Quay House", hours: 2.0, start: new Date("2026-10-05T08:00:00Z"), end: new Date("2026-10-05T10:00:00Z") }],
        ["V-2", { title: "Lift inspection", customer: "Elmway College", hours: 4.5, start: new Date("2026-10-05T09:00:00Z"), end: new Date("2026-10-05T13:30:00Z") }],
        ["V-3", { title: "Pump overhaul", customer: "Granite Mill", hours: 9.0, start: new Date("2026-10-06T07:00:00Z"), end: new Date("2026-10-06T16:00:00Z") }],
        ["V-4", { title: "Filter change", customer: "Quay House", hours: 1.0, start: new Date("2026-10-06T10:00:00Z"), end: new Date("2026-10-06T11:00:00Z") }],
        ["V-5", { title: "Chiller repair", customer: "Granite Mill", hours: 6.0, start: new Date("2026-10-07T08:00:00Z"), end: new Date("2026-10-07T14:00:00Z") }],
        ["V-6", { title: "Alarm test", customer: "Elmway College", hours: 1.5, start: new Date("2026-10-08T15:00:00Z"), end: new Date("2026-10-08T16:30:00Z") }],
    ]),
    indexes: (index) => ({
        // The visits overlapping the dates in view: what the rail narrows them through.
        calendar_color_visits_by_time: index.interval({ from: "start", to: "end" }),
        // The visits by customer, and by hours: what a colouring by either reads its values and its ends off.
        calendar_color_visits_by_customer: index.on(["customer"]),
        calendar_color_visits_by_hours: index.on(["hours"]),
    }),
    mutations: (mutation) => ({
        // The visits' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const calendarColorRecords = example({
    keywords: ["Calendar", "Color", "Color.range", "Color.category", "color", "colour", "colour by", "Colour by", "initialColor", "Data.bindPaged", "indexes", "index.on", "ends", "min", "max",
        "values", "Slice.bindRecords", "paged", "records", "#2172"],
    description: "Colour a Calendar's events over a record too large to read whole: a week of service visits, paged through their interval index, coloured by their hours or by customer with neither named. `Color.range` gives no `min` or `max` and `Color.category` no `values`: each is read off the index of the record that starts with its field (`index.on([\"hours\"])`, `index.on([\"customer\"])`), which the page lists in `Data.bindPaged`'s `indexes` beside the interval index. They are every visit's, whatever the rail has chosen, so a colour means one thing while the filters move.",
    fn: East.function([], UIComponentType, (_$) => <Reactive>{$ => {
        const visits = $.let(Record.bind(calendarColorVisits));
        const entries = $.let(Data.bindPaged(calendarColorVisits));
        // The rail's one source: the interval index the dates in view are read through, and an index for each colouring.
        const slice = $.let(Slice.bindRecords("ex.calendarColorRecords", {
            visit: {
                source: Data.bindPaged(calendarColorVisits, {
                    indexes: ["calendar_color_visits_by_time", "calendar_color_visits_by_customer", "calendar_color_visits_by_hours"],
                }),
                icon: { prefix: "fas", name: "screwdriver-wrench" }, fields: { start: { label: "Dates" } }, range: "start",
            },
        }));
        return (
            <Box height="640px">
                <Calendar
                    id="calendarColorRecords"
                    view={{ period: "week", date: new Date("2026-10-05T00:00:00Z") }}
                    now={new Date("2026-10-06T09:30:00Z")}
                    slice={{ slice }}
                    events={{
                        visit: Calendar.events(visits, {
                            name: "Visit", icon: "screwdriver-wrench", title: "title", start: "start", end: "end", entries,
                            color: {
                                hours: Color.range(CalendarColorVisit, "hours", { label: "Hours" }),
                                customer: Color.category(CalendarColorVisit, "customer", { label: "Customer" }),
                            },
                        }),
                    }}
                    initialColor="hours"
                />
            </Box>
        );
    }}</Reactive>),
    inputs: [],
});
