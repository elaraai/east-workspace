/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The SnapGrid's East cells read as the layout model's tree (#1962), and the
 * measuring that lays a page out to its room — the boundary between the
 * decoded cells and the pure model in `layout.ts`.
 *
 * A cell's sizes are read once, here ({@link layoutSize}), and written back
 * through East's own constructors ({@link sizeValue}). A page is laid out
 * before it paints and again when its room changes ({@link usePageLayout}):
 * once for the widths, then — each tile's content height measured at the width
 * it is laid out at — again, since widths never depend on heights (L2).
 *
 * @packageDocumentation
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { variant, type ValueTypeOf } from "@elaraai/east";
import type { SnapGrid } from "@elaraai/east-ui/internal";
import {
    LAYOUT_DEFAULTS, SNAP_GRID_CELL, SNAP_GRID_GAP, content, fill, fixed, layoutPage, share, treeOf,
    type LayoutEntry, type LayoutExtent, type LayoutNode, type LayoutRoom, type LayoutSize, type PageLayout,
} from "./layout.js";
import type { SnapGridWords } from "./messages.js";

/** A decoded cell. */
type CellValue = ValueTypeOf<typeof SnapGrid.Types.Cell>;

/** A decoded `SnapGrid.Types.Size` — a tile's or a group's width or height. */
export type SnapGridSizeValue = ValueTypeOf<typeof SnapGrid.Types.Size>;

/** A decoded `SnapGrid.Types.Direction` — how a group lays its children out. */
export type SnapGridDirectionValue = ValueTypeOf<typeof SnapGrid.Types.Direction>;

/**
 * A cell as a page is laid out from it (#1962): its key, the group it sits in,
 * its sizes, its direction when it is a group, its least sizes and whether it
 * is framed; its content is the host's to draw.
 */
export type SnapGridLayoutCell = Pick<CellValue, "key" | "parent" | "width" | "height" | "direction" | "minWidth" | "minHeight" | "frame">;

/** The gap between tiles, in px: half of it on each side of every tile (L3). */
export const SNAP_GRID_GAP_PX = SNAP_GRID_CELL * SNAP_GRID_GAP;

/**
 * A decoded size as the model reads it.
 *
 * @param size - The size
 * @returns The model's size
 */
export function layoutSize(size: SnapGridSizeValue): LayoutSize {
    switch (size.type) {
        case "share": return share(size.value);
        case "fixed": return fixed(Number(size.value));
        case "content": return content();
        case "fill": return fill();
    }
}

/**
 * A model's size as East holds it: a fixed size in whole px.
 *
 * @param size - The model's size
 * @returns The decoded size
 */
export function sizeValue(size: LayoutSize): SnapGridSizeValue {
    switch (size.kind) {
        case "share": return variant("share", size.p);
        case "fixed": return variant("fixed", BigInt(Math.round(size.px)));
        case "content": return variant("content", null);
        case "fill": return variant("fill", null);
    }
}

/**
 * A tile's least width and height, in px: its `minWidth` and `minHeight`, one
 * grid cell where it gives none.
 *
 * @param cell - The cell
 * @returns Its least extent
 */
export function leastOf(cell: Pick<SnapGridLayoutCell, "minWidth" | "minHeight">): LayoutExtent {
    return {
        w: cell.minWidth.type === "some" ? Math.max(SNAP_GRID_CELL, Number(cell.minWidth.value)) : SNAP_GRID_CELL,
        h: cell.minHeight.type === "some" ? Math.max(SNAP_GRID_CELL, Number(cell.minHeight.value)) : SNAP_GRID_CELL,
    };
}

/**
 * A cell as the model's flat list holds it.
 *
 * @param cell - The cell
 * @returns The entry
 */
export function entryOf(cell: Pick<SnapGridLayoutCell, "key" | "parent" | "width" | "height" | "direction">): LayoutEntry {
    return {
        key: cell.key,
        parent: cell.parent.type === "some" ? cell.parent.value : undefined,
        width: layoutSize(cell.width),
        height: layoutSize(cell.height),
        direction: cell.direction.type === "some" ? cell.direction.value.type : undefined,
    };
}

/**
 * The tree a page's cells describe (L1, L10's reader rule): several roots the
 * children of a `down` group keyed `""`.
 *
 * @param cells - The cells, in order
 * @returns The tree; `null` for no cells
 */
export function pageTree(cells: readonly Pick<SnapGridLayoutCell, "key" | "parent" | "width" | "height" | "direction" | "minWidth" | "minHeight">[]): LayoutNode | null {
    const least = new Map(cells.map((cell) => [cell.key, leastOf(cell)] as const));
    return treeOf(cells.map(entryOf), (key) => least.get(key) ?? { w: SNAP_GRID_CELL, h: SNAP_GRID_CELL });
}

/**
 * A size in the canvas's words: `33%`, `320 px`, `content` or `fill`; a fixed
 * width that gave way to the room, `320 px (300 now)`.
 *
 * @param size - The size
 * @param words - The canvas's words
 * @param now - The visible px it is laid out at, when a fixed width gave way to less
 * @returns The words
 */
export function sizeText(size: LayoutSize, words: SnapGridWords, now?: number): string {
    switch (size.kind) {
        case "share": return words.m.sizeShare({ p: words.number(Math.round(size.p)) });
        case "content": return words.m.sizeContent();
        case "fill": return words.m.sizeFill();
        case "fixed": {
            const px = words.m.sizeFixed({ px: words.number(Math.round(size.px)) });
            return now !== undefined && now < size.px - 0.5 ? words.m.sizeSqueezed({ size: px, now: words.number(Math.round(now)) }) : px;
        }
    }
}

/** What a page is laid out from: the room it is given, and its tiles' content, as boxes, by key and axis (`key + "h"`). */
export interface PageMeasure {
    /** The room, in px. */
    readonly room: LayoutRoom;
    /** Each tile's content, as a box (content and gap), by its key and the axis. */
    readonly content: ReadonlyMap<string, number>;
}

const sameMeasure = (a: PageMeasure, b: PageMeasure): boolean =>
    a.room.w === b.room.w && a.room.h === b.room.h && a.content.size === b.content.size
    && [...a.content].every(([key, px]) => b.content.get(key) === px);

/** How many layouts a measure may ask for in a row before it waits: a room that a page's own scrollbar moves settles. */
const MOST_PASSES = 6;

/**
 * A page laid out to the room it is given (L2 to L9): measured before paint,
 * and again as the observed elements change size.
 *
 * @param tree - The page; `null` for none
 * @param measure - Reads the room and the tiles' content at the layout drawn now; `undefined` while nothing is drawn
 * @param observe - The elements whose size changes the room or a tile's content
 * @param room - The room before anything is measured: a design width given in px, else none
 * @returns The layout, and what it was laid out from
 */
export function usePageLayout(
    tree: LayoutNode | null,
    measure: (layout: PageLayout | null) => PageMeasure | undefined,
    observe: () => Iterable<Element>,
    room: LayoutRoom,
): { layout: PageLayout | null; measured: PageMeasure } {
    const [measured, setMeasured] = useState<PageMeasure>(() => ({ room, content: new Map() }));
    const layout = useMemo(() => (tree === null ? null
        : layoutPage(tree, measured.room, LAYOUT_DEFAULTS, (key, axis) => measured.content.get(key + axis))), [tree, measured]);
    const measureRef = useRef(measure);
    measureRef.current = measure;
    const passes = useRef(0);
    const [tick, setTick] = useState(0);
    // Before every paint: what the page drawn now measures; laid out again where it measures otherwise. After every
    // commit, since what it measures — the room, a tile's content — is no dependency React sees; the passes stop a chain.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- measured after every commit, held to MOST_PASSES
    useLayoutEffect(() => {
        const next = measureRef.current(layout);
        if (next === undefined || sameMeasure(next, measured)) {
            passes.current = 0;
            return;
        }
        if (passes.current >= MOST_PASSES) {
            setTimeout(() => { passes.current = 0; }, 0);
            return;
        }
        passes.current += 1;
        setMeasured(next);
    });
    // The room, and a tile's content, changing size: measured again. A tile's box is the layout's, so content that
    // arrives or grows inside it — a visual's answer after its loading state — changes no box an observer of sizes
    // sees: what is drawn in the page changing is measured again too, once a frame at the most (L2).
    const observeRef = useRef(observe);
    observeRef.current = observe;
    const column = layout?.column ?? true;
    useEffect(() => {
        const again = () => setTick((t) => t + 1);
        const ro = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(again);
        let frame: number | undefined;
        const mo = typeof MutationObserver === "undefined" || typeof requestAnimationFrame === "undefined" ? undefined
            : new MutationObserver(() => {
                if (frame !== undefined) return;
                frame = requestAnimationFrame(() => { frame = undefined; again(); });
            });
        for (const el of observeRef.current()) {
            ro?.observe(el);
            mo?.observe(el, { childList: true, subtree: true, characterData: true });
        }
        return () => {
            ro?.disconnect();
            mo?.disconnect();
            if (frame !== undefined) cancelAnimationFrame(frame);
        };
    }, [tree, column]);
    void tick;
    return { layout, measured };
}
