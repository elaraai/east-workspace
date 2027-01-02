/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The colour of an event while Colour by is on (east-workspace#2172): the
 * frame, which holds the choice (`../frame/index.tsx`), hands the canvas each
 * event's look, and each element of an event — a bar, a tile, a chip, a
 * milestone — asks for its own, as it asks whether its event is drafted
 * (`element-draft.ts`). So a choice draws the elements again and nothing
 * else: no row, and nothing is placed again. What an app draws from its own
 * `series` is no event's, and takes none.
 *
 * - **A bar, a tile and a chip** are the data, so the box takes the colour and
 *   its form keeps saying how sure its job is (the recipe's `plan/color.ts`).
 *   One its state fills — unsaved, removed, rejected — keeps that fill, and a
 *   swatch before its label shows the colour.
 * - **A milestone's** glyph is in the colour, its drafted halo round it. An
 *   exception is the warning it is, and a decision an app's own: neither asks.
 * - **The colour in words** rides the element (`data-item-said`), for the
 *   canvas's one tooltip to say last (`../root/overlays.tsx`), and ends its
 *   description, for a screen reader to say after how it moves
 *   (`useItemDescription`, `shared/color/describe.tsx`).
 * - **The stacked bars** an app draws step down one hue meanwhile, so a hue
 *   means one thing at a time ({@link usePlanBarStages}).
 *
 * @packageDocumentation
 */

import { createContext, useContext, useMemo, type CSSProperties } from "react";
import { StringType, equalFor } from "@elaraai/east";
import { useSlotClass, useSlotStyles, type ItemColorProps, type ItemSwatchProps } from "@elaraai/east-ui-components/internal";
import { oneHue, type BarLegendData, type ResolvedBarStage } from "../../shared/bars/stages.js";
import type { ItemColors } from "../../shared/color/look.js";
import type { ColorBy } from "../../shared/color/use-color-by.js";
import { parseEventRef } from "../../shared/schedule/event-ref.js";
import { PlanSelectableContext } from "./element-select.js";

const stringEqual = equalFor(StringType);

/** Each event's look, by its kind and its answers, while a colouring is on; `undefined` with none. */
export const PlanItemLookContext = createContext<ColorBy["look"] | undefined>(undefined);

/** What an element's event is coloured by, as the element draws it. */
export interface PlanElementColor {
    /** What the element is marked by, for the recipe and the tooltip: nothing, with no colouring on. */
    readonly marks: Pick<Partial<ItemColorProps>, "data-item-color" | "data-item-line"> & { readonly "data-item-said"?: string | undefined };
    /** Its colours, as the custom properties the recipe reads. */
    readonly style: CSSProperties | undefined;
    /** Its swatch, where its state fills it. */
    readonly swatch: ItemSwatchProps | undefined;
}

/** An element of no colour: as it is drawn with no colourings. */
const NO_COLOR: PlanElementColor = { marks: {}, style: undefined, swatch: undefined };

/**
 * What an element's event is coloured by.
 *
 * @param key - The element's key
 * @param colors - Its event's answers to its kind's colourings
 * @param filled - Whether its state fills it: it keeps that fill, and its swatch alone shows the colour
 * @returns Its colour: none with no colouring on, and for an element that is no event's
 */
export function usePlanElementColor(key: string, colors: ItemColors, filled = false): PlanElementColor {
    const lookOf = useContext(PlanItemLookContext);
    const isEvent = useContext(PlanSelectableContext);
    const on = lookOf !== undefined;
    const kind = useMemo(() => {
        const ref = on && isEvent(key) ? parseEventRef(key) : undefined;
        return ref?.success === true ? ref.value.kind : undefined;
    }, [on, isEvent, key]);
    const look = kind === undefined ? undefined : lookOf?.(kind, colors, { filled });
    return useMemo(() => {
        if (look === undefined) return NO_COLOR;
        const { style, ...marks } = look.props;
        // The box itself wears the colour, so it has a swatch only where its state's fill is in the colour's place.
        return { marks: { ...marks, "data-item-said": look.said }, style, swatch: filled ? look.swatch : undefined };
    }, [look, filled]);
}

/**
 * The swatch before an element's label, where its state fills it; nothing for any other.
 *
 * @param props.color - The element's colour
 * @returns The swatch
 */
export function PlanItemSwatch({ color }: { color: PlanElementColor }) {
    return color.swatch === undefined ? null : <HeldSwatch swatch={color.swatch} />;
}

/** The swatch itself: a component of its own, so no other element works out a class for it. */
function HeldSwatch({ swatch }: { swatch: ItemSwatchProps }) {
    const styles = useSlotStyles("itemColor"), slot = useSlotClass();
    return <span className={slot(styles.swatch)} {...swatch} />;
}

/** Every stage of the stacked bars' legend, in its order, while they step down one hue: what each stage's step is counted among. */
export type PlanBarHues = readonly ResolvedBarStage[];

/** The stacked bars in one hue, while the events are coloured; `undefined` while they are not, each in its app's colours. */
export const PlanBarHuesContext = createContext<PlanBarHues | undefined>(undefined);

/**
 * Whether the colours' strip lists the stacked bars, so the canvas's own foot does not: from the moment a colouring is on,
 * which is before the events and the bars are drawn by it.
 */
export const PlanBarsOnStripContext = createContext(false);

/**
 * A row's stacked bars' stages as they are drawn: in their app's colours, or,
 * while a colouring is on, down the one-hue ramp — by their places in the
 * legend where it lists them all, so a stage is one colour in both, else by
 * their own.
 *
 * @param stages - The row's stages
 * @returns The stages to draw
 */
export function usePlanBarStages(stages: readonly ResolvedBarStage[]): readonly ResolvedBarStage[] {
    const hues = useContext(PlanBarHuesContext);
    return useMemo(() => {
        if (hues === undefined) return stages;
        const listed = stages.every((stage) => hues.some((one) => stringEqual(one.key, stage.key)));
        return oneHue(stages, listed ? hues : stages);
    }, [stages, hues]);
}

/**
 * The stacked bars' legend as they are drawn while a colouring is on.
 *
 * @param legend - The legend, in its app's colours
 * @returns It down the one-hue ramp
 */
export const oneHueLegend = (legend: BarLegendData): BarLegendData => ({ ...legend, stages: oneHue(legend.stages) });
