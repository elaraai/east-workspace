/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A window's rows made a level at a time (#1847): a Plan over rows read lean
 * beside their nested series index makes its rows by one walk of its series,
 * which makes every row as the series' emitters make them, the rows a refill
 * names (`plan-nested-refill.spec.ts`), or the rows that stand under the page's
 * folds — a row is made where the row above it shows, or the folds step
 * through its path. Held here over a print works nested as the plan-nested lab
 * nests it — halls, their lines, the presses on a line, each press's landing a
 * `kinds` block of cases not drawn stepping down to its steps, and a store's
 * landing drawn, a series of its own at its path — compiled over an in-memory
 * collection, every row the walk makes under each fold state held to the whole
 * build's rows and the formula worked out here; a row that derives from the
 * rows beneath it made with its whole subtree where it shows; a series that can
 * pin a row made, and every row above it, however folded; and the seam's
 * window functions over a window read in memory: under the folds, a window's
 * entries one at a time as a page grafts them in, and the series it shows.
 * What the seam says of each series beneath the top — whole, and however
 * folded — is held to the walk through the cut a page makes of the rows it
 * holds as a fold changes: over every two fold states of every fixture, an
 * entry cut holds exactly the rows the walk makes under the new folds, the
 * very rows held, and one made says why.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, BlobType, DateTimeType, DictType, East, FloatType, FunctionType, IntegerType, NullType, OptionType, SetType, SortedMap, SortedSet, StringType,
    StructType, VariantType, compareFor, equalFor, none, printFor, some, variant, type ExprType, type ValueTypeOf,
} from "@elaraai/east";
import * as e3 from "@elaraai/e3";
import { Slice } from "@elaraai/east-ui";
import { IndexedEntryType, PinnedSourceType, resolveRowSource, type ResolvedRowSource } from "@elaraai/east-ui/internal";
import {
    Data, Plan, PlanFoldsType, PlanHiddenType, PlanNestedLevelType, PlanNestedShadingType, PlanPayloadType, PlanRefillType, PlanWalkType, planNestedCut,
    seriesApplyFn, seriesWalkFn, type PlanCutReason, type PlanSeriesInput,
} from "@elaraai/e3-ui/internal";
import { planNestedShaded } from "../../src/plan/nested-read.js";
import { orderedPlanSource } from "../../src/plan/ordered-source.js";
import { refusingPlatform } from "../refusing-platform.js";
import { entry, readings, type Row, type RowId } from "./plan-rows.fixtures.js";

// ── A print works, nested as the lab nests it ────────────────────────────────

/** A step row's key: a kind of work, or an intake by its stock. */
const StepKey = VariantType({ intake: OptionType(StringType), work: StringType });
/** A step row: named by its key. */
const StepRow = StructType({});
/** What a press's landing is: the press's own and a machine's, not drawn; the store's, drawn. */
const LandingWhat = VariantType({ press: NullType, store: NullType, machine: NullType });
/** A press's landing: its kind, what it held each day and its step rows. */
const Landing = StructType({ what: LandingWhat, load: DictType(DateTimeType, FloatType), steps: DictType(StepKey, StepRow) });
/** A press: what it holds, its utilisation each day and its landing. */
const Press = StructType({ capacity: FloatType, utilisation: DictType(DateTimeType, FloatType), landing: DictType(StringType, Landing) });
/** A bay of a line: named. */
const Bay = StructType({ name: StringType });
/** A line: its name, its occupancy, its presses and its bays. */
const Line = StructType({ name: StringType, occupancy: DictType(DateTimeType, FloatType), rows: DictType(StringType, Press), bays: DictType(StringType, Bay) });
/** A hall: its name, its occupancy and its lines. */
const Hall = StructType({ name: StringType, occupancy: DictType(DateTimeType, FloatType), lines: DictType(StringType, Line) });
/** The halls, by key. */
const Halls = DictType(StringType, Hall);

type StepKeyValue = ValueTypeOf<typeof StepKey>;
type LandingValue = ValueTypeOf<typeof Landing>;
type PressValue = ValueTypeOf<typeof Press>;
type LineValue = ValueTypeOf<typeof Line>;
type HallValue = ValueTypeOf<typeof Hall>;

const D1 = new Date("2026-11-23T00:00:00Z");
const D2 = new Date("2026-11-24T00:00:00Z");

const byKey = <T>(...entries: [string, T][]) => new SortedMap(entries, compareFor(StringType));
const steps = (...keys: StepKeyValue[]) => new SortedMap(keys.map((k) => [k, {}] as const), compareFor(StepKey));
const landing = (what: "press" | "store" | "machine", load: [Date, number][], ...keys: StepKeyValue[]): LandingValue =>
    ({ what: variant(what, null), load: readings(...load), steps: steps(...keys) });
const press = (capacity: number, use: [Date, number][], landings: [string, LandingValue][]): PressValue =>
    ({ capacity, utilisation: readings(...use), landing: byKey(...landings) });
const line = (name: string, presses: [string, PressValue][], bays: string[] = []): LineValue =>
    ({ name, occupancy: readings([D1, 40], [D2, 60]), rows: byKey(...presses), bays: byKey(...bays.map((bay): [string, { name: string }] => [bay, { name: bay }])) });
const hall = (name: string, lines: [string, LineValue][]): HallValue => ({ name, occupancy: readings([D1, 50]), lines: byKey(...lines) });

const PRINT = variant("work", "Print");
const FOLD = variant("work", "Fold");
const BOARD = variant("intake", some("Board"));

/** Three halls: two lines of presses, one idle and taken by no series; a store's press and a machine's; a hall with no line. */
const HALLS: ValueTypeOf<typeof Halls> = byKey<HallValue>(
    ["h1", hall("Hall 1", [
        ["l1", line("Line 1", [
            ["p1", press(1000, [[D1, 80]], [["main", landing("press", [], PRINT, FOLD, BOARD)]])],
            ["p2", press(500, [[D2, 30]], [["main", landing("press", [], PRINT)], ["feed", landing("machine", [], BOARD)]])],
        ], ["b1", "b2"])],
        ["l2", line("Line 2", [["p3", press(0, [], [["main", landing("press", [], FOLD)]])]], ["b3"])],
    ])],
    ["h2", hall("Hall 2", [
        ["l3", line("Line 3", [["p4", press(2000, [[D1, 10]], [["store", landing("store", [[D1, 7], [D2, 9]], BOARD, PRINT)]])]])],
    ])],
    ["h3", hall("Hall 3", [])],
);

/** A step row's name. */
const stepName = (key: ExprType<typeof StepKey>) => key.match({
    intake: (_$, stock) => stock.match({ some: (_$2, s) => East.str`Intake · ${s}`, none: () => "Intake" }),
    work: (_$, work) => work,
});

/** The step rows beneath a landing. */
const stepRows = (key: string) => Plan.series.resources(StepRow, { key, title: "Steps", keyType: StepKey, label: (_s, k) => stepName(k) });

/**
 * The works as the lab lays them out: halls, folded where they have no line; lines; presses, folded, an idle one taken
 * by none; each press's landing by its kind — the press's and a machine's not drawn, their steps at their level; the
 * store's drawn and folded, its load at its path and its steps beneath.
 */
const LAB = [Plan.series.group(Hall, {
    key: "halls", title: "Halls", label: (h) => h.name, collapsed: (h) => h.lines.size().equal(0n),
    summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) }))),
    children: Plan.children("lines", [Plan.series.group(Line, {
        key: "lines", title: "Lines", label: (l) => l.name,
        summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) }))),
        children: Plan.children("rows", [Plan.series.group(Press, {
            key: "presses", title: "Presses", label: (_p, code) => code, collapsed: true, match: (p) => p.capacity.greater(0.0),
            summary: Plan.heatCells(Plan.values("utilisation", (u) => ({ value: some(u) }))),
            children: Plan.children("landing", [Plan.series.kinds(Landing, "what", {
                press: { title: "Press", row: false, children: Plan.children("steps", [stepRows("press_steps")]) },
                store: {
                    title: "Store", label: (_l, k) => k, collapsed: true,
                    series: [Plan.series.heat(Landing, { key: "store_load", title: "Store load", cells: Plan.heatCells(Plan.values("load", (v) => ({ value: some(v) }))) })],
                    children: Plan.children("steps", [stepRows("store_steps")]),
                },
                machine: { title: "Machine", row: false, children: Plan.children("steps", [stepRows("machine_steps")]) },
            })]),
        })]),
    })]),
})] as unknown as PlanSeriesInput;

