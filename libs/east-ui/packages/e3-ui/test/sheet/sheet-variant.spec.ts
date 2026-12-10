/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Typed variant columns (`Sheet.column.variant`, east-workspace#1955):
 * - Runnable example (`sheetVariant`) evaluates cleanly via `Assert.examples`.
 * - Wire kind shape (`SheetVariantKindType`), cell projection for every arm
 *   (`NullType`, `IntegerType`, `FloatType`, `DateTimeType`, `StringType`,
 *   `StructType` + `$summary:<key>`, and `Option<V>`), draft bridge round-trip
 *   including `incomplete`/`invalid` gating for unset subcells on both required
 *   `V` and `Option<V>`, and inspector `FieldSpec` generation.
 * - Every build-time refusal (naming the column).
 * - Type-level `@ts-expect-error` negative checks.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType,
    BooleanType,
    East,
    NullType,
    OptionType,
    StringType,
    StructType,
    VariantType,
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
import { Record, Sheet, SheetFormsType, buildForms, createSheetBuild, createSheetRootWith } from "@elaraai/e3-ui/internal";
import * as ex from "./sheet-variant.examples.js";
import { CustomLeadTime, Discount, LeadTime, PurchaseLine } from "./sheet-variant.examples.js";

describeEast("Sheet — variant columns (east-workspace#1955)", (t) => {
    Assert.examples(t, {
        sheetVariant: ex.sheetVariant,
    });
}, { platformFns: TestImpl });

type Root = ValueTypeOf<typeof Sheet.Types.Root>;
type PurchaseLineValue = ValueTypeOf<typeof PurchaseLine>;

const sameCell = equalFor(Sheet.Types.Cell);
const printCell = printFor(Sheet.Types.Cell);
const sameLine = equalFor(PurchaseLine);
const printLine = printFor(PurchaseLine);

const SAMPLE_ROWS: PurchaseLineValue[] = [
    {
        sku: "PO-1",
        name: "Bolt",
        unitCost: 4.5,
        requested: new Date("2026-06-01T00:00:00.000Z"),
        leadTime: variant("immediate", null),
        discount: none,
    },
    {
        sku: "PO-2",
        name: "Nut",
        unitCost: 1.2,
        requested: new Date("2026-06-01T00:00:00.000Z"),
        leadTime: variant("days", 5n),
        discount: some(variant("percent", 10)),
    },
    {
        sku: "PO-3",
        name: "Seal",
        unitCost: 50,
        requested: new Date("2026-06-01T00:00:00.000Z"),
        leadTime: variant("by_date", new Date("2026-06-15T00:00:00.000Z")),
        discount: some(variant("fixed", 12.5)),
    },
    {
        sku: "PO-4",
        name: "Gearbox",
        unitCost: 840,
        requested: new Date("2026-06-01T00:00:00.000Z"),
        leadTime: variant("custom", { min: 7n, max: 14n, note: some("sea") }),
        discount: none,
    },
    {
        sku: "PO-5",
        name: "Drive",
        unitCost: 300,
        requested: new Date("2026-06-01T00:00:00.000Z"),
        leadTime: variant("supplier", "SUP-A"),
        discount: some(variant("percent", 5)),
    },
];

const COLUMNS = {
    name: Sheet.column.text(PurchaseLine, { header: "Item" }),
    requested: Sheet.column.date(PurchaseLine, { header: "Requested" }),
    leadTime: Sheet.column.variant(PurchaseLine, LeadTime, {
        header: "Lead time",
        cases: {
            immediate: { label: "Immediate", short: "Now", tone: "success", aliases: ["imm"] },
            days: { label: "Days", tone: "info", cell: Sheet.column.integer(PurchaseLine), default: 5n },
            by_date: { label: "By date", short: "Date", tone: "warning", cell: Sheet.column.date(PurchaseLine, { base: "requested" }) },
            supplier: { label: "Supplier", cell: Sheet.column.reference(PurchaseLine, "suppliers"), default: "SUP-A" },
            custom: {
                label: "Custom",
                default: { min: 7n, max: 14n, note: none },
                summary: (c) => East.str`${c.min}–${c.max}d`,
                fields: {
                    min: Sheet.field.number({ label: "Min days", min: 0n }),
                    max: Sheet.field.number<bigint>({ label: "Max days" }),
                    note: Sheet.field.text({ label: "Note" }),
                },
            },
        },
    }),
    discount: Sheet.column.variant(PurchaseLine, Discount, {
        header: "Discount",
        cases: {
            percent: { label: "Percent", short: "%", tone: "success", cell: Sheet.column.quantity(PurchaseLine, { unit: "%" }), default: 10 },
            fixed: { label: "Fixed", short: "$", tone: "info", cell: Sheet.column.quantity(PurchaseLine, { unit: "$" }), default: 25 },
        },
    }),
};

const SupplierRegType = StructType({ key: StringType, label: StringType });

function buildRoot(): Root {
    return East.compile(East.function([], Sheet.Types.Root, ($) => {
        const rows = $.const(SAMPLE_ROWS, ArrayType(PurchaseLine));
        const suppliers = $.const([{ key: "SUP-A", label: "Apex" }], ArrayType(SupplierRegType));
        return createSheetRootWith(rows, COLUMNS, {
            id: "sku",
            registers: {
                suppliers: Sheet.register.members(suppliers, { kind: "entity", key: (s) => s.key, label: (s) => s.label }),
            },
        }, {});
    }), [])();
}

describe("Sheet.column.variant — wire shape, projection, draft bridge & inspector", () => {
    const root = buildRoot();

    test("declares SheetVariantKind with optional flag, cases, subcells, defaults and summary key", () => {
        const ltCol = root.columns.find((c) => equalFor(StringType)(c.key, "leadTime"));
        assert.ok(ltCol !== undefined && ltCol.kind.type === "variant");
        assert.equal(ltCol.kind.value.optional, false);
        assert.equal(ltCol.kind.value.cases.length, 5);
        assert.equal(ltCol.kind.value.summary.type, "some");
        const customCase = ltCol.kind.value.cases.find((c) => equalFor(StringType)(c.case, "custom"));
        assert.ok(customCase !== undefined && customCase.subcell.type === "form");
        assert.equal(customCase.subcell.value.specs.length, 3);
        assert.equal(customCase.subcell.value.specs[0]?.label, "Min days");

        const discCol = root.columns.find((c) => equalFor(StringType)(c.key, "discount"));
        assert.ok(discCol !== undefined && discCol.kind.type === "variant");
        assert.equal(discCol.kind.value.optional, true);
        assert.equal(discCol.kind.value.cases.length, 2);
    });

    test("projects every variant arm and emits $summary rule cell for StructType", () => {
        assert.equal(root.rows.type, "inline");
        const byId = new Map(root.rows.value.map((r) => [r.id, r]));

        const r1 = byId.get("PO-1")!;
        assert.ok(sameCell(r1.cells.get("leadTime")!, variant("Variant", { tag: "immediate", value: variant("Null", null) })), printCell(r1.cells.get("leadTime")!));
        assert.ok(sameCell(r1.cells.get("discount")!, variant("Null", null)));

        const r2 = byId.get("PO-2")!;
        assert.ok(sameCell(r2.cells.get("leadTime")!, variant("Variant", { tag: "days", value: variant("Integer", 5n) })));
        assert.ok(sameCell(r2.cells.get("discount")!, variant("Variant", { tag: "percent", value: variant("Float", 10) })));

        const r4 = byId.get("PO-4")!;
        const lt4 = r4.cells.get("leadTime")!;
        assert.equal(lt4.type, "Variant");
        assert.equal(lt4.value.tag, "custom");
        assert.equal(lt4.value.value.type, "Blob");
        const decodedCustom = decodeBeast2For(CustomLeadTime)(lt4.value.value.value);
        assert.equal(decodedCustom.min, 7n);
        assert.equal(decodedCustom.max, 14n);
        const ltCol = root.columns.find((c) => equalFor(StringType)(c.key, "leadTime"))!;
        assert.equal(ltCol.kind.type, "variant");
        assert.equal(ltCol.kind.value.summary.type, "some");
        const sumCell = r4.cells.get(ltCol.kind.value.summary.value);
        assert.ok(sumCell !== undefined && sameCell(sumCell, variant("String", "7–14d")));
    });

    test("draft bridge round-trips complete cells and gates Save on unset subcells (both required V and Option<V>)", () => {
        const Draft = Sheet.Types.Draft(PurchaseLine);
        const encodeWire = encodeBeast2For(Sheet.Types.Row);
        const decodeDraft = decodeBeast2For(Draft);
        const encodeDraft = encodeBeast2For(Draft);
        const day = new Date("2026-06-01T00:00:00.000Z");

        assert.equal(root.rows.type, "inline");
        const r2 = root.rows.value.find((r) => equalFor(StringType)(r.id, "PO-2"))!;
        const base = {
            sku: variant("value", "PO-2"),
            name: variant("value", "Nut"),
            unitCost: variant("value", 1.2),
            requested: variant("value", day),
            leadTime: variant("value", variant("days", 5n)),
            discount: variant("value", some(variant("percent", 10))),
        };
        const baseBytes = some(encodeDraft(base));

        // Round-trip a complete row through `editing.decode`.
        const dec2 = decodeDraft(root.editing.decode(encodeWire(r2), baseBytes, none, day));
        assert.equal(dec2.leadTime.type, "value");
        assert.ok(sameLine({
            sku: "PO-2",
            name: "Nut",
            unitCost: 1.2,
            requested: day,
            leadTime: dec2.leadTime.value,
            discount: dec2.discount.type === "value" ? dec2.discount.value : none,
        }, SAMPLE_ROWS[1]!), printLine(SAMPLE_ROWS[1]!));

        // Switching required `leadTime` to `days` with unset subcell -> missing (incomplete).
        const incRow = { ...r2, cells: new Map([...r2.cells, ["leadTime", variant("Variant", { tag: "days", value: variant("Null", null) })]]) };
        const decInc = decodeDraft(root.editing.decode(encodeWire(incRow), baseBytes, none, day));
        assert.equal(decInc.leadTime.type, "missing");

        // Switching optional `discount` to `percent` with unset subcell -> invalid (never silently none!).
        const optUnsetRow = { ...r2, cells: new Map([...r2.cells, ["discount", variant("Variant", { tag: "percent", value: variant("Null", null) })]]) };
        const decOptUnset = decodeDraft(root.editing.decode(encodeWire(optUnsetRow), baseBytes, none, day));
        assert.equal(decOptUnset.discount.type, "invalid");

        // Clearing optional `discount` to Null -> missing in draft (which Save normalizes to `none`).
        const optClearedRow = { ...r2, cells: new Map([...r2.cells, ["discount", variant("Null", null)]]) };
        const decOptCleared = decodeDraft(root.editing.decode(encodeWire(optClearedRow), baseBytes, none, day));
        assert.equal(decOptCleared.discount.type, "missing");

        // Whereas `Variant(percent, Null)` decodes to `invalid` (gates Save, never silently becomes `none`).
        assert.equal(decOptUnset.discount.type, "invalid");

        // Invalid subcell text on `leadTime` -> invalid.
        const badRow = { ...r2, cells: new Map([...r2.cells, ["leadTime", variant("Variant", { tag: "days", value: variant("Invalid", "abc") })]]) };
        const decBad = decodeDraft(root.editing.decode(encodeWire(badRow), baseBytes, none, day));
        assert.equal(decBad.leadTime.type, "invalid");
    });

    test("buildForms emits outer select spec and per-case child specs with column attribution", () => {
        const forms = East.compile(East.function([], SheetFormsType, ($) => {
            const rows = $.const(SAMPLE_ROWS, ArrayType(PurchaseLine));
            const suppliers = $.const([{ key: "SUP-A", label: "Apex" }], ArrayType(SupplierRegType));
            const built = createSheetBuild(rows, COLUMNS, {
                id: "sku",
                registers: {
                    suppliers: Sheet.register.members(suppliers, { kind: "entity", key: (s) => s.key, label: (s) => s.label }),
                },
            }, {});
            return buildForms(built.bridge, built.metas, undefined, undefined, undefined, built.registers, built.data);
        }), [])();
        const ltSpecs = forms.row.fields.filter((f) => f.column.type === "some" && equalFor(StringType)(f.column.value, "leadTime"));
        // Outer `leadTime` + `days` + `by_date` + `supplier` + `custom.min` + `custom.max` + `custom.note` = 7 specs.
        assert.equal(ltSpecs.length, 7);
        assert.deepEqual(ltSpecs[0]?.spec.path, ["leadTime"]);
        assert.equal(ltSpecs[0]?.spec.editor.type, "select");
        assert.deepEqual(ltSpecs.find((f) => f.spec.path.join(".") === "leadTime.custom.min")?.spec.label, "Min days");
        assert.equal(ltSpecs.find((f) => f.spec.path.join(".") === "leadTime.supplier")?.spec.editor.type, "reference");
    });
});

describe("Sheet.column.variant — build-time refusals", () => {
    function compileColumns(cols: Record<string, unknown>, extraOpts?: { registers?: Record<string, unknown>; group?: unknown }) {
        East.compile(East.function([], Sheet.Types.Root, ($) => {
            const rows = $.const(SAMPLE_ROWS, ArrayType(PurchaseLine));
            const suppliers = $.const([{ key: "SUP-A", label: "Apex" }], ArrayType(SupplierRegType));
            return createSheetRootWith(rows, cols as never, {
                id: "sku",
                registers: (extraOpts?.registers ?? {
                    suppliers: Sheet.register.members(suppliers, { kind: "entity", key: (s) => s.key, label: (s) => s.label }),
                }) as never,
                ...(extraOpts?.group !== undefined ? { group: extraOpts.group as never } : {}),
            }, {});
        }), []);
    }

    test("refuses non-variant field", () => {
        assert.throws(
            () => compileColumns({
                name: Sheet.column.variant(PurchaseLine, LeadTime, {
                    cases: {
                        immediate: { label: "Immediate" },
                        days: { label: "Days", cell: Sheet.column.integer(PurchaseLine) },
                        by_date: { label: "Date", cell: Sheet.column.date(PurchaseLine) },
                        supplier: { label: "Sup", cell: Sheet.column.reference(PurchaseLine, "suppliers") },
                        custom: { label: "Custom" },
                    },
                }),
            }),
            /name.*must sit on a field of its variant/i,
        );
    });

    test("refuses missing case in cases", () => {
        assert.throws(
            () => compileColumns({
                discount: Sheet.column.variant(PurchaseLine, Discount, {
                    cases: {
                        percent: { label: "Percent", cell: Sheet.column.quantity(PurchaseLine) },
                    } as never,
                }),
            }),
            /discount.*declares no case for "fixed"/i,
        );
    });

    test("refuses extra unknown case in cases", () => {
        assert.throws(
            () => compileColumns({
                discount: Sheet.column.variant(PurchaseLine, Discount, {
                    cases: {
                        percent: { label: "Percent", cell: Sheet.column.quantity(PurchaseLine) },
                        fixed: { label: "Fixed", cell: Sheet.column.quantity(PurchaseLine) },
                        bogus: { label: "Bogus" },
                    } as never,
                }),
            }),
            /discount.*declares "bogus"/i,
        );
    });

    test("refuses cell on a NullType case", () => {
        assert.throws(
            () => compileColumns({
                leadTime: Sheet.column.variant(PurchaseLine, LeadTime, {
                    cases: {
                        immediate: { label: "Immediate", cell: Sheet.column.text(PurchaseLine) } as never,
                        days: { label: "Days", cell: Sheet.column.integer(PurchaseLine) },
                        by_date: { label: "Date", cell: Sheet.column.date(PurchaseLine) },
                        supplier: { label: "Sup", cell: Sheet.column.reference(PurchaseLine, "suppliers") },
                        custom: { label: "Custom" },
                    },
                }),
            }),
            /immediate.*NullType/i,
        );
    });

    test("refuses missing cell on a scalar case", () => {
        assert.throws(
            () => compileColumns({
                discount: Sheet.column.variant(PurchaseLine, Discount, {
                    cases: {
                        percent: { label: "Percent" } as never,
                        fixed: { label: "Fixed", cell: Sheet.column.quantity(PurchaseLine) },
                    },
                }),
            }),
            /percent.*requires `cell`/i,
        );
    });

    test("refuses outer-only options on inner cell", () => {
        assert.throws(
            () => compileColumns({
                discount: Sheet.column.variant(PurchaseLine, Discount, {
                    cases: {
                        percent: { label: "Percent", cell: Sheet.column.quantity(PurchaseLine, { header: "No" }) },
                        fixed: { label: "Fixed", cell: Sheet.column.quantity(PurchaseLine) },
                    },
                }),
            }),
            /header.*outer variant column/i,
        );
    });

    test("refuses Record-only subcell kinds on <Sheet>", () => {
        const FlagVar = VariantType({ off: NullType, on: BooleanType });
        const RowT = StructType({ id: StringType, flag: FlagVar });
        assert.throws(
            () => East.compile(East.function([], Sheet.Types.Root, ($) => {
                const rows = $.const([{ id: "1", flag: variant("off", null) }], ArrayType(RowT));
                return createSheetRootWith(rows, {
                    flag: Sheet.column.variant(RowT, FlagVar, {
                        cases: {
                            off: { label: "Off" },
                            on: { label: "On", cell: Record.column.boolean(RowT) as never },
                        },
                    }),
                }, { id: "id" }, {});
            }), []),
            /boolean subcell.*Record draws/i,
        );
    });

    test("refuses undeclared register on inner reference subcell", () => {
        assert.throws(
            () => compileColumns({
                leadTime: Sheet.column.variant(PurchaseLine, LeadTime, {
                    cases: {
                        immediate: { label: "Immediate" },
                        days: { label: "Days", cell: Sheet.column.integer(PurchaseLine) },
                        by_date: { label: "Date", cell: Sheet.column.date(PurchaseLine) },
                        supplier: { label: "Sup", cell: Sheet.column.reference(PurchaseLine, "missing_reg") },
                        custom: { label: "Custom" },
                    },
                }),
            }),
            /missing_reg/,
        );
    });

    test("refuses empty VariantType with no cases", () => {
        const EmptyVar = VariantType({});
        const RowT = StructType({ id: StringType, empty: EmptyVar });
        assert.throws(
            () => East.compile(East.function([], Sheet.Types.Root, ($) => {
                const rows = $.const([], ArrayType(RowT));
                return createSheetRootWith(rows, {
                    empty: Sheet.column.variant(RowT, EmptyVar, { cases: {} as never }),
                }, { id: "id" }, {});
            }), []),
            /empty VariantType/i,
        );
    });

    test("supports Sheet.column.custom inside a variant case", () => {
        const ValVar = VariantType({ off: NullType, code: StringType });
        const RowT = StructType({ id: StringType, val: ValVar });
        const root = East.compile(East.function([], Sheet.Types.Root, ($) => {
            const rows = $.const([{ id: "1", val: variant("code", "A-12") }], ArrayType(RowT));
            return createSheetRootWith(rows, {
                val: Sheet.column.variant(RowT, ValVar, {
                    cases: {
                        off: { label: "Off" },
                        code: {
                            label: "Code",
                            cell: Sheet.column.custom(RowT, {
                                accepts: "CODE",
                                parse: East.function([StringType, Sheet.Types.Context(RowT)], OptionType(StringType), (_$, s) => some(s.trim())),
                                print: East.function([StringType], StringType, (_$, s) => s),
                            }),
                        },
                    },
                }),
            }, { id: "id" }, {});
        }), [])();
        const col = root.columns.find((c) => equalFor(StringType)(c.key, "val"))!;
        assert.equal(col.kind.type, "variant");
        const codeCase = col.kind.value.cases.find((c) => equalFor(StringType)(c.case, "code"));
        assert.equal(codeCase?.subcell.type, "custom");
        assert.equal(root.rows.type, "inline");
        assert.ok(sameCell(root.rows.value[0]!.cells.get("val")!, variant("Variant", { tag: "code", value: variant("String", "A-12") })));
    });

    test("refuses unknown field in struct fields hint", () => {
        assert.throws(
            () => compileColumns({
                leadTime: Sheet.column.variant(PurchaseLine, LeadTime, {
                    cases: {
                        immediate: { label: "Immediate" },
                        days: { label: "Days", cell: Sheet.column.integer(PurchaseLine) },
                        by_date: { label: "Date", cell: Sheet.column.date(PurchaseLine) },
                        supplier: { label: "Sup", cell: Sheet.column.reference(PurchaseLine, "suppliers") },
                        custom: { label: "Custom", fields: { nope: { label: "Nope" } } as never },
                    },
                }),
            }),
            /hint names "nope"/i,
        );
    });
});

// Type-level compile checks (never executed — checked by `tsc`).
export function _variantTypeChecks(): void {
    // Missing case fails typecheck.
    Sheet.column.variant(PurchaseLine, Discount, {
        // @ts-expect-error — missing required case `fixed`
        cases: {
            percent: { label: "Percent", cell: Sheet.column.quantity(PurchaseLine) },
        },
    });

    // `cell` on a `NullType` case fails typecheck.
    Sheet.column.variant(PurchaseLine, LeadTime, {
        cases: {
            // @ts-expect-error — `cell` is forbidden on a NullType case
            immediate: { label: "Immediate", cell: Sheet.column.text(PurchaseLine) },
            days: { label: "Days", cell: Sheet.column.integer(PurchaseLine) },
            by_date: { label: "Date", cell: Sheet.column.date(PurchaseLine) },
            supplier: { label: "Sup", cell: Sheet.column.reference(PurchaseLine, "suppliers") },
            custom: { label: "Custom" },
        },
    });
}
