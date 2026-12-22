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
 * in the form that makes it, with the reason. One it would key as another of
 * one's own is refused there too, saying whose key it is as the event itself
 * would, never as East prints it. An event loads write says which
 * source it came from by its tag in every layout, read only too, and one the
 * app's own rule locks has none (east-workspace#2079); a drag of either, and a
 * Delete, is refused at the event — and at none of a read-only Calendar's.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import { East, SetType, StringType, VariantType, some, variant } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Calendar, Data, Record } from "@elaraai/e3-ui/internal";
import { clearRefusedEdit } from "@elaraai/east-ui-components/internal";
import { act, e3Harness, settle, slot, width, type Example } from "../e3-web-mount.test-utils.js";
import {
    LOADED, LOADED_REASON, LOCK_JOB_KEY, LOCK_JOB_TITLE, heldLocked, lockFeed, lockHour, lockJobs, lockPresses, lockTemplates, pressAndCarry, refusedAt, type Whose,
} from "../shared/lock.test-utils.js";
import { eventKey } from "./model.js";
import "./index.js";

const h = e3Harness({ "calendar/lock": { lockFeed, lockJobs, lockPresses, lockTemplates } }, { main: "data-calendar-main" });

const KeyType = VariantType({ erp: StringType, own: StringType });
/** An app's rule that keys every new event under the source loads write. */
const intoLoaded = East.function([SetType(KeyType)], KeyType, (_$, _taken) => variant("erp", "N1"));
/** One that keys every new event as the job of one's own is keyed already. */
const ontoOwn = East.function([SetType(KeyType)], KeyType, (_$, _taken) => variant("own", "O1"));

/** What the app's own rule says of the job of one's own it locks. */
const APP_REASON = "Signed off";

/** What a test asks of the jobs' Calendar beside its week. */
interface SurfaceOptions {
    readonly newKey?: typeof intoLoaded;
    /** The layout and the period it opens at. */
    readonly view?: { readonly layout?: "calendar" | "resources" | "timeline"; readonly period?: "day" | "week" | "month" };
    /** Whether it takes edits; it does unless given. */
    readonly readOnly?: boolean;
    /** Whether the app's own rule locks every job, saying {@link APP_REASON}. */
    readonly appLocked?: boolean;
}

/** The jobs' Calendar, their week in view: read whole, or a window at a time through their time index. */
const surface = (windowed: boolean, { newKey, view = {}, readOnly = false, appLocked = false }: SurfaceOptions = {}): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(lockJobs));
        const presses = $.let(Data.bind(lockPresses));
        const templates = $.let(Data.bind(lockTemplates));
        const template = { source: Data.bindPaged(lockTemplates, { indexes: ["templates_by_group"] }), fields: { group: { label: "Group" } } };
        const slice = $.let(!windowed ? Slice.bindRecords("calendar-lock", { template }) : Slice.bindRecords("calendar-lock-windowed", {
            template, job: { source: Data.bindPaged(lockJobs, { indexes: ["by_time"] }), fields: { start: { label: "Dates" } }, range: "start" },
        }));
        return Calendar({
            id: "lock", inspector: true, slice: { slice }, view: { period: "week", ...view, date: lockHour(0) }, now: lockHour(7), readOnly,
            resources: { presses: Calendar.resources(presses.read(), { name: "Presses", icon: "gears", label: (row) => row.name }) },
            events: { job: Calendar.events(jobs, {
                name: "Job", icon: "industry", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" },
                templates: Calendar.templates(templates.read(), {
                    source: "template", name: (row) => row.name, group: (row) => some(row.group), duration: () => variant("hours", 2), values: (row) => row.values,
                }),
                ...(windowed ? { entries: Data.bindPaged(lockJobs) } : {}),
                ...(newKey === undefined ? {} : { newKey }),
                ...(appLocked ? { locked: () => some(APP_REASON) } : {}),
            }) },
            library: [Calendar.library.templates()],
        });
    }))),
});

/** A job's event on the board. */
const event = (c: HTMLElement, whose: Whose) => c.querySelector<HTMLElement>(`[data-calendar-event=${JSON.stringify(eventKey({ kind: "job", key: LOCK_JOB_KEY[whose] }))}]`)!;
/** A job's card in the agenda. */
const card = (c: HTMLElement, whose: Whose) => c.querySelector<HTMLElement>(`[data-calendar-card=${JSON.stringify(eventKey({ kind: "job", key: LOCK_JOB_KEY[whose] }))}]`)!;
/** A source's tag on an event or a card: what it reads and what hovering it says; none, `undefined`. */
const tagOf = (el: HTMLElement) => {
    const tag = el.querySelector('[data-slot="sourceTag"]');
    return tag === null ? undefined : [tag.textContent, tag.getAttribute("title")];
};
/** How often a text says some words. */
const times = (text: string | null, words: string) => (text ?? "").split(words).length - 1;
/** Presses a key on an element and settles. */
async function key(at: HTMLElement, name: string) {
    await act(async () => { fireEvent.keyDown(at, { key: name }); });
    await settle();
}

