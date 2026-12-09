/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A quantity column from data printing a unit per member (east-workspace#1844):
 * the jobs (`recordMemberUnits`) evaluate, read the jobs and the materials from
 * e3 and commit to the jobs; each wire column's quantity carries its own unit —
 * over a register the one its member carries, none where it carries none, a
 * key met twice standing for its first member, unit and all, within a register
 * and across `Record.register.concat`; over a struct's fields a unit for each,
 * keyed as `each` is, a field left out printing none; and a column's own unit,
 * one String, every column's, over a register standing over its members'. The
 * units are read from the register's rows as the page runs. A register given
 * no `unit` carries none, and builds as it did. And the refusals.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ArrayType, DictType, East, FloatType, IntegerType, OptionType, StringType, StructType, equalFor, none, printFor, some, type ValueTypeOf } from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { Data, Record, RecordPayloadType, Sheet, createSheetBuild, createSheetRootWith, deriveManifest } from "@elaraai/e3-ui/internal";
import { refusingPlatform } from "../refusing-platform.js";
import * as ex from "./record-member-units.examples.js";

describeEast("Record — a quantity column from data printing a unit per member (east-workspace#1844)", test => {
    Assert.examples(test, { recordMemberUnits: ex.recordMemberUnits });
}, { platformFns: TestImpl });

type Root = ValueTypeOf<typeof Sheet.Types.Root>;
const Unit = OptionType(StringType);
type UnitValue = ValueTypeOf<typeof Unit>;
const Keys = ArrayType(StringType);

/** Each quantity column's unit, by the column's key, in the columns' order. */
function unitsOf(root: Root): [string, UnitValue][] {
    return root.columns.flatMap((column): [string, UnitValue][] => (column.kind.type === "quantity" ? [[column.key, column.kind.value.unit]] : []));
}

/** The quantity columns a root holds are these, in this order, each with the unit given. */
function assertUnits(root: Root, expected: [string, UnitValue][], what = "the columns"): void {
    const units = unitsOf(root);
    const keys = units.map(([key]) => key);
    assert.ok(equalFor(Keys)(keys, expected.map(([key]) => key)), `${what}: ${printFor(Keys)(keys)}`);
    for (const [at, [key, unit]] of units.entries()) {
        assert.ok(equalFor(Unit)(unit, expected[at]![1]), `${what}, ${key}: ${printFor(Unit)(unit)}`);
    }
}

// ── The example ──

describe("the example", () => {
    test("reads its jobs and its materials from e3, and declares the one record its Saves commit to", () => {
        const manifest = deriveManifest(ex.recordMemberUnits.fn);
        assert.deepEqual(manifest.paths.map(pathToString).sort(), [ex.recordMemberUnitsJobs, ex.recordMemberUnitsMaterials].map((record) => pathToString(record.path)).sort());
        assert.deepEqual([...new Set(manifest.records)], [ex.recordMemberUnitsJobs.name]);
    });

    test("each material's column prints the unit its material carries — the plates, which carry none, none — and each field of the run its own", () => {
        const Materials = DictType(StringType, ex.Material);
        const materials = East.value(new Map([
            ["M-01", { name: "Cyan ink", unit: some("kg") }], ["M-02", { name: "Paper 130gsm", unit: some("sheets") }],
            ["M-03", { name: "Gold foil", unit: some("m") }], ["M-04", { name: "Plates", unit: none }],
        ]), Materials);
        // The jobs' root as the example's Record builds it, over a window: built without reading the record.
        const root: Root = East.compile(East.function([], RecordPayloadType, () => Record.Payload({
            record: Record.bind(ex.recordMemberUnitsJobs), window: Data.bindPaged(ex.recordMemberUnitsJobs), edits: { insertRows: false },
            registers: { materials: Record.register.members(materials, { kind: "material", key: (_m, code) => code, label: (m) => m.name, unit: (m) => m.unit }) },
            columns: {
                name: Record.column.title(ex.Job, { header: "Job" }),
                used: Record.column.quantity(ex.Job, { each: "materials" }),
                run: Record.column.quantity(ex.Job, {
                    each: { makeready: "Make-ready", running: "Running", waste: "Waste" },
                    unit: { makeready: "h", running: "h", waste: "sheets" },
                }),
            },
        })), refusingPlatform)().sheet;
        assertUnits(root, [
            ["used:M-01", some("kg")], ["used:M-02", some("sheets")], ["used:M-03", some("m")], ["used:M-04", none],
            ["run:makeready", some("h")], ["run:running", some("h")], ["run:waste", some("sheets")],
        ]);
    });
});

