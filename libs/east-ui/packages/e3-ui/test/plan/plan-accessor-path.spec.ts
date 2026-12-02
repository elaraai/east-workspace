/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The path above an entry (#1831): every accessor of a Plan series is handed,
 * after the row and its key — after the case's value in a series that names a
 * case — the keys of the entries its row is nested under, outermost first,
 * each as text: none at the top, the hall beneath it, the hall and the line
 * beneath that. A key of another type than String arrives as East prints it.
 * A tree's entries are handed their ancestors' keys; a `views`, a `section`
 * and a `kinds` block add none, a resource's own series are handed the
 * resource's path, and a case whose own row is not drawn still stands in the
 * path of the rows beneath it. A draft's rows and a dropped card's item are
 * handed the path the canvas's row is. An accessor that declares no parameter
 * for the path is handed none: one- and two-parameter accessors build and run
 * as they did.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, BlobType, BooleanType, DateTimeType, DictType, East, IntegerType, NullType, OptionType, RecursiveType, SortedMap,
    StringType, StructType, VariantType, compareFor, decodeBeast2For, encodeBeast2For, encodeEastIR, equalFor, printFor, some,
    variant, withLocationCapture, type ExprType, type ValueTypeOf,
} from "@elaraai/east";
import { Plan, type PlanSeriesValue } from "@elaraai/e3-ui/internal";
import { entry, ids, labels, rowsOf, sameIds, sameLabels, type Root, type Row, type RowId } from "./plan-rows.fixtures.js";

const W27 = new Date("2026-06-29T00:00:00Z");
const axis = Plan.axis({ window: { min: W27, max: new Date("2026-09-21T00:00:00Z") }, resolution: "week" });

type TimeSeries = NonNullable<Parameters<typeof Plan.Root<"time">>[0]["series"]>;
const sameFlags = equalFor(ArrayType(BooleanType));
const sameSubs = equalFor(ArrayType(OptionType(StringType)));
const sameBytes = equalFor(BlobType);
const printLabels = printFor(ArrayType(StringType));

// ── A works of halls, each its lines, each line its presses — two halls numbering theirs alike ──

const Job = StructType({ start: DateTimeType, end: DateTimeType, hall: StringType });
const Press = StructType({ name: StringType });
const Line = StructType({ jobs: DictType(StringType, Job), presses: DictType(StringType, Press) });
const Hall = StructType({ lines: DictType(StringType, Line) });
const Halls = DictType(StringType, Hall);
type LineValue = ValueTypeOf<typeof Line>;
const line = (...presses: string[]): LineValue => ({ jobs: new Map(), presses: new Map(presses.map((p) => [p, { name: p.toUpperCase() }])) });
const HALLS: ValueTypeOf<typeof Halls> = new Map([
    ["north", { lines: new Map([["l1", line("p1", "p2")]]) }],
    ["south", { lines: new Map([["l1", line("p1")], ["l2", line()]]) }],
]);

/** The works drawn by some series, editable where asked. */
const draw = (series: () => TimeSeries, editing = false): Root => East.function([], Plan.Types.Root, ($) => {
    const data = $.const(HALLS, Halls);
    return Plan.Root({ axis, data, series: series(), ...(editing ? { editing: {} } : {}) });
}).toIR().compile([])();

/** The halls, their lines and their presses, each depth's accessors reading the path above it; the north hall's presses alone where asked. */
const works = (northOnly = false) => (): TimeSeries => [
    Plan.series.group(Hall, {
        key: "halls", title: "Halls", label: (_hall, id) => id,
        sub: (_hall, _id, above) => some(East.print(above.size())),
        children: Plan.children("lines", [Plan.series.group(Line, {
            key: "lines", title: "Lines",
            label: (_line, id, above) => East.str`${above.stringJoin("/")}/${id}`,
            // The lines of one hall start open, every other hall's folded.
            collapsed: (_line, _id, above) => above.get(0n).notEqual("north"),
            children: Plan.children("presses", [Plan.series.span(Press, {
                key: "presses", title: "Presses",
                label: (press, _id, above) => East.str`${above.stringJoin("/")}/${press.name}`,
                ...(northOnly ? { match: (_press, _id, above) => above.get(0n).equal("north") } : {}),
                runs: () => [],
            })]),
        })]),
    }),
];

