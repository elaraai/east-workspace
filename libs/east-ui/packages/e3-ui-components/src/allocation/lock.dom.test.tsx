/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock on an Allocation's bookings (east-workspace#2063), over a composite
 * record of bookings on e3 itself: a booking loads write says why it is locked as the
 * pointer rests on it, and takes no gesture — its form, a drag, a Delete —
 * each saying why. In every layout it names the source it came from, and a
 * drag and a Delete of it are refused at the booking (east-workspace#2079); one
 * only the app's rule locks has no tag; and a read-only board names the source
 * still, and refuses nothing. In the Table its code starts where one's own does:
 * its chip keeps the room of the grip it has none of, on a board that draws one.
 * Where the inspector or a refusal says a booking's key, it says it inside its
 * source, never as East prints it.
 */

import { describe, expect, test } from "vitest";
import { fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DateTimeType, DictType, East, FloatType, OptionType, SortedMap, StringType, StructType, compareFor, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { TimeStepType } from "@elaraai/east-ui";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Allocation, Data, Func, Record, Schedule } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, width, type Example } from "../e3-web-mount.test-utils.js";
import { LOADED, LOADED_REASON, heldLocked, pressAndCarry, refusedAt, type Whose } from "../shared/lock.test-utils.js";
import { stubLinkGeometry } from "./harness.test-utils.js";
import "./index.js";

