/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the time parts load east-ui-components' entry (its
 * formatters), which needs one as it loads.
 */

import { describe, it, expect } from "vitest";
import { DateTimeType, parseFor, variant } from "@elaraai/east";
import { MAX_BUCKETS, timeScale, timeStepOf, type ScaleStep } from "./scale.js";

const readDateTime = parseFor(DateTimeType);

/** An instant written as East prints a DateTime (UTC), read with East's own parser. */
function at(text: string): Date {
    const read = readDateTime(text);
    if (!read.success) throw new Error(read.error);
    return read.value;
}

/** A window cut into a step. Its resolution is a week, which no step below is cut by: the step stands in its place. */
const cut = (min: string, max: string, step: ScaleStep) => timeScale({ window: { min: at(min), max: at(max) }, resolution: "week", step })!;
const DAY = ["2027-05-11T00:00:00", "2027-05-12T00:00:00"] as const;
const MINUTE = 60_000;

describe("timeStepOf — an app's step as the scale's", () => {
    const from = at(DAY[0]);
    it.each([
        [variant("minutes", 30), "minute", 30], [variant("minutes", 60), "hour", 1], [variant("minutes", 90), "minute", 90], [variant("hours", 0.5), "minute", 30], [variant("hours", 4), "hour", 4],
        [variant("hours", 24), "day", 1], [variant("days", 0.5), "hour", 12], [variant("days", 1), "day", 1], [variant("days", 14), "week", 2], [variant("weeks", 1), "week", 1],
        [variant("months", 1), "month", 1], [variant("months", 3), "month", 3], [variant("minutes", 0), "minute", 1],
    ] as const)("%o is %s × %i", (step, unit, count) => {
        expect(timeStepOf(step, from)).toEqual({ unit, count, from });
    });
});

