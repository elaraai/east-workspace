/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Some rows of a window made again (#1438): a reader holding a window's rows
 * asks for the rows whose cells changed — by their series' key and their
 * path — and the seam's `refill` makes those alone, stepping down only through
 * the entries above them. Each must be the very row the window's whole build
 * makes with that id, in the whole build's order: compiled here over an
 * in-memory collection, the series' walk asked for the rows a refill names
 * (#1847) set beside their apply, for rows at
 * every depth of a print works — halls, lines, presses, a press's landing not
 * drawn and its step rows, a store's landing drawn with a series of its own at
 * its path — what is hidden left out of both. A series that cannot make its
 * rows alone — a tree, a `views`, a `section`, one bound as an East value — has
 * no refill, and a Plan of one carries none on its seam. And the walk asked
 * for every row makes the very blocks the apply makes, of every list here.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, BooleanType, DateTimeType, DictType, East, FloatType, NullType, OptionType, RecursiveType, SortedMap, SortedSet, StringType, StructType,
    VariantType, compareFor, equalFor, none, printFor, some, variant, type ExprType, type ValueTypeOf,
} from "@elaraai/east";
import { Format, Slice } from "@elaraai/east-ui";
import {
    Data, Plan, PlanHiddenType, PlanNestedShadingType, PlanNestedUseType, PlanPayloadType, PlanRefillType, PlanWalkType, planNestedShaded,
    planNestedShadedRows, seriesApplyFn, seriesWalkFn, type PlanSeriesInput,
} from "@elaraai/e3-ui/internal";
import { refusingPlatform } from "../refusing-platform.js";
import * as ex from "../bind/data/data-nested.fixtures.js";
import { entry, readings, sameLabels, type Row, type RowId } from "./plan-rows.fixtures.js";

// ── A print works, nested four deep ──────────────────────────────────────────

/** A step row's key: a kind of work, or an intake by its stock. */
const StepKey = VariantType({ intake: OptionType(StringType), work: StringType });
/** A step row: named by its key. */
const StepRow = StructType({});
/** What a press's landing is: the press's own, not drawn, or the store's, drawn. */
const LandingWhat = VariantType({ press: NullType, shared: NullType });
/** A press's landing: its kind, what it held each day and its step rows. */
const Landing = StructType({ what: LandingWhat, load: DictType(DateTimeType, FloatType), steps: DictType(StepKey, StepRow) });
/** A press: what it holds, its utilisation each day and its landing. */
const Press = StructType({ capacity: FloatType, utilisation: DictType(DateTimeType, FloatType), landing: DictType(StringType, Landing) });
/** A line: its name, its occupancy and its presses. */
const Line = StructType({ name: StringType, occupancy: DictType(DateTimeType, FloatType), rows: DictType(StringType, Press) });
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

const steps = (...keys: StepKeyValue[]) => new SortedMap(keys.map((k) => [k, {}] as const), compareFor(StepKey));
const byKey = <T>(...entries: [string, T][]) => new SortedMap(entries, compareFor(StringType));
const landing = (what: "press" | "shared", load: [Date, number][], ...keys: StepKeyValue[]): LandingValue =>
    ({ what: variant(what, null), load: readings(...load), steps: steps(...keys) });
const press = (capacity: number, use: [Date, number][], landings: [string, LandingValue][]): PressValue =>
    ({ capacity, utilisation: readings(...use), landing: byKey(...landings) });
const line = (name: string, presses: [string, PressValue][]): LineValue => ({ name, occupancy: readings([D1, 40], [D2, 60]), rows: byKey(...presses) });
const hall = (name: string, lines: [string, LineValue][]): HallValue => ({ name, occupancy: readings([D1, 50]), lines: byKey(...lines) });

const PRINT = variant("work", "Print");
const FOLD = variant("work", "Fold");
const BOARD = variant("intake", some("Board"));

/** Three halls: two lines of presses, one press idle and taken by no series; a store's press; a hall with no line. */
const HALLS: ValueTypeOf<typeof Halls> = byKey<HallValue>(
    ["h1", hall("Hall 1", [
        ["l1", line("Line 1", [
            ["p1", press(1000, [[D1, 80]], [["main", landing("press", [], PRINT, FOLD, BOARD)]])],
            ["p2", press(500, [[D2, 30]], [["main", landing("press", [], PRINT)]])],
        ])],
        ["l2", line("Line 2", [["p3", press(0, [], [["main", landing("press", [], FOLD)]])]])],
    ])],
    ["h2", hall("Hall 2", [
        ["l3", line("Line 3", [["p4", press(2000, [[D1, 10]], [["store", landing("shared", [[D1, 7], [D2, 9]], BOARD, PRINT)]])]])],
    ])],
    ["h3", hall("Hall 3", [])],
);

/** A step row's name. */
const stepName = (key: ExprType<typeof StepKey>) => key.match({
    intake: (_$, stock) => stock.match({ some: (_$2, s) => East.str`Intake · ${s}`, none: () => "Intake" }),
    work: (_$, work) => work,
});

/** The press's step rows, beneath a landing not drawn; the store's, beneath one drawn. */
const stepRows = (key: string) => Plan.series.resources(StepRow, { key, title: "Steps", keyType: StepKey, label: (_s, k) => stepName(k) });

/** A press's landing by its kind: the press's not drawn, its steps at its level; the store's drawn, its load at its path, its steps beneath. */
const landings = () => Plan.series.kinds(Landing, "what", {
    press: { title: "Press", row: false, children: Plan.children("steps", [stepRows("press_steps")]) },
    shared: {
        title: "Store", label: (_l, k) => k, collapsed: true,
        series: [Plan.series.heat(Landing, { key: "store_load", title: "Store load", cells: Plan.heatCells(Plan.values("load", (v) => ({ value: some(v) }))) })],
        children: Plan.children("steps", [stepRows("store_steps")]),
    },
});

/** The halls, their lines, their presses — an idle press taken by none — and each press's landing. */
const hallGroups = () => Plan.series.group(Hall, {
    key: "halls", title: "Halls", label: (h) => h.name, collapsed: (h) => h.lines.size().equal(0n),
    summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) }))),
    children: Plan.children("lines", [Plan.series.group(Line, {
        key: "lines", title: "Lines", label: (l) => l.name,
        summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) }))),
        children: Plan.children("rows", [Plan.series.group(Press, {
            key: "presses", title: "Presses", label: (_p, code) => code, collapsed: true, match: (p) => p.capacity.greater(0.0),
            summary: Plan.heatCells(Plan.values("utilisation", (u) => ({ value: some(u) }))),
            children: Plan.children("landing", [landings()]),
        })]),
    })]),
});

/** Each hall's runs, rolling its lines' up where it has any: a row that draws by whether it has rows beneath it. */
const hallRuns = () => Plan.series.span(Hall, {
    key: "hall_runs", title: "Hall runs", label: (h) => h.name, runs: () => [], rollup: "union",
    children: Plan.children("lines", [Plan.series.heat(Line, {
        key: "line_load", title: "Line load", label: (l) => l.name, cells: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) }))),
    })]),
});

/** Each hall's occupancy as numerals: a series with no children. */
const hallTable = () => Plan.series.table(Hall, {
    key: "hall_table", title: "Hall table", label: (h) => h.name, cells: Plan.tableCells(Plan.values("occupancy", (o) => ({ value: some(o) }))),
});

const SERIES = [hallGroups(), hallRuns(), hallTable()] as unknown as PlanSeriesInput;

// ── The two functions, compiled ──────────────────────────────────────────────

type Hidden = ValueTypeOf<typeof PlanHiddenType>;
type Refill = ValueTypeOf<typeof PlanRefillType>;
type Walk = ValueTypeOf<typeof PlanWalkType>;
type Block = ValueTypeOf<typeof Plan.Types.Block>;
/** A series list's walk, compiled: `(data, hidden, walk) → blocks`. */
type Walked = (data: typeof HALLS, hidden: Hidden, walk: Walk) => Block[];

/** The walk that makes every row. */
const WHOLE: Walk = { named: none, folds: none, depth: 0n, shows: true };

/** A series list's walk, compiled; `undefined` where a series of it makes no walk. */
function walkOf(series: PlanSeriesInput): Walked | undefined {
    const fn = seriesWalkFn(series, Halls);
    return fn === undefined ? undefined : East.compile(fn as never, []) as unknown as Walked;
}