describe("each accessor is handed the path above its entry (#1831)", () => {
    test("none at the top, the hall beneath it, the hall and the line beneath that", () => {
        const root = draw(works());
        assert.ok(sameIds(ids(root), [
            entry("halls", "north"), entry("lines", "north", "l1"), entry("presses", "north", "l1", "p1"), entry("presses", "north", "l1", "p2"),
            entry("halls", "south"), entry("lines", "south", "l1"), entry("presses", "south", "l1", "p1"), entry("lines", "south", "l2"),
        ]));
        assert.ok(sameLabels(labels(root), [
            "north", "north/l1", "north/l1/P1", "north/l1/P2",
            "south", "south/l1", "south/l1/P1", "south/l2",
        ]), printLabels(labels(root)));
        // The halls' own path is empty.
        assert.ok(sameSubs(rowsOf(root).filter((r) => sameIds([r.id], [entry("halls", "north")]) || sameIds([r.id], [entry("halls", "south")]))
            .map((r) => r.gutter.sub), [some("0"), some("0")]));
    });

    test("a line's collapsed and a press's match read their hall: two halls that number their lines and presses alike", () => {
        const root = draw(works(true));
        // The lines of the north hall start open, the south's folded.
        assert.ok(sameFlags(rowsOf(root).filter((r) => sameIds([r.id], [entry("lines", "north", "l1")]) || sameIds([r.id], [entry("lines", "south", "l1")])
            || sameIds([r.id], [entry("lines", "south", "l2")])).map((r) => r.collapsed), [false, true, true]));
        // The south hall's p1 is left out by its hall's key alone: its own key and its line's are the north's.
        assert.ok(sameIds(ids(root), [
            entry("halls", "north"), entry("lines", "north", "l1"), entry("presses", "north", "l1", "p1"), entry("presses", "north", "l1", "p2"),
            entry("halls", "south"), entry("lines", "south", "l1"), entry("lines", "south", "l2"),
        ]));
    });

    test("a key of another type arrives as East prints it: a hall keyed by a variant, its lines and presses by an Integer", () => {
        const Site = VariantType({ north: NullType, south: NullType });
        const Numbered = StructType({ presses: DictType(IntegerType, Press) });
        const SiteHall = StructType({ lines: DictType(IntegerType, Numbered) });
        const Sites = DictType(Site, SiteHall);
        const byInteger = compareFor(IntegerType);
        const north = variant("north", null);
        const SITES: ValueTypeOf<typeof Sites> = new SortedMap([[north, {
            lines: new SortedMap([[3n, { presses: new SortedMap([[7n, { name: "P7" }]], byInteger) }]], byInteger),
        }]], compareFor(Site));
        const root = East.function([], Plan.Types.Root, ($) => {
            const data = $.const(SITES, Sites);
            return Plan.Root({
                axis, data,
                series: [Plan.series.group(SiteHall, {
                    key: "sites", title: "Sites", keyType: Site, label: (_hall, site) => East.print(site),
                    children: Plan.children("lines", [Plan.series.group(Numbered, {
                        key: "lines", title: "Lines", keyType: IntegerType,
                        label: (_line, n, above) => East.str`${above.get(0n)} ${East.print(n)}`,
                        children: Plan.children("presses", [Plan.series.span(Press, {
                            key: "presses", title: "Presses", label: (press, _n, above) => East.str`${above.stringJoin(" ")} ${press.name}`, runs: () => [],
                        })]),
                    })]),
                })],
            });
        }).toIR().compile([])();
        const site = printFor(Site)(north);
        const three = printFor(IntegerType)(3n);
        assert.ok(sameIds(ids(root), [entry("sites", site), entry("lines", site, three), entry("presses", site, three, printFor(IntegerType)(7n))]));
        assert.ok(sameLabels(labels(root), [site, `${site} ${three}`, `${site} ${three} P7`]), printLabels(labels(root)));
    });
});

// ── Where the path adds a key, and where it adds none ────────────────────────

const Unit = RecursiveType((self) => StructType({ name: StringType, units: DictType(StringType, self) }));
type UnitValue = ValueTypeOf<typeof Unit>;
const unit = (name: string, units: [string, UnitValue][] = []): UnitValue => ({ name, units: new Map(units) }) as UnitValue;
const Units = DictType(StringType, Unit);
const UNITS: ValueTypeOf<typeof Units> = new Map([["plant", unit("Plant", [["line", unit("Line", [["cell", unit("Cell")]])]])]]);

/** The plant's units drawn by some series. */
const drawUnits = (series: () => TimeSeries): Root => East.function([], Plan.Types.Root, ($) => {
    const data = $.const(UNITS, Units);
    return Plan.Root({ axis, data, series: series() });
}).toIR().compile([])();

