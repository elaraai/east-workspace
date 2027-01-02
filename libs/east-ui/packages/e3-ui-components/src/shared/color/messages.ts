/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What Colour by says of its own, in its control, its menu and its legend, in
 * every builder: the app's words are its colourings' labels and its values'.
 *
 * @packageDocumentation
 */

import type { ITEM_COLORS } from "@elaraai/e3-ui/internal";
import { OTHERS, type ItemColorChoice } from "./colors.js";

/** Each of the six colours, as its button in the menu is named. */
const COLOR_WORDS: Readonly<Record<typeof ITEM_COLORS[number], string>> = {
    purple: "Purple", orange: "Orange", teal: "Teal", yellow: "Yellow", pink: "Pink", blue: "Blue",
};

/** The words (see the module docs). */
export const colorWords = {
    /** The control's own words, its menu's title and its list's name. */
    colorBy: "Colour by",
    /** The control's name, by the colouring that is on. */
    control: (label: string | undefined): string => `Colour by: ${label ?? "none"}`,
    /** What the control's tooltip says. */
    controlTip: (label: string | undefined): string => (label === undefined ? "Colour by" : `Colour by ${label}`),
    /** The choice of no colouring. */
    none: "None",
    /** Drops the person's own choices. */
    reset: "Reset colours",
    done: "Done",
    /** One the person may give a value. */
    choice: (choice: ItemColorChoice): string => (choice === OTHERS ? "Others" : COLOR_WORDS[choice]),
    /** A value's button, which opens the colours it may take. */
    colorOf: (value: string): string => `Colour of ${value}`,
    /** A range's two ends. */
    from: "From",
    to: "To",
    /** Why a typed end is not taken. */
    notNumber: "Not a number",
    fromUnderTo: "From is less than To",
    aroundMiddle: (middle: string): string => `The steps run around ${middle}: From is at most that, and To at least`,
    /** A value that is a text with nothing in it: the conflicts' own word for one. */
    empty: "Empty",
    /** What the legend is called. */
    legend: (label: string): string => `Coloured by ${label}`,
    /** What the legend says where it has no entry. */
    noValues: "No values",
    failed: "Could not read the colours",
    retry: "Retry",
    zoomIn: "Zoom in for the colours",
} as const;
