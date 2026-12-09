/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Record's cycle whose value is optional (east-workspace#1844): the example
 * (`recordCycleOptional`), and what a wire column says of whether a clear
 * empties its cell — which the grid steps a cycle by. A column over a field
 * carries the field's own type: an Option of the register's key type where
 * the value is optional. A column from data says it in `from.clears`: a
 * Dict's entry is removed. A cycle over a variant's steps sits on the variant
 * itself, and one of two bare cases named none and some is, by East's type
 * equality, an Option of Null: the one Option a cycle's cell is never emptied
 * over, since it always holds one of the two.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ArrayType, DictType, East, NullType, OptionType, StringType, StructType, VariantType, equalFor, isTypeEqual, none, printFor, some, toEastTypeValue, variant, type ValueTypeOf } from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { Record, Sheet, createSheetRootWith } from "@elaraai/e3-ui/internal";
import * as ex from "./record-cycle.examples.js";

describeEast("Record — a cycle whose value is optional (east-workspace#1844)", test => {
    Assert.examples(test, { recordCycleOptional: ex.recordCycleOptional });
}, { platformFns: TestImpl });

type Root = ValueTypeOf<typeof Sheet.Types.Root>;
const ColumnType = Sheet.Types.Root.fields.columns.value;
const DataType = ColumnType.fields.dataType;
const From = ColumnType.fields.from;

/** A crew and a finding, as a register lists them. */
const Named = StructType({ key: StringType, name: StringType });
const CREWS: ValueTypeOf<typeof Named>[] = [{ key: "amber", name: "Amber" }, { key: "blue", name: "Blue" }];
const FINDINGS: ValueTypeOf<typeof Named>[] = [{ key: "clear", name: "Clear" }, { key: "stop", name: "Stop" }];
const Checks = DictType(StringType, ex.Check);
const CHECKS: ValueTypeOf<typeof Checks> = new Map([["blanket", { name: "Blanket" }], ["ink", { name: "Ink" }]]);

/** The presses, each row its id beside the example's fields. */
const PressRow = StructType({ id: StringType, ...ex.Press.fields });
const PRESSES: ValueTypeOf<typeof PressRow>[] = [
    { id: "P-01", name: "Press 1", crew: some("amber"), stock: "coated", checks: new Map([["blanket", "clear"]]) },
    { id: "P-02", name: "Press 2", crew: none, stock: "board", checks: new Map() },
];
const PRESS_COLUMNS = {
    name:   Record.column.title(PressRow, { header: "Press" }),
    crew:   Record.column.cycle(PressRow, "crews", { header: "Crew" }),
    stock:  Record.column.cycle(PressRow, "stocks", { header: "Stock" }),
    checks: Record.column.cycle(PressRow, "findings", { each: "checks" }),
};
const PRESS_OPTIONS = {
    id: "id" as const,
    registers: {
        crews: Record.register.members(East.value(CREWS, ArrayType(Named)), { kind: "crew", key: (c) => c.key, label: (c) => c.name }),
        stocks: Record.register.members(East.value(["coated", "board"], ArrayType(StringType)), { kind: "stock", key: (s) => s, label: (s) => s }),
        checks: Record.register.members(East.value(CHECKS, Checks), { kind: "check", key: (_check, code) => code, label: (check) => check.name }),
        findings: Record.register.members(East.value(FINDINGS, ArrayType(Named)), { kind: "finding", key: (f) => f.key, label: (f) => f.name }),
    },
};
const PRESSES_ROOT: Root = East.compile(East.function([], Sheet.Types.Root, ($) => {
    const rows = $.const(PRESSES, ArrayType(PressRow));
    return createSheetRootWith(rows, PRESS_COLUMNS, PRESS_OPTIONS, { recordKinds: true });
}), [])();

/** A proof's cover, two bare cases named as an Option's are: East tells the two types apart by nothing. */
const Cover = VariantType({ none: NullType, some: NullType });
const Proof = StructType({ id: StringType, cover: Cover });
const PROOFS: ValueTypeOf<typeof Proof>[] = [{ id: "F-1", cover: some(null) }];
const PROOF_COLUMNS = {
    cover: Record.column.cycle(Proof, Cover, { header: "Cover", steps: [{ case: "none", label: "No cover" }, { case: "some", label: "Covered" }] }),
};

describe("whether a clear empties a cycle's cell, as its wire column says it", () => {
    const column = (root: Root, key: string) => root.columns.find((c) => equalFor(StringType)(c.key, key)) ?? assert.fail(`no column ${key}`);

    test("a cycle over a field carries the field's own type: an Option of the register's key where the value is optional", () => {
        const crew = column(PRESSES_ROOT, "crew");
        assert.ok(equalFor(DataType)(crew.dataType, toEastTypeValue(OptionType(StringType))), printFor(DataType)(crew.dataType));
        assert.ok(equalFor(From)(crew.from, none), printFor(From)(crew.from));
        const stock = column(PRESSES_ROOT, "stock");
        assert.ok(equalFor(DataType)(stock.dataType, toEastTypeValue(StringType)), printFor(DataType)(stock.dataType));
        assert.ok(equalFor(From)(stock.from, none), printFor(From)(stock.from));
    });

    test("a cycle from data over a Dict's entries says a clear writes none: the entry is removed", () => {
        for (const member of ["blanket", "ink"]) {
            const check = column(PRESSES_ROOT, `checks:${member}`);
            assert.ok(equalFor(From)(check.from, some({ column: "checks", field: "checks", member, clears: true })), printFor(From)(check.from));
        }
    });

    test("a cycle over a variant of two bare cases named none and some sits on the variant itself, by type an Option of Null; its cell holds one of the two", () => {
        const root: Root = East.compile(East.function([], Sheet.Types.Root, ($) => {
            const rows = $.const(PROOFS, ArrayType(Proof));
            return createSheetRootWith(rows, PROOF_COLUMNS, { id: "id" }, { recordKinds: true });
        }), [])();
        const cover = column(root, "cover");
        assert.ok(equalFor(DataType)(cover.dataType, toEastTypeValue(Cover)), printFor(DataType)(cover.dataType));
        assert.ok(equalFor(From)(cover.from, none), printFor(From)(cover.from));
        assert.ok(isTypeEqual(Cover, OptionType(NullType)), "the variant is an Option of Null by East's type equality");
        if (root.rows.type !== "inline") assert.fail(`expected inline rows, got ${root.rows.type}`);
        const cell = root.rows.value[0]?.cells.get("cover");
        assert.ok(cell !== undefined && equalFor(Sheet.Types.Cell)(cell, variant("String", "some")), cell === undefined ? "no cell" : printFor(Sheet.Types.Cell)(cell));
    });
});