describe("where the path holds a key and where it holds none (#1831)", () => {
    test("a tree's entries are handed their ancestors' keys, in its rows, its match and its collapse — a views' tree too", () => {
        const tree = drawUnits(() => [Plan.series.span(Unit, {
            key: "units", title: "Units", children: "units",
            label: (u, _id, above) => East.str`${East.print(above.size())} ${u.name}`,
            match: (_u, _id, above) => above.size().less(2n),
            collapsed: (_u, _id, above) => above.size().equal(1n),
            runs: () => [],
        })]);
        assert.ok(sameIds(ids(tree), [entry("units", "plant"), entry("units", "plant", "line")]));
        assert.ok(sameLabels(labels(tree), ["0 Plant", "1 Line"]), printLabels(labels(tree)));
        assert.ok(sameFlags(rowsOf(tree).map((r) => r.collapsed), [false, true]));
        // A views over the same tree: its members share the entry, and add no key.
        const views = drawUnits(() => [Plan.series.views(Unit, {
            key: "unit-views", title: "Units", children: "units",
            match: (_u, _id, above) => above.size().less(2n),
            collapsed: (_u, _id, above) => above.size().equal(1n),
        }, [
            Plan.series.span(Unit, { key: "unit-bars", title: "Bars", label: (u, _id, above) => East.str`${East.print(above.size())} ${u.name}`, runs: () => [] }),
            Plan.series.table(Unit, {
                key: "unit-load", title: "Load", label: (u, _id, above) => East.str`${East.print(above.size())} ${u.name}`,
                match: (_u, _id, above) => above.size().equal(0n), cells: () => Plan.tableCells([]),
            }),
        ])]);
        assert.ok(sameIds(ids(views), [entry("unit-bars", "plant"), entry("unit-load", "plant"), entry("unit-bars", "plant", "line")]));
        assert.ok(sameLabels(labels(views), ["0 Plant", "0 Plant", "1 Line"]), printLabels(labels(views)));
        assert.ok(sameFlags(rowsOf(views).map((r) => r.collapsed), [false, false, true]));
    });

    test("a resource's own series are handed its path; a views and a section beneath it add no key", () => {
        const root = draw(() => [Plan.series.resources(Hall, {
            key: "halls", title: "Halls", label: (_hall, id) => id,
            series: [Plan.series.table(Hall, { key: "hall-load", title: "Load", sub: (_hall, _id, above) => some(East.print(above.size())), cells: () => Plan.tableCells([]) })],
            children: Plan.children("lines", [
                Plan.series.views(Line, { key: "line-views", title: "Lines", match: (_line, _id, above) => above.get(0n).equal("south") }, [
                    Plan.series.span(Line, { key: "line-bars", title: "Bars", label: (_line, id, above) => East.str`${above.stringJoin("/")}/${id}`, runs: () => [] }),
                ]),
                Plan.series.section(Line, { key: "line-notes", title: "Notes" }, [
                    Plan.series.events(Line, { key: "line-marks", title: "Marks", label: (_line, id, above) => East.str`${above.stringJoin("/")}/${id}`, marks: () => [] }),
                ]),
            ]),
        })]);
        const section = (...path: string[]) => variant("section", { series: "line-notes", path });
        assert.ok(sameIds(ids(root), [
            entry("halls", "north"), entry("hall-load", "north"), section("north"), entry("line-marks", "north", "l1"),
            entry("halls", "south"), entry("hall-load", "south"), entry("line-bars", "south", "l1"), entry("line-bars", "south", "l2"),
            section("south"), entry("line-marks", "south", "l1"), entry("line-marks", "south", "l2"),
        ]));
        assert.ok(sameLabels(labels(root), [
            "north", "Load", "Notes", "north/l1",
            "south", "Load", "south/l1", "south/l2", "Notes", "south/l1", "south/l2",
        ]), printLabels(labels(root)));
        assert.ok(sameSubs(rowsOf(root).filter((r) => sameIds([r.id], [entry("hall-load", "north")]) || sameIds([r.id], [entry("hall-load", "south")]))
            .map((r) => r.gutter.sub), [some("0"), some("0")]));
    });
});

// ── A works of several kinds of machine, in one record ──────────────────────

const Kind = VariantType({ press: StructType({ hall: StringType }), crew: NullType });
const Part = StructType({ name: StringType });
const Machine = StructType({ name: StringType, kind: Kind, jobs: DictType(StringType, Job), parts: DictType(StringType, Part) });
const Machines = DictType(StringType, Machine);
const MACHINES: ValueTypeOf<typeof Machines> = new Map([
    ["C1", { name: "Day crew", kind: variant("crew", null), jobs: new Map(), parts: new Map() }],
    ["P03", { name: "Heidelberg 3", kind: variant("press", { hall: "North" }), jobs: new Map(), parts: new Map([["u1", { name: "Feeder" }]]) }],
]);

/** The machines drawn by some series, editable where asked. */
const drawMachines = (series: () => TimeSeries, editing = false): Root => East.function([], Plan.Types.Root, ($) => {
    const data = $.const(MACHINES, Machines);
    return Plan.Root({ axis, data, series: series(), ...(editing ? { editing: {} } : {}) });
}).toIR().compile([])();

/** The jobs of the presses, each named by its press's hall and the depth it sits at; a dropped card's job too. */
const pressJobs = () => Plan.series.span(Machine, {
    key: "press-jobs", title: "Jobs", case: ["kind", "press"],
    match: (_row, _key, press, above) => above.size().equal(0n).and(() => press.hall.equal("North")),
    label: (row, _key, press, above) => East.str`${row.name} · ${press.hall} at ${East.print(above.size())}`,
    runs: Plan.items("jobs", { from: "start", to: "end" }, (_job, id) => ({ label: id, state: "confirmed" })),
    edit: { create: (drop, _row, _key, press, above) => ({
        start: drop.at.unwrap("time"), end: drop.at.unwrap("time").addHours(1n), hall: East.str`${press.hall} at ${East.print(above.size())}`,
    }) },
});

