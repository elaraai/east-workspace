/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Calculated input columns (`Sheet.column.calculated` / `Sheet.calculated`):
 * - Runnable example (`sheetCalculated`) evaluates cleanly via `Assert.examples`.
 * - Wire kind shape (`SheetCalculatedKindType`): synthesized input struct,
 *   ordered items (field / note / readonly), `calculate` (1-arg & 2-arg
 *   `East.function`, TS lambda, direct `V`, `Option<V>`, `CalculatedResult<V>`),
 *   `initial` (static, 1-arg, 2-arg), `evaluateContext`, and `print`.
 * - Variant integration (`Sheet.column.variant` with a `calculated` case).
 * - Draft bridge round-trip for required `V` and `Option<V>` calculated fields.
 * - Every build-time refusal (naming the column).
 * - Compile-time `@ts-expect-error` type-safety checks.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType,
    BooleanType,
    DateTimeType,
    East,
    FloatType,
    IntegerType,
    OptionType,
    StringType,
    StructType,
    decodeBeast2For,
    encodeBeast2For,
    equalFor,
    none,
    printFor,
    some,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { Sheet, SheetContextType, createSheetRootWith } from "@elaraai/e3-ui/internal";
import * as ex from "./sheet-calculated.examples.js";
import { PricingMode, WorkOrderLine, imperialToMeters } from "./sheet-calculated.examples.js";

describeEast("Sheet — calculated columns (`Sheet.column.calculated`)", (t) => {
    Assert.examples(t, {
        sheetCalculated: ex.sheetCalculated,
    });
}, { platformFns: TestImpl });

type Root = ValueTypeOf<typeof Sheet.Types.Root>;
type WorkOrderValue = ValueTypeOf<typeof WorkOrderLine>;
type WireRow = ValueTypeOf<typeof Sheet.Types.Row>;
type WireCtx = ValueTypeOf<typeof SheetContextType>;

const sameCell = equalFor(Sheet.Types.Cell);
const printCell = printFor(Sheet.Types.Cell);

function makeWireCtx(rows: WireRow[], rowIndex: number, rowCells?: WireRow["cells"]): WireCtx {
    const row = rows[rowIndex]!;
    return {
        drafts: new Map(),
        rowIndex: BigInt(rowIndex),
        rowId: row.id,
        offset: 0n,
        line: none,
        row: rowCells ?? row.cells,
        rows,
        rowsOffset: 0n,
        partial: false,
        driver: none,
        today: new Date("2026-06-01T00:00:00.000Z"),
    };
}

const SAMPLE_ORDERS: WorkOrderValue[] = [
    {
        code: "WO-1",
        item: "Extrusion Rail",
        targetQty: 1200n,
        efficiency: 80,
        spanMeters: 2.44,
        targetShip: new Date("2026-06-15T00:00:00.000Z"),
        runHours: 10.5,
        pricing: variant("converted", 220),
    },
    {
        code: "WO-2",
        item: "Mounting Bracket",
        targetQty: 600n,
        efficiency: 70,
        spanMeters: 1.52,
        targetShip: new Date("2026-06-18T00:00:00.000Z"),
        runHours: 5.0,
        pricing: variant("fixed", 95),
    },
];

const CurrencyRegType = StructType({ key: StringType, label: StringType });
const FloatResult = Sheet.Types.CalculatedResult(FloatType);

