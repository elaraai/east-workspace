/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A panel's summary, pure (`summary.ts`, #2113): the columns and the figures each kind of panel asks of the board, the
 * bookings and the courses it is given with them, when the same is asked again, and what an answer is drawn as.
 */
import { describe, expect, test } from "vitest";
import { ArrayType, FloatType, NullType, SortedMap, decodeBeast2For, equalFor, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { AllocationSummaryContextTypeFor, type AllocationSummaryType } from "@elaraai/e3-ui/internal";
import { allocationContext, allocationDomain, compareString, kindValue, type Booking, type Panel } from "./model.js";
import { DAY, booking, on, payloadOf } from "./panels-chrome.test-utils.js";
import type { HolderBoard, KindBoard } from "./panels-board.js";
import type { StockView } from "./stock.js";
import { drawnSummary, encodeSummaryAsk, sameAsk, summaryAsk, summaryRun, type MadeSummary, type SummaryColumn, type SummaryValue } from "./summary.js";

const HOUR = 3_600_000;
type Answer = ValueTypeOf<typeof AllocationSummaryType>;
type AnswerBar = Answer["columns"][number];
const rows = (bookings: Readonly<Record<string, Booking>>) => new SortedMap<string, Booking>(Object.entries(bookings), compareString);
/** The board's payload, and a panel of it with a summary, which nothing here runs. */
const payload = payloadOf();
const SUMMARY = { title: "Load", of: () => { throw new Error("not run here"); }, stages: [], legend: none, open: true } as unknown as SummaryValue;
const panelOf = (slot: string) => ({ ...payload.panels.find(panel => panel.slot === slot)!, summary: some(SUMMARY) }) as unknown as Panel;

/** The deliveries as drafted: two on the plan day, one put down in part, and one the day after. */
const INS = rows({ a: booking("d1", on(0, 9), 60, "D-1", [["t1", 10], ["t2", 5]]), b: booking("d2", on(0, 11), 60, "D-2", [["t2", 7]]), c: booking("d1", on(1, 9), 60, "D-3", [["t1", 4]]) });
const TODAY = rows({ a: INS.get("a")!, b: INS.get("b")! });
/** A booking kind, as a board has it. */
function kindOf(over: Omit<Partial<KindBoard>, "plan"> & { readonly shown?: readonly string[]; readonly plan?: SortedMap<string, Booking>; readonly day?: SortedMap<string, Booking> } = {}): KindBoard {
    const value = kindValue(payload, 0), { shown, plan = INS, day = TODAY, ...rest } = over;
    return {
        slot: "ins", value, domain: allocationDomain(value.booking.rowType), context: allocationContext(value), lanes: "docks", holder: "racks", across: false, bin: HOUR / 2,
        plan: { bookings: plan }, today: { plan: { bookings: day } }, lanesShown: { keys: shown === undefined ? none : some(new Set(shown)) }, ...rest,
    } as unknown as KindBoard;
}
const view = (figures: readonly number[], opening = 0, steps: StockView["steps"] = []): StockView => ({ opening, steps, figures, landsAt: -1, left: opening, issue: undefined });
/** What the bookings are allocated to, as a board has it. */
const holderOf = (over: Partial<HolderBoard> = {}): HolderBoard => ({
    slot: "racks", kinds: [kindOf()], resources: payload.holders.get("racks")!.resources, unit: "t", stocked: true, stock: () => undefined, today: () => undefined, loads: undefined,
    bins: [0, 4, 8].map(hour => ({ from: on(0, hour), to: on(0, hour + 4) })), ...over,
}) as unknown as HolderBoard;
const figures = (ask: { readonly figures: ReadonlyMap<string, readonly number[]> } | undefined) => Object.fromEntries(ask!.figures);

describe("what a panel's summary is asked", () => {
    test("a panel with none asks nothing", () => {
        expect(summaryAsk(payload.panels[0]!, DAY, kindOf(), holderOf())).toBeUndefined();
    });
    test("one that runs down: a column a lane it shows, over its own hours, and what each lane's bookings put on each resource that day", () => {
        const kind = kindOf(), ask = summaryAsk(panelOf("docks"), DAY, kind, holderOf({ today: key => key === "t1" ? view([], 3) : undefined }))!;
        expect(ask.columns).toEqual([{ lane: some("d1"), from: on(0, 6), to: on(0, 22) }, { lane: some("d2"), from: on(0, 6), to: on(0, 22) }]);
        expect(figures(ask)).toEqual({ t1: [10, 0], t2: [5, 7], t3: [0, 0] });
        // The day's bookings alone, and the day's course of each resource that keeps stock.
        expect([ask.events.map(({ bookings }) => [...bookings.keys()]), ask.courses.map(([key, { opening }]) => [key, opening])]).toEqual([[["a", "b"]], [["t1", 3]]]);
        // A lane the rail hides is no column, and what is booked into it is in none.
        const narrowed = summaryAsk(panelOf("docks"), DAY, kindOf({ shown: ["d2"] }), holderOf())!;
        expect([narrowed.columns.map(({ lane }) => lane), figures(narrowed)]).toEqual([[some("d2")], { t1: [0], t2: [7], t3: [0] }]);
    });
    test("one that holds, with stock: a column a bin of the time it shows, the stock's own figures, and every booking with a part in it", () => {
        const stock = (key: string) => key === "t2" ? view([6, 9, 4], 6) : undefined;
        const early = booking("d1", on(-2, 9), 60, "D-0", [["t1", 2]]), across = booking("d1", on(-1, 23), 120, "D-8", [["t1", 2]]);
        // Booked the day before, and set to land in the time shown.
        const lands = { ...early, lands: new SortedMap<string, Date>([["t1", on(0, 5)]], compareString) } as Booking;
        const plan = rows({ ...Object.fromEntries(INS), early, across, lands }), ask = summaryAsk(panelOf("racks"), DAY, undefined, holderOf({ stock, kinds: [kindOf({ plan })] }))!;
        expect(ask.columns).toEqual([0, 4, 8].map(hour => ({ lane: none, from: on(0, hour), to: on(0, hour + 4) })));
        expect(figures(ask)).toEqual({ t1: [0, 0, 0], t2: [6, 9, 4], t3: [0, 0, 0] });
        expect(ask.courses.map(([key]) => key)).toEqual(["t2"]);
        const sent = decodeBeast2For(AllocationSummaryContextTypeFor({ ins: NullType }))(encodeSummaryAsk(ask));
        expect([...sent.bookings.ins.keys()]).toEqual(["a", "across", "b", "lands"]);
    });
    test("one that holds, with no stock: the plan day's load, for as long as it is held", () => {
        const loads = new Map([["t1", { fill: 24, hold: some({ from: on(0, 4), to: on(0, 8) }) }], ["t2", { fill: 9, hold: none }]]) as unknown as HolderBoard["loads"];
        const ask = summaryAsk(panelOf("racks"), DAY, undefined, holderOf({ stocked: false, loads }))!;
        expect([figures(ask), ask.courses]).toEqual([{ t1: [0, 24, 0], t2: [0, 0, 0], t3: [0, 0, 0] }, []]);
    });
    test("a kind that runs across: a column a bin, and what its bookings have on each lane in each", () => {
        const plan = rows({ a: { ...booking("t1", on(0, 4), 8 * 60, "D-1", []), amounts: new SortedMap<Date, number>([[on(0, 4), 6], [on(0, 8), 2]]) } as Booking });
        const ask = summaryAsk(panelOf("racks"), DAY, kindOf({ across: true, bin: 4 * HOUR, plan, day: plan }), holderOf())!;
        expect([ask.columns.length, figures(ask), ask.courses]).toEqual([3, { t1: [0, 6, 2], t2: [0, 0, 0], t3: [0, 0, 0] }, []]);
    });
    test("what the function is given reads back as it was asked: the day, each booking's roles, every resource, the figures, the courses and the unit", () => {
        const steps = [{ move: { resource: "t1", at: on(0, 9), quantity: 10, flow: variant("in", null), kind: "ins", booking: "a", label: "D-1" }, before: 3, after: 13 }] as unknown as StockView["steps"];
        const ask = summaryAsk(panelOf("docks"), DAY, kindOf(), holderOf({ today: key => key === "t1" ? view([], 3, steps) : undefined }))!;
        const sent = decodeBeast2For(AllocationSummaryContextTypeFor({ ins: NullType }))(encodeSummaryAsk(ask));
        expect([sent.day, sent.unit, [...sent.resources.keys()], sent.bookings.ins.get("a")!.lane, [...sent.bookings.ins.get("a")!.allocations]]).toEqual([DAY, "t", ["t1", "t2", "t3"], "d1", [["t1", 10], ["t2", 5]]]);
        expect(equalFor(ArrayType(FloatType))(sent.figures.get("t2")!, [5, 7])).toBe(true);
        expect([sent.courses.get("t1")!.opening, sent.courses.get("t1")!.steps.map(({ before, after }) => [before, after])]).toEqual([3, [[3, 13]]]);
    });
    test("the same is asked while the bookings, the figures and the columns hold, whatever the board was made again for", () => {
        const kind = kindOf(), holder = holderOf(), panel = panelOf("docks"), ask = () => summaryAsk(panel, DAY, kindOf({ context: kind.context, today: kind.today }), holder)!;
        expect(sameAsk(ask(), ask())).toBe(true);
        expect(sameAsk(ask(), summaryAsk(panel, DAY, kindOf({ context: kind.context, today: kind.today, shown: ["d1"] }), holder)!)).toBe(false);
        expect(sameAsk(ask(), summaryAsk(panel, on(1), kindOf({ context: kind.context, today: kind.today }), holder)!)).toBe(false);
        // An unsaved edit makes the bookings again.
        expect(sameAsk(ask(), summaryAsk(panel, DAY, kindOf({ context: kind.context, day: rows(Object.fromEntries(TODAY)) }), holder)!)).toBe(false);
    });
});

describe("what an answer is drawn as", () => {
    const words = { number: (value: number) => String(value), percent: (share: number) => `${Math.round(share * 100)}%` };
    const stage = (key: string, label: string) => ({ key, label: some(label), color: none });
    const stages = [stage("a", "Aisle A"), stage("b", "Aisle B")];
    const bar = (values: Readonly<Record<string, number>>, over: Partial<AnswerBar> = {}): AnswerBar => ({ values: new SortedMap(Object.entries(values), compareString), max: none, label: none, tone: none, ...over });
    const drawn = (columns: AnswerBar[], count = columns.length, note: Answer["note"] = none) => drawnSummary({ columns, note } as Answer, { stages } as unknown as SummaryValue, count, words);
    test("against its own capacity: its share printed, what it comes to and its parts said; with none, against the panel's fullest, its total printed", () => {
        expect(drawn([bar({ a: 36, b: 18 }, { max: some(80) })]).bars[0]).toMatchObject({ ceiling: 80, ring: undefined, label: "68%", says: "68% · 54 of 80 · Aisle A 36, Aisle B 18" });
        expect(drawn([bar({ a: 5 }), bar({ a: 12, b: 8 })]).bars.map(each => [each!.ceiling, each!.label, each!.says])).toEqual([[20, "5", "5 · Aisle A 5"], [20, "20", "20 · Aisle A 12, Aisle B 8"]]);
        // The app's own words are printed as they are.
        expect(drawn([bar({ a: 5 }, { max: some(10), label: some("half") })]).bars[0]).toMatchObject({ label: "half", says: "half · 5 of 10 · Aisle A 5" });
    });
    test("ringed where it comes to more than its capacity; an app's own tone rings it whatever its total says, and unrings it", () => {
        const tone = (type: "danger" | "warning" | "success") => some(variant(type, null)) as AnswerBar["tone"], rings = (columns: AnswerBar[]) => drawn(columns).bars.map(each => each!.ring);
        expect(rings([bar({ a: 10 }, { max: some(10) }), bar({ a: 11 }, { max: some(10) })])).toEqual([undefined, "over"]);
        expect(rings([bar({ a: 1 }, { max: some(10), tone: tone("danger") }), bar({ a: 1 }, { max: some(10), tone: tone("warning") }), bar({ a: 11 }, { max: some(10), tone: tone("success") })])).toEqual(["over", "warn", undefined]);
        expect(drawn([bar({ a: 1 }, { max: some(10), tone: tone("danger") })]).bars[0]!.says).toBe("10% · 1 of 10 · over · Aisle A 1");
        // Tenths that add up to the capacity are not over it.
        expect(rings([bar({ a: 0.1, b: 0.2 }, { max: some(0.3) })])).toEqual([undefined]);
    });
    test("a column it answers none for has no bar, one past the panel's is left out, and its note keeps a danger's or a warning's tone alone", () => {
        expect(drawn([bar({ a: 1 })], 3).bars.map(each => each === undefined)).toEqual([false, true, true]);
        expect(drawn([bar({ a: 1 }), bar({ a: 2 })], 1).bars).toHaveLength(1);
        const note = (type?: "danger" | "info") => drawn([], 0, some({ text: "Peak 4", tone: type === undefined ? none : some(variant(type, null)) }) as Answer["note"]).note;
        expect([note(), note("danger"), note("info")]).toEqual([{ text: "Peak 4", tone: undefined }, { text: "Peak 4", tone: "danger" }, { text: "Peak 4", tone: undefined }]);
        expect(drawn([]).note).toBeUndefined();
    });
    test("what a run changed of it: the bars that say otherwise or are ringed otherwise, and its words; nothing over other columns, nor where either could not be worked out", () => {
        const columns: SummaryColumn[] = [0, 4].map(hour => ({ lane: none, from: on(0, hour), to: on(0, hour + 4) })), said = (text: string) => some({ text, tone: none }) as Answer["note"];
        const made = (bars: AnswerBar[], note: Answer["note"] = none, of = columns): MadeSummary => ({ columns: of, drawn: drawn(bars, 2, note) });
        const was = made([bar({ a: 4 }, { max: some(10) }), bar({ a: 4, b: 2 }, { max: some(10) })], said("Peak 6"));
        expect(summaryRun(was, made([bar({ a: 4 }, { max: some(10) }), bar({ a: 4, b: 2 }, { max: some(10) })], said("Peak 6")))).toBeUndefined();
        // The same total split another way is a change, and so is a ring alone.
        expect(summaryRun(was, made([bar({ a: 4 }, { max: some(10) }), bar({ a: 3, b: 3 }, { max: some(10) })], said("Peak 6")))).toEqual({ bars: [false, true], note: false });
        expect(summaryRun(was, made([bar({ a: 4 }, { max: some(10), tone: some(variant("warning", null)) as AnswerBar["tone"] }), bar({ a: 4, b: 2 }, { max: some(10) })], said("Peak 7")))).toEqual({ bars: [true, false], note: true });
        const later = columns.map(({ lane, from, to }) => ({ lane, from: new Date(from.getTime() + 24 * HOUR), to: new Date(to.getTime() + 24 * HOUR) }));
        expect(summaryRun(was, made([bar({ a: 9 }, { max: some(10) }), bar({ a: 9 }, { max: some(10) })], none, later))).toBeUndefined();
        expect([summaryRun(undefined, was), summaryRun(was, { columns, drawn: undefined })]).toEqual([undefined, undefined]);
    });
});
