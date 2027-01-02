/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * An item's card on the Schematic's canvas (#1387): its icon, its label, its
 * source's tag — an item's a load wrote, where the card has room for it
 * (east-workspace#2079) — and its status's dot, its second line, its bar and its figure — while its
 * details row is read, a placeholder in each of their places (#1398) — placed
 * through the card layer's camera properties, so a camera move moves it with
 * no render. It renders again only as its item or how it stands moves —
 * selected, locked, dimmed by its layer, drawn as the narrowing's context, a
 * match's emphasis, a Connect's refused end, a drop's target — never as the
 * camera does (#1393): a pan where the items draw as cards works out no
 * card's styles again.
 *
 * While Colour by is on (east-workspace#2172) it wears its item's colour, as a
 * library card does: a value's light fill, its swatch before its label, or a
 * number's step; and says it in words, its hover's last line. Its dot, which
 * says warm, hot and tentative, and its bar are its own.
 *
 * @packageDocumentation
 */

import { memo } from "react";
import { Box, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { findIconDefinition, library, type IconName } from "@fortawesome/fontawesome-svg-core";
import { fas } from "@fortawesome/free-solid-svg-icons";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import { PlaceholderShape, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { cardTranslateCss, cardWidthCss } from "./camera";
import { statusUnread, type DrawnItem } from "./drawn";
import { itemTint, tintAttributes } from "./tints";
import type { RowOrigin } from "../../shared/lock.js";
import { ColorWords } from "../../shared/color/describe.js";
import type { ItemLook } from "../../shared/color/look.js";
import { SourceTag } from "../../shared/source-tag.js";
import type { SchematicTagLine } from "./model";
import type { SchematicNarrowedLook } from "../narrowing.js";

library.add(fas);

/** Whether an item's status shows as an open ring, as a tentative one does. */
function statusRing(status: DrawnItem["status"]): boolean {
    return status.type === "some" && status.value.ring;
}

/** Whether an item's card draws its dot: it has a status, or a colour of its own (D14). */
function hasDot(item: DrawnItem): boolean {
    return item.status.type === "some" || item.color.type === "some" || item.tone.type === "some";
}

/**
 * An item's placeholders' index, from its id (#1398): what keys their bars' widths, the same however the view moves, so
 * the pattern never crawls as cards come and go.
 */
function placeholderIndex(key: string): number {
    let hash = 0;
    for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) % 9973;
    return hash;
}

/** Props of {@link SchematicCard}: its item, and how it stands — each a value, so a card whose standing holds renders not. */
export interface SchematicCardProps {
    /** The item, as the canvas draws it: the same object while its rows read as they were. */
    readonly item: DrawnItem;
    /** The recipe's styles, resolved once a recipe. */
    readonly styles: Readonly<Record<string, SystemStyleObject>>;
    /** What hears the card's size as the page lays it out (#1403): a ref callback, the same one for every card. */
    readonly observe: (el: HTMLElement | null) => (() => void) | undefined;
    /** Whether it is selected, or a marquee in flight would select it. */
    readonly selected: boolean;
    /** Whether it holds a conflict not yet chosen: it wears the conflicts' warn ring. */
    readonly conflict: boolean;
    /** Whether its row breaks its fields' bounds (#1585), stored or changed: it wears the same warn ring. */
    readonly bounds: boolean;
    /** Whether its layer is locked: it takes no pointer, and selects by no path (SC27). */
    readonly locked: boolean;
    /** Why its row is locked against writes, as its hover says it: selected and opened as any, and moved by none; `undefined` where it takes edits. */
    readonly rowLock: string | undefined;
    /**
     * Where its row came from, if a load wrote it (`../../shared/lock.ts`: one object a source), while its card has room
     * for its tag (`model.ts`' `taggedCards`): what the tag says; `undefined` draws none.
     */
    readonly origin: RowOrigin | undefined;
    /** The line its tag stands on: after its label, or at the end of its second line. */
    readonly tagLine: SchematicTagLine | undefined;
    /** Its layer's opacity, where its layer dims it. */
    readonly layerOpacity: number | undefined;
    /** Its opacity while it draws as the narrowing's context (#1392); `undefined` while it draws as itself. */
    readonly contextOpacity: number | undefined;
    /** Whether, drawn as context, it is greyed. */
    readonly desaturate: boolean;
    /** A match's emphasis, while it is a match the look rings. */
    readonly emphasis: SchematicNarrowedLook["emphasis"];
    /** Whether a Connect's draft would end on it, refused (SC9). */
    readonly forbidden: boolean;
    /** Whether a library card's drop lands on it (#1390). */
    readonly dropTarget: boolean;
    /** Its colour by Colour by (east-workspace#2172): one object for every card that shares it; `undefined` with nothing on, and drained as context. */
    readonly color?: ItemLook | undefined;
}

let cardRenderProbe: ((key: string) => void) | undefined;
/**
 * Test hook: called with an item's id each time its card is drawn.
 *
 * @param fn - What hears it; `undefined` for nothing
 */
export function setSchematicCardRenderProbe(fn: ((key: string) => void) | undefined): void {
    cardRenderProbe = fn;
}

/**
 * An item's card (see the module docs): no `onClick` and no `stopPropagation`, as a drag-pan can start on a card, and
 * the canvas resolves a tap on it as it lets go.
 */
export const SchematicCard = memo(function SchematicCard({
    item, styles, observe, selected, conflict, bounds, locked, rowLock, origin, tagLine, layerOpacity, contextOpacity, desaturate, emphasis, forbidden, dropTarget, color,
}: SchematicCardProps) {
    cardRenderProbe?.(item.key);
    const worn = useSlotStyles("itemColor");
    const sublabel = getSomeorUndefined(item.sublabel);
    const icon = getSomeorUndefined(item.icon);
    const meter = getSomeorUndefined(item.meter);
    const metric = getSomeorUndefined(item.metric);
    const width = getSomeorUndefined(item.width);
    // While its details are read, each role they give holds its place: a placeholder, never a value (#1398).
    const pending = getSomeorUndefined(item.pending);
    const shape = pending === undefined ? 0 : placeholderIndex(item.key);
    const iconDef = icon !== undefined ? findIconDefinition({ prefix: "fas", iconName: icon as IconName }) : undefined;
    const context = contextOpacity !== undefined;
    // Its hover's words: why its row takes no edit, then its colour's, the last line.
    const title = [rowLock, color?.said].filter((line) => line !== undefined).join("\n");
    return (
        <Box
            ref={observe}
            css={color === undefined ? styles.item : [styles.item, worn.card]}
            data-card-key={item.key}
            {...color?.props}
            // At its item's own width, a box in the world: the recipe holds it to no widest card (#1393).
            {...(width !== undefined ? { "data-boxed": "" } : {})}
            {...(selected ? { "data-selected": "" } : {})}
            {...(conflict ? { "data-conflict": "" } : {})}
            {...(bounds ? { "data-bounds": "" } : {})}
            {...(locked ? { "data-locked": "" } : {})}
            {...(rowLock !== undefined ? { "data-row-locked": "" } : {})}
            {...(title !== "" ? { title } : {})}
            {...(context ? { "data-context": "", ...(desaturate ? { "data-desaturate": "" } : {}) } : {})}
            {...(emphasis !== undefined ? { "data-emphasis": emphasis } : {})}
            {...(forbidden ? { "data-forbidden": "" } : {})}
            {...(dropTarget ? { "data-drop-target": "" } : {})}
            style={{
                ...color?.props.style,
                left: 0, top: 0,
                transform: `${cardTranslateCss(item.x, item.y)} translate(-50%, -50%)`,
                ...(width !== undefined ? { width: cardWidthCss(width) } : {}),
                ...(layerOpacity !== undefined ? { "--schematic-layer-opacity": String(layerOpacity) } : {}),
                ...(context ? { "--schematic-context-opacity": String(contextOpacity) } : {}),
            }}
        >
            <Box css={styles.itemHead}>
                {iconDef !== undefined && (
                    <Box as="span" css={styles.itemIcon}><FontAwesomeIcon icon={iconDef} /></Box>
                )}
                {color?.swatch !== undefined && <Box as="span" css={worn.swatch} {...color.swatch} />}
                <Box as="span" css={styles.itemLabel} data-card-label="">{item.label}</Box>
                {tagLine === "label" && <SourceTag origin={origin} says={rowLock} size="item" />}
                {/* Its colour: its colour token, else its tone, else its status's — its markers' on the canvas (D14, SC26);
                    its status unread, the dot's place a placeholder. */}
                {statusUnread(item)
                    ? <Box as="span" css={styles.statusDot} data-pending=""><PlaceholderShape kind="fill" index={shape} /></Box>
                    : hasDot(item) && <Box as="span" css={styles.statusDot} {...tintAttributes(itemTint(item))} {...(statusRing(item.status) ? { "data-ring": "" } : {})} />}
            </Box>
            {pending?.sublabel === true
                ? <Box css={styles.itemSublabel} data-pending=""><PlaceholderShape kind="text" index={shape} /></Box>
                : sublabel !== undefined && (tagLine === "sublabel"
                    ? <Box css={styles.itemLine}><Box css={styles.itemSublabel}>{sublabel}</Box><SourceTag origin={origin} says={rowLock} size="bare" /></Box>
                    : <Box css={styles.itemSublabel}>{sublabel}</Box>)}
            {pending?.meter === true ? (
                <Box css={styles.meterTrack} data-meter="" data-pending=""><PlaceholderShape kind="fill" index={shape} /></Box>
            ) : meter !== undefined && (
                <Box css={styles.meterTrack} data-meter="">
                    <Box css={styles.meterFill} style={{ width: `${meter.max > 0 ? Math.min(100, (meter.value / meter.max) * 100) : 0}%` }} />
                </Box>
            )}
            {pending?.metric === true
                ? <Box css={styles.itemMetric} data-pending=""><PlaceholderShape kind="number" index={shape} /></Box>
                : metric !== undefined && <Box css={styles.itemMetric}>{metric}</Box>}
            {/* A plain box is read by its text: its colour's words are the last of that, out of sight. */}
            <ColorWords said={color?.said} />
        </Box>
    );
});
