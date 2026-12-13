/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The snap grid's canvas in a phone's frame (`Studio Mobile Spec.md`), which
 * {@link SnapGridEditor} draws by itself at 560 px and narrower: one column of
 * real tiles in reading order (L8), each under a caption with its sizes, the
 * tiles of a group under its name. The wider layout's tree stays in the
 * record; nothing drags.
 *
 * - **Tap a tile** to select it: the tile bar opens under the page with what
 *   you would drag on a desktop — Move, the width stepper, Remove — and the
 *   page scrolls so the tile stays in sight above it (ST12–ST16). The stepper
 *   steps a share by 5 and a fixed width by a grid cell; a width that is its
 *   content's, or a fill, has no step.
 * - **Pick, then place** (ST17–ST20): Move, or a card a host hands in, draws
 *   the page as its outline, with a dashed slot before the first tile and
 *   after each ({@link placeSlots}): a sibling in that tile's group. One tap
 *   places it. Groups are made on a wider screen.
 *
 * The bars stand in the frame's bottom panel, in the flow, so the page gives way
 * to them. Every gesture is one of the canvas's own session. What the host draws
 * over the grid (#1673) stands under the page's head.
 *
 * @packageDocumentation
 */

import { memo, useContext, useLayoutEffect, useMemo, useRef, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Box, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconName } from "@fortawesome/fontawesome-svg-core";
import { equalFor } from "@elaraai/east";
import { SnapGrid } from "@elaraai/east-ui/internal";
import { faChevronDown, faMinus, faPlus, faTrashCan, faUpDownLeftRight } from "@fortawesome/free-solid-svg-icons";
import { EastChakraComponent } from "../../component";
import { getSomeorUndefined } from "../../utils";
import { useSlotStyles } from "../../theme/slot-styles.js";
import { FrameBottomPanel } from "../builder-frame/bottom-panel.js";
import { useTopViewEscape } from "../builder-frame/view-escape.js";
import type { SnapGridWords } from "./messages.js";
import { AUTO_HEIGHT } from "./natural.js";
import { ALWAYS_STACKED, useTileGrows } from "./tile-grows.js";
import {
    FIXED_MOST, SHARE_LEAST, SNAP_GRID_CELL, find, placeSlots, sizeTo, walk,
    type LayoutDrop, type LayoutGroup, type LayoutNode, type LayoutTile,
} from "./layout.js";
import { sizeText, sizeValue, type SnapGridSizeValue } from "./page-layout.js";
import type { SnapGridNode } from "./use-snap-grid-editing.js";
import type { SnapGridEditorCell } from "./index.js";

const sizeEqual = equalFor(SnapGrid.Types.Size);
/** A share's step on a phone's stepper, in percent. */
const SHARE_STEP = 5;

/**
 * What a phone's canvas is placing: a card a host handed in, or a tile being
 * moved. While it stands, the canvas is its outline.
 */
export type SnapGridPlacing =
    | { readonly kind: "add"; readonly card: { readonly library: string; readonly key: string }; readonly label: string }
    | { readonly kind: "move"; readonly key: string };

/** What a host says of the page, and does, on a phone. */
export interface SnapGridPhoneOptions {
    /** The page head: its eyebrow and its name (ST8). */
    readonly eyebrow?: string | undefined;
    /** The page's name. */
    readonly title?: string | undefined;
    /** Add a component (ST13), which a host answers by opening what lists them; no control without it. */
    readonly onAdd?: (() => void) | undefined;
    /** What is being placed: the host's, so a card in its pane can start it and its pane's Move too. */
    readonly placing?: SnapGridPlacing | undefined;
    /** Starts or ends placing. */
    readonly onPlacing?: ((placing: SnapGridPlacing | undefined) => void) | undefined;
}

/** Props of {@link SnapGridPhoneCanvas}. */
export interface SnapGridPhoneCanvasProps {
    /** The page; `null` for none. */
    readonly tree: LayoutNode | null;
    /** Every node, by its key. */
    readonly nodes: ReadonlyMap<string, SnapGridNode>;
    readonly cellOf: ReadonlyMap<string, SnapGridEditorCell>;
    /** Each tile's width as the source holds it, by its key: a width drafted away from it is a dirty value (ST16). */
    readonly savedWidths: ReadonlyMap<string, SnapGridSizeValue>;
    /** Each tile's height as the source holds it, by its key: a height drafted away from it is a dirty value (#1963). */
    readonly savedHeights: ReadonlyMap<string, SnapGridSizeValue>;
    readonly selected: string | null;
    readonly select: (key: string | null) => void;
    readonly available: boolean;
    /** Which tiles hold a conflict not yet chosen, by identity. */
    readonly conflicted: (id: string) => boolean;
    readonly words: SnapGridWords;
    readonly storageKey: string;
    readonly renderContent: ((cell: SnapGridEditorCell) => ReactNode) | undefined;
    readonly register: (key: string, el: HTMLElement | null) => void;
    readonly options: SnapGridPhoneOptions | undefined;
    readonly placing: SnapGridPlacing | undefined;
    readonly onPlacing: (placing: SnapGridPlacing | undefined) => void;
    /** Whether a drop would be drafted. */
    readonly lands: (drop: LayoutDrop, moving?: string) => boolean;
    readonly move: (key: string, drop: LayoutDrop) => boolean;
    readonly add: (card: { library: string; key: string }, drop: LayoutDrop) => string | undefined;
    readonly size: (key: string, sizes: LayoutNode | null, joins?: string) => boolean;
    readonly remove: (key: string) => void;
    /** What the host draws over the grid (#1673): under the page's head. */
    readonly head?: ReactNode | undefined;
}

/** A tile's frame on a phone: its fixed height applies (ST11), unless what it holds stacked needs more (ST39); any other height is its content's (L8). */
function PhoneFrame({ styles, fixed, children }: { styles: ReturnType<typeof useSlotStyles>; fixed: number | undefined; children: ReactNode }) {
    const { ref, height } = useTileGrows<HTMLDivElement>(fixed, ALWAYS_STACKED);
    return (
        <Box ref={ref} css={styles.frame} data-snap-grid-phone-frame="" data-frame="" style={height === undefined ? undefined : { height: `${height}px` }}
            {...(height === undefined ? { [AUTO_HEIGHT]: "" } : {})}>
            {children}
        </Box>
    );
}

/** A tile of the page in reading order, and the group it sits in — `undefined` for the page itself. */
interface ReadTile {
    readonly tile: LayoutTile;
    readonly group: LayoutGroup | undefined;
}

/** The page's tiles in reading order (L8), each with the group it sits in. */
function readingOrder(tree: LayoutNode | null): ReadTile[] {
    const out: ReadTile[] = [];
    walk(tree, (node) => {
        if ("children" in node) return;
        const parent = find(tree, node.key)?.parent ?? null;
        out.push({ tile: node, group: parent === null || parent.key === "" ? undefined : parent });
    });
    return out;
}

/** The room a group's shares leave along it, in percent; 0 when they fill it, and when a fill among its children takes it. */
function freeOf(group: LayoutGroup): number {
    const k = group.dir === "across" ? "w" : "h";
    if (group.children.some((c) => c[k].kind === "fill")) return 0;
    const total = group.children.reduce((sum, c) => sum + (c[k].kind === "share" ? c[k].p : 0), 0);
    return group.children.some((c) => c[k].kind === "share") ? Math.max(0, Math.round(100 - total)) : 0;
}

/**
 * The canvas on a phone — see the module docs.
 *
 * @param props - The page, the selection, what is being placed, and the gestures
 * @returns The page, and its bar in the frame's bottom panel
 */
export const SnapGridPhoneCanvas = memo(function SnapGridPhoneCanvas(props: SnapGridPhoneCanvasProps) {
    const { tree, nodes, cellOf, savedWidths, savedHeights, selected, select, available, conflicted, words, storageKey, renderContent, register, options, placing, onPlacing, lands, move, add, size, remove, head } = props;
    const styles = useSlotStyles("snapGridPhone");
    const m = words.m;
    const panel = useContext(FrameBottomPanel);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const blocks = useRef(new Map<string, HTMLElement>());

    const tiles = useMemo(() => readingOrder(tree), [tree]);
    const moving = placing?.kind === "move" ? placing.key : undefined;
    const placedTile = moving === undefined ? undefined : nodes.get(moving);
    const placingNow = placing !== undefined && (placing.kind === "add" || placedTile !== undefined) ? placing : undefined;
    const placingLabel = placingNow === undefined ? "" : placingNow.kind === "add" ? placingNow.label : placedTile?.label ?? "";
    const slots = useMemo(() => (placingNow === undefined ? [] : placeSlots(tree, moving).filter((drop) => lands(drop, moving))),
        [placingNow, tree, moving, lands]);
    const isPlacing = placingNow !== undefined;
    useTopViewEscape(isPlacing, () => onPlacing(undefined));

    // The selected tile stays in sight above the bar that opened under it (ST12).
    useLayoutEffect(() => {
        const scroller = scrollRef.current;
        const block = selected === null ? undefined : blocks.current.get(selected);
        if (scroller === null || block === undefined) return;
        const view = scroller.getBoundingClientRect();
        const box = block.getBoundingClientRect();
        if (box.height >= view.height || box.top < view.top) scroller.scrollTop += box.top - view.top;
        else if (box.bottom > view.bottom) scroller.scrollTop += box.bottom - view.bottom;
    }, [selected, isPlacing]);

    const place = (drop: LayoutDrop) => {
        if (placingNow === undefined) return;
        if (placingNow.kind === "move") {
            if (move(placingNow.key, drop)) select(placingNow.key);
        } else {
            const key = add(placingNow.card, drop);
            if (key !== undefined) select(key);
        }
        onPlacing(undefined);
    };
    const slotButton = (drop: LayoutDrop, label: string, key: string) => (
        <chakra.button key={key} type="button" css={styles.slot} data-place-slot={drop.edge ? "page" : drop.side} onClick={() => place(drop)}>
            <FontAwesomeIcon icon={faPlus} aria-hidden />{label}
        </chakra.button>
    );
    const iconOf = (key: string) => {
        const cell = cellOf.get(key);
        return cell === undefined ? undefined : getSomeorUndefined(cell.icon);
    };
    const labelOf = (key: string) => nodes.get(key)?.label ?? key;
    const sizesOf = (tile: LayoutTile) => ({ width: sizeText(tile.w, words), height: sizeText(tile.h, words) });
    // A group's name over its tiles, where the one before sat elsewhere — and the room its shares leave.
    const groupHead = (at: number) => {
        const group = tiles[at]!.group;
        if (group === undefined || (at > 0 && tiles[at - 1]!.group?.key === group.key)) return null;
        const free = freeOf(group);
        const name = m.phoneRow({ label: labelOf(group.key) });
        return <Box key={`head-${group.key}-${at}`} css={styles.rowHead} data-phone-group={group.key}>{free > 0 ? `${name} · ${m.phoneFree({ n: free, count: words.number(free) })}` : name}</Box>;
    };

    // ── The page, or its outline ─────────────────────────────────────────
    const outline = placingNow !== undefined && (
        <Box css={styles.outline} data-snap-grid-outline="">
            {tiles.length === 0 && slots.map((drop, i) => slotButton(drop, m.phoneNewRow(), `page-${i}`))}
            {tiles.map(({ tile }, at) => {
                const own = tile.key === moving;
                const icon = own ? undefined : iconOf(tile.key);
                const label = labelOf(tile.key);
                const body = <>
                    <Box as="span" css={styles.outlineIcon} aria-hidden>
                        {own ? <FontAwesomeIcon icon={faUpDownLeftRight} /> : icon !== undefined && <FontAwesomeIcon icon={["fas", icon as IconName]} />}
                    </Box>
                    <Box as="span" css={styles.outlineName}>{label}</Box>
                    <Box as="span" css={styles.captionSpan}>{m.phoneSpan(sizesOf(tile))}</Box>
                </>;
                const beside = (before: boolean) => slots.filter((d) => d.target === tile.key && (d.side === "left" || d.side === "above") === before);
                return (
                    <Box key={tile.key} css={styles.outline}>
                        {groupHead(at)}
                        {beside(true).map((drop) => slotButton(drop, m.phoneInto({ side: drop.side, label }), `${drop.side}-${tile.key}`))}
                        {own
                            ? <chakra.button type="button" css={styles.outlineRow} data-outline-moving="" aria-label={m.phoneMoving({ label })} onClick={() => onPlacing(undefined)}>{body}</chakra.button>
                            : <Box css={styles.outlineRow} data-outline-tile={tile.key}>{body}</Box>}
                        {beside(false).map((drop) => slotButton(drop, m.phoneInto({ side: drop.side, label }), `${drop.side}-${tile.key}`))}
                    </Box>
                );
            })}
        </Box>
    );
    const page = tiles.length === 0 ? null : (
        <Box css={styles.row}>
            <Box css={styles.tiles}>
                {tiles.map(({ tile }, at) => {
                    const cell = cellOf.get(tile.key);
                    const node = nodes.get(tile.key);
                    if (cell === undefined || node === undefined) return null;
                    const isSelected = tile.key === selected;
                    const conflict = conflicted(node.id);
                    const fixedHeight = tile.h.kind === "fixed" ? tile.h.px : undefined;
                    const sizes = sizesOf(tile);
                    return (
                        <Box key={tile.key} css={styles.tileBlock} ref={(el: HTMLElement | null) => { if (el === null) blocks.current.delete(tile.key); else blocks.current.set(tile.key, el); }}
                            data-tile-selected={isSelected ? "" : undefined}>
                            {groupHead(at)}
                            <Box css={styles.caption} data-tile-caption="">
                                <Box as="span" css={styles.captionName}>{node.label}</Box>
                                {conflict
                                    ? <Box as="span" css={styles.captionConflict} data-tile-conflict=""><Box as="span" css={styles.conflictDot} aria-hidden />{m.phoneConflict()}</Box>
                                    : <Box as="span" css={styles.captionSpan}>{m.phoneSpan(sizes)}</Box>}
                            </Box>
                            <Box ref={(el: HTMLElement | null) => register(tile.key, el)} css={styles.tile} role="button" tabIndex={0} aria-pressed={isSelected}
                                aria-label={m.tileName({ label: node.label, ...sizes })}
                                data-snap-grid-tile={tile.key} data-selected={isSelected ? "" : undefined} data-conflict={conflict ? "" : undefined}
                                onClick={(e: MouseEvent) => { e.stopPropagation(); select(isSelected ? null : tile.key); }}
                                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(isSelected ? null : tile.key); } }}>
                                <PhoneFrame styles={styles} fixed={fixedHeight}>
                                    {renderContent !== undefined ? renderContent(cell)
                                        : cell.content !== undefined && cell.content.type === "some" ? <EastChakraComponent value={cell.content.value} storageKey={`${storageKey}.${cell.key}`} />
                                            : null}
                                </PhoneFrame>
                            </Box>
                        </Box>
                    );
                })}
            </Box>
        </Box>
    );
    const onAdd = options?.onAdd;
    const addButton = onAdd !== undefined && (
        <chakra.button type="button" css={styles.add} data-snap-grid-add="" onClick={onAdd}><FontAwesomeIcon icon={faPlus} aria-hidden />{m.phoneAdd()}</chakra.button>
    );

    // ── The bar under it ─────────────────────────────────────────────────
    const barAt = selected === null ? undefined : tiles.find((t) => t.tile.key === selected);
    let bar: ReactNode = null;
    if (placingNow !== undefined) {
        bar = (
            <Box css={styles.placeBar} data-snap-grid-place-bar="">
                <Box css={styles.placeHead}>
                    <Box as="span" css={styles.placeTitle}>{placingNow.kind === "move" ? m.phoneMoving({ label: placingLabel }) : m.phoneAdding({ label: placingLabel })}</Box>
                    <chakra.button type="button" css={styles.placeCancel} data-place-cancel="" onClick={() => onPlacing(undefined)}>{m.phoneCancel()}</chakra.button>
                </Box>
                <Box css={styles.placeLine}>{placingNow.kind === "move" ? m.phoneMoveLine() : m.phoneAddLine()}</Box>
                <Box css={styles.placeCount} data-place-count="">{m.phoneSlots({ n: slots.length, count: words.number(slots.length) })}</Box>
            </Box>
        );
    } else if (barAt !== undefined && tree !== null) {
        const tile = barAt.tile;
        const label = labelOf(tile.key);
        const w = tile.w;
        const h = tile.h;
        const joinsW = `width:${tile.key}`;
        const joinsH = `height:${tile.key}`;
        // A share steps by 5, a fixed size by a grid cell; a content size and a fill have no step.
        const stepWidth = (dir: 1 | -1) => {
            if (w.kind === "share") size(tile.key, sizeTo(tree, tile.key, "w", w.p + dir * SHARE_STEP), joinsW);
            else if (w.kind === "fixed") size(tile.key, sizeTo(tree, tile.key, "w", w.px + dir * SNAP_GRID_CELL), joinsW);
        };
        const minHeightPx = Math.max(SNAP_GRID_CELL, tile.least.h);
        const stepHeight = (dir: 1 | -1) => {
            if (h.kind === "share") size(tile.key, sizeTo(tree, tile.key, "h", h.p + dir * SHARE_STEP), joinsH);
            else if (h.kind === "fixed") size(tile.key, sizeTo(tree, tile.key, "h", Math.max(minHeightPx, h.px + dir * SNAP_GRID_CELL)), joinsH);
        };
        const canNarrower = w.kind === "share" ? w.p > SHARE_LEAST + 1e-6 : w.kind === "fixed" ? w.px > SNAP_GRID_CELL : false;
        const canWider = w.kind === "share" ? w.p < 100 - 1e-6 : w.kind === "fixed" ? w.px < FIXED_MOST : false;
        const canShorter = h.kind === "share" ? h.p > SHARE_LEAST + 1e-6 : h.kind === "fixed" ? h.px > minHeightPx : false;
        const canTaller = h.kind === "share" ? h.p < 100 - 1e-6 : h.kind === "fixed" ? h.px < FIXED_MOST : false;
        const savedW = savedWidths.get(tile.key);
        const savedH = savedHeights.get(tile.key);
        const sizes = sizesOf(tile);
        bar = (
            <Box css={styles.bar} data-snap-grid-tile-bar="">
                <Box css={styles.barHead}>
                    <Box as="span" css={styles.barTitle}>{m.phoneBarHead({ group: barAt.group === undefined ? undefined : labelOf(barAt.group.key), label })}</Box>
                    <chakra.button type="button" css={styles.barClose} aria-label={m.phoneBarClose()} onClick={() => select(null)}><FontAwesomeIcon icon={faChevronDown} /></chakra.button>
                </Box>
                <Box css={styles.barActions}>
                    <chakra.button type="button" css={styles.barMove} disabled={!available} data-tile-move="" onClick={() => onPlacing({ kind: "move", key: tile.key })}>
                        <FontAwesomeIcon icon={faUpDownLeftRight} aria-hidden />{m.phoneMove()}
                    </chakra.button>
                    <chakra.button type="button" css={styles.barRemove} disabled={!available} data-tile-remove="" onClick={() => remove(tile.key)}>
                        <FontAwesomeIcon icon={faTrashCan} aria-hidden />{m.phoneRemove()}
                    </chakra.button>
                </Box>
                <Box css={styles.barControls}>
                    <Box css={styles.stepper} role="group" aria-label={m.phoneSpanLabel()}>
                        <chakra.button type="button" css={styles.stepperButton} aria-label={m.phoneNarrower()} disabled={!available || !canNarrower} data-span-minus=""
                            onClick={() => stepWidth(-1)}><FontAwesomeIcon icon={faMinus} /></chakra.button>
                        <Box as="output" css={styles.stepperValue} data-dirty={savedW !== undefined && !sizeEqual(savedW, sizeValue(w)) ? "" : undefined} data-span-value="">{sizes.width}</Box>
                        <chakra.button type="button" css={styles.stepperButton} aria-label={m.phoneWider()} disabled={!available || !canWider} data-span-plus=""
                            onClick={() => stepWidth(1)}><FontAwesomeIcon icon={faPlus} /></chakra.button>
                    </Box>
                    <Box css={styles.stepper} role="group" aria-label={m.phoneHeightLabel()}>
                        <chakra.button type="button" css={styles.stepperButton} aria-label={m.phoneShorter()} disabled={!available || !canShorter} data-height-minus=""
                            onClick={() => stepHeight(-1)}><FontAwesomeIcon icon={faMinus} /></chakra.button>
                        <Box as="output" css={styles.stepperValue} data-dirty={savedH !== undefined && !sizeEqual(savedH, sizeValue(h)) ? "" : undefined} data-height-value="">{sizes.height}</Box>
                        <chakra.button type="button" css={styles.stepperButton} aria-label={m.phoneTaller()} disabled={!available || !canTaller} data-height-plus=""
                            onClick={() => stepHeight(1)}><FontAwesomeIcon icon={faPlus} /></chakra.button>
                    </Box>
                </Box>
                <Box css={styles.barLine} data-tile-consequence="">{m.phoneColumns(sizes)}</Box>
            </Box>
        );
    }

    return (
        <Box css={styles.root} data-snap-grid-phone="">
            <Box ref={scrollRef} css={styles.scroll} data-snap-grid-phone-scroll="">
                {(options?.title !== undefined || options?.eyebrow !== undefined) && (
                    <Box css={styles.head}>
                        {options.eyebrow !== undefined && <Box as="span" css={styles.eyebrow}>{options.eyebrow}</Box>}
                        {options.title !== undefined && <Box as="span" css={styles.title}>{options.title}</Box>}
                    </Box>
                )}
                {head !== undefined && <Box css={styles.pageHead} data-snap-grid-head="">{head}</Box>}
                <Box css={styles.rows}>
                    {tiles.length === 0 && placingNow === undefined && (
                        <Box css={styles.empty} data-snap-grid-empty="">
                            <Box as="span" css={styles.emptyGlyph} aria-hidden />
                            <Box as="span" css={styles.emptyTitle}>{m.phoneEmpty({ page: options?.title })}</Box>
                            <Box as="ul" css={styles.emptyList}><li>{m.phoneEmptyFirst()}</li><li>{m.phoneEmptyThen()}</li></Box>
                        </Box>
                    )}
                    {outline !== false ? outline : <>{page}{addButton}</>}
                </Box>
            </Box>
            {bar !== null && (panel !== null ? createPortal(bar, panel) : bar)}
        </Box>
    );
});
