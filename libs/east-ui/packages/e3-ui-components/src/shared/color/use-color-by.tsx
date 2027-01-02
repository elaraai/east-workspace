/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Colour by, for a builder's renderer (east-workspace#2172): one hook that
 * takes what its payload lists and gives back the toolbar's item, the legend
 * and each item's look. Every rule of it is this folder's; a builder says only
 * which element is the item, and whether it is a card, a tile, a cell or a
 * form of its own.
 *
 * ```tsx
 * // 1. Once, in the component that lays the builder out.
 * const color = useColorBy({
 *     kinds: value.kinds,              // each { key, colorings }; a source of another name: { key, colorings, source }
 *     initialColor: value.initialColor,
 *     readOnly: value.colorReadOnly,   // the colours are the app's alone: a person picks what to colour by, and changes none
 *     chrome,                          // the payload's slice chrome, `undefined` with none
 *     storageKey,                      // the key the builder keeps its own view under
 * });
 *
 * // 2. In the toolbar, straight after the rail's items. `undefined` with no colourings.
 * const items = [...rail, color.item, ...];
 *
 * // 3. Over the footer, before it. `null` with nothing on, and on a phone, whose menu says the same: ask it there too.
 * const bars = color.barLegend(legendOf(runs));   // only a builder with stacked bars
 * {color.legend({ phone, bars, zoomIn: pastTheCap }) ?? (bars !== undefined && <BarLegend legend={bars} label="…" />)}
 *
 * // 4. Where an item is drawn. `undefined` with nothing on: draw it as it is today.
 * const look = color.look(event.kind, event.colors, { filled: unsaved || selected });
 * const worn = useSlotStyles("itemColor");
 * <Box css={[styles.event, look && worn.card]} {...look?.props}>
 *     {look?.swatch && <Box as="span" css={worn.swatch} {...look.swatch} />}
 *     {title}
 * </Box>
 * // its tooltip's last line: look?.said — "Customer · Adze Works", "Customer · Unset"
 * ```
 *
 * - **`filled`** is for an item a state fills — unsaved, selected, refused,
 *   removed: it keeps that fill, and its swatch alone shows the colour.
 * - **The styles** are the `itemColor` recipe's `card`, `tile` and `cell`, and
 *   `dim` for an item coloured some other way, laid after the item's own. An
 *   item on another paper than `bg.surface` has its own recipe set
 *   `--item-paper`, and one that is not at full strength at rest,
 *   `--item-rest`; a part with a ground of its own is `data-item-ground`, and
 *   where that is a status tint, which is see-through, spreads `itemGroundOf`. An
 *   item that is none of them — a Plan's bar — styles itself by the same
 *   marks, from the fragments in `theme/item-color.ts`.
 * - **Another colouring chosen** changes the items, the legend and the bars at
 *   once, as its values land: until then they stay as they are, in the last
 *   one's colours, or with none, and the control alone says the new one. A
 *   builder that opens with one on draws its items plain until then, marked
 *   `unset`; one whose read failed draws them as with None.
 * - **A look is one object** for every item that shares it, until what is on
 *   moves: hand it to a memoised item as a prop. Another person's change that
 *   moves no value and no end moves none.
 * - **Spread the whole of `look.props`** on an element of the builder's frame:
 *   the legend names Others while one so marked is there (`said.ts`).
 * - **A canvas** paints with `look.paint`, and dims what is not
 *   `color.highlight.get()`'s: compare it with `look.entry`, and hear it by
 *   `color.highlight.subscribe`. What it paints is no element, so it wears
 *   `data-item-others` itself while it paints an item of Others.
 * - **Stacked bars** are drawn by `color.bars(stages, everyStage)`, which is
 *   the stages themselves with nothing on.
 * - **The shared library card** takes `look` as its `color`:
 *   `look && { props: look.props, swatch: look.swatch }`.
 *
 * Its tests run `checkColorBy` (`color-by.test-utils.ts`).
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useChakraContext } from "@chakra-ui/react";
import { ArrayType, DictType, StringType, StructType, equalFor, type ValueTypeOf, type option } from "@elaraai/east";
import type { RecordSlicesChromeType } from "@elaraai/east-ui/internal";
import { ColoringType } from "@elaraai/e3-ui/internal";
import { useDataStable, useFormatters, type ToolbarItem } from "@elaraai/east-ui-components";
import { resolveColor } from "@elaraai/east-ui-components/internal";
import { createBarStageStore, oneHue, type BarLegendData, type BarStageStore, type ResolvedBarStage } from "../bars/stages.js";
import { sourcePart, type SourcesChrome } from "../schedule/visibility.js";
import type { ItemColorChoice } from "./colors.js";
import { useColorByItem } from "./item.js";
import { joinColorings, type JoinedColoring, type KindColorings } from "./join.js";
import { NO_CHOICE, colorsGiven, coloringOn, fitting, isChanged, useColorChoice, withColor, withColoring, withEnd } from "./kept.js";
import { ColorLegend } from "./legend.js";
import { WAITING_LOOK, looksOf, type ItemColors, type ItemLook, type LookOptions } from "./look.js";
import type { ChosenEnds } from "./range.js";
import { useColorRead } from "./reads.js";
import { createZoomTold, type ZoomIn } from "./said.js";
import { ColoringFieldsType, colorScale, fieldsOf } from "./scale.js";

