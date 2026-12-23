/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A tile's content's own size on the canvas (#1962, L2): how its height and
 * its width are read, for a size that is `content`.
 *
 * A tile's content height is measured at the width the tile is laid out at,
 * and read from its frame with the height it is drawn at let go for the read
 * ({@link contentHeight}): a frame stands at the height its box gives it, so
 * read as it stands it would say the box's height, never what the content
 * alone takes. Its content width is read the same way, its width let go
 * ({@link contentWidth}).
 *
 * The page's room — the height its frame or its host gives it — is read with
 * the page itself let go ({@link pageLetGo}), and every box that scrolls the
 * page is left where it stood.
 *
 * @packageDocumentation
 */

/**
 * Marks a cell or frame whose height is its content's (`content`), so host
 * recipes can bound scrollable content (decks, tables, lists) whose height is
 * their content's, while releasing the bound as soon as a height is set or
 * dragged.
 */
export const AUTO_HEIGHT = "data-auto-height";

/**
 * The height a tile's frame takes from its content alone.
 *
 * @param frame - The tile's frame: the element that takes the tile's height
 * @returns Its content's own height, in layout px
 *
 * @remarks
 * The frame's height and its least height are let go — and {@link AUTO_HEIGHT}
 * is applied, so bounded content measures at its true `content` height — for
 * one read, then every style and attribute is restored before the page paints:
 * nothing is drawn at the height read.
 */
export function contentHeight(frame: HTMLElement): number {
    const { height, minHeight } = frame.style;
    const auto = frame.hasAttribute(AUTO_HEIGHT);
    frame.style.height = "auto";
    frame.style.minHeight = "0";
    frame.setAttribute(AUTO_HEIGHT, "");
    const own = frame.offsetHeight;
    frame.style.height = height;
    frame.style.minHeight = minHeight;
    if (!auto) frame.removeAttribute(AUTO_HEIGHT);
    return own;
}

/**
 * The width a tile's frame takes from its content alone — the twin of
 * {@link contentHeight}.
 *
 * @param frame - The tile's frame: the element that takes the tile's width
 * @returns Its content's own width, in layout px
 *
 * @remarks
 * The frame's width and its least width are let go — it is laid out at the
 * width its content asks for (`max-content`) — for one read, then restored
 * before the page paints.
 */
export function contentWidth(frame: HTMLElement): number {
    const { width, minWidth } = frame.style;
    frame.style.width = "max-content";
    frame.style.minWidth = "0";
    const own = frame.offsetWidth;
    frame.style.width = width;
    frame.style.minWidth = minWidth;
    return own;
}

/**
 * Reads a page's room with the page let go: the page out of the layout for the
 * read, and every box that scrolls it — ancestors over the page and scrolled
 * viewports inside its tiles (#1986) — left where it stood.
 *
 * @typeParam T - What the read returns
 * @param page - The page's box: what is let go for the read
 * @param read - Reads the room, the page let go
 * @returns What `read` returned
 *
 * @remarks
 * With the page let go (`display: none`), any ancestor scroller whose content
 * is the page alone snaps to `0`, and any scrolled descendant inside the page
 * (virtualized tables, decks, lists) loses its scroll offset too. Each box
 * scrolled from its start is put back where it stood once the page is drawn
 * again, before the page paints.
 */
export function pageLetGo<T>(page: HTMLElement, read: () => T): T {
    // A box at its start has no place to lose.
    const stood: (readonly [HTMLElement, number, number])[] = [];
    for (let el = page.parentElement; el !== null; el = el.parentElement) {
        if (el.scrollTop !== 0 || el.scrollLeft !== 0) stood.push([el, el.scrollTop, el.scrollLeft]);
    }
    const descendants = page.getElementsByTagName("*");
    for (let i = 0; i < descendants.length; i++) {
        const el = descendants[i];
        if (el instanceof HTMLElement && (el.scrollTop !== 0 || el.scrollLeft !== 0)) {
            stood.push([el, el.scrollTop, el.scrollLeft]);
        }
    }
    const display = page.style.display;
    page.style.display = "none";
    const room = read();
    page.style.display = display;
    for (const [el, top, left] of stood) {
        if (el.scrollTop !== top) el.scrollTop = top;
        if (el.scrollLeft !== left) el.scrollLeft = left;
    }
    return room;
}
