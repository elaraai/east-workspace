/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, test, expect } from "vitest";
import { DateTimeType, StringType, SortedMap, compareFor, none, printFor, some, variant, type ValueTypeOf } from "@elaraai/east";
import { MAX_RECORD_SLICE_RUNS, type RecordSliceBindType, type RecordSliceChoiceType, type RecordSliceIndexType, type RecordTile } from "@elaraai/east-ui/internal";
import { totalsUnits } from "./horizon-totals.js";

type Bind = ValueTypeOf<RecordSliceBindType>;
type Choice = ValueTypeOf<RecordSliceChoiceType>;
type Index = ValueTypeOf<RecordSliceIndexType>;

const UNITS = ["day", "week", "month", "quarter", "year"] as const;
const text = printFor(StringType);
const dtText = printFor(DateTimeType);

function totalsIndex(name: string, tile: RecordTile, fields: readonly string[] = [], sets: readonly string[] = []): Index {
    return {
        name,
        fields: [...fields],
        sets: new Set(sets),
        structured: false,
        interval: none,
        area: none,
        series: none,
        summary: some(variant("totals", {
            from: "start",
            to: "end",
            tile: variant(tile, null),
        })),
        entries: false,
    };
}

function sourceWith(indexes: readonly Index[], entries: [string, Choice][] = []): Bind {
    const where = new SortedMap(entries, compareFor(StringType));
    return {
        key: "test.source",
        config: {
            indexes: [...indexes],
            fields: [],
            presets: [],
            search: [],
            range: some("start"),
            scope: none,
        },
        read: () => ({ where, preset: none, resolution: none }),
    } as unknown as Bind;
}

describe("totalsUnits", () => {
    test("returns empty for no sources", () => {
        expect(totalsUnits([], UNITS)).toEqual([]);
    });

    test("returns all unfiltered totals units when no narrowing is active", () => {
        const source = sourceWith([
            totalsIndex("jobs_day_totals", "day"),
            totalsIndex("jobs_week_totals", "week"),
            totalsIndex("jobs_team_week_totals", "week", ["team"]),
        ]);
        expect(totalsUnits([source], UNITS)).toEqual(["day", "week"]);
    });

    test("falls back to coarser served unit when finer unit only has unfiltered totals", () => {
        const source = sourceWith([
            totalsIndex("jobs_day_totals", "day"),
            totalsIndex("jobs_week_totals", "week"),
            totalsIndex("jobs_team_week_totals", "week", ["team"]),
        ], [["team", variant("values", [text("Day crew")])]]);
        // Unfiltered day totals cannot serve a team filter, so day is dropped and week remains available.
        expect(totalsUnits([source], UNITS)).toEqual(["week"]);
    });

    test("ignores the date window range choice on the totals start field", () => {
        const source = sourceWith([
            totalsIndex("jobs_day_totals", "day"),
            totalsIndex("jobs_team_week_totals", "week", ["team"]),
        ], [
            ["start", variant("range", { from: dtText(new Date("2026-11-18T00:00:00Z")), to: dtText(new Date("2026-12-02T00:00:00Z")) })],
            ["team", variant("values", [text("Day crew")])],
        ]);
        expect(totalsUnits([source], UNITS)).toEqual(["week"]);
    });

    test("returns empty when no totals index serves the active narrowing", () => {
        const source = sourceWith([
            totalsIndex("jobs_day_totals", "day"),
            totalsIndex("jobs_team_week_totals", "week", ["team"]),
        ], [["state", variant("values", [text("running")])]]);
        expect(totalsUnits([source], UNITS)).toEqual([]);
    });

    test("serves compound leading fields and rejects prefix or non-start range choices", () => {
        const indexes = [
            totalsIndex("jobs_team_state_week_totals", "week", ["team", "state"]),
            totalsIndex("jobs_team_month_totals", "month", ["team"]),
        ];
        const compound = sourceWith(indexes, [
            ["team", variant("values", [text("Day crew")])],
            ["state", variant("values", [text("running")])],
        ]);
        expect(totalsUnits([compound], UNITS)).toEqual(["week"]);

        const prefixed = sourceWith(indexes, [["team", variant("prefix", "Day")]]);
        expect(totalsUnits([prefixed], UNITS)).toEqual([]);

        const rangedOther = sourceWith(indexes, [
            ["team", variant("values", [text("Day crew")])],
            ["priority", variant("range", { from: text("1"), to: text("5") })],
        ]);
        expect(totalsUnits([rangedOther], UNITS)).toEqual([]);
    });

    test("rejects multi-value choices on Set fields and combinations exceeding MAX_RECORD_SLICE_RUNS", () => {
        const setSourceOne = sourceWith(
            [totalsIndex("jobs_tags_week_totals", "week", ["tags"], ["tags"])],
            [["tags", variant("values", [text("urgent")])]],
        );
        expect(totalsUnits([setSourceOne], UNITS)).toEqual(["week"]);

        const setSourceTwo = sourceWith(
            [totalsIndex("jobs_tags_week_totals", "week", ["tags"], ["tags"])],
            [["tags", variant("values", [text("urgent"), text("rush")])]],
        );
        expect(totalsUnits([setSourceTwo], UNITS)).toEqual([]);

        const tooMany = Array.from({ length: MAX_RECORD_SLICE_RUNS + 1 }, (_, i) => text(`T${i}`));
        const overCap = sourceWith(
            [totalsIndex("jobs_team_week_totals", "week", ["team"])],
            [["team", variant("values", tooMany)]],
        );
        expect(totalsUnits([overCap], UNITS)).toEqual([]);
    });

    test("intersects served units across multiple window sources", () => {
        const jobs = sourceWith([
            totalsIndex("jobs_day_totals", "day"),
            totalsIndex("jobs_week_totals", "week"),
            totalsIndex("jobs_team_week_totals", "week", ["team"]),
            totalsIndex("jobs_team_month_totals", "month", ["team"]),
        ], [["team", variant("values", [text("Day crew")])]]);
        const shifts = sourceWith([
            totalsIndex("shifts_day_totals", "day"),
            totalsIndex("shifts_month_totals", "month"),
        ]);
        expect(totalsUnits([jobs, shifts], UNITS)).toEqual(["month"]);
    });
});
