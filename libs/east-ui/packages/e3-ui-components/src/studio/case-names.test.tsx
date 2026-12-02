/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A closed set kept as a variant, read as text (#1874), on e3 itself over the
 * tile tests' orders by where they stand (`tile_test_status`): a field whose
 * type is a variant with every case `Null` — the orders' status — or an option
 * of one — how each went out — groups a visual by its case's name, splits a
 * chart's series by it, narrows a page by it, is what a click on its group
 * filters by, and a filter on it lists every case in the variant's order, the
 * one no order holds included.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import { decodeBeast2For, none, printJq, toEastTypeValue, variant, type JqNode, type ValueTypeOf } from "@elaraai/east";
import { Studio, StudioFiltersType, studioFiltersKey, type StudioSourceType } from "@elaraai/e3-ui/internal";
import * as tiles from "@elaraai/e3-ui/examples/studio/tiles";
import { Chart } from "@elaraai/east-ui/internal";
import { StateRuntime } from "@elaraai/east-ui-components";
import { act, settle } from "../e3-web-mount.test-utils.js";
import { queryRoot } from "../query/one-shot.js";
import { slotActions } from "../query/slots.test-utils.js";
import { VisualAnswersProvider, useVisualAnswers } from "../query/visual/answers.js";
import { groupCondition } from "../query/visual/clicks.js";
import { printVisual } from "../query/visual/print.js";
import { printSourceOf } from "../query/visual/source.js";
import { condition, visualOf } from "../query/visual/visual.test-utils.js";
import { useQueryWords } from "../query/words.js";
import { FilterConditions } from "./filter-editor.js";
import { useStudioMessages } from "./messages.js";
import { PAGE, cell, filterSources, onE3, page, sized, tileHarness } from "./tile.test-utils.js";
import { chartModel } from "./visual/chart-spec.js";

tileHarness();

const v = Studio.visual;
const { offers, openSlot, pick } = slotActions(act, settle);

/** The orders by where they stand, as a page lists them. */
const STATUS: ValueTypeOf<typeof StudioSourceType> = {
    key: "status", name: "Orders", icon: "receipt", description: none,
    binding: { name: "status", source: variant("value", tiles.tileTestStatus.path), type: toEastTypeValue(tiles.tileTestStatus.type) },
    fields: [], range: none,
};
/** The orders as the printer reads them, and the root a filter's rows read them from. */
const READ = printSourceOf(STATUS)!;
const ROOT = queryRoot([{ name: "status", path: tiles.tileTestStatus.path, type: toEastTypeValue(tiles.tileTestStatus.type) }]);

/** A chart's series layer, decoded. */
type SeriesMark = ValueTypeOf<typeof Chart.Spec.Types.SeriesMark>;

/** Revenue by region, split by where the orders stand: its programs, printed as a tile prints them. */
const SPLIT = visualOf(v.of("status", v.column({ x: v.group("region"), values: [v.sum("revenue")], split: "status" })));
const SPLIT_PRINTED = printVisual(SPLIT, READ, { filters: [] });
const SPLIT_ASKS = SPLIT_PRINTED.kind === "asks" ? SPLIT_PRINTED.asks : [];

/**
 * The split chart's series, as its tile's chart is made from its answers on e3 (jsdom lays a chart's plot out at no
 * width, so its legend is read off the chart's model): each series' key, and the condition a click on its legend row
 * filters by.
 */
function SplitSeries() {
    const words = useQueryWords();
    const m = useStudioMessages();
    const asked = useVisualAnswers(SPLIT_ASKS, "status");
    if (asked.status !== "answered" || SPLIT.view.type !== "chart") return null;
    const model = chartModel(SPLIT.view.value, SPLIT_ASKS, asked.answers, STATUS, words, m);
    if (model === undefined || model.spec.type !== "frame") return null;
    const layers = model.spec.value.children.flatMap((child): SeriesMark[] => (child.type === "series" ? [child.value] : []));
    const keys = layers.flatMap((layer) => layer.data.map((series) => series.key));
    const conditionOf = (key: string) => {
        const [clicked] = model.clicked({ series: key, x: undefined, other: false }) ?? [];
        const said = clicked === undefined ? undefined : groupCondition(clicked.group, clicked.key, clicked.type, READ.row);
        return said === undefined ? undefined : printJq(said).text;
    };
    return <ul data-series="">{keys.map((key) => <li key={key} data-condition={conditionOf(key)}>{key}</li>)}</ul>;
}

/** A list's rows, each its name and its value, in order. */
const listRows = (within: HTMLElement) => [...within.querySelectorAll<HTMLElement>("[data-studio-list-row]")]
    .map((row) => [row.querySelector("[data-studio-list-name]")?.textContent, row.querySelector("[data-studio-list-value]")?.textContent]);
/** A placement's element. */
const placed = (container: HTMLElement, key: string) => container.querySelector<HTMLElement>(`[data-studio-placement="${key}"]`)!;
/** The page's filters, as the UI store holds them: each one's source and its jq. */
const filtersOf = () => {
    const bytes = StateRuntime.getStore().read(studioFiltersKey(PAGE));
    return bytes === undefined ? [] : decodeBeast2For(StudioFiltersType)(bytes).map((filter) => [filter.source, printJq(filter.where).text]);
};

describe("a variant whose every case is Null, read as text (#1874)", () => {
    test("a list groups the orders by where they stand, each group its case's name", async () => {
        const { container } = await page([cell("c-status", v.of("status", v.list({ item: v.group("status"), values: [v.count()] })))], [STATUS]);
        await waitFor(() => expect(listRows(container)).toEqual([["open", "2"], ["shipped", "3"]]));
    });

    test("an option of one groups as its case's name, and an order with none as an optional text's none does", async () => {
        const { container } = await page([cell("c-carrier", v.of("status", v.list({ item: v.group("carrier", { sort: "high" }), values: [v.sum("revenue")] })))], [STATUS]);
        await waitFor(() => expect(listRows(container)).toHaveLength(3));
        // Road 90 and the open orders' 120, none carried yet, beside air's 50.
        expect(listRows(container).map(([name]) => name)).toEqual(expect.arrayContaining(["road", "air"]));
        expect(listRows(container).find(([name]) => name === "road")?.[1]).toBe("90");
    });

    test("a chart's split names each case, one series a case the orders hold, and a click on its legend row filters by the case's name", async () => {
        const { container } = await onE3(<VisualAnswersProvider sources={[STATUS]}><SplitSeries /></VisualAnswersProvider>);
        await waitFor(() => expect(container.querySelectorAll("[data-series] li")).toHaveLength(2));
        expect([...container.querySelectorAll<HTMLElement>("[data-series] li")].map((item) => [item.textContent, item.dataset["condition"]])).toEqual([
            // Shipped first, its revenue the larger, as a split's series are ordered.
            ["shipped", `.status.type == "shipped"`], ["open", `.status.type == "open"`],
        ]);
    });

    test("the page's filter on it narrows every visual of the source by its case's name, and an option of one too", async () => {
        const { container } = await page([cell("c-regions", v.of("status", v.list({ item: v.group("region"), values: [v.count()] })))], [STATUS]);
        await waitFor(() => expect(listRows(container)).toEqual([["NSW", "2"], ["SA", "2"], ["VIC", "1"]]));
        await filterSources({ source: "status", where: `.status.type == "shipped"` });
        await waitFor(() => expect(listRows(container)).toEqual([["NSW", "1"], ["SA", "1"], ["VIC", "1"]]));
        await filterSources({ source: "status", where: `.carrier.type == "road"` });
        await waitFor(() => expect(listRows(container)).toEqual([["SA", "1"], ["VIC", "1"]]));
    });

    test("a click on its group filters the page by its case's name, which every other visual of the source narrows to", async () => {
        const { container } = await page([
            cell("c-status", v.of("status", v.list({ item: v.group("status"), values: [v.count()] }), { click: variant("filter", null) })),
            cell("c-revenue", v.of("status", v.kpi({ value: v.sum("revenue") }))),
        ], [STATUS]);
        await waitFor(() => expect(listRows(placed(container, "c-status"))).toHaveLength(2));
        await waitFor(() => expect(placed(container, "c-revenue").querySelector("[data-studio-kpi-value]")?.textContent).toBe("260"));
        const open = [...placed(container, "c-status").querySelectorAll<HTMLElement>("[data-studio-list-row]")]
            .find((row) => row.querySelector("[data-studio-list-name]")?.textContent === "open")!;
        await act(async () => { fireEvent.click(open); });
        expect(filtersOf()).toEqual([["status", `.status.type == "open"`]]);
        await waitFor(() => expect(placed(container, "c-revenue").querySelector("[data-studio-kpi-value]")?.textContent).toBe("120"));
    });

    test("records show it as its case's name, an option of one's none as none, and sort by the name", () => sized(async () => {
        const records = v.records({ columns: ["status", "carrier", "region"], sort: "status", descending: true });
        const { container } = await page([cell("c-records", v.of("status", records))], [STATUS]);
        await waitFor(() => expect(container.querySelector("[data-studio-records] tbody tr")).not.toBeNull());
        const cells = [...container.querySelectorAll<HTMLElement>("[data-studio-records] tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent));
        expect(cells.map(([status]) => status)).toEqual(["shipped", "shipped", "shipped", "open", "open"]);
        expect(cells.filter(([, carrier]) => carrier === "road")).toHaveLength(2);
    }));

    test("a filter on it lists every case in the variant's order — the one no order holds included — and tells its case's name", async () => {
        const told: string[] = [];
        const onChange = (next: JqNode | undefined) => { told.push(next === undefined ? "removed" : printJq(next).text); };
        const { container } = await onE3(<FilterConditions id="f1" where={condition(`.status.type == "open"`)} read={READ} root={ROOT} onChange={onChange} />);
        const rows = container.querySelector<HTMLElement>("[data-studio-filter-rows]")!;
        await openSlot(rows, "open");
        // Returned among them, which no order holds, in its place among the cases.
        await waitFor(() => expect(offers()).toEqual(["open", "returned", "shipped"]));
        await pick("returned");
        expect(told).toEqual([`.status.type == "returned"`]);
    });
});
