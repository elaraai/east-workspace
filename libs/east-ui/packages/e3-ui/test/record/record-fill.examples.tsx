/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * The fill handle (east-workspace#1915): a print works' jobs for the week —
 * the press each runs on, its paper stock, the sheets ordered and the colours
 * printed, whether it is varnished, whether its proof is signed, when it is
 * due, where it stands and a note. A planner gives a run of jobs the same
 * press or stock by dragging the square on a cell's corner down over them,
 * and repeats a pattern of rows by dragging a range's. A job on press, or
 * printed, keeps its press and its stock — one function, given to both
 * columns' `mark`, locks them — and a fill passing over them leaves them as
 * they are, the status line saying so.
 */

import { ArrayType, BooleanType, DateTimeType, DictType, East, IntegerType, OptionType, StringType, StructType, example, none, some, variant } from "@elaraai/east";
import { Box, Reactive, StatusValueType, UIComponentType } from "@elaraai/east-ui";
import { Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A print job: its name, the press it runs on, its paper stock, the sheets ordered, the colours it prints, its varnish, its proof, when it is due, where it stands and a note. */
export const FillJob = StructType({
    name: StringType, press: StringType, stock: StringType, sheets: IntegerType, colours: IntegerType,
    varnish: BooleanType, proof: BooleanType, due: DateTimeType, status: StringType, notes: StringType,
});

/** The week's jobs. The event posters are on press and the shelf talkers printed: neither's press or stock takes a fill. */
export const recordFillJobs = e3.record("record_fill_jobs", DictType(StringType, FillJob), {
    initial: new Map([
        ["J-201", { name: "Annual report", press: "P1", stock: "c150", sheets: 2000n, colours: 4n, varnish: true, proof: true,
            due: new Date("2026-11-18T00:00:00Z"), status: "queued", notes: "" }],
        ["J-202", { name: "Spring catalogue", press: "P1", stock: "c150", sheets: 5000n, colours: 4n, varnish: true, proof: false,
            due: new Date("2026-11-19T00:00:00Z"), status: "queued", notes: "Waiting on artwork" }],
        ["J-203", { name: "Event posters", press: "P2", stock: "c250", sheets: 800n, colours: 4n, varnish: false, proof: true,
            due: new Date("2026-11-17T00:00:00Z"), status: "on-press", notes: "" }],
        ["J-204", { name: "Product leaflets", press: "P2", stock: "u120", sheets: 10000n, colours: 2n, varnish: false, proof: true,
            due: new Date("2026-11-20T00:00:00Z"), status: "queued", notes: "" }],
        ["J-205", { name: "Business cards", press: "P3", stock: "b350", sheets: 1200n, colours: 2n, varnish: true, proof: false,
            due: new Date("2026-11-20T00:00:00Z"), status: "queued", notes: "" }],
        ["J-206", { name: "Gift vouchers", press: "P3", stock: "b350", sheets: 600n, colours: 4n, varnish: true, proof: true,
            due: new Date("2026-11-21T00:00:00Z"), status: "queued", notes: "Numbered" }],
        ["J-207", { name: "Shelf talkers", press: "P4", stock: "c250", sheets: 1500n, colours: 1n, varnish: false, proof: true,
            due: new Date("2026-11-16T00:00:00Z"), status: "printed", notes: "" }],
        ["J-208", { name: "Trade show flyers", press: "P4", stock: "u120", sheets: 3000n, colours: 2n, varnish: false, proof: false,
            due: new Date("2026-11-23T00:00:00Z"), status: "queued", notes: "" }],
    ]),
    mutations: (mutation) => ({
        // The jobs' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

/**
 * A job's cells that stay as they are once it runs: locked while it is on press, and once it is printed. One function,
 * given to the `mark` of each column it holds.
 */
export const runningMark = East.function([FillJob, DateTimeType], OptionType(Record.Types.Mark), ($, job, _day) => {
    $.if(East.equal(job.status, "on-press"), ($2) => { $2.return(some(variant("lock", "On press"))); });
    $.if(East.equal(job.status, "printed"), ($2) => { $2.return(some(variant("lock", "Printed"))); });
    return none;
});

export const recordFill = example({
    keywords: ["Record", "fill handle", "fill down", "fill up", "drag to fill", "autofill", "copy down", "⌘D", "Ctrl+D", "range", "selection",
        "mark", "lock", "Record.Types.Mark", "Record.column.reference", "Record.column.boolean", "Record.column.toggle", "Record.column.enum", "#1915"],
    description: "The fill handle: a pressed cell keeps its ring and takes a small square on its bottom-right corner. Dragged down or up, the square draws a dashed box over the cells it passes and each shows the value coming, muted, in its own typeface — a reference's word, a number, a checkbox's box and tick, a toggle's chip in outline — and nothing is written until it is let go; Esc, or letting go over the source, cancels. Let go, the cells take the source's values as drafts, one Undo taking the fill back, the selection grown over them with the square on its new corner, and the status line says what was filled. A range is one ring round the whole of it, and dragged, its rows repeat in order. ⌘D (Ctrl+D) fills a range down from its first row, or a cell from the row above. A cell a column's `mark` locks keeps its value, and the status line says how many were left and why. No square on a phone or under a coarse pointer, on a Record that takes no edit, or while a cell is edited. A print works' jobs for the week: the press each runs on, its paper stock, the sheets ordered and the colours printed, its varnish, its proof, when it is due, where it stands and a note; one function, given to the `mark` of the press and the stock, locks them on a job that is on press or printed",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const jobs = $.let(Record.bind(recordFillJobs));
            const MemberType = StructType({ key: StringType, label: StringType });
            const presses = $.let([
                { key: "P1", label: "Press 1" },
                { key: "P2", label: "Press 2" },
                { key: "P3", label: "Press 3" },
                { key: "P4", label: "Press 4" },
            ], ArrayType(MemberType));
            const stocks = $.let([
                { key: "c150", label: "Coated 150" },
                { key: "c250", label: "Coated 250" },
                { key: "u120", label: "Uncoated 120" },
                { key: "b350", label: "Board 350" },
            ], ArrayType(MemberType));
            const StatusType = StructType({ key: StringType, label: StringType, tone: StatusValueType });
            const statuses = $.let([
                { key: "queued",   label: "Queued",   tone: variant("info", null) },
                { key: "on-press", label: "On press", tone: variant("warning", null) },
                { key: "printed",  label: "Printed",  tone: variant("success", null) },
            ], ArrayType(StatusType));
            return (
                <Box height="440px">
                    <Record
                        record={jobs}
                        title="Print jobs"
                        noun={{ singular: "job", plural: "jobs" }}
                        registers={{
                            presses:  Record.register.members(presses, { kind: "press", key: p => p.key, label: p => p.label }),
                            stocks:   Record.register.members(stocks, { kind: "stock", key: s => s.key, label: s => s.label }),
                            statuses: Record.register.members(statuses, { kind: "status", key: s => s.key, label: s => s.label, tone: s => some(s.tone) }),
                        }}
                        columns={{
                            name:    Record.column.title(FillJob, { header: "Job", width: "168px" }),
                            // The two columns a running job holds, locked by one mark: each wide enough for its value
                            // and the lock's word beside it.
                            press:   Record.column.reference(FillJob, "presses", { header: "Press", width: "144px", mark: runningMark }),
                            stock:   Record.column.reference(FillJob, "stocks", { header: "Stock", width: "184px", mark: runningMark }),
                            sheets:  Record.column.integer(FillJob, { header: "Sheets", width: "88px" }),
                            colours: Record.column.integer(FillJob, { header: "Colours", width: "80px" }),
                            varnish: Record.column.boolean(FillJob, { header: "Varnish", width: "76px" }),
                            proof:   Record.column.toggle(FillJob, { header: "Proof", width: "96px", on: "Signed", off: "Waiting" }),
                            due:     Record.column.date(FillJob, { header: "Due", width: "104px" }),
                            status:  Record.column.enum(FillJob, "statuses", { header: "Status", width: "120px" }),
                            notes:   Record.column.text(FillJob, { header: "Notes", width: "160px" }),
                        }}
                        name="recordFill"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
