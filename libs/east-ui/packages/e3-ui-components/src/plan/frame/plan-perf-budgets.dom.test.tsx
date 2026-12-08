/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Tier 1 deterministic work-budget gate for `<Plan>` over paged nested rows:
 * asserts hardware-independent structural counters (rows built, whole vs refill
 * builds, event joins, resident row counts, e3 requests, quiet-window chatter,
 * and scale invariance) so performance and loading regressions fail CI
 * immediately rather than slipping past final-DOM correctness tests.
 */

import { describe, test, expect, vi, onTestFinished } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import {
    DateTimeType, DictType, East, FloatType, NullType, OptionType, StringType, StructType, VariantType,
    some, variant, type ValueTypeOf,
} from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import { rowKeyOf } from "../model.js";
import { setJoinedProbe } from "../root/events.js";
import { setNestedPagedProbe, type PlanNestedPaged } from "../root/nested.js";
import { setPlanControllerProbe } from "../canvas.js";
import type { PlanController } from "../controller/index.js";
import { emulateWindowScroll, scrollStopped } from "../window-scroll.test-utils.js";
import { act, entry, planHarness, settle, slot } from "./harness.test-utils.js";

// ── Generic domain schema (Assets / Group / Set / Resource / Telemetry / Work) ──

const DAY = 86_400_000;
const FIRST = new Date("2026-07-13T00:00:00Z");
const LAST = new Date("2026-07-27T00:00:00Z");
const SPAN_FROM = FIRST.getTime() - 7 * DAY;
const SPAN_DAYS = 28;

const WorkTypeRow = StructType({ name: StringType });
const LandingKind = VariantType({ resource: NullType });
const LandingType = StructType({ kind: LandingKind, work_types: DictType(StringType, WorkTypeRow) });

const DailyStat = StructType({ min: FloatType, mean: FloatType, max: FloatType });
const ChannelType = StructType({ label: StringType, daily: DictType(DateTimeType, DailyStat) });

const ResourceType = StructType({
    label: StringType,
    utilisation: DictType(DateTimeType, FloatType),
    landing: DictType(StringType, LandingType),
    channels: DictType(StringType, ChannelType),
});
const SetType = StructType({
    title: StringType,
    occupancy: DictType(DateTimeType, FloatType),
    rows: DictType(StringType, ResourceType),
});
const GroupType = StructType({
    title: StringType,
    occupancy: DictType(DateTimeType, FloatType),
    sets: DictType(StringType, SetType),
});
const GroupsDict = DictType(StringType, GroupType);

const EventType = StructType({
    start: DateTimeType,
    end: DateTimeType,
    group: StringType,
    set: StringType,
    resource: OptionType(StringType),
    worktype: StringType,
    title: StringType,
});
const EventsDict = DictType(StringType, EventType);

const WORK_TYPES = ["wt0", "wt1", "wt2", "wt3", "wt4", "wt5", "wt6", "wt7"];
const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const groupKey = (g: number) => `G${pad(g, 2)}`;
const setKey = (g: number, s: number) => `G${pad(g, 2)}S${pad(s, 2)}`;
const resKey = (g: number, s: number, r: number) => `R${pad(g, 2)}${pad(s, 2)}${pad(r, 3)}`;

function dailyFloats(seed: number, days = SPAN_DAYS): ValueTypeOf<typeof GroupType>["occupancy"] {
    return new Map(Array.from({ length: days }, (_x, d) => [new Date(SPAN_FROM + d * DAY), ((seed * 31 + d * 13) % 100) as number] as const)) as never;
}

function dailyStats(seed: number, days = SPAN_DAYS): ValueTypeOf<typeof ChannelType>["daily"] {
    return new Map(Array.from({ length: days }, (_x, d) => {
        const mean = 20 + ((seed * 17 + d * 7) % 30);
        return [new Date(SPAN_FROM + d * DAY), { min: mean - 3.5, mean, max: mean + 4.2 }] as const;
    })) as never;
}

