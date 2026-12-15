/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * SnapGrid renderer (#989, #1962) — a page laid out to its screen as rows and
 * columns that nest, on a px grid.
 *
 * The cells are one tree ({@link pageTree}): a group lays its children out
 * across or down, a tile shows its content. The page measures its room — its
 * width, and the height its host gives it — and lays the tree out with the
 * pure model (`layout.ts`) before it paints, and again when the room changes:
 * once for the widths, then each tile's content measured at its width, then
 * again. Each group is a box and each tile a box, sized by the variables
 * `--snap-grid-w` and `--snap-grid-h`, which the `snapGrid` slot recipe reads;
 * the renderer sets those and nothing else. Under 480 px, or narrower than the
 * page's least width, the page is one column, every tile the full width in
 * reading order (`data-stacked`). A SnapGrid that declares `editing` is the
 * builder's canvas instead ({@link SnapGridEditor}, #990).
 *
 * A wireframe measures nothing of its tiles: it is laid out in a room 1440 px
 * wide — a `width` given in px, that — and 0.625 of it high, a `content` size
 * its least size; each box's width is a percent of its parent's, and its height
 * its laid-out px by a scale — the one given, else its box's width over the
 * room's, so the page is drawn at its box's width.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useMemo, useRef, useState, useLayoutEffect, type CSSProperties, type ReactNode } from "react";