// ── Over a register: the unit each member carries ──

/** A material, keyed by a field of its own: an Array register's rows. */
const Stock = StructType({ code: StringType, name: StringType, unit: OptionType(StringType) });
type StockValue = ValueTypeOf<typeof Stock>;
const stock = (code: string, unit: UnitValue): StockValue => ({ code, name: code, unit });
/** A job: what it used of each material, by its code, and its run. */
const Row = StructType({ id: StringType, used: DictType(StringType, FloatType), run: ex.Run });
const ROWS = East.value([{ id: "J-1", used: new Map([["a", 2.0]]), run: { makeready: some(1.0), running: none, waste: none } }], ArrayType(Row));
/** An Array register of materials, each carrying its unit — or, given no `unit`, none. */
const stockRegister = (rows: StockValue[], withUnit = true) => {
    const data = East.value(rows, ArrayType(Stock));
    return withUnit
        ? Record.register.members(data, { kind: "material", key: (s) => s.code, label: (s) => s.name, unit: (s) => s.unit })
        : Record.register.members(data, { kind: "material", key: (s) => s.code, label: (s) => s.name });
};
const rootOf = (columns: object, registers: object): Root =>
    East.compile(East.function([], Sheet.Types.Root, () => createSheetRootWith(ROWS, columns as never, { id: "id", registers } as never, { recordKinds: true })), [])();
const MATERIALS = [stock("a", some("kg")), stock("b", some("sheets")), stock("c", none)];