function buildRoot(): Root {
    return East.compile(East.function([], Sheet.Types.Root, ($) => {
        const rows = $.const(SAMPLE_ORDERS, ArrayType(WorkOrderLine));
        const currencies = $.const([
            { key: "EUR", label: "Euro" },
            { key: "GBP", label: "Pound" },
        ], ArrayType(CurrencyRegType));
        return createSheetRootWith(rows, {
            item: Sheet.column.text(WorkOrderLine, { header: "Component" }),
            targetQty: Sheet.column.integer(WorkOrderLine, { header: "Qty" }),
            efficiency: Sheet.column.quantity(WorkOrderLine, { header: "Efficiency", unit: "%" }),
            spanMeters: Sheet.column.calculated(WorkOrderLine, FloatType, {
                header: "Cut span",
                unit: "m",
                outputLabel: "Metric length",
                actionLabel: "Apply length",
                inputs: [
                    Sheet.calculated.note("Enter feet and inches."),
                    Sheet.calculated.field("feet", IntegerType, Sheet.field.number({ label: "Feet", min: 0n })),
                    Sheet.calculated.field("inches", FloatType, Sheet.field.number({ label: "Inches", min: 0, max: 11.99 })),
                ],
                initial: { feet: 8n, inches: 0 },
                calculate: imperialToMeters,
            }),
            runHours: Sheet.column.calculated(WorkOrderLine, FloatType, {
                header: "Run time",
                unit: "h",
                inputs: [
                    Sheet.calculated.readonly("Target qty", (ctx) => ctx.row.targetQty.match(
                        { value: (_$, qty) => East.str`${qty}` },
                        () => "—",
                    )),
                    Sheet.calculated.field("cycleSec", FloatType, Sheet.field.number({ label: "Cycle time", min: 0.1 })),
                    Sheet.calculated.note(
                        (ctx) => ctx.row.efficiency.match(
                            {
                                value: (_$, eff) => East.less(eff, 80.0).ifElse(
                                    () => East.value(some("Low efficiency"), OptionType(StringType)),
                                    () => East.value(none, OptionType(StringType)),
                                ),
                            },
                            () => East.value(none, OptionType(StringType)),
                        ),
                        { tone: "warning" },
                    ),
                ],
                calculate: (inp, ctx) => ctx.row.targetQty.match(
                    {
                        value: (_$, qty) => ctx.row.efficiency.match(
                            {
                                value: (_$2, eff) => East.lessEqual(eff, 0.0).ifElse(
                                    () => East.value(Sheet.calculated.invalid("Efficiency must be positive"), FloatResult),
                                    () => East.value(
                                        Sheet.calculated.ok(
                                            qty.toFloat().multiply(inp.cycleSec).divide(3600.0).divide(eff.divide(100.0)),
                                        ),
                                        FloatResult,
                                    ),
                                ),
                            },
                            () => East.value(Sheet.calculated.invalid("Missing efficiency"), FloatResult),
                        ),
                    },
                    () => East.value(Sheet.calculated.invalid("Missing target qty"), FloatResult),
                ),
            }),
            pricing: Sheet.column.variant(WorkOrderLine, PricingMode, {
                header: "Pricing",
                cases: {
                    none: { label: "None" },
                    fixed: { label: "Fixed", cell: Sheet.column.quantity(WorkOrderLine, { unit: "$" }), default: 100 },
                    converted: {
                        label: "Converted",
                        cell: Sheet.column.calculated(WorkOrderLine, FloatType, {
                            unit: "$",
                            inputs: [
                                Sheet.calculated.field("currency", StringType, Sheet.field.reference({ of: "currencies", label: "Currency" })),
                                Sheet.calculated.field("amount", FloatType, Sheet.field.number({ label: "Amount", min: 0 })),
                            ],
                            calculate: (inp) => inp.amount.multiply(1.1),
                        }),
                    },
                    tiered: {
                        label: "Tiered",
                        default: { base: 200, volumeDiscount: 5 },
                        summary: (t) => East.str`$${t.base}`,
                    },
                },
            }),
        }, {
            id: "code",
            registers: {
                currencies: Sheet.register.members(currencies, { kind: "entity", key: (c) => c.key, label: (c) => c.label }),
            },
        }, {});
    }), [])();
}

