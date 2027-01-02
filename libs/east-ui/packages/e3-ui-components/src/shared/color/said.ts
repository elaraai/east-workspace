/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a colouring's legend says, in the strip over a builder's footer
 * (`legend.tsx`) and, as a phone has no strip, in its menu's view
 * (`menu.tsx`): its entries, or why there are none.
 *
 * - **Until the values are known** there is nothing to say but its caption.
 * - **With nothing to name** it says No values. Where the read failed, that the
 *   colours could not be read, beside the last answer's entries where there is
 *   one.
 * - **Where items are not drawn one by one** it says to zoom in, or what the
 *   builder gives it in its entries' place.
 * - **Others** is named while an item drawn is one, though no value listed is:
 *   a new value typed into a draft, or one past those read. That is followed on
 *   the page itself ({@link useOthersDrawn}).
 *
 * @packageDocumentation
 */

import { useLayoutEffect, useMemo, useState, type RefObject } from "react";
import type { JoinedColoring } from "./join.js";
import { colorWords } from "./messages.js";
import { holdsOthers, legendEntries, type ColorLegendEntry, type ColorScale } from "./scale.js";

/** A legend of something else in the entries' place: a Schematic's density, past the rows it draws. */
export interface ColorLegendInstead {
    /** Its caption. */
    readonly title: string;
    /** Its entries, each a swatch and its words: a theme token's. */
    readonly entries: readonly { readonly key: string; readonly words: string; readonly token: string }[];
}

/** Whether items are not drawn one by one, so none shows a colour: it says to zoom in, or what it is given in its place. */
export type ZoomIn = boolean | ColorLegendInstead | undefined;

/** What a legend is of. */
export interface LegendGiven {
    /** The colouring that is on. */
    readonly coloring: JoinedColoring;
    /** What it is drawn by. */
    readonly scale: ColorScale;
    /** Whether what it asked has been answered. */
    readonly known: boolean;
    /** Whether the read failed. */
    readonly failed: boolean;
    readonly zoomIn: ZoomIn;
}

/** What a legend says. */
export interface LegendSaid {
    /** Its entries; `undefined` until its values are known, and where no item is drawn one by one. */
    readonly entries: readonly ColorLegendEntry[] | undefined;
    /** Its words in their place: that there are no values, or to zoom in; `undefined` for none. */
    readonly words: string | undefined;
    /** What the builder gives it in their place. */
    readonly instead: ColorLegendInstead | undefined;
    /** Whether it says the read failed, with Retry. */
    readonly failed: boolean;
}

/** A builder's frame: what holds its items, its strip and a phone's view. */
export const FRAME = "[data-builder-frame]";
/** What an item that is one of Others is marked by (`look.ts`), and what finds one. */
const MARK = "data-item-others", MARKED = `[${MARK}]`;

/** An item that is one of Others among what a change of the page brought or marked; `null` for none. */
function broughtBy(changes: readonly MutationRecord[]): Element | null {
    for (const { type, target, addedNodes } of changes) {
        for (const node of type === "attributes" ? [target] : addedNodes) {
            if (!(node instanceof Element) || !node.isConnected) continue;
            const found = node.matches(MARKED) ? node : node.querySelector(MARKED);
            if (found !== null) return found;
        }
    }
    return null;
}

/**
 * Whether an item drawn on a builder is one of Others, as it stands: an edit
 * undone, a filter, another week and a scroll each move it.
 *
 * It follows one such item on the page, and looks for another only as that one
 * goes, so no item draws or says anything for it; with none there, it looks at
 * what a change brings, and no further.
 *
 * @param at - An element of the builder's frame
 * @param follow - Whether it is to be known at all
 * @returns Whether one is drawn; `false` while it is not followed
 */
function useOthersDrawn(at: RefObject<Element | null>, follow: boolean): boolean {
    const [drawn, setDrawn] = useState(false);
    useLayoutEffect(() => {
        const frame = follow ? at.current?.closest(FRAME) : undefined;
        if (frame === undefined || frame === null) return undefined;
        let one = frame.querySelector(MARKED);
        setDrawn(one !== null);
        const observer = new MutationObserver((changes) => {
            if (one !== null && frame.contains(one) && one.hasAttribute(MARK)) return;
            one = one === null ? broughtBy(changes) : frame.querySelector(MARKED);
            setDrawn(one !== null);
        });
        observer.observe(frame, { subtree: true, childList: true, attributes: true, attributeFilter: [MARK] });
        return () => observer.disconnect();
    }, [at, follow]);
    return follow && drawn;
}

/**
 * What a colouring's legend says (see the module docs).
 *
 * @param at - The element it is drawn in, in the builder's frame
 * @param given - The colouring, what it is drawn by, and how its read stands
 * @returns Its entries, or its words
 */
export function useLegendSaid(at: RefObject<Element | null>, { coloring, scale, known, failed, zoomIn = false }: LegendGiven): LegendSaid {
    const drawn = zoomIn === false;
    // Followed only where nothing listed is one already, and an item may be.
    const others = useOthersDrawn(at, drawn && known && coloring.by.type === "category" && !holdsOthers(scale));
    const entries = useMemo(() => (drawn && known ? legendEntries(coloring, scale, others) : undefined), [drawn, known, coloring, scale, others]);
    return {
        entries, instead: typeof zoomIn === "object" ? zoomIn : undefined, failed: drawn && failed,
        words: zoomIn === true ? colorWords.zoomIn : !failed && entries?.length === 0 ? colorWords.noValues : undefined,
    };
}

/** Whether a builder's items are drawn one by one, as it last said: what a phone's menu reads, which the builder draws no strip beside. */
export interface ZoomTold {
    readonly get: () => ZoomIn;
    readonly tell: (zoomIn: ZoomIn) => void;
    readonly subscribe: (listener: () => void) => () => void;
}

/** Makes one: nothing said yet. */
export function createZoomTold(): ZoomTold {
    const listeners = new Set<() => void>();
    let told: ZoomIn;
    return {
        get: () => told,
        tell(zoomIn) {
            if (Object.is(zoomIn, told)) return;
            told = zoomIn;
            // The builder says it as it is drawn, when no other component may be.
            queueMicrotask(() => { for (const listener of [...listeners]) listener(); });
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
    };
}