/** Deterministic skewed tree generator: large first group + medium & small groups. */
function buildGroups(groupCount: number, withChannels = false): ValueTypeOf<typeof GroupsDict> {
    const out = new Map<string, ValueTypeOf<typeof GroupType>>();
    for (let g = 0; g < groupCount; g++) {
        const setsCount = g === 0 ? 5 : g < 12 ? 3 : 2;
        const resPerSet = g === 0 ? 80 : g < 12 ? 30 : 20;
        const sets = new Map<string, ValueTypeOf<typeof SetType>>();
        for (let s = 0; s < setsCount; s++) {
            const rows = new Map<string, ValueTypeOf<typeof ResourceType>>();
            for (let r = 0; r < resPerSet; r++) {
                const rk = resKey(g, s, r);
                const wts = new Map<string, ValueTypeOf<typeof WorkTypeRow>>(
                    WORK_TYPES.map((wt) => [wt, { name: `Work ${wt}` }] as const),
                );
                const channels = new Map<string, ValueTypeOf<typeof ChannelType>>();
                if (withChannels && g < 3 && s === 0 && r < 2) {
                    channels.set("load", { label: "Load", daily: dailyStats(g * 100 + r) });
                    channels.set("speed", { label: "Speed", daily: dailyStats(g * 100 + r + 50) });
                }
                rows.set(rk, {
                    label: `Resource ${rk}`,
                    utilisation: dailyFloats(g * 1000 + s * 50 + r, 7),
                    landing: new Map([[rk, { kind: variant("resource", null), work_types: wts }]]) as never,
                    channels: channels as never,
                });
            }
            sets.set(setKey(g, s), { title: `Set ${g}.${s}`, occupancy: dailyFloats(g * 20 + s, 14), rows: rows as never });
        }
        out.set(groupKey(g), { title: `Group ${pad(g, 2)}`, occupancy: dailyFloats(g, SPAN_DAYS), sets: sets as never });
    }
    return out as never;
}

/** Uniform groups for clean 1x vs 4x scale-invariance testing (20 vs 80 groups). */
function buildUniformGroups(groupCount: number): ValueTypeOf<typeof GroupsDict> {
    const out = new Map<string, ValueTypeOf<typeof GroupType>>();
    for (let g = 0; g < groupCount; g++) {
        const sets = new Map<string, ValueTypeOf<typeof SetType>>();
        for (let s = 0; s < 2; s++) {
            const rows = new Map<string, ValueTypeOf<typeof ResourceType>>();
            for (let r = 0; r < 10; r++) {
                const rk = resKey(g, s, r);
                const wts = new Map<string, ValueTypeOf<typeof WorkTypeRow>>(
                    WORK_TYPES.slice(0, 4).map((wt) => [wt, { name: `Work ${wt}` }] as const),
                );
                rows.set(rk, {
                    label: `Resource ${rk}`,
                    utilisation: dailyFloats(g * 100 + s * 10 + r, 7),
                    landing: new Map([[rk, { kind: variant("resource", null), work_types: wts }]]) as never,
                    channels: new Map() as never,
                });
            }
            sets.set(setKey(g, s), { title: `Set ${g}.${s}`, occupancy: dailyFloats(g * 10 + s, 14), rows: rows as never });
        }
        out.set(groupKey(g), { title: `Group ${pad(g, 2)}`, occupancy: dailyFloats(g, SPAN_DAYS), sets: sets as never });
    }
    return out as never;
}

function buildEvents(): ValueTypeOf<typeof EventsDict> {
    const out = new Map<string, ValueTypeOf<typeof EventType>>();
    for (let g = 0; g < 6; g++) {
        for (let r = 0; r < 5; r++) {
            const rk = resKey(g, 0, r);
            WORK_TYPES.slice(0, 4).forEach((wt, i) => {
                const start = new Date(FIRST.getTime() + (i * 2 + 1) * DAY + 8 * 3_600_000);
                const end = new Date(start.getTime() + 6 * 3_600_000);
                out.set(`E-${rk}-${wt}`, {
                    start, end, group: groupKey(g), set: setKey(g, 0),
                    resource: some(rk), worktype: wt, title: `Event ${wt} on ${rk}`,
                });
            });
        }
    }
    return out as never;
}

