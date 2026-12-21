/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DateTimeType, East, FloatType, decodeBeast2For, encodeBeast2For, equalFor, none, some, type EastIR } from "@elaraai/east";
import { TreePathType } from "@elaraai/e3-types";
import { Slice, UIComponentType } from "@elaraai/east-ui";
import { Data, Plan, Record, Schedule, deriveManifest } from "@elaraai/e3-ui/internal";
import { refusingPlatform } from "../refusing-platform.js";
import * as ex from "./plan-number-bounds.examples.js";

/** Whether two dataset paths are one, as East compares them. */
const samePath = equalFor(TreePathType);

describe("Plan.axis.number bounds examples (#1985)", () => {
    test(ex.planBoundedNumberAxis.description, () => {
        const manifest = deriveManifest(ex.planBoundedNumberAxis.fn);
        assert.ok(manifest.paths.some((p) => samePath(p, ex.planBoundedShiftLines.path)));
        assert.deepEqual(manifest.pages, [ex.planBoundedShiftChecks.path]);
        const component = (ex.planBoundedNumberAxis.fn.toIR() as EastIR<[], typeof UIComponentType>).compile(refusingPlatform)();
        assert.equal(decodeBeast2For(UIComponentType)(encodeBeast2For(UIComponentType)(component)).type, component.type);
    });

    test(ex.planBoundedTimeAxis.description, () => {
        const manifest = deriveManifest(ex.planBoundedTimeAxis.fn);
        assert.ok(manifest.paths.some((p) => samePath(p, ex.planBoundedShiftLines.path)));
        assert.deepEqual(manifest.pages, [ex.planBoundedTimeChecks.path]);
        const component = (ex.planBoundedTimeAxis.fn.toIR() as EastIR<[], typeof UIComponentType>).compile(refusingPlatform)();
        assert.equal(decodeBeast2For(UIComponentType)(encodeBeast2For(UIComponentType)(component)).type, component.type);
    });

    test(ex.planPeriodAxis.description, () => {
        const manifest = deriveManifest(ex.planPeriodAxis.fn);
        assert.ok(manifest.paths.some((p) => samePath(p, ex.planBoundedShiftLines.path)));
        assert.deepEqual(manifest.pages, [ex.planBoundedTimeChecks.path]);
        const component = (ex.planPeriodAxis.fn.toIR() as EastIR<[], typeof UIComponentType>).compile(refusingPlatform)();
        assert.equal(decodeBeast2For(UIComponentType)(encodeBeast2For(UIComponentType)(component)).type, component.type);
    });
});

describe("Plan.axis.number bounds IR and build-time checks (#1985)", () => {
    test("compiles two-sided, one-sided, and unbounded numeric axes cleanly", () => {
        const twoSided = East.compile(East.function([], Plan.Types.Axis, () =>
            Plan.axis.number({ window: { min: 0, max: 12 }, step: 1, bounds: { min: 0, max: 24 } })), [])();
        assert.equal(twoSided.type, "number");
        assert.deepEqual(twoSided.value.bounds, some({ min: some(0), max: some(24) }));

        const minOnly = East.compile(East.function([], Plan.Types.Axis, () =>
            Plan.axis.number({ window: { min: 0, max: 16 }, step: 1, bounds: { min: 0 } })), [])();
        assert.equal(minOnly.type, "number");
        assert.deepEqual(minOnly.value.bounds, some({ min: some(0), max: none }));

        const maxOnly = East.compile(East.function([], Plan.Types.Axis, () =>
            Plan.axis.number({ window: { min: -8, max: 16 }, step: 2, bounds: { max: 24 } })), [])();
        assert.equal(maxOnly.type, "number");
        assert.deepEqual(maxOnly.value.bounds, some({ min: none, max: some(24) }));

        const dynamic = East.compile(East.function([FloatType, FloatType], Plan.Types.Axis, (_$, lo, hi) =>
            Plan.axis.number({ step: 1, bounds: { min: lo, max: hi } })), [])(5, 25);
        assert.equal(dynamic.type, "number");
        assert.deepEqual(dynamic.value.bounds, some({ min: some(5), max: some(25) }));

        const unbounded = East.compile(East.function([], Plan.Types.Axis, () =>
            Plan.axis.number({ window: { min: 0, max: 12 }, step: 1 })), [])();
        assert.equal(unbounded.type, "number");
        assert.deepEqual(unbounded.value.bounds, none);
    });

    test("refuses empty bounds, inverted bounds, span narrower than step, and literal windows outside bounds", () => {
        assert.throws(
            () => Plan.axis.number({ window: { min: 0, max: 10 }, step: 1, bounds: {} }),
            /Plan\.axis\.number: `bounds` must specify at least one of `min` or `max`/,
        );
        assert.throws(
            () => Plan.axis.number({ step: 1, bounds: { min: 10, max: 10 } }),
            /`bounds\.min` \(10\) must be less than `bounds\.max` \(10\)/,
        );
        assert.throws(
            () => Plan.axis.number({ step: 1, bounds: { min: 24, max: 0 } }),
            /`bounds\.min` \(24\) must be less than `bounds\.max` \(0\)/,
        );
        assert.throws(
            () => Plan.axis.number({ step: 5, bounds: { min: 0, max: 4 } }),
            /`bounds` span \[0, 4\) is narrower than `step` \(5\)/,
        );
        assert.throws(
            () => Plan.axis.number({ window: { min: -2, max: 10 }, step: 1, bounds: { min: 0, max: 24 } }),
            /`window\.min` \(-2\) is below `bounds\.min` \(0\)/,
        );
        assert.throws(
            () => Plan.axis.number({ window: { min: 12, max: 30 }, step: 1, bounds: { min: 0, max: 24 } }),
            /`window\.max` \(30\) exceeds `bounds\.max` \(24\)/,
        );
        assert.throws(
            () => Plan.axis.number({ window: { min: 25, max: 30 }, step: 1, bounds: { max: 24 } }),
            /`window\.max` \(30\) exceeds `bounds\.max` \(24\)/,
        );
        assert.throws(
            () => Plan.axis.number({ window: { min: -10, max: -2 }, step: 1, bounds: { min: 0 } }),
            /`window\.min` \(-10\) is below `bounds\.min` \(0\)/,
        );
    });
});

