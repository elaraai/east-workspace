/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The canvas's card layer (#1387, #1393, #1403): the layer the cards draw in —
 * an item drawn as a card a component of its own (`card.tsx`), told how it
 * stands in values (invariant 13) — and with them a Move's preview and a
 * refused connection's caption under the item it would end at, in the shared
 * drag caption (invariant 6). It holds the live camera's custom properties the
 * apply writes, so a camera move is three property writes on it and never a
 * card's re-layout, and the widest card and the widest source's tag, which the
 * recipe reads. Each card's
 * size as the page lays it out is heard by a ResizeObserver, for a link's end
 * to meet (invariant 9): written into one map in place as it moves, never a
 * copy of it a batch, and let go of as the layer stops observing the card, so
 * the map holds the sizes of the cards drawn, no more.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useRef, type CSSProperties, type RefObject } from "react";
import { Box } from "@chakra-ui/react";
import { StringType, equalFor } from "@elaraai/east";
import type { RowOrigin } from "../../shared/lock.js";
import type { SchematicDropMark } from "../drop.js";
import type { SchematicNarrowedLook } from "../narrowing.js";
import { cardTranslateCss } from "./camera";
import type { ColorBy } from "../../shared/color/use-color-by.js";
import { SchematicCard, type SchematicCardProps } from "./card";
import type { DrawnItem } from "./drawn";
import { SCHEMATIC_CARD_MAX_PX, SCHEMATIC_TAG_MAX_PX, type LodTier, type SchematicTagLine } from "./model";
import type { GestureState } from "./use-gestures";

const stringEqual = equalFor(StringType);

/** No item whose row breaks its fields' bounds. */
const NONE_BOUNDED: ReadonlySet<string> = new Set();

/**
 * The card layer's widest card (#1393): what the recipe holds a card to, but one at its item's own width — the figure `tierSize` and the area read reckon
 * with — and the widest source's tag, the figure `taggedCards` does (east-workspace#2079).
 */
const CARD_LAYER_STYLE = { "--schematic-card-max": `${SCHEMATIC_CARD_MAX_PX}px`, "--schematic-tag-max": `${SCHEMATIC_TAG_MAX_PX}px` } as CSSProperties;

/** Props of {@link SchematicCardLayer}. */
export interface SchematicCardLayerProps {
    /** The layer's element: what the apply writes the live camera's custom properties to. */
    readonly cardLayerRef: RefObject<HTMLDivElement | null>;
    /** The recipe's styles, resolved once a recipe. */
    readonly styles: SchematicCardProps["styles"];
    /** The items in view: those drawn as cards draw here. */
    readonly visibleItems: readonly DrawnItem[];
    /** What each item in view draws as at the zoom. */
    readonly tiers: ReadonlyMap<string, LodTier>;
    /** The tier the zoom's band draws its items at. */
    readonly lod: LodTier;
    /** What draws as the narrowing's context (#1392). */
    readonly context: ReadonlySet<string>;
    /** How context draws, and what the matches take. */
    readonly look: SchematicNarrowedLook;
    /** An item's look by Colour by, by its kind's slot and its answers (east-workspace#2172); `undefined` with nothing on. */
    readonly colorLook?: ColorBy["look"] | undefined;
    /** The narrowing's matches, by id. */
    readonly matches: ReadonlySet<string>;
    /** The items holding a conflict not yet chosen, by key. */
    readonly conflicted: ReadonlySet<string>;
    /** The items whose rows break their fields' bounds (#1585), by key: none by default. */
    readonly bounded?: ReadonlySet<string> | undefined;
    /** What draws selected: the selection, or what a marquee in flight would select. */
    readonly renderSelected: ReadonlySet<string>;
    /** What a locked layer holds, by id. */
    readonly lockedKeys: ReadonlySet<string>;
    /** The items whose rows are locked against writes, by key, each with why, in the Schematic's words; none unless given. */
    readonly lockedRows?: ReadonlyMap<string, string> | undefined;
    /** The items whose cards draw their source's tag, by key, each with the line it stands on (east-workspace#2079); none unless given. */
    readonly tagged?: ReadonlyMap<string, SchematicTagLine> | undefined;
    /** Where each row a load wrote came from, by its item's key: what its tag says; none unless given. */
    readonly loadedRows?: ReadonlyMap<string, RowOrigin> | undefined;
    /** Each dimmed entity's opacity, by id. */
    readonly layerAlpha: ReadonlyMap<string, number>;
    /** Connect's draft: the item it would end at, refused, and why (SC9). */
    readonly connectDraft: GestureState["connectDraft"];
    /** Where a library card's drop lands while its drag rests there (#1390). */
    readonly dropMark: SchematicDropMark | undefined;
    /** Each item drawn's centre, by its id: where a refusal's caption stands. */
    readonly centers: ReadonlyMap<string, { x: number; y: number }>;
    /** Each card's size as the page lays it out, by its item's id (#1403): what the observer writes, in place. */
    readonly cardSizesRef: RefObject<Map<string, { w: number; h: number }>>;
    /** Draws the paint again as a card's size moves (`use-paint.ts`' `applyCardSizes`): told the sizes moved, then the apply. */
    readonly applyCamera: () => void;
}