/** The rows a refill names, as the seam's `refill` makes them: the walk asked for them, its blocks' rows in order. */
const refillBy = (walked: Walked) => (data: typeof HALLS, hidden: Hidden, refill: Refill): Row[] =>
    walked(data, hidden, { named: some(refill), folds: none, depth: 0n, shows: true }).flatMap((block) => block.rows);

const applied = East.compile(seriesApplyFn(SERIES, Halls) as never, []) as unknown as (data: typeof HALLS, hidden: Hidden) => Block[];
const walkedWorks = walkOf(SERIES);
assert.ok(walkedWorks !== undefined, "every series of the works makes its rows alone");
const refilled = refillBy(walkedWorks);

const printPath = printFor(ArrayType(StringType));
const printId = printFor(Plan.Types.RowId);
const sameRow = equalFor(Plan.Types.Row);
const hiding = (...keys: string[]): Hidden => new SortedSet(keys, compareFor(StringType));

/**
 * The refill a reader would ask for the rows wanted, from the rows the window
 * last made: each by its series and its path's text, told whether it has rows
 * beneath it by whether a row of the build names it as its parent; the paths
 * they stand at; and every path above them, to step down through.
 */
function refillOf(full: readonly Row[], wanted: readonly RowId[]): Refill {
    const parents = new Set(full.flatMap((row) => (row.parent.type === "some" ? [printId(row.parent.value)] : [])));
    const rows = new SortedMap<string, SortedMap<string, boolean>>([], compareFor(StringType));
    const at = new SortedSet<string>([], compareFor(StringType));
    const through = new SortedSet<string>([], compareFor(StringType));
    const roots = new SortedSet<string>([], compareFor(StringType));
    for (const id of wanted) {
        if (id.type !== "entry") throw new Error(`only an entry's row is made again, not ${printId(id)}`);
        const { series, path } = id.value;
        const text = printPath(path);
        roots.add(path[0]!);
        const own = rows.get(series) ?? new SortedMap<string, boolean>([], compareFor(StringType));
        own.set(text, parents.has(printId(id)));
        rows.set(series, own);
        at.add(text);
        for (let depth = 1; depth < path.length; depth++) through.add(printPath(path.slice(0, depth)));
    }
    return { rows, at, through, roots };
}

/**
 * The rows wanted made again: exactly they, each equal to the whole build's row
 * with its id, in the whole build's order — of the works' series, or of the
 * series given.
 */
function assertRefills(what: string, hidden: Hidden, pick: (full: readonly Row[]) => readonly RowId[], built = { applied, refilled }): void {
    const full = built.applied(HALLS, hidden).flatMap((block) => block.rows);
    const wanted = pick(full);
    assert.ok(wanted.length > 0, `${what}: some row wanted`);
    const keys = new Set(wanted.map((id) => printId(id)));
    const expected = full.filter((row) => keys.has(printId(row.id)));
    assert.equal(expected.length, keys.size, `${what}: every wanted row is one the whole build makes`);
    const made = built.refilled(HALLS, hidden, refillOf(full, wanted));
    assert.deepEqual(made.map((row) => printId(row.id)), expected.map((row) => printId(row.id)), `${what}: exactly the rows wanted, in the build's order`);
    made.forEach((row, i) => assert.ok(sameRow(row, expected[i]!), `${what}: ${printId(row.id)} is the build's row`));
}

/** Whether two keys are the same text. */
const sameText = equalFor(StringType);

/** The rows of a series, of the build. */
const rowsOfSeries = (full: readonly Row[], series: string, ...prefix: string[]): RowId[] => full.map((row) => row.id).filter((id) =>
    id.type === "entry" && sameText(id.value.series, series)
    && prefix.every((seg, i) => { const at = id.value.path[i]; return at !== undefined && sameText(at, seg); }));

describe("Some rows of a window made again (#1438)", () => {
    test("the whole build holds every row the tests ask for: idle presses taken by none, a landing not drawn, a store's drawn", () => {
        const full = applied(HALLS, hiding()).flatMap((block) => block.rows);
        const series = new Set(full.flatMap((row) => (row.id.type === "entry" ? [row.id.value.series] : [])));
        for (const key of ["halls", "lines", "presses", "press_steps", "shared", "store_load", "store_steps", "hall_runs", "line_load", "hall_table"]) {
            assert.ok(series.has(key), `a row of ${key}`);
        }
        assert.ok(!series.has("press"), "a press's landing is not drawn");
        assert.equal(rowsOfSeries(full, "presses", "h1", "l2").length, 0, "an idle press is taken by no series");
    });

    test("a top-level row alone", () => {
        assertRefills("a hall's group row", hiding(), () => [entry("halls", "h1")]);
        assertRefills("a hall's runs, rolling up its lines", hiding(), () => [entry("hall_runs", "h1")]);
        assertRefills("a hall's runs with no line beneath", hiding(), () => [entry("hall_runs", "h3")]);
        assertRefills("a row of a series with no children", hiding(), () => [entry("hall_table", "h2")]);
    });

    test("a nested row alone, its ancestors not made", () => {
        assertRefills("a line's group row", hiding(), () => [entry("lines", "h1", "l1")]);
        assertRefills("a line's heat beneath a hall's runs", hiding(), () => [entry("line_load", "h2", "l3")]);
    });

    test("a press's row and every row above it", () => {
        assertRefills("a press and its ancestors", hiding(), () => [entry("halls", "h1"), entry("lines", "h1", "l1"), entry("presses", "h1", "l1", "p1")]);
    });

    test("a step row beneath a press's landing not drawn", () => {
        assertRefills("one step row", hiding(), (full) => rowsOfSeries(full, "press_steps", "h1", "l1", "p1").slice(1, 2));
        assertRefills("every step row of a press", hiding(), (full) => rowsOfSeries(full, "press_steps", "h1", "l1", "p1"));
    });

    test("a store's landing drawn, its own series at its path and its steps beneath", () => {
        assertRefills("the landing alone", hiding(), () => [entry("shared", "h2", "l3", "p4", "store")]);
        assertRefills("its own series' row, at the landing's path", hiding(), () => [entry("store_load", "h2", "l3", "p4", "store")]);
        assertRefills("a step row beneath it", hiding(), (full) => rowsOfSeries(full, "store_steps", "h2").slice(0, 1));
        assertRefills("the landing, its series and its steps", hiding(), (full) => [
            entry("shared", "h2", "l3", "p4", "store"), entry("store_load", "h2", "l3", "p4", "store"), ...rowsOfSeries(full, "store_steps", "h2"),
        ]);
    });

    test("rows of two halls, of several series, in the build's order whatever order they are asked in", () => {
        assertRefills("two halls", hiding(), (full) => [
            ...rowsOfSeries(full, "press_steps", "h1", "l1", "p2"), entry("hall_table", "h2"), entry("presses", "h2", "l3", "p4"),
            entry("halls", "h1"), entry("line_load", "h1", "l2"),
        ]);
    });

    test("every row of the build, made again, is the build", () => {
        assertRefills("every row", hiding(), (full) => full.map((row) => row.id));
    });

    test("what is hidden is left out as the build leaves it out", () => {
        // A nested series off: a hall's runs then have no rows beneath them.
        assertRefills("line heat off", hiding("line_load"), (full) => rowsOfSeries(full, "hall_runs"));
        // A top-level series off makes none, and the others stand.
        assertRefills("hall groups off", hiding("halls"), (full) => full.map((row) => row.id));
        // A landing's own series off; its steps stand.
        assertRefills("store load off", hiding("store_load"), (full) => [entry("shared", "h2", "l3", "p4", "store"), ...rowsOfSeries(full, "store_steps", "h2")]);
        // A row asked for that the build now leaves out is not made: asked from the rows made before it was hidden.
        const before = applied(HALLS, hiding()).flatMap((block) => block.rows);
        const after = applied(HALLS, hiding("store_steps")).flatMap((block) => block.rows);
        const made = refilled(HALLS, hiding("store_steps"), refillOf(before, [entry("halls", "h2"), ...rowsOfSeries(before, "store_steps")]));
        const hall = printId(entry("halls", "h2"));
        assert.deepEqual(made.map((row) => printId(row.id)), [hall]);
        assert.ok(sameRow(made[0]!, after.find((row) => printId(row.id) === hall)!));
    });

    test("nothing asked, nothing made", () => {
        const none: Refill = {
            rows: new SortedMap([], compareFor(StringType)), at: new SortedSet([], compareFor(StringType)), through: new SortedSet([], compareFor(StringType)),
            roots: new SortedSet([], compareFor(StringType)),
        };
        assert.equal(refilled(HALLS, hiding(), none).length, 0);
    });
});