/**
 * The works again, each level a row that derives from the rows beneath it: a line's runs rolling up its presses', a
 * press's strip their steps' mean; and a hall's heat over its lines', at the top.
 */
const DERIVED = [
    Plan.series.group(Hall, {
        key: "d_halls", title: "Halls", label: (h) => h.name,
        children: Plan.children("lines", [Plan.series.span(Line, {
            key: "d_lines", title: "Line runs", label: (l) => l.name, runs: () => [], rollup: "union", collapsed: true,
            children: Plan.children("rows", [Plan.series.group(Press, {
                key: "d_presses", title: "Presses", label: (_p, code) => code, summaryAggregate: "mean", collapsed: true,
                children: Plan.children("landing", [Plan.series.kinds(Landing, "what", {
                    press: { key: "d_press", title: "Press", row: false, children: Plan.children("steps", [stepRows("d_press_steps")]) },
                    store: { key: "d_store", title: "Store", row: false, children: Plan.children("steps", [stepRows("d_store_steps")]) },
                    machine: { key: "d_machine", title: "Machine", row: false, children: Plan.children("steps", [stepRows("d_machine_steps")]) },
                })]),
            })]),
        })]),
    }),
    Plan.series.heat(Hall, {
        key: "d_hall_heat", title: "Hall heat", label: (h) => h.name, collapsed: true,
        cells: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) }))),
        children: Plan.children("lines", [Plan.series.heat(Line, {
            key: "d_line_heat", title: "Line heat", label: (l) => l.name, cells: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) }))),
        })]),
    }),
] as unknown as PlanSeriesInput;
/** The series of {@link DERIVED} whose rows derive from the rows beneath them. */
const DERIVES = new Set(["d_lines", "d_presses", "d_hall_heat"]);

/** The works with a chart of each line's presses that pins a row, beside its bays, which none does. */
const PINNED = [Plan.series.group(Hall, {
    key: "pin_halls", title: "Halls", label: (h) => h.name, collapsed: true,
    children: Plan.children("lines", [Plan.series.group(Line, {
        key: "pin_lines", title: "Lines", label: (l) => l.name, collapsed: true,
        children: [
            Plan.children("rows", [Plan.series.chart(Press, {
                key: "pin_presses", title: "Presses", label: (_p, code) => code, pinned: (p) => p.capacity.greater(0.0),
                layers: [Plan.line(Plan.values("utilisation", (v) => ({ y: v })))],
            })]),
            Plan.children("bays", [Plan.series.events(Bay, { key: "pin_bays", title: "Bays", label: (b) => b.name, marks: () => [] })]),
        ],
    })]),
})] as unknown as PlanSeriesInput;

/**
 * The works with each hall a resource whose own row's strip is worked out from the rows beneath it (#1827) — which its
 * walk does not make whole — over its lines and their presses, folded.
 */
const SUMMED = [Plan.series.resources(Hall, {
    key: "s_halls", title: "Halls", label: (h) => h.name, summaryAggregate: "mean",
    children: Plan.children("lines", [Plan.series.group(Line, {
        key: "s_lines", title: "Lines", label: (l) => l.name,
        summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) }))),
        children: Plan.children("rows", [Plan.series.heat(Press, {
            key: "s_presses", title: "Presses", label: (_p, code) => code, collapsed: true,
            cells: Plan.heatCells(Plan.values("utilisation", (u) => ({ value: some(u) }))),
        })]),
    })]),
})] as unknown as PlanSeriesInput;

/**
 * A resource with `summaryAggregate` over a child `heat` that itself derives its cells by `aggregate` over
 * grandchildren (#1847 review finding 3): the resource must walk whole when shown so the child derives its heat cells
 * and populates the folded resource's summary strip identically to the eager walk.
 */
const SUMMED_DERIVED = [Plan.series.resources(Hall, {
    key: "sd_halls", title: "Halls", label: (h) => h.name, summaryAggregate: "mean", collapsed: true,
    children: Plan.children("lines", [Plan.series.heat(Line, {
        key: "sd_lines", title: "Lines", label: (l) => l.name, collapsed: true, aggregate: "mean",
        cells: () => Plan.heatCells([]),
        children: Plan.children("rows", [Plan.series.heat(Press, {
            key: "sd_presses", title: "Presses", label: (_p, code) => code,
            cells: Plan.heatCells(Plan.values("utilisation", (u) => ({ value: some(u) }))),
        })]),
    })]),
})] as unknown as PlanSeriesInput;

/**
 * The works with each line's runs rolling up the rows beneath it — its presses over their steps and, made with them, a
 * chart of their use that pins a row; and its bays, which none does: rows made whole beneath a row that derives from
 * them, the presses' and the chart's — and the steps beneath a press — however that row is folded.
 */
const DERIVED_PINNED = [Plan.series.group(Hall, {
    key: "dp_halls", title: "Halls", label: (h) => h.name, collapsed: true,
    children: Plan.children("lines", [Plan.series.span(Line, {
        key: "dp_lines", title: "Line runs", label: (l) => l.name, runs: () => [], rollup: "union", collapsed: true,
        children: [
            Plan.children("rows", [
                Plan.series.group(Press, {
                    key: "dp_presses", title: "Presses", label: (_p, code) => code, collapsed: true,
                    children: Plan.children("landing", [Plan.series.kinds(Landing, "what", {
                        press: { key: "dp_press", title: "Press", row: false, children: Plan.children("steps", [stepRows("dp_press_steps")]) },
                        store: { key: "dp_store", title: "Store", row: false, children: Plan.children("steps", [stepRows("dp_store_steps")]) },
                        machine: { key: "dp_machine", title: "Machine", row: false, children: Plan.children("steps", [stepRows("dp_machine_steps")]) },
                    })]),
                }),
                Plan.series.chart(Press, {
                    key: "dp_use", title: "Use", label: (_p, code) => code, pinned: (p) => p.capacity.greater(0.0),
                    layers: [Plan.line(Plan.values("utilisation", (v) => ({ y: v })))],
                }),
            ]),
            Plan.children("bays", [Plan.series.events(Bay, { key: "dp_bays", title: "Bays", label: (b) => b.name, marks: () => [] })]),
        ],
    })]),
})] as unknown as PlanSeriesInput;

// ── The walk, compiled ───────────────────────────────────────────────────────

type Hidden = ValueTypeOf<typeof PlanHiddenType>;
type Walk = ValueTypeOf<typeof PlanWalkType>;
type Folds = ValueTypeOf<typeof PlanFoldsType>;
type Block = ValueTypeOf<typeof Plan.Types.Block>;
/** A series list's walk, compiled: `(data, hidden, walk) → blocks`. */
type Walked = (data: typeof HALLS, hidden: Hidden, walk: Walk) => Block[];
/** A series list's apply, compiled: `(data, hidden) → blocks`. */
type Applied = (data: typeof HALLS, hidden: Hidden) => Block[];

const printPath = printFor(ArrayType(StringType));
const printId = printFor(Plan.Types.RowId);
const sameRow = equalFor(Plan.Types.Row);
const sameBlocks = equalFor(ArrayType(Plan.Types.Block));
const hiding = (...keys: string[]): Hidden => new SortedSet(keys, compareFor(StringType));

/** The walk that makes every row. */
const WHOLE: Walk = { named: none, folds: none, depth: 0n, shows: true };

/** A series list's walk and apply over the halls, compiled. */
function built(series: PlanSeriesInput): { walked: Walked; applied: Applied } {
    const walk = seriesWalkFn(series, Halls);
    assert.ok(walk !== undefined, "every series makes its rows by the walk");
    return {
        walked: East.compile(walk as never, []) as unknown as Walked,
        applied: East.compile(seriesApplyFn(series, Halls) as never, []) as unknown as Applied,
    };
}

const lab = built(LAB);

