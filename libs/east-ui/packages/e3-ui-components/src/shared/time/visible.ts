/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a timeline scrolled sideways under its sticky first column shows of its
 * time: the span a view draws, for a builder that draws only what is in view.
 * The Calendar's timeline and the Allocation's panel that holds (#2092) both
 * read it. Pure: no React, no DOM.
 *
 * @packageDocumentation
 */

/**
 * The span of time in view beside a timeline's sticky first column.
 *
 * @param from - Where the timeline's time starts
 * @param left - The scroll's left offset, px
 * @param width - The view's width, px, the first column in it
 * @param gutter - The sticky first column's width, px
 * @param msPerPixel - How much time a pixel is
 * @returns The span shown, `[from, to)`; at least a pixel of it, whatever the view's width
 */
export function visibleSpan(from: Date, left: number, width: number, gutter: number, msPerPixel: number): { readonly from: Date; readonly to: Date } {
    const start = new Date(from.getTime() + left * msPerPixel);
    return { from: start, to: new Date(start.getTime() + Math.max(1, width - gutter) * msPerPixel) };
}
