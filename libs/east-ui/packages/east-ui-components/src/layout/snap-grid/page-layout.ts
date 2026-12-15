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
 * width, or a fixed height, that gave way to the room, `320 px (300 now)`.
 *
 * @param size - The size
 * @param words - The canvas's words
 * @param now - The visible px it is laid out at, when a fixed size gave way to less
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

/**
 * What a page's host reads of it ({@link usePageLayout}): its room read with
 * the page let go, its tiles' content, and the room's width with the page
 * drawn.
 */
export interface PageRead extends PageMeasure {
    /**
     * The room's width with the page drawn, in px: less than the room's where
     * the page's own scrollbar stands in it. Omitted, the room's — a width
     * given in px, which no scrollbar takes from.
     */
    readonly drawn?: number;
}

/**
 * The width a room's page is laid out at, and what the room has been through to settle it ({@link roomWidth}).
 */
export interface RoomWidth {
    /** The width the page is laid out at, in px. */
    readonly w: number;
    /** The room's whole width, in px: read with the page let go, no scrollbar of the page's in it. */
    readonly whole: number;
    /** The room's height, in px. */
    readonly h: number;
    /** The page laid out. */
    readonly page: LayoutNode | null;
    /** The width a scrollbar last left this room, under this page; absent while none has stood in it. */
    readonly left?: number;
    /** Whether the page went back to the whole width once a scrollbar had left it less. */
    readonly back: boolean;
    /** Whether the scrollbar then came again: the lesser width is kept. */
    readonly kept: boolean;
}

/**
 * The width a page is laid out at in a room it may scroll in. A page taller
 * than its room scrolls down, and its scrollbar takes width from the room: the
 * page is laid out in the width that leaves, its margin the same on both
 * sides. A page that fits only in that lesser width — laid out in the whole
 * width it is too tall, and in the lesser it fits, so no scrollbar stands — is
 * tried in the whole width once; where the scrollbar comes again before the
 * page has held still there ({@link roomSettled}), the lesser width is kept,
 * until the room or the page changes, so a scrollbar never comes and goes for
 * ever.
 *
 * @param was - What the room's last read returned; `undefined` for none
 * @param whole - The room's whole width, read with the page let go, in px
 * @param drawn - The room's width with the page drawn, in px: less than `whole` where a scrollbar stands
 * @param h - The room's height, in px
 * @param page - The page laid out
 * @returns The width to lay the page out at, with what the next read is given as `was`
 */
export function roomWidth(was: RoomWidth | undefined, whole: number, drawn: number, h: number, page: LayoutNode | null): RoomWidth {
    const same = was !== undefined && was.whole === whole && was.h === h && was.page === page ? was : undefined;
    if (drawn < whole) {
        return { w: drawn, whole, h, page, left: drawn, back: same?.back ?? false, kept: same !== undefined && (same.kept || same.back) };
    }
    if (same?.left === undefined) return { w: whole, whole, h, page, back: false, kept: false };
    return same.kept ? { ...same, w: same.left } : { ...same, w: whole, back: true };
}

/**
 * A room whose page, laid out at the width {@link roomWidth} returned, holds
 * still: what it reads is what it is laid out from. In its whole width with no
 * scrollbar, the whole width stands — what a scrollbar left it before is
 * forgotten, so one that comes later, as what the page holds grows, is the
 * first again. A lesser width that is kept stays kept.
 *
 * @param at - What {@link roomWidth} returned for the read that held still
 * @returns What the next read is given as `was`
 */
export function roomSettled(at: RoomWidth): RoomWidth {
    return at.kept || at.w < at.whole ? at : { w: at.w, whole: at.whole, h: at.h, page: at.page, back: false, kept: false };
}

const sameMeasure = (a: PageMeasure, b: PageMeasure): boolean =>
    a.room.w === b.room.w && a.room.h === b.room.h && a.content.size === b.content.size
    && [...a.content].every(([key, px]) => b.content.get(key) === px);

/** How many layouts a measure may ask for in a row before it waits: a room that a page's own scrollbar moves settles. */
const MOST_PASSES = 6;

/**
 * The leaf tile keys whose content height or content width `layoutPage`
 * actually reads (#1986): tiles sized `content`, plus flex (`share`/`fill`)
 * tiles standing across a `content`-sized group. Fixed-height tiles and tiles
 * inside fixed-height groups never read `contentHeight`, so measuring or
 * mutation-observing them only causes layout thrash.
 *
 * @param root - The page's layout tree; `null` for none
 * @returns Sets of leaf tile keys needing content height (`h`) and content width (`w`)
 */