// A refusal stands over the page: none is left for the next test.
afterEach(() => { clearRefusedEdit(); });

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

    test("a drag of one starts no new event on the lane under it, and a Delete of one leaves the keyboard on it", async () => {
        const { container: c } = await h.mount(surface(false), { storageKey: "calendar-lock-lane" });
        await settle();
        const loaded = event(c, "loaded");
        await act(async () => {
            fireEvent.pointerDown(loaded, { button: 0, pointerId: 7, pointerType: "mouse", clientX: 10, clientY: 10 });
            fireEvent.pointerMove(loaded, { pointerId: 7, clientX: 10, clientY: 60 });
        });
        expect(c.querySelectorAll("[data-calendar-draw]")).toHaveLength(0);
        await act(async () => { fireEvent.pointerUp(loaded, { pointerId: 7, clientX: 10, clientY: 60 }); });
        await settle();
        expect([c.querySelectorAll("[data-calendar-event]").length, refusedAt(loaded)]).toEqual([2, LOADED_REASON]);
        clearRefusedEdit();
        await key(loaded, "Enter");
        await act(async () => { loaded.focus(); });
        await key(loaded, "Delete");
        expect([refusedAt(loaded), document.activeElement === loaded]).toEqual([LOADED_REASON, true]);
    });

    test("its hover text and its accessible name say why once", async () => {
        const { container: c } = await h.mount(surface(false), { storageKey: "calendar-lock-said" });
        await settle();
        const loaded = event(c, "loaded");
        expect([loaded.getAttribute("title"), loaded.getAttribute("aria-label")].map((text) => times(text, LOADED_REASON))).toEqual([1, 1]);
    });

    for (const view of [{ period: "month" }, { layout: "timeline", period: "day" }, { layout: "resources" }] as const) {
        const name = "layout" in view ? view.layout : view.period;
        test(`says which source it came from, and a drag of it is refused at it — the ${name} view`, async () => {
            // A month's day tall enough for its chips: jsdom lays none out.
            const tall = Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight")!.get!;
            vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
                return this.querySelector("[data-calendar-day-number]") !== null && this.hasAttribute("data-calendar-cell") ? 200 : tall.call(this) as number;
            });
            const { container: c } = await h.mount(surface(false, { view }), { storageKey: `calendar-lock-view-${name}` });
            await settle();
            expect([tagOf(event(c, "loaded")), tagOf(event(c, "own"))]).toEqual([[LOADED, LOADED_REASON], undefined]);
            await pressAndCarry(event(c, "loaded"));
            expect(refusedAt(event(c, "loaded"))).toBe(LOADED_REASON);
        });
    }

    test("a phone's card says which source it came from; it is dragged nowhere, so a press refuses nothing, and a Delete is refused at the card", async () => {
        const { container: c } = await h.mount(surface(false), { storageKey: "calendar-lock-agenda" });
        await width(390);
        expect([tagOf(card(c, "loaded")), tagOf(card(c, "own"))]).toEqual([[LOADED, LOADED_REASON], undefined]);
        const head = within(card(c, "loaded")).getByRole("button", { name: new RegExp(LOCK_JOB_TITLE.loaded) });
        await pressAndCarry(head);
        expect(refusedAt(card(c, "loaded"))).toBeUndefined();
        await act(async () => { fireEvent.click(head); });
        await settle();
        await key(head, "Delete");
        expect(refusedAt(card(c, "loaded"))).toBe(LOADED_REASON);
    });

    test("one the app's own rule locks has no tag, and a drag of it, or Space on it, says the rule's reason at it; the rule never speaks over the source", async () => {
        const { container: c } = await h.mount(surface(false, { appLocked: true }), { storageKey: "calendar-lock-app" });
        await settle();
        expect(event(c, "own").hasAttribute("data-locked")).toBe(true);
        expect([tagOf(event(c, "loaded")), tagOf(event(c, "own"))]).toEqual([[LOADED, LOADED_REASON], undefined]);
        for (const [whose, why] of [["own", APP_REASON], ["loaded", LOADED_REASON]] as const) {
            await pressAndCarry(event(c, whose));
            expect(refusedAt(event(c, whose))).toBe(why);
            clearRefusedEdit();
            // Space picks an event of one's own up: on one that never moves, it says why too.
            await key(event(c, whose), " ");
            expect(refusedAt(event(c, whose))).toBe(why);
            clearRefusedEdit();
        }
    });

    test("read only, it says which source it came from still, and refuses nothing at the event: no edit is made there", async () => {
        const { container: c } = await h.mount(surface(false, { readOnly: true }), { storageKey: "calendar-lock-read-only" });
        await settle();
        expect([tagOf(event(c, "loaded")), tagOf(event(c, "own"))]).toEqual([[LOADED, LOADED_REASON], undefined]);
        await pressAndCarry(event(c, "loaded"));
        await key(event(c, "loaded"), "Enter");
        await key(event(c, "loaded"), "Delete");
        expect([refusedAt(event(c, "loaded")), document.querySelector("[data-edit-refusal]")]).toEqual([undefined, null]);
    });

    test("a new event the app's rule keys under it is refused where it is made, with the reason", async () => {
        const { container: c } = await h.mount(surface(false, { newKey: intoLoaded }), { storageKey: "calendar-lock-create" });
        await settle();
        await act(async () => { fireEvent.click(within(slot(c, "start")).getByRole("button", { name: "Create" })); });
        await settle();
        const form = document.querySelector<HTMLElement>('[role="dialog"]')!;
        await act(async () => { fireEvent.click(within(form).getByRole("button", { name: "Create" })); });
        await settle();
        expect(c.querySelectorAll("[data-calendar-event]")).toHaveLength(2);
        expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe(LOADED_REASON);
    });

    test("a new event the app's rule keys as one of one's own is refused by that one's key inside its source", async () => {
        const { container: c } = await h.mount(surface(false, { newKey: ontoOwn }), { storageKey: "calendar-lock-taken" });
        await settle();
        await act(async () => { fireEvent.click(within(slot(c, "start")).getByRole("button", { name: "Create" })); });
        await settle();
        const form = document.querySelector<HTMLElement>('[role="dialog"]')!;
        await act(async () => { fireEvent.click(within(form).getByRole("button", { name: "Create" })); });
        await settle();
        expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe('Another job is keyed "O1" already');
    });
});
