/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * Over a struct's fields, a mark that says which field it marks
 * (east-workspace#1844): a print works' jobs, each with the hours planned on
 * it and the hours it took, one struct field drawn as two columns. A `mark`
 * that declares the struct field's name after the field is asked for each
 * column apart. So a job's planned hours lock once the hours it took are in,
 * the hours it took say where they ran over the plan, and neither mark lands
 * on the other's cell.
 */

import { DateTimeType, DictType, East, FloatType, OptionType, StringType, StructType, example, none, some, variant } from "@elaraai/east";
import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A job's hours: those planned, and those it took once it has run. */
export const Hours = StructType({ planned: FloatType, actual: OptionType(FloatType) });

/** A job: its title, and its hours. */
export const Job = StructType({ title: StringType, hours: Hours });

/** The jobs. The brochure is still to run; the catalogue ran over its plan, and the posters under theirs. */
export const recordFieldMarksJobs = e3.record("record_field_marks_jobs", DictType(StringType, Job), {
    initial: new Map([
        ["J-101", { title: "Brochure", hours: { planned: 6.0, actual: none } }],
        ["J-102", { title: "Catalogue", hours: { planned: 8.0, actual: some(9.5) } }],
        ["J-103", { title: "Posters", hours: { planned: 4.0, actual: some(3.5) } }],
    ]),
    mutations: (mutation) => ({
        // The jobs' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

/**
 * A job's hours cell, handed the name of the struct's field it is asked about: the planned hours lock once the hours
 * the job took are in, and the hours it took say where they ran over the plan.
 */
export const hoursMark = East.function([Hours, StringType, DateTimeType], OptionType(Record.Types.Mark), ($, hours, field, _day) => {
    $.match(hours.actual, {
        some: ($2, actual) => {
            $2.if(field.equal("planned"), ($3) => { $3.return(some(variant("lock", "Recorded"))); });
            $2.if(field.equal("actual").and(() => actual.greater(hours.planned)), ($3) => { $3.return(some(variant("note", "Over plan"))); });
        },
    });
    return none;
});

export const recordFieldMarks = example({
    keywords: ["Record", "columns from data", "each", "struct", "fields", "mark", "per field", "which field", "the field's name", "lock", "note",
        "Record.Types.Mark", "Record.column.quantity", "#1844"],
    description: "Over a struct's fields, a `mark` that says which field it marks: it declares the struct field's name after the field — `(field, name, day)`, the name a String as `each` names it — and is asked for each column apart. A print works' jobs, each with its hours as one struct field of the hours planned and the hours it took, a column each, read and written by the defaults. The planned hours lock once the hours the job took are in, and the hours it took say where they ran over the plan; each mark is drawn on its own column and no other. A `mark` of `(field, day)` answers once, and its answer is drawn on every column of the family",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const jobs = $.let(Record.bind(recordFieldMarksJobs));
            return (
                <Box height="320px">
                    <Record
                        record={jobs}
                        title="Jobs"
                        noun={{ singular: "job", plural: "jobs" }}
                        columns={{
                            title: Record.column.title(Job, { header: "Job", width: "176px" }),
                            // One struct field, a column for each of its two fields, read and written by the defaults; its mark
                            // takes the struct field's name, second, and answers for that column alone.
                            hours: Record.column.quantity(Job, { each: { planned: "Planned", actual: "Actual" }, unit: "hrs", width: "176px", mark: hoursMark }),
                        }}
                        name="recordFieldMarks"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
