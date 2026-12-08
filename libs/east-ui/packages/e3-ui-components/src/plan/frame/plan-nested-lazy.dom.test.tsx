/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Plan>` over lean rows whose series make their rows by one walk (#1847), on
 * e3 itself: a print works' halls, the lines in a hall and the presses on a
 * line, each drawing its share a day read a cell at a time through their nested
 * series index — beneath each press its landing, not drawn (a `kinds` case with
 * `row: false`), and beneath that a row for each step its jobs land on, the
 * jobs one event kind read a cell at a time through their series index. A
 * window holds the rows that show and the rows directly beneath them, made
 * under the page's folds (the seam's `lazy`).
 *
 * Each script runs twice: as the Plan is, and with the nested series' wrapper
 * told to make every row through the seam's `rows` (`setNestedEveryRow`) — the
 * twin, which draws the whole build. After every step the two draw the same:
 * in the first commit after the click — the same rows in the same order, with
 * the same names, chevrons and member counts — and once its reads have landed,
 * the same marks, cells and links' ribbons too. Every window the wrapper hands on under the
 * folds is what the seam's `lazy` makes whole under the same folds, however it
 * was made — or, still waiting for Expand all to open it, that window with the
 * rows of each entry it names opened as the seam's `lazy` makes them under the
 * folds now, where that entry's rows stood.
 *
 * The toolbar's level stepper over the same rows (#1847, #1853): what it says
 * after every step, beside what main draws; its levels counted and named as a
 * whole build's rows give them, at load with every hall folded; each level up
 * and down and a row toggled by hand against the twin, row for row; a window
 * read after a level stands; a level changed, Expand all, a data commit and an
 * unmount while windows wait; a level restored from storage; a hall added under
 * a level; and a Plan under a section's header, which keeps counting its rows.
 *
 * A fold over the rows held (#1847): each entry whose rows held hold every row
 * that then shows and those directly beneath them is cut from them in the
 * click — the very rows, none made — and every other made once: a level folded
 * at a time from every level open, a hall folded by hand before a level is,
 * Collapse all, a pinned chart's press, a line whose strip is worked out from
 * its presses, and a level folded or opened while the windows wait to be opened.
 */

import { describe, test, expect, vi, onTestFinished } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
    BooleanType, DateTimeType, DictType, East, FloatType, IntegerType, NullType, OptionType, SortedSet, StringType, StructType, VariantType, compareFor,
    encodeBeast2For, equalFor, none, some, variant, type ValueTypeOf,
} from "@elaraai/east";
import { Reactive, Slice, State, UIComponentType } from "@elaraai/east-ui/internal";
import { getStore } from "@elaraai/east-ui-components/internal";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import { rowKeyOf, type PlanWireBlock, type PlanWireRow } from "../model.js";
import { setJoinedProbe } from "../root/events.js";
import { NESTED_EVERY_LEVEL, setNestedAheadProbe, setNestedEveryRow, setNestedPagedProbe, type PlanNestedAhead, type PlanNestedPaged } from "../root/nested.js";
import { setPlanControllerProbe } from "../canvas.js";
import { setAheadRows, setPagingPolicy, setThroughWalkProbe, type PlanController } from "../controller/index.js";
import { conflictPlaceOf } from "../use-plan-editing.js";
import { emulateWindowScroll, scrollStopped } from "../window-scroll.test-utils.js";
import { patchRecord } from "../../e3-web.test-utils.js";
import { act, elementKey, entry, horizonLaidOut, planHarness, ribbonWidth, rowAt, settle, slot } from "./harness.test-utils.js";

// ── The records ──────────────────────────────────────────────────────────────

const DAY = 86_400_000;
const FIRST = new Date("2026-07-13T00:00:00Z");
const LAST = new Date("2026-07-27T00:00:00Z");
/** The days the rows' shares run over: two weeks either side of the window. */
const SPAN_FROM = FIRST.getTime() - 14 * DAY;
const SPAN_DAYS = 42;

const StepRow = StructType({});
const LandingKind = VariantType({ press: NullType });
const Landing = StructType({ what: LandingKind, steps: DictType(StringType, StepRow) });
const Press = StructType({ capacity: FloatType, utilisation: DictType(DateTimeType, FloatType), landing: DictType(StringType, Landing) });
const Line = StructType({ name: StringType, occupancy: DictType(DateTimeType, FloatType), rows: DictType(StringType, Press) });
const Hall = StructType({ name: StringType, folded: BooleanType, occupancy: DictType(DateTimeType, FloatType), lines: DictType(StringType, Line) });
const Halls = DictType(StringType, Hall);
const Job = StructType({ press: OptionType(StringType), step: StringType, start: DateTimeType, end: DateTimeType, title: StringType });
const Jobs = DictType(StringType, Job);

const HALLS = 3;
const LINES = 2;
const PRESSES = 3;
const STEPS = ["fold", "print", "trim"];
const hallKey = (h: number) => `H${h}`;
const lineKey = (h: number, l: number) => `H${h}L${l}`;
const pressKey = (h: number, l: number, p: number) => `P${h}${l}${p}`;
const jobKey = (h: number, l: number, p: number, step: string) => `J-${pressKey(h, l, p)}-${step}`;

/** A share a day over the span, from a seed. */
function shares(seed: number): ValueTypeOf<typeof Hall>["occupancy"] {
    return new Map(Array.from({ length: SPAN_DAYS }, (_x, d) => [new Date(SPAN_FROM + d * DAY), ((seed * 37 + d * 11) % 100) as number] as const)) as never;
}

/**
 * Three halls — or as many as asked — every one folded as it declares: two lines each, three presses a line, three steps
 * a press, or — `steps` false — none.
 */
function halls(count = HALLS, steps = true): ValueTypeOf<typeof Halls> {
    const out = new Map<string, ValueTypeOf<typeof Hall>>();
    for (let h = 0; h < count; h++) {
        const lines = new Map<string, ValueTypeOf<typeof Line>>();
        for (let l = 0; l < LINES; l++) {
            const presses = new Map<string, ValueTypeOf<typeof Press>>();
            for (let p = 0; p < PRESSES; p++) {
                const code = pressKey(h, l, p);
                presses.set(code, {
                    capacity: 1000 + h * 100 + l * 10 + p, utilisation: shares(h * 100 + l * 10 + p),
                    landing: new Map([[code, { what: variant("press", null), steps: new Map((steps ? STEPS : []).map((step) => [step, {}] as const)) }]]) as never,
                });
            }
            lines.set(lineKey(h, l), { name: `Line ${h}.${l}`, occupancy: shares(h * 10 + l), rows: presses as never });
        }
        out.set(hallKey(h), { name: `Hall ${h}`, folded: true, occupancy: shares(h), lines: lines as never });
    }
    return out as never;
}

/** A job a press a step, in the window: what the event kind lands on the step rows. */
function jobs(): ValueTypeOf<typeof Jobs> {
    const out = new Map<string, ValueTypeOf<typeof Job>>();
    for (let h = 0; h < HALLS; h++) for (let l = 0; l < LINES; l++) for (let p = 0; p < PRESSES; p++) {
        STEPS.forEach((step, s) => {
            const at = new Date(FIRST.getTime() + ((h * 7 + l * 3 + p) % 12) * DAY + (8 + s * 3) * 3_600_000);
            out.set(jobKey(h, l, p, step), { press: some(pressKey(h, l, p)), step, start: at, end: new Date(at.getTime() + 2 * 3_600_000), title: `${step} ${pressKey(h, l, p)}` });
        });
    }
    return out as never;
}

export const lazyHalls = e3.record("lazy_halls", Halls, {
    initial: halls(),
    indexes: (index) => ({
        lazy_halls_by_name: index.on(["name"]),
        lazy_halls_in_time: index.nestedSeries({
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
    // Another session's door: a hall added while the page shows them.
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/**
 * The same works, their index keeping each line's subtotal of its presses' utilisation by their mean (#1827): what a
 * line's strip worked out from its presses is read from, a page at a time, never from its presses' cells.
 */
export const lazyHallsRolled = e3.record("lazy_halls_rolled", Halls, {
    initial: halls(),
    indexes: (index) => ({
        lazy_halls_rolled_by_name: index.on(["name"]),
        lazy_halls_rolled_in_time: index.nestedSeries({
            collections: {
                occupancy: index.nestedSeries.values(),
                lines: index.nestedSeries.rows({
                    occupancy: index.nestedSeries.values(),
                    rows: index.nestedSeries.rows({
                        utilisation: index.nestedSeries.values({ rollup: "mean" }),
                        landing: index.nestedSeries.rows({ steps: index.nestedSeries.rows({}) }),
                    }),
                }),
            },
            tile: "day",
            summary: ["week", "month"],
        }),
    }),
});

/** The same works, no press holding a step: the steps' level is one the series allow and no row fills. */
export const lazyHallsBare = e3.record("lazy_halls_bare", Halls, {
    initial: halls(HALLS, false),
    indexes: (index) => ({
        lazy_halls_bare_by_name: index.on(["name"]),
        lazy_halls_bare_in_time: index.nestedSeries({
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

export const lazyJobs = e3.record("lazy_jobs", Jobs, {
    initial: jobs(),
    indexes: (index) => ({
        lazy_jobs_by_time: index.interval({ from: "start", to: "end" }),
        lazy_jobs_by_press_week: index.flatSeries({ key: "press", from: "start", to: "end", tile: "week" }),
        lazy_jobs_by_press_day: index.summary({ key: "press", from: "start", to: "end", tile: "day" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/**
 * Halls enough that a window of sixteen, opened, is more rows than an unbounded frame draws whole (it draws those in
 * view past 400), and three windows of them.
 */
const MANY_HALLS = 40;
export const lazyHallsMany = e3.record("lazy_halls_many", Halls, {
    initial: halls(MANY_HALLS),
    indexes: (index) => ({
        lazy_halls_many_by_name: index.on(["name"]),
        lazy_halls_many_in_time: index.nestedSeries({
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
    // Another session's door: a hall added while windows wait.
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = planHarness({ "plan/nested-lazy": { lazyHalls, lazyJobs, lazyHallsMany, lazyHallsRolled, lazyHallsBare } });

// ── The pages ────────────────────────────────────────────────────────────────

const share = { min: 0, max: 100 } as const;
/** Where a bound `ui` state is kept: a mount's own, so what one wrote is not the next one's. */
const uiKey = (run: string) => `plan.nested.lazy.ui.${run}`;

/** The step rows beneath a press's landing. */
const stepsOf = () => Plan.children("landing", [Plan.series.kinds(Landing, "what", {
    press: {
        title: "Press", row: false,
        children: Plan.children("steps", [Plan.series.resources(StepRow, { key: "press_steps", title: "Steps", label: (_step, key) => key })]),
    },
})]);

/** A step's row, by its press and its step. */
const STEP_ROW = (h: number, l: number, p: number, step: string) => entry("press_steps", hallKey(h), lineKey(h, l), pressKey(h, l, p), pressKey(h, l, p), step);

/** The link a links focus follows: a step of the first hall's to one of the last hall's. */
const LINK_FROM = { row: STEP_ROW(0, 0, 0, "print"), run: elementKey("job", jobKey(0, 0, 0, "print")) };
const LINK_TO = { row: STEP_ROW(2, 1, 2, "fold"), run: elementKey("job", jobKey(2, 1, 2, "fold")) };

/**
 * The works paged two halls a window: halls, lines and presses as groups, folded as they declare, each drawing its
 * share; a press's steps beneath its landing, the jobs' marks on them. With `links`, a step of the first hall's linked
 * to one of the last's; with `ui`, its interaction state bound under that key; with `section`, its halls under a
 * section's header, which makes no walk; with `pinned`, its presses drawn as charts, the first line's first pinned, and
 * no jobs; with `many`, the works of {@link MANY_HALLS} halls, with no jobs unless `jobs` says so — the jobs of the
 * first halls'; with `entries`, that many halls a window; with `lines`, its lines resources whose own rows take a summary
 * (#1827) — worked out from their presses' strips by their mean (`aggregate`), over the works whose index keeps each
 * line's subtotal of them, or their own occupancy's cells (`summary`) — or its lines a group whose strip is worked out
 * so from its presses' (`group`, #1847), over the same works; with `bare`, the works no press of which holds a step,
 * with no jobs.
 */
const pageOf = (more: {
    readonly links?: boolean; readonly ui?: string; readonly section?: boolean; readonly views?: boolean; readonly pinned?: boolean; readonly many?: boolean;
    readonly jobs?: boolean; readonly entries?: number; readonly lines?: "aggregate" | "summary" | "group"; readonly bare?: boolean;
} = {}) => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const record = $.let(Record.bind(lazyJobs, ["patch"]));
        const entries = $.let(Data.bindPaged(lazyJobs));
        const rows = {
            source: more.many === true
                ? Data.bindPaged(lazyHallsMany, { indexes: ["lazy_halls_many_by_name", "lazy_halls_many_in_time"] })
                : more.lines === "aggregate" || more.lines === "group"
                    ? Data.bindPaged(lazyHallsRolled, { indexes: ["lazy_halls_rolled_by_name", "lazy_halls_rolled_in_time"] })
                    : more.bare === true
                        ? Data.bindPaged(lazyHallsBare, { indexes: ["lazy_halls_bare_by_name", "lazy_halls_bare_in_time"] })
                        : Data.bindPaged(lazyHalls, { indexes: ["lazy_halls_by_name", "lazy_halls_in_time"] }),
            fields: { name: { label: "Hall" } },
        };
        const jobless = more.pinned === true || more.bare === true || (more.many === true && more.jobs !== true);
        const slice = $.let(jobless ? Slice.bindRecords(more.many === true ? "plan.nested.lazy.many" : "plan.nested.lazy.pinned", { rows }) : Slice.bindRecords(more.many === true ? "plan.nested.lazy.many.jobs" : "plan.nested.lazy", {
            rows,
            job: {
                source: Data.bindPaged(lazyJobs, { indexes: ["lazy_jobs_by_time", "lazy_jobs_by_press_week", "lazy_jobs_by_press_day"] }),
                fields: { start: { label: "Dates" } }, range: "start",
            },
        }));
        const presses = more.pinned === true
            ? Plan.series.chart(Press, {
                key: "presses", title: "Presses", label: (_press, code) => code, pinned: (press) => press.capacity.equal(1000.0),
                layers: [Plan.line(Plan.values("utilisation", (u) => ({ y: u })))],
            })
            : Plan.series.group(Press, {
                key: "presses", title: "Presses", label: (_press, code) => code, collapsed: true,
                summary: Plan.heatCells(Plan.values("utilisation", (u) => ({ value: some(u) })), share),
                children: stepsOf(),
            });
        const lineSeries = more.lines === "aggregate"
            ? Plan.series.resources(Line, {
                key: "lines", title: "Lines", label: (line) => line.name, collapsed: true, summaryAggregate: "mean",
                children: Plan.children("rows", [presses]),
            })
            : more.lines === "summary"
                ? Plan.series.resources(Line, {
                    key: "lines", title: "Lines", label: (line) => line.name, collapsed: true,
                    summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), share),
                    children: Plan.children("rows", [presses]),
                })
                : more.lines === "group"
                    ? Plan.series.group(Line, {
                        key: "lines", title: "Lines", label: (line) => line.name, collapsed: true, summaryAggregate: "mean",
                        children: Plan.children("rows", [presses]),
                    })
                    : Plan.series.group(Line, {
                        key: "lines", title: "Lines", label: (line) => line.name, collapsed: true,
                        summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), share),
                        children: Plan.children("rows", [presses]),
                    });
        const hallSeries = Plan.series.group(Hall, {
            key: "halls", title: "Halls", label: (hall) => hall.name, collapsed: (hall) => hall.folded,
            summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), share),
            children: Plan.children("lines", [lineSeries]),
        });
        const ui = more.ui !== undefined ? $.let(State.bind([Plan.Types.UiState], more.ui, Plan.uiState())) : undefined;
        return Plan({
            axis: Plan.axis({ window: { min: FIRST, max: LAST }, resolution: "day", resolutions: ["day", "week"] }),
            slice: { slice },
            paging: { entries: more.entries ?? 2 },
            series: [
                more.views === true
                    ? Plan.series.views(Hall, { key: "hall_views", title: "Halls", children: Plan.children("lines", [lineSeries]) }, [
                        Plan.series.heat(Hall, { key: "halls", title: "Halls", label: (hall) => hall.name, cells: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), share) }),
                    ])
                    : more.section === true
                        ? Plan.series.section(Hall, { key: "works", title: "Works" }, [hallSeries])
                        : hallSeries,
            ],
            ...(jobless ? {} : {
                events: {
                    job: Schedule.events(record, {
                        name: "Job", icon: "list-check", draw: "marks", title: "title", start: "start", end: "end",
                        resource: { field: "press", of: "press" }, child: { field: "step", of: "press_steps" },
                        overlaps: "allow", locked: () => true, entries,
                    }),
                },
            }),
            ...(more.links === true ? {
                links: [Plan.link({
                    key: "next", from: Plan.ref("press_steps", ...LINK_FROM.row.value.path), fromRun: LINK_FROM.run,
                    to: Plan.ref("press_steps", ...LINK_TO.row.value.path), toRun: LINK_TO.run,
                })],
            } : {}),
            ...(ui !== undefined ? { ui } : {}),
        });
    }))),
});

// ── What the canvas draws ────────────────────────────────────────────────────

/**
 * Each item main draws, in order: its key, whether it is open, its name and its count — a links focus's others' band's
 * count left out — and, with `strips`, a group's strip: each cell by its bucket, its level on the ramp and its words.
 */
function drawn(c: HTMLElement, { others = true, strips = false }: { others?: boolean; strips?: boolean } = {}): string[] {
    return [...slot(c, "main")!.querySelectorAll<HTMLElement>("[data-plan-item]")].map((item) => [
        item.getAttribute("data-plan-item"), item.getAttribute("aria-expanded") ?? "",
        item.querySelector('[data-plan-gutter="label"]')?.textContent ?? "",
        !others && item.getAttribute("data-plan-focusband") === "others" ? "" : item.querySelector('[data-plan-gutter="meta"]')?.textContent ?? "",
        ...(strips ? [`strip [${[...item.querySelectorAll<HTMLElement>("[data-plan-bucket]")]
            .map((cell) => `${cell.getAttribute("data-plan-bucket")} ${cell.getAttribute("data-level") ?? "-"} ${cell.textContent ?? ""}`).join(", ")}]`] : []),
    ].join(" · "));
}

/** The same, each with what it draws once its reads have landed: its marks and its cells — and last, the links' ribbons drawn, each by its route. */
function landed(c: HTMLElement, options: { others?: boolean; strips?: boolean } = {}): string[] {
    const items = [...slot(c, "main")!.querySelectorAll<HTMLElement>("[data-plan-item]")];
    const ribbons = [...slot(c, "main")!.querySelectorAll<SVGElement>("[data-plan-link]")]
        .map((ribbon) => `${ribbon.getAttribute("data-plan-link")} ${ribbon.getAttribute("data-plan-route") ?? ""}`).sort();
    return [...drawn(c, options).map((line, i) => [line, ...[...items[i]!.querySelectorAll<HTMLElement>("[data-mark], [data-cell]")].map((node) =>
        `${node.getAttribute("data-mark") ?? `cell ${node.getAttribute("data-cell")}`} ${node.getAttribute("aria-label") ?? ""}`).sort()].join(" | ")),
    `ribbons: ${ribbons.join(", ")}`];
}

/**
 * A step of a script: a gesture made at once, as a viewer's click is — what it opens to make it, such as a menu, opened
 * first, and what its handling still runs in the click's own task, such as a menu's pick, let run after it.
 */
interface Step {
    readonly name: string;
    readonly prepare?: (c: HTMLElement) => Promise<void>;
    readonly act: (c: HTMLElement) => void;
    readonly after?: () => Promise<void>;
}

/** A click on a group's band, by its row. */
const toggle = (name: string, id: ReturnType<typeof entry>): Step => ({ name, act: (c) => { fireEvent.click(groupOf(c, id)); } });
/** The stepper's level menu's chip, where the toolbar draws the stepper. */
const levelsChip = (c: HTMLElement) => slot(c, "toolbar")!.querySelector<HTMLElement>("[data-plan-fold-levels] [data-plan-segmenu='levels']");
/**
 * The items of the level menu the chip opens: its own, by the menu it controls — a menu closed stays on the page, and
 * another mount's may be there too.
 */
const levelItems = (c: HTMLElement) => {
    const id = levelsChip(c)?.getAttribute("aria-controls");
    const menu = id === null || id === undefined ? null : document.getElementById(id);
    return menu === null ? [] : [...menu.querySelectorAll<HTMLElement>("[role=menuitem]")];
};
/**
 * The toolbar's Collapse all or Expand all, as it stands: its toggle, or — parents nesting two levels deep or more — the
 * stepper's level menu's first level or its last, the menu opened and the item pressed first, the click its own.
 */
const foldAll = (name: "expand all" | "collapse all"): Step => {
    const itemOf = (c: HTMLElement) => {
        const items = levelItems(c);
        return name === "expand all" ? items.at(-1) : items[0];
    };
    return {
        name,
        prepare: (c) => openLevelMenu(c, itemOf),
        act: (c) => {
            const button = slot(c, "toolbar")!.querySelector<HTMLElement>("[data-plan-fold-all]");
            fireEvent.click(button ?? itemOf(c)!);
        },
        // The menu picks in a microtask of the click's task: the pick, and the render it brings, before any timer runs.
        after: async () => { await Promise.resolve(); },
    };
};
/** Expand all or Collapse all pressed in a click of its own: its menu opened, then the click. */
const pressFoldAll = async (c: HTMLElement, name: "expand all" | "collapse all") => {
    const step = foldAll(name);
    await step.prepare!(c);
    act(() => { step.act(c); });
    await step.after!();
};

/**
 * The stepper's level menu opened — where the toolbar draws the stepper — and the pointer over the item `itemOf` finds,
 * which the menu highlights: what its click then picks. No timer runs meanwhile.
 */
async function openLevelMenu(c: HTMLElement, itemOf: (c: HTMLElement) => HTMLElement | undefined): Promise<void> {
    const chip = levelsChip(c);
    if (chip === null) return;
    act(() => { fireEvent.click(chip); });
    await vi.waitFor(() => {
        if (levelsChip(c)?.getAttribute("aria-expanded") !== "true" || levelItems(c).length === 0) throw new Error("the level menu did not open");
    });
    await userEvent.setup({ delay: null }).hover(itemOf(c)!);
    await vi.waitFor(() => { if (!itemOf(c)!.hasAttribute("data-highlighted")) throw new Error("the level is not highlighted"); });
}
/** The level menu's items' names, in its order. */
const labelsOf = (c: HTMLElement): string[] => levelItems(c).map((item) => item.textContent ?? "");
/** The stepper's level menu opened, nothing picked: its items' names. */
async function levelLabels(c: HTMLElement): Promise<string[]> {
    act(() => { fireEvent.click(levelsChip(c)!); });
    await vi.waitFor(() => { if (levelItems(c).length === 0) throw new Error("the level menu did not open"); });
    return labelsOf(c);
}
/**
 * A level picked by its name from the stepper's menu, the menu opened and the item pressed first, the click its own —
 * and, given `menus`, the menu's names kept as it opened.
 */
const pickLevel = (name: string, label: string, menus?: string[][]): Step => {
    const itemOf = (c: HTMLElement) => levelItems(c).find((item) => item.textContent === label);
    return {
        name,
        prepare: async (c) => {
            await openLevelMenu(c, itemOf);
            menus?.push(labelsOf(c));
        },
        act: (c) => { fireEvent.click(itemOf(c)!); },
        // The menu picks in a microtask of the click's task.
        after: async () => { await Promise.resolve(); },
    };
};
/** The stepper's Fold a level (`in`) or Open a level (`out`). */
function levelButtonOf(c: HTMLElement, way: "in" | "out"): HTMLElement {
    const button = slot(c, "toolbar")!.querySelector<HTMLElement>(`[data-plan-fold-levels] [data-plan-fold-level='${way}']`);
    if (button === null) throw new Error(`the toolbar draws no stepper's ${way === "in" ? "Fold a level" : "Open a level"}`);
    return button;
}
/** The stepper's Fold a level or Open a level pressed, a click of its own. */
const level = (name: string, way: "in" | "out"): Step => ({ name, act: (c) => { fireEvent.click(levelButtonOf(c, way)); } });
/**
 * What the toolbar's fold control says: the stepper's chip — the level the canvas is open down to — and whether each of
 * its buttons is off; or, where parents nest less deep, the toggle's label.
 */
