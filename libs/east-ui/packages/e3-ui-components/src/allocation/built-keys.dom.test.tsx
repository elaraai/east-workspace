/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * A board whose booking kind builds each booking's key from its row (`rowKey`,
 * east-workspace#1709), over the smallest board's bookings on e3 itself: a booking
 * keyed by its bay and how many kilns it is linked to. Unlinked, a booking moves
 * under the key it then builds, still selected, and Save writes it there; a
 * second booking of the bay, unlinked, would build that key too, and is refused,
 * the board saying whose key it is. And a booking the board adds — a request
 * booked into a free slot — under each of the other two options a kind takes:
 * keyed by the app's own rule (`newKey`), and, over bookings with a code of their
 * own, holding the key its session makes in that field (`keyField`); and over
 * bookings keyed by number, with neither, one past the largest (ruling 10). Over
 * bookings keyed by number, the board asks a fit made over their key type, naming
 * each booking by its number, and reads each verdict its answer gives a booking by its
 * number (ruling 12). A free slot's Reserve list asks it of a reservation under
 * the key Reserve there would make — the next number, or the number its row
 * builds — the day with it a draft of the bookings under that number, and says so
 * where the bookings' rule makes none (ruling 13): the key made once for the
 * drafts, however often the list draws. And over bookings keyed by a struct, read a
 * day at a time through the slice's booking source (east-workspace#1696), a booking is
 * drawn and unlinked, and Save writes it under its own key.
 */
import { expect, test, vi } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import {
    DictType, East, IntegerType, SetType, SortedMap, StringType, StructType, compareFor, equalFor, none, printFor, some, variant, type ExprType, type ValueTypeOf,
} from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Allocation, Data, Func, Record, Schedule, type KindRowKeys } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation";
import * as fx from "@elaraai/e3-ui/fixtures/allocation/allocation-bounds";
import { act, e3Harness, settle } from "../e3-web-mount.test-utils.js";
import { fitCalls } from "../shared/func/fit-calls.test-utils.js";
import { TUE, slot } from "./harness.test-utils.js";
import { button, cancel, card, connector, details, hover, libraryCard, press, row, save, tableRow } from "./inspector.test-utils.js";

