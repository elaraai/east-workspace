/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * An action's functions handed the Record's day (east-workspace#1915), over
 * the presses on e3 itself (`recordActionDay`), each test a workspace of its
 * own, the page's day weeks before the day the test runs. The gate is handed
 * the day: Close is off, saying why, on a press that has closed the page's
 * day, and on at a day it has not. `updates` is handed the day: Close writes
 * the page's day as the press's closed date — never today —
 * and the one mark both counts are given locks them at once; Save writes it,
 * and the Record mounted again reads it back. A form's `initial` is handed
 * the day: Close through… opens at the page's day, and ⏎ there writes it.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { DateTimeType, encodeBeast2For, equalFor, printFor, some, variant } from "@elaraai/east";
import { StateRuntime, editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/record/record-action-day";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-action-day": ex }, frame: 2000 });
const pressEqual = equalFor(ex.Press);
const printPress = printFor(ex.Press);
const encodeDay = encodeBeast2For(DateTimeType);

/** The days about the Monday the example's page opens on, each at UTC midnight. */
const FRIDAY = new Date("2026-11-13T00:00:00Z");
const MONDAY = new Date("2026-11-16T00:00:00Z");
const TUESDAY = new Date("2026-11-17T00:00:00Z");

const PRESSES = ["P-01", "P-02", "P-03"] as const;

/** A press's row. */
const row = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!;
/** A press's cell, by its key and the column's. */
const cell = (c: HTMLElement, id: string, key: string) => row(c, id).querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
/** A press's action cell. */
const closing = (c: HTMLElement, id: string) => row(c, id).querySelector<HTMLElement>('[data-key="closing"]')!;
/** A cell's lock, as its Tag says it; `undefined` on a cell no mark locks. */
const lock = (c: HTMLElement, id: string, key: string) =>
    cell(c, id, key).hasAttribute("data-locked") ? cell(c, id, key).querySelector('[data-slot="lock"]')?.textContent : undefined;
/** What a cell shows of its value: its text, less its lock's words. */
const value = (c: HTMLElement, id: string, key: string) => {
    const copy = cell(c, id, key).cloneNode(true) as HTMLElement;
    for (const said of copy.querySelectorAll('[data-slot="lock"], [data-slot="note"]')) said.remove();
    return copy.textContent;
};
/** Each press's closed date, as its cell shows it. */
const closed = (c: HTMLElement) => PRESSES.map((id) => value(c, id, "closed"));
/** Each press's counts' locks: its good sheets', then its waste's. */
const locks = (c: HTMLElement) => PRESSES.map((id) => [lock(c, id, "good:sheets"), lock(c, id, "waste:sheets")]);
/** A press's first control in its action cell. */
const next = (c: HTMLElement, id: string) => closing(c, id).querySelector<HTMLButtonElement>('[data-slot="actionNext"]')!;
/** Each press's first control: its words where it is on, or why it is off. */
const offers = (c: HTMLElement) => PRESSES.map((id) => (next(c, id).disabled ? `off: ${next(c, id).title}` : next(c, id).textContent));
/** The case a press's action cell stands in. */
const stateOf = (c: HTMLElement, id: string) => closing(c, id).querySelector('[data-slot="actionState"]')?.getAttribute("data-case") ?? undefined;
/** Whether a press's row holds a draft. */
const drafted = (c: HTMLElement, id: string) => row(c, id).hasAttribute("data-draft");
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(slot(c, "toolbar")!).getByRole<HTMLButtonElement>("button", { name });

/** The day the example's page keeps, written as its field writes it, and what that leads to settled. */
async function countsFor(day: Date) {
    await act(async () => { StateRuntime.getStore().write("record_action_day", encodeDay(day)); });
    await settle();
}

/** Presses a control as a pointer does, and lets what it starts settle. */
async function press(el: Element) {
    await act(async () => { fireEvent.mouseDown(el, { button: 0 }); fireEvent.click(el); });
    await settle();
}

/** Picks an item of the open Menu as a pointer does — pressed on it, then its click. */
async function pick(item: Element) {
    await act(async () => { fireEvent.pointerDown(item); });
    await act(async () => { fireEvent.click(item); });
    await settle();
}

/** Save pressed, and waited for: no row left drafted. */
async function save(c: HTMLElement) {
    fireEvent.click(history(c, editingMessages.apply()));
    await waitFor(() => expect(PRESSES.map((id) => drafted(c, id))).toEqual([false, false, false]));
}