function stepperOf(c: HTMLElement): string {
    const chip = levelsChip(c);
    if (chip === null) return `fold: ${slot(c, "toolbar")!.querySelector("[data-plan-fold-all]")?.getAttribute("aria-label") ?? "none"}`;
    const buttons = [...chip.closest("[data-plan-fold-levels]")!.querySelectorAll<HTMLElement>("[data-plan-fold-level]")]
        .map((button) => `${button.getAttribute("data-plan-fold-level")} ${button.getAttribute("aria-disabled") === "true" ? "off" : "on"}`);
    return `levels: ${chip.textContent ?? ""} · ${buttons.join(" · ")}`;
}

/** A group's band, by its row: what a click toggles. */
function groupOf(c: HTMLElement, id: ReturnType<typeof entry>): HTMLElement {
    const found = [...slot(c, "main")!.querySelectorAll<HTMLElement>("[data-plan-group]")].find((one) => one.getAttribute("data-plan-group") === keyOf(id));
    if (found === undefined) throw new Error(`no band for ${keyOf(id)}`);
    return found;
}

/** A row's key, as the canvas keys it. */
const keyOf = rowKeyOf;

/**
 * Lets the reads a step started land: the windows, their cells, and — once the view has rested and said which rows it
 * shows — the jobs' cells of the rows it shows.
 */
async function landedAll(): Promise<void> {
    await settle();
    await scrollStopped();
    await settle();
    await scrollStopped();
    await settle();
}

/**
 * A page as tall as every row the works hold drawn open: every row the canvas draws is in view, so its jobs' cells are
 * read for it however the reader blocks the rows its windows hold — a whole build holds the rows beneath a folded row,
 * and reads ahead over them, which the windows under the folds do not hold.
 */
function tallPage(): void {
    pageHeight(10_000);
}

/**
 * The page scrolled to the rows' foot: the view's top a view above where they end, as the frame lays them out now —
 * never past them, where a page cannot scroll and the view would show no row.
 */
function toTheFoot(c: HTMLElement): void {
    const extent = Number(slot(c, "main")!.querySelector("[data-virtual-extent]")!.getAttribute("data-virtual-extent"));
    window.scrollTo({ top: Math.max(0, extent - window.innerHeight) });
}

/**
 * The page scrolled to the first rows not read: the view's top where the frame — every item in its flow, from the rows'
 * top — places the first item that draws no row, below the rows held, each as tall as it says (`data-plan-h`).
 */
function toTheUnread(c: HTMLElement): void {
    const items = [...slot(c, "main")!.querySelector<HTMLElement>("[data-virtual-extent]")!.children] as HTMLElement[];
    const first = items.findIndex((item) => !(item.getAttribute("data-plan-item") ?? "").startsWith("r:"));
    if (first <= 0) throw new Error(`no rows held above an item that draws none: ${items.length} items, the first such at ${first}`);
    window.scrollTo({ top: items.slice(0, first).reduce((px, item) => px + Number(item.getAttribute("data-plan-h")), 0) });
}

/** A page `px` tall for the test: the view as tall. */
function pageHeight(px: number): void {
    const saved = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerHeight", { configurable: true, get: () => px });
    onTestFinished(() => {
        if (saved !== undefined) Object.defineProperty(window, "innerHeight", saved);
        else delete (window as { innerHeight?: number }).innerHeight;
    });
}

/**
 * What the wrapper handed on, a window at a time, while a script ran: by the step it was handed in, and — made under
 * the folds — whether it is what the seam's `lazy` makes whole under them, asked as it was handed.
 */
interface Handed { readonly step: string; readonly paged: PlanNestedPaged; readonly whole: boolean | undefined }

/**
 * Runs a script on a Plan mounted afresh: what it draws at rest, then after each step — in the first commit after the
 * gesture, and once its reads have landed — its fold control's words first ({@link stepperOf}), and every window the
 * wrapper handed on, by the step it was handed in.
 *
 * @param twin - Whether every window is made through the seam's `rows`, as a whole build makes it
 * @param page - The Plan
 * @param steps - The script
 * @param storageKey - Where the Plan keeps its view: each mount's own
 * @param options - Whether a links focus's others' band's count is left out of what is compared, whether each group's
 *   strip is drawn into it, and what to read of the canvas once each step's reads have landed — at rest too
 * @returns What it drew, step by step, and what was handed on
 */
async function run(twin: boolean, page: ReturnType<typeof pageOf>, steps: readonly Step[], storageKey: string,
    options: { others?: boolean; strips?: boolean; each?: (c: HTMLElement, step: string) => void } = {}) {
    setNestedEveryRow(twin);
    onTestFinished(() => setNestedEveryRow(false));
    const handed: Handed[] = [];
    let now = "rest";
    setNestedPagedProbe((paged) => {
        const whole = expectedOf(paged);
        handed.push({ step: now, paged, whole: whole === undefined ? undefined : blocksEqual(paged.blocks as never, whole as never) });
    });
    onTestFinished(() => setNestedPagedProbe(undefined));
    const view = await h.mount(page, { storageKey });
    const c = view.container;
    await waitFor(() => expect(c.querySelectorAll("[data-plan-group]").length).toBeGreaterThan(0), { timeout: 120_000 });
    await landedAll();
    options.each?.(c, "rest");
    const draws: string[][] = [["rest", stepperOf(c), ...landed(c, options)]];
    for (const step of steps) {
        await step.prepare?.(c);
        now = step.name;
        act(() => { step.act(c); });
        await step.after?.();
        draws.push([`${step.name}, first commit`, stepperOf(c), ...drawn(c, options)]);
        await landedAll();
        options.each?.(c, step.name);
        draws.push([step.name, stepperOf(c), ...landed(c, options)]);
    }
    setNestedPagedProbe(undefined);
    return { draws, handed, c, view };
}

/**
 * Where two runs of a script drew differently: each step that parts them, by its name, with the first line each drew
 * there — nothing where they drew the same throughout.
 */
function parted(a: readonly (readonly string[])[], b: readonly (readonly string[])[]): string[] {
    const out: string[] = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const x = a[i] ?? [];
        const y = b[i] ?? [];
        const at = Array.from({ length: Math.max(x.length, y.length) }, (_n, j) => j).find((j) => x[j] !== y[j]);
        if (at !== undefined) out.push(`${x[0] ?? y[0]}: ${x[at] ?? "(none)"} ≠ ${y[at] ?? "(none)"}`);
    }
    return out;
}

const blocksEqual = equalFor(Plan.Types.Blocks);
const EVERY_ENTRY = new SortedSet<string>([], compareFor(StringType));
const sameEntry = equalFor(StringType);
/** The entry a row stands in: the first key of its path. */
const entryOf = (row: PlanWireBlock["rows"][number]): string | undefined => (row.id.type === "entry" ? row.id.value.path[0] : undefined);
/**
 * What a window handed on under the folds must be, made apart from the wrapper: the seam's `lazy` over every entry under
 * the folds it names. A window still waiting for Expand all (`waiting`) is mixed: each block as the window is made whole
 * under the folds it was made under (`folds`), but the rows of each entry it names opened (`opened`), which are those the
 * window is made whole under the folds now (`now`), together where that entry's rows stood.
 */
function expectedOf(paged: PlanNestedPaged): readonly PlanWireBlock[] | undefined {
    if (paged.seam.lazy.type !== "some" || paged.folds === undefined) return undefined;
    const lazy = paged.seam.lazy.value;
    const build = (folds: NonNullable<PlanNestedPaged["folds"]>) => {
        const read = lazy.rows(paged.offset, paged.limit, paged.lead.cells, paged.rows as never, paged.lead.shading, folds, EVERY_ENTRY);
        return read.type === "some" ? read.value : undefined;
    };
    const under = build(paged.folds);
    if (!paged.waiting || under === undefined) return under;
    if (paged.now === undefined) return undefined;
    const now = build(paged.now);
    if (now === undefined || now.length !== under.length) return undefined;
    const opened = (entry: string | undefined): entry is string => entry !== undefined && paged.opened.some((one) => sameEntry(one, entry));
    let unplaced = false;
    const mixed = under.map((block, b) => {
        const rows: PlanWireBlock["rows"] = [];
        const placed: string[] = [];
        for (const row of block.rows) {
            const entry = entryOf(row);
            if (!opened(entry)) {
                rows.push(row);
                continue;
            }
            if (placed.some((one) => sameEntry(one, entry))) continue;
            placed.push(entry);
            rows.push(...now[b]!.rows.filter((one) => { const of = entryOf(one); return of !== undefined && sameEntry(of, entry); }));
        }
        // An entry opened whose rows now stand in a block that held none of them: no place for them.
        if (now[b]!.rows.some((one) => opened(entryOf(one)) && !placed.some((entry) => sameEntry(entry, entryOf(one)!)))) unplaced = true;
        return { ...block, rows };
    });
    return unplaced ? undefined : mixed;
}
/** How many rows the windows made whole at rest held, the last of each offset. */
const builtAtRest = (handed: readonly Handed[]) => [...new Map(handed.filter((one) => one.step === "rest" && one.paged.how === "whole")
    .map((one) => [String(one.paged.offset), one.paged.built])).values()].reduce((n, built) => n + built, 0);

