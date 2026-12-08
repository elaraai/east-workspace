/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * The canvas body as the virtualizer sees it: the items (rows, a links focus's
 * bands, the unloaded runs of a paged source, failed windows), their exact
 * heights and identities, where a search or the diagnostics chip asks it to
 * scroll, and the viewport reported back to the paging driver.
 *
 * @packageDocumentation
 */

import { useCallback, useMemo, useRef } from "react";
import {
    bodyItemKey, firstDiagnosticItem, focusBodyItems, focusGathers, placeFailures, rowHeight,
    type PlanBand, type PlanBodyItem, type PlanDerived, type PlanFocusCtx, type PlanRowIndex, type PlanRowValue, type PlanWindowFailure, type VisibleRow,
} from "../model.js";
import { planGeometry } from "../geometry.js";
import { appendAll } from "../reductions.js";
import type { RowKey } from "../plan-state.js";
import type { PlanController, PlanNavAlign, PlanPagingSnapshot, PlanScrollTarget } from "../controller/index.js";
import type { PlanPagedBlock, PlanRowOrigin } from "../controller/paging.js";
import type { PlanViewportAt } from "../use-plan-paging.js";

/** The body items, and what the frame measures and keys them by. */
export interface PlanBody {
    items: readonly PlanBodyItem[];
    /** The exact height of every item — the frame's sizes AND what each item
     *  renders at (#812). */
    heights: readonly number[];
    /** Each item's identity, so a row keeps its instance wherever it moves. */
    itemKey: (i: number) => string;
}

/**
 * The body's items — BLOCK AFTER BLOCK (#823), each block's rows in stream
 * order: a paged block's resident windows as one slab between its bands, with
 * each failed window's band in its seam, and a fixed block's rows once.
 *
 * @remarks
 * A paged block's bands stand for its unloaded windows, sized by its own
 * ledger, so the rows that replace one occupy the same space and nothing below
 * it moves (#577). A block nested under a section's header draws nothing —
 * no rows, no bands — while that header is collapsed or hidden, as its rows
 * would not.
 *
 * A links focus (#1680's review) gathers its family under its role bands, and
 * folds every other row into one band after them ({@link focusBodyItems}):
 * opened, it holds the body as it draws with no focus, less the rows gathered.
 *
 * @param visible - The visible rows
 * @param index - The row index
 * @param blocks - A paged canvas's blocks (`[]` inline — nothing unloaded)
 * @param origin - Which block and window each paged row came from
 * @param focusCtx - Which row is focused
 * @param placed - Whether the canvas has placed a row it does not hold (a paged source's evicted window's)
 * @param lanes - The rules a links focus opens for its lanes, and their tracks' heights ({@link focusBodyItems})
 * @returns The items
 */
/** One item emitted in DFS order by `PlanTreeDriver` (rows interleaved with mid-tree unloaded/failed bands). */
export type PlanTreeBodyEntry =
    | { readonly kind: "row"; readonly row: PlanRowValue }
    | { readonly kind: "band"; readonly band: PlanBand }
    | { readonly kind: "failed"; readonly failure: PlanWindowFailure };

export function planBodyItems(
    visible: readonly VisibleRow[],
    index: PlanRowIndex,
    blocks: readonly PlanPagedBlock[],
    origin: ReadonlyMap<string, PlanRowOrigin>,
    focusCtx: PlanFocusCtx | undefined,
    placed?: (key: RowKey) => boolean,
    lanes?: ReadonlyMap<number, number>,
    treeItems?: readonly PlanTreeBodyEntry[],
): PlanBodyItem[] {
    const links = focusCtx?.kind === "links" ? focusCtx.links : undefined;
    if (focusCtx === undefined || links === undefined) {
        return treeItems !== undefined ? laidOutTree(visible, treeItems) : laidOut(visible, blocks, origin);
    }
    const others = links.others
        ? (treeItems !== undefined
            ? laidOutTree(visible.filter((v) => !focusGathers(focusCtx, v.row.key)), treeItems)
            : laidOut(visible.filter((v) => !focusGathers(focusCtx, v.row.key)), blocks, origin))
        : [];
    return focusBodyItems(index, focusCtx.key, links.family, { open: links.others, items: others }, placed, lanes);
}

