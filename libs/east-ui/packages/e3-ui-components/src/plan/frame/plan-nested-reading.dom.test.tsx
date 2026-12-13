/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Plan>` over paged rows reading their nested series a cell at a time
 * (#1438), on e3 itself, over the nested series records (`plan-nested`), left
 * open while another planner commits under it: the page reads the cells again
 * at the new revision, what it read before standing in. While that read is in
 * flight the page goes on as a live page does — its polls heard, the page
 * evaluated again as it is whenever a value in it moves, the windows read
 * again landing — and each time the reader is recomputed. The canvas is handed
 * one lead for it all, saying a read is in flight: a new one at every
 * recompute draws the canvas again for nothing, and a canvas whose draw
 * recomputes the reader does so without end (React's update-depth limit,
 * minified error 185, in place of the page). Landed, the canvas is handed one
 * lead more, reading no more, a version on.
 */

import { describe, test, expect, beforeEach, afterEach, onTestFinished, vi, type MockInstance } from "vitest";
import { East, type ValueTypeOf } from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Plan } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/fixtures/plan/plan-nested";
import type { TreePath } from "@elaraai/e3-types";
import type { E3Request } from "../../e3-web.test-utils.js";
import { evaluateAgain, evaluatesAgain } from "../../e3-web-mount.test-utils.js";
import { setNestedLeadProbe, type PlanNestedLead } from "../root/nested.js";
import { emulateWindowScroll } from "../window-scroll.test-utils.js";
import { planHarness, settle } from "./harness.test-utils.js";

const h = planHarness({ "plan/plan-nested.fixtures": ex });
evaluatesAgain();

/** A dataset's path as e3's requests name it: its fields, joined by dots. */
const pathText = (path: TreePath) => path.map((step) => step.value).join(".");
/** The machines' record, as e3's requests name it. */
const MACHINES = pathText(ex.machines.path as TreePath);
/** The machines' nested series index: what the cells are read through. */
const IN_TIME = ex.machines.indexes.machines_in_time;
/** Whether a request reads the machines' cells: a batch of searches of their nested series index, or of its runs. */
const readsCells = (request: E3Request) => request.dataset === MACHINES && (request.query.get("index") ?? undefined) === IN_TIME.name
    && (request.kind === "find" || request.kind === "runs");

/** What is logged as an error: nothing failed to read, and React gave up on no update. */
let errors: MockInstance<typeof console.error>;
beforeEach(() => {
    errors = vi.spyOn(console, "error");
});
afterEach(() => {
    const said = errors.mock.calls.map((call) => call.map(String).join(" "))
        .filter((line) => line.startsWith("[Plan]") || line.startsWith("Data.bindPaged") || /Maximum update depth/.test(line));
    errors.mockRestore();
    expect(said).toEqual([]);
});

/** Monday 2 to Monday 16 March 2026, a day at a time. */
const FROM = new Date("2026-03-02T00:00:00Z");
const TO = new Date("2026-03-16T00:00:00Z");

/** The thousand machines paged lean by their names beside their nested series index, each its jobs as runs. */
const nestedPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const machines = $.const(Data.bindPaged(ex.machines, { indexes: ["machines_by_name", "machines_in_time"] }));
    return Plan({
        axis: Plan.axis({ window: { min: FROM, max: TO }, resolution: "day", resolutions: ["day", "week", "month", "quarter", "year"] }),
        data: machines,
        series: [Plan.series.span(ex.Machine, {
            key: "presses", title: "Presses", label: (m) => m.name,
            runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.product, state: job.state })),
        })],
    });
}))) };

type MachineValue = ValueTypeOf<typeof ex.Machine>;

/** Another planner moves the first machine's first job a day on, through the record's patch door. */
async function anotherMoves(): Promise<void> {
    const now = (await h.read(ex.machines)) as ReadonlyMap<string, MachineValue>;
    const machine = now.get("M-10001")!;
    const [id, job] = [...machine.jobs][0]!;
    const jobs = new Map(machine.jobs);
    jobs.set(id, { ...job, start: new Date(job.start.getTime() + 86_400_000), end: new Date(job.end.getTime() + 86_400_000) });
    const next = new Map(now);
    next.set("M-10001", { ...machine, jobs });
    await h.patch(ex.machines, next);
}

/** Each lead the reader hands the canvas from now, until the test ends. */
function handed(): (PlanNestedLead | undefined)[] {
    const leads: (PlanNestedLead | undefined)[] = [];
    setNestedLeadProbe((lead) => { leads.push(lead); });
    onTestFinished(() => setNestedLeadProbe(undefined));
    return leads;
}

describe("a Plan reading its rows' nested series, read again under another planner's commit (#1438)", () => {
    test("while the read is in flight the canvas is handed one lead, saying so, however often the page polls and is evaluated again; landed, one lead more, reading no more, a version on", async () => {
        onTestFinished(emulateWindowScroll());
        const leads = handed();
        const { container } = await h.mount(nestedPlan);
        await settle();
        // The first read landed: the lead the canvas draws with.
        const first = leads.at(-1)!;
        expect(first.reading).toBe(false);
        const before = leads.length;

        // The cells read again at the commit's revision, held in flight, as a slow read is.
        const held = h.e3.hold(readsCells);
        await anotherMoves();
        await held.holding;
        // The page goes on meanwhile: its polls heard, and the page evaluated again, every tracked read in it run again.
        for (let poll = 0; poll < 3; poll++) await h.poll();
        for (let evaluation = 0; evaluation < 5; evaluation++) await evaluateAgain();
        const whileHeld = leads.slice(before);
        // One lead, the landed one saying a read is in flight: its cells, version and stamp as they were.
        expect(whileHeld.map((lead) => [lead?.reading, lead?.version, lead?.stamp])).toEqual([[true, first.version, first.stamp]]);
        expect(whileHeld[0]!.cells).toBe(first.cells);

        // Landed: a lead reading no more, its version one on, its stamp past the first's.
        held.release();
        await settle();
        const landed = leads.slice(before + 1);
        expect(landed.length).toBeGreaterThan(0);
        expect(landed.every((lead) => lead?.reading === false)).toBe(true);
        expect(landed.at(-1)!.version).toBe(first.version + 1);
        expect(landed.at(-1)!.stamp).toBeGreaterThan(first.stamp);
        expect(container.textContent).not.toContain("East Render Error");
    }, 120_000);
});
