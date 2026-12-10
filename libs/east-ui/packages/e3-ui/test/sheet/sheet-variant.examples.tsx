/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * Typed variant columns (`Sheet.column.variant`, east-workspace#1955): a
 * procurement sheet where every row carries a tagged union `LeadTime`
 * (`immediate`, `days`, `by_date`, `supplier`, `custom` struct with summary
 * and field hints) and an optional `Option<Discount>` (`percent`, `fixed`, or
 * unset). Every cell renders in the single split-cell select grammar
 * (`[● Tag ▾] | Value`) and syncs two-way with the built-in `FieldForm`
 * inspector.
 */

import {
    ArrayType,
    DateTimeType,
    DictType,
    East,
    FloatType,
    IntegerType,
    NullType,
    OptionType,
    StringType,
    StructType,
    VariantType,
    example,
    none,
    some,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Box, Reactive, StatusValueType, UIComponentType } from "@elaraai/east-ui";
import { Record, Sheet } from "@elaraai/e3-ui";

export const CustomLeadTime = StructType({
    min: IntegerType,
    max: IntegerType,
    note: OptionType(StringType),
});

export const LeadTime = VariantType({
    immediate: NullType,
    days: IntegerType,
    by_date: DateTimeType,
    supplier: StringType,
    custom: CustomLeadTime,
});

export const Discount = VariantType({
    percent: FloatType,
    fixed: FloatType,
});

export const PurchaseLine = StructType({
    sku: StringType,
    name: StringType,
    unitCost: FloatType,
    requested: DateTimeType,
    leadTime: LeadTime,
    discount: OptionType(Discount),
});

type PurchaseLineValue = ValueTypeOf<typeof PurchaseLine>;

const INITIAL_ORDERS = new Map<string, PurchaseLineValue>([
    [
        "PO-101",
        {
            sku: "PO-101",
            name: "Titanium Bolt M8",
            unitCost: 4.5,
            requested: new Date("2026-06-01T00:00:00.000Z"),
            leadTime: variant("days", 5n),
            discount: some(variant("percent", 10)),
        },
    ],
    [
        "PO-102",
        {
            sku: "PO-102",
            name: "Bearing Assembly 6204",
            unitCost: 28,
            requested: new Date("2026-06-01T00:00:00.000Z"),
            leadTime: variant("immediate", null),
            discount: none,
        },
    ],
    [
        "PO-103",
        {
            sku: "PO-103",
            name: "Hydraulic Seal Kit",
            unitCost: 112.5,
            requested: new Date("2026-06-01T00:00:00.000Z"),
            leadTime: variant("by_date", new Date("2026-06-18T00:00:00.000Z")),
            discount: some(variant("fixed", 15)),
        },
    ],
    [
        "PO-104",
        {
            sku: "PO-104",
            name: "Custom Gearbox Housing",
            unitCost: 840,
            requested: new Date("2026-06-01T00:00:00.000Z"),
            leadTime: variant("custom", { min: 14n, max: 21n, note: some("air freight") }),
            discount: none,
        },
    ],
    [
        "PO-105",
        {
            sku: "PO-105",
            name: "Servo Drive Controller",
            unitCost: 495,
            requested: new Date("2026-06-01T00:00:00.000Z"),
            leadTime: variant("supplier", "SUP-A"),
            discount: some(variant("percent", 5)),
        },
    ],
]);

export const sheetVariantOrders = e3.record("sheet_variant_orders", DictType(StringType, PurchaseLine), {
    initial: INITIAL_ORDERS,
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

export const sheetVariant = example({
    keywords: [
        "Sheet",
        "Sheet.column.variant",
        "variant",
        "VariantType",
        "OptionType",
        "tagged union",
        "split cell",
        "select",
        "inspector",
        "FieldForm",
        "#1955",
    ],
    description:
        "Typed variant columns in a Sheet (`Sheet.column.variant`): each row holds a required `LeadTime` variant (`immediate` NullType, `days` IntegerType, `by_date` DateTimeType with `base`, `supplier` register reference, and `custom` StructType with `summary` and `fields` hints) plus an optional `Option<Discount>` (`percent`, `fixed`, or unset). Each cell draws as `[● Tag ▾] | Value` and synchronizes two-way with the inspector.",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const orders = $.let(Record.bind(sheetVariantOrders));
            const SupplierType = StructType({ key: StringType, label: StringType, tone: StatusValueType });
            const suppliers = $.let(
                [
                    { key: "SUP-A", label: "Apex Precision", tone: variant("info", null) },
                    { key: "SUP-B", label: "Boreal Alloys", tone: variant("neutral", null) },
                    { key: "SUP-C", label: "Cobalt Systems", tone: variant("success", null) },
                ],
                ArrayType(SupplierType),
            );
            return (
                <Box height="460px">
                    <Sheet
                        record={orders}
                        edits={{ insertRows: false }}
                        inspector={true}
                        registers={{
                            suppliers: Sheet.register.members(suppliers, {
                                kind: "entity",
                                key: (s) => s.key,
                                label: (s) => s.label,
                                tone: (s) => some(s.tone),
                            }),
                        }}
                        columns={{
                            sku: Sheet.column.text(PurchaseLine, { header: "SKU", width: "96px", editable: false }),
                            name: Sheet.column.text(PurchaseLine, { header: "Item", width: "184px" }),
                            unitCost: Sheet.column.quantity(PurchaseLine, { header: "Unit cost", unit: "$", width: "108px" }),
                            requested: Sheet.column.date(PurchaseLine, { header: "Requested", width: "104px" }),
                            leadTime: Sheet.column.variant(PurchaseLine, LeadTime, {
                                header: "Lead time",
                                width: "260px",
                                cases: {
                                    immediate: { label: "Immediate", short: "Now", tone: "success", aliases: ["imm", "now"] },
                                    days: {
                                        label: "Days",
                                        tone: "info",
                                        aliases: ["d"],
                                        cell: Sheet.column.integer(PurchaseLine),
                                        default: 5n,
                                    },
                                    by_date: {
                                        label: "By date",
                                        short: "Date",
                                        tone: "warning",
                                        aliases: ["date"],
                                        cell: Sheet.column.date(PurchaseLine, { base: "requested" }),
                                    },
                                    supplier: {
                                        label: "Supplier",
                                        short: "Sup",
                                        tone: "neutral",
                                        cell: Sheet.column.reference(PurchaseLine, "suppliers"),
                                        default: "SUP-A",
                                    },
                                    custom: {
                                        label: "Custom",
                                        tone: "info",
                                        default: { min: 7n, max: 14n, note: none },
                                        summary: (c) => East.str`${c.min}–${c.max}d`,
                                        fields: {
                                            min: Sheet.field.number({ label: "Min days", min: 0n }),
                                            max: Sheet.field.number({ label: "Max days", min: 0n }),
                                            note: Sheet.field.text({ label: "Shipping note" }),
                                        },
                                    },
                                },
                            }),
                            discount: Sheet.column.variant(PurchaseLine, Discount, {
                                header: "Discount",
                                width: "184px",
                                cases: {
                                    percent: {
                                        label: "Percent",
                                        short: "%",
                                        tone: "success",
                                        aliases: ["pct"],
                                        cell: Sheet.column.quantity(PurchaseLine, { unit: "%" }),
                                        default: 10,
                                    },
                                    fixed: {
                                        label: "Fixed",
                                        short: "$",
                                        tone: "info",
                                        aliases: ["flat"],
                                        cell: Sheet.column.quantity(PurchaseLine, { unit: "$" }),
                                        default: 25,
                                    },
                                },
                            }),
                        }}
                        name="sheetVariant"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