describe("Sheet.column.calculated — wire kind, evaluation, initial seed & variant subcell", () => {
    const root = buildRoot();

    test("declares SheetCalculatedKind with specs, ordered items, calculate, initial and evaluateContext", () => {
        const spanCol = root.columns.find((c) => equalFor(StringType)(c.key, "spanMeters"));
        assert.ok(spanCol !== undefined && spanCol.kind.type === "calculated");
        assert.equal(spanCol.kind.value.items.length, 3);
        assert.equal(spanCol.kind.value.items[0]?.type, "note");
        assert.equal(spanCol.kind.value.items[1]?.type, "field");
        assert.equal(spanCol.kind.value.items[2]?.type, "field");
        assert.equal(spanCol.kind.value.specs.length, 2);
        assert.equal(spanCol.kind.value.specs[0]?.label, "Feet");
        assert.equal(spanCol.kind.value.specs[1]?.label, "Inches");
        assert.equal(spanCol.kind.value.outputLabel.type, "some");
        assert.equal(spanCol.kind.value.outputLabel.value, "Metric length");
        assert.equal(spanCol.kind.value.actionLabel.type, "some");
        assert.equal(spanCol.kind.value.actionLabel.value, "Apply length");
        assert.equal(spanCol.kind.value.initial.type, "some");

        // Evaluate pre-built 1-arg `calculate` on valid and invalid inputs.
        const InputT = StructType({ feet: IntegerType, inches: FloatType });
        const encodeInput = encodeBeast2For(InputT);
        assert.equal(root.rows.type, "inline");
        const wireCtx = makeWireCtx(root.rows.value, 0);

        const okRes = spanCol.kind.value.calculate(encodeInput({ feet: 8n, inches: 0 }), wireCtx);
        assert.equal(okRes.type, "ok");
        assert.ok(sameCell(okRes.value, variant("Float", 2.44)), printCell(okRes.value));

        const badRes = spanCol.kind.value.calculate(encodeInput({ feet: 0n, inches: 0 }), wireCtx);
        assert.equal(badRes.type, "invalid");
        assert.match(badRes.value, /greater than zero/i);

        // Evaluate static `initial`.
        const seeded = spanCol.kind.value.initial.value(variant("Float", 2.44), wireCtx);
        assert.equal(seeded.type, "some");
        const decodedInit = decodeBeast2For(InputT)(seeded.value);
        assert.equal(decodedInit.feet, 8n);
        assert.equal(decodedInit.inches, 0);
    });

    test("evaluates 2-arg row context calculate and batched evaluateContext readouts & conditional notes", () => {
        const runCol = root.columns.find((c) => equalFor(StringType)(c.key, "runHours"));
        assert.ok(runCol !== undefined && runCol.kind.type === "calculated");
        assert.equal(runCol.kind.value.evaluateContext.type, "some");
        assert.equal(root.rows.type, "inline");

        const r1 = root.rows.value[0]!; // targetQty=1200, efficiency=80
        const ctx1 = makeWireCtx(root.rows.value, 0);
        const ctx2 = makeWireCtx(root.rows.value, 1); // targetQty=600, efficiency=70

        // Readout + conditional warning note: hidden on WO-1 (eff=80), visible on WO-2 (eff=70).
        const dyn1 = runCol.kind.value.evaluateContext.value(ctx1);
        assert.equal(dyn1[0]?.type, "some");
        assert.equal(dyn1[0]?.value, "1200");
        assert.equal(dyn1[1]?.type, "none");

        const dyn2 = runCol.kind.value.evaluateContext.value(ctx2);
        assert.equal(dyn2[0]?.type, "some");
        assert.equal(dyn2[0]?.value, "600");
        assert.equal(dyn2[1]?.type, "some");
        assert.equal(dyn2[1]?.value, "Low efficiency");

        // Evaluate 2-arg calculate: 1200 * 30 / 3600 / 0.8 = 12.5h.
        const encodeCycle = encodeBeast2For(StructType({ cycleSec: FloatType }));
        const res = runCol.kind.value.calculate(encodeCycle({ cycleSec: 30 }), ctx1);
        assert.equal(res.type, "ok");
        assert.ok(sameCell(res.value, variant("Float", 12.5)), printCell(res.value));

        // Direct row draft modification (`efficiency: 0`) triggers invalid reason immediately.
        const zeroEffCtx = makeWireCtx(root.rows.value, 0, new Map([...r1.cells, ["efficiency", variant("Float", 0)]]));
        const badRes = runCol.kind.value.calculate(encodeCycle({ cycleSec: 30 }), zeroEffCtx);
        assert.equal(badRes.type, "invalid");
        assert.match(badRes.value, /positive/i);
    });

    test("supports calculated subcell inside Sheet.column.variant without altering sibling cases", () => {
        const pricingCol = root.columns.find((c) => equalFor(StringType)(c.key, "pricing"));
        assert.ok(pricingCol !== undefined && pricingCol.kind.type === "variant");
        const conv = pricingCol.kind.value.cases.find((c) => equalFor(StringType)(c.case, "converted"));
        assert.ok(conv !== undefined && conv.subcell.type === "calculated");
        assert.equal(conv.subcell.value.specs.length, 2);
        assert.equal(conv.subcell.value.specs[0]?.editor.type, "reference");

        // Direct `V` return normalizes to `ok(Float)`.
        assert.equal(root.rows.type, "inline");
        const ctx = makeWireCtx(root.rows.value, 0);
        const enc = encodeBeast2For(StructType({ currency: StringType, amount: FloatType }));
        const res = conv.subcell.value.calculate(enc({ currency: "EUR", amount: 200 }), ctx);
        assert.equal(res.type, "ok");
        assert.equal(res.value.type, "Float");
        assert.ok(Math.abs(res.value.value - 220) < 1e-6);

        // Sibling cases stay untouched.
        assert.equal(pricingCol.kind.value.cases.find((c) => equalFor(StringType)(c.case, "none"))?.subcell.type, "empty");
        assert.equal(pricingCol.kind.value.cases.find((c) => equalFor(StringType)(c.case, "fixed"))?.subcell.type, "quantity");
        assert.equal(pricingCol.kind.value.cases.find((c) => equalFor(StringType)(c.case, "tiered"))?.subcell.type, "form");
    });

    test("supports Option<V> return shape, custom `print`, and DateTime / String / Integer outputs", () => {
        const RowT = StructType({
            id: StringType,
            label: OptionType(StringType),
            count: IntegerType,
            due: DateTimeType,
        });
        const built = East.compile(East.function([], Sheet.Types.Root, ($) => {
            const rows = $.const([{
                id: "R-1",
                label: some("A-10"),
                count: 10n,
                due: new Date("2026-06-10T00:00:00.000Z"),
            }], ArrayType(RowT));
            return createSheetRootWith(rows, {
                label: Sheet.column.calculated(RowT, StringType, {
                    inputs: [Sheet.calculated.field("prefix", StringType)],
                    calculate: (inp) => East.equal(inp.prefix.trim(), "").ifElse(
                        () => East.value(none, OptionType(StringType)),
                        () => East.value(some(East.str`${inp.prefix}-01`), OptionType(StringType)),
                    ),
                    print: (v) => East.str`[${v}]`,
                }),
                count: Sheet.column.calculated(RowT, IntegerType, {
                    inputs: [Sheet.calculated.field("packs", IntegerType)],
                    calculate: (inp) => inp.packs.multiply(12n),
                }),
            }, { id: "id" }, {});
        }), [])();

        const labelCol = built.columns.find((c) => equalFor(StringType)(c.key, "label"))!;
        assert.equal(labelCol.kind.type, "calculated");
        assert.equal(labelCol.kind.value.print.type, "some");
        assert.equal(labelCol.kind.value.print.value(variant("String", "A-10")), "[A-10]");

        assert.equal(built.rows.type, "inline");
        const ctx = makeWireCtx(built.rows.value, 0);
        const encStr = encodeBeast2For(StructType({ prefix: StringType }));
        assert.equal(labelCol.kind.value.calculate(encStr({ prefix: "" }), ctx).type, "invalid");
        const okStr = labelCol.kind.value.calculate(encStr({ prefix: "SKU" }), ctx);
        assert.equal(okStr.type, "ok");
        assert.ok(sameCell(okStr.value, variant("String", "SKU-01")));
    });

    test("compiles optional manual `override` specs automatically from output East type and custom hints", () => {
        const RowT = StructType({
            id: StringType,
            span: FloatType,
            qty: IntegerType,
            tag: StringType,
            shipDate: DateTimeType,
            approved: BooleanType,
            plain: FloatType,
        });
        const built = East.compile(East.function([], Sheet.Types.Root, ($) => {
            const rows = $.const([{
                id: "R-1",
                span: 2.5,
                qty: 10n,
                tag: "A-1",
                shipDate: new Date("2026-06-15T00:00:00.000Z"),
                approved: true,
                plain: 1.0,
            }], ArrayType(RowT));
            return createSheetRootWith(rows, {
                span: Sheet.column.calculated(RowT, FloatType, {
                    unit: "m",
                    override: true,
                    inputs: [Sheet.calculated.field("x", FloatType)],
                    calculate: (inp) => inp.x,
                }),
                qty: Sheet.column.calculated(RowT, IntegerType, {
                    override: Sheet.field.number({ label: "Manual qty", min: 1n, max: 100n }),
                    inputs: [Sheet.calculated.field("x", IntegerType)],
                    calculate: (inp) => inp.x,
                }),
                tag: Sheet.column.calculated(RowT, StringType, {
                    override: Sheet.field.text({ label: "Custom tag", placeholder: "Enter code" }),
                    inputs: [Sheet.calculated.field("x", StringType)],
                    calculate: (inp) => inp.x,
                }),
                shipDate: Sheet.column.calculated(RowT, DateTimeType, {
                    override: Sheet.field.date({ label: "Manual date", precision: "date" }),
                    inputs: [Sheet.calculated.field("x", DateTimeType)],
                    calculate: (inp) => inp.x,
                }),
                approved: Sheet.column.calculated(RowT, BooleanType, {
                    override: { label: "Force approval", help: "Overrides threshold check" },
                    inputs: [Sheet.calculated.field("score", FloatType)],
                    calculate: (inp) => East.greaterEqual(inp.score, 0.5),
                }),
                plain: Sheet.column.calculated(RowT, FloatType, {
                    inputs: [Sheet.calculated.field("x", FloatType)],
                    calculate: (inp) => inp.x,
                }),
            }, { id: "id" }, {});
        }), [])();

        const colOf = (k: string) => {
            const col = built.columns.find((c) => equalFor(StringType)(c.key, k))!;
            assert.equal(col.kind.type, "calculated");
            return col.kind.value;
        };

        // `override: true` on Float inherits static `unit: "m"` and sets optional=true.
        const spanOv = colOf("span").overrideSpec;
        assert.equal(spanOv.type, "some");
        assert.equal(spanOv.value.label, "Override");
        assert.equal(spanOv.value.optional, true);
        assert.equal(spanOv.value.editor.type, "number");
        assert.equal(spanOv.value.editor.value.unit.type, "some");
        assert.equal(spanOv.value.editor.value.unit.value, "m");

        // Custom number hint on Integer.
        const qtyOv = colOf("qty").overrideSpec;
        assert.equal(qtyOv.type, "some");
        assert.equal(qtyOv.value.label, "Manual qty");
        assert.equal(qtyOv.value.editor.type, "number");
        assert.equal(qtyOv.value.editor.value.min.type, "some");
        assert.equal(qtyOv.value.editor.value.min.value, 1);

        // Custom text hint on String.
        const tagOv = colOf("tag").overrideSpec;
        assert.equal(tagOv.type, "some");
        assert.equal(tagOv.value.editor.type, "text");
        assert.equal(tagOv.value.editor.value.placeholder.type, "some");
        assert.equal(tagOv.value.editor.value.placeholder.value, "Enter code");

        // Custom date hint on DateTime.
        const dateOv = colOf("shipDate").overrideSpec;
        assert.equal(dateOv.type, "some");
        assert.equal(dateOv.value.editor.type, "datetime");
        assert.equal(dateOv.value.editor.value.precision.type, "some");
        assert.equal(dateOv.value.editor.value.precision.value.type, "date");

        // `{ label, help }` on Boolean.
        const boolOv = colOf("approved").overrideSpec;
        assert.equal(boolOv.type, "some");
        assert.equal(boolOv.value.label, "Force approval");
        assert.equal(boolOv.value.help.type, "some");
        assert.equal(boolOv.value.help.value, "Overrides threshold check");
        assert.equal(boolOv.value.editor.type, "checkbox");

        // Omitted override leaves `overrideSpec: none`.
        assert.equal(colOf("plain").overrideSpec.type, "none");
    });
});

