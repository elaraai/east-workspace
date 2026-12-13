/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The SnapGrid editing canvas's drop cells (#990, #1962): the page's box — one
 * continuous cell that names, where a drag rests, the node a drop lands beside
 * and the side (L11) — and, over an empty page's room, the end zone; a group's box, which a
 * selected group wears its outline, handles and badge on; and the brand line
 * with its "+" badge, which the page, the tiles and the groups draw where a
 * drop would land: beside a node, the line at its edge; above or below one,
 * the line across it; at the page's top or foot, the line across the page.
 * The canvas (`./editor.tsx`) lays them out, marks what a drag resting over the
 * page would do, and reads back where a drop lands.
 *
 * A drop's coordinate names the node it lands beside (`row`: its key, empty
 * for the page) and the side (`slot`: `left`, `right`, `above` or `below`), as
 * the drag grammar says a SnapGrid's does; `none` where it lands nowhere.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useMemo, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Box, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCaretDown, faPlus } from "@fortawesome/free-solid-svg-icons";
import { useDropCell, type CellCoord, type DragPayload, type DropCellOptions, type DropVeto } from "../../dnd/drag-layer";
import type { SnapGridWords } from "./messages.js";
import type { LayoutDrop, LayoutSide } from "./layout.js";
import type { ResizeKind } from "./editor-tile.js";

/** The canvas's slot styles, by slot. */
export type SnapGridStyles = Record<string, SystemStyleObject>;

/** Marks what a drag resting over the page would do — drawn by CSS, set without a render. */
export type Hover = (el: HTMLElement | null, drop: LayoutDrop | undefined, payload: DragPayload) => void;

const SIDES: ReadonlySet<string> = new Set(["left", "right", "above", "below"]);

/**
 * The drop a coordinate names: the node beside which, and the side — `""` the
 * page itself, at its edge.
 *
 * @param at - The coordinate
 * @returns The drop; `undefined` where it lands nowhere
 */
export function dropOfCoord(at: { readonly row: string; readonly slot: string }): LayoutDrop | undefined {
    if (!SIDES.has(at.slot)) return undefined;
    return { target: at.row, side: at.slot as LayoutSide, edge: at.row === "" };
}

/**
 * A brand line with the "+" badge on it.
 *
 * @param props - Its slot's style, the canvas's styles, and which line it is — a node's insert, or a line across
 * @returns The line
 */
export function InsertLine({ css, styles, attr }: {
    css: SystemStyleObject | (SystemStyleObject | undefined)[] | undefined; styles: SnapGridStyles; attr: "insert" | "gap";
}) {
    return (
        <Box css={css} aria-hidden {...(attr === "insert" ? { "data-snap-grid-insert-line": "" } : { "data-snap-grid-gap-line": "" })}>
            <Box as="span" css={styles.rule} />
            <Box as="span" css={styles.badge}><FontAwesomeIcon icon={faPlus} /></Box>
            <Box as="span" css={styles.rule} />
        </Box>
    );
}

interface PageProps {
    surface: string;
    veto: DropVeto;
    styles: SnapGridStyles;
    /** Where a drag resting at a client point lands; `undefined` nowhere. */
    dropAt: (x: number, y: number, payload: DragPayload) => LayoutDrop | undefined;
    /** Where a drop lands, in words. */
    name: (drop: LayoutDrop | undefined) => string;
    hover: Hover;
    /** Where a keyboard drag rests in the page, in client x px. */
    stops: () => readonly number[];
    /** The page's box: its size and its margin. */
    style: CSSProperties | undefined;
    /** Laid out as one column (L8). */
    stacked: boolean;
    /** The element, for the canvas's measures. */
    pageRef: (el: HTMLDivElement | null) => void;
    children?: ReactNode;
}

/**
 * The page's box: one continuous cell naming, where a drag rests, the node a
 * drop lands beside and the side — every node's box drawn in it.
 */
export const SnapGridRowCell = memo(function SnapGridRowCell(p: PageProps) {
    const { surface, dropAt, name, hover, stops, pageRef } = p;
    const el = useRef<HTMLDivElement | null>(null);
    const coord = useMemo(() => ({ surface, row: "", slot: "none" }), [surface]);
    const resolve = useCallback((x: number, y: number, payload: DragPayload): CellCoord => {
        const drop = dropAt(x, y, payload);
        return drop === undefined ? coord : { surface, row: drop.edge ? "" : drop.target, slot: drop.side };
    }, [coord, surface, dropAt]);
    const options = useMemo<DropCellOptions>(() => ({
        stops,
        name: (at) => name(dropOfCoord(at)),
        onHover: (x, y, payload) => hover(el.current, dropAt(x, y, payload), payload),
    }), [stops, name, hover, dropAt]);
    const dropRef = useDropCell(coord, false, p.veto, resolve, options);
    const ref = useCallback((node: HTMLDivElement | null) => {
        el.current = node;
        pageRef(node);
        dropRef(node);
    }, [dropRef, pageRef]);
    return (
        <Box ref={ref} css={p.styles.rows} style={p.style} data-snap-grid-rows="" data-stacked={p.stacked ? "" : undefined}>
            <InsertLine css={p.styles.edgeBefore} styles={p.styles} attr="gap" />
            <InsertLine css={p.styles.edgeAfter} styles={p.styles} attr="gap" />
            <InsertLine css={p.styles.stackLine} styles={p.styles} attr="gap" />
            {p.children}
        </Box>
    );
});