/**
 * The card layer (see the module docs).
 *
 * @param props - The layer's element and the recipe's styles, the items in view and what each draws as, how each card
 *   stands, Connect's draft, the drop's mark, the items' centres, and each card's size and the apply
 * @returns The layer
 */
export function SchematicCardLayer({
    cardLayerRef, styles, visibleItems, tiers, lod, context, look, colorLook, matches, conflicted, bounded = NONE_BOUNDED, renderSelected, lockedKeys, lockedRows, tagged, loadedRows, layerAlpha, connectDraft,
    dropMark, centers, cardSizesRef, applyCamera,
}: SchematicCardLayerProps) {
    // Each card's size as the page lays it out (#1403): a ResizeObserver hears each card as it is laid out and as its box
    // changes — a card with an explicit width grows with the zoom — each size written into the one map in place, and the
    // paint told once a batch that moved one. A card the layer stops observing — it draws as a pin or a dot now, or left
    // the view — leaves the map, which so holds the cards drawn, never every card a session has drawn. Made as the first
    // card is laid out, and let go with the canvas.
    const cardObserverRef = useRef<ResizeObserver | null>(null);
    const observeCard = useCallback((el: HTMLElement | null) => {
        if (el === null || typeof ResizeObserver === "undefined") return undefined;
        cardObserverRef.current ??= new ResizeObserver((entries) => {
            const sizes = cardSizesRef.current;
            let moved = false;
            for (const entry of entries) {
                const key = entry.target.getAttribute("data-card-key");
                const box = entry.borderBoxSize[0];
                if (key === null || box === undefined || !(box.inlineSize > 0 && box.blockSize > 0)) continue;
                const was = sizes.get(key);
                if (was !== undefined && was.w === box.inlineSize && was.h === box.blockSize) continue;
                sizes.set(key, { w: box.inlineSize, h: box.blockSize });
                moved = true;
            }
            if (moved) applyCamera();
        });
        const observer = cardObserverRef.current;
        observer.observe(el);
        // The card it was let go of: a card still drawn so is observed again, its size heard again with it.
        const key = el.getAttribute("data-card-key");
        return () => {
            observer.unobserve(el);
            if (key !== null) cardSizesRef.current.delete(key);
        };
    }, [applyCamera, cardSizesRef]);
    useEffect(() => () => { cardObserverRef.current?.disconnect(); cardObserverRef.current = null; }, []);
    return (
        <Box ref={cardLayerRef} css={styles.cardLayer} data-schematic-cards="" style={CARD_LAYER_STYLE}>
            {visibleItems.map(item => {
                // Rich cards are DOM; dots / pins / footprints / zones /
                // links are painted on the canvas above.
                if ((tiers.get(item.key) ?? lod) !== "card") return null;
                // The narrowing's (#1392): context fades — greyed, as the look says — and takes no pointer, as
                // a locked card; a match wears its emphasis's ring. Each card a component of its own, told how it
                // stands in values, so a frame the camera moves renders none whose standing holds (#1393).
                const isContextCard = context.has(item.key);
                const tagLine = tagged?.get(item.key);
                const dropTarget = dropMark?.kind === "entity" && stringEqual(dropMark.id, item.key);
                // Its colour by Colour by: none drained as context, which draws as ever, and its swatch alone while a drop's
                // mark fills it.
                const drained = isContextCard && look.desaturate;
                return (
                    <SchematicCard
                        key={item.key}
                        item={item}
                        styles={styles}
                        observe={observeCard}
                        selected={renderSelected.has(item.key)}
                        conflict={conflicted.has(item.key)}
                        bounds={bounded.has(item.key)}
                        // Layer treatment: dim + lock (non-selectable — clicks fall
                        // through to entities beneath, matching the pickAt lock skip).
                        locked={lockedKeys.has(item.key)}
                        rowLock={lockedRows?.get(item.key)}
                        origin={tagLine === undefined ? undefined : loadedRows?.get(item.key)}
                        tagLine={tagLine}
                        layerOpacity={layerAlpha.get(item.key)}
                        contextOpacity={isContextCard ? look.opacity : undefined}
                        desaturate={isContextCard && look.desaturate}
                        emphasis={look.emphasis !== undefined && matches.has(item.key) ? look.emphasis : undefined}
                        forbidden={connectDraft?.forbidden === item.key}
                        dropTarget={dropTarget}
                        color={drained ? undefined : colorLook?.(item.ref.kind, item.colors, { filled: dropTarget })}
                    />
                );
            })}
            {/* A refused connection's words under the item its draft would end at (SC9), in the shared
                drag caption, moving with the camera as the cards do. */}
            {connectDraft?.forbidden !== undefined && connectDraft.reason !== undefined && centers.has(connectDraft.forbidden) && (
                <Box css={styles.draftCaption} data-schematic-refusal=""
                    style={{ transform: cardTranslateCss(centers.get(connectDraft.forbidden)!.x, centers.get(connectDraft.forbidden)!.y) }}>
                    <div data-drag-caption="" data-refused="">{connectDraft.reason}</div>
                </Box>
            )}
        </Box>
    );
}
