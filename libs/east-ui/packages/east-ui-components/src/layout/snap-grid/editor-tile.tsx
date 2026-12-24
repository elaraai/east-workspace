/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A tile on the SnapGrid's editing canvas (#990, #1962): the placement's
 * content in its frame, a drag chip of the shared drag layer, and — selected —
 * its three resize handles, its name and sizes over its top edge, and its bar
 * at the other end: the host's Edit (#1672), the host's own actions (#1673),
 * Duplicate and Remove. The canvas (`./editor.tsx`) places each tile at its
 * box and takes what each asks for.
 *
 * @packageDocumentation
 */

import {
    memo, useCallback, useMemo,
    type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
    type PointerEvent as ReactPointerEvent, type ReactNode,
} from "react";
import { Box, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import { faClone, faPen, faTrashCan } from "@fortawesome/free-solid-svg-icons";
import { EastChakraComponent } from "../../component";
import { useDragEventChip } from "../../dnd/drag-layer";
import { useSlotStyles } from "../../theme/slot-styles.js";
import type { SnapGridDraftMark, SnapGridNode } from "./use-snap-grid-editing.js";
import type { SnapGridWords } from "./messages.js";
import { ALWAYS_STACKED, useTileGrows } from "./tile-grows.js";
import type { SnapGridEditorCell } from "./index.js";
import { AUTO_HEIGHT } from "./natural.js";
import { InsertLine, type SnapGridStyles } from "./editor-cells.js";

/** Which edge a resize handle drags: the width handle (`span`), the height handle, or the corner, both. */
export type ResizeKind = "span" | "height" | "both";

/**
 * What a host does to the selected tile, on its frame beside Edit, Duplicate
 * and Remove (#1673): an icon button, its label its name and its title.
 *
 * @property key - Its own key among the tile's actions, which marks its button (`data-snap-grid-action`)
 * @property label - Its name
 * @property icon - Its Font Awesome solid icon
 * @property onClick - What it does
 */
export interface SnapGridTileAction {
    /** Its own key among the tile's actions, which marks its button (`data-snap-grid-action`). */
    readonly key: string;
    /** Its name: the button's label and title. */
    readonly label: string;
    /** Its Font Awesome solid icon. */
    readonly icon: IconDefinition;
    /** What it does. */
    readonly onClick: () => void;
}

interface TileProps {
    node: SnapGridNode;
    cell: SnapGridEditorCell;
    surface: string;
    styles: SnapGridStyles;
    words: SnapGridWords;
    storageKey: string;
    /** Its box: its place and its size; `undefined` in one column. */
    style: CSSProperties | undefined;
    /** Its accessible name: its name and its sizes. */
    name: string;
    /** Its badge, while selected: its name and its sizes. */
    badge: string;
    selected: boolean;
    /** The canvas's one tab stop. */
    tabStop: boolean;
    mark: SnapGridDraftMark | undefined;
    /** It holds a conflict not yet chosen: it wears the warn ring. */
    conflict: boolean;
    /** It moves: the session takes a gesture. */
    movable: boolean;
    /** Laid out as one column (L8): the full width, a fixed height given way to what it holds, and no handles. */
    stacked: boolean;
    /** Its fixed height, in px, when it has one: in one column it is kept, and gives way to what overflows it. */
    fixedHeight: number | undefined;
    /** Its height is its content's — or, in one column, not fixed: marked {@link AUTO_HEIGHT}. */
    auto: boolean;
    onSelect: (key: string) => void;
    /** Keyboard Enter on the tile itself selects it and announces the selection. */
    onKeySelect: (key: string) => void;
    onResizeStart: (e: ReactPointerEvent, key: string, kind: ResizeKind) => void;
    onRemove: (key: string) => void;
    /** Copies it to its right (#1672). */
    onDuplicate: (key: string) => void;
    /** The host's edit of what it shows (#1672); `undefined` draws no Edit. */
    onEdit: ((key: string) => void) | undefined;
    /** What the host does to it beside Edit, Duplicate and Remove while it is selected (#1673); none unless given. */
    actions: readonly SnapGridTileAction[] | undefined;
    register: (key: string, el: HTMLElement | null) => void;
    /** Draws the tile's content, when the host does — else its East content. */
    renderContent: ((cell: SnapGridEditorCell) => ReactNode) | undefined;
}

/** A tile on the canvas — see the module docs. */
export const SnapGridTileBox = memo(function SnapGridTileBox(p: TileProps) {
    const { node, cell, styles, words, register } = p;
    const m = words.m;
    const bar = useSlotStyles("iconBar");
    const key = node.key;
    // A move's origin names the node itself, as a drop names the node it lands beside.
    const from = useMemo(() => ({ surface: p.surface, row: key, slot: "", event: key }), [p.surface, key]);
    const ghost = useMemo(() => <Box css={styles.ghost}>{node.label}</Box>, [styles.ghost, node.label]);
    const drag = useDragEventChip(from, ghost, !p.movable, node.label);
    const dragRef = drag?.ref;
    const ref = useCallback((el: HTMLElement | null) => {
        dragRef?.(el);
        register(key, el);
    }, [dragRef, register, key]);
    // One column, as a phone shows the page, its fixed height gives way to what it holds, as the page's own tile does there.
    const grows = useTileGrows<HTMLDivElement>(p.stacked ? p.fixedHeight : undefined, ALWAYS_STACKED);
    const own = p.stacked ? grows.height : undefined;
    const { onResizeStart, onRemove, onDuplicate, onEdit, onSelect, onKeySelect } = p;
    const dragKeyDown = drag?.onKeyDown;
    const onTileKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
        const plainEnter = event.key === "Enter" && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
        if (plainEnter && event.target === event.currentTarget && !event.currentTarget.hasAttribute("data-dragging")) {
            event.preventDefault();
            event.stopPropagation();
            onKeySelect(key);
            return;
        }
        dragKeyDown?.(event);
    }, [dragKeyDown, onKeySelect, key]);
    return (
        <Box
            {...drag}
            ref={ref}
            css={styles.tile}
            style={p.style}
            role={drag?.role ?? "button"}
            tabIndex={p.tabStop ? 0 : -1}
            aria-label={p.name}
            data-snap-grid-tile={key}
            data-selected={p.selected ? "" : undefined}
            data-pending={p.mark === "pending" ? "" : undefined}
            data-conflict={p.conflict ? "" : undefined}
            data-incomplete={p.mark === "incomplete" ? "" : undefined}
            data-invalid={p.mark === "invalid" ? "" : undefined}
            data-draggable={drag !== undefined ? "" : undefined}
            onKeyDown={onTileKeyDown}
            onClick={(e: ReactMouseEvent<HTMLDivElement>) => {
                e.stopPropagation();
                onSelect(key);
                const interactive = (e.target as HTMLElement | null)?.closest('button, a, input, select, textarea, [tabindex]:not([tabindex="-1"])');
                if (interactive === null || interactive === e.currentTarget) e.currentTarget.focus({ preventScroll: true });
            }}
        >
            <Box ref={grows.ref} css={styles.frame} style={own === undefined ? undefined : { height: `${own}px` }} data-frame={cell.frame ? "" : undefined}
                {...(p.auto ? { [AUTO_HEIGHT]: "" } : {})}>
                {p.renderContent !== undefined ? p.renderContent(cell)
                    : cell.content !== undefined && cell.content.type === "some" ? <EastChakraComponent value={cell.content.value} storageKey={`${p.storageKey}.${cell.key}`} />
                        : null}
            </Box>
            {p.selected && (
                <>
                    {/* Its three handles: in one column, as a phone shows the page, its sizes are the wider layout's, and it has none. */}
                    {!p.stacked && (
                        <>
                            <Box as="span" css={styles.handle} data-handle="top-left" aria-hidden />
                            <Box as="span" css={styles.handle} data-handle="top-right" aria-hidden />
                            <Box as="span" css={styles.handle} data-handle="bottom-left" aria-hidden />
                            <Box as="span" css={styles.handle} data-handle="both" role="separator" aria-label={m.bothHandle()} title={m.bothHandle()}
                                onPointerDown={(e: ReactPointerEvent) => onResizeStart(e, key, "both")} />
                            <Box as="span" css={styles.handle} data-handle="span" role="separator" aria-orientation="vertical" aria-label={m.spanHandle()} title={m.spanHandle()}
                                onPointerDown={(e: ReactPointerEvent) => onResizeStart(e, key, "span")} />
                            <Box as="span" css={styles.handle} data-handle="height" role="separator" aria-orientation="horizontal" aria-label={m.heightHandle()} title={m.heightHandle()}
                                onPointerDown={(e: ReactPointerEvent) => onResizeStart(e, key, "height")} />
                        </>
                    )}
                    {/* Its name and sizes over its top edge, and its toolbar at the other end (#1672, BLD-3); the tile's own name says both. */}
                    <Box as="span" css={styles.tileBadge} aria-hidden data-snap-grid-badge="">{p.badge}</Box>
                    <Box css={bar.root} data-snap-grid-tile-bar=""
                        onPointerDown={(e: ReactPointerEvent) => e.stopPropagation()}
                        onKeyDown={(e: ReactKeyboardEvent) => { if (e.key !== "Escape") e.stopPropagation(); }}>
                        {onEdit !== undefined && (
                            <chakra.button type="button" css={bar.action} aria-label={m.edit()} title={m.edit()} data-snap-grid-edit=""
                                onClick={(e: ReactMouseEvent) => { e.stopPropagation(); onEdit(key); }}>
                                <FontAwesomeIcon icon={faPen} />
                            </chakra.button>
                        )}
                        {p.actions?.map((action) => (
                            <chakra.button key={action.key} type="button" css={bar.action} aria-label={action.label} title={action.label} data-snap-grid-action={action.key}
                                onClick={(e: ReactMouseEvent<HTMLButtonElement>) => {
                                    e.stopPropagation();
                                    // The focus back on its tile, as a menu hands it back to its trigger: the keys a mode the action
                                    // starts hears — Esc, say — reach the canvas and the page, never this bar, which keeps them from both.
                                    e.currentTarget.closest<HTMLElement>("[data-snap-grid-tile]")?.focus({ preventScroll: true });
                                    action.onClick();
                                }}>
                                <FontAwesomeIcon icon={action.icon} />
                            </chakra.button>
                        ))}
                        <chakra.button type="button" css={bar.action} aria-label={m.duplicate()} title={m.duplicate()} data-snap-grid-duplicate=""
                            onClick={(e: ReactMouseEvent) => { e.stopPropagation(); onDuplicate(key); }}>
                            <FontAwesomeIcon icon={faClone} />
                        </chakra.button>
                        <chakra.button type="button" css={bar.action} aria-label={m.remove()} title={m.remove()} data-snap-grid-remove="" data-danger=""
                            onClick={(e: ReactMouseEvent) => { e.stopPropagation(); onRemove(key); }}>
                            <FontAwesomeIcon icon={faTrashCan} />
                        </chakra.button>
                    </Box>
                </>
            )}
            <InsertLine css={styles.insertBefore} styles={styles} attr="insert" />
            <InsertLine css={styles.insertAfter} styles={styles} attr="insert" />
        </Box>
    );
});