/** The script every fold steps through: a hall opened, a line and a press under it, each closed again; Expand all and a hall folded against it; Collapse all and a hall opened against it, a line beneath it. */
const SCRIPT: readonly Step[] = [
    toggle("open hall 1", entry("halls", hallKey(1))),
    toggle("open line 1.0", entry("lines", hallKey(1), lineKey(1, 0))),
    toggle("open press 100", entry("presses", hallKey(1), lineKey(1, 0), pressKey(1, 0, 0))),
    toggle("close press 100", entry("presses", hallKey(1), lineKey(1, 0), pressKey(1, 0, 0))),
    toggle("close line 1.0", entry("lines", hallKey(1), lineKey(1, 0))),
    toggle("close hall 1", entry("halls", hallKey(1))),
    foldAll("expand all"),
    toggle("fold hall 0 under expand all", entry("halls", hallKey(0))),
    foldAll("collapse all"),
    toggle("open hall 2 under collapse all", entry("halls", hallKey(2))),
    toggle("open line 2.1 under collapse all", entry("lines", hallKey(2), lineKey(2, 1))),
];

describe("a lean Plan's windows hold the rows that show (#1847)", () => {
    test("at rest it holds far fewer rows and draws the same; a fold, Collapse all and Expand all draw the same at once and once landed; a toggle grafts its entry alone, every other row the object it was; cells landing after it refill", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const lazy = await run(false, pageOf(), SCRIPT, "lazy");
        lazy.view.unmount();
        const twin = await run(true, pageOf(), SCRIPT, "twin");
        twin.view.unmount();
        // The same, step by step: at once after each click, and once landed.
        expect(parted(lazy.draws, twin.draws)).toEqual([]);
        // At rest: every hall folded, the lazy windows hold the halls and their lines alone.
        expect(builtAtRest(lazy.handed) * 4).toBeLessThan(builtAtRest(twin.handed));
        // Every window handed on under the folds is the window the seam's `lazy` makes whole under them.
        const wrong = lazy.handed.filter((one) => one.whole !== true);
        expect(wrong.map((one) => `${one.step}: ${one.paged.how} ${one.paged.offset}`)).toEqual([]);
        // The twin's every window made by the seam's `rows`, as ever.
        expect(twin.handed.every((one) => one.paged.folds === undefined && one.paged.how !== "grafted")).toBe(true);
        // Opening a hall grafts its entry alone, in the click's own commit; every other row of its window the object it was.
        const opened = lazy.handed.filter((one) => one.step === "open hall 1");
        const graft = opened.find((one) => one.paged.how === "grafted");
        expect(graft?.paged.grafted).toEqual([hallKey(1)]);
        const before = [...lazy.handed].reverse().find((one) => one.step === "rest" && one.paged.offset === graft!.paged.offset)!;
        const rowsOf = (blocks: readonly PlanWireBlock[], hall: string) => blocks.flatMap((block) => block.rows)
            .filter((row) => row.id.type === "entry" && row.id.value.path[0] === hall);
        const others = rowsOf(before.paged.blocks, hallKey(0));
        expect(others.length).toBeGreaterThan(0);
        expect(rowsOf(graft!.paged.blocks, hallKey(0)).every((row, i) => Object.is(row, others[i]))).toBe(true);
        // The other window, which holds no row of the hall: kept as it was.
        expect(opened.filter((one) => one.paged.offset !== graft!.paged.offset).every((one) => one.paged.how === "kept")).toBe(true);
        // The cells the hall's lines read landing after it: the rows they moved made again, patched in, as a refill.
        expect(opened.slice(opened.indexOf(graft!) + 1).some((one) => one.paged.how === "refilled")).toBe(true);
        // Expand all, standing anew: whole under it.
        expect(lazy.handed.filter((one) => one.step === "expand all").some((one) => one.paged.how === "whole")).toBe(true);
    }, 900_000);

    test("toggles restored as a remount reads them — a line left open under its folded hall — draw as the twin does, and its hall opened shows it open at once", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const leave: readonly Step[] = [
            toggle("open hall 1", entry("halls", hallKey(1))),
            toggle("open line 1.1", entry("lines", hallKey(1), lineKey(1, 1))),
            toggle("close hall 1", entry("halls", hallKey(1))),
        ];
        const back: readonly Step[] = [toggle("open hall 1 again", entry("halls", hallKey(1)))];
        const draws = async (twin: boolean, key: string) => {
            const left = await run(twin, pageOf(), leave, key);
            left.view.unmount();
            const again = await run(twin, pageOf(), back, key);
            again.view.unmount();
            return again.draws;
        };
        const lazy = await draws(false, "lazy-restored");
        const twin = await draws(true, "twin-restored");
        expect(parted(lazy, twin)).toEqual([]);
        // The line restored open shows its presses in the very commit its hall opens.
        expect(lazy[1]!.some((line) => line.includes(`r:${keyOf(entry("presses", hallKey(1), lineKey(1, 1), pressKey(1, 1, 0)))}`))).toBe(true);
    }, 900_000);

    test("a bound `ui` state's focus on a step beneath two folded levels and its press: the step comes into view, its folds opened, as in the twin", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const target = STEP_ROW(2, 1, 2, "fold");
        const encode = encodeBeast2For(Plan.Types.UiState);
        let writing = uiKey("lazy");
        const focus: Step = {
            name: "focus a folded step",
            act: () => { getStore().write(writing, encode({ selected: none, collapsed: [], expanded: [], charts: [], focus: some(target) })); },
        };
        const lazy = await run(false, pageOf({ ui: writing }), [focus], "lazy-focus");
        const shown = lazy.c.querySelector(rowAt(target));
        lazy.view.unmount();
        writing = uiKey("twin");
        const twin = await run(true, pageOf({ ui: writing }), [focus], "twin-focus");
        twin.view.unmount();
        expect(shown).not.toBeNull();
        expect(parted(lazy.draws, twin.draws)).toEqual([]);
        // In the commit the host's write was taken in.
        expect(lazy.draws[1]!.some((line) => line.startsWith(`r:${keyOf(target)}`))).toBe(true);
    }, 900_000);

    test("the horizon's bars count the same collections as the twin with every hall folded", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const width = horizonLaidOut();
        width(600);
        const caption = async (twin: boolean, key: string) => {
            const { c, view } = await run(twin, pageOf(), [], key);
            await waitFor(() => expect(c.querySelector("[data-plan-horizon-caption]")?.textContent ?? "").toMatch(/\d/), { timeout: 60_000 });
            const text = c.querySelector("[data-plan-horizon-caption]")!.textContent;
            view.unmount();
            return text;
        };
        expect(await caption(false, "lazy-horizon")).toBe(await caption(true, "twin-horizon"));
    }, 900_000);

    test("narrow, the frame under 480px: every window made through the seam's `rows`, the cards as the twin draws them", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const real = Element.prototype.getBoundingClientRect;
        Element.prototype.getBoundingClientRect = function () {
            return { left: 0, top: 0, right: 360, bottom: 600, width: 360, height: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
        };
        onTestFinished(() => { Element.prototype.getBoundingClientRect = real; });
        const cards = async (twin: boolean, key: string) => {
            setNestedEveryRow(twin);
            const handed: PlanNestedPaged[] = [];
            setNestedPagedProbe((paged) => { handed.push(paged); });
            const view = await h.mount(pageOf(), { storageKey: key });
            await waitFor(() => expect(view.container.querySelector("[data-plan-narrow]")).not.toBeNull(), { timeout: 120_000 });
            await landedAll();
            // Each tab, as a viewer opens it: what its cards draw.
            const text: string[] = [];
            for (const tab of ["groups", "rows"]) {
                act(() => { fireEvent.click(view.container.querySelector(`[data-plan-tab='${tab}']`)!); });
                await landedAll();
                text.push(slot(view.container, "main")!.textContent ?? "");
            }
            view.unmount();
            setNestedPagedProbe(undefined);
            setNestedEveryRow(false);
            return { text, handed };
        };
        const lazy = await cards(false, "lazy-narrow");
        const twin = await cards(true, "twin-narrow");
        expect(lazy.text).toEqual(twin.text);
        // Narrow from its first frame: no window made under the folds.
        expect(lazy.handed.length).toBeGreaterThan(0);
        expect(lazy.handed.every((paged) => paged.folds === undefined && paged.how !== "grafted")).toBe(true);
    }, 900_000);

    test("a Plan whose seam has no `lazy` — a views series, which no walk makes — makes the calls it makes today: every window made by the seam's `rows`", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const handed: PlanNestedPaged[] = [];
        setNestedPagedProbe((paged) => { handed.push(paged); });
        onTestFinished(() => setNestedPagedProbe(undefined));
        const { container: c } = await h.mount(pageOf({ views: true }));
        await waitFor(() => expect(c.querySelectorAll("[data-plan-item]").length).toBeGreaterThan(0), { timeout: 120_000 });
        await landedAll();
        expect(handed.length).toBeGreaterThan(0);
        expect(handed[0]!.seam.lazy.type).toBe("none");
        expect(handed.every((paged) => paged.folds === undefined && paged.how !== "grafted")).toBe(true);
        const before = handed.length;
        const parentRow = c.querySelector<HTMLElement>("[data-plan-row][aria-expanded]");
        if (parentRow !== null) {
            act(() => { fireEvent.click(parentRow); });
            await settle();
            expect(handed.length).toBe(before);
        }
    }, 900_000);

    test("a links focus gathers its far end beneath a folded hall, its ribbon drawn toward it, as the twin does", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        onTestFinished(ribbonWidth());
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const script: readonly Step[] = [
            toggle("open hall 0", entry("halls", hallKey(0))),
            toggle("open line 0.0", entry("lines", hallKey(0), lineKey(0, 0))),
            toggle("open press 000", entry("presses", hallKey(0), lineKey(0, 0), pressKey(0, 0, 0))),
            { name: "focus the link", act: (c) => { fireEvent.click(c.querySelector(`${rowAt(LINK_FROM.row)} [data-plan-control="links"]`)!); } },
        ];
        const lazy = await run(false, pageOf({ links: true }), script, "lazy-links", { others: false });
        const gathered = lazy.c.querySelector(rowAt(LINK_TO.row));
        const ribbon = lazy.c.querySelector('[data-plan-link="0"] [data-plan-ribbon-band]');
        lazy.view.unmount();
        const twin = await run(true, pageOf({ links: true }), script, "twin-links", { others: false });
        const twinRibbon = twin.c.querySelector('[data-plan-link="0"] [data-plan-ribbon-band]');
        twin.view.unmount();
        expect(parted(lazy.draws, twin.draws)).toEqual([]);
        // The far end, beneath the folded last hall, gathered under its role's band, its ribbon drawn — in both.
        expect(gathered).not.toBeNull();
        expect(ribbon !== null).toBe(twinRibbon !== null);
        // Before the focus, its far end folded away, neither draws the ribbon (compared above); with it, both draw it.
        expect(lazy.draws.find((one) => one[0] === "open press 000")!.at(-1)).toBe("ribbons: ");
        expect(lazy.draws.at(-1)!.at(-1)).not.toBe("ribbons: ");
    }, 900_000);

    test("a pinned chart beneath folded halls and lines draws above the body as the twin draws it, at rest and with its hall opened", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const script: readonly Step[] = [toggle("open hall 0", entry("halls", hallKey(0))), toggle("open line 0.0", entry("lines", hallKey(0), lineKey(0, 0)))];
        const lazy = await run(false, pageOf({ pinned: true }), script, "lazy-pinned");
        lazy.view.unmount();
        const twin = await run(true, pageOf({ pinned: true }), script, "twin-pinned");
        twin.view.unmount();
        expect(parted(lazy.draws, twin.draws)).toEqual([]);
        expect(lazy.draws[0]!.some((line) => line.startsWith(`r:${keyOf(entry("presses", hallKey(0), lineKey(0, 0), pressKey(0, 0, 0)))}`))).toBe(true);
    }, 900_000);

    test("Expand all makes in its click only the entries the view shows, grafted into the window waiting, the rest made ahead a slice a task handing nothing on; each window lands once, nearest the view first; and the end is the twin's, row for row", async () => {
        onTestFinished(emulateWindowScroll());
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const lazy = await opened(false, "lazy-opening");
        const twin = await opened(true, "twin-opening");
        // The click's own commit draws what the twin's draws in the view and its overscan: all the twin's frame mounts,
        // where the lean one, holding fewer rows than its frame virtualizes at, mounts every row it holds.
        expect(twin.first.length).toBeGreaterThan(0);
        expect(lazy.first.slice(0, twin.first.length)).toEqual(twin.first);
        // The click makes only the view's entries, a fraction of the rows the window holds made whole, and hands each
        // window on still waiting.
        const click = lazy.handed.filter((one) => one.phase === "click");
        expect(click.length).toBeGreaterThan(0);
        expect(click.every((one) => one.paged.waiting)).toBe(true);
        expect(click.reduce((n, one) => n + one.paged.built, 0) * 4).toBeLessThan(builtWhole(twin.handed, "0"));
        const view = click.filter((one) => String(one.paged.offset) === "0").at(-1)!.paged.opened;
        expect(view.length).toBeGreaterThan(0);
        expect(view.length * 4).toBeLessThan(ENTRIES);
        // The rest made ahead, a slice a task, each entry once, nearest the view first: no slice in a turn that hands a
        // window on.
        expect(sortedKeys([...madeAhead(lazy.slices, "0"), ...view])).toEqual(hallsIn(0));
        expect(sortedKeys(madeAhead(lazy.slices, "16"))).toEqual(hallsIn(16));
        expect(sortedKeys(madeAhead(lazy.slices, "32"))).toEqual(hallsIn(32));
        expect(slicedFirst(lazy.slices)).toEqual(["0", "16", "32"]);
        const handing = new Set(lazy.handed.filter((one) => one.phase !== "rest").map((one) => one.turn));
        expect(lazy.slices.filter((one) => handing.has(one.turn)).map((one) => `${one.ahead.offset} ${one.ahead.entries.join(" ")}`)).toEqual([]);
        // A slice is about as many rows as asked, made by one call of the seam: never more than a slice's rows, many
        // entries a slice once the window's first has said what an entry makes.
        expect(Math.max(...lazy.slices.map((one) => one.ahead.built))).toBeLessThanOrEqual(SLICE_ROWS);
        expect(lazy.slices.some((one) => one.ahead.entries.length > 1)).toBe(true);
        // The windows land once, together, in one task of their own.
        const lands = landings(lazy.handed);
        expect(lands.map(({ phase, offset, count }) => [phase, offset, count])).toEqual([["later", "0", 1], ["later", "16", 1], ["later", "32", 1]]);
        expect(new Set(lands.map(({ turn }) => turn)).size).toBe(1);
        // The event kinds' join: once a slice, in its turn, of the rows made in it, none of which any join had before;
        // no window joined whole once Expand all is pressed; and the landing joins anew no row but those it made anew — a
        // refill of what the cells moved since a slice was made — each window put together from what joined its rows.
        // Every join is what a whole join of its rows makes.
        const ahead = lazy.joins.filter((one) => one.how === "ahead");
        expect(ahead.map((one) => one.turn)).toEqual(lazy.slices.map((one) => one.turn));
        expect(ahead.map((one) => one.rows)).toEqual(lazy.slices.map((one) => one.ahead.built));
        expect(ahead.every((one) => one.fresh === one.rows)).toBe(true);
        expect(lazy.joins.filter((one) => one.phase !== "rest" && one.how === "whole").map((one) => `${one.phase} ${one.rows}`)).toEqual([]);
        const landed = lazy.joins.filter((one) => one.turn === lands[0]!.turn);
        expect(landed.filter((one) => one.how === "grafted").length).toBe(3);
        const remade = lazy.handed.filter((one) => one.turn === lands[0]!.turn).reduce((n, one) => n + one.paged.built, 0);
        expect(landed.reduce((n, one) => n + one.fresh, 0)).toBeLessThanOrEqual(remade);
        expect(lazy.joins.filter((one) => !one.whole).map((one) => `${one.phase}: ${one.how}`)).toEqual([]);
        // Every window handed on is what it says it is: a waiting one mixed, each entry opened as the folds now make it.
        expect(lazy.handed.filter((one) => one.whole !== true).map((one) => `${one.phase}: ${one.paged.how} ${one.paged.offset}`)).toEqual([]);
        // Once the last has landed: every row the twin holds, in its order, and what the view draws at the top and at the foot.
        expect(lazy.waiting).toBe(0);
        expect(lazy.keys).toEqual(twin.keys);
        expect(parted(lazy.ends, twin.ends)).toEqual([]);
    }, 900_000);

    test("a window still waiting that the view is scrolled to has what the view shows made at once, before its turn — its entries in view alone — and the windows then land nearest the view", async () => {
        onTestFinished(emulateWindowScroll());
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const scroll = async (on: Between) => {
            on.phase("scroll");
            act(() => { window.scrollTo({ top: 100_000 }); });
        };
        const lazy = await opened(false, "lazy-scrolled", scroll);
        const twin = await opened(true, "twin-scrolled", scroll);
        // The last halls' window, its turn the last but for the scroll: the entries the view shows of it opened as the
        // view reaches it — its last hall's, at the foot, among them — fewer rows made than the window holds made whole, and the
        // window handed on still waiting.
        const reached = lazy.handed.filter((one) => one.phase === "scroll" && String(one.paged.offset) === "32");
        expect(reached.length).toBeGreaterThan(0);
        expect(reached.every((one) => one.paged.waiting)).toBe(true);
        expect(reached.at(-1)!.paged.opened).toContain(hallsIn(32).at(-1));
        expect(lazy.handed.filter((one) => one.phase === "scroll").reduce((n, one) => n + one.paged.built, 0) * 2).toBeLessThan(builtWhole(twin.handed, "32"));
        // The rest made ahead nearest the view, the window it was scrolled to first; the windows land together.
        expect(slicedFirst(lazy.slices)).toEqual(["32", "16", "0"]);
        const lands = landings(lazy.handed);
        expect(lands.map(({ phase, offset, count }) => [phase, offset, count])).toEqual([["later", "0", 1], ["later", "16", 1], ["later", "32", 1]]);
        expect(new Set(lands.map(({ turn }) => turn)).size).toBe(1);
        expect(lazy.handed.filter((one) => one.whole !== true).map((one) => `${one.phase}: ${one.paged.how} ${one.paged.offset}`)).toEqual([]);
        expect(lazy.waiting).toBe(0);
        expect(lazy.keys).toEqual(twin.keys);
        expect(parted(lazy.ends, twin.ends)).toEqual([]);
    }, 900_000);

    test("Collapse all during an opening ends it, every row it shows drawn at once; Expand all pressed again while one runs leaves it running, what it opened kept; unmounted mid-opening, nothing is made after", async () => {
        onTestFinished(emulateWindowScroll());
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        setAheadRows(1);
        onTestFinished(() => setAheadRows(undefined));
        const seen: PlanController[] = [];
        setPlanControllerProbe((controller) => { seen.push(controller); });
        onTestFinished(() => setPlanControllerProbe(undefined));
        const handed: string[] = [];
        const wrong: string[] = [];
        setNestedPagedProbe((paged) => {
            handed.push(`${paged.how} ${paged.offset}`);
            const expected = expectedOf(paged);
            if (expected === undefined || !blocksEqual(paged.blocks as never, expected as never)) wrong.push(`${paged.how} ${paged.offset}`);
        });
        onTestFinished(() => setNestedPagedProbe(undefined));
        let slices = 0;
        setNestedAheadProbe(() => { slices += 1; });
        onTestFinished(() => setNestedAheadProbe(undefined));
        window.scrollTo({ top: 0 });
        const view = await h.mount(pageOf({ many: true, entries: ENTRIES }), { storageKey: "lazy-interrupted" });
        const c = view.container;
        await waitFor(() => expect(c.querySelectorAll("[data-plan-group]").length).toBeGreaterThan(0), { timeout: 120_000 });
        await landedAll();
        const controller = seen.at(-1)!;
        const rest = drawn(c);
        await pressFoldAll(c, "expand all");
        await task();
        await task();
        expect(slices).toBeGreaterThan(0);
        // Collapse all: the opening ends in its own click, every row it shows drawn at once, as at rest.
        const collapse = foldAll("collapse all");
        await collapse.prepare!(c);
        expect(controller.folds().waiting.size).toBeGreaterThan(0);
        act(() => { collapse.act(c); });
        await collapse.after!();
        expect(controller.folds().waiting.size).toBe(0);
        expect(drawn(c)).toEqual(rest);
        const ended = slices;
        await task();
        await task();
        expect(slices).toBe(ended);
        // Expand all, and again while it opens: the one opening runs on, every entry it opened still opened.
        await pressFoldAll(c, "expand all");
        await task();
        const waiting = controller.folds().waiting;
        expect(waiting.size).toBeGreaterThan(0);
        act(() => { controller.setGroupsCollapsed(false); });
        const again = controller.folds().waiting;
        expect([...again.keys()]).toEqual([...waiting.keys()]);
        expect([...waiting].every(([at, entries]) => [...entries].every((entry) => again.get(at)?.has(entry) === true))).toBe(true);
        const going = slices;
        await task();
        expect(slices).toBeGreaterThan(going);
        // Unmounted with windows still waiting: no task left to run, nothing made or handed on after.
        expect(controller.folds().waiting.size).toBeGreaterThan(0);
        const made = { slices, handed: handed.length };
        view.unmount();
        for (let i = 0; i < 5; i++) await task();
        expect({ slices, handed: handed.length }).toEqual(made);
        expect(wrong).toEqual([]);
    }, 900_000);

    test("the layout narrowed during an opening and widened again: narrow, the opening is let go and every window made for the cards; wide again, every window made under Expand all, the end the twin's, row for row", async () => {
        onTestFinished(emulateWindowScroll());
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        // Every ResizeObserver the frame and the canvas make, fired as a browser fires them when their container resizes;
        // jsdom measures nothing until the container is given a width.
        const realRect = Element.prototype.getBoundingClientRect;
        const realObserver = globalThis.ResizeObserver;
        const observers = new Set<ResizeObserverProbe>();
        class ResizeObserverProbe {
            constructor(readonly callback: ResizeObserverCallback) {}
            observe(): void { observers.add(this); }
            unobserve(): void {}
            disconnect(): void { observers.delete(this); }
        }
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverProbe;
        onTestFinished(() => {
            Element.prototype.getBoundingClientRect = realRect;
            (globalThis as { ResizeObserver?: unknown }).ResizeObserver = realObserver;
        });
        /** The container `px` wide: every element measures it, every observer fires, and the canvas measures again on the next frame. */
        const widthTo = async (px: number) => {
            Element.prototype.getBoundingClientRect = function () {
                return { left: 0, top: 0, right: px, bottom: 600, width: px, height: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
            };
            await act(async () => {
                for (const ro of [...observers]) ro.callback([], ro as unknown as ResizeObserver);
                await new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); });
            });
        };
        const narrowed = async (twin: boolean, storageKey: string) => {
            Element.prototype.getBoundingClientRect = realRect;
            setNestedEveryRow(twin);
            onTestFinished(() => setNestedEveryRow(false));
            setAheadRows(SLICE_ROWS);
            onTestFinished(() => setAheadRows(undefined));
            const seen: PlanController[] = [];
            setPlanControllerProbe((controller) => { seen.push(controller); });
            onTestFinished(() => setPlanControllerProbe(undefined));
            const wrong: string[] = [];
            setNestedPagedProbe((paged) => {
                if (paged.folds === undefined) return;
                const expected = expectedOf(paged);
                if (expected === undefined || !blocksEqual(paged.blocks as never, expected as never)) wrong.push(`${paged.how} ${paged.offset}`);
            });
            onTestFinished(() => setNestedPagedProbe(undefined));
            window.scrollTo({ top: 0 });
            const view = await h.mount(pageOf({ many: true, entries: ENTRIES }), { storageKey });
            const c = view.container;
            await waitFor(() => expect(c.querySelectorAll("[data-plan-group]").length).toBeGreaterThan(0), { timeout: 120_000 });
            await landedAll();
            const controller = seen.at(-1)!;
            await pressFoldAll(c, "expand all");
            await task();
            const waiting = controller.folds().waiting.size;
            await widthTo(360);
            await landedAll();
            const narrow = { cards: c.querySelector("[data-plan-narrow]") !== null, waiting: controller.folds().waiting.size };
            await widthTo(1200);
            await landedAll();
            for (let tasks = 0; tasks < 200 && controller.folds().waiting.size > 0; tasks++) await task();
            await landedAll();
            const wide = { cards: c.querySelector("[data-plan-narrow]") !== null, waiting: controller.folds().waiting.size };
            const keys = seen.at(-1)!.getSnapshot().paging.rows.map((row) => row.key);
            setNestedPagedProbe(undefined);
            view.unmount();
            return { waiting, narrow, wide, keys, wrong };
        };
        const lazy = await narrowed(false, "lazy-narrowed");
        const twin = await narrowed(true, "twin-narrowed");
        // Windows waiting as the layout narrowed: narrow, the cards walk every row, and the opening is let go.
        expect(lazy.waiting).toBeGreaterThan(0);
        expect(lazy.narrow).toEqual({ cards: true, waiting: 0 });
        expect(lazy.wide).toEqual({ cards: false, waiting: 0 });
        // Wide again under Expand all: every row the twin holds, in its order — every window handed on under the folds
        // what the seam's `lazy` makes whole under them.
        expect(lazy.keys).toEqual(twin.keys);
        expect(lazy.wrong).toEqual([]);
    }, 900_000);

    test("a conflict's Go to, its row a press beneath a folded hall and line: the rows beneath each row found made until none deeper, the press revealed as in the twin", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const press = entry("presses", hallKey(1), lineKey(1, 0), pressKey(1, 0, 0));
        // The press's capacity, as a conflict's path into its hall's draft names it: no middle level derives from beneath.
        const path = [
            { kind: "field", name: "lines" }, { kind: "key", key: lineKey(1, 0) }, { kind: "field", name: "rows" }, { kind: "key", key: pressKey(1, 0, 0) },
            { kind: "field", name: "capacity" },
        ] as unknown as Parameters<typeof conflictPlaceOf>[2];
        const goTo = async (twin: boolean, key: string) => {
            const seen: PlanController[] = [];
            setPlanControllerProbe((controller) => { seen.push(controller); });
            onTestFinished(() => setPlanControllerProbe(undefined));
            let found: string | undefined;
            const step: Step = {
                name: "go to the conflict",
                act: () => { found = seen.at(-1)!.revealFound((rows) => conflictPlaceOf(rows, hallKey(1), path)?.rows.at(-1))?.key; },
            };
            const done = await run(twin, pageOf(), [step], key);
            done.view.unmount();
            return { found, draws: done.draws };
        };
        const lazy = await goTo(false, "lazy-conflict");
        const twin = await goTo(true, "twin-conflict");
        expect(lazy.found).toBe(keyOf(press));
        expect(twin.found).toBe(keyOf(press));
        // In the click's own commit and once landed, as the twin draws it: the press shown, its hall and line opened.
        expect(parted(lazy.draws, twin.draws)).toEqual([]);
        expect(lazy.draws[1]!.some((line) => line.startsWith(`r:${keyOf(press)}`))).toBe(true);
    }, 900_000);

    test("the paths stepped through are worked out once for what they read, however often the windows' revisions and pages ask the folds", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const seen: PlanController[] = [];
        setPlanControllerProbe((controller) => { seen.push(controller); });
        onTestFinished(() => setPlanControllerProbe(undefined));
        let walks = 0;
        setThroughWalkProbe(() => { walks += 1; });
        onTestFinished(() => setThroughWalkProbe(undefined));
        const { view } = await run(false, pageOf(), [], "lazy-walks");
        const controller = seen.at(-1)!;
        let handed = 0;
        setNestedPagedProbe(() => { handed += 1; });
        onTestFinished(() => setNestedPagedProbe(undefined));
        walks = 0;
        // A line beneath its folded hall selected: one walk for the selection, which steps beneath the hall; one for the
        // rows that made — though every window's revision and page asked the folds again, and the action itself twice.
        act(() => { controller.dispatch({ t: "row.select", key: keyOf(entry("lines", hallKey(0), lineKey(0, 1))) }); });
        expect(handed).toBeGreaterThan(0);
        expect(walks).toBe(2);
        // Asked twice more, as a revision and its page ask: the same answer, and no walk.
        const first = controller.folds();
        const second = controller.folds();
        expect(walks).toBe(2);
        expect(Object.is(first, second)).toBe(true);
        view.unmount();
    }, 900_000);
});