describe("an action's functions handed the Record's day (east-workspace#1915)", () => {
    test("the gate is handed the day: Close is off, saying why, on a press that has closed the page's day, and on at a day it has not", async () => {
        const { container } = await h.mount(ex.recordActionDay, { storageKey: "record-action-day-gate" });
        // The Monday: Press 3 has closed it; Press 1 closed only the Friday before, and Press 2 never closed a day.
        expect(offers(container)).toEqual(["Close", "Close", "off: the day is closed"]);
        expect(locks(container)).toEqual([[undefined, undefined], [undefined, undefined], ["Day closed", "Day closed"]]);
        // The Tuesday: no press has closed it.
        await countsFor(TUESDAY);
        expect(offers(container)).toEqual(["Close", "Close", "Close"]);
        expect(locks(container)).toEqual([[undefined, undefined], [undefined, undefined], [undefined, undefined]]);
        // The Friday: Press 1 and Press 3 have closed it.
        await countsFor(FRIDAY);
        expect(offers(container)).toEqual(["off: the day is closed", "Close", "off: the day is closed"]);
        expect(locks(container)).toEqual([["Day closed", "Day closed"], [undefined, undefined], ["Day closed", "Day closed"]]);
    });

    test("`updates` is handed the day: Close writes the page's day as the press's closed date, and the one mark locks its counts at once; Save writes it, and the Record mounted again reads it back", async () => {
        const stored = await h.read(ex.recordActionDayPresses);
        const first = await h.mount(ex.recordActionDay, { storageKey: "record-action-day-close" });
        expect(closed(first.container)).toEqual(["13 Nov 26", "", "16 Nov 26"]);
        await press(next(first.container, "P-01"));
        // The Monday, the page's day — not today — and the press's counts locked by it, its action off.
        expect([closed(first.container), locks(first.container)[0], offers(first.container)[0], drafted(first.container, "P-01")])
            .toEqual([["16 Nov 26", "", "16 Nov 26"], ["Day closed", "Day closed"], "off: the day is closed", true]);
        // The Tuesday: its counts open again, and so does its action; Press 2 closes it.
        await countsFor(TUESDAY);
        expect([locks(first.container)[0], offers(first.container)[0]]).toEqual([[undefined, undefined], "Close"]);
        await press(next(first.container, "P-02"));
        expect([closed(first.container), locks(first.container)[1]]).toEqual([["16 Nov 26", "17 Nov 26", "16 Nov 26"], ["Day closed", "Day closed"]]);
        await save(first.container);
        const saved = await h.read(ex.recordActionDayPresses);
        for (const [id, day] of [["P-01", MONDAY], ["P-02", TUESDAY]] as const) {
            const press = saved.get(id)!;
            expect(pressEqual(press, { ...stored.get(id)!, closed: some(day), closing: some(variant("day", null)) }), printPress(press)).toBe(true);
        }
        // Mounted again: the closed dates read back from e3.
        first.unmount();
        const { container } = await h.mount(ex.recordActionDay, { storageKey: "record-action-day-close" });
        expect(closed(container)).toEqual(["16 Nov 26", "17 Nov 26", "16 Nov 26"]);
    });

    test("a form's `initial` is handed the day: Close through… opens at the page's day, and ⏎ there writes it", async () => {
        const { container } = await h.mount(ex.recordActionDay, { storageKey: "record-action-day-form" });
        await countsFor(TUESDAY);
        await press(closing(container, "P-02").querySelector('[data-slot="actionMore"]')!);
        await pick(within(document.querySelector<HTMLElement>("[data-sheet-action-menu]")!).getByRole("menuitem", { name: /Close through…/ }));
        await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 60); }); });
        await settle();
        const form = document.querySelector<HTMLElement>("[data-sheet-action-form]")!;
        expect(form).not.toBeNull();
        // Taken as it opens: the date its form opened at is the date written.
        fireEvent.keyDown(form.querySelector<HTMLElement>("[role=spinbutton]")!, { key: "Enter" });
        await settle();
        expect(document.querySelector("[data-sheet-action-form]")).toBeNull();
        expect([stateOf(container, "P-02"), closed(container), locks(container)[1]])
            .toEqual(["through", ["13 Nov 26", "17 Nov 26", "16 Nov 26"], ["Day closed", "Day closed"]]);
    });
});
