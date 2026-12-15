/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * Stacked vertical bar cells (`Plan.barCells`, #1983) on collapsed group
 * summary strips and data rows: a print works' material depots, each holding
 * four stock categories (`paper`, `board`, `ink`, `packaging`) daily against a
 * per-zone / per-bay pallet capacity.
 *
 * - `planBarCells` reads the depots whole (`Data.bind`): folded, each depot
 *   group's summary strip renders capacity-outlined stacked vertical bars with
 *   a docked bottom legend; open, each bay row renders its own stacked bars.
 * - `planPagedBarCells` reads the same depots a page at a time
 *   (`Data.bindPaged` + `index.nestedSeries.values()`), scaling every bar
 *   against its row's own `capacity` (`max: (row) => row.capacity`).
 *
 * @packageDocumentation
 */

import { DateTimeType, DictType, East, FloatType, SortedMap, StringType, StructType, compareFor, example, none, some } from "@elaraai/east";
import { Box, Format, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Data, Plan } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

// ============================================================================
// The material depots — per-day multi-category pallet loads against capacity
// ============================================================================

/** One storage bay: its name, pallet capacity, and daily pallets by material category. */
export const DepotBay = StructType({
    name: StringType,
    capacity: FloatType,
    stock: DictType(DateTimeType, DictType(StringType, FloatType)),
});

/** One depot zone: its name, total pallet capacity, daily category totals, and its bays. */
export const DepotZone = StructType({
    name: StringType,
    capacity: FloatType,
    stock: DictType(DateTimeType, DictType(StringType, FloatType)),
    bays: DictType(StringType, DepotBay),
});

/** The depot zones, by key. */
export const DepotZones = DictType(StringType, DepotZone);

const compareDate = compareFor(DateTimeType);
const compareString = compareFor(StringType);

const DEPOT_START = new Date("2026-10-05T00:00:00Z");
const DEPOT_DAYS = 14;

/** Build deterministic daily `{ paper, board, ink, packaging }` pallet loads against `capacity`. */
function makeDepotSeries(capacity: number, baseFill: number, phase: number, overDay?: number): Map<Date, Map<string, number>> {
    const out = new SortedMap<Date, Map<string, number>>([], compareDate);
    for (let d = 0; d < DEPOT_DAYS; d++) {
        const day = new Date(DEPOT_START.getTime() + d * 86_400_000);
        const fill = d === overDay
            ? 1.06
            : Math.max(0.25, Math.min(0.96, baseFill + 0.16 * Math.sin(d * 0.55 + phase) + 0.08 * Math.cos(d * 0.3 + phase)));
        const total = capacity * fill;
        const map = new SortedMap<string, number>([
            ["paper", Math.round(total * 0.42 * 10) / 10],
            ["board", Math.round(total * 0.28 * 10) / 10],
            ["ink", Math.round(total * 0.18 * 10) / 10],
            ["packaging", Math.round(total * 0.12 * 10) / 10],
        ], compareString);
        out.set(day, map);
    }
    return out;
}

/** Sum per-bay category series into the enclosing zone's daily category totals. */
function sumZoneSeries(bays: Map<string, { capacity: number; stock: Map<Date, Map<string, number>> }>): Map<Date, Map<string, number>> {
    const out = new SortedMap<Date, Map<string, number>>([], compareDate);
    for (let d = 0; d < DEPOT_DAYS; d++) {
        const day = new Date(DEPOT_START.getTime() + d * 86_400_000);
        const totals = new SortedMap<string, number>([], compareString);
        for (const bay of bays.values()) {
            const entries = bay.stock.get(day);
            if (entries === undefined) continue;
            for (const [k, v] of entries) {
                totals.set(k, Math.round(((totals.get(k) ?? 0) + v) * 10) / 10);
            }
        }
        out.set(day, totals);
    }
    return out;
}

/** Seed three material depots (North, Central, South) with six bays across two weeks. */
function buildDepotZones() {
    const makeZone = (name: string, specs: readonly [string, string, number, number, number, number?][]) => {
        const bays = new SortedMap<string, { name: string; capacity: number; stock: Map<Date, Map<string, number>> }>([], compareString);
        let capacity = 0;
        for (const [id, bayName, cap, baseFill, phase, overDay] of specs) {
            capacity += cap;
            bays.set(id, { name: bayName, capacity: cap, stock: makeDepotSeries(cap, baseFill, phase, overDay) });
        }
        return { name, capacity, stock: sumZoneSeries(bays), bays };
    };
    return new SortedMap([
        ["Z-1", makeZone("North depot", [
            ["N1", "Bay N1", 120, 0.72, 0.2, 3],
            ["N2", "Bay N2", 80, 0.68, 1.1, 3],
        ])],
        ["Z-2", makeZone("Central depot", [
            ["C1", "Bay C1", 160, 0.62, 1.7],
            ["C2", "Bay C2", 140, 0.84, 0.6, 5],
        ])],
        ["Z-3", makeZone("South depot", [
            ["S1", "Bay S1", 100, 0.54, 2.3],
            ["S2", "Bay S2", 100, 0.48, 0.9],
        ])],
    ], compareString);
}

/** The three material depots, read whole. */
export const planDepotZones = e3.record("plan_depot_zones", DepotZones, {
    initial: () => buildDepotZones(),
});

/** The same material depots with a nested series index over daily category dicts, read a page at a time. */
export const planPagedDepotZones = e3.record("plan_paged_depot_zones", DepotZones, {
    initial: () => buildDepotZones(),
    indexes: (index) => ({
        plan_paged_depot_zones_by_name: index.on(["name"]),
        plan_paged_depot_zones_in_time: index.nestedSeries({
            collections: {
                stock: index.nestedSeries.values(),
                bays: index.nestedSeries.rows({ stock: index.nestedSeries.values() }),
            },
            tile: "day",
            summary: ["week", "month"],
        }),
    }),
});

/** Ordered stock categories stacked bottom-to-top and shown in the docked bottom legend. */
const MATERIAL_STAGES = [
    { key: "paper", label: "Paper", color: "brand.solid" },
    { key: "board", label: "Board", color: "accent.teal" },
    { key: "ink", label: "Ink", color: "accent.orange" },
    { key: "packaging", label: "Packaging", color: "accent.purple" },
] as const;

// ============================================================================
// planBarCells — stacked vertical bars on group summary strips and bay rows
// ============================================================================

/**
 * Stacked vertical bar cells (`Plan.barCells`) on collapsed group summary
 * strips and child heat rows. Each depot zone's folded strip draws daily
 * category stacks scaled against the zone's pallet capacity (`max`) inside a
 * capacity outline (`outline: true`), highlighting cells at 90% (`warnAt`) and
 * above 100%, with a deduplicated legend docked above the footer. Expanding a
 * depot reveals its bays, each showing its own stacked breakdown.
 */
export const planBarCells = example({
    keywords: [
        "Plan", "Plan.barCells", "stacked bar", "bar cells", "stacked vertical bars", "group summary",
        "Plan.series.group", "Plan.series.heat", "capacity", "outline", "warnAt", "legend", "legendTitle",
        "stages", "composition", "breakdown", "depots", "bays", "Data.bind", "e3.record",
    ],
    description: "Stacked vertical bar cells (Plan.barCells) on collapsed group summary strips and expanded bay rows — each depot's folded strip shows daily category stacks (paper, board, ink, packaging) scaled against its pallet capacity inside an outline with warn/overflow rings and a docked bottom legend; opening a depot reveals its bays' own stacked bars",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{($) => {
            const zones = $.let(Data.bind(planDepotZones));
            return <Box width="100%" height="440px"><Plan id="planBarCells" data={zones}
                axis={Plan.axis({
                    window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-19T00:00:00Z") },
                    resolution: "day",
                    resolutions: ["day", "week"],
                    now: new Date("2026-10-12T09:00:00Z"),
                })}
                series={[
                    Plan.series.group(DepotZone, {
                        key: "zones", title: "Depots", label: (zone) => zone.name, collapsed: true,
                        summary: (zone) => Plan.barCells(
                            zone.stock.toArray((_$2, values, at) => East.value({
                                at: Plan.at.time(at), values, label: none,
                            }, Plan.Types.BarCell)),
                            {
                                stages: MATERIAL_STAGES,
                                max: zone.capacity,
                                warnAt: zone.capacity.multiply(0.9),
                                outline: true,
                                fold: "mean",
                                format: Format.Number({ maximumFractionDigits: 1n }),
                                legendTitle: "Stock by material",
                            },
                        ),
                        children: Plan.children("bays", [Plan.series.heat(DepotBay, {
                            key: "bays", title: "Bays", label: (bay) => bay.name, id: true,
                            stacked: true, sub: (bay) => some(East.str`${bay.capacity} pallets`),
                            cells: (bay) => Plan.barCells(
                                bay.stock.toArray((_$2, values, at) => East.value({
                                    at: Plan.at.time(at), values, label: none,
                                }, Plan.Types.BarCell)),
                                {
                                    stages: MATERIAL_STAGES,
                                    max: bay.capacity,
                                    warnAt: bay.capacity.multiply(0.9),
                                    outline: true,
                                    fold: "mean",
                                    format: Format.Number({ maximumFractionDigits: 1n }),
                                    legendTitle: "Stock by material",
                                },
                            ),
                        })]),
                    }),
                ]}
                style={{ height: "fill" }} />
            </Box>;
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// planPagedBarCells — stacked bars read a cell at a time via nestedSeries
// ============================================================================

/**
 * Stacked vertical bar cells (`Plan.barCells`) bound to a paged record's
 * `index.nestedSeries.values()` over `Dict<DateTime, Dict<String, Float>>`,
 * using per-row `max: (row) => row.capacity` and `warnAt` accessors so every
 * depot and bay scales against its own capacity without reading the record
 * whole.
 */
export const planPagedBarCells = example({
    keywords: [
        "Plan", "Plan.barCells", "Plan.values", "paged", "Data.bindPaged", "index.nestedSeries",
        "index.nestedSeries.values", "stacked bar", "group summary", "per-row capacity", "max",
        "warnAt", "outline", "legend", "e3.record",
    ],
    description: "Stacked vertical bar cells (Plan.barCells) bound to a paged record's nested series index via Plan.values — each depot group and bay row scales its daily category stacks against its own capacity (max: (row) => row.capacity) read a page and cell at a time",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{($) => {
            const zones = $.let(Data.bindPaged(planPagedDepotZones, {
                indexes: ["plan_paged_depot_zones_by_name", "plan_paged_depot_zones_in_time"],
            }));
            return <Box width="100%" height="440px"><Plan id="planPagedBarCells" data={zones}
                axis={Plan.axis({
                    window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-19T00:00:00Z") },
                    resolution: "day",
                    resolutions: ["day", "week"],
                    now: new Date("2026-10-12T09:00:00Z"),
                })}
                series={[
                    Plan.series.group(DepotZone, {
                        key: "zones", title: "Depots", label: (zone) => zone.name, collapsed: true,
                        summary: Plan.barCells(
                            Plan.values("stock", (values) => ({ values })),
                            {
                                stages: MATERIAL_STAGES,
                                max: (zone) => zone.capacity,
                                warnAt: (zone) => zone.capacity.multiply(0.9),
                                outline: true,
                                fold: "mean",
                                format: Format.Number({ maximumFractionDigits: 1n }),
                                legendTitle: "Stock by material",
                            },
                        ),
                        children: Plan.children("bays", [Plan.series.heat(DepotBay, {
                            key: "bays", title: "Bays", label: (bay) => bay.name, id: true,
                            stacked: true, sub: (bay) => some(East.str`${bay.capacity} pallets`),
                            cells: Plan.barCells(
                                Plan.values("stock", (values) => ({ values })),
                                {
                                    stages: MATERIAL_STAGES,
                                    max: (bay) => bay.capacity,
                                    warnAt: (bay) => bay.capacity.multiply(0.9),
                                    outline: true,
                                    fold: "mean",
                                    format: Format.Number({ maximumFractionDigits: 1n }),
                                    legendTitle: "Stock by material",
                                },
                            ),
                        })]),
                    }),
                ]}
                style={{ height: "fill" }} />
            </Box>;
        }}</Reactive>
    )),
    inputs: [],
});