describe("a case's accessors are handed the path after the case's value (#1831)", () => {
    test("beneath a kinds case whose own row is not drawn, its key still stands in the path", () => {
        const root = drawMachines(() => [Plan.series.kinds(Machine, "kind", {
            press: {
                title: "Presses", row: false,
                children: Plan.children("parts", [Plan.series.resources(Part, {
                    key: "parts", title: "Parts", label: (part, id, above) => East.str`${above.stringJoin("/")}/${id} ${part.name}`,
                })]),
            },
            crew: { title: "Crews", label: (row, _key, _crew, above) => East.str`${row.name} at ${East.print(above.size())}` },
        }), pressJobs()]);
        assert.ok(sameIds(ids(root), [entry("crew", "C1"), entry("parts", "P03", "u1"), entry("press-jobs", "P03")]));
        assert.ok(sameLabels(labels(root), ["Day crew at 0", "P03/u1 Feeder", "Heidelberg 3 · North at 0"]), printLabels(labels(root)));
    });

    test("a dropped card's item is made with it, after the drop, the row, its key and the case's value", () => {
        const root = drawMachines(() => [pressJobs()], true);
        if (root.editing.type !== "some") return assert.fail("the canvas edits");
        const at = new Date("2026-07-06T06:00:00Z");
        const row = entry("press-jobs", "P03");
        const [out] = root.editing.value.write([{
            id: "P03", entry: encodeBeast2For(Machine)(MACHINES.get("P03")!), rows: [row],
            gesture: variant("drop", { from: { library: "jobs", key: "card" }, row, at: variant("time", at), duplicate: false, id: "minted" }),
        }]);
        if (out?.type !== "some") return assert.fail("the drop writes its entry");
        assert.ok(equalFor(Machine)(decodeBeast2For(Machine)(out.value), {
            ...MACHINES.get("P03")!,
            jobs: new Map([["minted", { start: at, end: new Date("2026-07-06T07:00:00Z"), hall: "North at 0" }]]),
        }));
    });
});

// ── Drafts and edits see the canvas's path ──────────────────────────────────

/** The halls' lines, whose dropped cards' jobs name their hall. */
const editable = (): TimeSeries => [Plan.series.group(Hall, {
    key: "halls", title: "Halls", label: (_hall, id) => id,
    children: Plan.children("lines", [Plan.series.span(Line, {
        key: "lines", title: "Lines", label: (_line, id, above) => East.str`${above.stringJoin("/")}/${id}`,
        runs: Plan.items("jobs", { from: "start", to: "end" }, (_job, id) => ({ label: id, state: "confirmed" })),
        edit: { create: (drop, _line, _id, above) => ({ start: drop.at.unwrap("time"), end: drop.at.unwrap("time").addHours(1n), hall: above.get(0n) }) },
    })]),
})];

describe("a draft's rows and an edit are handed the path the canvas's row is (#1831)", () => {
    test("one entry's rows, and a window's with a draft in place, draw the path the canvas draws", () => {
        const root = draw(editable, true);
        if (root.editing.type !== "some") return assert.fail("the canvas edits");
        const wire = root.editing.value;
        const south = encodeBeast2For(Hall)(HALLS.get("south")!);
        assert.ok(sameLabels(labels(root), ["north", "north/l1", "south", "south/l1", "south/l2"]), printLabels(labels(root)));
        const canvas = labels(root).slice(2);
        const one = wire.deriveEntry("south", south).flatMap((block) => block.rows).map((r) => r.gutter.label);
        assert.ok(sameLabels(one, canvas), printLabels(one));
        const window = wire.derive(0n, 10n, new Map([["south", south]]));
        if (window.type !== "some") return assert.fail("an inline canvas's window is at hand");
        const drafted = window.value.rows.flatMap((block) => block.rows).map((r) => r.gutter.label);
        assert.ok(sameLabels(drafted, labels(root)), printLabels(drafted));
    });

    test("a dropped card's item is made with the path above its row", () => {
        const root = draw(editable, true);
        if (root.editing.type !== "some") return assert.fail("the canvas edits");
        const at = new Date("2026-07-06T06:00:00Z");
        const row = entry("lines", "south", "l1");
        const [out] = root.editing.value.write([{
            id: "south", entry: encodeBeast2For(Hall)(HALLS.get("south")!), rows: [row],
            gesture: variant("drop", { from: { library: "jobs", key: "card" }, row, at: variant("time", at), duplicate: false, id: "minted" }),
        }]);
        if (out?.type !== "some") return assert.fail("the drop writes its entry");
        const written = decodeBeast2For(Hall)(out.value);
        assert.ok(equalFor(DictType(StringType, Job))(written.lines.get("l1")!.jobs,
            new Map([["minted", { start: at, end: new Date("2026-07-06T07:00:00Z"), hall: "south" }]])));
    });
});

// ── An accessor that declares no path ────────────────────────────────────────