/** Halls a window, on the works of {@link MANY_HALLS} halls Expand all opens. */
const ENTRIES = 16;
const compareKey = compareFor(StringType);
/** Keys in East's order. */
const sortedKeys = (keys: readonly string[]) => [...keys].sort(compareKey);
/** The halls of the window from `from` — the record's in its keys' order, East's — in East's order. */
const hallsIn = (from: number) => sortedKeys(Array.from({ length: MANY_HALLS }, (_x, i) => hallKey(i))).slice(from, from + ENTRIES);

/** One task of the page's: what a timer it set runs in. */
const task = () => act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 0); }); });

/**
 * A window handed on while Expand all opened them: by the phase it was handed in, the turn of the event loop — the
 * task, up to its microtasks — and whether it is what it says it is ({@link expectedOf}).
 */
interface Opening { readonly phase: string; readonly turn: number; readonly paged: PlanNestedPaged; readonly whole: boolean | undefined }
/** Some entries' rows made ahead while Expand all opened the windows: by the phase and the turn they were made in. */
interface Slice { readonly phase: string; readonly turn: number; readonly ahead: PlanNestedAhead }
/**
 * A join of the event kinds' events into some rows while Expand all opened the windows: by the phase and the turn it ran
 * in, how, how many rows it was given and how many of those no join was given before, and whether it is what a whole
 * join of them makes.
 */
interface Join { readonly phase: string; readonly turn: number; readonly how: string; readonly rows: number; readonly fresh: number; readonly whole: boolean }

/**
 * Each window landing under Expand all — handed on made whole or grafted, waiting no more — the first time: its phase,
 * its offset and its turn, and how many times it was so handed on.
 */
function landings(handed: readonly Opening[]): { phase: string; offset: string; turn: number; count: number }[] {
    const out: { phase: string; offset: string; turn: number; count: number }[] = [];
    for (const one of handed) {
        if (one.phase === "rest" || one.paged.waiting || (one.paged.how !== "whole" && one.paged.how !== "grafted")) continue;
        const offset = String(one.paged.offset);
        const seen = out.find((land) => land.offset === offset);
        if (seen !== undefined) seen.count += 1;
        else out.push({ phase: one.phase, offset, turn: one.turn, count: 1 });
    }
    return out;
}

/** The entries of a window made ahead, by its offset, as many times as each was made. */
const madeAhead = (slices: readonly Slice[], offset: string) => slices.filter((one) => String(one.ahead.offset) === offset).flatMap((one) => one.ahead.entries);
/** The windows made ahead, by their offsets, in the order each was first made ahead of. */
const slicedFirst = (slices: readonly Slice[]) => [...new Set(slices.map((one) => String(one.ahead.offset)))];
/** How many rows a slice the tests make ahead is: about two halls opened (each a hall, two lines, six presses and eighteen steps). */
const SLICE_ROWS = 60;

/** The most rows a window was made whole with: the twin's, every row of it. */
const builtWhole = (handed: readonly Opening[], offset: string) =>
    Math.max(0, ...handed.filter((one) => one.paged.how === "whole" && String(one.paged.offset) === offset).map((one) => one.paged.built));

/** What a script run between Expand all's click and the opening's end may do: name the phase, and let the page's tasks run. */
interface Between {
    readonly phase: (name: string) => void;
}

/**
 * Expand all on the works of {@link MANY_HALLS} halls, sixteen a window, the first halls' jobs on their steps, at rest at
 * the page's top in a view of jsdom's own height, rows made ahead a few halls a slice: what the click's own commit
 * draws; each window handed on, each slice made ahead and each join of the jobs into rows, by the phase — the click,
 * what `between` names, then what comes later — and its turn of the event loop; the page's tasks run until no window
 * waits; and once every read has landed, every row the canvas holds, by its key, and what the view draws at the top and
 * at the foot.
 */