/** Interleaved tree body items (`Plan.series.tree`), filtered by the current visibility walk (respecting grain, pins, and folds). */
function laidOutTree(visible: readonly VisibleRow[], treeItems: readonly PlanTreeBodyEntry[]): PlanBodyItem[] {
    const visibleByKey = new Map(visible.map((v) => [v.row.key, v] as const));
    const out: PlanBodyItem[] = [];
    for (const entry of treeItems) {
        if (entry.kind === "row") {
            const v = visibleByKey.get(entry.row.key);
            if (v !== undefined) out.push({ kind: "row", row: v });
            continue;
        }
        const parentKey = entry.kind === "band" ? entry.band.parentKey : entry.failure.parentKey;
        if (parentKey !== undefined) {
            const parent = visibleByKey.get(parentKey);
            if (parent === undefined || parent.collapsed) continue;
        }
        out.push(entry.kind === "band" ? { kind: "band", band: entry.band } : { kind: "failed", failure: entry.failure });
    }
    return out;
}

/** The body's rows block after block, each paged block's between its bands and with its failed windows in its seams. */
function laidOut(
    visible: readonly VisibleRow[],
    blocks: readonly PlanPagedBlock[],
    origin: ReadonlyMap<string, PlanRowOrigin>,
): PlanBodyItem[] {
    // A block's rows are contiguous in the stream, so its visible rows are too.
    const perBlock = new Map<number, VisibleRow[]>();
    for (const v of visible) {
        const list = perBlock.get(v.row.block);
        if (list !== undefined) list.push(v);
        else perBlock.set(v.row.block, [v]);
    }
    const itemsOf = (rows: readonly VisibleRow[]): PlanBodyItem[] => rows.map((row) => ({ kind: "row", row }));
    const out: PlanBodyItem[] = [];
    if (blocks.length === 0) {
        // Inline: the blocks one after another, nothing unloaded.
        for (const rows of perBlock.values()) appendAll(out, itemsOf(rows));
        return out;
    }
    const visibleByKey = new Map(visible.map((v) => [v.row.key, v]));
    const windowOf = (key: RowKey): number | undefined => origin.get(key)?.w;
    for (const b of blocks) {
        // Under a header that is folded or hidden, the block draws nothing.
        if (b.parent !== undefined) {
            const header = visibleByKey.get(b.parent);
            if (header === undefined || header.collapsed) continue;
        }
        // A window whose read failed is ONE band where its rows would be
        // (#811) — every other window keeps landing around it.
        const core = placeFailures(itemsOf(perBlock.get(b.index) ?? []), b.failures, windowOf);
        if (b.head !== undefined) out.push({ kind: "band", band: b.head });
        appendAll(out, core);
        if (b.tail !== undefined) out.push({ kind: "band", band: b.tail });
    }
    return out;
}

/**
 * The rows that close an open group — each the last visible member of a
 * parent drawn open (#949): it carries the group's closing rule, so the rows
 * after it read as outside it.
 *
 * @remarks
 * Walks the body in order with the depths of the parents still open. A row at
 * or above an open parent's depth ends that parent at the row before it —
 * when that row is one of its members (a parent with nothing visible under it
 * closes nothing). An unloaded band or a failed window breaks the walk: a
 * group whose members run into a band has no end on the canvas yet. A links
 * focus's band (#1680's review) closes the band before it at its last row, and
 * a role's band opens over the rows it gathers, one level in; the others'
 * opens over nothing, its rows at their own levels. A lane band between two
 * rows it gathers is room between them, and changes nothing. The last row
 * closes every parent still open.
 *
 * @param items - The body items, in order
 * @returns The keys of the rows that end a group
 */
