/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A rail that narrows nested rows (#1830), what is checked of it without e3:
 * the example builds; and a series' function that reads a value bound in the
 * page's block — a set of the rail's choices — builds over rows read a page at
 * a time, walked where it stands, while the check still names a field of the
 * row such a function reads that a page carries empty (#1864). What the
 * canvas draws as the rail's choice moves is held on e3 in e3-ui-components
 * (`plan/frame/plan-nested-rail.dom.test.tsx`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { East, NullType, SetType, StringType, some, type BlockBuilder } from "@elaraai/east";
import { describeEast, Assert, TestImpl } from "@elaraai/east-node-std";
import { Slice } from "@elaraai/east-ui";
import { Data, Plan } from "@elaraai/e3-ui/internal";
import * as ex from "./plan-nested-rail.examples.js";
import * as grouped from "./plan-grouped.examples.js";

describeEast("Plan narrowing its nested rows by the rail — the examples (#1830)", (test) => {
    Assert.examples(test, { planNestedRail: ex.planNestedRail });
}, { platformFns: TestImpl });

/** The four weeks the halls' load is kept over. */
const AXIS = Plan.axis({ window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-11-02T00:00:00Z") }, resolution: "day" });

/** The halls as a rail's `rows` source, read lean a page at a time beside their nested series index. */
const lean = ($: BlockBuilder<NullType>) => $.let(Slice.bindRecords("spec.nestedRail", {
    rows: {
        source: Data.bindPaged(ex.planRailHalls, { indexes: ["plan_rail_halls_by_name", "plan_rail_halls_by_line", "plan_rail_halls_in_time"] }),
        fields: { line: { label: "Line" } },
        search: ["line"],
    },
}));

/** What a Plan built in a page's block is refused with; empty where it builds. */
function refusal(build: ($: BlockBuilder<NullType>) => unknown): string {
    try {
        East.function([], NullType, ($) => { build($); });
    } catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
    return "";
}

describe("a series' function reading a value bound in the page's block, over rows read a page at a time (#1864)", () => {
    test("a match reading a set bound with $.const in the page's block builds over rows read lean beside their nested series index", () => {
        assert.equal(refusal(($) => {
            const slice = lean($);
            const chosen = $.const(new Set(["L-2.1"]), SetType(StringType));
            return Plan.Payload({
                slice: { slice }, axis: AXIS,
                series: [Plan.series.group(ex.RailHall, {
                    key: "halls", title: "Halls", label: (hall) => hall.name,
                    children: Plan.children("lines", [Plan.series.group(ex.RailLine, {
                        key: "lines", title: "Lines", label: (line) => line.name,
                        match: (_line, key) => chosen.size().equal(0n).or(() => chosen.has(key)),
                        children: Plan.children("presses", [Plan.series.heat(ex.RailPress, {
                            key: "presses", title: "Presses", label: (press) => press.name,
                            cells: Plan.heatCells(Plan.values("load", (load) => ({ value: some(load) })), { min: 0, max: 1 }),
                        })]),
                    })]),
                })],
            } as never);
        }), "");
    });

    test("so does one over rows read a page at a time with no nested series index", () => {
        assert.equal(refusal(($) => {
            const slice = $.let(Slice.bindRecords("spec.nestedRail.halls", {
                rows: { source: Data.bindPaged(grouped.planSeriesHalls, { indexes: ["plan_series_halls_by_name"] }), fields: { name: { label: "Hall" } }, search: ["name"] },
            }));
            const chosen = $.const(new Set(["L-102-1"]), SetType(StringType));
            return Plan.Payload({
                slice: { slice }, axis: AXIS,
                series: [Plan.series.group(grouped.SeriesHall, {
                    key: "halls", title: "Halls", label: (hall) => hall.name,
                    children: Plan.children("lines", [Plan.series.group(grouped.SeriesLine, {
                        key: "lines", title: "Lines", label: (line) => line.name,
                        match: (_line, key) => chosen.size().equal(0n).or(() => chosen.has(key)),
                        children: Plan.children("presses", [Plan.series.resources(grouped.SeriesPress, { key: "presses", title: "Presses", label: (press) => press.name })]),
                    })]),
                })],
            } as never);
        }), "");
    });

    test("the check still names a field of the row a function reads that a page carries empty, the function reading a value of the page's beside it", () => {
        assert.equal(refusal(($) => {
            const slice = lean($);
            const prefix = $.const("Press ");
            return Plan.Payload({
                slice: { slice }, axis: AXIS,
                series: [Plan.series.group(ex.RailHall, {
                    key: "halls", title: "Halls", label: (hall) => hall.name,
                    children: Plan.children("lines", [Plan.series.group(ex.RailLine, {
                        key: "lines", title: "Lines", label: (line) => line.name,
                        children: Plan.children("presses", [Plan.series.heat(ex.RailPress, {
                            key: "presses", title: "Presses", label: (press) => prefix.concat(East.print(press.load.size())),
                            cells: Plan.heatCells(Plan.values("load", (load) => ({ value: some(load) })), { min: 0, max: 1 }),
                        })]),
                    })]),
                })],
            } as never);
        }), 'Plan: series "presses" reads "load" in a function (label), and its rows are paged — a page carries each row without its ' +
            "collections: read the row's own fields in label");
    });
});
