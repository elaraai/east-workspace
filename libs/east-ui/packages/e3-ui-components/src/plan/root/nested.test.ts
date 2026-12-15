/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Unit tests for nested series shading (`nestedShadesOf`, #1816): count-shaded
 * nested rows omit empty buckets so columns with nothing draw nothing, while
 * booked and folded rows keep their existing semantics. And the rows in view
 * the reader reads around (`nestedViewOf`, `nestedViewShown`, #1438): never
 * more from the first than the view showed, whatever an unfold has laid out
 * since, and a links focus's gathered rows apart from the walk. And the lead
 * the reader hands on as a read leaves it (`nestedLeadReading`): one object
 * while a read is in flight, however often the reader is recomputed.
 */

import { describe, expect, test } from "vitest";
import { SortedMap, StringType, compareFor, none, some, variant } from "@elaraai/east";
import {
    createNestedViewStore, nestedLeadReading, nestedShadesOf, nestedViewOf, nestedViewShown, selectPrimaryShadeUse, shadeUsePriority,
    type PlanNestedLead,
} from "./nested.js";

const day = (text: string) => new Date(`${text}T00:00:00Z`);
const HOUR = 3_600_000;

describe("nested series shading (#1816)", () => {
    const october = { start: day("2026-10-01").getTime(), end: day("2026-11-01").getTime() };
    const november = { start: day("2026-11-01").getTime(), end: day("2026-12-01").getTime() };
    const buckets = [october, november];

    test("count shade omits empty buckets so empty columns draw nothing", () => {
        const tiles = new Map([
            [day("2026-10-05").getTime(), { count: 4, ms: 8 * HOUR, values: undefined }],
            [day("2026-11-02").getTime(), { count: 0, ms: 0, values: undefined }],
        ]);
        expect(nestedShadesOf(tiles, buckets, variant("count", null))).toEqual([
            { at: day("2026-10-01"), value: some(4), bars: none },
        ]);
        expect(nestedShadesOf(new Map(), buckets, variant("count", null))).toEqual([]);
    });

    test("booked shade keeps every bucket including 0% booked", () => {
        const tiles = new Map([
            [day("2026-10-05").getTime(), { count: 1, ms: 24 * HOUR, values: undefined }],
        ]);
        expect(nestedShadesOf(tiles, buckets, variant("booked", null))).toEqual([
            { at: day("2026-10-01"), value: some(24 / 744), bars: none },
            { at: day("2026-11-01"), value: some(0), bars: none },
        ]);
    });

    test("fold shade keeps none for missing buckets and preserves a genuine 0 value", () => {
        const tiles = new Map([
            [day("2026-10-05").getTime(), { count: 2, ms: 0, values: { sum: 0, min: 0, max: 0, last: 0 } }],
        ]);
        expect(nestedShadesOf(tiles, buckets, variant("fold", variant("sum", null)))).toEqual([
            { at: day("2026-10-01"), value: some(0), bars: none },
            { at: day("2026-11-01"), value: none, bars: none },
        ]);
    });

    test("fold shade emits none (hatch) instead of fake 0 when non-numeric tiles carry count > 0 but values === undefined", () => {
        const tiles = new Map([
            [day("2026-10-05").getTime(), { count: 5, ms: 0, values: undefined }],
        ]);
        for (const fold of ["sum", "mean", "min", "max", "last"] as const) {
            expect(nestedShadesOf(tiles, buckets, variant("fold", variant(fold, null)))).toEqual([
                { at: day("2026-10-01"), value: none, bars: none },
                { at: day("2026-11-01"), value: none, bars: none },
            ]);
        }
        // `count` fold still reports the item count
        expect(nestedShadesOf(tiles, buckets, variant("fold", variant("count", null)))).toEqual([
            { at: day("2026-10-01"), value: some(5), bars: none },
            { at: day("2026-11-01"), value: none, bars: none },
        ]);
    });

    test("fold mean divides sum by valued tile count rather than total count when a bucket mixes valued and unvalued tiles", () => {
        const tiles = new Map([
            [day("2026-10-05").getTime(), { count: 2, ms: 0, values: { sum: 100, min: 40, max: 60, last: 60 } }],
            [day("2026-10-12").getTime(), { count: 8, ms: 0, values: undefined }],
        ]);
        expect(nestedShadesOf(tiles, buckets, variant("fold", variant("mean", null)))).toEqual([
            { at: day("2026-10-01"), value: some(50), bars: none },
            { at: day("2026-11-01"), value: none, bars: none },
        ]);
    });

    test("bars shade folds per-key summary totals across multi-tile buckets matching foldBarCells semantics (#1983)", () => {
        // Two week tiles inside October:
        // Week 1 (2 instants): a = [2, 4], b = [1, 0]
        // Week 2 (1 instant):  a = [6], c = [3]  (b absent -> implicit 0, atLast false)
        const tiles = new Map([
            [day("2026-10-05").getTime(), {
                count: 2, ms: 0, values: undefined,
                byKey: new Map([
                    ["a", { count: 2, positive: 2, sum: 6, min: 2, max: 4, last: 4, atLast: true }],
                    ["b", { count: 2, positive: 1, sum: 1, min: 0, max: 1, last: 0, atLast: true }],
                ]),
            }],
            [day("2026-10-12").getTime(), {
                count: 1, ms: 0, values: undefined,
                byKey: new Map([
                    ["a", { count: 1, positive: 1, sum: 6, min: 6, max: 6, last: 6, atLast: true }],
                    ["c", { count: 1, positive: 1, sum: 3, min: 3, max: 3, last: 3, atLast: true }],
                ]),
            }],
        ]);
        const asObj = (fold: "sum" | "mean" | "min" | "max" | "last" | "count") => {
            const shades = nestedShadesOf(tiles, buckets, variant("bars", variant(fold, null)));
            expect(shades).toHaveLength(1);
            expect(shades[0]!.value).toEqual(none);
            expect(shades[0]!.bars.type).toBe("some");
            return Object.fromEntries(shades[0]!.bars.type === "some" ? shades[0]!.bars.value : []);
        };
        expect(asObj("sum")).toEqual({ a: 12, b: 1, c: 3 });
        expect(asObj("mean")).toEqual({ a: 4, b: 1 / 3, c: 1 });
        expect(asObj("min")).toEqual({ a: 2, b: 0, c: 0 });
        expect(asObj("max")).toEqual({ a: 6, b: 1, c: 3 });
        expect(asObj("last")).toEqual({ a: 6, b: 0, c: 3 });
        expect(asObj("count")).toEqual({ a: 3, b: 1, c: 1 });

        // Non-dict collection (byKey === undefined) falls back to scalar count shade.
        const nonDict = new Map([[day("2026-10-05").getTime(), { count: 5, ms: 0, values: undefined }]]);
        expect(nestedShadesOf(nonDict, buckets, variant("bars", variant("mean", null)))).toEqual([
            { at: day("2026-10-01"), value: some(5), bars: none },
        ]);
    });

    test("multi-use totals shading picks mean/sum over boundary min/max uses instead of merging distinct series", () => {
        const uses = [
            { shade: variant("fold", variant("min", null)) },  // 0: dailyMin (lo)
            { shade: variant("fold", variant("max", null)) },  // 1: dailyMax (hi)
            { shade: variant("fold", variant("mean", null)) }, // 2: dailyMean (line)
        ];
        expect(shadeUsePriority(uses[2]!.shade)).toBeGreaterThan(shadeUsePriority(uses[0]!.shade));
        expect(shadeUsePriority(uses[0]!.shade)).toBeGreaterThan(shadeUsePriority(variant("count", null)));
        expect(selectPrimaryShadeUse(uses, [0, 1, 2])).toBe(2);
        expect(selectPrimaryShadeUse(uses, [0, 1])).toBe(0);
        expect(selectPrimaryShadeUse(uses, [])).toBeUndefined();
    });
});

describe("the rows in view the nested series are read around (#1438)", () => {
    /** Rows laid out, by their keys. */
    const laid = (...keys: string[]) => keys.map((key) => ({ key }));
    const BEFORE = laid("h1", "h2", "h3", "h4");
    const view = nestedViewShown(laid("h2", "h3"), []);

    test("nothing laid out between them since: the view as told", () => {
        expect(nestedViewOf(view, BEFORE)).toEqual({ first: 1, last: 2 });
        expect(nestedViewOf(undefined, BEFORE)).toEqual({ first: 0, last: 0 });
    });

    test("rows an unfold laid out between its first and its last: no more from the first than it showed", () => {
        const unfolded = laid("h1", "h2", ...Array.from({ length: 400 }, (_x, i) => `h2-${i}`), "h3", "h4");
        expect(nestedViewOf(view, unfolded)).toEqual({ first: 1, last: 2 });
    });

    test("its last row laid out no more, or before its first: as many rows as it showed from the first, held to the rows laid out", () => {
        expect(nestedViewOf(view, laid("h1", "h2", "x", "y", "z"))).toEqual({ first: 1, last: 2 });
        expect(nestedViewOf(view, laid("h3", "h1", "h2", "x"))).toEqual({ first: 2, last: 3 });
        expect(nestedViewOf({ walked: { first: "h2", last: "gone", count: 9 }, apart: [] }, laid("h1", "h2", "x"))).toEqual({ first: 1, last: 2 });
    });

    test("its first row laid out no more: the view as it opens", () => {
        expect(nestedViewOf(view, laid("h1", "h3", "h4"))).toEqual({ first: 0, last: 0 });
    });

    test("the store tells a view that shows another number of rows, and none that shows the same", () => {
        const store = createNestedViewStore();
        let told = 0;
        store.subscribe(() => { told += 1; });
        store.set(view);
        store.set(nestedViewShown(laid("h2", "h3"), []));
        expect(told).toBe(1);
        store.set({ walked: { ...view.walked!, count: 5 }, apart: [] });
        expect(told).toBe(2);
    });

    // A links focus (#1680) gathers its family's rows from anywhere in the walk — hundreds of rows from one another, or
    // under a folded parent, which the walk lays out nowhere — so the rows it shows are no stretch of it.
    test("a links focus's gathered rows stand apart from the walk: none of them is a place in it, and the others' stretch counts the rows the walk lays out among them", () => {
        const walk = laid("h1", "h2", "h3", "h4", "h5", "h6");
        // Its gathered rows alone in view: no stretch of the walk, so no block of it is read for them.
        const gathered = nestedViewShown([], ["h5", "h1"]);
        expect(gathered).toEqual({ walked: undefined, apart: ["h5", "h1"] });
        const none = nestedViewOf(gathered, walk);
        expect(none.last).toBeLessThan(none.first);
        // Its other rows in view beside them, h2 to h6 less the h4 it gathered: the walk lays five rows out from the
        // first to the last, and the reader takes them all.
        const others = nestedViewShown(laid("h2", "h3", "h5", "h6"), ["h4"], walk);
        expect(others).toEqual({ walked: { first: "h2", last: "h6", count: 5 }, apart: ["h4"] });
        expect(nestedViewOf(others, walk)).toEqual({ first: 1, last: 5 });
        // With no focus the rows shown are next to one another in the walk: as many as are shown.
        expect(nestedViewShown(laid("h2", "h3"), []).walked).toEqual({ first: "h2", last: "h3", count: 2 });
    });

    test("the store tells a view whose gathered rows move, and none whose gathered rows are the same", () => {
        const store = createNestedViewStore();
        let told = 0;
        store.subscribe(() => { told += 1; });
        store.set(nestedViewShown([], ["h5", "h1"]));
        store.set(nestedViewShown([], ["h5", "h1"]));
        expect(told).toBe(1);
        store.set(nestedViewShown([], ["h5", "h2"]));
        expect(told).toBe(2);
        store.set(nestedViewShown(laid("h3"), ["h5", "h2"]));
        expect(told).toBe(3);
    });
});

describe("the lead the reader hands on as a read leaves it (#1438)", () => {
    /** A lead as a read lands it: its cells, at a version and a stamp, read in full. */
    const landed = (version: number, stamp: number): PlanNestedLead => ({
        cells: new Uint8Array([1, 2, 3]), shading: new SortedMap([], compareFor(StringType)), parents: new Map(), notices: [],
        resolution: "week", version, stamp, since: () => undefined, reading: false, covered: new Set(["M-1"]),
    });
    /** What the lead was made from: kept beside it, the very object. */
    const read = { what: "the read the lead was made from" };

    test("a read in flight after one has landed: the lead saying so, beside the same read, and that pair itself at every recompute while it is in flight", () => {
        const first = { read, lead: landed(3, 41) };
        // The reader keeps what it hands on as the last, and recomputes from it: a page evaluated again, a poll, a window.
        let last = nestedLeadReading(first, true);
        const reading = last;
        expect(reading).not.toBe(first);
        expect(reading.read).toBe(read);
        expect(reading.lead.reading).toBe(true);
        for (let recompute = 0; recompute < 5; recompute++) {
            last = nestedLeadReading(last, true);
            expect(last).toBe(reading);
            expect(last.lead).toBe(reading.lead);
        }
        // Everything else it says is the landed lead's, the very objects: the cells drawn, their version and stamp, what moved since.
        const kept = (lead: PlanNestedLead) => [
            lead.cells, lead.shading, lead.parents, lead.notices, lead.resolution, lead.version, lead.stamp, lead.since, lead.covered,
        ];
        kept(reading.lead).forEach((part, i) => expect(part).toBe(kept(first.lead)[i]));
    });

    test("a lead that says what the read says already is handed on as it is: landed, or in flight", () => {
        const first = { read, lead: landed(3, 41) };
        expect(nestedLeadReading(first, false)).toBe(first);
        const reading = nestedLeadReading(first, true);
        expect(nestedLeadReading(reading, true)).toBe(reading);
    });

    test("the read in flight fails, or lands the same as the last: a new lead, reading no more, at the same version and stamp, kept from then on", () => {
        const reading = nestedLeadReading({ read, lead: landed(3, 41) }, true);
        const after = nestedLeadReading(reading, false);
        expect(after).not.toBe(reading);
        expect(after.read).toBe(read);
        expect(after.lead).not.toBe(reading.lead);
        expect([after.lead.reading, after.lead.version, after.lead.stamp]).toEqual([false, 3, 41]);
        expect(nestedLeadReading(after, false)).toBe(after);
    });
});