function makeGroupsRecord<const Name extends string, const Prefix extends string>(
    name: Name,
    prefix: Prefix,
    initial: ValueTypeOf<typeof GroupsDict>,
) {
    return e3.record(name, GroupsDict, {
        initial,
        indexes: (index) => ({
            [`${prefix}_by_title`]: index.on(["title"]),
            [`${prefix}_in_time`]: index.nestedSeries({
                collections: {
                    occupancy: index.nestedSeries.values(),
                    sets: index.nestedSeries.rows({
                        occupancy: index.nestedSeries.values(),
                        rows: index.nestedSeries.rows({
                            utilisation: index.nestedSeries.values(),
                            landing: index.nestedSeries.rows({ work_types: index.nestedSeries.rows({}) }),
                            channels: index.nestedSeries.rows({ daily: index.nestedSeries.values() }),
                        }),
                    }),
                },
                tile: "day",
                summary: ["week", "month"],
            }),
        }),
        mutations: (m) => ({ patch: m.patch() }),
    });
}

export const budgetGroups50 = makeGroupsRecord("budget_groups_50", "b50", buildGroups(50, false));
export const budgetGroupsChannels = makeGroupsRecord("budget_groups_channels", "bch", buildGroups(4, true));
export const budgetGroups20 = makeGroupsRecord("budget_groups_20", "b20", buildUniformGroups(20));
export const budgetGroups80 = makeGroupsRecord("budget_groups_80", "b80", buildUniformGroups(80));

export const budgetEvents = e3.record("budget_events", EventsDict, {
    initial: buildEvents(),
    indexes: (index) => ({
        bev_interval: index.interval({ from: "start", to: "end" }),
        bev_by_group_res: index.flatSeries({ on: ["group"], key: "resource", from: "start", to: "end", tile: "week", order: "time" }),
        bev_by_res_week: index.summary({ key: "resource", from: "start", to: "end", tile: "week" }),
        bev_by_res_month: index.summary({ key: "resource", from: "start", to: "end", tile: "month" }),
        bev_totals_day: index.totals({ from: "start", to: "end", tile: "day" }),
        bev_totals_week: index.totals({ from: "start", to: "end", tile: "week" }),
    }),
    mutations: (m) => ({ patch: m.patch() }),
});

const h = planHarness({
    "plan/perf-budgets": { budgetGroups50, budgetGroupsChannels, budgetGroups20, budgetGroups80, budgetEvents },
});

const share = { min: 0, max: 100 } as const;

type DatasetChoice = "50" | "channels" | "20" | "80";

