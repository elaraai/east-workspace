/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Which fields of a record's rows are one value together (whole-values.ts):
 * over every way one kind, or two over one record, can name four fields; and
 * what each of the builders' kinds of events says of its own.
 */
import { describe, expect, test } from "vitest";
import { DateTimeType, DictType, FloatType, StringType, StructType, VariantType, compareFor, none, some, toEastTypeValue, type EastType, type ValueTypeOf, type option } from "@elaraai/east";
import type { ScheduleKindType } from "@elaraai/e3-ui/internal";
import { eventRoles, wholeValuesOf, type FieldRoles } from "./whole-values.js";

const byText = compareFor(StringType), sorted = (names: Iterable<string>): string[] => [...new Set(names)].sort(byText);

/** Each field with every one it goes with, by following who is named with whom until nothing is added. */
function reached(kinds: readonly FieldRoles[]): ReadonlyMap<string, readonly string[]> {
    const lists = kinds.flatMap(({ together }) => together ?? []), out = new Map<string, readonly string[]>();
    for (const name of lists.flat()) {
        let group = [name];
        for (let size = 0; size !== group.length;) { size = group.length; group = sorted([...group, ...lists.filter((list) => list.some((other) => group.includes(other))).flat()]); }
        out.set(name, group);
    }
    return out;
}

const FIELDS = ["a", "b", "c", "d"];
/** Every list of up to two of the four fields. */
const LISTS = [[], ...FIELDS.map((name) => [name]), ...FIELDS.flatMap((one) => FIELDS.filter((other) => byText(one, other) !== 0).map((other) => [one, other]))];
/** Every kind: no dates, a range or an instant; each place, with its dates; each amount. */
const KINDS: readonly FieldRoles[] = [undefined, { start: "a", end: "b" }, { start: "a", end: "a" }].flatMap((times) => LISTS.flatMap((place) => LISTS.map((amount) => ({
    together: [times === undefined ? place : [times.start, times.end, ...place], amount], times, quantity: amount[0],
}))));

describe("the values of several fields", () => {
    test("are the fields named together, one value where they share a field, each of them in one value only: of every kind, and of every two over one record", () => {
        let several = 0;
        const check = (kinds: readonly FieldRoles[]) => {
            const { ranges, together } = wholeValuesOf(kinds), groups = reached(kinds);
            const values = [...ranges.map(({ start, end, with: others = [] }) => ({ fields: [start, end, ...others], dated: true })), ...together.map(({ lead, with: others }) => ({ fields: [lead, ...others], dated: false }))];
            for (const { fields, dated } of values) {
                expect(sorted(fields)).toEqual(groups.get(fields[0]!));
                // Its dates are a kind's own start and end; and one that holds a start is read by its dates.
                const own = kinds.filter(({ times }) => times !== undefined && fields.includes(times.start));
                expect([dated, dated && !own.some(({ times }) => times!.start === fields[0] && times!.end === fields[1])]).toEqual([own.length > 0, false]);
                // No field is said twice, but an instant's, its start and its end.
                expect(fields.length - new Set(fields).size).toBe(dated && fields[0] === fields[1] ? 1 : 0);
            }
            // Each field of several is in one of them, and no other.
            for (const [name, group] of groups) {
                const within = values.filter(({ fields }) => fields.includes(name)).length, dated = kinds.some(({ times }) => times?.start === name);
                if (group.length > 1 || dated) { expect(within).toBe(1); several++; } else expect(within).toBe(0);
            }
        };
        for (const one of KINDS) check([one]);
        // (Every second kind in each of the two places, over every list of fields: 867 kinds, some 94,000 pairs.)
        for (let i = 0; i < KINDS.length; i += 2) for (let j = i % 4 === 0 ? 1 : 0; j < KINDS.length; j += 4) check([KINDS[i]!, KINDS[j]!]);
        expect(several).toBeGreaterThan(100_000);
    });

    test("read their dates from a kind that runs from a start to an end before one of instants, whichever is given first", () => {
        const run: FieldRoles = { together: [["start", "end", "press"]], times: { start: "start", end: "end" } };
        const due: FieldRoles = { together: [["start", "start", "bay"]], times: { start: "start", end: "start" } };
        for (const kinds of [[run, due], [due, run]]) {
            const { ranges, together } = wholeValuesOf(kinds);
            expect([ranges.map(({ start, end, with: others }) => [start, end, sorted(others ?? [])]), together]).toEqual([[["start", "end", ["bay", "press"]]], []]);
        }
    });

    test("are called the builder's own word where a quantity leads them, and nothing else is", () => {
        expect(wholeValuesOf([{ together: [["x", "y"], ["m3", "split"]], quantity: "m3" }], "Tonnes").together).toEqual([{ lead: "x", with: ["y"], label: undefined }, { lead: "m3", with: ["split"], label: "Tonnes" }]);
    });
});

