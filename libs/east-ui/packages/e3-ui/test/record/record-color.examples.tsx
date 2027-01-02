/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A Record coloured over rows read a page at a time (east-workspace#2172):
 * what each colouring needs of every row — the depots there are, the lowest
 * and the highest of the hours run — is read off an index of the record that
 * starts with the field, whatever the rail has chosen, so the colourings name
 * neither their values nor their ends. A third says what it means itself, by
 * conditions, in a column of its own choosing.
 */

import { BooleanType, DateTimeType, DictType, East, FloatType, StringType, StructType, example } from "@elaraai/east";
import { Box, Format, Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Color, Data, Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A tool for hire: where it is kept, the hours it has run since its last service, when that was, and whether it is checked. */
export const RecordColorTool = StructType({ name: StringType, depot: StringType, hours: FloatType, serviced: DateTimeType, checked: BooleanType });

/** A hire shop's tools, read through their indexes. */
export const recordColorTools = e3.record("record_color_tools", DictType(StringType, RecordColorTool), {
    initial: new Map([
        ["T-101", { name: "Plate compactor", depot: "Eastgate", hours: 41.5, serviced: new Date("2026-09-07T00:00:00Z"), checked: true }],
        ["T-102", { name: "Core drill", depot: "Harbour", hours: 118.0, serviced: new Date("2026-06-22T00:00:00Z"), checked: true }],
        ["T-103", { name: "Floor sander", depot: "Mill Lane", hours: 12.0, serviced: new Date("2026-10-01T00:00:00Z"), checked: false }],
        ["T-104", { name: "Cement mixer", depot: "Eastgate", hours: 163.5, serviced: new Date("2026-05-11T00:00:00Z"), checked: false }],
        ["T-105", { name: "Scissor lift", depot: "Harbour", hours: 87.0, serviced: new Date("2026-08-03T00:00:00Z"), checked: true }],
        ["T-106", { name: "Water pump", depot: "Mill Lane", hours: 64.0, serviced: new Date("2026-08-24T00:00:00Z"), checked: true }],
        ["T-107", { name: "Breaker", depot: "Harbour", hours: 139.0, serviced: new Date("2026-06-01T00:00:00Z"), checked: false }],
        ["T-108", { name: "Light tower", depot: "Eastgate", hours: 22.5, serviced: new Date("2026-09-21T00:00:00Z"), checked: true }],
    ]),
    indexes: (index) => ({
        // The tools by depot, and by hours: what the rail narrows them through, and a colouring by either reads its values and its ends off.
        record_color_tools_by_depot: index.on(["depot"]),
        record_color_tools_by_hours: index.on(["hours"]),
    }),
    mutations: (mutation) => ({
        // The tools' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const recordColorRecords = example({
    keywords: ["Record", "Color", "Color.range", "Color.category", "Color.when", "color", "colour", "colour by", "Colour by", "initialColor", "column", "conditions", "Data.bindPaged", "indexes",
        "index.on", "ends", "min", "max", "values", "Slice.bindRecords", "paged", "records", "#2172"],
    description: "Colour a Record's rows over a record too large to read whole: a hire shop's tools, paged through the rail's source, coloured by the hours each has run, by depot, or by whether its service is due. `Color.range` gives no `min` or `max` and `Color.category` no `values`: each is read off the index of the record that starts with its field (`index.on([\"hours\"])`, `index.on([\"depot\"])`), which the page lists in `Data.bindPaged`'s `indexes`; they are every tool's, whatever the rail has chosen. `Color.when` names its conditions in order, each with its words and its colour, and `column` the column whose cells take it. One column shows the colour; hide it in the Columns pane and a swatch stands before each row's first words instead.",
    fn: East.function([], UIComponentType, (_$) => <Reactive>{$ => {
        const tools = $.let(Record.bind(recordColorTools));
        const slice = $.let(Slice.bindRecords("ex.recordColorRecords", {
            rows: {
                source: Data.bindPaged(recordColorTools, { indexes: ["record_color_tools_by_depot", "record_color_tools_by_hours"] }),
                label: "Tools", fields: { depot: { label: "Depot" }, hours: { label: "Hours run" } },
            },
        }));
        return (
            <Box height="480px">
                <Record
                    name="recordColorRecords"
                    title="Tools"
                    noun={{ singular: "tool", plural: "tools" }}
                    slice={{ slice }}
                    record={tools}
                    edits={{ insertRows: false }}
                    columns={{
                        name:     Record.column.title(RecordColorTool, { header: "Tool", width: "176px" }),
                        depot:    Record.column.text(RecordColorTool, { header: "Depot", width: "128px" }),
                        hours:    Record.column.quantity(RecordColorTool, { header: "Hours run", width: "112px", format: Format.Number({ minimumFractionDigits: 1n, maximumFractionDigits: 1n }) }),
                        serviced: Record.column.date(RecordColorTool, { header: "Serviced", width: "136px" }),
                        checked:  Record.column.boolean(RecordColorTool, { header: "Checked", width: "88px" }),
                    }}
                    color={{
                        hours: Color.range(RecordColorTool, "hours", { label: "Hours run" }),
                        depot: Color.category(RecordColorTool, "depot", { label: "Depot" }),
                        service: Color.when(RecordColorTool, [
                            { label: "Service overdue", color: "danger", if: (tool) => tool.hours.greater(150.0) },
                            { label: "Service due soon", color: "warning", if: (tool) => tool.hours.greater(100.0) },
                        ], { label: "Service", column: "serviced" }),
                    }}
                    initialColor="hours"
                />
            </Box>
        );
    }}</Reactive>),
    inputs: [],
});
