/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * A page's filters' rules (`filters.ts`, #1673): the page's starting filters
 * as a reader's; adding, changing, removing
 * and clearing; which apply to a source — for a visual, all but the one its
 * own click made, whose groups it marks; the one condition a visual of a
 * source prints them as — which narrows its program as each filter would;
 * the window they hold a source's date to, with what they say besides; and
 * a filter in words, as its chip says it.
 */

import { describe, expect, it } from "vitest";
import {
    ArrayType, BooleanType, DateTimeType, DictType, FloatType, NullType, StringType, StructType, VariantType, checkJq, evaluateJq, isValueOf, none, printJq, some,
    toEastTypeValue, variant, type JqNode, type ValueTypeOf,
} from "@elaraai/east";
import { Studio } from "@elaraai/e3-ui";
import { utcAt as at } from "../../plan/plan.test-utils.js";
import { visualAnswerType } from "./ask.js";
import { formatters } from "@elaraai/east-ui-components";
import { queryWords } from "../model/words.js";
import {
    addFilter, changeFilter, clearFilters, filterChip, filterQuery, filterWords, filtersOn, markedBy, ownFilterAt, pageRange, printStateOf, removeFilter, selectOf,
    readerFilters, rowsKept, startingOf, whereOf,
    type PageFilter,
} from "./filters.js";
import { summaryAt } from "../model/summaries.js";
import { checkSteps } from "../steps/check.js";
import { fieldsOf } from "../steps/fields.js";
import type { StepQuery } from "../steps/values.js";
import { printVisual } from "./print.js";
import { printSourceOf } from "./source.js";
import { ORDERS_ROOT, ORDERS_SOURCE, condition } from "./visual.test-utils.js";
/** A filter the reader wrote on a source. */
const on = (source: string, where: string): PageFilter => ({ source, where: condition(where), from: none });
/** A list of filters, as their sources and their conditions' text. */
const said = (filters: readonly PageFilter[]) => filters.map((held) => `${held.source}: ${printJq(held.where).text}`);

const SA = on("orders", `.region == "SA"`);
const EXPORT = on("orders", ".export");
const RUNNING = on("assets", ".running");
const PAGE = [SA, RUNNING, EXPORT];

describe("a page's starting filters, as a reader's (#1673)", () => {
    it("are each on its source, by its condition, in their order — made by no visual's click, so every visual of the source narrows by it", () => {
        const starting = [
            { key: "f-sa", source: "orders", where: condition(`.region == "SA"`) },
            { key: "f-running", source: "assets", where: condition(".running") },
        ];
        const held = startingOf(starting);
        expect(said(held)).toEqual([`orders: .region == "SA"`, "assets: .running"]);
        expect(held.map((filter) => filter.from)).toEqual([none, none]);
        expect(said(filtersOn(held, "orders", "c-regions"))).toEqual([`orders: .region == "SA"`]);
        expect(startingOf([])).toEqual([]);
    });

    it("are a reader's until they hold filters of their own — none, once they cleared them", () => {
        const starting = startingOf([{ key: "f-sa", source: "orders", where: condition(`.region == "SA"`) }]);
        expect(said(readerFilters(undefined, starting))).toEqual([`orders: .region == "SA"`]);
        expect(said(readerFilters([RUNNING], starting))).toEqual(["assets: .running"]);
        expect(readerFilters([], starting)).toEqual([]);
    });
});

describe("a page's filters, edited", () => {
    it("adds a filter after the rest", () => {
        expect(said(addFilter([SA], RUNNING))).toEqual([`orders: .region == "SA"`, "assets: .running"]);
        expect(said(addFilter([], SA))).toEqual([`orders: .region == "SA"`]);
    });

    it("changes a filter in its place, and nothing for a place that holds none", () => {
        const big = on("orders", ".revenue > 60");
        expect(said(changeFilter(PAGE, 0, big))).toEqual(["orders: .revenue > 60", "assets: .running", "orders: .export"]);
        expect(said(changeFilter(PAGE, 3, big))).toEqual(said(PAGE));
        expect(said(changeFilter(PAGE, -1, big))).toEqual(said(PAGE));
    });

    it("removes a filter, and nothing for a place that holds none", () => {
        expect(said(removeFilter(PAGE, 1))).toEqual([`orders: .region == "SA"`, "orders: .export"]);
        expect(said(removeFilter(PAGE, 5))).toEqual(said(PAGE));
    });

    it("clears every filter, or one source's alone", () => {
        expect(clearFilters(PAGE)).toEqual([]);
        expect(said(clearFilters(PAGE, "orders"))).toEqual(["assets: .running"]);
        expect(said(clearFilters(PAGE, "stock"))).toEqual(said(PAGE));
    });

    it("leaves the filters it was given as they were", () => {
        const held = [...PAGE];
        addFilter(PAGE, SA);
        changeFilter(PAGE, 0, RUNNING);
        removeFilter(PAGE, 0);
        clearFilters(PAGE);
        expect(PAGE).toEqual(held);
    });
});

describe("the filters on a source", () => {
    it("are its own, in the page's order, and no other source's", () => {
        expect(said(filtersOn(PAGE, "orders"))).toEqual([`orders: .region == "SA"`, "orders: .export"]);
        expect(said(filtersOn(PAGE, "assets"))).toEqual(["assets: .running"]);
        expect(filtersOn(PAGE, "stock")).toEqual([]);
    });
});

describe("a visual's own filter: the one its click made (#1673)", () => {
    /** The regions list's: two regions it marks. */
    const CLICKED: PageFilter = { source: "orders", where: condition(`.region == "SA" or .region == "WA"`), from: some("c-regions") };
    const HELD = [SA, CLICKED, RUNNING, EXPORT];
    const NOW = at("2026-09-15T12:00:00");
    const texts = (nodes: readonly JqNode[]) => nodes.map((node) => printJq(node).text);

    it("is no narrowing of the visual whose click made it, and is every other visual's of its source", () => {
        expect(said(filtersOn(HELD, "orders", "c-regions"))).toEqual([`orders: .region == "SA"`, "orders: .export"]);
        expect(said(filtersOn(HELD, "orders", "c-months"))).toEqual([`orders: .region == "SA"`, `orders: .region == "SA" or .region == "WA"`, "orders: .export"]);
        expect(said(filtersOn(HELD, "orders"))).toEqual(said(filtersOn(HELD, "orders", "c-months")));
    });

    it("holds the groups the visual marks, each a condition any of which a row may pass; none where its click made none, or on another source", () => {
        expect(ownFilterAt(HELD, "orders", "c-regions")).toBe(1);
        expect(texts(markedBy(HELD, "orders", "c-regions"))).toEqual([`.region == "SA"`, `.region == "WA"`]);
        expect([ownFilterAt(HELD, "orders", "c-months"), markedBy(HELD, "orders", "c-months")]).toEqual([-1, []]);
        expect(ownFilterAt(HELD, "assets", "c-regions")).toBe(-1);
    });

    it("leaves the visual's state the page's other filters; every other visual's holds it, a month its window", () => {
        const july: PageFilter = { source: "orders", where: condition(`(.ordered_at | strftime("%Y-%m")) == "2026-07"`), from: some("c-months") };
        const held = [july, on("orders", `.region == "SA"`)];
        const own = printStateOf(held, "orders", ORDERS_SOURCE, NOW, "c-months");
        expect([texts(own.filters), own.range]).toEqual([[`.region == "SA"`], undefined]);
        const other = printStateOf(held, "orders", ORDERS_SOURCE, NOW, "c-regions");
        expect([texts(other.filters).length, other.range?.window]).toEqual([2, { from: at("2026-07-01T00:00:00"), to: at("2026-08-01T00:00:00") }]);
    });
});

describe("the one condition they print", () => {
    it("is none for a source with no filter, the filter's own for one, and every one a row must pass for several", () => {
        expect(selectOf(PAGE, "stock")).toBeUndefined();
        expect(printJq(selectOf(PAGE, "assets")!).text).toBe(".running");
        expect(printJq(selectOf(PAGE, "orders")!).text).toBe(`.region == "SA" and .export`);
        const three = addFilter(PAGE, on("orders", ".revenue > 60"));
        expect(printJq(selectOf(three, "orders")!).text).toBe(`.region == "SA" and .export and .revenue > 60`);
    });

    it("keeps a filter that is an any-of whole: it is one of the conditions a row must pass", () => {
        const either = [on("orders", `.region == "SA" or .region == "WA"`), EXPORT];
        expect(printJq(selectOf(either, "orders")!).text).toBe(`(.region == "SA" or .region == "WA") and .export`);
    });

    it("narrows a visual's program as each filter would: one select, after the visual's own filter", () => {
        const Row = StructType({ ordered_at: DateTimeType, region: StringType, revenue: FloatType, export: BooleanType });
        const ORDERS: ValueTypeOf<typeof Row>[] = [
            { ordered_at: at("2026-07-03T10:00:00"), region: "SA", revenue: 100, export: true },
            { ordered_at: at("2026-07-20T10:00:00"), region: "SA", revenue: 50, export: false },
            { ordered_at: at("2026-08-02T10:00:00"), region: "NSW", revenue: 70, export: true },
            { ordered_at: at("2026-08-09T10:00:00"), region: "SA", revenue: 20, export: true },
        ];
        const source = printSourceOf({
            key: "orders", name: "Orders", icon: "receipt", description: none,
            binding: { name: "orders", source: variant("value", [variant("field", "inputs"), variant("field", "orders")]), type: toEastTypeValue(ArrayType(Row)) },
            fields: [], range: some("ordered_at"),
        })!;
        const content = Studio.visual.of("orders", Studio.visual.kpi({ value: Studio.visual.sum("revenue") }), { where: condition(".revenue > 30") });
        if (content.type !== "visual") throw new Error("not a visual");
        const select = selectOf(PAGE, "orders")!;
        const printed = printVisual(content.value, source, { filters: [select] });
        if (printed.kind !== "asks") throw new Error(printed.kind);
        const program = printed.asks[0]!.program;
        // The visual's own filter, then the page's as one select.
        expect(program.split("\n").slice(0, 3)).toEqual([
            ".orders",
            "| map(select(.revenue > 30))",
            `| map(select(.region == "SA" and .export))`,
        ]);
        // South Australia's exports over 30: the first order alone.
        const checked = checkJq(program, StructType({ orders: ArrayType(Row) }), { root: true });
        expect(checked.diagnostics.filter((d) => d.severity.type === "error").map((d) => d.message)).toEqual([]);
        const type = checked.elementType === null ? undefined : visualAnswerType(checked.elementType);
        const answer = evaluateJq(checked, { orders: ORDERS });
        if (type === undefined || !isValueOf(answer, type)) throw new Error("not a visual's answer");
        expect((answer as ValueTypeOf<typeof type>).rows).toEqual([{ v0: 100, n: 1n }]);
    });
});

describe("the window a page's filters hold a source's date to", () => {
    /** The page's minute. */
    const NOW = at("2026-09-15T12:00:00");
    /** The range some conditions hold the orders' date to: its window, and the rest as jq. */
    const rangeOf = (...conditions: string[]) => {
        const range = pageRange(conditions.map(condition), ORDERS_SOURCE, NOW);
        return range === undefined ? undefined : { from: range.window.from, to: range.window.to, rest: range.rest.map((node) => printJq(node).text) };
    };

    it("reads a start and an end from a filter's two sides: on or after a date, before a date", () => {
        expect(rangeOf(`.ordered_at >= "2026-07-01" and .ordered_at < "2026-10-01"`))
            .toEqual({ from: at("2026-07-01T00:00:00"), to: at("2026-10-01T00:00:00"), rest: [] });
        // A date-time, with its offset or none.
        expect(rangeOf(`.ordered_at >= "2026-07-01T06:00:00Z"`, `.ordered_at < "2026-07-02T06:00:00"`))
            .toEqual({ from: at("2026-07-01T06:00:00"), to: at("2026-07-02T06:00:00"), rest: [] });
    });

    it("reads a year and a month as the window each is", () => {
        expect(rangeOf("(.ordered_at | year) == 2026")).toEqual({ from: at("2026-01-01T00:00:00"), to: at("2027-01-01T00:00:00"), rest: [] });
        expect(rangeOf(`(.ordered_at | strftime("%Y-%m")) == "2026-12"`)).toEqual({ from: at("2026-12-01T00:00:00"), to: at("2027-01-01T00:00:00"), rest: [] });
        expect(rangeOf(`(.ordered_at | strftime("%Y-%m")) == "2026-02"`)).toEqual({ from: at("2026-02-01T00:00:00"), to: at("2026-03-01T00:00:00"), rest: [] });
    });

    it("counts the last hours, days and weeks back from the page's minute, to now", () => {
        expect(rangeOf(`.ordered_at >= ($now | datetime_add(-6; "hour"))`)).toEqual({ from: at("2026-09-15T06:00:00"), to: NOW, rest: [] });
        expect(rangeOf(`.ordered_at >= ($now | datetime_add(-7; "day"))`)).toEqual({ from: at("2026-09-08T12:00:00"), to: NOW, rest: [] });
        expect(rangeOf(`.ordered_at >= ($now | datetime_add(-2; "week"))`)).toEqual({ from: at("2026-09-01T12:00:00"), to: NOW, rest: [] });
    });

    it("runs a window with a start and no end to now — or to its start, when that is still to come", () => {
        expect(rangeOf(`.ordered_at >= "2026-09-01"`)).toEqual({ from: at("2026-09-01T00:00:00"), to: NOW, rest: [] });
        expect(rangeOf(`.ordered_at >= "2026-10-01"`)).toEqual({ from: at("2026-10-01T00:00:00"), to: at("2026-10-01T00:00:00"), rest: [] });
    });

    it("has no window with no start: an end alone, no bound at all, or a source with no range field", () => {
        expect(rangeOf(`.ordered_at < "2026-10-01"`)).toBeUndefined();
        expect(rangeOf(`.region == "SA"`)).toBeUndefined();
        expect(rangeOf()).toBeUndefined();
        const undated = { ...ORDERS_SOURCE, range: undefined };
        expect(pageRange([condition(`.ordered_at >= "2026-07-01"`)], undated, NOW)).toBeUndefined();
    });

    it("narrows one window by several bounds: the latest start, the earliest end", () => {
        expect(rangeOf("(.ordered_at | year) == 2026", `.ordered_at >= "2026-07-01"`, `.ordered_at < "2026-10-01"`, `.ordered_at < "2026-11-01"`))
            .toEqual({ from: at("2026-07-01T00:00:00"), to: at("2026-10-01T00:00:00"), rest: [] });
    });

    it("keeps what the filters say besides, in their order: another field's test, an any-of, a form no row writes, a bound on another date", () => {
        expect(rangeOf(
            `.region == "SA" and .ordered_at >= "2026-07-01"`,
            `.ordered_at < "2026-10-01" and (.region == "SA" or .region == "WA")`,
            ".revenue > 60",
        )).toEqual({ from: at("2026-07-01T00:00:00"), to: at("2026-10-01T00:00:00"), rest: [`.region == "SA"`, `.region == "SA" or .region == "WA"`, ".revenue > 60"] });
        // An any-of that names the date is one condition, kept whole: it holds the date to no one window.
        expect(rangeOf(`.ordered_at >= "2026-07-01"`, `.ordered_at < "2026-08-01" or .region == "SA"`)?.rest).toEqual([`.ordered_at < "2026-08-01" or .region == "SA"`]);
        // A date the rows compare some other way.
        expect(rangeOf(`.ordered_at >= "2026-07-01"`, `.ordered_at > "2026-07-15"`)?.rest).toEqual([`.ordered_at > "2026-07-15"`]);
    });

    it("is the page's state for a visual of the source: its filters as they are, and their range", () => {
        const page = [on("orders", `.ordered_at >= "2026-07-01" and .region == "SA"`), RUNNING, on("orders", `.ordered_at < "2026-10-01"`)];
        const state = printStateOf(page, "orders", ORDERS_SOURCE, NOW);
        expect(state.filters.map((node) => printJq(node).text)).toEqual([`.ordered_at >= "2026-07-01" and .region == "SA"`, `.ordered_at < "2026-10-01"`]);
        expect([state.range?.window, state.range?.rest.map((node) => printJq(node).text)])
            .toEqual([{ from: at("2026-07-01T00:00:00"), to: at("2026-10-01T00:00:00") }, [`.region == "SA"`]]);
        // A source the page has no filter on: no filters, and no range.
        expect(printStateOf(page, "stock", ORDERS_SOURCE, NOW)).toEqual({ filters: [] });
    });
});

describe("a filter in words, as its chip says it", () => {
    const words = queryWords(formatters("en-AU"));
    const said = (where: string) => filterWords(condition(where), ORDERS_SOURCE, words);

    it("is the query builder's words for a condition its rows write: a test, a date's, several side by side — a group inside one in brackets", () => {
        expect(said(`.region == "SA"`)).toBe("region is SA");
        expect(said(".revenue >= 1000")).toBe("revenue is at least 1,000");
        expect(said(`.ordered_at >= ($now | datetime_add(-30; "day"))`)).toBe("ordered at is in the last 30 days");
        expect(said("(.ordered_at | year) == 2026")).toBe("ordered at is in 2026");
        expect(said(`.region == "SA" and .revenue > 60`)).toBe("region is SA and revenue is more than 60");
        expect(said(`.region == "SA" or .region == "WA"`)).toBe("region is SA or region is WA");
        expect(said(`.revenue > 60 and (.region == "SA" or .region == "WA")`)).toBe("revenue is more than 60 and (region is SA or region is WA)");
    });

    it("is its jq where the condition is no form the rows write", () => {
        expect(said(`.region | IN("SA", "NSW")`)).toBe(`.region | IN("SA", "NSW")`);
        expect(said(".revenue / .units > 20")).toBe(".revenue / .units > 20");
    });

    it("says a condition the filter holds twice once", () => {
        expect(said(`.region == "NSW" and (.ordered_at | year) == 2026 and .region == "NSW"`)).toBe("region is NSW and ordered at is in 2026");
    });
});

describe("a filter's chip: short, and whole on hover (#1673)", () => {
    const words = queryWords(formatters("en-AU"));
    const chip = (where: string) => {
        const held = filterChip(condition(where), ORDERS_SOURCE, words);
        return [held.words, held.whole];
    };

    it("says its first condition short — its field, then what it holds — with how many more it holds, each once; whole in the query builder's words", () => {
        expect(chip(`.region == "SA"`)).toEqual(["Region: SA", "region is SA"]);
        expect(chip(`.region != "SA"`)).toEqual(["Region: not SA", "region is not SA"]);
        expect(chip(".revenue >= 1000")).toEqual(["Revenue: at least 1,000", "revenue is at least 1,000"]);
        expect(chip(".units > 1")).toEqual(["Units: more than 1", "units is more than 1"]);
        expect(chip(`.ordered_at >= ($now | datetime_add(-1; "day"))`)).toEqual(["Ordered at: in the last 1 day", "ordered at is in the last 1 day"]);
        expect(chip("(.ordered_at | year) == 2026")).toEqual(["Ordered at: in 2026", "ordered at is in 2026"]);
        // Three conditions, one of them twice: two said, the first short.
        expect(chip(`.region == "NSW" and (.ordered_at | year) == 2026 and .region == "NSW"`)).toEqual(["Region: NSW +1", "region is NSW and ordered at is in 2026"]);
        expect(chip(`.region == "SA" or .region == "WA" or .region == "NSW"`)).toEqual(["Region: SA +2", "region is SA or region is WA or region is NSW"]);
    });

    it("is its jq both ways where the condition is no form the rows write", () => {
        expect(chip(`.region | IN("SA", "NSW")`)).toEqual([`.region | IN("SA", "NSW")`, `.region | IN("SA", "NSW")`]);
    });

    it("says a window of whole days once, as the days it holds — whole months, whole years, or the days, in the locale's own short forms — and its two conditions on its hover", () => {
        // A locale's range is spaced with its own spaces — thin ones, about a dash: read here as plain ones.
        const chip = (where: string) => {
            const held = filterChip(condition(where), ORDERS_SOURCE, words);
            return [held.words.replace(/\s/g, " "), held.whole];
        };
        const quarter = `.ordered_at >= "2026-07-01" and .ordered_at < "2026-10-01"`;
        const QUARTER = "ordered at is on or after 2026-07-01 and ordered at is before 2026-10-01";
        expect(chip(quarter)).toEqual(["Ordered at: July – Sept 2026", QUARTER]);
        // Its sides in either order, and with what else the filter holds: the window is one of the things it counts.
        expect(chip(`.ordered_at < "2026-10-01" and .ordered_at >= "2026-07-01"`)[0]).toBe("Ordered at: July – Sept 2026");
        expect(chip(`${quarter} and .region == "SA"`)).toEqual(["Ordered at: July – Sept 2026 +1", `ordered at is on or after 2026-07-01, ordered at is before 2026-10-01 and region is SA`]);
        expect(chip(`.region == "SA" and ${quarter}`)[0]).toBe("Region: SA +1");
        // One month, months of two years, whole years, and days that make no whole month.
        expect(chip(`.ordered_at >= "2026-07-01" and .ordered_at < "2026-08-01"`)[0]).toBe("Ordered at: July 2026");
        expect(chip(`.ordered_at >= "2025-11-01" and .ordered_at < "2026-02-01"`)[0]).toBe("Ordered at: Nov 2025 – Jan 2026");
        expect(chip(`.ordered_at >= "2026-01-01" and .ordered_at < "2027-01-01"`)[0]).toBe("Ordered at: 2026");
        expect(chip(`.ordered_at >= "2024-01-01" and .ordered_at < "2027-01-01"`)[0]).toBe("Ordered at: 2024–2026");
        expect(chip(`.ordered_at >= "2026-06-29" and .ordered_at < "2026-07-06"`)[0]).toBe("Ordered at: 29 June – 5 July 2026");
        expect(chip(`.ordered_at >= "2026-07-04" and .ordered_at < "2026-07-05"`)[0]).toBe("Ordered at: 4 July 2026");
    });

    it("says each side by itself where the two make no window of days: one side alone, either of which will do, an end no later than its start, a time of day, or a side said twice", () => {
        expect(chip(`.ordered_at >= "2026-07-01"`)[0]).toBe("Ordered at: on or after 2026-07-01");
        expect(chip(`.ordered_at >= "2026-07-01" or .ordered_at < "2026-01-01"`)[0]).toBe("Ordered at: on or after 2026-07-01 +1");
        expect(chip(`.ordered_at >= "2026-10-01" and .ordered_at < "2026-07-01"`)[0]).toBe("Ordered at: on or after 2026-10-01 +1");
        expect(chip(`.ordered_at >= "2026-07-01T09:00:00" and .ordered_at < "2026-10-01"`)[0]).toBe("Ordered at: on or after 2026-07-01T09:00:00 +1");
        expect(chip(`.ordered_at >= "2026-07-01" and .ordered_at >= "2026-08-01" and .ordered_at < "2026-10-01"`)[0]).toBe("Ordered at: on or after 2026-07-01 +2");
    });
});

describe("a filter as the query its condition rows edit", () => {
    const root = ORDERS_ROOT.type;
    /** A condition through the rows and back, as jq. */
    const through = (where: string) => {
        const query = filterQuery(condition(where), ORDERS_SOURCE, root);
        const back = whereOf(query, root);
        return [query.source, query.steps.map((step) => step.type), back === undefined ? undefined : printJq(back).text];
    };

    it("is its source's rows and one Keep rows where step, which reads back as the condition it was", () => {
        expect(through(`.region == "SA"`)).toEqual(["orders", ["filter"], `.region == "SA"`]);
        expect(through(`.region == "SA" and .revenue > 60`)).toEqual(["orders", ["filter"], `.region == "SA" and .revenue > 60`]);
        expect(through(`.region == "SA" or .region == "WA"`)).toEqual(["orders", ["filter"], `.region == "SA" or .region == "WA"`]);
        expect(through("(.ordered_at | year) == 2026")).toEqual(["orders", ["filter"], "(.ordered_at | year) == 2026"]);
        // One that counts back from now: its program binds `.now`, and the condition is the same.
        expect(through(`.ordered_at >= ($now | datetime_add(-30; "day"))`)).toEqual(["orders", ["filter"], `.ordered_at >= ($now | datetime_add(-30; "day"))`]);
    });

    it("holds a condition no row form says as a line of jq, and reads it back", () => {
        expect(through(`.region | IN("SA", "NSW")`)).toEqual(["orders", ["jq"], `.region | IN("SA", "NSW")`]);
        expect(through(".revenue / .units > 20")).toEqual(["orders", ["jq"], ".revenue / .units > 20"]);
    });

    it("starts a filter still to be written as an empty step, which holds no condition until it is finished", () => {
        const query = filterQuery(undefined, ORDERS_SOURCE, root);
        expect([query.source, query.steps.map((step) => step.type), whereOf(query, root)]).toEqual(["orders", ["filter"], undefined]);
    });

    it("keeps a host's rows standing: a step an edit left with no condition is given one empty row, as a filter still to be written starts; rows that stand, and a step of another kind, are as they were", () => {
        const one = filterQuery(condition(`.region == "SA"`), ORDERS_SOURCE, root);
        const [step] = one.steps;
        if (step?.type !== "filter") throw new Error("the filter's step is no Keep rows where step");
        // Its last condition removed.
        const none: StepQuery = { ...one, steps: [variant("filter", { ...step.value, conds: [] })] };
        const [kept] = rowsKept(none).steps;
        if (kept?.type !== "filter") throw new Error("the kept step is no Keep rows where step");
        // The same step, one row in it, its slots still to be chosen — so it holds no condition until it is finished.
        const slots = kept.value.conds.map((held) => (held.type === "test" ? [held.value.field.type, held.value.cmp.type, held.value.value.type] : held.type));
        expect([kept.value.id, slots, whereOf(rowsKept(none), root)]).toEqual([step.value.id, [["none", "none", "none"]], undefined]);
        // The row a filter still to be written starts with, in kind.
        const fresh = filterQuery(undefined, ORDERS_SOURCE, root).steps[0];
        expect(fresh?.type === "filter" ? fresh.value.conds.map((held) => held.type) : []).toEqual(["test"]);
        expect(rowsKept(one)).toBe(one);
        const jq: StepQuery = { source: "orders", steps: [variant("jq", { id: "s", text: "sort_by(.revenue)" })] };
        expect(rowsKept(jq)).toBe(jq);
    });

    it("reads no condition from a query that is not one narrowing of its rows", () => {
        const one = filterQuery(condition(`.region == "SA"`), ORDERS_SOURCE, root);
        expect(whereOf({ ...one, steps: [] }, root)).toBeUndefined();
        expect(whereOf({ ...one, steps: [...one.steps, ...one.steps] }, root)).toBeUndefined();
        // A line of jq that keeps no rows by a condition.
        expect(whereOf({ source: "orders", steps: [variant("jq", { id: "s", text: "sort_by(.revenue)" })] }, root)).toBeUndefined();
    });

    it("unwraps a keyed (Dict / Record) source with [.[]] so condition rows see its fields, fetch summaries, and read conditions back", () => {
        const TicketState = VariantType({ open: NullType, waiting: NullType, solved: NullType });
        const Ticket = StructType({ ticket_id: StringType, state: TicketState, opened_at: DateTimeType, age: FloatType });
        const ticketsSource = { key: "tickets", keyed: true, row: Ticket, range: "opened_at" } as const;
        const keyedRoot = StructType({ tickets: DictType(StringType, Ticket), now: DateTimeType });

        // Empty filter: leading [.[]] jq step followed by an empty filter step whose `before` shape lists every row field.
        const fresh = filterQuery(undefined, ticketsSource, keyedRoot);
        expect([fresh.source, fresh.steps.map((step) => step.type), whereOf(fresh, keyedRoot)]).toEqual(["tickets", ["jq", "filter"], undefined]);
        const checked = checkSteps(fresh, keyedRoot);
        expect(checked.errors).toBe(0);
        expect(fieldsOf(checked.stages[1]!.before).map((f) => f.ref)).toEqual(["ticket_id", "state", "opened_at", "age"]);
        // Summary for the filter step runs over `.tickets | [.[]]` so live value counts load.
        const summary = summaryAt(fresh, 1, keyedRoot);
        expect(summary?.prefix).toBe(".tickets\n| [.[]]");
        expect(summary?.shape.kind).toBe("rows");

        // Existing visual conditions (including closed-set Variant case and `$now`) round-trip as editable filter steps.
        const throughKeyed = (where: string) => {
            const query = filterQuery(condition(where), ticketsSource, keyedRoot);
            const back = whereOf(query, keyedRoot);
            return [query.source, query.steps.map((step) => step.type), back === undefined ? undefined : printJq(back).text];
        };
        expect(throughKeyed(`.state.type == "open"`)).toEqual(["tickets", ["jq", "filter"], `.state.type == "open"`]);
        expect(throughKeyed(`.opened_at >= ($now | datetime_add(-7; "day"))`)).toEqual(["tickets", ["jq", "filter"], `.opened_at >= ($now | datetime_add(-7; "day"))`]);
        expect(throughKeyed(`.ticket_id | IN("T-1", "T-2")`)).toEqual(["tickets", ["jq", "jq"], `.ticket_id | IN("T-1", "T-2")`]);

        // Removing the last condition keeps the leading [.[]] step intact and leaves one empty row.
        const edited = filterQuery(condition(`.state.type == "open"`), ticketsSource, keyedRoot);
        const filterStep = edited.steps[1]!;
        if (filterStep.type !== "filter") throw new Error("expected a filter step");
        const emptied: StepQuery = { ...edited, steps: [edited.steps[0]!, variant("filter", { ...filterStep.value, conds: [] })] };
        const kept = rowsKept(emptied);
        expect([kept.steps.map((step) => step.type), whereOf(kept, keyedRoot)]).toEqual([["jq", "filter"], undefined]);
    });
});
