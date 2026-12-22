/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A print works' jobs from several systems in one record (`e3.recordComposite`,
 * east-workspace#2079): three sources loads write, and the works' own, which is
 * edited here. `Record.bind`'s `sources` says how a loaded row names its source
 * — a short label, an icon, or, left out, the source's own name trimmed to fit
 * — and every builder that draws the row draws that tag on it. The Calendar's,
 * the Plan's and the Record's examples draw these jobs too.
 */

import { DateTimeType, DictType, East, FloatType, OptionType, StringType, StructType, example, none, some, variant } from "@elaraai/east";
import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Record, Sheet } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A job: what it prints, who for, on which press and when — no times while it waits to be scheduled — and its sheets. */
export const SourcedJob = StructType({
    title: StringType, customer: StringType, press: OptionType(StringType), start: OptionType(DateTimeType), end: OptionType(DateTimeType), sheets: FloatType,
});
/** One source's jobs, keyed by its own codes. */
const SourcedJobRows = DictType(StringType, SourcedJob);

/** A press the jobs run on. */
export const SourcedPress = StructType({ name: StringType });

/** The presses. */
export const sourcedPresses = e3.record("sourced_presses", DictType(StringType, SourcedPress), {
    initial: new Map([["p1", { name: "Press 1" }], ["p2", { name: "Press 2" }], ["p3", { name: "Press 3" }]]),
});

/** The jobs the works' order system sends. */
export const sourcedJobsErp = e3.input("sourced_jobs_erp", SourcedJobRows, variant("value", new Map([
    ["SO-118", { title: "Spring catalogue", customer: "Alder & Finch", press: some("p1"), start: some(new Date("2026-10-05T07:00:00Z")), end: some(new Date("2026-10-05T12:00:00Z")), sheets: 40000.0 }],
    ["SO-121", { title: "Annual report", customer: "Harbour Arts Society", press: some("p2"), start: some(new Date("2026-10-06T08:00:00Z")), end: some(new Date("2026-10-06T14:00:00Z")), sheets: 36000.0 }],
    ["SO-124", { title: "Season programme with a gatefold cover", customer: "Heathfield Theatre", press: some("p1"), start: some(new Date("2026-10-07T07:00:00Z")), end: some(new Date("2026-10-07T11:00:00Z")), sheets: 24000.0 }],
    ["SO-130", { title: "Guide reprint", customer: "Driftwood Museum", press: some("p3"), start: none, end: none, sheets: 12000.0 }],
])));

/** The jobs a finishing partner books on the works' presses. */
export const sourcedJobsPartner = e3.input("sourced_jobs_partner", SourcedJobRows, variant("value", new Map([
    ["77", { title: "Foil covers", customer: "Copperleaf Cafe", press: some("p2"), start: some(new Date("2026-10-05T08:00:00Z")), end: some(new Date("2026-10-05T12:00:00Z")), sheets: 8000.0 }],
    ["81", { title: "Folded maps", customer: "Kestrel Cycling Club", press: some("p3"), start: some(new Date("2026-10-07T09:00:00Z")), end: some(new Date("2026-10-07T15:00:00Z")), sheets: 30000.0 }],
])));

/** The collections the courier has booked, each an hour or less at a press. */
export const sourcedJobsCourier = e3.input("sourced_jobs_courier", SourcedJobRows, variant("value", new Map([
    ["R-1", { title: "Flyer pickup", customer: "Orchard Street Market", press: some("p3"), start: some(new Date("2026-10-05T13:00:00Z")), end: some(new Date("2026-10-05T14:00:00Z")), sheets: 0.0 }],
    ["R-2", { title: "Poster pickup", customer: "Foxglove Gardens", press: some("p1"), start: some(new Date("2026-10-06T10:00:00Z")), end: some(new Date("2026-10-06T10:30:00Z")), sheets: 0.0 }],
])));

/** The works' jobs, one record: what three systems load, read only here, beside the jobs the works plans itself. */
export const sourcedJobs = e3.recordComposite("sourced_jobs", SourcedJob, {
    sources: (source) => ({
        erp: source.loadDiff(StringType, sourcedJobsErp, East.function([SourcedJobRows], SourcedJobRows, (_$, rows) => rows)),
        harbour_finishing_partner: source.loadDiff(StringType, sourcedJobsPartner, East.function([SourcedJobRows], SourcedJobRows, (_$, rows) => rows)),
        courier: source.loadDiff(StringType, sourcedJobsCourier, East.function([SourcedJobRows], SourcedJobRows, (_$, rows) => rows)),
        works: source.mutations(StringType),
    }),
    initial: {
        works: new Map([
            ["J-1", { title: "Trail maps", customer: "Kestrel Cycling Club", press: some("p3"), start: some(new Date("2026-10-05T07:00:00Z")), end: some(new Date("2026-10-05T11:00:00Z")), sheets: 18000.0 }],
            ["J-2", { title: "Loyalty cards", customer: "Copperleaf Cafe", press: some("p1"), start: some(new Date("2026-10-06T12:00:00Z")), end: some(new Date("2026-10-06T16:00:00Z")), sheets: 9000.0 }],
            ["J-3", { title: "Wall calendars", customer: "Foxglove Gardens", press: some("p2"), start: none, end: none, sheets: 50000.0 }],
        ]),
    },
    indexes: (index) => ({
        sourced_jobs_by_time: index.interval({ from: "start", to: "end" }),
    }),
    mutations: (mutation) => ({
        // The works' own jobs' patch door: every builder's Save commits through it.
        patch: mutation.patch(),
    }),
});

export const recordBindSources = example({
    keywords: ["Record.bind", "sources", "source tag", "label", "icon", "e3.recordComposite", "recordComposite", "composite", "source.loadDiff", "source.mutations", "loaded row", "read only", "locked", "origin", "Sheet"],
    description: "Record.bind over a composite record, saying how a loaded row names its source: the order system's by a short label (`variant(\"label\", \"ERP\")`), the courier's by an icon (`variant(\"icon\", …)`), and the finishing partner's, given none, by the source's own name trimmed to fit. Each loaded job draws its tag and takes no edit — typing on one says why under the cell — while the works' own jobs draw none and are edited as in any Sheet",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const jobs = $.let(Record.bind(sourcedJobs, {
                sources: { erp: variant("label", "ERP"), courier: variant("icon", { prefix: "fas", name: "truck" }) },
            }));
            return (
                <Box height="480px">
                    <Sheet
                        name="recordBindSources"
                        record={jobs}
                        inspector
                        columns={{
                            title:    Sheet.column.text(SourcedJob, { header: "Job", width: "260px" }),
                            customer: Sheet.column.text(SourcedJob, { header: "Customer", width: "200px" }),
                            start:    Sheet.column.date(SourcedJob, { header: "Start", width: "96px" }),
                            sheets:   Sheet.column.quantity(SourcedJob, { header: "Sheets", width: "104px" }),
                        }}
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