/** A booking with a code of its own, which its key is held in (`keyField`), beside the board's roles. */
const CodedBooking = StructType({ ...fx.MoistureBooking.fields, code: StringType });
/** The coded bookings: none yet. */
const codedBookings = e3.record("kiln_coded_bookings", DictType(StringType, CodedBooking), {
    initial: new SortedMap([], compareFor(StringType)),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
/** Bookings keyed by number, as the app counts them: none until a test writes some; by their time, which their fit reads a day of them through. */
const numberedBookings = e3.record("kiln_numbered_bookings", DictType(IntegerType, fx.MoistureBooking), {
    initial: new SortedMap([], compareFor(IntegerType)),
    indexes: (index) => ({ kiln_numbered_bookings_by_time: index.interval({ from: "at", to: "at" }) }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
/**
 * Their fit (ruling 12): the built-in rules over the day's bookings, read through their own index, the board's unsaved bookings
 * among them — its question, what it read and its answer each made over the bookings' key type, a booking named by its number.
 */
const numberedFit = e3.function("yard_numbered_fit", {
    inputs: [e3.index(numberedBookings.indexes.kiln_numbered_bookings_by_time), numberedBookings, ex.kilns, ex.requests],
    drafts: [numberedBookings],
    args: [Allocation.Types.FitRequest({ key: IntegerType })],
    output: Allocation.Types.FitResult({ key: IntegerType }),
}, ($, bookingsByTime, bookings, kilnRows, loadRows, request) => {
    const day = $.let(new Map(), DictType(IntegerType, Schedule.Types.AllocationRoles));
    bookingsByTime.overlapping({ from: request.day, to: request.day.addDays(1n) }).each($, ($2, _carried, key) => {
        const booking = $2.const(bookings.get(key));
        $2(day.insert(key, { at: booking.at, lane: booking.bay, request: booking.load, quantity: booking.m3, allocations: booking.kilns, hold: booking.dryFor, kind: none }));
    });
    const kiln = $.const(ex.minimalKilnOf);
    const load = $.const(ex.minimalLoadOf);
    const read = $.const({
        bookings: day, requests: loadRows.map((_$2, l, key) => load(l, key)), resources: kilnRows.map((_$2, k, key) => kiln(k, key)), rules: { under: true }, unit: "m³",
    }, Allocation.Types.FitContext({ key: IntegerType }));
    const answer = $.const(Allocation.answer({ key: IntegerType }));
    const rule = $.const(Allocation.fit({ key: IntegerType }));
    return answer(request, read, rule, "ranked by load, kind and spare days");
});

/** A booking's key as a yard keys its rows: the lot it holds, and its place in the lot — a struct, no String. */
const Placed = StructType({ lot: StringType, seq: IntegerType });
/** Bookings keyed by a struct, filed by their time, which the board reads a day of through its slice: none until a test writes some. */
const placedBookings = e3.record("kiln_placed_bookings", DictType(Placed, fx.MoistureBooking), {
    initial: new SortedMap([], compareFor(Placed)),
    indexes: (index) => ({ kiln_placed_bookings_by_time: index.interval({ from: "at", to: "at" }) }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
/** Their fit, asked and answered at their key type (ruling 12): it ranks nothing. */
const placedFit = e3.function("yard_placed_fit", East.function([Allocation.Types.FitRequest({ key: Placed })], Allocation.Types.FitResult({ key: Placed }),
    (_$, request) => ({ ask: request.ask, resources: new Map(), bookings: new Map(), requests: new Map(), reserve: none, basis: "none" })));

const h = e3Harness({ "allocation/allocation": ex, "allocation/allocation-bounds": fx, "allocation/key-field": { codedBookings, numberedBookings, numberedFit, placedBookings, placedFit } },
    { main: "data-allocation-main" });
/** The numbered bookings' fit, as the board asks it: a booking by its number. */
const numberedCalls = fitCalls(h, { request: Allocation.Types.FitRequest({ key: IntegerType }), result: Allocation.Types.FitResult({ key: IntegerType }) });
const sameBooking = equalFor(fx.MoistureBooking);
const sameKey = equalFor(StringType);

/**
 * How a test's board keys its bookings: by the key a booking's row builds, or by the app's own rule — the next `N-<n>`; or, over
 * the bookings keyed by number, by the options given at their key type.
 */
type BookingKeys = { readonly rowKey: (booking: ExprType<typeof fx.MoistureBooking>) => ExprType<StringType> } | { readonly newKey: true }
    | { readonly numbered: KindRowKeys<typeof fx.MoistureBooking, IntegerType> };
/** What a test's board is over: the bookings and their fit, whether it has the Library, and whether the bookings keyed by number are read a day at a time. */
interface Over {
    readonly bookings: typeof fx.moistureBookings | typeof numberedBookings | typeof placedBookings;
    readonly fit: typeof fx.moistureFit | typeof numberedFit | typeof placedFit;
    readonly library?: boolean;
    /** The bookings keyed by number, read a day at a time through the slice's booking source: their largest key read by their key order. */
    readonly windowed?: boolean;
}

/**
 * The smallest board over the moisture bookings, or other bookings of their row, keyed as a test says.
 *
 * @param keys - How the bookings are keyed; `undefined`, by the board
 * @param layout - The layout it opens in
 * @param over - The bookings and their fit: the moisture bookings and theirs, the bookings keyed by number and theirs, or the bookings
 *   keyed by a struct and theirs, read a day at a time through the slice's booking source; and the Library
 * @returns The example
 */
const yardKeyed = (keys: BookingKeys | undefined, layout: "timeline" | "table", over: Over = { bookings: fx.moistureBookings, fit: fx.moistureFit }) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const placed = over.bookings === placedBookings;
    const bookings = $.let(Record.bind(over.bookings as typeof fx.moistureBookings, ["patch"]));
    // The bookings keyed by a struct: read a day at a time through the slice's booking source, each by its key, a new one keyed by the app's rule (east-workspace#1696).
    // The bookings keyed by number, where the test says: read so too.
    const slice = placed ? $.let(Slice.bindRecords("test.allocation.placedBookings", {
        booking: { source: Data.bindPaged(placedBookings, { indexes: ["kiln_placed_bookings_by_time"] }), range: "at" },
    })) : over.windowed === true ? $.let(Slice.bindRecords("test.allocation.numberedBookings", {
        booking: { source: Data.bindPaged(numberedBookings, { indexes: ["kiln_numbered_bookings_by_time"] }), range: "at" },
    })) : undefined;
    const entries = placed ? $.let(Data.bindPaged(placedBookings)) : over.windowed === true ? $.let(Data.bindPaged(numberedBookings)) : undefined;
    const newPlace = placed ? $.const(East.function([SetType(Placed)], Placed, (_$2, taken) => ({ lot: "new", seq: taken.size().add(1n) }))) : undefined;
    const loads = $.let(Data.bind(ex.requests));
    const yard = $.let(Data.bind(ex.kilns));
    const bays = $.let(Data.bind(ex.yardBays));
    const fit = $.let(Func.bind(over.fit as typeof fx.moistureFit));
    return Allocation({
        id: "keyedYard", fit, inspector: true, view: { layout, date: TUE },
        ...(slice === undefined ? {} : { slice: { slice } }),
        ...(over.library === true ? { library: [Allocation.library.requests(), Allocation.library.resources()] } : {}),
        events: { booking: Schedule.events(bookings, {
            name: "Booking", icon: "box",
            at: "at", resource: { field: "bay", of: "bays" }, request: "load",
            quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
            ...(entries === undefined ? {} : { entries: entries as never, ...(newPlace === undefined ? {} : { newKey: newPlace as never }) }),
            ...(keys === undefined ? {} : "newKey" in keys ? { newKey: $.const(East.function([SetType(StringType)], StringType, (_$2, taken) => East.str`N-${taken.size().add(1n)}`)) }
                // The bookings keyed by number stand in the moisture bookings' binding above: the page holds their options to their own key type.
                : "numbered" in keys ? keys.numbered as unknown as KindRowKeys<typeof fx.MoistureBooking> : keys),
        }) },
        resources: {
            bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
            kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max, jobs: k => k.charges }),
        },
        requests: Allocation.requests(loads.read(), { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays) }),
    });
}))) });

