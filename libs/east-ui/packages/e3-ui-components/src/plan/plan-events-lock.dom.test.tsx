/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock on a Plan's events (east-workspace#2063), over a composite record
 * of jobs on e3 itself, read whole and a window at a time: an event loads
 * write says why it is locked, and takes no gesture — its form, a drag, a
 * Delete, a bulk Delete — each saying why.
 */

import { describe, test } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { East } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import { layOut } from "@elaraai/east-ui-components/testing";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import { LOCK_JOB_TITLE, LockPress, heldLocked, lockFeed, lockHour, lockJobs, lockPresses, type Whose } from "../shared/lock.test-utils.js";
import { PLOT_LEFT, dragTo } from "./plan-move.test-utils.js";
import "./index.js";

const h = e3Harness({ "plan/events-lock": { lockFeed, lockJobs, lockPresses } }, { measure: false });

const surface = (windowed: boolean): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(lockJobs));
        const presses = $.let(Data.bind(lockPresses));
        const job = { source: Data.bindPaged(lockJobs, { indexes: ["by_time"] }), fields: { start: { label: "Dates" } }, range: "start" } as const;
        const slice = windowed ? $.let(Slice.bindRecords("plan-events-lock", { jobs: job })) : undefined;
        return Plan({
            ...(slice === undefined ? {} : { slice: { slice } }),
            id: "events-lock", axis: Plan.axis({ window: { min: lockHour(0), max: lockHour(24) }, resolution: "hour", resolutions: ["hour", "day"] }),
            data: presses, inspector: true,
            series: [Plan.series.resources(LockPress, { key: "presses", title: "Presses", label: (press) => press.name })],
            events: { jobs: Schedule.events(jobs, {
                name: "Job", icon: "gears", fields: { note: Schedule.field.text({ label: "Note" }) }, title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" },
                ...(windowed ? { entries: Data.bindPaged(lockJobs) } : {}),
            }) },
        });
    }))),
});

const event = (c: HTMLElement, whose: Whose) => [...c.querySelectorAll<HTMLElement>("[data-run]")].find((run) => run.textContent?.includes(LOCK_JOB_TITLE[whose]))!;
/** How wide an hour of the day is drawn here, in px. */
const HOUR_PX = 24;
const xOf = (hour: number) => PLOT_LEFT + hour * HOUR_PX;
/** Gives the press's row the box a page would: the whole day across it. */
function layOutPlots(c: HTMLElement) {
    layOut(new Map([...c.querySelectorAll<HTMLElement>("[data-plan-plot]")].map((plot, i) => [plot, { left: PLOT_LEFT, top: i * 40, width: 24 * HOUR_PX, height: 32 }])));
}
async function select(c: HTMLElement, whose: Whose) {
    await act(async () => { fireEvent.click(event(c, whose)); });
    await settle();
}

describe("a Plan's events of a source loads write", () => {
    for (const windowed of [false, true]) test(`say they are locked and take no gesture, each saying why; one's own take every one — read ${windowed ? "a window at a time" : "whole"}`, async () => {
        const { container: c } = await h.mount(surface(windowed), { storageKey: `plan-events-lock-${windowed}` });
        await settle();
        const end = () => slot(c, "end");
        await heldLocked({
            container: c, mark: (whose) => event(c, whose),
            gestures: {
                edit: async (whose) => {
                    await select(c, whose);
                    if (end().querySelector<HTMLFieldSetElement>("fieldset[data-inspector-edits]")!.disabled) return end().querySelector("[data-inspector-locked]")?.textContent ?? "";
                    const user = userEvent.setup();
                    const note = within(end().querySelector<HTMLElement>('[data-inspector-fields="form"] [data-field="note"]')!).getByRole("textbox");
                    await user.clear(note);
                    await user.type(note, "Checked{Enter}");
                    return "";
                },
                // At rest it says why, and is never picked up: one's own has nothing to say.
                drag: async (whose) => {
                    const el = event(c, whose);
                    layOutPlots(c);
                    const from = whose === "loaded" ? 9 : 12;
                    await dragTo(el, { x: xOf(from), y: 16 }, { x: xOf(from + 3), y: 16 });
                    return event(c, whose).getAttribute("data-plan-note") ?? "";
                },
                delete: async (whose) => {
                    await select(c, whose);
                    await act(async () => { fireEvent.keyDown(event(c, whose), { key: "Delete" }); });
                    await settle();
                    return end().querySelector("[data-inspector-locked]")?.textContent ?? "";
                },
            },
        });
    });
});
