/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A Calendar of jobs from several systems (`e3.recordComposite`,
 * east-workspace#2079): the jobs `recordBindSources` declares, each loaded one
 * naming its source beside its time.
 */

import { East, example, variant } from "@elaraai/east";
import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Calendar, Data, Record } from "@elaraai/e3-ui";
import { sourcedJobs, sourcedPresses } from "../bind/record/record-sources.examples.js";

export const calendarSources = example({
    keywords: ["Calendar", "Calendar.events", "Record.bind", "sources", "source tag", "label", "icon", "e3.recordComposite", "composite", "loaded event", "read only", "locked", "origin", "backlog"],
    description: "A Calendar over a composite record: each loaded job names the system it came from beside its time — a label, a longer one trimmed to fit, an icon — in every layout, and neither drags nor deletes, saying why under it where that is tried; the works' own jobs draw no tag and are moved, resized and saved",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const jobs = $.let(Record.bind(sourcedJobs, {
                sources: {
                    erp: variant("label", "ERP"),
                    harbour_finishing_partner: variant("label", "Harbour Finishing"),
                    courier: variant("icon", { prefix: "fas", name: "truck" }),
                },
            }));
            const presses = $.let(Data.bind(sourcedPresses));
            return (
                <Box height="720px" width="100%">
                    <Calendar
                        id="calendarSources"
                        inspector
                        view={{ layout: "calendar", period: "week", date: new Date("2026-10-05T00:00:00Z") }}
                        now={new Date("2026-10-05T09:00:00Z")}
                        events={{ job: Calendar.events(jobs, {
                            name: "Job", icon: "print", title: "title", start: "start", end: "end",
                            resource: { field: "press", of: "presses" },
                            backlog: { duration: () => variant("hours", 4) },
                        }) }}
                        resources={{ presses: Calendar.resources(presses.read(), { name: "Presses", icon: "gears", label: row => row.name }) }}
                        library={[Calendar.library.backlog()]}
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
