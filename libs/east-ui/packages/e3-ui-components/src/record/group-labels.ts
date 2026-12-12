/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Where a column group's label stands over the Record's grid
 * (east-workspace#1915, B1-6): centred over the part of its group in view and
 * clear of the columns the grid holds at its ends, and not drawn where that
 * part is narrower than its words — never cut. Its box is that part, less the
 * group's inset at each end: never wider, so its hover, its title and its
 * press reach no column of its neighbours'. The rule is pure
 * ({@link groupLabelPlace}, {@link clearView}); the hook
 * ({@link useGroupLabels}) measures the labels as the page lays them out and
 * places them again as the grid scrolls sideways, as its frame's width moves
 * and as a label's words do.
 *
 * @packageDocumentation
 */

import { useLayoutEffect, type RefObject } from "react";
import type { SheetHostLayout } from "../sheet/index.js";

/** A span of the frame's view, px from its left edge. */
export interface ViewSpan {
    from: number;
    to: number;
}

/** Where a group's label stands ({@link groupLabelPlace}). */
export interface GroupLabelPlace {
    /** Not drawn: the part of its group in view is narrower than its words. */
    dropped: boolean;
    /** From its segment's middle to the middle of the part in view, px: what centres it over that part. `0` while it is not drawn. */
    shift: number;
    /**
     * The width of the part of its segment in view and clear of the held columns, px, a whole number: its box is that
     * part less the group's inset at each end. `undefined` where that part is its whole segment, where it is not drawn,
     * and where it was never measured: its box is its segment's.
     */
    part: number | undefined;
}

/** Half a pixel: what a measured width may be off by on a fractional device pixel ratio. */
const SLACK = 0.5;

/**
 * Where a group's label stands (B1-6): over the part of its segment that is in view and clear of the held columns, at
 * that part's middle, as wide as that part — and not drawn where the part, less the group's inset at each end, is
 * narrower than the label's words. A label never measured — a page that lays nothing out — is drawn where it is.
 *
 * @param segment - The label's segment of the group row, in the frame's view
 * @param words - The width of the label's words, px
 * @param clear - The part of the view a label may stand in; `undefined` for a segment that stands whole in view — one held with its columns
 * @param inset - The group's inset at each end, px
 * @returns Whether it is drawn, how far from its segment's middle, and how wide the part it stands over
 */
export function groupLabelPlace(segment: ViewSpan, words: number, clear: ViewSpan | undefined, inset: number): GroupLabelPlace {
    if (words <= 0) return { dropped: false, shift: 0, part: undefined };
    const from = clear === undefined ? segment.from : Math.max(segment.from, clear.from);
    const to = clear === undefined ? segment.to : Math.min(segment.to, clear.to);
    if (words > to - from - inset * 2 + SLACK) return { dropped: true, shift: 0, part: undefined };
    const whole = from === segment.from && to === segment.to;
    return { dropped: false, shift: Math.round((from + to) / 2 - (segment.from + segment.to) / 2), part: whole ? undefined : Math.floor(to - from) };
}

/**
 * The part of the frame's view a label of a group that scrolls may stand in: past the columns held at the start — the
 * select column with them — and short of those held at the end; on a phone's frame, past its pinned column. With
 * nothing held at the start the whole view from its left edge, as the group row scrolls today.
 *
 * @param layout - How the grid lays its rows and header out
 * @param width - The frame's width, px
 * @returns The span
 */
export function clearView(layout: SheetHostLayout, width: number): ViewSpan {
    if (layout.phone) return { from: layout.pinPx, to: width };
    const held = layout.held;
    return { from: held !== undefined && held.start > 0 ? held.startPx : 0, to: width - (held?.endPx ?? 0) };
}

/**
 * Places each label of the group row (B1-6): before the page paints, and again as the grid scrolls sideways, as its
 * frame's width moves and as a label's words change width — a font landing, a fold's chevron. It writes each label's
 * `data-dropped` and, off a phone's frame — where the page itself holds a label over its columns in view — its
 * `--record-group-shift` and `--record-group-part`, the recipe's geometry: where it stands, and how wide the part of its
 * group it stands over; every label is read before any is written, one layout a pass. A
 * label's words are its one child, and its segment its parent.
 *
 * @param row - The group row's element
 * @param frame - The element the grid scrolls in; `null` until the rows are laid out, when each label is fitted to its whole segment
 * @param layout - How the grid lays its rows and header out
 * @param segments - The group row's segments: the labels are placed again as they are made again
 */
export function useGroupLabels(row: RefObject<HTMLElement | null>, frame: HTMLElement | null, layout: SheetHostLayout, segments: unknown): void {
    useLayoutEffect(() => {
        const labels = row.current === null ? [] : [...row.current.querySelectorAll<HTMLElement>("[data-slot=groupLabel]")];
        const first = labels[0]?.parentElement;
        if (first === null || first === undefined) return undefined;
        // The group's inset is the recipe's: read from the page, never held here.
        const inset = Number.parseFloat(getComputedStyle(first).paddingInlineStart) || 0;
        const place = () => {
            const origin = frame === null ? 0 : frame.getBoundingClientRect().left + frame.clientLeft;
            const clear = frame === null ? undefined : clearView(layout, frame.clientWidth);
            const places = labels.map((label) => {
                const segment = label.parentElement;
                if (segment === null) return undefined;
                const box = segment.getBoundingClientRect();
                const words = label.firstElementChild instanceof HTMLElement ? label.firstElementChild.offsetWidth : 0;
                // A segment held with its columns, and a phone's pinned one, stands whole in view.
                const whole = segment.hasAttribute("data-held") || segment.hasAttribute("data-pinned");
                return groupLabelPlace({ from: box.left - origin, to: box.right - origin }, words, whole ? undefined : clear, inset);
            });
            labels.forEach((label, i) => {
                const at = places[i];
                if (at === undefined) return;
                label.toggleAttribute("data-dropped", at.dropped);
                if (layout.phone || at.shift === 0) label.style.removeProperty("--record-group-shift");
                else label.style.setProperty("--record-group-shift", `${at.shift}px`);
                if (layout.phone || at.part === undefined) label.style.removeProperty("--record-group-part");
                else label.style.setProperty("--record-group-part", `${at.part}px`);
            });
        };
        let pending = 0;
        const again = () => { pending = 0; place(); };
        const ask = () => { if (pending === 0) pending = requestAnimationFrame(again); };
        // The frame scrolls both ways: only a sideways scroll moves a label.
        let scrolled = frame?.scrollLeft ?? 0;
        const onScroll = () => {
            if (frame === null || frame.scrollLeft === scrolled) return;
            scrolled = frame.scrollLeft;
            ask();
        };
        place();
        frame?.addEventListener("scroll", onScroll, { passive: true });
        const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(ask);
        if (observer !== undefined) {
            if (frame !== null) observer.observe(frame);
            for (const label of labels) if (label.firstElementChild !== null) observer.observe(label.firstElementChild);
        }
        return () => {
            frame?.removeEventListener("scroll", onScroll);
            observer?.disconnect();
            if (pending !== 0) cancelAnimationFrame(pending);
        };
    }, [row, frame, layout, segments]);
}