describe("over a register, each column prints the unit its member carries", () => {
    test("a member carrying none prints none", () => {
        assertUnits(rootOf({ used: Record.column.quantity(Row, { each: "materials" }) }, { materials: stockRegister(MATERIALS) }),
            [["used:a", some("kg")], ["used:b", some("sheets")], ["used:c", none]]);
    });

    test("the column's own unit, one String, stands over every member's — and over a register given none, is every column's, as it was", () => {
        const dollars = { used: Record.column.quantity(Row, { each: "materials", unit: "$" }) };
        for (const [what, register] of [["members carrying units", stockRegister(MATERIALS)], ["members given none", stockRegister(MATERIALS, false)]] as const) {
            assertUnits(rootOf(dollars, { materials: register }), [["used:a", some("$")], ["used:b", some("$")], ["used:c", some("$")]], what);
        }
    });

    test("a register given no `unit` carries none, and its columns print none", () => {
        const register = stockRegister(MATERIALS, false);
        assert.equal(register.units, undefined);
        assertUnits(rootOf({ used: Record.column.quantity(Row, { each: "materials" }) }, { materials: register }),
            [["used:a", none], ["used:b", none], ["used:c", none]]);
    });

    test("a key met twice stands for its first member, unit and all — whether the first carries one or not", () => {
        const twice = stockRegister([stock("a", none), stock("b", some("m")), stock("a", some("kg")), stock("b", some("L"))]);
        assertUnits(rootOf({ used: Record.column.quantity(Row, { each: "materials" }) }, { materials: twice }), [["used:a", none], ["used:b", some("m")]]);
    });

    test("joined with `Record.register.concat`, a key stands for its first member across the parts — a part given no `unit` claiming its keys all the same", () => {
        const joined = Record.register.concat([
            stockRegister([stock("a", none)], false),
            stockRegister([stock("a", some("kg")), stock("c", some("m"))]),
            stockRegister([stock("b", some("L")), stock("c", some("sheets"))]),
        ]);
        assertUnits(rootOf({ used: Record.column.quantity(Row, { each: "materials" }) }, { materials: joined }),
            [["used:a", none], ["used:c", some("m")], ["used:b", some("L")]]);
        // Parts none of which carries a unit join to a register carrying none.
        assert.equal(Record.register.concat([stockRegister(MATERIALS, false), stockRegister([stock("d", none)], false)]).units, undefined);
    });

    test("over a register keyed by another type than String, each member's unit is found by its key, as its column is keyed by it", () => {
        const Bins = DictType(IntegerType, Stock);
        const bins = Record.register.members(East.value(new Map([[1n, stock("a", some("kg"))], [2n, stock("b", none)], [10n, stock("c", some("m"))]]), Bins), {
            kind: "bin", key: (_s, bin) => bin, label: (s) => s.name, unit: (s) => s.unit,
        });
        const Binned = StructType({ id: StringType, used: DictType(IntegerType, FloatType) });
        const rows = East.value([{ id: "J-1", used: new Map([[1n, 2.0]]) }], ArrayType(Binned));
        const root: Root = East.compile(East.function([], Sheet.Types.Root, () => createSheetRootWith(rows,
            { used: Record.column.quantity(Binned, { each: "bins" }) } as never, { id: "id", registers: { bins } } as never, { recordKinds: true })), [])();
        assertUnits(root, [["used:1", some("kg")], ["used:2", none], ["used:10", some("m")]]);
    });

    test("with `groups`, each column carries its member's unit wherever its group puts it", () => {
        const Family = StructType({ code: StringType, name: StringType, family: OptionType(StringType), unit: OptionType(StringType) });
        const materials = Record.register.members(East.value([
            { code: "a", name: "Cyan ink", family: some("inks"), unit: some("kg") },
            { code: "b", name: "Paper", family: some("stock"), unit: some("sheets") },
            { code: "c", name: "Black ink", family: some("inks"), unit: some("g") },
        ], ArrayType(Family)), { kind: "material", key: (m) => m.code, label: (m) => m.name, parent: (m) => m.family, unit: (m) => m.unit });
        const families = Record.register.members(East.value([{ code: "inks", name: "Inks" }, { code: "stock", name: "Stock" }], ArrayType(StructType({ code: StringType, name: StringType }))),
            { kind: "family", key: (f) => f.code, label: (f) => f.name });
        assertUnits(rootOf({ used: Record.column.quantity(Row, { each: "materials", groups: "families" }) }, { materials, families }),
            [["used:a", some("kg")], ["used:c", some("g")], ["used:b", some("sheets")]]);
    });

    test("the units are read from the register's rows as the page runs: a material measured another way prints its new unit", () => {
        const Stocks = ArrayType(Stock);
        const build = East.compile(East.function([Stocks], Sheet.Types.Root, (_$, rows) => createSheetRootWith(ROWS,
            { used: Record.column.quantity(Row, { each: "materials" }) } as never,
            { id: "id", registers: { materials: Record.register.members(rows, { kind: "material", key: (s) => s.code, label: (s) => s.name, unit: (s) => s.unit }) } } as never,
            { recordKinds: true })), []);
        assertUnits(build(MATERIALS), [["used:a", some("kg")], ["used:b", some("sheets")], ["used:c", none]], "as read first");
        assertUnits(build([stock("a", some("g")), stock("b", some("sheets")), stock("c", some("pcs"))]), [["used:a", some("g")], ["used:b", some("sheets")], ["used:c", some("pcs")]], "as read again");
    });

    test("a sheet built in no block of its own reads them where its columns are made", () => {
        const columns = { used: Record.column.quantity(Row, { each: "materials" }) };
        const root: Root = East.compile(East.function([], Sheet.Types.Root, () =>
            createSheetBuild(ROWS, columns as never, { id: "id", registers: { materials: stockRegister(MATERIALS) } } as never, { recordKinds: true }).root), [])();
        assertUnits(root, [["used:a", some("kg")], ["used:b", some("sheets")], ["used:c", none]]);
    });

    test("a column of another kind over the register prints no unit, whatever its members carry", () => {
        const Counted = StructType({ id: StringType, used: DictType(StringType, IntegerType) });
        const rows = East.value([{ id: "J-1", used: new Map([["a", 2n]]) }], ArrayType(Counted));
        const root: Root = East.compile(East.function([], Sheet.Types.Root, () => createSheetRootWith(rows,
            { used: Record.column.integer(Counted, { each: "materials" }) } as never, { id: "id", registers: { materials: stockRegister(MATERIALS) } } as never, { recordKinds: true })), [])();
        assertUnits(root, []);
        const kinds = root.columns.map((column) => column.kind.type);
        assert.ok(equalFor(Keys)(kinds, ["integer", "integer", "integer"]), printFor(Keys)(kinds));
    });
});

