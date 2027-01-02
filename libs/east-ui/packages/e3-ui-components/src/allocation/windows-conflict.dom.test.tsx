/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * A delivery window changed by two people, on e3 itself: its days, its
 * warehouse, its quantity and the amount in each of its days are one value
 * (`shared/schedule/whole-values.ts`), so no amount is ever left on a day the
 * window does not hold.
 */
import { expect, test } from "vitest";
import { waitFor, within } from "@testing-library/react";
import { DateTimeType, SortedMap, StringType, compareFor, equalFor } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation";
import { conflictCards, retypeNumber } from "../e3-web-mount.test-utils.js";
import { allocationHarness } from "./harness.test-utils.js";
import { card, details, press, save, undo } from "./inspector.test-utils.js";

const h = allocationHarness();

const may = (day: number) => new Date(Date.UTC(2027, 4, day)), comes = (...days: [number, number][]) => new SortedMap(days.map(([day, amount]) => [may(day), amount]), compareFor(DateTimeType));
const windows = async () => (await h.read(ex.deliveryWindows)).get("3104")!, same = equalFor(ex.deliveryWindows.type.value);
type Window = Awaited<ReturnType<typeof windows>>;
/** The board, where 50 t is typed on D-4462's Wednesday and another session then saves `theirs` of the window as it was: that, and mine. */
const met = async (theirs: (was: Window) => Window) => {
    const { container: c } = await h.mount(ex.allocationWindows);
    const was = await windows();
    expect(same(was, { ...was, warehouse: "W01", start: may(12), end: may(14), tonnes: 120, comes: comes([12, 60], [13, 60]) })).toBe(true);
    await press(card(c, "3104"));
    // The amount of its first day.
    await retypeNumber(within(details(c).querySelector<HTMLElement>('[data-field="b0"]')!).getByRole("spinbutton"), "50");
    await h.patch(ex.deliveryWindows, new SortedMap([...await h.read(ex.deliveryWindows), ["3104", theirs(was)] as const], compareFor(ex.deliveryWindows.type.key)));
    await waitFor(() => expect(c.querySelector('[data-session-banner="conflicts"]')).not.toBeNull());
    return { c, mine: { ...was, comes: comes([12, 50], [13, 60]) } };
};
/** Each side as the one card says it. (A range's own spaces are thin ones.) */
const says = async (c: HTMLElement) => {
    const [conflict, ...more] = await conflictCards(c);
    expect(more).toEqual([]);
    return [conflict!.yours!, conflict!.theirs!.split(", Changed")[0]!].map((text) => text.replace(/\s/g, " "));
};

test("an amount typed on Wednesday here, and the window moved to another warehouse on Thursday and Friday by another session, is one conflict, each side's whole window on its card, the warehouses by their names: theirs leaves nothing of mine, and mine saved holds no day that is theirs", async () => {
    const { c, mine } = await met((was) => ({ ...was, warehouse: "W02", start: may(13), end: may(15), comes: comes([13, 60], [14, 60]) }));
    expect(await says(c)).toEqual([
        "Yours, May 12 – 14, 2027 · Warehouse: South DC · May 12, 2027 50 · May 13, 2027 60", "Theirs, May 13 – 15, 2027 · Warehouse: West DC · May 14, 2027 60 · May 13, 2027 60"]);
    const [conflict] = await conflictCards(c);
    await press(conflict!.radio("source"));
    expect(document.body.textContent).toContain(editingMessages.conflictsSettledNothing({ n: 1, count: "1" }));
    await press(undo(c));
    await press((await conflictCards(c))[0]!.radio("draft"));
    await press(save(c));
    await waitFor(async () => expect(same(await windows(), mine)).toBe(true));
});

test("a window stretched over five days by another session says how many more days there are, and Show all says every one", async () => {
    const { c } = await met((was) => ({ ...was, end: may(17), comes: comes([12, 40], [13, 20], [14, 20], [15, 20], [16, 20]) }));
    expect((await says(c))[1]).toBe("Theirs, May 12 – 17, 2027 · May 12, 2027 40 · May 13, 2027 20 · May 14, 2027 20 · … and 2 more");
    await press([...document.querySelectorAll<HTMLElement>("[data-conflict-show]")].find((button) => button.textContent === editingMessages.conflictShowAll()));
    expect(await says(c)).toEqual([
        "Yours, May 12 – 14, 2027 · May 12, 2027 50 · May 13, 2027 60",
        "Theirs, May 12 – 17, 2027 · May 12, 2027 40 · May 13, 2027 20 · May 14, 2027 20 · May 15, 2027 20 · May 16, 2027 20"]);
});

test("pallets typed here, and the time they land on their shelf set by another session, are one conflict: the card says the hour, and that mine has no landing", async () => {
    const { container: c } = await h.mount(ex.allocationPanels);
    const delivery = (await h.read(ex.warehouseDeliveries)).get("3106")!, lands = new SortedMap([["S-A4", new Date(Date.UTC(2027, 4, 11, 13))]], compareFor(StringType));
    await waitFor(() => expect(c.querySelector("[data-allocation-card]")).not.toBeNull());
    await press([...c.querySelectorAll("[data-allocation-card]")].find((one) => one.textContent!.includes("D-4483")));
    await retypeNumber(within(details(c).querySelector<HTMLElement>('[data-field="quantity"]')!).getByRole("spinbutton"), "20");
    await h.patch(ex.warehouseDeliveries, new SortedMap([...await h.read(ex.warehouseDeliveries), ["3106", { ...delivery, lands }] as const], compareFor(StringType)));
    await waitFor(() => expect(c.querySelector('[data-session-banner="conflicts"]')).not.toBeNull());
    expect(await says(c)).toEqual(["Yours, 20 · S-A4 20 · Lands: None", "Theirs, 16 · S-A4 16 · Lands: S-A4 May 11, 2027, 13:00"]);
});

test("a delivery put on another bay here, and the time it lands on its shelf set by another session, are two values: both stand, with nothing asked", async () => {
    const delivery = async () => (await h.read(ex.warehouseDeliveries)).get("3106")!, same = equalFor(ex.warehouseDeliveries.type.value);
    const { container: c } = await h.mount(ex.allocationPanels);
    const was = await delivery(), lands = new SortedMap([["S-A4", new Date(Date.UTC(2027, 4, 11, 13))]], compareFor(StringType));
    await waitFor(() => expect(c.querySelector("[data-allocation-card]")).not.toBeNull());
    await press([...c.querySelectorAll("[data-allocation-card]")].find((one) => one.textContent!.includes("D-4483")));
    // Bay 1 is free from 11:00, when it starts.
    await press(within(details(c).querySelector<HTMLElement>('[data-field="lane"]')!).getAllByRole("radio").find((radio) => radio.textContent === "Bay 1"));
    await h.patch(ex.warehouseDeliveries, new SortedMap([...await h.read(ex.warehouseDeliveries), ["3106", { ...was, lands }] as const], compareFor(StringType)));
    // Read here, beside the bay.
    await waitFor(() => expect(details(c).textContent).toContain("Lands 12:00–16:00"));
    expect([c.querySelector('[data-session-banner="conflicts"]'), (save(c) as HTMLButtonElement).disabled]).toEqual([null, false]);
    await press(save(c));
    await waitFor(async () => expect(same(await delivery(), { ...was, lane: "Bay 1", lands })).toBe(true));
});