function makeBudgetPage(opts: {
    readonly dataset: DatasetChoice;
    readonly topSection?: boolean;
    readonly nestedTopSection?: boolean;
    readonly innerSections?: boolean;
    readonly grain?: "group" | "resource";
    readonly sliceId: string;
}) {
    const recMap = {
        "50": { rec: budgetGroups50, by: "b50_by_title", inTime: "b50_in_time" },
        "channels": { rec: budgetGroupsChannels, by: "bch_by_title", inTime: "bch_in_time" },
        "20": { rec: budgetGroups20, by: "b20_by_title", inTime: "b20_in_time" },
        "80": { rec: budgetGroups80, by: "b80_by_title", inTime: "b80_in_time" },
    } as const;
    const chosen = recMap[opts.dataset];

    return {
        fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const evRecord = $.let(Record.bind(budgetEvents, ["patch"]));
            const evEntries = $.let(Data.bindPaged(budgetEvents));
            const rowsSrc = Data.bindPaged(chosen.rec as typeof budgetGroups50, { indexes: [chosen.by, chosen.inTime] as never });
            const slice = $.let(Slice.bindRecords(opts.sliceId, {
                rows: { source: rowsSrc, fields: { title: { label: "Group" } } },
                ev: {
                    source: Data.bindPaged(budgetEvents, {
                        indexes: ["bev_interval", "bev_by_group_res", "bev_by_res_week", "bev_by_res_month"],
                        totals: ["bev_totals_day", "bev_totals_week"],
                    }),
                    fields: { start: { label: "Dates" } },
                    range: "start",
                },
            }));

            const resSeries = opts.innerSections
                ? Plan.series.group(ResourceType, {
                    key: "resources", title: "Resources", label: (r) => r.label, collapsed: true,
                    summary: Plan.heatCells(Plan.values("utilisation", (u) => ({ value: some(u) })), share),
                    children: [
                        Plan.children("channels", [
                            Plan.series.section(ChannelType, { key: "telemetry_sec", title: "Telemetry" }, [
                                Plan.series.chart(ChannelType, {
                                    key: "channels", title: "Channels", label: (ch) => ch.label,
                                    layers: [
                                        Plan.band(Plan.values("daily", (d) => ({ lo: d.min, hi: d.max })), { label: "Range" }),
                                        Plan.line(Plan.values("daily", (d) => ({ y: d.mean })), { label: "Mean" }),
                                    ],
                                }),
                            ]),
                        ]),
                        Plan.children("landing", [
                            Plan.series.section(LandingType, { key: "work_sec", title: "Work" }, [
                                Plan.series.kinds(LandingType, "kind", {
                                    resource: {
                                        title: "Resource", row: false,
                                        children: Plan.children("work_types", [
                                            Plan.series.resources(WorkTypeRow, { key: "work_types", title: "Work types", label: (wt) => wt.name }),
                                        ]),
                                    },
                                }),
                            ]),
                        ]),
                    ],
                })
                : Plan.series.group(ResourceType, {
                    key: "resources", title: "Resources", label: (r) => r.label, collapsed: true,
                    summary: Plan.heatCells(Plan.values("utilisation", (u) => ({ value: some(u) })), share),
                    children: Plan.children("landing", [
                        Plan.series.kinds(LandingType, "kind", {
                            resource: {
                                title: "Resource", row: false,
                                children: Plan.children("work_types", [
                                    Plan.series.resources(WorkTypeRow, { key: "work_types", title: "Work types", label: (wt) => wt.name }),
                                ]),
                            },
                        }),
                    ]),
                });
            const setSeries = Plan.series.group(SetType, {
                key: "sets", title: "Sets", label: (s) => s.title, collapsed: true,
                summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), share),
                children: Plan.children("rows", [resSeries]),
            });
            const groupSeries = Plan.series.group(GroupType, {
                key: "groups", title: "Groups", label: (g) => g.title, collapsed: true,
                summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), share),
                children: Plan.children("sets", [setSeries]),
            });

            const wrapped = opts.nestedTopSection
                ? Plan.series.section(GroupType, { key: "outer", title: "Portfolio" }, [
                    Plan.series.section(GroupType, { key: "assets", title: "Assets" }, [groupSeries]),
                ])
                : opts.topSection
                    ? Plan.series.section(GroupType, { key: "assets", title: "Assets" }, [groupSeries])
                    : groupSeries;

            return Plan({
                axis: Plan.axis({ window: { min: FIRST, max: LAST }, resolution: "day", resolutions: ["day", "week", "month"] }),
                slice: { slice },
                paging: { entries: 2 },
                ...(opts.grain !== undefined ? { grain: opts.grain } : {}),
                series: [wrapped],
                events: {
                    ev: Schedule.events(evRecord, {
                        name: "Work", icon: "list-check", draw: "marks", title: "title", start: "start", end: "end",
                        resource: { field: "resource", of: "resource" }, child: { field: "worktype", of: "work_types" },
                        overlaps: "allow", locked: () => true, entries: evEntries,
                    }),
                },
            });
        }))),
    };
}

/** Assert zero unexpected console.error calls (filtering Chakra/Emotion's known jsdom SSR pseudo-class warning). */
function expectNoPlanErrors(errSpy: ReturnType<typeof vi.spyOn>): void {
    const real = errSpy.mock.calls.filter(
        (args: readonly unknown[]) => !String(args[0] ?? "").includes("potentially unsafe when doing server-side rendering"),
    );
    expect(real).toEqual([]);
}

