/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 */

/**
 * One stacked bar and its legend (`stacked-bar.tsx`, `bar-legend.tsx`, #2113):
 * its slices against what it is held to, its ring, its label, and what the
 * legend dims on every bar of the surface.
 */

import { useState } from "react";
import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { system } from "@elaraai/east-ui-components";
import { none, some } from "@elaraai/east";
import { BarLegend } from "./bar-legend.js";
import { StackedBar, useBarRun, type StackedBarProps } from "./stacked-bar.js";
import { BarStageContext, createBarStageStore, legendOf, resolveStages } from "./stages.js";

afterEach(cleanup);

const STAGES = resolveStages([{ key: "a", label: some("Aisle A"), color: none }, { key: "b", label: some("Aisle B"), color: none }], []);

function Bars({ bars }: { readonly bars: readonly Omit<StackedBarProps, "run">[] }) {
    const run = useBarRun(STAGES);
    return <>{bars.map((bar, i) => <StackedBar key={i} run={run} data-bar={i} {...bar} />)}</>;
}
function Surface({ bars }: { readonly bars: readonly Omit<StackedBarProps, "run">[] }) {
    const [store] = useState(createBarStageStore);
    return <ChakraProvider value={system}><BarStageContext.Provider value={store}>
        <Bars bars={bars} /><BarLegend legend={legendOf([{ title: undefined, stages: STAGES }])!} label="What the bars are split by" />
    </BarStageContext.Provider></ChakraProvider>;
}
const barAt = (root: HTMLElement, i: number) => root.querySelector<HTMLElement>(`[data-bar="${i}"]`)!;
const slices = (bar: HTMLElement) => [...bar.querySelectorAll<HTMLElement>("[data-bar-stage]")].map((slice) => [slice.getAttribute("data-bar-stage"), slice.style.height]);

describe("a stacked bar (#2113)", () => {
    test("its slices are shares of what it is held to; one that comes to more fills it", () => {
        const { container } = render(<Surface bars={[{ values: new Map([["a", 30], ["b", 15]]), ceiling: 60 }, { values: new Map([["a", 60], ["b", 20]]), ceiling: 60 }, { values: new Map(), ceiling: 60 }]} />);
        expect(slices(barAt(container, 0))).toEqual([["a", "50%"], ["b", "25%"]]);
        expect(slices(barAt(container, 1))).toEqual([["a", "75%"], ["b", "25%"]]);
        expect(slices(barAt(container, 2))).toEqual([]);
    });
    test("its host's ring is drawn whatever it comes to, and its outline, its strip and its label as asked", () => {
        const { container } = render(<Surface bars={[{ values: new Map([["a", 6]]), ceiling: 60, ring: "over", outline: true, label: "10%" }, { values: new Map([["a", 6]]), ceiling: 60, ring: "warn", strip: true }, { values: new Map([["a", 80]]), ceiling: 60 }]} />);
        const marks = (i: number) => ["data-over", "data-warn", "data-outline", "data-ctx"].filter((mark) => barAt(container, i).hasAttribute(mark));
        expect([marks(0), marks(1), marks(2)]).toEqual([["data-over", "data-outline"], ["data-warn", "data-ctx"], []]);
        expect([barAt(container, 0).textContent, barAt(container, 1).textContent]).toEqual(["10%", ""]);
    });
    test("a legend's name under the pointer, or the keyboard's, dims every other stage's slices on every bar, until it is left", () => {
        const { container } = render(<Surface bars={[{ values: new Map([["a", 6], ["b", 6]]), ceiling: 60 }, { values: new Map([["b", 6]]), ceiling: 60 }]} />);
        const item = container.querySelector<HTMLElement>('[data-plan-bar-stage="a"]')!, dimmed = () => [...container.querySelectorAll("[data-bar-stage][data-dim]")].map((slice) => slice.getAttribute("data-bar-stage"));
        fireEvent.pointerEnter(item);
        expect([dimmed(), item.hasAttribute("data-active")]).toEqual([["b", "b"], true]);
        fireEvent.pointerLeave(item);
        expect(dimmed()).toEqual([]);
        fireEvent.focus(container.querySelector('[data-plan-bar-stage="b"]')!);
        expect(dimmed()).toEqual(["a"]);
    });
    test("the legend is a region called by its caption, else by its host's words", () => {
        const { container } = render(<Surface bars={[]} />);
        expect(container.querySelector("[data-plan-bar-legend]")!.getAttribute("aria-label")).toBe("What the bars are split by");
        expect([...container.querySelectorAll("[data-plan-bar-stage]")].map((item) => item.textContent)).toEqual(["Aisle A", "Aisle B"]);
    });
});
