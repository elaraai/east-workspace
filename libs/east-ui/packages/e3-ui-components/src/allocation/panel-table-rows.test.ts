/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the board's modules load east-ui-components' entry, which needs one as it loads.
 *
 * The rows of a panel that books (#2096): a booking's and a run of free bins', in the time bands and cut at their edges; a
 * booking's lines, an allocation each and one for what they leave; and what each line, and the row's Status, says of its
 * resource's stock — over views the stock's own arithmetic makes.
 */
import { describe, expect, test } from "vitest";
import { DateTimeType, SortedMap, StringType, compareFor, none, some, variant } from "@elaraai/east";
import type { Booking, Day, ResourceRow, SortedLoads } from "./model.js";
import { lengthText } from "./panels-board.js";
import {
    acrossLine, allocationDrafted, allocationLines, binText, dayBands, landingText, ofMost, panelBandLine, panelBands, panelRows, peakFrom, rowLines, rowTroubles, stockAt, type FiguresHolder, type PanelRowsArgs,
} from "./panel-table-rows.js";
import type { HolderBoard, KindBoard } from "./panels-board.js";
import { stockView, type StockMove } from "./stock.js";
import type { BandStart, TableRow } from "./table-rows.js";

const byString = compareFor(StringType), byDate = compareFor(DateTimeType), HOUR = 3_600_000, HALF = HOUR / 2;
const at = (hour: number, day = 11) => new Date(Date.UTC(2027, 4, day, 0, hour * 60));
const day = at(0);
/** A booking of a lane from one hour to another, of a request unless it is a reservation. */
const booking = (lane: string, from: number, to: number | undefined, more: { quantity?: number; on?: [string, number][]; lands?: [string, Date][]; reserved?: boolean; day?: number } = {}): Booking => ({
    lane, at: at(from, more.day), end: to === undefined ? none : some(at(to, more.day)), request: more.reserved === true ? none : some("R"), quantity: more.quantity ?? 0, kind: none, hold: variant("days", 1),
    allocations: new SortedMap(more.on ?? [], byString), lands: new SortedMap(more.lands ?? [], byString), amounts: new SortedMap<Date, number>([], byDate), row: null,
}) as unknown as Booking;
const dayOf = (bookings: readonly (readonly [string, Booking])[]): Day => ({ status: variant("draft", null), bookings: new SortedMap(bookings.map(([id, of]): [string, Booking] => [id, of]), byString) }) as unknown as Day;
const BANDS: readonly BandStart[] = [{ label: some("Morning"), from: 0 }, { label: some("Afternoon"), from: 12 }];
const ALL = { lanes: none, resources: none, requests: none } as const;
const rowsOf = (bookings: readonly (readonly [string, Booking])[], more: Partial<PanelRowsArgs> = {}) => panelRows({
    day, hours: { from: 6, to: 15 }, bin: HALF, lanes: [{ key: "L1", offset: 0 }], today: new Map(bookings), plan: bookings, bands: BANDS, ...more,
});
/** Each row as its lane, its hour, and its booking or how long it is free for. */
const said = (rows: readonly TableRow[]) => rows.map(({ lane, at: from, until, booking: id }) => `${lane} ${from.toISOString().slice(11, 16)} ${id ?? lengthText(until!.getTime() - from.getTime())}`);

describe("the rows of a panel that books", () => {
    test("a booking of several bins takes them all; the runs either side are one row each, cut where a band starts", () => {
        expect(said(rowsOf([["1", booking("L1", 7, 8.5)]]))).toEqual(["L1 06:00 1 h", "L1 07:00 1", "L1 08:30 3.5 h", "L1 12:00 3 h"]);
    });
    test("a booking over the band's edge leaves no run before it there, and the run after starts where it ends", () => {
        expect(said(rowsOf([["1", booking("L1", 11, 13)]]))).toEqual(["L1 06:00 5 h", "L1 11:00 1", "L1 13:00 2 h"]);
    });
    test("one that ends inside a bin takes the bin; one with no end takes its own bin alone", () => {
        expect(said(rowsOf([["1", booking("L1", 7, 8.25)]]))).toEqual(["L1 06:00 1 h", "L1 07:00 1", "L1 08:30 3.5 h", "L1 12:00 3 h"]);
        expect(said(rowsOf([["1", booking("L1", 7, undefined)]]))).toEqual(["L1 06:00 1 h", "L1 07:00 1", "L1 07:30 4.5 h", "L1 12:00 3 h"]);
    });
    test("back to back they leave nothing between; a lane full all day has no free row", () => {
        expect(said(rowsOf([["1", booking("L1", 6, 9)], ["2", booking("L1", 9, 15)]]))).toEqual(["L1 06:00 1", "L1 09:00 2"]);
    });
    test("with no booking a lane is free a band at a time; with no bands declared, the board's own cut it", () => {
        expect(said(rowsOf([]))).toEqual(["L1 06:00 6 h", "L1 12:00 3 h"]);
        const own = rowsOf([], { bands: [] });
        expect(own.every(row => row.kind === "free")).toBe(true);
        expect(own.reduce((ms, row) => ms + row.until!.getTime() - row.at.getTime(), 0)).toBe(9 * HOUR);
    });
    test("by time, a booking before a run of the same time, then in the lanes' order; an offset lane's bins start at its own", () => {
        const lanes = [{ key: "L2", offset: 0 }, { key: "L1", offset: HALF / 2 }];
        expect(said(rowsOf([["1", booking("L2", 12, 15)]], { lanes }))).toEqual(["L2 06:00 6 h", "L1 06:15 6 h", "L2 12:00 1", "L1 12:15 3 h"]);
    });
    test("a booking of the day before that is still there takes the lane, and has no row", () => {
        const today = new Map<string, Booking>(), before = booking("L1", 22, 31, { day: 10 });
        expect(said(rowsOf([], { today, plan: [["0", before]] }))).toEqual(["L1 07:00 5 h", "L1 12:00 3 h"]);
    });
    test("a reservation's row says so, and no two rows share a key", () => {
        const rows = rowsOf([["1", booking("L1", 7, 8, { reserved: true })], ["2", booking("L1", 9, 10)]]);
        expect(rows.filter(row => row.booking !== undefined).map(row => row.kind)).toEqual(["reserved", "booking"]);
        expect(new Set(rows.map(row => row.key)).size).toBe(rows.length);
    });
});

describe("the bands", () => {
    const bookings = [["1", booking("L1", 7, 8, { quantity: 24, on: [["S", 24]] })], ["2", booking("L1", 9, 10, { quantity: 12, reserved: true })]] as const, plan = dayOf(bookings);
    test("each says what its bookings hold and how many runs are free; one with nothing in it is not drawn", () => {
        const bands = panelBands(rowsOf(bookings), plan, day, BANDS, ALL);
        expect(bands.map(band => [band.label, band.bookings, band.reserved, band.free])).toEqual([["Morning", 1, 1, 3], ["Afternoon", 0, 0, 1]]);
        const morning = rowsOf(bookings, { hours: { from: 6, to: 12 } });
        expect(panelBands(morning, plan, day, BANDS, ALL).map(band => band.label)).toEqual(["Morning"]);
    });
    test("its line has the quantity in its unit, its reservations where it has some, and says when it is folded", () => {
        const [first, second] = panelBands(rowsOf(bookings), plan, day, BANDS, ALL), quantity = first!.quantity;
        expect(panelBandLine(first!, "pal", false, "Reserved")).toBe(`${quantity} pal · 1 reserved · 3 free`);
        expect(panelBandLine(second!, "pal", true, "Reserved")).toBe("0 pal · 1 free · collapsed");
    });
    test("narrowed to a lane that has none of it, nothing is left", () => {
        expect(panelBands(rowsOf(bookings), plan, day, BANDS, { ...ALL, lanes: some(new Set(["L9"])) })).toEqual([]);
    });
});

// ── A booking's lines ──

const resource = (key: string, max = 60) => ({ key, label: `Row ${key}`, group: none, meta: none, note: none, min: 0, max, hold: variant("days", 1), jobs: [] }) as unknown as ResourceRow;
const move = (key: string, hour: number, quantity: number, flow: "in" | "out", id: string, d = 11): StockMove =>
    ({ resource: key, at: at(hour, d), quantity, flow: variant(flow, null), kind: flow === "in" ? "ins" : "outs", booking: id, label: id });
const BINS = Array.from({ length: 6 }, (_, i) => ({ from: at(i * 4), to: at((i + 1) * 4) }));
/** Resources that keep stock, each opening at a figure, with the day's moves; nothing past the day is read. */
function stocked(opening: Readonly<Record<string, number>>, moves: readonly StockMove[]): FiguresHolder {
    const views = new Map(Object.entries(opening).map(([key, quantity]) => [key, stockView({ stock: { at: at(0), quantity }, max: 60, bins: BINS, moves: moves.filter(m => m.resource === key) })]));
    return { stocked: true, unit: "pal", bins: BINS, loads: undefined, byKey: new Map(Object.keys(opening).map(key => [key, resource(key)])), stock: key => views.get(key), today: key => views.get(key), kinds: [] };
}
const kind = (flow: "in" | "out", held: [string, Booking][] = []) => ({ slot: flow === "in" ? "ins" : "outs", flow, held: dayOf(held) });

describe("a booking's lines", () => {
    test("one that lands says what its resource has with it, of the most, or how much it is over", () => {
        const both = booking("L1", 8, 9, { quantity: 34, on: [["A", 24], ["B", 10]] });
        const holder = stocked({ A: 16, B: 54 }, [move("A", 8, 24, "in", "1"), move("B", 8, 10, "in", "1"), move("A", 10, 6, "out", "9")]);
        expect(allocationLines(kind("in"), holder, "1", both, day)).toEqual([
            { key: "A", name: "Row A", quantity: 24, at: at(8), there: undefined, figure: { text: "40 of 60 pal", tone: undefined, quiet: false }, draft: true },
            { key: "B", name: "Row B", quantity: 10, at: at(8), there: undefined, figure: { text: "4 pal over", tone: "danger", quiet: false }, draft: true },
        ]);
    });
    test("one that fits as it lands is over where the day's later moves take its resource past its most; a later day's do not", () => {
        const own = booking("L1", 8, 9, { quantity: 40, on: [["A", 40]] }), then = (...moves: StockMove[]) =>
            allocationLines(kind("in"), stocked({ A: 16 }, [move("A", 8, 40, "in", "1"), ...moves]), "1", own, day)[0]!.figure;
        expect(then(move("A", 12, 8, "in", "2"))).toEqual({ text: "4 pal over", tone: "danger", quiet: false });
        expect(then(move("A", 10, 8, "out", "9"), move("A", 12, 8, "in", "2")).text).toBe("56 of 60 pal");
        const view = stockView({ stock: { at: at(0), quantity: 16 }, max: 60, bins: [{ from: at(0), to: at(24) }, { from: at(24), to: at(48) }], moves: [move("A", 8, 40, "in", "1"), move("A", 8, 8, "in", "2", 12)] });
        expect(peakFrom(view, view.steps[0]!)).toBe(56);
        expect(peakFrom(view, view.steps[1]!)).toBe(64);
    });
    test("one that draws says what is there as it does and what it leaves", () => {
        const [line] = allocationLines(kind("out"), stocked({ A: 40 }, [move("A", 10, 18, "out", "2")]), "2", booking("L1", 10, 13, { quantity: 18, on: [["A", 18]] }), day);
        expect([line!.there, line!.figure]).toEqual([{ text: "40 pal", tone: undefined, quiet: false }, { text: "22 pal", tone: undefined, quiet: false }]);
    });
    test("short, by no more than it draws: what one before it lacks is not its own", () => {
        const holder = stocked({ A: 10 }, [move("A", 7, 12, "out", "1"), move("A", 9, 5, "out", "2")]);
        const first = allocationLines(kind("out"), holder, "1", booking("L1", 7, 8, { quantity: 12, on: [["A", 12]] }), day)[0]!;
        const second = allocationLines(kind("out"), holder, "2", booking("L1", 9, 10, { quantity: 5, on: [["A", 5]] }), day)[0]!;
        expect([first.there!.text, first.figure]).toEqual(["10 pal", { text: "2 pal short", tone: "danger", quiet: false }]);
        expect([second.there!.text, second.figure.text]).toEqual(["0 pal", "5 pal short"]);
    });
    test("one that lands past what the board shows says so, quietly, in place of a figure", () => {
        const later = booking("L1", 8, 9, { quantity: 24, on: [["A", 24]], lands: [["A", at(9, 12)]] });
        const [line] = allocationLines(kind("in"), stocked({ A: 16 }, []), "1", later, day);
        expect([line!.at, line!.figure]).toEqual([at(9, 12), { text: "not in view", tone: undefined, quiet: true }]);
        expect(stockAt(stocked({ A: 16 }, []), "A", at(9, 12), day)).toBeUndefined();
    });
    test("resources that keep no stock say the day's load, as their rows on the Timeline do", () => {
        const load = (key: string, fill: number, bookings: bigint): [string, unknown] => [key, { resource: key, fill, bookings, hold: none, state: variant(bookings > 0n ? "loading" : "free", null) }];
        const loads = new SortedMap([load("A", 35, 2n), load("B", 64, 1n), load("C", 0, 0n)], byString) as unknown as SortedLoads;
        const holder: FiguresHolder = { stocked: false, unit: "m³", bins: [], loads, byKey: new Map(["A", "B", "C"].map(key => [key, resource(key)])), stock: () => undefined, today: () => undefined, kinds: [{ value: { labels: { reserved: "Reserved" } } }] as unknown as HolderBoard["kinds"] };
        const lines = allocationLines(kind("in"), holder, "1", booking("L1", 8, 9, { quantity: 9, on: [["A", 4], ["B", 3], ["C", 2]] }), day);
        expect(lines.map(({ figure }) => [figure.text, figure.tone])).toEqual([["35 m³ · takes 0–60", undefined], ["64 m³ · max 60 · 4 over", "danger"], ["takes 0–60 m³", undefined]]);
    });
    test("full is not over", () => {
        expect(ofMost(60, 60, "pal")).toEqual({ text: "60 of 60 pal", tone: undefined, quiet: false });
    });
    test("is a draft where how much is there, or when it lands, is not as the record has it", () => {
        const was = booking("L1", 8, 9, { quantity: 24, on: [["A", 24]] }), held = dayOf([["1", was]]);
        const drafted = (now: Booking, key = "A") => allocationDrafted(held, "1", now, key);
        expect(drafted(was)).toBe(false);
        expect(drafted(booking("L1", 8, 9, { quantity: 24, on: [["A", 20]] }))).toBe(true);
        expect(drafted(booking("L1", 8, 9, { quantity: 24, on: [["A", 24]], lands: [["A", at(12)]] }))).toBe(true);
        expect(drafted(booking("L1", 8, 9, { quantity: 24, on: [["A", 20], ["B", 4]] }), "B")).toBe(true);
        expect(allocationDrafted(dayOf([]), "1", was, "A")).toBe(true);
    });
});

describe("how many lines a row takes", () => {
    test("one an allocation, one more for what they leave, one for a booking on nothing and for a free row", () => {
        expect([
            undefined, booking("L1", 8, 9, { quantity: 24 }), booking("L1", 8, 9, { quantity: 24, on: [["A", 24]] }), booking("L1", 8, 9, { quantity: 24, on: [["A", 20]] }),
            booking("L1", 8, 9, { quantity: 24, on: [["A", 12], ["B", 12]] }), booking("L1", 8, 9, { quantity: 24, on: [["A", 12], ["B", 8]] }),
        ].map(rowLines)).toEqual([1, 1, 1, 2, 2, 3]);
    });
});

describe("a row's troubles", () => {
    test("each of its resources' first of the day, in words; none where they are all in order", () => {
        const holder = stocked({ A: 50, B: 1, C: 0 }, [move("A", 8, 16, "in", "1"), move("B", 7, 3, "out", "2")]);
        expect(rowTroubles(holder, booking("L1", 8, 9, { quantity: 20, on: [["A", 16], ["B", 2], ["C", 2]] }), day, "Reserved")).toEqual(["Row A: over max by 6 pal", "Row B: 2 short at 07:00"]);
        expect(rowTroubles(holder, booking("L1", 8, 9, { quantity: 2, on: [["C", 2]] }), day, "Reserved")).toEqual([]);
    });
});

describe("when an allocation lands", () => {
    test("its bin, on the day the board shows; its day otherwise; its time outside every bin", () => {
        expect(landingText({ bins: BINS }, at(9.5), day, "day")).toBe("08:00–12:00");
        expect(landingText({ bins: BINS }, at(23), day, "day")).toBe("20:00–24:00");
        expect(landingText({ bins: BINS }, at(9, 12), day, "day")).toBe("Wed 12");
        expect(landingText({ bins: BINS }, at(9.5), day, "week")).toBe("Tue 11");
        expect(landingText({ bins: BINS.slice(2) }, at(5), day, "day")).toBe("05:00");
        expect(binText({ from: at(0), to: at(4) })).toBe("00:00–04:00");
    });
});

describe("a panel run across", () => {
    const DAY = 24 * HOUR, from = at(0, 10), week = Array.from({ length: 7 }, (_, i) => ({ from: at(0, 10 + i), to: at(0, 11 + i) }));
    /** A window over whole days of May, with an amount in each. */
    const window = (lane: string, first: number, amounts: readonly number[], quantity = amounts.reduce((n, amount) => n + amount, 0)): Booking => ({
        ...booking(lane, 0, amounts.length * 24, { day: first, quantity, on: [[lane, amounts.reduce((n, amount) => n + amount, 0)]] }),
        end: some(at(0, first + amounts.length)), amounts: new SortedMap<Date, number>(amounts.map((amount, i): [Date, number] => [at(0, first + i), amount]), byDate),
    }) as unknown as Booking;
    const rows = (bookings: readonly (readonly [string, Booking])[], lanes = ["L1"]) => panelRows({
        day, hours: { from: 0, to: 24 }, bin: DAY, lanes: lanes.map(key => ({ key, offset: 0 })), today: new Map(bookings), plan: bookings, bands: dayBands(from, at(0, 17)), across: { from, count: 7 },
    });
    const told = (of: readonly TableRow[]) => of.map(({ lane, at: since, until, booking: id }) => `${lane} ${since.getUTCDate()} ${id ?? `free ${(until!.getTime() - since.getTime()) / DAY}`}`);

    test("a row a window, and one a run of days its lane has nothing in, whatever days that goes on into", () => {
        expect(told(rows([["1", window("L1", 11, [20, 20])], ["2", window("L1", 12, [5])]], ["L1", "L2"]))).toEqual(["L1 10 free 1", "L2 10 free 7", "L1 11 1", "L1 12 2", "L1 13 free 4"]);
    });
    test("one that started before the week is in its first day, and says its own start; its days there are taken", () => {
        const all = rows([["1", window("L1", 8, [1, 1, 1, 1])]]);
        expect(told(all)).toEqual(["L1 8 1", "L1 12 free 5"]);
        expect(all[0]!.slotAt).toEqual(from);
        expect(panelBands(all, dayOf([["1", window("L1", 8, [1, 1, 1, 1])]]), from, dayBands(from, at(0, 17)), ALL).map(({ label, rows: held }) => [label, held.length])).toEqual([["Mon 10", 1], ["Wed 12", 1]]);
    });
    test("its bands are the period's days, by name", () => {
        expect(dayBands(from, at(0, 13)).map(({ label, from: hour }) => [label.type === "some" ? label.value : "", hour])).toEqual([["Mon 10", 0], ["Tue 11", 24], ["Wed 12", 48]]);
    });
    test("its line: an amount a day, how long it is, what is in none, and its days over what the lane takes", () => {
        const plan = [["1", window("L1", 11, [40, 0, 30], 80)], ["2", window("L1", 13, [90, 90])]] as const, kind = { across: true, bin: DAY, today: { plan: dayOf(plan) } } as unknown as KindBoard;
        const holder = { bins: week, unit: "t", byKey: new Map([["L1", { ...resource("L1", 100) }]]) } as unknown as HolderBoard;
        expect(acrossLine(kind, holder, plan[0][1])).toEqual({ amounts: "40 · 0 · 30", length: "3 days", left: "10 t", over: ["over max by 20 t on Thu 13"] });
        expect(acrossLine(kind, holder, window("L2", 10, [5]))).toEqual({ amounts: "5", length: "1 day", left: undefined, over: [] });
    });
});