// ── Accessors that read the path above their entry (#1831) ───────────────────

/**
 * The works again, each nested series' accessors reading the path above its
 * entry: a line's label and fold by its hall, a press's label, match and fold
 * by its hall and line, a landing's — a kinds case's — and its steps' by the
 * path down to them, and a landing's own series by the landing's. Each test
 * reads the whole path, so one handed its own row's path, a key too many, would
 * decide otherwise. Some are East functions, called as they declare: a hall's
 * label of its row and key alone, the others taking the path.
 */
const PATHED = [Plan.series.group(Hall, {
    key: "path_halls", title: "Halls", label: East.function([Hall, StringType], StringType, (_$, h) => h.name),
    children: Plan.children("lines", [Plan.series.group(Line, {
        key: "path_lines", title: "Lines",
        label: East.function([Line, StringType, ArrayType(StringType)], StringType, (_$, l, _k, above) => East.str`${above.get(0n)} · ${l.name}`),
        collapsed: (_l, _k, above) => above.stringJoin("/").notEqual("h1"),
        children: Plan.children("rows", [Plan.series.group(Press, {
            key: "path_presses", title: "Presses", label: (_p, code, above) => East.str`${above.stringJoin("/")}/${code}`,
            match: East.function([Press, StringType, ArrayType(StringType)], BooleanType, (_$, _p, _code, above) =>
                above.size().equal(2n).and(() => above.get(1n).notEqual("l2"))),
            collapsed: (_p, _code, above) => above.stringJoin("/").equal("h2/l3"),
            children: Plan.children("landing", [Plan.series.kinds(Landing, "what", {
                press: {
                    key: "path_press", title: "Press", row: false,
                    children: Plan.children("steps", [Plan.series.resources(StepRow, {
                        key: "path_press_steps", title: "Steps", keyType: StepKey, label: (_s, k, above) => East.str`${above.stringJoin("/")} · ${stepName(k)}`,
                    })]),
                },
                shared: {
                    key: "path_shared", title: "Store", label: (_l, k, _what, above) => East.str`${above.stringJoin("/")}/${k}`,
                    match: (_l, _k, _what, above) => above.size().equal(3n).and(() => above.get(0n).equal("h2")),
                    collapsed: East.function([Landing, StringType, NullType, ArrayType(StringType)], BooleanType, (_$, _l, _k, _what, above) => above.size().equal(3n)),
                    series: [Plan.series.heat(Landing, {
                        key: "path_store_load", title: "Store load", sub: (_l, _k, above) => some(East.print(above.size())),
                        cells: Plan.heatCells(Plan.values("load", (v) => ({ value: some(v) }))),
                    })],
                    children: Plan.children("steps", [Plan.series.resources(StepRow, {
                        key: "path_store_steps", title: "Steps", keyType: StepKey,
                        label: East.function([StepRow, StepKey, ArrayType(StringType)], StringType, (_$, _s, k, above) => East.str`${above.stringJoin("/")} · ${stepName(k)}`),
                        match: (_s, _k, above) => above.size().equal(4n).and(() => above.get(3n).equal("store")),
                    })]),
                },
            })]),
        })]),
    })]),
})] as unknown as PlanSeriesInput;
const pathedWalk = walkOf(PATHED);
assert.ok(pathedWalk !== undefined, "every series reading the path makes its rows alone");
const sameFlags = equalFor(ArrayType(BooleanType));
const printLabels = printFor(ArrayType(StringType));
const PATHED_BUILT = {
    applied: East.compile(seriesApplyFn(PATHED, Halls) as never, []) as unknown as (data: typeof HALLS, hidden: Hidden) => Block[],
    refilled: refillBy(pathedWalk),
};

describe("A row made again is handed the path above its entry, as the whole build's is (#1831)", () => {
    test("the whole build reads the path at every depth: a line by its hall, a press by its hall and line, a landing and its steps by theirs", () => {
        const full = PATHED_BUILT.applied(HALLS, hiding()).flatMap((block) => block.rows);
        const rowOf = (id: RowId): Row => {
            const row = full.find((one) => printId(one.id) === printId(id));
            assert.ok(row !== undefined, `a row ${printId(id)}`);
            return row;
        };
        const named = [entry("path_halls", "h1"), entry("path_lines", "h1", "l1"), entry("path_presses", "h1", "l1", "p1"), entry("path_shared", "h2", "l3", "p4", "store")]
            .map((id) => rowOf(id).gutter.label);
        assert.ok(sameLabels(named, ["Hall 1", "h1 · Line 1", "h1/l1/p1", "h2/l3/p4/store"]), printLabels(named));
        assert.ok(sameFlags([rowOf(entry("path_lines", "h2", "l3")).collapsed, rowOf(entry("path_shared", "h2", "l3", "p4", "store")).collapsed], [true, true]));
        assert.equal(rowsOfSeries(full, "path_presses", "h1", "l2").length, 0, "a press of l2 is left out by its line");
        // The step rows beneath a landing not drawn name it, every one of them.
        const steps = rowsOfSeries(full, "path_press_steps", "h1", "l1", "p1").map((id) => rowOf(id).gutter.label);
        assert.ok(sameLabels(steps, ["h1/l1/p1/main · Intake · Board", "h1/l1/p1/main · Fold", "h1/l1/p1/main · Print"]), printLabels(steps));
        assert.ok(equalFor(OptionType(StringType))(rowOf(entry("path_store_load", "h2", "l3", "p4", "store")).gutter.sub, some("3")),
            "a landing's own series is handed the landing's path");
        const store = rowsOfSeries(full, "path_store_steps", "h2").map((id) => rowOf(id).gutter.label);
        assert.ok(sameLabels(store, ["h2/l3/p4/store · Intake · Board", "h2/l3/p4/store · Print"]), printLabels(store));
    });

    test("each row a refill makes is the build's: a nested row alone, a step row beneath a landing not drawn, a store's landing, its series and its steps", () => {
        assertRefills("a line by its hall", hiding(), () => [entry("path_lines", "h2", "l3")], PATHED_BUILT);
        assertRefills("a press kept by its line, alone", hiding(), () => [entry("path_presses", "h1", "l1", "p2")], PATHED_BUILT);
        assertRefills("a press and its ancestors", hiding(), () => [
            entry("path_halls", "h2"), entry("path_lines", "h2", "l3"), entry("path_presses", "h2", "l3", "p4"),
        ], PATHED_BUILT);
        assertRefills("a step row beneath a landing not drawn", hiding(), (full) => rowsOfSeries(full, "path_press_steps", "h1", "l1", "p1").slice(1, 2), PATHED_BUILT);
        assertRefills("a store's landing, its series and its steps", hiding(), (full) => [
            entry("path_shared", "h2", "l3", "p4", "store"), entry("path_store_load", "h2", "l3", "p4", "store"), ...rowsOfSeries(full, "path_store_steps", "h2"),
        ], PATHED_BUILT);
        assertRefills("every row", hiding(), (full) => full.map((row) => row.id), PATHED_BUILT);
        assertRefills("every row, the landing's own series off", hiding("path_store_load"), (full) => full.map((row) => row.id), PATHED_BUILT);
    });
});

// ── A resource's own row with a summary (#1827) ──────────────────────────────

/**
 * The works again, each resource's own row a group's row with a strip (#1827): a hall's its occupancy, its cells given;
 * a line's a function of the row handed the path above it; a press's — beside its own series' row — and a store's
 * landing, a kinds case's, worked out from the heat rows beneath each by its `summaryAggregate`. A hall with no line
 * draws its strip over nothing beneath it, and an idle press is taken by none.
 */