const Booking = StructType({ bay: StringType, at: DateTimeType, load: OptionType(StringType), m3: FloatType, kilns: DictType(StringType, FloatType), dryFor: TimeStepType });
const Bookings = DictType(StringType, Booking);
const DAY = new Date(Date.UTC(2027, 4, 11));
/** A booking with 10 of its 30 m³ on the kiln, so a phone's card of the kiln lists it. */
const bookingOf = (load: string, hour: number): ValueTypeOf<typeof Booking> => ({
    bay: "b1", at: new Date(Date.UTC(2027, 4, 11, hour)), load: some(load), m3: 30, kilns: new SortedMap<string, number>([["k1", 10]], compareFor(StringType)), dryFor: variant("days", 2),
});
const feed = e3.input("allocation_lock_feed", Bookings, variant("value", new Map([["E", bookingOf("l1", 2)]])));
const bookings = e3.recordComposite("allocation_lock_bookings", Booking, {
    sources: (source) => ({ erp: source.loadDiff(StringType, feed, East.function([Bookings], Bookings, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map([["O", bookingOf("l2", 4)]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
const loads = e3.record("allocation_lock_loads", DictType(StringType, StructType({ code: StringType, m3: FloatType })), {
    initial: new Map([["l1", { code: "Loaded load", m3: 30 }], ["l2", { code: "Own load", m3: 30 }]]),
});
const Named = StructType({ name: StringType });
const bays = e3.record("allocation_lock_bays", DictType(StringType, Named), { initial: new Map([["b1", { name: "Bay 1" }]]) });
const kilns = e3.record("allocation_lock_kilns", DictType(StringType, StructType({ name: StringType, min: FloatType, max: FloatType })), {
    initial: new Map([["k1", { name: "Kiln 1", min: 0, max: 100 }]]),
});
const BookingKey = bookings.type.key;
/** A fit that takes anything anywhere: no rule is under test. */
const fits = e3.function("allocation_lock_fit", {
    inputs: [kilns], args: [Allocation.Types.FitRequest({ key: BookingKey })], output: Allocation.Types.FitResult({ key: BookingKey }),
}, ($, rows, request) => {
    const takes = $.const(variant("fits", { score: 1.0, why: "open", warn: none }), Allocation.Types.Fit);
    return {
        ask: request.ask, resources: rows.map((_$2, _row) => takes), bookings: new Map(), requests: new Map(), reserve: some(takes), basis: "",
    };
});

const h = e3Harness({ "allocation/lock": { feed, bookings, loads, bays, kilns, fits } }, { main: "data-allocation-main" });

/** Why the app's own rule locks a booking. */
const APP_REASON = "Signed off by the yard";
/**
 * The bookings' board in a layout: with `appLocked`, the app's own rule locks every booking too; with `keyed`, the kind builds the
 * key of a booking holding 25 m³ as the loaded one's, and of any other as one's own.
 */
const boardOf = (layout: "timeline" | "table", { appLocked = false, readOnly = false, keyed = false } = {}): Example => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const rows = $.let(Record.bind(bookings));
    const requests = $.let(Data.bind(loads));
    const lanes = $.let(Data.bind(bays));
    const resources = $.let(Data.bind(kilns));
    const fit = $.let(Func.bind(fits));
    return Allocation({
        id: "lock", fit, inspector: true, view: { layout, date: DAY }, readOnly,
        events: { booking: Schedule.events(rows, {
            name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, request: "load",
            quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
            ...(appLocked ? { locked: () => some(APP_REASON) } : {}),
            ...(keyed ? { rowKey: (row) => row.m3.equal(25.0).ifElse(() => East.value(variant("erp", "E"), BookingKey), () => East.value(variant("own", "O"), BookingKey)) } : {}),
        }) },
        resources: {
            bays: Schedule.resources(lanes.read(), { name: "Bays", icon: "warehouse", label: (b) => b.name }),
            kilns: Schedule.resources(resources.read(), { name: "Kilns", icon: "fire", label: (k) => k.name, min: (k) => k.min, max: (k) => k.max }),
        },
        requests: Allocation.requests(requests.read(), { label: (l) => l.code, quantity: (l) => l.m3, hold: () => variant("days", 2.0) }),
    });
}))) });

const KEY: { readonly [W in Whose]: string } = { loaded: '.erp "E"', own: '.own "O"' };
/** The element that names a booking by an attribute. */
const named = (c: HTMLElement, attribute: string, name: string) => c.querySelector<HTMLElement>(`[${attribute}=${JSON.stringify(name)}]`)!;
/** A booking's card on the Timeline, its row in the Table, and its card on a phone: under its kiln, and the Table's own. */
const booking = (c: HTMLElement, whose: Whose) => named(c, "data-allocation-card", KEY[whose]);
const row = (c: HTMLElement, whose: Whose) => named(c, "data-allocation-row", `booking:${KEY[whose]}`);
const phoneBooking = (c: HTMLElement, whose: Whose) => named(c, "data-allocation-card-booking", KEY[whose]);
const phoneRow = (c: HTMLElement, whose: Whose) => named(c, "data-allocation-row-card", `booking:${KEY[whose]}`);
/** What a booking's tag says, and what hovering it does; none, for a booking with no tag. */
const tagOf = (el: Element) => { const tag = el.querySelector('[data-slot="sourceTag"]'); return tag === null ? undefined : [tag.textContent, tag.getAttribute("title")]; };
/** How many times a text says a loaded booking's reason. */
const timesSaid = (text: string | null) => (text ?? "").split(LOADED_REASON).length - 1;
/** What a row's request's chip draws before its code, each part by its look, and how many icons: what the code's left edge rests on. */
function beforeCode(el: Element) {
    const all = [...el.querySelector('[data-allocation-chip="request"]')!.children], parts = all.slice(0, all.findIndex((part) => / load$/.test(part.textContent ?? "")));
    return { looks: parts.map((part) => part.className), icons: parts.filter((part) => part.querySelector("svg") !== null).length };
}
/** Selects what is pressed; the click that ends a drag is swallowed until the drag's own task is over. */
async function select(el: () => HTMLElement) {
    await settle();
    await act(async () => { fireEvent.click(el()); });
    await settle();
}
/** The gestures every layout takes on a booking, made on what it draws of one. */
const gesturesOn = (c: HTMLElement, at: (whose: Whose) => HTMLElement) => ({
    edit: async (whose: Whose) => {
        const user = userEvent.setup();
        await select(() => at(whose));
        const quantity = slot(c, "end").querySelector<HTMLInputElement>('[data-field="quantity"] input');
        if (quantity === null || quantity.closest("fieldset")?.disabled === true) return slot(c, "end").textContent ?? "";
        await user.clear(quantity);
        // A key at a time: the box is written back as a key lands, and under jsdom user-event's caret, typing several in
        // one call, does not follow the write, so "25" read "52" now and then; Chromium's does.
        for (const key of ["2", "5", "{Enter}"]) {
            await user.type(quantity, key);
            await settle();
        }
        return "";
    },
    delete: async (whose: Whose) => {
        await select(() => at(whose));
        await act(async () => { at(whose).focus(); fireEvent.keyDown(at(whose), { key: "Delete" }); });
        await settle();
        // A booking that stays keeps the keyboard.
        if (whose === "loaded") expect(document.activeElement).toBe(at(whose));
        return c.querySelector('[role="alert"]')?.textContent ?? "";
    },
});

describe("an Allocation's bookings of a source loads write", () => {
    test("timeline: say they are locked and take no gesture, each saying why; one's own take every one", async () => {
        const { container: c } = await h.mount(boardOf("timeline"), { storageKey: "allocation-lock" });
        await settle();
        // Its hover text and its name say so, once each.
        expect([booking(c, "loaded"), booking(c, "own")].map((el) => [timesSaid(el.title), timesSaid(el.getAttribute("aria-label"))])).toEqual([[1, 1], [0, 0]]);
        await heldLocked({ container: c, mark: (whose) => booking(c, whose), drags: (whose) => booking(c, whose), atRow: ["delete"], gestures: gesturesOn(c, (whose) => booking(c, whose)) });
        // It is carried nowhere: no grip takes it, and it has no connector.
        const drags = [booking(c, "loaded"), booking(c, "own")].map((el) => [el.hasAttribute("data-draggable"), el.querySelector("[data-allocation-connector]") !== null]);
        expect(drags).toEqual([[false, false], [true, true]]);
        // Its notice in the inspector is the neutral one, with no warning's mark.
        await select(() => booking(c, "loaded"));
        const notice = slot(c, "end").querySelector(`[data-allocation-banner=${JSON.stringify(LOADED_REASON)}]`);
        expect([notice !== null, notice?.querySelector("svg") ?? null]).toEqual([true, null]);
    });

    test("timeline: a drag of a loaded booking's link says why at its card", async () => {
        stubLinkGeometry();
        const { container: c } = await h.mount(boardOf("timeline"), { storageKey: "allocation-lock-link" });
        await settle();
        // Selecting its kiln draws the links to it.
        await select(() => named(c, "data-allocation-resource", "k1"));
        await pressAndCarry(named(c, "data-allocation-link", `${KEY.loaded}|k1`));
        expect(refusedAt(booking(c, "loaded"))).toBe(LOADED_REASON);
    });

    test("table: a loaded booking's row takes no gesture, its request's chip refusing a drag at the row", async () => {
        const { container: c } = await h.mount(boardOf("table"), { storageKey: "allocation-lock-table" });
        await settle();
        await heldLocked({
            container: c, mark: (whose) => row(c, whose), drags: (whose) => row(c, whose).querySelector('[data-allocation-chip="request"]'), atRow: ["delete"],
            gestures: gesturesOn(c, (whose) => row(c, whose)),
        });
        // Its code starts where one's own does, after the room of a grip it draws none of.
        const before = { loaded: beforeCode(row(c, "loaded")), own: beforeCode(row(c, "own")) };
        expect(before.loaded.looks).toEqual(before.own.looks);
        expect([before.loaded.icons, before.own.icons]).toEqual([0, 1]);
        // Its tag stands in its chip, in the place of the chevron and the × one's own has.
        const chips = (["loaded", "own"] as const).map((whose) => row(c, whose).querySelector('[data-allocation-chip="request"]')!);
        expect(chips.map((chip) => [chip.querySelector('[data-slot="sourceTag"]') !== null, chip.querySelectorAll("button").length])).toEqual([[true, 0], [false, 2]]);
        expect(chips.map((chip) => chip.getAttribute("title")?.includes("drag onto"))).toEqual([false, true]);
    });

    for (const [board, options] of [["read only", { readOnly: true }], ["with every booking locked", { appLocked: true }]] as const) test(`table, ${board}: no grip is drawn, and no chip keeps its room`, async () => {
        const { container: c } = await h.mount(boardOf("table", options), { storageKey: `allocation-lock-table-${board}` });
        await settle();
        expect([beforeCode(row(c, "loaded")), beforeCode(row(c, "own"))]).toEqual([{ looks: [], icons: 0 }, { looks: [], icons: 0 }]);
    });

    for (const [layout, card] of [["timeline", phoneBooking], ["table", phoneRow]] as const) test(`${layout}, on a phone: a loaded booking's card names its source, and says why a Delete of it is refused`, async () => {
        const { container: c } = await h.mount(boardOf(layout), { storageKey: `allocation-lock-phone-${layout}` });
        await width(479);
        expect([tagOf(card(c, "loaded")), tagOf(card(c, "own"))]).toEqual([[LOADED, LOADED_REASON], undefined]);
        const head = () => card(c, "loaded").querySelector<HTMLElement>("button")!;
        await select(head);
        await act(async () => { head().focus(); fireEvent.keyDown(head(), { key: "Delete" }); });
        await settle();
        expect(document.activeElement).toBe(head());
        expect(refusedAt(card(c, "loaded"))).toBe(LOADED_REASON);
        expect(c.querySelector('[role="alert"]')?.textContent).toBe(LOADED_REASON);
    });

    test("one only the app's rule locks has no tag, and a drag of it says why at the booking", async () => {
        const { container: c } = await h.mount(boardOf("timeline", { appLocked: true }), { storageKey: "allocation-lock-app" });
        await settle();
        expect([tagOf(booking(c, "loaded")), tagOf(booking(c, "own"))]).toEqual([[LOADED, LOADED_REASON], undefined]);
        await pressAndCarry(booking(c, "own"));
        expect(refusedAt(booking(c, "own"))).toBe(APP_REASON);
    });

    test("read only: a loaded booking names its source still, and a drag of it refuses nothing", async () => {
        const { container: c } = await h.mount(boardOf("timeline", { readOnly: true }), { storageKey: "allocation-lock-read-only" });
        await settle();
        expect([tagOf(booking(c, "loaded")), tagOf(booking(c, "own"))]).toEqual([[LOADED, LOADED_REASON], undefined]);
        expect([booking(c, "loaded"), booking(c, "own")].map((el) => timesSaid(el.title))).toEqual([1, 0]);
        await pressAndCarry(booking(c, "loaded"));
        expect(refusedAt(booking(c, "loaded"))).toBeUndefined();
    });

    test("the inspector says a booking's key inside its source: among its own facts, and as its kiln lists it", async () => {
        const { container: c } = await h.mount(boardOf("timeline"), { storageKey: "allocation-lock-key" });
        await settle();
        const end = () => slot(c, "end");
        for (const [whose, key] of [["loaded", "E"], ["own", "O"]] as const) {
            await select(() => booking(c, whose));
            const said = end().querySelector('[data-field="key"]')?.textContent ?? "";
            expect([said.endsWith(key), said.includes(KEY[whose])], said).toEqual([true, false]);
        }
        await select(() => named(c, "data-allocation-resource", "k1"));
        const mates = (["loaded", "own"] as const).map((whose) => named(end(), "data-allocation-mate", KEY[whose]).title);
        expect(mates).toEqual(["Booking E", "Booking O"]);
    });

    test("one an edit would key as the loaded one's is refused by that one's key inside its source", async () => {
        const { container: c } = await h.mount(boardOf("timeline", { keyed: true }), { storageKey: "allocation-lock-taken" });
        await settle();
        await gesturesOn(c, (whose) => booking(c, whose)).edit("own");
        await settle();
        expect([...c.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent)).toContain('Another booking is keyed "E" already');
    });
});