export function contentMeasured(root: LayoutNode | null): { readonly h: ReadonlySet<string>; readonly w: ReadonlySet<string> } {
    const h = new Set<string>();
    const w = new Set<string>();
    if (root === null) return { h, w };
    const visit = (node: LayoutNode, needH: boolean, needW: boolean) => {
        const wantH = node.h.kind === "content" || (needH && node.h.kind !== "fixed");
        const wantW = node.w.kind === "content" || (needW && node.w.kind !== "fixed");
        if (!("children" in node)) {
            if (wantH) h.add(node.key);
            if (wantW) w.add(node.key);
            return;
        }
        for (const ch of node.children) {
            // Along a group's axis, flex children claim their least size rather than content;
            // across it, flex children contribute content size when the group itself wants content.
            const chNeedH = wantH && (ch.h.kind === "content" || (node.dir === "across" && ch.h.kind !== "fixed"));
            const chNeedW = wantW && (ch.w.kind === "content" || (node.dir === "down" && ch.w.kind !== "fixed"));
            visit(ch, chNeedH, chNeedW);
        }
    };
    visit(root, false, false);
    return { h, w };
}

/**
 * Bounded virtualized viewports inside tiles (#1986): DOM mutations inside
 * these containers (e.g. TanStack Virtual recycling rows on wheel scroll)
 * leave an overflowing viewport's outer height unchanged and must not trigger
 * page re-layout. Unbounded virtualizers (`"watched"`, `"ancestor"`) and
 * non-virtual containers (`[data-deck-cards]`, `[data-studio-list]`) are
 * deliberately excluded so content-sized tiles continue to grow and shrink.
 */
export const BOUNDED_SCROLL_VIEWPORT = '[data-table-scroll], [data-virtual-rows="bounded"]';

/**
 * Whether a DOM mutation occurred inside a bounded virtualized viewport whose
 * outer tile height cannot have changed (#1986).
 *
 * When `prevScrollHeights` is supplied and the viewport has layout (`clientHeight > 0`),
 * mutations are ignored only while the viewport remains overflowing (`scrollHeight > clientHeight`)
 * and was already overflowing or unchanged (`prev === scrollHeight || prev > clientHeight`, or
 * already scrolled on first sight). Growing from non-overflowing to overflowing (e.g. a
 * `content`-height table expanding from 3 to 50 rows up to its cap) or shrinking back to fit
 * (50 to 2 rows) returns `false` so the tile re-measures.
 *
 * @param record - The DOM mutation record observed under a content-sized tile
 * @param prevScrollHeights - Optional per-viewport map of previously seen `scrollHeight` values
 * @returns `true` if the mutation is purely internal to a bounded scroll viewport and should be ignored
 */
export function isScrollViewportMutation(
    record: MutationRecord,
    prevScrollHeights?: WeakMap<Element, number>,
): boolean {
    const node = record.target;
    const el = node instanceof Element ? node : node.parentElement;
    const vp = el?.closest(BOUNDED_SCROLL_VIEWPORT) ?? null;
    if (vp === null) return false;
    if (prevScrollHeights === undefined) return true;
    const ch = vp.clientHeight;
    const sh = vp.scrollHeight;
    // In layout-less environments (e.g. jsdom), fall back to whether the viewport is scrolled.
    if (ch === 0 && sh === 0) return vp.scrollTop > 0;
    const prev = prevScrollHeights.get(vp);
    prevScrollHeights.set(vp, sh);
    if (ch === 0) return false;
    if (prev === undefined) return sh > ch && vp.scrollTop > 0;
    return sh > ch && (prev === sh || prev > ch);
}

/**
 * What {@link usePageLayout} observes (#1986): the room container (size-observed
 * only — a host resize re-reads the room with the page let go) and the
 * content-sized tile elements (size- and mutation-observed without letting the
 * page go).
 */
export interface PageObserve {
    /** The container whose box gives the page its room; `null` while unmounted. */
    readonly room: Element | null;
    /** The tile elements whose content size the layout reads. */
    readonly content: Iterable<Element>;
}

/**
 * A page laid out to the room it is given (L2 to L9): measured before paint,
 * and again as the room or its content-sized tiles change.
 *
 * A page that scrolls down in its room is laid out in the width its scrollbar
 * leaves ({@link roomWidth}). Room reads (`readRoom === true`, which let the
 * page go via `display: none`) run only on initial mount, tree/prop changes,
 * and host container resizes — never on inner tile mutations or scrolling
 * inside bounded viewports (#1986).
 *
 * @param tree - The page; `null` for none
 * @param measure - Reads the room (letting the page go only when `readRoom` is true) and content-sized tiles; `undefined` while nothing is drawn
 * @param observe - The room container and content-sized tile elements to observe
 * @param room - The room before anything is measured: a design width given in px, else none
 * @returns The layout, and what it was laid out from
 */