async function opened(twin: boolean, storageKey: string, between?: (on: Between) => Promise<void>) {
    setNestedEveryRow(twin);
    onTestFinished(() => setNestedEveryRow(false));
    setAheadRows(SLICE_ROWS);
    onTestFinished(() => setAheadRows(undefined));
    const seen: PlanController[] = [];
    setPlanControllerProbe((controller) => { seen.push(controller); });
    onTestFinished(() => setPlanControllerProbe(undefined));
    const handed: Opening[] = [];
    const slices: Slice[] = [];
    let phase = "rest";
    // A turn ends at the first microtask checkpoint after a window is handed on or an entry made ahead in it: the task
    // that did so is over.
    let turn = 0;
    let turning = false;
    const turnNow = () => {
        if (!turning) {
            turning = true;
            queueMicrotask(() => { turning = false; turn += 1; });
        }
        return turn;
    };
    setNestedPagedProbe((paged) => {
        const at = turnNow();
        const whole = expectedOf(paged);
        handed.push({ phase, turn: at, paged, whole: whole === undefined ? undefined : blocksEqual(paged.blocks as never, whole as never) });
    });
    onTestFinished(() => setNestedPagedProbe(undefined));
    setNestedAheadProbe((ahead) => { slices.push({ phase, turn: turnNow(), ahead }); });
    onTestFinished(() => setNestedAheadProbe(undefined));
    // Every row any join was given, by its object: a row given again was joined before.
    const given = new WeakSet<PlanWireRow>();
    const joins: Join[] = [];
    setJoinedProbe((blocks, out, how, with_) => {
        const rows = blocks.flatMap((block) => block.rows);
        const fresh = rows.filter((row) => !given.has(row)).length;
        for (const row of rows) given.add(row);
        const whole = with_.seam.place([...blocks], with_.placed, with_.shading, [...with_.hidden], false);
        joins.push({ phase, turn: turnNow(), how, rows: rows.length, fresh, whole: blocksEqual(out as never, whole as never) });
    });
    onTestFinished(() => setJoinedProbe(undefined));
    // At the page's top, whatever the run before left.
    window.scrollTo({ top: 0 });
    const view = await h.mount(pageOf({ many: true, jobs: true, entries: ENTRIES }), { storageKey });
    const c = view.container;
    await waitFor(() => expect(c.querySelectorAll("[data-plan-group]").length).toBeGreaterThan(0), { timeout: 120_000 });
    await landedAll();
    const controller = seen.at(-1)!;
    const expand = foldAll("expand all");
    await expand.prepare!(c);
    phase = "click";
    act(() => { expand.act(c); });
    await expand.after!();
    const first = drawn(c);
    if (between !== undefined) {
        // A turn of its own, as a viewer's scroll is — no timer let run before it.
        await Promise.resolve();
        await between({ phase: (name) => { phase = name; } });
    }
    phase = "later";
    for (let tasks = 0; tasks < 200 && controller.folds().waiting.size > 0; tasks++) await task();
    const waiting = controller.folds().waiting.size;
    await landedAll();
    const keys = seen.at(-1)!.getSnapshot().paging.rows.map((row) => row.key);
    act(() => { window.scrollTo({ top: 0 }); });
    await landedAll();
    const top = ["top", ...landed(c)];
    act(() => { window.scrollTo({ top: 100_000 }); });
    await landedAll();
    const foot = ["foot", ...landed(c)];
    setNestedPagedProbe(undefined);
    setNestedAheadProbe(undefined);
    setJoinedProbe(undefined);
    view.unmount();
    return { first, keys, ends: [top, foot], handed, slices, joins, waiting };
}

// ── The level stepper (#1847, #1853) ─────────────────────────────────────────

/** A row a canvas holds, as its paging says it. */
type HeldRow = ReturnType<PlanController["getSnapshot"]>["paging"]["rows"][number];

/** The series' titles, as the Plan's root carries them: what the stepper names a level by. */
const TITLES = new Map([["works", "Works"], ["halls", "Halls"], ["lines", "Lines"], ["presses", "Presses"], ["press_steps", "Steps"]]);

/**
 * The names a whole build's stepper gives its levels, worked out here from the rows it holds as the stepper's rule has
 * it (#1853): a parent is a row some row nests under, at the level of how many rows it nests under; each level is named
 * by the title of the one series its parents belong to, and the last by the one series of the rows beneath the deepest
 * parents — by none (`undefined`) where they are several.
 */
function wholeLevelNames(rows: readonly HeldRow[]): (string | undefined)[] {
    const parentOf = new Map(rows.flatMap((row) => (row.parent.type === "some" ? [[row.key, row.parent.value] as const] : [])));
    const depthOf = (key: HeldRow["key"]): number => {
        let depth = 0;
        for (let up = parentOf.get(key); up !== undefined; up = parentOf.get(up)) depth += 1;
        return depth;
    };
    const parents = new Set(parentOf.values());
    let count = 0;
    for (const key of parents) count = Math.max(count, depthOf(key) + 1);
    if (count === 0) return [];
    const series = Array.from({ length: count + 1 }, () => new Set<string>());
    for (const row of rows) {
        const beneath = row.parent.type === "some" && parents.has(row.parent.value) && depthOf(row.parent.value) === count - 1;
        const depth = parents.has(row.key) ? depthOf(row.key) : beneath ? count : undefined;
        if (depth !== undefined) series[depth]!.add(row.id.value.series);
    }
    return series.map((at) => (at.size === 1 ? TITLES.get([...at][0]!) : undefined));
}

/**
 * What a canvas holds once a step's reads have landed, read through its controller: its rows, in order; how many windows
 * still wait to be opened; the rows whose parent it holds in no window of theirs — none, where each window holds its
 * entries whole: no row's depth is then worked out from rows held elsewhere (`underOf`); and the rows main draws, by key.
 */
interface Held {
    readonly step: string;
    readonly rows: readonly HeldRow[];
    readonly waiting: number;
    readonly apart: readonly string[];
    readonly shown: ReadonlySet<string>;
}

/** What reads, into `out`, what a canvas holds after each step, through the controller the probe saw last. */
const holding = (seen: readonly PlanController[], out: Held[]) => (c: HTMLElement, step: string): void => {
    const controller = seen.at(-1)!;
    const paging = controller.getSnapshot().paging;
    const windowOf = (key: HeldRow["key"]) => paging.origin.get(key)?.w;
    const keys = new Set(paging.rows.map((row) => row.key));
    const apart = paging.rows.filter((row) => row.parent.type === "some"
        && (!keys.has(row.parent.value) || windowOf(row.parent.value) !== windowOf(row.key))).map((row) => row.key);
    const shown = new Set([...slot(c, "main")!.querySelectorAll<HTMLElement>("[data-plan-item]")]
        .map((item) => item.getAttribute("data-plan-item") ?? "").filter((item) => item.startsWith("r:")).map((item) => item.slice(2)));
    out.push({ step, rows: paging.rows, waiting: controller.folds().waiting.size, apart, shown });
};

/** The rows a lean canvas holds where the twin, holding every row, shows what it shows: each top row, and each row whose parent shows. */
const standingIn = (twin: Held): string[] => twin.rows.filter((row) => row.parent.type !== "some" || twin.shown.has(row.parent.value)).map((row) => row.key);

/** How many rows the windows were made with in each step, whole or grafted — not what a refill made again of what the cells moved. */
const madeIn = (handed: readonly Handed[], steps: readonly string[]): number[] => steps.map((step) => handed
    .filter((one) => one.step === step && (one.paged.how === "whole" || one.paged.how === "grafted")).reduce((n, one) => n + one.paged.built, 0));

/** The series of the rows the windows handed on in a step held, in the order they first stood. */
const seriesIn = (handed: readonly Handed[], step: string): string[] => [...new Set(handed.filter((one) => one.step === step)
    .flatMap((one) => one.paged.blocks.flatMap((block) => block.rows.flatMap((row) => (row.id.type === "entry" ? [row.id.value.series] : [])))))];

/** Whether a draw shows a row open: its line's `aria-expanded`, or `undefined` where it draws none. */
const openIn = (draw: readonly string[], id: ReturnType<typeof entry>): string | undefined =>
    draw.find((line) => line.startsWith(`r:${keyOf(id)} · `))?.split(" · ")[1];

/** The first window handed on of each offset, in the order they came. */
const firstOfEach = (handed: readonly Handed[]): Handed[] => [...new Map([...handed].reverse().map((one) => [String(one.paged.offset), one] as const)).values()].reverse();

/** What `promise` gives, or — not given within `ms` — a failure saying what was waited on, never a wait for ever. */
async function within<T>(promise: Promise<T>, ms: number, what: () => string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error(what())); }, ms); });
    try {
        return await Promise.race([promise, late]);
    } finally {
        clearTimeout(timer);
    }
}

const sameStanding = equalFor(OptionType(IntegerType));
/** Whether a window was made under so many levels open. */
const madeAt = (one: Handed, levels: bigint): boolean => one.paged.folds !== undefined && sameStanding(one.paged.folds.standing, some(levels));

