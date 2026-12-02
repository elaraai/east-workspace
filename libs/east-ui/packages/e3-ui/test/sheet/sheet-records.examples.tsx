/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

import { ArrayType, BooleanType, DateTimeType, DictType, East, IntegerType, SetType, StringType, StructType, example, variant } from "@elaraai/east";
import { Box, Reactive, Slice, State, UIComponentType } from "@elaraai/east-ui";
import { Data, Record, Sheet } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/**
 * A work order: edited as a Sheet row, and a row of the Plan whose operations
 * are a record of their own (`plan/plan-records.examples.tsx`). Its String
 * record key is kept through every index.
 */
export const IndexedWork = StructType({ reference: StringType, job: StringType, status: StringType, due: DateTimeType, quantity: IntegerType, urgent: BooleanType, tags: SetType(StringType) });
const Work = DictType(StringType, IndexedWork);

/** The `i`-th work order's reference, its record key: `JOB-` and its number plus 10,000, so key order is number order. */
export const indexedWorkReference = East.function([IntegerType], StringType, (_$, i) => East.str`JOB-${i.add(10000n)}`);

/** The job the `i`-th work order runs: cut panels, edge band, inspect and pack, in turn. */
export const indexedWorkJob = East.function([IntegerType], StringType, ($, i) => {
    const jobs = $.const(["Cut panels", "Edge band", "Inspect", "Pack"], ArrayType(StringType));
    return jobs.get(i.remainder(4n));
});

/** When the `i`-th work order is due: a day of the ninety from 1 October 2026, each order thirty-seven days on from the one before. */
export const indexedWorkDue = East.function([IntegerType], DateTimeType, ($, i) => {
    const start = $.const(new Date("2026-10-01T00:00:00Z"));
    return start.addMilliseconds(i.multiply(37n).remainder(90n).multiply(86400000n));
});

/** The same pure generator seeds the example record and runs as an e3 task. */
const generateWork = East.function([IntegerType], Work, ($, count) => {
    const rows = $.let(new Map(), Work);
    const statuses = $.const(["Ready", "Scheduled", "Done"], ArrayType(StringType));
    const referenceOf = $.const(indexedWorkReference);
    const jobOf = $.const(indexedWorkJob);
    const dueOf = $.const(indexedWorkDue);
    const i = $.let(0n);
    $.while(i.less(count), ($) => {
        const reference = $.const(referenceOf(i));
        $(rows.insert(reference, {
            reference, job: jobOf(i), status: statuses.get(i.remainder(3n)),
            due: dueOf(i),
            quantity: i.remainder(24n).add(1n).multiply(100n), urgent: i.remainder(5n).equal(0n),
            tags: i.remainder(2n).equal(0n).ifElse(() => new Set(["Production"]), () => new Set(["Dispatch"])),
        }));
        $.assign(i, i.add(1n));
    });
    return rows;
});

