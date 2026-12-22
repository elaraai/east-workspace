/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock on a Roster's duties (east-workspace#2063), over a composite record
 * of duties on e3 itself: a duty loads write says why it is locked as the
 * pointer rests on it, and takes no gesture — its form, a drag, a Delete —
 * each saying why. In every layout it names the source it came from, in the
 * place of its remove button, and a drag and a Delete of it are refused at the
 * duty (east-workspace#2079); one only the app's rule locks has no tag; and a
 * read-only Roster names the source still, and refuses nothing. Its name starts
 * where one's own does: it keeps the room of the grip it has none of, on a
 * board that draws one. A duty an edit would key as another's is refused by that
 * one's key inside its source, never as East prints it.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import { DateTimeType, DictType, East, FloatType, IntegerType, StringType, StructType, some, variant, type ValueTypeOf } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Record, Roster, Schedule } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, width, type Example } from "../e3-web-mount.test-utils.js";
import { LOADED, LOADED_REASON, heldLocked, pressAndCarry, refusedAt, type Whose } from "../shared/lock.test-utils.js";
import "./index.js";

const Duty = StructType({ person: StringType, start: DateTimeType, end: DateTimeType, shift: StringType, team: StringType });
const Duties = DictType(StringType, Duty);
const hour = (h: number) => new Date(Date.UTC(2028, 2, 6, h));
const dutyOf = (person: string): ValueTypeOf<typeof Duty> => ({ person, start: hour(6), end: hour(14), shift: "early", team: "inbound" });
const feed = e3.input("roster_lock_feed", Duties, variant("value", new Map([["E", dutyOf("w-01")]])));
const duties = e3.recordComposite("roster_lock_duties", Duty, {
    sources: (source) => ({ erp: source.loadDiff(StringType, feed, East.function([Duties], Duties, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map([["O", dutyOf("w-02")]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
const workers = e3.record("roster_lock_workers", DictType(StringType, StructType({ name: StringType, team: StringType })), {
    initial: new Map([["w-01", { name: "Loaded worker", team: "inbound" }], ["w-02", { name: "Own worker", team: "inbound" }]]),
});
const times = e3.record("roster_lock_times", DictType(StringType, StructType({ name: StringType, code: StringType, starts: Schedule.Types.Clock, hours: FloatType, order: IntegerType })), {
    initial: new Map([
        ["early", { name: "Early", code: "E", starts: { hour: 6n, minute: 0n }, hours: 8.0, order: 1n }],
        ["late", { name: "Late", code: "L", starts: { hour: 14n, minute: 0n }, hours: 8.0, order: 2n }],
    ]),
});
const teams = e3.record("roster_lock_teams", DictType(StringType, StructType({ name: StringType })), { initial: new Map([["inbound", { name: "Inbound" }]]) });

const h = e3Harness({ "roster/lock": { feed, duties, workers, times, teams } }, { main: "data-roster-main" });

/** Why the app's own rule locks a duty. */
const APP_REASON = "Payroll closed";
const DutyKey = duties.type.key;
/**
 * The duties' Roster in a layout: with `appLocked`, the app's own rule locks every duty too; with `keyed`, the kind builds
 * the key of a duty on Late as the loaded one's, and of any other as one's own.
 */
const rosterOf = (layout: "shifts" | "people", { appLocked = false, readOnly = false, keyed = false } = {}): Example => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const rota = $.let(Record.bind(duties));
    const staff = $.let(Data.bind(workers));
    const shifts = $.let(Data.bind(times));
    const groups = $.let(Data.bind(teams));
    return Roster({
        id: "lock", inspector: true, view: { layout, period: layout === "shifts" ? "day" : "week", date: hour(0) }, readOnly,
        events: { duty: Schedule.events(rota, {
            name: "Duty", icon: "user-clock", start: "start", end: "end", resource: { field: "person", of: "people" }, shift: "shift", group: "team",
            ...(appLocked ? { locked: () => some(APP_REASON) } : {}),
            ...(keyed ? { rowKey: (row) => row.shift.equal("late").ifElse(() => East.value(variant("erp", "E"), DutyKey), () => East.value(variant("own", "O"), DutyKey)) } : {}),
        }) },
        resources: { people: Schedule.resources(staff.read(), { name: "People", icon: "user", label: (w) => w.name, group: (w) => w.team }) },
        shifts: Roster.shifts(shifts.read(), { label: (s) => s.name, code: (s) => s.code, start: (s) => s.starts, hours: (s) => s.hours, order: (s) => s.order }),
        groups: Roster.groups(groups.read(), { label: (t) => t.name }),
    });
}))) });

const KEY: { readonly [W in Whose]: string } = { loaded: '.erp "E"', own: '.own "O"' };
const duty = (c: HTMLElement, whose: Whose) => c.querySelector<HTMLElement>(`[data-roster-assignment=${JSON.stringify(KEY[whose])}]`)!;
async function select(c: HTMLElement, whose: Whose) {
    // The click that ends a drag is swallowed until the drag's own task is over.
    await settle();
    await act(async () => { fireEvent.click(duty(c, whose)); });
    await settle();
}

/** A duty's card on a phone. */
const card = (c: HTMLElement, whose: Whose) => c.querySelector<HTMLElement>(`[data-roster-card=${JSON.stringify(KEY[whose])}]`)!;
/** What a duty's tag says, and what hovering it does; none, for a duty with no tag. */
const tagOf = (el: Element) => { const tag = el.querySelector('[data-slot="sourceTag"]'); return tag === null ? undefined : [tag.textContent, tag.getAttribute("title")]; };
/** How many times a text says a loaded duty's reason. */
const timesSaid = (text: string | null) => (text ?? "").split(LOADED_REASON).length - 1;
/**
 * What a duty draws before its name, each part by its look, and how many icons: what the name's left edge rests on, which
 * jsdom, laying out nothing, cannot measure.
 */
function beforeName(el: Element) {
    const all = [...el.children], parts = all.slice(0, all.findIndex((part) => part.hasAttribute("data-roster-assignment-name")));
    return { looks: parts.map((part) => part.className), icons: parts.filter((part) => part.querySelector("svg") !== null).length };
}

describe("a Roster's duties of a source loads write", () => {
    for (const layout of ["shifts", "people"] as const) test(`${layout}: say they are locked and take no gesture, each saying why; one's own take every one`, async () => {
        const { container: c } = await h.mount(rosterOf(layout), { storageKey: `roster-lock-${layout}` });
        await settle();
        // Its hover text and its name say so, once each.
        expect([duty(c, "loaded"), duty(c, "own")].map((el) => [timesSaid(el.title), timesSaid(el.getAttribute("aria-label"))])).toEqual([[1, 1], [0, 0]]);
        await heldLocked({
            container: c, mark: (whose) => duty(c, whose), drags: (whose) => duty(c, whose), atRow: ["delete"],
            gestures: {
                edit: async (whose) => {
                    await select(c, whose);
                    const late = within(slot(c, "end")).getByRole<HTMLButtonElement>("radio", { name: "Late" });
                    if (late.disabled) return slot(c, "end").textContent ?? "";
                    await act(async () => { fireEvent.click(late); });
                    return "";
                },
                delete: async (whose) => {
                    await select(c, whose);
                    await act(async () => { duty(c, whose).focus(); fireEvent.keyDown(duty(c, whose), { key: "Delete" }); });
                    await settle();
                    // A duty that stays keeps the keyboard.
                    if (whose === "loaded") expect(document.activeElement).toBe(duty(c, whose));
                    return c.querySelector('[role="alert"]')?.textContent ?? "";
                },
            },
        });
        // Its name starts where one's own does: by day after the room of a grip, which it draws none of; a tile has none.
        const before = { loaded: beforeName(duty(c, "loaded")), own: beforeName(duty(c, "own")) };
        expect(before.loaded.looks).toEqual(before.own.looks);
        expect([before.loaded.icons, before.own.icons]).toEqual(layout === "shifts" ? [0, 1] : [0, 0]);
        // It is carried nowhere, and its tag stands where one's own has the button that removes it.
        expect([duty(c, "loaded"), duty(c, "own")].map((el) => [el.hasAttribute("data-draggable"), el.querySelector("[data-roster-chip-action]") !== null])).toEqual([[false, false], [true, true]]);
    });

    for (const layout of ["shifts", "people"] as const) test(`${layout}, on a phone: a loaded duty's card names its source, and says why a Delete of it is refused`, async () => {
        const { container: c } = await h.mount(rosterOf(layout), { storageKey: `roster-lock-phone-${layout}` });
        await width(479);
        expect([tagOf(card(c, "loaded")), tagOf(card(c, "own"))]).toEqual([[LOADED, LOADED_REASON], undefined]);
        const head = () => card(c, "loaded").querySelector<HTMLElement>("button")!;
        await act(async () => { fireEvent.click(head()); });
        await settle();
        await act(async () => { head().focus(); fireEvent.keyDown(head(), { key: "Delete" }); });
        await settle();
        expect(document.activeElement).toBe(head());
        expect(refusedAt(card(c, "loaded"))).toBe(LOADED_REASON);
        expect(c.querySelector('[role="alert"]')?.textContent).toBe(LOADED_REASON);
    });

    test("a duty a draft removes keeps its name's place, and so does the loaded one beside it", async () => {
        const { container: c } = await h.mount(rosterOf("shifts"), { storageKey: "roster-lock-removed" });
        await settle();
        const before = beforeName(duty(c, "own")).looks;
        await select(c, "own");
        await act(async () => { fireEvent.keyDown(duty(c, "own"), { key: "Delete" }); });
        await settle();
        expect(duty(c, "own").hasAttribute("data-removed")).toBe(true);
        expect([beforeName(duty(c, "own")), beforeName(duty(c, "loaded"))]).toEqual([{ looks: before, icons: 0 }, { looks: before, icons: 0 }]);
    });

    test("one only the app's rule locks has no tag, its button inert in place, and a drag of it says why at the duty", async () => {
        const { container: c } = await h.mount(rosterOf("shifts", { appLocked: true }), { storageKey: "roster-lock-app" });
        await settle();
        expect([tagOf(duty(c, "loaded")), tagOf(duty(c, "own"))]).toEqual([[LOADED, LOADED_REASON], undefined]);
        expect(duty(c, "own").querySelector<HTMLButtonElement>("[data-roster-chip-action]")?.disabled).toBe(true);
        // With no duty to drag no grip is drawn, and none keeps its room: a badge alone stands before each name.
        expect([duty(c, "loaded"), duty(c, "own")].map((el) => beforeName(el).looks.length)).toEqual([1, 1]);
        await pressAndCarry(duty(c, "own"));
        expect(refusedAt(duty(c, "own"))).toBe(APP_REASON);
    });

    test("read only: a loaded duty names its source still, and a drag of it refuses nothing", async () => {
        const { container: c } = await h.mount(rosterOf("shifts", { readOnly: true }), { storageKey: "roster-lock-read-only" });
        await settle();
        expect([tagOf(duty(c, "loaded")), tagOf(duty(c, "own"))]).toEqual([[LOADED, LOADED_REASON], undefined]);
        expect([duty(c, "loaded"), duty(c, "own")].map((el) => timesSaid(el.title))).toEqual([1, 0]);
        expect([duty(c, "loaded"), duty(c, "own")].map((el) => beforeName(el).looks.length)).toEqual([1, 1]);
        await pressAndCarry(duty(c, "loaded"));
        expect(refusedAt(duty(c, "loaded"))).toBeUndefined();
    });

    test("one an edit would key as the loaded one's is refused by that one's key inside its source", async () => {
        const { container: c } = await h.mount(rosterOf("shifts", { keyed: true }), { storageKey: "roster-lock-taken" });
        await settle();
        await select(c, "own");
        await act(async () => { fireEvent.click(within(slot(c, "end")).getByRole("radio", { name: "Late" })); });
        await settle();
        expect([...c.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent)).toContain('Another duty is keyed "E" already');
    });
});