describe("the level stepper over a lean Plan's windows (#1847)", () => {
    const HALL_0 = entry("halls", hallKey(0));
    const LINE_1_0 = entry("lines", hallKey(1), lineKey(1, 0));
    const LINE_2_1 = entry("lines", hallKey(2), lineKey(2, 1));
    const PRESS_100 = entry("presses", hallKey(1), lineKey(1, 0), pressKey(1, 0, 0));

    test("every hall folded at load, the stepper counts and names its levels as a whole build's rows do; each level up and down, and a row toggled by hand until the next change of level, holds the rows that show and those beneath them as the twin draws them — the walk's depth the page's — a change of level making only the rows that stand", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const seen: PlanController[] = [];
        setPlanControllerProbe((controller) => { seen.push(controller); });
        onTestFinished(() => setPlanControllerProbe(undefined));
        const menus: string[][] = [];
        const script: readonly Step[] = [
            level("open a level", "out"),
            level("open another level", "out"),
            toggle("fold hall 0 by hand", HALL_0),
            toggle("fold line 1.0 by hand", LINE_1_0),
            level("open every level", "out"),
            level("fold a level", "in"),
            toggle("open press 100 by hand", PRESS_100),
            level("fold a level again", "in"),
            level("fold another level", "in"),
            toggle("open line 2.1 by hand", LINE_2_1),
            level("fold a level once more", "in"),
            pickLevel("pick Halls", "Halls", menus),
            pickLevel("pick Presses", "Presses", menus),
        ];
        const steps = ["rest", ...script.map((step) => step.name)];
        const lazyHeld: Held[] = [];
        const twinHeld: Held[] = [];
        const lazy = await run(false, pageOf(), script, "lazy-levels", { each: holding(seen, lazyHeld) });
        lazy.view.unmount();
        const lazyMenus = menus.splice(0);
        const twin = await run(true, pageOf(), script, "twin-levels", { each: holding(seen, twinHeld) });
        twin.view.unmount();
        // At once after each click and once landed, the stepper and main draw the same.
        expect(parted(lazy.draws, twin.draws)).toEqual([]);
        // Every hall folded at load: the stepper, its levels as a whole build's rows count and name them — the twin
        // holds every row.
        expect(wholeLevelNames(twinHeld[0]!.rows)).toEqual(["Halls", "Lines", "Presses", "Steps"]);
        expect(lazyMenus[0]).toEqual(wholeLevelNames(twinHeld[0]!.rows));
        expect(lazy.draws.filter((draw) => !draw[0]!.endsWith(", first commit")).map((draw) => `${draw[0]}: ${draw[1]}`)).toEqual([
            "rest: levels: Halls · in off · out on",
            "open a level: levels: Lines · in on · out on",
            "open another level: levels: Presses · in on · out on",
            "fold hall 0 by hand: levels: Presses · in on · out on",
            "fold line 1.0 by hand: levels: Presses · in on · out on",
            "open every level: levels: Steps · in on · out off",
            "fold a level: levels: Presses · in on · out on",
            "open press 100 by hand: levels: Steps · in on · out off",
            "fold a level again: levels: Presses · in on · out on",
            "fold another level: levels: Lines · in on · out on",
            "open line 2.1 by hand: levels: Presses · in on · out on",
            "fold a level once more: levels: Lines · in on · out on",
            "pick Halls: levels: Halls · in off · out on",
            "pick Presses: levels: Presses · in on · out on",
        ]);
        // A row toggled by hand keeps its toggle until the next change of level, which sets every row by its depth.
        const at = (step: string) => lazy.draws.find((draw) => draw[0] === step)!;
        expect([
            openIn(at("fold hall 0 by hand"), HALL_0), openIn(at("fold line 1.0 by hand"), HALL_0), openIn(at("open every level"), HALL_0),
            openIn(at("open press 100 by hand"), PRESS_100), openIn(at("fold a level again"), PRESS_100),
            openIn(at("open line 2.1 by hand"), LINE_2_1), openIn(at("fold a level once more"), LINE_2_1),
        ]).toEqual(["false", "false", "true", "true", "false", "true", "false"]);
        // At every step, landed: the rows that show and those directly beneath them, as the twin shows them, in its order —
        // whatever the level a row's depth puts it at, on the page as in the walk, a press's steps beneath its landing,
        // which draws no row. No window still waits, and every row's parent stands in its own window.
        expect(lazyHeld.map((one) => `${one.step}: ${one.waiting} waiting, ${one.apart.length} apart`)).toEqual(steps.map((step) => `${step}: 0 waiting, 0 apart`));
        lazyHeld.forEach((one, i) => expect(one.rows.map((row) => row.key), one.step).toEqual(standingIn(twinHeld[i]!)));
        // A level opened from every hall folded makes the halls' lines' presses, no row deeper.
        expect(seriesIn(lazy.handed, "open a level")).toEqual(["halls", "lines", "presses"]);
        // What each step makes, in rows, on three halls three levels deep: of each entry whose rows it moves, none where
        // the rows held hold every row that then shows and those directly beneath them — they are cut to it, the very
        // rows, by the walk's own rule — else the entry's every row. A fold by hand, every level folded, and a press
        // opened over the steps held beneath it make none. Every level opened from Presses makes halls 0 and 1, whose
        // presses' steps a fold by hand left unmade (hall 0 folded, line 1.0 folded), and cuts hall 2's; line 2.1 opened
        // by hand makes hall 2, whose steps Lines left unmade; Presses picked from Halls makes every hall. The twin made
        // every row at load, and nothing since.
        const made = madeIn(lazy.handed, steps);
        expect(steps.map((step, i) => `${step}: ${made[i]}`)).toEqual([
            "rest: 9", "open a level: 27", "open another level: 81", "fold hall 0 by hand: 0", "fold line 1.0 by hand: 0",
            "open every level: 54", "fold a level: 0", "open press 100 by hand: 0", "fold a level again: 0", "fold another level: 0",
            "open line 2.1 by hand: 18", "fold a level once more: 0", "pick Halls: 0", "pick Presses: 81",
        ]);
        expect(madeIn(twin.handed, steps)).toEqual([81, ...script.map(() => 0)]);
    }, 900_000);

    test("a window first read after a level stands is made at that level, its rows arriving by their depth: read once, and no window held made again for it; as the twin draws it", async () => {
        onTestFinished(emulateWindowScroll());
        // A view a few halls tall: the windows at the foot are not read at rest.
        pageHeight(240);
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const seen: PlanController[] = [];
        setPlanControllerProbe((controller) => { seen.push(controller); });
        onTestFinished(() => setPlanControllerProbe(undefined));
        const script: readonly Step[] = [
            level("open a level", "out"),
            {
                name: "scroll to the foot",
                // The level stands: every window it opened has landed.
                prepare: async () => {
                    for (let tasks = 0; tasks < 400 && seen.at(-1)!.folds().waiting.size > 0; tasks++) await task();
                    await landedAll();
                },
                act: toTheFoot,
            },
        ];
        window.scrollTo({ top: 0 });
        const lazy = await run(false, pageOf({ many: true, entries: 4 }), script, "lazy-after-level");
        lazy.view.unmount();
        window.scrollTo({ top: 0 });
        const twin = await run(true, pageOf({ many: true, entries: 4 }), script, "twin-after-level");
        twin.view.unmount();
        // Once each step's reads have landed, the same, row for row. In the click's first commit the stepper says the
        // same; its rows past the view are left out: the frame draws every row it holds — under 400 of them — and a level
        // opened, as Expand all does, makes at once only the entries the view shows, the lines of a hall past it drawn
        // until its turn without the presses beneath them (the frame's tests hold what the view shows in the click).
        const settled = (draws: readonly (readonly string[])[]) => draws.map((draw) => (draw[0]!.endsWith(", first commit") ? draw.slice(0, 2) : draw));
        expect(parted(settled(lazy.draws), settled(twin.draws))).toEqual([]);
        const scrolled = lazy.handed.filter((one) => one.step === "scroll to the foot");
        const before = new Set(lazy.handed.filter((one) => one.step !== "scroll to the foot").map((one) => String(one.paged.offset)));
        const fresh = scrolled.filter((one) => !before.has(String(one.paged.offset)));
        // The windows the view reached only once the level stood: each made whole at once, under one level open, as the
        // seam's `lazy` makes it whole — and made once.
        expect(fresh.length).toBeGreaterThan(0);
        expect(firstOfEach(fresh).map((one) => `${one.paged.offset}: ${one.paged.how}, at 1 ${madeAt(one, 1n)}, ${one.whole}`))
            .toEqual(firstOfEach(fresh).map((one) => `${one.paged.offset}: whole, at 1 true, true`));
        const made = (one: Handed) => one.paged.how === "whole" || one.paged.how === "grafted";
        expect(firstOfEach(fresh).map((one) => `${one.paged.offset}: ${fresh.filter((other) => String(other.paged.offset) === String(one.paged.offset) && made(other)).length}`))
            .toEqual(firstOfEach(fresh).map((one) => `${one.paged.offset}: 1`));
        // Nothing else: no window held before made again as the view reached the foot.
        expect(scrolled.filter((one) => before.has(String(one.paged.offset)) && made(one)).map((one) => `${one.paged.offset} ${one.paged.how}`)).toEqual([]);
        // The last hall, in a window read at the foot: open by its depth, its lines folded by theirs.
        const foot = lazy.draws.at(-1)!;
        expect([openIn(foot, entry("halls", hallKey(9))), openIn(foot, entry("lines", hallKey(9), lineKey(9, 0)))]).toEqual(["true", "false"]);
    }, 900_000);

    test("Expand all picked from the stepper's menu with the view on rows not read yet, their reads held: the stepper says every level open while the windows wait; the windows read after it made at it; the end the twin's, row for row", async () => {
        onTestFinished(emulateWindowScroll());
        pageHeight(240);
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const seen: PlanController[] = [];
        setPlanControllerProbe((controller) => { seen.push(controller); });
        onTestFinished(() => setPlanControllerProbe(undefined));
        const flow = async (twin: boolean, storageKey: string) => {
            setNestedEveryRow(twin);
            onTestFinished(() => setNestedEveryRow(false));
            const handed: PlanNestedPaged[] = [];
            setNestedPagedProbe((paged) => { handed.push(paged); });
            onTestFinished(() => setNestedPagedProbe(undefined));
            window.scrollTo({ top: 0 });
            const view = await h.mount(pageOf({ many: true, entries: 4 }), { storageKey });
            const c = view.container;
            await waitFor(() => expect(c.querySelectorAll("[data-plan-group]").length).toBeGreaterThan(0), { timeout: 120_000 });
            await landedAll();
            const controller = seen.at(-1)!;
            const held = new Set(controller.getSnapshot().paging.rows.flatMap((row) => { const w = controller.getSnapshot().paging.origin.get(row.key)?.w; return w === undefined ? [] : [w]; }));
            // Every read of the record held — a nested Plan's window is read by its index's key searches, runs and rows,
            // never a page of it — and the view taken to the rows past those held: it shows rows not read yet.
            const reads = h.e3.hold((request) => request.dataset === "records.lazy_halls_many");
            const asked = h.requests().length;
            act(() => { toTheUnread(c); });
            await scrollStopped();
            await within(reads.holding, 30_000, () => `no read past the windows held was held; asked since the scroll: ${h.requests().slice(asked)
                .map((request) => `${request.kind} ${request.dataset ?? request.record ?? request.path}`).join(", ")}`);
            const expand = pickLevel("expand all", "Steps");
            await expand.prepare!(c);
            act(() => { expand.act(c); });
            await expand.after!();
            const click = { stepper: stepperOf(c), open: controller.openLevels(), waiting: controller.folds().waiting.size > 0 };
            const from = handed.length;
            act(() => { reads.release(); });
            for (let tasks = 0; tasks < 400 && controller.folds().waiting.size > 0; tasks++) await task();
            await landedAll();
            const keys = controller.getSnapshot().paging.rows.map((row) => row.key);
            view.unmount();
            setNestedPagedProbe(undefined);
            // The windows the reads held, as each was first handed on once they came.
            const fresh = [...new Map(handed.slice(from).filter((paged) => !held.has(Math.floor(Number(paged.offset) / 4)))
                .reverse().map((paged) => [String(paged.offset), paged] as const)).values()].reverse();
            return { click, keys, fresh };
        };
        const lazy = await flow(false, "lazy-unread");
        const twin = await flow(true, "twin-unread");
        expect(lazy.click).toEqual({ stepper: "levels: Steps · in on · out off", open: 3, waiting: true });
        // The windows read once their reads were let go: each made whole under every level open, at once.
        expect(lazy.fresh.length).toBeGreaterThan(0);
        expect(lazy.fresh.map((paged) => `${paged.offset}: ${paged.how}, every level ${paged.folds !== undefined && sameStanding(paged.folds.standing, some(NESTED_EVERY_LEVEL))}`))
            .toEqual(lazy.fresh.map((paged) => `${paged.offset}: whole, every level true`));
        expect(lazy.keys).toEqual(twin.keys);
    }, 900_000);

    test("one level of three left standing, the view moved to the foot onto rows not read yet, their reads held, every window read gone from residency: the stepper says what it said for as long as the reads are held, as the twin's does; let go, the windows land at that level and it says it still; the end the twin's, row for row", async () => {
        onTestFinished(emulateWindowScroll());
        // A view a few halls tall: ten windows of four halls, those at the foot not read at rest.
        pageHeight(240);
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const seen: PlanController[] = [];
        setPlanControllerProbe((controller) => { seen.push(controller); });
        onTestFinished(() => setPlanControllerProbe(undefined));
        const flow = async (twin: boolean, storageKey: string) => {
            setNestedEveryRow(twin);
            onTestFinished(() => setNestedEveryRow(false));
            const handed: Handed[] = [];
            let now = "rest";
            setNestedPagedProbe((paged) => {
                const whole = expectedOf(paged);
                handed.push({ step: now, paged, whole: whole === undefined ? undefined : blocksEqual(paged.blocks as never, whole as never) });
            });
            onTestFinished(() => setNestedPagedProbe(undefined));
            window.scrollTo({ top: 0 });
            const view = await h.mount(pageOf({ many: true, entries: 4 }), { storageKey });
            const c = view.container;
            await waitFor(() => expect(c.querySelectorAll("[data-plan-group]").length).toBeGreaterThan(0), { timeout: 120_000 });
            await landedAll();
            const controller = seen.at(-1)!;
            // Open a level from every hall folded: the halls open, their lines folded — one level of three — and it stands
            // once every window it opened has landed.
            now = "open a level";
            act(() => { fireEvent.click(levelButtonOf(c, "out")); });
            for (let tasks = 0; tasks < 400 && controller.folds().waiting.size > 0; tasks++) await task();
            await landedAll();
            const said = () => `${stepperOf(c)} · ${controller.openLevels()} open`;
            const before = said();
            const read = new Set(controller.getSnapshot().paging.rows.flatMap((row) => { const w = controller.getSnapshot().paging.origin.get(row.key)?.w; return w === undefined ? [] : [w]; }));
            // Every read of the record held, and the view taken to the foot: the rows there not read yet.
            now = "away";
            const reads = h.e3.hold((request) => request.dataset === "records.lazy_halls_many");
            const asked = h.requests().length;
            act(() => { toTheFoot(c); });
            const away = [said()];
            await scrollStopped();
            away.push(said());
            await within(reads.holding, 30_000, () => `no read at the foot was held; asked since the scroll: ${h.requests().slice(asked)
                .map((request) => `${request.kind} ${request.dataset ?? request.record ?? request.path}`).join(", ")}`);
            away.push(said());
            for (let tasks = 0; tasks < 5; tasks++) await task();
            await scrollStopped();
            away.push(said());
            // What the canvas holds with the reads still held: no row of a window read, nor of any other.
            const heldAway = controller.getSnapshot().paging.rows.length;
            // Let go: the windows at the foot land.
            now = "landed";
            act(() => { reads.release(); });
            for (let tasks = 0; tasks < 400 && controller.folds().waiting.size > 0; tasks++) await task();
            await landedAll();
            const after = said();
            const end = landed(c);
            const landedAt = controller.getSnapshot().paging.rows.flatMap((row) => { const w = controller.getSnapshot().paging.origin.get(row.key)?.w; return w === undefined ? [] : [w]; });
            view.unmount();
            setNestedPagedProbe(undefined);
            // The windows the reads held, as each was first handed on once they came.
            const fresh = firstOfEach(handed.filter((one) => one.step === "landed" && !read.has(Math.floor(Number(one.paged.offset) / 4))));
            return { before, away, heldAway, read, after, end, landedAt, fresh };
        };
        const lazy = await flow(false, "lazy-level-away");
        // The record at a revision of its own for the twin — one press's capacity, which nothing here draws, moved — so
        // that what the lean run read at the foot is no answer to the twin's reads there, which the hold holds too.
        const works = halls(MANY_HALLS);
        const hall = works.get(hallKey(0))!;
        const line = hall.lines.get(lineKey(0, 0))!;
        const press = line.rows.get(pressKey(0, 0, 0))!;
        const rows = new Map(line.rows).set(pressKey(0, 0, 0), { ...press, capacity: 999 });
        const lines = new Map(hall.lines).set(lineKey(0, 0), { ...line, rows: rows as never });
        await h.patch(lazyHallsMany, new Map(works).set(hallKey(0), { ...hall, lines: lines as never }) as never);
        const twin = await flow(true, "twin-level-away");
        // The record as it was.
        await h.patch(lazyHallsMany, halls(MANY_HALLS));
        // One level open of three: Fold a level and Open a level both on.
        expect(lazy.before).toBe("levels: Lines · in on · out on · 1 open");
        // The windows read were the top's, and with the reads held at the foot none of them, nor any other, is resident.
        expect(lazy.read.size).toBeGreaterThan(0);
        expect([lazy.heldAway, twin.heldAway]).toEqual([0, 0]);
        // For as long as the reads are held, the stepper says what it said — as the twin's says it.
        expect(lazy.away).toEqual(lazy.away.map(() => lazy.before));
        expect(twin.before).toBe(lazy.before);
        expect(twin.away).toEqual(lazy.away);
        // Let go: the windows at the foot, none of them read before, land made whole at the level standing — and it says it.
        expect(lazy.fresh.length).toBeGreaterThan(0);
        expect(lazy.fresh.map((one) => `${one.paged.offset}: ${one.paged.how}, at 1 ${madeAt(one, 1n)}`))
            .toEqual(lazy.fresh.map((one) => `${one.paged.offset}: whole, at 1 true`));
        expect([...new Set(lazy.landedAt)].some((w) => !lazy.read.has(w))).toBe(true);
        expect(lazy.after).toBe(lazy.before);
        expect(twin.after).toBe(lazy.before);
        // The end the twin's, row for row: what main draws once every read has landed.
        expect(parted([lazy.end], [twin.end])).toEqual([]);
    }, 900_000);

    test("two levels opened at once with the view off the rows' top, the windows they open first overrunning the row budget: every window held is kept until it is made, so the rows' height once it ends is the twin's — never a window's height drawn from the rows it was made with under every hall folded, which hold no press — and then the budget trims as the twin's does", async () => {
        onTestFinished(emulateWindowScroll());
        // A page as tall as every hall folded, so every window is read at rest; then a view a few halls tall.
        let viewPx = 10_000;
        const saved = Object.getOwnPropertyDescriptor(window, "innerHeight");
        Object.defineProperty(window, "innerHeight", { configurable: true, get: () => viewPx });
        onTestFinished(() => {
            if (saved !== undefined) Object.defineProperty(window, "innerHeight", saved);
            else delete (window as { innerHeight?: number }).innerHeight;
        });
        // A row budget every hall folded keeps within, and the presses of the halls two levels open overrun.
        setPagingPolicy({ behind: 0, ahead: 0, rebaseGap: 3, maxRows: 60, evictTo: 0.75 });
        onTestFinished(() => setPagingPolicy(undefined));
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const seen: PlanController[] = [];
        setPlanControllerProbe((controller) => { seen.push(controller); });
        onTestFinished(() => setPlanControllerProbe(undefined));
        const windowsHeld = (controller: PlanController) => {
            const p = controller.getSnapshot().paging;
            return new Set(p.rows.flatMap((row) => { const w = p.origin.get(row.key)?.w; return w === undefined ? [] : [w]; }));
        };
        const flow = async (twin: boolean, storageKey: string) => {
            setNestedEveryRow(twin);
            onTestFinished(() => setNestedEveryRow(false));
            viewPx = 10_000;
            window.scrollTo({ top: 0 });
            const view = await h.mount(pageOf({ many: true, entries: 4 }), { storageKey });
            const c = view.container;
            await waitFor(() => expect(c.querySelectorAll("[data-plan-group]").length).toBeGreaterThan(0), { timeout: 120_000 });
            await landedAll();
            const controller = seen.at(-1)!;
            const atRest = windowsHeld(controller).size;
            // A view a few halls tall, a few halls down: the levels keep their place by the hall at the view's top. Presses
            // picked from the menu, two levels down — rows no window made under every hall folded holds: a window's height
            // drawn from the rows it held then lacks them.
            viewPx = 240;
            act(() => { window.scrollTo({ top: 120 }); });
            await landedAll();
            const presses = pickLevel("pick Presses", "Presses");
            await presses.prepare!(c);
            const held = windowsHeld(controller);
            // Each window held as the levels are picked that the driver lets go while the opening runs.
            const letGo = new Set<number>();
            const look = () => { const now = windowsHeld(controller); for (const w of held) if (!now.has(w)) letGo.add(w); };
            act(() => { presses.act(c); });
            await presses.after!();
            look();
            for (let tasks = 0; tasks < 400 && controller.folds().waiting.size > 0; tasks++) {
                await task();
                if (controller.folds().waiting.size > 0) look();
            }
            await landedAll();
            const extent = Number(slot(c, "main")!.querySelector("[data-virtual-extent]")!.getAttribute("data-virtual-extent"));
            const waiting = controller.folds().waiting.size;
            const stepper = stepperOf(c);
            // The view taken to the foot: the budget trims the windows at the top behind it.
            act(() => { toTheFoot(c); });
            await landedAll();
            const foot = [...windowsHeld(controller)].sort((a, b) => a - b);
            view.unmount();
            return { atRest, extent, foot, waiting, stepper, letGo: [...letGo].sort((a, b) => a - b) };
        };
        const lazy = await flow(false, "lazy-level-budget");
        const twin = await flow(true, "twin-level-budget");
        // Every window read at rest, every hall folded within the budget.
        expect([lazy.atRest, twin.atRest]).toEqual([10, 10]);
        expect(lazy.stepper).toBe("levels: Presses · in on · out on");
        expect(lazy.waiting).toBe(0);
        // No window held as the levels were picked let go before the opening made it.
        expect(lazy.letGo).toEqual([]);
        // The rows' height once the opening ends: the twin's, whose windows held every row from the first.
        expect(lazy.extent).toBe(twin.extent);
        // The budget trims again once it ends, as the twin's does: at the foot, the windows at the top are let go.
        expect([lazy.foot.includes(0), lazy.foot.length < 10]).toEqual([false, true]);
        expect([twin.foot.includes(0), twin.foot.length < 10]).toEqual([false, true]);
    }, 900_000);

    test("while windows wait to be opened: a level opened, another, one folded, Expand all picked and a data commit heard, the stepper right at each click; unmounted while a level opens, nothing made after; the end the twin's, row for row", async () => {
        onTestFinished(emulateWindowScroll());
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        setAheadRows(1);
        onTestFinished(() => setAheadRows(undefined));
        const seen: PlanController[] = [];
        setPlanControllerProbe((controller) => { seen.push(controller); });
        onTestFinished(() => setPlanControllerProbe(undefined));
        const ADDED = hallKey(MANY_HALLS);
        const flow = async (twin: boolean, storageKey: string) => {
            setNestedEveryRow(twin);
            onTestFinished(() => setNestedEveryRow(false));
            const wrong: string[] = [];
            // Whether each window holding the hall another session adds was still waiting as it was handed on.
            const heard: boolean[] = [];
            let handed = 0;
            setNestedPagedProbe((paged) => {
                handed += 1;
                if (paged.folds !== undefined) {
                    const expected = expectedOf(paged);
                    if (expected === undefined || !blocksEqual(paged.blocks as never, expected as never)) wrong.push(`${paged.how} ${paged.offset}`);
                }
                if (paged.blocks.some((block) => block.rows.some((row) => { const of = entryOf(row); return of !== undefined && sameEntry(of, ADDED); }))) heard.push(paged.waiting);
            });
            onTestFinished(() => setNestedPagedProbe(undefined));
            let slices = 0;
            setNestedAheadProbe(() => { slices += 1; });
            onTestFinished(() => setNestedAheadProbe(undefined));
            window.scrollTo({ top: 0 });
            const view = await h.mount(pageOf({ many: true, entries: ENTRIES }), { storageKey });
            const c = view.container;
            await waitFor(() => expect(c.querySelectorAll("[data-plan-group]").length).toBeGreaterThan(0), { timeout: 120_000 });
            await landedAll();
            const controller = seen.at(-1)!;
            const said: string[] = [];
            const say = (what: string) => { said.push(`${what}: ${stepperOf(c)}, ${controller.folds().waiting.size > 0 ? "waiting" : "none waiting"}`); };
            const press = (way: "in" | "out") => { act(() => { fireEvent.click(levelButtonOf(c, way)); }); };
            const pick = async (label: string) => {
                const step = pickLevel(label, label);
                await step.prepare!(c);
                act(() => { step.act(c); });
                await step.after!();
            };
            say("rest");
            press("out");
            say("open a level");
            await task();
            press("out");
            say("open another level");
            await task();
            press("in");
            say("fold a level");
            press("out");
            say("open it again");
            await task();
            await pick("Steps");
            say("expand all");
            // Another session adds a hall, which the page hears while the windows wait: its own polls parked meanwhile.
            const polls = h.e3.hold((request) => request.kind === "status");
            await patchRecord(h.e3, h.workspace, lazyHallsMany, halls(MANY_HALLS + 1));
            await act(async () => { polls.release(); });
            await h.poll();
            for (let tasks = 0; tasks < 400 && controller.folds().waiting.size > 0; tasks++) await task();
            await landedAll();
            say("landed");
            const keys = controller.getSnapshot().paging.rows.map((row) => row.key);
            // Collapse all, then a level opened, and unmounted while it opens: nothing made or handed on after.
            await pick("Halls");
            press("out");
            say("open a level, then unmount");
            const made = { slices, handed };
            view.unmount();
            for (let i = 0; i < 5; i++) await task();
            return { said, keys, wrong, heard, made, after: { slices, handed } };
        };
        const lazy = await flow(false, "lazy-level-opening");
        // The record as it was, for the twin.
        await h.patch(lazyHallsMany, halls(MANY_HALLS));
        const twin = await flow(true, "twin-level-opening");
        // A level folded while they wait opens them anew, as any change of level does: the entries whose rows held cut
        // to it at once, and those still as the windows were made at load — their lines' presses never made — waiting to
        // be made ahead.
        expect(lazy.said).toEqual([
            "rest: levels: Halls · in off · out on, none waiting",
            "open a level: levels: Lines · in on · out on, waiting",
            "open another level: levels: Presses · in on · out on, waiting",
            "fold a level: levels: Lines · in on · out on, waiting",
            "open it again: levels: Presses · in on · out on, waiting",
            "expand all: levels: Steps · in on · out off, waiting",
            "landed: levels: Steps · in on · out off, none waiting",
            "open a level, then unmount: levels: Lines · in on · out on, waiting",
        ]);
        // The commit heard while the window holding the added hall still waited.
        expect(lazy.heard).toContain(true);
        expect(lazy.wrong).toEqual([]);
        expect(lazy.keys).toEqual(twin.keys);
        expect(lazy.keys.some((key) => key.includes(ADDED))).toBe(true);
        expect(lazy.after).toEqual(lazy.made);
    }, 900_000);

    test("a number of open levels restored from storage: the first windows read are made at that level, and drawn at it, as the twin's are", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const leave: readonly Step[] = [level("open a level", "out"), level("open another level", "out")];
        const restored = async (twin: boolean, key: string) => {
            const left = await run(twin, pageOf(), leave, key);
            left.view.unmount();
            const back = await run(twin, pageOf(), [], key);
            back.view.unmount();
            return back;
        };
        const lazy = await restored(false, "lazy-level-restored");
        const twin = await restored(true, "twin-level-restored");
        expect(parted(lazy.draws, twin.draws)).toEqual([]);
        expect(lazy.draws[0]![1]).toBe("levels: Presses · in on · out on");
        // Each window made at two levels open from its first read: none made at another level first.
        expect(lazy.handed.length).toBeGreaterThan(0);
        expect(lazy.handed.filter((one) => !madeAt(one, 2n)).map((one) => `${one.paged.how} ${one.paged.offset}`)).toEqual([]);
        expect(firstOfEach(lazy.handed).map((one) => one.paged.how)).toEqual(firstOfEach(lazy.handed).map(() => "whole"));
        expect(madeIn(lazy.handed, ["rest"])).toEqual([81]);
    }, 900_000);

    test("a hall another session adds under a level left standing draws open from its first frame, by its depth — never folded first, as it declares — as in the twin", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const added = entry("halls", hallKey(HALLS));
        const item = `r:${keyOf(added)}`;
        // Every frame's word on the added hall's `aria-expanded`: as its item is added, and each change of it, from what.
        const watching: { observer?: MutationObserver; seen: string[] } = { seen: [] };
        onTestFinished(() => watching.observer?.disconnect());
        const watch = (c: HTMLElement) => {
            watching.observer?.disconnect();
            watching.observer = new MutationObserver((records) => {
                for (const record of records) {
                    if (record.type === "attributes" && record.target instanceof HTMLElement && record.target.getAttribute("data-plan-item") === item) {
                        watching.seen.push(`${record.oldValue ?? ""} to ${record.target.getAttribute("aria-expanded") ?? ""}`);
                    }
                    for (const node of record.addedNodes) {
                        if (!(node instanceof HTMLElement)) continue;
                        for (const one of [node, ...node.querySelectorAll<HTMLElement>("[data-plan-item]")]) {
                            if (one.getAttribute("data-plan-item") === item) watching.seen.push(`added ${one.getAttribute("aria-expanded") ?? ""}`);
                        }
                    }
                }
            });
            watching.observer.observe(slot(c, "main")!, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-expanded"], attributeOldValue: true });
        };
        const script: readonly Step[] = [
            level("open a level", "out"),
            {
                name: "another session adds a hall",
                prepare: async (c) => { watch(c); },
                act: () => undefined,
                after: async () => { await h.patch(lazyHalls, halls(HALLS + 1)); },
            },
        ];
        const lazy = await run(false, pageOf(), script, "lazy-added");
        watching.observer?.disconnect();
        const lazySeen = watching.seen.splice(0);
        lazy.view.unmount();
        // The record as it was, for the twin.
        await h.patch(lazyHalls, halls());
        const twin = await run(true, pageOf(), script, "twin-added");
        watching.observer?.disconnect();
        const twinSeen = watching.seen.splice(0);
        twin.view.unmount();
        expect(parted(lazy.draws, twin.draws)).toEqual([]);
        expect(openIn(lazy.draws.at(-1)!, added)).toBe("true");
        // From the frame it is first drawn in, open: no frame draws it folded, as the hall declares it.
        expect(lazySeen.length).toBeGreaterThan(0);
        expect(lazySeen.filter((one) => one.includes("false"))).toEqual([]);
        expect(twinSeen.filter((one) => one.includes("false"))).toEqual([]);
    }, 900_000);

    test("a level the series allow that no row fills — no press holding a step: the stepper counts and names it, as the series nest; every level open, it says so, Open a level off — never a press that opens nothing — and a level folded and opened again; as the twin draws it", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const menus: string[][] = [];
        const script: readonly Step[] = [
            pickLevel("pick Steps", "Steps", menus),
            level("fold a level", "in"),
            level("open a level", "out"),
        ];
        const lazy = await run(false, pageOf({ bare: true }), script, "lazy-bare");
        lazy.view.unmount();
        const lazyMenus = menus.splice(0);
        const twin = await run(true, pageOf({ bare: true }), script, "twin-bare");
        twin.view.unmount();
        expect(parted(lazy.draws, twin.draws)).toEqual([]);
        expect(lazyMenus[0]).toEqual(["Halls", "Lines", "Presses", "Steps"]);
        // Every press open, no row beneath any: every level open, as Expand all left it — the chip at Steps, Open a level
        // off. A level folded stands at the presses — no row beneath one to fold — and opened again is Expand all.
        expect(lazy.draws.filter((draw) => !draw[0]!.endsWith(", first commit")).map((draw) => `${draw[0]}: ${draw[1]}`)).toEqual([
            "rest: levels: Halls · in off · out on",
            "pick Steps: levels: Steps · in on · out off",
            "fold a level: levels: Presses · in on · out on",
            "open a level: levels: Steps · in on · out off",
        ]);
    }, 900_000);

    test("a Plan whose halls stand under a section's header keeps `lazy` enabled and counts all 5 levels including the section header", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const handed: PlanNestedPaged[] = [];
        setNestedPagedProbe((paged) => { handed.push(paged); });
        onTestFinished(() => setNestedPagedProbe(undefined));
        const { container: c } = await h.mount(pageOf({ section: true }), { storageKey: "section-levels" });
        await waitFor(() => expect(c.querySelectorAll("[data-plan-group]").length).toBeGreaterThan(0), { timeout: 120_000 });
        await landedAll();
        expect(handed.length).toBeGreaterThan(0);
        expect(handed.every((paged) => paged.seam.lazy.type === "some")).toBe(true);
        expect(await levelLabels(c)).toEqual(["Works", "Halls", "Lines", "Presses", "Steps"]);
    }, 900_000);
});

