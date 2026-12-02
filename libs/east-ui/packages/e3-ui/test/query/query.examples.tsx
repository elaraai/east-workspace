/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * The query builder (#875) as a solution writes it: the datasets its queries
 * read — #875's shared fixture, the query editor mock's data (`Query Editor
 * Spec.md` §6) — the one saved queries record its operators build, holding the
 * mock's seven saved queries, and the builder over them, open on one; an
 * order history too large for one call, which e3 tasks generate when the
 * dataflow runs, with its own saved queries and builder (#1132); and a year
 * and more of sales, whose saved query counts back from the minute it runs,
 * groups by two fields and totals a ratio (#1670).
 */

import {
    ArrayType, DateTimeType, DictType, East, FloatType, FunctionType, IntegerType, NullType, OptionType, RecursiveType, SortedMap, StringType,
    StructType, VariantType, compareFor, example, none, some, variant,
} from "@elaraai/east";
import { Box, Button, HStack, Reactive, Select, Slice, State, Text, UIComponentType, VStack } from "@elaraai/east-ui";
import { Data, Query, Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

// ============================================================================
// The data — #875's shared fixture: the mock's data, from seed 875
// ============================================================================

/** One line of an order: a SKU, its unit price and the quantity ordered. */
const Line = StructType({ price: FloatType, qty: IntegerType, sku: StringType });

/** Where an order stands: cancelled for a reason, pending, or shipped on a date. */
const Status = VariantType({ cancelled: StructType({ reason: StringType }), pending: NullType, shipped: StructType({ date: DateTimeType }) });

/** An order: `discount` is the fraction taken off, when there is one, and `total` the lines' gross less it, to the cent. */
const Order = StructType({
    customer_id: StringType, discount: OptionType(FloatType), id: IntegerType, lines: ArrayType(Line), status: Status, total: FloatType,
});

/** A customer's tier. */
const Tier = VariantType({ gold: NullType, standard: NullType });

/** A customer, and their tier. */
const Customer = StructType({ name: StringType, region: StringType, tier: Tier });

/** Weekly demand by region: eight weeks, the first at index 0. */
const Forecast = StructType({ regions: DictType(StringType, StructType({ weekly: ArrayType(FloatType) })) });

/** A part and the parts it is built from: a bill of materials. */
const Part = RecursiveType(self => StructType({ children: ArrayType(self), cost: FloatType, sku: StringType }));

/** The demand model: units sold at a unit price in a region. */
const ModelInput = StructType({ price: FloatType, region: StringType });
const Model = FunctionType([ModelInput], FloatType);

/** The orders, ids 1001–1040, in id order: the mock's forty, drawn from seed 875 (`Query Editor Spec.md` §6). */
export const orders = e3.input("orders", ArrayType(Order), variant("value", [
    { id: 1001n, customer_id: "C01", discount: some(0.1), total: 80.1, status: variant("shipped", { date: new Date("2026-04-27T09:00:00.000Z") }),
        lines: [{ price: 8.9, qty: 10n, sku: "HNG-220" }] },
    { id: 1002n, customer_id: "C07", discount: none, total: 1171.58, status: variant("shipped", { date: new Date("2026-01-15T16:00:00.000Z") }),
        lines: [{ price: 0.85, qty: 38n, sku: "BLT-045" }, { price: 46.0, qty: 24n, sku: "PLT-310" }, { price: 0.18, qty: 196n, sku: "WSH-008" }] },
    { id: 1003n, customer_id: "C02", discount: none, total: 453.0, status: variant("shipped", { date: new Date("2026-04-06T16:00:00.000Z") }),
        lines: [{ price: 12.4, qty: 15n, sku: "BRK-100" }, { price: 8.9, qty: 30n, sku: "HNG-220" }] },
    { id: 1004n, customer_id: "C05", discount: some(0.15), total: 128.61, status: variant("pending", null),
        lines: [{ price: 8.9, qty: 17n, sku: "HNG-220" }] },
    { id: 1005n, customer_id: "C02", discount: none, total: 520.24, status: variant("pending", null),
        lines: [{ price: 46.0, qty: 6n, sku: "PLT-310" }, { price: 12.4, qty: 19n, sku: "BRK-100" }, { price: 0.18, qty: 48n, sku: "WSH-008" }] },
    { id: 1006n, customer_id: "C06", discount: none, total: 210.8, status: variant("shipped", { date: new Date("2026-06-03T14:00:00.000Z") }),
        lines: [{ price: 12.4, qty: 17n, sku: "BRK-100" }] },
    { id: 1007n, customer_id: "C05", discount: some(0.1), total: 1162.92, status: variant("shipped", { date: new Date("2026-04-06T09:00:00.000Z") }),
        lines: [{ price: 0.32, qty: 184n, sku: "SCR-012" }, { price: 64.5, qty: 5n, sku: "RAL-900" }, { price: 46.0, qty: 7n, sku: "PLT-310" }, { price: 3.75, qty: 157n, sku: "CLP-150" }] },
    { id: 1008n, customer_id: "C05", discount: none, total: 1280.3, status: variant("pending", null),
        lines: [{ price: 0.85, qty: 143n, sku: "BLT-045" }, { price: 64.5, qty: 10n, sku: "RAL-900" }, { price: 3.75, qty: 137n, sku: "CLP-150" }] },
    { id: 1009n, customer_id: "C04", discount: some(0.05), total: 409.51, status: variant("shipped", { date: new Date("2025-11-18T09:00:00.000Z") }),
        lines: [{ price: 64.5, qty: 6n, sku: "RAL-900" }, { price: 0.18, qty: 211n, sku: "WSH-008" }, { price: 0.32, qty: 19n, sku: "SCR-012" }] },
    { id: 1010n, customer_id: "C05", discount: some(0.05), total: 142.23, status: variant("shipped", { date: new Date("2025-10-14T12:00:00.000Z") }),
        lines: [{ price: 0.18, qty: 189n, sku: "WSH-008" }, { price: 8.9, qty: 13n, sku: "HNG-220" }] },
    { id: 1011n, customer_id: "C08", discount: none, total: 1027.4, status: variant("pending", null),
        lines: [{ price: 8.9, qty: 29n, sku: "HNG-220" }, { price: 64.5, qty: 8n, sku: "RAL-900" }, { price: 0.85, qty: 298n, sku: "BLT-045" }] },
    { id: 1012n, customer_id: "C02", discount: none, total: 1109.6, status: variant("shipped", { date: new Date("2026-04-01T08:00:00.000Z") }),
        lines: [{ price: 12.4, qty: 19n, sku: "BRK-100" }, { price: 46.0, qty: 19n, sku: "PLT-310" }] },
    { id: 1013n, customer_id: "C08", discount: some(0.05), total: 311.37, status: variant("shipped", { date: new Date("2026-04-27T10:00:00.000Z") }),
        lines: [{ price: 64.5, qty: 4n, sku: "RAL-900" }, { price: 0.32, qty: 218n, sku: "SCR-012" }] },
    { id: 1014n, customer_id: "C07", discount: none, total: 1765.97, status: variant("shipped", { date: new Date("2026-03-09T08:00:00.000Z") }),
        lines: [{ price: 46.0, qty: 30n, sku: "PLT-310" }, { price: 0.18, qty: 254n, sku: "WSH-008" }, { price: 0.85, qty: 269n, sku: "BLT-045" }, { price: 12.4, qty: 9n, sku: "BRK-100" }] },
    { id: 1015n, customer_id: "C03", discount: none, total: 3646.84, status: variant("pending", null),
        lines: [{ price: 46.0, qty: 19n, sku: "PLT-310" }, { price: 64.5, qty: 26n, sku: "RAL-900" }, { price: 3.75, qty: 276n, sku: "CLP-150" }, { price: 0.18, qty: 338n, sku: "WSH-008" }] },
    { id: 1016n, customer_id: "C02", discount: none, total: 1882.9, status: variant("pending", null),
        lines: [{ price: 12.4, qty: 1n, sku: "BRK-100" }, { price: 64.5, qty: 29n, sku: "RAL-900" }] },
    { id: 1017n, customer_id: "C02", discount: some(0.05), total: 2005.59, status: variant("pending", null),
        lines: [{ price: 0.85, qty: 89n, sku: "BLT-045" }, { price: 46.0, qty: 12n, sku: "PLT-310" }, { price: 64.5, qty: 23n, sku: "RAL-900" }] },
    { id: 1018n, customer_id: "C03", discount: none, total: 1372.99, status: variant("pending", null),
        lines: [{ price: 46.0, qty: 26n, sku: "PLT-310" }, { price: 0.18, qty: 138n, sku: "WSH-008" }, { price: 0.85, qty: 179n, sku: "BLT-045" }] },
    { id: 1019n, customer_id: "C05", discount: none, total: 684.65, status: variant("pending", null),
        lines: [{ price: 0.85, qty: 301n, sku: "BLT-045" }, { price: 12.4, qty: 26n, sku: "BRK-100" }, { price: 8.9, qty: 8n, sku: "HNG-220" }, { price: 0.32, qty: 110n, sku: "SCR-012" }] },
    { id: 1020n, customer_id: "C01", discount: some(0.05), total: 297.01, status: variant("shipped", { date: new Date("2026-02-06T11:00:00.000Z") }),
        lines: [{ price: 0.32, qty: 75n, sku: "SCR-012" }, { price: 0.18, qty: 88n, sku: "WSH-008" }, { price: 12.4, qty: 22n, sku: "BRK-100" }] },
    { id: 1021n, customer_id: "C07", discount: none, total: 1225.5, status: variant("shipped", { date: new Date("2026-05-18T14:00:00.000Z") }),
        lines: [{ price: 64.5, qty: 19n, sku: "RAL-900" }] },
    { id: 1022n, customer_id: "C07", discount: some(0.15), total: 36.26, status: variant("shipped", { date: new Date("2026-01-03T10:00:00.000Z") }),
        lines: [{ price: 0.18, qty: 237n, sku: "WSH-008" }] },
    { id: 1023n, customer_id: "C01", discount: some(0.1), total: 1352.32, status: variant("shipped", { date: new Date("2026-01-08T12:00:00.000Z") }),
        lines: [{ price: 0.32, qty: 32n, sku: "SCR-012" }, { price: 8.9, qty: 13n, sku: "HNG-220" }, { price: 0.18, qty: 123n, sku: "WSH-008" }, { price: 64.5, qty: 21n, sku: "RAL-900" }] },
    { id: 1024n, customer_id: "C05", discount: some(0.05), total: 623.52, status: variant("cancelled", { reason: "Customer request" }),
        lines: [{ price: 46.0, qty: 4n, sku: "PLT-310" }, { price: 0.18, qty: 209n, sku: "WSH-008" }, { price: 0.32, qty: 351n, sku: "SCR-012" }, { price: 12.4, qty: 26n, sku: "BRK-100" }] },
    { id: 1025n, customer_id: "C01", discount: some(0.1), total: 2577.23, status: variant("cancelled", { reason: "Payment failed" }),
        lines: [{ price: 0.18, qty: 213n, sku: "WSH-008" }, { price: 64.5, qty: 27n, sku: "RAL-900" }, { price: 3.75, qty: 289n, sku: "CLP-150" }] },
    { id: 1026n, customer_id: "C03", discount: none, total: 1913.4, status: variant("shipped", { date: new Date("2026-03-07T08:00:00.000Z") }),
        lines: [{ price: 0.85, qty: 354n, sku: "BLT-045" }, { price: 64.5, qty: 25n, sku: "RAL-900" }] },
    { id: 1027n, customer_id: "C08", discount: none, total: 808.19, status: variant("shipped", { date: new Date("2026-06-26T10:00:00.000Z") }),
        lines: [{ price: 0.85, qty: 3n, sku: "BLT-045" }, { price: 8.9, qty: 25n, sku: "HNG-220" }, { price: 64.5, qty: 8n, sku: "RAL-900" }, { price: 0.18, qty: 373n, sku: "WSH-008" }] },
    { id: 1028n, customer_id: "C06", discount: none, total: 173.45, status: variant("pending", null),
        lines: [{ price: 0.85, qty: 47n, sku: "BLT-045" }, { price: 8.9, qty: 15n, sku: "HNG-220" }] },
    { id: 1029n, customer_id: "C05", discount: none, total: 64.96, status: variant("shipped", { date: new Date("2026-03-19T16:00:00.000Z") }),
        lines: [{ price: 0.32, qty: 203n, sku: "SCR-012" }] },
    { id: 1030n, customer_id: "C03", discount: none, total: 913.36, status: variant("pending", null),
        lines: [{ price: 0.85, qty: 380n, sku: "BLT-045" }, { price: 3.75, qty: 4n, sku: "CLP-150" }, { price: 46.0, qty: 12n, sku: "PLT-310" }, { price: 0.32, qty: 73n, sku: "SCR-012" }] },
    { id: 1031n, customer_id: "C06", discount: none, total: 1537.52, status: variant("shipped", { date: new Date("2026-05-31T13:00:00.000Z") }),
        lines: [{ price: 0.18, qty: 264n, sku: "WSH-008" }, { price: 12.4, qty: 20n, sku: "BRK-100" }, { price: 46.0, qty: 27n, sku: "PLT-310" }] },
    { id: 1032n, customer_id: "C02", discount: none, total: 1892.81, status: variant("cancelled", { reason: "Out of stock" }),
        lines: [{ price: 46.0, qty: 26n, sku: "PLT-310" }, { price: 3.75, qty: 183n, sku: "CLP-150" }, { price: 0.32, qty: 33n, sku: "SCR-012" }] },
    { id: 1033n, customer_id: "C01", discount: none, total: 1834.15, status: variant("pending", null),
        lines: [{ price: 64.5, qty: 27n, sku: "RAL-900" }, { price: 0.85, qty: 109n, sku: "BLT-045" }] },
    { id: 1034n, customer_id: "C03", discount: none, total: 323.06, status: variant("pending", null),
        lines: [{ price: 0.32, qty: 140n, sku: "SCR-012" }, { price: 12.4, qty: 19n, sku: "BRK-100" }, { price: 0.18, qty: 237n, sku: "WSH-008" }] },
    { id: 1035n, customer_id: "C06", discount: none, total: 2381.61, status: variant("shipped", { date: new Date("2026-06-01T14:00:00.000Z") }),
        lines: [{ price: 0.18, qty: 292n, sku: "WSH-008" }, { price: 3.75, qty: 279n, sku: "CLP-150" }, { price: 0.85, qty: 48n, sku: "BLT-045" }, { price: 46.0, qty: 27n, sku: "PLT-310" }] },
    { id: 1036n, customer_id: "C01", discount: some(0.05), total: 1041.68, status: variant("shipped", { date: new Date("2026-05-26T13:00:00.000Z") }),
        lines: [{ price: 64.5, qty: 17n, sku: "RAL-900" }] },
    { id: 1037n, customer_id: "C08", discount: none, total: 774.5, status: variant("pending", null),
        lines: [{ price: 46.0, qty: 12n, sku: "PLT-310" }, { price: 8.9, qty: 25n, sku: "HNG-220" }] },
    { id: 1038n, customer_id: "C01", discount: none, total: 1758.0, status: variant("shipped", { date: new Date("2025-10-28T08:00:00.000Z") }),
        lines: [{ price: 64.5, qty: 8n, sku: "RAL-900" }, { price: 46.0, qty: 27n, sku: "PLT-310" }] },
    { id: 1039n, customer_id: "C06", discount: none, total: 471.06, status: variant("shipped", { date: new Date("2026-04-04T13:00:00.000Z") }),
        lines: [{ price: 8.9, qty: 15n, sku: "HNG-220" }, { price: 0.18, qty: 222n, sku: "WSH-008" }, { price: 12.4, qty: 24n, sku: "BRK-100" }] },
    { id: 1040n, customer_id: "C02", discount: none, total: 884.1, status: variant("shipped", { date: new Date("2025-12-08T14:00:00.000Z") }),
        lines: [{ price: 46.0, qty: 14n, sku: "PLT-310" }, { price: 8.9, qty: 18n, sku: "HNG-220" }, { price: 0.85, qty: 94n, sku: "BLT-045" }] },
]));

/** The customers, by id. */
export const customers = e3.input("customers", DictType(StringType, Customer), variant("value", new SortedMap([
    ["C01", { name: "Harbour Foods", region: "NSW", tier: variant("gold", null) }],
    ["C02", { name: "Coastline Retail", region: "NSW", tier: variant("standard", null) }],
    ["C03", { name: "Ridge Grocers", region: "VIC", tier: variant("gold", null) }],
    ["C04", { name: "Southbank Market", region: "VIC", tier: variant("standard", null) }],
    ["C05", { name: "Sunfield Traders", region: "QLD", tier: variant("standard", null) }],
    ["C06", { name: "Northgate Supply", region: "QLD", tier: variant("gold", null) }],
    ["C07", { name: "Westend Provisions", region: "WA", tier: variant("standard", null) }],
    ["C08", { name: "Ironbark Stores", region: "SA", tier: variant("standard", null) }],
], compareFor(StringType))));

/** Weekly demand by region: eight weeks of `base × (0.9 + 0.03w + 0.01i)`, to one place, for the region at index i of NSW, VIC, QLD, WA, SA. */
export const forecast = e3.input("forecast", Forecast, variant("value", {
    regions: new SortedMap([
        ["NSW", { weekly: [1080.0, 1116.0, 1152.0, 1188.0, 1224.0, 1260.0, 1296.0, 1332.0] }],
        ["QLD", { weekly: [791.2, 817.0, 842.8, 868.6, 894.4, 920.2, 946.0, 971.8] }],
        ["SA", { weekly: [385.4, 397.7, 410.0, 422.3, 434.6, 446.9, 459.2, 471.5] }],
        ["VIC", { weekly: [955.5, 987.0, 1018.5, 1050.0, 1081.5, 1113.0, 1144.5, 1176.0] }],
        ["WA", { weekly: [502.2, 518.4, 534.6, 550.8, 567.0, 583.2, 599.4, 615.6] }],
    ], compareFor(StringType)),
}));

/** The demand model, `round₂(base[region] × (price / 10)^−1.4)`: the units sold at a unit price in a region. */
const demandModel = East.function([ModelInput], FloatType, ($, input) => {
    const base = $.const(new SortedMap([["NSW", 1200.0], ["QLD", 860.0], ["SA", 410.0], ["VIC", 1050.0], ["WA", 540.0]], compareFor(StringType)), DictType(StringType, FloatType));
    // A region the model does not know has a base of 300.
    const demand = base.get(input.region, () => 300.0).multiply(input.price.divide(10.0).pow(-1.4));
    const cents = $.const(demand.multiply(100.0).add(0.5));
    return cents.subtract(cents.remainder(1.0)).divide(100.0);
});

/** The demand model as data: an East function every runtime can call, which a query tries over a range. */
export const model = e3.input("model", Model, variant("value", East.compile(demandModel, [])));

/** The bill of materials for PUMP-A. */
export const bom = e3.input("bom", Part, variant("value", {
    sku: "PUMP-A", cost: 42.0, children: [
        { sku: "MOTOR-1", cost: 120.0, children: [
            { sku: "ROTOR-1", cost: 18.5, children: [] }, { sku: "STATOR-1", cost: 22.0, children: [] }, { sku: "BRG-6203", cost: 3.2, children: [] },
        ] },
        { sku: "HOUSING-2", cost: 35.0, children: [{ sku: "GASKET-9", cost: 1.1, children: [] }, { sku: "BOLT-M8", cost: 0.4, children: [] }] },
        { sku: "IMPELLER-3", cost: 27.5, children: [] },
        { sku: "SEAL-KIT", cost: 6.8, children: [{ sku: "ORING-12", cost: 0.3, children: [] }, { sku: "ORING-18", cost: 0.35, children: [] }] },
    ],
}));

// ============================================================================
// The order history — generated where data is made (#1132)
// ============================================================================

/**
 * How many orders the order history holds: a small authored constant, the
 * orders themselves generated by {@link historyTask} when the dataflow runs —
 * a dataset this size is made where data is made, never written into the
 * package. They weigh more than one of the showcase's pieces, so a query over
 * them runs as a split call.
 */
export const historyCount = e3.input("history_count", IntegerType, variant("value", 36_000n));

/** How many accounts place the history's orders. They weigh more than one piece too, so the history joined with them is re-keyed. */
export const accountCount = e3.input("account_count", IntegerType, variant("value", 20_000n));

/** An account's key: `A` and its number plus 100,000 — fixed width, so key order is number order. */
const accountKey = East.function([IntegerType], StringType, (_$, n) => East.str`A${n.add(100_000n)}`);

/** A number's scramble, 0 to 1,000,002: the same every run, and far from its neighbours'. */
const scramble = East.function([IntegerType], IntegerType, (_$, n) => n.multiply(2_654_435n).add(97n).remainder(1_000_003n));

/**
 * The accounts, generated from their count, by key: each named for a trading
 * name and its number, in one of eight regions, one in five gold — each drawn
 * from the account's scrambled number.
 */
export const generateAccounts = East.function([IntegerType], DictType(StringType, Customer), ($, count) => {
    const regions = $.const(["NSW", "VIC", "QLD", "WA", "SA", "TAS", "NT", "ACT"], ArrayType(StringType));
    const names = $.const(["Harbour Foods", "Coastline Retail", "Ridge Grocers", "Southbank Market", "Sunfield Traders", "Northgate Supply"], ArrayType(StringType));
    return East.Array.range(0n, count).toDict(
        (_$, n) => accountKey(n),
        ($2, n) => {
            const h = $2.let(scramble(n));
            const gold = $2.let(h.remainder(5n).equal(0n));
            const tier = $2.let(gold.ifElse(($3) => $3.const(variant("gold", null), Tier), ($3) => $3.const(variant("standard", null), Tier)));
            return $2.const({ name: East.str`${names.get(h.remainder(6n))} ${n.add(1n)}`, region: regions.get(h.remainder(8n)), tier }, Customer);
        },
    );
});

/** The task that generates the accounts. */
export const accountsTask = e3.task("accounts", [accountCount], generateAccounts);

/** Each account's credit limit, by the account's key — $5,000 to $49,950 — but every fifth account's, which has none. */
export const generateCredit = East.function([IntegerType], DictType(StringType, FloatType), (_$, count) =>
    East.Array.range(0n, count)
        .filter((_$2, n) => n.remainder(5n).notEqual(0n))
        .toDict((_$2, n) => accountKey(n), (_$2, n) => scramble(n).remainder(900n).add(100n).multiply(50n).toFloat()));

/** The task that generates the credit limits. */
export const creditTask = e3.task("credit", [accountCount], generateCredit);

/**
 * The order history, generated from its count and the accounts': orders
 * 100,001 on, each placed by an account, of one to three lines from the
 * fixture's eight SKUs, a tenth of them 10% off and a tenth 5% off, the total
 * to the cent. Seven in ten have shipped — each order 22 minutes after the
 * one before it, from 6 January 2025 to July 2026 — two in ten are pending,
 * and one in ten was cancelled. Each is drawn from the order's scrambled
 * number.
 */
export const generateHistory = East.function([IntegerType, IntegerType], ArrayType(Order), ($, count, accounts) => {
    const catalog = $.const([
        { sku: "BRK-100", price: 12.4 }, { sku: "HNG-220", price: 8.9 }, { sku: "PLT-310", price: 46.0 }, { sku: "RAL-900", price: 64.5 },
        { sku: "BLT-045", price: 0.85 }, { sku: "WSH-008", price: 0.18 }, { sku: "SCR-012", price: 0.32 }, { sku: "CLP-150", price: 3.75 },
    ], ArrayType(StructType({ sku: StringType, price: FloatType })));
    const reasons = $.const(["Customer request", "Payment failed", "Out of stock"], ArrayType(StringType));
    const opened = $.const(new Date("2025-01-06T08:00:00.000Z"), DateTimeType);
    return East.Array.range(0n, count).map(($2, i) => {
        const h = $2.let(scramble(i));
        const lines = $2.let(East.Array.range(0n, h.remainder(3n).add(1n)).map(($3, k) => {
            const item = $3.let(catalog.get(h.add(k.multiply(5n)).remainder(8n)));
            return $3.const({ price: item.price, qty: h.add(k.multiply(3n)).remainder(40n).add(1n), sku: item.sku }, Line);
        }));
        const gross = $2.let(lines.sum(($3, line) => line.price.multiply(line.qty.toFloat())));
        const off = $2.let(h.remainder(10n));
        const discount = $2.let(off.equal(0n).ifElse(
            ($3) => $3.const(some(0.1), OptionType(FloatType)),
            ($3) => off.equal(1n).ifElse(($4) => $4.const(some(0.05), OptionType(FloatType)), ($4) => $4.const(none, OptionType(FloatType))),
        ));
        const kept = $2.let(off.equal(0n).ifElse(($3) => $3.const(0.9), ($3) => off.equal(1n).ifElse(($4) => $4.const(0.95), ($4) => $4.const(1.0))));
        const cents = $2.let(gross.multiply(kept).multiply(100.0).add(0.5));
        const state = $2.let(i.remainder(10n));
        const shipped = $2.let(opened.addMinutes(i.multiply(22n)));
        const status = $2.let(state.lessThan(7n).ifElse(
            ($3) => $3.const(variant("shipped", { date: shipped }), Status),
            ($3) => state.lessThan(9n).ifElse(
                ($4) => $4.const(variant("pending", null), Status),
                ($4) => $4.const(variant("cancelled", { reason: reasons.get(h.remainder(3n)) }), Status),
            ),
        ));
        return $2.const({
            customer_id: accountKey(h.remainder(accounts)), discount, id: i.add(100_001n), lines, status,
            total: cents.subtract(cents.remainder(1.0)).divide(100.0),
        }, Order);
    });
});

/** The task that generates the order history. */
export const historyTask = e3.task("order_history", [historyCount, accountCount], generateHistory);

// ============================================================================
// The saved queries — the one record the operators build
// ============================================================================

/**
 * The saved queries record: the mock's seven (`Query Editor Spec.md` §6),
 * each its canonical jq — what the builder's steps print — checked against the
 * data sources the builders bind when the package builds, and described where
 * the mock describes it; the rest describe themselves. Some are tagged, and
 * each holds the names of the data sources it reads (#1758): the record's
 * indexes are led by those, by a query's name and by when it was saved, so a
 * page lists and narrows the saved queries by each.
 */
export const queries = e3.record("queries", Query.Types.Saved, {
    initial: Query.value({ orders, customers, forecast, model, bom }, [
        {
            name: "Top shipped orders, 2026",
            jq: `.customers as $customers
    | .orders
    | map(select(.status.type == "shipped") | select(.total >= 100 and (.status.value.date | year) == 2026))
    | map(. + {name: $customers[.customer_id].name, region: $customers[.customer_id].region})
    | map({order: .id, customer: .name, region, total, shipped: .status.value.date})
    | sort_by(-.total)
    | .[:10]`,
            tags: ["sales", "weekly"],
            savedAt: new Date("2026-10-01T09:00:00Z"),
        },
        {
            name: "Revenue by region",
            jq: `.customers as $customers
    | .orders
    | map(select(.status.type == "shipped") | select(.total >= 100 and (.status.value.date | year) == 2026))
    | map(. + {region: $customers[.customer_id].region})
    | group_by(.region)
    | map({region: .[0].region, revenue: map(.total) | add, orders: length})
    | sort_by(-.revenue)
    | .[:3]`,
            description: "Top 3 regions by shipped revenue in 2026, from orders of $100 or more.",
            tags: ["sales", "regions"],
            savedAt: new Date("2026-09-29T09:00:00Z"),
        },
        {
            name: "Shipped revenue by month",
            jq: `.orders
    | map(select(.status.type == "shipped"))
    | map(. + {ship_month: .status.value.date | strftime("%Y-%m")})
    | group_by(.ship_month)
    | map({ship_month: .[0].ship_month, revenue: map(.total) | add, orders: length})
    | sort_by(.ship_month)`,
            tags: ["sales", "monthly"],
            savedAt: new Date("2026-09-12T09:00:00Z"),
        },
        {
            name: "Large orders with no discount",
            jq: `.orders
    | map(select(.total >= 1000 and .discount == null))
    | map({id, customer_id, total, status})
    | sort_by(-.total)`,
            savedAt: new Date("2026-09-03T09:00:00Z"),
        },
        {
            name: "Units by SKU",
            jq: `.orders
    | [.[] | . as $order | .lines[] | . + {order_id: $order.id}]
    | group_by(.sku)
    | map({sku: .[0].sku, units: map(.qty) | add, orders: map(.order_id) | unique | length})
    | sort_by(-.units)`,
            savedAt: new Date("2026-08-28T09:00:00Z"),
        },
        {
            name: "Pump parts cost",
            jq: `.bom
    | [recurse(.children[]) | {cost, sku}]
    | {total_cost: map(.cost) | add, parts: length, dearest: map(.cost) | max}`,
            description: "Total cost, part count and dearest part in the PUMP-A bill of materials.",
            tags: ["costing"],
            savedAt: new Date("2026-08-20T09:00:00Z"),
        },
        {
            name: "Demand at $10–$12, NSW",
            jq: `.model
    | [range(10.0; 12.0 + 0.5 / 2; 0.5) as $price | {price: $price, demand: call(.; {price: $price, region: "NSW"})}]`,
            description: "Modelled demand in NSW at prices from $10 to $12, in $0.50 steps.",
            savedAt: new Date("2026-08-14T09:00:00Z"),
        },
    ]),
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
    }),
    // What a page lists and narrows the saved queries by. A Set's index files a query once under each data source it
    // reads and each tag it holds.
    indexes: (index) => ({
        queries_by_source: index.on(["sources"]),
        queries_by_tag: index.on(["tags"]),
        queries_by_name: index.on(["name"]),
        queries_by_saved_at: index.on(["saved_at"]),
    }),
    // Queries saved before one held its data sources' names and its tags are carried by this one step.
    migrations: (migration) => [migration.rows("sources_and_tags", Query.migrations.sourcesAndTags)],
});


/** A record no query has been saved to yet. */
export const queriesEmpty = e3.record("queries_empty", Query.Types.Saved, {
    initial: new SortedMap([], compareFor(StringType)),
    mutations: (mutation) => ({
        // Its one write.
        patch: mutation.patch(),
    }),
    // Queries saved before one held its data sources' names and its tags are carried by this one step.
    migrations: (migration) => [migration.rows("sources_and_tags", Query.migrations.sourcesAndTags)],
});


// ============================================================================
// The builders
// ============================================================================

export const queryBuilder = example({
    keywords: [
        "Query", "Query.Builder", "query builder", "jq", "steps", "saved queries", "run", "results", "Table", "Value tree", "Download", "CSV",
        "Record.bind", "patch", "e3.record", "mutation.patch", "Data.bind", "datasets", "one-shot",
        "tags", "sources", "Query.value", "index.on", "migration.rows", "Query.migrations.sourcesAndTags",
    ],
    description: "The query builder over the shared fixture's datasets and the saved queries record, open on Top shipped orders, 2026: one toolbar — Visual · jq, Table · Tree, Download, the history item, Copy jq, Save… and Run — the pane's Query tab with its five steps and their counted shape lines, and the ten orders it gives as a Table beside it; Save… names, describes and tags the query, and a save writes its tags and the names of the data sources it reads, which the record's indexes are led by — a record written before a saved query held them is carried by its `migrations` step; the query it shows is the surface's own state, given as `query` and changed in `onOpen` when its Datasets or Library tab asks for another",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const saved = $.let(Record.bind(queries));
            const orderRows = $.let(Data.bind(orders));
            const customerRows = $.let(Data.bind(customers));
            const weekly = $.let(Data.bind(forecast));
            const demand = $.let(Data.bind(model));
            const parts = $.let(Data.bind(bom));
            // The open query is the surface's: the builder shows it, and tells the surface when its own tabs ask for another.
            const open = $.let(State.bind([Query.Types.Open], "ex.query.open", Query.open.saved("Top shipped orders, 2026")));
            const go = $.const(East.function([Query.Types.Open], NullType, ($2, next) => { $2(open.write(next)); }));
            return (
                <Box height="760px">
                    <Query.Builder queries={saved} query={open.read()} onOpen={go} id="top"
                        datasets={{ orders: orderRows, customers: customerRows, forecast: weekly, model: demand, bom: parts }} />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const queryBuilderViews = example({
    keywords: ["Query", "Query.Builder", "views", "resultViews", "Query.Types.View", "Query.Types.ResultView", "Visual", "jq", "Table", "Tree", "hide a view", "Select", "multiple", "onChangeMultiple", "State", "Reactive"],
    description: "Which views an instance offers, chosen as the page runs: a multi-select wired into `views` (Visual · jq) and one into `resultViews` (Table · Tree), each an expression of an array of its variant. With one left its switch does not show, and with none chosen, both. `views={[\"visual\"]}` and `resultViews={[\"table\"]}` write the same choices in the code.",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const saved = $.let(Record.bind(queries));
            const orderRows = $.let(Data.bind(orders));
            const customerRows = $.let(Data.bind(customers));
            // The tags each multi-select holds, and the views they name.
            const queryChosen = $.let(State.bind([ArrayType(StringType)], "ex.queryBuilderViews.views", []));
            const resultChosen = $.let(State.bind([ArrayType(StringType)], "ex.queryBuilderViews.resultViews", []));
            const queryTags = $.let(queryChosen.read());
            const resultTags = $.let(resultChosen.read());
            const onViews = $.const(East.function([ArrayType(StringType)], NullType, ($, next) => { $(queryChosen.write(next)); }));
            const onResultViews = $.const(East.function([ArrayType(StringType)], NullType, ($, next) => { $(resultChosen.write(next)); }));
            const everyView = $.const([variant("visual", null), variant("jq", null)], ArrayType(Query.Types.View));
            const everyResult = $.const([variant("table", null), variant("tree", null)], ArrayType(Query.Types.ResultView));
            const views = $.let(everyView.filter(($, view) => queryTags.toSet().has(view.getTag())));
            const resultViews = $.let(everyResult.filter(($, view) => resultTags.toSet().has(view.getTag())));
            // The open query is the surface's: the builder shows it, and tells the surface when its own tabs ask for another.
            const open = $.let(State.bind([Query.Types.Open], "ex.queryBuilderViews.open", Query.open.saved("Top shipped orders, 2026")));
            const go = $.const(East.function([Query.Types.Open], NullType, ($2, next) => { $2(open.write(next)); }));
            return (
                <VStack gap="3" align="stretch" width="100%">
                    <HStack gap="3" align="flex-start">
                        <HStack gap="2" align="center"><Text>Query</Text><Select value="" placeholder="Every view" multiple={true} onChangeMultiple={onViews}
                            items={[Select.Item("visual", "Visual"), Select.Item("jq", "jq")]} /></HStack>
                        <HStack gap="2" align="center"><Text>Results</Text><Select value="" placeholder="Every view" multiple={true} onChangeMultiple={onResultViews}
                            items={[Select.Item("table", "Table"), Select.Item("tree", "Tree")]} /></HStack>
                    </HStack>
                    <Box height="680px">
                        <Query.Builder queries={saved} query={open.read()} onOpen={go} id="views" views={views} resultViews={resultViews}
                            datasets={{ orders: orderRows, customers: customerRows }} />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const queryBuilderMobile = example({
    keywords: ["Query", "Query.Builder", "query builder", "mobile", "phone", "pane strip", "drawer", "second row", "history", "Run"],
    description: "The same builder open on Top shipped orders, 2026 in a phone's 390-wide frame: the toolbar over its second row — the history at 44px — the results the frame's whole width, and the Query tab a drawer up from the strip on the bottom edge",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const saved = $.let(Record.bind(queries));
            const orderRows = $.let(Data.bind(orders));
            const customerRows = $.let(Data.bind(customers));
            const weekly = $.let(Data.bind(forecast));
            const demand = $.let(Data.bind(model));
            const parts = $.let(Data.bind(bom));
            // The open query is the surface's: the builder shows it, and tells the surface when its own tabs ask for another.
            const open = $.let(State.bind([Query.Types.Open], "ex.queryBuilderMobile.open", Query.open.saved("Top shipped orders, 2026")));
            const go = $.const(East.function([Query.Types.Open], NullType, ($2, next) => { $2(open.write(next)); }));
            return (
                <Box width="390px" maxWidth="100%" height="760px">
                    <Query.Builder queries={saved} query={open.read()} onOpen={go} id="topMobile"
                        datasets={{ orders: orderRows, customers: customerRows, forecast: weekly, model: demand, bom: parts }} />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const queryBuilderBom = example({
    keywords: ["Query", "Query.Builder", "tree", "recursive", "bill of materials", "List every part in the tree", "Group and total", "Value tree"],
    description: "The same builder open on Pump parts cost: every part of the PUMP-A bill of materials, walked, then totalled — its cost, its part count and its dearest part, one value shown as a Value tree",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const saved = $.let(Record.bind(queries));
            const orderRows = $.let(Data.bind(orders));
            const customerRows = $.let(Data.bind(customers));
            const weekly = $.let(Data.bind(forecast));
            const demand = $.let(Data.bind(model));
            const parts = $.let(Data.bind(bom));
            // The open query is the surface's: the builder shows it, and tells the surface when its own tabs ask for another.
            const open = $.let(State.bind([Query.Types.Open], "ex.queryBuilderBom.open", Query.open.saved("Pump parts cost")));
            const go = $.const(East.function([Query.Types.Open], NullType, ($2, next) => { $2(open.write(next)); }));
            return (
                <Box height="640px">
                    <Query.Builder queries={saved} query={open.read()} onOpen={go} id="bom"
                        datasets={{ orders: orderRows, customers: customerRows, forecast: weekly, model: demand, bom: parts }} />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const queryBuilderModel = example({
    keywords: ["Query", "Query.Builder", "model", "function", "Try the model over a range", "call", "what if"],
    description: "The same builder open on Demand at $10–$12, NSW: the demand model, an East function in the data, tried at each price from $10 to $12 in $0.50 steps, one row per price",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const saved = $.let(Record.bind(queries));
            const orderRows = $.let(Data.bind(orders));
            const customerRows = $.let(Data.bind(customers));
            const weekly = $.let(Data.bind(forecast));
            const demand = $.let(Data.bind(model));
            const parts = $.let(Data.bind(bom));
            // The open query is the surface's: the builder shows it, and tells the surface when its own tabs ask for another.
            const open = $.let(State.bind([Query.Types.Open], "ex.queryBuilderModel.open", Query.open.saved("Demand at $10–$12, NSW")));
            const go = $.const(East.function([Query.Types.Open], NullType, ($2, next) => { $2(open.write(next)); }));
            return (
                <Box height="640px">
                    <Query.Builder queries={saved} query={open.read()} onOpen={go} id="model"
                        datasets={{ orders: orderRows, customers: customerRows, forecast: weekly, model: demand, bom: parts }} />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const queryBuilderEmpty = example({
    keywords: ["Query", "Query.Builder", "new query", "empty", "Add a step", "Quick add", "Query.open.on", "Query.Types.Open", "onOpen"],
    description: "A builder over a record with no saved queries: a new query on orders — `Query.open.on(\"orders\")`, held by the surface — its Query tab asking for a first step, and nothing run yet",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const saved = $.let(Record.bind(queriesEmpty));
            const orderRows = $.let(Data.bind(orders));
            const customerRows = $.let(Data.bind(customers));
            // The open query is the surface's: a new query on orders to begin with.
            const open = $.let(State.bind([Query.Types.Open], "ex.queryBuilderEmpty.open", Query.open.on("orders")));
            const go = $.const(East.function([Query.Types.Open], NullType, ($2, next) => { $2(open.write(next)); }));
            return (
                <Box height="560px">
                    <Query.Builder queries={saved} query={open.read()} onOpen={go} id="empty" datasets={{ orders: orderRows, customers: customerRows }} />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// The order history's saved queries, and its builder (#1132)
// ============================================================================

/** The saved queries the conflicts example edits, as the builder's start, in a record of their own so no other example's edits meet them. */
export const conflictQueries = e3.record("query_conflict_queries", Query.Types.Saved, {
    initial: queries.default!,
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
        // Someone else's save: every query saved again, its description theirs and saved a minute after it was.
        elsewhere: mutation.reduce(East.function([Query.Types.Saved], Query.Types.Saved, (_$, saved) =>
            saved.map((_$2, query) => ({
                name: query.name,
                description: East.value(some("Saved again by someone else"), OptionType(StringType)),
                tags: query.tags,
                program: query.program,
                root: query.root,
                sources: query.sources,
                saved_at: query.saved_at.addMinutes(1n),
            })))),
    }),
    // Queries saved before one held its data sources' names and its tags are carried by this one step.
    migrations: (migration) => [migration.rows("sources_and_tags", Query.migrations.sourcesAndTags)],
});

/**
 * Your edits meeting someone else's save, in one window: change the query,
 * then press Someone else saves, which saves the same query again from
 * elsewhere. The query builder keeps no drafts to carry over: your edit goes
 * out of date, a banner saying so with Discard, and stays shown until you
 * discard it; nothing of it is kept through a reload.
 */
export const queryConflicts = example({
    keywords: ["Query", "Query.Builder", "out of date", "someone else", "Discard", "banner", "saved queries", "Record.bind", "mutate", "Button", "Save"],
    description: "Your edits meeting someone else's save, in one window — change the query, then press Someone else saves, which saves the same query again from elsewhere; the query builder has no conflicts to choose: your edit goes out of date, its banner saying so with Discard, your edit shown until you discard it",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const saved = $.let(Record.bind(conflictQueries, ["patch"]));
            const others = $.let(Record.bind(conflictQueries, ["elsewhere"]));
            const theirs = $.const(East.function([], NullType, ($) => { $(others.mutate.elsewhere()); }));
            const orderRows = $.let(Data.bind(orders));
            const customerRows = $.let(Data.bind(customers));
            const weekly = $.let(Data.bind(forecast));
            const demand = $.let(Data.bind(model));
            const parts = $.let(Data.bind(bom));
            // The open query is the surface's: the builder shows it, and tells the surface when its own tabs ask for another.
            const open = $.let(State.bind([Query.Types.Open], "ex.queryConflicts.open", Query.open.saved("Top shipped orders, 2026")));
            const go = $.const(East.function([Query.Types.Open], NullType, ($2, next) => { $2(open.write(next)); }));
            return (
                <VStack gap="3" align="stretch">
                    <HStack gap="3">
                        <Button variant="outline" onClick={theirs} loading={others.mutate.pending()}>Someone else saves</Button>
                        <Text color="fg.muted">Their change: the same query, saved again</Text>
                    </HStack>
                    <Box height="760px">
                        <Query.Builder queries={saved} query={open.read()} onOpen={go} id="conflicts"
                            datasets={{ orders: orderRows, customers: customerRows, forecast: weekly, model: demand, bom: parts }} />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

/**
 * The saved queries over the order history, one of each way a query too large
 * for one call runs: over the history's pieces; the history joined with the
 * accounts, both large, re-keyed; and the accounts joined with their credit
 * limits, keyed alike, cut at the same keys — each checked against the three
 * generated datasets, each a task's output, when the package builds.
 */
export const historyQueries = e3.record("history_queries", Query.Types.Saved, {
    initial: Query.value({ order_history: historyTask, accounts: accountsTask, credit: creditTask }, [
        {
            name: "History revenue by month",
            jq: `.order_history
    | map(select(.status.type == "shipped"))
    | map(. + {ship_month: .status.value.date | strftime("%Y-%m")})
    | group_by(.ship_month)
    | map({ship_month: .[0].ship_month, revenue: map(.total) | add, orders: length})`,
            description: "Shipped revenue by month over the whole order history, run over its pieces.",
            savedAt: new Date("2026-10-02T09:00:00Z"),
        },
        {
            name: "History revenue by region",
            jq: `.accounts as $accounts
    | .order_history
    | map(select(.status.type == "shipped"))
    | map(. + {region: $accounts[.customer_id].region})
    | group_by(.region)
    | map({region: .[0].region, revenue: map(.total) | add, orders: length})`,
            description: "Shipped revenue by the region of the account that placed each order.",
            savedAt: new Date("2026-10-02T10:00:00Z"),
        },
        {
            name: "Credit by region",
            jq: `.credit as $credit
    | .accounts
    | to_entries
    | map({region: .value.region, limit: ($credit[.key] // 0)})
    | group_by(.region)
    | map({region: .[0].region, limit: map(.limit) | add, accounts: length})`,
            description: "Each region's accounts and their credit limits added up; an account with no limit counts as none.",
            savedAt: new Date("2026-10-02T11:00:00Z"),
        },
    ]),
    mutations: (mutation) => ({
        // Its one write.
        patch: mutation.patch(),
    }),
    // Queries saved before one held its data sources' names and its tags are carried by this one step.
    migrations: (migration) => [migration.rows("sources_and_tags", Query.migrations.sourcesAndTags)],
});


export const queryBuilderHistory = example({
    keywords: [
        "Query", "Query.Builder", "split call", "pieces", "re-key", "re-keyed join", "join", "cut at the same keys", "co-partitioned",
        "large data", "order history", "generated", "e3.task", "Data.bindPaged", "plan",
    ],
    description: "The builder over data too large for one call — an order history of 36,000 orders, the 20,000 accounts that place them and their credit limits, which e3 tasks generate when the dataflow runs, each bound by window and never downloaded — open on History revenue by region: the history joined with the accounts, both large, so the run re-keys it as two split calls, which the results footer's plan read-out says. Its other saved queries run as a split call over the history's pieces, and as a join of two lookups keyed alike, cut at the same keys",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const saved = $.let(Record.bind(historyQueries));
            const history = $.let(Data.bindPaged(historyTask));
            const accounts = $.let(Data.bindPaged(accountsTask));
            const credit = $.let(Data.bindPaged(creditTask));
            // The open query is the surface's: the builder shows it, and tells the surface when its own tabs ask for another.
            const open = $.let(State.bind([Query.Types.Open], "ex.queryBuilderHistory.open", Query.open.saved("History revenue by region")));
            const go = $.const(East.function([Query.Types.Open], NullType, ($2, next) => { $2(open.write(next)); }));
            return (
                <Box height="760px">
                    <Query.Builder queries={saved} query={open.read()} onOpen={go} id="history"
                        datasets={{ order_history: history, accounts, credit }} />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// The sales, and the steps that count back from now (#1670)
// ============================================================================

/** A quarter's sales in a region through a channel: the day the quarter opened, its revenue, and the units sold. */
const Sale = StructType({ sold_on: DateTimeType, region: StringType, channel: StringType, revenue: FloatType, units: IntegerType });

/** Sales in two regions through two channels, a row a quarter from October 2025 to October 2026: the store's units dearer than online's. */
export const sales = e3.input("sales", ArrayType(Sale), variant("value", [
    { sold_on: new Date("2025-10-01T00:00:00.000Z"), region: "NSW", channel: "store", revenue: 18_400.0, units: 920n },
    { sold_on: new Date("2025-10-01T00:00:00.000Z"), region: "NSW", channel: "online", revenue: 9_600.0, units: 600n },
    { sold_on: new Date("2025-10-01T00:00:00.000Z"), region: "VIC", channel: "store", revenue: 15_300.0, units: 850n },
    { sold_on: new Date("2025-10-01T00:00:00.000Z"), region: "VIC", channel: "online", revenue: 7_040.0, units: 440n },
    { sold_on: new Date("2026-04-01T00:00:00.000Z"), region: "NSW", channel: "store", revenue: 21_000.0, units: 1_000n },
    { sold_on: new Date("2026-04-01T00:00:00.000Z"), region: "NSW", channel: "online", revenue: 12_750.0, units: 750n },
    { sold_on: new Date("2026-04-01T00:00:00.000Z"), region: "VIC", channel: "store", revenue: 16_800.0, units: 875n },
    { sold_on: new Date("2026-04-01T00:00:00.000Z"), region: "VIC", channel: "online", revenue: 9_180.0, units: 540n },
    { sold_on: new Date("2026-10-01T00:00:00.000Z"), region: "NSW", channel: "store", revenue: 22_500.0, units: 1_050n },
    { sold_on: new Date("2026-10-01T00:00:00.000Z"), region: "NSW", channel: "online", revenue: 15_300.0, units: 850n },
    { sold_on: new Date("2026-10-01T00:00:00.000Z"), region: "VIC", channel: "store", revenue: 18_000.0, units: 900n },
    { sold_on: new Date("2026-10-01T00:00:00.000Z"), region: "VIC", channel: "online", revenue: 11_050.0, units: 650n },
]));

/**
 * The saved query over the sales, in its canonical jq: the sales of the last
 * 52 weeks before the minute it runs — `.now`, which e3 is given beside the
 * data — grouped by region and channel together, each group's revenue totalled
 * over its units as a ratio — nothing for a group whose units add up to none,
 * which sorts last, highest first.
 */
export const salesQueries = e3.record("sales_queries", Query.Types.Saved, {
    initial: Query.value({ sales }, [
        {
            name: "Revenue per unit, last 52 weeks",
            jq: `.now as $now
    | .sales
    | map(select(.sold_on >= ($now | datetime_add(-52; "week"))))
    | group_by({region, channel})
    | map({region: .[0].region, channel: .[0].channel, revenue: map(.revenue) | add, units: map(.units) | add, revenue_per_unit: if (map(.units) | add) == 0 then null else (map(.revenue) | add) / (map(.units) | add) end})
    | sort_by(.revenue_per_unit)
    | reverse`,
            description: "Revenue over units sold in the last 52 weeks, by region and channel.",
            savedAt: new Date("2026-10-05T09:00:00Z"),
        },
    ]),
    mutations: (mutation) => ({
        // Its one write.
        patch: mutation.patch(),
    }),
    // Queries saved before one held its data sources' names and its tags are carried by this one step.
    migrations: (migration) => [migration.rows("sources_and_tags", Query.migrations.sourcesAndTags)],
});

export const queryBuilderSteps = example({
    keywords: [
        "Query", "Query.Builder", "Query.value", "in the last", "last 7 days", "last 52 weeks", "relative date", "now", ".now", "$now", "datetime_add",
        "group by several fields", "group_by", "ratio", "per", "revenue per unit", "Group and total",
    ],
    description: "The builder open on Revenue per unit, last 52 weeks: its steps keep the sales of the last 52 weeks before the minute the query runs — `.now`, the root's last field, which e3 is given beside the datasets — group them by region and channel together, and total each group's revenue over its units as a ratio. What it gives counts back from the minute it runs, so it changes as time passes",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const saved = $.let(Record.bind(salesQueries));
            const rows = $.let(Data.bind(sales));
            // The open query is the surface's: the builder shows it, and tells the surface when its own tabs ask for another.
            const open = $.let(State.bind([Query.Types.Open], "ex.queryBuilderSteps.open", Query.open.saved("Revenue per unit, last 52 weeks")));
            const go = $.const(East.function([Query.Types.Open], NullType, ($2, next) => { $2(open.write(next)); }));
            return (
                <Box height="640px">
                    <Query.Builder queries={saved} query={open.read()} onOpen={go} id="steps" datasets={{ sales: rows }} />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// The query library
// ============================================================================

export const queryLibrary = example({
    keywords: [
        "Query", "Query.Library", "query library", "saved queries", "cards", "gallery", "grid", "wireframe", "New query",
        "slice", "Slice.bindRecords", "Data.bindPaged", "indexes", "rail", "filter", "tags", "Data.bind", "onOpen", "query",
        "Query.Types.Open", "Query.open.saved", "State.bind", "navigate",
    ],
    description: "The query library over the same record and data sources: one toolbar — the rail, which narrows the saved queries by data source, tag, when they were saved and the start of a name, and New query, which follows it — over the seven saved queries as a grid of cards, as many across as fit, read a window at a time through the record's indexes: a card a wireframe of its steps with its name, its description, its tags, and what it reads and gives and when it was saved. A card and New query tell the surface in `onOpen`: the surface writes the open query it holds, that query's card is marked, and this page — which has no builder to show it in — says what it was asked to open",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const orderRows = $.let(Data.bind(orders));
            const customerRows = $.let(Data.bind(customers));
            const weekly = $.let(Data.bind(forecast));
            const demand = $.let(Data.bind(model));
            const parts = $.let(Data.bind(bom));
            // The open query is the surface's, which the library tells of another in `onOpen`. A host shows it in its builder, on
            // a page of its own: it navigates there, or its builder reads this state. This page has no builder, so it says
            // what it was asked to open — a saved query, a new query on a data source, or one begun as a recent run.
            const open = $.let(State.bind([Query.Types.Open], "ex.query.open", Query.open.saved("Top shipped orders, 2026")));
            const go = $.const(East.function([Query.Types.Open], NullType, ($2, next) => { $2(open.write(next)); }));
            const asked = $.let(open.read().match({
                saved: (_$2, name) => East.str`Asked to open in the builder: the saved query “${name}”`,
                new: (_$2, started) => started.from.match({
                    some: (_$3, run) => East.str`Asked to open in the builder: a new query, begun as the recent run “${run.name}”`,
                    none: (_$3) => East.str`Asked to open in the builder: a new query on ${started.source}`,
                }),
            }));
            // The saved queries, read a window at a time through the record's indexes, and the rail that narrows them.
            const rows = $.let(Data.bindPaged(queries, { indexes: ["queries_by_source", "queries_by_tag", "queries_by_name", "queries_by_saved_at"] }));
            const slice = $.let(Slice.bindRecords("ex.query.library", {
                rows: {
                    source: rows, label: "Queries", range: "saved_at", search: ["name", "sources", "tags"],
                    fields: { name: { label: "Name" }, sources: { label: "Data source" }, tags: { label: "Tag" }, saved_at: { label: "Saved" } },
                },
            }));
            return (
                <VStack gap="2" align="stretch">
                    <Text color="fg.muted">{asked}</Text>
                    <Box height="720px">
                        <Query.Library query={open.read()} onOpen={go} id="top" slice={{ slice }}
                            datasets={{ orders: orderRows, customers: customerRows, forecast: weekly, model: demand, bom: parts }} />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

/**
 * The saved queries a query library runs and edits in place (#1890), as the
 * library's start, in a record of their own so no other example's edits — a
 * query deleted, renamed or copied here — meet them. Its indexes are the saved
 * queries record's.
 */
export const placeQueries = e3.record("query_place_queries", Query.Types.Saved, {
    initial: queries.default!,
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
    }),
    indexes: (index) => ({
        queries_by_source: index.on(["sources"]),
        queries_by_tag: index.on(["tags"]),
        queries_by_name: index.on(["name"]),
        queries_by_saved_at: index.on(["saved_at"]),
    }),
    // Queries saved before one held its data sources' names and its tags are carried by this one step.
    migrations: (migration) => [migration.rows("sources_and_tags", Query.migrations.sourcesAndTags)],
});

export const queryLibraryInPlace = example({
    keywords: [
        "Query", "Query.Library", "query library", "inPlace", "in place", "one frame", "Back to library", "Open", "View", "Edit", "result", "run",
        "builder", "Duplicate", "Delete", "More", "shows", "onShow", "Query.Types.Shows", "breadcrumb", "route", "deep link", "Slice.bindRecords",
        "Data.bindPaged", "Record.bind", "read by key", "saved queries", "cards", "New query",
    ],
    description: "The query library in place, for authors: one frame takes turns showing the cards, a saved query's result and the builder. A card's press runs its query once and shows the result — a Table or a Tree, with Download — under a toolbar that leads with Back to library; Edit, the pen at the card's foot or the View · Edit switch, shows the same query in the builder there, as New query and a copy open once made. More, on a card and in both views, duplicates a query in the builder's save popover and deletes it after asking in a popover; its runs leave Recent with it. The record is bound to save (`queries`) and paged through its indexes (`slice`): the library never reads it whole, and the query it shows is one entry read by key. `inPlace.edit` gives the frame its builder. What the frame shows is the surface's here (`shows`, `onShow`, a `Query.Types.Shows`), which draws its breadcrumb from it — the frame draws no title — as a host with routes holds it in its route",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const orderRows = $.let(Data.bind(orders));
            const customerRows = $.let(Data.bind(customers));
            const weekly = $.let(Data.bind(forecast));
            const demand = $.let(Data.bind(model));
            const parts = $.let(Data.bind(bom));
            // The record bound to save, and its rows paged through its indexes: the library never reads it whole.
            const saved = $.let(Record.bind(placeQueries));
            const rows = $.let(Data.bindPaged(placeQueries, { indexes: ["queries_by_source", "queries_by_tag", "queries_by_name", "queries_by_saved_at"] }));
            const slice = $.let(Slice.bindRecords("ex.query.place", {
                rows: {
                    source: rows, label: "Queries", range: "saved_at", search: ["name", "sources", "tags"],
                    fields: { name: { label: "Name" }, sources: { label: "Data source" }, tags: { label: "Tag" }, saved_at: { label: "Saved" } },
                },
            }));
            // What the frame shows is the surface's, which draws its breadcrumb from it. A host with routes holds it in its route.
            const shows = $.let(State.bind([Query.Types.Shows], "ex.query.place.shows", variant("library", null)));
            const go = $.const(East.function([Query.Types.Shows], NullType, ($2, next) => { $2(shows.write(next)); }));
            const crumb = $.let(shows.read().match({
                library: (_$2) => East.value("Saved queries"),
                view: (_$2, name) => East.str`Saved queries / ${name}`,
                edit: (_$2, open) => open.match({
                    saved: (_$3, name) => East.str`Saved queries / ${name} / Edit`,
                    new: (_$3, started) => East.str`Saved queries / New query on ${started.source}`,
                }),
            }));
            return (
                <VStack gap="2" align="stretch">
                    <Text color="fg.muted">{crumb}</Text>
                    <Box height="760px">
                        <Query.Library queries={saved} id="place" slice={{ slice }} inPlace={{ edit: {} }} shows={shows.read()} onShow={go}
                            datasets={{ orders: orderRows, customers: customerRows, forecast: weekly, model: demand, bom: parts }} />
                    </Box>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const queryLibraryReaders = example({
    keywords: [
        "Query", "Query.Library", "query library", "readers", "read only", "inPlace", "in place", "Open", "result", "Download", "Back to library",
        "New query", "never saves", "Recent", "no queries", "viewer", "Slice.bindRecords", "Data.bindPaged",
    ],
    description: "The query library for readers: given no `queries`, nothing saves — a card has no Edit and no More, and its press runs the saved query in the library's own frame and shows its result, to read and to download, under Back to library. Given the builder (`inPlace.edit`), New query starts a query of the reader's own in the frame, which runs and never saves: its toolbar has no Save…, its history no Save, and the builder's Recent brings it back. The library holds what its frame shows itself, kept for a reload",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const orderRows = $.let(Data.bind(orders));
            const customerRows = $.let(Data.bind(customers));
            const weekly = $.let(Data.bind(forecast));
            const demand = $.let(Data.bind(model));
            const parts = $.let(Data.bind(bom));
            // The saved queries, read a window at a time through the record's indexes: a reader's library is given no write.
            const rows = $.let(Data.bindPaged(placeQueries, { indexes: ["queries_by_source", "queries_by_tag", "queries_by_name", "queries_by_saved_at"] }));
            const slice = $.let(Slice.bindRecords("ex.query.readers", {
                rows: {
                    source: rows, label: "Queries", range: "saved_at", search: ["name", "sources", "tags"],
                    fields: { name: { label: "Name" }, sources: { label: "Data source" }, tags: { label: "Tag" }, saved_at: { label: "Saved" } },
                },
            }));
            return (
                <Box height="720px">
                    <Query.Library id="readers" slice={{ slice }} inPlace={{ edit: {} }}
                        datasets={{ orders: orderRows, customers: customerRows, forecast: weekly, model: demand, bom: parts }} />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
