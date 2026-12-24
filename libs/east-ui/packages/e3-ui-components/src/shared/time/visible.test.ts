/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { expect, test } from "vitest";
import { visibleSpan } from "./visible.js";

const MINUTE = 60_000;
const day = new Date("2027-05-11T00:00:00Z");
/** The clock times of a span shown. */
const clock = (span: { from: Date; to: Date }) => [span.from, span.to].map((d) => d.toISOString().slice(11, 16));

test("a timeline shows what its view leaves beside its first column, from where it is scrolled to", () => {
    // Half-hour bins of 48px: a view of 152 + 480 shows ten of them.
    const perPixel = (30 * MINUTE) / 48;
    expect(clock(visibleSpan(day, 0, 632, 152, perPixel))).toEqual(["00:00", "05:00"]);
    expect(clock(visibleSpan(day, 480, 632, 152, perPixel))).toEqual(["05:00", "10:00"]);
    expect(clock(visibleSpan(day, 24, 632, 152, perPixel))).toEqual(["00:15", "05:15"]);
});

test("a view no wider than its first column still shows a pixel: never an empty span, nor one that ends before it starts", () => {
    const span = visibleSpan(day, 0, 100, 152, MINUTE);
    expect(span.to.getTime() - span.from.getTime()).toBe(MINUTE);
});
