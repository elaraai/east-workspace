/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A rail that narrows nested rows (#1830): the print works' halls, each
 * holding its lines and each line its presses, one record whose entries are
 * the halls, read lean a page at a time beside its nested series index. The
 * rail narrows the halls by a line or a press (`index.keys`); the page reads
 * the rail's choices in its own block and hands them to the lines' and the
 * presses' `match`, so a line chosen draws its presses alone, and a press
 * chosen draws itself under its hall and its line. The Plan is built again at
 * each choice: the page's block reads the rail's state.
 *
 * @packageDocumentation
 */

import { DateTimeType, DictType, East, FloatType, IntegerType, SetType, StringType, StructType, example, some } from "@elaraai/east";
import { Box, Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Data, Plan } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** Monday 5 October 2026, where the presses' load starts. */
const RAIL_START = new Date("2026-10-05T00:00:00Z");

/** A press: its name, and its load each day, a share of the day. */
export const RailPress = StructType({ name: StringType, load: DictType(DateTimeType, FloatType) });
/** A line of a hall: its name, and its presses by key. */
export const RailLine = StructType({ name: StringType, presses: DictType(StringType, RailPress) });
/** A hall: its name, and its lines by key. */
export const RailHall = StructType({ name: StringType, lines: DictType(StringType, RailLine) });
/** The halls, by key. */
export const RailHalls = DictType(StringType, RailHall);

/**
 * `halls` halls, `H-1` on: two lines each, `L-1.1` on, three presses a line,
 * `P-1.1.1` on, each press's load every day of four weeks. A function of the
 * count alone.
 */
export const generateRailHalls = East.function([IntegerType], RailHalls, ($, halls) => {
    const start = $.const(RAIL_START);
    return East.Array.range(0n, halls).toDict(
        (_$2, h) => East.str`H-${h.add(1n)}`,
        (_$2, h) => ({
            name: East.str`Hall ${h.add(1n)}`,
            lines: East.Array.range(0n, 2n).toDict(
                (_$3, l) => East.str`L-${h.add(1n)}.${l.add(1n)}`,
                (_$3, l) => ({
                    name: East.str`Line ${h.add(1n)}.${l.add(1n)}`,
                    presses: East.Array.range(0n, 3n).toDict(
                        (_$4, p) => East.str`P-${h.add(1n)}.${l.add(1n)}.${p.add(1n)}`,
                        (_$4, p) => ({
                            name: East.str`Press ${h.add(1n)}.${l.add(1n)}.${p.add(1n)}`,
                            load: East.Array.range(0n, 28n).toDict(
                                (_$5, d) => start.addDays(d),
                                (_$5, d) => h.add(l).add(p).add(d).remainder(10n).toFloat().divide(10.0),
                            ),
                        }),
                    ),
                }),
            ),
        }),
    );
});

/**
 * Three halls of the works: six lines and eighteen presses, read lean a page
 * at a time, each press's load a day at a time through the nested series
 * index; a hall under each of its lines' keys and each of its presses', which
 * the rail narrows the halls by.
 */
export const planRailHalls = e3.record("plan_rail_halls", RailHalls, {
    initial: () => East.compile(generateRailHalls, [])(3n),
    indexes: (index) => ({
        // The halls by name: the rail's order.
        plan_rail_halls_by_name: index.on(["name"]),
        // A hall under each of its lines' keys: the rail's `line`.
        plan_rail_halls_by_line: index.keys(East.function([StringType, RailHall], SetType(StructType({ line: StringType })),
            (_$, _key, hall) => hall.lines.toSet((_$2, _line, line) => ({ line })))),
        // A hall under each of its presses' keys: the rail's `press`.
        plan_rail_halls_by_press: index.keys(East.function([StringType, RailHall], SetType(StructType({ press: StringType })),
            (_$, _key, hall) => hall.lines.flattenToSet((_$2, line) => line.presses.toSet((_$3, _press, press) => ({ press }))))),
        // Each press's load a day at a time, its totals by the month.
        plan_rail_halls_in_time: index.nestedSeries({
            collections: { lines: index.nestedSeries.rows({ presses: index.nestedSeries.rows({ load: index.nestedSeries.values() }) }) },
            tile: "day",
            summary: ["month"],
        }),
    }),
});

/**
 * A rail that narrows nested rows (#1830): the halls narrowed by a line or a
 * press through the rail's `rows` source, which finds the hall holding it, and
 * the nested rows by the same choice — the page reads the rail's choices in
 * its own block, each a set of keys bound with `$.const`, and hands them to the
 * lines' and the presses' `match`. A line chosen draws its hall, the line and
 * its presses; a press chosen, its hall, its line and the press; cleared,
 * every row, folded as it was. The Plan is built again at each choice, since
 * the page's block reads the rail's state; a block run again that reads the
 * same choices builds the same Plan, and the canvas reads nothing again.
 */
export const planNestedRail = example({
    keywords: [
        "Plan", "Slice.bindRecords", "rows", "rail", "nested rows", "match", "narrow nested rows", "read()", "where", "choices",
        "index.keys", "index.nestedSeries", "Data.bindPaged", "Plan.series.group", "Plan.children", "halls", "lines", "presses", "#1830",
    ],
    description: "A rail that narrows nested rows: the halls narrowed by a line or a press through index.keys, and the nested rows by the same choice — the page reads the rail's choices in its own block (slice.sources.rows.read().where), each a set of keys bound with $.const, and hands them to the lines' and the presses' match; a line chosen draws its hall, the line and its presses, a press its hall, its line and the press, and the Plan is built again at each choice",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const slice = $.let(Slice.bindRecords("ex.planNestedRail", {
                rows: {
                    source: Data.bindPaged(planRailHalls, {
                        indexes: ["plan_rail_halls_by_name", "plan_rail_halls_by_line", "plan_rail_halls_by_press", "plan_rail_halls_in_time"],
                    }),
                    label: "Halls", icon: { prefix: "fas", name: "industry" },
                    fields: { name: { label: "Hall" }, line: { label: "Line" }, press: { label: "Press" } },
                    search: ["name", "line", "press"],
                },
            }));
            // The rail's choices, read in the page's own block: each field's keys, as the rail writes them (`.east` text).
            // A line and a press are Set fields — a hall holds several of each (`index.keys`) — so the rail takes one
            // exact value of either, and never a range or a prefix, which the Slice refuses on a Set field: those arms
            // narrow nothing. Reading them builds the Plan again at each choice.
            const where = $.const(slice.sources.rows.read().where);
            const noKeys = $.const(new Set<string>(), SetType(StringType));
            const lines = $.const(where.tryGet("line").match({
                none: () => noKeys,
                some: (_$2, choice) => choice.match({
                    values: (_$3, keys) => keys.toSet((_$4, key) => key.parse(StringType)), range: () => noKeys, prefix: () => noKeys,
                }),
            }));
            const presses = $.const(where.tryGet("press").match({
                none: () => noKeys,
                some: (_$2, choice) => choice.match({
                    values: (_$3, keys) => keys.toSet((_$4, key) => key.parse(StringType)), range: () => noKeys, prefix: () => noKeys,
                }),
            }));
            return <Box width="100%" height="560px"><Plan id="planNestedRail" slice={{ slice }}
                axis={Plan.axis({ window: { min: RAIL_START, max: new Date("2026-11-02T00:00:00Z") }, resolution: "day", resolutions: ["day", "week", "month"] })}
                series={[Plan.series.group(RailHall, {
                    key: "halls", title: "Halls", label: (hall) => hall.name,
                    children: Plan.children("lines", [Plan.series.group(RailLine, {
                        key: "lines", title: "Lines", label: (line) => line.name,
                        // A line draws where no line is chosen or it is, and where no press is chosen or it holds one.
                        match: (line, key) => lines.size().equal(0n).or(() => lines.has(key))
                            .and(() => presses.size().equal(0n).or(() => line.presses.keys().isDisjointFrom(presses).not())),
                        children: Plan.children("presses", [Plan.series.heat(RailPress, {
                            key: "presses", title: "Presses", label: (press) => press.name,
                            // A press draws where no press is chosen, or it is.
                            match: (_press, key) => presses.size().equal(0n).or(() => presses.has(key)),
                            cells: Plan.heatCells(Plan.values("load", (load) => ({ value: some(load) })), { min: 0, max: 1 }),
                        })]),
                    })]),
                })]}
                style={{ height: "fill" }} />
            </Box>;
        }}</Reactive>
    )),
    inputs: [],
});
