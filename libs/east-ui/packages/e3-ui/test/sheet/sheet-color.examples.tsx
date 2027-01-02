/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A Sheet coloured over rows read a page at a time (east-workspace#2172), flat
 * and grouped, over the records of `sheet-records.examples.tsx`. What a
 * colouring needs of every row — the jobs there are, the lowest and the
 * highest quantity — is read off an index of the record that starts with the
 * field, whatever the rail has chosen. Two colourings share one column, each
 * by a rule of its own. A grouped sheet's groups and lines are coloured each
 * their own way: a line stands in no index of the record, so the page names
 * its lines' values and their ends.
 */

import { ArrayType, East, example, some, variant } from "@elaraai/east";
import { Box, Format, Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Color, Data, Record, Sheet } from "@elaraai/e3-ui";
import { IndexedBatch, IndexedBatchStep, IndexedStatus, IndexedWork, indexedBatches, indexedWorkOrders } from "./sheet-records.examples.js";

export const sheetColorRecords = example({
    keywords: ["Sheet", "Color", "Color.range", "Color.category", "Color.when", "color", "colour", "colour by", "Colour by", "initialColor", "column", "conditions", "register", "tone", "Data.bindPaged", "indexes",
        "index.on", "ends", "min", "max", "values", "Slice.bindRecords", "paged", "records", "#2172"],
    description: "Colour a Sheet's rows over a record too large to read whole: 50,000 work orders, paged through the rail's source, coloured by quantity, by the limits set on it, by job, or by status. `Color.range` gives no `min` or `max` and `Color.category` no `values`: each is read off the index of the record that starts with its field (`index.on([\"quantity\"])`, `index.on([\"job\"])`), which the page lists in `Data.bindPaged`'s `indexes`; they are every order's, whatever the rail has chosen. A status's values, words and colours are its register's. Two colourings share the Quantity column: one by the number, and one by conditions, `Color.when`, whose `column` names it.",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{($) => {
            const orders = $.let(Record.bind(indexedWorkOrders));
            const slice = $.let(Slice.bindRecords("ex.sheetColorRecords", {
                rows: {
                    source: Data.bindPaged(indexedWorkOrders, { indexes: ["by_status_due", "by_due", "by_job", "by_quantity", "by_urgent"] }),
                    label: "Work orders", fields: { status: { label: "Status" }, due: { label: "Due" }, job: { label: "Job" }, quantity: { label: "Quantity" }, urgent: { label: "Urgent" } },
                },
            }));
            const statuses = $.const([
                { key: "Ready", tone: variant("neutral", null) },
                { key: "Scheduled", tone: variant("info", null) },
                { key: "Done", tone: variant("success", null) },
            ], ArrayType(IndexedStatus));
            return (
                <Box height="560px">
                    <Sheet
                        name="sheetColorRecords"
                        slice={{ slice }}
                        record={orders}
                        edits={{ insertRows: false }}
                        registers={{
                            statuses: Sheet.register.members(statuses, { kind: "status", key: (s) => s.key, label: (s) => s.key, tone: (s) => some(s.tone) }),
                        }}
                        columns={{
                            reference: Sheet.column.text(IndexedWork, { header: "Reference", width: "136px" }),
                            job: Sheet.column.text(IndexedWork, { header: "Job", width: "180px" }),
                            status: Sheet.column.enum(IndexedWork, "statuses", { header: "Status", width: "120px" }),
                            due: Sheet.column.date(IndexedWork, { header: "Due", width: "144px" }),
                            quantity: Sheet.column.integer(IndexedWork, { header: "Quantity", width: "112px" }),
                            hours: Sheet.column.quantity(IndexedWork, { header: "Hours", width: "104px", unit: "h", format: Format.Number({ minimumFractionDigits: 1n, maximumFractionDigits: 1n }) }),
                        }}
                        color={{
                            quantity: Color.range(IndexedWork, "quantity", { label: "Quantity" }),
                            limits: Color.when(IndexedWork, [
                                { label: "Urgent, over 500", color: "danger", if: (order) => order.urgent.and(() => order.quantity.greater(500n)) },
                                { label: "Under 400", color: "warning", if: (order) => order.quantity.less(400n) },
                            ], { label: "Quantity, limits", column: "quantity" }),
                            job: Color.category(IndexedWork, "job", { label: "Job" }),
                            status: Color.category(IndexedWork, "status", { label: "Status" }),
                        }}
                        initialColor="quantity"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const sheetColorGroups = example({
    keywords: ["Sheet", "Sheet.group", "group", "lines", "Color", "Color.range", "Color.category", "color", "colour", "colour by", "Colour by", "initialColor", "register", "tone", "Data.bindPaged", "indexes",
        "min", "max", "values", "Slice.bindRecords", "scope", "paged", "records", "#2172"],
    description: "Colour a grouped Sheet's groups and its lines, each their own way: 12,000 production batches, paged through the rail's source, each batch's steps its lines. `Sheet.group`'s `color` lists the batches' — by status, whose values, words and colours are its register's — and the Sheet's own `color` the steps': by hours, or by step. A batch's steps stand in no index of the record, so the page names the hours' ends, `min` and `max`, and the steps' `values`. All of them are in the one Colour by menu; while one colours the steps, the batches are drawn as they are.",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{($) => {
            const batches = $.let(Record.bind(indexedBatches));
            const slice = $.let(Slice.bindRecords("ex.sheetColorGroups", {
                rows: {
                    source: Data.bindPaged(indexedBatches, { indexes: ["by_site", "by_site_status", "by_site_due"] }),
                    label: "Batches", scope: { site: ["North"] }, fields: { status: { label: "Status" }, due: { label: "Due" } },
                },
            }));
            const statuses = $.const([
                { key: "Active", tone: variant("info", null) },
                { key: "Scheduled", tone: variant("warning", null) },
                { key: "Done", tone: variant("success", null) },
            ], ArrayType(IndexedStatus));
            return (
                <Box height="560px">
                    <Sheet
                        name="sheetColorGroups"
                        slice={{ slice }}
                        record={batches}
                        edits={{ insertRows: false, insertGroups: false }}
                        registers={{
                            statuses: Sheet.register.members(statuses, { kind: "status", key: (s) => s.key, label: (s) => s.key, tone: (s) => some(s.tone) }),
                        }}
                        group={Sheet.group(IndexedBatch, "steps", {
                            title: "name",
                            noun: { singular: "batch", plural: "batches" },
                            cells: { step: Sheet.group.cell.enum(IndexedBatch, "statuses", "status") },
                            color: { status: Color.category(IndexedBatch, "status", { label: "Batch status" }) },
                        })}
                        columns={{
                            op: Sheet.column.text(IndexedBatchStep, { header: "Op", width: "88px" }),
                            step: Sheet.column.text(IndexedBatchStep, { header: "Step", width: "180px" }),
                            hours: Sheet.column.quantity(IndexedBatchStep, { header: "Hours", width: "104px", unit: "h", format: Format.Number({ minimumFractionDigits: 1n, maximumFractionDigits: 1n }) }),
                            due: Sheet.column.date(IndexedBatchStep, { header: "Due", width: "144px" }),
                        }}
                        color={{
                            hours: Color.range(IndexedBatchStep, "hours", { label: "Hours", min: 0.5, max: 5.0 }),
                            step: Color.category(IndexedBatchStep, "step", { label: "Step", values: ["Cut panels", "Edge band", "Drill", "Inspect", "Pack"] }),
                        }}
                        initialColor="hours"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
