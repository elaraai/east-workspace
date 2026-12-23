/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock on a Plan's events (east-workspace#2063), over a composite record
 * of jobs on e3 itself, read whole and a window at a time: an event loads
 * write says why it is locked, and takes no gesture — its form, a drag, a
 * Delete, a bulk Delete — each saying why. It says which source it came from by
 * its tag on its bar and in the inspector, and one the app's own rule locks has
 * none; the inspector draws no padlock for either (east-workspace#2079). A drag
 * or a Delete of one is refused at its bar. A copy the app would key as another
 * event is refused by that one's key inside its source, never as East prints it.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { East, SetType, some, variant } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import { layOut } from "@elaraai/east-ui-components/testing";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import { LOADED, LOADED_REASON, LOCK_JOB_TITLE, LockPress, heldLocked, lockFeed, lockHour, lockJobs, lockPresses, refusedAt, type Whose } from "../shared/lock.test-utils.js";
import { PLOT_LEFT, dragTo } from "./plan-move.test-utils.js";
import "./index.js";

const h = e3Harness({ "plan/events-lock": { lockFeed, lockJobs, lockPresses } }, { measure: false });

/** What the app's own rule says of the jobs it locks. */
const APP_REASON = "Signed off";

const JobKey = lockJobs.type.key;
/** An app's rule that keys every new job as the one of one's own is keyed already. */
const ontoOwn = East.function([SetType(JobKey)], JobKey, (_$, _taken) => variant("own", "O1"));

/** The jobs' Plan, read whole or a window at a time; `appLocked`, the app's own rule locks every job too; `keyed`, it keys every new one as {@link ontoOwn} does. */
const surface = (windowed: boolean, appLocked = false, keyed = false): Example => ({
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
                ...(appLocked ? { locked: () => some(APP_REASON) } : {}),
                ...(keyed ? { newKey: ontoOwn } : {}),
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
/** The icons drawn in an element, each by its name. */
const icons = (el: Element | null) => [...(el?.querySelectorAll("svg[data-icon]") ?? [])].map((icon) => icon.getAttribute("data-icon"));
async function select(c: HTMLElement, whose: Whose, shiftKey = false) {
    // The click a refused drag ends with, which selects nothing, is over first.
    await settle();
    await act(async () => { fireEvent.click(event(c, whose), { shiftKey }); });
    await settle();
}

describe("a Plan's events of a source loads write", () => {
    for (const windowed of [false, true]) test(`say they are locked and take no gesture, each saying why; one's own take every one — read ${windowed ? "a window at a time" : "whole"}`, async () => {
        const { container: c } = await h.mount(surface(windowed), { storageKey: `plan-events-lock-${windowed}` });
        await settle();
        const end = () => slot(c, "end");
        await heldLocked({
            container: c, mark: (whose) => event(c, whose), drags: (whose) => event(c, whose), atRow: ["delete"],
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

    test("the inspector says so in its neutral notice, and lists one by its kind's icon and its source's tag: a padlock in neither", async () => {
        const { container: c } = await h.mount(surface(false), { storageKey: "plan-events-lock-inspector" });
        await settle();
        const end = () => slot(c, "end");
        const said = () => end().querySelector("[data-inspector-locked]");
        await select(c, "loaded");
        expect([said()?.textContent, icons(said())]).toEqual([`${LOADED_REASON}It can't be moved, changed or deleted.`, []]);
        // With one's own: both are listed, and the notice counts the one left as it is.
        await select(c, "own", true);
        expect([said()?.textContent, icons(said())]).toEqual(["1 locked: left as they are", []]);
        const listed = [...end().querySelectorAll("[data-inspector-event]")];
        expect(listed.map((item) => [item.textContent?.includes(LOCK_JOB_TITLE.loaded), icons(item)])).toEqual([[true, ["gears"]], [false, ["gears"]]]);
        const tags = listed.map((item) => item.querySelector('[data-slot="sourceTag"]'));
        expect([tags[0]?.textContent, tags[0]?.getAttribute("title"), tags[1]]).toEqual([LOADED, LOADED_REASON, null]);
    });

    test("one the app's own rule locks is said the same way: the rule's reason in the neutral notice, its kind's icon in the list, no padlock and no tag", async () => {
        const { container: c } = await h.mount(surface(false, true), { storageKey: "plan-events-lock-app" });
        await settle();
        const end = () => slot(c, "end");
        const said = () => end().querySelector("[data-inspector-locked]");
        await select(c, "own");
        expect([said()?.textContent, icons(said())]).toEqual([`${APP_REASON}It can't be moved, changed or deleted.`, []]);
        // With one a load wrote: both are locked, each by its own rule, and only the loaded one names a source.
        await select(c, "loaded", true);
        expect([said()?.textContent, icons(said())]).toEqual(["2 locked: left as they are", []]);
        const listed = [...end().querySelectorAll("[data-inspector-event]")];
        expect(listed.map((item) => [item.textContent?.includes(LOCK_JOB_TITLE.own), item.hasAttribute("data-locked"), icons(item), item.querySelector('[data-slot="sourceTag"]')?.textContent]))
            .toEqual([[true, true, ["gears"], undefined], [false, true, ["gears"], LOADED]]);
    });

    test("its name and its hover say why once, and a Delete refused at it leaves the keyboard on it", async () => {
        const { container: c } = await h.mount(surface(false), { storageKey: "plan-events-lock-said" });
        await settle();
        const loaded = event(c, "loaded");
        const times = (text: string | null | undefined) => (text ?? "").split(LOADED_REASON).length - 1;
        const tip = () => document.querySelector('[data-plan-overlay="tooltip"]')?.textContent;
        fireEvent.pointerOver(loaded);
        await waitFor(() => expect(tip()).toBeDefined());
        expect([times(loaded.getAttribute("aria-label")), times(tip())]).toEqual([1, 1]);
        fireEvent.pointerOut(loaded);
        await select(c, "loaded");
        await act(async () => { loaded.focus(); });
        await act(async () => { fireEvent.keyDown(loaded, { key: "Delete" }); });
        await settle();
        expect([refusedAt(loaded), document.activeElement === loaded]).toEqual([LOADED_REASON, true]);
    });

    test("a Delete of several of which one is locked takes the others, and is refused at none", async () => {
        const { container: c } = await h.mount(surface(false), { storageKey: "plan-events-lock-several" });
        await settle();
        await select(c, "loaded");
        await select(c, "own", true);
        await act(async () => { fireEvent.keyDown(event(c, "own"), { key: "Delete" }); });
        await settle();
        expect([event(c, "own"), refusedAt(event(c, "loaded"))]).toEqual([undefined, undefined]);
    });

    test("a copy the app's rule keys as one of one's own is refused by that one's key inside its source", async () => {
        const { container: c } = await h.mount(surface(false, false, true), { storageKey: "plan-events-lock-taken" });
        await settle();
        await select(c, "own");
        const duplicate = slot(c, "end").querySelector<HTMLButtonElement>('[data-inspector-action="duplicate"]')!;
        expect(duplicate.disabled).toBe(true);
        const trigger = duplicate.closest<HTMLElement>("[data-inspector-disabled]")!;
        fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
        fireEvent.pointerMove(trigger, { pointerType: "mouse" });
        await waitFor(() => expect(document.querySelector('[data-inspector-tip="duplicate"]')?.textContent).toBe('Another job is keyed "O1" already'));
    });
});
