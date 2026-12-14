/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * A chart's Axes section in the Configure tab (#1960): a heading that folds in
 * place, folded while nothing is set; each kind's groups, a pie none; and each
 * edit the placement's content written whole, one request — a least not under
 * its greatest refused, with none. A part Set starts at what its axis draws in
 * its tile's answer, asked on e3 itself, so the press changes nothing the chart
 * draws; where the tile has no answer, where it starts today. A line's, an
 * area's and a combo's x over a number is set as a measure axis is, and
 * written to the chart's number axis; over dates, as a time axis's span; and
 * standing in bands — over names, a number ordered another way than by its
 * values, or beside a combo's columns — it has no
 * group, there being nothing of it to set. Its x is the section's first
 * group, over its measure axes; a combo's two are headed as its y axes, by
 * their side. A combo's right axis's scale is tinted while it is not the saved
 * chart's.
 */

import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { ArrayType, DateTimeType, FloatType, StringType, StructType, decodeBeast2For, equalFor, none, printFor, some, toEastTypeValue, variant, type ValueTypeOf } from "@elaraai/east";
import { Chart, SnapGrid } from "@elaraai/east-ui/internal";
import { Studio, StudioCellType, StudioContentType, StudioSourceType, studioEditors } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/studio/studio";
import { StateRuntime, UIStore, system } from "@elaraai/east-ui-components";
import { act, e3Harness, settle } from "../e3-web-mount.test-utils.js";
import { VisualAnswersProvider } from "../query/visual/answers.js";
import { StudioConfigure } from "./configure.js";
import { studioEast } from "./studio-east.js";
import { useChartModel } from "./visual/chart.js";
import type { ChartModel, ChartSpec } from "./visual/chart-spec.js";

const h = e3Harness({ "studio/studio": ex }, { measure: false });

class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;
(globalThis as { matchMedia?: unknown }).matchMedia ??= (query: string) => ({
    matches: false, media: query, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; },
});

beforeEach(() => { StateRuntime.initializeStore(new UIStore()); });
afterEach(() => { cleanup(); });

type Request = ValueTypeOf<typeof SnapGrid.Types.Request>;
type Content = ValueTypeOf<typeof StudioContentType>;
const v = Studio.visual;
const decodeContent = decodeBeast2For(StudioContentType);
const sameContent = equalFor(StudioContentType);
const printContent = printFor(StudioContentType);

const Row = StructType({ ordered_at: DateTimeType, region: StringType, revenue: FloatType });
const SOURCE: ValueTypeOf<typeof StudioSourceType> = {
    key: "orders", name: "Orders", icon: "receipt", description: none,
    binding: { name: "orders", source: variant("value", [variant("field", "inputs"), variant("field", "orders")]), type: toEastTypeValue(ArrayType(Row)) },
    fields: [
        { id: "ordered_at", label: "Ordered", kind: variant("date", null), format: none },
        { id: "region", label: "Region", kind: variant("text", null), format: none },
        { id: "revenue", label: "Revenue", kind: variant("number", null), format: none },
    ],
    range: none,
};

const BY_MONTH = v.group("ordered_at", { bucket: "month" });
const LINE = v.of("orders", v.line({ x: BY_MONTH, values: [v.sum("revenue")] }));
const COMBO = v.of("orders", v.combo({ x: v.group("region"), columns: [v.left(v.sum("revenue"))], lines: [v.right(v.count())] }));

/** The tab's props over one placement holding `content`, saved as it is unless `saved` says what is, over `source`, and the requests it makes. */
function tabOf(content: Content, source: ValueTypeOf<typeof StudioSourceType>, saved: Content = content) {
    const east = studioEast();
    const requests: Request[] = [];
    const cell: ValueTypeOf<typeof StudioCellType> = { key: "c1", parent: none, width: variant("share", 50.0), height: variant("content", null), title: none, content };
    const selection = east.inspectorSelection([], east.sourceNames([source]), [cell], some("c1"));
    const value = { selection, sources: [source], editors: [...studioEditors], onRequest: (request: Request) => { requests.push(request); return null; }, onSelect: () => null };
    const tab = <StudioConfigure value={value} saved={saved} pages={[]} placements={[{ cell, name: "The chart" }]} dnd={{ wells: "test.wells", fields: "test.fields" }} />;
    return { tab, requests };
}