/** What a builder gives the hook. */
export interface ColorByOptions {
    /**
     * Its kinds of item, in the order its payload lists them — an Allocation's requests last — each with its
     * `colorings`, and the source of the slice its rows come through where that is not its `key`.
     */
    readonly kinds: readonly (KindColorings & { readonly source?: string | undefined })[];
    /** The payload's `initialColor`. */
    readonly initialColor: option<string>;
    /** The payload's `colorReadOnly`: the colours are the app's alone, and what the person changed of them before is not used. */
    readonly readOnly: boolean;
    /** The payload's slice chrome, whose sources are asked and whose `persist` the choice is kept by; `undefined` with no slice. */
    readonly chrome: (SourcesChrome & Pick<ValueTypeOf<RecordSlicesChromeType>, "persist">) | undefined;
    /** The key the builder keeps its own view under: the choice is kept under it, with `.color` after it. */
    readonly storageKey: string;
    /** The control's fold steps' rank among its toolbar's: 10 or more, the host's own rank by default. */
    readonly rank?: number | readonly number[] | undefined;
}

/** What a builder's legend stands beside. */
export interface ColorLegendOptions {
    /** Whether the builder is a phone's: no strip stands there, as the menu says the same. */
    readonly phone?: boolean | undefined;
    /** The legend of the builder's stacked bars, where it draws any: on the one strip, after the colours'. */
    readonly bars?: BarLegendData | undefined;
    /** Its items are not drawn one by one — past its cap — so none shows a colour: it says to zoom in, or what it is given. */
    readonly zoomIn?: ZoomIn;
}

/** What a builder draws by. */
export interface ColorBy {
    /** The toolbar's item, straight after the filters; `undefined` for a builder whose app lists no colourings. */
    readonly item: ToolbarItem | undefined;
    /** The strip over its footer; `null` with nothing on, and on a phone. */
    readonly legend: (options?: ColorLegendOptions) => ReactNode;
    /**
     * Whether the items are drawn by a colouring: in its colours, or plain where the builder opened with one whose values
     * are still read. What steps back for the colours — stacked bars, a shift's own colour — goes by this, and never by
     * `on`, so it changes with the items.
     */
    readonly colored: boolean;
    /**
     * An item's look, by its kind and its `colors`; `undefined` with nothing on: the item is then drawn as it is with no
     * colourings, by the one function that says so. The same function until what a colouring chosen asks has landed, so no
     * item is drawn again for it before it has its colour.
     */
    readonly look: (kind: string, colors: ItemColors, options?: LookOptions) => ItemLook | undefined;
    /** The colouring the legend is of, its label and the column whose cells take it: the one that is on, or the last while that one's values are read; `undefined` for None. */
    readonly on: JoinedColoring | undefined;
    /** Stacked bars' stages: down the one-hue ramp while the items are `colored`, by their places among every stage drawn. */
    readonly bars: (stages: readonly ResolvedBarStage[], among?: readonly ResolvedBarStage[]) => readonly ResolvedBarStage[];
    /** The same of the bars' legend. */
    readonly barLegend: (legend: BarLegendData | undefined) => BarLegendData | undefined;
    /** Which of the legend's entries is lit, for a canvas that dims its own marks: one of its looks' `entry`. */
    readonly highlight: BarStageStore;
}