import { Box, useSlotRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { equivalentFor, type option, type ValueTypeOf } from "@elaraai/east";
import { SnapGrid } from "@elaraai/east-ui/internal";
import { EastChakraComponent } from "../../component";
import { getSomeorUndefined } from "../../utils";
import { parseCssSize } from "../../style/parse-size.js";
import { SnapGridEditor } from "./editor.js";
import { AUTO_HEIGHT, contentHeight, contentWidth, pageLetGo } from "./natural.js";
import { LAYOUT_DEFAULTS, layoutPage, walk, type LayoutBox, type LayoutNode, type PageLayout } from "./layout.js";
import { SNAP_GRID_GAP_PX, contentMeasured, pageTree, usePageLayout, type PageObserve, type PageRead, type SnapGridLayoutCell } from "./page-layout.js";
import { useTileGrows } from "./tile-grows.js";

export type { SnapGridLayoutCell } from "./page-layout.js";

const snapGridEqual = equivalentFor(SnapGrid.Types.Root);

/** A SnapGrid's decoded value. */
export type SnapGridValue = ValueTypeOf<typeof SnapGrid.Types.Root>;

/** One decoded cell. */
export type SnapGridCellValue = ValueTypeOf<typeof SnapGrid.Types.Cell>;

/**
 * A cell as the editing canvas takes it: a SnapGrid's, or a host renderer's
 * whose tiles it draws itself (`renderContent`), with no East content.
 */
export type SnapGridEditorCell = Omit<SnapGridCellValue, "content"> & { readonly content?: SnapGridCellValue["content"] };

/** A SnapGrid's decoded editing declaration. */
type SnapGridEditingValue = SnapGridValue["editing"] extends option<infer E> ? E : never;

/** The editing declaration as the canvas takes it — its drafted cells {@link SnapGridEditorCell}s. */
export type SnapGridEditorEditing = Omit<SnapGridEditingValue, "derive"> & {
    readonly derive: (rows: Uint8Array) => SnapGridEditorCell[];
};

/**
 * The editing canvas's value: a SnapGrid's, or one a host renderer builds in
 * the browser, whose cells carry no East content when it draws them itself.
 */
export type SnapGridEditorValue = Omit<SnapGridValue, "cells" | "editing"> & {
    readonly cells: readonly SnapGridEditorCell[];
    readonly editing: option<SnapGridEditorEditing>;
};

/** Props for {@link EastChakraSnapGrid}. */
export interface EastChakraSnapGridProps {
    /** The SnapGrid's value. */
    value: SnapGridValue;
    /** Storage key prefix for the cells' content state. */
    storageKey: string;
}

/**
 * Renders a SnapGrid: its page of tiles laid out to its room, or — the
 * `wireframe` variant — each tile as an outline at its size, and the blank
 * page when it has none; the builder's canvas when it declares `editing`.
 */
export const EastChakraSnapGrid = memo(function EastChakraSnapGrid({ value, storageKey }: EastChakraSnapGridProps) {
    return value.editing.type === "some"
        ? <SnapGridEditor value={value} storageKey={storageKey} />
        : <SnapGridView value={value} storageKey={storageKey} />;
}, (prev, next) => snapGridEqual(prev.value, next.value) && prev.storageKey === next.storageKey);

/** The SnapGrid as a page: its tiles, or its wireframe. */
function SnapGridView({ value, storageKey }: EastChakraSnapGridProps) {
    return (
        <SnapGridTiles
            cells={value.cells}
            wireframe={getSomeorUndefined(value.variant)?.type === "wireframe"}
            width={getSomeorUndefined(value.width)}
            height={getSomeorUndefined(value.height)}
            maxHeight={getSomeorUndefined(value.maxHeight)}
            content={(cell) => (cell.content.type === "some"
                ? <EastChakraComponent value={cell.content.value} storageKey={`${storageKey}.${cell.key}`} />
                : null)}
        />
    );
}

/** The room a wireframe is laid out in when no px `width` is given (#1962). */
export const SNAP_GRID_WIREFRAME_WIDTH = 1440;
/** A wireframe's room's height, as a part of its width. */
const WIREFRAME_HEIGHT = 0.625;

/** A CSS length in whole px, when it is one. */
function pxOf(width: string | undefined): number | undefined {
    const px = width === undefined ? undefined : /^(\d+(?:\.\d+)?)px$/.exec(width);
    return px ? Number(px[1]) : undefined;
}

/** A node's box as the recipe reads it: its width and height, in px, or its width as a percent of its parent's. */
function boxVars(box: LayoutBox, parent: LayoutBox | undefined, wireframe: boolean, scale: number): CSSProperties {
    if (!wireframe) return { "--snap-grid-w": `${box.w}px`, "--snap-grid-h": `${box.h}px` } as CSSProperties;
    const w = parent === undefined || parent.w <= 0 ? 100 : (box.w / parent.w) * 100;
    return { "--snap-grid-w": `${w}%`, "--snap-grid-h": `${box.h * scale}px` } as CSSProperties;
}

/** Props of {@link SnapGridTiles}. */
export interface SnapGridTilesProps<C extends SnapGridLayoutCell> {
    /** The cells, in order: groups and tiles, each tile's group its `parent`. */
    cells: readonly C[];
    /** Draws a tile's content in its box. */
    content: (cell: C) => ReactNode;
    /** Each tile an outline at its size, its content not drawn, and with no cells the blank page. */
    wireframe?: boolean | undefined;
    /** The design width, a CSS length; one in px is the room the page is laid out in. */
    width?: string | undefined;
    /** A pinned height, a CSS length; the page scrolls within, and one in px is the room's height. */
    height?: string | undefined;
    /** A height cap, a CSS length; the page scrolls past it. */
    maxHeight?: string | undefined;
    /**
     * A wireframe's scale: each box's height is its laid-out px by it. Omitted,
     * the wireframe's box's width over the room's — the page drawn at its box's
     * width. Ignored but in `wireframe`.
     */
    scale?: number | undefined;
}

/**
 * One tile: its box, its content in it; in one column, the full width, a fixed
 * height given way to what it holds.
 */
function SnapGridCellBox<C extends SnapGridLayoutCell>({ cell, styles, wireframe, vars, stacked, register, children }: {
    cell: C; styles: Record<string, SystemStyleObject>; wireframe: boolean; vars: CSSProperties | undefined; stacked: boolean;
    register: (key: string, el: HTMLElement | null) => void; children: ReactNode;
}) {
    const minH = cell.minHeight.type === "some" ? Number(cell.minHeight.value) : 0;
    const fixedHeight = cell.height.type === "fixed" ? Math.max(Number(cell.height.value), minH) : undefined;
    // One column, a fixed height is kept and gives way to content that overflows it (L8); a share, content or fill height is the content's own.
    const grows = useTileGrows<HTMLDivElement>(stacked && !wireframe ? fixedHeight : undefined, () => true);
    const own = stacked ? (wireframe ? undefined : grows.height) : undefined;
    const ref = useCallback((el: HTMLDivElement | null) => {
        grows.ref.current = el;
        register(cell.key, el);
    }, [grows.ref, register, cell.key]);
    const auto = stacked ? fixedHeight === undefined : cell.height.type === "content";
    return (
        <Box
            ref={ref}
            css={styles.cell}
            style={{ ...vars, ...(own === undefined ? {} : { height: `${own}px` }) }}
            data-snap-grid-cell={cell.key}
            {...(auto ? { [AUTO_HEIGHT]: "" } : {})}
            data-frame={!wireframe && cell.frame ? "" : undefined}
        >
            {children}
        </Box>
    );
}

/**
 * The snap grid's tiles as React — the SnapGrid's page, and the page a host
 * renderer lays out whose tiles it draws itself: a box for each group and each
 * tile, laid out to the room the page is given, each tile's content the
 * host's.
 *
 * @param props - The cells, how a tile's content is drawn, and the page's sizes
 * @returns The page
 */
export function SnapGridTiles<C extends SnapGridLayoutCell>({ cells, content, wireframe = false, scale: givenScale, ...sizes }: SnapGridTilesProps<C>) {
    const styles = useSlotRecipe({ key: "snapGrid" })({ variant: wireframe ? "wireframe" : "tiles" }) as Record<string, SystemStyleObject>;
    const tree = useMemo(() => pageTree(cells), [cells]);
    const byKey = useMemo(() => new Map(cells.map((cell) => [cell.key, cell] as const)), [cells]);
    const width = parseCssSize(sizes.width);
    const height = parseCssSize(sizes.height);
    const maxHeight = parseCssSize(sizes.maxHeight);
    const bounded = height !== undefined || maxHeight !== undefined;
    const widthPx = pxOf(width);
    const heightPx = pxOf(height);

    const rootEl = useRef<HTMLDivElement | null>(null);
    const bodyEl = useRef<HTMLDivElement | null>(null);
    const cellEls = useRef(new Map<string, HTMLElement>());
    const lastRoom = useRef<{ readonly whole: number; readonly h: number } | undefined>(undefined);
    const register = useCallback((key: string, el: HTMLElement | null) => {
        if (el === null) cellEls.current.delete(key);
        else cellEls.current.set(key, el);
    }, []);
    const needContent = useMemo(() => contentMeasured(tree), [tree]);

    // ── A page: its room measured, and its content-sized tiles at their widths ──
    const measure = useCallback((laid: PageLayout | null, readRoom: boolean): PageRead | undefined => {
        const root = rootEl.current;
        const body = bodyEl.current;
        if (wireframe || root === null || body === null) return undefined;
        // Read the host's room with the page let go (`display: none`) only on initial mount, tree/prop changes,
        // or host resizes — never on inner tile mutations, which would tear down Chromium's scroll layer (#1986).
        let whole: number;
        let h: number;
        if (readRoom || lastRoom.current === undefined) {
            const read = pageLetGo(body, () => ({ whole: root.clientWidth, h: heightPx ?? root.clientHeight }));
            whole = read.whole;
            h = read.h;
            if (widthPx !== undefined || whole > 0) lastRoom.current = { whole, h };
        } else {
            whole = lastRoom.current.whole;
            h = lastRoom.current.h;
        }
        const room = widthPx === undefined ? { room: { w: whole, h }, drawn: root.clientWidth } : { room: { w: widthPx, h } };
        const measuredContent = new Map<string, number>();
        if (laid !== null && !laid.column) {
            const need = contentMeasured(laid.root);
            walk(laid.root, (node) => {
                const el = cellEls.current.get(node.key);
                if (el === undefined) return;
                if (need.h.has(node.key)) {
                    const ch = contentHeight(el);
                    if (ch > 0) measuredContent.set(`${node.key}h`, ch + SNAP_GRID_GAP_PX);
                }
                if (need.w.has(node.key)) {
                    const cw = contentWidth(el);
                    if (cw > 0) measuredContent.set(`${node.key}w`, cw + SNAP_GRID_GAP_PX);
                }
            });
        }
        return { ...room, content: measuredContent };
    }, [wireframe, widthPx, heightPx]);
    const observe = useCallback((): PageObserve => {
        const contentEls: Element[] = [];
        for (const [key, el] of cellEls.current) {
            if (needContent.h.has(key) || needContent.w.has(key)) contentEls.push(el);
        }
        return { room: rootEl.current, content: contentEls };
    }, [needContent]);
    const { layout: pageLayout } = usePageLayout(wireframe ? null : tree, measure, observe, { w: widthPx ?? 0, h: heightPx ?? 0 });

    // ── A wireframe: laid out at a desktop's room, drawn at its box's width ──
    const wireRoom = widthPx ?? SNAP_GRID_WIREFRAME_WIDTH;
    const wireLayout = useMemo(() => (!wireframe || tree === null ? null
        : layoutPage(tree, { w: wireRoom, h: wireRoom * WIREFRAME_HEIGHT }, LAYOUT_DEFAULTS)), [wireframe, tree, wireRoom]);
    const [fitted, setFitted] = useState<number | undefined>(undefined);
    useLayoutEffect(() => {
        if (!wireframe || givenScale !== undefined) return undefined;
        const root = rootEl.current;
        if (root === null) return undefined;
        const fit = () => { if (root.clientWidth > 0) setFitted(root.clientWidth / wireRoom); };
        fit();
        if (typeof ResizeObserver === "undefined") return undefined;
        const ro = new ResizeObserver(fit);
        ro.observe(root);
        return () => ro.disconnect();
    }, [wireframe, givenScale, wireRoom]);
    const scale = givenScale ?? fitted ?? 1 / 12;

    const layout = wireframe ? wireLayout : pageLayout;
    // One column (L8): under 480 px, or narrower than the page's least width.
    const stacked = layout !== null && layout.column;
    const gap = wireframe ? SNAP_GRID_GAP_PX * scale : SNAP_GRID_GAP_PX;
    const margin = layout === null || layout.column || wireframe ? undefined : {
        "--snap-grid-ox": `${layout.area.ox + gap / 2}px`,
        "--snap-grid-oy": `${layout.area.oy + gap / 2}px`,
    };

    const tile = (cell: C, vars: CSSProperties | undefined) => (
        <SnapGridCellBox key={cell.key} cell={cell} styles={styles} wireframe={wireframe} vars={vars} stacked={stacked} register={register}>
            {wireframe ? null : content(cell)}
        </SnapGridCellBox>
    );
    // A box for each group, a box for each tile, nested as the tree is.
    const draw = (node: LayoutNode, parent: LayoutBox | undefined, laid: PageLayout): ReactNode => {
        const box = laid.boxes.get(node.key);
        if (box === undefined) return null;
        const vars = boxVars(box, parent, wireframe, scale);
        if (!("children" in node)) {
            const cell = byKey.get(node.key);
            return cell === undefined ? null : tile(cell, vars);
        }
        return (
            <Box key={`group:${node.key}`} css={styles.row} style={vars} data-snap-grid-group={node.key} data-direction={node.dir}>
                {node.children.map((child) => draw(child, box, laid))}
            </Box>
        );
    };
    // One column: every tile, in reading order (L8) — in a wireframe, at its fixed or least height.
    const column = (root: LayoutNode): ReactNode[] => {
        const out: ReactNode[] = [];
        walk(root, (node) => {
            if ("children" in node) return;
            const cell = byKey.get(node.key);
            if (cell === undefined) return;
            const h = node.h.kind === "fixed" ? Math.max(node.h.px, node.least.h) : node.least.h;
            out.push(tile(cell, wireframe ? { "--snap-grid-w": "100%", "--snap-grid-h": `${(h + SNAP_GRID_GAP_PX) * scale}px` } as CSSProperties : undefined));
        });
        return out;
    };

    return (
        <Box
            ref={rootEl}
            css={styles.root}
            data-snap-grid=""
            data-snap-grid-variant={wireframe ? "wireframe" : "tiles"}
            data-fixed-width={width !== undefined ? "" : undefined}
            height={height}
            maxHeight={maxHeight}
            overflowY={bounded ? "auto" : undefined}
            style={{ "--snap-grid-gap": `${gap}px` } as CSSProperties}
        >
            <Box ref={bodyEl} css={styles.grid} data-snap-grid-body="" width={width} style={margin as CSSProperties | undefined}
                data-stacked={stacked ? "" : undefined}>
                {wireframe && cells.length === 0 && (
                    <>
                        <Box css={styles.blankBand} data-snap-grid-blank="band" />
                        <Box css={styles.blankBody} data-snap-grid-blank="body" />
                    </>
                )}
                {layout !== null && (layout.column ? column(layout.root) : draw(layout.root, undefined, layout))}
            </Box>
        </Box>
    );
}