describe("an accessor that declares no path is handed none (#1831)", () => {
    test("one- and two-parameter accessors run as they did, and build the same page", () => {
        // The presses beneath the halls' lines, the series given; the page's IR, built with no source locations.
        const page = (presses: () => PlanSeriesValue<"time">) => withLocationCapture(false, () => East.function([], Plan.Types.Root, ($) => {
            const data = $.const(HALLS, Halls);
            return Plan.Root({
                axis, data,
                series: [Plan.series.group(Hall, {
                    key: "halls", title: "Halls", label: (_hall, id) => id,
                    children: Plan.children("lines", [Plan.series.group(Line, {
                        key: "lines", title: "Lines", label: (_line, id) => id, children: Plan.children("presses", [presses()]),
                    })]),
                })],
            });
        }).toIR());
        const one = page(() => Plan.series.span(Press, {
            key: "presses", title: "Presses", label: (press) => press.name, match: (press) => press.name.notEqual("P2"), collapsed: (press) => press.name.equal("P1"), runs: () => [],
        }));
        const two = page(() => Plan.series.span(Press, {
            key: "presses", title: "Presses", label: (press, _id) => press.name, match: (press, _id) => press.name.notEqual("P2"), collapsed: (press, _id) => press.name.equal("P1"), runs: () => [],
        }));
        assert.ok(sameBytes(encodeEastIR(one), encodeEastIR(two)), "a one- and a two-parameter accessor build the same page");
        const root = one.compile([])();
        assert.ok(sameLabels(labels(root), ["north", "l1", "P1", "south", "l1", "P1", "l2"]), printLabels(labels(root)));
        // Declaring the path is what hands it on: the page is built another way, and draws the same rows.
        const three = page(() => Plan.series.span(Press, {
            key: "presses", title: "Presses", label: (press, _id, _above) => press.name, match: (press) => press.name.notEqual("P2"), collapsed: (press) => press.name.equal("P1"), runs: () => [],
        }));
        assert.ok(!sameBytes(encodeEastIR(one), encodeEastIR(three)));
        assert.ok(equalFor(ArrayType(Plan.Types.Row))(rowsOf(three.compile([])()), rowsOf(root)));
    });
});

// ── An accessor given as an East function ───────────────────────────────────

const W28 = new Date("2026-07-06T00:00:00Z");
const PathText = ArrayType(StringType);

/**
 * The halls' lines drawn by East functions of a line's row and its key — its runs' row, its shifts' lanes, its load's
 * pin and a dropped card's job — given as they are, or through an arrow of two parameters calling each: the page's IR,
 * built with no source locations.
 */
const eastLines = (direct: boolean) => withLocationCapture(false, () => East.function([], Plan.Types.Root, ($) => {
    const data = $.const(HALLS, Halls);
    const label = East.function([Line, StringType], StringType, (_$, _line, id) => East.str`line ${id}`);
    const sub = East.function([Line, StringType], OptionType(StringType), (_$, line, _id) => some(East.print(line.presses.size())));
    const match = East.function([Line, StringType], BooleanType, (_$, _line, id) => id.notEqual("l2"));
    const collapsed = East.function([Line, StringType], BooleanType, (_$, _line, id) => id.equal("l1"));
    const runs = East.function([Line, StringType], ArrayType(Plan.Types.Run), () => []);
    const lanes = East.function([Line, StringType], ArrayType(Plan.Types.Lane), (_$, _line, id) => [Plan.lane({ key: id, label: "Shift" })]);
    const pinned = East.function([Line, StringType], BooleanType, (_$, _line, id) => id.equal("l1"));
    const create = East.function([Plan.Types.Drop, Line, StringType], Job, (_$, drop, _line, id) =>
        ({ start: drop.at.unwrap("time"), end: drop.at.unwrap("time").addHours(1n), hall: id }));
    return Plan.Root({
        axis, data, editing: {},
        series: [Plan.series.group(Hall, {
            key: "halls", title: "Halls", label: (_hall, id) => id,
            children: Plan.children("lines", [
                Plan.series.span(Line, {
                    key: "line-runs", title: "Runs",
                    label: direct ? label : (l, k) => label(l, k), sub: direct ? sub : (l, k) => sub(l, k),
                    match: direct ? match : (l, k) => match(l, k), collapsed: direct ? collapsed : (l, k) => collapsed(l, k),
                    runs: direct ? runs : (l, k) => runs(l, k),
                }),
                Plan.series.buckets(Line, { key: "line-shifts", title: "Shifts", label: (_l, id) => id, lanes: direct ? lanes : (l, k) => lanes(l, k), events: () => [] }),
                Plan.series.chart(Line, { key: "line-load", title: "Load", label: (_l, id) => id, pinned: direct ? pinned : (l, k) => pinned(l, k), layers: () => [] }),
                Plan.series.span(Line, {
                    key: "line-jobs", title: "Jobs", label: (_l, id) => id,
                    runs: Plan.items("jobs", { from: "start", to: "end" }, (_job, id) => ({ label: id, state: "confirmed" })),
                    edit: { create: direct ? create : (d, l, k) => create(d, l, k) },
                }),
            ]),
        })],
    });
}).toIR());

/**
 * The halls, their lines and their presses, each depth's functions East functions taking the path above their entry —
 * a line's runs, its shifts' lanes, its load's pin and a dropped card's job too.
 */