describe("what a kind of events says of its fields", () => {
    const Row = StructType({ start: DateTimeType, end: DateTimeType, lane: StringType, tonnes: FloatType, split: DictType(StringType, FloatType), lands: DictType(StringType, DateTimeType), daily: DictType(DateTimeType, FloatType) });
    const roles = (named: Partial<ValueTypeOf<typeof ScheduleKindType>["schedule"]>, plan: { child?: string; lane?: string } = {}, row: EastType = Row) => eventRoles({
        schedule: { title: "title", start: "start", end: "end", resource: none, status: none, quantity: none, parts: [], withTimes: [], ...named },
        editing: { entryType: toEastTypeValue(row) },
        child: plan.child === undefined ? none : some({ field: plan.child, of: "machines" }),
        roles: { state: none, quantity: none, lane: (plan.lane === undefined ? none : some(plan.lane)) as option<string> },
    } as unknown as Parameters<typeof eventRoles>[0]);
    const times = { start: "start", end: "end" };

    test("a duty is placed by its shift and its group, and its person is a value of its own; a booking by its bay, beside its quantity, its split and when each part of it lands", () => {
        expect(roles({ resource: some("person"), withTimes: ["shift", "group"] })).toEqual({ together: [["start", "end", "shift", "group"], []], times, quantity: undefined });
        const booking = roles({ resource: some("bay"), withTimes: ["bay"], quantity: some("tonnes"), parts: ["split", "lands"] });
        expect(wholeValuesOf([booking], "Tonnes")).toEqual({ ranges: [{ ...times, with: ["bay"] }], together: [{ lead: "tonnes", with: ["split", "lands"], label: "Tonnes" }] });
    });

    test("an event on a Calendar or a Plan is placed by the row it is drawn on: its resource, the row beneath it and its lane", () => {
        expect(wholeValuesOf([roles({ resource: some("press") })])).toEqual({ ranges: [{ ...times, with: ["press"] }], together: [] });
        expect(wholeValuesOf([roles({ resource: some("press") }, { child: "machine", lane: "lane" })])).toEqual({ ranges: [{ ...times, with: ["press", "machine", "lane"] }], together: [] });
        expect(wholeValuesOf([roles({})])).toEqual({ ranges: [{ ...times, with: [] }], together: [] });
    });

    test("a delivery window, its quantity split by the day, is one value: its dates, its lane, its quantity and each day's — of a record of its own, or one of several kinds", () => {
        for (const row of [Row, VariantType({ window: Row, closure: StringType })]) {
            const { ranges, together } = wholeValuesOf([roles({ resource: some("lane"), withTimes: ["lane"], quantity: some("tonnes"), parts: ["daily"] }, {}, row)], "Tonnes");
            expect([ranges.map(({ start, end, with: others }) => [start, end, sorted(others ?? [])]), together]).toEqual([[["start", "end", ["daily", "lane", "tonnes"]]], []]);
        }
    });
});
