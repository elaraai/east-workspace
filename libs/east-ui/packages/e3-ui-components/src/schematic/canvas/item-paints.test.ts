/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The items' colours, from their looks to what the canvas paints
 * (east-workspace#2172): the colours the probe is asked for, one a colour and
 * never one an item, and the signature it asks again by; and each item's once
 * they are read, one object for every item painted alike.
 */

import { describe, expect, it } from "vitest";
import { defaultValue, some, variant } from "@elaraai/east";
import { Schematic } from "@elaraai/e3-ui/internal";
import type { ItemColors, ItemLook } from "../../shared/color/look.js";
import { drawnItem, type DrawnItem } from "./drawn";
import { itemLooks, itemPaints, litAlpha, LEGEND_DIM, type PaintReading } from "./item-paints";

const T = Schematic.Types;

const rack = (key: string, colors: ItemColors): DrawnItem =>
    drawnItem({ kind: "racks", key }, { ...defaultValue<typeof T.Item>(T.Item), position: some({ x: 0, y: 0 }), label: key, colors }, undefined)!;
const text = (value: string): ItemColors => [variant("String", value)];
const number = (value: number): ItemColors => [variant("Float", value)];

const lookOf = (mark: "value" | "step", color: string, entry: string, others = false): ItemLook => ({
    props: { "data-item-color": mark, ...(others ? { "data-item-others": "" as const } : {}), style: {} }, swatch: undefined, said: undefined, entry, paint: { color, fill: `${color} fill`, ink: "fg" },
});
const HARBOUR = lookOf("value", "purple", "harbour"), ELMWAY = lookOf("value", "slate", "others", true), QUAY = lookOf("value", "slate", "others", true);
/** The look of no value. */
const NONE: ItemLook = { props: { "data-item-color": "unset", style: {} }, swatch: undefined, said: undefined, entry: undefined, paint: undefined };
/** Each owner's look; each number its own, two of one step's. */
const look = (_kind: string, [answer]: ItemColors): ItemLook => {
    if (answer?.type === "String") return { Harbour: HARBOUR, Elmway: ELMWAY, Quay: QUAY }[answer.value] ?? NONE;
    if (answer?.type === "Float") return lookOf("step", answer.value < 5 ? "heat.1" : "heat.5", answer.value < 5 ? "step 0" : "step 4");
    return NONE;
};
const read = (specs: ReadonlyMap<string, unknown>): Map<string, PaintReading> => new Map([...specs.keys()].map((key, i) => [key, { color: `c${i}`, fill: `f${i}`, ink: `i${i}` }]));

describe("the colours the probe is asked for", () => {
    it("are one a colour, however many items take it, whichever entry names it", () => {
        const items = [...Array.from({ length: 50 }, (_, i) => rack(`H${i}`, text("Harbour"))), rack("E", text("Elmway")), rack("Q", text("Quay")), rack("N", [variant("Null", null)])];
        const { specs, byItem } = itemLooks(items, look);
        expect([...specs.values()]).toEqual([
            { form: "value", color: "purple", fill: "purple fill", ink: "fg" }, { form: "value", color: "slate", fill: "slate fill", ink: "fg" },
        ]);
        expect(byItem.size).toBe(53);
        expect([...itemLooks(Array.from({ length: 200 }, (_, i) => rack(`P${i}`, number(i / 20))), look).specs.values()].map((spec) => spec.form)).toEqual(["step", "step"]);
    });

    it("are asked again only as another is named: not for an item more, nor for none with a value", () => {
        const one = itemLooks([rack("A", text("Harbour"))], look).signature;
        expect(itemLooks([rack("A", text("Harbour")), rack("B", text("Harbour")), rack("C", [variant("Null", null)])], look).signature).toBe(one);
        expect(itemLooks([rack("A", text("Harbour")), rack("B", text("Quay"))], look).signature).not.toBe(one);
        expect(itemLooks([rack("A", [variant("Null", null)])], look).signature).toBe("");
    });

    it("are none of an item nothing colours", () => {
        expect(itemLooks([rack("A", text("Harbour"))], () => undefined)).toEqual({ byItem: new Map(), specs: new Map(), signature: "" });
    });
});

describe("an item's colour, once they are read", () => {
    const items = [rack("A", text("Harbour")), rack("B", text("Harbour")), rack("E", text("Elmway")), rack("Q", text("Quay")), rack("N", [variant("Null", null)]), rack("P", number(1)), rack("R", number(1.5)), rack("S", number(9))];
    const looks = itemLooks(items, look), paints = itemPaints(looks, read(looks.specs));
    const of = (key: string) => paints.get(items.find((item) => item.label === key)!.key);

    it("is its colour's, its step's, or none, with the entry it is dimmed by", () => {
        expect(of("A")).toEqual({ form: "value", color: "c0", fill: "f0", ink: "i0", entry: "harbour", others: false });
        expect(of("E")).toEqual({ form: "value", color: "c1", fill: "f1", ink: "i1", entry: "others", others: true });
        expect(of("P")).toEqual({ form: "step", color: "c2", fill: "f2", ink: "i2", entry: "step 0", others: false });
        expect(of("N")).toEqual({ form: "unset", entry: undefined, others: false });
    });

    it("is one object for every item painted alike: two of a value, two of Others, two numbers of a step", () => {
        expect([Object.is(of("A"), of("B")), Object.is(of("E"), of("Q")), Object.is(of("P"), of("R")), Object.is(of("P"), of("S"))]).toEqual([true, true, true, false]);
    });

    it("stands while its entry is held up, and with none; else it is dimmed; one nothing colours stands", () => {
        expect([litAlpha(of("A"), undefined), litAlpha(of("A"), "harbour"), litAlpha(of("E"), "harbour"), litAlpha(of("N"), "harbour"), litAlpha(undefined, "harbour")])
            .toEqual([1, 1, LEGEND_DIM, LEGEND_DIM, 1]);
    });
});