export function groupEndsOf(items: readonly PlanBodyItem[]): ReadonlySet<RowKey> {
    const ends = new Set<RowKey>();
    const open: number[] = [];
    let last: VisibleRow | undefined;
    const close = (depth: number) => {
        while (open.length > 0 && open[open.length - 1]! >= depth) {
            const parent = open.pop()!;
            if (last !== undefined && last.depth > parent) ends.add(last.row.key);
        }
    };
    for (const item of items) {
        if (item.kind === "focus") {
            close(-1);
            last = undefined;
            if (item.band.role !== "others") open.push(0);
            continue;
        }
        if (item.kind === "lanes") continue;
        if (item.kind !== "row") {
            const bandDepth = item.kind === "band" ? item.band.depth : item.failure.depth;
            if (bandDepth !== undefined) {
                // A mid-tree band (`Plan.series.tree`) stands for unloaded rows at `bandDepth`:
                // close groups at or below `bandDepth` while keeping open ancestor groups (`< bandDepth`) open.
                while (open.length > 0 && open[open.length - 1]! >= bandDepth) open.pop();
            } else {
                open.length = 0;
            }
            last = undefined;
            continue;
        }
        const v = item.row;
        close(v.depth);
        if (!v.collapsed) open.push(v.depth);
        last = v;
    }
    close(-1);
    return ends;
}

/**
 * The body items and their geometry.
 *
 * @param visible - The visible rows
 * @param index - The row index
 * @param derived - The derivations (heights read them)
 * @param paging - The paged source's blocks and where each row came from (inline: idle)
 * @param focusCtx - Which row is focused
 * @param heightCtx - The same, with the expand clamp
 * @param dense - The declared density
 * @param chartsExpanded - The user's expanded chart rows
 * @param placed - Whether the canvas has placed a row it does not hold — read as the paging moves, which renews the items
 * @param lanes - The rules a links focus opens for its lanes, and their tracks' heights ({@link focusBodyItems})
 * @returns The body
 */
export function usePlanBody(
    visible: readonly VisibleRow[],
    index: PlanRowIndex,
    derived: PlanDerived,
    paging: PlanPagingSnapshot,
    focusCtx: PlanFocusCtx | undefined,
    heightCtx: PlanFocusCtx | undefined,
    dense: boolean,
    chartsExpanded: ReadonlySet<RowKey>,
    placed?: (key: RowKey) => boolean,
    lanes?: ReadonlyMap<number, number>,
    treeItems?: readonly PlanTreeBodyEntry[],
): PlanBody {
    const { blocks, origin } = paging;
    const items = useMemo<readonly PlanBodyItem[]>(
        () => planBodyItems(visible, index, blocks, origin, focusCtx, placed, lanes, treeItems),
        [focusCtx, visible, index, blocks, origin, placed, lanes, treeItems]);
    // The height SIGNATURE (#812): a row's kind, the density, a chart's toggle,
    // a focus and the expand clamp all reach it, so any of them changing a
    // height re-measures the frame — and a selection, which reaches none of
    // its inputs, re-measures nothing. A links focus's band is a group band's height, or, where its lane tracks need
    // more, their height over its rule; a lane band is its tracks'.
    const heights = useMemo(() => items.map((item) => {
        if (item.kind === "focus") {
            const g = planGeometry(dense);
            return Math.max(g.group, item.band.lanes !== undefined ? item.band.lanes.px + g.rule : 0);
        }
        if (item.kind === "lanes") return item.lanes.px;
        if (item.kind === "band") return Math.max(1, item.band.px);
        if (item.kind === "failed") return item.failure.px;
        return rowHeight(item.row, dense, chartsExpanded, heightCtx, derived);
    }), [items, dense, chartsExpanded, heightCtx, derived]);
    const itemKey = useCallback((i: number): string => {
        const item = items[i];
        return item !== undefined ? bodyItemKey(item) : `i:${i}`;
    }, [items]);
    return { items, heights, itemKey };
}

/**
 * Where the frame is asked to scroll: a key search's target row — resolved
 * against the VISIBLE body (a match inside a collapsed group has no row to
 * scroll to), and only once it has loaded — the first skipped row the
 * diagnostics chip seeks (#811), or the item a keyboard move went to (#819).
 * The latest request wins: a new search takes the viewport back, and each
 * search, chip click or keyboard move carries a nonce, so it scrolls there
 * again after the user has moved away.
 *
 * Every request names its ROW, which the frame serves once per nonce — a row
 * whose index moves as windows land above it is not a new request. So the
 * chip's row is the first skipped row AT the click: a window that lands later
 * with an earlier skipped row does not take the view there.
 *
 * @param items - The body items
 * @param index - The row index
 * @param derived - The derivations (their diagnostic rows)
 * @param scroll - Who owns the request, and its target
 * @returns The item to scroll to, how to align it, the re-request nonce, and the first skipped item
 */