/** The smallest board over the bookings, each keyed by its bay and the kilns it is linked to: `B-2/1`. */
const keyedYard = yardKeyed({ rowKey: (booking) => East.str`${booking.bay}/${booking.kilns.size()}` }, "timeline");

/** The smallest board's table over the coded bookings, each holding its key in its code. */
const codedYard = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const bookings = $.let(Record.bind(codedBookings, ["patch"]));
    const loads = $.let(Data.bind(ex.requests));
    const yard = $.let(Data.bind(ex.kilns));
    const bays = $.let(Data.bind(ex.yardBays));
    const fit = $.let(Func.bind(fx.moistureFit));
    return Allocation({
        id: "codedYard", fit, inspector: true, view: { layout: "table", date: TUE },
        events: { booking: Schedule.events(bookings, {
            name: "Booking", icon: "box",
            at: "at", resource: { field: "bay", of: "bays" }, request: "load",
            quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", keyField: "code",
        }) },
        resources: {
            bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
            kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max, jobs: k => k.charges }),
        },
        requests: Allocation.requests(loads.read(), { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays), values: () => ({ moisture: 12.0, code: "" }) }),
    });
}))) };

/** Selects bay B-1's free slot at 00:15: its Details book a request there, and reserve a kiln. */
async function selectSlot(c: HTMLElement): Promise<void> {
    await waitFor(() => expect(tableRow(c, "slot:B-1|2027-05-11T00:15:00.000")).not.toBeNull());
    await press(tableRow(c, "slot:B-1|2027-05-11T00:15:00.000").querySelector("span"));
}

/** Books the request LD-2235 into bay B-1's free slot at 00:15, from the slot's Details. */
async function book(c: HTMLElement): Promise<void> {
    await selectSlot(c);
    await press(button(details(c).querySelector<HTMLElement>('[data-allocation-option="request:LD-2235"]')!, "Book"));
}