const SUMMARISED = [Plan.series.resources(Hall, {
    key: "sum_halls", title: "Halls", label: (h) => h.name, collapsed: (h) => h.lines.size().equal(0n),
    summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) }))),
    children: Plan.children("lines", [Plan.series.resources(Line, {
        key: "sum_lines", title: "Lines", label: (l) => l.name,
        summary: (l, _k, above) => Plan.heatCells([{ at: Plan.at.time(D1), value: some(l.occupancy.size().toFloat()), label: some(above.stringJoin("/")) }]),
        children: Plan.children("rows", [Plan.series.resources(Press, {
            key: "sum_presses", title: "Presses", label: (_p, code) => code, collapsed: true, match: (p) => p.capacity.greater(0.0),
            summaryAggregate: "max",
            series: [Plan.series.heat(Press, { key: "sum_utilisation", title: "Utilisation", cells: Plan.heatCells(Plan.values("utilisation", (u) => ({ value: some(u) }))) })],
            children: Plan.children("landing", [Plan.series.kinds(Landing, "what", {
                press: { key: "sum_press", title: "Press", row: false, children: Plan.children("steps", [stepRows("sum_press_steps")]) },
                shared: {
                    key: "sum_shared", title: "Store", label: (_l, k) => k, summaryAggregate: "mean",
                    series: [Plan.series.heat(Landing, { key: "sum_store_load", title: "Store load", cells: Plan.heatCells(Plan.values("load", (v) => ({ value: some(v) }))) })],
                    children: Plan.children("steps", [stepRows("sum_store_steps")]),
                },
            })]),
        })]),
    })]),
})] as unknown as PlanSeriesInput;
const summarisedWalk = walkOf(SUMMARISED);
assert.ok(summarisedWalk !== undefined, "every resource with a summary makes its rows alone");
const SUMMARISED_BUILT = {
    applied: East.compile(seriesApplyFn(SUMMARISED, Halls) as never, []) as unknown as (data: typeof HALLS, hidden: Hidden) => Block[],
    refilled: refillBy(summarisedWalk),
};

describe("A resource's own row with a summary is made again as the whole build makes it (#1827)", () => {
    test("the whole build draws each form: a strip given, a function of the row handed its path, and worked out by an aggregate — a kinds case's too", () => {
        const full = SUMMARISED_BUILT.applied(HALLS, hiding()).flatMap((block) => block.rows);
        const summaryOf = (id: RowId) => {
            const row = full.find((one) => printId(one.id) === printId(id));
            assert.ok(row !== undefined && row.kind.type === "group", `${printId(id)} is a group's row`);
            if (row.kind.type !== "group") throw new Error("unreachable");
            return row.kind.value.summary;
        };
        assert.equal(summaryOf(entry("sum_halls", "h1")).type, "cells");
        assert.equal(summaryOf(entry("sum_halls", "h3")).type, "cells");
        const line = summaryOf(entry("sum_lines", "h2", "l3"));
        assert.ok(line.type === "cells" && line.value.type === "heat"
            && equalFor(ArrayType(OptionType(StringType)))(line.value.value.cells.map((cell) => cell.label), [some("h2")]), "a line's strip is handed its hall");
        const press = summaryOf(entry("sum_presses", "h1", "l1", "p1"));
        assert.ok(press.type === "aggregate" && press.value.type === "max");
        const store = summaryOf(entry("sum_shared", "h2", "l3", "p4", "store"));
        assert.ok(store.type === "aggregate" && store.value.type === "mean");
        assert.equal(rowsOfSeries(full, "sum_presses", "h1", "l2").length, 0, "an idle press is taken by none");
    });

    test("each row a refill makes is the build's: a strip given, one handed its path, one worked out by an aggregate, with its series and the rows beneath", () => {
        assertRefills("a hall's row, its strip given", hiding(), () => [entry("sum_halls", "h1")], SUMMARISED_BUILT);
        assertRefills("a hall with no line, its strip over nothing", hiding(), () => [entry("sum_halls", "h3")], SUMMARISED_BUILT);
        assertRefills("a line's row alone, its strip handed its hall", hiding(), () => [entry("sum_lines", "h2", "l3")], SUMMARISED_BUILT);
        assertRefills("a press's row alone, its strip worked out by its aggregate", hiding(), () => [entry("sum_presses", "h1", "l1", "p2")], SUMMARISED_BUILT);
        assertRefills("a press's row and its own series' row", hiding(), () => [entry("sum_presses", "h1", "l1", "p1"), entry("sum_utilisation", "h1", "l1", "p1")],
            SUMMARISED_BUILT);
        assertRefills("a step row beneath a press's landing not drawn", hiding(), (full) => rowsOfSeries(full, "sum_press_steps", "h1", "l1", "p1").slice(1, 2),
            SUMMARISED_BUILT);
        assertRefills("a store's landing, a kinds case's aggregate, its series and its steps", hiding(), (full) => [
            entry("sum_shared", "h2", "l3", "p4", "store"), entry("sum_store_load", "h2", "l3", "p4", "store"), ...rowsOfSeries(full, "sum_store_steps", "h2"),
        ], SUMMARISED_BUILT);
        assertRefills("a press and its ancestors", hiding(), () => [
            entry("sum_halls", "h2"), entry("sum_lines", "h2", "l3"), entry("sum_presses", "h2", "l3", "p4"),
        ], SUMMARISED_BUILT);
        assertRefills("every row", hiding(), (full) => full.map((row) => row.id), SUMMARISED_BUILT);
    });

    test("what is hidden is left out as the build leaves it out: a series beneath a summarised row, and a summarised series itself", () => {
        assertRefills("every row, the presses' own series off", hiding("sum_utilisation"), (full) => full.map((row) => row.id), SUMMARISED_BUILT);
        assertRefills("every row, the stores' load off", hiding("sum_store_load"), (full) => full.map((row) => row.id), SUMMARISED_BUILT);
        assertRefills("every row, the lines off", hiding("sum_lines"), (full) => full.map((row) => row.id), SUMMARISED_BUILT);
    });
});

// ── The rows past the cap ────────────────────────────────────────────────────

type Shading = ValueTypeOf<typeof PlanNestedShadingType>;
type HeatCells = ValueTypeOf<typeof Plan.Types.HeatCells>;

const shadedBlocks = East.compile(planNestedShaded as never, []) as unknown as (blocks: Block[], shading: Shading, booked: Hidden, folded: Hidden) => Block[];
const shadedRows = East.compile(planNestedShadedRows as never, []) as unknown as (rows: Row[], shading: Shading, booked: Hidden, folded: Hidden) => Row[];
const sameCells = equalFor(Plan.Types.HeatCells);
const printCells = printFor(Plan.Types.HeatCells);

/** A shading: each series' rows, by their paths, each row's buckets — a bucket with no value the no-data hatch. */
const shadingOf = (...series: [string, [string[], [Date, number | undefined][]][]][]): Shading =>
    new SortedMap(series.map(([key, rows]) => [key, new SortedMap(rows.map(([path, buckets]) =>
        [printPath(path), buckets.map(([at, value]) => ({ at, value: value === undefined ? none : some(value), bars: none }))] as const), compareFor(StringType))] as const),
    compareFor(StringType));

/** The counts a shaded row draws: its buckets on one scale from none to the series' largest, printed compact. */
const countCells = (top: number | undefined, ...buckets: [Date, number | undefined][]): HeatCells => variant("heat", {
    cells: buckets.map(([at, value]) => ({ at: variant("time", at), value: value === undefined ? none : some(value), label: none })),
    scale: { min: some(0), max: top === undefined ? none : some(top), warnAt: none },
    fold: variant("sum", null),
    format: some(variant("compact", { display: none })),
});

/** A hall's occupancy out of 100, rung at 90 and printed whole: what a series declares of its heat (#1828). */
const SHARE = { min: 0, max: 100, warnAt: 90, format: Format.Number({ maximumFractionDigits: 0n }) } as const;
/**
 * The halls again, each series declaring its heat: a group whose strip is out of 100, its lines' heat out of 100 too, a
 * heat row out of 100, and a heat row declaring its ring alone.
 */
const DECLARED = [
    Plan.series.group(Hall, {
        key: "hall_share", title: "Hall share", label: (h) => h.name,
        summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), SHARE),
        children: Plan.children("lines", [Plan.series.heat(Line, {
            key: "line_share", title: "Line share", label: (l) => l.name, cells: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), SHARE),
        })]),
    }),
    Plan.series.heat(Hall, {
        key: "hall_heat", title: "Hall heat", label: (h) => h.name,
        cells: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), SHARE),
    }),
    Plan.series.heat(Hall, {
        key: "hall_ring", title: "Hall ring", label: (h) => h.name,
        cells: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), { warnAt: 90 }),
    }),
] as unknown as PlanSeriesInput;
const appliedDeclared = East.compile(seriesApplyFn(DECLARED, Halls) as never, []) as unknown as (data: typeof HALLS, hidden: Hidden) => Block[];

