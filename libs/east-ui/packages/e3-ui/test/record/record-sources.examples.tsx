/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A Record over jobs from several systems (`e3.recordComposite`,
 * east-workspace#2079): the jobs `recordBindSources` declares, each loaded one
 * naming its source at the end of its title.
 */

import { East, example, variant } from "@elaraai/east";
import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Record } from "@elaraai/e3-ui";
import { SourcedJob, sourcedJobs } from "../bind/record/record-sources.examples.js";

export const recordSources = example({
    keywords: ["Record", "Record.bind", "sources", "source tag", "label", "icon", "e3.recordComposite", "composite", "loaded row", "read only", "locked", "origin"],
    description: "A Record over a composite record: each loaded job names the system it came from at the end of its title — a label, a longer one trimmed to fit, an icon — and takes no edit, its Details saying why; the works' own jobs draw no tag and are edited and saved",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const jobs = $.let(Record.bind(sourcedJobs, {
                sources: {
                    erp: variant("label", "ERP"),
                    harbour_finishing_partner: variant("label", "Harbour Finishing"),
                    courier: variant("icon", { prefix: "fas", name: "truck" }),
                },
            }));
            return (
                <Box height="480px">
                    <Record
                        name="recordSources"
                        record={jobs}
                        title="Jobs"
                        noun={{ singular: "job", plural: "jobs" }}
                        inspector
                        columns={{
                            title:    Record.column.title(SourcedJob, { header: "Job", width: "260px" }),
                            customer: Record.column.text(SourcedJob, { header: "Customer", width: "200px" }),
                            start:    Record.column.date(SourcedJob, { header: "Start", width: "104px" }),
                            sheets:   Record.column.quantity(SourcedJob, { header: "Sheets", width: "104px" }),
                        }}
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
