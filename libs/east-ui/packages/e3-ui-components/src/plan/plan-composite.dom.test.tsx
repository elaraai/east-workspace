/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A Plan of values a day over a composite record's nested series index: it
 * draws each source's rows, each its values, as it draws a plain record of the
 * same rows — the index filing the values alone, and beside child rows that
 * nest nothing in time.
 */

import { describe, expect, test } from "vitest";
import { DateTimeType, DictType, East, FloatType, SortedMap, StringType, StructType, VariantType, compareFor, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Plan } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import { planHarness, settle, slot } from "./frame/harness.test-utils.js";

const StepType = StructType({ name: StringType });
const PressType = StructType({ name: StringType, utilisation: DictType(DateTimeType, FloatType), steps: DictType(StringType, StepType) });
const PressKeyType = VariantType({ north: StringType, south: StringType });
const PressesType = DictType(PressKeyType, PressType);
type Presses = ReadonlyMap<string, ValueTypeOf<typeof PressType>>;

/** A press used a different share of each of the fourteen days drawn. */
const press = (n: number): ValueTypeOf<typeof PressType> => ({
    name: `Press ${n}`,
    utilisation: new SortedMap(Array.from({ length: 14 }, (_, day) => [new Date(Date.UTC(2026, 6, 13 + day, 6)), (n * 13 + day * 7) % 100]), compareFor(DateTimeType)),
    steps: new Map([["fold", { name: "Fold" }]]),
});
const north: Presses = new Map([1, 2, 3].map((n) => [`N${n}`, press(n)]));
const south: Presses = new Map([4, 5].map((n) => [`S${n}`, press(n)]));
const both = new SortedMap<ValueTypeOf<typeof PressKeyType>, ValueTypeOf<typeof PressType>>([
    ...[...north].map(([key, row]): [ValueTypeOf<typeof PressKeyType>, ValueTypeOf<typeof PressType>] => [variant("north", key), row]),
    ...[...south].map(([key, row]): [ValueTypeOf<typeof PressKeyType>, ValueTypeOf<typeof PressType>] => [variant("south", key), row]),
], compareFor(PressKeyType));

const compositeAlone = e3.recordComposite("composite_alone", PressType, {
    sources: (source) => ({ north: source.mutations(StringType), south: source.mutations(StringType) }),
    initial: { north, south },
    indexes: (index) => ({
        by_name: index.on(["name"]),
        in_time: index.nestedSeries({ collections: { utilisation: index.nestedSeries.values() }, tile: "day", summary: ["week"] }),
    }),
});
const plainAlone = e3.record("plain_alone", PressesType, {
    initial: both,
    indexes: (index) => ({
        by_name: index.on(["name"]),
        in_time: index.nestedSeries({ collections: { utilisation: index.nestedSeries.values() }, tile: "day", summary: ["week"] }),
    }),
});
const compositeBeside = e3.recordComposite("composite_beside", PressType, {
    sources: (source) => ({ north: source.mutations(StringType), south: source.mutations(StringType) }),
    initial: { north, south },
    indexes: (index) => ({
        by_name: index.on(["name"]),
        in_time: index.nestedSeries({
            collections: { utilisation: index.nestedSeries.values(), steps: index.nestedSeries.rows({}) }, tile: "day", summary: ["week"],
        }),
    }),
});
const plainBeside = e3.record("plain_beside", PressesType, {
    initial: both,
    indexes: (index) => ({
        by_name: index.on(["name"]),
        in_time: index.nestedSeries({
            collections: { utilisation: index.nestedSeries.values(), steps: index.nestedSeries.rows({}) }, tile: "day", summary: ["week"],
        }),
    }),
});

const h = planHarness({ "plan/composite": { compositeAlone, plainAlone, compositeBeside, plainBeside } });

/** A Plan of a record's presses, a strip of each press's days. */
function planOf(rec: typeof compositeAlone | typeof plainAlone | typeof compositeBeside | typeof plainBeside) {
    return {
        fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const slice = $.let(Slice.bindRecords(`plan-composite.${rec.name}`, {
                rows: { source: Data.bindPaged(rec as typeof plainAlone, { indexes: ["by_name", "in_time"] }), fields: { name: { label: "Press" } } },
            }));
            return Plan({
                axis: Plan.axis({
                    window: { min: new Date(Date.UTC(2026, 6, 13)), max: new Date(Date.UTC(2026, 6, 27)) }, resolution: "day", resolutions: ["day", "week"],
                }),
                slice: { slice },
                paging: { entries: 3 },
                series: [Plan.series.heat(PressType, {
                    key: "presses",
                    title: "Presses",
                    label: (row) => row.name,
                    cells: Plan.heatCells(Plan.values("utilisation", (share) => ({ value: some(share) })), { min: 0.0, max: 100.0 }),
                })],
            });
        }))),
    };
}

/** What a Plan draws: each row's label, and what each cell of its strip says. */
async function drawn(rec: Parameters<typeof planOf>[0]): Promise<Array<{ label: string; cells: string[] }>> {
    const { container, unmount } = await h.mount(planOf(rec));
    await settle();
    await settle();
    const rows = [...slot(container, "main")!.querySelectorAll<HTMLElement>("[data-plan-item]")].map((item) => ({
        label: item.querySelector('[data-plan-gutter="label"]')?.textContent ?? "",
        cells: [...item.querySelectorAll<HTMLElement>("[data-cell]")].map((cell) => cell.getAttribute("aria-label") ?? cell.textContent ?? ""),
    }));
    unmount();
    return rows;
}

describe("a Plan of values over a composite record", () => {
    test.each([
        ["alone", compositeAlone, plainAlone],
        ["beside child rows that nest nothing", compositeBeside, plainBeside],
    ] as const)("draws every source's rows and their days as over a plain record: values %s", async (_filed, composite, plain) => {
        const rows = await drawn(composite);
        for (const name of ["Press 1", "Press 2", "Press 3", "Press 4", "Press 5"]) {
            const row = rows.find(({ label }) => label.includes(name));
            expect(row, `${name} is drawn`).toBeDefined();
            expect(row!.cells.filter((cell) => cell !== "").length, `${name}'s days`).toBeGreaterThanOrEqual(14);
        }
        expect(rows).toEqual(await drawn(plain));
    });
});
