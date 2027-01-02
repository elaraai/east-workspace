/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * One record of every kind of step (#1769), on e3 itself: `planCaseKinds`
 * mounts as a surface mounts it — the works' machines a page at a time, drawn
 * by what they are, and a kind of event per case of the steps' `kind` field,
 * each drawn its own way on the machines of its kind: the runs as bars and the
 * setups as marks on the presses, the shifts as chips on the crews, none on
 * another's machines. Every kind is read a cell at a time through the one
 * source they share, through its one series index, the steps never read
 * whole, and the footer counts that source's steps once.
 *
 * And a conflict of such a record (#2185), in a hall whose presses and crews
 * are both numbered from 1: a shift's card names the crews, and never the
 * press of that number.
 */

import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { waitFor } from "@testing-library/react";
import * as ex from "@elaraai/e3-ui/examples/plan/plan-case-kinds";
import { DateTimeType, DictType, East, NullType, StringType, StructType, VariantType, variant, type ValueTypeOf } from "@elaraai/east";
import { EventStateType } from "@elaraai/east-ui";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import e3 from "@elaraai/e3";
import type { TreePath } from "@elaraai/e3-types";
import { Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import { conflictCards } from "../../e3-web-mount.test-utils.js";
import { boundFrame, frameScrolls } from "../../sheet/frame.test-utils.js";
import { carryRun } from "../plan-move.test-utils.js";
import { el, entry, planHarness, rowAt, settle, slot } from "./harness.test-utils.js";

const Machine = StructType({ name: StringType });
const Hall = StructType({ name: StringType, presses: DictType(StringType, Machine), crews: DictType(StringType, Machine) });
const Steps = DictType(StringType, StructType({
    title: StringType, machine: StringType, start: DateTimeType, end: DateTimeType, state: EventStateType, what: VariantType({ run: NullType, shift: NullType }),
}));
const october = (day: number) => new Date(Date.UTC(2026, 9, day));
/** A run on Press One and a shift of the night crew, both on machine 1. */
const STEPS: ValueTypeOf<typeof Steps> = new Map([
    ["R-1", { title: "Brochures", machine: "1", start: october(6), end: october(7), state: variant("confirmed", null), what: variant("run", null) }],
    ["S-1", { title: "Shift of six", machine: "1", start: october(6), end: october(7), state: variant("confirmed", null), what: variant("shift", null) }],
]);
const numberedHalls = e3.record("numbered_halls", DictType(StringType, Hall), {
    initial: new Map([["H1", {
        name: "Hall 1",
        presses: new Map([["1", { name: "Press One" }], ["2", { name: "Press Two" }]]),
        crews: new Map([["1", { name: "Night crew" }], ["2", { name: "Day crew" }]]),
    }]]),
});
const numberedSteps = e3.record("numbered_steps", Steps, { initial: STEPS, mutations: (mutation) => ({ patch: mutation.patch() }) });
const numberedPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const halls = $.const(Record.bind(numberedHalls, []));
    const steps = $.const(Record.bind(numberedSteps, ["patch"]));
    return Plan({
        axis: Plan.axis({ window: { min: october(5), max: october(12) }, resolution: "day", now: october(5) }),
        data: halls.read(),
        series: [Plan.series.group(Hall, {
            key: "halls", title: "Halls", label: (hall) => hall.name,
            children: [
                Plan.children("presses", [Plan.series.resources(Machine, { key: "presses", title: "Presses", label: (one) => one.name })]),
                Plan.children("crews", [Plan.series.resources(Machine, { key: "crews", title: "Crews", label: (one) => one.name })]),
            ],
        })],
        events: Schedule.events.kinds(steps, "what", {
            run: { name: "Run", icon: "print", title: "title", start: "start", end: "end", resource: { field: "machine", of: "presses" } },
            shift: { name: "Shift", icon: "users", title: "title", start: "start", end: "end", resource: { field: "machine", of: "crews" } },
        }, { state: "state" }),
    });
}))) };

const h = planHarness({ "plan/plan-case-kinds": ex, "plan/numbered": { numberedHalls, numberedSteps } });

/** A record's path, as e3's requests name it. */
const pathText = (path: TreePath) => path.map((step) => step.value).join(".");

// The example's frame as a browser lays it: 700px tall, each mounted row as tall as it draws.
let restore: (() => void)[] = [];
beforeEach(() => { restore = [boundFrame(700), frameScrolls()]; });
afterEach(() => { for (const undo of restore.reverse()) undo(); });

describe("one record of every kind of step on e3 (#1769)", () => {
    test("planCaseKinds: each kind of step drawn its own way on the machines of its kind, none on another's, all read through the one source's series index", async () => {
        const { container: c } = await h.mount(ex.planCaseKinds);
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
            expect(main.querySelector(el("data-mark", "setup", "S-01"))?.closest("[data-plan-row]")?.getAttribute("data-plan-row")).toContain("P1");
        });
        // No kind on another's machines: no run nor setup on a crew, no shift on a press.
        expect(main.querySelector(`${crew} [data-run], ${crew} [data-mark]`)).toBeNull();
        expect(main.querySelector(`${press} [data-chip]`)).toBeNull();
        // The footer counts the week's nine steps once: the one source all three kinds read through, counted once.
        await waitFor(() => expect(slot(c, "footer")?.textContent).toMatch(/^9 events/));
        // Every kind's cells through the one source's series index, and the steps never read whole.
        const dataset = pathText(ex.planCaseSteps.path as TreePath);
        expect(h.readKinds(dataset, "plan_case_steps_by_machine_week")).toEqual(expect.arrayContaining(["find", "runs"]));
        expect(h.requests("read", dataset)).toEqual([]);
    });
});

describe("a conflict of one record of two kinds, whose machines share their numbers (#2185)", () => {
    test("a shift moved a day here, and given another crew elsewhere: its card names the crews, and never the press of that number", async () => {
        const { container: c } = await h.mount(numberedPlan, { drag: true });
        const shift = () => c.querySelector<HTMLElement>(el("data-run", "shift", "S-1"));
        await waitFor(() => expect(shift()).not.toBeNull());
        await carryRun(shift()!, { key: "ArrowRight" });
        await h.commit(numberedSteps, new Map([...STEPS, ["S-1", { ...STEPS.get("S-1")!, machine: "2" }]]));
        await settle();
        const cards = await conflictCards(c);
        expect(cards).toHaveLength(1);
        expect(cards[0]!.yours).toContain("Night crew");
        expect(cards[0]!.theirs).toContain("Day crew");
        expect(`${cards[0]!.yours} ${cards[0]!.theirs}`).not.toMatch(/Press/);
    });
});