// ── A fold over the rows held (#1847) ────────────────────────────────────────

/** Each block's rows of some entries alone. */
const ofEntries = (blocks: readonly PlanWireBlock[], entries: readonly string[]): PlanWireBlock[] => blocks.map((block) => ({
    ...block, rows: block.rows.filter((row) => { const of = entryOf(row); return of !== undefined && entries.some((one) => sameEntry(one, of)); }),
}));

/** Whether the rows of some blocks are rows others held: in each block, the very objects, in their order — none made. */
function rowsKept(before: readonly PlanWireBlock[], after: readonly PlanWireBlock[]): boolean {
    return before.length === after.length && after.every((block, b) => {
        const was = before[b]!.rows;
        let at = 0;
        return block.rows.every((row) => {
            while (at < was.length && !Object.is(was[at], row)) at += 1;
            return at++ < was.length;
        });
    });
}

/** The entries some blocks hold, by their keys, in East's order. */
const entriesIn = (blocks: readonly PlanWireBlock[]): string[] => sortedKeys([...new Set(blocks.flatMap((block) => block.rows
    .flatMap((row) => { const of = entryOf(row); return of === undefined ? [] : [of]; })))]);

/** A window a step handed on first, and the last one the steps before it handed on at its offset: none where the step read it first. */
interface StepWindow { readonly one: Handed; readonly before: Handed | undefined }

/** Each window a step handed on first, by its offset, beside the last one handed on there before the step. */
function stepWindows(handed: readonly Handed[], step: string): StepWindow[] {
    const from = handed.findIndex((one) => one.step === step);
    const earlier = from < 0 ? [] : handed.slice(0, from).reverse();
    return firstOfEach(handed.filter((one) => one.step === step))
        .sort((a, b) => Number(a.paged.offset) - Number(b.paged.offset))
        .map((one) => ({ one, before: earlier.find((was) => String(was.paged.offset) === String(one.paged.offset)) }));
}

/**
 * How a step handed a window on first: how, how many rows the walk made for it, the entries it made and those it cut,
 * whether it still waits to be opened, and whether the rows of the entries cut are the very rows held before the step.
 */
const saidOf = ({ one, before }: StepWindow): string => {
    const { paged } = one;
    const kept = before !== undefined && rowsKept(ofEntries(before.paged.blocks, paged.cut), ofEntries(paged.blocks, paged.cut));
    return `${paged.offset}: ${paged.how}, built ${paged.built}, made [${sortedKeys(paged.made).join(" ")}], cut [${sortedKeys(paged.cut).join(" ")}]`
        + `, ${paged.waiting ? "waiting" : "landed"}, kept ${kept}`;
};

/** What {@link saidOf} says of a window every entry of which a fold cut from the rows it held: none made, none waiting. */
const allCut = ({ one, before }: StepWindow): string =>
    `${one.paged.offset}: cut, built 0, made [], cut [${before === undefined ? "" : entriesIn(before.paged.blocks).join(" ")}], landed, kept true`;

/** The windows handed on after rest that are not what the seam's `lazy` makes of them ({@link expectedOf}), by step. */
const notWhole = (handed: readonly Handed[]): string[] =>
    handed.filter((one) => one.step !== "rest" && one.whole !== true).map((one) => `${one.step}: ${one.paged.how} ${one.paged.offset}`);

const sameRowId = equalFor(Plan.Types.RowId);

/** Some entries' rows made ahead, by the step they were made in. */
interface Sliced { readonly step: string; readonly ahead: PlanNestedAhead }

/**
 * How many times the walk made each entry's rows in the steps named, by its key: every entry of a window it made whole,
 * the entries it made into a window — never those made ahead and taken — and each slice's made ahead.
 */
function makings(handed: readonly Handed[], slices: readonly Sliced[], steps: ReadonlySet<string>): Map<string, number> {
    const out = new Map<string, number>();
    const add = (entry: string) => { out.set(entry, (out.get(entry) ?? 0) + 1); };
    for (const one of handed) {
        if (!steps.has(one.step)) continue;
        if (one.paged.how === "whole") entriesIn(one.paged.blocks).forEach(add);
        else one.paged.made.forEach(add);
    }
    for (const one of slices) if (steps.has(one.step)) one.ahead.entries.forEach(add);
    return out;
}

/** A click of a script run while the windows wait to be opened: made at once, then the page's tasks let run as many times as said. */
interface Click { readonly name: string; readonly act: (c: HTMLElement) => Promise<void>; readonly tasks: number }
/** Fold a level or Open a level pressed, a click of its own. */
const clickLevel = (name: string, way: "in" | "out", tasks: number): Click => ({
    name, tasks, act: async (c) => { act(() => { fireEvent.click(levelButtonOf(c, way)); }); },
});
/** Expand all pressed, a click of its own. */
const clickExpand = (tasks: number): Click => ({ name: "expand all", tasks, act: (c) => pressFoldAll(c, "expand all") });

/**
 * Clicks on the works of {@link MANY_HALLS} halls, sixteen a window, at rest at the page's top in a view of jsdom's own
 * height, rows made ahead a hall a slice: each window handed on and each slice made ahead, by the click — `later` once
 * the last click's tasks have run; what each click handed on in its own task, and what the stepper said then; the page's
 * tasks run until no window waits; and once every read has landed, every row the canvas holds, by its key, and what the
 * view draws at the top and at the foot.
 */
async function clicked(twin: boolean, storageKey: string, clicks: readonly Click[]) {
    setNestedEveryRow(twin);
    onTestFinished(() => setNestedEveryRow(false));
    setAheadRows(1);
    onTestFinished(() => setAheadRows(undefined));
    const seen: PlanController[] = [];
    setPlanControllerProbe((controller) => { seen.push(controller); });
    onTestFinished(() => setPlanControllerProbe(undefined));
    let step = "rest";
    const handed: Handed[] = [];
    setNestedPagedProbe((paged) => {
        const whole = expectedOf(paged);
        handed.push({ step, paged, whole: whole === undefined ? undefined : blocksEqual(paged.blocks as never, whole as never) });
    });
    onTestFinished(() => setNestedPagedProbe(undefined));
    const slices: Sliced[] = [];
    setNestedAheadProbe((ahead) => { slices.push({ step, ahead }); });
    onTestFinished(() => setNestedAheadProbe(undefined));
    window.scrollTo({ top: 0 });
    const view = await h.mount(pageOf({ many: true, entries: ENTRIES }), { storageKey });
    const c = view.container;
    await waitFor(() => expect(c.querySelectorAll("[data-plan-group]").length).toBeGreaterThan(0), { timeout: 120_000 });
    await landedAll();
    const controller = seen.at(-1)!;
    const inClick = new Map<string, { readonly handed: readonly Handed[]; readonly stepper: string }>();
    for (const click of clicks) {
        step = click.name;
        const from = handed.length;
        await click.act(c);
        inClick.set(click.name, { handed: handed.slice(from), stepper: stepperOf(c) });
        for (let i = 0; i < click.tasks; i++) await task();
    }
    step = "later";
    for (let tasks = 0; tasks < 400 && controller.folds().waiting.size > 0; tasks++) await task();
    const waiting = controller.folds().waiting.size;
    await landedAll();
    const keys = controller.getSnapshot().paging.rows.map((row) => row.key);
    act(() => { window.scrollTo({ top: 0 }); });
    await landedAll();
    const top = ["top", ...landed(c)];
    act(() => { window.scrollTo({ top: 100_000 }); });
    await landedAll();
    const foot = ["foot", ...landed(c)];
    setNestedPagedProbe(undefined);
    setNestedAheadProbe(undefined);
    view.unmount();
    return { handed, slices, inClick, waiting, keys, ends: [top, foot] };
}

