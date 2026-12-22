/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock on a Roster's duties (east-workspace#2063), over a composite record
 * of duties on e3 itself: a duty loads write says why it is locked as the
 * pointer rests on it, and takes no gesture — its form, a drag, a Delete —
 * each saying why.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import { DateTimeType, DictType, East, FloatType, IntegerType, StringType, StructType, variant, type ValueTypeOf } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Record, Roster, Schedule } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import { LOADED_REASON, heldLocked, type Whose } from "../shared/lock.test-utils.js";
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

const surface: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const rota = $.let(Record.bind(duties));
    const staff = $.let(Data.bind(workers));
    const shifts = $.let(Data.bind(times));
    const groups = $.let(Data.bind(teams));
    return Roster({
        id: "lock", inspector: true, view: { layout: "shifts", period: "day", date: hour(0) },
        events: { duty: Schedule.events(rota, { name: "Duty", icon: "user-clock", start: "start", end: "end", resource: { field: "person", of: "people" }, shift: "shift", group: "team" }) },
        resources: { people: Schedule.resources(staff.read(), { name: "People", icon: "user", label: (w) => w.name, group: (w) => w.team }) },
        shifts: Roster.shifts(shifts.read(), { label: (s) => s.name, code: (s) => s.code, start: (s) => s.starts, hours: (s) => s.hours, order: (s) => s.order }),
        groups: Roster.groups(groups.read(), { label: (t) => t.name }),
    });
}))) };

const KEY: { readonly [W in Whose]: string } = { loaded: '.erp "E"', own: '.own "O"' };
const duty = (c: HTMLElement, whose: Whose) => c.querySelector<HTMLElement>(`[data-roster-assignment=${JSON.stringify(KEY[whose])}]`)!;
async function select(c: HTMLElement, whose: Whose) {
    await act(async () => { fireEvent.click(duty(c, whose)); });
    await settle();
}

describe("a Roster's duties of a source loads write", () => {
    test("say they are locked and take no gesture, each saying why; one's own take every one", async () => {
        const { container: c } = await h.mount(surface, { storageKey: "roster-lock" });
        await settle();
        expect([duty(c, "loaded").title.includes(LOADED_REASON), duty(c, "own").title.includes(LOADED_REASON)]).toEqual([true, false]);
        await heldLocked({
            container: c, mark: (whose) => duty(c, whose),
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
                    await act(async () => { fireEvent.keyDown(duty(c, whose), { key: "Delete" }); });
                    await settle();
                    return c.querySelector('[role="alert"]')?.textContent ?? "";
                },
            },
        });
        // Its grip: none to carry it by.
        expect([duty(c, "loaded"), duty(c, "own")].map((el) => el.querySelector("[data-roster-grip]") !== null)).toEqual([false, true]);
    });
});