describe("Plan.axis.time bounds IR and build-time checks (#1985)", () => {
    const JUL1 = new Date("2026-07-01T00:00:00Z");
    const JUL6 = new Date("2026-07-06T00:00:00Z");
    const JUL20 = new Date("2026-07-20T00:00:00Z");
    const AUG1 = new Date("2026-08-01T00:00:00Z");

    test("compiles two-sided, one-sided, dynamic, and unbounded time axes cleanly", () => {
        const twoSided = East.compile(East.function([], Plan.Types.Axis, () =>
            Plan.axis.time({ window: { min: JUL6, max: JUL20 }, resolution: "day", bounds: { min: JUL1, max: AUG1 } })), [])();
        assert.equal(twoSided.type, "time");
        assert.deepEqual(twoSided.value.bounds, some({ min: some(JUL1), max: some(AUG1) }));

        const minOnly = East.compile(East.function([], Plan.Types.Axis, () =>
            Plan.axis.time({ window: { min: JUL6, max: JUL20 }, resolution: "day", bounds: { min: JUL1 } })), [])();
        assert.equal(minOnly.type, "time");
        assert.deepEqual(minOnly.value.bounds, some({ min: some(JUL1), max: none }));

        const maxOnly = East.compile(East.function([], Plan.Types.Axis, () =>
            Plan.axis.time({ window: { min: JUL6, max: JUL20 }, resolution: "day", bounds: { max: AUG1 } })), [])();
        assert.equal(maxOnly.type, "time");
        assert.deepEqual(maxOnly.value.bounds, some({ min: none, max: some(AUG1) }));

        const dynamic = East.compile(East.function([DateTimeType, DateTimeType], Plan.Types.Axis, (_$, lo, hi) =>
            Plan.axis.time({ resolution: "day", bounds: { min: lo, max: hi } })), [])(JUL1, AUG1);
        assert.equal(dynamic.type, "time");
        assert.deepEqual(dynamic.value.bounds, some({ min: some(JUL1), max: some(AUG1) }));

        const unbounded = East.compile(East.function([], Plan.Types.Axis, () =>
            Plan.axis.time({ window: { min: JUL6, max: JUL20 }, resolution: "day" })), [])();
        assert.equal(unbounded.type, "time");
        assert.deepEqual(unbounded.value.bounds, none);
    });

    test("refuses empty, invalid, inverted bounds, and literal windows outside bounds", () => {
        assert.throws(
            () => Plan.axis.time({ window: { min: JUL6, max: JUL20 }, resolution: "day", bounds: {} }),
            /Plan\.axis\.time: `bounds` must specify at least one of `min` or `max`/,
        );
        assert.throws(
            () => Plan.axis.time({ resolution: "day", bounds: { min: new Date(NaN) } }),
            /Plan\.axis\.time: `bounds\.min` must be a valid Date/,
        );
        assert.throws(
            () => Plan.axis.time({ resolution: "day", bounds: { min: AUG1, max: JUL1 } }),
            /Plan\.axis\.time: `bounds\.min` .* must be before `bounds\.max`/,
        );
        assert.throws(
            () => Plan.axis.time({ resolution: "day", bounds: { min: JUL1, max: JUL1 } }),
            /Plan\.axis\.time: `bounds\.min` .* must be before `bounds\.max`/,
        );
        assert.throws(
            () => Plan.axis.time({ window: { min: new Date("2026-06-25T00:00:00Z"), max: JUL20 }, resolution: "day", bounds: { min: JUL1, max: AUG1 } }),
            /`window\.min` .* is before `bounds\.min`/,
        );
        assert.throws(
            () => Plan.axis.time({ window: { min: JUL6, max: new Date("2026-08-05T00:00:00Z") }, resolution: "day", bounds: { min: JUL1, max: AUG1 } }),
            /`window\.max` .* is after `bounds\.max`/,
        );
    });
});