interface GroupProps {
    /** The group's key. */
    nodeKey: string;
    /** How it lays its children out. */
    direction: "across" | "down";
    styles: SnapGridStyles;
    words: SnapGridWords;
    /** Its box: its place and its size. */
    style: CSSProperties;
    /** Selected — from a host's inspector, never by a click on the canvas: it wears the outline, the handles and the badge. */
    selected: boolean;
    /** Its badge's words, while selected. */
    badge: string;
    /** Its handles drag. */
    sizable: boolean;
    onResizeStart: (e: ReactPointerEvent, key: string, kind: ResizeKind) => void;
}

/**
 * A group's box on the canvas: what a selected group wears — the tile's
 * outline, its three handles and its badge, never its bar — and the lines a
 * drop beside it draws.
 */
export const SnapGridGroupBox = memo(function SnapGridGroupBox(p: GroupProps) {
    const { styles, nodeKey, onResizeStart } = p;
    const m = p.words.m;
    return (
        <Box css={styles.row} style={p.style} data-snap-grid-group={nodeKey} data-direction={p.direction} data-selected={p.selected ? "" : undefined}>
            {p.selected && (
                <>
                    {p.sizable && (
                        <>
                            <Box as="span" css={styles.handle} data-handle="top-left" aria-hidden />
                            <Box as="span" css={styles.handle} data-handle="top-right" aria-hidden />
                            <Box as="span" css={styles.handle} data-handle="bottom-left" aria-hidden />
                            <Box as="span" css={styles.handle} data-handle="both" role="separator" aria-label={m.bothHandle()} title={m.bothHandle()}
                                onPointerDown={(e: ReactPointerEvent) => onResizeStart(e, nodeKey, "both")} />
                            <Box as="span" css={styles.handle} data-handle="span" role="separator" aria-orientation="vertical" aria-label={m.spanHandle()} title={m.spanHandle()}
                                onPointerDown={(e: ReactPointerEvent) => onResizeStart(e, nodeKey, "span")} />
                            <Box as="span" css={styles.handle} data-handle="height" role="separator" aria-orientation="horizontal" aria-label={m.heightHandle()} title={m.heightHandle()}
                                onPointerDown={(e: ReactPointerEvent) => onResizeStart(e, nodeKey, "height")} />
                        </>
                    )}
                    <Box as="span" css={styles.tileBadge} aria-hidden data-snap-grid-badge="">{p.badge}</Box>
                </>
            )}
            <InsertLine css={styles.insertBefore} styles={styles} attr="insert" />
            <InsertLine css={styles.insertAfter} styles={styles} attr="insert" />
        </Box>
    );
});

interface EndProps {
    surface: string;
    veto: DropVeto;
    styles: SnapGridStyles;
    words: SnapGridWords;
    hover: Hover;
    /** The element, for the canvas's measures. */
    endRef: (el: HTMLDivElement | null) => void;
}

/**
 * The end zone over an empty page's room, saying what to do there: a drop on it is the page's first tile, as a drop
 * anywhere in that room is (L11). A page that holds a tile draws none.
 */
export const SnapGridGapCell = memo(function SnapGridGapCell(p: EndProps) {
    const { surface, words, hover, styles, endRef } = p;
    const el = useRef<HTMLDivElement | null>(null);
    const coord = useMemo(() => ({ surface, row: "", slot: "below" }), [surface]);
    const options = useMemo<DropCellOptions>(() => ({
        name: () => words.m.pageEdge({ side: "below" }),
        onHover: (_x, _y, payload) => { hover(el.current, { target: "", side: "below", edge: true }, payload); },
    }), [words, hover]);
    const dropRef = useDropCell(coord, false, p.veto, undefined, options);
    const ref = useCallback((node: HTMLDivElement | null) => {
        el.current = node;
        endRef(node);
        dropRef(node);
    }, [dropRef, endRef]);
    return (
        <Box ref={ref} css={styles.endZone} data-snap-grid-end="">
            <Box css={styles.endZoneBox}>
                <Box as="span" css={styles.endZoneRest}>{words.m.endZoneRest()}</Box>
                {/* Where a drop lands, pointed at by Font Awesome's caret (#1263). */}
                <Box as="span" css={styles.endZoneDragging}><FontAwesomeIcon icon={faCaretDown} />{words.m.endZoneDragging()}</Box>
                <Box as="span" css={styles.endZoneTarget}><FontAwesomeIcon icon={faCaretDown} />{words.m.endZoneTarget()}</Box>
            </Box>
        </Box>
    );
});
