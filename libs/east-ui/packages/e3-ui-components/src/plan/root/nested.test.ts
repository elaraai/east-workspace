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
 * since, and a links focus's gathered rows apart from the walk.
 */

import { describe, expect, test } from "vitest";
import { none, some, variant } from "@elaraai/east";
import { createNestedViewStore, nestedShadesOf, nestedViewOf, nestedViewShown, selectPrimaryShadeUse, shadeUsePriority } from "./nested.js";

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
            { at: day("2026-10-01"), value: some(4) },
        ]);
        expect(nestedShadesOf(new Map(), buckets, variant("count", null))).toEqual([]);
    });

    test("booked shade keeps every bucket including 0% booked", () => {
        const tiles = new Map([
            [day("2026-10-05").getTime(), { count: 1, ms: 24 * HOUR, values: undefined }],
        ]);
        expect(nestedShadesOf(tiles, buckets, variant("booked", null))).toEqual([
            { at: day("2026-10-01"), value: some(24 / 744) },
            { at: day("2026-11-01"), value: some(0) },
        ]);
    });

    test("fold shade keeps none for missing buckets and preserves a genuine 0 value", () => {
        const tiles = new Map([
            [day("2026-10-05").getTime(), { count: 2, ms: 0, values: { sum: 0, min: 0, max: 0, last: 0 } }],
        ]);
        expect(nestedShadesOf(tiles, buckets, variant("fold", variant("sum", null)))).toEqual([
            { at: day("2026-10-01"), value: some(0) },
            { at: day("2026-11-01"), value: none },
        ]);
    });

    test("fold shade emits none (hatch) instead of fake 0 when non-numeric tiles carry count > 0 but values === undefined", () => {
        const tiles = new Map([
            [day("2026-10-05").getTime(), { count: 5, ms: 0, values: undefined }],
        ]);
        for (const fold of ["sum", "mean", "min", "max", "last"] as const) {
            expect(nestedShadesOf(tiles, buckets, variant("fold", variant(fold, null)))).toEqual([
                { at: day("2026-10-01"), value: none },
                { at: day("2026-11-01"), value: none },
            ]);
        }
        // `count` fold still reports the item count
        expect(nestedShadesOf(tiles, buckets, variant("fold", variant("count", null)))).toEqual([
            { at: day("2026-10-01"), value: some(5) },
            { at: day("2026-11-01"), value: none },
        ]);
    });

    test("fold mean divides sum by valued tile count rather than total count when a bucket mixes valued and unvalued tiles", () => {
        const tiles = new Map([
            [day("2026-10-05").getTime(), { count: 2, ms: 0, values: { sum: 100, min: 40, max: 60, last: 60 } }],
            [day("2026-10-12").getTime(), { count: 8, ms: 0, values: undefined }],
        ]);
        expect(nestedShadesOf(tiles, buckets, variant("fold", variant("mean", null)))).toEqual([
            { at: day("2026-10-01"), value: some(50) },
            { at: day("2026-11-01"), value: none },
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