describe("Sheet.column.calculated — build-time refusals", () => {
    function compileCols(cols: Record<string, unknown>, extraOpts?: Record<string, unknown>) {
        East.compile(East.function([], Sheet.Types.Root, ($) => {
            const rows = $.const(SAMPLE_ORDERS, ArrayType(WorkOrderLine));
            return createSheetRootWith(rows, cols as never, { id: "code", ...extraOpts } as never, {});
        }), []);
    }

    test("refuses empty inputs array", () => {
        assert.throws(
            () => compileCols({
                spanMeters: Sheet.column.calculated(WorkOrderLine, FloatType, {
                    inputs: [] as never,
                    calculate: () => 1.0,
                }),
            }),
            /spanMeters.*non-empty `inputs`/i,
        );
    });

    test("refuses inputs containing no fields (notes/readonly only)", () => {
        assert.throws(
            () => compileCols({
                spanMeters: Sheet.column.calculated(WorkOrderLine, FloatType, {
                    inputs: [Sheet.calculated.note("Only a note")],
                    calculate: () => 1.0,
                }),
            }),
            /spanMeters.*at least one input field/i,
        );
    });

    test("refuses duplicate input field names", () => {
        assert.throws(
            () => compileCols({
                spanMeters: Sheet.column.calculated(WorkOrderLine, FloatType, {
                    inputs: [
                        Sheet.calculated.field("x", FloatType),
                        Sheet.calculated.field("x", FloatType),
                    ],
                    calculate: (inp) => inp.x,
                }),
            }),
            /spanMeters.*input field "x" more than once/i,
        );
    });

    test("refuses hidden or readonly hint on an input field", () => {
        assert.throws(
            () => compileCols({
                spanMeters: Sheet.column.calculated(WorkOrderLine, FloatType, {
                    inputs: [Sheet.calculated.field("x", FloatType, Sheet.field.readonly({ label: "X" }))],
                    calculate: (inp) => inp.x,
                }),
            }),
            /spanMeters.*uses `readonly`.*Sheet\.calculated\.readonly/i,
        );
    });

    test("refuses non-storable output type (StructType)", () => {
        assert.throws(
            () => compileCols({
                spanMeters: Sheet.column.calculated(WorkOrderLine, StructType({ a: FloatType }) as never, {
                    inputs: [Sheet.calculated.field("x", FloatType)],
                    calculate: ((inp: { x: unknown }) => ({ a: inp.x })) as never,
                }),
            }),
            /spanMeters.*cannot be stored in a cell/i,
        );
    });

    test("refuses Option-wrapped output valueType argument", () => {
        assert.throws(
            () => compileCols({
                spanMeters: Sheet.column.calculated(WorkOrderLine, OptionType(FloatType) as never, {
                    inputs: [Sheet.calculated.field("x", FloatType)],
                    calculate: ((inp: { x: unknown }) => inp.x) as never,
                }),
            }),
            /spanMeters.*concrete output value type/i,
        );
    });

    test("refuses undeclared register referenced by a calculated input field", () => {
        assert.throws(
            () => compileCols({
                spanMeters: Sheet.column.calculated(WorkOrderLine, FloatType, {
                    inputs: [
                        Sheet.calculated.field("cur", StringType, Sheet.field.reference({ of: "missing_reg" })),
                        Sheet.calculated.field("amt", FloatType),
                    ],
                    calculate: (inp) => inp.amt,
                }),
            }),
            /missing_reg/,
        );
    });

    test("refuses mismatched column field type", () => {
        assert.throws(
            () => compileCols({
                item: Sheet.column.calculated(WorkOrderLine, FloatType, {
                    inputs: [Sheet.calculated.field("x", FloatType)],
                    calculate: (inp) => inp.x,
                }),
            }),
            /item.*Float|String/i,
        );
    });

    test("refuses outer-only options on calculated column inside a variant case", () => {
        assert.throws(
            () => compileCols({
                pricing: Sheet.column.variant(WorkOrderLine, PricingMode, {
                    cases: {
                        none: { label: "None" },
                        fixed: { label: "Fixed", cell: Sheet.column.quantity(WorkOrderLine) },
                        converted: {
                            label: "Converted",
                            cell: Sheet.column.calculated(WorkOrderLine, FloatType, {
                                header: "No outer header",
                                inputs: [Sheet.calculated.field("amt", FloatType)],
                                calculate: (inp) => inp.amt,
                            }),
                        },
                        tiered: { label: "Tiered" },
                    },
                }),
            }),
            /header.*outer variant column/i,
        );
    });

    test("refuses `override` on Link output columns, readonly/hidden override hints, and undeclared override registers", () => {
        const LinkRow = StructType({ id: StringType, route: Sheet.Types.Link });
        assert.throws(
            () => East.compile(East.function([], Sheet.Types.Root, ($) => {
                const rows = $.const([{ id: "L-1", route: { from: [], to: [] } }], ArrayType(LinkRow));
                return createSheetRootWith(rows, {
                    route: Sheet.column.calculated(LinkRow, Sheet.Types.Link, {
                        override: true as never,
                        inputs: [Sheet.calculated.field("x", StringType)],
                        calculate: () => ({ from: [], to: [] }),
                    }),
                }, { id: "id" }, {});
            }), []),
            /route.*override.*not supported for Link/i,
        );

        assert.throws(
            () => compileCols({
                spanMeters: Sheet.column.calculated(WorkOrderLine, FloatType, {
                    override: Sheet.field.readonly({ label: "RO" }),
                    inputs: [Sheet.calculated.field("x", FloatType)],
                    calculate: (inp) => inp.x,
                }),
            }),
            /spanMeters.*override.*readonly/i,
        );

        assert.throws(
            () => compileCols({
                item: Sheet.column.calculated(WorkOrderLine, StringType, {
                    override: Sheet.field.reference({ of: "unknown_reg" }),
                    inputs: [Sheet.calculated.field("x", StringType)],
                    calculate: (inp) => inp.x,
                }),
            }),
            /unknown_reg/,
        );
    });
});

