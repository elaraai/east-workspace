/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** The shared Library payload used by Schedule builder panes. */
import { none, some } from "@elaraai/east";
import type { LibraryCardExtras, LibraryItemValue, LibraryValue } from "@elaraai/east-ui-components";
import type { ItemLook } from "../color/look.js";

/** A Schedule card with its standard face and no unrelated media/facets. */
export function scheduleLibraryCard(fields: Pick<LibraryItemValue, "key" | "label" | "sublabel" | "icon" | "status" | "trailing" | "draggable" | "filtered" | "placed" | "search" | "groups">): LibraryItemValue {
    return { ...fields, media: none, avatar: none, byline: none, action: none, facets: new Map(), dims: new Map() };
}
/** What each look draws on a card, made once a look: a card is drawn again only as its colour moves. */
const colored = new WeakMap<ItemLook, LibraryCardExtras>();
/**
 * What a card's colour draws on it while Colour by is on (east-workspace#2172): its fill, its swatch before its name,
 * and its colour in words: its tooltip, and what a card that can be dragged is described by.
 *
 * @param look - The look of the item the card is; `undefined` with nothing on
 * @returns The card's extras, the same object for the same look; `undefined` with nothing on, the card as it is
 */
export function scheduleCardColor(look: ItemLook | undefined): LibraryCardExtras | undefined {
    if (look === undefined) return undefined;
    let extras = colored.get(look);
    if (extras === undefined) {
        extras = { title: look.said, color: { props: look.props, swatch: look.swatch, said: look.said } };
        colored.set(look, extras);
    }
    return extras;
}
/** A pane's Library: filling its pane with shared search, grouping and cards. */
export function scheduleLibrary(fields: Pick<LibraryValue, "id" | "items" | "groupOptions" | "noun" | "onCardClick">, virtualize = false): LibraryValue {
    return {
        ...fields, hint: none, groupSummaries: new Map(), dimOptions: [], defaultDimensions: [], filterOptions: [], searchable: true,
        addLabel: none, onAdd: none, slice: none,
        style: some({ height: some("fill"), maxHeight: none, virtualization: some(virtualize), columns: none, mediaPlacement: none, mediaSize: none }),
        variant: none, layout: none, toolbar: true,
    };
}
