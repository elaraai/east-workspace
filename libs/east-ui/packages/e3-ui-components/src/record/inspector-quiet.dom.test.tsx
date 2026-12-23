/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Record's Details draw nothing again for what moves nothing they show (a hand test, 8 Dec 2026): over the vehicle
 * register on e3 itself (`recordVehicleRegister`), a form of some sixty fields is not drawn again as the pointer crosses
 * the grid's cells — the Sheet's hover — nor as the inspector is taken to the frame's whole body and back, nor as the
 * Record's clock reads the time again at a minute's end (a hand probe, 21 Dec 2026). Drawn again at each, it held a
 * frame some 70 ms in a browser, and the pane's opening and closing with it. React writes an input it draws again — its
 * `name` and its `type` — so a MutationObserver over Details hears a redraw that reaches the form.
 */

import { expect, test, vi } from "vitest";
import { act, fireEvent, waitFor, within } from "@testing-library/react";
import * as ex from "@elaraai/e3-ui/examples/record/record-inspector-whole";
import * as shifts from "@elaraai/e3-ui/examples/record/record";
import { settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-inspector-whole": ex }, frame: 2000 });
/** The shift preferences, whose rows have an age and an audit: facts. */
const people = sheetHarness({ modules: { "record/record": shifts }, frame: 2000 });

/** A row's cell under a column, by the row's key. */
const cellOf = (c: HTMLElement, id: string, key: string) =>
    c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"] [data-slot="cell"][data-key="${key}"]`)!;
/** The grid. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** Details as the inspector's open tab draws them. */
const details = (c: HTMLElement) => slot(c, "end")!.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden]) [data-record-details]');
/** The row Details show, by its key; `undefined` while they show no row. */
const inspected = (c: HTMLElement) => details(c)?.getAttribute("data-record-entry") ?? undefined;

/** A press on an element, the primary button, let go there, and what it leads to settled. */
async function press(el: Element) {
    fireEvent.mouseDown(el, { button: 0 });
    fireEvent.mouseUp(el, { button: 0 });
    fireEvent.click(el);
    await settle();
}

test("a hover across the grid's cells, and the inspector taken to the whole body and back, draw nothing of Details again (a hand test, 8 Dec 2026)", async () => {
    const { container: c } = await h.mount(ex.recordVehicleRegister, { storageKey: "record-inspector-quiet" });
    await press(cellOf(c, "V-101", "depot"));
    await waitFor(() => expect(inspected(c)).toBe("V-101"));
    const root = details(c)!;
    expect(root.querySelectorAll("input").length).toBeGreaterThan(20);
    const heard: string[] = [];
    const observer = new MutationObserver((records) => {
        for (const record of records) heard.push(record.type === "attributes" ? `${(record.target as Element).tagName.toLowerCase()} ${record.attributeName}` : record.type);
    });
    observer.observe(root, { attributes: true, childList: true, subtree: true, characterData: true });
    try {
        // The pointer across the grid: a hover a cell, then out of it.
        for (const [id, key] of [["V-103", "plate"], ["V-104", "plate"], ["V-104", "status"], ["V-105", "status"]] as const) {
            fireEvent.mouseEnter(cellOf(c, id, key));
            await settle();
        }
        fireEvent.mouseLeave(grid(c));
        await settle();
        // The inspector taken to the whole body, and back to its width.
        const end = slot(c, "end")!;
        await press(within(end).getByRole("button", { name: "Expand Inspector to full width" }));
        expect(end.hasAttribute("data-pane-whole")).toBe(true);
        await press(within(end).getByRole("button", { name: "Restore Inspector width" }));
        // An observer's records land a microtask on.
        await act(async () => { await Promise.resolve(); });
        expect(heard).toEqual([]);
        expect(inspected(c)).toBe("V-101");
    } finally {
        observer.disconnect();
    }
});

// The Record's clock reads the time again at each whole minute (`RecordClock`). The test above once failed whenever a
// minute ended inside its window, one run in forty: the clock drew the Details' whole form again. The two below hold
// the clock themselves, a minute's end brought on by the test.

/** The clock held at an instant, the timers the Record's clock waits on with it; real time still moves it on. */
function clockAt(instant: Date): void {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    vi.setSystemTime(instant);
}

/** The clock on by so many minutes: past each one's end, where the Record's clock reads the time again. */
async function minutesOn(minutes: number): Promise<void> {
    await act(async () => { vi.advanceTimersByTime(minutes * 60_000); });
    await settle();
}

test("a minute's end, the Record's clock read again and nothing its Details show moved: nothing of Details is drawn again (a hand probe, 21 Dec 2026)", async () => {
    clockAt(new Date(2027, 0, 18, 10, 14, 30));
    try {
        const { container: c } = await h.mount(ex.recordVehicleRegister, { storageKey: "record-inspector-minute" });
        await press(cellOf(c, "V-101", "depot"));
        await waitFor(() => expect(inspected(c)).toBe("V-101"));
        const root = details(c)!;
        expect(root.querySelectorAll("input").length).toBeGreaterThan(20);
        const heard: string[] = [];
        const observer = new MutationObserver((records) => {
            for (const record of records) heard.push(record.type === "attributes" ? `${(record.target as Element).tagName.toLowerCase()} ${record.attributeName}` : record.type);
        });
        observer.observe(root, { attributes: true, childList: true, subtree: true, characterData: true });
        try {
            await minutesOn(1);
            // An observer's records land a microtask on.
            await act(async () => { await Promise.resolve(); });
            expect(heard).toEqual([]);
            expect(inspected(c)).toBe("V-101");
        } finally {
            observer.disconnect();
        }
    } finally {
        vi.useRealTimers();
    }
});

test("a minute's end that is the day's: a row's age is a day on in its facts, the clock read by them alone (IN6)", async () => {
    // Half an hour short of midnight: however slow the mount, the day has not turned before the test turns it.
    clockAt(new Date(2027, 0, 18, 23, 30));
    try {
        const { container: c } = await people.mount(shifts.recordShiftPreferences, { storageKey: "record-inspector-day" });
        await press(cellOf(c, "P-0401", "role"));
        await waitFor(() => expect(inspected(c)).toBe("P-0401"));
        /** The age's fact: its count, and whether it warns. */
        const age = () => {
            const input = details(c)!.querySelector<HTMLInputElement>('[data-record-fact="days_since"] input')!;
            return [input.value, input.hasAttribute("data-stale")];
        };
        expect(age()).toEqual(["89", false]);
        await minutesOn(31);
        // Its ninetieth day: the count a day on, and stale at its threshold.
        await waitFor(() => expect(age()).toEqual(["90", true]));
    } finally {
        vi.useRealTimers();
    }
});
