/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the Plan's modules load east-ui-components' entry,
 * which needs one as it loads (#1177).
 */

/**
 * The renderer-side derivations (`derive.ts`) — rollup bands, heat / table
 * aggregates, their cost at scale (#810), diagnostic rows (#811, #822), and a
 * chart folded as its row draws, once a period (#1798).
 *
 * (Split out of `model.test.ts` with the module it tests, #815.)
 */

import { describe, test, expect } from "vitest";
import { SortedMap, StringType, compareFor, some, none, variant } from "@elaraai/east";
import {
    rowHeight, deriveBands, deriveHeatCells, deriveTableCells, derivePlan, indexRows, stableDerived, toCanvasRows, windowRestHeight,
    axisKindMismatches, HEAT_ROW_H, ROW_H, ROW_H_DENSE, GROUP_STRIP_H, GROUP_H, type PlanParentSubtotals, type PlanRowValue,
    type PlanWireRow, type VisibleRow,
} from "./model.js";
import { setChartFoldProbe } from "./derive.js";
import type { PlanInstantValue } from "./instant.js";
import { planScale } from "./scale.js";
import { PLAN_WORDS } from "./words.js";
import { rowId, rowKey } from "./plan.test-utils.js";
import { entry } from "./row-id.test-utils.js";

/** Instants on each arm — REAL East variant values, as the decoder yields them (#631). */
const t = (d: Date): PlanInstantValue => variant("time", d) as PlanInstantValue;
const n = (v: number): PlanInstantValue => variant("number", v) as PlanInstantValue;
const o = (v: string): PlanInstantValue => variant("ordinal", v) as PlanInstantValue;

function visible(r: PlanRowValue, opts?: { collapsed?: boolean }): VisibleRow {
    return { row: r, depth: 0, collapsed: opts?.collapsed === true };
}
const spanKind = variant("span", { runs: [], decisions: [], ports: [], rollup: none });

/** A decoded quantity — a value in a unit, printed plainly (#824). */
const qty = (value: number, unit: string = "k sheets") => ({ value, unit: some(unit), format: none, text: none });
/** A heat scale value — every bound `none` unless given. */
const hscale = (min?: number, max?: number, warnAt?: number) => ({
    min: min !== undefined ? some(min) : none,
    max: max !== undefined ? some(max) : none,
    warnAt: warnAt !== undefined ? some(warnAt) : none,
});
/** A heat cells arm — its cells on a scale, folding by `fold` (#824). */
const heatArm = (cells: unknown[], scale = hscale(), fold = "mean") =>
    variant("heat", { cells, scale, fold: variant(fold, null), format: none });
/** A plain table series — no style, folding by `fold`. */
const series = (cells: unknown[], fold = "sum") =>
    ({ cells, format: none, tone: none, strong: false, rollup: false, fold: variant(fold, null) });

// ── Derivations (§4.2 — the semantics the IR used to precompute) ────────────

const W27 = new Date("2026-06-29T00:00:00Z");
const W28 = new Date("2026-07-06T00:00:00Z");
const W29 = new Date("2026-07-13T00:00:00Z");
const W30 = new Date("2026-07-20T00:00:00Z");
const W31 = new Date("2026-07-27T00:00:00Z");
const W32 = new Date("2026-08-03T00:00:00Z");

function mkRun(key: string, start: Date, end: Date, state: unknown, amount?: number, unit: string = "k sheets") {
    return {
        key, start: t(start), end: t(end), label: key,
        quantity: amount !== undefined ? some(qty(amount, unit)) : none,
        state, status: none, moved: none, icon: none,
    } as unknown as Parameters<typeof deriveBands>[0][number];
}

describe("Plan derived bands (§4·K1 rollups)", () => {
    test("union merges overlaps with peak concurrency, summed qty and pessimistic state", () => {
        const bands = deriveBands([
            mkRun("ra", W27, W29, variant("actual", null), 96),
            mkRun("rb", W28, W30, variant("confirmed", null), 50),
            mkRun("rc", W31, W32, variant("proposed", variant("recommended", null)), 88),
        ], "union");
        expect(bands).toHaveLength(2);
        expect(bands[0]).toMatchObject({ from: t(W27), to: t(W30), count: 2, quantity: "146 k sheets" });
        expect((bands[0]!.state as { type: string }).type).toBe("confirmed");   // rank 2 < actual 3
        expect(bands[1]).toMatchObject({ from: t(W31), to: t(W32), count: 1, quantity: "88 k sheets" });
    });

    test("rejected runs are excluded; a member with no quantity suppresses the total", () => {
        const bands = deriveBands([
            mkRun("r1", W27, W28, variant("actual", null)),
            mkRun("r2", W29, W30, variant("rejected", null), 10),
        ], "union");
        expect(bands).toHaveLength(1);
        expect(bands[0]!.from).toEqual(t(W27));
        expect(bands[0]!.quantity).toBeUndefined();
    });

    test("byStatus keeps overlapping runs of different states in separate bands", () => {
        const bands = deriveBands([
            mkRun("r1", W27, W29, variant("actual", null)),
            mkRun("r2", W28, W30, variant("confirmed", null)),
        ], "byStatus");
        expect(bands).toHaveLength(2);
        expect((bands[0]!.state as { type: string }).type).toBe("actual");
        expect((bands[1]!.state as { type: string }).type).toBe("confirmed");
    });

    test("quantities total UNIT BY UNIT — sheets never add to hours; each total prints through its first member's format (#824)", () => {
        const pct = variant("number", { minimumFractionDigits: some(1n), maximumFractionDigits: some(1n), signDisplay: none });
        const bands = deriveBands([
            mkRun("ra", W27, W29, variant("confirmed", null), 96),
            mkRun("rb", W28, W30, variant("confirmed", null), 12, "h"),
            mkRun("rc", W28, W29, variant("confirmed", null), 112),
            { ...mkRun("rd", W28, W29, variant("confirmed", null)), quantity: some({ value: 4.25, unit: some("m"), format: some(pct), text: none }) },
        ], "union");
        expect(bands).toHaveLength(1);
        // One total per unit, in the order the units first appear; `m` prints
        // through its member's one-decimal format, the rest plainly.
        expect(bands[0]!.quantity).toBe("208 k sheets · 12 h · 4.3 m");
        // A member's caption override is a caption — its value still totals.
        const told = deriveBands([
            { ...mkRun("x", W27, W28, variant("confirmed", null)), quantity: some({ value: 24, unit: some("k sheets"), format: none, text: some("−24 k sheets") }) },
            mkRun("y", W27, W28, variant("confirmed", null), 6),
        ], "union");
        expect(told[0]!.quantity).toBe("30 k sheets");
    });
});

/**
 * One canvas row at a key, optionally parented. The derivations treat keys as
 * opaque, so these rows key by the test's own words rather than by their ids'
 * canonical text — every map below reads `"mid"`, not the id printed.
 */
function trow(key: string, parent: string | undefined, kind: unknown, opts?: { collapsed?: boolean }): PlanRowValue {
    return {
        id: rowId(key),
        key,
        parent: parent !== undefined ? some(parent) : none,
        gutter: { label: key, id: false, sub: none, value: none, meta: none, stacked: false, swatches: [] },
        kind,
        collapsed: opts?.collapsed === true,
        pinned: false, height: none, status: none, expand: none,
        duplicateOf: undefined,
    } as unknown as PlanRowValue;
}

/** One WIRE row, for the tests that need the stream's own keying. */
function wire(key: string, parent: string | undefined, kind: unknown): PlanWireRow {
    return {
        id: rowId(key),
        parent: parent !== undefined ? some(rowId(parent)) : none,
        gutter: { label: key, id: false, sub: none, value: none, meta: none, stacked: false, swatches: [] },
        kind,
        collapsed: false, pinned: false, height: none, status: none, expand: none,
    } as unknown as PlanWireRow;
}

/** `gp → (mid → a, b), leaf` — two declared-subtotal levels over raw cells. */
function nestedTableRows(): PlanRowValue[] {
    const tableKind = (cells: unknown[], aggregate: boolean) => variant("table", {
        series: cells.length > 0 ? [series(cells)] : [],
        split: variant("horizontal", null),
        aggregate: aggregate ? some(variant("sum", null)) : none,
        format: none,
        emphasis: variant("body", null),
    });
    const cell = (at: Date, v: number) => ({ at: t(at), value: some(v), text: none, tone: none });
    return [
        trow("gp", undefined, tableKind([], true)),
        trow("mid", "gp", tableKind([], true)),
        trow("a", "mid", tableKind([cell(W27, 96)], false)),
        trow("b", "mid", tableKind([cell(W27, 54)], false)),
        trow("leaf", "gp", tableKind([cell(W27, 10)], false)),
    ];
}

describe("Plan derived heat / table aggregates", () => {
    test("heat mean skips no-data cells and labels through the shared formatter", () => {
        const cells = deriveHeatCells([
            { at: t(W27), value: some(40), label: none },
            { at: t(W27), value: some(60), label: none },
            { at: t(W28), value: some(60), label: none },
            { at: t(W28), value: none, label: none },
        ] as unknown as Parameters<typeof deriveHeatCells>[0], "mean");
        expect(cells).toHaveLength(2);
        expect(cells[0]).toMatchObject({ value: some(50), label: some("50") });
        expect(cells[1]).toMatchObject({ value: some(60) });
    });

    test("declared parents nest — a grandparent aggregates its children's DERIVED cells", () => {
        const derived = derivePlan(indexRows(nestedTableRows()));
        expect(derived.tableSeries.get("mid")![0]!.cells[0]).toMatchObject({ value: some(150) });
        expect(derived.tableSeries.get("gp")![0]!.cells[0]).toMatchObject({ value: some(160) });    // 150 derived + 10 leaf
    });

    test("the walk follows the TREE, not the container order (#568, #822)", () => {
        // The stream puts a parent before its subtree, but not always right
        // before it (`views` puts an entry's children after all of its view
        // rows), and a keyed collection once sorted parents after children.
        // Feeding a bottom-up aggregation the wrong order produces WRONG
        // NUMBERS, not an error — this guards `derivePlan`'s post-order
        // traversal. Same rows, three orders (depth-first, key order, and
        // reversed), identical results.
        const depthFirst = nestedTableRows();
        const keyOrder = [...depthFirst].sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
        const reversed = [...depthFirst].reverse();
        expect(keyOrder.map((r) => r.key)).toEqual(["a", "b", "gp", "leaf", "mid"]);   // parents interleaved
        const fromDepthFirst = derivePlan(indexRows(depthFirst));
        for (const order of [keyOrder, reversed]) {
            const derived = derivePlan(indexRows(order));
            expect(derived.tableSeries.get("mid")![0]!.cells[0]).toMatchObject({ value: some(150) });
            expect(derived.tableSeries.get("gp")![0]!.cells[0]).toMatchObject({ value: some(160) });
            expect(derived.tableSeries).toEqual(fromDepthFirst.tableSeries);
        }
    });

    test("a subtotal mirrors its members' SHAPE — every position rolls up, not just the first", () => {
        // The defect this replaced: `rollup` defaulted to "the first series",
        // so a parent over two-position children printed one number per bucket
        // and looked complete. A subtotal that silently drops a column is worse
        // than no subtotal.
        const multi = (a: number, b: number) => variant("table", {
            series: [
                { ...series([{ at: t(W27), value: some(a), text: none, tone: none }]), strong: true },
                { ...series([{ at: t(W27), value: some(b), text: none, tone: none }]), tone: some(variant("muted", null)) },
            ],
            split: variant("horizontal", null), aggregate: none, format: none,
            emphasis: variant("body", null),
        });
        const empty = variant("table", {
            series: [], split: variant("horizontal", null),
            aggregate: some(variant("sum", null)), format: none, emphasis: variant("body", null),
        });
        const derived = derivePlan(indexRows([
            trow("p", undefined, empty),
            trow("x", "p", multi(96, -8)),
            trow("y", "p", multi(54, -2)),
        ]));
        const positions = derived.tableSeries.get("p")!;
        expect(positions).toHaveLength(2);
        expect(positions[0]!.cells[0]).toMatchObject({ value: some(150) });
        expect(positions[1]!.cells[0]).toMatchObject({ value: some(-10) });
        // ...and each derived position wears its members' declarations, so the
        // subtotal is styled like the numbers it totals.
        expect(positions[0]!.strong).toBe(true);
        expect(positions[1]!.tone).toEqual(some(variant("muted", null)));
    });

    test("`rollup: true` still NARROWS — an author can say which position is the number", () => {
        const flagged = (a: number, b: number) => variant("table", {
            series: [
                { ...series([{ at: t(W27), value: some(a), text: none, tone: none }]), rollup: true },
                series([{ at: t(W27), value: some(b), text: none, tone: none }]),
            ],
            split: variant("horizontal", null), aggregate: none, format: none,
            emphasis: variant("body", null),
        });
        const empty = variant("table", {
            series: [], split: variant("horizontal", null),
            aggregate: some(variant("sum", null)), format: none, emphasis: variant("body", null),
        });
        const derived = derivePlan(indexRows([
            trow("p", undefined, empty),
            trow("x", "p", flagged(96, -8)),
            trow("y", "p", flagged(54, -2)),
        ]));
        const positions = derived.tableSeries.get("p")!;
        expect(positions).toHaveLength(1);                                   // the Δ is commentary
        expect(positions[0]!.cells[0]).toMatchObject({ value: some(150) });
    });

    test("a VERTICAL subtotal grows for its DERIVED positions, not its (empty) own", () => {
        // A subtotal parent carries no series of its own — they are derived —
        // so estimating from `kind.value.series.length` would call a two-line
        // stack one line and render taller than the virtualizer was told.
        // THREE positions, so the stack clears the shared 32px default and the
        // derived width is observable as a height difference.
        const vmulti = (a: number, b: number, c: number) => variant("table", {
            series: [
                series([{ at: t(W27), value: some(a), text: none, tone: none }]),
                series([{ at: t(W27), value: some(b), text: none, tone: none }]),
                series([{ at: t(W27), value: some(c), text: none, tone: none }]),
            ],
            split: variant("vertical", null), aggregate: none, format: none, emphasis: variant("body", null),
        });
        const parent = variant("table", {
            series: [], split: variant("vertical", null),
            aggregate: some(variant("sum", null)), format: none, emphasis: variant("body", null),
        });
        const rows = [trow("p", undefined, parent), trow("x", "p", vmulti(1, 2, 3))];
        const index = indexRows(rows);
        const derived = derivePlan(index);
        const pv = visible(index.byKey.get("p")!);
        // Without the derived width it estimates the shared default.
        expect(rowHeight(pv, false, new Set())).toBe(ROW_H);
        // With it, the same 6 + n×11 the members use.
        expect(rowHeight(pv, false, new Set(), undefined, derived)).toBe(39);
    });

    test("a group's member count is DERIVED, not carried by the IR (#568)", () => {
        // A count is an aggregate like any other: the renderer counts the
        // members the group actually has.
        const band: PlanWireRow["kind"] = variant("group", { summary: variant("none", null) });
        const group = (key: string, parent?: string) => trow(key, parent, band);
        const rows = [
            group("g"),
            trow("m1", "g", spanKind),
            trow("m2", "g", spanKind),
            group("nested", "g"),
            trow("m3", "nested", spanKind),
        ];
        const derived = derivePlan(indexRows(rows));
        expect(derived.groupMembers.get("g")).toBe(3);          // m1, m2 and the nested group
        expect(derived.groupMembers.get("nested")).toBe(1);
    });

    test("ordinal cells derive in DECLARED order when the axis's index is given; without it, insertion order (#631)", () => {
        const PH = new Map([["PREPRESS", 0], ["PLATES", 1], ["PRINT", 2], ["FINISH", 3]]);
        const cells = [
            { at: o("FINISH"), value: some(4), label: none },
            { at: o("PLATES"), value: some(1), label: none },
            { at: o("PLATES"), value: some(3), label: none },
            { at: o("PREPRESS"), value: some(9), label: none },
        ] as unknown as Parameters<typeof deriveHeatCells>[0];
        expect(deriveHeatCells(cells, "mean", PH).map((c) => (c.at.type === "ordinal" ? c.at.value : "?")))
            .toEqual(["PREPRESS", "PLATES", "FINISH"]);
        expect(deriveHeatCells(cells, "mean", PH)[1]).toMatchObject({ value: some(2) });
        // The ledger's height measure derives without the axis — order is
        // insertion, the numbers are the same.
        expect(deriveHeatCells(cells, "mean").map((c) => (c.at.type === "ordinal" ? c.at.value : "?")))
            .toEqual(["FINISH", "PLATES", "PREPRESS"]);
        // Number instants order numerically, no map needed.
        const nums = [
            { at: n(3), value: some(1), text: none, tone: none },
            { at: n(1), value: some(2), text: none, tone: none },
        ] as unknown as Parameters<typeof deriveTableCells>[0];
        expect(deriveTableCells(nums, "sum").map((c) => (c.at.type === "number" ? c.at.value : NaN))).toEqual([1, 3]);
    });

    test("ordinal rollup bands close on the END's own bucket — an end names its last bucket (#631)", () => {
        const PH = new Map([["PREPRESS", 0], ["PLATES", 1], ["PRINT", 2], ["FINISH", 3], ["BIND", 4]]);
        const run = (key: string, start: string, end: string) => ({
            key, start: o(start), end: o(end), label: key,
            quantity: none, state: variant("confirmed", null), status: none, moved: none, icon: none,
        }) as unknown as Parameters<typeof deriveBands>[0][number];
        // [PREPRESS, PLATES] and [PRINT, FINISH] touch at the PLATES|PRINT edge — on a
        // half-open axis they would merge; with inclusive ends PLATES is covered
        // by the first run, so PRINT starts a NEW band.
        const bands = deriveBands([run("a", "PREPRESS", "PLATES"), run("b", "PRINT", "FINISH")], "union", PH);
        expect(bands).toHaveLength(2);
        expect(bands[0]).toMatchObject({ from: o("PREPRESS"), to: o("PLATES") });
        // [PREPRESS, PRINT] and [PRINT, FINISH] share PRINT — one band, ×2.
        const merged = deriveBands([run("a", "PREPRESS", "PRINT"), run("b", "PRINT", "FINISH")], "union", PH);
        expect(merged).toHaveLength(1);
        expect(merged[0]).toMatchObject({ from: o("PREPRESS"), to: o("FINISH"), count: 2 });
    });

    test("axisKindMismatches names every row whose instants ride another arm (#631)", () => {
        const heat = (at: PlanInstantValue) => variant("heat", {
            cells: heatArm([{ at, value: some(1), label: none }]),
            aggregate: none, scale: none,
        });
        const rows = [
            trow("ok", undefined, heat(n(2))),
            trow("bad", undefined, heat(t(W27))),
            trow("worse", undefined, variant("events", { marks: [{ key: "m", at: o("FINISH"), kind: variant("milestone", null), status: none, icon: none, label: none }] })),
            trow("empty", undefined, variant("events", { marks: [] })),
        ];
        expect(axisKindMismatches(indexRows(rows), "number")).toEqual([
            { row: "bad", found: "time" },
            { row: "worse", found: "ordinal" },
        ]);
        expect(axisKindMismatches(indexRows(rows), "time")).toEqual([
            { row: "ok", found: "number" },
            { row: "worse", found: "ordinal" },
        ]);
    });

    test("a table parent with values of its own shows them; one with none shows its subtree's subtotal (#822)", () => {
        // A recursive table's parent is the same series as its children, so
        // it declares `aggregate` whether or not the data gave it numbers.
        const tableKind = (v: number | undefined) => variant("table", {
            series: [series(v !== undefined ? [{ at: t(W27), value: some(v), text: none, tone: none }] : [])],
            split: variant("horizontal", null),
            aggregate: some(variant("sum", null)), format: none, emphasis: variant("body", null),
        });
        const derived = derivePlan(indexRows([
            trow("own", undefined, tableKind(7)),
            trow("a", "own", tableKind(96)),
            trow("empty", undefined, tableKind(undefined)),
            trow("b", "empty", tableKind(54)),
            trow("mid", "empty", tableKind(undefined)),
            trow("c", "mid", tableKind(10)),
        ]));
        // Its own 7 stands — never replaced by the 96 beneath it.
        expect(derived.tableSeries.has("own")).toBe(false);
        // An empty parent subtotals its subtree, through an empty parent too.
        expect(derived.tableSeries.get("mid")![0]!.cells[0]).toMatchObject({ value: some(10) });
        expect(derived.tableSeries.get("empty")![0]!.cells[0]).toMatchObject({ value: some(64) });
    });

    test("table sum subtotals carry raw values; text and tone stay renderer-owned", () => {
        const cells = deriveTableCells([
            { at: t(W27), value: some(96), text: none, tone: none },
            { at: t(W27), value: some(54), text: none, tone: none },
            { at: t(W28), value: some(-4), text: none, tone: none },
            { at: t(W29), value: none, text: none, tone: none },
        ] as unknown as Parameters<typeof deriveTableCells>[0], "sum");
        expect(cells[0]).toMatchObject({ value: some(150) });
        expect(cells[1]).toMatchObject({ value: some(-4), text: none, tone: none });
        expect(cells[2]).toMatchObject({ value: none });
    });
});

// ── A parent's subtotal composes as e3 keeps it (#1436) ─────────────────────

describe("Plan subtotals compose level by level, as e3 keeps them (#1436)", () => {
    const cell = (at: Date, v: number | undefined) => ({ at: t(at), value: v !== undefined ? some(v) : none, text: none, tone: none });
    /** A table row of the one series every level of a tree shares: its own positions, a subtotal declared. */
    const level = (mode: string, ...positions: unknown[][]) => variant("table", {
        series: positions.map((cells) => series(cells)),
        split: variant("horizontal", null),
        aggregate: some(variant(mode, null)), format: none, emphasis: variant("body", null),
    });
    /** `top → (gp → (mid → a, b), c), e`: three levels of parents over four leaves, each leaf's one value at W27. */
    const tree = (mode: string, a = 10, b = 20, c = 40, e = 70) => indexRows([
        trow("top", undefined, level(mode, [])),
        trow("gp", "top", level(mode, [])),
        trow("mid", "gp", level(mode, [])),
        trow("a", "mid", level(mode, [cell(W27, a)])),
        trow("b", "mid", level(mode, [cell(W27, b)])),
        trow("c", "gp", level(mode, [cell(W27, c), cell(W28, 3)])),
        trow("e", "top", level(mode, [cell(W27, e)])),
    ]);
    const at = (derived: ReturnType<typeof derivePlan>, key: string, i = 0) => derived.tableSeries.get(key)![i]!.cells;

    test("`count` counts the leaf rows beneath that draw a value — a parent child adds its own count, at every level", () => {
        const derived = derivePlan(indexRows([...tree("count").rows]));
        expect(at(derived, "mid")).toEqual([cell(W27, 2)]);
        // gp: a and b beneath mid, and c — three leaves at W27; c alone at W28.
        expect(at(derived, "gp")).toEqual([cell(W27, 3), cell(W28, 1)]);
        // top: every leaf beneath it — a, b, c and e — never its two children.
        expect(at(derived, "top")).toEqual([cell(W27, 4), cell(W28, 1)]);
    });

    test("`sum`, `min` and `max` compose over the levels; `mean` is a mean of means", () => {
        const sum = derivePlan(tree("sum"));
        expect(at(sum, "top")).toEqual([cell(W27, 140), cell(W28, 3)]);
        expect(at(derivePlan(tree("min")), "top")).toEqual([cell(W27, 10), cell(W28, 3)]);
        expect(at(derivePlan(tree("max")), "top")).toEqual([cell(W27, 70), cell(W28, 3)]);
        const mean = derivePlan(tree("mean"));
        expect(at(mean, "mid")).toEqual([cell(W27, 15)]);            // (10 + 20) / 2
        expect(at(mean, "gp")).toEqual([cell(W27, 27.5), cell(W28, 3)]);   // (15 + 40) / 2
        expect(at(mean, "top")).toEqual([cell(W27, 48.75), cell(W28, 3)]); // (27.5 + 70) / 2
    });

    test("a bucket no child draws a value in has no subtotal, whatever the subtotal counts by", () => {
        for (const mode of ["count", "sum", "mean"]) {
            const derived = derivePlan(indexRows([
                trow("p", undefined, level(mode, [])),
                trow("x", "p", level(mode, [cell(W27, undefined), cell(W28, 6)])),
            ]));
            expect(at(derived, "p")[0]).toEqual(cell(W27, undefined));
        }
    });

    test("a row draws its own values per position — one holding `second` values and no `readings` subtotals the readings", () => {
        // Each position reads one collection: the parent's readings are its
        // children's subtotal, its seconds its own, whatever the other holds.
        const derived = derivePlan(indexRows([
            trow("p", undefined, level("sum", [], [cell(W27, 5)])),
            trow("x", "p", level("sum", [cell(W27, 10)], [cell(W27, 1)])),
            trow("y", "p", level("sum", [cell(W27, 20)], [cell(W27, 2)])),
        ]));
        const positions = derived.tableSeries.get("p")!;
        expect(positions).toHaveLength(2);
        expect(positions[0]!.cells).toEqual([cell(W27, 30)]);
        expect(positions[1]!.cells).toEqual([cell(W27, 5)]);
        // A parent whose every position holds values of its own draws them all, as it declares them.
        const own = derivePlan(indexRows([
            trow("q", undefined, level("sum", [cell(W27, 7)], [cell(W27, 8)])),
            trow("z", "q", level("sum", [cell(W27, 96)], [cell(W27, 1)])),
        ]));
        expect(own.tableSeries.has("q")).toBe(false);
    });
});

describe("A parent's subtotals as e3 keeps them, over paged rows (#1438)", () => {
    // A month scale over July: e3 keeps a parent's subtotals a month at a time, at the month's start.
    const month = planScale({ kind: "time", window: { min: new Date("2026-07-01T00:00:00Z"), max: new Date("2026-08-01T00:00:00Z") }, resolution: "month" })!.period;
    const JUL = t(new Date("2026-07-01T00:00:00Z"));
    const tcell = (at: PlanInstantValue, v: number) => ({ at, value: some(v), text: none, tone: none });
    const table = (mode: string, ...positions: unknown[][]) => variant("table", {
        series: positions.map((cells) => series(cells)),
        split: variant("horizontal", null),
        aggregate: some(variant(mode, null)), format: none, emphasis: variant("body", null),
    });
    const heatLeaf = (key: string, parent: string, v: number) => trow(key, parent, variant("heat", {
        cells: heatArm([{ at: t(W28), value: some(v), label: none }], hscale(0, 100)), aggregate: none, scale: none,
    }));
    const given = (key: string, ...positions: number[]): PlanParentSubtotals => new Map([[key, positions.map((value) => [{ at: JUL, value }])]]);

    test("a table parent draws its subtotals, never its children's, and a count is never counted again", () => {
        const rows = indexRows([
            trow("mid", undefined, table("count", [], [])),
            trow("a", "mid", table("count", [tcell(t(W28), 10)], [tcell(t(W28), 1)])),
            trow("b", "mid", table("count", [tcell(t(W29), 20)], [tcell(t(W29), 2)])),
        ]);
        // From the children in the window: two leaves draw a value in July.
        expect(derivePlan(rows, undefined, "time", PLAN_WORDS, month).tableSeries.get("mid")![0]!.cells).toEqual([tcell(JUL, 2)]);
        // e3's counts every leaf beneath, the window's or not: drawn as kept, at the month's start, never counted again.
        const derived = derivePlan(rows, undefined, "time", PLAN_WORDS, month, given("mid", 9, 4));
        expect(derived.tableSeries.get("mid")!.map((position) => position.cells)).toEqual([[tcell(JUL, 9)], [tcell(JUL, 4)]]);
    });

    test("a heat parent and a group's strip draw theirs, labelled and on their members' scale", () => {
        const rows = indexRows([
            trow("g", undefined, variant("group", { summary: variant("aggregate", variant("sum", null)) })),
            trow("p", "g", variant("heat", { cells: heatArm([]), aggregate: some(variant("mean", null)), scale: none })),
            heatLeaf("a", "p", 10),
            heatLeaf("b", "p", 50),
        ]);
        const derived = derivePlan(rows, undefined, "time", PLAN_WORDS, month, new Map([...given("p", 42), ...given("g", 420)]));
        const parent = derived.heatArms.get("p")!;
        expect(parent.value.cells).toEqual([{ at: JUL, value: some(42), label: some("42") }]);
        expect(parent.type === "heat" ? parent.value.scale : undefined).toEqual(hscale(0, 100));
        expect(derived.groupStrips.get("g")!.value.cells).toEqual([{ at: JUL, value: some(420), label: some("420") }]);
        // Given none, each derives from its children as before: their one week each, at its own instant.
        const own = derivePlan(rows, undefined, "time", PLAN_WORDS, month);
        expect(own.heatArms.get("p")!.value.cells).toEqual([expect.objectContaining({ at: t(W28), value: some(30) })]);
        expect(own.groupStrips.get("g")!.value.cells).toEqual([expect.objectContaining({ at: t(W28), value: some(30) })]);
    });

    test("a folded table parent draws its subtotals though nothing beneath it was read, styled as it declares its position", () => {
        // Over paged rows a folded parent's children are lean: their cells, and their children's, were never read.
        const rows = indexRows([
            trow("top", undefined, table("sum", [])),
            trow("mid", "top", table("sum", [])),
            trow("leaf", "mid", table("sum", [])),
        ]);
        const derived = derivePlan(rows, undefined, "time", PLAN_WORDS, month, given("top", 42));
        expect(derived.tableSeries.get("top")!.map((position) => position.cells)).toEqual([[tcell(JUL, 42)]]);
        expect(derived.tableSeries.get("top")![0]!.fold).toEqual(variant("sum", null));
    });

    test("a parent holding values of its own draws them, given subtotals or not", () => {
        const rows = indexRows([
            trow("q", undefined, table("sum", [tcell(t(W28), 7)])),
            trow("z", "q", table("sum", [tcell(t(W28), 96)])),
        ]);
        // It draws the series it declares, as it is: nothing derived for it.
        expect(derivePlan(rows, undefined, "time", PLAN_WORDS, month, given("q", 103)).tableSeries.has("q")).toBe(false);
    });
});

// ── Derivations at scale (#810) ─────────────────────────────────────────────

describe("Plan derivations at scale (#810)", () => {
    // Past ~125,000 arguments a spread into a call throws RangeError — the
    // engine's argument limit, measured under vitest on Node 22. 100,000
    // still survives a spread there, so these run at 250,000: a size the old
    // spreads cannot survive, so the tests fail on any that comes back.
    const N = 250_000;
    const confirmed = variant("confirmed", null);
    const numRun = (key: string, start: number, end: number) => ({
        key, start: n(start), end: n(end), label: key,
        quantity: none, state: confirmed, status: none, moved: none, icon: none,
    }) as unknown as Parameters<typeof deriveBands>[0][number];
    const span = (runs: unknown[], rollup: boolean) => variant("span", {
        runs, decisions: [], ports: [],
        rollup: rollup ? some(variant("union", null)) : none,
    });

    test("band counts: touching runs are sequential, identical and nested ones stack, a lone empty run counts 1", () => {
        const bands = deriveBands([
            numRun("a", 0, 10),
            numRun("b", 0, 10),     // identical to a
            numRun("c", 2, 4),      // nested in both
            numRun("d", 10, 12),    // touches a / b — a NEW band on a half-open axis
            numRun("e", 11, 11),    // zero-length, inside d's band
            numRun("f", 20, 20),    // zero-length, alone
        ], "union");
        expect(bands.map((b) => ({ from: b.from.value, to: b.to.value, count: b.count }))).toEqual([
            { from: 0, to: 10, count: 3 },
            { from: 10, to: 12, count: 1 },
            { from: 20, to: 20, count: 1 },
        ]);
    });

    test("a 250,000-run rollup band derives — no RangeError, no quadratic count", () => {
        // Each run overlaps the next, so the whole subtree is ONE band whose
        // peak is 2 — the old per-member count was 6×10¹⁰ comparisons here,
        // and gathering the subtree's runs was a spread.
        const runs = Array.from({ length: N }, (_, i) => numRun(`r${i}`, i, i + 2));
        const derived = derivePlan(indexRows([
            trow("p", undefined, span([], true)),
            trow("c", "p", span(runs, false)),
        ]));
        expect(derived.bands.get("p")).toEqual([
            expect.objectContaining({ from: n(0), to: n(N + 1), count: 2 }),
        ]);
    });

    test("a parent's bands roll up the rows beneath it, never another row of its own entry: a resource's own series' runs are not its resources' (#1541)", () => {
        // A site whose press stands under it, a unit under that — each of the first two with a row of its own series
        // over its own row, at its own path.
        const at = (id: PlanRowValue["id"], key: string, parent: string | undefined, kind: unknown): PlanRowValue => ({ ...trow(key, parent, kind), id });
        const derived = derivePlan(indexRows([
            at(entry("sites", "s1"), "site", undefined, span([numRun("own", 0, 1)], true)),
            at(entry("maint", "s1"), "site-maint", "site", span([numRun("m0", 50, 60)], false)),
            at(entry("sites", "s1", "p1"), "press", "site", span([numRun("job", 2, 4)], true)),
            at(entry("maint", "s1", "p1"), "press-maint", "press", span([numRun("m1", 70, 80)], false)),
            at(entry("sites", "s1", "p1", "u1"), "unit", "press", span([numRun("part", 6, 8)], false)),
        ]));
        const bands = (key: string) => derived.bands.get(key)?.map((band) => [band.from.value, band.to.value]);
        // The site: its own run, its press's and the unit's beneath that — and no row's maintenance.
        expect(bands("site")).toEqual([[0, 1], [2, 4], [6, 8]]);
        expect(bands("press")).toEqual([[2, 4], [6, 8]]);
    });

    test("250,000 cells in one bucket aggregate — max / min without a spread", () => {
        const at = n(1);
        const heat = Array.from({ length: N }, (_, i) => ({ at, value: some(i % 1000), label: none }));
        expect(deriveHeatCells(heat as unknown as Parameters<typeof deriveHeatCells>[0], "max"))
            .toEqual([expect.objectContaining({ value: some(999) })]);
        const table = Array.from({ length: N }, (_, i) => ({ at, value: some(i - 5), text: none, tone: none }));
        const cells = table as unknown as Parameters<typeof deriveTableCells>[0];
        expect(deriveTableCells(cells, "min")).toEqual([expect.objectContaining({ value: some(-5) })]);
        expect(deriveTableCells(cells, "max")).toEqual([expect.objectContaining({ value: some(N - 6) })]);
    });

    test("a group strip over 250,000 heat members inherits their widest scale", () => {
        const heatOn = (min: number, max: number, warnAt: number) => variant("heat", {
            cells: heatArm([{ at: n(1), value: some(50), label: none }], hscale(min, max, warnAt)),
            aggregate: none, scale: none,
        });
        const kinds = [heatOn(0, 100, 90), heatOn(-5, 100, 80), heatOn(0, 120, 95)];
        const member = trow("m", "g", kinds[0]);
        const rows: PlanRowValue[] = [
            trow("g", undefined, variant("group", { summary: variant("aggregate", variant("max", null)) })),
        ];
        // One shared kind object per scale — 250,000 rows, not 250,000 kinds.
        for (let i = 0; i < N; i++) rows.push({ ...member, key: `m${i}`, kind: kinds[i % kinds.length] } as unknown as PlanRowValue);
        const derived = derivePlan(indexRows(rows));
        expect(derived.groupMembers.get("g")).toBe(N);
        const strip = derived.groupStrips.get("g")!;
        expect(strip.type).toBe("heat");
        expect(strip.type === "heat" ? strip.value.scale : undefined).toEqual(hscale(-5, 120, 80));
        expect(strip.value.cells).toEqual([expect.objectContaining({ value: some(50) })]);
    });

    test("derived numbers print through the shared formatter (en-US): a heat mean labels 0.787, a band total captions 1,234.5 k sheets", () => {
        const mean = deriveHeatCells([0.82, 0.64, 0.9].map((v) => ({ at: t(W27), value: some(v), label: none })) as unknown as Parameters<typeof deriveHeatCells>[0], "mean");
        expect(mean[0]!.label).toEqual(some("0.787"));      // was "1" — `toFixed(0)`
        const bands = deriveBands([
            mkRun("ra", W27, W29, variant("confirmed", null), 1000),
            mkRun("rb", W28, W30, variant("confirmed", null), 234.5),
        ], "union");
        expect(bands[0]!.quantity).toBe("1,234.5 k sheets");       // was "1235 k sheets"
    });
});

// ── Failure is local (#811) ─────────────────────────────────────────────────

describe("Plan diagnostic rows (#811)", () => {
    const numRun = (key: string, start: PlanInstantValue, end: PlanInstantValue, amount: number) => ({
        key, start, end, label: key, quantity: some(qty(amount)),
        state: variant("confirmed", null), status: none, moved: none, icon: none,
    });
    const span = (runs: unknown[], rollup?: boolean) => variant("span", {
        runs, decisions: [], ports: [],
        rollup: rollup === true ? some(variant("union", null)) : none,
    });
    const heatAt = (at: PlanInstantValue, v: number, scale?: [number, number]) => variant("heat", {
        cells: heatArm([{ at, value: some(v), label: none }], hscale(scale?.[0], scale?.[1])),
        aggregate: none, scale: none,
    });
    /** A number-axis canvas where every declared parent has one child on
     *  the axis's arm and one on ANOTHER (time) arm. */
    const mixedRows = () => [
        trow("p", undefined, span([], true)),
        trow("ok", "p", span([numRun("r", n(1), n(3), 5)])),
        trow("bad", "p", span([numRun("x", t(W27), t(W29), 7)])),
        trow("hp", undefined, variant("heat", {
            cells: heatArm([]),
            aggregate: some(variant("mean", null)), scale: none,
        })),
        trow("h1", "hp", heatAt(n(1), 10)),
        trow("h2", "hp", heatAt(t(W27), 90)),
        trow("g", undefined, variant("group", { summary: variant("aggregate", variant("max", null)) })),
        trow("h3", "g", heatAt(n(1), 20, [0, 100])),
        trow("h4", "g", heatAt(t(W27), 99, [-50, 500])),
    ];

    test("a row on another arm is recorded — and derives NOTHING into any parent; it still counts as a member", () => {
        const derived = derivePlan(indexRows(mixedRows()), undefined, "number");
        expect([...derived.diagnostics]).toEqual([
            ["bad", { kind: "axis", found: "time", expected: "number" }],
            ["h2", { kind: "axis", found: "time", expected: "number" }],
            ["h4", { kind: "axis", found: "time", expected: "number" }],
        ]);
        // The rollup band is the placeable child's alone — not "12 k sheets".
        expect(derived.bands.get("p")).toEqual([expect.objectContaining({ from: n(1), to: n(3), count: 1, quantity: "5 k sheets" })]);
        // The aggregate has one bucket on the axis, not a second at a time instant.
        expect(derived.heatArms.get("hp")!.value.cells).toEqual([expect.objectContaining({ at: n(1), value: some(10) })]);
        // The strip and its inherited scale come from the placeable member only.
        const strip = derived.groupStrips.get("g")!;
        expect(strip.value.cells).toEqual([expect.objectContaining({ at: n(1), value: some(20) })]);
        expect(strip.type === "heat" ? strip.value.scale : undefined).toEqual(hscale(0, 100));
        // ...while the band still counts both members: the skipped one renders.
        expect(derived.groupMembers.get("g")).toBe(2);
    });

    test("without an axis kind nothing is diagnosed (the ledger measures raw windows the same way)", () => {
        expect(derivePlan(indexRows(mixedRows())).diagnostics.size).toBe(0);
    });

    test("a diagnostic row is one line at the shared default; a diagnosed group keeps its band, not a strip", () => {
        const rows = [
            trow("heatbad", undefined, heatAt(t(W27), 1)),
            trow("grp", undefined, variant("group", {
                summary: variant("cells", heatArm([{ at: t(W27), value: some(1), label: none }])),
            }), { collapsed: true }),
        ];
        const index = indexRows(rows);
        const derived = derivePlan(index, undefined, "number");
        const heatV = visible(index.byKey.get("heatbad")!);
        const grpV = visible(index.byKey.get("grp")!, { collapsed: true });
        // At rest a heat row is 28px; as a diagnostic it is the one-line default.
        expect(rowHeight(heatV, false, new Set())).toBe(HEAT_ROW_H);
        expect(rowHeight(heatV, false, new Set(), undefined, derived)).toBe(ROW_H);
        expect(rowHeight(heatV, true, new Set(), undefined, derived)).toBe(ROW_H_DENSE);
        // A collapsed group with a strip is 28px; diagnosed, its strip cannot
        // be placed, so it is the plain band.
        expect(rowHeight(grpV, false, new Set())).toBe(GROUP_STRIP_H);
        expect(rowHeight(grpV, false, new Set(), undefined, derived)).toBe(GROUP_H);
        // The ledger measures the window the way it renders — as a diagnostic.
        expect(windowRestHeight([rows[0]!], "resource", false)).toBe(HEAT_ROW_H);
        expect(windowRestHeight([rows[0]!], "resource", false, "number")).toBe(ROW_H);
    });

    test("a repeated id is a diagnostic row of its own — it derives nothing, and the first keeps its numbers (#822)", () => {
        // Hand-built rows can repeat an id; the stream keeps both rows, the
        // second keyed apart and naming the first.
        const rows = toCanvasRows([
            wire("p", undefined, span([], true)),
            wire("c", "p", span([numRun("r1", n(1), n(3), 5)])),
            wire("c", "p", span([numRun("r2", n(6), n(8), 7)])),
        ]);
        const derived = derivePlan(indexRows(rows), undefined, "number");
        expect([...derived.diagnostics]).toEqual([
            [`${rowKey("c")}#1`, { kind: "duplicate", of: rowKey("c") }],
        ]);
        // The rollup is the first c's runs alone — the repeat's 7 k sheets is not in it.
        expect(derived.bands.get(rowKey("p"))).toEqual([expect.objectContaining({ from: n(1), to: n(3), quantity: "5 k sheets" })]);
        // A repeat is diagnosed with or without an axis kind: it is never a
        // second row answering to one id.
        expect(derivePlan(indexRows(rows)).diagnostics.size).toBe(1);
    });
});

// ── Fold first (#824) ───────────────────────────────────────────────────────

describe("Plan derivations fold to the scale's period FIRST (#824)", () => {
    // Weekly cells on a MONTH scale: W27 (Jun 29) is June's, W28–W31 July's.
    const month = planScale({ kind: "time", window: { min: new Date("2026-06-01T00:00:00Z"), max: new Date("2026-10-01T00:00:00Z") }, resolution: "month" })!.period;
    const week = planScale({ kind: "time", window: { min: W27, max: W32 }, resolution: "week" })!.period;
    const JUL = t(new Date("2026-07-01T00:00:00Z"));
    const weekly = (vals: readonly number[]) => [W28, W29, W30, W31].map((at, i) => ({ at: t(at), value: some(vals[i]!), label: some(String(vals[i])) }));

    test("a heat leaf shows ONE cell per month — its weeks' mean, at the month's start; a lone week keeps its own cell", () => {
        const lone = { at: t(W27), value: some(7), label: some("7") };
        const rows = [trow("h", undefined, variant("heat", { cells: heatArm([lone, ...weekly([40, 60, 80, 100])]), aggregate: none, scale: none }))];
        const derived = derivePlan(indexRows(rows), undefined, "time", PLAN_WORDS, month);
        const cells = derived.heatArms.get("h")!.value.cells;
        // June's one week is its own cell, as the author wrote it — untouched.
        expect(cells[0]).toBe(lone);
        // July's four weeks are one cell at July 1: their mean, labelled (the
        // members were), through the arm's (plain) format.
        expect(cells[1]).toEqual({ at: JUL, value: some(70), label: some("70") });
        expect(cells).toHaveLength(2);
        // At the data's own resolution nothing folds — and nothing is derived:
        // the row draws its own arm, the very object it declared.
        expect(derivePlan(indexRows(rows), undefined, "time", PLAN_WORDS, week).heatArms.has("h")).toBe(false);
    });

    test("a declared fold is honoured — max, last and count; a table series sums by default", () => {
        const heat = (fold: string) => trow(`h-${fold}`, undefined, variant("heat", {
            cells: heatArm(weekly([40, 90, 80, 60]), hscale(), fold), aggregate: none, scale: none,
        }));
        const derived = derivePlan(indexRows([heat("max"), heat("last"), heat("count"), heat("min"), heat("sum")]), undefined, "time", PLAN_WORDS, month);
        const at = (fold: string) => derived.heatArms.get(`h-${fold}`)!.value.cells[0];
        expect(at("max")).toMatchObject({ value: some(90) });
        expect(at("last")).toMatchObject({ value: some(60) });    // the LATEST week, not the last written
        expect(at("count")).toMatchObject({ value: some(4) });
        expect(at("min")).toMatchObject({ value: some(40) });
        expect(at("sum")).toMatchObject({ value: some(270) });
        const table = trow("t", undefined, variant("table", {
            series: [series(weekly([40, 90, 80, 60]).map((c) => ({ at: c.at, value: c.value, text: none, tone: none })))],
            split: variant("horizontal", null), aggregate: none, format: none, emphasis: variant("body", null),
        }));
        const folded = derivePlan(indexRows([table]), undefined, "time", PLAN_WORDS, month).tableSeries.get("t")!;
        expect(folded[0]!.cells).toEqual([{ at: JUL, value: some(270), text: none, tone: none }]);
    });

    test("a parent summarises what its children SHOW — the mean of their monthly means, not of every week", () => {
        const child = (key: string, vals: readonly number[]) => trow(key, "p", variant("heat", {
            cells: heatArm(weekly(vals), hscale(0, 100)), aggregate: none, scale: none,
        }));
        const rows = [
            trow("p", undefined, variant("heat", { cells: heatArm([]), aggregate: some(variant("mean", null)), scale: none })),
            child("a", [10, 10, 10, 10]),
            // Only one week — a lone member keeps its own instant (W29), yet
            // it is July's, so it meets `a`'s fold in July's bucket.
            trow("b", "p", variant("heat", { cells: heatArm([{ at: t(W29), value: some(50), label: none }], hscale(0, 100)), aggregate: none, scale: none })),
        ];
        const derived = derivePlan(indexRows(rows), undefined, "time", PLAN_WORDS, month);
        const parent = derived.heatArms.get("p")!;
        expect(parent.value.cells).toEqual([expect.objectContaining({ at: JUL, value: some(30) })]);    // (10 + 50) / 2
        // Declaring no scale, the parent paints on the one its members share.
        expect(parent.type === "heat" ? parent.value.scale : undefined).toEqual(hscale(0, 100));
        // A declared parent scale wins over theirs.
        const declared = derivePlan(indexRows([{ ...rows[0]!, kind: variant("heat", {
            cells: heatArm([]), aggregate: some(variant("mean", null)), scale: some(hscale(0, 50, 45)),
        }) } as unknown as PlanRowValue, ...rows.slice(1)]), undefined, "time", PLAN_WORDS, month).heatArms.get("p")!;
        expect(declared.type === "heat" ? declared.value.scale : undefined).toEqual(hscale(0, 50, 45));
    });

    test("a group strip folds too: its aggregate over the members' folded cells, and declared cells by their own fold", () => {
        const member = (key: string, vals: readonly number[]) => trow(key, "g", variant("heat", {
            cells: heatArm(weekly(vals)), aggregate: none, scale: none,
        }));
        const aggregated = derivePlan(indexRows([
            trow("g", undefined, variant("group", { summary: variant("aggregate", variant("max", null)) })),
            member("a", [10, 20, 30, 40]), member("b", [5, 5, 5, 5]),
        ]), undefined, "time", PLAN_WORDS, month).groupStrips.get("g")!;
        expect(aggregated.value.cells).toEqual([expect.objectContaining({ at: JUL, value: some(25) })]);   // max(25, 5)
        const declared = derivePlan(indexRows([
            trow("g", undefined, variant("group", { summary: variant("cells", heatArm(weekly([1, 2, 3, 6]))) })),
        ]), undefined, "time", PLAN_WORDS, month).groupStrips.get("g")!;
        expect(declared.value.cells).toEqual([expect.objectContaining({ at: JUL, value: some(3) })]);

        const barsArm = variant("bars", {
            cells: [
                { at: t(W28), values: new SortedMap([["a", 10], ["b", 20]], compareFor(StringType)), label: none },
                { at: t(W29), values: new SortedMap([["a", 30], ["b", 10]], compareFor(StringType)), label: none },
            ],
            stages: [{ key: "a", label: some("A"), color: none }, { key: "b", label: some("B"), color: none }],
            max: some(60),
            warnAt: none,
            outline: true,
            fold: variant("mean", null),
            format: none,
            legend: true,
            legendTitle: none,
        });
        const barRows = [
            trow("gb", undefined, variant("group", { summary: variant("cells", barsArm) })),
            trow("hb", "gb", variant("heat", { cells: barsArm, aggregate: none, scale: none })),
        ];
        const barDerived = derivePlan(indexRows(barRows), undefined, "time", PLAN_WORDS, month);
        const barStrip = barDerived.groupStrips.get("gb")!;
        const barHeat = barDerived.heatArms.get("hb")!;
        expect(barStrip.type).toBe("bars");
        expect(barHeat.type).toBe("bars");
        if (barStrip.type === "bars") expect([...barStrip.value.cells[0]!.values.entries()]).toEqual([["a", 20], ["b", 15]]);
        if (barHeat.type === "bars") expect([...barHeat.value.cells[0]!.values.entries()]).toEqual([["a", 20], ["b", 15]]);
        // stableDerived keeps exact identity when re-derived over the same bars.
        const again = stableDerived(barDerived, derivePlan(indexRows(barRows), undefined, "time", PLAN_WORDS, month));
        expect(again.groupStrips.get("gb")).toBe(barStrip);
        expect(again.heatArms.get("hb")).toBe(barHeat);
    });

    test("chart layers fold — a column by its sum, a line by its mean, a scatter not at all", () => {
        const pts = (vals: readonly number[]) => [W28, W29, W30, W31].map((at, i) => ({ t: t(at), y: vals[i]! }));
        const chart = trow("c", undefined, variant("chart", {
            layers: [
                variant("column", {
                    points: pts([1, 2, 3, 4]), axis: variant("left", null), breach: none, fold: variant("sum", null),
                    style: { label: none, color: none, curve: none, width: none, dash: none, dots: false, fillOpacity: none, opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none },
                }),
                variant("line", {
                    points: pts([10, 20, 30, 40]), axis: variant("left", null), breach: none, fold: variant("mean", null),
                    style: { label: none, color: none, curve: none, width: none, dash: none, dots: false, fillOpacity: none, opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none },
                }),
                variant("scatter", {
                    points: pts([5, 6, 7, 8]).map((p) => ({ ...p, size: none })), axis: variant("left", null),
                    style: { label: none, color: none, curve: none, width: none, dash: none, dots: false, fillOpacity: none, opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none },
                }),
            ],
            left: none, right: none, height: variant("spark", null), expandedHeight: none, expandable: false,
            grid: true, legend: true, tooltip: true,
        }));
        const derived = derivePlan(indexRows([chart]), undefined, "time", PLAN_WORDS, month);
        const layers = derived.chart((chart.kind.type === "chart" ? chart.kind.value : undefined)!).layers;
        /** A folding layer's points — `undefined` for any other kind. */
        const pointsOf = (i: number) => {
            const layer = layers[i];
            return layer !== undefined && (layer.type === "column" || layer.type === "line") ? layer.value.points : undefined;
        };
        expect(pointsOf(0)).toEqual([{ t: JUL, y: 10 }]);
        expect(pointsOf(1)).toEqual([{ t: JUL, y: 25 }]);
        const scatter = chart.kind.type === "chart" ? chart.kind.value.layers[2] : undefined;
        expect(layers[2]).toBe(scatter);
    });

    test("the derivation folds no chart: a chart folds the first time its row asks, once a period, kept by the chart, the period and the order (#1798)", () => {
        const lineChart = () => variant("chart", {
            layers: [variant("line", {
                points: [W28, W29, W30, W31].map((at, i) => ({ t: t(at), y: i + 1 })), axis: variant("left", null), breach: none, fold: variant("mean", null),
                style: { label: none, color: none, curve: none, width: none, dash: none, dots: false, fillOpacity: none, opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none },
            })],
            left: none, right: none, height: variant("spark", null), expandedHeight: none, expandable: false,
            grid: true, legend: true, tooltip: true,
        });
        const rows = ["a", "b", "c"].map((key) => trow(key, undefined, lineChart()));
        const declared = rows.map((row) => (row.kind.type === "chart" ? row.kind.value : undefined)!);
        const index = indexRows(rows);
        const folds: unknown[] = [];
        setChartFoldProbe((chart) => folds.push(chart));
        try {
            // Three chart rows held: the derivation folds none of them.
            const atMonth = derivePlan(index, undefined, "time", PLAN_WORDS, month);
            expect(folds).toHaveLength(0);
            // The row drawn folds its own — its weeks as July's mean — and keeps it: asked again, the same chart.
            const drawn = atMonth.chart(declared[0]!);
            expect(folds).toHaveLength(1);
            expect(folds[0]).toBe(declared[0]);
            const line = drawn.layers[0];
            expect(line !== undefined && line.type === "line" ? line.value.points : undefined).toEqual([{ t: JUL, y: 2.5 }]);
            expect(atMonth.chart(declared[0]!)).toBe(drawn);
            // A derivation again at the period — a window's landing — hands the rows the same fold, kept as it is, and
            // the row drawn again folds nothing.
            const again = derivePlan(index, undefined, "time", PLAN_WORDS, month);
            expect(again.chart).toBe(atMonth.chart);
            expect(stableDerived(atMonth, again).chart).toBe(atMonth.chart);
            expect(again.chart(declared[0]!)).toBe(drawn);
            expect(folds).toHaveLength(1);
            // Another period is another fold: the row drawn there folds once, to the chart itself, a week holding one
            // point each; back at July's period, what was folded there is found.
            const atWeek = derivePlan(index, undefined, "time", PLAN_WORDS, week);
            expect(atWeek.chart).not.toBe(atMonth.chart);
            expect(atWeek.chart(declared[0]!)).toBe(declared[0]);
            expect(folds).toHaveLength(2);
            expect(derivePlan(index, undefined, "time", PLAN_WORDS, month).chart(declared[0]!)).toBe(drawn);
            expect(folds).toHaveLength(2);
            // An ordinal axis's order is the fold's too: one order, one fold; another order, another.
            const order = new Map([["A", 0]]);
            expect(derivePlan(index, order, "time", PLAN_WORDS, month).chart).toBe(derivePlan(index, order, "time", PLAN_WORDS, month).chart);
            expect(derivePlan(index, order, "time", PLAN_WORDS, month).chart).not.toBe(atMonth.chart);
        } finally {
            setChartFoldProbe(undefined);
        }
    });
});

// A timing budget is opt-in, never a CI gate: a shared runner's CPU is not a
// deterministic signal (the e3-ui-cli perf.spec precedent). CI keeps the
// deterministic proof above — 250,000 members, a count linear in them.
describe.skipIf(process.env["E3_UI_PERF"] !== "1")("Plan derivations — timing (E3_UI_PERF=1; not a CI gate)", () => {
    test("a 4,000-run union band derives in < 20 ms", () => {
        // The review's probe shape: hour-staggered two-day runs, so all 4,000
        // union into one band with a peak of 48 — 208 ms per derive before.
        const HOUR = 3_600_000;
        const t0 = W27.getTime();
        const runs = Array.from({ length: 4_000 }, (_, i) =>
            mkRun(`r${i}`, new Date(t0 + i * HOUR), new Date(t0 + (i + 48) * HOUR), variant("confirmed", null), 10));
        expect(deriveBands(runs, "union")).toEqual([expect.objectContaining({ count: 48 })]);
        const samples: number[] = [];
        for (let i = 0; i < 7; i++) {
            const start = performance.now();
            deriveBands(runs, "union");
            samples.push(performance.now() - start);
        }
        samples.sort((a, b) => a - b);
        expect(samples[3]!).toBeLessThan(20);
    });
});
