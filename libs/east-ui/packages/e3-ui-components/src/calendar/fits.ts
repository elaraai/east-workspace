/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Which of an event block's parts fit its box, whatever draws it: a block of a
 * day's or a resource's column, tall or one row, a bar of the timeline, a
 * month's chip. A part with no room is left out whole; the title alone is cut
 * short, and an event's source's tag (east-workspace#2079).
 *
 * An event a load wrote keeps its title before anything else: as it narrows
 * its time goes first, which its place says already, then its tag, and its
 * title last. A tall event's tag stands on its time's line, over the title; an
 * event of one row's after its title, which it leaves room to be read.
 *
 * Whether the tag fits is read of the box alone, never of the words' widths,
 * so a timeline's bar guesses it right before its words are measured.
 *
 * An event whose colour is a swatch (east-workspace#2172) has it lead its
 * icon's line, in a slot of any width: the swatch is never left out — one with
 * no room for it inside its padding has it in its middle — and what shares its
 * line has that much less of it. A tall event's title keeps its
 * width, on a line of its own.
 *
 * @packageDocumentation
 */

/** Which of an event block's parts fit its box: its title, its source's tag, its icon, its time and its resource lines, its title wrapping, one line. */
export interface EventFits {
    readonly title: boolean;
    readonly tag: boolean;
    readonly time: boolean;
    readonly resource: boolean;
    readonly icon: boolean;
    readonly wrap: boolean;
    readonly compact: boolean;
}
/** The widths of an event block's lines, px. */
export interface EventLines {
    readonly time: number;
    readonly title: number;
    readonly resource: number;
}
/** The widths of an event block's lines before they are measured: a time or a resource line fits nowhere. */
export const UNMEASURED: EventLines = { time: Infinity, title: 0, resource: Infinity };

/** The room its kind's icon and its overlap's mark take of a line, px: 9 each, and the 5 beside each. */
const ICONS = 28;
/** The room a colour's swatch takes of its line, px: the `itemColor` recipe's 9, and the 5 after it. */
const SWATCH = 14;
/** The least a source's tag is drawn at, px: its first letters and an ellipsis (the `sourceTag` recipe's). */
const TAG = 28;
/** The room a tag takes beside a line's words, px: its least, and the 5 before it. */
const TAG_ROOM = TAG + 5;
/** The least a tag leaves the title of an event of one row, px, both its icons drawn: seven letters or so, and ten with no overlap's mark. */
const TITLE_ROOM = 48;
/** The height a tall event takes, px: its padding, its icon's line and its title's. Under it, it is one row. */
const TALL = 36;
/** A tall event's with a tag on its icon's line, which stands taller than the icon. */
const TALL_TAGGED = 41;

/**
 * Which of an event block's parts fit its box (see the module docs): from its inner width — its padding box's less its
 * padding — its height, and its lines' widths.
 *
 * @param width - Its inner width, px
 * @param height - Its padding box's height, px
 * @param chip - Whether it is a month's chip
 * @param along - Which way its view runs
 * @param tagged - Whether a load wrote it, and it has a tag
 * @param lines - Its time, title and resource lines' widths, px
 * @param swatched - Whether its colour is a swatch, leading its icon's line
 * @returns What fits
 */
export function fitsIn(width: number, height: number, chip: boolean, along: "x" | "y", tagged: boolean, lines: EventLines, swatched = false): EventFits {
    const inline = chip || along === "x" || height < (tagged ? TALL_TAGGED : TALL);
    // Its icon's line, past its swatch: a tall event's first line, and all of one row.
    const line = width - (swatched ? SWATCH : 0);
    const title = (inline ? line >= 26 : width >= 46) && height >= (chip ? 18 : 22);
    const tag = tagged && title && line >= (inline ? ICONS + TITLE_ROOM + TAG_ROOM : ICONS + TAG);
    return { title, tag, icon: line >= (inline ? 46 : 16) && height >= 16, wrap: !inline && width >= 110 && height >= 84, compact: inline,
        time: height >= (inline ? 18 : 38) && lines.time + (inline ? lines.title + 38 : 0) <= line - (inline ? 0 : ICONS) - (tag ? TAG_ROOM : 0),
        resource: !inline && height >= 64 && width >= 80 && lines.resource <= width };
}

/** Whether two fits are the same. */
export function sameFits(a: EventFits, b: EventFits): boolean {
    return a.title === b.title && a.tag === b.tag && a.time === b.time && a.resource === b.resource && a.icon === b.icon && a.wrap === b.wrap && a.compact === b.compact;
}