describe("A window's rows past the cap (#1438, #1828)", () => {
    const blocks = applied(HALLS, hiding());
    const before = blocks.flatMap((block) => block.rows);
    const shading = shadingOf(
        ["halls", [[["h1"], [[D1, 70], [D2, undefined]]], [["h3"], [[D1, 20]]]]],
        ["hall_table", [[["h1"], [[D1, 3]]]]],
    );
    /**
     * Both shade their values folded, as a group's strip and a table's numerals do. The halls' strip is a heat of their
     * own that gives no scale and no format; a table's row has no heat of its own.
     */
    const folded = hiding("halls", "hall_table");
    const rowOf = (rows: readonly Row[], id: RowId): Row => {
        const row = rows.find((one) => printId(one.id) === printId(id));
        assert.ok(row !== undefined, `a row ${printId(id)}`);
        return row;
    };
    /** A group row's strip. */
    const stripOf = (row: Row): HeatCells => {
        assert.equal(row.kind.type, "group", `${printId(row.id)} is a group's row still`);
        if (row.kind.type !== "group") throw new Error("unreachable");
        const summary = row.kind.value.summary;
        assert.equal(summary.type, "cells", `${printId(row.id)} draws cells in its strip`);
        if (summary.type !== "cells") throw new Error("unreachable");
        return summary.value;
    };

    test("a group's row stays its group's, the shading its strip's cells: nothing else of it moves, so a view crossing the cap moves no row", () => {
        const after = shadedBlocks(blocks, shading, hiding(), folded).flatMap((block) => block.rows);
        assert.deepEqual(after.map((row) => printId(row.id)), before.map((row) => printId(row.id)), "every row, in its place");
        // A hall the shading holds buckets of: its strip those buckets in its own heat — no scale and no format given, so
        // its renderer resolves them from the row's own buckets and prints none, as under the cap; never the shading's 0
        // to the series' largest, printed compact.
        const ownStrip = (hall: string, ...buckets: [Date, number | undefined][]): HeatCells =>
            variant("heat", { ...armOf(stripOf(rowOf(before, entry("halls", hall)))), cells: armOf(countCells(undefined, ...buckets)).cells });
        const h1 = rowOf(after, entry("halls", "h1"));
        assert.ok(sameCells(stripOf(h1), ownStrip("h1", [D1, 70], [D2, undefined])), printCells(stripOf(h1)));
        assert.equal(armOf(stripOf(h1)).format.type, "none", "it gives no format, and prints none past the cap either");
        // But its strip, the row is the row it was: its name, its count, what it folds, its place.
        assert.ok(sameRow({ ...h1, kind: rowOf(before, entry("halls", "h1")).kind }, rowOf(before, entry("halls", "h1"))), "the hall's row but its strip");
        // A hall the shading holds no buckets of yet: a group's row all the same, its strip empty until they land.
        const h2 = rowOf(after, entry("halls", "h2"));
        assert.ok(sameCells(stripOf(h2), ownStrip("h2")), printCells(stripOf(h2)));
        assert.ok(sameCells(stripOf(rowOf(after, entry("halls", "h3"))), ownStrip("h3", [D1, 20])));
    });

    test("a row that is no group's draws its shading as heat in place of what it drew, and a row of a series the shading does not name stands", () => {
        const after = shadedBlocks(blocks, shading, hiding(), folded).flatMap((block) => block.rows);
        const table = rowOf(after, entry("hall_table", "h1"));
        assert.equal(table.kind.type, "heat");
        if (table.kind.type !== "heat") throw new Error("unreachable");
        assert.ok(sameCells(table.kind.value.cells, countCells(3, [D1, 3])), printCells(table.kind.value.cells));
        for (const id of [entry("lines", "h1", "l1"), entry("presses", "h1", "l1", "p1"), entry("hall_runs", "h1"), entry("line_load", "h2", "l3")]) {
            assert.ok(sameRow(rowOf(after, id), rowOf(before, id)), `${printId(id)} stands`);
        }
    });

    test("a row made again shades as its window's does", () => {
        const after = shadedBlocks(blocks, shading, hiding(), folded).flatMap((block) => block.rows);
        const wanted = [entry("halls", "h1"), entry("halls", "h2"), entry("hall_table", "h1"), entry("lines", "h1", "l1")];
        const made = shadedRows(wanted.map((id) => rowOf(before, id)), shading, hiding(), folded);
        made.forEach((row, i) => assert.ok(sameRow(row, rowOf(after, wanted[i]!)), `${printId(row.id)} is the window's row`));
    });

    // A series that declares its heat (#1828): what it declares holds either side of the cap.
    const declaredBlocks = appliedDeclared(HALLS, hiding());
    const declaredRows = declaredBlocks.flatMap((block) => block.rows);
    const occupied = shadingOf(
        ["hall_share", [[["h1"], [[D1, 62.5], [D2, undefined]]], [["h3"], [[D1, 20]]]]],
        ["hall_heat", [[["h1"], [[D1, 62.5]]], [["h2"], [[D1, 20]]]]],
        ["hall_ring", [[["h1"], [[D1, 62.5]]]]],
    );
    /** Each shades its values folded, as a group's strip and a heat row do. */
    const foldedDeclared = hiding("hall_share", "hall_heat", "hall_ring");
    /** A heat row's cells. */
    const heatOf = (row: Row): HeatCells => {
        assert.equal(row.kind.type, "heat", `${printId(row.id)} draws heat`);
        if (row.kind.type !== "heat") throw new Error("unreachable");
        return row.kind.value.cells;
    };
    /** The heat arm of some cells. */
    const armOf = (cells: HeatCells) => {
        assert.equal(cells.type, "heat", printCells(cells));
        if (cells.type !== "heat") throw new Error("unreachable");
        return cells.value;
    };
    const sameFormat = equalFor(Plan.Types.HeatCells.cases.heat.fields.format);
    /** The format the halls' share declares, as its rows hold it before any shading. */
    const declaredFormat = armOf(stripOf(rowOf(declaredRows, entry("hall_share", "h1")))).format;
    /** The fold the halls' share declares, as its rows hold it before any shading. */
    const declaredFold = armOf(stripOf(rowOf(declaredRows, entry("hall_share", "h1")))).fold;
    /** The buckets a row of a series declaring its share draws past the cap: out of 100, rung at 90, folded and printed as declared. */
    const shareCells = (...buckets: [Date, number | undefined][]): HeatCells => variant("heat", {
        ...armOf(countCells(undefined, ...buckets)),
        scale: { min: some(0), max: some(100), warnAt: some(90) },
        fold: declaredFold,
        format: declaredFormat,
    });

    test("a group that declares its strip's scale, ring and format keeps them past the cap, the shading its strip's cells", () => {
        assert.equal(declaredFormat.type, "some", "the share declares a format");
        assert.ok(!sameFormat(declaredFormat, some(variant("compact", { display: none }))), "the share's format is its own, not the shading's");
        const after = shadedBlocks(declaredBlocks, occupied, hiding(), foldedDeclared).flatMap((block) => block.rows);
        assert.deepEqual(after.map((row) => printId(row.id)), declaredRows.map((row) => printId(row.id)), "every row, in its place");
        const h1 = rowOf(after, entry("hall_share", "h1"));
        assert.ok(sameCells(stripOf(h1), shareCells([D1, 62.5], [D2, undefined])), printCells(stripOf(h1)));
        assert.ok(sameRow({ ...h1, kind: rowOf(declaredRows, entry("hall_share", "h1")).kind }, rowOf(declaredRows, entry("hall_share", "h1"))), "the hall's row but its strip");
        // A hall the shading holds no buckets of yet keeps them too.
        assert.ok(sameCells(stripOf(rowOf(after, entry("hall_share", "h2"))), shareCells()));
        assert.ok(sameCells(stripOf(rowOf(after, entry("hall_share", "h3"))), shareCells([D1, 20])));
        // Its lines' rows, which the shading does not name, stand.
        const line = entry("line_share", "h1", "l1");
        assert.ok(sameRow(rowOf(after, line), rowOf(declaredRows, line)), `${printId(line)} stands`);
    });

    test("a heat row that declares its scale, ring and format keeps them; one declaring its ring alone keeps it, its scale and its print left out as under the cap", () => {
        const after = shadedBlocks(declaredBlocks, occupied, hiding(), foldedDeclared).flatMap((block) => block.rows);
        const h1 = heatOf(rowOf(after, entry("hall_heat", "h1")));
        assert.ok(sameCells(h1, shareCells([D1, 62.5])), printCells(h1));
        const h2 = heatOf(rowOf(after, entry("hall_heat", "h2")));
        assert.ok(sameCells(h2, shareCells([D1, 20])), printCells(h2));
        // The ring alone: its own heat but its buckets — no `min`, no `max` and no format, which its renderer resolves from
        // the row's own buckets and leaves unprinted, as it does under the cap; never the shading's 0 to its largest.
        const own = armOf(heatOf(rowOf(declaredRows, entry("hall_ring", "h1"))));
        assert.ok(equalFor(Plan.Types.HeatCells.cases.heat.fields.scale)(own.scale, { min: none, max: none, warnAt: some(90) }), "it declares its ring alone");
        assert.equal(own.format.type, "none", "and no format");
        const ringOf = (...buckets: [Date, number | undefined][]): HeatCells => variant("heat", { ...own, cells: armOf(countCells(undefined, ...buckets)).cells });
        const ring = heatOf(rowOf(after, entry("hall_ring", "h1")));
        assert.ok(sameCells(ring, ringOf([D1, 62.5])), printCells(ring));
        const unshaded = heatOf(rowOf(after, entry("hall_ring", "h2")));
        assert.ok(sameCells(unshaded, ringOf()), printCells(unshaded));
    });

    test("a row that counts its values adds its buckets' counts up, where its fold would count the buckets; every other fold is its own", () => {
        // A hall's readings counted a column, and averaged: each declares its fold alone.
        const FOLDS = [
            Plan.series.heat(Hall, { key: "hall_count", title: "Count", label: (h) => h.name, cells: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), { fold: "count" }) }),
            Plan.series.heat(Hall, { key: "hall_mean", title: "Mean", label: (h) => h.name, cells: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), { fold: "mean" }) }),
        ] as unknown as PlanSeriesInput;
        const blocks = (East.compile(seriesApplyFn(FOLDS, Halls) as never, []) as unknown as (data: typeof HALLS, hidden: Hidden) => Block[])(HALLS, hiding());
        const counted = shadingOf(["hall_count", [[["h1"], [[D1, 3]]]]], ["hall_mean", [[["h1"], [[D1, 60]]]]]);
        const after = shadedBlocks(blocks, counted, hiding(), hiding("hall_count", "hall_mean")).flatMap((block) => block.rows);
        const foldOf = (series: string) => armOf(heatOf(rowOf(after, entry(series, "h1")))).fold.type;
        assert.equal(foldOf("hall_count"), "sum", "its buckets are counts: added up");
        assert.equal(foldOf("hall_mean"), "mean", "its buckets are means: averaged, as its values are");
    });

    test("a series that does not shade its values folded shades as the shading says, whatever its heat declares", () => {
        const after = shadedBlocks(declaredBlocks, occupied, hiding(), hiding()).flatMap((block) => block.rows);
        const strip = stripOf(rowOf(after, entry("hall_share", "h1")));
        assert.ok(sameCells(strip, countCells(62.5, [D1, 62.5], [D2, undefined])), printCells(strip));
        const heat = heatOf(rowOf(after, entry("hall_heat", "h1")));
        assert.ok(sameCells(heat, countCells(62.5, [D1, 62.5])), printCells(heat));
    });

    test("a row made again shades as its window's does, a series declaring its heat among them", () => {
        const after = shadedBlocks(declaredBlocks, occupied, hiding(), foldedDeclared).flatMap((block) => block.rows);
        const wanted = [entry("hall_share", "h1"), entry("hall_share", "h2"), entry("hall_heat", "h1"), entry("hall_ring", "h2"), entry("line_share", "h1", "l1")];
        const made = shadedRows(wanted.map((id) => rowOf(declaredRows, id)), occupied, hiding(), foldedDeclared);
        assert.equal(made.length, wanted.length);
        made.forEach((row, i) => assert.ok(sameRow(row, rowOf(after, wanted[i]!)), `${printId(row.id)} is the window's row`));
    });

    // A resource's own row with a summary (#1827) is a group's row, and shades as one: its strip given, as the halls' share
    // above; worked out by an aggregate, from the heat rows beneath it, which declare their heat as the share does.
    const RESOURCES = [
        Plan.series.resources(Hall, {
            key: "res_share", title: "Hall share", label: (h) => h.name,
            summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), SHARE),
            children: Plan.children("lines", [Plan.series.heat(Line, {
                key: "res_line_share", title: "Line share", label: (l) => l.name, cells: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), SHARE),
            })]),
        }),
        Plan.series.resources(Hall, {
            key: "res_mean", title: "Hall mean", label: (h) => h.name, summaryAggregate: "mean",
            children: Plan.children("lines", [Plan.series.heat(Line, {
                key: "res_line_mean", title: "Line mean", label: (l) => l.name, cells: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), SHARE),
            })]),
        }),
    ] as unknown as PlanSeriesInput;
    const resourceBlocks = (East.compile(seriesApplyFn(RESOURCES, Halls) as never, []) as unknown as (data: typeof HALLS, hidden: Hidden) => Block[])(HALLS, hiding());
    const resourceRows = resourceBlocks.flatMap((block) => block.rows);
    /** The shading of the resources' strips given and of the heat rows beneath the aggregates, each shading its values folded. */
    const resourcesShaded = shadingOf(
        ["res_share", [[["h1"], [[D1, 62.5], [D2, undefined]]], [["h3"], [[D1, 20]]]]],
        ["res_line_mean", [[["h1", "l1"], [[D1, 40]]]]],
    );
    const resourcesFolded = hiding("res_share", "res_line_mean");

    test("a resource's own row with a strip given keeps its strip's scale, ring and format past the cap as a group's does, the shading its strip's cells (#1827)", () => {
        const after = shadedBlocks(resourceBlocks, resourcesShaded, hiding(), resourcesFolded).flatMap((block) => block.rows);
        assert.deepEqual(after.map((row) => printId(row.id)), resourceRows.map((row) => printId(row.id)), "every row, in its place");
        // Its strip's fold and format are the share's, as the group's strip above holds them.
        assert.ok(sameFormat(armOf(stripOf(rowOf(resourceRows, entry("res_share", "h1")))).format, declaredFormat), "the share's format");
        const h1 = rowOf(after, entry("res_share", "h1"));
        assert.ok(sameCells(stripOf(h1), shareCells([D1, 62.5], [D2, undefined])), printCells(stripOf(h1)));
        assert.ok(sameRow({ ...h1, kind: rowOf(resourceRows, entry("res_share", "h1")).kind }, rowOf(resourceRows, entry("res_share", "h1"))), "the hall's row but its strip");
        assert.ok(sameCells(stripOf(rowOf(after, entry("res_share", "h2"))), shareCells()));
        assert.ok(sameCells(stripOf(rowOf(after, entry("res_share", "h3"))), shareCells([D1, 20])));
        // A row made again shades as its window's does.
        const wanted = [entry("res_share", "h1"), entry("res_share", "h2")];
        shadedRows(wanted.map((id) => rowOf(resourceRows, id)), resourcesShaded, hiding(), resourcesFolded)
            .forEach((row, i) => assert.ok(sameRow(row, rowOf(after, wanted[i]!)), `${printId(row.id)} is the window's row`));
    });

    test("a resource's strip worked out by its aggregate reads nothing of its own, so no shading names it: it stands, and the heat rows beneath it keep their heat (#1827)", () => {
        const after = shadedBlocks(resourceBlocks, resourcesShaded, hiding(), resourcesFolded).flatMap((block) => block.rows);
        for (const id of [entry("res_mean", "h1"), entry("res_mean", "h2"), entry("res_mean", "h3")]) {
            const row = rowOf(after, id);
            assert.ok(sameRow(row, rowOf(resourceRows, id)), `${printId(id)} stands`);
            assert.ok(row.kind.type === "group" && row.kind.value.summary.type === "aggregate", `${printId(id)} works its strip out by its aggregate`);
        }
        // What it works its strip out of past the cap: the heat beneath it, on the share's scale and ring, printed as the share is.
        const line = heatOf(rowOf(after, entry("res_line_mean", "h1", "l1")));
        assert.ok(sameCells(line, shareCells([D1, 40])), printCells(line));
    });
});