/** The page's folds: rows toggled by their ids, the levels left standing, and the paths stepped through. */
function foldsOf(given: { readonly toggled?: readonly [RowId, boolean][]; readonly standing?: number; readonly through?: readonly string[][] } = {}): Folds {
    return {
        toggled: new SortedMap((given.toggled ?? []).map(([id, folded]) => [printId(id), folded] as const), compareFor(StringType)),
        standing: given.standing === undefined ? none : some(BigInt(given.standing)),
        through: new SortedSet((given.through ?? []).map((path) => printPath(path)), compareFor(StringType)),
    };
}

/** The walk under the page's folds, at the top. */
const under = (folds: Folds): Walk => ({ named: none, folds: some(folds), depth: 0n, shows: true });

/** The rows of some blocks, in order. */
const rowsIn = (blocks: readonly Block[]): Row[] => blocks.flatMap((block) => block.rows);

/** A row's series' key. */
const seriesOf = (row: Row): string => row.id.value.series;

/**
 * The rows that stand under the folds, worked out from the whole build's rows: every top row, and every row the row
 * above which descends — it shows, every row above it open by the formula, or the folds step through its path — or
 * beneath a row that derives from the rows beneath it and descends. A row is folded as the viewer toggled it; else, where
 * levels stand, where its depth is at least theirs; else as it declares.
 *
 * @param full - The whole build's rows
 * @param folds - The page's folds
 * @param derives - The keys of the series whose rows derive from the rows beneath them
 * @returns The rows made, in the whole build's order
 */
function expectedUnder(full: readonly Row[], folds: Folds, derives: ReadonlySet<string> = new Set()): Row[] {
    const byId = new Map(full.map((row) => [printId(row.id), row]));
    const parentOf = (row: Row): Row | undefined => (row.parent.type === "some" ? byId.get(printId(row.parent.value)) : undefined);
    const depthOf = (row: Row): number => {
        let depth = 0;
        for (let above = parentOf(row); above !== undefined; above = parentOf(above)) depth += 1;
        return depth;
    };
    const folded = (row: Row): boolean => {
        const toggled = folds.toggled.get(printId(row.id));
        if (toggled !== undefined) return toggled;
        return folds.standing.type === "some" ? BigInt(depthOf(row)) >= folds.standing.value : row.collapsed;
    };
    const shows = (row: Row): boolean => {
        const parent = parentOf(row);
        return parent === undefined || (shows(parent) && !folded(parent));
    };
    const descends = (row: Row): boolean => shows(row) || folds.through.has(printPath(row.id.value.path));
    const made = (row: Row): boolean => {
        const parent = parentOf(row);
        if (parent === undefined || descends(parent)) return true;
        for (let above: Row | undefined = parent; above !== undefined; above = parentOf(above)) {
            if (derives.has(seriesOf(above)) && descends(above)) return true;
        }
        return false;
    };
    return full.filter(made);
}

/**
 * The rows the walk makes under the folds: exactly the rows worked out, in the whole build's order, each the whole
 * build's row with its id — save a span row none of whose own rows beneath were made, which may say it has none, its
 * `rollup` the only thing that reads it.
 */
function assertUnder(what: string, series: { walked: Walked; applied: Applied }, folds: Folds, derives?: ReadonlySet<string>, hidden: Hidden = hiding()): Row[] {
    const full = rowsIn(series.applied(HALLS, hidden));
    const expected = expectedUnder(full, folds, derives);
    const made = rowsIn(series.walked(HALLS, hidden, under(folds)));
    assert.deepEqual(made.map((row) => printId(row.id)), expected.map((row) => printId(row.id)), `${what}: the rows that stand under the folds, in order`);
    const parents = new Set(made.flatMap((row) => (row.parent.type === "some" ? [printId(row.parent.value)] : [])));
    made.forEach((row, i) => {
        const eager = expected[i]!;
        if (sameRow(row, eager)) return;
        const spans = row.kind.type === "span" && eager.kind.type === "span" ? { made: row.kind.value, whole: eager.kind.value } : undefined;
        assert.ok(spans !== undefined && !parents.has(printId(row.id)),
            `${what}: ${printId(row.id)} is the whole build's row, or a span row none of whose rows beneath were made`);
        assert.ok(sameRow({ ...row, kind: variant("span", { ...spans.made, rollup: spans.whole.rollup }) }, eager),
            `${what}: ${printId(row.id)} differs from the whole build's row in its rollup alone`);
    });
    return made;
}

/** The ids of a series' rows, of the rows given. */
const idsOf = (rows: readonly Row[], series: string): string[] => rows.filter((row) => seriesOf(row) === series).map((row) => printId(row.id));

describe("A Plan's rows by one walk (#1847)", () => {
    test("made whole, the very blocks the series' emitters make: every series shown, and each series with rows hidden in turn", () => {
        for (const [what, list] of [
            ["the lab's works", LAB], ["rows that derive from beneath", DERIVED], ["a chart that pins", PINNED], ["a resource's strip from beneath", SUMMED],
            ["rows that derive over a chart that pins", DERIVED_PINNED],
        ] as const) {
            const { walked, applied } = built(list);
            const series = [...new Set(rowsIn(applied(HALLS, hiding())).map(seriesOf))];
            for (const hidden of [hiding(), ...series.map((key) => hiding(key))]) {
                assert.ok(sameBlocks(walked(HALLS, hidden, WHOLE), applied(HALLS, hidden)), `${what}, hiding ${[...hidden].join(", ") || "nothing"}`);
            }
        }
    });

    test("the whole build holds every row the tests ask for: idle presses taken by none, landings not drawn, a store's drawn", () => {
        const full = rowsIn(lab.applied(HALLS, hiding()));
        const series = new Set(full.map(seriesOf));
        for (const key of ["halls", "lines", "presses", "press_steps", "store", "store_load", "store_steps", "machine_steps"]) assert.ok(series.has(key), `a row of ${key}`);
        assert.ok(!series.has("press") && !series.has("machine"), "a press's and a machine's landing are not drawn");
        assert.deepEqual(idsOf(full, "presses").filter((id) => id.includes("l2")), [], "an idle press is taken by no series");
    });
});

describe("Under the page's folds, a row is made where the row above it shows (#1847)", () => {
    const h1 = entry("halls", "h1");
    const h2 = entry("halls", "h2");
    const h3 = entry("halls", "h3");
    const l1 = entry("lines", "h1", "l1");
    const p1 = entry("presses", "h1", "l1", "p1");
    const p4 = entry("presses", "h2", "l3", "p4");
    const store = entry("store", "h2", "l3", "p4", "store");

    test("as the rows declare: halls with lines open, lines open, presses folded and the store's landing folded", () => {
        const made = assertUnder("declared", lab, foldsOf());
        assert.ok(idsOf(made, "presses").length > 0, "the presses stand under open lines");
        assert.ok(idsOf(made, "press_steps").length > 0 && idsOf(made, "store").length > 0, "a folded press that shows: the rows a level beneath it");
        assert.deepEqual([...idsOf(made, "store_load"), ...idsOf(made, "store_steps")], [], "the store's landing, beneath a folded press, shows none of its own");
    });

    test("every hall folded: the halls and their lines alone", () => {
        const made = assertUnder("every hall folded", lab, foldsOf({ toggled: [[h1, true], [h2, true], [h3, true]] }));
        assert.deepEqual([...new Set(made.map(seriesOf))], ["halls", "lines"]);
    });

    test("one hall open of the folded, a line under it open, a press under that open", () => {
        assertUnder("one hall open", lab, foldsOf({ toggled: [[h1, false], [h2, true], [h3, true]] }));
        assertUnder("a line under it open", lab, foldsOf({ standing: 0, toggled: [[h1, false], [l1, false]] }));
        const made = assertUnder("a press under that open", lab, foldsOf({ standing: 0, toggled: [[h1, false], [l1, false], [p1, false]] }));
        assert.ok(idsOf(made, "press_steps").length > 0, "an open press's steps, through its landing not drawn");
    });

    test("what Collapse all and Expand all leave standing, and toggles against it", () => {
        assertUnder("every level folded", lab, foldsOf({ standing: 0 }));
        assertUnder("one level open", lab, foldsOf({ standing: 1 }));
        assertUnder("two levels open", lab, foldsOf({ standing: 2 }));
        assertUnder("a hall folded against two levels open", lab, foldsOf({ standing: 2, toggled: [[h1, true]] }));
        // Every level open: every row, as the whole build makes it.
        const full = rowsIn(lab.applied(HALLS, hiding()));
        const made = assertUnder("every level open", lab, foldsOf({ standing: 99 }));
        assert.equal(made.length, full.length);
    });

    test("a toggle on a row whose parent is folded opens nothing beneath it", () => {
        const made = assertUnder("a press opened under a folded line", lab, foldsOf({ standing: 1, toggled: [[p1, false]] }));
        assert.deepEqual(idsOf(made, "press_steps"), [], "the press is made, and does not show, so nothing beneath it is");
        const store4 = assertUnder("the store's landing opened under an open press", lab, foldsOf({ toggled: [[p4, false], [store, false]] }));
        assert.ok(idsOf(store4, "store_steps").length > 0 && idsOf(store4, "store_load").length > 0, "the store's load and steps");
    });

    test("what is hidden is left out as the whole build leaves it out", () => {
        assertUnder("lines hidden", lab, foldsOf({ standing: 2 }), undefined, hiding("lines"));
        assertUnder("the store's load hidden", lab, foldsOf({ standing: 99 }), undefined, hiding("store_load"));
    });

    test("the folds stepping through a hall's and one of its lines' paths make that line's presses, and nothing beneath them, every hall folded", () => {
        const folds = foldsOf({ standing: 0, through: [["h1"], ["h1", "l1"]] });
        const made = assertUnder("stepped through", lab, folds);
        assert.deepEqual(idsOf(made, "presses"), [printId(p1), printId(entry("presses", "h1", "l1", "p2"))], "Line 1's presses alone");
        assert.deepEqual([...new Set(made.map(seriesOf))], ["halls", "lines", "presses"], "nothing beneath the presses");
    });
});