export const indexedWorkCount = e3.input("indexed_work_count", IntegerType, variant("value", 50000n));
export const indexedWorkGenerated = e3.task("indexed_work_generated", [indexedWorkCount], generateWork);
export const indexedWorkOrders = e3.record("indexed_work_orders", Work, {
    initial: () => East.compile(generateWork, [])(50000n),
    indexes: (index) => ({
        by_status_due: index.on(["status", "due"]),
        by_due: index.on(["due"]),
        by_job: index.on(["job"]),
        by_quantity: index.on(["quantity"]),
        by_urgent: index.on(["urgent"]),
        by_tag: index.on(["tags"]),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

/**
 * The lens's benchmark record (#1349): a row of a million, in one of ten
 * groups, and flagged or not. Empty here, so neither the showcase nor a test
 * deploys a million rows: e3-ui-components' lens benchmark (`E3_UI_PERF=1`)
 * fills it through its patch door, then draws two narrowings over it — the ten
 * rows flagged, and the three groups that hold three in ten.
 */
export const LensBenchRow = StructType({ group: IntegerType, flag: BooleanType });
export const lensBenchRows = e3.record("lens_bench_rows", DictType(StringType, LensBenchRow), {
    initial: new Map(),
    indexes: (index) => ({
        lens_bench_by_group: index.on(["group"]),
        lens_bench_by_flag: index.on(["flag"]),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

export const sheetRecordIndexes = example({
    keywords: ["Sheet", "Slice.bindRecords", "rows", "Data.bindPaged", "Record", "Record.bind", "record", "indexes", "lens", "saved views", "RecordView", "paging", "primary key", "filter"],
    description: "50,000 work orders in the record's order, the rail's rows source narrowing them through maintained record indexes and the sheet drawing the narrowing over them as the lens, a filtered spreadsheet: only the rows it keeps, one after another, each at its row number. Choose Ready and Scheduled together, then a Due range: e3 places their rows from the indexes alone, and the sheet reads only the segments near the view. Save retains original keys and hidden drafts; saved tabs retain every source's narrowing.",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{($) => {
            // The work orders' record, which the sheet is handed beside its rail and saves through.
            const record = $.let(Record.bind(indexedWorkOrders));
            // One rail over the work orders: its `rows` source narrows them, and the sheet draws the narrowing over the record's rows.
            const slice = $.let(Slice.bindRecords("ex.sheetRecordIndexes", {
                rows: {
                    source: Data.bindPaged(indexedWorkOrders, { indexes: ["by_status_due", "by_due", "by_job", "by_quantity", "by_urgent", "by_tag"] }),
                    fields: { status: { label: "Status", hints: ["Ready", "Scheduled", "Done"] }, due: { label: "Due" }, job: { label: "Job" }, quantity: { label: "Quantity" }, urgent: { label: "Urgent" }, tags: { label: "Tag", hints: ["Production", "Dispatch"] } },
                    range: "due", search: ["job"], initial: { status: ["Ready"] },
                },
            }, { presets: [{ id: "ready", name: "Ready", where: { rows: { status: ["Ready"] } } }, { id: "urgent", name: "Urgent", where: { rows: { urgent: [true] } } }] }));
            const views = $.let(State.bind([ArrayType(Sheet.Types.RecordView)], "ex.sheetRecordIndexes.views", []));
            return <Box width="100%" height="760px">
                <Sheet name="sheetRecordIndexes" slice={{ slice }} views={views}
                    columns={{ reference: Sheet.column.text(IndexedWork, { header: "Reference", width: "136px" }), job: Sheet.column.text(IndexedWork, { header: "Job", width: "180px" }), status: Sheet.column.text(IndexedWork, { header: "Status", width: "120px" }), due: Sheet.column.date(IndexedWork, { header: "Due", width: "144px" }), quantity: Sheet.column.integer(IndexedWork, { header: "Quantity", width: "112px" }) }}
                    record={record} edits={{ insertRows: false }} />
            </Box>;
        }}</Reactive>
    )),
    inputs: [],
});

export const sheetRecordIndexesMobile = example({
    keywords: ["Sheet", "Slice.bindRecords", "rows", "mobile", "record", "filters", "lens", "saved views", "RecordView"],
    description: "The same indexed work orders and their lens in a phone-width frame, with the rail's shared Slice controls on the toolbar's responsive ladder.",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{($) => {
            // The work orders' record, which the sheet is handed beside its rail and saves through.
            const record = $.let(Record.bind(indexedWorkOrders));
            // One rail over the work orders: its `rows` source narrows them, and the sheet draws the narrowing over the record's rows.
            const slice = $.let(Slice.bindRecords("ex.sheetRecordIndexesMobile", {
                rows: {
                    source: Data.bindPaged(indexedWorkOrders, { indexes: ["by_status_due", "by_due", "by_job", "by_quantity", "by_urgent", "by_tag"] }),
                    fields: { status: { label: "Status", hints: ["Ready", "Scheduled", "Done"] }, due: { label: "Due" }, job: { label: "Job" }, quantity: { label: "Quantity" }, urgent: { label: "Urgent" }, tags: { label: "Tag", hints: ["Production", "Dispatch"] } },
                    range: "due", search: ["job"], initial: { status: ["Ready"] },
                },
            }, { presets: [{ id: "ready", name: "Ready", where: { rows: { status: ["Ready"] } } }, { id: "urgent", name: "Urgent", where: { rows: { urgent: [true] } } }] }));
            const views = $.let(State.bind([ArrayType(Sheet.Types.RecordView)], "ex.sheetRecordIndexesMobile.views", []));
            return <Box width="390px" maxWidth="100%" height="760px">
                <Sheet name="sheetRecordIndexesMobile" slice={{ slice }} views={views}
                    columns={{ reference: Sheet.column.text(IndexedWork, { header: "Reference", width: "136px" }), job: Sheet.column.text(IndexedWork, { header: "Job", width: "180px" }), status: Sheet.column.text(IndexedWork, { header: "Status", width: "120px" }), due: Sheet.column.date(IndexedWork, { header: "Due", width: "144px" }), quantity: Sheet.column.integer(IndexedWork, { header: "Quantity", width: "112px" }) }}
                    record={record} edits={{ insertRows: false }} />
            </Box>;
        }}</Reactive>
    )),
    inputs: [],
});

/**
 * The work orders sheet of `sheetRecordIndexes` with Search Records left out
 * of its toolbar (#1889): `searchRecords={false}`, so the work orders are
 * found through the rail alone — its fields, its presets and its search by
 * Job. The toolbar holds no box at any width, a phone's included, the sheet
 * asks e3 nothing of one, and every other item stands where it stands on a
 * sheet whose rows cannot be searched: the views' chip, which folds last into
 * the search's popover, stays in the row. Left out, `searchRecords` is on; an
 * expression the app's data drives may say it.
 */
export const sheetNoSearchRecords = example({
    keywords: [
        "Sheet", "searchRecords", "Search Records", "key search", "toolbar", "leave out", "hide", "rows source", "Slice", "Slice.bindRecords",
        "rail", "Data.bindPaged", "Record", "Record.bind", "record", "work orders",
    ],
    description: "The work orders sheet of sheetRecordIndexes with Search Records left out of its toolbar — searchRecords={false} — so the work orders are found through the rail alone, its fields, presets and search by Job: no box at any width, a phone's included, nothing of it asked of e3, and every other item of the toolbar where it stands on a sheet whose rows cannot be searched, the views' chip kept in the row; left out, searchRecords is on, and an expression the app's data drives may say it",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{($) => {
            // The work orders' record, which the sheet is handed beside its rail and saves through.
            const record = $.let(Record.bind(indexedWorkOrders));
            // The rail of sheetRecordIndexes: its `rows` source narrows the work orders, and the sheet draws the narrowing over the record's rows.
            const slice = $.let(Slice.bindRecords("ex.sheetNoSearchRecords", {
                rows: {
                    source: Data.bindPaged(indexedWorkOrders, { indexes: ["by_status_due", "by_due", "by_job", "by_quantity", "by_urgent", "by_tag"] }),
                    fields: { status: { label: "Status", hints: ["Ready", "Scheduled", "Done"] }, due: { label: "Due" }, job: { label: "Job" }, quantity: { label: "Quantity" }, urgent: { label: "Urgent" }, tags: { label: "Tag", hints: ["Production", "Dispatch"] } },
                    range: "due", search: ["job"], initial: { status: ["Ready"] },
                },
            }, { presets: [{ id: "ready", name: "Ready", where: { rows: { status: ["Ready"] } } }, { id: "urgent", name: "Urgent", where: { rows: { urgent: [true] } } }] }));
            const views = $.let(State.bind([ArrayType(Sheet.Types.RecordView)], "ex.sheetNoSearchRecords.views", []));
            return <Box width="100%" height="760px">
                <Sheet name="sheetNoSearchRecords" slice={{ slice }} views={views}
                    // No Search Records in the toolbar: the rail alone finds the work orders.
                    searchRecords={false}
                    columns={{ reference: Sheet.column.text(IndexedWork, { header: "Reference", width: "136px" }), job: Sheet.column.text(IndexedWork, { header: "Job", width: "180px" }), status: Sheet.column.text(IndexedWork, { header: "Status", width: "120px" }), due: Sheet.column.date(IndexedWork, { header: "Due", width: "144px" }), quantity: Sheet.column.integer(IndexedWork, { header: "Quantity", width: "112px" }) }}
                    record={record} edits={{ insertRows: false }} />
            </Box>;
        }}</Reactive>
    )),
    inputs: [],
});