// ── Over a struct's fields: a unit for each ──

const EACH = { makeready: "Make-ready", running: "Running", waste: "Waste" };
const runRoot = (config: object): Root => rootOf({ run: Record.column.quantity(Row, { each: EACH, ...config } as never) }, {});

describe("over a struct's fields, each column prints its field's unit", () => {
    test("a unit for each field, keyed as `each` is: each column its own, a field left out none", () => {
        assertUnits(runRoot({ unit: { makeready: "h", running: "h", waste: "sheets" } }), [["run:makeready", some("h")], ["run:running", some("h")], ["run:waste", some("sheets")]]);
        assertUnits(runRoot({ unit: { waste: "sheets" } }), [["run:makeready", none], ["run:running", none], ["run:waste", some("sheets")]]);
    });

    test("one String is every column's, and none prints none, as they were", () => {
        assertUnits(runRoot({ unit: "h" }), [["run:makeready", some("h")], ["run:running", some("h")], ["run:waste", some("h")]]);
        assertUnits(runRoot({}), [["run:makeready", none], ["run:running", none], ["run:waste", none]]);
    });

    test("a field's unit may be an expression", () => {
        const hours = East.value("hrs", StringType);
        assertUnits(runRoot({ unit: { makeready: hours, running: hours } }), [["run:makeready", some("hrs")], ["run:running", some("hrs")], ["run:waste", none]]);
    });
});

// ── The refusals ──

describe("a unit per member refused", () => {
    test("a unit for each field over a register: its members carry their own", () => {
        assert.throws(() => rootOf({ used: Record.column.quantity(Row, { each: "materials", unit: { a: "kg" } }) }, { materials: stockRegister(MATERIALS) }),
            /^Error: Sheet: column "used" makes a column for each member of "materials" and has a `unit` for each field, which a column over a struct's fields takes — give it one unit for every column, a String, or leave `unit` out for each column to print the unit its member carries \(`unit` on Record\.register\.members\)$/);
    });

    test("a unit for each field on a column that is no column from data", () => {
        const Weighed = StructType({ id: StringType, weight: FloatType });
        const rows = East.value([{ id: "J-1", weight: 2.0 }], ArrayType(Weighed));
        assert.throws(() => createSheetRootWith(rows, { weight: Record.column.quantity(Weighed, { unit: { weight: "kg" } } as never) } as never, { id: "id" } as never, { recordKinds: true }),
            /^Error: Sheet: column "weight" has a `unit` for each field, which a column from data over a struct's fields takes — give it one unit for every row, a String, or `each` naming the struct's fields$/);
    });

    test("a unit for a field `each` makes no column of", () => {
        assert.throws(() => runRoot({ unit: { makeready: "h", setup: "h" } }),
            /^Error: Sheet: column "run" has a unit for "setup", which `each` makes no column of \(makeready, running, waste\) — a unit for each field is keyed as `each` is$/);
    });
});
