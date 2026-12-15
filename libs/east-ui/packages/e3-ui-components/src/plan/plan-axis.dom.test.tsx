/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Plan typed-axis DOM tests (#631) — every row kind on every axis kind, and
 * the chrome each kind mounts: a window written as the record Slice's range of
 * the axis's arm, half-open (#1344), over the Plan's records on e3 itself
 * (`rail.test-utils.ts`, #1376) — the vans by their days, the orders by their
 * whole ones, the dated rows by their dates. A canvas persists its toggles
 * under its storageKey (#813), and the harness clears them after each test.
 *
 * (Split out of `plan.dom.test.tsx`, #815.)
 */

import { describe, test, expect } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { variant, some, none } from "@elaraai/east";
import { Slice, type RecordSliceAffordance } from "@elaraai/east-ui/internal";
import { system } from "@elaraai/east-ui-components";
import { recordSliceWindow } from "@elaraai/east-ui-components/internal";
import { Data } from "@elaraai/e3-ui/internal";
import * as records from "@elaraai/e3-ui/examples/plan/plan-records";
import { e3Harness, settle } from "../e3-web-mount.test-utils.js";
import { EastChakraPlan, type PlanRootValue } from "./index.js";
import type { PlanWireRow } from "./model.js";
import type { PlanInstantValue } from "./instant.js";
import { blocksSource, oneBlock, keySurface, rowId, rowSel } from "./plan.test-utils.js";
import { RAIL_MODULES, bindRail, type Rail } from "./rail.test-utils.js";

e3Harness(RAIL_MODULES, { measure: false });

const W27 = new Date("2026-06-29T00:00:00Z");           // Monday, ISO week 27
const W39 = new Date("2026-09-21T00:00:00Z");           // exclusive max → 12 weeks
const NOW = new Date("2026-08-12T00:00:00Z");
/** Instants on each arm — REAL East variant values, as the decoder yields them (#631). */
const t = (d: Date): PlanInstantValue => variant("time", d) as PlanInstantValue;
const n = (v: number): PlanInstantValue => variant("number", v) as PlanInstantValue;
const o = (v: string): PlanInstantValue => variant("ordinal", v) as PlanInstantValue;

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

/** One WIRE row, as the source serves it — named by its test key (#822). */
function planRow(key: string, kind: unknown, opts?: { parent?: string; gutter?: unknown; expand?: unknown; collapsed?: boolean }): PlanWireRow {
    return {
        id: rowId(key),
        parent: opts?.parent !== undefined ? some(rowId(opts.parent)) : none,
        gutter: opts?.gutter ?? gutter(key),
        kind,
        collapsed: opts?.collapsed === true,
        pinned: false, height: none, status: none,
        expand: opts?.expand !== undefined ? some(opts.expand) : none,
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

// The stored table form is ALWAYS series — this wraps plain cells the way
// the factory's `cells` sugar does (one unstyled series).
function tableKindOf(cells: unknown[], opts?: { aggregate?: boolean; emphasis?: string }) {
    return variant("table", {
        series: cells.length > 0
            ? [{ cells, format: none, tone: none, strong: false, rollup: false, fold: variant("sum", null) }]
            : [],
        split: variant("horizontal", null),
        aggregate: opts?.aggregate === true ? some(variant("sum", null)) : none,
        format: none,
        emphasis: variant(opts?.emphasis ?? "body", null),
    });
}

describe("Plan typed axis (#631) — every row kind on every axis kind", () => {
    const PHASES = Array.from({ length: 12 }, (_u, i) => `P${i + 1}`);
    // Three 12-bucket axes; "bucket 2" and "bucket 5" on each arm. On an
    // ordinal axis an interval END names its LAST bucket (inclusive), so
    // [P3, P5] is three columns — the same width as W29..W32 and 3..6.
    const AXES = {
        time: {
            axis: variant("time", { mode: variant("resolution", { window: some({ min: W27, max: W39 }), resolution: variant("week", null), resolutions: [] }), now: none, format: none, bounds: none }),
            at2: t(new Date("2026-07-13Z")), at5: t(new Date("2026-08-03Z")), tick2: "W29",
        },
        number: {
            axis: variant("number", { window: some({ min: 1, max: 13 }), step: 1, now: none, format: none }),
            at2: n(3), at5: n(6), tick2: "3",
        },
        ordinal: {
            axis: variant("ordinal", { values: PHASES, now: none }),
            at2: o("P3"), at5: o("P5"), tick2: "P3",
        },
    } as const;
    const rowsFor = (a: { at2: PlanInstantValue; at5: PlanInstantValue }) => [
        planRow("span", spanKind([{
            key: "r", start: a.at2, end: a.at5, label: "R", quantity: none,
            state: variant("actual", null), status: none, moved: none, icon: none,
        }])),
        planRow("buckets", variant("buckets", {
            lanes: [],
            events: [{ key: "e", at: a.at2, lane: none, label: none, icon: none, state: variant("confirmed", null),
                status: none, color: none, colorPalette: none, stretch: none, content: none, animation: none }],
            markers: [],
        })),
        planRow("chart", variant("chart", {
            layers: [variant("column", {
                points: [{ t: a.at2, y: 5 }], axis: variant("left", null), breach: none, fold: variant("sum", null),
                style: { label: none, color: none, curve: none, width: none, dash: none, dots: false, fillOpacity: none, opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none },
            })],
            left: none, right: none, height: variant("spark", null), expandedHeight: none, expandable: false,
            grid: true, legend: true, tooltip: true,
        })),
        planRow("heat", variant("heat", {
            cells: variant("heat", {
                cells: [{ at: a.at2, value: some(50), label: some("50") }],
                scale: { min: some(0), max: some(100), warnAt: none }, fold: variant("mean", null), format: none,
            }),
            aggregate: none, scale: none,
        })),
        planRow("table", tableKindOf([{ at: a.at2, value: some(7), text: none, tone: none }])),
        planRow("cards", variant("cards", {
            chips: [{ key: "c", from: a.at2, to: a.at5, label: "C", state: variant("confirmed", null), status: none, icon: none }],
        })),
        planRow("events", variant("events", {
            marks: [{ key: "m", at: a.at2, kind: variant("milestone", null), status: none, icon: none, label: none }],
        })),
        planRow("group", variant("group", {
            summary: variant("cells", variant("heat", {
                cells: [{ at: a.at2, value: some(80), label: some("80") }],
                scale: { min: some(0), max: some(100), warnAt: none }, fold: variant("mean", null), format: none,
            })),
        }), { collapsed: true }),
    ];

    for (const [kind, a] of Object.entries(AXES)) {
        test(`${kind}: the eight kinds position by bucket index / fraction on a 12-bucket ${kind} axis`, () => {
            const { container } = renderPlan(planRoot(rowsFor(a), { axis: a.axis }), `plan-631-${kind}`);
            const q = (sel: string) => container.querySelector(sel);
            // Continuous kinds at fraction 2/12; quantised kinds in bucket 2.
            expect(q(`${rowSel("span")} [data-run="r"]`)!.getAttribute("data-plan-frac")).toBe("0.1667");
            expect(q(`${rowSel("buckets")} [data-plan-cell="2:0"]`)).toBeTruthy();
            // The column rect's x = (2/12 + 0.18/12) × 1000 viewBox units.
            expect(parseFloat(q(`${rowSel("chart")} svg rect`)!.getAttribute("x")!)).toBeCloseTo(181.67, 1);
            expect(q(`${rowSel("heat")} [data-plan-bucket="2"]`)).toBeTruthy();
            expect(q(`${rowSel("table")} [data-plan-bucket="2"]`)).toBeTruthy();
            expect(q(`${rowSel("cards")} [data-chip="c"]`)!.getAttribute("data-plan-frac")).toBe("0.1667");
            expect(q(`${rowSel("events")} [data-mark="m"]`)!.getAttribute("data-plan-frac")).toBe("0.1667");
            expect(q(`${rowSel("group", "data-plan-group")} [data-plan-bucket="2"]`)).toBeTruthy();
            // Twelve ruler ticks whatever the kind, labelled in the kind's vocabulary.
            const labels = [...container.querySelectorAll('[data-slot="rulerTick"]')].map((e) => e.textContent);
            expect(labels).toHaveLength(12);
            expect(labels[2]).toBe(a.tick2);
        });
    }

    test("a row whose instants ride another arm renders IN PLACE as a diagnostic naming the arm — the canvas draws on (#631, #811)", () => {
        const { container } = renderPlan(planRoot([
            planRow("ok", spanKind([{
                key: "r", start: n(3), end: n(6), label: "R", quantity: none,
                state: variant("actual", null), status: none, moved: none, icon: none,
            }])),
            // Time instants on a number axis — the Planner's single-axis-kind rule.
            planRow("m1", spanKind([run("x", W27, new Date("2026-07-13Z"), variant("actual", null))])),
        ], { axis: AXES.number.axis }), "plan-631-mismatch");
        const diag = container.querySelector(`${rowSel("m1")} [data-plan-diagnostic]`)!;
        expect(diag).toBeTruthy();
        expect(diag.getAttribute("data-plan-diagnostic")).toBe("time");
        expect(diag.textContent).toBe("AXIS MISMATCH — this row carries time instants; the axis is number");
        // Nothing is drawn somewhere wrong: the mismatched row places no mark...
        expect(container.querySelector('[data-run="x"]')).toBeNull();
        // ...while the rest of the canvas draws, and the toolbar counts it.
        expect(container.querySelector(`${rowSel("ok")} [data-run="r"]`)).toBeTruthy();
        const chip = container.querySelector('[data-plan-diagnostics="rows"]')!;
        expect(chip.getAttribute("data-count")).toBe("1");
        expect(chip.textContent).toBe("1 row skipped");
    });
});

describe("Plan typed axis (#631) — chrome per kind", () => {
    const numberAxis = variant("number", { window: some({ min: 1, max: 9 }), step: 1, now: some(5), format: none });
    /** The rail over the vans — leaving on day 1 and day 12 — their `FLOAT` days the window, `[1, 9)`. */
    const vansRail = (key: string, affordances: readonly RecordSliceAffordance[]): Promise<Rail> => bindRail(() => Slice.bindRecords(key, {
        vans: {
            source: Data.bindPaged(records.planDayVans, { indexes: ["plan_day_vans_by_day"] }),
            fields: { day: { label: "Day" } }, range: "day", initial: { day: { from: 1.0, to: 9.0 } },
        },
    }), affordances);
    /** The rail over the orders — one a day, day 1 to day 12 — their `INTEGER` days the window, `[1, 9)`. */
    const ordersRail = (key: string): Promise<Rail> => bindRail(() => Slice.bindRecords(key, {
        orders: {
            source: Data.bindPaged(records.planDayOrders, { indexes: ["plan_day_orders_by_day"] }),
            fields: { day: { label: "Day" } }, range: "day", initial: { day: { from: 1n, to: 9n } },
        },
    }), []);
    const ticks = (container: HTMLElement) =>
        [...container.querySelectorAll('[data-slot="rulerTick"]')].map((e) => e.textContent);

    test("a number axis rules 1 … 8 with the NOW divider, mounts no resolution segment, and brushes the source's FLOAT range, written on release", async () => {
        const rail = await vansRail("plan.631.brush", ["brush", "resolution"]);
        const window = () => recordSliceWindow(rail.part("vans"));
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([]))], {
            axis: numberAxis,
            slice: some(rail.chrome),
        }), "plan-631-number");
        // The horizon is the vans' days' extent, read from e3: the strip draws once it has landed.
        await settle();
        expect(ticks(container)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
        expect(screen.getByText("NOW")).toBeTruthy();
        // `step` is the declaration — there is no unit to switch.
        expect(container.querySelector("[data-slot='seg']")).toBeNull();
        // The horizon spans the DOMAIN, not the window, in WHOLE steps: days
        // 1..12 are twelve steps, `[1, 13)` (#949).
        expect(screen.getByText("HORIZON · 12 STEPS")).toBeTruthy();
        const track = container.querySelector("[data-brush-track]") as HTMLElement;
        Object.defineProperty(track, "getBoundingClientRect", {
            value: () => ({ left: 0, top: 0, right: 1200, bottom: 32, width: 1200, height: 32, x: 0, y: 0, toJSON: () => ({}) }),
        });
        // The applied window 1..9 spans the first 8/12 of the track (0..800px).
        // Grab its body at 400 and slide +100px = one step: the draft snaps to
        // 2..10 on the strip, and the source keeps its window until the release
        // writes it — as its `float` range, half-open (#1344).
        fireEvent.pointerDown(track, { clientX: 400, pointerId: 1, buttons: 1 });
        fireEvent.pointerMove(track, { clientX: 500, pointerId: 1, buttons: 1 });
        expect(window()).toEqual({ kind: "float", min: 1, max: 9 });
        fireEvent.pointerUp(track, { pointerId: 1 });
        await waitFor(() => expect(window()).toEqual({ kind: "float", min: 2, max: 10 }));
        // The canvas followed: the ruler now reads 2 … 9.
        expect(ticks(container)).toEqual(["2", "3", "4", "5", "6", "7", "8", "9"]);
    });

    test("[ / ] and n write a number axis's window as the source's float range — half-open, and read back whole", async () => {
        const rail = await vansRail("plan.631.keys", []);
        const window = () => recordSliceWindow(rail.part("vans"));
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([]))], {
            axis: numberAxis, slice: some(rail.chrome),
        }), "plan-631-keys");
        const surface = keySurface(container);
        fireEvent.keyDown(surface, { key: "]" });
        expect(window()).toEqual({ kind: "float", min: 2, max: 10 });
        // Each pan starts from the window READ BACK — whole steps, so a
        // round trip lands exactly where it began, with no shortfall carried.
        fireEvent.keyDown(surface, { key: "[" });
        expect(window()).toEqual({ kind: "float", min: 1, max: 9 });
        expect(ticks(container)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
        // n re-derives the window on step edges with the same column count,
        // now (5) a third of the way in: 5 − ⌊8/3⌋ = 3 → [3, 11).
        fireEvent.keyDown(surface, { key: "n" });
        expect(window()).toEqual({ kind: "float", min: 3, max: 11 });
    });

    test("an INTEGER field's window is written on whole values — `[1, 9)` the eight days 1 … 8 — and read back whole", async () => {
        // The eight days 1 … 8, the window half-open as every record range is.
        const rail = await ordersRail("plan.949.integer");
        const part = rail.part("orders");
        const window = () => recordSliceWindow(part);
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([]))], {
            axis: variant("number", { window: none, step: 1, now: some(5), format: none }),
            slice: some(rail.chrome),
        }), "plan-949-integer");
        // `[1, 9)` is eight columns — the source's range IS the grid.
        expect(ticks(container)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
        fireEvent.keyDown(keySurface(container), { key: "]" });
        expect(window()).toEqual({ kind: "integer", min: 2, max: 10 });
        expect(part.read().where.get("day")).toEqual(variant("range", { from: "2", to: "10" }));
        expect(ticks(container)).toEqual(["2", "3", "4", "5", "6", "7", "8", "9"]);
    });

    test("an ordinal axis rules its values with NOW on the named phase; the brush never mounts and the window keys idle", async () => {
        // A DATETIME source with the brush affordance — the dated rows, W27's
        // and W39's: the arm a time axis would brush; an ordinal axis has no
        // arm to speak, so the strip does not mount and a pan writes nothing.
        const rail = await bindRail(() => Slice.bindRecords("plan.631.ordinal", {
            dated: {
                source: Data.bindPaged(records.planDatedRows, { indexes: ["plan_dated_rows_by_at"] }),
                fields: { at: { label: "At" } }, range: "at", initial: { at: { from: W27, to: W39 } },
            },
        }), ["brush"]);
        const part = rail.part("dated");
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([]))], {
            axis: variant("ordinal", { values: ["PREPRESS", "PLATES", "PRINT", "FINISH", "BIND", "DELIVER"], now: some("PRINT") }),
            slice: some(rail.chrome),
        }), "plan-631-ordinal");
        await settle();
        expect(ticks(container)).toEqual(["PREPRESS", "PLATES", "PRINT", "FINISH", "BIND", "DELIVER"]);
        expect(screen.getByText("NOW")).toBeTruthy();
        expect(container.querySelector("[data-slot='horizon']")).toBeNull();
        expect(container.querySelector("[data-brush-track]")).toBeNull();
        fireEvent.keyDown(keySurface(container), { key: "]" });
        expect(recordSliceWindow(part)).toEqual({ kind: "datetime", min: W27.getTime(), max: W39.getTime() });
        expect(ticks(container)[0]).toBe("PREPRESS");
    });
});