/** The tab over one placement holding `content`, saved as it is, with no answer for its tile, and the requests it makes. */
function mount(content: Content) {
    const { tab, requests } = tabOf(content, SOURCE);
    const { container } = render(<ChakraProvider value={system}>{tab}</ChakraProvider>);
    return { container, requests };
}

/** The Axes section's heading. */
function heading(container: HTMLElement): HTMLElement {
    return container.querySelector<HTMLElement>('[data-configure-section="axes"] [data-fold] > button')!;
}

/** The content one request writes, decoded. */
function written(request: Request): Content {
    const change = request.change;
    if (change.type !== "field") throw new Error("expected a field request");
    expect([request.key, change.value.name]).toEqual(["c1", "content"]);
    return decodeContent(change.value.value);
}

/** That a request wrote `expected` whole, by East's equality — printed where it did not. */
function expectWritten(request: Request, expected: Content): void {
    const got = written(request);
    expect(sameContent(got, expected), `${printContent(got)}\n≠\n${printContent(expected)}`).toBe(true);
}

describe("A chart's Axes section (#1960)", () => {
    test("folded while nothing is set: its heading alone, saying nothing; open as its placement is selected with an axis set, naming it", () => {
        const { container } = mount(LINE);
        const fold = heading(container);
        expect(fold.getAttribute("aria-expanded")).toBe("false");
        expect(fold.querySelector("[data-fold-label]")?.textContent).toBe("Axes");
        expect(fold.querySelector("[data-fold-said]")).toBeNull();
        expect(container.querySelector('[data-configure-section="axes"] [data-fold-body]')).toBeNull();
        cleanup();
        const set = mount(v.of("orders", v.line({ x: BY_MONTH, values: [v.sum("revenue")], axes: { value: { greatest: 100 } } })));
        expect(heading(set.container).getAttribute("aria-expanded")).toBe("true");
        expect(heading(set.container).querySelector("[data-fold-said]")?.textContent).toBe("· value");
        expect(set.container.querySelector('[data-configure-section="axes"] [data-fold-body]')).not.toBeNull();
    });

    test("each kind shows its axes' groups, in order; a pie has no section", async () => {
        const groups = async (content: Content) => {
            const { container } = mount(content);
            await act(async () => { fireEvent.click(heading(container)); });
            const names = [...container.querySelectorAll("[data-configure-axis]")].map((group) => group.getAttribute("data-configure-axis"));
            cleanup();
            return names;
        };
        expect(await groups(v.of("orders", v.column({ x: v.group("region"), values: [v.sum("revenue")] })))).toEqual(["value"]);
        expect(await groups(v.of("orders", v.bar({ x: v.group("region"), values: [v.sum("revenue")] })))).toEqual(["value"]);
        // Its x first, where it has one to set, then its measure axes.
        expect(await groups(LINE)).toEqual(["x", "value"]);
        expect(await groups(v.of("orders", v.area({ x: BY_MONTH, values: [v.sum("revenue")] })))).toEqual(["x", "value"]);
        // A combo of lines over dates has its x; one with a column stands in bands, as a column chart does.
        expect(await groups(v.of("orders", v.combo({ x: BY_MONTH, series: [v.series(v.sum("revenue"), { mark: "line" }), v.series(v.count(), { mark: "points", right: true })] })))).toEqual(["x", "left", "right"]);
        expect(await groups(COMBO)).toEqual(["left", "right"]);
        expect(await groups(v.of("orders", v.combo({ x: BY_MONTH, columns: [v.left(v.sum("revenue"))], lines: [v.right(v.count())] })))).toEqual(["left", "right"]);
        expect(await groups(v.of("orders", v.scatter({ point: "region", x: v.sum("revenue"), y: v.count() })))).toEqual(["x", "y"]);
        const pie = mount(v.of("orders", v.pie({ slice: v.group("region"), value: v.sum("revenue") })));
        expect(pie.container.querySelector('[data-configure-section="axes"]')).toBeNull();
    });

    test("each group is headed by its axis, and named by it: a combo's two measure axes as its y axes, by their side", async () => {
        const heads = async (content: Content) => {
            const { container } = mount(content);
            await act(async () => { fireEvent.click(heading(container)); });
            const read = [...container.querySelectorAll("[data-configure-axis]")].map((group) => [group.querySelector("[data-fields-group]")?.textContent, group.getAttribute("aria-label")]);
            cleanup();
            return read;
        };
        const combo = v.of("orders", v.combo({ x: BY_MONTH, series: [v.series(v.sum("revenue"), { mark: "line" }), v.series(v.count(), { mark: "points", right: true })] }));
        expect(await heads(combo)).toEqual([["X axis", "X axis"], ["Y axis (left)", "Y axis (left)"], ["Y axis (right)", "Y axis (right)"]]);
        expect(await heads(LINE)).toEqual([["X axis", "X axis"], ["Value axis", "Value axis"]]);
        expect(await heads(v.of("orders", v.scatter({ point: "region", x: v.sum("revenue"), y: v.count() })))).toEqual([["X axis", "X axis"], ["Y axis", "Y axis"]]);
    });

    test("setting Greatest is one request, writing the placement's content whole — at 0, where its tile has no answer", async () => {
        const { container, requests } = mount(LINE);
        await act(async () => { fireEvent.click(heading(container)); });
        const greatest = container.querySelector<HTMLElement>('[data-configure-axis="value"] [data-field="greatest"]')!;
        await act(async () => { fireEvent.click(greatest.querySelector<HTMLElement>("[data-field-set]")!); });
        expect(requests).toHaveLength(1);
        expectWritten(requests[0]!, v.of("orders", v.line({ x: BY_MONTH, values: [v.sum("revenue")], axes: { value: { greatest: 0 } } })));
    });

    test("a least not under its greatest is refused, saying so under it, with no request", async () => {
        const { container, requests } = mount(v.of("orders", v.line({ x: BY_MONTH, values: [v.sum("revenue")], axes: { value: { greatest: 0 } } })));
        const least = container.querySelector<HTMLElement>('[data-configure-axis="value"] [data-field="least"]')!;
        await act(async () => { fireEvent.click(least.querySelector<HTMLElement>("[data-field-set]")!); });
        expect(requests).toHaveLength(0);
        expect(container.querySelector('[data-configure-axis="value"] [data-field="least"]')?.textContent).toContain("Least must be under Greatest");
    });

    test("an x that groups by a number takes a measure axis's form, saying what its parts are along x; one by a date a span's; and one that stands in bands has no group", async () => {
        const parts = async (content: Content, source = SOURCE) => {
            const { tab } = tabOf(content, source);
            const { container } = render(<ChakraProvider value={system}>{tab}</ChakraProvider>);
            await act(async () => { fireEvent.click(heading(container)); });
            const x = container.querySelector<HTMLElement>('[data-configure-axis="x"]');
            const read = {
                groups: [...container.querySelectorAll("[data-configure-axis]")].map((group) => group.getAttribute("data-configure-axis")),
                fields: x === null ? undefined : [...x.querySelectorAll("[data-field]")].map((field) => field.getAttribute("data-field")),
                text: x?.textContent ?? "",
            };
            cleanup();
            return read;
        };
        const byRevenue = v.group("revenue");
        const line = await parts(v.of("orders", v.line({ x: byRevenue, values: [v.count()] })));
        expect([line.groups, line.fields]).toEqual([["x", "value"], ["least", "greatest", "zero", "ticks"]]);
        // Along x, Auto leaves the axis over its values, and its ticks are the most it draws.
        expect([line.text.includes("Auto: over its values"), line.text.includes("Up to this many; 10 unless set")]).toEqual([true, true]);
        expect((await parts(v.of("orders", v.area({ x: byRevenue, values: [v.count()] })))).fields).toEqual(["least", "greatest", "zero", "ticks"]);
        const combo = await parts(v.of("orders", v.combo({ x: byRevenue, series: [v.series(v.count(), { mark: "line" })] })));
        expect([combo.groups, combo.fields]).toEqual([["x", "left", "right"], ["least", "greatest", "zero", "ticks"]]);
        // A date: a span's two ends.
        expect((await parts(LINE)).fields).toEqual(["start", "end"]);
        // Names, a number that holds IDs, and a quarter, which no time axis says: bands, with nothing along x to set.
        const byRegion = await parts(v.of("orders", v.line({ x: v.group("region"), values: [v.count()] })));
        expect([byRegion.groups, byRegion.fields]).toEqual([["value"], undefined]);
        const withId = { ...SOURCE, fields: [...SOURCE.fields, { id: "order_id", label: "Order", kind: variant("number", null), format: none }] };
        expect((await parts(v.of("orders", v.line({ x: v.group("order_id"), values: [v.count()] })), withId)).groups).toEqual(["value"]);
        expect((await parts(v.of("orders", v.area({ x: v.group("ordered_at", { bucket: "quarter" }), values: [v.count()] })))).groups).toEqual(["value"]);
        // A combo with a column series stands in bands over a number too.
        expect((await parts(v.of("orders", v.combo({ x: byRevenue, series: [v.series(v.count(), { mark: "column" }), v.series(v.sum("revenue"), { mark: "line" })] })))).groups).toEqual(["left", "right"]);
        // A number ordered another way than by its values stands a slot a group: nothing of its x to set (#1925).
        expect((await parts(v.of("orders", v.line({ x: v.group("revenue", { sort: "high" }), values: [v.count()] })))).groups).toEqual(["value"]);
        // A value axis's help is as it was.
        const { container } = mount(v.of("orders", v.line({ x: byRevenue, values: [v.count()] })));
        await act(async () => { fireEvent.click(heading(container)); });
        const value = container.querySelector<HTMLElement>('[data-configure-axis="value"]')!.textContent ?? "";
        expect([value.includes("3 unless set"), value.includes("Auto: from zero; lines when near it")]).toEqual([true, true]);
    });

    test("a number x axis's edits write the chart's number axis, one request each; set, the heading names x", async () => {
        const byRevenue = v.group("revenue");
        const line = (axes?: Parameters<typeof v.line>[0]["axes"]) => v.of("orders", v.line({ x: byRevenue, values: [v.count()], ...(axes === undefined ? {} : { axes }) }));
        const { container, requests } = mount(line());
        await act(async () => { fireEvent.click(heading(container)); });
        const x = container.querySelector<HTMLElement>('[data-configure-axis="x"]')!;
        await act(async () => { fireEvent.click(x.querySelector<HTMLElement>('[data-field="greatest"] [data-field-set]')!); });
        await act(async () => { fireEvent.click(within(x.querySelector<HTMLElement>('[data-seg-strip="zero"]')!).getByRole("button", { name: "Always" })); });
        expect(requests).toHaveLength(2);
        expectWritten(requests[0]!, line({ number: { greatest: 0 } }));
        expectWritten(requests[1]!, line({ number: { zero: "include" } }));
        cleanup();
        // The value axis beside it is still written to its own.
        const both = mount(line({ number: { greatest: 100 } }));
        expect(heading(both.container).getAttribute("aria-expanded")).toBe("true");
        expect(heading(both.container).querySelector("[data-fold-said]")?.textContent).toBe("· x");
        await act(async () => { fireEvent.click(both.container.querySelector<HTMLElement>('[data-configure-axis="value"] [data-field="least"] [data-field-set]')!); });
        expectWritten(both.requests[0]!, line({ value: { least: 0 }, number: { greatest: 100 } }));
        cleanup();
        // A least not under its greatest is refused along x as along a value axis.
        const refused = mount(line({ number: { greatest: 0 } }));
        await act(async () => { fireEvent.click(refused.container.querySelector<HTMLElement>('[data-configure-axis="x"] [data-field="least"] [data-field-set]')!); });
        expect(refused.requests).toHaveLength(0);
        expect(refused.container.querySelector('[data-configure-axis="x"] [data-field="least"]')?.textContent).toContain("Least must be under Greatest");
        cleanup();
        // A combo's is written to its own number axis.
        const comboOf = (axes?: Parameters<typeof v.combo>[0]["axes"]) => v.of("orders", v.combo({ x: byRevenue, series: [v.series(v.count(), { mark: "line" })], ...(axes === undefined ? {} : { axes }) }));
        const combo = mount(comboOf());
        await act(async () => { fireEvent.click(heading(combo.container)); });
        await act(async () => { fireEvent.click(combo.container.querySelector<HTMLElement>('[data-configure-axis="x"] [data-field="ticks"] [data-field-set]')!); });
        expect(combo.requests).toHaveLength(1);
        const ticks = written(combo.requests[0]!);
        expect(ticks.type === "visual" && ticks.value.view.type === "chart" && ticks.value.view.value.type === "combo" ? ticks.value.view.value.value.axes.number.ticks.type : "").toBe("some");
    });

    test("Never is one request, and so is a right axis made to share the left's scale", async () => {
        const line = mount(LINE);
        await act(async () => { fireEvent.click(heading(line.container)); });
        await act(async () => { fireEvent.click(within(line.container.querySelector<HTMLElement>('[data-configure-axis="value"] [data-seg-strip="zero"]')!).getByRole("button", { name: "Never" })); });
        expect(line.requests).toHaveLength(1);
        expectWritten(line.requests[0]!, v.of("orders", v.line({ x: BY_MONTH, values: [v.sum("revenue")], axes: { value: { zero: "omit" } } })));
        cleanup();
        const combo = mount(COMBO);
        await act(async () => { fireEvent.click(heading(combo.container)); });
        await act(async () => { fireEvent.click(within(combo.container.querySelector<HTMLElement>('[data-seg-strip="scale"]')!).getByRole("button", { name: "Left's" })); });
        expect(combo.requests).toHaveLength(1);
        expectWritten(combo.requests[0]!, v.of("orders", v.combo({
            x: v.group("region"), columns: [v.left(v.sum("revenue"))], lines: [v.right(v.count())], axes: { right: "shared" },
        })));
    });

    test("a right axis's scale that is not the saved chart's is tinted, as a field of its form is; the saved one is not", async () => {
        const shared = v.of("orders", v.combo({ x: v.group("region"), columns: [v.left(v.sum("revenue"))], lines: [v.right(v.count())], axes: { right: "shared" } }));
        const tinted = async (content: Content, saved: Content) => {
            const { tab } = tabOf(content, SOURCE, saved);
            const { container } = render(<ChakraProvider value={system}>{tab}</ChakraProvider>);
            // A scale shared is an axis set: its section starts open.
            if (heading(container).getAttribute("aria-expanded") !== "true") await act(async () => { fireEvent.click(heading(container)); });
            const changed = container.querySelector('[data-configure="axis-scale"]')!.hasAttribute("data-changed");
            cleanup();
            return changed;
        };
        expect([await tinted(shared, COMBO), await tinted(COMBO, shared), await tinted(COMBO, COMBO), await tinted(shared, shared)]).toEqual([true, true, false, false]);
    });
});