/** Two of the yard's bookings, numbered 3 and 7, a week before the day the board opens on: the day holds none. */
async function numberedWeekBefore(): Promise<void> {
    const [first, second] = [...(await h.read(fx.moistureBookings)).values()];
    const weekBefore = (row: ValueTypeOf<typeof fx.MoistureBooking>) => ({ ...row, at: new Date(row.at.getTime() - 7 * 86_400_000) });
    await h.patch(numberedBookings, new SortedMap([[3n, weekBefore(first!)], [7n, weekBefore(second!)]], compareFor(IntegerType)));
}

/** The numbered bookings' fit's latest question of a kind, and the drafts its call carried. */
function latestCall(type: "place" | "take") {
    const requests = numberedCalls.requests(numberedFit.name), drafts = numberedCalls.drafts(numberedFit.name);
    const at = requests.map((request) => request.ask.type).lastIndexOf(type);
    return at < 0 ? undefined : { ask: requests[at]!.ask, drafts: drafts[at]! };
}

/** A free slot's Reserve list's first kiln, once the fit's answer has ranked them. */
const firstReserve = (c: HTMLElement) => details(c).querySelector<HTMLElement>("[data-allocation-reserve] [data-allocation-option]");

test("ruling 1 — told the app's rule (`newKey`), a request booked into a free slot is a booking keyed by it — the next N-n, never a key made up — and Save writes it there", async () => {
    const { container: c } = await h.mount(yardKeyed({ newKey: true }, "table"));
    const before = await h.read(fx.moistureBookings);
    await book(c);
    const made = `N-${before.size + 1}`;
    expect(tableRow(c, `booking:${made}`)).not.toBeNull();
    await press(save(c));
    await waitFor(async () => expect((await h.read(fx.moistureBookings)).has(made)).toBe(true));
    const saved = await h.read(fx.moistureBookings);
    expect([saved.size, saved.get(made)!.bay, saved.get(made)!.load]).toEqual([before.size + 1, "B-1", some("LD-2235")]);
});

test("ruling 1 — holding its key in a field (`keyField`), a request booked into a free slot is a booking holding its own key in its code from the first, and Save writes it so", async () => {
    const { container: c } = await h.mount(codedYard);
    await book(c);
    await press(save(c));
    await waitFor(async () => expect((await h.read(codedBookings)).size).toBe(1));
    const rows = await h.read(codedBookings);
    const [key] = [...rows.keys()];
    const booking = rows.get(key!)!;
    expect([sameKey(booking.code, key!), booking.bay]).toEqual([true, "B-1"]);
});

test("ruling 10 — over bookings keyed by number, a request booked into a free slot is a booking one past the largest number the record holds — 8, past 3 and 7 a week before, never a key made up — and Save writes it there", async () => {
    await numberedWeekBefore();
    const { container: c } = await h.mount(yardKeyed(undefined, "table", { bookings: numberedBookings, fit: numberedFit }));
    await book(c);
    expect(tableRow(c, "booking:8")).not.toBeNull();
    await press(save(c));
    await waitFor(async () => expect((await h.read(numberedBookings)).has(8n)).toBe(true));
    const saved = await h.read(numberedBookings);
    expect([[...saved.keys()], saved.get(8n)!.bay, saved.get(8n)!.load]).toEqual([[3n, 7n, 8n], "B-1", some("LD-2235")]);
});

