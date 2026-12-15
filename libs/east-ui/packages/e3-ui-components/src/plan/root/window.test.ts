/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the Plan's modules load east-ui-components' entry,
 * which needs one as it loads (#1177).
 *
 * The period a canvas's window hold falls back to (#1799): a coarser one than
 * its range and its plot give, taken for the range as it is where the finer
 * shows nothing of what is in view. It only ever goes coarser; it stands
 * while the range moves along — a pan, a step, the now rung, a brush dragged
 * along — and through a change of the plot's width; and a range of another
 * length, or a period pressed, is picked again on the plot. The rule that
 * names the period is `shared/schedule/fallback-period.test.ts`'s, the
 * controller's gestures over a hold `controller/controller.test.ts`'s, and a
 * page over e3 carries it through a Plan (`frame/plan-grouped-scale.dom.test.tsx`).
 *
 * And a period a viewer pressed (#1740, ruled 29 Nov 2026): the one drawn,
 * also over the whole of a time shorter than its preset shows, where the plot
 * alone gives a finer one; the time a canvas knows anything of, which a preset
 * keeps inside, and which its hold keeps while it is read again; and how many
 * columns of a pan stay inside it.
 */

import { describe, test, expect } from "vitest";
import { none, some, variant } from "@elaraai/east";
import type { PlanAxisValue } from "../axis.js";
import { PLAN_UNLAID_PLOT } from "../geometry.js";
import { planScale, type PlanResolution, type PlanScale } from "../scale.js";
import { createPlanWindowHold, heldKnownTime, panWithin, planKnownTime, type PlanWindowHold } from "./window.js";

const DAY = 86_400_000;
const WEEK = 7 * DAY;
/** A UTC day's start, in ms. */
const at = (year: number, month: number, day: number): number => Date.UTC(year, month - 1, day);
/** Every period a time axis offers. */
const ALL: readonly PlanResolution[] = ["hour", "day", "week", "month", "quarter", "year"];
/** A wide screen's plot, in px: fifty-seven weeks hold the column floor on it. */
const WIDE = 2264;
/** Fifty-seven weeks on week edges, Monday 25 July 2022 to Monday 28 August 2023: they touch fourteen months. */
const FROM = at(2022, 7, 25);
const TO = at(2023, 8, 28);

/** A hold laid out on a plot, with a count of what it tells its render. */
function laid(plot: number): { hold: PlanWindowHold; told: () => number } {
    const hold = createPlanWindowHold();
    hold.layOut(plot);
    let told = 0;
    hold.subscribe(() => { told += 1; });
    return { hold, told: () => told };
}

/** A hold on the wide plot that fell back from weeks to months over the fifty-seven weeks. */
function fallen(): { hold: PlanWindowHold; told: () => number } {
    const made = laid(WIDE);
    expect(made.hold.periodFor(FROM, TO, ALL)).toBe("week");
    made.hold.fallBack("month");
    expect(made.hold.periodFor(FROM, TO, ALL)).toBe("month");
    return made;
}

describe("the period a window hold falls back to (#1799)", () => {
    test("a coarser period for the range as it is: the hold tells its render, and the range is none of its to move", () => {
        const { hold, told } = laid(WIDE);
        // The range and the plot give weeks: fifty-seven columns of forty pixels.
        expect(hold.periodFor(FROM, TO, ALL)).toBe("week");
        const version = hold.version;
        hold.fallBack("month");
        expect(told()).toBe(1);
        expect(hold.version).toBe(version + 1);
        expect(hold.periodFor(FROM, TO, ALL)).toBe("month");
        expect(hold.last).toBeUndefined();
    });

    test("only ever coarser: the period in use, a finer one, one the axis does not offer, or any before a range is shown changes nothing", () => {
        const { hold, told } = fallen();
        hold.fallBack("month");
        hold.fallBack("week");
        hold.fallBack("day");
        expect(told()).toBe(1);
        expect(hold.periodFor(FROM, TO, ALL)).toBe("month");
        // Coarser again, it falls back again.
        hold.fallBack("quarter");
        expect(told()).toBe(2);
        expect(hold.periodFor(FROM, TO, ALL)).toBe("quarter");

        const unoffered = laid(WIDE);
        const some: readonly PlanResolution[] = ["day", "week", "quarter"];
        expect(unoffered.hold.periodFor(FROM, TO, some)).toBe("week");
        unoffered.hold.fallBack("month");
        expect(unoffered.told()).toBe(0);
        expect(unoffered.hold.periodFor(FROM, TO, some)).toBe("week");

        const unshown = laid(WIDE);
        unshown.hold.fallBack("month");
        expect(unshown.told()).toBe(0);
        expect(unshown.hold.periodFor(FROM, TO, ALL)).toBe("week");
    });

    test("it stands while the range moves along: a pan, a step and the now rung shift whole columns of it, and a brush dragged along keeps its length", () => {
        const { hold, told } = fallen();
        // At months the scale draws July 2022 to August 2023 whole; a pan of one month writes the fourteen after it. The
        // plot alone would give each of these weeks.
        expect(hold.periodFor(at(2022, 8, 1), at(2023, 10, 1), ALL)).toBe("month");
        expect(hold.periodFor(at(2022, 11, 1), at(2024, 1, 1), ALL)).toBe("month");
        // The now rung: as many months, wherever now is.
        expect(hold.periodFor(at(2026, 9, 1), at(2027, 11, 1), ALL)).toBe("month");
        // A brush dragged along three days: as long, on no month's edge — and the pan after it, the fifteen months it touches.
        expect(hold.periodFor(at(2026, 9, 4), at(2027, 11, 4), ALL)).toBe("month");
        expect(hold.periodFor(at(2026, 10, 1), at(2028, 1, 1), ALL)).toBe("month");
        // Reading the period tells the render nothing: only the fallback did.
        expect(told()).toBe(1);
        // Without the fallback the same ranges are weeks.
        const plain = laid(WIDE);
        expect(plain.hold.periodFor(at(2022, 8, 1), at(2023, 10, 1), ALL)).toBe("week");
        expect(plain.hold.periodFor(at(2026, 9, 4), at(2027, 11, 4), ALL)).toBe("week");
    });

    test("a range of another length is the viewer's change of it: picked again on the plot, and the fallback is gone", () => {
        // A brush resized to twenty-seven weeks.
        const shorter = fallen();
        expect(shorter.hold.periodFor(FROM, FROM + 27 * WEEK, ALL)).toBe("week");
        // The fifty-seven weeks again are weeks: nothing remembers they fell back.
        expect(shorter.hold.periodFor(FROM, TO, ALL)).toBe("week");

        // Thirteen whole months are not the fourteen moved along.
        const fewer = fallen();
        expect(fewer.hold.periodFor(at(2022, 8, 1), at(2023, 9, 1), ALL)).toBe("week");

        // A week more at the start touches the same fourteen months, on no month's edge and no longer as long.
        const longer = fallen();
        expect(longer.hold.periodFor(FROM - WEEK, TO, ALL)).toBe("week");
    });

    test("at the edge of what a period holds, a range moved along and back keeps the fallback", () => {
        // On this plot fifty-seven weeks hold the column floor and fifty-eight do not.
        const { hold } = laid(1400);
        expect(hold.periodFor(FROM, TO, ALL)).toBe("week");
        expect(laid(1400).hold.periodFor(FROM + 3 * DAY, TO + 3 * DAY, ALL)).toBe("month");
        hold.fallBack("month");
        // Dragged three days on, the plot gives months itself; dragged back, weeks — and the fallback stands through both.
        expect(hold.periodFor(FROM + 3 * DAY, TO + 3 * DAY, ALL)).toBe("month");
        expect(hold.periodFor(FROM, TO, ALL)).toBe("month");
    });

    test("it gives way to a coarser period the plot gives the range moved along", () => {
        // Twenty weeks of days on a very wide plot, fallen back to weeks.
        const { hold, told } = laid(3600);
        const to = FROM + 20 * WEEK;
        expect(hold.periodFor(FROM, to, ALL)).toBe("day");
        hold.fallBack("week");
        // The plot narrows: twenty columns still hold the squeeze floor, so the period stands.
        hold.layOut(300);
        expect(told()).toBe(1);
        expect(hold.periodFor(FROM, to, ALL)).toBe("week");
        // A pan of a week: the plot as it is gives months, coarser than the fallback.
        expect(hold.periodFor(FROM + WEEK, to + WEEK, ALL)).toBe("month");
        // No fallback stands there: the months pressed are the period the range has already, and the render is told nothing.
        hold.press(FROM + WEEK, to + WEEK, ALL, "month");
        expect(told()).toBe(1);
    });

    test("the plot's width never undoes it: not the first layout, nor one after — until its columns fall under the squeeze floor", () => {
        // Not laid out, thirty weeks are weeks on the plot a canvas weighs its window on.
        const hold = createPlanWindowHold();
        let told = 0;
        hold.subscribe(() => { told += 1; });
        const to = FROM + 30 * WEEK;
        expect(hold.plot).toBe(PLAN_UNLAID_PLOT);
        expect(hold.periodFor(FROM, to, ALL)).toBe("week");
        hold.fallBack("month");
        expect(told).toBe(1);
        // Its first layout picks the period again — weeks, on the wide plot — and the fallback stands.
        hold.layOut(WIDE);
        expect(hold.periodFor(FROM, to, ALL)).toBe("month");
        // Narrower, its eight months still hold the squeeze floor.
        hold.layOut(500);
        expect(hold.periodFor(FROM, to, ALL)).toBe("month");
        expect(told).toBe(1);
        // Under it, the period is the plot's: years, and the fallback is gone.
        hold.layOut(60);
        expect(hold.periodFor(FROM, to, ALL)).toBe("year");
        expect(told).toBe(2);
        hold.press(FROM, to, ALL, "year");
        expect(told).toBe(2);
        expect(hold.periodFor(FROM, to, ALL)).toBe("year");
    });

    test("a period pressed is tried again, also where its preset is the range held: the fallback from it is gone, and the render told once", () => {
        const { hold, told } = fallen();
        hold.press(FROM, TO, ALL, "week");
        expect(told()).toBe(2);
        expect(hold.periodFor(FROM, TO, ALL)).toBe("week");
        hold.press(FROM, TO, ALL, "week");
        expect(told()).toBe(2);
        // With no fallback, the period pressed is the one shown already.
        const plain = laid(WIDE);
        expect(plain.hold.periodFor(FROM, TO, ALL)).toBe("week");
        plain.hold.press(FROM, TO, ALL, "week");
        expect(plain.told()).toBe(0);
    });

    test("other periods offered are another axis: the range is picked again among them", () => {
        const { hold } = fallen();
        expect(hold.periodFor(FROM, TO, ["day", "week", "month"])).toBe("week");
    });
});

describe("a period a viewer pressed (#1740, ruled 29 Nov 2026)", () => {
    /** A plot that holds twenty columns at the preset width. */
    const PLOT = 1000;
    /** Five years, the whole of a record of them: quarters, on that plot. */
    const Y2022 = at(2022, 1, 1);
    const Y2027 = at(2027, 1, 1);
    /** The start of the window Year was pressed on. */
    const NOV = at(2026, 11, 2);

    test("it stands over the whole of a time shorter than its preset shows, where the plot alone gives the range a finer one", () => {
        expect(laid(PLOT).hold.periodFor(Y2022, Y2027, ALL)).toBe("quarter");
        const { hold, told } = laid(PLOT);
        hold.press(Y2022, Y2027, ALL, "year", NOV);
        // A range written anew is drawn as it lands: the press tells the render nothing of it.
        expect(told()).toBe(0);
        expect(hold.periodFor(Y2022, Y2027, ALL)).toBe("year");
        // It stands while the range moves along — a step of a year — and through a change of the plot's width.
        expect(hold.periodFor(at(2021, 1, 1), at(2026, 1, 1), ALL)).toBe("year");
        hold.layOut(2400);
        hold.layOut(700);
        expect(told()).toBe(0);
        expect(hold.periodFor(at(2021, 1, 1), at(2026, 1, 1), ALL)).toBe("year");
        // A range of another length is the viewer's change of it: picked again on the plot.
        expect(hold.periodFor(Y2022, at(2026, 1, 1), ALL)).toBe("quarter");
    });

    test("pressed before the plot is laid out, the first layout does not undo it", () => {
        const hold = createPlanWindowHold();
        hold.press(Y2022, Y2027, ALL, "year", NOV);
        hold.layOut(2400);
        expect(laid(2400).hold.periodFor(Y2022, Y2027, ALL)).toBe("month");
        expect(hold.periodFor(Y2022, Y2027, ALL)).toBe("year");
    });

    test("over a range already shown, which is written no more, the render is told of the period alone: the quarters of the whole become its years, and back", () => {
        const { hold, told } = laid(PLOT);
        expect(hold.periodFor(Y2022, Y2027, ALL)).toBe("quarter");
        hold.press(Y2022, Y2027, ALL, "year", NOV);
        expect(told()).toBe(1);
        expect(hold.periodFor(Y2022, Y2027, ALL)).toBe("year");
        hold.press(Y2022, Y2027, ALL, "quarter", NOV);
        expect(told()).toBe(2);
        expect(hold.periodFor(Y2022, Y2027, ALL)).toBe("quarter");
        // Pressed again, it is the period shown: nothing is told.
        hold.press(Y2022, Y2027, ALL, "quarter", NOV);
        expect(told()).toBe(2);
    });

    test("only a period the plot gives the range, or a coarser one the axis offers, is drawn: a finer one, or one not offered, leaves the plot's", () => {
        const finer = laid(PLOT);
        finer.hold.press(Y2022, Y2027, ALL, "month", NOV);
        expect(finer.hold.periodFor(Y2022, Y2027, ALL)).toBe("quarter");
        const unoffered = laid(PLOT);
        const toQuarters: readonly PlanResolution[] = ["day", "week", "month", "quarter"];
        unoffered.hold.press(Y2022, Y2027, toQuarters, "year", NOV);
        expect(unoffered.hold.periodFor(Y2022, Y2027, toQuarters)).toBe("quarter");
        // Where no period is offered, nothing is kept.
        const unnamed = laid(PLOT);
        unnamed.hold.press(Y2022, Y2027, [], "year", NOV);
        expect(unnamed.hold.periodFor(Y2022, Y2027, ALL)).toBe("quarter");
    });

    test("it keeps where it was pressed from, and the window its preset set; a zoom to a table cell's period is pressed from nowhere", () => {
        const { hold } = laid(PLOT);
        expect(hold.pressed).toBeUndefined();
        hold.press(Y2022, Y2027, ALL, "year", NOV);
        expect(hold.pressed).toEqual({ at: NOV, from: Y2022, to: Y2027 });
        hold.press(at(2026, 11, 2), at(2026, 11, 22), ALL, "day", NOV);
        expect(hold.pressed).toEqual({ at: NOV, from: at(2026, 11, 2), to: at(2026, 11, 22) });
        hold.press(at(2026, 6, 1), at(2026, 6, 21), ALL, "day");
        expect(hold.pressed).toBeUndefined();
    });
});

describe("the time a canvas knows anything of (#1740, ruled 29 Nov 2026)", () => {
    /** A time axis: its stated window and its now, each where given. */
    const timeAxis = (window?: readonly [number, number], now?: number, bounds?: readonly [number | undefined, number | undefined]): PlanAxisValue => variant("time", {
        mode: variant("resolution", {
            window: window === undefined ? none : some({ min: new Date(window[0]), max: new Date(window[1]) }),
            resolution: variant("auto", null), resolutions: [],
        }),
        now: now === undefined ? none : some(new Date(now)), format: none,
        bounds: bounds === undefined ? none : some({
            min: bounds[0] === undefined ? none : some(new Date(bounds[0])),
            max: bounds[1] === undefined ? none : some(new Date(bounds[1])),
        }),
    }) as PlanAxisValue;
    /** What a canvas's series read, where it holds its own window: five years. */
    const SPAN = [at(2022, 1, 1), at(2027, 1, 1)] as const;

    test("where its data is, with the axis's stated window and its now: inside the data, they add nothing", () => {
        expect(planKnownTime([], timeAxis(), SPAN)).toEqual(SPAN);
        expect(planKnownTime([], timeAxis([at(2026, 11, 2), at(2026, 11, 30)], at(2026, 11, 25)), SPAN)).toEqual(SPAN);
    });

    test("a stated window, or a now, outside the data is known too: a plan stated ahead of its record is reached", () => {
        const record = [at(2022, 1, 1), at(2026, 6, 1)] as const;
        expect(planKnownTime([], timeAxis([at(2026, 11, 2), at(2026, 11, 30)]), record)).toEqual([at(2022, 1, 1), at(2026, 11, 30)]);
        expect(planKnownTime([], timeAxis([at(2021, 11, 1), at(2021, 11, 29)]), record)).toEqual([at(2021, 11, 1), at(2026, 6, 1)]);
        // Now is an instant the time holds: it ends just past it.
        const now = at(2027, 3, 5) + 9 * 3_600_000;
        expect(planKnownTime([], timeAxis(undefined, now), record)).toEqual([at(2022, 1, 1), now + 1]);
        expect(planKnownTime([], timeAxis(undefined, at(2020, 5, 5)), record)).toEqual([at(2020, 5, 5), at(2026, 6, 1)]);
    });

    test("while no data is known nothing is: a stated window alone bounds nothing, nor does a span of no length", () => {
        const stated = timeAxis([at(2026, 11, 2), at(2026, 11, 30)], at(2026, 11, 25));
        expect(planKnownTime([], stated, undefined)).toBeUndefined();
        expect(planKnownTime([], stated, [at(2026, 1, 1), at(2026, 1, 1)])).toBeUndefined();
    });

    test("on an axis of numbers, the same of its values; an axis of a list states no window, and its now is no number", () => {
        const numbers = variant("number", { window: some({ min: 10, max: 120 }), step: 1, now: some(150), format: none }) as PlanAxisValue;
        const known = planKnownTime([], numbers, [0, 100]);
        expect(known?.[0]).toBe(0);
        // It ends past its now by the least a number is told from the next by.
        expect(known?.[1]).toBeGreaterThan(150);
        expect(known?.[1]).toBeLessThan(150 + 1e-9);
        const list = variant("ordinal", { values: ["A", "B", "C"], now: some("B") }) as PlanAxisValue;
        expect(planKnownTime([], list, [0, 3])).toEqual([0, 3]);
    });

    test("the hold keeps the time as it is read, and gives the one last read while it reads none: a preset or a pan made as the dates are read again is still bounded", () => {
        const hold = createPlanWindowHold();
        // Before any is read, nothing is known.
        expect(heldKnownTime([], timeAxis(), hold)).toBeUndefined();
        hold.span = SPAN;
        expect(heldKnownTime([], timeAxis(), hold)).toEqual(SPAN);
        // Read again, and not landed yet: the time last read stands.
        hold.span = undefined;
        expect(planKnownTime([], timeAxis(), hold.span)).toBeUndefined();
        expect(heldKnownTime([], timeAxis(), hold)).toEqual(SPAN);
        // What lands takes its place.
        const longer = [at(2021, 1, 1), at(2027, 1, 1)] as const;
        hold.span = longer;
        expect(heldKnownTime([], timeAxis(), hold)).toEqual(longer);
        // The time of an axis of numbers is none of a time axis's: nothing is kept across them.
        hold.span = undefined;
        const numbers = variant("number", { window: none, step: 1, now: none, format: none }) as PlanAxisValue;
        expect(heldKnownTime([], numbers, hold)).toBeUndefined();
        // With no hold nothing is kept: the read alone.
        expect(heldKnownTime([], timeAxis(), undefined)).toBeUndefined();
        expect(heldKnownTime([], timeAxis(), { ...createPlanWindowHold(), span: SPAN })).toEqual(SPAN);
    });
});

describe("how many columns of a pan stay inside the time a canvas knows (#1740, ruled 29 Nov 2026)", () => {
    const W27 = at(2026, 6, 29);
    const W39 = at(2026, 9, 21);
    const W45 = at(2026, 11, 2);
    /** The scale a canvas draws a window with, at a period. */
    const scaleOf = (from: number, to: number, period: PlanResolution): PlanScale =>
        planScale({ kind: "time", window: { min: new Date(from), max: new Date(to) }, resolution: period }) as PlanScale;
    /** Twelve weeks, W27 to W39. */
    const weeks = scaleOf(W27, W39, "week");

    test("nothing known bounds nothing: the columns asked for, either way", () => {
        expect(panWithin(weeks, undefined, 12)).toBe(12);
        expect(panWithin(weeks, undefined, -12)).toBe(-12);
    });

    test("the whole of what was asked where it stays inside, else as many columns as are left, and none at an end", () => {
        // The canvas knows W27 to W45: nothing earlier than the window, and six weeks later.
        const known = [W27, W45] as const;
        expect(panWithin(weeks, known, 1)).toBe(1);
        expect(panWithin(weeks, known, 6)).toBe(6);
        expect(panWithin(weeks, known, 12)).toBe(6);
        expect(panWithin(weeks, known, -1)).toBe(0);
        expect(panWithin(weeks, known, -12)).toBe(0);
        // At its other end, the same the other way.
        const last = scaleOf(W27 + 6 * WEEK, W45, "week");
        expect(panWithin(last, known, 12)).toBe(0);
        expect(panWithin(last, known, -12)).toBe(-6);
    });

    test("the time's last column is the one holding its last instant: a record ending midweek is stepped to the end of that week", () => {
        expect(panWithin(weeks, [W27, W45 - 4 * DAY], 12)).toBe(6);
        expect(panWithin(weeks, [W27, W45 - WEEK + 1], 12)).toBe(6);
        expect(panWithin(weeks, [W27, W45 - WEEK], 12)).toBe(5);
        // And its first, the one holding its first.
        expect(panWithin(scaleOf(W27 + WEEK, W39, "week"), [W27 + 3 * DAY, W45], -12)).toBe(-1);
    });

    test("a window outside the time steps back toward it, and no further from it", () => {
        const past = scaleOf(W45 + 5 * WEEK, W45 + 17 * WEEK, "week");
        expect(panWithin(past, [W27, W45], 12)).toBe(0);
        expect(panWithin(past, [W27, W45], -12)).toBe(-12);
    });

    test("the steps are the scale's own: months by the calendar, and a number axis by its step", () => {
        // Four months to 1 November, in a record whose last day is 31 December: two more months, to 1 January.
        const months = scaleOf(at(2026, 7, 1), at(2026, 11, 1), "month");
        expect(panWithin(months, [at(2022, 1, 1), at(2026, 12, 31) + 1], 4)).toBe(2);
        expect(panWithin(months, [at(2026, 5, 17), at(2026, 12, 31) + 1], -4)).toBe(-2);
        const numbers = planScale({ kind: "number", window: { min: 0, max: 12 }, step: 1 }) as PlanScale;
        expect(panWithin(numbers, [0, 20], 12)).toBe(8);
        expect(panWithin(numbers, [0, 20], -12)).toBe(0);
    });

    test("a pan of no whole column is none, and a part of one is dropped", () => {
        expect(panWithin(weeks, [W27, W45], 0)).toBe(0);
        expect(panWithin(weeks, [W27, W45], 2.7)).toBe(2);
        expect(panWithin(weeks, [W27 - 12 * WEEK, W45], -2.7)).toBe(-2);
    });
});
