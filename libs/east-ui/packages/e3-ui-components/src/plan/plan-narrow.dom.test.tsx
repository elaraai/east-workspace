/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Plan narrow-layout DOM tests (§10 / #570) — below the compact width the
 * canvas is a review tool: tabs, cards, the shared ruler and the chips; a
 * section header's go mark is Font Awesome's chevron (#1263). A pan writes the
 * window as the record Slice's half-open range (#1344), held by a source of it
 * — the Plan's dated rows on e3 itself (`rail.test-utils.ts`, #1376). A canvas
 * persists its toggles under its storageKey (#813), and the harness clears
 * them after each test; its jsdom has what Zag's tabs find their triggers
 * through when an arrow key moves between them (`CSS.escape`, #819). A chart
 * card taller than a row's own lines names its series under its title, a
 * band's caption on it stands past the numbers inside its plot, and a card has
 * no rail: its right numbers stay inside its plot (#1750).
 *
 * (Split out of `plan.dom.test.tsx`, #815.)
 */

import { describe, test, expect, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChakraProvider } from "@chakra-ui/react";
import { DateTimeType, DictType, East, NullType, StringType, StructType, VariantType, variant, some, none } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { system } from "@elaraai/east-ui-components";
import { markOf } from "@elaraai/east-ui-components/testing";
import { recordSliceWindow } from "@elaraai/east-ui-components/internal";
import { Data, Plan, Record as E3Record, Schedule } from "@elaraai/e3-ui/internal";
import * as records from "@elaraai/e3-ui/examples/plan/plan-records";
import { act, e3Harness, settle, slot } from "../e3-web-mount.test-utils.js";
import { printEventRef } from "../shared/schedule/event-ref.js";
import { EastChakraPlan, type PlanRootValue } from "./index.js";
import { rowKeyOf, type PlanRowId, type PlanWireRow } from "./model.js";
import type { PlanInstantValue } from "./instant.js";
import { NO_EDITS, blocksSource, oneBlock, rowId, rowSel, sectionId, sectionSel, testKeyOf } from "./plan.test-utils.js";
import { RAIL_MODULES, bindRail } from "./rail.test-utils.js";
import { entry } from "./row-id.test-utils.js";
import { PLAN_PAGE_SIZE } from "./use-plan-paging.js";

const NarrowMachineKind = VariantType({ bay: NullType });
const NarrowMachine = StructType({ name: StringType, what: NarrowMachineKind });
const NarrowHall = StructType({ name: StringType, machines: DictType(StringType, NarrowMachine) });
const NarrowHalls = DictType(StringType, NarrowHall);
const NarrowStep = StructType({ hall: StringType, on: StringType, start: DateTimeType, end: DateTimeType, title: StringType });
const NarrowSteps = DictType(StringType, NarrowStep);

const NARROW_START = new Date("2026-06-29T00:00:00Z");
const NARROW_END = new Date("2026-07-13T00:00:00Z");
const NARROW_DELIVERY_FROM = new Date("2026-06-30T08:00:00Z");
const NARROW_DELIVERY_TO = new Date("2026-06-30T12:00:00Z");

const narrowHalls = e3.record("plan_narrow_halls", NarrowHalls, {
    initial: new Map([10, 11, 12, 13].map((n) => [`H${n}`, {
        name: `Hall ${n}`,
        // 10 bays per hall (> PAGE_ROWS = 8) so the initial Machines tab shows only Hall 10 (window 0), leaving Hall 12 (window 1) unread.
        machines: new Map(Array.from({ length: 10 }, (_, b) => [`B-${n}${b}`, { name: `Bay ${n}${b}`, what: variant("bay", null) }] as const)),
    }] as const)),
    indexes: (index) => ({ plan_narrow_halls_by_name: index.on(["name"]) }),
});

const narrowSteps = e3.record("plan_narrow_steps", NarrowSteps, {
    initial: new Map([10, 11, 12, 13].map((n) => [`D-${n}`, {
        hall: `H${n}`, on: `B-${n}0`, start: NARROW_DELIVERY_FROM, end: NARROW_DELIVERY_TO, title: `Delivery ${n}`,
    }] as const)),
    indexes: (index) => ({
        plan_narrow_steps_by_time: index.interval({ from: "start", to: "end" }),
        plan_narrow_steps_by_hall_week: index.flatSeries({ on: ["hall"], key: "on", from: "start", to: "end", tile: "week", order: "time" }),
        plan_narrow_steps_by_machine_month: index.summary({ key: "on", from: "start", to: "end", tile: "month" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const narrowHallsPlan = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const stepsBound = $.let(E3Record.bind(narrowSteps));
        const stepEntries = $.let(Data.bindPaged(narrowSteps));
        const slice = $.let(Slice.bindRecords("plan.narrow.halls", {
            rows: {
                source: Data.bindPaged(narrowHalls, { indexes: ["plan_narrow_halls_by_name"] }),
                fields: { name: { label: "Hall" } },
            },
            delivery: {
                source: Data.bindPaged(narrowSteps, { indexes: ["plan_narrow_steps_by_time", "plan_narrow_steps_by_hall_week", "plan_narrow_steps_by_machine_month"] }),
                fields: { start: { label: "Dates" } }, range: "start",
            },
        }));
        const axis = $.let(Plan.axis({ window: { min: NARROW_START, max: NARROW_END }, resolution: "day" }));
        return Plan({
            axis,
            slice: { slice },
            paging: { entries: 2 },
            vocabulary: { rows: { one: "Machine", other: "Machines" }, groups: { one: "Hall", other: "Halls" } },
            series: [Plan.series.group(NarrowHall, {
                key: "halls", title: "Halls", label: (hall) => hall.name,
                children: Plan.children("machines", [Plan.series.kinds(NarrowMachine, "what", {
                    bay: { title: "Bays", icon: "warehouse", label: (m) => m.name },
                })]),
            })],
            events: {
                delivery: Schedule.events(stepsBound, {
                    name: "Delivery", icon: "truck", draw: "buckets", title: "title", start: "start", end: "end",
                    resource: { field: "on", of: "bay" }, entries: stepEntries,
                }),
            },
        });
    }))),
};

const harness = e3Harness({ ...RAIL_MODULES, "plan/narrow-halls": { narrowHalls, narrowSteps } }, { measure: false });

const W27 = new Date("2026-06-29T00:00:00Z");           // Monday, ISO week 27
const W39 = new Date("2026-09-21T00:00:00Z");           // exclusive max → 12 weeks
const NOW = new Date("2026-08-12T00:00:00Z");
/** Instants on each arm — REAL East variant values, as the decoder yields them (#631). */
const t = (d: Date): PlanInstantValue => variant("time", d) as PlanInstantValue;

function run(key: string, start: Date, end: Date, state: unknown, opts?: { quantity?: number; unit?: string; text?: string; stuck?: boolean }) {
    return {
        key, start: t(start), end: t(end), label: key.toUpperCase(),
        quantity: opts?.quantity !== undefined
            ? some({ value: opts.quantity, unit: opts.unit !== undefined ? some(opts.unit) : none, format: none, text: opts.text !== undefined ? some(opts.text) : none })
            : none,
        state,
        status: opts?.stuck === true ? some({ label: "Over dwell", tone: variant("warning", null), ring: false }) : none,
        moved: none, icon: none,
    };
}

function gutter(label: string, opts?: { sub?: string; value?: string; meta?: string; id?: boolean }) {
    return {
        label,
        id: opts?.id === true,
        sub: opts?.sub !== undefined ? some(opts.sub) : none,
        value: opts?.value !== undefined ? some(opts.value) : none,
        meta: opts?.meta !== undefined ? some(opts.meta) : none,
        stacked: false,
        swatches: [],
    };
}

/** One WIRE row, as the source serves it — named by its test key (#822), or
 *  by an explicit `id` (a section header's), and nested under a parent named
 *  by its test key or by its `parentId`. It takes no gesture (#880): one test
 *  hands its blocks to the canvas without `oneBlock`. */
function planRow(key: string, kind: unknown, opts?: { id?: PlanRowId; parent?: string; parentId?: PlanRowId; gutter?: unknown; expand?: unknown; collapsed?: boolean }): PlanWireRow {
    return {
        id: opts?.id ?? rowId(key),
        parent: opts?.parentId !== undefined ? some(opts.parentId)
            : opts?.parent !== undefined ? some(rowId(opts.parent)) : none,
        gutter: opts?.gutter ?? gutter(key),
        kind,
        collapsed: opts?.collapsed === true,
        pinned: false, height: none, status: none,
        expand: opts?.expand !== undefined ? some(opts.expand) : none,
        edits: NO_EDITS,
    } as unknown as PlanWireRow;
}

function spanKind(runs: unknown[], opts?: { rollup?: string }) {
    return variant("span", {
        runs, decisions: [], ports: [],
        rollup: opts?.rollup !== undefined ? some(variant(opts.rollup, null)) : none,
    });
}

function planRoot(rows: PlanWireRow[], opts?: { footer?: unknown[]; now?: Date | undefined; slice?: unknown; resolutions?: unknown[]; links?: unknown[]; popover?: unknown; hover?: unknown; expandRender?: unknown; source?: unknown; pick?: unknown; axis?: unknown; style?: { height?: string; maxHeight?: string }; onElementClick?: unknown; ui?: unknown }): PlanRootValue {
    return {
        rows: opts?.source !== undefined ? variant("paged", blocksSource(opts.source)) : variant("inline", oneBlock(rows)),
        windowEntries: BigInt(PLAN_PAGE_SIZE),
        links: opts?.links ?? [],
        // The TIME arm by default (#631); the typed-axis tests pass their own.
        axis: opts?.axis ?? variant("time", {
            mode: variant("resolution", {
                window: some({ min: W27, max: W39 }),
                resolution: variant("week", null),
                resolutions: opts?.resolutions ?? [],
            }),
            now: opts?.now !== undefined ? some(opts.now) : (opts && "now" in opts ? none : some(NOW)),
            format: none,
            bounds: none,
        }),
        grain: none,
        popover: opts?.popover !== undefined ? some(opts.popover) : none,
        hover: opts?.hover !== undefined ? some(opts.hover) : none,
        expandRender: opts?.expandRender !== undefined ? some(opts.expandRender) : none,
        pick: opts?.pick !== undefined ? some(opts.pick) : none,
        slice: opts?.slice ?? none, nested: none,
        footer: opts?.footer ?? [],
        id: none, sources: [], editing: none, canDrop: none,
        onSelect: none,
        onElementClick: opts?.onElementClick !== undefined ? some(opts.onElementClick) : none,
        onGroupToggle: none, onGrainChange: none, ui: opts?.ui !== undefined ? some(opts.ui) : none,
        style: opts?.style !== undefined
            ? some({
                height: opts.style.height !== undefined ? some(opts.style.height) : none,
                maxHeight: opts.style.maxHeight !== undefined ? some(opts.style.maxHeight) : none,
                density: none,
                gutterWidth: none,
            })
            : none,
    } as unknown as PlanRootValue;
}

function renderPlan(value: PlanRootValue, key = "plan") {
    return render(
        <ChakraProvider value={system}>
            <EastChakraPlan value={value} storageKey={key} />
        </ChakraProvider>,
    );
}

describe("Plan narrow layout (§10 / #570)", () => {
    // jsdom lays nothing out; the adaptive contract measures the body's
    // bounding rect, so a 360px rect IS a phone-width container here (the
    // ResizeObserver stub at the top of the file never fires — the hook's
    // first measure runs on mount).
    const realRect = Element.prototype.getBoundingClientRect;
    const stubWidth = (width: number) => {
        Element.prototype.getBoundingClientRect = function () {
            return { left: 0, top: 0, right: width, bottom: 600, width, height: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
        };
    };
    beforeEach(() => stubWidth(360));
    afterEach(() => { Element.prototype.getBoundingClientRect = realRect; });

    const heatKind = (vals: number[]) => variant("heat", {
        cells: variant("heat", {
            cells: vals.map((v, i) => ({ at: t(new Date(W27.getTime() + i * 7 * 86_400_000)), value: some(v), label: some(String(v)) })),
            scale: { min: some(0), max: some(100), warnAt: none }, fold: variant("mean", null), format: none,
        }),
        aggregate: none, scale: none,
    });
    const chartKind = variant("chart", {
        layers: [variant("line", {
            points: [{ t: t(W27), y: 94 }, { t: t(new Date("2026-08-31Z")), y: 101 }],
            axis: variant("left", null), breach: none, fold: variant("mean", null),
            style: { label: none, color: none, curve: none, width: none, dash: none, dots: false, fillOpacity: none, opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none },
        })],
        left: some({ domain: some(variant("number", { min: 80, max: 110 })), tickValues: some(variant("number", [80, 100])), numTicks: none, format: none, label: none }),
        right: none, height: variant("spark", null), expandedHeight: none, expandable: false, grid: true, legend: true, tooltip: true,
    });
    type Sent = "pointerDown" | "pointerMove" | "pointerUp" | "pointerCancel";
    /** A finger's event on the list: the page's first finger — no other down — is the browser's primary pointer. */
    const finger = (list: HTMLElement, type: Sent, pointerId: number, clientX: number, isPrimary = false) =>
        fireEvent[type](list, { pointerId, pointerType: "touch", isPrimary, button: 0, buttons: type === "pointerDown" || type === "pointerMove" ? 1 : 0, clientX });

    const fixture = (opts?: Parameters<typeof planRoot>[1]) => planRoot([
        planRow("hall1", variant("group", { summary: variant("aggregate", variant("mean", null)) }),
            { gutter: gutter("Hall 1", { value: "82%" }) }),
        planRow("m1", spanKind([run("r1", W27, new Date("2026-07-13Z"), variant("actual", null))]),
            { parent: "hall1", gutter: gutter("H1-P03", { id: true, value: "12k/h" }), expand: { height: some("120px"), axis: variant("keep", null) } }),
        planRow("h1h", heatKind([40, 60]), { parent: "hall1" }),
        planRow("hall2", variant("group", { summary: variant("aggregate", variant("max", null)) }),
            { gutter: gutter("Hall 2", { value: "98%" }) }),
        planRow("h2h", heatKind([70, 98]), { parent: "hall2" }),
        planRow("ontime", chartKind, { gutter: gutter("ON-TIME", { id: true }) }),
    ], {
        // The resolver receives the row's typed id (#822).
        expandRender: (id: PlanRowId) => variant("Text", { value: `R · ${id.value.path.join("/")}`, style: none }),
        ...opts,
    });

    test("below 480px the canvas reflows to chips · tabs · ruler · cards; Groups lists the group strips hottest first", () => {
        const { container } = renderPlan(fixture(), "plan-570-groups");
        expect(container.querySelector("[data-plan-narrow]")).toBeTruthy();
        // No gutter grid anywhere — the row identity lives in card heads.
        expect(container.querySelector("[data-plan-row]")).toBeNull();
        expect(container.querySelector("[data-slot='ruler']")).toBeNull();
        // Three tabs over one slice; Groups is the default.
        expect([...container.querySelectorAll("[data-plan-tab]")].map((t) => t.getAttribute("data-plan-tab")))
            .toEqual(["groups", "rows", "measures"]);
        expect(container.querySelector("[data-plan-tab='groups']")!.hasAttribute("data-selected")).toBe(true);
        // The strip is the production `tabs` recipe; counts ride the labels
        // as plain numerals — two groups, four data rows, one measure.
        expect(container.querySelector("[data-slot='narrowTabs'][data-part='list']")).toBeTruthy();
        expect([...container.querySelectorAll("[data-plan-tabcount]")].map((c) => c.getAttribute("data-plan-tabcount")))
            .toEqual(["2", "4", "1"]);
        // The shared ruler is the LIST's first row and carries the window's
        // ticks — one cell per bucket, so its rhythm is the card grids'.
        expect(container.querySelector("[data-slot='narrowList'] > [data-slot='narrowRuler']")).toBeTruthy();
        expect(container.querySelectorAll("[data-slot='narrowRulerTick']")).toHaveLength(12);
        expect(screen.getByText("W27")).toBeTruthy();
        // Hottest first: Hall 2 peaks at 98, Hall 1 at 60; the ungrouped
        // chart row rides an "Other rows" card at the end.
        expect([...container.querySelectorAll("[data-plan-groupcard]")].map((c) => testKeyOf(c.getAttribute("data-plan-groupcard")!)))
            .toEqual(["hall2", "hall1", "other"]);
        // A group card's head carries the strip's identity; its body IS the strip.
        const hall2 = container.querySelector(rowSel("hall2", "data-plan-groupcard"))!;
        expect(hall2.textContent).toContain("Hall 2");
        expect(hall2.textContent).toContain("1 row");
        expect(hall2.textContent).toContain("98%");
        expect(hall2.querySelector("[data-plan-cardbody='group']")).toBeTruthy();
    });

    test("a group opens its rows; a second tap drills a row in place while its neighbours keep their size; Esc returns", () => {
        const { container } = renderPlan(fixture(), "plan-570-rows");
        fireEvent.click(container.querySelector(rowSel("hall1", "data-plan-groupcard"))!);
        expect(container.querySelector("[data-plan-tab='rows']")!.hasAttribute("data-selected")).toBe(true);
        // One group at a time — its rows, in tree order, as cards.
        expect([...container.querySelectorAll("[data-plan-card]")].map((c) => testKeyOf(c.getAttribute("data-plan-card")!)))
            .toEqual(["m1", "h1h"]);
        expect(container.querySelector("[data-slot='narrowScope']")!.textContent).toContain("Hall 1");
        // The card head is the gutter identity; the body is the row's plot.
        const m1 = () => container.querySelector(rowSel("m1", "data-plan-card")) as HTMLElement;
        expect(m1().textContent).toContain("H1-P03");
        expect(m1().textContent).toContain("12k/h");
        expect(m1().querySelector("[data-run='r1']")).toBeTruthy();
        // Tap selects…
        fireEvent.click(m1());
        expect(m1().hasAttribute("data-selected")).toBe(true);
        expect(m1().hasAttribute("data-expanded")).toBe(false);
        // …a second tap drills in place: the render mounts INSIDE the card,
        // and the neighbour is neither stripped nor removed.
        fireEvent.click(m1());
        expect(m1().hasAttribute("data-expanded")).toBe(true);
        expect(m1().querySelector("[data-plan-expandrender]")).toBeTruthy();
        expect(screen.getByText("R · m1")).toBeTruthy();
        const h1h = container.querySelector(rowSel("h1h", "data-plan-card")) as HTMLElement;
        expect(h1h).toBeTruthy();
        expect(h1h.hasAttribute("data-ctx")).toBe(false);
        expect(h1h.querySelector("[data-ctx]")).toBeNull();
        // Esc walks the ladder: the drill returns, the selection holds.
        fireEvent.keyDown(container.querySelector("[data-plan-body]")!, { key: "Escape" });
        expect(m1().hasAttribute("data-expanded")).toBe(false);
        expect(m1().hasAttribute("data-selected")).toBe(true);
        // ← Groups goes back to the strip list.
        fireEvent.click(container.querySelector("[data-plan-back]")!);
        expect(container.querySelector("[data-plan-tab='groups']")!.hasAttribute("data-selected")).toBe(true);
    });

    test("Measures stacks the chart rows at expanded density with their ticks overlaid; a two-finger drag pans the window", async () => {
        // The dated rows' source holds the window, W27..W39.
        const rail = await bindRail(() => Slice.bindRecords("plan.narrow.pan", {
            dated: {
                source: Data.bindPaged(records.planDatedRows, { indexes: ["plan_dated_rows_by_at"] }),
                fields: { at: { label: "At" } }, range: "at", initial: { at: { from: W27, to: W39 } },
            },
        }), ["range"]);
        const part = rail.part("dated");
        const range = () => { const w = recordSliceWindow(part)!; return { from: new Date(w.min), to: new Date(w.max) }; };
        const { container } = renderPlan(fixture({ slice: some(rail.chrome) }), "plan-570-measures");
        // A tab is Zag's (#819): its click selects on the machine's next turn.
        fireEvent.click(container.querySelector("[data-plan-tab='measures']")!);
        await waitFor(() => expect(container.querySelector(rowSel("ontime", "data-plan-card"))).toBeTruthy());
        const onTime = container.querySelector(rowSel("ontime", "data-plan-card")) as HTMLElement;
        // Expanded density — the plot's viewBox spans 88px, not the spark's 32.
        expect(onTime.querySelector('[data-plan-mark="line"]')!.closest("svg")!.getAttribute("viewBox")).toBe("0 0 1000 88");
        // The value ticks overlay the plot's left edge (no gutter to print them in).
        expect(onTime.querySelectorAll("[data-plan-tickpx]")).toHaveLength(2);

        // Two fingers dragged LEFT by one period width pan the window one
        // period LATER — through the slice, like the `]` key. jsdom has no
        // layout: give the list a width so a period has a size.
        const list = container.querySelector("[data-slot='narrowList']") as HTMLElement;
        Object.defineProperty(list, "clientWidth", { value: 360 });          // period ≈ (360 − 50) / 12 ≈ 25.8px
        finger(list, "pointerDown", 1, 200, true);
        finger(list, "pointerDown", 2, 240);
        finger(list, "pointerMove", 1, 174);                                  // centroid −13
        finger(list, "pointerMove", 2, 214);                                  // centroid −26 → one period
        expect(range().from.toISOString()).toBe("2026-07-06T00:00:00.000Z");
        // A record's range is half-open, as the window is: `[W28, W40)` (#1344).
        expect(range().to.toISOString()).toBe("2026-09-28T00:00:00.000Z");
        // One finger alone never pans — page scroll stays vertical.
        finger(list, "pointerUp", 2, 214);
        finger(list, "pointerMove", 1, 0);
        expect(range().from.toISOString()).toBe("2026-07-06T00:00:00.000Z");
    });

    test("a finger whose lift the list never hears is no finger of a later pan — one finger after it pans nothing, and two pan as two — and a mouse over the list is no finger at all", async () => {
        const rail = await bindRail(() => Slice.bindRecords("plan.narrow.pan.lost", {
            dated: {
                source: Data.bindPaged(records.planDatedRows, { indexes: ["plan_dated_rows_by_at"] }),
                fields: { at: { label: "At" } }, range: "at", initial: { at: { from: W27, to: W39 } },
            },
        }), ["range"]);
        const part = rail.part("dated");
        const from = () => new Date(recordSliceWindow(part)!.min).toISOString();
        const { container } = renderPlan(fixture({ slice: some(rail.chrome) }), "plan-narrow-pan-lost");
        const list = container.querySelector("[data-slot='narrowList']") as HTMLElement;
        Object.defineProperty(list, "clientWidth", { value: 360 });          // period ≈ 25.8px
        // A finger put down, and its lift never heard: a phone does not always say a finger ended.
        finger(list, "pointerDown", 1, 200, true);
        // The next touch. Its finger is the page's first, no other down: alone, it pans nothing — the page's scroll is its.
        finger(list, "pointerDown", 3, 200, true);
        finger(list, "pointerMove", 3, 100);
        expect(from()).toBe(W27.toISOString());
        // A second finger beside it: the two pan as two, one period for a period's width.
        finger(list, "pointerDown", 4, 140);
        finger(list, "pointerMove", 3, 74);                                   // centroid −13
        finger(list, "pointerMove", 4, 114);                                  // centroid −26 → one period
        expect(from()).toBe("2026-07-06T00:00:00.000Z");
        finger(list, "pointerUp", 4, 114);
        finger(list, "pointerUp", 3, 74);
        // A mouse moving over the list is no finger: a finger beside it is one finger, and pans nothing.
        fireEvent.pointerMove(list, { pointerId: 9, pointerType: "mouse", isPrimary: true, buttons: 0, clientX: 300 });
        finger(list, "pointerDown", 5, 200, true);
        finger(list, "pointerMove", 5, 100);
        expect(from()).toBe("2026-07-06T00:00:00.000Z");
        // The window loses the page with two fingers down: both are let go of, and one finger after pans nothing.
        finger(list, "pointerDown", 6, 240);
        act(() => { fireEvent.blur(window); });
        finger(list, "pointerDown", 7, 200, true);
        finger(list, "pointerMove", 7, 0);
        expect(from()).toBe("2026-07-06T00:00:00.000Z");
    });

    test("one or two strip-less groups are no index: the plan LANDS on Rows, sectioned by group; a section header scopes", () => {
        // The sweep's finding: most canvases carry one or two groups with no
        // strip, and a Groups landing showed two empty header cards before a
        // single row — a detour. Groups is the landing only when it is a map
        // (three groups, or a strip); otherwise Rows opens, and the grouping
        // survives as SECTIONS rather than flattening into one list.
        const band: PlanWireRow["kind"] = variant("group", { summary: variant("none", null) });
        const { container } = renderPlan(planRoot([
            planRow("hall1", band, { gutter: gutter("Hall 1") }),
            planRow("m1", spanKind([]), { parent: "hall1" }),
            planRow("m2", spanKind([]), { parent: "hall1" }),
            planRow("van", spanKind([])),
        ]), "plan-570-sections");
        expect(container.querySelector("[data-plan-tab='rows']")!.hasAttribute("data-selected")).toBe(true);
        // The Groups tab still exists — it is just not where the plan opens.
        expect(container.querySelector("[data-plan-tab='groups']")).toBeTruthy();
        expect([...container.querySelectorAll("[data-plan-section]")].map((x) => testKeyOf(x.getAttribute("data-plan-section")!)))
            .toEqual(["hall1", "other"]);
        expect(container.querySelector(rowSel("hall1", "data-plan-section"))!.textContent).toContain("2 rows");
        // Each header ends with its go mark: Font Awesome's chevron, never a written › (#1263).
        expect([...container.querySelectorAll("[data-plan-section]")].map((x) => markOf(x.lastElementChild!.lastElementChild)))
            .toEqual(["fas chevron-right", "fas chevron-right"]);
        expect([...container.querySelectorAll("[data-plan-card]")].map((c) => testKeyOf(c.getAttribute("data-plan-card")!)))
            .toEqual(["m1", "m2", "van"]);
        // A section header scopes to its group…
        fireEvent.click(container.querySelector(rowSel("hall1", "data-plan-section"))!);
        expect([...container.querySelectorAll("[data-plan-card]")].map((c) => testKeyOf(c.getAttribute("data-plan-card")!)))
            .toEqual(["m1", "m2"]);
        expect(container.querySelector("[data-plan-section]")).toBeNull();
        // …and the way back names the whole plan, not an index that isn't one.
        expect(container.querySelector("[data-plan-back]")!.textContent).toBe("← All rows");
        fireEvent.click(container.querySelector("[data-plan-back]")!);
        expect(container.querySelectorAll("[data-plan-section]")).toHaveLength(2);
        expect(container.querySelector("[data-plan-tab='rows']")!.hasAttribute("data-selected")).toBe(true);
    });

    test("the tabs are a real tablist (#819): arrow keys move between them, and each controls its own tabpanel", async () => {
        const { container } = renderPlan(fixture(), "plan-819-tabs");
        const tab = (key: string) => container.querySelector(`[data-plan-tab='${key}']`) as HTMLElement;
        const panelOf = (key: string) => container.querySelector(`[role='tabpanel'][aria-labelledby='${tab(key).id}']`);
        expect(container.querySelector("[data-slot='narrowTabs']")!.getAttribute("role")).toBe("tablist");
        // Every tab has a tabpanel of its own; only the selected one shows,
        // and the selected tab says which panel it controls.
        for (const key of ["groups", "rows", "measures"]) {
            expect(tab(key).getAttribute("role")).toBe("tab");
            expect(panelOf(key)).toBeTruthy();
            expect(panelOf(key)!.hasAttribute("hidden")).toBe(key !== "groups");
        }
        expect(tab("groups").getAttribute("aria-controls")).toBe(panelOf("groups")!.id);
        // One tab stop: the selected tab.
        expect(tab("groups").getAttribute("tabindex")).toBe("0");
        expect(tab("rows").getAttribute("tabindex")).toBe("-1");
        // An arrow key focuses the next tab in one animation-frame callback and
        // selects the focused tab in the next, the focus's own event queued as
        // a microtask between them. A browser checks microtasks after every
        // callback; jsdom runs a frame's callbacks back to back — so each gets
        // a task of its own here, as a browser's checkpoint would give it.
        const raf = window.requestAnimationFrame;
        const caf = window.cancelAnimationFrame;
        window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 0) as unknown as number;
        window.cancelAnimationFrame = (id) => clearTimeout(id);
        try {
            // The arrow keys walk the tabs, and a tab they land on is selected.
            const user = userEvent.setup();
            act(() => tab("groups").focus());
            await user.keyboard("{ArrowRight}");
            await waitFor(() => expect(tab("rows").getAttribute("aria-selected")).toBe("true"));
            expect(document.activeElement).toBe(tab("rows"));
            // The list moved with it: the rows panel is the list now.
            const rowsPanel = panelOf("rows")!;
            expect(rowsPanel.hasAttribute("hidden")).toBe(false);
            expect(rowsPanel.getAttribute("data-slot")).toBe("narrowList");
            expect(rowsPanel.querySelector("[data-plan-card]")).toBeTruthy();
            // The panel it left hides once its presence settles.
            await waitFor(() => expect(panelOf("groups")!.hasAttribute("hidden")).toBe(true));
            await user.keyboard("{ArrowLeft}");
            await waitFor(() => expect(tab("groups").getAttribute("aria-selected")).toBe("true"));
            await user.keyboard("{End}");
            await waitFor(() => expect(tab("measures").getAttribute("aria-selected")).toBe("true"));
            expect(document.activeElement).toBe(tab("measures"));
        } finally {
            window.requestAnimationFrame = raf;
            window.cancelAnimationFrame = caf;
        }
    });

    test("at 480px and above nothing reflows — the canvas is the canvas", () => {
        stubWidth(800);
        const { container } = renderPlan(fixture(), "plan-570-wide");
        expect(container.querySelector("[data-plan-narrow]")).toBeNull();
        expect(container.querySelector(rowSel("m1"))).toBeTruthy();
        expect(container.querySelector("[data-plan-tab]")).toBeNull();
    });

    test("over a partial paged prefix only a top-level SECTION's count is a placeholder — a group per entry's is exact (#822, #1398 CL13); the Rows count is the source's own, as it has counted itself — never the rows it has read", async () => {
        // The cards say what the desktop bands say: a section's members are
        // its series' entries, which the windows share out, so its count is an
        // understatement until the source is exhausted — a short bar, never a
        // count the read has not finished; a group strip's members ride in its
        // own entry, which its window holds whole.
        const groupKind = variant("group", { summary: variant("aggregate", variant("mean", null)) });
        const sec = sectionId("sec");
        // The canvas as the IR derives it (#823): the section's header is a
        // FIXED block, its member series a block under it, and the group
        // strips' series a block of its own.
        const w0 = [
            { fixed: true, parent: none, charts: none, rows: [planRow("sec", groupKind, { id: sec, gutter: gutter("Hall 1") })] },
            { fixed: false, parent: some(sec), charts: none, rows: [
                planRow("s1", heatKind([40, 60]), { parentId: sec }),
                planRow("s2", heatKind([50, 70]), { parentId: sec }),
            ] },
            { fixed: false, parent: none, charts: none, rows: [
                planRow("g1", groupKind, { gutter: gutter("Hall 2") }),
                planRow("a", heatKind([70, 98]), { parent: "g1" }),
                planRow("b", heatKind([60, 80]), { parent: "g1" }),
            ] },
        ];
        const source = {
            // Window 0 lands; 400 more elements have not. A window is its blocks, and the entries it carries: none here.
            page: (offset: bigint) => (offset === 0n ? some({ rows: w0, entries: [] }) : none),
            total: () => some(600n),
            id: "narrow-partial",
            seek: none,
            revision: () => none,
            refresh: () => null,
        };
        const { container } = renderPlan({ ...planRoot([]), rows: variant("paged", source) } as unknown as PlanRootValue,
            "plan-822-narrow-partial");
        // The strips make Groups the landing: one card per group.
        await waitFor(() => expect(container.querySelector(sectionSel("sec", [], "data-plan-groupcard"))).toBeTruthy());
        const section = container.querySelector(sectionSel("sec", [], "data-plan-groupcard"))!;
        expect(section.querySelector('[data-shape="aggregate"]')).not.toBeNull();
        expect(section.textContent).not.toMatch(/\brows?\b/);
        const strip = container.querySelector(rowSel("g1", "data-plan-groupcard"))!.textContent;
        expect(strip).toContain("2 rows");
        expect(strip).not.toContain("~");
        // The tabs: the groups counted, and the rows as the source counts them — its 600, as the rail counts a paged source,
        // never the four it has read.
        const counts = Object.fromEntries([...container.querySelectorAll("[data-plan-tab]")]
            .map((tab) => [tab.getAttribute("data-plan-tab"), tab.querySelector("[data-plan-tabcount]")!.textContent]));
        expect(counts).toEqual({ groups: "2", rows: "600" });
        expect(container.querySelector("[data-plan-tab='rows'] [data-plan-tabcount]")!.getAttribute("data-plan-tabcount")).toBe("600");
        // The Rows tab's section headers say the same.
        fireEvent.click(container.querySelector("[data-plan-tab='rows']")!);
        await waitFor(() => expect(container.querySelector(sectionSel("sec", [], "data-plan-section"))).toBeTruthy());
        const head = container.querySelector(sectionSel("sec", [], "data-plan-section"))!;
        expect(head.querySelector('[data-shape="aggregate"]')).not.toBeNull();
        expect(head.textContent).not.toMatch(/\brows?\b/);
        const header = container.querySelector(rowSel("g1", "data-plan-section"))!.textContent;
        expect(header).toContain("2 rows");
        expect(header).not.toContain("~");
    });

    /**
     * A paged source of 450 entries whose first window alone lands (#1398): a hand-built chart row leading every
     * window — a fixed block, which no entry makes — then each entry's rows in two blocks, a chart row each in the
     * first and a span row each in the second. `perEntry` is what the first block says each of its entries makes of
     * chart rows: as the IR says it of a chart series, or nothing, as of one whose `match` decides by entry.
     */
    function measuredPlan(id: string, perEntry: bigint | undefined): PlanRootValue {
        const entries = Array.from({ length: 200 }, (_u, i) => i);
        const w0 = [
            { fixed: true, parent: none, charts: none, rows: [planRow("target", chartKind, { gutter: gutter("TARGET", { id: true }) })] },
            { fixed: false, parent: none, charts: perEntry === undefined ? none : some(perEntry), rows: entries.map((i) => planRow(`c${i}`, chartKind)) },
            { fixed: false, parent: none, charts: some(0n), rows: entries.map((i) => planRow(`s${i}`, spanKind([]))) },
        ];
        const source = {
            // Window 0 lands; the 250 entries past it never do. A window is its blocks, and the entries it carries: none here.
            page: (offset: bigint) => (offset === 0n ? some({ rows: w0, entries: [] }) : none),
            total: () => some(450n),
            id,
            seek: none,
            revision: () => none,
            refresh: () => null,
        };
        return { ...planRoot([]), rows: variant("paged", source) } as unknown as PlanRootValue;
    }
    /** A narrow tab's count, as it reads and as it says it. */
    const tabCount = (container: HTMLElement, tab: string) => {
        const count = container.querySelector(`[data-plan-tab='${tab}'] [data-plan-tabcount]`)!;
        return [count.textContent, count.getAttribute("data-plan-tabcount")];
    };

    test("over a paged source whose entries each make as many chart rows, Measures counts what the source makes — its count times theirs, beside the rows no entry makes — never what has loaded (#1398, ruled 27 Oct 2026)", async () => {
        const { container } = renderPlan(measuredPlan("narrow-measures-exact", 1n), "plan-1398-measures-exact");
        await waitFor(() => expect(container.querySelector("[data-plan-tab='measures']")).toBeTruthy());
        // 450 entries a chart row each, and the hand-built one: never the 201 of them the first window holds, nor `…`
        // while the rest are read.
        expect(container.querySelector("[data-plan-body][data-plan-partial]")).not.toBeNull();
        expect(tabCount(container, "measures")).toEqual(["451", "451"]);
        expect(tabCount(container, "rows")).toEqual(["450", "450"]);
    });

    test("over a paged source whose entries make no fixed number of chart rows, Measures says they are not counted (#1398, ruled 27 Oct 2026)", async () => {
        const { container } = renderPlan(measuredPlan("narrow-measures-varies", undefined), "plan-1398-measures-varies");
        await waitFor(() => expect(container.querySelector("[data-plan-tab='measures']")).toBeTruthy());
        expect(tabCount(container, "measures")).toEqual(["not counted", "notCounted"]);
        // The rows are still the source's own count.
        expect(tabCount(container, "rows")).toEqual(["450", "450"]);
    });

    test("over a paged source whose every entry is a group, the source's count is the Groups tab's — never the groups read so far — and the Rows tab says its rows are not counted while more are to read, never the groups' count; read whole, it counts the groups' members as their headers do, never a row beneath one (#1710)", async () => {
        const groupKind = variant("group", { summary: variant("aggregate", variant("mean", null)) });
        // The first window of the source's four hundred halls has landed: each entry a hall, its two presses beneath it at
        // the hall's path, and a task beneath each hall's first press.
        const beneath = (hall: string, ...keys: string[]): PlanRowId => variant("entry", { series: rowId(hall).value.series, path: [hall, ...keys] }) as PlanRowId;
        const w0 = [{
            fixed: false, parent: none, charts: none,
            rows: ["h1", "h2", "h3"].flatMap((hall) => [
                planRow(hall, groupKind, { gutter: gutter(hall.toUpperCase()) }),
                planRow(`${hall}a`, heatKind([40, 60]), { id: beneath(hall, "a"), parent: hall }),
                planRow(`${hall}a1`, heatKind([10, 20]), { id: beneath(hall, "a", "1"), parentId: beneath(hall, "a") }),
                planRow(`${hall}b`, heatKind([50, 70]), { id: beneath(hall, "b"), parent: hall }),
            ]),
        }];
        const source = {
            page: (offset: bigint) => (offset === 0n ? some({ rows: w0, entries: [] }) : none),
            total: () => some(400n),
            id: "narrow-group-entries",
            seek: none,
            revision: () => none,
            refresh: () => null,
        };
        const { container } = renderPlan({ ...planRoot([]), rows: variant("paged", source) } as unknown as PlanRootValue,
            "plan-1710-narrow-group-entries");
        await waitFor(() => expect(container.querySelector(rowSel("h1", "data-plan-groupcard"))).toBeTruthy());
        expect(container.querySelector("[data-plan-body][data-plan-partial]")).not.toBeNull();
        // The source counts its entries — four hundred halls: the Groups tab's, as the rail counts them, never the three read.
        expect(tabCount(container, "groups")).toEqual(["400", "400"]);
        // The presses are no count of the source's, and six of them have been read: not counted, never `400`.
        expect(tabCount(container, "rows")).toEqual(["not counted", "notCounted"]);

        // A source of those three halls alone, read whole: the Rows tab counts the halls' presses, as each hall's header
        // counts its own two — six, never the nine cards the list holds, a task beneath a press among them.
        cleanup();
        const whole = renderPlan({ ...planRoot([]), rows: variant("paged", { ...source, total: () => some(3n), id: "narrow-group-entries-whole" }) } as unknown as PlanRootValue,
            "plan-1710-narrow-group-entries-whole");
        await waitFor(() => expect(whole.container.querySelector(rowSel("h1", "data-plan-groupcard"))).toBeTruthy());
        expect(whole.container.querySelector("[data-plan-body][data-plan-partial]")).toBeNull();
        expect(whole.container.querySelector(rowSel("h1", "data-plan-groupcard"))!.textContent).toContain("2 rows");
        expect(tabCount(whole.container, "groups")).toEqual(["3", "3"]);
        expect(tabCount(whole.container, "rows")).toEqual(["6", "6"]);
    });

    test("a chart card taller than a row's own lines names its series on a line under its title — each its stroke and its name — in place of its meta; a spark's card keeps its meta (#1750)", () => {
        const { container } = renderPlan(planRoot([
            planRow("tall", variant("chart", {
                layers: [
                    variant("column", { points: [{ t: t(W27), y: 4 }], axis: variant("left", null), breach: none, fold: variant("sum", null),
                        style: { label: some("Printed"), color: none, curve: none, width: none, dash: none, dots: false, fillOpacity: none, opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none } }),
                    variant("line", { points: [{ t: t(W27), y: 3 }], axis: variant("left", null), breach: none, fold: variant("mean", null),
                        style: { label: some("Output"), color: some("red.solid"), curve: none, width: none, dash: none, dots: false, fillOpacity: none, opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none } }),
                    variant("refLine", { y: 2, axis: variant("left", null), label: some("CAP"), dash: none, color: none }),
                ],
                left: some({ domain: none, tickValues: none, numTicks: none, format: none, label: some("k sheets") }),
                right: none, height: variant("expanded", null), expandedHeight: none, expandable: false, grid: true, legend: true, tooltip: true,
            }), { gutter: gutter("TALL", { meta: "sheets · plan" }) }),
            planRow("spark", variant("chart", {
                layers: [variant("line", { points: [{ t: t(W27), y: 3 }], axis: variant("left", null), breach: none, fold: variant("mean", null),
                    style: { label: some("Output"), color: none, curve: none, width: none, dash: none, dots: false, fillOpacity: none, opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none } })],
                left: none, right: none, height: variant("spark", null), expandedHeight: none, expandable: false, grid: true, legend: true, tooltip: true,
            }), { gutter: gutter("SPARK", { meta: "sheets · plan" }) }),
        ]), "plan-1750-card-legend");
        const tall = container.querySelector(rowSel("tall", "data-plan-card"))!;
        // Its names alone, no unit and no axis; each stroke in its series' ink, the reference line's none.
        expect([...tall.querySelectorAll("[data-plan-legend-item]")].map((item) => item.textContent)).toEqual(["Printed", "Output"]);
        const [printed, output] = [...tall.querySelectorAll<HTMLElement>("[data-plan-legend-swatch]")];
        expect([printed!.getAttribute("data-series"), output!.style.getPropertyValue("--mark-ink")]).toEqual(["0", "var(--chakra-colors-red-solid)"]);
        expect(tall.textContent).not.toContain("sheets · plan");
        const spark = container.querySelector(rowSel("spark", "data-plan-card"))!;
        expect([spark.querySelector("[data-plan-legend]"), spark.textContent?.includes("sheets · plan")]).toEqual([null, true]);
    });

    test("a band's caption on a chart card stands past the numbers inside its plot's left edge: the plot carries the widest of them, in glyphs, and the caption the band's start, which the recipe keeps it no nearer the edge than (#1750, ruled 25 Nov 2026)", () => {
        const { container } = renderPlan(planRoot([
            planRow("zone", variant("chart", {
                layers: [
                    variant("refBand", { x: none, y: some({ lo: 90, hi: 100 }), axis: variant("left", null), label: some("ON TARGET"), color: none }),
                    variant("line", { points: [{ t: t(W27), y: 94 }], axis: variant("left", null), breach: none, fold: variant("mean", null),
                        style: { label: none, color: none, curve: none, width: none, dash: none, dots: false, fillOpacity: none, opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none } }),
                ],
                left: some({ domain: some(variant("number", { min: 80, max: 100 })), tickValues: some(variant("number", [80, 90, 100])), numTicks: none, format: none, label: none }),
                right: none, height: variant("expanded", null), expandedHeight: none, expandable: false, grid: true, legend: true, tooltip: true,
            })),
        ]), "plan-1750-card-caption");
        const card = container.querySelector(rowSel("zone", "data-plan-card"))!;
        // Its numbers inside the plot: 80, 90 and 100, the widest three glyphs.
        expect([...card.querySelectorAll("[data-plan-tickpx]")].map((tick) => tick.textContent)).toEqual(["80", "90", "100"]);
        const plot = card.querySelector<HTMLElement>("[data-plan-chart]")!;
        expect([plot.hasAttribute("data-left-ticks"), plot.style.getPropertyValue("--left-glyphs")]).toEqual([true, "3"]);
        // The zone runs across the plot, so its caption's start is the plot's left edge.
        const caption = screen.getByText("ON TARGET");
        expect([caption.hasAttribute("data-plan-band-caption"), caption.style.getPropertyValue("--caption-at")]).toEqual([true, "0%"]);
    });

    test("a card has no rail: on a Plan that declares the right axis's rail, a two-axis chart card reads its right numbers inside its plot, as it does without one (#1750, ruled 25 Nov 2026)", () => {
        const { container } = renderPlan({
            ...planRoot([
                planRow("climate", variant("chart", {
                    layers: [
                        variant("line", { points: [{ t: t(W27), y: 50 }], axis: variant("left", null), breach: none, fold: variant("mean", null),
                            style: { label: some("Load"), color: none, curve: none, width: none, dash: none, dots: false, fillOpacity: none, opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none } }),
                        variant("line", { points: [{ t: t(W27), y: 20 }], axis: variant("right", null), breach: none, fold: variant("mean", null),
                            style: { label: some("Temp"), color: none, curve: none, width: none, dash: none, dots: false, fillOpacity: none, opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none } }),
                    ],
                    left: some({ domain: some(variant("number", { min: 0, max: 100 })), tickValues: some(variant("number", [0, 50, 100])), numTicks: none, format: none, label: none }),
                    right: some({ domain: some(variant("number", { min: 0, max: 40 })), tickValues: none, numTicks: none, format: none, label: none }),
                    height: variant("expanded", null), expandedHeight: none, expandable: false, grid: true, legend: true, tooltip: true,
                })),
            ]),
            rightAxis: true,
        } as unknown as PlanRootValue, "plan-1750-card-rail");
        const card = container.querySelector(rowSel("climate", "data-plan-card"))!;
        // Its right numbers at the left's ticks, inside its plot — and nothing of a rail anywhere on the list.
        expect([...card.querySelectorAll("[data-plan-cardbody] [data-plan-tick-right]")].map((tick) => tick.textContent)).toEqual(["0", "20", "40"]);
        expect(container.querySelector("[data-plan-rail]")).toBeNull();
    });

    test("the shared fold control remains available on both the narrow list and the wide canvas", () => {
        const narrow = renderPlan(fixture(), "plan-632-narrow");
        expect(narrow.container.querySelector("[data-plan-narrow]")).toBeTruthy();
        expect(narrow.container.querySelector("[data-plan-fold-all]")).not.toBeNull();
        cleanup();
        stubWidth(480);
        const wide = renderPlan(fixture(), "plan-632-wide");
        expect(wide.container.querySelector("[data-plan-narrow]")).toBeNull();
        expect(wide.container.querySelector("[data-plan-fold-all]")).not.toBeNull();
    });

    test("opening a hall from the Halls tab reads that hall's events, shows loading while in flight, and draws its events once landed (#1813)", async () => {
        const seriesRequests = () => harness.requests().filter((r) => r.query.get("index") === "plan_narrow_steps_by_hall_week");
        const { container } = await harness.mount(narrowHallsPlan, { storageKey: "plan-1813-open-hall" });
        expect(container.querySelector("[data-plan-narrow]"), container.textContent ?? "").not.toBeNull();
        // Switch to the Halls tab (as on plan-steps, where halls carry no summary strip) and find Hall 12 in window 1.
        fireEvent.click(container.querySelector("[data-plan-tab='groups']")!);
        const hall12Sel = `[data-plan-groupcard=${JSON.stringify(rowKeyOf(entry("halls", "H12")))}]`;
        await waitFor(() => expect(container.querySelector(hall12Sel)).not.toBeNull());
        const hall12 = container.querySelector<HTMLElement>(hall12Sel)!;
        expect(hall12.textContent).toContain("Hall 12");

        // Hold Hall 12's event read in flight so the loading state is observed before the delivery lands.
        const before = seriesRequests().length;
        const hold = harness.e3.hold((r) => r.query.get("index") === "plan_narrow_steps_by_hall_week");
        try {
            fireEvent.click(hall12);
            const bay120Sel = `[data-plan-card=${JSON.stringify(rowKeyOf(entry("bay", "H12", "B-120")))}]`;
            await waitFor(() => expect(container.querySelector(bay120Sel)).not.toBeNull());
            // Opening Hall 12 asks the cell reader for window 1's series cells (never stuck on window 0).
            await waitFor(() => expect(seriesRequests().length).toBeGreaterThan(before));
            await hold.holding;
            await settle();

            const bay120 = () => container.querySelector<HTMLElement>(bay120Sel)!;
            const body = () => bay120().querySelector<HTMLElement>("[data-plan-cardbody]")!;
            expect(body().getAttribute("aria-busy")).toBe("true");
            expect(body().hasAttribute("data-plan-unread")).toBe(true);
            expect(slot(container, "main")?.getAttribute("aria-busy")).toBe("true");
            // The loading bar and the footer's loading line reveal once the reveal clock passes.
            await waitFor(() => {
                const bar = body().querySelector("[data-loading-bar]");
                expect(bar).not.toBeNull();
                expect(bar!.hasAttribute("data-unrevealed")).toBe(false);
            });
            expect(slot(container, "footer")?.textContent).toContain("Loading");

            // Release Hall 12's read: its delivery lands on Bay 120 and the loading state clears.
            await act(async () => { hold.release(); });
            await settle();
            const deliverySel = `[data-event=${JSON.stringify(printEventRef({ kind: "delivery", key: "D-12" }))}]`;
            expect(bay120().querySelector(deliverySel)).not.toBeNull();
            expect(body().getAttribute("aria-busy")).toBeNull();
            expect(body().hasAttribute("data-plan-unread")).toBe(false);
            expect(body().querySelector("[data-loading-bar]")).toBeNull();
        } finally {
            hold.release();
        }
    });

    test("the 'more' button inside an opened hall counts direct group members as the hall's header does, never child rows beneath a machine, and never splits a machine from its child row (#1813)", () => {
        const groupKind: PlanWireRow["kind"] = variant("group", { summary: variant("none", null) });
        const rows: PlanWireRow[] = [
            // Hall 1: 10 bays + 10 presses (each with a Setup child row beneath it) = 20 members, 30 cards.
            planRow("hall1", groupKind, { gutter: gutter("Hall 1") }),
            ...Array.from({ length: 10 }, (_, i) => planRow(`b${i}`, spanKind([]), { parent: "hall1", gutter: gutter(`Bay ${i}`) })),
            ...Array.from({ length: 10 }, (_, i) => [
                planRow(`p${i}`, spanKind([]), { parent: "hall1", gutter: gutter(`Press ${i}`) }),
                planRow(`p${i}-setup`, spanKind([]), { parent: `p${i}`, gutter: gutter("Setup") }),
            ]).flat(),
            // Hall 2: 7 bays + 1 press with a Setup child row = 8 members, 9 cards (boundary at PAGE_ROWS = 8).
            planRow("hall2", groupKind, { gutter: gutter("Hall 2") }),
            ...Array.from({ length: 7 }, (_, i) => planRow(`h2b${i}`, spanKind([]), { parent: "hall2", gutter: gutter(`Bay 2.${i}`) })),
            planRow("h2p0", spanKind([]), { parent: "hall2", gutter: gutter("Press 2.0") }),
            planRow("h2p0-setup", spanKind([]), { parent: "h2p0", gutter: gutter("Setup") }),
            // A third group so Groups is the landing index.
            planRow("hall3", groupKind, { gutter: gutter("Hall 3") }),
            planRow("h3b0", spanKind([]), { parent: "hall3", gutter: gutter("Bay 3.0") }),
        ];
        const { container } = renderPlan(planRoot(rows), "plan-1813-more-count");
        expect(container.querySelector("[data-plan-tab='groups']")!.hasAttribute("data-selected")).toBe(true);

        // Open Hall 1: header says 20 rows; page 1 shows 8 bays → 12 more rows (never 22).
        fireEvent.click(container.querySelector(rowSel("hall1", "data-plan-groupcard"))!);
        expect(container.querySelector("[data-slot='narrowScope']")!.textContent).toContain("20 rows");
        expect(container.querySelectorAll("[data-plan-card]")).toHaveLength(8);
        expect(container.querySelector("[data-plan-more='rows']")!.textContent).toBe("12 more rows");

        // Next page shows 10 bays + 3 presses + 3 Setup rows (16 cards, 13 members) → 7 more rows (never 14).
        fireEvent.click(container.querySelector("[data-plan-more='rows']")!);
        expect(container.querySelectorAll("[data-plan-card]")).toHaveLength(16);
        expect(container.querySelector("[data-plan-more='rows']")!.textContent).toBe("7 more rows");

        // Next page shows 10 bays + 7 presses + 7 Setup rows (24 cards, 17 members) → 3 more rows (never 6).
        fireEvent.click(container.querySelector("[data-plan-more='rows']")!);
        expect(container.querySelectorAll("[data-plan-card]")).toHaveLength(24);
        expect(container.querySelector("[data-plan-more='rows']")!.textContent).toBe("3 more rows");

        // Final page reveals every remaining press and its Setup row; the button disappears.
        fireEvent.click(container.querySelector("[data-plan-more='rows']")!);
        expect(container.querySelectorAll("[data-plan-card]")).toHaveLength(30);
        expect(container.querySelector("[data-plan-more='rows']")).toBeNull();

        // Boundary hall (fresh mount so reveal starts at PAGE_ROWS = 8): 7 bays + 1 press + 1 Setup row = 8 members, 9 cards.
        // The press's Setup row stays attached instead of being stranded past the 8-card cutoff.
        cleanup();
        const boundary = renderPlan(planRoot(rows), "plan-1813-more-boundary");
        fireEvent.click(boundary.container.querySelector(rowSel("hall2", "data-plan-groupcard"))!);
        expect(boundary.container.querySelector("[data-slot='narrowScope']")!.textContent).toContain("8 rows");
        expect(boundary.container.querySelectorAll("[data-plan-card]")).toHaveLength(9);
        expect(boundary.container.querySelector(rowSel("h2p0-setup", "data-plan-card"))).not.toBeNull();
        expect(boundary.container.querySelector("[data-plan-more='rows']")).toBeNull();
    });

    test("the Halls tab keeps revealed halls resident without evicting earlier windows or prefetching far off-screen halls, while the unscoped Rows tab still evicts past maxRows (#1813)", async () => {
        // Controllable IntersectionObserver stub so the test drives visibility of cards and PendingTail as the user scrolls.
        type IoEntry = { target: Element; isIntersecting: boolean };
        const observed = new Set<Element>();
        let ioCallback: ((entries: IntersectionObserverEntry[]) => void) | undefined;
        class FakeIntersectionObserver {
            constructor(cb: IntersectionObserverCallback) { ioCallback = (entries) => cb(entries, this as unknown as IntersectionObserver); }
            observe(el: Element) { observed.add(el); }
            unobserve(el: Element) { observed.delete(el); }
            disconnect() { observed.clear(); }
            takeRecords() { return []; }
            readonly root = null;
            readonly rootMargin = "0px";
            readonly thresholds = [0];
        }
        const realIO = globalThis.IntersectionObserver;
        (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = FakeIntersectionObserver;
        const see = (entries: IoEntry[]) => {
            act(() => {
                ioCallback?.(entries.map(({ target, isIntersecting }) => ({
                    target, isIntersecting,
                } as unknown as IntersectionObserverEntry)));
            });
        };

        try {
            const groupKind: PlanWireRow["kind"] = variant("group", { summary: variant("none", null) });
            const beneath = (hall: string, machine: string): PlanRowId =>
                variant("entry", { series: rowId(hall).value.series, path: [hall, machine] }) as PlanRowId;
            const HALLS = 40;
            const PER_WINDOW = 2;
            const ROWS_PER_HALL = 170; // 2 * (1 + 170) = 342 canvas rows/window → 12 windows exceed DEFAULT_RESIDENCY.maxRows (4000).
            const requested = new Set<number>();
            const windows = new Map<number, ReturnType<typeof makeWindow>>();
            function makeWindow(w: number) {
                const start = w * PER_WINDOW;
                const end = Math.min(HALLS, start + PER_WINDOW);
                const rows: PlanWireRow[] = [];
                for (let h = start; h < end; h++) {
                    const key = `h${h}`;
                    rows.push(planRow(key, groupKind, { gutter: gutter(`Hall ${h}`) }));
                    for (let m = 0; m < ROWS_PER_HALL; m++) {
                        rows.push(planRow(`${key}-m${m}`, spanKind([]), {
                            id: beneath(key, `m${m}`), parent: key, gutter: gutter(`M-${h}-${m}`),
                        }));
                    }
                }
                return [{ fixed: false, parent: none, charts: none, rows }];
            }
            const source = {
                page: (offset: bigint) => {
                    const w = Math.floor(Number(offset) / PER_WINDOW);
                    if (w < 0 || w * PER_WINDOW >= HALLS) return none;
                    requested.add(w);
                    let win = windows.get(w);
                    if (win === undefined) { win = makeWindow(w); windows.set(w, win); }
                    return some({ rows: win, entries: [] });
                },
                total: () => some(BigInt(HALLS)),
                id: "narrow-keep-halls",
                seek: none,
                revision: () => none,
                refresh: () => null,
            };
            const { container } = renderPlan(
                { ...planRoot([]), rows: variant("paged", source), windowEntries: BigInt(PER_WINDOW) } as unknown as PlanRootValue,
                "plan-1813-keep-halls",
            );

            // Switch to the Groups (Halls) tab and wait for the initial window(s) to draw.
            await waitFor(() => expect(container.querySelector("[data-plan-tab='groups']")).not.toBeNull());
            fireEvent.click(container.querySelector("[data-plan-tab='groups']")!);
            await waitFor(() => expect(container.querySelector(rowSel("h0", "data-plan-groupcard"))).not.toBeNull());

            // At the top of the Halls tab, far off-screen halls have NOT been fetched ahead of the user.
            expect(requested.has(15)).toBe(false);
            expect(requested.has(19)).toBe(false);

            // Walk through every hall by revealing "more" and scrolling the last visible group card / tail into view.
            for (let step = 0; step < 30; step++) {
                const cards = [...container.querySelectorAll<HTMLElement>("[data-plan-groupcard]")];
                const lastCard = cards[cards.length - 1];
                if (lastCard !== undefined && observed.has(lastCard)) {
                    see([{ target: lastCard, isIntersecting: true }]);
                }
                const tail = container.querySelector<HTMLElement>("[data-plan-more='source']");
                if (tail !== null && observed.has(tail)) {
                    see([{ target: tail, isIntersecting: true }]);
                }
                const moreBtn = container.querySelector<HTMLElement>("[data-plan-more='groups']");
                if (moreBtn !== null) {
                    fireEvent.click(moreBtn);
                    continue;
                }
                if (container.querySelector(rowSel(`h${HALLS - 1}`, "data-plan-groupcard")) !== null) break;
            }

            // Every revealed hall from h0 to h39 stays resident in the Halls tab — none evicted.
            const renderedKeys = [...container.querySelectorAll("[data-plan-groupcard]")]
                .map((el) => testKeyOf(el.getAttribute("data-plan-groupcard")!));
            expect(renderedKeys).toHaveLength(HALLS);
            expect(renderedKeys[0]).toBe("h0");
            expect(renderedKeys[HALLS - 1]).toBe(`h${HALLS - 1}`);

            // Opening the last hall and returning to Groups still keeps every revealed hall resident.
            fireEvent.click(container.querySelector(rowSel(`h${HALLS - 1}`, "data-plan-groupcard"))!);
            await waitFor(() => expect(container.querySelector("[data-slot='narrowScope']")?.textContent).toContain(`Hall ${HALLS - 1}`));
            fireEvent.click(container.querySelector("[data-plan-back]")!);
            await waitFor(() => expect(container.querySelectorAll("[data-plan-groupcard]")).toHaveLength(HALLS));
            expect(container.querySelector(rowSel("h0", "data-plan-groupcard"))).not.toBeNull();

            // Guardrail: switching to the unscoped Rows tab resumes normal maxRows eviction so earlier windows are trimmed.
            fireEvent.click(container.querySelector("[data-plan-tab='rows']")!);
            await waitFor(() => expect(container.querySelector("[data-plan-tab='rows']")!.hasAttribute("data-selected")).toBe(true));
            await waitFor(() => expect(container.querySelector(rowSel("h0", "data-plan-section"))).toBeNull());
        } finally {
            (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = realIO;
        }
    });

    test("on phone with no issues, the session row shows 'No changes' without a disabled '0 issues' warning-triangle button (#1813)", async () => {
        const { container } = await harness.mount(narrowHallsPlan, { storageKey: "plan-1813-no-zero-issues-warning" });
        const history = container.querySelector<HTMLElement>("[data-frame-slot='sessionRow'] [data-slot='history'][data-history-form='phone']");
        expect(history).not.toBeNull();
        expect(history!.querySelector("[data-history-summary]")?.textContent).toBe("No changes");
        expect(history!.querySelector('button[aria-label="0 issues"]')).toBeNull();
        expect(history!.querySelector('svg[data-icon="triangle-exclamation"]')).toBeNull();
        expect([...history!.querySelectorAll<HTMLButtonElement>("button")].map((b) => b.getAttribute("aria-label")))
            .toEqual(["Undo", "Redo", "Discard", "More", "Save", "Automatic saving"]);
    });
});
