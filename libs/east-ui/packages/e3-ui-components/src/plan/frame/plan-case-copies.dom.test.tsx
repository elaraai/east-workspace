/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A kind of one case of its record drawn from the copies a series index holds
 * of its events (#1826), on e3 itself: `planCaseKinds`' Plan over the case
 * copies fixture, whose `step` source lists the steps' tiles — each a copy of
 * its step holding the step's `kind` — as its one series index. Mounted as a
 * surface mounts it, the works' machines a page at a time, each kind of step
 * is drawn its own way on the machines of its kind from the tiles every kind
 * shares — the runs as bars and the setups as marks on the presses, the shifts
 * as chips on the crews — and no kind draws a step of another case: a setup is
 * never a run's bar, nor a run a setup's mark, though both are tiles on the one
 * press. Every kind's cells are read through the tiles' index — no window of
 * steps is read through the interval index — and no step's row is read. A
 * stored shift under its crew size's least wears the warn ring and is warned
 * of, from its tile, as it is drawn from the steps' rows (#1585).
 */

import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { waitFor } from "@testing-library/react";
import { East, variant, type ValueTypeOf } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import * as fx from "@elaraai/e3-ui/fixtures/plan/plan-case-copies";
import type { TreePath } from "@elaraai/e3-types";
import { boundFrame, frameScrolls } from "../../sheet/frame.test-utils.js";
import { el, entry, planHarness, rowAt, settle, slot } from "./harness.test-utils.js";

const h = planHarness({ "plan/plan-case-copies.fixtures": fx });

/** A record's path, as e3's requests name it. */
const pathText = (path: TreePath) => path.map((step) => step.value).join(".");
/** The steps' record, as e3's requests name it. */
const STEPS = pathText(fx.copySteps.path as TreePath);
/** The steps' tiles' index: the one series index the `step` source lists. */
const TILES = "plan_copy_step_tiles_by_machine_week";
/** The steps' own rows by machine and week: a series index of no copies, for the same Plan drawn from rows. */
const ROWS = "plan_copy_steps_by_machine_week";
/** The steps' interval index: the window's count and bounds, and the backlog. */
const TIME = "plan_copy_steps_by_time";

// The frame as a browser lays it: 700px tall, each mounted row as tall as it draws.
let restore: (() => void)[] = [];
beforeEach(() => { restore = [boundFrame(700), frameScrolls()]; });
afterEach(() => { for (const undo of restore.reverse()) undo(); });

/**
 * The works' machines a page at a time, drawn by what they are, and a kind of event per case of the steps' `kind`, each
 * drawn its own way on the machines of its kind: every kind read through the one `step` source, its series index the
 * steps' tiles unless given; and, `bounded`, a shift's crew size held to at least 1.
 */
const copiesPlan = ({ series = TILES, bounded = false }: { series?: typeof TILES | typeof ROWS; bounded?: boolean } = {}) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const steps = $.const(Record.bind(fx.copySteps, ["patch"]));
    const stepEntries = $.const(Data.bindPaged(fx.copySteps));
    const slice = $.const(Slice.bindRecords("plan.case.copies.dom", {
        rows: { source: Data.bindPaged(fx.copyMachines, { indexes: ["plan_copy_machines_by_name"] }), label: "Machines", search: ["name"] },
        step: {
            source: Data.bindPaged(fx.copySteps, { indexes: [TIME, series, "plan_copy_steps_by_machine_month"] }),
            label: "Steps", fields: { start: { label: "Dates" } }, range: "start",
        },
    }));
    return Plan({
        axis: Plan.axis({
            window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-12T00:00:00Z") },
            resolution: "day", resolutions: ["day", "week", "month"], now: new Date("2026-10-05T16:00:00Z"),
        }),
        slice: { slice },
        series: [Plan.series.kinds(fx.CopyMachine, "what", {
            press: { title: "Presses", icon: "print", label: (press) => press.name },
            crew: { title: "Crews", icon: "users", label: (crew) => crew.name },
        })],
        events: Schedule.events.kinds(steps, "kind", {
            run: {
                name: "Print run", icon: "print", title: (_step, _key, run) => run.title, start: "start", end: "end",
                resource: { field: "on", of: { press: "press" } },
            },
            setup: {
                name: "Setup", icon: "wrench", draw: "marks", title: (_step, _key, setup) => East.str`${setup.plates} plates`,
                start: "start", end: "end", resource: { field: "on", of: { press: "press" } },
            },
            shift: {
                name: "Crew shift", icon: "users", draw: "cards", title: (_step, _key, shift) => East.str`Crew of ${shift.people}`,
                start: "start", end: "end", resource: { field: "on", of: { crew: "crew" } },
                ...(bounded && { fields: { people: Schedule.field.number({ label: "Crew size", min: 1n }) } }),
            },
        }, { state: "state", entries: stepEntries, source: "step" }),
        inspector: true,
    });
}))) });