describe("Plan.axis.period IR and build-time checks", () => {
    const JUL1 = new Date("2026-07-01T00:00:00Z");
    const JUL8 = new Date("2026-07-08T00:00:00Z");
    const AUG1 = new Date("2026-08-01T00:00:00Z");

    test("compiles period-locked axes with optional switcher, date, and bounds", () => {
        const weekAxis = East.compile(East.function([], Plan.Types.Axis, () =>
            Plan.axis.period({ period: "week", periods: ["day", "week", "month"], date: JUL8, bounds: { min: JUL1, max: AUG1 } })), [])();
        assert.equal(weekAxis.type, "time");
        assert.equal(weekAxis.value.mode.type, "period");
        assert.equal(weekAxis.value.mode.value.period.type, "week");
        assert.deepEqual(weekAxis.value.mode.value.periods.map((p) => p.type), ["day", "week", "month"]);
        assert.deepEqual(weekAxis.value.mode.value.date, some(JUL8));
        assert.deepEqual(weekAxis.value.bounds, some({ min: some(JUL1), max: some(AUG1) }));

        const dynamicDate = East.compile(East.function([DateTimeType], Plan.Types.Axis, (_$, d) =>
            Plan.axis.period({ period: "month", date: d })), [])(JUL8);
        assert.equal(dynamicDate.type, "time");
        assert.equal(dynamicDate.value.mode.type, "period");
        assert.deepEqual(dynamicDate.value.mode.value.date, some(JUL8));
    });

    test("refuses empty periods, opening period absent from periods, and date outside bounds", () => {
        assert.throws(
            () => Plan.axis.period({ period: "week", periods: [] }),
            /Plan\.axis\.period: `periods` must list at least one period/,
        );
        assert.throws(
            () => Plan.axis.period({ period: "month", periods: ["day", "week"] }),
            /Plan\.axis\.period: `period` \("month"\) must be included in `periods`/,
        );
        assert.throws(
            () => Plan.axis.period({ period: "week", date: new Date(NaN) }),
            /Plan\.axis\.period: `date` must be a valid Date/,
        );
        assert.throws(
            () => Plan.axis.period({ period: "week", date: new Date(NaN), bounds: { min: JUL1, max: AUG1 } }),
            /Plan\.axis\.period: `date` must be a valid Date/,
        );
        assert.throws(
            () => Plan.axis.period({ period: "week", date: new Date("2026-06-15T00:00:00Z"), bounds: { min: JUL1, max: AUG1 } }),
            /Plan\.axis\.period: `date` .* is before `bounds\.min`/,
        );
        assert.throws(
            () => Plan.axis.period({ period: "week", date: AUG1, bounds: { min: JUL1, max: AUG1 } }),
            /Plan\.axis\.period: `date` .* must be before `bounds\.max`/,
        );
        assert.throws(
            () => East.function([], UIComponentType, ($) => {
                const lines = $.let(Data.bind(ex.planBoundedShiftLines));
                const checks = $.let(Record.bind(ex.planBoundedTimeChecks));
                const checkEntries = $.let(Data.bindPaged(ex.planBoundedTimeChecks));
                const slice = $.let(Slice.bindRecords("plan-period-brush-refusal", {
                    check: {
                        source: Data.bindPaged(ex.planBoundedTimeChecks, { indexes: ["plan_bounded_time_checks_by_time"] }),
                        label: "Checks",
                        range: "at",
                        fields: { at: { label: "Date" } },
                    },
                }));
                return Plan({
                    id: "period-brush-refusal",
                    axis: Plan.axis.period({ period: "week", date: JUL8 }),
                    data: lines,
                    series: [Plan.series.resources(ex.ShiftLine, { key: "lines", title: "Lines", label: (line) => line.name })],
                    events: {
                        check: Schedule.events(checks, {
                            name: "Check",
                            icon: "clock",
                            title: "title",
                            at: "at",
                            resource: { field: "line", of: "lines" },
                            entries: checkEntries,
                        }),
                    },
                    slice: { slice, affordances: ["brush"] },
                });
            }),
            /HorizonBrush is not used with Plan\.axis\.period/,
        );
    });
});
