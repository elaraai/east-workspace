/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the Plan's modules load east-ui-components' entry,
 * which needs one as it loads (#1177).
 *
 * A window of rows paged beside their nested series index made again in the
 * rows its cells moved alone (#1438): which paths two reads draw differently
 * (`nestedMoved`) — a node's items, a parent's subtree, a row's shading, the
 * series every row of which moved (its largest shade, or the shading coming to
 * name it or naming it no more), and not known where the drafts previewed
 * moved; the steps a window made reads ago takes; what a kept window asks the
 * seam's `refill` for — the rows at the moved paths, above them, beneath a
 * moved subtree, and each row of such a series alone — and how the rows made
 * are patched in, every other row and block
 * the object it was, anything but the rows asked refused; and the event kinds'
 * join over a window patched (`noteRefilled`): only the rows patched in and
 * those the events moved are joined again, what a whole join gives, the join
 * kept for the blocks patched from left as it was for them.
 */

import { describe, expect, test, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { ArrayType, SortedMap, StringType, compareFor, equalFor, none, printFor, some, variant } from "@elaraai/east";
import { Plan } from "@elaraai/e3-ui/internal";
import type { PlanRootValue, PlanRowId, PlanWireBlock, PlanWireRow } from "../model.js";
import { entry } from "../row-id.test-utils.js";
import type { PlanPagedSourceValue } from "../use-plan-paging.js";
import { usePlanEventRoot, type PlanEventLead, type PlanEventPlacedValue, type PlanEventRows, type PlanEventSeamValue, type PlanLandingValue } from "./events.js";
import { nestedMoved, type NestedReadDrawn, type PlanNestedShadingValue, type ReadBasis } from "./nested.js";
import { NOTHING_MOVED, NestedMovedSteps, nestedGrafted, nestedPatched, nestedRefillPlan, nestedWindowIndex, type PlanNestedMoved } from "./nested-refill.js";
import { graftedFrom, noteGrafted, noteRefilled, refilledFrom } from "./wrapped-source.js";

const compareString = compareFor(StringType);
const sameText = equalFor(StringType);
const printPath = printFor(ArrayType(StringType));
const printRowId = printFor(Plan.Types.RowId);
const text = (...path: string[]) => printPath(path);

// ── Rows ─────────────────────────────────────────────────────────────────────

const NO_EDITS = { drop: false, move: none, values: [] as bigint[] };

/** A row at `id`, labelled `label`, beneath `parent`: a span drawing nothing, every field its type holds. */
function row(id: PlanRowId, label: string, parent?: PlanRowId): PlanWireRow {
    return {
        id, parent: parent === undefined ? none : some(parent),
        gutter: { label, id: false, sub: none, value: none, meta: none, stacked: false, swatches: [] },
        kind: variant("span", { runs: [], decisions: [], ports: [], rollup: none }),
        collapsed: false, pinned: false, height: none, status: none, expand: none, edits: NO_EDITS,
    } as unknown as PlanWireRow;
}

/** A row like `was`, labelled anew. */
const relabelled = (was: PlanWireRow, label: string): PlanWireRow => ({ ...was, gutter: { ...was.gutter, label } });

const H1 = entry("halls", "h1");
const L1 = entry("lines", "h1", "l1");
const L2 = entry("lines", "h1", "l2");
const P1 = entry("presses", "h1", "l1", "p1");
const P2 = entry("presses", "h1", "l1", "p2");
const P3 = entry("presses", "h1", "l2", "p3");
/** A press's step rows, beneath its landing (`main`), which draws no row of its own. */
const S1 = entry("press_steps", "h1", "l1", "p1", "main", "print");
const S2 = entry("press_steps", "h1", "l1", "p1", "main", "fold");
const H2 = entry("halls", "h2");
/** A table row of each hall: another series at the hall's path. */
const T1 = entry("hall_table", "h1");
const T2 = entry("hall_table", "h2");

/** A window of two halls: h1's lines, presses and a press's steps beneath its landing; h2 empty; and a table of each hall. */
const WINDOW: PlanWireBlock[] = [
    {
        fixed: false, parent: none, charts: none, rows: [
            row(H1, "Hall 1"), row(L1, "Line 1", H1), row(P1, "P1", L1), row(S1, "Print", P1), row(S2, "Fold", P1),
            row(P2, "P2", L1), row(L2, "Line 2", H1), row(P3, "P3", L2), row(H2, "Hall 2"),
        ],
    },
    { fixed: false, parent: none, charts: none, rows: [row(T1, "Table 1"), row(T2, "Table 2")] },
] as unknown as PlanWireBlock[];

const idsOf = (rows: readonly PlanWireRow[]) => rows.map((one) => printRowId(one.id));
/** A move of the paths given, and of every row of the series given. */
const moveOf = (at: readonly (readonly string[])[], under: readonly (readonly string[])[] = [], series: readonly string[] = []): PlanNestedMoved => ({
    at: new Map(at.map((path) => [printPath([...path]), path])),
    under: new Map(under.map((path) => [printPath([...path]), path])),
    series: new Set(series),
});
/** What a refill was asked, by series: each its path texts, sorted. */
const askedOf = (plan: ReturnType<typeof nestedRefillPlan>) => (plan.kind !== "refill" ? undefined
    : Object.fromEntries([...plan.refill.rows].map(([series, rows]) => [series, Object.fromEntries([...rows])])));

// ── Which paths two reads draw differently ───────────────────────────────────

describe("which paths two reads of the nested series draw differently (#1438)", () => {
    const runA = [{ ik: "a" }];
    const runB = [{ ik: "b" }];
    const runC = [{ ik: "c" }];
    const P1_PATH = ["h1", "l1", "p1"];
    const L1_PATH = ["h1", "l1"];
    const H1_PATH = ["h1"];
    const paths = new Map([P1_PATH, L1_PATH, H1_PATH].map((path) => [printPath(path), path] as const));
    const previews = undefined;
    /** A shading: by series, each row's buckets by its path, a value a day. */
    const shadingOf = (series: Readonly<Record<string, Readonly<Record<string, readonly number[]>>>>): PlanNestedShadingValue =>
        new SortedMap(Object.entries(series).map(([key, rows]) => [key, new SortedMap(Object.entries(rows).map(([path, values]) =>
            [path, values.map((value, i) => ({ at: new Date(Date.UTC(2026, 10, 2 + i)), value: some(value) }))]), compareString)]),
        compareString) as unknown as PlanNestedShadingValue;
    const NO_SHADING = shadingOf({});
    const readOf = (basis: Partial<ReadBasis>, shading: PlanNestedShadingValue = NO_SHADING): NestedReadDrawn => ({
        shading, basis: { previews, items: new Map(), subtree: new Map(), paths, ...basis },
    });
    const sorted = (moved: PlanNestedMoved | undefined) => (moved === undefined ? undefined
        : { at: [...moved.at.keys()].sort(), under: [...moved.under.keys()].sort(), series: [...moved.series].sort() });

    test("the same runs, the same arrays, move nothing; a node's runs that are other arrays, or another number of them, move its path", () => {
        const was = readOf({ items: new Map([[text(...P1_PATH), [runA, runB]], [text(...L1_PATH), [runC]]]) });
        expect(sorted(nestedMoved(was, readOf({ items: new Map([[text(...P1_PATH), [runA, runB]], [text(...L1_PATH), [runC]]]) }))))
            .toEqual({ at: [], under: [], series: [] });
        // Equal entries in another array: the reader keeps a run's array while its tiles hold, so another is another read.
        expect(sorted(nestedMoved(was, readOf({ items: new Map([[text(...P1_PATH), [runA, [{ ik: "b" }]]], [text(...L1_PATH), [runC]]]) }))))
            .toEqual({ at: [text(...P1_PATH)], under: [], series: [] });
        expect(sorted(nestedMoved(was, readOf({ items: new Map([[text(...P1_PATH), [runA]], [text(...L1_PATH), [runC]]]) }))))
            .toEqual({ at: [text(...P1_PATH)], under: [], series: [] });
    });

    test("a node read before and not now, or now and not before, moves its path; a path keeps its keys beside its text", () => {
        const was = readOf({ items: new Map([[text(...P1_PATH), [runA]]]) });
        const now = readOf({ items: new Map([[text(...L1_PATH), [runC]]]) });
        const moved = nestedMoved(was, now)!;
        expect([...moved.at.keys()].sort()).toEqual([text(...L1_PATH), text(...P1_PATH)].sort());
        expect(moved.at.get(text(...P1_PATH))).toEqual(P1_PATH);
    });

    test("a parent's subtree read that moves moves the path beneath which every row moved", () => {
        const was = readOf({ subtree: new Map([[text(...L1_PATH), [runA]]]) });
        expect(sorted(nestedMoved(was, readOf({ subtree: new Map([[text(...L1_PATH), [runB]]]) })))).toEqual({ at: [], under: [text(...L1_PATH)], series: [] });
        expect(sorted(nestedMoved(was, readOf({})))).toEqual({ at: [], under: [text(...L1_PATH)], series: [] });
    });

    test("the drafts previewed into the cells moving is not known: they move the entries the runs hold", () => {
        const was = readOf({ items: new Map([[text(...P1_PATH), [runA]]]) });
        const now: NestedReadDrawn = { shading: NO_SHADING, basis: { ...was.basis, previews: new Map() } };
        expect(nestedMoved(was, now)).toBeUndefined();
    });

    test("a row's shading that moves, arrives or leaves moves its path while the series' largest value holds", () => {
        const was = readOf({}, shadingOf({ presses: { [text(...P1_PATH)]: [3, 9], [text(...L1_PATH)]: [1] } }));
        expect(sorted(nestedMoved(was, readOf({}, shadingOf({ presses: { [text(...P1_PATH)]: [3, 9], [text(...L1_PATH)]: [1] } })))))
            .toEqual({ at: [], under: [], series: [] });
        expect(sorted(nestedMoved(was, readOf({}, shadingOf({ presses: { [text(...P1_PATH)]: [4, 9], [text(...L1_PATH)]: [1] } })))))
            .toEqual({ at: [text(...P1_PATH)], under: [], series: [] });
        expect(sorted(nestedMoved(was, readOf({}, shadingOf({ presses: { [text(...P1_PATH)]: [3, 9], [text(...H1_PATH)]: [2] } })))))
            .toEqual({ at: [text(...H1_PATH), text(...L1_PATH)].sort(), under: [], series: [] });
    });

    test("a series' largest shade moving moves every row of the series, which each shades on: its rows alone, no path", () => {
        const was = readOf({}, shadingOf({ presses: { [text(...P1_PATH)]: [3, 9] }, lines: { [text(...L1_PATH)]: [1] } }));
        // The presses' largest shade moves, in the very row whose buckets moved: the series says it, and no path beside.
        expect(sorted(nestedMoved(was, readOf({}, shadingOf({ presses: { [text(...P1_PATH)]: [3, 10] }, lines: { [text(...L1_PATH)]: [1] } })))))
            .toEqual({ at: [], under: [], series: ["presses"] });
        // A row's buckets moving under the same largest shade moves its path alone.
        expect(sorted(nestedMoved(was, readOf({}, shadingOf({ presses: { [text(...P1_PATH)]: [4, 9] }, lines: { [text(...L1_PATH)]: [1] } })))))
            .toEqual({ at: [text(...P1_PATH)], under: [], series: [] });
    });

    test("the shading coming to name a series, or naming it no more, moves every row of it: its rows draw their heat in place of what they draw, or the other way round", () => {
        const was = readOf({}, shadingOf({ presses: { [text(...P1_PATH)]: [3, 9] } }));
        // A collection passes the cap: the lines shade now.
        expect(sorted(nestedMoved(was, readOf({}, shadingOf({ presses: { [text(...P1_PATH)]: [3, 9] }, lines: { [text(...L1_PATH)]: [1] } })))))
            .toEqual({ at: [], under: [], series: ["lines"] });
        // One comes back under it: the presses draw their own again.
        expect(sorted(nestedMoved(was, readOf({}, NO_SHADING)))).toEqual({ at: [], under: [], series: ["presses"] });
        // One for another, with a node's items moving beside them.
        const now = readOf({ items: new Map([[text(...H1_PATH), [runA]]]) }, shadingOf({ lines: { [text(...L1_PATH)]: [1] } }));
        expect(sorted(nestedMoved(was, now))).toEqual({ at: [text(...H1_PATH)], under: [], series: ["lines", "presses"] });
    });
});

describe("the steps a window made reads ago takes (#1438)", () => {
    const a = moveOf([["h1"]], [], ["halls"]);
    const b = moveOf([["h2"]], [["h1", "l1"]], ["lines"]);
    test("every step since, a path or a series moved in any of them moved; nothing from a read to itself", () => {
        const steps = new NestedMovedSteps();
        steps.record(1, undefined, undefined);
        steps.record(2, 1, a);
        steps.record(5, 2, b);
        expect(steps.since(5, 5)).toBe(NOTHING_MOVED);
        expect(steps.since(2, 5)).toBe(b);
        const both = steps.since(1, 5)!;
        expect([...both.at.keys()].sort()).toEqual([text("h1"), text("h2")].sort());
        expect([...both.under.keys()]).toEqual([text("h1", "l1")]);
        expect([...both.series].sort()).toEqual(["halls", "lines"]);
    });
    test("a step not known, or not kept, is not known", () => {
        const steps = new NestedMovedSteps();
        steps.record(2, 1, a);
        steps.record(3, 2, undefined);
        steps.record(4, 3, b);
        expect(steps.since(2, 4)).toBeUndefined();
        expect(steps.since(0, 2)).toBeUndefined();
        const kept = new NestedMovedSteps();
        for (let stamp = 1; stamp <= 40; stamp++) kept.record(stamp, stamp - 1, a);
        expect(kept.since(39, 40)).toBe(a);
        expect(kept.since(1, 40)).toBeUndefined();
    });
});

// ── What a kept window asks for ──────────────────────────────────────────────

describe("what a window kept asks the seam's refill for (#1438)", () => {
    const index = nestedWindowIndex(WINDOW);

    test("a press's items moving: the rows at its path and at every path above it, each told whether a row nests beneath it; the entries above stepped through", () => {
        const plan = nestedRefillPlan(index, moveOf([["h1", "l1", "p1"]]));
        expect(plan.kind).toBe("refill");
        expect(askedOf(plan)).toEqual({
            halls: { [text("h1")]: true },
            hall_table: { [text("h1")]: false },
            lines: { [text("h1", "l1")]: true },
            presses: { [text("h1", "l1", "p1")]: true },
        });
        if (plan.kind !== "refill") return;
        expect([...plan.refill.at]).toEqual([text("h1"), text("h1", "l1"), text("h1", "l1", "p1")].sort());
        expect([...plan.refill.through]).toEqual([text("h1"), text("h1", "l1")].sort());
        // The one entry they stand in: all the refill reads and fills of the window's two.
        expect([...plan.refill.roots]).toEqual(["h1"]);
        expect(plan.count).toBe(4);
    });

    test("a line's subtree moving: every row beneath it too, through a landing that draws no row", () => {
        const plan = nestedRefillPlan(index, moveOf([], [["h1", "l1"]]));
        expect(askedOf(plan)).toEqual({
            halls: { [text("h1")]: true },
            hall_table: { [text("h1")]: false },
            lines: { [text("h1", "l1")]: true },
            presses: { [text("h1", "l1", "p1")]: true, [text("h1", "l1", "p2")]: false },
            press_steps: { [text("h1", "l1", "p1", "main", "print")]: false, [text("h1", "l1", "p1", "main", "fold")]: false },
        });
        if (plan.kind !== "refill") return;
        expect([...plan.refill.through]).toContain(text("h1", "l1", "p1", "main"));
        expect([...plan.refill.at]).toContain(text("h1", "l1", "p1", "main"));
    });

    test("a path of another window's entries asks nothing; nothing moved here asks nothing", () => {
        expect(nestedRefillPlan(index, moveOf([["h9", "l1"]]))).toEqual({ kind: "kept" });
        expect(nestedRefillPlan(index, NOTHING_MOVED)).toEqual({ kind: "kept" });
    });

    test("a series all of whose rows moved: its rows alone, wherever they stand — none of another series at their paths or above them — each stepped down to", () => {
        const plan = nestedRefillPlan(index, moveOf([], [], ["presses"]));
        expect(askedOf(plan)).toEqual({
            presses: { [text("h1", "l1", "p1")]: true, [text("h1", "l1", "p2")]: false, [text("h1", "l2", "p3")]: false },
        });
        if (plan.kind !== "refill") return;
        expect([...plan.refill.at]).toEqual([text("h1", "l1", "p1"), text("h1", "l1", "p2"), text("h1", "l2", "p3")].sort());
        expect([...plan.refill.through]).toEqual([text("h1"), text("h1", "l1"), text("h1", "l2")].sort());
        expect(plan.count).toBe(3);
        // The halls, at the top: nothing to step through, and the table's rows at their paths are none of theirs.
        const halls = nestedRefillPlan(index, moveOf([], [], ["halls"]));
        expect(askedOf(halls)).toEqual({ halls: { [text("h1")]: true, [text("h2")]: false } });
        if (halls.kind === "refill") expect([...halls.refill.through]).toEqual([]);
        // Every entry a row of the series stands in: both halls; the presses', and the steps', the one hall.
        if (halls.kind === "refill") expect([...halls.refill.roots]).toEqual(["h1", "h2"]);
        expect([...plan.refill.roots]).toEqual(["h1"]);
        // Rows beneath a landing that draws none: stepped down to through its path.
        const steps = nestedRefillPlan(index, moveOf([], [], ["press_steps"]));
        expect(askedOf(steps)).toEqual({ press_steps: { [text("h1", "l1", "p1", "main", "print")]: false, [text("h1", "l1", "p1", "main", "fold")]: false } });
        if (steps.kind === "refill") {
            expect([...steps.refill.through]).toEqual([text("h1"), text("h1", "l1"), text("h1", "l1", "p1"), text("h1", "l1", "p1", "main")].sort());
        }
    });

    test("a series' rows beside a path whose cells moved: each row asked once; a series the window holds no row of asks nothing", () => {
        const plan = nestedRefillPlan(index, moveOf([["h1", "l1", "p1"]], [], ["presses", "lines"]));
        expect(askedOf(plan)).toEqual({
            halls: { [text("h1")]: true },
            hall_table: { [text("h1")]: false },
            lines: { [text("h1", "l1")]: true, [text("h1", "l2")]: true },
            presses: { [text("h1", "l1", "p1")]: true, [text("h1", "l1", "p2")]: false, [text("h1", "l2", "p3")]: false },
        });
        if (plan.kind === "refill") expect(plan.count).toBe(7);
        expect(nestedRefillPlan(index, moveOf([], [], ["stores"]))).toEqual({ kind: "kept" });
    });

    test("a moved path of an entry the window holds that it holds no row at is made whole: the rows it was made with did not say so", () => {
        expect(nestedRefillPlan(index, moveOf([["h1", "l9"]]))).toEqual({ kind: "whole" });
    });

    test("made under the folds (#1847), a moved path it holds no row at moves the rows it holds above it — a row beneath a folded row is not made — and its subtree likewise; none held above, nothing", () => {
        // A step of P2's, which the window made no row of: P2 does not show.
        const step = [["h1", "l1", "p2", "main", "print"]] as const;
        expect(nestedRefillPlan(index, moveOf(step))).toEqual({ kind: "whole" });
        const lazy = nestedRefillPlan(index, moveOf(step), true);
        expect(askedOf(lazy)).toEqual({
            halls: { [text("h1")]: true },
            hall_table: { [text("h1")]: false },
            lines: { [text("h1", "l1")]: true },
            presses: { [text("h1", "l1", "p2")]: false },
        });
        expect(askedOf(nestedRefillPlan(index, moveOf([], step), true))).toEqual(askedOf(lazy));
        // A line the window made no row of: its hall's rows alone.
        expect(askedOf(nestedRefillPlan(index, moveOf([["h1", "l9"]]), true))).toEqual({ halls: { [text("h1")]: true }, hall_table: { [text("h1")]: false } });
        // A path of another window's entry asks nothing, as ever.
        expect(nestedRefillPlan(index, moveOf([["h9", "l1"]]), true)).toEqual({ kind: "kept" });
        // A path it holds a row at: today's rule.
        expect(nestedRefillPlan(index, moveOf([["h1", "l1", "p1"]]), true)).toEqual(nestedRefillPlan(index, moveOf([["h1", "l1", "p1"]])));
    });

    test("a window holding a section row stays refilliable (sections are skipped, and parent linkage across an inner section is preserved); a second row of one id is made whole", () => {
        const topSec = [{ fixed: true, parent: none, charts: none, rows: [row(variant("section", { series: "s", path: [] }) as unknown as PlanRowId, "Section")] }, ...WINDOW];
        const topIdx = nestedWindowIndex(topSec);
        expect(topIdx.named).toBe(true);
        expect(nestedRefillPlan(topIdx, moveOf([["h1"]])).kind).toBe("refill");

        // H1: parent entry whose ONLY direct children are inner section headers still records hasChildren = true
        const H_ONLY_SEC = entry("halls", "h1");
        const INNER_SEC = variant("section", { series: "telemetry", path: ["h1"] }) as unknown as PlanRowId;
        const innerSecWindow: readonly PlanWireBlock[] = [{
            fixed: false, parent: none, charts: none,
            rows: [row(H_ONLY_SEC, "Hall 1"), row(INNER_SEC, "Telemetry", H_ONLY_SEC)],
        }];
        const innerIdx = nestedWindowIndex(innerSecWindow);
        expect(innerIdx.named).toBe(true);
        const innerPlan = nestedRefillPlan(innerIdx, moveOf([["h1"]]));
        expect(innerPlan.kind).toBe("refill");
        if (innerPlan.kind === "refill") {
            expect(innerPlan.refill.rows.get("halls")?.get(text("h1"))).toBe(true);
        }

        const twice = [WINDOW[0]!, { ...WINDOW[1]!, rows: [row(T1, "Table 1"), row(T1, "Table 1 again")] }];
        expect(nestedRefillPlan(nestedWindowIndex(twice), moveOf([["h2"]]))).toEqual({ kind: "whole" });
    });

    test("nestedGrafted preserves fixed section header blocks verbatim (L1) and preserves sibling inner section identity without collision (H2)", () => {
        const fixedBlock: PlanWireBlock = {
            fixed: true, parent: none, charts: none,
            rows: [row(variant("section", { series: "assets", path: [] }) as unknown as PlanRowId, "Assets")],
        };
        const telSec = row(variant("section", { series: "telemetry", path: ["h1"] }) as unknown as PlanRowId, "Telemetry", H1);
        const workSec = row(variant("section", { series: "work", path: ["h1"] }) as unknown as PlanRowId, "Work", H1);
        const heldBlocks: readonly PlanWireBlock[] = [
            fixedBlock,
            { fixed: false, parent: none, charts: none, rows: [WINDOW[0]!.rows[0]!, telSec, workSec, WINDOW[0]!.rows.at(-1)!] },
        ];
        // Fresh graft returns equal copies of fixedBlock + h1's rows (including both sibling inner sections)
        const telCopy = { ...telSec };
        const workCopy = { ...workSec };
        const madeBlocks: readonly PlanWireBlock[] = [
            { ...fixedBlock, rows: [{ ...fixedBlock.rows[0]! }] },
            { fixed: false, parent: none, charts: none, rows: [{ ...WINDOW[0]!.rows[0]! }, telCopy, workCopy] },
        ];
        const grafted = nestedGrafted(heldBlocks, new Set(["h1"]), madeBlocks);
        expect(grafted).toBeDefined();
        // L1: fixed block kept verbatim (same reference)
        expect(grafted![0]).toBe(fixedBlock);
        // H2: equal sibling inner sections each matched by (type, series, path) so original references stay intact
        expect(grafted![1]!.rows[1]).toBe(telSec);
        expect(grafted![1]!.rows[2]).toBe(workSec);
        expect(grafted).toBe(heldBlocks);
    });
});

describe("the rows a refill made, patched in (#1438)", () => {
    const index = nestedWindowIndex(WINDOW);
    const plan = nestedRefillPlan(index, moveOf([["h1", "l1", "p1"]]));
    if (plan.kind !== "refill") throw new Error("a refill asked");
    const asked = (rows: readonly PlanWireRow[]) => nestedPatched(WINDOW, index, plan, rows);
    const H1_ROW = WINDOW[0]!.rows[0]!;
    const L1_ROW = WINDOW[0]!.rows[1]!;
    const P1_ROW = WINDOW[0]!.rows[2]!;
    const T1_ROW = WINDOW[1]!.rows[0]!;

    test("each row made in its place, every other row and every untouched block the very object it was; a row made as it was stays the object it was", () => {
        const p1 = relabelled(P1_ROW, "P1 · busier");
        const t1 = relabelled(T1_ROW, "Table 1 · busier");
        // The hall's and the line's rows come back equal to what they were, as new objects.
        const patched = asked([{ ...H1_ROW }, { ...L1_ROW }, p1, t1])!;
        expect(patched).toBeDefined();
        expect(patched.blocks).not.toBe(WINDOW);
        expect(patched.blocks[0]!.rows[2]).toBe(p1);
        expect(patched.blocks[1]!.rows[0]).toBe(t1);
        expect(patched.blocks[0]!.rows[0]).toBe(H1_ROW);
        expect(patched.blocks[0]!.rows[1]).toBe(L1_ROW);
        WINDOW[0]!.rows.forEach((one, r) => { if (r !== 2) expect(patched.blocks[0]!.rows[r]).toBe(one); });
        expect([...patched.replaced]).toEqual([[0, [2]], [1, [0]]]);
    });

    test("only the second block's row made anew: the first block the very object it was", () => {
        const patched = asked([H1_ROW, L1_ROW, P1_ROW, relabelled(T1_ROW, "Table 1 · busier")])!;
        expect(patched.blocks[0]).toBe(WINDOW[0]);
        expect([...patched.replaced]).toEqual([[1, [0]]]);
    });

    test("every row made as it was: the same blocks", () => {
        const patched = asked([H1_ROW, L1_ROW, P1_ROW, T1_ROW])!;
        expect(patched.blocks).toBe(WINDOW);
        expect(patched.replaced.size).toBe(0);
    });

    test("a row asked not made, one not asked made, one made twice, or one under another parent: refused, the window made whole", () => {
        expect(asked([H1_ROW, L1_ROW, P1_ROW])).toBeUndefined();
        expect(asked([H1_ROW, L1_ROW, P1_ROW, T1_ROW, WINDOW[0]!.rows[5]!])).toBeUndefined();
        expect(asked([H1_ROW, L1_ROW, P1_ROW, P1_ROW])).toBeUndefined();
        expect(asked([H1_ROW, L1_ROW, { ...P1_ROW, parent: some(H1) }, T1_ROW])).toBeUndefined();
        expect(asked([H1_ROW, L1_ROW, P1_ROW, WINDOW[0]!.rows[5]!])).toBeUndefined();
    });
});

describe("an entry's rows made again under the folds, grafted in (#1847)", () => {
    const H1_ROW = WINDOW[0]!.rows[0]!;
    const T1_ROW = WINDOW[1]!.rows[0]!;
    const H2_ROW = WINDOW[0]!.rows[8]!;
    const T2_ROW = WINDOW[1]!.rows[1]!;
    /** The first hall's rows as a graft makes them, each a new object: P1 folded, its steps no longer made. */
    const h1Folded = (): PlanWireBlock[] => [
        { ...WINDOW[0]!, rows: WINDOW[0]!.rows.slice(0, 8).filter((_one, r) => r !== 3 && r !== 4).map((one) => ({ ...one })) },
        { ...WINDOW[1]!, rows: [{ ...T1_ROW }] },
    ] as PlanWireBlock[];
    const H1 = new Set(["h1"]);

    test("each entry's rows where its old rows stood; a row made as it was the very object it was; every other entry's rows and every block no row of which moved the objects they were", () => {
        const made = h1Folded();
        const grafted = nestedGrafted(WINDOW, H1, made)!;
        expect(grafted).toBeDefined();
        expect(idsOf(grafted[0]!.rows)).toEqual(idsOf([...WINDOW[0]!.rows.slice(0, 3), ...WINDOW[0]!.rows.slice(5)]));
        // The rows equal to what they were are the objects they were — the second hall's untouched.
        WINDOW[0]!.rows.forEach((one, r) => { if (r !== 3 && r !== 4) expect(grafted[0]!.rows).toContain(one); });
        expect(grafted[0]!.rows[0]).toBe(H1_ROW);
        expect(grafted[0]!.rows.at(-1)).toBe(H2_ROW);
        // The tables' block: its row made as it was, so the very block.
        expect(grafted[1]).toBe(WINDOW[1]);
    });

    test("a graft whose rows are all as they were gives the very blocks; one of the second entry alone moves its rows alone", () => {
        const same = [{ ...WINDOW[0]!, rows: WINDOW[0]!.rows.slice(0, 8).map((one) => ({ ...one })) }, { ...WINDOW[1]!, rows: [{ ...T1_ROW }] }] as PlanWireBlock[];
        expect(nestedGrafted(WINDOW, H1, same)).toBe(WINDOW);
        const h2 = nestedGrafted(WINDOW, new Set(["h2"]), [{ ...WINDOW[0]!, rows: [relabelled(H2_ROW, "Hall 2 · open")] }, { ...WINDOW[1]!, rows: [T2_ROW] }] as PlanWireBlock[])!;
        expect(h2[0]!.rows.slice(0, 8).every((one, r) => Object.is(one, WINDOW[0]!.rows[r]))).toBe(true);
        expect(h2[0]!.rows[8]!.gutter.label).toBe("Hall 2 · open");
        expect(h2[1]).toBe(WINDOW[1]);
    });

    test("another number of blocks, a row of an entry not asked for, or rows of an entry in a block that held none of it: refused, the window made whole", () => {
        expect(nestedGrafted(WINDOW, H1, h1Folded().slice(0, 1))).toBeUndefined();
        const stray = h1Folded();
        expect(nestedGrafted(WINDOW, H1, [{ ...stray[0]!, rows: [...stray[0]!.rows, { ...H2_ROW }] }, stray[1]!] as PlanWireBlock[])).toBeUndefined();
        const lone = [{ ...WINDOW[0]!, rows: [row(entry("halls", "h3"), "Hall 3")] }, { ...WINDOW[1]!, rows: [] }] as PlanWireBlock[];
        expect(nestedGrafted(WINDOW, new Set(["h3"]), lone)).toBeUndefined();
    });

    test("an empty-string entry key adjacent to a non-entry row does not swallow the non-entry row (#1847 review finding 11)", () => {
        const emptyRow = row(entry("halls", ""), "Blank");
        const sectionRow = row(variant("section", { series: "sec", path: [] }) as unknown as PlanRowId, "Section");
        const blocks = [{ fixed: false, parent: none, charts: none, rows: [emptyRow, sectionRow] }] as unknown as PlanWireBlock[];
        const updated = relabelled(emptyRow, "Blank · updated");
        const out = nestedGrafted(blocks, new Set([""]), [{ fixed: false, parent: none, charts: none, rows: [updated] }] as unknown as PlanWireBlock[])!;
        expect(out).toBeDefined();
        expect(out[0]!.rows).toEqual([updated, sectionRow]);
    });

    test("alternating noteRefilled and noteGrafted clears refilled links on grafted parts (#1847 review finding 10)", () => {
        const b0 = WINDOW;
        const b1 = [...WINDOW];
        const b2 = [...WINDOW];
        noteRefilled(b1, b0, new Map());
        expect(refilledFrom(b1)?.from).toBe(b0);
        noteGrafted(b2, [b1]);
        expect(graftedFrom(b2)?.parts).toEqual([b1]);
        expect(refilledFrom(b1)).toBeUndefined();
    });
});

// ── The event kinds' join over a window patched ─────────────────────────────

describe("the event kinds' join over a window patched (#1438)", () => {
    /** Presses land events: their rows draw marks, and a row of tiles beneath each. */
    const LANDINGS = [{
        key: "presses", name: "presses", draws: [variant("marks", null), variant("buckets", null)], kinds: [], series: [], top: false, under: none,
    }] as unknown as PlanLandingValue[];

    /** The events placed: each a job on a press, by the press's key. */
    function placedOn(jobs: readonly (readonly [press: string, key: string])[]): PlanEventPlacedValue {
        const byPress = new SortedMap<string, unknown[]>([], compareString);
        for (const [press, key] of jobs) byPress.set(press, [...(byPress.get(press) ?? []), { item: { kind: "job", key } }]);
        return { on: new SortedMap([["presses", new SortedMap([["marks", byPress]], compareString)]], compareString), lost: new SortedMap([], compareString) } as unknown as PlanEventPlacedValue;
    }

    /** A `place` that joins row by row as the seam's does: a press's row its jobs' marks, a row of tiles beneath it; every other row as it is. */
    const rowByRow = (given: string[][]): PlanEventSeamValue["place"] => (blocks, placed) => {
        given.push(blocks.flatMap((block) => idsOf(block.rows)));
        return blocks.map((block) => ({
            ...block,
            rows: block.rows.flatMap((one): PlanWireRow[] => {
                if (one.id.type !== "entry" || !sameText(one.id.value.series, "presses")) return [one];
                const key = one.id.value.path[one.id.value.path.length - 1]!;
                const marks = (placed.on.get("presses")?.get("marks")?.get(key) ?? []).map((p) => ({ key: `job ${p.item.key}` }));
                return [
                    { ...one, kind: variant("events", { marks }) } as unknown as PlanWireRow,
                    row(entry("presses.buckets", ...one.id.value.path), "tiles", one.id),
                ];
            }),
        }));
    };

    const leadAt = (version: number, placed: PlanEventPlacedValue): PlanEventLead =>
        ({ placed, shading: new SortedMap([], compareString), cells: undefined, version, error: undefined, period: "day", cellsPeriod: "day" }) as PlanEventLead;

    /** The join over a source whose page gives the blocks `current` holds. */
    function joining() {
        const given: string[][] = [];
        const current = { blocks: WINDOW as readonly PlanWireBlock[] };
        const src = { id: "window", page: () => some({ rows: current.blocks, entries: [] }), total: () => some(40n), seek: none, revision: () => some("R1"), refresh: () => null };
        const root = { rows: variant("pinned", src), links: [] } as unknown as PlanRootValue;
        const events: PlanEventRows = { seam: { placed: () => none, place: rowByRow(given) } as unknown as PlanEventSeamValue, landings: LANDINGS, paged: true };
        const { result, rerender } = renderHook(({ lead }) => usePlanEventRoot(root, root, lead, events, []),
            { initialProps: { lead: leadAt(1, placedOn([["p1", "J-1"]])) } });
        const read = (): PlanWireBlock[] => {
            const page = (result.current.data.rows as unknown as { value: PlanPagedSourceValue }).value.page(0n, 200n);
            return page.type === "some" ? page.value.rows : [];
        };
        return { given, current, read, rerender };
    }

    /** The window with P2's row, and the second hall's table row, made again. */
    function patchedWindow() {
        const blocks = [
            { ...WINDOW[0]!, rows: WINDOW[0]!.rows.map((one, r) => (r === 5 ? relabelled(one, "P2 · busier") : one)) },
            { ...WINDOW[1]!, rows: WINDOW[1]!.rows.map((one, r) => (r === 1 ? relabelled(one, "Table 2 · busier") : one)) },
        ] as PlanWireBlock[];
        noteRefilled(blocks, WINDOW, new Map([[0, [5]], [1, [1]]]));
        return blocks;
    }

    test("the rows patched in and the rows the events moved alone are joined again, in one place; what a join of the whole window gives; every other row the object it was", () => {
        const { given, current, read, rerender } = joining();
        const before = read();
        expect(given).toHaveLength(1);
        const patched = patchedWindow();
        expect(refilledFrom(patched)?.from).toBe(WINDOW);
        const now = placedOn([["p1", "J-1"], ["p3", "J-2"]]);
        rerender({ lead: leadAt(2, now) });
        current.blocks = patched;
        const after = read();
        expect(given).toHaveLength(2);
        expect(new Set(given[1])).toEqual(new Set(idsOf([P2, P3, T2].map((id) => row(id, "")))));
        expect(after).toEqual(rowByRow([])(patched as PlanWireBlock[], now, new SortedMap([], compareString), [], false));
        // P1's rows and the halls' are the objects they were.
        expect(after[0]!.rows[0]).toBe(before[0]!.rows[0]);
        expect(after[0]!.rows[2]).toBe(before[0]!.rows[2]);
        expect(after[0]!.rows[3]).toBe(before[0]!.rows[3]);
        // Read again over the same: nothing joined.
        expect(read()).toEqual(after);
        expect(given).toHaveLength(2);
    });

    test("the join kept for the blocks patched from is left as it was for them: read again, they give what a join of the whole of them gives", () => {
        const { given, current, read, rerender } = joining();
        read();
        current.blocks = patchedWindow();
        read();
        const now = placedOn([["p2", "J-3"]]);
        rerender({ lead: leadAt(2, now) });
        current.blocks = WINDOW;
        expect(read()).toEqual(rowByRow([])(WINDOW, now, new SortedMap([], compareString), [], false));
        // Joined again over the old blocks' own join: the rows the events moved alone.
        expect(new Set(given[given.length - 1])).toEqual(new Set(idsOf([row(P1, ""), row(P2, "")])));
    });

    test("a patch a few steps on joins every row patched since; one whose row comes back another row is joined whole", () => {
        const { given, current, read } = joining();
        read();
        const first = patchedWindow();
        const second = [{ ...first[0]!, rows: first[0]!.rows.map((one, r) => (r === 7 ? relabelled(one, "P3 · busier") : one)) }, first[1]!] as PlanWireBlock[];
        noteRefilled(second, first, new Map([[0, [7]]]));
        current.blocks = second;
        read();
        expect(new Set(given[1])).toEqual(new Set(idsOf([P2, P3, T2].map((id) => row(id, "")))));
        // A row patched in under another id: its places no longer hold what it makes.
        const odd = [{ ...WINDOW[0]!, rows: WINDOW[0]!.rows.map((one, r) => (r === 5 ? row(entry("presses", "h1", "l1", "p9"), "P9", L1) : one)) }, WINDOW[1]!] as PlanWireBlock[];
        noteRefilled(odd, WINDOW, new Map([[0, [5]]]));
        current.blocks = odd;
        const joined = read();
        expect(given[given.length - 1]).toHaveLength(odd[0]!.rows.length + odd[1]!.rows.length);
        expect(joined).toEqual(rowByRow([])(odd, placedOn([["p1", "J-1"]]), new SortedMap([], compareString), [], false));
    });

    test("events ahead catches a throw in seam.place and returns undefined so opening degrades cleanly (#1847 review finding 2)", () => {
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        try {
            const src: PlanPagedSourceValue = {
                id: "window-ahead-err",
                page: () => some({ rows: WINDOW as PlanWireBlock[], entries: [] }),
                total: () => some(40n),
                seek: none,
                revision: () => some("R1"),
                refresh: () => null,
                ahead: () => ({ made: new Set(["h1"]), rest: 0, blocks: WINDOW }),
            };
            const root = { rows: variant("pinned", src), links: [] } as unknown as PlanRootValue;
            const events: PlanEventRows = {
                seam: { placed: () => none, place: () => { throw new Error("boom"); } } as unknown as PlanEventSeamValue,
                landings: LANDINGS,
                paged: true,
            };
            const { result } = renderHook(() => usePlanEventRoot(root, root, leadAt(1, placedOn([])), events, []));
            const wrapped = (result.current.data.rows as unknown as { value: PlanPagedSourceValue }).value;
            expect(wrapped.ahead?.(0n, 200n, ["h1"], 100)).toBeUndefined();
            expect(errors).toHaveBeenCalled();
        } finally {
            errors.mockRestore();
        }
    });
});
