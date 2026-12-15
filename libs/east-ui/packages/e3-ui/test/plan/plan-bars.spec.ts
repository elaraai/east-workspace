/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Unit tests for `Plan.barCells` (#1983): IR construction, defaults, beast2
 * round-trip, `Plan.values` + per-row capacity accessors, `nestedSeries`
 * shading contract, and refusal of invalid combinations.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    DateTimeType, DictType, East, FloatType, SortedMap, StringType, StructType,
    compareFor, decodeBeast2For, encodeBeast2For, none, some, variant, type EastIR,
} from "@elaraai/east";
import { Format, UIComponentType } from "@elaraai/east-ui";
import { Data, Plan, PlanPayloadType, deriveManifest } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import { refusingPlatform } from "../refusing-platform.js";
import * as ex from "./plan-bars.examples.js";

const compareString = compareFor(StringType);

describe("Plan.barCells examples", () => {
    test(ex.planBarCells.description, () => {
        const manifest = deriveManifest(ex.planBarCells.fn);
        assert.deepEqual(manifest.paths, [ex.planDepotZones.path]);
        assert.equal(manifest.pages.length, 0);
        const component = (ex.planBarCells.fn.toIR() as EastIR<[], typeof UIComponentType>).compile([])();
        assert.equal(decodeBeast2For(UIComponentType)(encodeBeast2For(UIComponentType)(component)).type, component.type);
    });

    test(ex.planPagedBarCells.description, () => {
        const manifest = deriveManifest(ex.planPagedBarCells.fn);
        assert.deepEqual(manifest.pages, [ex.planPagedDepotZones.path]);
        assert.equal(manifest.paths.length, 0);
        const component = (ex.planPagedBarCells.fn.toIR() as EastIR<[], typeof UIComponentType>).compile([])();
        assert.equal(decodeBeast2For(UIComponentType)(encodeBeast2For(UIComponentType)(component)).type, component.type);
    });
});

describe("Plan.barCells builder", () => {
    test("direct cells default fold='mean', outline=true when max is declared, false when omitted, and legend=true", () => {
        const day = new Date("2026-10-05T00:00:00Z");
        const fn = East.function([], Plan.Types.HeatCells, () => Plan.barCells([
            East.value({
                at: Plan.at.time(day),
                values: new SortedMap([["a", 10], ["b", 20]], compareString),
                label: some("30"),
            }, Plan.Types.BarCell),
        ], {
            stages: [{ key: "a", label: "Alpha", color: "brand.solid" }, { key: "b" }],
            max: 50,
            warnAt: 45,
            format: Format.Number({ maximumFractionDigits: 0n }),
            legendTitle: "Load",
        }));
        const decoded = East.compile(fn, [])();
        assert.equal(decoded.type, "bars");
        assert.equal(decoded.value.cells.length, 1);
        assert.deepEqual(decoded.value.stages, [
            { key: "a", label: some("Alpha"), color: some("brand.solid") },
            { key: "b", label: none, color: none },
        ]);
        assert.deepEqual(decoded.value.max, some(50));
        assert.deepEqual(decoded.value.warnAt, some(45));
        assert.equal(decoded.value.outline, true);
        assert.deepEqual(decoded.value.fold, variant("mean", null));
        assert.equal(decoded.value.legend, true);
        assert.deepEqual(decoded.value.legendTitle, some("Load"));

        // Omitting `max` defaults `outline` to false.
        const noMax = East.compile(East.function([], Plan.Types.HeatCells, () => Plan.barCells([], { legend: false })), [])();
        assert.equal(noMax.type, "bars");
        assert.equal(noMax.value.outline, false);
        assert.equal(noMax.value.legend, false);
        assert.deepEqual(noMax.value.max, none);
    });

    test("refuses per-row max/warnAt callback without Plan.values(...)", () => {
        assert.throws(
            () => Plan.barCells([], { max: ((row: unknown) => row) as never }),
            /Plan\.barCells: a per-row `max` function requires Plan\.values/,
        );
        assert.throws(
            () => Plan.barCells([], { warnAt: ((row: unknown) => row) as never }),
            /Plan\.barCells: a per-row `warnAt` function requires Plan\.values/,
        );
    });

    test("nestedSeries over Dict<DateTime, Dict<String, Float>> shades by bars fold past the cap and validates per-row max accessors", () => {
        const built = East.function([], PlanPayloadType, ($) => {
            const zones = $.let(Data.bindPaged(ex.planPagedDepotZones, {
                indexes: ["plan_paged_depot_zones_by_name", "plan_paged_depot_zones_in_time"],
            }));
            return Plan.Payload({
                axis: Plan.axis({
                    window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-19T00:00:00Z") },
                    resolution: "day",
                    resolutions: ["day", "week"],
                }),
                data: zones,
                series: [
                    Plan.series.group(ex.DepotZone, {
                        key: "zones", title: "Depots", label: (zone) => zone.name,
                        summary: Plan.barCells(
                            Plan.values("stock", (values) => ({ values })),
                            { max: (zone) => zone.capacity, warnAt: (zone) => zone.capacity.multiply(0.9), fold: "mean" },
                        ),
                        children: Plan.children("bays", [Plan.series.heat(ex.DepotBay, {
                            key: "bays", title: "Bays", label: (bay) => bay.name,
                            cells: Plan.barCells(
                                Plan.values("stock", (values) => ({ values })),
                                { max: (bay) => bay.capacity, fold: "sum" },
                            ),
                        })]),
                    }),
                ],
            });
        });
        const payload = East.compile(built, refusingPlatform)();
        assert.equal(payload.plan.nested.type, "some");
        const uses = payload.plan.nested.value.uses;
        assert.equal(uses.length, 2);
        // Stacked bar values shade via per-key summary totals using each series' declared fold (#1983).
        assert.deepEqual(uses[0]!.shade, variant("bars", variant("mean", null)));
        assert.deepEqual(uses[1]!.shade, variant("bars", variant("sum", null)));

        // Accessing an emptied collection inside `max` is refused by checkPlanNested.
        const BadRow = StructType({
            name: StringType,
            stock: DictType(DateTimeType, DictType(StringType, FloatType)),
        });
        const badRec = e3.record("plan_bars_bad_rec", DictType(StringType, BadRow), {
            indexes: (idx) => ({
                by_name: idx.on(["name"]),
                in_time: idx.nestedSeries({ collections: { stock: idx.nestedSeries.values() }, tile: "day", summary: ["week"] }),
            }),
        });
        assert.throws(() => {
            East.function([], UIComponentType, ($) => {
                const rows = $.let(Data.bindPaged(badRec, { indexes: ["by_name", "in_time"] }));
                return Plan({
                    id: "badBars",
                    data: rows,
                    axis: Plan.axis({ window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-12T00:00:00Z") }, resolution: "day" }),
                    series: [
                        Plan.series.heat(BadRow, {
                            key: "bad", title: "Bad", label: (r) => r.name,
                            cells: Plan.barCells(
                                Plan.values("stock", (values) => ({ values })),
                                { max: (r) => r.stock.size().toFloat() },
                            ),
                        }),
                    ],
                });
            });
        }, /stock/);
    });
});
