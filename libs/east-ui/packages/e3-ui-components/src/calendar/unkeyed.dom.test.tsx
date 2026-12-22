/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A Calendar whose events' keys only the app can make, and that gives no rule
 * for one (east-workspace#2063): its events move, and a copy of one is refused
 * in the shared words for a key nothing can make — on e3 itself, over jobs
 * keyed by a struct.
 */

import { expect, test } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import { DateTimeType, DictType, East, IntegerType, SortedMap, StringType, StructType, compareFor } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Calendar, Record } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import "./index.js";

const JobKey = StructType({ press: StringType, seq: IntegerType });
const Job = StructType({ title: StringType, start: DateTimeType, end: DateTimeType });
const at = (hour: number) => new Date(Date.UTC(2026, 9, 5, hour));
const jobs = e3.record("calendar_unkeyed_jobs", DictType(JobKey, Job), {
    initial: new SortedMap([[{ press: "p1", seq: 1n }, { title: "Proof", start: at(8), end: at(10) }]], compareFor(JobKey)),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
const h = e3Harness({ "calendar/unkeyed": { jobs } }, { main: "data-calendar-main" });

const surface: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const record = $.let(Record.bind(jobs));
    return Calendar({
        id: "unkeyed", inspector: true, view: { period: "week", date: at(0) }, now: at(7),
        events: { job: Calendar.events(record, { name: "Job", icon: "industry", title: "title", start: "start", end: "end" }) },
    });
}))) };

test("a copy of an event whose key nothing can make is refused in plain words, and adds nothing", async () => {
    const { container: c } = await h.mount(surface);
    await settle();
    await act(async () => { fireEvent.click(c.querySelector("[data-calendar-event]")!); });
    await settle();
    await act(async () => { fireEvent.click(within(slot(c, "end")).getByRole("button", { name: "Duplicate" })); });
    await settle();
    expect(c.querySelector('[role="alert"]')?.textContent).toBe("No key can be made for this job");
    expect(c.querySelectorAll("[data-calendar-event]")).toHaveLength(1);
});
