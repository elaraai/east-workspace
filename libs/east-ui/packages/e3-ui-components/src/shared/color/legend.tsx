/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Colour by's legend: the stacked bars' strip over the builder's footer, drawn
 * by the bars' own parts (`../bars/bar-legend.tsx`). Its caption is the
 * colouring's label; its entries are the values that have a colour, or a
 * range's steps, then Others and Unset. What it says, its entries or why it
 * has none, is `said.ts`'s, which a phone's menu says too.
 *
 * - **An entry under the pointer, or the keyboard's,** dims every item that is
 *   not its own, and a click holds it. The strip says so on the builder's
 *   frame alone (`data-color-lit`, `--color-dim`), which the items' styles
 *   read, so no item is drawn again.
 * - **An entry held goes with what it is an entry of:** as the legend lists it
 *   no more, as another colouring's is drawn, as items are no longer drawn one
 *   by one, and as the strip goes, on a phone. Nothing else would let it go,
 *   and a canvas that dims its own marks reads the store alone.
 * - **Before the values are known** it stands with its caption alone, so
 *   nothing moves as they land.
 * - **Where a builder's stacked bars have a legend too,** the two share the
 *   strip, this one first, each with its own store.
 *
 * @packageDocumentation
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Box, Button, useChakraContext } from "@chakra-ui/react";
import { StringType, equalFor } from "@elaraai/east";
import { resolveColor, useSlotClass, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { BarLegendPart, LegendPart, type LegendEntry } from "../bars/bar-legend.js";
import type { BarLegendData, BarStageStore } from "../bars/stages.js";
import { paintCss } from "./colors.js";
import { colorWords } from "./messages.js";
import { FRAME, useLegendSaid, type LegendGiven } from "./said.js";
import type { ColorLegendEntry } from "./scale.js";

const sameText = equalFor(StringType);

/** What a page finds the strip's caption and its entries by. */
const MARKS = { title: "data-color-legend-title", entry: "data-color-entry" } as const;
/** How strongly an item that is not the lit entry's shows: a stacked bar's dimmed slice's. */
const DIMMED = "0.22";
/** What the frame says while an entry is lit. */
const LIT = "data-color-lit", DIM = "--color-dim";

/** Props of {@link ColorLegend}. */
export interface ColorLegendProps extends LegendGiven {
    readonly onRetry: () => void;
    /** Which entry is lit: the colours' own store. */
    readonly highlight: BarStageStore;
    /** The stacked bars' legend, where the builder has one: after this one, on the same strip. */
    readonly bars?: BarLegendData | undefined;
}

/** Marks the builder's frame with the lit entry, for its items' styles. */
function useLit(strip: { readonly current: HTMLElement | null }, entries: readonly ColorLegendEntry[] | undefined, highlight: BarStageStore): void {
    const lit = useSyncExternalStore(highlight.subscribe, highlight.get, highlight.get);
    const entry = lit === undefined ? undefined : entries?.find((one) => sameText(one.key, lit));
    const dim = entry?.dim;
    useLayoutEffect(() => {
        const frame = strip.current?.closest<HTMLElement>(FRAME);
        if (dim === undefined || frame === null || frame === undefined) return undefined;
        frame.setAttribute(LIT, "");
        frame.style.setProperty(DIM, DIMMED);
        frame.style.setProperty(dim, "1");
        return () => {
            frame.removeAttribute(LIT);
            frame.style.removeProperty(DIM);
            frame.style.removeProperty(dim);
        };
    }, [strip, dim]);
}

/** The legend (see the module docs). */
export function ColorLegend({ onRetry, highlight, bars, ...given }: ColorLegendProps) {
    const styles = useSlotStyles("stackedBars"), slot = useSlotClass();
    const system = useChakraContext();
    const strip = useRef<HTMLDivElement>(null);
    const { key, label } = given.coloring, { entries, words, instead, failed } = useLegendSaid(strip, given);
    useLit(strip, entries, highlight);
    // What is held is this colouring's, while its items are drawn one by one and the strip stands: its part lets go of an
    // entry it lists no more, and has none to list it by where it says something else in their place.
    const lights = instead === undefined;
    useEffect(() => () => { highlight.hold(undefined); highlight.set(undefined); }, [key, lights, highlight]);
    const shown = useMemo((): LegendEntry[] => {
        const resolve = (token: string) => resolveColor(system, token);
        if (instead !== undefined) return instead.entries.map(({ key, words, token }) => ({ key, label: words, color: resolve(token), edged: true }));
        return (entries ?? []).map(({ key, words, swatch }) => ({
            key, label: words, edged: typeof swatch === "object",
            color: swatch === undefined ? undefined : typeof swatch === "string" ? resolve(swatch) : paintCss(swatch, resolve),
        }));
    }, [system, entries, instead]);
    return (
        <Box ref={strip} css={styles.legend} role="region" aria-label={colorWords.legend(label)} data-color-legend="">
            <LegendPart title={instead?.title ?? label} entries={shown} store={instead === undefined ? highlight : null} marks={MARKS}>
                {words !== undefined && <span className={slot(styles.legendSaid)} data-color-said="">{words}</span>}
                {failed && (
                    <>
                        <span className={slot(styles.legendSaid)} role="alert" data-failed="" data-color-said="">{colorWords.failed}</span>
                        <Button css={styles.legendRetry} size="xs" variant="ghost" onClick={onRetry}>{colorWords.retry}</Button>
                    </>
                )}
            </LegendPart>
            {bars !== undefined && <BarLegendPart legend={bars} next />}
        </Box>
    );
}
