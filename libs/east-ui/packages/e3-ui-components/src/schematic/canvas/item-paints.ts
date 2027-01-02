/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The items' colours while Colour by is on (east-workspace#2172), as the
 * canvas paints them: each item's look (`../../shared/color/look.ts`), its
 * colours — CSS, naming the theme's — resolved through the theme bridge's
 * probe as every colour the canvas draws in is (`theme.tsx`), one element a
 * colour and never one an item.
 *
 * Pure, and free of React, Chakra and the DOM. Unit-tested in
 * `item-paints.test.ts`.
 *
 * @packageDocumentation
 */

import type { ColorBy } from "../../shared/color/use-color-by.js";
import type { ItemLook } from "../../shared/color/look.js";
import type { DrawnItem } from "./drawn";

/** How strongly an item shows while the legend holds up another colour: the strip's own (`shared/color/legend.tsx`). */
export const LEGEND_DIM = 0.22;

/** A colour as the probe reads it: what an item's marks take of it, each as a context takes it. */
export interface PaintReading {
    /** What its dot, its ring and its footprint take: the value's colour whole, or the step's fill. */
    readonly color: string;
    /** What its pin is filled with: the value's light fill, or the step's. */
    readonly fill: string;
    /** Its words' ink on that fill. */
    readonly ink: string;
}

/** An item's colour, as the canvas paints it: a value's, a number's step, or none — no value, its dot hollow. */
export type ItemPaint = {
    /** The legend's entry it belongs to; `undefined` for none. */
    readonly entry: string | undefined;
    /** Whether it is one of Others, which the legend names while one is drawn. */
    readonly others: boolean;
} & ({ readonly form: "value" | "step" } & PaintReading | { readonly form: "unset" });

/** One colour the probe resolves, as CSS: a look's. */
export interface PaintSpec {
    readonly form: "value" | "step";
    /** A value's colour, whole. */
    readonly color: string;
    /** A step's fill. */
    readonly fill: string;
    /** The ink on a step's fill. */
    readonly ink: string;
}

/** The looks of a drawing's items, and every colour they name. */
export interface ItemLooks {
    /** Each item's look, by its id. */
    readonly byItem: ReadonlyMap<string, ItemLook>;
    /** Every colour the looks name, by its key. */
    readonly specs: ReadonlyMap<string, PaintSpec>;
    /** The colours' keys, in order: equal whenever the looks name the same. */
    readonly signature: string;
}

/** A look's colour's key: none for a look with no value. */
const keyOf = ({ paint, props }: ItemLook): string => (paint === undefined ? "" : [props["data-item-color"], paint.color, paint.fill, paint.ink].join("\u0000"));

/**
 * The looks of a drawing's items, and the colours the probe is to resolve for
 * them.
 *
 * @param items - The items drawn
 * @param look - An item's look, by its kind's slot and its answers
 * @returns The looks, and the colours they name
 */
export function itemLooks(items: readonly DrawnItem[], look: ColorBy["look"]): ItemLooks {
    const byItem = new Map<string, ItemLook>(), specs = new Map<string, PaintSpec>();
    for (const item of items) {
        const one = look(item.ref.kind, item.colors);
        if (one === undefined) continue;
        byItem.set(item.key, one);
        const { paint, props } = one, key = keyOf(one);
        if (paint === undefined || specs.has(key)) continue;
        specs.set(key, { form: props["data-item-color"] === "step" ? "step" : "value", color: paint.color, fill: paint.fill, ink: paint.ink });
    }
    return { byItem, specs, signature: [...specs.keys()].join("\n") };
}

/**
 * Each item's colour, resolved: one object for every item painted alike.
 *
 * @param looks - The items' looks
 * @param read - Each colour the probe resolved, by its key
 * @returns Each item's colour, by its id; an item whose colour the probe has not read has no value's
 */
export function itemPaints({ byItem, specs }: ItemLooks, read: ReadonlyMap<string, PaintReading>): ReadonlyMap<string, ItemPaint> {
    const out = new Map<string, ItemPaint>(), made = new Map<string, ItemPaint>();
    for (const [id, look] of byItem) {
        const key = keyOf(look), others = look.props["data-item-others"] !== undefined;
        const once = `${look.entry ?? ""}\u0000${others}\u0000${key}`;
        let paint = made.get(once);
        if (paint === undefined) {
            const spec = specs.get(key), colors = read.get(key);
            paint = spec === undefined || colors === undefined ? { form: "unset", entry: look.entry, others }
                : { form: spec.form, ...colors, entry: look.entry, others };
            made.set(once, paint);
        }
        out.set(id, paint);
    }
    return out;
}

/**
 * How strongly an item shows while the legend holds a colour up.
 *
 * @param paint - The item's colour
 * @param lit - The legend's entry held up; `undefined` for none
 * @returns `1` for the entry's own items, for an item nothing colours, and with none up; else {@link LEGEND_DIM}
 */
export const litAlpha = (paint: ItemPaint | undefined, lit: string | undefined): number => (lit === undefined || paint === undefined || paint.entry === lit ? 1 : LEGEND_DIM);
