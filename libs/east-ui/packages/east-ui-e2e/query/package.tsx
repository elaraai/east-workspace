/** @jsxImportSource @elaraai/e3-ui */
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The query lab's package: a query library in place (east-workspace#1890),
 * over a real e3 — the saved queries record paged through its indexes and
 * never read whole, a query run and edited as one entry read by key.
 *
 * - `query_library`: an author's library. A card's press runs its query once
 *   and shows the result in the library's frame; Edit shows it in the builder
 *   there, which saves through the entry it read; More duplicates and deletes
 *   a query.
 * - `query_readers`: a readers' library over the same record, given no write:
 *   each saved query opened to read and to download, and New query for a
 *   query of the reader's own, which runs and never saves.
 *
 * The data is a small shop's: its orders and the customers who placed them.
 *
 * @packageDocumentation
 */

import { ArrayType, DictType, East, FloatType, IntegerType, StringType, StructType, SortedMap, compareFor, variant } from "@elaraai/east";
import { Box, Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Data, Query, Record, ui } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** An order: its number, who placed it, where it stands, and its total. */
const Order = StructType({ id: IntegerType, customer_id: StringType, status: StringType, total: FloatType });

/** A customer: their name and their region. */
const Customer = StructType({ name: StringType, region: StringType });

/** The orders. */
const orders = e3.input("lab_orders", ArrayType(Order), variant("value", [
    { id: 1001n, customer_id: "C01", status: "shipped", total: 80.1 },
    { id: 1002n, customer_id: "C02", status: "shipped", total: 1_240.0 },
    { id: 1003n, customer_id: "C03", status: "pending", total: 412.5 },
    { id: 1004n, customer_id: "C01", status: "shipped", total: 2_310.75 },
    { id: 1005n, customer_id: "C04", status: "cancelled", total: 96.0 },
    { id: 1006n, customer_id: "C02", status: "shipped", total: 655.2 },
    { id: 1007n, customer_id: "C03", status: "shipped", total: 1_890.0 },
    { id: 1008n, customer_id: "C04", status: "pending", total: 73.4 },
    { id: 1009n, customer_id: "C01", status: "shipped", total: 540.0 },
    { id: 1010n, customer_id: "C02", status: "shipped", total: 3_120.9 },
]));

/** The customers, by id. */
const customers = e3.input("lab_customers", DictType(StringType, Customer), variant("value", new SortedMap([
    ["C01", { name: "Harbour Foods", region: "North" }],
    ["C02", { name: "Coastline Retail", region: "North" }],
    ["C03", { name: "Ridge Grocers", region: "South" }],
    ["C04", { name: "Southbank Market", region: "South" }],
], compareFor(StringType))));

/**
 * The saved queries record: four queries over the orders and the customers,
 * each its canonical jq — what the builder's steps print — some tagged. Its
 * indexes are what a page lists and narrows the saved queries by.
 */
const queries = e3.record("lab_queries", Query.Types.Saved, {
    initial: Query.value({ orders, customers }, [
        {
            name: "Large shipped orders",
            jq: `.orders
    | map(select(.status == "shipped" and .total >= 1000))
    | sort_by(-.total)`,
            tags: ["sales", "weekly"],
            savedAt: new Date("2026-10-01T09:00:00Z"),
        },
        {
            name: "Revenue by region",
            jq: `.customers as $customers
    | .orders
    | map(select(.status == "shipped"))
    | map(. + {region: $customers[.customer_id].region})
    | group_by(.region)
    | map({region: .[0].region, revenue: map(.total) | add, orders: length})`,
            description: "Shipped revenue and orders, by the region of the customer who placed them.",
            tags: ["sales", "regions"],
            savedAt: new Date("2026-09-29T09:00:00Z"),
        },
        {
            name: "Orders waiting",
            jq: `.orders
    | map(select(.status == "pending"))
    | map({id, customer_id, total})`,
            savedAt: new Date("2026-09-12T09:00:00Z"),
        },
        {
            name: "Order count",
            jq: `.orders
    | length`,
            description: "How many orders there are.",
            savedAt: new Date("2026-08-20T09:00:00Z"),
        },
    ]),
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
});

/** An author's query library, in place: browse, run and edit in its one frame. */
const queryLibrary = ui("query_library", [], East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const orderRows = $.let(Data.bind(orders));
        const customerRows = $.let(Data.bind(customers));
        // The record bound to save, and its rows paged through its indexes: the library never reads it whole.
        const saved = $.let(Record.bind(queries));
        const rows = $.let(Data.bindPaged(queries, { indexes: ["queries_by_source", "queries_by_tag", "queries_by_name", "queries_by_saved_at"] }));
        const slice = $.let(Slice.bindRecords("lab.query", {
            rows: {
                source: rows, label: "Queries", range: "saved_at", search: ["name", "sources", "tags"],
                fields: { name: { label: "Name" }, sources: { label: "Data source" }, tags: { label: "Tag" }, saved_at: { label: "Saved" } },
            },
        }));
        return (
            <Box height="calc(100dvh - 48px)">
                <Query.Library queries={saved} id="lab" slice={{ slice }} inPlace={{ edit: {} }} datasets={{ orders: orderRows, customers: customerRows }} />
            </Box>
        );
    }}</Reactive>
)));

/** A readers' query library: each saved query opened to read; New query runs a query that never saves. */
const queryReaders = ui("query_readers", [], East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const orderRows = $.let(Data.bind(orders));
        const customerRows = $.let(Data.bind(customers));
        const rows = $.let(Data.bindPaged(queries, { indexes: ["queries_by_source", "queries_by_tag", "queries_by_name", "queries_by_saved_at"] }));
        const slice = $.let(Slice.bindRecords("lab.query.readers", {
            rows: {
                source: rows, label: "Queries", range: "saved_at", search: ["name", "sources", "tags"],
                fields: { name: { label: "Name" }, sources: { label: "Data source" }, tags: { label: "Tag" }, saved_at: { label: "Saved" } },
            },
        }));
        return (
            <Box height="calc(100dvh - 48px)">
                <Query.Library id="labReaders" slice={{ slice }} inPlace={{ edit: {} }} datasets={{ orders: orderRows, customers: customerRows }} />
            </Box>
        );
    }}</Reactive>
)));

export default e3.package("query_lab", "1.0.0", queryLibrary, queryReaders, queries, orders, customers);