function findGroup(c: HTMLElement, id: ReturnType<typeof entry> | ReturnType<typeof variant>): HTMLElement | undefined {
    const key = rowKeyOf(id as ReturnType<typeof entry>);
    return [...(slot(c, "main")?.querySelectorAll<HTMLElement>("[data-plan-group]") ?? [])]
        .find((el) => el.getAttribute("data-plan-group") === key);
}

interface BudgetMetrics {
    readonly seamLazy: string;
    readonly seamRefill: string;
    readonly loadBuiltRows: number;
    readonly loadWholeBuilds: number;
    readonly loadRefillBuilds: number;
    readonly loadResidentRows: number;
    readonly loadEventReqs: number;
    readonly joinCount: number;
    readonly drawnGroups: number;
    readonly drawnStrips: number;
    readonly openBuiltRows: number;
    readonly eventsDrawn: number;
    readonly telemetrySectionDrawn: boolean;
    readonly workSectionDrawn: boolean;
    readonly chartRowsDrawn: number;
    readonly scrollBuiltRows: number;
    readonly minScrollResidentWindows: number;
    readonly quietBuilds: number;
    readonly quietReqs: number;
}

async function runBudgetScript(opts: Parameters<typeof makeBudgetPage>[0], withScrollAndOpen: boolean): Promise<BudgetMetrics> {
    const handed: PlanNestedPaged[] = [];
    const joins: string[] = [];
    const controllers: PlanController[] = [];
    setNestedPagedProbe((p) => handed.push(p));
    setJoinedProbe((_b, _j, how) => joins.push(how));
    setPlanControllerProbe((c) => controllers.push(c));

    let view: Awaited<ReturnType<typeof h.mount>> | undefined;
    try {
        const reqStart = h.requests().length;
        view = await h.mount(makeBudgetPage(opts), { storageKey: opts.sliceId });
        const c = view.container;
        await waitFor(() => expect(c.querySelectorAll("[data-plan-group]").length).toBeGreaterThan(0), { timeout: 60_000 });
        for (let i = 0; i < 6; i++) await settle();

        const ctrl = controllers.at(-1)!;
        const snap = ctrl.getSnapshot();
        const loadBuiltRows = handed.reduce((sum, p) => sum + p.built, 0);
        const loadWholeBuilds = handed.filter((p) => p.how === "whole").length;
        const loadRefillBuilds = handed.filter((p) => p.how === "refilled").length;
        const loadResidentRows = snap.paging.rows.length;
        const loadEventReqs = h.requests().slice(reqStart).filter((r) => (r.dataset ?? "").includes("budget_events") && r.kind === "runs").length;
        const joinCount = joins.length;
        const drawnGroups = c.querySelectorAll("[data-plan-group]").length;
        const drawnStrips = [...c.querySelectorAll("[data-plan-group]")].filter((el) => el.querySelectorAll("[data-plan-bucket]").length > 0).length;
        const seamLazy = handed[0]?.seam.lazy.type ?? "n/a";
        const seamRefill = handed[0]?.seam.refill.type ?? "n/a";

        // Quiet-window check: zero background refetch chatter once settled
        const quietHandedStart = handed.length;
        const quietReqsStart = h.requests().length;
        await act(async () => { await new Promise<void>((r) => { setTimeout(r, 150); }); });
        await settle();
        const quietBuilds = handed.length - quietHandedStart;
        const quietReqs = h.requests().length - quietReqsStart;

        let openBuiltRows = 0;
        let eventsDrawn = 0;
        let telemetrySectionDrawn = false;
        let workSectionDrawn = false;
        let chartRowsDrawn = 0;
        let scrollBuiltRows = 0;
        let minScrollResidentWindows = Infinity;

        if (withScrollAndOpen) {
            const beforeOpen = handed.length;
            const g0 = findGroup(c, entry("groups", groupKey(0)));
            if (g0) {
                act(() => { fireEvent.click(g0); });
                for (let i = 0; i < 5; i++) await settle();
                const s0 = findGroup(c, entry("sets", groupKey(0), setKey(0, 0)));
                if (s0) {
                    act(() => { fireEvent.click(s0); });
                    for (let i = 0; i < 5; i++) await settle();
                    const r0 = findGroup(c, entry("resources", groupKey(0), setKey(0, 0), resKey(0, 0, 0)));
                    if (r0) {
                        act(() => { fireEvent.click(r0); });
                        for (let i = 0; i < 8; i++) await settle();
                        eventsDrawn = c.querySelectorAll("[data-mark]").length;
                        const resPath = [groupKey(0), setKey(0, 0), resKey(0, 0, 0)];
                        telemetrySectionDrawn = findGroup(c, variant("section", { series: "telemetry_sec", path: resPath })) !== undefined;
                        workSectionDrawn = findGroup(c, variant("section", { series: "work_sec", path: resPath })) !== undefined;
                        chartRowsDrawn = [...c.querySelectorAll<HTMLElement>("[data-plan-row]")].filter(
                            (el) => (el.getAttribute("data-plan-row") ?? "").includes('"channels"'),
                        ).length;
                    }
                }
                openBuiltRows = handed.slice(beforeOpen).reduce((sum, p) => sum + p.built, 0);
                const g0Close = findGroup(c, entry("groups", groupKey(0)));
                if (g0Close) {
                    act(() => { fireEvent.click(g0Close); });
                    for (let i = 0; i < 4; i++) await settle();
                }
            }

            const beforeScroll = handed.length;
            for (const y of [600, 1200, 1700, 0]) {
                act(() => { window.scrollTo({ top: y }); });
                await scrollStopped();
                for (let i = 0; i < 5; i++) await settle();
                const rw = new Set([...ctrl.getSnapshot().paging.origin.values()].map((o) => o.w)).size;
                if (rw < minScrollResidentWindows) minScrollResidentWindows = rw;
            }
            scrollBuiltRows = handed.slice(beforeScroll).reduce((sum, p) => sum + p.built, 0);
        }

        return {
            seamLazy, seamRefill, loadBuiltRows, loadWholeBuilds, loadRefillBuilds, loadResidentRows, loadEventReqs,
            joinCount, drawnGroups, drawnStrips, openBuiltRows, eventsDrawn,
            telemetrySectionDrawn, workSectionDrawn, chartRowsDrawn,
            scrollBuiltRows,
            minScrollResidentWindows: Number.isFinite(minScrollResidentWindows) ? minScrollResidentWindows : 0,
            quietBuilds, quietReqs,
        };
    } finally {
        view?.unmount();
        setNestedPagedProbe(undefined);
        setJoinedProbe(undefined);
        setPlanControllerProbe(undefined);
    }
}

