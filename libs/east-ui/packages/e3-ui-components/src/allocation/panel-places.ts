/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Where each open panel of a board rests, and how far it has scrolled (#2093),
 * held outside React's state: a panel tells it as it is laid out and as it
 * scrolls, and the links and what stands over them read it, so a scroll draws
 * those again and nothing else of the board.
 *
 * A place is the panel's own offset in the board, which a slide does not move:
 * links are laid out where the panels come to rest.
 *
 * @packageDocumentation
 */

import { useCallback, useLayoutEffect, type RefObject } from "react";
import type { PanelPlace } from "./panel-links.js";

/** The panes' head, the recipe's: the rows are under it, and under the panel's summary where it has one. */
export const PANEL_HEAD = 48;

const samePlace = (a: PanelPlace | undefined, b: PanelPlace | undefined): boolean => a === b || (a !== undefined && b !== undefined
    && a.left === b.left && a.width === b.width && a.edge === b.edge && a.height === b.height && a.under === b.under && a.top === b.top && a.across === b.across);

/** Every open panel's place, by its slot. */
export class PanelPlaces {
    private places: ReadonlyMap<string, PanelPlace> = new Map();
    private readonly listeners = new Set<() => void>();

    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };

    readonly get = (): ReadonlyMap<string, PanelPlace> => this.places;

    /** A panel's place; `undefined` as it folds. */
    set(slot: string, place: PanelPlace | undefined): void {
        if (samePlace(this.places.get(slot), place)) return;
        const next = new Map(this.places);
        if (place === undefined) next.delete(slot); else next.set(slot, place);
        this.places = next;
        for (const listener of this.listeners) listener();
    }
}

/** How far an element's left edge is from an element around it, as they are laid out: a slide's transform is no part of it. */
function offsetIn(el: HTMLElement, around: HTMLElement): number {
    let left = 0, at: HTMLElement | null = el;
    while (at !== null && at !== around) { left += at.offsetLeft + (at === el ? 0 : at.clientLeft); at = at.offsetParent as HTMLElement | null; }
    return left;
}

/**
 * How far what a pane scrolls starts from the pane's own left edge, unscrolled: a scrollbar on that side, which an engine
 * counts in the pane's `clientLeft`, in its content's `offsetLeft`, or in both. A slide moves the two alike.
 */
const insetIn = (content: HTMLElement, pane: HTMLElement): number => content.getBoundingClientRect().left - pane.getBoundingClientRect().left + pane.scrollLeft;

/**
 * Tells the board where a panel rests, as it is laid out, as its size changes and as it scrolls.
 *
 * @param places - The board's places
 * @param slot - The panel's slot
 * @param root - The panels' box, which the places are in
 * @param pane - The panel's scroll element
 * @param under - How tall what is pinned under the panel's head is: its summary, or nothing (px)
 * @param content - What its places are counted from, where a scrollbar stands before it; the pane itself where left out
 */
export function usePanelPlace(places: PanelPlaces, slot: string, root: RefObject<HTMLElement | null>, pane: RefObject<HTMLElement | null>, under: number, content?: RefObject<HTMLElement | null>): void {
    const read = useCallback(() => {
        const around = root.current, el = pane.current;
        if (around === null || el === null) return;
        const edge = offsetIn(el, around);
        places.set(slot, { edge, left: content?.current == null ? edge : edge + insetIn(content.current, el), width: el.clientWidth, height: Math.max(0, el.clientHeight - PANEL_HEAD - under), under, top: el.scrollTop, across: el.scrollLeft });
    }, [places, slot, root, pane, under, content]);
    // A neighbour that opens or folds moves this one: read again with every render of the board.
    useLayoutEffect(read);
    useLayoutEffect(() => {
        const el = pane.current;
        if (el === null) return undefined;
        el.addEventListener("scroll", read, { passive: true });
        const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(read);
        observer?.observe(el);
        return () => { el.removeEventListener("scroll", read); observer?.disconnect(); places.set(slot, undefined); };
    }, [places, slot, pane, read]);
}
