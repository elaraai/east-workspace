/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the board's modules load east-ui-components' entry, which needs one as it loads.
 *
 * What each panel of a board draws (#2093, #2094): a panel that books' rows and cards, whole bins or batches; a panel that
 * holds' rows, an open one's moves under it; and a bar's stretches over the bins that are in view.
 */
import { describe, expect, test } from "vitest";
import { DateTimeType, SortedMap, StringType, compareFor, none, some, variant } from "@elaraai/east";
import type { Booking } from "./model.js";
import { acrossRows, acrossSpan, barStretches, binsInView, freeStack, heldScroll, holderRows, moveStretch, panelLanes, type PanelLanesArgs } from "./panel-rows.js";
import { stockView, type StockMove } from "./stock.js";

const byString = compareFor(StringType), byDate = compareFor(DateTimeType), HALF = 30 * 60_000, DAY = new Date("2027-05-11T00:00:00Z");
const at = (hour: number) => new Date(DAY.getTime() + hour * 3_600_000);
const booking = (lane: string, from: number, to?: number, quantity = 10, request: string | undefined = "R"): Booking => ({
    lane, at: at(from), end: to === undefined ? none : some(at(to)), request: request === undefined ? none : some(request), quantity, kind: none, hold: variant("days", 1),
    allocations: new SortedMap<string, number>([], byString), lands: new SortedMap<string, Date>([], byString), amounts: new SortedMap<Date, number>([], byDate), row: null,
}) as unknown as Booking;
const lanes = (args: Partial<PanelLanesArgs> & Pick<PanelLanesArgs, "bookings">) => panelLanes({ day: DAY, hours: { from: 6, to: 15 }, bin: HALF, span: true,
    lanes: [{ key: "L1", offset: 0 }, { key: "L2", offset: 0 }], shows: () => true, ...args });

describe("a panel that books", () => {
    test("a row a bin of its hours, and a card over the whole bins of its booking, from the one holding its start", () => {
        const drawn = lanes({ bookings: new Map([["a", booking("L1", 9.5, 11, 24)], ["b", booking("L2", 6.25, 6.75, 12)]]) });
        expect(drawn.rows).toBe(18);
        expect(drawn.bands[7]).toEqual({ row: 7, span: 1, at: at(9.5) });
        expect(drawn.cards.map(({ id, lane, row, bins }) => [id, lane, row, bins])).toEqual([["b", 1, 0, 1], ["a", 0, 7, 3]]);
        expect(drawn.heads).toEqual([{ bookings: 1, quantity: 24 }, { bookings: 1, quantity: 12 }]);
        expect([6, 7, 9, 10].map(k => drawn.free(0, k))).toEqual([true, false, false, true]);
    });
    test("whole bins more at an end a booking stands outside its hours, and none past midnight", () => {
        const drawn = lanes({ bookings: new Map([["a", booking("L1", 5, 5.5)], ["b", booking("L1", 23, 25)]]) });
        expect(drawn.bands[0]!.at).toEqual(at(5));
        expect(drawn.rows).toBe(38);
        expect(drawn.cards.map(({ id, row, bins }) => [id, row, bins])).toEqual([["a", 0, 1], ["b", 36, 2]]);
    });
    test("a booking the narrowing hides has no card, and still has its bins and counts in its lane's figures", () => {
        const drawn = lanes({ bookings: new Map([["a", booking("L1", 9, 10, 24)]]), shows: () => false });
        expect(drawn.cards).toEqual([]);
        expect(drawn.heads[0]).toEqual({ bookings: 1, quantity: 24 });
        expect(drawn.free(0, 6)).toBe(false);
    });
    test("a booking in a lane that does not show, or of no request, counts in no figure; the reserved one keeps its card", () => {
        const drawn = lanes({ bookings: new Map([["a", booking("L9", 9, 10)], ["r", { ...booking("L1", 9, 10, 0), request: none } as Booking]]) });
        expect(drawn.cards.map(({ id }) => id)).toEqual(["r"]);
        expect(drawn.heads).toEqual([{ bookings: 0, quantity: 0 }, { bookings: 0, quantity: 0 }]);
    });
    test("a lane's bins are offset: a booking is in the bin that holds its start there", () => {
        const drawn = lanes({ lanes: [{ key: "L1", offset: 10 * 60_000 }], bookings: new Map([["a", booking("L1", 9 + 10 / 60, 10 + 10 / 60)], ["b", booking("L1", 9, 9.1)]]) });
        expect(drawn.cards.map(({ id, row, bins }) => [id, row, bins])).toEqual([["b", 5, 1], ["a", 6, 2]]);
    });
    test("bookings with no end stand a row each in their bin, the band as tall as the largest batch across the lanes", () => {
        const drawn = lanes({ bin: 3_600_000, span: false, bookings: new Map([["a", booking("L1", 7)], ["b", booking("L1", 7 + 1 / 60)], ["c", booking("L2", 7)], ["d", booking("L2", 8)]]) });
        expect(drawn.bands.slice(0, 4).map(({ row, span }) => [row, span])).toEqual([[0, 1], [1, 2], [3, 1], [4, 1]]);
        expect(drawn.cards.map(({ id, lane, row, bins }) => [id, lane, row, bins])).toEqual([["a", 0, 1, 1], ["c", 1, 1, 1], ["b", 0, 2, 1], ["d", 1, 3, 1]]);
        expect(drawn.rows).toBe(10);
    });
});

describe("the hour at the top of a panel that books, as its bins change (#1398, CL8)", () => {
    const ROW = 36, NEXT = new Date(DAY.getTime() + 86_400_000);
    /** A day of hourly batches, so many bookings in each hour named. */
    const batches = (counts: Readonly<Record<number, number>>, day = DAY, hours = { from: 6, to: 15 }) => ({ day, bands: lanes({ day, hours, bin: 3_600_000, span: false,
        bookings: new Map(Object.entries(counts).flatMap(([hour, n]) => Array.from({ length: n }, (_, i): [string, Booking] => {
            const placed = booking("L1", Number(hour));
            return [`${hour}:${i}`, { ...placed, at: new Date(placed.at.getTime() + day.getTime() - DAY.getTime()) } as Booking];
        }))) }).bands });
    const topOf = (at: ReturnType<typeof batches>, hour: number) => at.bands.find(band => band.at.getTime() === at.day.getTime() + hour * 3_600_000)!.row * ROW;
    const DAYS = [batches({}), batches({ 7: 3 }), batches({ 7: 1, 9: 4, 12: 2 }), batches({ 8: 2 }, NEXT), batches({ 4: 1, 9: 2 }), batches({}, NEXT, { from: 6, to: 15 })];
    test("every hour both draw stands at the top after, however the bins above it changed, and on another day", () => {
        for (const was of DAYS) for (const now of DAYS) for (let hour = 6; hour < 15; hour++) expect(heldScroll(was, now, topOf(was, hour), ROW)).toBe(topOf(now, hour));
    });
    test("part way into a batch it stays as far in, and never past the batch's last row", () => {
        const four = batches({ 7: 1, 9: 4 }), two = batches({ 7: 3, 9: 2 });
        expect(heldScroll(four, two, topOf(four, 9) + ROW, ROW)).toBe(topOf(two, 9) + ROW);
        expect(heldScroll(four, two, topOf(four, 9) + 3 * ROW, ROW)).toBe(topOf(two, 9) + ROW);
    });
    test("nothing moves where its bins stand where they stood, or its hour is no longer drawn", () => {
        const early = batches({ 4: 1 }), plain = batches({});
        expect(heldScroll(plain, batches({ 12: 3 }), 100, ROW)).toBe(100);
        expect(heldScroll(early, plain, 0, ROW)).toBe(0);
        expect(heldScroll({ day: DAY, bands: [] }, plain, 50, ROW)).toBe(50);
    });
});

describe("where a run of the app's optimiser moved or removed a booking from (#1409)", () => {
    const ghost = ({ lane, at: from, end }: Booking) => ({ lane, at: from, end });
    test("a booking with an end leaves its ghost over the bins it had; no card moves, and a lane that does not show has none", () => {
        const bookings = new Map([["a", booking("L1", 9.5, 11, 24)]]), plain = lanes({ bookings });
        const drawn = lanes({ bookings, ghosts: [ghost(booking("L1", 9, 10)), ghost(booking("L9", 7, 8)), ghost(booking("L2", 14, 16))] });
        expect(drawn.ghosts).toEqual([{ ghost: 0, lane: 0, row: 6, bins: 2 }, { ghost: 2, lane: 1, row: 16, bins: 4 }]);
        expect(drawn.cards).toEqual(plain.cards);
        // One that stood past the panel's hours stretches them, as its booking did.
        expect([plain.rows, drawn.rows]).toEqual([18, 20]);
    });
    test("bookings with no end: a ghost has a row of its bin after the bin's cards, the bin grown for it and what is after it moved down", () => {
        const args = { bin: 3_600_000, span: false, bookings: new Map([["a", booking("L1", 7)], ["b", booking("L2", 8)]]) };
        const drawn = lanes({ ...args, ghosts: [ghost(booking("L1", 7.25)), ghost(booking("L1", 7.5)), ghost(booking("L2", 9))] });
        expect(drawn.bands.slice(0, 4).map(({ row, span }) => [row, span])).toEqual([[0, 1], [1, 3], [4, 1], [5, 1]]);
        expect(drawn.ghosts).toEqual([{ ghost: 0, lane: 0, row: 2, bins: 1 }, { ghost: 1, lane: 0, row: 3, bins: 1 }, { ghost: 2, lane: 1, row: 5, bins: 1 }]);
        expect([lanes(args).cards, drawn.cards].map(cards => cards.map(({ id, row }) => [id, row]))).toEqual([[["a", 1], ["b", 2]], [["a", 1], ["b", 4]]]);
        // A ghost takes no bin and counts in no figure: the place it left is free.
        expect([drawn.free(1, 3), drawn.heads]).toEqual([true, lanes(args).heads]);
    });
    test("with none, a panel's lanes are what they were", () => {
        const bookings = new Map([["a", booking("L1", 9.5, 11, 24)]]), { free, ...plain } = lanes({ bookings }), { free: same, ...given } = lanes({ bookings, ghosts: [] });
        expect(given).toStrictEqual(plain);
        expect([Object.hasOwn(plain, "ghosts"), same(0, 7), free(0, 7)]).toEqual([false, false, false]);
    });
});

const bins = Array.from({ length: 6 }, (_, i) => ({ from: at(i * 4), to: at(i * 4 + 4) }));
const move = (hour: number, quantity: number, flow: "in" | "out", id: string): StockMove => ({ resource: "S", at: at(hour), quantity, flow: variant(flow, null), kind: flow === "in" ? "ins" : "outs", booking: id, label: id });
const view = (moves: StockMove[], quantity = 16) => stockView({ stock: { at: at(0), quantity }, max: 60, bins, moves });
const ALL = { from: 0, to: 6 };

describe("a panel that holds", () => {
    const views = new Map([["S", view([move(9.5, 24, "in", "a"), move(12, 6, "out", "b")])], ["T", view([])], ["U", view([move(8, 1, "in", "c")])]]);
    test("a row a resource; an open one's opening and each move under it in time order, the last marked", () => {
        const drawn = holderRows(["S", "T", "U"], key => key !== "U", key => views.get(key));
        expect(drawn.rows.map(row => row.type === "move" ? [row.type, row.key, row.step.move.booking, row.last] : [row.type, row.key])).toEqual([
            ["resource", "S"], ["before", "S"], ["move", "S", "a", false], ["move", "S", "b", true], ["resource", "T"], ["resource", "U"]]);
        expect([drawn.row("S"), drawn.row("T"), drawn.row("X")]).toEqual([0, 4, undefined]);
        expect(drawn.move("S", "outs", "b")).toBe(3);
        // Closed, of another kind, or on another resource: no row of its own.
        expect([drawn.move("U", "ins", "c"), drawn.move("S", "ins", "b"), drawn.move("T", "ins", "a")]).toEqual([undefined, undefined, undefined]);
    });
    test("its bar is what was there up to the first landing's bin, then what is there", () => {
        expect(barStretches(views.get("S")!, ALL)).toEqual([{ from: 0, to: 2, look: "prior", figures: [16, 16] }, { from: 2, to: 6, look: "load", figures: [40, 40, 34, 34] }]);
        expect(barStretches(views.get("T")!, ALL)).toEqual([{ from: 0, to: 6, look: "prior", figures: [16, 16, 16, 16, 16, 16] }]);
    });
    test("none where it has nothing, and a figure under nothing is drawn as what is there", () => {
        expect(barStretches(view([move(12, 4, "in", "a")], 0), ALL)).toEqual([{ from: 3, to: 6, look: "load", figures: [4, 4, 4] }]);
        expect(barStretches(view([move(1, 19, "out", "b")]), ALL)).toEqual([{ from: 0, to: 1, look: "prior", figures: [16] }, { from: 1, to: 6, look: "load", figures: [-3, -3, -3, -3, -3] }]);
    });
    test("each move's own bar: a landing from its bin to the end, a draw in its own bin, taken off; what was there across, none of nothing", () => {
        const drawn = holderRows(["S"], () => true, key => views.get(key)), of = (i: number, from = ALL) => { const row = drawn.rows[i]!; return row.type === "resource" ? undefined : moveStretch(row, views.get("S")!, bins, from); };
        expect(of(1)).toEqual({ from: 0, to: 6, look: "prior", figures: [16, 16, 16, 16, 16, 16] });
        expect(of(2)).toEqual({ from: 2, to: 6, look: "load", figures: [24, 24, 24, 24] });
        expect(of(3)).toEqual({ from: 3, to: 4, look: "prior", figures: [-6] });
        expect(moveStretch({ type: "before", key: "S", last: false }, view([move(9, 1, "in", "a")], 0), bins, ALL)).toBeUndefined();
        // Only the bins in view are drawn.
        expect(of(2, { from: 3, to: 5 })).toEqual({ from: 3, to: 5, look: "load", figures: [24, 24] });
        expect(of(3, { from: 4, to: 6 })).toBeUndefined();
    });
    test("the bins in view and two either side; every one before the panel is measured", () => {
        expect(binsInView(48, 480, 240, 48 * 48)).toEqual({ from: 8, to: 17 });
        expect(binsInView(48, 0, 240, 48 * 48)).toEqual({ from: 0, to: 7 });
        expect(binsInView(6, 0, 0, 0)).toEqual({ from: 0, to: 6 });
    });
});

describe("a panel that books across", () => {
    const D = 24, days = Array.from({ length: 7 }, (_, i) => ({ from: at(i * D), to: at((i + 1) * D) }));
    /** A booking over whole days, by the day of the period it starts on. */
    const span = (lane: string, from: number, long: number) => booking(lane, from * D, (from + long) * D);
    const rows = (bookings: Record<string, Booking>, shows: (booking: Booking) => boolean = () => true) => acrossRows({ lanes: [{ key: "W1" }, { key: "W2" }], bookings: new Map(Object.entries(bookings)), bins: days, bin: D * 3_600_000, shows });
    const said = (of: ReturnType<typeof rows>) => of.map(({ key, stacks, cards }) => [key, stacks, ...cards.map(({ id, stack, from, to }) => `${id} ${stack}: ${from}-${to}`)]);

    test("a lane a row, each booking over its bins; those that overlap one under another as they start, the longer first of two that start together", () => {
        expect(said(rows({ b: span("W1", 1, 3), a: span("W1", 0, 2), c: span("W1", 2, 1), d: span("W1", 4, 1), short: span("W2", 3, 1), long: span("W2", 3, 2) }))).toEqual([
            ["W1", 2, "a 0: 0-2", "b 1: 1-4", "c 0: 2-3", "d 0: 4-5"], ["W2", 2, "long 0: 3-5", "short 1: 3-4"],
        ]);
    });
    test("a lane with none keeps its one row; one the narrowing hides, or outside the period, is not drawn", () => {
        expect(said(rows({ a: span("W1", 7, 1), b: span("W1", -2, 2), c: span("W2", 1, 1) }, of => of.lane === "W1"))).toEqual([["W1", 1], ["W2", 1]]);
    });
    test("one that starts before the period, or runs on after it, is drawn over the bins it has there, and says which of its own is first", () => {
        const [{ cards }] = rows({ a: span("W1", -2, 4), b: span("W1", 5, 4) }) as [ReturnType<typeof rows>[number]];
        expect(cards.map(({ id, from, to, first, bins, after }) => [id, from, to, first, bins, after])).toEqual([["a", 0, 2, 2, 4, false], ["b", 5, 7, 0, 4, true]]);
        expect(acrossSpan(span("W1", -2, 4), days, D * 3_600_000)).toEqual({ from: -2, bins: 4 });
    });
    test("where a card would land: the first place with nothing over those bins, its own not counted; the last where all are taken", () => {
        const [row] = rows({ a: span("W1", 0, 2), b: span("W1", 1, 3), c: span("W1", 5, 1) });
        expect([freeStack(row!, 4, 5), freeStack(row!, 2, 4), freeStack(row!, 1, 2), freeStack(row!, 5, 6), freeStack(row!, 0, 2, "a")]).toEqual([0, 0, 1, 1, 0]);
    });
});
