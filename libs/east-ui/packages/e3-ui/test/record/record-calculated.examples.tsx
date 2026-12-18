/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * Calculated input columns in `<Record>` (`Record.column.calculated`):
 * - `loadLimitKg`: standalone calculated column converting imperial pounds +
 *   safety factor into rated metric kilograms.
 * - `shiftBudgets`: `Dict<String, Float>` expanded via `each: "shifts"` where
 *   each shift cell opens a calculator deriving kWh budget from shift hours,
 *   load factor %, and the row's live `ratedPowerKw`.
 * - `calibration`: `Record.column.variant` combining `NullType`, scalar
 *   `quantity`, a `Record.column.calculated` case (`derived`), and a
 *   `StructType` case (`banded`).
 */

import {
    ArrayType,
    DictType,
    East,
    FloatType,
    NullType,
    StringType,
    StructType,
    VariantType,
    example,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Box, Format, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Record, Sheet } from "@elaraai/e3-ui";

export const CalibrationBand = StructType({
    lower: FloatType,
    upper: FloatType,
});

export const CalibrationRule = VariantType({
    standard: NullType,
    manual: FloatType,
    derived: FloatType,
    banded: CalibrationBand,
});

export const EquipmentSpecRow = StructType({
    code: StringType,
    name: StringType,
    ratedPowerKw: FloatType,
    loadLimitKg: FloatType,
    shiftBudgets: DictType(StringType, FloatType),
    calibration: CalibrationRule,
});

type EquipmentSpecValue = ValueTypeOf<typeof EquipmentSpecRow>;

const INITIAL_SPECS = new Map<string, EquipmentSpecValue>([
    [
        "EQ-01",
        {
            code: "EQ-01",
            name: "Gantry Hoist A",
            ratedPowerKw: 45,
            loadLimitKg: 907.2,
            shiftBudgets: new Map<string, number>([
                ["day", 288],
                ["night", 216],
            ]),
            calibration: variant("derived", 1.25),
        },
    ],
    [
        "EQ-02",
        {
            code: "EQ-02",
            name: "CNC Mill M4",
            ratedPowerKw: 62,
            loadLimitKg: 453.6,
            shiftBudgets: new Map<string, number>([
                ["day", 421.6],
            ]),
            calibration: variant("manual", 0.8),
        },
    ],
    [
        "EQ-03",
        {
            code: "EQ-03",
            name: "Hydraulic Press P2",
            ratedPowerKw: 88,
            loadLimitKg: 1360.8,
            shiftBudgets: new Map<string, number>([
                ["day", 563.2],
                ["night", 422.4],
            ]),
            calibration: variant("banded", { lower: 0.9, upper: 1.4 }),
        },
    ],
    [
        "EQ-04",
        {
            code: "EQ-04",
            name: "Pallet Conveyor C7",
            ratedPowerKw: 18,
            loadLimitKg: 272.2,
            shiftBudgets: new Map<string, number>([
                ["day", 115.2],
            ]),
            calibration: variant("standard", null),
        },
    ],
]);

