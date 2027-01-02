/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a record's handle says of a write that nobody refused: the `message` of its `mutate.error`, which a page shows
 * beside the button it was pressed on. An editing session, and a popover, word it themselves.
 *
 * @packageDocumentation
 */
import { NOT_SAVED, editingMessages, type NotSavedWhy } from "@elaraai/east-ui-components/internal";

/** The English table. */
export const recordMessages = {
    /** No answer for ten seconds, and the page goes on asking. */
    noAnswer: (): string => editingMessages.bannerNoAnswer(),
    /** It is not in, and never will be: why. */
    notSaved: ({ why }: { why: NotSavedWhy }): string => `Not saved. ${NOT_SAVED[why]}`.trim(),
    /** The record has forgotten too much to say whether it is in. */
    notKnown: (): string => "Not known whether this was saved. Look at the record, and press again only if it isn't there.",
};
