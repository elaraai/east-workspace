/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A paged record-backed `<Chart>` inside `<Reactive>` stays stable across a
 * Save (revision move): while the new revision's paged read is in flight, the
 * previous bars remain mounted (no empty-chart flash), swap atomically once
 * the new revision lands, and still clear immediately to 0 bars when the new
 * revision genuinely has 0 rows or a filter excludes all rows.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import {
    ArrayType, DictType, East, Expr, FloatType, FunctionType, NullType, OptionType, PatchType, SortedMap, StringType, StructType,
    compareFor, diffFor, encodeBeast2For, none, printFor, some, type EastType, type ExprType, type ValueTypeOf, type VariantType,
} from "@elaraai/east";
import { Button, Chart, Match, Reactive, RecordSliceReadType, Stack, State, Text, UIComponentType, bindRecord, recordSliceReadPlatform } from "@elaraai/east-ui/internal";
import { EastChakraComponent, getRegisteredPlatformImplementations, system } from "@elaraai/east-ui-components";
import { getStore } from "@elaraai/east-ui-components/internal";
import { Data, Record } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/bind/data/data";
import type { E3Request } from "../e3-web.test-utils.js";
import { act, e3Harness, settle } from "../e3-web-mount.test-utils.js";

const h = e3Harness({ "bind/data/data": ex }, { measure: false });

const compareString = compareFor(StringType);
const printString = printFor(StringType);
const encodeFilter = encodeBeast2For(OptionType(StringType));
const FILTER_KEY = "paged-chart.status-filter";
const SLICE_KEY = "paged-chart.orders-slice";
const ORDERS_DATASET = "records.work_orders";

const BucketType = StructType({ status: StringType, count: FloatType });

type Order = ValueTypeOf<typeof ex.WorkOrderRow>;

function orderOf(n: number, status: string): Order {
    return {
        site: "North",
        title: `Order ${n}`,
        crew: "Mech A",
        status,
        due: new Date(Date.UTC(2026, 8, 1) + n * 60_000),
    };
}

/** A reactive bar chart reading `Data.bindPaged(workOrders, { index: "by_status", join: true })` with an optional State status filter. */
const chartProgram = East.function([], UIComponentType, (_$) =>
    Reactive.Root(East.function([], UIComponentType, ($) => {
        const orders = $.let(Data.bindPaged(ex.workOrders, { index: "by_status", join: true }));
        const statusFilter = $.let(State.bind([OptionType(StringType)], FILTER_KEY, none));
        const wanted = $.let(statusFilter.read());
        const totalOpt = $.let(orders.total());
        const pageOpt = $.let(totalOpt.match({
            some: (_$2, n) => orders.page(0n, n),
            none: () => orders.page(0n, 1n),
        }));
        const buckets = $.let([], ArrayType(BucketType));
        $.match(pageOpt, {
            some: ($2, entries) => {
                const byStatus = $2.let(new Map<string, number>(), DictType(StringType, FloatType));
                $2.for(entries, ($3, entry) => {
                    $3.match(entry.row, {
                        some: ($4, row) => {
                            const matches = $4.let(wanted.match({
                                some: (_$5, s) => row.status.equal(s),
                                none: () => true,
                            }));
                            $4.if(matches, ($5) => {
                                $5(byStatus.merge(row.status, 1.0, (_$6, existing, inc) => existing.add(inc), () => 0.0));
                            });
                        },
                    });
                });
                const out = $2.let([], ArrayType(BucketType));
                $2.for(byStatus, ($3, val, key) => {
                    $3(out.append([{ status: key, count: val }]));
                });
                $2.assign(buckets, out);
            },
        });
        return Chart.Root(Chart.Column(buckets, { x: (r) => r.status, y: (r) => r.count }), {
            width: 480,
            height: 220,
        });
    })),
);

const sliceHandleProgram = East.function([], undefined, ($) => {
    const orders = $.let(Data.bindPaged(ex.workOrders, { indexes: ["by_status"] }));
    return bindRecord(SLICE_KEY, orders, {
        fields: { status: { label: "Status", hints: ["open", "late", "planned"] } },
    });
});

const SliceEntriesType = ((((Expr.type(sliceHandleProgram) as FunctionType).output as StructType).fields["pageWhere"] as FunctionType).output as VariantType).cases["some"] as ArrayType<StructType<{ row: OptionType<typeof ex.WorkOrderRow> }>>;

