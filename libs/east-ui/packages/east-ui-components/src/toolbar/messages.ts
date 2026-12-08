/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The shared toolbar's own words (east-workspace#1844): the name of the menu
 * the app's items gather in where a row cannot hold them. What an item says
 * is its app's.
 *
 * @packageDocumentation
 */

/** The shared toolbar's words. */
export interface ToolbarMessages {
    /** The menu the app's items gather in, its button's name and its view's heading on a phone — `More`. */
    more: () => string;
}

/** The shared toolbar's words, in English. */
export const toolbarMessages: ToolbarMessages = {
    more: () => "More",
};