describe("timeScale — a step in place of its resolution (#2092)", () => {
    it.each([5, 10, 15, 20, 30, 45, 60, 90, 240, 720])("a day in bins of %i minutes: whole, contiguous and in place", (count) => {
        const scale = cut(...DAY, { unit: "minute", count, from: at(DAY[0]) });
        expect(scale.n).toBe(1440 / count);
        expect(scale.truncated).toBeUndefined();
        expect(scale.resolution).toBe("hour");
        expect(scale.window).toEqual({ min: at(DAY[0]), max: at(DAY[1]) });
        scale.buckets.forEach((bucket, i) => {
            expect(bucket.start.getTime()).toBe(at(DAY[0]).getTime() + i * count * MINUTE);
            expect(bucket.end.getTime()).toBe(bucket.start.getTime() + count * MINUTE);
            expect(scale.bucketOf(bucket.start)).toBe(i);
            expect(scale.bucketOf(new Date(bucket.end.getTime() - 1))).toBe(i);
        });
    });

    it("an hour count is the same bins as its minutes, and its ruler reads the time", () => {
        const hours = cut(...DAY, { unit: "hour", count: 4, from: at(DAY[0]) });
        expect(hours.buckets.map((b) => b.label)).toEqual(["00:00", "04:00", "08:00", "12:00", "16:00", "20:00"]);
        expect(hours.buckets.map((b) => b.start)).toEqual(cut(...DAY, { unit: "minute", count: 240, from: at(DAY[0]) }).buckets.map((b) => b.start));
    });

    it("hours that start off the step: bins run whole steps from `from`, not from midnight", () => {
        const scale = cut("2027-05-11T06:00:00", "2027-05-11T22:00:00", { unit: "hour", count: 4, from: at("2027-05-11T06:00:00") });
        expect(scale.buckets.map((b) => b.label)).toEqual(["06:00", "10:00", "14:00", "18:00"]);
        // A window off the step widens outward to whole ones, as it does to whole periods.
        const wide = cut("2027-05-11T07:30:00", "2027-05-11T19:00:00", { unit: "hour", count: 4, from: at("2027-05-11T06:00:00") });
        expect(wide.window).toEqual({ min: at("2027-05-11T06:00:00"), max: at("2027-05-11T22:00:00") });
    });

    it("half days, days and weeks", () => {
        const half = cut("2027-05-10T00:00:00", "2027-05-17T00:00:00", { unit: "hour", count: 12, from: at("2027-05-10T00:00:00") });
        expect([half.n, half.resolution]).toEqual([14, "hour"]);
        const days = cut("2027-05-10T00:00:00", "2027-05-17T00:00:00", { unit: "day", count: 1, from: at("2027-05-10T00:00:00") });
        expect([days.n, days.resolution]).toEqual([7, "day"]);
        const weeks = cut("2027-05-03T00:00:00", "2027-05-31T00:00:00", { unit: "week", count: 1, from: at("2027-05-03T00:00:00") });
        expect([weeks.n, weeks.resolution, weeks.buckets[0]!.label]).toEqual([4, "week", "W18"]);
        // A week that starts on a Sunday, which no resolution cuts: its bins start on Sundays.
        const sundays = cut("2027-05-02T00:00:00", "2027-05-30T00:00:00", { unit: "week", count: 1, from: at("2027-05-02T00:00:00") });
        expect(sundays.buckets.map((b) => b.start.getUTCDay())).toEqual([0, 0, 0, 0]);
    });

    it("months and quarters go by the calendar, from the month `from` is in", () => {
        const months = cut("2027-01-01T00:00:00", "2028-01-01T00:00:00", { unit: "month", count: 1, from: at("2027-01-01T00:00:00") });
        expect([months.n, months.buckets[1]!.end]).toEqual([12, at("2027-03-01T00:00:00")]);
        const quarters = cut("2027-01-01T00:00:00", "2028-01-01T00:00:00", { unit: "month", count: 3, from: at("2027-01-01T00:00:00") });
        expect(quarters.buckets.map((b) => b.start.getUTCMonth())).toEqual([0, 3, 6, 9]);
        // A year whose quarters start in February: the window widens to the November before.
        const february = cut("2027-01-01T00:00:00", "2028-01-01T00:00:00", { unit: "month", count: 3, from: at("2027-02-01T00:00:00") });
        expect(february.buckets.map((b) => b.start.getUTCMonth())).toEqual([10, 1, 4, 7, 10]);
        expect(february.window.min).toEqual(at("2026-11-01T00:00:00"));
    });

    it("a move goes by the step, Shift or not: a bin is the finest there is", () => {
        const scale = cut(...DAY, { unit: "minute", count: 30, from: at(DAY[0]) });
        const nine = at("2027-05-11T09:00:00");
        expect(scale.fineUnit).toBeUndefined();
        expect([scale.shift(nine, 3, false), scale.shift(nine, 3, true)]).toEqual([at("2027-05-11T10:30:00"), at("2027-05-11T10:30:00")]);
        expect(scale.snap(at("2027-05-11T09:20:00"))).toEqual(at("2027-05-11T09:30:00"));
        expect(scale.floor(at("2027-05-11T09:20:00"))).toEqual(nine);
    });

    it("scales with one step share a period, whatever day each starts from; one off the step has its own (#824)", () => {
        const step = (from: string): ScaleStep => ({ unit: "hour", count: 4, from: at(from) });
        const tuesday = cut(...DAY, step(DAY[0]));
        expect(cut("2027-05-12T00:00:00", "2027-05-13T00:00:00", step(DAY[1])).period).toBe(tuesday.period);
        expect(cut(...DAY, step("2027-05-11T06:00:00")).period).not.toBe(tuesday.period);
        expect(cut(...DAY, { unit: "minute", count: 30, from: at(DAY[0]) }).period).not.toBe(tuesday.period);
    });

    it("too fine a step for its window truncates, and says so, as a resolution does (#811)", () => {
        const scale = cut("2027-05-01T00:00:00", "2027-06-01T00:00:00", { unit: "minute", count: 30, from: at("2027-05-01T00:00:00") });
        expect(scale.truncated).toEqual({ shown: MAX_BUCKETS });
    });
});
