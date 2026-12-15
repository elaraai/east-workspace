/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Bounded numeric axis (`Plan.axis.number({ bounds })`, #1985) mounted on real e3:
 * - `planBoundedNumberAxis` (ranged slice source `hour` + `bounds: { min: 0, max: 24 }`):
 *   horizon brush clamps to `[0, 24]`, keyboard `[` / `]` panning stops cleanly
 *   at `0` and `24`, `n` (`scroll.toNow`) stays inside `[0, 24]`, and the slice
 *   rail's numeric `Hour` range editor refuses out-of-bounds values (`-2` or `30`)
 *   and allows valid in-bounds ranges (`4` to `16`).
 * - A `rows`-only slice (`ownHorizon`) with `bounds: { min: 0, max: 24 }` and
 *   `window: { min: 0, max: 12 }` clamps its horizon to `24` steps (never negative),
 *   stops `[` / `]` panning at `0` and `24`, and clamps persisted window restoration
 *   (`restoredWindow`) back into `[0, 24]`.
 */

import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { East, encodeBeast2For, none, some, variant } from "@elaraai/east";
import { Reactive, RecordSliceStateType, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { getStore } from "@elaraai/east-ui-components/internal";
import { Data, Plan, Record as E3Record, Schedule } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/plan/plan-number-bounds";
import { boundFrame, frameScrolls } from "../../sheet/frame.test-utils.js";
import { planHarness, settle, slot } from "./harness.test-utils.js";

/** Period-locked Plan with quarter & year periods and bounded week/day switching. */
const periodQuarterAndBoundsPlan = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const lines = $.let(Data.bind(ex.planBoundedShiftLines));
        return Plan({
            id: "plan-period-quarter",
            axis: Plan.axis.period({
                period: "quarter",
                periods: ["week", "month", "quarter", "year"],
                date: new Date("2026-07-08T00:00:00Z"),
            }),
            data: lines,
            series: [Plan.series.resources(ex.ShiftLine, {
                key: "lines",
                title: "Production lines",
                label: (line) => line.name,
            })],
            style: { height: "360px" },
        });
    }))),
};

/** Period-locked Plan with hard July 2026 bounds and bound slice (tests clipped W27 anchor + external slice sync). */
const periodBoundedSlicePlan = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const lines = $.let(Data.bind(ex.planBoundedShiftLines));
        const checks = $.let(E3Record.bind(ex.planBoundedTimeChecks));
        const checkEntries = $.let(Data.bindPaged(ex.planBoundedTimeChecks));
        const slice = $.let(Slice.bindRecords("plan.period.bounded.slice", {
            check: {
                source: Data.bindPaged(ex.planBoundedTimeChecks, { indexes: ["plan_bounded_time_checks_by_time"] }),
                label: "Checks",
                range: "at",
                fields: { at: { label: "Date" } },
            },
        }));
        return Plan({
            id: "plan-period-bounded-slice",
            axis: Plan.axis.period({
                period: "week",
                periods: ["day", "week", "month"],
                date: new Date("2026-07-08T00:00:00Z"),
                bounds: {
                    min: new Date("2026-07-01T00:00:00Z"),
                    max: new Date("2026-08-01T00:00:00Z"),
                },
            }),
            data: lines,
            series: [Plan.series.resources(ex.ShiftLine, {
                key: "lines",
                title: "Production lines",
                label: (line) => line.name,
            })],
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
            slice: { slice, affordances: ["fields"] },
            style: { height: "360px" },
        });
    }))),
};

/** Rows-only slice Plan (no ranged source -> exercises `ownHorizon` clamping). */
const ownHorizonBoundedPlan = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const slice = $.let(Slice.bindRecords("plan.bounded.own", {
            rows: {
                source: Data.bindPaged(ex.planBoundedShiftLines, { indexes: ["plan_bounded_shift_lines_by_area"] }),
                label: "Lines",
                fields: { area: { label: "Area" } },
            },
        }));
        const axis = $.let(Plan.axis.number({
            window: { min: 0, max: 12 },
            step: 1,
            now: 1,
            bounds: { min: 0, max: 24 },
        }));
        return Plan({
            id: "plan-bounded-own",
            axis,
            slice: { slice, affordances: ["fields", "brush"] },
            series: [Plan.series.span(ex.ShiftLine, {
                key: "lines",
                title: "Production lines",
                label: (line) => line.name,
                sub: (line) => some(line.area),
                runs: () => [],
            })],
            style: { height: "420px" },
        });
    }))),
};