/** A reactive bar chart reading the same record through `Slice` + `recordSliceReadPlatform` (`PagedScan`). */
const scanChartProgram = East.function([], UIComponentType, (_$) =>
    Reactive.Root(East.function([], UIComponentType, ($) => {
        const orders = $.let(Data.bindPaged(ex.workOrders, { indexes: ["by_status"] }));
        const slice = $.let(bindRecord(SLICE_KEY, orders, {
            fields: { status: { label: "Status", hints: ["open", "late", "planned"] } },
        }));
        const state = $.let(slice.read());
        const readSpec = $.let({ where: state.where, area: none }, RecordSliceReadType);
        const entriesOpt = $.let(recordSliceReadPlatform(
            [SliceEntriesType as EastType],
            slice.data.id,
            slice.data.revision,
            slice.countWhere,
            slice.pageWhere,
            readSpec,
        ));
        const buckets = $.let([], ArrayType(BucketType));
        $.match(entriesOpt, {
            some: ($2, entries) => {
                const typedEntries = entries as unknown as ExprType<typeof SliceEntriesType>;
                const byStatus = $2.let(new Map<string, number>(), DictType(StringType, FloatType));
                $2.for(typedEntries, ($3, entry) => {
                    $3.match(entry.row, {
                        some: ($4, row) => {
                            $4(byStatus.merge(row.status, 1.0, (_$5, existing, inc) => existing.add(inc), () => 0.0));
                        },
                    });
                });
                const out = $2.let([], ArrayType(BucketType));
                $2.for(byStatus, ($3, val, key) => {
                    $3(out.append([{ status: key, count: val }]));
                });
                $2.assign(buckets, out);
            },
        });
        return Chart.Root(Chart.Column(buckets, { x: (r) => r.status, y: (r) => r.count }), {
            width: 480,
            height: 220,
        });
    })),
);

const isIndexPage = (request: E3Request) =>
    request.kind === "page" && request.dataset === ORDERS_DATASET && request.query.get("index") === "by_status";