describe("Plan Tier 1 deterministic performance & loading budgets", () => {
    test("50 groups: top-level Plan.series.section matches unsectioned lazy/refill/scroll budgets (+1 header row)", async () => {
        onTestFinished(emulateWindowScroll());
        Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });
        const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errSpy.mockRestore());

        const base = await runBudgetScript({ dataset: "50", topSection: false, sliceId: "budget.base" }, true);
        const sec = await runBudgetScript({ dataset: "50", topSection: true, sliceId: "budget.sec" }, true);

        // Hard fast-path invariant: section must NEVER drop lazy or refill
        expect(base.seamLazy).toBe("some");
        expect(base.seamRefill).toBe("some");
        expect(sec.seamLazy).toBe("some");
        expect(sec.seamRefill).toBe("some");

        // Cold folded load: O(in-view) rows built, zero event cell reads, zero quiet chatter
        expect(base.loadBuiltRows).toBeLessThanOrEqual(250);
        expect(sec.loadBuiltRows).toBeLessThanOrEqual(base.loadBuiltRows + 40);
        expect(sec.loadResidentRows).toBeLessThanOrEqual(base.loadResidentRows + 5);
        expect(base.loadEventReqs).toBe(0);
        expect(sec.loadEventReqs).toBe(0);
        expect(base.quietBuilds).toBe(0);
        expect(sec.quietBuilds).toBe(0);
        expect(base.quietReqs).toBe(0);
        expect(sec.quietReqs).toBe(0);
        expect(sec.joinCount).toBeLessThanOrEqual(base.joinCount + 2);

        // Summaries, drill-down & events parity
        expect(sec.drawnStrips).toBeGreaterThanOrEqual(20);
        expect(sec.openBuiltRows).toBeLessThanOrEqual(base.openBuiltRows + 100);
        expect(sec.eventsDrawn).toBe(base.eventsDrawn);
        expect(sec.eventsDrawn).toBeGreaterThan(0);

        // Scroll: no maxRows eviction thrashing, bounded row builds
        expect(base.scrollBuiltRows).toBeLessThanOrEqual(500);
        expect(sec.scrollBuiltRows).toBeLessThanOrEqual(500);
        expect(sec.minScrollResidentWindows).toBeGreaterThanOrEqual(10);
        expectNoPlanErrors(errSpy);
    }, 180_000);

    test("nested Plan.series.section (Telemetry + Work under Resource) preserves lazy & refill and draws both", async () => {
        onTestFinished(emulateWindowScroll());
        Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });
        const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errSpy.mockRestore());

        const m = await runBudgetScript({ dataset: "channels", innerSections: true, sliceId: "budget.inner-sec" }, true);
        expect(m.seamLazy).toBe("some");
        expect(m.seamRefill).toBe("some");
        expect(m.loadBuiltRows).toBeLessThanOrEqual(100);
        expect(m.quietBuilds).toBe(0);
        expect(m.quietReqs).toBe(0);
        expect(m.telemetrySectionDrawn).toBe(true);
        expect(m.workSectionDrawn).toBe(true);
        expect(m.chartRowsDrawn).toBeGreaterThan(0);
        expect(m.eventsDrawn).toBeGreaterThan(0);
        expectNoPlanErrors(errSpy);
    }, 120_000);

    test("grain: 'group' under top-level Plan.series.section keeps member groups visible (does not collapse the section)", async () => {
        onTestFinished(emulateWindowScroll());
        Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });
        const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errSpy.mockRestore());

        const m = await runBudgetScript({ dataset: "50", topSection: true, grain: "group", sliceId: "budget.grain-sec" }, false);
        expect(m.seamLazy).toBe("some");
        expect(m.drawnGroups).toBeGreaterThan(10);
        expect(m.drawnStrips).toBeGreaterThan(10);
        expect(m.quietReqs).toBe(0);
        expectNoPlanErrors(errSpy);
    }, 120_000);

    test("scale invariance: 1x (20 groups) vs 4x (80 groups) cold load under top-level section builds O(in-view) rows", async () => {
        onTestFinished(emulateWindowScroll());
        Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });
        const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errSpy.mockRestore());

        const small = await runBudgetScript({ dataset: "20", topSection: true, sliceId: "budget.scale20" }, false);
        const large = await runBudgetScript({ dataset: "80", topSection: true, sliceId: "budget.scale80" }, false);
        expect(small.seamLazy).toBe("some");
        expect(large.seamLazy).toBe("some");
        expect(large.loadBuiltRows).toBeLessThanOrEqual(Math.ceil(small.loadBuiltRows * 1.15) + 10);
        expect(large.loadResidentRows).toBeLessThanOrEqual(Math.ceil(small.loadResidentRows * 1.15) + 5);
        expectNoPlanErrors(errSpy);
    }, 120_000);

    test("nested top-level Plan.series.section (Portfolio > Assets > Groups) preserves lazy/refill and grain: 'group'", async () => {
        onTestFinished(emulateWindowScroll());
        Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });
        const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errSpy.mockRestore());

        const m = await runBudgetScript({ dataset: "50", nestedTopSection: true, grain: "group", sliceId: "budget.nested-top-sec" }, false);
        expect(m.seamLazy).toBe("some");
        expect(m.seamRefill).toBe("some");
        expect(m.loadBuiltRows).toBeLessThanOrEqual(260);
        expect(m.drawnGroups).toBeGreaterThan(10);
        expect(m.drawnStrips).toBeGreaterThan(10);
        expect(m.quietReqs).toBe(0);
        expectNoPlanErrors(errSpy);
    }, 120_000);
});