// ── Every row, by the walk (#1847) ───────────────────────────────────────────

describe("The walk asked for every row makes the very blocks the series' emitters make (#1847)", () => {
    const sameBlocks = equalFor(ArrayType(Plan.Types.Block));
    const lists: [string, PlanSeriesInput][] = [["the works", SERIES], ["the works reading the path", PATHED], ["the halls declaring their heat", DECLARED],
        ["the works' resources with a summary", SUMMARISED]];
    for (const [what, list] of lists) {
        test(`${what}: every series shown, and each series with rows hidden in turn`, () => {
            const walked = walkOf(list);
            assert.ok(walked !== undefined, `${what} make their rows by the walk`);
            const apply = East.compile(seriesApplyFn(list, Halls) as never, []) as unknown as (data: typeof HALLS, hidden: Hidden) => Block[];
            const full = apply(HALLS, hiding()).flatMap((block) => block.rows);
            const series = [...new Set(full.flatMap((row) => (row.id.type === "entry" ? [row.id.value.series] : [])))];
            assert.ok(series.length > 1);
            for (const hidden of [hiding(), ...series.map((key) => hiding(key)), hiding(...series.slice(0, 2))]) {
                assert.ok(sameBlocks(walked(HALLS, hidden, WHOLE), apply(HALLS, hidden)), `${what}, hiding ${[...hidden].join(", ") || "nothing"}`);
            }
        });
    }
});

