/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Pure geometry for the slice brush gesture (#192) — shared by the
 * `Slice.Rail` brush strip and the Plan's horizon brush.
 *
 * A brush drag runs a small mode machine resolved at pointer-down
 * against the applied window (d3-brush conventions):
 *
 *   - `draw`       — pointer landed on empty track: drag out a new window.
 *   - `move`       — pointer landed inside the window: slide it, width
 *                    preserved, clamped to the domain.
 *   - `resize-lo`/`resize-hi` — pointer landed on an edge hot zone: drag
 *                    that bound; crossing the opposite edge swaps cleanly.
 *
 * Everything here is track-pixel arithmetic — no DOM, no East values —
 * so the interaction semantics are unit-testable in isolation. The
 * host components own px↔domain mapping and the actual `setRange`.
 *
 * @packageDocumentation
 */

/** Interaction mode for a brush drag, resolved at pointer-down. */
export type BrushMode = "draw" | "move" | "resize-lo" | "resize-hi";

/** A window in track pixels (`0 ≤ lo ≤ hi ≤ track width`). */
export interface BrushWindowPx {
    /** Left bound, px from the track's left edge. */
    lo: number;
    /** Right bound, px from the track's left edge. */
    hi: number;
}

/** In-flight state of a brush drag, captured at pointer-down. */
export interface BrushDrag {
    /** Gesture resolved by {@link brushHitTest} at pointer-down. */
    mode: BrushMode;
    /** Pointer-down x (track px). */
    start: number;
    /** Latest pointer x (track px). */
    current: number;
    /** Track width at pointer-down (px). */
    width: number;
    /** The applied window at pointer-down (px), if any. */
    win: BrushWindowPx | undefined;
}

/** Half-width of the edge-resize hot zone (px either side of a bound): a zone 20 wide, a press within 10 of an edge (#1438, #1819). */
export const BRUSH_HANDLE_PX = 10;

/** The same on a coarse pointer: a zone 24 wide, a press within 12 of an edge (#1438). */
export const BRUSH_HANDLE_COARSE_PX = 12;

/** Pointer travel below this is a click, not a drag (px). */
export const BRUSH_CLICK_PX = 5;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Where a narrow window's edge zone sits: outside its edge, or just inside it (#1438). */
export type BrushZoneSide = "out" | "in";

/** A narrow window's edge zone: where it lies on the track, px, and on which side of its edge (#1438). */
export interface BrushZone {
    /** Its left end, px from the track's. */
    from: number;
    /** Its right end. */
    to: number;
    /** Outside its edge, or against the track's end just inside it. */
    side: BrushZoneSide;
}

/**
 * Whether a window is narrower than its two edge zones side by side, which
 * then sit beside its edges rather than on them (#1438).
 *
 * @param win - The window in track px
 * @param handlePx - Half-width of each edge zone
 * @returns Whether it is narrow
 */
export function brushNarrow(win: BrushWindowPx, handlePx: number = BRUSH_HANDLE_PX): boolean {
    return win.hi - win.lo < 4 * handlePx;
}

/**
 * Where a narrow window's two edge zones lie, the strip drawing each tab
 * over its zone (#1438): outside its edge, so a press inside the window moves
 * it, unless the track's end leaves the zone no room, where it sits just
 * inside — nothing past the track. The two never overlap (#1440): a zone
 * just inside one end of the track pushes the other edge's along beside it,
 * so a window narrower than a tab still shows both, and what is drawn is
 * what is grabbed.
 *
 * @param win - The window in track px
 * @param width - The track's width (px)
 * @param handlePx - Half-width of each edge zone
 * @returns Each edge's zone
 */
export function brushZones(win: BrushWindowPx, width: number, handlePx: number = BRUSH_HANDLE_PX): { lo: BrushZone; hi: BrushZone } {
    const zone = 2 * handlePx;
    let lo: BrushZone = win.lo - zone >= 0 ? { from: win.lo - zone, to: win.lo, side: "out" } : { from: win.lo, to: win.lo + zone, side: "in" };
    let hi: BrushZone = win.hi + zone <= width ? { from: win.hi, to: win.hi + zone, side: "out" } : { from: win.hi - zone, to: win.hi, side: "in" };
    if (lo.side === "in" && hi.side === "out" && hi.from < lo.to) hi = { from: lo.to, to: lo.to + zone, side: "out" };
    if (hi.side === "in" && lo.side === "out" && lo.to > hi.from) lo = { from: hi.from - zone, to: hi.from, side: "out" };
    return { lo, hi };
}

/**
 * Where a window's edge zones lie at the track's ends, for a window as wide
 * as its two zones side by side or wider (#1680's review): an edge whose
 * centred zone would pass its end of the track has its zone just inside it,
 * as a narrow window's does ({@link brushZones}), its tab drawn over it.
 * Nothing of the strip then lies past its track, where its host may have a
 * control of its own — the Plan's resource column's resize stands at its
 * horizon's start — and a press anywhere on a tab grabs its edge. An edge
 * with room either side keeps its zone centred on it, and has none here.
 *
 * @param win - The window in track px
 * @param width - The track's width (px)
 * @param handlePx - Half-width of each edge zone
 * @returns The zone of each edge at an end of the track
 */
export function brushEndZones(win: BrushWindowPx, width: number, handlePx: number = BRUSH_HANDLE_PX): { lo?: BrushZone; hi?: BrushZone } {
    const zone = 2 * handlePx;
    return {
        ...(win.lo - handlePx < 0 ? { lo: { from: win.lo, to: win.lo + zone, side: "in" as const } } : {}),
        ...(win.hi + handlePx > width ? { hi: { from: win.hi - zone, to: win.hi, side: "in" as const } } : {}),
    };
}

/**
 * Resolves which gesture a pointer-down at `x` starts against the applied
 * window. Edge hot zones win over the window interior; no window (or a
 * pointer outside it) means a fresh draw. A window narrower than its two
 * zones side by side sets each zone beside its edge ({@link brushZones}),
 * so a press inside it still moves it (#1438); a wider window's edge at an
 * end of the track has its zone just inside it ({@link brushEndZones}).
 *
 * @param x - Pointer-down position (track px)
 * @param win - The applied window in track px, if any
 * @param width - The track's width (px)
 * @param handlePx - Half-width of each edge hot zone
 * @returns The drag mode the gesture runs in
 */
export function brushHitTest(x: number, win: BrushWindowPx | undefined, width: number, handlePx: number = BRUSH_HANDLE_PX): BrushMode {
    if (win === undefined) return "draw";
    if (brushNarrow(win, handlePx)) {
        const zones = brushZones(win, width, handlePx);
        if (x >= zones.lo.from && x <= zones.lo.to) return "resize-lo";
        if (x >= zones.hi.from && x <= zones.hi.to) return "resize-hi";
        return x > win.lo && x < win.hi ? "move" : "draw";
    }
    const ends = brushEndZones(win, width, handlePx);
    const on = (zone: BrushZone | undefined, edge: number) => zone !== undefined ? x >= zone.from && x <= zone.to : Math.abs(x - edge) <= handlePx;
    if (on(ends.lo, win.lo)) return "resize-lo";
    if (on(ends.hi, win.hi)) return "resize-hi";
    if (x > win.lo && x < win.hi) return "move";
    return "draw";
}

/**
 * Computes the in-flight window for a drag, clamped to `[0, width]`.
 *
 * `move` preserves the window's width exactly (the shift is clamped, not
 * the bounds independently); `resize-*` moves one bound and swaps via
 * min/max when dragged past the other; `draw` spans start→current.
 *
 * @param drag - The in-flight drag state
 * @returns The window the drag currently describes (track px)
 */
export function brushDragWindow(drag: BrushDrag): BrushWindowPx {
    const { mode, start, current, width, win } = drag;
    const x = clamp(current, 0, width);
    if (mode === "move" && win !== undefined) {
        const delta = clamp(current - start, -win.lo, width - win.hi);
        return { lo: win.lo + delta, hi: win.hi + delta };
    }
    if (mode === "resize-lo" && win !== undefined) {
        return { lo: Math.min(x, win.hi), hi: Math.max(x, win.hi) };
    }
    if (mode === "resize-hi" && win !== undefined) {
        return { lo: Math.min(win.lo, x), hi: Math.max(win.lo, x) };
    }
    const s = clamp(start, 0, width);
    return { lo: Math.min(s, x), hi: Math.max(s, x) };
}

/** An edge of the window a gesture holds in place while the other moves. */
export type BrushHeld = "lo" | "hi";

/**
 * The edge a drag holds in place (#1710) — what a host keeping the window
 * within limits holds, letting the other give way: a resize holds the edge it
 * does not drag, which is the window's other end once dragged past it; a draw
 * holds the edge it started at; a move holds neither, its width kept.
 *
 * @param drag - The in-flight drag state
 * @returns The edge it holds; `undefined` for a move
 */
export function brushHeld(drag: BrushDrag): BrushHeld | undefined {
    const { mode, start, current, width, win } = drag;
    if (mode === "move") return undefined;
    const fixed = mode === "resize-lo" && win !== undefined ? win.hi : mode === "resize-hi" && win !== undefined ? win.lo : clamp(start, 0, width);
    return fixed <= clamp(current, 0, width) ? "lo" : "hi";
}

/** What a completed brush gesture should do. */
export type BrushRelease =
    | { kind: "commit"; lo: number; hi: number }
    | { kind: "clear" }
    | { kind: "noop" };

/**
 * Decides the outcome of releasing a brush drag.
 *
 * A sub-{@link BRUSH_CLICK_PX} pointer travel is a click: on empty track
 * it clears the range (the established gesture), on the window or a
 * handle it is a no-op — a click must never nuke the selection. A real
 * drag commits its window, except when its resulting width falls below
 * `minWindowPx` (default `clickPx`), which clears (d3 behaviour for an
 * emptied selection). Hosts whose snapped windows can legitimately be
 * narrower than `clickPx` (e.g. a few days on a multi-year Plan horizon)
 * pass `minWindowPx = 0` so narrowing or sliding a thin window commits
 * what was previewed rather than reverting.
 *
 * @param drag - The drag state at pointer-up
 * @param clickPx - Pointer-travel threshold separating click from drag
 * @param minWindowPx - Resulting width below which a drag clears instead of committing (default `clickPx`)
 * @returns The action the host should take
 */
export function brushRelease(drag: BrushDrag, clickPx: number = BRUSH_CLICK_PX, minWindowPx: number = clickPx): BrushRelease {
    const moved = Math.abs(drag.current - drag.start) >= clickPx;
    if (!moved) return drag.mode === "draw" ? { kind: "clear" } : { kind: "noop" };
    const w = brushDragWindow(drag);
    if (w.hi - w.lo < minWindowPx) return { kind: "clear" };
    return { kind: "commit", lo: w.lo, hi: w.hi };
}

/**
 * The cursor shown on the track while a drag in `mode` is active. At
 * rest the hover cursors come from the window / handle elements
 * themselves (recipe-styled `grab` / `ew-resize`).
 *
 * @param mode - The active drag mode
 * @returns A CSS cursor keyword
 */
export function brushCursor(mode: BrushMode): string {
    if (mode === "move") return "grabbing";
    if (mode === "draw") return "crosshair";
    return "ew-resize";
}

// ── The horizon (#1680's review) ─────────────────────────────────────────────

/**
 * The span a brush's track covers: its data's, and every window the brush holds with it — a source's range, the
 * window a canvas shows, the window an axis states — each half-open on the same numbers. A window wider than the
 * data, or past it, is still the brush's: clamped to the data's ends it drew as the whole track, or as nothing, and
 * no gesture could widen it back out.
 *
 * @param data - The data's span, `[min, end)`
 * @param windows - The windows the track holds whole, each `[from, to)`
 * @returns The track's span, `[min, end)`
 */
export function brushHorizon(data: { min: number; end: number }, windows: readonly (readonly [number, number])[]): { min: number; end: number } {
    let { min, end } = data;
    for (const [from, to] of windows) {
        min = Math.min(min, from);
        end = Math.max(end, to);
    }
    return { min, end };
}

// ── Keys (#1438) ─────────────────────────────────────────────────────────────

/** What takes a key: the start handle, the end handle, or the window between them. */
export type BrushKeyTarget = "lo" | "hi" | "window";

/** What a key does: a window to commit, as track fractions, or the range cleared. */
export type BrushKeyResult = { kind: "commit"; from: number; to: number } | { kind: "clear" };

/**
 * What a key does from a focused handle or the window (#1438). An arrow moves
 * a handle, or both edges of the window, one period — ten under Shift; Home
 * and End take a handle to its end of the track, and the window to the
 * track's ends, its width kept; Escape clears the range. A handle stays a
 * period short of the other, and nothing leaves the track.
 *
 * @param key - The key, as a keyboard event names it
 * @param shift - Whether Shift is held
 * @param target - What has the focus
 * @param win - The applied window, as track fractions
 * @param step - Moves a fraction by whole periods, either way
 * @returns What the key does; `undefined` for a key the brush does not take
 */
export function brushKey(key: string, shift: boolean, target: BrushKeyTarget, win: { from: number; to: number }, step: (f: number, periods: number) => number): BrushKeyResult | undefined {
    if (key === "Escape") return { kind: "clear" };
    const unit = (f: number, n: number) => clamp(step(f, n), 0, 1);
    const width = win.to - win.from;
    const commit = (from: number, to: number): BrushKeyResult => ({ kind: "commit", from, to });
    if (key === "ArrowLeft" || key === "ArrowRight") {
        const n = (key === "ArrowLeft" ? -1 : 1) * (shift ? 10 : 1);
        if (target === "lo") return commit(Math.min(unit(win.from, n), unit(win.to, -1)), win.to);
        if (target === "hi") return commit(win.from, Math.max(unit(win.to, n), unit(win.from, 1)));
        // At the track's end the window stops, its width kept — reached, not only passed: a host's step that clamps
        // there (the Plan's does) never passes it, and the window would narrow a period a press (#1440).
        const from = step(win.from, n);
        const to = step(win.to, n);
        if (from <= 0) return commit(0, width);
        if (to >= 1) return commit(1 - width, 1);
        return commit(from, to);
    }
    if (key === "Home") {
        if (target === "lo") return commit(0, win.to);
        if (target === "hi") return commit(win.from, unit(win.from, 1));
        return commit(0, width);
    }
    if (key === "End") {
        if (target === "lo") return commit(unit(win.to, -1), win.to);
        if (target === "hi") return commit(win.from, 1);
        return commit(1 - width, 1);
    }
    return undefined;
}

/**
 * The edge a key holds in place (#1710), as {@link brushHeld} names a drag's: a handle's key holds the other handle's
 * edge; the window's moves both, holding neither.
 *
 * @param target - What has the focus
 * @returns The edge it holds; `undefined` for the window
 */
export function brushKeyHeld(target: BrushKeyTarget): BrushHeld | undefined {
    return target === "lo" ? "hi" : target === "hi" ? "lo" : undefined;
}

// ── The histogram's bars (#1438) ─────────────────────────────────────────────

/** A bucket of the histogram: where it starts and ends on the track, as fractions, and its count. */
export interface BrushBucketSpan {
    /** Its start, a fraction of the track. */
    from: number;
    /** Its end. */
    to: number;
    /** What it counts. */
    count: number;
}

/** A bar as the strip draws it: its bucket, and its place and size in whole track pixels. */
export interface BrushBar {
    /** Its bucket's place among the buckets. */
    index: number;
    /** Its left edge, px from the track's. */
    x: number;
    /** Its width, px. */
    width: number;
    /** Its height, px from the track's bottom. */
    height: number;
    /** Its bucket's count. */
    count: number;
}

/**
 * The bars of a histogram on a track (#1438). The pitch is the narrowest
 * bucket's between its whole-pixel edges; an end bucket sets none, as the
 * horizon may clip it to a sliver: with no bucket between the two ends, the
 * wider end's does (#1732). Where the pitch has room for a bar and its gap —
 * 1px, 2px from 8px a bucket — every bar is one width, the pitch less the gap,
 * at its slot's start; a short slot's bar, or an end bucket the horizon clips,
 * keeps the gap to the next slot's start. A bar's height is linear to the
 * largest bucket, up to `barMax`, a non-zero bucket's at least 2; a zero draws
 * none.
 *
 * A pitch under 2px has no room for a bar and its gap, and the whole track
 * then draws flush ({@link flushBars}) — its wider buckets too, as months of
 * about 2px each do once a February rounds to 1 — so a long horizon on a narrow
 * track, six years by the week on a tablet's, still draws its outline: with
 * every bar's width its pitch less the gap, such a track drew none.
 *
 * @param buckets - The buckets, in order along the track
 * @param trackPx - The track's width, px
 * @param barMax - The tallest a bar draws, px
 * @returns The bars, in order along the track: one for each bucket counting anything that has room for one; drawn flush,
 * one for each run of counting buckets on the same pixels
 */
export function brushBars(buckets: readonly BrushBucketSpan[], trackPx: number, barMax: number): BrushBar[] {
    if (!(trackPx > 0) || buckets.length === 0) return [];
    const max = buckets.reduce((m, b) => Math.max(m, b.count), 0);
    if (!(max > 0)) return [];
    // The pitch: the narrowest bucket between its whole-pixel edges, so every bar is one width with its gap kept; an end
    // bucket, which the horizon may clip, sets none — with no bucket between the two ends, the wider end's, the one it
    // clips least: four weeks from 5 October by the month are October's 27 days and the 1st of November, whose sliver
    // would set every bar to a few pixels (#1732).
    const slot = (b: BrushBucketSpan) => Math.round(b.to * trackPx) - Math.round(b.from * trackPx);
    const pitch = buckets.length > 2
        ? buckets.slice(1, -1).reduce((least, b) => Math.min(least, slot(b)), Infinity)
        : buckets.reduce((most, b) => Math.max(most, slot(b)), 0);
    const gap = pitch >= 8 ? 2 : 1;
    if (pitch - gap < 1) return flushBars(buckets, trackPx, barMax, max);
    const width = pitch - gap;
    const bars: BrushBar[] = [];
    buckets.forEach((b, index) => {
        if (!(b.count > 0)) return;
        const x = Math.round(b.from * trackPx);
        const room = Math.round(b.to * trackPx) - x - gap;
        const w = Math.min(width, room);
        if (w <= 0) return;
        const height = Math.max(2, Math.round((b.count / max) * barMax));
        bars.push({ index, x, width: w, height, count: b.count });
    });
    return bars;
}

/**
 * The bars of buckets too close for a gap between them: each from its
 * whole-pixel start to its slot's end, a pixel at least, so the bars stand
 * flush and the histogram keeps its outline — as a histogram's bars too thin
 * for their gap draw (ruled 4 Nov 2026). Buckets on the same pixels draw as
 * one bar over them all, the largest count's: no count is added to another's,
 * and no bar stands over another. Nothing is drawn past the track's last
 * pixel: a last bucket the horizon clips to under half a pixel shares that
 * pixel with the bar before it.
 *
 * @param buckets - The buckets, in order along the track
 * @param trackPx - The track's width, px
 * @param barMax - The tallest a bar draws, px
 * @param max - The largest bucket's count, above zero
 * @returns The bars, in order along the track: one for each run of counting buckets on the same pixels
 */
function flushBars(buckets: readonly BrushBucketSpan[], trackPx: number, barMax: number, max: number): BrushBar[] {
    const last = Math.max(0, Math.ceil(trackPx) - 1);
    const bars: BrushBar[] = [];
    buckets.forEach((b, index) => {
        if (!(b.count > 0)) return;
        const x = Math.min(Math.round(b.from * trackPx), last);
        const end = Math.max(x + 1, Math.round(b.to * trackPx));
        const height = Math.max(2, Math.round((b.count / max) * barMax));
        const before = bars[bars.length - 1];
        if (before !== undefined && before.x + before.width > x) {
            // The bar before already stands on this bucket's pixel: one bar over both, the larger count's — compared by
            // the counts, as heights a 2px floor rounds alike would keep the smaller.
            const width = Math.max(before.x + before.width, end) - before.x;
            bars[bars.length - 1] = b.count > before.count ? { index, x: before.x, width, height, count: b.count } : { ...before, width };
            return;
        }
        bars.push({ index, x, width: end - x, height, count: b.count });
    });
    return bars;
}

/**
 * The bucket a pointer at `x` is over (#1438): the one whose bar is drawn
 * there — where buckets share a pixel, the one its bar stands for, so the
 * hover says the count the bar shows — else the one whose slot holds it, its
 * start in it and its end not.
 *
 * @param x - The pointer, px from the track's left edge
 * @param trackPx - The track's width, px
 * @param buckets - The buckets
 * @param bars - The bars drawn of them ({@link brushBars}), at their places in px from the track's left edge
 * @returns Its place among the buckets; `undefined` off the track
 */
export function brushBucketAt(x: number, trackPx: number, buckets: readonly BrushBucketSpan[], bars: readonly BrushBar[] = []): number | undefined {
    if (!(trackPx > 0) || x < 0 || x >= trackPx) return undefined;
    const bar = bars.find((b) => x >= b.x && x < b.x + b.width);
    if (bar !== undefined) return bar.index;
    const f = x / trackPx;
    const i = buckets.findIndex((b) => f >= b.from && f < b.to);
    return i < 0 ? undefined : i;
}
