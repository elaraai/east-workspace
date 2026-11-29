/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * The canvas's laid-out plot width, measured ONCE on the ruler track instead
 * of once per row (#1806). Every row's plot (`RowShell`, `GroupRow`, `RunRow`,
 * narrow cards) shares the ruler track's exact width by CSS grid / inset
 * construction (`--plan-gutter-w`, `--plan-rail-w`, vertical scrollbar, and
 * narrow's 25px card inset). Measuring the track once and publishing it through
 * an external store lets rows mounting during scroll read the current width on
 * their first render with zero per-row `getBoundingClientRect` calls, zero
 * per-row `ResizeObserver` registrations, and zero nested re-renders — while a
 * resize still flushes every subscribed row synchronously before paint (#1735).
 *
 * @packageDocumentation
 */

import { createContext, useContext, useLayoutEffect, useSyncExternalStore, type RefObject } from "react";
import { flushSync } from "react-dom";

/** External store holding the canvas's laid-out plot width, in CSS px (fractions kept). */
export interface PlanPlotWidthStore {
    /** Current laid-out plot width; `undefined` before layout or when unlaid (jsdom 0px). */
    get(): number | undefined;
    /** Update the laid-out plot width and notify subscribers only when it moved. */
    set(width: number | undefined): void;
    /** Subscribe to plot-width changes. */
    subscribe(listener: () => void): () => void;
}

/**
 * Create a plot-width store for one Plan canvas mount (#1806).
 *
 * @returns The new store, initially `undefined`
 */
export function createPlanPlotWidth(): PlanPlotWidthStore {
    let width: number | undefined = undefined;
    const listeners = new Set<() => void>();
    return {
        get: () => width,
        set(next) {
            if (next === width) return;
            width = next;
            for (const listener of listeners) listener();
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
    };
}

const NO_SUBSCRIBE = () => () => undefined;
const NO_WIDTH = (): number | undefined => undefined;
const INERT_STORE: PlanPlotWidthStore = {
    get: NO_WIDTH,
    set: () => undefined,
    subscribe: NO_SUBSCRIBE,
};

/** The canvas's laid-out plot-width store, provided once per mount by `usePlanCanvas`. */
export const PlanPlotWidthContext = createContext<PlanPlotWidthStore>(INERT_STORE);

/**
 * Subscribe to the canvas's laid-out plot width (#1806).
 *
 * @param active - When `false`, skips subscribing and returns `undefined`
 * @returns The laid-out plot width in CSS px (fractions kept), or `undefined` before layout / in jsdom
 */
export function usePlanPlotWidth(active = true): number | undefined {
    const store = useContext(PlanPlotWidthContext);
    return useSyncExternalStore(
        active ? store.subscribe : NO_SUBSCRIBE,
        active ? store.get : NO_WIDTH,
    );
}

/**
 * Measure the ruler track once and publish its laid-out width to the canvas's
 * plot-width store (#1806). The initial reading runs in `useLayoutEffect`
 * before first paint; subsequent resizes flush synchronously in the
 * `ResizeObserver` delivery so rows never paint a frame at the previous width
 * (#1735). Does not clear the store on unmount so desktop↔narrow and tab swaps
 * hand off directly in the next layout pass without a blank frame.
 *
 * @param ref - The ruler track element (`PlanRuler` or `NarrowRuler`)
 */
export function useMeasurePlotWidth(ref: RefObject<HTMLElement | null>): void {
    const store = useContext(PlanPlotWidthContext);
    useLayoutEffect(() => {
        const el = ref.current;
        if (el === null) return undefined;
        const read = (): number | undefined => {
            const w = el.getBoundingClientRect().width;
            return w > 0 ? w : undefined;
        };
        // Initial read inside React's commit pass: plain store update, no flushSync.
        store.set(read());
        if (typeof ResizeObserver === "undefined") return undefined;
        const ro = new ResizeObserver(() => {
            const next = read();
            if (next === store.get()) return;
            flushSync(() => { store.set(next); });
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, [ref, store]);
}