const pathLines = () => East.function([], Plan.Types.Root, ($) => {
    const data = $.const(HALLS, Halls);
    const hallLabel = East.function([Hall, StringType, PathText], StringType, (_$, _hall, id, above) => East.str`${East.print(above.size())}:${id}`);
    const label = East.function([Line, StringType, PathText], StringType, (_$, _line, id, above) => East.str`${above.stringJoin("/")}/${id}`);
    const match = East.function([Line, StringType, PathText], BooleanType, (_$, _line, id, above) => above.get(0n).equal("south").or(() => id.equal("l1")));
    const collapsed = East.function([Line, StringType, PathText], BooleanType, (_$, _line, _id, above) => above.get(0n).equal("south"));
    const runs = East.function([Line, StringType, PathText], ArrayType(Plan.Types.Run), (_$, _line, id, above) =>
        [Plan.run({ key: id, start: W27, end: W28, label: above.get(0n), state: variant("confirmed", null) })]);
    const lanes = East.function([Line, StringType, PathText], ArrayType(Plan.Types.Lane), (_$, _line, _id, above) => [Plan.lane({ key: above.get(0n), label: "Shift" })]);
    const pinned = East.function([Line, StringType, PathText], BooleanType, (_$, _line, _id, above) => above.get(0n).equal("north"));
    const create = East.function([Plan.Types.Drop, Line, StringType, PathText], Job, (_$, drop, _line, _id, above) =>
        ({ start: drop.at.unwrap("time"), end: drop.at.unwrap("time").addHours(1n), hall: above.get(0n) }));
    const pressLabel = East.function([Press, StringType, PathText], StringType, (_$, press, _id, above) => East.str`${above.stringJoin("/")}/${press.name}`);
    return Plan.Root({
        axis, data, editing: {},
        series: [Plan.series.group(Hall, {
            key: "halls", title: "Halls", label: hallLabel,
            children: Plan.children("lines", [
                Plan.series.group(Line, {
                    key: "line-runs", title: "Runs", label, match, collapsed,
                    children: Plan.children("presses", [Plan.series.span(Press, { key: "presses", title: "Presses", label: pressLabel, runs: () => [] })]),
                }),
                Plan.series.span(Line, { key: "line-bars", title: "Bars", label: (_l, id) => id, runs }),
                Plan.series.buckets(Line, { key: "line-shifts", title: "Shifts", label: (_l, id) => id, lanes, events: () => [] }),
                Plan.series.chart(Line, { key: "line-load", title: "Load", label: (_l, id) => id, pinned, layers: () => [] }),
                Plan.series.span(Line, {
                    key: "line-jobs", title: "Jobs", label: (_l, id) => id,
                    runs: Plan.items("jobs", { from: "start", to: "end" }, (_job, id) => ({ label: id, state: "confirmed" })), edit: { create },
                }),
            ]),
        })],
    });
}).toIR().compile([])();

/** The rows of a series, in order. */
const rowsIn = (root: Root, ...wanted: RowId[]) => rowsOf(root).filter((r) => wanted.some((id) => sameIds([r.id], [id])));

/** A drop of a card on a line's jobs row, written into its hall. */
const dropOnLine = (root: Root, hall: string, line: string) => {
    if (root.editing.type !== "some") return assert.fail("the canvas edits");
    const at = new Date("2026-07-06T06:00:00Z");
    const row = entry("line-jobs", hall, line);
    const [out] = root.editing.value.write([{
        id: hall, entry: encodeBeast2For(Hall)(HALLS.get(hall)!), rows: [row],
        gesture: variant("drop", { from: { library: "jobs", key: "card" }, row, at: variant("time", at), duplicate: false, id: "minted" }),
    }]);
    if (out?.type !== "some") return assert.fail("the drop writes its entry");
    return decodeBeast2For(Hall)(out.value).lines.get(line)!.jobs.get("minted")!.hall;
};