// ── What cannot make its rows alone ──────────────────────────────────────────

const Part = RecursiveType((self) => StructType({ name: StringType, parts: DictType(StringType, self) }));
const Parts = DictType(StringType, Part);

describe("A series that cannot make its rows alone has no refill", () => {
    test("a tree, a views — at the top or beneath a step-down — and a list bound as an East value", () => {
        const tree = Plan.series.span(Part, { key: "parts", title: "Parts", label: (p) => p.name, runs: () => [], children: "parts" });
        assert.equal(seriesWalkFn([tree] as unknown as PlanSeriesInput, Parts), undefined, "a tree");
        const views = Plan.series.views(Hall, { key: "hall_views", title: "Halls" }, [
            Plan.series.span(Hall, { key: "hall_view_runs", title: "Runs", label: (h) => h.name, runs: () => [] }),
        ]);
        assert.equal(seriesWalkFn([views] as unknown as PlanSeriesInput, Halls), undefined, "a views");
        const below = Plan.series.group(Hall, {
            key: "hall_over_views", title: "Halls", label: (h) => h.name,
            children: Plan.children("lines", [Plan.series.views(Line, { key: "line_views", title: "Lines" }, [
                Plan.series.span(Line, { key: "line_view_runs", title: "Runs", label: (l) => l.name, runs: () => [] }),
            ])]),
        });
        assert.equal(seriesWalkFn([below] as unknown as PlanSeriesInput, Halls), undefined, "a views beneath a step-down");
        assert.equal(seriesWalkFn([hallTable(), views] as unknown as PlanSeriesInput, Halls), undefined, "one series of the list that cannot");
        let bound: unknown = "unbuilt";
        East.function([], NullType, ($) => {
            const table = $.const(hallTable());
            bound = seriesWalkFn([table] as unknown as PlanSeriesInput, Halls);
            bound = bound ?? seriesWalkFn($.const([hallTable()], ArrayType(Plan.Types.Series(Hall))) as unknown as PlanSeriesInput, Halls);
            return null;
        });
        assert.equal(bound, undefined, "a list holding a series bound as an East value, and a list that is an East value");
    });

    test("a section — at the top, nested top-level, or beneath a step-down — supports whole walk and named refill", () => {
        const sameBlocks = equalFor(ArrayType(Plan.Types.Block));
        const topSection = [Plan.series.section(Hall, { key: "hall_section", title: "Halls" }, [hallTable()])] as unknown as PlanSeriesInput;
        const walked = walkOf(topSection);
        assert.ok(walked !== undefined, "top-level section has a walk");
        const applied = East.compile(seriesApplyFn(topSection, Halls) as never, []) as unknown as (d: typeof HALLS, h: Hidden) => Block[];
        // Whole walk equals apply (including fixed section header block)
        assert.ok(sameBlocks(walked(HALLS, hiding(), WHOLE), applied(HALLS, hiding())), "whole walk matches apply");
        // Named refill emits NO fixed section header block and returns only the requested entry rows with exact parent
        const fullRows = applied(HALLS, hiding()).flatMap((b) => b.rows);
        const target = fullRows.find((r) => r.id.type === "entry")!;
        assert.ok(target !== undefined);
        const refill: ValueTypeOf<PlanRefillType> = {
            roots: new SortedSet([target.id.value.path[0]!], compareFor(StringType)),
            at: new SortedSet([printFor(ArrayType(StringType))(target.id.value.path)], compareFor(StringType)),
            through: new SortedSet([], compareFor(StringType)),
            rows: new SortedMap([[target.id.value.series, new SortedMap([[printFor(ArrayType(StringType))(target.id.value.path), false]], compareFor(StringType))]], compareFor(StringType)),
        };
        const refilledBlocks = walked(HALLS, hiding(), { named: some(refill), folds: none, depth: 0n, shows: true });
        const refilledRows = refilledBlocks.flatMap((b) => b.rows);
        assert.equal(refilledBlocks.filter((b) => b.fixed).length, 0, "refill omits fixed header blocks");
        assert.equal(refilledRows.length, 1, "refill returns only the named row");
        assert.ok(sameRow(refilledRows[0]!, target), "refilled row equals full row (including section parent)");

        // Inner section beneath a step-down
        const innerSection = [Plan.series.group(Hall, {
            key: "hall_over_sec", title: "Halls", label: (h) => h.name,
            children: Plan.children("lines", [Plan.series.section(Line, { key: "line_sec", title: "Lines section" }, [
                Plan.series.span(Line, { key: "line_runs", title: "Runs", label: (l) => l.name, runs: () => [] }),
            ])]),
        })] as unknown as PlanSeriesInput;
        const innerWalked = walkOf(innerSection);
        assert.ok(innerWalked !== undefined, "inner section beneath a step-down has a walk");
        const innerApplied = East.compile(seriesApplyFn(innerSection, Halls) as never, []) as unknown as (d: typeof HALLS, h: Hidden) => Block[];
        assert.ok(sameBlocks(innerWalked(HALLS, hiding(), WHOLE), innerApplied(HALLS, hiding())), "inner section whole walk matches apply");
    });
});

// ── The seam ────────────────────────────────────────────────────────────────