test("ruling 12 — over bookings keyed by number, the board asks its fit of a booking by its number, and reads each verdict the answer gives a booking by its number: a booking dragged onto a kiln, and a kiln onto a booking", async () => {
    // Two of the yard's bookings on the plan day, numbered 3 and 7.
    const [first, second] = [...(await h.read(fx.moistureBookings)).values()];
    await h.patch(numberedBookings, new SortedMap([[3n, first!], [7n, second!]], compareFor(IntegerType)));
    const { container: c } = await h.mount(yardKeyed(undefined, "timeline", { bookings: numberedBookings, fit: numberedFit, library: true }));
    await waitFor(() => expect(card(c, "3")).not.toBeNull());
    const caption = () => document.querySelector("[data-drag-caption]")?.textContent;
    const answerTo = (type: "place" | "take") => numberedCalls.answers(numberedFit.name).find(answer => answer.ask.type === type);
    // Booking 3 over K-101, which takes too little for its 35 m³: the fit is asked where booking 3 can go, by its number, and the
    // caption is its answer's refusal of K-101.
    await hover(connector(c, "3"), row(c, "K-101"));
    await waitFor(() => expect(answerTo("place")).toBeDefined());
    expect(numberedCalls.requests(numberedFit.name).find(request => request.ask.type === "place")?.ask)
        .toEqual(variant("place", { subject: variant("booking", 3n), quantity: first!.m3 }));
    const onKiln = answerTo("place")!.resources.get("K-101")!;
    expect(onKiln.type).toBe("refused");
    await waitFor(() => expect(caption()).toBe(onKiln.type === "refused" ? onKiln.value.reason : undefined));
    await cancel();
    // K-101 over booking 3: what K-101 takes, its answer naming each of the day's bookings by its number — booking 3's verdict the caption.
    await press(within(slot(c, "start")).getAllByRole("tab").find(t => t.textContent!.startsWith("Resources")));
    await hover(libraryCard(c, "K-101"), card(c, "3"));
    await waitFor(() => expect(answerTo("take")).toBeDefined());
    const take = answerTo("take")!;
    const onBooking = take.bookings.get(3n)!;
    expect([[...take.bookings.keys()], onBooking.type]).toEqual([[3n, 7n], "refused"]);
    await waitFor(() => expect(caption()).toBe(onBooking.type === "refused" ? onBooking.value.reason : undefined));
    await cancel();
});

test("ruling 13 — over bookings keyed by number, a free slot's Reserve list is the fit's answer for a reservation under the key Reserve there would make — 8, past 3 and 7 — the day with it a draft under that number; and the reservation made, its Book list asks of the day without it, a draft under its number", async () => {
    await numberedWeekBefore();
    const { container: c } = await h.mount(yardKeyed(undefined, "table", { bookings: numberedBookings, fit: numberedFit }));
    const patch = { record: numberedBookings.name, mutation: "patch" };
    // B-1's free slot at 00:15: nothing is unsaved, so the day with the reservation on it is the call's one draft.
    await selectSlot(c);
    await waitFor(() => expect(firstReserve(c)).not.toBeNull());
    expect([latestCall("place")?.ask, latestCall("place")?.drafts]).toEqual([variant("place", { subject: variant("booking", 8n), quantity: 0 }), [patch]]);
    // Reserved on the first kiln the list ranks: the reservation is booking 8, and what its kiln takes is asked of the day
    // without it — the pending Save adding it, then the day's change taking it away, each a draft the record takes.
    await press(button(firstReserve(c)!, "Reserve"));
    await waitFor(() => expect(tableRow(c, "booking:8")).not.toBeNull());
    const book = () => details(c).querySelector<HTMLElement>("[data-allocation-book]")?.textContent ?? "";
    await waitFor(() => expect(latestCall("take")).toBeDefined());
    await waitFor(() => expect(book()).not.toContain("checking fits…"));
    expect([latestCall("take")?.drafts, book().includes("fits unavailable")]).toEqual([[patch, patch], false]);
});

test.each([["read whole", false], ["read a day at a time", true]])("ruling 13 — over bookings keyed by number %s, a free slot's reservation moves past a number another session's save takes meanwhile: 9, once booking 8 is saved a week before, the drafts as they were", async (_read, windowed) => {
    await numberedWeekBefore();
    const { container: c } = await h.mount(yardKeyed(undefined, "table", { bookings: numberedBookings, fit: numberedFit, windowed }));
    await selectSlot(c);
    await waitFor(() => expect(firstReserve(c)).not.toBeNull());
    expect(latestCall("place")?.ask).toEqual(variant("place", { subject: variant("booking", 8n), quantity: 0 }));
    // Another session saves booking 8, a week before the day in view: the day's bookings, and the drafts, are as they were.
    const held = await h.read(numberedBookings);
    const asked = numberedCalls.requests(numberedFit.name).length;
    await h.patch(numberedBookings, new SortedMap([...held, [8n, held.get(3n)!]], compareFor(IntegerType)));
    await waitFor(async () => expect((await h.read(numberedBookings)).has(8n)).toBe(true));
    // The slot's Reserve list asks its fit again, of a reservation under 9.
    await press(tableRow(c, "slot:B-1|2027-05-11T00:15:00.000").querySelector("span"));
    await waitFor(() => expect(numberedCalls.requests(numberedFit.name).slice(asked).map((request) => request.ask))
        .toContainEqual(variant("place", { subject: variant("booking", 9n), quantity: 0 })), { timeout: 8_000 });
});