export function usePageLayout(
    tree: LayoutNode | null,
    measure: (layout: PageLayout | null, readRoom: boolean) => PageRead | undefined,
    observe: () => PageObserve,
    room: LayoutRoom,
): { layout: PageLayout | null; measured: PageMeasure } {
    const [measured, setMeasured] = useState<PageMeasure>(() => ({ room, content: new Map() }));
    const layout = useMemo(() => (tree === null ? null
        : layoutPage(tree, measured.room, LAYOUT_DEFAULTS, (key, axis) => measured.content.get(key + axis))), [tree, measured]);
    const measureRef = useRef(measure);
    const prevTree = useRef<LayoutNode | null>(tree);
    const prevMeasure = useRef(measure);
    const roomDirty = useRef(true);
    if (tree !== prevTree.current || measure !== prevMeasure.current) {
        prevTree.current = tree;
        prevMeasure.current = measure;
        roomDirty.current = true;
    }
    measureRef.current = measure;
    const passes = useRef(0);
    const widthAt = useRef<RoomWidth | undefined>(undefined);
    const [tick, setTick] = useState(0);
    // Before every paint: what the page drawn now measures; laid out again where it measures otherwise. After every
    // commit, since what it measures — the room, a tile's content — is no dependency React sees; the passes stop a chain.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- measured after every commit, held to MOST_PASSES
    useLayoutEffect(() => {
        const shouldReadRoom = roomDirty.current || widthAt.current === undefined || widthAt.current.whole === 0;
        const read = measureRef.current(layout, shouldReadRoom);
        if (read === undefined) {
            passes.current = 0;
            return;
        }
        if (shouldReadRoom && read.room.w > 0) roomDirty.current = false;
        // A genuine container resize resets the scrollbar-oscillation pass budget so switching devices or resizing the window never stalls.
        if (widthAt.current !== undefined && widthAt.current.whole !== read.room.w) passes.current = 0;
        // The width its own scrollbar leaves it, where one stands in the room.
        const at = roomWidth(widthAt.current, read.room.w, read.drawn ?? read.room.w, read.room.h, tree);
        const next: PageMeasure = { room: { w: at.w, h: read.room.h }, content: read.content };
        if (sameMeasure(next, measured)) {
            widthAt.current = roomSettled(at);
            passes.current = 0;
            return;
        }
        if (passes.current >= MOST_PASSES) {
            const resized = Math.abs(next.room.w - measured.room.w) > 20;
            setTimeout(() => {
                passes.current = 0;
                if (resized) {
                    roomDirty.current = true;
                    setTick((t) => t + 1);
                }
            }, 0);
            return;
        }
        widthAt.current = at;
        passes.current += 1;
        setMeasured(next);
    });
    // The room, and content-sized tiles, changing: measured again. Room resizes mark `roomDirty` so the room is
    // re-measured with the page let go; content-sized tiles observe size and DOM mutations (ignoring bounded
    // scrollable/virtualized viewports) and re-measure content without toggling `display: none` on the page (#1986).
    const observeRef = useRef(observe);
    observeRef.current = observe;
    const column = layout?.column ?? true;
    useEffect(() => {
        const again = () => setTick((t) => t + 1);
        const targets = observeRef.current();
        const readInline = (entry?: ResizeObserverEntry): number | undefined => {
            const cw = targets.room !== null ? targets.room.clientWidth : 0;
            if (cw > 0) return cw;
            return entry?.contentRect?.width ?? (targets.room !== null ? targets.room.clientWidth : undefined);
        };
        let lastInlineSize = readInline();
        const onRoomResize = (entries: readonly ResizeObserverEntry[]) => {
            const inline = readInline(entries[entries.length - 1]);
            const prev = lastInlineSize;
            if (inline !== undefined) lastInlineSize = inline;
            // On height-unbounded hosts (`widthAt.current.h === 0`, e.g. `flex: 1 0 auto`),
            // block-only resizes come from the page's own content height changing — re-reading
            // the room with `pageLetGo` would tear down scrolled inner viewports (#1986).
            if (inline !== undefined && inline === prev && widthAt.current !== undefined && widthAt.current.h === 0) return;
            roomDirty.current = true;
            again();
        };
        const roomRo = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(onRoomResize);
        const contentRo = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(again);
        const prevScrollHeights = new WeakMap<Element, number>();
        let frame: number | undefined;
        const mo = typeof MutationObserver === "undefined" || typeof requestAnimationFrame === "undefined" ? undefined
            : new MutationObserver((records) => {
                if (records.every((record) => isScrollViewportMutation(record, prevScrollHeights))) return;
                if (frame !== undefined) return;
                frame = requestAnimationFrame(() => { frame = undefined; again(); });
            });
        if (targets.room !== null) roomRo?.observe(targets.room);
        for (const el of targets.content) {
            if (el.matches(BOUNDED_SCROLL_VIEWPORT)) prevScrollHeights.set(el, el.scrollHeight);
            for (const vp of el.querySelectorAll(BOUNDED_SCROLL_VIEWPORT)) {
                prevScrollHeights.set(vp, vp.scrollHeight);
            }
            contentRo?.observe(el);
            mo?.observe(el, { childList: true, subtree: true, characterData: true });
        }
        return () => {
            roomRo?.disconnect();
            contentRo?.disconnect();
            mo?.disconnect();
            if (frame !== undefined) cancelAnimationFrame(frame);
        };
    }, [tree, column]);
    void tick;
    return { layout, measured };
}
