/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Where a loaded state's or lane's source tag stands (east-workspace#2079), or
 * that it has no room — pure geometry, in the drawing's px, its words reckoned
 * a character at a time as the layout reckons a label's and a lane's header's.
 * What a state or a lane says of itself comes first: the tag stands only where
 * its first letters fit beside those words, so it never cuts, wraps or pushes
 * out one of them.
 *
 * - **A state's card** (116 wide): at the end of its key's line, after its ×n
 *   and its ↻ n; where a long key leaves no room there, at the end of its
 *   label's, with no edge, as that line is 11 tall; else nowhere. The key is
 *   reckoned as the card prints it, a composite record's inside its source.
 * - **A card with details** (272 wide): at the end of its name's line, or
 *   nowhere.
 * - **A lane**: after its header, where a lane of one's own has its ×, as far
 *   as the lane's band reaches; or nowhere.
 *
 * A state's swatch, while Colour by is on (east-workspace#2172), stands before
 * its key, or a card with details' name, and takes its room from that line.
 *
 * A state or a lane with no room for its tag still says why it is locked as
 * the pointer rests on it, and in its Details.
 *
 * @packageDocumentation
 */

import { DETAILS_INNER_W } from "./details.js";
import { NODE_W } from "./layout.js";

/** The least a tag is drawn at: its first letters and an ellipsis (the `sourceTag` recipe's). */
const TAG_LEAST = 28;
/** The most a lane's tag takes. */
const LANE_TAG_MOST = 72;
/** What a lane keeps clear between its tag and its band's end. */
const LANE_TAG_CLEAR = 8;

/** The line of a card of 116: its width inside its 10 of padding and a selected card's 1.5 edge. */
const NODE_LINE_W = NODE_W - 2 * (10 + 1.5);
/** Between two parts of a card's line: the recipe's gaps. */
const NODE_GAP = 6, TITLE_GAP = 8;

/** A character's width: a key's (mono 12), a badge's (mono 9), a card chip's (mono 10), a label's (10.5) and a name's (13). */
const KEY_CHAR_W = 7.2, BADGE_CHAR_W = 5.4, CHIP_CHAR_W = 6, LABEL_CHAR_W = 5.5, NAME_CHAR_W = 6.8;
/** A swatch before a key or a name, with the room after it: the `itemColor` recipe's 9, and 8. */
const SWATCH_W = 9 + 8;
/** A badge's padding and edge, across; a card chip's padding; and the ↻ before an in-place count, with its space. */
const BADGE_PAD_W = 8, CHIP_PAD_W = 8, IN_PLACE_W = 14;

/** What a state's card says of itself. */
export interface TaggedCard {
    /** Its key, as its card prints it (`KindKeys.drawnOfText`). */
    readonly key: string;
    /** Its label; `undefined` for none. */
    readonly label: string | undefined;
    /** Its ×n's words; `undefined` for none. */
    readonly members: string | undefined;
    /** Its in-place transitions' count's words; `undefined` for none. */
    readonly inPlace: string | undefined;
    /** Whether its colour's swatch stands before its key, or its name. */
    readonly swatch: boolean;
}

/** What a card's swatch takes of its key's line, or its name's. */
const swatchWidth = (card: TaggedCard): number => (card.swatch ? SWATCH_W : 0);

/** What a card's badges take of its line, with the gap before each. */
function badgesWidth(card: TaggedCard, gap: number, chip: { readonly char: number; readonly pad: number }): number {
    return (card.members === undefined ? 0 : gap + (card.members.length + 1) * chip.char + chip.pad)
        + (card.inPlace === undefined ? 0 : gap + IN_PLACE_W + card.inPlace.length * BADGE_CHAR_W + BADGE_PAD_W);
}

/**
 * The line of a state's card of 116 its tag stands on (see the module docs).
 *
 * @param card - What the card says of itself
 * @returns Its key's line, its label's, or `undefined`: no room for one
 */
export function tagLineOf(card: TaggedCard): "key" | "label" | undefined {
    const left = (used: number): boolean => NODE_LINE_W - used >= NODE_GAP + TAG_LEAST;
    if (left(swatchWidth(card) + card.key.length * KEY_CHAR_W + badgesWidth(card, NODE_GAP, { char: BADGE_CHAR_W, pad: BADGE_PAD_W }))) return "key";
    return card.label !== undefined && left(card.label.length * LABEL_CHAR_W) ? "label" : undefined;
}

/**
 * Whether a card with details has room for its tag after its name (see the
 * module docs).
 *
 * @param card - What the card says of itself
 * @returns Whether its name's line holds the tag too
 */
export function titleHoldsTag(card: TaggedCard): boolean {
    const used = swatchWidth(card) + (card.label ?? card.key).length * NAME_CHAR_W + badgesWidth(card, TITLE_GAP, { char: CHIP_CHAR_W, pad: CHIP_PAD_W });
    return DETAILS_INNER_W - used >= TITLE_GAP + TAG_LEAST;
}

/**
 * The room a lane's tag takes after its header.
 *
 * @param from - Where the tag starts, across the canvas
 * @param end - Where the lane's band ends
 * @returns Its width at most; `undefined` for no room for one
 */
export function laneTagRoom(from: number, end: number): number | undefined {
    const room = Math.min(LANE_TAG_MOST, end - from - LANE_TAG_CLEAR);
    return room >= TAG_LEAST ? room : undefined;
}
