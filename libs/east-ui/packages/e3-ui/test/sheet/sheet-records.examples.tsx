/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

import { ArrayType, BooleanType, DateTimeType, DictType, East, FloatType, IntegerType, NullType, OptionType, SetType, StringType, StructType, VariantType, example, none, some, variant } from "@elaraai/east";
import { Box, Format, Reactive, Slice, State, StatusValueType, UIComponentType } from "@elaraai/east-ui";
import { Data, Record, Sheet } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/**
 * The state machine on a work order's action column: start, complete, or flag
 * with a note (the form case).
 */
export const IndexedWorkAction = VariantType({
    started: NullType,
    completed: NullType,
    flagged: StructType({ note: StringType }),
});

/**
 * A work order: edited as a Sheet row, and a row of the Plan whose operations
 * are a record of their own (`plan/plan-records.examples.tsx`). Its String
 * record key is kept through every index.
 */
export const IndexedWork = StructType({
    reference: StringType,
    job: StringType,
    status: StringType,
    due: DateTimeType,
    quantity: IntegerType,
    hours: FloatType,
    urgent: BooleanType,
    tags: SetType(StringType),
    labels: ArrayType(Sheet.Types.Member),
    action: OptionType(IndexedWorkAction),
});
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
    const prod = $.const([variant("identified", { key: "Production" })], ArrayType(Sheet.Types.Member));
    const prodRush = $.const([variant("identified", { key: "Production" }), variant("identified", { key: "Rush" })], ArrayType(Sheet.Types.Member));
    const disp = $.const([variant("identified", { key: "Dispatch" })], ArrayType(Sheet.Types.Member));
    const dispQual = $.const([variant("identified", { key: "Dispatch" }), variant("identified", { key: "Quality" })], ArrayType(Sheet.Types.Member));
    const i = $.let(0n);
    $.while(i.less(count), ($) => {
        const reference = $.const(referenceOf(i));
        const action = $.const(
            i.remainder(15n).equal(1n).ifElse(
                () => East.value(some(variant("flagged", { note: "Check alignment" })), OptionType(IndexedWorkAction)),
                () => i.remainder(5n).equal(0n).ifElse(
                    () => East.value(some(variant("started", null)), OptionType(IndexedWorkAction)),
                    () => i.remainder(5n).equal(3n).ifElse(
                        () => East.value(some(variant("completed", null)), OptionType(IndexedWorkAction)),
                        () => East.value(none, OptionType(IndexedWorkAction)),
                    ),
                ),
            ),
            OptionType(IndexedWorkAction),
        );
        const labels = $.const(
            i.remainder(6n).equal(0n).ifElse(
                () => prodRush,
                () => i.remainder(2n).equal(0n).ifElse(
                    () => prod,
                    () => i.remainder(3n).equal(0n).ifElse(() => dispQual, () => disp),
                ),
            ),
            ArrayType(Sheet.Types.Member),
        );
        $(rows.insert(reference, {
            reference, job: jobOf(i), status: statuses.get(i.remainder(3n)),
            due: dueOf(i),
            quantity: i.remainder(24n).add(1n).multiply(100n),
            hours: i.remainder(16n).add(1n).toFloat().multiply(0.5),
            urgent: i.remainder(5n).equal(0n),
            tags: i.remainder(2n).equal(0n).ifElse(() => new Set(["Production"]), () => new Set(["Dispatch"])),
            labels,
            action,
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

/** A status register member for the work orders and batches sheets. */
export const IndexedStatus = StructType({ key: StringType, tone: StatusValueType });

/** Parses a yes/no boolean cell on the indexed work orders sheet. */
const parseUrgent = East.function([StringType, Sheet.Types.DraftContext(IndexedWork)], OptionType(BooleanType), ($, raw, _ctx) => {
    const word = $.const(raw.trim().lowerCase());
    return word.equal("yes").or(() => word.equal("y")).or(() => word.equal("true")).or(() => word.equal("1")).ifElse(
        () => East.value(some(true), OptionType(BooleanType)),
        () => word.equal("no").or(() => word.equal("n")).or(() => word.equal("false")).or(() => word.equal("0")).ifElse(
            () => East.value(some(false), OptionType(BooleanType)),
            () => East.value(none, OptionType(BooleanType)),
        ),
    );
});

/** Prints a boolean cell as Yes / No on the indexed work orders sheet. */
const printUrgent = East.function([BooleanType], StringType, (_$, flag) => flag.ifElse(() => "Yes", () => "No"));

export const sheetRecordIndexes = example({
    keywords: ["Sheet", "Slice.bindRecords", "rows", "Data.bindPaged", "Record", "Record.bind", "record", "indexes", "lens", "saved views", "RecordView", "paging", "primary key", "filter", "action", "enum", "set", "quantity", "boolean", "custom", "date"],
    description: "50,000 work orders in the record's order, editable across cell kinds — an action column (with a form case), a closed-set enum, a boolean, a formatted quantity, a set of tags, an integer and a date — the rail's rows source narrowing them through maintained record indexes and the sheet drawing the narrowing over them as the lens, a filtered spreadsheet: only the rows it keeps, one after another, each at its row number. Choose Ready and Scheduled together, then a Due range: e3 places their rows from the indexes alone, and the sheet reads only the segments near the view. Save retains original keys and hidden drafts; saved tabs retain every source's narrowing.",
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
            const statuses = $.const([
                { key: "Ready", tone: variant("neutral", null) },
                { key: "Scheduled", tone: variant("info", null) },
                { key: "Done", tone: variant("success", null) },
            ], ArrayType(IndexedStatus));
            const tagNames = $.const(["Production", "Dispatch", "Quality", "Rush"], ArrayType(StringType));
            return <Box width="100%" height="760px">
                <Sheet name="sheetRecordIndexes" slice={{ slice }} views={views}
                    registers={{
                        statuses: Sheet.register.members(statuses, { kind: "status", key: (s) => s.key, label: (s) => s.key, tone: (s) => some(s.tone) }),
                        tags: Sheet.register.members(tagNames, { kind: "tag", key: (t) => t, label: (t) => t }),
                    }}
                    columns={{
                        reference: Sheet.column.text(IndexedWork, { header: "Reference", width: "136px" }),
                        job: Sheet.column.text(IndexedWork, { header: "Job", width: "180px" }),
                        status: Sheet.column.enum(IndexedWork, "statuses", { header: "Status", width: "120px" }),
                        due: Sheet.column.date(IndexedWork, { header: "Due", width: "144px" }),
                        quantity: Sheet.column.integer(IndexedWork, { header: "Quantity", width: "112px" }),
                        hours: Sheet.column.quantity(IndexedWork, { header: "Hours", width: "104px", unit: "h", format: Format.Number({ minimumFractionDigits: 1n, maximumFractionDigits: 1n }) }),
                        urgent: Sheet.column.custom(IndexedWork, { header: "Urgent", width: "84px", accepts: "yes or no", parse: parseUrgent, print: printUrgent }),
                        labels: Sheet.column.set(IndexedWork, "tags", { header: "Tags", width: "196px", members: [{ kind: "tag", identified: true }] }),
                        action: Sheet.column.action(IndexedWork, IndexedWorkAction, {
                            header: "Action", width: "264px",
                            name: (w) => w.reference,
                            title: (w) => w.job,
                            start: ["started", "flagged"],
                            cases: {
                                started: {
                                    label: "Start", state: "Started", tone: "info", icon: "play",
                                    next: ["completed", "flagged"],
                                    updates: () => ({ row: Sheet.patch(IndexedWork, { status: "Scheduled" }) }),
                                },
                                completed: {
                                    label: "Complete", state: "Completed", tone: "success", icon: "check",
                                    updates: () => ({ row: Sheet.patch(IndexedWork, { status: "Done" }) }),
                                },
                                flagged: {
                                    label: "Flag", state: "Flagged", tone: "warning", icon: "flag",
                                    next: ["started", "completed"],
                                    take: Sheet.action.form({ fields: { note: Sheet.field.text({ label: "Note", placeholder: "What needs attention" }) } }),
                                    summary: (f) => f.note,
                                },
                            },
                        }),
                    }}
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

/**
 * The state machine on a batch step's action column: start, complete, or hold
 * with a reason (the form case).
 */
export const IndexedBatchStepAction = VariantType({
    started: NullType,
    completed: NullType,
    held: StructType({ reason: StringType }),
});

/** One operation line held inside a batch's `steps` array. */
export const IndexedBatchStep = StructType({
    op: StringType,
    step: StringType,
    hours: FloatType,
    due: DateTimeType,
    action: OptionType(IndexedBatchStepAction),
});

/**
 * A production batch whose lines live in its `steps` array field, keyed by its
 * reference and indexed for scoped narrowing across many segments.
 */
export const IndexedBatch = StructType({
    reference: StringType,
    name: StringType,
    site: StringType,
    status: StringType,
    due: DateTimeType,
    steps: ArrayType(IndexedBatchStep),
});
const Batches = DictType(StringType, IndexedBatch);

/** Generates `count` production batches (each holding 3 to 5 steps) across two sites and three statuses. */
const generateBatches = East.function([IntegerType], Batches, ($, count) => {
    const rows = $.let(new Map(), Batches);
    const sites = $.const(["North", "South"], ArrayType(StringType));
    const statuses = $.const(["Active", "Active", "Scheduled", "Done"], ArrayType(StringType));
    const stepNames = $.const(["Cut panels", "Edge band", "Drill", "Inspect", "Pack"], ArrayType(StringType));
    const opCodes = $.const(["OP-10", "OP-20", "OP-30", "OP-40", "OP-50"], ArrayType(StringType));
    const titles = $.const(["Cabinet run", "Door batch", "Frame set", "Drawer pack"], ArrayType(StringType));
    const start = $.const(new Date("2026-10-01T00:00:00Z"));
    const i = $.let(0n);
    $.while(i.less(count), ($) => {
        const reference = $.const(East.str`BAT-${i.add(10000n)}`);
        const site = $.const(sites.get(i.remainder(2n)));
        const status = $.const(statuses.get(i.divide(2n).remainder(4n)));
        const due = $.const(start.addMilliseconds(i.multiply(19n).remainder(90n).multiply(86400000n)));
        const stepCount = $.const(i.remainder(3n).add(3n));
        const steps = $.let([], ArrayType(IndexedBatchStep));
        const j = $.let(0n);
        const siteIndex = $.const(i.divide(2n));
        $.while(j.less(stepCount), ($2) => {
            const action = $2.const(
                status.equal("Done").ifElse(
                    () => East.value(some(variant("completed", null)), OptionType(IndexedBatchStepAction)),
                    () => j.equal(0n).and(() => siteIndex.remainder(8n).equal(0n)).ifElse(
                        () => East.value(some(variant("completed", null)), OptionType(IndexedBatchStepAction)),
                        () => j.equal(0n).and(() => siteIndex.remainder(8n).equal(1n)).ifElse(
                            () => East.value(some(variant("started", null)), OptionType(IndexedBatchStepAction)),
                            () => j.equal(0n).and(() => siteIndex.remainder(8n).equal(4n)).ifElse(
                                () => East.value(some(variant("held", { reason: "Awaiting tooling" })), OptionType(IndexedBatchStepAction)),
                                () => East.value(none, OptionType(IndexedBatchStepAction)),
                            ),
                        ),
                    ),
                ),
                OptionType(IndexedBatchStepAction),
            );
            $2(steps.pushLast({
                op: opCodes.get(j),
                step: stepNames.get(j),
                hours: i.add(j).remainder(10n).add(1n).toFloat().multiply(0.5),
                due: due.addMilliseconds(j.multiply(86400000n)),
                action,
            }));
            $2.assign(j, j.add(1n));
        });
        $(rows.insert(reference, {
            reference,
            name: East.str`${titles.get(i.remainder(4n))} ${i.add(1n)}`,
            site,
            status,
            due,
            steps,
        }));
        $.assign(i, i.add(1n));
    });
    return rows;
});

/**
 * 12,000 production batches (~48,000 step lines) spanning many record segments,
 * indexed under `site` for scoped narrowing without ever reading the record whole.
 */
export const indexedBatches = e3.record("indexed_batches", Batches, {
    initial: () => East.compile(generateBatches, [])(12000n),
    indexes: (index) => ({
        by_site: index.on(["site"]),
        by_site_status: index.on(["site", "status"]),
        by_site_status_due: index.on(["site", "status", "due"]),
        by_site_due: index.on(["site", "due"]),
        by_site_name: index.on(["site", "name"]),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

export const sheetRecordNestedIndexes = example({
    keywords: ["Sheet", "Sheet.group", "sub", "action", "Slice.bindRecords", "scope", "initial", "Data.bindPaged", "Record", "Record.bind", "record", "indexes", "lens", "nested", "segments", "editable"],
    description: "12,000 production batches (~48,000 step lines spanning many record segments) drawn as an editable grouped Sheet (`Sheet.group` with a group `sub` and a line action column) behind a rail (`Slice.bindRecords` with a `scope` to the North site and `initial` narrowed to Active batches), reading only the segments near the view.",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{($) => {
            const record = $.let(Record.bind(indexedBatches));
            const slice = $.let(Slice.bindRecords("ex.sheetRecordNestedIndexes", {
                rows: {
                    source: Data.bindPaged(indexedBatches, { indexes: ["by_site", "by_site_status", "by_site_status_due", "by_site_due", "by_site_name"] }),
                    label: "Batches",
                    scope: { site: ["North"] },
                    fields: {
                        status: { label: "Status", hints: ["Active", "Scheduled", "Done"] },
                        due: { label: "Due" },
                        name: { label: "Batch" },
                    },
                    range: "due",
                    search: ["name"],
                    initial: { status: ["Active"] },
                },
            }, {
                presets: [
                    { id: "active", name: "Active", where: { rows: { status: ["Active"] } } },
                    { id: "scheduled", name: "Scheduled", where: { rows: { status: ["Scheduled"] } } },
                ],
            }));
            const views = $.let(State.bind([ArrayType(Sheet.Types.RecordView)], "ex.sheetRecordNestedIndexes.views", []));
            const statuses = $.const([
                { key: "Active", tone: variant("info", null) },
                { key: "Scheduled", tone: variant("warning", null) },
                { key: "Done", tone: variant("success", null) },
            ], ArrayType(IndexedStatus));
            const stepFinished = $.const(East.function([IndexedBatchStep], BooleanType, (_$2, step) =>
                step.action.match({ some: (_$3, a) => a.hasTag("completed") }, () => false)));
            return <Box width="100%" height="760px">
                <Sheet
                    name="sheetRecordNestedIndexes"
                    slice={{ slice }}
                    views={views}
                    record={record}
                    edits={{ insertRows: false, insertGroups: false }}
                    group={Sheet.group(IndexedBatch, "steps", {
                        title: "name",
                        sub: (b) => East.str`${b.reference} · ${b.site}`,
                        noun: { singular: "batch", plural: "batches" },
                        cells: { action: Sheet.group.cell.enum(IndexedBatch, "statuses", "status", { editable: false }) },
                    })}
                    registers={{
                        statuses: Sheet.register.members(statuses, { kind: "status", key: (s) => s.key, label: (s) => s.key, tone: (s) => some(s.tone) }),
                    }}
                    columns={{
                        op: Sheet.column.text(IndexedBatchStep, { header: "Op", width: "76px", editable: false }),
                        step: Sheet.column.text(IndexedBatchStep, { header: "Step", width: "172px" }),
                        hours: Sheet.column.quantity(IndexedBatchStep, { header: "Hours", width: "96px", unit: "h", format: Format.Number({ minimumFractionDigits: 1n, maximumFractionDigits: 1n }) }),
                        due: Sheet.column.date(IndexedBatchStep, { header: "Due", width: "136px" }),
                        action: Sheet.column.action(IndexedBatchStep, IndexedBatchStepAction, {
                            header: "Action", width: "264px",
                            name: (s) => s.op,
                            title: (s) => s.step,
                            start: ["started", "held"],
                            // Each step waits for the previous step in the same batch to finish.
                            blocked: (ctx) => ctx.index.equal(0n).ifElse(() => East.value(none, OptionType(StringType)), () =>
                                ctx.rows.get(ctx.index.subtract(1n)).match({
                                    some: (_$2, before) => stepFinished(before).ifElse(
                                        () => East.value(none, OptionType(StringType)),
                                        () => East.value(some(East.str`waits for ${before.op}`), OptionType(StringType)),
                                    ),
                                }, () => East.value(some("waits for the step before"), OptionType(StringType)))),
                            cases: {
                                started: {
                                    label: "Start", state: "Started", tone: "info", icon: "play",
                                    next: ["completed", "held"],
                                    updates: () => ({ group: Sheet.patch(IndexedBatch, { status: "Active" }) }),
                                },
                                completed: {
                                    label: "Complete", state: "Completed", tone: "success", icon: "check",
                                    updates: (_v, ctx) => ({
                                        group: Sheet.patch(IndexedBatch, {
                                            status: ctx.rows.every((_$2, r, idx) =>
                                                idx.equal(ctx.index).or(() => r.match({ some: (_$3, s) => stepFinished(s) }, () => false)))
                                                .ifElse(() => "Done", () => "Active"),
                                        }),
                                    }),
                                },
                                held: {
                                    label: "Hold", state: "Held", tone: "warning", icon: "pause",
                                    next: ["started"],
                                    take: Sheet.action.form({ fields: { reason: Sheet.field.text({ label: "Reason", placeholder: "Why this step is held" }) } }),
                                    summary: (h) => h.reason,
                                    updates: () => ({ group: Sheet.patch(IndexedBatch, { status: "Scheduled" }) }),
                                },
                            },
                        }),
                    }}
                />
            </Box>;
        }}</Reactive>
    )),
    inputs: [],
});
