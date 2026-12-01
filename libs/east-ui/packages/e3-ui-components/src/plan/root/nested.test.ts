/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Unit tests for nested series shading (`nestedShadesOf`, #1816): count-shaded
 * nested rows omit empty buckets so columns with nothing draw nothing, while
 * booked and folded rows keep their existing semantics. And the rows in view
 * the reader reads around (`nestedViewOf`, #1438): never more from the first
 * than the view showed, whatever an unfold has laid out since.
 */

import { describe, expect, test } from "vitest";
import { none, some, variant } from "@elaraai/east";
import { createNestedViewStore, nestedShadesOf, nestedViewOf } from "./nested.js";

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
});

describe("the rows in view the nested series are read around (#1438)", () => {
    /** Rows laid out, by their keys. */
    const laid = (...keys: string[]) => keys.map((key) => ({ key }));
    const BEFORE = laid("h1", "h2", "h3", "h4");
    const view = { first: "h2", last: "h3", count: 2 };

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
        expect(nestedViewOf({ first: "h2", last: "gone", count: 9 }, laid("h1", "h2", "x"))).toEqual({ first: 1, last: 2 });
    });

    test("its first row laid out no more: the view as it opens", () => {
        expect(nestedViewOf(view, laid("h1", "h3", "h4"))).toEqual({ first: 0, last: 0 });
    });

    test("the store tells a view that shows another number of rows, and none that shows the same", () => {
        const store = createNestedViewStore();
        let told = 0;
        store.subscribe(() => { told += 1; });
        store.set(view);
        store.set({ ...view });
        expect(told).toBe(1);
        store.set({ ...view, count: 5 });
        expect(told).toBe(2);
    });
});
