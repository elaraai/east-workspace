/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Shared row-virtualization frame for the grow-to-content data collections
 * (Matrix / Board / Roster / Plan). Table / Library keep
 * their own bespoke virtualizers; every other collection routes its body rows
 * through this one helper so they all bound, scroll and virtualize identically
 * (#320).
 *
 * Three modes, chosen by whether a definite `height` / `maxHeight` (or
 * `fillParent`) is set, and by how many rows there are:
 *
 * - **Unbounded** (none set) — the historical grow-to-content behaviour:
 *   the header and every row render in normal flow, no scroll container, no
 *   virtualization, so content-sized examples and snapshots are unchanged. A
 *   collection that asks for the range (`onRangeChange` — a paged source's
 *   demand) still gets it: the frame WATCHES its nearest scrolling ancestor
 *   and reports which of its rows are on screen, while mounting every one.
 * - **Unbounded at scale** (none set, and at least `virtualizeUnboundedAt`
 *   rows — #812) — still grow-to-content with no scroll container of its own:
 *   the frame is as tall as all of its rows. But only the rows its nearest
 *   SCROLLING ANCESTOR shows are mounted — the window's, when no ancestor
 *   scrolls — so a ten-thousand-row canvas dropped into a page mounts a
 *   screenful, not ten thousand rows.
 * - **Bounded** — the frame becomes the virtualizer's scroll element at the
 *   parsed height / maxHeight (reserved-gutter scrollbar via
 *   {@link virtualScrollbarCss}); the header pins (`position: sticky`, opaque
 *   `bg.surface` so rows never paint through it) and only the visible rows
 *   (+ overscan) are mounted, positioned by `translateY` — a frame with
 *   sections by `top` (below). Its view is its scrollport
 *   ({@link observeScrollport}): a horizontal scrollbar the rows run under is
 *   no view, so a row a request brings in ends above it.
 *
 * A bounded frame holds rows of any height. A browser lays no element out past
 * a height of its own — in Chrome, 1,048,576 rows of 32px — so past
 * `MAX_EXTENT_PX` the rows' box is no taller, and each row is drawn a shift
 * above where it stands among them (`scroll-extent.ts`). Every offset the
 * frame and its virtualizer go by — the window, the range, an anchor, a
 * request — is the ROWS' own: what the element is scrolled to, and the shift.
 * Where the two are to be moved together, the rows are drawn at the new shift
 * and the element scrolled by as much before the page paints, so no row moves
 * on screen. Rows within that height have no shift.
 *
 * The bounded virtualizer's window is measured from the scroll element's
 * origin, but the rows start BELOW the in-flow sticky header — `scrollMargin`
 * (the items container's `offsetTop`) corrects the window so the visible range
 * is not offset by the header height, and `scrollPaddingStart` (the same
 * height) says the pinned header covers the top of the viewport, so a row
 * brought into view at its start — or `auto` going up — lands under the
 * header, not behind it (#819). The header is WATCHED, not measured
 * once: a focus bar mounting, a toolbar wrapping or a web font landing moves
 * the rows, and the margin follows (#812). An unbounded frame that watches its
 * ancestor needs no margin at all: it reads the ancestor's scroll position FROM
 * ITS OWN ROWS — how far the viewport's top sits below the rows' top, sampled
 * live on every scroll — so nothing above the rows (page content, the frame's
 * own header) can skew the window.
 *
 * Rows are keyed by INDEX unless the collection passes `getItemKey`. A
 * collection whose rows move — a collapse above them, a focus, a paged window
 * landing — should pass it, so that a row keeps its component instance (its
 * memo, its local state), its DOM element and its measured height wherever it
 * moves. Measured rows carry `data-slot="virtualRow"` so a host recipe can
 * style the wrappers (a transform transition), and are sized to whole device
 * pixels ({@link devicePixels}) so every row sits on the pixel grid — by the
 * height the layout gives them, never the box an ancestor's transform draws
 * (`row-height.ts`): a frame mounted in a popover on its way in places its
 * rows as it will once the popover is in. A row a
 * hidden ancestor takes out of the layout — a closed tab's panel, a collapsed
 * pane — keeps the size it last had ({@link sizeWhileHidden}): shown again,
 * the rows and the scroll are where they were (#1389).
 *
 * TanStack memoizes its measurements on the row count and a few layout options
 * — never on the heights it was given (see `sizeVersion`). A fixed-height
 * collection that knows its heights passes them as `sizes`, and the frame
 * re-measures whenever one changes at a constant count; a render that changes
 * no height (a selection, a hover) re-measures nothing.
 *
 * A keyed frame whose rows are positioned — bounded, or unbounded at scale —
 * and that says which rows may anchor (`anchorable`) ANCHORS its scroll
 * (#878): the row at the top of its view stays where it is on screen when rows
 * above it change height or count (a paged window landing above them at a
 * height its estimate missed, a row above growing). After every commit the
 * frame takes its anchor — the first anchorable item that starts inside the
 * view, else one covering the view — and a render that finds the anchor
 * moved, with nothing scrolled since, moves the virtualizer's offset by the
 * same amount (the rows drawn are the ones that will show) and the scroll
 * position follows before paint, with what the virtualizer corrects in that
 * commit — a row it mounts above the view, measured off its estimate (a stuck
 * head's row, #1568). A collection that draws rows not read as one
 * item, a run however many (`runs`, the Calendar's paged places, #1424),
 * anchors on the row inside a run at the view's top — by the key that row
 * takes once read — and finds it again wherever it then is: its own line, or
 * a run that holds it, so a window landing in the run keeps that row where it
 * was. A scroll not yet reported — a programmatic
 * one — wins. A frame told to stay on its start (`startStays`: a sheet's) does
 * so at the rows' very start — nothing scrolled past, the anchor the first row
 * — where rows landing above the anchor are shown: a row put back first, or
 * added there, never lands under the pinned header (found by hand, 13 Nov
 * 2026: a sheet's first row, removed here and taken back as another write left
 * it, came back above the anchor the frame had taken there). Any other frame
 * keeps its anchor there as anywhere: a block of rows shown again above it — a
 * Plan's hidden series — leaves the view on what it showed. The anchor is kept in the rows' own coordinates, net of the
 * scroll margin: the pinned header being measured, or growing, is no row
 * moving, and moves nothing (#944). An offset past where the view can go —
 * rows moved from below the view to above it leave the content no taller —
 * stops at the scroll's end, and the rows are drawn again there before paint
 * (#1213). Rows in flow (the unbounded frame below scale) are the browser's
 * to anchor; rows the frame anchors are never the browser's too
 * (`overflow-anchor: none` on its scroll element, or at scale on its root):
 * the browser anchors on the focused element first, and a window landing that
 * moves it — a run not read that a click focused, its rows replacing it —
 * moved the view by itself (#1398).
 *
 * A keyed frame's scroll request (`scrollToIndex`) brings in its ROW, never
 * whichever row holds its index a frame later (#885). TanStack reconciles a
 * `scrollToIndex` by index for a few frames, so a paged window landing above
 * the row in that time handed the scroll to a row a window's worth above it.
 * The frame scrolls to the offset the request's alignment gives the row and
 * follows the row itself, by key: after every commit until the row has mounted
 * where its alignment puts it, a row that has moved — measured at a height its
 * estimate missed, rows above it changed — is scrolled to again. The view
 * moving while the row does not, the viewer's scroll, ends it. Every scroll
 * the frame asks of its virtualizer — a request, its follow, an anchor brought
 * back — is reported to it at once, read back live through its own offset
 * callback as the scroll's event would report it (#1398): what it measures
 * before that event arrives moves the view from where it is, never back to
 * where it was, nor does a correction it held back at the scroll's end; and
 * the range it reports says where it is. A request and an anchor brought back
 * are served in the commit that asks for them, before paint (#1398, CL10):
 * the rows they bring into view are drawn before the page paints, never a
 * frame of the old offset with no rows where the view went.
 *
 * Only a bounded frame pins its header. An unbounded frame's header sits in
 * flow above its rows and scrolls with the page: a collection that scrolls
 * sideways inside its own box (`overflow-x` in `rootCss`) is a scroll
 * container, and CSS pins a sticky header against the nearest one, never
 * against the page (#856). What moves the rows in each mode — the element
 * they scroll sideways in, and what scrolls them vertically — is reported
 * through `onViewport`. A bounded frame can also pin a strip under its header
 * (`sticky`), drawn from the row at the top of the view and over the rows,
 * taking no height of its own (#823).
 *
 * A bounded frame of measured rows can stick the first rows of each of its
 * sections (`sections`, #1568): a group's band and the rows heading it stick
 * under the header, each under the one before, while the section's other rows
 * scroll under them, and the next section's start pushes them out together.
 * CSS holds them there — each head row sticks in a rail of its own, from its
 * place to where the push-out leaves it — so a scroll draws nothing again, and
 * the head of the section the view is in stays mounted however far into the
 * section the view goes. A head row that yields sticks only while the whole
 * head fits in half the view; past that, the head's other rows stick while
 * they fit there. That is decided as the view comes into the section: inside
 * it, past its start, a change to the head holds what sticks (#1684) — a row
 * that stuck sticks still, one that went by with the section's rows stays by,
 * and a row the head gains sticks, so a lane opened under a stuck head shows
 * its rows under it and none of the others' — while the stuck head fits in
 * the view. A row brought into view at its start lands under a stuck
 * head, as it lands under the header, and so does an element of a row that the
 * focus or a scroll into view brings in: each place names how much of the
 * view's top covers its row — the header and the rows stuck over it, or above
 * a stuck row — as `--virtual-cover`, which its elements keep clear as their
 * scroll margin. The keyboard never lands under a stuck head (WCAG 2.4.11), and
 * a stuck row, its margin its own offset, scrolls nowhere as it takes the
 * focus. The host's recipe paints a stuck row (`[data-virtual-stuck] >
 * [data-index]`), opaque as its header is. In such a frame each row is two
 * boxes — its place, which the frame moves, and the row itself, the one
 * measured (`data-index`) — so a row that comes to head a section, or ceases
 * to, keeps its element. The place is a `top`, never a transform: a browser
 * sticks a row where layout puts it, before any transform of its place, so a
 * translated place moved each stuck row down by its place a second time. Each
 * place is a stacking context of its own, as a translated one is, so nothing a
 * row scrolling under the stuck head raises paints over it. A frame that
 * anchors its scroll keeps a stuck head's first row where it showed once it
 * heads no section, where the row it anchored on went with the section's rows:
 * a band folding them away under the view stays at the view's top, the focus
 * on it.
 *
 * A row taller than the view — a paged collection's unloaded run — draws only
 * the part of itself the view shows, and follows the view itself: the frame
 * draws again only as its mounted range moves, so it hands its rows what
 * scrolls them and how much of the view a pinned header covers
 * (`useRowsScroll`, `rows-scroll.ts`, #1398). A row the frame positions is
 * told where (`useRowTop`), and reads its part in view from the scroll offset
 * as it renders, so a commit that moves it draws it there in that commit.
 *
 * A paged reader fetches on intent (#1398, CL6): the range report says the
 * scroll is at rest once it has held still {@link INTENT_DWELL_MS} or slowed
 * below a viewport per {@link INTENT_SLOW_MS}, so a fling past an unloaded run
 * asks for the window it slows over before the gesture ends.
 *
 * A scroll draws again only the rows it brings into view (#1398, CL9): a row
 * is drawn again only when its index or `renderRow` moves, so a collection
 * that keeps `renderRow` the same function while its data holds pays for a
 * scroll only in the rows coming into view. Which row shows at the top of the
 * view is read by the row that needs it (`useRowsTop`), never handed to every
 * row. The frame itself is drawn again as a scroll begins, as its intent is
 * read and as it comes to rest — a wheel step, three times over: a row's box
 * is its own part, drawn again only as its index, its place or `renderRow`
 * moves, so those draw none of the rows that hold. (A sectioned frame's rows
 * are placed from its stuck heads, worked out each time it is drawn.)
 */

import {
    memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState,
    type CSSProperties, type HTMLAttributes, type MutableRefObject, type ReactNode, type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { Box } from "@chakra-ui/react";
import {
    debounce, defaultRangeExtractor, elementScroll, observeElementOffset, useVirtualizer, useWindowVirtualizer,
    type Range as VirtualRange, type VirtualItem, type Virtualizer,
} from "@tanstack/react-virtual";
import { parseCssSize } from "../style/parse-size.js";
import { virtualScrollbarCss } from "../style/scrollbar.js";
import { rowLayoutHeight } from "./row-height.js";
import { RowTopContext, RowsScrollContext, createRowsScroll } from "./rows-scroll.js";
import { ScrollExtent } from "./scroll-extent.js";

/**
 * How many rows an unbounded frame holds before it virtualizes against its
 * scrolling ancestor (`virtualizeUnboundedAt` — #812, #856): one threshold for
 * every collection that asks for it. Below it every row renders, so
 * content-sized examples and captures keep their full render.
 */
export const VIRTUALIZE_UNBOUNDED_AT = 400;

/**
 * Fetch on intent (#1398, CL6): a paged reader gates its demand on the scroll
 * being at rest (`onRangeChange`'s `isScrolling`), and the frame says it rests
 * sooner than its virtualizer does — once the view has held still this long, a
 * scrollbar drag's pause among them, or once the scroll has slowed below a
 * viewport's height per {@link INTENT_SLOW_MS} — so a fling past an unloaded
 * run asks for the window it slows over before the gesture ends.
 */
export const INTENT_DWELL_MS = 100;

/** The span a scroll's speed is read over, and in which it counts as slowing below a viewport's travel (CL6). */
export const INTENT_SLOW_MS = 200;

/**
 * A scroll's speed, from its offsets in time (#1398, CL6): whether it has
 * slowed below a viewport's height per {@link INTENT_SLOW_MS}, read over the
 * last {@link INTENT_SLOW_MS} of it. Its speed is how far it travelled there,
 * every step of it, never where it ended: a view sent far and straight back —
 * a jump to a sought row, then a scroll back to the top — is on its way, not
 * slow. A gesture's first offset says nothing of its speed: it is not slow
 * until a second is in.
 *
 * @internal Exported for its test.
 */
export class ScrollIntent {
    private readonly samples: { t: number; y: number }[] = [];

    /**
     * Take the scroll's offset at a moment.
     *
     * @param t - The moment, ms
     * @param y - The offset, px
     * @param viewport - The viewport's height, px
     * @returns Whether the scroll is slow: it travelled less than a viewport over the last {@link INTENT_SLOW_MS}, at its rate
     */
    sample(t: number, y: number, viewport: number): boolean {
        this.samples.push({ t, y });
        while (this.samples.length > 2 && t - this.samples[0]!.t > INTENT_SLOW_MS) this.samples.shift();
        if (this.samples.length < 2) return false;
        let travelled = 0;
        for (let i = 1; i < this.samples.length; i++) travelled += Math.abs(this.samples[i]!.y - this.samples[i - 1]!.y);
        return (travelled / Math.max(1, t - this.samples[0]!.t)) * INTENT_SLOW_MS < viewport;
    }

    /** The scroll came to rest: the next gesture is read afresh. */
    reset(): void {
        this.samples.length = 0;
    }
}

/**
 * A frame's scroll intent (#1398, CL6): read in its offset observer, before
 * the virtualizer takes the offset, so the render a scroll makes already says
 * whether it is at rest as a paged reader reads it — mutable, read as the
 * virtualizer's own `isScrolling` is.
 *
 * @internal
 */
interface ScrollIntentFollow {
    /** Whether the scroll is at rest as a reader reads it: held still {@link INTENT_DWELL_MS}, or slowed. */
    settled: boolean;
    /** What a read asks for — the range reported again, though it has not moved: a dwell, a slowed scroll travelling half a viewport. */
    onRead: () => void;
    /**
     * An offset observer's callback, the scroll's intent read first.
     *
     * @param cb - The virtualizer's callback
     * @param viewport - The viewport's height now
     * @returns The callback to hand the observer
     */
    wrap(cb: (offset: number, isScrolling: boolean) => void, viewport: () => number): (offset: number, isScrolling: boolean) => void;
    /** Drops a dwell still to come. */
    dispose(): void;
}

/** A frame's scroll intent, at rest (CL6). */
function createScrollIntentFollow(): ScrollIntentFollow {
    const speed = new ScrollIntent();
    let dwell: ReturnType<typeof setTimeout> | undefined;
    let readAt: number | undefined;
    const follow: ScrollIntentFollow = {
        settled: true,
        onRead: () => {},
        wrap: (cb, viewport) => (offset, isScrolling) => {
            if (isScrolling) {
                const slow = speed.sample(performance.now(), offset, viewport());
                if (dwell !== undefined) clearTimeout(dwell);
                // Held still: at rest, read where it stopped.
                dwell = setTimeout(() => {
                    dwell = undefined;
                    speed.reset();
                    readAt = undefined;
                    follow.settled = true;
                    follow.onRead();
                }, INTENT_DWELL_MS);
                if (!slow) {
                    readAt = undefined;
                    follow.settled = false;
                } else {
                    // Slowing: read where the view is — and again each half viewport it travels on.
                    follow.settled = true;
                    if (readAt === undefined || Math.abs(offset - readAt) >= viewport() / 2) {
                        readAt = offset;
                        follow.onRead();
                    }
                }
            }
            cb(offset, isScrolling);
        },
        dispose: () => {
            if (dwell !== undefined) clearTimeout(dwell);
            dwell = undefined;
        },
    };
    return follow;
}

/**
 * A row's content, drawn again only when its index or its renderer moves
 * (#1398, CL9): a scroll that keeps a mounted row mounted draws nothing of it
 * again, whatever the frame draws around it.
 */
const RowContent = memo(function RowContent({ index, render }: { index: number; render: (index: number) => ReactNode }) {
    return <>{render(index)}</>;
});

/**
 * Test-only probe of a row's box — lets "the frame drawn again around rows
 * that hold draws none of their boxes" be asserted as the boxes' own renders.
 * `undefined` outside tests.
 */
let rowBoxProbe: ((index: number) => void) | undefined;
/** Install (or clear) the test row box probe. Test use only. */
export function setVirtualRowsBoxProbe(fn: ((index: number) => void) | undefined): void {
    rowBoxProbe = fn;
}

/** What a row's box is drawn from: its index, where it stands among the rows, and its renderer. */
interface RowBoxProps {
    readonly index: number;
    /** Its start in the rows' own coordinates, which its content reads (`useRowTop`). */
    readonly top: number;
    readonly render: (index: number) => ReactNode;
}

/**
 * A fixed-height row's box, in the window's one column: drawn again only when
 * its index, where it stands or its renderer moves. The frame draws itself
 * again as a scroll begins, as its intent is read and as it comes to rest —
 * each wheel step, three times over — around rows that hold, and draws none of
 * their boxes for it.
 */
const FixedRow = memo(function FixedRow({ index, top, render }: RowBoxProps) {
    rowBoxProbe?.(index);
    return (
        <Box data-index={index}>
            <RowTopContext.Provider value={top}><RowContent index={index} render={render} /></RowTopContext.Provider>
        </Box>
    );
});

/**
 * A measured row's box, translated to where it stands — less the rows' shift —
 * and handed to the virtualizer to measure: drawn again as a fixed row's is
 * ({@link FixedRow}).
 */
const MeasuredRow = memo(function MeasuredRow({ index, top, shift, render, measure }: RowBoxProps & {
    /** How far above its place each of the rows is drawn (`scroll-extent.ts`). */
    readonly shift: number;
    readonly measure: (node: Element | null) => void;
}) {
    rowBoxProbe?.(index);
    return (
        <Box data-index={index} data-slot="virtualRow" ref={measure}
            position="absolute" top="0" left="0" width="100%" style={{ transform: `translateY(${top - shift}px)` }}>
            <RowTopContext.Provider value={top}><RowContent index={index} render={render} /></RowTopContext.Provider>
        </Box>
    );
});

/**
 * Where rows a collection draws as one item while they are not read — a run however many (the Calendar's paged
 * places, #1424) — stand: a view resting in a run rests on the row there, by the key that row takes once read, and
 * that row is found again in whatever item then holds it. Both read the run's own pitch.
 */
export interface RowRuns {
    /**
     * The row `offset` px into item `index`, where that item is a run: the key the row takes once read, and the px into it.
     *
     * @param index - The item, by its place among the frame's
     * @param offset - The px into it
     * @returns The row; `undefined` where the item is no run
     */
    readonly rowAt: (index: number, offset: number) => { readonly key: string; readonly offset: number } | undefined;
    /**
     * Where a row a run holds stands now: the run's index, and the px into it.
     *
     * @param at - The row, by its key, and the px into it
     * @returns Its place; `undefined` for a row no run holds
     */
    readonly find: (at: { readonly key: string; readonly offset: number }) => { readonly index: number; readonly offset: number } | undefined;
}

/**
 * A run of a bounded frame's rows whose first rows stick under its header while the run scrolls (#1568): a group's
 * band and the rows heading it, over the group's other rows. It runs from its `start` to its `end`; its head — the
 * `head` rows from its start — sticks, each row under the one before, until the next section's start pushes the head
 * out.
 */
export interface StickySection {
    /** The section's first row. */
    readonly start: number;
    /** The row after its last: the next section's start, or the frame's count. */
    readonly end: number;
    /** How many rows from its start head it. */
    readonly head: number;
    /**
     * Whether a head row, by its index, gives way first: it sticks only while the whole head fits in half the view,
     * and past that scrolls with the section's other rows — decided as the view comes into the section; inside it, a
     * change to the head holds what sticks ({@link StuckHold}, #1684). Omitted, none does.
     */
    readonly yields?: ((index: number) => boolean) | undefined;
}

/**
 * What holds a section's stuck head through a change to it (#1684), while the view is inside the section, past its
 * start: the rows that stuck at the frame's last commit stick still, those that went by with the section's rows stay
 * by, and a row new to the head sticks — a lane opened under a stuck head, its rows under it — while the stuck head fits
 * in the view.
 */
export interface StuckHold {
    /** Whether a head row, by its index, sticks: it stuck at the last commit, or is new to the head. */
    readonly sticks: (index: number) => boolean;
    /** The view's height under the header: a held head taller than it sticks afresh ({@link stuckRows}). */
    readonly room: number;
}

/** How a head row sticks (#1568). */
export interface StuckRow {
    /** How far under the header it sticks: the height of the stuck rows above it. */
    readonly top: number;
    /** Its rail's height: from its place to where the next section's start pushes it out. */
    readonly rail: number;
}

/**
 * The sections a run of rows falls in (#1568), in order.
 *
 * @param sections - The frame's sections, sorted by their start, none overlapping
 * @param from - The run's first row
 * @param to - Its last row
 * @returns Every section holding one of its rows
 */
function sectionsOver(sections: readonly StickySection[], from: number, to: number): readonly StickySection[] {
    // The first section ending past `from`.
    let lo = 0;
    let hi = sections.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (sections[mid]!.end <= from) lo = mid + 1;
        else hi = mid;
    }
    const over: StickySection[] = [];
    for (let i = lo; i < sections.length && sections[i]!.start <= to; i++) over.push(sections[i]!);
    return over;
}

/**
 * Where a section's head rows stick (#1568). Every head row sticks while the whole head fits in `half` the view; past
 * that, the rows that do not yield, in order, while they fit there. Held (`hold`, #1684) — the view inside the section,
 * past its start — the rows the hold names stick instead, while they fit in its room: a change to the head neither
 * unsticks a row that stuck nor sticks one that went by, so a lane toggled under a stuck head shows or hides its own
 * rows alone. Each sticks under the stuck rows above it, in a rail from its place to where the stuck head, whole, meets
 * the section's end — so the next section's start pushes every stuck row out at once.
 *
 * @param section - The section
 * @param size - A row's height, by its index
 * @param place - A row's place, by its index, in the rows' own coordinates
 * @param end - Where the section ends, in the rows' own coordinates
 * @param half - Half the view's height
 * @param hold - What holds the head through a change to it, while the view is inside the section; omitted, the head sticks afresh
 * @returns The rows that stick, by index, and the stuck head's height
 * @internal Exported for its test.
 */
export function stuckRows(section: StickySection, size: (index: number) => number, place: (index: number) => number, end: number, half: number, hold?: StuckHold):
    { readonly rows: ReadonlyMap<number, StuckRow>; readonly height: number } {
    const head: number[] = [];
    for (let i = section.start; i < Math.min(section.start + section.head, section.end); i++) head.push(i);
    const tall = (rows: readonly number[]) => rows.reduce((sum, i) => sum + size(i), 0);
    const held = hold === undefined ? undefined : head.filter((i) => hold.sticks(i));
    let sticking = head;
    if (held !== undefined && hold !== undefined && tall(held) <= hold.room) sticking = held;
    else if (tall(head) > half) {
        sticking = [];
        let total = 0;
        for (const i of head) {
            if (section.yields?.(i) === true) continue;
            if (total + size(i) > half) break;
            total += size(i);
            sticking.push(i);
        }
    }
    const height = sticking.reduce((sum, i) => sum + size(i), 0);
    const rows = new Map<number, StuckRow>();
    let above = 0;
    for (const i of sticking) {
        const h = size(i);
        // Pushed out where the stuck rows below it still fit above the section's end.
        rows.set(i, { top: above, rail: Math.max(h, end - (height - above - h) - place(i)) });
        above += h;
    }
    return { rows, height };
}

/**
 * A sectioned frame's scroll margins (#1568): every element of a row keeps what its place names covering the row
 * (`--virtual-cover`) clear above it, so the focus, or a scroll into view, lands below a stuck head, never under it.
 */
const COVERED_ROWS_CSS = { "& [data-slot=virtualRow] *": { scrollMarginTop: "var(--virtual-cover, 0px)" } } as const;

/** What moves a frame's rows on screen (#856) — see `onViewport`. */
export interface RowsViewport {
    /**
     * The element the rows scroll sideways in, as wide as the view: the
     * scroll element when the frame is bounded, else the frame's root.
     */
    frame: HTMLElement;
    /**
     * What scrolls the rows vertically: the scroll element when the frame is
     * bounded (then the same element as `frame`), else the ancestor — or the
     * window — the frame watches; `null` when it watches none.
     */
    scroller: HTMLElement | Window | null;
}

interface VirtualRowsBaseProps {
    /** Raw `height` size string (parsed here; `"fill"` handled). */
    height: string | undefined;
    /** Raw `maxHeight` size string (parsed here). */
    maxHeight: string | undefined;
    /**
     * Bound the frame as a flex item (`flex: 1 1 auto; min-height: 0`) instead
     * of by its own `height` / `maxHeight`. Used when a host wraps the frame in
     * a sized flex column together with chrome that must stay outside the
     * scroll region (e.g. the review commit bar) — the WRAPPER takes the
     * component's `height` / `maxHeight` and the frame fills the remainder.
     */
    fillParent?: boolean | undefined;
    /** Sticky-top header row; spans the full (min-)width and pins on scroll. */
    header?: ReactNode | undefined;
    /**
     * A strip pinned under a BOUNDED frame's header, over the rows — rendered
     * from the index of the row showing at the top of the view, just under the
     * header, on every render (the Plan's sticky parent, #823: which section
     * or entry the rows in view belong to). It takes no layout height, so the
     * rows sit where they would without it; return `null` for no strip. An
     * unbounded frame's header scrolls with the page (#856), so it has none.
     */
    sticky?: ((topIndex: number) => ReactNode) | undefined;
    /**
     * Sections whose first rows stick under a BOUNDED frame's header (#1568), sorted by their start, none overlapping:
     * a section's head sticks, each row under the one before, while the section's other rows scroll under it, until
     * the next section's start pushes it out ({@link StickySection}). Measured rows only; an unbounded frame's header
     * scrolls with the page (#856), so it has none. Given — even empty — each row is drawn in two boxes, its place and
     * the row itself, the one measured (`data-index`), so a row that comes to head a section keeps its element, and
     * each row's elements scroll into view clear of what covers it. The host's recipe paints a stuck row
     * (`[data-virtual-stuck] > [data-index]`), opaque as its header is.
     */
    sections?: readonly StickySection[] | undefined;
    /** Trailing content after the rows (e.g. a legend); scrolls with the body. */
    footer?: ReactNode | undefined;
    /**
     * Content drawn OVER the rows, in their own coordinates: the frame places
     * it at the rows' top-left, in a box as wide as they are and as tall as all
     * of them (the virtual extent), after them in paint order. It scrolls with
     * the rows natively and renders in the same pass as they do, so geometry
     * computed from the rows' own heights stays registered to them (the Plan's
     * link ribbons, #818). The content positions itself (`position: absolute`)
     * within that box. Omitted, the frame's DOM is unchanged; a collection whose
     * overlay comes and goes passes `null` while it has none, so the rows' box
     * — and every row mounted in it — stays put as the overlay appears.
     *
     * Over fixed rows (`measureRows: false`) it shares their stacking context
     * in every mode, so its z-index sorts with theirs: an element a row raises
     * above the overlay's paints over it (#1258). In a virtual window the box
     * the frame draws it in takes no pointer (`pointer-events` inherits
     * `none`), so the content says what does.
     *
     * It is placed by those coordinates, so a collection that draws one keeps
     * its rows within `MAX_EXTENT_PX` (`scroll-extent.ts`), as a paged
     * canvas's ledger does.
     */
    overlay?: ReactNode | undefined;
    /**
     * Attributes for the element that holds the rows — the ONE element that
     * contains every row in every mode (and the `overlay`), so a collection
     * can make it the rows' container for assistive tech (the Plan's
     * `role="treegrid"`, #819). Omitted, the frame's DOM is unchanged.
     */
    rowsProps?: HTMLAttributes<HTMLDivElement> | undefined;
    /** Receives the element that holds the rows (see `rowsProps`). */
    rowsRef?: MutableRefObject<HTMLElement | null> | undefined;
    /** Total number of body rows. */
    count: number;
    /**
     * A stable identity for row `index` — the row's React key, its wrapper's
     * key and the virtualizer's item key (its size cache). Omit to key rows by
     * index (the historical behaviour). Pass it when rows MOVE — inserted,
     * removed or folded above them, a focus, a window landing — so that a row
     * keeps its component instance, its memo and any local state wherever it
     * lands (#812), and its DOM element — a CSS transition can slide it to its
     * new offset — and its measured height (#843). Keyed by index, the
     * instance and the wrapper at an old index are handed whichever row now
     * sits there, with another row's height. Keys must be unique within the
     * frame.
     */
    getItemKey?: ((index: number) => string | number) | undefined;
    /**
     * Which rows may ANCHOR the scroll (#878) — omitted, the frame does not
     * anchor. In a keyed frame whose rows are positioned (bounded, or at
     * scale), the first row that may, starting inside the view, keeps its
     * place on screen when rows above it change height or count. A placeholder
     * whose edge moves as content lands beside it — a paged source's unloaded
     * band — must not anchor: rows landing below it move its top, and keeping
     * it in place would scroll them out of view.
     */
    anchorable?: ((index: number) => boolean) | undefined;
    /**
     * Whether an anchoring frame stays on its rows' start while it is there (#1599): at the very start — nothing
     * scrolled past, the anchor the first row — a row landing above the anchor is the collection's new first row, and
     * is shown, as a browser's own anchoring leaves the top of a page alone. For a collection whose first row is its
     * start whatever lands there: a sheet's first row put back, or one added there, never lands under the pinned
     * header. Omitted, the anchor keeps its place at the start as anywhere, and a block of rows shown again above it —
     * a Plan's hidden series — leaves the view on what it showed.
     */
    startStays?: boolean | undefined;
    /**
     * Where the rows a collection draws as runs stand ({@link RowRuns}): an anchorable run covering the view's top anchors
     * the frame on the row inside it there, found again in whatever item then holds it — its own line once its window
     * lands, or a run — so the rows landing around it never move it. Omitted, a run anchors as any item does.
     */
    runs?: RowRuns | undefined;
    /**
     * Whether to measure mounted rows (default true). Pass `false` when rows
     * are FIXED-HEIGHT (the given sizes are exact): rows then sit at exact
     * multiples of the fixed height. Fixed-height collections must opt out —
     * under browser zoom, measurement reports device-snapped fractional
     * heights even for a fixed-height box, and the accumulated drift between
     * measured offsets and rendered boxes paints as stray hairline rules and
     * vertically clipped row text (#533).
     */
    measureRows?: boolean | undefined;
    /**
     * Renders body row `index` — a full-width, self-contained row element. A
     * row is drawn again only when its index or this function moves (#1398,
     * CL9): keep it the same function while what the rows show holds, so a
     * scroll draws only the rows it brings into view. A row that says
     * something once, in the first row in view, reads which row that is itself
     * (`useRowsTop`).
     */
    renderRow: (index: number) => ReactNode;
    /** Rows above/below the viewport to keep mounted (default 4). */
    overscan?: number | undefined;
    /**
     * Min-width for the header + row band, so a grid wider than the viewport
     * scrolls horizontally as one unit (the header scrolls with it, pinned
     * only vertically). Omit for width-flexible collections.
     */
    minWidth?: string | undefined;
    /** z-index for the pinned header (default 3 — above the translated rows). */
    headerZIndex?: number | undefined;
    /** Forwarded to a bounded frame's scroll element (e.g. scroll-position
     *  persistence). */
    onScroll?: (() => void) | undefined;
    /**
     * Controlled scroll target: the body row index to bring into view, applied
     * whenever the value CHANGES (the ValueTree's `scrollToRow` idiom). A
     * bounded frame scrolls itself; an unbounded frame that watches its
     * ancestor (at scale, or reporting its range) scrolls the ancestor; an
     * unbounded frame with nothing to watch does not scroll, and ignores it.
     * In a keyed frame the request is the row's at that index when it is
     * applied: rows landing above it as it comes into view leave the scroll on
     * it (#885), and it is served ONCE — the same row named again at another
     * index, under the same `scrollNonce`, scrolls nothing.
     */
    scrollToIndex?: number | undefined;
    /**
     * Bump to apply `scrollToIndex` AGAIN — a control the user can press
     * twice ("show me the first skipped row", then scroll away, then press it
     * again) is a second request, not a no-op, at the same index or, in a
     * keyed frame, for the same row.
     */
    scrollNonce?: number | undefined;
    /**
     * How `scrollToIndex` brings its row into view (default `"center"` — a
     * jump to a sought row). `"auto"` scrolls the least distance that makes the
     * row visible and leaves an already-visible row where it is — what a
     * keyboard-walked selection ring wants.
     */
    scrollAlign?: "auto" | "start" | "center" | "end" | undefined;
    /**
     * Reports the mounted row range whenever it moves — the signal a paged
     * collection needs to shape its demand around the viewport (#577).
     *
     * The range INCLUDES the overscan rows, which is what a prefetching reader
     * wants: they are the rows about to be revealed. `isScrolling` says whether
     * the scroll is still under way as a reader reads it: false once it shows
     * intent (#1398, CL6) — held still {@link INTENT_DWELL_MS}, a scrollbar
     * drag's pause among them, or slowed below a viewport per
     * {@link INTENT_SLOW_MS}, when it is reported again each half viewport it
     * travels on — whatever the virtualizer's own flag still says. A reader
     * gates fetching and eviction on it being false, so neither happens while
     * the view flies past.
     *
     * `center` names the item under the viewport's vertical CENTER and how
     * many pixels into it that center sits — resolved from the LIVE scroll
     * offset at report time, never from render-captured geometry. The range
     * alone cannot say where the scrollbar is inside one huge item (a paged
     * collection's unloaded band): the mounted range does not move while the
     * thumb drags within it, so the scroll-end report — the one an idle-gated
     * reader acts on — must read the offset fresh (#612). `undefined` when no
     * mounted item contains the center (an empty body, or a viewport whose
     * center is above the rows).
     *
     * `shown` names the items the view shows — the mounted ones whose box
     * meets it, under a pinned header — resolved from the live scroll offset at
     * report time, as `center` is. A reader of what is on screen reads it,
     * never the range: beside one huge item the view rests in, the overscan is
     * the rows mounted at the item's edge, which the view does not show — at
     * an unloaded run's edge, the last rows read, however far from the view
     * (#1039). `undefined` when no mounted item meets the view.
     *
     * Fires in every mode. Bounded, the range is the frame's own; unbounded,
     * the frame watches its nearest scrolling ancestor for it — at scale
     * mounting only that range, below scale mounting every row and reporting
     * which of them are on screen (#812).
     */
    onRangeChange?: ((
        range: { startIndex: number; endIndex: number },
        isScrolling: boolean,
        center?: { index: number; withinPx: number },
        shown?: { startIndex: number; endIndex: number },
    ) => void) | undefined;
    /**
     * Bump to force a re-measure. TanStack memoizes its measurements on
     * `[count, paddingStart, scrollMargin, getItemKey, enabled, lanes]` plus the
     * item-size cache — **`estimateSize` is not among them** (verified against
     * `virtual-core@3.13.23`, `dist/esm/index.js:408-440`). So a collection whose
     * row HEIGHTS change while the row COUNT does not — a skeleton band becoming
     * rows, a chart row expanding — leaves stale offsets behind. Changing this
     * value calls `virtualizer.measure()`, which assigns a fresh cache and busts
     * the memo. A collection that passes exact `sizes` needs none of this: the
     * frame compares them itself.
     */
    sizeVersion?: number | undefined;
    /**
     * Receives the bounded-mode scroll element (null when unmounted or
     * unbounded). Its `scrollTop` is the rows' offset only while they stand
     * within `MAX_EXTENT_PX` (`scroll-extent.ts`): a collection that may hold
     * more asks for a row or a place in one (`scrollToIndex`,
     * `restoreAnchor`), and is told of one (`onRangeChange`,
     * `onAnchorChange`).
     */
    scrollElRef?: React.MutableRefObject<HTMLDivElement | null> | undefined;
    /**
     * Receives the frame's {@link RowsViewport} whenever it changes, and
     * `null` once the frame unmounts (#856) — what a collection's width- and
     * scroll-driven chrome follows, live, in every mode. A frame that
     * switches modes (a bound set or cleared, a count crossing
     * `virtualizeUnboundedAt`) changes one or both, and reports the change.
     */
    onViewport?: ((viewport: RowsViewport | null) => void) | undefined;
    /**
     * Where a bounded frame's scroll comes to rest (#813): the first row
     * showing under the header, and how many px of it are scrolled past —
     * reported once a scroll settles, so a collection can persist its place
     * as a ROW (a pixel offset does not survive the rows above it changing —
     * the Table's #143 rule). The frame's first rest, which no scroll chose,
     * is not reported.
     */
    onAnchorChange?: ((anchor: { index: number; offset: number }) => void) | undefined;
    /**
     * Bring an anchor back: row `index` at the top of a bounded frame (just
     * under its header), `offset` px into it. Applied whenever the value
     * changes — a collection sets it once, when it has found the anchor's row.
     */
    restoreAnchor?: { index: number; offset: number } | undefined;
    /** Extra props / styles for the outer element (root recipe styles, width). */
    rootCss?: Record<string, unknown> | undefined;
    /**
     * Attributes for the outer element — a bounded frame's scroll element —
     * a collection names it by, as its tests and its own code find it (the
     * Calendar's timeline, #1398). Omitted, the frame's DOM is unchanged.
     */
    rootProps?: HTMLAttributes<HTMLDivElement> | undefined;
    /**
     * Virtualize an UNBOUNDED frame once it holds at least this many rows
     * (#812): the frame still grows to its content, but only the rows its
     * nearest scrolling ancestor — the window, when none scrolls — shows are
     * mounted. Omit to mount every row of an unbounded frame, however many.
     * A collection passes {@link VIRTUALIZE_UNBOUNDED_AT}.
     */
    virtualizeUnboundedAt?: number | undefined;
    /**
     * How tall an UNBOUNDED frame below scale mounts its rows while its host
     * has not yet said whether it bounds the frame (#1805): the rows' box
     * keeps every row's estimated height (`min-height` and
     * `data-virtual-extent`) so the host measures the whole canvas, while only
     * the rows from the top that fill this height mount (`0` mounts none).
     * Omit to mount every row in flow; ignored once bounded or at scale.
     */
    mountHeight?: number | undefined;
}

/** The frame's props: the rows' heights come EITHER as an estimate per row OR
 *  as the exact list. */
export type VirtualRowsProps = VirtualRowsBaseProps & (
    | {
        /** Estimated pixel height of row `index` (measured precisely once
         *  mounted, unless `measureRows` is false). */
        estimateSize: (index: number) => number;
        sizes?: undefined;
    }
    | {
        estimateSize?: undefined;
        /**
         * The EXACT pixel height of every row, for a fixed-height collection
         * that knows them (`measureRows: false`). The frame re-measures
         * whenever an entry changes at a constant count — a chart expanding,
         * a focus compressing its neighbours, a band becoming rows — so no
         * height change can leave stale offsets, and a render that changes no
         * height (a selection) re-measures nothing. The list is the height
         * SIGNATURE: every fact a height depends on reaches it (#812).
         */
        sizes: readonly number[];
    }
);

/** A frame's virtualizer — over its own scroll element or an ancestor, or
 *  over the window. */
type Rows = Virtualizer<HTMLElement, Element> | Virtualizer<Window, Element>;

/** The scroll behaviour TanStack hands a `scrollToFn`. */
type ScrollBehaviorOption = "auto" | "smooth" | "instant";

/** Where a scroll request aligns its row in the view. */
type ScrollAlign = "auto" | "start" | "center" | "end";

/** How an offset observer tells the virtualizer where its scroll is, and whether it is under way. */
type OffsetReport = (offset: number, isScrolling: boolean) => void;

function isWindow(target: HTMLElement | Window): target is Window {
    return (target as Window).window === target;
}

/**
 * The element whose scrolling moves `el`: the nearest ancestor that scrolls
 * vertically, or the window when none does (the document's own scrollers —
 * `<body>`, `<html>` — ARE the window).
 */
function scrollingAncestor(el: HTMLElement): HTMLElement | Window {
    const doc = el.ownerDocument;
    const view = doc.defaultView ?? window;
    for (let p = el.parentElement; p !== null && p !== doc.body && p !== doc.documentElement; p = p.parentElement) {
        const overflowY = view.getComputedStyle(p).overflowY;
        if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") return p;
    }
    return view;
}

/** The viewport's top edge in client coordinates — the window's is 0, an
 *  element's is its padding box's top. */
function viewportTop(target: HTMLElement | Window): number {
    return isWindow(target) ? 0 : target.getBoundingClientRect().top + target.clientTop;
}

/**
 * How far the viewport's top sits below the rows' top: the virtualizer's scroll
 * offset, in the rows' own coordinates. Negative while the rows are still
 * below the fold (a header, or page content, above them on screen).
 */
function offsetWithin(target: HTMLElement | Window, items: HTMLElement): number {
    return viewportTop(target) - items.getBoundingClientRect().top;
}

/** The watched offset right now, or 0 before there is anything to read. */
function offsetNow(target: HTMLElement | Window | undefined, items: RefObject<HTMLElement | null>): number {
    const el = items.current;
    return target !== undefined && el !== null ? offsetWithin(target, el) : 0;
}

/**
 * The unbounded frame's offset observer: the ancestor's scroll events, read as
 * the viewport's position INSIDE the rows (see {@link offsetWithin}). Settles to
 * `isScrolling: false` after the virtualizer's reset delay, as TanStack's own
 * observers do — and, as theirs do, drops a settle still to come when it
 * unsubscribes, so nothing reaches a frame that has gone. While subscribed it
 * also publishes a re-sample — for the rows moving with nothing scrolling (the
 * frame's header growing).
 *
 * @internal Exported for its test.
 *
 * @param items - The element that holds the rows
 * @param resample - Where the observer publishes its re-sample while subscribed
 * @returns The virtualizer's `observeElementOffset`
 */
export function observeOffsetWithin<T extends HTMLElement | Window>(
    items: RefObject<HTMLElement | null>,
    resample: React.MutableRefObject<(() => void) | null>,
) {
    return (instance: Virtualizer<T, Element>, cb: (offset: number, isScrolling: boolean) => void): (() => void) | undefined => {
        const target: HTMLElement | Window | null = instance.scrollElement;
        const win = instance.targetWindow;
        if (target === null || win === null) return undefined;
        let offset = 0;
        const settle = debounce(win, () => cb(offset, false), instance.options.isScrollingResetDelay);
        const read = (): boolean => {
            const el = items.current;
            if (el === null) return false;
            offset = offsetWithin(target, el);
            return true;
        };
        const onScroll = () => {
            if (!read()) return;
            settle();
            cb(offset, true);
        };
        const again = () => { if (read()) cb(offset, false); };
        resample.current = again;
        target.addEventListener("scroll", onScroll, { passive: true });
        return () => {
            target.removeEventListener("scroll", onScroll);
            settle.cancel();
            if (resample.current === again) resample.current = null;
        };
    };
}

/**
 * A bounded frame's view, as its virtualizer measures it: the scrollport —
 * `clientWidth` and `clientHeight` — or its box where the page lays nothing
 * out (a test's stubbed box). TanStack's own observer measures the border
 * box, which counts a horizontal scrollbar the rows run under as view: a row
 * a request brought in to the view's foot stopped under the bar, and an
 * `auto` request took a row there for one in view and scrolled nothing. The
 * bar comes and goes as the rows widen, the frame's own box unchanged, so the
 * rows' box is watched beside the frame's; a change that leaves the scrollport
 * as it was reports nothing.
 *
 * @param rows - The element that holds the rows
 * @returns The virtualizer's `observeElementRect`
 */
function observeScrollport(rows: RefObject<HTMLElement | null>) {
    return (instance: Virtualizer<HTMLElement, Element>, cb: (rect: { width: number; height: number }) => void): (() => void) | undefined => {
        const el = instance.scrollElement;
        const win = instance.targetWindow;
        if (el === null || win === null) return undefined;
        let seen: { width: number; height: number } | undefined;
        const report = () => {
            const rect = {
                width: el.clientWidth > 0 ? el.clientWidth : el.offsetWidth,
                height: el.clientHeight > 0 ? el.clientHeight : el.offsetHeight,
            };
            if (seen !== undefined && seen.width === rect.width && seen.height === rect.height) return;
            seen = rect;
            cb(rect);
        };
        report();
        if (win.ResizeObserver === undefined) return () => {};
        const observer = new win.ResizeObserver(report);
        observer.observe(el);
        if (rows.current !== null) observer.observe(rows.current);
        return () => observer.disconnect();
    };
}

/**
 * The unbounded frame's `scrollToFn`: an offset into the ROWS becomes the
 * ancestor's own scroll position. Asking for where it already is — the virtualizer
 * re-syncing as it subscribes — scrolls nothing, so mounting a canvas never
 * moves the page it sits in.
 */
function scrollWithin<T extends HTMLElement | Window>(items: RefObject<HTMLElement | null>) {
    return (
        offset: number,
        options: { adjustments?: number; behavior?: ScrollBehaviorOption },
        instance: Virtualizer<T, Element>,
    ): void => {
        const target: HTMLElement | Window | null = instance.scrollElement;
        const el = items.current;
        if (target === null || el === null) return;
        const now = isWindow(target) ? target.scrollY : target.scrollTop;
        const top = now - offsetWithin(target, el) + offset + (options.adjustments ?? 0);
        if (Math.abs(top - now) < 1) return;
        target.scrollTo({ top, ...(options.behavior !== undefined ? { behavior: options.behavior } : {}) });
    };
}

/** How many device pixels a CSS pixel is drawn in now. */
function pixelRatio(): number {
    return typeof window !== "undefined" && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
}

/** A frame's view in device pixels: how finely its scrollbar's thumb is dragged, which tells a drag from a wheel's step (`scroll-extent.ts`). */
function viewPixels(instance: Virtualizer<HTMLElement, Element>): number {
    return (instance.scrollRect?.height ?? 0) * pixelRatio();
}

/**
 * Rounds a measured CSS-pixel height to whole DEVICE pixels.
 *
 * Measured rows sit at the sum of the heights above them, so one row a
 * fraction of a device pixel tall — fractional line boxes, or a 1.25× / 1.5×
 * screen scale that makes a whole CSS pixel a fraction of a device one —
 * leaves every row below it between device pixels, where a 1px rule smears
 * across two pixel rows or drops out (the #533 family). The browser paints
 * a box to whole device pixels anyway, so the rounded slot is the height the
 * row is drawn at.
 *
 * @param px - A measured height in CSS pixels
 * @returns The height rounded to whole device pixels, in CSS pixels
 */
export function devicePixels(px: number): number {
    const dpr = pixelRatio();
    return Math.round(px * dpr) / dpr;
}

/**
 * The size a mounted row keeps while a hidden ancestor takes it out of the
 * layout — a closed tab's panel, a collapsed pane — where the page measures it
 * at nothing: the size it last had, else its estimate. Measured there at
 * nothing, every row would start at the top; shown again, each would grow from
 * nothing at the scroll's offset, which TanStack (virtual-core 3.17) takes for
 * a row wholly above the view, moving the scroll by its height — a list with
 * no padding above its rows run to its end. Whether the row is out of the
 * layout is the page's `checkVisibility`, where it has one.
 *
 * @param el - The row's element
 * @param instance - The virtualizer measuring it
 * @returns The size it keeps; `undefined` while it is in the layout, to be measured
 * @internal
 */
export function sizeWhileHidden<S extends Element | Window>(el: Element, instance: Virtualizer<S, Element>): number | undefined {
    if (typeof el.checkVisibility !== "function" || el.checkVisibility()) return undefined;
    const index = instance.indexFromElement(el);
    return instance.measurementsCache[index]?.size ?? instance.options.estimateSize(index);
}

/**
 * A mounted row's height, on the device-pixel grid ({@link devicePixels}) —
 * its layout's own, whatever transform an ancestor draws it under
 * (`rowLayoutHeight`) — or, out of the layout, the size it keeps
 * ({@link sizeWhileHidden}).
 */
function measureRect<S extends Element | Window>(el: Element, entry: ResizeObserverEntry | undefined, instance: Virtualizer<S, Element>): number {
    return sizeWhileHidden(el, instance) ?? devicePixels(rowLayoutHeight(el, entry));
}

/** An item's identity to the virtualizer — its key. */
type ItemKey = VirtualItem["key"];

/** A section's stuck head, as {@link stuckRows} works it out. */
type StuckHead = ReturnType<typeof stuckRows>;

/** A section's head as a render works it out (#1684): its first row's key, its rows' keys in order, and where they stick. */
interface WorkedHead {
    readonly key: ItemKey;
    readonly rows: readonly ItemKey[];
    readonly stuck: StuckHead;
}

/** What a section's head held at the frame's last commit (#1684): its rows, and those of them that stuck, by their keys. */
interface HeldHead {
    readonly head: ReadonlySet<ItemKey>;
    readonly stuck: ReadonlySet<ItemKey>;
}

/** A frame's scroll anchor (#878): the item it keeps in place, where the item
 *  started among the rows, the scroll offset then, and the item's index —
 *  where to look for it first. */
interface ScrollAnchor {
    key: ItemKey;
    /** The item's start in the rows' own coordinates — net of the scroll
     *  margin, the pinned header's height, which is no row moving (#944). */
    start: number;
    offset: number;
    index: number;
    /**
     * The first row of the section the view is in, while its head sticks under
     * the header (#1568): its key, its index — where to look for it first — and
     * where it showed, in the rows' own coordinates. Where the anchor leaves the
     * frame with the section's rows — a band folding them away — and that row
     * heads no section any longer, it is kept where it showed.
     */
    stuck?: { readonly key: ItemKey; readonly index: number; readonly start: number } | undefined;
}

/**
 * The item a frame keeps in place (#878): the first anchorable item that starts
 * inside the view, else an anchorable one covering the view's top — or, that
 * one a run of rows not read, the row inside it at the view's top, by the key
 * it takes once read (#1424).
 *
 * @param virtualizer - The frame's virtualizer
 * @param offset - Its scroll offset
 * @param top - The view's top, in the items' coordinates
 * @param height - The view's height
 * @param anchorable - Which items may anchor
 * @param margin - The scroll margin the item starts carry — the pinned header's height
 * @param runs - Where the rows the collection draws as runs stand, where it draws any
 * @returns The anchor, or null when no item in view may anchor
 */
function anchorOf(
    virtualizer: Rows, offset: number, top: number, height: number, anchorable: (index: number) => boolean, margin: number,
    runs: RowRuns | undefined,
): ScrollAnchor | null {
    const at = virtualizer.getVirtualItemForOffset(top);
    if (at === undefined) return null;
    const count = virtualizer.options.count;
    for (let i = at.start < top ? at.index + 1 : at.index; i < count; i++) {
        const item = virtualizer.measurementsCache[i];
        if (item === undefined || item.start >= top + height) break;
        if (anchorable(i)) return { key: item.key, start: item.start - margin, offset, index: i };
    }
    if (!(at.start < top && anchorable(at.index))) return null;
    // A run covering the view's top: its row there, at that row's own start.
    const row = runs?.rowAt(at.index, top - at.start);
    return row === undefined ? { key: at.key, start: at.start - margin, offset, index: at.index }
        : { key: row.key, start: top - row.offset - margin, offset, index: at.index };
}

/**
 * Where the item with `key` is now, looking out from `hint` — rows inserted
 * or removed above it shift its index by as many.
 *
 * @param count - The rows
 * @param keyOf - A row's key
 * @param key - The item's key
 * @param hint - Its index when it was last seen
 * @returns Its index, or undefined when it has left the frame
 */
function indexOfKey(count: number, keyOf: (index: number) => ItemKey, key: ItemKey, hint: number): number | undefined {
    for (let d = 0; hint + d < count || hint - d >= 0; d++) {
        const below = hint + d;
        if (below < count && keyOf(below) === key) return below;
        const above = hint - d;
        if (d > 0 && above >= 0 && above < count && keyOf(above) === key) return above;
    }
    return undefined;
}

/**
 * Where the item with `key` starts now (see {@link indexOfKey}) — or, a row a
 * run holds and no item is (#1424), where it starts inside that run.
 *
 * @param virtualizer - The frame's virtualizer, its measurements current
 * @param count - The rows
 * @param keyOf - A row's key
 * @param key - The anchor's key
 * @param hint - The anchor's index when it was taken
 * @param runs - Where the rows the collection draws as runs stand, where it draws any
 * @returns Its start, or undefined when it has left the frame
 */
function startOfKey(virtualizer: Rows, count: number, keyOf: (index: number) => ItemKey, key: ItemKey, hint: number, runs: RowRuns | undefined): number | undefined {
    const index = indexOfKey(count, keyOf, key, hint);
    if (index !== undefined) return virtualizer.measurementsCache[index]?.start;
    const within = typeof key === "string" ? runs?.find({ key, offset: 0 }) : undefined;
    const run = within === undefined ? undefined : virtualizer.measurementsCache[within.index]?.start;
    return run === undefined || within === undefined ? undefined : run + within.offset;
}

/** A keyed frame's scroll request (#885): the row it brings in, where to look
 *  for it first, the alignment the request resolved to, the offset last
 *  scrolled to for it, what it scrolled, and when it was made. */
interface ScrollRequest {
    key: ItemKey;
    index: number;
    align: ScrollAlign;
    offset: number;
    scroller: Rows["scrollElement"];
    at: number;
}

/** How long a scroll request is followed at most — TanStack's own cap on its
 *  reconcile. */
const FOLLOW_MS = 5_000;

/**
 * Test-only re-measure probe — lets "a height change re-measures, a selection
 * never does" be asserted as the frame's own `measure()` calls (#812), which
 * are every re-measure there is: TanStack never calls its own. A collection
 * rendered from another package's bundle cannot reach the TanStack this one
 * bundles to count them there (the Plan, in e3-ui-components, #1177).
 * `undefined` outside tests.
 */
let measureProbe: (() => void) | undefined;
/** Install (or clear) the test re-measure probe. Test use only. */
export function setVirtualRowsMeasureProbe(fn: (() => void) | undefined): void {
    measureProbe = fn;
}

/**
 * @param props - see {@link VirtualRowsProps}
 * @returns the bounded virtual-scroll frame, the unbounded frame at scale
 *   (virtualized against its scrolling ancestor), or the unbounded
 *   grow-to-content flow that mounts every row (watching the ancestor when
 *   the range is asked for)
 */
export function VirtualRows(props: VirtualRowsProps): ReactNode {
    const {
        header, sticky, sections, footer, overlay, count, estimateSize, sizes, getItemKey, anchorable, startStays = false, runs, renderRow, measureRows = true,
        overscan = 4, minWidth, headerZIndex = 3, onScroll, rootCss, rootProps, fillParent, scrollElRef,
        scrollToIndex, scrollNonce, scrollAlign = "center", onRangeChange, sizeVersion,
        virtualizeUnboundedAt, mountHeight, onAnchorChange, restoreAnchor, rowsProps, rowsRef, onViewport,
    } = props;
    const h = parseCssSize(props.height);
    const mh = parseCssSize(props.maxHeight);
    const bounded = h !== undefined || mh !== undefined || fillParent === true;
    const atScale = !bounded && virtualizeUnboundedAt !== undefined && count >= virtualizeUnboundedAt;
    // An unbounded frame watches its scrolling ancestor when it virtualizes
    // against it — and, below scale, when it mounts every row but the
    // collection still needs to know which of them are on screen (a paged
    // source's demand follows them). The same rows either way; only what is
    // mounted differs.
    const watching = !bounded && (atScale || onRangeChange !== undefined);

    const scrollRef = useRef<HTMLDivElement | null>(null);
    const rootRef = useRef<HTMLDivElement | null>(null);
    // The items container. Bounded, it sits BELOW the in-flow sticky header
    // and its offsetTop is the virtualizer's scrollMargin, so the visible-range
    // window is not shifted by the header height (0 on the first pass — the
    // virtualizer re-renders once the state settles). Unbounded, it is what
    // the watched ancestor's scroll position is read against.
    const itemsRef = useRef<HTMLDivElement | null>(null);
    // The element that holds the rows, handed to the collection too.
    const setRows = useCallback((el: HTMLDivElement | null) => {
        itemsRef.current = el;
        if (rowsRef !== undefined) rowsRef.current = el;
    }, [rowsRef]);
    const [itemsOffset, setItemsOffset] = useState(0);
    // Re-measure when the row set changes (the header may rewrap); the header
    // observer below catches every other move. Only a MOVED offset is set: a
    // layout-effect setState schedules a second, nested commit even when the
    // value is unchanged, and a row set changing under an unmoved header is
    // the common case (#815).
    useLayoutEffect(() => {
        const next = bounded ? itemsRef.current?.offsetTop ?? 0 : 0;
        if (next !== itemsOffset) setItemsOffset(next);
    }, [count, bounded, itemsOffset]);

    // Unbounded and watching: the element (or window) whose scrolling moves
    // the rows — resolved after the frame mounts, since only then does it have
    // ancestors. Until it is known the virtualizer is disabled, so its first
    // reading of the scroll position is taken where the ancestor actually IS.
    const [ancestor, setAncestor] = useState<HTMLElement | Window | undefined>(undefined);
    useLayoutEffect(() => {
        const root = rootRef.current;
        const next = watching && root !== null ? scrollingAncestor(root) : undefined;
        // Only a CHANGED ancestor is set — the offset rule above.
        if (next !== ancestor) setAncestor(next);
    }, [watching, ancestor]);
    const onWindow = ancestor !== undefined && isWindow(ancestor);
    const ancestorEl = ancestor !== undefined && !isWindow(ancestor) ? ancestor : undefined;

    // What moves the rows (#856), reported when it changes: bounded, the
    // scroll element both ways; unbounded, the root sideways and the watched
    // ancestor (if any) vertically. The refs are set by the time layout
    // effects run, and a newly resolved ancestor re-renders the frame, so a
    // mode switch reaches this effect whichever of the two it changes. A frame
    // that is about to watch reports once its ancestor is known.
    const viewportSeen = useRef<RowsViewport | null>(null);
    const onViewportRef = useRef(onViewport);
    useLayoutEffect(() => { onViewportRef.current = onViewport; });
    useLayoutEffect(() => {
        const report = onViewportRef.current;
        if (report === undefined || (watching && ancestor === undefined)) return;
        const frame = bounded ? scrollRef.current : rootRef.current;
        const scroller = bounded ? frame : watching ? ancestor ?? null : null;
        const seen = viewportSeen.current;
        if (frame === null) {
            if (seen === null) return;
            viewportSeen.current = null;
            report(null);
            return;
        }
        if (seen !== null && seen.frame === frame && seen.scroller === scroller) return;
        const next = { frame, scroller };
        viewportSeen.current = next;
        report(next);
    });
    useLayoutEffect(() => () => {
        if (viewportSeen.current === null) return;
        viewportSeen.current = null;
        onViewportRef.current?.(null);
    }, []);
    // Set by the unbounded offset observer while it is subscribed.
    const resample = useRef<(() => void) | null>(null);
    // The virtualizer's own offset callback, as its observer is handed it, while it is subscribed: how the frame tells
    // it where a scroll the frame asked for went, as the scroll's event would (#1398, `takeLiveOffset`).
    const offsetReport = useRef<OffsetReport | null>(null);
    const reporting = (cb: OffsetReport, unsubscribe: (() => void) | undefined): (() => void) | undefined => {
        if (unsubscribe === undefined) return undefined;
        offsetReport.current = cb;
        return () => {
            unsubscribe();
            if (offsetReport.current === cb) offsetReport.current = null;
        };
    };
    /** Draws the frame again as it stands: the virtualizer asks for that only as its range moves. */
    const [, redraw] = useReducer((n: number) => n + 1, 0);
    // Where a bounded frame's rows are, from what its element is scrolled to (`scroll-extent.ts`) — set as the scroll is
    // read and as the frame scrolls, and read as the frame is drawn, as the virtualizer's own offset is — and the shift
    // the page shows them at.
    const [extent] = useState(() => new ScrollExtent());
    const shownShift = useRef(0);
    // The element's scroll, reported as the rows' offset. Where it leaves the shift to be put right, the rows are drawn at
    // the new one and the element scrolled by as much, before the page paints: no row moves on screen, so the virtualizer
    // is told of nothing.
    const alongRows = (instance: Virtualizer<HTMLElement, Element>, report: OffsetReport): OffsetReport => (top, isScrolling) => {
        report(extent.read(top, viewPixels(instance)), isScrolling);
        const to = extent.settle(!isScrolling);
        if (extent.shift !== shownShift.current) flushSync(redraw);
        if (to !== undefined && instance.scrollElement !== null) instance.scrollElement.scrollTop = to;
    };
    // The scroll anchor taken at the last commit, and an anchored offset this
    // render moved to that the commit has yet to write (#878).
    const anchorRef = useRef<ScrollAnchor | null>(null);
    const anchorTarget = useRef<number | null>(null);
    // A keyed frame's scroll request, followed by its row's key until it
    // settles (#885).
    const requestRef = useRef<ScrollRequest | null>(null);
    // The last request a keyed frame served — its row, its nonce, and what it
    // scrolled: the same row asked for again under the same nonce is that
    // request, wherever the row's index has moved.
    const servedRef = useRef<{ key: ItemKey; nonce: number | undefined; scroller: Rows["scrollElement"] } | null>(null);
    // What each section's head held at the last commit, by its first row's key (#1684): what a change to the head of a
    // section the view is inside holds.
    const heldRef = useRef<ReadonlyMap<ItemKey, HeldHead>>(new Map());

    const estimate = sizes !== undefined
        ? (i: number) => sizes[i] ?? 0
        : estimateSize ?? (() => 0);
    const keyed = getItemKey !== undefined ? { getItemKey } : {};
    // The scroll's intent (CL6), read in the offset observers before the virtualizer takes each offset.
    const [intent] = useState(createScrollIntentFollow);
    // The head of the section the view is in stays mounted, however far into the section the view goes: its rows stick
    // there (#1568).
    const rangeExtractor = useMemo(() => {
        if (!bounded || !measureRows || sections === undefined || sections.length === 0) return undefined;
        return (range: VirtualRange): number[] => {
            const indexes = defaultRangeExtractor(range);
            const first = indexes[0];
            const [section] = sectionsOver(sections, range.startIndex, range.startIndex);
            if (first === undefined || section === undefined || section.start >= first) return indexes;
            const head: number[] = [];
            for (let i = section.start; i < Math.min(section.start + section.head, section.end, first); i++) head.push(i);
            return [...head, ...indexes];
        };
    }, [bounded, measureRows, sections]);
    const elementRows = useVirtualizer<HTMLElement, Element>({
        count,
        getScrollElement: () => (bounded ? scrollRef.current : ancestorEl ?? null),
        estimateSize: estimate,
        ...keyed,
        ...(rangeExtractor !== undefined ? { rangeExtractor } : {}),
        overscan,
        scrollMargin: bounded ? itemsOffset : 0,
        // The pinned header covers this much of a bounded viewport's top.
        scrollPaddingStart: bounded ? itemsOffset : 0,
        enabled: bounded || ancestorEl !== undefined,
        measureElement: measureRect,
        ...(bounded ? {
            observeElementOffset: (instance: Virtualizer<HTMLElement, Element>, cb: OffsetReport) =>
                reporting(cb, observeElementOffset(instance, alongRows(instance, intent.wrap(cb, () => instance.scrollRect?.height ?? 0)))),
            observeElementRect: observeScrollport(itemsRef),
            scrollToFn: (offset: number, { adjustments = 0, behavior }: { adjustments?: number; behavior?: ScrollBehaviorOption }, instance: Virtualizer<HTMLElement, Element>) => {
                elementScroll(extent.place(offset + adjustments, viewPixels(instance)), behavior !== undefined ? { behavior } : {}, instance);
                if (extent.shift !== shownShift.current) redraw();
            },
        } : {
            observeElementOffset: (instance: Virtualizer<HTMLElement, Element>, cb: OffsetReport) =>
                reporting(cb, observeOffsetWithin<HTMLElement>(itemsRef, resample)(instance, intent.wrap(cb, () => instance.scrollRect?.height ?? 0))),
            scrollToFn: scrollWithin<HTMLElement>(itemsRef),
            initialOffset: () => offsetNow(ancestor, itemsRef),
        }),
    });
    const windowRows = useWindowVirtualizer<Element>({
        count,
        estimateSize: estimate,
        ...keyed,
        overscan,
        enabled: onWindow,
        measureElement: measureRect,
        observeElementOffset: (instance: Virtualizer<Window, Element>, cb: OffsetReport) =>
            reporting(cb, observeOffsetWithin<Window>(itemsRef, resample)(instance, intent.wrap(cb, () => instance.scrollRect?.height ?? 0))),
        scrollToFn: scrollWithin<Window>(itemsRef),
        initialOffset: () => offsetNow(ancestor, itemsRef),
    });
    // The virtualizer holds every offset it is asked for to how far its element scrolls; a bounded frame's rows scroll
    // further than their box by its excess. The method is private in its types, and `scroll-offset.dom.test.ts` holds
    // it to being the one it asks.
    Object.assign(elementRows, {
        getMaxScrollOffset: (): number => {
            const el = elementRows.scrollElement;
            return el === null ? 0 : el.scrollHeight - el.clientHeight + (bounded ? extent.excess : 0);
        },
    });
    const virtualizer: Rows = onWindow ? windowRows : elementRows;
    const virtualized = bounded || ancestor !== undefined;
    // The scroll offset now, in the virtualizer's terms — ahead of a scroll
    // event still to come.
    const liveOffset = (): number | undefined => {
        if (!bounded) return offsetNow(ancestor, itemsRef);
        const el = scrollRef.current;
        return el === null ? undefined : extent.offsetAt(el.scrollTop, viewPixels(elementRows));
    };
    // A scroll the frame asks of its virtualizer — a scroll request, its follow,
    // an anchor brought back — is the virtualizer's at once (#1398): the offset
    // the view went to, read back live and handed to the virtualizer as the
    // scroll's event hands it, before that event arrives. What it kept for the
    // offset it last saw goes with it, and what it measures meanwhile moves the
    // view from where it is — an item above the view measured at a height its
    // estimate missed, as a row on a fractional device pixel ratio always is —
    // and a range reported meanwhile says where it is. Left to the event, the
    // virtualizer's adjustment for such an item scrolled the view back to the
    // offset it last saw; a correction it held back at the scroll's end, rows
    // there measured taller than their estimate, scrolled the view back there
    // once the content grew; and a range reported from there took a paged
    // reader's demand back with it.
    const takeLiveOffset = (): void => {
        const live = liveOffset();
        if (live === undefined || !virtualized) return;
        const report = offsetReport.current;
        if (report !== null) report(live, virtualizer.isScrolling);
        else virtualizer.scrollOffset = live;
    };
    // The shift the page now shows its rows at. Where the rows' height has moved out from under it — they no longer reach
    // as far — it is put right as a scroll puts it right, before the page paints, and the virtualizer told where the view
    // came to: where it was, or the rows' new end.
    useLayoutEffect(() => {
        shownShift.current = extent.shift;
        const el = scrollRef.current;
        const to = bounded && el !== null ? extent.settle(false) : undefined;
        if (to === undefined || el === null) return;
        redraw();
        el.scrollTop = to;
        takeLiveOffset();
    });
    // The scroll margin the item starts carry: bounded, the pinned header's
    // height, which the rows sit below; at scale they are measured from the
    // rows' own top.
    const margin = bounded ? itemsOffset : 0;

    // A section's stuck head (#1568): where its rows stick, from the rows' measurements and the view's height — worked out
    // once a render, and held at its commit for the next (#1684).
    const keyOf = (i: number): ItemKey => getItemKey !== undefined ? getItemKey(i) : i;
    const heads = new Map<number, WorkedHead>();
    const stickOf = (section: StickySection): StuckHead => {
        const seen = heads.get(section.start);
        if (seen !== undefined) return seen.stuck;
        const place = (i: number) => (virtualizer.measurementsCache[i]?.start ?? margin) - margin;
        const end = section.end < count ? place(section.end) : virtualizer.getTotalSize();
        const view = virtualizer.scrollRect?.height ?? 0;
        const key = keyOf(section.start);
        // The view inside the section, past its start — its head stuck: a change to the head holds what stuck at the last
        // commit, and a row new to it sticks (#1684). Anywhere else the head sticks afresh, as the view comes into it.
        const was = heldRef.current.get(key);
        const offset = virtualizer.scrollOffset ?? 0;
        const hold = was !== undefined && offset > place(section.start) && offset < end ? {
            sticks: (i: number) => { const row = keyOf(i); return was.head.has(row) ? was.stuck.has(row) : true; },
            room: view - margin,
        } : undefined;
        const stuck = stuckRows(section, (i) => virtualizer.measurementsCache[i]?.size ?? 0, place, end, view / 2, hold);
        const rows: ItemKey[] = [];
        for (let i = section.start; i < Math.min(section.start + section.head, section.end); i++) rows.push(keyOf(i));
        heads.set(section.start, { key, rows, stuck });
        return stuck;
    };
    // The first row of the section the view is in, while its head sticks under the header (#1568): its key, its index
    // and where it shows, in the rows' own coordinates — which a scroll anchor keeps in place where its own row leaves.
    const stuckAt = (offset: number, anchorable: (index: number) => boolean): ScrollAnchor["stuck"] => {
        if (!bounded || !measureRows || sections === undefined) return undefined;
        const top = virtualizer.getVirtualItemForOffset(offset + margin);
        const [section] = top === undefined ? [] : sectionsOver(sections, top.index, top.index);
        if (section === undefined || !anchorable(section.start)) return undefined;
        const at = stickOf(section).rows.get(section.start);
        const item = virtualizer.measurementsCache[section.start];
        if (at === undefined || item === undefined) return undefined;
        const place = item.start - margin;
        const shown = Math.min(Math.max(place, offset + at.top), place + at.rail - item.size);
        return shown > place ? { key: item.key, index: section.start, start: shown } : undefined;
    };
    // How much of the view's top a stuck head covers over row `index`: its section's, wherever the row does not stick
    // itself — a row past the head, or a head row that yields or finds no room in half the view (A6.2).
    const headOver = (index: number): number => {
        if (!bounded || !measureRows || sections === undefined) return 0;
        const [section] = sectionsOver(sections, index, index);
        if (section === undefined) return 0;
        const head = stickOf(section);
        return head.rows.has(index) ? 0 : head.height;
    };
    // Where a scroll request puts its row: as the virtualizer aligns it — but a row a stuck head would cover, brought in
    // at its start (going up, or in view already behind the head), lands under the head, as it lands under the header
    // (#1568).
    const offsetFor = (index: number, align: ScrollAlign): readonly [number, ScrollAlign] | undefined => {
        const target = virtualizer.getOffsetForIndex(index, align);
        const item = virtualizer.measurementsCache[index];
        const covered = headOver(index);
        if (target === undefined || item === undefined || covered === 0) return target;
        const behind = item.start < (virtualizer.scrollOffset ?? 0) + margin + covered;
        return target[1] === "start" || (target[1] === "auto" && behind) ? [Math.max(0, item.start - margin - covered), "start"] : target;
    };
    // The heads this render worked out, held for the next (#1684): the rows of each, and those that stuck.
    useLayoutEffect(() => {
        heldRef.current = new Map([...heads.values()].map(({ key, rows, stuck }) =>
            [key, { head: new Set(rows), stuck: new Set([...stuck.rows.keys()].map(keyOf)) }] as const));
    });

    // What scrolls the rows, for a row taller than the view — an unloaded run —
    // to draw the part of it the view shows (#1398, CL2; `rows-scroll.ts`): the
    // frame never draws again while the view moves inside one row, so the row
    // follows the view itself. Placed after every commit — the scroll element
    // under its pinned header, or the ancestor the frame watches; nothing while
    // every row is in flow — and cleared as the frame goes.
    const [rowsScroll] = useState(createRowsScroll);
    useLayoutEffect(() => {
        // The view's edges in the rows' own coordinates, as the virtualizer reads them — its offset, its view less the
        // pinned header — for a row the frame positions to read its part in view as it renders.
        const edges = virtualized ? () => {
            const top = virtualizer.scrollOffset ?? 0;
            return { top, bottom: top + (virtualizer.scrollRect?.height ?? 0) - margin };
        } : undefined;
        // The row at the top of the view, just under a pinned header (item starts carry the header's height as the scroll
        // margin, so the view's top in their terms is the offset plus it) — read by the row that says something once there.
        const topIndex = virtualized ? () => virtualizer.getVirtualItemForOffset((virtualizer.scrollOffset ?? 0) + margin)?.index : undefined;
        rowsScroll.place(bounded ? scrollRef.current : watching ? ancestor ?? null : null, bounded ? itemsOffset : 0, edges, topIndex);
    });
    useLayoutEffect(() => () => rowsScroll.place(null, 0), [rowsScroll]);

    // Fetch on intent (#1398, CL6; `INTENT_DWELL_MS`): the scroll's intent is read in the offset observer, before
    // the virtualizer takes the offset (`intent.wrap`, above), so the render a scroll makes already says whether it
    // is at rest as a paged reader reads it; a dwell, and a slowed scroll travelling half a viewport, ask for a read
    // again, the range unmoved. Only a frame whose range is asked for is read again.
    const [read, setRead] = useState(0);
    useLayoutEffect(() => {
        intent.onRead = onRangeChange !== undefined ? () => setRead((n) => n + 1) : () => {};
    });
    useEffect(() => () => intent.dispose(), [intent]);

    // Scroll anchoring (#878): when the anchor taken at the last commit has
    // moved — rows above it changed height or count — and the frame has not
    // scrolled since, move the virtualizer's offset by as much, here, so the
    // rows this render draws are the ones that will show; the commit writes the
    // scroll position before paint. A scroll the virtualizer has not seen yet (a
    // programmatic one, its event still to come) wins: the live offset must
    // still be the virtualizer's.
    const anchoring = virtualized && getItemKey !== undefined && anchorable !== undefined && (bounded || atScale);
    if (anchoring && anchorTarget.current === null) {
        const anchor = anchorRef.current;
        const offset = virtualizer.scrollOffset;
        if (anchor !== null && offset !== null && offset === anchor.offset) {
            virtualizer.getTotalSize();  // this render's measurements
            let start = startOfKey(virtualizer, count, getItemKey, anchor.key, anchor.index, runs);
            let was = anchor.start;
            // The anchor gone with its section's rows — a band folding them
            // away under the view — the row that stuck at the head of the
            // section, heading none now, stays where it showed (#1568).
            const stuck = anchor.stuck;
            if (start === undefined && stuck !== undefined) {
                const index = indexOfKey(count, getItemKey, stuck.key, stuck.index);
                const heads = index !== undefined && sections !== undefined && sectionsOver(sections, index, index)[0]?.start === index;
                if (index !== undefined && !heads) {
                    start = virtualizer.measurementsCache[index]?.start;
                    was = stuck.start;
                }
            }
            // Where the anchor starts among the rows now, as it was taken: a
            // header measured or grown since moves every start, and no row.
            const moved = start === undefined ? 0 : start - margin - was;
            // A frame told to stay on its start (`startStays`), at the rows'
            // very start — nothing scrolled past, the anchor their first row:
            // what lands above the anchor is the rows' new start, and the
            // view stays on it, as a browser's own anchoring does at the top
            // of a page: a row put back first, or added there, is shown.
            // Kept in place, the anchor took the view past it, the new first
            // row under the pinned header.
            const atStart = startStays && anchor.offset <= 0 && anchor.index === 0;
            if (moved !== 0 && !(atStart && moved > 0)) {
                const live = liveOffset();
                if (live !== undefined && Math.abs(live - offset) < 1) {
                    const target = Math.max(0, offset + moved);
                    virtualizer.scrollOffset = target;
                    anchorTarget.current = target;
                }
            }
        }
    }
    // Write the offset the render anchored to, before paint — through the
    // frame's own scroll function, so a frame at scale moves its ancestor —
    // then take the anchor for the next render. Declared before the effects
    // that re-measure (`sizes`, `sizeVersion`): the anchor is taken where this
    // render drew the rows, so the re-measured render that follows finds it
    // moved.
    //
    // A scroll stops at its end (#1213). Rows moved from below the view to
    // above it leave the content no taller, so the anchored offset can lie
    // past where the view can go: the view rests short of it — where it was,
    // when the content fits — and a view that did not move sends no scroll
    // event. The virtualizer, which drew the rows for the offset asked for, is
    // told where the view is, and they are drawn again there before paint.
    useLayoutEffect(() => {
        if (!anchoring) {
            anchorRef.current = null;
            anchorTarget.current = null;
            return;
        }
        const anchored = anchorTarget.current;
        if (anchored !== null) {
            anchorTarget.current = null;
            // A row this commit mounted above the view, measured off its
            // estimate — a stuck head's row (#1568), an overscan row — has the
            // virtualizer move its offset on by as much as it grew: the offset
            // written is the anchored one with that correction, never the
            // render's alone, which would take the view back by as much.
            const target = virtualizer.scrollOffset ?? anchored;
            if (onWindow) windowRows.options.scrollToFn(target, {}, windowRows);
            else elementRows.options.scrollToFn(target, {}, elementRows);
            const live = liveOffset();
            if (live !== undefined && Math.abs(live - target) >= 1) {
                virtualizer.scrollOffset = live;
                redraw();
            }
        }
        const offset = virtualizer.scrollOffset ?? 0;
        const anchor = anchorable === undefined ? null
            : anchorOf(virtualizer, offset, offset + margin, virtualizer.scrollRect?.height ?? 0, anchorable, margin, runs);
        anchorRef.current = anchor === null || anchorable === undefined ? anchor : { ...anchor, stuck: stuckAt(offset, anchorable) };
    });

    // Where a bounded frame's scroll rests, reported when a scroll SETTLES
    // (#813) — the row showing just under the header (the item starts carry
    // the header's height as the scroll margin) and the px scrolled past it.
    // `settling` tells a settle from the frame's first rest.
    const settling = useRef(false);
    useEffect(() => {
        if (!bounded || onAnchorChange === undefined) return;
        if (virtualizer.isScrolling) {
            settling.current = true;
            return;
        }
        if (!settling.current) return;
        settling.current = false;
        const top = (virtualizer.scrollOffset ?? 0) + itemsOffset;
        const item = virtualizer.getVirtualItemForOffset(top);
        if (item !== undefined) onAnchorChange({ index: item.index, offset: Math.max(0, top - item.start) });
        // eslint-disable-next-line react-hooks/exhaustive-deps -- a scroll settling is the trigger
    }, [virtualizer.isScrolling]);

    // Heights changed without the count changing — bust TanStack's measurement
    // memo, which does not watch `estimateSize` (see `sizeVersion`).
    useEffect(() => {
        if (sizeVersion === undefined || !virtualized) return;
        measureProbe?.();
        virtualizer.measure();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the version is the trigger
    }, [sizeVersion]);

    // The same, driven by the exact sizes themselves: any entry that moved at
    // a constant count re-measures — before paint, so no frame shows stale
    // offsets — and a new list with the same entries re-measures nothing. (A
    // count change re-derives every offset by itself.)
    const seenSizes = useRef(sizes);
    useLayoutEffect(() => {
        const before = seenSizes.current;
        seenSizes.current = sizes;
        if (!virtualized || sizes === undefined || before === undefined || before === sizes) return;
        if (before.length !== sizes.length) return;
        for (let i = 0; i < sizes.length; i++) {
            if (before[i] !== sizes[i]) {
                measureProbe?.();
                virtualizer.measure();
                return;
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the sizes are the trigger
    }, [sizes]);

    // Follow a keyed frame's scroll request by its row's key, after every
    // commit until it settles (#885). A row that has moved since the frame
    // scrolled to it — measured at a height its estimate missed, rows above it
    // changed — is scrolled to again: the correction TanStack's reconcile made
    // by index. The request settles once the row is mounted where its
    // alignment puts it; when the view has moved and the row has not (the
    // viewer scrolled); when the row, or what scrolls it, has left the frame;
    // or after TanStack's own five seconds.
    useLayoutEffect(() => {
        const request = requestRef.current;
        if (request === null) return;
        const index = virtualized && getItemKey !== undefined && virtualizer.scrollElement === request.scroller
            && performance.now() - request.at <= FOLLOW_MS
            ? indexOfKey(count, getItemKey, request.key, request.index) : undefined;
        virtualizer.getTotalSize();  // this render's measurements
        const target = index === undefined ? undefined : offsetFor(index, request.align);
        const live = liveOffset();
        if (index === undefined || target === undefined || live === undefined) {
            requestRef.current = null;
            return;
        }
        request.index = index;
        const offset = target[0];
        if (Math.abs(offset - live) < 1) {
            // Where its alignment puts it: settled once it is mounted, and so measured.
            request.offset = offset;
            if (virtualizer.getVirtualItems().some((item) => item.index === index)) requestRef.current = null;
        } else if (Math.abs(offset - request.offset) < 1) {
            // The row is where the frame put it and the view is not: the viewer scrolled.
            requestRef.current = null;
        } else {
            request.offset = offset;
            virtualizer.scrollToOffset(offset);
            takeLiveOffset();
        }
    });

    // Bring a requested row into view. Keyed on the index (and the explicit
    // re-request nonce) alone, so a row set that grows underneath a standing
    // target (paged windows landing) does not re-scroll on every frame — and
    // on the virtualizer going live, so a target that arrived before an
    // unbounded frame found its ancestor is still honoured. A keyed frame
    // scrolls to the offset the request's alignment gives the row, which
    // TanStack's reconcile then holds where its `scrollToIndex` would follow
    // the index, and follows the row by its key itself (#885, above).
    //
    // A keyed request is its ROW's, served once: the same row at another
    // index — rows landed or folded above it — under the same nonce is the
    // request already served. Serving it again took the view back from a
    // reader who had scrolled on (a standing key search pulled the page back
    // to its match each time a window landed above it); a new nonce asks
    // again.
    //
    // Served before paint (#1398, CL10): the commit that asks for a row draws
    // it in view, the rows there drawn in a render of their own before the
    // page paints — the virtualizer told where the view went in a layout
    // effect, whose renders are the commit's own. Served after paint, the view
    // a builder landed on — a far window's rows, the keyboard's move there —
    // painted a frame at the old offset first, its rows not yet drawn where
    // the view went. Declared after the follow: in the commit that asks for
    // it the row is in the virtualizer's range at once, but mounted — and
    // measured — only in the render the scroll asks for, so the follow takes
    // the request up from that render's commit on, never settling it on a row
    // not yet drawn whose height its estimate missed.
    useLayoutEffect(() => {
        if (scrollToIndex === undefined || !virtualized) return;
        if (getItemKey === undefined) {
            virtualizer.scrollToIndex(scrollToIndex, { align: scrollAlign });
            takeLiveOffset();
            return;
        }
        if (count === 0) return;
        const index = Math.max(0, Math.min(scrollToIndex, count - 1));
        const key = getItemKey(index);
        const served = servedRef.current;
        if (served !== null && served.key === key && served.nonce === scrollNonce
            && served.scroller === virtualizer.scrollElement) return;
        virtualizer.getTotalSize();  // this render's measurements (fresh after a constant-count re-measure)
        const target = offsetFor(index, scrollAlign);
        if (target === undefined) return;
        servedRef.current = { key, nonce: scrollNonce, scroller: virtualizer.scrollElement };
        requestRef.current = {
            key: getItemKey(index), index, align: target[1], offset: target[0],
            scroller: virtualizer.scrollElement, at: performance.now(),
        };
        virtualizer.scrollToOffset(target[0]);
        takeLiveOffset();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the target index, the nonce and going live are the trigger
    }, [scrollToIndex, scrollNonce, virtualized]);

    // Bring an anchor back: its row's start, less the header the rows sit
    // under, plus how far into the row the scroll had rested — before paint,
    // as a scroll request is (#1398), so the rows it brings back are the ones
    // the page first paints.
    useLayoutEffect(() => {
        if (restoreAnchor === undefined || !bounded) return;
        const item = virtualizer.measurementsCache[restoreAnchor.index];
        if (item === undefined) return;
        virtualizer.scrollToOffset(item.start - itemsOffset + restoreAnchor.offset, { align: "start" });
        takeLiveOffset();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the anchor is the trigger
    }, [restoreAnchor]);

    // The header is watched: whatever changes its height moves the rows below
    // it — bounded, the scroll margin follows; unbounded, the offset re-samples.
    const [headerEl, setHeaderEl] = useState<HTMLDivElement | null>(null);
    useLayoutEffect(() => {
        if (headerEl === null || typeof ResizeObserver === "undefined") return undefined;
        const ro = new ResizeObserver(() => {
            if (bounded) setItemsOffset(itemsRef.current?.offsetTop ?? 0);
            else resample.current?.();
        });
        ro.observe(headerEl);
        return () => ro.disconnect();
    }, [headerEl, bounded]);

    // While an unbounded frame below scale does not yet know whether its host
    // bounds it (#1805), keep every row's height on the rows' box so the host
    // measures the whole canvas, while mounting only the rows that fill
    // `mountHeight` (`0` mounts none).
    const capped = !bounded && !atScale && mountHeight !== undefined;
    let cappedTotal = 0;
    let cappedCount = 0;
    if (capped) {
        for (let i = 0; i < count; i++) cappedTotal += estimate(i);
        if (mountHeight > 0) {
            let y = 0;
            while (cappedCount < count && y < mountHeight) {
                y += estimate(cappedCount);
                cappedCount++;
            }
        }
    }

    // Rows in flow — an unbounded frame below scale mounts them all, or those
    // within `mountHeight` while undecided.
    const rowsInFlow = (n: number) => Array.from({ length: n }, (_unused, i) => (
        <RowContent key={getItemKey !== undefined ? getItemKey(i) : i} index={i} render={renderRow} />
    ));

    // Unbounded below scale with nothing to watch: preserve the exact
    // grow-to-content flow (no scroll, no virtualization) so content-sized
    // output is unchanged.
    if (!bounded && !watching) {
        const wrap = capped || overlay !== undefined || rowsProps !== undefined || rowsRef !== undefined;
        return (
            <RowsScrollContext.Provider value={rowsScroll}>
                <Box {...rootProps} ref={rootRef} css={rootCss}>
                    {header}
                    {!wrap ? rowsInFlow(count) : (
                        // The overlay's box: the rows, and nothing else.
                        <Box ref={setRows} position={overlay !== undefined ? "relative" : undefined}
                            style={capped ? { minHeight: `${cappedTotal}px` } : undefined}
                            minWidth={capped ? minWidth : undefined}
                            data-virtual-extent={capped ? cappedTotal : undefined} {...rowsProps}>
                            {rowsInFlow(capped ? cappedCount : count)}{overlay}
                        </Box>
                    )}
                    {footer}
                </Box>
            </RowsScrollContext.Provider>
        );
    }

    const items = virtualized ? virtualizer.getVirtualItems() : [];
    // Rows are translated inside the items container, less the scroll margin
    // their starts carry.
    const total = virtualized ? virtualizer.getTotalSize() : 0;
    // A bounded frame's rows are laid out in a box no taller than a browser lays an element out, and drawn as far above
    // their places as its shift says (`scroll-extent.ts`): none, for rows the box holds.
    const box = bounded ? extent.resize(total) : total;
    const shift = bounded ? extent.shift : 0;
    // The fixed-row window's ONE column, translated to its first row. An
    // overlay is drawn INSIDE it, offset back to the rows' own origin: the
    // column's transform makes it a stacking context, so an overlay beside it
    // would paint over everything the rows draw, whatever their z-index, and
    // inside it what the overlay draws interleaves with what the rows draw —
    // the Plan's links under its row controls and its now line (#1258).
    // Measured rows are translated one by one, a context apiece, so beside
    // them, and while no row is mounted, the overlay stays the rows' sibling.
    const columnTop = items.length > 0 ? items[0]!.start - margin : 0;
    const overlayInColumn = !measureRows && items.length > 0;
    // A frame with sections (#1568): bounded, its rows measured — and where the heads of the sections this window falls
    // in stick.
    const sectioned = bounded && measureRows && sections !== undefined;
    const stuck = new Map<number, StuckRow>();
    if (sectioned && items.length > 0) {
        for (const section of sectionsOver(sections, items[0]!.index, items[items.length - 1]!.index)) {
            for (const [i, at] of stickOf(section).rows) stuck.set(i, at);
        }
    }
    const placeRow = (item: VirtualItem) => {
        if (!sectioned) {
            return <MeasuredRow key={item.key} index={item.index} top={item.start - margin} shift={shift} render={renderRow} measure={virtualizer.measureElement} />;
        }
        const row = <RowTopContext.Provider value={item.start - margin}><RowContent index={item.index} render={renderRow} /></RowTopContext.Provider>;
        // The row's place, which the frame moves — a stuck head row's, its rail, taking no pointer below the row — and
        // in it the row itself, measured, sticking under the header and the stuck rows above it, which the host's recipe
        // paints. The place is its top, never a transform, which a stuck row's offset would be worked out before (the
        // module docs); isolated, a stacking context as a transform made it. It names what covers the row — the header,
        // and the stuck rows over it or, stuck, above it — which the row's elements scroll into view clear of.
        const at = stuck.get(item.index);
        const cover = itemsOffset + (at !== undefined ? at.top : headOver(item.index));
        return (
            <Box key={item.key} data-slot="virtualRow" data-virtual-stuck={at !== undefined ? "" : undefined}
                position="absolute" left="0" width="100%" isolation="isolate" pointerEvents={at !== undefined ? "none" : undefined}
                style={{ top: `${item.start - margin - shift}px`, "--virtual-cover": `${cover}px`, ...(at !== undefined ? { height: `${at.rail}px`, zIndex: 1 } : {}) } as CSSProperties}>
                <Box data-index={item.index} ref={virtualizer.measureElement} position={at !== undefined ? "sticky" : undefined}
                    pointerEvents={at !== undefined ? "auto" : undefined}
                    style={at !== undefined ? { top: `${itemsOffset + at.top}px` } : undefined}>
                    {row}
                </Box>
            </Box>
        );
    };
    const virtualWindow = () => (
        <Box ref={setRows} position="relative" style={{ height: `${box}px` }} minWidth={minWidth} css={sectioned ? COVERED_ROWS_CSS : undefined}
            // The rows' own extent, as data, however tall the box they are
            // laid out in: what a DOM test holds geometry to.
            data-virtual-extent={total} {...rowsProps}>
            {measureRows ? (
                items.map(placeRow)
            ) : items.length > 0 && (
                // Fixed-row window: ONE translated normal-flow column.
                // Adjacent rows share edges inside a single layer, so row
                // backgrounds (hover, match highlight) cannot rasterize
                // hairline seams between rows — per-row transformed
                // layers can, whenever fractional zoom / devicePixelRatio
                // puts some rows' offsets on fractional device pixels
                // (#533).
                <Box
                    position="absolute"
                    top="0"
                    left="0"
                    width="100%"
                    style={{ transform: `translateY(${columnTop - shift}px)` }}
                >
                    {items.map((item) => <FixedRow key={item.key} index={item.index} top={item.start - margin} render={renderRow} />)}
                    {overlay !== undefined && overlay !== null && (
                        // The rows' box, in the column: back at the rows' top,
                        // as tall as all of them. It takes no pointer — what the
                        // overlay draws says what does.
                        <Box position="absolute" left="0" width="100%" pointerEvents="none" data-virtual-overlay=""
                            style={{ top: `${-columnTop}px`, height: `${total}px` }}>
                            {overlay}
                        </Box>
                    )}
                </Box>
            )}
            {!overlayInColumn && overlay}
        </Box>
    );
    // The window's own first row: the stuck head mounted before it is no row of the range (#1568).
    const windowFrom = Math.max(0, (virtualizer.range?.startIndex ?? 0) - overscan);
    const reporter = onRangeChange !== undefined && virtualized && (
        <RangeReporter
            virtualizer={virtualizer}
            startIndex={(items.find((item) => item.index >= windowFrom) ?? items[0])?.index ?? 0}
            endIndex={items[items.length - 1]?.index ?? 0}
            // At rest as soon as the scroll shows intent (CL6), whatever the virtualizer still says — read as the
            // virtualizer's own flag is, off what the scroll's observer has set.
            isScrolling={virtualizer.isScrolling && !intent.settled}
            read={read}
            margin={margin}
            onRangeChange={onRangeChange}
        />
    );

    // Unbounded and watching — still the grow-to-content flow, header in flow.
    // At scale the rows are the ancestor's virtual window; below it every row
    // renders and the virtualizer only watches which of them are on screen.
    if (!bounded) {
        return (
            <RowsScrollContext.Provider value={rowsScroll}>
                {/* At scale the frame anchors its rows itself (#878): none of them is the ancestor's to anchor on — the
                    focused one least of all, which a landing moves (#1398). */}
                <Box {...rootProps} ref={rootRef} css={anchoring ? { ...rootCss, overflowAnchor: "none" } : rootCss}
                    data-virtual-rows={atScale ? "ancestor" : "watched"}>
                    {header !== undefined && <Box ref={setHeaderEl}>{header}</Box>}
                    {atScale ? virtualWindow() : (
                        <Box ref={setRows} position={overlay !== undefined ? "relative" : undefined}
                            style={capped ? { minHeight: `${cappedTotal}px` } : undefined}
                            minWidth={capped ? minWidth : undefined}
                            data-virtual-extent={capped ? cappedTotal : total} {...rowsProps}>
                            {rowsInFlow(capped ? cappedCount : count)}
                            {overlay}
                        </Box>
                    )}
                    {footer}
                    {reporter}
                </Box>
            </RowsScrollContext.Provider>
        );
    }

    // The row at the top of the view, just under the header (item starts carry the header's height as the scroll
    // margin) — what the sticky strip is drawn from.
    const top = sticky !== undefined ? virtualizer.getVirtualItemForOffset((virtualizer.scrollOffset ?? 0) + margin)?.index : undefined;
    const stickyNode = sticky !== undefined && top !== undefined ? sticky(top) : null;

    return (
        <RowsScrollContext.Provider value={rowsScroll}>
        <Box
            {...rootProps}
            ref={(el: HTMLDivElement | null) => {
                scrollRef.current = el;
                if (scrollElRef !== undefined) scrollElRef.current = el;
            }}
            // `display:block` overrides any flex-column root recipe — a flex
            // item's default shrink would collapse the total-size spacer and
            // break the scroll. `overflowY:auto` (after rootCss) becomes the
            // virtualizer's scroll axis; horizontal overflow is inherited from
            // rootCss when the collection sets it.
            css={{
                ...rootCss,
                display: "block",
                overflowY: "auto",
                // A frame that anchors its own scroll (#878) is the only one to: the browser's scroll anchoring, left on,
                // anchors on the focused element first — a row, or a run not read that a click focused — and a window
                // landing that moves it moves the view by itself (#1398).
                ...(anchoring ? { overflowAnchor: "none" } : {}),
                minHeight: "0",
                ...(fillParent === true ? { flex: "1 1 auto" } : {}),
                ...virtualScrollbarCss,
            }}
            height={fillParent === true ? undefined : h}
            maxHeight={fillParent === true ? undefined : mh}
            onScroll={onScroll}
            data-virtual-rows="bounded"
        >
            {header !== undefined && (
                // Opaque wash: scrolled rows must never paint through the
                // pinned header (not every collection's header cells carry
                // their own background).
                <Box ref={setHeaderEl} position="sticky" top="0" zIndex={headerZIndex} minWidth={minWidth} background="bg.surface">
                    {header}
                </Box>
            )}
            {stickyNode !== null && (
                // Zero height, pinned just under the header: the strip draws
                // over the rows without moving them (the rows' offset — the
                // scroll margin — is the header's alone), below the header.
                <Box position="sticky" height="0" style={{ top: `${itemsOffset}px`, zIndex: headerZIndex - 1 }}
                    minWidth={minWidth} data-virtual-sticky="">
                    {stickyNode}
                </Box>
            )}
            {virtualWindow()}
            {footer}
            {reporter}
        </Box>
        </RowsScrollContext.Provider>
    );
}

/** Reports the mounted range in an effect, so the callback fires AFTER commit
 *  and a reader that responds by setting state cannot re-enter the render —
 *  again whenever the scroll's intent asks it to be read (CL6), though the
 *  range has not moved. */
function RangeReporter({ virtualizer, startIndex, endIndex, isScrolling, read, margin, onRangeChange }: {
    virtualizer: Rows;
    startIndex: number;
    endIndex: number;
    isScrolling: boolean;
    /** Bumped each time the scroll's intent asks for a read. */
    read: number;
    /** The scroll margin the item starts carry: a bounded frame's pinned header's height, which covers the view's top. */
    margin: number;
    onRangeChange: (
        range: { startIndex: number; endIndex: number },
        isScrolling: boolean,
        center?: { index: number; withinPx: number },
        shown?: { startIndex: number; endIndex: number },
    ) => void;
}): null {
    useEffect(() => {
        // The center is resolved AT REPORT TIME from the live scroll offset,
        // never from render-captured values: a scrollbar drag deep inside one
        // huge item (a paged collection's unloaded band) never changes the
        // mounted range, so the values captured when the range last moved are
        // stale by the scroll-end report — the one an idle-gated reader acts
        // on (#612). The center is on screen by definition, so its item is
        // always among the mounted ones.
        const offset = virtualizer.scrollOffset ?? 0;
        const height = virtualizer.scrollRect?.height ?? 0;
        const centerPx = offset + height / 2;
        const items = virtualizer.getVirtualItems();
        const item = items.find((it: VirtualItem) => centerPx >= it.start && centerPx < it.end);
        // The items the view shows, read as the center is: those meeting it from under the pinned header to its foot
        // — every one of them mounted, as the overscan beside them may not be shown (#1039).
        const showing = items.filter((it: VirtualItem) => it.end > offset + margin && it.start < offset + height);
        const first = showing[0];
        const last = showing[showing.length - 1];
        onRangeChange(
            { startIndex, endIndex },
            isScrolling,
            item !== undefined ? { index: item.index, withinPx: centerPx - item.start } : undefined,
            first !== undefined && last !== undefined ? { startIndex: first.index, endIndex: last.index } : undefined,
        );
    }, [startIndex, endIndex, isScrolling, read, margin, onRangeChange, virtualizer]);
    return null;
}