/** The last window a click handed on at each offset. */
const lastInClick = (handed: readonly Handed[]): Handed[] => [...new Map(handed.map((one) => [String(one.paged.offset), one] as const)).values()];

describe("a fold over a lean Plan's rows held (#1847)", () => {
    const HALL_0 = entry("halls", hallKey(0));
    const HALL_1 = entry("halls", hallKey(1));

    test("every level open over three windows, then a level folded at a time down to none: each fold cuts every window from the rows it holds — the very rows, none made — in its click, as the twin draws it at once and once landed", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const script: readonly Step[] = [
            pickLevel("open every level", "Steps"),
            level("fold a level", "in"),
            level("fold another level", "in"),
            level("fold the last level", "in"),
        ];
        const lazy = await run(false, pageOf({ entries: 1 }), script, "lazy-fold-down");
        lazy.view.unmount();
        const twin = await run(true, pageOf({ entries: 1 }), script, "twin-fold-down");
        twin.view.unmount();
        expect(parted(lazy.draws, twin.draws)).toEqual([]);
        expect(lazy.draws.filter((draw) => !draw[0]!.endsWith(", first commit")).map((draw) => `${draw[0]}: ${draw[1]}`)).toEqual([
            "rest: levels: Halls · in off · out on",
            "open every level: levels: Steps · in on · out off",
            "fold a level: levels: Presses · in on · out on",
            "fold another level: levels: Lines · in on · out on",
            "fold the last level: levels: Halls · in off · out on",
        ]);
        // Each fold: a hall a window, each cut from the rows it held in the click, landed at once.
        const folds = ["fold a level", "fold another level", "fold the last level"];
        for (const step of folds) {
            expect(stepWindows(lazy.handed, step).map(saidOf), step)
                .toEqual([0, 1, 2].map((w) => `${w}: cut, built 0, made [], cut [${hallKey(w)}], landed, kept true`));
        }
        expect(madeIn(lazy.handed, folds)).toEqual([0, 0, 0]);
        expect(notWhole(lazy.handed)).toEqual([]);
    }, 900_000);

    test("a hall folded by hand under every level open, then a level folded, which clears the toggle: that hall's entry made under it, every other entry cut, as the twin draws it", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const script: readonly Step[] = [
            pickLevel("open every level", "Steps"),
            toggle("fold hall 0 by hand", HALL_0),
            level("fold a level", "in"),
        ];
        const lazy = await run(false, pageOf(), script, "lazy-hand-then-level");
        lazy.view.unmount();
        const twin = await run(true, pageOf(), script, "twin-hand-then-level");
        twin.view.unmount();
        expect(parted(lazy.draws, twin.draws)).toEqual([]);
        // The fold by hand cuts its hall alone; the other window, holding none of it, is kept as it is.
        expect(stepWindows(lazy.handed, "fold hall 0 by hand").map(saidOf)).toEqual([
            "0: cut, built 0, made [], cut [H0], landed, kept true",
            "2: kept, built 0, made [], cut [], landed, kept true",
        ]);
        // The level folded opens hall 0 by its depth: its lines' presses and their steps were never made, so its entry is
        // made — a hall, two lines, six presses and eighteen steps; every other entry cut.
        expect(stepWindows(lazy.handed, "fold a level").map(saidOf)).toEqual([
            "0: grafted, built 27, made [H0], cut [H1], landed, kept true",
            "2: cut, built 0, made [], cut [H2], landed, kept true",
        ]);
        expect(openIn(lazy.draws.at(-1)!, HALL_0)).toBe("true");
        expect(notWhole(lazy.handed)).toEqual([]);
    }, 900_000);

    test("Fold a level pressed while Expand all opens the windows: what it opened and what it made ahead stand under the level in the click, cut — the click making no slice — the rest made once; nothing made twice, nothing left waiting, and the end the twin's, row for row", async () => {
        onTestFinished(emulateWindowScroll());
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const clicks = [clickExpand(2), clickLevel("fold a level", "in", 0)];
        const lazy = await clicked(false, "lazy-fold-opening", clicks);
        const twin = await clicked(true, "twin-fold-opening", clicks);
        // What Expand all made before the fold: the entries the view showed, and some made ahead.
        const before = makings(lazy.handed, lazy.slices, new Set(["expand all"]));
        expect(lazy.slices.filter((one) => one.step === "expand all").length).toBeGreaterThan(0);
        const click = lazy.inClick.get("fold a level")!;
        expect(click.stepper).toBe("levels: Presses · in on · out on");
        // In the click, each window still waiting opens every entry made before: they stand under the level from then on.
        const unopened = lastInClick(click.handed).filter((one) => one.paged.waiting).flatMap((one) => entriesIn(one.paged.blocks)
            .filter((entry) => before.has(entry) && !one.paged.opened.some((opened) => sameEntry(opened, entry))));
        expect(unopened).toEqual([]);
        expect(lazy.slices.filter((one) => one.step === "fold a level").map((one) => one.ahead.entries.join(" "))).toEqual([]);
        // From Expand all on, each entry made once at most: those made before the fold cut to it, the rest made after it.
        const all = makings(lazy.handed, lazy.slices, new Set(["expand all", "fold a level", "later"]));
        expect([...all].filter(([, n]) => n > 1).map(([entry, n]) => `${entry} ${n}`)).toEqual([]);
        expect(makings(lazy.handed, lazy.slices, new Set(["fold a level", "later"])).size).toBeGreaterThan(0);
        expect(notWhole(lazy.handed)).toEqual([]);
        expect(lazy.waiting).toBe(0);
        expect(lazy.keys).toEqual(twin.keys);
        expect(parted(lazy.ends, twin.ends)).toEqual([]);
    }, 900_000);

    test("Open another level pressed while a level opens the windows: an entry the first opened that the view no longer fills goes back to wait, its rows cut to the window's — the click making only what the view fills — and the end is the twin's, row for row", async () => {
        onTestFinished(emulateWindowScroll());
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const clicks = [clickLevel("open a level", "out", 1), clickLevel("open another level", "out", 0)];
        const lazy = await clicked(false, "lazy-raise-opening", clicks);
        const twin = await clicked(true, "twin-raise-opening", clicks);
        // The first window as the first level left it, just before the second click, and as the second click left it:
        // the entries each opened.
        const first = stepWindows(lazy.handed, "open another level").find(({ one }) => String(one.paged.offset) === "0")!.before!;
        const second = lastInClick(lazy.inClick.get("open another level")!.handed).find((one) => String(one.paged.offset) === "0")!;
        expect([first.paged.waiting, second.paged.waiting]).toEqual([true, true]);
        // Fewer entries fill the view a level deeper: those the first opened past them wait again.
        const back = first.paged.opened.filter((entry) => !second.paged.opened.some((opened) => sameEntry(opened, entry)));
        expect(back.length).toBeGreaterThan(0);
        // None of them made in the click — it makes only what it opens — their rows the very rows the first level made, cut.
        const made = lazy.inClick.get("open another level")!.handed.flatMap((one) => [...one.paged.made]);
        expect(made.filter((entry) => !second.paged.opened.some((opened) => sameEntry(opened, entry)))).toEqual([]);
        expect(rowsKept(ofEntries(first.paged.blocks, back), ofEntries(second.paged.blocks, back))).toBe(true);
        expect(ofEntries(second.paged.blocks, back).some((block) => block.rows.length > 0)).toBe(true);
        expect(notWhole(lazy.handed)).toEqual([]);
        expect(lazy.waiting).toBe(0);
        expect(lazy.keys).toEqual(twin.keys);
        expect(parted(lazy.ends, twin.ends)).toEqual([]);
    }, 900_000);

    test("Collapse all from every level open, the windows landed: every window held cut in the click and landed at once — none made, none waiting — as the twin draws it", async () => {
        onTestFinished(emulateWindowScroll());
        // A view a few halls tall: the opening's windows past the view are made ahead, and most windows are not read.
        pageHeight(240);
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const seen: PlanController[] = [];
        setPlanControllerProbe((controller) => { seen.push(controller); });
        onTestFinished(() => setPlanControllerProbe(undefined));
        let waitingAtClick: number | undefined;
        const collapse = foldAll("collapse all");
        const script: readonly Step[] = [
            pickLevel("open every level", "Steps"),
            {
                ...collapse,
                // Every level stands: every window it opened has landed.
                prepare: async (c) => {
                    for (let tasks = 0; tasks < 400 && seen.at(-1)!.folds().waiting.size > 0; tasks++) await task();
                    await landedAll();
                    await collapse.prepare!(c);
                },
                after: async () => {
                    await collapse.after!();
                    waitingAtClick = seen.at(-1)!.folds().waiting.size;
                },
            },
        ];
        window.scrollTo({ top: 0 });
        const lazy = await run(false, pageOf({ many: true, entries: 4 }), script, "lazy-collapse-every");
        lazy.view.unmount();
        const lazyWaiting = waitingAtClick;
        window.scrollTo({ top: 0 });
        const twin = await run(true, pageOf({ many: true, entries: 4 }), script, "twin-collapse-every");
        twin.view.unmount();
        // As the twin draws it, at once and once landed — but for every level opened, which makes at once only the
        // entries the view shows, and the rest ahead (see above): there the stepper alone.
        const settled = (draws: readonly (readonly string[])[]) => draws.map((draw) => (draw[0]!.startsWith("open every level") ? draw.slice(0, 2) : draw));
        expect(parted(settled(lazy.draws), settled(twin.draws))).toEqual([]);
        expect(lazyWaiting).toBe(0);
        // Every window held cut in the click, every entry of it; a window first read after it is made, whole.
        const held = stepWindows(lazy.handed, "collapse all").filter((one) => one.before !== undefined);
        expect(held.length).toBeGreaterThan(1);
        expect(held.map(saidOf)).toEqual(held.map(allCut));
        const offsets = new Set(held.map(({ one }) => String(one.paged.offset)));
        expect(lazy.handed.filter((one) => one.step === "collapse all" && offsets.has(String(one.paged.offset))
            && (one.paged.how === "whole" || one.paged.how === "grafted")).map((one) => `${one.paged.how} ${one.paged.offset}`)).toEqual([]);
        expect(notWhole(lazy.handed)).toEqual([]);
    }, 900_000);

    test("a pinned chart beneath its hall and line: Collapse all, and a level folded at a time from every level open, cut every window — the pinned press's row among the rows kept — as the twin draws it", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const pinned = entry("presses", hallKey(0), lineKey(0, 0), pressKey(0, 0, 0));
        const script: readonly Step[] = [
            foldAll("expand all"),
            foldAll("collapse all"),
            { ...foldAll("expand all"), name: "expand all again" },
            level("fold a level", "in"),
            level("fold another level", "in"),
        ];
        const lazy = await run(false, pageOf({ pinned: true }), script, "lazy-pinned-folds");
        lazy.view.unmount();
        const twin = await run(true, pageOf({ pinned: true }), script, "twin-pinned-folds");
        twin.view.unmount();
        expect(parted(lazy.draws, twin.draws)).toEqual([]);
        for (const step of ["collapse all", "fold a level", "fold another level"]) {
            const windows = stepWindows(lazy.handed, step);
            expect(windows.map(saidOf), step).toEqual([
                "0: cut, built 0, made [], cut [H0 H1], landed, kept true",
                "2: cut, built 0, made [], cut [H2], landed, kept true",
            ]);
            expect(windows[0]!.one.paged.blocks.some((block) => block.rows.some((row) => sameRowId(row.id, pinned))), step).toBe(true);
        }
        // Every hall folded, the press still drawn, pinned above the body.
        expect(lazy.draws.find((draw) => draw[0] === "collapse all")!.some((line) => line.startsWith(`r:${keyOf(pinned)}`))).toBe(true);
        expect(notWhole(lazy.handed)).toEqual([]);
    }, 900_000);

    test("a line, a group whose strip is worked out from its presses (`summaryAggregate`), its hall folded by hand: the line shows no more, and its rows beneath go — the hall's entry made, not cut — as the twin draws it", async () => {
        onTestFinished(emulateWindowScroll());
        tallPage();
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => errors.mockRestore());
        const script: readonly Step[] = [toggle("open hall 1", HALL_1), toggle("close hall 1", HALL_1)];
        const lazy = await run(false, pageOf({ lines: "group" }), script, "lazy-derive-flip", { strips: true });
        lazy.view.unmount();
        const twin = await run(true, pageOf({ lines: "group" }), script, "twin-derive-flip", { strips: true });
        twin.view.unmount();
        expect(parted(lazy.draws, twin.draws)).toEqual([]);
        // Its hall opened: each line, deriving, made with every row beneath it — its presses and their steps.
        expect(stepWindows(lazy.handed, "open hall 1").map(saidOf)).toEqual([
            "0: grafted, built 27, made [H1], cut [], landed, kept true",
            "2: kept, built 0, made [], cut [], landed, kept true",
        ]);
        // Folded: a line, still standing beneath it, keeps none of its rows beneath, and the walk makes it saying it has
        // none — so the hall and its two lines are made again; the other hall of its window, and the other window, as
        // they were.
        expect(stepWindows(lazy.handed, "close hall 1").map(saidOf)).toEqual([
            "0: grafted, built 3, made [H1], cut [], landed, kept true",
            "2: kept, built 0, made [], cut [], landed, kept true",
        ]);
        expect(notWhole(lazy.handed)).toEqual([]);
    }, 900_000);
});

// ── A resource whose own row takes a summary (#1827) ─────────────────────────

describe("a resource whose own row takes a summary over a lean Plan's windows (#1827)", () => {
    const HALL_1 = entry("halls", hallKey(1));
    const LINE_1_0 = entry("lines", hallKey(1), lineKey(1, 0));
    /** The cells of a row's strip, as a draw holds them. */
    const stripIn = (draw: readonly string[], id: ReturnType<typeof entry>): string | undefined =>
        draw.find((line) => line.startsWith(`r:${keyOf(id)} · `))?.split(" · ").at(-1);

    for (const lines of ["aggregate", "summary"] as const) {
        test(`its strip ${lines === "aggregate" ? "worked out from the rows beneath it by `summaryAggregate`" : "given by `summary`"}: folded, the twin's — its presses never made beneath a line that only shows — and opened, the twin's rows`, async () => {
            onTestFinished(emulateWindowScroll());
            tallPage();
            const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
            onTestFinished(() => errors.mockRestore());
            const script: readonly Step[] = [
                toggle("open hall 1", HALL_1),
                toggle("open line 1.0", LINE_1_0),
                toggle("close line 1.0", LINE_1_0),
                foldAll("expand all"),
                foldAll("collapse all"),
                toggle("open hall 1 again", HALL_1),
            ];
            const lazy = await run(false, pageOf({ lines }), script, `lazy-lines-${lines}`, { strips: true });
            lazy.view.unmount();
            const twin = await run(true, pageOf({ lines }), script, `twin-lines-${lines}`, { strips: true });
            twin.view.unmount();
            // At once after each click and once landed, every row and every strip as the twin draws them.
            expect(parted(lazy.draws, twin.draws)).toEqual([]);
            // A line folded under its hall opened draws a strip of cells once its reads have landed — in the click's first
            // commit, its cells not yet read, it draws none, as the twin's: the strips compared are drawn.
            const at = (step: string) => lazy.draws.find((draw) => draw[0] === step)!;
            for (const step of ["open hall 1", "close line 1.0", "open hall 1 again"]) {
                expect(stripIn(at(step), LINE_1_0), step).toMatch(/^strip \[.+\]$/);
            }
            // Folded at rest, under its hall folded, a line is not made beneath it; its hall opened makes its lines, and
            // beneath each line only what shows or derives from it.
            expect(madeIn(lazy.handed, ["rest"])).toEqual([9]);
        }, 900_000);
    }
});