describe("an accessor given as an East function is called as it declares (#1831)", () => {
    test("of two parameters, it is called with the row and its key alone, as before: the bytes an arrow calling it builds", () => {
        const direct = eastLines(true);
        assert.ok(sameBytes(encodeEastIR(direct), encodeEastIR(eastLines(false))), "an East function and an arrow calling it build the same page");
        const root = direct.compile([])();
        const runs = rowsIn(root, entry("line-runs", "north", "l1"), entry("line-runs", "south", "l1"), entry("line-runs", "south", "l2"));
        assert.ok(sameIds(runs.map((r) => r.id), [entry("line-runs", "north", "l1"), entry("line-runs", "south", "l1")]));
        assert.ok(sameLabels(runs.map((r) => r.gutter.label), ["line l1", "line l1"]), printLabels(runs.map((r) => r.gutter.label)));
        assert.ok(sameSubs(runs.map((r) => r.gutter.sub), [some("2"), some("1")]));
        assert.ok(sameFlags(runs.map((r) => r.collapsed), [true, true]));
        const shifts = rowsIn(root, entry("line-shifts", "south", "l2"))[0]!.kind;
        assert.ok(shifts.type === "buckets" && sameLabels(shifts.value.lanes.map((lane) => lane.key), ["l2"]));
        assert.ok(sameFlags(rowsIn(root, entry("line-load", "south", "l1"), entry("line-load", "south", "l2")).map((r) => r.pinned), [true, false]));
        assert.ok(equalFor(StringType)(dropOnLine(root, "south", "l2"), "l2"), "a dropped card's job, made by an East function of the drop, the row and its key");
    });

    test("of three parameters, it is handed the path above its entry at every depth: its row, its tests, its elements, its lanes, its pin and a dropped card's job", () => {
        const root = pathLines();
        const lines = rowsIn(root, entry("halls", "north"), entry("line-runs", "north", "l1"), entry("presses", "north", "l1", "p1"),
            entry("halls", "south"), entry("line-runs", "south", "l1"), entry("line-runs", "south", "l2"));
        assert.ok(sameLabels(lines.map((r) => r.gutter.label), ["0:north", "north/l1", "north/l1/P1", "0:south", "south/l1", "south/l2"]),
            printLabels(lines.map((r) => r.gutter.label)));
        assert.ok(sameFlags(lines.map((r) => r.collapsed), [false, false, false, false, true, true]));
        const bars = rowsIn(root, entry("line-bars", "south", "l2"))[0]!.kind;
        assert.ok(bars.type === "span" && sameLabels(bars.value.runs.map((run) => run.label), ["south"]));
        const shifts = rowsIn(root, entry("line-shifts", "north", "l1"))[0]!.kind;
        assert.ok(shifts.type === "buckets" && sameLabels(shifts.value.lanes.map((lane) => lane.key), ["north"]));
        assert.ok(sameFlags(rowsIn(root, entry("line-load", "north", "l1"), entry("line-load", "south", "l1")).map((r) => r.pinned), [true, false]));
        assert.ok(equalFor(StringType)(dropOnLine(root, "south", "l2"), "south"), "a dropped card's job, made with the path above its row");
    });

    test("a case series' function and a kinds case's, of the row, its key and the case's value, and with the path after them", () => {
        const PressCase = Kind.cases.press;
        const root = drawMachines(() => [
            Plan.series.kinds(Machine, "kind", {
                press: false,
                crew: { title: "Crews", label: East.function([Machine, StringType, NullType, PathText], StringType, (_$, row, _k, _crew, above) => East.str`${row.name} at ${East.print(above.size())}`) },
            }),
            Plan.series.span(Machine, {
                key: "press-jobs", title: "Jobs", case: ["kind", "press"],
                label: East.function([Machine, StringType, PressCase], StringType, (_$, row, _k, press) => East.str`${row.name} · ${press.hall}`),
                sub: East.function([Machine, StringType, PressCase, PathText], OptionType(StringType), (_$, _row, _k, _press, above) => some(East.print(above.size()))),
                runs: Plan.items("jobs", { from: "start", to: "end" }, (_job, id) => ({ label: id, state: "confirmed" })),
                edit: { create: East.function([Plan.Types.Drop, Machine, StringType, PressCase, PathText], Job, (_$, drop, _row, _k, press, above) =>
                    ({ start: drop.at.unwrap("time"), end: drop.at.unwrap("time").addHours(1n), hall: East.str`${press.hall} at ${East.print(above.size())}` })) },
            }),
        ], true);
        assert.ok(sameLabels(labels(root), ["Day crew at 0", "Heidelberg 3 · North"]), printLabels(labels(root)));
        assert.ok(sameSubs(rowsIn(root, entry("press-jobs", "P03")).map((r) => r.gutter.sub), [some("0")]));
        if (root.editing.type !== "some") return assert.fail("the canvas edits");
        const at = new Date("2026-07-06T06:00:00Z");
        const row = entry("press-jobs", "P03");
        const [out] = root.editing.value.write([{
            id: "P03", entry: encodeBeast2For(Machine)(MACHINES.get("P03")!), rows: [row],
            gesture: variant("drop", { from: { library: "jobs", key: "card" }, row, at: variant("time", at), duplicate: false, id: "minted" }),
        }]);
        if (out?.type !== "some") return assert.fail("the drop writes its entry");
        assert.ok(equalFor(StringType)(decodeBeast2For(Machine)(out.value).jobs.get("minted")!.hall, "North at 0"));
    });
});

// ── A strip's cells, a group's and a resource's own row's (#1827) ─────────────

/** A strip of one cell, its label the path above the row and the row's key: what a test reads the path from. */
const pathStrip = (id: ExprType<StringType>, above: ExprType<ArrayType<StringType>>) =>
    Plan.heatCells([{ at: Plan.at.time(W27), value: some(1), label: some(East.str`${above.stringJoin("/")}/${id}`) }]);

/** The labels of the cells each row draws in its strip, in the rows' order. */
const stripLabels = (rows: readonly Row[]) => rows.map((r) => {
    if (r.kind.type !== "group" || r.kind.value.summary.type !== "cells" || r.kind.value.summary.value.type !== "heat") {
        return assert.fail("a group's row, its strip the cells it gives");
    }
    return r.kind.value.summary.value.value.cells.map((cell) => cell.label);
});
const sameStrips = equalFor(ArrayType(ArrayType(OptionType(StringType))));
const printStrips = printFor(ArrayType(ArrayType(OptionType(StringType))));

