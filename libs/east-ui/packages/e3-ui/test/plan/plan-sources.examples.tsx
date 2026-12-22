/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A Plan of jobs from several systems (`e3.recordComposite`,
 * east-workspace#2079): the jobs `recordBindSources` declares, as bars on
 * their presses, each loaded one naming its source at its bar's end.
 */

import { East, example, variant } from "@elaraai/east";
import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Plan, Record, Schedule } from "@elaraai/e3-ui";
import { SourcedPress, sourcedJobs, sourcedPresses } from "../bind/record/record-sources.examples.js";

export const planSources = example({
    keywords: ["Plan", "Schedule.events", "Plan.series.resources", "Record.bind", "sources", "source tag", "label", "icon", "e3.recordComposite", "composite", "loaded bar", "read only", "locked", "origin", "backlog"],
    description: "A Plan over a composite record: each loaded job names the system it came from at the end of its bar — a label, a longer one trimmed to fit, an icon — and neither drags nor deletes, saying why under it where that is tried; the works' own jobs draw no tag and are moved, resized and saved",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const jobs = $.let(Record.bind(sourcedJobs, {
                sources: {
                    erp: variant("label", "ERP"),
                    harbour_finishing_partner: variant("label", "Harbour Finishing"),
                    courier: variant("icon", { prefix: "fas", name: "truck" }),
                },
            }));
            const presses = $.let(Record.bind(sourcedPresses, []));
            const axis = $.let(Plan.axis({
                window: { min: new Date("2026-10-05T06:00:00Z"), max: new Date("2026-10-05T18:00:00Z") },
                resolution: "hour", now: new Date("2026-10-05T09:00:00Z"),
            }));
            return (
                <Box height="480px">
                    <Plan
                        id="planSources"
                        axis={axis}
                        data={presses.read()}
                        series={[Plan.series.resources(SourcedPress, { key: "presses", title: "Presses", icon: "print", label: p => p.name })]}
                        events={{ job: Schedule.events(jobs, {
                            name: "Job", icon: "file-lines", title: "title", start: "start", end: "end",
                            resource: { field: "press", of: "presses" },
                            backlog: { duration: () => variant("hours", 4) },
                        }) }}
                        library={[Plan.library.backlog()]}
                        inspector
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