describe("Under the page's folds, a row derived from the rows beneath it has them made whole where it descends (#1847)", () => {
    const derived = built(DERIVED);

    test("its whole subtree where it shows, whatever is folded in it; where it does not, its rows alone, a span's saying it has none", () => {
        // Every level folded: the halls' lines are made and do not show, so none of their presses is.
        const folded = assertUnder("every level folded", derived, foldsOf({ standing: 0 }), DERIVES);
        assert.deepEqual(idsOf(folded, "d_presses"), []);
        const runs = folded.find((row) => printId(row.id) === printId(entry("d_lines", "h1", "l1")));
        assert.ok(runs?.kind.type === "span" && runs.kind.value.rollup.type === "none", "a line's runs, none of its presses made, roll nothing up");
        assert.ok(idsOf(folded, "d_line_heat").length > 0, "a hall's heat, at the top, has its lines made");
        // A hall open: its lines show, and every row beneath them is made, presses and steps, though each is folded.
        const open = assertUnder("a hall open", derived, foldsOf({ standing: 0, toggled: [[entry("d_halls", "h1"), false]] }), DERIVES);
        assert.ok(idsOf(open, "d_presses").length > 0 && idsOf(open, "d_press_steps").length > 0, "Hall 1's lines' whole subtree");
        assert.deepEqual(idsOf(open, "d_store_steps"), [], "Hall 2's lines show no row beneath them");
        assertUnder("stepped through a line", derived, foldsOf({ standing: 0, through: [["h2", "l3"]] }), DERIVES);
    });
});

describe("Under the page's folds, a series that can pin a row has its rows made, however folded (#1847)", () => {
    test("a chart giving `pinned` beneath two folded levels: its rows and every row above them; a sibling step with none beneath not walked", () => {
        const pinned = built(PINNED);
        const full = rowsIn(pinned.applied(HALLS, hiding()));
        const made = rowsIn(pinned.walked(HALLS, hiding(), under(foldsOf({ standing: 0 }))));
        assert.deepEqual(idsOf(made, "pin_presses"), idsOf(full, "pin_presses"), "every pinned chart's row");
        assert.ok(idsOf(full, "pin_presses").length > 0);
        assert.deepEqual(idsOf(made, "pin_halls"), idsOf(full, "pin_halls"));
        assert.deepEqual(idsOf(made, "pin_lines"), idsOf(full, "pin_lines"));
        assert.deepEqual(idsOf(made, "pin_bays"), [], "the bays, beside them, are not walked");
        assert.ok(idsOf(full, "pin_bays").length > 0);
        const byId = new Map(full.map((row) => [printId(row.id), row]));
        made.forEach((row) => assert.ok(sameRow(row, byId.get(printId(row.id))!), `${printId(row.id)} is the whole build's row`));
        // The whole build's order.
        const order = full.map((row) => printId(row.id));
        assert.deepEqual(made.map((row) => printId(row.id)), order.filter((id) => made.some((row) => printId(row.id) === id)));
    });
});

// ── The seam's window functions, over a window read in memory ───────────────

/** An entry of the halls' window, its row joined. */
const Entry = IndexedEntryType(StringType, Hall, Hall, VariantType({ primary: StringType }));
const Entries = ArrayType(Entry);
const ENTRIES: ValueTypeOf<typeof Entries> = [...HALLS].map(([key, value]) => ({ ik: variant("primary", key), key, value: none, row: some(value) }));

/** The halls as a pinned source of index entries, a window at a time: what a Plan over lean rows reads its windows of. */
const SOURCE = East.value({
    id: "halls",
    page: East.function([IntegerType, IntegerType], OptionType(Entries), ($, offset, limit) => {
        const all = $.const(ENTRIES, Entries);
        const end = $.let(offset.add(limit), IntegerType);
        return some(all.slice(offset, end.less(all.size()).ifElse(() => end, () => all.size())));
    }),
    total: East.function([], OptionType(IntegerType), () => some(BigInt(ENTRIES.length))),
    seek: none,
    revision: East.function([], OptionType(StringType), () => some("r1")),
    refresh: East.function([OptionType(StringType)], NullType, () => null),
}, PinnedSourceType(Entries));

const WindowFunctionsType = StructType({
    rows: FunctionType([IntegerType, IntegerType, BlobType, DictType(StringType, BlobType), PlanNestedShadingType], OptionType(Plan.Types.Blocks)),
    refill: FunctionType([IntegerType, IntegerType, BlobType, DictType(StringType, BlobType), PlanNestedShadingType, PlanRefillType], OptionType(ArrayType(Plan.Types.Row))),
    lazy: FunctionType([IntegerType, IntegerType, BlobType, DictType(StringType, BlobType), PlanNestedShadingType, PlanFoldsType, SetType(StringType)], OptionType(Plan.Types.Blocks)),
});

/** The seam's window functions over the halls, as a Plan's root makes them, its rows filled with what they hold. */
const windows = East.compile(East.function([], WindowFunctionsType, ($) => {
    const ordered = orderedPlanSource(resolveRowSource(SOURCE, "Plan") as Extract<ResolvedRowSource, { kind: "ordered" }>);
    const walked = $.const(seriesWalkFn(LAB, Halls)!);
    const nothing = $.const(new Set<string>(), PlanHiddenType);
    const whole = $.const(WHOLE, PlanWalkType);
    const shade = $.const(planNestedShaded);
    const fill = East.function([Halls, BlobType], Halls, (_$2, rows) => rows);
    const made = ordered.nestedWalked($, (source) => walked(source, nothing, whole), (source, walk) => walked(source, nothing, walk), fill,
        new Set<string>(), new Set<string>(), shade);
    return East.value({ rows: made.rows, refill: made.refill, lazy: made.lazy }, WindowFunctionsType);
}) as never, [])() as unknown as {
    rows: (offset: bigint, limit: bigint, cells: Uint8Array, drafted: SortedMap<string, Uint8Array>, shading: ValueTypeOf<typeof PlanNestedShadingType>) => { type: "some"; value: Block[] } | { type: "none" };
    refill: (offset: bigint, limit: bigint, cells: Uint8Array, drafted: SortedMap<string, Uint8Array>, shading: ValueTypeOf<typeof PlanNestedShadingType>,
        refill: ValueTypeOf<typeof PlanRefillType>) => { type: "some"; value: Row[] } | { type: "none" };
    lazy: (offset: bigint, limit: bigint, cells: Uint8Array, drafted: SortedMap<string, Uint8Array>, shading: ValueTypeOf<typeof PlanNestedShadingType>,
        folds: Folds, only: SortedSet<string>) => { type: "some"; value: Block[] } | { type: "none" };
};