export const recordCalculatedSpecs = e3.record("record_calculated_specs", DictType(StringType, EquipmentSpecRow), {
    initial: INITIAL_SPECS,
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

const FloatResult = Sheet.Types.CalculatedResult(FloatType);

export const recordCalculated = example({
    keywords: [
        "Record",
        "Record.column.calculated",
        "Record.calculated",
        "calculated",
        "DictType",
        "each",
        "Record.column.variant",
        "popover",
        "inspector",
    ],
    description:
        "Calculated columns in a Record (`Record.column.calculated`): `loadLimitKg` derives metric rated load from pounds and safety factor; `shiftBudgets` expands a `Dict<String, Float>` via `each: \"shifts\"` into calculated energy budgets reading the row's `ratedPowerKw`; and `calibration` includes a `calculated` case inside `Record.column.variant` alongside scalar and struct cases.",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const specs = $.let(Record.bind(recordCalculatedSpecs));
            const ShiftReg = StructType({ key: StringType, label: StringType });
            const shifts = $.let(
                [
                    { key: "day", label: "Day shift" },
                    { key: "night", label: "Night shift" },
                ],
                ArrayType(ShiftReg),
            );
            return (
                <Box height="460px">
                    <Record
                        record={specs}
                        title="Equipment specifications"
                        noun={{ singular: "asset", plural: "assets" }}
                        edits={{ insertRows: false }}
                        inspector={true}
                        registers={{
                            shifts: Record.register.members(shifts, {
                                kind: "entity",
                                key: (s) => s.key,
                                label: (s) => s.label,
                            }),
                        }}
                        columns={{
                            name: Record.column.title(EquipmentSpecRow, { header: "Equipment", width: "172px" }),
                            ratedPowerKw: Record.column.quantity(EquipmentSpecRow, {
                                header: "Rated power",
                                unit: "kW",
                                width: "112px",
                                format: Format.Number({ maximumFractionDigits: 1n }),
                            }),
                            loadLimitKg: Record.column.calculated(EquipmentSpecRow, FloatType, {
                                header: "Load limit",
                                unit: "kg",
                                width: "132px",
                                format: Format.Number({ minimumFractionDigits: 1n, maximumFractionDigits: 1n }),
                                outputLabel: "Safe working load",
                                actionLabel: "Apply load",
                                override: true,
                                inputs: [
                                    Record.calculated.note("Convert gross capacity in pounds and divide by safety factor."),
                                    Record.calculated.field("grossLbs", FloatType, Record.field.number({ label: "Gross capacity", unit: "lb", min: 1 })),
                                    Record.calculated.field("safetyFactor", FloatType, Record.field.number({ label: "Safety factor", min: 1, max: 10 })),
                                ],
                                calculate: (inp) => {
                                    const kg = inp.grossLbs.multiply(0.45359237).divide(inp.safetyFactor);
                                    const rounded = East.Float.roundHalf(kg.multiply(10.0)).toFloat().divide(10.0);
                                    return East.lessEqual(inp.safetyFactor, 0.0).ifElse(
                                        () => East.value(Record.calculated.invalid("Safety factor must be positive."), FloatResult),
                                        () => East.value(Record.calculated.ok(rounded), FloatResult),
                                    );
                                },
                            }),
                            shiftBudgets: Record.column.calculated(EquipmentSpecRow, FloatType, {
                                each: "shifts",
                                unit: "kWh",
                                width: "132px",
                                format: Format.Number({ minimumFractionDigits: 1n, maximumFractionDigits: 1n }),
                                outputLabel: "Energy budget",
                                actionLabel: "Apply kWh",
                                override: true,
                                inputs: [
                                    Record.calculated.readonly("Rated power", (ctx) => ctx.row.ratedPowerKw.match(
                                        { value: (_$2, kw) => East.str`${kw} kW` },
                                        () => "—",
                                    )),
                                    Record.calculated.field("hours", FloatType, Record.field.number({ label: "Run hours", unit: "h", min: 0.5, max: 24 })),
                                    Record.calculated.field("loadPct", FloatType, Record.field.number({ label: "Average load", unit: "%", min: 1, max: 100 })),
                                ],
                                calculate: (inp, ctx) => ctx.row.ratedPowerKw.match(
                                    {
                                        value: (_$2, kw) => {
                                            const kwh = kw.multiply(inp.hours).multiply(inp.loadPct.divide(100.0));
                                            return East.value(
                                                Record.calculated.ok(East.Float.roundHalf(kwh.multiply(10.0)).toFloat().divide(10.0)),
                                                FloatResult,
                                            );
                                        },
                                    },
                                    () => East.value(Record.calculated.invalid("Set Rated power on this row first."), FloatResult),
                                ),
                            }),
                            calibration: Record.column.variant(EquipmentSpecRow, CalibrationRule, {
                                header: "Calibration",
                                width: "228px",
                                cases: {
                                    standard: { label: "Standard", short: "Std", tone: "neutral" },
                                    manual: {
                                        label: "Manual",
                                        short: "Man",
                                        tone: "info",
                                        cell: Record.column.quantity(EquipmentSpecRow, { unit: "mm" }),
                                        default: 1.0,
                                    },
                                    derived: {
                                        label: "Derived",
                                        short: "Calc",
                                        tone: "success",
                                        cell: Record.column.calculated(EquipmentSpecRow, FloatType, {
                                            unit: "mm",
                                            format: Format.Number({ minimumFractionDigits: 2n, maximumFractionDigits: 2n }),
                                            outputLabel: "Tolerance offset",
                                            actionLabel: "Apply offset",
                                            inputs: [
                                                Record.calculated.note("Compute tolerance from baseline reading and thermal expansion allowance."),
                                                Record.calculated.field("measuredMm", FloatType, Record.field.number({ label: "Measured offset", unit: "mm", min: 0 })),
                                                Record.calculated.field("tempDeltaC", FloatType, Record.field.number({ label: "Temp delta", unit: "°C" })),
                                            ],
                                            calculate: (inp) => {
                                                const adjusted = inp.measuredMm.add(inp.tempDeltaC.multiply(0.015));
                                                const rounded = East.Float.roundHalf(adjusted.multiply(100.0)).toFloat().divide(100.0);
                                                return East.less(rounded, 0.0).ifElse(
                                                    () => East.value(Record.calculated.invalid("Resulting offset cannot be negative."), FloatResult),
                                                    () => East.value(Record.calculated.ok(rounded), FloatResult),
                                                );
                                            },
                                        }),
                                    },
                                    banded: {
                                        label: "Banded",
                                        short: "Band",
                                        tone: "warning",
                                        default: { lower: 0.8, upper: 1.2 },
                                        summary: (b) => East.str`${b.lower}–${b.upper} mm`,
                                        fields: {
                                            lower: Record.field.number({ label: "Lower bound", unit: "mm", min: 0 }),
                                            upper: Record.field.number({ label: "Upper bound", unit: "mm", min: 0 }),
                                        },
                                    },
                                },
                            }),
                        }}
                        columnGroups={[
                            { label: "Specifications", columnKeys: ["ratedPowerKw", "loadLimitKg"] },
                            { label: "Rules", columnKeys: ["calibration"] },
                        ]}
                        name="recordCalculated"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