describe("A Plan over paged rows beside their nested series index carries its refill where its series can make their rows alone", () => {
    const axis = () => Plan.axis({ window: { min: new Date("2026-10-01T00:00:00Z"), max: new Date("2026-11-01T00:00:00Z") }, resolution: "week" });
    const seamOf = (series: unknown[], source: () => unknown) => {
        const program = East.function([], PlanPayloadType, () => Plan.Payload({
            axis: axis(), series: series as never, slice: { slice: Slice.bindRecords("rows", { rows: { source: source() as never } }) as never },
        }));
        const nested = (East.compile(program, refusingPlatform)() as ValueTypeOf<PlanPayloadType>).plan.nested;
        assert.ok(nested.type === "some", "a seam");
        return nested.value;
    };

    test("a span and a heat over the machines: some", () => {
        const machines = () => Data.bindPaged(ex.nestedMachines, { indexes: ["machines_by_site_status", "machines_in_time"] });
        const seam = seamOf([
            Plan.series.span(ex.NestedMachine, {
                key: "presses", title: "Presses", label: (m) => m.name,
                runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.product, state: "confirmed" })),
            }),
            Plan.series.heat(ex.NestedMachine, { key: "load", title: "Load", label: (m) => m.name, cells: Plan.heatCells(Plan.values("load", (pct) => ({ value: some(pct) }))) }),
        ], machines);
        assert.equal(seam.refill.type, "some");
    });

    test("a resource's own row with a summary reads as a group's (#1827): its strip given its own read, shaded folded; worked out by an aggregate, none — its children's subtotalled as a group's, and its refill some", () => {
        const ledgers = () => Data.bindPaged(ex.nestedLedgers, { indexes: ["ledgers_by_name", "ledgers_in_time"] });
        const asGroup = seamOf([Plan.series.group(ex.NestedLedger, {
            key: "ledgers", title: "Ledgers", label: (l) => l.name, summaryAggregate: "sum",
            children: Plan.children("measures", [Plan.series.heat(ex.NestedMeasure, {
                key: "readings", title: "Readings", label: (m) => m.name, cells: Plan.heatCells(Plan.values("readings", (v) => ({ value: some(v) })), { fold: "sum" }),
            })]),
        })], ledgers);
        const asResource = seamOf([Plan.series.resources(ex.NestedLedger, {
            key: "ledgers", title: "Ledgers", label: (l) => l.name, summaryAggregate: "sum",
            children: Plan.children("measures", [Plan.series.heat(ex.NestedMeasure, {
                key: "readings", title: "Readings", label: (m) => m.name, cells: Plan.heatCells(Plan.values("readings", (v) => ({ value: some(v) })), { fold: "sum" }),
            })]),
        })], ledgers);
        // What the reader reads is the group's: its children's readings, subtotalled by the aggregate — and nothing of the
        // ledger's own, so no shading names its row past the cap.
        assert.ok(equalFor(ArrayType(PlanNestedUseType))(asResource.uses, asGroup.uses), printFor(ArrayType(PlanNestedUseType))(asResource.uses));
        assert.ok(asResource.uses.every((use) => !sameText(use.series, "ledgers")), "no use of its own");
        assert.ok(asResource.uses.some((use) => use.parents.type === "some" && use.parents.value.type === "subtotals"), "its children's subtotalled");
        assert.equal(asResource.refill.type, "some");
        // Its strip given reads its own row's values, which shade folded on its own heat past the cap.
        const machines = () => Data.bindPaged(ex.nestedMachines, { indexes: ["machines_by_site_status", "machines_in_time"] });
        const given = seamOf([Plan.series.resources(ex.NestedMachine, {
            key: "presses", title: "Presses", label: (m) => m.name, summary: Plan.heatCells(Plan.values("load", (pct) => ({ value: some(pct) }))),
            series: [Plan.series.heat(ex.NestedMachine, { key: "load", title: "Load", cells: Plan.heatCells(Plan.values("load", (pct) => ({ value: some(pct) }))) })],
        })], machines);
        const own = given.uses.filter((use) => sameText(use.series, "presses"));
        assert.equal(own.length, 1);
        assert.equal(own[0]!.shade.type, "fold");
        assert.equal(given.refill.type, "some");
    });

    test("stacked bars shaded past the cap preserve stages, scale, outline, format and legendTitle, while falling back to hatch or count when needed (#1983)", () => {
        const barStages = [
            { key: "alpha", label: "Alpha", color: "brand.solid" },
            { key: "beta", label: "Beta", color: "accent.orange" },
        ] as const;
        const barOpts = {
            stages: barStages,
            max: 100,
            warnAt: 90,
            outline: true,
            fold: "mean" as const,
            format: Format.Number({ maximumFractionDigits: 1n }),
            legendTitle: "Workload",
        };
        const emptyBars = East.value([], ArrayType(Plan.Types.BarCell));
        const BAR_SERIES = [
            Plan.series.group(Hall, {
                key: "bar_group", title: "Bar group", label: (h) => h.name,
                summary: () => Plan.barCells(emptyBars, barOpts),
                children: Plan.children("lines", [Plan.series.heat(Line, {
                    key: "bar_heat", title: "Bar heat", label: (l) => l.name,
                    cells: () => Plan.barCells(emptyBars, { ...barOpts, fold: "count" }),
                })]),
            }),
        ] as unknown as PlanSeriesInput;
        const barBlocks = (East.compile(seriesApplyFn(BAR_SERIES, Halls) as never, []) as unknown as (data: typeof HALLS, hidden: Hidden) => Block[])(HALLS, hiding());
        const d1Bars = new SortedMap([["alpha", 40], ["beta", 25]], compareFor(StringType));
        type RowShades = ValueTypeOf<typeof PlanNestedShadingType.value.value>;
        const barShading: Shading = new SortedMap([
            ["bar_group", new SortedMap<string, RowShades>([
                [printPath(["h1"]), [{ at: D1, value: none, bars: some(d1Bars) }]],
                // Empty window for h2 stays a bars arm with 0 cells.
                [printPath(["h2"]), []],
                // Explicit no-data hatch (bars: none, value: none) renders the hatch heat arm.
                [printPath(["h3"]), [{ at: D1, value: none, bars: none }]],
            ], compareFor(StringType))],
            ["bar_heat", new SortedMap<string, RowShades>([
                [printPath(["h1", "l1"]), [{ at: D1, value: none, bars: some(d1Bars) }]],
                // Non-dict fallback (scalar count) drops to count heat.
                [printPath(["h2", "l3"]), [{ at: D1, value: some(7), bars: none }]],
            ], compareFor(StringType))],
        ], compareFor(StringType));

        const after = shadedBlocks(barBlocks, barShading, hiding(), hiding("bar_group", "bar_heat")).flatMap((b) => b.rows);
        const byId = (id: RowId) => after.find((r) => printId(r.id) === printId(id))!;

        const h1 = byId(entry("bar_group", "h1"));
        assert.equal(h1.kind.type, "group");
        if (h1.kind.type !== "group" || h1.kind.value.summary.type !== "cells") throw new Error("unreachable");
        assert.equal(h1.kind.value.summary.value.type, "bars");
        if (h1.kind.value.summary.value.type !== "bars") throw new Error("unreachable");
        assert.equal(h1.kind.value.summary.value.value.cells.length, 1);
        assert.equal(h1.kind.value.summary.value.value.cells[0]!.values.get("alpha"), 40);
        assert.equal(h1.kind.value.summary.value.value.cells[0]!.values.get("beta"), 25);
        assert.equal(h1.kind.value.summary.value.value.max.type, "some");
        assert.equal(h1.kind.value.summary.value.value.warnAt.type, "some");
        assert.equal(h1.kind.value.summary.value.value.fold.type, "mean");
        assert.equal(h1.kind.value.summary.value.value.legendTitle.type, "some");

        const h2 = byId(entry("bar_group", "h2"));
        assert.equal(h2.kind.type, "group");
        if (h2.kind.type !== "group" || h2.kind.value.summary.type !== "cells") throw new Error("unreachable");
        assert.equal(h2.kind.value.summary.value.type, "bars");
        if (h2.kind.value.summary.value.type !== "bars") throw new Error("unreachable");
        assert.equal(h2.kind.value.summary.value.value.cells.length, 0);

        const h3 = byId(entry("bar_group", "h3"));
        assert.equal(h3.kind.type, "group");
        if (h3.kind.type !== "group" || h3.kind.value.summary.type !== "cells") throw new Error("unreachable");
        assert.equal(h3.kind.value.summary.value.type, "heat", "no-summary hatch uses heat arm with value: none");

        const l1 = byId(entry("bar_heat", "h1", "l1"));
        assert.equal(l1.kind.type, "heat");
        if (l1.kind.type !== "heat") throw new Error("unreachable");
        assert.equal(l1.kind.value.cells.type, "bars");
        if (l1.kind.value.cells.type !== "bars") throw new Error("unreachable");
        assert.equal(l1.kind.value.cells.value.fold.type, "sum", "count-folded bars switch to sum once counted per bucket");

        const l3 = byId(entry("bar_heat", "h2", "l3"));
        assert.equal(l3.kind.type, "heat");
        if (l3.kind.type !== "heat") throw new Error("unreachable");
        assert.equal(l3.kind.value.cells.type, "heat", "non-dict scalar count fallback renders count heat");
    });

    test("a tree beneath a group over the assemblies: none, and the window is made again whole", () => {
        const assemblies = () => Data.bindPaged(ex.nestedAssemblies, { indexes: ["assemblies_by_name", "assemblies_in_time"] });
        const seam = seamOf([Plan.series.group(ex.NestedAssembly, {
            key: "assemblies", title: "Assemblies", label: (a) => a.name,
            children: Plan.children("parts", [Plan.series.span(ex.NestedPart, {
                key: "parts", title: "Parts", label: (p) => p.name, children: "parts", rollup: "union",
                runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.product, state: "confirmed" })),
            })]),
        })], assemblies);
        assert.equal(seam.refill.type, "none");
    });
});
