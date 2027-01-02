/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What stacked bars are made of (`stages.ts`, #1983, #2113): the stages and
 * their colours, a bar's total, what a run is drawn against, the legend of
 * several runs, and the store a legend holds a stage up in.
 */

import { describe, expect, test, vi } from "vitest";
import { none, some } from "@elaraai/east";
import { BAR_STAGE_PALETTE, createBarStageStore, legendOf, oneHue, resolveStages, stackCeiling, stackTotal, stageAmount, type BarStageValue } from "./stages.js";

const stage = (key: string, label?: string, color?: string): BarStageValue => ({ key, label: label === undefined ? none : some(label), color: color === undefined ? none : some(color) });
const amounts = (given: Record<string, number>) => new Map(Object.entries(given));

describe("a run's stages", () => {
    test("declared, they keep their order, their label and their colour, and take the palette's by their place where they give none", () => {
        expect(resolveStages([stage("b"), stage("a", "Aisle A", "accent.pink"), stage("c")], [amounts({ z: 1 })])).toEqual([
            { key: "b", label: "b", color: BAR_STAGE_PALETTE[0] }, { key: "a", label: "Aisle A", color: "accent.pink" }, { key: "c", label: "c", color: BAR_STAGE_PALETTE[2] }]);
    });
    test("with none declared, they are every key the bars name, each once, in East's string order", () => {
        expect(resolveStages([], [amounts({ b: 1, a: 0 }), amounts({ B: 2, b: 3 })]).map(({ key }) => key)).toEqual(["B", "a", "b"]);
        expect(resolveStages([], [])).toEqual([]);
    });
    test("the palette starts again after its last colour", () => {
        const many = resolveStages(Array.from({ length: BAR_STAGE_PALETTE.length + 1 }, (_, i) => stage(`s${i}`)), []);
        expect(many[BAR_STAGE_PALETTE.length]!.color).toBe(BAR_STAGE_PALETTE[0]);
    });
});

describe("what a bar comes to", () => {
    const stages = resolveStages([stage("a"), stage("b")], []);
    test("its stages' amounts above nothing: never one it does not stack, nor one below nothing or no number", () => {
        expect(stackTotal(amounts({ a: 3, b: 4, other: 50 }), stages)).toBe(7);
        expect(stackTotal(amounts({ a: -3, b: 4 }), stages)).toBe(4);
        expect(stackTotal(amounts({ a: Number.NaN, b: Number.POSITIVE_INFINITY }), stages)).toBe(0);
        expect(stackTotal(new Map(), stages)).toBe(0);
        expect(stageAmount(amounts({ a: 0 }), stages[0]!)).toBeUndefined();
    });
    test("a run is drawn against what it declares, else its fullest bar, else 1", () => {
        const bars = [amounts({ a: 3 }), amounts({ a: 5, b: 4 })];
        expect(stackCeiling(20, bars, stages)).toBe(20);
        expect(stackCeiling(undefined, bars, stages)).toBe(9);
        expect(stackCeiling(0, bars, stages)).toBe(9);
        expect(stackCeiling(Number.NaN, bars, stages)).toBe(9);
        expect(stackCeiling(undefined, [], stages)).toBe(1);
    });
});

describe("a surface's legend", () => {
    const a = resolveStages([stage("a", "A"), stage("b", "B")], []), b = resolveStages([stage("b", "Other"), stage("c")], []);
    test("each stage once, as it is first seen, under the first caption given", () => {
        expect(legendOf([{ title: undefined, stages: a }, { title: "Aisles", stages: b }, { title: "Later", stages: [] }]))
            .toEqual({ title: "Aisles", stages: [a[0], a[1], b[1]] });
    });
    test("none with no stage to list", () => {
        expect(legendOf([])).toBeUndefined();
        expect(legendOf([{ title: "Aisles", stages: [] }])).toBeUndefined();
    });
});

test("the store tells its listeners of a change alone, and not one that has left", () => {
    const store = createBarStageStore(), heard = vi.fn(), leave = store.subscribe(heard);
    store.set("a"); store.set("a");
    expect([store.get(), heard.mock.calls.length]).toEqual(["a", 1]);
    store.set(undefined);
    expect([store.get(), heard.mock.calls.length]).toEqual([undefined, 2]);
    leave(); store.set("b");
    expect(heard.mock.calls.length).toBe(2);
});

test("a click holds an entry while nothing is pointed at, and the pointer's stands over it", () => {
    const store = createBarStageStore(), heard = vi.fn();
    store.subscribe(heard);
    store.hold("a"); store.hold("a");
    expect([store.get(), store.held(), heard.mock.calls.length]).toEqual(["a", "a", 1]);
    store.set("b");
    expect([store.get(), store.held()]).toEqual(["b", "a"]);
    store.set(undefined);
    expect(store.get()).toBe("a");
    store.hold(undefined);
    expect([store.get(), store.held(), heard.mock.calls.length]).toEqual([undefined, undefined, 4]);
});

describe("one hue, while Colour by is on", () => {
    const run = (n: number) => resolveStages(Array.from({ length: n }, (_, i) => stage(`s${i}`, undefined, "accent.pink")), []);
    const hues = (n: number) => oneHue(run(n)).map(({ color }) => color);
    test("a run's stages step down the heat ramp, never to its palest: that reads as the room a bar has left", () => {
        expect([1, 2, 3, 4, 5, 7].map(hues)).toEqual([
            ["heat.4"], ["heat.4", "heat.3"], ["heat.4", "heat.3", "heat.2"], ["heat.5", "heat.4", "heat.3", "heat.2"],
            ["heat.5", "heat.4", "heat.3", "heat.2", "heat.2"], ["heat.5", "heat.4", "heat.3", "heat.2", "heat.2", "heat.2", "heat.2"],
        ]);
    });
    test("each says it is a step, so its legend's swatch is edged; an app's own colour is none", () => {
        expect(oneHue(run(2)).map(({ step }) => step)).toEqual([true, true]);
        expect(run(2).map(({ step }) => step)).toEqual([undefined, undefined]);
    });
    test("a stage is one colour in every run of the surface, its place the legend's", () => {
        const all = run(4);
        expect(oneHue([all[3]!, all[1]!], all).map(({ key, color }) => [key, color])).toEqual([["s3", "heat.2"], ["s1", "heat.4"]]);
    });
});
