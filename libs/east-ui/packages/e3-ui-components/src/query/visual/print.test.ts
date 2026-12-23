/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The visual printer (#1670): every form's programs check against their
 * source's type, run over a fixture, and — a grouping or a total — split over
 * a large dataset's pieces.
 */

import { describe, expect, it } from "vitest";
import {
    ArrayType, BooleanType, DateTimeType, DictType, FloatType, IntegerType, OptionType, StringType, StructType,
    checkJq, evaluateJq, isValueOf, none, some, toEastTypeValue, variant,
    type EastType, type JqNode, type ValueTypeOf,
} from "@elaraai/east";
import { Studio } from "@elaraai/e3-ui";
import type { StudioSourceType } from "@elaraai/e3-ui/internal";
import { utcAt as at } from "../../plan/plan.test-utils.js";
import { draftPlan } from "../plan.js";
import { queryRoot } from "../one-shot.js";
import { visualAnswerType } from "./ask.js";
import { printStateOf } from "./filters.js";
import { periodWindow, printVisual, seriesIndexes, type PrintState, type PrintedVisual, type VisualAsk } from "./print.js";
import { limitedPairsProgram } from "./print-jq.js";
import { printSourceOf } from "./source.js";
import { condition } from "./visual.test-utils.js";

const Row = StructType({
    ordered_at: DateTimeType, region: StringType, customer: StringType, revenue: FloatType, units: IntegerType,
    export: BooleanType, margin: OptionType(FloatType), shipped_at: OptionType(DateTimeType),
});
type RowValue = ValueTypeOf<typeof Row>;

const ORDERS: RowValue[] = [
    { ordered_at: at("2026-07-03T10:00:00"), region: "SA", customer: "Northwind", revenue: 100.5, units: 3n, export: true, margin: some(0.2), shipped_at: some(at("2026-07-05T00:00:00")) },
    { ordered_at: at("2026-07-20T10:00:00"), region: "NSW", customer: "Harbour", revenue: 50, units: 1n, export: false, margin: none, shipped_at: none },
    { ordered_at: at("2026-08-02T10:00:00"), region: "SA", customer: "Summit", revenue: 70, units: 2n, export: true, margin: some(0.1), shipped_at: some(at("2026-08-09T00:00:00")) },
    { ordered_at: at("2025-07-10T10:00:00"), region: "VIC", customer: "Northwind", revenue: 40, units: 4n, export: true, margin: some(0.3), shipped_at: none },
];

/** A listed source over the orders, as a Studio surface lists it: its range the order's date, unless it is given another. */
function sourceOver(type: EastType, range: ValueTypeOf<typeof StudioSourceType>["range"] = some("ordered_at")): ValueTypeOf<typeof StudioSourceType> {
    return {
        key: "orders", name: "Orders", icon: "receipt", description: none,
        binding: { name: "orders", source: variant("value", [variant("field", "inputs"), variant("field", "orders")]), type: toEastTypeValue(type) },
        fields: [], range,
    };
}

const SOURCE = printSourceOf(sourceOver(ArrayType(Row)))!;
const ROOT = StructType({ orders: ArrayType(Row) });
/** The root of a program that reads the page's minute. */
const ROOT_NOW = StructType({ orders: ArrayType(Row), now: DateTimeType });
const WINDOW = { from: at("2026-07-01T00:00:00"), to: at("2026-10-01T00:00:00") };
/** The minute the page is read at. */
const NOW = at("2026-09-15T12:00:00");

/** A page's state: a filter that holds the orders' date to the quarter from July 2026, then the conditions given, a filter each. */
function quarter(...more: readonly JqNode[]): PrintState {
    const held = [condition(`.ordered_at >= "2026-07-01" and .ordered_at < "2026-10-01"`), ...more];
    return printStateOf(held.map((where) => ({ source: "orders", where, from: none })), "orders", SOURCE, NOW);
}

/** A visual's content's visual. */
function visualOf(content: ReturnType<typeof Studio.visual.of>) {
    if (content.type !== "visual") throw new Error("not a visual");
    return content.value;
}

/** The programs a printed visual asks. */
function asksOf(printed: PrintedVisual): readonly VisualAsk[] {
    if (printed.kind !== "asks") throw new Error(`printed ${printed.kind}`);
    return printed.asks;
}

/** A visual program's answer as these tests read it: its rows, its counts, and what a paged view's answers beside them. */
interface AnswerValue {
    readonly rows: readonly Readonly<Record<string, unknown>>[];
    readonly groups: bigint;
    readonly n: bigint;
    readonly [beside: string]: unknown;
}

/**
 * A program's answer over the fixture — at a minute, for one that reads
 * `.now` — once it checks against the root: the struct every visual program
 * answers, checked by its type.
 */
function answerOf(program: string, orders: unknown = ORDERS, root: EastType = ROOT, now?: Date): AnswerValue {
    const checked = checkJq(program, root, { root: true });
    const errors = checked.diagnostics.filter(d => d.severity.type === "error");
    expect(errors.map(e => e.message), program).toEqual([]);
    const type = checked.elementType === null ? undefined : visualAnswerType(checked.elementType);
    const answer = evaluateJq(checked, now === undefined ? { orders } : { orders, now });
    if (type === undefined || !isValueOf(answer, type)) throw new Error(`not a visual's answer: ${program}`);
    return answer as AnswerValue;
}

/** Whether a program splits over the orders' pieces, as the planner would cut a large dataset. */
function splits(program: string): boolean {
    const root = queryRoot([{ name: "orders", path: [variant("field", "orders")], type: toEastTypeValue(ArrayType(Row)) }]);
    const drafted = draftPlan(program, root);
    if ("result" in drafted) throw new Error("does not check");
    return drafted.draft.split.kind === "split";
}

const v = Studio.visual;

describe("printVisual", () => {
    it("prints a KPI's value, its compare a year ago and its trend, each over the window", () => {
        const kpi = visualOf(v.of("orders", v.kpi({ value: v.sum("revenue"), compare: v.sum("revenue", { period: "year_ago" }), trend: "ordered_at" })));
        const asks = asksOf(printVisual(kpi, SOURCE, quarter()));
        expect(asks.map(a => [a.role, a.period, a.values])).toEqual([["total", "current", [0]], ["total", "year_ago", [1]], ["trend", "current", [0]]]);
        expect(answerOf(asks[0]!.program).rows).toEqual([{ v0: 220.5, n: 3n }]);
        expect(answerOf(asks[1]!.program).rows).toEqual([{ v1: 40, n: 1n }]);
        // Three months: a week a bucket.
        expect(answerOf(asks[2]!.program).rows.map(r => r["v0"])).toEqual([100.5, 50, 70]);
        expect(asks.every(a => splits(a.program))).toBe(true);
    });

    it("prints a stacked column by month and region, the first value alone, its own filter and the page's applied", () => {
        const column = visualOf(v.of("orders", v.column({
            x: v.group("ordered_at", { bucket: "month" }), values: [v.sum("revenue"), v.count()], split: "region", stack: "stacked",
        }), { where: condition(".export") }));
        const asks = asksOf(printVisual(column, SOURCE, quarter(condition(`.region | IN("SA", "NSW")`))));
        expect(asks.map(a => [a.role, a.values])).toEqual([["groups", [0]]]);
        const answer = answerOf(asks[0]!.program);
        expect(answer.rows).toEqual([
            { g0: 2026n * 12n + 6n, g1: "SA", v0: 100.5, n: 1n },
            { g0: 2026n * 12n + 7n, g1: "SA", v0: 70, n: 1n },
        ]);
        expect([answer.groups, answer.n]).toEqual([2n, 2n]);
        expect(splits(asks[0]!.program)).toBe(true);
    });

    it("prints each series kind alike, and orders groups by their first value", () => {
        for (const kind of ["column", "bar", "line", "area"] as const) {
            const chart = visualOf(v.of("orders", v[kind]({ x: v.group("region", { sort: "high" }), values: [v.sum("revenue"), v.max("units")] })));
            const answer = answerOf(asksOf(printVisual(chart, SOURCE, { filters: [] }))[0]!.program);
            expect(answer.rows.map(r => r["g0"]), kind).toEqual(["SA", "NSW", "VIC"]);
            expect(answer.rows[0], kind).toEqual({ g0: "SA", v0: 170.5, v1: some(3n), n: 2n });
        }
    });

    it("prints a combo's columns and lines, a scatter's points with their split, and a pie with its total", () => {
        const combo = visualOf(v.of("orders", v.combo({ x: v.group("region"), columns: [v.left(v.sum("units"))], lines: [v.right(v.ratio("revenue", "units"))] })));
        expect(answerOf(asksOf(printVisual(combo, SOURCE, { filters: [] }))[0]!.program).rows[0]).toEqual({ g0: "NSW", v0: 1n, v1o: 50, v1p: 1n, n: 1n });

        // A combo's band asks its low and high in series order; a split series asks its own [x, field] program, sharing one when two split by the same field (#1873).
        const mixed = visualOf(v.of("orders", v.combo({
            x: v.group("ordered_at", { bucket: "month" }),
            series: [
                v.series(v.min("revenue"), { mark: "band", high: v.max("revenue") }),
                v.series(v.sum("units"), { mark: "points", split: "region" }),
                v.series(v.mean("revenue"), { mark: "line", split: "region" }),
                v.series(v.count(), { mark: "line", high: v.sum("nonexistent") }), // high kept unread on a non-band mark
            ],
        })));
        if (mixed.view.type !== "chart" || mixed.view.value.type !== "combo") throw new Error("not a combo");
        expect(seriesIndexes(mixed.view.value.value)).toEqual([
            { value: 0, high: 1 }, { value: 2, high: undefined }, { value: 3, high: undefined }, { value: 4, high: undefined },
        ]);
        const mixedAsks = asksOf(printVisual(mixed, SOURCE, { filters: [] }));
        expect(mixedAsks.map((a) => [a.role, a.split, a.values])).toEqual([
            ["groups", undefined, [0, 1, 4]],
            ["groups", "region", [2, 3]],
        ]);
        expect(mixedAsks.every((a) => splits(a.program))).toBe(true);
        expect(answerOf(mixedAsks[0]!.program).rows[0]).toEqual({ g0: 2025n * 12n + 6n, v0: some(40), v1: some(40), v4: 1n, n: 1n });
        expect(answerOf(mixedAsks[1]!.program).rows[0]).toEqual({ g0: 2025n * 12n + 6n, g1: "VIC", v2: 4n, v3s: 40, v3c: 1n, n: 1n });
        // A combo whose every series is split asks only its split programs; a missing split field or band high is refused.
        const onlySplit = visualOf(v.of("orders", v.combo({ x: v.group("ordered_at", { bucket: "month" }), series: [v.series(v.sum("units"), { split: "region" })] })));
        expect(asksOf(printVisual(onlySplit, SOURCE, { filters: [] })).map((a) => [a.split, a.values])).toEqual([["region", [0]]]);
        const missingSplit = visualOf(v.of("orders", v.combo({ x: v.group("region"), series: [v.series(v.sum("units"), { split: "no_such" })] })));
        expect(printVisual(missingSplit, SOURCE, { filters: [] })).toEqual({ kind: "missing", fields: ["no_such"] });
        const missingHigh = visualOf(v.of("orders", v.combo({ x: v.group("region"), series: [v.series(v.min("revenue"), { mark: "band", high: v.max("no_such") })] })));
        expect(printVisual(missingHigh, SOURCE, { filters: [] })).toEqual({ kind: "missing", fields: ["no_such"] });

        const scatter = visualOf(v.of("orders", v.scatter({ point: "customer", x: v.sum("units"), y: v.mean("revenue"), split: "region" })));
        expect(answerOf(asksOf(printVisual(scatter, SOURCE, { filters: [] }))[0]!.program).rows[0]).toEqual({ g0: "Harbour", s: "NSW", v0: 1n, v1s: 50, v1c: 1n, n: 1n });

        const pie = visualOf(v.of("orders", v.pie({ slice: v.group("region", { sort: "high", top: 2n }), value: v.sum("revenue"), donut: true })));
        const asks = asksOf(printVisual(pie, SOURCE, { filters: [] }));
        expect(asks.map(a => a.role)).toEqual(["groups", "total"]);
        expect(answerOf(asks[1]!.program).rows).toEqual([{ v0: 260.5, n: 4n }]);
        expect(asks.every(a => splits(a.program))).toBe(true);
    });

    it("prints a records page sorted newest first, a summary with its total row, and a pivot", () => {
        const records = visualOf(v.of("orders", v.records({ columns: ["customer", "revenue"], sort: "ordered_at", descending: true })));
        const page = answerOf(asksOf(printVisual(records, SOURCE, { filters: [] }))[0]!.program);
        expect(page.rows[0]).toEqual({ c0: "Summit", c1: 70 });
        expect([page.groups, page.n]).toEqual([4n, 4n]);

        const summary = visualOf(v.of("orders", v.summary({ rows: [v.group("region"), v.group("customer")], values: [v.mean("revenue"), v.distinct("customer")], total: true })));
        const asks = asksOf(printVisual(summary, SOURCE, { filters: [] }));
        expect(asks.map(a => a.role)).toEqual(["groups", "heads", "total"]);
        expect(answerOf(asks[0]!.program).rows[0]).toEqual({ g0: "NSW", g1: "Harbour", v0s: 50, v0c: 1n, v1: 1n, n: 1n });
        // The heads: the first group alone, a distinct count of its own — South Australia's two customers.
        expect(answerOf(asks[1]!.program).rows[1]).toEqual({ g0: "SA", v0s: 170.5, v0c: 2n, v1: 2n, n: 2n });
        expect(answerOf(asks[2]!.program).rows).toEqual([{ v0s: 260.5, v0c: 4n, v1: 3n, n: 4n }]);
        expect(asks.every(a => splits(a.program))).toBe(true);
        // One group asks no heads.
        const flat = visualOf(v.of("orders", v.summary({ rows: [v.group("region")], values: [v.count()] })));
        expect(asksOf(printVisual(flat, SOURCE, { filters: [] })).map(a => a.role)).toEqual(["groups"]);

        const pivot = visualOf(v.of("orders", v.pivot({ rows: v.group("region"), columns: v.group("ordered_at", { bucket: "year" }), value: v.count(), heat: true })));
        expect(answerOf(asksOf(printVisual(pivot, SOURCE, { filters: [] }))[0]!.program).rows).toHaveLength(3);
    });

    it("prints a list with its caption, two values at most, and an optional field's present values", () => {
        const list = visualOf(v.of("orders", v.list({ item: v.group("customer"), caption: "region", values: [v.mean("margin"), v.count(), v.sum("units")], bar: true })));
        const answer = answerOf(asksOf(printVisual(list, SOURCE, { filters: [] }))[0]!.program);
        expect(answer.rows[0]).toEqual({ g0: "Harbour", c: "NSW", v0s: 0, v0c: 0n, v1: 1n, n: 1n });
    });

    it("orders groups high or low by a mean, a ratio and a least, made of their parts — a group with none last either way", () => {
        const order = (value: ReturnType<typeof v.count>, by: string, sort: "high" | "low") => {
            const list = visualOf(v.of("orders", v.list({ item: v.group(by, { sort }), values: [value] })));
            const ask = asksOf(printVisual(list, SOURCE, { filters: [] }))[0]!;
            expect(splits(ask.program)).toBe(true);
            return answerOf(ask.program).rows.map(r => r["g0"]);
        };
        // Margins: Northwind 0.2 and 0.3, Summit 0.1, Harbour none.
        expect(order(v.mean("margin"), "customer", "high")).toEqual(["Northwind", "Summit", "Harbour"]);
        expect(order(v.mean("margin"), "customer", "low")).toEqual(["Summit", "Northwind", "Harbour"]);
        expect(order(v.min("margin"), "customer", "high")).toEqual(["Northwind", "Summit", "Harbour"]);
        expect(order(v.min("margin"), "customer", "low")).toEqual(["Summit", "Northwind", "Harbour"]);
        // Revenue per unit: NSW 50, SA 34.1, VIC 10.
        expect(order(v.ratio("revenue", "units"), "region", "high")).toEqual(["NSW", "SA", "VIC"]);
        expect(order(v.ratio("revenue", "units"), "region", "low")).toEqual(["VIC", "SA", "NSW"]);
    });

    it("orders each period's program by the first of the visual's values it holds", () => {
        const column = visualOf(v.of("orders", v.column({ x: v.group("customer", { sort: "high" }), values: [v.sum("revenue", { period: "year_ago" }), v.count()] })));
        const asks = asksOf(printVisual(column, SOURCE, quarter()));
        expect(asks.map(a => [a.period, a.values])).toEqual([["year_ago", [0]], ["current", [1]]]);
        // This quarter's orders: one each; a year before, Northwind's alone.
        expect(answerOf(asks[1]!.program).rows.map(r => [r["g0"], r["v1"]])).toEqual([["Harbour", 1n], ["Northwind", 1n], ["Summit", 1n]]);
        expect(answerOf(asks[0]!.program).rows.map(r => [r["g0"], r["v0"]])).toEqual([["Northwind", 40]]);
    });

    it("asks a paged view's values over two periods in one program, each over its own period's rows, ordered by the first — a group one period lacks still listed (#1667)", () => {
        const list = visualOf(v.of("orders", v.list({ item: v.group("customer", { sort: "high" }), values: [v.sum("revenue", { period: "year_ago" }), v.count()] })));
        const asks = asksOf(printVisual(list, SOURCE, quarter()));
        expect(asks.map(a => [a.role, a.period, a.values])).toEqual([["groups", "current", [0, 1]]]);
        expect(splits(asks[0]!.program)).toBe(true);
        // A year before, Northwind's order alone; this quarter, one each: a value its period has none of is none, never a zero.
        const answer = answerOf(asks[0]!.program);
        expect(answer.rows.map(r => [r["g0"], r["v0"], r["v1"], r["n"]])).toEqual([
            ["Northwind", some(40), some(1n), 2n], ["Harbour", none, some(1n), 1n], ["Summit", none, some(1n), 1n],
        ]);
        expect([answer.groups, answer.n]).toEqual([3n, 4n]);
    });

    it("lists a list's items when it has no values", () => {
        const list = visualOf(v.of("orders", v.list({ item: v.group("region"), values: [] })));
        const asks = asksOf(printVisual(list, SOURCE, { filters: [] }));
        expect(asks.map(a => [a.role, a.period, a.values])).toEqual([["groups", "current", []]]);
        expect(answerOf(asks[0]!.program).rows).toEqual([{ g0: "NSW", n: 1n }, { g0: "SA", n: 2n }, { g0: "VIC", n: 1n }]);
    });

    it("counts an optional field's present values: none dropped, false kept", () => {
        const Flagged = StructType({ ordered_at: DateTimeType, flag: OptionType(BooleanType) });
        const flagged = printSourceOf(sourceOver(ArrayType(Flagged)))!;
        const kpi = visualOf(v.of("orders", v.kpi({ value: v.distinct("flag") })));
        const rows = [{ ordered_at: at("2026-07-03T10:00:00"), flag: some(true) }, { ordered_at: at("2026-07-04T10:00:00"), flag: some(false) }, { ordered_at: at("2026-07-05T10:00:00"), flag: none }];
        expect(answerOf(asksOf(printVisual(kpi, flagged, { filters: [] }))[0]!.program, rows, StructType({ orders: ArrayType(Flagged) })).rows).toEqual([{ v0: 2n, n: 3n }]);
    });

    it("buckets an optional date, and drops the rows that have none", () => {
        const shipped = visualOf(v.of("orders", v.column({ x: v.group("shipped_at", { bucket: "day" }), values: [v.count()] })));
        const answer = answerOf(asksOf(printVisual(shipped, SOURCE, { filters: [] }))[0]!.program);
        expect([answer.groups, answer.n]).toEqual([2n, 2n]);
    });

    it("reads a Dict's rows as its values, and no rows of a source that holds none", () => {
        const keyed = printSourceOf(sourceOver(DictType(StringType, Row)))!;
        expect(keyed.keyed).toBe(true);
        const chart = visualOf(v.of("orders", v.bar({ x: v.group("region"), values: [v.count()] })));
        const map = new Map(ORDERS.map((row, i) => [`o${i}`, row]));
        const answer = answerOf(asksOf(printVisual(chart, keyed, { filters: [] }))[0]!.program, map, StructType({ orders: DictType(StringType, Row) }));
        expect(answer.n).toBe(4n);
        expect(printSourceOf(sourceOver(DictType(StringType, StringType)))).toBeUndefined();
    });

    it("reads a field whose name jq can't read bare", () => {
        const Named = StructType({ ordered_at: DateTimeType, "net revenue": FloatType, "unit.price": FloatType });
        const named = printSourceOf(sourceOver(ArrayType(Named)))!;
        const kpi = visualOf(v.of("orders", v.kpi({ value: v.sum("net revenue"), compare: v.max("unit.price") })));
        const asks = asksOf(printVisual(kpi, named, { filters: [] }));
        const rows = [{ ordered_at: at("2026-07-03T10:00:00"), "net revenue": 10, "unit.price": 2.5 }, { ordered_at: at("2026-07-04T10:00:00"), "net revenue": 5, "unit.price": 4 }];
        expect(answerOf(asks[0]!.program, rows, StructType({ orders: ArrayType(Named) })).rows).toEqual([{ v0: 15, v1: some(4), n: 2n }]);
    });

    it("binds .now first where a filter reads $now, and says each program reads it (#1670)", () => {
        // The last 14 days, at the minute the page asks: August's order alone.
        const recent = condition(`.ordered_at >= ($now | datetime_add(-14; "day"))`);
        const NOW = at("2026-08-10T00:00:00");
        const CLOCKED = StructType({ orders: ArrayType(Row), now: DateTimeType });
        const kpi = visualOf(v.of("orders", v.kpi({ value: v.sum("revenue"), trend: "ordered_at" }), { where: recent }));
        const asks = asksOf(printVisual(kpi, SOURCE, { filters: [] }));
        expect(asks.map(a => [a.readsNow, a.program.split("\n").slice(0, 2).join("\n")])).toEqual([
            [true, ".now as $now\n| .orders"], [true, ".now as $now\n| .orders"],
        ]);
        expect(answerOf(asks[0]!.program, ORDERS, CLOCKED, NOW).rows).toEqual([{ v0: 70, n: 1n }]);
        expect(asks.every(a => splits(a.program))).toBe(true);
        // A page's filter reads it alike; a visual whose filters read no $now binds nothing.
        const plain = visualOf(v.of("orders", v.kpi({ value: v.sum("revenue") })));
        expect(asksOf(printVisual(plain, SOURCE, { filters: [recent] })).map(a => a.readsNow)).toEqual([true]);
        expect(asksOf(printVisual(plain, SOURCE, { filters: [condition(".export")] })).map(a => [a.readsNow, a.program.startsWith(".orders")])).toEqual([[false, true]]);
    });

    it("says what it needs: an empty well, a field the source lacks, a window for another period", () => {
        expect(printVisual(visualOf(v.of("orders", v.column({ x: v.group("region"), values: [] }))), SOURCE, { filters: [] })).toEqual({ kind: "empty", wells: ["values"] });
        expect(printVisual(visualOf(v.of("orders", v.records({ columns: [] }))), SOURCE, { filters: [] })).toEqual({ kind: "empty", wells: ["columns"] });
        expect(printVisual(visualOf(v.of("orders", v.kpi({ value: v.sum("net_revenue") }))), SOURCE, { filters: [] })).toEqual({ kind: "missing", fields: ["net_revenue"] });
        expect(printVisual(visualOf(v.of("orders", v.kpi({ value: v.sum("revenue", { period: "previous" }) }))), SOURCE, { filters: [] })).toEqual({ kind: "window" });
    });

    it("says a group of no field is a well to fill, by its kind's field — what a dropped visual starts with (#1672)", () => {
        const empty = (content: ReturnType<typeof v.of>) => printVisual(visualOf(content), SOURCE, { filters: [] });
        const nothing = v.group("");
        expect(empty(v.of("orders", v.column({ x: nothing, values: [] })))).toEqual({ kind: "empty", wells: ["x", "values"] });
        expect(empty(v.of("orders", v.combo({ x: nothing, columns: [], lines: [] })))).toEqual({ kind: "empty", wells: ["x", "series"] });
        expect(empty(v.of("orders", v.scatter({ point: "", x: v.count(), y: v.count() })))).toEqual({ kind: "empty", wells: ["point"] });
        expect(empty(v.of("orders", v.pie({ slice: nothing, value: v.count() })))).toEqual({ kind: "empty", wells: ["slice"] });
        expect(empty(v.of("orders", v.pivot({ rows: v.group("region"), columns: nothing, value: v.count() })))).toEqual({ kind: "empty", wells: ["columns"] });
        expect(empty(v.of("orders", v.list({ item: nothing, values: [] })))).toEqual({ kind: "empty", wells: ["item"] });
        expect(empty(v.of("orders", v.summary({ rows: [], values: [] })))).toEqual({ kind: "empty", wells: ["rows", "values"] });
    });

    it("says a source with no date range has none to compare periods by, whatever the page's window", () => {
        const undated = printSourceOf(sourceOver(ArrayType(Row), none))!;
        const kpi = visualOf(v.of("orders", v.kpi({ value: v.sum("revenue"), compare: v.sum("revenue", { period: "year_ago" }) })));
        expect(printVisual(kpi, undated, quarter())).toEqual({ kind: "range" });
        expect(printVisual(kpi, undated, { filters: [] })).toEqual({ kind: "range" });
    });

    it("narrows the current period by the page's filters as they are; another period by the window moved in place of the date's bounds, the other conditions kept", () => {
        const kpi = visualOf(v.of("orders", v.kpi({ value: v.sum("revenue"), compare: v.sum("revenue", { period: "year_ago" }) }), { where: condition(".export") }));
        const [current, before] = asksOf(printVisual(kpi, SOURCE, quarter(condition(`.region != "NSW"`))));
        // The visual's own filter, then each of the page's, as it was written: no window besides.
        expect(current!.program.split("\n").slice(0, 4)).toEqual([
            ".orders",
            "| map(select(.export))",
            `| map(select(.ordered_at >= "2026-07-01" and .ordered_at < "2026-10-01"))`,
            `| map(select(.region != "NSW"))`,
        ]);
        // A year before: the visual's own filter and the page's other condition, then the window a year back.
        expect(before!.program.split("\n").slice(0, 4)).toEqual([
            ".orders",
            "| map(select(.export))",
            `| map(select(.region != "NSW"))`,
            `| map(select(.ordered_at >= "2025-07-01T00:00:00.000+00:00" and .ordered_at < "2025-10-01T00:00:00.000+00:00"))`,
        ]);
        expect([before!.period, answerOf(current!.program).rows, answerOf(before!.program).rows]).toEqual(["year_ago", [{ v0: 170.5, n: 2n }], [{ v1: 40, n: 1n }]]);
    });

    it("moves a window the page's filters count back from now: the current period's program reads `.now`, another period's is of fixed dates and does not", () => {
        // The last 60 days to 15 September: from 17 July, so the previous 60 days are from 18 May.
        const last = printStateOf([{ source: "orders", where: condition(`.ordered_at >= ($now | datetime_add(-60; "day"))`), from: none }], "orders", SOURCE, NOW);
        expect(last.range).toEqual({ window: { from: at("2026-07-17T12:00:00"), to: NOW }, rest: [] });
        const kpi = visualOf(v.of("orders", v.kpi({ value: v.count(), compare: v.count({ period: "previous" }) })));
        const [current, before] = asksOf(printVisual(kpi, SOURCE, last));
        expect([current!.readsNow, before!.readsNow]).toEqual([true, false]);
        expect(current!.program.split("\n").slice(0, 3)).toEqual([".now as $now", "| .orders", `| map(select(.ordered_at >= ($now | datetime_add(-60; "day"))))`]);
        expect(before!.program.split("\n").slice(0, 2)).toEqual([".orders", `| map(select(.ordered_at >= "2026-05-18T12:00:00.000+00:00" and .ordered_at < "2026-07-17T12:00:00.000+00:00"))`]);
        // 20 July and 2 August are in the last 60 days; 3 July is in the 60 before them.
        expect([answerOf(current!.program, ORDERS, ROOT_NOW, NOW).rows, answerOf(before!.program).rows]).toEqual([[{ v0: 2n, n: 2n }], [{ v1: 1n, n: 1n }]]);
    });

    it("asks a value over another period of a page whose filters hold its date to no window nothing: it says the page has none", () => {
        const kpi = visualOf(v.of("orders", v.kpi({ value: v.sum("revenue", { period: "previous" }) })));
        const region = printStateOf([{ source: "orders", where: condition(`.region == "SA"`), from: none }], "orders", SOURCE, NOW);
        expect([region.range, printVisual(kpi, SOURCE, region)]).toEqual([undefined, { kind: "window" }]);
    });
});

describe("printVisual's pages (#1667)", () => {
    // Revenue: SA 170.5 (Northwind 100.5, Summit 70), NSW 50 (Harbour), VIC 40 (Northwind, a year before).

    it("pages a list's items as the page says, counts them all, and answers its largest first value for its bar", () => {
        const list = visualOf(v.of("orders", v.list({ item: v.group("customer", { sort: "high" }), values: [v.sum("revenue")], bar: true })));
        const asks = asksOf(printVisual(list, SOURCE, { filters: [] }, { offset: 1, size: 1 }));
        expect(asks.map(a => a.role)).toEqual(["groups"]);
        expect(splits(asks[0]!.program)).toBe(true);
        // Northwind 140.5, Summit 70, Harbour 50: the second alone, of three.
        const answer = answerOf(asks[0]!.program);
        expect([answer.rows.map(r => r["g0"]), answer.groups, answer.n, answer["largest"]]).toEqual([["Summit"], 3n, 4n, some(140.5)]);
        // A list with no bar asks no largest.
        const plain = visualOf(v.of("orders", v.list({ item: v.group("customer"), values: [v.sum("revenue")] })));
        expect(Object.keys(answerOf(asksOf(printVisual(plain, SOURCE, { filters: [] }))[0]!.program))).toEqual(["rows", "groups", "n"]);
    });

    it("pages a group's first N, and answers Other — the rest folded — where the fold is exact", () => {
        const summary = visualOf(v.of("orders", v.summary({ rows: [v.group("region", { sort: "high", top: 2n })], values: [v.sum("revenue"), v.mean("units")] })));
        const answer = answerOf(asksOf(printVisual(summary, SOURCE, { filters: [] }))[0]!.program);
        expect([answer.rows.map(r => r["g0"]), answer.groups]).toEqual([["SA", "NSW"], 3n]);
        expect(answer["other"]).toEqual([{ v0: 40, v1s: 4n, v1c: 1n, n: 1n }]);
        // A page past the first N holds none of them.
        expect(answerOf(asksOf(printVisual(summary, SOURCE, { filters: [] }, { offset: 50, size: 50 }))[0]!.program).rows).toEqual([]);
        // A distinct count makes no fold: no Other is asked.
        const distinct = visualOf(v.of("orders", v.summary({ rows: [v.group("region", { top: 2n })], values: [v.distinct("customer")] })));
        expect(Object.keys(answerOf(asksOf(printVisual(distinct, SOURCE, { filters: [] }))[0]!.program))).toEqual(["rows", "groups", "n"]);
    });

    it("pages a summary of two groups by its heads, and asks the pairs under the page's heads, ordered alike", () => {
        const summary = visualOf(v.of("orders", v.summary({ rows: [v.group("region", { sort: "high" }), v.group("customer")], values: [v.sum("revenue")] })));
        const asks = asksOf(printVisual(summary, SOURCE, { filters: [] }, { offset: 0, size: 2 }));
        expect(asks.map(a => a.role)).toEqual(["groups", "heads"]);
        expect(asks.every(a => splits(a.program))).toBe(true);
        const [pairs, heads] = asks.map(a => answerOf(a.program));
        expect([heads!.rows.map(r => r["g0"]), heads!.groups]).toEqual([["SA", "NSW"], 3n]);
        expect([pairs!.rows.map(r => [r["g0"], r["g1"], r["v0"]]), pairs!.groups]).toEqual([[["SA", "Northwind", 100.5], ["SA", "Summit", 70], ["NSW", "Harbour", 50]], 3n]);
        // The next page: the third head, and its pairs.
        const next = asksOf(printVisual(summary, SOURCE, { filters: [] }, { offset: 2, size: 2 }));
        expect(next.map(a => answerOf(a.program).rows.map(r => r["g0"]))).toEqual([["VIC"], ["VIC"]]);
    });

    it("pages a pivot's rows over every column, asks its columns apart, and its heat ramp's top over every pair", () => {
        const pivot = visualOf(v.of("orders", v.pivot({ rows: v.group("region"), columns: v.group("ordered_at", { bucket: "year" }), value: v.count(), heat: true })));
        const asks = asksOf(printVisual(pivot, SOURCE, { filters: [] }, { offset: 0, size: 2 }));
        expect(asks.map(a => a.role)).toEqual(["groups", "columns"]);
        expect(asks.every(a => splits(a.program))).toBe(true);
        const [pairs, columns] = asks.map(a => answerOf(a.program));
        // NSW and SA of three; every pair's count is 1, 2 and 1, whose 95th percentile by nearest rank is 2.
        expect([pairs!.rows.map(r => [r["g0"], r["g1"], r["v0"]]), pairs!.groups, pairs!["heat"]]).toEqual([[["NSW", 2026n, 1n], ["SA", 2026n, 2n]], 3n, some(2n)]);
        expect([columns!.rows.map(r => [r["g0"], r["v0"]]), columns!.groups]).toEqual([[[2025n, 1n], [2026n, 3n]], 2n]);
        // Its rows past their first N fold into Other, a column each.
        const topped = visualOf(v.of("orders", v.pivot({ rows: v.group("region", { top: 1n }), columns: v.group("ordered_at", { bucket: "year" }), value: v.count() })));
        const first = answerOf(asksOf(printVisual(topped, SOURCE, { filters: [] }))[0]!.program);
        expect([first.rows.map(r => r["g0"]), first["other"]]).toEqual([["NSW"], [{ g1: 2025n, v0: 1n, n: 1n }, { g1: 2026n, v0: 2n, n: 2n }]]);
    });

    it("limits and orders split charts by distinct x categories rather than (x, split) pairs, and still splits across dataset pieces", () => {
        // Split column chart ordered high first: x = ordered_at (month), split = region.
        // July 2026 has SA (100.5) + NSW (50) = 150.5; Aug 2026 has SA (70); July 2025 has VIC (40).
        const splitCol = visualOf(v.of("orders", v.column({
            x: v.group("ordered_at", { bucket: "month", sort: "high" }),
            values: [v.sum("revenue")],
            split: "region",
        })));
        const asks = asksOf(printVisual(splitCol, SOURCE, { filters: [] }));
        expect(asks).toHaveLength(1);
        expect(splits(asks[0]!.program)).toBe(true);
        const ans = answerOf(asks[0]!.program);
        // 3 distinct months (not 4 (month, region) pairs), with July 2026's two region rows first.
        expect(ans.groups).toBe(3n);
        expect(ans.rows).toHaveLength(4);
        expect(ans.rows.slice(0, 2).map((r) => r["g1"])).toEqual(["NSW", "SA"]);

        // Cutting at limit=2 distinct x categories keeps ALL split rows of those 2 categories (3 rows, not 2 pairs).
        const program = limitedPairsProgram(
            [".orders"],
            SOURCE,
            [
                { field: "ordered_at", bucket: some(variant("month", null)), sort: variant("high", null), top: none },
                { field: "region", bucket: none, sort: variant("natural", null), top: none },
            ],
            [{ index: 0, value: v.sum("revenue") }],
            2,
        );
        expect(splits(program)).toBe(true);
        const limited = answerOf(program);
        expect(limited.groups).toBe(3n);
        expect(limited.rows).toHaveLength(3);
        expect(limited.rows.map((r) => r["g1"])).toEqual(["NSW", "SA", "SA"]);

        // Empty source: limitedPairsProgram returns 0 rows and groups: 0n.
        const empty = answerOf(program, []);
        expect([empty.rows, empty.groups]).toEqual([[], 0n]);

        // pairLimit caps heads as a strict prefix (at least 1 head) so every kept head keeps all of its split rows intact.
        // July 2026 has 2 rows (NSW, SA), Aug 2026 has 1 row (SA), July 2025 has 1 row (VIC).
        // With pairLimit = 2, only July 2026 (2 rows) fits; Aug 2026 would push total to 3 > 2.
        const pairCapped = limitedPairsProgram(
            [".orders"],
            SOURCE,
            [
                { field: "ordered_at", bucket: some(variant("month", null)), sort: variant("high", null), top: none },
                { field: "region", bucket: none, sort: variant("natural", null), top: none },
            ],
            [{ index: 0, value: v.sum("revenue") }],
            500,
            2,
        );
        expect(splits(pairCapped)).toBe(true);
        const cappedAns = answerOf(pairCapped);
        expect(cappedAns.groups).toBe(3n);
        expect(cappedAns.rows).toHaveLength(2);
        expect(cappedAns.rows.map((r) => [r["g0"], r["g1"]])).toEqual([[2026n * 12n + 6n, "NSW"], [2026n * 12n + 6n, "SA"]]);

        // Split distinct head ranking sums per-split distinct counts (matching client rankValuesOf).
        // Give region A one shared customer across 2 splits (sum = 2, union = 1) vs region B two customers in 1 split?
        // Better: Jul 2026 has Northwind (SA) + Harbour (NSW) = 2; Aug 2026 has Summit (SA) = 1.
        // Add a second split row with the same customer so sum-of-splits exceeds union distinct.
        const overlapOrders: RowValue[] = [
            { ordered_at: at("2026-07-05T00:00:00"), region: "SA", customer: "Shared", revenue: 10, units: 1n, export: true, margin: none, shipped_at: none },
            { ordered_at: at("2026-07-06T00:00:00"), region: "NSW", customer: "Shared", revenue: 10, units: 1n, export: true, margin: none, shipped_at: none },
            { ordered_at: at("2026-07-07T00:00:00"), region: "VIC", customer: "Shared", revenue: 10, units: 1n, export: true, margin: none, shipped_at: none },
            { ordered_at: at("2026-08-05T00:00:00"), region: "SA", customer: "C1", revenue: 10, units: 1n, export: true, margin: none, shipped_at: none },
            { ordered_at: at("2026-08-06T00:00:00"), region: "SA", customer: "C2", revenue: 10, units: 1n, export: true, margin: none, shipped_at: none },
        ];
        // July has union distinct = 1 ("Shared") but sum-of-split distinct = 3 (1+1+1); August has 2 in SA.
        // With sum-of-split alignment and limit = 1, July wins over August (3 > 2).
        const distinctProgram = limitedPairsProgram(
            [".orders"],
            SOURCE,
            [
                { field: "ordered_at", bucket: some(variant("month", null)), sort: variant("high", null), top: none },
                { field: "region", bucket: none, sort: variant("natural", null), top: none },
            ],
            [{ index: 0, value: v.distinct("customer") }],
            1,
        );
        expect(splits(distinctProgram)).toBe(true);
        const distinctAns = answerOf(distinctProgram, overlapOrders);
        expect(distinctAns.rows.map((r) => r["g0"])).toEqual([2026n * 12n + 6n, 2026n * 12n + 6n, 2026n * 12n + 6n]);

        // All-none optional values[0] (mean("margin") when every row in a group has margin: none) places last cleanly.
        const nullMeanProgram = limitedPairsProgram(
            [".orders"],
            SOURCE,
            [
                { field: "ordered_at", bucket: some(variant("month", null)), sort: variant("high", null), top: none },
                { field: "region", bucket: none, sort: variant("natural", null), top: none },
            ],
            [{ index: 0, value: v.mean("margin") }],
            500,
        );
        expect(splits(nullMeanProgram)).toBe(true);
        const nullMeanAns = answerOf(nullMeanProgram, overlapOrders);
        expect(nullMeanAns.groups).toBe(2n);
        expect(nullMeanAns.rows).toHaveLength(4);
    });

    it("sorts by display label in jq before top/Other/paging across date buckets, numbers, and optional fields, and still splits", () => {
        // Months: Jul 2025, Jul 2026, Aug 2026 -> A-to-Z is "August 2026", "July 2025", "July 2026".
        // With top = 2 on a summary, August 2026 and July 2025 are kept and July 2026 (150.5) folds into Other!
        const summaryMonth = visualOf(v.of("orders", v.summary({
            rows: [v.group("ordered_at", { bucket: "month", sort: "label", top: 2n })],
            values: [v.sum("revenue")],
            total: false,
        })));
        const monthAsks = asksOf(printVisual(summaryMonth, SOURCE, { filters: [] }));
        expect(monthAsks.every((a) => splits(a.program))).toBe(true);
        const monthAns = answerOf(monthAsks[0]!.program);
        expect(monthAns.rows.map((r) => r["g0"])).toEqual([2026n * 12n + 7n, 2025n * 12n + 6n]);
        expect(monthAns["other"]).toEqual([{ v0: 150.5, n: 2n }]);

        // Check every bucket unit + Integer + Option<DateTime> compiles, splits, and evaluates cleanly.
        for (const bucket of ["year", "quarter", "month", "day", "week", "hour"] as const) {
            const vis = visualOf(v.of("orders", v.list({
                item: v.group("ordered_at", { bucket, sort: "label", top: 2n }),
                values: [v.sum("revenue")],
            })));
            const asks = asksOf(printVisual(vis, SOURCE, { filters: [] }));
            expect(splits(asks[0]!.program), bucket).toBe(true);
            expect(answerOf(asks[0]!.program).rows.length, bucket).toBeGreaterThan(0);
        }

        // Integer field (units: 1, 2, 3 -> add 10 so label sort gives "1", "10", "2", "3", keeping "1" and "10" for top = 2).
        const intOrders: RowValue[] = [
            ...ORDERS,
            { ordered_at: at("2026-08-12T00:00:00"), region: "QLD", customer: "Ten", revenue: 10, units: 10n, export: false, margin: none, shipped_at: none },
        ];
        const intList = visualOf(v.of("orders", v.list({
            item: v.group("units", { sort: "label", top: 2n }),
            values: [],
        })));
        const intAsks = asksOf(printVisual(intList, SOURCE, { filters: [] }));
        expect(splits(intAsks[0]!.program)).toBe(true);
        expect(answerOf(intAsks[0]!.program, intOrders).rows.map((r) => r["g0"])).toEqual([1n, 10n]);

        // Option<String> field (note: some("Alpha"), some("Zebra"), none -> "Alpha" < "Zebra" < "no data", so top = 2 keeps Alpha & Zebra).
        const OptRow = StructType({ note: OptionType(StringType), revenue: FloatType });
        const optSource = printSourceOf(sourceOver(ArrayType(OptRow), none))!;
        const optRoot = StructType({ orders: ArrayType(OptRow) });
        const optOrders = [
            { note: none, revenue: 10 },
            { note: some("Zebra"), revenue: 20 },
            { note: some("Alpha"), revenue: 30 },
        ];
        const optSummary = visualOf(v.of("orders", v.summary({
            rows: [v.group("note", { sort: "label", top: 2n })],
            values: [v.sum("revenue")],
            total: false,
        })));
        const optAsks = asksOf(printVisual(optSummary, optSource, { filters: [] }));
        const optPlan = draftPlan(optAsks[0]!.program, queryRoot([{ name: "orders", path: [variant("field", "orders")], type: toEastTypeValue(ArrayType(OptRow)) }]));
        expect("result" in optPlan ? false : optPlan.draft.split.kind === "split").toBe(true);
        const optAns = answerOf(optAsks[0]!.program, optOrders, optRoot);
        expect(optAns.rows.map((r) => r["g0"])).toEqual([some("Alpha"), some("Zebra")]);
        expect(optAns["other"]).toEqual([{ v0: 10, n: 1n }]);
    });
});

describe("periodWindow", () => {
    it("moves a window back by its length, or a year", () => {
        expect(periodWindow(WINDOW, "previous")).toEqual({ from: at("2026-03-31T00:00:00"), to: WINDOW.from });
        expect(periodWindow(WINDOW, "year_ago")).toEqual({ from: at("2025-07-01T00:00:00"), to: at("2025-10-01T00:00:00") });
        expect(periodWindow(WINDOW, "current")).toBe(WINDOW);
    });
});

describe("printVisual's deck (#1879)", () => {
    /** A deck of the customers: its caption and group each its first order's, its status its region, read as asked; its revenue and orders, then its units as its fill. */
    const deckOf = (read: "latest" | "ranked") => visualOf(v.of("orders", v.deck({
        item: v.group("customer"), caption: "region", values: [v.sum("revenue"), v.count()], status: "region", read, fill: v.sum("units"), group: "export",
    })));

    it("asks every card in one program: its caption and group from its first row, its status from its latest by the source's date, its metrics then its fill", () => {
        const asks = asksOf(printVisual(deckOf("latest"), SOURCE, { filters: [] }));
        expect(asks.map((ask) => [ask.role, ask.values])).toEqual([["groups", [0, 1, 2]]]);
        expect(asks[0]!.program).toContain("t: (max_by(.ordered_at) | .region)");
        // Northwind: SA in July 2026, VIC a year before — its first row's and its latest are both SA's; the latest of a group's
        // rows is an option, which jq's `max_by` answers.
        expect(answerOf(asks[0]!.program).rows.map((r) => [r["g0"], r["c"], r["p"], r["t"], r["v0"], r["v1"], r["v2"]])).toEqual([
            ["Harbour", "NSW", false, some("NSW"), 50, 1n, 1n], ["Northwind", "SA", true, some("SA"), 140.5, 2n, 7n], ["Summit", "SA", true, some("SA"), 70, 1n, 2n],
        ]);
    });

    it("ranked, reads every value an item's rows hold, each once; so does latest over a source with no date range", () => {
        const values = (program: string) => answerOf(program).rows.map((r) => [r["g0"], r["t"]]);
        const ranked = asksOf(printVisual(deckOf("ranked"), SOURCE, { filters: [] }))[0]!.program;
        expect(values(ranked)).toEqual([["Harbour", ["NSW"]], ["Northwind", ["SA", "VIC"]], ["Summit", ["SA"]]]);
        const undated = printSourceOf(sourceOver(ArrayType(Row), none))!;
        const latest = asksOf(printVisual(deckOf("latest"), undated, { filters: [] }))[0]!.program;
        expect([latest.includes("max_by"), values(latest)]).toEqual([false, [["Harbour", ["NSW"]], ["Northwind", ["SA", "VIC"]], ["Summit", ["SA"]]]]);
    });

    it("asks no well but its item, and refuses a status field its source does not have", () => {
        const empty = visualOf(v.of("orders", v.deck({ item: v.group(""), values: [] })));
        expect(printVisual(empty, SOURCE, { filters: [] })).toEqual({ kind: "empty", wells: ["item"] });
        const missing = visualOf(v.of("orders", v.deck({ item: v.group("customer"), values: [], status: "state" })));
        expect(printVisual(missing, SOURCE, { filters: [] })).toEqual({ kind: "missing", fields: ["state"] });
    });

    it("sums an optional number field to none rather than 0 when every row in a group holds none (#1963)", () => {
        const Daily = StructType({ day: DateTimeType, units: OptionType(FloatType) });
        const dailySource = printSourceOf(sourceOver(ArrayType(Daily), some("day")))!;
        const chart = visualOf(v.of("orders", v.line({ x: v.group("day", { bucket: "day" }), values: [v.sum("units")] })));
        const rows = [
            { day: at("2026-07-01T00:00:00"), units: some(12) },
            { day: at("2026-07-02T00:00:00"), units: none },
        ];
        const asks = asksOf(printVisual(chart, dailySource, { filters: [] }));
        const ans = answerOf(asks[0]!.program, rows, StructType({ orders: ArrayType(Daily) }));
        expect(ans.rows.map((r) => r["v0"])).toEqual([some(12), none]);
    });
});