describe("a kind of one case drawn from the copies a series index holds, on e3 (#1826)", () => {
    test("each kind draws its own case's steps from the tiles every kind shares, none of another's, and no step's row is read", async () => {
        const { container: c } = await h.mount(copiesPlan());
        await settle();
        const main = slot(c, "main") ?? c;
        expect([...c.querySelectorAll("[data-plan-diagnostic],[data-plan-error],[role='alert']")].map((node) => node.textContent ?? "")).toEqual([]);
        const press = rowAt(entry("press", "P1"));
        const crew = rowAt(entry("crew", "C1"));
        await waitFor(() => {
            // The runs as bars on the press's own row, the shifts as chips on the crew's.
            expect(main.querySelector(`${press} ${el("data-run", "run", "S-02")}`)).not.toBeNull();
            expect(main.querySelector(`${crew} ${el("data-chip", "shift", "S-07")}`)).not.toBeNull();
            // The setups as marks, on the row the press draws its marks on.
            expect(main.querySelector(`${rowAt(entry("press.marks", "P1"))} ${el("data-mark", "setup", "S-01")}`)).not.toBeNull();
        });
        // A kind draws its own case's tiles alone: a setup's tile is no run's bar, a run's no setup's mark, though both
        // are tiles on Press 1 that every kind is handed; and a shift's is no run's, nor a run's a shift's.
        for (const setup of ["S-01", "S-03", "S-05"]) expect(main.querySelector(el("data-run", "run", setup))).toBeNull();
        for (const run of ["S-02", "S-04", "S-06"]) expect(main.querySelector(el("data-mark", "setup", run))).toBeNull();
        expect(main.querySelector(el("data-run", "run", "S-07"))).toBeNull();
        expect(main.querySelector(el("data-chip", "shift", "S-02"))).toBeNull();
        // No kind on another's machines: no run nor setup on a crew, no shift on a press.
        expect(main.querySelector(`${crew} [data-run], ${crew} [data-mark]`)).toBeNull();
        expect(main.querySelector(`${press} [data-chip]`)).toBeNull();
        // The footer counts the week's nine steps once: the one source all three kinds read through, counted once.
        await waitFor(() => expect(slot(c, "footer")?.textContent).toMatch(/^9 events/));
        // Every kind's cells through the tiles' index, and no step's row read: neither whole nor by its key.
        expect(h.readKinds(STEPS, TILES)).toEqual(expect.arrayContaining(["find", "runs"]));
        expect(h.requests("read", STEPS)).toEqual([]);
        expect(h.requests("rows", STEPS)).toEqual([]);
        // The interval index serves the window's count, its range's bounds — an entry each — and the backlog's two steps:
        // no kind reads a window of steps through it.
        const throughTime = (kind: "page" | "runs") => h.requests(kind, STEPS).filter((request) => request.query.get("index") === TIME);
        expect(throughTime("runs")).toEqual([]);
        expect(throughTime("page").map((request) => [request.query.get("offset"), request.query.get("limit")]).filter(([, limit]) => limit !== "1"))
            .toEqual([["0", "2"]]);
    });

    // A stored shift under its crew size's least, the bound on its case's own field (`kind.shift.people`): its chip wears
    // the warn ring and the toolbar warns of it — from its tile, as from its row (#1585).
    for (const [series, from] of [[TILES, "its tile"], [ROWS, "its row"]] as const) {
        test(`a stored shift under its crew size's least is warned of, drawn from ${from}`, async () => {
            const steps = new Map(fx.copySteps.default as ReadonlyMap<string, ValueTypeOf<typeof fx.CopyStep>>);
            steps.set("S-07", { ...steps.get("S-07")!, kind: variant("shift", { people: 0n }) });
            await h.commit(fx.copySteps, steps);
            const { container: c } = await h.mount(copiesPlan({ series, bounded: true }));
            await settle();
            const chip = (key: string) => slot(c, "main")!.querySelector<HTMLElement>(`${rowAt(entry("crew", "C1"))} ${el("data-chip", "shift", key)}`);
            await waitFor(() => expect([chip("S-07")?.hasAttribute("data-bounds"), chip("S-08")?.hasAttribute("data-bounds")]).toEqual([true, false]));
            const issues = slot(c, "toolbar")!.querySelector<HTMLButtonElement>('[data-slot="historyIssues"] button');
            expect(issues?.getAttribute("aria-label")).toBe("1 warning");
        });
    }
});