const CELLS = new Uint8Array();
const DRAFTED = new SortedMap<string, Uint8Array>([], compareFor(StringType));
const SHADING: ValueTypeOf<typeof PlanNestedShadingType> = new SortedMap([], compareFor(StringType));
const only = (...ids: string[]) => new SortedSet(ids, compareFor(StringType));
/** A window function's blocks, read. */
const blocksOf = (read: { type: "some"; value: Block[] } | { type: "none" }): Block[] => {
    assert.equal(read.type, "some", "the window is read");
    return read.type === "some" ? read.value : [];
};

describe("The seam's window functions over the walk (#1847)", () => {
    test("`rows`: every row, as the walk makes the window whole", () => {
        assert.ok(sameBlocks(blocksOf(windows.rows(0n, 10n, CELLS, DRAFTED, SHADING)), lab.applied(HALLS, hiding())));
    });

    test("`lazy`: the rows under the folds, every level open the window's rows; `only` naming an entry, that entry's rows as the whole window's", () => {
        const open = blocksOf(windows.lazy(0n, 10n, CELLS, DRAFTED, SHADING, foldsOf({ standing: 99 }), only()));
        assert.ok(sameBlocks(open, blocksOf(windows.rows(0n, 10n, CELLS, DRAFTED, SHADING))), "every level open: the window's rows");
        for (const folds of [foldsOf(), foldsOf({ standing: 0 }), foldsOf({ standing: 1, toggled: [[entry("halls", "h1"), false]] })]) {
            const whole = blocksOf(windows.lazy(0n, 10n, CELLS, DRAFTED, SHADING, folds, only()));
            assert.ok(sameBlocks(whole, lab.walked(HALLS, hiding(), under(folds))), "the whole window: the walk's blocks under the folds");
            for (const id of ["h1", "h2", "h3"]) {
                const one = blocksOf(windows.lazy(0n, 10n, CELLS, DRAFTED, SHADING, folds, only(id)));
                const itsOwn = whole.map((block) => ({ ...block, rows: block.rows.filter((row) => row.id.value.path[0] === id) }));
                assert.ok(sameBlocks(one, itsOwn), `${id}'s rows alone, as the whole window gives them`);
            }
        }
    });

    test("`refill`: the rows a refill names, each the window's row with its id", () => {
        const at = (...path: string[]) => printPath(path);
        const refill: ValueTypeOf<typeof PlanRefillType> = {
            rows: new SortedMap([["halls", new SortedMap([[at("h1"), true]], compareFor(StringType))], ["lines", new SortedMap([[at("h1", "l1"), true]], compareFor(StringType))]],
                compareFor(StringType)),
            at: new SortedSet([at("h1"), at("h1", "l1")], compareFor(StringType)),
            through: new SortedSet([at("h1")], compareFor(StringType)),
            roots: new SortedSet(["h1"], compareFor(StringType)),
        };
        const read = windows.refill(0n, 10n, CELLS, DRAFTED, SHADING, refill);
        assert.equal(read.type, "some");
        const made = read.type === "some" ? read.value : [];
        const full = rowsIn(blocksOf(windows.rows(0n, 10n, CELLS, DRAFTED, SHADING)));
        assert.deepEqual(made.map((row) => printId(row.id)), [printId(entry("halls", "h1")), printId(entry("lines", "h1", "l1"))]);
        made.forEach((row) => assert.ok(sameRow(row, full.find((one) => printId(one.id) === printId(row.id))!)));
    });
});

// ── The seam on a Plan's root ────────────────────────────────────────────────