describe("a strip's cells given as a function are handed the path above the entry, a resource's own row's as a group's (#1827)", () => {
    test("a hall's strip, a group's and a resource's, at the top; each line's beneath its hall — a group's, a resource's, and an East function's", () => {
        const root = draw(() => [
            Plan.series.group(Hall, {
                key: "hall-groups", title: "Halls", label: (_hall, id) => id, summary: (_hall, id, above) => pathStrip(id, above),
                children: Plan.children("lines", [
                    Plan.series.group(Line, {
                        key: "line-groups", title: "Lines", label: (_line, id) => id, summary: (_line, id, above) => pathStrip(id, above),
                        children: Plan.children("presses", [Plan.series.span(Press, { key: "group-presses", title: "Presses", label: (press) => press.name, runs: () => [] })]),
                    }),
                    Plan.series.resources(Line, {
                        key: "line-resources", title: "Lines", label: (_line, id) => id, summary: (_line, id, above) => pathStrip(id, above),
                        children: Plan.children("presses", [Plan.series.span(Press, { key: "resource-presses", title: "Presses", label: (press) => press.name, runs: () => [] })]),
                    }),
                    Plan.series.resources(Line, {
                        key: "line-east", title: "Lines", label: (_line, id) => id,
                        summary: East.function([Line, StringType, PathText], Plan.Types.HeatCells, (_$, _line, id, above) => pathStrip(id, above)),
                        children: Plan.children("presses", [Plan.series.span(Press, { key: "east-presses", title: "Presses", label: (press) => press.name, runs: () => [] })]),
                    }),
                ]),
            }),
            Plan.series.resources(Hall, {
                key: "hall-resources", title: "Halls", label: (_hall, id) => id, summary: (_hall, id, above) => pathStrip(id, above),
                children: Plan.children("lines", [Plan.series.span(Line, { key: "line-bars", title: "Bars", label: (_line, id) => id, runs: () => [] })]),
            }),
        ]);
        const strips = (...wanted: RowId[]) => stripLabels(rowsIn(root, ...wanted));
        const at = (...labels: string[]) => labels.map((label) => [some(label)]);
        // At the top the path is empty, a group's and a resource's alike.
        const halls = strips(entry("hall-groups", "north"), entry("hall-groups", "south"), entry("hall-resources", "north"), entry("hall-resources", "south"));
        assert.ok(sameStrips(halls, at("/north", "/south", "/north", "/south")), printStrips(halls));
        // Beneath a hall, its key: two halls that number their lines alike tell them apart.
        for (const series of ["line-groups", "line-resources", "line-east"]) {
            const lines = strips(entry(series, "north", "l1"), entry(series, "south", "l1"), entry(series, "south", "l2"));
            assert.ok(sameStrips(lines, at("north/l1", "south/l1", "south/l2")), `${series}: ${printStrips(lines)}`);
        }
    });

    test("a kinds case's strip, of the row, its key and the case's value, and the path after them — beneath a site, an arrow and an East function", () => {
        const PressCase = Kind.cases.press;
        const Site = StructType({ machines: Machines });
        const Sites = DictType(StringType, Site);
        const caseStrip = (row: ExprType<typeof Machine>, id: ExprType<StringType>, press: ExprType<typeof PressCase>, above: ExprType<ArrayType<StringType>>) =>
            Plan.heatCells([{ at: Plan.at.time(W27), value: some(1), label: some(East.str`${above.stringJoin("/")}/${id}, ${row.parts.size()} part · ${press.hall}`) }]);
        const sited = (summary: "arrow" | "east") => East.function([], Plan.Types.Root, ($) => {
            const data = $.const(new Map([["west", { machines: MACHINES }]]), Sites);
            return Plan.Root({
                axis, data,
                series: [Plan.series.group(Site, {
                    key: "sites", title: "Sites", label: (_site, id) => id,
                    children: Plan.children("machines", [Plan.series.kinds(Machine, "kind", {
                        press: {
                            title: "Presses", label: (row) => row.name,
                            children: Plan.children("parts", [Plan.series.span(Part, { key: "press-parts", title: "Parts", label: (part) => part.name, runs: () => [] })]),
                            summary: summary === "arrow"
                                ? (row, id, press, above) => caseStrip(row, id, press, above)
                                : East.function([Machine, StringType, PressCase, PathText], Plan.Types.HeatCells, (_$, row, id, press, above) => caseStrip(row, id, press, above)),
                        },
                        crew: false,
                    })]),
                })],
            });
        }).toIR().compile([])();
        for (const form of ["arrow", "east"] as const) {
            const strip = stripLabels(rowsIn(sited(form), entry("press", "west", "P03")));
            assert.ok(sameStrips(strip, [[some("west/P03, 1 part · North")]]), `${form}: ${printStrips(strip)}`);
        }
    });
});

/** Never run: each line marked below must fail to compile, or the build fails on the unused directive. */
export function planAccessorPathTypeChecks(): void {
    // The path is an Array of String, after the key — and after the case's value in a series that names a case.
    Plan.series.span(Press, { key: "a", title: "A", label: (_press, _id, above) => above.get(0n), runs: () => [] });
    Plan.series.span(Machine, { key: "b", title: "B", case: ["kind", "press"], label: (_row, _key, press, above) => East.str`${press.hall} ${above.stringJoin("/")}`, runs: () => [] });
    // @ts-expect-error — the path holds the keys above as text, no field of a row
    Plan.series.span(Press, { key: "c", title: "C", label: (_press, _id, above) => above.name, runs: () => [] });
    // @ts-expect-error — a series that names no case is handed the row, its key and the path alone
    Plan.series.span(Press, { key: "d", title: "D", label: (_press, _id, _above, extra) => extra, runs: () => [] });
}
