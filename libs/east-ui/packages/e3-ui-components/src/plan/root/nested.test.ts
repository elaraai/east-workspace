/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Unit tests for nested series shading (`nestedShadesOf`, #1816): count-shaded
 * nested rows omit empty buckets so columns with nothing draw nothing, while
 * booked and folded rows keep their existing semantics.
 */

import { describe, expect, test } from "vitest";
import { none, some, variant } from "@elaraai/east";
import { nestedShadesOf } from "./nested.js";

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
