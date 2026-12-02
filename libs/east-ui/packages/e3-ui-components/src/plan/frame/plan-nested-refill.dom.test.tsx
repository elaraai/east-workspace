/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Plan>` over paged rows beside their nested series index, each window made
 * again in the rows its cells moved alone (#1438), on e3 itself: a print works'
 * halls, the lines in a hall, the presses on a line — each level drawing its
 * own share a day, read a cell at a time through the nested series index —
 * beneath each press its landing, not drawn (a `kinds` case with `row: false`),
 * and beneath that a row for each step its jobs land on; the jobs one event
 * kind on those steps, read a cell at a time through their series index.
 *
 * Through a script of a fold, an unfold, a scroll, a change of range and a
 * change of period, every window the nested series' wrapper hands on is, by
 * East's equality, the window the seam's `rows` makes whole from the same
 * cells, shading and drafts, and every window the event kinds' join hands on
 * the window a whole `place` joins with the same events — whether it was made
 * whole, kept as it was or patched. A fold makes the rows at the paths it moved
 * and above them alone, never a whole window, and the joins over it join those
 * rows alone.
 */

import { describe, test, expect, vi, onTestFinished } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import {
    DateTimeType, DictType, East, FloatType, NullType, OptionType, SortedSet, StringType, StructType, VariantType, compareFor, equalFor, some, variant,
    type ValueTypeOf,
} from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import type { TreePath } from "@elaraai/e3-types";
import type { E3Request } from "../../e3-web.test-utils.js";
import { rowKeyOf } from "../model.js";
import { setJoinedProbe } from "../root/events.js";
import { setNestedPagedProbe, type PlanNestedPaged } from "../root/nested.js";
import { emulateWindowScroll, scrollStopped } from "../window-scroll.test-utils.js";
import { SCHEDULE_CELL_BLOCK } from "../../shared/schedule/cells.js";
import { entry } from "../row-id.test-utils.js";
import { act, pickDate, planHarness, settle, slot, zoomTo } from "./harness.test-utils.js";

// ── The records ──────────────────────────────────────────────────────────────

const DAY = 86_400_000;
const FIRST = new Date("2026-07-13T00:00:00Z");
const LAST = new Date("2026-07-27T00:00:00Z");
/** The days the rows' shares and the jobs run over: four weeks either side of the window. */
const SPAN_FROM = FIRST.getTime() - 28 * DAY;
const SPAN_DAYS = 70;

const StepRow = StructType({});
const LandingKind = VariantType({ press: NullType });
const Landing = StructType({ what: LandingKind, steps: DictType(StringType, StepRow) });
const Press = StructType({ capacity: FloatType, utilisation: DictType(DateTimeType, FloatType), landing: DictType(StringType, Landing) });
const Line = StructType({ name: StringType, occupancy: DictType(DateTimeType, FloatType), rows: DictType(StringType, Press) });
const Hall = StructType({ name: StringType, occupancy: DictType(DateTimeType, FloatType), lines: DictType(StringType, Line) });
const Halls = DictType(StringType, Hall);
const Job = StructType({ press: OptionType(StringType), step: StringType, start: DateTimeType, end: DateTimeType, title: StringType });
const Jobs = DictType(StringType, Job);

const HALLS = 3;
const LINES = 2;
/** Presses a line: the first hall's lines long — a hall of hundreds of rows — the others' short. */
const pressesIn = (h: number) => (h === 0 ? 40 : 4);
const STEPS = ["fold", "print", "trim"];
const hallKey = (h: number) => `H${h}`;
const lineKey = (h: number, l: number) => `H${h}L${l}`;
const pressKey = (h: number, l: number, p: number) => `P${h}${l}${p}`;

/** A share a day over the span, from a seed: what a hall, a line or a press holds each day. */
function shares(seed: number): ValueTypeOf<typeof Hall>["occupancy"] {
    return new Map(Array.from({ length: SPAN_DAYS }, (_x, d) => [new Date(SPAN_FROM + d * DAY), ((seed * 37 + d * 11) % 100) as number] as const)) as never;
}

function halls(): ValueTypeOf<typeof Halls> {
    const out = new Map<string, ValueTypeOf<typeof Hall>>();
    for (let h = 0; h < HALLS; h++) {
        const lines = new Map<string, ValueTypeOf<typeof Line>>();
        for (let l = 0; l < LINES; l++) {
            const presses = new Map<string, ValueTypeOf<typeof Press>>();
            for (let p = 0; p < pressesIn(h); p++) {
                const code = pressKey(h, l, p);
                presses.set(code, {
                    capacity: 1000 + p, utilisation: shares(h * 100 + l * 10 + p),
                    landing: new Map([[code, { what: variant("press", null), steps: new Map(STEPS.map((step) => [step, {}] as const)) }]]) as never,
                });
            }
            lines.set(lineKey(h, l), { name: `Line ${h}.${l}`, occupancy: shares(h * 10 + l), rows: presses as never });
        }
        out.set(hallKey(h), { name: `Hall ${h}`, occupancy: shares(h), lines: lines as never });
    }
    return out as never;
}

/** A job a press a step, across the span: what the event kind lands on the step rows. */
function jobs(): ValueTypeOf<typeof Jobs> {
    const out = new Map<string, ValueTypeOf<typeof Job>>();
    let n = 0;
    for (let h = 0; h < HALLS; h++) for (let l = 0; l < LINES; l++) for (let p = 0; p < pressesIn(h); p++) {
        STEPS.forEach((step, s) => {
            for (let k = 0; k < 3; k++) {
                const at = new Date(FIRST.getTime() + ((n * 5 + k * 17) % 35 - 7) * DAY + (8 + s) * 3_600_000);
                out.set(`J${String(n++).padStart(4, "0")}`, {
                    press: some(pressKey(h, l, p)), step, start: at, end: new Date(at.getTime() + 4 * 3_600_000), title: `Job ${n}`,
                });
            }
        });
    }
    return out as never;
}

export const refillHalls = e3.record("refill_halls", Halls, {
    initial: halls(),
    indexes: (index) => ({
        refill_halls_by_name: index.on(["name"]),
        refill_halls_in_time: index.nestedSeries({
            collections: {
                occupancy: index.nestedSeries.values(),
                lines: index.nestedSeries.rows({
                    occupancy: index.nestedSeries.values(),
                    rows: index.nestedSeries.rows({
                        utilisation: index.nestedSeries.values(),
                        landing: index.nestedSeries.rows({ steps: index.nestedSeries.rows({}) }),
                    }),
                }),
            },
            tile: "day",
            summary: ["week", "month"],
        }),
    }),
});

export const refillJobs = e3.record("refill_jobs", Jobs, {
    initial: jobs(),
    indexes: (index) => ({
        refill_jobs_by_time: index.interval({ from: "start", to: "end" }),
        refill_jobs_by_press_week: index.flatSeries({ key: "press", from: "start", to: "end", tile: "week" }),
        refill_jobs_by_press_day: index.summary({ key: "press", from: "start", to: "end", tile: "day" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = planHarness({ "plan/nested-refill": { refillHalls, refillJobs } });

// ── The page ─────────────────────────────────────────────────────────────────

const share = { min: 0, max: 100 } as const;

const page = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const record = $.let(Record.bind(refillJobs, ["patch"]));
    const entries = $.let(Data.bindPaged(refillJobs));
    const slice = $.let(Slice.bindRecords("plan.nested.refill", {
        rows: {
            source: Data.bindPaged(refillHalls, { indexes: ["refill_halls_by_name", "refill_halls_in_time"] }),
            fields: { name: { label: "Hall" } },
        },
        job: {
            source: Data.bindPaged(refillJobs, { indexes: ["refill_jobs_by_time", "refill_jobs_by_press_week", "refill_jobs_by_press_day"] }),
            fields: { start: { label: "Dates" } }, range: "start",
        },
    }));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max: LAST }, resolution: "day", resolutions: ["day", "week"] }),
        slice: { slice },
        series: [Plan.series.group(Hall, {
            key: "halls", title: "Halls", label: (hall) => hall.name,
            summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), share),
            children: Plan.children("lines", [Plan.series.group(Line, {
                key: "lines", title: "Lines", label: (line) => line.name,
                summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), share),
                children: Plan.children("rows", [Plan.series.group(Press, {
                    key: "presses", title: "Presses", label: (_press, code) => code,
                    summary: Plan.heatCells(Plan.values("utilisation", (u) => ({ value: some(u) })), share),
                    children: Plan.children("landing", [Plan.series.kinds(Landing, "what", {
                        press: {
                            title: "Press", row: false,
                            children: Plan.children("steps", [Plan.series.resources(StepRow, { key: "press_steps", title: "Steps", label: (_step, key) => key })]),
                        },
                    })]),
                })]),
            })]),
        })],
        events: {
            job: Schedule.events(record, {
                name: "Job", icon: "list-check", draw: "marks", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "press" }, child: { field: "step", of: "press_steps" },
                overlaps: "allow", locked: () => true, entries,
            }),
        },
    });
}))) };

// ── What each window holds, against a whole build ───────────────────────────

const blocksEqual = equalFor(Plan.Types.Blocks);

/** One window the nested series' wrapper handed on, and whether it is what a whole build of the same gives. */
interface Handed { readonly paged: PlanNestedPaged; readonly whole: boolean; readonly rows: number }
/** One window the event kinds' join handed on, how, and whether it is what a whole join gives. */
interface Joined { readonly how: string; readonly whole: boolean }

/** Listens to both layers through a step: each window checked against a whole build of the same as it is handed on. */
function listen() {
    const handed: Handed[] = [];
    const joined: Joined[] = [];
    setNestedPagedProbe((paged) => {
        // A window made under the page's folds (#1847) is held to the seam's `lazy` under the same folds, every entry made.
        const read = paged.folds !== undefined && paged.seam.lazy.type === "some"
            ? paged.seam.lazy.value.rows(paged.offset, paged.limit, paged.lead.cells, paged.rows as never, paged.lead.shading, paged.folds,
                new SortedSet<string>([], compareFor(StringType)))
            : paged.seam.rows(paged.offset, paged.limit, paged.lead.cells, paged.rows as never, paged.lead.shading);
        const rows = paged.blocks.reduce((n, block) => n + block.rows.length, 0);
        handed.push({ paged, rows, whole: read.type === "some" && blocksEqual(paged.blocks as never, read.value as never) });
    });
    setJoinedProbe((blocks, out, how, with_) => {
        const whole = with_.seam.place([...blocks], with_.placed, with_.shading, [...with_.hidden], false);
        joined.push({ how, whole: blocksEqual(out as never, whole as never) });
    });
    onTestFinished(() => { setNestedPagedProbe(undefined); setJoinedProbe(undefined); });
    /** What the step handed on since the last: every window held to a whole build, and how each was made. */
    const step = (name: string) => {
        const windows = handed.splice(0);
        const joins = joined.splice(0);
        expect(windows.filter((one) => !one.whole).map((one) => `${one.paged.how} ${one.paged.offset}`), `${name}: windows a whole build differs from`).toEqual([]);
        expect(joins.filter((one) => !one.whole).map((one) => one.how), `${name}: joins a whole join differs from`).toEqual([]);
        return {
            how: windows.map((one) => one.paged.how),
            built: windows.reduce((n, one) => n + one.paged.built, 0),
            rows: windows.reduce((n, one) => n + one.rows, 0),
            refilled: windows.filter((one) => one.paged.how === "refilled"),
            cut: windows.filter((one) => one.paged.how === "cut"),
            joins: joins.map((one) => one.how),
        };
    };
    return { step };
}

/** The rows mounted now. */
const mounted = (container: HTMLElement): string[] =>
    [...container.querySelectorAll<HTMLElement>("[data-plan-row], [data-plan-group]")].map((row) => row.getAttribute("data-plan-row") ?? row.getAttribute("data-plan-group") ?? "");

/** A group's band, by its row. */
const band = (container: HTMLElement, id: ReturnType<typeof entry>) => container.querySelector<HTMLElement>(`[data-plan-group=${JSON.stringify(rowKeyOf(id))}]`);

describe("a Plan over rows paged beside their nested series index, each window made again in the rows that moved (#1438)", () => {
    test("through a fold, an unfold, a scroll, a change of range and of period, every window and every join is a whole build's; a fold makes only the rows at the paths it moved", async () => {
        const restore = emulateWindowScroll();
        onTestFinished(restore);
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const { step } = listen();

        const { container } = await h.mount(page);
        await waitFor(() => expect(container.querySelectorAll("[data-plan-row]").length).toBeGreaterThan(0), { timeout: 120_000 });
        await settle();
        await waitFor(() => expect(container.querySelector("[data-plan-row] [data-mark]")).not.toBeNull(), { timeout: 120_000 });
        await settle();
        const open = step("open");
        expect(open.how).toContain("whole");

        // A line folded: its presses' cells are no longer read, so their paths move — and the line's and its hall's above them.
        const line = entry("lines", hallKey(0), lineKey(0, 0));
        await waitFor(() => expect(band(container, line)).not.toBeNull());
        fireEvent.click(band(container, line)!);
        await settle();
        await waitFor(() => expect(band(container, line)!.getAttribute("aria-expanded")).toBe("false"));
        await settle();
        const fold = step("fold");
        // Never a window made whole for a fold: the rows at the paths it moved, and above them, made again alone.
        expect(fold.how).not.toContain("whole");
        expect(fold.refilled.length).toBeGreaterThan(0);
        for (const one of fold.refilled) expect(one.paged.built).toBeLessThan(one.rows);
        // Made under the page's folds (#1847), the fold cuts the entry it moved from the rows its window holds — they hold
        // every row that shows now and those directly beneath them — making none of them: rows change places, so the join
        // over a cut is a whole one at most, of a window holding the rows that show; every other join joins the rows moved.
        expect(fold.how).toContain("cut");
        expect(fold.how).not.toContain("grafted");
        for (const one of fold.cut) expect(one.paged.built).toBe(0);
        expect(fold.joins.filter((how) => how === "whole").length).toBeLessThanOrEqual(fold.cut.length);

        // Unfolded again: the presses' cells read again, their rows made again.
        fireEvent.click(band(container, line)!);
        await settle();
        await waitFor(() => expect(band(container, line)!.getAttribute("aria-expanded")).toBe("true"));
        await settle();
        const unfold = step("unfold");
        expect(unfold.how).not.toContain("whole");
        for (const one of unfold.refilled) expect(one.paged.built).toBeLessThan(one.rows);

        // A scroll down the rows, resting there.
        act(() => { window.scrollTo({ top: 1200 }); });
        await scrollStopped();
        await settle();
        const scroll = step("scroll");

        // A change of range: the window a week on.
        await pickDate(container, new Date(FIRST.getTime() + 7 * DAY));
        await settle();
        const range = step("range");

        // A change of period: weeks.
        await zoomTo(container, "week");
        await settle();
        const period = step("period");

        // Each step made only what it moved: printed for the record of what each built.
        const counts = { open, fold, unfold, scroll, range, period };
        process.stdout.write(`\n### refill steps: ${JSON.stringify(Object.fromEntries(Object.entries(counts).map(([name, s]) =>
            [name, { how: s.how, built: s.built, rows: s.rows, joins: s.joins }])))}\n`);
        expect(mounted(container).length).toBeGreaterThan(0);
    }, 600_000);

    test("a read of the rows' nested series that e3 refuses is said on the footer's line with Retry, which asks it again, and the cells land (#1438)", async () => {
        const restore = emulateWindowScroll();
        onTestFinished(restore);
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const halls = (refillHalls.path as TreePath).map((step) => step.value).join(".");
        // Every key search of the halls' nested series index refused, as a gateway that gave up refuses.
        const refused = (request: E3Request) => request.kind === "find" && request.dataset === halls
            && (request.query.get("index") ?? undefined) === "refill_halls_in_time";
        const stop = h.e3.fail(refused, { status: 500, type: "internal", message: "the gateway gave up" });
        const { container } = await h.mount(page);
        await waitFor(() => expect(container.querySelectorAll("[data-plan-row]").length).toBeGreaterThan(0), { timeout: 120_000 });
        const line = () => slot(container, "footer")!.querySelector<HTMLElement>("[data-footer-line]")!;
        await waitFor(() => expect(line().hasAttribute("data-failed")).toBe(true), { timeout: 60_000 });
        expect(line().textContent).toContain("Couldn't read rows");
        expect(h.requests().filter(refused).length).toBeGreaterThan(0);
        // No cell read: the halls' shares were never asked for.
        const runs = (request: E3Request) => request.kind === "runs" && request.dataset === halls
            && (request.query.get("index") ?? undefined) === "refill_halls_in_time";
        expect(h.requests().filter(runs)).toEqual([]);
        // e3 answers again, and Retry asks at once: the line clears and the halls' shares draw.
        stop();
        const asked = h.requests().filter(refused).length;
        await act(async () => { fireEvent.click(line().querySelector("[data-line-retry]")!); });
        await settle();
        await waitFor(() => expect(line().hasAttribute("data-failed")).toBe(false), { timeout: 60_000 });
        expect(h.requests().filter(refused).length).toBeGreaterThan(asked);
        await waitFor(() => expect(h.requests().filter(runs).length).toBeGreaterThan(0), { timeout: 60_000 });
        // Folded, a hall draws its shares as read.
        fireEvent.click(band(container, entry("halls", hallKey(0)))!);
        await settle();
        await waitFor(() => expect(band(container, entry("halls", hallKey(0)))!.querySelector("[data-plan-bucket]")).not.toBeNull(), { timeout: 60_000 });
    }, 600_000);

    test("a hall of hundreds of rows unfolded asks cells for no more rows than the view held and the block read ahead, before the view is told again", async () => {
        const restore = emulateWindowScroll();
        onTestFinished(restore);
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const halls = (refillHalls.path as TreePath).map((step) => step.value).join(".");
        const { container } = await h.mount(page);
        await waitFor(() => expect(container.querySelectorAll("[data-plan-row]").length).toBeGreaterThan(0), { timeout: 120_000 });
        await settle();
        // The first hall folded: the view rests over the halls after it.
        const first = entry("halls", hallKey(0));
        fireEvent.click(band(container, first)!);
        await settle();
        await waitFor(() => expect(band(container, first)!.getAttribute("aria-expanded")).toBe("false"));
        await scrollStopped();
        await settle();
        // Weeks, while it is folded: the cells of its rows, read by the day, are held for none of the weeks' tiles.
        await zoomTo(container, "week");
        await settle();
        await scrollStopped();
        await settle();
        // Unfolded: hundreds of its rows now stand between the view's first row and its last as last told.
        const from = h.requests().length;
        fireEvent.click(band(container, first)!);
        await settle();
        await scrollStopped();
        await settle();
        // Each run asked of the nested index — a row's collection at a level — by its literals but its tiles'.
        const asked = new Set(h.requests().slice(from)
            .filter((request) => request.kind === "find" && request.dataset === halls && (request.query.get("index") ?? undefined) === "refill_halls_in_time")
            .flatMap((request) => request.searches.map((search) => ("from" in search && search.from !== undefined ? search.from.slice(0, -1).join("\u0001") : ""))));
        // The rows laid out from the hall down, in order: the hall, then each line and each press with its steps beneath.
        const laidOut: boolean[] = [true];
        for (let l = 0; l < LINES; l++) {
            laidOut.push(true);
            for (let p = 0; p < pressesIn(0); p++) laidOut.push(true, ...STEPS.map(() => false));
        }
        // At most the blocks the view's rows meet — the view's first row the hall's — and the block read ahead: the rows
        // drawing a share among them, each read at one level.
        const bound = laidOut.slice(0, 2 * SCHEDULE_CELL_BLOCK).filter((reads) => reads).length;
        expect(asked.size).toBeGreaterThan(0);
        expect(asked.size).toBeLessThanOrEqual(bound);
    }, 600_000);
});