// Type-level compile checks (never executed — checked by `tsc`).
export function _calculatedTypeChecks(): void {
    // Unknown property on synthesized `inputs` fails typecheck.
    Sheet.column.calculated(WorkOrderLine, FloatType, {
        inputs: [
            Sheet.calculated.field("feet", IntegerType),
            Sheet.calculated.field("inches", FloatType),
        ],
        calculate: (inp) => {
            // @ts-expect-error — `meters` is not a declared input field
            const _bad = inp.meters;
            return inp.feet.toFloat().add(inp.inches);
        },
    });

    // Wrong FieldHint type for an input field fails typecheck.
    Sheet.column.calculated(WorkOrderLine, FloatType, {
        inputs: [
            // @ts-expect-error — number hint is not valid on StringType
            Sheet.calculated.field("code", StringType, Sheet.field.number({ label: "Code" })),
        ],
        calculate: () => 1.0,
    });

    // Wrong calculate return type fails typecheck.
    Sheet.column.calculated(WorkOrderLine, FloatType, {
        inputs: [Sheet.calculated.field("x", FloatType)],
        // @ts-expect-error — String is not assignable to Float | Option<Float> | CalculatedResult<Float>
        calculate: () => "not a float",
    });

    // Wrong 1-arg East.function input struct fails typecheck.
    const wrongFn = East.function([StructType({ wrong: FloatType })], FloatType, (_$, inp) => inp.wrong);
    Sheet.column.calculated(WorkOrderLine, FloatType, {
        inputs: [Sheet.calculated.field("x", FloatType)],
        // @ts-expect-error — East.function input struct does not match synthesized `{ x: Float }`
        calculate: wrongFn,
    });

    // Wrong override FieldHint type for output type V fails typecheck (both direct and wrapped).
    Sheet.column.calculated(WorkOrderLine, DateTimeType, {
        // @ts-expect-error — number hint is not valid on DateTimeType override
        override: Sheet.field.number({ label: "Bad override" }),
        inputs: [Sheet.calculated.field("d", DateTimeType)],
        calculate: (inp) => inp.d,
    });
    Sheet.column.calculated(WorkOrderLine, DateTimeType, {
        override: {
            label: "Bad wrapped",
            // @ts-expect-error — number hint is not valid on DateTimeType override.hint
            hint: Sheet.field.number({ min: 0 }),
        },
        inputs: [Sheet.calculated.field("d", DateTimeType)],
        calculate: (inp) => inp.d,
    });
    const LinkRowT = StructType({ id: StringType, route: Sheet.Types.Link });
    Sheet.column.calculated(LinkRowT, Sheet.Types.Link, {
        // @ts-expect-error — override is not supported on Link outputs
        override: true,
        inputs: [Sheet.calculated.field("x", StringType)],
        calculate: () => ({ from: [], to: [] }),
    });
}