// ── Set starts at what the axis draws, asked on e3 itself ───────────────────

/** The daily units the no-values example reads: measured on the historic days, beside the forecast median every day. */
const UNITS: ValueTypeOf<typeof StudioSourceType> = {
    key: "daily_units", name: "Daily units", icon: "chart-line", description: none,
    binding: { name: "daily_units", source: variant("value", ex.studioDailyUnits.path), type: toEastTypeValue(ex.studioDailyUnits.type) },
    fields: [
        { id: "day", label: "Day", kind: variant("date", null), format: none },
        { id: "kind", label: "Kind", kind: variant("text", null), format: none },
        { id: "units", label: "Units", kind: variant("number", null), format: none },
        { id: "median", label: "Forecast median", kind: variant("number", null), format: none },
    ],
    range: none,
};

/** The no-values example's combo of units sold, split by kind, beside the forecast median — over days, on a time axis — with `axes`. */
const unitsCombo = (axes?: Parameters<typeof v.combo>[0]["axes"]) => v.of("daily_units", v.combo({
    x: v.group("day", { bucket: "day" }),
    series: [
        v.series(v.max("units", { label: "Units sold" }), { mark: "line_points", split: "kind" }),
        v.series(v.mean("median", { label: "Forecast median" }), { mark: "line", dash: "dashed" }),
    ],
    ...(axes === undefined ? {} : { axes }),
}));