/** The kinds as they are compared: the same data, however often the page gives it. */
const KindsType = ArrayType(StructType({ key: StringType, source: StringType, colorings: ArrayType(ColoringType) }));
const sameKinds = equalFor(KindsType);
/** What the scale is worked out of beside its answers, each compared as the data it is: a page evaluated again makes it anew. */
const sameFields = equalFor(ArrayType(ColoringFieldsType)), sameTexts = equalFor(DictType(StringType, StringType));
const sameColors = (a: ReadonlyMap<string, ItemColorChoice>, b: ReadonlyMap<string, ItemColorChoice>): boolean => sameTexts(new Map(a), new Map(b));
const sameEnds = (a: ChosenEnds | undefined, b: ChosenEnds | undefined): boolean => Object.is(a?.from, b?.from) && Object.is(a?.to, b?.to);
/** A colouring with no colour of the person's. */
const NO_COLORS: ReadonlyMap<string, ItemColorChoice> = new Map();

/** No item has a colour: nothing is on, or what is on could not be read. */
const NO_LOOK = () => undefined;
/** Every item plain: the builder opened with a colouring on, whose values are not known yet. */
const WAITING = () => WAITING_LOOK;
const sameText = equalFor(StringType);

/**
 * Colour by, for a builder's renderer (see the module docs).
 *
 * @param options - What its payload lists, its slice and its storage key
 * @returns The toolbar's item, the legend and each item's look
 */
