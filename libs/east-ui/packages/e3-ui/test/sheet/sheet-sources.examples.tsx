/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A Sheet of orders from two systems and the works' own (`e3.recordComposite`,
 * east-workspace#2079), each order a band over its steps: a loaded order's band
 * says which system it came from, and neither it nor its steps take an edit.
 */

import { ArrayType, DictType, East, FloatType, StringType, StructType, example, variant } from "@elaraai/east";
import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Record, Sheet } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A step of an order: its task and its hours. */
export const SourcedStep = StructType({ task: StringType, hours: FloatType });
/** An order: who it is for, and its steps — the lines of its group. */
export const SourcedOrder = StructType({ customer: StringType, steps: ArrayType(SourcedStep) });
/** One source's orders, keyed by its own codes. */
const SourcedOrderRows = DictType(StringType, SourcedOrder);

/** The orders the order system sends. */
export const sourcedOrdersErp = e3.input("sourced_orders_erp", SourcedOrderRows, variant("value", new Map([
    ["SO-4401", { customer: "Harbour Joinery", steps: [{ task: "Cut panels", hours: 3.5 }, { task: "Edge band", hours: 1.5 }] }],
    ["SO-4402", { customer: "Fernside Fitouts", steps: [{ task: "Cut panels", hours: 2.0 }, { task: "Spray", hours: 4.0 }] }],
])));

/** The orders a partner's web shop sends. */
export const sourcedOrdersShop = e3.input("sourced_orders_shop", SourcedOrderRows, variant("value", new Map([
    ["9", { customer: "Larkspur Home", steps: [{ task: "Drill", hours: 2.0 }] }],
])));

/** The orders, one record: what two systems load, read only here, beside the orders the works takes itself. */
export const sourcedOrders = e3.recordComposite("sourced_orders", SourcedOrder, {
    sources: (source) => ({
        erp: source.loadDiff(StringType, sourcedOrdersErp, East.function([SourcedOrderRows], SourcedOrderRows, (_$, rows) => rows)),
        shop: source.loadDiff(StringType, sourcedOrdersShop, East.function([SourcedOrderRows], SourcedOrderRows, (_$, rows) => rows)),
        works: source.mutations(StringType),
    }),
    initial: { works: new Map([["W-1", { customer: "Ivy Lane Studio", steps: [{ task: "Sample board", hours: 1.0 }, { task: "Laminate", hours: 2.5 }] }]]) },
    mutations: (mutation) => ({
        // The works' own orders' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const sheetSources = example({
    keywords: ["Sheet", "Sheet.group", "Record.bind", "sources", "source tag", "label", "icon", "e3.recordComposite", "composite", "loaded row", "read only", "locked", "origin", "band", "line"],
    description: "A grouped Sheet over a composite record: each loaded order's band names the system it came from — a long label trimmed to fit, or an icon — and says why under the cell where an edit of it or of one of its steps is tried; the works' own order is edited, its steps moved and added to as in any Sheet",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const orders = $.let(Record.bind(sourcedOrders, {
                sources: { erp: variant("label", "Group order management"), shop: variant("icon", { prefix: "fas", name: "store" }) },
            }));
            return (
                <Box height="520px">
                    <Sheet
                        name="sheetSources"
                        record={orders}
                        inspector
                        group={Sheet.group(SourcedOrder, "steps", { title: "customer", noun: { singular: "order", plural: "orders" } })}
                        columns={{
                            task:  Sheet.column.text(SourcedStep, { header: "Step", width: "240px" }),
                            hours: Sheet.column.quantity(SourcedStep, { header: "Hours", width: "96px" }),
                        }}
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