test("ruling 13 — over bookings keyed by the number their rows build, a free slot's reservation stands under the number its row builds — 100, on no kiln — as Reserve would make it", async () => {
    await numberedWeekBefore();
    const { container: c } = await h.mount(yardKeyed({ numbered: { rowKey: (booking) => booking.kilns.size().add(100n) } }, "table", { bookings: numberedBookings, fit: numberedFit }));
    await selectSlot(c);
    await waitFor(() => expect(firstReserve(c)).not.toBeNull());
    expect(latestCall("place")?.ask).toEqual(variant("place", { subject: variant("booking", 100n), quantity: 0 }));
});

test("ruling 13 — over bookings keyed by number whose rule gives a key a booking holds, a free slot's Reserve list says a reservation there has no key until it is made, and asks the fit nothing of it", async () => {
    // Bookings 3 and 7 on the plan day, and a rule that gives 3 whatever it is told is taken.
    const [first, second] = [...(await h.read(fx.moistureBookings)).values()];
    await h.patch(numberedBookings, new SortedMap([[3n, first!], [7n, second!]], compareFor(IntegerType)));
    const { container: c } = await h.mount(yardKeyed({ numbered: { newKey: East.function([SetType(IntegerType)], IntegerType, (_$, _taken) => 3n) } }, "table",
        { bookings: numberedBookings, fit: numberedFit }));
    await selectSlot(c);
    const reserve = () => details(c).querySelector<HTMLElement>("[data-allocation-reserve]")?.textContent ?? "";
    await waitFor(() => expect(reserve()).toContain("fits unavailable · a reservation here has no key until it is made"));
    expect([firstReserve(c), latestCall("place")]).toEqual([null, undefined]);
});

test("ruling 13 — over bookings keyed by number, the key a free slot's reservation stands under is made once for the drafts, however often its Details draw: a rule that fails is asked once, and said once", async () => {
    const [first, second] = [...(await h.read(fx.moistureBookings)).values()];
    await h.patch(numberedBookings, new SortedMap([[3n, first!], [7n, second!]], compareFor(IntegerType)));
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
        const { container: c } = await h.mount(yardKeyed({ numbered: { newKey: East.function([SetType(IntegerType)], IntegerType, ($, _taken) => {
            $.error("no number is free");
            return 0n;
        }) } }, "table", { bookings: numberedBookings, fit: numberedFit }));
        await selectSlot(c);
        const reserve = () => details(c).querySelector<HTMLElement>("[data-allocation-reserve]")?.textContent ?? "";
        await waitFor(() => expect(reserve()).toContain("a reservation here has no key until it is made"));
        const failures = () => logged.mock.calls.filter((call) => sameKey(call[0] as string, "[Schedule] Booking's newKey failed: nothing was added:")).length;
        const asked = failures();
        // Its Details drawn again and again: the slot pressed once more, three times.
        for (let i = 0; i < 3; i++) await press(tableRow(c, "slot:B-1|2027-05-11T00:15:00.000").querySelector("span"));
        expect([asked, failures()]).toEqual([1, 1]);
    } finally {
        logged.mockRestore();
    }
});

test("ruling 1 — a booking unlinked moves under the key its bay and its links then build, still selected; a second booking of the bay, which would build that key too, is refused, the board saying whose key it is; and Save writes the booking under its new key", async () => {
    const { container: c } = await h.mount(keyedYard);
    await waitFor(() => expect(card(c, "3113")).not.toBeNull());
    const before = await h.read(fx.moistureBookings);
    // 3113 stands in bay B-2, linked to one kiln: unlinked, its row builds B-2/0.
    await press(card(c, "3113"));
    await press(button(details(c), "Unlink"));
    expect([card(c, "3113"), card(c, "B-2/0") !== null]).toEqual([null, true]);
    // Its Details are open on it still: what it holds is unallocated, and can be linked again.
    expect(details(c).querySelector("[data-allocation-booking-actions]")).not.toBeNull();
    // 3115 stands in B-2 too, on one kiln: unlinked, it would build B-2/0 as well.
    await press(card(c, "3115"));
    await press(button(details(c), "Unlink"));
    expect([...c.querySelectorAll("[role='alert']")].map(alert => alert.textContent)).toContain('Another booking is keyed "B-2/0" already');
    await press(save(c));
    await waitFor(async () => expect((await h.read(fx.moistureBookings)).has("B-2/0")).toBe(true));
    const saved = await h.read(fx.moistureBookings);
    expect([saved.has("3113"), saved.get("B-2/0")!.kilns.size, sameBooking(saved.get("3115")!, before.get("3115")!), saved.size]).toEqual([false, 0, true, before.size]);
});