export function usePlanScrollTarget(
    items: readonly PlanBodyItem[],
    index: PlanRowIndex,
    derived: PlanDerived,
    scroll: PlanScrollTarget,
): { toIndex: number | undefined; align: PlanNavAlign | "center"; nonce: number | undefined; firstSkipped: number | undefined } {
    const { targetKey } = scroll;
    const searchIndex = useMemo(() => {
        if (targetKey === undefined) return undefined;
        const i = items.findIndex((it) => it.kind === "row" && it.row.row.key === targetKey);
        return i >= 0 ? i : undefined;
    }, [items, targetKey]);
    const navKey = scroll.nav?.key;
    const navIndex = useMemo(() => {
        if (navKey === undefined) return undefined;
        const i = items.findIndex((it) => bodyItemKey(it) === navKey);
        return i >= 0 ? i : undefined;
    }, [items, navKey]);
    const firstSkipped = useMemo(
        () => firstDiagnosticItem(items, index, derived.diagnostics),
        [items, index, derived.diagnostics]);
    // The chip's row, taken at the click (its nonce), and found by key after.
    const skippedAt = useRef<{ seq: number; key: string | undefined }>({ seq: -1, key: undefined });
    if (skippedAt.current.seq !== scroll.skippedSeq) {
        const item = firstSkipped !== undefined ? items[firstSkipped] : undefined;
        skippedAt.current = { seq: scroll.skippedSeq, key: item !== undefined ? bodyItemKey(item) : undefined };
    }
    const skippedKey = skippedAt.current.key;
    const skippedIndex = useMemo(() => {
        if (skippedKey === undefined) return undefined;
        const i = items.findIndex((it) => bodyItemKey(it) === skippedKey);
        return i >= 0 ? i : undefined;
    }, [items, skippedKey]);
    switch (scroll.owner) {
        case "skipped":
            return { toIndex: skippedIndex, align: "center", nonce: scroll.skippedSeq, firstSkipped };
        case "nav":
            // A pinned row is not in the body: it never scrolls away.
            return { toIndex: navIndex, align: scroll.nav?.align ?? "auto", nonce: scroll.nav?.seq, firstSkipped };
        case "search":
            // To the top of the view (#1812), as focus and sticky parent jumps align: centering a group row pulls the
            // preceding group's tail rows into the top half of the viewport, whose event cells can push the view over
            // the cap and trigger a coarser-period fallback.
            return { toIndex: searchIndex, align: "start", nonce: scroll.searchSeq, firstSkipped };
    }
}

/**
 * Where the view stands in each block it shows beside the one under its
 * center (#1710): rows beside a group at the Plan's top are two blocks over
 * the same windows, both on screen, and each block's demand follows its own
 * rows in view. For each, its item in the mounted range nearest the center: a
 * row, a failed window, or a band by its edge nearest the center — its bottom
 * above the center, its top below. A links focus's band and a lane band name
 * no block.
 *
 * @param items - The body items
 * @param range - The mounted range: its first and last item
 * @param center - The index of the item under the view's center
 * @returns Each other block's place, in the blocks' order
 */
export function besideAnchors(items: readonly PlanBodyItem[], range: { readonly startIndex: number; readonly endIndex: number }, center: number): PlanViewportAt[] {
    const blockOf = (it: PlanBodyItem | undefined): number | undefined =>
        it?.kind === "row" ? it.row.row.block : it?.kind === "band" ? it.band.block : it?.kind === "failed" ? it.failure.block : undefined;
    const own = blockOf(items[center]);
    const nearest = new Map<number, number>();
    for (let i = range.startIndex; i <= range.endIndex; i++) {
        const b = blockOf(items[i]);
        if (b === undefined || b === own) continue;
        const held = nearest.get(b);
        if (held === undefined || Math.abs(i - center) < Math.abs(held - center)) nearest.set(b, i);
    }
    return [...nearest.entries()].sort(([a], [b]) => a - b).map(([, i]): PlanViewportAt => {
        const it = items[i]!;
        if (it.kind === "row") return { kind: "row", key: it.row.row.key };
        if (it.kind === "failed") {
            return { kind: "window", block: it.failure.block, ...(it.failure.lane !== undefined && { lane: it.failure.lane }), w: it.failure.w };
        }
        const band = (it as Extract<PlanBodyItem, { kind: "band" }>).band;
        return { kind: "band", block: band.block, ...(band.lane !== undefined && { lane: band.lane }), at: band.at, px: i < center ? Math.max(0, band.px - 1) : 0 };
    });
}