/** A chart's axis nodes: what its ticks and its domains are. */
const axisNodes = (model: ChartModel): ChartSpec[] => (model.spec.type === "frame" ? model.spec.value.children.filter((child) => child.type.startsWith("axis")) : []);
const sameSpec = equalFor(Chart.Spec.Types.Spec);

/** Each chart's model as its tile draws it, told as it is answered. */
function Models({ visuals, onModel }: { visuals: readonly Content[]; onModel: (at: number, model: ChartModel) => void }) {
    return <>{visuals.map((content, at) => <Model key={at} content={content} onModel={(model) => onModel(at, model)} />)}</>;
}

/** One chart's model as its tile draws it, told once answered. */
function Model({ content, onModel }: { content: Content; onModel: (model: ChartModel) => void }) {
    if (content.type !== "visual") throw new Error("expected a visual");
    const model = useChartModel(undefined, content.value, UNITS);
    useEffect(() => { if (model !== undefined) onModel(model); }, [model, onModel]);
    return null;
}

describe("A part Set starts at what its axis draws (#1960)", () => {
    test("Least, Greatest and Ticks start at the left axis's lowest tick, its highest and how many it draws; Start and End at the time axis's first and last days — and the chart draws each as it drew before", async () => {
        const content = unitsCombo();
        const { tab, requests } = tabOf(content, UNITS);
        const { container } = await h.mount(ex.studioComboNoValues, { view: <VisualAnswersProvider sources={[UNITS]}>{tab}</VisualAnswersProvider> });
        // Answered: the predicted split's pill says it drew nothing.
        await waitFor(() => expect(container.querySelector("[data-well=series] [data-pill-meta]")?.textContent).toBe("split by Kind · no values for predicted"), { timeout: 30_000 });
        await act(async () => { fireEvent.click(heading(container)); });
        const press = async (axis: string, part: string) => {
            await act(async () => { fireEvent.click(container.querySelector<HTMLElement>(`[data-configure-axis="${axis}"] [data-field="${part}"] [data-field-set]`)!); });
            await settle();
        };
        // Units 118 to 134 and a median of 120 to 144, drawn on 100 · 125 · 150, over 1 to 8 August.
        await press("left", "least");
        await press("left", "greatest");
        await press("left", "ticks");
        await press("x", "start");
        await press("x", "end");
        expect(requests).toHaveLength(5);
        const expected = [
            unitsCombo({ left: { least: 100 } }),
            unitsCombo({ left: { greatest: 150 } }),
            unitsCombo({ left: { ticks: 3n } }),
            unitsCombo({ x: { start: new Date("2026-08-01T00:00:00Z") } }),
            unitsCombo({ x: { end: new Date("2026-08-08T00:00:00Z") } }),
        ];
        requests.forEach((request, at) => expectWritten(request, expected[at]!));

        // Each drawn as the chart with nothing set draws: its axes' ticks and domains the same.
        const models = new Map<number, ChartModel>();
        const visuals = [content, ...requests.map((request) => written(request))];
        cleanup();
        await h.mount(ex.studioComboNoValues, {
            view: <VisualAnswersProvider sources={[UNITS]}><Models visuals={visuals} onModel={(at, model) => { models.set(at, model); }} /></VisualAnswersProvider>,
        });
        await waitFor(() => expect(models.size).toBe(visuals.length), { timeout: 30_000 });
        const before = axisNodes(models.get(0)!);
        expect(before.map((node) => node.type)).toEqual(["axisBottom", "axisLeft"]);
        for (let at = 1; at < visuals.length; at++) {
            const after = axisNodes(models.get(at)!);
            expect(after.length, `press ${at}`).toBe(before.length);
            expect(after.map((node, i) => sameSpec(node, before[i]!)), `press ${at}`).toEqual(before.map(() => true));
        }
    }, 120_000);
});
