/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * A canvas's paged rows read through a wrapper: what the layers of its
 * composition share (`../use-plan-editing.ts`, `kept.ts`, `events.ts`,
 * `nested.ts`). Each layer draws the windows of the source under it its own
 * way — the drafts in their entries' place, kept while what they are made
 * from holds, the event kinds' events joined in, the lean rows filled with the
 * cells read — and every one is a wrapper of the same making:
 *
 * - ONE wrapper a source. A host function is equivalent only to itself, so a
 *   new wrapper would be a new source to the paging driver, which would drop
 *   its windows: the wrapper made for a source is the one handed on while a
 *   source that derives the same rows stands under it — by the driver's own
 *   test (`pagedSourceEquivalent`, #809).
 * - It reads the source under it, and whatever else its layer drew with, as
 *   they stand when it is asked ({@link PagedLatest}): the canvas's last
 *   render's, never the render's that made the wrapper.
 * - The source's own members that no layer changes are passed through as it
 *   has them: its id, its count, its key search and, where it is a live one,
 *   its narrowing. A member added to a paged source that every layer passes
 *   through is passed through here, once.
 * - A layer says the rest ({@link PagedOwn}): its windows, and whichever of the
 *   revision, the refresh, the snapshot, the redraw of a window standing in
 *   and the windows held it names its own way, or passes through where the
 *   source has it.
 *
 * @packageDocumentation
 */

import { useMemo, useRef } from "react";
import { none, some, variant } from "@elaraai/east";
import { snapshotOf } from "@elaraai/east-ui-components/internal";
import { pagedSourceEquivalent } from "../controller/paging.js";
import type { PlanRootValue, PlanWireBlock } from "../model.js";
import { windowedArm, type PlanPagedSourceValue } from "../use-plan-paging.js";

/** What a wrapper reads as it is asked: the source under it now, and what else its layer drew with at the canvas's last render. */
export type PagedLatest<X> = X & { readonly src: PlanPagedSourceValue | undefined };

/** What a layer says of its wrapper: its windows, and each of the source's other members it does not pass through as the source has it. */
export type PagedOwn = Pick<PlanPagedSourceValue, "page"> & Partial<Omit<PlanPagedSourceValue, "id" | "page" | "total" | "seek" | "query">>;

/**
 * The wrapper a layer reads a paged source through (see the module docs): the
 * one made for the source while a source deriving the same rows stands under
 * it, its shared members passed through, the rest the layer's.
 *
 * @typeParam X - What else the layer's wrapper reads as it is asked
 * @param paged - The source under the layer; `undefined` where the layer wraps none
 * @param extras - What else the wrapper reads, as it stands at this render
 * @param own - The layer's members, made once a wrapper: given the source the wrapper is made for, which says which
 *   members it has, and a read of what stands now
 * @returns The wrapper; `undefined` with no source
 */
export function usePagedWrapper<X extends object>(
    paged: PlanPagedSourceValue | undefined, extras: X,
    own: (source: PlanPagedSourceValue, latest: () => PagedLatest<X>) => PagedOwn,
): PlanPagedSourceValue | undefined {
    const latest = useRef<PagedLatest<X>>({ ...extras, src: paged });
    latest.current = { ...extras, src: paged };
    // The layer's members are made when a wrapper is: by the layer as it stands at that render.
    const making = useRef(own);
    making.current = own;
    const wrapperOf = useRef<{ src: PlanPagedSourceValue; wrapped: PlanPagedSourceValue } | undefined>(undefined);
    return useMemo((): PlanPagedSourceValue | undefined => {
        if (paged === undefined) return undefined;
        const prior = wrapperOf.current;
        if (prior !== undefined && pagedSourceEquivalent(prior.src, paged)) return prior.wrapped;
        const read = (): PagedLatest<X> => latest.current;
        const next: PlanPagedSourceValue = {
            id: paged.id,
            total: () => latest.current.src?.total() ?? none,
            seek: paged.seek.type === "some"
                ? some((query) => {
                    const s = latest.current.src?.seek;
                    return s !== undefined && s.type === "some" ? s.value(query) : none;
                })
                : none,
            // A live source's narrowing, as it stands: the driver reads its windows again when it moves (#1354).
            ...(paged.query !== undefined ? { query: () => latest.current.src?.query?.() ?? "" } : {}),
            ...making.current(paged, read),
        };
        wrapperOf.current = { src: paged, wrapped: next };
        return next;
    }, [paged]);
}

/**
 * The source's own refresh, passed through.
 *
 * @param latest - A read of the source under the wrapper now
 * @returns The wrapper's refresh
 */
export function ownRefresh(latest: () => { readonly src: PlanPagedSourceValue | undefined }): NonNullable<PlanPagedSourceValue["refresh"]> {
    return (revision) => latest().src?.refresh?.(revision) ?? null;
}

/**
 * The snapshot of the rows themselves (#1199): the source's own — its
 * revision, and a live source's narrowing with it (#1354) — which what a layer
 * draws over the rows leaves.
 *
 * @param latest - A read of the source under the wrapper now
 * @returns The wrapper's snapshot
 */
export function ownSnapshot(latest: () => { readonly src: PlanPagedSourceValue | undefined }): NonNullable<PlanPagedSourceValue["snapshot"]> {
    return () => {
        const src = latest().src;
        return src === undefined ? none : snapshotOf(src) ?? none;
    };
}

/**
 * Lets go of the windows a layer keeps beyond those it may (#1712): the windows its reader says it holds stay, however
 * many — the paging driver reads every one of them again at each new revision, in order, so a layer that kept fewer
 * would keep none of them — and of the rest no more than `loose`, the one asked longest ago going first.
 *
 * @typeParam W - A kept window, which says its offset as East prints it: what the reader names a window it holds by
 * @param kept - The windows kept, the one asked last at the end
 * @param held - The offsets of the windows the reader says it holds, as East prints them
 * @param loose - How many windows are kept beside those
 */
export function trimKept<W extends { readonly offset: string }>(kept: Map<string, W>, held: ReadonlySet<string>, loose: number): void {
    let beside = 0;
    for (const window of kept.values()) if (!held.has(window.offset)) beside += 1;
    for (const [at, window] of kept) {
        if (beside <= loose) break;
        if (held.has(window.offset)) continue;
        kept.delete(at);
        beside -= 1;
    }
}

/**
 * How a window's blocks were made from another's (#1438): the blocks it was patched from, and the rows patched in, by
 * their block's place — every other row the very object it was there.
 */
export interface PlanRefilled {
    /** The blocks patched. */
    readonly from: readonly PlanWireBlock[];
    /** The rows replaced, by their block's place among the blocks: their places in its rows, ascending. */
    readonly replaced: ReadonlyMap<number, readonly number[]>;
}

/** Each window patched from another, by its blocks, while they live: what the nested series' wrapper says to the joins over it. */
const refilled = new WeakMap<readonly PlanWireBlock[], PlanRefilled>();

/**
 * How many patches back a window's blocks are followed to the blocks a layer over kept its work for (#1438), and so how
 * many earlier ones the latest keeps alive: each names the blocks it was patched from, which name theirs, so unless the
 * line is cut every blocks a window ever had — and whatever a layer over kept by them — would live as long as its latest.
 */
export const REFILLS_FOLLOWED = 4;

/**
 * Says a window's blocks were patched from another's (#1438): the nested series' wrapper, which makes some rows of a
 * window again, says so to the layers over it — the event kinds' join joins again only those rows. The blocks
 * {@link REFILLS_FOLLOWED} patches back are named by none after this: what they were patched from goes once nothing
 * else holds it.
 *
 * @param blocks - The blocks patched
 * @param from - The blocks they were patched from: the same number, in the same order
 * @param replaced - The rows replaced, by their block's place
 */
export function noteRefilled(blocks: readonly PlanWireBlock[], from: readonly PlanWireBlock[], replaced: ReadonlyMap<number, readonly number[]>): void {
    refilled.set(blocks, { from, replaced });
    let oldest: readonly PlanWireBlock[] | undefined = blocks;
    for (let step = 0; step < REFILLS_FOLLOWED && oldest !== undefined; step++) oldest = refilled.get(oldest)?.from;
    if (oldest !== undefined) refilled.delete(oldest);
}

/**
 * How a window's blocks were patched from another's, where they were (#1438).
 *
 * @param blocks - The blocks
 * @returns What they were patched from; `undefined` for blocks made whole
 */
export function refilledFrom(blocks: readonly PlanWireBlock[]): PlanRefilled | undefined {
    return refilled.get(blocks);
}

/**
 * How a window's blocks were made from others by a graft (#1847): the blocks each of their rows was taken from — the
 * window's before, and rows made apart — every row the very object it was in one of them, or made in the graft.
 */
export interface PlanGrafted {
    /** The blocks the rows were taken from, each in the window's layout. */
    readonly parts: readonly (readonly PlanWireBlock[])[];
}

/** Each window grafted from others, by its blocks, while they live: what the nested series' wrapper says to the joins over it. */
const grafted = new WeakMap<readonly PlanWireBlock[], PlanGrafted>();

/**
 * Says a window's blocks were grafted from others (#1847): the nested series' wrapper, which puts the rows of some
 * entries made apart where theirs stood, says so to the layers over it — the event kinds' join takes the rows it joined
 * already in those blocks as it joined them, and joins only the rest. What the parts were grafted from is said no more:
 * a layer over has worked on each part by the time a graft is made from it, so the line is cut there.
 *
 * @param blocks - The blocks grafted
 * @param parts - The blocks their rows were taken from, each in the same layout
 */
export function noteGrafted(blocks: readonly PlanWireBlock[], parts: readonly (readonly PlanWireBlock[])[]): void {
    for (const part of parts) {
        grafted.delete(part);
        refilled.delete(part);
    }
    grafted.set(blocks, { parts });
}

/**
 * How a window's blocks were grafted from others, where they were (#1847).
 *
 * @param blocks - The blocks
 * @returns What they were grafted from; `undefined` for blocks made otherwise
 */
export function graftedFrom(blocks: readonly PlanWireBlock[]): PlanGrafted | undefined {
    return grafted.get(blocks);
}

/**
 * A root's rows read through a wrapper: on the arm they were on.
 *
 * @param root - The root
 * @param wrapped - The wrapper over its paged rows
 * @returns Its rows
 */
export function wrappedRows(root: PlanRootValue, wrapped: PlanPagedSourceValue): PlanRootValue["rows"] {
    return variant(windowedArm(root.rows), wrapped) as PlanRootValue["rows"];
}

/**
 * The two roots a layer hands on, their paged rows read through its wrapper:
 * the roots given where it wraps none, and the same two objects while the
 * roots and the wrapper hold.
 *
 * @param value - The latest root
 * @param data - Its data-stable twin
 * @param wrapped - The layer's wrapper; `undefined` where it wraps none
 * @returns The two roots the canvas draws
 */
export function usePagedRoots(value: PlanRootValue, data: PlanRootValue, wrapped: PlanPagedSourceValue | undefined): { value: PlanRootValue; data: PlanRootValue } {
    const shownData = useMemo(() => (wrapped === undefined ? data : { ...data, rows: wrappedRows(data, wrapped) }), [wrapped, data]);
    const shownValue = useMemo(() => (wrapped === undefined ? value : { ...value, rows: wrappedRows(value, wrapped) }), [wrapped, value]);
    return useMemo(() => ({ value: shownValue, data: shownData }), [shownValue, shownData]);
}
