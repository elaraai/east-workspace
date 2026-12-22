/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock on a Calendar's events (east-workspace#2063), over a composite
 * record of jobs on e3 itself, read whole and a window at a time: an event
 * loads write is marked locked and takes no gesture, each saying why; and a new
 * event the app's `newKey` would key under the source loads write is refused
 * in the form that makes it, with the reason.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import { East, SetType, StringType, VariantType, some, variant } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Calendar, Data, Record } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import {
    LOADED_REASON, LOCK_JOB_KEY, LOCK_JOB_TITLE, heldLocked, lockFeed, lockHour, lockJobs, lockPresses, lockTemplates, type Whose,
} from "../shared/lock.test-utils.js";
import { eventKey } from "./model.js";
import "./index.js";

const h = e3Harness({ "calendar/lock": { lockFeed, lockJobs, lockPresses, lockTemplates } }, { main: "data-calendar-main" });

const KeyType = VariantType({ erp: StringType, own: StringType });
/** An app's rule that keys every new event under the source loads write. */
const intoLoaded = East.function([SetType(KeyType)], KeyType, (_$, _taken) => variant("erp", "N1"));

/** The jobs' Calendar, their week in view: read whole, or a window at a time through their time index. */
const surface = (windowed: boolean, newKey?: typeof intoLoaded): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(lockJobs));
        const presses = $.let(Data.bind(lockPresses));
        const templates = $.let(Data.bind(lockTemplates));
        const template = { source: Data.bindPaged(lockTemplates, { indexes: ["templates_by_group"] }), fields: { group: { label: "Group" } } };
        const slice = $.let(!windowed ? Slice.bindRecords("calendar-lock", { template }) : Slice.bindRecords("calendar-lock-windowed", {
            template, job: { source: Data.bindPaged(lockJobs, { indexes: ["by_time"] }), fields: { start: { label: "Dates" } }, range: "start" },
        }));
        return Calendar({
            id: "lock", inspector: true, slice: { slice }, view: { period: "week", date: lockHour(0) }, now: lockHour(7),
            resources: { presses: Calendar.resources(presses.read(), { name: "Presses", icon: "gears", label: (row) => row.name }) },
            events: { job: Calendar.events(jobs, {
                name: "Job", icon: "industry", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" },
                templates: Calendar.templates(templates.read(), {
                    source: "template", name: (row) => row.name, group: (row) => some(row.group), duration: () => variant("hours", 2), values: (row) => row.values,
                }),
                ...(windowed ? { entries: Data.bindPaged(lockJobs) } : {}),
                ...(newKey === undefined ? {} : { newKey }),
            }) },
            library: [Calendar.library.templates()],
        });
    }))),
});

/** A job's event on the board. */
const event = (c: HTMLElement, whose: Whose) => c.querySelector<HTMLElement>(`[data-calendar-event=${JSON.stringify(eventKey({ kind: "job", key: LOCK_JOB_KEY[whose] }))}]`)!;
/** Presses a key on an element and settles. */
async function key(at: HTMLElement, name: string) {
    await act(async () => { fireEvent.keyDown(at, { key: name }); });
    await settle();
}

describe("a Calendar's events of a source loads write", () => {
    for (const windowed of [false, true]) test(`say they are locked and take no gesture, each saying why; one's own take every one — read ${windowed ? "a window at a time" : "whole"}`, async () => {
        const { container: c } = await h.mount(surface(windowed), { storageKey: `calendar-lock-${windowed}` });
        await settle();
        const end = () => slot(c, "end");
        expect(event(c, "loaded").getAttribute("title")).toContain(LOADED_REASON);
        await heldLocked({
            container: c, mark: (whose) => event(c, whose), drags: (whose) => event(c, whose), atRow: ["delete"],
            gestures: {
                edit: async (whose) => {
                    await key(event(c, whose), "Enter");
                    const title = [...end().querySelectorAll<HTMLInputElement>("input")].find((input) => input.value === LOCK_JOB_TITLE[whose]);
                    if (title === undefined || title.readOnly || title.disabled) return end().textContent ?? "";
                    await act(async () => { fireEvent.change(title, { target: { value: "Renamed" } }); fireEvent.blur(title); });
                    return "";
                },
                delete: async (whose) => {
                    await key(event(c, whose), "Enter");
                    await key(event(c, whose), "Delete");
                    return c.querySelector('[role="alert"]')?.textContent ?? "";
                },
            },
        });
        // It is carried nowhere: nothing picks it up.
        expect([event(c, "loaded"), event(c, "own")].map((el) => el.hasAttribute("data-draggable"))).toEqual([false, true]);
    });

    test("a new event the app's rule keys under it is refused where it is made, with the reason", async () => {
        const { container: c } = await h.mount(surface(false, intoLoaded), { storageKey: "calendar-lock-create" });
        await settle();
        await act(async () => { fireEvent.click(within(slot(c, "start")).getByRole("button", { name: "Create" })); });
        await settle();
        const form = document.querySelector<HTMLElement>('[role="dialog"]')!;
        await act(async () => { fireEvent.click(within(form).getByRole("button", { name: "Create" })); });
        await settle();
        expect(c.querySelectorAll("[data-calendar-event]")).toHaveLength(2);
        expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe(LOADED_REASON);
    });
});