export function useColorBy({ kinds: given, initialColor, readOnly, chrome, storageKey, rank }: ColorByOptions): ColorBy {
    const system = useChakraContext(), formatters = useFormatters();
    const kinds = useDataStable(given.map(({ key, source, colorings }) => ({ key, source: source ?? key, colorings: [...colorings] })), sameKinds);
    const colorings = useMemo(() => joinColorings(kinds), [kinds]);
    const sources = useMemo(() => new Map(kinds.map(({ key, source }) => [key, source])), [kinds]);
    const sliceOf = useCallback((kind: string) => sourcePart(chrome, sources.get(kind) ?? kind), [chrome, sources]);
    const initial = initialColor.type === "some" ? initialColor.value : undefined;

    // What the person chose, as far as it still fits what the app lists.
    const [kept, keep] = useColorChoice(storageKey, chrome?.persist.type === "some" ? chrome.persist.value.type : undefined);
    const fits = useMemo(() => fitting(kept, colorings), [kept, colorings]);
    // Of colours that are the app's alone, what they chose to colour by: the rest is kept as it is, and not used.
    const choice = useMemo(() => (readOnly ? { ...fits, colors: NO_CHOICE.colors, ends: NO_CHOICE.ends } : fits), [fits, readOnly]);
    const on = coloringOn(choice, colorings, initial);
    const changed = isChanged(choice, colorings, initial);

    // What is on, and it alone, asks the slice.
    const { answers: landed, failed, retry, answersOf } = useColorRead(on, sliceOf);
    const known = landed !== undefined, reading = on !== undefined && !known && !failed;
    // What the items were last drawn by: a colouring, `null` for None and for one never answered, whose read failed, and
    // `undefined` before either. It stands while another's values are read, so the items go from one's colours to the
    // other's, with nothing drawn between.
    const [drawn] = useState((): { last: JoinedColoring | null | undefined } => ({ last: undefined }));
    useEffect(() => { if (!reading) drawn.last = on !== undefined && known ? on : null; }, [drawn, reading, known, on]);
    const { last } = drawn;
    const stands = !reading || last === null || last === undefined ? undefined : colorings.find((one) => sameText(one.key, last.key) && one.by.type === last.by.type);
    const shown = stands ?? on, answers = stands === undefined ? landed : answersOf(stands);
    const answered = shown !== undefined && answers !== undefined, waiting = reading && last === undefined, colored = answered || waiting;
    // What it is drawn by, the same object while what it is made of says the same: so is every look, and no item is drawn again.
    const offered = useDataStable(useMemo(() => colorings.map((coloring) => fieldsOf(coloring, sliceOf)), [colorings, sliceOf]), sameFields);
    const fields = shown === undefined ? undefined : offered[colorings.indexOf(shown)];
    const colors = useDataStable(useMemo(() => (shown === undefined ? NO_COLORS : colorsGiven(choice, shown)), [choice, shown]), sameColors);
    const ends = useDataStable(shown === undefined ? undefined : choice.ends[shown.key], sameEnds);
    const scale = useMemo(() => (shown === undefined || answers === undefined || fields === undefined ? undefined
        : colorScale({ coloring: shown, answers, fields, colors, ends, formatters })),
    [shown, answers, fields, colors, ends, formatters]);

    // Which of the legend's entries is lit: the legend lets it go as it goes.
    const [highlight] = useState(createBarStageStore);

    const look = useMemo(() => (waiting ? WAITING : shown === undefined || !answered ? NO_LOOK : looksOf({ coloring: shown, scale, resolve: (token) => resolveColor(system, token) })),
        [waiting, shown, answered, scale, system]);

    // A phone has no strip: what the builder would say on it is its menu's to say.
    const [zoom] = useState(createZoomTold);
    // The menu and the control are the chosen one's at once: its values, once they are known.
    const chosenScale = stands === undefined ? scale : undefined;
    const item = useColorByItem(useMemo(() => ({
        colorings, on, scale: chosenScale, readOnly, known, failed, onRetry: retry, zoom, changed, rank,
        onChoose: (next: JoinedColoring | undefined) => keep(withColoring(fits, next)),
        onColor: (value: string, color: ItemColorChoice) => { if (on !== undefined) keep(withColor(choice, on, value, color)); },
        onEnd: (end: keyof ChosenEnds, value: number) => { if (on !== undefined) keep(withEnd(choice, on, end, value)); },
        onReset: () => keep(NO_CHOICE),
    }), [colorings, on, chosenScale, readOnly, known, failed, retry, zoom, changed, rank, fits, choice, keep]));

    const bars = useCallback((stages: readonly ResolvedBarStage[], among?: readonly ResolvedBarStage[]) => (colored ? oneHue(stages, among) : stages), [colored]);
    const barLegend = useCallback((legend: BarLegendData | undefined) => (legend === undefined || !colored ? legend : { ...legend, stages: oneHue(legend.stages) }), [colored]);
    const legend = useCallback(({ phone, bars: beside, zoomIn }: ColorLegendOptions = {}): ReactNode => {
        zoom.tell(zoomIn);
        if (shown === undefined || phone === true) return null;
        return <ColorLegend coloring={shown} scale={scale} known={answered} failed={failed} onRetry={retry} highlight={highlight} bars={beside} zoomIn={zoomIn} />;
    }, [shown, scale, answered, failed, retry, highlight, zoom]);

    return useMemo(() => ({ item: colorings.length === 0 ? undefined : item, legend, colored, look, on: shown, bars, barLegend, highlight }),
        [colorings, item, legend, colored, look, shown, bars, barLegend, highlight]);
}