/**
 * The frame's range signal, in the paging driver's terms: which ROW (or which
 * band) the viewport sits on. The item under the viewport CENTER when the
 * frame can resolve one (the live scroll offset — inside one huge band item
 * only the center pixel can say where the thumb is, #612), else the middle of
 * the mounted range — with the windows the mounted range shows (#1398): each
 * row's, a run's nearest its rows and a failed window's, which the footer's
 * loading line and the frame's busy follow; and where the view stands in each
 * other block it shows ({@link besideAnchors}, #1710), and how tall the mounted
 * items are, which each block's demand reaches — and the first row on screen,
 * which Expand all opening the windows of lean rows fills the view from
 * (#1847). No body-layout knowledge crosses into the driver.
 *
 * @param items - The body items
 * @param heights - Each item's height, as the frame draws it
 * @param controller - Where the viewport is reported
 * @param origin - Which block and window each paged row came from
 * @param windowEntries - How many of the source's entries each of those windows holds, the paging snapshot's (#1714)
 * @returns The frame's `onRangeChange`
 */
export function usePlanRangeReport(
    items: readonly PlanBodyItem[], heights: readonly number[], controller: PlanController, origin: ReadonlyMap<string, PlanRowOrigin>,
    windowEntries: number,
) {
    return useCallback((
        range: { startIndex: number; endIndex: number },
        isScrolling: boolean,
        center?: { index: number; withinPx: number },
        shown?: { startIndex: number; endIndex: number },
    ) => {
        const mid = Math.floor((range.startIndex + range.endIndex) / 2);
        const at = items[center?.index ?? mid] !== undefined ? center?.index ?? mid : range.startIndex;
        const item = items[at];
        if (item === undefined) return;
        const shows: number[] = [];
        for (let i = range.startIndex; i <= range.endIndex; i++) {
            const it = items[i];
            const w = it?.kind === "row" ? origin.get(it.row.row.key)?.w
                : it?.kind === "band" ? Math.floor((it.band.at === "head" ? it.band.to : it.band.from) / windowEntries)
                    : it?.kind === "failed" ? it.failure.w : undefined;
            if (w !== undefined && !shows.includes(w)) shows.push(w);
        }
        // What is on screen: the frame's say where it mounts every row (#812), else the range it mounts. How tall its
        // rows are — a band stands for rows not read, a place in it, never part of the view's height — and the other
        // blocks it shows: never the rows mounted off screen, which would read on as each landing mounts more.
        const screen = shown ?? range;
        let viewPx = 0;
        // The first row on screen (#1847): where Expand all opening the windows fills the view from.
        let top: string | undefined;
        for (let i = screen.startIndex; i <= screen.endIndex; i++) {
            const it = items[i];
            if (it?.kind !== "row") continue;
            viewPx += heights[i] ?? 0;
            top ??= it.row.row.key;
        }
        const beside = besideAnchors(items, screen, at);
        if (item.kind === "band") {
            // `withinPx` is measured from the band's own top — the one origin
            // its block's ledger can place exactly, whatever the resident rows
            // above it rendered at.
            controller.reportViewport({
                kind: "band", block: item.band.block, ...(item.band.lane !== undefined && { lane: item.band.lane }),
                at: item.band.at, px: center?.withinPx, shows, beside, viewPx, top,
            }, isScrolling);
        } else if (item.kind === "row") {
            controller.reportViewport({ kind: "row", key: item.row.row.key, shows, beside, viewPx, top }, isScrolling);
        } else if (item.kind === "failed") {
            // A failed window's band names its own block and window (#811).
            controller.reportViewport({
                kind: "window", block: item.failure.block, ...(item.failure.lane !== undefined && { lane: item.failure.lane }),
                w: item.failure.w, shows, beside, viewPx, top,
            }, isScrolling);
        }
        // A links focus's band names no window — the demand stays where it is.
    }, [items, heights, controller, origin, windowEntries]);
}