test("ruling 1 — a booking an edit moves under another key is the booking it was, edited: its Details name it by its key, pending, never a new booking; and Revert brings it back under the key the day holds it by, as it was, though its row builds another", async () => {
    const { container: c } = await h.mount(keyedYard);
    await waitFor(() => expect(card(c, "3113")).not.toBeNull());
    const before = await h.read(fx.moistureBookings);
    // 3113 is stored apart from the key its row builds, B-2/1: unlinked, it moves under B-2/0.
    await press(card(c, "3113"));
    await press(button(details(c), "Unlink"));
    expect([details(c).querySelector("[data-inspector-kind]")?.textContent, details(c).querySelector("[data-state]")?.getAttribute("data-state")])
        .toEqual(["Booking B-2/0", "pending"]);
    await press(button(details(c), "Revert"));
    expect([card(c, "3113") !== null, card(c, "B-2/0"), card(c, "B-2/1")]).toEqual([true, null, null]);
    await press(save(c));
    const saved = await h.read(fx.moistureBookings);
    expect([sameBooking(saved.get("3113")!, before.get("3113")!), saved.has("B-2/0"), saved.has("B-2/1"), saved.size]).toEqual([true, false, false, before.size]);
});

test("#1696 — over bookings keyed by a struct, read a day at a time through the slice's booking source, a booking lists with a formatted key in Search Records (#1903), is drawn and unlinked, and Save writes it under its own key", async () => {
    // The moisture bookings, each keyed by its lot: booking 3113 at (3113, 1).
    const before = await h.read(fx.moistureBookings);
    await h.patch(placedBookings, new SortedMap([...before].map(([key, booking]): [ValueTypeOf<typeof Placed>, ValueTypeOf<typeof fx.MoistureBooking>] => [{ lot: key, seq: 1n }, booking]), compareFor(Placed)));
    const { container: c } = await h.mount(yardKeyed(undefined, "timeline", { bookings: placedBookings, fit: placedFit }));
    const lot = printFor(Placed)({ lot: "3113", seq: 1n });
    await waitFor(() => expect(card(c, lot)).not.toBeNull(), { timeout: 8_000 });
    const searchInput = slot(c, "toolbar").querySelector<HTMLInputElement>("[data-toolbar-item='seek'] [data-part='dataset-key-search'] input")!;
    await act(async () => { searchInput.focus(); fireEvent.input(searchInput, { target: { value: "3113, 1" } }); });
    await settle();
    const list = () => document.getElementById(searchInput.getAttribute("aria-controls") ?? "");
    await waitFor(() => expect(list()?.querySelector('[role="option"]')).not.toBeNull(), { timeout: 8_000 });
    const optionText = list()!.querySelector('[role="option"]')?.textContent ?? "";
    expect(optionText).toMatch(/^3113, 1 · /);
    expect(optionText).not.toContain("(lot=");
    await act(async () => { fireEvent.keyDown(searchInput, { key: "Enter" }); });
    await settle();
    expect(searchInput.value).toBe("3113, 1");
    await press(card(c, lot));
    await press(button(details(c), "Unlink"));
    await press(save(c));
    await waitFor(async () => expect((await h.read(placedBookings)).get({ lot: "3113", seq: 1n })?.kilns.size).toBe(0));
    const saved = await h.read(placedBookings);
    expect([saved.size, saved.get({ lot: "3113", seq: 1n })!.bay]).toEqual([before.size, before.get("3113")!.bay]);
});
