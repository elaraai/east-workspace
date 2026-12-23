/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Calculated columns in `<Record>` (`Record.column.calculated` / `Record.calculated`):
 * - Runnable example (`recordCalculated`) evaluates cleanly via `Assert.examples`.
 * - Standalone `Record.column.calculated`, `Dict<String, Float>` expansion via
 *   `each: "shifts"`, and `Record.column.variant` containing a `calculated` case.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType,
    East,
    FloatType,
    StringType,
    StructType,
    encodeBeast2For,
    equalFor,
    none,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { Record, Sheet, SheetContextType, createSheetRootWith } from "@elaraai/e3-ui/internal";
import * as ex from "./record-calculated.examples.js";
import { CalibrationRule, EquipmentSpecRow } from "./record-calculated.examples.js";

describeEast("Record — calculated columns with Dict `each` & variant subcell", (t) => {
    Assert.examples(t, {
        recordCalculated: ex.recordCalculated,
    });
}, { platformFns: TestImpl });

type Root = ValueTypeOf<typeof Sheet.Types.Root>;
type EquipmentValue = ValueTypeOf<typeof EquipmentSpecRow>;
type WireRow = ValueTypeOf<typeof Sheet.Types.Row>;
type WireCtx = ValueTypeOf<typeof SheetContextType>;

const FloatResult = Sheet.Types.CalculatedResult(FloatType);

function makeWireCtx(rows: WireRow[], rowIndex: number): WireCtx {
    const row = rows[rowIndex]!;
    return {
        drafts: new Map(),
        rowIndex: BigInt(rowIndex),
        rowId: row.id,
        offset: 0n,
        line: none,
        row: row.cells,
        rows,
        rowsOffset: 0n,
        partial: false,
        driver: none,
        today: new Date("2026-06-01T00:00:00.000Z"),
    };
}

const SAMPLE_EQUIPMENT: EquipmentValue[] = [
    {
        code: "EQ-1",
        name: "Gantry Hoist",
        ratedPowerKw: 50,
        loadLimitKg: 907.2,
        shiftBudgets: new Map<string, number>([
            ["day", 320],
        ]),
        calibration: variant("derived", 1.25),
    },
];

const ShiftRegType = StructType({ key: StringType, label: StringType });

function buildRoot(): Root {
    return East.compile(East.function([], Sheet.Types.Root, ($) => {
        const rows = $.const(SAMPLE_EQUIPMENT, ArrayType(EquipmentSpecRow));
        const shifts = $.const([
            { key: "day", label: "Day shift" },
            { key: "night", label: "Night shift" },
        ], ArrayType(ShiftRegType));
        return createSheetRootWith(
            rows,
            {
                name: Record.column.title(EquipmentSpecRow, { header: "Equipment" }),
                ratedPowerKw: Record.column.quantity(EquipmentSpecRow, { header: "Rated power", unit: "kW" }),
                loadLimitKg: Record.column.calculated(EquipmentSpecRow, FloatType, {
                    header: "Load limit",
                    unit: "kg",
                    inputs: [
                        Record.calculated.field("grossLbs", FloatType, Record.field.number({ label: "Gross lb", min: 1 })),
                        Record.calculated.field("factor", FloatType, Record.field.number({ label: "Factor", min: 1 })),
                    ],
                    calculate: (inp) => inp.grossLbs.multiply(0.45359237).divide(inp.factor),
                }),
                shiftBudgets: Record.column.calculated(EquipmentSpecRow, FloatType, {
                    each: "shifts",
                    unit: "kWh",
                    inputs: [
                        Record.calculated.readonly("Rated power", (ctx) => ctx.row.ratedPowerKw.match(
                            { value: (_$, kw) => East.str`${kw} kW` },
                            () => "—",
                        )),
                        Record.calculated.field("hours", FloatType, Record.field.number({ label: "Hours", min: 0.5 })),
                    ],
                    calculate: (inp, ctx) => ctx.row.ratedPowerKw.match(
                        { value: (_$, kw) => East.value(Record.calculated.ok(kw.multiply(inp.hours)), FloatResult) },
                        () => East.value(Record.calculated.invalid("Missing rated power"), FloatResult),
                    ),
                }),
                calibration: Record.column.variant(EquipmentSpecRow, CalibrationRule, {
                    header: "Calibration",
                    cases: {
                        standard: { label: "Standard" },
                        manual: { label: "Manual", cell: Record.column.quantity(EquipmentSpecRow, { unit: "mm" }) },
                        derived: {
                            label: "Derived",
                            cell: Record.column.calculated(EquipmentSpecRow, FloatType, {
                                unit: "mm",
                                inputs: [
                                    Record.calculated.field("baseMm", FloatType),
                                    Record.calculated.field("offsetMm", FloatType),
                                ],
                                calculate: (inp) => inp.baseMm.add(inp.offsetMm),
                            }),
                        },
                        banded: { label: "Banded", default: { lower: 0.5, upper: 1.5 } },
                    },
                }),
            },
            {
                id: "code",
                registers: {
                    shifts: Record.register.members(shifts, { kind: "entity", key: (s) => s.key, label: (s) => s.label }),
                },
            },
            { recordKinds: true },
        );
    }), [])();
}

describe("Record.column.calculated — standalone, Dict `each` & variant subcell", () => {
    const root = buildRoot();

    test("expands Dict `each` calculated column per shift register member and evaluates row context", () => {
        const shiftCols = root.columns.filter((c) => c.key.startsWith("shiftBudgets:"));
        assert.deepEqual(shiftCols.map((c) => c.key), ["shiftBudgets:day", "shiftBudgets:night"]);
        for (const col of shiftCols) {
            assert.equal(col.kind.type, "calculated");
            assert.equal(col.from.type, "some");
            assert.equal(col.from.value.clears, true);
        }

        assert.equal(root.rows.type, "inline");
        const ctx = makeWireCtx(root.rows.value, 0);
        const dayCol = shiftCols[0]!;
        assert.equal(dayCol.kind.type, "calculated");
        const enc = encodeBeast2For(StructType({ hours: FloatType }));
        const res = dayCol.kind.value.calculate(enc({ hours: 8 }), ctx);
        assert.equal(res.type, "ok");
        assert.equal(res.value.type, "Float");
        assert.equal(res.value.value, 400);
    });

    test("supports Record.column.calculated as a Record.column.variant case", () => {
        const calCol = root.columns.find((c) => equalFor(StringType)(c.key, "calibration"));
        assert.ok(calCol !== undefined && calCol.kind.type === "variant");
        const derived = calCol.kind.value.cases.find((c) => equalFor(StringType)(c.case, "derived"));
        assert.ok(derived !== undefined && derived.subcell.type === "calculated");

        assert.equal(root.rows.type, "inline");
        const ctx = makeWireCtx(root.rows.value, 0);
        const enc = encodeBeast2For(StructType({ baseMm: FloatType, offsetMm: FloatType }));
        const res = derived.subcell.value.calculate(enc({ baseMm: 1.1, offsetMm: 0.25 }), ctx);
        assert.equal(res.type, "ok");
        assert.equal(res.value.type, "Float");
        assert.ok(Math.abs(res.value.value - 1.35) < 1e-6);
    });
});
