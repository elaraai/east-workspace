/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The Allocation beside another session's removal or change of a booking under
 * its drafts (#1599), on e3 itself: the checks every builder runs
 * (`shared/remote-rows.test-utils.ts`), over the kiln yard's bookings, what the
 * board draws of the booking read at every change of the page. The board reads a
 * booking it draws back from its day's own pages, so no read is held apart.
 *
 * - A booking moved to another lane here that another session removes stands as
 *   drafted, a conflict to choose: kept, the next Save puts it back; let go,
 *   it leaves.
 * - A booking removed here that another session changes stays off the board, a
 *   conflict to choose, its card naming the booking as the board names it: kept,
 *   the next Save removes it; let go, it is back as the other session left it.
 * - A booking removed here and by another session is nothing to choose and
 *   nothing to save, and is never drawn again.
 */
import { test } from "vitest";
import { within } from "@testing-library/react";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation";
import type { E3Request } from "../e3-web.test-utils.js";
import { removedHere, removedHereAtSave, removedOnBothSides, removedThere, removedThereAtSave } from "../shared/remote-rows.test-utils.js";
import { allocationHarness, settle } from "./harness.test-utils.js";
import { card, details, inspectorKit, key, press } from "./inspector.test-utils.js";

const h = allocationHarness();
const { open } = inspectorKit(h);
/** The bookings as e3 holds them now. */
const read = () => h.read(ex.kilnBookings);
type Bookings = Awaited<ReturnType<typeof read>>;

/** Another session's write: the bookings as it leaves them, from the bookings as e3 holds them now. */
async function theirs(change: (bookings: Bookings) => void): Promise<void> {
    const bookings = await read();
    change(bookings);
    await h.patch(ex.kilnBookings, bookings);
    await settle();
}

/** What the shared checks take of the Allocation, over one booking of the day, named as the board names it. */
const booking = (c: HTMLElement, id: string, name: string) => ({
    e3: h.e3, container: c,
    // No read is held here. A booking the board holds in its day's pages is read back from those pages, never by its key
    // (#1596): the session waits on the board's own read of the day, so the two land together, and held, nothing
    // would tell the session of the other session's write. What the board draws is read at every change of the page.
    reads: (_request: E3Request) => false,
    // The session's reads of the bookings its drafts hold, by their keys: of one the day's own pages hold no more.
    byKey: (request: E3Request) => request.dataset === `records.${ex.kilnBookings.name}` && request.kind === "rows",
    drawn: () => c.querySelector(`[data-allocation-card="${id}"]`) !== null,
    theirRemoval: () => theirs((bookings) => { bookings.delete(id); }),
    held: async () => (await read()).has(id),
    name,
});

/** The booking removed here: selected, then Delete. */
const remove = (c: HTMLElement, id: string) => [() => press(card(c, id)), () => key(c, "Delete")];
/**
 * The booking moved to another lane here, in Details: a draft. One press — where a number typed a key at a time inside one
 * step of a check would be typed with no draw between its keys, as no page types it.
 */
const relane = (c: HTMLElement, id: string, lane: string) => [() => press(card(c, id)), () =>
    press(within(details(c).querySelector<HTMLElement>('[data-field="lane"]')!).getAllByRole("radio").find((radio) => radio.textContent === lane))];
/** Where the board draws the booking: the cell its card stands in. */
const look = (c: HTMLElement, id: string) => () => c.querySelector(`[data-allocation-card="${id}"]`)?.closest("[data-allocation-cell]")?.getAttribute("data-allocation-cell") ?? null;

test.each([["kept, the next Save puts it back as drafted", "draft"], ["let go, the booking leaves and nothing is left to save", "source"]] as const)(
    "a booking moved to another lane here that another session removes stands as drafted while the board's day is read again, a conflict to choose: %s", async (_ends, choice) => {
        const c = await open();
        await removedThere({ ...booking(c, "3113", "LD-2210 · B-3 10:55"), change: relane(c, "3113", "B-3"), look: look(c, "3113") }, choice);
    });

test.each([["kept, the next Save puts it back as drafted", "draft"], ["let go, the booking leaves and nothing is left to save", "source"]] as const)(
    "a booking moved to another lane here that another session removes stands as drafted while the board's day is read again without it and its session has yet to read it by key: %s", async (_ends, choice) => {
        const c = await open();
        await removedThere({ ...booking(c, "3113", "LD-2210 · B-3 10:55"), change: relane(c, "3113", "B-3"), look: look(c, "3113") }, choice, "rows");
    });

test.each([["kept, the next Save removes it", "draft"], ["let go, the booking is back as the other session left it", "source"]] as const)(
    "a booking removed here that another session changed stays off the board while its day is read again, a conflict to choose, its card naming the booking as the board names it: %s", async (_ends, choice) => {
        const c = await open();
        await removedHere({
            ...booking(c, "3101", "LD-2201 · B-3 01:55"), remove: remove(c, "3101"),
            theirChange: () => theirs((bookings) => { const held = bookings.get("3101")!; bookings.set("3101", { ...held, m3: held.m3 + 1 }); }),
        }, choice);
    });

test("a booking removed here and by another session is nothing to choose and nothing to save, and the board never draws it again — nor while its day, standing from before the other session's write, is read again", async () => {
    const c = await open();
    await removedOnBothSides({ ...booking(c, "3101", "LD-2201 · B-3 01:55"), remove: remove(c, "3101") });
});

// ── Save pressed over a row another session removed or changed, the page not having heard (#1599) ──

test.each([["kept, the next Save puts the booking back as drafted", "draft"], ["let go, the booking leaves and nothing is left to save", "source"]] as const)(
    "a booking moved to another lane here that another session removes before the board has heard, and Save pressed: e3 refuses the Save, the booking stands as drafted, a conflict to choose — %s", async (_ends, choice) => {
        const c = await open();
        await removedThereAtSave({ ...booking(c, "3113", "LD-2210 · B-3 10:55"), change: relane(c, "3113", "B-3"), look: look(c, "3113"), savedOver: (save: () => void) => h.race(ex.kilnBookings, save, (now) => { const next = new Map(now); next.delete("3113"); return next as typeof now; }) }, choice);
    });

test.each([["kept, the next Save removes the booking", "draft"], ["let go, the booking is back as the other session left it", "source"]] as const)(
    "a booking removed here that another session changes before the board has heard, and Save pressed: e3 refuses the Save, the booking stays off the board, a conflict to choose — %s", async (_ends, choice) => {
        const c = await open();
        await removedHereAtSave({
            ...booking(c, "3101", "LD-2201 · B-3 01:55"), remove: remove(c, "3101"),
            savedOver: (save: () => void) => h.race(ex.kilnBookings, save, (now) => { const next = new Map(now); const held = next.get("3101")!; next.set("3101", { ...held, m3: held.m3 + 1 }); return next as typeof now; }),
        }, choice);
    });