describe("paged record-backed chart holds bars across revision moves", () => {
    test("direct Data.bindPaged chart keeps previous bars while new revision fetch is in flight, swaps atomically on settle, and clears on 0 rows or empty filter", async () => {
        // Seed 2 status buckets: "open" (2 rows) and "late" (1 row).
        await h.patch(ex.workOrders, new SortedMap<string, Order>([
            ["WO-1", orderOf(1, "open")],
            ["WO-2", orderOf(2, "open")],
            ["WO-3", orderOf(3, "late")],
        ], compareString));

        await h.install({ fn: chartProgram });
        const uiValue = East.compile(chartProgram, getRegisteredPlatformImplementations())() as ValueTypeOf<typeof UIComponentType>;

        const { container } = render(
            <ChakraProvider value={system}>
                <EastChakraComponent value={uiValue} storageKey="paged-chart-rev" />
            </ChakraProvider>,
        );

        const bars = () => container.querySelectorAll(".visx-bar");

        // Initial load settles with 2 bars ("late", "open").
        await waitFor(() => expect(bars()).toHaveLength(2), { timeout: 10_000 });
        await settle();

        // Revision advance (Save): hold the new revision's index page fetches in flight.
        const heldRev2 = h.e3.hold(isIndexPage);
        await h.patch(ex.workOrders, new SortedMap<string, Order>([
            ["WO-1", orderOf(1, "open")],
            ["WO-2", orderOf(2, "open")],
            ["WO-3", orderOf(3, "late")],
            ["WO-4", orderOf(4, "planned")],
        ], compareString));
        await settle();

        // While the new revision's fetch is in flight, the previous 2 bars MUST remain visible (no empty flash).
        expect(heldRev2.held).toBeGreaterThan(0);
        expect(bars()).toHaveLength(2);

        // Release the probe & full window for rev 2: bars swap atomically to 3 buckets ("late", "open", "planned").
        await act(async () => { heldRev2.release(); });
        await settle();
        await waitFor(() => expect(bars()).toHaveLength(3), { timeout: 10_000 });

        // Revision advance to genuinely 0 rows (delete all rows): holds previous 3 bars while in flight, then clears to 0 on settle.
        const heldRev3 = h.e3.hold(isIndexPage);
        await h.patch(ex.workOrders, new SortedMap<string, Order>([], compareString));
        await settle();
        expect(heldRev3.held).toBeGreaterThan(0);
        expect(bars()).toHaveLength(3);

        await act(async () => { heldRev3.release(); });
        await settle();
        await waitFor(() => expect(bars()).toHaveLength(0), { timeout: 10_000 });

        // Restore 2 buckets, wait for 2 bars, then apply a filter excluding all rows -> clears immediately to 0 bars.
        await h.patch(ex.workOrders, new SortedMap<string, Order>([
            ["WO-1", orderOf(1, "open")],
            ["WO-2", orderOf(2, "open")],
            ["WO-3", orderOf(3, "late")],
        ], compareString));
        await waitFor(() => expect(bars()).toHaveLength(2), { timeout: 10_000 });
        await settle();

        act(() => {
            getStore().write(FILTER_KEY, encodeFilter(some("nonexistent")));
        });
        await settle();
        expect(bars()).toHaveLength(0);
    });

    test("record-slice PagedScan chart holds bars across Save, swaps atomically, and clears immediately when Slice filter excludes all rows", async () => {
        await h.patch(ex.workOrders, new SortedMap<string, Order>([
            ["WO-1", orderOf(1, "open")],
            ["WO-2", orderOf(2, "open")],
            ["WO-3", orderOf(3, "late")],
        ], compareString));

        await h.install({ fn: scanChartProgram });
        const compiledSlice = East.compile(sliceHandleProgram, getRegisteredPlatformImplementations())() as { choose: (field: string, values: string[]) => unknown };
        const uiValue = East.compile(scanChartProgram, getRegisteredPlatformImplementations())() as ValueTypeOf<typeof UIComponentType>;

        const { container } = render(
            <ChakraProvider value={system}>
                <EastChakraComponent value={uiValue} storageKey="paged-scan-chart-rev" />
            </ChakraProvider>,
        );

        const bars = () => container.querySelectorAll(".visx-bar");
        await waitFor(() => expect(bars()).toHaveLength(2), { timeout: 10_000 });
        await settle();

        // Revision advance: hold raw page fetches on rev 2 -> previous 2 bars stay mounted while in flight.
        const isAnyPage = (request: E3Request) => request.kind === "page" && request.dataset === ORDERS_DATASET;
        const heldRev2 = h.e3.hold(isAnyPage);
        await h.patch(ex.workOrders, new SortedMap<string, Order>([
            ["WO-1", orderOf(1, "open")],
            ["WO-2", orderOf(2, "open")],
            ["WO-3", orderOf(3, "late")],
            ["WO-4", orderOf(4, "planned")],
        ], compareString));
        await settle();

        expect(heldRev2.held).toBeGreaterThan(0);
        expect(bars()).toHaveLength(2);

        // Release rev 2 -> swaps atomically to 3 bars.
        await act(async () => { heldRev2.release(); });
        await settle();
        await waitFor(() => expect(bars()).toHaveLength(3), { timeout: 10_000 });

        // Narrow Slice filter to a status with 0 matching rows -> clears to 0 bars once settled.
        act(() => { compiledSlice.choose("status", [printString("nonexistent")]); });
        await settle();
        await waitFor(() => expect(bars()).toHaveLength(0), { timeout: 10_000 });
    });

    test("Record.bind Save + Data.bindPaged chart in the same Reactive keeps editing UI live while chart holds bars, and mid-flight filter clears immediately", async () => {
        const initialRows = new SortedMap<string, Order>([
            ["WO-1", orderOf(1, "open")],
            ["WO-2", orderOf(2, "late")],
        ], compareString);
        const afterRows = new SortedMap<string, Order>([
            ["WO-1", orderOf(1, "open")],
            ["WO-2", orderOf(2, "late")],
            ["WO-4", orderOf(4, "planned")],
        ], compareString);
        const ordersDictType = DictType(StringType, ex.WorkOrderRow);
        const patchValue = diffFor(ordersDictType)(initialRows, afterRows);
        const combinedProgram = East.function([], UIComponentType, (_$) =>
            Reactive.Root(East.function([], UIComponentType, ($) => {
                const rec = $.let(Record.bind(ex.workOrders, ["patch"]));
                const orders = $.let(Data.bindPaged(ex.workOrders, { index: "by_status", join: true }));
                const statusFilter = $.let(State.bind([OptionType(StringType)], FILTER_KEY, none));
                const wanted = $.let(statusFilter.read());
                const totalOpt = $.let(orders.total());
                const pageOpt = $.let(totalOpt.match({
                    some: (_$2, n) => orders.page(0n, n),
                    none: () => orders.page(0n, 1n),
                }));
                const buckets = $.let([], ArrayType(BucketType));
                const pageLabel = $.let("loading");
                $.match(pageOpt, {
                    some: ($2, entries) => {
                        $2.assign(pageLabel, "ready");
                        const byStatus = $2.let(new Map<string, number>(), DictType(StringType, FloatType));
                        $2.for(entries, ($3, entry) => {
                            $3.match(entry.row, {
                                some: ($4, row) => {
                                    const matches = $4.let(wanted.match({
                                        some: (_$5, s) => row.status.equal(s),
                                        none: () => true,
                                    }));
                                    $4.if(matches, ($5) => {
                                        $5(byStatus.merge(row.status, 1.0, (_$6, existing, inc) => existing.add(inc), () => 0.0));
                                    });
                                },
                            });
                        });
                        const out = $2.let([], ArrayType(BucketType));
                        $2.for(byStatus, ($3, val, key) => {
                            $3(out.append([{ status: key, count: val }]));
                        });
                        $2.assign(buckets, out);
                    },
                });
                const patchArg = East.value(patchValue, PatchType(ordersDictType));
                return Stack.Root([
                    Text.Root(pageLabel),
                    Button.Root("Save Planned", {
                        onClick: East.function([], NullType, ($2) => { $2(rec.mutate.patch(patchArg)); }),
                    }),
                    Chart.Root(Chart.Column(buckets, { x: (r) => r.status, y: (r) => r.count }), {
                        width: 480,
                        height: 220,
                    }),
                ]);
            })),
        );

        await h.patch(ex.workOrders, initialRows);

        await h.install({ fn: combinedProgram });
        const uiValue = East.compile(combinedProgram, getRegisteredPlatformImplementations())() as ValueTypeOf<typeof UIComponentType>;
        const { container } = render(
            <ChakraProvider value={system}>
                <EastChakraComponent value={uiValue} storageKey="paged-chart-record-save" />
            </ChakraProvider>,
        );

        const bars = () => container.querySelectorAll(".visx-bar");
        await waitFor(() => expect(bars()).toHaveLength(2), { timeout: 10_000 });
        expect(container.textContent).toContain("ready");
        await settle();

        // Click Save via Record.bind while holding the new revision's index page fetches:
        // - Live sibling UI sees `loading` immediately (Reactive is NEVER frozen!)
        // - Chart bars STAY mounted across Record.bind settlement & status poll (no 0-bar flash!)
        const heldRev2 = h.e3.hold(isIndexPage);
        await act(async () => {
            fireEvent.click(within(container).getByRole("button", { name: "Save Planned" }));
        });
        await settle();

        expect(heldRev2.held).toBeGreaterThan(0);
        expect(container.textContent).toContain("loading");
        expect(bars()).toHaveLength(2);

        // Changing a State.bind filter while rev 2 is STILL in flight clears the chart immediately!
        act(() => {
            getStore().write(FILTER_KEY, encodeFilter(some("nonexistent")));
        });
        await settle();
        expect(bars()).toHaveLength(0);

        // Clear the filter, release rev 2 -> chart swaps to all 3 buckets ("late", "open", "planned").
        act(() => {
            getStore().write(FILTER_KEY, encodeFilter(none));
        });
        await act(async () => { heldRev2.release(); });
        await settle();
        await waitFor(() => expect(bars()).toHaveLength(3), { timeout: 10_000 });
        expect(container.textContent).toContain("ready");
    });

    test("Match on a paged read still shows its explicit none loading branch during revision moves", async () => {
        const matchProgram = East.function([], UIComponentType, (_$) =>
            Reactive.Root(East.function([], UIComponentType, ($) => {
                const orders = $.let(Data.bindPaged(ex.workOrders, { index: "by_status", join: true }));
                return Match.Root({
                    on: orders.page(0n, 10n),
                    cases: {
                        none: () => Text.Root("Loading orders..."),
                        some: () => Text.Root("Orders loaded"),
                    },
                });
            })),
        );

        await h.patch(ex.workOrders, new SortedMap<string, Order>([
            ["WO-1", orderOf(1, "open")],
        ], compareString));

        await h.install({ fn: matchProgram });
        const uiValue = East.compile(matchProgram, getRegisteredPlatformImplementations())() as ValueTypeOf<typeof UIComponentType>;
        const { container } = render(
            <ChakraProvider value={system}>
                <EastChakraComponent value={uiValue} storageKey="paged-match-live" />
            </ChakraProvider>,
        );

        await waitFor(() => expect(container.textContent).toContain("Orders loaded"), { timeout: 10_000 });
        await settle();

        const heldRev2 = h.e3.hold(isIndexPage);
        await h.patch(ex.workOrders, new SortedMap<string, Order>([
            ["WO-1", orderOf(1, "open")],
            ["WO-2", orderOf(2, "late")],
        ], compareString));
        await settle();

        expect(heldRev2.held).toBeGreaterThan(0);
        expect(container.textContent).toContain("Loading orders...");

        await act(async () => { heldRev2.release(); });
        await settle();
        await waitFor(() => expect(container.textContent).toContain("Orders loaded"), { timeout: 10_000 });
    });
});
