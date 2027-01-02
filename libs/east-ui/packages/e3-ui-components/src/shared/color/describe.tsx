/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * An item's colour, said to a screen reader while Colour by is on
 * (east-workspace#2172).
 *
 * An item says its colour in words on the last line of its `title`. A screen
 * reader reads a title as the item's description only while nothing else
 * describes it, and an item that can be picked up is described by how: its
 * drag handle's `aria-describedby`. So the words are drawn in a node of their
 * own too, out of sight, and the item is described by both.
 *
 * ```tsx
 * const described = useItemDescription(look?.said, handle, title);
 * <Box {...handle} aria-describedby={described.describedBy} title={title}>
 *     {name}
 *     {described.words}
 * </Box>
 * ```
 *
 * With nothing to say of a colour the item is as its handle has it, and one
 * whose title alone describes it, and says the colour, keeps its title alone.
 *
 * An item that is no button, and is not picked up, has no description a screen
 * reader reads: it is read by its text. Its colour's words are the last of
 * that, out of sight.
 *
 * @packageDocumentation
 */

import { useId, type ReactNode } from "react";
import { VisuallyHidden } from "@chakra-ui/react";
import type { DragHandle } from "@elaraai/east-ui-components";

/** An item's description: what it is read from, and the item's own part of it. */
export interface ItemDescription {
    /** The item's `aria-describedby`, laid after its handle's; `undefined` where nothing describes it but its title. */
    readonly describedBy: string | undefined;
    /** What the item draws for it, out of sight, as its last child; `null` where it draws nothing. */
    readonly words: ReactNode;
}

/**
 * A colour's words as the last of a plain box's text, out of sight (see the
 * module docs).
 *
 * @param props - The words; `undefined` with none to say
 * @returns Them, or nothing
 */
export function ColorWords({ said }: { readonly said: string | undefined }) {
    return said === undefined ? null : <VisuallyHidden>{said}</VisuallyHidden>;
}

/**
 * What describes an item to a screen reader: how it is picked up, where it is,
 * then what it is coloured by (see the module docs).
 *
 * @param said - Its colour in words, its look's; `undefined` with none to say
 * @param handle - What it spreads to be picked up by; `undefined` for one that is not
 * @param title - Its `title`, with its colour's words where it has them; `undefined` for none
 * @param plain - Whether it is no button where nothing picks it up, and so is read by its text alone
 * @returns What its description is read from, and what it draws for it
 */
export function useItemDescription(said: string | undefined, handle: Pick<DragHandle, "aria-describedby"> | undefined, title: string | undefined, plain = false): ItemDescription {
    const id = useId(), help = handle?.["aria-describedby"];
    if (plain && said !== undefined && help === undefined) return { describedBy: undefined, words: <ColorWords said={said} /> };
    if (said === undefined || (help === undefined && title?.endsWith(said) === true)) return { describedBy: help, words: null };
    // A title nothing else described the item beside is no longer read once something does: its words go before the colour's.
    const own = help === undefined && title !== undefined ? `${title}\n${said}` : said;
    return { describedBy: help === undefined ? id : `${help} ${id}`, words: <span id={id} hidden>{own}</span> };
}