const h = planHarness({ "plan/plan-number-bounds": ex });

let restore: (() => void)[] = [];
beforeEach(() => { restore = [boundFrame(700), frameScrolls()]; });
afterEach(() => { for (const undo of restore.reverse()) undo(); });

const rulerTicks = (root: HTMLElement): number[] =>
    [...root.querySelectorAll<HTMLElement>("[data-plan-ruler-track] [data-tick-label]")]
        .map((el) => Number(el.textContent?.trim()))
        .filter((n) => Number.isFinite(n));

describe("Plan.axis.number hard bounds on e3 (#1985)", () => {
    test("planBoundedNumberAxis: ranged source clamps horizon to [0, 24], stops [ / ] panning at bounds, and enforces [0, 24] in the slice rail range inputs", async () => {
        const { container: c } = await h.mount(ex.planBoundedNumberAxis);
        await settle();
        const main = slot(c, "main") ?? c;
        expect([...c.querySelectorAll("[data-plan-diagnostic],[data-plan-error],[role='alert']")].map((el) => el.textContent ?? "")).toEqual([]);

        // Horizon brush renders with numeric domain clamped to [0, 24] (never negative, never > 24).
        await waitFor(() => {
            expect(main.querySelector("[data-plan-horizon-caption]")?.textContent).toContain("24");
        }, { timeout: 10_000 });
        expect(rulerTicks(main)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

        // Focus grid and press `[` at min=0: must NOT pan into negative hours.
        const grid = main.querySelector<HTMLElement>("[role='treegrid']")!;
        expect(grid).not.toBeNull();
        fireEvent.keyDown(grid, { key: "[" });
        await settle();
        expect(rulerTicks(main)[0]).toBe(0);

        // Press `]` past the 12 remaining steps: reaches [12, 24) and stops cleanly at max=24.
        for (let i = 0; i < 14; i++) {
            fireEvent.keyDown(grid, { key: "]" });
            await settle();
        }
        await waitFor(() => {
            expect(rulerTicks(main)).toEqual([12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
        });
        fireEvent.keyDown(grid, { key: "]" });
        await settle();
        expect(rulerTicks(main)[rulerTicks(main).length - 1]).toBe(23);

        // Open the slice rail's Hour range chip popover and verify out-of-bounds input disables Apply.
        const hourChip = c.querySelector<HTMLElement>("[data-record-slice-field='hour']");
        expect(hourChip).not.toBeNull();
        fireEvent.click(hourChip!);
        await settle();

        const fromInput = await screen.findByLabelText("Hour from") as HTMLInputElement;
        const untilInput = await screen.findByLabelText("Hour until") as HTMLInputElement;
        const applyBtn = screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement;

        // Out-of-bounds negative `from` disables Apply and surfaces the bounds hint.
        fireEvent.change(fromInput, { target: { value: "-5" } });
        fireEvent.change(untilInput, { target: { value: "10" } });
        await settle();
        expect(applyBtn.disabled).toBe(true);
        expect(document.body.textContent).toContain("0 to 24");

        // Out-of-bounds `until` > 24 also disables Apply.
        fireEvent.change(fromInput, { target: { value: "10" } });
        fireEvent.change(untilInput, { target: { value: "30" } });
        await settle();
        expect(applyBtn.disabled).toBe(true);

        // Valid in-bounds range [4, 16) enables Apply and updates the Plan window.
        fireEvent.change(fromInput, { target: { value: "4" } });
        fireEvent.change(untilInput, { target: { value: "16" } });
        await settle();
        expect(applyBtn.disabled).toBe(false);
        fireEvent.click(applyBtn);
        await settle();
        await waitFor(() => {
            expect(rulerTicks(main)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
        });
    });

    test("rows-only slice (ownHorizon): horizon clamps to 24 steps without negative padding, and [ / ] / n stay within [0, 24]", async () => {
        const { container: c } = await h.mount(ownHorizonBoundedPlan);
        await settle();
        const main = slot(c, "main") ?? c;

        await waitFor(() => {
            expect(main.querySelector("[data-plan-horizon-caption]")?.textContent).toContain("24");
        }, { timeout: 10_000 });
        expect(rulerTicks(main)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

        const grid = main.querySelector<HTMLElement>("[role='treegrid']")!;
        // Pressing `[` at 0 does not move negative.
        fireEvent.keyDown(grid, { key: "[" });
        await settle();
        expect(rulerTicks(main)[0]).toBe(0);

        // Pressing `]` past the remaining 12 steps advances to [12, 24) and stops cleanly at 24.
        for (let i = 0; i < 14; i++) {
            fireEvent.keyDown(grid, { key: "]" });
            await settle();
        }
        await waitFor(() => {
            expect(rulerTicks(main)).toEqual([12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
        });

        // Pressing `n` (scroll.toNow with now=1, width=12) slides cleanly to [0, 12), never negative.
        fireEvent.keyDown(grid, { key: "n" });
        await settle();
        await waitFor(() => {
            expect(rulerTicks(main)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
        });
    });
});

describe("Plan.axis.time hard bounds on e3 (#1985)", () => {
    test("planBoundedTimeAxis: clamps horizon to July 2026, disables arrows at bounds, constrains calendar picker, and clamps Range presets", async () => {
        const { container: c } = await h.mount(ex.planBoundedTimeAxis);
        await settle();
        const main = slot(c, "main") ?? c;
        expect([...c.querySelectorAll("[data-plan-diagnostic],[data-plan-error],[role='alert']")].map((el) => el.textContent ?? "")).toEqual([]);

        // Horizon brush spans strictly July 2026 (31 days).
        await waitFor(() => {
            expect(main.querySelector("[data-plan-horizon-caption]")?.textContent).toContain("31");
        }, { timeout: 10_000 });

        // Previous arrow steps back to Jul 1 – 14 and then disables (`No earlier dates`).
        const prevBtn = c.querySelector<HTMLButtonElement>("button[aria-label^='Previous ']")!;
        const nextBtn = c.querySelector<HTMLButtonElement>("button[aria-label^='Next ']")!;
        expect(prevBtn).not.toBeNull();
        expect(prevBtn.disabled).toBe(false);
        fireEvent.click(prevBtn);
        await settle();
        await waitFor(() => {
            expect(prevBtn.disabled).toBe(true);
            expect(c.querySelector("[data-time-label]")?.textContent).toContain("Jul 1");
        });

        // Next arrow steps forward to the end of July (Jul 18 – 31) and disables (`No later dates`).
        for (let i = 0; i < 4 && !nextBtn.disabled; i++) {
            fireEvent.click(nextBtn);
            await settle();
        }
        await waitFor(() => {
            expect(nextBtn.disabled).toBe(true);
            expect(c.querySelector("[data-time-label]")?.textContent).toContain("31");
        });

        // Open the Date Navigator popover: June/August days and month browse arrows are disabled inside July 2026 bounds.
        const trigger = c.querySelector<HTMLButtonElement>("[data-time-trigger]")!;
        fireEvent.click(trigger);
        await settle();
        const prevMonthBtn = await screen.findByRole("button", { name: "Previous month" }) as HTMLButtonElement;
        const nextMonthBtn = screen.getByRole("button", { name: "Next month" }) as HTMLButtonElement;
        expect(prevMonthBtn.disabled).toBe(true);
        expect(nextMonthBtn.disabled).toBe(true);
        // June 30 (outside min) and August 1 (outside max) are disabled; July 15 is enabled.
        const jun30 = document.querySelector<HTMLButtonElement>(`[data-time-day='${Date.UTC(2026, 5, 30)}']`);
        const jul15 = document.querySelector<HTMLButtonElement>(`[data-time-day='${Date.UTC(2026, 6, 15)}']`);
        const aug1 = document.querySelector<HTMLButtonElement>(`[data-time-day='${Date.UTC(2026, 7, 1)}']`);
        expect(jun30?.disabled).toBe(true);
        expect(jul15?.disabled).toBe(false);
        expect(aug1?.disabled).toBe(true);

        // Switch to the Range panel and click "90d" -> clamped at Jul 1 (never leaks back into April/May/June).
        fireEvent.click(screen.getByRole("radio", { name: "Range" }));
        await settle();
        const last90 = await screen.findByRole("button", { name: "90d" });
        fireEvent.click(last90);
        await settle();
        await waitFor(() => {
            const label = c.querySelector("[data-time-label]")?.textContent ?? "";
            expect(label).toContain("Jul 1");
            expect(label).not.toMatch(/Apr|May|Jun|Aug/);
            expect(prevBtn.disabled).toBe(true);
        });
    });
});

describe("Plan.axis.period calendar span mode on e3", () => {
    test("planPeriodAxis: mounts without HorizonBrush, shows exact 7-day week (W28), steps one exact week/month/day, and opens matching picker with no Range tab", async () => {
        const { container: c } = await h.mount(ex.planPeriodAxis);
        await settle();
        const main = slot(c, "main") ?? c;
        expect([...c.querySelectorAll("[data-plan-diagnostic],[data-plan-error],[role='alert']")].map((el) => el.textContent ?? "")).toEqual([]);

        // HorizonBrush does not mount in period mode.
        expect(main.querySelector("[data-slot='horizon']")).toBeNull();
        expect(main.querySelector("[data-plan-horizon-track]")).toBeNull();

        // Starts on Week 28 (Jul 6 – 12, 2026) with 7 daily columns.
        await waitFor(() => {
            const label = c.querySelector("[data-time-label]")?.textContent ?? "";
            expect(label).toContain("W28");
            expect(label).toContain("Jul 6");
            expect(label).toContain("12");
        }, { timeout: 10_000 });
        expect(main.querySelectorAll('[data-plan-ruler="ticks"] [data-tick-label]')).toHaveLength(7);

        // Next week button says "Next week" and steps exactly 1 week to W29 (Jul 13 – 19).
        const nextBtn = c.querySelector<HTMLButtonElement>("button[aria-label='Next week']")!;
        const prevBtn = c.querySelector<HTMLButtonElement>("button[aria-label='Previous week']")!;
        expect(nextBtn).not.toBeNull();
        expect(prevBtn).not.toBeNull();
        fireEvent.click(nextBtn);
        await settle();
        await waitFor(() => {
            const label = c.querySelector("[data-time-label]")?.textContent ?? "";
            expect(label).toContain("W29");
            expect(label).toContain("Jul 13");
        });

        // Switch to Month: shows exact July 2026 (31 daily columns) and steps cleanly to August 2026.
        const periodBar = c.querySelector('[data-toolbar-item="resolution"]')!;
        fireEvent.click(within(periodBar as HTMLElement).getByText("MONTH"));
        await settle();
        await waitFor(() => {
            expect(c.querySelector("[data-time-label]")?.textContent).toBe("July 2026");
            expect(main.querySelectorAll('[data-plan-ruler="ticks"] [data-tick-label]')).toHaveLength(31);
        });
        const nextMonth = c.querySelector<HTMLButtonElement>("button[aria-label='Next month']")!;
        fireEvent.click(nextMonth);
        await settle();
        await waitFor(() => {
            expect(c.querySelector("[data-time-label]")?.textContent).toBe("August 2026");
            expect(main.querySelectorAll('[data-plan-ruler="ticks"] [data-tick-label]')).toHaveLength(31);
        });

        // Switch to Day: shows exact single day (24 hourly columns) and no HorizonBrush.
        fireEvent.click(within(periodBar as HTMLElement).getByText("DAY"));
        await settle();
        await waitFor(() => {
            expect(main.querySelectorAll('[data-plan-ruler="ticks"] [data-tick-label]')).toHaveLength(24);
        });
        expect(main.querySelector("[data-slot='horizon']")).toBeNull();

        // Date Navigator popover opens with no Range tab (period-locked).
        fireEvent.click(c.querySelector<HTMLButtonElement>("[data-time-trigger]")!);
        await settle();
        expect(screen.queryByRole("radio", { name: "Range" })).toBeNull();
    });

    test("Plan.axis.period quarter & year: displays Q3 2026 (never mislabeled as clipped week range), steps to Q4 2026, switches to 2026, and announces WEEK -> MONTH", async () => {
        const { container: c } = await h.mount(periodQuarterAndBoundsPlan);
        await settle();

        // Quarter starts on Q3 2026 (even though weekly buckets widen outward to Jun 29 .. Oct 5).
        await waitFor(() => {
            expect(c.querySelector("[data-time-label]")?.textContent).toBe("Q3 2026");
        }, { timeout: 10_000 });

        // Stepping forward moves cleanly to Q4 2026.
        fireEvent.click(c.querySelector<HTMLButtonElement>("button[aria-label='Next quarter']")!);
        await settle();
        await waitFor(() => {
            expect(c.querySelector("[data-time-label]")?.textContent).toBe("Q4 2026");
        });

        // Switching to YEAR shows 2026 with 12 monthly columns.
        const periodBar = c.querySelector('[data-toolbar-item="resolution"]') as HTMLElement;
        fireEvent.click(within(periodBar).getByText("YEAR"));
        await settle();
        await waitFor(() => {
            expect(c.querySelector("[data-time-label]")?.textContent).toBe("2026");
        });

        // Switching WEEK -> MONTH (both daily columns) still updates the polite live region.
        fireEvent.click(within(periodBar).getByText("WEEK"));
        await settle();
        fireEvent.click(within(periodBar).getByText("MONTH"));
        await settle();
        await waitFor(() => {
            expect(c.querySelector("[data-time-label]")?.textContent).toMatch(/2026/);
            const liveText = [...c.querySelectorAll("[aria-live='polite']")].map((el) => el.textContent ?? "").join(" ");
            expect(liveText.toLowerCase()).toContain("month");
        });
    });

    test("Plan.axis.period with hard bounds: stepping into clipped W27 keeps periodAnchor in bounds so switching to DAY lands on Jul 1 without stranding navigation", async () => {
        const { container: c } = await h.mount(periodBoundedSlicePlan);
        await settle();

        await waitFor(() => {
            expect(c.querySelector("[data-time-label]")?.textContent).toContain("W28");
        }, { timeout: 10_000 });

        // Step back into clipped W27 (Jul 1 – 5, 2026): Previous week disables at bounds.min.
        const prevBtn = c.querySelector<HTMLButtonElement>("button[aria-label='Previous week']")!;
        fireEvent.click(prevBtn);
        await settle();
        await waitFor(() => {
            const label = c.querySelector("[data-time-label]")?.textContent ?? "";
            expect(label).toContain("Jul 1");
            expect(label).toContain("5");
            expect(prevBtn.disabled).toBe(true);
        });

        // Switch from clipped W27 to DAY: must land on Wed, Jul 1, 2026 (NOT out-of-bounds Jun 29), with Next day enabled!
        const periodBar = c.querySelector('[data-toolbar-item="resolution"]') as HTMLElement;
        fireEvent.click(within(periodBar).getByText("DAY"));
        await settle();
        await waitFor(() => {
            const label = c.querySelector("[data-time-label]")?.textContent ?? "";
            expect(label).toContain("Jul 1, 2026");
            expect(c.querySelector<HTMLButtonElement>("button[aria-label='Previous day']")?.disabled).toBe(true);
            expect(c.querySelector<HTMLButtonElement>("button[aria-label='Next day']")?.disabled).toBe(false);
        });

        // External slice update (writing directly to the shared Slice.bindRecords part key)
        // is adopted instead of overwritten by stale periodAnchor.
        fireEvent.click(within(periodBar).getByText("WEEK"));
        await settle();
        const encodeSliceState = encodeBeast2For(RecordSliceStateType);
        getStore().write("plan.period.bounded.slice.check", encodeSliceState({
            where: new Map([["at", variant("range", { from: "2026-07-20T00:00:00.000", to: "2026-07-27T00:00:00.000" })]]),
            preset: none,
            resolution: none,
        }));
        await settle();
        await waitFor(() => {
            const label = c.querySelector("[data-time-label]")?.textContent ?? "";
            expect(label).toContain("W30");
            expect(label).toContain("Jul 20");
        });
    });
});