/** The halls as a record, its rows read lean beside their nested series index. */
const hallsRecord = e3.record("walk_halls", Halls, {
    initial: HALLS,
    indexes: (index) => ({
        walk_halls_by_name: index.on(["name"]),
        walk_halls_in_time: index.nestedSeries({
            collections: {
                occupancy: index.nestedSeries.values(),
                lines: index.nestedSeries.rows({
                    // A hall's heat over its lines', and a hall's strip over them, subtotal them by their mean.
                    occupancy: index.nestedSeries.values({ rollup: "mean" }),
                    rows: index.nestedSeries.rows({
                        utilisation: index.nestedSeries.values({ rollup: "mean" }),
                        landing: index.nestedSeries.rows({ load: index.nestedSeries.values(), steps: index.nestedSeries.rows({}) }),
                    }),
                    bays: index.nestedSeries.rows({}),
                }),
            },
            tile: "day",
            summary: ["week", "month"],
        }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const axis = () => Plan.axis({ window: { min: new Date("2026-11-01T00:00:00Z"), max: new Date("2026-12-01T00:00:00Z") }, resolution: "week" });

/** The nested seam of a Plan over the halls' record, its rows read lean beside their nested series index. */
function seamOf(series: PlanSeriesInput, more: { readonly hidden?: string[]; readonly links?: boolean } = {}) {
    const program = East.function([], PlanPayloadType, () => Plan.Payload({
        axis: axis(), series: series as never,
        ...(more.hidden !== undefined ? { hidden: more.hidden } : {}),
        ...(more.links === true
            ? { links: [Plan.link({ key: "feed", from: Plan.ref("halls", "h1"), fromRun: "r", to: Plan.ref("halls", "h2"), toRun: "r" })] }
            : {}),
        slice: { slice: Slice.bindRecords("rows", { rows: { source: Data.bindPaged(hallsRecord, { indexes: ["walk_halls_by_name", "walk_halls_in_time"] }) } }) as never },
    }));
    const nested = (East.compile(program, refusingPlatform)() as ValueTypeOf<PlanPayloadType>).plan.nested;
    assert.ok(nested.type === "some", "a seam");
    return nested.value;
}

/** What the seam says of each series beneath the top, at each depth: its rows' levels. */
type Levels = ValueTypeOf<ArrayType<DictType<StringType, typeof PlanNestedLevelType>>>;

/** The seam's `levels()`, read. */
const levelsOf = (seam: ReturnType<typeof seamOf>): Levels => {
    assert.ok(seam.lazy.type === "some", "its window's rows a level at a time");
    return seam.lazy.type === "some" ? seam.lazy.value.levels() : [];
};

describe("A Plan over rows read lean beside their nested series index carries its window's rows a level at a time (#1847)", () => {
    /** The series the seam says the canvas shows. */
    const shownBy = (seam: ReturnType<typeof seamOf>): string[] => {
        assert.ok(seam.lazy.type === "some", "its window's rows a level at a time");
        return seam.lazy.type === "some" ? [...seam.lazy.value.series()] : [];
    };

    test("`lazy` and `refill` where every series makes its rows by the walk, with links too; none where one cannot, as `refill`", () => {
        const seam = seamOf(LAB);
        assert.equal(seam.lazy.type, "some");
        assert.equal(seam.refill.type, "some");
        assert.equal(seamOf(LAB, { links: true }).lazy.type, "some", "a Plan with links");
        const views = seamOf([Plan.series.views(Hall, { key: "hall_views", title: "Halls" }, [
            Plan.series.table(Hall, { key: "hall_table", title: "Table", label: (h) => h.name, cells: Plan.tableCells(Plan.values("occupancy", (o) => ({ value: some(o) }))) }),
        ])] as unknown as PlanSeriesInput);
        assert.equal(views.lazy.type, "none", "a views");
        assert.equal(views.refill.type, "none");
    });

    test("`series`: the series read that the canvas shows — each with a row in the whole build — none switched off, alone or through a series it is nested in", () => {
        const withRows = new Set(rowsIn(lab.applied(HALLS, hiding())).map(seriesOf));
        const read = ["halls", "lines", "presses", "store_load"];
        assert.deepEqual(shownBy(seamOf(LAB)), read);
        for (const key of read) assert.ok(withRows.has(key), `${key} has rows in the whole build`);
        assert.deepEqual(shownBy(seamOf(LAB, { hidden: ["store_load"] })), ["halls", "lines", "presses"], "switched off alone");
        assert.deepEqual(shownBy(seamOf(LAB, { hidden: ["lines"] })), ["halls"], "through the lines they are nested in");
        assert.deepEqual(shownBy(seamOf(LAB, { hidden: ["store"] })), ["halls", "lines", "presses"], "through the store's landing");
    });

    /** The series the seam says stand at each depth beneath the top, each `key < the series it nests under`: no depth past the last holding one. */
    const levelsBy = (seam: ReturnType<typeof seamOf>): string[][] => {
        const out = levelsOf(seam).map((at) => [...at].map(([key, level]) => `${key} < ${level.under}`));
        while (out.length > 0 && out.at(-1)!.length === 0) out.pop();
        return out;
    };
    /** The same, worked out from a whole build's rows: each row a depth beneath the top by the rows above it, by its series and its parent's. */
    const levelsOfRows = (rows: readonly Row[]): string[][] => {
        const byId = new Map(rows.map((row) => [printId(row.id), row]));
        const parentOf = (row: Row): Row | undefined => (row.parent.type === "some" ? byId.get(printId(row.parent.value)) : undefined);
        const out: Set<string>[] = [];
        for (const row of rows) {
            const parent = parentOf(row);
            if (parent === undefined) continue;
            let depth = 1;
            for (let above = parentOf(parent); above !== undefined; above = parentOf(above)) depth += 1;
            while (out.length < depth) out.push(new Set());
            out[depth - 1]!.add(`${seriesOf(row)} < ${seriesOf(parent)}`);
        }
        return out.map((at) => [...at].sort(compareFor(StringType)));
    };

    test("`levels`: the series at each depth beneath the top by the series they nest under, a depth counted by the drawn rows above as the whole build's rows place them — a landing not drawn adding none, one drawn and its own series one each — none switched off", () => {
        for (const hidden of [[], ["store"], ["press_steps"], ["lines"]]) {
            assert.deepEqual(levelsBy(seamOf(LAB, { hidden })), levelsOfRows(rowsIn(lab.applied(HALLS, hiding(...hidden)))), `hiding ${hidden.join(", ") || "nothing"}`);
        }
        assert.deepEqual(levelsBy(seamOf(LAB)), [
            ["lines < halls"], ["presses < lines"], ["machine_steps < presses", "press_steps < presses", "store < presses"], ["store_load < store", "store_steps < store"],
        ]);
    });

    /** Each series beneath the top, `key < under`, saying `whole` and `pins` where the walk makes it so. */
    const factsBy = (seam: ReturnType<typeof seamOf>): string[] => levelsOf(seam).flatMap((at) => [...at].map(([key, level]) =>
        `${key} < ${level.under}${level.whole ? " whole" : ""}${level.pins ? " pins" : ""}`));

    test("`levels` says how the walk makes each series beneath a row: whole beneath a row deriving from it — through a landing not drawn, never beneath a resource's strip — and beneath one that does not descend where a series that can pin a row stands among those made with it", () => {
        assert.deepEqual(factsBy(seamOf(LAB)), [
            "lines < halls", "presses < lines", "machine_steps < presses", "press_steps < presses", "store < presses", "store_load < store", "store_steps < store",
        ], "a kinds block, its landings drawn and not, none deriving or pinning");
        assert.deepEqual(factsBy(seamOf(DERIVED)), [
            "d_line_heat < d_hall_heat whole", "d_lines < d_halls", "d_presses < d_lines whole",
            "d_machine_steps < d_presses whole", "d_press_steps < d_presses whole", "d_store_steps < d_presses whole",
        ], "a heat over its children, a span's rollup, a group's summaryAggregate through landings not drawn");
        assert.deepEqual(factsBy(seamOf(PINNED)), ["pin_lines < pin_halls pins", "pin_bays < pin_lines", "pin_presses < pin_lines pins"],
            "a chart that pins, and the lines above it; its sibling step");
        assert.deepEqual(factsBy(seamOf(SUMMED)), ["s_lines < s_halls", "s_presses < s_lines"], "a resource's summaryAggregate over non-deriving children stays lean");
        assert.deepEqual(factsBy(seamOf(SUMMED_DERIVED)), ["sd_lines < sd_halls whole", "sd_presses < sd_lines whole"],
            "a resource's summaryAggregate over a deriving heat child walks whole so folded summary strips match eager");
        // Folded at rest, SUMMED_DERIVED still makes grandchildren beneath its folded halls, matching the whole build.
        const sdBuilt = built(SUMMED_DERIVED);
        const sdLazy = rowsIn(sdBuilt.walked(HALLS, hiding(), under(foldsOf({ standing: 0 }))));
        const sdWhole = rowsIn(sdBuilt.applied(HALLS, hiding()));
        assert.deepEqual(sdLazy.map((r) => printId(r.id)), sdWhole.map((r) => printId(r.id)),
            "folded resources summaryAggregate over deriving heat child makes the same rows as eager");
        assert.deepEqual(factsBy(seamOf(DERIVED_PINNED)), [
            "dp_lines < dp_halls pins", "dp_bays < dp_lines whole", "dp_presses < dp_lines whole pins", "dp_use < dp_lines whole pins",
            "dp_machine_steps < dp_presses", "dp_press_steps < dp_presses", "dp_store_steps < dp_presses",
        ], "a span's rollup over its presses, the chart made with them that pins and the bays beside them: each whole, the presses and the chart however folded");
    });
});

// ── An entry's held rows cut to new folds ────────────────────────────────────

/** The rows of each entry — the first key of their paths — in their order. */
const byEntry = (rows: readonly Row[]): Map<string, Row[]> => {
    const out = new Map<string, Row[]>();
    for (const row of rows) {
        const id = row.id.value.path[0]!;
        out.set(id, [...(out.get(id) ?? []), row]);
    }
    return out;
};

/** What became of an entry's held rows: cut, or why the entry is made. */
type Outcome = "cut" | PlanCutReason;

/**
 * The walk's rows under `was` cut to `now`, entry by entry, as a page holding them cuts them: wherever an entry is cut,
 * its rows are the walk's own under `now` — the very rows held, in their order, each the walk's row with its id.
 *
 * @returns What became of each entry, `entry outcome`
 */
function cutAll(what: string, series: { walked: Walked }, levels: Levels, was: Folds, now: Folds, hidden: Hidden = hiding()): string[] {
    const held = byEntry(rowsIn(series.walked(HALLS, hidden, under(was))));
    const walked = byEntry(rowsIn(series.walked(HALLS, hidden, under(now))));
    const out: string[] = [];
    for (const [id, rows] of held) {
        const cut = planNestedCut(rows, levels, was, now);
        const outcome: Outcome = cut.type === "cut" ? "cut" : cut.why;
        out.push(`${id} ${outcome}`);
        if (cut.type === "make") continue;
        const expected = walked.get(id) ?? [];
        assert.deepEqual(cut.rows.map((row) => printId(row.id)), expected.map((row) => printId(row.id)),
            `${what}: ${id}'s rows cut are those the walk makes under the new folds, in order`);
        cut.rows.forEach((row, i) => {
            assert.ok(rows.includes(row), `${what}: ${printId(row.id)} is a row held, the very object`);
            assert.ok(sameRow(row, expected[i]!), `${what}: ${printId(row.id)} is the walk's row under the new folds`);
        });
    }
    return out;
}

/** The fold states a page stands at over a series list whose top series is `top`, each by what a viewer did. */
const statesOf = (top: string): readonly (readonly [string, Folds])[] => [
    ["as declared", foldsOf()],
    ["none open", foldsOf({ standing: 0 })],
    ["one open", foldsOf({ standing: 1 })],
    ["two open", foldsOf({ standing: 2 })],
    ["three open", foldsOf({ standing: 3 })],
    ["every level open", foldsOf({ standing: 99 })],
    ["every level open, a hall folded by hand", foldsOf({ standing: 99, toggled: [[entry(top, "h1"), true]] })],
    ["none open, a hall opened by hand", foldsOf({ standing: 0, toggled: [[entry(top, "h1"), false]] })],
    ["none open, stepping through a line", foldsOf({ standing: 0, through: [["h1"], ["h1", "l1"]] })],
];

/** Each fixture, its walk, the seam's levels and its fold states. */
const FIXTURES = [
    { what: "the lab's works", list: LAB, top: "halls" },
    { what: "rows that derive from beneath", list: DERIVED, top: "d_halls" },
    { what: "a chart that pins", list: PINNED, top: "pin_halls" },
    { what: "a resource's strip from beneath", list: SUMMED, top: "s_halls" },
    { what: "rows that derive over a chart that pins", list: DERIVED_PINNED, top: "dp_halls" },
].map((one) => ({ ...one, series: built(one.list), levels: levelsOf(seamOf(one.list)), states: new Map(statesOf(one.top)) }));
const fixture = (top: string) => FIXTURES.find((one) => one.top === top)!;

/** One fold change over a fixture, by the names of its states: what became of each entry. */
const cutFrom = (top: string, was: string, now: string): string[] => {
    const one = fixture(top);
    return cutAll(`${one.what}, ${was} → ${now}`, one.series, one.levels, one.states.get(was)!, one.states.get(now)!);
};

describe("An entry's held rows cut to new folds, by the walk's rule and what the seam says (#1847)", () => {
    test("every fold change between every two fold states, over every fixture: wherever an entry is cut, its rows are the very rows held that the walk makes under the new folds", () => {
        const seen = new Set<Outcome>();
        for (const one of FIXTURES) {
            for (const [was, from] of one.states) {
                for (const [now, to] of one.states) {
                    for (const line of cutAll(`${one.what}, ${was} → ${now}`, one.series, one.levels, from, to)) seen.add(line.split(" ")[1] as Outcome);
                }
            }
        }
        assert.deepEqual([...seen].sort(), ["beneath", "cut", "whole"], "entries cut, and entries made for each reason");
    });

    test("Fold a level, fewer levels open, Collapse all: every entry cut — the lab's works, a chart that pins, a resource's strip, rows deriving whose subtree still stands", () => {
        const every = (top: string, changes: readonly [string, string][]) => {
            for (const [was, now] of changes) assert.deepEqual(cutFrom(top, was, now), ["h1 cut", "h2 cut", "h3 cut"], `${top}: ${was} → ${now}`);
        };
        const lowering: [string, string][] = [
            ["every level open", "three open"], ["three open", "two open"], ["two open", "one open"], ["one open", "none open"],
            ["every level open", "none open"], ["as declared", "none open"],
        ];
        // The lab's lines and a resource's lines declare themselves open: one level open folds them.
        every("halls", [...lowering, ["as declared", "one open"]]);
        every("pin_halls", lowering);
        every("s_halls", [...lowering, ["as declared", "one open"]]);
        every("d_halls", [["every level open", "two open"], ["every level open", "one open"], ["two open", "one open"]]);
        // Collapse all over a chart that pins: its rows kept, every row above them, and nothing of the step beside it.
        const pinned = fixture("pin_halls");
        const held = rowsIn(pinned.series.walked(HALLS, hiding(), under(pinned.states.get("every level open")!)));
        const cut = [...byEntry(held).values()].flatMap((rows) => {
            const one = planNestedCut(rows, pinned.levels, pinned.states.get("every level open")!, pinned.states.get("none open")!);
            return one.type === "cut" ? one.rows : [];
        });
        assert.deepEqual(idsOf(cut, "pin_presses"), idsOf(held, "pin_presses"), "every pinned chart's row");
        assert.ok(idsOf(held, "pin_presses").length > 0 && idsOf(held, "pin_bays").length > 0);
        assert.deepEqual(idsOf(cut, "pin_bays"), [], "the bays beside them");
    });

    test("made, `whole`: a row deriving from the rows beneath it held some and the new folds stand none — Collapse all over a line's runs rolling up its presses; a hall with no line cut", () => {
        assert.deepEqual(cutFrom("d_halls", "one open", "none open"), ["h1 whole", "h2 whole", "h3 cut"]);
        assert.deepEqual(cutFrom("d_halls", "every level open", "none open"), ["h1 whole", "h2 whole", "h3 cut"]);
    });

    test("made, `beneath`: a hall folded by hand while every level stood open opens as a level is folded — its lines' presses are not held; every other hall cut", () => {
        assert.deepEqual(cutFrom("halls", "every level open, a hall folded by hand", "three open"), ["h1 beneath", "h2 cut", "h3 cut"]);
        assert.deepEqual(cutFrom("halls", "every level open, a hall folded by hand", "none open"), ["h1 cut", "h2 cut", "h3 cut"], "Collapse all: it stays folded");
    });

    test("Open a level whose rows are all held: cut — the steps a folded press stood over; made, `beneath`, where a row the level opens stands over a series made only where it descends — a store's load and steps, a line's bays", () => {
        assert.deepEqual(cutFrom("halls", "two open", "three open"), ["h1 cut", "h2 beneath", "h3 cut"], "Hall 2's store opens over its load and steps");
        assert.deepEqual(cutFrom("pin_halls", "none open", "one open"), ["h1 beneath", "h2 beneath", "h3 cut"], "a line opens over its bays, whether or not it holds any");
        // The bays hidden, every series beneath a line pins: opening a level holds every row it stands.
        const pinned = fixture("pin_halls");
        const levels = levelsOf(seamOf(PINNED, { hidden: ["pin_bays"] }));
        for (const [was, now] of [["none open", "one open"], ["none open", "every level open"]] as const) {
            assert.deepEqual(cutAll(`bays hidden, ${was} → ${now}`, pinned.series, levels, pinned.states.get(was)!, pinned.states.get(now)!, hiding("pin_bays")),
                ["h1 cut", "h2 cut", "h3 cut"], `bays hidden: ${was} → ${now}`);
        }
    });

    test("a row deriving from the rows beneath it, a chart among them that pins: a level folded over it keeps the chart's rows and those made with them, whole wherever it stands — the steps beneath a press too — and lets its bays go: cut, the row still holding rows beneath it; a level opened makes the entry, its bays not held — hidden, cut", () => {
        for (const [was, now] of [["one open", "none open"], ["two open", "none open"], ["every level open", "none open"], ["every level open", "one open"]] as const) {
            assert.deepEqual(cutFrom("dp_halls", was, now), ["h1 cut", "h2 cut", "h3 cut"], `${was} → ${now}`);
        }
        const one = fixture("dp_halls");
        const held = rowsIn(one.series.walked(HALLS, hiding(), under(one.states.get("one open")!)));
        const cut = [...byEntry(held).values()].flatMap((rows) => {
            const made = planNestedCut(rows, one.levels, one.states.get("one open")!, one.states.get("none open")!);
            return made.type === "cut" ? made.rows : [];
        });
        for (const key of ["dp_use", "dp_presses", "dp_press_steps", "dp_machine_steps", "dp_store_steps"]) {
            assert.deepEqual(idsOf(cut, key), idsOf(held, key), `every row of ${key}, beneath a line that no longer descends`);
            assert.ok(idsOf(held, key).length > 0, `rows of ${key}`);
        }
        assert.ok(idsOf(held, "dp_bays").length > 0);
        assert.deepEqual(idsOf(cut, "dp_bays"), [], "the bays beside them");
        assert.deepEqual(cutFrom("dp_halls", "none open", "one open"), ["h1 beneath", "h2 beneath", "h3 cut"], "a line opens over its bays");
        const levels = levelsOf(seamOf(DERIVED_PINNED, { hidden: ["dp_bays"] }));
        for (const [was, now] of [["none open", "one open"], ["none open", "every level open"], ["one open", "none open"]] as const) {
            assert.deepEqual(cutAll(`bays hidden, ${was} → ${now}`, one.series, levels, one.states.get(was)!, one.states.get(now)!, hiding("dp_bays")),
                ["h1 cut", "h2 cut", "h3 cut"], `bays hidden: ${was} → ${now}`);
        }
    });
});

describe("Plan.series.section: top-level, nested top-level, inner sibling sections, and summaryAggregate", () => {
    const secId = (series: string, ...path: string[]): RowId => variant("section", { series, path });

    /** Cut every non-fixed entry block with fixed header blocks supplied to `planNestedCut`. */
    function cutSectionAll(what: string, series: { walked: Walked }, levels: Levels, was: Folds, now: Folds, hidden: Hidden = hiding()): string[] {
        const heldBlocks = series.walked(HALLS, hidden, under(was));
        const walkedBlocks = series.walked(HALLS, hidden, under(now));
        const fixedHeaders = heldBlocks.filter((b) => b.fixed).flatMap((b) => b.rows);
        const held = byEntry(heldBlocks.filter((b) => !b.fixed).flatMap((b) => b.rows));
        const walked = byEntry(walkedBlocks.filter((b) => !b.fixed).flatMap((b) => b.rows));
        const out: string[] = [];
        for (const [id, rows] of held) {
            const cut = planNestedCut(rows, levels, was, now, fixedHeaders);
            const outcome: Outcome = cut.type === "cut" ? "cut" : cut.why;
            out.push(`${id} ${outcome}`);
            if (cut.type === "make") continue;
            const expected = walked.get(id) ?? [];
            assert.deepEqual(cut.rows.map((row) => printId(row.id)), expected.map((row) => printId(row.id)),
                `${what}: ${id}'s rows cut match walk under new folds`);
            cut.rows.forEach((row, i) => {
                assert.ok(rows.includes(row), `${what}: ${printId(row.id)} is the held object`);
                assert.ok(sameRow(row, expected[i]!), `${what}: ${printId(row.id)} equals walked row`);
            });
        }
        return out;
    }

    const TOP_SECTION = [Plan.series.section(Hall, { key: "assets", title: "Assets" }, LAB as never)] as unknown as PlanSeriesInput;
    const NESTED_TOP_SECTION = [Plan.series.section(Hall, { key: "outer", title: "Portfolio" }, [
        Plan.series.section(Hall, { key: "assets", title: "Assets" }, LAB as never),
    ])] as unknown as PlanSeriesInput;
    const DERIVING_TOP_SECTION = [Plan.series.section(Hall, { key: "outer", title: "Portfolio" }, [
        Plan.series.section(Hall, { key: "assets", title: "Assets", summaryAggregate: "mean" }, LAB as never),
    ])] as unknown as PlanSeriesInput;
    const DERIVING_TOP_OVER_DERIVED = [Plan.series.section(Hall, { key: "outer", title: "Portfolio" }, [
        Plan.series.section(Hall, { key: "assets", title: "Assets", summaryAggregate: "mean" }, DERIVED as never),
    ])] as unknown as PlanSeriesInput;
    const INNER_SIBLING_SECTIONS = [Plan.series.group(Hall, {
        key: "sec_halls", title: "Halls", label: (h) => h.name, collapsed: true,
        children: Plan.children("lines", [Plan.series.group(Line, {
            key: "sec_lines", title: "Lines", label: (l) => l.name, collapsed: true,
            children: [
                Plan.children("rows", [Plan.series.section(Press, { key: "sec_press_grp", title: "Presses", collapsed: false }, [
                    Plan.series.resources(Press, { key: "sec_presses", title: "Press", label: (_p, k) => k }),
                ])]),
                Plan.children("bays", [Plan.series.section(Bay, { key: "sec_bay_grp", title: "Bays", collapsed: true }, [
                    Plan.series.resources(Bay, { key: "sec_bays", title: "Bay", label: (b) => b.name }),
                ])]),
            ],
        })]),
    })] as unknown as PlanSeriesInput;

    test("top-level section: exhaustive fold-state cut matrix (including collapsing & reopening the section header itself)", () => {
        const series = built(TOP_SECTION);
        const levels = levelsOf(seamOf(TOP_SECTION));
        const states: readonly (readonly [string, Folds])[] = [
            ["as declared", foldsOf()],
            ["none open", foldsOf({ standing: 0 })],
            ["one open", foldsOf({ standing: 1 })],
            ["two open", foldsOf({ standing: 2 })],
            ["every level open", foldsOf({ standing: 99 })],
            ["section closed", foldsOf({ toggled: [[secId("assets"), true]] })],
            ["section open, h1 closed", foldsOf({ standing: 99, toggled: [[entry("halls", "h1"), true]] })],
            ["section closed, stepping through h1/l1", foldsOf({ toggled: [[secId("assets"), true]], through: [["h1"], ["h1", "l1"]] })],
        ];
        for (const [wName, was] of states) {
            for (const [nName, now] of states) {
                cutSectionAll(`top-section ${wName} → ${nName}`, series, levels, was, now);
            }
        }
        // Collapsing top-level section cuts every entry to just its own header row (does NOT drop entries or rebuild)
        assert.deepEqual(
            cutSectionAll("collapse top section", series, levels, foldsOf(), foldsOf({ toggled: [[secId("assets"), true]] })),
            ["h1 cut", "h2 cut", "h3 cut"],
        );
        // Reopening top-level section triggers "beneath" on entries with children beneath them
        assert.deepEqual(
            cutSectionAll("reopen top section", series, levels, foldsOf({ toggled: [[secId("assets"), true]] }), foldsOf()),
            ["h1 beneath", "h2 beneath", "h3 beneath"],
        );
    });

    test("nested top-level sections (Outer > Assets > Hall) and deriving nested section (summaryAggregate): exhaustive fold-state cut matrix", () => {
        for (const [label, list] of [
            ["nested top sections", NESTED_TOP_SECTION],
            ["nested summaryAggregate section over non-deriving member", DERIVING_TOP_SECTION],
            ["nested summaryAggregate section over deriving member", DERIVING_TOP_OVER_DERIVED],
        ] as const) {
            const series = built(list);
            const levels = levelsOf(seamOf(list));
            const states: readonly (readonly [string, Folds])[] = [
                ["as declared", foldsOf()],
                ["none open", foldsOf({ standing: 0 })],
                ["one open", foldsOf({ standing: 1 })],
                ["two open", foldsOf({ standing: 2 })],
                ["every level open", foldsOf({ standing: 99 })],
                ["outer closed", foldsOf({ toggled: [[secId("outer"), true]] })],
                ["outer open, assets closed", foldsOf({ toggled: [[secId("assets"), true]] })],
                ["outer closed, assets closed", foldsOf({ toggled: [[secId("outer"), true], [secId("assets"), true]] })],
            ];
            for (const [wName, was] of states) {
                for (const [nName, now] of states) {
                    cutSectionAll(`${label}: ${wName} → ${nName}`, series, levels, was, now);
                }
            }
        }
        // `summaryAggregate` section over non-deriving members stays lean (does not walk folded children whole)
        const leanLevels = levelsOf(seamOf(DERIVING_TOP_SECTION));
        assert.equal(leanLevels[1]?.get("halls")?.whole, false, "summaryAggregate over non-deriving LAB stays lean");
        const wholeLevels = levelsOf(seamOf(DERIVING_TOP_OVER_DERIVED));
        assert.equal(wholeLevels[1]?.get("d_halls")?.whole, true, "summaryAggregate over deriving DERIVED walks whole");
    });

    test("inner sibling sections beneath a group: exhaustive fold-state cut matrix & folded parent builds zero grandchildren", () => {
        const series = built(INNER_SIBLING_SECTIONS);
        const levels = levelsOf(seamOf(INNER_SIBLING_SECTIONS));
        const states: readonly (readonly [string, Folds])[] = [
            ["as declared", foldsOf()],
            ["none open", foldsOf({ standing: 0 })],
            ["one open", foldsOf({ standing: 1 })],
            ["two open", foldsOf({ standing: 2 })],
            ["every level open", foldsOf({ standing: 99 })],
            ["h1 & l1 open", foldsOf({ toggled: [[entry("sec_halls", "h1"), false], [entry("sec_lines", "h1", "l1"), false]] })],
            ["h1 & l1 open, bays section open", foldsOf({ toggled: [[entry("sec_halls", "h1"), false], [entry("sec_lines", "h1", "l1"), false], [secId("sec_bay_grp", "h1", "l1"), false]] })],
            ["h1 & l1 open, presses section closed", foldsOf({ toggled: [[entry("sec_halls", "h1"), false], [entry("sec_lines", "h1", "l1"), false], [secId("sec_press_grp", "h1", "l1"), true]] })],
            ["none open, through h1/l1", foldsOf({ standing: 0, through: [["h1"], ["h1", "l1"]] })],
        ];
        for (const [wName, was] of states) {
            for (const [nName, now] of states) {
                cutSectionAll(`inner-sections: ${wName} → ${nName}`, series, levels, was, now);
            }
        }
        // When h1 is folded (as declared), inner section grandchildren (sec_presses, sec_bays) are NOT built
        const coldRows = rowsIn(series.walked(HALLS, hiding(), under(foldsOf())));
        assert.deepEqual(idsOf(coldRows, "sec_presses"), [], "no presses built while lines are folded");
        assert.deepEqual(idsOf(coldRows, "sec_bays"), [], "no bays built while lines are folded");
    });
});
